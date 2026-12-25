// 灌漑地の塩分の読み取り（次の作業 51 周目。表示・試験・監査・都市化率の推定が使う）。記録（Snapshot.salinity）と、歴史の計算と同じ畑（salinity.ts）から読むだけで、歴史の判定・乱数・保存には使わない
import { aridityWeight, snapshotAt, type History } from './history';
import { SL, saltFields, saltLoss, tilledShare, type SaltField } from './salinity';

const cache = new WeakMap<object, (SaltField | null)[]>();
/** 州ごとの塩が効く畑（世界と地図だけで決まる） */
export function saltFieldsOf(h: Pick<History, 'world' | 'map'>): (SaltField | null)[] {
  let hit = cache.get(h.map);
  if (!hit) { const P = h.map.provinces; hit = saltFields(h.world, P, P.map((p) => aridityWeight(h.world, p))); cache.set(h.map, hit); }
  return hit;
}
/** その年の塩分で減っている、州の収容力 [人]（塩分の記録のない歴史・塩の効く畑のない州は 0） */
export function saltLossOf(h: History, province: number, year: number): number {
  const f = saltFieldsOf(h)[province];
  return f ? saltLoss(f.cells, snapshotAt(h, year).salinity?.[province] ?? 0) : 0;
}

/** 前の記録と比べる年数と、増減とみなす差（説明のための区切り。仮置き） */
export const SV = { back: 100, step: 0.005 } as const;
export interface ProvinceSalt {
  province: number;
  year: number;
  salt: number;
  /** SV.back 年前（記録の初めより前なら 0 年）の塩分 */
  before: number;
  beforeYear: number;
  /** 収容力 [人]: 塩分なし・塩分で減る分。cut は減る割合、cutTop は塩分が上限のときの割合 */
  capacity: number;
  loss: number;
  cut: number;
  cutTop: number;
  /** 乾き・川の太さ（氾濫の代用）・耕す割合（どれも 0..1） */
  dry: number;
  flood: number;
  tilled: number;
}
export function provinceSalt(h: History, i: number, year: number): ProvinceSalt | null {
  const f = saltFieldsOf(h)[i], s = snapshotAt(h, year);
  if (!f || !s.salinity) return null;
  const old = snapshotAt(h, Math.max(0, s.year - SV.back)), loss = saltLoss(f.cells, s.salinity[i]);
  return {
    province: i, year: s.year, salt: s.salinity[i], before: old.salinity[i], beforeYear: old.year, capacity: f.capacity, loss, cut: loss / f.capacity, cutTop: f.lossTop / f.capacity,
    dry: f.dry, flood: f.flood, tilled: tilledShare(s.population[i], f.capacity, h.agricultureYear[i] <= s.year),
  };
}

export interface NationSalt { id: number; year: number; provinces: number; /** 塩が効く州（減る収容力の大きい順） */ list: ProvinceSalt[]; /** 領土の収容力（塩分なし）と、塩分で減る分 [人] */ capacity: number; loss: number }
/** 国の内訳。その年に国がない・塩分の記録がない歴史なら null */
export function nationSalt(h: History, id: number, year: number): NationSalt | null {
  const s = snapshotAt(h, year);
  if (!((s.capital[id] ?? -1) >= 0) || !s.salinity) return null;
  const mine = [...s.owner].flatMap((o, i) => (o === id ? [i] : [])), list = mine.flatMap((i) => provinceSalt(h, i, s.year) ?? []).sort((a, b) => b.loss - a.loss || b.cutTop - a.cutTop || a.province - b.province);
  return { id, year: s.year, provinces: mine.length, list, capacity: mine.reduce((a, i) => a + Math.max(0, h.map.provinces[i].capacity), 0), loss: list.reduce((a, x) => a + x.loss, 0) };
}

/** 0 でない小さい割合を 0 と区別する */
export const saltPct = (v: number): string => (v <= 0 ? '0%' : v < 0.001 ? '0.1% 未満' : `${(v * 100).toFixed(1)}%`);
export const saltTrend = (x: ProvinceSalt): string => {
  const d = x.salt - x.before;
  return x.beforeYear === x.year ? '比べる記録がない' : `${x.beforeYear} 年の ${saltPct(x.before)} から${d >= SV.step ? '増えた' : d <= -SV.step ? '減った' : 'ほぼ変わらない'}`;
};
/**
 * 表示年の、塩が抜けやすい条件・たまりやすい条件（説明のための区切り。計算は連続）。
 * 増減は SV.back 年の比較で、その間に人口が変わることがあるので、増減の理由とは書かず「現在の条件」と断る（次の作業 52 周目。51 周目の P2-2）
 */
export function saltWhy(x: ProvinceSalt): string {
  const up = [...(x.dry >= 0.5 ? ['乾燥していて雨で流れにくい'] : []), ...(x.tilled >= 0.5 ? ['土地の多くを耕している'] : [])];
  const down = [...(x.dry < 0.5 ? ['雨がある程度降る'] : []), ...(x.flood >= 0.5 ? ['川が太く、氾濫で流れやすい'] : []), ...(x.tilled < 0.5 ? ['休ませている土地が多い'] : [])];
  return `現在の条件（${x.year} 年）: ${[...(up.length ? [`たまる側は${up.join('・')}`] : []), ...(down.length ? [`抜ける側は${down.join('・')}`] : [])].join('。')}`;
}
export const provinceSaltText = (x: ProvinceSalt): string => `塩分 ${saltPct(x.salt)}（${saltTrend(x)}）。人口収容力は ${saltPct(x.cut)} 減（塩分が上限になれば ${saltPct(x.cutTop)} 減）`;
export function nationSaltText(c: NationSalt): string {
  if (!c.list.length) return `${c.year} 年の領土には、塩がたまる条件（乾いた土地で、川の水に頼る畑）に当たる州がない`;
  return `${c.year} 年の領土 ${c.provinces} 州のうち、塩がたまる条件に当たるのは ${c.list.length} 州。塩分で、領土全体の人口収容力が ${saltPct(c.capacity > 0 ? c.loss / c.capacity : 0)} 減っている`;
}
export const SALT_RULES: readonly string[] = [
  '乾いた土地で、雨だけでは足りず川の水を引く畑に、少しずつ塩がたまる。塩分は 0〜100% で、100% は収量への効きが上限になる濃さ',
  `たまる速さは、乾燥の度合いと、耕している土地の割合に比例する。最も乾いた土地をすべて耕すと、抜けない場合に約 ${Math.round(1 / SL.rise)} 年で上限の 6 割まで進む`,
  '塩がたまる速さと抜ける速さが釣り合う濃さに近づく。耕し続けても、必ず上限まで増えるわけではない',
  `欄に出す増減は ${SV.back} 年前との比較、「現在の条件」は表示年のもの。間に人口が変わると、増えた区画に抜ける側の条件が並ぶことがある`,
  '塩が抜けるのは、人が減って土地を休ませる時、川が太く氾濫しやすい所、雨の降る所。干ばつの年は抜けにくい。氾濫の記録はないので、川の流量で代えている',
  `下がるのは農耕の収容力だけで、塩分 100% でも、川の水に頼る畑の ${SL.lossMax * 100}% まで。牧畜と漁労の分は減らない`,
  '水の量による上限は、灌漑できる川も湖もない土地にだけ掛かる。塩分とは別の土地なので、二重には引かない',
  '係数はすべて仮置き。作物の植え替えや、水を抜く工事は計算していない',
];
