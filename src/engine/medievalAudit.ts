/**
 * 中世上限と選択肢の一覧監査（ループ 2 P2-9。歴史の計算には使わない）。
 * 技術・制度・武器（軍事の係数）・魔石・選択肢を列挙し、それぞれの解禁年・前提・計算上の効果・最大値を、
 * エンジンの定数と式から計算して出す（表と計算がずれないよう、値は手で書かない）。
 *
 * 再実行: `npx vitest run loopR2`（formatMedievalAudit の出力を確かめる）
 */
import {
  AXIAL_START, BRONZE_END, FRONTIER_FORT, GOAL_MULT, HISTORY_YEARS, INLAND_TRADE, IRON_START, KIND_EFFECT, KIND_NAME,
  MAGI_TRADE, MAGI_YIELD, MARCH_MARGIN, ARCANE_MARGIN, MIL_BONUS, MOMENTUM_MAX, PORT_TRADE, SECESSION_P, WAR_MULT,
  farmFracAt, reachAt, type PolityKind,
} from './history';
import { SPECIALTY_DEFS } from './specialties';

export type AuditCategory = '技術' | '制度' | '軍事' | '魔石' | '選択肢' | '含まないもの';
export interface AuditRow {
  category: AuditCategory;
  name: string;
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
}

/** 中世より後の技術（エンジンに入れない。入っていないことを監査する） */
export const EXCLUDED_TECH = ['火薬・火器', '蒸気機関', '活版印刷による大量出版', '近代科学（実験科学の制度）', '近代的な国民国家と常備の徴兵制'] as const;

const r2 = (v: number) => Math.round(v * 1000) / 1000;

export function medievalAudit(): AuditRow[] {
  const Y = HISTORY_YEARS;
  const rows: AuditRow[] = [];
  const row = (r: AuditRow) => rows.push(r);

  // ---- 技術（年で連続に伸びる能力と、年で区切る技術）
  const reachMax = reachAt(Y) * 1.6;
  row({ category: '技術', name: '統治の到達範囲（道路・騎馬・行政）', unlock: 0, until: null, prerequisite: 'なし（年で連続に伸びる）',
    effect: `到達範囲 = (40 + 80 × smoothstep(0, ${Y}, 年)) 日 × (1 + 0.6 × smoothstep(0, 3, 富))`, max: `${r2(reachAt(0))} 日 → ${r2(reachAt(Y))} 日（富で最大 ${r2(reachMax)} 日）`, maxValue: reachMax });
  const farmMax = farmFracAt(Y) * (1 + MAGI_YIELD);
  row({ category: '技術', name: '農法・道具の改良', unlock: 0, until: null, prerequisite: '農耕の民が住む州',
    effect: `農耕で実現できる人口 = 収容力 × (0.015 + 0.135 × smoothstep(0, ${Y}, 年)) × (1 + 魔導産業 ${MAGI_YIELD} × 稼働度)`, max: `収容力の ${r2(farmFracAt(0))} → ${r2(farmFracAt(Y))}（魔導産業で最大 ${r2(farmMax)}）`, maxValue: farmMax });
  row({ category: '技術', name: '青銅器（銅・錫を求める戦争の動機）', unlock: 0, until: BRONZE_END, prerequisite: `領内に銅か錫がない（${BRONZE_END} 年まで）`,
    effect: '資源の動機の候補に銅・錫の鉱床の州を入れる', max: `${BRONZE_END} 年で終わる`, maxValue: BRONZE_END });
  row({ category: '技術', name: '製鉄（鉄を求める戦争の動機）', unlock: IRON_START, until: null, prerequisite: `領内に鉄がない（${IRON_START} 年から）`,
    effect: '資源の動機の候補に鉄の鉱床の州を入れる', max: '—', maxValue: IRON_START });
  row({ category: '技術', name: '普遍宗教（枢軸時代）', unlock: AXIAL_START, until: null, prerequisite: '交易の通行量 > 0.5 かつ人口が国家形成規模の 1.5 倍を超える州',
    effect: '新しい宗教が生まれうる（1 ターンの確率 0.005〜0.01）', max: '宗教の上限 9（泉の信仰は 3）', maxValue: 9 });
  for (const d of SPECIALTY_DEFS) {
    const a = d.access;
    if (a.type === 'tech') row({ category: '技術', name: `特産: ${d.name}（${a.why}）`, unlock: a.from, until: null, prerequisite: `${a.from} 年から、人が住む州`, effect: '産物として数え始める（生産代理指数 = 環境適性 × 人口' + (d.market ? ' × 交易路の係数）' : '）'), max: '—', maxValue: a.from });
    if (a.type === 'invention') row({ category: '技術', name: `特産: ${d.name}（${a.why.replace(/（.*$/, '')}）`, unlock: a.after, until: null, prerequisite: `${a.after} 年以降、その年までに人が住んでいた最も適した州で発明`, effect: `発明の地から約 ${a.kmPerYear} km/年で伝わる`, max: `伝わる速さ ${a.kmPerYear} km/年`, maxValue: a.kmPerYear });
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
    row({ category: '制度', name: `政体: ${KIND_NAME[k]}`, unlock: 0, until: null, prerequisite: cond[k], effect: parts.length ? parts.join('、') : '係数はすべて 1（ほかの処理で表す）', max: `最大の係数 ×${r2(mx)}`, maxValue: mx });
  }

  // ---- 軍事（武器・兵站の係数）
  row({ category: '軍事', name: '勝利確率', unlock: 0, until: null, prerequisite: '開戦', effect: '兵力比² / (1 + 兵力比²)', max: '1 未満（兵力比 3 で 0.9）', maxValue: 1 });
  row({ category: '軍事', name: '征服の勢い', unlock: 0, until: null, prerequisite: '勝つたびに +0.2 + 0.06 × √取った州', effect: '兵力 × (1 + 勢い)、10 年ごとに ×0.94', max: `勢い ${MOMENTUM_MAX}（兵力 ×${1 + MOMENTUM_MAX}）`, maxValue: MOMENTUM_MAX });
  const goalMax = Math.max(...Object.values(GOAL_MULT));
  row({ category: '軍事', name: '講和で取れる州の上限', unlock: 0, until: null, prerequisite: '勝利', effect: 'max(1, round((1 + 1.6 × log2 兵力比) × 目的の倍率 × (1 + 0.5 × 勢い)))。兵站の届く州だけ', max: `目的の倍率の最大 ${goalMax}`, maxValue: goalMax });
  row({ category: '軍事', name: '王位継承の危機', unlock: 0, until: null, prerequisite: '危機の発生（1 ターン 0.06）', effect: '防衛力 ×0.45（20 年）', max: '×0.45', maxValue: 0.45 });

  // ---- 魔石（架空の要素）
  row({ category: '魔石', name: '魔石による戦力の上乗せ率', unlock: 0, until: null, prerequisite: '軍事に回した魔石', effect: `戦力 = 基礎戦力 × (1 + ${MIL_BONUS} × 軍事への配分の充足率)。戦時は消費 ×${WAR_MULT}`, max: `+${MIL_BONUS * 100}%（総戦力に占める魔石分は最大 ${r2(MIL_BONUS / (1 + MIL_BONUS))}）`, maxValue: MIL_BONUS });
  row({ category: '魔石', name: '魔導産業', unlock: 0, until: null, prerequisite: '魔導適性 × 産業への配分の充足率', effect: `人口 ×(1 + ${MAGI_YIELD} × 稼働度)、富 = ${MAGI_TRADE} × 稼働度 × (0.3 + 0.7 × 通行量)`, max: `人口 ×${1 + MAGI_YIELD}・富 ${MAGI_TRADE}`, maxValue: MAGI_YIELD });

  // ---- 選択肢（分岐点のカード）
  row({ category: '選択肢', name: '開戦するか（war）', unlock: 0, until: null, prerequisite: '動機の重み ≥ 0.4・兵力比 ≥ 1.1',
    effect: '共通因果ごとに 1 枚（最大 4 枚）+「開戦しない」。確率 = ロジスティック(圧力) × smoothstep(1.1, 1.9, 兵力比) × (同じ国教なら 0.55)', max: '開戦の確率 < 1', maxValue: 1 });
  row({ category: '選択肢', name: '継承争いが内戦になるか（civilwar）', unlock: 0, until: null, prerequisite: '州数 ≥ 8 の国の継承の危機',
    effect: '「内戦で国が割れる」/「継承が収まる」。確率 = 0.1 + 0.6 × 広げすぎ + 0.4 × 征服地 (+0.1) + 0.2 × 世代交代', max: '0.85・分立は最大 5 勢力', maxValue: 0.85 });
  row({ category: '選択肢', name: '地方が独立するか（secession）', unlock: 0, until: null, prerequisite: '遠すぎる州・異民族の州・征服地の反乱の候補',
    effect: `「独立する」/「統治が保たれる」。確率 = 基準 ${SECESSION_P} + 征服地の反乱 0.2 + 継承の危機 0.15`, max: '0.8', maxValue: 0.8 });

  for (const t of EXCLUDED_TECH) row({ category: '含まないもの', name: t, unlock: null, until: null, prerequisite: '—', effect: '計算に入れていない（中世上限）', max: '—', maxValue: null });
  return rows;
}

export function formatMedievalAudit(rows = medievalAudit()): string {
  const head = '| 分類 | 名前 | 解禁年 | 前提 | 計算上の効果 | 最大値 |\n|---|---|---|---|---|---|';
  const body = rows.map((r) => `| ${r.category} | ${r.name} | ${r.unlock == null ? '—' : `${r.unlock}${r.until != null ? `〜${r.until}` : ''}`} | ${r.prerequisite} | ${r.effect} | ${r.max} |`);
  return [head, ...body].join('\n');
}
