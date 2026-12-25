// 次の作業 30 周目（docs/fix-report.md 次の作業 30 周目）: 説得力 10 件の次の組、気候の変化の推定（表示だけの最小形）。
//  1. 版 30・乱数版 4 のまま（history.ts・ecology.ts は式の切り出しだけ）
//  2. 境界: 変化なし・強い干ばつ・平年が定まらない年・極端な寒冷/乾燥・人口 0・農耕なし・記録なし
//  3. 6 シード: 引き直した干ばつが農耕の始まり・凶作の記録と全州・全ターンで一致、向きの分布の固定
//  4. 表示: 推定・仮置き・計算済みとの区別、未計算の出来事の語を入れない
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { FAMINE_RULE, HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, MAGI_YIELD, POP_FOLLOW, farmFracAt, simulateHistory, snapshotAt, type History } from '../history';
import { farmClimateFactors } from '../ecology';
import {
  CS_COOLING, CS_DEV_MIN, CS_DRYING, CS_NORMAL_YEARS, CS_NOTE,
  climateOf, climateState, climateText, droughtTurns, farmSensitivity, followDrought, nationClimate, type NationClimate,
} from '../climateShift';
import { UNMODELED_RECORD_TERMS } from '../claimAudit';

const histories = new Map<string, History>();
// 実例・分布を固定した試験なので、次の作業 49 周目より前の魔石の計算（crystalV30。版 30 と同じ歴史）で読む。版 31 の歴史は監査（6 シード）で確かめる
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 }), { crystalV30: true }));
  return histories.get(seed)!;
};
const YEARS = [500, 1000, 1500, 2000, 2500, 3000];
const nations = (h: History, years = YEARS): NationClimate[] =>
  years.flatMap((y) => h.polities.map((p) => nationClimate(h, p.id, y)).filter((c): c is NationClimate => c !== null));

describe('版と係数', () => {
  it('版 30・乱数版 4 のまま。係数は仮置きの値、後追いと凶作の規則は歴史の値', () => {
    expect([HISTORY_ENGINE_VERSION >= 30, HISTORY_RNG_VERSION]).toEqual([true, 4]);
    expect([CS_DEV_MIN, CS_NORMAL_YEARS, CS_COOLING, CS_DRYING]).toEqual([0.02, 300, -1, -0.1]);
    expect(POP_FOLLOW).toEqual({ rise: 0.18, fall: 0.5 });
    expect(FAMINE_RULE).toEqual({ drought: 0.25, over: 1.08 });
  });
});

describe('境界', () => {
  it('効き残り: 干ばつなしは 1 のまま、干ばつで下がり、やむと 18% ずつ戻る。強い干ばつほど下がる', () => {
    expect(followDrought(1, 0)).toBe(1);
    expect(followDrought(1, 0.4)).toBeCloseTo(0.8, 12);
    expect(followDrought(0.8, 0)).toBeCloseTo(0.836, 12);
    let prev = Infinity;
    for (const d of [0, 0.1, 0.3, 0.6, 1]) { const x = followDrought(0.9, d); expect(x).toBeLessThan(prev); expect(x).toBeGreaterThan(0); prev = x; }
  });

  it('向き: 境目ちょうどは乾燥寄り・干ばつが少ない、その内側は平年並み。300 年より前は定めない', () => {
    expect(climateState(CS_DEV_MIN, 1000)).toBe('dry');
    expect(climateState(CS_DEV_MIN - 1e-9, 1000)).toBe('normal');
    expect(climateState(0, 1000)).toBe('normal');
    expect(climateState(-CS_DEV_MIN, 1000)).toBe('mild');
    expect(climateState(0.5, CS_NORMAL_YEARS - 1)).toBe('unset');
    expect(climateState(0.5, CS_NORMAL_YEARS)).toBe('dry');
  });

  it('農耕の気候の係数: 寒いほど気温の係数は下がり、極端な寒冷・氷床・降水 0 で 0。灌漑できる土地は降水 0 でも水の係数 0.9', () => {
    const f = (t: number, p: number, o: { irrigable?: boolean; iced?: boolean } = {}) => farmClimateFactors({ t, amp: 20, p, elevation: 100, irrigable: false, iced: false, ...o });
    const temps = [15, 8, 4, 0, -5, -30].map((t) => f(t, 800).temp);
    for (let k = 1; k < temps.length; k++) expect(temps[k]).toBeLessThanOrEqual(temps[k - 1]);
    expect(temps.at(-1)).toBe(0);
    expect(f(12, 800, { iced: true }).temp).toBe(0);
    expect(f(12, 0).water).toBe(0);
    expect(f(12, 0, { irrigable: true }).water).toBe(0.9);
    // 風土病の係数は、降水が減ると上がる（乾くほど必ず悪くなるわけではない）
    expect(f(28, 1200).health).toBeGreaterThan(f(28, 2400).health);
  });

  it('感度: 変化なしは 1、極端な寒冷は 0、農耕の収容力がない州・州なしは null', () => {
    const h = hist('isekai');
    const all = h.map.provinces.map((p) => p.id);
    expect(farmSensitivity(h, all, 0, 0)).toBe(1);
    expect(farmSensitivity(h, all, -80, 0)).toBe(0);
    expect(farmSensitivity(h, all, 0, -1)!).toBeLessThan(farmSensitivity(h, all, 0, -0.1)!);
    expect(farmSensitivity(h, [], -1, 0)).toBeNull();
    const barren = h.map.provinces.find((p) => p.cells.every((c) => !(h.world.ecology.agriculture[c] > 0)));
    if (barren) expect(farmSensitivity(h, [barren.id], -1, 0)).toBeNull();
  });

  it('州なしは null。滅びた国は null。人口 0 なら影響の推定は 0。移動の記録がなければ凶作は照合できないと書く', () => {
    const h = hist('isekai');
    expect(climateOf(h, [], 3000)).toBeNull();
    const dead = h.polities.find((p) => p.fell !== null && p.fell < 3000)!;
    expect(nationClimate(h, dead.id, 3000)).toBeNull();
    const id = [...snapshotAt(h, 3000).capital].findIndex((c) => c >= 0);
    const s = snapshotAt(h, 3000);
    const empty: History = { ...h, snapshots: [...h.snapshots.slice(0, -1), { ...s, population: new Float32Array(s.population.length) }] };
    const c0 = nationClimate(empty, id, 3000)!;
    expect([c0.population, c0.popGap]).toEqual([0, 0]);
    expect(c0.residual).toBe(nationClimate(h, id, 3000)!.residual);
    const noRec = nationClimate({ ...h, migrationTurns: undefined }, id, 3000)!;
    expect(noRec.famine).toBeNull();
    expect(climateText(noRec).computed[1]).toContain('照合できない');
  });

  it('乱数の列がそろわない写し（別の歴史用シード）は、干ばつを確かめられないので出さない', () => {
    const h = hist('isekai');
    const wrong: History = { ...h, historySeed: 'another' };
    expect(droughtTurns(wrong).some((t) => t.mismatches > 0)).toBe(true);
    const id = [...snapshotAt(h, 3000).capital].findIndex((c) => c >= 0);
    expect(nationClimate(wrong, id, 3000)).toBeNull();
  });

  it('途中までの歴史でも、同じ年の値は変わらない（平年は表示年までの平均）', () => {
    const h = hist('isekai');
    const short: History = { ...h, snapshots: h.snapshots.slice(0, 101) };
    for (const c of nations(short, [1000])) expect(c).toEqual(nationClimate(h, c.id, 1000));
  });
});

// 向きの内訳は 500〜3000 年の 500 年ごとの国の数、ずれの最大はポイント
const DIST: Record<string, { draws: number; famine: number; dry: number; normal: number; mild: number; maxDev: number }> = {
  isekai: { draws: 5378, famine: 769, dry: 57, normal: 220, mild: 58, maxDev: 10.9 },
  alpha: { draws: 4753, famine: 781, dry: 58, normal: 204, mild: 36, maxDev: 10.8 },
  bravo: { draws: 5547, famine: 587, dry: 59, normal: 264, mild: 47, maxDev: 12.6 },
  charlie: { draws: 5437, famine: 963, dry: 58, normal: 229, mild: 40, maxDev: 10.5 },
  delta: { draws: 6081, famine: 519, dry: 32, normal: 241, mild: 39, maxDev: 9.1 },
  echo: { draws: 5998, famine: 321, dry: 32, normal: 213, mild: 24, maxDev: 7.3 },
};

describe.each(Object.keys(DIST))('6 シード: %s', (seed) => {
  it('引き直した干ばつ: 農耕の伝播の判定が記録とすべて合い、凶作の州を全州・全ターンで再現する', () => {
    const h = hist(seed);
    const T = droughtTurns(h);
    expect(T.length).toBe(h.snapshots.length);
    expect(T.reduce((a, t) => a + t.mismatches, 0)).toBe(0);
    expect(T.reduce((a, t) => a + t.draws, 0)).toBe(DIST[seed].draws);
    const colony = new Set(h.farmingOrigins!.filter((o) => o.kind === 'colony').map((o) => o.province));
    let n = 0;
    for (let k = 1; k < T.length; k++) {
      const { year, drought } = T[k];
      const prev = h.snapshots[k - 1];
      const again: number[] = [];
      h.map.provinces.forEach((p, i) => {
        const a = h.agricultureYear[i];
        const target = p.capacity * farmFracAt(year) * (1 + MAGI_YIELD * prev.magi[i]) * (1 - drought[i]);
        if ((a < year || (a === year && !colony.has(i))) && drought[i] > FAMINE_RULE.drought && prev.population[i] > target * FAMINE_RULE.over) again.push(i);
      });
      expect(again).toEqual(h.migrationTurns!.find((t) => t.year === year)!.faminePlaces);
      n += again.length;
    }
    expect(n).toBe(DIST[seed].famine);
  });

  it('向きの分布の固定（どれか 1 つに張り付かない）、値の範囲、表示の文', () => {
    const list = nations(hist(seed));
    const count = (s: string) => list.filter((c) => c.state === s).length;
    const d = DIST[seed];
    expect({ dry: count('dry'), normal: count('normal'), mild: count('mild') }).toEqual({ dry: d.dry, normal: d.normal, mild: d.mild });
    expect(Math.max(...list.map((c) => c.deviation)) * 100).toBeCloseTo(d.maxDev, 0);
    for (const c of list) {
      expect(c.residual).toBeGreaterThanOrEqual(0);
      expect(c.residual).toBeLessThan(1);
      expect(c.deviation).toBeCloseTo(c.residual - c.normal, 12);
      expect(c.since).toBeLessThanOrEqual(c.year);
      for (const i of c.famine!) expect(c.hit).toContain(i);
      const t = climateText(c);
      const all = [t.label, t.text, ...t.computed, ...t.notes].join(' ');
      expect(t.label).toContain('推定');
      expect(t.computed[0]).toContain('歴史の計算（計算済み）');
      expect(all).toContain('仮置き');
      expect(all).toContain(CS_NOTE);
      expect(UNMODELED_RECORD_TERMS.test(all)).toBe(false);
    }
  });
});

describe('代表例', () => {
  it('大飢饉の出来事の国は、その年に乾燥寄りで、凶作の州が領土の 6 割を超える（6 シードの 6 件）', () => {
    let n = 0;
    for (const seed of Object.keys(DIST)) {
      const h = hist(seed);
      for (const e of h.events.filter((x) => x.kind === 'famine')) {
        const c = nationClimate(h, e.polities[0], e.year)!;
        expect(c.state).toBe('dry');
        expect(c.famine!.length / c.provinces.length).toBeGreaterThan(0.6);
        n++;
      }
    }
    expect(n).toBe(6);
  });

  it('平年が定まらない年は、向きも差も書かない', () => {
    const c = climateOf(hist('isekai'), [0], 200);
    expect(c?.state).toBe('unset');
    const id = hist('isekai').polities[0].id;
    const t = climateText({ ...nations(hist('isekai'), [1000])[0], id, year: 200, state: 'unset' });
    expect(t.label).toBe('平年が定まらない（推定）');
    expect(t.text).not.toContain('差');
  });
});
