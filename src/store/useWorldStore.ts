import { create } from 'zustand';
import { DEFAULT_PARAMS, type TerrainVersion, type World, type WorldParams } from '../types/world';
import { generateWorld, recalibrateWorld } from '../engine/world';
import { RENDER_W, type LayerId } from '../renderer/mapRenderer';
import type { History } from '../engine/history';
import type { MapFilter } from '../engine/mapStatus';
import { provincePixel } from '../renderer/politicalRenderer';
import { buildPhase1, newPhase1, type Phase1Spec } from '../engine/continentSpec';
import { HistorySession, parseSave, type NameOverrides, type AdvanceLimit, type AdvanceResult, type Policy, type SessionSave } from '../engine/historySession';
import { capitalPairLit, type CapitalPair } from '../engine/nationCompare';
import { placeLit } from '../engine/placeLabel';
import type { BookPlace } from '../engine/textbook';
import { deleteRecord, loadRecords, saveRecord, worldKey, type PointRecord } from '../ai/records';

export type PoliticalMode = 'nation' | 'culture' | 'family' | 'religion';

export interface Selection {
  gx: number;
  gy: number;
}

/** 地図で灯す項目。province は特産の産地（good = どの特産の産地として押したか）。capitals は遷都の旧首都と新首都（id = 新首都の区画。次の作業 43 周目）。
 *  book は教科書から移ってきた場所（id = 区画、−1 = 場所のない章の年。label = 教科書の文。次の作業 46 周目） */
export type Highlight =
  | { kind: 'culture' | 'religion' | 'demonLanguage' | 'province'; id: number; good?: string }
  | { kind: 'capitals'; id: number; pair: CapitalPair }
  | { kind: 'book'; id: number; year: number; polity: number | null; label: string };

export type DrawerTab = 'nation' | 'language' | 'religion' | 'point' | 'stats' | 'history' | 'settings';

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
  /** 国のポップアップを出す位置（地図の中の画面座標。地図で国を押した点）。null なら地図の左上 */
  popupAt: { x: number; y: number } | null;
  /** 政治レイヤーに交易路を重ねる */
  showTrade: boolean;
  setShowTrade: (v: boolean) => void;
  /** 交易品（塩）の流れの矢印を地図に描くか（既定は描かない。常時表示にしない） */
  showGoods: boolean;
  setShowGoods: (v: boolean) => void;
  /** 海流タブの流れの粒子のアニメーション（表示のみ。既定は OS の「視差効果を減らす」設定がなければ動かす） */
  animateCurrents: boolean;
  setAnimateCurrents: (v: boolean) => void;
  /** マナタブの流動の粒子のアニメーション（表示のみ。次の作業 14 周目。既定は海流と同じく「視差効果を減らす」設定がなければ動かす） */
  animateMana: boolean;
  setAnimateMana: (v: boolean) => void;
  /** 民族・語族の表示に重ねる言語の移動の矢印 / 人類の移動（外洋の航路の発見・植民）の矢印（次の作業 16 周目。表示のみ。既定は描く） */
  showLangMoves: boolean;
  setShowLangMoves: (v: boolean) => void;
  showPeopleMoves: boolean;
  setShowPeopleMoves: (v: boolean) => void;
  /** 宗教の表示に重ねる宗教の伝播の矢印（次の作業 18 周目。表示のみ。既定は描く。言語・人の矢印とは別に出し隠しする） */
  showFaithMoves: boolean;
  setShowFaithMoves: (v: boolean) => void;
  /** 移動の矢印の上を流れる粒子のアニメーション（既定は海流・マナと同じく「視差効果を減らす」設定がなければ動かす） */
  animateMoves: boolean;
  setAnimateMoves: (v: boolean) => void;
  /** 政治レイヤーの塗り分け: 国家 / 民族 / 宗教 */
  politicalMode: PoliticalMode;
  setPoliticalMode: (m: PoliticalMode) => void;
  ensureHistory: () => void;
  /** フェーズ 2 を始める（大陸図を固定）。resume なら保存した続きから。
   *  新しく始めるとき、この大陸に自動保存した続きがあれば confirm で確かめる（false なら何も変えない） */
  startPhase2: (resume?: boolean, confirm?: ConfirmFn) => void;
  /** 前回の画面（惑星パラメータ・フェーズ・表示年）を自動保存から戻す。戻せる記録がなければ false */
  restoreLast: () => boolean;
  /** フェーズ 1 に戻る（歴史の進行は保存したまま閉じる） */
  backToPhase1: () => void;
  advanceHistory: (limit: AdvanceLimit) => void;
  resolveCard: (keys: string[]) => void;
  /** 同じ大陸で、year 年から歴史をやり直す（0 なら最初から） */
  restartHistory: (year: number) => void;
  /** 歴史用シード（'' = 世界のシード。導入前と同じ乱数の系列）。次に歴史を始めるときに使う */
  historySeed: string;
  setHistorySeed: (seed: string) => void;
  /** 同じ大陸で、この歴史用シードを使って歴史を最初からやり直す（これまでの選択は消える） */
  restartWithHistorySeed: (seed: string) => void;
  setPolicy: (p: Partial<Policy>) => void;
  toggleWatch: (id: number) => void;
  /** 保存ファイル（JSON）から、大陸図と歴史の進行を読み込む */
  loadSave: (save: SessionSave, confirm?: ConfirmFn) => void;
  setYear: (y: number) => void;
  /** 国を選ぶ。at を渡すと、その点の近くにポップアップを出す（省くと左上） */
  selectPolity: (id: number | null, at?: { x: number; y: number } | null) => void;
  /**
   * 引き出しの中の一覧・年代記から国を選ぶ（次の作業 42 周目）。狭い画面では引き出しが詳細を覆うので、引き出しを閉じて詳細を前に出し、
   * 概要のタブから見せて、戻り先（detailFrom）を覚える。広い画面では引き出しと詳細を並べる。
   * どちらの幅でも、詳細は国家の地図の上に出るので、ほかの地図を見ていたら国家に切り替える（次の作業 43 周目）
   */
  openNation: (id: number, narrow: boolean) => void;
  /** 国の詳細を開いた引き出しのタブ（狭い画面で「戻る」を出す）。地図で国を押したとき・詳細を閉じたときは null */
  detailFrom: DrawerTab | null;
  /** 狭い画面で一覧から詳細へ移った回数（変わるたびに詳細を概要の先頭から見せる） */
  detailRev: number;
  setParams: (p: Partial<WorldParams>) => void;
  /**
   * 大陸図を作る。今と違うシードなら新しい世界なので、地形の版は既定（生成した時点で分裂済み）に戻す。今と同じシード（省略を含む）なら今の版のまま作り直す。
   * terrainVersion を渡すと、その版で作る（前の版の大陸の再現）
   */
  generate: (seed?: string, terrainVersion?: TerrainVersion) => void;
  recalibrate: () => void;
  setLayer: (l: LayerId) => void;
  select: (s: Selection | null) => void;
  /** 1 ターン戻す（止まっているカードがあれば、そのターンの初めへ） */
  stepBack: () => void;
  /** index 番目の選択の直前に戻り、そのカードをもう一度出す */
  backToChoice: (index: number) => void;
  /** 全自動: 手動の設定を変えずに、すべての分岐点を乱数に任せて 3000 年まで進める（少しずつ、止められる） */
  autoRun: { from: number; stop: boolean } | null;
  startAutoRun: () => void;
  stopAutoRun: () => void;
  /** 自動保存の状態（失敗を黙殺しない） */
  saveStatus: SaveStatus | null;
  /** 地図の絞り込み（国家表示） */
  mapFilter: MapFilter;
  setMapFilter: (f: MapFilter) => void;
  /** 地図をこの位置へ動かす要求（地図画素座標、rev が変わるたびに動かす）。fit があれば、その幅・高さが見える範囲に収まる倍率にする */
  focus: { x: number; y: number; zoom: number; rev: number; fit?: { w: number; h: number } } | null;
  /** その区画へ地図を動かす（zoom を省くと拡大はせず移動だけ） */
  focusProvince: (prov: number, zoom?: number) => void;
  /** 遷都の旧首都と新首都を地図に灯し、両方が見える位置へ動かす（null なら消す）。狭い画面では、地図を覆う詳細を帯だけに畳む（次の作業 43 周目） */
  showCapitals: (pair: CapitalPair | null) => void;
  /**
   * 教科書の章・出来事・国から、その年の地図へ移る（次の作業 46 周目）。年・国・地図の種類を合わせ、場所に印を付けて動かす。
   * 狭い画面では地図を覆う引き出しを閉じ、国の詳細は出さずに戻り先を覚える
   */
  showBookPlace: (x: Omit<BookPlace, 'province'> & { province: number | null; label: string }, narrow: boolean) => void;
  /** 狭い画面で、首都の位置を見せるために詳細を畳んでいるか（灯している間だけ効く） */
  detailMini: boolean;
  setDetailMini: (v: boolean) => void;
  /** 選択カードを畳む */
  cardsCollapsed: boolean;
  setCardsCollapsed: (v: boolean) => void;
  /** 右の引き出し（タブ）。選択カードと同じ右側を使うので、開くとカードは畳む */
  drawer: DrawerTab | null;
  setDrawer: (t: DrawerTab | null) => void;
  /**
   * 画面の幅の区分が変わった（端末の回転・ウィンドウの大きさの変更。次の作業 44 周目）。狭くなった時に国の詳細と引き出しが両方開いていれば、
   * 詳細を覆う引き出しを畳み、一覧から選んだときと同じく戻り先を覚える。広く戻した時は、ここで畳んだ引き出しだけを開き直す
   */
  fitWidth: (narrow: boolean) => void;
  /** 幅が狭くなって畳んだ引き出し（開き直す・別の国を一覧で選ぶ・詳細を閉じると忘れる） */
  foldedDrawer: DrawerTab | null;
  /** 畳んだ国家一覧を開き直した回数。幅で行の高さが変わるので、選んでいる国の行が見える所まで送る */
  listReveal: number;
  /** 下の操作バーの補助の段（表示・やり直す）を畳むか */
  barCollapsed: boolean;
  setBarCollapsed: (v: boolean) => void;
  /** 言語（民族）・宗教の一覧で開いている項目。地図でその分布の州を淡く灯す（閉じたら消える） */
  /** 言語・宗教の一覧で開いた項目（demonLanguage の id は demonLanguages(h) の並びの番号） */
  highlight: Highlight | null;
  setHighlight: (h: Highlight | null) => void;
  /** 国のポップアップをドラッグで動かした位置（地図の中の左上の座標）。null なら押した点の近くに自動で置く。再読み込みまで保つ */
  popupPos: { left: number; top: number } | null;
  setPopupPos: (p: { left: number; top: number } | null) => void;
  /** 国名・首都名を変える（name が null なら元に戻す）。表示だけで、歴史の計算には使わない。進行の保存に入る */
  renamePolity: (id: number, name: string | null) => void;
  renameCapital: (province: number, orig: string, name: string | null) => void;
  /** 地点の記録（セル → 記録）。世界の seed ごとに localStorage へ保存 */
  records: Record<number, PointRecord>;
  saveRecord: (r: PointRecord) => void;
  deleteRecord: (cell: number) => void;
}

/** 上書きの確認（既定は window.confirm。ブラウザ外では確かめずに進める） */
export type ConfirmFn = (message: string) => boolean;
const defaultConfirm: ConfirmFn = (m) => (typeof window !== 'undefined' && typeof window.confirm === 'function' ? window.confirm(m) : true);

/** 自動保存した続きを消す操作の前に出す文。消える続きがなければ null（確かめない） */
export function overwriteMessage(existing: SessionSave | null, action = '歴史を最初から始める'): string | null {
  if (!existing) return null;
  const renames = existing.names ? Object.keys(existing.names.polity).length + Object.keys(existing.names.capital).length : 0;
  const detail = `${Math.max(0, existing.year)} 年・選択 ${existing.choices.length} 回${renames ? `・改名 ${renames} 件` : ''}`;
  return `この大陸には自動保存した続き（${detail}）があります。${action}と、この続きは上書きされて消えます（年・選択・改名）。よろしいですか？`;
}

const SAVE_PREFIX = 'isekai.history.';
/** 前回の画面（惑星パラメータ・大陸図の操作・フェーズ・表示年）の記録。歴史の進行そのものは SAVE_PREFIX の側 */
export const RESUME_KEY = 'isekai.resume';
export interface ResumeState {
  v: 1;
  phase: 1 | 2;
  /** 大陸図を作った操作（シード・惑星パラメータを含む） */
  phase1: Phase1Spec;
  /** 入力中の惑星パラメータ（まだ作り直していない変更を含む） */
  params: WorldParams;
  /** 表示していた年（フェーズ 2） */
  year: number;
  /** 次に始める歴史に使う歴史用シード */
  historySeed: string;
}
/** 記録を読む。無い・壊れている・知らない形式なら null（初期画面から始める） */
export function parseResume(x: unknown): ResumeState | null {
  const o = x as Partial<ResumeState> | null;
  if (!o || typeof o !== 'object' || o.v !== 1 || (o.phase !== 1 && o.phase !== 2)) return null;
  const p1 = o.phase1;
  if (!p1 || typeof p1 !== 'object' || !p1.params || typeof p1.params.seed !== 'string' || !Array.isArray(p1.ops)) return null;
  if (!p1.ops.every((op) => op && (op.op === 'deep' || (op.op === 'recalibrate' && op.params && typeof op.params === 'object')))) return null;
  // 地形の版の項目がない状態は、版の項目ができる前（地形モデル 1）に書いたもの（historySession.ts parseSave と同じ扱い）。
  // 分裂時間 driftMyr のない状態は既定値で読む（版 1・2 では使わない）
  const phase1: Phase1Spec = { params: { ...DEFAULT_PARAMS, ...p1.params, terrainVersion: p1.params.terrainVersion ?? 1 }, ops: p1.ops };
  const params = o.params && typeof o.params === 'object' && typeof o.params.seed === 'string' ? { ...DEFAULT_PARAMS, ...o.params, terrainVersion: o.params.terrainVersion ?? phase1.params.terrainVersion } : { ...phase1.params };
  return { v: 1, phase: o.phase, phase1, params, year: typeof o.year === 'number' && Number.isFinite(o.year) ? o.year : 0, historySeed: typeof o.historySeed === 'string' ? o.historySeed : '' };
}
export function loadResume(): ResumeState | null {
  try {
    const raw = localStorage.getItem(RESUME_KEY);
    return raw ? parseResume(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}
function storeResume(r: ResumeState) {
  try {
    localStorage.setItem(RESUME_KEY, JSON.stringify(r));
  } catch {
    // 容量不足などで書けなくても、続きの本体（歴史の進行）は別に保存しているので画面は止めない
  }
}

const saveKey = (w: World) => SAVE_PREFIX + worldKey(w);
export function loadSessionSave(w: World): SessionSave | null {
  try {
    const raw = localStorage.getItem(saveKey(w));
    return raw ? parseSave(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}
export interface SaveStatus {
  ok: boolean;
  /** 保存した（しようとした）時刻 */
  at: number;
  /** 保存した年・選択の数 */
  year: number;
  choices: number;
  bytes: number;
  error?: string;
}
/** ブラウザに自動保存する。失敗しても進行は続けるが、状態を返して画面に出す */
function storeSession(s: HistorySession): SaveStatus {
  const save = s.save();
  const base = { at: Date.now(), year: Math.max(0, save.year), choices: save.choices.length };
  try {
    const json = JSON.stringify(save);
    localStorage.setItem(saveKey(s.world), json);
    return { ok: true, ...base, bytes: json.length };
  } catch (e) {
    const err = e as Error;
    return { ok: false, ...base, bytes: 0, error: err.name === 'QuotaExceededError' ? 'ブラウザの保存容量が足りない' : err.message || String(e) };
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
  popupAt: null,
  showTrade: true,
  showGoods: false,
  animateCurrents: typeof window === 'undefined' || !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  animateMana: typeof window === 'undefined' || !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  showLangMoves: true,
  showPeopleMoves: true,
  showFaithMoves: true,
  animateMoves: typeof window === 'undefined' || !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  records: {},
  saveRecord: (r) => set({ records: saveRecord(r) }),
  deleteRecord: (cell) => {
    const w = get().world;
    if (w) set({ records: deleteRecord(worldKey(w), cell) });
  },
  highlight: null,
  setHighlight: (highlight) => set({ highlight }),
  popupPos: null,
  setPopupPos: (popupPos) => set({ popupPos }),
  renamePolity: (id, name) => {
    const s = get().session;
    const h = get().history;
    if (!s || !h || !h.polities[id]) return;
    const polity = { ...s.names.polity };
    const v = name?.trim();
    if (v && v !== h.polities[id].name) polity[id] = { orig: h.polities[id].name, name: v };
    else delete polity[id];
    s.names = { ...s.names, polity } satisfies NameOverrides;
    set({ saveStatus: storeSession(s), sessionRev: get().sessionRev + 1 });
  },
  renameCapital: (province, orig, name) => {
    const s = get().session;
    if (!s) return;
    const capital = { ...s.names.capital };
    const v = name?.trim();
    if (v && v !== orig) capital[province] = { orig, name: v };
    else delete capital[province];
    s.names = { ...s.names, capital } satisfies NameOverrides;
    set({ saveStatus: storeSession(s), sessionRev: get().sessionRev + 1 });
  },
  setShowTrade: (showTrade) => set({ showTrade }),
  setShowGoods: (showGoods) => set({ showGoods }),
  setAnimateCurrents: (animateCurrents) => set({ animateCurrents }),
  setAnimateMana: (animateMana) => set({ animateMana }),
  setShowLangMoves: (showLangMoves) => set({ showLangMoves }),
  setShowPeopleMoves: (showPeopleMoves) => set({ showPeopleMoves }),
  setShowFaithMoves: (showFaithMoves) => set({ showFaithMoves }),
  setAnimateMoves: (animateMoves) => set({ animateMoves }),
  politicalMode: 'nation',
  setPoliticalMode: (politicalMode) => set({ politicalMode }),

  // 一括計算はしない。歴史はフェーズ 2 で少しずつ進める
  ensureHistory: () => {
    // 続きがあればそこから（黙って上書きしない）
    if (!get().session) get().startPhase2(true);
  },

  startPhase2: (resume = true, confirm = defaultConfirm) => {
    const { world, phase1 } = get();
    if (!world) return;
    if (!resume) {
      const msg = overwriteMessage(loadSessionSave(world));
      if (msg && !confirm(msg)) return;
    }
    const save = resume ? loadSessionSave(world) : null;
    set({ busy: save ? `保存した歴史（${save.year} 年まで）を再生中…` : '歴史を始める準備中…' });
    defer(() => {
      const w = get().world;
      if (!w) return set({ busy: null });
      const s = save ? HistorySession.restore(w, save) : new HistorySession(w, phase1, undefined, get().historySeed.trim() || null);
      if (!save) s.advance({ turns: 1 });
      set({ saveStatus: storeSession(s), historySeed: s.historySeed ?? '', phase: 2, layer: 'political', session: s, history: s.history, year: Math.max(0, s.year), busy: null, polity: null, sessionRev: get().sessionRev + 1, lastAdvance: null });
    });
  },

  backToPhase1: () => set({ phase: 1, session: null, history: null, polity: null, lastAdvance: null }),

  advanceHistory: (limit) => {
    const s = get().session;
    if (!s || s.pending || get().autoRun) return;
    set({ busy: '歴史を進めています…' });
    defer(() => {
      const r = s.advance(limit);
      set({ saveStatus: storeSession(s), history: s.history, year: Math.max(0, s.year), busy: null, sessionRev: get().sessionRev + 1, lastAdvance: r });
    });
  },

  resolveCard: (keys) => {
    const s = get().session;
    if (!s || !s.pending) return;
    s.resolve(keys);
    set({ saveStatus: storeSession(s), sessionRev: get().sessionRev + 1 });
  },

  restartHistory: (year) => {
    const s = get().session;
    if (!s) return;
    set({ busy: year > 0 ? `${year} 年からやり直すため、それまでの選択を再生中…` : '同じ大陸で歴史を最初からやり直します…' });
    defer(() => {
      const r = s.rewind(year);
      if (r.year < 0) r.advance({ turns: 1 });
      set({ saveStatus: storeSession(r), session: r, history: r.history, year: Math.max(0, r.year), busy: null, polity: null, sessionRev: get().sessionRev + 1, lastAdvance: null });
    });
  },

  historySeed: '',
  setHistorySeed: (historySeed) => set({ historySeed }),
  restartWithHistorySeed: (seed) => {
    const s = get().session;
    if (!s || get().autoRun) return;
    const hs = seed.trim();
    set({ historySeed: hs, busy: `同じ大陸で、歴史用シード「${hs || '（世界のシード）'}」の歴史を最初から始めます…` });
    defer(() => {
      const r = new HistorySession(s.world, s.phase1, s.policy, hs || null);
      r.advance({ turns: 1 });
      set({ saveStatus: storeSession(r), session: r, history: r.history, year: Math.max(0, r.year), busy: null, polity: null, sessionRev: get().sessionRev + 1, lastAdvance: null });
    });
  },

  setPolicy: (p) => {
    const s = get().session;
    if (!s) return;
    s.policy = { ...s.policy, ...p };
    set({ saveStatus: storeSession(s), sessionRev: get().sessionRev + 1 });
  },

  toggleWatch: (id) => {
    const s = get().session;
    if (!s) return;
    const w = s.policy.watched;
    get().setPolicy({ watched: w.includes(id) ? w.filter((x) => x !== id) : [...w, id] });
  },

  loadSave: (save, confirm = defaultConfirm) => {
    const prev = get().busy;
    set({ busy: '保存ファイルから大陸図を作り直し、歴史を再生中…' });
    defer(() => {
      const w = buildPhase1(save.phase1);
      // 読み込む大陸に別の続きが自動保存されていれば、上書きする前に確かめる（同じ内容なら確かめない）
      const cur = loadSessionSave(w);
      const same = !!cur && JSON.stringify(cur) === JSON.stringify(parseSave(JSON.parse(JSON.stringify(save))));
      const msg = same ? null : overwriteMessage(cur, 'ファイルから読み込む');
      if (msg && !confirm(msg)) return set({ busy: prev });
      const s = HistorySession.restore(w, save);
      set({
        saveStatus: storeSession(s), historySeed: s.historySeed ?? '', world: w, params: { ...save.phase1.params }, phase1: save.phase1, phase: 2, layer: 'political', session: s, history: s.history,
        year: Math.max(0, s.year), busy: null, selected: null, polity: null, records: loadRecords(worldKey(w)), sessionRev: get().sessionRev + 1, lastAdvance: null,
      });
    });
  },

  stepBack: () => {
    const s = get().session;
    if (!s || get().autoRun) return;
    set({ busy: '1 ターン戻すため、それまでの選択を再生中…' });
    defer(() => {
      const r = s.stepBack();
      if (r.year < 0) r.advance({ turns: 1 });
      set({ saveStatus: storeSession(r), session: r, history: r.history, year: Math.max(0, r.year), busy: null, sessionRev: get().sessionRev + 1, lastAdvance: null });
    });
  },

  backToChoice: (index) => {
    const s = get().session;
    if (!s || get().autoRun) return;
    const c = s.choices[index];
    if (!c) return;
    set({ busy: `${c.year} 年の分岐（${c.title}）へ戻るため、それまでの選択を再生中…` });
    defer(() => {
      const r = s.backTo(index);
      set({ saveStatus: storeSession(r), session: r, history: r.history, year: Math.max(0, r.year), busy: null, sessionRev: get().sessionRev + 1, lastAdvance: r.pending ? 'card' : null, cardsCollapsed: false });
    });
  },

  autoRun: null,
  startAutoRun: () => {
    const s = get().session;
    if (!s || s.done || get().autoRun) return;
    set({ autoRun: { from: Math.max(0, s.year), stop: false } });
    // 止まっているカードがあれば、それも乱数に任せる
    if (s.pending) s.resolve([]);
    const step = () => {
      const st = get();
      const cur = st.session;
      if (!st.autoRun || cur !== s) return;
      if (st.autoRun.stop) {
        set({ autoRun: null, saveStatus: storeSession(s), history: s.history, year: Math.max(0, s.year), sessionRev: st.sessionRev + 1, lastAdvance: 'limit' });
        return;
      }
      // 5 ターン（50 年）ずつ進めて、画面に進捗を出す
      const r = s.advance({ turns: 5 }, { auto: true });
      const done = r === 'done';
      set({ history: s.history, year: Math.max(0, s.year), sessionRev: get().sessionRev + 1, ...(done ? { autoRun: null, saveStatus: storeSession(s), lastAdvance: r } : {}) });
      if (!done) setTimeout(step, 0);
    };
    defer(step);
  },
  stopAutoRun: () => {
    const a = get().autoRun;
    if (a) set({ autoRun: { ...a, stop: true } });
  },

  restoreLast: () => {
    const r = loadResume();
    if (!r) return false;
    set({ params: { ...r.params }, historySeed: r.historySeed, busy: r.phase === 2 ? '前回の続き（大陸図と歴史）を戻しています…' : '前回の大陸図を戻しています…' });
    defer(() => {
      let w: World;
      try {
        w = buildPhase1(r.phase1);
      } catch {
        // 記録から大陸図を作れなければ、初期画面から始める
        set({ busy: null });
        return get().generate();
      }
      const save = r.phase === 2 ? loadSessionSave(w) : null;
      const base = { world: w, phase1: r.phase1, selected: null, polity: null, records: loadRecords(worldKey(w)), lastAdvance: null, sessionRev: get().sessionRev + 1 };
      if (!save) {
        // 惑星づくりの途中、または歴史の続きが読めない（旧形式で壊れている等）: 大陸図だけ戻す
        return set({ ...base, phase: 1, session: null, history: null, busy: null });
      }
      const s = HistorySession.restore(w, save);
      if (s.year < 0) s.advance({ turns: 1 });
      const year = Math.min(Math.max(0, r.year), Math.max(0, s.year));
      set({ ...base, saveStatus: storeSession(s), historySeed: s.historySeed ?? '', phase: 2, layer: 'political', session: s, history: s.history, year, busy: null });
    });
    return true;
  },

  saveStatus: null,
  mapFilter: 'all',
  setMapFilter: (mapFilter) => set({ mapFilter }),
  focus: null,
  focusProvince: (prov, zoom = 0) => {
    const h = get().history;
    if (!h) return;
    const [x, y] = provincePixel(h, prov);
    set({ focus: { x, y, zoom, rev: (get().focus?.rev ?? 0) + 1 } });
  },
  showCapitals: (pair) => {
    const h = get().history;
    if (!pair || !h) return set({ highlight: null, detailMini: false });
    const [ax, ay] = provincePixel(h, pair.from), [bx, by] = provincePixel(h, pair.to);
    // 東西の継ぎ目をまたぐ組は、近い側で中点を取る
    const dx = bx - ax - Math.round((bx - ax) / RENDER_W) * RENDER_W;
    set({
      highlight: { kind: 'capitals', id: pair.to, pair }, detailMini: true,
      focus: { x: (ax + dx / 2 + RENDER_W) % RENDER_W, y: (ay + by) / 2, zoom: 0, rev: (get().focus?.rev ?? 0) + 1, fit: { w: Math.abs(dx), h: Math.abs(by - ay) } },
    });
  },
  showBookPlace: (x, narrow) => {
    const { drawer, detailRev, focus, history: h } = get();
    if (!h) return;
    const at = x.province !== null && h.map.provinces[x.province] ? provincePixel(h, x.province) : null;
    set({
      layer: 'political', politicalMode: x.mode, year: x.year, polity: x.polity, popupAt: null, detailMini: true, detailRev: detailRev + (narrow ? 1 : 0), foldedDrawer: null, mapFilter: 'all',
      highlight: { kind: 'book', id: at ? x.province! : -1, year: x.year, polity: x.polity, label: x.label },
      ...(narrow ? { drawer: null, detailFrom: 'history' as const, popupPos: null } : { drawer, detailFrom: null }),
      ...(at ? { focus: { x: at[0], y: at[1], zoom: 0, rev: (focus?.rev ?? 0) + 1 } } : {}),
    });
  },
  detailMini: false,
  setDetailMini: (detailMini) => set({ detailMini }),
  cardsCollapsed: false,
  setCardsCollapsed: (cardsCollapsed) => set(cardsCollapsed ? { cardsCollapsed } : { cardsCollapsed, drawer: null }),
  drawer: null,
  setDrawer: (drawer) => {
    // 言語・宗教の一覧を閉じたら、地図の分布のハイライトも消す
    const hk = get().highlight?.kind;
    const keep = drawer === 'language' || drawer === 'religion' ? ((drawer === 'language' ? hk === 'culture' || hk === 'demonLanguage' : hk === 'religion') ? get().highlight : null) : null;
    const reveal = drawer !== null && drawer === get().foldedDrawer ? { listReveal: get().listReveal + 1 } : {};
    set(drawer ? { drawer, cardsCollapsed: true, highlight: keep, foldedDrawer: null, ...reveal } : { drawer, highlight: get().highlight?.kind === 'book' ? get().highlight : null });
  },
  foldedDrawer: null,
  listReveal: 0,
  fitWidth: (narrow) => {
    const { drawer, foldedDrawer, detailFrom, polity, history, world, layer, highlight, listReveal } = get();
    // 詳細は国家の地図の上にだけ出る。出ていなければ、引き出しは何も覆っていない
    const detail = polity !== null && !!history?.polities[polity] && history.world === world && layer === 'political';
    if (narrow) {
      if (!detail || !drawer) return;
      // 言語・宗教の分布の強調は、引き出しを閉じた時と同じく消す。詳細から出した印（産地・新旧の首都）は残す。寄せた小窓の位置は忘れる
      const own = highlight?.kind === 'province' || highlight?.kind === 'capitals' || highlight?.kind === 'book';
      set({ drawer: null, detailFrom: drawer, foldedDrawer: drawer, popupPos: null, ...(own ? {} : { highlight: null }) });
    } else if (foldedDrawer) {
      set({ foldedDrawer: null, ...(detail && !drawer && detailFrom === foldedDrawer ? { drawer: foldedDrawer, detailFrom: null, cardsCollapsed: true, listReveal: listReveal + 1 } : {}) });
    }
  },
  barCollapsed: true,
  setBarCollapsed: (barCollapsed) => set({ barCollapsed }),

  setYear: (year) => set({ year }),
  // 特産の産地・新旧の首都の強調は、選んだ国の詳細から出すものなので、国を替えたら消す
  selectPolity: (polity, at = null) => set({ polity, popupAt: polity === null ? null : at, detailFrom: polity === null || at ? null : get().detailFrom, ...(polity !== get().polity && (get().highlight?.kind === 'province' || get().highlight?.kind === 'capitals') ? { highlight: null } : {}) }),
  detailFrom: null,
  detailRev: 0,
  openNation: (id, narrow) => {
    const { drawer, detailRev } = get();
    if (!narrow || !drawer) {
      get().selectPolity(id);
      if (get().layer !== 'political') set({ layer: 'political' });
      return;
    }
    // 動かした小窓の位置は忘れる（画面の外に寄せたままだと、移った先が見えない）
    set({ polity: id, popupAt: null, popupPos: null, drawer: null, highlight: null, layer: 'political', detailFrom: drawer, detailRev: detailRev + 1, foldedDrawer: null });
  },

  setParams: (p) => set({ params: { ...get().params, ...p } }),

  generate: (seed, terrainVersion) => {
    const cur = get().world?.params.seed;
    const params: WorldParams = { ...get().params, ...(seed !== undefined ? { seed } : {}) };
    if (cur !== undefined && params.seed !== cur) {
      params.terrainVersion = DEFAULT_PARAMS.terrainVersion;
      // 前に読み込んだ世界の分裂時間を、別の世界へ持ち込まない
      delete params.driftMyr;
    }
    if (terrainVersion !== undefined) params.terrainVersion = terrainVersion;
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

  setLayer: (layer) => set({ layer }),
  select: (selected) => set({ selected }),
}));

// 前回の画面の記録: 大陸図・フェーズ・表示年・入力中のパラメータが変わるたびに書く（世界がまだ無い間と、処理中は書かない）
useWorldStore.subscribe((st, prev) => {
  if (!st.world || st.busy) return;
  if (st.world === prev.world && st.phase === prev.phase && st.phase1 === prev.phase1 && st.year === prev.year && st.params === prev.params && st.historySeed === prev.historySeed && prev.busy === st.busy) return;
  // フェーズ 2 なのに歴史がまだ無い瞬間は、フェーズ 1 として書かない（次の更新で書く）
  if (st.phase === 2 && !st.session) return;
  storeResume({ v: 1, phase: st.phase, phase1: st.session?.phase1 ?? st.phase1, params: st.params, year: st.year, historySeed: st.historySeed });
});

// 特産の産地の強調は、選んだ国がその年に存続し、その区画がその年もその特産の産地であるときだけ残す（次の作業 42 周目）。
// 年は年送り・再生・取り消し・やり直しなど多くの操作で変わるので、操作ごとではなく、状態が変わったここで 1 か所にまとめて確かめる
useWorldStore.subscribe((st, prev) => {
  const hl = st.highlight;
  // 教科書から移ってきた印は、その年を見ている間だけ残す。別の国を選んだ・別の歴史になったときも消す（国の詳細を閉じただけなら残す）
  if (hl?.kind === 'book') {
    if (st.year !== hl.year || st.history !== prev.history || (st.polity !== null && st.polity !== hl.polity)) useWorldStore.setState({ highlight: null });
    return;
  }
  if ((hl?.kind !== 'province' && hl?.kind !== 'capitals') || !st.history) return;
  if (st.year === prev.year && st.polity === prev.polity && st.history === prev.history && st.sessionRev === prev.sessionRev && hl === prev.highlight) return;
  // 新旧の首都は、その遷都の年より前や、やり直して遷都がなくなった歴史では消す（次の作業 43 周目）
  if (hl.kind === 'capitals' ? !capitalPairLit(st.history, st.polity, st.year, hl.pair) : !placeLit(st.history, st.polity, st.year, hl.id, hl.good)) useWorldStore.setState({ highlight: null });
});
