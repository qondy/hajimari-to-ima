import { User } from 'firebase/auth';
import { onAuthChange, loginWithGoogle, logout } from './auth';
import { showToast, openOverlay, closeOverlay, textEl, button } from './ui';
import { submitFeedback } from './feedback';
import { todayKey, labelOf } from './dates';
import {
  subscribeThemes, subscribeRecords, createTheme, updateTheme, deleteTheme,
  createRecord, updateRecord, deleteRecord, saveCannots, saveWorries, newId,
  MAX_ITEM, MAX_ITEMS, MAX_METRICS, SnapshotInput,
} from './store';
import {
  WORRY_LABELS, THEME_EXAMPLES, daysBetween, elapsedLabel, recordsOf, dueMilestone, nextMilestone,
  metricDiffs, formatNumber, newCans, grownItems, countGrown, countSettled, linesOf,
} from './stats';
import { compressPhoto } from './photo';
import { MonthCalendar, createMonthCalendar } from './monthCalendar';
import { CannotItem, Metric, Snapshot, Theme, WorryItem, WorryStatus } from './types';
import { initClickTracking, track } from './analytics';
import { initTextareas, autoGrow, renderMemoView } from './memo-ui';

initClickTracking();

// ============================================================
// DOM
// ============================================================
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const loginScreen = $('login-screen');
const appEl = $('app');
const userInfo = $('user-info');
const userAvatar = $<HTMLImageElement>('user-avatar');
const userName = $('user-name');
const btnGoogleLogin = $<HTMLButtonElement>('btn-google-login');
const btnLogout = $<HTMLButtonElement>('btn-logout');

const tabButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.tabs__btn'));
const panels = Array.from(document.querySelectorAll<HTMLElement>('.panel'));
const btnFab = $<HTMLButtonElement>('btn-fab');

const dueList = $('due-list');
const themeList = $('theme-list');

const detailTitle = $('detail-title');
const detailMeta = $('detail-meta');
const detailElapsed = $('detail-elapsed');
const detailGrown = $('detail-grown');
const detailSettled = $('detail-settled');
const detailDue = $('detail-due');
const compareEl = $('compare');
const cannotList = $('cannot-list');
const recordCount = $('record-count');
const recordList = $('record-list');

const grownTotal = $('grown-total');
const grownSettled = $('grown-settled');
const grownThemes = $('grown-themes');
const grownList = $('grown-list');

const themeOverlay = $('theme-modal-overlay');
const themeForm = $<HTMLFormElement>('theme-form');
const themeModalTitle = $('theme-modal-title');
const inputThemeTitle = $<HTMLInputElement>('input-theme-title');
const themeExamples = $('theme-examples');
const inputThemeStart = $<HTMLInputElement>('input-theme-start');
const metricRows = $('metric-rows');
const btnAddMetric = $<HTMLButtonElement>('btn-add-metric');
const btnThemeDelete = $<HTMLButtonElement>('btn-theme-delete');
const btnThemeSubmit = $<HTMLButtonElement>('btn-theme-submit');

const recordOverlay = $('record-modal-overlay');
const recordForm = $<HTMLFormElement>('record-form');
const recordModalTitle = $('record-modal-title');
const recordLead = $('record-lead');
const inputRecordDate = $<HTMLInputElement>('input-record-date');
const fieldMetrics = $('field-metrics');
const metricInputs = $('metric-inputs');
const inputRecordCans = $<HTMLTextAreaElement>('input-record-cans');
const inputRecordCannots = $<HTMLTextAreaElement>('input-record-cannots');
const inputRecordWorries = $<HTMLTextAreaElement>('input-record-worries');
const inputRecordNote = $<HTMLTextAreaElement>('input-record-note');
const inputRecordPhoto = $<HTMLInputElement>('input-record-photo');
const photoPreview = $('photo-preview');
const photoPreviewImg = $<HTMLImageElement>('photo-preview-img');
const btnPhotoRemove = $<HTMLButtonElement>('btn-photo-remove');
const btnRecordDelete = $<HTMLButtonElement>('btn-record-delete');
const btnRecordSubmit = $<HTMLButtonElement>('btn-record-submit');

const confirmOverlay = $('confirm-dialog-overlay');
const confirmTitle = $('confirm-dialog-title');
const confirmText = $('confirm-dialog-text');
const btnConfirmOk = $<HTMLButtonElement>('btn-confirm-ok');
const btnConfirmCancel = $<HTMLButtonElement>('btn-confirm-cancel');

const feedbackBtn = $<HTMLButtonElement>('feedback-btn');
const feedbackOverlay = $('feedback-modal-overlay');
const inputFeedbackMessage = $<HTMLTextAreaElement>('input-feedback-message');
const btnFeedbackClose = $<HTMLButtonElement>('btn-feedback-close');
const btnFeedbackSend = $<HTMLButtonElement>('btn-feedback-send');

// ============================================================
// State
// ============================================================
type View = 'themes' | 'detail' | 'grown';

interface RecordEditing {
  themeId: string;
  record: Snapshot | null;
  isStart: boolean;
}

const state = {
  uid: null as string | null,
  themes: [] as Theme[],
  records: [] as Snapshot[],
  loaded: false,
  view: 'themes' as View,
  detailId: null as string | null,
  compareA: '',
  compareB: '',
  pending: new Set<string>(),
  confirmAction: null as null | (() => Promise<void>),
  unsubscribers: [] as (() => void)[],
  themeEditingId: null as string | null,
  recordEditing: null as RecordEditing | null,
  recordPhoto: '',
  photoBusy: false,
};

// ============================================================
// Helpers
// ============================================================
/** 二重送信を防ぎつつ、失敗時はトーストで知らせる */
async function run(key: string, task: () => Promise<void>, errorMessage: string): Promise<boolean> {
  if (state.pending.has(key)) return false;
  state.pending.add(key);
  renderAll();
  try {
    await task();
    return true;
  } catch (err) {
    console.error(err);
    showToast(errorMessage);
    return false;
  } finally {
    state.pending.delete(key);
    renderAll();
  }
}

function askConfirm(title: string, text: string, okLabel: string, action: () => Promise<void>): void {
  confirmTitle.textContent = title;
  confirmText.textContent = text;
  btnConfirmOk.textContent = okLabel;
  state.confirmAction = action;
  openOverlay(confirmOverlay);
}

function emptyState(text: string, action?: HTMLElement): HTMLElement {
  const box = document.createElement('div');
  box.className = 'empty-state';
  box.appendChild(textEl('p', '', text));
  if (action) box.appendChild(action);
  return box;
}

function el(tag: string, className: string, children: (Node | null)[] = []): HTMLElement {
  const e = document.createElement(tag);
  if (className) e.className = className;
  children.forEach((c) => { if (c) e.appendChild(c); });
  return e;
}

function shortDate(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  return y === new Date().getFullYear() ? `${m}/${d}` : `${y}/${m}/${d}`;
}

function themeById(id: string | null): Theme | null {
  return state.themes.find((t) => t.id === id) ?? null;
}

const normText = (s: string): string => s.replace(/\s+/g, '').toLowerCase();

function photoEl(src: string, alt: string): HTMLElement {
  const img = document.createElement('img');
  img.src = src; // cleanPhoto で data:image/jpeg のみに限定済み
  img.alt = alt;
  img.loading = 'lazy';
  return el('div', 'photo', [img]);
}

function dayNo(theme: Theme, date: string): string {
  const d = daysBetween(theme.startDate, date);
  return d <= 0 ? '始めた日' : `始めて${d}日目`;
}

// ============================================================
// テーマ一覧
// ============================================================
function dueBanner(theme: Theme, label: string): HTMLElement {
  const box = el('div', 'due');
  box.appendChild(textEl('p', 'due__text', `「${theme.title}」を始めて${label}。いまの自分を記録して、はじまりとくらべてみよう`));
  box.appendChild(button('いまを記録', 'btn btn--primary btn--sm', () => openRecordModal(theme.id, null)));
  return box;
}

function renderThemes(): void {
  dueList.replaceChildren();
  themeList.replaceChildren();
  if (!state.loaded) {
    themeList.appendChild(emptyState('読み込み中…'));
    return;
  }
  state.themes.forEach((t) => {
    const m = dueMilestone(t, recordsOf(state.records, t.id));
    if (m) dueList.appendChild(dueBanner(t, m.label));
  });
  if (state.themes.length === 0) {
    themeList.appendChild(emptyState(
      'ギター、英会話、筋トレ、新しい仕事…。\n始めたばかりのことを登録して、いまの自分を残しておきましょう。',
      button('最初のテーマを登録', 'btn btn--primary', () => openThemeModal(null)),
    ));
    return;
  }
  const today = todayKey();
  state.themes.forEach((t) => {
    const list = recordsOf(state.records, t.id);
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'theme-card';
    card.addEventListener('click', () => openDetail(t.id));
    card.appendChild(textEl('span', 'theme-card__title', t.title));
    card.appendChild(textEl('span', 'theme-card__meta',
      `${shortDate(t.startDate)}に始めて ${elapsedLabel(t.startDate, today)}・記録${list.length}件`));
    const chips = el('span', 'theme-card__chips');
    if (list.length === 0) {
      chips.appendChild(textEl('span', 'pill pill--warn', 'はじまりの記録がまだです'));
    } else {
      const grown = countGrown(list);
      if (grown) chips.appendChild(textEl('span', 'pill pill--good', `できるようになった ${grown}`));
      const next = nextMilestone(t);
      if (next) chips.appendChild(textEl('span', 'pill', `${next.label}まで あと${next.left}日`));
    }
    if (chips.childNodes.length) card.appendChild(chips);
    themeList.appendChild(card);
  });
}

// ============================================================
// テーマの詳細
// ============================================================
function openDetail(id: string): void {
  state.detailId = id;
  state.compareA = '';
  state.compareB = '';
  switchView('detail');
  window.scrollTo(0, 0);
}

function renderDetail(): void {
  const theme = themeById(state.detailId);
  if (!theme) {
    if (state.loaded) switchView('themes');
    return;
  }
  const list = recordsOf(state.records, theme.id);
  const today = todayKey();
  detailTitle.textContent = theme.title;
  detailMeta.textContent = `${labelOf(theme.startDate)}に始めた`;
  detailElapsed.textContent = elapsedLabel(theme.startDate, today);
  detailGrown.textContent = String(countGrown(list));
  detailSettled.textContent = String(countSettled(list));

  detailDue.replaceChildren();
  const m = dueMilestone(theme, list);
  if (m) detailDue.appendChild(dueBanner(theme, m.label));

  renderCompare(theme, list);
  renderCannots(theme, list);
  renderRecordCalendar(list);
  renderRecordList(theme, list);
}

let recordCalendar: MonthCalendar | null = null;

/** このテーマで「いま」を記録した日を月カレンダーに表示（記録の date = YYYY-MM-DD で数える） */
function renderRecordCalendar(list: Snapshot[]): void {
  const mount = document.getElementById('record-calendar');
  if (!mount) return;
  if (!recordCalendar) recordCalendar = createMonthCalendar(mount, { unit: '件', summaryLabel: '記録した日' });
  const counts = new Map<string, number>();
  list.forEach((r) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) return;
    counts.set(r.date, (counts.get(r.date) ?? 0) + 1);
  });
  recordCalendar.update(counts);
}

/** 比較に使う2つの記録（古い方を左） */
function comparePair(list: Snapshot[]): [Snapshot, Snapshot] | null {
  if (list.length < 2) return null;
  let a = list.find((r) => r.id === state.compareA) ?? list[0];
  let b = list.find((r) => r.id === state.compareB) ?? list[list.length - 1];
  if (a.id === b.id) {
    a = list[0];
    b = list[list.length - 1];
  }
  const ia = list.indexOf(a);
  const ib = list.indexOf(b);
  return ia < ib ? [a, b] : [b, a];
}

function recordLabel(theme: Theme, list: Snapshot[], r: Snapshot): string {
  if (r.id === list[0].id) return 'はじまり';
  return `${shortDate(r.date)}（${elapsedLabel(theme.startDate, r.date)}）`;
}

function compareSelect(theme: Theme, list: Snapshot[], value: string, onChange: (id: string) => void, label: string): HTMLElement {
  const sel = document.createElement('select');
  sel.className = 'compare__select';
  sel.setAttribute('aria-label', label);
  list.forEach((r) => {
    const opt = document.createElement('option');
    opt.value = r.id;
    opt.textContent = recordLabel(theme, list, r);
    opt.selected = r.id === value;
    sel.appendChild(opt);
  });
  sel.addEventListener('change', () => {
    onChange(sel.value);
    track('compare_change');
    renderDetail();
  });
  return sel;
}

function twoCols(left: Node, right: Node): HTMLElement {
  return el('div', 'compare__cols', [el('div', 'compare__col', [left]), el('div', 'compare__col compare__col--now', [right])]);
}

function compareBlock(title: string, body: Node): HTMLElement {
  return el('div', 'compare__block', [textEl('h4', 'compare__label', title), body]);
}

function listEl(items: string[], highlight: Set<string> = new Set(), emptyText = '—'): HTMLElement {
  const ul = el('ul', 'mini-list');
  if (items.length === 0) ul.appendChild(textEl('li', 'mini-list__empty', emptyText));
  items.forEach((s) => {
    const li = textEl('li', 'mini-list__item', s);
    if (highlight.has(s)) {
      li.classList.add('is-new');
      li.appendChild(textEl('span', 'new-badge', 'NEW'));
    }
    ul.appendChild(li);
  });
  return ul;
}

function noteEl(r: Snapshot): HTMLElement {
  const box = el('div', 'compare__note');
  if (r.note) renderMemoView(box, r.note);
  else box.appendChild(textEl('span', 'mini-list__empty', '—'));
  return box;
}

function renderCompare(theme: Theme, list: Snapshot[]): void {
  compareEl.replaceChildren();
  if (list.length === 0) {
    compareEl.appendChild(emptyState(
      'まずは、始めたばかりの自分を記録しましょう。うまくできないことや不安も、あとでくらべると宝物になります。',
      button('はじまりの記録をつける', 'btn btn--primary', () => openRecordModal(theme.id, null)),
    ));
    return;
  }
  if (list.length === 1) {
    const r = list[0];
    const card = el('div', 'compare__single card-surface');
    card.appendChild(textEl('p', 'compare__head-label', `はじまり・${labelOf(r.date)}`));
    if (r.photo) card.appendChild(photoEl(r.photo, 'はじまりの写真'));
    if (theme.metrics.length) {
      card.appendChild(compareBlock('数字', listEl(theme.metrics.map((m) =>
        `${m.label}：${m.id in r.values ? `${formatNumber(r.values[m.id])}${m.unit}` : '—'}`))));
    }
    card.appendChild(compareBlock('できること', listEl(r.cans)));
    card.appendChild(compareBlock('できないこと', listEl(r.cannots.map((c) => c.text))));
    card.appendChild(compareBlock('悩み・不安', listEl(r.worries.map((w) => w.text))));
    if (r.note) card.appendChild(compareBlock('ひとこと', noteEl(r)));
    compareEl.appendChild(card);
    compareEl.appendChild(emptyState(
      'しばらく続けたら「いま」を記録しましょう。ここで、はじまりと並べてくらべられます。',
      button('いまを記録', 'btn btn--primary', () => openRecordModal(theme.id, null)),
    ));
    return;
  }

  const pair = comparePair(list)!;
  const [a, b] = pair;
  const card = el('div', 'compare__card card-surface');

  // 選択
  card.appendChild(el('div', 'compare__pickers', [
    compareSelect(theme, list, a.id, (id) => { state.compareA = id; state.compareB = b.id; }, 'くらべる記録（前）'),
    textEl('span', 'compare__vs', '→'),
    compareSelect(theme, list, b.id, (id) => { state.compareB = id; state.compareA = a.id; }, 'くらべる記録（後）'),
  ]));

  // 見出し
  const isStart = a.id === list[0].id;
  const isLatest = b.id === list[list.length - 1].id;
  card.appendChild(twoCols(
    el('div', 'compare__head', [textEl('span', 'compare__head-label', isStart ? 'はじまり' : 'まえ'), textEl('span', 'compare__head-date', `${shortDate(a.date)}・${dayNo(theme, a.date)}`)]),
    el('div', 'compare__head', [textEl('span', 'compare__head-label', isLatest ? 'いま' : 'あと'), textEl('span', 'compare__head-date', `${shortDate(b.date)}・${dayNo(theme, b.date)}`)]),
  ));

  // まとめ
  const span = daysBetween(a.date, b.date);
  const grownNow = a.cannots.filter((c) => c.doneDate && c.doneDate <= b.date).length;
  const settled = a.worries.filter((w) => w.status !== 'yet').length;
  const added = newCans(a, b);
  const parts: string[] = [];
  if (grownNow) parts.push(`できるようになったこと ${grownNow}個`);
  if (added.length) parts.push(`増えたできること ${added.length}個`);
  if (settled) parts.push(`なくなった悩み ${settled}個`);
  const summary = parts.length
    ? `${span}日のあいだに、${parts.join('・')}。`
    : `${span}日のあいだの変化です。できないことが「できた」になったら、下のリストで押してみましょう。`;
  card.appendChild(textEl('p', 'compare__summary', summary));

  // 写真
  if (a.photo || b.photo) {
    card.appendChild(compareBlock('写真', twoCols(
      a.photo ? photoEl(a.photo, 'まえの写真') : textEl('span', 'mini-list__empty', '写真なし'),
      b.photo ? photoEl(b.photo, 'あとの写真') : textEl('span', 'mini-list__empty', '写真なし'),
    )));
  }

  // 数字
  const diffs = metricDiffs(theme.metrics, a, b);
  if (diffs.length) {
    const table = el('div', 'metric-table');
    diffs.forEach((d) => {
      const unit = d.metric.unit;
      const fmt = (v: number | null): string => (v === null ? '—' : `${formatNumber(v)}${unit}`);
      const row = el('div', 'metric-table__row');
      row.appendChild(textEl('span', 'metric-table__label', d.metric.label));
      row.appendChild(textEl('span', 'metric-table__val', fmt(d.before)));
      row.appendChild(textEl('span', 'metric-table__arrow', '→'));
      row.appendChild(textEl('span', 'metric-table__val metric-table__val--now', fmt(d.after)));
      let diffText = '';
      if (d.diff !== null) {
        const sign = d.diff > 0 ? '+' : '';
        diffText = `${sign}${formatNumber(d.diff)}${unit}`;
        if (d.rate !== null) diffText += `（${sign}${Math.round(d.rate)}%）`;
      }
      const badge = textEl('span', 'metric-table__diff', diffText || '—');
      if (d.improved === true) badge.classList.add('is-good');
      if (d.improved === false) badge.classList.add('is-down');
      row.appendChild(badge);
      table.appendChild(row);
    });
    card.appendChild(compareBlock('数字', table));
  }

  // できること
  card.appendChild(compareBlock(`できること（${a.cans.length} → ${b.cans.length}）`, twoCols(listEl(a.cans), listEl(b.cans, new Set(added)))));

  // できないことのその後
  if (a.cannots.length) {
    const ul = el('ul', 'status-list');
    a.cannots.forEach((c) => {
      const done = !!c.doneDate && c.doneDate <= b.date;
      const li = el('li', `status-list__item${done ? ' is-done' : ''}`);
      li.appendChild(textEl('span', 'status-list__text', c.text));
      li.appendChild(textEl('span', `status-pill${done ? ' is-good' : ''}`, done ? `できた（${shortDate(c.doneDate)}）` : 'まだ'));
      ul.appendChild(li);
    });
    card.appendChild(compareBlock('できなかったことは、いま', ul));
  }

  // 悩みのその後
  if (a.worries.length) {
    const ul = el('ul', 'status-list');
    a.worries.forEach((w) => {
      const li = el('li', 'status-list__item status-list__item--worry');
      li.appendChild(textEl('span', 'status-list__text', w.text));
      const seg = el('div', 'worry-seg');
      seg.setAttribute('role', 'radiogroup');
      seg.setAttribute('aria-label', `「${w.text}」のその後`);
      (['yet', 'solved', 'gone'] as WorryStatus[]).forEach((s) => {
        const btn = button(WORRY_LABELS[s], `worry-seg__btn${w.status === s ? ' is-active' : ''}`, () => setWorry(a, w.id, s));
        btn.setAttribute('role', 'radio');
        btn.setAttribute('aria-checked', String(w.status === s));
        btn.disabled = state.pending.has(`worry-${a.id}`);
        seg.appendChild(btn);
      });
      li.appendChild(seg);
      ul.appendChild(li);
    });
    card.appendChild(compareBlock(isStart ? 'はじまりの頃の悩みは、いま' : 'あの頃の悩みは、いま', ul));
  }

  // ひとこと
  if (a.note || b.note) card.appendChild(compareBlock('ひとこと', twoCols(noteEl(a), noteEl(b))));

  compareEl.appendChild(card);
}

function setWorry(record: Snapshot, worryId: string, status: WorryStatus): void {
  if (!state.uid) return;
  const uid = state.uid;
  const worries: WorryItem[] = record.worries.map((w) => (w.id === worryId ? { ...w, status } : w));
  void run(`worry-${record.id}`, async () => {
    await saveWorries(uid, record.id, worries);
    track('worry_status', { status });
  }, '保存に失敗しました');
}

interface CannotGroup {
  text: string;
  doneDate: string;
  refs: { record: Snapshot; id: string }[];
}

/** テーマ内の「できないこと」を文言ごとにまとめる */
function cannotGroups(list: Snapshot[]): CannotGroup[] {
  const map = new Map<string, CannotGroup>();
  list.forEach((record) => {
    record.cannots.forEach((c) => {
      const key = normText(c.text);
      let g = map.get(key);
      if (!g) {
        g = { text: c.text, doneDate: '', refs: [] };
        map.set(key, g);
      }
      if (c.doneDate && (!g.doneDate || c.doneDate < g.doneDate)) g.doneDate = c.doneDate;
      g.refs.push({ record, id: c.id });
    });
  });
  return Array.from(map.values());
}

function setCannotDone(group: CannotGroup, doneDate: string): void {
  if (!state.uid) return;
  const uid = state.uid;
  const byRecord = new Map<string, { record: Snapshot; ids: Set<string> }>();
  group.refs.forEach(({ record, id }) => {
    const e = byRecord.get(record.id) ?? { record, ids: new Set<string>() };
    e.ids.add(id);
    byRecord.set(record.id, e);
  });
  void run(`cannot-${normText(group.text)}`, async () => {
    await Promise.all(Array.from(byRecord.values()).map(({ record, ids }) => {
      const cannots: CannotItem[] = record.cannots.map((c) => (ids.has(c.id) ? { ...c, doneDate } : c));
      return saveCannots(uid, record.id, cannots);
    }));
    if (doneDate) {
      track('cannot_done');
      showToast('できるようになった！おめでとうございます');
    }
  }, '保存に失敗しました');
}

function renderCannots(theme: Theme, list: Snapshot[]): void {
  cannotList.replaceChildren();
  const groups = cannotGroups(list);
  const yet = groups.filter((g) => !g.doneDate);
  const done = groups.filter((g) => g.doneDate).sort((x, y) => y.doneDate.localeCompare(x.doneDate));
  if (groups.length === 0) {
    cannotList.appendChild(emptyState('記録の「できないこと」に書いたことが、ここに並びます。'));
    return;
  }
  if (yet.length === 0) cannotList.appendChild(emptyState('いまは、まだできないことはありません。すごい！'));
  yet.forEach((g) => {
    const row = el('div', 'todo');
    row.appendChild(textEl('span', 'todo__text', g.text));
    const btn = button('できた！', 'btn btn--primary btn--sm', () => setCannotDone(g, todayKey()));
    btn.disabled = state.pending.has(`cannot-${normText(g.text)}`);
    row.appendChild(btn);
    cannotList.appendChild(row);
  });
  if (done.length) {
    const fold = document.createElement('details');
    fold.className = 'fold';
    const summary = document.createElement('summary');
    summary.className = 'fold__summary';
    summary.textContent = 'できるようになったこと';
    summary.appendChild(textEl('span', 'fold__count', String(done.length)));
    fold.appendChild(summary);
    done.forEach((g) => {
      const row = el('div', 'todo is-done');
      row.appendChild(el('span', 'todo__text', [
        textEl('span', '', g.text),
        textEl('span', 'todo__date', `${shortDate(g.doneDate)}・${dayNo(theme, g.doneDate)}`),
      ]));
      const btn = button('取り消す', 'btn btn--ghost btn--sm', () => setCannotDone(g, ''));
      btn.disabled = state.pending.has(`cannot-${normText(g.text)}`);
      row.appendChild(btn);
      fold.appendChild(row);
    });
    cannotList.appendChild(fold);
  }
}

function renderRecordList(theme: Theme, list: Snapshot[]): void {
  recordList.replaceChildren();
  recordCount.textContent = list.length ? `${list.length}件` : '';
  if (list.length === 0) {
    recordList.appendChild(emptyState('まだ記録がありません。'));
    return;
  }
  [...list].reverse().forEach((r) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'record-card';
    card.setAttribute('aria-label', `${labelOf(r.date)}の記録を編集`);
    card.addEventListener('click', () => openRecordModal(theme.id, r));
    if (r.photo) {
      const img = document.createElement('img');
      img.className = 'record-card__thumb';
      img.src = r.photo;
      img.alt = '';
      img.loading = 'lazy';
      card.appendChild(img);
    }
    const body = el('span', 'record-card__body');
    const head = el('span', 'record-card__head');
    if (r.id === list[0].id) head.appendChild(textEl('span', 'pill pill--start', 'はじまり'));
    head.appendChild(textEl('span', 'record-card__date', labelOf(r.date)));
    head.appendChild(textEl('span', 'record-card__day', dayNo(theme, r.date)));
    body.appendChild(head);
    body.appendChild(textEl('span', 'record-card__counts',
      `できること${r.cans.length}・できないこと${r.cannots.length}・悩み${r.worries.length}`));
    if (r.note) body.appendChild(textEl('span', 'record-card__note', r.note));
    card.appendChild(body);
    recordList.appendChild(card);
  });
}

// ============================================================
// できるようになった
// ============================================================
function renderGrown(): void {
  const items = grownItems(state.themes, state.records);
  const themeIds = new Set(state.themes.map((t) => t.id));
  const own = state.records.filter((r) => themeIds.has(r.themeId));
  grownTotal.textContent = String(items.length);
  grownSettled.textContent = String(countSettled(own));
  grownThemes.textContent = String(state.themes.length);
  grownList.replaceChildren();
  if (!state.loaded) {
    grownList.appendChild(emptyState('読み込み中…'));
    return;
  }
  if (items.length === 0) {
    grownList.appendChild(emptyState('テーマの「まだできないこと」で「できた！」を押すと、ここに並びます。'));
    return;
  }
  const seen = new Set<string>();
  items.forEach(({ item, theme }) => {
    const key = `${theme.id}:${normText(item.text)}`;
    if (seen.has(key)) return; // 同じ文言は1回だけ
    seen.add(key);
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'grown-item';
    row.addEventListener('click', () => openDetail(theme.id));
    row.appendChild(textEl('span', 'grown-item__text', item.text));
    row.appendChild(textEl('span', 'grown-item__meta', `${theme.title}・${shortDate(item.doneDate)}・${dayNo(theme, item.doneDate)}`));
    grownList.appendChild(row);
  });
}

// ============================================================
// 描画・画面切り替え
// ============================================================
function renderFab(): void {
  const show = !!state.uid && (state.view === 'themes' || (state.view === 'detail' && !!themeById(state.detailId)));
  btnFab.classList.toggle('hidden', !show);
  btnFab.setAttribute('aria-label', state.view === 'detail' ? 'いまを記録' : 'テーマを追加');
}

function renderAll(): void {
  if (state.view === 'themes') renderThemes();
  else if (state.view === 'detail') renderDetail();
  else renderGrown();
  renderFab();
  btnThemeSubmit.disabled = state.pending.has('theme');
  btnThemeDelete.disabled = state.pending.has('theme');
  btnRecordSubmit.disabled = state.pending.has('record') || state.photoBusy;
  btnRecordDelete.disabled = state.pending.has('record');
}

function switchView(view: View): void {
  state.view = view;
  const tab = view === 'grown' ? 'grown' : 'themes';
  tabButtons.forEach((b) => {
    const active = b.dataset.tab === tab;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-selected', String(active));
  });
  panels.forEach((p) => p.classList.toggle('hidden', p.dataset.panel !== view));
  renderAll();
}

// ============================================================
// テーマのモーダル
// ============================================================
function metricRow(m: Metric | null): HTMLElement {
  const row = el('div', 'metric-row');
  row.dataset.id = m?.id ?? newId();
  const label = document.createElement('input');
  label.type = 'text';
  label.maxLength = 20;
  label.placeholder = '項目（例：弾ける曲）';
  label.value = m?.label ?? '';
  label.className = 'metric-row__label';
  label.setAttribute('aria-label', '項目名');
  const unit = document.createElement('input');
  unit.type = 'text';
  unit.maxLength = 10;
  unit.placeholder = '単位';
  unit.value = m?.unit ?? '';
  unit.className = 'metric-row__unit';
  unit.setAttribute('aria-label', '単位');
  const better = document.createElement('select');
  better.className = 'metric-row__better';
  better.setAttribute('aria-label', '良くなる向き');
  [['up', '多いほど良い'], ['down', '少ないほど良い']].forEach(([v, t]) => {
    const opt = document.createElement('option');
    opt.value = v;
    opt.textContent = t;
    opt.selected = (m?.better ?? 'up') === v;
    better.appendChild(opt);
  });
  const remove = button('×', 'metric-row__remove', () => {
    row.remove();
    updateMetricButton();
  });
  remove.setAttribute('aria-label', 'この項目を外す');
  row.append(label, unit, better, remove);
  return row;
}

function updateMetricButton(): void {
  btnAddMetric.classList.toggle('hidden', metricRows.children.length >= MAX_METRICS);
}

function readMetrics(): Metric[] {
  return Array.from(metricRows.querySelectorAll<HTMLElement>('.metric-row')).map((row) => ({
    id: row.dataset.id || newId(),
    label: (row.querySelector('.metric-row__label') as HTMLInputElement).value.trim(),
    unit: (row.querySelector('.metric-row__unit') as HTMLInputElement).value.trim(),
    better: (row.querySelector('.metric-row__better') as HTMLSelectElement).value === 'down' ? 'down' : 'up',
  } as Metric)).filter((m) => m.label);
}

function openThemeModal(theme: Theme | null): void {
  state.themeEditingId = theme?.id ?? null;
  themeModalTitle.textContent = theme ? 'テーマを編集' : 'テーマを追加';
  btnThemeSubmit.textContent = theme ? '保存する' : '次へ';
  btnThemeDelete.classList.toggle('hidden', !theme);
  inputThemeTitle.value = theme?.title ?? '';
  inputThemeStart.value = theme?.startDate ?? todayKey();
  inputThemeStart.max = todayKey();
  metricRows.replaceChildren();
  (theme?.metrics ?? []).forEach((m) => metricRows.appendChild(metricRow(m)));
  updateMetricButton();
  themeExamples.replaceChildren();
  themeExamples.classList.toggle('hidden', !!theme);
  THEME_EXAMPLES.forEach((ex) => themeExamples.appendChild(button(ex, 'chip', () => {
    inputThemeTitle.value = ex;
    inputThemeTitle.focus();
  })));
  openOverlay(themeOverlay);
  if (!theme) window.setTimeout(() => inputThemeTitle.focus(), 50);
}

themeForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (!state.uid) return;
  const uid = state.uid;
  const title = inputThemeTitle.value.trim();
  const startDate = inputThemeStart.value;
  if (!title) {
    showToast('始めたことを入力してください');
    inputThemeTitle.focus();
    return;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    showToast('始めた日を選んでください');
    return;
  }
  if (startDate > todayKey()) {
    showToast('始めた日は今日以前にしてください');
    return;
  }
  const input = { title, startDate, metrics: readMetrics() };
  const editingId = state.themeEditingId;
  void run('theme', async () => {
    if (editingId) {
      await updateTheme(uid, editingId, input);
      track('theme_update');
      closeOverlay(themeOverlay);
      showToast('保存しました');
    } else {
      const id = await createTheme(uid, input);
      track('theme_create');
      closeOverlay(themeOverlay);
      state.detailId = id;
      state.themes = [{ id, ...input, createdAt: Date.now() }, ...state.themes.filter((t) => t.id !== id)];
      openDetail(id);
      openRecordModal(id, null);
    }
  }, '保存に失敗しました');
});

btnAddMetric.addEventListener('click', () => {
  if (metricRows.children.length >= MAX_METRICS) return;
  const row = metricRow(null);
  metricRows.appendChild(row);
  updateMetricButton();
  (row.querySelector('input') as HTMLInputElement).focus();
});

btnThemeDelete.addEventListener('click', () => {
  const theme = themeById(state.themeEditingId);
  if (!theme || !state.uid) return;
  const uid = state.uid;
  const ids = recordsOf(state.records, theme.id).map((r) => r.id);
  askConfirm(
    `「${theme.title}」を削除しますか？`,
    `このテーマの記録${ids.length}件もすべて削除されます。元に戻せません。`,
    '削除する',
    async () => {
      const ok = await run('theme', async () => {
        await deleteTheme(uid, theme.id, ids);
        track('theme_delete');
      }, '削除に失敗しました');
      if (ok) {
        closeOverlay(themeOverlay);
        state.detailId = null;
        switchView('themes');
        showToast('削除しました');
      }
    },
  );
});

// ============================================================
// 記録のモーダル
// ============================================================
function setPhoto(src: string): void {
  state.recordPhoto = src;
  photoPreview.classList.toggle('hidden', !src);
  btnPhotoRemove.classList.toggle('hidden', !src);
  if (src) photoPreviewImg.src = src;
  else photoPreviewImg.removeAttribute('src');
}

function openRecordModal(themeId: string, record: Snapshot | null): void {
  const theme = themeById(themeId);
  if (!theme) return;
  const list = recordsOf(state.records, themeId);
  const isStart = record ? record.id === list[0]?.id : list.length === 0;
  const latest = list[list.length - 1] ?? null;
  state.recordEditing = { themeId, record, isStart };

  recordModalTitle.textContent = isStart ? 'はじまりの記録' : record ? '記録を編集' : 'いまの記録';
  if (record) recordLead.textContent = `${theme.title}・${dayNo(theme, record.date)}の記録です。`;
  else if (isStart) recordLead.textContent = '始めたばかりの自分を、そのまま残しておきましょう。うまくできないことや不安も、あとでくらべると宝物になります。';
  else recordLead.textContent = `前回（${labelOf(latest!.date)}）から、いまの自分はどうですか？ できることは前回の内容を入れてあるので、足したり直したりしてください。`;

  inputRecordDate.value = record?.date ?? (isStart ? theme.startDate : todayKey());
  inputRecordDate.max = todayKey();
  inputRecordCans.value = (record?.cans ?? (isStart || !latest ? [] : latest.cans)).join('\n');
  inputRecordCannots.value = (record?.cannots ?? []).map((c) => c.text).join('\n');
  inputRecordWorries.value = (record?.worries ?? []).map((w) => w.text).join('\n');
  inputRecordNote.value = record?.note ?? '';
  inputRecordPhoto.value = '';
  setPhoto(record?.photo ?? '');

  metricInputs.replaceChildren();
  fieldMetrics.classList.toggle('hidden', theme.metrics.length === 0);
  theme.metrics.forEach((m) => {
    const id = `metric-in-${m.id}`;
    const wrap = el('div', 'metric-input');
    const label = textEl('label', 'metric-input__label', m.label);
    label.setAttribute('for', id);
    const input = document.createElement('input');
    input.type = 'number';
    input.step = 'any';
    input.inputMode = 'decimal';
    input.id = id;
    input.dataset.id = m.id;
    if (record && m.id in record.values) input.value = String(record.values[m.id]);
    else if (!record && latest && m.id in latest.values) input.placeholder = `前回 ${formatNumber(latest.values[m.id])}`;
    wrap.append(label, el('span', 'metric-input__box', [input, m.unit ? textEl('span', 'metric-input__unit', m.unit) : null]));
    metricInputs.appendChild(wrap);
  });

  btnRecordDelete.classList.toggle('hidden', !record);
  btnRecordSubmit.textContent = record ? '保存する' : '記録する';
  openOverlay(recordOverlay);
  [inputRecordCans, inputRecordCannots, inputRecordWorries, inputRecordNote].forEach((t) => {
    t.dispatchEvent(new Event('input'));
    autoGrow(t);
  });
  recordForm.scrollTop = 0;
}

function closeRecordModal(): void {
  closeOverlay(recordOverlay);
  state.recordEditing = null;
  setPhoto('');
}

/** 1行1つの入力を、既存の項目（id・状態）を引き継ぎながら配列にする */
function mergeCannots(text: string, prev: CannotItem[]): CannotItem[] {
  const pool = new Map(prev.map((c) => [normText(c.text), c]));
  return linesOf(text, MAX_ITEMS, MAX_ITEM).map((t) => {
    const old = pool.get(normText(t));
    return old ? { ...old, text: t } : { id: newId(), text: t, doneDate: '' };
  });
}

function mergeWorries(text: string, prev: WorryItem[]): WorryItem[] {
  const pool = new Map(prev.map((w) => [normText(w.text), w]));
  return linesOf(text, MAX_ITEMS, MAX_ITEM).map((t) => {
    const old = pool.get(normText(t));
    return old ? { ...old, text: t } : { id: newId(), text: t, status: 'yet' as WorryStatus };
  });
}

recordForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const editing = state.recordEditing;
  if (!editing || !state.uid || state.photoBusy) return;
  const uid = state.uid;
  const date = inputRecordDate.value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    showToast('記録する日を選んでください');
    return;
  }
  if (date > todayKey()) {
    showToast('記録する日は今日以前にしてください');
    return;
  }
  const values: Record<string, number> = {};
  let invalid = false;
  metricInputs.querySelectorAll<HTMLInputElement>('input').forEach((input) => {
    const raw = input.value.trim();
    if (!raw) return;
    const n = Number(raw);
    if (!Number.isFinite(n)) invalid = true;
    else values[input.dataset.id || ''] = n;
  });
  if (invalid) {
    showToast('数字の欄には数字を入れてください');
    return;
  }
  const prev = editing.record;
  const input: SnapshotInput = {
    themeId: editing.themeId,
    date,
    note: inputRecordNote.value,
    cans: linesOf(inputRecordCans.value, MAX_ITEMS, MAX_ITEM),
    cannots: mergeCannots(inputRecordCannots.value, prev?.cannots ?? []),
    worries: mergeWorries(inputRecordWorries.value, prev?.worries ?? []),
    values,
    photo: state.recordPhoto,
  };
  if (!input.note.trim() && !input.cans.length && !input.cannots.length && !input.worries.length
    && !Object.keys(values).length && !input.photo) {
    showToast('どれか1つは書いてみましょう');
    return;
  }
  void run('record', async () => {
    if (prev) {
      await updateRecord(uid, prev.id, input);
      track('record_update');
      showToast('保存しました');
    } else {
      await createRecord(uid, input);
      track('record_create', { kind: editing.isStart ? 'start' : 'now' });
      showToast(editing.isStart ? 'はじまりを記録しました' : 'いまを記録しました。くらべてみましょう');
      state.compareA = '';
      state.compareB = '';
    }
    closeRecordModal();
  }, '保存に失敗しました。写真を外すか、時間をおいてお試しください');
});

inputRecordPhoto.addEventListener('change', async () => {
  const file = inputRecordPhoto.files?.[0];
  inputRecordPhoto.value = '';
  if (!file || state.photoBusy) return;
  state.photoBusy = true;
  renderAll();
  try {
    setPhoto(await compressPhoto(file));
  } catch (err) {
    console.error(err);
    showToast('この写真は使えませんでした。別の写真をお試しください');
  } finally {
    state.photoBusy = false;
    renderAll();
  }
});

btnPhotoRemove.addEventListener('click', () => setPhoto(''));

btnRecordDelete.addEventListener('click', () => {
  const record = state.recordEditing?.record;
  if (!record || !state.uid) return;
  const uid = state.uid;
  askConfirm(
    `${labelOf(record.date)}の記録を削除しますか？`,
    'この記録の「できないこと」「悩み」の状態も消えます。元に戻せません。',
    '削除する',
    async () => {
      const ok = await run('record', async () => {
        await deleteRecord(uid, record.id);
        track('record_delete');
      }, '削除に失敗しました');
      if (ok) {
        closeRecordModal();
        showToast('削除しました');
      }
    },
  );
});

// ============================================================
// 確認ダイアログ
// ============================================================
btnConfirmCancel.addEventListener('click', () => {
  state.confirmAction = null;
  closeOverlay(confirmOverlay);
});

btnConfirmOk.addEventListener('click', () => {
  const action = state.confirmAction;
  state.confirmAction = null;
  closeOverlay(confirmOverlay);
  if (action) void action();
});

// ============================================================
// フィードバック
// ============================================================
feedbackBtn.addEventListener('click', () => {
  openOverlay(feedbackOverlay);
  window.setTimeout(() => inputFeedbackMessage.focus(), 50);
});
btnFeedbackClose.addEventListener('click', () => closeOverlay(feedbackOverlay));

btnFeedbackSend.addEventListener('click', async () => {
  const message = inputFeedbackMessage.value.trim();
  if (!message) {
    showToast('内容を入力してください');
    return;
  }
  if (btnFeedbackSend.disabled) return;
  btnFeedbackSend.disabled = true;
  btnFeedbackSend.textContent = '送信中…';
  const ok = await submitFeedback(message);
  btnFeedbackSend.disabled = false;
  btnFeedbackSend.textContent = '送信する';
  if (ok) {
    inputFeedbackMessage.value = '';
    closeOverlay(feedbackOverlay);
    showToast('送信しました。ありがとうございます！');
  } else {
    showToast('送信に失敗しました。時間をおいて再度お試しください');
  }
});

// ============================================================
// モーダルの開閉
// ============================================================
$('btn-theme-close').addEventListener('click', () => closeOverlay(themeOverlay));
$('btn-theme-cancel').addEventListener('click', () => closeOverlay(themeOverlay));
$('btn-record-close').addEventListener('click', closeRecordModal);
$('btn-record-cancel').addEventListener('click', closeRecordModal);

feedbackOverlay.addEventListener('click', (e) => {
  if (e.target === feedbackOverlay) closeOverlay(feedbackOverlay);
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (confirmOverlay.classList.contains('is-open')) {
    state.confirmAction = null;
    closeOverlay(confirmOverlay);
    return;
  }
  if (recordOverlay.classList.contains('is-open')) closeRecordModal();
  [themeOverlay, feedbackOverlay].forEach(closeOverlay);
});

// ============================================================
// 画面切り替え・ボタン
// ============================================================
tabButtons.forEach((b) => b.addEventListener('click', () => {
  switchView(b.dataset.tab === 'grown' ? 'grown' : 'themes');
}));
$('btn-back').addEventListener('click', () => switchView('themes'));
$('btn-add-theme').addEventListener('click', () => openThemeModal(null));
$('btn-edit-theme').addEventListener('click', () => openThemeModal(themeById(state.detailId)));
$('btn-add-record').addEventListener('click', () => { if (state.detailId) openRecordModal(state.detailId, null); });
btnFab.addEventListener('click', () => {
  if (state.view === 'detail' && state.detailId) openRecordModal(state.detailId, null);
  else openThemeModal(null);
});

// ============================================================
// Auth
// ============================================================
btnGoogleLogin.addEventListener('click', async () => {
  if (btnGoogleLogin.disabled) return;
  btnGoogleLogin.disabled = true;
  try {
    await loginWithGoogle();
    track('login');
  } catch (err) {
    console.error(err);
    const code = (err as { code?: string }).code;
    if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
      showToast('ログインに失敗しました。もう一度お試しください');
    }
  } finally {
    btnGoogleLogin.disabled = false;
  }
});

btnLogout.addEventListener('click', async () => {
  try {
    await logout();
  } catch (err) {
    console.error(err);
    showToast('ログアウトに失敗しました');
  }
});

function stopSubscriptions(): void {
  state.unsubscribers.forEach((u) => u());
  state.unsubscribers = [];
}

onAuthChange((user: User | null) => {
  stopSubscriptions();
  if (!user) {
    state.uid = null;
    state.themes = [];
    state.records = [];
    state.loaded = false;
    state.detailId = null;
    state.view = 'themes';
    loginScreen.classList.remove('hidden');
    appEl.classList.add('hidden');
    userInfo.classList.add('hidden');
    closeRecordModal();
    [themeOverlay, confirmOverlay, feedbackOverlay].forEach(closeOverlay);
    return;
  }
  state.uid = user.uid;
  loginScreen.classList.add('hidden');
  appEl.classList.remove('hidden');
  userInfo.classList.remove('hidden');
  userAvatar.src = user.photoURL ?? '';
  userAvatar.classList.toggle('hidden', !user.photoURL);
  userName.textContent = user.displayName ?? '';
  switchView('themes');

  const onError = (err: Error): void => {
    console.error(err);
    showToast('データの読み込みに失敗しました。再読み込みしてください');
  };
  const waiting = new Set(['themes', 'records']);
  const loadedOne = (key: string): void => {
    if (waiting.delete(key) && waiting.size === 0) state.loaded = true;
  };
  state.unsubscribers.push(subscribeThemes(user.uid, (items) => { state.themes = items; loadedOne('themes'); renderAll(); }, onError));
  state.unsubscribers.push(subscribeRecords(user.uid, (items) => { state.records = items; loadedOne('records'); renderAll(); }, onError));
});

// 日付が変わったら経過日数などを更新する
let lastDay = todayKey();
window.setInterval(() => {
  const t = todayKey();
  if (t !== lastDay) {
    lastDay = t;
    renderAll();
  }
}, 60 * 1000);

initTextareas();
