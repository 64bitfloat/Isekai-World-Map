// 次の作業 44 周目（docs/fix-report.md 次の作業 44 周目）: 国のまとまりの内訳・戦争の分布の計測・幅が変わった時の一覧と詳細（表示と測定だけ。歴史・乱数・保存は変えない）。
// 値の全数の照合は監査 C194〜C201。幅を変えた時の重なり・スクロールは、ブラウザで確かめた（fix-report）
import { readFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, politiesAt, simulateHistory, snapshotAt, type HistEvent, type History } from '../history';
import { UNMODELED_RECORD_TERMS } from '../claimAudit';
import { CO, CO_RULE, bandNote, conquestState, crisisHistory, nationCohesion } from '../nationCohesion';
import { WS, medianLife, momentumGap, quantile, warDistribution, warList } from '../warStats';
import { CohesionSummary, NationCohesion } from '../../components/NationCohesion';
import { WarStatsBody } from '../../components/WarStatsSection';
import { NationPopup } from '../../components/NationPopup';
import { NARROW_QUERY } from '../../components/ui';
import { useWorldStore } from '../../store/useWorldStore';

let cached: History | undefined;
// 実例・分布を固定した試験なので、次の作業 49 周目より前の魔石の計算（crystalV30。版 30 と同じ歴史）で読む。版 31 の歴史は監査（6 シード）で確かめる
const isekai = () => (cached ??= simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }), { crystalV30: true }));
const idOf = (name: string) => isekai().polities.find((p) => p.name === name)!.id;
const text = (el: ReactElement) => renderToStaticMarkup(el).replace(/<[^>]+>/g, '');
const cohesion = (id: number, year: number) => createElement(NationCohesion, { h: isekai(), id, year });
const fact = (e: HistEvent, label: string) => e.facts?.find((f) => f.label.startsWith(label))?.value;
const start = { ...useWorldStore.getState() };
afterEach(() => { useWorldStore.setState(start, true); vi.unstubAllGlobals(); });

it('表示と測定だけの変更なので、版 30・乱数版 4 のまま。読み取りは記録を書き換えない', () => {
  expect([HISTORY_ENGINE_VERSION >= 30, HISTORY_RNG_VERSION]).toEqual([true, 4]);
  const h = isekai(), id = idOf('スンビル'), sum = () => JSON.stringify([h.snapshots.map((s) => [...s.owner].reduce((a, b, i) => a + b * i, 0) + [...s.population].reduce((a, b) => a + b, 0)), h.events.length, h.events.map((e) => e.facts?.length)]);
  const was = sum();
  nationCohesion(h, id, 3000); crisisHistory(h, id, 3000); warDistribution(h, 3000);
  expect(sum()).toBe(was);
});

describe('まとまりの内訳', () => {
  it('首都からの日数の区切りは領土を余さず分け、範囲の外の合計とも合う', () => {
    const h = isekai();
    for (const y of [1000, 2000, 3000]) for (const { id, provinces } of politiesAt(h, y)) {
      const c = nationCohesion(h, id, y)!, add = (k: 'provinces' | 'areaKm2' | 'human' | 'humanShare', keys?: string[]) => c.bands.filter((b) => !keys || keys.includes(b.key)).reduce((a, b) => a + b[k], 0);
      expect(add('provinces')).toBe(provinces);
      expect(add('human') / c.human).toBeCloseTo(1, 9); expect(add('humanShare')).toBeCloseTo(1, 9);
      expect(add('provinces', ['outer', 'far', 'cut'])).toBe(c.beyond.provinces);
      expect(add('areaKm2', ['outer', 'far', 'cut'])).toBeCloseTo(c.beyond.areaKm2, 3);
      expect(c.taken.provinces + c.joined.provinces).toBeLessThanOrEqual(provinces);
      expect(c.medianDays).toBeLessThanOrEqual(c.tailDays);
      expect(bandNote(c)).toMatch(/100%/);
    }
  });
  it('スンビルの 3000 年: 範囲の外 155/199 区画、直近 50 年に力で取った 65 区画。国のない年は null', () => {
    const c = nationCohesion(isekai(), idOf('スンビル'), 3000)!;
    expect([c.provinces, c.beyond.provinces, c.taken.provinces, c.memory.provinces, c.since]).toEqual([199, 155, 65, 114, 2950]);
    expect(c.risk.civil.met).toBe(true); expect(c.risk.civil.p).toBeCloseTo(0.7965, 3);
    expect(nationCohesion(isekai(), idOf('スンビル'), 1000)).toBeNull();
  });
  it('征服の勢いと記憶は、戦争・内戦の記録にある値と一致する', () => {
    const h = isekai(); let n = 0;
    expect(momentumGap(h, 3000)).toBeLessThan(1e-9);
    conquestState(h, 3000, (e, s) => {
      if (e.kind !== 'civilwar') return;
      const id = e.split!.from; n++;
      expect(s.momentum[id]).toBeCloseTo(fact(e, '征服の勢い')!, 9);
      expect(Math.max(0, s.glory[id] - s.momentum[id])).toBeCloseTo(fact(e, '征服の記憶')!, 9);
    });
    expect(n).toBe(h.diag.civilWar);
  });
  it('条件の数は、歴史の計算に直に書かれた条件と同じ', () => {
    const src = readFileSync(new URL('../history.ts', import.meta.url), 'utf8');
    expect(src).toContain(`> rp * ${CO_RULE.rivalReach} && pop[i] > STATE_POP * ${CO_RULE.rivalPop})`);
    expect(src).toContain(`rest.length >= ${CO_RULE.collapseRest} ? Math.min(COLLAPSE_P_MAX, 0.2 + 0.4 * over + 0.3 * conq + (crisisUntil[b] >= year ? 0.3 : 0))`);
    expect(src).toMatch(new RegExp(`year % ${CO_RULE.secessionEvery} === 0\\) \\{\\s+for \\(const id of alive\\) \\{[\\s\\S]{0,200}mine\\.length < ${CO_RULE.secessionSize}\\) continue`));
    expect(src).toContain(`const weak = crisisUntil[id] >= year || momentum[id] < ${CO_RULE.weak};`);
    expect(src).toContain(`crisisUntil[id] = year + ${CO_RULE.crisisTurns} * HISTORY_STEP;`);
    expect(src).toContain('CRISIS_RATE * (1 + 1.5 * over) * (1 - 0.5 * Math.min(1, momentum[id])) * (1 + 2 * heir)');
    expect(src).toContain('momentum[a] + 0.2 + 0.06 * Math.sqrt(taken.length)');
    expect(CO).toEqual({ recent: 50, tail: 0.9 });
  });
});

describe('実際に起きた危機と結果', () => {
  it('割れた記録は、内戦・中央崩壊・独立の出来事と過不足なく合い、耐えた記録と混ざらない', () => {
    const h = isekai(), all = h.polities.flatMap((p) => crisisHistory(h, p.id, 3000).records), n = (k: string) => all.filter((r) => r.kind === k).length;
    expect([n('civilwar'), n('collapse'), n('secession')]).toEqual([h.diag.civilWar, h.diag.collapse, h.diag.secession]);
    expect(n('held')).toBe(h.events.filter((e) => e.kind === 'relocate' && e.relocation === 'lost' && fact(e, '中央崩壊の確率') !== undefined).length);
    for (const r of all) { expect(r.split).toBe(['civilwar', 'collapse', 'secession'].includes(r.kind)); expect(r.parties.length > 0).toBe(r.split); expect(r.lost > 0).toBe(r.split); }
  });
  it('継承の危機は、始まりの範囲だけを出し、その間に危機でない記録も割れた記録もない', () => {
    const h = isekai(); let n = 0;
    for (const p of h.polities) for (const r of crisisHistory(h, p.id, 3000).records) {
      if (r.kind !== 'crisis') continue;
      n++;
      expect(r.start![0]).toBeLessThanOrEqual(r.start![1]); expect(r.start![1] - r.start![0]).toBeLessThanOrEqual(20);
      expect(r.defended + r.defeated).toBe(r.events.length);
      for (const k of r.events) { expect(h.events[k].roles!.defender).toBe(p.id); expect(fact(h.events[k], '相手は王位継承の危機')).toBe(1); }
      expect(h.events.some((e) => e.kind === 'civilwar' && e.split!.from === p.id && e.year >= r.start![0] && e.year <= r.year)).toBe(false);
    }
    expect(n).toBeGreaterThan(50);
  });
  it('表示する年より後の記録は出さず、記録のない国は「ない」と書く', () => {
    const h = isekai(), id = idOf('ラカイ');
    expect(crisisHistory(h, id, 2500).records.every((r) => r.year <= 2500)).toBe(true);
    expect(crisisHistory(h, id, 2440).now).toBe('yes');
    const calm = politiesAt(h, 3000).find((p) => !crisisHistory(h, p.id, 3000).records.length)!.id;
    expect(renderToStaticMarkup(cohesion(calm, 3000))).toContain('crisis-none');
  });
});

describe('戦争の分布', () => {
  it('戦争は 1 件ずつ数え、歴史の計算が数えた開戦・勝利の数と一致する。併合・服属は入れない', () => {
    const h = isekai(), d = warDistribution(h, 3000);
    expect(d.attack).toEqual({ n: h.diag.warStart, win: h.diag.warWin });
    expect(new Set(d.wars.map((w) => w.event)).size).toBe(d.wars.length);
    expect(d.excluded.submit).toBe(h.diag.submit); expect(d.excluded.peaceAnnex).toBeGreaterThan(0);
    for (const g of [d.byEra.map((e) => e.rate), d.byStreak, d.byMomentum]) expect(g.reduce((a, r) => a + r.n, 0)).toBe(d.attack.n);
    expect(d.chains.reduce((a, b) => a + b, 0)).toBe(2 * d.attack.n); expect(d.attackChains.reduce((a, b) => a + b, 0)).toBe(d.attack.n);
    expect(warDistribution(h, 1500).wars).toEqual(d.wars.filter((w) => w.year <= 1500));
  });
  it('同じ戦争が二度入っていれば、数えずに止める', () => {
    const h = isekai(), war = h.events.find((e) => e.kind === 'war')!;
    expect(() => warList({ ...h, events: [...h.events, war] }, 3000)).toThrow('二重');
    expect(() => warList({ ...h, events: [...h.events, { ...war, id: 'ev:copy' }] }, 3000)).toThrow('二重');
  });
  it('寿命の中央値は、続いている国を「それ以上」として扱う', () => {
    const L = (years: number, end: number | null) => ({ id: 0, from: 0, end, years });
    expect(medianLife([L(10, 10), L(20, 20), L(30, 30), L(40, 40)])).toBe(20);
    expect(medianLife([L(10, 10), L(15, null), L(30, 30), L(40, 40)])).toBe(30);
    expect(medianLife([L(10, 10), L(50, null), L(50, null)])).toBeNull();
    expect([quantile([3, 1, 2], 0.5), quantile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)]).toEqual([2, 9]);
    expect(WS).toEqual({ chainGap: 20, window: 50, after: 50, bigShare: 0.05 });
  });
});

describe('画面', () => {
  it('条件と記録を別の欄に出し、一つの点数・計算していない出来事の語・壊れた数を書かない', () => {
    const h = isekai();
    for (const y of [500, 1500, 3000]) for (const { id } of politiesAt(h, y)) {
      const t = text(cohesion(id, y));
      expect(t).toContain('割れる条件（起こりうること）'); expect(t).toContain('実際に起きた危機と結果');
      expect(t).not.toMatch(UNMODELED_RECORD_TERMS); expect(t).not.toMatch(/NaN|undefined|Infinity|州(?!都)|スコア/);
      expect(text(createElement(CohesionSummary, { h, id, year: y, onOpen: () => {} }))).toMatch(/統治の到達範囲の外: \d+ 区画（人間の [\d.]+%）・直近 50 年に力で取った土地: \d+ 区画/);
    }
    for (const y of [50, 500, 1000, 3000]) expect(text(createElement(WarStatsBody, { h, year: y }))).not.toMatch(/NaN|undefined|Infinity|州(?!都)/);
  });
  it('小さい国では条件がそろわないと書き、足りない数を出す。滅亡後は記録だけを出す', () => {
    const h = isekai(), small = politiesAt(h, 3000).find((p) => p.provinces < 6)!, gone = h.polities.find((p) => p.fell !== null && p.fell < 2500 && crisisHistory(h, p.id, 3000).records.length > 0)!;
    const t = text(cohesion(small.id, 3000));
    expect(t).toContain(`あと ${8 - small.provinces}`); expect(t).toContain('内戦の判定はない'); expect(t).toContain('独立の判定はない');
    const g = renderToStaticMarkup(cohesion(gone.id, 3000));
    expect(g).toContain('cohesion-empty'); expect(g).not.toContain('cohesion-risks'); expect(g).toContain('crisis-record');
  });
  it('詳細の概要に入口があり、歴史のタブの見方は三つ（タブの数は増やさない）', () => {
    vi.stubGlobal('window', { matchMedia: (q: string) => ({ matches: q === NARROW_QUERY && false }) });
    const init = useWorldStore.getInitialState() as unknown as Record<string, unknown>, keep = { ...init };
    Object.assign(init, { history: isekai(), world: isekai().world, phase: 2, year: 3000, polity: idOf('スンビル') });
    try { expect(renderToStaticMarkup(createElement(NationPopup))).toContain('cohesion-summary'); } finally { Object.assign(init, keep); }
    expect(readFileSync(new URL('../../components/NationPopup.tsx', import.meta.url), 'utf8')).toContain("[['chronicle', '年代記'], ['compare', '前後の比較'], ['cohesion', 'まとまり']]");
  });
});

describe('幅が変わった時の一覧と詳細（43 周目の P2）', () => {
  const S = useWorldStore, st = () => S.getState();
  const wide = (x: Record<string, unknown> = {}) => S.setState({ history: isekai(), world: isekai().world, year: 3000, layer: 'political', polity: 4, drawer: 'nation', detailFrom: null, popupPos: { left: -200, top: 10 }, ...x });
  it('狭くなったら、詳細を覆う一覧を畳み、戻り先を覚える。国・年・開いているタブは変えない', () => {
    wide(); const rev = st().detailRev; st().fitWidth(true);
    expect(st()).toMatchObject({ drawer: null, detailFrom: 'nation', polity: 4, popupPos: null, detailRev: rev });
    const seen = st().listReveal; st().setDrawer('nation');
    expect(st()).toMatchObject({ drawer: 'nation', polity: 4, listReveal: seen + 1 });
    // 戻った後の一覧から選ぶ通常の操作
    st().openNation(5, true); expect(st()).toMatchObject({ drawer: null, detailFrom: 'nation', polity: 5, foldedDrawer: null });
  });
  it('広く戻したら、畳んだ一覧だけを開き直して並べる。一覧から選んで移った時・詳細を閉じた時は開かない', () => {
    wide(); st().fitWidth(true); st().fitWidth(false);
    expect(st()).toMatchObject({ drawer: 'nation', polity: 4, detailFrom: null, foldedDrawer: null });
    wide(); st().openNation(5, true); st().fitWidth(false); expect(st().drawer).toBeNull();
    wide(); st().fitWidth(true); st().selectPolity(null); st().fitWidth(false); expect(st().drawer).toBeNull();
  });
  it('詳細が出ていなければ畳まない。ほかの引き出しも同じ規則で、詳細から出した地図の印は残す', () => {
    wide({ polity: null }); st().fitWidth(true); expect(st().drawer).toBe('nation');
    wide({ layer: 'parchment' }); st().fitWidth(true); expect(st().drawer).toBe('nation');
    wide({ drawer: 'religion', highlight: { kind: 'religion', id: 0 } }); st().fitWidth(true); expect(st()).toMatchObject({ drawer: null, detailFrom: 'religion', highlight: null });
    const at = snapshotAt(isekai(), 3000).capital[4];
    wide({ highlight: { kind: 'capitals', id: at, pair: { polity: 4, from: at, to: at, year: 3000 } }, detailMini: true });
    const lit = st().highlight; st().fitWidth(true); expect(st().highlight).toBe(lit);
    wide({ drawer: null }); st().fitWidth(true); expect(st()).toMatchObject({ drawer: null, detailFrom: null });
  });
});
