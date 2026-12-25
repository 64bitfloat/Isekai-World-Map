// 次の作業 38 周目（docs/fix-report.md 次の作業 38 周目）: 交易の道の中継地と、最近戦った国の領内を避ける道の推定。
//  1. 版 30・乱数版 4 のまま、係数は仮置きの値
//  2. 補給の途切れの核の境界
//  3. 6 シードの分布の固定（区分・途切れ）
//  4. 特産の輸出（35 周目）と日数が一致すること、避ける道が最近戦った国の領内を通らないこと
//  5. 表示の文: 推定・仮置き・出来事として言い切らない
//  6. 歴史を変えないこと、先の年を使わないこと、画面の行
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, simulateHistory, snapshotAt, tradeAt, type History } from '../history';
import { UNMODELED_RECORD_TERMS } from '../claimAudit';
import { goodsAt } from '../goodsShare';
import { TS } from '../techSpread';
import {
  ROUTE_VARIANTS, RT, RT_HISTORY_NOTE, RT_NET_NOTE, RT_NOTE, RT_SEA_NOTE,
  canSupply, countRoutes, nationRelays, nationRoutes, recentFoes, routeRanges, routesText, saltThroughFoes, seaLaneClear, supplyGap, type RouteLeg,
} from '../tradeRoutes';
import { RoutesLine } from '../../components/NationTab';

const histories = new Map<string, History>();
// 実例・分布を固定した試験なので、次の作業 49 周目より前の魔石の計算（crystalV30。版 30 と同じ歴史）で読む。版 31 の歴史は監査（6 シード）で確かめる
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 }), { crystalV30: true }));
  return histories.get(seed)!;
};
const alive = (h: History, y: number) => Array.from(snapshotAt(h, y).capital).flatMap((c, id) => (c >= 0 ? [id] : []));

describe('版と係数', () => {
  it('版 30・乱数版 4 のまま。敵対の年数と水運は 34・35 周目と同じ値', () => {
    expect([HISTORY_ENGINE_VERSION >= 30, HISTORY_RNG_VERSION]).toEqual([true, 4]);
    expect(RT).toEqual({ hostileYears: TS.hostileYears, water: TS.water, density: 1, landDays: 10, seaDays: 20 });
  });
  it('感度の確認は、すべての係数をそれぞれ半分と 2 倍', () => {
    expect(ROUTE_VARIANTS.length).toBe(2 * Object.keys(RT).length);
    for (const v of ROUTE_VARIANTS) expect((Object.keys(RT) as (keyof typeof RT)[]).filter((k) => v.p[k] !== RT[k]).length).toBe(1);
  });
});

describe('補給の途切れの核の境界', () => {
  const leg = (mode: RouteLeg['mode'], days: number, share = 0.5, range = 0) => ({ mode, days, share, range });
  it('どの州も補給できる陸の道は途切れない。区間がなければ 0', () => {
    expect(supplyGap([leg('land', 30), leg('land', 40)], [true, true, true]).load).toBe(0);
    expect(supplyGap([], [true]).load).toBe(0);
  });
  it('陸: 補給できない州で過ごす分だけを足し、日数は州の大きさで分ける', () => {
    const g = supplyGap([leg('land', 30, 0.4), leg('land', 40, 0.25)], [true, false, true]);
    expect(g.land).toBeCloseTo(30 * 0.6 + 40 * 0.25, 12);
    expect(g.load).toBeCloseTo((30 * 0.6 + 40 * 0.25) / RT.landDays, 12);
  });
  it('海: 着いた州が補給できれば 0 に戻り、できなければ次の区間と足し合わせる', () => {
    expect(supplyGap([leg('sea', 15), leg('sea', 15)], [true, true, true]).load).toBeCloseTo(0.75, 12);
    expect(supplyGap([leg('sea', 15), leg('sea', 15)], [true, false, true]).load).toBeCloseTo(1.5, 12);
  });
  it('ちょうど上限なら途切れない（1 を超えたときだけ）。外洋は航続日数で割る', () => {
    expect(supplyGap([leg('sea', RT.seaDays)], [true, true]).load).toBe(1);
    expect(supplyGap([leg('ocean', 30, 0.5, 40)], [true, true])).toEqual({ load: 0.75, land: 0, sea: 0, ocean: 30 });
  });
  it('陸と海の途切れは、それぞれの上限に対する割合で足す', () => {
    const g = supplyGap([leg('sea', 10), leg('land', 8)], [true, false, false]);
    expect(g).toEqual({ load: 10 / 20 + 0.4 + 0.4, land: 8, sea: 10, ocean: 0 });
  });
});

/** 3000 年: [国, 交易網で届く国がない国, 組（向きあり）, 相手と戦った, 避けなくてよい, 遠回り, 道が残らない, 補給が途切れる] */
const DIST: Record<string, number[]> = {
  isekai: [36, 15, 420, 12, 349, 37, 22, 212],
  alpha: [46, 18, 756, 6, 696, 49, 5, 473],
  bravo: [56, 10, 2070, 10, 1908, 122, 30, 725],
  charlie: [45, 15, 870, 4, 814, 3, 49, 9],
  delta: [37, 14, 506, 8, 442, 2, 54, 205],
  echo: [45, 9, 1260, 12, 1090, 89, 69, 609],
};

describe.each(Object.keys(DIST))('6 シードの分布（%s）', (seed) => {
  it('区分と補給の途切れの数', () => {
    const h = hist(seed), all = alive(h, 3000).map((id) => nationRoutes(h, id, 3000)!), c = countRoutes(all.flat());
    expect([all.length, all.filter((x) => !x.length).length, c.reach, c.foe, all.flat().filter((x) => x.state === 'clear').length, c.detour, c.cut, c.thin]).toEqual(DIST[seed]);
  }, 120_000);

  it('運ぶ手間の日数は、特産の輸出と値段が使う日数と同じ。道は交易網の区間でつながり、避ける道は最近戦った国の領内を通らない', () => {
    const h = hist(seed);
    for (const y of [1000, 2000, 3000]) {
      const s = snapshotAt(h, y), { reach } = goodsAt(h, y), net = new Set(tradeAt(h, y).edges.flatMap((e) => [`${e.a}:${e.b}`, `${e.b}:${e.a}`]));
      for (const id of alive(h, y)) {
        const xs = nationRoutes(h, id, y)!, foes = new Set(recentFoes(h, id, y)), { any, open } = reach.get(id)!;
        expect(new Map(xs.map((x) => [x.other, x.direct.haul]))).toEqual(new Map([...any].sort((a, b) => a[1] - b[1] || a[0] - b[0])));
        expect(new Set(xs.filter((x) => x.open).map((x) => x.other))).toEqual(new Set(open.keys()));
        for (const x of xs) {
          if (x.open) {
            expect(x.open.haul).toBe(open.get(x.other));
            expect(x.open.haul).toBeGreaterThanOrEqual(x.direct.haul);
            expect(x.open.path.some((i) => foes.has(s.owner[i]))).toBe(false);
          }
          expect(x.state === 'foe').toBe(foes.has(x.other));
          for (const r of [x.direct, x.open]) if (r) {
            expect([s.owner[r.path[0]], s.owner[r.path[r.path.length - 1]]]).toEqual([id, x.other]);
            expect(r.path.slice(1).every((b, k) => net.has(`${r.path[k]}:${b}`))).toBe(true);
            expect(r.through.some((o) => o === id || o === x.other)).toBe(false);
            expect(r.relays.every((q) => r.path.slice(1, -1).includes(q.province) && canSupply(h, s, q.province))).toBe(true);
            expect(r.thin).toBe(r.gap.load > 1);
          }
        }
      }
    }
  }, 120_000);

  it('表示の文: 推定・仮置きを出し、補給や通行を出来事として言い切らない', () => {
    const h = hist(seed);
    for (const y of [500, 1000, 2000, 3000]) for (const id of alive(h, y)) {
      const t = routesText(h, id, y)!, text = [t.label, t.text, ...t.computed, ...t.notes].join(' ');
      expect(t.label).toContain('推定');
      expect(t.text).toContain('推定');
      for (const need of ['仮置き', RT_NOTE, RT_HISTORY_NOTE, RT_NET_NOTE, RT_SEA_NOTE]) expect(text).toContain(need);
      expect(text).not.toMatch(/NaN|Infinity|undefined|null/);
      expect(text).not.toMatch(/補給した|寄港した|回避した|避けて通った|迂回した|通行税を(払|取)|隊商が|封鎖した/);
      expect(UNMODELED_RECORD_TERMS.test(text)).toBe(false);
      expect(t.state === 'alone').toBe(nationRoutes(h, id, y)!.length === 0);
    }
  }, 120_000);
});

describe('範囲・塩・海の区間', () => {
  it('もとの数は、振った範囲の中。中継地の候補は通る道の多い順', () => {
    const h = hist('isekai');
    for (const id of alive(h, 3000)) {
      const xs = nationRoutes(h, id, 3000)!, c = countRoutes(xs), r = routeRanges(h, id, 3000);
      for (const k of Object.keys(c) as (keyof typeof c)[]) expect(c[k] >= r[k][0] && c[k] <= r[k][1]).toBe(true);
      const hubs = nationRelays(h, 3000, xs);
      expect(hubs.every((x, i) => i === 0 || hubs[i - 1].routes >= x.routes)).toBe(true);
      expect(hubs.reduce((a, x) => a + x.routes, 0)).toBe(xs.reduce((a, x) => a + (x.open?.relays.length ?? 0), 0));
    }
  });
  it('塩の輸送（計算済み）は、最近戦った国の領内を出るか通ることがある', () => {
    const h = hist('isekai'), xs = alive(h, 3000).map((id) => saltThroughFoes(h, id, 3000));
    expect(xs.every((x) => x.foe >= 0 && x.foe <= x.tons + 1e-9)).toBe(true);
    expect(xs.some((x) => x.foe > 0)).toBe(true);
  });
  it('近海の区間: 避ける国がなければ必ず渡れ、陸の区間は null。行きも帰りも同じ', () => {
    const h = hist('isekai'), s = snapshotAt(h, 3000), none = new Set<number>(), near = tradeAt(h, 3000).edges.filter((e) => e.ocean === undefined);
    for (const e of near.slice(0, 120)) expect(seaLaneClear(h, s, e.a, e.b, none)).toBe(e.sea ? true : null);
    const all = new Set(alive(h, 3000)), foe = new Set([...all].slice(0, 12)), sea = near.filter((e) => e.sea).slice(0, 60);
    for (const e of sea) expect(seaLaneClear(h, s, e.a, e.b, foe)).toBe(seaLaneClear(h, s, e.b, e.a, foe));
    expect(sea.some((e) => seaLaneClear(h, s, e.a, e.b, all) === false)).toBe(true);
  });
});

describe('不変と画面', () => {
  it('読み取りで記録を変えない。存在しない国は null', () => {
    const h = hist('isekai'), s = snapshotAt(h, 3000), own = s.owner.slice(), pop = s.population.slice(), events = h.events.length, edges = JSON.stringify(tradeAt(h, 3000).edges);
    for (const id of alive(h, 3000)) routesText(h, id, 3000);
    expect([s.owner, s.population, h.events.length, JSON.stringify(tradeAt(h, 3000).edges)]).toEqual([own, pop, events, edges]);
    expect([nationRoutes(h, -1, 3000), routesText(h, -1, 3000), routesText(h, 99999, 3000)]).toEqual([null, null, null]);
  });
  it('先の年の記録を使わない: 2000 年で切った歴史でも、2000 年の道は同じ', () => {
    const h = hist('isekai'), until = <T extends { year: number }>(xs: T[]) => xs.filter((x) => x.year <= 2000);
    const cut: History = { ...h, snapshots: until(h.snapshots), trade: until(h.trade), events: until(h.events) };
    for (const id of alive(h, 2000)) expect(nationRoutes(cut, id, 2000)).toEqual(nationRoutes(h, id, 2000));
  });
  it('画面の行に、推定の別と数が出る。付け替えた国の名前を使える', () => {
    const h = hist('isekai'), id = alive(h, 3000).find((x) => countRoutes(nationRoutes(h, x, 3000)!).detour > 0)!;
    const html = renderToStaticMarkup(createElement(RoutesLine, { h, id, year: 3000 }));
    expect(html).toContain('交易の道と中継地: ');
    expect(html).toMatch(/交易網で届く国 \d+・遠回りの可能性 \d+.*（推定）/);
    expect(html).toContain('data-testid="nation-routes"');
    const other = nationRoutes(h, id, 3000)!.find((x) => x.state === 'detour')!.other;
    expect(routesText(h, id, 3000, (x) => `国名${x}`)!.notes.join(' ')).toContain(`国名${other}への道: 避けるとすれば`);
  });
});
