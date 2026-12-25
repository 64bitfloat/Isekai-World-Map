// 大噴火の読み取り（次の作業 52 周目。表示・AI の根拠・教科書・試験・監査が使う）。記録（History.eruptions・年ごとの記録）と、歴史の計算と同じ式（eruption.ts）から読むだけで、歴史の判定・乱数・保存には使わない。
// 因果は、計算した所まで書く: 冷え込み → 収容力の低下 → 凶作の州、噴火 → 近くのマナ。国の成立・滅亡・戦争との結びつきは計算から切り分けられないので書かない
import { ER, coolingYears, eruptionCold, manaRise, manaSurge, type Eruption } from './eruption';
import { FAMINE_RULE, HISTORY_STEP, snapshotAt, type History } from './history';
import { saltPct } from './salinityView';

/** 表示年までの噴火の記録（計算していない歴史・版 33 以前の写しは空） */
export const eruptionsTo = (h: History, year: number): Eruption[] => (h.eruptions ?? []).filter((e) => e.year <= year);
/** 噴火の年の人口の更新のときに農耕が始まっていたか（同じ年に植民で始まった州は、更新の後なので数えない。出来事の計算値と同じ） */
const farming = (h: History, i: number, year: number) =>
  h.agricultureYear[i] < year || (h.agricultureYear[i] === year && h.farmingOrigins?.find((o) => o.province === i)?.kind !== 'colony');
/** 凶作の強さ（最も冷えた年の収容力の低下が、干ばつと同じ境目を超える） */
export const coldHard = (h: History, e: Eruption, i: number): boolean => farming(h, i, e.year) && eruptionCold(h.world, h.map.provinces, e).worst[i] > FAMINE_RULE.drought;

export interface LandCold {
  eruption: Eruption;
  /** 噴火の年の陸の気温の低下 [℃] と、冷え込みの続く年数 */
  cool: number;
  years: number;
  /** 数えた州（農耕の始まっている州だけ収容力を数える） */
  farms: number;
  /** 最も冷えた年の収容力の低下 */
  loss: number;
  /** 凶作の強さを超えた州の数と、そのうち凶作になった州の数 */
  hard: number;
  famine: number;
  /** 凶作の強さを超えた州に住む人（噴火の前の記録）/ 数えた州の全部の人口 */
  people: number;
}
/** 州の集まりでの、1 つの噴火の影響 */
export function landCold(h: History, e: Eruption, provinces: readonly number[]): LandCold {
  const P = h.map.provinces, c = eruptionCold(h.world, P, e), before = snapshotAt(h, e.year - HISTORY_STEP).population;
  const failed = new Set(h.migrationTurns?.find((t) => t.year === e.year)?.faminePlaces ?? []);
  const farms = provinces.filter((i) => farming(h, i, e.year)), hard = farms.filter((i) => c.worst[i] > FAMINE_RULE.drought);
  const sum = (xs: readonly number[], f: (i: number) => number) => xs.reduce((a, i) => a + f(i), 0), cap = sum(farms, (i) => P[i].capacity), all = sum(provinces, (i) => before[i]);
  return {
    eruption: e, cool: c.years[0], years: c.years.length, farms: farms.length, loss: cap > 0 ? sum(farms, (i) => P[i].capacity * c.worst[i]) / cap : 0,
    hard: hard.length, famine: hard.filter((i) => failed.has(i)).length, people: all > 0 ? sum(hard, (i) => before[i]) / all : 0,
  };
}
export const worldEruptions = (h: History, year: number): LandCold[] => eruptionsTo(h, year).map((e) => landCold(h, e, h.map.provinces.map((_, i) => i)));

export interface NationEruptions {
  id: number;
  year: number;
  founded: number;
  /** 国があった年の噴火（新しい順）。領土は噴火の年の記録 */
  list: LandCold[];
  /** 表示年の領土で、マナがまだ増している州の数と、最も大きい増し分 */
  manaPlaces: number;
  manaTop: number;
}
/** 国の内訳。その年に国がない・噴火の記録を持たない歴史なら null */
export function nationEruptions(h: History, id: number, year: number): NationEruptions | null {
  const s = snapshotAt(h, year);
  if (!h.eruptions || !((s.capital[id] ?? -1) >= 0)) return null;
  const land = (y: number) => [...snapshotAt(h, y).owner].flatMap((o, i) => (o === id ? [i] : []));
  const list = eruptionsTo(h, s.year).filter((e) => (snapshotAt(h, e.year).capital[id] ?? -1) >= 0).map((e) => landCold(h, e, land(e.year))).reverse();
  const mana = land(s.year).map((i) => manaSurge(h.eruptions, h.map.provinces[i].center, s.year)).filter((v) => v > 0);
  return { id, year: s.year, founded: h.polities[id].founded, list, manaPlaces: mana.length, manaTop: Math.max(0, ...mana) };
}

export interface ProvinceEruption {
  province: number;
  year: number;
  /** 表示年までの最後の噴火 */
  eruption: Eruption;
  cool: number;
  years: number;
  farming: boolean;
  loss: number;
  famine: boolean;
  /** 表示年に残っているマナの増し分 */
  mana: number;
}
export function provinceEruption(h: History, i: number, year: number): ProvinceEruption | null {
  const y = snapshotAt(h, year).year, e = eruptionsTo(h, y).at(-1);
  if (!e) return null;
  const c = eruptionCold(h.world, h.map.provinces, e);
  return {
    province: i, year: y, eruption: e, cool: c.cool[i], years: c.years.length, farming: farming(h, i, e.year), loss: c.worst[i],
    famine: coldHard(h, e, i) && !!h.migrationTurns?.find((t) => t.year === e.year)?.faminePlaces?.includes(i), mana: manaSurge(h.eruptions, h.map.provinces[i].center, y),
  };
}

/** 冷え込みの続く年（噴火の年から数える） */
export const coolSpan = (e: Eruption): string => { const n = coolingYears(e.size).length; return n > 1 ? `${e.year}〜${e.year + n - 1} 年` : `${e.year} 年`; };
export const sourceName = (e: Eruption): string => (e.source === 'arc' ? '沈み込み帯の活火山' : 'ホットスポット火山');
const deg = (v: number): string => (v < 0.05 ? '0.1℃ 未満' : `${v.toFixed(1)}℃`);
/** 火口（噴火したマス）での、year 年のマナの増し分 */
export const craterMana = (e: Eruption, year: number): number => manaSurge([e], e.cell, year);
export const landColdText = (x: LandCold): string =>
  `${coolSpan(x.eruption)}に冷え込み（噴火の年に陸で ${deg(x.cool)} 低下）。${x.farms ? `最も冷えた年に人口収容力が ${saltPct(x.loss)} 減。凶作の強さを超えた州 ${x.hard}、うち凶作 ${x.famine}` : '農耕の始まっている州がなく、収容力の低下は数えない'}`;
export function nationEruptionText(c: NationEruptions): string {
  const mana = c.manaPlaces ? `。${c.year} 年の領土では、噴火の後のマナの増し分が ${c.manaPlaces} 州に残る（州の中心で計算し、最大で元のマナ指数の ${saltPct(c.manaTop)}）` : '';
  return `${c.list.length ? `建国（${c.founded} 年）から ${c.year} 年までに、世界で大噴火が ${c.list.length} 回あった` : `建国（${c.founded} 年）から ${c.year} 年までに、大噴火の記録はない`}${mana}`;
}
export function provinceEruptionText(x: ProvinceEruption): string {
  const loss = x.farming ? `人口収容力は最も冷えた年に ${saltPct(x.loss)} 減${x.famine ? 'り、凶作になった' : ''}` : '農耕が始まる前で、収容力の低下は数えない';
  return `最後の大噴火は ${x.eruption.year} 年（${sourceName(x.eruption)}）。ここでは噴火の年に ${deg(x.cool)} 下がり、${loss}`;
}
/** 州に使う値は州の中心で計算し、火口から離れた分だけ小さい。最後の噴火の火口の値も並べて、違いが分かるようにする（次の作業 53 周目） */
export const provinceManaText = (x: ProvinceEruption): string => (x.mana > 0 ? `噴火の後のマナの増し分は ${x.year} 年に元のマナ指数の ${saltPct(x.mana)}（州の中心で計算した値で、選んだ地点のマスの値ではない。最後の噴火の火口では ${saltPct(craterMana(x.eruption, x.year))}）` : `${x.year} 年に、噴火の後のマナの増し分は残っていない`);

export const ERUPTION_RULES: readonly string[] = [
  '大噴火が起きるのは、沈み込み帯の活火山の前線と、現役のホットスポット火山のある陸だけ。どちらもない世界では起きない',
  `起きる割合は、活火山の前線の陸 ${ER.arcKm2 / 10_000} 万 km² ごとに ${ER.arcYears} 年に 1 度、現役のホットスポット火山 1 つごとに約 ${ER.hotspotYears} 年に 1 度。小さい噴火は数えない`,
  `規模は 1〜${ER.sizeMax} で、大きいほどまれ。噴火の年に陸の気温が ${ER.cool.toFixed(1)}〜${coolingYears(ER.sizeMax)[0].toFixed(1)}℃ 下がり、${coolingYears(1).length}〜${coolingYears(ER.sizeMax).length} 年で終わる。緯度の高い所の噴火は、反対の半球には届きにくい`,
  `冷え込みで下がるのは農耕と牧畜の収容力で、1 つの州で最大 ${ER.lossMax * 100}%。漁労は減らさない。もともと寒い土地ほど大きく下がり、暖かい土地ではほとんど下がらない`,
  '干ばつとは別の計算。冷え込みでは降水と川の水を動かさない。人口の目標が下がるのは噴火の後の 10 年だけで、その後は残らない',
  `マナは火口で元の値の ${manaRise(1) * 100}〜${manaRise(ER.sizeMax) * 100}% 増し、火口から離れるほど小さい。州の値は州の中心で計算する。約 ${ER.manaYears} 年ごとに 3 分の 1 ほどに減る。早まるのは魔族の体内エネルギーの補充だけで、魔石・魔物・魔族の人口は変えない`,
  '係数はすべて仮置き。火山の近くの降灰の被害と、国の成立や滅亡との結びつきは計算していない',
];
