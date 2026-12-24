// 次の作業 35 周目（docs/fix-report.md 次の作業 35 周目）: 特産の生産量・国内消費量・輸出量と割合の推定（読み取り関数）。表示・試験・監査が同じ関数を使う。
// 歴史の計算・乱数・保存には使わない（生産代理指数・人口・収容力・都市化率・交易網・戦争の記録・塩の収支・魔石の採掘量から読むだけ）。
//
// 式（年 y。i = 州、A・B = 国、k = 産物、G = 代わりになる産物の組。量はすべて 1 年あたり）:
//   (1) 使う人 u_i  = 住民 × (都市の割合 + (1 − 都市の割合) × 農村の重み)    住民は人。食べ物でない産物は人 + 魔族
//   (2) 必要な量    = 1 人の必要量 × u_i。国の値は州の和
//   (3) 生産（穀物） = 1 人の必要量 × 穀作の割合 × 養える人口 × (k の生産代理指数 / 穀物の指数の和)     必要な量も穀作の割合を掛ける
//       生産（ほか） = 世界の必要な量 × (州の k の指数 / 世界の G の指数の和)。働き手の上限と土地の上限で切る
//         働き手: 穀物以外の働き手の和 ≤ 時代の余剰の割合 × 人口。超えたら同じ比で縮める
//         土地  : 環境適性 × 州の面積 × 使う土地の割合 × 単位面積の収量
//   (4) マナをためた食べ物: 魔性生物量が上限を超える州の陸の食べ物は、人は食べられないので魔族だけの別の組にする（穀物は除く。下の GS_FOOD_NOTE）
//   (5) 国の余剰 = max(0, 生産 − 必要な量)。足りない量 = max(0, 必要な量 − 生産)
//   (6) 届く相手 = 交易網を通って行ける国。日数 = 塩・交易と同じ移動コスト（水運の区間は ÷ 水運の係数）。20 年以内に戦った国の領内は通らず、その国には売らない
//       運べる日数 = min(上限, 1 単位の手間 [人日] × 運べる量 [単位/人日])   … 運ぶ手間が作る手間を超える先へは売らない
//   (7) 輸出: 日数の短い組から順に、余剰と足りない量の小さい方を渡す（塩の収支と同じ順の決め方）
//   (8) 輸出の割合 = 輸出 / 生産。国内の割合 = 1 − 輸出の割合。国内 = 必要を満たす分 + 売れ残り（国内で余分に使う・ためる・捨てる分。分けない）
// 塩は歴史の計算の収支（計算済み）、魔石は国の採掘量（計算済み。国の外へ出ない）をそのまま使い、推定しない。
import { HISTORY_STEP, snapshotAt, tradeAt, type History } from './history';
import { inhabitantsAt } from './demonPopulation';
import { DM_MANA_FOOD_MAX } from './domestication';
import { SPECIALTY_LQ, provinceEnv, provinceProductionIndex, provinceSuitability } from './specialties';
import { TS, edgeByWater, warYears } from './techSpread';
import { provinceUrban, urbanSurplusRateAt } from './urbanization';

/** 農村の重み・使う土地の割合・運べる量など（すべて仮置き。出典照合なし） */
export const GS = {
  /** 都市の住民 1 に対して、農村の住民が使う量（日用・ゆとり・ぜいたく） */
  basic: 1, comfort: 0.3, luxury: 0.02,
  /** 州の面積のうち、その産物に回せる土地（畑・草地や森） */
  field: 0.05, range: 0.5,
  /** 働き手 1 人が 1 年に働く日数・1 人日で 1 日の道のりを運べる量 [kg]・運ぶ日数の上限 */
  workDays: 250, carry: 200, maxDays: 400,
} as const;
export type GoodsParams = { [K in keyof typeof GS]: number };

type Use = 'basic' | 'comfort' | 'luxury';
export interface GoodSpec {
  id: string;
  /** 代わりになる産物の組。同じ組は必要な量を分け合う */
  group: string;
  use: Use;
  /** 都市の住民 1 人が 1 年に使う量（組の合計）と、働き手 1 人が 1 年に作る量 [単位] */
  need: number;
  out: number;
  /** 使う土地の種類と、その土地 1 km² の収量 [単位]。省くと土地の上限なし */
  land?: { kind: 'field' | 'range'; yield: number };
  /** 単位（省くと kg）と 1 単位の重さ [kg] */
  unit?: '頭';
  weight?: number;
  /** eat = 陸の食べ物（マナの多い州の分は魔族だけ）/ fish = 海の食べ物（人だけ）/ demon = マナをためた物で魔族だけ / 省くと人と魔族 */
  who?: 'eat' | 'fish' | 'demon';
}
const field = (y: number) => ({ kind: 'field', yield: y }) as const;
const range = (y: number) => ({ kind: 'range', yield: y }) as const;
const one = (id: string, use: Use, need: number, out: number, x: Partial<GoodSpec> = {}): GoodSpec => ({ id, group: id, use, need, out, ...x });
/** 産物ごとの必要量と手間（すべて仮置きの桁の見積もり。文献の値ではない） */
export const GOOD_SPECS: readonly GoodSpec[] = [
  ...['rice', 'wheat', 'barley', 'rye', 'millet'].map((id) => one(id, 'basic', 250, 1200, { group: 'staple' })),
  ...['cod', 'herring', 'sardine', 'tuna', 'oyster'].map((id) => one(id, 'basic', 10, 2000, { group: 'fish', who: 'fish' })),
  one('wool', 'basic', 2.5, 25, { group: 'fibre', land: range(500) }), one('cotton', 'basic', 2.5, 25, { group: 'fibre', land: field(20_000) }), one('flax', 'basic', 2.5, 25, { group: 'fibre', land: field(40_000) }),
  one('onion', 'basic', 10, 8000, { land: field(1e6), who: 'eat' }), one('date', 'basic', 10, 5000, { land: field(5e5), who: 'eat' }),
  one('grape', 'comfort', 40, 3000, { land: field(3e5), who: 'eat' }), one('olive', 'comfort', 5, 500, { land: field(3e4), who: 'eat' }),
  one('tea', 'comfort', 1, 150, { land: field(5e4), who: 'eat' }), one('citrus', 'comfort', 5, 4000, { land: field(1e6), who: 'eat' }),
  one('sugarcane', 'luxury', 2, 500, { land: field(2e5), who: 'eat' }), one('spice', 'luxury', 0.2, 200, { land: field(8e4), who: 'eat' }),
  one('cheese', 'comfort', 3, 800, { land: range(5000), who: 'eat' }), one('honey', 'comfort', 0.5, 150, { land: range(100), who: 'eat' }),
  one('horse', 'comfort', 0.02, 5, { land: range(2), unit: '頭', weight: 400 }), one('fur', 'comfort', 0.3, 40, { land: range(20) }),
  one('timber', 'basic', 500, 60_000, { land: range(1e5) }), one('pearl', 'luxury', 0.001, 0.5),
  one('copper', 'comfort', 0.2, 150), one('gold', 'luxury', 0.0005, 0.3), one('silver', 'luxury', 0.005, 5), one('iron', 'basic', 1.5, 300), one('tin', 'comfort', 0.02, 100),
  one('coal', 'comfort', 100, 60_000), one('sulfur', 'comfort', 0.05, 500), one('marble', 'luxury', 5, 5000),
  one('ironware', 'basic', 1, 60), one('silk', 'luxury', 0.05, 3, { land: field(500) }), one('porcelain', 'luxury', 1, 400),
  one('manaherb', 'basic', 1, 100, { who: 'demon' }), one('beastparts', 'luxury', 0.1, 20), one('springwater', 'luxury', 1, 5000),
];
export const SALT_GOODS: readonly string[] = ['seasalt', 'rocksalt'];
export const CRYSTAL_GOOD = 'manacrystal';
export const GROUP_NAME: Record<string, string> = { staple: '穀物', fish: '魚介', fibre: '布の繊維' };

/** 1 単位を作る手間 [人日] と、そこまでなら売りに行ける日数（(6)） */
export const workOf = (g: Pick<GoodSpec, 'out'>, p: GoodsParams = GS) => p.workDays / g.out;
export const reachOf = (g: Pick<GoodSpec, 'out' | 'weight'>, p: GoodsParams = GS) => Math.min(p.maxDays, workOf(g, p) * p.carry / (g.weight ?? 1));

/** (5)(7)(8) の核: 1 つの組の国ごとの生産・必要量と、売りに行ける組（日数つき）から、輸出を決める */
export interface Pair { from: number; to: number; days: number }
export interface Sale extends Pair { amount: number }
/** 引き算の誤差で残る量（生産に対する比）。これ以下の余りは余りと数えない */
const DUST = 1e-9;
export function settleTrade(made: readonly number[], need: readonly number[], pairs: readonly Pair[]): { used: number[]; exported: number[]; left: number[]; imported: number[]; short: number[]; sales: Sale[] } {
  const used = made.map((q, a) => Math.min(q, need[a])), left = made.map((q, a) => q - used[a]), short = need.map((q, a) => q - used[a]);
  const exported = made.map(() => 0), imported = made.map(() => 0), sales: Sale[] = [];
  for (const p of [...pairs].sort((x, y) => x.days - y.days || x.from - y.from || x.to - y.to)) {
    const amount = Math.min(left[p.from], short[p.to]);
    if (!(amount > DUST * made[p.from])) continue;
    left[p.from] -= amount; short[p.to] -= amount; exported[p.from] += amount; imported[p.to] += amount;
    sales.push({ ...p, amount });
  }
  return { used, exported, left, imported, short, sales };
}

/** export = 国の外へ出る / none = 作っていない / home = 余りがない / alone = どの国とも交易網でつながらない / hostile = つながる相手が戦った国か、その向こうだけ / far = 運ぶ手間に見合う近さに相手がいない / filled = 届く相手に足りない国がない / sealed = 掘った分が備蓄に入り、国の外へ売っていない（魔石） */
export type GoodState = 'export' | 'none' | 'home' | 'alone' | 'hostile' | 'far' | 'filled' | 'sealed';
export const GOOD_STATE_NAME: Record<GoodState, string> = {
  export: '国の外へも出る', none: '作っていない', home: '自国で使い切る', alone: '交易網でつながる国がない', hostile: 'つながる先が、最近戦った国かその向こうだけ',
  far: '運ぶ手間に見合う近さに国がない', filled: '届く国はどこも足りている', sealed: '備蓄に入り、国の外へ売っていない',
};
export interface GoodShare {
  good: string;
  /** computed = 歴史の計算の値（塩・魔石）/ estimate = この推定 */
  basis: 'computed' | 'estimate';
  unit: 'kg' | '頭' | 'マナ';
  state: GoodState;
  /** 生産 = 必要を満たす分 + 売れ残り + 輸出 */
  made: number;
  used: number;
  left: number;
  exported: number;
  /** 国内の割合 + 輸出の割合 = 1（生産が 0 ならどちらも 0） */
  homeShare: number;
  exportShare: number;
  /** 組の必要な量・輸入・なお足りない量（代わりになる産物の合計。物価の土台） */
  need: number;
  imported: number;
  short: number;
  /** 生産のうち、マナをためていて魔族だけが食べられる分 */
  manaMade: number;
  /** 上限で切らなければ作れた量（働き手・土地の上限が効いたかの確認用） */
  uncapped: number;
  /** 1 単位を作る手間 [人日]（物価の土台。塩・魔石は null） */
  work: number | null;
  /** 売り先の国（多い順。組の輸出を産物の割合で分けた量） */
  buyers: { id: number; days: number; amount: number }[];
}
export interface GoodsYear {
  year: number;
  /** 国の番号の一覧（以下の配列の並び） */
  nations: number[];
  /** 国 → 産物 → 割合 */
  shares: Map<number, Map<string, GoodShare>>;
  /** 国 → 届く国への日数（戦った国を避けた場合・避けない場合） */
  reach: Map<number, { open: Map<number, number>; any: Map<number, number> }>;
  /** 組ごとの収支（人の分と魔族だけの分は別の組。塩と魔石は入らない）。物価の推定（goodsPrice.ts）が読む */
  pools: GoodsPool[];
}
/** 組の収支。配列と sales の from・to は nations の並びの位置 */
export interface GoodsPool extends ReturnType<typeof settleTrade> { key: string; goods: readonly GoodSpec[]; made: number[]; need: number[] }
/** 組の名前の後ろに付く、魔族だけが食べる分の印 */
export const MANA_POOL = '/mana';

const cache = new WeakMap<History, Map<number, GoodsYear>>();
export function goodsAt(h: History, year: number): GoodsYear {
  const s = snapshotAt(h, year);
  let m = cache.get(h);
  if (!m) { m = new Map(); cache.set(h, m); }
  const hit = m.get(s.year) ?? computeGoods(h, s.year);
  m.set(s.year, hit);
  return hit;
}

/** (6) の道の網: 交易網の区間の日数（運ぶ手間の日数）と、最近戦った国の組。道のり・中継地の推定（tradeRoutes.ts）も同じものを使う */
export interface TradeNet {
  next: { to: number; days: number }[][];
  foes: Map<number, Set<number>>;
  /** 国 id の領内から、avoid の国の領内を通らずに行ける国ごとの日数と、州ごとの 1 つ手前の州（出発の州は −1）、国ごとの着いた州 */
  walk: (id: number, avoid: ReadonlySet<number>) => { days: Map<number, number>; prev: Int32Array; entry: Map<number, number> };
}
export function tradeNet(h: History, year: number, nations: readonly number[], p: { hostileYears: number; water: number } = TS): TradeNet {
  const s = snapshotAt(h, year), P = h.map.provinces, n = P.length, next: { to: number; days: number }[][] = P.map(() => []);
  for (const e of tradeAt(h, s.year).edges) {
    const wet = edgeByWater(h, e) ? p.water : 1, r = e.ocean === undefined ? null : h.oceanRoutes![e.ocean];
    for (const [a, b] of [[e.a, e.b], [e.b, e.a]] as const) {
      let cost = Infinity;
      if (r) {
        const out = a === r.from, c = r.colonies.find((x) => x.province === (out ? b : a));
        cost = (out ? c?.outDays ?? r.outDays : c?.backDays ?? r.backDays) * 0.5;
      } else for (const l of P[a].links) if (l.to === b) cost = Math.min(cost, l.kind === 'sea' ? l.cost * 0.5 : l.cost * (1 + 2 * l.barrier));
      if (cost < Infinity) next[a].push({ to: b, days: cost / wet });
    }
  }
  const foes = new Map<number, Set<number>>(nations.map((id) => [id, new Set()]));
  for (const [key, ys] of warYears(h)) if (ys.some((w) => w <= s.year && w > s.year - p.hostileYears)) {
    const [a, b] = key.split(':').map(Number);
    foes.get(a)?.add(b); foes.get(b)?.add(a);
  }
  const walk = (id: number, avoid: ReadonlySet<number>) => {
    const d = new Float64Array(n).fill(Infinity), done = new Uint8Array(n), prev = new Int32Array(n).fill(-1), out = new Map<number, number>(), entry = new Map<number, number>();
    for (let i = 0; i < n; i++) if (s.owner[i] === id) d[i] = 0;
    for (;;) {
      let u = -1;
      for (let i = 0; i < n; i++) if (!done[i] && d[i] < Infinity && (u < 0 || d[i] < d[u])) u = i;
      if (u < 0) break;
      done[u] = 1;
      const o = s.owner[u];
      if (o >= 0 && o !== id && !out.has(o)) { out.set(o, d[u]); entry.set(o, u); }
      for (const e of next[u]) if (!avoid.has(s.owner[e.to]) && d[u] + e.days < d[e.to]) { d[e.to] = d[u] + e.days; prev[e.to] = u; }
    }
    return { days: out, prev, entry };
  };
  return { next, foes, walk };
}

/** (6) 国ごとに、交易網を通って届く国と日数 */
function reaches(h: History, year: number, nations: readonly number[]): GoodsYear['reach'] {
  const { foes, walk } = tradeNet(h, year, nations);
  const none = new Set<number>();
  return new Map(nations.map((id) => { const f = foes.get(id)!, any = walk(id, none).days; return [id, { any, open: f.size ? walk(id, f).days : any }]; }));
}

/** 全部の国の割合を解く。p・specs は測定・試験・感度の確認用に差し替えられる（控えには入れない）。known = 係数によらない、届く国の一覧（解き直しを省く） */
export function computeGoods(h: History, year: number, p: GoodsParams = GS, specs: readonly GoodSpec[] = GOOD_SPECS, known?: GoodsYear['reach']): GoodsYear {
  const s = snapshotAt(h, year), P = h.map.provinces, n = P.length, te = tradeAt(h, s.year);
  const nations: number[] = [];
  for (let id = 0; id < s.capital.length; id++) if (s.capital[id] >= 0) nations.push(id);
  const at = new Map(nations.map((id, a) => [id, a])), own = Array.from(s.owner, (o) => at.get(o) ?? -1);
  const reach = known ?? reaches(h, s.year, nations);
  const urban = P.map((_, i) => provinceUrban(h, i, s.year)), all = inhabitantsAt(h, s.year);
  const mana = P.map((_, i) => provinceEnv(h, i).magicBiomass > DM_MANA_FOOD_MAX);
  // (3) 量: 組（人の分・魔族だけの分）ごとに集める
  interface Pool { key: string; goods: GoodSpec[]; make: Float64Array[]; free: Float64Array[]; need: Float64Array }
  const pools: Pool[] = [];
  const labor = new Float64Array(n);
  const byGroup = new Map<string, GoodSpec[]>();
  for (const g of specs) (byGroup.get(g.group) ?? byGroup.set(g.group, []).get(g.group)!).push(g);
  for (const [group, goods] of byGroup) {
    const g0 = goods[0], idx = goods.map((g) => provinceProductionIndex(h, g.id, s.year));
    if (group === 'staple') {
      const tot = P.map((_, i) => idx.reduce((a, x) => a + x[i], 0)), fed = (i: number) => (tot[i] > 0 ? g0.need * urban[i].grainShare * urban[i].fed : 0);
      const make = idx.map((x) => Float64Array.from(P, (_, i) => (tot[i] > 0 ? fed(i) * x[i] / tot[i] : 0)));
      pools.push({ key: group, goods, make, free: make, need: Float64Array.from(P, (_, i) => (tot[i] > 0 ? g0.need * urban[i].grainShare * s.population[i] : 0)) });
      continue;
    }
    for (const forMana of g0.who === 'eat' ? [false, true] : [g0.who === 'demon']) {
      const inPool = (i: number) => g0.who !== 'eat' || mana[i] === forMana;
      const need = Float64Array.from(P, (_, i) => {
        const people = forMana ? all[i] - s.population[i] : g0.who ? s.population[i] : all[i], u = s.population[i] > 0 ? urban[i].urbanPop / s.population[i] : 0;
        return g0.need * people * (u + (1 - u) * p[g0.use]);
      });
      const world = need.reduce((a, b) => a + b, 0);
      let tot = 0;
      for (const x of idx) for (let i = 0; i < n; i++) if (inPool(i)) tot += x[i];
      const free = idx.map((x) => Float64Array.from(x, (v, i) => (tot > 0 && inPool(i) ? world * v / tot : 0)));
      const make = goods.map((g, k) => {
        const suit = g.land && provinceSuitability(h, g.id);
        return free[k].map((v, i) => (suit ? Math.min(v, suit[i] * P[i].areaKm2 * p[g.land!.kind] * g.land!.yield) : v));
      });
      goods.forEach((g, k) => { for (let i = 0; i < n; i++) labor[i] += make[k][i] / g.out; });
      pools.push({ key: forMana && g0.who === 'eat' ? `${group}${MANA_POOL}` : group, goods, make, free, need });
    }
  }
  const room = urbanSurplusRateAt(s.year), fit = P.map((_, i) => (labor[i] > 0 ? Math.min(1, room * s.population[i] / labor[i]) : 1));
  for (const q of pools) if (q.key !== 'staple') for (const m of q.make) for (let i = 0; i < n; i++) m[i] *= fit[i];
  const byNation = (x: ArrayLike<number>) => { const out = nations.map(() => 0); for (let i = 0; i < n; i++) if (own[i] >= 0) out[own[i]] += x[i]; return out; };
  // (5)〜(8)
  const shares = new Map<number, Map<string, GoodShare>>(nations.map((id) => [id, new Map()]));
  const settled: GoodsPool[] = [];
  const seal = (x: GoodShare) => { x.exportShare = x.made > 0 ? x.exported / x.made : 0; x.homeShare = x.made > 0 ? 1 - x.exportShare : 0; return x; };
  for (const q of pools) {
    const make = q.make.map(byNation), free = q.free.map(byNation), need = byNation(q.need), made = nations.map((_, a) => make.reduce((v, m) => v + m[a], 0));
    const days = reachOf(q.goods[0], p), pairs: Pair[] = [];
    nations.forEach((id, a) => { for (const [to, d] of reach.get(id)!.open) if (d <= days) pairs.push({ from: a, to: at.get(to)!, days: d }); });
    const r = settleTrade(made, need, pairs);
    settled.push({ key: q.key, goods: q.goods, made, need, ...r });
    nations.forEach((id, a) => q.goods.forEach((g, k) => {
      const part = made[a] > 0 ? make[k][a] / made[a] : 0, { open, any } = reach.get(id)!;
      const state: GoodState = !(make[k][a] > 0) ? 'none' : r.exported[a] > 0 ? 'export' : !(r.left[a] > DUST * made[a]) ? 'home' : !any.size ? 'alone' : !open.size ? 'hostile' : ![...open.values()].some((d) => d <= days) ? 'far' : 'filled';
      const x: GoodShare = {
        good: g.id, basis: 'estimate', unit: g.unit ?? 'kg', state, made: make[k][a], used: r.used[a] * part, left: r.left[a] * part, exported: r.exported[a] * part, homeShare: 0, exportShare: 0,
        need: need[a], imported: r.imported[a], short: r.short[a], manaMade: q.key.endsWith(MANA_POOL) || g.who === 'demon' ? make[k][a] : 0, uncapped: free[k][a], work: workOf(g, p),
        buyers: r.sales.filter((v) => v.from === a).map((v) => ({ id: nations[v.to], days: v.days, amount: v.amount * part })).filter((v) => v.amount > 0),
      };
      const old = shares.get(id)!.get(g.id);
      if (!old) { shares.get(id)!.set(g.id, x); return; }
      // 人の分と魔族だけの分を足す（状態は、輸出があれば export、なければ作っている側・余っている側）
      const keep = [old, x].sort((u, v) => rank(v.state) - rank(u.state))[0].state;
      for (const f of ['made', 'used', 'left', 'exported', 'need', 'imported', 'short', 'manaMade', 'uncapped'] as const) old[f] += x[f];
      for (const b of x.buyers) { const o = old.buyers.find((v) => v.id === b.id); if (o) o.amount += b.amount; else old.buyers.push(b); }
      old.state = keep;
    }));
  }
  // 塩（計算済みの収支）: 生産は使った分だけを数える（能力の余りは作らない）
  const salt = te.salt;
  nations.forEach((id, a) => {
    const buyers = new Map<number, { id: number; days: number; amount: number }>();
    let need = 0, short = 0, cap = 0, used = 0, exported = 0, imported = 0;
    for (let i = 0; i < n; i++) if (own[i] === a) { need += salt.demand[i]; short += salt.deficit[i]; cap += salt.prod[i]; used += Math.min(salt.prod[i], salt.demand[i]); }
    for (const x of salt.shipments ?? []) {
      const f = own[x.from] === a, t = own[x.to] === a;
      if (f && t) used += x.tons;
      else if (t) imported += x.tons;
      else if (f) { exported += x.tons; const to = s.owner[x.to], b = buyers.get(to) ?? { id: to, days: salt.days[x.to], amount: 0 }; b.amount += x.tons * 1000; buyers.set(to, b); }
    }
    const made = (used + exported) * 1000;
    for (const good of SALT_GOODS) shares.get(id)!.set(good, {
      good, basis: 'computed', unit: 'kg', state: !(made > 0) ? 'none' : exported > 0 ? 'export' : 'home', made, used: used * 1000, left: 0, exported: exported * 1000, homeShare: 0, exportShare: 0,
      need: need * 1000, imported: imported * 1000, short: short * 1000, manaMade: 0, uncapped: cap * 1000, work: null, buyers: [...buyers.values()],
    });
    // 魔石（版 31）: 売った量のうち、その期間に掘った分までを輸出に数える（それを超える分は、前からの備蓄を出したもの）
    const mined = s.crystalMined[id] ?? 0, deals = s.crystalDeals ?? [], sold = deals.filter((d) => d.from === id), sent = sold.reduce((a, d) => a + d.sent, 0) / HISTORY_STEP, out = Math.min(mined, sent);
    const got = deals.reduce((a, d) => a + (d.to === id ? (d.sent - d.lost) / HISTORY_STEP : 0), 0);
    shares.get(id)!.set(CRYSTAL_GOOD, { good: CRYSTAL_GOOD, basis: 'computed', unit: 'マナ', state: !(mined > 0) ? 'none' : out > 0 ? 'export' : 'sealed', made: mined, used: mined - out, left: 0, exported: out, homeShare: 0, exportShare: 0, need: 0, imported: got, short: 0, manaMade: 0, uncapped: mined, work: null, buyers: out > 0 ? sold.map((d) => ({ id: d.to, days: d.days, amount: d.sent / HISTORY_STEP * out / sent })) : [] });
    for (const x of shares.get(id)!.values()) { seal(x); x.buyers.sort((u, v) => v.amount - u.amount || u.id - v.id); }
  });
  return { year: s.year, nations, shares, reach, pools: settled };
}
const rank = (s: GoodState) => ['none', 'home', 'sealed', 'far', 'hostile', 'alone', 'filled', 'export'].indexOf(s);

/** 国 id の産物 good の割合。その年に国がなければ null */
export const goodShare = (h: History, id: number, year: number, good: string): GoodShare | null => goodsAt(h, year).shares.get(id)?.get(good) ?? null;

/** 割合の表示 [国内, 輸出]。四捨五入しても合計は 100% になり、0 でない側を 0% と書かない */
export function percentPair(exportShare: number): [string, string] {
  if (exportShare > 0 && exportShare < 0.005) return ['99% 以上', '1% 未満'];
  if (exportShare < 1 && exportShare >= 0.995) return ['1% 未満', '99% 以上'];
  const e = Math.round(exportShare * 100);
  return [`${100 - e}%`, `${e}%`];
}
export const num = (v: number) => (v >= 1e8 ? `${(v / 1e8).toFixed(1)} 億` : v >= 1e4 ? `${(v / 1e4).toFixed(1)} 万` : v >= 10 ? v.toFixed(0) : v >= 0.01 ? v.toFixed(2) : v > 0 ? v.toExponential(1) : '0');
export const amountText = (v: number, unit: GoodShare['unit']) => (unit === 'kg' && v >= 1000 ? `${num(v / 1000)} t` : `${num(v)} ${unit}`);

export const GS_NOTE = '生産・国内・輸出の量と割合は、仮置きの必要量と手間から推定した表示専用の値で、歴史の計算（富・交易・人口・戦争）には使っていない。取引を出来事として記録したものではない。物の値段は量の決め方に入れていない（値段の目安は別の推定）';
/** 買い手のない余りの読み方（次の作業 36 周目） */
export const GS_LEFT_NOTE = '生産は、世界の必要な量を割り振った推定上の量。買い手のない余りを、実際に作ったとも、作らずに済ませたとも決めていない';
export const GS_SALT_NOTE = '塩は歴史の計算の収支（計算済み）。岩塩と海塩は分けずに合計で示す。採れる量のうち使わない分は作らないとみなし、生産に数えない。塩の運び方は交易網の相手や戦いの有無を見ない';
export const GS_CRYSTAL_NOTE = '魔石は歴史の計算の採掘量（計算済み）。国ごとの備蓄に入り、余る国は足りない国へ売る。輸出は、送り出した量のうちその 10 年に掘った分までで、前からの備蓄を出した分は含めない（全部の出入りは「魔石の収支」）';
export const GS_FOOD_NOTE = `マナの多い州（魔性生物量が陸の中央値の ${DM_MANA_FOOD_MAX} 倍を超える）の陸の食べ物は、人は食べられないので、魔族だけが食べる分として分けて数える。穀物は、マナをためない種類を育てるとみなして分けない。魔族が普通の食べ物も食べる分は数えない`;
export const GS_ASSUMPTIONS = `農村の住民が使う量は都市の住民の、日用品 ${GS.basic} 倍・ゆとりの品 ${GS.comfort} 倍・ぜいたく品 ${GS.luxury} 倍。使える土地は州の面積の、畑 ${GS.field * 100}%・草地や森 ${GS.range * 100}%（適性を掛ける）。`
  + `働き手は年 ${GS.workDays} 日働き、1 人が 1 日に ${GS.carry} kg を 1 日の道のりだけ運べる。運ぶ手間が作る手間を超える先と、${GS.maxDays} 日より遠い先へは売らない。水運の区間は日数を ${TS.water} で割る。${TS.hostileYears} 年以内に戦った国へは売らず、その領内も通らない`;

/** 表示の文: 見出し（割合）・量の文・注記。画面は計算せずにこれを出す */
export function goodShareText(h: History, x: GoodShare): { label: string; text: string; notes: string[] } {
  const mark = x.basis === 'computed' ? '計算済み' : '推定', q = (v: number) => amountText(v, x.unit);
  if (x.state === 'none') return { label: `生産なし（${mark}）`, text: `この年は${GOOD_STATE_NAME.none}（${mark}）`, notes: [x.basis === 'estimate' ? GS_NOTE : x.good === CRYSTAL_GOOD ? GS_CRYSTAL_NOTE : GS_SALT_NOTE] };
  const [home, out] = percentPair(x.exportShare);
  const text = `${x.basis === 'estimate' ? '推定上の' : ''}生産 ${q(x.made)}/年 = 国内 ${q(x.made - x.exported)}（${home}）+ 輸出 ${q(x.exported)}（${out}）。${GOOD_STATE_NAME[x.state]}（${mark}）`;
  const notes: string[] = [];
  if (x.left > 0) notes.push(`国内の量のうち、必要を満たす分は ${q(x.used)}、買い手のない余り（国内で余分に使う・ためる・捨てる分。内訳は分けない）は ${q(x.left)}`, ...(x.left > DUST * x.made ? [GS_LEFT_NOTE] : []));
  if (x.buyers.length) notes.push(`売り先: ${x.buyers.slice(0, 3).map((b) => `${b.id >= 0 ? h.polities[b.id].name : 'どの国でもない土地'} ${q(b.amount)}（約 ${Math.max(1, Math.round(b.days))} 日）`).join('、')}${x.buyers.length > 3 ? `、ほか ${x.buyers.length - 3} か所` : ''}`);
  if (x.basis === 'computed') return { label: `国内 ${home}・輸出 ${out}（${mark}）`, text, notes: [...notes, x.good === CRYSTAL_GOOD ? GS_CRYSTAL_NOTE : GS_SALT_NOTE] };
  const g = GOOD_SPECS.find((v) => v.id === x.good)!, group = GROUP_NAME[g.group];
  notes.push(`${group ? `${group}の合計で` : ''}国内に必要な量 ${q(x.need)}/年（都市の住民 1 人に ${g.need} ${x.unit}。仮置き）${x.imported > 0 ? `、輸入 ${q(x.imported)}` : ''}${x.short > DUST * x.need ? `、なお足りない ${q(x.short)}` : ''}`);
  notes.push(`1 ${x.unit} を作る手間 ${num(x.work!)} 人日（仮置き）。売りに行けるのは約 ${Math.round(reachOf(g))} 日の道のりまで`);
  if (x.made < x.uncapped * (1 - 1e-6)) notes.push(`働き手か土地の広さの上限で、作る量は ${q(x.uncapped)} から減っている`);
  if (x.manaMade > 0) notes.push(`うち ${q(x.manaMade)} はマナをためていて、人は食べられず、魔族だけが使う`);
  if (g.who === 'eat') notes.push(GS_FOOD_NOTE);
  notes.push(g.group === 'staple' ? '穀物の生産は、州の養える人口（収容力・農法の水準。計算済み）から出した。必要な量も生産も、穀作の割合の分だけを数え、牧畜や漁で暮らす分は入れない' : `生産は、世界の必要な量を州の生産代理指数（環境適性・人口・交易路。特化係数 ${SPECIALTY_LQ} 以上で特産、と同じ指数）で割り振った`);
  notes.push('国の中では自由に行き渡るとみなし、国内の必要を先に満たしてから、近い国の足りない分へ順に売る', `係数（仮置き）: ${GS_ASSUMPTIONS}`, GS_NOTE);
  return { label: `国内 ${home}・輸出 ${out}（${mark}）`, text, notes };
}
