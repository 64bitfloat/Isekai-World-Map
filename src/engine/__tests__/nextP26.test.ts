// 次の作業 26 周目（docs/fix-report.md 次の作業 26 周目）: 都市化率（推定）の表示だけの最小形。
//  1. 版 30・乱数版 4 のまま（読み取りの関数 urbanization.ts と表示だけ。歴史・乱数・保存は変えない）
//  2. 式の照合: 監査と同じ 6 シード × 1000/2000/3000 年の全州で、都市人口 = min(上限 × 人口, 時代の基準 × 余剰の係数 × 人口 × 動員率)、
//     都市人口 ≤ 余剰で養える人口、内訳の和 = 都市人口、国の都市化率 = Σ 都市人口 / Σ 人口、国の特色の表示値 = 読み取り関数の値
//  3. 境界: 農耕の始まっていない州（余剰なし）・人口 0 の州は 0、上限、交易の項・首都の項の向き（増やすと都市人口が増える）
//  4. 分布の固定（6 シード × 3 年の国の都市化率の中央値・最大値、上限で切った州なし、交易も首都もない州の最大）
//  5. 表示: 推定・根拠（余剰の食糧・交易・首都）・仮置き・首都州の人口の割合との区別を文に出し、本文に小数を出さない
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, MAGI_YIELD, farmFracAt, simulateHistory, type History } from '../history';
import {
  URBAN_CAPITAL_K, URBAN_SHARE_MAX, URBAN_TRADE_K, grainShares, nationUrbanization, provinceUrban, urbanSurplusRateAt,
} from '../urbanization';
import { nationTraits } from '../nationTraits';

const histories = new Map<string, History>();
// 実例・分布を固定した試験なので、次の作業 49 周目より前の魔石の計算（crystalV30。版 30 と同じ歴史）で読む。版 31 の歴史は監査（6 シード）で確かめる
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 }), { crystalV30: true }));
  return histories.get(seed)!;
};
const SEEDS = ['isekai', 'alpha', 'bravo', 'charlie', 'delta', 'echo'];
const YEARS = [1000, 2000, 3000];
const median = (a: number[]) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor((b.length - 1) / 2)]; };
const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(b)));

/** 26 周目の測定（fix-report §3）: 国の都市化率の中央値の範囲（年ごと、6 シード共通） */
/** 都市化率 0 の国・年の数（3 年の合計。26 周目の実測） */
const ZERO_NATIONS: Record<string, number> = { isekai: 1, alpha: 1, bravo: 0, charlie: 0, delta: 1, echo: 1 };
const MEDIAN_RANGE: Record<number, [number, number]> = { 1000: [0.06, 0.075], 2000: [0.085, 0.1], 3000: [0.1, 0.115] };

describe('次の作業 26 周目: 都市化率（推定）', () => {
  it('版 30・乱数版 4 のまま', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(30); // 次の作業 49 周目で 31（nextP49.test.ts で確かめる）
    expect(HISTORY_RNG_VERSION).toBe(4);
  });

  it('時代の基準は 0 年 0.1 → 3000 年 0.25 で単調に増え、州の上限を超えない（上限は今の係数では掛からない安全側の切り）', () => {
    expect(urbanSurplusRateAt(0)).toBeCloseTo(0.1, 12);
    expect(urbanSurplusRateAt(3000)).toBeCloseTo(0.25, 12);
    for (let y = 0; y < 3000; y += 100) expect(urbanSurplusRateAt(y + 100)).toBeGreaterThanOrEqual(urbanSurplusRateAt(y));
    expect(urbanSurplusRateAt(3000)).toBeLessThanOrEqual(URBAN_SHARE_MAX);
  });

  it.each(SEEDS)('%s: 式の照合・養える人口の上限・内訳・国の値と表示の一致、分布の固定', (seed) => {
    const h = hist(seed);
    const P = h.map.provinces;
    const gs = grainShares(h);
    let zeroCount = 0;
    for (const year of YEARS) {
      const s = h.snapshots.find((x) => x.year === year)!;
      const rates: number[] = [];
      const zeroNations: { name: string; kind: string; u: ReturnType<typeof nationUrbanization> & object }[] = [];
      let plainMax = 0;
      for (const pol of h.polities) {
        if ((s.capital[pol.id] ?? -1) < 0) continue;
        const u = nationUrbanization(h, pol.id, year)!;
        let pop = 0, U = 0, F = 0;
        for (const p of u.provinces) {
          const i = p.province;
          expect(s.owner[i]).toBe(pol.id);
          // 入力は記録・交易網・地図の値そのもの
          expect(p.population).toBe(s.population[i]);
          expect(p.farmFrac).toBe(farmFracAt(year));
          expect(p.grainShare).toBe(gs[i]);
          expect(p.capital).toBe(s.capital[pol.id] === i);
          const fed = p.farming ? Math.max(0, P[i].capacity) * farmFracAt(year) * (1 + MAGI_YIELD * (s.magi[i] ?? 0)) : 0;
          close(p.fed, fed);
          const coef = p.farming && p.population > 0 ? gs[i] * Math.min(1, fed / p.population) : 0;
          close(p.surplusCoef, coef);
          close(p.surplusPop, urbanSurplusRateAt(year) * coef * p.population);
          close(p.mobilization, (1 + URBAN_TRADE_K * p.traffic + (p.capital ? URBAN_CAPITAL_K : 0)) / (1 + URBAN_TRADE_K + URBAN_CAPITAL_K));
          close(p.urbanPop, Math.min(URBAN_SHARE_MAX * p.population, p.surplusPop * p.mobilization));
          // 都市人口 ≤ 余剰で養える人口（食糧の輸入は数えない）・上限
          expect(p.urbanPop).toBeLessThanOrEqual(p.surplusPop * (1 + 1e-12));
          expect(p.urbanPop).toBeLessThanOrEqual(URBAN_SHARE_MAX * p.population * (1 + 1e-12));
          expect(p.capped).toBe(false); // 26 周目の係数では上限は掛からない（掛かるようになったら fix-report の分布の測定をやり直す）
          // 内訳
          expect(p.parts.base).toBeGreaterThanOrEqual(0);
          expect(p.parts.trade).toBeGreaterThanOrEqual(0);
          expect(p.parts.capital).toBeGreaterThanOrEqual(0);
          close(p.parts.base + p.parts.trade + p.parts.capital, p.urbanPop);
          if (!p.capital && p.traffic === 0 && p.population > 0) plainMax = Math.max(plainMax, p.urbanPop / p.population);
          pop += p.population; U += p.urbanPop; F += p.surplusPop;
        }
        close(u.population, pop);
        close(u.urbanPop, U);
        close(u.surplusPop, F);
        expect(u.urbanPop).toBeLessThanOrEqual(u.surplusPop * (1 + 1e-12));
        close(u.rate, pop > 0 ? U / pop : 0);
        close(u.capitalPopShare, s.population[s.capital[pol.id]] / pop);
        // 国の特色の表示は読み取り関数の値をそのまま使う（表示専用の別計算はない）
        const t = nationTraits(h, pol.id, year)!;
        expect(t.urban.estimate.rate).toBe(u.rate);
        expect(t.urban.label).toBe(`約 ${Math.round(u.rate * 100)}%（推定）`);
        expect(t.urban.facts[0].value).toBe(u.rate);
        rates.push(u.rate);
        if (u.rate === 0) zeroNations.push({ name: pol.name, kind: pol.kind, u });
      }
      // 分布の固定（fix-report §3 の測定）: 中央値は前近代として極端でない範囲、最大は上限に張り付かない、交易も首都もない州は過大にならない
      const m = median(rates);
      expect(m, `${seed} ${year} 中央値`).toBeGreaterThanOrEqual(MEDIAN_RANGE[year][0]);
      expect(m, `${seed} ${year} 中央値`).toBeLessThanOrEqual(MEDIAN_RANGE[year][1]);
      expect(Math.max(...rates), `${seed} ${year} 最大`).toBeLessThan(0.21);
      // 都市化率 0 の国は、余剰のない州（穀作のない遊牧の州）だけの遊牧国家に限る（食糧の輸入は数えない設計。fix-report §2-3）
      for (const z of zeroNations) {
        expect(z.u.noSurplusPopShare, `${seed} ${year} ${z.name}`).toBe(1);
        expect(z.kind, `${seed} ${year} ${z.name}`).toBe('horde');
      }
      zeroCount += zeroNations.length;
      expect(plainMax, `${seed} ${year} 交易も首都もない州`).toBeLessThan(0.085);
    }
    // 26 周目の実測: isekai 2000 ホルトクム・alpha 3000 シンパ・delta 2000 ホイガド・echo 3000 チテミルン（どれも遊牧国家）
    expect(zeroCount, seed).toBe(ZERO_NATIONS[seed]);
  }, 600_000);

  it('境界: 農耕の始まっていない州（余剰なし）と人口 0 の州は 0、交易の項・首都の項は都市人口を増やす向き', () => {
    const h = hist('isekai');
    const year = 2000;
    const s = h.snapshots.find((x) => x.year === year)!;
    const pol = h.polities.find((p) => (s.capital[p.id] ?? -1) >= 0 && [...s.owner].filter((o) => o === p.id).length >= 3)!;
    const cap = s.capital[pol.id];
    const other = [...s.owner.keys()].find((i) => s.owner[i] === pol.id && i !== cap && s.population[i] > 0 && provinceUrban(h, i, year).surplusPop > 0)!;
    const base = provinceUrban(h, other, year);
    expect(base.urbanPop).toBeGreaterThan(0);
    const k = h.snapshots.indexOf(s);
    const withSnap = (patch: (sn: typeof s) => void): History => {
      const sn = { ...s, population: s.population.slice(), capital: s.capital.slice() };
      patch(sn);
      const snaps = h.snapshots.slice();
      snaps[k] = sn;
      return { ...h, snapshots: snaps };
    };
    // 余剰なし: 農耕の始まりの年を消した写し
    const ay = h.agricultureYear.slice();
    ay[other] = NaN;
    const noFarm = provinceUrban({ ...h, agricultureYear: ay }, other, year);
    expect(noFarm.farming).toBe(false);
    expect(noFarm.surplusCoef).toBe(0);
    expect(noFarm.urbanPop).toBe(0);
    // 人口 0
    const zero = provinceUrban(withSnap((sn) => { sn.population[other] = 0; }), other, year);
    expect(zero.urbanPop).toBe(0);
    expect(Number.isFinite(zero.surplusCoef)).toBe(true);
    const zn = nationUrbanization(withSnap((sn) => { for (let i = 0; i < sn.owner.length; i++) if (sn.owner[i] === pol.id) sn.population[i] = 0; }), pol.id, year)!;
    expect(zn.rate).toBe(0);
    expect(zn.capitalPopShare).toBe(0);
    // 人口が養える人口を超えると余剰の係数が下がる（今の人口を養えている割合）
    const crowd = provinceUrban(withSnap((sn) => { sn.population[other] = base.fed * 2; }), other, year);
    // 人口は Float32Array に入るので丸めの分だけ相対誤差を許す
    expect(Math.abs(crowd.surplusCoef - base.grainShare * 0.5)).toBeLessThanOrEqual(1e-6 * base.grainShare);
    // 首都の項: この州を首都にした写しでは都市人口が増え、増えた分は首都の項の内訳
    const asCap = provinceUrban(withSnap((sn) => { sn.capital[pol.id] = other; }), other, year);
    expect(asCap.capital).toBe(true);
    expect(asCap.urbanPop).toBeGreaterThan(base.urbanPop);
    close(asCap.parts.base + asCap.parts.trade, base.urbanPop);
    // 交易の項: 交易の通行量を上げた写しでは都市人口が増える（通行量 1 で動員率 = 首都でない州の最大 (1 + TRADE_K) / (1 + TRADE_K + CAPITAL_K)）
    const trade = h.trade.map((t) => ({ ...t, traffic: t.traffic.slice() }));
    for (const t of trade) t.traffic[other] = 1;
    const hiTr = provinceUrban({ ...h, trade }, other, year);
    expect(hiTr.urbanPop).toBeGreaterThanOrEqual(base.urbanPop);
    close(hiTr.mobilization, (1 + URBAN_TRADE_K) / (1 + URBAN_TRADE_K + URBAN_CAPITAL_K));
    // 動員率は 1 を超えないので、どの州でも都市人口 ≤ 余剰で養える人口
    const both = provinceUrban(withSnap((sn) => { sn.capital[pol.id] = other; }), other, year);
    expect(both.urbanPop).toBeLessThanOrEqual(both.surplusPop);
  });

  it('表示: 推定・根拠・仮置き・首都州の人口の割合との区別が文に出て、本文（ラベル）に小数・係数の語がない', () => {
    const h = hist('isekai');
    for (const year of YEARS) {
      const s = h.snapshots.find((x) => x.year === year)!;
      for (const pol of h.polities) {
        if ((s.capital[pol.id] ?? -1) < 0) continue;
        const t = nationTraits(h, pol.id, year)!;
        const txt = t.urban.chain.join(' ');
        for (const w of ['推定', '余剰', '交易', '首都', '仮置き', '首都州が国の人口に占める割合', '都市化率ではない', '歴史の計算（交易・宗教の成立など）には使っていない']) expect(txt, `${pol.name} ${w}`).toContain(w);
        expect(t.urban.label).not.toMatch(/係数|計算|指数|閾値|[0-9]+\.[0-9]|[<>]/);
        // 説明文（story）は 5 文のまま（都市化率は別の項目で出す）
        expect(t.story.length).toBe(5);
      }
    }
  });
});
