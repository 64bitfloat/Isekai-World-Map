// 魔族の人口: 州の魔族の発生（demons.ts の demonOrigin: マナの濃さによる知性化と人間型変異の 2 系統、補充の上限）から、
// 表示年の州の人口に対する魔族の数を出し、国の人口の内訳（人間 / 魔族、魔族のうち知性化 / 変異）にする。
// 仮置き: 魔族は長命・低繁殖で増えすぎない（設定）が寿命・繁殖の速さは計算しないので、州の魔族の数 = 人の人口 × 人 1 に対する魔族の数（定常の比）。
// 人の住まない土地の魔族は数えない。歴史の州の人口（snapshot.population）は人間の人口のまま。
import { snapshotAt, type History } from './history';
import { demonContactAt, demonMagicWith, demonOrigin } from './demons';
import { manaSurge } from './eruption';
import type { DemonLanguage } from './demonLanguage';

/** 魔族の人口の注記（メタ情報。表示は小窓側に置く） */
export const DEMON_POP_NOTE = '魔族の人口は概算: 州ごとに、マナの濃さで起きる魔物の知性化と人の系統の変異（2 系統）から人 1 に対する魔族の数を計算し、周囲のマナで養える上限で頭打ちにして、人の人口に掛けた値。係数は仮置き。魔族は長命・低繁殖で増えすぎない設定だが、寿命・繁殖の速さは計算していない。人の住まない土地の魔族は数えていない';

export interface NationPopulation {
  human: number;
  demon: number;
  total: number;
  /** 魔族のうち知性化の系統 / 人間型変異の系統 */
  uplift: number;
  mutate: number;
  /** 住民のうち魔族の割合 */
  demonShare: number;
  /** 国の住民 1 人あたりの魔族の魔法（魔石を需要どおり使う人 = 1）。人口加重。大噴火の後のマナの増し分を含む（次の作業 52 周目） */
  demonMagic: number;
}

/** 州の魔族の人口（人の人口 × 人 1 に対する魔族の数） */
export function provinceDemons(h: History, province: number, humanPop: number): number {
  return humanPop * demonOrigin(h.world, h.map.provinces, province).perHuman;
}

/** 国の人口の内訳（表示年の領土） */
export function nationPopulation(h: History, polity: number, year: number): NationPopulation {
  const s = snapshotAt(h, year);
  let human = 0, demon = 0, uplift = 0, mutate = 0, magic = 0;
  for (let i = 0; i < s.owner.length; i++) {
    if (s.owner[i] !== polity) continue;
    const o = demonOrigin(h.world, h.map.provinces, i);
    const hp = s.population[i];
    const d = hp * o.perHuman;
    human += hp;
    demon += d;
    uplift += d * o.upliftFrac;
    mutate += d * (1 - o.upliftFrac);
    magic += (hp + d) * demonMagicWith(o, manaSurge(h.eruptions, h.map.provinces[i].center, s.year));
  }
  const total = human + demon;
  return { human, demon, total, uplift, mutate, demonShare: total > 0 ? demon / total : 0, demonMagic: total > 0 ? magic / total : 0 };
}

/** 州ごとの住民（人 + 魔族）。言語の話者数に使う */
export function inhabitantsAt(h: History, year: number): Float64Array {
  const s = snapshotAt(h, year);
  const out = new Float64Array(s.population.length);
  for (let i = 0; i < out.length; i++) out[i] = s.population[i] * (1 + demonOrigin(h.world, h.map.provinces, i).perHuman);
  return out;
}

/** 魔族語の話者（表示年。話される州の魔族のうち、その種族の分。概算） */
export function demonLanguageSpeakers(h: History, lang: DemonLanguage, year: number): number {
  const s = snapshotAt(h, year);
  let n = 0;
  for (const i of lang.provinces) {
    const share = demonContactAt(h, i).species.find((x) => x.id === lang.species)?.share ?? 0;
    n += provinceDemons(h, i, s.population[i]) * share;
  }
  return n;
}
