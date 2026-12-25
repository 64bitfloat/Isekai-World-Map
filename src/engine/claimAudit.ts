// 計算値の文章の監査: 年代記の各段の数値・主体・対象・時点が、その段の依存する計算値（deps）から再現できるか
// （Codex ループ 3 の P0-2、ループ 4 の P0-2・P1-3）。テストと監査表の出力で共通に使う
//
// ループ 4 から、計算値の段の数は「数量の根拠」（ClaimQuantity）で 1 つずつ計算値に結ぶ。監査は
// 文中の位置・計算値の値（か閾値）からの再表示・意味 ID・単位・対象・時点・主体（直前の国名）を照合する。
// 照合するのは数値と対象の対応までで、因果・大小関係・解釈の正しさは照合しない（AUDIT_SCOPE_NOTE）
import type { Epidemic } from './epidemic';
import type { Eruption } from './eruption';
import { eventClaims, renderQuantity, type Claim, type ClaimNature, type ClaimQuantity, type ClaimSlot, type SlotKind } from './claims';
import { BASIS_LABEL, BORDER_NAME, BRONZE_END, HISTORY_STEP, IRON_START, KIND_NAME, MOTIVE_INFO, NO_CULTURE_NAMES, NO_RELIGION_NAMES, RELIGION_KIND, REGION_LABEL_RE, regionLabelOf, snapshotAt, tradeAt, type FaithOriginRecord, type FarmingOriginRecord, type Fact, type HistEvent, type History, type KindBasis, type MotiveKind, type PolityKind, type ReligionKind } from './history';
import { RESOURCE_INFO } from './resources';
import { linkOpenAt, type ProvinceLink } from './provinces';
import { STAY_BONUS, STAY_MIN_YEARS, bestOf, holdFactor, moveCost, realmSuitability } from './citySuitability';
import { sameTurnMoves } from './persons';
import { CLAIM_TEMPLATES } from './claimTemplates';
import { CHECK_NAME, TEMPLATE_SUPPORT, type CheckSpec, type TemplateClaim, type TemplateSupport } from './claimTemplateSupport';
import { CAPITAL_CONVERTS_LEGACY_GUESS, capitalConvertLead } from './capitalConvertChain';
import { ROOT_VIA, chainConflict, eventFaithRecord, eventFarmingRecord, eventOriginClaims, faithClaimOf, faithRecordAt, farmingClaimOf, farmingRecordAt, originText, type OriginClaim } from './originClaims';

/** 監査の結果を表示するときに添える範囲の注記 */
export const AUDIT_SCOPE_NOTE =
  '監査の範囲: 数値候補・対象の機械照合。計算値の段の数ごとに、根拠の計算値（ID）・意味 ID・単位・対象・時点・表示の桁を照合し、' +
  '文中の数がその計算値の値（か閾値）から作られていること、主体として書いた国が計算値の対象にあることを確かめる。' +
  '因果・大小関係・解釈の正しさは照合しない（0 件は「この規則で検出できる問題が 0 件」の意味）';

/** 州の名前の一部（緯度）。州の名前は対象（province:）の表示名で、計算値ではない */
const REGION_LAT = /（\d+°[NS]）/g;

/** 「住民 1 人あたり」の 1 は量の単位（1 人あたりの量）で、計算値ではない（設定整合性 優先度 1 の魔族の魔法） */
const PER_CAPITA = /(?<![\d.])1 人あたり/g;

/** 文中の数値（州の名前の緯度と「1 人あたり」の単位を除く）。負号（- か −）も数に含める（英字・数字の直後のハイフンは除く） */
export function numbersIn(text: string): string[] {
  return [...text.replace(REGION_LAT, '').replace(PER_CAPITA, '人あたり').matchAll(/(?:(?<![\w\d.])[-−])?\d+(?:\.\d+)?/g)].map((m) => m[0].replace('−', '-'));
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
  'ループ 10: (8) の役割の向きは受け身・言い換え（「X は Y から攻撃を受けた」「X は Y に併合された」「X が Y を破った」など）も主語と相手を入れ替えて照合し、国は名前ではなく ID で照合する（関係する国に同じ名前の別の国があれば照合できないとして件数を残す）。' +
  '(7) の独立は独立した州の一覧の各州が前の記録で旧支配国の州・この年の記録で新国の州か、新国の分離元と成立年を、内戦・中央崩壊は分立した国の一覧と split.parties の一致・各新国の分離元と成立年・この年の記録で州を持つか・内戦の分立した州の各州の移転を照合する（同じターンの別の出来事が同じ州・国を動かした場合は照合できないとして件数と理由を残す）。' +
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
export function conditionAudit(h: History, nameOf: (polity: number) => string = (p) => h.polities[p]?.name ?? '', only?: readonly number[]): ConditionAudit {
  // only: 監査する出来事の番号（省くとすべて）。前後の記録・同じターンの別の出来事の照合には、歴史全体（h）を使う（ループ 10）
  const onlySet = only ? new Set(only) : null;
  const issues: ConditionIssue[] = [];
  const checked = { steps: 0, pairs: 0, directions: 0, changes: 0, polityRoles: 0, regions: 0, branches: 0, roleDirections: 0 };
  const ex = { untyped: 0, metFalseUnused: 0, branchUnused: 0, reference: 0, noId: 0, inferenceOnly: 0 };
  const un = { steps: 0, quantities: 0, regionNoProvince: 0, regionUnbound: 0, roleUnstructured: 0, roleAmbiguous: 0, branches: 0, branchesNone: 0, branchesPartial: 0 };
  const branchUn: Record<string, number> = {};
  const mask = [...h.religions.map((r) => r.name), ...h.cultures.map((x) => x.name)];
  const labelCache = new Map<number, string>();
  const labelOf = (i: number) => { let v = labelCache.get(i); if (v === undefined) { v = i >= 0 && i < h.map.provinces.length ? regionLabelOf(h, i) : ''; labelCache.set(i, v); } return v; };
  const refsOfFact = (f: Fact) => new Set([...(f.target ?? '').split(',').filter(Boolean), ...(f.members ?? [])]);
  h.events.forEach((e, index) => {
    if (onlySet && !onlySet.has(index)) return;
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
      un.roleAmbiguous += rd.ambiguous;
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
    const br = branchIssues(e, byId, nameOf, h);
    if (!br) un.branchesNone++;
    if (br) {
      if (br.checked) checked.branches++;
      else if (br.unverifiableSteps?.length) un.branchesPartial++;
      else un.branches++;
      // 理由ごとの件数の単位は出来事（次の作業 9 周目: 同じ理由が複数の段に結ばれても 1 件と数える）
      for (const r of new Set(br.unverifiable ?? [])) branchUn[r] = (branchUn[r] ?? 0) + 1;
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
    { reason: '役割の向きの語を書いたが、出来事に関係する国に同じ名前の別の国があり、文の国名から ID を一意に決められない（名前の一致では通さない）', count: un.roleAmbiguous, unit: '段' },
    { reason: '分岐の結果の一部を照合できなかった出来事（照合した結果に問題がなくても、照合済みの出来事に数えない。照合できない結果を主張する段は歴史の枠から外す。ループ 11 の P1-2）', count: un.branchesPartial, unit: '出来事' },
    ...Object.entries(branchUn).sort().map(([reason, count]) => ({ reason: `分岐の結果のうち前後の記録と照合できなかったもの: ${reason}`, count, unit: '出来事' as const })),
  ];
  return { checked, issues, uncovered: onlySet ? [] : uncoveredConditions(h), excluded, unverifiable };
}

/**
 * 分岐の結果の構造化照合（ループ 8 の P1-3）: 乱数の判定の成否と、出来事の結果（勝敗・勝者・服属・分立）と、段に書いた結果の対応。
 * 対象の種類でなければ null
 */
export interface BranchResult {
  /** 分岐の結果をすべて照合できた（照合できないものが 1 件でもあれば false。ループ 11 の P1-2） */
  checked: boolean;
  problems: { step: number; fact: Fact; problem: string }[];
  /** 照合できなかった理由（出来事単位） */
  unverifiable?: string[];
  /**
   * 照合できなかった理由と、その結果を主張する段（ループ 11 の P1-2）。step は結果の計算値に依存する段（-1 = 段に結ばれていない結果。
   * そのときは出来事の結果を主張する段 = 乱数の判定の段・結果の計算値の段すべてを歴史の枠から外す）
   */
  unverifiableSteps?: { step: number; reason: string }[];
}
export function branchIssues(e: HistEvent, byId: Map<string, Fact>, nameOf: (p: number) => string, h?: History): BranchResult | null {
  const r = branchIssuesRaw(e, byId, nameOf, h);
  if (!r) return null;
  const steps = r.unverifiableSteps ?? [];
  return { ...r, checked: r.checked && steps.length === 0, unverifiable: steps.map((x) => x.reason), unverifiableSteps: steps };
}
/**
 * 出来事の州の移転記録（moves）で、州の一覧を照合する（ループ 11 の P1-2）。年ごとの記録は 1 ターンの終わりの状態だけなので、
 * 同じターンの移転を順番（seq）に並べ、前のターンの記録 → 移転 → … → この年の記録 の連鎖が切れずにつながるかを州ごとに確かめる:
 *  - 一覧の各州に、この出来事の移転（from → to）がある。この出来事の移転で、一覧にない州が to へ移っていない
 *  - 移転の from が、その州の直前の状態（前のターンの記録か、同じターンの直前の移転の to）と同じ
 *  - 移転の to が、その州の直後の状態（同じターンの次の移転の from か、この年の記録）と同じ
 * 前のターンの記録で無主（-1）の州は、記録しない拡大（無主の州の取り込み・建国）で入った可能性があり、連鎖を確かめられないので照合できないとする
 */
export function movesCheck(h: History, e: HistEvent, ids: readonly number[], from: number, to: readonly number[]): { problems: string[]; unverifiable: string[] } {
  const problems: string[] = [], unverifiable: string[] = [];
  const mv = e.moves ?? [];
  const before = snapshotAt(h, e.year - HISTORY_STEP), after = snapshotAt(h, e.year);
  if (before.year !== e.year - HISTORY_STEP || after.year !== e.year) return { problems, unverifiable: ['前後の記録（1 ターン前とこの年）がない'] };
  // ターンの中のすべての移転: 出来事ごとの移転と、出来事として記録しない移転（無主の州の取り込み。h.expansions）
  const turn = [...h.events.filter((x) => x.year === e.year).flatMap((x) => x.moves ?? []), ...(h.expansions ?? []).filter((x) => x.year === e.year)];
  for (const i of ids) {
    const m = mv.find((x) => x.p === i);
    if (!m) { problems.push(`province:${i} にこの出来事の移転の記録（moves）がない`); continue; }
    if (m.from !== from || !to.includes(m.to)) problems.push(`province:${i} の移転の記録（polity:${m.from} → polity:${m.to}）が、出来事の向き（polity:${from} → ${to.map((x) => `polity:${x}`).join('・')}）と違う`);
    const chain = turn.filter((x) => x.p === i).sort((x, y) => x.seq - y.seq);
    const k = chain.indexOf(m);
    const prev = k > 0 ? chain[k - 1].to : before.owner[i];
    const next = k + 1 < chain.length ? chain[k + 1].from : after.owner[i];
    // 記録しない移転（h.expansions）がない古い保存では、無主の州が同じターンの拡大で元の国に入ったかを確かめられない
    if (k === 0 && prev === -1 && m.from !== -1 && !h.expansions) unverifiable.push('前の記録で無主の州（同じターンの記録しない拡大で元の国に入ったかを確かめられない。記録しない移転の記録 expansions のない古い保存）');
    else if (prev !== m.from) problems.push(`province:${i} の移転の前（polity:${m.from}）が、直前の状態（${k > 0 ? '同じターンの直前の移転の後' : '前のターンの記録'} polity:${prev}）とつながらない`);
    if (next !== m.to) problems.push(`province:${i} の移転の後（polity:${m.to}）が、直後の状態（${k + 1 < chain.length ? '同じターンの次の移転の前' : 'この年の記録'} polity:${next}）とつながらない`);
  }
  const extra = mv.filter((x) => to.includes(x.to) && x.from === from && !ids.includes(x.p));
  if (extra.length) problems.push(`この出来事の移転の記録のうち ${extra.map((x) => `province:${x.p}`).join('・')} が、計算値の州の一覧にない`);
  return { problems, unverifiable: [...new Set(unverifiable)] };
}
function branchIssuesRaw(e: HistEvent, byId: Map<string, Fact>, nameOf: (p: number) => string, h?: History): Omit<BranchResult, 'unverifiable'> | null {
  const claims = e.claims ?? [];
  const stepOf = (f: Fact) => claims.findIndex((c) => (c.deps ?? []).includes(f.id ?? ''));
  /** ループ 12 の P1-2: 計算値に依存するすべての段（なければ [-1] = 段に結ばれていない結果） */
  // 次の作業 9 周目: 出来事の結果の一覧の計算値（独立した州・分立した国・服属した国・移転）は、段に結ばれていても（独立後の首都の段が
  // 独立した州の数を書く）、段に結ばれていない結果（-1）としても扱う。照合できない・問題のときに、その段だけでなく出来事の結果を主張する段
  // （乱数の判定の段など）をすべて歴史の枠から外す（段に結ばれる前と同じ扱いを保つ。deny-by-default）
  const OUTCOME_LIST = /^(独立した州|分立した|服属した国|移転)/;
  const stepsOf = (f: Fact) => {
    const ks = claims.flatMap((c, k) => ((c.deps ?? []).includes(f.id ?? '') ? [k] : []));
    return ks.length ? (OUTCOME_LIST.test(f.label) ? [...ks, -1] : ks) : [-1];
  };
  const find = (prefix: string) => [...byId.values()].find((f) => f.label.startsWith(prefix));
  const problems: { step: number; fact: Fact; problem: string }[] = [];
  const unverifiableSteps: { step: number; reason: string }[] = [];
  /** 照合できない結果を、その結果の計算値に依存するすべての段に結ぶ（ループ 12 の P1-2: 最初の 1 段だけにしない） */
  const unv = (f: Fact | undefined, reason: string) => { for (const step of f ? stepsOf(f) : [-1]) unverifiableSteps.push({ step, reason }); };
  /** 問題を、その計算値に依存するすべての段に結ぶ（ループ 12 の P1-2） */
  const prob = (f: Fact, problem: string) => { for (const step of stepsOf(f)) problems.push({ step, fact: f, problem }); };
  /**
   * ループ 10 の P1-2: 州の一覧（members）の各州が、前の記録（1 ターン前）で from の州、この年の記録で to のどれかの州か。
   * 件数だけでなく州ごとに照合する。前後の記録がない・同じターンの別の出来事が同じ州を動かした場合は照合できない（unverifiable に理由を残す）
   */
  const movedCheck = (f: Fact, from: number, to: readonly number[], what: string) => {
    const ms = f.members ?? [];
    const ids = ms.filter((m) => m.startsWith('province:')).map((m) => Number(m.slice(9)));
    if (ids.length !== ms.length || new Set(ids).size !== ids.length) { prob(f, `${what}の一覧（${ms.join(',')}）に州でない対象か重複がある`); return; }
    if (!h) { unv(f, `${what}: 歴史の記録が渡されていない`); return; }
    // ループ 11 の P1-2: 出来事ごとの移転の記録（moves）があれば、同じターンの移転を順番に並べた連鎖で照合する
    if (e.moves) {
      const r = movesCheck(h, e, ids, from, to);
      for (const x of r.unverifiable) unv(f, `${what}: ${x}`);
      for (const x of r.problems) prob(f, `${what}: ${x}（出来事ごとの移転の記録との照合。件数ではなく州ごとの照合）`);
      return;
    }
    const before = snapshotAt(h, e.year - HISTORY_STEP), after = snapshotAt(h, e.year);
    if (before.year !== e.year - HISTORY_STEP || after.year !== e.year) { unv(f, `${what}: 前後の記録（1 ターン前とこの年）がない`); return; }
    if (sameTurnMoves(h, e, ids)) { unv(f, `${what}: 同じターンの別の出来事が同じ州を動かし、出来事ごとの移転の記録（moves）もない（古い保存。前後の記録では照合できない）`); return; }
    // 前の記録で無主の州が、この年の記録で移った先の国の州なら、同じターンの拡大（出来事として記録しない）で元の国に入ってから移った可能性があり、記録では照合できない
    const unowned = ids.filter((i) => before.owner[i] === -1 && to.includes(after.owner[i]));
    if (unowned.length) unv(f, `${what}: 前の記録で無主の州（同じターンの拡大で元の国に入ったかを記録で確かめられない）`);
    const bad = ids.filter((i) => !unowned.includes(i) && (before.owner[i] !== from || !to.includes(after.owner[i])));
    if (bad.length) prob(f, `${what}の一覧のうち ${bad.map((i) => `province:${i}（前 polity:${before.owner[i]} → 後 polity:${after.owner[i]}）`).join('・')} は、前の記録で polity:${from} の州からこの年の記録で ${to.map((x) => `polity:${x}`).join('・')} の州へ移っていない（件数ではなく州ごとの照合）`);
  };
  /** 分立・独立した新しい国が、記録上 from から分かれてこの年に成立した国か（親・成立年） */
  const newPolityCheck = (f: Fact, p: number, from: number, what: string) => {
    if (!h) return;
    const q = h.polities[p];
    if (!q) prob(f, `${what} polity:${p} が国の一覧にない`);
    else if (q.parent !== from || q.founded !== e.year) prob(f, `${what} polity:${p} の記録（分離元 polity:${q.parent}・成立 ${q.founded} 年）が、出来事（元の国 polity:${from}・${e.year} 年）と合わない`);
  };
  /**
   * 分立（内戦・中央崩壊）の結果を前後の記録と照合する（ループ 10 の P1-2）: 分立した国の一覧の計算値（自立した勢力の数・分立した新しい国）が split.parties と同じか、
   * 各新国の記録（分離元・成立年）、この年の記録で各新国が州を持つか、内戦の「分立した州」の各州が元の国から新国のどれかへ移ったか
   */
  const splitCheck = (roll: Fact, split: { from: number; parties: number[] }, what: string) => {
    const list = find(e.kind === 'civilwar' ? '自立した勢力の数' : '分立した新しい国');
    const want = split.parties.map((p) => `polity:${p}`);
    if (list) {
      const got = list.members ?? [];
      if (got.length !== want.length || !want.every((x) => got.includes(x))) prob(list, `${what}の分立した国の計算値の一覧（${got.join(',')}）が、出来事の分立した国（${want.join(',')}）と違う`);
    }
    for (const p of split.parties) newPolityCheck(list ?? roll, p, split.from, `${what}で分立した国`);
    if (h && e.moves) {
      // ループ 11 の P1-2: 出来事ごとの移転の記録があれば、各新国がこの出来事で州を得たか（立った時点で州を持つか）を記録で照合する
      const empty = split.parties.filter((p) => !e.moves!.some((m) => m.to === p && m.from === split.from));
      if (empty.length) prob(list ?? roll, `${what}で分立した国 ${empty.map((p) => `polity:${p}`).join('・')} に、元の国から移った州の記録（moves）がない`);
    } else if (h) {
      const after = snapshotAt(h, e.year);
      if (after.year !== e.year) unv(list ?? roll, `${what}: この年の記録がない`);
      else {
        const gone = split.parties.filter((p) => !after.owner.some((x) => x === p));
        // 同じ年の別の出来事がその国に関わっていれば（立った直後に併合されたなど）、この年の記録だけでは照合できない
        const busy = gone.filter((p) => h.events.some((x) => x !== e && x.year === e.year && x.polities.includes(p)));
        if (busy.length) unv(list ?? roll, `${what}: 分立した国が、同じ年の別の出来事に関わり、この年の記録で州を持たず、出来事ごとの移転の記録（moves）もない（古い保存）`);
        const bad = gone.filter((p) => !busy.includes(p));
        if (bad.length) prob(list ?? roll, `${what}で分立した国 ${bad.map((p) => `polity:${p}`).join('・')} が、この年の記録で州を持たない`);
      }
    }
    if (e.kind === 'civilwar') {
      const moved = find('分立した州');
      if (moved) movedCheck(moved, split.from, split.parties, `${what}で分立した州`);
    }
  };
  if (e.kind === 'war' && e.roles && e.success !== undefined) {
    const roll = find('勝敗の乱数');
    if (!roll) return { checked: false, problems };
    const { attacker, defender } = e.roles;
    if (roll.met !== e.success) prob(roll, `勝敗の乱数の成否（${roll.met}）と出来事の勝敗（success = ${e.success}）が違う`);
    const winner = e.success ? attacker : defender;
    if (e.outcome && e.outcome.winner !== winner) prob(roll, `出来事の勝者（outcome.winner = polity:${e.outcome.winner}）が勝敗（${e.success ? '攻撃側' : '防衛側'} polity:${winner}）と違う`);
    if (e.outcome && !e.success && e.outcome.gained.length) prob(roll, '防衛に成功した戦争で州が移っている（outcome.gained）');
    const k = stepOf(roll);
    if (k >= 0) {
      const said = e.success ? `${nameOf(attacker)}が勝利` : `${nameOf(defender)}が防衛に成功`;
      const wrong = e.success ? `${nameOf(defender)}が防衛に成功` : `${nameOf(attacker)}が勝利`;
      if (!claims[k].text.includes(said) || (nameOf(attacker) !== nameOf(defender) && claims[k].text.includes(wrong))) problems.push({ step: k, fact: roll, problem: `勝敗の段に書いた結果が、出来事の勝敗（${said}）と合わない` });
    }
    // ループ 11 の P1-2: 講和・併合で移った州を、出来事ごとの移転の記録（前後の状態と順番）で州ごとに照合する
    const total = find('移転した州の総数');
    if (e.success && total) movedCheck(total, defender, [attacker], '講和・併合で移った州');
    // ループ 11 の P1-1: 勝利の後に服属した国は、同じ年の「服属」の出来事（勝者がこの国・服属した国が相手）があること
    const sub = find('勝ちの勢いで服属した国');
    if (sub && h) {
      for (const m of sub.members ?? []) {
        const c = Number(m.slice(7));
        const ok = h.events.some((x) => x.kind === 'annex' && x.year === e.year && x.outcome?.how === 'submit' && x.outcome.winner === attacker && x.outcome.loser === c);
        if (!ok) prob(sub, `服属した国 ${m} に、同じ年の「服属」の出来事（勝者 polity:${attacker}）がない`);
      }
    } else if (sub && (sub.members ?? []).length) unv(sub, '勝利の後の服属: 歴史の記録が渡されていない');
    return { checked: true, problems, unverifiableSteps };
  }
  if (e.kind === 'annex' && e.outcome?.how === 'submit') {
    const roll = find('服属の乱数');
    if (!roll) return { checked: false, problems };
    if (roll.met !== true) prob(roll, `服属の乱数の判定が満たされていない（met = ${roll.met}）のに、出来事は服属`);
    // ループ 11 の P1-2: 服属で移った州（outcome.gained）を、出来事ごとの移転の記録で州ごとに照合する
    if (h && e.moves) {
      const r = movesCheck(h, e, e.outcome.gained, e.outcome.loser, [e.outcome.winner]);
      for (const x of r.unverifiable) unv(roll, `服属で移った州: ${x}`);
      for (const x of r.problems) prob(roll, `服属で移った州: ${x}（出来事ごとの移転の記録との照合）`);
    } else {
      // ループ 12 の P1-2: 移転の記録（moves）のない服属（古い保存）・歴史を渡さない呼び出しは、移った州を照合できない。照合済み（checked）にせず、照合不能として段に伝える
      unv(roll, h ? '服属で移った州: 出来事ごとの移転の記録（moves）がない（古い保存。移った州を州ごとに照合できない）' : '服属で移った州: 歴史の記録が渡されていない');
    }
    return { checked: true, problems, unverifiableSteps };
  }
  // ループ 12 の P1-1: 講和の後の併合（同じ年の戦争の講和の移転の二重記録）も、結ばれた戦争（transferOf）と移転の記録で照合する
  if (e.kind === 'annex' && e.outcome?.how === 'peaceAnnex') {
    const total = find('移転した州の総数');
    if (!total) return { checked: false, problems };
    const { winner, loser, gained } = e.outcome;
    const ids = (total.members ?? []).filter((m) => m.startsWith('province:')).map((m) => Number(m.slice(9)));
    if (ids.length !== gained.length || !gained.every((i) => ids.includes(i))) prob(total, `移転した州の計算値の一覧（${ids.length} 州）が、出来事の移った州（outcome.gained ${gained.length} 州）と違う`);
    if (!h) { unv(total, '講和・併合で移った州: 歴史の記録が渡されていない'); return { checked: true, problems, unverifiableSteps }; }
    const w = e.transferOf !== undefined ? h.events.find((x) => x.id === e.transferOf) : undefined;
    if (!w) { unv(total, '講和・併合で移った州: 結ばれた同じ年の戦争の記録（transferOf）がない（古い保存）'); return { checked: true, problems, unverifiableSteps }; }
    if (w.kind !== 'war' || w.year !== e.year || !w.roles || w.roles.attacker !== winner || w.roles.defender !== loser || w.success !== true) prob(total, `講和・併合が結ぶ戦争（${w.id}）の記録（種類・年・攻撃側・防衛側・勝敗）が、併合の勝者 polity:${winner}・敗者 polity:${loser} と合わない`);
    else if (w.moves) {
      const r = movesCheck(h, w, gained, loser, [winner]);
      for (const x of r.unverifiable) unv(total, `講和・併合で移った州: ${x}`);
      for (const x of r.problems) prob(total, `講和・併合で移った州: ${x}（結ばれた戦争の移転の記録との照合）`);
    } else unv(total, '講和・併合で移った州: 結ばれた戦争に出来事ごとの移転の記録（moves）がない（古い保存）');
    return { checked: true, problems, unverifiableSteps };
  }
  if (e.kind === 'civilwar') {
    const roll = find('内戦の乱数');
    if (!roll) return { checked: false, problems };
    // カードで決めた内戦は乱数を使わない（met 未定義）。乱数で決めたなら満たしている
    if (roll.met === false) prob(roll, '内戦の乱数の判定が満たされていない（met = false）のに、出来事は内戦');
    if (!e.split || !e.split.parties.length) prob(roll, '内戦の出来事に分立した国（split.parties）がない');
    else splitCheck(roll, e.split, '内戦');
    return { checked: true, problems, unverifiableSteps };
  }
  // ループ 9 の P1-3: 独立・中央崩壊・滅亡・聖戦の教義にも広げる
  if (e.kind === 'secession') {
    const moved = find('独立した州');
    if (!moved) return { checked: false, problems };
    const roll = find('独立の乱数');
    // カードで決めた独立は乱数を使わない（計算値なし）。乱数で決めたなら満たしている
    if (roll && roll.met !== true) prob(roll, `独立の乱数の判定が満たされていない（met = ${roll.met}）のに、出来事は独立`);
    if (!roll && !e.decision) prob(moved, '独立の乱数の計算値も、選んだカード（decision）もない');
    const [nid, old] = e.polities;
    if (moved.target !== `polity:${nid},polity:${old}`) prob(moved, `独立した州の計算値の対象（${moved.target}）が、出来事の新国・旧支配国（polity:${nid},polity:${old}）と違う`);
    if (!(moved.value >= 1) || (moved.members ?? []).length !== moved.value) prob(moved, `独立した州の数（${moved.value}）と一覧（${(moved.members ?? []).length} 州）が合わないか、0 州`);
    // ループ 10: 一覧の各州が実際に旧支配国から新国へ移ったか、新国の記録（分離元・成立年）が出来事と合うか
    movedCheck(moved, old, [nid], '独立した州');
    newPolityCheck(moved, nid, old, '独立した国');
    // 次の作業 9 周目: 独立後の首都（版 23 以降の記録）。独立した州の全体を新国の政体の重みで評価し直した最適合地か、
    // この年の記録の人口・交易の通行量から計算し直して照合する（独立の後に人口は動かず、交易はターンの初めに更新済みなので、判定の時点の値と同じ）
    const capF = find('独立後の首都の州の首都適合度');
    const coreF = find('独立の核の州の首都適合度');
    if (e.capital !== undefined || capF || coreF) {
      if (!capF || !coreF || e.capital === undefined) prob(capF ?? coreF ?? moved, '独立後の首都の記録（capital）と、首都・核の州の適合度の計算値がそろっていない');
      else {
        const near = (x: number, y: number) => Math.abs(x - y) <= 1e-6 * Math.max(1, Math.abs(y));
        const capRef = `province:${e.capital}`, coreRef = `province:${e.province}`;
        const ms = [...(moved.members ?? [])].sort();
        if (!(capF.target ?? '').split(',').includes(capRef) || !(capF.target ?? '').split(',').includes(`polity:${nid}`)) prob(capF, `首都の適合度の計算値の対象（${capF.target}）が、新国 polity:${nid} と独立後の首都 ${capRef} と合わない`);
        if ([...(capF.members ?? [])].sort().join(',') !== ms.join(',') || !ms.includes(capRef)) prob(capF, '首都の候補の州の一覧が、独立した州の一覧と合わないか、首都を含まない');
        if (!(coreF.target ?? '').split(',').includes(coreRef)) prob(coreF, `核の州の適合度の計算値の対象（${coreF.target}）が、独立の核の州 ${coreRef} と合わない`);
        if (coreF.value > capF.value + 1e-9) prob(capF, `核の州の適合度（${coreF.value}）が、首都の適合度（${capF.value}）を上回る`);
        if (e.capital === e.province && !near(coreF.value, capF.value)) prob(coreF, '首都が核の州なのに、首都と核の州の適合度が違う');
        if (!h) unv(capF, '独立後の首都: 歴史の記録が渡されていない');
        else {
          const snap = snapshotAt(h, e.year);
          const tr = h.trade.length ? tradeAt(h, e.year) : null;
          if (snap.year !== e.year || !tr || !h.polities[nid]) unv(capF, '独立後の首都: この年の記録か交易の記録がなく、適合度を計算し直せない');
          else {
            const realm = ms.map((m) => Number(m.slice(9)));
            const sc = realmSuitability(h.world, h.map, h.polities[nid].kind, realm, snap.population, tr.traffic);
            const best = bestOf(sc);
            const cs = sc.find((x) => x.province === e.province);
            if (!best || best.province !== e.capital || !near(best.total, capF.value)) prob(capF, `記録から計算し直した最適合地（province:${best?.province}・${best?.total}）が、独立後の首都（${capRef}・${capF.value}）と合わない`);
            if (!cs || !near(cs.total, coreF.value)) prob(coreF, `記録から計算し直した核の州の適合度（${cs?.total}）が、計算値（${coreF.value}）と合わない`);
            if (snap.capital[nid] !== e.capital) {
              const idx = h.events.findIndex((x) => x === e || (e.id !== undefined && x.id === e.id));
              const later = h.events.some((x, k) => k > idx && x.year === e.year && x.polities.includes(nid));
              if (later) unv(capF, '独立後の首都: 同じターンの後の出来事で首都・領土が動き、この年の記録の首都では確かめられない');
              else prob(capF, `独立後の首都 ${capRef} が、この年の記録の首都（province:${snap.capital[nid]}）と違う`);
            }
          }
        }
      }
    }
    return { checked: true, problems, unverifiableSteps };
  }
  if (e.kind === 'collapse') {
    const roll = find('中央崩壊の乱数');
    if (!roll) return { checked: false, problems };
    if (roll.met !== true) prob(roll, `中央崩壊の乱数の判定が満たされていない（met = ${roll.met}）のに、出来事は中央崩壊`);
    if (!e.split || !e.split.parties.length) prob(roll, '中央崩壊の出来事に分立した国（split.parties）がない');
    else if (e.split.from !== e.polities[0]) prob(roll, `分立の元の国（split.from = polity:${e.split.from}）が出来事の主体（polity:${e.polities[0]}）と違う`);
    else splitCheck(roll, e.split, '中央崩壊');
    return { checked: true, problems, unverifiableSteps };
  }
  // 次の作業 8 周目: 首都の適合度の天秤による遷都（relocation = chosen）。天秤の式・保有年数・首都の年数・遷都先を、計算値と前後の記録で照合する
  if (e.kind === 'relocate' && e.relocation === 'chosen') {
    const cur = find('今の首都の首都適合度');
    const stay = find('据え置きの値');
    const dest = find('遷都先の州の首都適合度');
    const held = find('遷都先の州を保有した年数');
    const hold = find('保有年数の割引');
    const cost = find('遷都の費用');
    const km = find('旧首都から遷都先までの距離');
    const val = find('遷都先の値');
    const yrs = find('今の首都を首都にしてからの年数');
    if (!cur || !stay || !dest || !held || !hold || !cost || !km || !val || !yrs) return { checked: false, problems };
    const b = e.polities[0];
    const near = (x: number, y: number) => Math.abs(x - y) <= 1e-6 * Math.max(1, Math.abs(y));
    if (!near(stay.value, cur.value * (1 + STAY_BONUS))) prob(stay, `据え置きの値（${stay.value}）が、今の首都の適合度 × ${1 + STAY_BONUS}（${cur.value * (1 + STAY_BONUS)}）と合わない`);
    if (!near(hold.value, holdFactor(held.value))) prob(hold, `保有年数の割引（${hold.value}）が、保有 ${held.value} 年からの式の値（${holdFactor(held.value)}）と合わない`);
    if (!near(cost.value, moveCost(km.value))) prob(cost, `遷都の費用（${cost.value}）が、距離 ${km.value} km からの式の値（${moveCost(km.value)}）と合わない`);
    if (!near(val.value, dest.value * hold.value - cost.value)) prob(val, `遷都先の値（${val.value}）が、適合度 × 割引 − 費用（${dest.value * hold.value - cost.value}）と合わない`);
    if (val.met !== true || !(val.value > stay.value) || val.threshold === undefined || !near(val.threshold, stay.value)) prob(val, `遷都先の値（${val.value}）が据え置きの値（${stay.value}）を上回る判定と合わない`);
    if (yrs.met !== true || !(yrs.value >= STAY_MIN_YEARS)) prob(yrs, `今の首都の年数（${yrs.value}）が遷都の判定の条件（${STAY_MIN_YEARS} 年以上）と合わない`);
    const destRef = `province:${e.province}`;
    if (!(dest.target ?? '').split(',').includes(destRef) || !(dest.members ?? []).includes(destRef) || !(val.target ?? '').split(',').includes(destRef)) prob(dest, `遷都先（${destRef}）が、遷都先の計算値の対象・国内の州の一覧と合わない`);
    const capProv = (cur.target ?? '').split(',').find((x) => x.startsWith('province:'));
    const oldCap = capProv ? Number(capProv.slice(9)) : -1;
    if (!h) { unv(dest, '遷都: 歴史の記録が渡されていない'); return { checked: true, problems, unverifiableSteps }; }
    // 前のターンの記録: 旧首都が首都で、今の首都の年数・保有年数が記録から作り直した値と合う
    const before = snapshotAt(h, e.year - HISTORY_STEP);
    if (before.year !== e.year - HISTORY_STEP) unv(yrs, '遷都: 前のターンの記録がない');
    else {
      if (before.capital[b] !== oldCap) prob(cur, `旧首都 province:${oldCap} が、前のターンの記録の首都（province:${before.capital[b]}）と違う`);
      const since = (pred: (s: ReturnType<typeof snapshotAt>) => boolean) => {
        let y = before.year;
        if (!pred(before)) return null;
        for (let k = Math.round(before.year / HISTORY_STEP) - 1; k >= 0; k--) { const s = h.snapshots[k]; if (!s || s.year !== k * HISTORY_STEP || !pred(s)) break; y = s.year; }
        return y;
      };
      const capFrom = since((s) => s.capital[b] === oldCap);
      if (capFrom === null || capFrom === 0 || e.year - capFrom !== yrs.value) {
        if (capFrom === 0) unv(yrs, '遷都: 記録の最初から首都なので、首都になった年を記録から確かめられない');
        else prob(yrs, `今の首都の年数（${yrs.value}）が、記録から作り直した年数（${capFrom === null ? '首都でない' : e.year - capFrom}）と合わない`);
      }
      const heldFrom = since((s) => s.owner[e.province] === b);
      const heldYears = heldFrom === null ? 0 : e.year - heldFrom;
      if (heldFrom === 0) unv(held, '遷都: 記録の最初から保有しているので、保有の年数を記録から確かめられない');
      else if (heldYears !== held.value) prob(held, `遷都先の保有年数（${held.value}）が、記録から作り直した年数（${heldYears}）と合わない`);
    }
    // 遷都先がこの年の記録の首都（同じターンの後の出来事でまた動いた場合は記録では照合できない）
    const after = snapshotAt(h, e.year);
    const idx = h.events.findIndex((x) => x === e || (e.id !== undefined && x.id === e.id));
    const later = h.events.some((x, k) => k > idx && x.year === e.year && x.polities.includes(b) && (x.kind === 'relocate' || x.kind === 'collapse' || x.kind === 'fall' || x.kind === 'annex' || x.kind === 'war'));
    if (after.year !== e.year) unv(dest, '遷都: この年の記録がない');
    else if (after.capital[b] !== e.province) {
      if (later) unv(dest, '遷都: 同じターンの後の出来事で首都・領土が動き、この年の記録の首都では遷都先を確かめられない');
      else prob(dest, `遷都先 ${destRef} が、この年の記録の首都（province:${after.capital[b]}）と違う`);
    }
    return { checked: true, problems, unverifiableSteps };
  }
  // 次の作業 5 周目: 遷都（首都を失って中央崩壊しなかった国）。占領・崩壊しなかった判定・遷都先を、計算値と同じターンの移転・この年の記録で照合する
  if (e.kind === 'relocate') {
    const cap = find('首都（');
    const rest = find('首都陥落後に残った州');
    const dest = find('遷都先の州');
    if (!cap || !rest || !dest) return { checked: false, problems };
    const [b, a] = e.polities;
    const capProv = (cap.target ?? '').split(',').find((x) => x.startsWith('province:'));
    if (cap.met !== true || !capProv || !(cap.target ?? '').startsWith(`polity:${b},polity:${a},`)) prob(cap, `首都の占領の計算値（対象 ${cap.target}・成否 ${cap.met}）が、出来事の遷都した国・占領した国（polity:${b},polity:${a}）の占領と合わない`);
    const roll = find('中央崩壊の乱数');
    const pc = find('中央崩壊の確率');
    if (roll) {
      if (roll.met !== true || !pc || !(roll.value >= pc.value)) prob(roll, `中央崩壊の乱数（${roll.value}・成否 ${roll.met}）が、崩壊しない判定（乱数 ≥ 確率 ${pc?.value}）と合わない`);
      if (!(rest.value >= 6)) prob(rest, `中央崩壊を判定したのに、残った州（${rest.value}）が 6 州未満`);
    } else if (!(rest.value < 6)) prob(rest, `残った州が ${rest.value} 州（6 州以上）なのに、中央崩壊の判定の計算値がない`);
    const destRef = `province:${e.province}`;
    if (!(rest.members ?? []).includes(destRef) || !(dest.target ?? '').split(',').includes(destRef)) prob(dest, `遷都先（${destRef}）が、残った州の一覧・遷都先の計算値の対象と合わない`);
    if (!h) { unv(dest, '遷都: 歴史の記録が渡されていない'); return { checked: true, problems, unverifiableSteps }; }
    // 旧首都が同じターンに遷都した国から占領した国へ移った（出来事ごとの移転の記録）
    const tm = turnMoves(h, e.year);
    const oldCap = capProv ? Number(capProv.slice(9)) : -1;
    if (!tm) unv(cap, '遷都: 同じターンの移転の記録（expansions）のない古い保存で、旧首都の占領を確かめられない');
    else if (!tm.some((m) => m.p === oldCap && m.from === b && m.to === a)) prob(cap, `旧首都 province:${oldCap} が、同じターンの移転の記録で polity:${b} から polity:${a} へ移っていない`);
    // 遷都先がこの年の記録の首都（同じターンの後の出来事で、また首都を失った・割れた・滅んだ場合は記録では照合できない）
    const after = snapshotAt(h, e.year);
    const idx = h.events.findIndex((x) => x === e || (e.id !== undefined && x.id === e.id));
    const later = h.events.some((x, k) => k > idx && x.year === e.year && x.polities.includes(b) && (x.kind === 'relocate' || x.kind === 'collapse' || x.kind === 'fall' || x.kind === 'annex'));
    // 次の作業 22 周目追補: 同じターンの次に首都を失わせた出来事の記録（遷都・中央崩壊の占領の計算値の州、滅亡・併合の lostCapital）が
    // この遷都先を首都として失ったと示し、同じターンの移転の記録で遷都先がこの国からその占領した国へ移っていれば、
    // 遷都先が次に首都を失うまで首都だったことを記録で照合できる（この年の記録の首都が後の出来事で変わっていても）
    const nx = after.year === e.year && after.capital[b] !== e.province && idx >= 0 ? nextCapitalLoss(h, idx, b) : null;
    const confirmedByNext = !!nx && nx.province === e.province && !!tm && tm.some((m) => m.p === e.province && m.from === b && m.to === nx.winner);
    if (after.year !== e.year) unv(dest, '遷都: この年の記録がない');
    else if (after.capital[b] !== e.province && confirmedByNext) {
      // 照合済み（遷都先 = 次に失った首都）。この年の記録の首都が後の出来事の遷都先・中央崩壊の首都か、国がなくなって首都がないことは、
      // 後の出来事の側（その遷都・中央崩壊の照合、滅亡の年）で確かめる
    } else if (after.capital[b] !== e.province) {
      // 次の作業 6 周目: 同じターンの後の出来事（併合・滅亡）で国がなくなった場合は、この年の記録に首都がない。
      // そのときも、遷都先がその後の移転の記録で遷都した国から出ていったこと（遷都の後も国の州だった）と、国の滅亡の年は照合する
      const ended = h.polities[b]?.fell === e.year && !(after.capital[b] >= 0);
      const endEvent = h.events.some((x, k) => k > idx && x.year === e.year && (x.kind === 'annex' || x.kind === 'fall') && x.outcome?.loser === b);
      if (ended && endEvent) {
        if (tm && !tm.some((m) => m.p === e.province && m.from === b)) prob(dest, `遷都先 ${destRef} が、国がなくなる同じターンの移転の記録で polity:${b} から出ていっていない（遷都の後に国の州だったことを確かめられない）`);
        unv(dest, tm
          ? '遷都: 同じターンの後の出来事（併合・滅亡）で国がなくなり、この年の記録に首都がないので遷都先を確かめられない（遷都先が国の州だったことと滅亡の年は照合済み）'
          : '遷都: 同じターンの後の出来事（併合・滅亡）で国がなくなり、この年の記録に首都がないので遷都先を確かめられない（州の移転の記録がないので、遷都先が国の州だったことは未照合。滅亡の年は照合済み）');
      } else if (later) unv(dest, '遷都: 同じターンの後の出来事でまた首都が動き、この年の記録の首都では遷都先を確かめられない');
      else prob(dest, `遷都先 ${destRef} が、この年の記録の首都（province:${after.capital[b]}）と違う`);
    }
    return { checked: true, problems, unverifiableSteps };
  }
  if (e.kind === 'fall' && e.outcome?.how === 'fall') {
    const cap = find('首都を占領した国');
    const left = find('首都を失った後の残りの領土');
    if (!cap || !left) return { checked: false, problems };
    const { winner, loser } = e.outcome;
    if (cap.met !== true || cap.target !== `polity:${loser},polity:${winner}`) prob(cap, `首都の占領の計算値（対象 ${cap.target}・成否 ${cap.met}）が、出来事の負けた側・勝った側（polity:${loser},polity:${winner}）の占領と合わない`);
    if (left.met !== true || left.value !== 0 || left.target !== `polity:${loser}`) prob(left, `残りの領土の計算値（対象 ${left.target}・値 ${left.value}）が、負けた側の残り 0 州と合わない`);
    return { checked: true, problems };
  }
  if (e.kind === 'religion' && e.about?.variant === 'militant') {
    const roll = find('乱数');
    if (!roll) return { checked: false, problems };
    if (roll.met !== true) prob(roll, `聖戦の教義の乱数の判定が満たされていない（met = ${roll.met}）のに、教義が育った`);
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

/**
 * 役割の向きの語: 主語（X）と相手（Y）の間の助詞と動詞 → 関係。passive は受け身・言い換え（「A は B から攻撃を受けた」
 * 「A は B に併合された」「A が B を破った」など）で、主語と相手の役割が能動の形と入れ替わる（ループ 10 の P1-2）。
 * 受け身の形を先に当てる（「に攻められ」を能動の「に攻め」と読まない）
 */
type RoleRel = 'attack' | 'annex' | 'submit' | 'lose' | 'capital' | 'secede' | 'ally';
const ROLE_VERBS: { re: RegExp; rel: RoleRel; passive?: true }[] = [
  { re: /^(?:（[^）]*）)?(?:から|に)[^。→、]{0,6}?(?:攻撃を受け|攻撃され|攻められ|攻め込まれ|侵攻され|侵攻を受け|侵略され)/, rel: 'attack', passive: true },
  { re: /^(?:（[^）]*）)?の[^。→、]{0,4}?(?:攻撃|侵攻|侵略)を受け/, rel: 'attack', passive: true },
  { re: /^(?:（[^）]*）)?に[^。→、]{0,4}?(?:併合され|併呑され|吸収され)/, rel: 'annex', passive: true },
  { re: /^(?:（[^）]*）)?を[^。→、]{0,4}?(?:服属させ|従え|臣従させ|屈服させ)/, rel: 'submit', passive: true },
  { re: /^(?:（[^）]*）)?(?:に[^。→、]{0,6}?(?:勝利|勝っ|勝ち|勝つ)|を[^。→、]{0,6}?(?:破っ|破り|破る|破った|下し|下す|退け))/, rel: 'lose', passive: true },
  { re: /^(?:（[^）]*）)?の首都を[^。→、]{0,2}?(?:奪っ|奪い|奪う|占領し|占領す|落と)/, rel: 'capital', passive: true },
  { re: /^(?:（[^）]*）)?(?:から|の)[^。→、]{0,4}?(?:加勢|援軍|支援)を受け/, rel: 'ally', passive: true },
  { re: /^(?:（[^）]*）)?(?:を|に)[^。→、]{0,6}?(?:攻め|攻撃|侵攻)/, rel: 'attack' },
  { re: /^(?:（[^）]*）)?を[^。→、]{0,4}?併合/, rel: 'annex' },
  { re: /^に[^。→、]{0,4}?(?:服属|臣従)/, rel: 'submit' },
  { re: /^に[^。→、]{0,6}?(?:敗れ|負け)/, rel: 'lose' },
  { re: /^に[^。→、]{0,4}?首都を(?:奪われ|占領され)/, rel: 'capital' },
  { re: /^から[^。→、]{0,4}?(?:独立|分立)/, rel: 'secede' },
  { re: /^に[^。→、]{0,4}?加勢/, rel: 'ally' },
];

/**
 * 段に書いた役割の向き（ループ 9 の P1-3、ループ 10 の P1-2）: 「X が Y を攻め」などの主語 X と相手 Y が、出来事の役割と一致するか。
 * 主語は「・」で並べた国（X1・X2が Y に加勢）も含む。受け身・言い換え（「X は Y から攻撃を受けた」「X は Y に併合された」「X が Y を破った」）は
 * 主語と相手の役割を入れ替えて照合する。国は ID で照合し、名前が同じでも ID が違えば一致としない。
 * 出来事に関係する国のうち同じ名前の国が 2 つ以上あれば、文の国名から ID を一意に決められないので照合せず ambiguous に数える（一致として通さない）。
 * 役割の構造化記録（roles・outcome・split・独立の国）がない出来事に役割の語があれば unstructured に数える
 */
export function roleDirection(e: HistEvent, text: string, nameOf: (p: number) => string, mask: readonly string[] = []): { checked: number; unstructured: number; ambiguous: number; problems: string[] } {
  const out = { checked: 0, unstructured: 0, ambiguous: 0, problems: [] as string[] };
  const cands = [...new Set([...e.polities, ...(e.roles ? [e.roles.attacker, e.roles.defender, ...e.roles.allies] : []), ...(e.outcome ? [e.outcome.winner, e.outcome.loser] : []), ...(e.split ? [e.split.from, ...e.split.parties] : [])])].filter((p) => p >= 0);
  const named = namedPolitiesAt(text, cands, nameOf, mask);
  /** 名前から ID を一意に決められない（関係する国に同じ名前の別の国がある） */
  const dup = (p: number) => cands.filter((q) => nameOf(q) === nameOf(p)).length > 1;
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
    let exp: { subj: number[]; obj: number[] } | null = null;
    const o = e.outcome;
    const winner = o ? o.winner : e.roles && e.success !== undefined ? (e.success ? e.roles.attacker : e.roles.defender) : undefined;
    const loser = o ? o.loser : e.roles && e.success !== undefined ? (e.success ? e.roles.defender : e.roles.attacker) : undefined;
    const one = (x: number | undefined) => (x !== undefined && x >= 0 ? [x] : []);
    switch (verb.rel) {
      case 'attack': exp = e.roles ? { subj: [e.roles.attacker], obj: [e.roles.defender] } : null; break;
      case 'annex': exp = winner !== undefined && o && o.gained.length ? { subj: one(winner), obj: one(loser) } : null; break;
      case 'submit': exp = o && o.how === 'submit' ? { subj: [o.loser], obj: [o.winner] } : null; break;
      case 'lose': case 'capital': exp = winner !== undefined ? { subj: one(loser), obj: one(winner) } : null; break;
      case 'secede': exp = e.kind === 'secession' && e.polities.length >= 2 ? { subj: [e.polities[0]], obj: [e.polities[1]] } : e.split ? { subj: [...e.split.parties], obj: [e.split.from] } : null; break;
      case 'ally': exp = e.roles ? { subj: [...e.roles.allies], obj: [e.roles.defender] } : null; break;
    }
    if (!exp) { out.unstructured++; continue; }
    // 受け身・言い換え: 文の主語は能動の形の相手（攻撃を受けた側 = 防衛側）
    if (verb.passive) exp = { subj: exp.obj, obj: exp.subj };
    if ([...subj, Y].some(dup)) { out.ambiguous++; continue; }
    out.checked++;
    const subjOk = subj.every((p) => exp!.subj.includes(p));
    const objOk = exp.obj.includes(Y);
    if (!subjOk || !objOk) {
      const word = verb.passive
        ? { attack: '攻撃を受けた', annex: '併合された', submit: '服属させた', lose: '破った・勝った', capital: '首都を奪った', secede: '独立・分立した', ally: '加勢を受けた' }[verb.rel]
        : { attack: '攻めた', annex: '併合した', submit: '服属した', lose: '敗れた', capital: '首都を奪われた', secede: '独立・分立した', ally: '加勢した' }[verb.rel];
      out.problems.push(`段は ${subj.map(nameOf).join('・')} が ${nameOf(Y)} に対して「${word}」と書いたが、出来事の役割では主語 ${exp.subj.map((q) => `${nameOf(q)}（polity:${q}）`).join('・') || '—'}・相手 ${exp.obj.map((q) => `${nameOf(q)}（polity:${q}）`).join('・') || '—'}（役割の向きの取り違え。国は ID で照合）`);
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
    // 大噴火（次の作業 52 周目）: 噴火の記録（年・場所・規模）と一致するものだけ
    case 'eruption': return eruptionOf(h, e) && region(e.province) && `${region(e.province)}で大噴火`;
    // 疫病の大流行（次の作業 53 周目）: 疫病の記録（始まりの州・終わったターン・減った人数）と一致するものだけ
    case 'epidemic': return epidemicOf(h, e) && region(e.province) && `${region(e.province)}から疫病の大流行`;
    case 'deplete': return region(e.province) && `${region(e.province)}の魔石鉱山が枯渇`;
    case 'culture': return C(a.culture) && C(a.fromCulture) ? `${C(a.culture)}の成立（${C(a.fromCulture)}から分化）` : null;
    case 'religion': return R(a.religion) ? (a.variant === 'militant' ? `${R(a.religion)}が聖戦を説くようになる` : a.variant ? null : `${R(a.religion)}の成立`) : null;
    case 'convert': return P(0) && R(a.religion) ? (a.variant === 'stateFaith' ? `${P(0)}が${R(a.religion)}を国教に定める` : a.variant === 'capitalConverts' ? `${P(0)}の首都が${R(a.religion)}に改宗` : null) : null;
    case 'civilwar': return e.split && h.polities[e.split.from] ? `${nameOf(e.split.from)}の内戦（${join(e.split.parties)}の分立）` : null;
    case 'collapse': return e.split && h.polities[e.split.from] ? `${nameOf(e.split.from)}の中央崩壊（${join(e.split.parties)}の分立）` : null;
    case 'secession': return P(0) && P(1) ? `${P(0)}が${P(1)}から独立` : null;
    case 'relocate': return P(0) && region(e.province) ? `${P(0)}の遷都（${region(e.province)}へ）` : null;
    // 外洋の航路（次の作業 12 周目）: 段階・航路の番号・港と到着の州（voyage）と、航路の記録（oceanRoutes）が一致するものだけ
    case 'voyage': {
      const v = e.voyage;
      // 次の作業 17 周目: 漂着は航路ではない（route = -1）。漂着の記録（History.drifts）と国・港・州・年が一致するものだけ
      if (v?.stage === 'drift') {
        const d = v.drift !== undefined ? h.drifts?.[v.drift] : undefined;
        return d && d.from === v.from && d.to === v.to && d.year === e.year && d.polity === e.polities[0] && P(0) && region(v.to)
          ? `${P(0)}の船が${region(v.to)}に流れ着く（帰りの航路は成り立たない）` : null;
      }
      const r = v ? h.oceanRoutes?.[v.route] : undefined;
      if (!v || !r || r.from !== v.from || !region(v.from) || !region(v.to)) return null;
      if (v.stage === 'discover') return r.to === v.to && r.year === e.year && r.polity === e.polities[0] && P(0) ? `${P(0)}の船団が${region(v.to)}に到達` : null;
      if (v.stage === 'trade') return r.to === v.to && r.tradeYear === e.year ? `${region(v.from)}と${region(v.to)}を結ぶ外洋の航路に交易の流れ` : null;
      // 次の作業 17 周目: 初接触の人口減少は、航路の初接触の記録（OceanRoute.contacts）の年・代表の州と一致するものだけ
      if (v.stage === 'contact') return (r.contacts ?? []).some((c) => c.year === e.year && c.province === v.to) ? `${region(v.to)}を含むまとまりの人口が外洋の初接触の後に減る` : null;
      return r.colonies.some((c) => c.year === e.year && c.province === v.to && c.polity === e.polities[0]) && P(0) ? `${P(0)}が${region(v.to)}に植民` : null;
    }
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

// ------------------------------------------------------------------ 段の文の主張単位の照合: 定型文と差し込み口（ループ 10 の P1-1）
/**
 * 国名として数えない名前（宗教・民族・動機・政体・教義・成立理由）。国名の部分一致（「安全保障のジレンマ」の中の「レン」）を避けるために先に伏せる
 */
export function nonPolityNames(h: Pick<History, 'religions' | 'cultures'>): string[] {
  return [...h.religions.map((r) => r.name), ...h.cultures.map((x) => x.name), ...Object.values(MOTIVE_INFO).map((m) => m.name), ...Object.values(KIND_NAME), ...Object.values(RELIGION_KIND), ...Object.values(BASIS_LABEL)];
}
/**
 * 差し込み口の並びの一般化（並べた国・州・成立理由は件数によらず同じ定型文）。ループ 11 の P1-1 から、語彙の一覧（動機・教義・地形・資源・政体・成立理由）を
 * 文脈の正規表現で一般化するのをやめ、生成時に ID と根拠の計算値に結んだ差し込み値（claim.slots）だけを差し込み口にする
 */
const LIST_RULES: { re: RegExp; to: string }[] = [
  { re: /\{国\}(?:・\{国\})+/g, to: '{国列}' },
  { re: /\{州\}(?:・\{州\})+/g, to: '{州列}' },
  { re: /\{成立理由\}(?:・\{成立理由\})+/g, to: '{成立理由}' },
];
/** 差し込み値の種類 → 骨組みの差し込み口 */
export const SLOT_TAG: Record<SlotKind, string> = {
  religion: '{宗}', culture: '{民}', resource: '{資源}', doctrine: '{教義}', polityKind: '{政体}', basis: '{成立理由}', motive: '{動機}', border: '{地形}',
};
const slotKindOf = (ref: string): SlotKind | null => {
  const k = ref.slice(0, ref.indexOf(':'));
  return k in SLOT_TAG ? (k as SlotKind) : null;
};
/** 差し込み値の ID から、その名前として認める表記（ID を名前に作り直す。知らない ID は null） */
export function slotNames(h: Pick<History, 'religions' | 'cultures'>, ref: string): readonly string[] | null {
  const kind = slotKindOf(ref);
  const key = ref.slice(ref.indexOf(':') + 1);
  const n = Number(key);
  const one = (x: string | undefined) => (x ? [x] : null);
  switch (kind) {
    case 'religion': return Number.isInteger(n) ? (n === -1 ? NO_RELIGION_NAMES : one(h.religions[n]?.name)) : null;
    case 'culture': return Number.isInteger(n) ? (n === -1 ? NO_CULTURE_NAMES : one(h.cultures[n]?.name)) : null;
    case 'resource': return one((RESOURCE_INFO as Record<string, { name: string } | undefined>)[key]?.name);
    case 'doctrine': return one(RELIGION_KIND[key as ReligionKind]);
    case 'polityKind': return one(KIND_NAME[key as PolityKind]);
    case 'basis': return one(BASIS_LABEL[key as KindBasis]);
    case 'motive': return one(MOTIVE_INFO[key as MotiveKind]?.name);
    case 'border': return one(BORDER_NAME[key]);
    default: return null;
  }
}

/**
 * 段の文の骨組み（ループ 10 の P1-1）: 文から、構造化記録に結ばれた差し込み口だけを抜いた形。
 *  - {数}: 数量の根拠（claim.quantities）の位置と表示（値は数量監査で計算値から再現できることを別に照合）
 *  - {州}: 生成時に州 ID に結んだ呼び名（claim.regions）。結べなかった呼び名は抜かない（定型文に一致しない）
 *  - {国}: 世界の国名（どの国かは段の国名・役割の照合で別に確かめる）。{宗}・{民}: 世界の宗教・民族の名前
 *  - 語彙の一覧（動機・教義・地形・資源・政体・成立理由）は VOCAB_RULES の文脈でだけ一般化する
 * それ以外の文字はすべて骨組みに残るので、生成側の定型文にない語（「刺客」「倒れた」など）が 1 字でも入れば定型文と一致しない
 */
export function claimSkeleton(h: Pick<History, 'polities' | 'religions' | 'cultures'>, c: Pick<Claim, 'text' | 'quantities' | 'regions' | 'slots'>, nameOf: (p: number) => string = (p) => h.polities[p]?.name ?? ''): string {
  const spans: { at: number; len: number; tag: string }[] = [];
  for (const x of c.quantities ?? []) if (c.text.slice(x.at, x.at + x.display.length) === x.display) spans.push({ at: x.at, len: x.display.length, tag: '{数}' });
  for (const r of c.regions ?? []) if (c.text.slice(r.at, r.at + r.label.length) === r.label) spans.push({ at: r.at, len: r.label.length, tag: '{州}' });
  // ループ 11 の P1-1: 差し込み値は、生成時に ID と根拠の計算値に結んだもの（claim.slots）だけを差し込み口にする。結ばれていない宗教・民族・語彙の名前は
  // 骨組みにそのまま残る（定型文と一致しない）。国名は伏せる語（nonPolityNames）を除いて探す
  for (const x of c.slots ?? []) {
    const kind = slotKindOf(x.ref);
    if (kind && c.text.slice(x.at, x.at + x.label.length) === x.label) spans.push({ at: x.at, len: x.label.length, tag: SLOT_TAG[kind] });
  }
  for (const x of namedPolitiesAt(c.text, h.polities.map((p) => p.id), nameOf, nonPolityNames(h))) spans.push({ at: x.at, len: nameOf(x.polity).length, tag: '{国}' });
  spans.sort((a, b) => a.at - b.at || b.len - a.len);
  let s = '', pos = 0;
  for (const sp of spans) {
    if (sp.at < pos) continue;
    s += c.text.slice(pos, sp.at) + sp.tag;
    pos = sp.at + sp.len;
  }
  s += c.text.slice(pos);
  for (const r of LIST_RULES) s = s.replace(r.re, r.to);
  return s;
}

const templateSets = new Map<string, Set<string>>();
/** 出来事の種類ごとの定型文の集合（claimTemplates.ts の CLAIM_TEMPLATES） */
export function claimTemplatesOf(kind: string): Set<string> {
  let s = templateSets.get(kind);
  if (!s) { s = new Set(CLAIM_TEMPLATES[kind] ?? []); templateSets.set(kind, s); }
  return s;
}

/**
 * 段の文が、年代記の生成する定型文（出来事の種類ごと）に差し込み口だけを変えて一致するか（ループ 10 の P1-1）。
 * 一致しなければ、文は構造化記録から生成した文として主張単位で照合できない（計算済みの歴史の枠に入れない）
 */
export function templateMatch(h: History, e: HistEvent, c: Pick<Claim, 'text' | 'quantities' | 'regions' | 'slots'>, nameOf?: (p: number) => string): { skeleton: string; known: boolean; support: TemplateSupport | null } {
  const skeleton = claimSkeleton(h, c, nameOf);
  const known = claimTemplatesOf(e.kind).has(skeleton);
  return { skeleton, known, support: known ? TEMPLATE_SUPPORT[e.kind]?.[skeleton] ?? null : null };
}

// ------------------------------------------------------------------ 差し込み値の照合（ループ 11 の P1-1、ループ 12 の P1-1）
/**
 * 差し込み値の元の計算状態への結び（ループ 12 の P1-1）: 同定の計算値（idFact）は生成時に差し込み値から作る記録なので、
 * 差し込み値と同定の計算値の一致は自己一致にすぎない。差し込み値ごとに、同定の計算値とは別の、計算の入力・結果（地図の鉱床と境、
 * 年ごとの記録、宗教・民族・国の一覧、出来事の構造化記録、計算に使った条件の計算値の ident）のどれと照合したかを記録する。
 * どれとも照合できない差し込み値は、照合できない（unverifiable）として段を歴史の枠から外す
 */
export type SlotGround = 'record' | 'religionList' | 'cultureList' | 'polityList' | 'snapshot' | 'deposit' | 'border' | 'capitalTrace';
export const SLOT_GROUND_NAME: Record<SlotGround, string> = {
  record: '出来事の構造化記録（動機・宗教・民族の about）',
  religionList: '宗教の一覧（教義・成立した州）',
  cultureList: '民族の一覧（分化の元・成立した州と年）',
  polityList: '国の一覧（政体・成立理由）',
  snapshot: '年ごとの記録（州の宗教・民族、国の首都）',
  deposit: '地図の鉱床と、計算に使った鉱床の条件の計算値（ident）・前のターンの記録の領土',
  border: '地図の境の種類と障壁、計算に使った障壁の計算値（ident）・前のターンの記録の領土',
  capitalTrace: '出来事の時点の首都（前のターンの記録の首都か国の一覧の成立の州に、同じターンの前の遷都・中央崩壊の出来事を順に当てたもの）',
};

/**
 * 出来事の時点（同じターンの途中）の国 p の首都を、記録から辿る（次の作業 22 周目追補）。
 * 年ごとの記録（snapshots）はターンの終わりの首都しか持たないので、同じターンの前の戦争で首都を失って遷都した国や、
 * このターンに成立した国（前のターンの記録に首都がない）の、出来事の時点の首都は記録の首都では決まらない。そこで:
 *  - 始まり = 前のターンの記録の首都。その国がこのターンに成立した（前のターンの記録に国がない）なら、国の一覧の起源の州（成立時の首都）
 *  - そこへ、同じターンで出来事より前に記録された、p の首都を動かした出来事（遷都 = 出来事の州、中央崩壊 = 出来事の州の新しい首都）を順に当てる
 * 同じターンの前の出来事で p が滅んだ・併合された、始まりの首都がない場合は null（辿れない）。
 * 首都が動くのは遷都・中央崩壊・滅亡・併合の出来事だけ（内戦は元の国の首都を変えない。独立・慣性つきの遷都はターンの後半）という歴史の計算の順に依る
 */
export function capitalAtEvent(h: History, index: number, p: number): { province: number; via: string[] } | null {
  const e = h.events[index];
  const pol = h.polities[p];
  if (!e || !pol) return null;
  const before = snapshotAt(h, e.year - HISTORY_STEP);
  const hasBefore = before.year === e.year - HISTORY_STEP;
  const b0 = hasBefore ? before.capital[p] : undefined;
  const via: string[] = [];
  let cap: number;
  if (b0 !== undefined && b0 >= 0) { cap = b0; via.push(`${before.year} 年の記録の首都 province:${b0}`); }
  else if (hasBefore && b0 === undefined && pol.founded === e.year && pol.originProvince >= 0) { cap = pol.originProvince; via.push(`国の一覧の成立（${pol.founded} 年・起源の州 province:${cap}）`); }
  else return null;
  for (let k = 0; k < index; k++) {
    const x = h.events[k];
    if (x.year !== e.year) continue;
    if (x.kind === 'relocate' && x.polities[0] === p) { cap = x.province; via.push(`#${k} 遷都（province:${cap}）`); }
    else if (x.kind === 'collapse' && x.split?.from === p) { cap = x.province; via.push(`#${k} 中央崩壊（province:${cap}）`); }
    else if ((x.kind === 'fall' || x.kind === 'annex') && x.outcome?.loser === p) return null;
  }
  return { province: cap, via };
}

/**
 * 同じターンで index より後に、国 p の首都を失わせた最初の出来事と、その記録が示す失った首都の州（次の作業 22 周目追補）。
 * 首都を失った遷都・中央崩壊は「首都（…）を…が占領」の計算値の対象の州、滅亡・講和の後の併合は記録 lostCapital（版 29 以降）。
 * 占領した国（winner）は遷都・中央崩壊は出来事の 2 番目の国、滅亡・併合は outcome.winner。記録が示さなければ province = null
 */
export function nextCapitalLoss(h: History, index: number, p: number): { k: number; province: number | null; winner: number } | null {
  const e = h.events[index];
  if (!e) return null;
  const capOf = (x: HistEvent) => {
    const f = (x.facts ?? []).find((y) => y.label.startsWith('首都（') && y.met === true);
    const t = (f?.target ?? '').split(',').find((r) => r.startsWith('province:'));
    return t ? Number(t.slice(9)) : null;
  };
  for (let k = index + 1; k < h.events.length; k++) {
    const x = h.events[k];
    if (x.year !== e.year) continue;
    if (x.kind === 'relocate' && x.relocation !== 'chosen' && x.polities[0] === p) return { k, province: capOf(x), winner: x.polities[1] ?? -1 };
    if (x.kind === 'collapse' && x.split?.from === p) return { k, province: capOf(x), winner: x.polities[1] ?? -1 };
    if ((x.kind === 'fall' || x.kind === 'annex') && x.outcome?.loser === p) {
      // 服属（submit）は首都の州の記録を持たない
      return { k, province: x.outcome.how === 'fall' || x.outcome.how === 'peaceAnnex' ? x.lostCapital ?? null : null, winner: x.outcome.winner };
    }
  }
  return null;
}
/** 同じ年の記録（ターンの終わり）が、出来事の時点の州の宗教・民族と同じになる出来事の種類（宗教・民族はターンの前半で決まり、後半で変わらない） */
const SAME_YEAR_SNAPSHOT_KINDS = new Set(['war', 'secession', 'convert']);

/** このターン（year）のすべての移転（出来事ごとの moves と、記録しない移転 expansions）。古い保存（expansions なし）は null */
function turnMoves(h: History, year: number): { p: number; from: number; to: number }[] | null {
  if (!h.expansions) return null;
  return [...h.events.filter((x) => x.year === year).flatMap((x) => x.moves ?? []), ...h.expansions.filter((x) => x.year === year)];
}

/**
 * 1 つの差し込み値を、同定の計算値とは別の計算の入力・結果と照合する（ループ 12 の P1-1）。
 * grounds = 照合できた根拠、problems = 食い違い、unverifiable = 照合を試みたが確かめられなかった理由
 */
export function groundSlot(h: History, e: HistEvent, c: Pick<Claim, 'deps'>, x: ClaimSlot, f: Fact, byId: Map<string, Fact>): { grounds: SlotGround[]; problems: string[]; unverifiable: string[]; snapshotChecked: number } {
  const grounds: SlotGround[] = [], problems: string[] = [], unverifiable: string[] = [];
  let snapshotChecked = 0;
  const kind = slotKindOf(x.ref);
  const key = x.ref.slice(x.ref.indexOf(':') + 1);
  const n = Number(key);
  const m = f.meaning ?? f.label;
  const at = `差し込み値「${x.label}」（${x.ref}）`;
  const deps = (c.deps ?? []).map((d) => byId.get(d)).filter((y): y is Fact => !!y && y !== f);
  const before = snapshotAt(h, e.year - HISTORY_STEP);
  const hasBefore = before.year === e.year - HISTORY_STEP;
  switch (kind) {
    case 'motive':
      if (e.motives) grounds.push('record');
      break;
    case 'doctrine':
      if (x.about.startsWith('religion:') && h.religions[Number(x.about.slice(9))]) grounds.push('religionList');
      break;
    case 'polityKind': case 'basis':
      if (e.kind === 'secession' && (m === '同定: 選ばれた政体' || m === '同定: 分離元の政体' || m === '同定: 政体の成立理由')) grounds.push('polityList');
      break;
    case 'religion':
      if ((e.kind === 'convert' && m === '同定: 領内で最も多い信仰') || (e.kind === 'religion' && e.about?.variant === 'militant')) grounds.push('record');
      if (m === '同定: この州で生まれた宗教') grounds.push('religionList');
      break;
    case 'culture':
      // 民族の分化: 分化の元の民族を、民族の一覧（新しい民族の分化の元・成立した州・成立年）と照合する
      if (e.kind === 'culture' && m.startsWith('同定: 分化の元の民族')) {
        const nc = e.about?.culture !== undefined ? h.cultures[e.about.culture] : undefined;
        if (!nc) unverifiable.push(`${at}: 出来事の新しい民族が民族の一覧にない`);
        else {
          grounds.push('cultureList');
          if (nc.parent !== n) problems.push(`${at} が、民族の一覧の分化の元（${nc.name} の parent = culture:${nc.parent}）と違う`);
          if (x.about !== `province:${nc.origin}` || nc.founded !== e.year) problems.push(`${at} の州・年（${x.about}・${e.year} 年）が、民族の一覧の新しい民族の成立（province:${nc.origin}・${nc.founded} 年）と違う`);
        }
      }
      break;
    case 'resource': {
      // 計算に使った鉱床の条件の計算値（自国の領内の鉱床の州数・相手の州の鉱床）に付けた資源の ID と照合する
      const used = deps.filter((y) => y.ident?.startsWith('resource:'));
      if (!used.length) { unverifiable.push(`${at}: 段の依存に、計算に使った鉱床の条件の計算値（資源の ID つき）がない（版 16 より前の保存）`); break; }
      const other = used.filter((y) => y.ident !== x.ref);
      if (other.length) problems.push(`${at} が、計算に使った鉱床の条件（${[...new Set(other.map((y) => `${y.label} = ${y.ident}`))].join('・')}）の資源と違う`);
      // 地図の鉱床: 相手の州にこの資源の鉱床がある
      const tProv = used.flatMap((y) => (y.target ?? '').split(',')).filter((r) => r.startsWith('province:')).map((r) => Number(r.slice(9)));
      if (!tProv.length) unverifiable.push(`${at}: 鉱床の条件の計算値に相手の州の対象がない`);
      for (const t of tProv) {
        const pr = h.map.provinces[t];
        if (!pr) problems.push(`${at}: 相手の州 province:${t} が地図にない`);
        else if (!(pr.resources as readonly string[]).includes(key)) problems.push(`${at}: 地図の相手の州 province:${t} に ${key} の鉱床がない（鉱床は ${pr.resources.join('・') || 'なし'}）`);
      }
      // 時代: 鉄は鉄器時代、銅・錫は青銅器時代
      if (key === 'iron' && e.year < IRON_START) problems.push(`${at}: ${e.year} 年は鉄器時代（${IRON_START} 年〜）より前`);
      if ((key === 'copper' || key === 'tin') && e.year >= BRONZE_END) problems.push(`${at}: ${e.year} 年は青銅器時代（〜${BRONZE_END} 年）より後`);
      // 自国の領内: 前のターンの記録で主体の国の州のうち、このターンに国の外へ移った記録のない州に、この資源の鉱床がない
      if (x.about.startsWith('polity:')) {
        const p = Number(x.about.slice(7));
        if (!hasBefore) unverifiable.push(`${at}: 前のターンの記録がなく、自国の領内の鉱床を確かめられない`);
        else {
          const tm = turnMoves(h, e.year);
          const left = new Set((tm ?? []).filter((y) => y.from === p).map((y) => y.p));
          const owned = [...before.owner.keys()].filter((i) => before.owner[i] === p && (h.map.provinces[i]?.resources as readonly string[] | undefined)?.includes(key));
          const kept = owned.filter((i) => !left.has(i));
          if (kept.length && !tm) unverifiable.push(`${at}: 前のターンの記録で自国の州に鉱床があり、同じターンの移転の記録（expansions）のない古い保存では確かめられない`);
          else if (kept.length) problems.push(`${at}: 前のターンの記録で ${x.about} の州 ${kept.map((i) => `province:${i}`).join('・')} に ${key} の鉱床があり、このターンに国の外へ移った記録もない（「領内に鉱床がない」と合わない）`);
        }
      }
      if (!problems.length && !unverifiable.length) grounds.push('deposit');
      break;
    }
    case 'border': {
      // 計算に使った障壁の計算値（兵力比の入力）に付けた地形の ID と、地図の境（種類・障壁）と照合する
      const used = deps.filter((y) => y.ident?.startsWith('border:'));
      if (!used.length) { unverifiable.push(`${at}: 段の依存に、計算に使った障壁の計算値（地形の ID つき）がない（版 16 より前の保存）`); break; }
      if (used.some((y) => y.ident !== x.ref)) problems.push(`${at} が、計算に使った障壁の計算値の地形（${[...new Set(used.map((y) => y.ident))].join('・')}）と違う`);
      const t = x.about.startsWith('province:') ? Number(x.about.slice(9)) : -1;
      const pt = h.map.provinces[t];
      const atk = e.roles?.attacker;
      if (!pt || atk === undefined) { unverifiable.push(`${at}: 争う州か攻撃側の記録がない`); break; }
      for (const b of used) {
        // 争う州に接する州 j の、t への境で、種類と障壁が計算値と同じもの
        // 版 28 以降（近海の海路の時代絞り）: 出来事の年に使えた隣接だけ（使えない海路の向こうの州を攻撃側の足場と数えない）
        const open = (l: ProvinceLink) => (h.engineVersion ?? 0) < 28 || linkOpenAt(l, e.year);
        const js = pt.links.filter(open).map((l) => l.to).filter((j) => h.map.provinces[j]?.links.some((l) => l.to === t && l.kind === key && Math.abs(l.barrier - b.value) < 1e-9 && open(l)));
        if (!js.length) { problems.push(`${at}: 地図の争う州 province:${t} に、地形 ${key}・障壁 ${b.value} の境がない`); continue; }
        if (!hasBefore) { unverifiable.push(`${at}: 前のターンの記録がなく、境の向こうの州が攻撃側の州かを確かめられない`); continue; }
        const tm = turnMoves(h, e.year);
        const ok = js.some((j) => before.owner[j] === atk || (tm ?? []).some((y) => y.p === j && y.to === atk));
        if (!ok && !tm) unverifiable.push(`${at}: 境の向こうの州が前のターンの記録で攻撃側の州でなく、同じターンの移転の記録（expansions）のない古い保存では確かめられない`);
        else if (!ok) problems.push(`${at}: 地形 ${key}・障壁 ${b.value} の境の向こうの州（${js.map((j) => `province:${j}`).join('・')}）が、前のターンの記録でもこのターンの移転でも攻撃側 polity:${atk} の州でない`);
      }
      if (!problems.length && !unverifiable.length) grounds.push('border');
      break;
    }
  }
  // 宗教・民族を年ごとの記録と照合する: 出来事より前の年の値はその年の記録、同じ年の値は（宗教・民族がターンの前半で決まる出来事の種類だけ）この年の記録
  if ((kind === 'religion' || kind === 'culture') && f.year !== undefined) {
    const sameYear = f.year === e.year;
    const snap = snapshotAt(h, f.year);
    if (snap.year === f.year && (!sameYear || SAME_YEAR_SNAPSHOT_KINDS.has(e.kind))) {
      let provs: number[] = [];
      /** 同じターンに首都が移った（前のターンの記録とこの年の記録で首都が違う・どちらかにない）: 出来事の時点の首都を記録から一意に決められない */
      let capitalMoved = false;
      /** 次の作業 22 周目追補: 首都が移ったとき、出来事の時点の首都を記録から辿ったもの（capitalAtEvent） */
      let traced: { province: number; via: string[] } | null = null;
      if (x.about.startsWith('province:')) provs = [Number(x.about.slice(9))];
      else if (x.about.startsWith('polity:')) {
        const p = Number(x.about.slice(7));
        if (!sameYear) provs = [snap.capital[p] ?? -1];
        else if (e.kind === 'convert') provs = [hasBefore && before.capital[p] !== undefined ? before.capital[p] : snap.capital[p] ?? -1]; // 国教化はターンの前半（戦争の前）
        else if (e.kind === 'secession') provs = [snap.capital[p] ?? -1]; // 独立はターンの最後（首都はもう動かない）
        else {
          // 戦争: 同じターンの別の戦争で首都が移ることがあるので、前のターンの首都とこの年の首都のどちらか
          const b0 = hasBefore ? before.capital[p] : undefined, a0 = snap.capital[p];
          capitalMoved = b0 === undefined || b0 < 0 || a0 === undefined || a0 < 0 || b0 !== a0;
          provs = [...new Set([b0, a0].filter((v): v is number => v !== undefined && v >= 0))];
          // 次の作業 22 周目追補: 戦争は攻撃側ごとに順に判定し、動機はその時点の首都で決まる。同じターンの前の戦争で首都を失って遷都した国・
          // このターンに成立した国は、前のターン・この年の記録の首都のどちらとも違う首都で動機を決めることがある。
          // 前のターンの記録（か国の成立）と同じターンの前の遷都・中央崩壊の出来事から、出来事の時点の首都を辿る（capitalAtEvent）
          if (capitalMoved) {
            const idx = h.events.findIndex((y) => y === e || (e.id !== undefined && y.id === e.id));
            if (idx >= 0) traced = capitalAtEvent(h, idx, p);
          }
        }
      }
      provs = provs.filter((i) => i >= 0);
      if (provs.length || traced) {
        snapshotChecked++;
        const valOf = (i: number) => `${kind}:${kind === 'religion' ? snap.religion[i] : snap.culture[i]}`;
        const vs = provs.map(valOf);
        if (vs.includes(x.ref)) grounds.push('snapshot');
        // 辿った首都の、この年の記録の宗教・民族（宗教・民族はターンの前半で決まり、戦争で変わらない）と一致すれば、記録と辿った首都の 2 つで照合した
        else if (traced && valOf(traced.province) === x.ref) grounds.push('snapshot', 'capitalTrace');
        else if (capitalMoved) unverifiable.push(`${at}: 同じターンに首都が移るか滅び（前のターンとこの年の記録の首都: ${provs.map((i) => `province:${i}`).join('・') || 'なし'}${traced ? `、記録から辿った出来事の時点の首都: province:${traced.province}（${traced.via.join(' → ')}）の${valOf(traced.province)}` : '、出来事の時点の首都を記録から辿れない'}）、出来事の時点の首都を記録から一意に決められず、記録の首都の${kind === 'religion' ? '宗教' : '民族'}（${vs.join('・') || 'なし'}）とも違う`);
        else problems.push(`${at} が、${f.year} 年の記録（province:${provs[0]} の${kind === 'religion' ? '宗教' : '民族'} ${vs[0]}）と違う`);
      }
    }
  }
  return { grounds: [...new Set(grounds)], problems, unverifiable, snapshotChecked };
}

/**
 * 段の差し込み値（claim.slots）を、ID・根拠の計算値・主体・時点・出来事の構造化記録と照合する。問題の一覧を返す:
 *  - 文中の位置に名前があり、名前が ID から作り直した名前と同じ（別の宗教・民族の名前に差し替えた文を検出する）
 *  - 根拠の計算値が段の依存にあり、その一覧（members）に ID があり、対象（target）に主体（about）があり、時点が同じで出来事の年以前
 *  - 主体の文脈: 主体が国なら文中で直前に書いた国、州なら直前の州の呼び名（生成時の州 ID）、宗教なら直前の宗教の差し込み値と同じ
 *  - 出来事の構造化記録との照合: 戦争目的・副次の動機は出来事の動機（motives）、改宗・聖戦の宗教と民族の分化の元の民族は出来事の about、
 *    聖都の宗教は宗教の成立した州、教義は宗教の一覧の教義、独立の政体・成立理由・分離元の政体は国の一覧の記録
 *  - ループ 12 の P1-1: 元の計算状態への結び（groundSlot）。資源は計算に使った鉱床の条件の計算値の資源 ID・地図の鉱床・時代・前のターンの領土、
 *    国境の地形は計算に使った障壁の計算値の地形 ID・地図の境の種類と障壁・攻撃側の州、宗教・民族は前の年だけでなく同じ年の記録とも照合する。
 *    どの計算の入力・結果とも照合できなかった差し込み値は unverifiable に理由を残す（段は歴史の枠に入らない）
 * 結ばれていない宗教・民族の名前（文中にあるが差し込み値がない）も問題とする
 */
export function auditSlots(h: History, e: HistEvent, c: Pick<Claim, 'text' | 'deps' | 'slots' | 'regions'>, byId: Map<string, Fact>, nameOf: (p: number) => string = (p) => h.polities[p]?.name ?? ''): { problems: string[]; snapshotChecked: number; unverifiable: string[]; grounds: { ref: string; label: string; by: SlotGround[] }[] } {
  const problems: string[] = [];
  const unverifiable: string[] = [];
  const grounds: { ref: string; label: string; by: SlotGround[] }[] = [];
  let snapshotChecked = 0;
  const slots = [...(c.slots ?? [])].sort((a, b) => a.at - b.at);
  const named = namedPolitiesAt(c.text, h.polities.map((p) => p.id), nameOf, nonPolityNames(h));
  for (const x of slots) {
    const at = `差し込み値「${x.label}」（${x.ref}）`;
    if (c.text.slice(x.at, x.at + x.label.length) !== x.label) { problems.push(`${at} が文中の位置 ${x.at} にない`); continue; }
    const names = slotNames(h, x.ref);
    if (!names) problems.push(`${at} の ID が世界の一覧にない`);
    else if (!names.includes(x.label)) problems.push(`${at} の名前が、ID から作り直した名前（${names.join('・')}）と違う（別の名前への差し替え）`);
    if (!(c.deps ?? []).includes(x.factId)) problems.push(`${at} の根拠 ${x.factId} が段の依存にない`);
    const f = byId.get(x.factId);
    if (!f) { problems.push(`${at} の根拠 ${x.factId} がこの出来事の計算値にない`); continue; }
    if (!(f.members ?? []).includes(x.ref)) problems.push(`${at} の ID が、根拠 ${f.label} の一覧（${(f.members ?? []).join(',')}）にない`);
    if (!(f.target ?? '').split(',').includes(x.about)) problems.push(`${at} の主体 ${x.about} が、根拠 ${f.label} の対象（${f.target}）にない`);
    if (f.year === undefined || f.year !== x.year) problems.push(`${at} の時点 ${x.year} が、根拠 ${f.label} の時点 ${f.year} と違う`);
    else if (f.year > e.year) problems.push(`${at} の根拠の時点 ${f.year} が出来事の年 ${e.year} より後`);
    // 主体の文脈
    if (x.about.startsWith('polity:')) {
      const before = named.filter((n) => n.at < x.at).pop();
      const p = Number(x.about.slice(7));
      if (before && before.polity !== p && nameOf(before.polity) !== nameOf(p)) problems.push(`${at} の直前の国 ${nameOf(before.polity)} が、差し込み値の主体 ${x.about} と違う`);
    } else if (x.about.startsWith('province:')) {
      const before = (c.regions ?? []).filter((r) => r.at < x.at).sort((a, b) => a.at - b.at).pop();
      if (before && `province:${before.province}` !== x.about) problems.push(`${at} の直前の州 province:${before.province} が、差し込み値の主体 ${x.about} と違う`);
    } else if (x.about.startsWith('religion:')) {
      const before = slots.filter((y) => y.at < x.at && y.ref.startsWith('religion:')).pop();
      if (before && before.ref !== x.about) problems.push(`${at} の直前の宗教 ${before.ref} が、差し込み値の主体 ${x.about} と違う`);
    }
    problems.push(...structuredSlotCheck(h, e, x, f));
    // ループ 12 の P1-1: 元の計算状態への結び
    const g = groundSlot(h, e, c, x, f, byId);
    snapshotChecked += g.snapshotChecked;
    problems.push(...g.problems);
    unverifiable.push(...g.unverifiable);
    grounds.push({ ref: x.ref, label: x.label, by: g.grounds });
    if (!g.grounds.length && !g.problems.length && !g.unverifiable.length) unverifiable.push(`${at}: 同定の計算値のほかに照合できる計算の入力・結果がない（差し込み値と同定の計算値の一致だけでは自己一致）`);
  }
  // 結ばれていない宗教・民族の名前（固有名）。差し込み値の範囲は除く
  let rest = c.text;
  for (const x of slots) if (rest.slice(x.at, x.at + x.label.length) === x.label) rest = rest.slice(0, x.at) + '\u0002'.repeat(x.label.length) + rest.slice(x.at + x.label.length);
  for (const nm of [...h.religions.map((r) => r.name), ...h.cultures.map((x) => x.name)].filter(Boolean)) {
    if (rest.includes(nm)) problems.push(`宗教・民族の名前「${nm}」を、生成時の ID と根拠の計算値に結んでいない（差し込み値がない）`);
  }
  return { problems: [...new Set(problems)], snapshotChecked, unverifiable: [...new Set(unverifiable)], grounds };
}
/** 差し込み値と出来事の構造化記録（動機・about・宗教と国の一覧）の照合 */
function structuredSlotCheck(h: History, e: HistEvent, x: ClaimSlot, f: Fact): string[] {
  const out: string[] = [];
  const kind = slotKindOf(x.ref);
  const key = x.ref.slice(x.ref.indexOf(':') + 1);
  const n = Number(key);
  const m = f.meaning ?? f.label;
  const at = `差し込み値「${x.label}」（${x.ref}）`;
  if (kind === 'motive' && e.motives) {
    if (m === '同定: 戦争目的（主な動機）' && e.motives[0] !== key) out.push(`${at} が、出来事の主な動機（motive:${e.motives[0]}）と違う`);
    else if (!e.motives.includes(key as MotiveKind)) out.push(`${at} が、出来事の動機（${e.motives.join('・')}）にない`);
  }
  if (kind === 'doctrine' && x.about.startsWith('religion:')) {
    const r = h.religions[Number(x.about.slice(9))];
    if (!r || r.kind !== key) out.push(`${at} が、宗教の一覧の教義（${x.about} = doctrine:${r?.kind}）と違う`);
  }
  if (kind === 'religion') {
    if ((e.kind === 'convert' && m === '同定: 領内で最も多い信仰') || (e.kind === 'religion' && e.about?.variant === 'militant')) {
      if (e.about?.religion !== n) out.push(`${at} が、出来事の宗教（religion:${e.about?.religion}）と違う`);
    }
    if (m === '同定: この州で生まれた宗教' && x.about !== `province:${h.religions[n]?.origin}`) out.push(`${at} の成立した州（province:${h.religions[n]?.origin}）が、聖都として書いた州（${x.about}）と違う`);
  }
  if (kind === 'culture' && e.kind === 'culture' && m.startsWith('同定: 分化の元の民族') && e.about?.fromCulture !== n) out.push(`${at} が、出来事の分化の元の民族（culture:${e.about?.fromCulture}）と違う`);
  if (e.kind === 'secession' && (kind === 'polityKind' || kind === 'basis')) {
    const [nid, old] = e.polities;
    if (m === '同定: 選ばれた政体' && h.polities[nid]?.kind !== key) out.push(`${at} が、独立した国 polity:${nid} の政体（${h.polities[nid]?.kind}）と違う`);
    if (m === '同定: 分離元の政体' && h.polities[old]?.kind !== key) out.push(`${at} が、分離元 polity:${old} の政体（${h.polities[old]?.kind}）と違う`);
    if (kind === 'basis' && !(h.polities[nid]?.basis ?? []).includes(key as KindBasis)) out.push(`${at} が、独立した国 polity:${nid} の成立理由（${(h.polities[nid]?.basis ?? []).join('・')}）にない`);
  }
  return out;
}

// ------------------------------------------------------------------ 計算済みの歴史として表示する記録の照合（ループ 8 の P1-2）
/**
 * この世界のシミュレーションで計算していない種類の出来事（地震・津波など）と病名、中世の上限を超える技術の語。
 * 物語・返答の検査（ai/common.ts）と、計算済みの歴史として表示する題の検査で共有する。
 * 次の作業 17 周目: 初接触の人口減少（外洋の初接触の後の人口の一度の減少）はモデルにしたが、病気そのもの（種類・症状・広がり方）は計算していないので、
 * 固有の病名と、病気の一般語のうち「疾病」「感染（症）」は計算していない語として引き続き UNMODELED_TERMS で弾く（「病気」「流行」は CONTACT_DISEASE_TERMS で、初接触の人口減少の出来事を引いた AI の物語の文だけ許す）。
 * マラリアは入れない: 生態の収容力の「健康」の項（ecology.ts・explain.ts の「高温多湿の低地ではマラリアなどの風土病が人口を抑える」）で既に計算している風土病の例として根拠に出るため
 */
export const UNMODELED_TERMS = /伝染病|流行病|黒死病|ペスト|天然痘|はやり病|疾病|感染|麻疹|はしか|コレラ|チフス|赤痢|結核|梅毒|インフルエンザ|地震|津波|大洪水|隕石|火薬|鉄砲|銃|大砲|蒸気/;
/**
 * 病気の一般語（次の作業 17 周目）: AI の物語の文では、初接触の人口減少の出来事（年代記の外洋の contact の段）かその計算値を根拠に引いた文に限って許し、
 * それ以外（根拠なし・別の出来事の根拠）の文は採用しない。返答（根拠の照合をしない）では警告する。年代記の題・計算値の段には出さない（生成側も使わない）
 */
export const CONTACT_DISEASE_TERMS = /病気|流行/;
/**
 * 計算済みの歴史の枠（年代記の題・段）で検査する語（ループ 9 の P1-2）: UNMODELED_TERMS に、計算していない人物の行動・事件
 * （暗殺・処刑・クーデター）と火災を加える。AI の文（物語・返答）は常に創作として表示するので、AI の文の検査は UNMODELED_TERMS のまま
 */
export const UNMODELED_RECORD_TERMS = new RegExp(`${UNMODELED_TERMS.source}|暗殺|毒殺|謀殺|処刑|クーデター|大火|火災`);
/**
 * 噴火の語（次の作業 52 周目、版 34）: 大噴火は計算するようになったので、噴火の記録（History.eruptions）に結べる出来事の題・段でだけ許す。
 * ほかの出来事の題・段では、これまでどおり計算していない語として外す。AI の物語でも、噴火の出来事を根拠に引いた文だけ許す（ai/common.ts）
 */
export const ERUPTION_TERMS = /噴火/;
/** 出来事が指す噴火の記録。年・場所・規模の計算値が記録と合わなければ null */
export function eruptionOf(h: Pick<History, 'eruptions' | 'map'>, e: HistEvent): Eruption | null {
  const r = e.kind === 'eruption' && e.eruption !== undefined ? h.eruptions?.[e.eruption] : undefined;
  return r && r.year === e.year && r.province === e.province && h.map.cellProvince[r.cell] === r.province && e.facts?.find((f) => f.label === '噴火の規模')?.value === r.size ? r : null;
}
/**
 * 疫病の語（次の作業 53 周目、版 35）: 疫病は計算するようになったので、噴火と同じく、疫病の記録（History.epidemics）に結べる出来事の題・段でだけ許す。
 * 病名・症状は計算していないので、UNMODELED_TERMS の語のまま外す
 */
export const EPIDEMIC_TERMS = /疫病/;
/** 出来事が指す疫病の記録。始まりの州・終わったターン・減った人数の計算値が記録と合わなければ null */
export function epidemicOf(h: Pick<History, 'epidemics'>, e: HistEvent): Epidemic | null {
  const r = e.kind === 'epidemic' && e.epidemic !== undefined ? h.epidemics?.[e.epidemic] : undefined;
  return r && r.province === e.province && r.end !== null && r.end > e.year && r.end <= e.year + HISTORY_STEP && e.facts?.find((f) => f.label === '疫病で減った人口')?.value === r.hits.reduce((a, x) => a + x.lost, 0) ? r : null;
}
/** 題・段の文の、計算していない出来事・技術の語（なければ null） */
export const unmodeledWord = (h: Pick<History, 'eruptions' | 'epidemics' | 'map'>, e: HistEvent, text: string): string | null =>
  text.match(UNMODELED_RECORD_TERMS)?.[0] ?? (eruptionOf(h, e) ? null : text.match(ERUPTION_TERMS)?.[0]) ?? (epidemicOf(h, e) ? null : text.match(EPIDEMIC_TERMS)?.[0]) ?? null;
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
  '計算値の段は主張単位で照合したものだけ: 文が、年代記の生成コードの定型文（出来事の種類ごとの一覧 claimTemplates.ts）に、構造化記録の差し込み口（国・生成時の州 ID・計算値から再現できる数量・生成時に ID と根拠の計算値に結んだ差し込み値 = 宗教・民族・資源・教義・政体・成立理由・動機・地形）だけを変えて一致し（定型文にない語・言い換えが 1 字でもあれば外す）、' +
  '定型文ごとの意味の対応（claimTemplateSupport.ts。人が読んで、文の主張がすべて計算値・構造化記録に対応するとした定型文だけ。一般論・規則の帰結・反実仮想の帰属を含む定型文はモデル・解釈の欄、判定のない定型文は照合できない段）を満たし、' +
  '差し込み値を ID で、根拠の計算値の一覧・対象・時点・文中の主体・出来事の構造化記録（動機・宗教・民族・政体）・年ごとの記録と照合し（名前の一致では通さない）、' +
  'かつ依存する計算値の実在・対象・時点、文中の数量、国名（世界のすべての国名で探す）、州（生成時の州 ID と依存の州の対象）、条件の比較の向き、役割の向き（受け身・言い換えを含む。国は ID で照合し、同じ名前の国があれば照合できない側に倒す）、分岐の結果（前後の記録）を照合し、' +
  '分岐の結果を照合できなかった段（同じターンの移転の連鎖が記録で確かめられないなど）を外し、計算していない種類の出来事（疫病・災害・暗殺など）の語と因果の接続（〜ため・〜ので・〜により など）を含まないもの。' +
  '定型文の一覧は指定の歴史（CLAIM_TEMPLATE_SOURCE）から集めたもので、そこに現れなかった生成側の文は照合できない段に分かれる。意味の対応の判定は人の読みによるもので、文の意味を独立に証明したものではなく、段の間の因果も保証しない。' +
  '段の間の因果のつながり（段の頭の「→」）は照合しないので、照合した段は個別の記録として並べる。照合できない段は 0 件に含めず、理由つきで別に示す。';

/**
 * 閾値との比較の主張（ループ 12 の P1-1）: 段の閾値の数量（role = threshold）ごとに、その計算値が条件を満たさなかった（met = false）ものでなく、
 * 値と閾値の大小が比較の式（test の先頭の ≥ > ≤ < =）と合うか。比較の式がない・読めないものは照合できない
 */
export function thresholdClaims(c: Pick<Claim, 'quantities'>, byId: Map<string, Fact>): { checked: number; problems: string[]; unreadable: number } {
  const out = { checked: 0, problems: [] as string[], unreadable: 0 };
  for (const x of (c.quantities ?? []).filter((y) => y.role === 'threshold')) {
    const f = byId.get(x.factId);
    const m = (f?.test ?? '').match(/^\s*(≥|>|≤|<|=)\s*(-?\d+(?:\.\d+)?)?/);
    if (!f || !m || f.threshold === undefined && m[2] === undefined || !Number.isFinite(f.value) && f.infinite === undefined) { out.unreadable++; continue; }
    const th = f.threshold ?? Number(m[2]);
    const v = f.infinite ? f.infinite * Infinity : f.value;
    const ok = m[1] === '≥' ? v >= th : m[1] === '>' ? v > th : m[1] === '≤' ? v <= th : m[1] === '<' ? v < th : v === th;
    out.checked++;
    if (f.met === false) out.problems.push(`閾値 ${x.display} の計算値 ${f.label} は条件を満たしていない（met = false）のに、文は基準を満たしたと書く`);
    else if (!ok) out.problems.push(`閾値 ${x.display} の計算値 ${f.label} の値 ${v} が、比較の式（${f.test}）を満たさない`);
  }
  return out;
}

/** 定型文の主張の検査が段で働いたかを判定するのに使う、段の照合の結果（verifyEventRecord が作る） */
export interface StepCheckState {
  quantities: number;
  threshold: { checked: number; problems: string[]; unreadable: number };
  slots: number;
  slotsGrounded: boolean;
  polityNamed: number;
  polityOk: boolean;
  region: boolean;
  role: boolean;
  branch: boolean;
  decision: boolean;
}
/**
 * 定型文の主張ごとの検査（claimTemplateSupport.ts の claims）が、この段で実際に働いたか（ループ 12 の P1-1）。
 * 働かなかった主張を返す（verifyEventRecord はその段を歴史の枠に入れない）
 */
export function templateClaimChecks(claims: readonly TemplateClaim[], c: Pick<Claim, 'deps'>, byId: Map<string, Fact>, st: StepCheckState, namedIds: ReadonlySet<number>, nameOf: (p: number) => string): { claim: TemplateClaim; why: string }[] {
  const deps = (c.deps ?? []).map((d) => byId.get(d)).filter((f): f is Fact => !!f);
  const failed: { claim: TemplateClaim; why: string }[] = [];
  const namedNames = new Set([...namedIds].map(nameOf));
  for (const cl of claims) {
    const spec: CheckSpec = cl.check;
    let ok = false, why = '';
    if (spec.startsWith('met:')) {
      const pats = spec.slice(4).split('|');
      ok = deps.some((f) => pats.some((pt) => f.label.includes(pt)) && f.met === true);
      why = `ラベルに「${pats.join('」か「')}」を含み条件を満たした計算値が段の依存にない`;
    } else if (spec.startsWith('value:')) {
      const [pt, v] = spec.slice(6).split('=');
      ok = deps.some((f) => f.label.includes(pt) && f.value === Number(v));
      why = `ラベルに「${pt}」を含み値が ${v} の計算値が段の依存にない`;
    } else if (spec.startsWith('members:')) {
      const pt = spec.slice(8);
      const f = deps.find((y) => y.label.includes(pt));
      const ms = (f?.members ?? []).filter((m) => m.startsWith('polity:')).map((m) => Number(m.slice(7)));
      ok = !!f && ms.length > 0 && ms.every((p) => namedIds.has(p) || namedNames.has(nameOf(p)));
      why = `「${pt}」の計算値の一覧の国が、文にすべて書かれていない`;
    } else {
      switch (spec as string) {
        case 'quantity': ok = st.quantities > 0; why = '数量の根拠がない'; break;
        case 'threshold': ok = st.threshold.checked > 0 && !st.threshold.unreadable && !st.threshold.problems.length; why = st.threshold.problems.join(' / ') || '閾値の数量の比較の式を読めない・閾値の数量がない'; break;
        case 'slot': ok = st.slots > 0 && st.slotsGrounded; why = '差し込み値がないか、同定の計算値とは別の計算の入力・結果と照合できなかった'; break;
        case 'polity': ok = st.polityNamed > 0 && st.polityOk; why = '文の国名が、段の依存する計算値の対象にない'; break;
        case 'region': ok = st.region; why = '州の呼び名を州 ID で依存の州の対象と照合できなかった'; break;
        case 'role': ok = st.role; why = '役割の向きを照合できなかった'; break;
        case 'branch': ok = st.branch; why = '分岐の結果をすべて照合できなかった'; break;
        case 'decision': ok = st.decision; why = '出来事に選択の記録（decision）がない'; break;
        case 'definition': ok = true; break;
        default: why = `知らない検査 ${spec}`;
      }
    }
    if (!ok) failed.push({ claim: cl, why });
  }
  return failed;
}
const checkLabel = (spec: CheckSpec) => CHECK_NAME[(spec.includes(':') ? spec.slice(0, spec.indexOf(':')) : spec) as keyof typeof CHECK_NAME] ?? spec;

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
  /** 分岐の結果のうち照合できなかったものの件数（ループ 11 の P1-2。理由は unverified の各段に入る） */
  unverifiableBranches?: number;
  /**
   * 起点の主張（次の作業 20 周目。originClaims.ts eventOriginClaims）: 出来事が指す宗教・農耕の起点の記録から組み立てた主張と照合の結果。
   * 連鎖の段とは別の主張（連鎖は変えない）。verified = 記録と照合した（計算済みの歴史に載せる）、legacy = 記録がない歴史（従来の扱い。起点を主張しない）
   */
  origins?: { id: string; text: string; grade: 'recorded' | 'legacy'; verified: boolean; reason: string | null; conflict?: string }[];
  /**
   * 首都の改宗の連鎖の最初の段の照合（次の作業 21 周目。auditCapitalConvertChain）。段そのものは解釈の欄（interpretive）のまま入り、
   * ここに記録どおりか（verified）・格付け・理由を持つ。verified の段だけ表示側で「起点の記録どおり」と書ける
   */
  chainOrigin?: { step: string; grade: CapitalConvertChainAudit['grade']; verified: boolean; label: string; reason: string | null };
}

/**
 * 年代記の出来事を、計算済みの歴史として表示する前に照合する（ループ 8 の P1-2）。生成時の型（nature = computed）をそのまま信じず、段ごとに:
 *  - 依存（deps）があり、すべてこの出来事の計算値で、対象と時点を持ち、時点（観測年）が出来事の年以前・記録年が出来事の年
 *  - 数量・国名の監査（auditEvent）と、条件の段ごとの対応（conditionAudit）の問題がない
 *  - 因果・解釈の語（INTERPRETIVE_TERMS）を含まない（含めばモデル・解釈の欄へ）
 *  - ループ 10 の P1-1: 文が、生成の定型文（claimTemplates.ts）に構造化記録の差し込み口だけを変えて一致する（templateMatch。主張単位の照合）。
 *    州 ID が結ばれていても依存に州の対象がない段（noProvince）・同じ名前の国で役割を照合できない段も外す（P1-2）
 * 題は、書かれた国名がすべて出来事の国か計算値の対象で、計算していない種類の出来事の語を含まないこと。
 * 型のない古い保存の段は、すべて照合できない段とする
 */
export function verifyEventRecord(h: History, index: number, nameOf: (polity: number) => string = (p) => h.polities[p]?.name ?? ''): VerifiedEventRecord {
  const e = h.events[index];
  const out: VerifiedEventRecord = { index, year: e.year, title: e.title, titleProblem: null, computed: [], unverified: [], interpretive: [] };
  // 次の作業 20 周目: 起点の主張（連鎖とは別。記録と照合したものだけ verified）
  const origins = eventOriginClaims(h, index).map((c) => { const v = originEvidence(h, c); const cf = v.verified ? chainConflict(h, index, c) : null; return { id: c.id, text: c.text, grade: c.grade, verified: v.verified, reason: v.reason, ...(cf ? { conflict: cf } : {}) }; });
  if (origins.length) out.origins = origins;
  // 次の作業 21 周目: 首都の改宗の連鎖の最初の段（記録で書き分けた文）の照合
  const cc = auditCapitalConvertChain(h, index);
  if (cc) out.chainOrigin = { step: cc.step, grade: cc.grade, verified: cc.verified, label: capitalConvertChainGradeLabel(cc), reason: cc.verified ? null : cc.problems.join(' / ') };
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
  const un = unmodeledWord(h, e, e.title);
  // 題の出来事（何が・誰が・誰に）は、出来事の種類と構造化記録から作り直した題と一致したときだけ歴史の枠に出す（ループ 9 の P1-2）
  const expected = expectedTitle(h, e, nameOf);
  if (stray.length) out.titleProblem = `題の国（${stray.map(nameOf).join('・')}）が出来事の国・計算値の対象にない`;
  else if (un) out.titleProblem = `題に計算していない種類の出来事・技術の語「${un}」がある`;
  else if (expected === null) out.titleProblem = '題を出来事の種類と構造化記録（国・役割・勝敗・分立・宗教と民族の ID・州）から作り直せない';
  else if (expected !== e.title) out.titleProblem = `題が、出来事の種類と構造化記録から作り直した題（${expected}）と違う`;
  const typed = !!e.claims && e.claims.length === e.chain.length;
  if (!typed) {
    for (const text of e.chain) out.unverified.push({ text, reason: '型のない出来事（古い保存）: 段の型と依存がないので照合できない' });
    return out;
  }
  const qIssues = auditEvent(h, index, nameOf);
  // 条件の監査はこの出来事だけを対象にするが、前後の記録・同じターンの別の出来事との照合には歴史全体を使う（ループ 10）
  const cIssues = conditionAudit(h, nameOf, [index]).issues;
  // ループ 11 の P1-2: 分岐の結果のうち照合できなかったもの。結果の計算値に依存する段は歴史の枠から外す。
  // 段に結ばれていない結果（step = -1）は、出来事の結果を主張する段（乱数の判定・結果の計算値に依存する段）をすべて外す
  const br = branchIssues(e, byId, nameOf, h);
  const unvSteps = new Map<number, string[]>();
  for (const x of br?.unverifiableSteps ?? []) unvSteps.set(x.step, [...(unvSteps.get(x.step) ?? []), x.reason]);
  const outcomeSteps = new Set(e.claims!.flatMap((c, k) => ((c.deps ?? []).some((d) => { const f = byId.get(d); return !!f && (/乱数|移転|服属した国|分立した|独立した/.test(f.label)); }) ? [k] : [])));
  out.unverifiableBranches = br?.unverifiableSteps?.length ?? 0;
  e.claims!.forEach((c, k) => {
    if (c.nature !== 'computed') { out.interpretive.push({ text: c.text, nature: c.nature }); return; }
    const reasons: string[] = [];
    for (const r of unvSteps.get(k) ?? []) reasons.push(`分岐の結果を照合できない: ${r}`);
    if (outcomeSteps.has(k)) for (const r of unvSteps.get(-1) ?? []) reasons.push(`分岐の結果を照合できない（段に結ばれていない結果）: ${r}`);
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
    // ループ 11 の P1-2: 段に結ばれていない計算値（例: 独立した州の一覧）の分岐の結果の問題は、出来事の結果を主張する段をすべて外す
    if (outcomeSteps.has(k)) for (const x of cIssues) if (x.step < 0) reasons.push(`分岐の結果の問題（段に結ばれていない計算値 ${x.label}）: ${x.problem}`);
    // ループ 9 の P1-2: 条件の計算値に依存しない段にも、州 ID・役割の向き・計算していない出来事の語・因果の接続を検査する
    const rc = regionCheck(c, stepRefs, labelOf);
    reasons.push(...rc.problems);
    if (rc.unbound) reasons.push(`州の呼び名 ${rc.unbound} 件を生成時の州 ID に結べない（呼び名どうしの一致では照合しない）`);
    // ループ 10 の P1-2: 州 ID が結ばれていても、段の依存する計算値に州の対象がなければ照合できない（条件監査の noProvince と同じ扱い）
    if (rc.noProvince) reasons.push('州の呼び名を州 ID に結んだが、段の依存する計算値に州の対象（province:）がなく、州を照合できない');
    const rd = roleDirection(e, c.text, nameOf, mask);
    reasons.push(...rd.problems);
    if (rd.unstructured) reasons.push('役割の向きの語を書いたが、出来事にその役割の構造化記録がない');
    if (rd.ambiguous) reasons.push('役割の向きの語を書いたが、関係する国に同じ名前の別の国があり、文の国名から ID を一意に決められない');
    // ループ 10 の P1-1: 主張単位の照合。文が、生成側の定型文に構造化記録の差し込み口（国・州 ID・数量・宗教・民族・語彙の一覧）だけを変えて一致するか
    const tm = templateMatch(h, e, c, nameOf);
    if (!tm.known) reasons.push(`文が、年代記の生成する定型文（${e.kind} の ${claimTemplatesOf(e.kind).size} 種）のどれとも一致しない（骨組み「${tm.skeleton.slice(0, 60)}${tm.skeleton.length > 60 ? '…' : ''}」。定型文と構造化記録の差し込み口以外の語・言い換えを含む文は主張単位で照合できない）`);
    // ループ 11 の P1-1: 定型文の意味の対応（claimTemplateSupport.ts）。判定のない定型文は入れない（deny-by-default）
    else if (!tm.support) reasons.push('定型文の意味の対応（文のどの主張をどの計算値が支えるか）が未判定');
    else if (tm.support.verdict === 'unchecked') reasons.push(`定型文の関係を照合する検査がない: ${tm.support.note}`);
    // 差し込み値（宗教・民族・資源・教義・政体・成立理由・動機・地形）を ID・根拠の計算値・主体・時点・構造化記録と照合する
    // ループ 12 の P1-1: 同定の計算値とは別の、計算の入力・結果（地図・年ごとの記録・一覧・計算に使った条件）とも照合し、照合できなければ外す
    const sa = auditSlots(h, e, c, byId, nameOf);
    reasons.push(...sa.problems);
    for (const u of sa.unverifiable) reasons.push(`差し込み値を元の計算状態と照合できない: ${u}`);
    // ループ 12 の P1-1: 定型文の主張ごとの検査が、この段で実際に働いたか（働かなかった主張がある段は歴史の枠に入れない）
    if (tm.known && tm.support?.verdict === 'record') {
      if (!tm.support.claims?.length) reasons.push('定型文の主張ごとの検査が書かれていない（claimTemplateSupport.ts）');
      else {
        const namedAll = namedPolities(c.text, all, nameOf, mask);
        const polityOk = namedAll.every((p) => h.polities.some((q) => nameOf(q.id) === nameOf(p) && stepRefs.has(`polity:${q.id}`)));
        const st: StepCheckState = {
          quantities: (c.quantities ?? []).length,
          threshold: thresholdClaims(c, byId),
          slots: (c.slots ?? []).length,
          slotsGrounded: !sa.problems.length && !sa.unverifiable.length && sa.grounds.every((g) => g.by.length > 0),
          polityNamed: namedAll.length,
          polityOk,
          region: rc.checked && !rc.problems.length && !rc.unbound,
          role: rd.checked > 0 && !rd.problems.length,
          branch: !!br && br.checked && !unvSteps.has(k) && !unvSteps.has(-1),
          decision: !!e.decision,
        };
        for (const x of templateClaimChecks(tm.support.claims, c, byId, st, new Set(namedAll), nameOf)) reasons.push(`定型文の主張「${x.claim.claim}」を照合する検査（${checkLabel(x.claim.check)}）がこの段で働かなかった: ${x.why}`);
      }
    }
    const unm = unmodeledWord(h, e, c.text);
    if (unm) reasons.push(`計算していない種類の出来事・技術の語「${unm}」がある`);
    const causal = c.text.replace(/^→\s*/, '').match(CAUSAL_TERMS);
    if (causal) reasons.push(`因果の接続「${causal[0]}」を含む（因果は計算値で照合していない）`);
    if (INTERPRETIVE_TERMS.test(c.text)) { out.interpretive.push({ text: c.text, nature: 'inference' }); return; }
    // ループ 11 の P1-1: 計算値に結ばれない関係（一般論・規則の帰結・反実仮想の帰属）を含む定型文は、モデル・解釈の欄へ
    if (tm.known && tm.support?.verdict === 'model') { out.interpretive.push({ text: c.text, nature: 'model' }); return; }
    if (reasons.length) out.unverified.push({ text: c.text, reason: [...new Set(reasons)].join(' / ') });
    else out.computed.push(c.text);
  });
  return out;
}

// ------------------------------------------------------------------ 新しい記録そのものの検証（ループ 12 の P2-4）
/**
 * ループ 11 で足した記録（出来事ごとの移転 moves・記録しない移転 expansions・段の差し込み値 slots・同定の計算値）と、ループ 12 の ident の中身を、
 * 版比較で消して比べるのではなく、それ自体として検証する:
 *  - 移転の再生: 年ごとに、前のターンの記録の所有から、そのターンのすべての移転（moves と expansions）を順番（seq）に当て、
 *    各移転の from がその時点の所有と同じか、当て終えた所有がこの年の記録と州ごとに一致するか。順番の重複・同じ国への移転も数える
 *  - 同定の計算値: 名前の ID がちょうど 1 件（成立理由は 0 件以上）・対象と時点があり出来事の年以前か。どの差し込み値からも使われない計算値は参考の件数（unused）
 *  - 差し込み値: 元の計算状態への結び（groundSlot）の根拠の種類ごとの件数・照合できない件数・問題の件数
 *  - ident: 資源・地形の ID の名前が、計算値のラベルの名前と同じか
 */
export interface NewRecordAudit {
  moves: { turns: number; moves: number; fromMismatch: number; ownerMismatch: number; seqDuplicate: number; selfMoves: number; examples: string[] };
  /**
   * badShape = 形の問題（名前の ID が 1 件でない・対象や時点がない・出来事より後の時点）。
   * unused = どの差し込み値からも使われない同定の計算値（分岐の文がその段を書かなかったもの。表示する主張を支えないので問題ではなく参考の件数。
   * 例: 戦争目的の同定は勝って講和の段を書いたときだけ使う）
   */
  idFacts: { total: number; badShape: number; unused: number; examples: string[]; unusedExamples: string[] };
  slots: { total: number; grounds: Record<string, number>; ungrounded: number; unverifiable: number; problems: number; examples: string[] };
  ident: { total: number; labelMismatch: number; examples: string[] };
}
export function newRecordAudit(h: History): NewRecordAudit {
  const out: NewRecordAudit = {
    moves: { turns: 0, moves: 0, fromMismatch: 0, ownerMismatch: 0, seqDuplicate: 0, selfMoves: 0, examples: [] },
    idFacts: { total: 0, badShape: 0, unused: 0, examples: [], unusedExamples: [] },
    slots: { total: 0, grounds: {}, ungrounded: 0, unverifiable: 0, problems: 0, examples: [] },
    ident: { total: 0, labelMismatch: 0, examples: [] },
  };
  const ex = (xs: string[], s: string) => { if (xs.length < 10) xs.push(s); };
  // 移転の再生
  if (h.expansions) {
    const byYear = new Map<number, { p: number; from: number; to: number; seq: number }[]>();
    for (const e of h.events) for (const m of e.moves ?? []) (byYear.get(e.year) ?? byYear.set(e.year, []).get(e.year)!).push(m);
    for (const x of h.expansions) (byYear.get(x.year) ?? byYear.set(x.year, []).get(x.year)!).push(x);
    const seqs = new Set<number>();
    for (let k = 1; k < h.snapshots.length; k++) {
      const prev = h.snapshots[k - 1], cur = h.snapshots[k];
      const owner = Array.from(prev.owner);
      const ms = [...(byYear.get(cur.year) ?? [])].sort((a, b) => a.seq - b.seq);
      out.moves.turns++;
      for (const m of ms) {
        out.moves.moves++;
        if (seqs.has(m.seq)) out.moves.seqDuplicate++;
        seqs.add(m.seq);
        if (m.from === m.to) out.moves.selfMoves++;
        if (owner[m.p] !== m.from) { out.moves.fromMismatch++; ex(out.moves.examples, `${cur.year} 年 province:${m.p} の移転 polity:${m.from} → polity:${m.to}（順番 ${m.seq}）の前の所有が polity:${owner[m.p]}`); }
        owner[m.p] = m.to;
      }
      for (let i = 0; i < owner.length; i++) if (owner[i] !== cur.owner[i]) { out.moves.ownerMismatch++; ex(out.moves.examples, `${cur.year} 年 province:${i}: 移転を当てた所有 polity:${owner[i]} ≠ 記録 polity:${cur.owner[i]}`); }
    }
  }
  h.events.forEach((e) => {
    const facts = [...(e.facts ?? []), ...(e.evidence ?? []).flatMap((m) => m.facts)];
    const byId = new Map(facts.filter((f) => f.id).map((f) => [f.id!, f]));
    const usedBySlot = new Set((e.claims ?? []).flatMap((c) => (c.slots ?? []).map((x) => x.factId)));
    for (const f of facts) {
      if (f.ident) {
        out.ident.total++;
        const [k, v] = [f.ident.slice(0, f.ident.indexOf(':')), f.ident.slice(f.ident.indexOf(':') + 1)];
        const nm = k === 'resource' ? (RESOURCE_INFO as Record<string, { name: string } | undefined>)[v]?.name : k === 'border' ? BORDER_NAME[v] : undefined;
        if (!nm || !f.label.includes(nm)) { out.ident.labelMismatch++; ex(out.ident.examples, `${e.year} ${e.title}: ${f.label} の ident ${f.ident}`); }
      }
      if (!(f.meaning ?? '').startsWith('同定: ')) continue;
      out.idFacts.total++;
      const isBasis = f.meaning === '同定: 政体の成立理由';
      const bad = (!isBasis && (f.members ?? []).length !== 1) || !f.target || f.year === undefined || f.year > e.year;
      if (bad) { out.idFacts.badShape++; ex(out.idFacts.examples, `${e.year} ${e.title}: ${f.label}（members ${(f.members ?? []).length}・対象 ${f.target}・時点 ${f.year}）`); }
      // 同定の計算値は分岐ごとに作り、文がその分岐の段を書いたときだけ差し込み値から使う。使われないものは表示の主張を支えないので参考の件数にする（成立理由が 0 件の政体を除く）
      if (f.id && !usedBySlot.has(f.id) && !(isBasis && !(f.members ?? []).length)) { out.idFacts.unused++; ex(out.idFacts.unusedExamples, `${e.year} ${e.title}: どの差し込み値からも使われない ${f.label}`); }
    }
    for (const c of e.claims ?? []) {
      for (const x of c.slots ?? []) {
        out.slots.total++;
        const f = byId.get(x.factId);
        if (!f) { out.slots.problems++; continue; }
        const g = groundSlot(h, e, c, x, f, byId);
        for (const b of g.grounds) out.slots.grounds[b] = (out.slots.grounds[b] ?? 0) + 1;
        if (g.problems.length) { out.slots.problems++; ex(out.slots.examples, `${e.year} ${e.title}: ${g.problems[0]}`); }
        else if (g.unverifiable.length) { out.slots.unverifiable++; ex(out.slots.examples, `${e.year} ${e.title}: 照合できない ${g.unverifiable[0]}`); }
        else if (!g.grounds.length) { out.slots.ungrounded++; ex(out.slots.examples, `${e.year} ${e.title}: 元の計算状態に結べない ${x.ref}`); }
      }
    }
  });
  return out;
}

// ------------------------------------------------------------------ 宗教・農耕の起点の主張の照合（次の作業 20 周目）
/**
 * 起点の主張（originClaims.ts）を、起点の記録（History.faithOrigins / farmingOrigins）と歴史の記録から作り直して照合する。
 * 主張の値（性質・文を含む）は信じず、次をすべて確かめたものだけを計算値（computed）の根拠にする:
 *  - 記録の番号: 主張の範囲（その州のその時点 / 出来事が指す記録）から記録の一覧で決め直した番号と一致する（記録にない起点・別の記録を指す主張は落ちる）
 *  - 値: 経路の種類・年・起点の州・宗教（書き換えの前後）・国・民族・航路が、その番号の記録と一致する。起点なしの種類（成立・改革派・国教化・起源）は起点の州が −1
 *  - 辿った記録の列: 記録から辿り直した列・終わり方と一致する
 *  - 文: 記録の値から作り直した文と一致する（起点の州・経路・年を言い換えた文、起点なしなのに伝わった元を書いた文は落ちる）
 *  - 記録と歴史の状態: 宗教はその時点のスナップショットの州の宗教 = 記録の宗教、成立・改革派は宗教の成立の州・年・親、
 *    農耕は agricultureYear = 記録の年、起源は農耕の起源の出来事、植民は航路の植民の記録と一致する
 * 記録がない歴史の主張（従来の扱い）は、性質が解釈で起点を主張しないことだけを確かめ、計算値にはしない。記録がある歴史で従来の扱いの主張は落とす
 */
export const ORIGIN_AUDIT_SCOPE_NOTE =
  '起点の主張の照合: 主張の州・時点から起点の記録を決め直し、記録の番号・経路の種類・年・起点の州・宗教・国・民族・航路・辿った記録の列・文が記録から作り直したものと一致し、記録が歴史の状態（スナップショットの宗教・農耕の始まった年・宗教の成立・農耕の起源の出来事・航路の植民）と合うものだけを計算値にする。照合するのは記録との対応までで、伝播の確率・理由は照合しない。';
export interface OriginAudit { ok: boolean; problems: string[] }
export function auditOriginClaim(h: History, c: OriginClaim): OriginAudit {
  const problems: string[] = [];
  const recs: readonly (FaithOriginRecord | FarmingOriginRecord)[] | undefined = c.topic === 'faith' ? h.faithOrigins : h.farmingOrigins;
  if (c.asOf % HISTORY_STEP !== 0) problems.push(`時点 ${c.asOf} が ${HISTORY_STEP} 年の区切りでない`);
  if (c.province < 0 || c.province >= h.map.provinces.length) problems.push(`州 #${c.province} がない`);
  if (c.scope === 'event') {
    const e = c.event !== undefined ? h.events[c.event] : undefined;
    if (!e) problems.push('出来事の番号がない');
    else if (e.province !== c.province) problems.push(`出来事の州 #${e.province} と主張の州 #${c.province} が違う`);
    else if (asOfOfYear(e.year) !== c.asOf) problems.push(`出来事の年 ${e.year} と主張の時点 ${c.asOf} が違う`);
  }
  if (problems.length) return { ok: false, problems };
  if (c.grade === 'legacy') {
    if (recs) problems.push('起点の記録がある歴史で、従来の扱い（起点を主張しない）の主張になっている');
    if (c.nature === 'computed') problems.push('従来の扱いの主張が計算値の性質を持つ');
    if (c.record !== -1 || c.from !== -1 || c.via !== 'none' || c.year !== null) problems.push('従来の扱いの主張が記録の番号・起点の州・経路・年を持つ');
    const t = originText(h, { ...c, record: -1, via: 'none', year: null, from: -1, trace: [], traceEnd: 'none' });
    if (t !== c.text) problems.push('文が従来の扱いの文と違う');
    return { ok: false, problems };
  }
  if (!recs) return { ok: false, problems: ['起点の記録がない歴史で、記録どおりの主張になっている'] };
  // 記録の番号を決め直す
  const expected = c.scope === 'event'
    ? (c.topic === 'faith' ? eventFaithRecord(h, c.event!) : eventFarmingRecord(h, c.event!))
    : (c.topic === 'faith' ? faithRecordAt(h.faithOrigins!, c.province, c.asOf) : farmingRecordAt(h.farmingOrigins!, c.province, c.asOf));
  if (expected < 0) {
    if (c.scope === 'event') return { ok: false, problems: ['出来事が指す起点の記録が見つからない'] };
    if (c.via !== 'none' || c.record !== -1 || c.from !== -1) problems.push(`その時点までにこの州の起点の記録はないのに、記録 ${c.record}・経路 ${c.via}・起点の州 #${c.from} を主張している`);
    if (c.topic === 'faith' && snapshotAt(h, c.asOf).religion[c.province] !== -1) problems.push('記録はないのに、スナップショットの州の宗教が祖霊・精霊信仰でない');
    if (c.topic === 'farming' && !(Number.isNaN(h.agricultureYear[c.province]) || h.agricultureYear[c.province] > c.asOf)) problems.push('記録はないのに、その時点までに農耕が始まっている');
    const t = originText(h, { ...c, record: -1, via: 'none', year: null, from: -1, trace: [], traceEnd: 'none' });
    if (t !== c.text) problems.push('文が記録から作り直した文と違う');
    return { ok: !problems.length, problems };
  }
  if (c.record !== expected) problems.push(`記録の番号 ${c.record} が、主張の州・時点から決め直した記録 ${expected} と違う`);
  const re = c.topic === 'faith'
    ? faithClaimOf(h, expected, c.province, c.asOf, c.scope, c.event)
    : farmingClaimOf(h, expected, c.province, c.asOf, c.scope, c.event);
  const fields = ['via', 'year', 'from', 'religion', 'fromReligion', 'polity', 'culture', 'route', 'traceEnd', 'id'] as const;
  for (const k of fields) if (c[k] !== re[k]) problems.push(`${k} が記録と違う（主張 ${String(c[k])}・記録 ${String(re[k])}）`);
  if (c.trace.length !== re.trace.length || c.trace.some((x, k) => x !== re.trace[k])) problems.push('辿った記録の列が記録から辿り直した列と違う');
  if (ROOT_VIA.has(c.via) !== (c.from === -1)) problems.push(`経路 ${c.via} と起点の州 #${c.from} が合わない（起点なしの種類は −1、起点ありの種類は州）`);
  if (c.text !== re.text) problems.push('文が記録から作り直した文と違う（起点の州・経路・年・宗教・国・民族・辿った段の言い換えは照合できない）');
  // 記録と歴史の状態
  const r = recs[expected];
  if (c.topic === 'faith') {
    const fr = r as FaithOriginRecord;
    if (c.scope === 'state' && snapshotAt(h, c.asOf).religion[c.province] !== fr.religion) problems.push('記録の宗教が、その時点のスナップショットの州の宗教と違う');
    if (fr.kind === 'founded' || fr.kind === 'reform') {
      const rel = h.religions[fr.religion];
      if (!rel || rel.origin !== fr.province || rel.founded !== fr.year) problems.push('成立の記録が宗教の成立の州・年と違う');
      else if ((fr.kind === 'reform') !== ((rel.parent ?? -1) >= 0)) problems.push('改革派かどうかが宗教の親の有無と違う');
    }
  } else {
    const fa = r as FarmingOriginRecord;
    if (h.agricultureYear[fa.province] !== fa.year) problems.push('記録の年が農耕の始まった年と違う');
    if (fa.kind === 'cradle' && !h.events.some((e) => e.kind === 'agriculture' && e.province === fa.province && e.year === fa.year)) problems.push('起源の記録に農耕の起源の出来事がない');
    if (fa.kind === 'colony') {
      const route = fa.route !== undefined ? h.oceanRoutes?.[fa.route] : undefined;
      if (!route || route.from !== fa.from || !route.colonies.some((x) => x.year === fa.year && x.province === fa.province)) problems.push('植民の記録が航路の植民の記録と違う');
    }
  }
  return { ok: !problems.length, problems };
}
const asOfOfYear = (y: number) => Math.floor(y / HISTORY_STEP) * HISTORY_STEP;
/** 起点の主張を根拠にするときの性質: 照合を通ったものだけ計算値、ほかは解釈（照合できない理由つき） */
export function originEvidence(h: History, c: OriginClaim): { nature: ClaimNature; verified: boolean; reason: string | null } {
  const a = auditOriginClaim(h, c);
  return a.ok ? { nature: 'computed', verified: true, reason: null } : { nature: 'inference', verified: false, reason: c.grade === 'legacy' ? '起点の記録がない歴史（従来の扱い）' : a.problems.join(' / ') };
}

// ------------------------------------------------------------------ 首都の改宗の連鎖の最初の段の照合（次の作業 21 周目）
/**
 * 首都の改宗（convert・capitalConverts）の連鎖の最初の段（capitalConvertChain.ts capitalConvertLead で書き分けた文）を、起点の記録から作り直して照合する。
 * 段の値・性質は信じず、次をすべて確かめたものだけを「起点の記録どおり」（verified）にする:
 *  - 歴史に起点の記録がある（ない写しは legacy: 照合できない。推測として扱い、記録どおりと混同させない）
 *  - 出来事が指す記録（originClaims.eventFaithRecord と同じ規則で決め直す）が見つかる
 *  - その記録の起点の主張（eventOriginClaims）が auditOriginClaim を通る（記録と歴史の状態の照合: 成立・改革派は宗教の成立の州・年・親）
 *  - 段の文が、その記録の経路の種類・年・起点の州・宗教・教義から作り直した文と完全に一致する（言い換え・別の州・別の経路・記録にない伝播元は落ちる）
 *  - 型つきの主張（claims）があれば、同じ段の文が連鎖の文と同じで、性質は解釈のまま（計算値の型を名乗る段は落ちる）
 * 照合の対象は記録との対応までで、伝播の確率・理由は照合しない。既存の段の検査（verifyEventRecord の段の型・定型文の照合）は変えていない。
 * 記録がある歴史で従来の推測の文（「交易路・隣の州から首都に広まる」）のままの段は mismatch（20 周目の食い違いの注記 chainConflict はこの場合に残る）。
 */
export interface CapitalConvertChainAudit {
  /** recorded = 記録どおりと照合した / mismatch = 記録がある歴史で文が記録と合わない / norecord = 記録はある歴史だが出来事が指す記録が見つからない / legacy = 記録がない写し */
  grade: 'recorded' | 'mismatch' | 'norecord' | 'legacy';
  verified: boolean;
  /** 照合した段（連鎖の最初の段） */
  step: string;
  /** 記録から作り直した文（記録がない写しは null） */
  expected: string | null;
  /** 記録の番号（なければ −1） */
  record: number;
  problems: string[];
}
export const CAPITAL_CONVERT_CHAIN_SCOPE_NOTE =
  '首都の改宗の連鎖の最初の段の照合: 出来事が指す起点の記録を決め直し、記録が歴史の状態と合い、段の文が記録の経路・年・起点の州・宗教から作り直した文と一致するものだけを「起点の記録どおり」とする。記録がない写しは照合できない（推測として扱う）。照合するのは記録との対応までで、伝播の確率・理由は照合しない。';
/** 記録 k（−1 = 見つからない）と宗教から、首都の改宗の連鎖の最初の段を作り直す（生成と同じ capitalConvertLead） */
export function capitalConvertExpectedLead(h: History, k: number, rel: number): string {
  const r = h.religions[rel];
  const rec = k >= 0 ? h.faithOrigins?.[k] ?? null : null;
  return capitalConvertLead(
    r?.name ?? `宗教 #${rel}`, r ? RELIGION_KIND[r.kind] : '?', rec, rec ? k : -1,
    (p) => (p >= 0 && p < h.map.provinces.length ? regionLabelOf(h, p) : `州 #${p}`), (id) => h.polities[id]?.name ?? `国 #${id}`, rec?.polity,
  );
}
export function auditCapitalConvertChain(h: History, index: number): CapitalConvertChainAudit | null {
  const e = h.events[index];
  if (!e || e.kind !== 'convert' || e.about?.variant !== 'capitalConverts') return null;
  const step = e.chain[0] ?? '';
  const rel = e.about?.religion ?? -1;
  const problems: string[] = [];
  const typedStep = e.claims?.[0];
  if (typedStep && typedStep.text !== step) problems.push('型つきの主張の最初の段の文が連鎖の文と違う');
  if (typedStep && typedStep.nature === 'computed') problems.push('最初の段が計算値の型を名乗る（この段は解釈の段で、記録どおりかは照合で決める）');
  if (!h.faithOrigins) {
    problems.push(step.includes(CAPITAL_CONVERTS_LEGACY_GUESS)
      ? '起点の記録がない写し: 従来の推測の文（起点を見ずに書いた文）で、伝わった元は記録で確かめられない'
      : '起点の記録がない写し: 文は起点の記録を参照するが、この写しには記録がないので照合できない');
    return { grade: 'legacy', verified: false, step, expected: null, record: -1, problems };
  }
  const k = eventFaithRecord(h, index);
  const expected = capitalConvertExpectedLead(h, k, rel);
  if (k < 0) {
    problems.push('出来事が指す起点の記録が見つからない');
    if (step !== expected) problems.push('文が「起点の記録が見つからない」の文と違う（記録にない伝播元を書いている）');
    return { grade: 'norecord', verified: false, step, expected, record: -1, problems };
  }
  const oc = eventOriginClaims(h, index).find((c) => c.record === k);
  const oa = oc ? auditOriginClaim(h, oc) : { ok: false, problems: ['出来事の起点の主張を作れない'] };
  if (!oa.ok) problems.push(...oa.problems.map((x) => `起点の記録の照合: ${x}`));
  if (step !== expected) {
    problems.push(step.includes(CAPITAL_CONVERTS_LEGACY_GUESS)
      ? `従来の推測の文（起点を見ずに書いた文）で、記録から作り直した文（${expected}）と違う`
      : `文が記録から作り直した文（${expected}）と違う（起点の州・経路・年・宗教の言い換えや記録にない伝播元は照合できない）`);
  }
  const ok = !problems.length;
  return { grade: ok ? 'recorded' : 'mismatch', verified: ok, step, expected, record: k, problems };
}
/** 格付けの表示名（画面・AI 文脈で共通） */
export function capitalConvertChainGradeLabel(a: CapitalConvertChainAudit): string {
  if (a.verified) return `起点の記録どおり・fo:${a.record}`;
  if (a.grade === 'legacy') return '起点の記録がない写し・照合できない（推測として扱う）';
  if (a.grade === 'norecord') return '起点の記録が見つからない（伝わった元を主張しない）';
  return '起点の記録と照合できない';
}
