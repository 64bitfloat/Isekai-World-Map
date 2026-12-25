// 次の作業 12 周目: 海洋横断・大陸間接触・海流の第一歩
//  1. 外洋の航路（voyage.ts）: 帆走の日数 = 距離 ÷（帆走の速さ × 追い風の係数 + 海流の追い成分）。往路・復路を別に計算する
//  2. 歴史（history.ts、エンジン版 26）: 外洋航海の能力（時代・港・沿岸人口）→ 発見（往復とも航続日数以内）→ 交易（交易網の流れ）→ 植民。
//     陸路・近海の海路でつながらないまとまりで面積の大きいものには独立の農耕の起源を置く
//  3. 海流の内訳（climate.ts currentParts）は気候の計算と同じ式。表示（説明）は同じ内訳を使う
// 閾値は docs/fix-report.md 次の作業 12 周目の測定に基づく
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, simulateHistory, snapshotAt, type History } from '../history';
import { COLONY, INDEPENDENT_CRADLE_AREA, NAV, SAIL, linkComponents, navigation, oceanField, sailStep, sailable } from '../voyage';
import { CURRENT_MAXD, basinDistances, computeOceanCurrents, currentExplain, currentParts, oceanMask } from '../climate';
import { auditEvent, expectedTitle, verifyEventRecord } from '../claimAudit';
import { explainCell } from '../explain';
import { getGrid } from '../sphere';
import type { World } from '../../types/world';

const g = getGrid();
const worlds = new Map<string, World>();
const world = (seed: string) => {
  if (!worlds.has(seed)) worlds.set(seed, generateWorld({ seed, terrainVersion: 3 }));
  return worlds.get(seed)!;
};
const histories = new Map<string, History>();
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(world(seed)));
  return histories.get(seed)!;
};
const SEEDS = ['isekai', 'alpha', 'delta'];
/** まとまり G の最初の接触（G を出発か到着とする航路の発見）の年。なければ Infinity */
const firstContact = (h: History, grp: number) => Math.min(Infinity, ...(h.oceanRoutes ?? []).filter((r) => r.fromGroup === grp || r.toGroup === grp).map((r) => r.year));

describe('版と定数', () => {
  it('歴史エンジン版 26 以上・乱数版 3（航路の判定は乱数を使わない）', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(26); // 次の作業 13 周目で 27（nextP13.test.ts で確かめる）
    expect(HISTORY_RNG_VERSION).toBeGreaterThanOrEqual(3); // 次の作業 17 周目で 4（nextP17.test.ts で確かめる）
    expect(hist('isekai').engineVersion).toBe(HISTORY_ENGINE_VERSION);
  });
  it('外洋航海の能力: 時代の始まりの前・港がない・沿岸人口が基準未満なら航続日数 0。時代と人口が満ちれば最大', () => {
    expect(navigation(NAV.eraStart, 1e7, true).capable).toBe(false);
    expect(navigation(NAV.eraFull, 1e7, false).capable).toBe(false);
    expect(navigation(NAV.eraFull, NAV.coastalPopMin * 0.99, true).capable).toBe(false);
    expect(navigation(NAV.eraFull, NAV.coastalPopFull, true).range).toBeCloseTo(NAV.rangeDays, 9);
    expect(navigation((NAV.eraStart + NAV.eraFull) / 2, NAV.coastalPopFull, true).range).toBeCloseTo(NAV.rangeDays / 2, 6);
  });
});

describe('海流: 気候の計算と説明が同じ内訳', () => {
  it('currentParts で作り直した流れは気候の計算値（currentU/V）と一致し、平滑化前の海面水温偏差も computeOceanCurrents と同じ式', () => {
    const w = world('isekai');
    const ocean = oceanMask(w);
    const cur = computeOceanCurrents(g, ocean);
    let n = 0;
    for (let i = 0; i < g.N; i += 7) {
      if (!ocean[i]) continue;
      const { dW, dE } = basinDistances(g, ocean, i);
      const c = currentParts(g.latDeg(i), dW, dE);
      expect(c.u).toBeCloseTo(w.climate.currentU[i], 6);
      expect(c.v).toBeCloseTo(w.climate.currentV[i], 6);
      expect(cur.u[i]).toBe(w.climate.currentU[i]);
      // 南北成分の内訳（西岸境界流 + 東岸境界流）は亜熱帯環流の南北成分そのもの
      if (c.wSub > 0.05) expect(c.subWest + c.subEast).toBeCloseTo((c.v - c.wPolar * c.polV) / c.wSub, 5);
      n++;
    }
    expect(n).toBeGreaterThan(1000);
    expect(CURRENT_MAXD).toBe(48);
  });
  it('地点の説明（海流）: 向き・速さ・暖寒と、計算していないもの（深層循環・季節変動）を書く。陸の地点には海流の説明がない', () => {
    const w = world('isekai');
    // 西岸境界流（暖流）の強い地点を探す
    let best = -1;
    for (let i = 0; i < g.N; i++) if (w.elevation[i] < 0 && (best < 0 || w.climate.sstAnomaly[i] > w.climate.sstAnomaly[best])) best = i;
    const e = explainCell(w, best).find((x) => x.topic === '海流')!;
    expect(e.result).toMatch(/向き・約 [\d.]+ m\/s・暖流/);
    expect(e.reasons.map((r) => r.cause).join()).toMatch(/西岸境界流/);
    expect(e.reasons.map((r) => r.effect).join()).toMatch(/深層循環.*季節変動.*計算していない/);
    const c = currentExplain(w, best)!;
    expect(c.sst).toBe(w.climate.sstAnomaly[best]);
    const land = w.elevation.findIndex((v) => v > 0);
    expect(explainCell(w, land).some((x) => x.topic === '海流')).toBe(false);
  });
});

describe('(c) 航路の日数は海流と風の向きで変わる', () => {
  it('強い海流に沿った区間は、風を除くと順流の向きが逆流の向きより安い（同じ距離）', () => {
    const w0 = world('isekai');
    const w: World = { ...w0, climate: { ...w0.climate, windU: new Float32Array(g.N), windV: new Float32Array(g.N) } };
    const nb = new Int32Array(8);
    let checked = 0;
    for (let i = 0; i < g.N && checked < 50; i++) {
      if (!sailable(w, i) || Math.hypot(w.climate.currentU[i], w.climate.currentV[i]) < 1) continue;
      const k = g.neighbors8(i, nb);
      let j = -1, bestCur = 0;
      for (let m = 0; m < k; m++) {
        if (!sailable(w, nb[m])) continue;
        const c = sailStep(w, i, nb[m]).currentKmPerDay;
        if (c > bestCur) { bestCur = c; j = nb[m]; }
      }
      if (j < 0) continue;
      const fwd = sailStep(w, i, j), back = sailStep(w, j, i);
      expect(fwd.km).toBeCloseTo(back.km, 6);
      expect(back.currentKmPerDay).toBeCloseTo(-fwd.currentKmPerDay, 6);
      expect(fwd.days).toBeLessThan(back.days);
      checked++;
    }
    expect(checked).toBeGreaterThan(10);
  });
  it('海流も風もなければ往路と復路は同じ日数（= 距離 ÷ 帆走の速さ）。あれば航路の往復で日数が違う', () => {
    const w = world('isekai');
    const calm: World = { ...w, climate: { ...w.climate, currentU: new Float32Array(g.N), currentV: new Float32Array(g.N), windU: new Float32Array(g.N), windV: new Float32Array(g.N) } };
    const src = [w.elevation.findIndex((v, i) => v < 0 && sailable(w, i) && Math.abs(g.latDeg(i)) < 30)];
    const out = oceanField(calm, src, false, 30), back = oceanField(calm, src, true, 30);
    const outW = oceanField(w, src, false, 30), backW = oceanField(w, src, true, 30);
    let asym = 0, n = 0;
    for (let i = 0; i < g.N; i++) {
      if (!Number.isFinite(out.days[i]) || out.days[i] < 5) continue;
      expect(back.days[i]).toBeCloseTo(out.days[i], 3);
      expect(out.days[i]).toBeCloseTo(out.km[i] / SAIL.shipKmPerDay, 3);
      if (Number.isFinite(outW.days[i]) && Number.isFinite(backW.days[i]) && Math.abs(outW.days[i] - backW.days[i]) > 1) asym++;
      n++;
    }
    expect(n).toBeGreaterThan(100);
    expect(asym).toBeGreaterThan(n * 0.2);
  });
});

describe('(a) 接触（発見・交易・植民）が起きる世界がある。出来事・航路の記録・領土が同じ記録で辿れる', () => {
  it.each(SEEDS)('%s: 航路ごとに発見の出来事が 1 件、交易・植民の出来事は航路の記録と一致し、題は構造化記録から作り直せる', (seed) => {
    const h = hist(seed);
    const routes = h.oceanRoutes!;
    expect(routes.length).toBeGreaterThan(0);
    const ev = h.events.filter((e) => e.kind === 'voyage');
    for (const r of routes) {
      const d = ev.filter((e) => e.voyage!.route === r.id && e.voyage!.stage === 'discover');
      expect(d).toHaveLength(1);
      expect(d[0].year).toBe(r.year);
      expect(d[0].polities[0]).toBe(r.polity);
      expect(r.outDays).toBeLessThanOrEqual(r.range + 1e-6);
      expect(r.backDays).toBeLessThanOrEqual(r.range + 1e-6);
      expect(h.landGroup![r.from]).toBe(r.fromGroup);
      expect(h.landGroup![r.to]).toBe(r.toGroup);
      expect(r.fromGroup).not.toBe(r.toGroup);
      const t = ev.filter((e) => e.voyage!.route === r.id && e.voyage!.stage === 'trade');
      expect(t.map((e) => e.year)).toEqual(r.tradeYear === null ? [] : [r.tradeYear]);
      const c = ev.filter((e) => e.voyage!.route === r.id && e.voyage!.stage === 'colony');
      expect(c.map((e) => [e.year, e.voyage!.to, e.polities[0]])).toEqual(r.colonies.map((x) => [x.year, x.province, x.polity]));
      for (const x of r.colonies) {
        // 植民は発見の後（COLONY.delay 年以上）。植民の出来事の移転で州が植民した国へ移る
        expect(x.year - r.year).toBeGreaterThanOrEqual(COLONY.delay);
        const e = c.find((y) => y.year === x.year)!;
        expect(e.moves?.some((m) => m.p === x.province && m.from === -1 && m.to === x.polity)).toBe(true);
      }
    }
    for (const e of ev) {
      expect(expectedTitle(h, e)).toBe(e.title);
      expect(e.chain.join('')).not.toMatch(/疫病|伝染病|香辛料/);
    }
    expect(h.diag.missingDeps).toBe(0);
  });
  it('3 シード合わせて、発見・交易・植民のすべてが起きる', () => {
    const stages = new Set(SEEDS.flatMap((s) => hist(s).events.filter((e) => e.kind === 'voyage').map((e) => e.voyage!.stage)));
    // 次の作業 17 周目（版 28）で初接触の人口減少（contact）と漂着（drift）の段を足したので、3 段がそろうことと、段がこの 5 種に限ることを確かめる
    for (const st of ['colony', 'discover', 'trade']) expect(stages.has(st as never)).toBe(true);
    for (const st of stages) expect(['colony', 'contact', 'discover', 'drift', 'trade']).toContain(st);
  });
  it.each(SEEDS)('%s: 航路の出来事の題と計算値の段は監査で照合できる（数量・閾値・州・国。定型文と意味の対応の一覧に載る）', (seed) => {
    const h = hist(seed);
    const nameOf = (p: number) => h.polities[p]?.name ?? '';
    h.events.forEach((e, idx) => {
      if (e.kind !== 'voyage') return;
      expect(auditEvent(h, idx, nameOf)).toEqual([]);
      const v = verifyEventRecord(h, idx);
      expect(v.titleProblem).toBeNull();
      expect(v.unverified).toEqual([]);
      expect(v.computed.length).toBeGreaterThan(0);
    });
  });
});

describe('(b) 序盤（外洋航海の能力の成立前）に大洋横断は起きない', () => {
  it.each(SEEDS)('%s: 航路の出来事は外洋航海の時代の始まりより後。最初の接触の前に、ほかのまとまりから来た国がまとまりの州を持つことはない', (seed) => {
    const h = hist(seed);
    for (const e of h.events.filter((x) => x.kind === 'voyage')) expect(e.year).toBeGreaterThanOrEqual(NAV.eraStart);
    const lg = h.landGroup!;
    for (const s of h.snapshots) {
      for (let i = 0; i < s.owner.length; i++) {
        const o = s.owner[i];
        if (o < 0) continue;
        const og = lg[h.polities[o].originProvince];
        if (og === lg[i]) continue;
        // 別のまとまりの国の州は、両方のまとまりが接触した後だけ
        expect(s.year).toBeGreaterThanOrEqual(Math.max(firstContact(h, lg[i]), NAV.eraStart));
      }
    }
  });
  it('州の隣接（陸・近海）は航路の記録で変わらない（航路は州の隣接とは別に持つ）', () => {
    const h = hist('isekai');
    expect(h.map.provinces.every((p) => p.links.every((l) => l.ocean === undefined))).toBe(true);
    expect(Array.from(linkComponents(h.map.provinces))).toEqual(Array.from(h.landGroup!));
  });
});

describe('(d) 決定論', () => {
  it('同じ世界・同じ歴史用シードで同じ航路と出来事（別に作った同じシードの世界でも同じ）', () => {
    const a = hist('isekai');
    const b = simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }));
    expect(JSON.stringify(b.oceanRoutes)).toBe(JSON.stringify(a.oceanRoutes));
    const pick = (h: History) => h.events.filter((e) => e.kind === 'voyage').map((e) => [e.year, e.title, e.chain.join('|')]);
    expect(pick(b)).toEqual(pick(a));
    expect(b.independentCradles).toEqual(a.independentCradles);
  }, 120_000);
});

describe('(e) 接触前の大陸間の独立性', () => {
  it.each(SEEDS)('%s: まとまりの最初の接触の前は、州の民族・宗教・国はすべてそのまとまりで生まれたもの', (seed) => {
    const h = hist(seed);
    const lg = h.landGroup!;
    let checked = 0;
    for (const s of h.snapshots) {
      for (let i = 0; i < s.owner.length; i++) {
        if (s.year >= firstContact(h, lg[i])) continue;
        const c = s.culture[i], r = s.religion[i], o = s.owner[i];
        if (c >= 0) expect(lg[h.cultures[c].origin]).toBe(lg[i]);
        if (r >= 0) expect(lg[h.religions[r].origin]).toBe(lg[i]);
        if (o >= 0) expect(lg[h.polities[o].originProvince]).toBe(lg[i]);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });
});

describe('独立の農耕の起源と、手つかずの大陸', () => {
  it('isekai: 既存の起源とつながらない大きなまとまり（版 25 では 3000 年まで農耕も国もなかった 2,480 万 km² の大陸）に独立の起源があり、接触の前に国ができる', () => {
    const h = hist('isekai');
    const lg = h.landGroup!;
    expect(h.independentCradles!.length).toBeGreaterThan(0);
    const big = h.independentCradles!.map((c) => lg[c]).find((grp) => h.map.provinces.reduce((s, p, i) => s + (lg[i] === grp ? p.areaKm2 : 0), 0) > 2e7)!;
    expect(big).toBeDefined();
    const cradle = h.independentCradles!.find((c) => lg[c] === big)!;
    const ag = h.events.find((e) => e.kind === 'agriculture' && e.province === cradle)!;
    expect(ag.chain.join('')).toMatch(/つながらない州のまとまり/);
    const before = h.polities.filter((p) => lg[p.originProvince] === big && p.founded < firstContact(h, big));
    expect(before.length).toBeGreaterThan(0);
  });
  it.each(['isekai', 'echo'])('%s: 独立の起源の基準以上の面積のまとまりで、3000 年まで国が一度も及ばないものはない', (seed) => {
    const h = hist(seed);
    const lg = h.landGroup!;
    const area = new Map<number, number>();
    h.map.provinces.forEach((p, i) => area.set(lg[i], (area.get(lg[i]) ?? 0) + p.areaKm2));
    const ever = new Set<number>();
    for (const s of h.snapshots) for (let i = 0; i < s.owner.length; i++) if (s.owner[i] >= 0) ever.add(lg[i]);
    for (const [grp, a] of area) if (a >= INDEPENDENT_CRADLE_AREA) expect(ever.has(grp)).toBe(true);
  });
  it('植民した州は、植民の年の記録で植民した国の州か、同じターンの後の出来事で動いた', () => {
    const h = hist('alpha');
    for (const r of h.oceanRoutes!) for (const c of r.colonies) {
      const s = snapshotAt(h, c.year);
      const later = h.events.some((e) => e.year === c.year && e.moves?.some((m) => m.p === c.province && m.from === c.polity));
      expect(s.owner[c.province] === c.polity || later || (h.expansions ?? []).some((x) => x.year === c.year && x.p === c.province)).toBe(true);
    }
  });
});

// fix-report 12 周目 §7 の代表例（スクリーンショット用）を固定する。歴史が変わって外れたら、代表例と fix-report を一緒に直すこと
describe('代表例（スクリーンショット用、fix-report 12 周目 §7）', () => {
  const route = (h: History, pName: string, year: number) => {
    const p = h.polities.findIndex((x, i) => x.name === pName && (h.oceanRoutes ?? []).some((r) => r.polity === i && r.year === year));
    return (h.oceanRoutes ?? []).find((r) => r.polity === p && r.year === year);
  };
  // 次の作業17周目（版28、近海の時代絞りで歴史が変わった）で代表例を更新。旧: isekai 2150年ヴァソルランド→バタバ・2200年交易
  // 次の作業22周目追補2（版29、移動の既定オン）で代表例を更新。旧（版28）: isekai 2050年ルダシ→ブミ・マリト・2750年交易。
  // 版29の isekai で独立の起源のまとまりへの航路は 2000 年トビミエティ→ディマリの 1 本だけで交易がない（交易・植民なしは代表例の「交易」を示せない）。
  // 27 シードを探し、交易があり植民のない独立の起源への航路（lima・victor・november・xray・papa・romeo・nova・sierra）から lima 2100 年ドビヌ→ピチュスユ・2150 年交易を選んだ
  // 次の作業 49 周目の CI の修正（版 31、魔石の売買で歴史が変わった）で代表例 3 件を更新。旧（版 30）: lima 2100 年ドビヌ→ピチュスユ・2150 年交易、
  // alpha 2050 年ポソンナラ・2150 年植民、alpha 2350 年パガリ・2450 年リディヒト植民。同じシードの中で同じ条件を満たす航路を選び、検査の条件は変えていない
  // 次の作業 50 周目の追補（版 32、勝った側の戦争の費用と取った土地の統合で歴史が変わった）で 3 件を更新。旧（版 31）: lima 2150 年バビウ→チュススユ・2200 年交易、
  // alpha 2050 年クァンウルソナラ・2150 年植民、alpha 2350 年ブミ・ジャサン・2450 年と 2650 年（リディ）植民。版 32 の lima には独立の起源のまとまりへの航路がないので、
  // 既定の地形の 32 シードを探し、交易があり植民のない独立の起源への航路（november・papa・romeo・sierra・tango・victor・xray）から sierra 2100 年シュク→マルナサを選んだ。
  // alpha の 2 件は同じシードの中で選んだ。検査の条件（独立の起源・無主・往復の差 15 日超など）は変えていない
  // 次の作業 51 周目（版 33、灌漑地の塩分で歴史が変わった）で 3 件を更新。旧（版 32）: sierra 2100 年シュク→マルナサ・2150 年交易、alpha 2150 年サンプ・2250 年植民、
  // alpha 2500 年リパリ・2600〜2950 年ブミ・ヒトリサ植民 4 件。どれも同じシードの中で同じ条件を満たす航路を選び、検査の条件は変えていない
  // 次の作業 52 周目（版 34、大噴火で歴史が変わった）で 3 件を更新。旧（版 33）: sierra 2050 年ヨルンスランド→アスナズルジェル・2100 年交易、alpha 2050 年ピョンムラ・2150 年植民、
  // alpha 2350 年ヒトガシン・2450 年シンクリン・2650 年リディヒト植民。どれも同じシードの中で同じ条件を満たす航路を選び、検査の条件は変えていない
  // 次の作業 53 周目（版 35、疫病で歴史が変わった）で 3 件を更新。旧（版 34）: sierra 2050 年ヴァティル→ブルムエリ・2100 年交易、alpha 2050 年ラキョンナラ・2150 年植民、
  // alpha 2500 年ヒトガシン・2600・2750 年ヒトガシン・2850 年ブミ・ディパ植民。どれも同じシードの中で同じ条件を満たす航路を選び、検査の条件は変えていない
  it('sierra 2050 年: スホルスムが独立の起源の大陸（ブルムエリの州）を発見し、2100 年に交易。植民はない（53周目で代表例を更新。旧: 52周目 2050 年ヴァティル、51周目 2050 年ヨルンスランド、50周目 2100 年シュク、その前 lima 2150 年バビウ、その前 2100 年ドビヌ）', () => {
    const h = hist('sierra');
    const r = route(h, 'スホルスム', 2050)!;
    expect(r).toBeDefined();
    expect(h.polities[snapshotAt(h, 2050).owner[r.to]]?.name).toBe('ブルムエリ');
    // 到着先は独立の農耕の起源のあるまとまり
    expect(h.independentCradles!.some((c) => h.landGroup![c] === r.toGroup)).toBe(true);
    expect(r.tradeYear).toBe(2100);
    expect(r.colonies).toEqual([]);
  });
  it('alpha 2050 年: ガディクンが無人のまとまりを発見し、2150 年にガディクンが植民（53周目で代表例を更新。旧: 52周目 2050 年ラキョンナラ、51周目 2050 年ピョンムラ、50周目 2150 年サンプ、49周目 2050 年クァンウルソナラ、22周目追補2 ポソンナラ、その前 ピョンナンナラ・ナハン）', () => {
    const h = hist('alpha');
    const r = route(h, 'ガディクン', 2050)!;
    expect(r).toBeDefined();
    expect(snapshotAt(h, 2050).owner[r.to]).toBe(-1);
    expect(r.colonies.map((c) => [c.year, h.polities[c.polity].name])).toContainEqual([2150, 'ガディクン']);
  });
  it('alpha 2350 年: ガサマの往復の非対称な航路（往路が復路より 15 日以上長い）と 2450 年ガサマの植民（53周目で代表例を更新。旧: 52周目 2500 年ヒトガシン、51周目 2350 年ヒトガシン、50周目 2500 年リパリ、49周目 2350 年ブミ・ジャサン、22周目追補2 パガリ、その前 ブミ・パクガ、ブミ・シンジャト→リパン）', () => {
    const h = hist('alpha');
    const r = route(h, 'ガサマ', 2350)!;
    expect(r).toBeDefined();
    expect(r.outDays - r.backDays).toBeGreaterThan(15);
    expect(r.colonies.map((c) => [c.year, h.polities[c.polity].name])).toEqual([[2450, 'ガサマ']]);
  });
  it('海流タブ（isekai）: 26°S・0.7°W 付近は西岸境界流の暖流（南向き）、19°S・144.1°W 付近は東岸境界流の寒流（北向き）', () => {
    const w = world('isekai');
    const near = (lat: number, lon: number) => {
      let best = -1, bd = Infinity;
      for (let i = 0; i < g.N; i++) {
        const dLon = ((g.lonDeg(i) - lon + 540) % 360) - 180;
        const d = (g.latDeg(i) - lat) ** 2 + (dLon * Math.cos((lat * Math.PI) / 180)) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
      return best;
    };
    const warm = near(-26.0, -0.7), cold = near(-19.0, -144.1);
    expect(w.climate.currentV[warm]).toBeLessThan(0);
    expect(w.climate.sstAnomaly[warm]).toBeGreaterThan(0.8);
    expect(w.climate.currentV[cold]).toBeGreaterThan(0);
    expect(w.climate.sstAnomaly[cold]).toBeLessThan(-0.8);
  });
});
