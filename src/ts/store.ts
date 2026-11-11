import {
  collection, doc, onSnapshot, addDoc, updateDoc, deleteDoc, serverTimestamp, writeBatch,
} from 'firebase/firestore';
import { db } from './firebase';
import { CannotItem, Direction, Metric, Snapshot, Theme, WorryItem, WorryStatus } from './types';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PHOTO_PREFIX = 'data:image/jpeg;base64,';
const WORRY_STATUSES: WorryStatus[] = ['yet', 'solved', 'gone'];

export const MAX_TITLE = 40;
export const MAX_NOTE = 500;
export const MAX_ITEM = 80;
export const MAX_ITEMS = 30;
export const MAX_METRICS = 3;
export const MAX_PHOTO = 700_000; // data URL の文字数上限（Firestore 1MB制限に余裕を残す）

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const dateStr = (v: unknown): string => (typeof v === 'string' && DATE_RE.test(v) ? v : '');
const millis = (v: unknown): number =>
  (v && typeof (v as { toMillis?: unknown }).toMillis === 'function'
    ? (v as { toMillis: () => number }).toMillis() : Date.now());
const clip = (s: string, max: number): string => s.trim().slice(0, max);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? v as Record<string, unknown> : {});

export function newId(): string {
  return Math.random().toString(36).slice(2, 10);
}

const themesCol = (uid: string) => collection(db, 'users', uid, 'themes');
const themeDoc = (uid: string, id: string) => doc(db, 'users', uid, 'themes', id);
const recordsCol = (uid: string) => collection(db, 'users', uid, 'records');
const recordDoc = (uid: string, id: string) => doc(db, 'users', uid, 'records', id);

type OnError = (err: Error) => void;

// ============================================================
// 正規化（読み込み時・保存時の両方で使う）
// ============================================================
function cleanMetrics(v: unknown): Metric[] {
  const list: Metric[] = [];
  arr(v).forEach((m) => {
    const o = obj(m);
    const id = str(o.id);
    const label = clip(str(o.label), 20);
    if (!id || !label || list.length >= MAX_METRICS) return;
    list.push({ id, label, unit: clip(str(o.unit), 10), better: (o.better === 'down' ? 'down' : 'up') as Direction });
  });
  return list;
}

function cleanStrings(v: unknown): string[] {
  return arr(v).map((s) => clip(str(s), MAX_ITEM)).filter(Boolean).slice(0, MAX_ITEMS);
}

function cleanCannots(v: unknown): CannotItem[] {
  return arr(v).map((c) => {
    const o = obj(c);
    return { id: str(o.id) || newId(), text: clip(str(o.text), MAX_ITEM), doneDate: dateStr(o.doneDate) };
  }).filter((c) => c.text).slice(0, MAX_ITEMS);
}

function cleanWorries(v: unknown): WorryItem[] {
  return arr(v).map((w) => {
    const o = obj(w);
    const status = WORRY_STATUSES.includes(o.status as WorryStatus) ? o.status as WorryStatus : 'yet';
    return { id: str(o.id) || newId(), text: clip(str(o.text), MAX_ITEM), status };
  }).filter((w) => w.text).slice(0, MAX_ITEMS);
}

function cleanValues(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  Object.entries(obj(v)).forEach(([k, n]) => {
    if (typeof n === 'number' && Number.isFinite(n)) out[k] = n;
  });
  return out;
}

function cleanPhoto(v: unknown): string {
  const s = str(v);
  return s.startsWith(PHOTO_PREFIX) && s.length <= MAX_PHOTO ? s : '';
}

// ============================================================
// 購読
// ============================================================
export function subscribeThemes(uid: string, onData: (items: Theme[]) => void, onError: OnError): () => void {
  return onSnapshot(themesCol(uid), (snap) => {
    const list: Theme[] = [];
    snap.forEach((d) => {
      const data = d.data();
      const title = str(data.title).trim();
      const startDate = dateStr(data.startDate);
      if (!title || !startDate) return;
      list.push({ id: d.id, title, startDate, metrics: cleanMetrics(data.metrics), createdAt: millis(data.createdAt) });
    });
    list.sort((a, b) => b.createdAt - a.createdAt);
    onData(list);
  }, onError);
}

export function subscribeRecords(uid: string, onData: (items: Snapshot[]) => void, onError: OnError): () => void {
  return onSnapshot(recordsCol(uid), (snap) => {
    const list: Snapshot[] = [];
    snap.forEach((d) => {
      const data = d.data();
      const themeId = str(data.themeId);
      const date = dateStr(data.date);
      if (!themeId || !date) return;
      list.push({
        id: d.id,
        themeId,
        date,
        note: str(data.note).slice(0, MAX_NOTE),
        cans: cleanStrings(data.cans),
        cannots: cleanCannots(data.cannots),
        worries: cleanWorries(data.worries),
        values: cleanValues(data.values),
        photo: cleanPhoto(data.photo),
        createdAt: millis(data.createdAt),
      });
    });
    list.sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
    onData(list);
  }, onError);
}

// ============================================================
// テーマ
// ============================================================
export interface ThemeInput {
  title: string;
  startDate: string;
  metrics: Metric[];
}

function themePayload(input: ThemeInput) {
  return {
    title: clip(input.title, MAX_TITLE),
    startDate: dateStr(input.startDate),
    metrics: cleanMetrics(input.metrics),
  };
}

export async function createTheme(uid: string, input: ThemeInput): Promise<string> {
  const ref = await addDoc(themesCol(uid), { ...themePayload(input), createdAt: serverTimestamp() });
  return ref.id;
}

export function updateTheme(uid: string, id: string, input: ThemeInput): Promise<void> {
  return updateDoc(themeDoc(uid, id), themePayload(input));
}

/** テーマとその記録をまとめて削除する（バッチは500件までなので分割） */
export async function deleteTheme(uid: string, id: string, recordIds: string[]): Promise<void> {
  const refs = [...recordIds.map((r) => recordDoc(uid, r)), themeDoc(uid, id)];
  for (let i = 0; i < refs.length; i += 400) {
    const batch = writeBatch(db);
    refs.slice(i, i + 400).forEach((r) => batch.delete(r));
    await batch.commit();
  }
}

// ============================================================
// 記録
// ============================================================
export interface SnapshotInput {
  themeId: string;
  date: string;
  note: string;
  cans: string[];
  cannots: CannotItem[];
  worries: WorryItem[];
  values: Record<string, number>;
  photo: string;
}

function recordPayload(input: SnapshotInput) {
  return {
    themeId: input.themeId,
    date: dateStr(input.date),
    note: clip(input.note, MAX_NOTE),
    cans: cleanStrings(input.cans),
    cannots: cleanCannots(input.cannots),
    worries: cleanWorries(input.worries),
    values: cleanValues(input.values),
    photo: cleanPhoto(input.photo),
  };
}

export async function createRecord(uid: string, input: SnapshotInput): Promise<void> {
  await addDoc(recordsCol(uid), { ...recordPayload(input), createdAt: serverTimestamp() });
}

export function updateRecord(uid: string, id: string, input: SnapshotInput): Promise<void> {
  return updateDoc(recordDoc(uid, id), recordPayload(input));
}

export function deleteRecord(uid: string, id: string): Promise<void> {
  return deleteDoc(recordDoc(uid, id));
}

export function saveCannots(uid: string, id: string, cannots: CannotItem[]): Promise<void> {
  return updateDoc(recordDoc(uid, id), { cannots: cleanCannots(cannots) });
}

export function saveWorries(uid: string, id: string, worries: WorryItem[]): Promise<void> {
  return updateDoc(recordDoc(uid, id), { worries: cleanWorries(worries) });
}
