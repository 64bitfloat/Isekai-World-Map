// 次の作業 36 周目（docs/fix-report.md 次の作業 36 周目）: 貨幣と物価の目安の推定。
//  1. 版 30・乱数版 4 のまま、係数は仮置きの値
//  2. 値段の核の境界: 手に入らない・ちょうど・余り・不足・運ぶ手間・上限と下限
//  3. 6 シードの分布の固定（貨幣・物価・感度）と、値段が収支の記録から手で計算した値と一致すること
//  4. 表示の文: 推定・仮置き・測り方（貨幣の有無）・塩と魔石・余りの読み方・範囲の文
//  5. 歴史を変えないこと、先の年を使わないこと、画面の行
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, simulateHistory, snapshotAt, type History } from '../history';
import { UNMODELED_RECORD_TERMS } from '../claimAudit';
import { specialtiesOf } from '../specialties';
import { nationTech, type TechState } from '../techSpread';
import { CRYSTAL_GOOD, GOOD_SPECS, GS, GS_LEFT_NOTE, GS_NOTE, SALT_GOODS, computeGoods, goodShare, goodShareText, goodsAt, reachOf } from '../goodsShare';
import {
  ABSENT_MANY, PR, PRICE_GRADE_NAME, PRICE_VARIANTS, PR_LEFT_NOTE, PR_NOTE, PR_UNPRICED,
  goodPrice, goodPriceText, gradeHolds, gradeOf, isHumanPool, levelGrade, nationPriceOf, nationPriceText, nationPrices, priceParts, priceRanges, rangeText, type PriceInput,
} from '../goodsPrice';
import { PriceLine } from '../../components/SpecialtiesSection';
import { PriceLevelLine } from '../../components/NationTab';

const histories = new Map<string, History>();
// 実例・分布を固定した試験なので、次の作業 49 周目より前の魔石の計算（crystalV30。版 30 と同じ歴史）で読む。版 31 の歴史は監査（6 シード）で確かめる
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 }), { crystalV30: true }));
  return histories.get(seed)!;
};
const listed = (h: History, id: number, y: number) => { const sp = specialtiesOf(h, id, y); return [...sp.items, ...sp.mana]; };
const coinOf = (h: History, id: number, y: number) => nationTech(h, id, y)!.items.find((c) => c.tech === 'coin')!.state;

describe('版と係数', () => {
  it('版 30・乱数版 4 のまま。係数は仮置きの値', () => {
    expect([HISTORY_ENGINE_VERSION >= 30, HISTORY_RNG_VERSION]).toEqual([true, 4]);
    expect(PR).toEqual({ elastic: 1, floor: 0.5, ceil: 3 });
  });
  it('感度の確認は、係数ごとに半分と 2 倍、それに余りを作らない場合。もとの係数の表は変えない', () => {
    expect(PRICE_VARIANTS.length).toBe(15);
    expect(new Set(PRICE_VARIANTS.map((v) => v.name)).size).toBe(15);
    for (const v of PRICE_VARIANTS) v.specs.forEach((x, k) => { if (x.group === 'staple') expect(x).toEqual(GOOD_SPECS[k]); });
  });
});

describe('値段の核の境界', () => {
  const base: PriceInput = { work: 2, weight: 1, made: 100, exported: 0, imported: 0, need: 100, haulDays: 0 };
  it('国内でちょうど作る: 値段は作る手間と同じ', () => {
    expect(priceParts(base)).toEqual({ supply: 100, work: 2, haul: 0, tight: 1, price: 2, ratio: 1 });
  });
  it('手に入る量が 0: 値段を付けない（0 や無限大にしない）', () => {
    const x = priceParts({ ...base, made: 0 });
    expect([x.price, x.ratio]).toEqual([null, null]);
    expect([gradeOf({ ratio: null, need: 5 }), gradeOf({ ratio: null, need: 0 })]).toEqual(['absent', 'none']);
  });
  it('余れば安く、足りなければ高い。下限と上限で止まる。必要が 0 なら下限', () => {
    expect(priceParts({ ...base, made: 125 }).ratio).toBeCloseTo(0.8, 12);
    expect(priceParts({ ...base, made: 80 }).ratio).toBeCloseTo(1.25, 12);
    expect([priceParts({ ...base, made: 1e6 }).ratio, priceParts({ ...base, made: 1 }).ratio, priceParts({ ...base, need: 0 }).ratio]).toEqual([PR.floor, PR.ceil, PR.floor]);
  });
  it('輸出した分は手に入る量に数えず、輸入した分は数える', () => {
    expect(priceParts({ ...base, made: 150, exported: 50 }).ratio).toBe(1);
    expect(priceParts({ ...base, made: 60, imported: 40 }).supply).toBe(100);
  });
  it('運ぶ手間は日数に比例し、売りに行ける限りの日数で作る手間と同じになる', () => {
    const iron = GOOD_SPECS.find((g) => g.id === 'iron')!, work = GS.workDays / iron.out, far = reachOf(iron);
    const at = (days: number) => priceParts({ work, weight: 1, made: 0, exported: 0, imported: 10, need: 10, haulDays: 10 * days });
    expect(at(far).haul).toBeCloseTo(work, 9);
    expect(at(far).ratio).toBeCloseTo(2, 9);
    expect(at(far / 2).ratio).toBeCloseTo(1.5, 9);
  });
});

describe('範囲の文', () => {
  it('区分や向きが範囲の中で変わるなら、言い切らない', () => {
    expect(gradeHolds({ lo: 1.3, hi: 2, lost: false })).toBe(true);
    expect(gradeHolds({ lo: 1.3, hi: 2, lost: true })).toBe(false);
    expect(gradeHolds({ lo: 1.1, hi: 2, lost: false })).toBe(false);
    expect(rangeText({ lo: 0.9, hi: 1.4, lost: false }, '水準')).toMatch(/0\.90〜1\.40 倍。1 倍より高いか安いかは、言い切れない.*係数しだいで変わる/);
    expect(rangeText({ lo: 1.3, hi: 2, lost: false }, '水準')).toMatch(/1 倍より高いことは変わらない.*変わらない$/);
    expect(rangeText({ lo: 1.3, hi: 2, lost: true }, '水準')).toContain('手に入るかどうかも、係数しだいで変わる');
    expect(rangeText({ lo: Infinity, hi: -Infinity, lost: true }, '倍率')).toContain('どの場合も倍率は付かない');
  });
});

/** シード → 3000 年の [貨幣: 広く・一部・使えない・届いていない], [物価: 高め・近い・安め], 水準の中央値, 手に入らない品が多い国, 係数を振っても区分が変わらない国 */
const COIN: TechState[] = ['wide', 'some', 'unused', 'none'];
const DIST: Record<string, [number[], number[], number, number, number]> = {
  isekai: [[12, 8, 9, 7], [6, 30, 0], 1.002, 7, 15],
  alpha: [[19, 9, 12, 6], [9, 35, 2], 1.036, 7, 15],
  bravo: [[22, 18, 7, 9], [8, 48, 0], 1.015, 1, 23],
  charlie: [[15, 9, 15, 6], [12, 33, 0], 1.010, 8, 14],
  delta: [[13, 8, 10, 6], [9, 27, 1], 1.024, 3, 10],
  echo: [[12, 15, 7, 11], [10, 34, 1], 1.035, 14, 16],
};

describe.each(Object.keys(DIST))('6 シード: %s', (seed) => {
  it('3000 年の貨幣・物価・感度の分布', () => {
    const h = hist(seed), ids = goodsAt(h, 3000).nations, ns = ids.map((id) => nationPrices(h, id, 3000)!), lv = ns.map((n) => n.level!).sort((a, b) => a - b), r = priceRanges(h, 3000);
    expect([
      COIN.map((c) => ids.filter((id) => coinOf(h, id, 3000) === c).length), (['high', 'near', 'low'] as const).map((g) => ns.filter((n) => levelGrade(n) === g).length),
      +lv[lv.length >> 1].toFixed(3), ns.filter((n) => n.absentShare >= ABSENT_MANY).length, ids.filter((id) => gradeHolds(r.get(id)!.level!)).length,
    ]).toEqual(DIST[seed]);
  }, 120_000);

  it('値段は、収支の記録から計算した値と一致し、国の水準は組の値段の間に入る', () => {
    const h = hist(seed);
    for (const y of [1000, 2000, 3000]) {
      const gy = goodsAt(h, y);
      gy.nations.forEach((id, a) => {
        const n = nationPrices(h, id, y)!, used: number[] = [];
        for (const q of gy.pools) {
          const x = n.pools.get(q.key)!, buys = q.sales.filter((s) => s.to === a), got = q.made[a] - q.exported[a] + buys.reduce((v, s) => v + s.amount, 0);
          if (x.price === null) { expect(got).toBeLessThanOrEqual(1e-9 * Math.max(1, q.made[a])); continue; }
          const far = buys.reduce((v, s) => v + s.amount * s.days, 0) / got / (x.work * GS.carry / (q.goods[0].weight ?? 1));
          expect(x.ratio! / ((1 + far) * Math.min(3, Math.max(0.5, q.need[a] / got)))).toBeCloseTo(1, 6);
          expect(x.haul).toBeLessThanOrEqual(x.work * (1 + 1e-9));
          if (isHumanPool(q) && q.need[a] > 0) used.push(x.ratio!);
        }
        if (n.level === null) return;
        expect(n.level).toBeGreaterThanOrEqual(Math.min(...used) - 1e-9);
        expect(n.level).toBeLessThanOrEqual(Math.max(...used) + 1e-9);
        expect(n.haulLevel).toBeGreaterThanOrEqual(1 - 1e-12);
      });
    }
  });

  it('表示の文: 推定・仮置きを出し、貨幣の有無で測り方を分け、未計算の出来事の語がない', () => {
    const h = hist(seed);
    const check = (text: string, coin: TechState) => {
      expect(text).toContain('推定');
      expect(text).toContain('仮置き');
      expect(text).toContain(PR_NOTE);
      expect(text.includes('貨幣では測れない')).toBe(coin !== 'wide' && coin !== 'some');
      expect(text).not.toMatch(/NaN|Infinity|undefined|null/);
      expect(UNMODELED_RECORD_TERMS.test(text)).toBe(false);
    };
    for (const y of [1000, 2000, 3000]) for (const id of goodsAt(h, y).nations) {
      const t = nationPriceText(h, id, y)!, n = nationPrices(h, id, y)!, coin = coinOf(h, id, y);
      check([t.label, t.text, ...t.computed, ...t.notes].join(' '), coin);
      expect(t.label.includes('手に入らない品が多い')).toBe(n.level !== null && n.absentShare >= ABSENT_MANY);
      for (const it of listed(h, id, y)) {
        const g = goodPriceText(h, id, y, it.id)!, text = [g.label, g.text, ...g.notes].join(' ');
        if (SALT_GOODS.includes(it.id) || it.id === CRYSTAL_GOOD) { expect([g.label, g.text]).toEqual(['出していない', it.id === CRYSTAL_GOOD ? PR_UNPRICED.crystal : PR_UNPRICED.salt]); continue; }
        check(text, coin);
        expect(g.label).toContain(PRICE_GRADE_NAME[gradeOf(goodPrice(n, it.id)!)]);
        // 人の分と魔族だけの分の両方に値段が付くなら、どちらの値段かを書く
        const group = GOOD_SPECS.find((x) => x.id === it.id)!.group, own = n.pools.get(group)!, mana = n.pools.get(`${group}/mana`);
        expect(text.includes('これは人が食べる分の値段')).toBe(own.price !== null && !!mana && mana.price !== null);
        // 買い手のない余りがあれば、推定上の量としての読み方が、値段と行き先の両方に出る
        const share = goodShare(h, id, y, it.id)!;
        if (share.left > 1e-6 * share.made) { expect(text).toContain(PR_LEFT_NOTE); expect(goodShareText(h, share).notes).toContain(GS_LEFT_NOTE); }
      }
    }
  });
});

describe('実例と不変', () => {
  it('孤立した国（isekai 3000 年 国 84）は、足りない布が高く、余る銅が安い。どちらも運ぶ手間は 0', () => {
    const h = hist('isekai'), n = nationPrices(h, 84, 3000)!, fibre = goodPrice(n, 'wool')!, copper = goodPrice(n, 'copper')!;
    expect(goodsAt(h, 3000).reach.get(84)!.open.size).toBe(0);
    expect([fibre.ratio, copper.ratio, fibre.haul, copper.haul]).toEqual([3, 0.5, 0, 0]);
    expect(n.level).toBeCloseTo(2.47, 2);
  });
  it('輸入する国（国 307 の銅）は、運ぶ手間と不足の両方で高くなる', () => {
    const x = goodPrice(nationPrices(hist('isekai'), 307, 3000)!, 'copper')!;
    expect([x.made, x.haul / x.work, x.tight, x.ratio].map((v) => +v!.toFixed(3))).toEqual([0, 0.115, 1.453, 1.62]);
  });
  it('組の収支は、産物ごとの割合と同じ量になる', () => {
    const h = hist('isekai'), gy = goodsAt(h, 3000), a = gy.nations.indexOf(140), q = gy.pools.find((x) => x.key === 'fibre')!;
    const xs = q.goods.map((g) => goodShare(h, 140, 3000, g.id)!), sum = (f: (x: (typeof xs)[0]) => number) => xs.reduce((v, x) => v + f(x), 0);
    expect(sum((x) => x.made) / q.made[a]).toBeCloseTo(1, 9);
    expect(sum((x) => x.exported) / q.exported[a]).toBeCloseTo(1, 9);
  });
  it('値段は量の決め方に入れていないと、行き先の注記に出る', () => {
    expect(GS_NOTE).toContain('物の値段は量の決め方に入れていない');
    expect(GS_LEFT_NOTE).toContain('決めていない');
  });
  it('感度の計算は、既定の控えも記録も変えない。もとの値は範囲の中にある', () => {
    const h = hist('isekai'), s = snapshotAt(h, 3000), own = s.owner.slice(), pop = s.population.slice(), before = goodsAt(h, 3000), r = priceRanges(h, 3000);
    expect(goodsAt(h, 3000)).toBe(before);
    expect(priceRanges(h, 3000)).toBe(r);
    expect([s.owner, s.population]).toEqual([own, pop]);
    before.nations.forEach((id, a) => { const v = nationPriceOf(before, a).level!, x = r.get(id)!.level!; expect(v >= x.lo && v <= x.hi).toBe(true); });
    // 届く国の一覧を渡して解き直しても、同じ結果になる
    expect(computeGoods(h, 3000, GS, GOOD_SPECS, before.reach)).toEqual(before);
  });
  it('先の年の記録を使わない: 2000 年で切った歴史でも、2000 年の値段は同じ', () => {
    const h = hist('isekai'), until = <T extends { year: number }>(xs: T[]) => xs.filter((x) => x.year <= 2000);
    const cut: History = { ...h, snapshots: until(h.snapshots), trade: until(h.trade), events: until(h.events) };
    for (const id of goodsAt(h, 2000).nations) expect(nationPrices(cut, id, 2000)).toEqual(nationPrices(h, id, 2000));
  });
  it('存在しない国は null', () => {
    const h = hist('isekai');
    expect([nationPrices(h, -1, 3000), nationPriceText(h, -1, 3000), goodPriceText(h, -1, 3000, 'wheat')]).toEqual([null, null, null]);
  });
  it('画面の行: 特産タブと国の特色に、推定の別と貨幣の状態が出る', () => {
    const h = hist('isekai'), good = renderToStaticMarkup(createElement(PriceLine, { h, id: 140, year: 3000, good: 'flax' })), nation = renderToStaticMarkup(createElement(PriceLevelLine, { h, id: 84, year: 3000 }));
    expect(good).toContain('値段の目安: 作る手間に近い可能性（推定）');
    expect(nation).toContain('貨幣と物価: 貨幣は届いていない・物価は高めの可能性（推定）');
    expect(nation).toContain('data-state="none:high"');
  });
});
