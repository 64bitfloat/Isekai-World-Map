import { create } from 'zustand';
import { DEFAULT_PARAMS, type World, type WorldParams } from '../types/world';
import { advanceDeepTime, generateWorld, recalibrateWorld } from '../engine/world';
import type { LayerId } from '../renderer/mapRenderer';
import type { History } from '../engine/history';
import { buildPhase1, newPhase1, type Phase1Spec } from '../engine/continentSpec';
import { HistorySession, parseSave, type AdvanceLimit, type AdvanceResult, type Policy, type SessionSave } from '../engine/historySession';
import { deleteRecord, loadRecords, saveRecord, worldKey, type PointRecord } from '../ai/records';

export type PoliticalMode = 'nation' | 'culture' | 'religion';

export interface Selection {
  gx: number;
  gy: number;
}

interface WorldState {
  params: WorldParams;
  world: World | null;
  layer: LayerId;
  /** 処理中メッセージ（null = 待機） */
  busy: string | null;
  selected: Selection | null;
  /** ゲームのフェーズ: 1 = 惑星づくり（大陸図を作り直せる）/ 2 = 大陸図を固定して歴史を作る */
  phase: 1 | 2;
  /** フェーズ 1 の大陸図を作った操作の記録（同じ大陸図を作り直すため） */
  phase1: Phase1Spec;
  /** フェーズ 2 の進行（null = まだ始めていない） */
  session: HistorySession | null;
  /** 進行の更新を画面に伝える番号 */
  sessionRev: number;
  /** 最後に進めた結果 */
  lastAdvance: AdvanceResult | null;
  /** 歴史（フェーズ 2 で計算済みの年まで） */
  history: History | null;
  year: number;
  /** 国家タブで選択中の国 */
  polity: number | null;
  /** 政治レイヤーに交易路を重ねる */
  showTrade: boolean;
  setShowTrade: (v: boolean) => void;
  /** 政治レイヤーの塗り分け: 国家 / 民族 / 宗教 */
  politicalMode: PoliticalMode;
  setPoliticalMode: (m: PoliticalMode) => void;
  ensureHistory: () => void;
  /** フェーズ 2 を始める（大陸図を固定）。resume なら保存した続きから */
  startPhase2: (resume?: boolean) => void;
  /** フェーズ 1 に戻る（歴史の進行は保存したまま閉じる） */
  backToPhase1: () => void;
  advanceHistory: (limit: AdvanceLimit) => void;
  resolveCard: (keys: string[]) => void;
  /** 同じ大陸で、year 年から歴史をやり直す（0 なら最初から） */
  restartHistory: (year: number) => void;
  setPolicy: (p: Partial<Policy>) => void;
  toggleWatch: (id: number) => void;
  /** 保存ファイル（JSON）から、大陸図と歴史の進行を読み込む */
  loadSave: (save: SessionSave) => void;
  setYear: (y: number) => void;
  selectPolity: (id: number | null) => void;
  setParams: (p: Partial<WorldParams>) => void;
  generate: (seed?: string) => void;
  recalibrate: () => void;
  deepTime: () => void;
  setLayer: (l: LayerId) => void;
  select: (s: Selection | null) => void;
  /** 地点の記録（セル → 記録）。世界の seed ごとに localStorage へ保存 */
  records: Record<number, PointRecord>;
  saveRecord: (r: PointRecord) => void;
  deleteRecord: (cell: number) => void;
}

const SAVE_PREFIX = 'isekai.history.';
const saveKey = (w: World) => SAVE_PREFIX + worldKey(w);
export function loadSessionSave(w: World): SessionSave | null {
  try {
    const raw = localStorage.getItem(saveKey(w));
    return raw ? parseSave(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}
function storeSession(s: HistorySession) {
  try {
    localStorage.setItem(saveKey(s.world), JSON.stringify(s.save()));
  } catch {
    // 保存できなくても進行は続ける（容量超過など）
  }
}

/** UI に描画の機会を与えてから重い処理を走らせる */
function defer(fn: () => void) {
  setTimeout(fn, 30);
}

export const useWorldStore = create<WorldState>((set, get) => ({
  params: { ...DEFAULT_PARAMS },
  world: null,
  layer: 'parchment',
  busy: null,
  selected: null,
  phase: 1,
  phase1: newPhase1(),
  session: null,
  sessionRev: 0,
  lastAdvance: null,
  history: null,
  year: 0,
  polity: null,
  showTrade: true,
  records: {},
  saveRecord: (r) => set({ records: saveRecord(r) }),
  deleteRecord: (cell) => {
    const w = get().world;
    if (w) set({ records: deleteRecord(worldKey(w), cell) });
  },
  setShowTrade: (showTrade) => set({ showTrade }),
  politicalMode: 'nation',
  setPoliticalMode: (politicalMode) => set({ politicalMode }),

  // 一括計算はしない。歴史はフェーズ 2 で少しずつ進める
  ensureHistory: () => {
    if (!get().session) get().startPhase2(false);
  },

  startPhase2: (resume = true) => {
    const { world, phase1 } = get();
    if (!world) return;
    const save = resume ? loadSessionSave(world) : null;
    set({ busy: save ? `保存した歴史（${save.year} 年まで）を再生中…` : '歴史を始める準備中…' });
    defer(() => {
      const w = get().world;
      if (!w) return set({ busy: null });
      const s = save ? HistorySession.restore(w, save) : new HistorySession(w, phase1);
      if (!save) s.advance({ turns: 1 });
      storeSession(s);
      set({ phase: 2, layer: 'political', session: s, history: s.history, year: Math.max(0, s.year), busy: null, polity: null, sessionRev: get().sessionRev + 1, lastAdvance: null });
    });
  },

  backToPhase1: () => set({ phase: 1, session: null, history: null, polity: null, lastAdvance: null }),

  advanceHistory: (limit) => {
    const s = get().session;
    if (!s || s.pending) return;
    set({ busy: '歴史を進めています…' });
    defer(() => {
      const r = s.advance(limit);
      storeSession(s);
      set({ history: s.history, year: Math.max(0, s.year), busy: null, sessionRev: get().sessionRev + 1, lastAdvance: r });
    });
  },

  resolveCard: (keys) => {
    const s = get().session;
    if (!s || !s.pending) return;
    s.resolve(keys);
    storeSession(s);
    set({ sessionRev: get().sessionRev + 1 });
  },

  restartHistory: (year) => {
    const s = get().session;
    if (!s) return;
    set({ busy: year > 0 ? `${year} 年からやり直すため、それまでの選択を再生中…` : '同じ大陸で歴史を最初からやり直します…' });
    defer(() => {
      const r = s.rewind(year);
      if (r.year < 0) r.advance({ turns: 1 });
      storeSession(r);
      set({ session: r, history: r.history, year: Math.max(0, r.year), busy: null, polity: null, sessionRev: get().sessionRev + 1, lastAdvance: null });
    });
  },

  setPolicy: (p) => {
    const s = get().session;
    if (!s) return;
    s.policy = { ...s.policy, ...p };
    storeSession(s);
    set({ sessionRev: get().sessionRev + 1 });
  },

  toggleWatch: (id) => {
    const s = get().session;
    if (!s) return;
    const w = s.policy.watched;
    get().setPolicy({ watched: w.includes(id) ? w.filter((x) => x !== id) : [...w, id] });
  },

  loadSave: (save) => {
    set({ busy: '保存ファイルから大陸図を作り直し、歴史を再生中…' });
    defer(() => {
      const w = buildPhase1(save.phase1);
      const s = HistorySession.restore(w, save);
      storeSession(s);
      set({
        world: w, params: { ...save.phase1.params }, phase1: save.phase1, phase: 2, layer: 'political', session: s, history: s.history,
        year: Math.max(0, s.year), busy: null, selected: null, polity: null, records: loadRecords(worldKey(w)), sessionRev: get().sessionRev + 1, lastAdvance: null,
      });
    });
  },

  setYear: (year) => set({ year }),
  selectPolity: (polity) => set({ polity }),

  setParams: (p) => set({ params: { ...get().params, ...p } }),

  generate: (seed) => {
    const params = { ...get().params, ...(seed !== undefined ? { seed } : {}) };
    set({ params, busy: '新しい世界を生成中…' });
    defer(() => {
      const world = generateWorld(params);
      set({ world, phase: 1, phase1: newPhase1(params), session: null, busy: null, selected: null, history: null, polity: null, records: loadRecords(worldKey(world)) });
    });
  },

  recalibrate: () => {
    const { world, params } = get();
    if (!world) return;
    set({ busy: '海面水準を再計算中…' });
    defer(() => {
      const w = recalibrateWorld(world, params);
      const p1 = get().phase1;
      set({ world: w, phase: 1, phase1: { ...p1, ops: [...p1.ops, { op: 'recalibrate', params: { ...params } }] }, session: null, busy: null, history: null, polity: null, records: loadRecords(worldKey(w)) });
    });
  },

  deepTime: () => {
    const { world } = get();
    if (!world) return;
    set({ busy: 'プレートを 5,000万年 移動中…' });
    defer(() => {
      const w = advanceDeepTime(world);
      const p1 = get().phase1;
      set({ world: w, phase: 1, phase1: { ...p1, ops: [...p1.ops, { op: 'deep' }] }, session: null, busy: null, history: null, polity: null, records: loadRecords(worldKey(w)) });
    });
  },

  setLayer: (layer) => set({ layer }),
  select: (selected) => set({ selected }),
}));
