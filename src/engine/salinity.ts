// 次の作業 51 周目（docs/fix-report.md 次の作業 51 周目）: 灌漑地の塩分（塩害・土地の疲れ）。歴史の計算（history.ts）が使う式と係数だけを置く。
// 記録も乱数も読まない。係数はすべて仮置き（向きだけを、乾燥地の灌漑で塩がたまる地球の例に合わせた。値は文献と照合していない）。塩の交易（salt.ts）とは別の量。
//
// 状態: 州 i の塩分 S_i（0..1）= 川の水だけで耕す畑の、根の届く土の塩分。1 で収量への効きが上限になる
// 1. 塩が効く畑（世界だけで決まる）: 川の水で灌漑できるマス（ecology.irrigable）のうち、耕作が牧畜より多くを養い、雨だけでは水が足りないマス
//   川の水への頼り方 rely = 1 − 雨だけの水の係数 ÷ 今の水の係数（ecology.ts farmClimateFactors。雨で足りるマスは 0）
//   水の上限（ecology.waterCeiling）は、灌漑できる川も湖もないマスにだけ掛かる。灌漑できるマスには掛からないので、同じマスで二重に引くことはない
// 2. たまる速さ [1/年] = rise × 乾き × 耕す割合        雨の多い州（乾き 0）ではたまらない
//   乾き = smoothstep(dry[0], dry[1], 乾燥度)          乾燥度は干ばつ・灌漑王国の条件と同じ値（aridityWeight）。灌漑王国の境目 0.5 で、ちょうど半分
//   耕す割合 = min(1, 人口 ÷ (収容力 × 前近代に養える割合 PREMODERN_SHARE))   農耕が始まっていなければ 0。残りは休ませている土地とみなす
// 3. 抜ける速さ [1/年] = (fallow × 休ませる割合 + flood × 氾濫 + rain × (1 − 乾き)) × (1 − その年の干ばつの強さ)
//   氾濫 = 川の太さの代用（灌漑できる最小の流量で 0、氾濫原ができる流量で 1）。氾濫そのものの記録・計算はないので、流量で代える
// 4. 1 ターン: たまる速さ a と抜ける速さ b が続くときの釣り合い a ÷ (a + b) へ、1 − exp(−(a + b) × 年数) の割合だけ近づく。必ず 0..1 に収まる
// 5. 効き: マスの農耕の収容力だけを (1 − lossMax × S × rely) 倍にする。牧畜・漁労は減らさない。農耕が牧畜を下回れば、そのマスは牧畜の分で止まる
// 人口の目標はこの分だけ下がる → 人が減る → 耕す割合が減り、休ませる土地が増える → 塩が抜ける、という向きで釣り合う
import type { World } from '../types/world';
import { FLOODPLAIN_RATIO, IRRIGATION_RATIO, PREMODERN_SHARE, farmClimateFactors } from './ecology';
import type { Province } from './provinces';
import { getGrid, smoothstep } from './sphere';

export const SL = {
  rise: 1 / 300,
  fallow: 1 / 150,
  flood: 1 / 200,
  rain: 1 / 50,
  dry: [0.2, 0.8],
  lossMax: 0.5,
} as const;

/** 塩が効く畑のマス。養える数は収容力の単位 [人] */
export interface SaltCell { cell: number; farm: number; herd: number; rely: number }
export interface SaltField {
  cells: SaltCell[];
  /** 乾き 0..1 */
  dry: number;
  /** 氾濫（川の太さ）0..1。川の水に頼る農耕の分で重みをつけた平均 */
  flood: number;
  /** 州の収容力（塩分なし）[人] */
  capacity: number;
  /** 塩分 1 のときに減る収容力 [人] */
  lossTop: number;
}

export const drynessOf = (arid: number): number => smoothstep(SL.dry[0], SL.dry[1], arid);

/** マスの集まりの、塩分 S で減る収容力 [人] */
export function saltLoss(cells: readonly SaltCell[], S: number): number {
  let v = 0;
  if (S > 0) for (const c of cells) v += c.farm - Math.max(c.herd, c.farm * (1 - SL.lossMax * S * c.rely));
  return v;
}

/** 州ごとの塩が効く畑。乾いていない州・川の水に頼る畑のない州は null */
export function saltFields(world: World, P: readonly Pick<Province, 'cells' | 'capacity'>[], arid: ArrayLike<number>): (SaltField | null)[] {
  const g = getGrid(), { ecology: E, climate: C, hydrology: H, elevation, ice } = world;
  return P.map((p, i) => {
    const dry = drynessOf(arid[i]);
    if (!(dry > 0) || !(p.capacity > 0)) return null;
    const cells: SaltCell[] = [];
    let flood = 0, weight = 0;
    for (const c of p.cells) {
      if (E.irrigable[c] !== 1 || !(E.agriculture[c] > E.pastoral[c])) continue;
      const o = { t: C.temperature[c], amp: C.amplitude[c], p: C.precipitation[c], elevation: elevation[c], iced: ice[c] > 50 };
      const wet = farmClimateFactors({ ...o, irrigable: true }).water, rely = 1 - farmClimateFactors({ ...o, irrigable: false }).water / wet;
      if (!(rely > 0)) continue;
      const a = g.area[c] * 510e6, w = E.agriculture[c] * a * rely;
      cells.push({ cell: c, farm: E.agriculture[c] * a, herd: E.pastoral[c] * a, rely });
      flood += w * smoothstep(IRRIGATION_RATIO, FLOODPLAIN_RATIO, H.flux[c] / H.riverThreshold); weight += w;
    }
    return cells.length ? { cells, dry, flood: flood / weight, capacity: p.capacity, lossTop: saltLoss(cells, 1) } : null;
  });
}

/** 耕す割合 0..1 */
export const tilledShare = (people: number, capacity: number, farming: boolean): number => (farming && capacity > 0 ? Math.min(1, Math.max(0, people) / (capacity * PREMODERN_SHARE)) : 0);

export interface SaltRates { /** たまる速さ・抜ける速さの 3 つの内訳 [1/年] */ rise: number; fallow: number; flood: number; rain: number }
export function saltRates(f: Pick<SaltField, 'dry' | 'flood'>, tilled: number, drought: number): SaltRates {
  const wash = 1 - Math.min(1, Math.max(0, drought));
  return { rise: SL.rise * f.dry * tilled, fallow: SL.fallow * (1 - tilled) * wash, flood: SL.flood * f.flood * wash, rain: SL.rain * (1 - f.dry) * wash };
}
/** この速さが続くときの釣り合いの塩分 */
export const saltBalance = (r: SaltRates): number => { const k = r.rise + r.fallow + r.flood + r.rain; return k > 0 ? r.rise / k : 0; };
/** years 年後の塩分 */
export function saltStep(S: number, r: SaltRates, years: number): number {
  const k = r.rise + r.fallow + r.flood + r.rain;
  return k > 0 ? saltBalance(r) + (S - saltBalance(r)) * Math.exp(-k * years) : S;
}
