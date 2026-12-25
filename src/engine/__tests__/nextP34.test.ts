// 次の作業 34 周目（docs/fix-report.md 次の作業 34 周目）: 技術の広がり（貨幣鋳造・水車・製紙）の起源・到達年・経路の推定。
//  1. 版 30・乱数版 4 のまま、係数は仮置きの値。対象が既存の仕組みと重ならない
//  2. 1 区間の進みの境界: 隣接・障壁・交易・水運・移動・支配・敵対・記録・受け手
//  3. 6 シードの到達の分布の固定と、起源地まで辿れること
//  4. 実例（回り道・遅れ・外洋・未到達）、表示の文、歴史を変えないこと
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, simulateHistory, snapshotAt, type History } from '../history';
import { UNMODELED_RECORD_TERMS } from '../claimAudit';
import { EXCLUDED_TERMS, medievalAudit } from '../medievalAudit';
import { SPECIALTY_DEFS } from '../specialties';
import {
  TECH_DEFS, TECH_ROUTES, TECH_STATE_NAME, TS, TS_COMPUTED, TS_COND, TS_NOTE, TS_WIDE,
  nationTech, partSum, spreadStep, spreadTech, techArrivals, techPath, techText,
  type SpreadStep, type TechId, type TechSite,
} from '../techSpread';

const histories = new Map<string, History>();
// 実例・分布を固定した試験なので、次の作業 49 周目より前の魔石の計算（crystalV30。版 30 と同じ歴史）で読む。版 31 の歴史は監査（6 シード）で確かめる
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 }), { crystalV30: true }));
  return histories.get(seed)!;
};
const alive = (h: History, year: number) => h.polities.map((p) => p.id).filter((id) => snapshotAt(h, year).capital[id] >= 0);
const IDS: TechId[] = ['coin', 'mill', 'paper'];

describe('版・係数・対象', () => {
  it('版 30・乱数版 4 のまま。係数は仮置きの値', () => {
    expect([HISTORY_ENGINE_VERSION >= 30, HISTORY_RNG_VERSION]).toEqual([true, 4]);
    expect(TS).toEqual({ near: 0.8, rule: 4, trade: 10, move: 0.2, moveFull: 0.005, water: 1.5, literate: 1.5, hostile: 0.25, hostileYears: 20, unfit: 0.5 });
    expect([TS_COND, TS_WIDE]).toEqual([{ originTraffic: 0.5, coinTraffic: 0.1, millPop: 1_000_000, paperNpp: 600 }, 0.5]);
    expect(TECH_DEFS.map((d) => [d.id, d.from, d.speed])).toEqual([['coin', 1300, 1], ['mill', 1700, 1.2], ['paper', 1900, 0.8]]);
  });
  it('到達年の仕組みが既にある技術・特産と重ならず、中世より後の語がない', () => {
    const known = [...medievalAudit().filter((r) => r.category === '技術').map((r) => r.name), ...SPECIALTY_DEFS.map((d) => d.name)].join(' ');
    for (const d of TECH_DEFS) {
      expect(known).not.toContain(d.name);
      for (const re of Object.values(EXCLUDED_TERMS)) expect(re.test(d.name + d.originText + d.useText)).toBe(false);
    }
  });
});

describe('1 区間の進みの境界', () => {
  const base: SpreadStep = { barrier: 0, sameState: false, flow: 0, water: false, moved: 0, hostile: false, literate: false, receiver: 'fit' };
  const step = (x: Partial<SpreadStep>, km = 100) => spreadStep({ ...base, ...x }, 1, km);
  const total = (x: Partial<SpreadStep>, km = 100) => partSum(step(x, km));
  it('隣だけなら障壁が高いほど遅く、越えられない障壁・閉じた海路では進まない', () => {
    expect(total({})).toBeCloseTo(0.08, 12);
    expect(total({ barrier: 0.5 })).toBeCloseTo(0.04, 12);
    expect([total({ barrier: 1 }), total({ barrier: null }), total({ barrier: null, sameState: true })]).toEqual([0, 0, 0]);
  });
  it('交易・支配があれば速く、水運はさらに速い。距離に反比例する', () => {
    expect(step({ flow: 0.3 }).trade).toBeCloseTo(0.3, 12);
    expect(step({ flow: 0.3, water: true }).trade).toBeCloseTo(0.45, 12);
    expect(step({ sameState: true }).rule).toBeCloseTo(0.4, 12);
    expect(total({ flow: 0.3 }, 200)).toBeCloseTo(total({ flow: 0.3 }) / 2, 12);
    // 外洋の航路は隣接でなくても、交易の流れがあれば進む
    expect(total({ barrier: null, flow: 0.3 })).toBeGreaterThan(0);
  });
  it('人の移動は距離によらず、境目で頭打ちになり、敵対の境でも減らない', () => {
    expect(step({ moved: 0.0025 }).move).toBeCloseTo(0.1, 12);
    expect([0.005, 0.5].map((moved) => step({ moved }).move)).toEqual([0.2, 0.2]);
    expect(step({ moved: 0.005 }, 1000).move).toBe(0.2);
    expect(step({ moved: 0.005, hostile: true }).move).toBe(0.2);
  });
  it('敵対の境は遅れるが止まらない。文字記録は速め、使えない州は遅らせ、農耕の民のいない州は通さない', () => {
    expect(total({ flow: 0.3, hostile: true })).toBeCloseTo(total({ flow: 0.3 }) * TS.hostile, 12);
    expect(total({ flow: 0.3, literate: true })).toBeCloseTo(total({ flow: 0.3 }) * TS.literate, 12);
    expect(total({ flow: 0.3, receiver: 'unfit' })).toBeCloseTo(total({ flow: 0.3 }) * TS.unfit, 12);
    expect(total({ flow: 1, water: true, sameState: true, moved: 1, literate: true, receiver: 'none' })).toBe(0);
  });
  it('起源と使う条件の境目', () => {
    const s: TechSite = { state: true, settled: true, literate: true, traffic: 0.5, population: 1_000_000, coinMetal: true, river: true, npp: 600 };
    const [coin, mill, paper] = TECH_DEFS;
    for (const d of TECH_DEFS) expect(d.origin(s) && d.use(s)).toBe(true);
    expect([coin.origin({ ...s, traffic: 0.499 }), coin.origin({ ...s, coinMetal: false }), coin.use({ ...s, traffic: 0.099 }), coin.use({ ...s, traffic: 0.1, coinMetal: false }), coin.use({ ...s, state: false })]).toEqual([false, false, false, true, false]);
    expect([mill.origin({ ...s, population: 999_999 }), mill.use({ ...s, population: 1, state: false }), mill.use({ ...s, river: false })]).toEqual([false, true, false]);
    expect([paper.origin({ ...s, npp: 599 }), paper.use({ ...s, literate: false }), paper.use({ ...s, npp: 0 })]).toEqual([false, false, true]);
  });
});

/** シード → 技術 → [起源（州@年）, 3000 年までに届いた州の数, 経路の内訳（TECH_ROUTES の順）] */
const SPREAD: Record<string, Record<TechId, [string, number, number[]]>> = {
  isekai: {
    coin: ['59@2200 89@1300 144@1300', 554, [3, 0, 117, 3, 413, 18]],
    mill: ['6@1700 130@1700 293@1700', 350, [3, 1, 56, 7, 264, 19]],
    paper: ['59@1900 89@1900 144@1900', 453, [3, 0, 88, 5, 345, 12]],
  },
  alpha: {
    coin: ['50@1300 201@1300', 503, [2, 8, 114, 3, 361, 15]],
    mill: ['109@1700 202@1700', 238, [2, 2, 50, 3, 171, 10]],
    paper: ['50@1900 201@1900', 320, [2, 0, 68, 7, 233, 10]],
  },
  bravo: {
    coin: ['418@1310 471@1300', 501, [2, 3, 97, 4, 385, 10]],
    mill: ['18@1700 21@1700', 260, [2, 0, 32, 2, 218, 6]],
    paper: ['46@1900 471@1900', 297, [2, 1, 66, 2, 215, 11]],
  },
  charlie: {
    coin: ['176@1300 392@1400', 497, [2, 0, 93, 8, 381, 13]],
    mill: ['49@1700 188@1700', 200, [2, 0, 26, 3, 153, 16]],
    paper: ['268@1900 392@1950', 281, [2, 0, 61, 3, 211, 4]],
  },
  delta: {
    coin: ['54@2150 601@1300', 474, [2, 1, 106, 6, 342, 17]],
    mill: ['70@1700 84@1700', 218, [2, 0, 35, 1, 165, 15]],
    paper: ['255@1900 381@2150', 312, [2, 0, 61, 4, 241, 4]],
  },
  echo: {
    coin: ['59@2550 81@1300', 408, [2, 0, 96, 3, 300, 7]],
    mill: ['157@1700', 175, [1, 0, 34, 2, 134, 4]],
    paper: ['59@2550 81@1900', 173, [2, 0, 46, 5, 118, 2]],
  },
};

describe.each(['isekai', 'alpha', 'bravo', 'charlie', 'delta', 'echo'])('6 シード: %s', (seed) => {
  it('到達の分布', () => {
    const all = techArrivals(hist(seed));
    const got = Object.fromEntries(IDS.map((id) => [id, [
      all[id].filter((a) => a.route === 'own').map((a) => `${a.province}@${a.year}`).join(' '),
      all[id].filter((a) => a.year < Infinity).length, TECH_ROUTES.map((r) => all[id].filter((a) => a.route === r).length)]]));
    expect(got).toEqual(SPREAD[seed]);
  }, 120_000);

  it('届いた州は、起点より後の年で、起源地まで年の順に辿れる。届かない州は年も経路も持たない', () => {
    const h = hist(seed), all = techArrivals(h);
    for (const d of TECH_DEFS) for (const a of all[d.id]) {
      if (a.year === Infinity) { expect([a.route, a.from, partSum(a.parts), a.since]).toEqual([null, -1, 0, Infinity]); expect(techPath(all[d.id], a.province)).toEqual([]); continue; }
      const path = techPath(all[d.id], a.province);
      expect(a.year).toBeGreaterThanOrEqual(d.from);
      expect(all[d.id][path[0]].route).toBe('own');
      expect(path[path.length - 1]).toBe(a.province);
      for (let k = 1; k < path.length; k++) expect(all[d.id][path[k - 1]].year).toBeLessThan(all[d.id][path[k]].year);
      if (a.route === 'own' || a.route === 'settle') expect(partSum(a.parts)).toBe(0);
      else { expect(partSum(a.parts)).toBeGreaterThanOrEqual(1); expect(a.parts[a.route as 'trade']).toBe(Math.max(...Object.values(a.parts))); }
    }
  });

  it('国の値と表示の文', () => {
    const h = hist(seed), all = techArrivals(h), states = new Set<string>();
    for (const y of [1000, 2000, 3000]) for (const id of alive(h, y)) {
      const c = nationTech(h, id, y)!, t = techText(h, c), text = [t.label, t.text, ...t.computed, ...t.notes].join(' ');
      for (const x of c.items) {
        states.add(x.state);
        expect(t.label).toContain(TECH_STATE_NAME[x.state]);
        expect(x.reached).toBe(c.provinces.filter((i) => all[x.tech][i].year <= y).length);
        expect(TECH_ROUTES.reduce((a, r) => a + x.routes[r], 0)).toBe(x.reached);
        expect(x.used).toBeLessThanOrEqual(x.reached);
        expect(x.state === 'wide').toBe(x.share >= TS_WIDE);
        if (y < TECH_DEFS.find((d) => d.id === x.tech)!.from) expect(x.state).toBe('unborn');
        if (x.first) expect(x.first.year).toBeLessThanOrEqual(y);
      }
      for (const w of [TS_NOTE, TS_COMPUTED, '仮置き']) expect(text).toContain(w);
      expect(t.label).toContain('推定');
      expect(text).not.toMatch(/NaN|Infinity|undefined|null/);
      expect(UNMODELED_RECORD_TERMS.test(text)).toBe(false);
    }
    // 国ごとの差が出る: 届いていない国と、広く使う国が両方ある
    for (const s of ['unborn', 'none', 'unused', 'some', 'wide']) expect(states).toContain(s);
  });
});

describe('実例', () => {
  it('敵対の境を避ける: 戦いを数えなければ別の州から先に届いた州がある（isekai 州 14 の貨幣鋳造）', () => {
    const h = hist('isekai'), now = techArrivals(h).coin[14], calm = spreadTech(h, TECH_DEFS, { ...TS, hostile: 1 }).coin[14];
    expect([now.from, now.year]).toEqual([175, 2370]);
    expect([calm.from, calm.year]).toEqual([306, 2340]);
  });
  it('回り道がなければ遅れて届く（isekai 州 460 の貨幣鋳造: 90 年の敵対で 70 年遅れ）', () => {
    const h = hist('isekai'), now = techArrivals(h).coin[460], calm = spreadTech(h, TECH_DEFS, { ...TS, hostile: 1 }).coin[460];
    expect([now.from, now.hostile, now.year]).toEqual([418, 90, 1810]);
    expect([calm.from, calm.year]).toEqual([418, 1740]);
  });
  it('海の向こうへは外洋の航路の交易か植民で届く（isekai）。交易を除けば広がりは大きく減る', () => {
    const h = hist('isekai'), all = techArrivals(h), g = h.landGroup!;
    const over = IDS.flatMap((id) => all[id].filter((a) => a.from >= 0 && g[a.from] !== g[a.province]));
    expect(over.length).toBeGreaterThan(0);
    for (const a of over) expect(['trade', 'settle']).toContain(a.route);
    const none = spreadTech(h, TECH_DEFS, { ...TS, trade: 0 });
    for (const id of IDS) expect(none[id].filter((a) => a.year < Infinity).length).toBeLessThan(all[id].filter((a) => a.year < Infinity).length * 0.75);
  });
  it('存在しない国は null。係数を差し替えても既定の控えと混ざらず、記録も変わらない', () => {
    const h = hist('isekai'), s = snapshotAt(h, 3000), own = s.owner.slice(), pop = s.population.slice(), n = h.events.length;
    const a = techArrivals(h).coin.map((x) => x.year);
    spreadTech(h, TECH_DEFS, { ...TS, near: 9 });
    expect(techArrivals(h).coin.map((x) => x.year)).toEqual(a);
    expect(nationTech(h, -1, 3000)).toBeNull();
    expect(nationTech(h, h.polities.find((p) => p.fell !== null && p.fell < 3000)!.id, 3000)).toBeNull();
    expect([s.owner, s.population, h.events.length]).toEqual([own, pop, n]);
  });
  it('先の年の記録を使わない: 2000 年で切った歴史でも、2000 年までの到達は同じ', () => {
    const h = hist('isekai'), until = (y: number) => <T extends { year: number }>(xs: T[] | undefined) => (xs ?? []).filter((x) => x.year <= y);
    const f = until(2000);
    const cut: History = { ...h, snapshots: f(h.snapshots), trade: f(h.trade), events: f(h.events), migrationTurns: f(h.migrationTurns), farmingOrigins: f(h.farmingOrigins) };
    const a = techArrivals(cut), b = techArrivals(h);
    for (const id of IDS) expect(a[id].map((x) => x.year)).toEqual(b[id].map((x) => (x.year <= 2000 ? x.year : Infinity)));
  });
});
