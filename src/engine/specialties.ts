// 特産物: 気候・土壌・地形・海・地質・交易路から、どの産物が生まれやすいかを導く。
// 地球の知見（作物・家畜・魚の生育範囲、鉱床の成因）で計算し、マナ由来の産物は分けて持つ。
// 生育範囲は FAO EcoCrop の考え方（絶対下限・適域下限・適域上限・絶対上限の台形）で、値は代表的な範囲の概数（仮置き）。
// 名前は id と分けて持ち、後から変えられる（setSpecialtyNames）。
import { Koppen } from '../types/world';
import { Soil, SOIL_INFO } from './ecology';
import { RESOURCE_INFO, type ResourceType } from './resources';
import { getGrid } from './sphere';
import { snapshotAt, tradeAt, type History } from './history';
import type { Claim } from './nationTraits';

export type SpecialtyCategory = 'crop' | 'livestock' | 'forest' | 'marine' | 'mineral' | 'craft' | 'mana';
export const CATEGORY_LABEL: Record<SpecialtyCategory, string> = {
  crop: '農産物', livestock: '畜産物', forest: '林産物', marine: '海産物', mineral: '鉱物', craft: '加工品', mana: 'マナ由来',
};

/** 州の環境（州内のセルの面積加重平均など） */
export interface ProvinceEnv {
  T: number;
  /** 最暖月・最寒月の気温 */
  Tw: number;
  Tc: number;
  P: number;
  summerDry: number;
  koppen: number;
  soilShare: Record<number, number>;
  fertility: number;
  slope: number;
  elev: number;
  irrigable: number;
  coastal: boolean;
  riverMouth: boolean;
  lake: boolean;
  /** 接する海: 気温（表層水温の代わり）・水温偏差（寒流 −）・大陸棚（水深 200 m 以浅）の割合 */
  seaT: number;
  seaAnom: number;
  shelf: number;
  hasSea: boolean;
  res: Record<ResourceType, number>;
  pastoral: number;
  agriculture: number;
  npp: number;
  mana: number;
  uptake: number;
  magicBiomass: number;
  aggression: number;
  sanctuary: number;
}

interface Factor { v: number; why: string }
interface SpecialtyDef {
  id: string;
  name: string;
  category: SpecialtyCategory;
  basis: 'earth' | 'mana';
  /** 産地として成り立つ理由の要約（淡路の玉ねぎの説明のような形） */
  summary: string;
  /** 交易路が必要（加工品・遠くへ運んで価値が出るもの） */
  market?: boolean;
  factors: (e: ProvinceEnv) => Factor[];
}

/** 台形の適性: a 未満 0、a〜b で 0→1、b〜c で 1、c〜d で 1→0 */
const band = (x: number, a: number, b: number, c: number, d: number) =>
  x <= a || x >= d ? 0 : x < b ? (x - a) / (b - a) : x <= c ? 1 : (d - x) / (d - c);
const f1 = (v: number) => v.toFixed(0);
const soilName = (e: ProvinceEnv) => {
  let best = 0, bv = 0;
  for (const [k, v] of Object.entries(e.soilShare)) if (v > bv) { bv = v; best = Number(k); }
  return SOIL_INFO[best]?.name ?? '—';
};
const good = (e: ProvinceEnv, ...soils: number[]) => soils.reduce((a, s) => a + (e.soilShare[s] ?? 0), 0);
const water = (e: ProvinceEnv, a: number, b: number, c: number, d: number) => Math.max(band(e.P, a, b, c, d), Math.min(1, e.irrigable * 1.5) * band(e.P, -1, 0, c, d));
const tw = (e: ProvinceEnv, a: number, b: number, c: number, d: number, what: string): Factor => ({ v: band(e.Tw, a, b, c, d), why: `最暖月 ${f1(e.Tw)}°C（${what}の適温 ${b}〜${c}°C）` });
const tc = (e: ProvinceEnv, a: number, b: number, c: number, d: number, what: string): Factor => ({ v: band(e.Tc, a, b, c, d), why: `最寒月 ${f1(e.Tc)}°C（${what}: ${a}°C を下回ると育たない）` });
const pr = (e: ProvinceEnv, a: number, b: number, c: number, d: number, what: string, irrig = false): Factor => ({
  v: irrig ? water(e, a, b, c, d) : band(e.P, a, b, c, d),
  why: `年降水量 ${Math.round(e.P)} mm（${what}の適域 ${b}〜${c} mm${irrig ? `。足りなければ灌漑: 灌漑できる土地 ${Math.round(e.irrigable * 100)}%` : ''}）`,
});
const sea = (e: ProvinceEnv): Factor => ({ v: e.hasSea ? 1 : 0, why: e.hasSea ? '海に面する' : '海に面していない' });
const ore = (e: ProvinceEnv, r: ResourceType): Factor => ({ v: Math.min(1, Math.max(0, (e.res[r] - 0.3) / 0.4)), why: `${RESOURCE_INFO[r].name}の豊度 ${e.res[r].toFixed(2)}（${RESOURCE_INFO[r].origin}）` });

const DEFS: SpecialtyDef[] = [
  // ---- 農産物
  { id: 'rice', name: '米', category: 'crop', basis: 'earth', summary: '高温の夏と豊富な水、平らな沖積地がそろう', factors: (e) => [
    tw(e, 18, 22, 32, 38, '稲'), pr(e, 800, 1200, 3000, 5000, '稲', true),
    { v: band(e.slope, -1, 0, 8, 25), why: `平均勾配 ${f1(e.slope)} m/km（水田は平地）` },
    { v: 0.6 + 0.4 * good(e, Soil.Alluvial), why: `土壌は主に${soilName(e)}（沖積土 ${Math.round(good(e, Soil.Alluvial) * 100)}%）` },
  ] },
  { id: 'wheat', name: '小麦', category: 'crop', basis: 'earth', summary: '冷涼な冬と温暖で乾いた夏、肥沃な黒土・褐色土がそろう', factors: (e) => [
    tw(e, 12, 16, 24, 30, '小麦'), tc(e, -25, -10, 10, 16, '冬小麦の越冬'), pr(e, 250, 400, 900, 1600, '小麦', true),
    { v: 0.5 + 0.5 * Math.min(1, good(e, Soil.Chernozem, Soil.Cambisol, Soil.Alluvial) * 1.5), why: `土壌は主に${soilName(e)}（草原黒土・褐色土・沖積土 ${Math.round(good(e, Soil.Chernozem, Soil.Cambisol, Soil.Alluvial) * 100)}%）` },
  ] },
  { id: 'barley', name: '大麦', category: 'crop', basis: 'earth', summary: '短い夏や乾燥にも耐え、小麦が育たない冷涼・乾燥地や高地で作られる', factors: (e) => [
    tw(e, 8, 12, 22, 30, '大麦'), pr(e, 200, 300, 800, 1500, '大麦', true),
  ] },
  { id: 'rye', name: 'ライ麦', category: 'crop', basis: 'earth', summary: '寒い冬と痩せた酸性土に耐える', factors: (e) => [
    tw(e, 8, 12, 18, 24, 'ライ麦'), tc(e, -35, -25, 0, 8, 'ライ麦の越冬'), pr(e, 350, 500, 900, 1500, 'ライ麦'),
    { v: 0.6 + 0.4 * good(e, Soil.Podzol, Soil.Cambisol), why: `土壌は主に${soilName(e)}（痩せた土でも育つ）` },
  ] },
  { id: 'millet', name: '雑穀（ヒエ・アワ・モロコシ）', category: 'crop', basis: 'earth', summary: '高温で雨の少ない土地でも実る', factors: (e) => [
    tw(e, 20, 25, 35, 40, '雑穀'), pr(e, 200, 350, 800, 1300, '雑穀'),
  ] },
  { id: 'onion', name: '玉ねぎ', category: 'crop', basis: 'earth', summary: '温暖で生育期が長く、水はけのよい肥沃な土で育ち、収穫期に雨が少ないので乾かして貯蔵・熟成できる', factors: (e) => [
    tw(e, 13, 18, 25, 30, '玉ねぎ'), tc(e, -10, 2, 14, 22, '冬越しの長い栽培期間'),
    pr(e, 350, 500, 1300, 2000, '玉ねぎ'),
    { v: 0.4 + 0.6 * Math.min(1, e.summerDry * 2), why: `夏の乾燥度 ${e.summerDry.toFixed(2)}（収穫期に雨が少ないと、畑で乾かして貯蔵できる）` },
    { v: Math.min(1, 0.3 + e.fertility), why: `土壌の肥沃度 ${e.fertility.toFixed(2)}（${soilName(e)}）` },
    { v: band(e.slope, -1, 0, 15, 40), why: `平均勾配 ${f1(e.slope)} m/km（水はけのよい平地〜緩斜面）` },
  ] },
  { id: 'grape', name: 'ブドウとワイン', category: 'crop', basis: 'earth', market: true, summary: '夏に乾き冬が穏やかで、水はけのよい斜面があり、樽で運んで売る交易路がある', factors: (e) => [
    tw(e, 16, 20, 27, 33, 'ブドウ'), tc(e, -15, -3, 10, 16, 'ブドウの冬越し'), pr(e, 300, 500, 900, 1500, 'ブドウ'),
    { v: 0.3 + 0.7 * Math.min(1, e.summerDry * 1.8), why: `夏の乾燥度 ${e.summerDry.toFixed(2)}（実る時期の乾燥で病気が少なく糖度が上がる）` },
    { v: band(e.slope, 2, 10, 80, 200), why: `平均勾配 ${f1(e.slope)} m/km（日当たりと水はけのよい斜面）` },
  ] },
  { id: 'olive', name: 'オリーブと油', category: 'crop', basis: 'earth', summary: '夏に乾き、冬も霜がほとんど降りない', factors: (e) => [
    tc(e, -7, 3, 13, 18, 'オリーブ'), tw(e, 20, 23, 30, 36, 'オリーブ'), pr(e, 200, 400, 800, 1200, 'オリーブ'),
    { v: Math.min(1, e.summerDry * 2), why: `夏の乾燥度 ${e.summerDry.toFixed(2)}（地中海性の気候で育つ）` },
  ] },
  { id: 'tea', name: '茶', category: 'crop', basis: 'earth', market: true, summary: '雨が多く霜の少ない丘陵の斜面で、酸性の土に育つ', factors: (e) => [
    tw(e, 18, 22, 30, 35, '茶'), tc(e, -5, 2, 20, 26, '茶'), pr(e, 1100, 1500, 3000, 5000, '茶'),
    { v: band(e.slope, 3, 15, 150, 350), why: `平均勾配 ${f1(e.slope)} m/km（水はけのよい丘陵）` },
    { v: 0.5 + 0.5 * Math.min(1, good(e, Soil.Andosol, Soil.Laterite, Soil.Podzol, Soil.Cambisol) * 1.5), why: `土壌は主に${soilName(e)}（茶は酸性の土を好む）` },
  ] },
  { id: 'citrus', name: '柑橘', category: 'crop', basis: 'earth', summary: '冬が暖かく霜がまれで、日差しの強い夏がある', factors: (e) => [
    tc(e, -4, 6, 20, 26, '柑橘'), tw(e, 20, 24, 32, 38, '柑橘'), pr(e, 400, 900, 2000, 3000, '柑橘', true),
  ] },
  { id: 'cotton', name: '綿', category: 'crop', basis: 'earth', market: true, summary: '霜の降りない長く暑い夏と、灌漑か十分な雨がある', factors: (e) => [
    tw(e, 20, 25, 33, 40, '綿'), tc(e, -5, 5, 25, 30, '綿の栽培期間'), pr(e, 500, 700, 1500, 2200, '綿', true),
  ] },
  { id: 'flax', name: '亜麻と亜麻布', category: 'crop', basis: 'earth', summary: '冷涼で湿った夏に繊維がよく伸びる', factors: (e) => [
    tw(e, 12, 15, 20, 25, '亜麻'), pr(e, 400, 600, 1100, 1600, '亜麻'),
  ] },
  { id: 'sugarcane', name: 'サトウキビと砂糖', category: 'crop', basis: 'earth', market: true, summary: '一年中暑く、雨か灌漑の水が豊富', factors: (e) => [
    tw(e, 22, 26, 34, 40, 'サトウキビ'), tc(e, 10, 18, 30, 35, 'サトウキビ'), pr(e, 1000, 1500, 3000, 5000, 'サトウキビ', true),
  ] },
  { id: 'date', name: 'ナツメヤシ', category: 'crop', basis: 'earth', summary: '極度に暑く乾いた砂漠で、川や湧水の水が根に届く（オアシス）', factors: (e) => [
    tw(e, 28, 32, 40, 46, 'ナツメヤシ'), { v: band(e.P, -1, 0, 200, 500), why: `年降水量 ${Math.round(e.P)} mm（実る時期の雨は害になる）` },
    { v: Math.min(1, e.irrigable * 2 + (e.lake ? 0.5 : 0)), why: `灌漑できる土地 ${Math.round(e.irrigable * 100)}%${e.lake ? '・湖がある' : ''}（地下水や川の水が要る）` },
  ] },
  { id: 'spice', name: '胡椒などの香辛料', category: 'crop', basis: 'earth', market: true, summary: '一年中高温多湿の熱帯林で育つ', factors: (e) => [
    tc(e, 15, 20, 30, 35, '胡椒'), pr(e, 1500, 2000, 4000, 6000, '胡椒'),
  ] },
  // ---- 畜産物
  { id: 'wool', name: '羊毛', category: 'livestock', basis: 'earth', market: true, summary: '耕作には乾きすぎる草原や冷涼な高地で、羊を放牧する', factors: (e) => [
    pr(e, 150, 250, 700, 1200, '羊の放牧'), tw(e, 6, 10, 24, 32, '羊'),
    { v: Math.min(1, e.pastoral / Math.max(1e-6, e.pastoral + e.agriculture) * 1.6), why: `収容力のうち牧畜の割合 ${Math.round((e.pastoral / Math.max(1e-6, e.pastoral + e.agriculture)) * 100)}%` },
  ] },
  { id: 'horse', name: '馬', category: 'livestock', basis: 'earth', summary: '広い草原の牧草で、多くの馬を養える', factors: (e) => [
    { v: e.koppen === Koppen.BS ? 1 : e.koppen === Koppen.D || e.koppen === Koppen.Cfb ? 0.4 : 0.1, why: `気候区分（ステップ・草原が最適）` },
    { v: 0.4 + 0.6 * good(e, Soil.Chernozem), why: `草原黒土 ${Math.round(good(e, Soil.Chernozem) * 100)}%` },
    { v: band(e.slope, -1, 0, 20, 60), why: `平均勾配 ${f1(e.slope)} m/km（平らな草原）` },
  ] },
  { id: 'cheese', name: 'チーズとバター', category: 'livestock', basis: 'earth', market: true, summary: '涼しく湿った牧草地で乳牛を飼い、涼しい気候で乳を熟成して日持ちさせる', factors: (e) => [
    tw(e, 11, 14, 21, 26, '乳牛と熟成'), pr(e, 500, 800, 1600, 2500, '牧草'),
    { v: e.koppen === Koppen.Cfb ? 1 : e.koppen === Koppen.D || e.koppen === Koppen.Cfa ? 0.6 : 0.3, why: '気候区分（西岸海洋性の牧草地が最適）' },
  ] },
  { id: 'fur', name: '毛皮', category: 'livestock', basis: 'earth', market: true, summary: '冬の長い北方の森で、厚い冬毛の獣が獲れる', factors: (e) => [
    tc(e, -50, -40, -10, 0, '冬毛の獣'), tw(e, 6, 10, 18, 22, '北方林'), { v: Math.min(1, e.npp / 600), why: `一次生産 ${Math.round(e.npp)} g/m²/年（森の豊かさ）` },
  ] },
  { id: 'honey', name: '蜂蜜と蜜蝋', category: 'livestock', basis: 'earth', summary: '花の多い温帯の森と野で、ミツバチを飼う', factors: (e) => [
    tw(e, 14, 18, 28, 33, 'ミツバチ'), pr(e, 400, 600, 1500, 2200, '蜜源の花'), { v: Math.min(1, e.npp / 900), why: `一次生産 ${Math.round(e.npp)} g/m²/年（蜜源の植物）` },
  ] },
  // ---- 林産物
  { id: 'timber', name: '木材', category: 'forest', basis: 'earth', summary: '一次生産の高い森林が広がる', factors: (e) => [ore(e, 'timber')] },
  // ---- 海産物
  { id: 'cod', name: 'タラ', category: 'marine', basis: 'earth', summary: '冷たい海の広い大陸棚に群れる', factors: (e) => [
    sea(e), { v: band(e.seaT, -3, 0, 8, 13), why: `沿岸の水温（気温で代用）${f1(e.seaT)}°C（タラの適温 0〜8°C）` }, { v: Math.min(1, e.shelf * 2), why: `大陸棚（水深 200 m 以浅）の割合 ${Math.round(e.shelf * 100)}%` },
  ] },
  { id: 'herring', name: 'ニシン', category: 'marine', basis: 'earth', summary: '冷たい大陸棚の海で、春に浅瀬へ産卵に来る', factors: (e) => [
    sea(e), { v: band(e.seaT, -1, 3, 12, 16), why: `沿岸の水温 ${f1(e.seaT)}°C（ニシンの適温 3〜12°C）` }, { v: Math.min(1, e.shelf * 2), why: `大陸棚の割合 ${Math.round(e.shelf * 100)}%` },
  ] },
  { id: 'sardine', name: 'イワシ・カタクチイワシ', category: 'marine', basis: 'earth', summary: '寒流の湧昇で栄養塩が上がり、プランクトンが増える海に群れる', factors: (e) => [
    sea(e), { v: band(-e.seaAnom, 0, 0.8, 4, 8), why: `水温偏差 ${e.seaAnom.toFixed(1)}°C（寒流・湧昇ほど負）` }, { v: band(e.seaT, 8, 12, 22, 27), why: `沿岸の水温 ${f1(e.seaT)}°C（適温 12〜22°C）` },
  ] },
  { id: 'tuna', name: 'マグロ・カツオ', category: 'marine', basis: 'earth', summary: '暖流に乗って回遊する大型魚が沿岸に近づく', factors: (e) => [
    sea(e), { v: band(e.seaT, 15, 19, 29, 32), why: `沿岸の水温 ${f1(e.seaT)}°C（回遊の適温 19〜29°C）` }, { v: band(e.seaAnom, -1, 0.3, 5, 8), why: `水温偏差 ${e.seaAnom.toFixed(1)}°C（暖流ほど正）` },
  ] },
  { id: 'oyster', name: '牡蠣と海藻', category: 'marine', basis: 'earth', summary: '川が栄養を運ぶ浅い内湾・河口で、温和な水温の海に育つ', factors: (e) => [
    sea(e), { v: band(e.seaT, 4, 10, 22, 28), why: `沿岸の水温 ${f1(e.seaT)}°C（適温 10〜22°C）` }, { v: Math.min(1, e.shelf * 2), why: `浅い海（大陸棚）の割合 ${Math.round(e.shelf * 100)}%` },
    { v: e.riverMouth ? 1 : 0.4, why: e.riverMouth ? '大河の河口がある（川が栄養塩を運ぶ）' : '大河の河口はない' },
  ] },
  { id: 'pearl', name: '真珠', category: 'marine', basis: 'earth', market: true, summary: '暖かく澄んだ浅い海に真珠貝が育つ', factors: (e) => [
    sea(e), { v: band(e.seaT, 21, 24, 30, 33), why: `沿岸の水温 ${f1(e.seaT)}°C（真珠貝の適温 24〜30°C）` }, { v: Math.min(1, e.shelf * 2), why: `浅い海の割合 ${Math.round(e.shelf * 100)}%` },
  ] },
  { id: 'seasalt', name: '海塩', category: 'marine', basis: 'earth', summary: '雨が少なく日差しの強い海岸で、海水を干して塩をとる', factors: (e) => [
    sea(e), { v: band(e.P, -1, 0, 600, 1300), why: `年降水量 ${Math.round(e.P)} mm（少ないほど塩田が乾く）` }, tw(e, 16, 22, 40, 46, '塩田の蒸発'),
  ] },
  // ---- 鉱物
  { id: 'copper', name: '銅', category: 'mineral', basis: 'earth', summary: RESOURCE_INFO.copper.origin, factors: (e) => [ore(e, 'copper')] },
  { id: 'gold', name: '金', category: 'mineral', basis: 'earth', summary: RESOURCE_INFO.gold.origin, factors: (e) => [ore(e, 'gold')] },
  { id: 'silver', name: '銀', category: 'mineral', basis: 'earth', summary: '火山弧の浅い熱水鉱床では、金・銅とともに銀が沈殿する（浅熱水性鉱床・斑岩鉱床の随伴）', factors: (e) => [
    { v: Math.min(1, Math.max(0, (Math.max(e.res.copper * 0.8, e.res.gold) - 0.3) / 0.4)), why: `火山弧の鉱化（銅 ${e.res.copper.toFixed(2)}・金 ${e.res.gold.toFixed(2)}）に伴う` },
    { v: 0.5 + 0.5 * good(e, Soil.Andosol), why: `火山灰土 ${Math.round(good(e, Soil.Andosol) * 100)}%（近くに火山がある）` },
  ] },
  { id: 'iron', name: '鉄', category: 'mineral', basis: 'earth', summary: RESOURCE_INFO.iron.origin, factors: (e) => [ore(e, 'iron')] },
  { id: 'tin', name: '錫', category: 'mineral', basis: 'earth', summary: RESOURCE_INFO.tin.origin, factors: (e) => [ore(e, 'tin')] },
  { id: 'coal', name: '石炭', category: 'mineral', basis: 'earth', summary: RESOURCE_INFO.coal.origin, factors: (e) => [ore(e, 'coal')] },
  { id: 'rocksalt', name: '岩塩', category: 'mineral', basis: 'earth', summary: RESOURCE_INFO.salt.origin, factors: (e) => [ore(e, 'salt')] },
  { id: 'sulfur', name: '硫黄と黒曜石', category: 'mineral', basis: 'earth', summary: '沈み込み帯の火山の噴気孔に硫黄が、溶岩の急冷で黒曜石ができる', factors: (e) => [
    { v: Math.min(1, good(e, Soil.Andosol) * 2), why: `火山灰土 ${Math.round(good(e, Soil.Andosol) * 100)}%（活火山の近く）` },
    { v: Math.min(1, e.res.copper * 1.5 + 0.2), why: `火山弧の鉱化（銅の豊度 ${e.res.copper.toFixed(2)}）` },
  ] },
  { id: 'marble', name: '大理石', category: 'mineral', basis: 'earth', summary: '大陸の衝突で石灰岩が熱と圧力を受けて変わる', factors: (e) => [
    { v: Math.min(1, Math.max(0, (e.res.tin - 0.2) / 0.4)), why: `大陸衝突帯（錫の豊度 ${e.res.tin.toFixed(2)} で代用）` },
    { v: band(e.slope, 5, 20, 400, 800), why: `平均勾配 ${f1(e.slope)} m/km（山地で岩が露出する）` },
  ] },
  // ---- 加工品（原料 + 燃料 + 交易路）
  { id: 'ironware', name: '鉄器・刀剣', category: 'craft', basis: 'earth', market: true, summary: '鉄鉱石と、炉を焚く木炭か石炭がそろい、製品を売る交易路がある', factors: (e) => [
    ore(e, 'iron'), { v: Math.min(1, Math.max(e.res.timber, e.res.coal) * 1.5), why: `燃料（木材 ${e.res.timber.toFixed(2)}・石炭 ${e.res.coal.toFixed(2)}）` },
  ] },
  { id: 'silk', name: '絹', category: 'craft', basis: 'earth', market: true, summary: '温暖湿潤で桑がよく育ち、手間のかかる養蚕を支える人口と、遠くへ売る交易路がある', factors: (e) => [
    tw(e, 20, 24, 30, 35, '桑と養蚕'), tc(e, -10, 0, 12, 18, '桑'), pr(e, 700, 1000, 2000, 3000, '桑'),
  ] },
  { id: 'porcelain', name: '陶磁器', category: 'craft', basis: 'earth', market: true, summary: '花崗岩が湿潤な気候で風化した白い粘土（カオリン）と、窯を焚く薪がある', factors: (e) => [
    { v: Math.min(1, Math.max(0, (e.res.tin - 0.15) / 0.4)), why: `花崗岩の地域（大陸衝突帯、錫の豊度 ${e.res.tin.toFixed(2)} で代用）` },
    pr(e, 700, 1100, 2500, 4000, '花崗岩の風化'), { v: Math.min(1, e.res.timber * 1.5 + 0.2), why: `窯の薪（木材 ${e.res.timber.toFixed(2)}）` },
  ] },
  // ---- マナ由来（架空の要素。地球ではありえない産物はマナが担う）
  { id: 'manacrystal', name: '魔石', category: 'mana', basis: 'mana', market: true, summary: '雨で落ちたマナが川に運ばれ、湖・塩原・三角州で結晶化する', factors: (e) => [ore(e, 'manaCrystal')] },
  { id: 'manaherb', name: '霊草（マナを蓄える薬草）', category: 'mana', basis: 'mana', market: true, summary: 'マナの濃い土地で、植物が根や葉にマナを取り込む（生物による吸収量で計算）', factors: (e) => [
    { v: Math.min(1, Math.max(0, (e.mana - 1) / 2)), why: `マナ指数 ${e.mana.toFixed(2)}（陸の中央値 = 1）` },
    { v: Math.min(1, e.npp / 1000), why: `一次生産 ${Math.round(e.npp)} g/m²/年（植物がよく育つ）` },
  ] },
  { id: 'beastparts', name: '魔獣の角・皮・魔核', category: 'mana', basis: 'mana', market: true, summary: 'マナを取り込んだ生き物（魔性生物）が多く、狩れば素材になる', factors: (e) => [
    { v: Math.min(1, Math.max(0, (e.magicBiomass - 1) / 2)), why: `魔性生物量 ${e.magicBiomass.toFixed(2)}（陸の中央値 = 1）` },
    { v: 1 - 0.5 * e.aggression, why: `魔物の攻撃性 ${e.aggression.toFixed(2)}（狂暴なほど狩りは危険）` },
  ] },
  { id: 'springwater', name: '地脈の泉水', category: 'mana', basis: 'mana', market: true, summary: '地脈からマナが噴き出す泉の水を、治癒や儀式に用いる（効き目は計算していない）', factors: (e) => [
    { v: Math.min(1, Math.max(0, (e.sanctuary - 0.3) / 0.5)), why: `聖地度 ${e.sanctuary.toFixed(2)}` },
  ] },
];

/** 名前の上書き（id → 名前）。架空世界の呼び名に後から変えられる */
let NAME_OVERRIDES: Record<string, string> = {};
export function setSpecialtyNames(names: Record<string, string>): void { NAME_OVERRIDES = { ...names }; }
export const SPECIALTY_DEFS: readonly { id: string; name: string; category: SpecialtyCategory; basis: 'earth' | 'mana' }[] = DEFS;
export const specialtyName = (id: string) => NAME_OVERRIDES[id] || DEFS.find((d) => d.id === id)?.name || id;

/** 産地として採る最低の適性 */
export const SPECIALTY_MIN = 0.35;

interface Static {
  env: ProvinceEnv[];
  /** 定義ごと・州ごとの適性 0..1（交易路を除く） */
  score: Float32Array[];
  /** 定義ごとの、陸の州の平均適性（面積加重） */
  worldMean: number[];
}
const staticCache = new WeakMap<History, Static>();

function buildEnv(h: History): ProvinceEnv[] {
  const w = h.world;
  const g = getGrid();
  const c = w.climate, eco = w.ecology;
  const W = g.W;
  return h.map.provinces.map((p) => {
    let A = 0, T = 0, amp = 0, P = 0, sd = 0, fert = 0, sl = 0, el = 0, irr = 0, past = 0, ag = 0, npp = 0, mana = 0, upt = 0, mb = 0, agg = 0;
    const soil: Record<number, number> = {};
    const kop = new Map<number, number>();
    const res = Object.fromEntries(Object.keys(w.resources).map((k) => [k, 0])) as Record<ResourceType, number>;
    const seaCells = new Set<number>();
    for (const i of p.cells) {
      const a = g.area[i];
      A += a;
      T += a * c.temperature[i]; amp += a * c.amplitude[i]; P += a * c.precipitation[i]; sd += a * c.summerDry[i];
      fert += a * eco.fertility[i]; sl += a * eco.slope[i]; el += a * w.elevation[i]; irr += a * eco.irrigable[i];
      past += a * eco.pastoral[i]; ag += a * eco.agriculture[i]; npp += a * eco.npp[i];
      mana += a * w.mana.index[i]; upt += a * w.mana.uptake[i]; mb += a * w.monsters.magicBiomass[i]; agg += a * w.monsters.aggression[i];
      soil[eco.soil[i]] = (soil[eco.soil[i]] ?? 0) + a;
      kop.set(c.koppen[i], (kop.get(c.koppen[i]) ?? 0) + a);
      for (const k of Object.keys(res) as ResourceType[]) res[k] = Math.max(res[k], w.resources[k][i]);
      const r = Math.floor(i / W), col = i % W;
      for (const j of [r * W + ((col + 1) % W), r * W + ((col + W - 1) % W), ...(r > 0 ? [i - W] : []), ...(r < g.H - 1 ? [i + W] : [])]) {
        if (w.elevation[j] < 0 && w.hydrology.lake[j] === 0) seaCells.add(j);
      }
    }
    for (const i of p.lakeCells) res.manaCrystal = Math.max(res.manaCrystal, w.resources.manaCrystal[i]);
    const inv = 1 / Math.max(1e-9, A);
    for (const k of Object.keys(soil)) soil[Number(k)] *= inv;
    let sT = 0, sA = 0, sh = 0;
    for (const j of seaCells) { sT += c.temperature[j]; sA += c.sstAnomaly[j]; if (w.elevation[j] > -200) sh++; }
    const ns = seaCells.size;
    const Tm = T * inv, am = amp * inv;
    return {
      T: Tm, Tw: Tm + am / 2, Tc: Tm - am / 2, P: P * inv, summerDry: sd * inv,
      koppen: [...kop.entries()].reduce((m, x) => (x[1] > m[1] ? x : m), [0, -1])[0],
      soilShare: soil, fertility: fert * inv, slope: sl * inv, elev: el * inv, irrigable: irr * inv,
      coastal: p.coastal, riverMouth: p.riverMouth, lake: p.lakeCells.length > 0,
      seaT: ns ? sT / ns : 0, seaAnom: ns ? sA / ns : 0, shelf: ns ? sh / ns : 0, hasSea: ns > 0,
      res, pastoral: past * inv, agriculture: ag * inv, npp: npp * inv, mana: mana * inv, uptake: upt * inv,
      magicBiomass: mb * inv, aggression: agg * inv, sanctuary: p.sanctuary,
    };
  });
}

const scoreOf = (f: Factor[]) => f.reduce((a, x) => a * Math.max(0, Math.min(1, x.v)), 1);

function staticOf(h: History): Static {
  let st = staticCache.get(h);
  if (st) return st;
  const env = buildEnv(h);
  const P = h.map.provinces;
  const score = DEFS.map((d) => Float32Array.from(env, (e) => scoreOf(d.factors(e))));
  const area = P.map((p) => p.areaKm2);
  const totA = area.reduce((a, b) => a + b, 0);
  const worldMean = score.map((sc) => sc.reduce((a, v, i) => a + v * area[i], 0) / Math.max(1e-9, totA));
  st = { env, score, worldMean };
  staticCache.set(h, st);
  return st;
}

export interface SpecialtyItem {
  id: string;
  name: string;
  category: SpecialtyCategory;
  basis: 'earth' | 'mana';
  /** 領内の適性（面積加重平均 0..1） */
  suitability: number;
  /** 世界の陸の平均に対する比（特化の度合い） */
  advantage: number;
  /** 適性が高い州（上位 3） */
  provinces: number[];
  /** 産地として成り立つ理由の要約 */
  summary: string;
  /** 理由（代表の州の値と、地球の生育範囲・成因）。値は計算値、範囲は地球の知見に基づくモデル */
  reasons: Claim[];
}

export interface NationSpecialties {
  /** 地球の知見で導いた特産（並びは 適性 × 特化の度合い） */
  items: SpecialtyItem[];
  /** マナ由来の特産（架空の要素） */
  mana: SpecialtyItem[];
}

/** 交易路の要件: 加工品・遠くへ運んで価値が出る産物は、交易の通行量で産地としての成り立ちやすさが変わる */
const marketFactor = (traffic: number) => 0.35 + 0.65 * Math.min(1, traffic / 0.3);

export function specialtiesOf(h: History, id: number, year: number): NationSpecialties {
  const st = staticOf(h);
  const s = snapshotAt(h, year);
  const tr = tradeAt(h, year);
  const P = h.map.provinces;
  const mine: number[] = [];
  for (let i = 0; i < s.owner.length; i++) if (s.owner[i] === id) mine.push(i);
  const totA = mine.reduce((a, i) => a + P[i].areaKm2, 0);
  const all: SpecialtyItem[] = [];
  DEFS.forEach((d, k) => {
    const sc = (i: number) => st.score[k][i] * (d.market ? marketFactor(tr.traffic[i] ?? 0) : 1);
    let suit = 0;
    for (const i of mine) suit += sc(i) * P[i].areaKm2;
    suit /= Math.max(1e-9, totA);
    const top = [...mine].sort((a, b) => sc(b) - sc(a)).slice(0, 3).filter((i) => sc(i) >= SPECIALTY_MIN);
    if (top.length === 0) return;
    const best = top[0];
    const advantage = suit / Math.max(1e-6, st.worldMean[k]);
    const e = st.env[best];
    const reasons: Claim[] = d.factors(e).map((f) => ({ kind: (d.basis === 'mana' ? 'fiction' : 'model') as Claim['kind'], text: `${f.why} → 適性 ${Math.max(0, Math.min(1, f.v)).toFixed(2)}` }));
    if (d.market) reasons.push({ kind: 'fact', text: `交易の通行量 ${(tr.traffic[best] ?? 0).toFixed(2)}（世界最大 = 1。遠くへ運んで売るので、交易路が多いほど産地として成り立つ）→ 係数 ${marketFactor(tr.traffic[best] ?? 0).toFixed(2)}` });
    reasons.push({ kind: 'fact', text: `代表の州の適性 ${sc(best).toFixed(2)}（各要因の積）、領内の平均 ${suit.toFixed(3)}、世界の陸の平均の ${advantage.toFixed(1)} 倍` });
    all.push({ id: d.id, name: specialtyName(d.id), category: d.category, basis: d.basis, suitability: suit, advantage, provinces: top, summary: d.summary, reasons });
  });
  const rank = (x: SpecialtyItem) => x.suitability * Math.min(4, x.advantage);
  const pick = (xs: SpecialtyItem[]) => xs.filter((x) => x.advantage >= 1.2).sort((a, b) => rank(b) - rank(a)).slice(0, 8);
  return { items: pick(all.filter((x) => x.basis === 'earth')), mana: pick(all.filter((x) => x.basis === 'mana')) };
}

/** 州の適性（地図・テスト用）: 定義 id ごとの 0..1（交易路を除く） */
export function provinceSuitability(h: History, defId: string): Float32Array {
  const k = DEFS.findIndex((d) => d.id === defId);
  return staticOf(h).score[k];
}
export const provinceEnv = (h: History, i: number) => staticOf(h).env[i];
