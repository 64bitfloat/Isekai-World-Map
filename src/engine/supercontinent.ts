// 地形モデル 3・4: 超大陸の初期条件と、分裂から現在までの剛体回転ジャンプ
//
// シードで決めるのは初期条件だけ:
//  - 超大陸の形（大陸核を 1 つの範囲に寄せて置き、輪郭をノイズで歪める。核の数・大きさもシード）
//  - プレートの枚数と境界（大陸プレートの境界が超大陸を横切る配置 = 将来のリフト。plates.ts generatePlatesV3）
//  - 各プレートのオイラー極と角速度（超大陸の中心から外向きに離れる向きを基本に、接線成分だけランダムに混ぜる）
// 大陸配置・海岸線・衝突帯は、初期条件を driftMyr だけ剛体回転させた結果（advectPlates の逆写像。重なりは衝突、
// 空隙は新生海洋地殻）として決まる。途中の衝突・付加の履歴は最終形に畳み込まれる。
//
// 説明できる範囲（docs/fix-report.md「次の作業 3 周目」）: プレートの運動はマントル対流から計算していない（与えた初期条件）。
// リフトの開始位置は、与えたプレート境界が前提。分裂中の運動の再編（極の移動）も計算しない（一定の剛体回転）。
import type { BreakupReplay, Plate, SupercontinentMetrics, Vec3 } from '../types/world';
import { Noise3D } from './noise';
import { advectPlates, computePlateAreas, generatePlates, generatePlatesV3, plateVelocity, rotationMatrix } from './plates';
import { computeBoundaries } from './plates';
import { Rng } from './random';
import { EARTH_RADIUS_KM, SphereGrid, smoothstep, sphereBlur } from './sphere';

/** 超大陸の初期条件の係数（仮置き） */
export const SUPER = {
  /** 大陸地殻の面積の目標（地形モデル 2 と同じ） */
  crustShare: 0.36,
  /** 超大陸の中心の緯度の上限 [度]（パンゲアのように赤道をまたぐ側に置く） */
  centerMaxLatDeg: 30,
  /** 大陸核の数 */
  cores: [3, 6] as [number, number],
  /** 大陸核の中心を置く範囲（超大陸の中心からの角距離 [rad]） */
  coreSpread: 0.75,
  /** 大陸核の半径 [rad] */
  coreRadius: [0.3, 0.55] as [number, number],
  /** 超大陸のまとまりの強さ（中心からの距離で大陸地殻をまとめる項の重み）と、まとめる半径 [rad] */
  capWeight: 0.55,
  capRadius: 1.25,
  /** 超大陸を割る大陸プレートの枚数 */
  continentalPlates: [3, 5] as [number, number],
  /** 大陸プレートの速さ [cm/年]（地球型: 数 cm/年） */
  continentalSpeedCm: [1.2, 3.2] as [number, number],
  /** 海洋プレートの速さの上限（オイラー極から 90 度の所）[cm/年] */
  oceanicSpeedCm: [1.5, 5] as [number, number],
  /** 外向きの運動に混ぜる接線成分の角度の上限 [度] */
  tangentMaxDeg: 30,
  /** 引き直しの試行回数の上限 */
  maxAttempts: 8,
  /**
   * 真の極移動（地球全体の自転軸に対する向きの変化）の近似: 分裂後の配置が極に寄りすぎるとき、
   * 赤道面内の軸のまわりに地球全体を剛体回転させる角度の候補 [度]（小さい順に試し、極の判定を満たす最小の回転を採る）
   */
  tpwDeg: [15, 30, 45],
  /** 真の極移動の回転軸の方位の数（赤道面内に等間隔） */
  tpwAxes: 8,
  /**
   * 分裂後のプレートの再編: 現在のプレート境界を、分裂の境界とは別に作り直す（地球でも今の境界はパンゲアの分裂線をなぞらない）。
   * 大陸の配置・古い構造（縫合帯・大陸核の縁・裂けた大陸縁）はジャンプの結果のまま。
   * 再編しないと大陸プレート = 大陸になり、衝突帯がすべて海岸に来る（地形モデル 1 の山が海岸に偏る問題に戻る）
   */
  reorganize: true,
};

/**
 * 分裂後の判定基準（仮置き）。満たすまでシードから決まる列（super-0, super-1, …）で引き直す。
 * どの試行も満たさないときは、満たした項目が最も多い試行（同数なら最大の陸塊の割合が小さい方）を採る
 */
export const SUPER_CRITERIA = {
  /** 大陸地殻の面積の割合 */
  crustShare: [0.28, 0.44] as [number, number],
  /** 大陸地殻のうち緯度 60 度より高緯度にある割合の上限（極に大陸が集まると氷床で高地が地球型より増え、陸の 1500 m 以上が 1 割を超える。2 割では超えた） */
  polarMax: 0.15,
  /** 大きな陸塊（大陸地殻の 3% 以上）の最少数（分裂が進んだこと） */
  minMasses: 2,
  /** 最大の陸塊が大陸地殻に占める割合の上限 */
  largestMax: 0.8,
};

export interface BreakupRule {
  criteria: typeof SUPER_CRITERIA;
  /** 分裂の始まりの大陸地殻のうち、最大の陸塊が占める割合の下限と、大きな陸塊の数の上限（null = 見ない） */
  start: { largestMin: number; maxMasses: number } | null;
  maxAttempts: number;
}
/** 地形モデル 3 の引き直し（変えない: 同じシードで同じ大陸図を作り直すため） */
export const BREAKUP_V3: BreakupRule = { criteria: SUPER_CRITERIA, start: null, maxAttempts: SUPER.maxAttempts };
/**
 * 地形モデル 4（次の作業 55 周目）の「生成した時点で分裂済み」の条件（仮置き）。大きな陸塊が 3 つ以上・最大の陸塊が 6 割以下。
 * 版 3 の条件（2 つ以上・8 割以下）では、大陸の 7 割以上が 1 つにまとまったままの世界が通っていた。
 * 始まりは 1 つの超大陸（最大の陸塊が 95% 以上）であることも条件にする。陸塊の数と割合は、標高から決まる陸でも同じ値で確かめる（world.ts generateBrokenUp）。
 * 満たさない試行は内部で引き直す（60 シードの実測で 1 回の合格率は約 5 割。docs/fix-report.md 55 周目）
 */
export const BREAKUP_V4: BreakupRule = {
  criteria: { ...SUPER_CRITERIA, minMasses: 3, largestMax: 0.6 },
  start: { largestMin: 0.95, maxMasses: 1 },
  maxAttempts: 40,
};
/** 地形モデル 4 の分裂時間の範囲 [Myr]（2 億〜3 億年。仮置き）と刻み */
export const SEED_DRIFT = { range: [200, 300] as [number, number], step: 10 };
/** 地形モデル 4 の分裂時間 [Myr]: シードだけで決まる（超大陸の形などとは別の乱数の列） */
export function seedDriftMyr(seed: string): number {
  const { range, step } = SEED_DRIFT;
  return range[0] + step * new Rng(seed).fork('breakup-time').int(0, (range[1] - range[0]) / step);
}

/** 地殻率がこれ以上を大陸地殻として数える */
const CONT = 0.5;

export interface SupercontinentResult {
  plates: Plate[];
  plateId: Int16Array;
  crust: Float32Array;
  /** 分裂中の大陸どうしの衝突（若い衝突帯）0..1 */
  collision: Float32Array;
  suture: Float32Array;
  cratonEdge: Float32Array;
  riftKm: Float32Array;
  center: Vec3;
  /** 分裂の始まりの状態（巻き戻し再生用） */
  replay: BreakupReplay;
  attempt: number;
  metrics: SupercontinentMetrics;
  /** 真の極移動の近似で地球全体を回した角度 [度]（0 = 回していない） */
  polarWanderDeg: number;
}

const dot3 = (a: Vec3, x: number, y: number, z: number) => a[0] * x + a[1] * y + a[2] * z;
const norm = (x: number, y: number, z: number): Vec3 => {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
};

/** 初期の超大陸: 大陸地殻率と、縫合帯・大陸核の縁 */
function initialSupercontinent(grid: SphereGrid, rng: Rng, noise: Noise3D, center: Vec3) {
  const N = grid.N;
  const K = rng.int(SUPER.cores[0], SUPER.cores[1]);
  const cores: { c: Vec3; r: number; w: number }[] = [];
  // 中心の接平面の基底
  const e1 = norm(-center[1], center[0], 0.0001);
  const e2: Vec3 = [center[1] * e1[2] - center[2] * e1[1], center[2] * e1[0] - center[0] * e1[2], center[0] * e1[1] - center[1] * e1[0]];
  for (let k = 0; k < K; k++) {
    const a = SUPER.coreSpread * Math.sqrt(rng.next());
    const az = rng.range(0, Math.PI * 2);
    const dx = Math.cos(az) * e1[0] + Math.sin(az) * e2[0];
    const dy = Math.cos(az) * e1[1] + Math.sin(az) * e2[1];
    const dz = Math.cos(az) * e1[2] + Math.sin(az) * e2[2];
    cores.push({
      c: norm(Math.cos(a) * center[0] + Math.sin(a) * dx, Math.cos(a) * center[1] + Math.sin(a) * dy, Math.cos(a) * center[2] + Math.sin(a) * dz),
      r: rng.range(SUPER.coreRadius[0], SUPER.coreRadius[1]),
      w: rng.range(0.85, 1.15),
    });
  }
  const raw = new Float32Array(N);
  const s1 = new Float32Array(N), s2 = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const x = grid.vx[i], y = grid.vy[i], z = grid.vz[i];
    // 輪郭をノイズで歪める（地形モデル 2 と同じ歪め方）
    const wx = x + 0.28 * noise.fbm(x * 1.6 + 13.1, y * 1.6, z * 1.6, 4);
    const wy = y + 0.28 * noise.fbm(x * 1.6, y * 1.6 + 21.7, z * 1.6, 4);
    const wz = z + 0.28 * noise.fbm(x * 1.6, y * 1.6, z * 1.6 + 35.3, 4);
    const l = Math.hypot(wx, wy, wz);
    let b1 = -9, b2 = -9;
    for (const k of cores) {
      const ang = Math.acos(Math.max(-1, Math.min(1, dot3(k.c, wx, wy, wz) / l)));
      const s = k.w * (1 - ang / k.r);
      if (s > b1) { b2 = b1; b1 = s; } else if (s > b2) b2 = s;
    }
    s1[i] = b1;
    s2[i] = b2;
    const angC = Math.acos(Math.max(-1, Math.min(1, dot3(center, wx, wy, wz) / l)));
    raw[i] = Math.max(b1, -0.6) + SUPER.capWeight * (1 - angC / SUPER.capRadius) + 0.4 * noise.fbm(x * 1.25 + 5.1, y * 1.25 - 3.7, z * 1.25 + 1.9, 5);
  }
  // 面積の分位点で大陸地殻の量を目標に合わせる
  const order = Array.from({ length: N }, (_, i) => i).sort((a, b) => raw[b] - raw[a]);
  let acc = 0, q = raw[order[0]];
  for (const i of order) {
    acc += grid.area[i];
    if (acc >= SUPER.crustShare) { q = raw[i]; break; }
  }
  const sharp = new Float32Array(N);
  for (let i = 0; i < N; i++) sharp[i] = smoothstep(q - 0.12, q + 0.12, raw[i]);
  const crust = sphereBlur(sharp, grid, 1, 2);
  // 縫合帯: 2 つの大陸核の勢力がほぼ釣り合う所（核どうしがぶつかって超大陸を作った古い衝突帯）
  // 大陸核の縁: 最も近い核の勢力が 0 付近（核の輪郭）
  const suture = new Float32Array(N), cratonEdge = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    if (crust[i] < 0.3) continue;
    const g = (s1[i] - s2[i]) / 0.12;
    suture[i] = Math.exp(-g * g) * smoothstep(-0.25, 0.05, s2[i]) * crust[i];
    const e = (s1[i] - 0.02) / 0.14;
    cratonEdge[i] = Math.exp(-e * e) * crust[i];
  }
  return { crust, suture, cratonEdge, cores };
}

/** 角速度 [rad/Myr] ← 速さ [cm/年]（オイラー極から 90 度の所の速さ） */
const omegaFor = (cmPerYear: number) => cmPerYear / (EARTH_RADIUS_KM * 0.1);

/** プレートの面積重心（単位ベクトル） */
function centroids(grid: SphereGrid, plateId: Int16Array, P: number): Vec3[] {
  const s = Array.from({ length: P }, () => [0, 0, 0]);
  for (let i = 0; i < grid.N; i++) {
    const a = grid.area[i], p = plateId[i];
    s[p][0] += grid.vx[i] * a; s[p][1] += grid.vy[i] * a; s[p][2] += grid.vz[i] * a;
  }
  return s.map((v) => norm(v[0], v[1], v[2]));
}

/**
 * オイラー極: 大陸プレートは、面積重心 g で「超大陸の中心から外向き」の接線 t を基本に、接線成分を ±tangentMaxDeg 混ぜた向き v へ動く。
 * 剛体回転 v = ω (pole × g) なので pole = g × v（v ⊥ g）。海洋プレートはランダムな極と速さ
 */
function assignPoles(plates: Plate[], cent: Vec3[], center: Vec3, nCont: number, rng: Rng, tangent: number[]): void {
  for (const p of plates) {
    const g = cent[p.id];
    if (p.id < nCont) {
      const c = dot3(center, g[0], g[1], g[2]);
      // 外向き（超大陸の中心 C から離れる向き）の接線: (C·g) g − C を正規化
      let t = norm(c * g[0] - center[0], c * g[1] - center[1], c * g[2] - center[2]);
      if (!Number.isFinite(t[0])) t = [1, 0, 0];
      const b: Vec3 = [g[1] * t[2] - g[2] * t[1], g[2] * t[0] - g[0] * t[2], g[0] * t[1] - g[1] * t[0]];
      const phi = tangent[p.id];
      const v = norm(Math.cos(phi) * t[0] + Math.sin(phi) * b[0], Math.cos(phi) * t[1] + Math.sin(phi) * b[1], Math.cos(phi) * t[2] + Math.sin(phi) * b[2]);
      p.eulerPole = norm(g[1] * v[2] - g[2] * v[1], g[2] * v[0] - g[0] * v[2], g[0] * v[1] - g[1] * v[0]);
      // 重心での速さが指定の値になるように（重心は極から 90 度）
      p.angularVelocity = omegaFor(rng.range(SUPER.continentalSpeedCm[0], SUPER.continentalSpeedCm[1]));
    } else {
      p.eulerPole = rng.unitVector();
      p.angularVelocity = omegaFor(rng.range(SUPER.oceanicSpeedCm[0], SUPER.oceanicSpeedCm[1]));
    }
  }
}

/** 大陸プレートどうしの境界の、相対運動の法線成分の平均（負 = 発散）。対ごと */
function continentalPairDivergence(grid: SphereGrid, plates: Plate[], plateId: Int16Array, nCont: number, crust: Float32Array) {
  const b = computeBoundaries(grid, plates, plateId);
  const sum = new Map<number, { c: number; n: number; a: number; b: number }>();
  for (let i = 0; i < grid.N; i++) {
    const o = b.otherPlate[i];
    const p = plateId[i];
    if (o < 0 || p >= nCont || o >= nCont || crust[i] < 0.3) continue;
    const key = Math.min(p, o) * 64 + Math.max(p, o);
    const e = sum.get(key) ?? { c: 0, n: 0, a: Math.min(p, o), b: Math.max(p, o) };
    e.c += b.convergence[i];
    e.n++;
    sum.set(key, e);
  }
  return [...sum.values()].map((e) => ({ a: e.a, b: e.b, conv: e.c / e.n, cells: e.n }));
}

/** 大陸地殻の指標 */
export function supercontinentMetrics(grid: SphereGrid, crust: Float32Array, C = SUPER_CRITERIA): SupercontinentMetrics {
  const N = grid.N;
  let total = 0, polar = 0;
  for (let i = 0; i < N; i++) {
    if (crust[i] < CONT) continue;
    total += grid.area[i];
    if (Math.abs(grid.latDeg(i)) > 60) polar += grid.area[i];
  }
  // 陸塊（大陸地殻の連結成分）
  const comp = new Int32Array(N).fill(-1);
  const nb = new Int32Array(8);
  const stack: number[] = [];
  const sizes: number[] = [];
  for (let s = 0; s < N; s++) {
    if (crust[s] < CONT || comp[s] >= 0) continue;
    const id = sizes.length;
    let a = 0;
    comp[s] = id;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop()!;
      a += grid.area[i];
      const k = grid.neighbors8(i, nb);
      for (let n = 0; n < k; n++) {
        const j = nb[n];
        if (crust[j] >= CONT && comp[j] < 0) { comp[j] = id; stack.push(j); }
      }
    }
    sizes.push(a);
  }
  const T = total || 1;
  const masses = sizes.filter((a) => a >= 0.03 * T).length;
  const largestShare = sizes.length ? Math.max(...sizes) / T : 0;
  const m = { crustShare: total, polarShare: polar / T, masses, largestShare, passed: false };
  m.passed = criteriaPassed(m, C) === 4;
  return m;
}

function criteriaPassed(m: Omit<SupercontinentMetrics, 'passed'>, C: typeof SUPER_CRITERIA): number {
  return (
    Number(m.crustShare >= C.crustShare[0] && m.crustShare <= C.crustShare[1]) +
    Number(m.polarShare <= C.polarMax) +
    Number(m.masses >= C.minMasses) +
    Number(m.largestShare <= C.largestMax)
  );
}

/** 多元の最短距離（同じ伝播法: 最寄りの元セルまでの大円距離 [km]）。元がなければ 1e5 */
export function distanceFrom(grid: SphereGrid, source: (i: number) => boolean, maxKm = 3000): Float32Array {
  const N = grid.N;
  const dist = new Float32Array(N).fill(1e5);
  const src = new Int32Array(N).fill(-1);
  const nb = new Int32Array(8);
  const queue: number[] = [];
  for (let i = 0; i < N; i++) if (source(i)) { dist[i] = 0; src[i] = i; queue.push(i); }
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head];
    const k = grid.neighbors8(i, nb);
    for (let n = 0; n < k; n++) {
      const j = nb[n];
      const d = grid.distanceKm(j, src[i]);
      if (d > maxKm) continue;
      if (d + 1e-3 < dist[j]) { dist[j] = d; src[j] = src[i]; queue.push(j); }
    }
  }
  return dist;
}

/** 大陸地殻の量を保つ（地形モデル 2 の deep time と同じ。world.ts から移動）: 減った分を大陸の縁の浅い所から大陸地殻へ変える */
export function accreteLostCrust(grid: SphereGrid, before: Float32Array, crust: Float32Array, baseHeight: Float32Array): void {
  const N = grid.N;
  const A = grid.area;
  let a0 = 0, a1 = 0;
  for (let i = 0; i < N; i++) {
    if (before[i] >= 0.5) a0 += A[i];
    if (crust[i] >= 0.5) a1 += A[i];
  }
  let deficit = a0 - a1;
  if (deficit <= 0) return;
  const contBase: number[] = [];
  for (let i = 0; i < N; i++) if (crust[i] >= 0.5) contBase.push(baseHeight[i]);
  contBase.sort((a, b) => a - b);
  const baseAt = (i: number) => {
    const u = ((Math.imul(i, 2654435761) >>> 0) % 1000) / 1000;
    return contBase[Math.floor(contBase.length * (0.04 + 0.2 * u))] ?? 0.55;
  };
  const nb = new Int32Array(8);
  for (let ring = 0; ring < 6 && deficit > 0; ring++) {
    const margin: number[] = [];
    for (let i = 0; i < N; i++) {
      if (crust[i] >= 0.5) continue;
      const k = grid.neighbors8(i, nb);
      for (let n = 0; n < k; n++) {
        if (crust[nb[n]] >= 0.5) {
          margin.push(i);
          break;
        }
      }
    }
    if (margin.length === 0) break;
    margin.sort((a, b) => baseHeight[b] - baseHeight[a]);
    for (const i of margin) {
      if (deficit <= 0) break;
      deficit -= A[i];
      baseHeight[i] = Math.max(baseHeight[i], baseAt(i));
      crust[i] = Math.max(crust[i], 0.6);
    }
  }
}

/** 大陸地殻のうち緯度 60 度より高緯度にある割合（地球全体を行列 m で回したあと） */
function polarShareRotated(grid: SphereGrid, crust: Float32Array, m: Float64Array | null): number {
  let total = 0, polar = 0;
  const lim = Math.sin(Math.PI / 3);
  for (let i = 0; i < grid.N; i++) {
    if (crust[i] < CONT) continue;
    const a = grid.area[i];
    total += a;
    const z = m ? m[6] * grid.vx[i] + m[7] * grid.vy[i] + m[8] * grid.vz[i] : grid.vz[i];
    if (Math.abs(z) > lim) polar += a;
  }
  return total ? polar / total : 0;
}

/**
 * 真の極移動の近似: 極の判定（SUPER_CRITERIA.polarMax）を満たさないとき、赤道面内の軸のまわりの地球全体の剛体回転のうち、
 * 判定を満たす最小の角度のもの（どれも満たさなければ極の割合が最小のもの）を返す。回さなくてよければ null。
 * 回転の選び方は判定の近似で、慣性モーメントから自転軸を計算してはいない（docs/fix-report.md）
 */
export function choosePolarWander(grid: SphereGrid, crust: Float32Array): { axis: Vec3; angle: number; m: Float64Array } | null {
  if (polarShareRotated(grid, crust, null) <= SUPER_CRITERIA.polarMax) return null;
  let best: { axis: Vec3; angle: number; m: Float64Array } | null = null, bestP = polarShareRotated(grid, crust, null);
  for (const deg of SUPER.tpwDeg) {
    for (let k = 0; k < SUPER.tpwAxes; k++) {
      const b = (Math.PI * 2 * k) / SUPER.tpwAxes;
      const axis: Vec3 = [Math.cos(b), Math.sin(b), 0];
      const angle = (deg * Math.PI) / 180;
      const m = rotationMatrix(axis, angle);
      const p = polarShareRotated(grid, crust, m);
      if (p < bestP - 1e-9) { bestP = p; best = { axis, angle, m }; }
    }
    // この角度で判定を満たしたら、それより大きく回さない
    if (best && bestP <= SUPER_CRITERIA.polarMax) break;
  }
  return best;
}

/** 地球全体の剛体回転（行列 m: 旧位置 → 新位置）で、セルの値を新しい位置へ写す（最近傍。逆回転で元のセルを引く） */
export function rotateIndex(grid: SphereGrid, m: ArrayLike<number>): Int32Array {
  const src = new Int32Array(grid.N);
  for (let i = 0; i < grid.N; i++) {
    const x = grid.vx[i], y = grid.vy[i], z = grid.vz[i];
    // 逆回転 = 転置
    src[i] = grid.vecToIndex(m[0] * x + m[3] * y + m[6] * z, m[1] * x + m[4] * y + m[7] * z, m[2] * x + m[5] * y + m[8] * z);
  }
  return src;
}
export function remap<T extends Float32Array | Int16Array | Uint8Array>(f: T, src: Int32Array): T {
  const out = new (f.constructor as new (n: number) => T)(f.length);
  for (let i = 0; i < f.length; i++) out[i] = f[src[i]];
  return out;
}
export const mulVec = (m: ArrayLike<number>, v: Vec3): Vec3 => norm(m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]);

/**
 * 分裂の始まりから myr だけ剛体回転させた大陸地殻とプレート（真の極移動の前）。生成と巻き戻し再生（paleoReplay.ts）が同じこの関数を使うので、
 * 再生の終点は生成した大陸と一致する。fields[0] は大陸地殻率
 */
export function driftCrust(grid: SphereGrid, plates: Plate[], plateId: Int16Array, fields: Float32Array[], myr: number): ReturnType<typeof advectPlates> {
  // 逆写像。重なりは浮力の大きい大陸地殻が上に残り、空隙は新生海洋地殻
  const adv = advectPlates(grid, plates, plateId, fields, 0, myr);
  // 大陸どうしの衝突で重なって失った大陸地殻を、大陸の縁へ付け加える（地形モデル 2 の deep time と同じ扱い）
  accreteLostCrust(grid, fields[0], adv.fields[0], new Float32Array(grid.N).fill(0.5));
  return adv;
}

/** 1 回の試行: 初期条件 → driftMyr の剛体回転 → 指標 */
function attemptOnce(grid: SphereGrid, rng: Rng, noise: Noise3D, plateCount: number, driftMyr: number, rule: BreakupRule) {
  // 超大陸の中心（緯度 centerMaxLatDeg まで）
  const zMax = Math.sin((SUPER.centerMaxLatDeg * Math.PI) / 180);
  let center = rng.unitVector() as Vec3;
  for (let t = 0; t < 16 && Math.abs(center[2]) > zMax; t++) center = rng.unitVector() as Vec3;
  const init = initialSupercontinent(grid, rng.fork('shape'), noise, center);
  const prng = rng.fork('plates');
  const nCont = prng.int(SUPER.continentalPlates[0], SUPER.continentalPlates[1]);
  const gen = generatePlatesV3(grid, prng, new Noise3D(rng.fork('warp')), plateCount, center, nCont);
  const { plates, plateId } = gen;
  const cent = centroids(grid, plateId, plates.length);
  const krng = rng.fork('kinematics');
  const maxT = (SUPER.tangentMaxDeg * Math.PI) / 180;
  const tangent = plates.map(() => krng.range(-maxT, maxT));
  assignPoles(plates, cent, center, gen.continental, krng, tangent);
  // リフト境界の符号を揃える: 大陸プレートどうしの境界が発散でない対は、両方の接線成分を 0（純粋に外向き）にして決め直す。
  // 純粋に外向きの 2 枚は、方位が違えば必ず互いに離れる（境界をはさんで発散）
  const pairs = continentalPairDivergence(grid, plates, plateId, gen.continental, init.crust);
  let fixed = 0;
  for (const pr of pairs) {
    if (pr.conv < 0) continue;
    tangent[pr.a] = 0;
    tangent[pr.b] = 0;
    fixed++;
  }
  if (fixed) {
    const r2 = rng.fork('kinematics-fix');
    const speeds = plates.map((p) => p.angularVelocity);
    assignPoles(plates, cent, center, gen.continental, r2, tangent);
    // 速さは最初の値を保つ（向きだけ直す）
    for (const p of plates) if (p.id < gen.continental) p.angularVelocity = speeds[p.id];
  }
  // 途中経過の再計算用に、分裂中の運動（真の極移動の前の極）を写しておく
  const initPlates = plates.map((p) => ({ ...p }));
  // 剛体回転で一気に driftMyr 進める
  const adv = driftCrust(grid, plates, plateId, [init.crust, init.suture, init.cratonEdge], driftMyr);
  let [crust, suture, cratonEdge] = adv.fields;
  let collision = new Float32Array(grid.N);
  for (let i = 0; i < grid.N; i++) collision[i] = adv.collision[i] >= 1 && crust[i] >= CONT ? 1 : 0;
  let newCrust = adv.newCrust;
  let nowId = adv.plateId;
  // 真の極移動の近似: 極に寄りすぎた配置は、地球全体を剛体回転させて自転軸に対する向きを変える（大陸どうしの配置・プレートは変えない）
  const tpw = choosePolarWander(grid, crust);
  const src = tpw ? rotateIndex(grid, tpw.m) : null;
  if (tpw && src) {
    crust = remap(crust, src);
    suture = remap(suture, src);
    cratonEdge = remap(cratonEdge, src);
    collision = remap(collision, src);
    newCrust = remap(newCrust, src);
    nowId = remap(nowId, src);
    for (const p of plates) p.eulerPole = mulVec(tpw.m, p.eulerPole);
    center = mulVec(tpw.m, center);
  }
  // 分裂で開いた空隙（新生海洋地殻）からの距離: 裂けた大陸縁（リフトの肩）の判定に使う
  const riftKm = distanceFrom(grid, (i) => newCrust[i] === 1, 1500);
  const metrics = supercontinentMetrics(grid, crust, rule.criteria);
  let passes = criteriaPassed(metrics, rule.criteria);
  if (rule.start) {
    // 分裂の始まりが 1 つの超大陸か
    const s = supercontinentMetrics(grid, init.crust);
    const one = s.largestShare >= rule.start.largestMin && s.masses <= rule.start.maxMasses;
    passes += Number(one);
    metrics.passed &&= one;
  }
  // 巻き戻し再生用に、分裂の始まりの状態を残す（真の極移動は、今の自転軸に対する向きで全期間に掛けて表示する）
  const replay: BreakupReplay = { plates: initPlates, plateId, crust: init.crust, driftMyr, polarWander: tpw ? [...tpw.m] : null };
  // 現在のプレート: 剛体回転後の形。種類は乗っている地殻で決め直す（地形モデル 2 と同じ: 3 割以上が大陸地殻、少なくとも 2 枚）
  computePlateAreas(grid, plates, nowId);
  const sum = new Float64Array(plates.length), cnt = new Float64Array(plates.length);
  for (let i = 0; i < grid.N; i++) {
    sum[nowId[i]] += crust[i] * grid.area[i];
    cnt[nowId[i]] += grid.area[i];
  }
  const share = plates.map((p) => (cnt[p.id] > 0 ? sum[p.id] / cnt[p.id] : 0));
  const top2 = plates.map((p) => p.id).sort((a, b) => share[b] - share[a]).slice(0, 2);
  const now = centroids(grid, nowId, plates.length);
  for (const p of plates) {
    p.isOceanic = !(share[p.id] >= 0.3 || top2.includes(p.id));
    p.seed = now[p.id];
  }
  return { plates, plateId: nowId, crust, collision, suture, cratonEdge, riftKm, center, replay, metrics, passes, polarWanderDeg: tpw ? Math.round((tpw.angle * 180) / Math.PI) : 0 };
}

/**
 * 超大陸から driftMyr 後の大陸配置を作る。指標（rule）を満たすまで、シードから決まる列（super-0, super-1, …）で
 * 試行する（決定論: 同じシード・同じパラメータなら同じ試行列・同じ結果）。from は試行の開始番号（地形モデル 4 が、陸の条件を満たさない試行の次から続ける）
 */
export function buildSupercontinent(seed: string, grid: SphereGrid, noise: Noise3D, plateCount: number, driftMyr: number, rule = BREAKUP_V3, from = 0): SupercontinentResult {
  const root = new Rng(seed).fork('supercontinent');
  let best: ReturnType<typeof attemptOnce> | null = null, bestA = 0, bestScore = -Infinity;
  for (let a = from; a < rule.maxAttempts; a++) {
    const r = attemptOnce(grid, root.fork(`super-${a}`), noise, plateCount, driftMyr, rule);
    const score = r.metrics.passed ? Infinity : r.passes - 0.5 * r.metrics.largestShare;
    if (score > bestScore) { bestScore = score; best = r; bestA = a; }
    if (r.metrics.passed) break;
  }
  const { passes: _, ...r } = best!;
  if (!SUPER.reorganize) return { ...r, attempt: bestA };
  const present = reorganizePlates(grid, root.fork('present'), plateCount, r.crust);
  return { ...r, ...present, attempt: bestA };
}

/**
 * 分裂後のプレートの再編（現在のプレート）: 地形モデル 2 と同じプレート生成（generatePlates。版 1・2 とは別の乱数の系列）で境界を作り直し、
 * 種類は乗っている地殻で決める（地形モデル 2 と同じ: 3 割以上が大陸地殻、少なくとも 2 枚）。運動もこの生成のもの（地球型の速さ）
 */
function reorganizePlates(grid: SphereGrid, rng: Rng, plateCount: number, crust: Float32Array): { plates: Plate[]; plateId: Int16Array } {
  const { plates, plateId } = generatePlates(grid, rng.fork('plates'), new Noise3D(rng.fork('warp')), plateCount);
  const sum = new Float64Array(plates.length), cnt = new Float64Array(plates.length);
  for (let i = 0; i < grid.N; i++) {
    sum[plateId[i]] += crust[i] * grid.area[i];
    cnt[plateId[i]] += grid.area[i];
  }
  const share = plates.map((p) => (cnt[p.id] > 0 ? sum[p.id] / cnt[p.id] : 0));
  const top2 = plates.map((p) => p.id).sort((a, b) => share[b] - share[a]).slice(0, 2);
  for (const p of plates) p.isOceanic = !(share[p.id] >= 0.3 || top2.includes(p.id));
  return { plates, plateId };
}

/** 分裂時間の値を受け付ける範囲に収める（範囲外・未設定は既定値） */
export function clampDrift(v: number | undefined, def: number, range: [number, number]): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return def;
  return Math.max(range[0], Math.min(range[1], Math.round(v)));
}

/** 速度の確認用: 大陸プレートの重心での速さ [cm/年] */
export function plateSpeedAt(p: Plate, v: Vec3): number {
  const [x, y, z] = plateVelocity(p, v[0], v[1], v[2]);
  return Math.hypot(x, y, z) * EARTH_RADIUS_KM * 0.1;
}
