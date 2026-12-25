// 次の作業 39 周目（docs/fix-report.md 次の作業 39 周目）: 世界史の教科書の形の記録。
//  1. 版 30・乱数版 4 のまま、係数は仮置きの値
//  2. 6 シードの時代の分け方の固定と、本文の照合（問題 0 件）
//  3. 書き出した HTML の本文が、照合した文とちょうど一致すること
//  4. 照合が効くこと（文・数・題・根拠を書き換えると見つかる）
//  5. 歴史を変えないこと、先の年を使わないこと、画面の行
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, simulateHistory, type History } from '../history';
import { UNMODELED_RECORD_TERMS, verifyEventRecord } from '../claimAudit';
import { historyDigest } from '../historyDigest';
import { BOOK_NOTES, BOOK_VARIANTS, TB, THEMES, bookEvidence, bookFact, bookTexts, buildTextbook, checkBookText, checkTextbook, pickBoundaries, turnCandidates, type TurnCandidate, type Textbook } from '../textbook';
import { escapeHtml, textbookHtml } from '../../renderer/textbookHtml';
import { TextbookSection } from '../../components/TextbookSection';

const histories = new Map<string, History>();
// 実例・分布を固定した試験なので、次の作業 49 周目より前の魔石の計算（crystalV30。版 30 と同じ歴史）で読む。版 31 の歴史は監査（6 シード）で確かめる
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 }), { crystalV30: true }));
  return histories.get(seed)!;
};
const books = new Map<string, Textbook>();
const book = (seed: string) => {
  if (!books.has(seed)) books.set(seed, buildTextbook(hist(seed), 3000));
  return books.get(seed)!;
};
const unescape = (s: string) => s.replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)));
const bodyOf = (html: string) => [...html.matchAll(/<(\w+) data-b>(.*?)<\/\1>/g)].map((m) => unescape(m[2]));

describe('版と係数', () => {
  it('版 30・乱数版 4 のまま。係数は仮置き、感度は分け方に効く 2 つを半分と 2 倍', () => {
    expect([HISTORY_ENGINE_VERSION >= 30, HISTORY_RNG_VERSION]).toEqual([true, 4]);
    expect(TB).toEqual({ gap: 300, share: 0.1, perTheme: 5, states: 5 });
    expect(BOOK_VARIANTS.map((v) => [v.p.gap, v.p.share])).toEqual([[150, 0.1], [600, 0.1], [300, 0.05], [300, 0.2]]);
  });
});

describe('境目の選び方', () => {
  const c = (year: number, share: number, basis: TurnCandidate['basis'] = 'scale'): TurnCandidate => ({ event: year, year, share, basis });
  const pick = (xs: TurnCandidate[]) => pickBoundaries(xs, 3000).map((x) => x.year);
  it('種類の最初の記録が先、次に規模の大きい順', () => {
    expect(pick([c(1000, 0.5), c(1200, 0, 'first')])).toEqual([1200]);
    expect(pick([c(1000, 0.2), c(1200, 0.3)])).toEqual([1200]);
  });
  it('間隔と規模はちょうどの値を含み、始まりと終わりからも間隔を取る', () => {
    expect(pick([c(300, 0.1), c(600, 0.1), c(2700, 0.1)])).toEqual([300, 600, 2700]);
    expect(pick([c(290, 0.9), c(1000, 0.0999), c(2710, 0.9)])).toEqual([]);
  });
});

const CUTS: Record<string, number[]> = {
  isekai: [660, 1390, 2000, 2450], alpha: [340, 1300, 1610, 2050, 2440], bravo: [660, 1610, 1950, 2480],
  charlie: [560, 1110, 1480, 2030, 2450], delta: [350, 1190, 1640, 2100, 2470], echo: [1130, 1430, 1740, 2150],
};
describe('6 シードの教科書', () => {
  it.each(Object.keys(CUTS))('%s: 境目の固定と、本文がすべて照合を通ること', (seed) => {
    const h = hist(seed), b = book(seed);
    expect(b.chapters.slice(1).map((c) => c.from)).toEqual(CUTS[seed]);
    expect(checkTextbook(h, b)).toEqual([]);
    for (const c of b.chapters) {
      if (c.boundary) expect(THEMES.flatMap((t) => c.themes[t]).some((x) => x.event === c.boundary!.event)).toBe(true);
      for (const t of THEMES) expect(c.themes[t].length).toBeLessThanOrEqual(TB.perTheme);
      // 国の数の収支: 章の前 + 成立 − 滅亡 = 章の終わり
      const before = c.number === 1 ? 0 : bookFact(h, `states@${c.from - 10}`).value, span = `${c.from}-${c.to}`;
      expect(before + bookFact(h, `born@${span}`).value - bookFact(h, `fell@${span}`).value).toBe(bookFact(h, `states@${c.to}`).value);
    }
    if (seed !== 'isekai') { histories.delete(seed); books.delete(seed); }
  });
});

describe('書き出し', () => {
  it('HTML の本文は照合した文とちょうど一致し、根拠の段は主張検査を通った段だけ', () => {
    const h = hist('isekai'), b = book('isekai'), html = textbookHtml(h, b, { world: 'isekai' });
    expect(bodyOf(html)).toEqual(bookTexts(b).map((t) => t.text));
    const steps = [...html.matchAll(/<li data-e>(.*?)<\/li>/g)].map((m) => unescape(m[1]));
    expect(steps).toEqual(b.chapters.flatMap((c) => THEMES.flatMap((t) => c.themes[t])).flatMap((x) => bookEvidence(h, x.event, verifyEventRecord(h, x.event).computed).map((s) => s.replace(/^→\s*/, ''))));
    // 本文・根拠・目次の外に、国名や出来事の題が出てこない
    const frame = unescape(html.replace(/<style>.*?<\/style>/s, '').replace(/<(\w+) data-[be]>.*?<\/\1>/g, '').replace(/<nav>.*?<\/nav>/s, '').replace(/<title>.*?<\/title>/g, '').replace(/<[^>]+>/g, ' '));
    for (const e of h.events) expect(frame.includes(e.title)).toBe(false);
    expect(frame).toMatch(/推定/);
    expect(frame).toMatch(/仮置き/);
    for (const n of BOOK_NOTES) expect(frame).toContain(n);
    expect(UNMODELED_RECORD_TERMS.test(frame)).toBe(false);
    expect(html).not.toMatch(/NaN|Infinity|undefined|<script|https?:/);
    expect((html.match(/<figure>/g) ?? []).length).toBe(3 + b.chapters.length); // 推移の図 2 枚・大陸の番号（46 周目）・章ごとの地図
  });
  it('改名した名前などの記号は、文字として書き出す', () => {
    const html = textbookHtml(hist('isekai'), book('isekai'), { world: '<b>&"', tx: (s) => `${s}<img src=x>` });
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<b>');
    expect(unescape(escapeHtml(`<a href="x">&'`))).toBe(`<a href="x">&'`);
  });
});

describe('照合が効くこと', () => {
  const h = () => hist('isekai');
  const entry = (b: Textbook) => b.chapters[1].themes.wars[0];
  const broken = (change: (b: Textbook) => void) => { const b = structuredClone(book('isekai')); change(b); return checkTextbook(h(), b).join('\n'); };
  it('文の書き足し・数の書き換え・名前の取り違えが見つかる', () => {
    const x = entry(book('isekai'));
    expect(checkBookText(h(), x)).toEqual([]);
    expect(checkBookText(h(), { ...x, text: `${x.text}人々は喜んだ。` }).join()).toContain('一覧にない文');
    expect(checkBookText(h(), { ...x, text: x.text.replace(/^\d+/, '9999') }).length).toBeGreaterThan(0);
    expect(checkBookText(h(), { ...x, names: [{ ...x.names[0], ref: 'title:0' }, ...x.names.slice(1)] }).join()).toContain('名前が記録と違う');
  });
  it('検査を通っていない根拠・別の出来事・章の年のずれが見つかる', () => {
    expect(broken((b) => { entry(b).evidence.push('→ 王が決断した'); })).toContain('根拠の段が検査の結果と違う');
    expect(broken((b) => { entry(b).event += 1; })).toContain('出来事と違う');
    expect(broken((b) => { b.chapters[1].to -= 10; })).toContain('年がつながらない');
  });
  it('題が記録と合わない出来事は、本文から外して数える', () => {
    const src = h(), k = entry(book('isekai')).event, events = src.events.slice();
    events[k] = { ...events[k], title: `${events[k].title}と大火` };
    const bad = { ...src, events } as History, b = buildTextbook(bad, 3000);
    expect(b.rejected.map((x) => x.event)).toContain(k);
    expect(bookTexts(b).some((t) => t.text.includes('大火'))).toBe(false);
  });
});

describe('歴史と画面', () => {
  it('歴史を変えず、表示の年より後の記録を使わない', () => {
    const h = hist('isekai'), before = JSON.stringify(historyDigest(h));
    const b = buildTextbook(h, 1500);
    const cut = { ...h, events: h.events.filter((e) => e.year <= 1500), snapshots: h.snapshots.filter((s) => s.year <= 1500), polities: h.polities.map((p) => (p.fell !== null && p.fell > 1500 ? { ...p, fell: null } : p)) } as History;
    expect(textbookHtml(cut, buildTextbook(cut, 1500), { world: 'isekai' })).toBe(textbookHtml(h, b, { world: 'isekai' }));
    expect(turnCandidates(h, 1500).every((c) => c.year <= 1500)).toBe(true);
    expect(JSON.stringify(historyDigest(h))).toBe(before);
  });
  it('0 年でも書き出せる', () => {
    const b = buildTextbook(hist('isekai'), 0);
    expect(b.chapters.map((c) => [c.from, c.to])).toEqual([[0, 0]]);
    expect(checkTextbook(hist('isekai'), b)).toEqual([]);
  });
  it('履歴タブの書き出しの欄', () => {
    const s = renderToStaticMarkup(createElement(TextbookSection, { h: hist('isekai'), year: 1500 }));
    expect(s).toContain('世界史の教科書（1500 年まで）');
    expect(s).toContain('新しいタブで読む');
    expect(s).toContain('HTML で保存');
  });
});
