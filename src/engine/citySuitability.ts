// 都市適合度（首都の適合度。次の作業 8 周目、ユーザー提案 2026-12-18 17:38 JST・設計案 capital-suitability-design.md）。
//
// 歴史（フェーズ 2）の初めに、州ごとの静的な適合度（水源・灌漑・気候・地形・港・マナ・魔石）を世界だけから計算して候補を持ち、
// 歴史の中では動的な要素（国内の人口の比・交易の通行量・国土の中心への近さ）を足して、国ごとの首都の適合度にする。
// 政体で重みを変える（教国 = 聖地、魔導国 = 魔導適性・魔石、商業共和国 = 港・交易、辺境伯領 = 守りやすい地形、王国 = 人口・中心性）。
// 乾燥気候（BW/BS）で水源の根拠（灌漑できるセル・湖岸・河口・大河級の流量）のない州は、合計に ARID_NO_WATER を掛けて明確に不利にする。
// 海岸だけは水源の根拠に数えない（海水は飲めず灌漑できない）。
//
// 首都の選び方（歴史エンジンが使う規則。history.ts）:
//  - 首都を失った国・中央崩壊で残った元の国: 残る州で適合度の最も高い州を首都にする
//  - 独立: 独立の候補の州のうち、人口が最大の州の NUCLEUS_POP 倍以上の州（人口の核の近傍）から、分離元の政体の重みで適合度の最も高い州を
//    独立の核（独立と政体の判定の対象）にする。首都は、独立が成立した後に独立した州の全体を新国の政体の重みで評価し、適合度の最も高い州に置く
//    （次の作業 9 周目・版 23。版 22 は核 = 首都）
//  - 50 年ごと（RELOCATE_EVERY）: 国内で最も適合度の高い州（保有年数の割引・遷都の費用を引いた値）が、
//    今の首都の適合度 × (1 + STAY_BONUS) を上回り、今の首都を STAY_MIN_YEARS 年以上保っていれば遷都する（慣性）
// 係数・重みはすべて仮置き（モデルの仮定）。乱数は使わない（歴史の乱数の引き方は変えない）。
import type { World } from '../types/world';
import { Koppen } from '../types/world';
import type { ProvinceMap } from './provinces';
import { getGrid, smoothstep } from './sphere';

export type SuitPart = 'water' | 'climate' | 'harbor' | 'defense' | 'sanctuary' | 'arcane' | 'population' | 'trade' | 'centrality';
export const STATIC_PARTS: readonly SuitPart[] = ['water', 'climate', 'harbor', 'defense', 'sanctuary', 'arcane'];
export const DYNAMIC_PARTS: readonly SuitPart[] = ['population', 'trade', 'centrality'];
export const SUIT_PART_NAME: Record<SuitPart, string> = {
  water: '水源（灌漑・湖・河口・大河）',
  climate: '気候（気温・乾燥）',
  harbor: '港（河口・海岸）',
  defense: '守りやすい地形',
  sanctuary: 'マナの泉の聖地',
  arcane: '魔導適性・魔石',
  population: '国内の人口の比',
  trade: '交易の通行量',
  centrality: '国土の中心への近さ',
};

/** 基本の重み（仮置き）。静的な要素の合計 1.0、動的な要素の合計 0.75 */
export const SUIT_WEIGHTS: Record<SuitPart, number> = {
  water: 0.35, climate: 0.2, harbor: 0.15, defense: 0.1, sanctuary: 0.1, arcane: 0.1,
  population: 0.4, trade: 0.15, centrality: 0.2,
};
/** 政体ごとの重みの倍率（仮置き。書いていない要素は 1 倍） */
export const KIND_WEIGHT_MULT: Record<string, Partial<Record<SuitPart, number>>> = {
  kingdom: { population: 1.3, centrality: 1.5 },
  theocracy: { sanctuary: 3 },
  arcane: { arcane: 3 },
  merchant: { harbor: 2, trade: 2 },
  march: { defense: 3 },
  horde: { centrality: 1.5, harbor: 0.5 },
};
/** 乾燥気候（BW/BS）で水源の根拠がない州の合計に掛ける倍率（仮置き） */
export const ARID_NO_WATER = 0.35;
/** 今の首都の据え置きの上乗せ（今の首都の適合度 × (1 + これ)。仮置き） */
export const STAY_BONUS = 0.35;
/** 候補地の保有年数の割引: 適合度 × (HOLD_MIN + (1 − HOLD_MIN) × min(1, 保有年数 / HOLD_FULL_YEARS))（仮置き） */
export const HOLD_MIN = 0.5;
export const HOLD_FULL_YEARS = 200;
/** 遷都の費用（適合度から引く）= MOVE_COST_BASE + MOVE_COST_KM × min(1, 距離 / 2000 km)（仮置き） */
export const MOVE_COST_BASE = 0.05;
export const MOVE_COST_KM = 0.1;
/** 遷都の判定の間隔と、今の首都を保った最低年数（仮置き） */
export const RELOCATE_EVERY = 50;
export const STAY_MIN_YEARS = 100;
/** 独立の核の近傍の制約: 候補の州の人口が、候補で最大の人口のこの倍以上（仮置き。版 23 からは核だけの制約で、首都は独立した州の全体から選ぶ） */
export const NUCLEUS_POP = 0.5;

export interface StaticSuit {
  /** 静的な要素（0〜1） */
  parts: Record<'water' | 'climate' | 'harbor' | 'defense' | 'sanctuary' | 'arcane', number>;
  /** 州都が乾燥気候（BW/BS） */
  arid: boolean;
  /** 水源の根拠（灌漑できるセル・湖岸・河口・大河級の流量セルのいずれか。海岸だけは数えない） */
  water: { irrigable: boolean; lake: boolean; mouth: boolean; bigRiver: boolean; any: boolean };
}

const cache = new WeakMap<ProvinceMap, StaticSuit[]>();

/** 州ごとの静的な適合度（世界と州だけで決まる。歴史の初めに一度計算して候補として持つ） */
export function staticSuitability(world: World, map: ProvinceMap): StaticSuit[] {
  const hit = cache.get(map);
  if (hit) return hit;
  const P = map.provinces;
  const hyd = world.hydrology;
  const crystal = P.map((p) => p.resources.includes('manaCrystal'));
  const out = P.map((p, i): StaticSuit => {
    const irrigable = p.cells.some((c) => world.ecology.irrigable[c] === 1);
    let maxFlux = 0;
    for (const c of p.cells) if (hyd.flux[c] > maxFlux) maxFlux = hyd.flux[c];
    const bigRiver = maxFlux >= hyd.riverThreshold;
    const lake = p.lakeCells.length > 0;
    const mouth = p.riverMouth;
    const any = irrigable || lake || mouth || bigRiver;
    const k = world.climate.koppen[p.center];
    const arid = k === Koppen.BW || k === Koppen.BS;
    const t = world.climate.temperature[p.center];
    // 水源: 灌漑 1・河口 0.9・湖岸 0.8・大河 0.7 の最大（仮置き）
    const water = Math.max(irrigable ? 1 : 0, mouth ? 0.9 : 0, lake ? 0.8 : 0, bigRiver ? 0.7 : 0);
    // 気候: 年平均気温 8〜18℃ を 1 として寒冷・酷暑で下げ、乾燥気候は砂漠 ×0.3・ステップ ×0.6（仮置き）
    const temp = Math.min(smoothstep(-5, 8, t), smoothstep(32, 18, t));
    const climate = temp * (k === Koppen.BW ? 0.3 : k === Koppen.BS ? 0.6 : 1);
    const harbor = mouth ? 1 : p.coastal ? 0.6 : 0;
    const defense = Math.max(0, Math.min(1, p.fortress));
    const sanctuary = Math.max(0, Math.min(1, p.sanctuary));
    // 魔導適性と、州か隣の州の魔石の鉱床（鉱床があれば 0.5 を足す。上限 1）
    const nearCrystal = crystal[i] || p.links.some((l) => crystal[l.to]);
    const arcane = Math.min(1, Math.max(0, p.arcane) + (nearCrystal ? 0.5 : 0));
    return { parts: { water, climate, harbor, defense, sanctuary, arcane }, arid, water: { irrigable, lake, mouth, bigRiver, any } };
  });
  cache.set(map, out);
  return out;
}

/** 政体の重み */
export function weightsFor(kind: string): Record<SuitPart, number> {
  const m = KIND_WEIGHT_MULT[kind] ?? {};
  const w = { ...SUIT_WEIGHTS };
  for (const k of Object.keys(w) as SuitPart[]) w[k] *= m[k] ?? 1;
  return w;
}

export interface SuitScore {
  province: number;
  /** 要素の値（0〜1） */
  parts: Record<SuitPart, number>;
  /** 要素ごとの寄与（重み × 値） */
  contrib: Record<SuitPart, number>;
  /** 乾燥気候で水源の根拠がなければ ARID_NO_WATER、なければ 1 */
  aridFactor: number;
  /** 合計 = Σ 寄与 × aridFactor */
  total: number;
}

/** 国内の州の首都の適合度。pop・traffic は州ごとの値、realm は国の州（空なら何も返さない） */
export function realmSuitability(world: World, map: ProvinceMap, kind: string, realm: readonly number[], pop: ArrayLike<number>, traffic: ArrayLike<number>): SuitScore[] {
  if (!realm.length) return [];
  const st = staticSuitability(world, map);
  const P = map.provinces;
  const g = getGrid();
  const w = weightsFor(kind);
  let maxPop = 0;
  // 国土の中心: 人口で重みを付けた州都の位置の平均（単位球上）
  let cx = 0, cy = 0, cz = 0;
  for (const i of realm) {
    const v = Math.max(0, pop[i]);
    if (v > maxPop) maxPop = v;
    const c = P[i].center;
    const wt = v + 1;
    cx += g.vx[c] * wt; cy += g.vy[c] * wt; cz += g.vz[c] * wt;
  }
  const norm = Math.hypot(cx, cy, cz) || 1;
  cx /= norm; cy /= norm; cz /= norm;
  const dist = realm.map((i) => { const c = P[i].center; return Math.acos(Math.max(-1, Math.min(1, g.vx[c] * cx + g.vy[c] * cy + g.vz[c] * cz))) * 6371; });
  const dMax = Math.max(...dist), dMin = Math.min(...dist);
  return realm.map((i, k) => {
    const s = st[i];
    const parts: Record<SuitPart, number> = {
      ...s.parts,
      population: maxPop > 0 ? Math.max(0, pop[i]) / maxPop : 0,
      trade: Math.max(0, Math.min(1, traffic[i] ?? 0)),
      centrality: dMax - dMin > 1e-6 ? (dMax - dist[k]) / (dMax - dMin) : 1,
    };
    const contrib = {} as Record<SuitPart, number>;
    let sum = 0;
    for (const key of [...STATIC_PARTS, ...DYNAMIC_PARTS]) { contrib[key] = w[key] * parts[key]; sum += contrib[key]; }
    const aridFactor = s.arid && !s.water.any ? ARID_NO_WATER : 1;
    return { province: i, parts, contrib, aridFactor, total: sum * aridFactor };
  });
}

/** 適合度の最も高い州（同点は州の番号の小さい方） */
export function bestOf(scores: readonly SuitScore[]): SuitScore | null {
  let best: SuitScore | null = null;
  for (const s of scores) if (!best || s.total > best.total + 1e-12 || (Math.abs(s.total - best.total) <= 1e-12 && s.province < best.province)) best = s;
  return best;
}

/** 保有年数の割引の倍率 */
export const holdFactor = (heldYears: number) => HOLD_MIN + (1 - HOLD_MIN) * Math.min(1, Math.max(0, heldYears) / HOLD_FULL_YEARS);
/** 遷都の費用（距離 km から） */
export const moveCost = (km: number) => MOVE_COST_BASE + MOVE_COST_KM * Math.min(1, km / 2000);

export interface RelocationBalance {
  current: SuitScore;
  /** 今の首都の据え置きの値 = 適合度 × (1 + STAY_BONUS) */
  stay: number;
  /** 最良の候補（今の首都以外。なければ null） */
  candidate: { score: SuitScore; held: number; hold: number; km: number; cost: number; value: number } | null;
  /** 今の首都を首都にしてからの年数 */
  capitalYears: number;
  /** 遷都の条件（候補の値 > 据え置きの値、かつ今の首都を STAY_MIN_YEARS 年以上保った）を満たす */
  move: boolean;
}

/**
 * 遷都の天秤（エンジンの判定と表示で共通の関数）。scores は国内の州の適合度、held は州 → この国が保有した年数、
 * kmTo は今の首都からの距離 [km]、capitalYears は今の首都を首都にしてからの年数
 */
export function relocationBalance(scores: readonly SuitScore[], capital: number, held: (i: number) => number, kmTo: (i: number) => number, capitalYears: number): RelocationBalance | null {
  const current = scores.find((s) => s.province === capital);
  if (!current) return null;
  const stay = current.total * (1 + STAY_BONUS);
  let candidate: RelocationBalance['candidate'] = null;
  for (const s of scores) {
    if (s.province === capital) continue;
    const h = held(s.province);
    const hf = holdFactor(h);
    const km = kmTo(s.province);
    const cost = moveCost(km);
    const value = s.total * hf - cost;
    if (!candidate || value > candidate.value + 1e-12 || (Math.abs(value - candidate.value) <= 1e-12 && s.province < candidate.score.province)) candidate = { score: s, held: h, hold: hf, km, cost, value };
  }
  const move = !!candidate && candidate.value > stay && capitalYears >= STAY_MIN_YEARS;
  return { current, stay, candidate, capitalYears, move };
}

/** 州が乾燥気候で水源の根拠がない（監査 C38 と同じ条件） */
export function aridWithoutWater(world: World, map: ProvinceMap, i: number): boolean {
  const s = staticSuitability(world, map)[i];
  return s.arid && !s.water.any;
}

/** 内訳の表示（寄与の大きい順に上位 n 件） */
export function topParts(s: SuitScore, n = 3): { part: SuitPart; contrib: number; value: number }[] {
  return ([...STATIC_PARTS, ...DYNAMIC_PARTS] as SuitPart[])
    .map((part) => ({ part, contrib: s.contrib[part], value: s.parts[part] }))
    .filter((x) => x.contrib > 0)
    .sort((a, b) => b.contrib - a.contrib)
    .slice(0, n);
}


/**
 * 州の静的な適合度（政体の重みなし。0〜1）: 静的な要素の基本の重みの和 × 乾燥・水源なしの倍率。政体・人口・交易に依らない。
 * 都市名の表示（mapStatus.ts の都市の候補）と、都市名の付け直しの説明（gazetteer.ts の参考値）で使う
 */
export function staticCityScore(h: { world: World; map: ProvinceMap }, i: number): number {
  const st = staticSuitability(h.world, h.map)[i];
  let sum = 0;
  for (const k of STATIC_PARTS) sum += SUIT_WEIGHTS[k] * st.parts[k as keyof typeof st.parts];
  return sum * (st.arid && !st.water.any ? ARID_NO_WATER : 1);
}
