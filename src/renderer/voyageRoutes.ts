// 帆走経路の線（次の作業 14 周目。表示専用）
// 記録した外洋の航路（History.oceanRoutes）と植民の記録が持つ往復の組（fromSea / toSea、版 27 以降）から、
// 往路 fromSea → toSea・復路 toSea → fromSea の経路を voyage.ts sailPath で開くたびに決定的に作り直す（経路そのものは保存しない）。
// 版 26 以前の記録（fromSea / toSea がない）は組を推測せず、線を描かない（数だけ返して凡例で断る）。
//
// 表示する場面（推奨案）: 国家タブ・国家表示で国を選んだときだけ、その国が関わる航路（発見した国・表示年の港の州か到着の州の持ち主・
// 植民した国・交易の流れが出た年に港か到着の州を持っていたと出来事に記録された国）のうち、表示年までに記録されたものを描く。常時全航路を描くと交易路の線と重なって煩雑になるので、
// 情報は段階的に出す既存の方針（国を選ぶと詳細）に合わせた。交易路の外洋の直線（港と到着の州を結ぶ点線）は従来どおり残す
import type { History, OceanRoute } from '../engine/history';
import { snapshotAt } from '../engine/history';
import { sailPath, type SailPath } from '../engine/voyage';
import { getGrid } from '../engine/sphere';
import type { World } from '../types/world';

/** 描く 1 本の航路の組（往路・復路の経路つき） */
export interface VoyageLine {
  route: number;
  /** 発見（航路の記録）か植民か */
  stage: 'discover' | 'colony';
  year: number;
  /** 出発の港の州 / 到着（植民先）の州 */
  from: number;
  to: number;
  fromSea: number;
  toSea: number;
  /** 記録した往路・復路の日数（距離は発見の記録だけにある） */
  recorded: { outDays: number; backDays: number; outKm?: number; backKm?: number };
  out: SailPath | null;
  back: SailPath | null;
}

/** 記録した組の一覧（表示年まで、国 polity が関わるもの）。組（fromSea, toSea）が同じものは最初の記録だけ */
export interface VoyagePair {
  route: number;
  stage: 'discover' | 'colony';
  year: number;
  from: number;
  to: number;
  fromSea: number;
  toSea: number;
  recorded: VoyageLine['recorded'];
}

export function voyagePairs(h: History, year: number, polity: number): { pairs: VoyagePair[]; legacy: number } {
  const routes: OceanRoute[] = h.oceanRoutes ?? [];
  const snap = snapshotAt(h, year);
  const owner = snap.owner;
  // 交易の出来事は、記録した時点（ターンの始め）の港と到着の州の持ち主を国として持つ。同じターンの後の戦争などで州を失うと、
  // ターンの終わりの記録の持ち主には残らない。その年は出来事の記録の国にも線を出す（年代記の「地図で航路を見る」の行き先。49 周目の CI の修正）
  const tradedBy = (r: OceanRoute) => r.tradeYear === snap.year
    && h.events.some((e) => e.year === snap.year && e.voyage?.stage === 'trade' && e.voyage.route === r.id && e.polities.includes(polity));
  const pairs: VoyagePair[] = [];
  const seen = new Set<string>();
  let legacy = 0;
  const push = (p: Omit<VoyagePair, 'fromSea' | 'toSea'> & { fromSea?: number; toSea?: number }) => {
    // 版 26 以前の記録: 組が記録されていないので線を描かない（推測で組を作らない）
    if (p.fromSea === undefined || p.toSea === undefined) { legacy++; return; }
    const key = `${p.fromSea}>${p.toSea}`;
    if (seen.has(key)) return;
    seen.add(key);
    pairs.push({ ...p, fromSea: p.fromSea, toSea: p.toSea });
  };
  for (const r of routes) {
    if (r.year > year) continue;
    if (r.polity === polity || owner[r.from] === polity || owner[r.to] === polity || tradedBy(r)) {
      push({ route: r.id, stage: 'discover', year: r.year, from: r.from, to: r.to, fromSea: r.fromSea, toSea: r.toSea, recorded: { outDays: r.outDays, backDays: r.backDays, outKm: r.outKm, backKm: r.backKm } });
    }
    for (const c of r.colonies) {
      if (c.year > year) continue;
      if (c.polity !== polity && owner[c.province] !== polity && owner[r.from] !== polity) continue;
      push({ route: r.id, stage: 'colony', year: c.year, from: r.from, to: c.province, fromSea: c.fromSea, toSea: c.toSea, recorded: { outDays: c.outDays ?? NaN, backDays: c.backDays ?? NaN } });
    }
  }
  // 年順（同年は発見 → 植民、次に航路の番号）に並べる: 上限 MAX_VOYAGE_LINES で切るとき「古い記録から」が保証される
  // （航路ごとに発見と植民を続けて足すので、そのままでは後年の植民が他航路の古い発見より先に並び得る。Codex 14周目レビューP2）
  pairs.sort((a, b) => a.year - b.year || (a.stage === b.stage ? a.route - b.route : a.stage === 'discover' ? -1 : 1));
  return { pairs, legacy };
}

/** 経路の復元のキャッシュ（世界ごと。組と往復の向きで決まる） */
const pathCache = new WeakMap<World, Map<string, SailPath | null>>();
function cachedPath(world: World, from: number, to: number, leg: 'out' | 'back'): SailPath | null {
  let m = pathCache.get(world);
  if (!m) { m = new Map(); pathCache.set(world, m); }
  const key = `${leg}:${from}>${to}`;
  if (!m.has(key)) m.set(key, sailPath(world, from, to, leg));
  return m.get(key)!;
}

/** 線を描く航路（往路・復路の経路を復元済み）。上限 MAX_VOYAGE_LINES 本（仮置き。古い記録から） */
export const MAX_VOYAGE_LINES = 24;
export function voyageLines(h: History, year: number, polity: number): { lines: VoyageLine[]; legacy: number; omitted: number } {
  const { pairs, legacy } = voyagePairs(h, year, polity);
  const shown = pairs.slice(0, MAX_VOYAGE_LINES);
  const lines = shown.map((p) => ({ ...p, out: cachedPath(h.world, p.fromSea, p.toSea, 'out'), back: cachedPath(h.world, p.fromSea, p.toSea, 'back') }));
  return { lines, legacy, omitted: pairs.length - shown.length };
}

/**
 * セル列を地図の連続した座標（格子の列 x・行 y、セルの中心）の折れ線に直す。日付変更線をまたぐ区間は x を ±W して連続にし、
 * 極を越える区間（8 近傍の極越えは経度が W/2 跳ぶ）では線を切る。戻り値は折れ線の配列（各点 [x, y]、x は 0..W の外に出ることがある）
 */
export function pathPolylines(cells: readonly number[]): [number, number][][] {
  const g = getGrid();
  const W = g.W;
  const out: [number, number][][] = [];
  let cur: [number, number][] = [];
  let px = 0, py = 0;
  for (const c of cells) {
    const gx = c % W, gy = (c - gx) / W;
    if (!cur.length) { cur.push([gx + 0.5, gy + 0.5]); px = gx; py = gy; continue; }
    let dx = gx - (((px % W) + W) % W);
    if (dx > W / 2) dx -= W;
    else if (dx < -W / 2) dx += W;
    if (Math.abs(dx) > 1 || Math.abs(gy - py) > 1) {
      // 極越え: 線を切る（地図を横断する線を引かない）
      if (cur.length > 1) out.push(cur);
      cur = [[gx + 0.5, gy + 0.5]];
      px = gx; py = gy;
      continue;
    }
    px += dx; py = gy;
    cur.push([px + 0.5, gy + 0.5]);
  }
  if (cur.length > 1) out.push(cur);
  return out;
}
