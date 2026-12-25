// 次の作業 52 周目（docs/fix-report.md 次の作業 52 周目）: まれな大噴火（歴史の計算。版 34・乱数版 4）と、51 周目の P2-2（塩分の「現在の条件」）。
// 全部の州・全部の記録年の照合は監査 C260〜C269
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { checkNarrative, checkReply } from '../../ai/common';
import { buildPointContext } from '../../ai/context';
import { EruptionStatsBody, NationEruptionImpact } from '../../components/EruptionImpact';
import { ERUPTION_TERMS, UNMODELED_RECORD_TERMS, UNMODELED_TERMS, eruptionOf, verifyEventRecord } from '../claimAudit';
import { droughtTurns } from '../climateShift';
import { buildPhase1, newPhase1 } from '../continentSpec';
import { REPLENISH_FULL, demonMagicWith, demonOrigin } from '../demons';
import { ER, coldLoss, coolingReach, coolingYears, drawEruption, eruptionCold, eruptionSites, latOf, manaRise, manaSurge, type Eruption } from '../eruption';
import { ERUPTION_RULES, eruptionsTo, landCold, landColdText, nationEruptionText, nationEruptions, provinceEruption, provinceEruptionText, provinceManaText } from '../eruptionView';
import { FAMINE_RULE, HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_STEP, HISTORY_YEARS, MAGI_YIELD, POP_FOLLOW, farmFracAt, simulateHistory, snapshotAt, type HistEvent, type History } from '../history';
import { HistorySession, parseSave, saveMismatch } from '../historySession';
import { Rng } from '../random';
import { oreSetting } from '../resources';
import { SALT_RULES, provinceSalt, saltFieldsOf, saltLossOf, saltWhy } from '../salinityView';
import { bookTexts, buildTextbook, checkTextbook } from '../textbook';
import { getGrid } from '../sphere';
import { generateWorld } from '../world';

let cached: History | undefined, still: History | undefined;
const isekai = () => (cached ??= simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 })));
const calm = () => (still ??= simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }), { eruption: false, epidemic: false }));
const sum = (xs: ArrayLike<number>) => Array.from(xs).reduce((a, b) => a + b, 0);
const alive = (h: History, y: number) => [...snapshotAt(h, y).capital].flatMap((c, i) => (c >= 0 ? [i] : []));
const BAD = /繁栄|衰退|荒廃|崩壊|滅|内戦|独立|NaN|Infinity|undefined|null/;
/** 人口の更新のときに農耕が始まっていたか */
const tills = (h: History, i: number, y: number) => h.agricultureYear[i] < y || (h.agricultureYear[i] === y && h.farmingOrigins!.find((o) => o.province === i)?.kind !== 'colony');

describe('版と乱数', () => {
  it('噴火の歴史は版 34 から（版 35 は次の作業 53 周目の疫病）。噴火は専用の乱数の列で引くので、乱数版は 4 のまま', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(34); expect(HISTORY_RNG_VERSION).toBe(4);
    expect(readFileSync('src/engine/history.ts', 'utf8')).toContain('drawEruption(rng.fork(`eruption-y${year}`)');
    expect(readFileSync('src/engine/eruption.ts', 'utf8')).not.toMatch(/Math\.random/);
  });
  it('噴火（と、後の周の疫病）を切ると、版 33（51 周目のコード）で書き出した要約と、出来事も全記録も同じ', () => {
    const h = calm(), x = createHash('sha256'); x.update(JSON.stringify(h.events));
    for (const s of h.snapshots) for (const k of Object.keys(s).sort()) { const v = (s as unknown as Record<string, unknown>)[k]; x.update(k); x.update(ArrayBuffer.isView(v) ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : JSON.stringify(v)); }
    expect(x.digest('hex').slice(0, 16)).toBe('4713cb4e30e7e285');
    expect([h.eruptions, h.events.some((e) => e.kind === 'eruption')]).toEqual([[], false]);
  });
  it('最初の噴火の前までは、噴火のない歴史と同じ。その年の干ばつと農耕の広がりの乱数も動かない', () => {
    const a = isekai(), b = calm(), y = a.eruptions![0].year, before = (h: History) => h.snapshots.filter((s) => s.year < y);
    expect(before(a).map((s) => [...s.population])).toEqual(before(b).map((s) => [...s.population]));
    expect([...droughtTurns(a)[y / HISTORY_STEP].drought]).toEqual([...droughtTurns(b)[y / HISTORY_STEP].drought]);
    expect(droughtTurns(a).every((t) => t.mismatches === 0)).toBe(true);
  });
});

describe('場所・頻度・規模', () => {
  it('起きうる場所は、活火山の前線の陸と、陸の現役のホットスポット火山だけ。記録の噴火はそのどれか', () => {
    const h = isekai(), w = h.world, P = h.map.provinces, S = eruptionSites(w, P), active = new Set(w.secondary!.volcanoes.filter((v) => v.active).map((v) => v.cell));
    expect(S.length).toBeGreaterThan(0);
    for (const s of S) { expect(P[s.province].cells).toContain(s.cell); expect(s.source === 'arc' ? oreSetting(w, s.cell).volcanicFront > 0 : active.has(s.cell)).toBe(true); expect(s.rate).toBeGreaterThan(0); }
    // 前線のある州の過不足もない
    expect(S.filter((s) => s.source === 'arc').map((s) => s.province)).toEqual(P.flatMap((p, i) => (p.cells.some((c) => oreSetting(w, c).volcanicFront > 0) ? [i] : [])));
    expect(h.eruptions!.length).toBeGreaterThan(0);
    for (const e of h.eruptions!) expect(S.some((s) => s.cell === e.cell && s.source === e.source && s.strength === e.strength)).toBe(true);
  });
  it('起きうる場所がなければ、何年引いても起きない', () => {
    for (let y = 0; y < 5000; y += 10) expect(drawEruption(new Rng(String(y)), [], y, 10)).toBeNull();
  });
  it('長い年数を引くと、割合・場所の比・規模の分布が置いた値に合う', () => {
    const sites = [{ source: 'arc' as const, cell: 1, province: 0, rate: 0.0015, strength: 1 }, { source: 'hotspot' as const, cell: 2, province: 1, rate: 0.0005, strength: 1 }];
    const N = 60_000, es: Eruption[] = []; for (let k = 0; k < N; k++) { const e = drawEruption(new Rng(`t${k}`), sites, k, 10); if (e) es.push(e); }
    const q = 1 - Math.exp(-0.02), sd = (p: number, n: number) => Math.sqrt((p * (1 - p)) / n);
    expect(Math.abs(es.length / N - q)).toBeLessThan(4 * sd(q, N));
    expect(Math.abs(es.filter((e) => e.source === 'arc').length / es.length - 0.75)).toBeLessThan(4 * sd(0.75, es.length));
    for (const s of [1.5, 2, 3, 5]) { const p = (1 / s - 1 / ER.sizeMax) / (1 - 1 / ER.sizeMax); expect(Math.abs(es.filter((e) => e.size > s).length / es.length - p)).toBeLessThan(4 * sd(p, es.length)); }
    expect(es.every((e) => e.size >= 1 && e.size <= ER.sizeMax)).toBe(true);
  });
});

describe('冷え込みと凶作', () => {
  it('最初の年が最も冷え、年ごとに弱まり、3〜5 年で終わる。10 年の刻みをまたがない', () => {
    let last = 0;
    for (let s = 1; s <= ER.sizeMax; s += 0.1) {
      const y = coolingYears(s); expect(y[0]).toBeCloseTo(s ** (2 / 3), 9); expect(y[0]).toBeGreaterThan(last); last = y[0];
      for (let k = 1; k < y.length; k++) expect(y[k]).toBeLessThan(y[k - 1]);
      expect(y.length).toBeGreaterThanOrEqual(3); expect(y.length).toBeLessThanOrEqual(5); expect(y.at(-1)! * Math.exp(-1 / ER.decayYears)).toBeLessThan(ER.coolCut);
    }
  });
  it('届き方: 赤道の噴火はどこも同じ、高緯度の噴火は反対の半球に弱い。南北で対称', () => {
    for (const lat of [-60, -5, 0, 30, 70]) expect(coolingReach(0, lat)).toBe(1);
    expect([coolingReach(60, 45), coolingReach(60, -45)]).toEqual([1, expect.closeTo(ER.across, 12)]);
    for (const [a, b] of [[60, 20], [60, 5], [25, -30]]) expect(coolingReach(a, b)).toBeCloseTo(coolingReach(-a, -b), 12);
  });
  it('収容力: 冷やさなければ 0、冷やすほど下がり、寒い州ほど大きい。上限を超えず、漁労の分は残る', () => {
    const h = isekai(), P = h.map.provinces, E = h.world.ecology, g = getGrid();
    const at = (dT: number) => P.map((p) => coldLoss(h.world, p.cells, dT)), L = [0, 1, 2, 3].map(at);
    P.forEach((p, i) => {
      if (Math.abs(L[0][i]) > 1e-6 || L[1][i] < -1e-9 || L[2][i] < L[1][i] - 1e-9 || L[3][i] < L[2][i] - 1e-9) expect([i, ...L.map((x) => x[i])]).toEqual('冷やすほど下がる');
      const cap = sum(p.cells.map((c) => g.area[c] * E.capacity[c])), sea = sum(p.cells.map((c) => g.area[c] * (E.capacity[c] - Math.max(E.agriculture[c], E.pastoral[c]))));
      if (cap * (1 - coldLoss(h.world, p.cells, 80)) < sea * (1 - 1e-5)) expect(i).toBe('漁労の分より下がった');
    });
    const warm = P.flatMap((p, i) => (h.world.climate.temperature[p.center] > 24 ? [L[2][i]] : [])), cool = P.flatMap((p, i) => { const t = h.world.climate.temperature[p.center]; return t > 2 && t < 8 && p.capacity > 0 ? [L[2][i]] : []; });
    expect(sum(warm) / warm.length).toBeLessThan(0.01); expect(sum(cool) / cool.length).toBeGreaterThan(0.1);
    for (const e of h.eruptions!) { const c = eruptionCold(h.world, P, e); for (let i = 0; i < P.length; i++) if (!(c.worst[i] >= 0 && c.worst[i] <= ER.lossMax && c.mean[i] <= c.worst[i] + 1e-7)) expect([c.mean[i], c.worst[i]]).toEqual('範囲の外'); }
  });
  it('世界の人口の更新を、全部の年で引き直せる: 干ばつとは別の割合を 1 度だけ掛け、次の 10 年には残らない', () => {
    const h = isekai(), P = h.map.provinces, S = h.snapshots, T = droughtTurns(h);
    const go = (k: number, chill: ArrayLike<number> | null) => sum(P.map((p, i) => { const y = S[k].year, v = S[k - 1].population[i], t = (p.capacity - saltLossOf(h, i, y)) * (tills(h, i, y) ? farmFracAt(y) * (1 + MAGI_YIELD * S[k - 1].magi[i]) * (1 - (chill?.[i] ?? 0)) : 0.002) * (1 - T[k].drought[i]); return v + (t - v) * (v < t ? POP_FOLLOW.rise : POP_FOLLOW.fall); }));
    for (let k = 1; k < S.length; k++) {
      const e = h.eruptions!.find((x) => x.year === S[k].year), rec = h.migrationTurns!.find((t) => t.year === S[k].year)!.popBefore, want = go(k, e ? eruptionCold(h.world, P, e).mean : null);
      if (Math.abs(rec / want - 1) > 2e-5) expect([S[k].year, rec]).toEqual([S[k].year, want]);
      if (e) expect(rec).toBeLessThan(go(k, null)); // 冷え込みがなければ、もっと多い
    }
  });
  it('凶作の州 = 干ばつか冷え込みの強さが境目を超え、人口が目標を上回った州。噴火のない年は干ばつだけ', () => {
    const h = isekai(), P = h.map.provinces, T = droughtTurns(h); let byCold = 0;
    for (let k = 1; k < T.length; k++) {
      const y = T[k].year, e = h.eruptions!.find((x) => x.year === y), c = e ? eruptionCold(h.world, P, e) : null, prev = h.snapshots[k - 1];
      const again = P.flatMap((p, i) => { const t = (p.capacity - saltLossOf(h, i, y)) * farmFracAt(y) * (1 + MAGI_YIELD * prev.magi[i]) * (1 - T[k].drought[i]) * (1 - (c?.mean[i] ?? 0)); return tills(h, i, y) && (T[k].drought[i] > FAMINE_RULE.drought || (c?.worst[i] ?? 0) > FAMINE_RULE.drought) && prev.population[i] > t * FAMINE_RULE.over ? [i] : []; });
      expect(again).toEqual(h.migrationTurns!.find((t) => t.year === y)!.faminePlaces);
      if (c) byCold += again.filter((i) => T[k].drought[i] <= FAMINE_RULE.drought).length;
    }
    expect(byCold).toBeGreaterThan(0);
  });
});

describe('マナの濃化', () => {
  const one = (size: number, cell: number): Eruption[] => [{ year: 100, source: 'arc', cell, province: 0, strength: 1, size }];
  it('近くだけで、離れるほど・年が経つほど小さく、百年たたずに 0 へ戻る。重なっても元の 2 倍まで', () => {
    const h = isekai(), P = h.map.provinces, g = getGrid(), e = h.eruptions![0], es = one(6, e.cell);
    const km = (i: number) => { const a = P[i].center, b = e.cell; return 6371 * Math.acos(Math.min(1, g.vx[a] * g.vx[b] + g.vy[a] * g.vy[b] + g.vz[a] * g.vz[b])); };
    const near = P.map((_, i) => i).sort((a, b) => km(a) - km(b)), v = near.map((i) => manaSurge(es, P[i].center, 100));
    for (let k = 1; k < v.length; k++) expect(v[k]).toBeLessThanOrEqual(v[k - 1] + 1e-12);
    for (const i of near) if (km(i) > 760) expect(manaSurge(es, P[i].center, 100)).toBe(0);
    const t = Array.from({ length: 12 }, (_, k) => manaSurge(es, e.cell, 100 + 10 * k));
    expect([manaSurge(es, e.cell, 90), t[0], t[2], t.at(-1)]).toEqual([0, expect.closeTo(1, 3), expect.closeTo(Math.exp(-1), 3), 0]);
    for (let k = 1; k < t.length; k++) expect(t[k] < t[k - 1] || t[k] === 0).toBe(true);
    expect(manaSurge([...es, ...es, ...es], e.cell, 100)).toBe(ER.manaMax); expect([manaRise(1), manaRise(6)]).toEqual([0.2, 1]);
  });
  it('効くのは魔族の補充率だけで、1 で頭打ち。魔族のいない州・補充の足りている州は変わらない', () => {
    const o = { share: 0.4, mana: 1.5, magic: 0.4 * 0.5 * 0.5 };
    expect([demonMagicWith(o, 0), demonMagicWith(o, 0.5), demonMagicWith(o, 1)]).toEqual([o.magic, expect.closeTo(0.15, 12), expect.closeTo(0.2, 12)]);
    expect(demonMagicWith({ share: 0, mana: 9, magic: 0 }, 1)).toBe(0);
    const full = { share: 0.4, mana: REPLENISH_FULL + 1, magic: 0.2 }; expect(demonMagicWith(full, 1)).toBeCloseTo(full.magic, 12);
  });
  it('歴史の州の稼働度が増し分を含み、鉱床の魔石の生成は変わらない', () => {
    const h = isekai(), P = h.map.provinces; let up = 0;
    for (const s of h.snapshots) s.owner.forEach((o, i) => { if (o < 0) return; const d = demonOrigin(h.world, P, i), v = manaSurge(h.eruptions, P[i].center, s.year), want = (1 - d.share) * P[i].arcane * s.crystalUse[o] + demonMagicWith(d, v); if (Math.abs(s.magi[i] - want) > 1e-5) expect(s.magi[i]).toBeCloseTo(want, 5); if (demonMagicWith(d, v) > d.magic) up++; });
    expect(up).toBeGreaterThan(0);
    expect(h.snapshots.at(-1)!.crystalLedger.supplied).toBeCloseTo(calm().snapshots.at(-1)!.crystalLedger.supplied, 9);
  });
});

it('保存: 噴火は保存に書かず、選択の再生で同じ噴火になる。版 33 の保存は読めて、版の違いを示す', () => {
  const spec = newPhase1({ seed: 'isekai', terrainVersion: 3 }), world = buildPhase1(spec), s = new HistorySession(world, spec);
  s.advance({ untilYear: 900 }, { auto: true });
  const raw = JSON.stringify(s.save()), save = parseSave(JSON.parse(raw))!, again = HistorySession.restore(world, save), look = (x: HistorySession) => [x.history!.eruptions, x.history!.snapshots.map((q) => [...q.population])];
  expect(raw).not.toContain('eruption'); expect(s.history!.eruptions!.length).toBeGreaterThan(0);
  expect([saveMismatch(save), save.engine]).toEqual([null, HISTORY_ENGINE_VERSION]);
  expect(look(again)).toEqual(look(s));
  expect(saveMismatch(parseSave({ ...save, engine: 33 })!)).toContain(`保存時 33 → 今 ${HISTORY_ENGINE_VERSION}`);
});

describe('「噴火」の語は、計算した噴火に結べる所だけ', () => {
  const at = (h: History) => h.events.findIndex((e) => e.kind === 'eruption');
  it('噴火の出来事は 1 対 1 で、題と 5 つの計算値の段が照合を通る', () => {
    const h = isekai(), xs = h.events.flatMap((e, k) => (e.kind === 'eruption' ? [{ e, k }] : []));
    expect(xs.map((x) => x.e.eruption)).toEqual(h.eruptions!.map((_, k) => k));
    for (const { e, k } of xs) { const r = verifyEventRecord(h, k); expect([r.titleProblem, r.unverified, r.computed.length]).toEqual([null, [], 5]); expect(eruptionOf(h, e)).toBe(h.eruptions![e.eruption!]); expect(e.chain.join(' ')).not.toMatch(BAD); }
  });
  it('記録のない噴火・場所や規模の違う噴火・ほかの出来事に書いた噴火は、題も段も通らない', () => {
    const h = isekai(), k = at(h), e = h.events[k], other = h.events.findIndex((x) => x.kind === 'war');
    const put = (j: number, x: HistEvent): History => ({ ...h, events: h.events.map((v, i) => (i === j ? x : v)) });
    for (const x of [{ ...e, eruption: 99 }, { ...e, year: e.year + 10 }, { ...e, facts: e.facts!.map((f) => (f.label === '噴火の規模' ? { ...f, value: f.value + 1 } : f)) }]) expect(verifyEventRecord(put(k, x), k).titleProblem).not.toBeNull();
    expect(verifyEventRecord({ ...h, eruptions: [] }, k).titleProblem).toContain('噴火');
    expect(verifyEventRecord(put(other, { ...h.events[other], title: '北方で大噴火' }), other).titleProblem).toContain('噴火');
    expect([UNMODELED_TERMS.test('大噴火'), ERUPTION_TERMS.test('大噴火'), UNMODELED_TERMS.test('地震と津波')]).toEqual([false, true, true]);
  });
  it('AI の物語: 噴火の根拠を引いた文だけ通る。国の滅亡や戦争と結びつけた文・根拠のない文は通らない', () => {
    const h = isekai(), e = h.eruptions!.at(-1)!, g = getGrid(), ctx = buildPointContext(h.world, h, e.cell % g.W, Math.floor(e.cell / g.W), 3000);
    const id = ctx.evidence.find((x) => x.eruption && x.group === '因果')!.id, other = ctx.evidence.find((x) => !x.eruption && x.nature === 'computed')!.id;
    const [ok, wrong, none, fall, war] = checkNarrative(ctx, [
      { text: '山が大噴火し、冷たい夏が来た。', evidence: [id] }, { text: '山が大噴火し、冷たい夏が来た。', evidence: [other] }, { text: '山が大噴火し、冷たい夏が来た。', evidence: [] },
      { text: '大噴火で国が滅びた。', evidence: [id] }, { text: '大噴火が戦争を招いた。', evidence: [id] },
    ]);
    expect(ok.status, ok.note ?? '').not.toBe('rejected');
    expect([wrong, none, fall, war].map((x) => x.status)).toEqual(['rejected', 'rejected', 'rejected', 'rejected']); expect(fall.note).toContain('切り分けられない');
    expect(checkReply('噴火のあと冷えた。').unmodeled).toEqual(['噴火']);
  });
  it('教科書: 噴火を載せる文は決まった形だけで、値が記録と合い、本文の検査を通る', () => {
    const h = isekai(), b = buildTextbook(h, 3000), xs = bookTexts(b).map((t) => t.text).filter((t) => t.includes('噴火'));
    expect(checkTextbook(h, b)).toEqual([]); expect(xs.length).toBeGreaterThan(0);
    for (const t of xs) { const y = Number(t.match(/^(\d+)年/)![1]), e = h.eruptions!.find((x) => x.year === y)!, c = landCold(h, e, h.map.provinces.map((_, i) => i)); expect(t).toContain(`噴火の年に${c.cool.toFixed(1)}℃下がり、冷え込みは${c.years}年続いた`); expect(t).toMatch(new RegExp(`超えた州は${c.hard}（`)); expect(t).not.toMatch(BAD); }
  });
});

describe('表示', () => {
  it('国の欄: 国のあった年の噴火だけを並べ、値は噴火の年の領土から計算したもの', () => {
    const h = isekai(); let some = 0;
    for (const id of alive(h, 3000)) {
      const c = nationEruptions(h, id, 3000)!, t = renderToStaticMarkup(createElement(NationEruptionImpact, { h, id, year: 3000 })).replace(/<[^>]+>/g, '');
      expect(c.list.map((x) => x.eruption.year)).toEqual(h.eruptions!.filter((e) => (snapshotAt(h, e.year).capital[id] ?? -1) >= 0).map((e) => e.year).reverse());
      expect(t).not.toMatch(/州(?!都)/); expect(t.replace('国の成立や滅亡との結びつきは計算していない', '')).not.toMatch(BAD); expect(t).not.toMatch(UNMODELED_RECORD_TERMS); expect(t).toContain('係数はすべて仮置き');
      if (c.list.length) { some++; expect(t).toContain(`${c.list[0].eruption.year} 年・規模`); } else expect(t).toContain('大噴火の記録はない');
    }
    expect(some).toBeGreaterThan(0);
    const all = renderToStaticMarkup(createElement(EruptionStatsBody, { h, year: 3000 })); expect(all).toContain(`3000 年までに ${h.eruptions!.length} 回`); for (const e of h.eruptions!) expect(all).toContain(`${e.year} 年・規模`);
  });
  it('区画の欄: 最後の噴火と、残っているマナの増し分。噴火の前の年には出さない', () => {
    const h = isekai(), e = h.eruptions!.at(-1)!, x = provinceEruption(h, e.province, e.year)!, late = provinceEruption(h, e.province, HISTORY_YEARS)!;
    expect(provinceEruption(h, e.province, h.eruptions![0].year - 10)).toBeNull(); expect(eruptionsTo(h, e.year)).toHaveLength(h.eruptions!.length);
    expect(x.mana).toBeGreaterThan(0); expect(provinceManaText(x)).toContain(`${e.year} 年に元のマナ指数の`); expect(late.mana).toBe(manaSurge(h.eruptions, h.map.provinces[e.province].center, HISTORY_YEARS));
    for (const t of [provinceEruptionText(x), provinceManaText(late), landColdText(landCold(h, e, [e.province])), nationEruptionText(nationEruptions(h, alive(h, 3000)[0], 3000)!)]) expect(t).not.toMatch(BAD);
  });
  it('きまりの文の数が、係数と式から出た値と合う', () => {
    const t = ERUPTION_RULES.join('\n');
    for (const x of ['30 万 km²', '1000 年に 1 度', '4000 年に 1 度', '1〜6', '1.0〜3.3℃', '3〜5 年', '最大 50%', '20〜100%', '約 20 年ごと']) expect(t).toContain(x);
    expect(Math.abs(latOf(isekai().eruptions![0].cell))).toBeLessThanOrEqual(90);
  });
});

it('51 周目の P2-2: 塩分の内訳は「現在の条件」と書き、前の年からの増減と並べても、釣り合いまで続くと読めない', () => {
  const h = isekai(), xs = saltFieldsOf(h).flatMap((f, i) => (f ? [provinceSalt(h, i, 3000)!] : []));
  expect(xs.length).toBeGreaterThan(0);
  for (const x of xs) expect(saltWhy(x)).toMatch(/^現在の条件（3000 年）: /);
  expect(SALT_RULES.join('\n')).toMatch(/釣り合/); expect(SALT_RULES.join('\n')).toContain('現在の条件');
});
