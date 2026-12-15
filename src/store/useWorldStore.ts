import { create } from 'zustand';
import { DEFAULT_PARAMS, type World, type WorldParams } from '../types/world';
import { advanceDeepTime, generateWorld, recalibrateWorld } from '../engine/world';
import type { LayerId } from '../renderer/mapRenderer';
import { HISTORY_YEARS, simulateHistory, type History } from '../engine/history';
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
  /** 歴史シミュレーション（政治レイヤー・国家タブを開いたときに計算） */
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
  history: null,
  year: HISTORY_YEARS,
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

  ensureHistory: () => {
    const { world, history } = get();
    if (!world || (history && history.world === world)) return;
    set({ busy: '3000年の歴史をシミュレート中…' });
    defer(() => {
      const w = get().world;
      if (!w) return set({ busy: null });
      set({ history: simulateHistory(w), busy: null, polity: null });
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
      set({ world, busy: null, selected: null, history: null, polity: null, records: loadRecords(worldKey(world)) });
      if (get().layer === 'political') get().ensureHistory();
    });
  },

  recalibrate: () => {
    const { world, params } = get();
    if (!world) return;
    set({ busy: '海面水準を再計算中…' });
    defer(() => {
      const w = recalibrateWorld(world, params);
      set({ world: w, busy: null, history: null, polity: null, records: loadRecords(worldKey(w)) });
      if (get().layer === 'political') get().ensureHistory();
    });
  },

  deepTime: () => {
    const { world } = get();
    if (!world) return;
    set({ busy: 'プレートを 5,000万年 移動中…' });
    defer(() => {
      const w = advanceDeepTime(world);
      set({ world: w, busy: null, history: null, polity: null, records: loadRecords(worldKey(w)) });
      if (get().layer === 'political') get().ensureHistory();
    });
  },

  setLayer: (layer) => {
    set({ layer });
    if (layer === 'political') get().ensureHistory();
  },
  select: (selected) => set({ selected }),
}));
