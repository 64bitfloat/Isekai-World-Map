// 飲める水とマナ水（次の作業 1 周目）
//
// 水中マナ濃度指数 world.mana.waterMana（mana.ts）を、州・国の単位でまとめて表示に使う。
// 飲用の上限 DRINKABLE_WATER_MANA_MAX は仮置き。居住適性・人口・歴史の計算には使わない（表示と監査だけ）。
import type { World } from '../types/world';
import { DRINKABLE_WATER_MANA_MAX, isDrinkable } from './mana';
import { ARID_WATER, PREMODERN_SHARE, WaterAccess } from './ecology';
import { getGrid } from './sphere';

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
  if (w.manaSpring) mana.push('マナの溶けた湧き水（小川・湧き水の半分以上）');
  const body = w.drinkable
    ? `飲める水: ${clean.join('・')}${mana.length ? `。ほかに${mana.join('・')}があり、その水を飲み続けると体調を崩す` : ''}`
    : `飲める水源がない（川も湖も湧き水もマナが濃く、飲み続けると体調を崩す）`;
  const pct = (s: WaterSourceStat) => `${Math.round((s.clean / Math.max(1, s.cells)) * 100)}%`;
  const meta = [
    ...(w.river.cells ? [`川 ${w.river.cells} マス（飲める ${pct(w.river)}、濃度指数の最大 ${w.river.maxMana.toFixed(2)}）`] : []),
    ...(w.lake.cells ? [`湖 ${w.lake.cells} マス（飲める ${pct(w.lake)}、最大 ${w.lake.maxMana.toFixed(2)}）`] : []),
    ...(w.rain.cells ? [`雨水の小川・湧き水 ${w.rain.cells} マス（飲める ${pct(w.rain)}、最大 ${w.rain.maxMana.toFixed(2)}）`] : []),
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
  /** 乾燥地の水の上限が収容力を下げている州（次の作業 11 周目）と、領内の収容力・水の上限を掛けない場合の収容力 [人] */
  aridLimited?: number;
  capacity?: number;
  uncapped?: number;
}

export function nationWater(world: World, provinces: { cells: number[]; lakeCells?: number[] }[]): NationWater {
  const out: NationWater = { provinces: provinces.length, drinkable: 0, manaLake: 0, manaRiver: 0, aridLimited: 0, capacity: 0, uncapped: 0 };
  for (const pr of provinces) {
    const a = aridWater(world, pr);
    if (a.limited) out.aridLimited!++;
    out.capacity! += a.capacity;
    out.uncapped! += a.uncapped;
    const w = provinceWater(world, pr);
    if (w.drinkable) out.drinkable++;
    if (w.manaLake) out.manaLake++;
    if (w.manaRiver) out.manaRiver++;
  }
  return out;
}

/**
 * 減った割合の表示（国・州・地点で共通。次の作業 41 周目）: 整数の % に丸めるが、減っているのに 0%、残っているのに 100% と書かない
 */
export function cutText(share: number): string {
  const n = Math.round(share * 100);
  return share > 0 && n === 0 ? '1% 未満の減少' : share < 1 && n === 100 ? '99% を超える減少' : `${n}% 減`;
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
  const text = mana.length ? `${head}。${mana.join('・')}` : head;
  // 乾燥地の水の上限（次の作業 11 周目）: 領内の収容力がどれだけ水で抑えられているか
  if (w.aridLimited && w.uncapped && w.capacity !== undefined && w.uncapped > w.capacity) {
    const cut = cutText(1 - w.capacity / w.uncapped);
    return `飲み水: ${text}。農耕と暮らしの水の量: 乾いた土地に年中使える川・湖がなく水が人口を抑える州 ${w.aridLimited} 州（領内の人口収容力は水の上限で ${cut}）`;
  }
  return text;
}

// ---- 乾燥地の水の上限（次の作業 11 周目）: 乾燥気候（BW/BS）で常時の水源（灌漑できる川・湖）がないセルは、
// 水の量（水源なしの上限・ワジ・地下水の涵養）が人口収容力の上限を決める（ecology.ts）。州・国の説明はその計算値を集計して出す

/** 州の乾燥地の水の内訳 */
export interface AridWater {
  /** 区分ごとのセル数（乾燥気候のセルだけ。Rain は乾燥気候でないセル） */
  cells: Record<'rain' | 'perennial' | 'oasis' | 'wadi' | 'dry', number>;
  /** 水の上限が効いた（収容力を下げた）セル数 */
  limited: number;
  /** 州の人口収容力 [人] と、水の上限を掛けない場合の値 [人] */
  capacity: number;
  uncapped: number;
  /** 帯水層の涵養の合計 [m³/s]（常時の水源のないセルの分） */
  recharge: number;
}

const ACCESS_KEY: Record<number, keyof AridWater['cells']> = {
  [WaterAccess.Rain]: 'rain', [WaterAccess.Perennial]: 'perennial', [WaterAccess.Oasis]: 'oasis', [WaterAccess.Wadi]: 'wadi', [WaterAccess.Dry]: 'dry',
};

/** 州のセルの水の区分と、水の上限の効き方を集計する（州の capacity と同じ面積の重みで数える） */
export function aridWater(world: World, pr: { cells: number[] }): AridWater {
  const eco = world.ecology;
  const g = getGrid();
  const out: AridWater = { cells: { rain: 0, perennial: 0, oasis: 0, wadi: 0, dry: 0 }, limited: 0, capacity: 0, uncapped: 0, recharge: 0 };
  for (const c of pr.cells) {
    const a = g.area[c] * 510e6;
    out.cells[ACCESS_KEY[eco.waterAccess[c]] ?? 'rain']++;
    out.capacity += eco.capacity[c] * a;
    out.uncapped += (eco.capacity[c] / Math.max(1e-6, eco.waterFactor[c])) * a;
    if (eco.waterFactor[c] < 1) out.limited++;
    if (eco.waterCeiling[c] >= 0) out.recharge += eco.recharge[c];
  }
  return out;
}

/** 水の上限の仮置きの注記 */
export const ARID_WATER_NOTE = `乾燥気候（BW/BS）で常時の水源（灌漑できる川・湖）がないセルは、水で収容力の上限が決まる: 水源なし BW ${ARID_WATER.dryDensity.BW}・BS ${ARID_WATER.dryDensity.BS} 人/km²（前近代の上限 ×${PREMODERN_SHARE} で約 ${(ARID_WATER.dryDensity.BW * PREMODERN_SHARE).toFixed(2)}・${(ARID_WATER.dryDensity.BS * PREMODERN_SHARE).toFixed(2)} 人/km²）、ワジ・小河川はその ${ARID_WATER.wadiMult} 倍、地下水は河道の伝達損失（川床から浸み込む水）の ${ARID_WATER.gwUsable} を 1 人年 ${ARID_WATER.waterPerCapita} m³ で割った人数分を足す（上乗せは ${ARID_WATER.oasisMax} 人/km² まで、${ARID_WATER.oasisMin} 以上をオアシスとする）。係数はすべて仮置き`;

const man = (v: number) => (v >= 1e4 ? `約 ${Math.round(v / 1e4).toLocaleString()} 万人` : `約 ${Math.round(v).toLocaleString()} 人`);

/** 州の乾燥地の水の上限の本文と小窓の計算値（乾燥気候のセルがなければ null） */
export function aridWaterText(w: AridWater): { body: string; meta: string[] } | null {
  const arid = w.cells.perennial + w.cells.oasis + w.cells.wadi + w.cells.dry;
  if (!arid) return null;
  const parts = [
    w.cells.perennial ? `常時の水源 ${w.cells.perennial}` : '',
    w.cells.wadi ? `ワジ・小河川 ${w.cells.wadi}` : '',
    w.cells.oasis ? `地下水のオアシス ${w.cells.oasis}` : '',
    w.cells.dry ? `水源なし ${w.cells.dry}` : '',
  ].filter(Boolean).join('・');
  const cut = w.uncapped > 0 ? 1 - w.capacity / w.uncapped : 0;
  // limited=0 は「常時の水源がある」とは限らない: ワジ・オアシス・水源なしでも元の収容力が上限以下なら効かない（Codexレビュー11周目P2）
  const body = w.limited
    ? `農耕と暮らしの水の量: 乾燥地の水が人口を抑える。人口収容力 ${man(w.capacity)}（水の上限がなければ ${man(w.uncapped)}。${cutText(cut)}）`
    : w.cells.perennial === arid
      ? `乾燥気候のマスはあるが、水の上限は効いていない（乾燥気候のマスはすべて常時の水源がある）`
      : `乾燥気候のマスはあるが、水の上限による収容力の減少はない（元の収容力が水の上限以下）`;
  const meta = [
    `乾燥気候のマス ${arid}（${parts}）${w.cells.rain ? `、乾燥気候でないマス ${w.cells.rain}` : ''}`,
    ...(w.limited ? [`水の上限が効いたマス ${w.limited}、帯水層の涵養の合計 ${w.recharge.toFixed(1)} m³/s`] : []),
    `実際の人口は収容力 × 農法の水準（最大 ${PREMODERN_SHARE}）に向かって増減する（歴史の計算と同じ値）`,
    ARID_WATER_NOTE,
  ];
  return { body, meta };
}
