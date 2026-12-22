// 次の作業 34 周目（docs/fix-report.md 次の作業 34 周目）: 技術の広がりの推定（読み取り関数）。表示・試験・監査が同じ関数を使う。
// 歴史の計算・乱数・保存には使わない（記録・交易網・人の移動の記録・外洋の航路・戦争の記録・識字の推定・川と港の条件から読むだけ）。
//
// 対象は、到達年の仕組みがまだない 3 つ: 貨幣鋳造・水車・製紙。
// 既に仕組みのあるものは二重に計算しない: 製鉄（世界一斉の解禁の年）・灌漑（収容力に最初から入る）・造船（海路と外洋の年）・
// 文字（literacy.ts）・絹と陶磁器（specialties.ts の発明）・作物と家畜（specialties.ts・domestication.ts）・農耕（farmingOrigins）。
//
// 式（10 年ごとの記録の年 y に、年の順に一度だけ決める。i = 受け手の州、j = 既に技術を持つ隣の州（持った年 < y））:
//   (1) 起源: まとまり（landGroup）の中に技術を持つ州がない間、y ≥ from で起源の条件を満たす州があれば、そのうち点数が最大の州（同じなら番号の小さい州）
//   (2) 入植: その年に j からの植民か農耕の伝播で開かれた州は、その年に持つ
//   (3) 10 年の進み Δ = 技術の係数 × 記録 × 受け手 × { 政治 × (隣 + 支配 + 交易) × 10 / 州都間の距離 + 移動 }
//         隣   = near × (1 − 障壁)  [km/年]            その年に使える陸・近海の隣接だけ
//         支配 = rule × (1 − 障壁)  [km/年]            両方の州が同じ国の領内
//         交易 = trade × 区間の交易量 × (水運なら water)  [km/年]   交易網の区間だけ。水運 = 両端に良い港がある海路、または同じ水系の可航の川でつながる
//         移動 = move × min(1, 10 年に j から i へ移った人 / i の人口 / moveFull)   人は既に着いているので距離で割らない。避難民は敵対の境も越えるので政治も掛けない
//         政治 = 両国が hostileYears 年以内に戦ったなら hostile、それ以外は 1
//         記録 = 両方の民族が文字記録を持てば literate、それ以外は 1
//         受け手 = 技術を使える州なら 1、使えない州は unfit。農耕の民のいない州は 0（技術は通り抜けない）
//   (4) 進み p(j→i) += Δ。p が 1 に達した最初の年が到達年。同じ年に複数なら p の最大（同じなら番号の小さい j）が起点
//   (5) 経路の種類 = 起点からの進みの中で最も大きい内訳（同じなら 交易 → 移動 → 支配 → 隣）
//   敵対国の回避: 区間ごとに進みを別に数えるので、敵対の境が遅れる間に回り道の区間が先に 1 に達すれば、回り道が起点になる
//   (6) 使っている = 届いていて、その年に使う条件を満たす。国の値 = 使っている州の人口の割合
import { HISTORY_STEP, IRON_START, regionLabelOf, snapshotAt, tradeAt, type History, type Snapshot } from './history';
import { RECORD_ORIGIN_LABEL, literacy, recordStartOf } from './literacy';
import { portGrade, provinceRivers } from './navigation';
import { linkOpenAt, type ProvinceLink } from './provinces';
import { provinceAvailableFrom, provinceEnv, specialtyName } from './specialties';
import { getGrid } from './sphere';
import { linkComponents } from './voyage';
import { waterKind } from './water';

/** 係数（すべて仮置き。near・rule・trade は km/年、move は 10 年の進みの上限） */
export const TS = {
  near: 0.8, rule: 4, trade: 10, move: 0.2, moveFull: 0.005,
  water: 1.5, literate: 1.5, hostile: 0.25, hostileYears: 20, unfit: 0.5,
} as const;
export type SpreadParams = { [K in keyof typeof TS]: number };
/** 起源と使う条件の閾値（仮置き）: 起源の交易の通行量・貨幣を使う通行量・水車の起源の人口 [人]・製紙の起源の植物の生産量 [g/m²/年] */
export const TS_COND = { originTraffic: 0.5, coinTraffic: 0.1, millPop: 1_000_000, paperNpp: 600 } as const;
/** 「広く使う」の境目（人口の割合）。仮置き */
export const TS_WIDE = 0.5;

export type TechId = 'coin' | 'mill' | 'paper';
/** 条件の判定に使う、その年の州の値 */
export interface TechSite {
  /** 国の領内か・農耕か牧畜の民がいるか・その民族が文字記録を持つか */
  state: boolean;
  settled: boolean;
  literate: boolean;
  traffic: number;
  population: number;
  /** 国の領内に銅か金の鉱床がある */
  coinMetal: boolean;
  /** 州に採用した川のセルがある */
  river: boolean;
  npp: number;
}
export interface TechDef {
  id: string;
  name: string;
  /** 起源の年の下限と、伝わる速さの係数 */
  from: number;
  speed: number;
  origin: (s: TechSite) => boolean;
  score: (s: TechSite) => number;
  use: (s: TechSite) => boolean;
  originText: string;
  useText: string;
}
const C = TS_COND;
export const TECH_DEFS: readonly (TechDef & { id: TechId })[] = [
  {
    id: 'coin', name: '貨幣鋳造', from: 1300, speed: 1,
    origin: (s) => s.state && s.settled && s.coinMetal && s.traffic >= C.originTraffic, score: (s) => s.traffic,
    use: (s) => s.state && s.settled && s.traffic >= C.coinTraffic,
    originText: `銅か金の鉱床を領内に持つ国の、交易の通行量 ${C.originTraffic} 以上の州`, useText: `国の領内で、交易の通行量 ${C.coinTraffic} 以上`,
  },
  {
    id: 'mill', name: '水車', from: 1700, speed: 1.2,
    origin: (s) => s.state && s.settled && s.river && s.population >= C.millPop, score: (s) => s.population,
    use: (s) => s.settled && s.river,
    originText: `川があり、人口 ${C.millPop / 1e4} 万人以上の国の州`, useText: '川がある',
  },
  {
    id: 'paper', name: '製紙', from: 1900, speed: 0.8,
    origin: (s) => s.state && s.literate && s.traffic >= C.originTraffic && s.npp >= C.paperNpp, score: (s) => s.traffic,
    use: (s) => s.state && s.literate,
    originText: `文字記録を持つ民族の、交易の通行量 ${C.originTraffic} 以上・植物の生産量 ${C.paperNpp} g/m²/年以上の国の州`, useText: '国の領内で、住む民族が文字記録を持つ',
  },
];
export const techName = (id: string) => TECH_DEFS.find((d) => d.id === id)?.name ?? id;

export type TechRoute = 'own' | 'settle' | 'trade' | 'move' | 'rule' | 'near';
export const TECH_ROUTES: readonly TechRoute[] = ['own', 'settle', 'trade', 'move', 'rule', 'near'];
export const TECH_ROUTE_NAME: Record<TechRoute, string> = {
  own: '独自に始まった', settle: '入植とともに', trade: '交易路を通じて', move: '人の移動とともに', rule: '同じ国の支配の下で', near: '隣り合う州から',
};
export interface SpreadParts { trade: number; move: number; rule: number; near: number }
const PART_ORDER = ['trade', 'move', 'rule', 'near'] as const;

export interface TechArrival {
  province: number;
  tech: string;
  /** 到達年（10 年ごとの記録の年）。届かなければ Infinity */
  year: number;
  /** 経路の種類。届いていなければ null */
  route: TechRoute | null;
  /** 起点の州（起源・届いていないときは −1） */
  from: number;
  /** 起点からの進みの内訳（和が 1 以上で到達。起源・入植はすべて 0） */
  parts: SpreadParts;
  /** 起点から進み始めた年（起源・入植は到達年と同じ。届いていなければ Infinity） */
  since: number;
  /** 起点の州と敵対して遅れた年数 */
  hostile: number;
}

/** 区間の速さの入力（(3)） */
export interface SpreadStep {
  /** その年に使える陸・近海の隣接の障壁（隣接でなければ null） */
  barrier: number | null;
  sameState: boolean;
  /** 交易網の区間の交易量（区間がなければ 0）と水運か */
  flow: number;
  water: boolean;
  /** 10 年に移った人 / 受け手の人口 */
  moved: number;
  hostile: boolean;
  literate: boolean;
  /** 受け手の民: none = 農耕の民がいない / unfit = 使えない / fit = 使える */
  receiver: 'none' | 'unfit' | 'fit';
}
/** (3) の 10 年の進みを経路の種類ごとに分けて返す（和が Δ） */
export function spreadStep(x: SpreadStep, speed: number, km: number, k: SpreadParams = TS): SpreadParts {
  if (x.receiver === 'none') return { trade: 0, move: 0, rule: 0, near: 0 };
  const open = x.barrier === null ? 0 : Math.max(0, 1 - x.barrier);
  const m = speed * (x.literate ? k.literate : 1) * (x.receiver === 'fit' ? 1 : k.unfit), way = m * (x.hostile ? k.hostile : 1) * HISTORY_STEP / km;
  return {
    trade: way * k.trade * x.flow * (x.water ? k.water : 1),
    move: m * k.move * Math.min(1, x.moved / k.moveFull),
    rule: x.sameState ? way * k.rule * open : 0,
    near: way * k.near * open,
  };
}
export const partSum = (p: SpreadParts) => p.trade + p.move + p.rule + p.near;

const kmBetween = (a: number, b: number) => 6371 * getGrid().angle(a, b);
const pairKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);

interface Edge { from: number; to: number; km: number; link: ProvinceLink | null }
interface Base {
  edges: Edge[];
  /** 起点 * n + 受け手 → 区間の番号 */
  index: Map<number, number>;
  group: Int32Array;
  river: boolean[];
  metal: boolean[];
  /** 良い港（湾に囲まれるか、可航の川に通じる河口港）・可航の川の水系 */
  port: boolean[];
  nav: Set<number>[];
}
const baseCache = new WeakMap<History, { n: number; b: Base }>();
function baseOf(h: History): Base {
  const hit = baseCache.get(h);
  if (hit && hit.n === h.trade.length) return hit.b;
  const P = h.map.provinces, n = P.length, edges: Edge[] = [], index = new Map<number, number>();
  const add = (from: number, to: number, link: ProvinceLink | null) => {
    if (index.has(from * n + to)) return;
    index.set(from * n + to, edges.length);
    edges.push({ from, to, km: Math.max(1, kmBetween(P[from].center, P[to].center)), link });
  };
  // 州の区切りの隣接（陸・近海）に、交易網にだけ出る区間（外洋の航路）を足す
  for (const p of P) for (const l of p.links) if (l.ocean === undefined) add(p.id, l.to, l);
  for (const t of h.trade) for (const e of t.edges) { add(e.a, e.b, null); add(e.b, e.a, null); }
  const b: Base = {
    edges, index, group: h.landGroup ?? linkComponents(P),
    river: P.map((p) => p.cells.some((c) => waterKind(h.world, c) === 'river')),
    metal: P.map((p) => p.resources.includes('copper') || p.resources.includes('gold')),
    port: P.map((p) => { const g = portGrade(h.world, p); return !!g && (g.bay === 'enclosed' || g.mouth === 'navigable'); }),
    nav: P.map((p) => new Set(provinceRivers(h.world, p).filter((r) => r.navHere.length > 0).map((r) => r.nav.system))),
  };
  baseCache.set(h, { n: h.trade.length, b });
  return b;
}

/** その年の全州の条件の値 */
export function techSites(h: History, s: Snapshot): TechSite[] {
  const b = baseOf(h), traffic = tradeAt(h, s.year).traffic, metal = new Set<number>();
  s.owner.forEach((o, i) => { if (o >= 0 && b.metal[i]) metal.add(o); });
  return h.map.provinces.map((_, i) => ({
    state: s.owner[i] >= 0, settled: s.culture[i] >= 0 && s.population[i] > 0, literate: s.culture[i] >= 0 && recordStartOf(h, s.culture[i]) <= s.year,
    traffic: traffic[i] ?? 0, population: s.population[i], coinMetal: metal.has(s.owner[i]), river: b.river[i], npp: provinceEnv(h, i).npp,
  }));
}

/** 交易網の区間が水運か（(3) の水運と同じ判定: 両端に良い港がある海路、または同じ水系の可航の川でつながる） */
export function edgeByWater(h: History, e: { a: number; b: number; sea: boolean }): boolean {
  const b = baseOf(h);
  return e.sea ? b.port[e.a] && b.port[e.b] : [...b.nav[e.a]].some((x) => b.nav[e.b].has(x));
}

/** 国の組（番号の小さい方:大きい方）→ 戦った年の一覧（戦争の記録の攻撃側・防衛側） */
export function warYears(h: History): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const e of h.events) if (e.kind === 'war' && e.roles) {
    const k = pairKey(e.roles.attacker, e.roles.defender);
    (out.get(k) ?? out.set(k, []).get(k)!).push(e.year);
  }
  return out;
}

const cache = new WeakMap<History, { n: number; r: Record<TechId, TechArrival[]> }>();

/** 全州の到達年と経路（既定の 3 技術・既定の係数） */
export function techArrivals(h: History): Record<TechId, TechArrival[]> {
  const hit = cache.get(h);
  if (hit && hit.n === h.snapshots.length) return hit.r;
  const r = spreadTech(h, TECH_DEFS) as Record<TechId, TechArrival[]>;
  cache.set(h, { n: h.snapshots.length, r });
  return r;
}

/** (1)〜(5) を記録の年の順に解く。defs・k は測定・試験用に差し替えられる（控えには入れない） */
export function spreadTech(h: History, defs: readonly TechDef[], k: SpreadParams = TS): Record<string, TechArrival[]> {
  const b = baseOf(h), P = h.map.provinces, n = P.length, E = b.edges.length;
  const wars = warYears(h);
  const settle = new Map<number, { from: number; to: number }[]>();
  const addSettle = (year: number, from: number, to: number) => { (settle.get(year) ?? settle.set(year, []).get(year)!).push({ from, to }); };
  for (const o of h.farmingOrigins ?? []) if (o.from >= 0) addSettle(o.year, o.from, o.province);
  for (const r of h.oceanRoutes ?? []) for (const c of r.colonies) addSettle(c.year, r.from, c.province);
  const turnOf = new Map((h.migrationTurns ?? []).map((t) => [t.year, t]));
  const groups = [...new Set(b.group)].sort((x, y) => x - y);
  const st = defs.map((d) => ({
    d, prog: PART_ORDER.map(() => new Float64Array(E)), since: new Float64Array(E).fill(Infinity), hostile: new Float64Array(E),
    out: P.map((_, i): TechArrival => ({ province: i, tech: d.id, year: Infinity, route: null, from: -1, parts: { trade: 0, move: 0, rule: 0, near: 0 }, since: Infinity, hostile: 0 })),
  }));
  const first = Math.min(...defs.map((d) => d.from));
  let epoch: unknown = null, flow = new Float64Array(E), water = new Uint8Array(E);
  for (const s of h.snapshots) {
    const y = s.year;
    if (y < first) continue;
    const tr = tradeAt(h, y);
    if (tr !== epoch) {
      epoch = tr; flow = new Float64Array(E); water = new Uint8Array(E);
      for (const e of tr.edges) for (const [a, c] of [[e.a, e.b], [e.b, e.a]] as const) {
        const q = b.index.get(a * n + c)!;
        flow[q] = e.flow;
        water[q] = edgeByWater(h, e) ? 1 : 0;
      }
    }
    const moved = new Float64Array(E), t = turnOf.get(y);
    if (t) for (let q = t.first; q < t.first + t.count; q++) { const m = h.migrations![q], e = b.index.get(m.from * n + m.to); if (e !== undefined) moved[e] += m.amount; }
    const sites = techSites(h, s);
    const hot = new Set([...wars].filter(([, ys]) => ys.some((w) => w <= y && w > y - k.hostileYears)).map(([key]) => key));
    for (const x of st) {
      if (y < x.d.from) continue;
      const had = (j: number) => x.out[j].year < y;
      for (const c of settle.get(y) ?? []) if (had(c.from) && x.out[c.to].year === Infinity) Object.assign(x.out[c.to], { year: y, route: 'settle', from: c.from, since: y });
      const best = new Map<number, { q: number; sum: number }>();
      for (let q = 0; q < E; q++) {
        const e = b.edges[q];
        if (x.out[e.to].year < Infinity || !had(e.from)) continue;
        const oi = s.owner[e.to], oj = s.owner[e.from], site = sites[e.to];
        const hostile = oi >= 0 && oj >= 0 && oi !== oj && hot.has(pairKey(oi, oj));
        const v = spreadStep({
          barrier: e.link && linkOpenAt(e.link, y) ? e.link.barrier : null, sameState: oi >= 0 && oi === oj, flow: flow[q], water: water[q] === 1,
          moved: site.population > 0 ? moved[q] / site.population : 0, hostile, literate: site.literate && sites[e.from].literate,
          receiver: !site.settled ? 'none' : x.d.use(site) ? 'fit' : 'unfit',
        }, x.d.speed, e.km, k);
        if (partSum(v) <= 0) continue;
        if (x.since[q] === Infinity) x.since[q] = y;
        if (hostile) x.hostile[q] += HISTORY_STEP;
        let sum = 0;
        PART_ORDER.forEach((key, m) => { x.prog[m][q] += v[key]; sum += x.prog[m][q]; });
        const cur = best.get(e.to);
        if (sum >= 1 && (!cur || sum > cur.sum || (sum === cur.sum && e.from < b.edges[cur.q].from))) best.set(e.to, { q, sum });
      }
      for (const [i, { q }] of best) {
        const parts = Object.fromEntries(PART_ORDER.map((key, m) => [key, x.prog[m][q]])) as unknown as SpreadParts;
        const route = PART_ORDER.reduce((m, key) => (parts[key] > parts[m] ? key : m), PART_ORDER[0] as (typeof PART_ORDER)[number]);
        Object.assign(x.out[i], { year: y, route, from: b.edges[q].from, parts, since: x.since[q], hostile: x.hostile[q] });
      }
      const known = new Set<number>();
      x.out.forEach((a, i) => { if (a.year < Infinity) known.add(b.group[i]); });
      for (const g of groups) if (!known.has(g)) {
        let at = -1;
        for (let i = 0; i < n; i++) if (b.group[i] === g && x.d.origin(sites[i]) && (at < 0 || x.d.score(sites[i]) > x.d.score(sites[at]))) at = i;
        if (at >= 0) Object.assign(x.out[at], { year: y, route: 'own', since: y });
      }
    }
  }
  return Object.fromEntries(st.map((x) => [x.d.id, x.out]));
}

/** 起源地から順に、州 i までの経路（起点を辿る） */
export function techPath(arr: readonly TechArrival[], i: number): number[] {
  const out: number[] = [];
  for (let j = i; j >= 0 && arr[j].year < Infinity && out.length <= arr.length; j = arr[j].from) out.unshift(j);
  return out;
}

/** unborn = 世界のどこにもまだない / none = 領内に届いていない / unused = 届いたが使う条件に合わない / some・wide = 使う州の人口の割合 */
export type TechState = 'unborn' | 'none' | 'unused' | 'some' | 'wide';
export const TECH_STATE_NAME: Record<TechState, string> = { unborn: '世界にまだない', none: '届いていない', unused: '届いたが使えない', some: '一部で使う', wide: '広く使う' };

export interface NationTechItem {
  tech: TechId;
  state: TechState;
  /** 届いた州の数・使っている州の数・使っている州の人口の割合 */
  reached: number;
  used: number;
  share: number;
  /** 世界の人口のうち、使っている州の割合 */
  world: number;
  /** 今の領土で最も早く届いた州（同じ年なら番号の小さい州）と、その経路 */
  first: TechArrival | null;
  path: number[];
  routes: Record<TechRoute, number>;
  /** 起点と敵対して遅れた州の数 */
  delayed: number;
}
export interface NationTech { id: number; year: number; provinces: number[]; capital: number; items: NationTechItem[] }

/** 国 id の年 y の技術の広がり。その年に国がなければ null */
export function nationTech(h: History, id: number, year: number): NationTech | null {
  const s = snapshotAt(h, year);
  if (!(id >= 0 && id < s.capital.length && s.capital[id] >= 0)) return null;
  const mine: number[] = [];
  s.owner.forEach((o, i) => { if (o === id) mine.push(i); });
  const all = techArrivals(h), sites = techSites(h, s);
  const popOf = (xs: readonly number[]) => xs.reduce((a, i) => a + s.population[i], 0);
  const every = sites.map((_, i) => i), total = popOf(mine), world = popOf(every);
  return {
    id, year: s.year, provinces: mine, capital: s.capital[id],
    items: TECH_DEFS.map((d): NationTechItem => {
      const arr = all[d.id], uses = (i: number) => arr[i].year <= s.year && d.use(sites[i]);
      const reached = mine.filter((i) => arr[i].year <= s.year), used = reached.filter(uses), share = total > 0 ? popOf(used) / total : 0;
      const first = reached.reduce<TechArrival | null>((m, i) => (!m || arr[i].year < m.year ? arr[i] : m), null);
      return {
        tech: d.id, reached: reached.length, used: used.length, share, world: world > 0 ? popOf(every.filter(uses)) / world : 0,
        state: used.length ? (share >= TS_WIDE ? 'wide' : 'some') : reached.length ? 'unused' : arr.some((a) => a.year <= s.year) ? 'none' : 'unborn',
        first, path: first ? techPath(arr, first.province) : [],
        routes: Object.fromEntries(TECH_ROUTES.map((r) => [r, reached.filter((i) => arr[i].route === r).length])) as Record<TechRoute, number>,
        delayed: reached.filter((i) => arr[i].hostile > 0).length,
      };
    }),
  };
}

export const TS_ASSUMPTIONS = `速さ [km/年] は隣 ${TS.near}・同じ国 ${TS.rule}・交易 ${TS.trade} × 交易量。人の移動は、受け手の人口の ${TS.moveFull * 100}% 以上が移った 10 年ごとに道のりの ${TS.move * 100}%。`
  + `水運の交易 ×${TS.water}、両方に文字記録 ×${TS.literate}、${TS.hostileYears} 年以内に戦った国の境 ×${TS.hostile}、使えない州 ×${TS.unfit}。`
  + TECH_DEFS.map((d) => `${d.name}は ${d.from} 年以降・速さ ×${d.speed}`).join('、') + `。「広く」の境目は人口の ${TS_WIDE * 100}%`;
export const TS_NOTE = '技術の起源・到達年・経路は、記録から仮置きの規則で推定した表示専用の値で、歴史の計算（生産・富・戦力・特産）には使っていない。技術の始まりや伝来を出来事として記録したものではない';
export const TS_COMPUTED = `歴史の計算（計算済み）: 製鉄は ${IRON_START} 年に世界で一斉に使えるようになる決まりで、農法の改良と統治の届く範囲も年で伸びる。どれも起源の地や、国ごとの届く年の差はない`;

const pct = (v: number) => { const p = v * 100; return p > 0 && p < 1 ? '1% 未満' : p < 100 && p > 99 ? '99% 以上' : `${p.toFixed(0)}%`; };

/** 表示の文: 見出し・推定の文・計算済みの文・各段の値と注記 */
export function techText(h: History, c: NationTech): { label: string; text: string; computed: string[]; notes: string[] } {
  const place = (i: number) => regionLabelOf(h, i);
  const on = c.items.filter((x) => x.used > 0);
  const culture = snapshotAt(h, c.year).culture[c.capital], rec = culture >= 0 ? literacy(h).origins[culture] : null;
  const crafts = (['silk', 'porcelain'] as const).map((id) => {
    const from = Math.min(...c.provinces.map((i) => provinceAvailableFrom(h, id)[i]));
    return `${specialtyName(id)}の技術は${from <= c.year ? `今の領土に ${Math.round(from)} 年ごろ` : '今の領土に届いていない'}`;
  });
  return {
    label: `${c.items.map((x) => `${techName(x.tech)} ${TECH_STATE_NAME[x.state]}`).join('・')}（推定）`,
    text: `${c.year} 年に使う州の人口の割合（推定）: ${on.length ? on.map((x) => `${techName(x.tech)} ${pct(x.share)}（世界 ${pct(x.world)}）`).join('・') : 'どの技術も使っていない'}`,
    computed: [TS_COMPUTED],
    notes: [
      ...c.items.filter((x) => x.first).map((x) => {
        const f = x.first!, o = x.path[0];
        const way = f.route === 'own' ? `${place(f.province)}で ${f.year} 年ごろに独自に始まった`
          : `最も早いのは${place(f.province)}の ${f.year} 年ごろ、${TECH_ROUTE_NAME[f.route!]}（起点 ${place(f.from)}。${techArrivals(h)[x.tech][o].year} 年ごろに${place(o)}で始まり、${x.path.length - 1} 区間）`;
        return `${techName(x.tech)}（推定）: ${way}。届いた ${x.reached} / ${c.provinces.length} 州の経路: ${TECH_ROUTES.filter((r) => x.routes[r]).map((r) => `${TECH_ROUTE_NAME[r]} ${x.routes[r]}`).join('・')}`
          + (x.delayed ? `。うち ${x.delayed} 州は、起点の国と戦った後の年に伝わりが遅れた` : '');
      }),
      `ほかの推定（別の仕組みの値をそのまま引く）: 首都の民族の文字記録は${rec && rec.year <= c.year ? ` ${rec.year} 年に始まる（${RECORD_ORIGIN_LABEL[rec.kind]}）` : 'まだない'}。${crafts.join('、')}`,
      `使う条件: ${TECH_DEFS.map((d) => `${d.name} = ${d.useText}`).join('、')}`,
      `始まる条件: ${TECH_DEFS.map((d) => `${d.name} = ${d.originText}`).join('、')}。陸と近海でつながる土地ごとに、まだどこにもないときだけ独自に始まる`,
      '到達年は、隣の州との隣接・同じ国・交易網・人の移動の記録から 10 年ごとに進みを足して決めた。戦った国との境は遅れ、回り道が早ければそちらから届く。農耕の民のいない州は通り抜けない',
      `係数（仮置き）: ${TS_ASSUMPTIONS}`,
      TS_NOTE,
    ],
  };
}
