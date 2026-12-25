/**
 * 中世上限と選択肢の一覧監査（ループ 2 P2-9・ループ 3 P2-8。歴史の計算には使わない）。
 * 技術・制度・武器（軍事の係数）・魔石・選択肢を列挙し、それぞれの解禁年・前提・計算上の効果・最大値を、
 * エンジンの定数と共有の関数から計算して出す（表と計算がずれないよう、値は手で書かない）。
 *
 * 監査の範囲（網羅の主張はこの範囲に限る）:
 *  - 登録元（AUDIT_REGISTRIES）: 特産の定義・政体・分岐点の種類・戦争の動機。各行は登録元のキー（source）を持ち、
 *    auditCoverage が登録元のすべてのキーが一覧に載っているかを照合する（未掲載があればテストが失敗する）
 *  - 式の同期: 確率・上限の式は history.ts の共有の関数（winProbability・civilWarP・secessionP・peaceBudget）を使い、
 *    境界の入力（boundary）で監査の値と実際の関数の値を並べる
 *  - 含まないもの（EXCLUDED_TECH）は一覧上の宣言。実際に探索したのは excludedTechScan の対象（語の一覧と探した文）だけで、
 *    実装全体に該当する機能がないことの証明ではない
 *
 * 再実行: `npx vitest run loopR3`（監査の網羅と境界の照合を確かめる）
 */
import {
  AXIAL_START, BRONZE_END, CIVIL_P_MAX, COLLAPSE_P_MAX, CRISIS_RATE, FRONTIER_FORT, GOAL_MULT, HISTORY_YEARS, INLAND_TRADE, IRON_START, KIND_EFFECT, KIND_NAME,
  LARGE_STATE, MAGI_TRADE, MAGI_YIELD, MARCH_MARGIN, ARCANE_MARGIN, ARCANE_DEMON_MIN, MAX_RELIGIONS, MAX_SPRING_RELIGIONS, MIL_BONUS, MOMENTUM_DECAY, MOMENTUM_MAX, MOTIVE_INFO,
  PORT_TRADE, SECESSION_P, SECESSION_P_MAX, WAR_MULT, WAR_RATIO_COEF,
  civilWarP, farmFracAt, peaceBudget, reachAt, secessionP, winProbability, type History, type MotiveKind, type PolityKind,
} from './history';
import { SPECIALTY_DEFS } from './specialties';
import type { Decision } from './factors';

export type AuditCategory = '技術' | '制度' | '軍事' | '魔石' | '選択肢' | '戦争の動機' | '含まないもの';
export interface AuditRow {
  category: AuditCategory;
  name: string;
  /** 登録元のキー（例: `specialty:iron`・`polity:kingdom`・`decision:war`・`motive:food`）。登録元のない行は省く */
  source?: string;
  /** 解禁年（最初から使えるものは 0。含まないものは null） */
  unlock: number | null;
  /** 終わる年（青銅器の動機など。なければ null） */
  until: number | null;
  /** 前提（条件） */
  prerequisite: string;
  /** 計算上の効果（式） */
  effect: string;
  /** 最大値（3000 年・最大の条件で） */
  max: string;
  /** 最大値の数（テストで定数と照合する。数でないものは null） */
  maxValue: number | null;
  /** 境界の入力での値（監査の式の値 = 実際の関数の値をテストで照合する） */
  boundary?: { input: string; value: number }[];
  /**
   * 根拠の区分（ループ 8 の P1-5）: 地球由来の知見（何に倣ったか）と、調整用の仮定（係数・閾値・式の形など、実証の値ではないもの）を分ける。
   * 架空要素（マナ・魔石・魔族と、そこから導出したもの）は earth を「架空」とする
   */
  grounds?: Grounds;
}

/**
 * 行の根拠（ループ 8 の P1-5、ループ 9 の P1-5）。
 *  - earth: 地球由来の知見（何に倣ったか）。手で書いた分類
 *  - assumption: 調整用の仮定（係数・閾値・式の形）
 *  - source: 知見の所在（文献・指定の文書）。出典の所在を示すだけで、式・係数がその文献の値であることは主張しない
 *  - check: 出典の検証の状態。'cited' = 所在を示したが式・係数との照合はしていない（手書きの対応づけ）/
 *    'spec' = ユーザーの指定の文書（docs/思想・要件.md）が根拠 / 'fictional' = 架空要素（地球の出典はない）/ 'none' = 所在を示していない
 */
export interface Grounds {
  earth: string; assumption: string; source: string; check: 'cited' | 'spec' | 'fictional' | 'none';
  /**
   * 参照先が支持するとした範囲（ループ 10 の P1-3）: 地球由来と記した主張のうち、所在を示した文献が扱う範囲（定性的な傾向・条件）。
   * 式の形・係数・閾値（assumption）はこの範囲に含めない。所在を示した範囲の対応づけで、文献の内容との照合はしていない
   */
  supports: string;
}
/** 根拠の区分と出典の扱いの注記（表の下に添える） */
export const GROUNDS_NOTE =
  '根拠の区分: 地球由来の知見の欄は手で書いた分類で、出典の欄は知見の所在（文献・指定の文書）を示す。出典の検証の状態は「所在のみ（式・係数との照合なし）」「指定の文書」「架空（出典なし）」「所在なし」の 4 つで、' +
  'どの行も、式の形・係数・閾値が文献の値であることは検証していない（調整用の仮定の欄）。' +
  '「参照先が支持するとした範囲」の欄は、地球由来と記した主張のうち文献が扱う定性的な傾向・条件の範囲を書いたもので、式・係数（調整用の仮定）はこの範囲に含めない。範囲の対応づけも手書きで、文献の該当箇所との照合はしていない。' +
  '特産は定義ごとに文献の所在を示し（SPECIALTY_SOURCES）、示せないものは「所在なし」とする（ループ 10。ループ 11 で全定義に所在を付けた）。' +
  '書誌（著者・年・題名）の照合: 照合できた文献はなく、すべて書誌未照合（記憶に基づく記載。BIBLIO_CHECK の理由を参照）。';
const CHECK_NAME: Record<Grounds['check'], string> = { cited: '所在のみ（式・係数との照合なし・書誌未照合）', spec: '指定の文書', fictional: '架空（出典なし）', none: '所在なし' };

/** 中世より後の技術（エンジンに入れない）。一覧上の宣言で、探索した対象は excludedTechScan */
export const EXCLUDED_TECH = ['火薬・火器', '蒸気機関', '活版印刷による大量出版', '近代科学（実験科学の制度）', '近代的な国民国家と常備の徴兵制'] as const;
/** 含まないものごとに探す語（実際に探索する語の一覧） */
export const EXCLUDED_TERMS: Record<(typeof EXCLUDED_TECH)[number], RegExp> = {
  '火薬・火器': /火薬|火器|銃|大砲|砲兵/,
  '蒸気機関': /蒸気機関|蒸気船|機関車/,
  '活版印刷による大量出版': /活版|印刷/,
  '近代科学（実験科学の制度）': /実験科学|科学革命/,
  '近代的な国民国家と常備の徴兵制': /国民国家|国民皆兵|徴兵制/,
};

/** 監査の登録元: 一覧に載せるべきキーの一覧（エンジンの定義から作る） */
export const DECISION_KINDS: readonly Decision['kind'][] = ['war', 'civilwar', 'secession'];
export function auditRegistries(): Record<string, string[]> {
  return {
    specialty: SPECIALTY_DEFS.map((d) => `specialty:${d.id}`),
    polity: (Object.keys(KIND_EFFECT) as PolityKind[]).map((k) => `polity:${k}`),
    decision: DECISION_KINDS.map((k) => `decision:${k}`),
    motive: (Object.keys(MOTIVE_INFO) as MotiveKind[]).map((k) => `motive:${k}`),
  };
}

const r2 = (v: number) => Math.round(v * 1000) / 1000;

export function medievalAudit(): AuditRow[] {
  const Y = HISTORY_YEARS;
  const rows: AuditRow[] = [];
  const row = (r: AuditRow) => rows.push(r);

  // ---- 技術（年で連続に伸びる能力と、年で区切る技術）
  const reachMax = reachAt(Y) * 1.6;
  row({ category: '技術', name: '統治の到達範囲（道路・騎馬・行政）', unlock: 0, until: null, prerequisite: 'なし（年で連続に伸びる）',
    effect: `到達範囲 = (40 + 80 × smoothstep(0, ${Y}, 年)) 日 × (1 + 0.6 × smoothstep(0, 3, 富))`, max: `${r2(reachAt(0))} 日 → ${r2(reachAt(Y))} 日（富で最大 ${r2(reachMax)} 日）`, maxValue: reachMax,
    boundary: [{ input: '年 0・富 0', value: reachAt(0) }, { input: `年 ${Y}・富 0`, value: reachAt(Y) }] });
  const farmMax = farmFracAt(Y) * (1 + MAGI_YIELD);
  row({ category: '技術', name: '農法・道具の改良', unlock: 0, until: null, prerequisite: '農耕の民が住む州',
    effect: `農耕で実現できる人口 = (収容力 − 灌漑地の塩分で減る分) × (大噴火の後の 10 年だけ、冷え込みで減る分を引く) × (0.015 + 0.135 × smoothstep(0, ${Y}, 年)) × (1 + 魔導産業 ${MAGI_YIELD} × 稼働度)`, max: `収容力の ${r2(farmFracAt(0))} → ${r2(farmFracAt(Y))}（魔導産業で最大 ${r2(farmMax)}）`, maxValue: farmMax,
    boundary: [{ input: '年 0', value: farmFracAt(0) }, { input: `年 ${Y}`, value: farmFracAt(Y) }] });
  row({ category: '技術', name: '青銅器（銅・錫を求める戦争の動機）', unlock: 0, until: BRONZE_END, prerequisite: `領内に銅か錫がない（${BRONZE_END} 年まで）`,
    effect: '資源の動機の候補に銅・錫の鉱床の州を入れる', max: `${BRONZE_END} 年で終わる`, maxValue: BRONZE_END });
  row({ category: '技術', name: '製鉄（鉄を求める戦争の動機）', unlock: IRON_START, until: null, prerequisite: `領内に鉄がない（${IRON_START} 年から）`,
    effect: '資源の動機の候補に鉄の鉱床の州を入れる', max: '—', maxValue: IRON_START });
  row({ category: '技術', name: '普遍宗教（枢軸時代）', unlock: AXIAL_START, until: null, prerequisite: '交易の通行量 > 0.5 かつ人口が国家形成規模の 1.5 倍を超える州',
    effect: '新しい宗教が生まれうる（1 ターンの確率 0.005〜0.01）', max: `宗教の上限 ${MAX_RELIGIONS}（泉の信仰は ${MAX_SPRING_RELIGIONS}）`, maxValue: MAX_RELIGIONS });
  // 特産は登録元（SPECIALTY_DEFS）のすべての定義を載せる（技術・発明で解禁するものに限らない）
  for (const d of SPECIALTY_DEFS) {
    const a = d.access;
    const source = `specialty:${d.id}`;
    const effect = '産物として数え始める（生産代理指数 = 環境適性 × 人口' + (d.market ? ' × 交易路の係数）' : '）');
    if (a.type === 'tech') row({ category: '技術', source, name: `特産: ${d.name}（${a.why}）`, unlock: a.from, until: null, prerequisite: `${a.from} 年から、人が住む州`, effect, max: '—', maxValue: a.from });
    else if (a.type === 'invention') row({ category: '技術', source, name: `特産: ${d.name}（${a.why.replace(/（.*$/, '')}）`, unlock: a.after, until: null, prerequisite: `${a.after} 年以降、その年までに人が住んでいた最も適した州で発明`, effect: `発明の地から約 ${a.kmPerYear} km/年で伝わる`, max: `伝わる速さ ${a.kmPerYear} km/年`, maxValue: a.kmPerYear });
    else if (a.type === 'domesticated') row({ category: '技術', source, name: `特産: ${d.name}（栽培化・家畜化）`, unlock: 0, until: null, prerequisite: '農耕の伝統ごとに、最も早く人が住んだ適地で栽培化', effect: `${effect}。伝播で広がる`, max: '—', maxValue: null });
    else row({ category: '技術', source, name: `特産: ${d.name}（採集・特別な技術なし）`, unlock: 0, until: null, prerequisite: '人が住む州', effect, max: '—', maxValue: null });
  }

  // ---- 制度（政体ごとの係数）
  const cond: Record<PolityKind, string> = {
    kingdom: '既定（ほかの候補の条件を満たさない）',
    theocracy: '聖地（マナの泉）か宗教が生まれた州',
    horde: '遊牧適地',
    march: `尚武 +${MARCH_MARGIN.martial}・要害 +${MARCH_MARGIN.fortress}（世界の定住地の平均より）、または遊牧の州との越えやすい境（砦の係数 ${FRONTIER_FORT}）`,
    merchant: `大河の河口の港、河口のない港の交易量 > ${PORT_TRADE}、または内陸の水運の州の交易量 > ${INLAND_TRADE}`,
    arcane: `魔導適性 +${ARCANE_MARGIN}（世界の定住地の平均より）かつ州か隣の州に掘れる魔石の鉱床、または住民 1 人あたりの魔族の魔法 ≥ ${ARCANE_DEMON_MIN}`,
  };
  for (const k of Object.keys(KIND_EFFECT) as PolityKind[]) {
    const e = KIND_EFFECT[k];
    const parts = [
      e.levy !== 1 ? `徴兵 ×${e.levy}` : '', e.defense ? `防衛力 × (1 + ${e.defense} × 尚武か砦)` : '',
      e.trade !== 1 ? `交易の富 ×${e.trade}` : '', e.portTrade !== 1 ? `沿岸・河口（内陸の水運なら川・湖）の交易の富 ×${e.portTrade}` : '', e.magi !== 1 ? `魔導産業の富 ×${e.magi}` : '',
    ].filter(Boolean);
    const mx = Math.max(e.levy, 1 + e.defense, e.trade, e.portTrade, e.magi);
    row({ category: '制度', source: `polity:${k}`, name: `政体: ${KIND_NAME[k]}`, unlock: 0, until: null, prerequisite: cond[k], effect: parts.length ? parts.join('、') : '係数はすべて 1（ほかの処理で表す）', max: `最大の係数 ×${r2(mx)}`, maxValue: mx });
  }

  // ---- 軍事（武器・兵站の係数）。式は共有の関数・定数
  row({ category: '軍事', name: '勝利確率', unlock: 0, until: null, prerequisite: '開戦', effect: '兵力比² / (1 + 兵力比²)', max: `1 未満（兵力比 3 で ${r2(winProbability(3))}）`, maxValue: 1,
    boundary: [{ input: '兵力比 1.1（開戦の下限）', value: winProbability(1.1) }, { input: '兵力比 3', value: winProbability(3) }] });
  row({ category: '軍事', name: '征服の勢い', unlock: 0, until: null, prerequisite: '勝つたびに +0.2 + 0.06 × √取った州', effect: `兵力 × (1 + 勢い)、10 年ごとに ×${MOMENTUM_DECAY}`, max: `勢い ${MOMENTUM_MAX}（兵力 ×${1 + MOMENTUM_MAX}）`, maxValue: MOMENTUM_MAX });
  const goalMax = Math.max(...Object.values(GOAL_MULT));
  row({ category: '軍事', name: '講和で取れる州の上限', unlock: 0, until: null, prerequisite: '勝利', effect: 'max(1, round((1 + 1.6 × log2 兵力比) × 目的の倍率 × (1 + 0.5 × 勢い)))。兵站の届く州だけ', max: `目的の倍率の最大 ${goalMax}`, maxValue: goalMax,
    boundary: [{ input: '兵力比 1.1・資源・勢い 0', value: peaceBudget(1.1, 'resource', 0) }, { input: `兵力比 8・征服・勢い ${MOMENTUM_MAX}`, value: peaceBudget(8, 'conquest', MOMENTUM_MAX) }] });
  row({ category: '軍事', name: '局地的な兵力比の係数', unlock: 0, until: null, prerequisite: '開戦の判定・戦争',
    effect: `障壁 1 + ${WAR_RATIO_COEF.barrier} × 障壁、砦 1 + ${WAR_RATIO_COEF.fortress} × 砦、加勢国の兵力 × ${WAR_RATIO_COEF.ally}、兵站 exp(−距離 / (到達範囲 × ${WAR_RATIO_COEF.reachAtk}))、戦時中 ×${WAR_RATIO_COEF.atWar}`, max: `加勢 ×${WAR_RATIO_COEF.ally}`, maxValue: WAR_RATIO_COEF.ally });
  row({ category: '軍事', name: '王位継承の危機', unlock: 0, until: null, prerequisite: `危機の発生（1 ターン ${CRISIS_RATE}）`, effect: `防衛力 ×${WAR_RATIO_COEF.crisis}（20 年）`, max: `×${WAR_RATIO_COEF.crisis}`, maxValue: WAR_RATIO_COEF.crisis });

  // ---- 魔石（架空の要素）
  row({ category: '魔石', name: '魔石による戦力の上乗せ率', unlock: 0, until: null, prerequisite: '軍事に回した魔石', effect: `戦力 = 基礎戦力 × (1 + ${MIL_BONUS} × 軍事への配分の充足率)。戦時は消費 ×${WAR_MULT}`, max: `+${MIL_BONUS * 100}%（総戦力に占める魔石分は最大 ${r2(MIL_BONUS / (1 + MIL_BONUS))}）`, maxValue: MIL_BONUS });
  row({ category: '魔石', name: '魔導産業', unlock: 0, until: null, prerequisite: '魔導適性 × 産業への配分の充足率', effect: `人口 ×(1 + ${MAGI_YIELD} × 稼働度)、富 = ${MAGI_TRADE} × 稼働度 × (0.3 + 0.7 × 通行量)`, max: `人口 ×${1 + MAGI_YIELD}・富 ${MAGI_TRADE}`, maxValue: MAGI_YIELD });

  // ---- 選択肢（分岐点のカード）。確率は共有の関数で、境界の入力の値を並べる
  row({ category: '選択肢', source: 'decision:war', name: '開戦するか（war）', unlock: 0, until: null, prerequisite: '動機の重み ≥ 0.4・兵力比 ≥ 1.1',
    effect: '共通因果ごとに 1 枚（最大 4 枚）+「開戦しない」。確率 = ロジスティック(圧力) × smoothstep(1.1, 1.9, 兵力比) × (同じ国教なら 0.55)', max: '開戦の確率 < 1', maxValue: 1 });
  row({ category: '選択肢', source: 'decision:civilwar', name: '継承争いが内戦になるか（civilwar）', unlock: 0, until: null, prerequisite: `州数 ≥ ${LARGE_STATE} の国の継承の危機`,
    effect: '「内戦で国が割れる」/「継承が収まる」。確率 = 0.1 + 0.6 × 広げすぎ + 0.4 × 征服地 (+0.1) + 0.2 × 世代交代', max: `${CIVIL_P_MAX}・分立は最大 5 勢力`, maxValue: CIVIL_P_MAX,
    boundary: [{ input: '広げすぎ 0・征服地 0・勢い 1・世代交代 0', value: civilWarP(0, 0, 1, 0) }, { input: '広げすぎ 1・征服地 1・勢い 0・世代交代 1（上限に当たる）', value: civilWarP(1, 1, 0, 1) }] });
  row({ category: '選択肢', source: 'decision:secession', name: '地方が独立するか（secession）', unlock: 0, until: null, prerequisite: '遠すぎる州・異民族の州・征服地の反乱の候補',
    effect: `「独立する」/「統治が保たれる」。確率 = 基準 ${SECESSION_P} + 征服地の反乱 0.2 + 継承の危機 0.15`, max: `上限 ${SECESSION_P_MAX}（式の最大は ${r2(secessionP(true, true))} で、上限には届かない）`, maxValue: SECESSION_P_MAX,
    boundary: [{ input: '反乱なし・危機なし', value: secessionP(false, false) }, { input: '反乱あり・危機あり（式の最大）', value: secessionP(true, true) }] });
  row({ category: '選択肢', name: '中央崩壊（分岐点のカードなし）', unlock: 0, until: null, prerequisite: '首都を失い、残りが 6 州以上', effect: '確率 = 0.2 + 0.4 × 広げすぎ + 0.3 × 征服地 (+0.3 危機)', max: `${COLLAPSE_P_MAX}`, maxValue: COLLAPSE_P_MAX });

  // ---- 戦争の動機（登録元: MOTIVE_INFO）
  for (const k of Object.keys(MOTIVE_INFO) as MotiveKind[]) {
    row({ category: '戦争の動機', source: `motive:${k}`, name: `動機: ${MOTIVE_INFO[k].name}`, unlock: 0, until: null, prerequisite: '動機ごとの地理・資源・信仰の条件（年代記の計算値）', effect: `講和の目的の倍率 ×${GOAL_MULT[k]}`, max: `×${GOAL_MULT[k]}`, maxValue: GOAL_MULT[k] });
  }

  for (const t of EXCLUDED_TECH) row({ category: '含まないもの', name: t, unlock: null, until: null, prerequisite: '一覧上の宣言（実装全体の証明ではない）', effect: `計算に入れていない（中世上限）。探索した語: ${EXCLUDED_TERMS[t].source}（探した対象は excludedTechScan と implementationTechScan）`, max: '—', maxValue: null });
  for (const r of rows) r.grounds = groundsOf(r);
  return rows;
}

const FICTIONAL = '架空（マナ・魔石・魔族とその導出。docs/思想・要件.md の「架空要素の範囲」）';
/**
 * 知見の所在（ループ 9 の P1-5）。行の地球由来の知見の分類ごとに、参照した文献（著者・題・年）を示す。
 * 所在を示すだけで、式・係数・閾値がその文献の値であることは主張しない（check = 'cited'）
 */
export const EARTH_SOURCES: Record<string, string> = {
  reach: 'F. Braudel『地中海』（La Méditerranée et le monde méditerranéen à l\'époque de Philippe II, 1949）第 1 部「距離、第一の敵」',
  farming: 'E. Boserup, The Conditions of Agricultural Growth (1965)',
  bronze: 'K. Kristiansen & T. B. Larsson, The Rise of Bronze Age Society (2005)',
  iron: 'T. A. Wertime & J. D. Muhly (eds.), The Coming of the Age of Iron (1980)',
  axial: 'K. Jaspers, Vom Ursprung und Ziel der Geschichte (1949)（枢軸時代）',
  lanchester: 'F. W. Lanchester, Aircraft in Warfare: The Dawn of the Fourth Arm (1916)（二乗則）',
  bandwagon: 'S. M. Walt, The Origins of Alliances (1987)（バンドワゴン）',
  bargaining: 'J. D. Fearon, "Rationalist Explanations for War", International Organization 49(3), 1995',
  defense: 'C. von Clausewitz, Vom Kriege (1832) 第 6 篇（防御）',
  succession: 'A. Kokkonen & A. Sundell, "Delivering Stability: Primogeniture and Autocratic Survival in European Monarchies 1000–1800", American Political Science Review 108(2), 2014',
  polity: 'C. Tilly, Coercion, Capital, and European States, AD 990–1990 (1990)',
  warCauses: 'J. S. Levy & W. R. Thompson, Causes of War (2010)',
  decline: 'P. Turchin & S. A. Nefedov, Secular Cycles (2009)／P. Kennedy, The Rise and Fall of the Great Powers (1987)（広げすぎ）',
  spec: 'docs/思想・要件.md（ユーザー指定: 時代の上限は中世まで）',
};

/**
 * 特産の定義ごとの知見の所在（ループ 10 の P1-3）。所在を示せた定義は文献（著者・題・年）と、その文献が支持するとした範囲（定性的な産地の条件）を持つ。
 * 示せない定義は null（表では「所在なし」）。架空の特産（マナ由来）は載せない。所在を示すだけで、適性の区間・係数が文献の値であることは主張しない
 */
const ECOCROP = 'FAO, ECOCROP database（作物ごとの気温・降水・土壌の生育範囲）';
const CROP_SCOPE = '作物の生育に適した気温・降水・土壌の定性的な範囲';
const ORE = 'L. Robb, Introduction to Ore-Forming Processes (2005)';
export const SPECIALTY_SOURCES: Record<string, { source: string; supports: string } | null> = {
  rice: { source: ECOCROP, supports: CROP_SCOPE }, wheat: { source: ECOCROP, supports: CROP_SCOPE }, barley: { source: ECOCROP, supports: CROP_SCOPE },
  rye: { source: ECOCROP, supports: CROP_SCOPE }, millet: { source: ECOCROP, supports: CROP_SCOPE }, onion: { source: ECOCROP, supports: CROP_SCOPE },
  grape: { source: ECOCROP, supports: CROP_SCOPE }, olive: { source: ECOCROP, supports: CROP_SCOPE }, tea: { source: ECOCROP, supports: CROP_SCOPE },
  citrus: { source: ECOCROP, supports: CROP_SCOPE }, cotton: { source: ECOCROP, supports: CROP_SCOPE }, flax: { source: ECOCROP, supports: CROP_SCOPE },
  sugarcane: { source: ECOCROP, supports: CROP_SCOPE }, date: { source: ECOCROP, supports: CROP_SCOPE }, spice: { source: ECOCROP, supports: `${CROP_SCOPE}（胡椒）` },
  wool: { source: 'A. M. Khazanov, Nomads and the Outside World (1984)', supports: '乾燥した草原・高地での牧畜（羊）の立地' },
  horse: { source: 'A. M. Khazanov, Nomads and the Outside World (1984)', supports: '草原の遊牧と馬の飼養の立地' },
  cheese: { source: 'P. S. Kindstedt, Cheese and Culture (2012)', supports: '冷涼湿潤な牧草地の酪農と、乳の保存としてのチーズ' },
  fur: { source: 'J. Martin, Treasure of the Land of Darkness: The Fur Trade and Its Significance for Medieval Russia (1986)', supports: '北方の森の毛皮獣と中世の毛皮交易' },
  honey: { source: 'E. Crane, The World History of Beekeeping and Honey Hunting (1999)', supports: '温帯の森・野での蜂蜜と蜜蝋の採取' },
  timber: { source: 'J. Perlin, A Forest Journey: The Role of Wood in the Development of Civilization (1989)', supports: '森林からの木材の供給と利用' },
  cod: { source: 'M. Kurlansky, Cod: A Biography of the Fish That Changed the World (1997)', supports: '冷たい大陸棚の海のタラ漁' },
  herring: { source: 'B. Poulsen, Dutch Herring: An Environmental History, c. 1600–1860 (2008)', supports: '北の大陸棚の海のニシン漁' },
  // ループ 11 の P1-3: 所在なしだった 5 定義に文献の所在を付けた（書誌は未照合。BIBLIO_CHECK）
  sardine: { source: 'D. H. Cushing, Climate and Fisheries (1982)', supports: '寒流・湧昇の影響を受ける海でのイワシ類の資源（湧昇・栄養塩は計算していない）' },
  tuna: { source: 'B. A. Block & E. D. Stevens (eds.), Tuna: Physiology, Ecology, and Evolution (2001)', supports: 'マグロ・カツオ類の暖かい海への回遊と水温の選好（回遊そのものは計算していない）' },
  oyster: { source: 'M. Kurlansky, The Big Oyster: History on the Half Shell (2006)', supports: '河口・浅い湾の牡蠣床と、その利用（栄養塩は計算していない）' },
  pearl: { source: 'R. A. Donkin, Beyond Price: Pearls and Pearl-Fishing: Origins to the Age of Discoveries (1998)', supports: '暖かい浅い海での真珠貝の採取と前近代の真珠の交易' },
  seasalt: { source: 'R. P. Multhauf, Neptune\'s Gift: A History of Common Salt (1978)', supports: '日差しの強い乾いた海岸での海水の天日製塩' },
  rocksalt: { source: 'R. P. Multhauf, Neptune\'s Gift: A History of Common Salt (1978)', supports: '岩塩の採掘と塩の供給' },
  copper: { source: ORE, supports: '鉱床の典型的な成因（沈み込み帯の火山弧の斑岩銅鉱床）' },
  gold: { source: ORE, supports: '鉱床の典型的な成因（熱水鉱脈・造山帯）' },
  silver: { source: ORE, supports: '鉱床の典型的な成因（浅熱水性鉱床での金・銅との随伴）' },
  iron: { source: ORE, supports: '鉱床の典型的な成因（古い大陸の縞状鉄鉱層）' },
  tin: { source: ORE, supports: '鉱床の典型的な成因（衝突帯の花崗岩に伴う錫鉱床）' },
  coal: { source: 'L. Thomas, Coal Geology (2nd ed., 2013)', supports: '石炭の成因（湿潤な低地の泥炭が沈降盆地に埋没）。燃料として使い始める年は含まない（仮定）' },
  sulfur: { source: 'H. Sigurdsson (ed.), Encyclopedia of Volcanoes (2000)', supports: '火山の噴気孔での硫黄の昇華と、溶岩の急冷による黒曜石の成因' },
  marble: { source: 'J. D. Winter, Principles of Igneous and Metamorphic Petrology (2nd ed., 2010)', supports: '大理石の成因（石灰岩の変成作用）' },
  ironware: { source: 'V. F. Buchwald, Iron and Steel in Ancient Times (2005)', supports: '鉄鉱石と木炭による製鉄・鍛冶' },
  silk: { source: 'S. Vainker, Chinese Silk: A Cultural History (2004)', supports: '養蚕と絹の技術の起源と伝播（伝わる速さは含まない）' },
  porcelain: { source: 'R. Kerr & N. Wood, Science and Civilisation in China, Vol. 5 Part XII: Ceramic Technology (2004)', supports: '白い粘土（カオリン）と高温の窯による磁器の技術（伝わる速さは含まない）' },
};
/**
 * 複合定義の主張ごとの支持（ループ 12 の P1-3）: 名前に 2 つ以上の産物・利用を並べた定義（「牡蠣と海藻」など）は、
 * 定義全体に 1 つの文献を付けると、文献が扱わない側の主張まで支持されたように見える。主張ごとに、支持するとした文献の範囲か
 * 「所在なし」（source = null）を書く。範囲の対応づけは手書きで、文献の該当箇所との照合はしていない（書誌も未照合。BIBLIO_CHECK）
 */
export const COMPOSITE_SPECIALTY_CLAIMS: readonly { id: string; claims: readonly { claim: string; source: string | null; supports: string }[] }[] = [
  { id: 'oyster', claims: [
    { claim: '牡蠣', source: 'M. Kurlansky, The Big Oyster: History on the Half Shell (2006)', supports: '河口・浅い湾の牡蠣床と、その利用' },
    { claim: '海藻', source: null, supports: '' },
  ] },
  { id: 'sulfur', claims: [
    { claim: '硫黄', source: 'H. Sigurdsson (ed.), Encyclopedia of Volcanoes (2000)', supports: '火山の噴気孔での硫黄の昇華' },
    { claim: '黒曜石', source: 'H. Sigurdsson (ed.), Encyclopedia of Volcanoes (2000)', supports: '溶岩の急冷による黒曜石の成因' },
  ] },
  { id: 'grape', claims: [
    { claim: 'ブドウ（栽培の気候）', source: 'FAO, ECOCROP database（作物ごとの気温・降水・土壌の生育範囲）', supports: '作物の生育に適した気温・降水・土壌の定性的な範囲' },
    { claim: 'ワイン（醸造・利用）', source: null, supports: '' },
  ] },
  { id: 'olive', claims: [
    { claim: 'オリーブ（栽培の気候）', source: 'FAO, ECOCROP database（作物ごとの気温・降水・土壌の生育範囲）', supports: '作物の生育に適した気温・降水・土壌の定性的な範囲' },
    { claim: '油（搾油・利用）', source: null, supports: '' },
  ] },
  { id: 'flax', claims: [
    { claim: '亜麻（栽培の気候）', source: 'FAO, ECOCROP database（作物ごとの気温・降水・土壌の生育範囲）', supports: '作物の生育に適した気温・降水・土壌の定性的な範囲' },
    { claim: '亜麻布（製織）', source: null, supports: '' },
  ] },
  { id: 'sugarcane', claims: [
    { claim: 'サトウキビ（栽培の気候）', source: 'FAO, ECOCROP database（作物ごとの気温・降水・土壌の生育範囲）', supports: '作物の生育に適した気温・降水・土壌の定性的な範囲' },
    { claim: '砂糖（製糖）', source: null, supports: '' },
  ] },
  { id: 'cheese', claims: [
    { claim: 'チーズ', source: 'P. S. Kindstedt, Cheese and Culture (2012)', supports: '冷涼湿潤な牧草地の酪農と、乳の保存としてのチーズ' },
    { claim: 'バター', source: null, supports: '' },
  ] },
  { id: 'honey', claims: [
    { claim: '蜂蜜', source: 'E. Crane, The World History of Beekeeping and Honey Hunting (1999)', supports: '温帯の森・野での蜂蜜の採取' },
    { claim: '蜜蝋', source: 'E. Crane, The World History of Beekeeping and Honey Hunting (1999)', supports: '蜜蝋の採取' },
  ] },
  { id: 'ironware', claims: [
    { claim: '鉄器（製鉄・鍛冶）', source: 'V. F. Buchwald, Iron and Steel in Ancient Times (2005)', supports: '鉄鉱石と木炭による製鉄・鍛冶' },
    { claim: '刀剣（武具の産地）', source: null, supports: '' },
  ] },
];
/**
 * 中世上限の、語句の探索とは別の確認範囲（ループ 12 の P1-3）。語句の探索（excludedTechScan・implementationTechScan）が 0 件でも、
 * 実装・表示の全体が中世以内であることの証明ではないので、何を確かめ、何を確かめていないかを書く
 */
export const MEDIEVAL_IMPLEMENTATION_SCOPE =
  '中世上限の確認範囲（語句の探索とは別）: (実装) 監査表は、特産・政体・選択肢・動機の登録元（auditRegistries）をすべて行にし（auditCoverage で登録元との漏れを照合）、ほかに手で加えた行（技術の時代・魔石など）とあわせて解禁の年・前提・計算上の効果・最大値を一覧にする。登録元のない計算（戦争の兵力・人口の式など）は監査表の行に含まれず、語句の探索だけが対象。' +
  '解禁の年は、鉄器・磁器・絹など中世以前の地球の技術に対応づけたもの（対応づけは手書き）。歴史の計算の出来事の種類は年代記の種類（建国・戦争・服属・内戦・独立・中央崩壊・遷都・滅亡・農耕・民族・宗教・改宗・飢饉・枯渇・衰退・外洋の航路（発見・交易・植民・初接触の人口減少・漂着）・大噴火・疫病の大流行）に限り、それ以外の種類の出来事は計算していない（題と段の検査で UNMODELED_RECORD_TERMS を外す）。' +
  '(表示) 年代記の題・段・計算値のラベル、人物、地名、首都、遺跡の文を監査で生成して語を探す。AI の物語・返答は禁止語の検査（ai/common.ts）で別に扱い、創作の欄として表示する。' +
  '確認していないもの: 画面の部品が実行時に組み立てる文の全件、語を使わずに近代的な制度・技術を表す文（言い換え）、選択ありの歴史の全分岐、指定のシード以外の世界。登録元にない効果（係数の組み合わせが結果として近代的な規模の国家・人口を生む）は、分布の統計（distributionStats）で国の数・規模を見るだけで、中世の水準との定量的な照合はしていない。';
/**
 * 書誌の照合の状態（ループ 11 の P1-3）。EARTH_SOURCES・SPECIALTY_SOURCES の文献の著者・年・題名を、書誌データベース・出版社の頁で照合したか。
 * 照合できた文献は verified に入れる。今回（2026-12-17）は、実行環境から Web の頁の取得が許可されず（取得の権限で拒否）、照合できた文献はない。
 * 書誌はいずれも記憶に基づく記載で、著者・年・題名の正確さと、本文の該当箇所は確かめていない
 */
export const BIBLIO_CHECK: { status: 'unverified' | 'partial' | 'verified'; verified: readonly string[]; reason: string; date: string } = {
  status: 'unverified',
  verified: [],
  reason: '実行環境から書誌データベース・出版社の頁の取得が許可されず（ループ 11: Web の取得の権限で拒否。ループ 12: Web 検索の権限が与えられず、Web 取得の代理（34 件を Open Library・Crossref で引く指示）も取得の権限で拒否）、著者・年・題名を照合できなかった。記載は記憶に基づく。本文の該当箇所も照合していない',
  date: '2026-12-17',
};
const SUPPORTS = '地球由来の知見の欄に書いた定性的な傾向・類型（式の形・係数・閾値は含まない）';
const G = (earth: string, assumption: string, src: keyof typeof EARTH_SOURCES): Grounds => ({ earth, assumption, source: EARTH_SOURCES[src], check: src === 'spec' ? 'spec' : 'cited', supports: src === 'spec' ? '時代の上限（ユーザー指定）' : SUPPORTS });
const GF = (assumption: string): Grounds => ({ earth: FICTIONAL, assumption, source: 'docs/思想・要件.md の「架空要素の範囲」（ユーザー確認待ち）', check: 'fictional', supports: '—（架空要素。地球の文献の支持はない）' });

/** 行ごとの根拠の区分（地球由来の知見 / 調整用の仮定 / 知見の所在 / 出典の検証の状態）。区分は手で書いた対応で、出典の照合ではない */
export function groundsOf(r: AuditRow): Grounds {
  const n = r.name;
  if (r.category === '含まないもの') return G('中世上限（ユーザー指定の時代の上限）', '—', 'spec');
  if (r.source?.startsWith('specialty:')) {
    const d = SPECIALTY_DEFS.find((x) => `specialty:${x.id}` === r.source);
    if (d?.basis === 'mana') return GF('産物の存在そのものと、適性の閾値・係数（関数の境界値）は仮定');
    const earth = '地球の産地の条件（気候・地質・植生・技術の伝播）。各定義の要約と利用の理由に書いたもの';
    const assumption = '適性の区間・係数（台形関数の境界値）と伝播の速さ・解禁の年は調整用の仮定';
    const src = d ? SPECIALTY_SOURCES[d.id] : null;
    // ループ 12 の P1-3: 複合定義（牡蠣と海藻など）は、主張ごとに支持する文献の範囲を分けて書く（支持のない主張は「所在なし」）
    const comp = d ? COMPOSITE_SPECIALTY_CLAIMS.find((x) => x.id === d.id) : undefined;
    const supports = src && comp ? `${src.supports}。主張ごとの支持: ${comp.claims.map((x) => `${x.claim} → ${x.source === null ? '所在なし（支持する文献を示していない）' : `${x.source === src.source ? '同上の文献' : x.source}が支持するとした範囲「${x.supports}」`}`).join('／')}` : src?.supports ?? '';
    return src
      ? { earth, assumption, source: src.source, check: 'cited', supports }
      : { earth, assumption, source: '所在なし（この定義の文献の所在を示していない）', check: 'none', supports: '—（所在なし。地球由来とした条件は要約に書いた一般的な知見で、文献で裏づけていない）' };
  }
  if (r.source?.startsWith('polity:')) {
    return r.source === 'polity:arcane'
      ? GF('判定の差 +0.4・係数（徴兵 ×0.85・魔導産業 ×1.3）は仮置き')
      : G('中世の政体の類型（王国・神権政・辺境の軍事領・遊牧国家・商業都市国家）に倣う', '判定の閾値と係数（徴兵・防衛・交易の倍率）は仮置き', 'polity');
  }
  if (r.source?.startsWith('motive:')) return G('戦争原因の類型（資源・安全保障・宗教・領土回復など）に倣う', '講和の目的の倍率は仮定', 'warCauses');
  if (r.source?.startsWith('decision:') || r.category === '選択肢') return G('開戦・内戦・独立・崩壊の要因（動機・兵力差・広げすぎ・征服地・継承の危機）は地球の歴史の議論に倣う', '確率の式の形と係数・上限は調整用の仮定（実証の係数ではない）', 'decline');
  if (r.category === '魔石') return GF('上乗せ率・消費の倍率・富の係数は仮定');
  const table: Record<string, Grounds> = {
    '統治の到達範囲': G('前近代の統治は交通の日数で届く範囲に限られる（道路・騎馬・使者）', '40 → 120 日・富で最大 ×1.6・smoothstep の形は調整用の仮定', 'reach'),
    '農法・道具の改良': G('前近代の農業生産は収容力の一部しか実現せず、農法・道具の改良で漸進的に伸びる', '実現率 0.015 → 0.15 と魔導産業の上乗せは仮定', 'farming'),
    '青銅器': G('青銅器時代の銅・錫の需要と遠距離の入手', `終わる年 ${BRONZE_END} は時間軸を合わせた仮定`, 'bronze'),
    '製鉄': G('製鉄の普及で鉄の産地が求められる', `始まる年 ${IRON_START} は時間軸を合わせた仮定`, 'iron'),
    '普遍宗教': G('枢軸時代（交易と都市化の進んだ地域で普遍宗教が成立）', '通行量 0.5・人口 1.5 倍・確率 0.005〜0.01・宗教の上限数は仮定', 'axial'),
    '勝利確率': G('兵力差が勝敗を左右する（ランチェスターの二乗則の形を借りる）', '兵力比² / (1 + 兵力比²) の形の採用そのものがモデルの仮定（実証の係数ではない）', 'lanchester'),
    '征服の勢い': G('勝利による威信と周辺の追従（バンドワゴン）', '+0.2 + 0.06 × √州・減衰・上限は仮定', 'bandwagon'),
    '講和で取れる州の上限': G('講和の割譲は戦力差と戦争目的による', '式の形と目的の倍率は仮定', 'bargaining'),
    '局地的な兵力比の係数': G('地形の障壁・城塞・兵站の距離・同盟の加勢が防衛を有利にする', `係数（障壁 ${WAR_RATIO_COEF.barrier}・砦 ${WAR_RATIO_COEF.fortress}・加勢 ${WAR_RATIO_COEF.ally}・兵站 ${WAR_RATIO_COEF.reachAtk}・戦時中 ${WAR_RATIO_COEF.atWar}）は調整用の仮定`, 'defense'),
    '王位継承の危機': G('継承の危機は中世国家の弱体化の主因（継承戦争）', `防衛力 ×${WAR_RATIO_COEF.crisis}・発生率 ${CRISIS_RATE}・期間 20 年は調整用の仮定で、実証的な根拠はない`, 'succession'),
  };
  const hit = Object.keys(table).find((k) => n.includes(k));
  return hit ? table[hit] : { earth: '（未分類）', assumption: '（未分類）', source: '—', check: 'none', supports: '—' };
}

/**
 * 実装と表示の文の探索（ループ 8 の P1-5）: 含まないもの（EXCLUDED_TERMS）と計算していない種類の出来事の語を、
 * 実装のソース（文字列・コメントを含む全行）と、生成した表示の文（年代記・人物・地名・首都・遺跡など）から探す。
 * 否定・除外の文脈（計算していない・含まない・中世まで など）の行と、中世に存在した技術（木版印刷）の行は許可し、理由を残す。
 * ソースの読み込みは呼び出し側（テスト）が行う（ブラウザの実行時にはファイルを読まない）
 */
export const IMPLEMENTATION_ALLOW: { re: RegExp; path?: RegExp; reason: string }[] = [
  { re: /計算していない|計算に入れていない|含まない|入れない|書かない|未実装|中世上限|中世の上限|中世まで|技術は中世|ではない|EXCLUDED|UNMODELED|禁止/, reason: '否定・除外の文脈（含まないものの宣言・禁止語の一覧・注記）' },
  { re: /^\s*'[^']+': \/.*\/,?\s*$/, path: /medievalAudit\.ts$/, reason: '含まないものの探索語の定義（EXCLUDED_TERMS）' },
  { re: /id: 'E04'/, path: /factorCatalog\.ts$/, reason: '要因の目録（docs/factors-100.md の候補の一覧）の未実装の候補。計算・分岐点のカードでは使っていない（噴出孔の移動・地震は未実装）' },
  { re: /木版印刷/, reason: '木版印刷は中世（8 世紀頃）に存在した技術で、中世上限の内側' },
];
export function implementationTechScan(files: readonly { path: string; text: string }[], display: readonly { where: string; text: string }[] = []): {
  files: number; lines: number; displayTexts: number;
  hits: { term: string; where: string; text: string }[];
  allowed: { term: string; where: string; reason: string }[];
} {
  const terms: { term: string; re: RegExp }[] = [...EXCLUDED_TECH.map((t) => ({ term: t, re: EXCLUDED_TERMS[t] })), { term: '計算していない出来事（病名・災害）', re: /伝染病|黒死病|ペスト|天然痘|地震|津波|隕石/ }];
  const hits: { term: string; where: string; text: string }[] = [];
  const allowed: { term: string; where: string; reason: string }[] = [];
  let lines = 0;
  const check = (where: string, text: string, path = '') => {
    for (const t of terms) {
      if (!t.re.test(text)) continue;
      const ok = IMPLEMENTATION_ALLOW.find((a) => a.re.test(text) && (!a.path || a.path.test(path)));
      if (ok) allowed.push({ term: t.term, where, reason: ok.reason });
      else hits.push({ term: t.term, where, text: text.trim().slice(0, 120) });
    }
  };
  for (const f of files) f.text.split('\n').forEach((line, k) => { lines++; check(`${f.path}:${k + 1}`, line, f.path); });
  for (const d of display) check(d.where, d.text);
  return { files: files.length, lines, displayTexts: display.length, hits, allowed };
}

/** 登録元のキーのうち、一覧に載っていないもの（空なら網羅） */
export function auditCoverage(rows = medievalAudit()): { registry: string; missing: string[]; total: number }[] {
  const have = new Set(rows.map((r) => r.source).filter(Boolean));
  return Object.entries(auditRegistries()).map(([registry, keys]) => ({ registry, missing: keys.filter((k) => !have.has(k)), total: keys.length }));
}

/**
 * 含まないもの（EXCLUDED_TECH）の語を、実際に探した対象と見つかった箇所。
 * 探した対象: 特産の名前・要約・利用の理由、政体の名前、戦争の動機の名前、監査表の行（含まないものの行を除く）、
 * 与えた歴史の年代記（出来事の題・連鎖の文・計算値のラベル）。コードの全体や画面の文言は探していない
 */
export function excludedTechScan(h?: History): { searched: string[]; hits: { term: string; where: string; text: string }[] } {
  const texts: { where: string; text: string }[] = [];
  for (const d of SPECIALTY_DEFS) texts.push({ where: `特産 ${d.id}`, text: `${d.name} ${d.summary} ${'why' in d.access ? d.access.why : ''}` });
  for (const k of Object.keys(KIND_NAME) as PolityKind[]) texts.push({ where: `政体 ${k}`, text: KIND_NAME[k] });
  for (const k of Object.keys(MOTIVE_INFO) as MotiveKind[]) texts.push({ where: `動機 ${k}`, text: MOTIVE_INFO[k].name });
  for (const r of medievalAudit()) if (r.category !== '含まないもの') texts.push({ where: `監査表 ${r.name}`, text: `${r.name} ${r.prerequisite} ${r.effect}` });
  if (h) h.events.forEach((e, k) => texts.push({ where: `年代記 ev:${k}`, text: [e.title, ...e.chain, ...(e.facts ?? []).map((f) => f.label)].join(' ') }));
  const hits: { term: string; where: string; text: string }[] = [];
  for (const t of EXCLUDED_TECH) for (const x of texts) if (EXCLUDED_TERMS[t].test(x.text)) hits.push({ term: t, where: x.where, text: x.text.slice(0, 80) });
  const searched = ['特産の名前・要約・利用の理由', '政体の名前', '戦争の動機の名前', '監査表の行', ...(h ? [`年代記（${h.events.length} 件の題・連鎖・計算値のラベル）`] : [])];
  return { searched, hits };
}

export function formatMedievalAudit(rows = medievalAudit()): string {
  const head = '| 分類 | 名前 | 解禁年 | 前提 | 計算上の効果 | 最大値 | 地球由来の知見 | 調整用の仮定 | 知見の所在 | 出典の検証 | 参照先が支持するとした範囲 |\n|---|---|---|---|---|---|---|---|---|---|---|';
  const body = rows.map((r) => `| ${r.category} | ${r.name} | ${r.unlock == null ? '—' : `${r.unlock}${r.until != null ? `〜${r.until}` : ''}`} | ${r.prerequisite} | ${r.effect} | ${r.max} | ${r.grounds?.earth ?? '—'} | ${r.grounds?.assumption ?? '—'} | ${r.grounds?.source ?? '—'} | ${r.grounds ? CHECK_NAME[r.grounds.check] : '—'} | ${r.grounds?.supports ?? '—'} |`);
  return [head, ...body].join('\n');
}
/** 監査の範囲の注記（表の下に添える）: 登録元との照合の件数と、含まないものの扱い */
export function formatAuditScope(rows = medievalAudit(), h?: History): string {
  const cov = auditCoverage(rows).map((c) => `${c.registry} ${c.total - c.missing.length}/${c.total}${c.missing.length ? `（未掲載: ${c.missing.join('・')}）` : ''}`).join('、');
  const scan = excludedTechScan(h);
  return `監査の範囲: 登録元との照合 ${cov}。含まないものは一覧上の宣言で、探索した対象は ${scan.searched.join('・')}（見つかった語 ${scan.hits.length} 件）に限る。実装全体に該当する機能がないことの証明ではない。${MEDIEVAL_SCAN_LIMITS}${MEDIEVAL_IMPLEMENTATION_SCOPE}${GROUNDS_NOTE}`;
}

/**
 * 中世上限の探索の限界（ループ 9 の P1-5）: 探した世界・文・語の範囲。ここに書いた範囲の外は探していない
 */
export const MEDIEVAL_SCAN_LIMITS =
  '探索の限界: (世界) 実生成の探索は指定したシードの世界だけ（監査の既定は isekai。ほかのシード・選択ありの歴史は探していない）。' +
  '(文) 探した文は、実装のソースの全行（src 以下）と、生成した表示の文のうち監査が集めたもの（年代記の題・段・計算値のラベル、人物、地名、首都、遺跡）。画面の部品が実行時に組み立てる文・AI の返答と物語は含まない（AI の文は ai/common.ts の禁止語で別に検査）。' +
  '(語) 語の一覧（EXCLUDED_TERMS と計算していない出来事の語）に当たるものだけを探す。言い換え（例: 「火の粉を吐く筒」）や、語を使わずに近代的な制度・技術を表す文は検出できない。';
