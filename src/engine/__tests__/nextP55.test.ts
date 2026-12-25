// 次の作業 55 周目（docs/fix-report.md 次の作業 55 周目）: 生成した時点で分裂済みの大陸（地形モデル 4・歴史エンジン版 36）と、超大陸からの巻き戻し再生
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { worldKey } from '../../ai/records';
import { Replay } from '../../components/BreakupReplay';
import { PlanetParams } from '../../components/PlanetPanels';
import { ControlBar } from '../../components/Timeline';
import { DEFAULT_DRIFT_MYR, DEFAULT_PARAMS, type BreakupReplay, type TerrainVersion, type World } from '../../types/world';
import { buildPhase1, newPhase1 } from '../continentSpec';
import { claimSkeleton, verifyEventRecord } from '../claimAudit';
import { CLAIM_TEMPLATES } from '../claimTemplates';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, simulateHistory } from '../history';
import { HistorySession, parseSave, saveMismatch } from '../historySession';
import { compassFrom, plateTracks, REPLAY_STEP_MYR, replayFrame, replayMyr, replaySteps } from '../paleoReplay';
import { getGrid } from '../sphere';
import { BREAKUP_V4, SEED_DRIFT, seedDriftMyr, supercontinentMetrics } from '../supercontinent';
import { generateWorld } from '../world';

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};

/** 値の列の指紋（terrainV3.test.ts と同じ） */
function fp(a: ArrayLike<number>): string {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < a.length; i++) h = Math.imul(h ^ (Math.round(a[i] * 1000) | 0), 16777619) >>> 0;
  return h.toString(16);
}
const g = getGrid();
const cache = new Map<string, World>();
const gen = (seed: string, plateCount = 9, terrainVersion: TerrainVersion = 4) => {
  const key = `${seed}|${plateCount}|${terrainVersion}`;
  if (!cache.has(key)) cache.set(key, generateWorld({ seed, plateCount, terrainVersion }));
  return cache.get(key)!;
};
const SEEDS = ['isekai', 'alpha', 'k', 'bravo', 'charlie', 'delta', 's12', 's25'];
/** 標高から決まる陸（画面の地図の陸） */
const land = (w: World) => supercontinentMetrics(g, Float32Array.from(w.elevation, (e) => (e >= 0 ? 1 : 0)));
/** 生成した時点で分裂済みか（大陸地殻と陸の両方。生成側の判定の結果は使わず、出来上がった世界から数え直す） */
const brokenUp = (w: World) => [supercontinentMetrics(g, w.crust), land(w)].every((m) => m.masses >= 3 && m.largestShare <= 0.6);
const oneContinent = (crust: Float32Array) => { const m = supercontinentMetrics(g, crust); return m.masses === 1 && m.largestShare >= 0.95; };
const mismatch = (a: ArrayLike<number>, b: ArrayLike<number>) => Array.from(a).filter((v, i) => v !== b[i]).length;

describe('1. 生成した時点で分裂済み', () => {
  it('歴史エンジン版 36・乱数版 4。新しい世界の既定は地形モデル 4', () => {
    expect([HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION]).toEqual([36, 4]);
    expect(DEFAULT_PARAMS.terrainVersion).toBe(4);
    expect(newPhase1({ seed: 'x' }).params.terrainVersion).toBe(4);
    expect(BREAKUP_V4.criteria).toMatchObject({ minMasses: 3, largestMax: 0.6 });
  });
  it('どのシードでも、大陸地殻と陸の大きな陸塊が 3 つ以上・最大が 6 割以下。始まりは 1 つの超大陸', () => {
    for (const s of SEEDS) {
      const w = gen(s), p = w.paleo!;
      expect(brokenUp(w), s).toBe(true);
      expect(oneContinent(p.replay.crust), s).toBe(true);
      expect(p.metrics.passed, s).toBe(true);
      expect(p.land, s).toEqual({ masses: land(w).masses, largestShare: land(w).largestShare });
      expect(w.ageMyr).toBe(0);
    }
  });
  it('プレートの数を変えても満たす（5・14 枚）', () => {
    for (const n of [5, 14]) { expect(brokenUp(gen('s90', n)), `${n}`).toBe(true); expect(oneContinent(gen('s90', n).paleo!.replay.crust)).toBe(true); }
  });
  it('検出力: 前の版（地形モデル 3）では、同じ数え方で落ちるシードがある', () => {
    expect(['s12', 's25'].map((s) => brokenUp(gen(s, 9, 3)))).toEqual([false, false]);
  });
  it('分裂時間はシードだけで決まり、2 億〜3 億年に散らばる。指定の値は使わない', () => {
    const ds = Array.from({ length: 200 }, (_, k) => seedDriftMyr(`d${k}`));
    expect(Math.min(...ds)).toBe(SEED_DRIFT.range[0]); expect(Math.max(...ds)).toBe(SEED_DRIFT.range[1]);
    expect(new Set(ds).size).toBe(11);
    const w = generateWorld({ seed: 'k', driftMyr: 120 });
    expect(w.params.driftMyr).toBe(seedDriftMyr('k'));
    expect(fp(w.elevation)).toBe(fp(gen('k').elevation));
  });
  it('同じシードなら同じ世界。海の広さの指定では大陸の配置（試行）は変わらない', () => {
    const a = gen('alpha'), b = generateWorld({ seed: 'alpha' });
    for (const k of ['elevation', 'crust', 'plateId'] as const) expect(fp(b[k])).toBe(fp(a[k]));
    expect(fp(b.mana.index)).toBe(fp(a.mana.index));
    const wide = generateWorld({ seed: 'alpha', oceanFraction: 0.55 });
    expect(wide.paleo!.attempt).toBe(a.paleo!.attempt);
    expect(mismatch(wide.crust, a.crust)).toBe(0);
    expect(wide.stats.landFraction).toBeGreaterThan(0.4);
  });
});

describe('2. 巻き戻し再生', () => {
  it('始点は 1 つの超大陸、終点は生成した大陸地殻と 1 セルも違わない。最後のコマは必ずちょうど終点', () => {
    for (const s of SEEDS) {
      const w = gen(s), r = w.paleo!.replay;
      expect(oneContinent(replayFrame(r, replayMyr(r, 0)).crust), s).toBe(true);
      expect(mismatch(replayFrame(r, replayMyr(r, replaySteps(r))).crust, w.crust), s).toBe(0);
    }
    const odd = { driftMyr: 243 } as BreakupReplay;
    expect([replaySteps(odd), replayMyr(odd, replaySteps(odd)), replayMyr(odd, 48)]).toEqual([49, 243, 240]);
  });
  it('検出力: 運動を変えた再生（逆回し・1 枚だけ速い・時間が 1 コマ足りない）では、終点が合わない', () => {
    const w = gen('isekai'), r = w.paleo!.replay;
    const end = (x: BreakupReplay, myr = r.driftMyr) => mismatch(replayFrame(x, myr).crust, w.crust);
    const plate = plateTracks(r)[0].plate;
    expect(end({ ...r, plates: r.plates.map((p) => ({ ...p, angularVelocity: -p.angularVelocity })) })).toBeGreaterThan(1000);
    expect(end({ ...r, plates: r.plates.map((p) => (p.id === plate ? { ...p, angularVelocity: p.angularVelocity * 1.1 } : p)) })).toBeGreaterThan(50);
    expect(end(r, r.driftMyr - REPLAY_STEP_MYR)).toBeGreaterThan(50);
  });
  it('途中は連続して動く: 1 コマで変わるセルは、始点と終点の差よりずっと少ない', () => {
    const r = gen('isekai').paleo!.replay, f = Array.from({ length: replaySteps(r) + 1 }, (_, k) => replayFrame(r, replayMyr(r, k)).crust.map((c) => (c >= 0.5 ? 1 : 0)));
    const total = mismatch(f[0], f[f.length - 1]);
    const steps = f.slice(1).map((x, k) => mismatch(x, f[k]));
    expect(Math.max(...steps)).toBeLessThan(total / 5);
    expect(steps.every((x) => x > 0)).toBe(true);
  });
  it('プレートの記号の位置は、そのプレートが実際に運んだ大陸の中心と合い、向き・距離・速さも合う', () => {
    let compared = 0;
    for (const s of ['isekai', 'k']) {
      const r = gen(s).paleo!.replay, myr = 40, f = replayFrame(r, myr);
      const total = supercontinentMetrics(g, r.crust).crustShare;
      for (const t of plateTracks(r).filter((x) => x.share > 0.1)) {
        const c = [0, 0, 0, 0];
        for (let i = 0; i < g.N; i++) if (f.plateId[i] === t.plate && f.crust[i] >= 0.5) { c[0] += g.vx[i] * g.area[i]; c[1] += g.vy[i] * g.area[i]; c[2] += g.vz[i] * g.area[i]; c[3] += g.area[i]; }
        const l = Math.hypot(c[0], c[1], c[2]), at = t.at(myr);
        // 衝突で重なる・縁に付け足されるなどで載せた大陸の広さが 1 割より大きく変わったプレートは、中心そのものがずれるので比べない
        if (Math.abs(c[3] / (t.share * total) - 1) < 0.1 && ++compared) expect(6371 * Math.acos(Math.min(1, (c[0] * at[0] + c[1] * at[1] + c[2] * at[2]) / l)), `${s} ${t.label}`).toBeLessThan(300);
        // 速さ × 時間は、極が遠いので大円距離とほぼ同じ（弧の方が長い）
        expect(t.km(r.driftMyr)).toBeLessThanOrEqual(t.cmPerYear * 10 * r.driftMyr * 1.001);
        expect(t.km(0)).toBeCloseTo(0, 3);
      }
    }
    expect(compared).toBeGreaterThanOrEqual(5);
    expect([compassFrom([1, 0, 0], [0, 1, 0]), compassFrom([1, 0, 0], [0.9, 0, 0.4]), compassFrom([1, 0, 0], [0.9, -0.3, -0.3])]).toEqual(['東', '北', '南西']);
  });
  it('再生は世界を変えない', () => {
    const w = gen('k'), snap = () => [w.elevation, w.crust, w.plateId, w.paleo!.replay.crust, w.paleo!.replay.plateId, w.mana.index].map(fp).join() + JSON.stringify([w.params, w.plates, w.paleo!.replay.plates]);
    const before = snap();
    const r = w.paleo!.replay;
    plateTracks(r);
    for (const k of [0, 7, replaySteps(r)]) replayFrame(r, replayMyr(r, k));
    renderToStaticMarkup(createElement(Replay, { world: w }));
    expect(snap()).toBe(before);
  });
  it('画面: 終点で止まった状態から始まり、時間・再生・巻き戻し・プレートの向きと、計算していないことの断りが出る', () => {
    const w = gen('isekai'), html = renderToStaticMarkup(createElement(Replay, { world: w })), n = replaySteps(w.paleo!.replay);
    expect(html).toContain('type="range"'); expect(html).toContain(`max="${n}"`); expect(html).toContain(`value="${n}"`);
    for (const t of ['分裂の始まりから 2.70 億年', '再生', '巻き戻す', '終点への向き', 'マントル対流から計算しておらず', '一定の剛体回転', '裂ける位置は初期のプレート境界が前提', '分裂の後に境界と運動を作り直したもの']) expect(html).toContain(t);
    expect(html).not.toContain('一時停止');
    expect(html).not.toContain('前の版の保存');
    // 生成した後に地質時間を進めた前の版の保存では、終点が今の地図と違うことを書く
    const old = renderToStaticMarkup(createElement(Replay, { world: { ...w, ageMyr: 100 } }));
    expect(old).toContain('1.00 億年分プレートを動かした'); expect(old).not.toContain('黒い線');
  });
});

describe('3. 分裂を選ぶ・進める操作がない', () => {
  it('操作バーと設定に、地質時間を進めるボタンと分裂時間のスライダーがない', () => {
    const bar = renderToStaticMarkup(createElement(ControlBar)), params = renderToStaticMarkup(createElement(PlanetParams));
    expect(bar).toContain('新しい世界'); expect(bar).toContain('分裂の動きを見る'); expect(bar).toContain('分裂した大陸（既定）');
    expect(params).toContain('主要プレート数');
    for (const html of [bar, params]) expect(html).not.toMatch(/5,000 ?万年|分裂からの時間/);
  });
});

describe('4. 保存・再開と、前の版の再現', () => {
  it('地形モデル 3 の世界は、変更の前（b07c2b0）と同じ大陸図・マナ・プレート。進めた地質時間と海面の変更の記録も同じ', () => {
    const rows: [string, number | undefined, string, string, string][] = [['isekai', undefined, '19f8fd64', '83fca809', '73d83fa5'], ['alpha', undefined, '1484c202', 'e489978', '5d7a4975'], ['s6', undefined, 'dfd3328e', '919a34a6', 'acc7f98d'], ['k', 360, '2660a5af', '92e4764e', '53df963d']];
    for (const [seed, driftMyr, ...x] of rows) { const w = generateWorld({ seed, terrainVersion: 3, ...(driftMyr ? { driftMyr } : {}) }); expect([w.elevation, w.mana.index, w.plateId].map(fp), seed).toEqual(x); }
    const save = parseSave({ version: 2, engine: 35, rng: 4, phase1: { params: { seed: 'k', oceanFraction: 0.7, globalTemperature: 15, moisture: 1, manaOutput: 1, plateCount: 9, terrainVersion: 3 }, ops: [{ op: 'deep' }, { op: 'recalibrate', params: { oceanFraction: 0.65 } }, { op: 'deep' }] }, year: 0, pending: null, policy: {}, choices: [] })!;
    const w = buildPhase1(save.phase1);
    expect([w.elevation, w.mana.index, w.plateId].map(fp)).toEqual(['d3497f63', 'f4b93097', '409b35f5']);
    expect([w.ageMyr, w.params.driftMyr]).toEqual([100, DEFAULT_DRIFT_MYR]);
  });
  it('地形モデル 4 の保存は、書き出して読み直しても同じ大陸図になる。記録の鍵は版 3 と分かれる', () => {
    const spec = newPhase1({ seed: 'alpha' });
    const save = parseSave(JSON.parse(JSON.stringify({ version: 2, engine: 36, rng: 4, phase1: spec, year: 0, pending: null, policy: {}, choices: [] })))!;
    const w = buildPhase1(save.phase1);
    expect(fp(w.elevation)).toBe(fp(gen('alpha').elevation));
    expect(worldKey(w)).toBe('alpha|0.7|15|1|1|9|0|quantile|t4');
  });
  it('地形モデル 4 の世界で 3000 年の歴史が通り、どの出来事の題も照合でき、一覧にない定型文の段もない（今までの歴史の試験は地形モデル 3 の世界で行うので、ここで見る）', () => {
    const h = simulateHistory(gen('charlie'));
    expect(h.snapshots.at(-1)!.year).toBe(3000);
    expect(h.events.length).toBeGreaterThan(500);
    expect(h.events.flatMap((e, k) => { const t = verifyEventRecord(h, k).titleProblem; return t ? [`${e.year} ${e.title}: ${t}`] : []; })).toEqual([]);
    const known = CLAIM_TEMPLATES as Record<string, readonly string[]>;
    expect(h.events.flatMap((e) => (e.claims ?? []).filter((c) => c.nature === 'computed').map((c) => claimSkeleton(h, c)).filter((t) => !known[e.kind]?.includes(t)).map((t) => `${e.kind}: ${t}`))).toEqual([]);
  }, 300_000);
  it('地形モデル 4 の世界で始めた歴史も、書き出して読み直すと同じ続きになる', () => {
    const spec = newPhase1({ seed: 'charlie' }), s = new HistorySession(buildPhase1(spec), spec);
    s.advance({ untilYear: 600 }, { auto: true });
    const save = parseSave(JSON.parse(JSON.stringify(s.save())))!, again = HistorySession.restore(buildPhase1(save.phase1), save);
    expect([saveMismatch(save), save.engine, save.phase1.params.terrainVersion]).toEqual([null, 36, 4]);
    const look = (x: HistorySession) => [x.history!.events.map((e) => `${e.year} ${e.title}`), x.history!.snapshots.map((q) => [...q.population])];
    expect(look(again)).toEqual(look(s));
  }, 300_000);
  describe('画面の操作', () => {
    const store = async () => (await import('../../store/useWorldStore')).useWorldStore;
    const idle = async () => { const S = await store(); for (let i = 0; i < 5000 && S.getState().busy; i++) await new Promise((r) => setTimeout(r, 10)); expect(S.getState().busy).toBeNull(); return S.getState(); };
    beforeEach(async () => { mem.clear(); const S = await store(); S.setState(S.getInitialState(), true); });
    it('前の版（分裂時間の指定あり）を読み込んだ後でも、別のシードで作ると既定の版に戻る。同じシードなら同じ版のまま、版を選べばその版', async () => {
      const S = await store();
      mem.set('isekai.resume', JSON.stringify({ v: 1, phase: 1, phase1: { params: { ...DEFAULT_PARAMS, seed: 'k', terrainVersion: 3, driftMyr: 360 }, ops: [] }, year: 0 }));
      expect(S.getState().restoreLast()).toBe(true);
      expect(fp((await idle()).world!.elevation)).toBe('2660a5af');
      S.getState().generate('k');
      expect(fp((await idle()).world!.elevation)).toBe('2660a5af');
      S.getState().generate('s12');
      let st = await idle();
      expect([st.params.terrainVersion, st.phase1.params.terrainVersion, st.world!.params.driftMyr]).toEqual([4, 4, seedDriftMyr('s12')]);
      expect(brokenUp(st.world!)).toBe(true);
      S.getState().generate('alpha', 3);
      st = await idle();
      expect(fp(st.world!.elevation)).toBe('1484c202');
      expect(st.world!.params.driftMyr).toBe(DEFAULT_DRIFT_MYR);
    });
  });
});
