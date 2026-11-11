/** 数値の「良くなった」向き（up = 大きいほど良い / down = 小さいほど良い） */
export type Direction = 'up' | 'down';

/** 悩み・不安のその後 */
export type WorryStatus = 'yet' | 'solved' | 'gone';

/** テーマごとに追いかける数値の項目 */
export interface Metric {
  id: string;
  label: string;
  unit: string;
  better: Direction;
}

/** テーマ（Firestore: users/{uid}/themes） */
export interface Theme {
  id: string;
  title: string;
  startDate: string; // YYYY-MM-DD 始めた日
  metrics: Metric[];
  createdAt: number;
}

/** できないこと（できるようになったら doneDate が入る） */
export interface CannotItem {
  id: string;
  text: string;
  doneDate: string; // 空文字 = まだ
}

/** 悩み・不安 */
export interface WorryItem {
  id: string;
  text: string;
  status: WorryStatus;
}

/** ある時点の自分の記録（Firestore: users/{uid}/records） */
export interface Snapshot {
  id: string;
  themeId: string;
  date: string; // YYYY-MM-DD
  note: string;
  cans: string[];
  cannots: CannotItem[];
  worries: WorryItem[];
  values: Record<string, number>; // metricId -> 値
  photo: string; // JPEG の data URL（なしは空文字）
  createdAt: number;
}
