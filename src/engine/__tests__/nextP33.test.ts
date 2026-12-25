// 次の作業 33 周目（docs/fix-report.md 次の作業 33 周目）: 迎合派・排斥派の勢力比、国の類型、対立の強さ、魔族だけの土地の推定。
//  1. 版 30・乱数版 4 のまま、係数は仮置きの値
//  2. 動態の境界: 接触なし / 長期接触、危機なし / 大危機、危機の後の戻り、魔族の割合の両面
//  3. 類型の境界（魔族 0・だけの国・人間排斥・魔族排斥）
//  4. 6 シードの分布の固定、歴史の記録との照合、表示の文
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, STATE_POP, simulateHistory, snapshotAt, type History } from '../history';
import { UNMODELED_RECORD_TERMS } from '../claimAudit';
import { demonLand } from '../demonLand';
import {
  FA, FA_NOTE, FA_SPLIT_NOTE, FA_STRIFE, FA_WINDOW, FT, TYPE_NAME,
  acceptOf, crisisSize, demonRealms, factionStep, factionText, factionTurns, factionType, floorOf, livingTogether, nationCrises, nationFaction, neighborRealms, reactionOf, sidesText, strifeOf, strifeWord,
  type FactionState,
} from '../factions';

const histories = new Map<string, History>();
// 実例・分布を固定した試験なので、次の作業 49 周目より前の魔石の計算（crystalV30。版 30 と同じ歴史）で読む。版 31 の歴史は監査（6 シード）で確かめる
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 }), { crystalV30: true }));
  return histories.get(seed)!;
};
const YEARS = [500, 1000, 1500, 2000, 2500, 3000];
const alive = (h: History, year: number) => h.polities.map((p) => p.id).filter((id) => snapshotAt(h, year).capital[id] >= 0);
/** 同じ条件で n ターン進める */
const run = (s: FactionState, n: number, x: number, contact: number, crisis = 0) => {
  for (let k = 0; k < n; k++) s = factionStep(s, x, contact, crisis);
  return s;
};
const START: FactionState = { level: FA.start, surge: 0 };

describe('版と係数', () => {
  it('版 30・乱数版 4 のまま。係数と境目は仮置きの値', () => {
    expect([HISTORY_ENGINE_VERSION >= 30, HISTORY_RNG_VERSION]).toEqual([true, 4]);
    expect(FA).toEqual({ start: 0.4, top: 0.9, grow: 0.002, tradeW: 0.5, react: 0.4, reactX: 0.8, reactMax: 0.7, scar: 0.15, calm: 0.025, calmX: 2, floor: 0.4, wealthMin: 0.1 });
    expect([FT, FA_STRIFE, FA_WINDOW]).toEqual([{ present: 0.01, only: 0.9, low: 0.35, high: 0.55 }, { mid: 0.3, high: 0.6 }, 100]);
  });
});

describe('勢力比の動き', () => {
  it('接触がなければ、危機があっても動かない', () => {
    expect(run(START, 300, 0.3, 0)).toEqual(START);
    expect(run({ level: 0.6, surge: 0.2 }, 10, 0.3, 0, 1)).toEqual({ level: 0.6, surge: 0.2 });
  });

  it('平時は接触の強さと年数に応じてゆっくり増え、増え方は鈍り、上限を超えない', () => {
    const at = (years: number, c = 1) => acceptOf(run(START, years / 10, 0.1, c));
    const xs = [0, 100, 300, 1000, 3000].map((y) => at(y));
    for (let k = 1; k < xs.length; k++) expect(xs[k]).toBeGreaterThan(xs[k - 1]);
    expect(xs[1] - xs[0]).toBeLessThan(0.1);
    expect(at(200) - at(100)).toBeLessThan(at(100) - at(0));
    expect(xs[4]).toBeLessThanOrEqual(FA.top);
    expect(xs[4]).toBeGreaterThan(0.89);
    expect(at(1000, 0.1)).toBeLessThan(at(1000, 0.5));
  });

  it('危機の年に、大きさに比例して一気に減る', () => {
    const s = { level: 0.7, surge: 0 };
    const drop = (C: number) => acceptOf(factionStep(s, 0.1, 0.5, 0)) - acceptOf(factionStep(s, 0.1, 0.5, C));
    expect(drop(0.2)).toBeGreaterThan(0);
    expect(drop(0.4) / drop(0.2)).toBeGreaterThan(1.9);
    expect(drop(0.4) / drop(0.2)).toBeLessThan(2.1);
    // 大危機 1 回の減り方は、平時の 100 年分の増え方より大きい
    expect(drop(1)).toBeGreaterThan(acceptOf(run(s, 10, 0.1, 0.5)) - acceptOf(s));
    expect(acceptOf(factionStep(s, 1, 1, 1))).toBeGreaterThan(0);
  });

  it('鎮まった後の迎合派は、危機の前より少し低い（履歴が残る）。危機のなかった場合には追いつかない', () => {
    const before = { level: 0.7, surge: 0 };
    for (const x of [0.02, 0.2, 0.5]) for (const C of [0.1, 0.5, 1]) {
      // 接触がごく弱く、ほとんど増えない土地で 300 年待つ
      const hit = factionStep(before, x, 1e-6, C), after = run(hit, 30, x, 1e-6);
      expect(after.surge).toBeLessThan(0.001);
      expect(acceptOf(after)).toBeGreaterThan(acceptOf(hit));
      expect(acceptOf(after)).toBeLessThan(0.7);
      expect(acceptOf(after)).toBeGreaterThan(0.7 * (1 - FA.scar));
      // 接触の濃い土地ではまた増えるが、同じ年数の平時には届かない
      expect(acceptOf(run(factionStep(before, x, 1, C), 30, x, 1))).toBeLessThan(acceptOf(run(before, 31, x, 1)));
    }
    // 大きい危機ほど、戻った後の水準も低い
    const back = (C: number) => run(factionStep(before, 0.2, 1e-6, C), 30, 0.2, 1e-6).level;
    expect(back(1)).toBeLessThan(back(0.5));
    expect(back(0.5)).toBeLessThan(back(0.1));
  });

  it('魔族の割合が高いほど、危機の反動は大きく、鎮まるのは早く、下限は高い', () => {
    expect(reactionOf(0.3, 0.5)).toBeGreaterThan(reactionOf(0.02, 0.5));
    expect(reactionOf(1, 1)).toBe(FA.reactMax);
    expect(reactionOf(0.5, 0)).toBe(0);
    const s = { level: 0.7, surge: 0.3 };
    expect(factionStep(s, 0.4, 1e-6, 0).surge).toBeLessThan(factionStep(s, 0.02, 1e-6, 0).surge);
    expect([floorOf(0), floorOf(0.5)]).toEqual([0, 0.2]);
    // 大危機が続いても、下限に近づくだけで割らない
    const low = run({ level: 0.21, surge: 0 }, 50, 0.5, 1e-6, 1).level;
    expect(low).toBeGreaterThanOrEqual(0.2);
    expect(low).toBeLessThan(0.205);
  });

  it('危機の合わせ方: なければ 0、1 つが 1 なら 1、和は超えない', () => {
    const c = { famine: 0, defeat: 0, wealth: 0, contact: 0, epidemic: 0 };
    expect(crisisSize(c)).toBe(0);
    expect(crisisSize({ ...c, defeat: 1 })).toBe(1);
    expect(crisisSize({ ...c, famine: 0.5, wealth: 0.5 })).toBe(0.75);
  });
});

describe('国の類型と対立の強さの境界', () => {
  it('境目ちょうどの扱い', () => {
    expect([0, 0.0099].map((x) => factionType(x, 0.1))).toEqual(['none', 'none']);
    expect([0.349, 0.35, 0.549, 0.55].map((a) => factionType(0.01, a))).toEqual(['antiDemon', 'divided', 'divided', 'coexist']);
    expect([0.349, 0.35].map((a) => factionType(0.5, a))).toEqual(['antiDemon', 'divided']);
    expect([0.349, 0.35, 0.8].map((a) => factionType(0.51, a))).toEqual(['antiHuman', 'demonMajority', 'demonMajority']);
    expect([factionType(0.899, 0.5), factionType(0.9, 0.1), factionType(1, 0.9)]).toEqual(['demonMajority', 'demonOnly', 'demonOnly']);
  });
  it('対立は、勢力が半々で少ない側の種族も多いほど強い。片方の種族だけなら 0', () => {
    expect([strifeOf(0, 0.5), strifeOf(1, 0.5), strifeOf(0.3, 0), strifeOf(0.3, 1)]).toEqual([0, 0, 0, 0]);
    expect(strifeOf(0.2, 0.5)).toBe(1);
    expect(strifeOf(0.1, 0.5)).toBeCloseTo(0.5, 9);
    expect(strifeOf(0.3, 0.8)).toBeCloseTo(0.4, 9);
    expect([0.29, 0.3, 0.6].map(strifeWord)).toEqual(['弱い', '中くらい', '強い']);
    expect([livingTogether(0), livingTogether(0.1), livingTogether(0.5), livingTogether(0.95)].map((v) => +v.toFixed(6))).toEqual([0, 0.5, 1, 0.25]);
  });
  it('割合の表示は、和が 100% で、境目の反対側に見えない', () => {
    for (const a of [0.1, 0.3499, 0.35, 0.5, 0.5499, 0.55, 0.899]) {
      const [p, q] = sidesText(a).map(parseFloat);
      expect(p + q).toBeCloseTo(100, 9);
      for (const m of [FT.low, FT.high]) expect(p < m * 100).toBe(a < m);
    }
  });
});

// 500〜3000 年の 500 年ごとの国の数
const TYPES: Record<string, Record<string, number>> = {
  isekai: { none: 145, divided: 39, coexist: 140, demonMajority: 10, untouched: 1 },
  alpha: { none: 213, coexist: 43, divided: 37, demonMajority: 3, antiDemon: 2 },
  bravo: { none: 156, demonMajority: 27, coexist: 144, divided: 42, antiDemon: 1 },
  charlie: { none: 213, divided: 40, antiDemon: 6, coexist: 59, demonMajority: 9 },
  delta: { none: 148, coexist: 104, divided: 49, demonMajority: 10, antiDemon: 1 },
  echo: { divided: 38, none: 164, coexist: 56, demonMajority: 8, untouched: 1, antiDemon: 2 },
};

describe.each(Object.keys(TYPES))('6 シード: %s', (seed) => {
  it('類型の分布・割れた記録・表示の文', () => {
    const h = hist(seed);
    const count: Record<string, number> = {};
    for (const y of YEARS) {
      const realms = demonRealms(h, y);
      for (const id of alive(h, y)) {
        const f = nationFaction(h, id, y)!;
        count[f.type] = (count[f.type] ?? 0) + 1;
        expect(f.accept).toBeCloseTo(f.level - f.surge, 12);
        for (const k of f.splits) {
          const e = h.events[k];
          expect(['civilwar', 'collapse', 'secession']).toContain(e.kind);
          expect(e.year > y - FA_WINDOW && e.year <= y).toBe(true);
          expect(e.kind === 'secession' ? e.polities[1] : e.split!.from).toBe(id);
        }
        const t = factionText(h, f, realms), all = [t.label, t.text, ...t.computed, ...t.notes].join(' ');
        expect(t.label.startsWith(TYPE_NAME[f.type])).toBe(true);
        expect(t.label.includes('迎合派と排斥派が割れる国') || !t.label.includes('・迎合派') || f.weighed > 0).toBe(true);
        for (const w of [FA_NOTE, FA_SPLIT_NOTE, '仮置き', 'どれも歴史の国としては成立していない']) expect(all).toContain(w);
        for (const c of t.computed) expect(c).toContain('計算済み');
        expect(all).not.toMatch(/NaN|Infinity|undefined|null/);
        expect(UNMODELED_RECORD_TERMS.test(all)).toBe(false);
      }
    }
    expect(count).toEqual(TYPES[seed]);
  }, 120_000);

  it('迎合派は時とともに増える: 接触の濃い土地と世界の平均は 500 年より 3000 年が高く、薄い土地も大きくは減らない', () => {
    const h = hist(seed), turns = factionTurns(h);
    const mean = (year: number, ok: (c: number) => boolean) => {
      const T = turns[year / 10];
      let w = 0, a = 0;
      T.level.forEach((l, i) => { if (T.contact[i] > 0 && ok(T.contact[i])) { const d = demonLand(h, i, year), q = d.human + d.demons; w += q; a += q * (l - T.surge[i]); } });
      return a / w;
    };
    expect(mean(3000, (c) => c >= 0.2)).toBeGreaterThan(mean(500, (c) => c >= 0.2) + 0.1);
    expect(mean(3000, () => true)).toBeGreaterThan(mean(500, () => true));
    expect(mean(3000, (c) => c < 0.2)).toBeGreaterThan(mean(500, (c) => c < 0.2) - 0.06);
  });

  it('魔族だけの土地: 無主で魔族が人より多い州だけからなり、国とは重ならない', () => {
    const h = hist(seed);
    for (const y of [1000, 3000]) {
      const owner = snapshotAt(h, y).owner, rs = demonRealms(h, y), seen = new Set<number>();
      for (const r of rs) {
        for (const i of r.provinces) { expect(owner[i]).toBe(-1); expect(demonLand(h, i, y).majority).toBe(true); expect(seen.has(i)).toBe(false); seen.add(i); }
        expect(r.stateSize).toBe(r.demons >= STATE_POP);
        expect(r.only).toBe(r.share >= FT.only);
        expect(r.since).toBeLessThanOrEqual(y);
      }
      expect(seen.size).toBe(h.map.provinces.filter((_, i) => owner[i] < 0 && demonLand(h, i, y).majority).length);
      for (const id of alive(h, y)) for (const r of neighborRealms(h, id, y, rs)) expect(r.stateSize).toBe(true);
    }
  });
});

describe('短い間だけ現れる類型の実例', () => {
  it('人間排斥派の強い国（bravo）: 危機の直後に現れ、鎮まると魔族が多数の国に戻る', () => {
    const h = hist('bravo');
    const at = (y: number) => nationFaction(h, 102, y)!.type;
    expect([660, 670, 680].map(at)).toEqual(['antiHuman', 'antiHuman', 'antiHuman']);
    expect(at(700)).toBe('demonMajority');
    expect(nationFaction(h, 102, 660)!.crises.length).toBeGreaterThan(0);
  });
  it('魔族だけの国（charlie）: 歴史の国の中では 1 国だけが、推定で人 1 割以下になる', () => {
    const f = nationFaction(hist('charlie'), 466, 2700)!;
    expect(f.type).toBe('demonOnly');
    expect(f.share).toBeGreaterThan(FT.only);
    expect(factionText(hist('charlie'), f).label.startsWith('魔族だけの国')).toBe(true);
  });
});

describe('危機の数え方と、歴史を変えないこと', () => {
  it('富の落ち込みは、交易網を引き直した年には数えない', () => {
    const h = hist('isekai'), redraw = new Set(h.trade.map((t) => t.year));
    let off = 0;
    h.snapshots.forEach((s, k) => { for (const c of nationCrises(h, k).values()) if (c.wealth > 0) { expect(redraw.has(s.year)).toBe(false); expect(c.wealth).toBeGreaterThanOrEqual(FA.wealthMin); off++; } });
    expect(off).toBeGreaterThan(20);
    expect(nationCrises(h, 0).size).toBe(0);
  });
  it('存在しない国は null。読み取りの前後で記録が変わらない。係数を渡しても既定の値の控えと混ざらない', () => {
    const h = hist('isekai');
    expect(nationFaction(h, -1, 3000)).toBeNull();
    expect(nationFaction(h, h.polities.find((p) => p.fell !== null && p.fell < 3000)!.id, 3000)).toBeNull();
    const s = snapshotAt(h, 3000), pop = s.population.slice(), own = s.owner.slice(), n = h.events.length, id = alive(h, 3000).find((i) => nationFaction(h, i, 3000)!.type === 'coexist')!;
    const a = nationFaction(h, id, 3000)!.accept, b = nationFaction(h, id, 3000, { ...FA, scar: 0.6 })!.accept;
    expect(b).toBeLessThan(a);
    expect(nationFaction(h, id, 3000)!.accept).toBe(a);
    expect([s.population, s.owner, h.events.length]).toEqual([pop, own, n]);
  });
});
