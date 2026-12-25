// 地点の記録（AI との対話で利用者が採用した内容）。ブラウザの localStorage に、世界ごとに保存する。
// 世界は seed・生成パラメータ・地質年代で決まるので、同じ条件で生成し直せば同じセルに同じ記録が戻る。
import { DEFAULT_DRIFT_MYR, type World } from '../types/world';

/** 記録の保存先となる世界の識別子（seed・パラメータ・地質年代・海面の決め方） */
export function worldKey(world: World): string {
  const p = world.params;
  const key = [p.seed, p.oceanFraction, p.globalTemperature, p.moisture, p.manaOutput, p.plateCount, world.ageMyr, world.calibMode].join('|');
  // 地形モデル 1 の世界は、版の項目ができる前と同じ鍵のまま（保存した記録と歴史を引き継ぐ）
  const tv = p.terrainVersion ?? 1;
  if (tv === 1) return key;
  // 地形モデル 3 は分裂時間でも大陸図が変わる（版 2 の鍵は今までのまま）
  // 地形モデル 4 の分裂時間はシードで決まるので、鍵に入れない
  return tv === 3 ? `${key}|t3|d${p.driftMyr ?? DEFAULT_DRIFT_MYR}` : `${key}|t${tv}`;
}

export const RECORD_FIELDS = ['name', 'climateCulture', 'ecosystem', 'industry', 'religion'] as const;
export type RecordField = (typeof RECORD_FIELDS)[number];

export const RECORD_FIELD_LABEL: Record<RecordField, string> = {
  name: '都市名',
  climateCulture: '気候に根ざした文化',
  ecosystem: '生態系',
  industry: '産業',
  religion: '宗教',
};

export interface RecordEntry {
  value: string;
  /** なぜこの地点でそうなるか（環境データに基づく説明） */
  why: string;
  /** 引用した根拠 ID（E1, E2, …） */
  evidence: string[];
  /** 引用した根拠の写し（ID は地点・年ごとに振り直すので、保存時の型・対象範囲・値を残す） */
  cited?: { id: string; group: string; label: string; value: string; scope: { level: string; target: number; year: number | null } }[];
}

export interface PointRecord {
  /** worldKey */
  world: string;
  cell: number;
  gx: number;
  gy: number;
  fields: Partial<Record<RecordField, RecordEntry>>;
  savedAt: string;
}

const KEY_PREFIX = 'isekai-world-map:records:v1:';

/** テストで差し替えられるよう、Storage は引数で受け取る */
type KV = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): KV | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadRecords(key: string, storage: KV | null = defaultStorage()): Record<number, PointRecord> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(KEY_PREFIX + key);
    if (!raw) return {};
    const data = JSON.parse(raw) as Record<string, PointRecord>;
    const out: Record<number, PointRecord> = {};
    for (const [k, v] of Object.entries(data)) if (v && typeof v === 'object' && v.fields) out[Number(k)] = v;
    return out;
  } catch {
    return {};
  }
}

function persist(key: string, records: Record<number, PointRecord>, storage: KV | null) {
  storage?.setItem(KEY_PREFIX + key, JSON.stringify(records));
}

/** 記録を保存（同じセルの既存の記録には項目単位で上書き）し、その世界の全記録を返す */
export function saveRecord(rec: PointRecord, storage: KV | null = defaultStorage()): Record<number, PointRecord> {
  const all = loadRecords(rec.world, storage);
  const prev = all[rec.cell];
  all[rec.cell] = { ...rec, fields: { ...(prev?.fields ?? {}), ...rec.fields } };
  persist(rec.world, all, storage);
  return all;
}

export function deleteRecord(key: string, cell: number, storage: KV | null = defaultStorage()): Record<number, PointRecord> {
  const all = loadRecords(key, storage);
  delete all[cell];
  persist(key, all, storage);
  return all;
}
