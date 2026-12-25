// 第 3 ラウンドの残り: §2 魔石鉱床の絶対量化 / §3 政体の閾値と力学係数 / §5 特色の説明文 / §6 空白地帯の内訳 / §7 主要国と小国
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { ARCANE_MARGIN, ARCANE_DEMON_MIN, HISTORY_YEARS, KIND_EFFECT, MARCH_MARGIN, STATE_POP, simulateHistory, snapshotAt } from '../history';
import { CRYSTAL_DEPOSIT_REF, DEPOSIT_THRESHOLD } from '../resources';
import { smoothstep, getGrid } from '../sphere';
import { nationTraits } from '../nationTraits';
import { blankCounts, blankStatus, majorCount, MINOR_PROVINCES, polityTiers } from '../mapStatus';
import { politiesAt } from '../history';
import { buildPointContext } from '../../ai/context';

const SEED = 'isekai';
const w0 = generateWorld({ seed: SEED, manaOutput: 0, terrainVersion: 3 });
const w1 = generateWorld({ seed: SEED, manaOutput: 1, terrainVersion: 3 });
const w4 = generateWorld({ seed: SEED, manaOutput: 4, terrainVersion: 3 });
const h1 = simulateHistory(w1);
const h4 = simulateHistory(w4);
const deposits = (w: typeof w1) => w.resources.manaCrystal.reduce((n, v) => n + (v >= DEPOSIT_THRESHOLD ? 1 : 0), 0);

describe('§2 魔石鉱床は結晶化量の絶対量で決まる', () => {
  it('豊度 = smoothstep(0, 基準 × 1.5, 結晶化量)。世界ごとの順位で正規化しない', () => {
    for (const w of [w1, w4]) {
      for (let i = 0; i < w.mana.crystal.length; i++) {
        const want = w.elevation[i] >= 0 ? smoothstep(0, CRYSTAL_DEPOSIT_REF * 1.5, w.mana.crystal[i]) : 0;
        expect(w.resources.manaCrystal[i]).toBeCloseTo(want, 5);
      }
    }
  });

  it('噴出量を増やすと鉱床が増え、0 なら鉱床はない', () => {
    expect(deposits(w0)).toBe(0);
    expect(deposits(w4)).toBeGreaterThan(deposits(w1) * 1.3);
    const prov = (h: typeof h1) => h.map.provinces.filter((p) => p.resources.includes('manaCrystal')).length;
    expect(prov(h4)).toBeGreaterThan(prov(h1));
  });
});

describe('§3 政体の閾値（マナの水準に合わせる）と力学係数', () => {
  const capW = (h: typeof h1, k: 'martial' | 'arcane') => {
    const P = h.map.provinces;
    const c = P.reduce((s, p) => s + Math.max(0, p.capacity), 0);
    return P.reduce((s, p) => s + Math.max(0, p.capacity) * p[k], 0) / c;
  };

  it('辺境伯領・魔導国の判定の閾値は、世界の定住地の平均 + 余裕。採用された政体は閾値を満たす', () => {
    for (const h of [h1, h4]) {
      const mBase = capW(h, 'martial');
      const aBase = capW(h, 'arcane');
      for (const p of h.polities.filter((x) => x.kindCandidates.length > 0)) {
        const chosen = p.kindCandidates.find((c) => c.chosen)!;
        if (chosen.kind === 'march') {
          const fm = chosen.facts.find((x) => x.label === '尚武')!;
          const ff = chosen.facts.find((x) => x.label === '要害')!;
          const fn = chosen.facts.find((x) => x.label.startsWith('遊牧の州と'))!;
          expect(fm.test).toContain(`> ${MARCH_MARGIN.martial} + 世界の定住地の平均 ${mBase.toFixed(2)}`);
          // 魔物の脅威（尚武・要害）か、遊牧民との境
          expect(fm.met || ff.met || fn.met).toBe(true);
          if (fm.met) expect(fm.value).toBeGreaterThan(MARCH_MARGIN.martial + mBase - 1e-6);
        }
        if (chosen.kind === 'arcane' && chosen.label === '魔術（魔導国）') {
          // 優先度 1c: 人の魔導国（魔導適性 + 魔石の産地）か、魔族の魔導国（魔族の魔法）のどちらか
          const b = chosen.basis ?? [];
          expect(b.includes('arcane') || b.includes('demonMagic')).toBe(true);
          if (b.includes('arcane')) {
            const f = chosen.facts.find((x) => x.label.startsWith('魔導適性'))!;
            expect(f.value).toBeGreaterThan(ARCANE_MARGIN + aBase - 1e-6);
            expect(chosen.facts.find((x) => x.label.startsWith('州か隣の州に掘れる魔石の鉱床'))!.value).toBe(1);
          }
          if (b.includes('demonMagic')) expect(chosen.facts.find((x) => x.label.startsWith('住民 1 人あたりの魔族の魔法'))!.value).toBeGreaterThanOrEqual(ARCANE_DEMON_MIN);
        }
      }
    }
  });

  it('マナが多い世界でも、辺境伯領と魔導国は領土の 4 割を超えない（以前は辺境伯領だけで 4〜5 割）', () => {
    const s = snapshotAt(h4, HISTORY_YEARS);
    let owned = 0, march = 0, arcane = 0;
    for (let i = 0; i < s.owner.length; i++) {
      if (s.owner[i] < 0) continue;
      owned++;
      const k = h4.polities[s.owner[i]].kind;
      if (k === 'march') march++;
      if (k === 'arcane') arcane++;
    }
    expect(march / owned).toBeLessThan(0.4);
    expect(arcane / owned).toBeLessThan(0.4);
    expect(march + arcane).toBeGreaterThan(0);
  });

  it('戦争の記録に政体の係数（徴兵・防衛）が残り、係数表どおり', () => {
    const wars = h4.events.filter((e) => e.kind === 'war');
    expect(wars.length).toBeGreaterThan(0);
    for (const e of wars) {
      const [a, b] = e.polities;
      // ループ 3: 攻撃側・防衛側の徴兵の係数は別の計算値（以前は防衛側の値を比較の条件 test に入れていた）
      const levy = e.facts!.find((f) => f.label === '政体による徴兵の係数（攻撃側）')!;
      expect(levy.value).toBe(KIND_EFFECT[h4.polities[a].kind].levy);
      const levyB = e.facts!.find((f) => f.label === '政体による徴兵の係数（防衛側）')!;
      expect(levyB.value).toBe(KIND_EFFECT[h4.polities[b].kind].levy);
      const def = e.facts!.find((f) => f.label.startsWith('政体による防衛の係数'))!;
      if (h4.polities[b].kind !== 'march') expect(def.value).toBe(1);
      else expect(def.value).toBeGreaterThanOrEqual(1);
    }
  });

  it('係数はすべての政体に定義され、王国は 1（基準）', () => {
    expect(KIND_EFFECT.kingdom).toEqual({ levy: 1, defense: 0, trade: 1, portTrade: 1, magi: 1 });
    expect(KIND_EFFECT.march.defense).toBeGreaterThan(0);
    expect(KIND_EFFECT.march.trade).toBeLessThan(1);
    expect(KIND_EFFECT.merchant.portTrade).toBeGreaterThan(1);
    expect(KIND_EFFECT.merchant.levy).toBeLessThan(1);
    expect(KIND_EFFECT.arcane.magi).toBeGreaterThan(1);
    expect(KIND_EFFECT.arcane.levy).toBeLessThan(1);
  });
});

describe('§5 国家の特色の説明文（地理まで遡る）', () => {
  const s = snapshotAt(h1, HISTORY_YEARS);
  const alive = [...s.capital.keys()].filter((i) => s.capital[i] >= 0);

  it('全国家で説明文と地理の根拠がそろい、各材料の chain は地理の値から始まる', () => {
    for (const id of alive) {
      const t = nationTraits(h1, id, HISTORY_YEARS)!;
      expect(t.story.length).toBe(5);
      expect(t.story.join('')).toContain(t.geography.climate);
      expect(t.geography.facts.length).toBeGreaterThanOrEqual(8);
      expect(t.food.chain[0]).toContain('気候は主に');
      expect(t.monsters.chain[0]).toMatch(/^マナ指数 .*一次生産/);
      expect(t.magic.chain[0]).toMatch(/^マナ指数/);
      expect(t.outlook.chain[0]).toContain('沿岸に人口の');
      // 地理の値は領内の集計と一致する
      const fMana = t.geography.facts.find((f) => f.label.startsWith('マナ指数'))!;
      expect(fMana.value).toBeCloseTo(t.geography.manaIndex, 6);
    }
  });

  it('説明文の「〜と考えられる」は解釈で、分類の値は facts と一致する（魔物の脅威）', () => {
    for (const id of alive) {
      const t = nationTraits(h1, id, HISTORY_YEARS)!;
      const T = t.monsters.facts.find((f) => f.label.startsWith('魔物の脅威'))!.value;
      expect(t.story[2]).toContain(`${Math.round(T * 100)}%`);
    }
  });

  it('AI の環境データに説明文（解釈）と地理の計算値が入る', () => {
    const g = getGrid();
    const id = alive[0];
    const cell = h1.map.provinces[s.capital[id]].center;
    const ctx = buildPointContext(h1.world, h1, cell % g.W, Math.floor(cell / g.W), HISTORY_YEARS);
    const e = ctx.evidence.find((x) => x.label === '国の特色の説明（解釈）');
    expect(e?.group).toBe('国の特色');
    // 解釈と計算値は別の根拠（解釈が計算値の根拠として通らないように）
    expect(e?.nature).toBe('inference');
    const g2 = ctx.evidence.find((x) => x.label === '国の地理の計算値');
    expect(g2?.nature).toBe('computed');
    expect(g2?.value ?? '').toContain('人口');
  });
});

describe('§6 空白地帯の内訳', () => {
  it('国に属さない陸の州はすべて 4 分類のどれかで、条件は歴史の計算と同じ', () => {
    for (const year of [500, 1500, HISTORY_YEARS]) {
      const s = snapshotAt(h1, year);
      const st = blankStatus(h1, year);
      const P = h1.map.provinces;
      for (let i = 0; i < P.length; i++) {
        if (s.owner[i] >= 0) { expect(st[i]).toBeNull(); continue; }
        const k = st[i]!;
        const a = h1.agricultureYear[i];
        const farming = !Number.isNaN(a) && a <= year;
        if (k === 'empty') expect(P[i].capacity).toBeLessThanOrEqual(0);
        if (k === 'forager') expect(farming || P[i].nomadic).toBe(false);
        if (k === 'pending') expect(P[i].links.some((l) => s.owner[l.to] >= 0 && l.barrier < 0.6)).toBe(true);
        if (k === 'stateless') {
          expect(P[i].links.some((l) => s.owner[l.to] >= 0 && l.barrier < 0.6)).toBe(false);
          expect(s.population[i]).toBeLessThan(STATE_POP * 1.5);
        }
      }
      const c = blankCounts(h1, year);
      const unowned = [...s.owner].filter((o) => o < 0).length;
      expect(c.empty.provinces + c.forager.provinces + c.pending.provinces + c.stateless.provinces).toBe(unowned);
    }
  });

  it('時代が進むと農耕未到達の土地は減る', () => {
    expect(blankCounts(h1, HISTORY_YEARS).forager.provinces).toBeLessThan(blankCounts(h1, 500).forager.provinces);
  });
});

describe('§7 主要国と小国', () => {
  it('主要国 = 人口か州の数の上位（国の数の 1 割、5〜12）、小国 = それ以外で州 3 以下', () => {
    for (const year of [1000, 2000, HISTORY_YEARS]) {
      const list = politiesAt(h1, year);
      const tiers = polityTiers(h1, year);
      const k = majorCount(list.length);
      expect(tiers.size).toBe(list.length);
      for (const x of list.slice(0, k)) expect(tiers.get(x.id)).toBe('major');
      const majors = [...tiers.values()].filter((t) => t === 'major').length;
      expect(majors).toBeLessThanOrEqual(2 * k);
      for (const x of list) {
        if (tiers.get(x.id) === 'minor') expect(x.provinces).toBeLessThanOrEqual(MINOR_PROVINCES);
        if (tiers.get(x.id) === 'middle') expect(x.provinces).toBeGreaterThan(MINOR_PROVINCES);
      }
    }
  });
});
