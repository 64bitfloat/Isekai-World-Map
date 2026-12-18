// 水文学: 窪地の湛水（Priority-Flood）→ D8 最急降下 → 累積流量 → 大河川の厳格な抽出
//
// 厳格な間引きフィルタ:
//  1. 累積流量が陸地セルの上位 RIVER_TOP_FRACTION（1.75%）に達する主要流路を持つ水系だけを採用
//     （その水源は流量が閾値の HEADWATER_RATIO になる地点まで遡り、長さは水源→海で測る）
//  2. 水源から海までの本流長が MIN_RIVER_LENGTH（15 セル）未満の水系は完全に除外
//  3. 合流点までの長さが MIN_TRIBUTARY_LENGTH 未満の短い支流（魚の骨）も除外
//  4. 1 大陸あたり最大 15 水系（陸塊の大きさに比例）に絞り込む
import type { HydrologyField, LakeBasin, RiverSegment, RiverSystem, RiverTerminal, World } from '../types/world';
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
/**
 * 描画する川のセル（細い源流を含む）の陸地に対する上限（地形モデル 3 だけ。次の作業 6 周目）。
 * 超えたら、細い源流の延長（SOURCE_RATIO 以上の上流セル）を流量の小さい上流端から削る。
 * 本流・支流（HEADWATER_RATIO 以上）は削らない。版 1・2 は従来どおり（削らない）
 */
export const RIVER_MAX_DRAWN_FRACTION = 0.05;
/**
 * 細い支流の下限（主要流路の閾値に対する比。地形モデル 3 だけ。次の作業 11 周目）。採用した水系の中で、
 * 流量がこの比以上で HEADWATER_RATIO 未満の支流（灌漑できる川: ecology.ts IRRIGATION_RATIO と同じ値。テストで照合）も描く。
 * 細い支流は、本流・支流の源流の延長を削った後（削り方は細い支流がない場合と同じ）の残りの枠に、流量の大きい順に入れる（placeMinorTributaries）。
 * 本流・支流（HEADWATER_RATIO 以上）・その源流の延長と水系の採用の条件は変えない
 */
export const MINOR_TRIBUTARY_RATIO = 0.1;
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

/**
 * 乾燥地の河道の伝達率（盆地の外の陸のセルを通る水のうち、下流へ渡る割合）。
 * 失われる 1 − 伝達率 の分は川床から浸み込む水（河道の伝達損失）で、生態（ecology.ts）が帯水層の涵養として数える
 */
export function channelTransmission(precip: number, temperature: number): number {
  const pet = potentialEvapotranspiration(temperature);
  const deficit = Math.max(0, pet - precip);
  return deficit > 0 ? 1 - 0.04 * (deficit / pet) : 1;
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
  /** 地形上の流向（窪地を越流高度まで満たした湛水面での D8） */
  const flowToTopo = d8FlowDirections(grid, elev, filled);
  const planetAreaKm2 = 4 * Math.PI * 6371 * 6371;
  const cellKm2 = (i: number) => grid.area[i] * planetAreaKm2;
  const nb = new Int32Array(8);

  // セルごとの水: 陸の流出 [m³/s] と、湖面にした場合の正味の水（降水 − 蒸発）[m³/s]
  const runoff = new Float64Array(N);
  const lakeNet = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    if (elev[i] < 0) continue;
    const iced = world.ice[i] > 50;
    runoff[i] = iced ? 0 : (runoffMm(climate.precipitation[i], climate.temperature[i]) * cellKm2(i)) / 31536;
    lakeNet[i] = iced ? 0 : ((climate.precipitation[i] - potentialEvapotranspiration(climate.temperature[i])) * cellKm2(i)) / 31536;
  }

  // ---- 窪地（盆地）の候補: 湛水域の連結成分のうち、最深部が LAKE_MIN_DEPTH を超えるもの。
  // 深い順に、湖になりうる面積（深さ LAKE_MIN_DEPTH 超の部分）が陸地面積の LAKE_MAX_FRACTION に達するまで採る。
  // 採らなかった浅い窪地は、堆積で埋まった平野とみなす（conditionElevation で地表を持ち上げる）。
  const basinOf = new Int32Array(N).fill(-1);
  const basins: LakeBasin[] = [];
  {
    let landKm2 = 0;
    for (let i = 0; i < N; i++) if (elev[i] >= 0) landKm2 += cellKm2(i);
    const seen = new Uint8Array(N);
    const comps: { cells: number[]; maxDepth: number; deepKm2: number }[] = [];
    for (let s0 = 0; s0 < N; s0++) {
      if (seen[s0] || elev[s0] < 0 || filled[s0] - elev[s0] <= CONDITION_TOL) continue;
      const cells = [s0];
      seen[s0] = 1;
      for (let k = 0; k < cells.length; k++) {
        const n = grid.neighbors8(cells[k], nb);
        for (let m = 0; m < n; m++) {
          const j = nb[m];
          if (!seen[j] && elev[j] >= 0 && filled[j] - elev[j] > CONDITION_TOL) {
            seen[j] = 1;
            cells.push(j);
          }
        }
      }
      let maxDepth = 0, deepKm2 = 0, deepN = 0;
      for (const c of cells) {
        const d = filled[c] - elev[c];
        if (d > maxDepth) maxDepth = d;
        if (d > LAKE_MIN_DEPTH) { deepKm2 += cellKm2(c); deepN++; }
      }
      if (maxDepth > LAKE_MIN_DEPTH && deepN >= LAKE_MIN_CELLS) comps.push({ cells, maxDepth, deepKm2 });
    }
    comps.sort((a, b) => b.maxDepth - a.maxDepth);
    let used = 0;
    for (const c of comps) {
      if (used + c.deepKm2 > landKm2 * LAKE_MAX_FRACTION) continue;
      used += c.deepKm2;
      const id = basins.length;
      let spill = c.cells[0];
      for (const x of c.cells) if (filled[x] < filled[spill]) spill = x;
      basins.push({
        id, kind: 'overflow', cells: c.cells, spill, spillLevel: filled[spill], level: filled[spill], terminal: -1,
        inflow: 0, evaporation: 0, outflow: 0, lakeKm2: 0, partialCell: -1, partialFrac: 0, inflowCheck: 0, fullKm2: c.deepKm2, maxDepth: c.maxDepth,
      });
      for (const x of c.cells) basinOf[x] = id;
    }
  }

  // ---- 第 1 段: 地形上の流向で上流から水を集め、盆地ごとに水収支を解く
  // 湖は最も低いセルから水位を上げて広がる（水位と面積の関係）。湖面を 1 セル広げるごとに、
  // そのセルは陸の流出の代わりに「湖面の降水 − 蒸発」を寄与する。
  //  - 満水（越流高度）になっても流入が蒸発を上回る → 越流湖（余りが下流へ）
  //  - 途中で釣り合う → 内陸湖（その面積で止まり、下流へは流れない）
  //  - 湖が半セルにも満たない → 干上がった盆地（塩原・プラヤ）
  const lakeSet = new Uint8Array(N);
  {
    const order: number[] = [];
    for (let i = 0; i < N; i++) if (elev[i] >= 0) order.push(i);
    order.sort((a, b) => filled[b] - filled[a]);
    const acc = new Float64Array(N);
    const remaining = basins.map((b) => b.cells.length);
    const pool = new Float64Array(basins.length);
    for (const i of order) {
      const b = basinOf[i];
      if (b < 0) {
        let q = acc[i] + runoff[i];
        q *= transmission(i);
        const j = flowToTopo[i];
        if (j >= 0 && elev[j] >= 0) {
          if (basinOf[j] >= 0) pool[basinOf[j]] += q;
          else acc[j] += q;
        }
        continue;
      }
      pool[b] += runoff[i];
      if (--remaining[b] > 0) continue;
      // 盆地の全セルを集め終えた: 水収支を解く
      const B = basins[b];
      B.inflow = pool[b];
      growLake(B);
      const j = flowToTopo[B.spill];
      if (B.kind === 'overflow' && j >= 0 && elev[j] >= 0) {
        if (basinOf[j] >= 0) pool[basinOf[j]] += B.outflow;
        else acc[j] += B.outflow;
      }
    }
  }

  /**
   * 盆地 B の湖を最も低いセルから広げ、種別・湖面・湖のセルを決める。
   * 湖面のセルは陸の流出 runoff の代わりに湖面の「降水 − 蒸発」lakeNet を寄与する（lakeNet ≤ runoff）。
   * 次のセルを満たしきれないときは、そのセルの一部（partialFrac）だけが水面になり、残りの水はそこで蒸発する。
   * これで常に「流入 = 湖面が消費する水 + 越流量」が成り立つ（未計上の余りを残さない）。
   */
  function growLake(B: LakeBasin): void {
    const inB = (c: number) => basinOf[c] === B.id;
    const heap = new MinHeap();
    let lowest = B.cells[0];
    for (const c of B.cells) if (elev[c] < elev[lowest]) lowest = c;
    const added: number[] = [];
    const inHeap = new Set<number>([lowest]);
    heap.push(elev[lowest], lowest);
    let balance = B.inflow;
    let consumed = 0;
    let level = elev[lowest];
    let partialCell = -1;
    let partialFrac = 0;
    // 越流の判定は「深さ LAKE_MIN_DEPTH 超の部分が満水」で行う（浅い縁は湿地・沖積平野）
    const deep = B.cells.filter((c) => filled[c] - elev[c] > LAKE_MIN_DEPTH).length;
    let deepAdded = 0;
    while (heap.size > 0) {
      const c = heap.pop();
      const delta = lakeNet[c] - runoff[c]; // ≤ 0（湖面は陸より多く蒸発する。氷床では 0）
      if (balance + delta < 0) {
        // このセルは満たしきれない: 残りの水で覆える割合だけ水面になる
        partialCell = c;
        partialFrac = balance / -delta;
        consumed += balance;
        balance = 0;
        break;
      }
      balance += delta;
      consumed -= delta;
      added.push(c);
      level = Math.max(level, elev[c]);
      if (filled[c] - elev[c] > LAKE_MIN_DEPTH) deepAdded++;
      if (deepAdded >= deep) break;
      const n = grid.neighbors8(c, nb);
      for (let m = 0; m < n; m++) {
        const j = nb[m];
        if (inB(j) && !inHeap.has(j)) {
          inHeap.add(j);
          heap.push(elev[j], j);
        }
      }
    }
    if (B.inflow <= 0) {
      // 水が来ない盆地（氷床の下など: 流出も湖面の蒸発も 0）。湖はできず、流れ出すものもない
      B.kind = 'dry';
      added.length = 0;
      partialCell = -1;
      partialFrac = 0;
    } else if (partialCell < 0) {
      B.kind = 'overflow';
    } else if (added.length === 0 && partialFrac < 0.5) {
      // 最も低いセルの半分も覆えない: 干上がった盆地（塩原・プラヤ）
      B.kind = 'dry';
    } else {
      B.kind = 'closed';
    }
    B.partialCell = partialCell;
    B.partialFrac = partialFrac;
    B.outflow = B.kind === 'overflow' ? balance : 0;
    B.evaporation = consumed;
    B.terminal = B.kind === 'overflow' ? -1 : lowest;
    B.level = B.kind === 'overflow' ? B.spillLevel : B.kind === 'dry' ? elev[lowest] : level;
    B.lakeKm2 = 0;
    if (B.kind === 'overflow') {
      for (const c of B.cells) if (filled[c] - elev[c] > LAKE_MIN_DEPTH) { lakeSet[c] = 1; B.lakeKm2 += cellKm2(c); }
    } else if (B.kind === 'closed') {
      for (const c of added) { lakeSet[c] = 1; B.lakeKm2 += cellKm2(c); }
      B.lakeKm2 += partialFrac * cellKm2(partialCell);
    }
  }

  /** 乾燥地の河道の伝達損失（盆地の外の陸だけ） */
  function transmission(i: number): number {
    return channelTransmission(climate.precipitation[i], climate.temperature[i]);
  }

  // ---- 第 2 段: 実際の流れ。内陸湖・干上がった盆地では、水は越流点ではなく湖底・塩原に向かう。
  // その盆地の水面（湖面か、湖底から広げた湛水面）を Priority-Flood で作り直し、流向を決める。
  const flowTo = Int32Array.from(flowToTopo);
  for (const B of basins) {
    if (B.kind === 'overflow') continue;
    const heap = new MinHeap();
    const done = new Set<number>([B.terminal]);
    filled[B.terminal] = B.level;
    flowTo[B.terminal] = -1;
    heap.push(B.level, B.terminal);
    while (heap.size > 0) {
      const c = heap.pop();
      const n = grid.neighbors8(c, nb);
      for (let m = 0; m < n; m++) {
        const j = nb[m];
        if (basinOf[j] !== B.id || done.has(j)) continue;
        done.add(j);
        filled[j] = Math.max(lakeSet[j] ? B.level : elev[j], filled[c] + FLOOD_EPS);
        flowTo[j] = c;
        heap.push(filled[j], j);
      }
    }
  }

  // 上流 → 下流の順（実際の流向でのトポロジカル順序）
  const order = topologicalOrder(flowTo, elev);
  // 累積流量 [m³/s]。湖面は「降水 − 蒸発」を寄与する（負なら流入を蒸発で失う）。
  // 湖の中では途中で 0 に切り詰めず、湖全体の収支がそのまま越流量になるようにする。
  // 盆地は 1 つの水収支ノードとして扱う: 盆地から外へ出る水は越流点からの越流量 B.outflow だけ。
  // 盆地の中の流量はセルごとに流して表示に使うが、盆地の外へは渡さない（第 1 段の収支と必ず一致させる）。
  // 盆地への流入は第 2 段でも独立に集計し（inflowCheck）、第 1 段の判定に使った流入と照合できるようにする。
  const acc = new Float64Array(N);
  const flux = new Float32Array(N);
  const inflowCheck = new Float64Array(basins.length);
  for (let i = 0; i < N; i++) if (basinOf[i] >= 0 && elev[i] >= 0) inflowCheck[basinOf[i]] += runoff[i];
  for (const i of order) {
    const b = basinOf[i];
    let q = acc[i] + (lakeSet[i] ? lakeNet[i] : runoff[i]);
    if (b < 0) q *= transmission(i);
    const j = flowTo[i];
    if (b >= 0 && basins[b].kind === 'overflow' && i === basins[b].spill) q = basins[b].outflow;
    flux[i] = Math.max(0, q);
    if (j < 0 || elev[j] < 0) continue;
    const bj = basinOf[j];
    if (b >= 0 && bj !== b) {
      // 盆地の外へ: 越流点からの越流量だけ
      if (i !== basins[b].spill || basins[b].kind !== 'overflow') continue;
    }
    if (bj >= 0 && bj !== b) inflowCheck[bj] += Math.max(0, q);
    // 湖の中だけは負の値も受け渡す
    acc[j] += lakeSet[i] && lakeSet[j] && b === bj ? q : Math.max(0, q);
  }
  for (const B of basins) B.inflowCheck = inflowCheck[B.id];
  const lake = lakeSet;

  // 河川閾値: 陸地セル流量の上位 RIVER_TOP_FRACTION
  const landFlux = Array.from(order, (i) => flux[i]).sort((a, b) => a - b);
  const threshold = Math.max(
    1e-6,
    landFlux.length ? landFlux[Math.floor(landFlux.length * (1 - RIVER_TOP_FRACTION))] : 1,
  );
  let maxFlux = threshold;
  for (const f of landFlux) if (f > maxFlux) maxFlux = f;

  // 主要流路（上位 1.75%）を持つ水系だけを採用し、その源流は HEADWATER_RATIO まで遡る
  const headwater = threshold * HEADWATER_RATIO;
  const isRiver = new Uint8Array(N);
  // 内陸湖・塩原の湖面は川として描かない（流れはそこで尽きる）
  const terminalLake = (i: number) => lake[i] === 1 && basinOf[i] >= 0 && basins[basinOf[i]].kind !== 'overflow';
  for (const i of order) if (flux[i] >= headwater && world.ice[i] <= 50 && !terminalLake(i)) isRiver[i] = 1;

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
  // 地形モデル 3: 細い支流（MINOR_TRIBUTARY_RATIO 以上）の網の上流一覧
  const minorOn = (world.params.terrainVersion ?? 1) >= 3;
  const minorMin = threshold * MINOR_TRIBUTARY_RATIO;
  const isMinor = new Uint8Array(N);
  const minorUp: number[][] = minorOn ? Array.from({ length: N }, () => []) : [];
  if (minorOn) {
    for (const i of order) if (flux[i] >= minorMin && world.ice[i] <= 50 && !terminalLake(i)) isMinor[i] = 1;
    for (const i of order) {
      const j = flowTo[i];
      if (isMinor[i] && j >= 0 && isMinor[j]) minorUp[j].push(i);
    }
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
    terminal: RiverTerminal;
    basin: number;
    /** 各 path の先頭にある細い源流の延長のセル数（細い支流は合流点を除く全体） */
    extLens: number[];
    /** 各 path が細い支流（地形モデル 3）か */
    minor: boolean[];
  }
  const candidates: Candidate[] = [];
  const distToMouth = new Int32Array(N).fill(-1);
  for (const mouth of order) {
    if (!isRiver[mouth]) continue;
    const out = flowTo[mouth];
    // 終点: 海に注ぐ河口、内陸湖に注ぐ地点、干上がった盆地（塩原）で流れが尽きる地点
    const intoSea = out >= 0 && elev[out] < 0;
    const intoLake = out >= 0 && !isRiver[out] && terminalLake(out);
    const intoSink = out < 0;
    if (!intoSea && !intoLake && !intoSink) continue;
    const terminal: RiverTerminal = intoSea ? 'sea' : intoLake ? 'lake' : 'sink';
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
    const extLens: number[] = [];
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
      if (!joined && out >= 0) path.push(out);
      paths.push(path);
      extLens.push(ext.length);
    }
    const minor = paths.map(() => false);
    if (minorOn) {
      // 細い支流: 細い網の水源（上流に細い網のセルを持たない）から、描く流路に合流するまで。長い順
      const mSources: number[] = [];
      const mDist = new Map<number, number>([[mouth, 0]]);
      const mq = [mouth];
      for (let h = 0; h < mq.length; h++) {
        const c = mq[h];
        if (minorUp[c].length === 0) mSources.push(c);
        for (const u of minorUp[c]) { mDist.set(u, mDist.get(c)! + 1); mq.push(u); }
      }
      mSources.sort((a, b) => mDist.get(b)! - mDist.get(a)! || a - b);
      for (const s of mSources) {
        if (used.has(s)) continue;
        const path: number[] = [];
        let c = s;
        let ok = false;
        for (let guard = 0; guard < 4000; guard++) {
          path.push(c);
          const nx = flowTo[c];
          if (nx < 0) break;
          if (used.has(nx)) { path.push(nx); ok = true; break; }
          c = nx;
        }
        if (!ok || path.length - 1 < MIN_TRIBUTARY_LENGTH) continue;
        for (let k = 0; k < path.length - 1; k++) used.add(path[k]);
        const ext = extendUpstream(path[0], used);
        for (const e of ext) used.add(e);
        path.unshift(...ext);
        paths.push(path);
        extLens.push(ext.length);
        minor.push(true);
      }
    }
    candidates.push({
      mouth,
      outlet: out >= 0 ? out : mouth,
      paths,
      length,
      mouthFlux: flux[mouth],
      continent: continentId[mouth],
      terminal,
      basin: terminal === 'lake' ? basinOf[out] : terminal === 'sink' ? basinOf[mouth] : -1,
      extLens,
      minor,
    });
  }

  // 陸塊ごとに河口流量の大きい順に上限まで
  candidates.sort((a, b) => b.mouthFlux - a.mouthFlux);
  const perContinent = new Map<number, number>();
  const rivers: RiverSegment[] = [];
  const systems: RiverSystem[] = [];
  const chosen: Candidate[] = [];
  for (const c of candidates) {
    const limit = Math.min(
      MAX_SYSTEMS_PER_CONTINENT,
      Math.max(1, Math.floor(continentSizes[c.continent] / CELLS_PER_SYSTEM)),
    );
    const used = perContinent.get(c.continent) ?? 0;
    if (used >= limit) continue;
    perContinent.set(c.continent, used + 1);
    chosen.push(c);
  }
  // 地形モデル 3: 描画する川が陸地の RIVER_MAX_DRAWN_FRACTION を超えるなら、細い源流の延長を上流端から削る。
  // 細い支流はその後、残りの枠に流量の大きい順に入れる（本流・支流の源流の延長を細い支流のために削らない）
  if ((world.params.terrainVersion ?? 1) >= 3) placeMinorTributaries(chosen, flux, elev);
  for (const c of chosen) {
    const sys: RiverSystem = {
      id: systems.length,
      mouth: c.mouth,
      outlet: c.outlet,
      continent: c.continent,
      length: c.length,
      mouthFlux: c.mouthFlux,
      terminal: c.terminal,
      basin: c.basin,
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

  // 各陸セルの水が最終的に行き着くセル（海に注ぐ河口の陸セル、または内陸湖・塩原の終点）
  const drainEnd = new Int32Array(N).fill(-1);
  for (let k = order.length - 1; k >= 0; k--) {
    const i = order[k];
    const j = flowTo[i];
    drainEnd[i] = j < 0 || elev[j] < 0 ? i : drainEnd[j];
  }

  return {
    filled, flowTo, flowToTopo, order, flux, lake, basins, basinOf, drainEnd, continentId,
    riverThreshold: threshold, maxFlux, rivers, systems,
  };
}

/** 流向の木の上流 → 下流の順（Kahn 法）。陸セルのみ */
/**
 * 細い源流の延長の削り（地形モデル 3）。描画する陸のセルが陸地の RIVER_MAX_DRAWN_FRACTION 以下になる最小の流量の下限を求め、
 * 各 path の先頭（延長部分）から、その下限に届かない上流端のセルを落とす（延長の途中から切らないので川はつながったまま）。
 * 延長をすべて落としても上限を超えるなら、延長をすべて落とした状態で止める（本流・支流は削らない）
 */
export function trimSourceExtensions(chosen: { paths: number[][]; extLens: number[] }[], flux: Float32Array, elev: Float32Array): number {
  let land = 0;
  for (let i = 0; i < elev.length; i++) if (elev[i] >= 0) land++;
  const limit = RIVER_MAX_DRAWN_FRACTION * land;
  /** 下限 cut で削ったときの、各 path の先頭から落とすセル数 */
  const dropFor = (path: number[], ext: number, cut: number) => {
    let k = 0;
    while (k < ext && flux[path[k]] < cut) k++;
    return k;
  };
  const drawn = (cut: number) => {
    const cells = new Set<number>();
    for (const c of chosen)
      c.paths.forEach((path, p) => {
        for (let k = dropFor(path, c.extLens[p], cut); k < path.length; k++) if (elev[path[k]] >= 0) cells.add(path[k]);
      });
    return cells.size;
  };
  if (drawn(0) <= limit) return 0;
  const cuts: number[] = [];
  for (const c of chosen) c.paths.forEach((path, p) => { for (let k = 0; k < c.extLens[p]; k++) cuts.push(flux[path[k]]); });
  const uniq = [...new Set(cuts)].sort((a, b) => a - b);
  if (!uniq.length) return 0;
  // 削る下限を二分探索（下限を上げるほど描画セルは減る）。どれでも超えるなら延長をすべて落とす
  let lo = 0, hi = uniq.length; // uniq[k] より大きい（k 番目まで削る）下限は uniq[k] の次の値
  const cutAt = (k: number) => (k >= uniq.length ? Infinity : uniq[k]);
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (drawn(cutAt(mid)) <= limit) hi = mid;
    else lo = mid + 1;
  }
  const cut = cutAt(lo);
  for (const c of chosen)
    c.paths.forEach((path, p) => {
      const k = dropFor(path, c.extLens[p], cut);
      if (k > 0) {
        c.paths[p] = path.slice(k);
        c.extLens[p] -= k;
      }
    });
  return cut;
}

/**
 * 細い支流の配置（地形モデル 3。次の作業 11 周目）。細い支流（minor）を一度外して、本流・支流だけで trimSourceExtensions を行い
 * （細い支流を足す前と同じ削り方・同じ下限）、その後、細い支流を合流点の手前の流量の大きい順に、描画する陸のセルが
 * RIVER_MAX_DRAWN_FRACTION 以下に収まる限り足す。足す支流の源流の延長は同じ下限で削り、削った後に MIN_TRIBUTARY_LENGTH 未満のもの、
 * 合流先のセルが描く流路（終点を除く）にないもの（合流先の細い支流が入らなかった）は描かない
 */
export function placeMinorTributaries(chosen: { paths: number[][]; extLens: number[]; minor?: boolean[] }[], flux: Float32Array, elev: Float32Array): void {
  const pending: { c: number; path: number[]; ext: number }[] = [];
  chosen.forEach((c, ci) => {
    if (!c.minor) return;
    const keep = c.paths.map((_, p) => !c.minor![p]);
    c.paths.forEach((path, p) => { if (!keep[p]) pending.push({ c: ci, path, ext: c.extLens[p] }); });
    c.paths = c.paths.filter((_, p) => keep[p]);
    c.extLens = c.extLens.filter((_, p) => keep[p]);
    c.minor = c.minor.filter((_, p) => keep[p]);
  });
  const cut = trimSourceExtensions(chosen, flux, elev);
  let land = 0;
  for (let i = 0; i < elev.length; i++) if (elev[i] >= 0) land++;
  const limit = RIVER_MAX_DRAWN_FRACTION * land;
  const drawn = new Set<number>();
  const inner = new Set<number>();
  for (const c of chosen) for (const path of c.paths) path.forEach((x, k) => { if (elev[x] >= 0) drawn.add(x); if (k < path.length - 1) inner.add(x); });
  const peak = (path: number[]) => flux[path[path.length - 2]];
  pending.sort((a, b) => peak(b.path) - peak(a.path) || b.path.length - a.path.length || a.path[0] - b.path[0]);
  for (const m of pending) {
    let k = 0;
    while (k < m.ext && flux[m.path[k]] < cut) k++;
    const path = m.path.slice(k);
    if (path.length - 1 < MIN_TRIBUTARY_LENGTH || !inner.has(path[path.length - 1])) continue;
    let add = 0;
    for (let q = 0; q < path.length - 1; q++) if (elev[path[q]] >= 0 && !drawn.has(path[q])) add++;
    if (drawn.size + add > limit) continue;
    for (let q = 0; q < path.length - 1; q++) { if (elev[path[q]] >= 0) drawn.add(path[q]); inner.add(path[q]); }
    const c = chosen[m.c];
    c.paths.push(path);
    c.extLens.push(m.ext - k);
    c.minor!.push(true);
  }
}

export function topologicalOrder(flowTo: Int32Array, elev: Float32Array): Int32Array {
  const N = flowTo.length;
  const indeg = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    const j = flowTo[i];
    if (elev[i] >= 0 && j >= 0 && elev[j] >= 0) indeg[j]++;
  }
  const out: number[] = [];
  for (let i = 0; i < N; i++) if (elev[i] >= 0 && indeg[i] === 0) out.push(i);
  for (let k = 0; k < out.length; k++) {
    const j = flowTo[out[k]];
    if (j >= 0 && elev[j] >= 0 && --indeg[j] === 0) out.push(j);
  }
  return Int32Array.from(out);
}

/**
 * 水文学的な地形補正: 湖に選ばれなかった浅い窪地と、越流湖の浅い縁は堆積で埋まった沖積平野とみなし、
 * 地表標高を湛水面（越流高度）まで持ち上げる。内陸湖・干上がった盆地の底はそのまま残す。
 */
export function conditionElevation(elev: Float32Array, hyd: HydrologyField): Float32Array {
  const out = Float32Array.from(elev);
  for (let i = 0; i < out.length; i++) {
    // 1 mm 未満の差は湛水の微小勾配（FLOOD_EPS）と float32 の丸めなので無視する
    // 内陸湖・干上がった盆地の底は埋めない（そこが水の行き着く先なので、地形として残す）
    const b = hyd.basinOf[i];
    if (b >= 0 && hyd.basins[b].kind !== 'overflow') continue;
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
