/**
 * 分布の集計（ループ 1 P2-9・P2-10、ループ 2 P2-7・P2-8。再実行できる計測。歴史の計算には使わない）。
 * 偏りを減らすことは目的にしない。どの分類がどれだけ出るかを、国の数・人口・面積の 3 つの重みで数えて残すだけ。
 *
 * - addDistribution: 複数の世界・複数の年で、存続している国（国 × 年）ごとに
 *   政体・統治の形・産業・食料・魔法の使われ方・魔物との関係・気風・近隣関係・国教・言語（音節構造・魔族との接触）・特産 を数える。
 *   成立時の政体（建国・分離）も別に数える（国 × 年 は長く続く国ほど多く数えられるため）。
 *   キーは表示の文ではなく安定した分類（主要産業は分類 ID。係数の値は別に中央値・四分位数で出す）。
 *   全体に加えて、世界別・年別の国の数の分布も持つ（国 × 年は同じ国を複数回数え、4 世界は独立した大量標本ではないため）。
 * - manaControl / manaControlSeeds: 同じ地形（同じ seed）でマナの噴出量だけを変え、戦争の動機・人口・国の数と大きさ・存続年数を比べる対照実験。
 *   複数の seed で各噴出量を対にして回し、seed ごとの差と中央値・範囲を出す。
 *   差は乱数の分岐と生態の変化を含む「マナを変えた世界全体の結果の差」で、個々の因果経路の寄与ではない。
 *
 * 再実行: `DIST_STATS=1 npx vitest run distributionStats`（DIST_STATS_OUT=ファイル で書き出す）
 */
import type { World } from '../types/world';
import { KIND_NAME, MIL_BONUS, MOTIVE_INFO, RELIGION_KIND, HISTORY_YEARS, politiesAt, snapshotAt, type History, type MotiveKind, type PolityKind } from './history';
import { INDUSTRY_LABEL, nationTraits } from './nationTraits';
import { phonologyOf } from './language';
import { specialtyName } from './specialties';

/** 1 つの分類軸の分布（同じキーを 3 つの重みで数える） */
export interface Dist {
  count: Record<string, number>;
  pop: Record<string, number>;
  area: Record<string, number>;
}

/** 国教の軸で、首都の州に宗教がない国のカテゴリ（計算した宗教とは別に数える） */
export const NO_RELIGION = '宗教なし（首都の州に宗教がない。祖霊・精霊信仰扱い）';
/** 分類軸。国教・言語は代理であることを名前（見出し）に書く */
export const DIST_AXES = [
  '政体', '統治の形', '主要産業（分類 ID）', '食料の基盤', '魔法の使われ方', '魔物との関係', '気風', '近隣関係（国ごとの多数）',
  '国教（首都の州の宗教で代理）', '言語の音節構造（首都の民族の音韻で代理）', '魔族との言語接触（首都の民族で代理）', '特産',
] as const;
export type DistAxis = (typeof DIST_AXES)[number];
/** 見出しに添える注記（代理の意味） */
export const AXIS_NOTE: Partial<Record<DistAxis, string>> = {
  '主要産業（分類 ID）': '特化係数が基準未満なら none。係数の値は下の中央値・四分位数',
  '国教（首都の州の宗教で代理）': '国の政策としての国教化は計算していない。首都の州に宗教がなければ「宗教なし」として独立に数える（年代記の文では祖霊・精霊信仰と呼ぶが、宗教として計算したものではない）',
  '言語の音節構造（首都の民族の音韻で代理）': '国内の全言語・全話者の分布ではない。人口の重みは、首都の言語の分類に国の全人口を付けたもの',
  '魔族との言語接触（首都の民族で代理）': '首都の民族の言語だけを見る',
  '特産': '1 国が複数持つので、割合は「その特産を持つ国（× 年）の割合」で合計は 100% を超える',
};

export interface DistributionStats {
  worlds: number;
  worldNames: string[];
  years: number[];
  /** 存続している国 × 年 の数と、その人口・面積の合計（世界 × 年の合算。単一の世界の値ではない） */
  nationYears: number;
  pop: number;
  area: number;
  axes: Record<DistAxis, Dist>;
  /** 世界別・年別の国の数の分布（軸 → 世界名 / 年 → キー → 数） */
  byWorld: Record<string, Record<DistAxis, Record<string, number>>>;
  byYear: Record<string, Record<DistAxis, Record<string, number>>>;
  /** 主要産業の最大の特化係数（分類 ID ごとの値の一覧。中央値・四分位数を出す） */
  industryLq: Record<string, number[]>;
  /** 隣国との関係（国の組ごと。count だけ） */
  neighborPairs: Record<string, number>;
  /** 成立時に選ばれた政体（建国 + 分離・独立）の回数 */
  foundings: Record<string, number>;
}

const inc = (m: Record<string, number>, k: string, v = 1) => { m[k] = (m[k] ?? 0) + v; };
const emptyDist = (): Dist => ({ count: {}, pop: {}, area: {} });
const emptyCounts = () => Object.fromEntries(DIST_AXES.map((a) => [a, {}])) as Record<DistAxis, Record<string, number>>;

export function emptyDistribution(): DistributionStats {
  return {
    worlds: 0, worldNames: [], years: [], nationYears: 0, pop: 0, area: 0,
    axes: Object.fromEntries(DIST_AXES.map((a) => [a, emptyDist()])) as Record<DistAxis, Dist>,
    byWorld: {}, byYear: {}, industryLq: {},
    neighborPairs: {}, foundings: {},
  };
}

function addTo(d: Dist, key: string, pop: number, area: number) {
  inc(d.count, key);
  inc(d.pop, key, pop);
  inc(d.area, key, area);
}

/** 主要産業の分類 ID と表示名（集計のキーは ID。表示名は出力のときだけ付ける） */
export const industryKeyLabel = (k: string) => (k === 'none' ? '産業の特化なし' : INDUSTRY_LABEL[k as keyof typeof INDUSTRY_LABEL] ?? k);

/** 1 つの世界の歴史を集計に加える（name は世界別の集計の名前） */
export function addDistribution(s: DistributionStats, h: History, years = [1000, 2000, 3000], name = `世界${s.worlds + 1}`) {
  s.worlds++;
  s.worldNames.push(name);
  for (const y of years) if (!s.years.includes(y)) s.years.push(y);
  const P = h.map.provinces;
  for (const pol of h.polities) {
    const ch = pol.kindCandidates?.find((c) => c.chosen);
    if (ch) inc(s.foundings, KIND_NAME[pol.kind]);
  }
  const W = (s.byWorld[name] ??= emptyCounts());
  for (const y of years) {
    const Yc = (s.byYear[String(y)] ??= emptyCounts());
    const snap = snapshotAt(h, y);
    for (const p of politiesAt(h, y)) {
      const t = nationTraits(h, p.id, y);
      if (!t) continue;
      let pop = 0, area = 0;
      for (let i = 0; i < snap.owner.length; i++) if (snap.owner[i] === p.id) { pop += snap.population[i]; area += P[i].areaKm2; }
      s.nationYears++;
      s.pop += pop;
      s.area += area;
      const add = (axis: DistAxis, key: string) => {
        addTo(s.axes[axis], key, pop, area);
        inc(W[axis], key);
        inc(Yc[axis], key);
      };
      add('政体', KIND_NAME[h.polities[p.id].kind as PolityKind]);
      add('統治の形', t.regime.label);
      add('主要産業（分類 ID）', t.industry.category);
      (s.industryLq[t.industry.category] ??= []).push(t.industry.topLq);
      add('食料の基盤', t.food.label);
      add('魔法の使われ方', t.magic.label);
      add('魔物との関係', t.monsters.label);
      add('気風', t.outlook.label);
      add('近隣関係（国ごとの多数）', t.neighbors.list.length ? t.neighbors.kind : '隣国なし');
      for (const n of t.neighbors.list) if (n.id > p.id) inc(s.neighborPairs, n.tone);
      const cap = snap.capital[p.id];
      const rel = cap >= 0 ? snap.religion[cap] : -1;
      // 首都の州に宗教がない国は、計算した宗教（祖霊・精霊信仰）と混ぜず、独立のカテゴリにする
      add('国教（首都の州の宗教で代理）', rel >= 0 ? RELIGION_KIND[h.religions[rel].kind] : NO_RELIGION);
      const cul = cap >= 0 ? snap.culture[cap] : -1;
      if (cul >= 0) {
        const ph = phonologyOf(h, cul);
        add('言語の音節構造（首都の民族の音韻で代理）', ph.syllable);
        add('魔族との言語接触（首都の民族で代理）', ph.contact ? ph.contact.mode : 'なし');
      } else {
        add('言語の音節構造（首都の民族の音韻で代理）', '（民族なし）');
        add('魔族との言語接触（首都の民族で代理）', '（民族なし）');
      }
      for (const it of [...t.specialties.items, ...t.specialties.mana]) add('特産', specialtyName(it.id));
    }
  }
}

/** 分位数（線形補間） */
export function quantile(xs: readonly number[], q: number): number {
  if (!xs.length) return NaN;
  const a = [...xs].sort((x, y) => x - y);
  const pos = (a.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return a[lo] + (a[hi] - a[lo]) * (pos - lo);
}

const pct = (v: number, d: number) => `${((100 * v) / Math.max(1e-9, d)).toFixed(1)}%`;
/** 上位 top 件を並べる。省いたカテゴリがあれば、その数と割合の合計を添える（表示の割合の合計が 100% に満たない理由） */
export const list = (m: Record<string, number>, d: number, top = 12, label = (k: string) => k) => {
  const all = Object.entries(m).sort((a, b) => b[1] - a[1]);
  const shown = all.slice(0, top).map(([k, v]) => `${label(k)} ${pct(v, d)}`).join('、');
  const rest = all.slice(top);
  return rest.length ? `${shown}（ほか ${rest.length} 分類・計 ${pct(rest.reduce((a, [, v]) => a + v, 0), d)} を省略）` : shown;
};
const sum = (m: Record<string, number>) => Object.values(m).reduce((a, b) => a + b, 0);

/** 集計を読める文章にする（fix-report に貼る形） */
export function formatDistribution(s: DistributionStats): string {
  const N = s.nationYears;
  const foundN = sum(s.foundings);
  const lines = [
    `世界 ${s.worlds}（${s.worldNames.join('・')}）・年 ${s.years.join('/')}: 存続している国 × 年 ${N}`,
    `  人口 ${Math.round(s.pop).toLocaleString()}・面積 ${Math.round(s.area).toLocaleString()} km² は、${s.worlds} 世界 × ${s.years.length} 時点の国 × 年の合算（単一の世界・単一の年の値ではない）`,
    `成立時の政体（建国 + 分離・独立 ${foundN}。国 × 年とは母集団が違う）: ${list(s.foundings, foundN)}`,
  ];
  for (const a of DIST_AXES) {
    const d = s.axes[a];
    const label = a === '主要産業（分類 ID）' ? (k: string) => `${k}（${industryKeyLabel(k)}）` : (k: string) => k;
    lines.push(`${a}:${AXIS_NOTE[a] ? `（${AXIS_NOTE[a]}）` : ''}`);
    lines.push(`  全体・国の数: ${list(d.count, N, 12, label)}`);
    lines.push(`  全体・人口: ${list(d.pop, s.pop, 12, label)}`);
    lines.push(`  全体・面積: ${list(d.area, s.area, 12, label)}`);
    for (const w of s.worldNames) {
      const m = s.byWorld[w]?.[a] ?? {};
      lines.push(`  世界 ${w}・国の数（${a === '特産' ? '国 × 年 ' : ''}${Object.keys(m).length ? '' : 'なし'}）: ${list(m, a === '特産' ? sumNations(s.byWorld[w]) : sum(m), 6, label)}`);
    }
    for (const y of s.years) {
      const m = s.byYear[String(y)]?.[a] ?? {};
      lines.push(`  ${y} 年・国の数: ${list(m, a === '特産' ? sumNations(s.byYear[String(y)]) : sum(m), 6, label)}`);
    }
    if (a === '主要産業（分類 ID）') {
      for (const [k, xs] of Object.entries(s.industryLq).sort((x, y) => y[1].length - x[1].length)) {
        lines.push(`  最大の特化係数 ${k}（${industryKeyLabel(k)}、${xs.length} 国 × 年）: 中央値 ${quantile(xs, 0.5).toFixed(2)}・四分位 ${quantile(xs, 0.25).toFixed(2)}〜${quantile(xs, 0.75).toFixed(2)}`);
      }
    }
  }
  const pairN = sum(s.neighborPairs);
  lines.push(`隣国の組（${pairN}）の関係: ${list(s.neighborPairs, pairN)}`);
  return lines.join('\n');
}
/** 世界別・年別の国 × 年の数（政体の軸の合計） */
const sumNations = (c: Record<DistAxis, Record<string, number>> | undefined) => (c ? sum(c['政体']) : 0);

// ------------------------------------------------------------------ マナだけを変える対照実験（P2-10・ループ 2 P2-8）

/** 国の規模の区分（存続している国の州の数） */
export const SIZE_CLASSES = [
  { key: '小（1〜3 州）', min: 1, max: 3 },
  { key: '中（4〜9 州）', min: 4, max: 9 },
  { key: '大（10 州以上）', min: 10, max: Infinity },
] as const;

/**
 * 規模別の行。母集団: 最終年に存続する国を、最終年の州の数で分類する（滅んだ国は含まない。過去の規模ではない）。
 * 平均は該当する国がなければ null（「対象なし」と表示し、0 と区別する）
 */
export interface SizeRow {
  size: string;
  nations: number;
  meanPopulation: number | null;
  /** 魔石による戦力の上乗せ率（基礎戦力に対する増加率）の平均（最終年の値） */
  meanMilBonus: number | null;
  /** 交易の富の平均（最終年の値） */
  meanTradeWealth: number | null;
  /** 建国から最終年までに攻撃側か防衛側になった戦争の数の平均 */
  meanWars: number | null;
}
/** 規模別の表の母集団の注記（各指標に付ける） */
export const SIZE_POPULATION_NOTE = (last: number) =>
  `母集団: ${last} 年に存続する国を ${last} 年の州の数で分類（滅んだ国は含まない。規模は最終年のもので、過去を通じて同じだったとは限らない）。人口・魔石の上乗せ率・交易の富は ${last} 年の値、戦争の回数は建国から ${last} 年までの全期間（攻撃側か防衛側）`;

export interface ManaRun {
  seed: string;
  manaOutput: number;
  /** 成立した国の数（建国 + 分離・独立） */
  polities: number;
  /** 年ごとの存続している国の数・平均の州の数・最大の州の数・世界の人口 */
  byYear: { year: number; alive: number; meanProvinces: number; maxProvinces: number; population: number }[];
  /** 観測期間（0〜3000 年で打ち切り）内の平均存続年数。存続中の国は 3000 年で打ち切った長さを含む（完成した寿命の平均ではない） */
  meanLifespan: number;
  /** 滅んだ国だけの平均存続年数と、その数 */
  fallenLifespan: number;
  fallen: number;
  /** 3000 年に存続している国の数（寿命が打ち切られた国） */
  censored: number;
  wars: number;
  /** 戦争の主な動機（先頭）の回数 / 動機に含まれた回数 */
  primaryMotives: Record<string, number>;
  anyMotives: Record<string, number>;
  /** 成立時の政体 */
  kinds: Record<string, number>;
  /** 最後の年の、国の規模別の集計 */
  bySize: SizeRow[];
}

/**
 * 同じ世界（地形・気候は同じ）でマナの噴出量だけを変えて、歴史を回す。
 * recalibrate は地形を作り直さずにマナと生態だけを計算し直す関数（world.ts の recalibrateWorld）を渡す。
 */
export function manaControl(base: World, outputs: number[], recalibrate: (w: World, p: { manaOutput: number }) => World, simulate: (w: World) => History, years = [1000, 2000, 3000], seed = '?'): ManaRun[] {
  return outputs.map((m) => manaRun(simulate(recalibrate(base, { manaOutput: m })), m, years, seed));
}

/** 複数の seed で、各噴出量を対にして回す（seed → 噴出量の並びの結果） */
export function manaControlSeeds(seeds: readonly string[], outputs: number[], generate: (seed: string) => World, recalibrate: (w: World, p: { manaOutput: number }) => World, simulate: (w: World) => History, years = [1000, 2000, 3000]): ManaRun[][] {
  return seeds.map((seed) => manaControl(generate(seed), outputs, recalibrate, simulate, years, seed));
}

export function manaRun(h: History, manaOutput: number, years = [1000, 2000, 3000], seed = '?'): ManaRun {
  const created = h.polities.filter((p) => p.kindCandidates?.length);
  const kinds: Record<string, number> = {};
  for (const p of created) inc(kinds, KIND_NAME[p.kind]);
  const byYear = years.map((year) => {
    const alive = politiesAt(h, year);
    const snap = snapshotAt(h, year);
    let population = 0;
    for (let i = 0; i < snap.population.length; i++) population += snap.population[i];
    return {
      year,
      alive: alive.length,
      meanProvinces: alive.length ? alive.reduce((a, p) => a + p.provinces, 0) / alive.length : 0,
      maxProvinces: alive.reduce((a, p) => Math.max(a, p.provinces), 0),
      population,
    };
  });
  const life = h.polities.map((p) => (p.fell ?? HISTORY_YEARS) - p.founded);
  const fallenLife = h.polities.filter((p) => p.fell != null).map((p) => p.fell! - p.founded);
  const primaryMotives: Record<string, number> = {};
  const anyMotives: Record<string, number> = {};
  const warsOf = new Map<number, number>();
  let wars = 0;
  for (const e of h.events) {
    if (e.kind !== 'war') continue;
    wars++;
    const ms = (e.motives ?? []) as MotiveKind[];
    if (ms.length) inc(primaryMotives, MOTIVE_INFO[ms[0]].name);
    for (const m of new Set(ms)) inc(anyMotives, MOTIVE_INFO[m].name);
    const sides = e.roles ? [e.roles.attacker, e.roles.defender] : e.polities.slice(0, 2);
    for (const x of sides) warsOf.set(x, (warsOf.get(x) ?? 0) + 1);
  }
  const last = years[years.length - 1];
  const snap = snapshotAt(h, last);
  const bySize: SizeRow[] = SIZE_CLASSES.map((c) => {
    const ps = politiesAt(h, last).filter((p) => p.provinces >= c.min && p.provinces <= c.max);
    const n = ps.length;
    const mean = (f: (id: number, pop: number) => number) => (n ? ps.reduce((a, p) => a + f(p.id, p.population), 0) / n : null);
    return {
      size: c.key, nations: n,
      meanPopulation: mean((_, pop) => pop),
      meanMilBonus: mean((id) => MIL_BONUS * snap.crystalMilUse[id]),
      meanTradeWealth: mean((id) => snap.tradeWealth[id]),
      meanWars: mean((id) => warsOf.get(id) ?? 0),
    };
  });
  return {
    seed, manaOutput,
    polities: created.length,
    byYear,
    meanLifespan: life.length ? life.reduce((a, b) => a + b, 0) / life.length : 0,
    fallenLifespan: fallenLife.length ? fallenLife.reduce((a, b) => a + b, 0) / fallenLife.length : 0,
    fallen: fallenLife.length,
    censored: politiesAt(h, HISTORY_YEARS).length,
    wars, primaryMotives, anyMotives, kinds, bySize,
  };
}

/** 規模別の 1 行。該当する国がなければ平均の代わりに「対象なし」 */
export function formatSizeRow(s: SizeRow): string {
  if (!s.nations || s.meanPopulation == null) return `    規模 ${s.size}: 0 国（対象なし。平均は出さない）`;
  return `    規模 ${s.size}: ${s.nations} 国・平均人口 ${Math.round(s.meanPopulation).toLocaleString()}・魔石の戦力上乗せ率 ${(100 * s.meanMilBonus!).toFixed(1)}%・交易の富 ${s.meanTradeWealth!.toFixed(3)}・戦争（建国から最終年まで、攻撃側か防衛側）${s.meanWars!.toFixed(1)} 回`;
}

export function formatManaControl(runs: ManaRun[]): string {
  const lines: string[] = [];
  for (const r of runs) {
    lines.push(`seed ${r.seed}・マナの噴出量 ${r.manaOutput}: 成立した国 ${r.polities}・戦争 ${r.wars}`);
    lines.push(`  存続年数: 観測期間（${HISTORY_YEARS} 年で打ち切り）内の平均 ${r.meanLifespan.toFixed(0)} 年・滅んだ国だけの平均 ${r.fallenLifespan.toFixed(0)} 年（${r.fallen} 国）・${HISTORY_YEARS} 年に存続中 ${r.censored} 国`);
    for (const y of r.byYear) lines.push(`  ${y.year} 年: 存続 ${y.alive} 国・平均 ${y.meanProvinces.toFixed(1)} 州・最大 ${y.maxProvinces} 州・人口 ${Math.round(y.population).toLocaleString()}`);
    lines.push(`  主な動機: ${list(r.primaryMotives, r.wars, 20)}`);
    lines.push(`  動機に含まれた: ${list(r.anyMotives, r.wars, 20)}`);
    lines.push(`  成立時の政体: ${list(r.kinds, r.polities)}`);
    lines.push(`  規模別（${SIZE_POPULATION_NOTE(r.byYear[r.byYear.length - 1]?.year ?? HISTORY_YEARS)}）:`);
    for (const s of r.bySize) lines.push(formatSizeRow(s));
  }
  return lines.join('\n');
}

/** 対にした実験の指標（seed ごとに計算する） */
export const PAIRED_METRICS: { name: string; of: (r: ManaRun) => number }[] = [
  { name: '戦争の数', of: (r) => r.wars },
  { name: '資源の偏在を含む戦争の割合 %', of: (r) => (100 * (r.anyMotives[MOTIVE_INFO.resource.name] ?? 0)) / Math.max(1, r.wars) },
  { name: '成立した国の数', of: (r) => r.polities },
  { name: `${HISTORY_YEARS} 年に存続中の国`, of: (r) => r.censored },
  { name: '滅んだ国だけの平均存続年数', of: (r) => r.fallenLifespan },
  { name: `観測期間（${HISTORY_YEARS} 年で打ち切り）内の平均存続年数`, of: (r) => r.meanLifespan },
  { name: '最後の年の世界の人口（百万人）', of: (r) => r.byYear[r.byYear.length - 1].population / 1e6 },
];

/** seed ごとの差（基準の噴出量との差）と、中央値・範囲を出す。base は基準の噴出量（既定 1） */
export function formatManaPaired(bySeed: ManaRun[][], base = 1): string {
  const outputs = bySeed[0]?.map((r) => r.manaOutput) ?? [];
  const lines = [
    `複数 seed（${bySeed.map((rs) => rs[0]?.seed).join('・')}）でマナの噴出量だけを変えた対照実験。基準は噴出量 ${base}。`,
    '差は、同じ seed の基準との差。マナの変更は生態・歴史の分岐とその後の乱数の消費・国境・国の成立も変えるので、これは「マナを変えた世界全体の結果の差」（乱数分岐と生態変化を含む総合効果）で、個々の因果経路の寄与ではない。',
  ];
  const fmt = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1));
  for (const m of PAIRED_METRICS) {
    lines.push(`${m.name}:`);
    for (const o of outputs) {
      const vals = bySeed.map((rs) => m.of(rs.find((r) => r.manaOutput === o)!));
      const baseVals = bySeed.map((rs) => { const b = rs.find((r) => r.manaOutput === base); return b ? m.of(b) : NaN; });
      const diffs = vals.map((v, i) => v - baseVals[i]).filter(Number.isFinite);
      lines.push(`  噴出量 ${o}: seed 別 ${vals.map(fmt).join(' / ')}（中央値 ${fmt(quantile(vals, 0.5))}・範囲 ${fmt(Math.min(...vals))}〜${fmt(Math.max(...vals))}）` +
        (o !== base && diffs.length ? `。基準との差 ${diffs.map((d) => (d >= 0 ? '+' : '') + fmt(d)).join(' / ')}（中央値 ${fmt(quantile(diffs, 0.5))}・範囲 ${fmt(Math.min(...diffs))}〜${fmt(Math.max(...diffs))}）` : ''));
    }
  }
  return lines.join('\n');
}
