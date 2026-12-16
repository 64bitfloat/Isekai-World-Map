/**
 * 分布の集計（ループ 1 P2-9・P2-10。再実行できる計測。歴史の計算には使わない）。
 * 偏りを減らすことは目的にしない。どの分類がどれだけ出るかを、国の数・人口・面積の 3 つの重みで数えて残すだけ。
 *
 * - addDistribution: 複数の世界・複数の年で、存続している国（国 × 年）ごとに
 *   政体・統治の形・産業・食料・魔法の使われ方・魔物との関係・気風・近隣関係・国教・言語（音節構造・魔族との接触）・特産 を数える。
 *   成立時の政体（建国・分離）も別に数える（国 × 年 は長く続く国ほど多く数えられるため）。
 * - manaControl: 同じ地形（同じ seed）でマナの噴出量だけを変え、戦争の動機・人口・国の数と大きさ・存続年数を比べる対照実験。
 *
 * 再実行: `DIST_STATS=1 npx vitest run distributionStats`（DIST_STATS_OUT=ファイル で書き出す）
 */
import type { World } from '../types/world';
import { KIND_NAME, MOTIVE_INFO, RELIGION_KIND, HISTORY_YEARS, politiesAt, snapshotAt, type History, type MotiveKind, type PolityKind } from './history';
import { nationTraits } from './nationTraits';
import { phonologyOf } from './language';
import { specialtyName } from './specialties';

/** 1 つの分類軸の分布（同じキーを 3 つの重みで数える） */
export interface Dist {
  count: Record<string, number>;
  pop: Record<string, number>;
  area: Record<string, number>;
}

export const DIST_AXES = ['政体', '統治の形', '主要産業', '食料の基盤', '魔法の使われ方', '魔物との関係', '気風', '近隣関係（国ごとの多数）', '国教', '言語の音節構造', '魔族との言語接触', '特産'] as const;
export type DistAxis = (typeof DIST_AXES)[number];

export interface DistributionStats {
  worlds: number;
  years: number[];
  /** 存続している国 × 年 の数と、その人口・面積の合計 */
  nationYears: number;
  pop: number;
  area: number;
  axes: Record<DistAxis, Dist>;
  /** 隣国との関係（国の組ごと。count だけ） */
  neighborPairs: Record<string, number>;
  /** 成立時に選ばれた政体（建国 + 分離・独立）の回数 */
  foundings: Record<string, number>;
}

const inc = (m: Record<string, number>, k: string, v = 1) => { m[k] = (m[k] ?? 0) + v; };
const emptyDist = (): Dist => ({ count: {}, pop: {}, area: {} });

export function emptyDistribution(): DistributionStats {
  return {
    worlds: 0, years: [], nationYears: 0, pop: 0, area: 0,
    axes: Object.fromEntries(DIST_AXES.map((a) => [a, emptyDist()])) as Record<DistAxis, Dist>,
    neighborPairs: {}, foundings: {},
  };
}

function addTo(d: Dist, key: string, pop: number, area: number) {
  inc(d.count, key);
  inc(d.pop, key, pop);
  inc(d.area, key, area);
}

/** 1 つの世界の歴史を集計に加える */
export function addDistribution(s: DistributionStats, h: History, years = [1000, 2000, 3000]) {
  s.worlds++;
  for (const y of years) if (!s.years.includes(y)) s.years.push(y);
  const P = h.map.provinces;
  for (const pol of h.polities) {
    const ch = pol.kindCandidates?.find((c) => c.chosen);
    if (ch) inc(s.foundings, KIND_NAME[pol.kind]);
  }
  for (const y of years) {
    const snap = snapshotAt(h, y);
    for (const p of politiesAt(h, y)) {
      const t = nationTraits(h, p.id, y);
      if (!t) continue;
      let pop = 0, area = 0;
      for (let i = 0; i < snap.owner.length; i++) if (snap.owner[i] === p.id) { pop += snap.population[i]; area += P[i].areaKm2; }
      s.nationYears++;
      s.pop += pop;
      s.area += area;
      const add = (axis: DistAxis, key: string) => addTo(s.axes[axis], key, pop, area);
      add('政体', KIND_NAME[h.polities[p.id].kind as PolityKind]);
      add('統治の形', t.regime.label);
      add('主要産業', t.industry.label);
      add('食料の基盤', t.food.label);
      add('魔法の使われ方', t.magic.label);
      add('魔物との関係', t.monsters.label);
      add('気風', t.outlook.label);
      add('近隣関係（国ごとの多数）', t.neighbors.list.length ? t.neighbors.kind : '隣国なし');
      for (const n of t.neighbors.list) if (n.id > p.id) inc(s.neighborPairs, n.tone);
      const cap = snap.capital[p.id];
      const rel = cap >= 0 ? snap.religion[cap] : -1;
      add('国教', rel >= 0 ? RELIGION_KIND[h.religions[rel].kind] : '祖霊・精霊信仰');
      const cul = cap >= 0 ? snap.culture[cap] : -1;
      if (cul >= 0) {
        const ph = phonologyOf(h, cul);
        add('言語の音節構造', ph.syllable);
        add('魔族との言語接触', ph.contact ? ph.contact.mode : 'なし');
      } else {
        add('言語の音節構造', '（民族なし）');
        add('魔族との言語接触', '（民族なし）');
      }
      for (const it of [...t.specialties.items, ...t.specialties.mana]) add('特産', specialtyName(it.id));
    }
  }
}

const pct = (v: number, d: number) => `${((100 * v) / Math.max(1e-9, d)).toFixed(1)}%`;
const list = (m: Record<string, number>, d: number, top = 12) =>
  Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, top).map(([k, v]) => `${k} ${pct(v, d)}`).join('、');

/** 集計を読める文章にする（fix-report に貼る形）。特産は 1 国が複数持つので、割合は「その特産を持つ国の割合」 */
export function formatDistribution(s: DistributionStats): string {
  const N = s.nationYears;
  const foundN = Object.values(s.foundings).reduce((a, b) => a + b, 0);
  const lines = [
    `世界 ${s.worlds}・年 ${s.years.join('/')}: 存続している国 × 年 ${N}（人口 ${Math.round(s.pop).toLocaleString()}・面積 ${Math.round(s.area).toLocaleString()} km²）`,
    `成立時の政体（建国 + 分離・独立 ${foundN}）: ${list(s.foundings, foundN)}`,
  ];
  for (const a of DIST_AXES) {
    const d = s.axes[a];
    lines.push(`${a}:`);
    lines.push(`  国の数: ${list(d.count, N)}`);
    lines.push(`  人口: ${list(d.pop, s.pop)}`);
    lines.push(`  面積: ${list(d.area, s.area)}`);
  }
  const pairN = Object.values(s.neighborPairs).reduce((a, b) => a + b, 0);
  lines.push(`隣国の組（${pairN}）の関係: ${list(s.neighborPairs, pairN)}`);
  return lines.join('\n');
}

// ------------------------------------------------------------------ マナだけを変える対照実験（P2-10）

export interface ManaRun {
  manaOutput: number;
  /** 成立した国の数（建国 + 分離・独立） */
  polities: number;
  /** 年ごとの存続している国の数・平均の州の数・最大の州の数・世界の人口 */
  byYear: { year: number; alive: number; meanProvinces: number; maxProvinces: number; population: number }[];
  /** 滅んだ国の平均存続年数（滅んでいない国は 3000 年で打ち切り） */
  meanLifespan: number;
  wars: number;
  /** 戦争の主な動機（先頭）の回数 / 動機に含まれた回数 */
  primaryMotives: Record<string, number>;
  anyMotives: Record<string, number>;
  /** 成立時の政体 */
  kinds: Record<string, number>;
}

/**
 * 同じ世界（地形・気候は同じ）でマナの噴出量だけを変えて、歴史を回す。
 * recalibrate は地形を作り直さずにマナと生態だけを計算し直す関数（world.ts の recalibrateWorld）を渡す。
 */
export function manaControl(base: World, outputs: number[], recalibrate: (w: World, p: { manaOutput: number }) => World, simulate: (w: World) => History, years = [1000, 2000, 3000]): ManaRun[] {
  return outputs.map((m) => manaRun(simulate(recalibrate(base, { manaOutput: m })), m, years));
}

export function manaRun(h: History, manaOutput: number, years = [1000, 2000, 3000]): ManaRun {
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
  const primaryMotives: Record<string, number> = {};
  const anyMotives: Record<string, number> = {};
  let wars = 0;
  for (const e of h.events) {
    if (e.kind !== 'war') continue;
    wars++;
    const ms = (e.motives ?? []) as MotiveKind[];
    if (ms.length) inc(primaryMotives, MOTIVE_INFO[ms[0]].name);
    for (const m of new Set(ms)) inc(anyMotives, MOTIVE_INFO[m].name);
  }
  return {
    manaOutput,
    polities: created.length,
    byYear,
    meanLifespan: life.length ? life.reduce((a, b) => a + b, 0) / life.length : 0,
    wars, primaryMotives, anyMotives, kinds,
  };
}

export function formatManaControl(runs: ManaRun[]): string {
  const lines: string[] = [];
  for (const r of runs) {
    lines.push(`マナの噴出量 ${r.manaOutput}: 成立した国 ${r.polities}・平均存続 ${r.meanLifespan.toFixed(0)} 年・戦争 ${r.wars}`);
    for (const y of r.byYear) lines.push(`  ${y.year} 年: 存続 ${y.alive} 国・平均 ${y.meanProvinces.toFixed(1)} 州・最大 ${y.maxProvinces} 州・人口 ${Math.round(y.population).toLocaleString()}`);
    lines.push(`  主な動機: ${list(r.primaryMotives, r.wars, 20)}`);
    lines.push(`  動機に含まれた: ${list(r.anyMotives, r.wars, 20)}`);
    lines.push(`  成立時の政体: ${list(r.kinds, r.polities)}`);
  }
  return lines.join('\n');
}
