// 次の作業 47 周目（docs/fix-report.md 次の作業 47 周目）: 食の非対称 = 人間向け・魔族向けの食料が採れる土地の内訳（読み取り関数）。画面・試験・監査が同じ関数を使う。
// 歴史の計算・乱数・保存には使わない。人口・収容力・魔族の数へは戻さない。
//
// 設定（docs/思想・要件.md、食の非対称）: マナをためた動植物を、人間は食べられないが、魔族は食べられる。人間は、マナをためない動植物を主食にすれば濃い土地にも住める。
//
// 式（i = 区画。値は区画の中のマスの面積平均）:
//   m_i = 魔性生物量（大気マナ × 一次生産。陸の中央値 = 1）
//   (1) 魔族向け = m_i > manaMax。動植物がマナをためているとみなす
//   (2) 人間向け = 人間が食べられる物の収容力 ≥ humanMin [人/km²]
//       m_i ≤ manaMax: max(農耕, 牧畜) + 漁労     m_i > manaMax: 農耕 + 漁労（家畜は除く。穀物はマナをためない種類を育て、魚はマナをためないとみなす）
//   (3) 両方 = (1) かつ (2)、どちらでもない = (1) でも (2) でもない。4 つは重ならず、足すと領土になる
// 既存の前提との関係:
//   manaMax は家畜の用途（domestication.ts）と特産の売り先（goodsShare.ts）と同じ境目。穀物の扱いも同じ
//   魔族の推定人口（demonLand.ts）は、同じ m_i から出した魔物の生息密度を食料の代理に使う。ここでは同じ m_i を土地の分類に読み替えるだけで、足したり置き換えたりしない（二重に数えない）
import { nationPopulation } from './demonPopulation';
import { DM_MANA_FOOD_MAX } from './domestication';
import { snapshotAt, type History } from './history';
import { SPLIT_NOTE, splitTenths, tenthsText } from './shareSplit';
import { provinceEnv } from './specialties';
import { getGrid } from './sphere';

export interface FoodParams { humanMin: number; manaMax: number }
/** 境目（仮置き）。humanMin = 人間が食べられる物の収容力の下限 [人/km²]、manaMax = 魔性生物量の境目（陸の中央値 = 1） */
export const FL: FoodParams = { humanMin: 1, manaMax: DM_MANA_FOOD_MAX };
/** 境目を 1 つずつ半分と 2 倍にしたもの */
export const FL_VARIANTS: readonly FoodParams[] = (['humanMin', 'manaMax'] as const).flatMap((k) => [0.5, 2].map((m) => ({ ...FL, [k]: FL[k] * m })));

export type FoodClass = 'human' | 'both' | 'demon' | 'none';
export const FOOD_CLASSES: readonly FoodClass[] = ['human', 'both', 'demon', 'none'];
export const FOOD_NAME: Record<FoodClass, string> = { human: '人間向けだけ', both: '両方', demon: '魔族向けだけ', none: 'どちらでもない' };

export interface ProvinceFood {
  province: number;
  areaKm2: number;
  /** 魔性生物量（陸の中央値 = 1） */
  mana: number;
  /** 収容力 [人/km²] */
  farm: number;
  herd: number;
  fish: number;
}
const cache = new WeakMap<object, ProvinceFood[]>();
/** 区画ごとの元の値。地形と気候とマナだけで決まり、年では変わらない */
export function provinceFoods(h: History): ProvinceFood[] {
  const hit = cache.get(h.map.provinces);
  if (hit) return hit;
  const g = getGrid(), fishing = h.world.ecology.fishing;
  const out = h.map.provinces.map((p, i): ProvinceFood => {
    const e = provinceEnv(h, i);
    let area = 0, fish = 0;
    for (const c of p.cells) { area += g.area[c]; fish += g.area[c] * fishing[c]; }
    return { province: i, areaKm2: p.areaKm2, mana: e.magicBiomass, farm: e.agriculture, herd: e.pastoral, fish: fish / Math.max(1e-12, area) };
  });
  cache.set(h.map.provinces, out);
  return out;
}
/** 式 (2): 人間が食べられる物の収容力 [人/km²] */
export const humanFood = (x: ProvinceFood, p: FoodParams = FL): number => (x.mana > p.manaMax ? x.farm : Math.max(x.farm, x.herd)) + x.fish;
export function foodClass(x: ProvinceFood, p: FoodParams = FL): FoodClass {
  const demon = x.mana > p.manaMax, human = humanFood(x, p) >= p.humanMin;
  return human ? (demon ? 'both' : 'human') : demon ? 'demon' : 'none';
}

export interface FoodRow { key: FoodClass; provinces: number; areaKm2: number; /** 領土の面積に対する割合（丸める前） */ share: number; /** 表に出す割合 [0.1%] */ tenths: number; /** この分類の区画に住む人間（記録） */ human: number }
export interface NationFood {
  id: number;
  year: number;
  provinces: number;
  areaKm2: number;
  rows: FoodRow[];
  /** 境目を振ったときの割合の幅（FL の値を含む） */
  range: Record<FoodClass, [number, number]>;
  /** 領内の区画（面積の大きい順） */
  list: (ProvinceFood & { key: FoodClass })[];
  human: number;
  demon: number;
}
/** 国 id の年 y の内訳。その年に国がなければ null */
export function nationFoodLand(h: History, id: number, year: number): NationFood | null {
  const s = snapshotAt(h, year);
  if (!((s.capital[id] ?? -1) >= 0)) return null;
  const mine = provinceFoods(h).filter((x) => s.owner[x.province] === id), areaKm2 = mine.reduce((a, x) => a + x.areaKm2, 0);
  const areas = (p: FoodParams) => { const m: Record<FoodClass, number> = { human: 0, both: 0, demon: 0, none: 0 }; for (const x of mine) m[foodClass(x, p)] += x.areaKm2; return FOOD_CLASSES.map((k) => m[k]); };
  const base = areas(FL), tenths = splitTenths(base), all = [base, ...FL_VARIANTS.map(areas)], pop = nationPopulation(h, id, s.year);
  const list = mine.map((x) => ({ ...x, key: foodClass(x) })).sort((a, b) => b.areaKm2 - a.areaKm2 || a.province - b.province);
  return {
    id, year: s.year, provinces: mine.length, areaKm2, list, human: pop.human, demon: pop.demon,
    rows: FOOD_CLASSES.map((key, k) => {
      const of = list.filter((x) => x.key === key);
      return { key, provinces: of.length, areaKm2: base[k], share: base[k] / areaKm2, tenths: tenths[k], human: of.reduce((a, x) => a + s.population[x.province], 0) };
    }),
    range: Object.fromEntries(FOOD_CLASSES.map((key, k) => { const v = all.map((a) => a[k] / areaKm2); return [key, [Math.min(...v), Math.max(...v)]]; })) as NationFood['range'],
  };
}

export const rowShare = (c: NationFood, r: FoodRow): string => tenthsText(r.tenths, r.provinces > 0, r.provinces < c.provinces);
const people = (v: number) => (v <= 0 ? '0 人' : v < 1 ? '1 人未満' : v >= 1e6 ? `${(v / 1e6).toFixed(1)} 百万人` : v >= 1e4 ? `${(v / 1e4).toFixed(1)} 万人` : `${Math.round(v)} 人`);
const pct0 = (v: number) => (v > 0 && v < 0.005 ? '1% 未満' : v < 1 && v >= 0.995 ? '99% 以上' : `${Math.round(v * 100)}%`);

/** 分け方（画面で必ず読めるように、表と同じ欄に出す） */
export const FL_RULES: readonly string[] = [
  `魔族向け: 魔性生物量（大気のマナ × 植物の育つ量。陸の中央値 = 1）が ${FL.manaMax} を超える州。動植物がマナをためていて、人間は食べられず、魔族は食べられるとみなす`,
  `人間向け: 人間が食べられる物の収容力が、1 km² あたり ${FL.humanMin} 人以上の州。マナの多い州（${FL.manaMax} を超える）では、家畜を除いて数える。穀物はマナをためない種類を育て、魚はマナをためないとみなす`,
  '両方: 上の 2 つをどちらも満たす州。どちらでもない: どちらも満たさない州（寒さや乾燥で、育つ物が少ない）',
  '州ごとの平均で 1 つに分ける。州の中の違いは見ない。元の値は地形・気候・マナだけで決まるので（灌漑地の塩分は入れない）、割合が動くのは領土が変わったとき',
];
export const FL_NOTES: readonly string[] = [
  '境目の値はすべて仮置き',
  '魔族の人口の推定と同じ魔性生物量を、土地の分類に読み替えたもの。魔族の人口や収容力に足したり、置き換えたりはしていない。人口や歴史の計算にも使っていない',
  '収容力は、灌漑地の塩分で減る分を引く前の値。減る分は「灌漑地の塩分」の欄に出す',
  '魔族がふつうの食べ物を食べる分、食料の運び込み、店や料理の違いは数えていない',
  SPLIT_NOTE,
];

export interface FoodText { lead: string; sums: string; zero: string | null; people: string; gap: string | null; range: string }
export function foodLandText(c: NationFood): FoodText {
  const row = (k: FoodClass) => c.rows.find((r) => r.key === k)!, [H, B, D, N] = FOOD_CLASSES.map(row);
  const pair = (a: FoodRow, b: FoodRow) => tenthsText(a.tenths + b.tenths, a.provinces + b.provinces > 0, a.provinces + b.provinces < c.provinces);
  const none = c.rows.filter((r) => r.provinces === 0).map((r) => `「${FOOD_NAME[r.key]}」`), odd = D.human + N.human;
  const held = [D, N].filter((r) => r.provinces > 0).map((r) => `「${FOOD_NAME[r.key]}」`); // 領内にある分類だけを書く（47 周目の P2-2）
  const few = [...(c.demon < 1 ? ['魔族'] : []), ...(c.human < 1 ? ['人間'] : [])];
  return {
    lead: `${c.year} 年の領土 ${c.provinces} 州を、採れる食料で 4 つに分けた。割合は領土の面積に対するもの`,
    sums: `人間向けが採れる土地は ${pair(H, B)}、魔族向けが採れる土地は ${pair(B, D)}（どちらも「両方」を含む）`,
    zero: none.length ? `${none.join('')}の 0% は、条件に当たる州が領内にないという意味。住民がいないという意味ではない` : null,
    people: `住民は人間 ${people(c.human)}・魔族 ${people(c.demon)}（魔族は概算）。${few.length ? `${few.join('と')}はほぼいないが、` : ''}土地の割合は食料の条件だけで決まり、住民の数とは別`,
    gap: odd >= 1 ? `${held.join('と')}の州にも、人間が${held.length > 1 ? '計 ' : ' '}${people(odd)}住む記録がある。人口の計算は、食べ物のマナを見ていない` : null,
    range: `境目を半分か 2 倍にしたときの幅: ${FOOD_CLASSES.map((k) => { const [a, b] = c.range[k].map(pct0); return `${FOOD_NAME[k]} ${a === b ? a : `${a}〜${b}`}`; }).join('、')}`,
  };
}
/** 丸めた値だけでは境目のどちら側か読めないときに、判定の結果を添える（47 周目の P2-1）。over = 境目を満たす側か */
export const edgeText = (v: number, digits: number, edge: number, over: (x: number) => boolean, yes: string, no: string): string => {
  const shown = v.toFixed(digits);
  return over(v) === over(Number(shown)) ? shown : `${shown}（${edge}${over(v) ? yes : no}）`;
};
/** 区画 1 つの元の値と分類 */
export const provinceFoodText = (x: ProvinceFood & { key: FoodClass }): string =>
  `魔性生物量 ${edgeText(x.mana, 2, FL.manaMax, (v) => v > FL.manaMax, '超', '以下')}・収容力は農耕 ${x.farm.toFixed(1)}・牧畜 ${x.herd.toFixed(1)}・漁労 ${x.fish.toFixed(1)} → 人間が食べられる分 ${edgeText(humanFood(x), 1, FL.humanMin, (v) => v >= FL.humanMin, '以上', '未満')}`;
