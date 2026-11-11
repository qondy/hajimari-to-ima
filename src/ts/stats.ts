import { addDays, parseKey, todayKey } from './dates';
import { CannotItem, Metric, Snapshot, Theme, WorryStatus } from './types';

export const WORRY_LABELS: Record<WorryStatus, string> = {
  yet: 'まだ',
  solved: '解決した',
  gone: '気にならなくなった',
};

export const THEME_EXAMPLES = ['ギター', '英会話', '筋トレ', 'ランニング', '料理', 'プログラミング', '絵を描く', '新しい仕事'];

/** 比べどき（始めた日からの節目） */
export const MILESTONES = [
  { days: 30, label: '1か月' },
  { days: 90, label: '3か月' },
  { days: 182, label: '半年' },
  { days: 365, label: '1年' },
  { days: 730, label: '2年' },
];

export function daysBetween(from: string, to: string): number {
  return Math.round((parseKey(to).getTime() - parseKey(from).getTime()) / 86_400_000);
}

/** 始めた日からの経過を「◯日」「◯か月」「◯年◯か月」で */
export function elapsedLabel(from: string, to: string): string {
  const days = Math.max(0, daysBetween(from, to));
  if (days < 60) return `${days}日`;
  const a = parseKey(from);
  const b = parseKey(to);
  let months = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
  if (b.getDate() < a.getDate()) months -= 1;
  if (months < 12) return `${months}か月`;
  const y = Math.floor(months / 12);
  const m = months % 12;
  return m ? `${y}年${m}か月` : `${y}年`;
}

export function recordsOf(records: Snapshot[], themeId: string): Snapshot[] {
  return records.filter((r) => r.themeId === themeId); // 日付順で購読済み
}

/** まだ記録していない節目のうち、いちばん新しいもの */
export function dueMilestone(theme: Theme, list: Snapshot[]): { days: number; label: string } | null {
  if (list.length === 0) return null;
  const elapsed = daysBetween(theme.startDate, todayKey());
  const reached = MILESTONES.filter((m) => elapsed >= m.days);
  if (reached.length === 0) return null;
  const m = reached[reached.length - 1];
  const since = addDays(theme.startDate, m.days);
  if (list.some((r) => r.date >= since)) return null;
  return m;
}

/** 次の節目 */
export function nextMilestone(theme: Theme): { days: number; label: string; left: number } | null {
  const elapsed = daysBetween(theme.startDate, todayKey());
  const m = MILESTONES.find((x) => x.days > elapsed);
  return m ? { ...m, left: m.days - elapsed } : null;
}

export interface MetricDiff {
  metric: Metric;
  before: number | null;
  after: number | null;
  diff: number | null;
  rate: number | null; // %
  improved: boolean | null;
}

export function metricDiffs(metrics: Metric[], a: Snapshot, b: Snapshot): MetricDiff[] {
  return metrics.map((metric) => {
    const before = metric.id in a.values ? a.values[metric.id] : null;
    const after = metric.id in b.values ? b.values[metric.id] : null;
    if (before === null || after === null) return { metric, before, after, diff: null, rate: null, improved: null };
    const diff = after - before;
    const rate = before !== 0 ? (diff / Math.abs(before)) * 100 : null;
    const improved = diff === 0 ? null : (metric.better === 'up' ? diff > 0 : diff < 0);
    return { metric, before, after, diff, rate, improved };
  });
}

export function formatNumber(n: number): string {
  return Number.isInteger(n) ? n.toLocaleString('ja-JP') : n.toLocaleString('ja-JP', { maximumFractionDigits: 2 });
}

const norm = (s: string): string => s.replace(/\s+/g, '').toLowerCase();

/** b にあって a にない「できること」 */
export function newCans(a: Snapshot, b: Snapshot): string[] {
  const set = new Set(a.cans.map(norm));
  return b.cans.filter((c) => !set.has(norm(c)));
}

export interface GrownItem {
  item: CannotItem;
  record: Snapshot;
  theme: Theme;
}

/** できるようになったこと（新しい順） */
export function grownItems(themes: Theme[], records: Snapshot[]): GrownItem[] {
  const byId = new Map(themes.map((t) => [t.id, t]));
  const out: GrownItem[] = [];
  records.forEach((record) => {
    const theme = byId.get(record.themeId);
    if (!theme) return;
    record.cannots.forEach((item) => { if (item.doneDate) out.push({ item, record, theme }); });
  });
  out.sort((x, y) => y.item.doneDate.localeCompare(x.item.doneDate));
  return out;
}

export function countGrown(list: Snapshot[]): number {
  return list.reduce((n, r) => n + r.cannots.filter((c) => c.doneDate).length, 0);
}

export function countSettled(list: Snapshot[]): number {
  return list.reduce((n, r) => n + r.worries.filter((w) => w.status !== 'yet').length, 0);
}

/** テキストエリア（1行1つ）を配列に */
export function linesOf(text: string, max: number, maxLen: number): string[] {
  return text.split('\n').map((s) => s.trim().slice(0, maxLen)).filter(Boolean).slice(0, max);
}
