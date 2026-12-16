// 国の豊かさ（富）の内訳と、その因果の説明。
// 富 = 交易の富（交易路の通行税・関税）+ 魔導産業の富（魔石を触媒にした魔道具の生産と輸出）。
// 魔導産業の稼働度 = 州の魔導適性（マナの濃さ・近くの魔石）× 国の魔石の充足率（採掘量 / 需要）。
import { CRYSTAL_DEMAND, DEPLETED, KIND_EFFECT, MAGI_TRADE, MAGI_YIELD, MIL_DEMAND, fact, snapshotAt, type Fact, type History } from './history';

export interface WealthExplanation {
  total: number;
  trade: number;
  magi: number;
  /** 富のうち魔導産業の割合 0..1 */
  magiShare: number;
  /** 産業への魔石の配分の充足率 0..1 */
  crystalUse: number;
  /** 軍事への魔石の配分の充足率 0..1 */
  crystalMilUse: number;
  /** 魔石が足りないときに軍事へ回す割合 */
  crystalMilShare: number;
  /** 備蓄（年間需要の何年分か） */
  reserveYears: number;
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
  const milUse = s.crystalMilUse[polity] ?? 0;
  const milShare = s.crystalMilShare[polity] ?? 0;
  const reserveYears = pop > 0 ? (s.crystalReserve[polity] ?? 0) / ((CRYSTAL_DEMAND + MIL_DEMAND) * pop) : 0;
  const aptitude = pop > 0 ? apt / pop : 0;
  const magiPopShare = pop > 0 ? magiPop / pop : 0;
  const magiShare = total > 0 ? magi / total : 0;

  const eff = KIND_EFFECT[h.polities[polity].kind];
  const kindNote: string[] = [];
  if (eff.trade !== 1) kindNote.push(`辺境伯領は戦士団を養い、魔物の出る街道を抱えるので交易の富 ×${eff.trade}（仮置きの係数）`);
  if (eff.portTrade !== 1) {
    const inland = (h.polities[polity].basis ?? []).includes('inlandHub');
    kindNote.push(inland
      ? `商業共和国（内陸の水運で成立）の制度の効果として、沿岸・河口の州と、大河が流れるか湖に面する州の交易の富 ×${eff.portTrade}（仮置きの係数。商人組合の取り分は計算していない）`
      : `商業共和国（港で成立）の制度の効果として、沿岸・河口の州の交易の富 ×${eff.portTrade}（仮置きの係数。商人組合の取り分は計算していない）`);
  }
  if (eff.magi !== 1) kindNote.push(`魔導国は学院が魔道具の技術を集めるので、魔導産業の富 ×${eff.magi}（仮置きの係数）`);
  const chain: string[] = [`交易路の通行量（領内の合計 ${traffic.toFixed(2)}）から通行税・関税を取る → 交易の富 ${trade.toFixed(2)}`, ...kindNote.map((x) => `→ ${x}`)];
  if (aptitude < 0.02) {
    chain.push('領内はマナが薄いか魔物の脅威が強く、魔導適性がほとんどない → 魔導産業は育たず、富は交易だけ');
  } else {
    chain.push(
      deposits > 0
        ? `領内に魔石の鉱床が ${deposits} 州${depleted ? `（うち ${depleted} 州は枯渇）` : ''}。掘った魔石は国の備蓄（年間需要の ${reserveYears.toFixed(1)} 年分）に入る`
        : `領内に魔石の鉱床がなく、掘れるのは小さな産地だけ（備蓄は年間需要の ${reserveYears.toFixed(1)} 年分）`,
      `→ 産業への配分は需要の ${pct(use)}、軍事への配分は ${pct(milUse)}（足りないときは ${pct(milShare)} を軍事に回す国の性格）`,
      `魔導適性（マナの濃さ・近くの魔石、人口加重 ${aptitude.toFixed(2)}）× 産業への配分の充足率 → 魔道具の工房が動く`,
      `→ 魔道具を交易路で売り、魔導産業の富 ${magi.toFixed(2)}（富の ${pct(magiShare)}）`,
      `→ 魔道具による揚水・土壌の賦活・治癒で農地の収量が上がり、人口の約 ${pct(magiPopShare)} を養う`,
    );
    if (depleted > 0) chain.push('→ 枯渇した鉱山で掘れるのは年々の結晶化量だけ。備蓄とほかの鉱山で補えなければ、配分の充足率とともに魔導産業の富と人口の上乗せが下がる');
  }
  const facts = [
    fact('富（合計）', total, `= 交易 ${trade.toFixed(2)} + 魔導産業 ${magi.toFixed(2)}`),
    fact('交易の富', trade),
    fact('魔導産業の富', magi, `= ${MAGI_TRADE}${eff.magi !== 1 ? ` × 政体の係数 ${eff.magi}` : ''} × Σ 稼働度 × (0.3 + 0.7 × 通行量)`),
    fact('政体の係数（交易 / 沿岸・河口の州の交易 / 魔導産業）', eff.trade, `沿岸・河口 ${eff.portTrade} / 魔導 ${eff.magi}`),
    fact('産業への魔石の配分の充足率', use, '= 配分量 / (1 人あたり需要 × 人口)'),
    fact('軍事への魔石の配分の充足率', milUse),
    fact('魔石が足りないときに軍事へ回す割合', milShare, '= 尚武の重み / (尚武 + 魔導適性・交易の重み)'),
    fact('魔石の備蓄', reserveYears, undefined, undefined, '年分'),
    fact('魔導適性（人口加重）', aptitude),
    fact('魔導産業で養われている人口の割合（推定）', magiPopShare, `生産性 最大 +${pct(MAGI_YIELD)}`),
    fact('魔石の鉱床 / 枯渇', deposits, depleted ? `枯渇 ${depleted}` : undefined, undefined, '州'),
  ];
  return { total, trade, magi, magiShare, crystalUse: use, crystalMilUse: milUse, crystalMilShare: milShare, reserveYears, aptitude, magiPopShare, deposits, depleted, chain, facts };
}
