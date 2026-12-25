// 次の作業 46 周目（docs/fix-report.md 次の作業 46 周目）: 教科書の「章の間で変わったもの」・同じ名前の国の識別・地図へ戻る導線、45 周目の P2 2 件（表示だけ。歴史・乱数・保存は変えない）。
// 値の全数の照合は監査 C210〜C215。幅 375 px と広い画面での見え方は、ブラウザで確かめた（fix-report）
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, simulateHistory, snapshotAt, type History } from '../history';
import { ruinsAt } from '../capitals';
import { eventFaithText } from '../faithNames';
import { chokeText, detourText, oceanUse, shownAdd, type Choke, type OceanLink, type TradeDeps } from '../nationDeps';
import { eventPolityText, polityLabel, polityTwins } from '../polityNames';
import { THEMES, TB_CHANGE, bookTexts, buildTextbook, changeTexts, checkTextbook, continents, entryPlace, lastSeat, seatsOf, statePlace, turnover, type Textbook } from '../textbook';
import { textbookHtml } from '../../renderer/textbookHtml';
import { TextbookReader } from '../../components/TextbookReader';
import { useWorldStore } from '../../store/useWorldStore';

let cached: History | undefined, made: Textbook | undefined;
// 実例・分布を固定した試験なので、次の作業 49 周目より前の魔石の計算（crystalV30。版 30 と同じ歴史）で読む。版 31 の歴史は監査（6 シード）で確かめる
const isekai = () => (cached ??= simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }), { crystalV30: true }));
const book = () => (made ??= buildTextbook(isekai(), 3000));

it('表示だけの変更なので、版 30・乱数版 4 のまま', () => { expect([HISTORY_ENGINE_VERSION >= 30, HISTORY_RNG_VERSION]).toEqual([true, 4]); });

describe('章の間で変わったもの', () => {
  it('国は 1 度だけ数え、前の記録・章の間・章の終わりの数の収支が合う', () => {
    const h = isekai();
    book().chapters.forEach((c, n) => {
      const x = c.changes, t = turnover(h, x.before, x.to), alive = (y: number) => [...snapshotAt(h, y).capital].filter((p) => p >= 0).length, all = Object.values(t).flat();
      expect([x.before, x.to]).toEqual([n ? book().chapters[n - 1].to : 0, c.to]);
      expect(new Set(all).size).toBe(all.length);
      expect([t.kept.length + t.lost.length, t.kept.length + t.fresh.length]).toEqual([alive(x.before), alive(x.to)]);
      expect(t.lost.length + t.brief.length).toBe(h.polities.filter((p) => p.fell !== null && p.fell >= c.from && p.fell <= c.to).length);
    });
    expect(book().chapters[1].changes.nations.map((t) => t.text)).toEqual([
      '650年の記録にあった70か国のうち、1380年の記録にも残るのは13か国、残っていないのは57か国。', 'この章の間に成り立った125か国のうち、1380年の記録に残るのは40か国、残っていないのは85か国。', '前からの13か国と、新しい40か国を合わせて、1380年の国は53か国。',
    ]);
  });
  it('大陸の割合: 表の数だけで、合計と変化を検算できる。合計のずれは丸めの分だけ', () => {
    const num = (s: string) => Number(s.replace(/[%+]|ポイント/g, ''));
    expect(continents(isekai()).every((x) => x.share >= TB_CHANGE.landShare)).toBe(true);
    for (const c of book().chapters) {
      const rows = c.changes.lands.map((r) => r.cells.slice(1).map((t) => num(t.text))), total = rows.pop()!;
      for (const r of [...rows, total]) expect(r[1] - r[0]).toBeCloseTo(r[2], 6);
      for (const k of [0, 1]) { expect(rows.reduce((a, r) => a + r[k], 0)).toBeCloseTo(total[k], 6); expect(Math.abs(total[k] - 100)).toBeLessThanOrEqual(0.05 * rows.length + 1e-6); }
      for (const r of c.changes.lands) expect(r.cells[3].text.startsWith('+')).toBe(num(r.cells[3].text) > 0);
    }
  });
  it('首都だった州: 滅びた国を 4 つに余さず分け、州は首都の記録（遺跡）と同じ。例は記録どおり', () => {
    const h = isekai(), ruins = new Map(ruinsAt(h, 3000).map((r) => [r.polity, r]));
    for (const [id, r] of ruins) expect([lastSeat(h, id)?.province ?? -1, lastSeat(h, id)?.seen ?? null]).toEqual([r.province, r.lastSeen]);
    let capital = 0;
    for (const c of book().chapters) {
      const s = snapshotAt(h, c.to), seats = seatsOf(h, c.changes.before, c.to);
      for (const x of seats) {
        expect(x.fate === 'capital').toBe(x.province >= 0 && [...s.capital].includes(x.province));
        if (x.fate === 'major') { expect(s.owner[x.province]).toBe(x.holder); expect(s.capital[x.holder]).not.toBe(x.province); }
      }
      expect(c.changes.examples.length).toBeLessThanOrEqual(TB_CHANGE.examples);
      for (const e of c.changes.examples) { if (e.text.endsWith('の首都の州。')) { capital++; expect(s.capital[e.holder]).toBe(e.province); } expect(e.text).toContain(`区画 #${e.province}`); }
    }
    expect(capital).toBeGreaterThan(0);
  });
  it('例のない章・国のない章は、ないと書く。照合は書き換えを見つける', () => {
    const early = buildTextbook(isekai(), 0).chapters[0].changes;
    expect(early.nations.map((t) => t.text)).toEqual(['0年の記録に国はない。', 'この章の間に成り立った国はない。']);
    expect(early.seats.map((t) => t.text)).toEqual(['この章の間に滅びた国はない。']);
    const bad = structuredClone(book()); bad.chapters[1].changes.lands[0].cells[1] = bad.chapters[1].changes.lands[1].cells[1];
    expect(checkTextbook(isekai(), bad).join()).toContain('変わったものが記録と違う');
    for (const t of book().chapters.flatMap((c) => changeTexts(c.changes))) expect(t.text).not.toMatch(/繁栄|衰退|偉大|発展|停滞|NaN|undefined/);
  });
});

describe('同じ名前の国', () => {
  it('その年までに 2 つ以上あるときだけ成立年が付き、題と段に名前だけの国が残らない', () => {
    const h = isekai(), twins = polityTwins(h); let n = 0;
    expect(twins.size).toBeGreaterThan(5);
    for (const [name, ids] of twins) { const first = ids[0], second = h.polities[ids[1]].founded; if (h.polities[first].founded < second) expect(polityLabel(h, first, second - 10)).toBe(name); expect(polityLabel(h, first, second)).toMatch(/（\d+年成立(?:・\d+番目)?）$/); expect(new Set(ids.map((k) => polityLabel(h, k, 3000))).size).toBe(ids.length); }
    for (const e of h.events) for (const k of ['title', ...e.chain.keys()] as const) {
      const raw = eventFaithText(h, e, k).text, x = eventPolityText(h, e, k, raw);
      if (x.text !== raw) n++;
      expect(x.open).toEqual([]);
      expect(x.text.replace(/([ァ-ヺー・]+)（\d+年成立(?:・\d+番目)?）/g, '$1')).toBe(raw.replace(/([ァ-ヺー・]+)（\d+年成立(?:・\d+番目)?）/g, '$1'));
    }
    expect(n).toBeGreaterThan(100);
  });
  it('教科書の本文: ドゥンイとチライの戦争で、どのチライか分かる', () => {
    expect(bookTexts(book()).map((t) => t.text).find((t) => t.startsWith('2610年'))).toMatch(/^2610年 — ドゥンイ・チライ（2450年成立）戦争/);
  });
});

describe('地図へ戻る導線', () => {
  const S = useWorldStore;
  afterEach(() => S.setState({ history: null, year: 0, polity: null, highlight: null, drawer: null, detailFrom: null, politicalMode: 'nation', layer: 'parchment' }));
  it('行き先の年・国・区画が記録と合う。国はその年の記録に残る国だけ', () => {
    const h = isekai();
    for (const c of book().chapters) {
      for (const x of THEMES.flatMap((t) => c.themes[t])) { const p = entryPlace(h, x.event); expect([p.year, p.province]).toEqual([x.year, h.events[x.event].province]); if (p.polity !== null) expect(snapshotAt(h, p.year).capital[p.polity]).toBeGreaterThanOrEqual(0); }
      for (const s of c.states) { const p = statePlace(h, s, c.to); expect(p.province).toBe(snapshotAt(h, p.year).capital[s.polity]); expect(p.province).toBeGreaterThanOrEqual(0); }
    }
  });
  it('押すとその年・国・印になり、狭い画面では引き出しを閉じて戻り先を覚える。年を動かすと印は消える', () => {
    const h = isekai(), k = h.events.findIndex((e) => e.kind === 'war' && e.year === 770), p = entryPlace(h, k), go = (narrow: boolean) => { S.setState({ history: h, year: 3000, drawer: 'history' }); S.getState().showBookPlace({ ...p, label: 'x' }, narrow); };
    go(false); expect(S.getState()).toMatchObject({ year: 770, polity: p.polity, layer: 'political', politicalMode: 'nation', drawer: 'history', highlight: { kind: 'book', id: p.province } });
    S.getState().setDrawer(null); expect(S.getState().highlight?.kind).toBe('book');
    S.getState().selectPolity(null); expect(S.getState().highlight?.kind).toBe('book');
    S.getState().setYear(780); expect(S.getState().highlight).toBeNull();
    go(true); expect(S.getState()).toMatchObject({ drawer: null, detailFrom: 'history', detailMini: true });
    S.getState().setDrawer('history'); expect(S.getState().highlight).toBeNull();
  });
  it('アプリの教科書: すべての出来事に年つきのボタンがあり、書き出しと同じ本文', () => {
    const h = isekai(), b = book(), html = renderToStaticMarkup(createElement(TextbookReader, { h, b, onClose: () => {} })), n = b.chapters.reduce((a, c) => a + THEMES.flatMap((t) => c.themes[t]).length + c.states.length + c.changes.examples.length + (c.from === c.to ? 1 : 2), 0);
    expect((html.match(/data-testid="book-jump"/g) ?? []).length).toBe(n);
    for (const c of b.chapters) for (const x of c.themes.wars) expect(html).toContain(x.text.replaceAll('州', '区画'));
  });
  it('書き出した HTML: リンクは目次だけで行き先があり、出来事ごとに区画の番号と緯度経度がある', () => {
    const b = book(), html = textbookHtml(isekai(), b, { world: 'isekai' }), refs = [...html.matchAll(/<a href="([^"]*)"/g)].map((m) => m[1]);
    expect(refs).toEqual(b.chapters.map((c) => `#c${c.number}`));
    for (const r of refs) expect(html).toContain(`id="${r.slice(1)}"`);
    expect((html.match(/〔地図: 州 #\d+・\d+°[NS] \d+°[EW]〕/g) ?? []).length).toBe(b.chapters.reduce((a, c) => a + THEMES.flatMap((t) => c.themes[t]).length, 0));
    expect(html).toContain('地図へ移る機能はない');
  });
});

describe('45 周目の P2', () => {
  it('外洋の航路: 日数を出した航路が今の交易網の区間かと、全体の本数を分ける', () => {
    const r = (traded: boolean): OceanLink => ({ route: 0, by: 0, year: 0, there: 1, back: 1, traded });
    expect(oceanUse([r(false), r(true)])).toBe('この航路は今の交易網の区間ではない。全 2 本のうち、今の交易網の区間は 1 本');
    expect([oceanUse([r(true)]), oceanUse([r(false)])]).toEqual(['今の交易網の区間', '今の交易網の区間ではない']);
  });
  it('追加の日数は、画面の日数どうしの差と一致する。最大と幅も同じ数え方', () => {
    const x = { other: 1, before: 24.6, after: 205.4 };
    expect(detourText(x)).toBe('いまの道 25 日 → 代わりの道 205 日（追加 180 日）'); expect(shownAdd(x)).toBe(180);
    expect(detourText({ other: 1, before: 25.1, after: 25.3 })).toContain('追加 1 日未満'); expect(detourText({ other: 1, before: 25.1, after: 25.1 })).toContain('追加 0 日');
    const c: Choke = { province: 1, owner: -1, traffic: 0, hit: [x], lost: 0, detour: 1, work: 0, workLost: 0, workFar: 0, workKept: 0, salt: 0, range: { lost: [0, 0], detour: [1, 1], added: [180.8, 180.8], shown: [180, 180] } }, t: TradeDeps = { year: 0, reach: 1, work: 0, salt: 0, chokes: [c], passed: 1 };
    expect(chokeText(t, c).reach).toContain('追加は最大で 180 日'); expect(chokeText(t, c).range).toContain('最大 180 日');
  });
});
