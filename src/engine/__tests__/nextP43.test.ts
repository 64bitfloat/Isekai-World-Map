// 次の作業 43 周目（docs/fix-report.md 次の作業 43 周目）: 年代間比較（表示だけ。歴史・乱数・保存は変えない）。
//  1. 二つの年の比較  2. 人口の変化の分解  3. 首都・主要な区画を失った前後  4. 遷都の新旧と地図  5. 一覧から選ぶと、どの幅でも詳細が出る（42 周目の P2）
// 値の全数の照合は監査 C186〜C193。地図の印・幅は、ブラウザで確かめた（fix-report）
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, politiesAt, simulateHistory, snapshotAt, type History } from '../history';
import { capitalInfo, capitalMoves } from '../capitals';
import { UNMODELED_RECORD_TERMS } from '../claimAudit';
import { NC, adminReach, capitalChanges, capitalPairLit, comparePresets, defaultCompare, lossRecords, nationSide, popSplit, splitGap, splitText } from '../nationCompare';
import { CompareSummary, NationCompare } from '../../components/NationCompare';
import { NationPopup } from '../../components/NationPopup';
import { NARROW_QUERY } from '../../components/ui';
import { useWorldStore } from '../../store/useWorldStore';

let cached: History | undefined;
// 実例・分布を固定した試験なので、次の作業 49 周目より前の魔石の計算（crystalV30。版 30 と同じ歴史）で読む。版 31 の歴史は監査（6 シード）で確かめる
const isekai = () => (cached ??= simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }), { crystalV30: true }));
const idOf = (name: string) => isekai().polities.find((p) => p.name === name)!.id;
const html = (el: ReactElement, st: Record<string, unknown> = {}, width = 1300) => {
  vi.stubGlobal('window', { matchMedia: (q: string) => ({ matches: q === NARROW_QUERY && width < 640 }) });
  const init = useWorldStore.getInitialState() as unknown as Record<string, unknown>, keep = { ...init };
  Object.assign(init, { history: isekai(), world: isekai().world, phase: 2, year: 3000, ...st });
  try { return renderToStaticMarkup(el); } finally { Object.assign(init, keep); vi.unstubAllGlobals(); }
};
const text = (s: string) => s.replace(/<[^>]+>/g, '');
const compare = (id: number, year: number, initial?: number) => html(createElement(NationCompare, { h: isekai(), id, year, initial }));
const start = { ...useWorldStore.getState() };
afterEach(() => useWorldStore.setState(start, true));

it('表示だけの変更なので、版 30・乱数版 4 のまま。読み取りは記録を書き換えない', () => {
  expect([HISTORY_ENGINE_VERSION >= 30, HISTORY_RNG_VERSION]).toEqual([true, 4]);
  const h = isekai(), id = idOf('リパッタンナードゥ'), sum = () => JSON.stringify([h.snapshots.map((s) => [...s.owner].reduce((a, b, i) => a + b * i, 0) + [...s.population].reduce((a, b) => a + b, 0)), h.events.length]);
  const was = sum();
  lossRecords(h, id, 3000); capitalChanges(h, id, 3000); popSplit(h, id, 2900, 3000); comparePresets(h, id, 3000);
  expect(sum()).toBe(was);
});

describe('比べる年', () => {
  it('既定: 存続中は 100 年前、建国がそれより後なら建国年、成立前は建国年、滅亡後は滅亡の直前', () => {
    const h = isekai(), big = idOf('スンビル'), young = h.polities.find((p) => p.founded > 2900 && p.founded < 3000 && p.fell === null)!, gone = h.polities.find((p) => p.fell !== null && p.fell - p.founded > 200)!;
    expect(defaultCompare(h, big, 3000)).toMatchObject({ key: 'back', year: 2900 });
    expect(defaultCompare(h, young.id, 3000)).toMatchObject({ key: 'founded', year: young.founded });
    expect(defaultCompare(h, big, 1000)).toMatchObject({ key: 'founded', year: 2080 });
    expect(defaultCompare(h, gone.id, 3000)).toMatchObject({ key: 'last', year: gone.fell! - 10 });
  });
  it('候補は記録のある年だけで、表示する年と同じ年は選べない。最盛期は人間の人口が最も多い年', () => {
    const h = isekai(), id = idOf('クパリト'), ps = comparePresets(h, id, 3000), peak = ps.find((p) => p.key === 'peak')!;
    const most = Math.max(...h.snapshots.map((s) => nationSide(h, id, s.year).human));
    expect(peak.year === null ? 3000 : peak.year).toBe(h.snapshots.find((s) => nationSide(h, id, s.year).human === most)!.year);
    expect(comparePresets(h, id, 630).find((p) => p.key === 'founded')!.year).toBeNull();
    expect(comparePresets(h, id, 50).find((p) => p.key === 'back')!.year).toBeNull();
  });
});

describe('人口の変化の分解', () => {
  it('三つの和は総変化と一致し、順を入れ替えても同じ。成立前からの差は、すべて取得で加わった分になる', () => {
    const h = isekai();
    for (const { id } of politiesAt(h, 3000)) for (const y of [2000, 2900, 2990]) {
      const s = popSplit(h, id, y, 3000);
      for (const p of [s.human, s.demon, s.total]) expect(Math.abs(splitGap(p))).toBeLessThan(1e-6 * Math.max(1, Math.abs(p.gained), Math.abs(p.change)));
      expect(s.both.length + s.gained.length).toBe(nationSide(h, id, 3000).provinces);
      expect(popSplit(h, id, 3000, y)).toEqual(s);
    }
    const id = idOf('スンビル'), s = popSplit(h, id, 2070, 2080);
    expect([s.total.same, s.total.lost, s.both.length]).toEqual([0, 0, 0]); expect(s.total.gained).toBeCloseTo(s.total.change, 3);
  });
  it('表示: 同じ単位で丸め、足した数が合わないときだけ「丸めのため」と書く', () => {
    expect(splitText({ same: 2_004_000, gained: 1_004_000, lost: -4_000, change: 3_004_000 })).toMatchObject({ unit: '百万人', same: '+2.00', gained: '+1.00', lost: '±0', change: '+3.00', exact: true });
    const t = splitText({ same: 1_004_900, gained: 1_004_900, lost: 0, change: 2_009_800 });
    expect(t).toMatchObject({ sum: '+2.00', change: '+2.01', exact: false }); expect(t.note).toContain('丸めのため');
    expect(splitText({ same: -12_300, gained: 0, lost: -45_600, change: -57_900 })).toMatchObject({ unit: '万人', same: '−1.2', lost: '−4.6', change: '−5.8' });
  });
});

describe('首都・主要な区画を失った前後', () => {
  it('リパッタンナードゥの 2990 年: 首都と交易の 38% を失い、富は 1.73 → 1.07。3000 年は交易網の引き直しの年と書く', () => {
    const h = isekai(), id = idOf('リパッタンナードゥ'), [b, a] = lossRecords(h, id, 3000);
    expect([a.year, b.year, a.redraw, b.redraw]).toEqual([2990, 3000, false, true]);
    expect(a.places[0]).toMatchObject({ capital: true, rank: 1, coastal: true, riverMouth: false });
    expect(a.tradeShare).toBeCloseTo(0.383, 3); expect(a.before!.wealth).toBeCloseTo(1.735, 3); expect(a.after!.wealth).toBeCloseTo(1.069, 3);
    expect(h.events[a.places[0].event!].moves!.some((m) => m.p === a.places[0].province && m.from === id)).toBe(true);
    expect(lossRecords(h, id, 2980).some((x) => x.year > 2980)).toBe(false);
    const t = text(compare(id, 3000));
    expect(t).toContain('首都・主要な区画を失った前後（2 回）'); expect(t).toContain('3000 年は交易網を引き直した年なので'); expect(t).toContain('2990 年の持ち主');
  });
  it('統治の到達範囲は、同じターンの戦争の記録にある防衛側の到達範囲と一致する', () => {
    const h = isekai(), base = (y: number) => { const t = y / 3000; return 40 + 80 * t * t * (3 - 2 * t); };
    let n = 0;
    for (const e of h.events) {
      const R = e.facts?.find((f) => f.label === '兵力比の入力: 防衛側の到達範囲')?.value;
      if (R === undefined || e.year < 10) continue;
      const q = adminReach(h, e.roles!.defender, e.year - 10); if (!q) continue;
      expect((q.reach / base(e.year - 10)) * base(e.year)).toBeCloseTo(R, 3); n++;
    }
    expect(n).toBeGreaterThan(500);
  });
  it('失ったことのない国は「ない」と書き、滅んだ国は後の値がないと書く', () => {
    const h = isekai(), calm = politiesAt(h, 3000).find((p) => lossRecords(h, p.id, 3000).length === 0)!.id, gone = h.polities.find((p) => p.fell !== null && p.fell - p.founded > 100 && lossRecords(h, p.id, 3000)[0]?.after === null)!;
    expect(compare(calm, 3000)).toContain('loss-none');
    expect(text(compare(gone.id, 3000))).toContain('この年に滅んだので、後の値はない');
  });
});

describe('遷都の新旧と地図', () => {
  const sre = () => idOf('スレイランド');
  it('首都の欄と同じ記録を使い、比べる値は遷都の前の記録', () => {
    const h = isekai(), [c] = capitalChanges(h, sre(), 3000);
    expect(c.move).toEqual(capitalMoves(h, sre(), 3000).moves[0]); expect(c.move).toMatchObject({ year: 2650, cause: 'chosen' });
    expect(capitalInfo(h, sre(), 3000)!.moves.map((m) => [m.year, m.from, m.to])).toEqual([[2650, c.from.province, c.to.province]]);
    expect(c.base).toBe(2640); expect(c.from.population).toBe(snapshotAt(h, 2640).population[c.move.from]);
    expect(snapshotAt(h, 2640).capital[sre()]).toBe(c.move.from); expect(snapshotAt(h, 2650).capital[sre()]).toBe(c.move.to);
    const t = compare(sre(), 3000);
    expect(t).toContain('新旧を地図で見る'); expect(text(t)).toContain('自ら移した遷都');
    expect(compare(idOf('スンビル'), 3000)).toContain('capital-none');
  });
  it('地図の印: 両方を灯して中点へ動かす。遷都より前の年・ほかの国・やり直した歴史では消える', () => {
    const h = isekai(), { from, to, year } = capitalMoves(h, sre(), 3000).moves[0], pair = { polity: sre(), from, to, year }, S = useWorldStore, st = () => S.getState();
    const put = () => { S.setState({ history: h, year: 3000, polity: sre() }); st().showCapitals(pair); expect(st().highlight).toEqual({ kind: 'capitals', id: to, pair }); };
    put(); expect(st().focus!.fit!.w).toBeLessThanOrEqual(1024); expect(st().focus!.x).toBeGreaterThanOrEqual(0);
    st().setYear(year); expect(st().highlight).not.toBeNull();
    st().setYear(year - 10); expect(st().highlight).toBeNull();
    put(); st().selectPolity(idOf('スンビル')); expect(st().highlight).toBeNull();
    put(); S.setState({ history: { ...h, snapshots: h.snapshots.slice(0, 100) }, year: 990 }); expect(st().highlight).toBeNull();
    put(); st().showCapitals(null); expect(st().highlight).toBeNull();
    expect(capitalPairLit(h, sre(), 3000, { ...pair, from: to, to: from })).toBe(false);
  });
  it('狭い画面では、印を見る間だけ詳細を帯に畳み、広い画面では畳まない', () => {
    const m = capitalMoves(isekai(), sre(), 3000).moves[0], pair = { polity: sre(), from: m.from, to: m.to, year: m.year };
    const st = { polity: sre(), highlight: { kind: 'capitals', id: m.to, pair }, detailMini: true };
    expect(html(createElement(NationPopup), st, 375)).toContain('capitals-mini');
    expect(html(createElement(NationPopup), st)).not.toContain('capitals-mini');
    expect(html(createElement(NationPopup), { ...st, detailMini: false }, 375)).not.toContain('capitals-mini');
    expect(html(createElement(NationPopup), { ...st, highlight: null }, 375)).not.toContain('capitals-mini');
  });
});

describe('画面', () => {
  it('成立前・滅亡後との比較は、国がないことと 0 として比べることを書く', () => {
    const h = isekai(), id = idOf('スンビル'), gone = h.polities.find((p) => p.fell !== null && p.fell < 2000)!;
    const t = text(compare(id, 3000, 1000));
    expect(t).toContain('まだ成立していない'); expect(t).toContain('1000 年は成立前なので、領土・人口・富を 0 として比べる'); expect(t).toContain('なし（成立前）');
    expect(text(compare(gone.id, 3000))).toContain('3000 年は滅亡後なので、領土・人口・富を 0 として比べる');
    expect(compare(id, 3000, 3000)).toContain('compare-same');
    for (const y of [0, 500, 1000, 3000]) for (const p of h.polities.slice(0, 40)) expect(() => compare(p.id, y)).not.toThrow();
  });
  it('概要の 1 行に年・差・入口があり、計算していない出来事の語や原因の断定を書かない', () => {
    const h = isekai();
    expect(text(html(createElement(CompareSummary, { h, id: idOf('スンビル'), year: 3000, onOpen: () => {} })))).toMatch(/2900 年 → 3000 年（100 年前と比べる）: 領土 [+−±]\d+ 区画・総人口 [+−±][\d.]+(百万人|万人)/);
    for (const { id } of politiesAt(h, 3000)) {
      const t = text(compare(id, 3000));
      expect(t).not.toMatch(UNMODELED_RECORD_TERMS); expect(t).not.toMatch(/NaN|undefined|Infinity|州(?!都)/);
    }
    expect(NC).toEqual({ top: 3, minRealm: 4, later: 50, back: 100 });
  });
});

it('一覧から選ぶと、どの地図を見ていても、どの幅でも国家の地図で詳細が出る（42 周目の P2）', () => {
  const S = useWorldStore, st = () => S.getState();
  for (const layer of ['parchment', 'atlas', 'arcane', 'political'] as const) for (const narrow of [false, true]) {
    S.setState({ drawer: 'nation', layer, polity: null }); st().openNation(4, narrow);
    expect(st()).toMatchObject({ polity: 4, layer: 'political', drawer: narrow ? null : 'nation' });
  }
  S.setState({ drawer: 'history', layer: 'parchment', politicalMode: 'religion' }); st().openNation(5, false);
  expect(st()).toMatchObject({ polity: 5, layer: 'political', politicalMode: 'religion', drawer: 'history' });
});
