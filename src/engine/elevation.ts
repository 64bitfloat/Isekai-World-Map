// 標高分布: 地殻場 + テクトニクス隆起 → 正規化高度 h → ヒュプソメトリック曲線で [m] へ
//
//  海洋 (h < h_sea): 海側の分位点を地球の海底の面積分布（大陸棚・大陸斜面・深海平原・海溝）に合わせる
//  陸地 (h ≥ h_sea): t = landT(h - h_sea),  Elev = 8848 * t^2.6
//
//  h_sea は二分探索で海洋面積（面積加重）を目標値に合わせる。
//  陸側の正規化レンジ（仕様の 1 - h_sea に相当）は、地球型分布（0〜200m が陸地の約 1/3、
//  1500m 以上が 1 割以下）になるよう陸地高度の分位点から自動キャリブレーションする。
import { BoundaryType, type BoundaryField, type HypsometryStats, type Plate, type TerrainVersion } from '../types/world';
import { Noise3D } from './noise';
import type { Rng } from './random';
import { SphereGrid, smoothstep, sphereBlur } from './sphere';

/**
 * 地形の生成バージョン。既存のシードの大陸図を変えないように、モデルを変えたら番号を上げて選べるようにする。
 *  1: 大陸地殻を大陸プレートに結び付ける。収束境界では大陸を境界まで張り出させる（山が海岸に集まりやすい）
 *  2: 大陸核（クラトン）をプレートと独立に置き、プレートの種類は弱い偏りとしてだけ効かせる。
 *     大陸が複数のプレートにまたがれるので、大陸の内側にも衝突帯や地溝ができる
 *  3: 超大陸の初期条件（大陸核を 1 つの範囲に寄せ、境界が超大陸を横切るプレート）から driftMyr だけ剛体回転させた
 *     大陸配置（supercontinent.ts）に、成因タグ付きの二次地形（landforms.ts）を足す。主山脈の係数は 2 と同じ
 *  4: 計算は 3 と同じで、分裂時間をシードから決め（seedDriftMyr）、生成した時点で大陸が分かれている条件（BREAKUP_V4）を満たすまで内部で引き直す
 */
export type { TerrainVersion };
/** 実装済みの最新の版（新しい世界の既定は types/world.ts DEFAULT_PARAMS.terrainVersion。今は 4） */
export const LATEST_TERRAIN_VERSION: TerrainVersion = 4;
/** v2: 大陸地殻の面積の目標（海洋面積 7 割の既定で、陸が 3 割前後になる大きさ） */
const V2_CRUST_SHARE = 0.36;

export const MAX_ELEVATION = 8848;
/** 最深部（地球のチャレンジャー海淵 ≈ 10,935 m） */
export const MAX_DEPTH = 10935;
export const LAND_EXPONENT = 2.6;
/**
 * 海側キャリブレーションの節点（海域の面積加重分位点 → 水深）。地球の海底の面積分布:
 * 大陸棚（0〜200 m）≈ 7.5%、大陸斜面・コンチネンタルライズ（〜3,000 m）≈ 17%、
 * 深海平原（3,000〜6,000 m）≈ 74%、海溝（6,000 m 超）≈ 1.5%。面積加重平均 ≈ 3,700 m（地球 3,682 m）。
 */
export const OCEAN_TARGETS: { quantile: number; depth: number }[] = [
  { quantile: 0.075, depth: 200 },
  { quantile: 0.16, depth: 2000 },
  { quantile: 0.25, depth: 3000 },
  { quantile: 0.45, depth: 4000 },
  { quantile: 0.76, depth: 5000 },
  { quantile: 0.985, depth: 6000 },
  { quantile: 1.0, depth: MAX_DEPTH },
];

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
  /** 海側: (h_sea - h) の節点 → 水深 [m] の節点 */
  odh: number[];
  depth: number[];
}

/** 海側の区分線形写像（最深点より深い分は最終区間の傾きで外挿） */
export function oceanDepth(du: number, c: ReliefCurve): number {
  if (du <= 0) return 0;
  const n = c.odh.length;
  if (du >= c.odh[n - 1]) {
    const slope = (c.depth[n - 1] - c.depth[n - 2]) / Math.max(1e-9, c.odh[n - 1] - c.odh[n - 2]);
    return c.depth[n - 1] + (du - c.odh[n - 1]) * slope;
  }
  let k = 0;
  while (du > c.odh[k]) k++;
  const d0 = k === 0 ? 0 : c.odh[k - 1];
  const z0 = k === 0 ? 0 : c.depth[k - 1];
  return z0 + ((du - d0) / Math.max(1e-9, c.odh[k] - d0)) * (c.depth[k] - z0);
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
  if (h < seaLevel) return -oceanDepth(seaLevel - h, relief);
  return MAX_ELEVATION * Math.pow(landT(h - seaLevel, relief), LAND_EXPONENT);
}

/** 初期地殻場: 大陸地殻率 crust と基盤起伏 baseHeight */
export function initCrustAndBase(
  grid: SphereGrid,
  plates: Plate[],
  plateId: Int16Array,
  b: BoundaryField,
  noise: Noise3D,
  version: TerrainVersion = 1,
  rng?: Rng,
): { crust: Float32Array; baseHeight: Float32Array } {
  if (version === 2) {
    if (!rng) throw new Error('地形モデル 2 には乱数が必要');
    return initCrustAndBaseV2(grid, plates, plateId, noise, rng);
  }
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

/**
 * 地形モデル 2: 大陸核（クラトン）を球面上に独立に置き、その広がりを大陸地殻とする。
 * プレートの種類（大陸・海洋）は ±0.1 の偏りとしてだけ効かせるので、大陸は複数のプレートにまたがれる。
 * 大陸地殻の量は面積の分位点で決める（核の数や大きさが変わっても、陸の広さが大きくぶれないように）
 */
function initCrustAndBaseV2(
  grid: SphereGrid,
  plates: Plate[],
  plateId: Int16Array,
  noise: Noise3D,
  rng: Rng,
): { crust: Float32Array; baseHeight: Float32Array } {
  const N = grid.N;
  const K = rng.int(4, 7);
  const cores: { c: [number, number, number]; r: number; w: number }[] = [];
  for (let k = 0; k < K; k++) {
    // 核の中心は緯度 60 度まで（極の上に大陸核が乗ると、氷床で高地が地球型の分布より大きく増える）
    let c = rng.unitVector();
    for (let t = 0; t < 8 && Math.abs(c[2]) > 0.87; t++) c = rng.unitVector();
    cores.push({ c, r: rng.range(0.3, 0.62), w: rng.range(0.85, 1.15) });
  }
  const raw = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const x = grid.vx[i], y = grid.vy[i], z = grid.vz[i];
    // 核の輪郭をノイズで歪める（丸い大陸にならないように）
    const wx = x + 0.28 * noise.fbm(x * 1.6 + 13.1, y * 1.6, z * 1.6, 4);
    const wy = y + 0.28 * noise.fbm(x * 1.6, y * 1.6 + 21.7, z * 1.6, 4);
    const wz = z + 0.28 * noise.fbm(x * 1.6, y * 1.6, z * 1.6 + 35.3, 4);
    const l = Math.hypot(wx, wy, wz);
    let best = -1;
    for (const k of cores) {
      const dot = (wx * k.c[0] + wy * k.c[1] + wz * k.c[2]) / l;
      const ang = Math.acos(Math.max(-1, Math.min(1, dot)));
      best = Math.max(best, k.w * (1 - ang / k.r));
    }
    const bias = plates[plateId[i]].isOceanic ? -0.1 : 0.1;
    raw[i] = best + 0.45 * noise.fbm(x * 1.25 + 5.1, y * 1.25 - 3.7, z * 1.25 + 1.9, 5) + bias;
  }
  // 面積の分位点で、大陸地殻の量を目標に合わせる
  const order = Array.from({ length: N }, (_, i) => i).sort((a, b) => raw[b] - raw[a]);
  let acc = 0, q = raw[order[0]];
  for (const i of order) {
    acc += grid.area[i];
    if (acc >= V2_CRUST_SHARE) {
      q = raw[i];
      break;
    }
  }
  const sharp = new Float32Array(N);
  for (let i = 0; i < N; i++) sharp[i] = smoothstep(q - 0.12, q + 0.12, raw[i]);
  const crust = sphereBlur(sharp, grid, 1, 2);
  // プレートの種類は、乗っている地殻で決め直す（説明と描画用。密度は変えない）
  const sum = new Float64Array(plates.length), cnt = new Float64Array(plates.length);
  for (let i = 0; i < N; i++) {
    sum[plateId[i]] += crust[i] * grid.area[i];
    cnt[plateId[i]] += grid.area[i];
  }
  // 地殻の 3 割以上が大陸地殻のプレートを大陸プレートとする（大陸が複数のプレートにまたがるので、少なくとも 2 枚）
  const share = plates.map((p) => (cnt[p.id] > 0 ? sum[p.id] / cnt[p.id] : 0));
  const top2 = plates.map((p) => p.id).sort((a, b) => share[b] - share[a]).slice(0, 2);
  for (const p of plates) p.isOceanic = !(share[p.id] >= 0.3 || top2.includes(p.id));
  // 基盤の高さは v1 と同じ式。内陸の山地は、大陸の内側を通るプレート境界（衝突帯・地溝）から生まれる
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
  _plates: Plate[],
  _plateId: Int16Array,
  crust: Float32Array,
  b: BoundaryField,
  noise: Noise3D,
  version: TerrainVersion = 1,
): Float32Array {
  const N = grid.N;
  const out = new Float32Array(N);
  // v2 では大陸がプレートをまたぐので、大陸どうしの衝突帯が増える。1 本あたりの高原の幅を狭めて、高地の総量を地球型に保つ
  const [colPeak, colPlateau, colWidth] = version >= 2 ? [0.27, 0.045, 850] : [0.3, 0.08, 1100];
  for (let i = 0; i < N; i++) {
    const src = b.nearest[i];
    if (src < 0) continue;
    const d = b.distanceKm[i];
    if (d > 2200) continue;
    const t = b.type[src];
    const oc = b.otherCell[src];
    const op = b.otherPlate[src];
    if (oc < 0 || op < 0) continue;
    const selfCont = crust[src] > 0.45;
    const otherCont = crust[oc] > 0.45;
    const role = b.role[src];
    const s = Math.min(1, Math.max(0.3, Math.abs(b.convergence[src]) * 1.8));
    const x = grid.vx[i], y = grid.vy[i], z = grid.vz[i];
    const ridge = noise.ridged(x * 3.2 + 1.7, y * 3.2 - 4.4, z * 3.2 + 8.2, 4);
    const rough = 0.45 + 1.0 * ridge;
    let v = 0;
    if (t === BoundaryType.Convergent) {
      // 沈み込む側・上盤・大陸衝突は assignSubductionRoles の判定を共有する
      if (role === 2) {
        // 大陸衝突: 褶曲山脈 + 高原
        v = (colPeak * gauss(d, 0, 480) * rough + colPlateau * gauss(d, 0, colWidth)) * s;
      } else if (role === 1 && selfCont) {
        // 沈み込み帯の上盤側: 陸弧山脈（アンデス型）
        v = 0.27 * gauss(d, 180, 300) * rough * s;
      } else if (role === 1) {
        // 海洋-海洋: 上盤側に弧状列島
        v = 0.24 * gauss(d, 140, 110) * rough * s;
      } else if (role === -1 && otherCont) {
        // 沈み込む海洋プレート: 海溝
        v = -0.17 * gauss(d, 0, 110) * s;
      } else if (role === -1) {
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

/** 面積加重分位点で節点を作る（sorted は値の昇順に並べた index） */
function quantileNodes(sorted: number[], value: (i: number) => number, area: Float32Array, quantiles: number[]): number[] {
  let total = 0;
  for (const i of sorted) total += area[i];
  const out: number[] = [];
  let acc = 0;
  let k = 0;
  for (let n = 0; n < sorted.length && k < quantiles.length; n++) {
    acc += area[sorted[n]];
    while (k < quantiles.length && (acc >= total * quantiles[k] - 1e-12 || n === sorted.length - 1)) {
      const prev = out.length ? out[out.length - 1] : 0;
      out.push(Math.max(prev + 1e-5, value(sorted[n])));
      k++;
    }
  }
  return out;
}

/**
 * 高度換算の較正: 陸地高度の面積加重分位点を RELIEF_TARGETS の標高に、
 * 海域の分位点を OCEAN_TARGETS の水深に合わせる（全球の分位点を保つ生成モード）
 */
export function calibrateRelief(h: Float32Array, area: Float32Array, seaLevel: number): ReliefCurve {
  const land: number[] = [];
  const sea: number[] = [];
  for (let i = 0; i < h.length; i++) (h[i] >= seaLevel ? land : sea).push(i);
  const tNodes = RELIEF_TARGETS.map((k) => elevationToT(k.elevation));
  const depth = OCEAN_TARGETS.map((k) => k.depth);
  let dh: number[];
  if (land.length < 4) {
    const r = Math.max(1e-3, 1 - seaLevel);
    dh = tNodes.map((t) => r * t);
  } else {
    land.sort((a, b) => h[a] - h[b]);
    dh = quantileNodes(land, (i) => h[i] - seaLevel, area, RELIEF_TARGETS.map((k) => k.quantile));
  }
  let odh: number[];
  if (sea.length < 4) {
    const r = Math.max(1e-3, seaLevel);
    odh = OCEAN_TARGETS.map((k) => (r * k.depth) / MAX_DEPTH);
  } else {
    sea.sort((a, b) => h[b] - h[a]); // 浅い順
    odh = quantileNodes(sea, (i) => seaLevel - h[i], area, OCEAN_TARGETS.map((k) => k.quantile));
  }
  return { dh, t: tNodes, odh, depth };
}

/** 海水の体積（Σ 面積 × 水深）。面積は全球 = 1 の比なので単位は「全球平均水深 [m]」 */
export function oceanVolume(h: Float32Array, area: Float32Array, seaLevel: number, relief: ReliefCurve): number {
  let v = 0;
  for (let i = 0; i < h.length; i++) if (h[i] < seaLevel) v += area[i] * oceanDepth(seaLevel - h[i], relief);
  return v;
}

/**
 * 地史モード: 高度換算（relief）を固定し、海水の体積が volume になる海面 h_sea を二分探索で求める。
 * 造山で陸が持ち上がれば海は相対的に広がり、海盆が深くなれば海は退く（海の広さは結果として決まる）。
 */
export function seaLevelForVolume(h: Float32Array, area: Float32Array, relief: ReliefCurve, volume: number): number {
  let lo = -1;
  let hi = 2;
  for (let it = 0; it < 60; it++) {
    const mid = (lo + hi) / 2;
    if (oceanVolume(h, area, mid, relief) < volume) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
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
