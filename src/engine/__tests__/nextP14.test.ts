// 次の作業 14 周目: マナ流動アニメーション＋帆走経路の線描画（表示のみ。世界・歴史の計算結果は変えない）
//  1. 帆走経路の復元（voyage.ts oceanFieldWithPred / sailPath）: oceanField と同じ場を作り、前任を辿った経路の日数・距離の合計が
//     記録した往路・復路の日数・距離（OceanRoute.outDays/outKm/backDays/backKm、植民の outDays/backDays）と一致する（複数シードの実航路）
//  2. 線の描画の準備（renderer/voyageRoutes.ts）: 日付変更線で線を切らずに連続した座標にする・極越えでは切る・版 26 以前の記録は描かない
//  3. マナ流動の読み方（renderer/manaFlow.ts）: 除去率・輸送の速さ・出現の重みは computeMana の大気の段の式を既存の値から読んだもの
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, simulateHistory, type History } from '../history';
import { NAV, oceanField, oceanFieldWithPred, sailPath, sailTableStep, sailable } from '../voyage';
import { MANA } from '../mana';
import { getGrid } from '../sphere';
import { pathPolylines, voyageLines, voyagePairs } from '../../renderer/voyageRoutes';
import { airLossRate, airVelocityAt, airVelocityCell, ambientLevel, manaFlowField, spawnCell } from '../../renderer/manaFlow';
import type { World } from '../../types/world';

const g = getGrid();
const worlds = new Map<string, World>();
const world = (seed: string) => {
  if (!worlds.has(seed)) worlds.set(seed, generateWorld({ seed, terrainVersion: 3 }));
  return worlds.get(seed)!;
};
const histories = new Map<string, History>();
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(world(seed)));
  return histories.get(seed)!;
};
const SEEDS = ['isekai', 'alpha', 'delta'];

describe('版は据え置き（表示のみの変更）', () => {
  it('歴史エンジン版 27・乱数版 3', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(27); // 次の作業 17 周目で 28（nextP17.test.ts で確かめる）
    expect(HISTORY_RNG_VERSION).toBeGreaterThanOrEqual(3); // 次の作業 17 周目で 4
  });
});

describe('帆走経路の復元: 前任つきの場は oceanField と同じ値', () => {
  it('isekai: 記録した航路の出発の海岸セルからの往路・復路の場（日数・距離）が oceanField と全セルで一致', () => {
    const h = hist('isekai');
    const r = h.oceanRoutes!.find((x) => x.fromSea !== undefined)!;
    for (const rev of [false, true]) {
      const a = oceanField(h.world, [r.fromSea!], rev, NAV.rangeDays);
      const b = oceanFieldWithPred(h.world, r.fromSea!, rev, NAV.rangeDays);
      expect(Array.from(b.days)).toEqual(Array.from(a.days));
      expect(Array.from(b.km)).toEqual(Array.from(a.km));
      // 前任は届いたセル（出発を除く）にだけあり、隣のセル
      for (let i = 0; i < g.N; i++) {
        if (i === r.fromSea || !Number.isFinite(a.days[i])) { expect(b.pred[i]).toBe(-1); continue; }
        const p = b.pred[i];
        expect(rev ? sailTableStep(h.world, i, p) : sailTableStep(h.world, p, i)).not.toBeNull();
      }
    }
  });
});

describe('帆走経路の復元: 経路の日数・距離の合計が記録値と一致する（往路・復路別、複数シードの実航路）', () => {
  it.each(SEEDS)('%s: 発見の航路と植民の組のすべてで、復元した経路の合計 = 記録値', (seed) => {
    const h = hist(seed);
    const w = h.world;
    const routes = h.oceanRoutes!;
    expect(routes.length).toBeGreaterThan(0);
    let pairs = 0, maxDiff64 = 0;
    const check = (fromSea: number, toSea: number, outDays: number, backDays: number, outKm?: number, backKm?: number) => {
      const o = sailPath(w, fromSea, toSea, 'out')!, b = sailPath(w, fromSea, toSea, 'back')!;
      expect(o).not.toBeNull();
      expect(b).not.toBeNull();
      // 往路は fromSea から toSea へ、復路は toSea から fromSea へ。どの区間も隣り合う帆走できるセル
      expect(o.cells[0]).toBe(fromSea);
      expect(o.cells[o.cells.length - 1]).toBe(toSea);
      expect(b.cells[0]).toBe(toSea);
      expect(b.cells[b.cells.length - 1]).toBe(fromSea);
      for (const p of [o, b]) {
        for (const c of p.cells) expect(sailable(w, c)).toBe(true);
        let d64 = 0;
        for (let i = 0; i + 1 < p.cells.length; i++) {
          const st = sailTableStep(w, p.cells[i], p.cells[i + 1]);
          expect(st).not.toBeNull();
          d64 += st!.days;
        }
        maxDiff64 = Math.max(maxDiff64, Math.abs(d64 - p.days));
      }
      // 場と同じ丸めで足した合計は記録値と完全に一致する
      expect(o.days).toBe(outDays);
      expect(b.days).toBe(backDays);
      if (outKm !== undefined) expect(o.km).toBe(outKm);
      if (backKm !== undefined) expect(b.km).toBe(backKm);
      pairs++;
    };
    for (const r of routes) {
      check(r.fromSea!, r.toSea!, r.outDays, r.backDays, r.outKm, r.backKm);
      for (const c of r.colonies) check(c.fromSea!, c.toSea!, c.outDays!, c.backDays!);
    }
    expect(pairs).toBeGreaterThan(0);
    // 区間の日数を倍精度で足した合計との差（丸めの順の違いだけ）は 1e-3 日未満
    expect(maxDiff64).toBeLessThan(1e-3);
  });
});

describe('帆走経路の線の準備', () => {
  it('日付変更線をまたぐ経路は連続した座標の 1 本の折れ線にし、地図を横断する線を引かない', () => {
    const W = g.W, y = Math.floor(g.H / 2);
    const cells = [W - 2, W - 1, 0, 1].map((x) => y * W + x);
    const pl = pathPolylines(cells);
    expect(pl).toHaveLength(1);
    const xs = pl[0].map((p) => p[0]);
    for (let i = 1; i < xs.length; i++) expect(Math.abs(xs[i] - xs[i - 1])).toBeLessThanOrEqual(1);
    // 逆向き（東 → 西）も同じ
    const back = pathPolylines([...cells].reverse());
    expect(back).toHaveLength(1);
    for (let i = 1; i < back[0].length; i++) expect(Math.abs(back[0][i][0] - back[0][i - 1][0])).toBeLessThanOrEqual(1);
  });
  it('極越え（経度が半周跳ぶ 8 近傍）では線を切る', () => {
    const W = g.W;
    const pl = pathPolylines([W + 3, 3, W / 2 + 3, W + W / 2 + 3]);
    expect(pl).toHaveLength(2);
  });
  it.each(SEEDS)('%s: 実航路の線はどの区間も隣のセルの幅以内（地図を横断しない）', (seed) => {
    const h = hist(seed);
    const pol = h.oceanRoutes![0].polity;
    const { lines } = voyageLines(h, 3000, pol);
    expect(lines.length).toBeGreaterThan(0);
    for (const L of lines) for (const p of [L.out!, L.back!]) for (const pl of pathPolylines(p.cells))
      for (let i = 1; i < pl.length; i++) expect(Math.abs(pl[i][0] - pl[i - 1][0])).toBeLessThanOrEqual(1);
  });
  it('表示年より後の記録は出さない。版 26 以前の記録（組なし）は組を推測せず線を描かない', () => {
    const h = hist('isekai');
    const r = h.oceanRoutes![0];
    expect(voyagePairs(h, r.year - 1, r.polity).pairs.find((p) => p.route === r.id && p.stage === 'discover')).toBeUndefined();
    expect(voyagePairs(h, r.year, r.polity).pairs.find((p) => p.route === r.id && p.stage === 'discover')).toBeDefined();
    // 組のない古い記録を模した歴史（記録そのものは変えず、写しから組を外す）
    const legacy: History = { ...h, oceanRoutes: h.oceanRoutes!.map((x) => ({ ...x, fromSea: undefined, toSea: undefined, colonies: x.colonies.map((c) => ({ ...c, fromSea: undefined, toSea: undefined })) })) };
    const v = voyagePairs(legacy, 3000, r.polity);
    expect(v.pairs).toHaveLength(0);
    expect(v.legacy).toBeGreaterThan(0);
  });
  it('組は年順に並ぶ（上限で切るとき古い記録から残る。航路の並びを逆にしても同じ）', () => {
    const h = hist('alpha');
    const reversed: History = { ...h, oceanRoutes: [...h.oceanRoutes!].reverse() };
    for (const hh of [h, reversed]) for (const r of hh.oceanRoutes!) {
      const years = voyagePairs(hh, 3000, r.polity).pairs.map((p) => p.year);
      expect(years).toEqual([...years].sort((a, b) => a - b));
    }
  });
  it('経路の復元は歴史の記録を変えない（復元の前後で航路の記録が同じ）', () => {
    const h = hist('alpha');
    const before = JSON.stringify(h.oceanRoutes);
    for (const r of h.oceanRoutes!) voyageLines(h, 3000, r.polity);
    expect(JSON.stringify(h.oceanRoutes)).toBe(before);
  });
});

describe('マナ流動の読み方は既存の計算値から', () => {
  const w = world('isekai');
  const m = w.mana;
  it('除去率 λ = 散逸 + 洗い落とし + 生物の吸収（computeMana の wash・bio を沈着・吸収 ÷ 大気中マナ濃度で読む）', () => {
    let n = 0;
    for (let i = 0; i < g.N; i += 37) {
      if (!(m.ambient[i] > 0)) continue;
      const wash = (MANA.washout * w.climate.precipitation[i]) / 1000;
      const bio = w.elevation[i] >= 0 ? (MANA.bioUptake * w.ecology.npp[i]) / 1000 : 0.1 * MANA.bioUptake;
      expect(airLossRate(m, i)).toBeCloseTo(MANA.airDecay + wash + bio, 4);
      n++;
    }
    expect(n).toBeGreaterThan(100);
  });
  it('輸送の速さはセルの中心で computeMana の rx・ry（windTransport × |u| / cosLat、windTransport × |v|）と同じ大きさで、向きは風の向き', () => {
    for (let i = 0; i < g.N; i += 53) {
      const y = Math.floor(i / g.W), x = i % g.W;
      const cos = Math.max(0.02, Math.cos(g.rowLat[y]));
      const u = w.climate.windU[i], v = w.climate.windV[i];
      const [vx, vy] = airVelocityCell(w, i);
      expect(Math.abs(vx)).toBeCloseTo((MANA.windTransport * Math.abs(u)) / cos, 4);
      expect(Math.abs(vy)).toBeCloseTo(MANA.windTransport * Math.abs(v), 4);
      if (u !== 0) expect(Math.sign(vx)).toBe(Math.sign(u));
      // 北向きの風（v > 0）は行の番号が減る向き（computeMana: v ≥ 0 なら y − 1 へ運ぶ）
      if (v !== 0) expect(Math.sign(vy)).toBe(-Math.sign(v));
      // セルの中心では補間しても同じ
      const [ax, ay] = airVelocityAt(w, x + 0.5, y + 0.5);
      if (y < g.H - 1) { expect(ax).toBeCloseTo(vx, 4); expect(ay).toBeCloseTo(vy, 4); }
    }
  });
  it('粒子の出現の重みは地表放出 × 面積（computeMana が大気に入れる量）。放出 0 のセルには湧かない', () => {
    const f = manaFlowField(w);
    let total = 0;
    for (let i = 0; i < g.N; i++) total += Math.max(0, m.emission[i]) * Math.max(0.02, Math.cos(g.rowLat[Math.floor(i / g.W)]));
    expect(f.total).toBeCloseTo(total, 3);
    for (let k = 0; k < 200; k++) {
      const c = spawnCell(f, (k + 0.5) / 200);
      expect(m.emission[c]).toBeGreaterThan(0);
    }
  });
  it('濃淡の段は大気中マナ濃度の分位で単調', () => {
    const f = manaFlowField(w);
    expect(f.ambientCuts[0]).toBeLessThanOrEqual(f.ambientCuts[1]);
    expect(f.ambientCuts[1]).toBeLessThanOrEqual(f.ambientCuts[2]);
    expect(ambientLevel(f, 0)).toBe(0);
    expect(ambientLevel(f, f.ambientCuts[2])).toBe(3);
  });
  it('放出の合計が 0（manaOutput = 0 の世界など）なら粒子が湧かない', () => {
    expect(spawnCell({ cdf: new Float64Array(4), total: 0, ambientCuts: [0, 0, 0], sourceCut: 0 }, 0.5)).toBe(-1);
  });
});
