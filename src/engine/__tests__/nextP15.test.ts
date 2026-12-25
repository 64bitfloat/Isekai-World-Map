// 次の作業 15 周目: 都市名の由来を規模で決める（小さいうちに別の言葉の国に移り大きく育った町は付け直す。大きかった町は引き継ぐ）
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, STATE_POP, simulateHistory, snapshotAt, type History, type Snapshot } from '../history';
import { CITY_RENAME, buildGazetteer, cityNameAt, cityNameBasis, cityOf, firstCultureRecords, renamedCitiesOf, walkCityNames } from '../gazetteer';
import { cityLabels } from '../mapStatus';
import { provinceName } from '../capitals';
import { HistorySession, DEFAULT_POLICY, parseSave } from '../historySession';
import { buildPhase1, newPhase1 } from '../continentSpec';

// ---- 合成の記録: 州 0 が町、州 1 が国 0（民族 0）の首都、州 2 が国 1（民族 1）の首都、州 3 が国 2（民族 1）の首都
type Row = { owner: number; pop: number; cul1?: number };
function synth(rows: Row[], step = 10): History {
  const snapshots = rows.map((r, k) => ({
    year: k * step,
    owner: Int16Array.from([r.owner, 0, 1, 2]),
    capital: Int32Array.from([1, 2, 3]),
    culture: Int16Array.from([0, 0, r.cul1 ?? 1, 1]),
    population: Float32Array.from([r.pop, 1e6, 1e6, 1e6]),
  })) as unknown as Snapshot[];
  return { snapshots } as unknown as History;
}
const FIRST = { culture: 0, year: 0 };
/** 0 年は国 0（同じ言葉）、10 年から国 1（別の言葉）の領地。人口は年ごとに pops */
const transfer = (p0: number, pops: number[]) => synth([{ owner: 0, pop: p0 }, { owner: 1, pop: p0 }, ...pops.map((pop) => ({ owner: 1, pop }))]);

describe('15 周目: 版と境目', () => {
  it('エンジン版 27・乱数版 3 のまま（名前の付け直しは歴史の計算・乱数に触れない）', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(27); // 次の作業 17 周目で 28（nextP17.test.ts で確かめる。名前の付け直しは今も歴史の計算に触れない）
    expect(HISTORY_RNG_VERSION).toBeGreaterThanOrEqual(3); // 次の作業 17 周目で 4
  });
  it('境目は建国に必要な人口（STATE_POP）・100 年・3 倍（仮置き。測定で決めた値）', () => {
    expect(CITY_RENAME).toEqual({ capPop: STATE_POP, holdYears: 100, growth: 3, minPop: STATE_POP });
  });
});

describe('15 周目: 付け直しの条件の境界（合成の記録）', () => {
  const grown = (n: number, v: number) => Array.from({ length: n }, () => v);
  it('条件を満たす: P0 5 万・支配 100 年・人口 15 万（3 倍）で、条件を初めて満たした記録の年に付け直す', () => {
    const wk = walkCityNames(transfer(50_000, grown(10, 150_000)), 0, FIRST);
    expect(wk.renames).toHaveLength(1);
    expect(wk.renames[0]).toMatchObject({ year: 110, since: 10, p0: 50_000, pop: 150_000, culture: 1, formerCulture: 0, polity: 1 });
    expect(wk.nameCulture).toBe(1);
  });
  it('P0 が境目ちょうど（15 万）なら引き継ぐ（育っても付け直さない）', () => {
    const wk = walkCityNames(transfer(CITY_RENAME.capPop, grown(30, 1e6)), 0, FIRST);
    expect(wk.renames).toEqual([]);
    expect(wk.run).toMatchObject({ p0: CITY_RENAME.capPop, polity: 1 });
  });
  it('P0 が境目のすぐ下なら、育てば付け直す', () => {
    const wk = walkCityNames(transfer(CITY_RENAME.capPop - 1, grown(10, 3 * CITY_RENAME.capPop)), 0, FIRST);
    expect(wk.renames).toHaveLength(1);
  });
  it('支配期間の不足: 90 年では付け直さず、100 年の記録で付け直す', () => {
    expect(walkCityNames(transfer(50_000, grown(9, 1e6)), 0, FIRST).renames).toEqual([]);
    expect(walkCityNames(transfer(50_000, grown(10, 1e6)), 0, FIRST).renames).toHaveLength(1);
  });
  it('人口の伸びの不足: P0 10 万で 29.9 万（3 倍未満）は付け直さない。30 万で付け直す', () => {
    expect(walkCityNames(transfer(100_000, grown(20, 299_000)), 0, FIRST).renames).toEqual([]);
    expect(walkCityNames(transfer(100_000, grown(20, 300_000)), 0, FIRST).renames).toHaveLength(1);
  });
  it('規模の不足: P0 3 万で 12 万（3 倍以上だが 15 万未満）は付け直さない', () => {
    expect(walkCityNames(transfer(30_000, grown(20, 120_000)), 0, FIRST).renames).toEqual([]);
  });
  it('持ち主が変わると区間は切れ、P0 は新しい区間の始まりで取り直す（同じ言葉の別の国でも）', () => {
    // 10 年に国 1（P0 5 万）、60 年に国 2（同じ民族 1、P0 20 万 = 境目以上）→ 国 2 の下では引き継ぐ
    const rows: Row[] = [{ owner: 0, pop: 50_000 }, ...grown(5, 0).map(() => ({ owner: 1, pop: 50_000 })), ...grown(20, 0).map(() => ({ owner: 2, pop: 200_000 }))];
    rows[6].pop = 200_000;
    const wk = walkCityNames(synth(rows), 0, FIRST);
    expect(wk.renames).toEqual([]);
    expect(wk.run).toMatchObject({ polity: 2, since: 60, p0: 200_000 });
  });
  it('支配者の言葉が変わると区間は切れる（同じ国でも）', () => {
    const rows: Row[] = [{ owner: 0, pop: 50_000 }, ...Array.from({ length: 6 }, () => ({ owner: 1, pop: 50_000 })), ...Array.from({ length: 10 }, () => ({ owner: 1, pop: 400_000, cul1: 5 }))];
    const wk = walkCityNames(synth(rows), 0, FIRST);
    // 70 年から支配者の言葉が 5 に変わり、新しい区間の P0 は 40 万（境目以上）→ 付け直さない
    expect(wk.renames).toEqual([]);
    expect(wk.run).toMatchObject({ culture: 5, since: 70, p0: 400_000 });
  });
  it('付け直した後、同じ言葉の国の下では二度と付け直さない。名前の言葉と同じ言葉の国の領地は区間にならない', () => {
    const wk = walkCityNames(transfer(50_000, grown(40, 1e6)), 0, FIRST);
    expect(wk.renames).toHaveLength(1);
    expect(wk.run).toBeNull();
    expect(walkCityNames(synth(Array.from({ length: 30 }, (_, k) => ({ owner: 0, pop: 10_000 * (k + 1) }))), 0, FIRST).renames).toEqual([]);
  });
  it('untilYear より後の記録は見ない（表示年までの判定）', () => {
    const h = transfer(50_000, grown(10, 150_000));
    expect(walkCityNames(h, 0, FIRST, 100).renames).toEqual([]);
    expect(walkCityNames(h, 0, FIRST, 110).renames).toHaveLength(1);
  });
});

describe('15 周目: 実際の歴史（isekai・alpha）', () => {
  const HS = ['isekai', 'alpha'].map((seed) => simulateHistory(generateWorld({ seed, terrainVersion: 3 })));
  it('付け直しはどのシードでも起き、付け直した記録はすべて記録から独立に計算し直した境目の条件を満たす', () => {
    for (const h of HS) {
      const gz = buildGazetteer(h);
      const ren = gz.features.filter((f) => f.kind === 'city' && f.renames?.length);
      expect(ren.length).toBeGreaterThan(0);
      for (const f of ren) {
        for (const r of f.renames!) {
          const at = snapshotAt(h, r.year), from = snapshotAt(h, r.since);
          expect(at.year).toBe(r.year);
          expect(from.population[f.province]).toBe(r.p0);
          expect(at.population[f.province]).toBe(r.pop);
          expect(r.p0).toBeLessThan(CITY_RENAME.capPop);
          expect(r.year - r.since).toBeGreaterThanOrEqual(CITY_RENAME.holdYears);
          expect(r.pop).toBeGreaterThanOrEqual(Math.max(CITY_RENAME.growth * r.p0, CITY_RENAME.minPop));
          expect(r.culture).not.toBe(r.formerCulture);
          // 移った年から付け直した年まで、同じ国・同じ支配者の言葉が続く
          for (let y = r.since; y <= r.year; y += 10) {
            const s = snapshotAt(h, y);
            expect(s.owner[f.province]).toBe(r.polity);
            expect(s.culture[s.capital[r.polity]]).toBe(r.culture);
          }
        }
        // 旧名が記録され、最初の付け直しの旧名は最初の名
        expect(f.renames![0].former).toBe(f.name);
        for (let k = 1; k < f.renames!.length; k++) expect(f.renames![k].former).toBe(f.renames![k - 1].name);
      }
    }
  });
  it('都市名は最初の名と付け直した名を合わせて重ならない', () => {
    for (const h of HS) {
      const names = buildGazetteer(h).features.filter((f) => f.kind === 'city').flatMap((f) => [f.name, ...(f.renames ?? []).map((r) => r.name)]);
      expect(new Set(names).size).toBe(names.length);
    }
  });
  it('表示年で名前が切り替わる: 付け直しの前の年は旧名、付け直した年から新名（地誌・州の名前・都市名の表示）', () => {
    const h = HS[0];
    const gz = buildGazetteer(h);
    const f = gz.features.find((x) => x.kind === 'city' && x.renames?.length)!;
    const r = f.renames![0];
    expect(cityOf(gz, f.province, r.year - 10)!.name).toBe(f.name);
    expect(cityOf(gz, f.province, r.year)!.name).toBe(r.name);
    expect(cityOf(gz, f.province, r.year)!.culture).toBe(r.culture);
    expect(cityOf(gz, f.province)!.name).toBe(f.name); // 年なしは最初の名
    expect(cityNameAt(gz, f.province, r.year)!.former).toEqual([f.name]);
    expect(provinceName(h, f.province, r.year - 10).name).toBe(f.name);
    expect(provinceName(h, f.province, r.year).name).toBe(r.name);
    expect(provinceName(h, f.province, r.year + 4).name).toBe(r.name); // 表示年は記録の年に丸める
    // 都市名の表示: どの年の一覧でも名前はその年の名
    for (const y of [r.year - 10, r.year, 3000]) for (const c of cityLabels(h, y)) expect(c.name).toBe(cityNameAt(gz, c.province, snapshotAt(h, y).year)!.name);
  });
  it('由来の説明は計算値で辿れる: 付け直しは移った年・P0・支配の年数・人口・倍率・境目を数で書く', () => {
    const h = HS[0];
    const gz = buildGazetteer(h);
    const f = gz.features.find((x) => x.kind === 'city' && x.renames?.length)!;
    const r = f.renames![0];
    const lines = cityNameBasis(h, f.province, r.year);
    const t = lines.find((x) => x.startsWith(`${r.year} 年に${r.former}`))!;
    expect(t).toBeTruthy();
    expect(t).toContain(`${r.since} 年に`);
    expect(t).toContain(`${(r.p0 / 1e4).toFixed(1)} 万人`);
    expect(t).toContain(`境目 ${CITY_RENAME.capPop / 1e4} 万人未満`);
    expect(t).toContain(`その下で ${r.year - r.since} 年`);
    expect(t).toContain(`${(r.pop / 1e4).toFixed(1)} 万人`);
    expect(t).toContain(`${(r.pop / r.p0).toFixed(1)} 倍`);
    // 付け直しの前の年の説明には付け直しの文がない
    expect(cityNameBasis(h, f.province, r.year - 10).some((x) => x.includes('へ付け直した'))).toBe(false);
    // 国の詳細の「付け直した都市」: 付け直した年の持ち主の一覧に載る
    expect(renamedCitiesOf(h, r.polity, r.year).some((x) => x.province === f.province)).toBe(true);
  });
  it('引き継いだ大きな町: 移った時点の P0 が境目以上なら、説明は P0 と境目を数で示して「引き継ぐ」と書く', () => {
    const h = HS[0];
    const fc = firstCultureRecords(h);
    const last = h.snapshots[h.snapshots.length - 1].year;
    const gz = buildGazetteer(h);
    const big = gz.features.filter((f) => f.kind === 'city').map((f) => ({ f, wk: walkCityNames(h, f.province, { culture: fc.culture[f.province], year: fc.year[f.province] }) })).find((x) => x.wk.run && x.wk.run.p0 >= CITY_RENAME.capPop && last - x.wk.run.since >= 200)!; // 次の作業17周目: 近海の時代絞りで歴史が変わりisekaiで300年以上の例がなくなった（付け直しの条件は100年、説明の検査自体は不変）
    expect(big).toBeTruthy();
    expect(cityOf(gz, big.f.province, last)!.name).toBe(cityOf(gz, big.f.province, big.wk.run!.since - 10)!.name);
    const t = cityNameBasis(h, big.f.province, last).find((x) => x.includes('引き継ぐ'))!;
    expect(t).toContain(`${(big.wk.run!.p0 / 1e4).toFixed(1)} 万人`);
    expect(t).toContain(`境目 ${CITY_RENAME.capPop / 1e4} 万人以上`);
  });
  it('地誌と由来の説明を作っても歴史（記録・出来事）は変わらない', () => {
    const h = simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }));
    const sig = (x: History) => `${x.events.length}|${x.snapshots.length}|${x.snapshots.reduce((a, s) => a + s.population.reduce((p, v) => p + v, 0) + s.owner.reduce((p, v) => p + v, 0), 0)}`;
    const before = sig(h);
    const gz = buildGazetteer(h);
    for (const f of gz.features.filter((x) => x.kind === 'city').slice(0, 50)) cityNameBasis(h, f.province, 3000);
    expect(sig(h)).toBe(before);
    expect(sig(HS[0])).toBe(before);
  }, 300_000);
});

describe('15 周目: 年送り・保存再生', () => {
  it('年送り: 進める前に決まった名前・付け直しは、さらに進めた歴史でも同じ（付け直しは記録の順にだけ依る）', () => {
    const spec = newPhase1({ seed: 'isekai', terrainVersion: 3 });
    const s = new HistorySession(buildPhase1(spec), spec, { ...DEFAULT_POLICY, tiers: [] });
    s.advance({ turns: 120 });
    const yA = s.history!.snapshots[s.history!.snapshots.length - 1].year;
    const A = buildGazetteer(s.history!).features.filter((f) => f.kind === 'city').map((f) => ({ p: f.province, name: f.name, ren: (f.renames ?? []).map((r) => `${r.year}:${r.name}`) }));
    s.advance({ turns: 120 });
    const gzB = buildGazetteer(s.history!);
    for (const a of A) {
      const b = cityOf(gzB, a.p)!;
      expect(b.name).toBe(a.name);
      expect((b.renames ?? []).filter((r) => r.year <= yA).map((r) => `${r.year}:${r.name}`)).toEqual(a.ren);
      expect(cityNameAt(gzB, a.p, yA)!.name).toBe(a.ren.length ? a.ren[a.ren.length - 1].split(':')[1] : a.name);
    }
  }, 300_000);
  it('保存再生: 保存（JSON）から再開した歴史でも、付け直しの記録と表示年の名前は同じ（保存の形は変えていない）', () => {
    const spec = newPhase1({ seed: 'isekai', terrainVersion: 3 });
    const s = new HistorySession(buildPhase1(spec), spec, { ...DEFAULT_POLICY, tiers: [] });
    s.advance({ turns: 200 });
    const save = parseSave(JSON.parse(JSON.stringify(s.save())))!;
    expect(Object.keys(save)).not.toContain('renames');
    const r = HistorySession.restore(buildPhase1(save.phase1), save);
    const key = (h: History) => buildGazetteer(h).features.filter((f) => f.kind === 'city').map((f) => `${f.province}:${f.name}:${(f.renames ?? []).map((x) => `${x.year}/${x.name}/${x.former}`).join(',')}`).join('|');
    expect(key(r.history!)).toBe(key(s.history!));
    expect(buildGazetteer(r.history!).features.some((f) => f.renames?.length)).toBe(true);
  }, 300_000);
});

describe('15 周目 余裕分 1: 年代記の航路の出来事から該当航路へ移る（表示のみ）', () => {
  it('発見・植民・交易の出来事の年に、その出来事の最初の国を選ぶと、その航路の線が出る（上限で省かれた分は件数に数える）', async () => {
    const { voyagePairs } = await import('../../renderer/voyageRoutes');
    for (const seed of ['isekai', 'alpha']) {
      const h = simulateHistory(generateWorld({ seed, terrainVersion: 3 }));
      const evs = h.events.filter((e) => e.kind === 'voyage' && e.polities.length && e.voyage && ['discover', 'colony', 'trade'].includes(e.voyage.stage)); // 17周目の漂着（route=-1・線を描かない）と初接触は対象外
      expect(evs.length).toBeGreaterThan(0);
      for (const e of evs) {
        const { pairs } = voyagePairs(h, e.year, e.polities[0]);
        expect(pairs.some((p) => p.route === e.voyage!.route), `${seed} ${e.year} 年 ${e.title}`).toBe(true);
      }
    }
  }, 300_000);
  // 49 周目の CI の修正: 交易を始めた国が同じターンの後の出来事で港の州を失うと（isekai 2650 年、版 31）、ターンの終わりの持ち主には残らない。
  // その年は出来事に記録された国でも線を出し、関わりのない国・次の年には出さない
  it('交易の出来事の国が、その年の終わりに港も到着の州も持っていなくても、その年の航路の線が出る（次の年と、関わりのない国には出ない）', async () => {
    const { voyagePairs } = await import('../../renderer/voyageRoutes');
    const h = simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }));
    const e = h.events.find((x) => x.kind === 'voyage' && x.voyage?.stage === 'trade' && x.polities.length > 1)!;
    expect(e).toBeDefined();
    const r = h.oceanRoutes![e.voyage!.route];
    const id = e.polities[0];
    // ターンの終わりの記録を「港も到着の州も別の国」に替えた写しで確かめる（特定の年の歴史に頼らない。発見・植民した国でもないことにする）
    const outsider = h.polities.findIndex((_, i) => !e.polities.includes(i));
    const lost = (s: Snapshot): Snapshot => {
      const owner = Int16Array.from(s.owner);
      owner[r.from] = outsider;
      owner[r.to] = outsider;
      return { ...s, owner };
    };
    const hh: History = {
      ...h,
      oceanRoutes: h.oceanRoutes!.map((x) => (x.id === r.id ? { ...x, polity: outsider, colonies: [] } : x)),
      snapshots: h.snapshots.map((s) => (s.year === e.year || s.year === e.year + 10 ? lost(s) : s)),
    };
    const has = (year: number, p: number) => voyagePairs(hh, year, p).pairs.some((x) => x.route === r.id);
    expect(has(e.year, id)).toBe(true);
    expect(has(e.year + 10, id)).toBe(false);
    const stranger = h.polities.findIndex((_, i) => i !== outsider && !e.polities.includes(i));
    expect(has(e.year, stranger)).toBe(false);
  }, 300_000);
});
