// 次の作業 24 周目（docs/fix-report.md 次の作業 24 周目）: 監査 C19（鉱床も採掘もないのに魔石の充足率 > 5%）の原因確定と対処。
//  1. 版 30・乱数版 4 のまま（奪った備蓄の量 HistEvent.capturedReserve は記録だけで、判定・乱数に使わない）
//  2. 監査と同じ 6 シードの全ターンで、C19 の形（ターンの終わりの鉱床 0・採掘 0・産業の充足率 > 5%）の配分の出どころを
//     記録から確かめられる（ターンの初めの備蓄 ≤ 成立からの採掘 + 奪った備蓄、採掘のないターンに備蓄が増えない）
//  3. 奪った備蓄の記録の和 = 魔石の収支の奪取の累計（crystalLedger.captured）。滅亡・講和の後の併合の出来事には必ず記録がある
//  4. 実形の固定: isekai 2000 年エイソルケ（自国の採掘で貯めた備蓄。1990 年の内戦で鉱床をすべて失った）、
//     alpha 710 年マペ・charlie 510 年エイティルランド（採掘なし。前のターンに滅ぼした国の備蓄）
//  5. 記録のない写し（capturedReserve を落とした出来事）では奪取の形は照合できない扱いになり、採掘だけの形は変わらない
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, simulateHistory, type History } from '../history';
import { crystalReserveOrigin } from '../crystalOrigin';
import { explainWealth } from '../wealth';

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
const idOf = (h: History, name: string) => h.polities.find((p) => p.name === name)!.id;

/** C19 の形（全ターン） */
function c19Shapes(h: History) {
  const P = h.map.provinces;
  const out: { year: number; id: number }[] = [];
  for (let k = 1; k < h.snapshots.length; k++) {
    const s = h.snapshots[k];
    for (const pol of h.polities) {
      const id = pol.id;
      if (s.capital[id] < 0 || !(s.crystalUse[id] > 0.05) || (s.crystalMined[id] ?? 0) !== 0) continue;
      let dep = 0;
      for (let i = 0; i < P.length; i++) if (s.owner[i] === id && P[i].resources.includes('manaCrystal')) dep++;
      if (dep === 0) out.push({ year: s.year, id });
    }
  }
  return out;
}

describe('次の作業 24 周目: C19 の魔石の配分の出どころ', () => {
  it('版 30・乱数版 4 のまま', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(30); // 次の作業 49 周目で 31（nextP49.test.ts で確かめる）
    expect(HISTORY_RNG_VERSION).toBe(4);
  });

  // シードごとに分ける（6 シードの歴史を 1 件で作ると、ほかの試験と並べたときに 300 秒の上限を超えた）
  let shapes = 0;
  const kinds = new Set<string>();
  it.each(SEEDS)('%s の全ターンで、C19 の形の出どころを記録から確かめられ、奪った備蓄の記録は収支と合う', (seed) => {
    const h = hist(seed);
    for (const { year, id } of c19Shapes(h)) {
      shapes++;
      const og = crystalReserveOrigin(h, id, year)!;
      kinds.add(og.kind);
      expect(og.issue, `${seed} ${year} ${h.polities[id].name}`).toBeNull();
      expect(og.confirmed).toBe(true);
      // 次の作業 49 周目: 初めの備蓄が 0 で配分があるのは、そのターンに買った国だけ
      if (og.kind === 'imported') expect([og.reserveBefore, og.importedNow > 0]).toEqual([0, true]);
      else expect(og.reserveBefore).toBeGreaterThan(0);
      expect(og.reserveEnd).toBeLessThanOrEqual((og.reserveBefore + og.capturedNow) * (1 + 1e-4));
      expect(explainWealth(h, id, year)!.chain.some((c) => c.includes(og.text))).toBe(true);
    }
    const how = ['fall', 'peaceAnnex', 'submit'], capEv = h.events.filter((e) => e.outcome && how.includes(e.outcome.how));
    expect(capEv.every((e) => typeof e.capturedReserve === 'number' && e.capturedReserve >= 0)).toBe(true);
    const sum = capEv.reduce((a, e) => a + e.capturedReserve!, 0);
    const led = h.snapshots.at(-1)!.crystalLedger.captured;
    expect(Math.abs(sum - led)).toBeLessThanOrEqual(1e-6 * Math.abs(led) + 1e-15);
    // 戦争の出来事には記録しない（移るのは滅亡・講和の後の併合と、次の作業 49 周目からは服属）
    expect(h.events.filter((e) => e.capturedReserve !== undefined).every((e) => how.includes(e.outcome!.how))).toBe(true);
  });

  it('6 シードで採掘と奪取の両方の形がある（24 周目の測定: 71 件 = 採掘 69・奪取 2。件数は固定しない。49 周目から輸入の形も。版 31 の 6 シードでは奪取の形が出ないので、奪取は版 30 と同じ歴史で確かめる）', () => {
    expect(shapes).toBeGreaterThan(0);
    expect(kinds.has('ownMining')).toBe(true);
    expect(kinds.has('imported')).toBe(true);
    const old = fixed('alpha');
    expect(c19Shapes(old).some(({ year, id }) => crystalReserveOrigin(old, id, year)!.kind === 'captured')).toBe(true);
  });

  it('実形: isekai 2000 年エイソルケは、自国の採掘で貯めた備蓄を、1990 年の内戦で鉱床を失った後に使い切る', () => {
    const h = fixed('isekai');
    const id = idOf(h, 'エイソルケ');
    const og = crystalReserveOrigin(h, id, 2000)!;
    expect(og.kind).toBe('ownMining');
    expect(og.confirmed).toBe(true);
    expect(og.deposits).toBe(0);
    expect(og.minedNow).toBe(0);
    expect(og.reserveBefore).toBeGreaterThan(1e-6);
    expect(og.reserveEnd).toBe(0);
    expect(og.mined.lastYear).toBe(1990);
    expect(og.mined.total).toBeGreaterThanOrEqual(og.reserveBefore);
    expect(og.captures).toEqual([]);
    expect(og.lost?.year).toBe(1990);
    expect(og.lost?.events).toContain('エイソルケの内戦（グソルンドランドの分立）');
    expect(og.text).toContain('成立（1970 年）からの自国の採掘');
    expect(og.text).toContain('1990 年に鉱床の州をすべて失った');
    const w = explainWealth(h, id, 2000)!;
    expect(w.deposits).toBe(0);
    expect(w.crystalUse).toBeGreaterThan(0.05);
    expect(w.chain.join('\n')).toContain(og.text);
    expect(w.chain.join('\n')).not.toContain('小さな産地');
  });

  it('実形: 採掘のない国が、前のターンに滅ぼした国の備蓄を使う（alpha 710 マペ・charlie 510 エイティルランド）', () => {
    for (const [seed, name, year, capYear] of [['alpha', 'マペ', 710, 700], ['charlie', 'エイティルランド', 510, 500]] as const) {
      const h = fixed(seed);
      const id = idOf(h, name);
      const og = crystalReserveOrigin(h, id, year)!;
      expect(og.kind, `${seed} ${name}`).toBe('captured');
      expect(og.confirmed).toBe(true);
      expect(og.mined.total).toBe(0);
      const cap = og.captures.filter((c) => (c.amount ?? 0) > 0);
      expect(cap.map((c) => c.year)).toContain(capYear);
      expect(cap.reduce((a, c) => a + c.amount!, 0)).toBeGreaterThanOrEqual(og.reserveBefore * (1 - 1e-4));
      expect(og.text).toContain(`${capYear} 年に`);
      expect(og.text).toContain('を滅ぼして奪った備蓄');
    }
  });

  it('記録のない写し: 奪った量を落とすと奪取の形は照合できない扱い、採掘だけの形は変わらない。備蓄を書き換えると照合に落ちる', () => {
    const strip = (h: History): History => ({ ...h, events: h.events.map((e) => { const { capturedReserve: _drop, ...rest } = e; return rest; }) });
    const a = strip(fixed('alpha'));
    const og = crystalReserveOrigin(a, idOf(a, 'マペ'), 710)!;
    expect(og.confirmed).toBe(false);
    expect(og.issue).toContain('記録にない');
    expect(og.text).toContain('確かめられない');
    expect(() => explainWealth(a, idOf(a, 'マペ'), 710)).not.toThrow();
    const i = strip(fixed('isekai'));
    expect(crystalReserveOrigin(i, idOf(i, 'エイソルケ'), 2000)!.confirmed).toBe(true);
    // 前のターンの終わりの備蓄を入りより大きく書き換えた写しは照合に落ちる
    const h = fixed('isekai');
    const id = idOf(h, 'エイソルケ');
    const k = h.snapshots.findIndex((s) => s.year === 1990);
    const bad = h.snapshots[k].crystalReserve.slice();
    bad[id] = 1;
    const t: History = { ...h, snapshots: h.snapshots.map((s, j) => (j === k ? { ...s, crystalReserve: bad } : s)) };
    const ot = crystalReserveOrigin(t, id, 2000)!;
    expect(ot.confirmed).toBe(false);
    expect(ot.issue).toContain('超える');
  });
});
