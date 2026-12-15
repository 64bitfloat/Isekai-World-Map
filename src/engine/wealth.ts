// 国の豊かさ（富）の内訳と、その因果の説明。
// 富 = 交易の富（交易路の通行税・関税）+ 魔導産業の富（魔石を触媒にした魔道具の生産と輸出）。
// 魔導産業の稼働度 = 州の魔導適性（マナの濃さ・近くの魔石）× 国の魔石の充足率（採掘量 / 需要）。
import { DEPLETED, MAGI_TRADE, MAGI_YIELD, fact, snapshotAt, type Fact, type History } from './history';

export interface WealthExplanation {
  total: number;
  trade: number;
  magi: number;
  /** 富のうち魔導産業の割合 0..1 */
  magiShare: number;
  /** 魔石の充足率 0..1 */
  crystalUse: number;
  /** 領内の魔導適性（人口加重平均） */
  aptitude: number;
  /** 魔導産業の生産性で養われている人口の割合（推定） */
  magiPopShare: number;
  /** 領内の魔石の鉱床の州数 / そのうち枯渇した州数 */
  deposits: number;
  depleted: number;
  /** 解釈（原因 → 結果） */
  chain: string[];
  /** 計算した根拠 */
  facts: Fact[];
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

export function explainWealth(h: History, polity: number, year: number): WealthExplanation | null {
  const s = snapshotAt(h, year);
  if (s.capital[polity] === undefined || s.capital[polity] < 0) return null;
  const P = h.map.provinces;
  const init = h.snapshots[0].crystalStock;
  let pop = 0, apt = 0, magiPop = 0, traffic = 0, deposits = 0, depleted = 0;
  const tr = h.trade.filter((t) => t.year <= year).at(-1);
  for (let i = 0; i < P.length; i++) {
    if (s.owner[i] !== polity) continue;
    const p = s.population[i];
    pop += p;
    apt += p * P[i].arcane;
    // 目標人口が (1 + MAGI_YIELD × 稼働度) 倍になっている分
    magiPop += p * ((MAGI_YIELD * s.magi[i]) / (1 + MAGI_YIELD * s.magi[i]));
    traffic += tr?.traffic[i] ?? 0;
    if (P[i].resources.includes('manaCrystal')) {
      deposits++;
      if (init[i] > 0 && s.crystalStock[i] <= init[i] * DEPLETED) depleted++;
    }
  }
  const trade = s.tradeWealth[polity] ?? 0;
  const magi = s.magiWealth[polity] ?? 0;
  const total = s.wealth[polity] ?? 0;
  const use = s.crystalUse[polity] ?? 0;
  const aptitude = pop > 0 ? apt / pop : 0;
  const magiPopShare = pop > 0 ? magiPop / pop : 0;
  const magiShare = total > 0 ? magi / total : 0;

  const chain: string[] = [`交易路の通行量（領内の合計 ${traffic.toFixed(2)}）から通行税・関税を取る → 交易の富 ${trade.toFixed(2)}`];
  if (aptitude < 0.02) {
    chain.push('領内はマナが薄いか魔物の脅威が強く、魔導適性がほとんどない → 魔導産業は育たず、富は交易だけ');
  } else {
    chain.push(
      deposits > 0
        ? `領内に魔石の鉱床が ${deposits} 州${depleted ? `（うち ${depleted} 州は枯渇）` : ''} → 採掘量は国の需要の ${pct(use)}（魔石の充足率）`
        : `領内に魔石の鉱床がなく、採掘は小さな産地だけ → 魔石の充足率 ${pct(use)}`,
      `魔導適性（マナの濃さ・近くの魔石、人口加重 ${aptitude.toFixed(2)}）× 充足率 → 魔道具の工房が動く`,
      `→ 魔道具を交易路で売り、魔導産業の富 ${magi.toFixed(2)}（富の ${pct(magiShare)}）`,
      `→ 魔道具による揚水・土壌の賦活・治癒で農地の収量が上がり、人口の約 ${pct(magiPopShare)} を養う`,
    );
    if (depleted > 0) chain.push(`→ 鉱山が枯渇すると採掘は年々の結晶化量だけになり、充足率とともに魔導産業の富と人口が下がる`);
  }
  const facts = [
    fact('富（合計）', total, `= 交易 ${trade.toFixed(2)} + 魔導産業 ${magi.toFixed(2)}`),
    fact('交易の富', trade),
    fact('魔導産業の富', magi, `= ${MAGI_TRADE} × Σ 稼働度 × (0.3 + 0.7 × 通行量)`),
    fact('魔石の充足率', use, '= 採掘量 / (1 人あたり需要 × 人口)'),
    fact('魔導適性（人口加重）', aptitude),
    fact('魔導産業で養われている人口の割合（推定）', magiPopShare, `生産性 最大 +${pct(MAGI_YIELD)}`),
    fact('魔石の鉱床 / 枯渇', deposits, depleted ? `枯渇 ${depleted}` : undefined, undefined, '州'),
  ];
  return { total, trade, magi, magiShare, crystalUse: use, aptitude, magiPopShare, deposits, depleted, chain, facts };
}
