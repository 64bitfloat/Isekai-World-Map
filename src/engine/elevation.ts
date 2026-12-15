// 標高分布: 地殻場 + テクトニクス隆起 → 正規化高度 h → ヒュプソメトリック曲線で [m] へ
//
//  海洋 (h < h_sea): Depth = -6000 * (1 - h / h_sea)^1.8     （沿岸に 0〜200m の大陸棚）
//  陸地 (h ≥ h_sea): t = landT(h - h_sea),  Elev = 8848 * t^2.6
//
//  h_sea は二分探索で海洋面積（面積加重）を目標値に合わせる。
//  陸側の正規化レンジ（仕様の 1 - h_sea に相当）は、地球型分布（0〜200m が陸地の約 1/3、
//  1500m 以上が 1 割以下）になるよう陸地高度の分位点から自動キャリブレーションする。
import { BoundaryType, type BoundaryField, type HypsometryStats, type Plate } from '../types/world';
import { Noise3D } from './noise';
import { SphereGrid, smoothstep, sphereBlur } from './sphere';

export const MAX_ELEVATION = 8848;
export const MAX_DEPTH = 6000;
export const LAND_EXPONENT = 2.6;
export const OCEAN_EXPONENT = 1.8;

/** 標高 [m] → ヒュプソメトリック正規化値 t（8848 * t^2.6 の逆関数） */
export const elevationToT = (m: number) => Math.pow(m / MAX_ELEVATION, 1 / LAND_EXPONENT);
/** 200m に対応する t */
export const LOWLAND_T = elevationToT(200);

/**
 * 陸側キャリブレーションの節点（面積加重分位点 → 目標標高）。
 * 地球の陸地ヒュプソメトリー: 0〜200m ≈ 1/3, 200〜500m ≈ 1/4〜, 1500m 以上 ≤ 1 割。
 */
export const RELIEF_TARGETS: { quantile: number; elevation: number }[] = [
  { quantile: 0.36, elevation: 200 },
  { quantile: 0.62, elevation: 500 },
  { quantile: 0.94, elevation: 1500 },
  { quantile: 1.0, elevation: MAX_ELEVATION },
];

/**
 * 陸側の正規化レンジ（単調な区分線形写像）: (h - h_sea) の節点 → t の節点。
 * 仕様の t = (h - h_sea) / (1 - h_sea) を、惑星ごとの起伏分布に合わせて自動較正した一般形。
 */
export interface ReliefCurve {
  dh: number[];
  t: number[];
}

export function landT(dh: number, c: ReliefCurve): number {
  if (dh <= 0) return 0;
  const n = c.dh.length;
  let t: number;
  if (dh >= c.dh[n - 1]) {
    // 最高点を超える分（描画時の高周波ディテール）は最終区間の傾きで外挿
    const slope = (c.t[n - 1] - c.t[n - 2]) / Math.max(1e-9, c.dh[n - 1] - c.dh[n - 2]);
    t = c.t[n - 1] + (dh - c.dh[n - 1]) * slope;
  } else {
    let k = 0;
    while (dh > c.dh[k]) k++;
    const d0 = k === 0 ? 0 : c.dh[k - 1];
    const t0 = k === 0 ? 0 : c.t[k - 1];
    t = t0 + ((dh - d0) / Math.max(1e-9, c.dh[k] - d0)) * (c.t[k] - t0);
  }
  // 上端はソフトに飽和（頭打ちの平坦面を作らない）
  if (t > 0.97) t = 0.97 + 0.06 * Math.tanh((t - 0.97) / 0.06);
  return t;
}

export function heightToElevation(h: number, seaLevel: number, relief: ReliefCurve): number {
  if (h < seaLevel) {
    const u = Math.min(1, Math.max(0, 1 - h / seaLevel));
    return -MAX_DEPTH * Math.pow(u, OCEAN_EXPONENT);
  }
  return MAX_ELEVATION * Math.pow(landT(h - seaLevel, relief), LAND_EXPONENT);
}

/** 初期地殻場: 大陸地殻率 crust と基盤起伏 baseHeight */
export function initCrustAndBase(
  grid: SphereGrid,
  plates: Plate[],
  plateId: Int16Array,
  b: BoundaryField,
  noise: Noise3D,
): { crust: Float32Array; baseHeight: Float32Array } {
  const N = grid.N;
  const raw = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const x = grid.vx[i], y = grid.vy[i], z = grid.vz[i];
    const p = plates[plateId[i]];
    const src = b.nearest[i];
    let edge = smoothstep(0, 1300, b.distanceKm[i]);
    if (src >= 0 && b.type[src] === BoundaryType.Convergent) {
      const o = b.otherPlate[src];
      // 活動的縁辺（海洋プレートが沈み込む側）では大陸が境界まで張り出す
      if (o >= 0 && plates[o].isOceanic) edge = Math.max(edge, 0.85);
    }
    let r = p.isOceanic ? -0.3 : 0.32 + 0.42 * edge;
    r += 0.62 * noise.fbm(x * 1.25 + 5.1, y * 1.25 - 3.7, z * 1.25 + 1.9, 5);
    raw[i] = smoothstep(0.12, 0.55, r);
  }
  const crust = sphereBlur(raw, grid, 1, 2);
  const baseHeight = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const x = grid.vx[i], y = grid.vy[i], z = grid.vz[i];
    baseHeight[i] =
      0.3 +
      0.27 * crust[i] +
      0.085 * noise.fbm(x * 2.6 - 7.7, y * 2.6 + 2.2, z * 2.6 + 9.1, 5) +
      0.035 * noise.fbm(x * 7.5 + 3.3, y * 7.5 - 8.8, z * 7.5, 3);
  }
  return { crust, baseHeight };
}

const gauss = (d: number, c: number, w: number) => {
  const u = (d - c) / w;
  return Math.exp(-u * u);
};

/** プレート境界によるテクトニクス隆起・沈降（正規化高度単位） */
export function tectonicUplift(
  grid: SphereGrid,
  plates: Plate[],
  plateId: Int16Array,
  crust: Float32Array,
  b: BoundaryField,
  noise: Noise3D,
): Float32Array {
  const N = grid.N;
  const out = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const src = b.nearest[i];
    if (src < 0) continue;
    const d = b.distanceKm[i];
    if (d > 2200) continue;
    const t = b.type[src];
    const oc = b.otherCell[src];
    const op = b.otherPlate[src];
    if (oc < 0 || op < 0) continue;
    const self = plates[plateId[i]];
    const other = plates[op];
    const selfCont = crust[src] > 0.45;
    const otherCont = crust[oc] > 0.45;
    const s = Math.min(1, Math.max(0.3, Math.abs(b.convergence[src]) * 1.8));
    const x = grid.vx[i], y = grid.vy[i], z = grid.vz[i];
    const ridge = noise.ridged(x * 3.2 + 1.7, y * 3.2 - 4.4, z * 3.2 + 8.2, 4);
    const rough = 0.45 + 1.0 * ridge;
    let v = 0;
    if (t === BoundaryType.Convergent) {
      if (selfCont && otherCont) {
        // 大陸衝突: 褶曲山脈 + 高原
        v = (0.3 * gauss(d, 0, 480) * rough + 0.08 * gauss(d, 0, 1100)) * s;
      } else if (selfCont && !otherCont) {
        // 沈み込み帯の上盤側: 陸弧山脈（アンデス型）
        v = 0.27 * gauss(d, 180, 300) * rough * s;
      } else if (!selfCont && otherCont) {
        // 沈み込む海洋プレート: 海溝
        v = -0.17 * gauss(d, 0, 110) * s;
      } else if (self.density < other.density) {
        // 海洋-海洋: 上盤側に弧状列島
        v = 0.24 * gauss(d, 140, 110) * rough * s;
      } else {
        v = -0.19 * gauss(d, 0, 100) * s;
      }
    } else if (t === BoundaryType.Divergent) {
      if (!selfCont && !otherCont) {
        // 中央海嶺
        v = 0.075 * gauss(d, 0, 450) * s;
      } else {
        // 大陸地溝帯（中軸の陥没 + リフト肩）
        v = (-0.075 * gauss(d, 0, 120) + 0.04 * gauss(d, 230, 120)) * s;
      }
    } else if (t === BoundaryType.Transform) {
      v = 0.025 * (ridge - 0.4) * gauss(d, 0, 160);
    }
    out[i] = v;
  }
  return out;
}

/** 二分探索で海面閾値 h_sea を求める（面積加重の海洋比率 = target） */
export function calibrateSeaLevel(h: Float32Array, area: Float32Array, oceanTarget: number): number {
  let lo = 0;
  let hi = 1;
  for (let it = 0; it < 48; it++) {
    const mid = (lo + hi) / 2;
    let ocean = 0;
    for (let i = 0; i < h.length; i++) if (h[i] < mid) ocean += area[i];
    if (ocean < oceanTarget) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** 陸側レンジ: 陸地高度の面積加重分位点を RELIEF_TARGETS の標高に合わせる */
export function calibrateRelief(h: Float32Array, area: Float32Array, seaLevel: number): ReliefCurve {
  const idx: number[] = [];
  let total = 0;
  for (let i = 0; i < h.length; i++) {
    if (h[i] >= seaLevel) {
      idx.push(i);
      total += area[i];
    }
  }
  if (idx.length < 4) {
    const r = Math.max(1e-3, 1 - seaLevel);
    return { dh: RELIEF_TARGETS.map((k) => r * elevationToT(k.elevation)), t: RELIEF_TARGETS.map((k) => elevationToT(k.elevation)) };
  }
  idx.sort((a, b) => h[a] - h[b]);
  const dh: number[] = [];
  const t: number[] = [];
  let acc = 0;
  let k = 0;
  for (let n = 0; n < idx.length && k < RELIEF_TARGETS.length; n++) {
    acc += area[idx[n]];
    while (k < RELIEF_TARGETS.length && (acc >= total * RELIEF_TARGETS[k].quantile - 1e-12 || n === idx.length - 1)) {
      const prev = dh.length ? dh[dh.length - 1] : 0;
      dh.push(Math.max(prev + 1e-5, h[idx[n]] - seaLevel));
      t.push(elevationToT(RELIEF_TARGETS[k].elevation));
      k++;
    }
  }
  return { dh, t };
}

/**
 * 外洋と連結しない閉塞窪地（h < h_sea）を、海ではなく内陸低地として埋める。
 * 形態学的判定: 4近傍すべてが水の「コア水域」のうち十分大きい連結成分（外洋・大内海）と、
 * その 1 セル以内の沿岸水域だけを海として残す。幅 1 セルの水路でつながった内陸の窪地は埋める。
 * （湖としての湛水は Phase 2 の水文モデルで扱う）
 */
export function fillClosedBasins(
  grid: SphereGrid,
  raw: Float32Array,
  seaLevel: number,
  minCells: number,
): Float32Array {
  const N = grid.N;
  const h = Float32Array.from(raw);
  const nb = new Int32Array(8);
  const core = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (raw[i] >= seaLevel) continue;
    grid.neighbors4(i, nb);
    let all = true;
    for (let n = 0; n < 4; n++) if (raw[nb[n]] >= seaLevel) all = false;
    if (all) core[i] = 1;
  }
  // 大きなコア水域の連結成分だけを残す
  const keep = new Uint8Array(N);
  const comp = new Int32Array(N).fill(-1);
  const stack = new Int32Array(N);
  const members: number[] = [];
  for (let s = 0; s < N; s++) {
    if (!core[s] || comp[s] !== -1) continue;
    members.length = 0;
    let top = 0;
    stack[top++] = s;
    comp[s] = s;
    while (top > 0) {
      const i = stack[--top];
      members.push(i);
      grid.neighbors4(i, nb);
      for (let n = 0; n < 4; n++) {
        const j = nb[n];
        if (core[j] && comp[j] === -1) {
          comp[j] = s;
          stack[top++] = j;
        }
      }
    }
    if (members.length >= minCells) for (const i of members) keep[i] = 1;
  }
  for (let i = 0; i < N; i++) {
    if (raw[i] >= seaLevel || keep[i]) continue;
    // 残すコア水域に隣接する沿岸水域は海のまま
    const k = grid.neighbors8(i, nb);
    let coastal = false;
    for (let n = 0; n < k; n++) if (keep[nb[n]] && core[nb[n]]) coastal = true;
    // 窪地の深さを反転して、海面直上のなだらかな盆地平野にする
    if (!coastal) h[i] = seaLevel + 0.016 + (seaLevel - raw[i]) * 0.08;
  }
  return h;
}

/** 正規化: 最小値→0, 最大値→1 */
export function normalize01(h: Float32Array): void {
  let mn = Infinity;
  let mx = -Infinity;
  for (let i = 0; i < h.length; i++) {
    if (h[i] < mn) mn = h[i];
    if (h[i] > mx) mx = h[i];
  }
  const r = mx - mn || 1;
  for (let i = 0; i < h.length; i++) h[i] = (h[i] - mn) / r;
}

/** 全球平均気温 → 氷床の始まる緯度（15°C で 70°） */
export function iceLatitudeFor(globalTemperature: number): number {
  return Math.max(45, Math.min(89, 70 + (globalTemperature - 15) * 2.2));
}

/** 極地寒冷・氷床補正: 氷床緯度より高緯度の陸地に氷床厚を加える */
export function computeIce(
  grid: SphereGrid,
  height: Float32Array,
  seaLevel: number,
  iceLat: number,
): Float32Array {
  const ice = new Float32Array(grid.N);
  for (let i = 0; i < grid.N; i++) {
    if (height[i] < seaLevel) continue;
    const lat = Math.abs(grid.latDeg(i));
    const f = smoothstep(iceLat, iceLat + 14, lat);
    ice[i] = 1800 * f;
  }
  return ice;
}

export function computeHypsometryStats(elevation: Float32Array, area: Float32Array): HypsometryStats {
  let land = 0, low = 0, hill = 0, up = 0, high = 0;
  let mx = -Infinity, mn = Infinity;
  for (let i = 0; i < elevation.length; i++) {
    const e = elevation[i];
    if (e > mx) mx = e;
    if (e < mn) mn = e;
    if (e < 0) continue;
    const a = area[i];
    land += a;
    if (e < 200) low += a;
    else if (e < 500) hill += a;
    else if (e < 1500) up += a;
    else high += a;
  }
  const L = land || 1;
  return {
    landFraction: land,
    lowland: low / L,
    hills: hill / L,
    uplands: up / L,
    highlands: high / L,
    maxElevation: mx,
    minElevation: mn,
  };
}
