// 次の作業 42 周目（docs/fix-report.md 次の作業 42 周目）: 幅 375 px の操作（表示と操作だけ。歴史・乱数・保存は変えない）。
//  1. 一覧 → 詳細 → 一覧の行き来  2. 省略した行の全文  3. 3000 年まで計算した後のバー  4. 横に続く列の示唆
//  5. 全体の履歴の絞り込み  6. 特産の産地の強調が、成立前・滅亡後に残らない
// 実際の幅・スクロール位置・押せるかは、ブラウザで確かめた（fix-report の 6 節）
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, politiesAt, simulateHistory, type History } from '../history';
import { nationTraits } from '../nationTraits';
import { placeLit } from '../placeLabel';
import { specialtiesOf } from '../specialties';
import { EVENT_GROUPS, GROUP_OF, NO_FILTER, filterEvents, type EventFilter } from '../../components/eventFilter';
import { NationPopup, NeighborRow } from '../../components/NationPopup';
import { EventItem, EventList, NationTab } from '../../components/NationTab';
import { ControlBar } from '../../components/Timeline';
import { NARROW_QUERY, scrollEdges } from '../../components/ui';
import { useWorldStore } from '../../store/useWorldStore';

let cached: History | undefined;
const isekai = () => (cached ??= simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 })));
/** 幅を決めて静的に描く（静的な描画はストアの初期の状態を読むので、差し込んで描く） */
const html = (el: ReactElement, st: Record<string, unknown> = {}, width = 1300) => {
  vi.stubGlobal('window', { matchMedia: (q: string) => ({ matches: q === NARROW_QUERY && width < 640 }) });
  const init = useWorldStore.getInitialState() as unknown as Record<string, unknown>, keep = { ...init };
  Object.assign(init, { history: isekai(), world: isekai().world, phase: 2, year: 3000, ...st });
  try { return renderToStaticMarkup(el); } finally { Object.assign(init, keep); vi.unstubAllGlobals(); }
};
const start = { ...useWorldStore.getState() };
afterEach(() => useWorldStore.setState(start, true));

it('表示と操作だけの変更なので、版 30・乱数版 4 のまま', () => expect([HISTORY_ENGINE_VERSION >= 30, HISTORY_RNG_VERSION]).toEqual([true, 4]));

describe('国家一覧と詳細の行き来', () => {
  const st = () => useWorldStore.getState();
  it('狭い画面: 一覧で選ぶと引き出しが閉じ、国家の地図で詳細が前に出る。動かした小窓の位置は忘れ、戻り先を覚える', () => {
    useWorldStore.setState({ drawer: 'nation', layer: 'atlas', popupPos: { left: -300, top: 700 }, popupAt: { x: 1, y: 1 } });
    const rev = st().detailRev;
    st().openNation(4, true);
    expect(st()).toMatchObject({ polity: 4, drawer: null, layer: 'political', popupPos: null, popupAt: null, detailFrom: 'nation', detailRev: rev + 1 });
    // 詳細の中で隣の国へ移っても戻れる。地図で別の国を押すか閉じると、戻り先は消える
    st().selectPolity(5, st().popupAt); expect(st().detailFrom).toBe('nation');
    st().selectPolity(6, { x: 10, y: 10 }); expect(st().detailFrom).toBeNull();
    st().setDrawer('history'); st().openNation(7, true); expect(st().detailFrom).toBe('history');
    st().selectPolity(null); expect(st().detailFrom).toBeNull();
  });
  it('広い画面: 一覧も小窓の位置もそのままで国が替わり、詳細の出る国家の地図に切り替わる（43 周目で変更）', () => {
    const popupPos = { left: 30, top: 40 };
    useWorldStore.setState({ drawer: 'nation', layer: 'atlas', popupPos });
    const rev = st().detailRev;
    st().openNation(4, false);
    expect(st()).toMatchObject({ polity: 4, drawer: 'nation', layer: 'political', popupPos, detailFrom: null, detailRev: rev });
  });
  it('「戻る」は狭い画面で一覧から来たときだけ出し、一覧の説明も幅に合わせる', () => {
    const polity = politiesAt(isekai(), 3000)[0].id;
    expect(html(createElement(NationPopup), { polity, detailFrom: 'nation' }, 375)).toContain('国家一覧へ戻る');
    expect(html(createElement(NationPopup), { polity, detailFrom: 'history' }, 375)).toContain('履歴へ戻る');
    expect(html(createElement(NationPopup), { polity, detailFrom: null }, 375)).not.toContain('back-to-list');
    expect(html(createElement(NationPopup), { polity, detailFrom: 'nation' })).not.toContain('back-to-list');
    expect(html(createElement(NationTab), {}, 375)).toContain('国を選ぶと詳細に移り');
    expect(html(createElement(NationTab))).toContain('地図の上に詳細が開きます');
  });
});

describe('省略した行の全文', () => {
  // 次の作業 52 周目（版 34）: 3000 年には、戦争・同じ国教・交易路の 3 つがそろう隣国がなくなったので、500 年ごとに新しい年から探す（例の条件は同じ）
  const pick = () => { const h = isekai(); for (const y of [3000, 2500, 2000, 1500]) for (const p of politiesAt(h, y)) { const n = nationTraits(h, p.id, y)!.neighbors.list.find((x) => x.wars > 0 && x.sameFaith && x.tradeLinks > 0); if (n) return n; } throw new Error('例がない'); };
  const row = (w: number, initialOpen = false) => html(createElement(NeighborRow, { h: isekai(), n: pick(), onOpen: () => {}, initialOpen }), {}, w);
  it('外交: 狭い画面では閉じると省略と矢印、開くと折り返した全文と移るボタン。広い画面は従来どおり 1 回で移る', () => {
    const n = pick(), full = `戦争 ${n.wars} 回（最後 ${n.lastWar} 年）・同じ国教・交易路 ${n.tradeLinks}`;
    const shut = row(375), open = row(375, true), wide = row(1300);
    for (const t of [shut, open, wide]) expect(t).toContain(full);
    expect(shut).toContain('aria-expanded="false"'); expect(shut).toMatch(/min-w-0 truncate">戦争/); expect(shut).toContain('<svg'); expect(shut).not.toContain('の詳細へ');
    expect(open).toContain('aria-expanded="true"'); expect(open).toMatch(/order-last w-full">戦争/); expect(open).not.toContain('min-w-0 truncate'); expect(open).toContain('の詳細へ');
    expect(wide).not.toContain('aria-expanded'); expect(wide).not.toContain('<svg'); expect(wide).toMatch(/shrink-0">戦争/);
  });
  it('年代記: 閉じると 1 行に省略、開くと題を折り返す指定がある。題そのものは削らない', () => {
    const h = isekai(), e = h.events.filter((x) => x.kind === 'war').sort((a, b) => b.title.length - a.title.length)[0], t = html(createElement(EventItem, { e, h }));
    expect(t).toMatch(/<details class="group\/ev/);
    expect(t).toMatch(/truncate group-open\/ev:whitespace-normal[^"]*">[^<]{10,}</);
    expect(t).toContain('group-open/ev:rotate-180');
  });
});

describe('3000 年まで計算した後のバー', () => {
  const session = (done: boolean) => ({ year: done ? 3000 : 1500, done, pending: null, choices: [{ id: 'c', year: 1200, title: '例', options: [], selected: [] }], mismatch: null });
  const bar = (done: boolean, st = {}) => html(createElement(ControlBar), { session: session(done), year: done ? 3000 : 1500, ...st }, 375);
  it('進める段を畳み、年・再生・目盛りを残す。戻る・やり直しは補助の段にある', () => {
    const shut = bar(true);
    for (const w of ['選択が出るまで', '全自動で', '100 年<', 'advance-row']) expect(shut).not.toContain(w);
    for (const w of ['aria-label="再生"', 'aria-label="表示する年"', '3000<', '計算済み', '表示・戻る・やり直し']) expect(shut).toContain(w);
    const open = bar(true, { barCollapsed: false });
    expect(open).toContain('back-row'); expect(open).toContain('直前の選択（1200 年）'); expect(open).toContain('最初から'); expect(open).not.toContain('advance-row');
  });
  it('途中の年・全自動の間は、従来どおり進める段と停止・戻るを出す', () => {
    const mid = bar(false, { barCollapsed: false });
    expect(mid).toContain('選択が出るまで'); expect(mid.match(/直前の選択（/g)).toHaveLength(1); expect(mid).not.toContain('back-row');
    expect(bar(false, { autoRun: { from: 0, stop: false } })).toContain('停止');
  });
});

it('横に続く列: 隠れている側だけ示し、端まで送ると消える（実測の 173 px / 258 px）', () => {
  const at = (scrollLeft: number, clientWidth = 173, scrollWidth = 258) => scrollEdges({ scrollLeft, clientWidth, scrollWidth });
  expect(at(0)).toEqual({ left: false, right: true });
  expect(at(40)).toEqual({ left: true, right: true });
  expect(at(84.6)).toEqual({ left: true, right: false });
  expect(at(0, 700, 700)).toEqual({ left: false, right: false });
});

describe('全体の履歴の絞り込み', () => {
  const f = (p: Partial<EventFilter>, y = 3000) => filterEvents(isekai().events, { ...NO_FILTER, ...p }, y);
  it('既定は従来の「最近の出来事」と同じ。項目で分けると、どの出来事もちょうど 1 つに入る', () => {
    const h = isekai();
    expect(f({}, 1500)).toEqual(h.events.filter((e) => e.year <= 1500 && e.kind !== 'agriculture'));
    expect(EVENT_GROUPS.reduce((a, [g]) => a + f({ group: g }).length, 0)).toBe(h.events.length);
    expect(new Set(Object.values(GROUP_OF)).size).toBe(EVENT_GROUPS.length);
  });
  it('結果は戦争だけに掛かる。期間は両端を含み、表示年より後は出さない', () => {
    const wars = f({ group: 'war' });
    expect(f({ result: 'win' }).length + f({ result: 'hold' }).length).toBe(wars.length);
    expect(f({ result: 'win' }).every((e) => e.kind === 'war' && e.success)).toBe(true);
    expect(f({ group: 'faith', result: 'win' })).toEqual([]);
    expect(f({ from: 1000, to: 1200 }).every((e) => e.year >= 1000 && e.year <= 1200)).toBe(true);
    expect(f({ to: 2000 }, 1500)).toEqual(f({}, 1500));
    expect(f({ from: 2000 }, 1500)).toEqual([]);
  });
  it('画面: 件数と続きの件数が合う。当てはまらないときと、期間が逆のときを書く', () => {
    const list = (p: Partial<EventFilter>, year = 3000) => html(createElement(EventList, { h: isekai(), year, initial: { ...NO_FILTER, ...p } }));
    const n = f({ result: 'win' }).length, t = list({ result: 'win' });
    expect(t).toContain(`絞り込んだ出来事（${n} 件`); expect(t.match(/<details class="group\/ev/g)).toHaveLength(20); expect(t).toContain(`残り ${n - 20} 件`);
    expect(list({})).toContain('最近の出来事（3000 年まで）');
    expect(list({ from: 2000, to: 1000 })).toMatch(/より後になっている.*当てはまる出来事の記録はない/s);
  });
});

describe('特産の産地の強調（41 周目の P2）', () => {
  const ima = () => isekai().polities.find((p) => p.name === 'イマ')!;
  it('70 年のイマの木材の産地 #113 は、成立前の 0 年・滅亡後の 420 年には灯さない', () => {
    const h = isekai(), id = ima().id, wood = specialtiesOf(h, id, 70).items.find((x) => x.name === '木材')!;
    expect(wood.provinces).toContain(113);
    expect([0, 70, 420].map((y) => placeLit(h, id, y, 113, wood.id))).toEqual([false, true, false]);
    expect(placeLit(h, null, 70, 113, wood.id)).toBe(false);
    expect(placeLit(h, id, 70, 113, 'ない産物')).toBe(false);
  });
  it('年・国の選択がどの操作で変わっても、成り立たない強調は消える。成り立つ年では残り、ほかの種類の強調には触れない', () => {
    const h = isekai(), id = ima().id, good = specialtiesOf(h, id, 70).items.find((x) => x.name === '木材')!.id, hl = { kind: 'province' as const, id: 113, good };
    const S = useWorldStore, put = () => { S.setState({ history: h, year: 70, polity: id }); S.getState().setHighlight(hl); expect(S.getState().highlight).toEqual(hl); };
    S.setState({ history: h });
    for (const y of [0, 420]) {
      put(); S.getState().setYear(y); expect(S.getState().highlight).toBeNull();
      put(); S.setState({ year: y }); expect(S.getState().highlight).toBeNull(); // 進める・取り消し・やり直しは setYear を通らない
      S.getState().setYear(70); expect(S.getState().highlight).toBeNull();
    }
    put(); S.setState({ polity: null }); expect(S.getState().highlight).toBeNull();
    const still = [80, 90, 100].find((y) => placeLit(h, id, y, 113, good))!;
    put(); S.getState().setYear(still); expect(S.getState().highlight).toEqual(hl);
    S.getState().setHighlight({ kind: 'religion', id: 0 }); S.getState().setYear(0); expect(S.getState().highlight).toEqual({ kind: 'religion', id: 0 });
  });
});
