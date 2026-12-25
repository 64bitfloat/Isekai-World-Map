// 次の作業 54 周目（docs/fix-report.md 次の作業 54 周目）: 53 周目のレビューの P2 3 件（表示と文言だけ。歴史の計算は変えない）。
// 1 流行中の大流行と履歴の件数、2 分布表の年の読み方、3 国の特色と年代記で結びつける国の違い
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EpidemicStatsBody, NationEpidemicImpact } from '../../components/EpidemicImpact';
import { filterEvents, NO_FILTER } from '../../components/eventFilter';
import { EventItem } from '../../components/NationTab';
import { EPIDEMIC_RULES, NATION_SCOPE_NOTE, epidemicEventNote, epidemicsTo, isMajor, isOngoing, landEpidemic, majorCountText, nationEpidemics, worldEpidemics } from '../epidemicView';
import { HISTORY_STEP, HISTORY_YEARS, simulateHistory, snapshotAt, type HistEvent, type History } from '../history';
import { generateWorld } from '../world';

const made = new Map<string, History>();
const of = (seed: string): History => made.get(seed) ?? (made.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 }))), made.get(seed)!);
const plain = (x: string) => x.replace(/<[^>]+>/g, '');
const stats = (h: History, year: number) => renderToStaticMarkup(createElement(EpidemicStatsBody, { h, year }));
const inHistory = (h: History, year: number): HistEvent[] => filterEvents(h.events, { ...NO_FILTER, group: 'epidemic' }, year);
const majors = (h: History, year: number) => worldEpidemics(h, year).filter((x) => isMajor(x.epidemic, x.lost));
const years = Array.from({ length: HISTORY_YEARS / HISTORY_STEP + 1 }, (_, k) => k * HISTORY_STEP);

describe('P2-1: 流行中の大流行', () => {
  it.each(['isekai', 'charlie'])('%s: どの表示年でも、統計の大流行 − 流行中 = 履歴の件数。判定は歴史の計算が決めた終わりと合う', (seed) => {
    const h = of(seed); let going = 0;
    for (const y of years) {
      const xs = majors(h, y), on = xs.filter((x) => isOngoing(x.epidemic, y)); going += on.length;
      expect(xs.length - on.length, `${y}`).toBe(inHistory(h, y).length);
      for (const e of epidemicsTo(h, y)) expect(isOngoing(e, y), `${e.year}@${y}`).toBe(e.end === null || e.end > y + HISTORY_STEP);
    }
    expect(going).toBeGreaterThan(0);
  });
  it('先の終わりを読まない: 表示年より後の記録を消し、終わりを書き換えても、判定と画面は同じ', () => {
    const h = of('isekai');
    for (const y of [2980, 2990]) {
      const cut: History = { ...h, epidemics: epidemicsTo(h, y).map((e) => ({ ...e, hits: e.hits.filter((x) => x.turn <= y), end: null })) };
      expect(stats(cut, y)).toBe(stats(h, y));
    }
  });
  it('既定の世界の 2980 → 2990 年: 2980 年は統計 6 回・履歴 5 件で、差の 1 回に「流行中」が付く。2990 年は件数が一致して印が消える', () => {
    const h = of('isekai'), a = stats(h, 2980), b = stats(h, 2990), row = (html: string) => plain(html.split('<tr').find((x) => x.includes('始まり: 2970 年'))!);
    expect([majors(h, 2980).length, inHistory(h, 2980).length, majors(h, 2990).length, inHistory(h, 2990).length]).toEqual([6, 5, 6, 6]);
    expect(plain(a)).toContain('大流行（死者が世界の人口の 1% 以上）6 回'); expect(plain(b)).toContain('大流行（死者が世界の人口の 1% 以上）6 回');
    expect(row(a)).toContain('・大流行・流行中'); expect(a.match(/・流行中/g)).toHaveLength(1);
    expect(row(b)).toContain('・大流行'); expect(b).not.toContain('・流行中');
    for (const t of [a, b]) expect(plain(t)).toContain('履歴・年代記には、流行が終わった記録の年に載る');
    expect(plain(a)).toContain('大流行のうち 1 回が流行中で、履歴・年代記にはまだ載っていない'); expect(plain(b)).not.toContain('まだ載っていない');
    expect(majorCountText([], 2980)).not.toContain('流行中で');
  });
});

describe('P2-2: 分布表の年', () => {
  const md = readFileSync('docs/audit/epidemic-distribution-p53.md', 'utf8');
  it('列の名前が、記録年と到達年・回復の数え始めを区別し、被害の前の人口の数え方を書く', () => {
    for (const x of ['| 開始年→最終到達の記録年 | 最後の州の到達年 |', '元の数に戻るまで（最後に被害を計上した記録年から）', '一斉に数えた人口ではない', '最大 9 年早い']) expect(md).toContain(x);
    expect(md).not.toContain('始まり→最後の州'); expect(EPIDEMIC_RULES.join('')).toContain('一斉に数えた人口ではない');
  });
  it.each(['isekai', 'charlie'])('%s: 表の年と回復の年数が歴史の記録と合い、到達年は画面の年と同じ', (seed) => {
    const h = of(seed), rows = md.split('\n').filter((l) => l.startsWith(`| ${seed} |`)).map((l) => l.split('|').map((x) => x.trim()));
    const want = h.epidemics!.map((e) => landEpidemic(h, e, HISTORY_YEARS)!).filter((x) => isMajor(x.epidemic, x.lost)).map((x) => {
      const turn = Math.max(...x.hits.map((v) => v.turn)); expect(x.to - turn).toBeGreaterThanOrEqual(0); expect(x.to - turn).toBeLessThan(HISTORY_STEP);
      return [`${x.epidemic.year}→${turn}`, `${x.to}`, x.back === null ? '3000 年までに戻らない' : `${x.back - turn} 年`];
    });
    expect(want.length).toBeGreaterThan(0); expect(rows.map((r) => [r[2], r[3], r.at(-2)])).toEqual(want);
  });
});

describe('P2-3: 特色と年代記で結びつける国', () => {
  it('記事: 折りたたんだ題の行に「世界全体」、開くと値の範囲と載る国を書く。ほかの出来事には書かない', () => {
    const h = of('isekai'), html = (e: HistEvent) => plain(renderToStaticMarkup(createElement(EventItem, { e, h }))), e = inHistory(h, 2990).at(-1)!;
    for (const x of ['世界全体', '減った人口は、世界全体の値', '始まりの区画を領有している国にだけ載る', '「特色」の「疫病の影響」']) expect(html(e)).toContain(x);
    expect(renderToStaticMarkup(createElement(EventItem, { e, h })).split('</summary>')[0]).toContain('世界全体');
    expect(html(h.events.find((x) => x.kind === 'eruption')!)).not.toContain('世界全体の値');
    expect(epidemicEventNote({ polities: [] })).toContain('どの国の年代記にも載らない');
  });
  it('記事の国は、終わりを記録した年の 1 つ前の記録で始まりの州を領有していた国', () => {
    for (const seed of ['isekai', 'charlie']) for (const e of inHistory(of(seed), HISTORY_YEARS)) {
      const o = snapshotAt(of(seed), e.year - HISTORY_STEP).owner[e.province!]; expect(e.polities).toEqual(o >= 0 ? [o] : []);
    }
  });
  it('流行の途中で始まりの州の持ち主が変わった例（charlie 1550〜1570 年）: 年代記は後の国、特色は届いた時の国に出る', () => {
    const h = of('charlie'), e = h.epidemics!.find((x) => x.year === 1550)!, ev = inHistory(h, HISTORY_YEARS).find((x) => h.epidemics![x.epidemic!] === e)!;
    const before = snapshotAt(h, 1550).owner[e.province], after = ev.polities[0]; expect(ev.year).toBe(1570); expect([before, after].every((x) => x >= 0)).toBe(true); expect(after).not.toBe(before);
    const has = (id: number, y: number) => nationEpidemics(h, id, y)!.list.some((x) => x.epidemic === e);
    expect([has(before, 1550), has(after, 1570)]).toEqual([true, false]);
    expect(h.events.filter((x) => x.kind === 'epidemic' && x.polities.includes(before))).not.toContain(ev);
    const t = plain(renderToStaticMarkup(createElement(NationEpidemicImpact, { h, id: after, year: 1570 })));
    expect(t).toContain(NATION_SCOPE_NOTE.replaceAll('州', '区画')); expect(epidemicEventNote(ev)).toContain('被害を受けた国とも違うことがある');
  });
});
