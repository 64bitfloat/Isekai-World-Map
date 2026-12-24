// 国の前後比較・人口の変化の分解・首都や主要な区画を失った前後・遷都の新旧（次の作業 43 周目。表示だけ）。
// 10 年ごとの記録（区画の持ち主・人口・富・首都）と交易網の記録を読むだけで、歴史の判定には使わない。
// 記録にない途中の経過（誰が移り住んだか・亡くなったか）と、変化の原因は計算していない。
import { HISTORY_STEP, OCEAN_BARRIER, reachAt, snapshotAt, tradeAt, type History, type OceanRoute } from './history';
import { capitalMoves, type CapitalMove } from './capitals';
import { staticSuitability } from './citySuitability';
import { nationPopulation, provinceDemons } from './demonPopulation';
import { MinHeap } from './hydrology';
import { provinceAreas } from './mapStatus';
import { polityPhase, type PolityPhase } from './polityPhase';
import { linkOpenAt } from './provinces';
import { smoothstep } from './sphere';

/** 仮置きの値: 主要な区画とみなす人口の順位・主要な区画を数える国の最小の区画の数・失った後にもう一度見る年数・既定の比べる間隔 */
export const NC = { top: 3, minRealm: 4, later: 50, back: 100 } as const;

const lastYear = (h: History) => h.snapshots[h.snapshots.length - 1].year;
const landOf = (h: History, id: number, year: number) => {
  const o = snapshotAt(h, year).owner, out: number[] = [];
  for (let i = 0; i < o.length; i++) if (o[i] === id) out.push(i);
  return out;
};

// ------------------------------------------------------------------ 1. 前後比較
export interface NationSide {
  year: number;
  phase: PolityPhase;
  provinces: number;
  areaKm2: number;
  /** 陸地全体に占める割合 0..1 */
  landShare: number;
  human: number;
  demon: number;
  total: number;
  /** 首都の区画（国のない年は -1） */
  capital: number;
  wealth: number;
  trade: number;
  magi: number;
  /** 魔石の売買の収支（版 31） */
  crystal: number;
  /** 統合の途中の土地から届かない分・その年の戦費（0 以上。富から引いてある。版 32） */
  unreached: number;
  warSpend: number;
  /** 人間 100 万人あたりの富（人のいない年は null） */
  perMillion: number | null;
}

export function nationSide(h: History, id: number, year: number): NationSide {
  const s = snapshotAt(h, year), A = provinceAreas(h), mine = landOf(h, id, year), np = nationPopulation(h, id, year);
  const areaKm2 = mine.reduce((a, i) => a + A[i], 0), wealth = s.wealth[id] ?? 0;
  return {
    year: s.year, phase: polityPhase(h, id, year), provinces: mine.length, areaKm2, landShare: areaKm2 / Math.max(1, A.reduce((a, b) => a + b, 0)),
    human: np.human, demon: np.demon, total: np.total, capital: s.capital[id] ?? -1,
    wealth, trade: s.tradeWealth[id] ?? 0, magi: s.magiWealth[id] ?? 0, crystal: s.crystalIncome?.[id] ?? 0, unreached: s.integrationLoss?.[id] ?? 0, warSpend: s.warSpend?.[id] ?? 0, perMillion: np.human > 0 ? wealth / (np.human / 1e6) : null,
  };
}

export type CompareKey = 'back' | 'founded' | 'peak' | 'last';
export interface ComparePreset {
  key: CompareKey;
  label: string;
  /** 選べないとき（記録の外・表示年と同じ）は null */
  year: number | null;
  /** その年を選ぶ根拠 */
  why: string;
}

/** 比べる年の候補。どれも記録のある年で、表示する年と同じなら選べない */
export function comparePresets(h: History, id: number, year: number): ComparePreset[] {
  const p = h.polities[id], y = snapshotAt(h, year).year, phase = polityPhase(h, id, year), end = lastYear(h);
  const ok = (v: number | null) => (v !== null && v >= 0 && v <= end && v !== y ? v : null);
  // 最盛期: 存続中は表示する年まで、国のない年は計算済みの全期間の記録から選ぶ（同じ人数なら早い年）
  let peak: number | null = null, most = 0, last: number | null = null;
  const until = phase === 'alive' ? y : end;
  for (let v = Math.floor(p.founded / HISTORY_STEP) * HISTORY_STEP; v <= until && (p.fell === null || v <= p.fell); v += HISTORY_STEP) {
    if (polityPhase(h, id, v) !== 'alive') continue;
    const n = nationPopulation(h, id, v).human;
    if (n > most) { most = n; peak = v; }
    last = v;
  }
  return [
    { key: 'back', label: `${NC.back} 年前`, year: ok(y - NC.back), why: `${NC.back} 年の間隔は仮置き` },
    { key: 'founded', label: '建国年', year: ok(p.founded), why: '国の記録の成立年' },
    { key: 'peak', label: '人口の最盛期', year: ok(peak), why: `${phase === 'alive' ? '表示する年まで' : '計算済みの期間'}の 10 年ごとの記録で、人間の人口が最も多い年` },
    ...(phase === 'after' ? [{ key: 'last' as const, label: '滅亡の直前', year: ok(last), why: '国が記録にある最後の年' }] : []),
  ];
}

/** 既定の比べる年: 存続中は 100 年前（建国がそれより後なら建国年、建国の年なら 100 年前 = 成立前）、成立前は建国年、滅亡後は滅亡の直前 */
export function defaultCompare(h: History, id: number, year: number): ComparePreset | null {
  const ps = comparePresets(h, id, year), at = (k: CompareKey) => ps.find((x) => x.key === k && x.year !== null) ?? null;
  const phase = polityPhase(h, id, year);
  if (phase === 'after') return at('last') ?? at('founded');
  if (phase === 'before') return at('founded');
  const back = at('back');
  return back && back.year! >= h.polities[id].founded ? back : at('founded') ?? back;
}

// ------------------------------------------------------------------ 2. 人口の変化の分解
export interface PopParts {
  /** 両方の年に持つ区画の人口の増減 */
  same: number;
  /** 後の年だけに持つ区画の、後の年の人口（足す分） */
  gained: number;
  /** 前の年だけに持つ区画の、前の年の人口（引く分。負の数） */
  lost: number;
  /** 総変化（国の人口の合計どうしの差。三つの和とは別に計算する） */
  change: number;
}
export interface PopSplit {
  from: number;
  to: number;
  both: number[];
  gained: number[];
  lost: number[];
  human: PopParts;
  demon: PopParts;
  total: PopParts;
  /** 両方の年に持つ区画のうち、間の記録に一度でも持っていない年があるもの */
  returned: number;
  /** 間の記録だけに持ち、どちらの年にも持たない区画 */
  passing: number;
}

export function popSplit(h: History, id: number, y0: number, y1: number): PopSplit {
  const [ya, yb] = y0 <= y1 ? [y0, y1] : [y1, y0], a = snapshotAt(h, ya), b = snapshotAt(h, yb);
  const both: number[] = [], gained: number[] = [], lost: number[] = [];
  const human: PopParts = { same: 0, gained: 0, lost: 0, change: 0 }, demon: PopParts = { ...human };
  const away = new Set<number>(), seen = new Set<number>();
  for (let y = a.year + HISTORY_STEP; y < b.year; y += HISTORY_STEP) {
    const o = snapshotAt(h, y).owner;
    for (let i = 0; i < o.length; i++) (o[i] === id ? seen : away).add(i);
  }
  let returned = 0, passing = 0;
  for (let i = 0; i < a.owner.length; i++) {
    const A = a.owner[i] === id, B = b.owner[i] === id, pa = a.population[i], pb = b.population[i];
    const add = (k: 'same' | 'gained' | 'lost', v: number) => { human[k] += v; demon[k] += provinceDemons(h, i, v); };
    if (A && B) { both.push(i); add('same', pb - pa); if (away.has(i)) returned++; }
    else if (B) { gained.push(i); add('gained', pb); }
    else if (A) { lost.push(i); add('lost', -pa); }
    else if (seen.has(i)) passing++;
  }
  const na = nationPopulation(h, id, ya), nb = nationPopulation(h, id, yb);
  human.change = nb.human - na.human;
  demon.change = nb.demon - na.demon;
  const total: PopParts = { same: human.same + demon.same, gained: human.gained + demon.gained, lost: human.lost + demon.lost, change: nb.total - na.total };
  return { from: a.year, to: b.year, both, gained, lost, human, demon, total, returned, passing };
}

/** 丸める前の、三つの和と総変化の差（計算の誤差だけのはず） */
export const splitGap = (p: PopParts) => p.same + p.gained + p.lost - p.change;

export interface PopUnit { unit: '百万人' | '万人'; per: number; digits: number }
/** 人口の表の単位: 最も大きい数が 100 万人以上なら 0.01 百万人（1 万人）きざみ、それ未満は 0.1 万人（1000 人）きざみ。表ごとに 1 つにそろえる */
export const popUnit = (...v: number[]): PopUnit => (Math.max(...v.map(Math.abs)) >= 1e6 ? { unit: '百万人', per: 1e6, digits: 2 } : { unit: '万人', per: 1e4, digits: 1 });

export interface SplitText { unit: PopUnit['unit']; same: string; gained: string; lost: string; change: string; sum: string; exact: boolean; note: string }
/** 分解の数の表示（単位は unit に分けて持つ）: 三つと総変化を同じ単位・同じ桁で丸め、表示した数どうしの和が合うかも書く */
export function splitText(p: PopParts, u: PopUnit = popUnit(p.same, p.gained, p.lost, p.change)): SplitText {
  const k = 10 ** u.digits, r = (v: number) => Math.round((v / u.per) * k);
  const say = (n: number) => (n === 0 ? '±0' : `${n > 0 ? '+' : '−'}${(Math.abs(n) / k).toFixed(u.digits)}`);
  const sum = r(p.same) + r(p.gained) + r(p.lost), exact = sum === r(p.change);
  return {
    unit: u.unit, same: say(r(p.same)), gained: say(r(p.gained)), lost: say(r(p.lost)), change: say(r(p.change)), sum: say(sum), exact,
    note: exact ? '三つの和は総変化と一致する' : `表示の数を足すと ${say(sum)}${u.unit}で、総変化の ${say(r(p.change))}${u.unit}と合わないのは丸めのため（丸める前の値では一致する）`,
  };
}

// ------------------------------------------------------------------ 3. 首都・主要な区画を失った前後
/** その年の記録の時点で使える外洋の航路の区間（発見・植民の記録から。歴史の計算と同じ日数・障壁） */
function oceanLinksAt(routes: readonly OceanRoute[] | undefined, year: number): Map<number, { to: number; cost: number }[]> {
  const out = new Map<number, { to: number; cost: number }[]>();
  const add = (a: number, b: number, cost: number) => {
    const l = out.get(a) ?? [];
    if (!l.some((x) => x.to === b)) l.push({ to: b, cost });
    out.set(a, l);
  };
  const all = (routes ?? []).flatMap((r) => [
    { year: r.year, a: r.from, b: r.to, out: r.outDays, back: r.backDays },
    ...r.colonies.map((c) => ({ year: c.year, a: r.from, b: c.province, out: c.outDays ?? r.outDays, back: c.backDays ?? r.backDays })),
  ]).filter((x) => x.year <= year).sort((x, y) => x.year - y.year);
  for (const x of all) { add(x.a, x.b, x.out); add(x.b, x.a, x.back); }
  return out;
}

export interface AdminReach {
  /** 統治の到達範囲 [日] */
  reach: number;
  /** 到達範囲の外（首都からの移動日数が到達範囲を超えるか、領内をたどって届かない）の区画の数 */
  beyond: number;
  provinces: number;
  /** 区画 → 首都からの移動日数（自国の区画と、隣の区画） */
  days: Map<number, number>;
}
/** 統治の到達範囲（歴史の計算と同じ式を、その年の記録の領土・首都・富に当てはめ直した値）。国のない年は null */
export function adminReach(h: History, id: number, year: number): AdminReach | null {
  const s = snapshotAt(h, year), cap = s.capital[id] ?? -1;
  if (cap < 0) return null;
  const P = h.map.provinces, ocean = oceanLinksAt(h.oceanRoutes, s.year), days = new Map<number, number>([[cap, 0]]), done = new Set<number>(), heap = new MinHeap();
  heap.push(0, cap);
  while (heap.size > 0) {
    const c = heap.pop();
    if (done.has(c)) continue;
    done.add(c);
    if (s.owner[c] !== id && c !== cap) continue;
    const go = (to: number, cost: number) => { const d = days.get(c)! + cost; if (d < (days.get(to) ?? Infinity)) { days.set(to, d); heap.push(d, to); } };
    for (const l of P[c].links) if (linkOpenAt(l, s.year)) go(l.to, l.cost * (1 + 1.5 * l.barrier));
    for (const l of ocean.get(c) ?? []) if (s.owner[l.to] === id) go(l.to, l.cost * (1 + 1.5 * OCEAN_BARRIER));
  }
  const reach = reachAt(s.year) * (1 + 0.6 * smoothstep(0, 3, s.wealth[id] ?? 0)), mine = landOf(h, id, s.year);
  return { reach, beyond: mine.filter((i) => (days.get(i) ?? Infinity) > reach).length, provinces: mine.length, days };
}

export interface LossSide extends NationSide { reach: number; beyond: number }
export interface LostPlace {
  province: number;
  /** 前の記録の首都 */
  capital: boolean;
  /** 前の記録の国内の人口の順位と割合 */
  rank: number;
  popShare: number;
  /** 前の交易網で、領内の交易の通行量の合計に占める割合（通行量のない国は null） */
  tradeShare: number | null;
  coastal: boolean;
  riverMouth: boolean;
  /** 後の記録の持ち主（-1 = 無主） */
  to: number;
  /** 区画がこの国から離れた出来事（年代記の番号。記録がなければ null） */
  event: number | null;
}
export interface LossRecord {
  year: number;
  /** 失う前の記録（成立と同じ年に失い、前の記録がなければ null） */
  before: LossSide | null;
  /** 失った年の記録（滅亡していれば null）と、その NC.later 年後の記録（表示する年より後・滅亡後なら null） */
  after: LossSide | null;
  later: LossSide | null;
  /** 前の記録から失ったすべての区画と、その人口・交易の割合 */
  lost: number[];
  popShare: number;
  tradeShare: number | null;
  places: LostPlace[];
  /** 失った年に交易網を引き直している（前後の富の差に、引き直しの分が混ざる） */
  redraw: boolean;
}

const lossSide = (h: History, id: number, year: number): LossSide | null => {
  const r = adminReach(h, id, year);
  return r && { ...nationSide(h, id, year), reach: r.reach, beyond: r.beyond };
};

/** 首都か、人口が国内で NC.top 位までの区画（区画が NC.minRealm 以上の国だけ）を失った記録。前の記録と比べる（10 年の間に失って取り戻した区画は入らない）。新しい順 */
export function lossRecords(h: History, id: number, year: number): LossRecord[] {
  const p = h.polities[id], end = Math.min(snapshotAt(h, year).year, p.fell ?? Infinity), P = h.map.provinces, out: LossRecord[] = [];
  const eventOf = (i: number, y: number) => {
    let hit: number | null = null, seq = -1;
    h.events.forEach((e, k) => { if (e.year === y) for (const m of e.moves ?? []) if (m.p === i && m.from === id && m.seq > seq) { hit = k; seq = m.seq; } });
    return hit;
  };
  const place = (i: number, y: number, rest: Pick<LostPlace, 'capital' | 'rank' | 'popShare' | 'tradeShare'>): LostPlace =>
    ({ province: i, ...rest, coastal: P[i].coastal, riverMouth: P[i].riverMouth, to: snapshotAt(h, y).owner[i], event: eventOf(i, y) });
  // 成立と同じ年に首都を失った国: 前の記録がないので、前後は比べない
  for (const m of capitalMoves(h, id, end).moves) {
    if (m.year !== p.founded || m.cause !== 'lost') continue;
    out.push({ year: m.year, before: null, after: lossSide(h, id, m.year), later: null, lost: [m.from], popShare: 0, tradeShare: null, redraw: false, places: [place(m.from, m.year, { capital: true, rank: 0, popShare: 0, tradeShare: null })] });
  }
  for (let y = p.founded + HISTORY_STEP; y <= end; y += HISTORY_STEP) {
    const a = snapshotAt(h, y - HISTORY_STEP), cap = a.capital[id] ?? -1;
    if (cap < 0) continue;
    const b = snapshotAt(h, y), mine = landOf(h, id, a.year), lost = mine.filter((i) => b.owner[i] !== id);
    if (!lost.length) continue;
    const order = mine.slice().sort((i, j) => a.population[j] - a.population[i] || i - j);
    const major = lost.filter((i) => i === cap || (mine.length >= NC.minRealm && order.indexOf(i) < NC.top));
    if (!major.length) continue;
    const T = tradeAt(h, a.year).traffic, pop = mine.reduce((v, i) => v + a.population[i], 0), traffic = mine.reduce((v, i) => v + T[i], 0);
    const tradeShare = (xs: number[]) => (traffic > 0 ? xs.reduce((v, i) => v + T[i], 0) / traffic : null);
    const popShare = (xs: number[]) => (pop > 0 ? xs.reduce((v, i) => v + a.population[i], 0) / pop : 0);
    const y2 = y + NC.later;
    out.push({
      year: y, before: lossSide(h, id, a.year), after: lossSide(h, id, y), later: y2 <= end ? lossSide(h, id, y2) : null,
      lost, popShare: popShare(lost), tradeShare: tradeShare(lost), redraw: h.trade.some((t) => t.year === y),
      places: major.sort((i, j) => Number(j === cap) - Number(i === cap) || order.indexOf(i) - order.indexOf(j))
        .map((i) => place(i, y, { capital: i === cap, rank: order.indexOf(i) + 1, popShare: popShare([i]), tradeShare: tradeShare([i]) })),
    });
  }
  return out.reverse();
}

// ------------------------------------------------------------------ 4. 遷都の新旧
export interface CapitalSite {
  province: number;
  population: number;
  /** この国の領内の人口の順位（領土でなければ null） */
  rank: number | null;
  /** 交易の通行量（世界最大 = 1） */
  traffic: number;
  coastal: boolean;
  riverMouth: boolean;
  /** 水源の根拠（灌漑・湖・河口・大河） */
  water: boolean;
}
export interface CapitalChange {
  move: CapitalMove;
  /** 新旧を比べる記録の年: 遷都の前の記録（成立と同じ年の移動は、その年の記録） */
  base: number;
  from: CapitalSite;
  to: CapitalSite;
}
/** 遷都の新旧の比較。移動と理由は首都の欄と同じ記録（capitalMoves）を使う。新しい順 */
export function capitalChanges(h: History, id: number, year: number): CapitalChange[] {
  const st = staticSuitability(h.world, h.map), P = h.map.provinces;
  return capitalMoves(h, id, year).moves.map((move) => {
    const prev = move.year - HISTORY_STEP, base = prev >= h.polities[id].founded && polityPhase(h, id, prev) === 'alive' ? prev : move.year;
    const s = snapshotAt(h, base), T = tradeAt(h, base).traffic, mine = landOf(h, id, base);
    const site = (i: number): CapitalSite => ({
      province: i, population: s.population[i], rank: s.owner[i] === id ? 1 + mine.filter((j) => s.population[j] > s.population[i]).length : null,
      traffic: T[i], coastal: P[i].coastal, riverMouth: P[i].riverMouth, water: st[i].water.any,
    });
    return { move, base, from: site(move.from), to: site(move.to) };
  }).reverse();
}

/** 地図に出す新旧の首都 */
export interface CapitalPair { polity: number; from: number; to: number; year: number }
/** 新旧の首都を地図に灯してよいか: 同じ国を選んでいて、表示する年がその遷都の年以後で、遷都がこの歴史の記録にある */
export function capitalPairLit(h: History, polity: number | null, year: number, x: CapitalPair): boolean {
  return polity === x.polity && !!h.polities[x.polity] && year >= x.year && capitalMoves(h, x.polity, x.year).moves.some((m) => m.year === x.year && m.from === x.from && m.to === x.to);
}
