// 次の作業 32 周目（docs/fix-report.md 次の作業 32 周目）: 魔物・魔族との関係の分類、人と切り離した魔族の人口の推定、魔石の残存年数と代替の推定。
//  1. 版 30・乱数版 4 のまま
//  2. 関係の分類: 境界（魔族 0・境目ちょうど・高割合 × 低脅威/高脅威）、6 シードの分布、「割合が高いのに無関心」0 件
//  3. 魔族の土地: 人 0 の州、計算済みの割合が 5 割に届かないこと、6 シードの州数
//  4. 魔石: 在庫の収支との照合、境界（鉱床なし・備蓄だけ・枯渇済み・人口 0）、枯渇の出来事の答え合わせ、6 シードの分布、表示の文
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { CRYSTAL_ACCUM_YEARS, CRYSTAL_DEMAND, DEPLETED, HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, MIL_DEMAND, simulateHistory, snapshotAt, type History } from '../history';
import { demonOrigin } from '../demons';
import { nationPopulation } from '../demonPopulation';
import { DEMON_COEXIST_MIN, DEMON_PRESENT_MIN, MONSTER_LABEL, MONSTER_THREAT_HIGH, MONSTER_THREAT_LOW, monsterRelationOf, nationTraits, sharePct } from '../nationTraits';
import { DL_NOTE, DL_PER_KM2, demonLand, demonLandText, nationDemonLand } from '../demonLand';
import {
  CD_ASSUMPTIONS, CD_HALF, CD_HORIZON, CD_NOTE, CD_SUB_MIN, CD_TRADE_NOTE, CD_WINDOW, SUBSTITUTES,
  coverDemand, crystalSupplyOf, crystalText, depositOutlook, halfLife, mainSubstitute, nationCrystal, roughYears, spareMining, type DepositOutlook,
} from '../crystalDepletion';
import { UNMODELED_RECORD_TERMS } from '../claimAudit';

const histories = new Map<string, History>();
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 })));
  return histories.get(seed)!;
};
const YEARS = [500, 1000, 1500, 2000, 2500, 3000];
const alive = (h: History, year: number) => h.polities.map((p) => p.id).filter((id) => snapshotAt(h, year).capital[id] >= 0);

describe('版と係数', () => {
  it('版 30・乱数版 4 のまま。係数は仮置きの値', () => {
    expect([HISTORY_ENGINE_VERSION >= 30, HISTORY_RNG_VERSION]).toEqual([true, 4]);
    expect([MONSTER_THREAT_HIGH, MONSTER_THREAT_LOW, DEMON_COEXIST_MIN, DEMON_PRESENT_MIN]).toEqual([0.3, 0.1, 0.05, 0.01]);
    expect([DL_PER_KM2, CD_WINDOW, CD_HORIZON, CD_HALF, CD_SUB_MIN]).toEqual([2, 100, 1000, 0.5, 0.1]);
  });
});

describe('魔物・魔族との関係の分類', () => {
  const of = (threat: number, demonShare: number, o: { marchMonsters?: boolean; spiritual?: boolean } = {}) =>
    monsterRelationOf({ threat, demonShare, marchMonsters: false, spiritual: false, ...o });

  it('脅威が低い国は魔族の割合で分け、境目ちょうどは共存側に入れる', () => {
    expect(of(0, 0)).toBe('indifferent');
    expect(of(0.05, 0.0099)).toBe('indifferent');
    expect(of(0.05, 0.01)).toBe('partial');
    expect(of(0.05, 0.0499)).toBe('partial');
    expect(of(0.05, 0.05)).toBe('coexist');
    expect(of(0, 0.9)).toBe('coexist');
    // ユーザー指摘の例: 人口 83.0 百万人のうち魔族 5.8 百万人・脅威 < 0.1
    expect(of(0.05, 5.8 / 83)).toBe('coexist');
  });

  it('脅威が中程度・高い国と、魔物の脅威から生まれた辺境伯領は、魔族の割合によらず前の規則のまま', () => {
    for (const share of [0, 0.03, 0.3, 0.9]) {
      expect(of(0.3, share)).toBe('conflict');
      expect(of(0.0, share, { marchMonsters: true })).toBe('conflict');
      expect(of(0.1, share)).toBe('wary');
      expect(of(0.29, share, { spiritual: true })).toBe('coexist');
    }
  });

  it('割合の表示は、丸めても境目の反対側に見えない', () => {
    expect(sharePct(0.0499, [0.01, 0.05])).toBe('4.99%');
    expect(sharePct(0.05, [0.01, 0.05])).toBe('5.0%');
    expect(sharePct(0.00999, [0.01, 0.05])).toBe('0.999%');
    expect(sharePct(0.1349, [0.01, 0.05])).toBe('13%');
  });
});

// 分類（対立・警戒・共存・一部で共存・無関心）と、魔石の見通し、魔族が多い州（世界、3000 年）。500〜3000 年の 500 年ごとの国の数。次の作業 49 周目（版 31、魔石の売買・生成。CRYSTAL_SOLID = 0.005 の最終の係数）で固定し直した。
// 次の作業 50 周目（版 32）: 勝った側の戦争の費用と、取った土地の統合の時間で歴史が変わり（国の興亡・領土・人口・備蓄）、版 32 の実測に固定し直した。
// 次の作業 51 周目（版 33）: 灌漑地の塩分で歴史が変わり、版 33 の実測に固定し直した。
// 次の作業 52 周目（版 34）: 大噴火で歴史が変わり、版 34 の実測に固定し直した。
// 次の作業 53 周目（版 35）: 疫病で歴史が変わり、版 35 の実測に固定し直した。
// 分類の条件・境目・不変条件（魔族の多い国が無関心にならない等）は変えていない
const REL: Record<string, Record<string, number>> = {
  isekai: { conflict: 26, wary: 33, coexist: 72, partial: 34, indifferent: 134 },
  alpha: { conflict: 9, wary: 3, coexist: 19, partial: 43, indifferent: 244 },
  bravo: { conflict: 64, wary: 53, coexist: 51, partial: 31, indifferent: 109 },
  charlie: { conflict: 33, wary: 17, coexist: 23, partial: 41, indifferent: 201 },
  delta: { conflict: 62, wary: 21, coexist: 66, partial: 50, indifferent: 158 },
  echo: { conflict: 9, wary: 17, coexist: 37, partial: 38, indifferent: 169 },
};
const CRY: Record<string, Record<string, number>> = {
  isekai: { none: 148, lasting: 79, some: 23, half: 33, depleted: 13, idle: 3 },
  alpha: { none: 190, lasting: 67, some: 18, half: 32, depleted: 11 },
  bravo: { none: 191, lasting: 53, some: 23, half: 25, depleted: 16 },
  charlie: { none: 142, lasting: 83, some: 27, half: 41, depleted: 20, reserve: 1, idle: 1 },
  delta: { none: 181, lasting: 76, some: 23, half: 46, depleted: 28, reserve: 2, idle: 1 },
  echo: { none: 144, lasting: 57, some: 16, half: 38, depleted: 14, reserve: 1 },
};
const MAJ: Record<string, number> = { isekai: 19, alpha: 43, bravo: 40, charlie: 45, delta: 35, echo: 55 };

const clean = (all: string) => {
  expect(all).not.toMatch(/NaN|Infinity|undefined|null/);
  expect(UNMODELED_RECORD_TERMS.test(all)).toBe(false);
};

describe.each(Object.keys(REL))('6 シード: %s', (seed) => {
  it('関係の分類が人口の内訳と合い、魔族の多い国が無関心にならない。分布の固定', () => {
    const h = hist(seed);
    const count: Record<string, number> = {};
    for (const y of YEARS) for (const id of alive(h, y)) {
      const m = nationTraits(h, id, y)!.monsters, np = nationPopulation(h, id, y);
      const v = (l: string) => m.facts.find((f) => f.label.startsWith(l))!.value;
      count[m.kind] = (count[m.kind] ?? 0) + 1;
      expect(v('住民のうち魔族の割合')).toBeCloseTo(np.demonShare, 9);
      expect(v('領内の魔族の人口')).toBeCloseTo(np.demon, 0);
      if (np.demonShare >= DEMON_PRESENT_MIN) expect(m.kind).not.toBe('indifferent');
      if (m.kind === 'indifferent') expect(v('魔物の脅威')).toBeLessThan(MONSTER_THREAT_LOW);
      const text = [...m.chain, ...nationTraits(h, id, y)!.story].join(' ');
      expect(text).toContain(`「${MONSTER_LABEL[m.kind]}」`);
      if (np.demon >= 1) expect(text).toContain(`魔族は住民の ${sharePct(np.demonShare, [DEMON_PRESENT_MIN, DEMON_COEXIST_MIN])}`);
      expect(text).toContain('仮置き');
      clean(m.chain.join(' '));
    }
    expect(count).toEqual(REL[seed]);
  }, 120_000);

  it('魔族の土地: 計算済みの割合は 5 割に届かず、人と切り離すと魔族が多い州が出る', () => {
    const h = hist(seed);
    const P = h.map.provinces;
    expect(Math.max(...P.map((_, i) => demonOrigin(h.world, P, i).share))).toBeLessThan(0.5);
    expect(P.filter((_, i) => demonLand(h, i, 3000).majority).length).toBe(MAJ[seed]);
    for (const id of alive(h, 3000)) {
      const c = nationDemonLand(h, id, 3000)!;
      expect(c.own.computed / Math.max(1, nationPopulation(h, id, 3000).demon)).toBeCloseTo(nationPopulation(h, id, 3000).demon >= 1 ? 1 : 0, 6);
      const t = demonLandText(c);
      expect(t.label).toContain('推定');
      expect(t.computed[0]).toContain('計算済み');
      const all = [t.label, t.text, ...t.computed, ...t.notes].join(' ');
      for (const w of [DL_NOTE, '仮置き']) expect(all).toContain(w);
      clean(all);
    }
  });

  it('魔石: 供給の式が歴史の収支と合い、見通しの分布と文', () => {
    const h = hist(seed);
    const L = h.snapshots[h.snapshots.length - 1].crystalLedger;
    const supply = crystalSupplyOf(h).reduce((a, b) => a + b, 0);
    expect((supply * CRYSTAL_ACCUM_YEARS) / L.initial).toBeCloseTo(1, 6);
    expect((supply * 10 * h.snapshots.length) / L.supplied).toBeCloseTo(1, 6);
    const count: Record<string, number> = {}, empty: string[] = [];
    for (const y of YEARS) for (const id of alive(h, y)) {
      const c = nationCrystal(h, id, y)!;
      count[c.state] = (count[c.state] ?? 0) + 1;
      if (c.cover) expect(SUBSTITUTES.reduce((a, k) => a + c.cover![k], 0)).toBeCloseTo(1, 9);
      expect(c.runOut !== null).toBe(c.state === 'half');
      const t = crystalText(h, c);
      expect(t.label).toContain('推定');
      expect(t.text).toContain('推定');
      expect(t.computed[0]).toContain('歴史の計算（計算済み）');
      const all = [t.label, t.text, ...t.computed, ...t.notes].join(' ');
      for (const w of [CD_NOTE, CD_ASSUMPTIONS]) expect(all).toContain(w);
      // 代替の内訳と輸入の注記は一緒に出る。内訳がないのは需要 0 = 住む人のいない国だけ（次の作業 53 周目: bravo 1500 年 マリク。戦争で首都を失い、人の住めない 1 州だけが残った国）
      expect(all.includes(CD_TRADE_NOTE)).toBe(c.cover !== null);
      if (!c.cover) { expect(nationPopulation(h, id, y).total).toBe(0); empty.push(`${y} ${h.polities[id].name}`); }
      clean(all);
    }
    expect(count).toEqual(CRY[seed]);
    expect(empty).toEqual(seed === 'bravo' ? ['1500 マリク'] : []);
  }, 120_000);

  it('答え合わせ: 枯渇した鉱床は 100 年前の見通しでも減り続けていて、残存年数は実際の 0.4〜2 倍', () => {
    const h = hist(seed);
    const seen = new Set<number>();
    for (const e of h.events) {
      if (e.kind !== 'deplete' || seen.has(e.province!)) continue;
      seen.add(e.province!);
      expect(depositOutlook(h, e.province!, e.year)!.state).toBe('depleted');
      const d = depositOutlook(h, e.province!, e.year - 100)!;
      expect(d.state).toBe('finite');
      expect(d.years).toBeGreaterThan(40);
      expect(d.years).toBeLessThan(200);
    }
    expect(seen.size).toBeGreaterThan(20);
  });
});

describe('魔族の土地の境界', () => {
  it('人が 0 の州: 計算済みは 0、推定は土地とマナから出る。変異の系統は 0', () => {
    const h = hist('isekai');
    const s = snapshotAt(h, 3000);
    const empty: History = { ...h, snapshots: [...h.snapshots.slice(0, -1), { ...s, population: new Float32Array(s.population.length) }] };
    const i = h.map.provinces.findIndex((_, k) => demonOrigin(h.world, h.map.provinces, k).emergence > 0.5);
    const x = demonLand(empty, i, 3000);
    expect([x.human, x.computed, x.mutate]).toEqual([0, 0, 0]);
    expect(x.uplift).toBeGreaterThan(0);
    expect(x.uplift).toBe(demonLand(h, i, 3000).uplift);
    expect(x.majority).toBe(true);
    // マナの薄い州はどちらも 0
    const j = h.map.provinces.findIndex((_, k) => demonOrigin(h.world, h.map.provinces, k).emergence === 0);
    expect(demonLand(h, j, 3000)).toMatchObject({ demons: 0, computed: 0, majority: false });
    expect(nationDemonLand(h, -1, 3000)).toBeNull();
  });
});

describe('魔石の境界', () => {
  const dep = (province: number, mined: number, years: number): DepositOutlook => ({ province, state: 'finite', stock: 1, initial: 1, supply: 0, mined, left: 1, years });

  it('半分の時期: 残存年数の短い順に採掘を足す。掘っていなければ出ない', () => {
    expect(halfLife([])).toBe(Infinity);
    expect(halfLife([dep(0, 0, Infinity)])).toBe(Infinity);
    expect(halfLife([dep(0, 5, 300), dep(1, 5, Infinity)])).toBe(300);
    expect(halfLife([dep(0, 4, 300), dep(1, 6, Infinity)])).toBe(Infinity);
    expect(halfLife([dep(0, 1, 50), dep(1, 6, 200), dep(2, 3, 900)])).toBe(200);
  });

  it('代替: 結晶化 → 魔族の魔法 → 輸入の余地 → 節約の順に、不足の分だけ埋める', () => {
    expect(coverDemand(0, 0, 0)).toEqual({ supply: 0, demon: 0, trade: 0, save: 1 });
    expect(coverDemand(2, 1, 1)).toEqual({ supply: 1, demon: 0, trade: 0, save: 0 });
    expect(coverDemand(0.25, 0.25, 9)).toEqual({ supply: 0.25, demon: 0.25, trade: 0.5, save: 0 });
    expect(mainSubstitute(coverDemand(0.09, 0.09, 0.09))).toBe('save');
    expect(mainSubstitute(coverDemand(0.1, 0, 0))).toBe('supply');
    expect(mainSubstitute(coverDemand(0, 0.2, 0.1))).toBe('demon');
    expect(mainSubstitute(coverDemand(0, 0, 0.5))).toBe('trade');
    expect([roughYears(9.9), roughYears(44), roughYears(540)]).toEqual(['10 年未満', '約 40 年', '約 550 年']);
  });

  it('鉱床なし・備蓄だけ・枯渇済み・人口 0・滅びた国', () => {
    const h = hist('isekai');
    const s = snapshotAt(h, 3000);
    const list = alive(h, 3000).map((id) => nationCrystal(h, id, 3000)!);
    const none = list.find((c) => c.state === 'none')!;
    expect([none.deposits.length, none.years, none.first]).toEqual([0, 0, null]);
    const edit = (o: Partial<typeof s>): History => ({ ...h, snapshots: [...h.snapshots.slice(0, -1), { ...s, ...o }] });
    // 備蓄だけ: 需要の 50 年分を持たせる
    const crystalReserve = s.crystalReserve.slice();
    crystalReserve[none.id] = 50 * (CRYSTAL_DEMAND + MIL_DEMAND) * none.population;
    const r = nationCrystal(edit({ crystalReserve }), none.id, 3000)!;
    expect(r.state).toBe('reserve');
    expect(r.years).toBeCloseTo(50, 3);
    // 在庫 0: 枯渇済み。採掘の余力も 0
    const has = list.find((c) => c.state === 'lasting')!;
    const dry = edit({ crystalStock: new Float32Array(s.crystalStock.length) });
    expect(nationCrystal(dry, has.id, 3000)).toMatchObject({ state: 'depleted', years: 0, runOut: null });
    expect(spareMining(dry, has.id, 3000)).toBe(0);
    // 境目ちょうど（初期の DEPLETED）は枯渇済み（歴史の判定と同じ ≤）
    const d = has.deposits[0], crystalStock = s.crystalStock.slice();
    crystalStock[d.province] = d.initial * DEPLETED * (1 - 1e-6);
    expect(depositOutlook(edit({ crystalStock }), d.province, 3000)!.state).toBe('depleted');
    // 人口 0: 需要がなく、代替は出さない
    const empty = nationCrystal(edit({ population: new Float32Array(s.population.length) }), has.id, 3000)!;
    expect([empty.demand, empty.cover, empty.main]).toEqual([0, null, null]);
    clean(Object.values(crystalText(h, empty)).flat().join(' '));
    expect(nationCrystal(h, h.polities.find((p) => p.fell !== null && p.fell < 3000)!.id, 3000)).toBeNull();
    expect(depositOutlook(h, h.map.provinces.findIndex((p) => !p.resources.includes('manaCrystal')), 3000)).toBeNull();
  });

  it('輸入だけが頼りの国が 6 シードのどこかにある（鉱床がなく、交易網でつながる国に採掘の余力がある）', () => {
    const h = hist('bravo');
    const c = YEARS.flatMap((y) => alive(h, y).map((id) => nationCrystal(h, id, y)!)).find((x) => x.state === 'none' && x.main === 'trade')!;
    expect(c.partners.length).toBeGreaterThan(0);
    for (const o of c.partners) expect(spareMining(h, o, c.year)).toBeGreaterThan(0);
    expect(crystalText(h, c).label).toBe('領内に鉱床がない（推定、主な代替は輸入の余地）');
  });
});
