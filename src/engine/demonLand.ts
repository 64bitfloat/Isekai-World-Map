// 次の作業 32 周目（docs/fix-report.md 次の作業 32 周目）: 人の人口と切り離した魔族の人口の推定（読み取り関数）。表示・試験・監査が同じ関数を使う。
// 歴史の計算・乱数・保存には使わない。国の人口の内訳（demonPopulation.ts）や魔法・富も変えない。
//
// 切り分け: 計算済みの魔族の人口は「人の人口 × 人 1 に対する魔族の数」なので、人のいない土地では 0 になる。
// しかも州の割合は、魔物が人に慣れる度合いと補充の上限のために 5 割に届かず、「魔族のほうが多い土地」は式の上で出ない。
//
// 式（i = 州）:
//   (1) 知性化の系統 = DL_PER_KM2 × 面積 × 出現の強さ × 魔物の生息密度。人の人口を使わない
//       （魔族はマナをためた動植物を食べられるので、魔性生物量から決まる生息密度を食料の代理にする。長命・低繁殖で増えすぎない設定は、面積あたりの上限で表す）
//   (2) 変異の系統 = 人の人口 × min(変異の係数 × 出現の強さ, 補充の上限)。元が人なので、人のいない土地では 0
//   (3) 魔族が多い州 = (1) + (2) > 人の人口
import { DEFAULT_PARAMS, demonOrigin } from './demons';
import { provinceDemons } from './demonPopulation';
import { snapshotAt, type History } from './history';

/** 出現の強さ 1・生息密度 1 の土地に住む知性化した魔族の数 [人/km²]。仮置き（6 シードの世界の合計が、計算済みの魔族の人口と同じ桁になる値） */
export const DL_PER_KM2 = 2;

export interface DemonLand {
  province: number;
  human: number;
  /** 計算済み: 人の人口に対する比で置いた魔族 */
  computed: number;
  uplift: number;
  mutate: number;
  /** 推定: uplift + mutate */
  demons: number;
  majority: boolean;
}

export function demonLand(h: History, i: number, year: number, perKm2 = DL_PER_KM2): DemonLand {
  const human = snapshotAt(h, year).population[i];
  const o = demonOrigin(h.world, h.map.provinces, i);
  const uplift = perKm2 * h.map.provinces[i].areaKm2 * o.emergence * o.density;
  const mutate = human * Math.min(DEFAULT_PARAMS.mutate * o.emergence, o.sustainCap);
  const demons = uplift + mutate;
  return { province: i, human, computed: provinceDemons(h, i, human), uplift, mutate, demons, majority: demons > human };
}

export interface DemonLandSum {
  provinces: number;
  human: number;
  computed: number;
  demons: number;
  /** 魔族が人より多い州 */
  majority: number[];
}

const sum = (xs: DemonLand[]): DemonLandSum => ({
  provinces: xs.length,
  human: xs.reduce((a, x) => a + x.human, 0),
  computed: xs.reduce((a, x) => a + x.computed, 0),
  demons: xs.reduce((a, x) => a + x.demons, 0),
  majority: xs.filter((x) => x.majority).map((x) => x.province),
});

export interface NationDemonLand {
  id: number;
  year: number;
  own: DemonLandSum;
  /** どの国の領土でもない、魔族の出現する州（出現の強さ > 0） */
  unowned: DemonLandSum;
  world: DemonLandSum;
}

/** 国 id の年 y の推定。その年に国がなければ null */
export function nationDemonLand(h: History, id: number, year: number, perKm2 = DL_PER_KM2): NationDemonLand | null {
  const s = snapshotAt(h, year);
  if (!(id >= 0 && id < s.capital.length && s.capital[id] >= 0)) return null;
  const all = h.map.provinces.map((_, i) => demonLand(h, i, s.year, perKm2));
  return {
    id, year: s.year,
    own: sum(all.filter((x) => s.owner[x.province] === id)),
    unowned: sum(all.filter((x) => s.owner[x.province] < 0 && demonOrigin(h.world, h.map.provinces, x.province).emergence > 0)),
    world: sum(all),
  };
}

export const DL_ASSUMPTIONS = `出現の強さ・生息密度とも 1 の土地に 1 km² あたり ${DL_PER_KM2} 人`;
export const DL_NOTE = '人の人口と切り離して置いた魔族の人口は、仮置きの係数による表示専用の推定で、国の人口・魔法・関係の分類や歴史の計算には使っていない';

const num = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}百万人` : v >= 1e4 ? `${Math.round(v / 1e4)}万人` : v >= 1 ? `${Math.round(v).toLocaleString()}人` : '0人');

/** 表示の文: 見出し・推定の文・計算済みの文・各段の値と注記 */
export function demonLandText(c: NationDemonLand): { label: string; text: string; computed: string[]; notes: string[] } {
  const k = c.own.majority.length;
  return {
    label: `${k ? `領内 ${c.own.provinces} 州のうち ${k} 州で魔族が人より多い` : c.own.demons >= 1 ? '魔族が人より多い州はない' : '領内に魔族の住む土地はない'}（推定）`,
    text: `人の人口と切り離して土地とマナから置くと、${c.year} 年の領内の魔族は ${num(c.own.demons)}（推定）。人は ${num(c.own.human)}`,
    computed: [`国の人口に使っている魔族の数（計算済みの概算）: ${num(c.own.computed)}。人の人口に対する比で置くので、人の少ない土地では魔族も少なくなる`],
    notes: [
      `どの国の領土でもない、魔族の出現する土地は ${c.unowned.provinces} 州。そこに住む魔族は ${num(c.unowned.demons)}（推定）、人は ${num(c.unowned.human)}。うち ${c.unowned.majority.length} 州で魔族が人より多い`,
      `世界全体では、推定 ${num(c.world.demons)}、計算済みの概算 ${num(c.world.computed)}。魔族が人より多いのは ${c.world.provinces} 州のうち ${c.world.majority.length} 州（推定）`,
      '推定 = 面積 × マナの濃さによる出現の強さ × 魔物の生息密度（知性化の系統）+ 人の人口に比例する変異の系統',
      `係数（仮置き）: ${DL_ASSUMPTIONS}`,
      '人の人口の計算は、マナの濃い土地で人が体調を崩すことを数えていない。数えれば、魔族が人より多い土地はこの推定より増える。氷床など州に入らない土地は含めていない',
      DL_NOTE,
    ],
  };
}
