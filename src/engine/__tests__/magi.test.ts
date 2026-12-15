// 魔石の産業利用: 魔石の在庫と魔導適性が生産性と交易収入に寄与し、鉱山が枯渇すると衰退する
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_YEARS, MAGI_TRADE, simulateHistory, snapshotAt } from '../history';
import { explainWealth } from '../wealth';
import { buildPointContext } from '../../ai/context';
import { getGrid } from '../sphere';

const base = simulateHistory(generateWorld({ seed: 'isekai' }));
const none = simulateHistory(generateWorld({ seed: 'isekai', manaOutput: 0 }));
const sum = (a: Float32Array) => a.reduce((x, y) => x + y, 0);

describe('魔石の産業利用', () => {
  it('富 = 交易の富 + 魔導産業の富。稼働度 = 魔導適性 × 国の魔石の充足率', () => {
    const P = base.map.provinces;
    for (const s of base.snapshots.filter((x) => x.year % 500 === 0)) {
      for (let id = 0; id < s.wealth.length; id++) {
        expect(s.wealth[id]).toBeCloseTo(s.tradeWealth[id] + s.magiWealth[id], 4);
        expect(s.crystalUse[id]).toBeGreaterThanOrEqual(0);
        expect(s.crystalUse[id]).toBeLessThanOrEqual(1);
      }
      for (let i = 0; i < P.length; i++) {
        const o = s.owner[i];
        expect(s.magi[i]).toBeCloseTo(o >= 0 ? P[i].arcane * s.crystalUse[o] : 0, 5);
      }
    }
  });

  it('マナのある世界では魔導産業が富の一部を占め、マナのない世界では 0 になる', () => {
    const last = snapshotAt(base, HISTORY_YEARS);
    const share = sum(last.magiWealth) / sum(last.wealth);
    expect(share).toBeGreaterThan(0.05);
    for (const s of none.snapshots) {
      expect(sum(s.magiWealth)).toBe(0);
      expect(sum(s.magi)).toBe(0);
    }
  });

  it('魔導産業の富は稼働度と市場への近さ（交易の通行量）に比例する', () => {
    const last = snapshotAt(base, HISTORY_YEARS);
    const tr = base.trade.filter((t) => t.year <= HISTORY_YEARS).at(-1)!;
    const byPolity = new Map<number, number>();
    for (let i = 0; i < last.owner.length; i++) {
      const o = last.owner[i];
      if (o >= 0) byPolity.set(o, (byPolity.get(o) ?? 0) + MAGI_TRADE * last.magi[i] * (0.3 + 0.7 * tr.traffic[i]));
    }
    for (const [o, v] of byPolity) expect(last.magiWealth[o]).toBeCloseTo(v, 4);
  });

  it('鉱山の枯渇で魔導産業が衰退した国は、最盛期より富が半分以下になり、充足率も下がっている', () => {
    const dec = base.events.filter((e) => e.kind === 'decline');
    expect(dec.length).toBeGreaterThan(0);
    for (const e of dec) {
      const id = e.polities[0];
      const before = base.snapshots.filter((s) => s.year < e.year && s.magiWealth.length > id);
      const peak = before.reduce((a, s) => (s.magiWealth[id] > a.magiWealth[id] ? s : a), before[0]);
      const now = base.snapshots.find((s) => s.year === e.year)!;
      expect(now.magiWealth[id]).toBeLessThanOrEqual(peak.magiWealth[id] * 0.5 + 1e-6);
      expect(now.crystalUse[id]).toBeLessThan(peak.crystalUse[id]);
      // 衰退の州（枯渇した鉱床）は、その年にこの国の領内にあり、在庫が 5% 以下
      expect(now.owner[e.province]).toBe(id);
      expect(now.crystalStock[e.province]).toBeLessThanOrEqual(base.snapshots[0].crystalStock[e.province] * 0.05 * 1.01);
      expect(e.chain.join('')).toContain('魔石鉱山が掘り尽くされた');
    }
  });

  it('枯渇の出来事に、その鉱山が国の魔石の需要に占めていた割合が入る', () => {
    const dep = base.events.filter((e) => e.kind === 'deplete' && e.polities.length);
    expect(dep.length).toBeGreaterThan(0);
    for (const e of dep) {
      const f = e.facts!.find((x) => x.label.startsWith('この鉱山が国の魔石の需要に占めていた割合'));
      expect(f).toBeDefined();
      expect(f!.value).toBeGreaterThan(0);
      expect(f!.value).toBeLessThanOrEqual(1);
      expect(e.chain.join('')).toContain('魔導産業');
    }
  });

  it('豊かさの説明にマナ（魔導適性・魔石の充足率・魔導産業の富）が入る', () => {
    const last = snapshotAt(base, HISTORY_YEARS);
    const id = [...last.magiWealth.keys()].filter((i) => last.capital[i] >= 0).sort((a, b) => last.magiWealth[b] - last.magiWealth[a])[0];
    const w = explainWealth(base, id, HISTORY_YEARS)!;
    expect(w.magi).toBeGreaterThan(0);
    expect(w.total).toBeCloseTo(w.trade + w.magi, 4);
    expect(w.magiPopShare).toBeGreaterThan(0);
    const text = w.chain.join('\n');
    expect(text).toContain('魔導適性');
    expect(text).toContain('充足率');
    expect(text).toContain('魔導産業の富');
    // マナのない世界では、富は交易だけと説明する
    const l0 = snapshotAt(none, HISTORY_YEARS);
    const id0 = [...l0.wealth.keys()].find((i) => l0.capital[i] >= 0)!;
    const w0 = explainWealth(none, id0, HISTORY_YEARS)!;
    expect(w0.magi).toBe(0);
    expect(w0.chain.join('')).toContain('富は交易だけ');
  });

  it('AI に渡す環境データに、州の魔導産業と国の豊かさの内訳が入る', () => {
    const last = snapshotAt(base, HISTORY_YEARS);
    const g = getGrid();
    let best = 0;
    for (let i = 0; i < last.magi.length; i++) if (last.magi[i] > last.magi[best]) best = i;
    const cell = base.map.provinces[best].center;
    const ctx = buildPointContext(base.world, base, cell % g.W, Math.floor(cell / g.W), HISTORY_YEARS);
    const m = ctx.evidence.find((e) => e.label === '魔導産業（州）')!;
    expect(m.value).toContain('魔導適性');
    const w = ctx.evidence.find((e) => e.label === '国の豊かさ')!;
    expect(w.value).toContain('魔導産業');
  });
});
