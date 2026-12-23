// 同じ名前の宗教の識別（次の作業 41 周目。表示だけ）。
//
// 宗教の名前は、生まれた土地の民族の言葉の語根 + 種類の語で作り、重なりを調べていない。このため別の宗教が同じ名前になることがある。
// 名前を付け直すと記録・乱数・主張の検査が変わるので、記録の名前はそのままにして、画面と教科書に出すときだけ識別子を添える。
//
// 識別子の決め方:
//   (1) 表示する時点（年表と教科書では出来事の年）までに、同じ名前の宗教が 2 つ以上成り立っているときだけ添える
//       （後の年に成り立つ宗教のことを、それより前の年の記録に混ぜない）
//   (2) 成立年と、ほかの宗教から分かれたものなら「改革派」。それでも同じなら成り立った順の番号
// 出来事の文の中の名前がどの宗教を指すかは、名前からではなく記録（about・claims の差し込み値・前の年の首都の宗教・分かれた元）から決める。
import { HISTORY_STEP, NO_RELIGION_NAMES, snapshotAt, type Fact, type HistEvent, type History } from './history';

const twinCache = new WeakMap<object, { n: number; twins: Map<string, number[]> }>();
/** 2 つ以上の宗教が使う名前 → その宗教の番号（成り立った順）。進行中の歴史では宗教が増えるので、数が変わったら作り直す */
export function faithTwins(h: Pick<History, 'religions'>): ReadonlyMap<string, number[]> {
  const hit = twinCache.get(h.religions);
  if (hit && hit.n === h.religions.length) return hit.twins;
  const all = new Map<string, number[]>();
  h.religions.forEach((r, id) => { const a = all.get(r.name); if (a) a.push(id); else all.set(r.name, [id]); });
  const twins = new Map([...all].filter(([, ids]) => ids.length > 1));
  twinCache.set(h.religions, { n: h.religions.length, twins });
  return twins;
}

/** 宗教の表示名。year は表示する時点（年表・教科書では出来事の年） */
export function faithLabel(h: Pick<History, 'religions'>, id: number, year: number): string {
  if (id < 0) return NO_RELIGION_NAMES[0];
  const r = h.religions[id];
  if (!r) return `宗教 #${id}`;
  const known = (faithTwins(h).get(r.name) ?? []).filter((k) => k === id || h.religions[k].founded <= year);
  if (known.length < 2) return r.name;
  const sect = (k: number) => (h.religions[k].parent ?? -1) >= 0;
  const alike = known.filter((k) => h.religions[k].founded === r.founded && sect(k) === sect(id));
  return `${r.name}${sect(id) ? '・改革派' : ''}（${r.founded}年成立${alike.length > 1 ? `・${alike.indexOf(id) + 1}番目` : ''}）`;
}

interface Named { at: number; id: number }
/** 文の中の、同じ名前の宗教がほかにある名前を識別子つきにする。pick は、その位置の名前が指す宗教の番号（記録から決まらなければ null） */
function relabel(h: History, text: string, year: number, pick: (name: string, at: number, ids: readonly number[]) => number | null): { text: string; open: string[] } {
  const found: Named[] = [], open: string[] = [];
  for (const [name, all] of faithTwins(h)) {
    if (!text.includes(name)) continue;
    const ids = all.filter((k) => h.religions[k].founded <= year);
    if (ids.length < 2) continue;
    for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + name.length)) {
      const id = pick(name, at, ids);
      if (id === null) open.push(name);
      else found.push({ at, id });
    }
  }
  // 後ろから差し替える（前の位置がずれない）
  let out = text;
  for (const x of found.sort((a, b) => b.at - a.at)) out = out.slice(0, x.at) + faithLabel(h, x.id, year) + out.slice(x.at + h.religions[x.id].name.length);
  return { text: out, open };
}
const only = (ids: readonly number[]): number | null => (ids.length === 1 ? ids[0] : null);

/** 出来事の題と連鎖の段の文を、出来事の年の識別子つきにする。open = どの宗教か記録から決まらず、名前だけのまま残した名前 */
export function eventFaithText(h: History, e: HistEvent, step: number | 'title'): { text: string; open: string[] } {
  const text = step === 'title' ? e.title : e.chain[step] ?? '';
  const about = e.about?.religion;
  if (step === 'title') return relabel(h, text, e.year, (name) => (about !== undefined && h.religions[about]?.name === name ? about : null));
  const refOf = (ref: string) => (ref.startsWith('religion:') ? Number(ref.slice(9)) : -1);
  const slots = e.claims?.length === e.chain.length ? e.claims[step]?.slots ?? [] : [];
  const parent = e.kind === 'religion' && !e.about?.variant && about !== undefined ? h.religions[about]?.parent ?? -1 : -1;
  // 出来事の記録に出てくる宗教（主題・差し込み値）
  const used = new Set<number>([about ?? -1, ...(e.claims ?? []).flatMap((c) => c.slots ?? []).map((s) => refOf(s.ref))]);
  return relabel(h, text, e.year, (name, at, ids) => {
    const slot = slots.find((s) => s.at === at && s.label === name && s.ref.startsWith('religion:'));
    if (slot) return refOf(slot.ref);
    // 改革派の成立: 「土地の信仰（X）の改革」の X は分かれた元
    if (parent >= 0 && text.startsWith('）の改革', at + name.length)) return h.religions[parent]?.name === name ? parent : null;
    // 首都の改宗: 「X から Y に変わる」の X は、前のターンの終わりの首都の宗教
    if (e.about?.variant === 'capitalConverts' && text.startsWith('から', at + name.length) && text.includes('首都の住民の信仰が')) {
      const s = snapshotAt(h, e.year - HISTORY_STEP), cap = s.capital[e.polities[0]] ?? -1, was = cap >= 0 ? s.religion[cap] : -1;
      return was >= 0 && h.religions[was]?.name === name ? was : null;
    }
    if (about !== undefined && h.religions[about]?.name === name) return about;
    return only(ids.filter((k) => used.has(k)));
  });
}

/** 建国の経緯の文: 同じ文が成立の出来事にあれば、その記録から決める。なければ建国の州で生まれた宗教（聖都）で決める */
export function originFaithText(h: History, id: number): string[] {
  const p = h.polities[id];
  if (!faithTwins(h).size) return p.origin;
  const born = h.events.filter((e) => e.year === p.founded && (e.polities.includes(id) || e.split?.parties.includes(id)));
  return p.origin.map((line) => {
    for (const e of born) { const k = e.chain.indexOf(line); if (k >= 0) return eventFaithText(h, e, k).text; }
    return relabel(h, line, p.founded, (_n, _at, ids) => only(ids.filter((k) => h.religions[k].origin === p.originProvince))).text;
  });
}
/** 宗教の成り立ちの文（成立の出来事の連鎖と同じ） */
export function faithOriginText(h: History, id: number): string[] {
  const r = h.religions[id];
  const e = h.events.find((x) => x.kind === 'religion' && !x.about?.variant && x.about?.religion === id);
  return e && e.chain.length === r.chain.length ? r.chain.map((_, k) => eventFaithText(h, e, k).text) : r.chain;
}
/** 出来事の計算値のラベルなど、出来事に添える文。主題の宗教か、記録に出てくるただ 1 つの宗教で決める */
export function eventFaithNote(h: History, e: HistEvent, text: string): string {
  const about = e.about?.religion;
  const used = new Set((e.claims ?? []).flatMap((c) => c.slots ?? []).filter((s) => s.ref.startsWith('religion:')).map((s) => Number(s.ref.slice(9))));
  return relabel(h, text, e.year, (name, _at, ids) => (about !== undefined && h.religions[about]?.name === name ? about : only(ids.filter((k) => used.has(k))))).text;
}
/**
 * 分岐のカードの文（歴史に残る前なので出来事の記録がない）: 「○○の国教（X）」「○○は X を奉じる」の X を、カードの計算値
 * （国教の同定: 対象 = 国、一覧 = 宗教の ID）から決める
 */
export function decisionFaithText(h: History, year: number, text: string, facts: readonly Fact[]): string {
  const known = facts.flatMap((f) => (f.members ?? []).filter((m) => m.startsWith('religion:')).map((m) => ({ id: Number(m.slice(9)), of: /^polity:(\d+)$/.exec(f.target ?? '')?.[1] })));
  return relabel(h, text, year, (name, at, ids) => {
    const before = text.slice(0, at);
    const own = known.find((x) => ids.includes(x.id) && x.of !== undefined && ['の国教（', 'の国教 ', 'は'].some((w) => before.endsWith(`${h.polities[Number(x.of)]?.name}${w}`)));
    return own ? own.id : only(ids.filter((k) => h.religions[k].name === name && known.some((x) => x.id === k)));
  }).text;
}
/** ほかの説明が引く出来事の題（「出来事「…」（年代記 #N）」）を、その出来事の年の識別子つきにする */
export function quotedTitles(h: History, text: string): string {
  if (!faithTwins(h).size || !text.includes('年代記 #')) return text;
  return text.replace(/出来事「([^」]*)」(（[^（）]*年代記 #(\d+)|（年代記 #(\d+))/g, (all, title: string, tail: string, a?: string, b?: string) => {
    const e = h.events[Number(a ?? b)];
    return e && e.title === title ? `出来事「${eventFaithText(h, e, 'title').text}」${tail}` : all;
  });
}
