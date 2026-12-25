// 次の作業 1 周目: マナ発生源の見直し（高山項・高山の放出を地殻の活動性で重み付け）＋水中マナ濃度 waterMana と飲用可否＋首都名の拡大時表示
import { describe, expect, it } from 'vitest';
import { BoundaryType, type World } from '../../types/world';
import { generateWorld, recalibrateWorld } from '../world';
import { getGrid } from '../sphere';
import { ConvergentRole } from '../plates';
import { ACTIVITY, DRINKABLE_WATER_MANA_MAX, MANA, isDrinkable, manaEmitRate, manaSourceParts, tectonicActivity } from '../mana';
import { explainCell, explainWater } from '../explain';
import { buildProvinces } from '../provinces';
import { DRINKABLE_NOTE, nationWater, nationWaterText, provinceWater, provinceWaterText, waterKind, type NationWater, type ProvinceWater } from '../water';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION } from '../history';
import { CAPITAL_LABEL_SCALE, capitalLabelShown, placeCapitalLabel, type LabelBox } from '../mapStatus';

const SEEDS = ['isekai', 'alpha', 'nova', 'terra-42'];
const cache = new Map<string, World>();
const world = (s: string) => {
  if (!cache.has(s)) cache.set(s, generateWorld({ seed: s, terrainVersion: 3 }));
  return cache.get(s)!;
};
const g = getGrid();

/** 境界情報だけを持つ作り物の世界（1 セルの境界の種別・距離・役割・収束速度と標高を指定） */
function fakeWorld(o: { type: number; km: number; role?: number; conv?: number; elev: number }): World {
  const N = g.N;
  const nearest = new Int32Array(N).fill(-1);
  const type = new Uint8Array(N).fill(o.type);
  const distanceKm = new Float32Array(N).fill(o.km);
  const role = new Int8Array(N).fill(o.role ?? 0);
  const convergence = new Float32Array(N).fill(o.conv ?? 0);
  const elevation = new Float32Array(N).fill(o.elev);
  return { boundary: { nearest, type, distanceKm, role, convergence }, elevation } as unknown as World;
}

describe('1. 地殻の活動性と高山項', () => {
  it('境界からもホットスポットからも遠い高山は活動性 0 で、高山項も高山の放出の上乗せも 0', () => {
    const w = fakeWorld({ type: BoundaryType.Convergent, role: ConvergentRole.Collision, conv: 0.5, km: ACTIVITY.farKm + 100, elev: 5000 });
    expect(tectonicActivity(w, 0, [])).toBe(0);
    const p = manaSourceParts(w, 0, []);
    expect(p.activity).toBe(0);
    expect(p.mountain).toBe(0);
    expect(manaEmitRate(5000, p.activity, 0)).toBeCloseTo(MANA.emitBase, 9);
  });

  it('活動的: 発散境界の近く・火山弧（上盤側）・収束が続く衝突帯・ホットスポットの近くは活動性 1 前後で、高山項が残る', () => {
    const cases = [
      fakeWorld({ type: BoundaryType.Divergent, km: 50, elev: 5000 }),
      fakeWorld({ type: BoundaryType.Convergent, role: ConvergentRole.Overriding, conv: 0.4, km: 100, elev: 5000 }),
      fakeWorld({ type: BoundaryType.Convergent, role: ConvergentRole.Collision, conv: 0.5, km: 100, elev: 5000 }),
    ];
    for (const w of cases) {
      const p = manaSourceParts(w, 0, []);
      expect(p.activity).toBeGreaterThan(0.99);
      expect(p.mountain).toBeCloseTo(0.8, 2);
      expect(manaEmitRate(5000, p.activity, 0)).toBeCloseTo(MANA.emitBase + MANA.emitMountain, 6);
    }
    // ホットスポットの真上（境界から遠くても活動的）
    const far = fakeWorld({ type: BoundaryType.None, km: 3000, elev: 5000 });
    const c = Math.floor(g.N / 2) + 5;
    const lat = (Math.asin(g.vz[c]) * 180) / Math.PI;
    const lon = (Math.atan2(g.vy[c], g.vx[c]) * 180) / Math.PI;
    expect(tectonicActivity(far, c, [{ lat, lon, strength: 1 }])).toBeGreaterThan(0.99);
    expect(tectonicActivity(far, c, [{ lat: -lat, lon: lon + 180, strength: 1 }])).toBeLessThan(0.01);
  });

  it('沈み込まれる側でない（海溝側）・収束の止まった衝突帯・トランスフォーム断層は活動性に入らない', () => {
    expect(tectonicActivity(fakeWorld({ type: BoundaryType.Convergent, role: ConvergentRole.Subducting, conv: 0.4, km: 100, elev: 5000 }), 0, [])).toBe(0);
    expect(tectonicActivity(fakeWorld({ type: BoundaryType.Convergent, role: ConvergentRole.Collision, conv: 0.05, km: 100, elev: 5000 }), 0, [])).toBe(0);
    expect(tectonicActivity(fakeWorld({ type: BoundaryType.Transform, km: 50, elev: 5000 }), 0, [])).toBe(0);
  });

  it.each(SEEDS)('seed=%s: 実際の世界で、高山項 = 0.8 × 標高の項 × 活動性、放出率も活動性で重み付け。活動していない高い山地もある', (seed) => {
    const w = world(seed);
    let inactiveHigh = 0, activeHigh = 0;
    for (let i = 0; i < g.N; i++) {
      if (w.elevation[i] < 1500) continue;
      const p = manaSourceParts(w, i, w.mana.hotspots);
      expect(p.activity).toBeCloseTo(tectonicActivity(w, i, w.mana.hotspots), 9);
      expect(p.mountain).toBeLessThanOrEqual(0.8 * p.activity + 1e-9);
      if (p.activity < 0.05) inactiveHigh++;
      else if (p.activity > 0.8) activeHigh++;
    }
    expect(activeHigh).toBeGreaterThan(0);
    // 活動していない高い山地はシードによって少ないことがあるので、4 シード合計で下で確かめる
    inactive.set(seed, inactiveHigh);
  });
  const inactive = new Map<string, number>();
  it('4 シード合計で、活動していない標高 1500m 以上の山地がある（古い山地としてマナを漏らさない）', () => {
    expect([...inactive.values()].reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
  });

  it('説明: 活動していない高い山地では「古い山地で活動しておらず、マナはほとんど漏れていない」と書き、活動的な高山では活動中の山地と書く', () => {
    let quiet = 0, active = 0;
    for (const s of SEEDS) {
      const w = world(s);
      for (let i = 0; i < g.N && (quiet < 3 || active < 3); i++) {
        if (w.elevation[i] < 1500) continue;
        const p = manaSourceParts(w, i, w.mana.hotspots);
        const mana = explainCell(w, i).find((x) => x.topic === 'マナ')!;
        const text = mana.reasons.map((r) => r.cause + r.effect).join(' ');
        if (p.activity < 0.2 && p.mountain <= 0.15) {
          quiet++;
          expect(text).toContain('活動していない古い山地');
          // 高山の項の活動性は 0 ではなく上限（GENESIS_ACTIVITY_CAP）なので「ほとんど漏れていない」（51c5258 の文の変更に追随）
          expect(text).toContain('マナはほとんど漏れていない');
          expect(text).not.toContain('活動中の山地');
          // 地形モデル 3 の世界（二次地形あり）で「地形モデル 1・2 の世界では」と書かない
          if (w.secondary) expect(text).not.toContain('地形モデル 1・2');
        } else if (p.mountain > 0.15) {
          active++;
          expect(text).toContain('活動中の山地');
          expect(text).not.toContain('漏れていない');
        }
      }
    }
    expect(active).toBeGreaterThan(0);
    expect(quiet).toBeGreaterThan(0);
  });
});

describe('2. 水中マナ濃度 waterMana', () => {
  it.each(SEEDS)('seed=%s: 海は 0、陸（湖を除く）の中央値は 1、値は有限で 0 以上', (seed) => {
    const w = world(seed);
    const wm = w.mana.waterMana;
    const land: number[] = [];
    for (let i = 0; i < g.N; i++) {
      expect(Number.isFinite(wm[i])).toBe(true);
      expect(wm[i]).toBeGreaterThanOrEqual(0);
      if (w.elevation[i] < 0) expect(wm[i]).toBe(0);
      else if (!w.hydrology.lake[i]) land.push(wm[i]);
    }
    land.sort((a, b) => a - b);
    expect(land[Math.floor(land.length / 2)]).toBeCloseTo(1, 4);
  });

  it('大気の指数（index・ambient）の複写ではない', () => {
    const w = world('isekai');
    let diff = 0;
    for (let i = 0; i < g.N; i++) if (w.elevation[i] >= 0 && Math.abs(w.mana.waterMana[i] - w.mana.index[i]) > 0.05 * Math.max(1, w.mana.index[i])) diff++;
    expect(diff).toBeGreaterThan(100);
  });

  it.each(SEEDS)('seed=%s: 上流に発生源のない川は低く（クリーン）、上流に活動帯のある川は高い', (seed) => {
    const w = world(seed);
    const h = w.hydrology;
    // 上流（自セルを含む）の発生源の最大を、上流 → 下流の順に伝える
    const up = Float64Array.from(w.mana.source);
    for (const i of h.order) {
      const j = h.flowTo[i];
      if (j >= 0) up[j] = Math.max(up[j], up[i]);
    }
    const srcVals = Array.from(w.mana.source).filter((_, i) => w.elevation[i] >= 0).sort((a, b) => a - b);
    const lowSrc = srcVals[Math.floor(srcVals.length * 0.2)];
    const highSrc = srcVals[Math.floor(srcVals.length * 0.95)];
    const clean: number[] = [], dirty: number[] = [];
    for (let i = 0; i < g.N; i++) {
      if (waterKind(w, i) !== 'river') continue;
      if (up[i] <= lowSrc) clean.push(w.mana.waterMana[i]);
      else if (up[i] >= highSrc) dirty.push(w.mana.waterMana[i]);
    }
    const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
    expect(dirty.length).toBeGreaterThan(0);
    if (clean.length) {
      expect(mean(dirty)).toBeGreaterThan(mean(clean));
      // 上流に発生源のない川はほとんど飲める
      expect(clean.filter(isDrinkable).length / clean.length).toBeGreaterThan(0.9);
    }
  });

  it.each(SEEDS)('seed=%s: 湖は流入より濃縮され（滞留・蒸発）、マナのある湖は湖底で結晶化している（crystalBy.lake と整合）', (seed) => {
    const w = world(seed);
    const h = w.hydrology;
    let lakes = 0, concentrated = 0, inflowSeen = 0;
    for (let i = 0; i < g.N; i++) {
      if (waterKind(w, i) !== 'lake') continue;
      lakes++;
      if (w.mana.waterMana[i] > 0) expect(w.mana.crystalBy.lake[i]).toBeGreaterThan(0);
      // 流れ込む上流セルの濃度の最大と比べる
      let inflow = 0;
      for (let j = 0; j < g.N; j++) if (h.flowTo[j] === i && !h.lake[j] && w.elevation[j] >= 0) inflow = Math.max(inflow, w.mana.waterMana[j]);
      if (inflow > 0) { inflowSeen++; if (w.mana.waterMana[i] >= inflow * 0.5) concentrated++; }
      if (lakes > 60) break;
    }
    if (inflowSeen) expect(concentrated / inflowSeen).toBeGreaterThan(0.5);
  });

  it.each(SEEDS)('seed=%s: 出口のない湖（内陸湖・塩原の終点）は流出のある湖より平均で濃い', (seed) => {
    const w = world(seed);
    const h = w.hydrology;
    const term: number[] = [], open: number[] = [];
    for (let i = 0; i < g.N; i++) {
      if (waterKind(w, i) !== 'lake' || w.mana.waterMana[i] <= 0) continue;
      (h.flowTo[i] < 0 ? term : open).push(w.mana.waterMana[i]);
    }
    if (!term.length || !open.length) return;
    const med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
    expect(med(term)).toBeGreaterThan(med(open));
  });

  it('噴出量の倍率 manaOutput に比例する（index と同じ流儀）。同じシードは同じ値（決定論）', () => {
    const base = world('alpha');
    const hi = recalibrateWorld(base, { manaOutput: 2 });
    const again = generateWorld({ seed: 'alpha', terrainVersion: 3 });
    for (let i = 0; i < g.N; i += 37) {
      expect(hi.mana.waterMana[i]).toBeCloseTo(base.mana.waterMana[i] * 2, 3);
      expect(again.mana.waterMana[i]).toBe(base.mana.waterMana[i]);
    }
  });
});

describe('2. 飲用の閾値と州・国の水源の表示', () => {
  it('閾値: 上限以下は飲める、超えると飲めない（上限は仮置き 2）', () => {
    expect(DRINKABLE_WATER_MANA_MAX).toBe(2);
    expect(isDrinkable(0)).toBe(true);
    expect(isDrinkable(DRINKABLE_WATER_MANA_MAX)).toBe(true);
    expect(isDrinkable(DRINKABLE_WATER_MANA_MAX + 1e-6)).toBe(false);
    expect(DRINKABLE_NOTE).toContain('仮置き');
  });

  it('水の説明: 海は出さず、陸は飲めるかどうかと仮置きの上限を書く', () => {
    const w = world('isekai');
    let land = 0, sea = 0;
    for (let i = 0; i < g.N; i += 53) {
      const ex = explainWater(w, i);
      if (w.elevation[i] < 0) { expect(ex).toBeNull(); sea++; continue; }
      land++;
      expect(ex!.topic).toBe('水');
      expect(ex!.result.includes('飲める') || ex!.result.includes('飲めない')).toBe(true);
      expect(ex!.result.includes('飲めない')).toBe(!isDrinkable(w.mana.waterMana[i]));
      expect(ex!.reasons.map((r) => r.effect).join(' ')).toContain('仮置き');
    }
    expect(land).toBeGreaterThan(0);
    expect(sea).toBeGreaterThan(0);
  });

  it('州の集計: 川・湖・雨水ごとに数え、どれかに飲める水があれば飲める水源あり', () => {
    const w = world('isekai');
    const P = buildProvinces(w).provinces;
    let withAny = 0;
    for (const pr of P.slice(0, 200)) {
      const x = provinceWater(w, pr);
      expect(x.drinkable).toBe(x.river.clean + x.lake.clean + x.rain.clean > 0);
      expect(x.manaLake).toBe(x.lake.cells > x.lake.clean);
      expect(x.manaRiver).toBe(x.river.cells > x.river.clean);
      if (x.drinkable) withAny++;
    }
    // 大半の州には飲める水がある（マナ水は活動帯の下流と濃縮された湖に偏る）
    expect(withAny / Math.min(200, P.length)).toBeGreaterThan(0.6);
  });

  const stat = (cells: number, clean: number, maxMana: number) => ({ cells, clean, maxMana });
  const pw = (o: Partial<ProvinceWater>): ProvinceWater => ({
    river: stat(0, 0, 0), lake: stat(0, 0, 0), rain: stat(0, 0, 0), drinkable: false, manaRiver: false, manaLake: false, manaSpring: false, ...o,
  });

  it('州の表示: 本文は自然な言葉（飲める水源とマナ水の湖・川）、計算値と仮置きの注記は小窓', () => {
    const a = provinceWaterText(pw({ river: stat(2, 2, 0.8), lake: stat(1, 0, 6.5), rain: stat(5, 5, 1.1), drinkable: true, manaLake: true }));
    expect(a.body).toContain('飲める水: 川・雨水の小川・湧き水');
    expect(a.body).toContain('マナの溶けた湖');
    expect(a.body).not.toMatch(/指数|閾値|仮置き/);
    expect(a.meta.join(' ')).toContain('仮置き');
    expect(a.meta.join(' ')).toContain('湖 1 マス（飲める 0%、最大 6.50）');
    const b = provinceWaterText(pw({ rain: stat(3, 0, 4), drinkable: false, manaSpring: true }));
    expect(b.body).toContain('飲める水源がない');
    // 川は飲めるが湧き水がすべて濃い州でも、濃い湧き水の注意を本文に出す（Codexレビュー指摘）
    const c = provinceWaterText(pw({ river: stat(2, 2, 0.8), rain: stat(3, 0, 4), drinkable: true, manaSpring: true }));
    expect(c.body).toContain('飲める水: 川');
    expect(c.body).toContain('マナの溶けた湧き水');
  });

  it('国の表示: 飲める水のある州の割合とマナ水の湖・川の州の数', () => {
    const t = (o: Partial<NationWater>) => nationWaterText({ provinces: 10, drinkable: 10, manaLake: 0, manaRiver: 0, ...o });
    expect(t({})).toBe('どの州にも飲める水がある');
    expect(t({ drinkable: 9, manaLake: 1 })).toBe('ほとんどの州に飲める水がある（1 州は乏しい）。マナ水の湖 1 州');
    expect(t({ drinkable: 5, manaRiver: 2 })).toBe('飲める水のある州は 5 割ほど。マナ水の川 2 州');
    expect(t({ drinkable: 1 })).toBe('飲める水のある州は少ない（1/10 州）');
    expect(nationWaterText({ provinces: 0, drinkable: 0, manaLake: 0, manaRiver: 0 })).toBe('領土がない');
    // 集計は州の集計を数えるだけ
    const w = world('isekai');
    const P = buildProvinces(w).provinces.slice(0, 50);
    const n = nationWater(w, P);
    expect(n.provinces).toBe(50);
    expect(n.drinkable).toBe(P.filter((p) => provinceWater(w, p).drinkable).length);
    expect(n.manaLake).toBe(P.filter((p) => provinceWater(w, p).manaLake).length);
  });
});

describe('3. 首都名の拡大時表示', () => {
  it('全体図（zoom ≤ 1）と「国」以外の表示では出さない', () => {
    expect(capitalLabelShown({ mode: 'nation', zoom: 1, scale: 5 })).toBe(false);
    expect(capitalLabelShown({ mode: 'culture', zoom: 4, scale: 4 })).toBe(false);
  });

  it('拡大の段: 主要国・中規模は k ≥ 1.8、小国は k ≥ 2.4、選んでいる国は k ≥ 1.3（小国の国名と同じ段）', () => {
    const on = (scale: number, tier?: 'major' | 'middle' | 'minor', selected = false) => capitalLabelShown({ mode: 'nation', zoom: 2, scale, tier, selected });
    expect(CAPITAL_LABEL_SCALE.normal).toBeGreaterThan(1.3);
    expect(on(1.79, 'major')).toBe(false);
    expect(on(1.8, 'major')).toBe(true);
    expect(on(1.8, 'middle')).toBe(true);
    expect(on(2.39, 'minor')).toBe(false);
    expect(on(2.4, 'minor')).toBe(true);
    expect(on(1.3, 'minor', true)).toBe(true);
    expect(on(1.29, 'major', true)).toBe(false);
  });

  it('置き場所: 丸印の右隣、国名と重なるなら左隣、両方重なるなら省く（国名を優先）', () => {
    const right = placeCapitalLabel(100, 100, 3, 40, 10, []);
    expect(right!.x).toBe(106);
    expect(right!.box).toEqual([106, 95, 146, 105]);
    const placed: LabelBox[] = [[104, 90, 200, 110]];
    const left = placeCapitalLabel(100, 100, 3, 40, 10, placed);
    expect(left!.box).toEqual([54, 95, 94, 105]);
    expect(placeCapitalLabel(100, 100, 3, 40, 10, [[0, 90, 200, 110]])).toBeNull();
  });
});

describe('版', () => {
  it('マナの分布が変わり歴史の結果が変わるので歴史エンジンの版は 18、乱数の版は 3 のまま', () => {
    // 次の作業 5 周目で遷都の記録を足して 19 にした（版の固定は foundingRecords.test.ts）
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(18);
    expect(HISTORY_RNG_VERSION).toBeGreaterThanOrEqual(3); // 次の作業 17 周目で 4（nextP17.test.ts で確かめる）
  });
});
