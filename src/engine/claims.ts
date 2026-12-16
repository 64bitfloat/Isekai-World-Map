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
  /** 比較の条件・閾値（あれば。例: '> 153.6'） */
  test?: string;
  /** 導出の式（あれば。比較の条件とは別） */
  formula?: string;
  /** 値が数える・並べる対象の ID 一覧（例: 加勢した国 `polity:3`）。あれば */
  members?: string[];
}

export interface Claim {
  nature: ClaimNature;
  subject: ClaimSubject;
  text: string;
  ref?: ClaimRef;
  /** この主張が依存する計算値の根拠 ID（同じ出来事の facts の id）。年代記の計算値の段は必ず持つ */
  deps?: string[];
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

/** 出来事の対象（主体の国々、なければ州） */
export const eventTarget = (e: { polities: readonly number[]; province: number }): string =>
  e.polities.length ? e.polities.map((p) => `polity:${p}`).join(',') : `province:${e.province}`;

export const claim = (nature: ClaimNature, subject: ClaimSubject, text: string, ref?: ClaimRef): Claim => (ref ? { nature, subject, text, ref } : { nature, subject, text });

/** 出来事の主張: 連鎖の各段は生成時に型を決めた主張（HistEvent.claims）、計算値（facts）は計算値。
 *  対象の由来は facts の subject（なければ出来事の既定）。文章を検索して型を決めない */
export function eventClaims(h: History, index: number): { chain: Claim[]; facts: (Claim & { fact: Fact })[] } {
  const e: HistEvent = h.events[index];
  const target = eventTarget(e);
  const subject = e.subject ?? 'earth';
  // 型のない出来事（古い保存）は、連鎖をすべて解釈とする
  const typed = e.claims && e.claims.length === e.chain.length ? e.claims : e.chain.map((t) => claim('inference', subject, t));
  const chain = typed.map((c, k) => ({ ...claim(c.nature, c.subject, c.text, { id: `ev:${index}/c${k}`, target, year: e.year }), ...(c.deps ? { deps: c.deps } : {}) }));
  const all = [...(e.facts ?? []), ...(e.evidence ?? []).flatMap((m) => m.facts)];
  // 計算値の ID は record が振ったもの（古い保存は並び順から振る）。比較の条件（test）と導出の式（formula）は別に持つ
  const facts = all.map((f, k) => ({
    ...claim('computed', f.subject ?? subject, f.label, {
      id: f.id ?? `ev:${index}/f${k}`, target: f.target ?? target, year: f.year ?? e.year,
      ...(f.test ? { test: f.test } : {}), ...(f.formula ? { formula: f.formula } : {}), ...(f.members ? { members: f.members } : {}),
    }),
    fact: f,
  }));
  return { chain, facts };
}
