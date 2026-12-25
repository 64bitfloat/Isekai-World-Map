// 次の作業 16 周目: 言語・人類の移動の矢印（表示のみ。歴史の計算・乱数・保存の形は変えない）
//  1. 矢印は既存の記録と一致する: 言語の矢印は 10 年ごとの記録の州の民族の変化ごとに、植民・分化・農耕の伝播・同化の記録の条件を
//     独立に確かめ直して成り立つ。人類の矢印は外洋の航路の発見・植民の記録そのもの
//  2. 由来不明で捏造しない: 記録の変化はすべて、矢印・分化で一緒に移った州・語族の祖・由来不明のどれか 1 つに数えられ、
//     条件を満たさない変化（合成）には矢印を引かない
//  3. 表示年で切り替わる（窓・丸め）、年送りで先の記録が足されても前の年の矢印は変わらない
//  4. 止める・動かす（凡例のボタンと既定値）、凡例の文言は計算していないことを断定しない
//  5. 歴史の結果は変わらない
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_STEP, simulateHistory, snapshotAt, type History, type Snapshot } from '../history';
import { HistorySession, DEFAULT_POLICY } from '../historySession';
import { buildPhase1, newPhase1 } from '../continentSpec';
import { LANG_LABEL, MOVE_ARROWS, PEOPLE_LABEL, arrowAlpha, arrowGeom, moveStats, movesAt, pointOn, snapshotIndex, stepMoves, type LangArrow } from '../../renderer/migrationArrows';
import { useWorldStore } from '../../store/useWorldStore';

const histories = new Map<string, History>();
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 })));
  return histories.get(seed)!;
};
const SEEDS = ['isekai', 'alpha', 'delta'];
/** キャッシュ（記録の object ごと）を通らないように、記録だけ新しい object にした写し */
const fresh = (h: History): History => ({ ...h, snapshots: h.snapshots.map((s) => ({ ...s })) });
const cul = (s: Snapshot, i: number) => s.culture[i] ?? -1;

describe('16 周目: 版は据え置き（表示のみの変更）', () => {
  it('歴史エンジン版 27・乱数版 3', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(27); // 次の作業 17 周目で 28（nextP17.test.ts で確かめる）
    expect(HISTORY_RNG_VERSION).toBeGreaterThanOrEqual(3); // 次の作業 17 周目で 4
  });
});

/** 言語の矢印 1 本が記録の条件を満たすか（renderer の分類とは別に、記録から直接確かめる） */
function checkLangArrow(h: History, a: LangArrow): string | null {
  const k = Math.round(a.year / HISTORY_STEP);
  const prev = h.snapshots[k - 1], cur = h.snapshots[k];
  if (!prev || cur.year !== a.year) return '記録の年が違う';
  if (cul(prev, a.to) !== a.fromCulture || cul(cur, a.to) !== a.culture || a.fromCulture === a.culture) return '州の民族の変化が記録と違う';
  const has = (j: number, c: number) => cul(prev, j) === c || cul(cur, j) === c;
  const P = h.map.provinces;
  switch (a.kind) {
    case 'colony': {
      const r = (h.oceanRoutes ?? []).find((x) => x.id === a.route);
      if (!r || r.from !== a.from || !r.colonies.some((c) => c.year === a.year && c.province === a.to)) return '植民の記録がない';
      if (a.fromCulture !== -1 || !has(a.from, a.culture)) return '植民先に民族があった / 港の州の民族と違う';
      return null;
    }
    case 'split': {
      const e = h.events.find((x) => x.kind === 'culture' && x.year === a.year && x.about?.culture === a.culture && x.province === a.to);
      if (!e) return '分化の出来事がない';
      if (h.cultures[a.culture].parent !== e.about!.fromCulture) return '民族の親と出来事の元の民族が違う';
      if (h.cultures[e.about!.fromCulture!].origin !== a.from) return '起点が元の民族の故地でない';
      return null;
    }
    case 'farming': {
      if (h.agricultureYear[a.to] !== a.year) return '農耕の始まりの年が違う';
      const ocean = (h.oceanRoutes ?? []).some((r) => (r.year < a.year && ((r.from === a.from && r.to === a.to) || (r.to === a.from && r.from === a.to)))
        || r.colonies.some((c) => c.year < a.year && ((r.from === a.from && c.province === a.to) || (c.province === a.from && r.from === a.to))));
      if (!P[a.to].links.some((l) => l.to === a.from) && !ocean) return '起点が隣の州でない';
      if (!(h.agricultureYear[a.from] <= a.year)) return '起点の農耕がまだ始まっていない';
      if (!has(a.from, a.culture)) return '起点の民族が違う';
      // 19 周目: 起点の記録どおりに引いた矢印は候補選びをしない（候補の数はない。記録との一致は nextP19 で確かめる）
      if (a.recorded) return a.candidates === undefined ? null : '記録どおりの矢印に候補の数がある';
      if (!(a.candidates! >= 1)) return '候補の数がない';
      return null;
    }
    case 'assimilation': {
      if (!P[a.to].links.some((l) => l.to === a.from && l.kind !== 'sea')) return '起点が陸で接する州でない';
      if (!has(a.from, a.culture)) return '起点の民族が違う';
      const owners = [prev.owner[a.to], cur.owner[a.to]].filter((o) => o >= 0);
      const ruled = owners.some((o) => [prev.capital[o], cur.capital[o]].some((cp) => cp !== undefined && cp >= 0 && has(cp, a.culture)));
      if (!ruled) return '持ち主の首都の民族が違う';
      return null;
    }
  }
}

describe('16 周目: 言語の矢印は既存の記録と一致する（複数シード）', () => {
  it.each(SEEDS)('%s: すべての言語の矢印が、植民・分化・農耕の伝播・同化の記録の条件を満たす', (seed) => {
    const h = hist(seed);
    const bad: string[] = [];
    const kinds = new Set<string>();
    for (let k = 1; k < h.snapshots.length; k++) {
      for (const a of stepMoves(h, k).arrows) {
        kinds.add(a.kind);
        const why = checkLangArrow(h, a);
        if (why) bad.push(`${a.year} ${a.kind} ${a.from}→${a.to}: ${why}`);
      }
    }
    expect(bad).toEqual([]);
    // 農耕の伝播と同化はどのシードでも起きる
    expect(kinds.has('farming')).toBe(true);
    expect(kinds.has('assimilation')).toBe(true);
  }, 300_000);

  it.each(SEEDS)('%s: 記録の民族の変化はすべて 1 回ずつ数えられる（矢印・分化で一緒に移った州・語族の祖・由来不明）', (seed) => {
    const h = hist(seed);
    for (let k = 1; k < h.snapshots.length; k++) {
      const prev = h.snapshots[k - 1], cur = h.snapshots[k];
      let changed = 0;
      for (let i = 0; i < cur.culture.length; i++) if (cul(prev, i) !== cul(cur, i) && cul(cur, i) >= 0) changed++;
      const s = stepMoves(h, k);
      expect(s.arrows.length + s.splitMembers + s.rootChanges + s.unknown.length).toBe(changed);
      // 矢印と由来不明は同じ州を重ねて数えない
      const to = new Set(s.arrows.map((a) => a.to));
      for (const u of s.unknown) expect(to.has(u.province)).toBe(false);
    }
    // 件数（窓・上限の根拠の測定。docs/fix-report.md 16 周目）
    const st = moveStats(h);
    console.info(`[nextP16 件数] ${seed} ${JSON.stringify(st)}`);
    expect(st.changes).toBeGreaterThan(0);
  }, 300_000);
});

describe('16 周目: 由来を辿れない変化に矢印を捏造しない（合成）', () => {
  it('存在しない民族への変化・どの条件の記録もない遠い民族への変化は由来不明として数え、矢印を引かない', () => {
    const h0 = hist('isekai');
    const h = fresh(h0);
    const P = h.map.provinces;
    // 農耕の伝播・植民・分化・祖のどれでもない年の、民族のある州を選ぶ
    const k = h.snapshots.findIndex((s, kk) => kk > 0 && s.year >= 1500);
    const year = h.snapshots[k].year;
    const prev = h.snapshots[k - 1];
    const cur = h.snapshots[k];
    const colonyTo = new Set((h.oceanRoutes ?? []).flatMap((r) => r.colonies.filter((c) => c.year === year).map((c) => c.province)));
    const quiet = (i: number) => cul(prev, i) >= 0 && cul(prev, i) === cul(cur, i) && h.agricultureYear[i] !== year && !colonyTo.has(i);
    const i1 = P.findIndex((_, i) => quiet(i));
    expect(i1).toBeGreaterThanOrEqual(0);
    // どの隣の州（陸・近海・航路）にも、持ち主の首都にもいない、既存の民族
    const ocean = new Set((h.oceanRoutes ?? []).flatMap((r) => [r.from, r.to, ...r.colonies.map((c) => c.province)]));
    let i2 = -1, far = -1;
    for (let i = 0; i < P.length && i2 < 0; i++) {
      if (i === i1 || !quiet(i) || ocean.has(i)) continue;
      const near = new Set<number>();
      for (const l of P[i].links) { near.add(cul(prev, l.to)); near.add(cul(cur, l.to)); }
      for (const o of [prev.owner[i], cur.owner[i]]) if (o >= 0) for (const cp of [prev.capital[o], cur.capital[o]]) if (cp >= 0) { near.add(cul(prev, cp)); near.add(cul(cur, cp)); }
      const c = h.cultures.find((x) => !near.has(x.id) && x.id !== cul(prev, i) && x.founded < year - 100);
      if (c) { i2 = i; far = c.id; }
    }
    expect(i2).toBeGreaterThanOrEqual(0);
    const culture = Int16Array.from(cur.culture);
    culture[i1] = h.cultures.length; // 記録にない民族
    culture[i2] = far;
    h.snapshots[k] = { ...cur, culture };
    const s = stepMoves(h, k);
    expect(s.arrows.some((a) => a.to === i1 || a.to === i2)).toBe(false);
    expect(s.unknown.map((u) => u.province)).toEqual(expect.arrayContaining([i1, i2]));
    // 元の歴史の同じ記録の分類には触れていない
    expect(stepMoves(h0, k).unknown.some((u) => u.province === i1 || u.province === i2)).toBe(false);
  }, 300_000);
});

describe('16 周目: 人類の矢印は外洋の航路の記録そのもの', () => {
  it.each(SEEDS)('%s: 表示年の窓の発見・植民がすべて出て、港の州 → 到着・植民先の州', (seed) => {
    const h = hist(seed);
    const routes = h.oceanRoutes ?? [];
    for (const y of [1500, 2000, 2200, 2500, 3000]) {
      const m = movesAt(h, y);
      const exp: string[] = [];
      for (const r of routes) {
        if (r.year <= m.year && r.year > m.year - MOVE_ARROWS.peopleWindow) exp.push(`d:${r.id}:${r.from}>${r.to}:${r.year}`);
        for (const c of r.colonies) if (c.year <= m.year && c.year > m.year - MOVE_ARROWS.peopleWindow) exp.push(`c:${r.id}:${r.from}>${c.province}:${c.year}`);
      }
      const got = m.people.map((a) => `${a.kind[0]}:${a.route}:${a.from}>${a.to}:${a.year}`);
      expect(m.peopleTotal).toBe(exp.length);
      if (exp.length <= MOVE_ARROWS.maxPeople) expect([...got].sort()).toEqual([...exp].sort());
    }
  }, 300_000);
});

describe('16 周目: 表示年で矢印が切り替わる（再生・年送り・年の直接指定）', () => {
  it('isekai: 表示年の窓の中の記録の矢印だけが出て、年を変えると別の一覧になる。年は snapshotAt と同じに丸める', () => {
    const h = hist('isekai');
    const seen = new Set<string>();
    for (let y = 0; y <= 3000; y += 100) {
      const m = movesAt(h, y);
      expect(m.year).toBe(snapshotAt(h, y).year);
      for (const a of m.lang) expect(a.year <= m.year && a.year > m.year - MOVE_ARROWS.langWindow).toBe(true);
      for (const a of m.people) expect(a.year <= m.year && a.year > m.year - MOVE_ARROWS.peopleWindow).toBe(true);
      // 表示年の記録の矢印は（上限内なら）すべて含まれる
      const own = stepMoves(h, snapshotIndex(h, y)).arrows;
      if (m.langTotal <= MOVE_ARROWS.maxLang) for (const a of own) expect(m.lang).toContain(a);
      seen.add(m.lang.map((a) => `${a.year}:${a.to}`).join(','));
    }
    expect(seen.size).toBeGreaterThan(5);
    // 直接指定した 10 年刻みでない年は、snapshotAt と同じ記録に丸める
    expect(movesAt(h, 1234)).toBe(movesAt(h, 1230));
    expect(movesAt(h, 1236).year).toBe(1240);
    // 不透明度: 表示年の記録 = 1、窓の端 = minAlpha
    expect(arrowAlpha(0, 50)).toBe(1);
    expect(arrowAlpha(50, 50)).toBeCloseTo(MOVE_ARROWS.minAlpha, 9);
  }, 300_000);

  it('矢印の形: 起点・終点は州の中心、日付変更線をまたぐときは近い向きにつなぐ。人類の矢印は弧', () => {
    const h = hist('isekai');
    const W = h.world.width;
    let a: LangArrow | undefined;
    for (let k = 1; k < h.snapshots.length && !a; k++) a = stepMoves(h, k).arrows[0];
    if (!a) throw new Error('言語の矢印がない');
    const g = arrowGeom(h, a);
    const c = h.map.provinces[a.from].center;
    expect(g.ax).toBeCloseTo(((c % W) + 0.5) / W, 9);
    expect(Math.abs(g.bx - g.ax)).toBeLessThanOrEqual(0.5);
    expect(pointOn(g, 0)).toEqual([g.ax, g.ay]);
    const end = pointOn(g, 1);
    expect(end[0]).toBeCloseTo(g.bx, 9);
    expect(end[1]).toBeCloseTo(g.by, 9);
    // 言語は直線（制御点 = 中点）
    expect(g.cx).toBeCloseTo((g.ax + g.bx) / 2, 9);
    const p = (h.oceanRoutes ?? [])[0];
    if (p) {
      const gp = arrowGeom(h, { from: p.from, to: p.to, layer: 'people' });
      expect(Math.hypot(gp.cx - (gp.ax + gp.bx) / 2, gp.cy - (gp.ay + gp.by) / 2)).toBeGreaterThan(0);
    }
  }, 300_000);

  it('年送り: 先の記録が足されても、前の年の矢印・由来不明の分類は変わらない（キャッシュを通さずに作り直しても同じ）', () => {
    const spec = newPhase1({ seed: 'isekai', terrainVersion: 3 });
    const s = new HistorySession(buildPhase1(spec), spec, { ...DEFAULT_POLICY, tiers: [] });
    s.advance({ turns: 150 });
    const hA = s.history!;
    const lastA = hA.snapshots.length - 1;
    const key = (h: History) => {
      const out: string[] = [];
      for (let k = 1; k <= lastA; k++) {
        const st = stepMoves(h, k);
        out.push(`${k}|${st.arrows.map((a) => `${a.kind}:${a.from}>${a.to}:${a.culture}`).join(',')}|${st.unknown.length}|${st.splitMembers}|${st.rootChanges}`);
      }
      return out.join('\n');
    };
    const A = key(fresh(hA));
    s.advance({ turns: 150 });
    expect(s.history!.snapshots.length).toBeGreaterThan(lastA + 1);
    expect(key(fresh(s.history!))).toBe(A);
  }, 300_000);
});

describe('16 周目: 止める・動かす', () => {
  it('凡例のボタンで止め・動かし、言語と人の矢印を別々に出し隠しできる（既定: 矢印は出す、動きは「視差効果を減らす」設定がなければ動かす）', () => {
    const st = useWorldStore.getState();
    // テストの環境（window なし）では「視差効果を減らす」設定がないので動かす
    expect(st.animateMoves).toBe(true);
    expect(st.showLangMoves).toBe(true);
    expect(st.showPeopleMoves).toBe(true);
    st.setAnimateMoves(false);
    expect(useWorldStore.getState().animateMoves).toBe(false);
    st.setAnimateMoves(true);
    expect(useWorldStore.getState().animateMoves).toBe(true);
    st.setShowLangMoves(false);
    expect(useWorldStore.getState().showLangMoves).toBe(false);
    expect(useWorldStore.getState().showPeopleMoves).toBe(true);
    st.setShowLangMoves(true);
    const store = readFileSync(new URL('../../store/useWorldStore.ts', import.meta.url), 'utf8');
    expect(store).toMatch(/animateMoves: typeof window === 'undefined' \|\| !window\.matchMedia\?\.\('\(prefers-reduced-motion: reduce\)'\)\.matches/);
    const map = readFileSync(new URL('../../components/MapCanvas.tsx', import.meta.url), 'utf8');
    // 粒子の効果は止めたときに何もしない（後始末で層を消す）。表示年は毎コマ読み直す
    const eff = map.slice(map.indexOf('// 言語・人類の移動の矢印の上を流れる粒子'), map.indexOf('// 地図の文字の書体'));
    expect(eff).toMatch(/!animateMoves/);
    expect(eff).toMatch(/movesAt\(hist, yearRef\.current\)/);
    // 18 周目: 宗教の矢印の出し隠し（showFaithMoves）も同じ効果の依存に入る
    expect(eff).toMatch(/\[world, layer, animateMoves, politicalMode, showLangMoves, showPeopleMoves, showFaithMoves\]/);
    // 凡例のボタン（aria-pressed）
    expect(map).toMatch(/aria-pressed=\{animateMoves\}/);
    expect(map).toMatch(/aria-pressed=\{showLangMoves\}/);
    expect(map).toMatch(/aria-pressed=\{showPeopleMoves\}/);
    // 静止画でも読めるよう、矢印は粒子とは別に地図の描画で常に描く（国名の描画の区間より前）
    const draw = map.slice(map.indexOf('// 言語・人類の移動の矢印（次の作業 16 周目'), map.indexOf('// 国名と首都'));
    expect(draw).toMatch(/movesAt\(hist, yearRef\.current\)/);
    expect(draw).not.toMatch(/strokeText|shadowBlur/);
  });
});

describe('16 周目: 凡例の文言', () => {
  it('計算していないこと（移住の人数・陸の移動・人々の移住）を断定しない', () => {
    const map = readFileSync(new URL('../../components/MapCanvas.tsx', import.meta.url), 'utf8');
    const legend = map.slice(map.indexOf('data-testid="moves-legend"'), map.indexOf('{world && <ControlBar />}'));
    const texts = [...Object.values(LANG_LABEL), ...Object.values(PEOPLE_LABEL), legend].join('\n');
    expect(texts).not.toMatch(/移住した|人々が移|民族移動|大移動|難民/);
    // 計算していないことは「計算していない」と書く
    expect(legend).toMatch(/移った人数は計算していない/);
    expect(legend).toMatch(/区画の間で人口を動かす計算はない/);
    expect(legend).toMatch(/由来を記録で辿れない変化/);
  });
});

describe('16 周目: 歴史の結果は変わらない', () => {
  it('矢印・件数を作っても歴史（記録・出来事・航路）は変わらない', () => {
    const h = simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }));
    const sig = (x: History) => `${x.events.length}|${x.snapshots.length}|${(x.oceanRoutes ?? []).length}|${x.snapshots.reduce((a, s) => a + s.population.reduce((p, v) => p + v, 0) + s.owner.reduce((p, v) => p + v, 0) + s.culture.reduce((p, v) => p + v, 0), 0)}|${Array.from(x.agricultureYear).filter((v) => !Number.isNaN(v)).reduce((a, b) => a + b, 0)}`;
    const before = sig(h);
    moveStats(h);
    for (let y = 0; y <= 3000; y += 250) movesAt(h, y);
    expect(sig(h)).toBe(before);
    expect(sig(hist('isekai'))).toBe(before);
  }, 300_000);
});
