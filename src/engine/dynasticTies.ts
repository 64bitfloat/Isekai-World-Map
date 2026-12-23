// 次の作業 37 周目（docs/fix-report.md 次の作業 37 周目）: 国どうしの婚姻の素地と人質の素地の推定（読み取り関数）。表示・試験・監査が同じ関数を使う。
// 歴史の計算・乱数・保存には使わない（記録・交易網・戦争の記録から読むだけ）。
// 王家の人・縁組・人質・条約はどこにも計算がない。ここで出すのは「結ばれやすい条件がどれだけそろうか」で、出来事ではない。
//
// 式（年 y、国の組 a・b。どちらも y に存在し、y に接触がある組だけ）:
//   接触 = その年に使える陸・近海の隣接で境を接するか、交易網の区間が両国を直に結ぶ
//   (1) 接触の長さ C = min(1, y までの接触の年数 / contactFull)                    途切れた年は数えない（累計）
//   (2) 家 R = 両国の「王家の重み」の小さい方。王国・遊牧国家・辺境伯領 = 1、教国・商業共和国・魔導国 = elected
//   (3) 戦の影 P = 1 − warDrop × exp(−最後の戦争からの年数 / calm)                  戦ったことがなければ 1
//   (4) 近さ N = Σ 重み × 値 / Σ 重み    値はどれも 0..1:
//         土台 = 1、信仰 = 国教が同じなら 1・片方が他方の分派か同じ元の分派なら 0.5、言語 = 支配民族が同じなら 1・同じ語族なら 0.5、
//         交易 = min(1, 両国を直に結ぶ区間の交易量の和 / tradeFull)、釣り合い = 人口の少ない方 / 多い方、
//         共通の側 = leagueYears 年以内に、一方が他方の防衛に加勢したか、同じ相手と戦ったなら 1
//   (5) 婚姻の素地 M = C × R × P × N
//   (6) 縁組があると仮定した場合の、開戦の抑え = hold × (1 + 釣り合い) / 2         素地とは別の値。力の差が大きいほど効きにくい
//   人質（最後に勝敗がつき州が移った戦争の、生き残った負けた側 → 勝った側。その後に負けた側が攻められて守りきった戦争があれば消える）:
//   (7) 痛手 L = min(1, 移った州の人口 / (移った州 + 負けた側に残った州の人口) / lossFull)     人口は戦争の年の記録（同じ年の分立で立った国は、前の記録に領土がない）
//   (8) 優位 D = 勝った側の人口 / 両国の人口の和を 0.5 → 0、1 → 1 に直した値（今の年）
//   (9) 人質の素地 H = exp(−戦争からの年数 / keep) × (L + D) / 2                   keepMax 年を超えたら 0
//  (10) 人質があると仮定した場合の、負けた側からの開戦の抑え = hold × D
// 服属（記録の how = submit）と講和の後の併合・滅亡は、負けた国が丸ごと消えるので、国どうしの人質の相手が残らない。人質の素地に数えない。
import { HISTORY_STEP, snapshotAt, tradeAt, type History, type PolityKind, type Snapshot } from './history';
import { linkOpenAt } from './provinces';

/** 係数はすべて仮置き（史料との照合なし）。hold は、歴史の計算の「同じ国教なら開戦の確率 ×0.55」の下げ幅に合わせた */
export const MH = {
  contactFull: 100, elected: 0.5, warDrop: 0.7, calm: 40,
  base: 0.15, faith: 0.2, language: 0.15, trade: 0.2, match: 0.15, league: 0.15, tradeFull: 0.5, leagueYears: 50,
  lossFull: 0.3, keep: 30, hold: 0.45,
} as const;
export type TieParams = { [K in keyof typeof MH]: number };
/** 人質の素地を数える年数の上限（およそ 2 世代。仮置き） */
export const MH_KEEP_MAX = 60;
/** 区分の境目（仮置き） */
export const MH_HIGH = 0.5;
export const MH_MID = 0.25;
export type TieGrade = 'high' | 'mid' | 'low';
export const tieGrade = (v: number): TieGrade => (v >= MH_HIGH ? 'high' : v >= MH_MID ? 'mid' : 'low');
/** 係数しだいで区分が変わる組が多いので、言い切らない */
export const TIE_GRADE_NAME: Record<TieGrade, string> = { high: '高めの可能性', mid: '中くらいの可能性', low: '低めの可能性' };

/** 王の家が続く政体か。商業共和国・魔導国は評議会や組合、教国は聖職者が治める設定なので、家どうしの縁組は国の約束になりにくいとみなす */
export const DYNASTIC: Record<PolityKind, boolean> = { kingdom: true, horde: true, march: true, theocracy: false, merchant: false, arcane: false };

const pairKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);

interface WarRow { year: number; attacker: number; defender: number; win: boolean; gained: number[]; allies: number[] }
interface Index { n: number; /** 組 → 接触した記録の年（昇順） */ contact: Map<string, number[]>; wars: WarRow[] }
const cache = new WeakMap<History, Index>();

/** 年 y の記録で接触のある組 */
export function contactPairs(h: History, s: Snapshot): Set<string> {
  const out = new Set<string>(), own = s.owner;
  for (const p of h.map.provinces) {
    const a = own[p.id];
    if (a < 0) continue;
    for (const l of p.links) { const b = own[l.to]; if (b >= 0 && b !== a && l.ocean === undefined && linkOpenAt(l, s.year)) out.add(pairKey(a, b)); }
  }
  for (const e of tradeAt(h, s.year).edges) { const a = own[e.a], b = own[e.b]; if (a >= 0 && b >= 0 && a !== b) out.add(pairKey(a, b)); }
  return out;
}

function indexOf(h: History): Index {
  const hit = cache.get(h);
  if (hit && hit.n === h.snapshots.length) return hit;
  const contact = new Map<string, number[]>();
  for (const s of h.snapshots) for (const k of contactPairs(h, s)) (contact.get(k) ?? contact.set(k, []).get(k)!).push(s.year);
  const wars = h.events.flatMap((e): WarRow[] => (e.kind === 'war' && e.roles ? [{ year: e.year, attacker: e.roles.attacker, defender: e.roles.defender, win: e.success === true, gained: e.outcome?.gained ?? [], allies: e.roles.allies }] : []));
  const x = { n: h.snapshots.length, contact, wars };
  cache.set(h, x);
  return x;
}

/** 記録から読む、組の値（係数によらない） */
export interface TieFacts {
  a: number;
  b: number;
  year: number;
  contactYears: number;
  /** 両国とも王の家が続く政体か */
  dynastic: boolean;
  /** 最後の戦争からの年数（なければ Infinity）と、これまでの戦争の数 */
  sinceWar: number;
  wars: number;
  faith: 0 | 0.5 | 1;
  language: 0 | 0.5 | 1;
  /** 両国を直に結ぶ交易網の区間の交易量の和 */
  flow: number;
  /** 人口の少ない方 / 多い方 */
  match: number;
  /** 最後に共通の側に立ってからの年数（なければ Infinity）と、その形 */
  sinceLeague: number;
  league: 'aid' | 'foe' | null;
  hostage: HostageFacts | null;
}
export interface HostageFacts { winner: number; loser: number; year: number; since: number; /** 移った州の人口 / 移った州と残った州の人口の和（戦争の年の記録） */ loss: number; /** 勝った側の人口 / 両国の人口の和 */ winnerShare: number }

export interface TieParts { contact: number; house: number; peace: number; near: number; value: number; grade: TieGrade; /** (6) */ restraint: number }
/** (1)〜(6) の核 */
export function tieParts(x: Pick<TieFacts, 'contactYears' | 'dynastic' | 'sinceWar' | 'faith' | 'language' | 'flow' | 'match' | 'sinceLeague'>, p: TieParams = MH): TieParts {
  const contact = Math.min(1, x.contactYears / p.contactFull), house = x.dynastic ? 1 : Math.min(1, p.elected);
  const peace = 1 - Math.min(1, p.warDrop) * Math.exp(-x.sinceWar / p.calm);
  const near = (p.base + p.faith * x.faith + p.language * x.language + p.trade * Math.min(1, x.flow / p.tradeFull) + p.match * x.match + p.league * (x.sinceLeague <= p.leagueYears ? 1 : 0))
    / (p.base + p.faith + p.language + p.trade + p.match + p.league);
  const value = contact * house * peace * near;
  return { contact, house, peace, near, value, grade: tieGrade(value), restraint: p.hold * (1 + x.match) / 2 };
}
export interface HostageParts { fade: number; loss: number; edge: number; value: number; grade: TieGrade; /** (10) */ restraint: number }
/** (7)〜(10) の核 */
export function hostageParts(x: Pick<HostageFacts, 'since' | 'loss' | 'winnerShare'>, p: TieParams = MH): HostageParts {
  const fade = x.since > MH_KEEP_MAX ? 0 : Math.exp(-x.since / p.keep), loss = Math.min(1, x.loss / p.lossFull), edge = Math.max(0, 2 * x.winnerShare - 1);
  const value = fade * (loss + edge) / 2;
  return { fade, loss, edge, value, grade: tieGrade(value), restraint: p.hold * edge };
}

const popOf = (s: Snapshot, id: number) => { let v = 0; for (let i = 0; i < s.owner.length; i++) if (s.owner[i] === id) v += s.population[i]; return v; };

/** 国 id と、その年に接触のある国の組の値。その年に国がなければ null */
export function tieFacts(h: History, id: number, year: number): TieFacts[] | null {
  const s = snapshotAt(h, year), y = s.year;
  if (!(id >= 0 && id < s.capital.length && s.capital[id] >= 0)) return null;
  const { contact, wars } = indexOf(h), past = wars.filter((w) => w.year <= y), pop = new Map<number, number>();
  const size = (x: number) => pop.get(x) ?? pop.set(x, popOf(s, x)).get(x)!;
  const flows = new Map<number, number>();
  for (const e of tradeAt(h, y).edges) {
    const a = s.owner[e.a], b = s.owner[e.b];
    if (a !== b && a >= 0 && b >= 0 && (a === id || b === id)) { const o = a === id ? b : a; flows.set(o, (flows.get(o) ?? 0) + e.flow); }
  }
  const foes = (x: number) => { const m = new Map<number, number>(); for (const w of past) if (w.attacker === x || w.defender === x) m.set(w.attacker === x ? w.defender : w.attacker, w.year); return m; };
  const mine = foes(id), root = (r: number) => h.religions[r]?.parent ?? -1;
  const out: TieFacts[] = [];
  for (const k of contactPairs(h, s)) {
    const [u, v] = k.split(':').map(Number);
    if (u !== id && v !== id) continue;
    const o = u === id ? v : u, cu = s.capital[u], cv = s.capital[v], ru = s.religion[cu], rv = s.religion[cv], lu = s.culture[cu], lv = s.culture[cv];
    const own = past.filter((w) => (w.attacker === u && w.defender === v) || (w.attacker === v && w.defender === u));
    const aid = past.reduce((m, w) => ((w.defender === u && w.allies.includes(v)) || (w.defender === v && w.allies.includes(u)) ? w.year : m), -Infinity);
    let foe = -Infinity;
    for (const [x, ya] of foes(o)) { const yb = mine.get(x); if (yb !== undefined) foe = Math.max(foe, Math.min(ya, yb)); }
    const league = Math.max(aid, foe);
    out.push({
      a: u, b: v, year: y, contactYears: contact.get(k)!.filter((t) => t <= y).length * HISTORY_STEP,
      dynastic: DYNASTIC[h.polities[u].kind] && DYNASTIC[h.polities[v].kind],
      sinceWar: own.length ? y - own[own.length - 1].year : Infinity, wars: own.length,
      faith: ru < 0 || rv < 0 ? 0 : ru === rv ? 1 : root(ru) === rv || root(rv) === ru || (root(ru) >= 0 && root(ru) === root(rv)) ? 0.5 : 0,
      language: lu < 0 || lv < 0 ? 0 : lu === lv ? 1 : h.cultures[lu].family === h.cultures[lv].family ? 0.5 : 0,
      flow: flows.get(o) ?? 0, match: Math.min(size(u), size(v)) / Math.max(1, size(u), size(v)),
      sinceLeague: y - league, league: league === -Infinity ? null : aid >= foe ? 'aid' : 'foe',
      hostage: hostageFacts(h, own, y, size),
    });
  }
  return out.sort((p, q) => (p.a === id ? p.b : p.a) - (q.a === id ? q.b : q.a));
}

/** 組の戦争の記録（年の順）から、最後に州が移った戦争の負けた側と勝った側を決める */
function hostageFacts(h: History, own: readonly WarRow[], y: number, size: (id: number) => number): HostageFacts | null {
  let last: WarRow | null = null;
  for (const w of own) {
    if (w.win && w.gained.length) last = w;
    // 負けた側が、勝った側の次の攻撃を守りきった: 従う立場ではなくなったとみなす
    else if (!w.win && last && w.attacker === last.attacker) last = null;
  }
  if (!last || y - last.year > MH_KEEP_MAX) return null;
  const at = snapshotAt(h, last.year), gained = new Set(last.gained);
  let moved = 0, left = 0;
  for (let i = 0; i < at.owner.length; i++) if (gained.has(i)) moved += at.population[i]; else if (at.owner[i] === last.defender) left += at.population[i];
  const win = size(last.attacker), lose = size(last.defender);
  return { winner: last.attacker, loser: last.defender, year: last.year, since: y - last.year, loss: moved + left > 0 ? moved / (moved + left) : 0, winnerShare: win + lose > 0 ? win / (win + lose) : 0.5 };
}

/** 感度の確認: 係数を 1 つずつ半分・2 倍にする。hold は素地に入らないので振らない */
export const TIE_VARIANTS: readonly { name: string; p: TieParams }[] = (Object.keys(MH) as (keyof TieParams)[]).filter((k) => k !== 'hold')
  .flatMap((k) => [0.5, 2].map((f) => ({ name: `${k} ×${f}`, p: { ...MH, [k]: MH[k] * f } })));
export interface TieRange { lo: number; hi: number }
const rangeOf = (f: (p: TieParams) => number): TieRange => { const v = [MH as TieParams, ...TIE_VARIANTS.map((x) => x.p)].map(f); return { lo: Math.min(...v), hi: Math.max(...v) }; };
export const tieRange = (x: TieFacts) => rangeOf((p) => tieParts(x, p).value);
export const hostageRange = (x: HostageFacts) => rangeOf((p) => hostageParts(x, p).value);
export const rangeHolds = (r: TieRange) => tieGrade(r.lo) === tieGrade(r.hi);

export interface NationTie { other: number; facts: TieFacts; tie: TieParts; hostage: HostageParts | null; /** この国が人質を出す側か */ gives: boolean }
/** 国 id の、接触のある国ごとの素地（婚姻の素地の大きい順）。その年に国がなければ null */
export function nationTies(h: History, id: number, year: number, p: TieParams = MH): NationTie[] | null {
  return tieFacts(h, id, year)?.map((f) => ({ other: f.a === id ? f.b : f.a, facts: f, tie: tieParts(f, p), hostage: f.hostage && hostageParts(f.hostage, p), gives: f.hostage?.loser === id }))
    .sort((x, y) => y.tie.value - x.tie.value || x.other - y.other) ?? null;
}

export const MH_NOTE = '婚姻の素地と人質の素地は、記録から仮置きの係数で推定した表示専用の値で、歴史の計算（戦争・加勢・服属・併合）には使っていない。王家の人・縁組・人質・条約は計算していないので、実際にあったかどうかは分からない';
export const MH_SUBMIT_NOTE = '服属・併合・滅亡の記録では、負けた国が領土ごと勝った国に入って消える。朝貢国や保護国として残る形は計算にないので、人質の素地は、負けても残った国との間だけに出す';
export const MH_ASSUMPTIONS = `接触は ${MH.contactFull} 年で頭打ち、王の家が続かない政体（教国・商業共和国・魔導国）との組は ×${MH.elected}、戦争の直後は ${MH.warDrop * 100}% 下がり ${MH.calm} 年で約 3 分の 1 に薄れる。`
  + `近さの重みは土台 ${MH.base}・信仰 ${MH.faith}・言語 ${MH.language}・交易 ${MH.trade}（交易量の和 ${MH.tradeFull} で頭打ち）・人口の釣り合い ${MH.match}・共通の側 ${MH.league}（${MH.leagueYears} 年以内）。`
  + `人質は、失った人口 ${MH.lossFull * 100}% で痛手が頭打ち、${MH.keep} 年で約 3 分の 1 に薄れ、${MH_KEEP_MAX} 年まで。高めは ${MH_HIGH} 以上、中くらいは ${MH_MID} 以上`;

const f2 = (v: number) => v.toFixed(2);
const pct = (v: number) => (v > 0 && v < 0.01 ? '1% 未満' : `${(v * 100).toFixed(0)}%`);
/** 振った範囲の読み方の文 */
export const tieRangeText = (r: TieRange) => `係数を 1 つずつ半分〜2 倍に振ると ${f2(r.lo)}〜${f2(r.hi)}。区分は${rangeHolds(r) ? '変わらない' : '係数しだいで変わる'}`;

/** 組の記録（計算済みの値だけ）の文 */
export function tieFactsText(f: TieFacts): string {
  return [
    `接触 ${f.contactYears.toLocaleString()} 年分`,
    f.faith === 1 ? '同じ国教' : f.faith ? '国教が分派の関係' : '国教は別か、ない',
    f.language === 1 ? '支配民族が同じ' : f.language ? '支配民族が同じ語族' : '支配民族の語族は別',
    `直に結ぶ交易量 ${f2(f.flow)}`,
    `人口の比 ${f2(f.match)}`,
    f.wars ? `戦争 ${f.wars} 回（最後は ${f.sinceWar} 年前）` : '戦争の記録なし',
    ...(f.league && f.sinceLeague <= MH.leagueYears ? [f.league === 'aid' ? `${f.sinceLeague} 年前の戦争で防衛に加勢した間柄` : `${MH.leagueYears} 年以内に同じ相手と戦った`] : []),
  ].join('・');
}

/** 国の表示の文。name は国の名前（画面で付け替えた名前を渡せる）。該当の国が年 y になければ null */
export function tiesText(h: History, id: number, year: number, name: (id: number) => string = (x) => h.polities[x].name): { state: string; label: string; text: string; computed: string[]; notes: string[] } | null {
  const xs = nationTies(h, id, year);
  if (!xs) return null;
  const y = snapshotAt(h, year).year, count = (g: TieGrade) => xs.filter((x) => x.tie.grade === g).length, high = count('high'), mid = count('mid');
  const held = xs.filter((x) => x.hostage && x.hostage.grade !== 'low').sort((p, q) => q.hostage!.value - p.hostage!.value), best = xs[0];
  const foot = [`係数（仮置き）: ${MH_ASSUMPTIONS}`, MH_SUBMIT_NOTE, MH_NOTE];
  if (!best) return { state: 'alone', label: '接触のある国がない（推定）', text: `${y} 年に境を接するか交易網で直に結ばれた国がないので、婚姻と人質の素地は出さない（推定）`, computed: [], notes: foot };
  const top = xs.slice(0, 3), shown = held.slice(0, 2);
  return {
    state: `${best.tie.grade}:${held.length ? 'hostage' : 'none'}`,
    label: `婚姻の素地は${high ? `高めの可能性が ${high} か国` : mid ? `中くらいの可能性が ${mid} か国` : 'どの国とも低めの可能性'}・人質の素地は${held.length ? `中くらい以上の可能性が ${held.length} か国` : '低めか、ない'}（推定）`,
    text: `${y} 年に接触のある ${xs.length} か国のうち、婚姻の素地（結ばれやすい条件のそろい方）が高めは ${high}・中くらいは ${mid}・低めは ${count('low')} か国（推定）。最もそろうのは${name(best.other)}（${f2(best.tie.value)}、${TIE_GRADE_NAME[best.tie.grade]}）`,
    computed: [
      ...top.map((x) => `歴史の記録（計算済み）${name(x.other)}: ${tieFactsText(x.facts)}`),
      ...shown.map((x) => `歴史の記録（計算済み）${x.facts.hostage!.year} 年の戦争で${name(x.facts.hostage!.loser)}が${name(x.facts.hostage!.winner)}に州を失い（人口の ${pct(x.facts.hostage!.loss)}）、国は残った`),
    ],
    notes: [
      ...top.map((x) => `${name(x.other)}との婚姻の素地 ${f2(x.tie.value)} = 接触 ${f2(x.tie.contact)} × 家 ${f2(x.tie.house)} × 戦の影 ${f2(x.tie.peace)} × 近さ ${f2(x.tie.near)}。${tieRangeText(tieRange(x.facts))}。もし縁組があれば、開戦の見込みを ${pct(x.tie.restraint)} ほど抑えるとみる（仮置き）`),
      ...shown.map((x) => `${name(x.gives ? id : x.other)}から${name(x.gives ? x.other : id)}への人質の素地 ${f2(x.hostage!.value)}（${TIE_GRADE_NAME[x.hostage!.grade]}）= 年による薄れ ${f2(x.hostage!.fade)} ×（痛手 ${f2(x.hostage!.loss)} + 優位 ${f2(x.hostage!.edge)}）÷ 2。${tieRangeText(hostageRange(x.facts.hostage!))}。もし人質があれば、負けた側からの開戦の見込みを ${pct(x.hostage!.restraint)} ほど抑えるとみる（仮置き）`),
      '「近隣との関係」の敵対・緊張は戦争の履歴を長く見る別の分類なので、敵対の国との間でも素地が高めに出ることがある。治める者が人か魔族かは計算していないので、魔族をめぐる賛否は素地に入れていない',
      ...foot,
    ],
  };
}
