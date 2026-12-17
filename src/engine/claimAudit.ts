// 計算値の文章の監査: 年代記の各段の数値・主体・対象・時点が、その段の依存する計算値（deps）から再現できるか
// （Codex ループ 3 の P0-2、ループ 4 の P0-2・P1-3）。テストと監査表の出力で共通に使う
//
// ループ 4 から、計算値の段の数は「数量の根拠」（ClaimQuantity）で 1 つずつ計算値に結ぶ。監査は
// 文中の位置・計算値の値（か閾値）からの再表示・意味 ID・単位・対象・時点・主体（直前の国名）を照合する。
// 照合するのは数値と対象の対応までで、因果・大小関係・解釈の正しさは照合しない（AUDIT_SCOPE_NOTE）
import { eventClaims, renderQuantity, type Claim, type ClaimNature, type ClaimQuantity } from './claims';
import { KIND_NAME, MOTIVE_INFO, RELIGION_KIND, REGION_LABEL_RE, regionLabelOf, type Fact, type HistEvent, type History } from './history';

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
  '条件の監査の範囲: 判定の条件の計算値（met が true / false のもの）を依存に持つ段ごとに、(1) 段に書いた国名が条件の計算値の対象（target・members）にあるか。' +
  '段に複数の国を書いたときは、書いた国それぞれが段の依存する計算値のどれかの対象にあるか（1 国の一致では通さない。ループ 8）、' +
  '(2) 段の中でその計算値の数量の直後に書いた比較の向き（超える・上回る・以上 / 未満・下回る・届かない・以下）が、計算値の値と閾値の大小と一致するか。値と閾値が等しいときに厳密な比較（超える・上回る・未満・下回る）を書いていないか（ループ 8）、' +
  '(3) 前期比などの比の数量の直後に書いた変化の向き（増えた・伸びた / 減った・落ちた）が、比が 1 より大きいか小さいかと一致するか、' +
  '(4) 文が使わない分岐（branchUnused）を依存にしていないか、(5) 満たした条件の計算値が、対象の合う段（国名を書かない段か、書いた国名が対象にある段）の依存に入っているか、' +
  '(6) 州の名前（「沿岸（12°N）」などの呼び名）を書いた段では、生成時にその呼び名を作った州の ID（claim.regions）が、段の依存する計算値の州の対象（province:）にあるか（州の名前は一意でないので呼び名どうしでは比べず、同じ呼び名の別の州の計算値を引けば検出する。生成時に結べなかった呼び名は照合不能に数える。ループ 9）、' +
  '(7) 分岐の結果の構造化照合: 戦争の勝敗の乱数の成否・勝敗（success）・勝者（outcome.winner）・段に書いた勝者、服属・内戦・独立・中央崩壊・聖戦の乱数の成否と出来事の結果（分立した国・独立した国と州）、滅亡の占領と残り領土の計算値と結果（ループ 8・9）、' +
  '(8) 役割の向き: 段に書いた「X が Y を攻め」「X が Y を併合」「X が Y に服属」「X は Y に敗れ」「X は Y に首都を奪われ」「X が Y から独立・分立」「X が Y に加勢」の主語と相手が、出来事の役割（roles の攻撃側・防衛側・加勢・outcome の勝者・敗者・split・独立の新国と旧支配国）と一致するか（存在だけでなく向き。ループ 9）、を機械的に確かめる。' +
  '照合できない段（国名・州名・比較の語・役割の語・分岐の結果のどれもなく、対象も向きも照合しなかった段）と、比較の語のない条件の数量、結べない州の呼び名、構造化記録のない役割の語、分岐の照合の対象でない出来事は、0 件に含めず unverifiable に件数と理由を残す。' +
  '因果・解釈の正しさは照合しない（0 件は「この規則で検出できる問題が 0 件」の意味）。';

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
  /** 除外した件数（出来事なら出来事の数、計算値なら計算値の数、段なら段の数、数量なら数量の数） */
  count: number;
  unit: '出来事' | '計算値' | '段' | '数量';
}
export interface ConditionAudit {
  /**
   * 監査した段の数・照合した（段, 条件の計算値）の組の数・比較と変化の向きを照合した数・
   * 段の国名を役割（依存の対象）で照合した数・州の呼び名を照合した数・分岐の結果を照合した出来事の数
   */
  checked: { steps: number; pairs: number; directions: number; changes: number; polityRoles: number; regions: number; branches: number; roleDirections: number };
  issues: ConditionIssue[];
  /** 満たした条件で、どの段の依存にも入らないもの（uncoveredConditions と同じ） */
  uncovered: UncoveredCondition[];
  /** 監査の対象から外したものと理由 */
  excluded: ConditionExclusion[];
  /** 対象に入れたが照合できなかったもの（0 件に含めない。件数と理由。ループ 8 の P1-3） */
  unverifiable: ConditionExclusion[];
}

/** 比較の語 → 向き（up = 値が閾値より大きい、down = 小さい）と厳密さ（strict = 等号を含まない） */
const DIRECTION_WORD: Record<string, { dir: 'up' | 'down'; strict: boolean }> = {
  'を超え': { dir: 'up', strict: true }, 'を上回': { dir: 'up', strict: true }, 'より大きい': { dir: 'up', strict: true }, 'より多い': { dir: 'up', strict: true }, '超': { dir: 'up', strict: true },
  '以上': { dir: 'up', strict: false },
  '未満': { dir: 'down', strict: true }, 'を下回': { dir: 'down', strict: true }, 'に届かな': { dir: 'down', strict: true }, 'より小さい': { dir: 'down', strict: true }, 'より少ない': { dir: 'down', strict: true },
  '以下': { dir: 'down', strict: false },
};
const DIRECTION_RE = new RegExp(`^[^。→]{0,14}?(${Object.keys(DIRECTION_WORD).sort((a, b) => b.length - a.length).join('|')})`);
/** 数量の直後の比較の語（なければ null） */
export function directionAfter(after: string): { word: string; dir: 'up' | 'down'; strict: boolean } | null {
  const m = after.match(DIRECTION_RE);
  return m ? { word: m[1], ...DIRECTION_WORD[m[1]] } : null;
}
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
  const checked = { steps: 0, pairs: 0, directions: 0, changes: 0, polityRoles: 0, regions: 0, branches: 0, roleDirections: 0 };
  const ex = { untyped: 0, metFalseUnused: 0, branchUnused: 0, reference: 0, noId: 0, inferenceOnly: 0 };
  const un = { steps: 0, quantities: 0, regionNoProvince: 0, regionUnbound: 0, roleUnstructured: 0, branches: 0, branchesNone: 0 };
  const mask = [...h.religions.map((r) => r.name), ...h.cultures.map((x) => x.name)];
  const labelCache = new Map<number, string>();
  const labelOf = (i: number) => { let v = labelCache.get(i); if (v === undefined) { v = i >= 0 && i < h.map.provinces.length ? regionLabelOf(h, i) : ''; labelCache.set(i, v); } return v; };
  const refsOfFact = (f: Fact) => new Set([...(f.target ?? '').split(',').filter(Boolean), ...(f.members ?? [])]);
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
      let verifiedSomething = false;
      const depFacts = (c.deps ?? []).map((d) => byId.get(d)).filter((f): f is Fact => !!f);
      const refs = new Set(depFacts.flatMap((f) => [...refsOfFact(f)]));
      const cands = [...e.polities, ...[...refs].filter((r) => r.startsWith('polity:')).map((r) => Number(r.slice(7)))];
      const named = namedPolities(c.text, cands, nameOf, mask);
      const issue = (f: Fact, problem: string) => issues.push({ event: index, kind: e.kind, year: e.year, step: k, factId: f.id!, label: f.label, text: c.text, problem });
      // (1') 複数の国を書いた段: 書いた国それぞれが、段の依存する計算値のどれかの対象にある（役割の照合。some 一致で通さない）
      if (named.length >= 2) {
        checked.polityRoles++;
        verifiedSomething = true;
        for (const p of named) {
          const same = cands.filter((q) => nameOf(q) === nameOf(p));
          if (!same.some((q) => refs.has(`polity:${q}`))) issue(conds[0], `段に書いた国 ${nameOf(p)} を対象にする計算値が段の依存にない（複数の国を書いた段は、国ごとに依存の対象で照合する）`);
        }
      }
      // (6) 州: 段に書いた呼び名を、生成時に結んだ州 ID（claim.regions）で、段の依存する計算値の州の対象と照合する（ループ 9。呼び名どうしでは比べない）
      const rc = regionCheck(c, refs, labelOf);
      if (rc.checked) { checked.regions++; verifiedSomething = true; }
      un.regionUnbound += rc.unbound;
      if (rc.noProvince) un.regionNoProvince++;
      for (const p of rc.problems) issue(conds[0], p);
      // (8) 役割の向き: 段に書いた「X が Y を攻めた」などの主語と相手を、出来事の役割（roles・outcome・split・独立の国）と照合する（ループ 9）
      const rd = roleDirection(e, c.text, nameOf, mask);
      checked.roleDirections += rd.checked;
      un.roleUnstructured += rd.unstructured;
      if (rd.checked) verifiedSomething = true;
      for (const p of rd.problems) issue(conds[0], p);
      for (const f of conds) {
        checked.pairs++;
        (usedBy.get(f.id!) ?? usedBy.set(f.id!, []).get(f.id!)!).push(k);
        // (4) 文が使わない分岐を依存にしない
        if (f.branchUnused) issue(f, '文が使わない分岐（branchUnused）の計算値を依存にしている');
        // (1) 対象: 段に書いた国名が、この条件の計算値の対象・一覧にあるか（国を対象にした計算値だけ）
        const fRefs = refsOfFact(f);
        const fPol = [...fRefs].filter((r) => r.startsWith('polity:'));
        const sameName = (p: number) => cands.filter((q) => nameOf(q) === nameOf(p)).some((q) => fRefs.has(`polity:${q}`));
        if (named.length && fPol.length) verifiedSomething = true;
        const targetOk = !named.length || !fPol.length || named.some(sameName);
        if (!targetOk) issue(f, `段に書いた国（${named.map(nameOf).join('・')}）が条件の計算値 ${f.label} の対象（${fPol.join(',')}）にない`);
        else okBy.add(f.id!);
        // (2)(3) 比較・変化の向き: 段の中のこの計算値の値の数量の直後の語
        for (const x of (c.quantities ?? []).filter((y) => y.factId === f.id && y.role === 'value')) {
          const after = c.text.slice(x.at + x.display.length);
          const th = thresholdOf(f);
          const said = directionAfter(after);
          let any = false;
          if (said && th && Number.isFinite(f.value) && th.op !== '=') {
            checked.directions++;
            any = true;
            const actual = f.value > th.at ? 'up' : f.value < th.at ? 'down' : null;
            if (actual && actual !== said.dir) issue(f, `文は数量 ${x.display} の後に「${said.dir === 'up' ? '上回る' : '下回る'}」向きを書いたが、計算値 ${f.value} は閾値 ${th.at} より${actual === 'up' ? '大きい' : '小さい'}`);
            // 等号の境界: 値 = 閾値なのに厳密な比較（超える・上回る・未満・下回る）を書いた
            if (actual === null && said.strict) issue(f, `文は数量 ${x.display} の後に厳密な比較「${said.word}」を書いたが、計算値 ${f.value} は閾値 ${th.at} と等しい（等号の境界）`);
          }
          const ch = CHANGE_WORDS.find((w) => w.re.test(after))?.dir;
          if (ch && /比/.test(f.label) && Number.isFinite(f.value)) {
            checked.changes++;
            any = true;
            const actual = f.value > 1 ? 'up' : f.value < 1 ? 'down' : null;
            if (actual && actual !== ch) issue(f, `文は数量 ${x.display} の後に「${ch === 'up' ? '増えた' : '減った'}」と書いたが、比 ${f.value} は 1 より${actual === 'up' ? '大きい' : '小さい'}`);
            if (actual === null) issue(f, `文は数量 ${x.display} の後に「${ch === 'up' ? '増えた' : '減った'}」と書いたが、比 ${f.value} は 1 と等しい（変化なし）`);
          }
          if (any) verifiedSomething = true;
          else un.quantities++;
        }
      }
      if (!verifiedSomething) un.steps++;
    });
    // (7) 分岐の結果の構造化照合
    const br = branchIssues(e, byId, nameOf);
    if (!br) un.branchesNone++;
    if (br) {
      if (br.checked) checked.branches++;
      else un.branches++;
      for (const p of br.problems) issues.push({ event: index, kind: e.kind, year: e.year, step: p.step, factId: p.fact.id ?? '', label: p.fact.label, text: p.step >= 0 ? e.claims[p.step].text : e.title, problem: p.problem });
    }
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
  const unverifiable: ConditionExclusion[] = [
    { reason: '照合できない段: 条件の計算値に依存するが、国名（対象が国の条件）・州の呼び名・比較や変化の語のどれもなく、対象も向きも照合しなかった（依存の存在だけを確かめた）', count: un.steps, unit: '段' },
    { reason: '比較・変化の語のない条件の数量: 数量の値は数量監査で照合したが、大小の主張がないので向きは照合していない', count: un.quantities, unit: '数量' },
    { reason: '州の呼び名を書いたが、段の依存する計算値に州の対象（province:）がない: 呼び名の州を ID で照合できない', count: un.regionNoProvince, unit: '段' },
    { reason: '州の呼び名を、生成時の州 ID に結べなかった（同じ呼び名の別の州が生成時の候補にあった・記録がない）: 呼び名どうしの一致では照合しない', count: un.regionUnbound, unit: '数量' },
    { reason: '役割の向きの語（攻めた・併合した・服属した・敗れた・首都を奪われた・独立した・加勢した）を書いたが、出来事にその役割の構造化記録（roles・outcome・split）がない', count: un.roleUnstructured, unit: '段' },
    { reason: '分岐の結果の照合に必要な計算値（勝敗・服属・内戦・独立・中央崩壊・聖戦の乱数、滅亡の占領と残り領土）が見つからない出来事', count: un.branches, unit: '出来事' },
    { reason: '分岐の結果の構造化照合の対象でない種類の出来事（建国・農耕・民族・宗教の成立・改宗・飢饉・枯渇・衰退など。乱数の分岐か結果の構造化記録がない）', count: un.branchesNone, unit: '出来事' },
  ];
  return { checked, issues, uncovered: uncoveredConditions(h), excluded, unverifiable };
}

/**
 * 分岐の結果の構造化照合（ループ 8 の P1-3）: 乱数の判定の成否と、出来事の結果（勝敗・勝者・服属・分立）と、段に書いた結果の対応。
 * 対象の種類でなければ null
 */
export function branchIssues(e: HistEvent, byId: Map<string, Fact>, nameOf: (p: number) => string): { checked: boolean; problems: { step: number; fact: Fact; problem: string }[] } | null {
  const claims = e.claims ?? [];
  const stepOf = (f: Fact) => claims.findIndex((c) => (c.deps ?? []).includes(f.id ?? ''));
  const find = (prefix: string) => [...byId.values()].find((f) => f.label.startsWith(prefix));
  const problems: { step: number; fact: Fact; problem: string }[] = [];
  if (e.kind === 'war' && e.roles && e.success !== undefined) {
    const roll = find('勝敗の乱数');
    if (!roll) return { checked: false, problems };
    const { attacker, defender } = e.roles;
    if (roll.met !== e.success) problems.push({ step: stepOf(roll), fact: roll, problem: `勝敗の乱数の成否（${roll.met}）と出来事の勝敗（success = ${e.success}）が違う` });
    const winner = e.success ? attacker : defender;
    if (e.outcome && e.outcome.winner !== winner) problems.push({ step: stepOf(roll), fact: roll, problem: `出来事の勝者（outcome.winner = polity:${e.outcome.winner}）が勝敗（${e.success ? '攻撃側' : '防衛側'} polity:${winner}）と違う` });
    if (e.outcome && !e.success && e.outcome.gained.length) problems.push({ step: stepOf(roll), fact: roll, problem: '防衛に成功した戦争で州が移っている（outcome.gained）' });
    const k = stepOf(roll);
    if (k >= 0) {
      const said = e.success ? `${nameOf(attacker)}が勝利` : `${nameOf(defender)}が防衛に成功`;
      const wrong = e.success ? `${nameOf(defender)}が防衛に成功` : `${nameOf(attacker)}が勝利`;
      if (!claims[k].text.includes(said) || (nameOf(attacker) !== nameOf(defender) && claims[k].text.includes(wrong))) problems.push({ step: k, fact: roll, problem: `勝敗の段に書いた結果が、出来事の勝敗（${said}）と合わない` });
    }
    return { checked: true, problems };
  }
  if (e.kind === 'annex' && e.outcome?.how === 'submit') {
    const roll = find('服属の乱数');
    if (!roll) return { checked: false, problems };
    if (roll.met !== true) problems.push({ step: stepOf(roll), fact: roll, problem: `服属の乱数の判定が満たされていない（met = ${roll.met}）のに、出来事は服属` });
    return { checked: true, problems };
  }
  if (e.kind === 'civilwar') {
    const roll = find('内戦の乱数');
    if (!roll) return { checked: false, problems };
    // カードで決めた内戦は乱数を使わない（met 未定義）。乱数で決めたなら満たしている
    if (roll.met === false) problems.push({ step: stepOf(roll), fact: roll, problem: '内戦の乱数の判定が満たされていない（met = false）のに、出来事は内戦' });
    if (!e.split || !e.split.parties.length) problems.push({ step: stepOf(roll), fact: roll, problem: '内戦の出来事に分立した国（split.parties）がない' });
    return { checked: true, problems };
  }
  // ループ 9 の P1-3: 独立・中央崩壊・滅亡・聖戦の教義にも広げる
  if (e.kind === 'secession') {
    const moved = find('独立した州');
    if (!moved) return { checked: false, problems };
    const roll = find('独立の乱数');
    // カードで決めた独立は乱数を使わない（計算値なし）。乱数で決めたなら満たしている
    if (roll && roll.met !== true) problems.push({ step: stepOf(roll), fact: roll, problem: `独立の乱数の判定が満たされていない（met = ${roll.met}）のに、出来事は独立` });
    if (!roll && !e.decision) problems.push({ step: stepOf(moved), fact: moved, problem: '独立の乱数の計算値も、選んだカード（decision）もない' });
    const [nid, old] = e.polities;
    if (moved.target !== `polity:${nid},polity:${old}`) problems.push({ step: stepOf(moved), fact: moved, problem: `独立した州の計算値の対象（${moved.target}）が、出来事の新国・旧支配国（polity:${nid},polity:${old}）と違う` });
    if (!(moved.value >= 1) || (moved.members ?? []).length !== moved.value) problems.push({ step: stepOf(moved), fact: moved, problem: `独立した州の数（${moved.value}）と一覧（${(moved.members ?? []).length} 州）が合わないか、0 州` });
    return { checked: true, problems };
  }
  if (e.kind === 'collapse') {
    const roll = find('中央崩壊の乱数');
    if (!roll) return { checked: false, problems };
    if (roll.met !== true) problems.push({ step: stepOf(roll), fact: roll, problem: `中央崩壊の乱数の判定が満たされていない（met = ${roll.met}）のに、出来事は中央崩壊` });
    if (!e.split || !e.split.parties.length) problems.push({ step: stepOf(roll), fact: roll, problem: '中央崩壊の出来事に分立した国（split.parties）がない' });
    else if (e.split.from !== e.polities[0]) problems.push({ step: stepOf(roll), fact: roll, problem: `分立の元の国（split.from = polity:${e.split.from}）が出来事の主体（polity:${e.polities[0]}）と違う` });
    return { checked: true, problems };
  }
  if (e.kind === 'fall' && e.outcome?.how === 'fall') {
    const cap = find('首都を占領した国');
    const left = find('首都を失った後の残りの領土');
    if (!cap || !left) return { checked: false, problems };
    const { winner, loser } = e.outcome;
    if (cap.met !== true || cap.target !== `polity:${loser},polity:${winner}`) problems.push({ step: stepOf(cap), fact: cap, problem: `首都の占領の計算値（対象 ${cap.target}・成否 ${cap.met}）が、出来事の負けた側・勝った側（polity:${loser},polity:${winner}）の占領と合わない` });
    if (left.met !== true || left.value !== 0 || left.target !== `polity:${loser}`) problems.push({ step: stepOf(left), fact: left, problem: `残りの領土の計算値（対象 ${left.target}・値 ${left.value}）が、負けた側の残り 0 州と合わない` });
    return { checked: true, problems };
  }
  if (e.kind === 'religion' && e.about?.variant === 'militant') {
    const roll = find('乱数');
    if (!roll) return { checked: false, problems };
    if (roll.met !== true) problems.push({ step: stepOf(roll), fact: roll, problem: `聖戦の教義の乱数の判定が満たされていない（met = ${roll.met}）のに、教義が育った` });
    return { checked: true, problems };
  }
  return null;
}

// ------------------------------------------------------------------ 州 ID と役割の向き（ループ 9 の P1-3）
/**
 * 段の州の呼び名を、生成時に結んだ州 ID（claim.regions）で、依存の計算値の州の対象と照合する。
 * 呼び名どうしの一致では通さない（同じ呼び名の別の州の計算値を引いた段を検出する）
 */
export function regionCheck(c: Pick<Claim, 'text' | 'regions'>, refs: Set<string>, labelOf: (i: number) => string): { checked: boolean; unbound: number; noProvince: boolean; problems: string[] } {
  const problems: string[] = [];
  const occ = [...c.text.matchAll(REGION_LABEL_RE)];
  if (!occ.length) return { checked: false, unbound: 0, noProvince: false, problems };
  const provs = new Set([...refs].filter((r) => r.startsWith('province:')).map((r) => Number(r.slice(9))));
  let unbound = 0, bound = 0;
  for (const m of occ) {
    const b = (c.regions ?? []).find((r) => r.at === m.index && r.label === m[0]);
    if (!b) { unbound++; continue; }
    bound++;
    if (labelOf(b.province) !== b.label) problems.push(`段の州の呼び名 ${b.label} と、生成時に結んだ州 province:${b.province} の呼び名（${labelOf(b.province)}）が違う`);
    if (provs.size && !provs.has(b.province)) problems.push(`段に書いた州 province:${b.province}（${b.label}）が、段の依存する計算値の州の対象（${[...provs].map((i) => `province:${i}`).join(',')}）にない（同じ呼び名の別の州とは ID で区別する）`);
  }
  return { checked: bound > 0 && provs.size > 0, unbound, noProvince: bound > 0 && provs.size === 0, problems };
}

/** 役割の向きの語: 主語（X）と相手（Y）の間の助詞と動詞 → 関係 */
const ROLE_VERBS: { re: RegExp; rel: 'attack' | 'annex' | 'submit' | 'lose' | 'capital' | 'secede' | 'ally' }[] = [
  { re: /^(?:（[^）]*）)?(?:を|に)[^。→、]{0,6}?(?:攻め|攻撃|侵攻)/, rel: 'attack' },
  { re: /^(?:（[^）]*）)?を[^。→、]{0,4}?併合/, rel: 'annex' },
  { re: /^に[^。→、]{0,4}?(?:服属|臣従)/, rel: 'submit' },
  { re: /^に[^。→、]{0,6}?(?:敗れ|負け)/, rel: 'lose' },
  { re: /^に[^。→、]{0,4}?首都を(?:奪われ|占領され)/, rel: 'capital' },
  { re: /^から[^。→、]{0,4}?(?:独立|分立)/, rel: 'secede' },
  { re: /^に[^。→、]{0,4}?加勢/, rel: 'ally' },
];

/**
 * 段に書いた役割の向き（ループ 9 の P1-3）: 「X が Y を攻め」などの主語 X と相手 Y が、出来事の役割と一致するか。
 * 主語は「・」で並べた国（X1・X2が Y に加勢）も含む。同名の国は名前で区別できないので、名前が同じなら一致とする。
 * 役割の構造化記録（roles・outcome・split・独立の国）がない出来事に役割の語があれば unstructured に数える
 */
export function roleDirection(e: HistEvent, text: string, nameOf: (p: number) => string, mask: readonly string[] = []): { checked: number; unstructured: number; problems: string[] } {
  const out = { checked: 0, unstructured: 0, problems: [] as string[] };
  const cands = [...new Set([...e.polities, ...(e.roles ? [e.roles.attacker, e.roles.defender, ...e.roles.allies] : []), ...(e.outcome ? [e.outcome.winner, e.outcome.loser] : []), ...(e.split ? [e.split.from, ...e.split.parties] : [])])];
  const named = namedPolitiesAt(text, cands, nameOf, mask);
  const same = (p: number, q: number | undefined) => q !== undefined && q >= 0 && (p === q || nameOf(p) === nameOf(q));
  for (let k = 0; k + 1 < named.length; k++) {
    const y = named[k + 1];
    const afterY = text.slice(y.at + nameOf(y.polity).length);
    const verb = ROLE_VERBS.find((v) => v.re.test(afterY));
    if (!verb) continue;
    // 主語: Y の直前の国から「・」でつながる国。主語の直後は「は」か「が」（間に 12 字まで）
    const subj: number[] = [];
    let j = k;
    const xEnd = (i: number) => named[i].at + nameOf(named[i].polity).length;
    const gap = text.slice(xEnd(k), y.at);
    if (!/^(?:（[^）]*）)?(?:は|が)[^。→、]{0,12}$/.test(gap)) continue;
    subj.push(named[k].polity);
    while (j > 0 && text.slice(xEnd(j - 1), named[j].at) === '・') { j--; subj.push(named[j].polity); }
    const Y = y.polity;
    let exp: { subj: (number | undefined)[]; obj: number | undefined } | null = null;
    const o = e.outcome;
    const winner = o ? o.winner : e.roles && e.success !== undefined ? (e.success ? e.roles.attacker : e.roles.defender) : undefined;
    const loser = o ? o.loser : e.roles && e.success !== undefined ? (e.success ? e.roles.defender : e.roles.attacker) : undefined;
    switch (verb.rel) {
      case 'attack': exp = e.roles ? { subj: [e.roles.attacker], obj: e.roles.defender } : null; break;
      case 'annex': exp = winner !== undefined && o && o.gained.length ? { subj: [winner], obj: loser } : null; break;
      case 'submit': exp = o && o.how === 'submit' ? { subj: [o.loser], obj: o.winner } : null; break;
      case 'lose': case 'capital': exp = winner !== undefined ? { subj: [loser], obj: winner } : null; break;
      case 'secede': exp = e.kind === 'secession' && e.polities.length >= 2 ? { subj: [e.polities[0]], obj: e.polities[1] } : e.split ? { subj: e.split.parties, obj: e.split.from } : null; break;
      case 'ally': exp = e.roles ? { subj: e.roles.allies, obj: e.roles.defender } : null; break;
    }
    if (!exp) { out.unstructured++; continue; }
    out.checked++;
    const subjOk = subj.every((p) => exp!.subj.some((q) => same(p, q)));
    const objOk = same(Y, exp.obj);
    if (!subjOk || !objOk) {
      const word = { attack: '攻めた', annex: '併合した', submit: '服属した', lose: '敗れた', capital: '首都を奪われた', secede: '独立・分立した', ally: '加勢した' }[verb.rel];
      out.problems.push(`段は ${subj.map(nameOf).join('・')} が ${nameOf(Y)} に対して「${word}」と書いたが、出来事の役割では主語 ${exp.subj.filter((q): q is number => q !== undefined).map(nameOf).join('・') || '—'}・相手 ${exp.obj !== undefined ? nameOf(exp.obj) : '—'}（役割の向きの取り違え）`);
    }
  }
  return out;
}

// ------------------------------------------------------------------ 題の構造化照合（ループ 9 の P1-2）
/**
 * 出来事の題を、出来事の種類と構造化記録（国・役割・勝敗・分立・宗教と民族の ID・州）から作り直す。作り直せなければ null。
 * 題の出来事（何が・誰が・誰に）は、作り直した題と一致したときだけ計算済みの歴史として扱う
 */
export function expectedTitle(h: History, e: HistEvent, nameOf: (p: number) => string = (p) => h.polities[p]?.name ?? ''): string | null {
  const P = (k: number) => (e.polities[k] !== undefined && h.polities[e.polities[k]] ? nameOf(e.polities[k]) : null);
  const R = (i: number | undefined) => (i !== undefined && h.religions[i] ? h.religions[i].name : null);
  const C = (i: number | undefined) => (i !== undefined && h.cultures[i] ? h.cultures[i].name : null);
  const region = (i: number) => (i >= 0 && i < h.map.provinces.length ? regionLabelOf(h, i) : null);
  const a = e.about ?? {};
  const join = (xs: number[]) => xs.map(nameOf).join('・');
  switch (e.kind) {
    case 'found': return P(0) && `${P(0)}の建国`;
    case 'decline': return P(0) && `${P(0)}の魔導産業が衰退`;
    case 'famine': return P(0) && `${P(0)}の大飢饉`;
    case 'agriculture': return region(e.province) && `${region(e.province)}で農耕が始まる`;
    case 'deplete': return region(e.province) && `${region(e.province)}の魔石鉱山が枯渇`;
    case 'culture': return C(a.culture) && C(a.fromCulture) ? `${C(a.culture)}の成立（${C(a.fromCulture)}から分化）` : null;
    case 'religion': return R(a.religion) ? (a.variant === 'militant' ? `${R(a.religion)}が聖戦を説くようになる` : a.variant ? null : `${R(a.religion)}の成立`) : null;
    case 'convert': return P(0) && R(a.religion) ? (a.variant === 'stateFaith' ? `${P(0)}が${R(a.religion)}を国教に定める` : a.variant === 'capitalConverts' ? `${P(0)}の首都が${R(a.religion)}に改宗` : null) : null;
    case 'civilwar': return e.split && h.polities[e.split.from] ? `${nameOf(e.split.from)}の内戦（${join(e.split.parties)}の分立）` : null;
    case 'collapse': return e.split && h.polities[e.split.from] ? `${nameOf(e.split.from)}の中央崩壊（${join(e.split.parties)}の分立）` : null;
    case 'secession': return P(0) && P(1) ? `${P(0)}が${P(1)}から独立` : null;
    case 'war': return e.roles && e.motives?.length && MOTIVE_INFO[e.motives[0]] ? `${nameOf(e.roles.attacker)}・${nameOf(e.roles.defender)}戦争（${MOTIVE_INFO[e.motives[0]].name}）` : null;
    case 'annex': {
      const o = e.outcome;
      if (!o) return null;
      return o.how === 'submit' ? `${nameOf(o.loser)}が${nameOf(o.winner)}に服属` : o.how === 'peaceAnnex' ? `${nameOf(o.winner)}が${nameOf(o.loser)}を併合（同年の戦争の講和）` : null;
    }
    case 'fall': return e.outcome?.how === 'fall' ? `${nameOf(e.outcome.loser)}の滅亡` : null;
    default: return null;
  }
}

// ------------------------------------------------------------------ 計算済みの歴史として表示する記録の照合（ループ 8 の P1-2）
/**
 * この世界のシミュレーションで計算していない種類の出来事（疫病・地震・噴火など）と、中世の上限を超える技術の語。
 * 物語・返答の検査（ai/common.ts）と、計算済みの歴史として表示する題の検査で共有する
 */
export const UNMODELED_TERMS = /疫病|伝染病|流行病|黒死病|ペスト|天然痘|はやり病|地震|噴火|津波|大洪水|隕石|火薬|鉄砲|銃|大砲|蒸気/;
/**
 * 計算済みの歴史の枠（年代記の題・段）で検査する語（ループ 9 の P1-2）: UNMODELED_TERMS に、計算していない人物の行動・事件
 * （暗殺・処刑・クーデター）と火災を加える。AI の文（物語・返答）は常に創作として表示するので、AI の文の検査は UNMODELED_TERMS のまま
 */
export const UNMODELED_RECORD_TERMS = new RegExp(`${UNMODELED_TERMS.source}|暗殺|毒殺|謀殺|処刑|クーデター|大火|火災`);
/** 計算値の段に書かれていても、因果・解釈の語を含む文は計算済みの歴史に入れない（モデル・解釈の欄へ分ける） */
export const INTERPRETIVE_TERMS = /解釈|推測|考えられ|と思われ|のだろう|に違いない/;
/**
 * 文中の因果の接続（ループ 9 の P1-2）: 「〜ため」「〜ので」「〜により」「〜の結果」など。計算値の段にあっても、因果そのもの（A だから B）は
 * 計算値で照合していないので、計算済みの歴史の枠に入れない（照合できない段として理由つきで分ける）
 */
export const CAUSAL_TERMS = /ため[、に]?|ので|により|によって|せいで|が原因|の結果|結果として|おかげで|がもとで/;

/**
 * 計算済みの歴史の枠の検査範囲（ループ 9 の P1-2）。画面の保証文（ai/common.ts の NARRATIVE_HISTORY_NOTE）と監査の出力に添える
 */
export const VERIFIED_RECORD_SCOPE =
  '計算済みの歴史の枠の検査範囲: 題は出来事の種類と構造化記録（国・役割・勝敗・分立・宗教と民族の ID・州）から作り直した題と一致するもの。' +
  '計算値の段は、依存する計算値の実在・対象・時点、文中の数量、国名（世界のすべての国名で探す）、州（生成時の州 ID）、条件の比較の向き、役割の向き（攻めた・併合した・服属した・敗れた・独立した・加勢した の主語と相手）を照合し、' +
  '計算していない種類の出来事（疫病・災害・暗殺など）の語と因果の接続（〜ため・〜ので・〜により など）を含まないもの。' +
  '照合するのは語と構造化記録の対応までで、文の意味がすべて計算値どおりであること・段の間の因果が正しいことは保証しない（語の一覧に当たらない言い回しは検出できない）。照合できない段は 0 件に含めず、理由つきで別に示す。';

/** 計算済みの歴史として表示する記録（照合した段だけ。照合できなかった段・モデル・解釈は別の欄） */
export interface VerifiedEventRecord {
  index: number;
  year: number;
  /** 題（照合できなければ titleProblem に理由を入れ、表示側は題を歴史の枠に出さない） */
  title: string;
  titleProblem: string | null;
  /**
   * 照合した計算値の段の文（依存の計算値の実在・対象・時点・数量・国名・州 ID・条件の対応・役割の向きを照合済みで、
   * 計算していない種類の出来事の語と因果の接続を含まない）。文の意味がすべて計算値どおりであることの証明ではない（VERIFIED_RECORD_SCOPE）
   */
  computed: string[];
  /** 計算値の型だが照合できなかった段（歴史の枠に入れない）と理由 */
  unverified: { text: string; reason: string }[];
  /** モデルの規則・解釈の段（計算済みの歴史ではない。因果のつながりはここ） */
  interpretive: { text: string; nature: ClaimNature }[];
}

/**
 * 年代記の出来事を、計算済みの歴史として表示する前に照合する（ループ 8 の P1-2）。生成時の型（nature = computed）をそのまま信じず、段ごとに:
 *  - 依存（deps）があり、すべてこの出来事の計算値で、対象と時点を持ち、時点（観測年）が出来事の年以前・記録年が出来事の年
 *  - 数量・国名の監査（auditEvent）と、条件の段ごとの対応（conditionAudit）の問題がない
 *  - 因果・解釈の語（INTERPRETIVE_TERMS）を含まない（含めばモデル・解釈の欄へ）
 * 題は、書かれた国名がすべて出来事の国か計算値の対象で、計算していない種類の出来事の語を含まないこと。
 * 型のない古い保存の段は、すべて照合できない段とする
 */
export function verifyEventRecord(h: History, index: number, nameOf: (polity: number) => string = (p) => h.polities[p]?.name ?? ''): VerifiedEventRecord {
  const e = h.events[index];
  const out: VerifiedEventRecord = { index, year: e.year, title: e.title, titleProblem: null, computed: [], unverified: [], interpretive: [] };
  const facts = [...(e.facts ?? []), ...(e.evidence ?? []).flatMap((m) => m.facts)];
  const byId = new Map(facts.filter((f) => f.id).map((f) => [f.id!, f]));
  const refs = new Set(facts.flatMap((f) => [...refsOf(f)]));
  // 題: 国名と、計算していない種類の出来事の語。国名ではない語（宗教・民族・動機・政体の名前）は先に伏せる
  // （「安全保障のジレンマ」の中の「レン」のような、片仮名の部分一致を国名と数えない）
  const mask = [...h.religions.map((r) => r.name), ...h.cultures.map((x) => x.name), ...Object.values(MOTIVE_INFO).map((m) => m.name), ...Object.values(KIND_NAME), ...Object.values(RELIGION_KIND)];
  const all = h.polities.map((p) => p.id);
  const labelOf = (i: number) => (i >= 0 && i < h.map.provinces.length ? regionLabelOf(h, i) : '');
  /** 文中の国名のうち、出来事の国にも、allowed の対象にもない国 */
  const strayIn = (text: string, allowed: Set<string>) => namedPolities(text, all, nameOf, mask)
    .filter((p) => !h.polities.some((q) => nameOf(q.id) === nameOf(p) && (e.polities.includes(q.id) || allowed.has(`polity:${q.id}`))));
  const stray = strayIn(e.title, refs);
  const un = e.title.match(UNMODELED_RECORD_TERMS);
  // 題の出来事（何が・誰が・誰に）は、出来事の種類と構造化記録から作り直した題と一致したときだけ歴史の枠に出す（ループ 9 の P1-2）
  const expected = expectedTitle(h, e, nameOf);
  if (stray.length) out.titleProblem = `題の国（${stray.map(nameOf).join('・')}）が出来事の国・計算値の対象にない`;
  else if (un) out.titleProblem = `題に計算していない種類の出来事・技術の語「${un[0]}」がある`;
  else if (expected === null) out.titleProblem = '題を出来事の種類と構造化記録（国・役割・勝敗・分立・宗教と民族の ID・州）から作り直せない';
  else if (expected !== e.title) out.titleProblem = `題が、出来事の種類と構造化記録から作り直した題（${expected}）と違う`;
  const typed = !!e.claims && e.claims.length === e.chain.length;
  if (!typed) {
    for (const text of e.chain) out.unverified.push({ text, reason: '型のない出来事（古い保存）: 段の型と依存がないので照合できない' });
    return out;
  }
  const qIssues = auditEvent(h, index, nameOf);
  const cIssues = conditionAudit({ ...h, events: [e] }, nameOf).issues;
  e.claims!.forEach((c, k) => {
    if (c.nature !== 'computed') { out.interpretive.push({ text: c.text, nature: c.nature }); return; }
    const reasons: string[] = [];
    if (!c.deps?.length) reasons.push('依存する計算値がない');
    for (const d of c.deps ?? []) {
      const f = byId.get(d);
      if (!f) { reasons.push(`依存 ${d} がこの出来事の計算値にない`); continue; }
      if (!f.target || f.year === undefined) reasons.push(`依存 ${d} に対象か時点がない`);
      else if (f.year > e.year) reasons.push(`依存 ${d} の時点 ${f.year} が出来事の年 ${e.year} より後`);
      if (f.recordedYear !== undefined && f.recordedYear !== e.year) reasons.push(`依存 ${d} の記録年 ${f.recordedYear} が出来事の年 ${e.year} と違う`);
    }
    // 段の国名は、世界のすべての国の名前で探す（出来事の国の名前だけで探すと、関係のない国の名前を見逃す）
    const stepRefs = new Set((c.deps ?? []).flatMap((d) => { const f = byId.get(d); return f ? [...refsOf(f)] : []; }));
    const strayStep = strayIn(c.text, stepRefs);
    if (strayStep.length) reasons.push(`段の国（${strayStep.map(nameOf).join('・')}）が出来事の国・依存の計算値の対象にない`);
    for (const x of qIssues) if (x.step === k) reasons.push(x.problem);
    for (const x of cIssues) if (x.step === k) reasons.push(x.problem);
    // ループ 9 の P1-2: 条件の計算値に依存しない段にも、州 ID・役割の向き・計算していない出来事の語・因果の接続を検査する
    const rc = regionCheck(c, stepRefs, labelOf);
    reasons.push(...rc.problems);
    if (rc.unbound) reasons.push(`州の呼び名 ${rc.unbound} 件を生成時の州 ID に結べない（呼び名どうしの一致では照合しない）`);
    const rd = roleDirection(e, c.text, nameOf, mask);
    reasons.push(...rd.problems);
    if (rd.unstructured) reasons.push('役割の向きの語を書いたが、出来事にその役割の構造化記録がない');
    const unm = c.text.match(UNMODELED_RECORD_TERMS);
    if (unm) reasons.push(`計算していない種類の出来事・技術の語「${unm[0]}」がある`);
    const causal = c.text.replace(/^→\s*/, '').match(CAUSAL_TERMS);
    if (causal) reasons.push(`因果の接続「${causal[0]}」を含む（因果は計算値で照合していない）`);
    if (INTERPRETIVE_TERMS.test(c.text)) { out.interpretive.push({ text: c.text, nature: 'inference' }); return; }
    if (reasons.length) out.unverified.push({ text: c.text, reason: [...new Set(reasons)].join(' / ') });
    else out.computed.push(c.text);
  });
  return out;
}
