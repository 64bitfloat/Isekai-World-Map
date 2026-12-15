// 水文学: 窪地の湛水（Priority-Flood）→ D8 最急降下 → 累積流量 → 大河川の厳格な抽出
//
// 厳格な間引きフィルタ:
//  1. 累積流量が陸地セルの上位 RIVER_TOP_FRACTION（1.75%）に達する主要流路を持つ水系だけを採用
//     （その水源は流量が閾値の HEADWATER_RATIO になる地点まで遡り、長さは水源→海で測る）
//  2. 水源から海までの本流長が MIN_RIVER_LENGTH（15 セル）未満の水系は完全に除外
//  3. 合流点までの長さが MIN_TRIBUTARY_LENGTH 未満の短い支流（魚の骨）も除外
//  4. 1 大陸あたり最大 15 水系（陸塊の大きさに比例）に絞り込む
import type { HydrologyField, RiverSegment, RiverSystem, World } from '../types/world';
import { computeClimate } from './climate';
import { SphereGrid, getGrid } from './sphere';

export const RIVER_TOP_FRACTION = 0.0175;
/** 本流の水源をたどる下限（主要流路閾値に対する比）。長さは「水源から海まで」で測る */
export const HEADWATER_RATIO = 0.25;
/**
 * 描画する源流の下限（閾値に対する比）。採用した水系の各水源から、
 * 流量最大の上流セルをこの流量まで遡って細い源流として描く（川が山地・分水界から始まるように）
 */
export const SOURCE_RATIO = 0.02;
export const MIN_RIVER_LENGTH = 15;
export const MIN_TRIBUTARY_LENGTH = 5;
export const MAX_SYSTEMS_PER_CONTINENT = 15;
/** 陸塊のセル数あたりの水系上限（120 セルごとに 1 水系） */
export const CELLS_PER_SYSTEM = 120;
/** 湖とみなす最小湛水深 [m] と最小セル数 */
export const LAKE_MIN_DEPTH = 2;
export const LAKE_MIN_CELLS = 3;
/** 湖面積の上限（陸地比） */
export const LAKE_MAX_FRACTION = 0.02;
/** Priority-Flood の最小勾配 [m]（Float32 の標高でも厳密な下りを保てる大きさ） */
const FLOOD_EPS = 0.01;
/** 地表補正で無視する湛水深 [m] */
const CONDITION_TOL = 0.001;

/** 二分ヒープ（最小）: 値と index のペア */
export class MinHeap {
  private keys: number[] = [];
  private vals: number[] = [];
  get size() {
    return this.keys.length;
  }
  push(k: number, v: number) {
    const keys = this.keys, vals = this.vals;
    let i = keys.length;
    keys.push(k);
    vals.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= k) break;
      keys[i] = keys[p];
      vals[i] = vals[p];
      i = p;
    }
    keys[i] = k;
    vals[i] = v;
  }
  pop(): number {
    const keys = this.keys, vals = this.vals;
    const top = vals[0];
    const lk = keys.pop()!;
    const lv = vals.pop()!;
    const n = keys.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        const c = r < n && keys[r] < keys[l] ? r : l;
        if (keys[c] >= lk) break;
        keys[i] = keys[c];
        vals[i] = vals[c];
        i = c;
      }
      keys[i] = lk;
      vals[i] = lv;
    }
    return top;
  }
}

/**
 * Priority-Flood（Barnes 2014, ε 付き）: 海から内陸へ順に水位を上げ、
 * 窪地を湛水させてスピルオーバー点から必ず海へ排水できる水面 filled を作る。
 */
export function priorityFlood(grid: SphereGrid, elev: Float32Array): Float64Array {
  const N = grid.N;
  const filled = new Float64Array(N);
  const done = new Uint8Array(N);
  const heap = new MinHeap();
  const nb = new Int32Array(8);
  for (let i = 0; i < N; i++) {
    filled[i] = elev[i];
    if (elev[i] < 0) {
      done[i] = 1;
      const k = grid.neighbors8(i, nb);
      for (let n = 0; n < k; n++) {
        if (elev[nb[n]] >= 0) {
          heap.push(elev[i], i);
          break;
        }
      }
    }
  }
  while (heap.size > 0) {
    const i = heap.pop();
    const k = grid.neighbors8(i, nb);
    for (let n = 0; n < k; n++) {
      const j = nb[n];
      if (done[j]) continue;
      done[j] = 1;
      filled[j] = Math.max(elev[j], filled[i] + FLOOD_EPS);
      heap.push(filled[j], j);
    }
  }
  return filled;
}

/** D8 最急降下: 湛水面上で勾配（落差 / 大円距離）が最大の隣接セルへ */
export function d8FlowDirections(grid: SphereGrid, elev: Float32Array, filled: Float64Array): Int32Array {
  const N = grid.N;
  const flowTo = new Int32Array(N).fill(-1);
  const nb = new Int32Array(8);
  for (let i = 0; i < N; i++) {
    if (elev[i] < 0) continue;
    const k = grid.neighbors8(i, nb);
    let best = -1;
    let bestSlope = 0;
    for (let n = 0; n < k; n++) {
      const j = nb[n];
      const drop = filled[i] - filled[j];
      if (drop <= 0) continue;
      const slope = drop / Math.max(1e-6, grid.angle(i, j));
      if (slope > bestSlope) {
        bestSlope = slope;
        best = j;
      }
    }
    flowTo[i] = best;
  }
  return flowTo;
}

/** 実蒸発散を差し引いた流出高 [mm/yr]（Pike 式, 気温から可能蒸発散を推定） */
export function potentialEvapotranspiration(temperature: number): number {
  return Math.max(60, 30 * temperature + 420);
}

export function runoffMm(precip: number, temperature: number): number {
  const pet = potentialEvapotranspiration(temperature);
  const et = precip / Math.sqrt(1 + (precip / pet) ** 2);
  return Math.max(0, precip - et);
}

/** 陸塊ラベリング（4 近傍, 東西周期・極越え） */
export function labelContinents(grid: SphereGrid, elev: Float32Array): { id: Int32Array; sizes: number[] } {
  const N = grid.N;
  const id = new Int32Array(N).fill(-1);
  const sizes: number[] = [];
  const stack = new Int32Array(N);
  const nb = new Int32Array(4);
  for (let s = 0; s < N; s++) {
    if (elev[s] < 0 || id[s] >= 0) continue;
    const c = sizes.length;
    let top = 0;
    let size = 0;
    stack[top++] = s;
    id[s] = c;
    while (top > 0) {
      const i = stack[--top];
      size++;
      grid.neighbors4(i, nb);
      for (let n = 0; n < 4; n++) {
        const j = nb[n];
        if (elev[j] >= 0 && id[j] < 0) {
          id[j] = c;
          stack[top++] = j;
        }
      }
    }
    sizes.push(size);
  }
  return { id, sizes };
}

export function computeHydrology(world: World): HydrologyField {
  const grid = getGrid();
  const N = grid.N;
  const elev = world.elevation;
  const climate = world.climate;
  const filled = priorityFlood(grid, elev);
  const flowTo = d8FlowDirections(grid, elev, filled);

  // 湖: 湛水深が閾値以上の連結域。閾値は湖面積が陸地の LAKE_MAX_FRACTION 以下になるよう自動で引き上げる
  // （浅い窪地は湛水面を流れが通過するだけで、湖としては描かない）
  const lake = new Uint8Array(N);
  {
    let landCells = 0;
    const depths: number[] = [];
    for (let i = 0; i < N; i++) {
      if (elev[i] < 0) continue;
      landCells++;
      const d = filled[i] - elev[i];
      if (d > LAKE_MIN_DEPTH) depths.push(d);
    }
    depths.sort((a, b) => b - a);
    const maxCells = Math.floor(landCells * LAKE_MAX_FRACTION);
    const depthThreshold = depths.length > maxCells ? Math.max(LAKE_MIN_DEPTH, depths[maxCells]) : LAKE_MIN_DEPTH;
    const cand = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (elev[i] >= 0 && filled[i] - elev[i] > depthThreshold) cand[i] = 1;
    const seen = new Uint8Array(N);
    const nb = new Int32Array(8);
    for (let s = 0; s < N; s++) {
      if (!cand[s] || seen[s]) continue;
      const members = [s];
      seen[s] = 1;
      for (let h = 0; h < members.length; h++) {
        const k = grid.neighbors8(members[h], nb);
        for (let n = 0; n < k; n++) {
          const j = nb[n];
          if (cand[j] && !seen[j]) {
            seen[j] = 1;
            members.push(j);
          }
        }
      }
      if (members.length >= LAKE_MIN_CELLS) for (const i of members) lake[i] = 1;
    }
  }

  // 累積流量 [m³/s]: 湛水面の高い順に下流へ受け渡す
  const flux = new Float32Array(N);
  const order: number[] = [];
  const planetAreaKm2 = 4 * Math.PI * 6371 * 6371;
  for (let i = 0; i < N; i++) {
    if (elev[i] < 0) continue;
    order.push(i);
    const r = world.ice[i] > 50 ? 0 : runoffMm(climate.precipitation[i], climate.temperature[i]);
    flux[i] = (r * grid.area[i] * planetAreaKm2) / 31536;
  }
  order.sort((a, b) => filled[b] - filled[a]);
  for (const i of order) {
    // 蒸発損失: 湛水域（湖面）は可能蒸発散 − 降水 を失い、乾燥地の河道でも伝達損失がある。
    // 流入より蒸発が勝る窪地は流出しない内陸湖（カスピ海・アラル海型の内陸流域）になる。
    const pet = potentialEvapotranspiration(climate.temperature[i]);
    const deficit = Math.max(0, pet - climate.precipitation[i]);
    if (filled[i] - elev[i] > LAKE_MIN_DEPTH) {
      flux[i] = Math.max(0, flux[i] - (deficit * grid.area[i] * planetAreaKm2) / 31536);
    } else if (deficit > 0) {
      flux[i] *= 1 - 0.04 * (deficit / pet);
    }
    const j = flowTo[i];
    if (j >= 0 && elev[j] >= 0) flux[j] += flux[i];
  }

  // 河川閾値: 陸地セル流量の上位 RIVER_TOP_FRACTION
  const landFlux = order.map((i) => flux[i]).sort((a, b) => a - b);
  const threshold = Math.max(
    1e-6,
    landFlux.length ? landFlux[Math.floor(landFlux.length * (1 - RIVER_TOP_FRACTION))] : 1,
  );
  let maxFlux = threshold;
  for (const f of landFlux) if (f > maxFlux) maxFlux = f;

  // 主要流路（上位 1.75%）を持つ水系だけを採用し、その源流は HEADWATER_RATIO まで遡る
  const headwater = threshold * HEADWATER_RATIO;
  const isRiver = new Uint8Array(N);
  for (const i of order) if (flux[i] >= headwater && world.ice[i] <= 50) isRiver[i] = 1;

  // 上流側の河川セル一覧
  const upstream: number[][] = Array.from({ length: N }, () => []);
  for (const i of order) {
    const j = flowTo[i];
    if (isRiver[i] && j >= 0 && isRiver[j]) upstream[j].push(i);
  }

  // 全陸セルの上流一覧（源流の延長用）
  const allUp: number[][] = Array.from({ length: N }, () => []);
  for (const i of order) {
    const j = flowTo[i];
    if (j >= 0 && elev[j] >= 0) allUp[j].push(i);
  }
  const sourceMin = threshold * SOURCE_RATIO;
  /** 水源 s から、流量最大の上流セルを sourceMin まで遡った列（上流 → s の直前） */
  const extendUpstream = (s: number, used: Set<number>): number[] => {
    const ext: number[] = [];
    let c = s;
    for (let guard = 0; guard < 400; guard++) {
      let best = -1;
      for (const u of allUp[c]) if (!used.has(u) && world.ice[u] <= 50 && (best < 0 || flux[u] > flux[best])) best = u;
      if (best < 0 || flux[best] < sourceMin) break;
      ext.push(best);
      c = best;
    }
    return ext.reverse();
  };

  const { id: continentId, sizes: continentSizes } = labelContinents(grid, elev);

  interface Candidate {
    mouth: number;
    outlet: number;
    paths: number[][];
    length: number;
    mouthFlux: number;
    continent: number;
  }
  const candidates: Candidate[] = [];
  const distToMouth = new Int32Array(N).fill(-1);
  for (const mouth of order) {
    if (!isRiver[mouth]) continue;
    const out = flowTo[mouth];
    // 河口: 海に注ぐ河川セル、または内陸湖（湛水域）で流れが尽きる河川セル
    const intoSea = out >= 0 && elev[out] < 0;
    const intoLake = out >= 0 && !isRiver[out] && filled[out] - elev[out] > LAKE_MIN_DEPTH;
    if (!intoSea && !intoLake) continue;
    if (flux[mouth] < threshold) continue; // 主要流路（上位 1.75%）に達しない水系は描かない
    // 上流へ BFS して河口からの距離を求め、水源（上流に河川セルを持たない）を集める
    const sources: number[] = [];
    const queue = [mouth];
    distToMouth[mouth] = 0;
    for (let h = 0; h < queue.length; h++) {
      const c = queue[h];
      const ups = upstream[c];
      if (ups.length === 0) sources.push(c);
      for (const u of ups) {
        distToMouth[u] = distToMouth[c] + 1;
        queue.push(u);
      }
    }
    const length = Math.max(...sources.map((s) => distToMouth[s] + 1));
    if (length < MIN_RIVER_LENGTH) continue; // 海岸沿いの短い流路は完全に除外
    // 長い水源から順にトレース: 最長 = 本流、以降は既存の流路に合流するまでが支流
    sources.sort((a, b) => distToMouth[b] - distToMouth[a]);
    const used = new Set<number>();
    const paths: number[][] = [];
    for (const s of sources) {
      const path: number[] = [];
      let c = s;
      let joined = false;
      while (true) {
        path.push(c);
        if (c === mouth) break;
        const nx = flowTo[c];
        if (used.has(nx)) {
          path.push(nx);
          joined = true;
          break;
        }
        c = nx;
      }
      const ownLength = joined ? path.length - 1 : path.length;
      if (paths.length > 0 && ownLength < MIN_TRIBUTARY_LENGTH) continue;
      for (let k = 0; k < (joined ? path.length - 1 : path.length); k++) used.add(path[k]);
      // 源流を分水界側へ延長（細い上流部）
      const ext = extendUpstream(path[0], used);
      for (const e of ext) used.add(e);
      path.unshift(...ext);
      if (!joined) path.push(out);
      paths.push(path);
    }
    candidates.push({
      mouth,
      outlet: out,
      paths,
      length,
      mouthFlux: flux[mouth],
      continent: continentId[mouth],
    });
  }

  // 陸塊ごとに河口流量の大きい順に上限まで
  candidates.sort((a, b) => b.mouthFlux - a.mouthFlux);
  const perContinent = new Map<number, number>();
  const rivers: RiverSegment[] = [];
  const systems: RiverSystem[] = [];
  for (const c of candidates) {
    const limit = Math.min(
      MAX_SYSTEMS_PER_CONTINENT,
      Math.max(1, Math.floor(continentSizes[c.continent] / CELLS_PER_SYSTEM)),
    );
    const used = perContinent.get(c.continent) ?? 0;
    if (used >= limit) continue;
    perContinent.set(c.continent, used + 1);
    const sys: RiverSystem = {
      id: systems.length,
      mouth: c.mouth,
      outlet: c.outlet,
      continent: c.continent,
      length: c.length,
      mouthFlux: c.mouthFlux,
      segments: [],
    };
    c.paths.forEach((path, k) => {
      const seg: RiverSegment = {
        id: rivers.length,
        system: sys.id,
        order: k === 0 ? 0 : 1,
        cells: path,
        flux: path.map((i) => (elev[i] < 0 ? flux[c.mouth] : flux[i])),
      };
      sys.segments.push(seg.id);
      rivers.push(seg);
    });
    systems.push(sys);
  }

  return { filled, flowTo, flux, lake, continentId, riverThreshold: threshold, maxFlux, rivers, systems };
}

/**
 * 水文学的な地形補正: 湖に指定されなかった浅い窪地は堆積で埋まった沖積平野とみなし、
 * 地表標高を湛水面（スピルオーバー高）まで持ち上げる。これで湖以外の全セルで
 * 「下流ほど地表標高が低い」が厳密に成り立つ。
 */
export function conditionElevation(elev: Float32Array, hyd: HydrologyField): Float32Array {
  const out = Float32Array.from(elev);
  for (let i = 0; i < out.length; i++) {
    // 1 mm 未満の差は湛水の微小勾配（FLOOD_EPS）と float32 の丸めなので無視する
    if (elev[i] >= 0 && !hyd.lake[i] && hyd.filled[i] - elev[i] > CONDITION_TOL) out[i] = hyd.filled[i];
  }
  return out;
}

/**
 * 気候 → 水文をまとめて計算（地表標高の水文補正を含む）。
 *
 * 湖に選ばれなかった窪地は堆積で埋まった平野とみなして地表標高を持ち上げる。
 * 標高は気温減率・地形性降雨・蒸発散に効くので、補正後の標高で気候と流出を計算し直し、
 * 補正が変化しなくなるまで繰り返す（湖は減る一方なので必ず収束する）。
 * これで保存した標高・気温・降水・気候区分・流量がすべて同じ最終地形から計算される。
 */
export function computeClimateAndHydrology(
  world: World,
): Pick<World, 'climate' | 'hydrology' | 'elevation'> {
  let elevation = world.elevation;
  for (let pass = 0; ; pass++) {
    const w = { ...world, elevation };
    const climate = computeClimate(w);
    const hydrology = computeHydrology({ ...w, climate });
    const next = conditionElevation(elevation, hydrology);
    let changed = false;
    for (let i = 0; i < next.length; i++) {
      if (next[i] !== elevation[i]) {
        changed = true;
        break;
      }
    }
    if (!changed || pass >= 6) {
      if (changed) throw new Error('conditionElevation did not converge');
      return { climate, hydrology, elevation };
    }
    elevation = next;
  }
}
