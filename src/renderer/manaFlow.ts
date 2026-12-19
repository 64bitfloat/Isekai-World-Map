// マナ流動の表示（次の作業 14 周目。表示専用: 世界・歴史の計算には触れない）
//
// マナタブの「発生源 → 大気で運ばれる → 薄れて消える」の流れを、計算済みの場をそのまま読んで粒子と矢印で描く。
// 新しい物理量（マナの速度場など）は計算しない。読み方は mana.ts computeMana の大気の段の式をそのまま写す:
//   - 湧く所: 地表放出 emission × セルの面積（computeMana が大気に入れる量 emission[i] × area[i] そのもの）に比例した確率で粒子が出る
//   - 流れる向き・速さ: 卓越風 climate.windU / windV。computeMana の大気の輸送は 1 単位時間あたり
//     東西 MANA.windTransport × |u| / cosLat セル・南北 MANA.windTransport × |v| セル（風上差分）なので、粒子もこの速さで動かす
//     （粒子の位置では隣のセルの風を双線形に補間する。海流タブの粒子と同じ読み方）
//   - 薄れる速さ: 大気中マナの除去率 λ = MANA.airDecay（散逸）＋ 洗い落とし wash ＋ 生物の吸収 bio。
//     wash・bio は保存されていないが、computeMana では deposition = wash × ambient、uptake = bio × ambient なので
//     λ = airDecay + (deposition + uptake) / ambient で既存の値から読める（倍率 manaOutput は分子・分母で消える）
//   - 濃淡: 大気中マナ濃度 ambient の分位（静止画の矢印の太さ・大きさ・明るさの段）
// 表示していないもの（切り分け）: 地殻内の拡散（underground の勾配 × 伝導率で読めるが、地下の流れは地表の矢印と混ざるので描かない）、
// 沈着の後の川による運搬（transported・outFrac。川の線で既に見えている）、土壌・結晶化（soil・crystal は沈着の行き先で大気の粒子とは別）。
// Math.random は粒子の出現位置（どの発生源のセルか・セルの中の位置）だけに使う。
import { MANA, type ManaField } from '../engine/mana';
import { getGrid } from '../engine/sphere';
import type { World } from '../types/world';

/** 表示の係数（仮置き） */
export const MANA_FLOW = {
  /** 粒子数の上限 */
  count: 1800,
  /** 1 コマで進める計算上の時間（computeMana の単位時間の何倍か）。風速 1 で 1 コマ 0.1 セル */
  dt: 0.01,
  /** 重み（出たときの 1 から exp(−λ × 経過時間) で減る）がこれを下回ったら消す */
  minWeight: 0.06,
  /** 粒子の寿命の上限 [コマ] */
  maxAge: 320,
  /** 描画の間隔 [ms]（30 fps） */
  frameMs: 33,
  /** 静止画の矢印を描く大気中マナ濃度の分位（この順に段 1・2・3） */
  levels: [0.6, 0.85, 0.96] as const,
  /** 湧く所の印を付ける地表放出の分位（陸海すべてのセル） */
  sourceQuantile: 0.985,
};

/** 大気中マナの除去率 λ（1 / 単位時間）= 散逸 + 洗い落とし + 生物の吸収。ambient が 0 のセルは散逸だけ */
export function airLossRate(mana: Pick<ManaField, 'ambient' | 'deposition' | 'uptake'>, i: number): number {
  const a = mana.ambient[i];
  if (!(a > 0)) return MANA.airDecay;
  return MANA.airDecay + (mana.deposition[i] + mana.uptake[i]) / a;
}

/** computeMana の大気の輸送の cosLat（下限 0.02） */
function cosLatRow(y: number): number {
  const g = getGrid();
  const yy = Math.max(0, Math.min(g.H - 1, Math.floor(y)));
  return Math.max(0.02, Math.cos(g.rowLat[yy]));
}

/**
 * 大気中マナの輸送の速さ [セル / 単位時間]（格子の列 x は東向き、行 y は南向き）。
 * セルの中心では computeMana の rx・ry（MANA.windTransport × |u| / cosLat、MANA.windTransport × |v|）と同じ大きさで、向きは風の向き
 */
export function airVelocityCell(world: World, i: number): [number, number] {
  const g = getGrid();
  const y = Math.floor(i / g.W);
  const c = world.climate;
  return [(MANA.windTransport * c.windU[i]) / cosLatRow(y), -MANA.windTransport * c.windV[i]];
}

/** 粒子の位置（格子の連続座標。セルの中心は +0.5）の輸送の速さ: 風を双線形に補間して airVelocityCell と同じ換算をする */
export function airVelocityAt(world: World, x: number, y: number): [number, number] {
  const g = getGrid();
  const c = world.climate;
  const x0 = Math.floor(x - 0.5), y0 = Math.max(0, Math.min(g.H - 2, Math.floor(y - 0.5)));
  const fx = x - 0.5 - x0, fy = Math.max(0, Math.min(1, y - 0.5 - y0));
  let u = 0, v = 0;
  const corners = [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]] as const;
  for (const [dx, dy, wgt] of corners) {
    const i = (y0 + dy) * g.W + ((((x0 + dx) % g.W) + g.W) % g.W);
    u += c.windU[i] * wgt;
    v += c.windV[i] * wgt;
  }
  return [(MANA.windTransport * u) / cosLatRow(y), -MANA.windTransport * v];
}

/** 粒子の位置の除去率（セルの値。補間しない） */
export function airLossAt(world: World, x: number, y: number): number {
  const g = getGrid();
  const gy = Math.max(0, Math.min(g.H - 1, Math.floor(y)));
  const gx = ((Math.floor(x) % g.W) + g.W) % g.W;
  return airLossRate(world.mana, gy * g.W + gx);
}

/** 世界ごとの読み取りの準備（表示専用。キャッシュ） */
export interface ManaFlowField {
  /** 出現の累積分布（emission × 面積の累積） */
  cdf: Float64Array;
  total: number;
  /** 大気中マナ濃度の段の境目（MANA_FLOW.levels の分位） */
  ambientCuts: [number, number, number];
  /** 湧く所の印の境目（地表放出の MANA_FLOW.sourceQuantile 分位） */
  sourceCut: number;
}

function quantile(arr: Float32Array, q: number): number {
  const s = Float32Array.from(arr).sort();
  return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0;
}

const fields = new WeakMap<World, ManaFlowField>();
export function manaFlowField(world: World): ManaFlowField {
  let f = fields.get(world);
  if (f) return f;
  const g = getGrid();
  const m = world.mana;
  const cdf = new Float64Array(g.N);
  let acc = 0;
  for (let i = 0; i < g.N; i++) {
    const y = Math.floor(i / g.W);
    acc += Math.max(0, m.emission[i]) * cosLatRow(y);
    cdf[i] = acc;
  }
  const L = MANA_FLOW.levels;
  f = {
    cdf,
    total: acc,
    ambientCuts: [quantile(m.ambient, L[0]), quantile(m.ambient, L[1]), quantile(m.ambient, L[2])],
    sourceCut: quantile(m.emission, MANA_FLOW.sourceQuantile),
  };
  fields.set(world, f);
  return f;
}

/** 累積分布から r（0..1）に当たるセル（二分探索）。発生源がなければ -1 */
export function spawnCell(f: ManaFlowField, r: number): number {
  if (!(f.total > 0)) return -1;
  const t = r * f.total;
  let lo = 0, hi = f.cdf.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (f.cdf[mid] > t) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** 大気中マナ濃度の段 0..3（0 = 描かない） */
export function ambientLevel(f: ManaFlowField, a: number): 0 | 1 | 2 | 3 {
  if (!(a > 0)) return 0;
  return a >= f.ambientCuts[2] ? 3 : a >= f.ambientCuts[1] ? 2 : a >= f.ambientCuts[0] ? 1 : 0;
}
