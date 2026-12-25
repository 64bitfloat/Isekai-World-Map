// 次の作業 53 周目（docs/fix-report.md 次の作業 53 周目）: 疫病の伝播（歴史の計算。版 35・乱数版 4）と、52 周目の P2-1（引き出しと国の詳細の重なり）・P2-2（火口と州の中心のマナ）。
// 全部のシード・全部の記録の照合は監査 C270〜C279
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { checkNarrative, checkReply } from '../../ai/common';
import { buildPointContext } from '../../ai/context';
import { EpidemicStatsBody, NationEpidemicImpact } from '../../components/EpidemicImpact';
import { visibleWidth } from '../../components/NationPopup';
import { EPIDEMIC_TERMS, UNMODELED_RECORD_TERMS, UNMODELED_TERMS, epidemicOf, verifyEventRecord } from '../claimAudit';
import { buildPhase1, newPhase1 } from '../continentSpec';
import { EPI, attackShare, crowding, drawEpidemic, epidemicLinks, epidemicStep, passYears, type Epidemic, type EpidemicInput } from '../epidemic';
import { EPIDEMIC_RULES, epidemicsTo, landEpidemic, nationEpidemicText, nationEpidemics, provinceEpidemic, provinceEpidemicText, recoveryYears, unrecovered, worldEpidemics } from '../epidemicView';
import { manaSurge } from '../eruption';
import { ERUPTION_RULES, provinceEruption, provinceManaText } from '../eruptionView';
import { crisisSize } from '../factions';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_STEP, HISTORY_YEARS, POP_FOLLOW, simulateHistory, snapshotAt, type HistEvent, type History } from '../history';
import { HistorySession, parseSave, saveMismatch } from '../historySession';
import { Rng } from '../random';
import { getGrid } from '../sphere';
import { bookTexts, buildTextbook, checkTextbook } from '../textbook';
import { generateWorld } from '../world';

let cached: History | undefined, still: History | undefined;
const isekai = () => (cached ??= simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 })));
const healthy = () => (still ??= simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }), { epidemic: false }));
const sum = (xs: ArrayLike<number>) => Array.from(xs).reduce((a, b) => a + b, 0);
const alive = (h: History, y: number) => [...snapshotAt(h, y).capital].flatMap((c, i) => (c >= 0 ? [i] : []));
const BAD = /繁栄|衰退|荒廃|崩壊|滅|内戦|独立|NaN|Infinity|undefined|null/;
const APART = '国の成立や滅亡との結びつきは計算していない';

describe('版と乱数', () => {
  it('歴史の計算が変わったので版 35。疫病は専用の乱数の列で引き、広がり方は乱数を使わないので、乱数版は 4 のまま', () => {
    expect([HISTORY_ENGINE_VERSION >= 35, HISTORY_RNG_VERSION]).toEqual([true, 4]); // 次の作業 55 周目で 36（nextP55.test.ts で確かめる）
    expect(readFileSync('src/engine/history.ts', 'utf8')).toContain('rng: rng.fork(`epidemic-y${year}`)');
    const src = readFileSync('src/engine/epidemic.ts', 'utf8');
    expect(src).not.toMatch(/Math\.random/);
    expect(src.slice(src.indexOf('export function epidemicStep')).match(/rng/g)).toHaveLength(1); // 引くのは drawEpidemic だけ
  });
  it('疫病を切ると、版 34（52 周目のコード）で書き出した要約と、出来事も全記録も同じ（書き直した大噴火の段の文だけは比べない）', () => {
    const h = healthy(), x = createHash('sha256');
    x.update(JSON.stringify(h.events.map((e) => (e.kind === 'eruption' ? { ...e, chain: 0, claims: 0, facts: 0 } : e))));
    for (const s of h.snapshots) for (const k of Object.keys(s).sort()) { const v = (s as unknown as Record<string, unknown>)[k]; x.update(k); x.update(ArrayBuffer.isView(v) ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : JSON.stringify(v)); }
    expect(x.digest('hex').slice(0, 16)).toBe('7e1912d31cf276c2');
    expect([h.epidemics, h.events.some((e) => e.kind === 'epidemic')]).toEqual([[], false]);
  });
  it('最初の疫病の前までは、疫病のない歴史と同じ', () => {
    const a = isekai(), b = healthy(), y = a.epidemics![0].year, before = (h: History) => h.snapshots.filter((s) => s.year < y).map((s) => [...s.population]);
    expect(y).toBeGreaterThan(0); expect(before(a)).toEqual(before(b));
  });
});

/** 小さな世界: 州 0〜n−1 を 500 km おきに並べ、人口 100 万・広さ 2 万 km²（密度 50）・通行量 1 にする */
const small = (n: number, over: Partial<EpidemicInput> = {}): EpidemicInput => ({
  year: 1000, step: 10, pop: new Float32Array(n).fill(1e6), areaKm2: () => 2e4, traffic: new Float32Array(n).fill(1), edges: [], moves: [], km: (a, b) => 500 * Math.abs(a - b), rng: new Rng('none'), ...over,
});
const plague = (province: number, over: Partial<Epidemic> = {}): Epidemic => ({ year: 1000, province, spread: 6, fatal: 0.4, people: 1e7, hits: [], end: null, ...over });
const run = (inp: EpidemicInput, e: Epidemic, immune = new Float64Array(inp.pop.length)) => { const list = [e]; epidemicStep(inp, immune, list); return { list, immune, hit: e.hits.map((x) => x.province).sort((a, b) => a - b) }; };
/** 新しい疫病を引かない乱数（1 回目の引きが割合を上回る） */
const QUIET = (() => { for (let k = 0; ; k++) if (new Rng(`q${k}`).next() > 0.9) return `q${k}`; })();

describe('起きやすさ・根付き・速さの式', () => {
  it('込み具合は密度と通行量で上がり、0〜1。かかる人は免疫の分だけ減り、込み合わない州では 0', () => {
    expect(crowding(0, 1)).toBe(0);
    for (const [d, t] of [[1, 0], [5, 0.5], [500, 1]]) { const c = crowding(d, t); expect(c > 0 && c < 1).toBe(true); expect(crowding(d * 2, t)).toBeGreaterThan(c); if (t < 1) expect(crowding(d, 1)).toBeGreaterThan(c); }
    expect(attackShare(4, 1, 0)).toBeCloseTo(0.75, 12); expect(attackShare(4, 1, 0.5)).toBeCloseTo(0.25, 12);
    expect([attackShare(4, 1, 0.72), attackShare(4, 0.25, 0), attackShare(8, 0, 0)]).toEqual([0, 0, 0]);
  });
  it('つながりは、強く近いほど早く、流行の続く年数より長くかかるなら伝わらない。海は陸より速い', () => {
    expect(passYears(1000, 'land', 1)).toBe(1); expect(passYears(1000, 'land', 0.5)).toBe(2);
    expect(passYears(1000, 'sea', 1)).toBe(0.25); expect(passYears(1000, 'migration', 1)).toBe(1);
    expect([passYears(1000, 'land', 0.3), passYears(13_000, 'ocean', 1), passYears(10, 'land', 0)]).toEqual([Infinity, Infinity, Infinity]);
  });
  it('長い年数を引くと、割合・場所・広がりやすさ・死ぬ割合が置いた分布に合う', () => {
    const N = 60_000, rates = [0.0015, 0, 0.0005], xs = Array.from({ length: N }, (_, k) => drawEpidemic(new Rng(`e${k}`), rates, 10)).filter((x) => !!x);
    const q = 1 - Math.exp(-0.02), near = (v: number, p: number, n: number) => expect(Math.abs(v - p)).toBeLessThan(4 * Math.sqrt((p * (1 - p)) / n));
    near(xs.length / N, q, N); near(xs.filter((x) => x.province === 0).length / xs.length, 0.75, xs.length); expect(xs.some((x) => x.province === 1)).toBe(false);
    for (const c of [2, 3, 5]) near(xs.filter((x) => x.spread > c).length / xs.length, (1 / c - 1 / EPI.spreadMax) / (1 / EPI.spreadMin - 1 / EPI.spreadMax), xs.length);
    near(xs.filter((x) => x.fatal > Math.sqrt(EPI.fatalMin * EPI.fatalMax)).length / xs.length, 0.5, xs.length);
    expect(xs.every((x) => x.spread >= EPI.spreadMin && x.spread <= EPI.spreadMax && x.fatal >= EPI.fatalMin && x.fatal <= EPI.fatalMax)).toBe(true);
    expect(drawEpidemic(new Rng('z'), [0, 0], 1e9)).toBeNull();
  });
});

describe('伝わり方', () => {
  it('つながりのない州には届かない。交易は両向き、人の移動は移った向きだけ', () => {
    const edges = [{ a: 0, b: 1, flow: 1, sea: false }], moves = [{ from: 2, to: 1, amount: 1e6 }, { from: 1, to: 3, amount: 1e6 }];
    expect(run(small(5, { rng: new Rng(QUIET) }), plague(0)).hit).toEqual([0]);
    expect(run(small(5, { edges, moves, rng: new Rng(QUIET) }), plague(0)).hit).toEqual([0, 1, 3]);
    expect(run(small(5, { edges, moves, rng: new Rng(QUIET) }), plague(3)).hit).toEqual([3]);
    const L = epidemicLinks(4, [{ a: 0, b: 1, flow: 0.4, sea: true }, { a: 0, b: 2, flow: 0.5, sea: true, ocean: 3 }], [{ from: 3, to: 0, amount: 5000 }, { from: 3, to: 0, amount: 5000 }]);
    expect(L).toEqual([[{ to: 1, by: 'sea', weight: 0.4 }, { to: 2, by: 'ocean', weight: 0.5 }], [{ to: 0, by: 'sea', weight: 0.4 }], [{ to: 0, by: 'ocean', weight: 0.5 }], [{ to: 0, by: 'migration', weight: 0.5 }]]);
  });
  it('込み合わない州・免疫の多い州で止まり、その先へは届かない', () => {
    const edges = [0, 1, 2, 3].map((a) => ({ a, b: a + 1, flow: 1, sea: false })), empty = small(5, { edges, rng: new Rng(QUIET) }); empty.pop[2] = 1000;
    expect(run(empty, plague(0)).hit).toEqual([0, 1]);
    expect(run(small(5, { edges, rng: new Rng(QUIET) }), plague(0), Float64Array.from([0, 0, 0.99, 0, 0])).hit).toEqual([0, 1]);
  });
  it('10 年の刻みをまたいで続き、同じ州には 2 度来ず、必ず終わる', () => {
    const n = 40, edges = Array.from({ length: n - 1 }, (_, a) => ({ a, b: a + 1, flow: 1, sea: false })), pop = new Float32Array(n).fill(1e6), immune = new Float64Array(n), e = plague(0), list = [e];
    let turns = 0; while (e.end === null && turns < 20) { epidemicStep(small(n, { year: 1000 + 10 * turns, edges, pop, rng: new Rng(QUIET) }), immune, list); turns++; }
    expect([e.hits.length, new Set(e.hits.map((x) => x.province)).size, turns]).toEqual([n, n, 3]); // 1 州 0.5 年 × 39 = 19.5 年、最後の州が 22.5 年に終わる
    expect(e.end).toBe(1000 + 19.5 + EPI.stay);
    for (const x of e.hits) { expect(x.turn).toBe(1000 + 10 * Math.floor((x.at - 1000) / 10)); expect(x.at).toBe(1000 + 0.5 * x.province); }
  });
  it('減るのは上限まで。続けて来た疫病は免疫で小さくなるか根付かず、免疫は年とともに減る', () => {
    const a = small(1, { rng: new Rng(QUIET) }), one = run(a, plague(0, { spread: 8, fatal: 1 }));
    expect(one.list[0].hits[0].loss).toBe(EPI.lossMax); expect(a.pop[0]).toBeCloseTo(1e6 * (1 - EPI.lossMax), 0);
    const first = one.immune[0]; expect(first).toBeCloseTo(one.list[0].hits[0].attack, 12);
    const second = plague(0, { year: 1010, spread: 3 }); expect(run(small(1, { year: 1010, rng: new Rng(QUIET) }), second, one.immune).list).toEqual([]); // 免疫で根付かず、起きなかったものとして残さない
    expect(one.immune[0]).toBeCloseTo(first * Math.exp(-10 / EPI.immuneYears), 12);
    const later = plague(0, { spread: 6 }), fresh = plague(0, { spread: 6 }); run(small(1, { rng: new Rng(QUIET) }), later, Float64Array.from([0.4])); run(small(1, { rng: new Rng(QUIET) }), fresh);
    expect(later.hits[0].loss).toBeGreaterThan(0); expect(later.hits[0].loss).toBeLessThan(fresh.hits[0].loss);
  });
});

describe('歴史の疫病', () => {
  it('どの州も、その時の交易網の区間か、その 10 年の陸の人の移動をたどって届いている。値は範囲の中で、すべて終わる', () => {
    const h = isekai(); expect(h.epidemics!.length).toBeGreaterThan(0);
    for (const e of h.epidemics!) {
      const at = new Map(e.hits.map((x) => [x.province, x])); expect(at.size).toBe(e.hits.length); expect([e.hits[0].province, e.hits[0].by, e.hits[0].at]).toEqual([e.province, 'origin', e.year]);
      for (const x of e.hits) {
        expect(x.attack >= EPI.takeHold && x.attack < 1 && x.loss > 0 && x.loss <= EPI.lossMax + 1e-12).toBe(true); expect(x.at >= x.turn && x.at < x.turn + HISTORY_STEP).toBe(true);
        if (x.by === 'origin') continue;
        const f = at.get(x.from)!; expect(x.at - f.at).toBeLessThanOrEqual(Math.max(EPI.stay, x.turn - f.at) + 1e-9);
        if (x.by === 'migration') expect(h.migrations!.some((m) => m.year === x.turn && m.from === x.from && m.to === x.province)).toBe(true);
        else { const net = h.trade.filter((t) => t.year < x.turn || t.year === x.turn).slice(-2); expect(net.some((t) => t.edges.some((g) => ((g.a === x.from && g.b === x.province) || (g.b === x.from && g.a === x.province)) && (g.ocean !== undefined ? 'ocean' : g.sea ? 'sea' : 'land') === x.by))).toBe(true); }
      }
      if (e.end === null) expect(e.hits.at(-1)!.at + EPI.stay).toBeGreaterThan(HISTORY_YEARS); else expect(e.end).toBeCloseTo(Math.max(...e.hits.map((x) => x.at)) + EPI.stay, 9);
    }
  });
  it('人口: 流行した年の人口は、疫病の分だけ減ってから記録され、目標には触れない。以後は 10 年で差の 18% を埋める式で戻る', () => {
    expect(readFileSync('src/engine/history.ts', 'utf8')).toMatch(/epidemicStep\(\{[^}]*\bpop,/);
    expect(readFileSync('src/engine/epidemic.ts', 'utf8')).not.toMatch(/famine\(|capacity\s*[*-]=|target\s*\*/);
    let left = 1, y = 0; while (left > 0.5) { left *= 1 - POP_FOLLOW.rise; y += 10; } expect(recoveryYears(0.5)).toBe(y); while (left > 0.1) { left *= 1 - POP_FOLLOW.rise; y += 10; } expect(recoveryYears(0.1)).toBe(y);
    expect([unrecovered(0), unrecovered(10)]).toEqual([1, 1 - POP_FOLLOW.rise]);
    // 記録が終わるまでに 200 年以上ある疫病は、流行した州の人口の合計が元の数に戻っている
    const h = isekai(), old = worldEpidemics(h, HISTORY_YEARS).filter((x) => x.epidemic.hits.at(-1)!.turn <= HISTORY_YEARS - 300); expect(old.length).toBeGreaterThan(3);
    expect(old.filter((x) => x.back === null)).toEqual([]);
  });
  it('保存: 疫病も免疫も保存に書かず、選択の再生で同じ疫病になる。版 34 の保存は読めて、版の違いを示す', () => {
    const spec = newPhase1({ seed: 'isekai', terrainVersion: 3 }), world = buildPhase1(spec), s = new HistorySession(world, spec);
    s.advance({ untilYear: 1660 }, { auto: true });
    const raw = JSON.stringify(s.save()), save = parseSave(JSON.parse(raw))!, again = HistorySession.restore(world, save), look = (x: HistorySession) => [x.history!.epidemics, x.history!.snapshots.map((q) => [...q.population])];
    expect(raw).not.toMatch(/epidemic|immune/); expect(s.history!.epidemics!.length).toBeGreaterThan(0);
    expect([saveMismatch(save), save.engine]).toEqual([null, HISTORY_ENGINE_VERSION]); expect(look(again)).toEqual(look(s));
    expect(saveMismatch(parseSave({ ...save, engine: 34 })!)).toContain('保存時 34 → 今 36');
  });
});

describe('「疫病」の語は、計算した疫病に結べる所だけ', () => {
  const put = (h: History, j: number, x: HistEvent): History => ({ ...h, events: h.events.map((v, i) => (i === j ? x : v)) });
  it('大流行の出来事は、死者が世界の人口の 1% 以上で終わった疫病と 1 対 1。題と 3 つの計算値の段が照合を通り、国の興亡と結ばない', () => {
    const h = isekai(), xs = h.events.flatMap((e, k) => (e.kind === 'epidemic' ? [{ e, k }] : []));
    expect(xs.map((x) => x.e.epidemic).sort((a, b) => a! - b!)).toEqual(h.epidemics!.flatMap((e, i) => (e.end !== null && e.end <= HISTORY_YEARS + HISTORY_STEP && sum(e.hits.map((x) => x.lost)) >= EPI.major * e.people ? [i] : [])));
    expect(xs.length).toBeGreaterThan(0);
    for (const { e, k } of xs) { const r = verifyEventRecord(h, k); expect([r.titleProblem, r.unverified, r.computed.length]).toEqual([null, [], 3]); expect(epidemicOf(h, e)).toBe(h.epidemics![e.epidemic!]); expect([e.title, ...e.chain].join(' ')).not.toMatch(BAD); }
  });
  it('記録のない疫病・場所や人数の違う疫病・ほかの出来事に書いた疫病・病名は、題も段も通らない', () => {
    const h = isekai(), k = h.events.findIndex((e) => e.kind === 'epidemic'), e = h.events[k], other = h.events.findIndex((x) => x.kind === 'war');
    for (const x of [{ ...e, epidemic: 999 }, { ...e, year: e.year + 50 }, { ...e, province: e.province + 1 }, { ...e, facts: e.facts!.map((f) => (f.label === '疫病で減った人口' ? { ...f, value: f.value * 2 } : f)) }]) expect(verifyEventRecord(put(h, k, x), k).titleProblem).not.toBeNull();
    expect(verifyEventRecord({ ...h, epidemics: [] }, k).titleProblem).toContain('疫病');
    expect(verifyEventRecord(put(h, other, { ...h.events[other], title: '南方で疫病' }), other).titleProblem).toContain('疫病');
    expect(verifyEventRecord(put(h, k, { ...e, title: e.title.replace('疫病', 'ペスト') }), k).titleProblem).not.toBeNull();
    expect([UNMODELED_TERMS.test('疫病'), EPIDEMIC_TERMS.test('疫病'), UNMODELED_TERMS.test('伝染病・天然痘')]).toEqual([false, true, true]);
  });
  it('AI の物語: 疫病の根拠を引いた文だけ通る。国の滅亡や戦争と結びつけた文・根拠のない文・病名は通らない', () => {
    const h = isekai(), hit = h.epidemics!.find((e) => e.hits.length > 5)!, cell = h.map.provinces[hit.province].center, g = getGrid(), ctx = buildPointContext(h.world, h, cell % g.W, Math.floor(cell / g.W), 3000);
    const id = ctx.evidence.find((x) => x.epidemic)!.id, other = ctx.evidence.find((x) => !x.epidemic && x.nature === 'computed')!.id;
    const [ok, wrong, none, fall, war, named] = checkNarrative(ctx, [
      { text: '疫病が広がり、人が減った。', evidence: [id] }, { text: '疫病が広がり、人が減った。', evidence: [other] }, { text: '疫病が広がり、人が減った。', evidence: [] },
      { text: '疫病で国が滅びた。', evidence: [id] }, { text: '疫病が戦争を招いた。', evidence: [id] }, { text: 'ペストが広がった。', evidence: [id] },
    ]);
    expect(ok.status, ok.note ?? '').not.toBe('rejected');
    expect([wrong, none, fall, war, named].map((x) => x.status)).toEqual(Array(5).fill('rejected')); expect(fall.note).toContain('切り分けられない');
    expect(checkReply('疫病のあと人が減った。').unmodeled).toEqual(['疫病']);
  });
  it('教科書: 疫病を載せる文は決まった形だけで、値が記録と合い、本文の検査を通る', () => {
    const h = isekai(), b = buildTextbook(h, 3000), xs = bookTexts(b).map((t) => t.text).filter((t) => t.includes('疫病'));
    expect(checkTextbook(h, b)).toEqual([]); expect(xs.length).toBeGreaterThan(0);
    for (const t of xs) { expect(t).not.toMatch(BAD); const m = t.match(/。(\d+)年に始まり、(\d+)州で流行した/); if (!m) continue; expect(h.epidemics!.some((e) => e.year === Number(m[1]) && e.hits.length === Number(m[2]))).toBe(true); }
  });
});

describe('表示', () => {
  const plain = (x: string) => x.replace(/<[^>]+>/g, '');
  it('国の欄: 流行した時に領土だった州の分だけを、新しい順に並べる', () => {
    const h = isekai(); let some = 0;
    for (const id of alive(h, 3000)) {
      const c = nationEpidemics(h, id, 3000)!, t = plain(renderToStaticMarkup(createElement(NationEpidemicImpact, { h, id, year: 3000 })));
      const want = h.epidemics!.map((e) => e.hits.filter((x) => snapshotAt(h, x.turn).owner[x.province] === id)).filter((x) => x.length);
      expect(c.list.map((x) => sum(x.hits.map((y) => y.lost)))).toEqual(want.map((x) => sum(x.map((y) => y.lost))).reverse());
      expect(t.replace(APART, '')).not.toMatch(BAD); expect(t).not.toMatch(UNMODELED_RECORD_TERMS); expect(t).toContain('係数はすべて仮置き');
      if (want.length) { some++; expect(t).toContain(`疫病が ${want.length} 回流行した`); } else expect(t).toContain('流行した記録はない');
    }
    expect(some).toBeGreaterThan(0);
    expect(plain(renderToStaticMarkup(createElement(EpidemicStatsBody, { h, year: 3000 })))).toContain(`3000 年までに ${h.epidemics!.length} 回。うち大流行（死者が世界の人口の 1% 以上）${h.events.filter((e) => e.kind === 'epidemic').length} 回`);
  });
  it('表示年より後の流行は出さない: 途中の年では、その年までに届いた州だけを数え、始まる前の年には出さない', () => {
    const h = isekai(), e = h.epidemics!.find((x) => x.hits.at(-1)!.turn > x.year && x.hits.some((y) => y.turn === x.year))!, late = e.hits.at(-1)!;
    expect(epidemicsTo(h, h.epidemics![0].year - 10)).toEqual([]); expect(landEpidemic(h, e, e.year - 10)).toBeNull();
    const x = landEpidemic(h, e, e.year)!; expect(x.hits.every((v) => v.turn === e.year)).toBe(true); expect(x.hits.length).toBeLessThan(e.hits.length); expect(x.back).toBeNull(); expect(x.left).toBe(1);
    expect(provinceEpidemic(h, late.province, late.turn - 10)?.last.epidemic === e).toBe(false); expect(provinceEpidemic(h, late.province, late.turn)!.last.epidemic).toBe(e);
    for (const t of [provinceEpidemicText(provinceEpidemic(h, late.province, late.turn)!), nationEpidemicText(nationEpidemics(h, alive(h, 3000)[0], 3000)!)]) expect(t).not.toMatch(BAD);
  });
  it('届いた年が記録の年より後になる流行には、その 10 年の分まで人口に入っていると書く。後でなければ書かない', () => {
    const h = isekai(); let late = 0, plainText = 0;
    for (const x of h.epidemics!.flatMap((e) => e.hits)) {
      const p = provinceEpidemic(h, x.province, x.turn)!, ahead = Math.floor(p.hit.at) > x.turn; if (ahead) late++; else plainText++;
      expect(provinceEpidemicText(p).endsWith(`。${x.turn} 年の記録には、${x.turn}〜${x.turn + 9} 年の流行で減った分まで入っている`)).toBe(ahead);
      expect(provinceEpidemicText(provinceEpidemic(h, x.province, Math.min(HISTORY_YEARS, x.turn + 10))!)).toContain('流行した。');
    }
    expect(late).toBeGreaterThan(0); expect(plainText).toBeGreaterThan(0);
  });
  it('きまりの文の数が、係数と式から出た値と合う', () => {
    const t = EPIDEMIC_RULES.join('\n');
    for (const x of [`最大 ${EPI.landKm} km`, `${EPI.seaKm} km`, `流行は ${EPI.stay} 年`, `約 ${EPI.immuneYears} 年ごと`, '最大 35%', '18% ずつ', `約 ${recoveryYears(0.5)} 年`, `約 ${recoveryYears(0.1)} 年`, '1% 以上', APART, '係数はすべて仮置き']) expect(t).toContain(x);
  });
  it('派閥の推定: 疫病の規模は危機の入力の 1 つで、ほかの危機と同じ合わせ方をする', () => {
    const zero = { famine: 0, defeat: 0, wealth: 0, contact: 0, epidemic: 0 };
    expect([crisisSize(zero), crisisSize({ ...zero, epidemic: 0.2 }), crisisSize({ ...zero, epidemic: 0.2, famine: 0.5 })]).toEqual([0, expect.closeTo(0.2, 12), expect.closeTo(0.6, 12)]);
  });
});

describe('52 周目の P2', () => {
  it('P2-1: 国の詳細を置く幅は、右の引き出しに覆われていない地図の幅', () => {
    expect(visibleWidth(0, 1280, null)).toBe(1280); expect(visibleWidth(0, 1280, { left: 880, width: 400 })).toBe(880);
    expect(visibleWidth(56, 1224, { left: 880, width: 400 })).toBe(824); expect(visibleWidth(0, 1280, { left: 1280, width: 0 })).toBe(1280); expect(visibleWidth(0, 375, { left: 0, width: 375 })).toBe(0);
  });
  it('P2-2: 年代記は火口の最大と州の中心の値を分けて書き、区画の欄は州の中心で計算した値だと書く', () => {
    const h = isekai(), g = h.map.provinces;
    for (const ev of h.events.filter((x) => x.kind === 'eruption')) {
      const e = h.eruptions![ev.eruption!], t = ev.chain.find((x) => x.includes('マナ指数は火口で最大'))!, f = (l: string) => ev.facts!.find((x) => x.label.startsWith(l))!.value;
      expect(t).toContain('州の中心の値'); expect(f('火口のマナ指数の増し分')).toBeCloseTo(manaSurge([e], e.cell, e.year), 4); expect(f('火口のある州の中心のマナ指数の増し分')).toBeCloseTo(manaSurge([e], g[e.province].center, e.year), 9);
      const x = provinceManaText(provinceEruption(h, e.province, e.year)!); if (manaSurge(h.eruptions, g[e.province].center, e.year) > 0) for (const w of ['州の中心で計算した値', '選んだ地点のマスの値ではない', '最後の噴火の火口では']) expect(x).toContain(w);
    }
    expect(ERUPTION_RULES.join('')).toContain('州の値は州の中心で計算する');
  });
});
