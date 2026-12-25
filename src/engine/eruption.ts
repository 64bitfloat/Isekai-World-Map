// 次の作業 52 周目（docs/fix-report.md 次の作業 52 周目）: 大噴火。歴史の計算（history.ts）と表示・試験・監査が、同じ式と係数を使う。
// 係数はすべて仮置き（向きと桁だけを、成層圏に届いた地球の噴火の後の数年の冷え込みに合わせた。値は文献と照合していない）。
//
// 1. 起きる場所（世界だけで決まる。新しい地理量は置かない）: 沈み込み帯の活火山の前線（resources.ts oreSetting の volcanicFront）の陸と、
//    現役のホットスポット火山（landforms.ts の火山列の現役の火山。地形の版 1・2 は火山列がないので、マナのホットスポットの位置）のうち陸のもの。どちらもない世界では起きない
// 2. 頻度: 前線の陸の面積 arcKm2 ごとに arcYears 年に 1 度、現役のホットスポット火山 1 つごとに hotspotYears 年に 1 度（× 噴出の強さ）の割合の和。10 年に多くて 1 度
// 3. 規模 s: 1〜sizeMax。s を超える割合が s^(−sizePower) で減る分布。1 未満の噴火は数えない（歴史に効かせない）
// 4. 冷え込み [℃]（陸の生育期の気温の低下）: 最初の年 cool × s^coolPower、1 年ごとに exp(−1 / decayYears) 倍。coolCut を下回った年に終わる（最大の規模でも 5 年で、10 年の刻みをまたがない）
//    噴火の緯度が高いほど、反対の半球には届きにくい（tropics の緯度で 1 → across）
// 5. 凶作: マスの農耕と牧畜の収容力を、生態系と同じ気温の式（ecology.ts farmClimateFactors の temp・herdWarmth）で、冷えた気温に置き直した比だけ下げる。漁労は減らさない。
//    降水・水・風土病の係数は動かさないので、干ばつ（降る水の不足）や水の上限とは別の成分になる。水の上限が掛かるマスは、上限と冷えた後の収容力の小さい方。
//    州の低下は lossMax まで。人口の目標は、冷え込みの続く年の平均の低下だけ、その 10 年に限って下げる（干ばつと同じく、10 年の刻みに 1 つの強さ）。次の 10 年には残らない
// 6. マナ: 噴火した場所の近く（州の中心までの距離 km で exp(−(km / manaKm)²)）で、マナ指数が min(manaMax, mana × s) 倍だけ増し、manaYears 年ごとに 1/e になる。manaCut を下回れば 0。
//    効くのは魔族の体内エネルギーの補充率だけ（demons.ts demonMagicWith。補充率は 1 で頭打ち）。魔族の人口・魔物・人の魔導適性・政体の成立・魔石の結晶化は動かさない
// 近くの降灰・火砕流の直接の被害は計算しない（州の平均の広さは約 20 万 km² で、火山の周りだけの被害を州の人口に割り当てる根拠がない）
import type { World } from '../types/world';
import { farmClimateFactors, herdWarmth } from './ecology';
import { PLUME_RADIUS_KM } from './mana';
import type { Province } from './provinces';
import type { Rng } from './random';
import { oreSetting } from './resources';
import { getGrid, smoothstep } from './sphere';

export const ER = {
  arcKm2: 300_000, arcYears: 1000, hotspotYears: 4000,
  sizeMax: 6, sizePower: 1,
  cool: 1, coolPower: 2 / 3, decayYears: 1.5, coolCut: 0.2,
  tropics: [10, 40], across: 0.2,
  lossMax: 0.5,
  mana: 0.2, manaMax: 1, manaKm: PLUME_RADIUS_KM, manaYears: 20, manaCut: 0.01,
} as const;

export type EruptionSource = 'arc' | 'hotspot';
export interface EruptionSite {
  source: EruptionSource;
  cell: number;
  province: number;
  /** 1 年あたりに起きる割合 */
  rate: number;
  /** 前線の強さ 0..1（arc）か、ホットスポットの噴出の強さ（hotspot） */
  strength: number;
}
/** 歴史に記録する大噴火（州ごとの効きは、この記録と世界から作り直せる） */
export interface Eruption {
  year: number;
  source: EruptionSource;
  cell: number;
  province: number;
  strength: number;
  size: number;
}

type Prov = Pick<Province, 'cells' | 'center'>;
const siteCache = new WeakMap<object, EruptionSite[]>();
/** 大噴火の起きうる場所（前線は州ごとに 1 つにまとめ、前線の最も強いマスで代表する） */
export function eruptionSites(world: World, P: readonly Prov[]): EruptionSite[] {
  const hit = siteCache.get(P);
  if (hit) return hit;
  const g = getGrid(), out: EruptionSite[] = [], home = new Map<number, number>();
  P.forEach((p, i) => {
    let km2 = 0, top = 0, cell = -1;
    for (const c of p.cells) {
      home.set(c, i);
      const v = oreSetting(world, c).volcanicFront;
      km2 += v * g.area[c] * 510e6;
      if (v > top) { top = v; cell = c; }
    }
    if (cell >= 0) out.push({ source: 'arc', cell, province: i, rate: km2 / ER.arcKm2 / ER.arcYears, strength: top });
  });
  const hs = world.mana.hotspots;
  const vents = world.secondary
    ? world.secondary.volcanoes.filter((v) => v.active).map((v) => ({ cell: v.cell, strength: hs[v.hotspot].strength }))
    : hs.map((h) => {
      const la = (h.lat * Math.PI) / 180, lo = (h.lon * Math.PI) / 180;
      return { cell: g.vecToIndex(Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)), strength: h.strength };
    });
  for (const v of vents) if (home.has(v.cell)) out.push({ source: 'hotspot', cell: v.cell, province: home.get(v.cell)!, rate: v.strength / ER.hotspotYears, strength: v.strength });
  siteCache.set(P, out);
  return out;
}

/**
 * years 年の間に大噴火が起きるか・場所・規模を引く。rng は噴火だけの乱数の列（history.ts が年ごとに fork('eruption-y' + 年) で作る）で、
 * ほかの判定の列（fork('y' + 年)）には触れない
 */
export function drawEruption(rng: Rng, sites: readonly EruptionSite[], year: number, years: number): Eruption | null {
  const total = sites.reduce((a, s) => a + s.rate, 0);
  if (!(total > 0) || rng.next() >= 1 - Math.exp(-total * years)) return null;
  let u = rng.next() * total, k = 0;
  while (k < sites.length - 1 && u >= sites[k].rate) u -= sites[k++].rate;
  const { source, cell, province, strength } = sites[k];
  const size = (1 - rng.next() * (1 - ER.sizeMax ** -ER.sizePower)) ** (-1 / ER.sizePower);
  return { year, source, cell, province, strength, size };
}

/** 年ごとの冷え込み [℃]（噴火の年から。終わった後は含まない） */
export function coolingYears(size: number): number[] {
  const out: number[] = [];
  for (let k = 0; ; k++) {
    const t = ER.cool * size ** ER.coolPower * Math.exp(-k / ER.decayYears);
    if (t < ER.coolCut) return out;
    out.push(t);
  }
}
/** 噴火の緯度から見た、緯度 lat の土地への届き方 0..1（赤道の前後 10° は滑らかにつなぐ） */
export function coolingReach(from: number, lat: number): number {
  const far = 1 - (1 - ER.across) * smoothstep(ER.tropics[0], ER.tropics[1], Math.abs(from));
  return far + (1 - far) * smoothstep(-10, 10, from >= 0 ? lat : -lat);
}

export interface EruptionCold {
  years: number[];
  /** 州 → 最も冷えた年の冷え込み [℃]・収容力の低下 0..lossMax、冷え込みの続く年の平均の低下 */
  cool: Float32Array;
  worst: Float32Array;
  mean: Float32Array;
}
export const latOf = (cell: number): number => { const g = getGrid(); return (g.rowLat[Math.floor(cell / g.W)] * 180) / Math.PI; };
/** 州のマスを dT ℃ 冷やしたときの、収容力の低下（上限を掛ける前） */
export function coldLoss(world: World, cells: readonly number[], dT: number): number {
  const g = getGrid(), { ecology: E, climate: C } = world;
  let now = 0, then = 0;
  for (const c of cells) {
    const cap = E.capacity[c];
    if (!(cap > 0)) continue;
    const t = C.temperature[c], amp = C.amplitude[c], a = g.area[c];
    const farm = (x: number) => farmClimateFactors({ t: x, amp, p: C.precipitation[c], elevation: world.elevation[c], irrigable: E.irrigable[c] === 1, iced: world.ice[c] > 50 }).temp;
    const ratio = (f: (x: number) => number) => { const v = f(t); return v > 0 ? f(t - dT) / v : 1; };
    const ceil = E.waterFactor[c];
    // 水の上限が掛かるマスの記録は上限まで下げた後の値なので、下げる前へ戻してから冷やし、上限と比べる
    // 漁労の分は、収容力から畑か放牧の分を引いた残り（魔物で減った後の値。monsters.ts）
    const sea = Math.max(0, cap - Math.max(E.agriculture[c], E.pastoral[c]));
    const left = (Math.max(E.agriculture[c] * ratio(farm), E.pastoral[c] * ratio((x) => herdWarmth(x + amp / 2))) + sea) / (ceil > 0 ? ceil : 1);
    now += a * cap;
    then += a * Math.min(cap, left);
  }
  return now > 0 ? 1 - then / now : 0;
}
const coldCache = new WeakMap<object, WeakMap<object, EruptionCold>>();
/** 噴火の記録 → 州ごとの冷え込みと凶作の強さ */
export function eruptionCold(world: World, P: readonly Prov[], e: Eruption): EruptionCold {
  let by = coldCache.get(P);
  if (!by) coldCache.set(P, (by = new WeakMap()));
  const hit = by.get(e);
  if (hit) return hit;
  const years = coolingYears(e.size), from = latOf(e.cell);
  const out: EruptionCold = { years, cool: new Float32Array(P.length), worst: new Float32Array(P.length), mean: new Float32Array(P.length) };
  P.forEach((p, i) => {
    const reach = coolingReach(from, latOf(p.center)), loss = years.map((t) => Math.min(ER.lossMax, coldLoss(world, p.cells, t * reach)));
    out.cool[i] = years[0] * reach;
    out.worst[i] = loss[0];
    out.mean[i] = loss.reduce((a, b) => a + b, 0) / loss.length;
  });
  by.set(e, out);
  return out;
}

/** 噴火した場所でのマナ指数の増し分（元のマナ指数に対する割合。噴火の年） */
export const manaRise = (size: number): number => Math.min(ER.manaMax, ER.mana * size);
/** 州の中心のマス center で、year 年に残っているマナ指数の増し分（元のマナ指数に対する割合。重なりは manaMax まで） */
export function manaSurge(list: readonly Eruption[] | undefined, center: number, year: number): number {
  let v = 0;
  for (const e of list ?? []) {
    const left = e.year <= year ? manaRise(e.size) * Math.exp(-(year - e.year) / ER.manaYears) : 0;
    if (left < ER.manaCut) continue;
    const g = getGrid(), dot = g.vx[center] * g.vx[e.cell] + g.vy[center] * g.vy[e.cell] + g.vz[center] * g.vz[e.cell];
    const here = left * Math.exp(-((Math.acos(Math.max(-1, Math.min(1, dot))) * 6371 / ER.manaKm) ** 2));
    if (here >= ER.manaCut) v += here;
  }
  return Math.min(ER.manaMax, v);
}
