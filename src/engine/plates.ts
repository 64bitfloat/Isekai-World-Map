// プレートテクトニクス（シード値ベース完全自動生成）
//  - 球面ボロノイ分割 + ロイド緩和 + ドメインワープで自然な境界
//  - 各プレートにオイラー極と角速度 → 剛体回転速度 v = ω × p
//  - 相対運動から 発散 / 収束 / トランスフォーム を分類
//  - ディープタイム: 逆写像による剛体回転移流（衝突 → 造山、空隙 → 新生海洋地殻）
import { type BoundaryPair, BoundaryType, type BoundaryField, type Plate, type Vec3 } from '../types/world';
import { Noise3D } from './noise';
import { Rng } from './random';
import { EARTH_RADIUS_KM, SphereGrid } from './sphere';

const DEG = Math.PI / 180;

export function plateVelocity(p: Plate, x: number, y: number, z: number): Vec3 {
  const w = p.angularVelocity;
  const [ax, ay, az] = p.eulerPole;
  return [w * (ay * z - az * y), w * (az * x - ax * z), w * (ax * y - ay * x)];
}

/** 角速度 [rad/Myr] × 半径 → 線速度 [cm/yr] */
export function plateSpeedCmPerYear(p: Plate, x: number, y: number, z: number): number {
  const [vx, vy, vz] = plateVelocity(p, x, y, z);
  return Math.hypot(vx, vy, vz) * EARTH_RADIUS_KM * 0.1;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

/** 飛び地（非連結成分）を最大成分以外すべて隣接プレートへ吸収する */
export function cleanupFragments(grid: SphereGrid, plateId: Int16Array, plateCount: number): void {
  const N = grid.N;
  const comp = new Int32Array(N).fill(-1);
  const compSize: number[] = [];
  const compPlate: number[] = [];
  const nb = new Int32Array(8);
  const stack = new Int32Array(N);
  for (let s = 0; s < N; s++) {
    if (comp[s] !== -1) continue;
    const c = compSize.length;
    const p = plateId[s];
    let top = 0;
    stack[top++] = s;
    comp[s] = c;
    let size = 0;
    while (top > 0) {
      const i = stack[--top];
      size++;
      const k = grid.neighbors4(i, nb);
      for (let n = 0; n < k; n++) {
        const j = nb[n];
        if (comp[j] === -1 && plateId[j] === p) {
          comp[j] = c;
          stack[top++] = j;
        }
      }
    }
    compSize.push(size);
    compPlate.push(p);
  }
  const best = new Int32Array(plateCount).fill(-1);
  for (let c = 0; c < compSize.length; c++) {
    const p = compPlate[c];
    if (best[p] === -1 || compSize[c] > compSize[best[p]]) best[p] = c;
  }
  const orphan = new Uint8Array(N);
  let remaining = 0;
  for (let i = 0; i < N; i++) {
    if (best[plateId[i]] !== comp[i]) {
      orphan[i] = 1;
      remaining++;
    }
  }
  // 周囲の確定セルから多数決で埋める
  const counts = new Int32Array(plateCount);
  let guard = 0;
  while (remaining > 0 && guard++ < 500) {
    const updates: [number, number][] = [];
    for (let i = 0; i < N; i++) {
      if (!orphan[i]) continue;
      counts.fill(0);
      const k = grid.neighbors8(i, nb);
      let bestP = -1;
      let bestC = 0;
      for (let n = 0; n < k; n++) {
        const j = nb[n];
        if (orphan[j]) continue;
        const p = plateId[j];
        if (++counts[p] > bestC) {
          bestC = counts[p];
          bestP = p;
        }
      }
      if (bestP >= 0) updates.push([i, bestP]);
    }
    for (const [i, p] of updates) {
      plateId[i] = p;
      orphan[i] = 0;
      remaining--;
    }
    if (updates.length === 0) break;
  }
}

export function computePlateAreas(grid: SphereGrid, plates: Plate[], plateId: Int16Array): void {
  for (const p of plates) p.area = 0;
  for (let i = 0; i < grid.N; i++) plates[plateId[i]].area += grid.area[i];
}

export interface PlateGenResult {
  plates: Plate[];
  plateId: Int16Array;
}

export function generatePlates(
  grid: SphereGrid,
  rng: Rng,
  warp: Noise3D,
  majorCount: number,
): PlateGenResult {
  const major = Math.max(5, Math.min(14, Math.round(majorCount)));
  const minor = rng.int(2, 3);
  const total = major + minor;
  const sx = new Float64Array(total);
  const sy = new Float64Array(total);
  const sz = new Float64Array(total);
  /** 乗法重み付きボロノイ: 小プレートは距離を拡大して小さな領域にする */
  const weight = new Float64Array(total);

  const minSep = 1.6 / Math.sqrt(major);
  for (let k = 0; k < total; k++) {
    let v = rng.unitVector();
    for (let attempt = 0; attempt < 60; attempt++) {
      let ok = true;
      for (let m = 0; m < k; m++) {
        const d = Math.acos(Math.max(-1, Math.min(1, v[0] * sx[m] + v[1] * sy[m] + v[2] * sz[m])));
        if (d < (k < major ? minSep : minSep * 0.45)) {
          ok = false;
          break;
        }
      }
      if (ok) break;
      v = rng.unitVector();
    }
    sx[k] = v[0];
    sy[k] = v[1];
    sz[k] = v[2];
    weight[k] = k < major ? rng.range(0.85, 1.15) : rng.range(2.3, 3.0);
  }

  const plateId = new Int16Array(grid.N);
  const assign = (px: number, py: number, pz: number): number => {
    let best = 0;
    let bestD = Infinity;
    for (let k = 0; k < total; k++) {
      const dot = px * sx[k] + py * sy[k] + pz * sz[k];
      const d = Math.acos(Math.max(-1, Math.min(1, dot))) * weight[k];
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    }
    return best;
  };

  // ロイド緩和（2回, 面積加重重心）
  for (let iter = 0; iter < 2; iter++) {
    const cx = new Float64Array(total);
    const cy = new Float64Array(total);
    const cz = new Float64Array(total);
    for (let i = 0; i < grid.N; i++) {
      const k = assign(grid.vx[i], grid.vy[i], grid.vz[i]);
      const a = grid.area[i];
      cx[k] += grid.vx[i] * a;
      cy[k] += grid.vy[i] * a;
      cz[k] += grid.vz[i] * a;
    }
    for (let k = 0; k < total; k++) {
      const l = Math.hypot(cx[k], cy[k], cz[k]);
      if (l > 1e-9) {
        sx[k] = cx[k] / l;
        sy[k] = cy[k] / l;
        sz[k] = cz[k] / l;
      }
    }
  }

  // ドメインワープ付き最終割当（直線的な大円境界を蛇行させる）
  for (let i = 0; i < grid.N; i++) {
    const x = grid.vx[i], y = grid.vy[i], z = grid.vz[i];
    const f = 1.7;
    const wx = warp.fbm(x * f + 11.3, y * f, z * f, 4);
    const wy = warp.fbm(x * f, y * f + 27.1, z * f, 4);
    const wz = warp.fbm(x * f, y * f, z * f + 43.7, 4);
    const a = 0.32;
    const px = x + a * wx, py = y + a * wy, pz = z + a * wz;
    const l = Math.hypot(px, py, pz);
    plateId[i] = assign(px / l, py / l, pz / l);
  }
  cleanupFragments(grid, plateId, total);

  const plates: Plate[] = [];
  for (let k = 0; k < total; k++) {
    const isMinor = k >= major;
    const omegaDeg = isMinor ? rng.range(0.35, 0.8) : rng.range(0.12, 0.55);
    plates.push({
      id: k,
      isOceanic: true,
      isMinor,
      eulerPole: rng.unitVector(),
      angularVelocity: omegaDeg * DEG,
      density: 3.0,
      seed: [sx[k], sy[k], sz[k]],
      area: 0,
      color: hslToRgb((k * 137.508) % 360, 0.55, 0.55),
    });
  }
  computePlateAreas(grid, plates, plateId);

  // 大陸地殻プレートの選定（面積で約 4 割 → 大陸核ノイズで実効 ~3 割の大陸地殻）
  const order = rng.shuffle(plates.filter((p) => !p.isMinor).map((p) => p.id));
  let contArea = 0;
  let contCount = 0;
  for (const id of order) {
    const p = plates[id];
    if (contArea >= 0.36 && contCount >= 2) break;
    if (contArea + p.area > 0.5 && contCount >= 2) continue;
    p.isOceanic = false;
    contArea += p.area;
    contCount++;
  }
  for (const p of plates) {
    p.density = p.isOceanic ? rng.range(3.0, 3.3) : rng.range(2.6, 2.85);
  }
  return { plates, plateId };
}

/** プレート境界の検出・分類と、同一プレート内最寄り境界までの距離場 */
export function computeBoundaries(
  grid: SphereGrid,
  plates: Plate[],
  plateId: Int16Array,
): BoundaryField {
  const N = grid.N;
  const type = new Uint8Array(N);
  const convergence = new Float32Array(N);
  const otherPlate = new Int16Array(N).fill(-1);
  const otherCell = new Int32Array(N).fill(-1);
  const nearest = new Int32Array(N).fill(-1);
  const distanceKm = new Float32Array(N).fill(Infinity);

  let maxW = 1e-9;
  for (const p of plates) maxW = Math.max(maxW, p.angularVelocity);
  const maxRel = 2 * maxW;

  const nb = new Int32Array(8);
  const rawConv = new Float32Array(N);
  const rawShear = new Float32Array(N);
  const isBoundary = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const pid = plateId[i];
    const k = grid.neighbors4(i, nb);
    // 三重点では隣接する他プレートが複数ある: プレートごとに集計し、収束・発散が最も強い相手を採る
    // （速度と相手側の地殻が同じプレートの対から来るように）
    const per = new Map<number, { conv: number; shear: number; cnt: number; cell: number }>();
    const px = grid.vx[i], py = grid.vy[i], pz = grid.vz[i];
    for (let n = 0; n < k; n++) {
      const j = nb[n];
      const oid = plateId[j];
      if (oid === pid) continue;
      // 境界法線（自セル → 相手セル方向の接ベクトル）
      let dx = grid.vx[j] - px, dy = grid.vy[j] - py, dz = grid.vz[j] - pz;
      const dp = dx * px + dy * py + dz * pz;
      dx -= dp * px; dy -= dp * py; dz -= dp * pz;
      const dl = Math.hypot(dx, dy, dz) || 1;
      dx /= dl; dy /= dl; dz /= dl;
      const vs = plateVelocity(plates[pid], px, py, pz);
      const vo = plateVelocity(plates[oid], px, py, pz);
      const rx = vo[0] - vs[0], ry = vo[1] - vs[1], rz = vo[2] - vs[2];
      const normal = rx * dx + ry * dy + rz * dz;
      const e = per.get(oid) ?? { conv: 0, shear: 0, cnt: 0, cell: j };
      e.conv += -normal; // 相手がこちらへ向かう → 正（収束）
      e.shear += Math.hypot(rx - normal * dx, ry - normal * dy, rz - normal * dz);
      e.cnt++;
      per.set(oid, e);
    }
    let bestP = -1;
    let bestMag = -1;
    for (const [oid, e] of per) {
      const mag = Math.abs(e.conv / e.cnt);
      if (mag > bestMag) {
        bestMag = mag;
        bestP = oid;
      }
    }
    if (bestP >= 0) {
      const e = per.get(bestP)!;
      isBoundary[i] = 1;
      rawConv[i] = e.conv / e.cnt;
      rawShear[i] = e.shear / e.cnt;
      otherCell[i] = e.cell;
      otherPlate[i] = bestP;
    }
  }

  // 境界沿いに平滑化（同じ相手プレートとの境界セルの近傍平均）してから分類
  const smConv = new Float32Array(N);
  const smShear = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    if (!isBoundary[i]) continue;
    let c = rawConv[i], s = rawShear[i], w = 1;
    const k = grid.neighbors8(i, nb);
    for (let n = 0; n < k; n++) {
      const j = nb[n];
      if (isBoundary[j] && plateId[j] === plateId[i] && otherPlate[j] === otherPlate[i]) {
        c += rawConv[j];
        s += rawShear[j];
        w++;
      }
    }
    smConv[i] = c / w;
    smShear[i] = s / w;
  }
  // 境界の両側で同じ判定にする: 互いを相手に選んだセルの組（同じ境界辺）は、両側の平滑値の平均で分類する
  for (let i = 0; i < N; i++) {
    if (!isBoundary[i]) continue;
    const oc = otherCell[i];
    let c = smConv[i], s = smShear[i];
    if (oc >= 0 && otherCell[oc] === i) {
      c = (smConv[i] + smConv[oc]) / 2;
      s = (smShear[i] + smShear[oc]) / 2;
    }
    const mag = Math.hypot(c, s) || 1e-12;
    let t: BoundaryType;
    if (c > 0.38 * mag) t = BoundaryType.Convergent;
    else if (c < -0.38 * mag) t = BoundaryType.Divergent;
    else t = BoundaryType.Transform;
    type[i] = t;
    convergence[i] = Math.max(-1, Math.min(1, c / maxRel));
  }

  // 同一プレート内でのマルチソース距離伝播（ラベル修正法）
  const queue: number[] = [];
  for (let i = 0; i < N; i++) {
    if (isBoundary[i]) {
      nearest[i] = i;
      distanceKm[i] = 0;
      queue.push(i);
    }
  }
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head];
    const src = nearest[i];
    const k = grid.neighbors8(i, nb);
    for (let n = 0; n < k; n++) {
      const j = nb[n];
      if (plateId[j] !== plateId[i]) continue;
      const d = grid.distanceKm(j, src);
      if (d + 1e-3 < distanceKm[j]) {
        distanceKm[j] = d;
        nearest[j] = src;
        queue.push(j);
      }
    }
  }
  for (let i = 0; i < N; i++) if (!isFinite(distanceKm[i])) distanceKm[i] = 1e5;

  // プレート対ごとのレコード
  const pairKey = new Map<number, number>();
  const pairs: BoundaryPair[] = [];
  const pairIndex = new Int16Array(N).fill(-1);
  for (let i = 0; i < N; i++) {
    if (!isBoundary[i]) continue;
    const a = Math.min(plateId[i], otherPlate[i]), b = Math.max(plateId[i], otherPlate[i]);
    const key = a * 4096 + b;
    let k = pairKey.get(key);
    if (k === undefined) {
      k = pairs.length;
      pairKey.set(key, k);
      pairs.push({ a, b, cells: 0, convergentCells: 0, subducting: -1, collision: false });
    }
    pairIndex[i] = k;
    pairs[k].cells++;
    if (type[i] === BoundaryType.Convergent) pairs[k].convergentCells++;
  }
  return {
    type, convergence, otherPlate, otherCell, nearest, distanceKm,
    role: new Int8Array(N), signedKm: new Float32Array(N), pairs, pairIndex,
  };
}

export function rotationMatrix(axis: Vec3, angle: number): Float64Array {
  const [x, y, z] = axis;
  const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
  return new Float64Array([
    t * x * x + c, t * x * y - s * z, t * x * z + s * y,
    t * x * y + s * z, t * y * y + c, t * y * z - s * x,
    t * x * z - s * y, t * y * z + s * x, t * z * z + c,
  ]);
}

export interface AdvectResult {
  plateId: Int16Array;
  fields: Float32Array[];
  /** 大陸同士の衝突で生じたセル（造山ブースト用） */
  collision: Float32Array;
  /** 新生海洋地殻セル（空隙） */
  newCrust: Uint8Array;
}

/**
 * 剛体回転による移流（逆写像）。fields[crustIndex] は大陸地殻率（衝突時の優先判定に使用）。
 */
export function advectPlates(
  grid: SphereGrid,
  plates: Plate[],
  plateId: Int16Array,
  fields: Float32Array[],
  crustIndex: number,
  dtMyr: number,
): AdvectResult {
  const N = grid.N;
  const P = plates.length;
  const inv: Float64Array[] = plates.map((p) => rotationMatrix(p.eulerPole, -p.angularVelocity * dtMyr));
  const newId = new Int16Array(N).fill(-1);
  const newFields = fields.map(() => new Float32Array(N));
  const collision = new Float32Array(N);
  const newCrust = new Uint8Array(N);
  const crust = fields[crustIndex];

  for (let i = 0; i < N; i++) {
    const x = grid.vx[i], y = grid.vy[i], z = grid.vz[i];
    let chosen = -1;
    let chosenSrc = -1;
    let chosenCrust = -1;
    let contHits = 0;
    let hits = 0;
    for (let p = 0; p < P; p++) {
      const m = inv[p];
      const sx = m[0] * x + m[1] * y + m[2] * z;
      const sy = m[3] * x + m[4] * y + m[5] * z;
      const sz = m[6] * x + m[7] * y + m[8] * z;
      const s = grid.vecToIndex(sx, sy, sz);
      if (plateId[s] !== p) continue;
      hits++;
      const c = crust[s];
      if (c > 0.5) contHits++;
      // 浮力の大きい（大陸的な）地殻が上に残り、重い側が沈み込む
      const score = c - plates[p].density * 0.01;
      if (score > chosenCrust) {
        chosenCrust = score;
        chosen = p;
        chosenSrc = s;
      }
    }
    if (chosen >= 0) {
      newId[i] = chosen;
      for (let f = 0; f < fields.length; f++) newFields[f][i] = fields[f][chosenSrc];
      if (hits > 1 && contHits > 1) collision[i] = 1;
      else if (hits > 1) collision[i] = 0.4;
    } else {
      newCrust[i] = 1;
    }
  }

  // 空隙（拡大軸）を隣接プレートで埋める（新生海洋地殻）
  const nb = new Int32Array(8);
  let remaining = 0;
  for (let i = 0; i < N; i++) if (newId[i] < 0) remaining++;
  let guard = 0;
  while (remaining > 0 && guard++ < 1000) {
    const updates: [number, number][] = [];
    for (let i = 0; i < N; i++) {
      if (newId[i] >= 0) continue;
      const k = grid.neighbors8(i, nb);
      for (let n = 0; n < k; n++) {
        const j = nb[n];
        if (newId[j] >= 0) {
          updates.push([i, newId[j]]);
          break;
        }
      }
    }
    if (updates.length === 0) break;
    for (const [i, p] of updates) {
      newId[i] = p;
      remaining--;
    }
  }
  for (let i = 0; i < N; i++) if (newId[i] < 0) newId[i] = 0;

  cleanupFragments(grid, newId, P);
  return { plateId: newId, fields: newFields, collision, newCrust };
}

/** 収束境界での役割 */
export const ConvergentRole = {
  None: 0,
  /** 上盤（沈み込まれる側）: 火山弧・陸弧山脈・弧状列島ができる */
  Overriding: 1,
  /** 沈み込む側: 海溝 */
  Subducting: -1,
  /** 大陸どうしの衝突: 褶曲山脈（火山弧はできない） */
  Collision: 2,
} as const;

/** 大陸地殻とみなす地殻率 */
export const CONTINENTAL_CRUST = 0.45;

/**
 * プレート対ごとに沈み込む側を 1 つに決め、境界の両側で共有する。各セルに役割と
 * 「最寄り境界からの符号付き距離」（上盤側 +、沈み込む側 −）を与える。地形・鉱床・マナはすべてこれを使う。
 *  - 対の沈み込む側: 収束境界沿いの大陸地殻の割合が小さい側（差が 0.1 未満なら密度の大きい＝古く冷たい側）
 *  - 大陸衝突: 境界辺の両側がともに大陸地殻（その辺ではどちらも沈み込まない）
 */
export function assignSubductionRoles(b: BoundaryField, plates: Plate[], plateId: Int16Array, crust: Float32Array): void {
  const N = plateId.length;
  const contSum = b.pairs.map(() => [0, 0]);
  const cnt = b.pairs.map(() => [0, 0]);
  for (let i = 0; i < N; i++) {
    const k = b.pairIndex[i];
    if (k < 0 || b.type[i] !== BoundaryType.Convergent) continue;
    const side = plateId[i] === b.pairs[k].a ? 0 : 1;
    contSum[k][side] += crust[i] > CONTINENTAL_CRUST ? 1 : 0;
    cnt[k][side]++;
  }
  for (let k = 0; k < b.pairs.length; k++) {
    const P = b.pairs[k];
    const fa = cnt[k][0] ? contSum[k][0] / cnt[k][0] : 0;
    const fb = cnt[k][1] ? contSum[k][1] / cnt[k][1] : 0;
    P.collision = fa > 0.5 && fb > 0.5;
    if (Math.abs(fa - fb) >= 0.1) P.subducting = fa < fb ? P.a : P.b;
    else P.subducting = plates[P.a].density >= plates[P.b].density ? P.a : P.b;
  }
  b.role.fill(0);
  for (let i = 0; i < N; i++) {
    if (b.type[i] !== BoundaryType.Convergent) continue;
    const oc = b.otherCell[i];
    const k = b.pairIndex[i];
    if (oc < 0 || k < 0) continue;
    if (crust[i] > CONTINENTAL_CRUST && crust[oc] > CONTINENTAL_CRUST) b.role[i] = ConvergentRole.Collision;
    else b.role[i] = plateId[i] === b.pairs[k].subducting ? ConvergentRole.Subducting : ConvergentRole.Overriding;
  }
  for (let i = 0; i < N; i++) {
    const src = b.nearest[i];
    const r = src >= 0 ? b.role[src] : 0;
    b.signedKm[i] = r === ConvergentRole.Overriding ? b.distanceKm[i] : r === ConvergentRole.Subducting ? -b.distanceKm[i] : 0;
  }
}

// ------------------------------------------------------------------ 地形モデル 3（超大陸の分裂）用のプレート生成
/**
 * 地形モデル 3 のプレート生成。版 1・2 の generatePlates とは別の経路（版 1・2 の大陸図を変えない）。
 *  - 大陸プレート（超大陸を割るプレート）の母点を、超大陸の中心 center のまわりに方位をずらして置く。
 *    ボロノイ境界は中心付近から放射状に超大陸を横切り、将来のリフトになる
 *  - 海洋プレートの母点は超大陸から離れた所に置く（超大陸の縁の外側に境界ができる）
 *  - オイラー極と角速度はここでは決めない（supercontinent.ts が、超大陸の中心から外向きに離れる向きを基本に決める）
 * 返すプレートの eulerPole・angularVelocity は仮の値。isOceanic は「大陸プレートの母点か」で仮に決める
 */
export function generatePlatesV3(
  grid: SphereGrid,
  rng: Rng,
  warp: Noise3D,
  majorCount: number,
  center: Vec3,
  continentalCount: number,
): PlateGenResult & { continental: number } {
  const major = Math.max(5, Math.min(14, Math.round(majorCount)));
  const minor = rng.int(2, 3);
  const total = major + minor;
  const nCont = Math.max(2, Math.min(major - 2, continentalCount));
  const sx = new Float64Array(total), sy = new Float64Array(total), sz = new Float64Array(total);
  const weight = new Float64Array(total);
  // 中心の接平面の基底
  const [cx, cy, cz] = center;
  let ex = -cy, ey = cx, ez = 0;
  if (Math.hypot(ex, ey, ez) < 1e-6) { ex = 1; ey = 0; ez = 0; }
  let l = Math.hypot(ex, ey, ez);
  ex /= l; ey /= l; ez /= l;
  const fx = cy * ez - cz * ey, fy = cz * ex - cx * ez, fz = cx * ey - cy * ex;
  const base = rng.range(0, Math.PI * 2);
  for (let k = 0; k < nCont; k++) {
    const az = base + (Math.PI * 2 * k) / nCont + rng.range(-0.35, 0.35);
    const a = rng.range(0.5, 0.9);
    const dx = Math.cos(az) * ex + Math.sin(az) * fx;
    const dy = Math.cos(az) * ey + Math.sin(az) * fy;
    const dz = Math.cos(az) * ez + Math.sin(az) * fz;
    sx[k] = Math.cos(a) * cx + Math.sin(a) * dx;
    sy[k] = Math.cos(a) * cy + Math.sin(a) * dy;
    sz[k] = Math.cos(a) * cz + Math.sin(a) * dz;
    weight[k] = rng.range(0.9, 1.1);
  }
  const minSep = 1.6 / Math.sqrt(major);
  for (let k = nCont; k < total; k++) {
    const isMinor = k >= major;
    let v = rng.unitVector();
    for (let attempt = 0; attempt < 80; attempt++) {
      // 海洋プレートの母点は超大陸の中心から 1.5 rad 以上（小プレートは 1.1 rad 以上）離す
      let ok = Math.acos(Math.max(-1, Math.min(1, v[0] * cx + v[1] * cy + v[2] * cz))) >= (isMinor ? 1.1 : 1.5);
      for (let m = 0; ok && m < k; m++) {
        const d = Math.acos(Math.max(-1, Math.min(1, v[0] * sx[m] + v[1] * sy[m] + v[2] * sz[m])));
        if (d < (isMinor ? minSep * 0.45 : minSep)) ok = false;
      }
      if (ok) break;
      v = rng.unitVector();
    }
    sx[k] = v[0]; sy[k] = v[1]; sz[k] = v[2];
    weight[k] = isMinor ? rng.range(2.3, 3.0) : rng.range(0.85, 1.15);
  }
  const plateId = new Int16Array(grid.N);
  for (let i = 0; i < grid.N; i++) {
    const x = grid.vx[i], y = grid.vy[i], z = grid.vz[i];
    const f = 1.7;
    const px = x + 0.3 * warp.fbm(x * f + 11.3, y * f, z * f, 4);
    const py = y + 0.3 * warp.fbm(x * f, y * f + 27.1, z * f, 4);
    const pz = z + 0.3 * warp.fbm(x * f, y * f, z * f + 43.7, 4);
    l = Math.hypot(px, py, pz);
    let best = 0, bestD = Infinity;
    for (let k = 0; k < total; k++) {
      const d = Math.acos(Math.max(-1, Math.min(1, (px * sx[k] + py * sy[k] + pz * sz[k]) / l))) * weight[k];
      if (d < bestD) { bestD = d; best = k; }
    }
    plateId[i] = best;
  }
  cleanupFragments(grid, plateId, total);
  const plates: Plate[] = [];
  for (let k = 0; k < total; k++) {
    plates.push({
      id: k,
      isOceanic: k >= nCont,
      isMinor: k >= major,
      eulerPole: [0, 0, 1],
      angularVelocity: 0,
      density: k >= nCont ? rng.range(3.0, 3.3) : rng.range(2.6, 2.85),
      seed: [sx[k], sy[k], sz[k]],
      area: 0,
      color: hslToRgb((k * 137.508) % 360, 0.55, 0.55),
    });
  }
  computePlateAreas(grid, plates, plateId);
  return { plates, plateId, continental: nCont };
}
