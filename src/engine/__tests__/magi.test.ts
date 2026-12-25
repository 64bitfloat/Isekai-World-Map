// 魔石の産業利用: 魔石の在庫と魔導適性が生産性と交易収入に寄与し、鉱山が枯渇すると衰退する
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { CRYSTAL_DEMAND, HISTORY_YEARS, KIND_EFFECT, MAGI_TRADE, MIL_BONUS, MIL_DEMAND, allocateCrystal, simulateHistory, snapshotAt } from '../history';
import { explainWealth } from '../wealth';
import { nationTraits } from '../nationTraits';
import { buildPointContext } from '../../ai/context';
import { getGrid } from '../sphere';
import { demonMagicWith, demonOrigin } from '../demons';
import { manaSurge } from '../eruption';

// 鉱山の枯渇などの事例を含む大陸図（地形モデル 1）で確かめる
const base = simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 1 }));
const none = simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 1, manaOutput: 0 }));
const sum = (a: Float32Array) => a.reduce((x, y) => x + y, 0);

describe('魔石の産業利用', () => {
  it('富 = 交易の富 + 魔導産業の富。稼働度 = 人の割合 × 魔導適性 × 国の魔石の充足率 + 魔族の魔法（優先度 1b の二系統）', () => {
    const P = base.map.provinces;
    for (const s of base.snapshots.filter((x) => x.year % 500 === 0)) {
      for (let id = 0; id < s.wealth.length; id++) {
        expect(s.wealth[id]).toBeCloseTo(s.tradeWealth[id] + s.magiWealth[id] + s.crystalIncome[id] - s.integrationLoss[id] - s.warSpend[id], 4); // 版 32（50 周目）の 2 項
        expect(s.crystalUse[id]).toBeGreaterThanOrEqual(0);
        expect(s.crystalUse[id]).toBeLessThanOrEqual(1);
      }
      for (let i = 0; i < P.length; i++) {
        const o = s.owner[i];
        const d = demonOrigin(base.world, P, i);
        expect(s.magi[i]).toBeCloseTo(o >= 0 ? (1 - d.share) * P[i].arcane * s.crystalUse[o] + demonMagicWith(d, manaSurge(base.eruptions, P[i].center, s.year)) : 0, 5); // 版 34（52 周目）: 大噴火の後のマナの増し分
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

  it('魔導産業の富は稼働度と市場への近さ（交易の通行量）に比例する（魔導国は政体の係数を掛ける）', () => {
    const last = snapshotAt(base, HISTORY_YEARS);
    const tr = base.trade.filter((t) => t.year <= HISTORY_YEARS).at(-1)!;
    const byPolity = new Map<number, number>();
    for (let i = 0; i < last.owner.length; i++) {
      const o = last.owner[i];
      if (o >= 0) byPolity.set(o, (byPolity.get(o) ?? 0) + MAGI_TRADE * KIND_EFFECT[base.polities[o].kind].magi * last.magi[i] * (0.3 + 0.7 * tr.traffic[i]));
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
      expect(e.chain.join('')).toContain('魔石鉱山が枯渇し');
      // 富の尺度の反実仮想: 枯渇がなかった場合の魔導産業の富との差が、最盛期からの減少の半分以上
      const f = (l: string) => e.facts!.find((x) => x.label.startsWith(l))!.value;
      expect(f('枯渇の直接効果 / 最盛期からの減少')).toBeGreaterThanOrEqual(0.5);
      expect(f('枯渇した鉱山が採掘能力どおりに掘れた場合の魔導産業の富')).toBeGreaterThan(now.magiWealth[id]);
      expect(f('依存度')).toBeGreaterThan(0);
    }
  });

  it('枯渇の出来事に、その鉱山の採掘量が国の需要に占める割合と備蓄が入る', () => {
    const dep = base.events.filter((e) => e.kind === 'deplete' && e.polities.length);
    expect(dep.length).toBeGreaterThan(0);
    for (const e of dep) {
      const f = e.facts!.find((x) => x.label.startsWith('この鉱山の採掘量 / 国の魔石の需要'));
      expect(f).toBeDefined();
      expect(f!.value).toBeGreaterThan(0);
      expect(e.facts!.find((x) => x.label.startsWith('国の備蓄'))).toBeDefined();
      expect(e.chain.join('')).toContain('魔導産業');
    }
  });

  it('豊かさの説明にマナ（魔導適性・魔石の充足率・魔導産業の富）が入る', () => {
    const last = snapshotAt(base, HISTORY_YEARS);
    const id = [...last.magiWealth.keys()].filter((i) => last.capital[i] >= 0).sort((a, b) => last.magiWealth[b] - last.magiWealth[a])[0];
    const w = explainWealth(base, id, HISTORY_YEARS)!;
    expect(w.magi).toBeGreaterThan(0);
    expect(w.total).toBeCloseTo(w.trade + w.magi + w.crystal - w.unreached - w.warSpend, 4); // 版 32（50 周目）: 統合の途中で届かない分と戦費を引く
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

describe('魔石の共通収支（採掘能力・備蓄・産業と軍事への配分）', () => {
  it('配分: 足りれば両方を満たし、足りなければ国の性格の比で分け、片方の余りはもう片方へ回す', () => {
    expect(allocateCrystal(10, 4, 3, 0.5)).toEqual({ ind: 4, mil: 3 });
    const a = allocateCrystal(4, 4, 4, 0.25);
    expect(a.mil).toBeCloseTo(1);
    expect(a.ind).toBeCloseTo(3);
    // 軍事の需要が小さければ、余りは産業へ
    const b = allocateCrystal(4, 10, 1, 0.8);
    expect(b.mil).toBeCloseTo(1);
    expect(b.ind).toBeCloseTo(3);
    for (const [pool, di, dm, sh] of [[0, 1, 1, 0.5], [1.5, 1, 1, 0.9], [3, 2, 5, 0.1]] as const) {
      const r = allocateCrystal(pool, di, dm, sh);
      expect(r.ind + r.mil).toBeLessThanOrEqual(pool + 1e-12);
      expect(r.ind).toBeLessThanOrEqual(di);
      expect(r.mil).toBeLessThanOrEqual(dm);
    }
  });

  it('採掘量は需要と別の採掘能力で決まり、需要を超えて掘った分は備蓄に回る', () => {
    let over = 0, reserved = 0;
    for (const s of base.snapshots) {
      const popOf = new Map<number, number>();
      for (let i = 0; i < s.owner.length; i++) if (s.owner[i] >= 0) popOf.set(s.owner[i], (popOf.get(s.owner[i]) ?? 0) + s.population[i]);
      for (const [o, p] of popOf) {
        expect(s.crystalReserve[o]).toBeGreaterThanOrEqual(0);
        expect(s.crystalMilUse[o]).toBeLessThanOrEqual(1 + 1e-6);
        if (s.crystalMined[o] > 1.2 * (CRYSTAL_DEMAND + MIL_DEMAND) * p) over++;
        if (s.crystalReserve[o] > 0) reserved++;
      }
    }
    expect(over).toBeGreaterThan(0);
    expect(reserved).toBeGreaterThan(0);
  });

  it('軍事に回した魔石が戦力を上げ、戦争の根拠に上乗せの割合が入る（マナのない世界では 0）', () => {
    const wars = base.events.filter((e) => e.kind === 'war');
    // ループ 2 P0-1: 上乗せ率（基礎戦力に対する増加率）と、総戦力に占める魔石分の割合は別の計算値
    const share = (e: (typeof wars)[number]) => e.facts!.find((f) => f.label.startsWith('魔石による戦力の上乗せ率（攻撃側'))!.value;
    for (const e of wars) {
      const u = e.facts!.find((f) => f.label.startsWith('軍事への魔石の配分の充足率'))!.value;
      expect(share(e)).toBeCloseTo(MIL_BONUS * u, 6);
      expect(e.facts!.find((f) => f.label.startsWith('魔石分が総戦力に占める割合（攻撃側'))!.value).toBeCloseTo((MIL_BONUS * u) / (1 + MIL_BONUS * u), 6);
    }
    expect(wars.some((e) => share(e) > 0)).toBe(true);
    for (const e of none.events.filter((x) => x.kind === 'war')) expect(share(e)).toBe(0);
  });

  it('鉱床があっても魔石が足りない国は、魔石を求める動機を持てる', () => {
    const cw = base.events.filter((e) => e.kind === 'war' && (e.evidence ?? []).some((m) => m.kind === 'resource' && m.facts.some((f) => f.label.startsWith('国の魔石の充足率'))));
    expect(cw.length).toBeGreaterThan(0);
    for (const e of cw) {
      const m = e.evidence!.find((x) => x.kind === 'resource' && x.facts.some((f) => f.label.startsWith('国の魔石の充足率')))!;
      expect(m.facts.find((f) => f.label.startsWith('国の魔石の充足率'))!.met).toBe(true);
    }
  });
});

describe('国家の特色の材料（計算値による分類）', () => {
  const last = snapshotAt(base, HISTORY_YEARS);
  const alive = [...last.capital.keys()].filter((i) => last.capital[i] >= 0);
  const traits = alive.map((id) => ({ id, t: nationTraits(base, id, HISTORY_YEARS)! }));

  it('すべての国で 6 つの材料がそろい、分類は根拠の値と閾値どおり', () => {
    expect(traits.length).toBeGreaterThan(5);
    for (const { id, t } of traits) {
      for (const m of [t.industry, t.food, t.monsters, t.magic, t.outlook, t.neighbors]) {
        expect(m.facts.length).toBeGreaterThan(0);
        expect(m.chain.length).toBeGreaterThan(0);
        expect(m.label.length).toBeGreaterThan(0);
      }
      const v = (m: { facts: { label: string; value: number }[] }, l: string) => m.facts.find((f) => f.label.startsWith(l))!.value;
      const T = v(t.monsters, '魔物の脅威');
      // 「対立」になる辺境伯領は魔物の脅威から生まれたものだけ（遊牧民との境の辺境伯領は脅威の値で分ける。c01173c からの規則。
      // 優先度 1 で歴史が変わり、この世界に遊牧民との境だけの辺境伯領が現れた）
      const march = v(t.monsters, '政体が魔物の脅威から生まれた辺境伯領') === 1;
      if (march || T >= 0.3) expect(t.monsters.kind).toBe('conflict');
      else if (T < 0.1) {
        // 次の作業 32 周目: 脅威が低い国は魔族の割合で分ける（以前はすべて無関心で、魔族が多く住む国まで「関わらない」になっていた）
        const share = v(t.monsters, '住民のうち魔族の割合');
        expect(t.monsters.kind).toBe(share >= 0.05 ? 'coexist' : share >= 0.01 ? 'partial' : 'indifferent');
      }
      // 気風は同時代の諸国の上位・下位 25% の値と比べる（閾値は facts の test に書いてある）
      const sc = v(t.outlook, '合計'), hi = v(t.outlook, '同時代の諸国の上位'), lo = v(t.outlook, '同時代の諸国の下位');
      expect(t.outlook.kind).toBe(sc >= hi ? 'innovative' : sc <= lo ? 'conservative' : 'middle');
      const fs = [v(t.food, '人口収容力のうち農耕'), v(t.food, '人口収容力のうち牧畜'), v(t.food, '人口収容力のうち漁労')];
      expect(fs.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
      expect(t.food.kind).toBe(['farming', 'herding', 'fishing'][fs.indexOf(Math.max(...fs))]);
      // 主要産業は特化係数が最大で 1.5 以上の部門。なければ食の基盤
      const lq = t.industry.facts.filter((f) => f.label.startsWith('特化係数'));
      const top = lq.reduce((m, f) => (f.value > m.value ? f : m), lq[0]);
      if (top.value >= 1.5) expect(top.met).toBe(true);
      else expect(t.industry.kind).toBe(t.food.kind);
      expect(t.magic.dependency).toBeCloseTo(last.magiWealth[id] / Math.max(1e-9, last.wealth[id] + last.integrationLoss[id] + last.warSpend[id]), 4); // 版 32: 届かない分と戦費を引く前の富に対する割合
    }
  });

  it('国ごとに違いが出る（産業・魔法・気風のどれかが 2 種類以上）', () => {
    const kinds = (f: (t: (typeof traits)[number]['t']) => string) => new Set(traits.map((x) => f(x.t))).size;
    expect(kinds((t) => t.industry.kind) + kinds((t) => t.magic.kind) + kinds((t) => t.outlook.kind) + kinds((t) => t.monsters.kind)).toBeGreaterThan(5);
  });

  it('マナのない世界では、魔法は「ほとんど使わない」で、魔導産業は主要産業にならない', () => {
    const l0 = snapshotAt(none, HISTORY_YEARS);
    for (const id of [...l0.capital.keys()].filter((i) => l0.capital[i] >= 0)) {
      const t = nationTraits(none, id, HISTORY_YEARS)!;
      expect(t.magic.kind).toBe('little');
      expect(t.industry.kind).not.toBe('magi');
    }
  });

  it('AI に渡す環境データに国の特色の材料が入る', () => {
    const g = getGrid();
    const id = traits[0].id;
    const cell = base.map.provinces[last.capital[id]].center;
    const ctx = buildPointContext(base.world, base, cell % g.W, Math.floor(cell / g.W), HISTORY_YEARS);
    for (const l of ['国の特化部門（世界平均と比べた偏り）', '国の食の基盤', '国と魔物の関係', '国の魔法の使われ方', '国の気風（保守的・革新的）', '近隣との関係']) {
      expect(ctx.evidence.find((e) => e.label === l)?.group, l).toBe('国の特色');
    }
  });
});
