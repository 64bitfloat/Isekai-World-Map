// 特産物: 3 つを分けて計算する。
//  1. 環境適性: 気候（気温・生育期・霜・季節の降水）・土壌・地形・灌漑の水量・海・地質から、地球の生育範囲で計算する
//     （FAO EcoCrop の考え方: 絶対下限・適域下限・適域上限・絶対上限の台形。値は代表的な範囲の概数で仮置き）
//  2. 利用可能性: 作物・家畜はどこかで栽培化され、農耕とともに伝わる（地球の新石器の拡散は約 1 km/年）。
//     絹・陶磁器・鉄器は技術が要る（発明の年と、技術の伝わる速さ）。技術が届かない土地には、環境が合っても生えない
//  3. 生産代理指数: 利用できる州で、適性 × 働き手（人口）× 交易路（遠くへ運ぶ産物）。実際の生産量・交易量は計算していないので、
//     代理の指数として扱い、世界の代理指数に対する特化係数で特産を決める
// 鉱物は「成因候補」（地質の場がある）と「モデル上の豊度」（資源モデルの豊度が鉱床の閾値以上）を分ける。どちらもモデルの値で、
// 実際の鉱床の存在や成因は確かめていない。
// 利用可能性は参照年までの情報だけで決める（栽培化・発明の地は、その年までに住んでいた州から選ぶ。将来の情報を使わない）。
// マナ由来の産物は分けて持つ。名前は id と分けて持ち、後から変えられる（setSpecialtyNames）。
import { Koppen } from '../types/world';
import { Soil, SOIL_INFO } from './ecology';
import { DEPOSIT_THRESHOLD, oreSetting, RESOURCE_INFO, type OreSetting, type ResourceType } from './resources';
import { getGrid } from './sphere';
import { IRON_START, provinceRef, snapshotAt, tradeAt, type History } from './history';
import { claim, type Claim, type ClaimSubject } from './claims';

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
  /** 夏半年・冬半年の降水 [mm]（気候の季節循環の計算値） */
  Psummer: number;
  Pwinter: number;
  /** 月平均気温が 5°C・10°C・15°C・20°C 以上の月数（年平均と年較差からの正弦近似） */
  grow5: number;
  grow10: number;
  grow15: number;
  grow20: number;
  /** 月平均気温が 0°C 未満の月数（霜・凍結の季節） */
  frostMonths: number;
  /** 灌漑に回せる川の水 [mm/年]（灌漑できる土地に配った量。流量の 3 割を生育期の半年に使う、と仮定） */
  irrMm: number;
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
  /** 鉱床の成因の場（州内のセルの最大） */
  geo: OreSetting;
}

/**
 * 環境適性の要因 1 つ。key は根拠 ID の部分（気温・降水・土壌などを別の ID にする）、subject は対象の由来
 * （マナ・魔物の量は架空、気温・降水・土壌・海は地球。1 つの要因に両方を混ぜない）
 */
interface Factor {
  v: number;
  why: string;
  key?: string;
  subject?: ClaimSubject;
  /** 適性の導出の式（要因ごとの実際の計算。台形・一次式・有無の 0/1 など。説明の範囲や条件の文とは別） */
  formula: string;
}
/** 利用可能性の種類 */
export type SpecialtyAccess = { type: 'wild' } | { type: 'domesticated' } | { type: 'tech'; from: number; why: string } | { type: 'invention'; after: number; kmPerYear: number; why: string };
interface SpecialtyDef {
  id: string;
  name: string;
  category: SpecialtyCategory;
  basis: 'earth' | 'mana';
  /** 産地として成り立つ理由の要約（淡路の玉ねぎの説明のような形） */
  summary: string;
  /** 交易路が必要（加工品・遠くへ運んで価値が出るもの） */
  market?: boolean;
  /** 利用可能性: wild = 人が住めば採れる / domesticated = 栽培化・家畜化されて伝わる / tech = 技術の時代から / invention = ある土地で発明され、ゆっくり伝わる */
  access: SpecialtyAccess;
  factors: (e: ProvinceEnv) => Factor[];
  /** 鉱物: 成因（可能な成因・確認された成因） */
  genesis?: (e: ProvinceEnv) => Claim[];
}

/** 台形の適性: a 未満 0、a〜b で 0→1、b〜c で 1、c〜d で 1→0 */
const band = (x: number, a: number, b: number, c: number, d: number) =>
  x <= a || x >= d ? 0 : x < b ? (x - a) / (b - a) : x <= c ? 1 : (d - x) / (d - c);
/** 台形の式の文字列 */
const bandText = (x: string, a: number, b: number, c: number, d: number) => `台形(${x}; 0 となる下限 ${a}・適域 ${b}〜${c}・0 となる上限 ${d})`;
/** 台形の要因（値と式） */
const bf = (x: number, a: number, b: number, c: number, d: number, name: string) => ({ v: band(x, a, b, c, d), formula: bandText(name, a, b, c, d) });
const f1 = (v: number) => v.toFixed(0);
const soilName = (e: ProvinceEnv) => {
  let best = 0, bv = 0;
  for (const [k, v] of Object.entries(e.soilShare)) if (v > bv) { bv = v; best = Number(k); }
  return SOIL_INFO[best]?.name ?? '—';
};
const good = (e: ProvinceEnv, ...soils: number[]) => soils.reduce((a, s) => a + (e.soilShare[s] ?? 0), 0);
/** 雨だけの適性と、灌漑した畑（灌漑できる土地の割合まで）の適性の大きいほう */
const water = (e: ProvinceEnv, a: number, b: number, c: number, d: number) => Math.max(band(e.P, a, b, c, d), Math.min(1, e.irrigable * 1.5) * band(e.P + e.irrMm, a, b, c, d));
const tw = (e: ProvinceEnv, a: number, b: number, c: number, d: number, what: string): Factor => ({ key: 'tempWarm', ...bf(e.Tw, a, b, c, d, '最暖月の気温 °C'), why: `最暖月 ${f1(e.Tw)}°C（${what}の適温 ${b}〜${c}°C）` });
const tc = (e: ProvinceEnv, a: number, b: number, c: number, d: number, what: string): Factor => ({ key: 'tempCold', ...bf(e.Tc, a, b, c, d, '最寒月の気温 °C'), why: `最寒月 ${f1(e.Tc)}°C（${what}: ${a}°C を下回ると育たない）` });
const pr = (e: ProvinceEnv, a: number, b: number, c: number, d: number, what: string, irrig = false): Factor => ({
  key: irrig ? 'precipIrrigation' : 'precip',
  v: irrig ? water(e, a, b, c, d) : band(e.P, a, b, c, d),
  formula: irrig
    ? `max(${bandText('年降水量 mm', a, b, c, d)}, min(1, 灌漑できる土地の割合 × 1.5) × ${bandText('年降水量 + 灌漑の水 mm', a, b, c, d)})`
    : bandText('年降水量 mm', a, b, c, d),
  why: `年降水量 ${Math.round(e.P)} mm（${what}の適域 ${b}〜${c} mm${irrig ? `。灌漑: 川の水 ${Math.round(e.irrMm)} mm/年を灌漑できる土地 ${Math.round(e.irrigable * 100)}% に` : ''}）`,
});
/**
 * 生育期: 月平均 th°C 以上の月数。a か月以下で 0、b か月以上で 1（要約の月数はこの b と同じにする）。
 * proxy は、この月数を別の条件（霜のない期間など）の代理に使うときの注記（代理であること・計算していないことを書く）
 */
const season = (e: ProvinceEnv, th: 5 | 10 | 15 | 20, a: number, b: number, what: string, proxy?: string): Factor => {
  const m = th === 5 ? e.grow5 : th === 10 ? e.grow10 : th === 15 ? e.grow15 : e.grow20;
  return {
    key: `season${th}`, v: band(m, a - 0.01, b, 13, 14), formula: bandText(`月平均 ${th}°C 以上の月数`, a - 0.01, b, 13, 14),
    why: `月平均 ${th}°C 以上の月 ${m} か月（${what}には ${b} か月以上、${a} か月以下では育たない。月平均は年平均と年較差からの正弦近似${proxy ? `。${proxy}` : ''}）`,
  };
};
const frost = (e: ProvinceEnv, max: number, what: string): Factor => ({ key: 'frost', ...bf(e.frostMonths, -1, -0.5, max, max + 2, '月平均 0°C 未満の月数'), why: `月平均 0°C 未満の月 ${e.frostMonths} か月（霜の代理。日々の霜は計算していない。${what}は ${max} か月まで）` });
const summerRain = (e: ProvinceEnv, c: number, d: number, what: string): Factor => ({ key: 'precipSummer', ...bf(e.Psummer, -1, 0, c, d, '夏半年の降水 mm'), why: `夏半年の降水 ${Math.round(e.Psummer)} mm（${what}: ${c} mm 以下が適す）` });
const sea = (e: ProvinceEnv): Factor => ({ key: 'sea', v: e.hasSea ? 1 : 0, formula: '海に面する = 1、面しない = 0', why: e.hasSea ? '海に面する' : '海に面していない' });
/** 沿岸の水温は、接する海のセルの気温で代用している（海面水温そのものは計算していない） */
const seaTemp = (e: ProvinceEnv, a: number, b: number, c: number, d: number, what: string): Factor => ({ key: 'seaTemp', ...bf(e.seaT, a, b, c, d, '接する海のセルの気温 °C'), why: `沿岸の水温（海の気温で代用）${f1(e.seaT)}°C（${what} ${b}〜${c}°C）` });
const shelf = (e: ProvinceEnv, what = '大陸棚（水深 200 m 以浅）'): Factor => ({ key: 'shelf', v: Math.min(1, e.shelf * 2), formula: 'min(1, 接する海のうち水深 200 m 以浅の割合 × 2)', why: `${what}の割合 ${Math.round(e.shelf * 100)}%` });
const ore = (e: ProvinceEnv, r: ResourceType): Factor => ({ key: `res:${r}`, subject: r === 'manaCrystal' ? 'fictional' : 'earth', v: Math.min(1, Math.max(0, (e.res[r] - 0.3) / 0.4)), formula: `min(1, max(0, (州内の最大の${RESOURCE_INFO[r].name}の豊度 − 0.3) / 0.4))`, why: `${RESOURCE_INFO[r].name}のモデル上の豊度 ${e.res[r].toFixed(2)}` });
/** 架空の対象（マナ・魔物）の要因 */
const fict = (key: string, v: number, why: string, formula: string): Factor => ({ key, v, why, formula, subject: 'fictional' });

/** 成因の場の説明 */
const SETTING_TEXT: Record<'arc' | 'volcanicFront' | 'collision' | 'oldOrogen' | 'craton' | 'sedBasin', string> = {
  arc: '火山弧（沈み込み帯の上盤側、収束境界から 150〜500 km）',
  volcanicFront: '活火山の前線（沈み込み帯の上盤側、収束境界から 300 km 以内）',
  collision: '大陸衝突帯（大陸どうしの収束境界）',
  oldOrogen: '古い造山帯（過去の造山運動の跡。地史を進めた世界でだけ計算される）',
  craton: '安定大陸（クラトン: プレート境界から 900 km 以上離れた古い大陸）',
  sedBasin: '大陸内部の沈降盆地（境界から離れた低地）',
};
type SettingKey = keyof typeof SETTING_TEXT;
/** 成因候補（地質の場の強さ）とモデル上の豊度（資源モデルの豊度が鉱床の閾値以上か）。res を省くと「豊度は計算していない」 */
const genesis = (keys: SettingKey[], res?: ResourceType) => (e: ProvinceEnv): Claim[] => {
  const out: Claim[] = [];
  const g = e.geo;
  const on = keys.filter((k) => g[k] >= 0.2);
  out.push(on.length
    ? claim('model', 'earth', `成因候補（モデル上の地質の場）: ${on.map((k) => `${SETTING_TEXT[k]} 強さ ${g[k].toFixed(2)}`).join('・')}（最寄りの境界まで ${Math.round(g.distanceKm)} km）`)
    : claim('model', 'earth', `成因候補の地質の場は弱い（${keys.map((k) => `${SETTING_TEXT[k].replace(/（.*）/, '')} ${g[k].toFixed(2)}`).join('・')}）`));
  if (res) {
    const v = e.res[res];
    out.push(v >= DEPOSIT_THRESHOLD
      ? claim('computed', res === 'manaCrystal' ? 'fictional' : 'earth', `モデル上の豊度: ${RESOURCE_INFO[res].name} ${v.toFixed(2)} ≥ 鉱床の閾値 ${DEPOSIT_THRESHOLD}（資源モデルの値。実際の鉱床や成因は確かめていない）`, { id: `res:${res}`, target: 'province', test: `豊度 ≥ ${DEPOSIT_THRESHOLD}`, formula: '州内のセルの豊度の最大' })
      : claim('computed', 'earth', `モデル上の豊度は鉱床の閾値未満（${RESOURCE_INFO[res].name} ${v.toFixed(2)} < ${DEPOSIT_THRESHOLD}）`));
  } else {
    out.push(claim('model', 'earth', 'この鉱物の豊度は計算していない（成因候補の地質の場だけ）'));
  }
  return out;
};
const setting = (e: ProvinceEnv, keys: SettingKey[], what: string): Factor => {
  const v = Math.max(...keys.map((k) => e.geo[k]));
  return { v: Math.min(1, v * 1.25), formula: `min(1, max(${keys.join('・')} の場の強さ) × 1.25)`, why: `${what}の場 ${v.toFixed(2)}（${keys.map((k) => SETTING_TEXT[k].replace(/（.*）/, '')).join('・')}）` };
};

/** 綿の霜のない期間は、月平均 15°C 以上の月数（高温期）で代理する（日々の最低気温・無霜日数は計算していない） */
export const COTTON_FROST_PROXY = '霜のない期間の代理: 月平均 15°C 以上の月数による高温期。日々の霜（最低気温 0°C 未満の日）は計算していない';
const DOM = { type: 'domesticated' } as const;
const WILD = { type: 'wild' } as const;
const DEFS: SpecialtyDef[] = [
  // ---- 農産物（栽培化されて伝わる）
  { id: 'rice', name: '米', category: 'crop', basis: 'earth', access: DOM, summary: '条件: 高温の生育期が 4 か月以上続き、水田を満たす雨か灌漑の水があり、平らな沖積地がある', factors: (e) => [
    tw(e, 18, 22, 32, 38, '稲'), season(e, 20, 3, 4, '稲の生育'), pr(e, 800, 1200, 3000, 5000, '稲', true),
    { key: 'slope', ...bf(e.slope, -1, 0, 8, 25, '平均勾配 m/km'), why: `平均勾配 ${f1(e.slope)} m/km（水田は平地）` },
    { key: 'soil', v: 0.6 + 0.4 * good(e, Soil.Alluvial), formula: '0.6 + 0.4 × 沖積土の面積割合', why: `土壌は主に${soilName(e)}（沖積土 ${Math.round(good(e, Soil.Alluvial) * 100)}%）` },
  ] },
  { id: 'wheat', name: '小麦', category: 'crop', basis: 'earth', access: DOM, summary: '条件: 冬を越せる程度の寒さと、月平均 5°C 以上の生育期 5 か月以上（3 か月以下では育たない）、中程度の降水（多すぎると病気が出る）、肥沃な黒土・褐色土', factors: (e) => [
    tw(e, 12, 16, 24, 30, '小麦'), tc(e, -25, -10, 10, 16, '冬小麦の越冬'), season(e, 5, 3, 5, '小麦の生育'), pr(e, 250, 400, 900, 1600, '小麦', true),
    { key: 'soil', v: 0.5 + 0.5 * Math.min(1, good(e, Soil.Chernozem, Soil.Cambisol, Soil.Alluvial) * 1.5), formula: '0.5 + 0.5 × min(1, 草原黒土・褐色土・沖積土の面積割合 × 1.5)', why: `土壌は主に${soilName(e)}（草原黒土・褐色土・沖積土 ${Math.round(good(e, Soil.Chernozem, Soil.Cambisol, Soil.Alluvial) * 100)}%）` },
  ] },
  { id: 'barley', name: '大麦', category: 'crop', basis: 'earth', access: DOM, summary: '条件: 生育期が短く（5°C 以上が 3 か月ほど）乾いた土地や高地でも実る', factors: (e) => [
    tw(e, 8, 12, 22, 30, '大麦'), season(e, 5, 2, 3, '大麦の生育'), pr(e, 200, 300, 800, 1500, '大麦', true),
  ] },
  { id: 'rye', name: 'ライ麦', category: 'crop', basis: 'earth', access: DOM, summary: '条件: 寒い冬と痩せた酸性土に耐える', factors: (e) => [
    tw(e, 8, 12, 18, 24, 'ライ麦'), tc(e, -35, -25, 0, 8, 'ライ麦の越冬'), pr(e, 350, 500, 900, 1500, 'ライ麦'),
    { key: 'soil', v: 0.6 + 0.4 * good(e, Soil.Podzol, Soil.Cambisol), formula: '0.6 + 0.4 × ポドゾル・褐色土の面積割合', why: `土壌は主に${soilName(e)}（痩せた土でも育つ）` },
  ] },
  { id: 'millet', name: '雑穀（ヒエ・アワ・モロコシ）', category: 'crop', basis: 'earth', access: DOM, summary: '条件: 高温の生育期があり、雨が少なくても実る', factors: (e) => [
    tw(e, 20, 25, 35, 40, '雑穀'), season(e, 15, 2, 3, '雑穀の生育'), pr(e, 200, 350, 800, 1300, '雑穀'),
  ] },
  { id: 'onion', name: '玉ねぎ', category: 'crop', basis: 'earth', access: DOM, summary: '条件: 温暖で栽培期間が長く（冬越しを含む）、水はけのよい肥沃な土。収穫期（夏）に雨が少ない土地では畑で乾かして貯蔵・熟成できる', factors: (e) => [
    tw(e, 13, 18, 25, 30, '玉ねぎ'), tc(e, -10, 2, 14, 22, '冬越しの長い栽培期間'), season(e, 10, 5, 7, '玉ねぎの栽培期間'),
    pr(e, 350, 500, 1300, 2000, '玉ねぎ'),
    { key: 'precipSummer', v: 0.4 + 0.6 * band(e.Psummer, -1, 0, 350, 800), formula: `0.4 + 0.6 × ${bandText('夏半年の降水 mm', -1, 0, 350, 800)}`, why: `夏半年の降水 ${Math.round(e.Psummer)} mm（350 mm 以下なら畑で乾かして貯蔵しやすい）` },
    { key: 'fertility', v: Math.min(1, 0.3 + e.fertility), formula: 'min(1, 0.3 + 土壌の肥沃度)', why: `土壌の肥沃度 ${e.fertility.toFixed(2)}（${soilName(e)}）` },
    { key: 'slope', ...bf(e.slope, -1, 0, 15, 40, '平均勾配 m/km'), why: `平均勾配 ${f1(e.slope)} m/km（水はけのよい平地〜緩斜面）` },
  ] },
  { id: 'grape', name: 'ブドウとワイン', category: 'crop', basis: 'earth', access: DOM, market: true, summary: '条件: 10°C 以上の生育期が半年ほどあり、実る夏に雨が少なく、水はけのよい斜面がある', factors: (e) => [
    tw(e, 16, 20, 27, 33, 'ブドウ'), tc(e, -15, -3, 10, 16, 'ブドウの冬越し'), season(e, 10, 5, 6, 'ブドウの成熟'), pr(e, 300, 500, 900, 1500, 'ブドウ'),
    { key: 'precipSummer', v: 0.3 + 0.7 * band(e.Psummer, -1, 0, 300, 700), formula: `0.3 + 0.7 × ${bandText('夏半年の降水 mm', -1, 0, 300, 700)}`, why: `夏半年の降水 ${Math.round(e.Psummer)} mm（実る時期の雨が少ないほど病気が少なく糖度が上がる）` },
    { key: 'slope', ...bf(e.slope, 2, 10, 80, 200, '平均勾配 m/km'), why: `平均勾配 ${f1(e.slope)} m/km（日当たりと水はけのよい斜面）` },
  ] },
  { id: 'olive', name: 'オリーブと油', category: 'crop', basis: 'earth', access: DOM, summary: '条件: 冬の霜がほとんどなく、夏に雨が少ない（地中海性の気候）', factors: (e) => [
    tc(e, -7, 3, 13, 18, 'オリーブ'), tw(e, 20, 23, 30, 36, 'オリーブ'), frost(e, 1, 'オリーブ'), pr(e, 200, 400, 800, 1200, 'オリーブ'),
    summerRain(e, 200, 450, '夏の乾燥に適応した木'),
  ] },
  { id: 'tea', name: '茶', category: 'crop', basis: 'earth', access: DOM, market: true, summary: '条件: 雨が多く霜の少ない丘陵の斜面で、酸性の土', factors: (e) => [
    tw(e, 18, 22, 30, 35, '茶'), tc(e, -5, 2, 20, 26, '茶'), frost(e, 1, '茶'), pr(e, 1100, 1500, 3000, 5000, '茶'),
    { key: 'slope', ...bf(e.slope, 3, 15, 150, 350, '平均勾配 m/km'), why: `平均勾配 ${f1(e.slope)} m/km（水はけのよい丘陵）` },
    { key: 'soil', v: 0.5 + 0.5 * Math.min(1, good(e, Soil.Andosol, Soil.Laterite, Soil.Podzol, Soil.Cambisol) * 1.5), formula: '0.5 + 0.5 × min(1, 火山灰土・ラテライト・ポドゾル・褐色土の面積割合 × 1.5)', why: `土壌は主に${soilName(e)}（茶は酸性の土を好む）` },
  ] },
  { id: 'citrus', name: '柑橘', category: 'crop', basis: 'earth', access: DOM, summary: '条件: 冬が暖かく霜がなく、日差しの強い夏と、雨か灌漑の水がある', factors: (e) => [
    tc(e, -4, 6, 20, 26, '柑橘'), frost(e, 0, '柑橘'), tw(e, 20, 24, 32, 38, '柑橘'), pr(e, 400, 900, 2000, 3000, '柑橘', true),
  ] },
  { id: 'cotton', name: '綿', category: 'crop', basis: 'earth', access: DOM, market: true, summary: '条件: 暑い生育期（月平均 15°C 以上の月）が半年ほど続き（霜のない期間の代理。日々の霜は計算していない）、灌漑か十分な雨がある', factors: (e) => [
    tw(e, 20, 25, 33, 40, '綿'), season(e, 15, 5, 6, '綿の高温期', COTTON_FROST_PROXY), pr(e, 500, 700, 1500, 2200, '綿', true),
  ] },
  { id: 'flax', name: '亜麻と亜麻布', category: 'crop', basis: 'earth', access: DOM, summary: '条件: 冷涼で湿った夏に繊維がよく伸びる', factors: (e) => [
    tw(e, 12, 15, 20, 25, '亜麻'), pr(e, 400, 600, 1100, 1600, '亜麻'),
    { key: 'precipSummer', ...bf(e.Psummer, 150, 250, 700, 1000, '夏半年の降水 mm'), why: `夏半年の降水 ${Math.round(e.Psummer)} mm（生育期に湿り気が要る）` },
  ] },
  { id: 'sugarcane', name: 'サトウキビと砂糖', category: 'crop', basis: 'earth', access: DOM, market: true, summary: '条件: ほぼ一年中暑く（20°C 以上が 9 か月ほど）、雨か灌漑の水が豊富', factors: (e) => [
    tw(e, 22, 26, 34, 40, 'サトウキビ'), tc(e, 10, 18, 30, 35, 'サトウキビ'), season(e, 20, 7, 9, 'サトウキビの生育'), pr(e, 1000, 1500, 3000, 5000, 'サトウキビ', true),
  ] },
  { id: 'date', name: 'ナツメヤシ', category: 'crop', basis: 'earth', access: DOM, summary: '条件: 極度に暑く乾いた砂漠で、川や湧水の水が根に届く（オアシス）', factors: (e) => [
    tw(e, 28, 32, 40, 46, 'ナツメヤシ'), { key: 'precip', ...bf(e.P, -1, 0, 200, 500, '年降水量 mm'), why: `年降水量 ${Math.round(e.P)} mm（実る時期の雨は害になる）` },
    { key: 'oasisWater', v: Math.min(1, e.irrigable * 2 + (e.lake ? 0.5 : 0)) * band(e.irrMm, 0, 200, 1e9, 2e9) + (e.lake ? 0.3 : 0), formula: 'min(1, 灌漑できる土地の割合 × 2 + 湖があれば 0.5) × min(1, 灌漑の水 mm / 200) + 湖があれば 0.3', why: `灌漑できる土地 ${Math.round(e.irrigable * 100)}%・川の水 ${Math.round(e.irrMm)} mm/年${e.lake ? '・湖がある' : ''}（地下水や川の水が要る）` },
  ] },
  { id: 'spice', name: '胡椒などの香辛料', category: 'crop', basis: 'earth', access: DOM, market: true, summary: '条件: 一年中高温多湿の熱帯林', factors: (e) => [
    tc(e, 15, 20, 30, 35, '胡椒'), frost(e, 0, '胡椒'), pr(e, 1500, 2000, 4000, 6000, '胡椒'),
  ] },
  // ---- 畜産物
  { id: 'wool', name: '羊毛', category: 'livestock', basis: 'earth', access: DOM, market: true, summary: '条件: 耕作には乾きすぎる草原や冷涼な高地で、羊を放牧する', factors: (e) => [
    pr(e, 150, 250, 700, 1200, '羊の放牧'), tw(e, 6, 10, 24, 32, '羊'),
    { key: 'pastoralShare', v: Math.min(1, e.pastoral / Math.max(1e-6, e.pastoral + e.agriculture) * 1.6), formula: 'min(1, 牧畜の収容力 / (牧畜 + 農耕の収容力) × 1.6)', why: `収容力のうち牧畜の割合 ${Math.round((e.pastoral / Math.max(1e-6, e.pastoral + e.agriculture)) * 100)}%` },
  ] },
  { id: 'horse', name: '馬', category: 'livestock', basis: 'earth', access: DOM, summary: '条件: 広い草原の牧草で、多くの馬を養える', factors: (e) => [
    { key: 'koppen', v: e.koppen === Koppen.BS ? 1 : e.koppen === Koppen.D || e.koppen === Koppen.Cfb ? 0.4 : 0.1, formula: '最も広い気候区分がステップ（BS）= 1、冷帯（D）・西岸海洋性（Cfb）= 0.4、ほか = 0.1', why: `気候区分（ステップ・草原が最適）` },
    { key: 'soil', v: 0.4 + 0.6 * good(e, Soil.Chernozem), formula: '0.4 + 0.6 × 草原黒土の面積割合', why: `草原黒土 ${Math.round(good(e, Soil.Chernozem) * 100)}%` },
    { key: 'slope', ...bf(e.slope, -1, 0, 20, 60, '平均勾配 m/km'), why: `平均勾配 ${f1(e.slope)} m/km（平らな草原）` },
  ] },
  { id: 'cheese', name: 'チーズとバター', category: 'livestock', basis: 'earth', access: DOM, market: true, summary: '条件: 涼しく湿った牧草地で乳牛を飼い、涼しい気候で乳を熟成して日持ちさせる', factors: (e) => [
    tw(e, 11, 14, 21, 26, '乳牛と熟成'), pr(e, 500, 800, 1600, 2500, '牧草'),
    { key: 'koppen', v: e.koppen === Koppen.Cfb ? 1 : e.koppen === Koppen.D || e.koppen === Koppen.Cfa ? 0.6 : 0.3, formula: '最も広い気候区分が西岸海洋性（Cfb）= 1、冷帯（D）・温暖湿潤（Cfa）= 0.6、ほか = 0.3', why: '気候区分（西岸海洋性の牧草地が最適）' },
  ] },
  { id: 'fur', name: '毛皮', category: 'livestock', basis: 'earth', access: WILD, market: true, summary: '条件: 冬の長い北方の森で、厚い冬毛の獣が獲れる', factors: (e) => [
    tc(e, -50, -40, -10, 0, '冬毛の獣'),
    { key: 'frost', ...bf(e.frostMonths, 2, 4, 12, 13, '月平均 0°C 未満の月数'), why: `0°C 未満の月 ${e.frostMonths} か月（4 か月以上の冬で冬毛が厚くなる）` },
    tw(e, 6, 10, 18, 22, '北方林'), { key: 'npp', v: Math.min(1, e.npp / 600), formula: 'min(1, 一次生産 g/m²/年 / 600)', why: `一次生産 ${Math.round(e.npp)} g/m²/年（森の豊かさ）` },
  ] },
  { id: 'honey', name: '蜂蜜と蜜蝋', category: 'livestock', basis: 'earth', access: WILD, summary: '条件: 花の多い温帯の森と野（野生の巣からも採れる）', factors: (e) => [
    tw(e, 14, 18, 28, 33, 'ミツバチ'), season(e, 10, 4, 6, '花の咲く期間'), pr(e, 400, 600, 1500, 2200, '蜜源の花'), { key: 'npp', v: Math.min(1, e.npp / 900), formula: 'min(1, 一次生産 g/m²/年 / 900)', why: `一次生産 ${Math.round(e.npp)} g/m²/年（蜜源の植物）` },
  ] },
  // ---- 林産物
  { id: 'timber', name: '木材', category: 'forest', basis: 'earth', access: WILD, summary: '条件: 一次生産の高い森林が広がる', factors: (e) => [ore(e, 'timber')] },
  // ---- 海産物
  // 海産物: 沿岸の水温は海の気温で代用、寒流・暖流は海面水温偏差で代用する。湧昇・栄養塩・透明度・貝の分布は計算していない
  { id: 'cod', name: 'タラ', category: 'marine', basis: 'earth', access: WILD, summary: '条件: 冷たい海（海の気温で代用）の広い大陸棚', factors: (e) => [
    sea(e), seaTemp(e, -3, 0, 8, 13, 'タラの適温'), shelf(e),
  ] },
  { id: 'herring', name: 'ニシン', category: 'marine', basis: 'earth', access: WILD, summary: '条件: 冷たい大陸棚の海（地球では春に浅瀬へ産卵に来る）', factors: (e) => [
    sea(e), seaTemp(e, -1, 3, 12, 16, 'ニシンの適温'), shelf(e),
  ] },
  { id: 'sardine', name: 'イワシ・カタクチイワシ', category: 'marine', basis: 'earth', access: WILD, summary: '条件: 海面水温偏差が負（寒流の影響）で、適温の海（地球では寒流の湧昇域に多い。湧昇・栄養塩・プランクトンは計算していない）', factors: (e) => [
    sea(e), { key: 'seaAnomaly', ...bf(-e.seaAnom, 0, 0.8, 4, 8, '−海面水温偏差 °C'), why: `海面水温偏差 ${e.seaAnom.toFixed(1)}°C（負ほど寒流の影響が強い。湧昇は計算していない）` }, seaTemp(e, 8, 12, 22, 27, '適温'),
  ] },
  { id: 'tuna', name: 'マグロ・カツオ', category: 'marine', basis: 'earth', access: WILD, summary: '条件: 海面水温偏差が正（暖流の影響）で、回遊の適温の海（回遊そのものは計算していない）', factors: (e) => [
    sea(e), seaTemp(e, 15, 19, 29, 32, '回遊の適温'), { key: 'seaAnomaly', ...bf(e.seaAnom, -1, 0.3, 5, 8, '海面水温偏差 °C'), why: `海面水温偏差 ${e.seaAnom.toFixed(1)}°C（正ほど暖流の影響が強い）` },
  ] },
  { id: 'oyster', name: '牡蠣と海藻', category: 'marine', basis: 'earth', access: WILD, summary: '条件: 浅い海（大陸棚）と大河の河口があり、温和な水温の海（地球では川が栄養塩を運ぶ。栄養塩は計算していない）', factors: (e) => [
    sea(e), seaTemp(e, 4, 10, 22, 28, '適温'), shelf(e, '浅い海（大陸棚）'),
    { key: 'riverMouth', v: e.riverMouth ? 1 : 0.4, formula: '大河の河口がある = 1、ない = 0.4', why: e.riverMouth ? '大河の河口がある（栄養塩は計算していない）' : '大河の河口はない' },
  ] },
  { id: 'pearl', name: '真珠', category: 'marine', basis: 'earth', access: WILD, market: true, summary: '条件: 暖かい（海の気温で代用）浅い海（大陸棚）。水の透明度と真珠貝の分布は計算していない', factors: (e) => [
    sea(e), seaTemp(e, 21, 24, 30, 33, '地球の真珠貝の適温'), shelf(e, '浅い海（大陸棚）'),
  ] },
  { id: 'seasalt', name: '海塩', category: 'marine', basis: 'earth', access: WILD, summary: '条件: 雨が少なく日差しの強い海岸で、海水を干して塩をとる', factors: (e) => [
    sea(e), { key: 'precip', ...bf(e.P, -1, 0, 600, 1300, '年降水量 mm'), why: `年降水量 ${Math.round(e.P)} mm（少ないほど塩田が乾く）` }, { key: 'precipSummer', ...bf(e.Psummer, -1, 0, 250, 600, '夏半年の降水 mm'), why: `夏半年の降水 ${Math.round(e.Psummer)} mm（塩田を干す季節の雨）` }, tw(e, 16, 22, 40, 46, '塩田の蒸発'),
  ] },
  // ---- 鉱物（成因の場 × 鉱床の豊度。採掘の技術の時代から）
  { id: 'copper', name: '銅', category: 'mineral', basis: 'earth', access: WILD, summary: `地球での典型的な成因: ${RESOURCE_INFO.copper.origin}`, factors: (e) => [ore(e, 'copper')], genesis: genesis(['arc'], 'copper') },
  { id: 'gold', name: '金', category: 'mineral', basis: 'earth', access: WILD, summary: `地球での典型的な成因: ${RESOURCE_INFO.gold.origin}`, factors: (e) => [ore(e, 'gold')], genesis: genesis(['arc', 'collision', 'oldOrogen'], 'gold') },
  { id: 'silver', name: '銀', category: 'mineral', basis: 'earth', access: WILD, summary: '地球での典型的な成因: 火山弧の浅い熱水鉱床で、金・銅とともに沈殿する（浅熱水性鉱床・斑岩鉱床の随伴）', factors: (e) => [
    setting(e, ['arc'], '火山弧'),
    { key: 'associatedOre', v: Math.min(1, Math.max(0, (Math.max(e.res.copper * 0.8, e.res.gold) - 0.3) / 0.4)), formula: 'min(1, max(0, (max(銅の豊度 × 0.8, 金の豊度) − 0.3) / 0.4))', why: `随伴する鉱床（銅 ${e.res.copper.toFixed(2)}・金 ${e.res.gold.toFixed(2)}。銀そのものの豊度は計算していない）` },
  ], genesis: (e) => [...genesis(['arc'])(e).slice(0, 1), e.res.copper >= DEPOSIT_THRESHOLD || e.res.gold >= DEPOSIT_THRESHOLD
    ? claim('computed', 'earth', `モデル上の手がかり: 随伴する銅・金のモデル上の豊度が閾値以上（銅 ${e.res.copper.toFixed(2)}・金 ${e.res.gold.toFixed(2)}、閾値 ${DEPOSIT_THRESHOLD}）。銀の量は計算していない`)
    : claim('computed', 'earth', `随伴する銅・金のモデル上の豊度は閾値未満（銅 ${e.res.copper.toFixed(2)}・金 ${e.res.gold.toFixed(2)} < ${DEPOSIT_THRESHOLD}）`)] },
  { id: 'iron', name: '鉄', category: 'mineral', basis: 'earth', access: { type: 'tech', from: IRON_START, why: '製鉄の技術（鉄器時代）' }, summary: `地球での典型的な成因: ${RESOURCE_INFO.iron.origin}`, factors: (e) => [ore(e, 'iron')], genesis: genesis(['craton'], 'iron') },
  { id: 'tin', name: '錫', category: 'mineral', basis: 'earth', access: WILD, summary: `地球での典型的な成因: ${RESOURCE_INFO.tin.origin}`, factors: (e) => [ore(e, 'tin')], genesis: genesis(['collision', 'oldOrogen'], 'tin') },
  { id: 'coal', name: '石炭', category: 'mineral', basis: 'earth', access: { type: 'tech', from: 1800, why: '石炭を燃料に使う技術（地球では中世の中国・イングランドから。仮置き）' }, summary: `地球での典型的な成因: ${RESOURCE_INFO.coal.origin}`, factors: (e) => [ore(e, 'coal')], genesis: genesis(['sedBasin'], 'coal') },
  { id: 'rocksalt', name: '岩塩', category: 'mineral', basis: 'earth', access: WILD, summary: `地球での典型的な成因: ${RESOURCE_INFO.salt.origin}`, factors: (e) => [ore(e, 'salt')], genesis: (e) => [
    claim('model', 'earth', `成因候補: 乾燥気候（${e.koppen === Koppen.BW ? '砂漠' : e.koppen === Koppen.BS ? 'ステップ' : '乾燥気候ではない'}）の閉じた湖盆・低地${e.lake ? '（湖がある）' : ''}`),
    e.res.salt >= DEPOSIT_THRESHOLD ? claim('computed', 'earth', `モデル上の豊度: 塩 ${e.res.salt.toFixed(2)} ≥ 鉱床の閾値 ${DEPOSIT_THRESHOLD}（蒸発岩の候補。実際の鉱床は確かめていない）`) : claim('computed', 'earth', `モデル上の塩の豊度は閾値未満（${e.res.salt.toFixed(2)} < ${DEPOSIT_THRESHOLD}）`),
  ] },
  { id: 'sulfur', name: '硫黄と黒曜石', category: 'mineral', basis: 'earth', access: WILD, summary: '地球での典型的な成因: 沈み込み帯の活火山の噴気孔に硫黄が、溶岩の急冷で黒曜石ができる', factors: (e) => [
    setting(e, ['volcanicFront'], '活火山の前線'),
    { key: 'soil', v: 0.4 + 0.6 * Math.min(1, good(e, Soil.Andosol) * 2), formula: '0.4 + 0.6 × min(1, 火山灰土の面積割合 × 2)', why: `火山灰土 ${Math.round(good(e, Soil.Andosol) * 100)}%（火山の噴出物が積もった土）` },
  ], genesis: (e) => [...genesis(['volcanicFront'])(e).slice(0, 1), good(e, Soil.Andosol) >= 0.2
    ? claim('computed', 'earth', `モデル上の手がかり: 土壌モデルで火山灰土が州の ${Math.round(good(e, Soil.Andosol) * 100)}%。硫黄の量は計算していない`)
    : claim('computed', 'earth', `火山灰土は州の ${Math.round(good(e, Soil.Andosol) * 100)}% で、火山の噴出物の手がかりは弱い`)] },
  { id: 'marble', name: '大理石', category: 'mineral', basis: 'earth', access: WILD, summary: '地球での典型的な成因: 大陸の衝突で石灰岩が熱と圧力を受けて変わる（衝突帯・古い造山帯）', factors: (e) => [
    setting(e, ['collision', 'oldOrogen'], '造山帯'),
    { key: 'slope', ...bf(e.slope, 5, 20, 400, 800, '平均勾配 m/km'), why: `平均勾配 ${f1(e.slope)} m/km（山地で岩が露出する）` },
  ], genesis: genesis(['collision', 'oldOrogen']) },
  // ---- 加工品（原料 + 燃料 + 技術 + 交易路）
  { id: 'ironware', name: '鉄器・刀剣', category: 'craft', basis: 'earth', market: true, access: { type: 'tech', from: IRON_START, why: '製鉄の技術（鉄器時代）' }, summary: '条件: 鉄鉱石と、炉を焚く木炭（森林）がそろう（環境適性は年に依らない値なので、石炭を燃料に使う技術の年より前の時代と矛盾しないよう、燃料は木炭だけを数える）', factors: (e) => [
    ore(e, 'iron'), { key: 'fuel', v: Math.min(1, e.res.timber * 1.5), formula: 'min(1, 州内の最大の木材の豊度 × 1.5)', why: `燃料: 木炭にする木材 ${e.res.timber.toFixed(2)}（石炭は数えない: 燃料に使えるのは石炭の技術の年から）` },
  ] },
  { id: 'silk', name: '絹', category: 'craft', basis: 'earth', market: true, access: { type: 'invention', after: 800, kmPerYear: 0.4, why: '養蚕と製糸の技術（桑の育つ土地で農耕が長く続いた所で発明され、秘伝としてゆっくり伝わる。地球では中国から地中海まで数千年）' }, summary: '条件: 温暖湿潤で桑がよく育つ', factors: (e) => [
    tw(e, 20, 24, 30, 35, '桑と養蚕'), tc(e, -10, 0, 12, 18, '桑'), season(e, 15, 4, 6, '桑の葉を摘む期間'), pr(e, 700, 1000, 2000, 3000, '桑'),
  ] },
  { id: 'porcelain', name: '陶磁器', category: 'craft', basis: 'earth', market: true, access: { type: 'invention', after: 2000, kmPerYear: 0.25, why: '高温（1,300°C 前後）の窯と白い粘土の扱いの技術（地球では中国で発明され、ヨーロッパで再現されるまで約 1,000 年）' }, summary: '条件: 花崗岩が湿潤な気候で風化した白い粘土（カオリン）と、窯を焚く薪', factors: (e) => [
    setting(e, ['collision', 'oldOrogen'], '花崗岩（衝突帯・古い造山帯）'),
    pr(e, 700, 1100, 2500, 4000, '花崗岩の風化'), tw(e, 16, 22, 32, 38, '化学的な風化（暖かいほど進む）'), { key: 'fuel', v: Math.min(1, e.res.timber * 1.5 + 0.2), formula: 'min(1, 州内の最大の木材の豊度 × 1.5 + 0.2)', why: `窯の薪（木材 ${e.res.timber.toFixed(2)}）` },
  ], genesis: genesis(['collision', 'oldOrogen']) },
  // ---- マナ由来（架空の要素。地球ではありえない産物はマナが担う）
  { id: 'manacrystal', name: '魔石', category: 'mana', basis: 'mana', market: true, access: WILD, summary: '雨で落ちたマナが川に運ばれ、湖・塩原・三角州で結晶化する', factors: (e) => [ore(e, 'manaCrystal')] },
  { id: 'manaherb', name: '霊草（マナを蓄える薬草）', category: 'mana', basis: 'mana', market: true, access: WILD, summary: 'マナの濃い土地で、植物が根や葉にマナを取り込むと仮定する（マナ指数と一次生産から計算）', factors: (e) => [
    fict('mana', Math.min(1, Math.max(0, (e.mana - 1) / 2)), `マナ指数 ${e.mana.toFixed(2)}（陸の中央値 = 1）`, 'min(1, max(0, (マナ指数 − 1) / 2))'),
    { key: 'npp', v: Math.min(1, e.npp / 1000), formula: 'min(1, 一次生産 g/m²/年 / 1000)', why: `一次生産 ${Math.round(e.npp)} g/m²/年（植物がよく育つ）` },
  ] },
  { id: 'beastparts', name: '魔獣の角・皮・魔核', category: 'mana', basis: 'mana', market: true, access: WILD, summary: 'マナを取り込んだ生き物（魔性生物）が多く、狩れば素材になる', factors: (e) => [
    fict('magicBiomass', Math.min(1, Math.max(0, (e.magicBiomass - 1) / 2)), `魔性生物量 ${e.magicBiomass.toFixed(2)}（陸の中央値 = 1）`, 'min(1, max(0, (魔性生物量 − 1) / 2))'),
    fict('aggression', 1 - 0.5 * e.aggression, `魔物の攻撃性 ${e.aggression.toFixed(2)}（狂暴なほど狩りは危険）`, '1 − 0.5 × 魔物の攻撃性'),
  ] },
  { id: 'springwater', name: '地脈の泉水', category: 'mana', basis: 'mana', market: true, access: WILD, summary: '聖地度（地脈のマナが地表に出る強さ）の高い州で、泉の水を治癒や儀式に用いると仮定する（泉の数・効き目は計算していない）', factors: (e) => [
    fict('sanctuary', Math.min(1, Math.max(0, (e.sanctuary - 0.3) / 0.5)), `聖地度 ${e.sanctuary.toFixed(2)}`, 'min(1, max(0, (聖地度 − 0.3) / 0.5))'),
  ] },
];

/** 名前の上書き（id → 名前）。架空世界の呼び名に後から変えられる */
let NAME_OVERRIDES: Record<string, string> = {};
export function setSpecialtyNames(names: Record<string, string>): void { NAME_OVERRIDES = { ...names }; }
export const SPECIALTY_DEFS: readonly { id: string; name: string; category: SpecialtyCategory; basis: 'earth' | 'mana'; summary: string; access: SpecialtyAccess; market?: boolean }[] = DEFS;
export const specialtyName = (id: string) => NAME_OVERRIDES[id] || DEFS.find((d) => d.id === id)?.name || id;

/** 産地として採る最低の適性 */
export const SPECIALTY_MIN = 0.35;

interface Static {
  env: ProvinceEnv[];
  /** 定義ごと・州ごとの環境適性 0..1（交易路と利用可能性を除く） */
  score: Float32Array[];
  /** 定義ごとの、陸の州の平均の環境適性（面積加重） */
  worldMean: number[];
  /** 定義ごと・州ごとに、利用できるようになる年（Infinity = この歴史では届かない） */
  availFrom: Float64Array[];
  /** 定義ごとの、栽培化・発明の地と年（wild・tech は -1）。最も早いもの */
  hearth: { province: number; year: number }[];
  /** 定義ごとの、独立に栽培化・発明された地の数（歴史全体） */
  hearthCount: number[];
  /** 定義ごとの、すべての栽培化・発明の地と年（参照年までのものだけを示すのに使う） */
  hearths: { province: number; year: number }[][];
  /** 州ごとに、農耕・牧畜の民が住み始めた年（Infinity = 住まない） */
  settled: Float64Array;
}
const staticCache = new WeakMap<History, Static>();

/** 季節の気温: 年平均 T と年較差 amp から、月平均を正弦で近似する（最暖月 = T + amp/2） */
const monthsAbove = (T: number, amp: number, th: number) => {
  let n = 0;
  for (let m = 0; m < 12; m++) if (T + (amp / 2) * Math.cos((2 * Math.PI * m) / 12) >= th) n++;
  return n;
};
/** 灌漑に回せる川の水: 流量の 3 割を生育期の半年に使う（仮置き） */
const IRR_USE = 0.3;
const HALF_YEAR_S = 0.5 * 365.25 * 86400;

function buildEnv(h: History): ProvinceEnv[] {
  const w = h.world;
  const g = getGrid();
  const c = w.climate, eco = w.ecology;
  const W = g.W;
  return h.map.provinces.map((p) => {
    let A = 0, T = 0, amp = 0, P = 0, sf = 0, fert = 0, sl = 0, el = 0, irr = 0, past = 0, ag = 0, npp = 0, mana = 0, upt = 0, mb = 0, agg = 0, irrA = 0, flux = 0;
    const soil: Record<number, number> = {};
    const kop = new Map<number, number>();
    const res = Object.fromEntries(Object.keys(w.resources).map((k) => [k, 0])) as Record<ResourceType, number>;
    const seaCells = new Set<number>();
    let geo: OreSetting | null = null;
    for (const i of p.cells) {
      const a = g.area[i];
      A += a;
      T += a * c.temperature[i]; amp += a * c.amplitude[i]; P += a * c.precipitation[i]; sf += a * c.summerFrac[i];
      fert += a * eco.fertility[i]; sl += a * eco.slope[i]; el += a * w.elevation[i]; irr += a * eco.irrigable[i];
      past += a * eco.pastoral[i]; ag += a * eco.agriculture[i]; npp += a * eco.npp[i];
      mana += a * w.mana.index[i]; upt += a * w.mana.uptake[i]; mb += a * w.monsters.magicBiomass[i]; agg += a * w.monsters.aggression[i];
      if (eco.irrigable[i]) { irrA += a; flux = Math.max(flux, w.hydrology.flux[i]); }
      soil[eco.soil[i]] = (soil[eco.soil[i]] ?? 0) + a;
      kop.set(c.koppen[i], (kop.get(c.koppen[i]) ?? 0) + a);
      for (const k of Object.keys(res) as ResourceType[]) res[k] = Math.max(res[k], w.resources[k][i]);
      const o = oreSetting(w, i);
      if (!geo) geo = { ...o };
      else {
        const gg: OreSetting = geo;
        for (const k of ['arc', 'volcanicFront', 'collision', 'oldOrogen', 'craton', 'sedBasin'] as const) if (o[k] > gg[k]) gg[k] = o[k];
        gg.distanceKm = Math.min(gg.distanceKm, o.distanceKm);
      }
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
    const Tm = T * inv, am = amp * inv, Pm = P * inv, sfm = sf * inv;
    // 灌漑できる土地 1 m² あたりの水 [mm]: 流量 [m³/s] × 使う割合 × 半年 / 面積 [m²]（g.area は km²）
    const irrMm = irrA > 0 ? Math.min(3000, (flux * IRR_USE * HALF_YEAR_S) / (irrA * 1e6) * 1000) : 0;
    return {
      T: Tm, Tw: Tm + am / 2, Tc: Tm - am / 2, P: Pm, Psummer: Pm * sfm, Pwinter: Pm * (1 - sfm),
      grow5: monthsAbove(Tm, am, 5), grow10: monthsAbove(Tm, am, 10), grow15: monthsAbove(Tm, am, 15), grow20: monthsAbove(Tm, am, 20),
      frostMonths: 12 - monthsAbove(Tm, am, 0), irrMm,
      koppen: [...kop.entries()].reduce((m, x) => (x[1] > m[1] ? x : m), [0, -1])[0],
      soilShare: soil, fertility: fert * inv, slope: sl * inv, elev: el * inv, irrigable: irr * inv,
      coastal: p.coastal, riverMouth: p.riverMouth, lake: p.lakeCells.length > 0,
      seaT: ns ? sT / ns : 0, seaAnom: ns ? sA / ns : 0, shelf: ns ? sh / ns : 0, hasSea: ns > 0,
      res, pastoral: past * inv, agriculture: ag * inv, npp: npp * inv, mana: mana * inv, uptake: upt * inv,
      magicBiomass: mb * inv, aggression: agg * inv, sanctuary: p.sanctuary, geo: geo!,
    };
  });
}

const scoreOf = (f: Factor[]) => f.reduce((a, x) => a * Math.max(0, Math.min(1, x.v)), 1);

/** 作物・家畜の伝わる速さ（地球の新石器の農耕の拡散 ≈ 1 km/年: Ammerman & Cavalli-Sforza） */
export const DIFFUSION_KM_PER_YEAR = 1;
/** 交易路が広がった後（鉄器時代から）の伝わる速さ（地球: 中世の交易網で稲・柑橘・綿・サトウキビが数百年で数千 km 伝わった。仮置き） */
export const TRADE_DIFFUSION_KM_PER_YEAR = 5;
const TRADE_ERA = IRON_START;
/** 栽培化の年 y0 から距離 km の地点に届く年（交易の時代からは速くなる） */
function arrival(y0: number, km: number, speed: number, tradeSpeed: number): number {
  const y1 = y0 + km / speed;
  if (y1 <= TRADE_ERA) return y1;
  const done = Math.max(0, TRADE_ERA - y0) * speed;
  return Math.max(y0, TRADE_ERA) + (km - done) / tradeSpeed;
}
/** 海を渡る区間は距離を 2 倍に数える（船が要る。仮置き） */
const SEA_FACTOR = 2;
/** 農耕民が野生の祖先に出会ってから栽培化・家畜化までの年数（仮置き） */
export const DOMESTICATION_LAG = 100;
/** 栽培化の地とみなす最低の環境適性 */
const HEARTH_MIN = 0.5;

function kmBetween(a: number, b: number): number {
  const g = getGrid();
  const dot = g.vx[a] * g.vx[b] + g.vy[a] * g.vy[b] + g.vz[a] * g.vz[b];
  return 6371 * Math.acos(Math.max(-1, Math.min(1, dot)));
}
/** 州の間の伝播距離（陸路、海は SEA_FACTOR 倍）。最短経路 */
function spreadKm(h: History, from: number): Float64Array {
  const P = h.map.provinces;
  const d = new Float64Array(P.length).fill(Infinity);
  d[from] = 0;
  return dijkstra(h, d);
}
function dijkstra(h: History, d: Float64Array): Float64Array {
  const P = h.map.provinces;
  const done = new Uint8Array(P.length);
  for (;;) {
    let u = -1, best = Infinity;
    for (let i = 0; i < P.length; i++) if (!done[i] && d[i] < best) { best = d[i]; u = i; }
    if (u < 0) break;
    done[u] = 1;
    for (const l of P[u].links) {
      const w = kmBetween(P[u].center, P[l.to].center) * (l.kind === 'sea' ? SEA_FACTOR : 1);
      if (d[u] + w < d[l.to]) d[l.to] = d[u] + w;
    }
  }
  return d;
}

/** 参照年に利用できる州から、領内の最寄りの州までの伝播距離（陸路、海は SEA_FACTOR 倍） */
function nearestAvailable(h: History, st: Static, k: number, year: number, mine: number[]): number {
  const n = h.map.provinces.length;
  const d = new Float64Array(n).fill(Infinity);
  let any = false;
  for (let i = 0; i < n; i++) if (st.availFrom[k][i] <= year) { d[i] = 0; any = true; }
  if (!any) return Infinity;
  const dist = dijkstra(h, d);
  return Math.min(...mine.map((i) => dist[i]));
}

function staticOf(h: History): Static {
  let st = staticCache.get(h);
  if (st) return st;
  const env = buildEnv(h);
  const P = h.map.provinces;
  const score = DEFS.map((d) => Float32Array.from(env, (e) => scoreOf(d.factors(e))));
  const area = P.map((p) => p.areaKm2);
  const totA = area.reduce((a, b) => a + b, 0);
  const worldMean = score.map((sc) => sc.reduce((a, v, i) => a + v * area[i], 0) / Math.max(1e-9, totA));
  // 農耕・牧畜の民が住み始めた年（民族のいる州）
  const settled = new Float64Array(P.length).fill(Infinity);
  for (const s of h.snapshots) for (let i = 0; i < P.length; i++) if (settled[i] === Infinity && s.culture[i] >= 0) settled[i] = s.year;
  const famAt = new Int32Array(P.length).fill(-1);
  for (const s of h.snapshots) for (let i = 0; i < P.length; i++) if (famAt[i] < 0 && s.culture[i] >= 0) famAt[i] = h.cultures[s.culture[i]].family;
  const availFrom: Float64Array[] = [];
  const hearth: Static['hearth'] = [];
  const hearthCount: number[] = [];
  const hearths: Static['hearths'] = [];
  DEFS.forEach((d, k) => {
    const a = d.access;
    const out = new Float64Array(P.length).fill(Infinity);
    let hz = { province: -1, year: -1 };
    const hl: { province: number; year: number }[] = [];
    if (a.type === 'wild') for (let i = 0; i < P.length; i++) out[i] = settled[i];
    else if (a.type === 'tech') for (let i = 0; i < P.length; i++) out[i] = Math.max(a.from, settled[i]);
    else if (a.type === 'domesticated') {
      // 栽培化: 農耕の伝統（語族）ごとに、環境の合う州（野生の祖先が育つ）に最も早く住んだ州で独立に栽培化される
      // （地球でも稲・雑穀・綿などは複数の地で独立に栽培化された）。伝わるのは、最も早く届く地から
      const byFam = new Map<number, number>();
      for (let i = 0; i < P.length; i++) {
        if (score[k][i] < HEARTH_MIN || settled[i] === Infinity) continue;
        const f = famAt[i];
        const b = byFam.get(f);
        if (b == null || settled[i] < settled[b] || (settled[i] === settled[b] && score[k][i] > score[k][b])) byFam.set(f, i);
      }
      // 州の番号順（語族が最初に現れる順は後の時代の定住で変わりうるので、それに依らない並びにする）
      const hs = [...byFam.values()].sort((a, b) => a - b);
      for (const hp of hs) {
        const y0 = settled[hp] + DOMESTICATION_LAG;
        hl.push({ province: hp, year: y0 });
        if (hz.province < 0 || y0 < hz.year) hz = { province: hp, year: y0 };
        const dist = spreadKm(h, hp);
        for (let i = 0; i < P.length; i++) out[i] = Math.min(out[i], Math.max(settled[i], arrival(y0, dist[i], DIFFUSION_KM_PER_YEAR, TRADE_DIFFUSION_KM_PER_YEAR)));
      }
      hearthCount.push(hs.length);
    } else {
      // 発明: ある年（after）以降、その年までに人が住んでいた環境の合う州のうち最も適した州で生まれ、ゆっくり伝わる（秘伝の技術）。
      // 発明の年までに住んでいなかった州は候補にしない（以前は歴史全体で最も適した州を選び、後の時代の定住を先取りしていた）
      let first = Infinity;
      for (let i = 0; i < P.length; i++) if (score[k][i] >= HEARTH_MIN && settled[i] < first) first = settled[i];
      const year = Math.max(a.after, first);
      let best = -1;
      for (let i = 0; i < P.length; i++) {
        if (score[k][i] < HEARTH_MIN || settled[i] > year) continue;
        if (best < 0 || score[k][i] > score[k][best]) best = i;
      }
      if (best >= 0) {
        hz = { province: best, year };
        hl.push(hz);
        const dist = spreadKm(h, best);
        for (let i = 0; i < P.length; i++) out[i] = Math.max(settled[i], year + dist[i] / a.kmPerYear);
      }
      hearthCount.push(best >= 0 ? 1 : 0);
    }
    if (a.type === 'wild' || a.type === 'tech') hearthCount.push(0);
    availFrom.push(out);
    hearth.push(hz);
    hearths.push(hl);
  });
  st = { env, score, worldMean, availFrom, hearth, hearthCount, hearths, settled };
  staticCache.set(h, st);
  return st;
}

/**
 * 集約の根拠: 領内の平均の環境適性を、州ごとの入力（適性・面積）から再計算できるように残す。
 * value = Σ(適性 × 面積) / Σ面積（州の並び順に足す。aggregateSuitability と同じ計算）
 */
export interface SuitabilityAggregate {
  /** 根拠 ID（`spec:<国>@<年>/<産物>/aggregate`。対象は国。代表の州の要因 `/env/<要因>` とは別） */
  id: string;
  formula: string;
  rows: { province: number; suitability: number; areaKm2: number }[];
  value: number;
}
export const AGGREGATE_FORMULA = 'Σ(州の環境適性 × 州の面積) / Σ州の面積（領内の全州）';
/** 領内の平均の環境適性（面積加重平均）。特産の計算と、保存した集約の根拠からの再計算で同じ関数を使う */
export function aggregateSuitability(rows: readonly { suitability: number; areaKm2: number }[]): number {
  let s = 0, a = 0;
  for (const r of rows) { s += r.suitability * r.areaKm2; a += r.areaKm2; }
  return s / Math.max(1e-9, a);
}
/** 集約の根拠の通常表示の桁（適性は小数 3 桁、面積は整数 km²）。完全精度の値は rows と value に持つ（監査値） */
export const AGGREGATE_DISPLAY = { suitabilityDigits: 3, areaDigits: 0 } as const;
/** 通常表示の丸め値の行（画面の一覧と同じ桁） */
export function displayedAggregateRows(rows: readonly { suitability: number; areaKm2: number }[]): { suitability: number; areaKm2: number }[] {
  return rows.map((r) => ({ suitability: Number(r.suitability.toFixed(AGGREGATE_DISPLAY.suitabilityDigits)), areaKm2: Math.round(r.areaKm2) }));
}
/**
 * 表示した丸め値の行から再計算した平均と、完全精度の値との差の上限（ループ 4 の P1-6）。
 * 適性の丸めの誤差 ≤ 0.0005、面積の丸めの誤差 ≤ 0.5 km² から:
 *   |再計算 − 完全精度| ≤ 0.0005 + (最大の適性 − 最小の適性) × 0.5 × 州の数 / 表示の面積の合計
 * （重みの変化の総和 ≤ 2 × Σ|面積の誤差| / 面積の合計、適性の中央からの差 ≤ 幅 / 2 による）
 */
/** 上限の表示: 有効数字 digits 桁で安全側（切り上げ）に丸める（ループ 6: 表示した上限が実際の上限より小さく見えないように） */
export function ceilSig(v: number, digits = 2): number {
  if (!(v > 0) || !Number.isFinite(v)) return v;
  // ループ 7 の P2: 誤差の吸収（− 1e-9）で境界の直上（1.0000000001 など）を境界まで下げない。
  // 候補を有効数字 digits 桁で作り、元の値を下回れば 1 単位ずつ上げる（浮動小数点の割り算・掛け算の誤差も含めて、表示値 ≥ 元の値を保証する）
  let e = Math.floor(Math.log10(v)) - (digits - 1);
  // log10 の誤差で桁が 1 つずれる場合（10^k の直下・直上）を直す
  if (10 ** (e + digits - 1) > v) e--;
  else if (10 ** (e + digits) <= v) e++;
  const m = 10 ** e;
  let k = Math.ceil(v / m);
  let out = Number((k * m).toPrecision(digits));
  // 割り算で k が 1 つ小さく出た場合
  while (out < v) { k++; out = Number((k * m).toPrecision(digits)); }
  // 割り算で k が 1 つ大きく出た場合（k − 1 でも v 以上なら小さい方）
  while (k > 1) {
    const lower = Number(((k - 1) * m).toPrecision(digits));
    if (lower >= v) { k--; out = lower; } else break;
  }
  return out;
}
export function aggregateRoundingCheck(rows: readonly { suitability: number; areaKm2: number }[]): { fromDisplayed: number; bound: number } {
  const shown = displayedAggregateRows(rows);
  const fromDisplayed = aggregateSuitability(shown);
  const ss = rows.map((r) => r.suitability);
  const span = ss.length ? Math.max(...ss) - Math.min(...ss) : 0;
  const area = shown.reduce((s, r) => s + r.areaKm2, 0);
  const bound = 0.5 * 10 ** -AGGREGATE_DISPLAY.suitabilityDigits + (span * 0.5 * rows.length) / Math.max(1e-9, area);
  return { fromDisplayed, bound };
}

export interface SpecialtyItem {
  id: string;
  name: string;
  category: SpecialtyCategory;
  basis: 'earth' | 'mana';
  /** 領内の環境適性（面積加重平均 0..1） */
  suitability: number;
  /** 領内の平均の集約の根拠（州ごとの適性・面積・式） */
  aggregate: SuitabilityAggregate;
  /** 環境適性の、世界の陸の平均に対する比 */
  advantage: number;
  /** 利用できる州の数・利用できるようになった年（領内で最も早い） */
  available: { provinces: number; since: number };
  /** 生産代理指数（適性 × 人口 × 交易路。実際の生産量ではない）: 世界の代理指数に占める割合と、特化係数（代理指数の割合 / 人口の割合） */
  production: { share: number; lq: number };
  /** 生産代理指数の大きい州（上位 3） */
  provinces: number[];
  /** 産地として成り立つ環境の条件の要約（環境適性の要因だけ。技術・交易路は summaryParts の別段） */
  summary: string;
  /** 要約を 3 段に分けたもの: 環境要因（適性の条件）・利用可能性（技術・伝播）・生産代理指数の要因（人口・交易路） */
  summaryParts: { env: string; access: string; output: string };
  /** 理由: 環境適性・利用可能性・生産の実績（reasons はこの 3 つをつないだもの） */
  env: Claim[];
  access: Claim[];
  output: Claim[];
  reasons: Claim[];
}

/** 環境は合うが、利用できない（作物が伝わっていない・技術がない）産物 */
export interface SpecialtyPotential {
  id: string;
  name: string;
  category: SpecialtyCategory;
  suitability: number;
  aggregate: SuitabilityAggregate;
  advantage: number;
  why: Claim[];
}

export interface NationSpecialties {
  /** 地球の知見で導いた特産（生産の特化係数の順） */
  items: SpecialtyItem[];
  /** マナ由来の特産（架空の要素） */
  mana: SpecialtyItem[];
  /** 環境は合うが、まだ利用できない産物 */
  potential: SpecialtyPotential[];
}

/** 交易路の要件: 加工品・遠くへ運んで価値が出る産物は、交易の通行量で産地としての成り立ちやすさが変わる */
const marketFactor = (traffic: number) => 0.35 + 0.65 * Math.min(1, traffic / 0.3);
/** 生産の特化係数がこれ以上なら特産 */
export const SPECIALTY_LQ = 1.5;

/** 年ごとの、定義ごと・州ごとの生産（環境適性 × 利用可能 × 働き手 × 交易路）と世界の合計 */
const prodCache = new WeakMap<History, Map<number, { prod: Float32Array[]; total: number[]; pop: number }>>();
function productionAt(h: History, year: number) {
  const st = staticOf(h);
  const s = snapshotAt(h, year);
  let m = prodCache.get(h);
  if (!m) { m = new Map(); prodCache.set(h, m); }
  const hit = m.get(s.year);
  if (hit) return hit;
  const tr = tradeAt(h, year);
  const n = h.map.provinces.length;
  const prod = DEFS.map((d, k) => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (s.year < st.availFrom[k][i]) continue;
      out[i] = st.score[k][i] * s.population[i] * (d.market ? marketFactor(tr.traffic[i] ?? 0) : 1);
    }
    return out;
  });
  const total = prod.map((p) => p.reduce((a, b) => a + b, 0));
  let pop = 0;
  for (let i = 0; i < n; i++) pop += s.population[i];
  const r = { prod, total, pop };
  m.set(s.year, r);
  return r;
}

/** 伝播の経路の説明: 州のつながり（隣り合う州の中心どうしの距離）の最短経路で、実際の交易路（交易網の経路）は参照しない */
const SPREAD_ROUTE = `州のつながり（隣り合う州の中心どうしの距離、海を渡る区間は ${SEA_FACTOR} 倍）の最短経路を、仮定した速さで伝わる。実際の交易路は参照しない`;
const ACCESS_TEXT = (d: SpecialtyDef) =>
  d.access.type === 'wild' ? '人が住めば採れる（栽培化・特別な技術は要らない）'
  : d.access.type === 'domesticated' ? `農耕の伝統（語族）ごとに、最も早く人が住んだ環境適性 ${HEARTH_MIN} 以上の州で栽培化・家畜化されると仮定する（野生の祖先の分布は計算していない）。${SPREAD_ROUTE}: 約 ${DIFFUSION_KM_PER_YEAR} km/年（地球の新石器の拡散の速さ）、${TRADE_ERA} 年からは約 ${TRADE_DIFFUSION_KM_PER_YEAR} km/年（州リンク上の仮定速度）`
  : d.access.type === 'tech' ? `${d.access.why}: ${d.access.from} 年から`
  : `${d.access.why}。${d.access.after} 年以降に、その年までに人が住んでいた最も適した州で生まれると仮定する。${SPREAD_ROUTE}: 約 ${d.access.kmPerYear} km/年（州リンク上の仮定速度）`;

/** 要約の 3 段: 環境要因（定義の summary）・利用可能性・生産代理指数の要因（交易路は環境適性の条件ではない） */
export function summaryPartsOf(d: Pick<SpecialtyDef, 'summary' | 'access' | 'market'>): SpecialtyItem['summaryParts'] {
  const a = d.access;
  return {
    env: d.summary,
    access: a.type === 'wild' ? '人が住めば採れる（技術は要らない）'
      : a.type === 'domesticated' ? '栽培化・家畜化された地から伝わる'
      : a.type === 'tech' ? `${a.why}が要る（${a.from} 年から）`
      : `${a.after} 年以降に発明され、ゆっくり伝わる技術が要る`,
    output: d.market
      ? '生産代理指数 = 環境適性 × 人口 × 交易路の係数（交易の通行量から。製品を遠くへ売る産物なので掛ける。環境適性の条件ではない）'
      : '生産代理指数 = 環境適性 × 人口',
  };
}

export function specialtiesOf(h: History, id: number, year: number): NationSpecialties {
  const st = staticOf(h);
  const s = snapshotAt(h, year);
  const tr = tradeAt(h, year);
  const pr = productionAt(h, year);
  const P = h.map.provinces;
  const mine: number[] = [];
  for (let i = 0; i < s.owner.length; i++) if (s.owner[i] === id) mine.push(i);
  let myPop = 0;
  for (const i of mine) myPop += s.population[i];
  const popShare = myPop / Math.max(1, pr.pop);
  const all: SpecialtyItem[] = [];
  const potential: SpecialtyPotential[] = [];
  const ref = (part: string, formula?: string) => ({ id: `spec:${id}@${s.year}/${part}`, target: `polity:${id}`, year: s.year, formula });
  DEFS.forEach((d, k) => {
    const subj = d.basis === 'mana' ? 'fictional' : 'earth';
    // 領内の平均: 州ごとの適性・面積を集約の根拠として残し、同じ関数で計算する
    const rows = mine.map((i) => ({ province: i, suitability: st.score[k][i], areaKm2: P[i].areaKm2 }));
    const suit = aggregateSuitability(rows);
    const aggregate: SuitabilityAggregate = { id: `spec:${id}@${s.year}/${d.id}/aggregate`, formula: AGGREGATE_FORMULA, rows, value: suit };
    const bestEnv = [...mine].sort((a, b) => st.score[k][b] - st.score[k][a])[0];
    if (bestEnv == null || st.score[k][bestEnv] < SPECIALTY_MIN) return;
    const advantage = suit / Math.max(1e-6, st.worldMean[k]);
    const avail = mine.filter((i) => s.year >= st.availFrom[k][i]);
    const e = st.env[bestEnv];
    // 要因ごとに別の根拠 ID（気温・降水・土壌…）。対象の由来は要因ごと（マナ由来の産物でも、一次生産は地球の量）
    const fs = d.factors(e);
    const envIds = fs.map((f, j) => `${d.id}/env/${j}-${f.key ?? 'factor'}`);
    // 要因の値は代表の州（bestEnv）のもの。対象はその州、式は要因ごとの実際の導出（台形・一次式・有無など）
    const repT = provinceRef(bestEnv);
    const env: Claim[] = fs.map((f, j) => claim('model', f.subject ?? 'earth', `${f.why} → 適性 ${Math.max(0, Math.min(1, f.v)).toFixed(2)}`, { ...ref(envIds[j], f.formula), target: repT }));
    // 領内の平均は代表の州の要因からは再計算できないので、州ごとの入力を持つ集約の根拠（aggregate）に依存させる
    env.push({ ...claim('computed', subj, `領内の平均の集約: 領内 ${rows.length} 州の環境適性と面積から（州ごとの値は集約の根拠に保存）`, { ...ref(`${d.id}/aggregate`, AGGREGATE_FORMULA), members: rows.map((r) => provinceRef(r.province)) }) });
    env.push({ ...claim('computed', subj, `環境適性: 代表の州 ${st.score[k][bestEnv].toFixed(2)}（各要因の積）、領内の平均 ${suit.toFixed(3)}（${rows.length} 州の面積加重平均）、世界の陸の平均の ${advantage.toFixed(1)} 倍`, ref(`${d.id}/env/score`, `代表の州: 各要因の値（0〜1 に切り詰め）の積。領内の平均: ${AGGREGATE_FORMULA}`)), deps: [...envIds.map((x) => `spec:${id}@${s.year}/${x}`), aggregate.id] });
    // 鉱床の豊度の根拠 ID は資源名だけでなく、代表の州と参照年を含める（豊度は年に依らない値だが、表示した時点を残す）
    if (d.genesis) env.push(...d.genesis(e).map((c) => (c.ref ? { ...c, ref: { ...c.ref, id: `${c.ref.id}@${repT}@${s.year}`, target: repT, year: s.year } } : c)));
    // 参照年までに起きた栽培化・発明だけを示す（将来の情報を使わない）
    const seen = st.hearths[k].filter((x) => x.year <= s.year);
    // 同じ年の起源が複数あるときは州の番号の小さい方（語族の並び順＝後の時代の定住に依らない）
    const hz = seen.reduce((m, x) => (m.province < 0 || x.year < m.year || (x.year === m.year && x.province < m.province) ? x : m), { province: -1, year: -1 });
    const hc = seen.length;
    const hearthText = hz.province >= 0 ? `${s.year} 年までに${d.access.type === 'domesticated' ? `栽培化・家畜化された地は世界に ${hc} か所、最も早いのは` : '発明された地は'}${P[hz.province].riverMouth ? '河口' : P[hz.province].coastal ? '沿岸' : '内陸'}の州（${Math.round(hz.year)} 年）` : '';
    if (!avail.length) {
      if (advantage < 1.2) return;
      // まだ届いていない産物: 参照年に利用できる州から領内までの伝播距離と、伝わる速さからの見込み（将来の歴史は使わない）
      const near = nearestAvailable(h, st, k, s.year, mine);
      const speed = d.access.type === 'invention' ? d.access.kmPerYear : s.year >= TRADE_ERA ? TRADE_DIFFUSION_KM_PER_YEAR : DIFFUSION_KM_PER_YEAR;
      const settledMine = mine.filter((i) => st.settled[i] <= s.year).length;
      potential.push({
        id: d.id, name: specialtyName(d.id), category: d.category, suitability: suit, aggregate, advantage,
        why: [
          claim('computed', subj, `環境適性は世界の陸の平均の ${advantage.toFixed(1)} 倍あるが、${s.year} 年の時点では利用できない`),
          claim('model', 'earth', ACCESS_TEXT(d)),
          claim('computed', 'earth', d.access.type === 'domesticated' || d.access.type === 'invention'
            ? (hz.province < 0
              ? `${s.year} 年までに、環境の合う土地（適性 ${HEARTH_MIN} 以上）で${d.access.type === 'domesticated' ? '栽培化されていない' : d.access.after > s.year ? `発明されていない（${d.access.after} 年より前は発明されない）` : '発明されていない'}`
              : `${hearthText}。${s.year} 年に利用できる最寄りの州から領内まで ${Number.isFinite(near) ? `約 ${Math.round(near)} km` : '伝わる経路がない'}`)
            : d.access.type === 'tech' && s.year < d.access.from ? `${d.access.from} 年より前は使えない`
            : settledMine ? `${s.year} 年の時点では利用できない` : '領内に農耕・牧畜の民が住んでいない'),
          ...(hz.province >= 0 && Number.isFinite(near) && settledMine ? [claim('model', 'earth', `今の伝わる速さ（約 ${speed} km/年）が続けば、約 ${Math.max(10, Math.round(near / speed / 10) * 10)} 年で届く見込み（参照年までの情報からの外挿。この先の歴史は見ていない）`)] : []),
        ],
      });
      return;
    }
    const since = Math.min(...avail.map((i) => st.availFrom[k][i]));
    const access: Claim[] = [claim('model', 'earth', ACCESS_TEXT(d))];
    if (hearthText) access.push(claim('computed', 'earth', `${hearthText}。領内で利用できるのは ${Math.round(since)} 年から（${avail.length}/${mine.length} 州）`, ref(`${d.id}/access`)));
    else access.push(claim('computed', 'earth', `領内で利用できるのは ${Math.round(since)} 年から（${avail.length}/${mine.length} 州）`, ref(`${d.id}/access`)));
    let myProd = 0;
    for (const i of avail) myProd += pr.prod[k][i];
    const share = myProd / Math.max(1e-9, pr.total[k]);
    const lq = share / Math.max(1e-9, popShare);
    const top = [...avail].sort((a, b) => pr.prod[k][b] - pr.prod[k][a]).slice(0, 3).filter((i) => pr.prod[k][i] > 0);
    const output: Claim[] = [
      claim('computed', subj, `生産代理指数（環境適性 × 人口${d.market ? ' × 交易路' : ''}。実際の生産量ではない）は世界の ${(share * 100).toFixed(1)}%、人口は世界の ${(popShare * 100).toFixed(1)}% → 特化係数 ${lq.toFixed(2)}（${SPECIALTY_LQ} 以上で特産）`, ref(`${d.id}/output`, `特化係数 = 代理指数の割合 / 人口の割合 ≥ ${SPECIALTY_LQ}`)),
    ];
    if (d.market && top.length) {
      output.push(claim('computed', 'earth', `代理指数の最も大きい州の交易の通行量 ${(tr.traffic[top[0]] ?? 0).toFixed(2)}（世界最大 = 1）→ 係数 ${marketFactor(tr.traffic[top[0]] ?? 0).toFixed(2)}`));
      output.push(claim('model', 'earth', '遠くへ運んで売る産物は、交易路が多いほど産地として成り立つ（係数 = 0.35 + 0.65 × 通行量 / 0.3、上限 1。仮置き）'));
    }
    all.push({
      id: d.id, name: specialtyName(d.id), category: d.category, basis: d.basis, suitability: suit, aggregate, advantage,
      available: { provinces: avail.length, since }, production: { share, lq }, provinces: top, summary: d.summary, summaryParts: summaryPartsOf(d),
      env, access, output, reasons: [...env, ...access, ...output],
    });
  });
  const rank = (x: SpecialtyItem) => Math.min(4, x.production.lq) * x.suitability;
  const pick = (xs: SpecialtyItem[]) => xs.filter((x) => x.production.lq >= SPECIALTY_LQ && x.provinces.length).sort((a, b) => rank(b) - rank(a)).slice(0, 8);
  return {
    items: pick(all.filter((x) => x.basis === 'earth')),
    mana: pick(all.filter((x) => x.basis === 'mana')),
    potential: potential.sort((a, b) => b.suitability * Math.min(4, b.advantage) - a.suitability * Math.min(4, a.advantage)).slice(0, 5),
  };
}

/** 州の環境適性（地図・テスト用）: 定義 id ごとの 0..1（交易路と利用可能性を除く） */
export function provinceSuitability(h: History, defId: string): Float32Array {
  const k = DEFS.findIndex((d) => d.id === defId);
  return staticOf(h).score[k];
}
/** 州で利用できるようになる年（テスト用） */
export function provinceAvailableFrom(h: History, defId: string): Float64Array {
  const k = DEFS.findIndex((d) => d.id === defId);
  return staticOf(h).availFrom[k];
}
/** 州ごとの生産代理指数（特産の判定と同じ値。次の作業 35 周目で、産物の量の割り振りに使う） */
export function provinceProductionIndex(h: History, defId: string, year: number): Float32Array {
  return productionAt(h, year).prod[DEFS.findIndex((d) => d.id === defId)];
}
export const specialtyHearth = (h: History, defId: string) => staticOf(h).hearth[DEFS.findIndex((d) => d.id === defId)];
export const provinceEnv = (h: History, i: number) => staticOf(h).env[i];
/** すべての栽培化・発明の地と年（テスト用） */
export const specialtyHearths = (h: History, defId: string) => staticOf(h).hearths[DEFS.findIndex((d) => d.id === defId)];
/** 州に農耕・牧畜の民が住み始めた年（テスト用） */
export const provinceSettled = (h: History) => staticOf(h).settled;
