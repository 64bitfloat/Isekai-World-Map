// 次の作業 31 周目（docs/fix-report.md 次の作業 31 周目）: 説得力 10 件の次の組、家畜の広がりと用途の推定（表示だけの最小形）。
//  1. 版 30・乱数版 4 のまま
//  2. 境界: 農耕なし・人口 0・牧畜の収容力なし・接触なし・滅びた国・途中までの歴史
//  3. 6 シード: 始まりの年と経路が記録と合う、分布の固定
//  4. 表示: 推定・仮置き・計算済みとの区別、未計算の出来事の語を入れない
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, simulateHistory, snapshotAt, tradeAt, type History } from '../history';
import { linkOpenAt } from '../provinces';
import { SPECIALTY_MIN, provinceAvailableFrom, provinceEnv, provinceSuitability } from '../specialties';
import {
  DM_ASSUMPTIONS, DM_MANA_FOOD_MAX, DM_NOTE, DM_SCOPE, DM_USE_MIN, DM_WIDE_MIN, HERD_IDS, HERD_ROUTES,
  herdArrivals, herdText, herdUses, nationHerds, provinceHerds, type NationHerds,
} from '../domestication';
import { UNMODELED_RECORD_TERMS } from '../claimAudit';

const histories = new Map<string, History>();
// 実例・分布を固定した試験なので、次の作業 49 周目より前の魔石の計算（crystalV30。版 30 と同じ歴史）で読む。版 31 の歴史は監査（6 シード）で確かめる
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 }), { crystalV30: true }));
  return histories.get(seed)!;
};
const YEARS = [500, 1000, 1500, 2000, 2500, 3000];
const nations = (h: History, years = YEARS): NationHerds[] =>
  years.flatMap((y) => h.polities.map((p) => nationHerds(h, p.id, y)).filter((c): c is NationHerds => c !== null));

describe('版と係数・用途', () => {
  it('版 30・乱数版 4 のまま。係数は仮置きの値', () => {
    expect([HISTORY_ENGINE_VERSION >= 30, HISTORY_RNG_VERSION]).toEqual([true, 4]);
    expect([DM_MANA_FOOD_MAX, DM_USE_MIN, DM_WIDE_MIN]).toEqual([2, 0.1, 0.5]);
  });

  it('用途: 系統がなければなし。役畜は耕作の土地だけ、乳・食肉はマナの上限まで（境目ちょうどは含む）', () => {
    const env = { agriculture: 10, pastoral: 5, magicBiomass: DM_MANA_FOOD_MAX };
    expect(herdUses([], env)).toEqual([]);
    expect(herdUses(['wool'], env)).toEqual(['meat', 'wool']);
    expect(herdUses(['horse'], env)).toEqual(['meat', 'draft', 'riding']);
    expect(herdUses(['cheese'], env)).toEqual(['meat', 'milk', 'draft']);
    expect(herdUses(['wool', 'horse', 'cheese'], { ...env, magicBiomass: DM_MANA_FOOD_MAX + 1e-9 })).toEqual(['wool', 'draft', 'riding']);
    expect(herdUses(['horse', 'cheese'], { ...env, agriculture: 4 })).toEqual(['meat', 'milk', 'riding']);
    expect(herdUses(['horse'], { ...env, agriculture: 0, pastoral: 0 })).toEqual(['meat', 'riding']);
  });
});

describe('境界', () => {
  it('農耕の始まりの記録がない州は、特産の到達年があっても届いていない', () => {
    const h = hist('isekai');
    const i = HERD_IDS.flatMap((x) => herdArrivals(h)[x]).find((x) => x.route === 'own')!.province;
    const agricultureYear = Float32Array.from(h.agricultureYear);
    agricultureYear[i] = NaN;
    const none: History = { ...h, agricultureYear };
    for (const x of HERD_IDS) expect(herdArrivals(none)[x][i]).toMatchObject({ year: Infinity, route: null, from: -1 });
    expect(provinceHerds(none, i, 3000)).toMatchObject({ reached: [], kept: [], uses: [] });
  });

  it('人口 0 なら、届いていても飼っていない。割合は 0（NaN にしない）', () => {
    const h = hist('isekai');
    const s = snapshotAt(h, 3000);
    const c = nations(h, [3000]).find((x) => x.state === 'wide')!;
    const empty: History = { ...h, snapshots: [...h.snapshots.slice(0, -1), { ...s, population: new Float32Array(s.population.length) }] };
    const e = nationHerds(empty, c.id, 3000)!;
    expect([e.population, e.keptShare, e.state]).toEqual([0, 0, 'unsuited']);
    for (const u of Object.values(e.uses)) expect(u).toEqual({ provinces: 0, share: 0 });
  });

  it('牧畜の収容力がない州・環境適性が下限未満の州は、届いても飼っていない', () => {
    const h = hist('isekai');
    let barren = 0, poor = 0;
    h.map.provinces.forEach((_, i) => {
      const p = provinceHerds(h, i, 3000);
      if (!(provinceEnv(h, i).pastoral > 0)) { barren++; expect(p.kept).toEqual([]); }
      for (const x of p.reached) if (provinceSuitability(h, x)[i] < SPECIALTY_MIN) { poor++; expect(p.kept).not.toContain(x); }
    });
    expect(barren).toBeGreaterThan(0);
    expect(poor).toBeGreaterThan(0);
  });

  it('接触なし: 隣接・交易網・農耕の起点がない写しでは、起点を作らず「不明」とする（独自はそのまま）', () => {
    const h = hist('isekai');
    // 到達年は元の歴史で決まる量なので、先に元の歴史の経路を求め、その州の接触だけを消した写しと比べる
    const target = herdArrivals(h).horse.find((x) => x.route === 'neighbor' && x.year <= 3000)!;
    const i = target.province;
    const cut: History = {
      ...h,
      farmingOrigins: h.farmingOrigins!.filter((o) => o.province !== i),
      trade: h.trade.map((t) => ({ ...t, edges: t.edges.filter((e) => e.a !== i && e.b !== i) })),
      // 州の側の隣接だけを消す（隣の州からの隣接は残るので、到達年は変わらない）
      map: { ...h.map, provinces: h.map.provinces.map((p) => (p.id === i ? { ...p, links: [] } : p)) },
    };
    expect(herdArrivals(cut).horse[i]).toMatchObject({ year: target.year, route: 'unknown', from: -1 });
  });

  it('滅びた国・ない国は null', () => {
    const h = hist('isekai');
    expect(nationHerds(h, h.polities.find((p) => p.fell !== null && p.fell < 3000)!.id, 3000)).toBeNull();
    expect(nationHerds(h, -1, 3000)).toBeNull();
    expect(nationHerds(h, 1e6, 3000)).toBeNull();
  });

  it('途中までの歴史でも、同じ年の国の値は変わらない（後の年の記録を使わない）', () => {
    const h = hist('isekai');
    const short: History = { ...h, snapshots: h.snapshots.slice(0, 151), trade: h.trade.filter((t) => t.year <= 1500), farmingOrigins: h.farmingOrigins!.filter((o) => o.year <= 1500) };
    const list = nations(short, [1500]);
    expect(list.some((c) => c.state === 'wide')).toBe(true);
    for (const c of list) expect(c).toEqual(nationHerds(h, c.id, 1500));
  });
});

// 国の内訳は 500〜3000 年の 500 年ごとの国の数
const DIST: Record<string, { none: number; unsuited: number; some: number; wide: number }> = {
  isekai: { none: 140, unsuited: 64, some: 76, wide: 55 },
  alpha: { none: 121, unsuited: 48, some: 80, wide: 49 },
  bravo: { none: 153, unsuited: 55, some: 77, wide: 85 },
  charlie: { none: 168, unsuited: 40, some: 76, wide: 43 },
  delta: { none: 107, unsuited: 59, some: 87, wide: 59 },
  echo: { none: 130, unsuited: 42, some: 72, wide: 25 },
};

describe.each(Object.keys(DIST))('6 シード: %s', (seed) => {
  it('始まりの年と経路が、特産の到達年・農耕の始まり・隣接・交易網・領土の記録と合う', () => {
    const h = hist(seed);
    for (const herd of HERD_IDS) {
      const all = herdArrivals(h)[herd];
      const reached = provinceAvailableFrom(h, herd);
      const seen = new Set<string>();
      for (const x of all) {
        const farm = h.agricultureYear[x.province];
        expect(x.year).toBe(Number.isNaN(farm) ? Infinity : Math.max(reached[x.province], farm));
        if (!(x.year <= 3000)) continue;
        seen.add(x.route!);
        if (x.from < 0) { expect(['own', 'unknown']).toContain(x.route); continue; }
        expect(all[x.from].year).toBeLessThanOrEqual(x.year);
        const link = h.map.provinces[x.province].links.some((l) => l.to === x.from && linkOpenAt(l, x.year));
        const edge = tradeAt(h, x.year).edges.some((e) => (e.a === x.province && e.b === x.from) || (e.b === x.province && e.a === x.from));
        const s = snapshotAt(h, Math.ceil(x.year / 10) * 10);
        const same = s.owner[x.province] >= 0 && s.owner[x.province] === s.owner[x.from];
        if (x.route === 'settle') expect(h.farmingOrigins!.find((o) => o.province === x.province)).toMatchObject({ from: x.from, year: x.year });
        else expect(link || edge).toBe(true);
        if (x.route === 'rule') expect(same).toBe(true);
        if (x.route === 'trade') expect([edge, same]).toEqual([true, false]);
        if (x.route === 'neighbor') expect([edge, same]).toEqual([false, false]);
      }
      for (const r of ['own', 'rule', 'trade', 'neighbor']) expect(seen).toContain(r);
    }
  });

  it('国の内訳の固定（どれか 1 つに張り付かない）、値の範囲、表示の文', () => {
    const h = hist(seed);
    const list = nations(h);
    const count = (s: string) => list.filter((c) => c.state === s).length;
    expect({ none: count('none'), unsuited: count('unsuited'), some: count('some'), wide: count('wide') }).toEqual(DIST[seed]);
    for (const c of list) {
      for (const u of Object.values(c.uses)) {
        expect(u.share).toBeGreaterThanOrEqual(0);
        expect(u.share).toBeLessThanOrEqual(c.keptShare + 1e-12);
      }
      for (const x of c.herds) {
        expect(HERD_ROUTES.reduce((a, r) => a + x.routes[r], 0)).toBe(x.provinces);
        expect(x.first === null).toBe(x.provinces === 0);
        if (x.first) expect(x.first.year).toBeLessThanOrEqual(c.year);
      }
      const t = herdText(h, c);
      const all = [t.label, t.text, ...t.computed, ...t.notes].join(' ');
      expect(t.label).toContain('推定');
      expect(t.text).toContain('推定');
      expect(t.computed[0]).toContain('歴史の計算（計算済み）');
      for (const w of [DM_NOTE, DM_SCOPE, DM_ASSUMPTIONS, '仮置き']) expect(all).toContain(w);
      expect(all).not.toMatch(/NaN|Infinity|undefined/);
      expect(UNMODELED_RECORD_TERMS.test(all)).toBe(false);
    }
  });
});

describe('代表例', () => {
  it('alpha: 毛・馬・乳とも独自の地を領土に持つ国は、始まりの年と経路を示す', () => {
    const h = hist('alpha');
    const c = nations(h, [3000]).find((x) => x.herds.every((y) => y.first?.route === 'own'))!;
    expect(c.herds.map((x) => x.first!.year)).toEqual([180, 220, 220]);
    const t = herdText(h, c);
    expect(t.label).toBe('広く飼う（推定、主な用途 食肉・乳・役畜・騎乗）');
    expect(t.notes.join(' ')).toContain('独自に飼いならした');
  });
});
