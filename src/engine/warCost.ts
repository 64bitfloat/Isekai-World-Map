// 次の作業 50 周目（docs/fix-report.md 次の作業 50 周目）: 勝った側の戦争の費用・連戦の疲弊と、力で取った土地の統合にかかる時間。
// 歴史の計算（history.ts）が使う式と係数だけを置く。記録も乱数も読まない。係数はすべて仮置き（史料との照合なし）。
//
// 1. 勝った側の費用（攻めて勝った国・守りきった国の両方）
//   費用の大きさ = 拮抗の度合い × 相手の規模 × 遠さ × (1 + 疲弊)
//     拮抗の度合い = 2 ÷ (1 + r²)。r = 争った州での 勝った側 ÷ 負けた側 の兵力比（守りきった国では、攻撃側の兵力比の逆数）。勝敗の式での、相手の勝つ確率の 2 倍と同じ。互角なら 1
//     相手の規模 = min(1, 負けた側の人口 ÷ 勝った側の人口)
//     遠さ = 1 + min(farMax, 首都から争った州までの日数 ÷ 統治の到達範囲)
//   人口: 戦前から持つ州の人口に、費用の大きさ × people を掛けて減らす。互角・同じ規模・首都での戦いなら 3% で、攻めて敗れた国の損失（3%）と同じ
//     守りきった国では、争った州を除く（その州の損失は前からある計算で引いている）。取った州からも引かない（同じ理由）
//   富: ターンの終わりの富から、費用の大きさ × wealth の割合を引く
//   魔石: 備蓄から、軍事の平時の需要の 費用の大きさ × crystalYears 年分を引く。備蓄にある分まで
//   行き先: どれも消える。相手には移らない（人口は死者、富と魔石は使った分）
// 2. 疲弊: 戦争 1 回ごとに、攻めた国と攻められた国の両方で fatigueAdd 増え、10 年ごとに fatigueKeep 倍に減る。使うのは費用の倍率だけで、兵力には直接掛けない
// 3. 統合: 力で取られた州の度合いは start から始まり、10 年ごとに 10 ÷ 年数 だけ増えて 1 で終わる。税と兵は度合いの分だけ中央に届く
//   年数（0 から 1 まで）= years × 言葉（首都と違えば × alien）× (1 + 境の障壁) × (1 + min(farMax, 首都からの日数 ÷ 到達範囲)) ÷ (1 + 交易の通行量)

export const WC = {
  people: 0.03,
  peopleMax: 0.15,
  wealth: 0.2,
  wealthMax: 0.6,
  crystalYears: 10,
  farMax: 2,
  fatigueAdd: 0.5,
  fatigueKeep: 0.7,
} as const;
export const IG = {
  start: 0.3,
  years: 50,
  alien: 1.5,
  farMax: 2,
} as const;

export interface WarCostInputs {
  /** 争った州での 勝った側 ÷ 負けた側 の兵力比 */
  ratio: number;
  winnerPeople: number;
  loserPeople: number;
  /** 勝った側の首都から争った州までの日数（届かなければ Infinity）と、勝った側の統治の到達範囲 */
  days: number;
  reach: number;
  /** 勝った側の、この戦争の前の疲弊 */
  fatigue: number;
}
/** 遠さの比。届かない・到達範囲が 0 なら上限 */
const farOf = (days: number, reach: number, top: number) => (reach > 0 && Number.isFinite(days) ? Math.min(top, Math.max(0, days) / reach) : top);
/** 費用の大きさ（互角・同じ規模・首都・疲弊なしで 1） */
export function warCostSize(x: WarCostInputs): number {
  const even = 2 / (1 + x.ratio * x.ratio), size = x.winnerPeople > 0 ? Math.min(1, x.loserPeople / x.winnerPeople) : 0;
  return even * size * (1 + farOf(x.days, x.reach, WC.farMax)) * (1 + x.fatigue);
}
/** 失う割合（人口・富）と、使う魔石 [軍事の平時の需要の年数] */
export function warCostShares(size: number): { people: number; wealth: number; crystalYears: number } {
  return { people: Math.min(WC.peopleMax, WC.people * size), wealth: Math.min(WC.wealthMax, WC.wealth * size), crystalYears: WC.crystalYears * size };
}
/** 次のターンの初めの疲弊 */
export const restFatigue = (v: number) => v * WC.fatigueKeep;

export interface IntegrationInputs {
  /** 州の民族が、国の支配民族（首都の州の民族）と同じ */
  sameCulture: boolean;
  /** 同じ国の州との境のうち、いちばん越えやすい境の障壁 0..1（同じ国の州と接していなければ 1） */
  barrier: number;
  days: number;
  reach: number;
  /** 交易の通行量 0..1（世界最大 = 1） */
  traffic: number;
}
/** 統合が 0 から 1 まで進むのにかかる年数 */
export function integrationYears(x: IntegrationInputs): number {
  return IG.years * (x.sameCulture ? 1 : IG.alien) * (1 + Math.min(1, Math.max(0, x.barrier))) * (1 + farOf(x.days, x.reach, IG.farMax)) / (1 + Math.min(1, Math.max(0, x.traffic)));
}
/** step 年後の度合い */
export const integrate = (level: number, years: number, step: number) => Math.min(1, level + step / years);

/** 戦争の出来事に残す、人口の損失と勝った側の費用（HistEvent.warCost。版 32 から） */
export interface WarCostRecord extends WarCostInputs {
  winner: number;
  size: number;
  /** 勝った側が戦前から持つ州で失った人口 [人]。守りきった国では争った州を除く */
  people: number;
  /** ターンの終わりの富から引く割合 */
  wealthShare: number;
  /** 使った魔石 [マナ] と、備蓄が足りたときの量 */
  crystal: number;
  crystalWant: number;
  /** 前からある計算の損失 [人]: 争った州と取られた州 / 攻めて敗れた国の全土 */
  field: number;
  beaten: number;
}
