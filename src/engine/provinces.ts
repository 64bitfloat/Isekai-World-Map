// 州（Phase 3C）: 人文地理の単位。地形の移動コストに沿って陸を分割し、
// 隣接関係・国境の天然障壁・海路・流域・資源・地域性を集約する。
import type { World } from '../types/world';
import { MinHeap } from './hydrology';
import { DEPOSIT_THRESHOLD, RESOURCE_TYPES, type ResourceType } from './resources';
import { regionalTraits, type Trait } from './character';
import { Rng } from './random';
import { getGrid, smoothstep } from './sphere';

export type BorderKind = 'mountain' | 'river' | 'wilds' | 'desert' | 'forest' | 'plain' | 'sea';

export interface ProvinceLink {
  to: number;
  /** 移動コスト（日数の目安） */
  cost: number;
  /** 国境の天然障壁 0（開けた平原）〜1（峻険な山脈・魔境） */
  barrier: number;
  kind: BorderKind;
  /** 外洋の航路（次の作業 12 周目）: 歴史の計算で記録した航路の番号（History.oceanRoutes）。州の区切りの隣接（陸・近海）にはない */
  ocean?: number;
}

export interface Province {
  id: number;
  cells: number[];
  /** 州都（収容力が最大のセル） */
  center: number;
  areaKm2: number;
  /** 人口収容力 [人] */
  capacity: number;
  coastal: boolean;
  /** 海に注ぐ大河の河口を含む（= seaMouths が空でない。湖に注ぐ川の終点は含めない） */
  riverMouth: boolean;
  /** この州に海への河口がある水系 id */
  seaMouths: number[];
  /** 州都の水が行き着く水系 id（採用水系のみ。海・内陸湖・塩原のいずれか。なければ -1） */
  basin: number;
  /** 州都の水が終点まで通る下流の州（近い順） */
  downstream: number[];
  /** 州内のすべてのセルの水が行き着く水系と、その途中で通る州（州都に限らない。河口争奪の判定に使う） */
  drains: { system: number; through: number[] }[];
  /** この州が岸として利用する湖のセル（漁・湖底の魔石） */
  lakeCells: number[];
  resources: ResourceType[];
  traits: Trait[];
  /** 尚武・城塞・魔法・聖地・遊牧の強さ（地域性スコア） */
  martial: number;
  fortress: number;
  arcane: number;
  sanctuary: number;
  nomadic: boolean;
  /** 魔物の脅威（州平均） */
  threat: number;
  links: ProvinceLink[];
}

export interface ProvinceMap {
  provinces: Province[];
  /** セル → 州 id（海・氷床は -1） */
  cellProvince: Int32Array;
  /** 移動コスト（セルに入るコスト） */
  cellCost: Float32Array;
  /** 海への河口ごとの帰属（州に属さないセルにある河口の扱いを含む） */
  mouths: MouthRecord[];
}

/**
 * 海への河口の帰属。河口のセルが州に属さないときの扱い:
 *  - 'lake': 湖のセル → 湖岸の州（lakeCells と同じ割り当て）が港として使う
 *  - 'ice': 氷床に覆われている → 港にならない（どの州にも属さない）
 *  - 'adjacent': それ以外の住めないセル → 隣接する州のうち収容力が最大の州
 */
export interface MouthRecord {
  system: number;
  cell: number;
  province: number;
  how: 'province' | 'lake' | 'ice' | 'adjacent' | 'none';
}

/**
 * 近海の海路の時代絞り（次の作業 17 周目、歴史エンジン版 28）: 州の隣接の海路（kind = 'sea'、外洋の航路でないもの）は、
 * 海を渡るセル数 d ごとに使える年を分ける。d ≤ near は 0 年から（沿岸の小舟・見通しの効く渡り）、d ≤ mid は midYear 年から、
 * それより遠い海路（最大 6 セル）は farYear 年から。閾値はすべて仮置き（docs/fix-report.md 次の作業 17 周目の仮置き一覧）。
 * 州の区切り（links）そのものは変えない（地図・まとまり（linkComponents）は全部の海路で決める）。歴史の計算が使う隣接だけを絞る
 */
export const SEA_ERA = { near: 2, mid: 4, midYear: 500, farYear: 1000 } as const;
/** 州の隣接の海路が渡る海のセル数（障壁 = 0.5 + 0.08 × セル数 から戻す）。海路でなければ 0 */
export const seaLinkCells = (l: Pick<ProvinceLink, 'kind' | 'barrier' | 'ocean'>): number =>
  l.kind === 'sea' && l.ocean === undefined ? Math.round((l.barrier - 0.5) / 0.08) : 0;
/** 海のセル数 d の近海の海路を使える最初の年 */
export const seaLinkYear = (d: number): number => (d <= SEA_ERA.near ? 0 : d <= SEA_ERA.mid ? SEA_ERA.midYear : SEA_ERA.farYear);
/** その年に使える隣接か（陸路・外洋の航路は常に true。近海の海路は seaLinkYear 以降） */
export const linkOpenAt = (l: Pick<ProvinceLink, 'kind' | 'barrier' | 'ocean'>, year: number): boolean =>
  l.kind !== 'sea' || l.ocean !== undefined || year >= seaLinkYear(seaLinkCells(l));

/** 戦略資源（国家が欠けると動機になる） */
export const STRATEGIC: ResourceType[] = ['iron', 'tin', 'copper', 'salt', 'manaCrystal', 'gold'];

const cellKm = () => (Math.PI * 6371) / getGrid().H;

/** セルに入る移動コスト: 地形・植生・乾燥・魔物、大河は水運で安い */
export function cellTravelCost(world: World, i: number): number {
  const e = world.elevation[i];
  if (e < 0 || world.ice[i] > 50) return Infinity;
  const eco = world.ecology;
  const terrain = 1 + eco.slope[i] / 8 + 3 * smoothstep(1500, 4000, e);
  const k = world.climate.koppen[i];
  const veg = eco.npp[i] > 1600 ? 1.5 : k === 3 ? 1.6 : k === 9 ? 1.3 : 1;
  const monster = 1 + 1.5 * world.monsters.threat[i];
  const river = world.hydrology.flux[i] >= world.hydrology.riverThreshold * 0.25 ? 0.5 : 1;
  return terrain * veg * monster * river;
}

export function buildProvinces(world: World): ProvinceMap {
  const g = getGrid();
  const N = g.N;
  const rng = new Rng(world.params.seed).fork('provinces');
  const eco = world.ecology;
  const cellCost = new Float32Array(N);
  const habitable: number[] = [];
  for (let i = 0; i < N; i++) {
    cellCost[i] = cellTravelCost(world, i);
    if (Number.isFinite(cellCost[i]) && !world.hydrology.lake[i]) habitable.push(i);
  }

  // ---- 州の核: 収容力の高い所ほど小さな州（人口の多い地域は細かく区切られる）
  const order = habitable
    .map((i) => ({ i, k: eco.capacity[i] * (0.6 + 0.8 * rng.next()) }))
    .sort((a, b) => b.k - a.k)
    .map((o) => o.i);
  const taken = new Uint8Array(N);
  const seeds: number[] = [];
  const blockR = (i: number) => (eco.capacity[i] > 40 ? 2 : eco.capacity[i] > 10 ? 3 : 4);
  for (const i of order) {
    if (taken[i]) continue;
    seeds.push(i);
    const r = blockR(i);
    const x0 = i % g.W, y0 = Math.floor(i / g.W);
    for (let dy = -r; dy <= r; dy++) {
      const y = y0 + dy;
      if (y < 0 || y >= g.H) continue;
      for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r + 1) taken[y * g.W + (((x0 + dx) % g.W) + g.W) % g.W] = 1;
    }
  }

  // ---- 移動コストによる多始点ダイクストラ（州は山脈・魔境を越えにくい形になる）
  const cellProvince = new Int32Array(N).fill(-1);
  const dist = new Float64Array(N).fill(Infinity);
  const heap = new MinHeap();
  seeds.forEach((s, k) => {
    dist[s] = 0;
    cellProvince[s] = k;
    heap.push(0, s);
  });
  const done = new Uint8Array(N);
  const nb = new Int32Array(8);
  const isHab = new Uint8Array(N);
  for (const i of habitable) isHab[i] = 1;
  // 核の近くでも湖などで隔てられて届かなかったセルは、新しい核にして広げ直す（州に属さない陸を残さない）
  for (;;) {
    while (heap.size > 0) {
      const c = heap.pop();
      if (done[c]) continue;
      done[c] = 1;
      const d = dist[c];
      const n = g.neighbors8(c, nb);
      for (let k = 0; k < n; k++) {
        const j = nb[k];
        if (!isHab[j]) continue;
        const nd = d + (cellCost[c] + cellCost[j]) / 2;
        if (nd < dist[j]) {
          dist[j] = nd;
          cellProvince[j] = cellProvince[c];
          heap.push(nd, j);
        }
      }
    }
    const orphan = order.find((i) => cellProvince[i] < 0);
    if (orphan === undefined) break;
    cellProvince[orphan] = seeds.length;
    seeds.push(orphan);
    dist[orphan] = 0;
    heap.push(0, orphan);
  }

  // ---- 集約
  const P = seeds.length;
  const cellsOf: number[][] = Array.from({ length: P }, () => []);
  for (const i of habitable) if (cellProvince[i] >= 0) cellsOf[cellProvince[i]].push(i);
  // 湖岸: 湖のセルは隣接する州（最も収容力の高い岸）が利用する（漁・湖底の魔石の採掘）
  const shoreOf: number[][] = Array.from({ length: seeds.length }, () => []);
  for (let i = 0; i < N; i++) {
    if (!world.hydrology.lake[i]) continue;
    const n = g.neighbors8(i, nb);
    let best = -1;
    for (let k = 0; k < n; k++) {
      const j = nb[k];
      if (cellProvince[j] >= 0 && (best < 0 || eco.capacity[j] > eco.capacity[best])) best = j;
    }
    if (best >= 0) shoreOf[cellProvince[best]].push(i);
  }
  const hyd = world.hydrology;
  // 水系の終点セル（海への河口、または内陸湖・塩原の底）→ 水系 id
  const endToSystem = new Map<number, number>();
  const seaMouthOf = new Map<number, number>();
  for (const s of hyd.systems) {
    if (s.terminal === 'sea') {
      endToSystem.set(s.mouth, s.id);
      seaMouthOf.set(s.mouth, s.id);
    } else {
      endToSystem.set(hyd.basins[s.basin].terminal, s.id);
    }
  }
  const basinOfCell = (i: number): number => endToSystem.get(hyd.drainEnd[i]) ?? -1;
  /** セル i から終点まで流れが通る州（i の州を除く、近い順） */
  const downstreamOf = (i: number): number[] => {
    const own = cellProvince[i];
    const out: number[] = [];
    let j = i;
    for (let s = 0; s < 4000; s++) {
      const nx = hyd.flowTo[j];
      if (nx < 0 || world.elevation[nx] < 0) break;
      const p = cellProvince[nx];
      if (p >= 0 && p !== own && out[out.length - 1] !== p && !out.includes(p)) out.push(p);
      j = nx;
    }
    return out;
  };
  // ---- 海への河口の帰属
  const lakeOwner = new Map<number, number>();
  shoreOf.forEach((cells, p) => { for (const c of cells) lakeOwner.set(c, p); });
  const mouths: MouthRecord[] = [];
  const mouthOwner = new Map<number, number>();
  for (const [cell, system] of seaMouthOf) {
    let province = cellProvince[cell];
    let how: MouthRecord['how'] = 'province';
    if (province < 0) {
      if (world.hydrology.lake[cell]) { province = lakeOwner.get(cell) ?? -1; how = 'lake'; }
      else if (world.ice[cell] > 50) { province = -1; how = 'ice'; }
      else {
        const n = g.neighbors8(cell, nb);
        for (let k = 0; k < n; k++) {
          const pj = cellProvince[nb[k]];
          if (pj >= 0 && (province < 0 || eco.capacity[nb[k]] > eco.capacity[cellsOf[province][0]])) province = pj;
        }
        how = 'adjacent';
      }
      if (province < 0 && how !== 'ice') how = 'none';
    }
    mouths.push({ system, cell, province, how });
    if (province >= 0) mouthOwner.set(cell, province);
  }
  const seaMouthsOf: number[][] = Array.from({ length: P }, () => []);
  for (const m of mouths) if (m.province >= 0) seaMouthsOf[m.province].push(m.system);
  // ---- 州内の全セルの水の行き先: 水系ごとに、途中で通る州を集める（同じ州の中で合流した経路は一度だけ辿る）
  const stamp = new Int32Array(N).fill(-1);
  const drainsOf = (u: number): { system: number; through: number[] }[] => {
    const bySys = new Map<number, number[]>();
    for (const c of cellsOf[u]) {
      const sys = basinOfCell(c);
      if (sys < 0) continue;
      const list = bySys.get(sys) ?? [];
      bySys.set(sys, list);
      let j = c;
      for (let step = 0; step < 4000; step++) {
        const nx = hyd.flowTo[j];
        if (nx < 0 || world.elevation[nx] < 0) break;
        if (stamp[nx] === u) break; // 既に辿った経路に合流
        stamp[nx] = u;
        const p = cellProvince[nx] >= 0 ? cellProvince[nx] : mouthOwner.get(nx) ?? -1;
        if (p >= 0 && p !== u && !list.includes(p)) list.push(p);
        j = nx;
      }
    }
    return [...bySys].map(([system, through]) => ({ system, through }));
  };
  const provinces: Province[] = cellsOf.map((cells, id) => {
    const seaMouths = [...new Set(seaMouthsOf[id])];
    let center = cells[0];
    let capacity = 0, area = 0, threat = 0;
    let coastal = false;
    const res = new Set<ResourceType>();
    for (const c of cells) {
      const a = g.area[c] * 510e6;
      area += a;
      capacity += eco.capacity[c] * a;
      threat += world.monsters.threat[c] * a;
      if (eco.capacity[c] > eco.capacity[center]) center = c;
      const n = g.neighbors8(c, nb);
      for (let k = 0; k < n; k++) if (world.elevation[nb[k]] < 0) coastal = true;
      for (const r of RESOURCE_TYPES) if (world.resources[r][c] >= DEPOSIT_THRESHOLD) res.add(r);
    }
    for (const c of shoreOf[id]) if (world.resources.manaCrystal[c] >= DEPOSIT_THRESHOLD) res.add('manaCrystal');
    const traits = regionalTraits(world, center);
    const score = (id: Trait['id']) => {
      let m = 0;
      for (const c of cells) {
        const t = regionalTraits(world, c, 0).find((x) => x.id === id);
        if (t) m = Math.max(m, t.score);
      }
      return m;
    };
    return {
      id, cells, center, areaKm2: area, capacity, coastal, riverMouth: seaMouths.length > 0, seaMouths, basin: basinOfCell(center),
      downstream: downstreamOf(center),
      drains: drainsOf(id),
      lakeCells: shoreOf[id],
      resources: [...res], traits,
      martial: score('martial'), fortress: score('fortress'), arcane: score('arcane'), sanctuary: score('sanctuary'),
      // 遊牧: 牧畜が農耕より有利で、植生が牧畜を養える（水の上限を掛ける前の牧畜の収容力で判定する。
      // 乾燥地の水の上限は農耕・牧畜を同じ倍率で下げるので、どちらが有利かは変わらず、人の数だけが水で決まる。次の作業 11 周目）
      nomadic: eco.pastoral[center] > eco.agriculture[center] && eco.pastoral[center] / Math.max(1e-6, eco.waterFactor[center]) > 1.5,
      threat: area > 0 ? threat / area : 0,
      links: [],
    };
  });

  // ---- 陸の隣接と国境の障壁
  const pair = new Map<string, { a: number; b: number; n: number; mountain: number; river: number; wilds: number; desert: number; forest: number; cost: number }>();
  for (const i of habitable) {
    const pi = cellProvince[i];
    const n = g.neighbors8(i, nb);
    for (let k = 0; k < n; k++) {
      const j = nb[k];
      const pj = cellProvince[j];
      if (pj < 0 || pj <= pi) continue;
      const key = `${pi}:${pj}`;
      let s = pair.get(key);
      if (!s) {
        s = { a: pi, b: pj, n: 0, mountain: 0, river: 0, wilds: 0, desert: 0, forest: 0, cost: 0 };
        pair.set(key, s);
      }
      s.n++;
      s.mountain += smoothstep(1200, 3500, Math.max(world.elevation[i], world.elevation[j]));
      const hyd = world.hydrology;
      s.river += Math.max(hyd.flux[i], hyd.flux[j]) >= hyd.riverThreshold * 0.5 ? 1 : 0;
      s.wilds += Math.max(world.monsters.threat[i], world.monsters.threat[j]);
      s.desert += world.climate.koppen[i] === 3 && world.climate.koppen[j] === 3 ? 1 : 0;
      s.forest += Math.min(eco.npp[i], eco.npp[j]) > 1600 ? 1 : 0;
      s.cost += (cellCost[i] + cellCost[j]) / 2;
    }
  }
  const pathCost = (a: Province, b: Province, borderCost: number) => {
    // 州都 → 国境 → 州都 の概算（州の大きさ × 平均コスト + 国境越え）
    const r = (p: Province) => Math.sqrt(p.cells.length) * 0.8;
    return (r(a) + r(b)) * cellKm() / 30 + borderCost * cellKm() / 30;
  };
  for (const s of pair.values()) {
    const m = s.mountain / s.n, rv = s.river / s.n, wd = s.wilds / s.n, ds = s.desert / s.n, fr = s.forest / s.n;
    const cand: [BorderKind, number][] = [
      ['mountain', m],
      ['river', 0.45 * rv],
      ['wilds', 0.8 * wd],
      ['desert', 0.5 * ds],
      ['forest', 0.35 * fr],
    ];
    cand.sort((x, y) => y[1] - x[1]);
    const barrier = Math.min(1, cand[0][1] + 0.3 * cand[1][1]);
    const kind: BorderKind = barrier < 0.15 ? 'plain' : cand[0][0];
    const cost = pathCost(provinces[s.a], provinces[s.b], s.cost / s.n);
    provinces[s.a].links.push({ to: s.b, cost, barrier, kind });
    provinces[s.b].links.push({ to: s.a, cost, barrier, kind });
  }

  // ---- 海路: 沿岸の州どうしを、海を 6 セル（約 900km）以内で結ぶ（海氷は通れない）。
  // 歴史の計算（版 28 以降）は、セル数で使える年を絞る（SEA_ERA・linkOpenAt）。ここでは年によらず全部の海路を州の隣接に入れる
  const MAX_SEA = 6;
  const seaDist = new Int32Array(N);
  for (const p of provinces) {
    if (!p.coastal) continue;
    seaDist.fill(-1);
    const q: number[] = [];
    for (const c of p.cells) {
      const n = g.neighbors8(c, nb);
      for (let k = 0; k < n; k++) {
        const j = nb[k];
        if (world.elevation[j] < 0 && seaDist[j] < 0 && world.climate.temperature[j] > -2) {
          seaDist[j] = 1;
          q.push(j);
        }
      }
    }
    const reached = new Map<number, number>();
    for (let h = 0; h < q.length; h++) {
      const c = q[h];
      const d = seaDist[c];
      const n = g.neighbors8(c, nb);
      for (let k = 0; k < n; k++) {
        const j = nb[k];
        const pj = cellProvince[j];
        if (pj >= 0 && pj !== p.id) {
          if (!reached.has(pj) || reached.get(pj)! > d) reached.set(pj, d);
          continue;
        }
        if (d < MAX_SEA && world.elevation[j] < 0 && seaDist[j] < 0 && world.climate.temperature[j] > -2) {
          seaDist[j] = d + 1;
          q.push(j);
        }
      }
    }
    for (const [to, d] of reached) {
      if (p.links.some((l) => l.to === to)) continue;
      // 海は障壁として強い（渡海作戦は難しい）が、交易には安い
      p.links.push({ to, cost: 2 + d * cellKm() / 60, barrier: Math.min(1, 0.5 + d * 0.08), kind: 'sea' });
    }
  }
  // 海路を対称にする
  for (const p of provinces) {
    for (const l of p.links) {
      if (l.kind !== 'sea') continue;
      const back = provinces[l.to].links.find((x) => x.to === p.id);
      if (!back) provinces[l.to].links.push({ ...l, to: p.id });
    }
  }
  return { provinces, cellProvince, cellCost, mouths };
}
