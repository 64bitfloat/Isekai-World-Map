// 次の作業 32 周目（docs/fix-report.md 次の作業 32 周目）: 魔石の残存年数・枯渇の時期・代替の寄り先の推定（読み取り関数）。表示・試験・監査が同じ関数を使う。
// 歴史の計算・乱数・保存には使わない（在庫・採掘量・備蓄・人口・交易網・魔族の魔法の記録から読むだけ）。
//
// 切り分け: 歴史で計算済みなのは、州ごとの在庫（結晶化で増え、採掘で減る）、国の採掘・備蓄・配分、枯渇の出来事（在庫が初期の DEPLETED 以下になった年）。
// 計算していないのは、これから何年もつか・枯渇したら何で補うか・これからの輸入。国どうしの売買は歴史の計算にあり（版 31、crystalTrade.ts）、過ぎた分は魔石の収支（crystalBalance.ts）が出す。
//
// 式（i = 領内の鉱床の州、k = 年 y のターン、W = CD_WINDOW 年）:
//   (1) 年間の採掘 M_i = 直近 W 年の平均。1 ターンの採掘 = 前の在庫 + 結晶化 × 10 年 − 今の在庫
//   (2) 年間の減り N_i = M_i − 結晶化 c_i。枯渇までに掘れる量 R_i = max(0, 在庫 − 初期在庫 × DEPLETED)
//   (3) 州の残存年数 = R_i / N_i（R_i = 0 なら枯渇済み、N_i ≤ 0 なら今の掘り方では減らない）
//   (4) 国の残存年数 = 今の採掘の半分（CD_HALF）を担う鉱床が枯渇し終わるまでの年数（鉱床を残存年数の短い順に足す）。枯渇の年 = y + 残存年数
//       採掘は州の人口で決まり、掘る場所を別の鉱床へ移す計算はないので、在庫を国で合算しない（合算すると、ほとんど掘っていない大きな鉱床で年数が何千年にも伸びる）
//   (5) 需要 D = (CRYSTAL_DEMAND + MIL_DEMAND) × 人口。鉱床がすべて枯渇したとき、D を次の順に埋める:
//       結晶化 = Σ min(採掘能力, c_i) / D → 魔族の魔法 = 住民 1 人あたりの魔族の魔法 / 人の割合 → 輸入の余地 = 交易でつながる国の採掘の余力 / D → 残りが節約
//       どれも残りの不足を上限に切るので、4 つの和は 1。節約を除く 3 つの最大を「主な代替」とし、CD_SUB_MIN に届くものがなければ節約とする
import { CRYSTAL_ACCUM_YEARS, CRYSTAL_DEMAND, CRYSTAL_SOLID, DEPLETED, HISTORY_STEP, MIL_DEMAND, MINE_CAPACITY, regionLabelOf, snapshotAt, tradeAt, type History } from './history';
import { nationPopulation } from './demonPopulation';
import { getGrid } from './sphere';

/** 採掘の速さをならす年数。仮置き（戦時の需要と備蓄の積み増しで 1 ターンの値は揺れる） */
export const CD_WINDOW = 100;
/** これより先の枯渇は年を出さない（人口・領土が変わらない仮定が持たない）。仮置き */
export const CD_HORIZON = 1000;
/** 国の枯渇の時期とみなす、枯渇した鉱床が担っていた採掘の割合。仮置き */
export const CD_HALF = 0.5;
/** 主な代替に挙げる、需要に対する割合の下限。仮置き */
export const CD_SUB_MIN = 0.1;

/** 州 → 年間の結晶化量 [マナ/年]（歴史の計算と同じ式） */
const supplyCache = new WeakMap<History, Float64Array>();
export function crystalSupplyOf(h: History): Float64Array {
  let out = supplyCache.get(h);
  if (!out) {
    const area = getGrid().area, crystal = h.world.mana.crystal;
    out = Float64Array.from(h.map.provinces, (p) => [...p.cells, ...p.lakeCells].reduce((a, c) => a + crystal[c] * area[c], 0) * CRYSTAL_SOLID);
    supplyCache.set(h, out);
  }
  return out;
}

const isDeposit = (h: History, i: number) => h.map.provinces[i].resources.includes('manaCrystal');
const turnOf = (h: History, year: number) => Math.max(0, Math.min(h.snapshots.length - 1, Math.round(year / HISTORY_STEP)));

/** depleted = 枯渇済み / finite = 今の掘り方で減っている / lasting = 掘っているが減らない / idle = 掘っていない */
export type DepositState = 'depleted' | 'finite' | 'lasting' | 'idle';
export interface DepositOutlook {
  province: number;
  state: DepositState;
  stock: number;
  /** 農耕以前から溜まっていた初期の在庫 */
  initial: number;
  supply: number;
  /** 年間の採掘（直近 CD_WINDOW 年の平均） */
  mined: number;
  /** 枯渇（初期の DEPLETED）までに掘れる量 */
  left: number;
  /** 残存年数（枯渇済み = 0、減らないなら Infinity） */
  years: number;
}

/** 鉱床の州 i の年 y の見通し（(1)〜(3)）。鉱床でない州は null */
export function depositOutlook(h: History, i: number, year: number, window = CD_WINDOW): DepositOutlook | null {
  if (!isDeposit(h, i)) return null;
  const supply = crystalSupplyOf(h)[i];
  if (!(supply > 0)) return null;
  const k = turnOf(h, year), k0 = Math.max(0, k - Math.round(window / HISTORY_STEP));
  const stock = h.snapshots[k].crystalStock[i];
  const initial = supply * CRYSTAL_ACCUM_YEARS;
  const span = (k - k0) * HISTORY_STEP;
  const raw = span > 0 ? (h.snapshots[k0].crystalStock[i] - stock) / span + supply : 0;
  // 在庫は単精度の記録なので、1 ターンの丸め（在庫の 2^-23）と結晶化の 1/1000 のどちらかより小さい差は、丸めとみなして 0 にする（版 31 で結晶化が在庫の 60 万分の 1 になり、丸めの方が大きい）
  const noise = Math.max(supply * 1e-3, (Math.max(stock, h.snapshots[k0].crystalStock[i]) * 2 ** -23) / HISTORY_STEP);
  const mined = raw > noise ? raw : 0;
  const left = Math.max(0, stock - initial * DEPLETED);
  const net = mined - supply;
  const state: DepositState = left <= 0 ? 'depleted' : mined === 0 ? 'idle' : net > noise ? 'finite' : 'lasting';
  return { province: i, state, stock, initial, supply, mined, left, years: state === 'depleted' ? 0 : state === 'finite' ? left / net : Infinity };
}

export type Substitute = 'supply' | 'demon' | 'trade' | 'save';
export const SUBSTITUTES: readonly Substitute[] = ['supply', 'demon', 'trade', 'save'];
export const SUBSTITUTE_NAME: Record<Substitute, string> = { supply: '年々の結晶化', demon: '魔族の魔法', trade: '輸入の余地', save: '節約（使う量を減らす）' };

/**
 * none = 鉱床も備蓄もない / reserve = 鉱床がなく備蓄だけ / depleted = 鉱床がすべて枯渇 / idle = 枯渇していない鉱床を掘っていない
 * half = 今の採掘の半分が CD_HORIZON 年以内に枯渇 / some = 一部の鉱床だけが CD_HORIZON 年以内に枯渇 / lasting = CD_HORIZON 年以内に枯渇する鉱床がない
 */
export type CrystalState = 'none' | 'reserve' | 'depleted' | 'idle' | 'half' | 'some' | 'lasting';
export const CRYSTAL_STATE_NAME: Record<CrystalState, string> = {
  none: '領内に鉱床がない', reserve: '鉱床がなく、備蓄だけ', depleted: '鉱床は枯渇済み', idle: '鉱床はあるが掘っていない', half: '主な鉱床が枯渇に向かう', some: '一部の鉱床が枯渇に向かう', lasting: `${CD_HORIZON} 年以内に枯渇する鉱床はない`,
};

export interface NationCrystal {
  id: number;
  year: number;
  state: CrystalState;
  deposits: DepositOutlook[];
  /** 国の残存年数（(4)。枯渇済み・鉱床なし = 0、半分が枯渇しないなら Infinity。reserve は備蓄が続く年数） */
  years: number;
  /** 今の採掘の半分が枯渇する年（推定）。half のときだけ */
  runOut: number | null;
  /** CD_HORIZON 年以内に枯渇する鉱床が担う、今の採掘の割合 */
  minedLost: number;
  /** 最も早く枯渇する鉱床 */
  first: DepositOutlook | null;
  population: number;
  /** 平時の年間需要 */
  demand: number;
  /** 計算済み: 国の年間採掘量・備蓄・産業と軍事の充足率 */
  minedNow: number;
  reserve: number;
  use: number;
  milUse: number;
  /** 鉱床がすべて枯渇したとき、需要を何で埋めるか（和は 1。人口 0 なら null） */
  cover: Record<Substitute, number> | null;
  main: Substitute | null;
  /** 交易網でつながり、採掘の余力のある国 */
  partners: number[];
}

/** 国の採掘の余力 [マナ/年] = 枯渇していない鉱床の採掘能力の和 − 自国の需要（負なら 0） */
export function spareMining(h: History, id: number, year: number): number {
  const s = snapshotAt(h, year);
  let pop = 0, cap = 0;
  for (let i = 0; i < s.owner.length; i++) {
    if (s.owner[i] !== id) continue;
    pop += s.population[i];
    const d = depositOutlook(h, i, year);
    if (d && d.left > 0) cap += Math.min(MINE_CAPACITY * s.population[i], d.left / HISTORY_STEP + d.supply);
  }
  return Math.max(0, cap - (CRYSTAL_DEMAND + MIL_DEMAND) * pop);
}

/** (5) 需要を 結晶化 → 魔族の魔法 → 輸入の余地 → 節約 の順に埋める。引数は需要に対する比 */
export function coverDemand(supply: number, demon: number, trade: number): Record<Substitute, number> {
  let gap = 1;
  const take = (v: number) => { const x = Math.min(gap, Math.max(0, v)); gap -= x; return x; };
  const a = take(supply), b = take(demon), c = take(trade);
  return { supply: a, demon: b, trade: c, save: Math.max(0, gap) };
}

/** 節約を除く最大の代替。CD_SUB_MIN に届くものがなければ節約 */
export function mainSubstitute(cover: Record<Substitute, number>): Substitute {
  const best = (['supply', 'demon', 'trade'] as const).reduce((a, b) => (cover[b] > cover[a] ? b : a));
  return cover[best] >= CD_SUB_MIN ? best : 'save';
}

/** (4) 残存年数の短い順に採掘を足し、CD_HALF に届いた鉱床の残存年数。掘っていない・届かないなら Infinity */
export function halfLife(deposits: readonly DepositOutlook[]): number {
  const total = deposits.reduce((a, d) => a + d.mined, 0);
  if (!(total > 0)) return Infinity;
  let acc = 0;
  for (const d of [...deposits].sort((a, b) => (a.years === b.years ? a.province - b.province : a.years < b.years ? -1 : 1))) {
    acc += d.mined;
    if (acc >= total * CD_HALF * (1 - 1e-9)) return d.years;
  }
  return Infinity;
}

/** 国 id の年 y の魔石の見通し。その年に国がなければ null */
export function nationCrystal(h: History, id: number, year: number): NationCrystal | null {
  const s = snapshotAt(h, year);
  if (!(id >= 0 && id < s.capital.length && s.capital[id] >= 0)) return null;
  const deposits: DepositOutlook[] = [];
  let population = 0, flow = 0;
  for (let i = 0; i < s.owner.length; i++) {
    if (s.owner[i] !== id) continue;
    population += s.population[i];
    const d = depositOutlook(h, i, s.year);
    if (!d) continue;
    deposits.push(d);
    flow += Math.min(MINE_CAPACITY * s.population[i], d.supply);
  }
  const demand = (CRYSTAL_DEMAND + MIL_DEMAND) * population;
  const reserve = s.crystalReserve[id] ?? 0;
  const alive = deposits.filter((d) => d.left > 0);
  const mined = alive.reduce((a, d) => a + d.mined, 0);
  const half = halfLife(alive);
  const soon = alive.filter((d) => d.years <= CD_HORIZON);
  const state: CrystalState =
    !deposits.length ? (reserve > 0 ? 'reserve' : 'none')
    : !alive.length ? 'depleted'
    : mined === 0 ? 'idle'
    : half <= CD_HORIZON ? 'half' : soon.length ? 'some' : 'lasting';
  const years = state === 'reserve' ? (demand > 0 ? reserve / demand : Infinity)
    : state === 'depleted' || state === 'none' ? 0 : half;
  const first = alive.reduce<DepositOutlook | null>((m, d) => (d.state === 'finite' && (!m || d.years < m.years) ? d : m), null);
  // 交易網でつながる国（この年の交易網の区間の両端の持ち主）
  const linked = new Set<number>();
  for (const e of tradeAt(h, s.year).edges) {
    const a = s.owner[e.a], b = s.owner[e.b];
    if (a === id && b >= 0 && b !== id) linked.add(b);
    if (b === id && a >= 0 && a !== id) linked.add(a);
  }
  const spare = [...linked].sort((a, b) => a - b).map((o) => ({ o, v: spareMining(h, o, s.year) })).filter((x) => x.v > 0);
  const np = nationPopulation(h, id, s.year);
  const cover = demand > 0 ? coverDemand(flow / demand, np.demonMagic / Math.max(1e-9, 1 - np.demonShare), spare.reduce((a, x) => a + x.v, 0) / demand) : null;
  return {
    id, year: s.year, state, deposits, years,
    runOut: state === 'half' ? Math.round(s.year + years) : null,
    minedLost: mined > 0 ? soon.reduce((a, d) => a + d.mined, 0) / mined : 0,
    first, population, demand, minedNow: s.crystalMined[id] ?? 0, reserve, use: s.crystalUse[id] ?? 0, milUse: s.crystalMilUse[id] ?? 0,
    cover, main: cover ? mainSubstitute(cover) : null,
    partners: spare.map((x) => x.o),
  };
}

export const CD_ASSUMPTIONS = `採掘の速さをならす年数 ${CD_WINDOW} 年、年を出す範囲 ${CD_HORIZON} 年以内、枯渇とみなす採掘の割合 ${CD_HALF * 100}%、主な代替の下限 需要の ${CD_SUB_MIN * 100}%、代替を埋める順（結晶化 → 魔族の魔法 → 輸入の余地 → 節約）`;
export const CD_NOTE = '残存年数・枯渇の時期・代替は、記録から仮置きの規則で推定した表示専用の値で、歴史の計算には使っていない。これから起きることの記録ではない';
export const CD_TRADE_NOTE = '過ぎた 10 年の売買は「魔石の収支」に出す。輸入の余地は売買の記録ではなく、交易網でつながる国に採掘の余力があるかだけを見た値で、複数の国が同じ余力を数えることがある';

const pct = (v: number) => `${(v * 100).toFixed(0)}%`;
const mana = (v: number) => (v > 0 ? v.toExponential(2) : '0');
/** 年数の丸め: 100 年未満は 10 年単位（10 年未満は「10 年未満」）、それ以上は 50 年単位 */
export const roughYears = (v: number) => (v < 10 ? '10 年未満' : `約 ${v < 100 ? Math.round(v / 10) * 10 : Math.round(v / 50) * 50} 年`);

/** 表示の文: 見出し・推定の文・計算済みの文・各段の値と注記 */
export function crystalText(h: History, c: NationCrystal): { label: string; text: string; computed: string[]; notes: string[] } {
  const n = (s: DepositState) => c.deposits.filter((d) => d.state === s).length;
  const alt = c.main && c.cover ? (c.main === 'save' ? '、代わりはほとんどなく節約に寄る' : `、主な代替は${SUBSTITUTE_NAME[c.main]}`) : '';
  const head = c.state === 'half' ? `主な鉱床はあと${roughYears(c.years)}`
    : c.state === 'reserve' ? `鉱床がなく、備蓄は${roughYears(c.years)}でなくなる` : CRYSTAL_STATE_NAME[c.state];
  const label = `${head}（推定${alt}）`;
  const text = c.state === 'half' ? `直近 ${CD_WINDOW} 年の掘り方が続けば、今の採掘の半分を担う鉱床が ${Math.round(c.runOut! / 10) * 10} 年ごろまでに枯渇する（推定、あと${roughYears(c.years)}）`
    : c.state === 'some' ? `直近 ${CD_WINDOW} 年の掘り方が続けば、${CD_HORIZON} 年以内に枯渇する鉱床が担うのは今の採掘の ${pct(c.minedLost)}（推定）`
    : c.state === 'lasting' ? `直近 ${CD_WINDOW} 年の掘り方が続くかぎり、${CD_HORIZON} 年以内に枯渇する鉱床はない（推定）`
    : c.state === 'idle' ? `直近 ${CD_WINDOW} 年に、枯渇していない鉱床を掘った記録がなく、枯渇の時期は出せない（推定の対象外）`
    : c.state === 'depleted' ? '領内の鉱床はどれも枯渇していて、掘れるのは残りわずかな在庫と年々の結晶化の分だけ（代替は推定）'
    : c.state === 'reserve' ? `領内に鉱床がなく、残った備蓄は平時の需要なら${roughYears(c.years)}でなくなる（推定）`
    : '領内に魔石の鉱床も備蓄もない（代替は推定）';
  return {
    label,
    text,
    computed: [
      `歴史の計算（計算済み）: ${c.year} 年の領内の鉱床 ${c.deposits.length} 州（うち枯渇 ${n('depleted')} 州）、採掘 年 ${mana(c.minedNow)} マナ、備蓄 ${mana(c.reserve)} マナ、充足率は産業 ${pct(c.use)}・軍事 ${pct(c.milUse)}`,
    ],
    notes: [
      ...(c.deposits.length ? [`鉱床の内訳（推定）: 減り続けている ${n('finite')}・減らない ${n('lasting')}・掘っていない ${n('idle')}・枯渇済み ${n('depleted')} 州`] : []),
      ...(c.first && c.first.years <= CD_HORIZON ? [`最も早く枯渇する鉱床（推定）: ${regionLabelOf(h, c.first.province)}、${Math.round((c.year + c.first.years) / 10) * 10} 年ごろ（在庫は初期の ${pct(c.first.stock / c.first.initial)}、採掘は結晶化の ${(c.first.mined / c.first.supply).toFixed(1)} 倍）`] : []),
      ...(c.cover ? [
        `${c.deposits.length ? '領内の鉱床がすべて枯渇したとき' : '鉱床のない今の領土で'}、平時の需要を何で埋めるか（推定）: ${SUBSTITUTES.map((k) => `${SUBSTITUTE_NAME[k]} ${pct(c.cover![k])}`).join('・')}`,
        '魔族の魔法は体内のマナによるもので、魔石を使わない。今も使っている分を数えたもので、枯渇に合わせて増えるとはみなさない',
        CD_TRADE_NOTE,
      ] : []),
      `残存年数 = 枯渇（初期の在庫の ${DEPLETED * 100}%）までに掘れる量 ÷（採掘 − 結晶化）。人口・領土が今のままとした値。国の時期は、今の採掘の ${CD_HALF * 100}% を担う鉱床が枯渇し終わる年`,
      `係数（仮置き）: ${CD_ASSUMPTIONS}`,
      CD_NOTE,
    ],
  };
}
