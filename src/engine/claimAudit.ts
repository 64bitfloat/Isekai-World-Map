// 計算値の文章の監査: 年代記の各段の数値・主体・対象・時点が、その段の依存する計算値（deps）から再現できるか
// （Codex ループ 3 の P0-2）。テストと監査表の出力で共通に使う
import { eventClaims, type Claim } from './claims';
import type { Fact, History } from './history';

/** 州の名前の一部（緯度）。州の名前は対象（province:）の表示名で、計算値ではない */
const REGION_LAT = /（\d+°[NS]）/g;

/** 文中の数値（州の名前の緯度を除く） */
export function numbersIn(text: string): string[] {
  return text.replace(REGION_LAT, '').match(/\d+(?:\.\d+)?/g) ?? [];
}

/** 計算値の値を、年代記で使う表示の仕方（整数・小数 1〜3 桁・%・一覧の件数）で並べる */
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
  const ps = [...new Set(polities)].sort((x, y) => nameOf(y).length - nameOf(x).length);
  // 国以外の名前（宗教・民族）に国名が含まれる場合（「スロ」と「スロ教」）は、先にその名前を伏せる
  const pn = new Set(ps.map(nameOf));
  let rest = text;
  for (const m of [...mask].filter((x) => x && !pn.has(x)).sort((x, y) => y.length - x.length)) rest = rest.split(m).join('\u0001');
  const out: number[] = [];
  for (const p of ps) {
    const nm = nameOf(p);
    if (!nm || !rest.includes(nm)) continue;
    out.push(p);
    rest = rest.split(nm).join('\u0000');
  }
  return out;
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

/** 段の依存する計算値に、文中の数値がすべて表示の仕方で現れるか（固定の係数は文に入れない） */
export function auditClaimNumbers(c: Claim, byId: Map<string, Fact>): string[] {
  const deps = (c.deps ?? []).map((d) => byId.get(d)).filter((f): f is Fact => !!f);
  const forms = new Set<string>();
  for (const f of deps) {
    for (const s of displayForms(f)) forms.add(s);
    // 比較の条件（閾値）は計算値の一部（例: 「聖地度 0.68（> 0.5）」の 0.5）
    for (const s of f.test?.match(/\d+(?:\.\d+)?/g) ?? []) forms.add(s);
  }
  return numbersIn(c.text).filter((n) => !forms.has(n));
}

/**
 * 出来事の連鎖を点検する:
 *  - 計算値の段: 依存があり、文中の数値はすべて依存先の値の表示、依存先は対象（target）と時点（year）を持つ
 *  - 文中に出る国名は、依存先の対象（target）か一覧（members）にある国
 *  - 計算値でない段（解釈・モデル・設定）に計算値の数値を書くなら、モデル（固定の係数）か、依存を持つ段にする
 */
export function auditEvent(h: History, index: number, nameOf: (polity: number) => string): AuditIssue[] {
  const e = h.events[index];
  const { chain, facts } = eventClaims(h, index);
  const byId = new Map(facts.map((f) => [f.ref!.id, { ...f.fact, target: f.ref!.target, year: f.ref!.year }]));
  const out: AuditIssue[] = [];
  const issue = (k: number, problem: string) => out.push({ event: index, year: e.year, kind: e.kind, step: k, text: chain[k].text, problem });
  chain.forEach((c, k) => {
    if (c.nature === 'computed') {
      if (!c.deps?.length) { issue(k, '計算値の段に依存がない'); return; }
      const missing = auditClaimNumbers(c, byId);
      if (missing.length) issue(k, `依存先にない数値: ${missing.join(', ')}`);
      const deps = c.deps.map((d) => byId.get(d)!);
      for (const f of deps) if (!f.target || f.year === undefined) issue(k, `依存先 ${f.label} に対象か時点がない`);
      const refs = new Set(deps.flatMap((f) => [...(f.target ?? '').split(','), ...(f.members ?? [])]));
      // 候補の国: 出来事の国と、依存先が参照する国（服属した国など。長い名前から当てるため）
      const referenced = [...refs].filter((r) => r.startsWith('polity:')).map((r) => Number(r.slice(7)));
      const cands = [...e.polities, ...referenced];
      for (const p of namedPolities(c.text, cands, nameOf, [...h.religions.map((r) => r.name), ...h.cultures.map((x) => x.name)])) {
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
