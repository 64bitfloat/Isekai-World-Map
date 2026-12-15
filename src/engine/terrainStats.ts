// 地形の統計: 山がどこに集まっているか（海岸からの距離別）、大陸とプレートの結び付き方。
// 地形生成のモデルを比べるための計測と、画面の可視化（統計タブ）に使う
import { BoundaryType, type World } from '../types/world';
import { getGrid } from './sphere';

/** 海岸からの距離の区切り [km] */
export const COAST_BINS = [0, 200, 400, 700, 1000, 1500, Infinity] as const;
/** 山地とみなす標高 [m] */
export const MOUNTAIN_M = 1500;

export interface TerrainStats {
  /** 海岸からの距離の区切りごと（陸地の面積で重み付け） */
  bins: { from: number; to: number; landShare: number; meanElevation: number; mountainShare: number }[];
  /** 山地（標高 1500 m 以上）のうち、海岸から 400 km 以内にある割合（面積） */
  mountainsNearCoast: number;
  /** 陸地のうち、海岸から 700 km より内側の平均標高 / 海岸から 400 km 以内の平均標高 */
  interiorToCoastRatio: number;
  /** 収束境界（陸の上にあるもの）のうち、海岸から 300 km 以内にある割合 */
  convergentNearCoast: number;
  /** 大きな陸塊（陸地の 2% 以上）のうち、2 枚以上のプレートにまたがる割合（各プレートが陸塊の 15% 以上） */
  multiPlateContinents: number;
  /** 大きな陸塊の数 */
  continents: number;
}

/** 陸の各セルの、海岸からの距離 [km]（海は 0） */
export function coastDistance(world: World): Float32Array {
  const grid = getGrid();
  const N = grid.N;
  const land = (i: number) => world.elevation[i] >= 0;
  const dist = new Float32Array(N).fill(Infinity);
  const src = new Int32Array(N).fill(-1);
  const nb = new Int32Array(8);
  const queue: number[] = [];
  for (let i = 0; i < N; i++) {
    if (!land(i)) {
      dist[i] = 0;
      continue;
    }
    const k = grid.neighbors8(i, nb);
    for (let n = 0; n < k; n++) {
      if (!land(nb[n])) {
        dist[i] = 0;
        src[i] = i;
        queue.push(i);
        break;
      }
    }
  }
  // 最寄りの海岸セルを伝える（ラベル修正法: 距離は最寄りの海岸セルまでの大円距離）
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head];
    const k = grid.neighbors8(i, nb);
    for (let n = 0; n < k; n++) {
      const j = nb[n];
      if (!land(j)) continue;
      const d = grid.distanceKm(j, src[i]);
      if (d + 1e-3 < dist[j]) {
        dist[j] = d;
        src[j] = src[i];
        queue.push(j);
      }
    }
  }
  for (let i = 0; i < N; i++) if (!Number.isFinite(dist[i])) dist[i] = 0;
  return dist;
}

export function terrainStats(world: World): TerrainStats {
  const grid = getGrid();
  const N = grid.N;
  const A = grid.area;
  const dist = coastDistance(world);
  const nbin = COAST_BINS.length - 1;
  const area = new Float64Array(nbin), elev = new Float64Array(nbin), mount = new Float64Array(nbin);
  let land = 0, mTotal = 0, mNear = 0;
  let inA = 0, inE = 0, coA = 0, coE = 0;
  for (let i = 0; i < N; i++) {
    const e = world.elevation[i];
    if (e < 0) continue;
    const a = A[i];
    const d = dist[i];
    let b = 0;
    while (b < nbin - 1 && d >= COAST_BINS[b + 1]) b++;
    area[b] += a;
    elev[b] += a * e;
    land += a;
    if (e >= MOUNTAIN_M) {
      mount[b] += a;
      mTotal += a;
      if (d < 400) mNear += a;
    }
    if (d > 700) {
      inA += a;
      inE += a * e;
    } else if (d < 400) {
      coA += a;
      coE += a * e;
    }
  }
  const bins = [...area].map((a, b) => ({
    from: COAST_BINS[b],
    to: COAST_BINS[b + 1],
    landShare: a / Math.max(1e-12, land),
    meanElevation: a > 0 ? elev[b] / a : 0,
    mountainShare: a > 0 ? mount[b] / a : 0,
  }));

  // 陸の上の収束境界が海岸近くにある割合
  const bd = world.boundary;
  let cv = 0, cvNear = 0;
  for (let i = 0; i < N; i++) {
    if (bd.distanceKm[i] !== 0 || bd.type[i] !== BoundaryType.Convergent || world.elevation[i] < 0) continue;
    cv += A[i];
    if (dist[i] < 300) cvNear += A[i];
  }

  // 大きな陸塊とプレートの重なり
  const cid = world.hydrology.continentId;
  const per = new Map<number, Map<number, number>>();
  const size = new Map<number, number>();
  for (let i = 0; i < N; i++) {
    const c = cid[i];
    if (c < 0 || world.elevation[i] < 0) continue;
    size.set(c, (size.get(c) ?? 0) + A[i]);
    let m = per.get(c);
    if (!m) per.set(c, (m = new Map()));
    m.set(world.plateId[i], (m.get(world.plateId[i]) ?? 0) + A[i]);
  }
  let big = 0, multi = 0;
  for (const [c, s] of size) {
    if (s < 0.02 * land) continue;
    big++;
    const parts = [...per.get(c)!.values()].filter((v) => v >= 0.15 * s).length;
    if (parts >= 2) multi++;
  }
  return {
    bins,
    mountainsNearCoast: mTotal > 0 ? mNear / mTotal : 0,
    interiorToCoastRatio: coA > 0 && inA > 0 ? inE / inA / (coE / coA) : 0,
    convergentNearCoast: cv > 0 ? cvNear / cv : 0,
    multiPlateContinents: big > 0 ? multi / big : 0,
    continents: big,
  };
}
