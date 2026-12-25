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
  /** 文中の数量ごとの根拠（ループ 4 の P1-3）。計算値の段の数はすべてここに対応を持つ */
  quantities?: ClaimQuantity[];
  /**
   * 文中の州の呼び名と、生成時にその呼び名を作った州の ID（ループ 9 の P1-3）。呼び名は一意でないので、監査は呼び名ではなくこの ID で
   * 依存の計算値の州の対象と照合する。生成時に同じ呼び名の別の州が候補にあった呼び名は結ばない（監査は照合不能として数える）
   */
  regions?: ClaimRegion[];
  /**
   * 文中の差し込み値（宗教・民族・資源・教義・政体・成立理由・動機・地形の名前）と、生成時にその名前を作った ID・主体・根拠の計算値（ループ 11 の P1-1）。
   * 監査は名前ではなくこの ID で、段の依存する計算値の一覧（members）・対象（about）・時点と照合する。結ばれていない名前は定型文の差し込み口にならない
   */
  slots?: ClaimSlot[];
}
/** 文中の州の呼び名（text の at 文字目から）と州の ID */
export interface ClaimRegion { at: number; label: string; province: number }
/**
 * 差し込み値の種類 → ID の接頭辞: religion:<id>（-1 = 祖霊・精霊信仰）・culture:<id>（-1 = 民族なし）・resource:<鍵>・doctrine:<教義の鍵>・
 * polityKind:<政体の鍵>・basis:<成立理由の鍵>・motive:<動機の鍵>・border:<地形の鍵>
 */
export type SlotKind = 'religion' | 'culture' | 'resource' | 'doctrine' | 'polityKind' | 'basis' | 'motive' | 'border';
/** 文中の差し込み値（text の at 文字目から label）と、その ID（ref）・主体（about）・根拠の計算値（factId、段の deps に含まれる） */
export interface ClaimSlot { at: number; label: string; ref: string; about: string; factId: string; year: number }

// ------------------------------------------------------------------ 数量の構造化（ループ 4 の P1-3）
/**
 * 数量の表示の仕方。文の数は、指定した計算値の値（か閾値）からこの仕方で作る（renderQuantity）。
 *  - fixed: 小数 digits 桁 / int: 整数（digits が負なら 10^(−digits) の位に丸める） / sep: 3 桁区切りの整数 / pct: 割合を % で（digits は % の小数桁）
 *  - pop: 人口（万・百万） / mana: マナ量（100 以上は整数、未満は有効数字 3 桁） / sig: 有効数字 digits 桁
 */
export type QuantityForm = 'fixed' | 'int' | 'sep' | 'pct' | 'pop' | 'mana' | 'sig';
/** 数量が計算値のどの値か: 値そのもの（value）か、比較の閾値（threshold） */
export type QuantityRole = 'value' | 'threshold';

/** 文中の 1 つの数量と、その根拠の計算値の対応 */
export interface ClaimQuantity {
  /** 根拠の計算値の ID（段の deps に含まれる） */
  factId: string;
  /** 意味 ID（計算値の meaning、なければラベル） */
  meaning: string;
  /** 単位（計算値の単位。割合を % で書くなら '%'） */
  unit: string;
  /** 主体・対象（計算値の対象） */
  target: string;
  /** 時点（年） */
  year: number;
  role: QuantityRole;
  form: QuantityForm;
  digits: number;
  /** 表示の精度（最後の桁の 1 単位。例: 小数 2 桁なら 0.01、「17万」なら 1 万） */
  precision: number;
  /** 文中の表示（text の at 文字目から） */
  display: string;
  at: number;
  /** 文がこの数量を誰のものとして書いたか（例: 攻撃側 `polity:3`）。あれば計算値の対象に含まれ、文の直前の国名と一致する */
  about?: string;
}

export const fmtPopQ = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}百万` : `${Math.round(v / 1e4)}万`);
const fmtManaQ = (v: number) => (v >= 100 ? Math.round(v).toLocaleString('en-US') : v.toPrecision(3));

/** 数量の表示（生成と監査で共通） */
export function renderQuantity(form: QuantityForm, v: number, digits: number): string {
  switch (form) {
    case 'fixed': return v.toFixed(digits);
    // digits が負なら 10^(−digits) の位に丸める（例: −2 → 100 の位）
    case 'int': return digits < 0 ? String(Math.round(v / 10 ** -digits) * 10 ** -digits) : String(Math.round(v));
    case 'sep': return Math.round(v).toLocaleString('en-US');
    case 'pct': return digits === 0 ? `${Math.round(v * 100)}%` : `${(v * 100).toFixed(digits)}%`;
    case 'pop': return fmtPopQ(v);
    case 'mana': return fmtManaQ(v);
    case 'sig': return v.toPrecision(digits);
  }
}
/** 表示の精度（最後の桁の 1 単位。値の単位で） */
export function quantityPrecision(form: QuantityForm, v: number, digits: number): number {
  switch (form) {
    case 'fixed': return 10 ** -digits;
    case 'int': return 10 ** Math.max(0, -digits);
    case 'sep': return 1;
    case 'pct': return 10 ** -(digits + 2);
    case 'pop': return v >= 1e6 ? 1e5 : 1e4;
    case 'mana': return v >= 100 ? 1 : 10 ** (Math.floor(Math.log10(Math.abs(v) || 1)) - 2);
    case 'sig': return 10 ** (Math.floor(Math.log10(Math.abs(v) || 1)) - digits + 1);
  }
}

/** 主張の文に埋め込む数量（生成側）。表示は計算値の値から作る（数を手で渡さない） */
export interface QuantityToken {
  readonly kind: 'quantity';
  fact: Fact;
  form: QuantityForm;
  digits: number;
  role: QuantityRole;
  about?: string;
  display: string;
}
/** 数量のトークン。role = 'threshold' なら計算値の閾値（Fact.threshold）を表示する */
export function q(fact: Fact, form: QuantityForm = 'fixed', digits = 2, opt: { role?: QuantityRole; about?: string } = {}): QuantityToken {
  const role = opt.role ?? 'value';
  const v = role === 'threshold' ? fact.threshold : fact.value;
  return { kind: 'quantity', fact, form, digits, role, ...(opt.about ? { about: opt.about } : {}), display: v === undefined ? '?' : renderQuantity(form, v, digits) };
}
/**
 * 差し込み値のトークン（生成側、ループ 11 の P1-1）: 名前（label）を、その ID（ref）・主体（about）と、ID を一覧（members）に持つ根拠の計算値（fact）に結ぶ。
 * 名前は手で渡すが、監査は ID から名前を作り直して照合する（取り違えた名前は通らない）
 */
export interface SlotToken {
  readonly kind: 'slot';
  label: string;
  ref: string;
  about: string;
  fact: Fact;
}
export const sl = (label: string, ref: string, about: string, fact: Fact): SlotToken => ({ kind: 'slot', label, ref, about, fact });
/** 数量つきの文（qt`…${q(f)}…`）。qs は文中の位置つきの数量、ss は差し込み値 */
export interface QuantityText { text: string; qs: (QuantityToken & { at: number })[]; ss?: (SlotToken & { at: number })[] }
export function qt(strings: TemplateStringsArray, ...vals: (string | QuantityToken | SlotToken)[]): QuantityText {
  let text = strings[0];
  const qs: QuantityText['qs'] = [];
  const ss: NonNullable<QuantityText['ss']> = [];
  vals.forEach((v, k) => {
    if (typeof v === 'string') text += v;
    else if (v.kind === 'slot') { ss.push({ ...v, at: text.length }); text += v.label; }
    else { qs.push({ ...v, at: text.length }); text += v.display; }
    text += strings[k + 1];
  });
  return ss.length ? { text, qs, ss } : { text, qs };
}
/** 数量つきの文をつなぐ（位置をずらす） */
export function qcat(...parts: (string | QuantityText)[]): QuantityText {
  let text = '';
  const qs: QuantityText['qs'] = [];
  const ss: NonNullable<QuantityText['ss']> = [];
  for (const p of parts) {
    if (typeof p === 'string') { text += p; continue; }
    for (const x of p.qs) qs.push({ ...x, at: x.at + text.length });
    for (const x of p.ss ?? []) ss.push({ ...x, at: x.at + text.length });
    text += p.text;
  }
  return ss.length ? { text, qs, ss } : { text, qs };
}
/** 記録した計算値（ID・対象・時点を振ったもの）から、文中の差し込み値の根拠を作る */
export function toClaimSlot(t: SlotToken & { at: number }, stamped: Fact): ClaimSlot {
  return { at: t.at, label: t.label, ref: t.ref, about: t.about, factId: stamped.id!, year: stamped.year ?? NaN };
}
/** 記録した計算値（ID・対象・時点を振ったもの）から、文中の数量の根拠を作る */
export function toClaimQuantity(t: QuantityToken & { at: number }, stamped: Fact): ClaimQuantity {
  const v = t.role === 'threshold' ? stamped.threshold ?? NaN : stamped.value;
  return {
    factId: stamped.id!, meaning: stamped.meaning ?? stamped.label, unit: t.form === 'pct' ? '%' : stamped.unit ?? '',
    target: stamped.target ?? '', year: stamped.year ?? NaN, role: t.role, form: t.form, digits: t.digits,
    precision: quantityPrecision(t.form, v, t.digits), display: t.display, at: t.at, ...(t.about ? { about: t.about } : {}),
  };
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
  const chain = typed.map((c, k) => ({
    ...claim(c.nature, c.subject, c.text, { id: `ev:${index}/c${k}`, target, year: e.year }),
    ...(c.deps ? { deps: c.deps } : {}), ...(c.quantities ? { quantities: c.quantities } : {}),
  }));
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
