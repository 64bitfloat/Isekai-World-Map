// 計算値の文章の監査: 年代記の各段の数値・主体・対象・時点が、その段の依存する計算値（deps）から再現できるか
// （Codex ループ 3 の P0-2、ループ 4 の P0-2・P1-3）。テストと監査表の出力で共通に使う
//
// ループ 4 から、計算値の段の数は「数量の根拠」（ClaimQuantity）で 1 つずつ計算値に結ぶ。監査は
// 文中の位置・計算値の値（か閾値）からの再表示・意味 ID・単位・対象・時点・主体（直前の国名）を照合する。
// 照合するのは数値と対象の対応までで、因果・大小関係・解釈の正しさは照合しない（AUDIT_SCOPE_NOTE）
import { eventClaims, renderQuantity, type Claim, type ClaimNature, type ClaimQuantity } from './claims';
import type { Fact, History } from './history';

/** 監査の結果を表示するときに添える範囲の注記 */
export const AUDIT_SCOPE_NOTE =
  '監査の範囲: 数値候補・対象の機械照合。計算値の段の数ごとに、根拠の計算値（ID）・意味 ID・単位・対象・時点・表示の桁を照合し、' +
  '文中の数がその計算値の値（か閾値）から作られていること、主体として書いた国が計算値の対象にあることを確かめる。' +
  '因果・大小関係・解釈の正しさは照合しない（0 件は「この規則で検出できる問題が 0 件」の意味）';

/** 州の名前の一部（緯度）。州の名前は対象（province:）の表示名で、計算値ではない */
const REGION_LAT = /（\d+°[NS]）/g;

/** 文中の数値（州の名前の緯度を除く）。負号（- か −）も数に含める（英字・数字の直後のハイフンは除く） */
export function numbersIn(text: string): string[] {
  return [...text.replace(REGION_LAT, '').matchAll(/(?:(?<![\w\d.])[-−])?\d+(?:\.\d+)?/g)].map((m) => m[0].replace('−', '-'));
}

/** 計算値の値を、年代記で使う表示の仕方（整数・小数 1〜3 桁・%・一覧の件数）で並べる（構造化前の候補照合。参考） */
export function displayForms(f: Fact): Set<string> {
  const out = new Set<string>();
  const v = f.value;
  if (Number.isFinite(v)) {
    out.add(String(Math.round(v)));
    for (const d of [1, 2, 3]) out.add(v.toFixed(d));
    out.add(String(Math.round(v * 100)));
    out.add(String(v));
  }
  if (f.members) out.add(String(f.members.length));
  return out;
}

/** 文中に名前が出る国（長い名前から当て、短い名前が長い名前の一部として数えられないようにする） */
export function namedPolities(text: string, polities: readonly number[], nameOf: (p: number) => string, mask: readonly string[] = []): number[] {
  return namedPolitiesAt(text, polities, nameOf, mask).map((x) => x.polity).filter((p, k, a) => a.indexOf(p) === k);
}
/** 文中の国名と位置（長い名前から当てる）。位置の順に並べる */
export function namedPolitiesAt(text: string, polities: readonly number[], nameOf: (p: number) => string, mask: readonly string[] = []): { polity: number; at: number }[] {
  const ps = [...new Set(polities)].sort((x, y) => nameOf(y).length - nameOf(x).length);
  // 国以外の名前（宗教・民族）に国名が含まれる場合（「スロ」と「スロ教」）は、先にその名前を伏せる（長さを保つ）
  const pn = new Set(ps.map(nameOf));
  let rest = text;
  const blank = (s: string, m: string, ch: string) => s.split(m).join(ch.repeat(m.length));
  for (const m of [...mask].filter((x) => x && !pn.has(x)).sort((x, y) => y.length - x.length)) rest = blank(rest, m, '\u0001');
  const out: { polity: number; at: number }[] = [];
  for (const p of ps) {
    const nm = nameOf(p);
    if (!nm) continue;
    let at = rest.indexOf(nm);
    if (at < 0) continue;
    while (at >= 0) { out.push({ polity: p, at }); at = rest.indexOf(nm, at + 1); }
    rest = blank(rest, nm, '\u0000');
  }
  return out.sort((x, y) => x.at - y.at);
}

/**
 * 出来事全体の対象へフォールバックした計算値の一覧（出来事の種類 → ラベル → 件数）。
 * ambiguousOnly なら、関係する国が 2 つ以上で主体が一意に決まらないものだけ
 */
export function fallbackFacts(h: History, ambiguousOnly = true): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const e of h.events) {
    if (ambiguousOnly && new Set(e.polities).size < 2) continue;
    for (const f of [...(e.facts ?? []), ...(e.evidence ?? []).flatMap((m) => m.facts)]) {
      if (!f.targetFromEvent) continue;
      const m = out.get(e.kind) ?? new Map<string, number>();
      const label = f.label.replace(/[\d.]+/g, 'N');
      m.set(label, (m.get(label) ?? 0) + 1);
      out.set(e.kind, m);
    }
  }
  return out;
}

export interface AuditIssue {
  event: number;
  year: number;
  kind: string;
  step: number;
  text: string;
  problem: string;
}

const refsOf = (f: Fact) => new Set([...(f.target ?? '').split(',').filter(Boolean), ...(f.members ?? [])]);

/**
 * 1 つの数量の根拠を点検する（文中の位置・計算値からの再表示・意味・単位・対象・時点）。問題の一覧を返す。
 * 主体（about）の国名の照合は auditClaimQuantities が文全体で行う
 */
export function auditQuantity(c: Pick<Claim, 'text' | 'deps'>, x: ClaimQuantity, byId: Map<string, Fact>): string[] {
  const out: string[] = [];
  const f = byId.get(x.factId);
  if (!f) return [`数量 ${x.display} の根拠 ${x.factId} がない`];
  if (!(c.deps ?? []).includes(x.factId)) out.push(`数量 ${x.display} の根拠 ${x.factId} が段の依存にない`);
  if (c.text.slice(x.at, x.at + x.display.length) !== x.display) out.push(`数量 ${x.display} が文中の位置 ${x.at} にない`);
  const v = x.role === 'threshold' ? f.threshold : f.value;
  if (v === undefined || !Number.isFinite(v)) out.push(`数量 ${x.display} の根拠 ${f.label} に${x.role === 'threshold' ? '閾値' : '値'}がない`);
  else {
    const again = renderQuantity(x.form, v, x.digits);
    if (again !== x.display) out.push(`数量 ${x.display} は根拠 ${f.label} の${x.role === 'threshold' ? '閾値' : '値'}（${again}）と違う`);
  }
  if (x.meaning !== (f.meaning ?? f.label)) out.push(`数量 ${x.display} の意味 ${x.meaning} が根拠 ${f.label} の意味と違う`);
  if (x.form === 'pct') {
    // 割合として書く数は、件数・人数などの単位を持つ計算値から作らない
    if (f.unit && f.unit !== '%') out.push(`数量 ${x.display} は割合の表示だが、根拠 ${f.label} は単位「${f.unit}」の量`);
  } else if ((f.unit ?? '') !== x.unit) out.push(`数量 ${x.display} の単位「${x.unit}」が根拠 ${f.label} の単位「${f.unit ?? ''}」と違う`);
  if (!f.target || f.year === undefined) out.push(`数量 ${x.display} の根拠 ${f.label} に対象か時点がない`);
  else if (x.target !== f.target || x.year !== f.year) out.push(`数量 ${x.display} の対象・時点（${x.target}@${x.year}）が根拠（${f.target}@${f.year}）と違う`);
  if (x.about && !refsOf(f).has(x.about)) out.push(`数量 ${x.display} の主体 ${x.about} が根拠 ${f.label} の対象にない`);
  return out;
}

/**
 * 段の数量をすべて点検する: 各数量の根拠、文中の数がすべて数量の根拠を持つこと（構造化されていない数がない）、
 * 主体を書いた数量は、文中でその数の直前にある国名が主体と同じ（攻撃側と防衛側の取り違えを検出する）
 */
export function auditClaimQuantities(c: Pick<Claim, 'text' | 'deps' | 'quantities'>, byId: Map<string, Fact>, names?: { polities: readonly number[]; nameOf: (p: number) => string; mask?: readonly string[] }): string[] {
  const out: string[] = [];
  const qs = c.quantities ?? [];
  for (const x of qs) out.push(...auditQuantity(c, x, byId));
  // 数量の表示を伏せて、残りに数がないか
  let rest = c.text;
  for (const x of [...qs].sort((a, b) => b.at - a.at)) {
    if (rest.slice(x.at, x.at + x.display.length) === x.display) rest = rest.slice(0, x.at) + ' '.repeat(x.display.length) + rest.slice(x.at + x.display.length);
  }
  const loose = numbersIn(rest);
  if (loose.length) out.push(`根拠に結んでいない数値: ${loose.join(', ')}`);
  out.push(...auditTimeAnnotations(c, byId));
  if (names) {
    const named = namedPolitiesAt(c.text, names.polities, names.nameOf, names.mask);
    for (const x of qs) {
      if (!x.about?.startsWith('polity:')) continue;
      const before = named.filter((n) => n.at < x.at).pop();
      if (before && `polity:${before.polity}` !== x.about && names.nameOf(before.polity) !== names.nameOf(Number(x.about.slice(7)))) {
        out.push(`数量 ${x.display} の直前の国名 ${names.nameOf(before.polity)} が主体 ${x.about} と違う`);
      }
    }
  }
  return out;
}

/**
 * 時点の注記の監査（ループ 6: ループ 5 の P0-3）: 文中で数量の直後に「（<年の数量> 年）」と時点を書いたなら、
 * その数量の時点（観測年）が注記の年と同じか。最盛期の値に出来事の年（記録年）を付けたまま、文だけ過去の年を書く食い違いを検出する。
 * また、計算値の観測年が記録年より後なら問題とする（記録した時点より後の値は使えない）
 */
export function auditTimeAnnotations(c: Pick<Claim, 'text' | 'quantities'>, byId: Map<string, Fact>): string[] {
  const out: string[] = [];
  const qs = [...(c.quantities ?? [])].sort((a, b) => a.at - b.at);
  qs.forEach((x, k) => {
    const f = byId.get(x.factId);
    if (f?.recordedYear !== undefined && f.year !== undefined && f.year > f.recordedYear) out.push(`数量 ${x.display} の観測年 ${f.year} が記録年 ${f.recordedYear} より後`);
    const next = qs[k + 1];
    if (!next) return;
    const gap = c.text.slice(x.at + x.display.length, next.at);
    if (!/^\s*（\s*$/.test(gap) || !/^\s*年\s*）/.test(c.text.slice(next.at + next.display.length))) return;
    const yf = byId.get(next.factId);
    if (!yf || yf.unit !== '年') return;
    if (x.year !== yf.value) out.push(`数量 ${x.display} の時点（${x.year} 年）が、文の注記の年（${yf.value} 年）と違う（観測年と記録年の取り違え）`);
  });
  return out;
}

/** 構造化前の候補照合: 段の依存する計算値に、文中の数値がすべて表示の仕方で現れるか（参考。新しい監査は auditClaimQuantities） */
export function auditClaimNumbers(c: Claim, byId: Map<string, Fact>): string[] {
  const deps = (c.deps ?? []).map((d) => byId.get(d)).filter((f): f is Fact => !!f);
  const forms = new Set<string>();
  for (const f of deps) {
    for (const s of displayForms(f)) forms.add(s);
    for (const s of f.test?.match(/\d+(?:\.\d+)?/g) ?? []) forms.add(s);
  }
  return numbersIn(c.text).filter((n) => !forms.has(n));
}

/** 出来事の計算値を ID で引く（対象・時点は record が振ったもの） */
export function factsById(h: History, index: number): Map<string, Fact> {
  const { facts } = eventClaims(h, index);
  return new Map(facts.map((f) => [f.ref!.id, { ...f.fact, target: f.ref!.target, year: f.ref!.year }]));
}

/**
 * 出来事の連鎖を点検する:
 *  - 計算値の段: 依存があり、文中の数はすべて数量の根拠（ClaimQuantity）を持ち、各数量は根拠の計算値から再現できる
 *  - 文中に出る国名は、依存先の対象（target）か一覧（members）にある国
 *  - 解釈の段に数値を書かない（モデルの段の数は固定の係数）
 */
export function auditEvent(h: History, index: number, nameOf: (polity: number) => string): AuditIssue[] {
  const e = h.events[index];
  const { chain } = eventClaims(h, index);
  const byId = factsById(h, index);
  const out: AuditIssue[] = [];
  const issue = (k: number, problem: string) => out.push({ event: index, year: e.year, kind: e.kind, step: k, text: chain[k].text, problem });
  const mask = [...h.religions.map((r) => r.name), ...h.cultures.map((x) => x.name)];
  chain.forEach((c, k) => {
    if (c.nature === 'computed') {
      if (!c.deps?.length) { issue(k, '計算値の段に依存がない'); return; }
      const deps = c.deps.map((d) => byId.get(d)).filter((f): f is Fact => !!f);
      if (deps.length !== c.deps.length) issue(k, '依存先の計算値がない');
      for (const f of deps) if (!f.target || f.year === undefined) issue(k, `依存先 ${f.label} に対象か時点がない`);
      const refs = new Set(deps.flatMap((f) => [...refsOf(f)]));
      // 候補の国: 出来事の国と、依存先が参照する国（服属した国など。長い名前から当てるため）
      const referenced = [...refs].filter((r) => r.startsWith('polity:')).map((r) => Number(r.slice(7)));
      const cands = [...e.polities, ...referenced];
      for (const p of auditClaimQuantities(c, byId, { polities: cands, nameOf, mask })) issue(k, p);
      for (const p of namedPolities(c.text, cands, nameOf, mask)) {
        // 同名の国（分裂後に同じ名前を持つ国など）は文から区別できないので、どれかが依存先にあればよい
        const same = cands.filter((q) => nameOf(q) === nameOf(p));
        if (!same.some((q) => refs.has(`polity:${q}`))) issue(k, `国名 ${nameOf(p)} が依存先の対象にない`);
      }
    } else if (c.nature === 'inference' && numbersIn(c.text).length) {
      issue(k, `解釈の段に数値: ${numbersIn(c.text).join(', ')}`);
    }
  });
  return out;
}

/** 計算値の文の棚卸しの 1 行（数を含む段・計算値の段すべて） */
export interface InventoryRow {
  event: number;
  kind: string;
  year: number;
  step: number;
  nature: ClaimNature;
  text: string;
  /** 文中の数 */
  numbers: string[];
  /** 依存する計算値（ID: ラベル） */
  deps: string[];
  /** 依存先の対象 */
  targets: string[];
  /** 数量の根拠（表示 → 計算値 ID・意味・単位・対象・時点） */
  quantities: ClaimQuantity[];
  /** ok = 問題なし / issue = 監査の問題あり / unclassified = 型のない段（古い保存） */
  status: 'ok' | 'issue' | 'unclassified';
  problems: string[];
}

/**
 * 全出来事の段の棚卸し（ループ 4 の P0-2）: 数を含む段と計算値の段を、性質・文・数・依存・対象・年・数量の根拠と
 * 監査の結果つきで一覧にする。未分類・根拠欠落は status に残す
 */
export function claimInventory(h: History, nameOf: (polity: number) => string = (p) => h.polities[p]?.name ?? ''): InventoryRow[] {
  const rows: InventoryRow[] = [];
  h.events.forEach((e, index) => {
    const { chain } = eventClaims(h, index);
    const byId = factsById(h, index);
    const typed = !!e.claims && e.claims.length === e.chain.length;
    const issues = auditEvent(h, index, nameOf);
    chain.forEach((c, k) => {
      const numbers = numbersIn(c.text);
      if (!numbers.length && c.nature !== 'computed') return;
      const deps = (c.deps ?? []).map((d) => byId.get(d)).filter((f): f is Fact => !!f);
      const problems = issues.filter((x) => x.step === k).map((x) => x.problem);
      rows.push({
        event: index, kind: e.kind, year: e.year, step: k, nature: c.nature, text: c.text, numbers,
        deps: deps.map((f) => `${f.id}: ${f.label}`), targets: [...new Set(deps.map((f) => f.target ?? ''))],
        quantities: c.quantities ?? [],
        status: !typed ? 'unclassified' : problems.length ? 'issue' : 'ok', problems,
      });
    });
  });
  return rows;
}

/** 棚卸しの件数（出来事の種類 × 状態） */
export function inventorySummary(rows: readonly InventoryRow[]): Record<string, { ok: number; issue: number; unclassified: number }> {
  const out: Record<string, { ok: number; issue: number; unclassified: number }> = {};
  for (const r of rows) {
    const s = (out[r.kind] ??= { ok: 0, issue: 0, unclassified: 0 });
    s[r.status]++;
  }
  return out;
}

/** 棚卸しの表（テキスト）。問題のある行は全件、問題のない行は種類ごとに limit 件まで */
export function formatInventory(rows: readonly InventoryRow[], limit = 3): string {
  const sum = inventorySummary(rows);
  const lines = [AUDIT_SCOPE_NOTE, '', '| 出来事 | 問題なし | 問題あり | 未分類 |', '|---|---|---|---|'];
  for (const [k, s] of Object.entries(sum).sort()) lines.push(`| ${k} | ${s.ok} | ${s.issue} | ${s.unclassified} |`);
  lines.push('', '| 状態 | 種類 | 年 | 性質 | 文 | 数 | 依存 | 対象 | 数量の根拠 | 問題 |', '|---|---|---|---|---|---|---|---|---|---|');
  const shown = new Map<string, number>();
  for (const r of rows) {
    if (r.status === 'ok') {
      const n = shown.get(r.kind) ?? 0;
      if (n >= limit) continue;
      shown.set(r.kind, n + 1);
    }
    const qs = r.quantities.map((x) => `${x.display} → ${x.factId}（${x.meaning}・${x.unit || '無次元'}・${x.target}@${x.year}・精度 ${x.precision}${x.role === 'threshold' ? '・閾値' : ''}）`).join('<br>');
    lines.push(`| ${r.status} | ${r.kind} | ${r.year} | ${r.nature} | ${r.text.replace(/\|/g, '｜')} | ${r.numbers.join(', ')} | ${r.deps.join('<br>')} | ${r.targets.join(' ')} | ${qs} | ${r.problems.join(' / ')} |`);
  }
  return lines.join('\n');
}

// ------------------------------------------------------------------ 条件の根拠の棚卸し（ループ 6: ループ 5 の P0-2）
/** 段の依存に結ばれていない判定の条件の計算値（1 件 = 1 行） */
export interface UncoveredCondition {
  event: number;
  kind: string;
  year: number;
  factId: string;
  label: string;
  test: string;
}
/**
 * 満たした判定の条件（met = true の計算値 = 比較して満たした条件）のうち、どの計算値・モデルの段の依存にも入っていないもの。
 * 文の条件が根拠をたどれない（数量監査が 0 件でも検出できない）欠落を探す。
 * 戦争の動機の根拠（evidence）は、連鎖に出す動機（主な動機と副次の動機）の計算値を対象にする
 */
export function uncoveredConditions(h: History): UncoveredCondition[] {
  const out: UncoveredCondition[] = [];
  h.events.forEach((e, index) => {
    if (!e.claims || e.claims.length !== e.chain.length) return;
    const used = new Set(e.claims.filter((c) => c.nature !== 'inference').flatMap((c) => c.deps ?? []));
    for (const f of [...(e.facts ?? []), ...(e.evidence ?? []).flatMap((m) => m.facts)]) {
      // 満たした条件（met = true）だけを対象にする。満たさなかった条件（false）は、採らなかった分岐の参考値で文が主張しないことが多い
      // 満たしていても文が使わなかった分岐の参考値（branchUnused）は除く（生成側が明示したものだけ）
      if (f.met !== true || f.branchUnused || !f.id || used.has(f.id)) continue;
      out.push({ event: index, kind: e.kind, year: e.year, factId: f.id, label: f.label, test: f.test ?? '' });
    }
  });
  return out;
}
/** 条件の根拠の棚卸しの件数（出来事の種類 → ラベル（数を N に）→ 件数） */
export function uncoveredSummary(rows: readonly UncoveredCondition[]): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const r of rows) {
    const m = (out[r.kind] ??= {});
    const label = r.label.replace(/[\d.]+/g, 'N');
    m[label] = (m[label] ?? 0) + 1;
  }
  return out;
}

// ------------------------------------------------------------------ 条件の段ごとの対応の監査（ループ 7 の P1-3）
/**
 * 条件の監査の範囲（棚卸しの結果に添える）。uncoveredConditions（どこかの段に使われたか）に加えて、
 * 段ごとに「その段の主張」と「依存する条件の計算値」の対象・比較方向・分岐を対応させる
 */
export const CONDITION_AUDIT_SCOPE_NOTE =
  '条件の監査の範囲: 判定の条件の計算値（met が true / false のもの）を依存に持つ段ごとに、(1) 段に書いた国名が条件の計算値の対象（target・members）にあるか、' +
  '(2) 段の中でその計算値の数量の直後に書いた比較の向き（超える・上回る・以上 / 未満・下回る・届かない）が、計算値の値と閾値の大小と一致するか、' +
  '(3) 前期比などの比の数量の直後に書いた変化の向き（増えた・伸びた / 減った・落ちた）が、比が 1 より大きいか小さいかと一致するか、' +
  '(4) 文が使わない分岐（branchUnused）を依存にしていないか、(5) 満たした条件の計算値が、対象の合う段（国名を書かない段か、書いた国名が対象にある段）の依存に入っているか、を機械的に確かめる。' +
  '州の名前（「沿岸（12°N）」など）は一意でないので、州の対象は数量の主体（about）の照合だけで、文中の州名からは照合しない。' +
  '数量の直後に比較・変化の語がない段の向き、因果・解釈の正しさは照合しない（0 件は「この規則で検出できる問題が 0 件」の意味）。';

export interface ConditionIssue {
  event: number;
  kind: string;
  year: number;
  step: number;
  factId: string;
  label: string;
  text: string;
  problem: string;
}
export interface ConditionExclusion {
  reason: string;
  /** 除外した件数（出来事なら出来事の数、計算値なら計算値の数） */
  count: number;
  unit: '出来事' | '計算値';
}
export interface ConditionAudit {
  /** 監査した段の数・照合した（段, 条件の計算値）の組の数 */
  checked: { steps: number; pairs: number; directions: number; changes: number };
  issues: ConditionIssue[];
  /** 満たした条件で、どの段の依存にも入らないもの（uncoveredConditions と同じ） */
  uncovered: UncoveredCondition[];
  /** 監査の対象から外したものと理由 */
  excluded: ConditionExclusion[];
}

/** 比較の向きの語（文の主張）: up = 値が閾値より大きい、down = 小さい */
const DIRECTION_WORDS: { re: RegExp; dir: 'up' | 'down' }[] = [
  { re: /^[^。→]{0,14}?(?:を超え|を上回|以上|より大きい|より多い|超)/, dir: 'up' },
  { re: /^[^。→]{0,14}?(?:未満|を下回|に届かな|より小さい|より少ない|以下)/, dir: 'down' },
];
/** 変化の向きの語（比の数量の直後）: up = 増えた、down = 減った */
const CHANGE_WORDS: { re: RegExp; dir: 'up' | 'down' }[] = [
  { re: /^[^。→]{0,10}?(?:に増え|増加|に伸び|伸長|に拡大|に上昇)/, dir: 'up' },
  { re: /^[^。→]{0,10}?(?:に減|減少|に落ち|に縮|に低下|衰え)/, dir: 'down' },
];

/** 計算値の比較の閾値（threshold があればそれ、なければ test の先頭の比較から） */
function thresholdOf(f: Fact): { op: '>' | '<' | '='; at: number } | null {
  const m = (f.test ?? '').match(/^\s*([><≥≤=])\s*(-?\d+(?:\.\d+)?)/);
  if (!m) return null;
  const op = m[1] === '>' || m[1] === '≥' ? '>' : m[1] === '<' || m[1] === '≤' ? '<' : '=';
  return { op, at: f.threshold ?? Number(m[2]) };
}

/**
 * 条件の段ごとの対応の監査（ループ 7 の P1-3）。どこかの段に使われていれば通る形（uncoveredConditions）ではなく、
 * 各段の主張と条件の計算値の対象・比較方向・分岐を対応させる。除外した出来事・計算値の件数と理由を残す
 */
export function conditionAudit(h: History, nameOf: (polity: number) => string = (p) => h.polities[p]?.name ?? ''): ConditionAudit {
  const issues: ConditionIssue[] = [];
  const checked = { steps: 0, pairs: 0, directions: 0, changes: 0 };
  const ex = { untyped: 0, metFalseUnused: 0, branchUnused: 0, reference: 0, noId: 0, inferenceOnly: 0 };
  const mask = [...h.religions.map((r) => r.name), ...h.cultures.map((x) => x.name)];
  h.events.forEach((e, index) => {
    if (!e.claims || e.claims.length !== e.chain.length) { ex.untyped++; return; }
    const all = [...(e.facts ?? []), ...(e.evidence ?? []).flatMap((m) => m.facts)];
    const byId = new Map(all.filter((f) => f.id).map((f) => [f.id!, f]));
    const usedBy = new Map<string, number[]>();
    const okBy = new Set<string>();
    e.claims.forEach((c, k) => {
      if (c.nature === 'inference') return;
      const conds = (c.deps ?? []).map((d) => byId.get(d)).filter((f): f is Fact => !!f && f.met !== undefined);
      if (!conds.length) return;
      checked.steps++;
      const refs = new Set((c.deps ?? []).flatMap((d) => { const f = byId.get(d); return f ? [...(f.target ?? '').split(',').filter(Boolean), ...(f.members ?? [])] : []; }));
      const cands = [...e.polities, ...[...refs].filter((r) => r.startsWith('polity:')).map((r) => Number(r.slice(7)))];
      const named = namedPolities(c.text, cands, nameOf, mask);
      const issue = (f: Fact, problem: string) => issues.push({ event: index, kind: e.kind, year: e.year, step: k, factId: f.id!, label: f.label, text: c.text, problem });
      for (const f of conds) {
        checked.pairs++;
        (usedBy.get(f.id!) ?? usedBy.set(f.id!, []).get(f.id!)!).push(k);
        // (4) 文が使わない分岐を依存にしない
        if (f.branchUnused) issue(f, '文が使わない分岐（branchUnused）の計算値を依存にしている');
        // (1) 対象: 段に書いた国名が、この条件の計算値の対象・一覧にあるか（国を対象にした計算値だけ）
        const fRefs = new Set([...(f.target ?? '').split(',').filter(Boolean), ...(f.members ?? [])]);
        const fPol = [...fRefs].filter((r) => r.startsWith('polity:'));
        const sameName = (p: number) => cands.filter((q) => nameOf(q) === nameOf(p)).some((q) => fRefs.has(`polity:${q}`));
        const targetOk = !named.length || !fPol.length || named.some(sameName);
        if (!targetOk) issue(f, `段に書いた国（${named.map(nameOf).join('・')}）が条件の計算値 ${f.label} の対象（${fPol.join(',')}）にない`);
        else okBy.add(f.id!);
        // (2)(3) 比較・変化の向き: 段の中のこの計算値の値の数量の直後の語
        for (const x of (c.quantities ?? []).filter((y) => y.factId === f.id && y.role === 'value')) {
          const after = c.text.slice(x.at + x.display.length);
          const th = thresholdOf(f);
          const said = DIRECTION_WORDS.find((w) => w.re.test(after))?.dir;
          if (said && th && Number.isFinite(f.value) && th.op !== '=') {
            checked.directions++;
            const actual = f.value > th.at ? 'up' : f.value < th.at ? 'down' : null;
            if (actual && actual !== said) issue(f, `文は数量 ${x.display} の後に「${said === 'up' ? '上回る' : '下回る'}」向きを書いたが、計算値 ${f.value} は閾値 ${th.at} より${actual === 'up' ? '大きい' : '小さい'}`);
          }
          const ch = CHANGE_WORDS.find((w) => w.re.test(after))?.dir;
          if (ch && /比/.test(f.label) && Number.isFinite(f.value)) {
            checked.changes++;
            const actual = f.value > 1 ? 'up' : f.value < 1 ? 'down' : null;
            if (actual && actual !== ch) issue(f, `文は数量 ${x.display} の後に「${ch === 'up' ? '増えた' : '減った'}」と書いたが、比 ${f.value} は 1 より${actual === 'up' ? '大きい' : '小さい'}`);
          }
        }
      }
    });
    for (const f of all) {
      if (f.met === undefined) { ex.reference++; continue; }
      if (!f.id) { ex.noId++; continue; }
      if (f.branchUnused && !usedBy.has(f.id)) { ex.branchUnused++; continue; }
      if (f.met === false && !usedBy.has(f.id)) { ex.metFalseUnused++; continue; }
      // (5) 満たした条件は、対象の合う段のどれかに使われる
      if (f.met === true && usedBy.has(f.id) && !okBy.has(f.id)) {
        const k = usedBy.get(f.id)![0];
        issues.push({ event: index, kind: e.kind, year: e.year, step: k, factId: f.id, label: f.label, text: e.claims[k].text, problem: `満たした条件 ${f.label} を使う段がすべて、別の国を書いている（対象の合う段がない）` });
      }
      if (f.met === true && !usedBy.has(f.id) && e.claims.some((c) => c.nature === 'inference' && (c.deps ?? []).includes(f.id!))) ex.inferenceOnly++;
    }
  });
  const excluded: ConditionExclusion[] = [
    { reason: '型のない出来事（claims と chain の長さが違う・古い保存）: 段の型と依存がないので監査できない', count: ex.untyped, unit: '出来事' },
    { reason: '満たさなかった条件（met = false）で、どの段の依存にもないもの: 採らなかった分岐の参考値で、文が主張しない', count: ex.metFalseUnused, unit: '計算値' },
    { reason: '文が使わない分岐（branchUnused）と生成側が明示したもの', count: ex.branchUnused, unit: '計算値' },
    { reason: '判定に使わない参考値（met が未定義）: 条件ではない', count: ex.reference, unit: '計算値' },
    { reason: 'ID のない計算値（古い保存）', count: ex.noId, unit: '計算値' },
    { reason: '解釈の段の依存にだけある満たした条件（解釈は根拠にしないので未被覆として uncovered に数える）', count: ex.inferenceOnly, unit: '計算値' },
  ];
  return { checked, issues, uncovered: uncoveredConditions(h), excluded };
}
