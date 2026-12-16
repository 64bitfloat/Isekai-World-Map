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
  LARGE_STATE, MAGI_TRADE, MAGI_YIELD, MARCH_MARGIN, ARCANE_MARGIN, MAX_RELIGIONS, MAX_SPRING_RELIGIONS, MIL_BONUS, MOMENTUM_DECAY, MOMENTUM_MAX, MOTIVE_INFO,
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
}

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
    effect: `農耕で実現できる人口 = 収容力 × (0.015 + 0.135 × smoothstep(0, ${Y}, 年)) × (1 + 魔導産業 ${MAGI_YIELD} × 稼働度)`, max: `収容力の ${r2(farmFracAt(0))} → ${r2(farmFracAt(Y))}（魔導産業で最大 ${r2(farmMax)}）`, maxValue: farmMax,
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
    arcane: `魔導適性 +${ARCANE_MARGIN}（世界の定住地の平均より）`,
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

  for (const t of EXCLUDED_TECH) row({ category: '含まないもの', name: t, unlock: null, until: null, prerequisite: '一覧上の宣言（実装全体の証明ではない）', effect: `計算に入れていない（中世上限）。探索した語: ${EXCLUDED_TERMS[t].source}（探した対象は excludedTechScan）`, max: '—', maxValue: null });
  return rows;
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
  const head = '| 分類 | 名前 | 解禁年 | 前提 | 計算上の効果 | 最大値 |\n|---|---|---|---|---|---|';
  const body = rows.map((r) => `| ${r.category} | ${r.name} | ${r.unlock == null ? '—' : `${r.unlock}${r.until != null ? `〜${r.until}` : ''}`} | ${r.prerequisite} | ${r.effect} | ${r.max} |`);
  return [head, ...body].join('\n');
}
/** 監査の範囲の注記（表の下に添える）: 登録元との照合の件数と、含まないものの扱い */
export function formatAuditScope(rows = medievalAudit(), h?: History): string {
  const cov = auditCoverage(rows).map((c) => `${c.registry} ${c.total - c.missing.length}/${c.total}${c.missing.length ? `（未掲載: ${c.missing.join('・')}）` : ''}`).join('、');
  const scan = excludedTechScan(h);
  return `監査の範囲: 登録元との照合 ${cov}。含まないものは一覧上の宣言で、探索した対象は ${scan.searched.join('・')}（見つかった語 ${scan.hits.length} 件）に限る。実装全体に該当する機能がないことの証明ではない。`;
}
