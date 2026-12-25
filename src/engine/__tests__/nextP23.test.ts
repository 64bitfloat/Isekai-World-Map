// 次の作業 23 周目（docs/fix-report.md 次の作業 23 周目）: 監査 C58・C63 の原因究明と修正。
//  1. 版 30・乱数版 4: 国教化・首都の改宗の出来事が比べる「前のターンの首都と国の宗教」をターンの終わりで控える形にした
//     （宗教の段より後に首都が動いた次のターンに出来事が出なかった穴。C63 の echo 2240 年 州138 = 前ターンの中央崩壊）
//  2. 監査と同じ 6 シードで C63（adopt の記録 ↔ 国教化の出来事）・C58（国教の影響の記録の宗教 = 書き換えの時点の首都の宗教）が 0。
//     出来事が出ない adopt は、成立のターンと、同じターンの先の書き換えで変わった首都をターンの初めの宗教に戻した形（restore）だけ
//  3. 実形の固定: restore 3 件（bravo 1210 州140・bravo 2070 州131・charlie 1380 州58）の文、bravo 2070 の国教の影響 州131→193 の文、
//     echo 2240 州138 の国教化の出来事
//  4. 出来事の網羅: 前のターンとこの年の記録で首都が同じ国の首都の宗教が変わったら、国教化か首都の改宗の出来事が必ずある（逆も）
//  5. 移動なし（migration: false）の歴史でも同じ規則が成り立つ（移動は既存の穴を踏んだだけで、記録を壊していない）
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_STEP, simulateHistory, snapshotAt, type History } from '../history';
import { faithBeforeRecord, faithClaimOf, faithSameTurn } from '../originClaims';
import { auditOriginClaim } from '../claimAudit';

const histories = new Map<string, History>();
const hist = (seed: string, migration = true) => {
  const key = `${seed}:${migration}`;
  if (!histories.has(key)) histories.set(key, simulateHistory(generateWorld({ seed, terrainVersion: 3 }), migration ? {} : { migration: false }));
  return histories.get(key)!;
};
/** 実例を固定した試験の歴史: 次の作業 49 周目より前の魔石の計算（crystalV30。版 30 と同じ歴史になる。版 31 では歴史が変わり、同じ年・州の例がない） */
const fixed = (seed: string) => { const key = `${seed}:v30`; if (!histories.has(key)) histories.set(key, simulateHistory(generateWorld({ seed, terrainVersion: 3 }), { crystalV30: true })); return histories.get(key)!; };
const SEEDS = ['isekai', 'alpha', 'bravo', 'charlie', 'delta', 'echo'];
const recIndex = (h: History, year: number, province: number, kind: string) =>
  h.faithOrigins!.findIndex((r) => r.year === year && r.province === province && r.kind === kind);

/** C63 の adopt の条件（23 周目の形）: 国教化の出来事と一致、または成立のターン・restore */
function adoptProblems(h: History) {
  const recs = h.faithOrigins!;
  const out: string[] = [];
  recs.forEach((r, k) => {
    if (r.kind !== 'adopt') return;
    const ev = h.events.some((e) => e.year === r.year && e.kind === 'convert' && e.about?.variant === 'stateFaith' && e.province === r.province && e.about.religion === r.religion && e.polities[0] === r.polity);
    const prev = r.year - HISTORY_STEP >= h.snapshots[0].year ? snapshotAt(h, r.year - HISTORY_STEP) : null;
    const restore = faithSameTurn(recs, k).restoredFrom !== undefined && prev !== null && prev.capital[r.polity!] === r.province;
    const firstTurn = h.polities[r.polity!].founded === r.year;
    if (!(ev || firstTurn || restore)) out.push(`${r.year} 州${r.province} 国${r.polity}`);
    if (ev && restore) out.push(`${r.year} 州${r.province} restore なのに出来事がある`);
  });
  return out;
}
/** C58 相当（記録の側）: 国教の影響の記録の宗教 = 書き換えの時点の首都の宗教、起点 = 前のターンかこの年の記録の首都 */
function stateProblems(h: History) {
  const out: string[] = [];
  h.faithOrigins!.forEach((r, k) => {
    if (r.kind !== 'state') return;
    const prev = snapshotAt(h, r.year - HISTORY_STEP), cur = snapshotAt(h, r.year);
    const o = r.polity!;
    if (r.from !== prev.capital[o] && r.from !== cur.capital[o]) out.push(`${r.year} 州${r.from}→${r.province} 起点が首都でない`);
    if (faithBeforeRecord(h, k, r.from) !== r.religion) out.push(`${r.year} 州${r.from}→${r.province} 宗教${r.religion} 時点の首都の宗教${faithBeforeRecord(h, k, r.from)}`);
  });
  return out;
}
/** 出来事の網羅: 首都が前のターンと同じ国の首都の宗教の変化 ↔ 国教化・首都の改宗の出来事 */
function convertCoverage(h: History) {
  const out: string[] = [];
  for (let s = 1; s < h.snapshots.length; s++) {
    const prev = h.snapshots[s - 1], cur = h.snapshots[s];
    const evs = new Map<number, number>();
    for (const e of h.events) if (e.year === cur.year && e.kind === 'convert') evs.set(e.polities[0], e.about!.religion!);
    for (let o = 0; o < cur.capital.length; o++) {
      const c = cur.capital[o];
      const changed = c >= 0 && o < prev.capital.length && prev.capital[o] === c && cur.year > h.polities[o].founded && prev.religion[c] !== cur.religion[c];
      if (changed && evs.get(o) !== cur.religion[c]) out.push(`${cur.year} 国${o} 首都${c} 宗教${prev.religion[c]}→${cur.religion[c]} 出来事なし`);
      if (!changed && evs.has(o) && o < prev.capital.length && prev.capital[o] === c) out.push(`${cur.year} 国${o} 変化なしに出来事`);
    }
  }
  return out;
}

describe('1. 版 30・乱数版 4', () => {
  it('歴史エンジン版 30（出来事が比べる前のターンの首都・宗教をターンの終わりで控える）・乱数版 4', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(30); // 次の作業 49 周目で 31（nextP49.test.ts で確かめる）
    expect(HISTORY_RNG_VERSION).toBe(4);
    expect(hist('isekai').engineVersion).toBe(HISTORY_ENGINE_VERSION);
  });
});

describe('2. 監査と同じ 6 シードで C63（adopt）・C58（国教の影響）相当が 0、出来事の網羅', () => {
  for (const seed of SEEDS) {
    it(`${seed}: adopt はすべて国教化の出来事・成立のターン・restore のどれか / 国教の影響は書き換えの時点の首都の宗教 / 首都の宗教の変化に出来事`, () => {
      const h = hist(seed);
      expect(adoptProblems(h)).toEqual([]);
      expect(stateProblems(h)).toEqual([]);
      expect(convertCoverage(h)).toEqual([]);
    }, 300_000);
  }
});

describe('3. 実形の固定（22 周目の監査の例）', () => {
  it('restore 3 件: 出来事はなく、adopt の文は「先の書き換えで変わっていた首都を…戻した」で照合を通る', () => {
    for (const [seed, year, prov, via] of [['bravo', 1210, 140, '交易路の伝播'], ['bravo', 2070, 131, '交易路の伝播'], ['charlie', 1380, 58, '交易路の伝播']] as const) {
      const h = fixed(seed);
      const k = recIndex(h, year, prov, 'adopt');
      expect(k).toBeGreaterThanOrEqual(0);
      const st = faithSameTurn(h.faithOrigins!, k);
      expect(st.restoredFrom).toBeDefined();
      expect(h.faithOrigins![st.restoredFrom!].kind).toBe('trade');
      // ターンの初めとターンの終わりの首都の宗教が同じ（= adopt の宗教）なので出来事は出ない
      expect(snapshotAt(h, year - HISTORY_STEP).religion[prov]).toBe(h.faithOrigins![k].religion);
      expect(snapshotAt(h, year).religion[prov]).toBe(h.faithOrigins![k].religion);
      expect(h.events.some((e) => e.year === year && e.kind === 'convert' && e.province === prov)).toBe(false);
      const c = faithClaimOf(h, k, prov, year, 'state');
      expect(c.text).toContain(`同じターンの先の書き換え（${via}）で`);
      expect(c.text).toContain('戻した');
      expect(c.text).not.toContain('国教を改め');
      expect(auditOriginClaim(h, c).ok).toBe(true);
    }
  }, 300_000);

  it('bravo 2070 国教の影響 州131→193: 広めたのは書き換えの時点の首都の宗教で、その後の国家の選択で首都が戻ったことを文に書く', () => {
    const h = fixed('bravo');
    const k = h.faithOrigins!.findIndex((r) => r.year === 2070 && r.province === 193 && r.kind === 'state' && r.from === 131);
    expect(k).toBeGreaterThanOrEqual(0);
    const r = h.faithOrigins![k];
    expect(faithBeforeRecord(h, k, 131)).toBe(r.religion);
    expect(snapshotAt(h, 2070).religion[131]).not.toBe(r.religion);
    const st = faithSameTurn(h.faithOrigins!, k);
    expect(h.faithOrigins![st.capitalLater!].kind).toBe('adopt');
    const c = faithClaimOf(h, k, 193, 2070, 'state');
    expect(c.text).toContain('同じ 2070 年のターンの国家の選択による国教化で');
    expect(c.text).toContain('は書き換えの時点の首都の宗教');
    expect(auditOriginClaim(h, c).ok).toBe(true);
  }, 300_000);

  it('echo 2240 州138（前ターンの中央崩壊で首都が移った国の国家の選択）に国教化の出来事が出る', () => {
    const h = fixed('echo');
    const k = recIndex(h, 2240, 138, 'adopt');
    expect(k).toBeGreaterThanOrEqual(0);
    const r = h.faithOrigins![k];
    expect(h.events.some((e) => e.year === 2230 && e.kind === 'collapse' && e.split?.from === r.polity)).toBe(true);
    expect(snapshotAt(h, 2220).capital[r.polity!]).not.toBe(138);
    expect(snapshotAt(h, 2230).capital[r.polity!]).toBe(138);
    expect(h.events.filter((e) => e.year === 2240 && e.kind === 'convert' && e.about?.variant === 'stateFaith' && e.province === 138 && e.about.religion === r.religion)).toHaveLength(1);
  }, 300_000);

  it('同じターンの書き換えがない記録の文は 22 周目までと同じ（adopt は「国教を改め」、国教の影響に注記なし）', () => {
    const h = hist('isekai');
    const recs = h.faithOrigins!;
    let adopt = 0, state = 0;
    recs.forEach((r, k) => {
      const st = faithSameTurn(recs, k);
      if (r.kind === 'adopt' && st.restoredFrom === undefined && adopt < 5) { adopt++; expect(faithClaimOf(h, k, r.province, r.year).text).toContain('国家の選択で国教を改め'); }
      if (r.kind === 'state' && st.capitalLater === undefined && state < 50) { state++; expect(faithClaimOf(h, k, r.province, r.year).text).not.toContain('書き換えの時点の首都の宗教'); }
    });
    expect(adopt).toBeGreaterThan(0);
    expect(state).toBeGreaterThan(0);
    expect(faithSameTurn([], 0)).toEqual({});
  }, 300_000);
});

describe('5. 移動なしの歴史でも同じ規則が成り立つ', () => {
  it('bravo・charlie・echo の migration: false でも adopt・国教の影響・出来事の網羅の問題は 0', () => {
    for (const seed of ['bravo', 'charlie', 'echo']) {
      const h = hist(seed, false);
      expect(h.migration).toBeUndefined();
      expect(adoptProblems(h)).toEqual([]);
      expect(stateProblems(h)).toEqual([]);
      expect(convertCoverage(h)).toEqual([]);
    }
  }, 600_000);
});
