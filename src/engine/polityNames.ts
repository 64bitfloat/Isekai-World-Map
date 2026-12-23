// 同じ名前の国の識別（次の作業 46 周目。教科書の表示だけ）。規則は同じ名前の宗教（faithNames.ts、41 周目）と同じ:
//   (1) 表示する時点までに、同じ名前の国が 2 つ以上成り立っているときだけ、成立年を添える（後の年の国のことを、それより前の記録に混ぜない）
//   (2) 成立年も同じなら、番号の順
// 記録の名前は変えない。文の中の名前がどの国を指すかは、名前からではなく、題の作り方・出来事の国・段の差し込み値の記録から決める。
import type { HistEvent, History } from './history';

const twinCache = new WeakMap<object, { n: number; twins: Map<string, number[]> }>();
/** 2 つ以上の国が使う名前 → その国の番号（成り立った順）。進行中の歴史では国が増えるので、数が変わったら作り直す */
export function polityTwins(h: Pick<History, 'polities'>): ReadonlyMap<string, number[]> {
  const hit = twinCache.get(h.polities);
  if (hit && hit.n === h.polities.length) return hit.twins;
  const all = new Map<string, number[]>();
  h.polities.forEach((p) => { const a = all.get(p.name); if (a) a.push(p.id); else all.set(p.name, [p.id]); });
  const twins = new Map([...all].filter(([, ids]) => ids.length > 1));
  twinCache.set(h.polities, { n: h.polities.length, twins });
  return twins;
}
/** 国の表示名。year は表示する時点（出来事なら出来事の年） */
export function polityLabel(h: Pick<History, 'polities'>, id: number, year: number): string {
  const p = h.polities[id];
  if (!p) return `国 #${id}`;
  const known = (polityTwins(h).get(p.name) ?? []).filter((k) => k === id || h.polities[k].founded <= year);
  if (known.length < 2) return p.name;
  const alike = known.filter((k) => h.polities[k].founded === p.founded);
  return `${p.name}（${p.founded}年成立${alike.length > 1 ? `・${alike.indexOf(id) + 1}番目` : ''}）`;
}

const KATA = /[ァ-ヺー]/;
/** 国の名前の直後に続く語。民族・語・宗教の名前（〜人・〜泉教など）の一部は国の名前と読まない */
const AFTER = /^(?:$|[のがをにはとへもで領、。・（）「」：: ]|から|まで|より|による|戦争|側)/;
/** 文の中の、names にある国の名前の位置（長い名前から当てる） */
function namesIn(text: string, names: readonly string[]): { at: number; name: string }[] {
  const order = [...new Set(names)].sort((a, b) => b.length - a.length), out: { at: number; name: string }[] = [];
  for (let i = 0; i < text.length;) {
    const hit = i > 0 && KATA.test(text[i - 1]) ? undefined : order.find((n) => text.startsWith(n, i) && AFTER.test(text.slice(i + n.length)));
    if (hit) { out.push({ at: i, name: hit }); i += hit.length; } else i++;
  }
  return out;
}

/** 出来事の題に出る国（題の中の順。history.ts の題の作り方と同じ） */
export function titlePolities(e: HistEvent): number[] {
  if (e.split) return [e.split.from, ...e.split.parties.filter((x) => x !== e.split!.from)];
  if (e.kind === 'war' && e.roles) return [e.roles.attacker, e.roles.defender];
  if (e.kind === 'annex' && e.outcome) return [e.outcome.winner, e.outcome.loser];
  return e.polities;
}
/**
 * 出来事の題か連鎖の段の、国の名前に識別子を添える。text は、宗教の識別子を添えた後の文でもよい（国の名前の出る順は変わらない）。
 * 同じ名前の 2 か国がかかわり、段の記録からどちらか決まらないときは「（290年か1290年成立）」のように両方の成立年を書く（open に名前を入れる）
 */
export function eventPolityText(h: History, e: HistEvent, step: number | 'title', text: string): { text: string; open: string[] } {
  const twins = polityTwins(h);
  if (!twins.size) return { text, open: [] };
  const raw = step === 'title' ? e.title : e.chain[step] ?? '';
  const slots = step !== 'title' && e.claims?.length === e.chain.length ? (e.claims[step]?.slots ?? []).filter((s) => s.ref.startsWith('polity:')) : [];
  const idOf = (ref: string) => Number(ref.slice(7));
  const title = titlePolities(e);
  const used = [...new Set([...title, ...e.polities, ...(e.split?.parties ?? []), ...(e.roles?.allies ?? []), ...(e.claims ?? []).flatMap((c) => c.slots ?? []).filter((s) => s.ref.startsWith('polity:')).map((s) => idOf(s.ref))])].filter((k) => h.polities[k]);
  // 戦争の段の「同じターンに服属した国」は、戦争の記録に入っていない。同じ年の服属の記録から補う
  if (step !== 'title' && raw.includes('服属先は')) for (const x of h.events) if (x.year === e.year && x.kind === 'annex' && x.outcome?.how === 'submit' && !used.some((k) => h.polities[k].name === h.polities[x.outcome!.loser].name)) used.push(x.outcome.loser);
  const names = used.map((k) => h.polities[k].name);
  if (!names.some((n) => twins.has(n))) return { text, open: [] };
  const from = namesIn(raw, names), to = namesIn(text, names), open: string[] = [], times = new Map<string, number>();
  // 宗教の識別子の前後で国の名前の数が変わったら、位置を結べないので触らない
  if (from.length !== to.length || from.some((x, k) => x.name !== to[k].name)) return { text, open: names.filter((n) => twins.has(n)) };
  const both = (name: string) => title.filter((q) => h.polities[q]?.name === name);
  const ids = from.map((x): number | null => {
    if (!twins.has(x.name)) return -1;
    const k = times.get(x.name) ?? 0;
    times.set(x.name, k + 1);
    const slot = slots.find((s) => s.at === x.at && s.label === x.name);
    if (slot) return idOf(slot.ref);
    const mine = used.filter((q) => h.polities[q].name === x.name);
    if (mine.length === 1) return mine[0];
    if (step === 'title') return both(x.name)[k] ?? null;
    if (e.outcome && /^が(?:勝利|防衛に成功)/.test(raw.slice(x.at + x.name.length))) return e.outcome.winner;
    // 同じ段に両方の国が出るとき（魔石・魔族の魔法の戦力）は、題と同じく攻撃側・防衛側の順
    return e.kind === 'war' && both(x.name).length === 2 && from.filter((q) => q.name === x.name).length === 2 ? both(x.name)[k] : null;
  });
  let out = text;
  for (let k = to.length - 1; k >= 0; k--) {
    const id = ids[k];
    if (id === null) {
      open.push(to[k].name);
      const years = [...new Set(used.filter((q) => h.polities[q].name === to[k].name).map((q) => h.polities[q].founded))].sort((a, b) => a - b);
      out = `${out.slice(0, to[k].at)}${to[k].name}（${years.map((y) => `${y}年`).join('か')}成立）${out.slice(to[k].at + to[k].name.length)}`;
    } else if (id >= 0) out = out.slice(0, to[k].at) + polityLabel(h, id, e.year) + out.slice(to[k].at + to[k].name.length);
  }
  return { text: out, open };
}
