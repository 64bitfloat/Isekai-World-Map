// 次の作業 25 周目（docs/fix-report.md 次の作業 25 周目）: 鉱床取得・建国直後の採掘開始時期の説明（24 周目 Codex P2）。
//  1. 版 30・乱数版 4 のまま（読み取りの関数 crystalTiming と表示だけ。歴史・乱数・保存は変えない）
//  2. 監査と同じ 6 シードの全ターンで、採掘の時期の形（成立のターン・鉱床を得たターン・鉱床を失い備蓄も空・成立以来鉱床なし）が
//     記録から確かめられ、「次のターンから採掘の対象」の形は次のターンの記録で掘り始めたか、鉱床の州の人口 0 で掘れないかのどちらかで説明できる
//  3. 実形の固定: alpha 2000 年ギムダ（戦争で鉱床を得たターン。2010 年に採掘開始、それでも配分は 5% 未満）、
//     charlie 2000 年スレイヴィク（成立のターン。2010 年に採掘開始）・3000 年ドヘド（成立のターン。次のターンの記録なし）、
//     isekai 2000 年ウン（1500 年に鉱床をすべて失い備蓄も空）、alpha 1000 年クァンミョングナラ（成立以来鉱床なし）、
//     isekai 1670 年マライン（鉱床を得たが州の人口 0 で次のターンも掘れない）
//  4. 24 周目の備蓄だけの形（C19）は reserveOnly として crystalReserveOrigin の文をそのまま使う（混同しない）
//  5. 古い写し（無主の州の取り込みの記録 expansions がない）では、取り込みで得た鉱床の形は確かめられない扱いになる
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, simulateHistory, type History } from '../history';
import { CRYSTAL_TIMING_LABEL, crystalReserveOrigin, crystalTiming } from '../crystalOrigin';
import { explainWealth } from '../wealth';
import { nationTraits } from '../nationTraits';

const histories = new Map<string, History>();
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 })));
  return histories.get(seed)!;
};
/** 実例を固定した試験の歴史: 次の作業 49 周目より前の魔石の計算（crystalV30。版 30 と同じ歴史になる。版 31 では歴史が変わり、同じ年・国の例がない） */
const fixed = (seed: string) => {
  const key = `${seed}:v30`;
  if (!histories.has(key)) histories.set(key, simulateHistory(generateWorld({ seed, terrainVersion: 3 }), { crystalV30: true }));
  return histories.get(key)!;
};
const SEEDS = ['isekai', 'alpha', 'bravo', 'charlie', 'delta', 'echo'];
/** その年に存続している同名の国（同名の滅んだ国と区別する） */
const idAt = (h: History, name: string, year: number) => {
  const s = h.snapshots.find((x) => x.year === year)!;
  return h.polities.find((p) => p.name === name && (s.capital[p.id] ?? -1) >= 0)!.id;
};
const isDep = (h: History, i: number) => h.map.provinces[i].resources.includes('manaCrystal');

describe('次の作業 25 周目: 魔石の採掘の時期の形', () => {
  it('版 30・乱数版 4 のまま', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(30); // 次の作業 49 周目で 31（nextP49.test.ts で確かめる）
    expect(HISTORY_RNG_VERSION).toBe(4);
  });

  const kinds = new Map<string, number>();
  it.each(SEEDS)('%s の全ターンで、採掘の時期の形を記録から確かめられる', (seed) => {
    const h = hist(seed);
    const S = h.snapshots;
    for (let k = 0; k < S.length; k++) {
      const s = S[k];
      for (const pol of h.polities) {
        const id = pol.id;
        if ((s.capital[id] ?? -1) < 0) continue;
        const t = crystalTiming(h, id, s.year);
        const where = `${seed} ${s.year} ${pol.name}`;
        // 形の外: 採掘しているか、ターンの初めに鉱床があるのに掘っていない（この関数の形ではない）
        if (!t) {
          const existed = k > 0 && (S[k - 1].capital[id] ?? -1) >= 0;
          expect(existed, where).toBe(true);
          continue;
        }
        kinds.set(t.kind, (kinds.get(t.kind) ?? 0) + 1);
        expect(t.issue, where).toBeNull();
        expect(t.confirmed, where).toBe(true);
        if (t.kind === 'reserveOnly') {
          expect(t.text).toBe(crystalReserveOrigin(h, id, s.year)!.text);
          continue;
        }
        if (t.kind === 'foundedThisTurn') {
          expect(pol.founded).toBe(s.year);
          expect(s.crystalUse[id]).toBe(0);
          expect(s.crystalMilUse[id]).toBe(0);
          expect(s.crystalMined[id]).toBe(0);
          expect(t.founding).not.toBeNull();
        }
        if (t.kind === 'acquiredThisTurn') {
          expect(t.depositsStart).toEqual([]);
          expect(t.depositsEnd.length).toBeGreaterThan(0);
          expect(s.crystalMined[id]).toBe(0);
          for (const a of t.acquired) {
            expect(a.event, `${where} #${a.p}`).not.toBe(-1);
            expect(S[k - 1].owner[a.p]).not.toBe(id);
          }
        }
        if ((t.kind === 'foundedThisTurn' || t.kind === 'acquiredThisTurn') && t.depositsEnd.length) {
          if (k + 1 < S.length) {
            expect(t.nextStarted, where).not.toBeNull();
            if (t.nextStarted) expect(S[k + 1].crystalMined[id]).toBeGreaterThan(0);
            else {
              // 次のターンも掘らないのは、鉱床の州の人口 0（採掘能力は人口に比例）か、備蓄が上限（平時の需要の 30 年分）を超えていると記録で確かめられたときだけ。
              // 後の方は次の作業 53 周目から（delta 1640 年 ウタ。人口が減っても残った備蓄が需要の 137 年分）
              expect(S[k + 1].crystalMined[id] ?? 0).toBe(0);
              const people = s.owner.reduce((x, o, i) => x + (o === id ? S[k + 1].population[i] : 0), 0);
              if (t.text.includes('掘らずに鉱床へ残す')) expect(S[k + 1].crystalReserve[id], where).toBeGreaterThan(30 * 1.5 * 3.5e-12 * people);
              else for (const i of t.depositsEnd) expect(s.population[i] + S[k + 1].population[i]).toBe(0);
              expect(t.text).not.toContain('区別していない');
            }
          } else {
            expect(t.nextStarted).toBeNull();
            expect(t.text).toContain('確かめられない');
            expect(t.text).not.toContain('採掘が始まり');
          }
        }
        if (t.kind === 'lostDeposits' || t.kind === 'neverHad') {
          expect(t.depositsEnd).toEqual([]);
          expect(s.crystalUse[id]).toBe(0);
          expect(s.crystalMilUse[id]).toBe(0);
          expect(k > 0 ? S[k - 1].crystalReserve[id] ?? 0 : 0).toBe(0);
          if (t.kind === 'neverHad') for (let j = 0; j <= k; j++) if (S[j].year >= pol.founded) for (let i = 0; i < S[j].owner.length; i++) if (S[j].owner[i] === id) expect(isDep(h, i)).toBe(false);
        }
        // 住む人のいない国（次の作業 53 周目。delta 2450 年 ウデバイ）: 需要が 0 なので、備蓄が残っていても配分は 0
        if (t.kind === 'noDemand') {
          expect([s.crystalUse[id], s.crystalMilUse[id], s.owner.reduce((x, o, i) => x + (o === id ? s.population[i] : 0), 0)], where).toEqual([0, 0, 0]);
          expect(S[k - 1].crystalReserve[id], where).toBeGreaterThan(0);
        }
        // 富の説明: 魔導適性のある国・魔導国・鉱床のある成立／取得のターンには文が出る
        const w = explainWealth(h, id, s.year)!;
        const lag = t.depositsEnd.length > 0 && (t.kind === 'foundedThisTurn' || t.kind === 'acquiredThisTurn');
        if (w.aptitude >= 0.02 || pol.kind === 'arcane' || lag) expect(w.chain.some((c) => c.includes(t.text)), where).toBe(true);
      }
    }
  });

  it('形はどれも 1 件以上ある（6 シードの全ターン）', () => {
    for (const k of ['foundedThisTurn', 'acquiredThisTurn', 'lostDeposits', 'reserveOnly', 'neverHad']) expect(kinds.get(k) ?? 0, k).toBeGreaterThan(0);
  });

  it('実形: alpha 2000 年ギムダ（戦争で鉱床を得たターン。2010 年に採掘開始、それでも配分は需要の 5% 未満）', () => {
    const h = fixed('alpha');
    const id = idAt(h, 'ギムダ', 2000);
    const t = crystalTiming(h, id, 2000)!;
    expect(t.kind).toBe('acquiredThisTurn');
    expect(t.confirmed).toBe(true);
    expect(t.depositsEnd).toEqual([449, 583]);
    expect(t.acquired.map((a) => h.events[a.event].title)).toEqual(['ギムダ・ムギク戦争（流域の統一）', 'ギムダ・ムギク戦争（流域の統一）']);
    expect(t.nextStarted).toBe(true);
    expect(t.next!.year).toBe(2010);
    expect(t.next!.use).toBeGreaterThan(0);
    expect(t.next!.use).toBeLessThan(0.05); // 掘り始めても鉱床 2 州では需要の 5% に届かない（1 ターンの遅れだけでは C03 の形は消えない）
    expect(t.text).toContain('次のターンから採掘の対象になる');
    const tr = nationTraits(h, id, 2000)!;
    expect(tr.industry.category).toBe('magi');
    expect(tr.story.join(' ')).toContain(CRYSTAL_TIMING_LABEL.acquiredThisTurn);
    expect(tr.story.join(' ')).toContain(t.text);
  });

  it('実形: charlie 2000 年スレイヴィク（成立のターン。2010 年に採掘開始）・3000 年ドヘド（成立のターン。次のターンの記録なし）', () => {
    const h = fixed('charlie');
    const a = idAt(h, 'スレイヴィク', 2000);
    const ta = crystalTiming(h, a, 2000)!;
    expect(ta.kind).toBe('foundedThisTurn');
    expect(ta.founding!.title).toBe('スレイヴィクがスルムアから独立');
    expect(ta.depositsEnd.length).toBe(4);
    expect(ta.nextStarted).toBe(true);
    expect(ta.next!.use).toBeGreaterThan(0.05);
    const na = nationTraits(h, a, 2000)!;
    expect(na.magic.chain.join(' ')).toContain(CRYSTAL_TIMING_LABEL.foundedThisTurn);
    expect(na.magic.chain.join(' ')).not.toContain('区別していない');

    const d = idAt(h, 'ドヘド', 3000);
    const td = crystalTiming(h, d, 3000)!;
    expect(td.kind).toBe('foundedThisTurn');
    expect(td.next).toBeNull();
    expect(td.nextStarted).toBeNull();
    expect(td.text).toContain('掘り始めたことは記録で確かめられない');
    expect(nationTraits(h, d, 3000)!.story.join(' ')).toContain(td.text);
  });

  it('実形: isekai 2000 年ウン（1500 年に鉱床をすべて失い備蓄も空）・1670 年マライン（州の人口 0 で次のターンも掘れない）', () => {
    const h = fixed('isekai');
    const u = idAt(h, 'ウン', 2000);
    const tu = crystalTiming(h, u, 2000)!;
    expect(tu.kind).toBe('lostDeposits');
    expect(tu.lost!.year).toBe(1500);
    expect(tu.lost!.lastAllocYear).toBe(1500);
    expect(tu.lost!.events).toEqual(['ウンの内戦（ウドゥナードゥの分立）']);
    expect(h.snapshots.find((s) => s.year === 1500)!.crystalReserve[u]).toBe(0);
    // 1420 年の成立のターンにも 1 ターンの遅れがある（成立時の鉱床 3 州、1430 年に採掘開始）
    const t0 = crystalTiming(h, u, 1420)!;
    expect(t0.kind).toBe('foundedThisTurn');
    expect(t0.depositsEnd.length).toBe(3);
    expect(t0.nextStarted).toBe(true);
    const nu = nationTraits(h, u, 2000)!;
    expect(nu.magic.chain.join(' ')).toContain(CRYSTAL_TIMING_LABEL.lostDeposits);

    const m = idAt(h, 'マライン', 1670);
    const tm = crystalTiming(h, m, 1670)!;
    expect(tm.kind).toBe('acquiredThisTurn');
    expect(tm.nextStarted).toBe(false);
    expect(tm.text).toContain('人口は 1670 年・1680 年の記録とも 0');
  });

  it('実形: alpha 1000 年クァンミョングナラ（成立以来、鉱床も奪った備蓄もない）', () => {
    const h = fixed('alpha');
    const id = idAt(h, 'クァンミョングナラ', 1000);
    const t = crystalTiming(h, id, 1000)!;
    expect(t.kind).toBe('neverHad');
    expect(t.text).toContain('成立（630 年）から 1000 年まで');
    expect(nationTraits(h, id, 1000)!.magic.chain.join(' ')).toContain(CRYSTAL_TIMING_LABEL.neverHad);
  });

  it('24 周目の備蓄だけの形（isekai 2000 年エイソルケ）は reserveOnly で、文は crystalReserveOrigin のまま', () => {
    const h = fixed('isekai');
    const id = idAt(h, 'エイソルケ', 2000);
    const t = crystalTiming(h, id, 2000)!;
    expect(t.kind).toBe('reserveOnly');
    expect(t.reserve!.kind).toBe('ownMining');
    expect(t.text).toBe(crystalReserveOrigin(h, id, 2000)!.text);
  });

  it('古い写し（expansions がない）では、無主の州の取り込みで得た鉱床の形は確かめられない扱いになり、出来事で得た形は変わらない', () => {
    const h = hist('isekai');
    const old = { ...h, expansions: undefined } as History;
    let viaExp = 0, viaEvent = 0;
    for (const s of h.snapshots) for (const pol of h.polities) {
      if ((s.capital[pol.id] ?? -1) < 0) continue;
      const t = crystalTiming(h, pol.id, s.year);
      if (!t || t.kind !== 'acquiredThisTurn') continue;
      const o = crystalTiming(old, pol.id, s.year)!;
      if (t.acquired.some((a) => a.event === -2)) {
        viaExp++;
        expect(o.confirmed).toBe(false);
        expect(o.issue).toContain('expansions');
      } else {
        viaEvent++;
        expect(o.confirmed).toBe(true);
        expect(o.text).toBe(t.text);
      }
    }
    expect(viaExp).toBeGreaterThan(0);
    expect(viaEvent).toBeGreaterThan(0);
  });
});
