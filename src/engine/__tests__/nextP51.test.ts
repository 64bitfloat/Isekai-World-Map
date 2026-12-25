// 次の作業 51 周目（docs/fix-report.md 次の作業 51 周目）: 灌漑地の塩分（歴史の計算。版 33・乱数版 4）と、50 周目の P2 3 件、監査 C241・C188 の前提。
// 全部の州・全部の記録年の照合は監査 C251〜C259
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NationSoilSalt } from '../../components/SoilSalt';
import { UNMODELED_RECORD_TERMS } from '../claimAudit';
import { droughtTurns } from '../climateShift';
import { buildPhase1, newPhase1 } from '../continentSpec';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_STEP, MAGI_YIELD, simulateHistory, snapshotAt, type History } from '../history';
import { HistorySession, parseSave, saveMismatch } from '../historySession';
import { lossRecords } from '../nationCompare';
import { SL, drynessOf, saltBalance, saltLoss, saltRates, saltStep, tilledShare, type SaltField } from '../salinity';
import { SALT_RULES, nationSalt, nationSaltText, provinceSalt, provinceSaltText, saltFieldsOf, saltLossOf, saltPct, saltWhy } from '../salinityView';
import { provinceUrban } from '../urbanization';
import { middleMean, quantile } from '../warStats';
import { amountText, signedAmount } from '../wealth';
import { generateWorld } from '../world';

let cached: History | undefined;
const isekai = () => (cached ??= simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 })));
const fields = (h: History) => saltFieldsOf(h).flatMap((f, i) => (f ? [{ f, i }] : []));
const alive = (h: History, y: number) => [...snapshotAt(h, y).capital].flatMap((c, i) => (c >= 0 ? [i] : []));
const BAD = /繁栄|衰退|荒廃|崩壊|滅|NaN|Infinity|undefined|null/;

it('歴史の計算が変わったので版 33（次の作業 52 周目で 34。nextP52.test.ts で確かめる）。塩分は乱数を引かないので乱数版は 4 のまま', () => {
  expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(33); expect(HISTORY_RNG_VERSION).toBe(4);
  expect(readFileSync('src/engine/salinity.ts', 'utf8')).not.toMatch(/Rng|Math\.random|\.fork\(|\.next\(/);
});

describe('式', () => {
  const dry = { dry: 1, flood: 0 };
  const run = (f: Pick<SaltField, 'dry' | 'flood'>, tilled: number, drought = 0, from = 0, turns = 60) => { const out = [from]; for (let k = 0; k < turns; k++) out.push(saltStep(out[k], saltRates(f, tilled, drought), HISTORY_STEP)); return out; };
  it('乾きは乾燥度に対して連続で、雨の多い州は 0、灌漑王国の境目 0.5 で半分', () => {
    expect([0, 0.2, 0.5, 0.8, 1].map(drynessOf)).toEqual([0, 0, expect.closeTo(0.5, 12), 1, 1]);
    for (let a = 0; a < 1; a += 0.01) expect(Math.abs(drynessOf(a + 0.01) - drynessOf(a))).toBeLessThan(0.03); // 崖がない
  });
  it('耕し続けると単調に増えて釣り合いで止まる。雨の多い州ではたまらない', () => {
    const v = run(dry, 1), w = run({ dry: 0.5, flood: 0.5 }, 0.8), top = saltBalance(saltRates({ dry: 0.5, flood: 0.5 }, 0.8, 0));
    for (const x of [v, w]) for (let k = 1; k < x.length; k++) expect(x[k]).toBeGreaterThan(x[k - 1]);
    expect(v[30]).toBeCloseTo(1 - Math.exp(-1), 9); expect(Math.max(...v)).toBeLessThan(1); expect(Math.max(...w)).toBeLessThanOrEqual(top);
    expect(Math.max(...run({ dry: 0, flood: 0 }, 1))).toBe(0);
  });
  it('休ませる・太い川・雨で抜け、干ばつの年は抜けにくい', () => {
    const rest = run(dry, 0, 0, 0.8);
    for (let k = 1; k < rest.length; k++) expect(rest[k]).toBeLessThan(rest[k - 1]);
    expect(run(dry, 0, 0.5, 0.8)[10]).toBeGreaterThan(rest[10]);
    expect(run({ dry: 1, flood: 1 }, 1)[30]).toBeLessThan(run(dry, 1)[30]); expect(run({ dry: 0.7, flood: 0 }, 1)[30]).toBeLessThan(run(dry, 1)[30]);
    expect(run(dry, 1, 1, 0.3)[5]).toBeGreaterThan(0.3); // 干ばつの強さが 1 でも、たまる側は止まらない
    expect(saltStep(0.4, saltRates(dry, 0, 1), 10)).toBe(0.4); // 何も動かない年は変わらない
  });
  it('耕す割合: 農耕がなければ 0、前近代に養える人口で 1', () => {
    expect([tilledShare(100, 1000, false), tilledShare(75, 1000, true), tilledShare(150, 1000, true), tilledShare(900, 1000, true), tilledShare(5, 0, true)]).toEqual([0, 0.5, 1, 1, 0]);
  });
  it('効きは農耕の川に頼る分だけ。牧畜の分より下がらず、上限で止まる', () => {
    const c = (farm: number, herd: number, rely: number) => [{ cell: 0, farm, herd, rely }];
    expect(saltLoss(c(100, 0, 1), 0)).toBe(0); expect(saltLoss(c(100, 0, 1), 1)).toBeCloseTo(100 * SL.lossMax, 12);
    expect(saltLoss(c(100, 0, 0.4), 1)).toBeCloseTo(40 * SL.lossMax, 12); expect(saltLoss(c(100, 90, 1), 1)).toBeCloseTo(10, 12);
  });
});

describe('歴史の中の塩分', () => {
  it('前の記録の人口と塩分・その年の干ばつから、同じ値を作り直せる。条件に当たらない州は 0', () => {
    const h = isekai(), T = droughtTurns(h), S = h.snapshots, F = saltFieldsOf(h); let up = 0, down = 0;
    for (let k = 1; k < S.length; k++) for (let i = 0; i < F.length; i++) {
      const v = S[k].salinity[i], was = S[k - 1].salinity[i], f = F[i];
      if (!f) { if (v !== 0) expect(v).toBe(0); continue; }
      if (h.agricultureYear[i] === S[k].year) continue; // 植民で始まった年は、農耕の始まりがこの計算の後になる
      const want = saltStep(was, saltRates(f, tilledShare(S[k - 1].population[i], f.capacity, h.agricultureYear[i] <= S[k].year), T[k].drought[i]), HISTORY_STEP);
      if (Math.abs(v - want) > 1e-6 || !(v >= 0 && v <= 1)) expect(v).toBeCloseTo(want, 6);
      if (v > was) up++; else if (v < was) down++;
    }
    expect(up).toBeGreaterThan(100); expect(down).toBeGreaterThan(100); // 一方向に進むだけではない
  });
  it('塩が効くのは川で灌漑できるマスだけで、水の上限の掛かるマスとは重ならない', () => {
    const h = isekai(), E = h.world.ecology, xs = fields(h).flatMap(({ f }) => f.cells);
    expect(xs.length).toBeGreaterThan(20);
    for (const c of xs) expect([E.irrigable[c.cell], E.waterCeiling[c.cell], E.waterFactor[c.cell], c.farm > c.herd, c.rely > 0 && c.rely <= 1]).toEqual([1, -1, 1, true, true]);
  });
  it('凶作の記録が、塩分で下がった人口の目標と合う（目標に使われている）', () => {
    const h = isekai(), T = droughtTurns(h); let hit = 0;
    for (const { f, i } of fields(h)) for (let k = 1; k < h.snapshots.length; k++) {
      if (saltLossOf(h, i, h.snapshots[k].year) > 0.02 * f.capacity && T[k].drought[i] > 0.25) hit++;
    }
    expect(hit).toBeGreaterThan(0);
    expect(readFileSync('src/engine/history.ts', 'utf8')).toContain('const target = capacity * (farming ?');
  });
  it('都市化率の推定の「養える人口」も、同じ分だけ下がる', () => {
    const h = isekai(), { i } = fields(h).sort((a, b) => saltLossOf(h, b.i, 3000) - saltLossOf(h, a.i, 3000))[0], u = provinceUrban(h, i, 3000);
    expect(u.saltLoss).toBeGreaterThan(0); expect(u.fed / ((u.capacity - u.saltLoss) * u.farmFrac * (1 + MAGI_YIELD * u.magi))).toBeCloseTo(1, 9);
  });
  it('止めると塩分はどこにもなく、版 30 の計算でも 0', () => {
    const h = simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }), { salinity: false });
    expect(h.snapshots.every((s) => s.salinity.every((v) => v === 0))).toBe(true);
    expect(nationSaltText(nationSalt(h, alive(h, 3000)[0], 3000)!)).not.toMatch(BAD);
  });
});

it('保存: 選択の再生で同じ塩分になる。塩分そのものは保存に書かない。版 32 の保存は読めて、版の違いを示す', () => {
  const spec = newPhase1({ seed: 'isekai', terrainVersion: 3 }), world = buildPhase1(spec), s = new HistorySession(world, spec);
  s.advance({ untilYear: 900 }, { auto: true });
  const raw = JSON.stringify(s.save()), save = parseSave(JSON.parse(raw))!, again = HistorySession.restore(world, save), look = (x: HistorySession) => x.history!.snapshots.map((q) => [[...q.salinity], [...q.population]]);
  expect(raw).not.toContain('salinity');
  expect([saveMismatch(save), save.engine]).toEqual([null, HISTORY_ENGINE_VERSION]);
  expect(look(again)).toEqual(look(s)); expect(s.history!.snapshots.at(-1)!.salinity.some((v) => v > 0)).toBe(true);
  expect(saveMismatch(parseSave({ ...save, engine: 32 })!)).toContain(`保存時 32 → 今 ${HISTORY_ENGINE_VERSION}`);
});

describe('表示', () => {
  it('国の欄に、対象の区画・塩分・収容力の減り・きまりが出る。当たる区画のない国は、その旨を出す', () => {
    const h = isekai(); let some = 0, none = 0;
    for (const id of alive(h, 3000)) {
      const c = nationSalt(h, id, 3000)!, t = renderToStaticMarkup(createElement(NationSoilSalt, { h, id, year: 3000 })).replace(/<[^>]+>/g, '');
      expect(t).not.toMatch(BAD); expect(t).not.toMatch(/州(?!都)/); expect(t).not.toMatch(UNMODELED_RECORD_TERMS); expect(t).toContain('係数はすべて仮置き');
      if (c.list.length) { some++; expect(c.loss).toBeCloseTo(c.list.reduce((a, x) => a + saltLossOf(h, x.province, 3000), 0), 3); expect(t).toContain(saltPct(c.list[0].salt)); } else { none++; expect(t).toContain('当たる区画がない'); }
    }
    expect(some).toBeGreaterThan(0); expect(none).toBeGreaterThan(0);
  });
  it('文は値を並べるだけで、国の盛衰の原因とは書かない。0 でない小さい値を 0 と書かない', () => {
    const h = isekai(), xs = fields(h).flatMap(({ i }) => [500, 1000, 3000].map((y) => provinceSalt(h, i, y)!));
    for (const x of xs) for (const t of [provinceSaltText(x), saltWhy(x)]) { expect(t).not.toMatch(BAD); expect(t).not.toMatch(/0\.0%|のため衰|が原因/); }
    for (const t of SALT_RULES) expect(t).not.toMatch(BAD);
    expect([0, 0.0004, 0.001, 0.256].map(saltPct)).toEqual(['0%', '0.1% 未満', '0.1%', '25.6%']);
  });
});

describe('50 周目の P2', () => {
  it('P2-1: 計算値の欄の値だけで、戦費の大きさを検算できる。守りきった国では兵力比が逆数になる', () => {
    const h = isekai(); let atk = 0, def = 0;
    for (const e of h.events) if (e.warCost) {
      const v = (l: string) => e.facts!.find((f) => f.label.startsWith(l))!.value, r = v('戦費: 勝った側 / 負けた側の兵力比'), local = v('局地的な兵力比（攻撃側 / 防衛側。');
      const size = (2 / (1 + r * r)) * Math.min(1, v('戦費: 負けた側 / 勝った側の人口比')) * (1 + Math.min(2, v('戦費: 勝った側の首都から争った州までの日数 / 統治の到達範囲'))) * (1 + v('戦費: 勝った側の疲弊'));
      expect(size / v('戦費: 費用の大きさ')).toBeCloseTo(1, 9); expect(r).toBeCloseTo(e.success ? local : 1 / local, 9);
      if (e.success) atk++; else def++;
    }
    expect(Math.min(atk, def)).toBeGreaterThan(0);
  });
  it('P2-2: 0 でない小さい額を 0 と区別する。向きも残す', () => {
    expect([amountText(0, 2), amountText(0.0027, 2), amountText(0.005, 2), amountText(1.234, 2)]).toEqual(['0.00', '0.01 未満', '0.01', '1.23']);
    expect([0, -0, 0.0027, -0.00271784, -0.5, 0.5].map((v) => signedAmount(v, 2))).toEqual(['±0.00', '±0.00', '+（0.01 未満）', '−（0.01 未満）', '−0.50', '+0.50']);
    expect([signedAmount(0.001, 2, ' pt'), signedAmount(-1, 2, ' pt')]).toEqual(['+（0.01 pt 未満）', '−1.00 pt']);
    expect(readFileSync('src/components/NationCompare.tsx', 'utf8')).toContain('signedAmount as signed');
    expect(readFileSync('src/engine/wealth.ts', 'utf8')).not.toMatch(/富 [+−]\$\{/); // 因果の説明も同じ関数を通す
  });
  it('P2-3: 偶数個では、分位点の中央と、中央 2 つの平均が違う', () => {
    const v = [6, 1, 5, 2, 4, 3];
    expect([quantile(v, 0.5), middleMean(v), middleMean([3, 1, 2]), middleMean([])]).toEqual([3, 3.5, 2, NaN]);
  });
});

it('監査 C188 の前提: 人の住まない国が領土を失った記録では、人口の割合を 0 とする', () => {
  // 50 周目の監査の bravo 2540 年に当たる形を、記録の人口を 0 にして作る
  const h = isekai(), e = h.events.find((x) => x.outcome?.how === 'war' && x.outcome.gained.length && lossRecords(h, x.outcome.loser, 3000).some((r) => r.year === x.year && r.before))!, id = e.outcome!.loser;
  const fake = { ...h, snapshots: h.snapshots.map((s) => (s.year === e.year - HISTORY_STEP ? { ...s, population: s.population.map((v, i) => (s.owner[i] === id ? 0 : v)) } : s)) } as History, r = lossRecords(fake, id, 3000).find((x) => x.year === e.year)!;
  expect([r.popShare, ...r.places.map((p) => p.popShare)].every((v) => v === 0)).toBe(true);
});
