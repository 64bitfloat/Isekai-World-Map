// 地図の見せ方のための分類（第 3 ラウンド §6・§7）。どちらも履歴のスナップショットから計算するだけで、歴史の計算には影響しない。
import { HISTORY_STEP, STATE_POP, politiesAt, snapshotAt, type History } from './history';
import { getGrid } from './sphere';

// ------------------------------------------------------------------ §6 空白地帯の内訳
/**
 * 国に属さない陸の州の分類。歴史の計算の条件と同じ基準で分ける:
 * - empty: 人口収容力がない（氷床・魔境など）。定住できない
 * - forager: 農耕がまだ届いていない（遊牧適地を除く）。狩猟採集の人々だけが住む
 * - pending: 農耕（または遊牧）があり、障壁の低い国境で国と接している。独立の建国はできず（建国の条件）、
 *   国の統治の到達範囲に入れば取り込まれる（服属の条件）
 * - stateless: 農耕（または遊牧）があり人口もいるが、国と接しておらず、建国に必要な人口に達していない
 */
export type BlankKind = 'empty' | 'forager' | 'pending' | 'stateless';

export const BLANK_INFO: Record<BlankKind, { name: string; note: string; color: [number, number, number] }> = {
  stateless: { name: '無主（人口あり）', note: `農耕・遊牧の人々が住むが、建国に必要な人口 ${STATE_POP / 10000} 万に達していない`, color: [196, 128, 40] },
  pending: { name: '服属待ち', note: '国と障壁の低い国境で接している。独立の建国はできず、統治の到達範囲に入れば取り込まれる', color: [128, 70, 150] },
  forager: { name: '農耕未到達', note: '農耕がまだ伝わっていない（狩猟採集の人々）', color: [70, 120, 70] },
  empty: { name: '無人', note: '人口収容力がない（氷床・魔境など）', color: [110, 110, 110] },
};

/** 州ごとの空白地帯の分類（国に属する州と海は null） */
export function blankStatus(h: History, year: number): (BlankKind | null)[] {
  const s = snapshotAt(h, year);
  const P = h.map.provinces;
  return P.map((p, i) => {
    if (s.owner[i] >= 0) return null;
    if (p.capacity <= 0) return 'empty';
    const a = h.agricultureYear[i];
    const farming = !Number.isNaN(a) && a <= year;
    if (!farming && !p.nomadic) return 'forager';
    if (p.links.some((l) => s.owner[l.to] >= 0 && l.barrier < 0.6)) return 'pending';
    return 'stateless';
  });
}

/** 区画（州）の陸の面積 [km²]。区画は計算のための土地の区切りで、大きさがまちまちなので、割合は面積で出す */
const areaCache = new WeakMap<History, Float64Array>();
export function provinceAreas(h: History): Float64Array {
  const hit = areaCache.get(h);
  if (hit) return hit;
  const g = getGrid();
  const R2 = 4 * Math.PI * 6371 * 6371; // grid.area は球面全体を 1 とした割合
  const out = Float64Array.from(h.map.provinces.map((p) => p.cells.reduce((s, c) => s + g.area[c] * R2, 0)));
  areaCache.set(h, out);
  return out;
}

export interface BlankCount {
  /** 区画の数（計算単位。参考） */
  provinces: number;
  population: number;
  /** 陸の面積 [km²] */
  area: number;
  /** 陸の面積に占める割合 */
  landShare: number;
}

export function blankCounts(h: History, year: number): Record<BlankKind, BlankCount> {
  const s = snapshotAt(h, year);
  const A = provinceAreas(h);
  const land = A.reduce((x, y) => x + y, 0);
  const z = (): BlankCount => ({ provinces: 0, population: 0, area: 0, landShare: 0 });
  const out = { empty: z(), forager: z(), pending: z(), stateless: z() };
  blankStatus(h, year).forEach((k, i) => {
    if (!k) return;
    out[k].provinces++;
    out[k].population += s.population[i];
    out[k].area += A[i];
  });
  for (const k of Object.keys(out) as BlankKind[]) out[k].landShare = land > 0 ? out[k].area / land : 0;
  return out;
}

// ------------------------------------------------------------------ §7 主要国と小国
export type PolityTier = 'major' | 'middle' | 'minor';

/** 主要国の数: その年の国の数の 1 割（最低 5、最大 12） */
export const majorCount = (states: number) => Math.min(12, Math.max(5, Math.ceil(states * 0.1)));
/** 小国: 州の数がこれ以下 */
export const MINOR_PROVINCES = 3;

/**
 * 主要国 = 人口の順位か州の数の順位が上位（その年の国の数の 1 割、最低 5・最大 12）。
 * 小国 = 主要国でなく、州の数が 3 以下。残りは中規模の国
 */
export function polityTiers(h: History, year: number): Map<number, PolityTier> {
  const list = politiesAt(h, year);
  const k = majorCount(list.length);
  const byPop = new Set(list.slice(0, k).map((x) => x.id));
  const byProv = new Set([...list].sort((a, b) => b.provinces - a.provinces || b.population - a.population).slice(0, k).map((x) => x.id));
  const out = new Map<number, PolityTier>();
  for (const x of list) out.set(x.id, byPop.has(x.id) || byProv.has(x.id) ? 'major' : x.provinces <= MINOR_PROVINCES ? 'minor' : 'middle');
  return out;
}

export const TIER_NAME: Record<PolityTier, string> = { major: '主要国', middle: '中規模の国', minor: '小国' };

// ------------------------------------------------------------------ 表示の絞り込み
export type MapFilter = 'all' | 'major' | 'conflict';
export const MAP_FILTER_NAME: Record<MapFilter, string> = { all: 'すべての国', major: '主要国だけ', conflict: 'いざこざのある国だけ' };
/** 「いざこざがある」とみなす期間（表示年から遡る年数） */
export const CONFLICT_WINDOW = 50;

/**
 * いざこざ（戦争・独立・併合・滅亡、または提示中の分岐）に、表示年までの CONFLICT_WINDOW 年に関わった国。
 * extra は提示中のカードに関わる国
 */
export function conflictPolities(h: History, year: number, extra: number[] = []): Set<number> {
  const out = new Set<number>(extra);
  for (const e of h.events) {
    if (e.year > year || e.year <= year - CONFLICT_WINDOW - HISTORY_STEP) continue;
    if (e.kind !== 'war' && e.kind !== 'secession' && e.kind !== 'annex' && e.kind !== 'fall' && e.kind !== 'civilwar' && e.kind !== 'collapse') continue;
    for (const id of e.polities) out.add(id);
  }
  return out;
}

/** 絞り込みで表示する国（null = すべて） */
export function visiblePolities(h: History, year: number, filter: MapFilter, extra: number[] = []): Set<number> | null {
  if (filter === 'all') return null;
  if (filter === 'major') {
    const t = polityTiers(h, year);
    return new Set([...t.entries()].filter(([, v]) => v === 'major').map(([id]) => id).concat(extra));
  }
  return conflictPolities(h, year, extra);
}

// ------------------------------------------------------------------ 首都名の拡大時表示（次の作業 1 周目）
/**
 * 首都名を地図に書く拡大の下限（地図の縮尺 k = 描画幅 / RENDER_W）。国名の表示ランクと同じ流儀で、
 * 小国の国名（k ≥ 1.3）より一段拡大してから出す。全体図（カメラの zoom ≤ 1）では出さない。
 * - 主要国・中規模の国の首都: k ≥ 1.8
 * - 小国の首都: k ≥ 2.4（小国の国名が出てからさらに拡大したとき）
 * - 選んでいる国の首都: k ≥ 1.3（小国の国名と同じ段）
 */
export const CAPITAL_LABEL_SCALE = { normal: 1.8, minor: 2.4, selected: 1.3 } as const;

/** 首都名を書くか（政治地図の「国」表示のときだけ。zoom はカメラの拡大率、scale は地図の縮尺 k） */
export function capitalLabelShown(o: { mode: string; zoom: number; scale: number; tier?: PolityTier; selected?: boolean }): boolean {
  if (o.mode !== 'nation' || o.zoom <= 1) return false;
  const min = o.selected ? CAPITAL_LABEL_SCALE.selected : o.tier === 'minor' ? CAPITAL_LABEL_SCALE.minor : CAPITAL_LABEL_SCALE.normal;
  return o.scale >= min;
}

/** 画面上の矩形 [左, 上, 右, 下] */
export type LabelBox = [number, number, number, number];
const overlaps = (a: LabelBox, b: LabelBox) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/**
 * 首都名の置き場所: 丸印（中心 sx, sy・半径 r）の右隣、だめなら左隣に、既に置いた文字（国名を先に置く）と重ならない所。
 * どちらも重なるなら null（国名を優先して首都名は省く）。返す x は文字の左端、y は中心
 */
export function placeCapitalLabel(sx: number, sy: number, r: number, width: number, size: number, placed: LabelBox[]): { x: number; y: number; box: LabelBox } | null {
  const gap = r + 3;
  for (const x of [sx + gap, sx - gap - width]) {
    const box: LabelBox = [x, sy - size / 2, x + width, sy + size / 2];
    if (!placed.some((b) => overlaps(b, box))) return { x, y: sy, box };
  }
  return null;
}
