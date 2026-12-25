// 疫病の読み取り（次の作業 53 周目。表示・AI の根拠・教科書・試験・監査が使う）。記録（History.epidemics・年ごとの記録）から読むだけで、歴史の判定・乱数・保存には使わない。
// 表示年より後に届く州は出さない。因果は、計算した所まで書く: つながり → 流行した州 → 減った人口。国の成立・滅亡・戦争との結びつきは計算から切り分けられないので書かない
import { EPI, type Epidemic, type EpidemicHit, type EpidemicPath } from './epidemic';
import { HISTORY_STEP, POP_FOLLOW, snapshotAt, type History } from './history';
import { saltPct } from './salinityView';

const total = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
/** 表示年までに始まった疫病（計算していない歴史・版 34 以前の写しは空） */
export const epidemicsTo = (h: History, year: number): Epidemic[] => (h.epidemics ?? []).filter((e) => e.year <= year);
/** 疫病で減った人数のうち、years 年後にまだ戻っていない分の見込み（人口が目標より少ない間の式。人の移動・目標の変化は数えない） */
export const unrecovered = (years: number): number => (1 - POP_FOLLOW.rise) ** (Math.max(0, years) / HISTORY_STEP);
/** 差が share まで縮むのにかかる年数（10 年の刻みで） */
export const recoveryYears = (share: number): number => Math.ceil(Math.log(share) / Math.log(1 - POP_FOLLOW.rise)) * HISTORY_STEP;

export interface LandEpidemic {
  epidemic: Epidemic;
  /** 数えた州で流行した記録（届いた順） */
  hits: EpidemicHit[];
  /** 減った人数と、流行した州の人口に対する割合 */
  lost: number;
  rate: number;
  /** 最初と最後に届いた年 */
  from: number;
  to: number;
  /** 表示年にまだ戻っていない割合の見込み（減った人数に対する） */
  left: number;
  /** 同じ州の人口の合計が、流行の前の数に戻った記録の年（表示年までに戻っていなければ null） */
  back: number | null;
}
/** 州の集まり（here が true の記録）での、1 つの疫病の影響。流行した州がなければ null */
export function landEpidemic(h: History, e: Epidemic, year: number, here: (x: EpidemicHit) => boolean = () => true): LandEpidemic | null {
  const hits = e.hits.filter((x) => x.turn <= year && here(x));
  if (!hits.length) return null;
  const lost = total(hits.map((x) => x.lost)), before = total(hits.map((x) => x.lost / x.loss)), last = Math.max(...hits.map((x) => x.turn));
  let back: number | null = null;
  for (let y = last + HISTORY_STEP; y <= snapshotAt(h, year).year && back === null; y += HISTORY_STEP) {
    const s = snapshotAt(h, y);
    if (total(hits.map((x) => s.population[x.province])) >= before) back = y;
  }
  return { epidemic: e, hits, lost, rate: lost / before, from: Math.floor(hits[0].at), to: Math.floor(hits[hits.length - 1].at), left: total(hits.map((x) => x.lost * unrecovered(year - x.turn))) / lost, back };
}
const all = (h: History, year: number, here?: (x: EpidemicHit) => boolean) => epidemicsTo(h, year).map((e) => landEpidemic(h, e, year, here)).filter((x): x is LandEpidemic => !!x);
/** 世界の疫病の記録（古い順） */
export const worldEpidemics = (h: History, year: number): LandEpidemic[] => all(h, year);
export const isMajor = (e: Epidemic, lost: number): boolean => lost >= EPI.major * e.people;

export interface NationEpidemics {
  id: number;
  year: number;
  founded: number;
  /** 領土で流行した疫病（新しい順）。領土は、届いた 10 年の記録 */
  list: LandEpidemic[];
}
/** 国の内訳。その年に国がない・疫病の記録を持たない歴史なら null */
export function nationEpidemics(h: History, id: number, year: number): NationEpidemics | null {
  const s = snapshotAt(h, year);
  if (!h.epidemics || !((s.capital[id] ?? -1) >= 0)) return null;
  return { id, year: s.year, founded: h.polities[id].founded, list: all(h, s.year, (x) => snapshotAt(h, x.turn).owner[x.province] === id).reverse() };
}

export interface ProvinceEpidemic { province: number; year: number; count: number; last: LandEpidemic; hit: EpidemicHit }
/** 州で流行した最後の疫病。表示年までになければ null */
export function provinceEpidemic(h: History, i: number, year: number): ProvinceEpidemic | null {
  const y = snapshotAt(h, year).year, list = all(h, y, (x) => x.province === i), last = list.at(-1);
  return last ? { province: i, year: y, count: list.length, last, hit: last.hits[0] } : null;
}

export const PATH_NAME: Record<EpidemicPath, string> = { origin: '始まりの州', land: '陸の交易路', sea: '近海の交易路', ocean: '外洋の航路', migration: '陸の人の移動' };
export const spanText = (x: LandEpidemic): string => (x.from === x.to ? `${x.from} 年` : `${x.from}〜${x.to} 年`);
/** 届いたつながりの内訳（0 の項は書かない） */
export const pathsText = (x: LandEpidemic): string =>
  (Object.keys(PATH_NAME) as EpidemicPath[]).map((k) => [k, x.hits.filter((v) => v.by === k).length] as const).filter(([, n]) => n > 0).map(([k, n]) => `${PATH_NAME[k]} ${n}`).join('・');
export function recoveryText(x: LandEpidemic, year: number): string {
  if (x.back !== null) return `流行した州の人口は ${x.back} 年の記録で流行の前の数に戻った`;
  return `流行した州の人口は ${year} 年の記録で流行の前の数に戻っていない（減った分のうち残る見込み ${saltPct(x.left)}）`;
}
export const landEpidemicText = (x: LandEpidemic, year: number): string =>
  `${x.hits.length} 州で流行（届いた道: ${pathsText(x)}）。その州の人口の ${saltPct(x.rate)} が減った。${recoveryText(x, year)}`;
/** 記録の年は 10 年の刻みの初めで、その 10 年の流行をまとめて人口に入れる。届いた年が表示年より後になる時だけ、そのことを書く */
export const aheadNote = (year: number, last: number): string => (last > year ? `。${year} 年の記録には、${year}〜${year + HISTORY_STEP - 1} 年の流行で減った分まで入っている` : '');
const lastOf = (list: readonly LandEpidemic[]): number => Math.max(-Infinity, ...list.map((x) => x.to));
export const listNote = (list: readonly LandEpidemic[], year: number): string => aheadNote(year, lastOf(list));
export function nationEpidemicText(c: NationEpidemics): string {
  const span = `建国（${c.founded} 年）から ${c.year} 年までに`;
  return c.list.length ? `${span}、領土で疫病が ${c.list.length} 回流行した。兵は人口に応じて減り、同じ速さで戻る${listNote(c.list, c.year)}` : `${span}、領土で疫病が流行した記録はない`;
}
export function provinceEpidemicText(x: ProvinceEpidemic): string {
  const { hit, last } = x;
  return `${x.year} 年までに ${x.count} 回流行した。最後は ${Math.floor(hit.at)} 年（${hit.by === 'origin' ? 'ここから始まった' : `${PATH_NAME[hit.by]}で届いた`}）。住民の ${saltPct(hit.attack)} がかかり、人口の ${saltPct(hit.loss)} が減った。${recoveryText(last, x.year).replace('流行した州の人口', 'ここの人口')}${aheadNote(x.year, Math.floor(hit.at))}`;
}

export const EPIDEMIC_RULES: readonly string[] = [
  '疫病が起きやすいのは、人口が多く、密度と交易の通行量の高い州。人の少ない時代にはほとんど起きない',
  `広がるのは、交易網の区間（陸・近海・外洋の航路）と陸の人の移動のつながりだけ。交易量の多い道ほど早く、陸は 1 年に最大 ${EPI.landKm} km、海は ${EPI.seaKm} km。1 つの州の流行は ${EPI.stay} 年続き、その間に隣へ届かなければそこで止まる`,
  `歴史は ${HISTORY_STEP} 年ごとに記録する。記録の年から ${HISTORY_STEP} 年の間に届いた流行は、その年の記録の人口にまとめて入れるので、届いた年が記録の年より後になることがある`,
  '込み合わない州には根付かない。一度かかった人は免疫を持つので、同じ土地で続けて大きくは流行しない',
  `免疫は人の入れ替わりで約 ${EPI.immuneYears} 年ごとに 3 分の 1 ほどに減る。病気の種類は分けていない`,
  `減るのは人口だけで、1 つの州で 1 回に最大 ${EPI.lossMax * 100}%。土地の収容力は変わらないので、凶作や大噴火の後の冷え込みとは別の計算`,
  `減った後は出生と人の移動で戻る。目標までの差は ${HISTORY_STEP} 年ごとに ${Math.round(POP_FOLLOW.rise * 100)}% ずつ埋まり、半分戻るのに約 ${recoveryYears(0.5)} 年、9 割戻るのに約 ${recoveryYears(0.1)} 年`,
  '兵は人口に応じて減る。交易の富は、50 年ごとに交易網を引き直すときに、その時の人口で決まり直す。どちらにも疫病だけの倍率は足していない',
  '死者として数えるのは人間だけ。魔族の数は人の人口に対する割合で推定しているので、一緒に減って戻る。魔族が疫病にかかるかは計算していない',
  `年代記に大流行として書くのは、死者が世界の人口の ${EPI.major * 100}% 以上だったものだけ。係数はすべて仮置き。病気の種類・症状と、国の成立や滅亡との結びつきは計算していない`,
];
