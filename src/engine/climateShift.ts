// 次の作業 30 周目（docs/fix-report.md 次の作業 30 周目）: 気候の変化の推定（読み取り関数）。表示・試験・監査が同じ関数を使う。
// 歴史の計算・乱数・保存には使わない（記録と、歴史用シードから同じ順に引き直した乱数だけから作る）。
//
// 切り分け: 気温・降水は世界の生成で一度だけ決まり、3000 年のあいだ変わらない。歴史で時間とともに変わる気候の量は、毎ターンの干ばつ
// （人口の目標が下がる割合。history.ts droughtField）だけで、ターンごとに独立に引く（周期・長期の傾向は計算していない）。
// したがって「気候の変化」は、干ばつの積み重なりが平年からどれだけずれているか（乾燥の側）だけを出す。長期の寒冷化・温暖化の時系列は材料がないので出さず（大噴火の後の数年の冷え込みは eruption.ts。この値には入れない）、
// 気温・降水が動いたと仮定したときの農耕の収容力の感度だけを出す。
//
// 式:
//   (1) 干ばつ d_i(y): 年 y の乱数の列を作り直し（fork('y' + 年)。先に農耕の伝播の判定が引いた分を、農耕の始まりの記録から同じ順に引く）、歴史と同じ関数で求める
//   (2) 効き残り L_i(y) = 1 − x_i(y)。x は人口の後追いの規則（POP_FOLLOW: 目標より少なければ 18%、多ければ 50% ずつ近づく）に、
//       目標 1 − d_i(y) だけを入れたもの（x = 1 から始める）。持続の長さはこの規則だけで決まる（別の窓・周期を置かない）
//   (3) 国の値 = 表示年の領土の州の、収容力を重みとした平均。平年 = 同じ領土の、0 年から表示年までの (2) の平均
//   (4) ずれ = 国の効き残り − 平年。向き: ずれ ≥ CS_DEV_MIN なら乾燥寄り、≤ −CS_DEV_MIN なら干ばつが少ない、間は平年並み。始まりの年 = 同じ向きが続く最初の年
//   (5) 人口への影響の推定 = Σ 人口_i × L_i / (1 − L_i)（干ばつがなかった場合との差の目安。移動・戦争・初接触の人口減少は含めない）
//   (6) 感度 = 気温・降水だけを動かして農耕の気候の係数（ecology.ts farmClimateFactors）を引き直した農耕の収容力の比（川の流量・土壌・気候区分は動かさない）
import { FAMINE_RULE, HISTORY_STEP, OCEAN_BARRIER, POP_FOLLOW, aridityWeight, drawDroughtZones, droughtField, farmingSpreadChance, snapshotAt, type DroughtZone, type History } from './history';
import { farmClimateFactors } from './ecology';
import { linkOpenAt } from './provinces';
import { Rng } from './random';
import { getGrid } from './sphere';

/** 平年からのずれがこれ以上なら乾燥寄り・干ばつが少ないとする（人口の目標に対する割合）。仮置き */
export const CS_DEV_MIN = 0.02;
/** 平年を決めるのに要る年数。これより前は向きを出さない。仮置き */
export const CS_NORMAL_YEARS = 300;
/** 感度で動かす気温 [℃] と降水の割合。仮置きの仮定（歴史で起きた変化ではない） */
export const CS_COOLING = -1;
export const CS_DRYING = -0.1;

export interface DroughtTurn {
  year: number;
  zones: DroughtZone[];
  /** 州 → 干ばつの強さ */
  drought: Float32Array;
  /** 州 → 効き残り L */
  residual: Float32Array;
  /** 干ばつの前に農耕の伝播の判定が引いた回数と、引き直した判定が農耕の始まりの記録と合わなかった数（0 なら乱数の列がそろっている） */
  draws: number;
  mismatches: number;
}

/** 効き残りの 1 ターン: x（干ばつなしの目標に対する人口の比）を目標 1 − d へ、歴史の人口の後追いの規則で近づける */
export const followDrought = (x: number, d: number) => x + (1 - d - x) * (x < 1 - d ? POP_FOLLOW.rise : POP_FOLLOW.fall);

const cache = new WeakMap<History, { n: number; r: DroughtTurn[] }>();

/** 記録のある全ターンの干ばつ（0 年から 10 年ごと） */
export function droughtTurns(h: History): DroughtTurn[] {
  const hit = cache.get(h);
  if (hit && hit.n === h.snapshots.length) return hit.r;
  const P = h.map.provinces;
  const n = P.length;
  const temp = P.map((p) => h.world.climate.temperature[p.center]);
  const arid = P.map((p) => aridityWeight(h.world, p));
  // 州の農耕の始まり（ターンの初めの伝播の判定の時点を再現する）: 起源の州は歴史の初めから年が決まっているので判定を引かない。
  // 植民で始まった州は、その年の判定の後に始まる
  const kindOf = new Map((h.farmingOrigins ?? []).map((o) => [o.province, o.kind] as const));
  const seeded = new Set(h.independentCradles ?? []);
  for (const [p, k] of kindOf) if (k === 'cradle') seeded.add(p);
  const ay = h.agricultureYear;
  const rng = new Rng(h.historySeed).fork('history');
  const x = new Float64Array(n).fill(1);
  const out: DroughtTurn[] = [];
  for (const s of h.snapshots) {
    const year = s.year;
    const trng = rng.fork(`y${year}`);
    const ocean = new Map<number, Set<number>>();
    const link = (a: number, b: number) => { (ocean.get(a) ?? ocean.set(a, new Set()).get(a)!).add(b); (ocean.get(b) ?? ocean.set(b, new Set()).get(b)!).add(a); };
    for (const r of h.oceanRoutes ?? []) {
      if (r.year < year) link(r.from, r.to);
      for (const c of r.colonies) if (c.year < year) link(r.from, c.province);
    }
    /** 州 j が、州 i の判定の時点で農耕をしているか（同じターンに伝わった州は番号の若い順に効く） */
    const farmingBefore = (j: number, i: number) => ay[j] < year || (ay[j] === year && kindOf.get(j) !== 'colony' && (seeded.has(j) || j < i));
    let draws = 0, mismatches = 0;
    for (let i = 0; i < n; i++) {
      if (seeded.has(i) || P[i].capacity <= 0 || ay[i] < year) continue;
      let best = 0;
      const see = (j: number, l: Parameters<typeof farmingSpreadChance>[1]) => {
        if (farmingBefore(j, i)) best = Math.max(best, farmingSpreadChance(Math.abs(temp[i] - temp[j]), l, P[i].nomadic));
      };
      for (const l of P[i].links) if (linkOpenAt(l, year)) see(l.to, l);
      for (const j of ocean.get(i) ?? []) see(j, { barrier: OCEAN_BARRIER, kind: 'sea' });
      if (best <= 0) continue;
      draws++;
      if ((trng.next() < best) !== (ay[i] === year && kindOf.get(i) === 'spread')) mismatches++;
    }
    const zones = drawDroughtZones(trng, n);
    const drought = droughtField(P, arid, zones);
    const residual = new Float32Array(n);
    for (let i = 0; i < n; i++) { x[i] = followDrought(x[i], drought[i]); residual[i] = 1 - x[i]; }
    out.push({ year, zones, drought, residual, draws, mismatches });
  }
  cache.set(h, { n: h.snapshots.length, r: out });
  return out;
}

export type ClimateState = 'dry' | 'normal' | 'mild' | 'unset';
export const STATE_NAME: Record<ClimateState, string> = { dry: '乾燥寄り', normal: '平年並み', mild: '干ばつが少ない', unset: '平年が定まらない' };

/** ずれ → 向き（year は表示年。平年を決める年数に届かなければ unset） */
export const climateState = (deviation: number, year: number): ClimateState =>
  year < CS_NORMAL_YEARS ? 'unset' : deviation >= CS_DEV_MIN ? 'dry' : deviation <= -CS_DEV_MIN ? 'mild' : 'normal';

export interface ClimateSeries { year: number; drought: number; residual: number; normal: number; deviation: number; state: ClimateState; since: number }

/** 州の集まり（収容力を重みとする）の年 y の値。収容力の和が 0 なら null */
export function climateOf(h: History, provinces: readonly number[], year: number): ClimateSeries | null {
  const y = snapshotAt(h, year).year;
  const turns = droughtTurns(h).filter((t) => t.year <= y);
  const w = provinces.map((i) => Math.max(0, h.map.provinces[i].capacity));
  const W = w.reduce((a, b) => a + b, 0);
  if (!(W > 0) || turns.length === 0) return null;
  const mean = (f: Float32Array) => provinces.reduce((a, i, k) => a + w[k] * f[i], 0) / W;
  const L = turns.map((t) => mean(t.residual));
  const normal = L.reduce((a, b) => a + b, 0) / L.length;
  const last = L.length - 1;
  const state = climateState(L[last] - normal, y);
  let k = last;
  while (k > 0 && climateState(L[k - 1] - normal, y) === state) k--;
  return { year: y, drought: mean(turns[last].drought), residual: L[last], normal, deviation: L[last] - normal, state, since: turns[k].year };
}

/** 州の集まりの農耕の収容力が、気温 dT ℃・降水 dP（割合）の変化で何倍になるか（仮定の計算）。農耕の収容力がなければ null */
export function farmSensitivity(h: History, provinces: readonly number[], dT: number, dP: number): number | null {
  const { climate: c, ecology: eco, elevation, ice } = h.world;
  const g = getGrid();
  let now = 0, then = 0;
  for (const i of provinces) for (const k of h.map.provinces[i].cells) {
    const a = eco.agriculture[k] * g.area[k];
    if (!(a > 0)) continue;
    const at = (t: number, p: number) => {
      const f = farmClimateFactors({ t, amp: c.amplitude[k], p, elevation: Math.max(0, elevation[k]), irrigable: eco.irrigable[k] === 1, iced: ice[k] > 50 });
      return f.temp * f.water * f.health;
    };
    const base = at(c.temperature[k], c.precipitation[k]);
    if (!(base > 0)) continue;
    now += a;
    then += (a * at(c.temperature[k] + dT, c.precipitation[k] * (1 + dP))) / base;
  }
  return now > 0 ? then / now : null;
}

export interface NationClimate extends ClimateSeries {
  id: number;
  provinces: number[];
  population: number;
  /** この年の干ばつの強さが凶作の閾値を超えた州 */
  hit: number[];
  /** 歴史の記録: この年に凶作になった州（MigrationTurn.faminePlaces）と、そこから凶作を主因に出た人数。記録がなければ null */
  famine: number[] | null;
  famineOut: number | null;
  /** (5) 人口への影響の推定 [人] */
  popGap: number;
  /** (6) 気温 CS_COOLING・降水 CS_DRYING のときの農耕の収容力の比 */
  cooling: number | null;
  drying: number | null;
}

/** 国 id の年 y の気候の変化の推定。その年に国がない・収容力が 0・引き直した乱数の列が農耕の始まりの記録と合わない（干ばつを確かめられない）なら null */
export function nationClimate(h: History, id: number, year: number): NationClimate | null {
  const s = snapshotAt(h, year);
  if (!(id < s.capital.length && s.capital[id] >= 0)) return null;
  const provinces: number[] = [];
  for (let i = 0; i < s.owner.length; i++) if (s.owner[i] === id) provinces.push(i);
  const series = climateOf(h, provinces, s.year);
  if (!series) return null;
  const turns = droughtTurns(h);
  if (turns.some((t) => t.year <= s.year && t.mismatches > 0)) return null;
  const now = turns.find((t) => t.year === s.year)!;
  const mt = h.migrationTurns?.find((t) => t.year === s.year);
  const famine = mt?.faminePlaces ? provinces.filter((i) => mt.faminePlaces!.includes(i)) : null;
  const famineOut = famine && mt
    ? (h.migrations ?? []).slice(mt.first, mt.first + mt.count).reduce((a, r) => a + (r.cause === 'famine' && famine.includes(r.from) ? r.amount : 0), 0)
    : null;
  let population = 0, popGap = 0;
  for (const i of provinces) {
    population += s.population[i];
    popGap += (s.population[i] * now.residual[i]) / (1 - now.residual[i]);
  }
  return {
    ...series, id, provinces, population, popGap, famine, famineOut,
    hit: provinces.filter((i) => now.drought[i] > FAMINE_RULE.drought),
    cooling: farmSensitivity(h, provinces, CS_COOLING, 0),
    drying: farmSensitivity(h, provinces, 0, CS_DRYING),
  };
}

/** 仮置きの係数の一覧（表示・試験で同じ値を出す） */
export const CS_ASSUMPTIONS = `向きの境目は平年からのずれ ±${CS_DEV_MIN * 100} ポイント、平年を決めるのに要る年数 ${CS_NORMAL_YEARS} 年、感度の仮定は気温 ${CS_COOLING}℃・降水 ${CS_DRYING * 100}%`;
export const CS_NOTE = '平年からのずれ・向き・人口への影響は、歴史の干ばつの値から仮置きの係数で推定した表示専用の値で、歴史の計算には使っていない。歴史の干ばつは 10 年ごとに独立に引いた値で、周期や長期の傾向は計算していない。気温・降水は 3000 年のあいだ一定で、長期の寒冷化・温暖化は計算していない。大噴火の後の数年の冷え込みは、この値に入れず「大噴火の影響」に出す';

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const pt = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)} ポイント`;
const change = (v: number) => `${v >= 1 ? '+' : '−'}${Math.abs((v - 1) * 100).toFixed(1)}%`;
const people = (v: number) => (v >= 1e4 ? `${Math.round(v / 1e4)} 万人` : `${Math.round(v)} 人`);

/** 表示の文: 見出し・推定の文・計算済みの文・各段の値と注記 */
export function climateText(c: NationClimate): { label: string; text: string; computed: string[]; notes: string[] } {
  const label = c.state === 'unset' ? `${STATE_NAME.unset}（推定）` : `${STATE_NAME[c.state]}（推定、平年との差 ${pt(c.deviation)}）`;
  const text = c.state === 'unset'
    ? `${c.year} 年は記録が ${CS_NORMAL_YEARS} 年に満たず、平年との比較を出さない。干ばつの効き残り ${pct(c.residual)}（推定）`
    : `${STATE_NAME[c.state]}（推定）: 干ばつの効き残り ${pct(c.residual)}、平年 ${pct(c.normal)}、差 ${pt(c.deviation)}。この向きは ${c.since} 年から続く`;
  return {
    label, text,
    computed: [
      `歴史の計算（計算済み）: ${c.year} 年の干ばつの強さ ${pct(c.drought)}（今の領土の収容力を重みとした平均。人口の目標が下がる割合）、凶作の閾値 ${FAMINE_RULE.drought * 100}% を超えた州 ${c.hit.length} / ${c.provinces.length}`,
      c.famine === null ? '凶作の州の記録がない歴史なので、凶作と移動は照合できない' : `歴史の記録（計算済み）: 凶作になった州 ${c.famine.length}（大噴火の年は冷え込みによるものを含む）、そこから凶作を主因に出た人 ${people(c.famineOut ?? 0)}`,
    ],
    notes: [
      `干ばつの効き残り = 干ばつがなければ達していた人口に対する不足の割合。歴史の人口の後追いの規則（1 ターン ${HISTORY_STEP} 年で、目標より少なければ差の ${POP_FOLLOW.rise * 100}%、多ければ ${POP_FOLLOW.fall * 100}%）に干ばつだけを入れて求めた`,
      `平年 = 今の領土で 0 年から ${c.year} 年までの効き残りの平均`,
      `人口への影響の推定: 干ばつがなかった場合より約 ${people(c.popGap)} 少ない（国の人口 ${people(c.population)}。移動・戦争は含めない目安）`,
      c.cooling === null || c.drying === null
        ? '農耕の収容力がない領土なので、気温・降水の感度は出さない'
        : `仮定の計算（起きた変化ではない）: 気温が ${Math.abs(CS_COOLING)}℃ 低ければ農耕の収容力 ${change(c.cooling)}、降水が ${Math.abs(CS_DRYING * 100)}% 少なければ ${change(c.drying)}（川の流量・土壌は変えない）`,
      `係数（仮置き）: ${CS_ASSUMPTIONS}`,
      CS_NOTE,
    ],
  };
}
