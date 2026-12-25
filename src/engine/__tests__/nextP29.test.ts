// 次の作業 29 周目（docs/fix-report.md 次の作業 29 周目）: 説得力 10 件の次の組の最初、外洋の接触による病気の流行の起こりやすさと被害の規模の推定（表示だけの最小形）。
//  1. 版 30・乱数版 4 のまま（読み取りの関数 contactOutbreak.ts と表示だけ。歴史・乱数・保存は変えない）
//  2. 境界（作った小さな記録で）: 接触なし・接触直後・長期接触後・隔絶の境界・相手の人口 0 / 小集団・交易路なし・接触済みの圏・同じ航路の段の増分
//  3. 6 シードの実例: 計算済みの初接触の人口減少の記録と隔絶年数・段・側が一致、隔絶が長い側ほど大きい単調性、分布の固定
//  4. 表示: 推定・仮置き・歴史の計算に使っていない・計算済みの値との区別、未計算の出来事の語を入れない
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, simulateHistory, type History, type OceanRoute } from '../history';
import {
  EP_DAMAGE_MAX, EP_FADE_YEARS, EP_NOTE, EP_PARAMS, EP_POOL_AGE_FULL, EP_POOL_POP_FROM, EP_POOL_POP_FULL, EP_SPREAD_BASE, EP_TRADE_FLOW,
  contactOutbreaks, eventOutbreaks, fadeAt, outbreakText, outbreaksAt, routeStages,
} from '../contactOutbreak';
import { CONTACT_SHOCK, contactIsolation } from '../voyage';
import { smoothstep } from '../sphere';
import { UNMODELED_RECORD_TERMS } from '../claimAudit';

const histories = new Map<string, History>();
// 実例・分布を固定した試験なので、次の作業 49 周目より前の魔石の計算（crystalV30。版 30 と同じ歴史）で読む。版 31 の歴史は監査（6 シード）で確かめる
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 }), { crystalV30: true }));
  return histories.get(seed)!;
};
const SEEDS = ['isekai', 'alpha', 'bravo', 'charlie', 'delta', 'echo'];

// ------------------------------------------------------------------ 作った小さな記録
// 州 0..5。まとまり 0 = 州 0,1,2、まとまり 1 = 州 3,4、まとまり 2 = 州 5。記録は 0..3000 年の 10 年ごと（人口は全年で同じ）
interface MiniOpts { pop?: number[]; agri?: number[]; routes?: Partial<OceanRoute>[]; edges?: { a: number; b: number; flow: number }[] }
function mini(o: MiniOpts = {}): History {
  const pop = Float32Array.from(o.pop ?? [50e6, 30e6, 20e6, 400_000, 100_000, 0]);
  const agri = Float32Array.from(o.agri ?? [0, 0, 100, 1500, 1500, NaN]);
  const snapshots = Array.from({ length: 301 }, (_, k) => ({ year: k * 10, population: pop }));
  const routes = (o.routes ?? []).map((r, id) => ({ id, year: 2000, polity: 0, from: 0, to: 3, fromGroup: 0, toGroup: 1, outDays: 10, backDays: 10, outKm: 1000, backKm: 1000, range: 30, tradeYear: null, colonies: [], ...r }) as OceanRoute);
  return {
    landGroup: Int32Array.from([0, 0, 0, 1, 1, 2]), agricultureYear: agri, snapshots, oceanRoutes: routes,
    trade: [{ year: 0, traffic: new Float32Array(6), edges: o.edges ?? [] }], events: [],
  } as unknown as History;
}

describe('版と係数', () => {
  it('版 30・乱数版 4 のまま。係数は仮置きの値', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(30); // 次の作業 49 周目で 31（nextP49.test.ts で確かめる）
    expect(HISTORY_RNG_VERSION).toBe(4);
    expect([EP_POOL_POP_FROM, EP_POOL_POP_FULL, EP_POOL_AGE_FULL, EP_DAMAGE_MAX, EP_SPREAD_BASE, EP_TRADE_FLOW, EP_FADE_YEARS]).toEqual([1_000_000, 100_000_000, 1000, 0.5, 0.3, 0.07, 200]);
    expect(EP_NOTE).toContain('歴史の計算には使っていない');
    expect(EP_NOTE).toContain('初接触の人口減少');
  });
});

describe('境界（作った小さな記録）', () => {
  it('接触なし: 航路がなければ推定は空、まとまりの残りは 0', () => {
    const h = mini();
    expect(contactOutbreaks(h)).toEqual([]);
    expect(outbreaksAt(h, 1, 3000)).toEqual({ list: [], maxNow: 0 });
  });

  it('発見だけの航路: 到着の側は相手の溜まり場（5000 万人超・農耕 2000 年）で起こりやすさ = 隔絶の度合い × 溜まり場 × 0.4。交易路なしは広がりの代理 = 下限 + 到着の州の割合', () => {
    const h = mini({ routes: [{}] });
    const r = contactOutbreaks(h);
    expect(r.map((e) => `${e.stage}/${e.side}`)).toEqual(['discover/to', 'discover/from']);
    const to = r[0];
    expect(to.group).toBe(1);
    expect(to.isolationYears).toBe(500);
    expect(to.isolation).toBe(contactIsolation(500));
    expect(to.isolation).toBe(0); // ちょうど 500 年は隔絶の度合い 0
    expect(to.likelihood).toBe(0);
    const from = r[1];
    // 出発の側（まとまり 0）は相手（まとまり 1、50 万人）の人口が下限 100 万人未満なので溜まり場 0
    expect(from.partnerPop).toBe(500_000);
    expect(from.poolPop).toBe(0);
    expect(from.likelihood).toBe(0);
    // 交易路なし: 届くのは到着の州だけ
    expect(to.reachProvinces).toBe(1);
    expect(to.reachShare).toBeCloseTo(400_000 / 500_000, 6);
    expect(to.spread).toBeCloseTo(EP_SPREAD_BASE + (1 - EP_SPREAD_BASE) * 0.8, 6);
  });

  it('隔絶が長いほど大きい（単調）: 農耕の始まりを動かすと隔絶の度合い・起こりやすさ・被害が増える', () => {
    const vals = [1800, 1500, 1000, 500, 0].map((a) => contactOutbreaks(mini({ agri: [0, 0, 100, a, a, NaN], routes: [{}] }))[0]);
    expect(vals.map((v) => v.isolationYears)).toEqual([200, 500, 1000, 1500, 2000]);
    for (let k = 1; k < vals.length; k++) {
      expect(vals[k].isolation).toBeGreaterThanOrEqual(vals[k - 1].isolation);
      expect(vals[k].damage).toBeGreaterThanOrEqual(vals[k - 1].damage);
    }
    expect(vals[0].damage).toBe(0);
    expect(vals[4].isolation).toBe(1);
    expect(vals[4].likelihood).toBeCloseTo(1 * 1 * CONTACT_SHOCK.strength.discover, 9);
  });

  it('相手の人口 0・小集団・農耕なし: 溜まり場 0 なら起こりやすさ 0。人口の項は 100 万人 → 1 億人で 0 → 1', () => {
    const base = { agri: [0, 0, 100, 0, 0, NaN] as number[], routes: [{}] as Partial<OceanRoute>[] };
    const p = (pop0: number) => contactOutbreaks(mini({ ...base, pop: [pop0, 0, 0, 400_000, 100_000, 0] }))[0];
    expect(p(0).pool).toBe(0);
    expect(p(0).likelihood).toBe(0);
    expect(p(1_000_000).poolPop).toBe(0);
    expect(p(100_000_000).poolPop).toBe(1);
    expect(p(10_000_000).poolPop).toBeCloseTo(smoothstep(1e6, 1e8, 1e7), 9);
    // 相手に農耕がない（狩猟採集）: 農耕の古さの項 0
    const noAgri = contactOutbreaks(mini({ agri: [NaN, NaN, NaN, 0, 0, NaN], routes: [{}] }))[0];
    expect(noAgri.partnerAgriStart).toBeNull();
    expect(noAgri.poolAge).toBe(0);
    expect(noAgri.likelihood).toBe(0);
    // 受け取る側の人口 0（まとまり 2）: 届く人口の割合は 0、広がりの代理は下限
    const toEmpty = contactOutbreaks(mini({ routes: [{ to: 5, toGroup: 2 }] }))[0];
    expect(toEmpty.groupPop).toBe(0);
    expect(toEmpty.reachShare).toBe(0);
    expect(toEmpty.spread).toBe(EP_SPREAD_BASE);
  });

  it('交易網: 交易量 ≥ 下限の区間だけを、受け取る側のまとまりの中でたどる（ちょうど 0.07 は通る、まとまりをまたぐ区間は使わない）', () => {
    const edges = [{ a: 3, b: 4, flow: EP_TRADE_FLOW }, { a: 4, b: 0, flow: 1 }];
    const e = contactOutbreaks(mini({ agri: [0, 0, 100, 0, 0, NaN], routes: [{}], edges }))[0];
    expect(e.reachProvinces).toBe(2);
    expect(e.reachShare).toBe(1);
    expect(e.spread).toBe(1);
    const below = contactOutbreaks(mini({ agri: [0, 0, 100, 0, 0, NaN], routes: [{}], edges: [{ a: 3, b: 4, flow: EP_TRADE_FLOW * 0.999 }] }))[0];
    expect(below.reachProvinces).toBe(1);
  });

  it('同じ航路の段: 発見 0.4 → 交易 0.7（増分 0.3）→ 植民 1.0（増分 0.3）。年の順に並べ、受けた強さを差し引く', () => {
    const h = mini({ agri: [0, 0, 100, 0, 0, NaN], routes: [{ tradeYear: 2050, colonies: [{ year: 2100, province: 4, polity: 0 }] }] });
    expect(routeStages(h.oceanRoutes![0]).map((s) => `${s.stage}:${s.year}:${s.toProvince}`)).toEqual(['discover:2000:3', 'trade:2050:3', 'colony:2100:4']);
    const to = contactOutbreaks(h).filter((e) => e.side === 'to');
    expect(to.map((e) => [e.strength, e.received, Number(e.increment.toFixed(6))])).toEqual([[0.4, 0, 0.4], [0.7, 0.4, 0.3], [1, 0.7, 0.3]]);
    expect(to[2].province).toBe(4);
    // 植民が交易より先なら、後の交易の増分は 0
    const h2 = mini({ agri: [0, 0, 100, 0, 0, NaN], routes: [{ tradeYear: 2300, colonies: [{ year: 2100, province: 4, polity: 0 }] }] });
    const to2 = contactOutbreaks(h2).filter((e) => e.side === 'to');
    expect(to2.map((e) => e.stage)).toEqual(['discover', 'colony', 'trade']);
    expect(to2[2].increment).toBe(0);
    expect(to2[2].damage).toBe(0);
  });

  it('接触済みの圏: 先の航路で 0–1・1–2 がつながれば、後の 0–2 の航路は両側とも 0（つないだ航路を残す）', () => {
    const h = mini({ agri: [0, 0, 100, 0, 0, 0], pop: [50e6, 30e6, 20e6, 40e6, 10e6, 30e6], routes: [{}, { year: 2100, from: 3, to: 5, fromGroup: 1, toGroup: 2 }, { year: 2200, from: 0, to: 5, fromGroup: 0, toGroup: 2 }] });
    const r = contactOutbreaks(h);
    const last = r.filter((e) => e.route === 2);
    expect(last.every((e) => e.shared && e.likelihood === 0 && e.damage === 0)).toBe(true);
    expect(last[0].sharedVia).toEqual([0, 1]);
    expect(r.filter((e) => e.route < 2).every((e) => !e.shared)).toBe(true);
    expect(outbreakText(last[0]).text).toContain('既に航路 #0・#1 で同じ接触の圏');
  });

  it('接触直後と長期接触後: 残りの割合は段の年で 1、200 年で 0、その間は減る。段の年より前は 0', () => {
    expect(fadeAt({ year: 2000 }, 1990)).toBe(0);
    expect(fadeAt({ year: 2000 }, 2000)).toBe(1);
    expect(fadeAt({ year: 2000 }, 2100)).toBeCloseTo(0.5, 9);
    expect(fadeAt({ year: 2000 }, 2200)).toBe(0);
    expect(fadeAt({ year: 2000 }, 2900)).toBe(0);
    const h = mini({ agri: [0, 0, 100, 0, 0, NaN], routes: [{}] });
    const d = contactOutbreaks(h)[0].damage;
    expect(d).toBeGreaterThan(0);
    expect(outbreaksAt(h, 1, 1990).maxNow).toBe(0);
    expect(outbreaksAt(h, 1, 2000).maxNow).toBe(d);
    expect(outbreaksAt(h, 1, 2050).maxNow).toBeLessThan(d);
    expect(outbreaksAt(h, 1, 2200).maxNow).toBe(0);
    expect(outbreaksAt(h, 1, 2200).list).toHaveLength(1);
  });
});

// 6 シードの分布（航路の数・推定の件数・接触済み・0 でない推定・被害の推定の最大 %・計算済みの記録と対になる件数）
const DIST: Record<string, { routes: number; n: number; shared: number; pos: number; max: number; computed: number }> = {
  isekai: { routes: 5, n: 18, shared: 4, pos: 12, max: 30.0, computed: 8 },
  alpha: { routes: 7, n: 28, shared: 2, pos: 14, max: 30.0, computed: 14 },
  bravo: { routes: 2, n: 8, shared: 0, pos: 6, max: 29.9, computed: 6 },
  charlie: { routes: 1, n: 4, shared: 0, pos: 4, max: 11.9, computed: 4 },
  delta: { routes: 2, n: 8, shared: 0, pos: 6, max: 30.0, computed: 6 },
  echo: { routes: 1, n: 4, shared: 0, pos: 4, max: 11.5, computed: 4 },
};

describe.each(SEEDS)('6 シードの実例: %s', (seed) => {
  it('推定の各段が航路の記録と一致し、計算済みの初接触の人口減少の記録と隔絶年数・段・側・州が一致する', () => {
    const h = hist(seed);
    const est = contactOutbreaks(h);
    const routes = h.oceanRoutes ?? [];
    expect(est.length).toBe(routes.reduce((a, r) => a + 2 * routeStages(r).length, 0));
    let paired = 0;
    for (const r of routes) {
      for (const c of r.contacts ?? []) {
        const e = est.find((x) => x.route === r.id && x.stage === c.stage && x.side === c.side);
        expect(e, `${seed} r${r.id} ${c.stage}/${c.side}`).toBeTruthy();
        expect(e!.computed).toBe(c);
        expect(e!.year).toBe(c.year);
        expect(e!.group).toBe(c.group);
        expect(e!.province).toBe(c.province);
        expect(e!.isolationYears).toBe(c.isolationYears);
        expect(e!.isolation).toBeCloseTo(c.isolation, 9);
        expect(e!.shared).toBe(false); // 計算済みの減少はまとまりにとって最初の航路だけ = 接触済みでない
        paired++;
      }
    }
    for (const e of est) {
      expect(e.likelihood).toBeGreaterThanOrEqual(0);
      expect(e.likelihood).toBeLessThanOrEqual(1);
      expect(e.damage).toBeLessThanOrEqual(EP_DAMAGE_MAX);
      expect(e.damage).toBeCloseTo(e.shared ? 0 : EP_DAMAGE_MAX * e.isolation * e.pool * e.increment * e.spread, 12);
      // 戦争・陸の移動はまとまりをまたがないので、相手は別のまとまり
      expect(e.group).not.toBe(e.partner);
    }
    const d = DIST[seed];
    expect({
      routes: routes.length, n: est.length, shared: est.filter((e) => e.shared).length, pos: est.filter((e) => e.damage > 0).length,
      max: Number((Math.max(...est.map((e) => e.damage)) * 100).toFixed(1)), computed: paired,
    }).toEqual(d);
    // 分布が極端に張り付かない: 全件 0 でも全件最大でもない
    expect(d.pos).toBeGreaterThan(0);
    expect(est.filter((e) => e.damage >= EP_DAMAGE_MAX * 0.99).length).toBe(0);
  });

  it('隔絶が長い側ほど大きい: 溜まり場・増分・広がりを同じにすると隔絶年数に対して単調（係数の式での照合）', () => {
    const est = contactOutbreaks(hist(seed)).filter((e) => !e.shared && e.pool > 0 && e.increment > 0);
    for (const e of est) {
      const unit = EP_DAMAGE_MAX * e.pool * e.increment * e.spread;
      expect(e.damage / unit).toBeCloseTo(contactIsolation(e.isolationYears), 9);
    }
  });

  it('表示の文: 推定・仮置き・歴史の計算に使っていない・計算済みの値との区別。未計算の出来事の語はない。外洋の出来事に対応する推定がある', () => {
    const h = hist(seed);
    for (const e of contactOutbreaks(h)) {
      const t = outbreakText(e);
      const all = [t.text, t.computedText, ...t.notes].join(' ');
      expect(all).toContain('推定');
      expect(all).toContain('仮置き');
      expect(all).toContain('歴史の計算には使っていない');
      expect(t.computedText).toContain('歴史の計算（計算済み）');
      if (e.computed) expect(t.computedText).toContain(`${(e.computed.rate * 100).toFixed(1)}%`);
      if (!e.shared) expect(t.text).toContain(`${(e.damage * 100).toFixed(1)}%`);
      expect(UNMODELED_RECORD_TERMS.test(all), all.slice(0, 80)).toBe(false);
    }
    h.events.forEach((ev, k) => {
      if (ev.kind !== 'voyage' || !ev.voyage) return;
      const list = eventOutbreaks(h, k);
      if (ev.voyage.stage === 'drift') expect(list).toEqual([]);
      else if (ev.voyage.stage === 'contact') {
        expect(list).toHaveLength(1);
        expect(list[0].computed!.year).toBe(ev.year);
      } else expect(list.length).toBe(2);
    });
  });
});

describe('代表する値', () => {
  it('isekai: 航路 #4 の植民の段で、まとまり #4 は被害の推定 30.0%（計算済み 18.0%）。航路 #1 の発見で、出発の側 #1 は計算済みの減少なしだが推定 12.9%（最初の航路でない）', () => {
    const est = contactOutbreaks(hist('isekai'));
    const col = est.find((e) => e.route === 4 && e.stage === 'colony' && e.side === 'to')!;
    expect((col.damage * 100).toFixed(1)).toBe('30.0');
    expect((col.computed!.rate * 100).toFixed(1)).toBe('18.0');
    const d1 = est.find((e) => e.route === 1 && e.stage === 'discover' && e.side === 'from')!;
    expect(d1.computed).toBeNull();
    expect((d1.damage * 100).toFixed(1)).toBe('12.9');
    expect(outbreakText(d1).computedText).toContain('この段でこのまとまりの人口は減らしていない');
    const sh = est.filter((e) => e.route === 3);
    expect(sh.every((e) => e.shared)).toBe(true);
  });

  it('echo: 小さなまとまり #1（相手は 7 億人超）が受け取る側の推定は、大きなまとまり #0 が受け取る側より大きい（溜まり場の非対称）', () => {
    const est = contactOutbreaks(hist('echo')).filter((e) => e.stage === 'discover');
    const small = est.find((e) => e.group === 1)!, big = est.find((e) => e.group === 0)!;
    expect(small.damage).toBeGreaterThan(big.damage);
    expect(big.pool).toBeLessThan(0.5);
    expect(small.pool).toBe(1);
    expect(EP_PARAMS.damageMax).toBe(EP_DAMAGE_MAX);
  });
});
