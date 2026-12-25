// 次の作業 37 周目（docs/fix-report.md 次の作業 37 周目）: 婚姻の素地と人質の素地の推定。
//  1. 版 30・乱数版 4 のまま、係数は仮置きの値
//  2. 婚姻の素地・人質の素地の核の境界
//  3. 6 シードの分布の固定（区分・人質・感度）と、組の値が両方の国から見て同じこと
//  4. 服属した国が残らないこと（人質の素地に数えない理由）
//  5. 表示の文: 推定・仮置き・出来事として言い切らない
//  6. 歴史を変えないこと、先の年を使わないこと、画面の行
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, simulateHistory, snapshotAt, type History } from '../history';
import { UNMODELED_RECORD_TERMS } from '../claimAudit';
import {
  MH, MH_HIGH, MH_KEEP_MAX, MH_MID, MH_NOTE, MH_SUBMIT_NOTE, TIE_VARIANTS,
  hostageParts, hostageRange, nationTies, rangeHolds, tieGrade, tieParts, tieRange, tieRangeText, tiesText, type NationTie, type TieFacts,
} from '../dynasticTies';
import { TiesLine } from '../../components/NationTab';

const histories = new Map<string, History>();
// 実例・分布を固定した試験なので、次の作業 49 周目より前の魔石の計算（crystalV30。版 30 と同じ歴史）で読む。版 31 の歴史は監査（6 シード）で確かめる
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 }), { crystalV30: true }));
  return histories.get(seed)!;
};
const alive = (h: History, y: number) => Array.from(snapshotAt(h, y).capital).flatMap((c, id) => (c >= 0 ? [id] : []));
/** 組ごとに 1 件（番号の小さい国から見た値） */
const pairs = (h: History, y: number): NationTie[] => alive(h, y).flatMap((id) => nationTies(h, id, y)!.filter((x) => x.facts.a === id));

describe('版と係数', () => {
  it('版 30・乱数版 4 のまま。近さの重みの和は 1', () => {
    expect([HISTORY_ENGINE_VERSION >= 30, HISTORY_RNG_VERSION]).toEqual([true, 4]);
    expect(MH.base + MH.faith + MH.language + MH.trade + MH.match + MH.league).toBeCloseTo(1, 12);
    expect([MH_HIGH, MH_MID, MH_KEEP_MAX]).toEqual([0.5, 0.25, 60]);
  });
  it('感度の確認は、抑えの大きさ以外の係数をそれぞれ半分と 2 倍', () => {
    expect(TIE_VARIANTS.length).toBe(2 * (Object.keys(MH).length - 1));
    for (const v of TIE_VARIANTS) expect((Object.keys(MH) as (keyof typeof MH)[]).filter((k) => v.p[k] !== MH[k]).length).toBe(1);
  });
});

describe('婚姻の素地の核の境界', () => {
  const base: Parameters<typeof tieParts>[0] = { contactYears: 100, dynastic: true, sinceWar: Infinity, faith: 1, language: 1, flow: 0.5, match: 1, sinceLeague: 0 };
  it('すべてそろえば 1、接触がなければ 0', () => {
    expect(tieParts(base).value).toBeCloseTo(1, 12);
    expect(tieParts({ ...base, contactYears: 0 }).value).toBe(0);
    expect(tieParts({ ...base, contactYears: 5000, flow: 9 }).value).toBeCloseTo(1, 12);
  });
  it('戦争の直後は下がり、年とともに戻る。王の家が続かない政体は半分', () => {
    const at = (sinceWar: number) => tieParts({ ...base, sinceWar }).value;
    expect(at(0)).toBeCloseTo(0.3, 12);
    expect(at(40)).toBeCloseTo(1 - 0.7 / Math.E, 12);
    expect(at(10)).toBeLessThan(at(50));
    expect(tieParts({ ...base, dynastic: false }).value).toBeCloseTo(0.5, 12);
  });
  it('近さの条件は、どれを足しても下がらない。共通の側は 50 年まで', () => {
    const bare = { ...base, faith: 0 as const, language: 0 as const, flow: 0, match: 0, sinceLeague: Infinity }, v0 = tieParts(bare).value;
    expect(v0).toBeCloseTo(MH.base, 12);
    for (const more of [{ faith: 0.5 as const }, { language: 0.5 as const }, { flow: 0.1 }, { match: 0.2 }, { sinceLeague: 50 }]) expect(tieParts({ ...bare, ...more }).value).toBeGreaterThan(v0);
    expect(tieParts({ ...bare, sinceLeague: 60 }).value).toBe(v0);
  });
  it('抑えは力が釣り合うほど大きく、同じ国教の下げ幅 0.45 を超えない', () => {
    expect([tieParts(base).restraint, tieParts({ ...base, match: 0 }).restraint]).toEqual([0.45, 0.225]);
  });
  it('区分の境目', () => { expect([0.5, 0.4999, 0.25, 0.2499].map(tieGrade)).toEqual(['high', 'mid', 'mid', 'low']); });
});

describe('人質の素地の核の境界', () => {
  it('戦争の直後に大きな痛手と圧倒的な優位なら 1。年で薄れ、60 年を超えたら 0', () => {
    expect(hostageParts({ since: 0, loss: 0.3, winnerShare: 1 }).value).toBe(1);
    expect(hostageParts({ since: 30, loss: 0.3, winnerShare: 1 }).value).toBeCloseTo(1 / Math.E, 12);
    expect(hostageParts({ since: 60, loss: 1, winnerShare: 1 }).value).toBeGreaterThan(0);
    expect(hostageParts({ since: 70, loss: 1, winnerShare: 1 }).value).toBe(0);
  });
  it('今は負けた側の方が大きければ、優位と抑えは 0', () => {
    const x = hostageParts({ since: 0, loss: 0.15, winnerShare: 0.4 });
    expect([x.edge, x.restraint, x.value]).toEqual([0, 0, 0.25]);
  });
});

it('範囲の文: 区分が動くなら言い切らない', () => {
  expect(tieRangeText({ lo: 0.3, hi: 0.6 })).toMatch(/0\.30〜0\.60。区分は係数しだいで変わる/);
  expect(tieRangeText({ lo: 0.3, hi: 0.4 })).toContain('区分は変わらない');
});

/** シード → 3000 年の [国, 接触のある組], [婚姻の素地: 高め・中くらい・低め], [人質の素地: 高め・中くらい・低め], 係数を振っても婚姻の区分が動かない組 */
const DIST: Record<string, [number[], number[], number[], number]> = {
  isekai: [[36, 76], [25, 15, 36], [3, 2, 1], 27],
  alpha: [[46, 97], [33, 34, 30], [1, 2, 4], 30],
  bravo: [[56, 130], [40, 29, 61], [0, 0, 7], 53],
  charlie: [[45, 105], [20, 29, 56], [1, 1, 5], 38],
  delta: [[37, 66], [18, 13, 35], [0, 0, 6], 34],
  echo: [[45, 91], [30, 30, 31], [1, 3, 3], 30],
};
const GRADES = ['high', 'mid', 'low'] as const;

describe.each(Object.keys(DIST))('6 シード: %s', (seed) => {
  it('3000 年の素地と感度の分布', () => {
    const h = hist(seed), xs = pairs(h, 3000);
    expect([
      [alive(h, 3000).length, xs.length], GRADES.map((g) => xs.filter((x) => x.tie.grade === g).length),
      GRADES.map((g) => xs.filter((x) => x.hostage?.grade === g).length), xs.filter((x) => rangeHolds(tieRange(x.facts))).length,
    ]).toEqual(DIST[seed]);
  }, 120_000);

  it('組の値はどちらの国から見ても同じ。値は 0〜1 で、もとの値は振った範囲の中', () => {
    const h = hist(seed);
    for (const y of [500, 1000, 2000, 3000]) for (const id of alive(h, y)) for (const x of nationTies(h, id, y)!) {
      const back = nationTies(h, x.other, y)!.find((q) => q.other === id)!;
      expect(back.facts).toEqual(x.facts);
      const r = tieRange(x.facts);
      expect(x.tie.value >= r.lo && x.tie.value <= r.hi && r.lo >= 0 && r.hi <= 1 + 1e-12).toBe(true);
      if (!x.hostage) continue;
      const q = hostageRange(x.facts.hostage!), f = x.facts.hostage!;
      expect(x.hostage.value >= q.lo && x.hostage.value <= q.hi && q.hi <= 1).toBe(true);
      expect([back.gives, x.gives].filter(Boolean).length).toBe(1);
      expect(h.events.some((e) => e.kind === 'war' && e.year === f.year && e.success && e.roles!.attacker === f.winner && e.roles!.defender === f.loser)).toBe(true);
      expect(f.since).toBeLessThanOrEqual(MH_KEEP_MAX);
      // 州を失った戦争だけを数えるので、痛手は必ず正（同じ年に分立したばかりの国でも 0 にしない）
      expect(f.loss > 0 && f.loss < 1).toBe(true);
    }
  }, 120_000);

  it('服属・講和の後の併合の記録では、負けた国がその年に消える（従う国として残らない）', () => {
    const h = hist(seed), gone = h.events.filter((e) => e.kind === 'annex' && (e.outcome?.how === 'submit' || e.outcome?.how === 'peaceAnnex'));
    expect(gone.length).toBeGreaterThan(0);
    for (const e of gone) expect(snapshotAt(h, e.year).capital[e.outcome!.loser]).toBe(-1);
  });

  it('表示の文: 推定・仮置きを出し、縁組や人質を出来事として言い切らない', () => {
    const h = hist(seed);
    for (const y of [500, 1000, 2000, 3000]) for (const id of alive(h, y)) {
      const t = tiesText(h, id, y)!, text = [t.label, t.text, ...t.computed, ...t.notes].join(' ');
      expect(t.label).toContain('推定');
      expect(t.text).toContain('推定');
      for (const need of ['仮置き', MH_NOTE, MH_SUBMIT_NOTE]) expect(text).toContain(need);
      expect(text).not.toMatch(/NaN|Infinity|undefined|null/);
      expect(text).not.toMatch(/婚姻した|結婚した|嫁い|婚姻を結んだ|人質を(送っ|取っ|出し|差し出し)|同盟を結んだ|条約を結んだ/);
      expect(UNMODELED_RECORD_TERMS.test(text)).toBe(false);
      expect(t.state === 'alone').toBe(nationTies(h, id, y)!.length === 0);
    }
  });
});

describe('不変と画面', () => {
  it('読み取りで記録を変えない。存在しない国は null', () => {
    const h = hist('isekai'), s = snapshotAt(h, 3000), own = s.owner.slice(), pop = s.population.slice(), events = h.events.length;
    for (const id of alive(h, 3000)) tiesText(h, id, 3000);
    expect([s.owner, s.population, h.events.length]).toEqual([own, pop, events]);
    expect([nationTies(h, -1, 3000), tiesText(h, -1, 3000), tiesText(h, 99999, 3000)]).toEqual([null, null, null]);
  });
  it('先の年の記録を使わない: 2000 年で切った歴史でも、2000 年の素地は同じ', () => {
    const h = hist('isekai'), until = <T extends { year: number }>(xs: T[]) => xs.filter((x) => x.year <= 2000);
    const cut: History = { ...h, snapshots: until(h.snapshots), trade: until(h.trade), events: until(h.events) };
    const facts = (x: History): TieFacts[] => pairs(x, 2000).map((q) => q.facts);
    expect(facts(cut)).toEqual(facts(h));
  });
  it('画面の行に、推定の別と区分が出る。付け替えた国の名前を使える', () => {
    const h = hist('isekai'), id = alive(h, 3000).find((x) => nationTies(h, x, 3000)![0]?.tie.grade === 'high')!;
    const html = renderToStaticMarkup(createElement(TiesLine, { h, id, year: 3000 }));
    expect(html).toContain('婚姻と人質の素地: ');
    expect(html).toMatch(/の可能性が \d+ か国.*（推定）/);
    expect(html).toContain('data-testid="nation-ties"');
    expect(tiesText(h, id, 3000, (x) => `国名${x}`)!.text).toContain(`国名${nationTies(h, id, 3000)![0].other}`);
  });
});
