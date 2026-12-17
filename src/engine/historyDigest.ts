// 歴史の要約ハッシュ（ループ 8 の P2-6、ループ 9 の P2-6）: 保存 → 再生や、版の違うエンジンの間で、歴史が一致するかを比べる。
// 監査（loopR8Audit）・テスト・版間比較のスクリプト（scripts/audit-version-compare.sh）で共通に使う。
// 歴史エンジンの型だけに依存し、版 13 以降のどの版の作業ツリーにも写して実行できるようにする（ほかのモジュールを import しない）。
//
// ループ 9: 列挙した項目だけを比べる形（fact の formula・meaning、数量の form・digits・precision などが漏れていた）をやめ、
// 出来事・計算値・段・記録・国と宗教と民族は、オブジェクトのすべての項目を鍵の順に並べた JSON で比べる（新しい項目も自動で入る）。
// 比べないもの（DIGEST_SCOPE.excluded）は理由つきで明記する。
import { createHash } from 'node:crypto';
import type { History } from './history';

const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);

/**
 * すべての項目を鍵の順に並べた JSON（型付き配列は普通の配列に。undefined の項目は省く。
 * 非有限の数は文字列 'Infinity'・'-Infinity'・'NaN' にして、JSON の null（欠損）と区別する）
 */
export function stableJson(x: unknown): string {
  const norm = (v: unknown): unknown => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : String(v);
    if (v === null || typeof v !== 'object') return v;
    if (ArrayBuffer.isView(v)) return Array.from(v as unknown as ArrayLike<number>, (n) => norm(n));
    if (Array.isArray(v)) return v.map((y) => (y === undefined ? null : norm(y)));
    const o = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(o).sort()) if (o[k] !== undefined) out[k] = norm(o[k]);
    return out;
  };
  return JSON.stringify(norm(x));
}

/** 出来事の項目のうち、ほかの要約が持つもの（links は残りのすべての項目） */
const HEAD_KEYS = ['year', 'kind', 'polities', 'province', 'title'];
const CLAIM_KEYS = ['chain', 'claims'];
const FACT_KEYS = ['facts', 'evidence'];
const ROLE_KEYS = ['roles', 'success', 'outcome', 'split', 'secession', 'decision', 'motives'];
const pick = (o: Record<string, unknown>, keys: readonly string[]) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
const omit = (o: Record<string, unknown>, keys: readonly string[]) => Object.fromEntries(Object.keys(o).filter((k) => !keys.includes(k)).map((k) => [k, o[k]]));

/**
 * 要約が比べる範囲（ループ 9 の P2-6）。「全項目一致」と言えるのは included の範囲だけ。
 * excluded は History の項目のうち比べないものと、その理由
 */
export const DIGEST_SCOPE = {
  included: [
    'events: 出来事のすべての項目（eventHead = 年・種類・国・州・題 / claims = 段の文 chain と型つきの主張 claims のすべての項目（性質・主体・文・参照・依存・数量の根拠の factId・意味・単位・対象・時点・役割・表示の仕方 form・桁 digits・精度 precision・表示・位置・主体 about）/ facts = 計算値 facts と動機の根拠 evidence のすべての項目（ID・対象・時点・記録年・ラベル・値・比較 test・式 formula・単位・成否・主体・無限大・一覧・出来事の対象の代用・意味 meaning・閾値・未使用の分岐）/ roles = 役割・勝敗・移転・分立・独立の分岐・選択・動機 / links = それ以外のすべての項目（安定 ID・移転の結び transferOf・題の構造化記録 about・主体 subject など））',
    'snapshots: 全記録のすべての項目（州の所有者・首都・富・魔石・人口・文化・宗教など。項目を列挙せず、記録のオブジェクトの全項目）',
    'entities: 国・宗教・民族の一覧のすべての項目',
    'historySeed・agricultureYear・trade（交易網の時代ごとの記録）・expansions（出来事として記録しない州の移転。ループ 11 の版 15 から）: すべての項目',
  ],
  excluded: [
    'world・map: 大陸（フェーズ 1）の生成結果。歴史の入力で、同じシードなら歴史エンジンの版によらず同じ（大陸の生成は別の検査で比べる）',
    'diag: 計測用のカウンタ（関門の通過数）。歴史の結果には影響しない（版の改修で数え方を変えることがある）',
  ],
} as const;

export interface HistoryDigest {
  events: number;
  /** 出来事（年・種類・国・州・題） */
  eventHead: string;
  /** 段の文と型つきの主張のすべての項目 */
  claims: string;
  /** 計算値（facts・evidence）のすべての項目 */
  facts: string;
  /** 役割（roles）・勝敗（success）・移転（outcome）・分立（split）・独立の分岐（secession）・選択（decision）・動機 */
  roles: string;
  /** 出来事のそれ以外のすべての項目（安定 ID・移転の結び・題の構造化記録・主体など。ループ 9） */
  links: string;
  /** 全記録のすべての項目 */
  snapshots: string;
  /** 国・宗教・民族の一覧のすべての項目 */
  entities: string;
  /** 歴史用シード・農耕の始まった年・交易網の記録（ループ 9）・出来事として記録しない州の移転（ループ 11） */
  extra: string;
}

export function historyDigest(h: History): HistoryDigest {
  const ev = h.events as unknown as Record<string, unknown>[];
  return {
    events: ev.length,
    eventHead: hash(ev.map((e) => stableJson(pick(e, HEAD_KEYS))).join('\n')),
    claims: hash(ev.map((e) => stableJson(pick(e, CLAIM_KEYS))).join('\n')),
    facts: hash(ev.map((e) => stableJson(pick(e, FACT_KEYS))).join('\n')),
    roles: hash(ev.map((e) => stableJson(pick(e, ROLE_KEYS))).join('\n')),
    links: hash(ev.map((e) => stableJson(omit(e, [...HEAD_KEYS, ...CLAIM_KEYS, ...FACT_KEYS, ...ROLE_KEYS]))).join('\n')),
    snapshots: hash(h.snapshots.map((s) => stableJson(s)).join('\n')),
    entities: hash(stableJson([h.polities, h.religions, h.cultures])),
    extra: hash(stableJson({ historySeed: h.historySeed, agricultureYear: h.agricultureYear, trade: h.trade, expansions: (h as { expansions?: unknown }).expansions })),
  };
}

/** 選択の記録の全項目（id・モード・結果・選択肢・確率・理由など）のハッシュ */
export function choicesDigest(choices: readonly unknown[]): string {
  return hash(stableJson(choices));
}

/** 2 つの要約の違う項目（片方にしかない項目も違いとする） */
export function digestDiff(a: HistoryDigest, b: HistoryDigest): string[] {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])] as (keyof HistoryDigest)[];
  return keys.filter((k) => a[k] !== b[k]);
}

/**
 * 要約の項目ごとの内訳（ループ 10 の P2-4）: 要約の各項目（claims・links など）を、出来事・段・計算値・記録・国などの
 * オブジェクトの鍵ごとのハッシュに分ける（例: `claims.regions` = すべての出来事の段の regions だけ、`links.transferOf` = 出来事の transferOf だけ）。
 * 版間比較で要約の項目に差があったとき、どの鍵が違うかを示し、意図した差（版の変更で足した鍵など）だけかを確かめるのに使う。
 * 鍵は両方の歴史に現れるものの和で、片方にしかない鍵も違いとして出る
 */
export function digestBreakdown(h: History): Record<string, string> {
  const out: Record<string, string> = {};
  const ev = h.events as unknown as Record<string, unknown>[];
  const keysOf = (objs: readonly unknown[]) => [...new Set(objs.flatMap((o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.keys(o) : [])))].sort();
  /** 出来事ごとのオブジェクトの一覧（段・計算値など）を、鍵ごとに全出来事を通してハッシュする */
  const perKey = (prefix: string, lists: readonly (readonly unknown[])[]) => {
    for (const k of keysOf(lists.flat())) out[`${prefix}.${k}`] = hash(lists.map((xs) => stableJson(xs.map((o) => (o as Record<string, unknown>)?.[k]))).join('\n'));
  };
  const top = (prefix: string, keys: readonly string[]) => {
    for (const k of keys) out[`${prefix}.${k}`] = hash(ev.map((e) => stableJson(e[k])).join('\n'));
  };
  top('eventHead', HEAD_KEYS);
  top('claims', ['chain']);
  perKey('claims.claims', ev.map((e) => (e.claims as unknown[] | undefined) ?? []));
  perKey('facts.facts', ev.map((e) => (e.facts as unknown[] | undefined) ?? []));
  perKey('facts.evidence', ev.map((e) => ((e.evidence as Record<string, unknown>[] | undefined) ?? []).map((m) => omit(m, ['facts']))));
  perKey('facts.evidence.facts', ev.map((e) => ((e.evidence as { facts: unknown[] }[] | undefined) ?? []).flatMap((m) => m.facts)));
  top('roles', ROLE_KEYS);
  top('links', keysOf(ev.map((e) => omit(e, [...HEAD_KEYS, ...CLAIM_KEYS, ...FACT_KEYS, ...ROLE_KEYS]))));
  for (const k of keysOf(h.snapshots)) out[`snapshots.${k}`] = hash(h.snapshots.map((s) => stableJson((s as unknown as Record<string, unknown>)[k])).join('\n'));
  perKey('entities.polities', [h.polities]);
  perKey('entities.religions', [h.religions]);
  perKey('entities.cultures', [h.cultures]);
  out['extra.historySeed'] = hash(stableJson(h.historySeed));
  out['extra.agricultureYear'] = hash(stableJson(h.agricultureYear));
  out['extra.trade'] = hash(stableJson(h.trade));
  // ループ 11: 出来事として記録しない州の移転（版 15 から。古い版にはないので、ないときは鍵を作らない）
  const ex = (h as { expansions?: unknown }).expansions;
  if (ex !== undefined) out['extra.expansions'] = hash(stableJson(ex));
  return out;
}

/** 2 つの内訳の違う鍵（片方にしかない鍵も違いとする） */
export function breakdownDiff(a: Record<string, string>, b: Record<string, string>): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().filter((k) => a[k] !== b[k]);
}
