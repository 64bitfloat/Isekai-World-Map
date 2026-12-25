// 次の作業 26 周目（docs/fix-report.md 次の作業 26 周目）: 都市化率（推定）の読み取り関数。表示・試験・監査が同じ関数を使う。
// 歴史の計算・乱数・保存には使わない（記録 Snapshot・交易網 h.trade・地図から読むだけ）。係数・上限・時代の基準はすべて仮置き。
//
// 式（州 i・表示年 y）:
//   養える人口 fed_i       = （収容力 − 灌漑地の塩分で減る分）× 農法の水準 farmFracAt(y) × (1 + MAGI_YIELD × 魔導産業の稼働度)   … 歴史の人口の目標と同じ式（干ばつと、大噴火の後の冷え込みの項を除く）
//   余剰の係数 coef_i      = 穀作の割合 grain_i × min(1, fed_i / 人口_i)                               … 農耕が始まっていない州・人口 0 は 0
//   余剰で養える人口 F_i    = 時代の基準 r(y) × coef_i × 人口_i                                         … 穀物の生産のうち農民自身が食べる分を超える割合
//   動員率 m_i            = (1 + 交易の項 + 首都の項) / (1 + TRADE_K + CAPITAL_K)                    … 余剰のうち市場（交易）・徴税（首都）で都市へ回る割合。≤ 1
//   都市人口 U_i           = min(上限 × 人口_i, F_i × m_i)                                            … したがって U_i ≤ F_i（食糧の輸入は数えない）
//   交易の項 = TRADE_K × 交易の通行量（世界最大 = 1）、首都の項 = 首都の州なら CAPITAL_K
//   国の都市化率 = Σ U_i / Σ 人口_i（国の州だけ）
// 23 周目の推奨案の「余剰 = 収容力 × 農法の水準 − 人口」は、人口がその目標を後追いする遅れ（中央値で人口の 2〜7%、年が進むほど縮む）
// しか表さなかったので使わない（fix-report 26 周目 §2）。かわりに「今の人口を養えているか」（fed / 人口）を余剰の係数の上限側に入れる。
import { getGrid, smoothstep } from './sphere';
import { HISTORY_YEARS, MAGI_YIELD, farmFracAt, snapshotAt, tradeAt, type History } from './history';
import { saltLossOf } from './salinityView';

/** 時代の基準（穀物の生産のうち農民自身が食べる分を超える割合）: 0 年 URBAN_SURPLUS_START → 3000 年 START + RISE（仮置き。出典照合なし） */
export const URBAN_SURPLUS_START = 0.1;
export const URBAN_SURPLUS_RISE = 0.15;
/** 交易の項の重み（交易の通行量 1 で +TRADE_K）。仮置き */
export const URBAN_TRADE_K = 1;
/** 首都の項（首都の州なら +CAPITAL_K）。仮置き */
export const URBAN_CAPITAL_K = 1;
/** 州の都市人口の割合の上限（仮置き） */
export const URBAN_SHARE_MAX = 0.25;

/** 時代の基準 r(y)（仮置き） */
export const urbanSurplusRateAt = (year: number) => URBAN_SURPLUS_START + URBAN_SURPLUS_RISE * smoothstep(0, HISTORY_YEARS, year);

export interface ProvinceUrban {
  province: number;
  year: number;
  population: number;
  /** 州の収容力（塩分なし） */
  capacity: number;
  /** 灌漑地の塩分で減る収容力（次の作業 51 周目、版 33） */
  saltLoss: number;
  /** 農法の水準 farmFracAt(年) */
  farmFrac: number;
  /** 魔導産業の稼働度（記録の値） */
  magi: number;
  /** 農耕が始まっているか（History.agricultureYear ≤ 年） */
  farming: boolean;
  /** 収容力のうち穀作の割合（セルごとに農耕 ≥ 遊牧なら農耕の分。収容力 = max(農耕, 遊牧) + 漁労 と同じ分け方） */
  grainShare: number;
  /** 養える人口 = (収容力 − saltLoss) × 農法の水準 × (1 + MAGI_YIELD × 稼働度)。農耕が始まっていなければ 0 */
  fed: number;
  /** 時代の基準 r(年) */
  surplusRate: number;
  /** 余剰の係数 = 穀作の割合 × min(1, 養える人口 / 人口)（農耕なし・人口 0 は 0） */
  surplusCoef: number;
  /** 余剰で養える人口 = 時代の基準 × 余剰の係数 × 人口 */
  surplusPop: number;
  /** 交易の通行量（その年の交易網、世界最大 = 1） */
  traffic: number;
  capital: boolean;
  tradeTerm: number;
  capitalTerm: number;
  /** 動員率 = (1 + 交易の項 + 首都の項) / (1 + TRADE_K + CAPITAL_K) */
  mobilization: number;
  /** 上限で切ったか */
  capped: boolean;
  /** 推定の都市人口 */
  urbanPop: number;
  /** 都市人口のうち、交易の項・首都の項がなければ出なかった分（上限で切ったときは比で配る）。base + trade + capital = urbanPop */
  parts: { base: number; trade: number; capital: number };
}

export interface NationUrban {
  id: number;
  year: number;
  population: number;
  urbanPop: number;
  /** 国の都市化率（推定）= Σ 都市人口 / 国の人口 */
  rate: number;
  /** 余剰で養える人口の和（Σ F_i）。都市人口の和はこれを超えない */
  surplusPop: number;
  /** 都市人口の内訳（余剰だけ・交易の項・首都の項） */
  parts: { base: number; trade: number; capital: number };
  /** 首都州が国の人口に占める割合（首都への集中の指標。都市化率ではない） */
  capitalPopShare: number;
  /** 余剰がない（農耕なし・穀作なし）州に住む人口の割合 */
  noSurplusPopShare: number;
  provinces: ProvinceUrban[];
}

const grainCache = new WeakMap<History, Float64Array>();
/** 州ごとの収容力のうち穀作の割合（地図だけで決まる） */
export function grainShares(h: History): Float64Array {
  let out = grainCache.get(h);
  if (out) return out;
  const g = getGrid();
  const eco = h.world.ecology;
  const P = h.map.provinces;
  out = new Float64Array(P.length);
  for (let i = 0; i < P.length; i++) {
    let grain = 0, cap = 0;
    for (const c of P[i].cells) {
      const a = g.area[c];
      cap += eco.capacity[c] * a;
      if (eco.agriculture[c] > 0 && eco.agriculture[c] >= eco.pastoral[c]) grain += Math.min(eco.agriculture[c], eco.capacity[c]) * a;
    }
    out[i] = cap > 0 ? Math.min(1, grain / cap) : 0;
  }
  grainCache.set(h, out);
  return out;
}

/** 州 i の都市人口の推定（表示年の記録で）。読むだけ */
export function provinceUrban(h: History, i: number, year: number): ProvinceUrban {
  const s = snapshotAt(h, year);
  const y = s.year;
  const tr = tradeAt(h, y);
  const p = h.map.provinces[i];
  const population = s.population[i];
  const farmFrac = farmFracAt(y), saltLoss = saltLossOf(h, i, y);
  const magi = s.magi[i] ?? 0;
  const ay = h.agricultureYear[i];
  const farming = !Number.isNaN(ay) && ay <= y;
  const grainShare = grainShares(h)[i];
  const fed = farming ? Math.max(0, p.capacity - saltLoss) * farmFrac * (1 + MAGI_YIELD * magi) : 0;
  const surplusRate = urbanSurplusRateAt(y);
  const surplusCoef = farming && population > 0 ? grainShare * Math.min(1, fed / population) : 0;
  const surplusPop = surplusRate * surplusCoef * population;
  const traffic = tr.traffic[i] ?? 0;
  const o = s.owner[i];
  const capital = o >= 0 && s.capital[o] === i;
  const tradeTerm = URBAN_TRADE_K * traffic;
  const capitalTerm = capital ? URBAN_CAPITAL_K : 0;
  const mobilization = (1 + tradeTerm + capitalTerm) / (1 + URBAN_TRADE_K + URBAN_CAPITAL_K);
  const raw = surplusPop * mobilization;
  const capPop = URBAN_SHARE_MAX * population;
  const capped = raw > capPop;
  const urbanPop = capped ? capPop : raw;
  const k = raw > 0 ? urbanPop / raw : 0;
  const unit = surplusPop / (1 + URBAN_TRADE_K + URBAN_CAPITAL_K) * k;
  return {
    province: i, year: y, population, capacity: p.capacity, saltLoss, farmFrac, magi, farming, grainShare, fed, surplusRate, surplusCoef, surplusPop,
    traffic, capital, tradeTerm, capitalTerm, mobilization, capped, urbanPop,
    parts: { base: unit, trade: unit * tradeTerm, capital: unit * capitalTerm },
  };
}

/** 国 id の都市化率の推定（表示年の記録で）。その年に国がなければ null */
export function nationUrbanization(h: History, id: number, year: number): NationUrban | null {
  const s = snapshotAt(h, year);
  if (!(id < s.capital.length && s.capital[id] >= 0)) return null;
  const provinces: ProvinceUrban[] = [];
  let population = 0, urbanPop = 0, surplusPop = 0, noSurplus = 0;
  const parts = { base: 0, trade: 0, capital: 0 };
  for (let i = 0; i < s.owner.length; i++) {
    if (s.owner[i] !== id) continue;
    const u = provinceUrban(h, i, s.year);
    provinces.push(u);
    population += u.population;
    urbanPop += u.urbanPop;
    surplusPop += u.surplusPop;
    parts.base += u.parts.base; parts.trade += u.parts.trade; parts.capital += u.parts.capital;
    if (u.surplusCoef <= 0) noSurplus += u.population;
  }
  const capPop = s.population[s.capital[id]] ?? 0;
  return {
    id, year: s.year, population, urbanPop, rate: population > 0 ? urbanPop / population : 0, surplusPop, parts,
    capitalPopShare: population > 0 ? capPop / population : 0,
    noSurplusPopShare: population > 0 ? noSurplus / population : 0,
    provinces,
  };
}

/** 仮置きの係数の一覧（表示・fix-report・試験で同じ値を出す） */
export const URBAN_ASSUMPTIONS = `時代の基準 ${URBAN_SURPLUS_START}→${URBAN_SURPLUS_START + URBAN_SURPLUS_RISE}（0→${HISTORY_YEARS} 年）・交易の項の重み ${URBAN_TRADE_K}・首都の項 ${URBAN_CAPITAL_K}・州の上限 ${URBAN_SHARE_MAX}`;
