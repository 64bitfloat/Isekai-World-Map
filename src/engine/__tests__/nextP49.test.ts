// 次の作業 49 周目（docs/fix-report.md 次の作業 49 周目）: 魔石の国際売買（歴史の計算。版 31・乱数版 4）と、48 周目の P2-1（中央値）。
// 全部の国・全部の記録年の収支、敵対国への販売 0 件、配分の解き直しは監査 C231〜C242。幅 375 px と広い画面での見え方は、ブラウザで確かめた（fix-report）
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CrystalSpreadBody, NationCrystalBalance } from '../../components/CrystalBalance';
import { UNMODELED_RECORD_TERMS } from '../claimAudit';
import { CB_KEEP_YEARS, CB_MARKET_DEFS, CB_RULES, UNSOLD_NAME, crystalBalance, crystalMarket, crystalSpread, lackOf, medianOf, peaceNeed, tradeText } from '../crystalBalance';
import { CT, crystalPairs, crystalWalk, lossShare, settleCrystal, type CrystalRoads } from '../crystalTrade';
import { CRYSTAL_GOOD, goodShare } from '../goodsShare';
import { crystalSupplyOf } from '../crystalDepletion';
import { CRYSTAL_ACCUM_YEARS, CRYSTAL_DEMAND, CRYSTAL_SOLID, HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, MINE_CAPACITY, MIL_DEMAND, simulateHistory, snapshotAt, type History } from '../history';
import { HistorySession, parseSave, saveMismatch } from '../historySession';
import { buildPhase1, newPhase1 } from '../continentSpec';
import { TS, warYears } from '../techSpread';
import { RT, netOf } from '../tradeRoutes';
import { explainWealth } from '../wealth';
import { generateWorld } from '../world';

let cached: History | undefined;
const isekai = () => (cached ??= simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 })));
let cached30: History | undefined;
const old30 = () => (cached30 ??= simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }), { crystalV30: true }));
const alive = (h: History, y: number) => [...snapshotAt(h, y).capital].flatMap((c, i) => (c >= 0 ? [i] : []));

it('歴史の計算が変わったので版 31 以上。乱数の引き方は変えていないので乱数版は 4 のまま', () => {
  expect([HISTORY_ENGINE_VERSION >= 31, HISTORY_RNG_VERSION]).toEqual([true, 4]); // 次の作業 50 周目で 32（nextP50.test.ts で確かめる）
  expect(readFileSync('src/engine/crystalTrade.ts', 'utf8')).not.toMatch(/Rng|Math\.random|\.fork\(/);
  expect(isekai().engineVersion).toBe(HISTORY_ENGINE_VERSION);
});

describe('決め方（小さな網）', () => {
  // 州 0（国 0）— 1（国 1）— 2（国 2）— 3（国 3）、国 0 と 3 は遠回り 4（国 4）でもつながる
  const edge = (xs: [number, number, number][], n: number) => { const next: { to: number; days: number }[][] = Array.from({ length: n }, () => []); for (const [a, b, d] of xs) { next[a].push({ to: b, days: d }); next[b].push({ to: a, days: d }); } return next; };
  const foes = (...xs: [number, number][]) => { const m = new Map<number, Set<number>>(); for (const [a, b] of [...xs, ...xs.map(([a, b]) => [b, a])]) (m.get(a) ?? m.set(a, new Set()).get(a)!).add(b); return m; };
  const net = (f: Map<number, Set<number>> = new Map()): CrystalRoads => ({ owner: [0, 1, 2, 3, 4], next: edge([[0, 1, 10], [1, 2, 10], [2, 3, 10], [0, 4, 50], [4, 3, 50]], 5), foes: f });
  it('最短の道と日数。遠すぎる国へは届かない', () => {
    expect([...crystalWalk(net(), 0, new Set())].map(([o, x]) => [o, x.days])).toEqual([[1, 10], [2, 20], [3, 30], [4, 50]]);
    expect(crystalWalk(net(), 0, new Set(), 25).has(3)).toBe(false);
  });
  it('敵には売らず、売る国の敵も買う国の敵も、その領内を通らない', () => {
    const days = (f: Map<number, Set<number>>) => crystalPairs(net(f), [0], [3])[0]?.days;
    expect(days(new Map())).toBe(30);
    expect(days(foes([0, 1]))).toBe(100); expect(days(foes([3, 2]))).toBe(100);
    expect(days(foes([0, 3]))).toBeUndefined(); expect(days(foes([0, 1], [3, 4]))).toBeUndefined();
    expect(crystalPairs(net(foes([0, 3])), [0], [3], CT, false)[0].days).toBe(30);
  });
  it('近い順に、残り・不足・払える分の最小で決める。同じ魔石を二度売らない', () => {
    const pairs = [{ from: 0, to: 2, days: 20 }, { from: 0, to: 1, days: 10 }, { from: 5, to: 2, days: 20 }], rich = 1e9;
    const ds = settleCrystal([{ id: 0, offer: 100 }, { id: 5, offer: 100 }], [{ id: 1, lack: 60, purse: rich }, { id: 2, lack: 60, purse: rich }], pairs, 1, 10);
    expect(ds.map((d) => [d.from, d.to])).toEqual([[0, 1], [0, 2], [5, 2]]);
    expect(ds[0].sent - ds[0].lost).toBeCloseTo(60, 9); expect(ds[0].sent + ds[1].sent).toBeCloseTo(100, 9);
    expect(ds[1].sent - ds[1].lost + ds[2].sent - ds[2].lost).toBeCloseTo(60, 9);
    for (const d of ds) { expect(d.lost).toBeCloseTo(d.sent * lossShare(d.days), 12); expect(d.pay).toBeCloseTo(d.sent / 10, 12); }
    const poor = settleCrystal([{ id: 0, offer: 100 }], [{ id: 1, lack: 60, purse: 2 }], pairs.slice(1, 2), 1, 10);
    expect([poor.length, poor[0].sent, poor[0].pay]).toEqual([1, 20, 2]);
    expect(settleCrystal([{ id: 0, offer: 100 }], [{ id: 1, lack: 60, purse: 0 }], pairs.slice(1, 2), 1, 10)).toEqual([]);
  });
  it('遠いほど失われる割合が増え、0 以上 1 未満', () => {
    const xs = [0, 10, 100, 400].map((d) => lossShare(d));
    expect(xs[0]).toBe(0); for (let k = 1; k < 4; k++) expect(xs[k]).toBeGreaterThan(xs[k - 1]); expect(xs[3]).toBeLessThan(1);
  });
  it('敵とみなす年数と日数の上限は、ほかの計算と同じ値', () => {
    expect(CT.hostileYears).toBe(TS.hostileYears); expect(CB_KEEP_YEARS).toBe(CT.keepYears);
    expect(readFileSync('src/engine/history.ts', 'utf8')).toContain(`const TRADE_MAX_DAYS = ${CT.maxDays};`);
  });
});

describe('歴史の中の売買', () => {
  it('世界の収支が閉じる: 損耗は消えずに項として残る', () => {
    let deals = 0;
    for (const s of isekai().snapshots) {
      const L = s.crystalLedger; deals += s.crystalDeals.length;
      expect(Math.abs(L.reserve - (L.mined - L.usedInd - L.usedMil - L.lost))).toBeLessThanOrEqual(1e-10 * Math.max(L.mined, 1e-9));
      expect(Math.abs(L.initial + L.supplied - L.stock - L.reserve - L.usedInd - L.usedMil - L.lost)).toBeLessThanOrEqual(1e-6 * L.initial);
    }
    const L = isekai().snapshots.at(-1)!.crystalLedger;
    expect(deals).toBeGreaterThan(100); expect(L.lost).toBeGreaterThan(0); expect(L.lost).toBeLessThan(L.traded);
  });
  it('買うのは不足の分まで・売る国は 10 年分を残す・敵に売らない・日数は交易の道の計算と一致', () => {
    const h = isekai(), wars = warYears(h); let seen = 0;
    h.snapshots.forEach((s, k) => {
      if (k % 5 || !s.crystalDeals.length) return;
      const q = h.snapshots[k - 1], net = netOf(h, q, { ...RT, water: 1 });
      for (const d of s.crystalDeals) {
        seen++;
        const ys = wars.get(`${Math.min(d.from, d.to)}:${Math.max(d.from, d.to)}`) ?? [];
        expect(ys.some((y) => y <= q.year && y > q.year - CT.hostileYears)).toBe(false);
        const avoid = new Set([...net.foes.get(d.from)!, ...net.foes.get(d.to)!]);
        expect(net.walk(d.from, avoid).days.get(d.to)).toBeCloseTo(d.days, 9);
        expect(d.pay).toBeLessThanOrEqual(CT.budget * q.wealth[d.to] * (1 + 1e-6));
        const a = crystalBalance(h, d.from, s.year), b = crystalBalance(h, d.to, s.year);
        if (a) { expect(lackOf(a)).toBe(0); expect(a.end - a.captured + a.useWar).toBeGreaterThanOrEqual( /* 版 32（50 周目）: 売買の後に勝った戦争で使う分は、売る時の線には入らない */CT.keepYears * peaceNeed(a) * (1 - 1e-5)); expect(a.exported).toBeLessThanOrEqual(a.offer * (1 + 1e-6)); expect(a.imported).toBe(0); }
        if (b) { expect(b.imported).toBeLessThanOrEqual((b.needInd + b.needMil - b.start - b.mined) * (1 + 1e-4)); expect(b.end).toBeLessThanOrEqual(b.captured * (1 + 1e-6) + 1e-6 * b.needInd); expect(b.exported).toBe(0); }
      }
    });
    expect(seen).toBeGreaterThan(20);
  });
  it('対価は富に入る。富 = 交易 + 魔導産業 + 魔石の売買の収支 − 統合の途中で届かない分 − 戦費（版 32 の 2 項）で、負にならない', () => {
    const h = isekai(); let plus = 0, minus = 0;
    for (const s of h.snapshots) for (const id of alive(h, s.year)) {
      expect(s.wealth[id]).toBeCloseTo(s.tradeWealth[id] + s.magiWealth[id] + s.crystalIncome[id] - s.integrationLoss[id] - s.warSpend[id], 4); expect(s.wealth[id]).toBeGreaterThanOrEqual(0);
      if (s.crystalIncome[id] > 0.01) { plus++; if (plus < 5) expect(explainWealth(h, id, s.year)!.chain.join('')).toContain('魔石を売った対価'); }
      if (s.crystalIncome[id] < -0.01) { minus++; if (minus < 5) expect(explainWealth(h, id, s.year)!.chain.join('')).toContain('魔石を買った対価'); }
    }
    expect(plus).toBeGreaterThan(0); expect(minus).toBeGreaterThan(0);
  });
  it('売買を計算しない設定では、売買・損耗・対価がどれも 0', () => {
    const h = simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }), { crystalTrade: false }), L = h.snapshots.at(-1)!.crystalLedger;
    expect(h.snapshots.every((s) => s.crystalDeals.length === 0 && s.crystalIncome.every((v) => v === 0))).toBe(true);
    expect([L.traded, L.lost]).toEqual([0, 0]);
  });
  it('保存: 版 30 の保存は読めて、版の違いを示す。選択の再生で同じ売買になる', () => {
    const spec = newPhase1({ seed: 'isekai', terrainVersion: 3 }), world = buildPhase1(spec), s = new HistorySession(world, spec);
    s.advance({ untilYear: 600 }, { auto: true });
    const save = parseSave(JSON.parse(JSON.stringify(s.save())))!, again = HistorySession.restore(world, save);
    expect(saveMismatch(save)).toBeNull(); expect(save.engine).toBe(HISTORY_ENGINE_VERSION);
    expect(again.history!.snapshots.map((x) => x.crystalDeals)).toEqual(s.history!.snapshots.map((x) => x.crystalDeals));
    expect(s.history!.snapshots.some((x) => x.crystalDeals.length > 0)).toBe(true);
    expect(saveMismatch(parseSave({ ...save, engine: 30 })!)).toContain(`保存時 30 → 今 ${HISTORY_ENGINE_VERSION}`);
  });
});

describe('表示', () => {
  const pick = (h: History, way: 'from' | 'to') => { for (const s of h.snapshots) for (const d of s.crystalDeals) if (s.capital[d.from] >= 0 && s.capital[d.to] >= 0) return { year: s.year, id: d[way], other: d[way === 'from' ? 'to' : 'from'] }; throw new Error('売買がない'); };
  it('国の収支に、輸入・輸出の行と相手の表が出る', () => {
    const h = isekai();
    for (const way of ['from', 'to'] as const) {
      const x = pick(h, way), html = renderToStaticMarkup(createElement(NationCrystalBalance, { h, id: x.id, year: x.year }));
      for (const q of ['輸入（届いた量）', '輸出（送り出した量）', way === 'from' ? '売った: ' : '買った: ', h.polities[x.other].name, '送り出し', '届いた', '対価', '100 万人分']) expect(html).toContain(q);
      expect(html).not.toMatch(/NaN|Infinity|undefined/);
      const t = tradeText(crystalBalance(h, x.id, x.year)!); expect(t.note).toContain('対価は 1 年あたり富');
    }
  });
  it('統計: 世界の売買の合計が記録と合い、売れ残りの理由の合計が残りと合う', () => {
    const h = isekai();
    for (const y of [1000, 2000, 3000]) {
      const s = snapshotAt(h, y), m = crystalMarket(h, y), left = Object.values(m.unsold).reduce((a, b) => a + b, 0);
      expect(m.sent).toBeCloseTo(s.crystalDeals.reduce((a, d) => a + d.sent, 0), 12); expect(m.sent - m.lost).toBeCloseTo(m.got, 12);
      expect(Math.abs(m.offer - m.sent - left)).toBeLessThanOrEqual(1e-5 * m.offer);
      const html = renderToStaticMarkup(createElement(CrystalSpreadBody, { h, year: y }));
      for (const q of ['この 10 年の売買', '売りに出した量', '売買の前の不足に対する割合', '売買の後に残った余りと不足']) expect(html).toContain(q);
    }
  });
  it('文に、評価の語や計算していない出来事を書かない', () => {
    for (const q of [...CB_RULES, ...CB_MARKET_DEFS, ...Object.values(UNSOLD_NAME)]) { expect(q).not.toMatch(/繁栄|衰退|停滞|依存|禁輸|NaN|undefined/); expect(q).not.toMatch(UNMODELED_RECORD_TERMS); }
    expect(CB_RULES.join('')).toContain('不足の分まで'); expect(CB_RULES.join('')).toContain('値段は動かない');
    expect(peaceNeed({ people: 1e6 } as Parameters<typeof peaceNeed>[0])).toBeCloseTo((CRYSTAL_DEMAND + MIL_DEMAND) * 1e6, 18);
  });
  it('特産の魔石: 輸出は送り出した量のうち、その期間に掘った分まで', () => {
    const h = isekai(); let out = 0;
    for (let y = 100; y <= 3000; y += 100) for (const d of snapshotAt(h, y).crystalDeals) {
      const g = goodShare(h, d.from, y, CRYSTAL_GOOD); if (!g) continue;
      const s = snapshotAt(h, y), sent = s.crystalDeals.reduce((a, x) => a + (x.from === d.from ? x.sent : 0), 0) / 10;
      expect(g.exported).toBeCloseTo(Math.min(s.crystalMined[d.from], sent), 12); expect(g.used + g.exported).toBeCloseTo(g.made, 12); if (g.exported > 0) out++;
    }
    expect(out).toBeGreaterThan(0);
  });
});

describe('48 周目の P2-1: 運ぶ日数の中央値', () => {
  it('奇数件は中央、偶数件は中央の 2 つの平均。並びによらない', () => {
    expect([medianOf([]), medianOf([7]), medianOf([4, 2]), medianOf([9, 1, 5]), medianOf([40, 10, 30, 20])]).toEqual([null, 7, 3, 5, 25]);
  });
  it('画面の中央値も同じ関数の値', () => {
    const h = isekai(); let even = 0;
    for (let y = 200; y <= 3000; y += 50) {
      const days = crystalSpread(h, y).rows.flatMap((r) => (r.days === null ? [] : [r.days]));
      if (!days.length || days.length % 2) continue;
      even++; expect(renderToStaticMarkup(createElement(CrystalSpreadBody, { h, year: y }))).toContain(`最も近い余る国への運ぶ手間</dt><dd class="text-right text-slate-200">中央値 ${Math.round(medianOf(days)!)} 日`);
      if (even === 3) break;
    }
    expect(even).toBe(3);
  });
});

describe('服属した国の備蓄', () => {
  it('領土とともに勝者へ移り、量が出来事に残る。消えた国に残る備蓄はない', () => {
    const h = isekai(), subs = h.events.filter((e) => e.outcome?.how === 'submit');
    expect(subs.length).toBeGreaterThan(0); expect(subs.every((e) => typeof e.capturedReserve === 'number' && e.capturedReserve >= 0)).toBe(true);
    expect(subs.some((e) => e.capturedReserve! > 0)).toBe(true);
    for (const s of h.snapshots) expect(Math.abs(s.crystalLedger.reserve - s.crystalReserve.reduce((a, v) => a + v, 0))).toBeLessThanOrEqual(1e-6 * s.crystalLedger.reserve + 1e-15);
    const all = h.events.reduce((a, e) => a + (e.capturedReserve ?? 0), 0), led = h.snapshots.at(-1)!.crystalLedger.captured;
    expect(Math.abs(all - led)).toBeLessThanOrEqual(1e-9 * led);
    const e = subs.find((x) => x.capturedReserve! > 0 && snapshotAt(h, x.year).capital[x.outcome!.winner] >= 0)!, b = crystalBalance(h, e.outcome!.winner, e.year)!;
    expect(b.captured).toBeGreaterThanOrEqual(e.capturedReserve!);
    expect(renderToStaticMarkup(createElement(NationCrystalBalance, { h, id: e.outcome!.winner, year: e.year }))).toContain('滅ぼした国・服属した国の備蓄');
  });
});

describe('魔石の生成: ゆっくり作られ、消費の方がずっと速い', () => {
  const ore = (h: History, y: number) => h.map.provinces.reduce((a, p, i) => a + (p.resources.includes('manaCrystal') ? snapshotAt(h, y).crystalStock[i] : 0), 0);
  const made = (h: History) => crystalSupplyOf(h).reduce((a, v, i) => a + (h.map.provinces[i].resources.includes('manaCrystal') ? v : 0), 0);
  it('初めの在庫は版 30 と同じで、3000 年の生成は初めの在庫の 0.5%', () => {
    expect(CRYSTAL_SOLID * CRYSTAL_ACCUM_YEARS).toBeCloseTo(3000, 9); expect(3000 / CRYSTAL_ACCUM_YEARS).toBeCloseTo(0.005, 12);
    expect([CRYSTAL_DEMAND, MIL_DEMAND, MINE_CAPACITY]).toEqual([3.5e-12, 0.5 * 3.5e-12, 3 * 3.5e-12]); // 需要・採掘の係数は変えない
    const h = isekai(), old = old30();
    expect(h.snapshots[0].crystalLedger.initial / old.snapshots[0].crystalLedger.initial).toBeCloseTo(1, 6);
  });
  it('1000 年以降、鉱床の在庫は減り続け、生成は採掘の 1 割に届かない。版 30 では 3000 年の在庫が初めより多かった', () => {
    const h = isekai(), grow = made(h) * 500;
    for (let y = 1500; y <= 3000; y += 500) { expect(ore(h, y)).toBeLessThan(ore(h, y - 500)); expect(grow).toBeLessThan(0.1 * (snapshotAt(h, y).crystalLedger.mined - snapshotAt(h, y - 500).crystalLedger.mined)); }
    expect(ore(h, 3000)).toBeLessThan(0.6 * ore(h, 0)); expect(ore(old30(), 3000)).toBeGreaterThan(ore(old30(), 0));
  });
});
