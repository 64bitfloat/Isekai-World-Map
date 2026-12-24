// 国の豊かさ（富）の内訳と、その因果の説明。
// 富 = 交易の富（交易路の通行税・関税）+ 魔導産業の富（魔石を触媒にした魔道具の生産と輸出）+ 魔石の売買の収支（版 31。売った対価 − 買った対価）。
// 魔導産業の稼働度 = 人の側（人の割合 × 州の魔導適性（マナの濃さ・近くの魔石）× 国の魔石の充足率（採掘量 / 需要））
//                 + 魔族の側（魔族の割合 × 補充率 × 上限。魔族は体内エネルギーで魔法を使い、周囲のマナで補充する。魔石は使わない）。
import { CRYSTAL_DEMAND, DEPLETED, KIND_EFFECT, MAGI_TRADE, MAGI_YIELD, MIL_DEMAND, fact, snapshotAt, type Fact, type History } from './history';
import { DEMON_MAGIC_CAP, REPLENISH_FULL, demonOrigin } from './demons';
import { crystalReserveOrigin, crystalTiming } from './crystalOrigin';

export interface WealthExplanation {
  total: number;
  trade: number;
  magi: number;
  /** 魔石の売買の収支（売った対価 − 買った対価。版 31） */
  crystal: number;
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
  /** 住民のうち魔族の割合 */
  demonShare: number;
  /** 住民 1 人あたりの魔族の魔法（魔石を需要どおり使う人 = 1） */
  demonMagic: number;
  /** 魔導産業の富のうち魔族の側の分 */
  magiDemon: number;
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
  let pop = 0, apt = 0, magiPop = 0, traffic = 0, deposits = 0, depleted = 0, inh = 0, dem = 0, dmag = 0, dPart = 0, mPart = 0;
  const tr = h.trade.filter((t) => t.year <= year).at(-1);
  for (let i = 0; i < P.length; i++) {
    if (s.owner[i] !== polity) continue;
    const p = s.population[i];
    pop += p;
    apt += p * P[i].arcane;
    // 目標人口が (1 + MAGI_YIELD × 稼働度) 倍になっている分
    magiPop += p * ((MAGI_YIELD * s.magi[i]) / (1 + MAGI_YIELD * s.magi[i]));
    traffic += tr?.traffic[i] ?? 0;
    const o = demonOrigin(h.world, P, i);
    const w = p * (1 + o.perHuman);
    inh += w;
    dem += w * o.share;
    dmag += w * o.magic;
    // 稼働度のうち魔族の側（州の富への寄与は稼働度に比例するので、稼働度の比で魔族の側の富を分ける）
    dPart += o.magic * (0.3 + 0.7 * (tr?.traffic[i] ?? 0));
    mPart += s.magi[i] * (0.3 + 0.7 * (tr?.traffic[i] ?? 0));
    if (P[i].resources.includes('manaCrystal')) {
      deposits++;
      if (init[i] > 0 && s.crystalStock[i] <= init[i] * DEPLETED) depleted++;
    }
  }
  const trade = s.tradeWealth[polity] ?? 0;
  const magi = s.magiWealth[polity] ?? 0;
  const total = s.wealth[polity] ?? 0;
  const crystal = s.crystalIncome?.[polity] ?? 0;
  const use = s.crystalUse[polity] ?? 0;
  const milUse = s.crystalMilUse[polity] ?? 0;
  const milShare = s.crystalMilShare[polity] ?? 0;
  const reserveYears = pop > 0 ? (s.crystalReserve[polity] ?? 0) / ((CRYSTAL_DEMAND + MIL_DEMAND) * pop) : 0;
  const aptitude = pop > 0 ? apt / pop : 0;
  const magiPopShare = pop > 0 ? magiPop / pop : 0;
  // 魔石を買った国は、対価を引いた富が魔導産業の富を下回りうるので、1 を上限にする
  const magiShare = total > 0 ? Math.min(1, magi / total) : 0;
  const demonShare = inh > 0 ? dem / inh : 0;
  const demonMagic = inh > 0 ? dmag / inh : 0;
  const magiDemon = mPart > 0 ? magi * Math.min(1, dPart / mPart) : 0;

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
  const chain: string[] = [`交易路の通行量（領内の合計 ${traffic.toFixed(2)}。領内どうしの行き来も含む）から通行税・関税を取る → 交易の富 ${trade.toFixed(2)}`, ...kindNote.map((x) => `→ ${x}`)];
  const demonLine = demonMagic > 0
    ? `魔族（住民の ${pct(demonShare)}）は体内エネルギーで魔法を使い、領内のマナで補充する（魔石は使わない。住民 1 人あたりの魔族の魔法 ${demonMagic.toFixed(2)}、上限は魔石を需要どおり使う人の ${DEMON_MAGIC_CAP} 倍）→ 魔導産業の富のうち ${magiDemon.toFixed(2)}`
    : null;
  // 次の作業 25 周目: 成立のターン・鉱床を得たターン（採掘は次のターンから）、鉱床を失い備蓄も空、成立以来鉱床なし を記録から書き分ける
  const timing = crystalTiming(h, polity, year);
  const timingLine = timing && timing.confirmed && timing.kind !== 'reserveOnly' ? `魔石の採掘の時期: ${timing.text}` : null;
  // 魔導適性のほとんどない国は、鉱床を得た・成立したターンで鉱床があるときと魔導国だけ書く（魔導に関わらない国の段を増やさない）
  const lagWithDeposits = deposits > 0 && (timing?.kind === 'foundedThisTurn' || timing?.kind === 'acquiredThisTurn');
  if (aptitude < 0.02) {
    chain.push(demonLine
      ? `領内は人の魔導適性がほとんどない → 人の魔導産業は育たない。${demonLine}`
      : '領内はマナが薄いか魔物の脅威が強く、魔導適性がほとんどなく、魔族もいない → 魔導産業は育たず、富は交易だけ');
    // 次の作業 24 周目: 魔導適性がなくても魔石の配分（軍事・産業）はあるので、鉱床がない国はその出どころを書く（監査 C19・C77）
    if (deposits === 0 && (use > 0 || milUse > 0)) {
      chain.push(`魔石: 領内に魔石の鉱床がない。${crystalReserveOrigin(h, polity, year)?.text ?? ''}（産業への配分は需要の ${pct(use)}、軍事への配分は ${pct(milUse)}）`);
    }
    if (timingLine && (lagWithDeposits || h.polities[polity].kind === 'arcane')) chain.push(timingLine);
  } else {
    chain.push(
      deposits > 0
        ? `領内に魔石の鉱床が ${deposits} 州${depleted ? `（うち ${depleted} 州は枯渇）` : ''}。掘った魔石は国の備蓄（年間需要の ${reserveYears.toFixed(1)} 年分）に入る`
        : `領内に魔石の鉱床がない（鉱床でない州の結晶化は掘らずに地中に残る）。${use > 0 || milUse > 0 ? crystalReserveOrigin(h, polity, year)?.text ?? '' : '掘っておらず、魔石の配分もない'}（備蓄は年間需要の ${reserveYears.toFixed(1)} 年分）`,
      ...(timingLine ? [`→ ${timingLine}`] : []),
      `→ 産業への配分は需要の ${pct(use)}、軍事への配分は ${pct(milUse)}（足りないときは ${pct(milShare)} を軍事に回す国の性格）`,
      `人の側: 魔導適性（マナの濃さ・近くの魔石、人口加重 ${aptitude.toFixed(2)}）× 産業への配分の充足率 → 魔道具の工房が動く`,
      ...(demonLine ? [`魔族の側: ${demonLine}`] : []),
      `→ 魔道具を領内の市場と領内を通る交易路で売り（国の外へ売った量は計算していない）、魔導産業の富 ${magi.toFixed(2)}（富の ${pct(magiShare)}）`,
      `→ 魔道具による揚水・土壌の賦活・治癒で農地の収量が上がり、人口の約 ${pct(magiPopShare)} を養う`,
    );
    if (depleted > 0) chain.push('→ 枯渇した鉱山で掘れるのは、残りわずかな在庫と年々の結晶化量だけ。備蓄とほかの鉱山で補えなければ、配分の充足率とともに魔導産業の富と人口の上乗せが下がる');
  }
  if (crystal !== 0) chain.push(crystal > 0 ? `国の外へ魔石を売った対価 → 富 +${crystal.toFixed(3)}（相手と量は「魔石の収支」）` : `国の外から魔石を買った対価 → 富 −${(-crystal).toFixed(3)}（相手と量は「魔石の収支」）`);
  const facts = [
    fact('富（合計）', total, `= 交易 ${trade.toFixed(2)} + 魔導産業 ${magi.toFixed(2)}${crystal !== 0 ? ` ${crystal > 0 ? '+' : '−'} 魔石の売買 ${Math.abs(crystal).toFixed(3)}` : ''}`),
    fact('交易の富', trade),
    fact('魔導産業の富', magi, `= ${MAGI_TRADE}${eff.magi !== 1 ? ` × 政体の係数 ${eff.magi}` : ''} × Σ 稼働度 × (0.3 + 0.7 × 通行量)。稼働度 = 人の割合 × 魔導適性 × 産業への魔石の充足率 + 魔族の割合 × 補充率 × ${DEMON_MAGIC_CAP}`),
    ...(crystal !== 0 ? [fact('魔石の売買の収支', crystal, '= 売った対価 − 買った対価（値段は仮置きで動かない）')] : []),
    fact('魔導産業の富のうち魔族の側', magiDemon, '= 魔導産業の富 × Σ 魔族の側の稼働度 × 市場 / Σ 稼働度 × 市場'),
    fact('住民のうち魔族の割合', demonShare),
    fact('住民 1 人あたりの魔族の魔法', demonMagic, `= Σ 住民 × 魔族の割合 × 補充率 × ${DEMON_MAGIC_CAP} / Σ 住民（補充率 = min(1, マナ指数 / ${REPLENISH_FULL})）`),
    fact('政体の係数（交易 / 沿岸・河口の州の交易 / 魔導産業）', eff.trade, `沿岸・河口 ${eff.portTrade} / 魔導 ${eff.magi}`),
    fact('産業への魔石の配分の充足率', use, '= 配分量 / (1 人あたり需要 × 人口)'),
    fact('軍事への魔石の配分の充足率', milUse),
    fact('魔石が足りないときに軍事へ回す割合', milShare, '= 尚武の重み / (尚武 + 魔導適性・交易の重み)'),
    fact('魔石の備蓄', reserveYears, undefined, undefined, '年分'),
    fact('魔導適性（人口加重）', aptitude),
    fact('魔導産業で養われている人口の割合（推定）', magiPopShare, `生産性 最大 +${pct(MAGI_YIELD)}`),
    fact('魔石の鉱床 / 枯渇', deposits, depleted ? `枯渇 ${depleted}` : undefined, undefined, '州'),
  ];
  return { total, trade, magi, crystal, magiShare, demonShare, demonMagic, magiDemon, crystalUse: use, crystalMilUse: milUse, crystalMilShare: milShare, reserveYears, aptitude, magiPopShare, deposits, depleted, chain, facts };
}
