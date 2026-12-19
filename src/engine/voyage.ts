// 海洋横断・大陸間接触の第一歩（次の作業 12 周目）
//  1. 帆走の航路の日数: 海のセルを 8 近傍でたどり、区間ごとの日数 = 距離 ÷（帆走の速さ ×（1 + 追い風の係数 × 風の追い成分）+ 海流の追い成分）。
//     風は気候の卓越風（climate.windU/V）、海流は気候の表層海流（climate.currentU/V）をそのまま使う（表示専用の別計算はしない）。
//     往路と復路は別に計算する（順流・追い風の向きで安く、逆流・向かい風で高い）。海氷（年平均気温 −2°C 以下の海。州の海路と同じ）は通れない
//  2. 外洋航海の能力: 時代（年）・港（海に面し、河口があるか交易量が多い州）・沿岸の州の人口から決める。近海（州の海路 = 海 6 セル以内）は
//     版 28（次の作業 17 周目）から海のセル数で使える年を絞る（provinces.ts SEA_ERA。2 セル以内は 0 年から、3〜4 セルは 500 年から、5〜6 セルは 1000 年から）。
//     外洋の航路は、同じ出発の海岸セルと同じ到着の海岸セルの組で往路・復路とも航続日数以内のときだけ記録する（次の作業 13 周目、roundTripAt）
//  3. 陸路と近海の海路でつながる州のまとまり（連結成分）: これをまたぐ移動は、外洋の航路が記録されるまで起きない
//  4. 漂着（次の作業 17 周目）: 往路は航続日数以内でも、どの海岸の組でも往復が成り立たない先は航路にせず、まとまりの組ごとに 1 度だけ記録する（oneWayAt）。
//     交易・農耕の伝播・植民・人口・民族は動かさない
//  5. 初接触の人口減少（次の作業 17 周目）: 長く隔絶していたまとまりの最初の外洋の航路の段（発見・交易・植民）で、人口に一度ずつ掛ける（CONTACT_SHOCK）
// 係数はすべて仮置き（docs/fix-report.md 次の作業 12 周目の仮置き一覧）。
import type { World } from '../types/world';
import type { Province } from './provinces';
import { MinHeap } from './hydrology';
import { getGrid, smoothstep } from './sphere';

const R_KM = 6371;

/** 帆走の航路の係数（仮置き） */
export const SAIL = {
  /** 帆走の基準の速さ [km/日]（凪・逆風の待ちを含めた平均。帆船の 2〜3 ノット相当） */
  shipKmPerDay: 110,
  /** 追い風の係数: 速さ × (1 + windGain × 風の追い成分)。真の追い風（卓越風の強さ 1）で ×1.4、真の向かい風で ×0.6（間切りの損失） */
  windGain: 0.4,
  /** 表層海流の成分 1 あたりの流速 [m/s]（気候の海流は無次元の成分。西岸境界流の最大 1.4 → 0.7 m/s、赤道海流 0.8 → 0.4 m/s） */
  currentMs: 0.5,
  /** 速さの下限 [km/日]（強い逆流・向かい風でも漂うよりは進む） */
  minKmPerDay: 20,
  /** 通れない海氷（年平均気温がこれ以下の海。州の海路 provinces.ts と同じ） */
  seaIceTemp: -2,
} as const;

/** 外洋航海の能力の係数（仮置き） */
export const NAV = {
  /** 外洋航海の時代の始まり / 航続日数が最大になる年（青銅器時代の終わり BRONZE_END 〜 前近代の終わりの手前） */
  eraStart: 1500,
  eraFull: 2700,
  /** 外洋の航続日数の最大 [日]（補給なしで往復の片道を渡れる日数） */
  rangeDays: 45,
  /** 外洋航海の能力に要る、国の沿岸の州の人口の合計（船大工・水夫・食料の供給の代理） */
  coastalPopMin: 1_000_000,
  /** 航続日数が最大になる沿岸の州の人口 */
  coastalPopFull: 4_000_000,
  /** 航路の探索・植民の判定の間隔 [年]（交易網の更新と同じ 50 年） */
  every: 50,
} as const;

/** 植民の係数（仮置き） */
export const COLONY = {
  /** 発見から植民までの最短の年数 */
  delay: 100,
  /** 同じ航路からの次の植民までの年数 */
  every: 100,
  /** 植民先の州の条件: 収容力 × その年の農法の水準 ≥ 国家形成の人口の半分（STATE_POP × 0.5。自活できる農地） */
  foodShare: 0.5,
} as const;

/**
 * 初接触の人口減少の係数（次の作業 17 周目、仮置き）。対象は、まとまり（陸路・近海の海路でつながる州の集まり）にとって最初の外洋の航路の段だけ。
 * 減少率 = max × 隔絶の度合い × 強さの増分 × 側の倍率。
 *  - 隔絶の度合い = smoothstep(isoFrom, isoFull, 隔絶年数)。隔絶年数 = 航路の発見の年 − まとまりで最初に農耕が始まった年（農耕がなければ 0 年）
 *  - 強さ: 発見 0.4・交易の流れ 0.7・植民 1.0。同じまとまりが既に受けた強さは差し引く（増分 = 段の強さ − 受けた強さ。最大でも合計 1.0）
 *  - 側の倍率: 接触の多い側（この航路より前の外洋の航路の数が多い側。同数なら人口の多い側、それも同じなら発見した側）は otherSide 倍
 * 人口はまとまりの全州に一度だけ (1 − 減少率) を掛け、以後は今の人口の式（収容力 × 農法の水準へ寄せる）で戻る（成長率は変えない）。
 * 病気の種類・症状・広がり方は計算しない（モデルにしたのは初接触の後の人口の一度の減少だけ）
 */
export const CONTACT_SHOCK = {
  max: 0.3,
  isoFrom: 500,
  isoFull: 2000,
  strength: { discover: 0.4, trade: 0.7, colony: 1.0 },
  otherSide: 0.2,
} as const;
export type ContactStage = keyof typeof CONTACT_SHOCK.strength;
/** 初接触の人口減少の隔絶の度合い 0..1 */
export const contactIsolation = (years: number) => smoothstep(CONTACT_SHOCK.isoFrom, CONTACT_SHOCK.isoFull, years);

/** 独立の農耕の起源（次の作業 12 周目）: 既存の起源と陸路・近海でつながらない連結成分のうち、この面積以上なら独立に農耕が始まる [km²] */
export const INDEPENDENT_CRADLE_AREA = 2_000_000;

/** 外洋航海の時代の進み 0..1（年だけで決まる） */
export const navEra = (year: number) => smoothstep(NAV.eraStart, NAV.eraFull, year);

/** 外洋航海の能力: 港があり、沿岸の州の人口が基準以上なら、航続日数 = 最大 × 時代の進み × min(1, 沿岸人口 / 最大になる人口) */
export function navigation(year: number, coastalPop: number, hasPort: boolean): { era: number; popFactor: number; range: number; capable: boolean } {
  const era = navEra(year);
  const popFactor = Math.min(1, coastalPop / NAV.coastalPopFull);
  const capable = hasPort && era > 0 && coastalPop >= NAV.coastalPopMin;
  return { era, popFactor, range: capable ? NAV.rangeDays * era * popFactor : 0, capable };
}

/** 帆船が通れる海のセル（海で、海氷でない） */
export function sailable(world: World, i: number): boolean {
  return world.elevation[i] < 0 && world.climate.temperature[i] > SAIL.seaIceTemp;
}

/** 隣り合うセル a → b の区間: 距離 [km] と、進む向きの単位ベクトル（東向き・北向き） */
export function stepVector(a: number, b: number): { km: number; east: number; north: number } {
  const g = getGrid();
  const W = g.W, H = g.H;
  const ya = Math.floor(a / W), xa = a % W;
  const yb = Math.floor(b / W), xb = b % W;
  let dx = xb - xa;
  if (dx > W / 2) dx -= W;
  else if (dx < -W / 2) dx += W;
  const dy = yb - ya;
  const latMid = (g.rowLat[ya] + g.rowLat[yb]) / 2;
  const eastKm = dx * Math.cos(latMid) * (2 * Math.PI * R_KM) / W;
  const northKm = -dy * (Math.PI * R_KM) / H;
  const km = Math.hypot(eastKm, northKm) || 1e-9;
  return { km, east: eastKm / km, north: northKm / km };
}

/**
 * 区間 a → b を帆走する日数と内訳。風と海流は両端のセルの平均。
 * 風の追い成分 = 卓越風（|v| ≤ 1）と進む向きの内積、海流の追い成分 [km/日] = 海流の成分と進む向きの内積 × currentMs × 86.4
 */
export function sailStep(world: World, a: number, b: number): { days: number; km: number; wind: number; currentKmPerDay: number; kmPerDay: number } {
  const c = world.climate;
  const { km, east, north } = stepVector(a, b);
  const wind = ((c.windU[a] + c.windU[b]) / 2) * east + ((c.windV[a] + c.windV[b]) / 2) * north;
  const cur = ((c.currentU[a] + c.currentU[b]) / 2) * east + ((c.currentV[a] + c.currentV[b]) / 2) * north;
  const currentKmPerDay = cur * SAIL.currentMs * 86.4;
  const kmPerDay = Math.max(SAIL.minKmPerDay, SAIL.shipKmPerDay * (1 + SAIL.windGain * wind) + currentKmPerDay);
  return { days: km / kmPerDay, km, wind, currentKmPerDay, kmPerDay };
}

/** 航路の日数の場: 出発（reverse = false）または到着（reverse = true）のセルの集合から、各海のセルまでの最短の日数と、その経路の距離 */
export interface OceanField {
  days: Float32Array;
  km: Float32Array;
}

/** 帆走の区間の表（世界ごとに一度だけ作る）: セル i の k 番目の隣（nb[i*8+k]、なければ -1）へ行く日数と距離 */
interface SailTable { nb: Int32Array; days: Float32Array; km: Float32Array; ok: Uint8Array }
const tables = new WeakMap<World, SailTable>();
function sailTable(world: World): SailTable {
  let t = tables.get(world);
  if (t) return t;
  const g = getGrid();
  const N = g.N;
  const nb = new Int32Array(N * 8).fill(-1);
  const days = new Float32Array(N * 8).fill(Infinity);
  const km = new Float32Array(N * 8).fill(Infinity);
  const ok = new Uint8Array(N);
  for (let i = 0; i < N; i++) ok[i] = sailable(world, i) ? 1 : 0;
  const tmp = new Int32Array(8);
  for (let i = 0; i < N; i++) {
    if (!ok[i]) continue;
    const k = g.neighbors8(i, tmp);
    for (let m = 0; m < k; m++) {
      const j = tmp[m];
      if (!ok[j]) continue;
      const st = sailStep(world, i, j);
      nb[i * 8 + m] = j;
      days[i * 8 + m] = st.days;
      km[i * 8 + m] = st.km;
    }
  }
  t = { nb, days, km, ok };
  tables.set(world, t);
  return t;
}

/**
 * 海のセルの集合 sources から、各海のセルへ行く最短の日数（reverse = false）か、各海のセルから sources へ戻る最短の日数（reverse = true）。
 * 場の値の意味（次の作業 13 周目に実装をこのコメントに合わせた）: maxDays 以内で着けるセルは最短の日数とその経路の距離、
 * それより遠いセルは Infinity（日数も距離も）。maxDays を超える値は場に書かない（緩和の時点で捨てる）。
 * 区間の日数は正なので、maxDays 以内の最短経路は途中のセルもすべて maxDays 以内であり、捨てたセルを経由して短くなることはない
 * （maxDays 以内のセルの日数・距離は、上限を設けない探索と同じ）。区間の日数は sailStep（表に前計算）
 */
export function oceanField(world: World, sources: readonly number[], reverse: boolean, maxDays: number): OceanField {
  const g = getGrid();
  const N = g.N;
  const T = sailTable(world);
  const days = new Float32Array(N).fill(Infinity);
  const km = new Float32Array(N).fill(Infinity);
  const heap = new MinHeap();
  for (const s of sources) {
    if (!T.ok[s]) continue;
    days[s] = 0;
    km[s] = 0;
    heap.push(0, s);
  }
  const done = new Uint8Array(N);
  while (heap.size > 0) {
    const c = heap.pop();
    if (done[c]) continue;
    done[c] = 1;
    if (days[c] > maxDays) continue;
    for (let m = 0; m < 8; m++) {
      const j = T.nb[c * 8 + m];
      if (j < 0 || done[j]) continue;
      // 往路は c → j、復路（到着から逆向きに探す）は j → c を帆走する日数
      let d: number, k: number;
      if (!reverse) { d = T.days[c * 8 + m]; k = T.km[c * 8 + m]; }
      else {
        d = Infinity; k = Infinity;
        for (let r = 0; r < 8; r++) if (T.nb[j * 8 + r] === c) { d = T.days[j * 8 + r]; k = T.km[j * 8 + r]; break; }
      }
      const nd = days[c] + d;
      if (nd <= maxDays && nd < days[j]) {
        days[j] = nd;
        km[j] = km[c] + k;
        heap.push(nd, j);
      }
    }
  }
  return { days, km };
}

/** 州に接する帆走できる海のセル（州の海岸の外側。州の海路の起点と同じ 8 近傍） */
export function coastSeaCells(world: World, p: Pick<Province, 'cells' | 'coastal'>): number[] {
  if (!p.coastal) return [];
  const g = getGrid();
  const nb = new Int32Array(8);
  const out = new Set<number>();
  for (const c of p.cells) {
    const k = g.neighbors8(c, nb);
    for (let m = 0; m < k; m++) if (sailable(world, nb[m])) out.add(nb[m]);
  }
  return [...out].sort((a, b) => a - b);
}

// ---- 往復の組（次の作業 13 周目、版 27。Codex 12 周目レビューの P1 の是正）
// 版 26 は、港の州の海岸セル全体からの往路の場と、海岸セル全体へ戻る復路の場を別々に作り、到着の州の海岸セルで別々に最小を取っていた。
// そのため往路「出発 A → 到着 B」と復路「到着 C → 帰着 D」が別の組（州が複数の海に面し、B と C、A と D が海路でつながらない場合を含む）でも
// 往復成立と記録され得た。版 27 は出発の海岸セル s ごとに往路・復路の場を作り、同じ s と同じ到着の海岸セル c の組で
// 往路 s → c と復路 c → s がともに航続日数以内のときだけ成立とする（総当たりなので、組ごとの最小でない組も見落とさない）。
// 独立に最小化した往路・復路の日数を組み合わせる関数は置かない（fieldAt は廃止）。

/** 全州の海岸セル（州に接する帆走できる海のセル）の通し番号: slot[セル] = 列の番号（海岸セルでなければ -1） */
export interface CoastIndex {
  slot: Int32Array;
  cells: number[];
}

export function coastIndex(coastSea: readonly (readonly number[])[]): CoastIndex {
  const slot = new Int32Array(getGrid().N).fill(-1);
  const cells: number[] = [];
  for (const cs of coastSea) for (const c of cs) if (slot[c] < 0) { slot[c] = cells.length; cells.push(c); }
  return { slot, cells };
}

/**
 * 港の往復の場: 港の州の海岸セル sources[k] ごとの往路（sources[k] → 海岸セル）・復路（海岸セル → sources[k]）の日数と経路の距離を、
 * 海岸セルの列（CoastIndex の slot）だけ残したもの。値の意味は oceanField と同じ（maxDays を超えるなら Infinity）
 */
export interface PortFields {
  sources: number[];
  idx: CoastIndex;
  outDays: Float32Array[];
  outKm: Float32Array[];
  backDays: Float32Array[];
  backKm: Float32Array[];
  /** 列ごとの往路の日数の最小（出発の海岸セルを問わない）。往路だけで着けない先を早く除くための絞り込みで、成立の判定には使わない */
  anyOut: Float32Array;
}

export function portFields(world: World, sources: readonly number[], idx: CoastIndex, maxDays: number): PortFields {
  const K = idx.cells.length;
  const pf: PortFields = { sources: [...sources], idx, outDays: [], outKm: [], backDays: [], backKm: [], anyOut: new Float32Array(K).fill(Infinity) };
  for (const s of pf.sources) {
    const o = oceanField(world, [s], false, maxDays), b = oceanField(world, [s], true, maxDays);
    const od = new Float32Array(K), ok = new Float32Array(K), bd = new Float32Array(K), bk = new Float32Array(K);
    for (let k = 0; k < K; k++) {
      const c = idx.cells[k];
      od[k] = o.days[c]; ok[k] = o.km[c]; bd[k] = b.days[c]; bk[k] = b.km[c];
      if (od[k] < pf.anyOut[k]) pf.anyOut[k] = od[k];
    }
    pf.outDays.push(od); pf.outKm.push(ok); pf.backDays.push(bd); pf.backKm.push(bk);
  }
  return pf;
}

/** 往復が成り立った組: 出発（＝帰着）の海岸セル fromSea と到着（＝復路の出発）の海岸セル toSea、その組の往路・復路の日数と距離 */
export interface RoundTrip {
  fromSea: number;
  toSea: number;
  out: { days: number; km: number };
  back: { days: number; km: number };
}

/**
 * 港の往復の場で、到着の州の海岸セル cells のどれかへ、同じ組で往路・復路とも range 日以内に行って帰れるか。
 * 成り立つ組のうち往路＋復路の日数が最小のもの（同点は出発の海岸セル・到着の海岸セルの番号の小さい方）を trip に返す。
 * outReach: 往路だけなら range 日以内で着ける組がある（trip が null でこれが true なら、一方通行か、往路と復路が別の組でしか成り立たない先）
 */
export function roundTripAt(pf: PortFields, cellsIn: readonly number[], range: number): { trip: RoundTrip | null; outReach: boolean } {
  // 同点の扱い（番号の小さい組）を入力の並びによらず守るため、走査は番号順にする（Codex 13周目レビュー別件）
  const cells = [...cellsIn].sort((a, b) => a - b);
  const sources = pf.sources.map((s, k) => ({ s, k })).sort((a, b) => a.s - b.s);
  let trip: RoundTrip | null = null, bestSum = Infinity, outReach = false;
  let any = false;
  for (const c of cells) { const sl = pf.idx.slot[c]; if (sl >= 0 && pf.anyOut[sl] <= range) { any = true; break; } }
  if (!any) return { trip, outReach };
  for (const { k } of sources) {
    const od = pf.outDays[k], bd = pf.backDays[k];
    for (const c of cells) {
      const sl = pf.idx.slot[c];
      if (sl < 0) continue;
      const o = od[sl];
      if (!(o <= range)) continue;
      outReach = true;
      const b = bd[sl];
      if (!(b <= range) || o + b >= bestSum) continue;
      bestSum = o + b;
      trip = { fromSea: pf.sources[k], toSea: c, out: { days: o, km: pf.outKm[k][sl] }, back: { days: b, km: pf.backKm[k][sl] } };
    }
  }
  return { trip, outReach };
}

/** 一方通行の組（漂着。次の作業 17 周目）: 往路が range 日以内の組のうち往路の日数が最小の組。復路は同じ組の値（場の上限を超えれば null = 届かない） */
export interface OneWay {
  fromSea: number;
  toSea: number;
  out: { days: number; km: number };
  back: { days: number; km: number } | null;
}

/**
 * 漂着の組: 到着の州の海岸セル cells のどれかへ、往路だけなら range 日以内で着ける組のうち、往路の日数が最小の組
 * （同点は出発の海岸セル・到着の海岸セルの番号の小さい方。roundTripAt と同じ走査の順）。往復の成否は見ない
 * （呼ぶ側が roundTripAt で往復が成り立たないことを確かめてから使う）。往路で着ける組がなければ null
 */
export function oneWayAt(pf: PortFields, cellsIn: readonly number[], range: number): OneWay | null {
  const cells = [...cellsIn].sort((a, b) => a - b);
  const sources = pf.sources.map((s, k) => ({ s, k })).sort((a, b) => a.s - b.s);
  let best: OneWay | null = null;
  for (const { k } of sources) {
    for (const c of cells) {
      const sl = pf.idx.slot[c];
      if (sl < 0) continue;
      const o = pf.outDays[k][sl];
      if (!(o <= range) || (best && o >= best.out.days)) continue;
      const b = pf.backDays[k][sl];
      best = { fromSea: pf.sources[k], toSea: c, out: { days: o, km: pf.outKm[k][sl] }, back: Number.isFinite(b) ? { days: b, km: pf.backKm[k][sl] } : null };
    }
  }
  return best;
}

// ---- 帆走経路の復元（次の作業 14 周目。表示専用: 歴史の判定・保存・書き出しには使わない）
// 記録した組（OceanRoute.fromSea / toSea）の往路 fromSea → toSea と復路 toSea → fromSea の経路を、開くたびに決定的に作り直す。
// 探索は oceanField と同じ手順（同じ区間の表・同じ MinHeap・同じ緩和の順・同じ Float32Array への丸め・同じ上限 NAV.rangeDays）を
// そのまま写し、緩和したときの直前のセル（前任）だけを足して残す。日数・距離の場は oceanField と同じ値になり（テストで照合）、
// 前任を辿った経路の区間の日数・距離を出発側から同じ丸めで足すと、場の値（＝記録した outDays/outKm、backDays/backKm）と一致する。
// oceanField 本体・portFields・roundTripAt（歴史の判定の経路）は変えない。

/** 前任つきの航路の場（表示専用）。pred[j] = j を最短に更新したときの直前のセル（出発のセル・届かないセルは -1） */
export interface OceanFieldWithPred extends OceanField {
  pred: Int32Array;
}

/** 区間 a → b を帆走する日数と距離（区間の表の値。sailStep を Float32 に丸めたもの）。隣でないか通れなければ null */
export function sailTableStep(world: World, a: number, b: number): { days: number; km: number } | null {
  const T = sailTable(world);
  for (let r = 0; r < 8; r++) if (T.nb[a * 8 + r] === b) return { days: T.days[a * 8 + r], km: T.km[a * 8 + r] };
  return null;
}

/** oceanField と同じ探索に前任を足したもの（表示専用。単一の出発 source） */
export function oceanFieldWithPred(world: World, source: number, reverse: boolean, maxDays: number): OceanFieldWithPred {
  const g = getGrid();
  const N = g.N;
  const T = sailTable(world);
  const days = new Float32Array(N).fill(Infinity);
  const km = new Float32Array(N).fill(Infinity);
  const pred = new Int32Array(N).fill(-1);
  const heap = new MinHeap();
  if (T.ok[source]) {
    days[source] = 0;
    km[source] = 0;
    heap.push(0, source);
  }
  const done = new Uint8Array(N);
  while (heap.size > 0) {
    const c = heap.pop();
    if (done[c]) continue;
    done[c] = 1;
    if (days[c] > maxDays) continue;
    for (let m = 0; m < 8; m++) {
      const j = T.nb[c * 8 + m];
      if (j < 0 || done[j]) continue;
      let d: number, k: number;
      if (!reverse) { d = T.days[c * 8 + m]; k = T.km[c * 8 + m]; }
      else {
        d = Infinity; k = Infinity;
        for (let r = 0; r < 8; r++) if (T.nb[j * 8 + r] === c) { d = T.days[j * 8 + r]; k = T.km[j * 8 + r]; break; }
      }
      const nd = days[c] + d;
      if (nd <= maxDays && nd < days[j]) {
        days[j] = nd;
        km[j] = km[c] + k;
        pred[j] = c;
        heap.push(nd, j);
      }
    }
  }
  return { days, km, pred };
}

/** 復元した帆走経路: 進む順のセル列（cells[0] が出発、末尾が到着）と、出発側から Float32 の丸めで足した日数・距離の合計 */
export interface SailPath {
  cells: number[];
  days: number;
  km: number;
}

/**
 * 記録した組の帆走経路を前任から復元する（表示専用）。往路 = from → to（from からの往路の場）、
 * 復路 = to → from（from へ戻る復路の場を to から前任を辿る）。maxDays は歴史の判定と同じ NAV.rangeDays を既定にする。
 * 着けない組（記録と食い違う入力）は null
 */
export function sailPath(world: World, from: number, to: number, leg: 'out' | 'back', maxDays: number = NAV.rangeDays): SailPath | null {
  const f = oceanFieldWithPred(world, from, leg === 'back', maxDays);
  if (!Number.isFinite(f.days[to])) return null;
  // 前任の鎖は from（場の出発）から to へ向かって伸びる。from 側から並べる
  const chain: number[] = [to];
  for (let c = to; c !== from; ) {
    c = f.pred[c];
    if (c < 0 || chain.length > getGrid().N) return null;
    chain.push(c);
  }
  chain.reverse(); // chain[0] = from … chain[末尾] = to
  // 場と同じ順・同じ丸め（Float32Array に書くのと同じ Math.fround）で足す。往路は chain[i] → chain[i+1]、復路は chain[i+1] → chain[i] を帆走する区間
  let days = 0, km = 0;
  for (let i = 0; i + 1 < chain.length; i++) {
    const st = leg === 'out' ? sailTableStep(world, chain[i], chain[i + 1]) : sailTableStep(world, chain[i + 1], chain[i]);
    if (!st) return null;
    days = Math.fround(days + st.days);
    km = Math.fround(km + st.km);
  }
  return { cells: leg === 'out' ? chain : chain.slice().reverse(), days, km };
}

/** 陸路と近海の海路（州の隣接 links）でつながる州のまとまり（連結成分）の番号。番号は州の番号の小さい順に振る */
export function linkComponents(P: readonly Pick<Province, 'links'>[]): Int32Array {
  const comp = new Int32Array(P.length).fill(-1);
  let k = 0;
  for (let s = 0; s < P.length; s++) {
    if (comp[s] >= 0) continue;
    comp[s] = k;
    const stack = [s];
    while (stack.length) {
      const i = stack.pop()!;
      for (const l of P[i].links) if (comp[l.to] < 0) { comp[l.to] = k; stack.push(l.to); }
    }
    k++;
  }
  return comp;
}
