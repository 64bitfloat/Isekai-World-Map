// 次の作業 17 周目: 近海の海路の時代絞り・漂着の記録・初接触の人口減少（歴史エンジン版 28・乱数版 4。docs/fix-report.md 次の作業 17 周目）
// 前段（測定と現状の固定）の後、測定値で決めた範囲を実施した。この試験は「実施後の条件の検査」:
//  1. 近海の海路: 交易網の区間・農耕の伝播・戦争の攻め先が、その年に使える近海の海路だけを使う（SEA_ERA。2 セル以内 0 年・3〜4 セル 500 年・5〜6 セル 1000 年）
//  2. 漂着: まとまりの組ごとに 1 度だけ。往路は航続日数以内・同じ組の復路は超える（か届かない）・港から往復の成り立つ組がない。航路・植民・移転を作らない
//  3. 初接触の人口減少: まとまりにとって最初の外洋の航路の段でだけ起き、減少率と前後の人口は CONTACT_SHOCK の式どおり。起きる条件を満たす発見では必ず起きる
//  4. AI の物語: 「病気」「流行」は初接触の人口減少の出来事（かその計算値）を引いた文だけ許す。疫病・病名・疾病・感染は根拠によらず不採用。根拠なしの病気の語りは不採用
//  5. 変えていない規則の固定: 州の隣接に外洋の航路は入らない・植民先は直前に無主・足場のない渡海の戦争は 0（渡海の征服は入れていない）
// 測定値は `[nextP17 測定]` の行に出す（期待値にはしない。fix-report の代表例の表を埋める材料）
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_STEP, simulateHistory, snapshotAt, type History } from '../history';
import { CONTACT_DISEASE_TERMS, EPIDEMIC_TERMS, UNMODELED_TERMS, UNMODELED_RECORD_TERMS, expectedTitle, verifyEventRecord } from '../claimAudit';
import { UNMODELED_IN_TEXT, checkNarrative, checkReply } from '../../ai/common';
import { buildPointContext } from '../../ai/context';
import { SEA_ERA, linkOpenAt, seaLinkCells, seaLinkYear } from '../provinces';
import { CONTACT_SHOCK, NAV, coastIndex, coastSeaCells, contactIsolation, oceanField, portFields, roundTripAt } from '../voyage';
import { voyagePairs } from '../../renderer/voyageRoutes';
import { getGrid } from '../sphere';

const SEEDS = ['isekai', 'alpha', 'bravo', 'charlie', 'delta', 'echo'];
const histories = new Map<string, History>();
const hist = (seed: string) => {
  // 次の作業 22 周目追補: 版 29 で陸の人の移動が既定になった。この試験の固定値は版 28 の歴史（移動なし）の実測なので、
  // 移動なし（migration: false）の歴史で確かめる（移動なしの歴史は版 28 と同じ。移動ありの既定の歴史は nextP22・nextP22b）
  // 次の作業 49 周目（版 31）: 21 周目までの歴史の数を固定した試験なので、魔石の計算も当時のもの（crystalV30）で読む
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 }), { migration: false, crystalV30: true }));
  return histories.get(seed)!;
};

describe('版', () => {
  it('歴史エンジン版 28 以上・乱数版 4（近海の海路の時代絞りで、農耕・宗教の伝播の乱数を引く候補の集合が年で変わる）', () => {
    // 次の作業 22 周目追補で 29（移動の既定オン）。今の版の固定は nextP22b.test.ts
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(28);
    expect(HISTORY_RNG_VERSION).toBe(4);
  });
});

describe('近海の海路の時代絞り（規則）', () => {
  it('海のセル数ごとの使える年（仮置き）と、陸路・外洋の航路は常に使えること', () => {
    expect(SEA_ERA).toEqual({ near: 2, mid: 4, midYear: 500, farYear: 1000 });
    expect([1, 2, 3, 4, 5, 6].map(seaLinkYear)).toEqual([0, 0, 500, 500, 1000, 1000]);
    const sea = (d: number) => ({ kind: 'sea' as const, barrier: Math.min(1, 0.5 + d * 0.08) });
    for (let d = 1; d <= 6; d++) expect(seaLinkCells(sea(d))).toBe(d);
    expect(linkOpenAt(sea(3), 490)).toBe(false);
    expect(linkOpenAt(sea(3), 500)).toBe(true);
    expect(linkOpenAt(sea(6), 990)).toBe(false);
    expect(linkOpenAt(sea(6), 1000)).toBe(true);
    expect(linkOpenAt({ kind: 'mountain', barrier: 0.9 }, 0)).toBe(true);
    expect(linkOpenAt({ kind: 'sea', barrier: 0.6, ocean: 0 }, 0)).toBe(true);
  });
});

/** 測定 1 シード分（期待値にしない数値） */
function measure(h: History) {
  const P = h.map.provinces;
  const routes = h.oceanRoutes ?? [];
  let firstSea: { year: number; cells: number } | null = null;
  for (const ep of h.trade) {
    for (const e of ep.edges) {
      if (!e.sea || e.ocean !== undefined) continue;
      const l = P[e.a].links.find((x) => x.to === e.b);
      if (l && (!firstSea || ep.year < firstSea.year)) firstSea = { year: ep.year, cells: seaLinkCells(l) };
    }
    if (firstSea) break;
  }
  return {
    routes: routes.map((r) => ({ year: r.year, from: r.from, to: r.to, tradeYear: r.tradeYear, colonies: r.colonies.map((c) => `${c.year}:${c.province}`), contacts: (r.contacts ?? []).map((c) => `${c.year}:${c.stage}:${c.side}:${(c.rate * 100).toFixed(1)}%`) })),
    drifts: (h.drifts ?? []).map((d) => `${d.year}:${d.from}→${d.to}:${d.outDays.toFixed(1)}/${d.backDays === null ? '届かない' : d.backDays.toFixed(1)}/${d.range.toFixed(1)}`),
    oneWay: h.diag.oceanOneWay ?? 0,
    firstSea,
    firstState: Math.min(...h.polities.map((p) => p.founded)),
    wars: h.events.filter((e) => e.kind === 'war').length,
  };
}

describe('実施後の条件（6 シード）', () => {
  it.each(SEEDS)('%s: 近海の海路・漂着・初接触の人口減少が規則どおりで、変えていない規則も保たれる', (seed) => {
    const h = hist(seed);
    const P = h.map.provinces;
    const n = P.length;
    const lg = h.landGroup!;
    const routes = h.oceanRoutes!;
    console.info(`[nextP17 測定] ${seed} ${JSON.stringify(measure(h))}`);
    expect(h.engineVersion).toBe(HISTORY_ENGINE_VERSION);

    // ---- 1. 近海の海路の時代絞り
    // 1a. 交易網の近海の区間は、その年に使える海路だけ
    for (const ep of h.trade) for (const e of ep.edges) {
      if (!e.sea || e.ocean !== undefined) continue;
      const l = P[e.a].links.find((x) => x.to === e.b)!;
      expect(l, `${seed} ${ep.year} ${e.a}-${e.b}`).toBeDefined();
      expect(ep.year, `${seed} 交易 ${e.a}-${e.b} 海 ${seaLinkCells(l)} セル`).toBeGreaterThanOrEqual(seaLinkYear(seaLinkCells(l)));
    }
    // 1b. 農耕の伝播: 起源・植民でない州は、その年に使える隣接（陸・近海）か、それより前の外洋の航路の先に、先に農耕の始まった州がある
    const cradles = new Set(h.events.filter((e) => e.kind === 'agriculture').map((e) => e.province));
    const colonized = new Set(routes.flatMap((r) => r.colonies.map((c) => c.province)));
    const oceanNb = (i: number, year: number) => routes.flatMap((r) => [
      ...(r.year < year && r.from === i ? [r.to] : []), ...(r.year < year && r.to === i ? [r.from] : []),
      ...r.colonies.flatMap((c) => (c.year < year && c.province === i ? [r.from] : c.year < year && r.from === i ? [c.province] : [])),
    ]);
    const agri = h.agricultureYear;
    for (let i = 0; i < n; i++) {
      const y = agri[i];
      if (Number.isNaN(y) || cradles.has(i) || colonized.has(i)) continue;
      const src = [...P[i].links.filter((l) => linkOpenAt(l, y)).map((l) => l.to), ...oceanNb(i, y)].some((j) => agri[j] <= y);
      expect(src, `${seed} 州 ${i} の農耕（${y} 年）に、その年に使える隣接の元がない`).toBe(true);
    }
    // 1c. 戦争: 攻撃側の足場（直前の記録の州 + 同じ年にそれより前の出来事で得た州）から攻め先へ、使えない海路でしか接していない戦争はない
    h.events.forEach((e, k) => {
      if (e.kind !== 'war' || !e.roles) return;
      const a = e.roles.attacker, t = e.roles.province;
      const prev = snapshotAt(h, e.year - HISTORY_STEP);
      const foot = new Set<number>();
      for (let j = 0; j < n; j++) if (prev.owner[j] === a) foot.add(j);
      for (let m = 0; m < k; m++) if (h.events[m].year === e.year) for (const mv of h.events[m].moves ?? []) if (mv.to === a) foot.add(mv.p);
      for (const x of h.expansions ?? []) if (x.year === e.year && x.to === a) foot.add(x.p);
      const touching = P[t].links.filter((l) => foot.has(l.to));
      if (!touching.length) return;
      expect(touching.some((l) => linkOpenAt(l, e.year)), `${seed} ${e.year} ${e.title}: 使えない海路でしか接していない`).toBe(true);
    });

    // ---- 2. 漂着
    const drifts = h.drifts ?? [];
    const coastAll = P.map((p) => coastSeaCells(h.world, p));
    const idx = coastIndex(coastAll);
    const pairKey = (x: number, y: number) => (x < y ? `${x}:${y}` : `${y}:${x}`);
    const seenPairs = new Set<string>();
    const driftEvents = h.events.filter((e) => e.kind === 'voyage' && e.voyage?.stage === 'drift');
    expect(driftEvents.length).toBe(drifts.length);
    for (const d of drifts) {
      // まとまりの組ごとに 1 度だけ
      const key = pairKey(d.fromGroup, d.toGroup);
      expect(seenPairs.has(key), `${seed} 漂着の組 ${key} が 2 度`).toBe(false);
      seenPairs.add(key);
      expect(lg[d.from]).toBe(d.fromGroup);
      expect(lg[d.to]).toBe(d.toGroup);
      // 往路は航続日数以内、同じ組の復路は航続日数を超える（null は計算の上限でも届かない）。日数は帆走の場から作り直せる
      expect(d.outDays).toBeLessThanOrEqual(d.range + 1e-6);
      if (d.backDays !== null) expect(d.backDays).toBeGreaterThan(d.range);
      expect(oceanField(h.world, [d.fromSea], false, NAV.rangeDays).days[d.toSea]).toBeCloseTo(d.outDays, 4);
      const back = oceanField(h.world, [d.fromSea], true, NAV.rangeDays).days[d.toSea];
      if (d.backDays === null) expect(Number.isFinite(back)).toBe(false);
      else expect(back).toBeCloseTo(d.backDays, 4);
      // 港から、流れ着いたまとまりのどの州へも、往路・復路とも航続日数以内の組がない（帰りの航路は成り立たない）
      const pf = portFields(h.world, coastAll[d.from], idx, NAV.rangeDays);
      for (let t = 0; t < n; t++) if (lg[t] === d.toGroup && P[t].coastal && P[t].capacity > 0) expect(roundTripAt(pf, coastAll[t], d.range).trip, `${seed} 漂着 ${d.id} の先 州 ${t} に往復の組`).toBeNull();
      // 航路を作らない: 漂着より前に同じ組の航路はない（後の発見は別の記録。同じ年なら漂着の出来事が先）。出来事は移転を持たず、題は構造化記録から作り直せる
      const e = driftEvents.find((x) => x.voyage!.drift === d.id)!;
      const ei = h.events.indexOf(e);
      for (const r of routes) {
        if (pairKey(r.fromGroup, r.toGroup) !== key) continue;
        expect(r.year).toBeGreaterThanOrEqual(d.year);
        const de = h.events.findIndex((x) => x.kind === 'voyage' && x.voyage?.stage === 'discover' && x.voyage.route === r.id);
        expect(de).toBeGreaterThan(ei);
      }
      expect(e.voyage!.route).toBe(-1);
      expect(e.moves ?? []).toEqual([]);
      expect(e.title).toContain('帰りの航路は成り立たない');
      expect(expectedTitle(h, e)).toBe(e.title);
      // 帆走経路の線（記録した航路と植民の組）に漂着の組は入らない
      const pairs = voyagePairs(h, 3000, d.polity).pairs;
      const routeSeas = new Set(routes.flatMap((r) => [`${r.fromSea}>${r.toSea}`, ...r.colonies.map((c) => `${c.fromSea}>${c.toSea}`)]));
      if (!routeSeas.has(`${d.fromSea}>${d.toSea}`)) expect(pairs.some((p) => p.fromSea === d.fromSea && p.toSea === d.toSea)).toBe(false);
    }

    // ---- 3. 初接触の人口減少
    const agriStart = (g: number, year: number) => {
      let y = Infinity;
      for (let i = 0; i < n; i++) if (lg[i] === g && agri[i] <= year && agri[i] < y) y = agri[i];
      return Number.isFinite(y) ? y : 0;
    };
    const firstRouteOf = new Map<number, number>();
    for (const r of routes) for (const g of [r.toGroup, r.fromGroup]) if (!firstRouteOf.has(g)) firstRouteOf.set(g, r.id);
    const contactEvents = h.events.filter((e) => e.kind === 'voyage' && e.voyage?.stage === 'contact');
    let nContacts = 0;
    const gotSum = new Map<number, number>();
    for (const r of routes) {
      for (const c of r.contacts ?? []) {
        nContacts++;
        // まとまりにとって最初の外洋の航路の段でだけ
        expect(firstRouteOf.get(c.group), `${seed} 航路 ${r.id} の初接触 ${c.group}`).toBe(r.id);
        expect(c.group).toBe(c.side === 'to' ? r.toGroup : r.fromGroup);
        expect(lg[c.province]).toBe(c.group);
        // 計算値は式どおり
        expect(c.isolationYears).toBe(Math.max(0, r.year - agriStart(c.group, r.year)));
        expect(c.isolation).toBeCloseTo(contactIsolation(c.isolationYears), 12);
        expect(c.strength).toBe(CONTACT_SHOCK.strength[c.stage]);
        expect(c.increment).toBeCloseTo(c.strength - c.received, 12);
        expect([1, CONTACT_SHOCK.otherSide]).toContain(c.sideMult);
        expect(c.rate).toBeCloseTo(CONTACT_SHOCK.max * c.isolation * c.increment * c.sideMult, 12);
        expect(c.rate).toBeGreaterThan(0);
        expect(c.rate).toBeLessThanOrEqual(CONTACT_SHOCK.max);
        expect(Math.abs(c.after - c.before * (1 - c.rate))).toBeLessThanOrEqual(1e-5 * Math.max(1, c.before));
        gotSum.set(c.group, (gotSum.get(c.group) ?? 0) + c.increment);
        // 出来事と 1 対 1。題は構造化記録から作り直せ、段に疫病・病名の語はない
        const e = contactEvents.find((x) => x.year === c.year && x.voyage!.route === r.id && x.voyage!.to === c.province)!;
        expect(e, `${seed} 初接触の出来事 ${c.year} 州 ${c.province}`).toBeDefined();
        expect(expectedTitle(h, e)).toBe(e.title);
        for (const s of [e.title, ...e.chain]) expect(UNMODELED_RECORD_TERMS.test(s), s).toBe(false);
      }
      // 起きる条件を満たす発見では必ず起きる: 到着のまとまりにとって最初の航路で、隔絶の度合いが正なら、発見の段の記録がある
      if (firstRouteOf.get(r.toGroup) === r.id && contactIsolation(r.year - agriStart(r.toGroup, r.year)) > 0) {
        expect((r.contacts ?? []).some((c) => c.stage === 'discover' && c.side === 'to'), `${seed} 航路 ${r.id} の発見で初接触の人口減少がない`).toBe(true);
      }
    }
    expect(contactEvents.length).toBe(nContacts);
    for (const [, s] of gotSum) expect(s).toBeLessThanOrEqual(1 + 1e-9);

    // ---- 5. 変えていない規則
    for (const p of P) for (const l of p.links) expect(l.ocean).toBeUndefined();
    for (const r of routes) for (const c of r.colonies) expect(snapshotAt(h, c.year - HISTORY_STEP).owner[c.province]).toBe(-1);
    // 足場のない渡海の戦争（直前・その年の終わりのどちらにも攻め先のまとまりに州を持たない攻撃側）は 0（渡海の征服は入れていない。監査 C53）
    for (const e of h.events) {
      if (e.kind !== 'war') continue;
      const a = e.polities[0];
      const s0 = snapshotAt(h, e.year - HISTORY_STEP), s1 = snapshotAt(h, e.year);
      let foothold = false;
      for (let i = 0; i < n && !foothold; i++) if (lg[i] === lg[e.province] && (s0.owner[i] === a || s1.owner[i] === a)) foothold = true;
      expect(foothold, `${seed} ${e.year} ${e.title}`).toBe(true);
    }
    // 外洋の出来事の題と計算値の段: 照合できない段がない（定型文の再生成 LOOP_GEN_TEMPLATES=1 の後に通る）
    h.events.forEach((e, k) => {
      if (e.kind !== 'voyage' || (e.voyage!.stage !== 'drift' && e.voyage!.stage !== 'contact')) return;
      const v = verifyEventRecord(h, k);
      expect(v.titleProblem).toBeNull();
      expect(v.unverified).toEqual([]);
    });
    expect(h.diag.missingDeps).toBe(0);
  }, 600_000);

  it('6 シード合わせて、漂着と初接触の人口減少がどちらも起きる（漂着の候補は前段の測定で bravo 以外にあった）', () => {
    expect(SEEDS.reduce((s, x) => s + (hist(x).drifts ?? []).length, 0)).toBeGreaterThan(0);
    expect(SEEDS.reduce((s, x) => s + (hist(x).oceanRoutes ?? []).reduce((t, r) => t + (r.contacts ?? []).length, 0), 0)).toBeGreaterThan(0);
  }, 600_000);
});

describe('病気の語の扱い（AI の物語・返答・年代記の検査）', () => {
  it('病名・疾病・感染は計算していない語（記録・AI の両方の一覧）。「疫病」は次の作業 53 周目から計算しているので別の一覧で、疫病の記録に結べる所でだけ許す（試験は nextP53）。マラリアは生態の風土病の例として根拠に出るので入れない', () => {
    expect([UNMODELED_TERMS.test('疫病で人口が半減した'), EPIDEMIC_TERMS.test('疫病で人口が半減した')]).toEqual([false, true]);
    expect(checkReply('疫病で人口が半減した。').unmodeled).toEqual(['疫病']);
    for (const w of ['伝染病が港から広がった', '流行病で国が衰えた', '天然痘が流行した', '疾病が広がった', '感染症で衰えた', '麻疹が広がった']) {
      expect(UNMODELED_TERMS.test(w), w).toBe(true);
      expect(UNMODELED_RECORD_TERMS.test(w), w).toBe(true);
      expect(UNMODELED_IN_TEXT.test(w), w).toBe(true);
    }
    expect(UNMODELED_TERMS.test('高温多湿の低地ではマラリアなどの風土病が人口を抑える')).toBe(false);
    expect(CONTACT_DISEASE_TERMS.test('病気が広がった')).toBe(true);
    expect(CONTACT_DISEASE_TERMS.test('流行で人が減った')).toBe(true);
  });

  it('返答（根拠を照合しない）では「病気」も警告の語', () => {
    const r = checkReply('海の向こうから来た船のあと病気で人が減った。');
    expect(r.unmodeled).toContain('病気');
    expect(r.note).toContain('計算していない');
  });

  it('物語: 初接触の人口減少の出来事を引いた文だけ「病気」「流行」を許し、疫病・病名・根拠なし・別の出来事の根拠は不採用', () => {
    // 初接触の人口減少の出来事のある州・年の地点の根拠を作る
    let found: { h: History; e: History['events'][number] } | null = null;
    for (const seed of SEEDS) {
      const h = hist(seed);
      const e = h.events.find((x) => x.kind === 'voyage' && x.voyage?.stage === 'contact');
      if (e) { found = { h, e }; break; }
    }
    expect(found).not.toBeNull();
    const { h, e } = found!;
    const g = getGrid();
    const cell = h.map.provinces[e.province].center;
    const ctx = buildPointContext(h.world, h, cell % g.W, Math.floor(cell / g.W), e.year);
    const shock = ctx.evidence.find((x) => x.contactShock && x.ref === `${e.id}`) ?? ctx.evidence.find((x) => x.contactShock);
    expect(shock).toBeDefined();
    const other = ctx.evidence.find((x) => !x.contactShock && x.nature === 'computed' && !x.ref?.startsWith(e.id ?? '-'));
    expect(other).toBeDefined();
    const [ok, wrongSrc, none, plague, named, infect] = checkNarrative(ctx, [
      { text: '初めて外の船が来たあと、病気の流行で人々が減った。', evidence: [shock!.id] },
      { text: '初めて外の船が来たあと、病気の流行で人々が減った。', evidence: [other!.id] },
      { text: '初めて外の船が来たあと、病気の流行で人々が減った。', evidence: [] },
      { text: '初めて外の船が来たあと、疫病で人々が減った。', evidence: [shock!.id] },
      { text: '初めて外の船が来たあと、天然痘で人々が減った。', evidence: [shock!.id] },
      { text: '初めて外の船が来たあと、感染症で人々が減った。', evidence: [shock!.id] },
    ]);
    expect(ok.status, ok.note ?? '').not.toBe('rejected');
    expect(wrongSrc.status).toBe('rejected');
    expect(wrongSrc.note).toContain('初接触の人口減少');
    expect(none.status).toBe('rejected');
    expect(plague.status).toBe('rejected');
    expect(plague.note).toContain('疫病');
    expect(named.status).toBe('rejected');
    expect(infect.status).toBe('rejected');
  }, 600_000);
});
