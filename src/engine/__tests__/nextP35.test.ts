// 次の作業 35 周目（docs/fix-report.md 次の作業 35 周目）: 特産の生産・国内消費・輸出の割合の推定。
//  1. 版 30・乱数版 4 のまま、係数は仮置きの値。特産の定義をすべて扱う
//  2. 収支の核の境界: 生産 0・必要量 0・相手なし・敵対国だけ・国内の必要が生産を上回る・近い順
//  3. 割合の表示の丸め
//  4. 6 シードの分布の固定と、収支が閉じること・売り先の筋
//  5. 実例（穀物・敵対だけ・マナをためた食べ物・塩・魔石・人口 0 の国）、歴史を変えないこと、先の年を使わないこと
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, simulateHistory, snapshotAt, tradeAt, type History } from '../history';
import { UNMODELED_RECORD_TERMS } from '../claimAudit';
import { SPECIALTY_DEFS, specialtiesOf } from '../specialties';
import { TS, warYears } from '../techSpread';
import {
  CRYSTAL_GOOD, GOOD_SPECS, GOOD_STATE_NAME, GS, GS_CRYSTAL_NOTE, GS_NOTE, GS_SALT_NOTE, SALT_GOODS,
  computeGoods, goodShare, goodShareText, goodsAt, percentPair, reachOf, settleTrade, type GoodState,
} from '../goodsShare';
import { ShareLine } from '../../components/SpecialtiesSection';

const histories = new Map<string, History>();
// 実例・分布を固定した試験なので、次の作業 49 周目より前の魔石の計算（crystalV30。版 30 と同じ歴史）で読む。版 31 の歴史は監査（6 シード）で確かめる
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 }), { crystalV30: true }));
  return histories.get(seed)!;
};
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
const listed = (h: History, id: number, y: number) => { const sp = specialtiesOf(h, id, y); return [...sp.items, ...sp.mana]; };
const foesOf = (h: History, y: number) => new Set([...warYears(h)].filter(([, ys]) => ys.some((w) => w <= y && w > y - TS.hostileYears)).map(([k]) => k));

describe('版・係数・対象', () => {
  it('版 30・乱数版 4 のまま。係数は仮置きの値', () => {
    expect([HISTORY_ENGINE_VERSION >= 30, HISTORY_RNG_VERSION]).toEqual([true, 4]);
    expect(GS).toEqual({ basic: 1, comfort: 0.3, luxury: 0.02, field: 0.05, range: 0.5, workDays: 250, carry: 200, maxDays: 400 });
  });
  it('特産の定義を過不足なく 1 度ずつ扱う', () => {
    const ids = [...GOOD_SPECS.map((g) => g.id), ...SALT_GOODS, CRYSTAL_GOOD];
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(SPECIALTY_DEFS.map((d) => d.id).sort());
    // 同じ組は、必要な量と手間が同じ（代わりになる物として足し合わせるため）
    for (const g of GOOD_SPECS) { const f = GOOD_SPECS.find((x) => x.group === g.group)!; expect([g.need, g.out, g.use]).toEqual([f.need, f.out, f.use]); }
  });
  it('重くて手間の少ない物は近くへしか売れず、手間の多い物は遠くへ売れる', () => {
    const r = (id: string) => reachOf(GOOD_SPECS.find((g) => g.id === id)!);
    expect(r('timber')).toBeLessThan(1);
    expect(r('wheat')).toBeCloseTo(41.67, 1);
    expect(r('iron')).toBeCloseTo(166.67, 1);
    expect([r('silk'), r('wool')]).toEqual([GS.maxDays, GS.maxDays]);
  });
});

describe('収支の核の境界', () => {
  const near = { from: 0, to: 1, days: 5 };
  it('生産 0: 何も売らず、足りない分だけ輸入する', () => {
    const r = settleTrade([0, 30], [10, 10], [near, { from: 1, to: 0, days: 5 }]);
    expect([r.used[0], r.exported[0], r.left[0], r.imported[0], r.short[0]]).toEqual([0, 0, 0, 10, 0]);
    expect([r.exported[1], r.left[1]]).toEqual([10, 10]);
  });
  it('国内に必要な量が 0（人口 0）: 全部が余りになり、相手がいれば全部売れる', () => {
    expect(settleTrade([20, 0], [0, 50], [near]).exported).toEqual([20, 0]);
    expect(settleTrade([20, 0], [0, 50], []).left).toEqual([20, 0]);
    expect(settleTrade([0, 0], [0, 0], [near])).toMatchObject({ used: [0, 0], exported: [0, 0], left: [0, 0], sales: [] });
  });
  it('相手がいない（交易網の外・敵対国だけ・遠すぎる）: 余りは国内に残る', () => {
    const r = settleTrade([30, 0], [10, 10], []);
    expect([r.used[0], r.left[0], r.exported[0], r.short[1]]).toEqual([10, 20, 0, 10]);
  });
  it('国内の必要が生産を上回る: 全部国内で使い、輸出しない', () => {
    const r = settleTrade([10, 0], [30, 5], [near]);
    expect([r.used[0], r.left[0], r.exported[0], r.short]).toEqual([10, 0, 0, [20, 5]]);
  });
  it('近い相手から順に売り、足りない分を超えて売らない', () => {
    const r = settleTrade([30, 0, 0], [10, 15, 15], [{ from: 0, to: 2, days: 9 }, { from: 0, to: 1, days: 5 }]);
    expect(r.sales.map((x) => [x.to, x.amount])).toEqual([[1, 15], [2, 5]]);
    expect(r.short).toEqual([0, 0, 10]);
  });
});

describe('割合の表示', () => {
  it('四捨五入しても合計は 100%。0 でない側を 0% と書かない', () => {
    for (let k = 0; k <= 1000; k++) {
      const [a, b] = percentPair(k / 1000), exact = !a.includes('以上') && !b.includes('以上');
      if (exact) expect(parseInt(a, 10) + parseInt(b, 10)).toBe(100);
      if (k > 0) expect(b).not.toBe('0%');
      if (k < 1000) expect(a).not.toBe('0%');
    }
    expect([percentPair(0), percentPair(1), percentPair(0.001), percentPair(0.999), percentPair(0.375)]).toEqual([['100%', '0%'], ['0%', '100%'], ['99% 以上', '1% 未満'], ['1% 未満', '99% 以上'], ['62%', '38%']]);
  });
});

/** シード → 3000 年の [特産の数, 輸出のある特産, 輸出が半分以上の特産, 状態の内訳] */
const STATES: GoodState[] = ['export', 'home', 'alone', 'hostile', 'far', 'filled', 'sealed', 'none'];
const DIST: Record<string, [number, number, number, number[]]> = {
  isekai: [232, 81, 33, [81, 17, 77, 0, 9, 40, 8, 0]],
  alpha: [310, 133, 55, [133, 21, 75, 0, 14, 62, 5, 0]],
  bravo: [415, 183, 96, [183, 30, 54, 0, 43, 95, 8, 2]],
  charlie: [295, 119, 51, [119, 17, 73, 0, 13, 63, 9, 1]],
  delta: [247, 96, 38, [96, 29, 65, 0, 14, 34, 7, 2]],
  echo: [269, 125, 61, [125, 15, 36, 0, 29, 55, 8, 1]],
};

describe.each(Object.keys(DIST))('6 シード: %s', (seed) => {
  it('3000 年の特産の行き先の分布', () => {
    const h = hist(seed), xs = goodsAt(h, 3000).nations.flatMap((id) => listed(h, id, 3000).map((it) => goodShare(h, id, 3000, it.id)!));
    expect([xs.length, xs.filter((x) => x.exported > 0).length, xs.filter((x) => x.exportShare >= 0.5).length, STATES.map((s) => xs.filter((x) => x.state === s).length)]).toEqual(DIST[seed]);
  }, 120_000);

  it('収支が閉じ、割合の和は 1。売り先は交易網でつながり、最近戦っていない国だけ', () => {
    const h = hist(seed);
    for (const y of [1000, 2000, 3000]) {
      const g = goodsAt(h, y), foes = foesOf(h, y), world = new Map<string, number>();
      for (const id of g.nations) {
        expect(g.shares.get(id)!.size).toBe(SPECIALTY_DEFS.length);
        for (const x of g.shares.get(id)!.values()) {
          const eps = 1e-9 * Math.max(1e-30, x.made);
          expect(Math.abs(x.made - x.used - x.left - x.exported)).toBeLessThanOrEqual(eps);
          expect(Math.abs(sum(x.buyers.map((b) => b.amount)) - x.exported)).toBeLessThanOrEqual(eps);
          expect(Math.min(x.made, x.used, x.left, x.exported, x.short)).toBeGreaterThanOrEqual(0);
          if (x.made > 0) expect(x.homeShare + x.exportShare).toBe(1); else expect([x.homeShare, x.exportShare, x.state]).toEqual([0, 0, 'none']);
          expect(x.made).toBeLessThanOrEqual(x.uncapped * (1 + 1e-9));
          expect(x.state === 'export').toBe(x.exported > 0);
          if (x.basis === 'computed') continue;
          for (const b of x.buyers) {
            expect(b.id).not.toBe(id);
            expect(g.reach.get(id)!.open.has(b.id)).toBe(true);
            expect(foes.has(id < b.id ? `${id}:${b.id}` : `${b.id}:${id}`)).toBe(false);
          }
          const group = GOOD_SPECS.find((s) => s.id === x.good)!.group;
          world.set(group, (world.get(group) ?? 0) + x.exported);
        }
      }
      // 世界の輸出の和 = 輸入の和（組ごと）
      for (const [group, out] of world) {
        const good = GOOD_SPECS.find((s) => s.group === group)!.id, inn = sum(g.nations.map((id) => g.shares.get(id)!.get(good)!.imported));
        expect(Math.abs(out - inn)).toBeLessThanOrEqual(1e-6 * Math.max(1, out));
      }
    }
  });

  it('表示の文: 推定か計算済みかを出し、未計算の出来事の語がない', () => {
    const h = hist(seed);
    for (const y of [1000, 2000, 3000]) for (const id of goodsAt(h, y).nations) for (const it of listed(h, id, y)) {
      const x = goodShare(h, id, y, it.id)!, t = goodShareText(h, x), text = [t.label, t.text, ...t.notes].join(' ');
      expect(t.label).toContain(x.basis === 'computed' ? '計算済み' : '推定');
      expect(t.text).toContain(GOOD_STATE_NAME[x.state]);
      expect(t.notes).toContain(x.basis === 'estimate' ? GS_NOTE : it.id === CRYSTAL_GOOD ? GS_CRYSTAL_NOTE : GS_SALT_NOTE);
      if (x.basis === 'estimate' && x.made > 0) expect(text).toContain('仮置き');
      expect(text).not.toMatch(/NaN|Infinity|undefined|null/);
      expect(UNMODELED_RECORD_TERMS.test(text)).toBe(false);
    }
  });
});

describe('実例', () => {
  it('輸出の多い特産（isekai 3000 年 国 140 の亜麻）は、国内の必要を満たした残りを売る', () => {
    const x = goodShare(hist('isekai'), 140, 3000, 'flax')!;
    expect(percentPair(x.exportShare)).toEqual(['52%', '48%']);
    expect([x.state, x.buyers.length > 1, x.left / x.made < 0.01]).toEqual(['export', true, true]);
  });
  it('穀物はほぼ国内で使い切る（人口が養える上限の近くまで増えているため）', () => {
    const h = hist('isekai'), g = goodsAt(h, 3000), all = g.nations.flatMap((id) => ['rice', 'wheat', 'barley', 'rye', 'millet'].map((k) => g.shares.get(id)!.get(k)!));
    expect(sum(all.map((x) => x.exported)) / sum(all.map((x) => x.made))).toBeLessThan(0.01);
    expect(sum(all.map((x) => x.left)) / sum(all.map((x) => x.made))).toBeLessThan(0.1);
  });
  it('つながる先が最近戦った国だけの国は、余りを売れない（alpha 2500 年・delta 1000 年）', () => {
    for (const [seed, y] of [['alpha', 2500], ['delta', 1000]] as const) {
      const h = hist(seed), g = goodsAt(h, y), only = g.nations.filter((id) => g.reach.get(id)!.any.size > 0 && g.reach.get(id)!.open.size === 0);
      expect(only.length).toBe(1);
      const xs = [...g.shares.get(only[0])!.values()].filter((x) => x.basis === 'estimate');
      expect(xs.every((x) => x.exported === 0)).toBe(true);
      expect(xs.some((x) => x.state === 'hostile' && x.left > 0)).toBe(true);
    }
  });
  it('マナをためた食べ物は魔族だけの分として分かれ、霊草はすべて魔族の分', () => {
    const h = hist('isekai'), g = goodsAt(h, 3000), xs = g.nations.flatMap((id) => [...g.shares.get(id)!.values()]);
    expect(xs.some((x) => x.good === 'onion' && x.manaMade > 0 && x.manaMade < x.made)).toBe(true);
    for (const x of xs) {
      expect(x.manaMade).toBeLessThanOrEqual(x.made * (1 + 1e-12));
      if (x.good === 'manaherb') expect(x.manaMade).toBe(x.made);
      if (['wheat', 'tuna', 'iron', 'seasalt'].includes(x.good)) expect(x.manaMade).toBe(0);
    }
  });
  it('塩は計算済みの収支と一致し、魔石は採掘量と、国の外へ売った分（掘った分まで。版 31）', () => {
    const h = hist('isekai'), g = goodsAt(h, 3000), s = snapshotAt(h, 3000), salt = tradeAt(h, 3000).salt;
    const abroad = sum(salt.shipments.filter((x) => s.owner[x.from] >= 0 && s.owner[x.from] !== s.owner[x.to]).map((x) => x.tons));
    expect(sum(g.nations.map((id) => g.shares.get(id)!.get('seasalt')!.exported)) / 1000).toBeCloseTo(abroad, 3);
    for (const id of g.nations) {
      const c = g.shares.get(id)!.get(CRYSTAL_GOOD)!, a = g.shares.get(id)!.get('seasalt')!, b = g.shares.get(id)!.get('rocksalt')!;
      const sent = sum(s.crystalDeals.filter((d) => d.from === id).map((d) => d.sent)) / 10;
      expect([c.made, c.exported]).toEqual([s.crystalMined[id], Math.min(s.crystalMined[id], sent)]);
      expect({ ...a, good: '' }).toEqual({ ...b, good: '' });
    }
  });
  it('人口 0 の国は何も作らない。存在しない国は null', () => {
    const h = hist('isekai'), s = snapshotAt(h, 3000), id = 140, population = s.population.slice();
    s.owner.forEach((o, i) => { if (o === id) population[i] = 0; });
    const empty: History = { ...h, snapshots: [...h.snapshots.slice(0, -1), { ...s, population }] };
    const xs = [...computeGoods(empty, 3000).shares.get(id)!.values()].filter((x) => x.basis === 'estimate');
    for (const x of xs) expect([x.made, x.need, x.state, x.exportShare, x.homeShare]).toEqual([0, 0, 'none', 0, 0]);
    expect(goodShareText(h, xs[0]).label).toBe('生産なし（推定）');
    expect(goodShare(h, -1, 3000, 'wheat')).toBeNull();
  });
  it('係数を差し替えても既定の控えと混ざらず、記録も変わらない。運べる量が増えれば輸出は減らない', () => {
    const h = hist('isekai'), s = snapshotAt(h, 3000), own = s.owner.slice(), pop = s.population.slice(), before = goodsAt(h, 3000);
    const total = (g: typeof before) => sum(g.nations.map((id) => g.shares.get(id)!.get('cheese')!.exported));
    expect(total(computeGoods(h, 3000, { ...GS, carry: 400 }))).toBeGreaterThanOrEqual(total(before));
    expect(goodsAt(h, 3000)).toBe(before);
    expect([s.owner, s.population]).toEqual([own, pop]);
  });
  it('先の年の記録を使わない: 2000 年で切った歴史でも、2000 年の割合は同じ', () => {
    const h = hist('isekai'), until = <T extends { year: number }>(xs: T[]) => xs.filter((x) => x.year <= 2000);
    const cut: History = { ...h, snapshots: until(h.snapshots), trade: until(h.trade), events: until(h.events) };
    const a = goodsAt(cut, 2000), b = goodsAt(h, 2000);
    expect(a.nations).toEqual(b.nations);
    for (const id of a.nations) expect([...a.shares.get(id)!.values()]).toEqual([...b.shares.get(id)!.values()]);
  });
  it('特産タブの行に、割合と推定の別が出る', () => {
    const h = hist('isekai'), html = renderToStaticMarkup(createElement(ShareLine, { h, id: 140, year: 3000, good: 'flax' }));
    expect(html).toContain('行き先: 国内 52%・輸出 48%（推定）');
    expect(html).toContain('data-state="export"');
  });
});
