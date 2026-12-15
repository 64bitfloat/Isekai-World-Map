// 国家の特色の材料（第 3 ラウンド §4）。国ごと・年ごとに、特色を語るための値と分類を計算する。
// 分類はすべて閾値による機械的なもので、判定に使った値と閾値を facts に残す。chain は解釈で、計算以上の因果を断定しない。
import { getGrid } from './sphere';
import { RESOURCE_INFO } from './resources';
import { MIL_BONUS, RELIGION_KIND, fact, snapshotAt, tradeAt, type Fact, type History, type PolityKind } from './history';
import { explainWealth } from './wealth';

export interface TraitMaterial<K extends string> {
  kind: K;
  /** 表示用の短い名前 */
  label: string;
  facts: Fact[];
  chain: string[];
}

export type IndustryKind = 'magi' | 'trade' | 'mining' | 'farming' | 'herding' | 'fishing';
export type FoodBase = 'farming' | 'herding' | 'fishing';
export type MonsterRelation = 'conflict' | 'wary' | 'coexist' | 'indifferent';
export type MagicUse = 'industry' | 'military' | 'little';
export type Outlook = 'innovative' | 'middle' | 'conservative';
export type NeighborTone = 'hostile' | 'tense' | 'friendly' | 'distant';

export interface NeighborRelation {
  id: number;
  tone: NeighborTone;
  wars: number;
  /** 直近の戦争の年（なければ NaN） */
  lastWar: number;
  sameFaith: boolean;
  /** 両国の州を結ぶ交易路の区間数 */
  tradeLinks: number;
}

export interface NationTraits {
  industry: TraitMaterial<IndustryKind> & { specialties: string[] };
  food: TraitMaterial<FoodBase> & { staple: string };
  monsters: TraitMaterial<MonsterRelation>;
  magic: TraitMaterial<MagicUse> & { scale: number; dependency: number; sacred: boolean };
  outlook: TraitMaterial<Outlook> & { score: number };
  neighbors: TraitMaterial<NeighborTone> & { list: NeighborRelation[] };
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
/** 近隣関係で「最近」とみなす年数 */
const RECENT_YEARS = 300;

export const INDUSTRY_LABEL: Record<IndustryKind, string> = {
  magi: '魔導産業（魔道具の生産と輸出）',
  trade: '交易（通行税・関税）',
  mining: '鉱業',
  farming: '農業',
  herding: '牧畜',
  fishing: '漁業',
};
const FOOD_LABEL: Record<FoodBase, string> = { farming: '農耕', herding: '牧畜', fishing: '漁業' };
const MONSTER_LABEL: Record<MonsterRelation, string> = { conflict: '対立', wary: '警戒', coexist: '共存', indifferent: '無関心' };
const MAGIC_LABEL: Record<MagicUse, string> = { industry: '産業中心', military: '軍事中心', little: 'ほとんど使わない' };
const OUTLOOK_LABEL: Record<Outlook, string> = { innovative: '革新的', middle: '中間', conservative: '保守的' };
const TONE_LABEL: Record<NeighborTone, string> = { hostile: '敵対', tense: '緊張', friendly: '友好', distant: '疎遠' };

export function nationTraits(h: History, id: number, year: number): NationTraits | null {
  const s = snapshotAt(h, year);
  if (s.capital[id] === undefined || s.capital[id] < 0) return null;
  const w = explainWealth(h, id, year);
  if (!w) return null;
  const g = getGrid();
  const world = h.world;
  const eco = world.ecology;
  const P = h.map.provinces;
  const tr = tradeAt(h, year);
  const kind: PolityKind = h.polities[id].kind;
  const capRel = s.religion[s.capital[id]];
  const relKind = capRel >= 0 ? h.religions[capRel].kind : null;

  // ---- 領内の集計（人口加重）
  const mine: number[] = [];
  let pop = 0, threat = 0, martial = 0, traffic = 0, temp = 0, precip = 0;
  let agri = 0, herd = 0, fish = 0;
  const resCount = new Map<string, number>();
  for (let i = 0; i < s.owner.length; i++) {
    if (s.owner[i] !== id) continue;
    mine.push(i);
    const p = s.population[i];
    const pr = P[i];
    pop += p;
    threat += p * pr.threat;
    martial += p * pr.martial;
    traffic += p * (tr.traffic[i] ?? 0);
    temp += p * world.climate.temperature[pr.center];
    precip += p * world.climate.precipitation[pr.center];
    for (const c of pr.cells) {
      agri += eco.agriculture[c] * g.area[c];
      herd += eco.pastoral[c] * g.area[c];
      fish += eco.fishing[c] * g.area[c];
    }
    for (const r of pr.resources) resCount.set(r, (resCount.get(r) ?? 0) + 1);
  }
  const pw = (v: number) => (pop > 0 ? v / pop : 0);
  const T = pw(threat), M = pw(martial), TR = pw(traffic), tMean = pw(temp), pMean = pw(precip);

  // ---- 食文化の基盤: 領内の人口収容力の内訳（農耕・牧畜・漁労）
  const foodTotal = agri + herd + fish;
  const shares = { farming: agri / Math.max(1e-9, foodTotal), herding: herd / Math.max(1e-9, foodTotal), fishing: fish / Math.max(1e-9, foodTotal) };
  const foodKind = (Object.keys(shares) as FoodBase[]).reduce((a, b) => (shares[b] > shares[a] ? b : a), 'farming');
  const staple =
    foodKind === 'herding' ? '家畜の乳と肉' : foodKind === 'fishing' ? '魚介'
    : tMean < 8 ? '大麦・ライ麦などの冷涼地の穀物' : pMean < 500 ? '雑穀（乾燥に強い穀物）' : tMean > 20 && pMean > 1500 ? '稲などの湿潤・高温地の穀物' : '小麦などの温帯の穀物';
  const food: NationTraits['food'] = {
    kind: foodKind,
    label: `${FOOD_LABEL[foodKind]}（主食: ${staple}）`,
    staple,
    facts: [
      fact('人口収容力のうち農耕の割合', shares.farming),
      fact('人口収容力のうち牧畜の割合', shares.herding),
      fact('人口収容力のうち漁労の割合', shares.fishing),
      fact('年平均気温（人口加重）', tMean, '< 8 冷涼 / > 20 高温', undefined, '°C'),
      fact('年降水量（人口加重）', pMean, '< 500 乾燥 / > 1500 湿潤', undefined, 'mm'),
    ],
    chain: [
      `領内の人口収容力は 農耕 ${pct(shares.farming)}・牧畜 ${pct(shares.herding)}・漁労 ${pct(shares.fishing)}`,
      `→ 食の基盤は${FOOD_LABEL[foodKind]}`,
      ...(foodKind === 'farming' ? [`→ 気温 ${tMean.toFixed(0)}°C・降水量 ${Math.round(pMean)} mm の閾値による分類で、主食は${staple}（作物の種類は計算していない）`] : []),
    ],
  };

  // ---- 主要産業と特産品
  const metals = ['copper', 'tin', 'iron', 'gold', 'coal'];
  const metalProv = mine.filter((i) => P[i].resources.some((r) => metals.includes(r))).length;
  const tradePerCap = pop > 0 ? w.trade / (pop / 1e6) : 0;
  let industryKind: IndustryKind;
  if (w.magiShare >= 0.3) industryKind = 'magi';
  else if (w.trade > 0 && tradePerCap >= 0.2) industryKind = 'trade';
  else if (metalProv >= Math.max(2, mine.length * 0.3)) industryKind = 'mining';
  else industryKind = foodKind;
  const specialties = [...resCount.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([r]) => RESOURCE_INFO[r as keyof typeof RESOURCE_INFO].name);
  if (w.magiShare >= 0.1) specialties.unshift('魔道具');
  const industry: NationTraits['industry'] = {
    kind: industryKind,
    label: INDUSTRY_LABEL[industryKind],
    specialties,
    facts: [
      fact('富のうち魔導産業の割合', w.magiShare, '≥ 0.3 なら魔導産業', w.magiShare >= 0.3),
      fact('100 万人あたりの交易の富', tradePerCap, '≥ 0.2 なら交易', tradePerCap >= 0.2),
      fact('金属・石炭の鉱床のある州', metalProv, `≥ max(2, 州数の 30%) なら鉱業`, metalProv >= Math.max(2, mine.length * 0.3), '州'),
      fact('州数', mine.length),
    ],
    chain: [
      `判定は 魔導産業 → 交易 → 鉱業 → 食の基盤 の順で、最初に閾値を満たしたもの: ${INDUSTRY_LABEL[industryKind]}`,
      specialties.length ? `特産品の候補（領内の州に多い資源${w.magiShare >= 0.1 ? '、魔導産業が富の 1 割以上なら魔道具' : ''}）: ${specialties.join('、')}` : '領内に目立った資源はない',
    ],
  };

  // ---- 魔物との関係
  const spiritual = relKind === 'spring' || relKind === 'arcane' || kind === 'arcane' || kind === 'theocracy';
  const monsterKind: MonsterRelation = kind === 'march' || T >= 0.3 ? 'conflict' : T < 0.1 ? 'indifferent' : spiritual ? 'coexist' : 'wary';
  const monsters: NationTraits['monsters'] = {
    kind: monsterKind,
    label: MONSTER_LABEL[monsterKind],
    facts: [
      fact('魔物の脅威（人口加重）', T, '≥ 0.3 対立 / < 0.1 無関心', T >= 0.3 || T < 0.1),
      fact('政体が辺境伯領（魔物の脅威から生まれた）', kind === 'march' ? 1 : 0, '= 1 なら対立'),
      fact('マナを崇める・研究する国（泉の信仰・魔導の学派・魔導国・教国）', spiritual ? 1 : 0, '脅威が中程度のとき = 1 なら共存、0 なら警戒'),
      fact('尚武（人口加重）', M),
    ],
    chain: [
      `領内の魔物の脅威は ${pct(T)}${kind === 'march' ? '。国は魔物と戦う辺境伯領として生まれた' : ''}`,
      monsterKind === 'conflict' ? '→ 分類は「対立」: 魔物は日常の脅威で、戦う相手とみなされやすい（解釈）'
      : monsterKind === 'indifferent' ? '→ 分類は「無関心」: 魔物は暮らしにほとんど関わらない（解釈）'
      : monsterKind === 'coexist' ? `→ 分類は「共存」: 脅威は中程度で、国は${relKind ? RELIGION_KIND[relKind] : 'マナ'}を奉じる。魔物を排除せずに折り合う余地がある（解釈）`
      : '→ 分類は「警戒」: 脅威は中程度で、マナを崇める信仰もない（解釈）',
    ],
  };

  // ---- 魔法の使われ方
  const magicKind: MagicUse = w.crystalUse < 0.05 && w.crystalMilUse < 0.05 ? 'little' : w.crystalMilShare >= 0.45 ? 'military' : 'industry';
  const sacred = relKind === 'spring' || relKind === 'arcane';
  const magic: NationTraits['magic'] = {
    kind: magicKind,
    label: `${MAGIC_LABEL[magicKind]}${sacred ? '・信仰と結びつく' : ''}`,
    scale: w.magi,
    dependency: w.magiShare,
    sacred,
    facts: [
      fact('産業への魔石の配分の充足率', w.crystalUse, '< 0.05（軍事も）ならほとんど使わない'),
      fact('軍事への魔石の配分の充足率', w.crystalMilUse),
      fact('魔石が足りないときに軍事へ回す割合', w.crystalMilShare, '≥ 0.45 なら軍事中心', w.crystalMilShare >= 0.45),
      fact('魔導産業の規模（魔導産業の富）', w.magi),
      fact('依存度（富のうち魔導産業の割合）', w.magiShare),
      fact('魔石による戦力の上乗せ', MIL_BONUS * w.crystalMilUse),
      fact('国教がマナを崇める・研究する（泉の信仰・魔導の学派）', sacred ? 1 : 0),
    ],
    chain: [
      ...w.chain.slice(1, 3),
      `→ 分類は「${MAGIC_LABEL[magicKind]}」（魔石が足りないときの配分の比による）${sacred ? `。国教は${RELIGION_KIND[relKind!]}` : ''}`,
    ],
  };

  // ---- 保守的か革新的か: 交易量・政体・宗教の合計点（重みは仮置きで、facts に項ごとに残す）
  const kindTerm = kind === 'merchant' || kind === 'arcane' ? 0.3 : kind === 'theocracy' ? -0.3 : 0;
  const relTerm = relKind === 'arcane' ? 0.2 : relKind === 'spring' || relKind === 'war' ? -0.1 : 0;
  const score = TR + kindTerm + relTerm;
  const outlookKind: Outlook = score >= 0.5 ? 'innovative' : score <= 0.15 ? 'conservative' : 'middle';
  const outlook: NationTraits['outlook'] = {
    kind: outlookKind,
    label: OUTLOOK_LABEL[outlookKind],
    score,
    facts: [
      fact('交易の通行量（人口加重、世界最大 = 1）', TR),
      fact('政体の項（商業共和国・魔導国 +0.3 / 教国 −0.3）', kindTerm),
      fact('宗教の項（魔導の学派 +0.2 / 泉の信仰・武神 −0.1）', relTerm),
      fact('合計', score, '≥ 0.5 革新的 / ≤ 0.15 保守的', outlookKind !== 'middle'),
    ],
    chain: [
      `交易の通行量 ${TR.toFixed(2)}、政体の項 ${kindTerm >= 0 ? '+' : ''}${kindTerm}、宗教の項 ${relTerm >= 0 ? '+' : ''}${relTerm} の合計 ${score.toFixed(2)}`,
      `→ 分類は「${OUTLOOK_LABEL[outlookKind]}」。交易が多いほど外の技術や考えに触れやすい、という仮定による（重みは仮置き）`,
    ],
  };

  // ---- 近隣との関係
  const nb = new Set<number>();
  for (const i of mine) for (const l of P[i].links) if (s.owner[l.to] >= 0 && s.owner[l.to] !== id) nb.add(s.owner[l.to]);
  const list: NeighborRelation[] = [...nb].map((o) => {
    const wars = h.events.filter((e) => e.kind === 'war' && e.year <= year && e.polities.slice(0, 2).includes(id) && e.polities.slice(0, 2).includes(o));
    const lastWar = wars.length ? wars[wars.length - 1].year : NaN;
    const oRel = s.capital[o] >= 0 ? s.religion[s.capital[o]] : -1;
    const sameFaith = capRel >= 0 && capRel === oRel;
    const tradeLinks = tr.edges.filter((e) => (s.owner[e.a] === id && s.owner[e.b] === o) || (s.owner[e.a] === o && s.owner[e.b] === id)).length;
    const recent = Number.isFinite(lastWar) && year - lastWar <= RECENT_YEARS;
    const tone: NeighborTone = recent && wars.length >= 2 ? 'hostile' : recent || wars.length >= 3 ? 'tense' : sameFaith || tradeLinks > 0 ? 'friendly' : 'distant';
    return { id: o, tone, wars: wars.length, lastWar, sameFaith, tradeLinks };
  });
  const counts: Record<NeighborTone, number> = { hostile: 0, tense: 0, friendly: 0, distant: 0 };
  for (const x of list) counts[x.tone]++;
  const toneKind = (Object.keys(counts) as NeighborTone[]).reduce((a, b) => (counts[b] > counts[a] ? b : a), 'hostile');
  const neighbors: NationTraits['neighbors'] = {
    kind: list.length ? toneKind : 'distant',
    label: list.length ? `${TONE_LABEL[toneKind]}が多い（隣国 ${list.length}）` : '隣国なし',
    list,
    facts: [
      fact('隣国の数', list.length),
      fact('敵対（直近 300 年に 2 回以上の戦争）', counts.hostile),
      fact('緊張（直近 300 年に戦争、または通算 3 回以上）', counts.tense),
      fact('友好（最近の戦争がなく、同じ国教か交易路でつながる）', counts.friendly),
      fact('疎遠（そのどれでもない）', counts.distant),
    ],
    chain: list.length
      ? [`隣国 ${list.length} か国のうち 敵対 ${counts.hostile}・緊張 ${counts.tense}・友好 ${counts.friendly}・疎遠 ${counts.distant}（戦争の履歴・同じ国教・交易路の数による分類）`]
      : ['隣接する国がない'],
  };

  return { industry, food, monsters, magic, outlook, neighbors };
}

export const TONE_NAME = TONE_LABEL;
