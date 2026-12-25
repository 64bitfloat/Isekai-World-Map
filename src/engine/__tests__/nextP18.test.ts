// 次の作業 18 周目: 宗教の伝播の矢印＋海を越えた戦争の植民・足場の段（どちらも表示のみ。歴史エンジン版 28・乱数版 4 据え置き。docs/fix-report.md 次の作業 18 周目）
//  1. 宗教の矢印: すべての矢印が記録の条件を満たす（交易路: その年に使える隣接で接し、伝播の元が新しい宗教 / 国教・植民地: 起点が持ち主の首都で国教が新しい宗教、
//     植民地は植民した国 = 持ち主で、変化の年までの植民の記録）。記録の宗教の変化は 1 回ずつ数える（矢印 + 印 + 由来不明 = 変化の総数）。由来不明に矢印はない
//  2. 表示: 言語・人・宗教は別々に出し隠しでき、止める手段は共通。凡例は計算していないこと（信徒・宣教師の人数など）を断定しない
//  3. 海を越えた戦争の段: 対象の戦争にだけ段が付き、値（植民の年・往復日数・統治距離）が記録と一致し、開戦の年より後の植民の記録を引かない
//  4. 歴史の結果は変わらない（版・出来事の数・記録の要約）
// 測定値は `[nextP18 測定]` の行に出す（期待値にはしない）
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_STEP, simulateHistory, snapshotAt, type History } from '../history';
import { linkOpenAt } from '../provinces';
import { UNMODELED_RECORD_TERMS } from '../claimAudit';
import { FAITH_ARROWS, FAITH_LABEL, FAITH_MARK_LABEL, faithAt, faithStats, faithStep, movesAt, snapshotIndex } from '../../renderer/migrationArrows';
import { ATK_DIST_LABEL, ATK_REACH_LABEL, SEA_WAR_NOTE, seaWar, seaWarLines, seaWars, type SeaWar } from '../footholdWars';
import { useWorldStore } from '../../store/useWorldStore';

const SEEDS = ['isekai', 'alpha', 'bravo', 'charlie', 'delta', 'echo'];
const histories = new Map<string, History>();
const hist = (seed: string) => {
  // 次の作業 22 周目追補: 版 29 で陸の人の移動が既定になった。この試験の固定値は版 28 の歴史（移動なし）の実測なので、
  // 移動なし（migration: false）の歴史で確かめる（移動なしの歴史は版 28 と同じ。移動ありの既定の歴史は nextP22・nextP22b）
  // 次の作業 49 周目（版 31）: 21 周目までの歴史の数を固定した試験なので、魔石の計算も当時のもの（crystalV30）で読む
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 }), { migration: false, crystalV30: true }));
  return histories.get(seed)!;
};
/** 17 周目と同じ歴史（版 28。版 29 以降は移動なしの歴史）の戦争の数（18 周目は歴史を変えない） */
const WARS: Record<string, number> = { isekai: 711, alpha: 778, bravo: 1020, charlie: 971, delta: 1021, echo: 756 };

describe('版', () => {
  it('歴史エンジン版 28 以上・乱数版 4（表示のみの周）', () => {
    // 次の作業 22 周目追補で 29（移動の既定オン）。今の版の固定は nextP22b.test.ts
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(28);
    expect(HISTORY_RNG_VERSION).toBe(4);
  });
});

describe('宗教の伝播の矢印（6 シード）', () => {
  it.each(SEEDS)('%s: 矢印はすべて記録の条件を満たし、記録の変化は 1 回ずつ数えられ、由来不明に矢印はない', (seed) => {
    const h = hist(seed);
    const P = h.map.provinces;
    const n = P.length;
    const st = faithStats(h);
    console.info(`[nextP18 測定] ${seed} 宗教 ${JSON.stringify(st)}`);
    let total = 0;
    for (let k = 1; k < h.snapshots.length; k++) {
      const prev = h.snapshots[k - 1], cur = h.snapshots[k];
      const year = cur.year;
      const s = faithStep(h, k);
      // 記録の変化の総数
      let diff = 0;
      for (let i = 0; i < n; i++) if (prev.religion[i] !== cur.religion[i]) diff++;
      expect(s.changes).toBe(diff);
      const changedMarks = s.marks.filter((m) => m.changed);
      expect(s.arrows.length + changedMarks.length + s.unknown.length, `${seed} ${year}`).toBe(diff);
      // 1 つの変化は 1 回だけ（矢印の終点・印（changed）・由来不明の州が重ならない）
      const seen = new Set<number>();
      for (const p of [...s.arrows.map((a) => a.to), ...changedMarks.map((m) => m.province), ...s.unknown.map((u) => u.province)]) {
        expect(seen.has(p), `${seed} ${year} 州 ${p} が 2 回`).toBe(false);
        seen.add(p);
        expect(prev.religion[p]).not.toBe(cur.religion[p]);
      }
      total += diff;
      // 伝播の元（前の記録 + そのターンに成立した宗教の聖都）
      const founded = h.religions.filter((r) => r.founded > prev.year && r.founded <= year);
      const base = Array.from(prev.religion);
      for (const r of founded) base[r.origin] = r.id;
      for (const a of s.arrows) {
        expect(cur.religion[a.to]).toBe(a.religion);
        expect(prev.religion[a.to]).toBe(a.fromReligion);
        if (a.kind === 'trade') {
          // 交易路: 起点の州から変わった州へ、その年に使える隣接があり、起点の伝播の元が新しい宗教。候補の数は条件を満たす隣の州の数
          const l = P[a.from].links.find((x) => x.to === a.to);
          expect(l, `${seed} ${year} 交易路 ${a.from}→${a.to}`).toBeDefined();
          expect(linkOpenAt(l!, year)).toBe(true);
          expect(base[a.from]).toBe(a.religion);
          expect(P[a.to].capacity).toBeGreaterThan(0);
          const cands = P[a.to].links.filter((x) => base[x.to] === a.religion && P[x.to].links.some((y) => y.to === a.to && linkOpenAt(y, year))).length;
          // 19 周目: 起点の記録どおりに引いた矢印は候補選びをしない（候補の数・両方の条件はない。記録との一致は nextP19 で確かめる）
          if (a.recorded) {
            expect(a.candidates).toBeUndefined();
            expect(a.alsoState).toBeUndefined();
            expect(cands).toBeGreaterThanOrEqual(1);
          } else expect(a.candidates).toBe(cands);
        } else {
          // 国教・植民地: 起点は持ち主（前後の記録）の首都の州で、その州の宗教（国教化した首都なら改める前）が新しい宗教
          expect(a.polity).toBeDefined();
          const o = a.polity!;
          expect([prev.owner[a.to], cur.owner[a.to]]).toContain(o);
          const cap = (o < prev.capital.length && prev.capital[o] >= 0) ? prev.capital[o] : cur.capital[o];
          expect(a.from).toBe(cap);
          const adopted = h.events.some((e) => e.year === year && e.kind === 'convert' && e.about?.variant === 'stateFaith' && e.province === cap);
          expect(adopted ? base[cap] : cur.religion[cap]).toBe(a.religion);
          if (a.kind === 'colony') {
            // 植民地: 植民した国 = 持ち主・植民の年 ≤ 記録の年（未来の記録は引かない）
            const r = h.oceanRoutes!.find((x) => x.id === a.route)!;
            expect(r.colonies.some((c) => c.province === a.to && c.polity === o && c.year <= year)).toBe(true);
          }
        }
      }
      // 由来不明に矢印はない
      for (const u of s.unknown) expect(s.arrows.some((a) => a.to === u.province)).toBe(false);
      // 国教化の印は国教化の出来事と照合できる。19 周目の起点の記録どおりの印では、出来事が出ない 2 形
      // （国の最初の宗教のターン／前ターンの宗教の区間の後で遷都したターン。nextP19 参照）は記録と照合する
      for (const m of s.marks.filter((x) => x.kind === 'adopt')) {
        const ev = h.events.some((e) => e.year === year && e.kind === 'convert' && e.about?.variant === 'stateFaith' && e.province === m.province && e.about.religion === m.religion);
        const rec = (h.faithOrigins ?? []).find((r) => r.year === year && r.kind === 'adopt' && r.province === m.province && r.religion === m.religion);
        const explained = rec !== undefined && ((h.polities[rec.polity!]?.founded ?? -Infinity) >= year - 10
          || h.events.some((e) => e.year === year - 10 && e.kind === 'relocate' && e.polities?.includes(rec.polity!)));
        expect(ev || explained, `${seed} ${year} adopt 印 州 ${m.province}`).toBe(true);
      }
    }
    expect(st.changes).toBe(total);
    expect(st.byKind.trade + st.byKind.state + st.byKind.colony + st.markChanges + st.unknown).toBe(total);
    // 窓・上限: 窓の中の矢印は上限以内に収まる（測定: 最大 61 本）
    expect(st.window.max).toBeLessThanOrEqual(FAITH_ARROWS.max);
    const m = faithAt(h, 2000);
    expect(m.arrows.every((a) => a.year <= m.year && a.year > m.year - FAITH_ARROWS.window)).toBe(true);
    expect(m.year).toBe(h.snapshots[snapshotIndex(h, 2000)].year);
  }, 600_000);
});

describe('表示: 言語・人・宗教の出し隠しと止める手段', () => {
  it('宗教の矢印は言語・人の矢印と別に出し隠しでき（既定は出す）、動きを止める手段は共通', () => {
    const st = useWorldStore.getState();
    expect(st.showFaithMoves).toBe(true);
    st.setShowFaithMoves(false);
    expect(useWorldStore.getState().showFaithMoves).toBe(false);
    expect(useWorldStore.getState().showLangMoves).toBe(true);
    expect(useWorldStore.getState().showPeopleMoves).toBe(true);
    st.setShowLangMoves(false);
    expect(useWorldStore.getState().showFaithMoves).toBe(false);
    st.setShowLangMoves(true);
    st.setShowFaithMoves(true);
    expect(useWorldStore.getState().showFaithMoves).toBe(true);
    const map = readFileSync(new URL('../../components/MapCanvas.tsx', import.meta.url), 'utf8');
    // 宗教の矢印は宗教の表示のときだけ、粒子とは別に地図の描画で常に描く（国名の描画の区間より前）
    const draw = map.slice(map.indexOf('// 宗教の伝播の矢印（次の作業 18 周目'), map.indexOf('// 国名と首都'));
    expect(draw).toMatch(/modeRef\.current === 'religion'/);
    expect(draw).toMatch(/st\.showFaithMoves/);
    expect(draw).toMatch(/faithAt\(hist, yearRef\.current\)/);
    // 粒子: 宗教の表示では showFaithMoves と animateMoves（共通の止める手段）に従う
    const eff = map.slice(map.indexOf('// 言語・人類の移動の矢印の上を流れる粒子'), map.indexOf('// 地図の文字の書体'));
    expect(eff).toMatch(/!animateMoves/);
    expect(eff).toMatch(/faithMode \? !showFaithMoves/);
    expect(eff).toMatch(/faithAt\(hist, yearRef\.current\)/);
    expect(eff).toMatch(/showFaithMoves\]/);
    // 凡例のボタン
    const legend = map.slice(map.indexOf('data-testid="faith-legend"'), map.indexOf('{world && <ControlBar />}'));
    expect(legend).toMatch(/aria-pressed=\{showFaithMoves\}/);
    expect(legend).toMatch(/aria-pressed=\{animateMoves\}/);
    expect(legend).toMatch(/移動の動きを止める/);
  });

  it('凡例の文言は計算していないこと（信徒・宣教師の人数、改宗の進み具合）を断定しない', () => {
    const map = readFileSync(new URL('../../components/MapCanvas.tsx', import.meta.url), 'utf8');
    const legend = map.slice(map.indexOf('data-testid="faith-legend"'), map.indexOf('{world && <ControlBar />}'));
    const labels = [...Object.values(FAITH_LABEL), ...Object.values(FAITH_MARK_LABEL)].join('\n');
    // ラベルは人数・宣教・布教・殉教・巡礼者の移動を書かない
    expect(labels).not.toMatch(/人数|宣教|布教|殉教|信徒|巡礼|改宗者|伝道/);
    expect(UNMODELED_RECORD_TERMS.test(labels)).toBe(false);
    // 凡例の本文は、計算していないことを「計算していない」と書く（断定の形で人数・宣教を書かない）
    expect(legend).toMatch(/信徒や宣教師の人数、改宗の進み具合は計算していない/);
    expect(legend).toMatch(/由来を記録で辿れない変化/);
    expect(legend).not.toMatch(/宣教師が(運|広め|渡)|信徒が(移|増え)|布教した/);
    // 植民者が信仰を運ぶ計算はないことを書く
    expect(FAITH_LABEL.colony).toMatch(/植民者が信仰を運ぶ計算はない/);
  });
});

/** 海を越えた戦争の判定（試験側で作り直す: 争う州が攻撃側の首都と別のまとまりか、勝った国に移った州に勝った国の首都と別のまとまりの州がある） */
function isSeaWar(h: History, k: number): boolean {
  const e = h.events[k];
  if (e.kind !== 'war' || !e.roles) return false;
  const lg = h.landGroup!;
  const prev = snapshotAt(h, e.year - HISTORY_STEP);
  const cap = (o: number) => (o < prev.capital.length ? prev.capital[o] : -1);
  const a = e.roles.attacker;
  if (cap(a) < 0) return false;
  const w = e.outcome?.winner ?? (e.success ? a : e.roles.defender);
  return lg[cap(a)] !== lg[e.roles.province] || (cap(w) >= 0 && (e.moves ?? []).some((mv) => mv.to === w && lg[mv.p] !== lg[cap(w)]));
}

const nm = (h: History) => ({ province: (p: number) => `州${p}`, polity: (id: number) => h.polities[id]?.name ?? `国${id}`, event: (k: number) => h.events[k].title });

describe('海を越えた戦争の植民・足場の段（6 シード）', () => {
  it.each(SEEDS)('%s: 対象の戦争にだけ段が付き、値が記録と一致し、未来の植民の記録を引かない', (seed) => {
    const h = hist(seed);
    const lg = h.landGroup!;
    expect(h.events.filter((e) => e.kind === 'war').length).toBe(WARS[seed]);
    const ws = seaWars(h);
    console.info(`[nextP18 測定] ${seed} 海を越えた戦争 ${ws.length} 件 ${JSON.stringify(ws.map((f) => ({ ev: f.event, y: f.year, cross: f.crossTarget, moved: f.crossMoves.length, tc: f.targetColony?.role ?? null, mc: f.movedColonies.length, mu: f.movedUnmatched, gains: f.foothold?.gains.length ?? null })))}`);
    h.events.forEach((e, k) => {
      if (e.kind !== 'war') { expect(seaWar(h, k)).toBeNull(); return; }
      const f = seaWar(h, k);
      // 足場・海を越えた移転のない戦争には段が付かない
      expect(f !== null, `${seed} ${e.year} ${e.title}`).toBe(isSeaWar(h, k));
      if (!f) return;
      const lines = seaWarLines(f, nm(h));
      expect(lines.length).toBeGreaterThan(0);
      // 文に計算していない動機の断定・計算していない語がない
      for (const l of lines) {
        expect(UNMODELED_RECORD_TERMS.test(l), l).toBe(false);
        expect(l).not.toMatch(/守るため|守ろうと|奪還|報復|復讐|野心|威信のため|植民地を(守|取り戻)/);
      }
      // 植民の記録の値は記録と一致し、開戦の年より後のものはない
      const checkColony = (c: { route: number; province: number; year: number; polity: number; outDays?: number; backDays?: number; port: number; discovered: number }) => {
        expect(c.year).toBeLessThanOrEqual(e.year);
        const r = h.oceanRoutes!.find((x) => x.id === c.route)!;
        expect(r.from).toBe(c.port);
        expect(r.year).toBe(c.discovered);
        const rec = r.colonies.find((x) => x.province === c.province && x.year === c.year && x.polity === c.polity)!;
        expect(rec).toBeDefined();
        expect(c.outDays).toBe(rec.outDays);
        expect(c.backDays).toBe(rec.backDays);
        if (rec.outDays !== undefined) expect(lines.join('\n')).toContain(`往路 ${rec.outDays.toFixed(1)} 日・復路 ${rec.backDays!.toFixed(1)} 日`);
      };
      if (f.targetColony) {
        checkColony(f.targetColony);
        expect(f.targetColony.province).toBe(e.roles!.province);
        expect(f.targetColony.role).toBe(f.targetColony.polity === f.attacker ? 'attacker' : f.targetColony.polity === f.defender ? 'defender' : 'other');
      }
      for (const c of f.movedColonies) {
        checkColony(c);
        // 植民した国 = 負けた国のものだけ段にする
        expect(c.polity).toBe(f.loser);
        expect(f.crossMoves).toContain(c.province);
      }
      // 海を越えて移った州は勝った国に移った州で、勝った国の首都と別のまとまり
      for (const p of f.crossMoves) {
        expect((e.moves ?? []).some((mv) => mv.p === p && mv.to === f.winner)).toBe(true);
        expect(lg[p]).not.toBe(lg[f.winnerCapital]);
      }
      if (f.crossTarget) {
        const fh = f.foothold!;
        // 足場は攻撃側の州で争う州のまとまり、来歴の出来事はこの戦争より前で、足場の州を攻撃側に移している
        for (const p of fh.provinces) expect(lg[p]).toBe(lg[f.province]);
        for (const g of fh.gains) {
          expect(g.event).toBeLessThan(k);
          for (const p of g.provinces) expect((h.events[g.event].moves ?? []).some((mv) => mv.p === p && mv.to === f.attacker)).toBe(true);
        }
        if (fh.colony) { checkColony(fh.colony); expect(fh.colony.polity).toBe(f.attacker); }
        // 統治距離は戦争の記録の兵力比の入力そのもの
        expect(f.atkDist).toBe(e.facts!.find((x) => x.label === ATK_DIST_LABEL)!.value);
        expect(f.atkReach).toBe(e.facts!.find((x) => x.label === ATK_REACH_LABEL)!.value);
        expect(lines.join('\n')).toContain(`${f.atkDist!.toFixed(1)} 日`);
      } else {
        expect(f.foothold).toBeNull();
        expect(f.atkDist).toBeUndefined();
      }
    });
  }, 600_000);

  it('6 シード合わせて、3 つの形（A: 講和・併合で植民地が移る、B: 植民地を攻め本国が移る、C: 海の向こうの足場からの戦争）がどれも段になる', () => {
    const all: SeaWar[] = SEEDS.flatMap((s) => seaWars(hist(s)));
    expect(all.some((f) => !f.crossTarget && f.movedColonies.length > 0)).toBe(true);
    expect(all.some((f) => !f.crossTarget && f.targetColony?.role === 'defender')).toBe(true);
    expect(all.some((f) => f.crossTarget && f.foothold!.provinces.length > 0)).toBe(true);
    expect(SEA_WAR_NOTE).toMatch(/表示側で記録/);
    expect(SEA_WAR_NOTE).toMatch(/動機は足さない/);
  }, 600_000);

  it('開戦の年より後の植民の記録は引かない（植民の年を開戦の後へずらした写しでは、その植民の記録が段から消える）', () => {
    let found: { h: History; f: SeaWar } | null = null;
    for (const s of SEEDS) {
      const f = seaWars(hist(s)).find((x) => x.targetColony || x.movedColonies.length);
      if (f) { found = { h: hist(s), f }; break; }
    }
    expect(found).not.toBeNull();
    const { h, f } = found!;
    const c = f.targetColony ?? f.movedColonies[0];
    const shifted: History = {
      ...h,
      oceanRoutes: h.oceanRoutes!.map((r) => ({ ...r, colonies: r.colonies.map((x) => (x.province === c.province && x.year === c.year ? { ...x, year: f.year + HISTORY_STEP } : x)) })),
    };
    const g = seaWar(shifted, f.event)!;
    expect(g).not.toBeNull();
    const all = [g.targetColony, ...g.movedColonies, g.foothold?.colony].filter((x) => x !== null && x !== undefined);
    expect(all.some((x) => x!.province === c.province && x!.year > f.year)).toBe(false);
    expect(all.some((x) => x!.province === c.province && x!.year === c.year)).toBe(false);
  }, 600_000);
});

describe('歴史の結果は変わらない', () => {
  it('宗教の矢印・海を越えた戦争の段を作っても、記録・出来事・航路は変わらない', () => {
    const h = hist('isekai');
    const sig = (x: History) => `${x.events.length}|${x.snapshots.length}|${(x.oceanRoutes ?? []).length}|${x.snapshots.reduce((a, s) => a + s.population.reduce((p, v) => p + v, 0) + s.owner.reduce((p, v) => p + v, 0) + s.religion.reduce((p, v) => p + v, 0), 0)}|${x.events.reduce((a, e) => a + e.chain.length, 0)}`;
    const before = sig(h);
    faithStats(h);
    for (let y = 0; y <= 3000; y += 250) { faithAt(h, y); movesAt(h, y); }
    seaWars(h);
    expect(sig(h)).toBe(before);
    expect(sig(simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }), { migration: false, crystalV30: true }))).toBe(before);
  }, 600_000);
});
