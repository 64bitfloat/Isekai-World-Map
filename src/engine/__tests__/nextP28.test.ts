// 次の作業 28 周目（docs/fix-report.md 次の作業 28 周目）: 説得力 10 件の 3 番目「港の水深／河川可航限界」の表示だけの最小形。
//  1. 版 30・乱数版 4 のまま（読み取りの関数 navigation.ts と表示だけ。歴史・乱数・保存は変えない）
//  2. 境界（作った小さな水文で）: 勾配ちょうど・流量ちょうど・河口で即停止・源流到達・勾配と流量の両方なら勾配・支流の親の可航限界・
//     結氷の月数・渇水の季節の境界
//  3. 6 シードの実例: 可航の範囲の各 1 歩が閾値の内側、止めた 1 歩が外側（停止理由と計算値の照合）。分布（停止理由の内訳・港の等級・可航の州）を固定。
//     沿岸でない州は港の等級なし、大陸棚に接しない沿岸の州
//  4. 表示: 推定・仮置き・歴史の計算に使っていない・港の水深の数字を出さない理由、未計算の出来事の語を入れない
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, simulateHistory, type History } from '../history';
import type { World } from '../../types/world';
import {
  DRY_LABEL, NAV_DRY_SUMMER, NAV_DRY_WINTER, NAV_FLUX_MIN, NAV_SLOPE_MAX, PORT_BAY_ENCLOSED, PORT_SHELF_DEPTH, PORT_SHELF_WIDE,
  drySeasonOf, freezeMonthsOf, portGrade, portGradeText, provinceWaterway, riverNamer, riverNavText, riverNavigation, stepSlope,
} from '../navigation';
import { EARTH_RADIUS_KM, getGrid } from '../sphere';
import { UNMODELED_RECORD_TERMS } from '../claimAudit';

const histories = new Map<string, History>();
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 })));
  return histories.get(seed)!;
};
const SEEDS = ['isekai', 'alpha', 'bravo', 'charlie', 'delta', 'echo'];

// ------------------------------------------------------------------ 作った小さな水文
// 赤道の行に東向きに並ぶセル c[0]（河口）… c[n-1]（源流）、その西隣の 1 セルだけを海（水深 3000 m）、ほかは陸。cells は水源 → 河口 → 海（hydrology と同じ並び）
const g = getGrid();
const row = Math.floor(g.H / 2);
const cellAt = (x: number) => row * g.W + x;
const km = (a: number, b: number) => g.angle(a, b) * EARTH_RADIUS_KM;
interface Mini { world: World; c: number[]; sea: number }
function mini(n: number, opts: { rise?: (k: number, d: number) => number; flux?: (k: number) => number; tribs?: { at: number; len: number; rise?: number }[] } = {}): Mini {
  const N = g.N;
  const filled = new Float64Array(N);
  const flux = new Float32Array(N);
  const elevation = new Float32Array(N).fill(10); // 海は河口の西隣の 1 セルだけ
  const temperature = new Float32Array(N).fill(15);
  const amplitude = new Float32Array(N).fill(10);
  const summerFrac = new Float32Array(N).fill(0.6);
  const x0 = 100;
  const sea = cellAt(x0 - 1);
  const c = Array.from({ length: n }, (_, k) => cellAt(x0 + k));
  elevation[sea] = -3000;
  for (let k = 0; k < n; k++) {
    elevation[c[k]] = 10;
    flux[c[k]] = opts.flux ? opts.flux(k) : 5000;
    filled[c[k]] = k === 0 ? 0 : filled[c[k - 1]] + (opts.rise ? opts.rise(k, km(c[k - 1], c[k])) : 0);
  }
  const rivers = [{ id: 0, system: 0, order: 0, cells: [...c].reverse().concat([sea]), flux: [] as number[] }];
  // 支流: 本流のセル c[at] で北側から合流する（北へ len セル）
  for (const t of opts.tribs ?? []) {
    const cells: number[] = [];
    for (let k = t.len; k >= 1; k--) {
      const cc = (row - k) * g.W + x0 + t.at;
      elevation[cc] = 10;
      flux[cc] = 5000;
      cells.push(cc);
    }
    for (let k = cells.length - 1; k >= 0; k--) {
      const down = k === cells.length - 1 ? c[t.at] : cells[k + 1];
      filled[cells[k]] = filled[down] + (t.rise ?? 0) * km(down, cells[k]);
    }
    cells.push(c[t.at]);
    rivers.push({ id: rivers.length, system: 0, order: 1, cells, flux: [] });
  }
  const hydrology = {
    filled, flux, rivers,
    systems: [{ id: 0, mouth: c[0], outlet: sea, continent: 0, length: n, mouthFlux: flux[c[0]], terminal: 'sea', basin: -1, segments: rivers.map((r) => r.id) }],
  };
  return { world: { elevation, hydrology, climate: { temperature, amplitude, summerFrac } } as unknown as World, c, sea };
}

describe('28 周目: 版と係数', () => {
  it('版 30・乱数版 4 のまま、係数は仮置きの値', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(30); // 次の作業 49 周目で 31（nextP49.test.ts で確かめる）
    expect(HISTORY_RNG_VERSION).toBe(4);
    expect([NAV_SLOPE_MAX, NAV_FLUX_MIN, NAV_DRY_SUMMER, NAV_DRY_WINTER, PORT_SHELF_DEPTH, PORT_SHELF_WIDE, PORT_BAY_ENCLOSED]).toEqual([0.5, 300, 0.35, 0.75, 200, 0.75, 0.55]);
  });
});

describe('28 周目: 可航限界の境界（作った水文）', () => {
  it('勾配ちょうど上限は遡れ、わずかに超えると河口で即停止（可航の長さ 0、停止理由は勾配超過）', () => {
    const ok = mini(4, { rise: (k, d) => (k === 1 ? NAV_SLOPE_MAX * d : 0) });
    expect(stepSlope(ok.world, ok.c[0], ok.c[1])).toBe(NAV_SLOPE_MAX);
    const r = riverNavigation(ok.world)[0];
    expect(r.stop).toBe('source');
    expect(r.navCells).toEqual(ok.c);
    expect(r.limit).toBe(ok.c[3]);
    const ng = mini(4, { rise: (k, d) => (k === 1 ? NAV_SLOPE_MAX * d * 1.001 : 0) });
    const s = riverNavigation(ng.world)[0];
    expect(s.stop).toBe('gradient');
    expect(s.navCells).toEqual([ng.c[0]]);
    expect(s.navKm).toBe(0);
    expect(s.limit).toBe(ng.c[0]);
    expect(s.stopCell).toBe(ng.c[1]);
    expect(s.stopSlope).toBeGreaterThan(NAV_SLOPE_MAX);
    const t = riverNavText(s);
    expect(t.body).toContain('河口で止まり、遡れない');
    expect(t.body).toContain('勾配超過');
  });

  it('流量ちょうど下限は遡れ、下限未満で流量不足。勾配と流量の両方に掛かれば勾配超過', () => {
    const ok = mini(4, { flux: (k) => (k === 2 ? NAV_FLUX_MIN : 5000) });
    expect(riverNavigation(ok.world)[0].stop).toBe('source');
    const ng = mini(4, { flux: (k) => (k === 2 ? NAV_FLUX_MIN - 1 : 5000) });
    const r = riverNavigation(ng.world)[0];
    expect(r.stop).toBe('flux');
    expect(r.navCells).toEqual([ng.c[0], ng.c[1]]);
    expect(r.stopFlux).toBe(NAV_FLUX_MIN - 1);
    expect(r.navKm).toBeCloseTo(km(ng.c[0], ng.c[1]), 9);
    const both = mini(4, { flux: (k) => (k === 2 ? 10 : 5000), rise: (k, d) => (k === 2 ? d : 0) });
    expect(riverNavigation(both.world)[0].stop).toBe('gradient');
  });

  it('源流到達: どの 1 歩も閾値に掛からなければ区間の上流の端まで（可航の距離 = 区間の距離）', () => {
    const m = mini(6);
    const r = riverNavigation(m.world)[0];
    expect(r.stop).toBe('source');
    expect(r.navCells.length).toBe(6);
    expect(r.navKm).toBeCloseTo(r.lengthKm, 9);
    expect(r.stopCell).toBe(-1);
    expect(riverNavText(r).meta.join(' ')).toContain('区間の上流の端');
  });

  it('支流: 合流点が親の可航の範囲に入れば遡り、入らなければ「親の区間の可航限界より上流で合流」', () => {
    const inside = mini(6, { rise: (k, d) => (k === 4 ? d : 0), tribs: [{ at: 2, len: 3 }] });
    const [main, trib] = riverNavigation(inside.world);
    expect(main.stop).toBe('gradient');
    expect(main.navCells).toEqual(inside.c.slice(0, 4));
    expect(trib.parent).toBe(0);
    expect(trib.stop).toBe('source');
    expect(trib.navCells[0]).toBe(inside.c[2]);
    const above = mini(6, { rise: (k, d) => (k === 2 ? d : 0), tribs: [{ at: 4, len: 3 }] });
    const [, t2] = riverNavigation(above.world);
    expect(t2.stop).toBe('parent');
    expect(t2.navCells).toEqual([]);
    expect(t2.limit).toBe(-1);
    expect(riverNavText(t2).body).toContain('下流から船で入れない');
  });

  it('結氷の月数（年平均気温と年較差の正弦の近似）と渇水の季節の境界', () => {
    expect(freezeMonthsOf(-5, 0)).toBe(12);
    expect(freezeMonthsOf(10, 10)).toBe(0);
    expect(freezeMonthsOf(5, 30)).toBe(5); // 5 + 15·cos(2πm/12) < 0 ⇔ cos < −1/3 ⇔ m = 4..8
    expect(freezeMonthsOf(-2, 30)).toBe(7);
    expect(drySeasonOf(NAV_DRY_SUMMER)).toBe('none');
    expect(drySeasonOf(NAV_DRY_SUMMER - 0.001)).toBe('summer');
    expect(drySeasonOf(NAV_DRY_WINTER)).toBe('none');
    expect(drySeasonOf(NAV_DRY_WINTER + 0.001)).toBe('winter');
    const m = mini(3);
    (m.world.climate.temperature as Float32Array)[m.c[2]] = -10;
    (m.world.climate.summerFrac as Float32Array).fill(0.2);
    const r = riverNavigation(m.world)[0];
    expect(r.freezeMonths).toBe(freezeMonthsOf(-10, 10));
    expect(r.freezeCell).toBe(m.c[2]);
    expect(r.dry).toBe('summer');
    expect(riverNavText(r).body).toContain(DRY_LABEL.summer);
  });
});

describe('28 周目: 港の条件の境界（作った地形）', () => {
  it('沿岸でない州は港の等級なし。大陸棚に接しない沿岸は「接しない」、河口があり本流が河口で止まれば「河口のみ」', () => {
    const m = mini(4, { rise: (k, d) => (k === 1 ? d : 0) });
    expect(portGrade(m.world, { id: 0, cells: [m.c[3]], seaMouths: [] })).toBeNull();
    const deep = portGrade(m.world, { id: 1, cells: [m.c[0]], seaMouths: [0] })!;
    expect(deep.shelf).toBe('none');
    expect(deep.shelfCells).toBe(0);
    expect(deep.mouth).toBe('mouthOnly');
    expect(deep.mouthNavKm).toBe(0);
    (m.world.elevation as Float32Array)[m.sea] = -PORT_SHELF_DEPTH; // ちょうど 200 m は大陸棚
    const shelf = portGrade(m.world, { id: 1, cells: [m.c[0]], seaMouths: [] })!;
    expect(shelf.shelfCells).toBe(1);
    expect(shelf.shelf).toBe(shelf.shelfShare >= PORT_SHELF_WIDE ? 'wide' : 'narrow');
    expect(shelf.mouth).toBe('none');
    const t = portGradeText(deep);
    expect(t.body).toContain('沖が浅い＝接しない');
    expect(t.meta.join(' ')).toContain('水深の数字は出さない');
  });
});

// ------------------------------------------------------------------ 6 シード
/** 6 シードの分布（版 30。停止理由は「本流/支流:理由」、0 は下流の端で停止。港の等級は沿岸の州の数） */
const FIXED: Record<string, { segs: number; stops: Record<string, number>; coastal: number; grades: Record<string, number>; navProv: number }> = {
  isekai: { segs: 24, stops: {'main:gradient': 5, 'trib:gradient': 14, 'trib:parent': 4, 'trib:source': 1}, coastal: 257, grades: {wide: 121, narrow: 71, none: 65, enclosed: 102, open: 155, navigable: 5, mouthOnly: 0, mouthNone: 252}, navProv: 66 },
  alpha: { segs: 33, stops: {'main:gradient': 6, 'trib:gradient': 21, 'trib:parent': 4, 'trib:source': 2}, coastal: 205, grades: {wide: 125, narrow: 58, none: 22, enclosed: 72, open: 133, navigable: 6, mouthOnly: 0, mouthNone: 199}, navProv: 95 },
  bravo: { segs: 17, stops: {'main:gradient': 7, 'trib:gradient': 8, 'trib:source': 2}, coastal: 261, grades: {wide: 104, narrow: 70, none: 87, enclosed: 94, open: 167, navigable: 7, mouthOnly: 0, mouthNone: 254}, navProv: 83 },
  charlie: { segs: 20, stops: {'main:gradient': 5, 'trib:gradient': 14, 'trib:source': 1}, coastal: 219, grades: {wide: 124, narrow: 68, none: 27, enclosed: 79, open: 140, navigable: 5, mouthOnly: 0, mouthNone: 214}, navProv: 118 },
  delta: { segs: 22, stops: {'main:gradient': 6, 'trib:gradient': 12, 'trib:gradient0': 1, 'trib:parent': 3}, coastal: 326, grades: {wide: 128, narrow: 75, none: 123, enclosed: 117, open: 209, navigable: 6, mouthOnly: 0, mouthNone: 320}, navProv: 78 },
  echo: { segs: 27, stops: {'main:gradient': 5, 'main:gradient0': 2, 'trib:gradient': 5, 'trib:gradient0': 1, 'trib:parent': 13, 'trib:source': 1}, coastal: 314, grades: {wide: 127, narrow: 69, none: 118, enclosed: 131, open: 183, navigable: 5, mouthOnly: 2, mouthNone: 307}, navProv: 39 },
};

describe.each(SEEDS)('28 周目: 6 シードの実例 %s', (seed) => {
  it('可航の範囲の各 1 歩は閾値の内側、止めた 1 歩は外側（停止理由と計算値が一致）。分布の固定', () => {
    const h = hist(seed);
    const w = h.world;
    const navs = riverNavigation(w);
    expect(navs.length).toBe(w.hydrology.rivers.length);
    const stops: Record<string, number> = {};
    for (const r of navs) {
      const k = `${r.order === 0 ? 'main' : 'trib'}:${r.stop}${r.navCells.length === 1 ? '0' : ''}`;
      stops[k] = (stops[k] ?? 0) + 1;
      for (let q = 1; q < r.navCells.length; q++) {
        expect(stepSlope(w, r.navCells[q - 1], r.navCells[q])).toBeLessThanOrEqual(NAV_SLOPE_MAX);
        expect(w.hydrology.flux[r.navCells[q]]).toBeGreaterThanOrEqual(NAV_FLUX_MIN);
      }
      if (r.stop === 'gradient') expect(stepSlope(w, r.limit, r.stopCell)).toBe(r.stopSlope);
      if (r.stop === 'gradient') expect(r.stopSlope).toBeGreaterThan(NAV_SLOPE_MAX);
      if (r.stop === 'flux') expect(r.stopFlux < NAV_FLUX_MIN && r.stopSlope <= NAV_SLOPE_MAX).toBe(true);
      if (r.stop === 'source') expect(r.limit).toBe(w.hydrology.rivers[r.segment].cells[0]);
    }
    // 本流は全川が源流まで可航・全川が河口で即停止のどちらにも張り付かない
    const mains = navs.filter((r) => r.order === 0);
    expect(mains.some((r) => r.navKm > 0)).toBe(true);
    expect(mains.every((r) => r.stop === 'source')).toBe(false);
    let coastal = 0;
    const grades: Record<string, number> = { wide: 0, narrow: 0, none: 0, enclosed: 0, open: 0, navigable: 0, mouthOnly: 0, mouthNone: 0 };
    for (const p of h.map.provinces) {
      const pg = portGrade(w, p);
      expect(pg === null).toBe(!p.coastal);
      if (!pg) continue;
      coastal++;
      grades[pg.shelf]++;
      grades[pg.bay]++;
      grades[pg.mouth === 'none' ? 'mouthNone' : pg.mouth]++;
      expect(pg.mouth === 'none').toBe(!p.riverMouth);
    }
    const navProv = h.map.provinces.filter((p) => provinceWaterway(w, p).navigable).length;
    expect({ segs: navs.length, stops, coastal, grades, navProv }).toEqual(FIXED[seed]);
    // 港の等級はどれも全沿岸に張り付かない
    for (const k of ['wide', 'narrow', 'enclosed', 'open'] as const) expect(grades[k] / coastal).toBeLessThan(0.9);
  }, 300_000);

  it('表示の文: 推定・仮置き・歴史の計算に使っていない、港は水深の数字を出さない理由、未計算の出来事の語なし', () => {
    const h = hist(seed);
    const w = h.world;
    const name = riverNamer(h);
    const texts: string[] = [];
    for (const r of riverNavigation(w)) {
      const t = riverNavText(r, name);
      const all = [t.body, ...t.meta].join(' ');
      expect(all).toContain('推定');
      expect(all).toContain('仮置き');
      expect(all).toContain('歴史の計算');
      texts.push(all);
    }
    for (const p of h.map.provinces) {
      const x = provinceWaterway(w, p, name);
      const all = [x.body, ...x.meta].join(' ');
      expect(all).toContain('使っていない');
      if (x.port) expect(all).toContain('水深の数字は出さない');
      if (x.navigable) expect(x.body).toContain('可航限界より下流');
      texts.push(all);
    }
    for (const s of texts) {
      expect(UNMODELED_RECORD_TERMS.test(s), s.slice(0, 80)).toBe(false);
      expect(/蒸気|洪水|印刷/.test(s)).toBe(false);
    }
  }, 300_000);
});

describe('28 周目: 代表する川・港の値', () => {
  it('isekai タツカリ川（水系 0）の本流は河口から約 3,203 km（17 セル）で勾配超過、結氷 0 か月・季節の偏り小', () => {
    const h = hist('isekai');
    const r = riverNavigation(h.world).find((x) => x.system === 0 && x.order === 0)!;
    expect(riverNamer(h)(0)).toBe('タツカリ川');
    expect([r.stop, r.navCells.length, Math.round(r.navKm), r.limit, r.stopCell, r.freezeMonths, r.dry]).toEqual(['gradient', 17, 3203, 15478, 15223, 0, 'none']);
    expect(r.stopSlope).toBeCloseTo(1.118, 3);
    const t = riverNavText(r, riverNamer(h));
    expect(t.body).toContain('タツカリ川（水系 #0）の本流: 河口から約 3,203 km');
    expect(t.meta.join(' ')).toContain('勾配 1.12 m/km');
  }, 300_000);

  it('echo ワクダムンアキ川（水系 1）の本流は河口で即停止（実例）。夏半年の降水の割合 0.09 で夏に水位が下がる', () => {
    const h = hist('echo');
    const r = riverNavigation(h.world).find((x) => x.system === 1 && x.order === 0)!;
    expect([r.stop, r.navCells.length, r.navKm, r.dry]).toEqual(['gradient', 1, 0, 'summer']);
    expect(r.summerFrac).toBeCloseTo(0.091, 3);
    expect(riverNavText(r, riverNamer(h)).body).toContain('河口で止まり、遡れない');
  }, 300_000);

  it('沿岸でない州（isekai 州 #7）は港の文を出さず、大陸棚に接しない沿岸の州（isekai 州 #2）は「接しない」', () => {
    const h = hist('isekai');
    const P = h.map.provinces;
    expect(P[7].coastal).toBe(false);
    const inl = provinceWaterway(h.world, P[7]);
    expect(inl.port).toBeNull();
    expect(inl.body).not.toContain('港の条件');
    const pg = portGrade(h.world, P[2])!;
    expect(pg.shelf).toBe('none');
    expect(pg.shelfCells).toBe(0);
    expect(provinceWaterway(h.world, P[2]).body).toContain('沖が浅い＝接しない');
  }, 300_000);
});
