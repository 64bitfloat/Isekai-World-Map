// 飲める水とマナ水（次の作業 1 周目）
//
// 水中マナ濃度指数 world.mana.waterMana（mana.ts）を、州・国の単位でまとめて表示に使う。
// 飲用の上限 DRINKABLE_WATER_MANA_MAX は仮置き。居住適性・人口・歴史の計算には使わない（表示と監査だけ）。
import type { World } from '../types/world';
import { DRINKABLE_WATER_MANA_MAX, isDrinkable } from './mana';

/** 水源の種類ごとの集計 */
export interface WaterSourceStat {
  /** セル数 */
  cells: number;
  /** 飲める（濃度指数が上限以下の）セル数 */
  clean: number;
  /** 濃度指数の最大 */
  maxMana: number;
}

export interface ProvinceWater {
  /** 大河（累積流量が河川の閾値以上、湖を除く） */
  river: WaterSourceStat;
  /** 湖（州内の湖セルと、州が岸として使う湖セル） */
  lake: WaterSourceStat;
  /** 雨水起源の小川・湧き水（それ以外の陸セル） */
  rain: WaterSourceStat;
  /** 川・湖・雨水のどれかに飲める水源がある */
  drinkable: boolean;
  /** 飲めない（マナの濃い）川がある */
  manaRiver: boolean;
  /** 飲めない（マナの濃い）湖がある */
  manaLake: boolean;
  /** 雨水の小川・湧き水の半分以上が飲めない */
  manaSpring: boolean;
}

const empty = (): WaterSourceStat => ({ cells: 0, clean: 0, maxMana: 0 });

/** セルの水源の種類 */
export function waterKind(world: World, i: number): 'sea' | 'lake' | 'river' | 'rain' {
  const h = world.hydrology;
  // 海面下の窪地の湖も含め、標高が負のセルは水中マナを計算していない（mana.ts は陸の水だけを流す）
  if (world.elevation[i] < 0) return 'sea';
  if (h.lake[i]) return 'lake';
  return h.flux[i] >= h.riverThreshold ? 'river' : 'rain';
}

/** 州の水源（cells: 州のセル、lakeCells: 岸として使う湖のセル） */
export function provinceWater(world: World, pr: { cells: number[]; lakeCells?: number[] }): ProvinceWater {
  const wm = world.mana.waterMana;
  const out = { river: empty(), lake: empty(), rain: empty() };
  const seen = new Set<number>();
  const add = (i: number) => {
    if (seen.has(i)) return;
    seen.add(i);
    const k = waterKind(world, i);
    if (k === 'sea') return;
    const s = out[k];
    s.cells++;
    if (isDrinkable(wm[i])) s.clean++;
    s.maxMana = Math.max(s.maxMana, wm[i]);
  };
  for (const i of pr.cells) add(i);
  for (const i of pr.lakeCells ?? []) add(i);
  return {
    ...out,
    drinkable: out.river.clean + out.lake.clean + out.rain.clean > 0,
    manaRiver: out.river.cells > out.river.clean,
    manaLake: out.lake.cells > out.lake.clean,
    manaSpring: out.rain.cells > 0 && out.rain.clean * 2 < out.rain.cells,
  };
}

/** 飲用の上限が仮置きであることの注記（小窓に出す） */
export const DRINKABLE_NOTE = `水中マナ濃度指数（陸の中央値 = 1）が ${DRINKABLE_WATER_MANA_MAX} 以下を飲める水とする（上限は仮置き。居住・人口・歴史の計算には未反映）`;

/** 州の水源の本文（自然な言葉）と小窓の計算値 */
export function provinceWaterText(w: ProvinceWater): { body: string; meta: string[] } {
  const clean: string[] = [];
  if (w.river.clean) clean.push('川');
  if (w.lake.clean) clean.push('湖');
  if (w.rain.clean) clean.push('雨水の小川・湧き水');
  const mana: string[] = [];
  if (w.manaLake) mana.push('マナの溶けた湖');
  if (w.manaRiver) mana.push('マナの溶けた川');
  if (w.manaSpring && w.rain.clean) mana.push('マナの溶けた湧き水（小川・湧き水の半分以上）');
  const body = w.drinkable
    ? `飲める水: ${clean.join('・')}${mana.length ? `。ほかに${mana.join('・')}があり、その水を飲み続けると体調を崩す` : ''}`
    : `飲める水源がない（川も湖も湧き水もマナが濃く、飲み続けると体調を崩す）`;
  const pct = (s: WaterSourceStat) => `${Math.round((s.clean / Math.max(1, s.cells)) * 100)}%`;
  const meta = [
    ...(w.river.cells ? [`川 ${w.river.cells} 区画（飲める ${pct(w.river)}、濃度指数の最大 ${w.river.maxMana.toFixed(2)}）`] : []),
    ...(w.lake.cells ? [`湖 ${w.lake.cells} 区画（飲める ${pct(w.lake)}、最大 ${w.lake.maxMana.toFixed(2)}）`] : []),
    ...(w.rain.cells ? [`雨水の小川・湧き水 ${w.rain.cells} 区画（飲める ${pct(w.rain)}、最大 ${w.rain.maxMana.toFixed(2)}）`] : []),
    DRINKABLE_NOTE,
  ];
  return { body, meta };
}

/** 国の水源の集計 */
export interface NationWater {
  provinces: number;
  /** 飲める水源を持つ州 */
  drinkable: number;
  /** マナ水の湖がある州 */
  manaLake: number;
  /** マナ水の川がある州 */
  manaRiver: number;
}

export function nationWater(world: World, provinces: { cells: number[]; lakeCells?: number[] }[]): NationWater {
  const out: NationWater = { provinces: provinces.length, drinkable: 0, manaLake: 0, manaRiver: 0 };
  for (const pr of provinces) {
    const w = provinceWater(world, pr);
    if (w.drinkable) out.drinkable++;
    if (w.manaLake) out.manaLake++;
    if (w.manaRiver) out.manaRiver++;
  }
  return out;
}

/** 国の水源の本文（短く） */
export function nationWaterText(w: NationWater): string {
  if (!w.provinces) return '領土がない';
  const share = w.drinkable / w.provinces;
  const head = share >= 0.999 ? 'どの州にも飲める水がある'
    : share >= 0.8 ? `ほとんどの州に飲める水がある（${w.provinces - w.drinkable} 州は乏しい）`
    : share >= 0.4 ? `飲める水のある州は ${Math.round(share * 10)} 割ほど`
    : `飲める水のある州は少ない（${w.drinkable}/${w.provinces} 州）`;
  const mana = [w.manaLake ? `マナ水の湖 ${w.manaLake} 州` : '', w.manaRiver ? `マナ水の川 ${w.manaRiver} 州` : ''].filter(Boolean);
  return mana.length ? `${head}。${mana.join('・')}` : head;
}
