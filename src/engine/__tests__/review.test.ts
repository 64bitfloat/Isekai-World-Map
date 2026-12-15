// Codex レビュー（docs/codex-review-result.md）の再現条件による回帰テスト
import { describe, expect, it } from 'vitest';
import { Koppen, type World } from '../../types/world';
import { generateWorld } from '../world';
import { classifyKoppen } from '../climate';
import { getGrid } from '../sphere';

export const REVIEW_SEEDS = ['isekai', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const cache = new Map<string, World>();
export function reviewWorld(seed: string): World {
  let w = cache.get(seed);
  if (!w) cache.set(seed, (w = generateWorld({ seed })));
  return w;
}

describe('§1 標高を確定してから気候と流量を計算する', () => {
  it.each(REVIEW_SEEDS)('seed=%s: 全陸セルで保存値からの気候再分類が保存区分と一致する', (seed) => {
    const w = reviewWorld(seed);
    const g = getGrid();
    const c = w.climate;
    let mismatch = 0;
    for (let i = 0; i < g.N; i++) {
      if (w.elevation[i] < 0) continue;
      const T = c.temperature[i];
      const A = c.amplitude[i];
      const lat = (g.rowLat[Math.floor(i / g.W)] * 180) / Math.PI;
      const k = classifyKoppen(T, T + A / 2, T - A / 2, c.precipitation[i], c.summerFrac[i], lat, w.ice[i] > 50);
      if (k !== c.koppen[i]) mismatch++;
    }
    expect(mismatch).toBe(0);
  });

  it.each(REVIEW_SEEDS)('seed=%s: 保存気温は保存標高から気温減率で再現できる', (seed) => {
    const w = reviewWorld(seed);
    const c = w.climate;
    for (let i = 0; i < w.elevation.length; i++) {
      if (w.elevation[i] < 0 || c.koppen[i] === Koppen.Ocean) continue;
      expect(Math.abs(c.seaLevelTemp[i] - 6.5 * Math.max(0, w.elevation[i]) / 1000 - c.temperature[i])).toBeLessThan(0.01);
    }
  });
});

import { simulateHistory } from '../history';

describe('§9 出来事には計算した根拠を残し、解釈（仮説）と区別する', () => {
  const seeds = ['isekai', 'a', 'e'];
  it.each(seeds)('seed=%s: 戦争の根拠は判定を再現する（重みの合計・兵力比・閾値）', (seed) => {
    const h = simulateHistory(reviewWorld(seed));
    const wars = h.events.filter((e) => e.kind === 'war');
    expect(wars.length).toBeGreaterThan(20);
    for (const e of wars) {
      expect(e.evidence?.length).toBeGreaterThan(0);
      const sum = e.evidence!.reduce((s, m) => s + m.weight, 0);
      const score = e.facts!.find((f) => f.label.startsWith('動機の重みの合計'))!;
      expect(Math.abs(sum - score.value)).toBeLessThan(1e-9);
      expect(score.value).toBeGreaterThanOrEqual(0.4);
      expect(e.facts!.find((f) => f.label.startsWith('局地的な兵力比'))!.value).toBeGreaterThanOrEqual(1.1);
      // 主動機（重み最大）が記録の先頭
      expect(e.evidence![0].kind).toBe(e.motives![0]);
      for (const m of e.evidence!) for (const f of m.facts) if (f.met !== undefined && f.test && !f.label.includes('前期比')) expect(f.met).toBe(true);
    }
  });

  it.each(seeds)('seed=%s: 「増強」と記録するのは相手の兵力が前期比で増えたときだけ', (seed) => {
    const h = simulateHistory(reviewWorld(seed));
    let n = 0;
    for (const e of h.events.filter((x) => x.kind === 'war')) {
      const sec = e.evidence!.find((m) => m.kind === 'security');
      if (!sec) continue;
      n++;
      const growth = sec.facts.find((f) => f.label.includes('前期比'))!;
      const ratio = sec.facts.find((f) => f.label.includes('兵力 / '))!.value;
      expect(ratio).toBeGreaterThan(0.6);
      expect(ratio).toBeLessThan(1.6);
      if (e.motives![0] === 'security') {
        const says = e.chain.some((c) => c.includes('増'));
        expect(says).toBe(Number.isFinite(growth.value) && growth.value >= 1.15);
      }
    }
    expect(n).toBeGreaterThan(0);
  });

  it.each(seeds)('seed=%s: 政体は候補を優先順に評価し、条件を満たした最初の候補が採用される', (seed) => {
    const h = simulateHistory(reviewWorld(seed));
    const founded = h.polities.filter((p) => p.parent < 0);
    expect(founded.length).toBeGreaterThan(10);
    for (const p of founded) {
      expect(p.kindCandidates.length).toBe(7);
      const first = p.kindCandidates.find((c) => c.met)!;
      expect(first.kind === 'irrigation' ? 'kingdom' : first.kind).toBe(p.kind);
      for (const c of p.kindCandidates) for (const f of c.facts) if (f.met !== undefined && f.test) expect(c.met || !f.met || c.facts.some((g) => g.met === false)).toBe(true);
    }
  });
});

import { aridityThreshold, monthlyRain, rainRegime } from '../climate';

describe('§2 乾燥限界は降水の季節配分で補正し、緯度で決めない', () => {
  it('季節配分の型は Köppen–Geiger の表 A2 どおり（夏集中 280・偏りなし 140・冬集中 0）', () => {
    expect(rainRegime(0.8).offset).toBe(280);
    expect(rainRegime(0.5).offset).toBe(140);
    expect(rainRegime(0.2).offset).toBe(0);
    expect(aridityThreshold(1.25, 0.5)).toBeCloseTo(165, 6);
  });

  it('レビューの事例（seed e, セル 27136: 南緯 59.8 度・年降水 約 110 mm）は偏りなしなら BS', () => {
    const w = reviewWorld('e');
    const c = w.climate;
    const i = 27136;
    expect(rainRegime(c.summerFrac[i]).offset).toBe(140);
    expect(c.koppen[i]).toBe(Koppen.BS);
  });

  it.each(REVIEW_SEEDS)('seed=%s: 地中海性は冬雨型・サバナは夏雨型で、月別の乾季条件を満たす', (seed) => {
    const w = reviewWorld(seed);
    const c = w.climate;
    for (let i = 0; i < w.elevation.length; i++) {
      const k = c.koppen[i];
      const m = monthlyRain(c.precipitation[i], c.summerFrac[i]);
      if (k === Koppen.Cs) {
        expect(m.driestSummer).toBeLessThan(40);
        expect(m.driestSummer).toBeLessThan(m.wettestWinter / 3);
      }
      if (k === Koppen.Af) expect(m.driest).toBeGreaterThanOrEqual(60);
      if (k === Koppen.Aw) expect(m.driest).toBeLessThan(60);
    }
  });
});

import { computeHydrology } from '../hydrology';

describe('§6 湖は盆地の水収支で決まる（越流湖・内陸湖・干上がり）', () => {
  it.each(REVIEW_SEEDS)('seed=%s: 盆地の水収支が閉じ、内陸湖・塩原からは流れ出さない', (seed) => {
    const w = reviewWorld(seed);
    const h = w.hydrology;
    for (const b of h.basins) {
      if (b.kind === 'overflow') {
        expect(b.terminal).toBe(-1);
        // 越流量 = 流入 − 湖面の正味の蒸発（湖面の降水が蒸発を上回れば流入より増える）
        expect(b.outflow).toBeGreaterThan(0);
      } else {
        expect(h.flowTo[b.terminal]).toBe(-1);
        expect(b.outflow).toBe(0);
        // 盆地の水はすべて盆地の終点に行き着く
        for (const c of b.cells) expect(h.drainEnd[c]).toBe(b.terminal);
        if (b.kind === 'closed') {
          // 湖面の蒸発が流入とほぼ釣り合う（最後の 1 セル分の誤差）
          expect(b.lakeKm2).toBeLessThan(b.fullKm2 + 1);
          expect(b.evaporation).toBeGreaterThan(b.inflow * 0.5);
        } else {
          expect(b.lakeKm2).toBe(0);
        }
      }
    }
  });

  it('同じ盆地で降水だけを変えると、湖は干上がり → 内陸湖 → 越流湖の順に広がる', () => {
    const w = reviewWorld('a');
    const rank = { dry: 0, closed: 1, overflow: 2 } as const;
    const run = (k: number) => {
      const precipitation = Float32Array.from(w.climate.precipitation, (v) => v * k);
      return computeHydrology({ ...w, climate: { ...w.climate, precipitation } });
    };
    const runs = [0.3, 1, 3].map(run);
    let compared = 0, changed = 0;
    for (const b0 of runs[0].basins) {
      const same = runs.map((h) => h.basins.find((b) => b.spill === b0.spill));
      if (same.some((b) => !b)) continue;
      compared++;
      for (let k = 0; k + 1 < same.length; k++) {
        expect(rank[same[k + 1]!.kind]).toBeGreaterThanOrEqual(rank[same[k]!.kind]);
        expect(same[k + 1]!.lakeKm2).toBeGreaterThanOrEqual(same[k]!.lakeKm2 - 1e-6);
      }
      if (same[0]!.kind !== same[2]!.kind) changed++;
    }
    expect(compared).toBeGreaterThan(5);
    expect(changed).toBeGreaterThan(0);
  });
});

import { buildProvinces } from '../provinces';

describe('§8 河口争奪・商業共和国は「海に注ぐ河口」と上流の経路を照合して判定する', () => {
  it.each(REVIEW_SEEDS)('seed=%s: 州の河口は海に注ぐ水系の河口だけ。湖に注ぐ川の終点は河口に数えない', (seed) => {
    const w = reviewWorld(seed);
    const { provinces, cellProvince } = buildProvinces(w);
    const hyd = w.hydrology;
    for (const p of provinces) {
      expect(p.riverMouth).toBe(p.seaMouths.length > 0);
      for (const s of p.seaMouths) {
        const sys = hyd.systems[s];
        expect(sys.terminal).toBe('sea');
        expect(cellProvince[sys.mouth]).toBe(p.id);
        expect(w.elevation[hyd.flowTo[sys.mouth]]).toBeLessThan(0); // 河口セルの先は海
      }
    }
    // 湖・塩原に注ぐ水系の終点を含む州は、それだけでは河口を持たない
    for (const sys of hyd.systems.filter((x) => x.terminal !== 'sea')) {
      const p = cellProvince[sys.mouth];
      if (p >= 0) expect(provinces[p].seaMouths.includes(sys.id)).toBe(false);
    }
  });

  it.each(REVIEW_SEEDS)('seed=%s: 二流域にまたがる州の流域は州都の水の行き先で決まり、海への河口は州都の下流にある', (seed) => {
    const w = reviewWorld(seed);
    const { provinces, cellProvince } = buildProvinces(w);
    const hyd = w.hydrology;
    let twoBasins = 0;
    for (const p of provinces) {
      const ends = new Set(p.cells.map((c) => hyd.drainEnd[c]));
      if (ends.size >= 2) twoBasins++;
      if (p.basin < 0) continue;
      const sys = hyd.systems[p.basin];
      const end = sys.terminal === 'sea' ? sys.mouth : hyd.basins[sys.basin].terminal;
      expect(hyd.drainEnd[p.center]).toBe(end);
      if (sys.terminal === 'sea') {
        const mp = cellProvince[sys.mouth];
        if (mp >= 0) expect(mp === p.id || p.downstream.includes(mp)).toBe(true);
      }
    }
    expect(twoBasins).toBeGreaterThan(0);
  });

  it('河口争奪の戦争は、攻撃側の上流の州の水が相手の州を通って海に出る場合だけ', () => {
    let n = 0;
    for (const seed of ['isekai', 'a', 'e']) {
      const h = simulateHistory(reviewWorld(seed));
      const P = h.map.provinces;
      for (const e of h.events.filter((x) => x.kind === 'war')) {
        const m = e.evidence!.find((x) => x.kind === 'rivermouth');
        if (!m) continue;
        n++;
        const up = m.facts.find((f) => f.label.startsWith('自国の上流の州'))!.value;
        const t = e.province;
        expect(P[t].seaMouths).toContain(P[up].basin);
        expect(P[up].downstream).toContain(t);
        expect(h.world.hydrology.systems[P[up].basin].terminal).toBe('sea');
      }
    }
    expect(n).toBeGreaterThan(0);
  });
});

import { recalibrateWorld } from '../world';

describe('§7 マナは流れ出る水の分だけ下流へ運ばれ、魔石は供給と採掘で増減する', () => {
  it.each(REVIEW_SEEDS)('seed=%s: 流れ出る水のないセルからは下流へ運ばれず、全体収支も閉じる', (seed) => {
    const w = reviewWorld(seed);
    const h = w.hydrology;
    let noOut = 0;
    for (let i = 0; i < w.elevation.length; i++) {
      if (w.elevation[i] < 0) continue;
      if (h.flux[i] === 0 || h.flowTo[i] < 0) {
        noOut++;
        expect(w.mana.transported[i]).toBe(0);
      }
    }
    expect(noOut).toBeGreaterThan(0);
    const b = w.mana.budget;
    const sinks = b.crustDecay + b.airDecay + b.uptake + b.oceanLoss + b.soil + b.crystal;
    expect(Math.abs(sinks / b.source - 1)).toBeLessThan(0.005);
  });

  it.each(['isekai', 'a', 'e'])('seed=%s: 魔石の在庫は 供給 − 採掘 で推移し、枯渇は在庫が 5% を割った年に記録される', (seed) => {
    const h = simulateHistory(reviewWorld(seed));
    const P = h.map.provinces;
    const first = h.snapshots[0];
    for (const s of h.snapshots) for (let i = 0; i < P.length; i++) {
      expect(s.crystalStock[i]).toBeGreaterThanOrEqual(-1e-12);
      // 在庫は初期在庫 + 経過年数分の供給を超えない
      expect(s.crystalStock[i]).toBeLessThanOrEqual(first.crystalStock[i] * (1 + (s.year - first.year + 10) / 3000) + 1e-12);
    }
    for (const e of h.events.filter((x) => x.kind === 'deplete')) {
      const s = h.snapshots.find((x) => x.year === e.year)!;
      const init = h.snapshots[0].crystalStock[e.province];
      expect(s.crystalStock[e.province]).toBeLessThanOrEqual(init * 0.05 * 1.01 + 1e-12);
      const f = e.facts!.find((x) => x.label === '年間採掘量')!;
      expect(f.met).toBe(true);
    }
  });

  it('マナ噴出量を増やすと魔石の供給が増え、枯渇が減る（相対評価で相殺されない）', () => {
    const base = reviewWorld('a');
    const rich = recalibrateWorld(base, { manaOutput: 4 });
    const count = (w: typeof base) => simulateHistory(w).events.filter((e) => e.kind === 'deplete').length;
    const nb = count(base), nr = count(rich);
    expect(nb).toBeGreaterThan(0);
    expect(nr).toBeLessThan(nb);
  });
});

import { advanceDeepTime } from '../world';
import { heightToElevation, oceanVolume } from '../elevation';

describe('§4 海の深さを海棚・深海平原・海溝ごとに較正し、地史では水量から海面を決める', () => {
  it.each(REVIEW_SEEDS)('seed=%s: 海の面積加重平均水深は地球（3,682 m）に近く、大陸棚・深海平原・海溝の割合も地球型', (seed) => {
    const w = reviewWorld(seed);
    const g = getGrid();
    let area = 0, sum = 0, shelf = 0, abyss = 0, trench = 0;
    for (let i = 0; i < g.N; i++) {
      const e = w.elevation[i];
      if (e >= 0) continue;
      area += g.area[i];
      sum += -e * g.area[i];
      if (e > -200) shelf += g.area[i];
      else if (e <= -3000 && e > -6000) abyss += g.area[i];
      else if (e <= -6000) trench += g.area[i];
    }
    const mean = sum / area;
    expect(mean).toBeGreaterThan(3400);
    expect(mean).toBeLessThan(4000);
    expect(shelf / area).toBeGreaterThan(0.04);
    expect(shelf / area).toBeLessThan(0.12);
    expect(abyss / area).toBeGreaterThan(0.6);
    expect(trench / area).toBeLessThan(0.04);
  });

  it('地史モードでは高度換算を固定したまま、海水の体積を保って海面を決める（海洋比率は結果として変わる）', () => {
    const w0 = reviewWorld('isekai');
    const w1 = advanceDeepTime(w0);
    const w2 = advanceDeepTime(w1);
    const g = getGrid();
    for (const w of [w1, w2]) {
      expect(w.relief).toEqual(w0.relief);
      expect(w.heightScale).toEqual(w0.heightScale);
      const v = oceanVolume(w.heightNorm, g.area, w.seaLevel, w.relief);
      expect(Math.abs(v / w0.waterVolume - 1)).toBeLessThan(1e-4);
      // 海の水深は固定した換算で計算されている（陸は窪地の補正 §1 で変わるので海だけ比べる）
      for (let i = 0; i < g.N; i++) {
        if (w.elevation[i] >= 0) continue;
        expect(w.elevation[i]).toBeCloseTo(heightToElevation(w.heightNorm[i], w.seaLevel, w.relief), 2);
      }
    }
    // 海洋比率は目標値（70%）に固定されない
    const oceanFrac = (w: typeof w0) => {
      let o = 0;
      for (let i = 0; i < g.N; i++) if (w.elevation[i] < 0) o += g.area[i];
      return o;
    };
    expect(Math.abs(oceanFrac(w0) - 0.7)).toBeLessThan(0.01);
    expect(Math.abs(oceanFrac(w2) - 0.7)).toBeGreaterThan(0.0005);
  });

  it('生成モード（パラメータ変更）は全球の分位点を保ち、地史モードと区別される', () => {
    const w0 = reviewWorld('isekai');
    const r = recalibrateWorld(w0, { oceanFraction: 0.6 });
    const g = getGrid();
    let o = 0;
    for (let i = 0; i < g.N; i++) if (r.elevation[i] < 0) o += g.area[i];
    expect(Math.abs(o - 0.6)).toBeLessThan(0.02);
    expect(r.waterVolume).toBeGreaterThan(0);
    expect(r.waterVolume).not.toBeCloseTo(w0.waterVolume, 0);
  });
});

import { ConvergentRole } from '../plates';
import { manaSourceParts } from '../mana';
import { BoundaryType } from '../../types/world';

describe('§5 沈み込む側・上盤・大陸衝突を境界の対ごとに決め、地形・鉱床・マナで共有する', () => {
  it.each(REVIEW_SEEDS)('seed=%s: 境界の対で役割が対応し、符号付き距離は上盤側が正', (seed) => {
    const w = reviewWorld(seed);
    const b = w.boundary;
    let pairs = 0, consistent = 0;
    for (let i = 0; i < b.type.length; i++) {
      if (b.otherCell[i] >= 0) expect(w.plateId[b.otherCell[i]]).toBe(b.otherPlate[i]); // 三重点でも相手のセルとプレートは同じ対
      if (b.type[i] !== BoundaryType.Convergent || b.role[i] === 0) continue;
      const oc = b.otherCell[i];
      if (b.type[oc] !== BoundaryType.Convergent || b.otherPlate[oc] !== w.plateId[i]) continue;
      pairs++;
      const r = b.role[i], ro = b.role[oc];
      if ((r === ConvergentRole.Overriding && ro === ConvergentRole.Subducting) || (r === ConvergentRole.Subducting && ro === ConvergentRole.Overriding) || (r === ConvergentRole.Collision && ro === ConvergentRole.Collision)) consistent++;
    }
    expect(pairs).toBeGreaterThan(20);
    expect(consistent / pairs).toBeGreaterThan(0.9);
    for (let i = 0; i < b.type.length; i++) {
      const r = b.nearest[i] >= 0 ? b.role[b.nearest[i]] : 0;
      if (r === ConvergentRole.Overriding) expect(b.signedKm[i]).toBeGreaterThanOrEqual(0);
      else if (r === ConvergentRole.Subducting) expect(b.signedKm[i]).toBeLessThanOrEqual(0);
      else expect(b.signedKm[i]).toBe(0);
    }
  });

  it.each(REVIEW_SEEDS)('seed=%s: 斑岩銅鉱床とマナの火山弧は上盤側だけ、衝突圧のマナは大陸衝突帯だけ', (seed) => {
    const w = reviewWorld(seed);
    const b = w.boundary;
    let arcCells = 0;
    for (let i = 0; i < b.type.length; i++) {
      const near = b.nearest[i] >= 0 ? b.nearest[i] : i;
      const parts = manaSourceParts(w, i, w.mana.hotspots);
      if (parts.arc > 0) {
        arcCells++;
        expect(b.role[near]).toBe(ConvergentRole.Overriding);
      }
      if (parts.collision > 0) expect(b.role[near]).toBe(ConvergentRole.Collision);
      if (w.resources.copper[i] > 0) expect(b.role[near]).toBe(ConvergentRole.Overriding);
    }
    expect(arcCells).toBeGreaterThan(0);
  });
});
