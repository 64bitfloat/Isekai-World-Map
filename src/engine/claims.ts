// 説明の主張（claim）を 2 つの軸で分ける:
//  - 性質（nature）: 計算値（computed）・モデルの仮定（model）・解釈（inference）・設定（premise）
//  - 対象の由来（subject）: 地球にある対象（earth）・架空の対象（fictional = マナ・魔石・魔物・魔族）
// 例: 「魔性生物量 2.4」は 性質 = 計算値・対象 = 架空。「魔族には鳥型がいる」は 性質 = 設定・対象 = 架空。
// 「稲の適温は 22〜32°C」は 性質 = モデル・対象 = 地球。
// 主張は根拠（ref: ID・対象・年・式）と結び、年代記と AI 対話にも同じ ID で通す。
import type { Fact, HistEvent, History } from './history';

export type ClaimNature = 'computed' | 'model' | 'inference' | 'premise';
export type ClaimSubject = 'earth' | 'fictional';

export interface ClaimRef {
  /** 根拠 ID（例: `ev:812/f2` = 812 番目の出来事の 2 番目の計算値、`trait:5@2000/industry`） */
  id: string;
  /** 対象（例: `polity:5`・`province:120`・`culture:3`・`world`） */
  target: string;
  /** 対象の年（年に依らない値は省く） */
  year?: number;
  /** 判定式・閾値（あれば） */
  formula?: string;
}

export interface Claim {
  nature: ClaimNature;
  subject: ClaimSubject;
  text: string;
  ref?: ClaimRef;
}

export const NATURE_LABEL: Record<ClaimNature, string> = { computed: '計算値', model: 'モデル', inference: '解釈', premise: '設定' };
export const NATURE_DESC: Record<ClaimNature, string> = {
  computed: 'シミュレーションの計算値',
  model: '地球の知見や仮置きの係数に基づく、計算の仮定',
  inference: '計算値から立てた解釈（計算はしていない）',
  premise: '世界の設定（計算の前提として置いたもの）',
};
export const SUBJECT_LABEL: Record<ClaimSubject, string> = { earth: '地球', fictional: '架空' };
export const SUBJECT_DESC: Record<ClaimSubject, string> = {
  earth: '地球にもある対象（気候・作物・鉱物・人の社会）',
  fictional: '架空の対象（マナ・魔石・魔物・魔族）',
};

export const claim = (nature: ClaimNature, subject: ClaimSubject, text: string, ref?: ClaimRef): Claim => (ref ? { nature, subject, text, ref } : { nature, subject, text });

/** 架空の対象を指す語（マナ・魔石・魔物・魔族・地脈・聖地・魔導） */
const FICTIONAL = /マナ|魔石|魔物|魔族|魔性|魔獣|魔導|地脈|聖地|霊草|泉の信仰/;
export const subjectOf = (text: string): ClaimSubject => (FICTIONAL.test(text) ? 'fictional' : 'earth');

/** 出来事の主張: 計算値（facts）は計算値、連鎖（chain）は解釈（地理から立てた仮説）。
 *  連鎖のうち「仮置き」「モデル」を含む段はモデルの仮定、「推測」を含む段は解釈とする。
 *  連鎖は文字列なので、性質の判定は文中の印による（facts は構造のまま） */
export function eventClaims(h: History, index: number): { chain: Claim[]; facts: (Claim & { fact: Fact })[] } {
  const e: HistEvent = h.events[index];
  const target = e.polities.length ? e.polities.map((p) => `polity:${p}`).join(',') : `province:${e.province}`;
  const chain = e.chain.map((t, k) => claim(
    /仮置き|モデル/.test(t) ? 'model' : 'inference',
    subjectOf(t),
    t,
    { id: `ev:${index}/c${k}`, target, year: e.year },
  ));
  const all = [...(e.facts ?? []), ...(e.evidence ?? []).flatMap((m) => m.facts)];
  const facts = all.map((f, k) => ({
    ...claim('computed', subjectOf(f.label), f.label, { id: `ev:${index}/f${k}`, target, year: e.year, formula: f.test }),
    fact: f,
  }));
  return { chain, facts };
}
