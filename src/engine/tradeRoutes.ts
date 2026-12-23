// 次の作業 38 周目（docs/fix-report.md 次の作業 38 周目）: 交易の道の中継地（補給できる州）と、最近戦った国の領内を避ける道の推定（読み取り関数）。
// 表示・試験・監査が同じ関数を使う。歴史の計算・乱数・保存には使わない。
//
// 計算があるもの: 交易網の区間と交易量（50 年ごと）、塩の輸送の経路、外洋の航路の日数、州の持ち主、戦争の記録。
// 計算がないもの: 隊商・船の 1 回ごとの移動、寄港・補給・通行の許しや通行税、領海、国と国の間の道のり（交易網の記録は区間だけで、両端の都市は残らない）。
// ここで出す道は、35 周目（特産の輸出）・36 周目（運ぶ手間）が日数を測ったのと同じ網の、同じ最短の道（goodsShare.ts tradeNet）。道を引き直さないので、値段・輸出と日数が一致する。
//
// 式（年 y、国 a から国 b への道 = 州の列 v0 … vk。v0 は a の州、vk は最初に着く b の州、途中は a・b 以外の州）:
//   (1) 直の道 = 運ぶ手間の日数が最短の道。避ける道 = a と hostileYears 年以内に戦った国の領内を通らない道のうち最短
//   (2) 区分: foe = b と最近戦った / clear = 直の道が、最近戦った国の領内を通らない / detour = 通るが、避ける道がある / cut = 通り、交易網の上では避ける道がない
//   (3) 補給できる州 = 農耕か牧畜の民がいて、人口密度 ≥ density で、乾燥地なら水源の根拠がある州
//   (4) 区間の道のりの日数 = 州の隣接の移動日数（運ぶ手間の倍率を掛ける前の値）。外洋の航路は往路・復路の帆走の日数
//   (5) 途切れ L: 出発で 0。陸の区間は両側の州に、州の大きさ √(セル数) の比で日数を分ける。補給できない州で過ごす分だけ 日数 / landDays を足し、補給できる州に入れば 0 に戻す。
//       海の区間は、日数 / seaDays（外洋は、発見の時の航続日数）を足し、着いた州が補給できれば 0 に戻す
//   (6) 道の途切れ = L の最大。1 を超えれば「補給が途切れる」。中継地の候補 = 途中の州のうち補給できるもの
import { snapshotAt, tradeAt, regionLabelOf, type History, type Snapshot } from './history';
import { aridWithoutWater, staticSuitability } from './citySuitability';
import { tradeNet, type TradeNet } from './goodsShare';
import { portGrade, provinceRivers } from './navigation';
import { getGrid } from './sphere';
import { TS } from './techSpread';

/** 係数はすべて仮置き（史料との照合なし）。hostileYears・water は 34・35 周目と同じ値 */
export const RT = {
  hostileYears: TS.hostileYears, water: TS.water,
  /** 補給できるとみなす人口密度 [人/km²] */
  density: 1,
  /** 補給なしで進める陸・近海の日数 */
  landDays: 10, seaDays: 20,
} as const;
export type RouteParams = { [K in keyof typeof RT]: number };

export interface RouteLeg { from: number; to: number; mode: 'land' | 'sea' | 'ocean'; /** (4) */ days: number; /** 国境の種類（陸だけ） */ kind: string; /** 外洋の航路の航続日数 */ range: number }
export type RelayKind = 'port' | 'shore' | 'river' | 'pass' | 'oasis' | 'inland';
export const RELAY_KINDS: readonly RelayKind[] = ['port', 'shore', 'river', 'pass', 'oasis', 'inland'];
export const RELAY_NAME: Record<RelayKind, string> = { port: '港に向く岸', shore: '港の条件の弱い岸', river: '船で遡れる川の岸', pass: '山越えの手前', oasis: '乾いた土地の水場', inland: '内陸の人里' };
export interface Gap { load: number; /** 途切れが最大になった所までの、陸・近海・外洋の日数 */ land: number; sea: number; ocean: number }
export interface TradeRoute {
  path: number[];
  legs: RouteLeg[];
  /** 運ぶ手間の日数（35・36 周目の日数と同じ値）と、道のりの日数 */
  haul: number;
  travel: number;
  /** 途中の州の持ち主（通る順。−1 = どの国でもない土地） */
  through: number[];
  /** 途中の州のうち補給できるもの */
  relays: { province: number; kind: RelayKind }[];
  gap: Gap;
  thin: boolean;
}
export type RouteState = 'foe' | 'clear' | 'detour' | 'cut';
export interface NationRoute {
  other: number;
  state: RouteState;
  direct: TradeRoute;
  /** 避ける道（clear なら直の道と同じ）。foe・cut は null */
  open: TradeRoute | null;
}

const netCache = new WeakMap<History, Map<string, TradeNet>>();
/** 道の網（年と係数ごとの控え）。交易路の依存の評価（nationDeps.ts）も同じ網を使う */
export const netOf = (h: History, s: Snapshot, p: RouteParams): TradeNet => {
  const m = netCache.get(h) ?? netCache.set(h, new Map()).get(h)!, key = `${s.year}:${p.hostileYears}:${p.water}:${h.events.length}`;
  return m.get(key) ?? m.set(key, tradeNet(h, s.year, Array.from(s.capital).flatMap((c, id) => (c >= 0 ? [id] : [])), p)).get(key)!;
};

/** (3) */
export const canSupply = (h: History, s: Snapshot, i: number, p: RouteParams = RT): boolean =>
  s.culture[i] >= 0 && s.population[i] / h.map.provinces[i].areaKm2 >= p.density && !aridWithoutWater(h.world, h.map, i);

/** 交易網の区間 a → b の道のり */
function legOf(h: History, year: number, a: number, b: number): RouteLeg {
  const e = tradeAt(h, year).edges.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a))!;
  if (e.ocean !== undefined) {
    const r = h.oceanRoutes![e.ocean], out = a === r.from, c = r.colonies.find((x) => x.province === (out ? b : a));
    return { from: a, to: b, mode: 'ocean', days: out ? c?.outDays ?? r.outDays : c?.backDays ?? r.backDays, kind: 'sea', range: r.range };
  }
  const l = h.map.provinces[a].links.find((x) => x.to === b && x.ocean === undefined)!;
  return { from: a, to: b, mode: l.kind === 'sea' ? 'sea' : 'land', days: l.cost, kind: l.kind, range: 0 };
}

/** (5) の核。share = 陸の区間の日数のうち、出る側の州で過ごす割合 */
export function supplyGap(legs: readonly (Pick<RouteLeg, 'mode' | 'days' | 'range'> & { share: number })[], feeds: readonly boolean[], p: Pick<RouteParams, 'landDays' | 'seaDays'> = RT): Gap {
  const none: Gap = { load: 0, land: 0, sea: 0, ocean: 0 };
  let now = none, worst = none;
  const add = (days: number, limit: number, mode: RouteLeg['mode']) => { now = { ...now, load: now.load + days / limit, [mode]: now[mode] + days }; if (now.load > worst.load) worst = now; };
  const rest = () => { now = none; };
  legs.forEach((l, k) => {
    if (l.mode === 'land') {
      const out = l.days * l.share, into = l.days - out;
      if (!feeds[k]) add(out, p.landDays, 'land');
      if (feeds[k + 1]) rest(); else add(into, p.landDays, 'land');
    } else {
      add(l.days, l.mode === 'ocean' ? l.range : p.seaDays, l.mode);
      if (feeds[k + 1]) rest();
    }
  });
  return worst;
}

const kindCache = new WeakMap<History, Map<number, { port: boolean; river: boolean; arid: boolean }>>();
function siteOf(h: History, i: number) {
  const m = kindCache.get(h) ?? kindCache.set(h, new Map()).get(h)!, hit = m.get(i);
  if (hit) return hit;
  const P = h.map.provinces[i], g = portGrade(h.world, P);
  const x = { port: !!g && (g.bay === 'enclosed' || g.mouth === 'navigable'), river: provinceRivers(h.world, P).some((r) => r.navHere.length > 0), arid: staticSuitability(h.world, h.map)[i].arid };
  m.set(i, x);
  return x;
}
/** 中継地の候補の種類: 前後の区間に海があれば岸、なければ 川 → 山越え → 水場 → 人里 の順に当てはまるもの */
function relayKind(h: History, i: number, before: RouteLeg, after: RouteLeg): RelayKind {
  const x = siteOf(h, i);
  if (before.mode !== 'land' || after.mode !== 'land') return x.port ? 'port' : 'shore';
  return x.river ? 'river' : before.kind === 'mountain' || after.kind === 'mountain' ? 'pass' : x.arid ? 'oasis' : 'inland';
}

function routeOf(h: History, s: Snapshot, w: ReturnType<TradeNet['walk']>, other: number, p: RouteParams): TradeRoute {
  const path: number[] = [], P = h.map.provinces;
  for (let c = w.entry.get(other)!; c >= 0; c = w.prev[c]) path.unshift(c);
  const legs = path.slice(1).map((b, k) => legOf(h, s.year, path[k], b)), feeds = path.map((i) => canSupply(h, s, i, p));
  const size = (i: number) => Math.sqrt(P[i].cells.length);
  const gap = supplyGap(legs.map((l) => ({ ...l, share: size(l.from) / (size(l.from) + size(l.to)) })), feeds, p);
  return {
    path, legs, haul: w.days.get(other)!, travel: legs.reduce((a, l) => a + l.days, 0), through: path.slice(1, -1).map((i) => s.owner[i]),
    relays: path.slice(1, -1).flatMap((i, k) => (feeds[k + 1] ? [{ province: i, kind: relayKind(h, i, legs[k], legs[k + 1]) }] : [])), gap, thin: gap.load > 1,
  };
}

/** 国 id から、交易網で届く国ごとの道（運ぶ手間の短い順）。その年に国がなければ null */
export function nationRoutes(h: History, id: number, year: number, p: RouteParams = RT): NationRoute[] | null {
  const s = snapshotAt(h, year);
  if (!(id >= 0 && id < s.capital.length && s.capital[id] >= 0)) return null;
  const net = netOf(h, s, p), foes = net.foes.get(id)!, any = net.walk(id, new Set()), open = foes.size ? net.walk(id, foes) : any;
  return [...any.days.keys()].map((other): NationRoute => {
    const direct = routeOf(h, s, any, other, p);
    if (foes.has(other)) return { other, state: 'foe', direct, open: null };
    if (!direct.through.some((o) => foes.has(o))) return { other, state: 'clear', direct, open: direct };
    return open.days.has(other) ? { other, state: 'detour', direct, open: routeOf(h, s, open, other, p) } : { other, state: 'cut', direct, open: null };
  }).sort((a, b) => a.direct.haul - b.direct.haul || a.other - b.other);
}
/** 国 id と最近戦った国（その年に残っているもの） */
export const recentFoes = (h: History, id: number, year: number, p: RouteParams = RT): number[] => { const s = snapshotAt(h, year); return [...netOf(h, s, p).foes.get(id) ?? []].filter((o) => s.capital[o] >= 0).sort((a, b) => a - b); };

/** 道が最も多く通る、中継地の候補（避ける道で数える。同じなら交易の通行量の多い方） */
export function nationRelays(h: History, year: number, xs: readonly NationRoute[]): { province: number; kind: RelayKind; routes: number }[] {
  const m = new Map<number, { province: number; kinds: Map<RelayKind, number>; routes: number }>(), traffic = tradeAt(h, snapshotAt(h, year).year).traffic;
  for (const x of xs) for (const r of x.open?.relays ?? []) {
    const e = m.get(r.province) ?? m.set(r.province, { province: r.province, kinds: new Map(), routes: 0 }).get(r.province)!;
    e.routes++; e.kinds.set(r.kind, (e.kinds.get(r.kind) ?? 0) + 1);
  }
  return [...m.values()].map((e) => ({ province: e.province, routes: e.routes, kind: [...e.kinds].sort((a, b) => b[1] - a[1] || RELAY_KINDS.indexOf(a[0]) - RELAY_KINDS.indexOf(b[0]))[0][0] }))
    .sort((a, b) => b.routes - a.routes || traffic[b.province] - traffic[a.province] || a.province - b.province);
}

/**
 * 領海の代理（領海は計算にない）: 近海の区間 a → b の海（6 セル以内。州の海路と同じ広がり方）に、avoid の国の岸に接するセル（約 156 km 以内）を通らない道があるか。
 * 近海の区間でなければ null
 */
export function seaLaneClear(h: History, s: Snapshot, a: number, b: number, avoid: ReadonlySet<number>): boolean | null {
  if (!h.map.provinces[a].links.some((l) => l.to === b && l.kind === 'sea' && l.ocean === undefined)) return null;
  const g = getGrid(), w = h.world, own = h.map.cellProvince, nb = new Int32Array(8), near = (c: number) => Array.from(nb.subarray(0, g.neighbors8(c, nb)));
  const open = (c: number) => w.elevation[c] < 0 && w.climate.temperature[c] > -2 && !near(c).some((j) => own[j] >= 0 && avoid.has(s.owner[own[j]]));
  let front = [...new Set(h.map.provinces[a].cells.flatMap(near))].filter(open);
  const seen = new Set(front);
  for (let d = 1; d <= 6 && front.length; d++) {
    if (front.some((c) => near(c).some((j) => own[j] === b))) return true;
    front = front.flatMap(near).filter((c) => !seen.has(c) && open(c) && (seen.add(c), true));
  }
  return false;
}

/** 塩の輸送（計算済み）のうち、国 id が他国から受け取る量と、最近戦った国の領内を出発・通過する量 [t/年] */
export function saltThroughFoes(h: History, id: number, year: number, p: RouteParams = RT): { tons: number; foe: number } {
  const s = snapshotAt(h, year), foes = new Set(recentFoes(h, id, year, p)), out = { tons: 0, foe: 0 };
  for (const x of tradeAt(h, s.year).salt.shipments ?? []) if (s.owner[x.to] === id && s.owner[x.from] !== id) { out.tons += x.tons; if (x.path.some((i) => foes.has(s.owner[i]))) out.foe += x.tons; }
  return out;
}

/** 感度の確認: 係数を 1 つずつ半分・2 倍にする */
export const ROUTE_VARIANTS: readonly { name: string; p: RouteParams }[] = (Object.keys(RT) as (keyof RouteParams)[]).flatMap((k) => [0.5, 2].map((f) => ({ name: `${k} ×${f}`, p: { ...RT, [k]: RT[k] * f } })));
export interface RouteCounts { reach: number; foe: number; detour: number; cut: number; thin: number }
export const countRoutes = (xs: readonly NationRoute[]): RouteCounts => ({
  reach: xs.length, foe: xs.filter((x) => x.state === 'foe').length, detour: xs.filter((x) => x.state === 'detour').length, cut: xs.filter((x) => x.state === 'cut').length, thin: xs.filter((x) => x.open?.thin).length,
});
/** 係数を振ったときの数の範囲（[最小, 最大]） */
export function routeRanges(h: History, id: number, year: number): Record<keyof RouteCounts, [number, number]> {
  const all = [RT as RouteParams, ...ROUTE_VARIANTS.map((v) => v.p)].map((p) => countRoutes(nationRoutes(h, id, year, p)!));
  return Object.fromEntries((Object.keys(all[0]) as (keyof RouteCounts)[]).map((k) => [k, [Math.min(...all.map((x) => x[k])), Math.max(...all.map((x) => x[k]))]])) as Record<keyof RouteCounts, [number, number]>;
}

export const RT_NOTE = '道と中継地は、交易網の区間と州の記録から仮置きの係数で推定した表示専用の値で、歴史の計算（交易・塩・富・人口・戦争）には使っていない。商人や船の 1 回ごとの移動、寄港や補給、通行の許しや通行税は計算していないので、実際にその道が使われたかどうかは分からない';
export const RT_SEA_NOTE = '領海は計算にない。避けるのは州の領内だけで、最近戦った国の岸の近くの海を通る区間は避けていない';
export const RT_HISTORY_NOTE = '歴史の計算の交易網と塩の輸送は、日数だけで道を決め、戦った国も補給も見ない。塩は交易網の区間に限らず、隣り合う州をたどって運ぶ。この推定の避ける道は、特産の輸出と値段の目安が日数を測った道と同じ';
export const RT_NET_NOTE = '道は交易網の区間（交易量の多いもの）だけをたどる。「道が残らない」は交易網の上でのことで、ほかの隣り合う州を抜ける道があるかは見ていない。通る国と相手の国が互いに戦っているかも見ていない';
export const RT_ASSUMPTIONS = `最近戦った国は ${RT.hostileYears} 年以内。補給できる州は、農耕か牧畜の民がいて 1 km² に ${RT.density} 人以上、乾いた土地なら水源のある州。補給なしで進めるのは陸で ${RT.landDays} 日・近海で ${RT.seaDays} 日まで（外洋は計算済みの航続日数）。水運の区間は運ぶ手間の日数を ${RT.water} で割る`;

const day = (v: number) => (v > 0 && v < 1 ? '1 日未満' : `${Math.round(v)} 日`);
/** 通る土地を、同じ持ち主が続く所をまとめて書く */
function throughText(r: TradeRoute, name: (id: number) => string): string {
  if (!r.through.length) return '間に他の州を挟まない';
  const runs: { o: number; n: number }[] = [];
  for (const o of r.through) if (runs.length && runs[runs.length - 1].o === o) runs[runs.length - 1].n++; else runs.push({ o, n: 1 });
  return `途中の土地は ${runs.slice(0, 6).map((x) => `${x.o < 0 ? 'どの国でもない土地' : name(x.o)} ${x.n} 州`).join(' → ')}${runs.length > 6 ? ` → ほか ${runs.length - 6} か所` : ''}`;
}
/** 1 本の道の文 */
export function routeText(r: TradeRoute, name: (id: number) => string): string {
  const kinds = RELAY_KINDS.map((k) => [k, r.relays.filter((x) => x.kind === k).length] as const).filter((x) => x[1] > 0).map(([k, n]) => `${RELAY_NAME[k]} ${n}`).join('・');
  const gap = r.gap.load > 0 ? `補給が最も長く途切れる所は${([['陸', r.gap.land], ['近海', r.gap.sea], ['外洋', r.gap.ocean]] as const).filter((x) => x[1] > 0).map(([k, v]) => `${k} ${day(v)}`).join('と')}で、補給なしで進める日数の ${r.gap.load.toFixed(2)} 倍` : '補給の途切れる所はない';
  return `道のり 約 ${day(r.travel)}（運ぶ手間では ${day(r.haul)}分）。${throughText(r, name)}。${r.through.length ? `中継地の候補は途中 ${r.through.length} 州のうち ${r.relays.length} 州${kinds ? `（${kinds}）` : ''}。` : ''}${gap}`;
}

/** 隣国のない国の外交の文（次の作業 40 周目）: 隣り合うこと（陸と近海）と、交易網で届くことは別なので、並べて書く。該当の国が年 year になければ null */
export function noNeighborText(h: History, id: number, year: number): string | null {
  const xs = nationRoutes(h, id, year);
  if (!xs) return null;
  return xs.length
    ? `陸と近海で隣り合う国はないが、交易網をたどれば ${xs.length} か国に届く（推定。特色の「交易の道と中継地」）`
    : '陸と近海で隣り合う国はなく、交易網をたどって届く国もない（推定）';
}

const span = ([lo, hi]: [number, number]) => (lo === hi ? `${lo}` : `${lo}〜${hi}`);
/** 数と、係数を振った範囲（動かなければ数だけ） */
const withSpan = (v: number, r: [number, number]) => (r[0] === r[1] ? `${v}` : `${v}（係数しだいで ${span(r)}）`);
/** 国の表示の文。name は国の名前（画面で付け替えた名前を渡せる）。該当の国が年 y になければ null */
export function routesText(h: History, id: number, year: number, name: (id: number) => string = (x) => h.polities[x].name): { state: string; label: string; text: string; computed: string[]; notes: string[] } | null {
  const xs = nationRoutes(h, id, year);
  if (!xs) return null;
  const s = snapshotAt(h, year), y = s.year, c = countRoutes(xs), foes = recentFoes(h, id, y), salt = saltThroughFoes(h, id, y), tons = (v: number) => `${Math.round(v).toLocaleString()} t`;
  const computed = [
    `歴史の記録（計算済み）: ${RT.hostileYears} 年以内に戦い、今も残る国は ${foes.length ? foes.slice(0, 5).map(name).join('・') + (foes.length > 5 ? ` など ${foes.length} か国` : '') : 'ない'}`,
    ...(salt.tons > 0 ? [`歴史の計算（計算済み）: 国の外から届く塩 ${tons(salt.tons)}/年のうち、最近戦った国の領内を出るか通る分は ${salt.foe > 0 && salt.foe < 0.5 ? '1 t 未満' : tons(salt.foe)}/年`] : []),
  ];
  const foot = [`係数（仮置き）: ${RT_ASSUMPTIONS}`, RT_HISTORY_NOTE, RT_NET_NOTE, RT_SEA_NOTE, RT_NOTE];
  if (!xs.length) return { state: 'alone', label: '交易網で届く国がない（推定）', text: `${y} 年の交易網の区間をたどって届く国がないので、道と中継地は出さない（推定）`, computed, notes: foot };
  const range = routeRanges(h, id, y), hubs = nationRelays(h, y, xs), hub = hubs[0], at = (i: number) => `${regionLabelOf(h, i)}・${s.owner[i] < 0 ? 'どの国でもない土地' : name(s.owner[i])}`;
  // 例に挙げる道: 遠回り・道が残らない → 補給が途切れる → 残りの、運ぶ手間の短い順
  const rank = (x: NationRoute) => (x.state === 'detour' || x.state === 'cut' ? 0 : x.open?.thin ? 1 : x.state === 'clear' && x.direct.through.length ? 2 : 3);
  const shown = [...xs].sort((a, b) => rank(a) - rank(b) || a.direct.haul - b.direct.haul || a.other - b.other).slice(0, 3);
  return {
    state: `${c.cut ? 'cut' : c.detour ? 'detour' : 'clear'}:${c.thin ? 'thin' : 'fed'}`,
    label: `交易網で届く国 ${c.reach}・遠回りの可能性 ${withSpan(c.detour, range.detour)}・道が残らない可能性 ${withSpan(c.cut, range.cut)}・補給が途切れる可能性 ${withSpan(c.thin, range.thin)}（推定）`,
    text: `${y} 年に交易網で届く ${c.reach} か国のうち、最近戦った国の領内を避けるとすれば遠回りになるのは ${c.detour}・交易網の上では道が残らないのは ${c.cut} か国、相手そのものと最近戦ったのは ${c.foe} か国。避ける道で補給が途切れる可能性があるのは ${c.thin} か国（推定）`,
    computed,
    notes: [
      `係数を 1 つずつ半分〜2 倍に振ると、遠回り ${span(range.detour)}・道が残らない ${span(range.cut)}・補給が途切れる ${span(range.thin)} か国。補給が途切れるかどうかは、補給なしで進める海の日数の仮置きに大きく左右される`,
      ...(hub ? [`この国の道が最も多く通る中継地の候補: ${RELAY_NAME[hub.kind]}（${at(hub.province)}）、${hub.routes} か国への道`] : ['途中に中継地の候補を挟む道がない']),
      ...shown.map((x) => {
        const lead = `${name(x.other)}への道: `;
        if (x.state === 'foe') return `${lead}相手と最近戦ったので、避ける道は出さない。戦いを見なければ、${routeText(x.direct, name)}`;
        if (x.state === 'cut') return `${lead}交易網の上では、最近戦った国の領内を避ける道が残らない。戦いを見なければ、${routeText(x.direct, name)}`;
        if (x.state === 'detour') return `${lead}避けるとすれば、運ぶ手間は戦いを見ない道の ${(x.open!.haul / x.direct.haul).toFixed(2)} 倍。${routeText(x.open!, name)}`;
        return `${lead}${routeText(x.direct, name)}`;
      }),
      ...foot,
    ],
  };
}
