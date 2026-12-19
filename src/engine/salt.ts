/**
 * 塩の産地 → 都市の消費 → 交易路での輸送 → 輸入後の不足量（1 品目での因果連鎖）。
 *
 * - 生産能力 [t/年]: 岩塩・蒸発岩の鉱床（resources.salt × 面積）と、沿岸の塩田（蒸発量が降水を上回る暖かい海岸）。
 *   住む人がいなければ採れず、働き手 1 人あたり SALT_LABOR t/年 が上限。
 * - 需要 [t/年]: 人口 × SALT_PER_CAPITA（食料の保存と家畜を含む）。
 * - 輸送: 余剰のある州から、交易と同じ移動コスト（海運は安く、陸は障壁ほど高い）で最も近い州へ。
 *   近い需要から順に配り、産地の余剰が尽きたら次に近い産地を探し直す。片道 SALT_MAX_DAYS 日まで。
 * - 不足量 = 需要 − 自給 − 輸入（≥ 0）。
 */
import { potentialEvapotranspiration } from './hydrology';
import type { Province, ProvinceLink } from './provinces';
import { MinHeap } from './hydrology';
import { getGrid } from './sphere';
import type { World } from '../types/world';

/** 1 人あたりの年間需要 [t]（食料の保存・家畜を含めて約 5 kg） */
export const SALT_PER_CAPITA = 0.005;
/** 鉱床の生産能力 [t / (km²・年)]（resources.salt = 1 の土地） */
export const SALT_ROCK_YIELD = 0.4;
/** 塩田の生産能力 [t / (km²・年)]（年蒸発超過 1 m あたり、海岸のセル） */
export const SALT_PAN_YIELD = 0.8;
/** 働き手 1 人あたりの生産の上限 [t/年] */
export const SALT_LABOR = 0.1;
/** 輸送できる距離 [移動日数] */
export const SALT_MAX_DAYS = 400;

export interface SaltBalance {
  /** 生産量 [t/年] */
  prod: Float64Array;
  demand: Float64Array;
  /** 交易路で受け取った量 */
  imported: Float64Array;
  /** 交易路で送り出した量 */
  exported: Float64Array;
  /** 輸入後の不足量 */
  deficit: Float64Array;
  /** 最も多く受け取った産地の州（なければ -1） */
  source: Int32Array;
  /** その産地からの移動日数 */
  days: Float32Array;
  /** その産地からの経路（産地 → … → この州） */
  route: Map<number, number[]>;
  /** 産地ごとの輸送（産地 from → 州 to の量と経路）。受け取った量の内訳（産地別の実輸送量） */
  shipments: { from: number; to: number; tons: number; path: number[] }[];
}

/** 州ごとの塩の生産能力 [t/年]（人口に依らない地理的な上限） */
export function saltCapacity(world: World, provinces: Province[]): Float64Array {
  const g = getGrid();
  const km2 = (c: number) => g.area[c] * 510e6;
  const nb = new Int32Array(8);
  const cap = new Float64Array(provinces.length);
  provinces.forEach((p, k) => {
    let s = 0;
    for (const c of p.cells) {
      s += world.resources.salt[c] * km2(c) * SALT_ROCK_YIELD;
      // 海に接するセル: 蒸発が降水を上回るほど塩田で塩が採れる
      const n = g.neighbors8(c, nb);
      let coast = false;
      for (let m = 0; m < n; m++) if (world.elevation[nb[m]] < 0) coast = true;
      if (coast) {
        const surplus = Math.max(0, potentialEvapotranspiration(world.climate.temperature[c]) - world.climate.precipitation[c]) / 1000;
        s += surplus * km2(c) * SALT_PAN_YIELD;
      }
    }
    cap[k] = s;
  });
  return cap;
}

/**
 * 塩の収支。routes = false なら交易路を使わない（自給だけ）。
 * cost は州の隣接の移動コスト（交易と同じ）。active が false の州（無人）は生産も需要もない。
 * linksOf: 運ぶのに使う州の隣接（省略なら州の隣接すべて。歴史の計算（版 28 以降）は、その年に使える近海の海路だけに絞った隣接を渡す）
 */
export function balanceSalt(
  provinces: Province[],
  capacity: Float64Array,
  pop: ArrayLike<number>,
  routes: boolean,
  linksOf: (i: number) => readonly ProvinceLink[] = (i) => provinces[i].links,
): SaltBalance {
  const n = provinces.length;
  const prod = new Float64Array(n);
  const demand = new Float64Array(n);
  const imported = new Float64Array(n);
  const exported = new Float64Array(n);
  const deficit = new Float64Array(n);
  const source = new Int32Array(n).fill(-1);
  const days = new Float32Array(n);
  const route = new Map<number, number[]>();
  const shipments: SaltBalance['shipments'] = [];
  const surplus = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    prod[i] = Math.min(capacity[i], pop[i] * SALT_LABOR);
    demand[i] = pop[i] * SALT_PER_CAPITA;
    surplus[i] = Math.max(0, prod[i] - demand[i]);
    deficit[i] = Math.max(0, demand[i] - prod[i]);
  }
  if (routes) {
    const best = new Float64Array(n);
    const dist = new Float64Array(n);
    const from = new Int32Array(n);
    const prev = new Int32Array(n);
    const heap = new MinHeap();
    // 産地が尽きたら、残った産地から探し直す（最大 6 回）
    for (let round = 0; round < 6; round++) {
      dist.fill(Infinity);
      from.fill(-1);
      prev.fill(-1);
      let any = false;
      for (let i = 0; i < n; i++) {
        if (surplus[i] > 1e-9) {
          dist[i] = 0;
          from[i] = i;
          heap.push(0, i);
          any = true;
        }
      }
      if (!any) break;
      const done = new Uint8Array(n);
      while (heap.size > 0) {
        const c = heap.pop();
        if (done[c]) continue;
        done[c] = 1;
        if (dist[c] > SALT_MAX_DAYS) continue;
        for (const l of linksOf(c)) {
          const cost = l.kind === 'sea' ? l.cost * 0.5 : l.cost * (1 + 2 * l.barrier);
          const nd = dist[c] + cost;
          if (nd < dist[l.to]) {
            dist[l.to] = nd;
            from[l.to] = from[c];
            prev[l.to] = c;
            heap.push(nd, l.to);
          }
        }
      }
      // 近い需要から順に配る
      const need = Array.from({ length: n }, (_, i) => i)
        .filter((i) => deficit[i] > 1e-9 && from[i] >= 0 && from[i] !== i && dist[i] <= SALT_MAX_DAYS)
        .sort((a, b) => dist[a] - dist[b]);
      let moved = 0;
      for (const i of need) {
        const s = from[i];
        const q = Math.min(deficit[i], surplus[s]);
        if (q <= 0) continue;
        surplus[s] -= q;
        deficit[i] -= q;
        imported[i] += q;
        exported[s] += q;
        moved += q;
        const path: number[] = [];
        for (let c = i; c >= 0; c = prev[c]) path.push(c);
        path.reverse();
        shipments.push({ from: s, to: i, tons: q, path });
        if (q > best[i]) {
          best[i] = q;
          source[i] = s;
          days[i] = dist[i];
          route.set(i, path);
        }
      }
      if (moved <= 0) break;
    }
  }
  return { prod, demand, imported, exported, deficit, source, days, route, shipments };
}
