// 次の作業 45 周目（docs/fix-report.md 次の作業 45 周目）: 海の向こうの国・川の上流と下流・交易の道への依存（読み取り関数）。画面・試験・監査が同じ関数を使う。
// 歴史の計算・乱数・保存には使わない（10 年ごとの記録・交易網・塩の輸送・航路と戦争の記録・水文・特産の推定から読むだけ）。
// 一つの点数にはまとめない。係数と区切りはすべて仮置き。
//
// 1. 海の向こうの国 = 首都のある陸地（区画の陸の隣り合いだけでたどれる範囲）が違う国。「海上接続」（道があるか）と「関係の記録」（何があったか）を別に持つ。友好・敵対は判定しない。
// 2. 川の上流と下流（年 y。c = 灌漑できるマス、P = 区画）:
//   (1) 川がなければ失う割合 e_c = 1 − 川のない収容力 / 収容力。川のない収容力 = max(農耕 × 雨だけの水の係数 / 今の水の係数, 牧畜) + 漁労。
//       乾燥気候で湖にも接しないマスは、水源なしの上限（ARID_WATER.dryDensity）でも切る。川が運んだ土の肥えは失わないとみなす
//   (2) 灌漑で養う人口 = 区画の人間 × Σ e_c × 収容力_c / Σ 収容力_c     区画の中の人は収容力に比例して住むとみなす
//   (3) 水の出どころ: 流れに沿って、マスごとに増えた流量をその区画の水と数え、減った流量（浸み込み・蒸発）は混ざった割合のまま減らす。割合の和は 1
//   (4) A 国の水に頼る B 国の人口 = Σ (2) のマスごとの値 × (3) の A 国の割合。マスは 1 つの水系に 1 度だけ入るので、出どころ・国・水系のどれで足しても二重にならない
// 3. 交易の道への依存（区画 v を通り抜けられないと仮定。実際に起きたことではない）:
//   (1) 道 = 交易網の区間をたどる、最近戦った国の領内を通らない最短の道（特産の輸出・中継地の推定と同じ道）。着くだけの相手国の最初の区画は「通り抜ける」に数えない
//   (2) 売り買い = 特産の輸出入の推定を、作る手間 [人日] に直して足したもの。塩（計算済み）は別に出す
//   (3) v から先へ進まない条件で道を引き直す。届かない / 代わりの道がある（追加の日数）/ 売り買いは、さらに運ぶ手間に見合う日数の内か外か に分ける
import { ARID_WATER, farmClimateFactors } from './ecology';
import { faithLabel } from './faithNames';
import { buildGazetteer } from './gazetteer';
import { goodsAt, num, reachOf, workOf, type TradeNet } from './goodsShare';
import { snapshotAt, tradeAt, type History } from './history';
import { linkOpenAt, seaLinkCells } from './provinces';
import { getGrid } from './sphere';
import { RT, nationRoutes, netOf, type RouteParams } from './tradeRoutes';
import { Koppen } from '../types/world';

export type NameOf = (id: number) => string;
const days = (v: number) => (v > 0 && v < 1 ? '1 日未満' : `${Math.round(v)} 日`);
/** 人数。0 でない小さい数を 0 と書かない */
export const people = (v: number) => (v <= 0 ? '0 人' : v < 1 ? '1 人未満' : v >= 1e4 ? `${num(v)}人` : `${Math.round(v)} 人`);
/** 割合。0 でないのに 0%、残りがあるのに 100% と書かない */
export const share = (v: number) => (v > 0 && v < 0.005 ? '1% 未満' : v < 1 && v >= 0.995 ? '99% 以上' : `${Math.round(v * 100)}%`);
const aliveAt = (cap: ArrayLike<number>, id: number) => id >= 0 && id < cap.length && cap[id] >= 0;

// ------------------------------------------------------------------ 1. 海の向こうの国
const massCache = new WeakMap<object, Int32Array>();
/** 区画 → 陸の隣り合いだけでたどれる範囲（陸地）の番号 */
export function landMass(h: Pick<History, 'map'>): Int32Array {
  const hit = massCache.get(h.map);
  if (hit) return hit;
  const P = h.map.provinces, m = new Int32Array(P.length).fill(-1);
  P.forEach((_, s) => {
    if (m[s] >= 0) return;
    m[s] = s;
    for (const q = [s]; q.length;) for (const l of P[q.pop()!].links) if (l.kind !== 'sea' && m[l.to] < 0) { m[l.to] = s; q.push(l.to); }
  });
  massCache.set(h.map, m);
  return m;
}
/** 国 id と陸で接する国 */
export function landNeighbors(h: History, id: number, year: number): Set<number> {
  const o = snapshotAt(h, year).owner, out = new Set<number>();
  h.map.provinces.forEach((p, i) => { if (o[i] === id) for (const l of p.links) if (l.kind !== 'sea' && o[l.to] >= 0 && o[l.to] !== id) out.add(o[l.to]); });
  return out;
}

export interface OceanLink { route: number; /** 航路を見つけた国（植民先なら植民した国） */ by: number; /** 発見の年（植民先なら植民の年） */ year: number; /** この国から相手へ・相手からこの国への帆走の日数 */ there: number; back: number; /** その年の交易網の区間になっているか */ traded: boolean }
export interface OverseasPartner {
  id: number;
  /** 海上接続: 道があるか。仲の良し悪しではない */
  near: { links: number; /** 最も近い海路が渡る海のマス・日数 */ cells: number; days: number } | null;
  ocean: OceanLink[];
  net: { /** 運ぶ手間の日数 */ haul: number; /** 海を渡る区間（外洋を含む）と、そのうち外洋 */ sea: number; ocean: number; /** 途中の他国の数 */ via: number } | null;
  /** 関係の記録 */
  trade: { edges: number; flow: number; /** 塩の受け取り・送り出し [t/年]（計算済み） */ saltIn: number; saltOut: number };
  faith: { mine: number; theirs: number; same: boolean };
  /** 両国がかかわった外洋の記録（到達・漂着・交易の流れ・初接触の人口減少。h.events の番号） */
  contacts: number[];
  wars: { n: number; last: number | null };
  /** 渡った先の領土どうしが陸で接している */
  landTouch: boolean;
  /** 海上接続がある / 関係の記録がある */
  linked: boolean;
  related: boolean;
}
export interface Overseas {
  year: number;
  /** 海上接続か関係の記録のある国（戦争・交易などの記録の多い順ではなく、海上接続のある国を先に、日数の短い順） */
  partners: OverseasPartner[];
  /** 海を隔てているが、どちらもない国 */
  none: number[];
  /** この国の首都のある地域（陸路と近海でつながる区画）の、外洋の初接触による人口の減少の記録 */
  shocks: { year: number; rate: number }[];
}
export function overseas(h: History, id: number, year: number): Overseas | null {
  const s = snapshotAt(h, year), y = s.year;
  if (!aliveAt(s.capital, id)) return null;
  const P = h.map.provinces, mass = landMass(h), home = mass[s.capital[id]], te = tradeAt(h, y), touch = landNeighbors(h, id, y), own = s.owner;
  const routes = new Map((nationRoutes(h, id, y) ?? []).map((r) => [r.other, r.direct]));
  const of = new Map<number, OverseasPartner>();
  const mine = s.religion[s.capital[id]];
  for (let o = 0; o < s.capital.length; o++) if (o !== id && s.capital[o] >= 0 && mass[s.capital[o]] !== home) {
    const theirs = s.religion[s.capital[o]], r = routes.get(o);
    of.set(o, {
      id: o, near: null, ocean: [], net: r ? { haul: r.haul, sea: r.legs.filter((l) => l.mode !== 'land').length, ocean: r.legs.filter((l) => l.mode === 'ocean').length, via: new Set(r.through.filter((x) => x >= 0 && x !== id)).size } : null,
      trade: { edges: 0, flow: 0, saltIn: 0, saltOut: 0 }, faith: { mine, theirs, same: mine >= 0 && mine === theirs }, contacts: [], wars: { n: 0, last: null }, landTouch: touch.has(o), linked: false, related: false,
    });
  }
  P.forEach((p, i) => {
    if (own[i] !== id) return;
    for (const l of p.links) {
      const x = l.kind === 'sea' && l.ocean === undefined && linkOpenAt(l, y) ? of.get(own[l.to]) : undefined;
      if (!x) continue;
      const d = seaLinkCells(l);
      x.near = { links: (x.near?.links ?? 0) + 1, cells: Math.min(x.near?.cells ?? Infinity, d), days: Math.min(x.near?.days ?? Infinity, l.cost) };
    }
  });
  const traded = new Set(te.edges.filter((e) => e.ocean !== undefined).map((e) => `${e.ocean}:${Math.min(e.a, e.b)}:${Math.max(e.a, e.b)}`));
  for (const r of h.oceanRoutes ?? []) if (r.year <= y) for (const t of [{ to: r.to, by: r.polity, year: r.year, out: r.outDays, back: r.backDays }, ...r.colonies.filter((c) => c.year <= y && c.province !== r.to).map((c) => ({ to: c.province, by: c.polity, year: c.year, out: c.outDays ?? r.outDays, back: c.backDays ?? r.backDays }))]) {
    const a = own[r.from], b = own[t.to], out = a === id, x = out ? of.get(b) : b === id ? of.get(a) : undefined;
    if (x) x.ocean.push({ route: r.id, by: t.by, year: t.year, there: out ? t.out : t.back, back: out ? t.back : t.out, traded: traded.has(`${r.id}:${Math.min(r.from, t.to)}:${Math.max(r.from, t.to)}`) });
  }
  for (const e of te.edges) { const a = own[e.a], b = own[e.b], x = a === id ? of.get(b) : b === id ? of.get(a) : undefined; if (x) { x.trade.edges++; x.trade.flow = Math.max(x.trade.flow, e.flow); } }
  for (const q of te.salt.shipments ?? []) { const a = own[q.from], b = own[q.to]; if (b === id && of.has(a)) of.get(a)!.trade.saltIn += q.tons; if (a === id && of.has(b)) of.get(b)!.trade.saltOut += q.tons; }
  h.events.forEach((e, k) => {
    if (e.year > y) return;
    if (e.kind === 'voyage' && e.polities.includes(id)) for (const o of e.polities) of.get(o)?.contacts.push(k);
    if (e.kind === 'war' && e.roles && (e.roles.attacker === id || e.roles.defender === id)) { const x = of.get(e.roles.attacker === id ? e.roles.defender : e.roles.attacker); if (x) x.wars = { n: x.wars.n + 1, last: e.year }; }
  });
  for (const x of of.values()) {
    x.ocean.sort((a, b) => a.there + a.back - b.there - b.back || a.route - b.route);
    x.linked = !!x.near || x.ocean.length > 0 || (x.net?.sea ?? 0) > 0;
    x.related = x.trade.edges > 0 || x.trade.saltIn + x.trade.saltOut > 0 || x.faith.same || x.contacts.length > 0 || x.wars.n > 0;
  }
  const all = [...of.values()], way = (x: OverseasPartner) => (x.linked ? Math.min(x.net?.haul ?? Infinity, x.near?.days ?? Infinity, x.ocean[0]?.there ?? Infinity) : Infinity);
  const group = h.landGroup?.[s.capital[id]];
  return {
    year: y, none: all.filter((x) => !x.linked && !x.related).map((x) => x.id),
    partners: all.filter((x) => x.linked || x.related).sort((a, b) => { const p = way(a), q = way(b); return p === q ? a.id - b.id : p - q; }),
    shocks: (h.oceanRoutes ?? []).flatMap((r) => r.contacts ?? []).filter((c) => c.year <= y && c.group === group && c.rate > 0).map((c) => ({ year: c.year, rate: c.rate })).sort((a, b) => a.year - b.year),
  };
}
/** 航路が今の交易網の区間か。複数あるときは、日数を出した最短の航路と、全体の本数を分けて書く（次の作業 46 周目。45 周目の P2-1） */
export const oceanUse = (xs: readonly OceanLink[]): string => {
  const one = xs[0].traded ? '今の交易網の区間' : '今の交易網の区間ではない';
  return xs.length > 1 ? `この航路は${one}。全 ${xs.length} 本のうち、今の交易網の区間は ${xs.filter((r) => r.traded).length} 本` : one;
};
/** 1 か国分の文: 項目の名前と中身。ないものは「ない」と書く */
export function partnerText(h: History, x: OverseasPartner, year: number, name: NameOf = (i) => h.polities[i].name): { link: [string, string][]; relation: [string, string][] } {
  const tons = (v: number) => (v > 0 && v < 1 ? '1 t 未満' : `${Math.round(v).toLocaleString()} t`), o = x.ocean[0], ys = x.contacts.map((k) => h.events[k].year);
  const faith = (r: number) => (r >= 0 ? faithLabel(h, r, year) : '広まった信仰なし');
  return {
    link: [
      ['近海の海路', x.near ? `${x.near.links} 本（最も近い所で海 ${x.near.cells} マス・約 ${days(x.near.days)}）` : 'ない'],
      ['外洋の航路', o ? `${x.ocean.length} 本（${x.ocean.length > 1 ? '往復の日数が最も短い航路は、' : ''}行き ${days(o.there)}・帰り ${days(o.back)}。${o.year} 年に${name(o.by)}が開いた。${oceanUse(x.ocean)}）` : 'ない'],
      ['交易網の道', x.net ? `届く（運ぶ手間で約 ${days(x.net.haul)}。海を渡る区間 ${x.net.sea}${x.net.ocean ? `（うち外洋 ${x.net.ocean}）` : ''}・途中の他国 ${x.net.via}）` : '届かない'],
    ],
    relation: [
      ['直の交易', x.trade.edges ? `両国の区画を直に結ぶ区間 ${x.trade.edges}（太さは世界最大の ${share(x.trade.flow)}）` : 'ない'],
      ['塩の行き来', x.trade.saltIn + x.trade.saltOut > 0 ? `受け取り ${tons(x.trade.saltIn)}・送り出し ${tons(x.trade.saltOut)}（1 年）` : 'ない'],
      ['同じ信仰', x.faith.same ? `はい（${faith(x.faith.mine)}）` : `いいえ（この国 ${faith(x.faith.mine)}・相手 ${faith(x.faith.theirs)}）`],
      ['接触の記録', ys.length ? `${ys.length} 件（${ys[0]}${ys[ys.length - 1] !== ys[0] ? `〜${ys[ys.length - 1]}` : ''} 年）` : 'ない'],
      ['戦争の記録', x.wars.n ? `${x.wars.n} 回（最後 ${x.wars.last} 年）` : 'ない'],
    ],
  };
}
export const overseasLead = (v: Overseas): string => {
  const n = v.partners.length + v.none.length;
  return n ? `${v.year} 年に、首都のある陸地が違う国は ${n} か国。海上接続があるのは ${v.partners.filter((x) => x.linked).length} か国、関係の記録があるのは ${v.partners.filter((x) => x.related).length} か国。` : `${v.year} 年に、首都のある陸地が違う国はない。`;
};
export const shockText = (v: Overseas): string | null => (v.shocks.length ? `首都のある地域（陸路と近海の海路でつながる範囲）で、外洋の初接触の後に人口が減った記録: ${v.shocks.map((c) => `${c.year} 年 −${(c.rate * 100).toFixed(1)}%`).join('・')}（この国の成立より前の記録も含む）。` : null);
export const OVERSEAS_NOTE = '「海上接続」は道があるかどうか、「関係の記録」は交易・信仰・接触・戦争の記録。道があっても仲が良いとは限らず、友好か敵対かは判定していない。使いのやり取りや取り決めは計算にないので、出さない';

// ------------------------------------------------------------------ 2. 川の上流と下流
/** 灌漑できるマス 1 つ: 流れの終わりのマス（水系の印）・区画・川がなければ失う収容力 [人]・水の出どころの割合（区画 → 割合。−1 = 湖面・氷床など） */
export interface WaterCell { cell: number; end: number; province: number; lost: number; from: Map<number, number> }
const waterCache = new WeakMap<object, WaterCell[]>();
/** (1)(3)。世界だけで決まるので一度だけ計算する */
export function waterCells(h: Pick<History, 'world' | 'map'>): WaterCell[] {
  const hit = waterCache.get(h.map);
  if (hit) return hit;
  const { hydrology: H, ecology: E, climate: C, elevation, ice } = h.world, g = getGrid(), cp = h.map.cellProvince, nb = new Int32Array(8), mix = new Map<number, Map<number, number>>(), out: WaterCell[] = [];
  for (const c of H.order) {
    // mix には、上流から届いた水 [m³/s] が出どころの区画ごとに足してある
    const m = mix.get(c) ?? new Map<number, number>(), got = [...m.values()].reduce((a, b) => a + b, 0), q = H.flux[c];
    mix.delete(c);
    if (q >= got) m.set(cp[c], (m.get(cp[c]) ?? 0) + q - got); else for (const [k, v] of m) m.set(k, v * q / got);
    if (E.irrigable[c] === 1 && cp[c] >= 0 && q > 0) {
      const o = { t: C.temperature[c], amp: C.amplitude[c], p: C.precipitation[c], elevation: elevation[c], iced: ice[c] > 50 }, wet = farmClimateFactors({ ...o, irrigable: true }).water, rain = farmClimateFactors({ ...o, irrigable: false }).water;
      const land = Math.max(E.agriculture[c], E.pastoral[c]), k = C.koppen[c], n = g.neighbors8(c, nb), lake = nb.subarray(0, n).some((j) => H.lake[j] === 1);
      let left = Math.max(E.agriculture[c] * rain / wet, E.pastoral[c]) + E.capacity[c] - land;
      if ((k === Koppen.BW || k === Koppen.BS) && !lake) left = Math.min(left, k === Koppen.BW ? ARID_WATER.dryDensity.BW : ARID_WATER.dryDensity.BS);
      out.push({ cell: c, end: H.drainEnd[c], province: cp[c], lost: Math.max(0, E.capacity[c] - left) * g.area[c] * 510e6, from: new Map([...m].filter(([, v]) => v > 0).map(([p, v]) => [p, v / q])) });
    }
    const j = H.flowTo[c], b = H.basinOf[c];
    if (j < 0 || elevation[j] < 0 || (b >= 0 && H.basinOf[j] !== b && (c !== H.basins[b].spill || H.basins[b].kind !== 'overflow'))) continue;
    const to = mix.get(j);
    if (!to) mix.set(j, m); else for (const [p, v] of m) to.set(p, (to.get(p) ?? 0) + v);
  }
  waterCache.set(h.map, out);
  return out;
}

export interface WaterSide { id: number; /** 相手の水に頼る（上流側の国の表では自国の、下流側では相手の）人口 */ people: number; /** 頼る側の国の、この水系で最も太い所の流量に占める割合 */ water: number }
export interface WaterSystem {
  end: number;
  /** 採用した水系の番号（なければ −1 = 名前のない水系） */
  system: number;
  sea: boolean;
  /** 領内で最も太い所の流量 [m³/s]（灌漑できる川がなければ 0） */
  flux: number;
  /** 灌漑で養う自国の人間と、その水の出どころ: 自国・どの国のものでもない土地（湖面・氷床も）・上流の国々（up の和） */
  irrigated: number;
  own: number;
  nobody: number;
  up: WaterSide[];
  /** 自国の水に頼る下流の国々と、どの国にも属さない人 */
  down: (WaterSide & { /** その国がこの水系の灌漑で養う人口 */ irrigated: number })[];
  downNobody: number;
  /** この水系に土地を持つが、灌漑できる川で水の行き来のない国の数 */
  apart: number;
}
export interface NationWaterDeps { year: number; human: number; irrigated: number; own: number; nobody: number; abroad: number; downstream: number; systems: WaterSystem[] }
export function nationWaterDeps(h: History, id: number, year: number): NationWaterDeps | null {
  const s = snapshotAt(h, year);
  if (!aliveAt(s.capital, id)) return null;
  const H = h.world.hydrology, P = h.map.provinces, own = s.owner, by = new Map<number, WaterCell[]>(), ownerOf = (p: number) => (p < 0 ? -1 : own[p]);
  for (const w of waterCells(h)) (by.get(w.end) ?? by.set(w.end, []).get(w.end)!).push(w);
  const land = new Map<number, Set<number>>();
  P.forEach((p, i) => { if (own[i] >= 0) for (const c of p.cells) (land.get(H.drainEnd[c]) ?? land.set(H.drainEnd[c], new Set()).get(H.drainEnd[c])!).add(own[i]); });
  const systems: WaterSystem[] = [];
  for (const [end, cells] of by) {
    const x: WaterSystem = { end, system: H.systems.find((q) => (q.terminal === 'sea' ? q.mouth : H.basins[q.basin].terminal) === end)?.id ?? -1, sea: H.basinOf[end] < 0 || H.basins[H.basinOf[end]].terminal !== end, flux: 0, irrigated: 0, own: 0, nobody: 0, up: [], down: [], downNobody: 0, apart: 0 };
    const up = new Map<number, WaterSide>(), down = new Map<number, WaterSystem['down'][number]>(), top = new Map<number, WaterCell>(), used = new Map<number, number>();
    for (const w of cells) {
      const u = own[w.province], n = P[w.province].capacity > 0 ? s.population[w.province] * w.lost / P[w.province].capacity : 0;
      used.set(u, (used.get(u) ?? 0) + n);
      if (u >= 0 && !(top.has(u) && H.flux[top.get(u)!.cell] >= H.flux[w.cell])) top.set(u, w);
      for (const [p, f] of w.from) {
        const a = ownerOf(p), v = n * f;
        if (u === id) { if (a === id) x.own += v; else if (a < 0) x.nobody += v; else { const q = up.get(a) ?? up.set(a, { id: a, people: 0, water: 0 }).get(a)!; q.people += v; } }
        else if (a === id) { if (u < 0) x.downNobody += v; else { const q = down.get(u) ?? down.set(u, { id: u, people: 0, water: 0, irrigated: 0 }).get(u)!; q.people += v; } }
      }
    }
    const part = (u: number, a: number) => [...top.get(u)?.from ?? []].reduce((v, [p, f]) => v + (ownerOf(p) === a ? f : 0), 0);
    for (const q of up.values()) q.water = part(id, q.id);
    for (const q of down.values()) { q.water = part(q.id, id); q.irrigated = used.get(q.id)!; }
    const near = (a: WaterSide, b: WaterSide) => b.people - a.people || b.water - a.water || a.id - b.id;
    x.irrigated = used.get(id) ?? 0; x.flux = top.has(id) ? H.flux[top.get(id)!.cell] : 0; x.up = [...up.values()].sort(near); x.down = [...down.values()].sort(near);
    if (!top.has(id) && !down.size && !(x.downNobody > 0)) continue;
    x.apart = [...land.get(end) ?? []].filter((o) => o !== id && !up.has(o) && !down.has(o)).length;
    systems.push(x);
  }
  const weigh = (x: WaterSystem) => x.irrigated + x.down.reduce((a, q) => a + q.people, 0) + x.downNobody, sum = (f: (x: WaterSystem) => number) => systems.reduce((a, x) => a + f(x), 0);
  systems.sort((a, b) => weigh(b) - weigh(a) || b.flux - a.flux || a.end - b.end);
  return {
    year: s.year, human: P.reduce((a, _, i) => a + (own[i] === id ? s.population[i] : 0), 0), irrigated: sum((x) => x.irrigated), own: sum((x) => x.own), nobody: sum((x) => x.nobody),
    abroad: sum((x) => x.up.reduce((a, q) => a + q.people, 0)), downstream: sum((x) => x.down.reduce((a, q) => a + q.people, 0)), systems,
  };
}
/** 水系の呼び名: 名付けた川の名前か、流れの終わりの場所 */
export function waterName(h: History, x: Pick<WaterSystem, 'end' | 'system' | 'sea'>): string {
  const g = getGrid(), lat = Math.round(g.latDeg(x.end)), lon = Math.round(g.lonDeg(x.end)), at = `${Math.abs(lat)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon)}°${lon >= 0 ? 'E' : 'W'}`;
  const key = x.system >= 0 ? `river:${h.world.hydrology.systems[x.system].mouth}` : null, name = key ? buildGazetteer(h).features.find((f) => f.key === key)?.name : undefined;
  return name ? `${name}の水系（${at} で${x.sea ? '海に注ぐ' : '尽きる'}）` : `${at} で${x.sea ? '海に注ぐ' : '尽きる'}川の水系`;
}
export function waterLead(w: NationWaterDeps): string {
  if (!w.systems.length) return `${w.year} 年の領土には、灌漑できる太さの川がなく、その川へ流れ込む土地もない。`;
  const head = w.irrigated > 0 ? `川の水がなければ養えない人間は、推定で ${people(w.irrigated)}（人間の ${share(w.human > 0 ? w.irrigated / w.human : 0)}）。うち、上流の他国から来る水の分は ${people(w.abroad)}。` : '川の水がなければ養えない人間は、推定ではいない。';
  return `${w.year} 年。${head}この国の土地から出る水の分で養われる、下流の他国の人間は ${people(w.downstream)}。`;
}
export const WATER_NOTE = '推定。今の収容力から、川の水がなく雨だけだった場合の収容力を引き、減る割合を人口に掛けた。区画の中の人は収容力に比例して住むとみなす。水は、流れに沿って増えた分をその土地の水と数え、減る分は混ざったまま減らす。人は 1 人を 1 つの水系に 1 度だけ数え、水の出どころの割合で分けた';
export const WATER_LIMIT = '出せないもの: 季節ごとの水の量、引いた水で下流の水が減る量、上流の国が水をどう使うか。歴史の計算では、国境が変わっても川の水は減らない。湖・井戸・雨の水、川が運んだ土の肥え、飲み水は入れていない。湖の中の混ざり方は追えないので、湖から出る水の一部は湖面の分に入る';

// ------------------------------------------------------------------ 3. 交易の道への依存（仮定）
interface Walk { days: Map<number, number>; prev: Int32Array; entry: Map<number, number> }
/** 国 id の領内からの最短の道（TradeNet.walk と同じ）。shut の区画には着けるが、そこから先へは進まない（−1 = 仮定なし） */
export function walkShut(net: Pick<TradeNet, 'next'>, owner: ArrayLike<number>, id: number, avoid: ReadonlySet<number>, shut: number): Walk {
  const n = net.next.length, d = new Float64Array(n).fill(Infinity), done = new Uint8Array(n), prev = new Int32Array(n).fill(-1), out: Walk = { days: new Map(), prev, entry: new Map() };
  const front: number[] = [];
  for (let i = 0; i < n; i++) if (owner[i] === id) { d[i] = 0; front.push(i); }
  while (front.length) {
    let k = 0;
    for (let q = 1; q < front.length; q++) if (d[front[q]] < d[front[k]] || (d[front[q]] === d[front[k]] && front[q] < front[k])) k = q;
    const u = front[k], o = owner[u];
    front[k] = front[front.length - 1]; front.pop();
    done[u] = 1;
    if (o >= 0 && o !== id && !out.days.has(o)) { out.days.set(o, d[u]); out.entry.set(o, u); }
    if (u === shut) continue;
    for (const e of net.next[u]) if (!avoid.has(owner[e.to]) && d[u] + e.days < d[e.to]) { if (d[e.to] === Infinity) front.push(e.to); d[e.to] = d[u] + e.days; prev[e.to] = u; }
  }
  return out;
}
/** 国 other への道で通り抜ける区画（出発の区画から、着く区画の 1 つ手前まで） */
const passes = (w: Walk, other: number): number[] => { const out: number[] = []; for (let c = w.prev[w.entry.get(other)!]; c >= 0; c = w.prev[c]) out.push(c); return out; };

export interface DetourTo { other: number; before: number; /** 引き直した道の日数（届かなければ null） */ after: number | null }
export interface Choke {
  province: number;
  /** 持ち主（−1 = どの国のものでもない）と、その年の交易の通行量（世界最大 = 1） */
  owner: number;
  traffic: number;
  /** 道がここを通り抜ける国（追加の日数の大きい順。届かない国が先） */
  hit: DetourTo[];
  lost: number;
  detour: number;
  /** ここを通る売り買い [人日/年] = 届かない + 遠すぎて見合わない + 代わりの道で続けられる */
  work: number;
  workLost: number;
  workFar: number;
  workKept: number;
  /** ここを通り抜ける塩の輸出入 [t/年]（計算済み。塩の道は交易網の区間に限らないので、代わりの道は見ていない） */
  salt: number;
  /** 係数を振ったときの、届かない国・代わりの道のある国の数と、追加の日数の最大（[最小, 最大]） */
  range: { lost: [number, number]; detour: [number, number]; added: [number, number]; /** 画面に出す追加の日数（shownAdd）の最大 */ shown: [number, number] };
}
/** 画面に出す追加の日数: 四捨五入した日数どうしの差。並べて出す 2 つの日数から検算できる（次の作業 46 周目。45 周目の P2-2） */
export const shownAdd = (x: DetourTo): number => (x.after === null ? 0 : Math.round(x.after) - Math.round(x.before));
const addText = (shown: number, real: number) => (shown > 0 ? `${shown} 日` : real < 1e-9 ? '0 日' : '1 日未満');
export interface TradeDeps { year: number; /** 避ける道で届く国 */ reach: number; /** 売り買いの合計 [人日/年]・塩の輸出入の合計 [t/年] */ work: number; salt: number; /** 依存の大きい順 */ chokes: Choke[]; /** 通り抜ける区画の総数 */ passed: number }
/** 評価する区画の数（仮置き） */
export const CHOKES = 3;
/** 道の係数を半分・2 倍にする組（中継地の推定と同じ振り方。補給の係数は道を変えないので除く） */
const SWING: readonly RouteParams[] = [RT, ...(['hostileYears', 'water'] as const).flatMap((k) => [0.5, 2].map((f) => ({ ...RT, [k]: RT[k] * f })))];

export function tradeDeps(h: History, id: number, year: number): TradeDeps | null {
  const s = snapshotAt(h, year), y = s.year;
  if (!aliveAt(s.capital, id)) return null;
  const G = goodsAt(h, y), me = G.nations.indexOf(id), net = netOf(h, s, RT), te = tradeAt(h, y), own = s.owner, size = Array.from(own).filter((o) => o === id).length;
  const walks = new Map<string, Walk>(), from = (a: number, shut: number) => { const k = `${a}:${shut}`; return walks.get(k) ?? walks.set(k, walkShut(net, own, a, net.foes.get(a)!, shut)).get(k)!; };
  const base = from(id, -1);
  // 売り買い: この国が売る分と買う分。道は売る側の国から引く（輸出の推定と同じ）
  const deals = G.pools.flatMap((q) => q.sales.filter((v) => v.from === me || v.to === me).map((v) => { const a = G.nations[v.from], b = G.nations[v.to]; return { a, b, work: v.amount * workOf(q.goods[0]), max: reachOf(q.goods[0]), via: passes(from(a, -1), b) }; }));
  const salt = (te.salt.shipments ?? []).filter((q) => (own[q.from] === id) !== (own[q.to] === id));
  const count = new Map<number, { routes: number; work: number }>(), at = (v: number) => count.get(v) ?? count.set(v, { routes: 0, work: 0 }).get(v)!;
  for (const o of base.days.keys()) for (const v of passes(base, o)) at(v).routes++;
  for (const x of deals) for (const v of x.via) at(v).work += x.work;
  // 区画が 1 つの国の自国の区画は、通れなければどこへも行けないのが当たり前なので、候補にしない
  const order = [...count].filter(([v]) => own[v] !== id || size > 1).sort((a, b) => b[1].work - a[1].work || b[1].routes - a[1].routes || te.traffic[b[0]] - te.traffic[a[0]] || a[0] - b[0]);
  const effect = (N: TradeNet, w: Walk, v: number): DetourTo[] => {
    const through = [...w.days.keys()].filter((o) => passes(w, o).includes(v));
    if (!through.length) return [];
    const again = walkShut(N, own, id, N.foes.get(id)!, v);
    return through.map((other) => ({ other, before: w.days.get(other)!, after: again.days.get(other) ?? null }));
  };
  const swing = SWING.map((p) => { const N = netOf(h, s, p); return { N, w: walkShut(N, own, id, N.foes.get(id)!, -1) }; });
  const chokes = order.slice(0, CHOKES).map(([v, c]): Choke => {
    const added = (x: DetourTo) => (x.after === null ? Infinity : x.after - x.before), hit = effect(net, base, v).sort((a, b) => (added(a) === added(b) ? a.before - b.before || a.other - b.other : added(b) - added(a)));
    let workLost = 0, workFar = 0, workKept = 0;
    for (const x of deals) if (x.via.includes(v)) { const d = from(x.a, v).days.get(x.b); if (d === undefined) workLost += x.work; else if (d > x.max) workFar += x.work; else workKept += x.work; }
    const all = swing.map(({ N, w }) => effect(N, w, v)), span = (f: (x: DetourTo[]) => number): [number, number] => { const q = all.map(f); return [Math.min(...q), Math.max(...q)]; };
    return {
      province: v, owner: own[v], traffic: te.traffic[v], hit, lost: hit.filter((x) => x.after === null).length, detour: hit.filter((x) => x.after !== null).length, work: c.work, workLost, workFar, workKept,
      salt: salt.reduce((a, q) => a + (q.path.slice(1, -1).includes(v) ? q.tons : 0), 0),
      range: { lost: span((q) => q.filter((x) => x.after === null).length), detour: span((q) => q.filter((x) => x.after !== null).length), added: span((q) => Math.max(0, ...q.map((x) => (x.after === null ? 0 : x.after - x.before)))), shown: span((q) => Math.max(0, ...q.map(shownAdd))) },
    };
  });
  return { year: y, reach: base.days.size, work: deals.reduce((a, x) => a + x.work, 0), salt: salt.reduce((a, q) => a + q.tons, 0), chokes, passed: count.size };
}

const span = ([a, b]: [number, number]) => (Math.round(a) === Math.round(b) ? `${Math.round(a)}` : `${Math.round(a)}〜${Math.round(b)}`);
export const CHOKE_ASSUME = 'もしこの区画を通り抜けられないとしたら、という仮定の計算。実際に通れなくなった記録ではない';
export const tradeDepsLead = (t: TradeDeps): string => (!t.reach && !t.chokes.length ? `${t.year} 年に、最近戦った国の領内を通らずに交易網で届く国はない。通り道への依存は出せない。`
  : !t.reach ? `${t.year} 年に、この国から、最近戦った国の領内を通らずに交易網で届く国はない。他国がこの国へ売りに来る道はあるので（避ける相手は売る側の国で決まる）、その売り買いの推定が最も多く通る区画を ${t.chokes.length} つ選び、通り抜けられないと仮定して道を引き直した。`
  : !t.chokes.length ? `${t.year} 年に交易網で届く ${t.reach} か国への道は、途中で通り抜ける区画がない（自国の唯一の区画は除く）。`
    : `${t.year} 年に、最近戦った国の領内を通らずに交易網で届く国は ${t.reach} か国。売り買いの推定が最も多く通る区画（同じなら、道が多く通る区画）を ${t.chokes.length} つ選び、通り抜けられないと仮定して道を引き直した。`);
/** 1 つの区画の文: 選んだ理由・届く国への影響・売り買いへの影響・幅 */
export function chokeText(t: TradeDeps, c: Choke): { why: string; reach: string; goods: string; salt: string; range: string } {
  const most = Math.max(0, ...c.hit.map((x) => (x.after === null ? 0 : x.after - x.before)));
  return {
    why: `${t.reach ? `届く ${t.reach} か国のうち ${c.hit.length} か国への道が、ここを通る。` : 'この国から届く国はないので、他国が売りに来る道だけを見た。'}${t.work > 0 ? `売り買いの推定では、手間で量って ${share(c.work / t.work)} が通る。` : '売り買いの推定はない。'}`,
    reach: !t.reach ? 'ここを通れないと仮定した影響は、他国が売りに来る分だけに出る（この国から届く国は、もともとない）。' : !c.hit.length ? 'ここを通れないと仮定しても、この国から届く国への道は変わらない（他国からの買い付けの道だけが通る）。' : `ここを通れないと仮定すると、${c.lost ? `${c.lost} か国へは交易網の区間に代わりの道がなく、届かない` : '届かなくなる国はない'}。${c.detour ? `${c.detour} か国へは代わりの道があり、追加は最大で ${addText(Math.max(0, ...c.hit.map(shownAdd)), most)}` : '代わりの道のある国はない'}。`,
    goods: c.work > 0 ? `通る売り買いのうち、届かない分 ${share(c.workLost / c.work)}・代わりの道では遠すぎて見合わない分 ${share(c.workFar / c.work)}・代わりの道で続けられる分 ${share(c.workKept / c.work)}（推定）。` : 'ここを通る売り買いは、推定では 0。',
    salt: t.salt > 0 ? `塩の輸出入（計算済み）${Math.round(t.salt).toLocaleString()} t/年のうち、ここを通り抜けるのは ${c.salt > 0 && c.salt < 0.5 ? '1 t 未満' : `${Math.round(c.salt).toLocaleString()} t`}/年。塩の代わりの道は計算していない。` : '塩の輸出入はない。',
    range: `係数を半分〜2 倍に振ると、届かない国 ${span(c.range.lost)}・代わりの道のある国 ${span(c.range.detour)}・追加の日数の最大 ${span(c.range.shown)} 日。`,
  };
}
/** 1 か国への道の文 */
export const detourText = (x: DetourTo): string => (x.after === null ? `いまの道 ${days(x.before)} → 代わりの道なし` : `いまの道 ${days(x.before)} → 代わりの道 ${days(x.after)}（追加 ${addText(shownAdd(x), x.after - x.before)}）`);
export const CHOKE_NOTE = `道は交易網の区間（交易量の多いもの）だけをたどる。「届かない」はその区間の上でのことで、ほかの隣り合う区画を抜ける道があるかは見ていない。日数は運ぶ手間の日数で、自国の領内の移動は入らない。日数は四捨五入し、追加の日数はその差で出す。最近戦った国は ${RT.hostileYears} 年以内（仮置き）。相手国の最初の区画は、着くだけなので通り抜けると数えない`;
export const CHOKE_GOODS_NOTE = '売り買いは特産の輸出入の推定を、作る手間（人日）に直して足したもの。通れないと仮定しても、生産・値段・売る相手は変えていない。振った係数は、最近戦ったとみなす年数と、水運の速さ（売り買いの割合は、振らない値だけ）。割合の和が 100% にならないのは丸めのため';
