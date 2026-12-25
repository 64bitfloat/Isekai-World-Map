// Phase 3A: 生態・土壌・収容力・天然資源・説明チェーンの検証
import { describe, expect, it } from 'vitest';
import { BoundaryType, Koppen, type World } from '../../types/world';
import { generateWorld } from '../world';
import { getGrid } from '../sphere';
import { FLOODPLAIN_RATIO, MAX_AGRI_DENSITY, Soil, classifySoil, miamiNpp } from '../ecology';
import { DEPOSIT_THRESHOLD, RESOURCE_TYPES } from '../resources';
import { RAIN_SHADOW_KM, explainCell, traceUpwind } from '../explain';

const SEEDS = ['isekai', 'alpha', 'nova', 'terra-42'];
const cache = new Map<string, World>();
const world = (s: string) => {
  if (!cache.has(s)) cache.set(s, generateWorld({ seed: s, terrainVersion: 3 }));
  return cache.get(s)!;
};
const g = getGrid();

describe('純一次生産（Miami モデル）', () => {
  it('熱帯雨林 > 温帯林 > ステップ > 砂漠・ツンドラ', () => {
    const rain = miamiNpp(26, 2800);
    const temperate = miamiNpp(12, 900);
    const steppe = miamiNpp(10, 350);
    expect(rain).toBeGreaterThan(temperate);
    expect(temperate).toBeGreaterThan(steppe);
    expect(steppe).toBeGreaterThan(miamiNpp(25, 60));
    expect(steppe).toBeGreaterThan(miamiNpp(-12, 400));
    expect(rain).toBeGreaterThan(1800);
    expect(rain).toBeLessThan(3000);
  });
});

describe('土壌の成因', () => {
  const base = { koppen: Koppen.Cfb, t: 11, tWarm: 18, p: 900, aridity: 1.3, slope: 2, elevation: 200, floodplain: false, volcanic: false };
  it('代表的な条件で正しい土壌型になる', () => {
    expect(classifySoil(base)).toBe(Soil.Cambisol);
    expect(classifySoil({ ...base, floodplain: true })).toBe(Soil.Alluvial);
    expect(classifySoil({ ...base, volcanic: true })).toBe(Soil.Andosol);
    expect(classifySoil({ ...base, aridity: 0.8 })).toBe(Soil.Chernozem);
    expect(classifySoil({ ...base, aridity: 0.3 })).toBe(Soil.Aridisol);
    expect(classifySoil({ ...base, t: 25, p: 2500, aridity: 2.2 })).toBe(Soil.Laterite);
    expect(classifySoil({ ...base, t: 2 })).toBe(Soil.Podzol);
    expect(classifySoil({ ...base, slope: 30 })).toBe(Soil.Lithosol);
    expect(classifySoil({ ...base, koppen: Koppen.ET, tWarm: 7 })).toBe(Soil.Cryosol);
    expect(classifySoil({ ...base, koppen: Koppen.EF })).toBe(Soil.None);
  });

  it.each(SEEDS)('seed=%s: 沖積土は大河沿いだけ、ラテライトは高温多雨地だけ', (seed) => {
    const w = world(seed);
    const eco = w.ecology;
    let alluvial = 0, land = 0;
    for (let i = 0; i < g.N; i++) {
      if (w.elevation[i] < 0) continue;
      land++;
      if (eco.soil[i] === Soil.Alluvial) {
        alluvial++;
        expect(w.hydrology.flux[i]).toBeGreaterThanOrEqual(w.hydrology.riverThreshold * FLOODPLAIN_RATIO);
      }
      if (eco.soil[i] === Soil.Laterite) {
        expect(w.climate.temperature[i]).toBeGreaterThanOrEqual(20);
        expect(w.climate.precipitation[i]).toBeGreaterThanOrEqual(1500);
      }
    }
    expect(alluvial / land).toBeGreaterThan(0.003);
    expect(alluvial / land).toBeLessThan(0.08);
  });
});

describe('人口収容力', () => {
  it.each(SEEDS)('seed=%s: 陸の平均は前近代として妥当（10〜80 人/km²）、上限を超えず、氷床は 0', (seed) => {
    const w = world(seed);
    const eco = w.ecology;
    let s = 0, a = 0;
    for (let i = 0; i < g.N; i++) {
      if (w.elevation[i] < 0) {
        expect(eco.agriculture[i]).toBe(0);
        continue;
      }
      expect(eco.agriculture[i]).toBeGreaterThanOrEqual(0);
      expect(eco.agriculture[i]).toBeLessThanOrEqual(MAX_AGRI_DENSITY + 1e-3);
      if (w.ice[i] > 50) expect(eco.agriculture[i]).toBe(0);
      s += eco.capacity[i] * g.area[i];
      a += g.area[i];
    }
    expect(s / a).toBeGreaterThan(10);
    expect(s / a).toBeLessThan(80);
  });

  it('乾燥地でも大河で灌漑できる場所は、灌漑できない乾燥地より多くの人口を養う（ナイル型）', () => {
    let irr = 0, irrN = 0, dry = 0, dryN = 0;
    for (const seed of SEEDS) {
      const w = world(seed);
      for (let i = 0; i < g.N; i++) {
        if (w.elevation[i] < 0 || w.climate.koppen[i] !== Koppen.BW) continue;
        if (w.ecology.irrigable[i]) { irr += w.ecology.agriculture[i]; irrN++; }
        else { dry += w.ecology.agriculture[i]; dryN++; }
      }
    }
    expect(irrN).toBeGreaterThan(0);
    expect(irr / irrN).toBeGreaterThan((dry / dryN) * 3);
  });
});

describe('天然資源の成因', () => {
  it.each(SEEDS)('seed=%s: 銅は沈み込み帯の近く、錫は大陸衝突帯、塩は乾燥気候、漁場は海', (seed) => {
    const w = world(seed);
    const b = w.boundary;
    for (let i = 0; i < g.N; i++) {
      for (const k of RESOURCE_TYPES) {
        expect(w.resources[k][i]).toBeGreaterThanOrEqual(0);
        expect(w.resources[k][i]).toBeLessThanOrEqual(1.0001);
      }
      const near = b.nearest[i] >= 0 ? b.nearest[i] : i;
      if (w.resources.copper[i] >= DEPOSIT_THRESHOLD) {
        expect(b.type[near]).toBe(BoundaryType.Convergent);
        expect(b.distanceKm[i]).toBeLessThan(700);
      }
      if (w.resources.tin[i] > 0) expect(b.type[near]).toBe(BoundaryType.Convergent);
      if (w.resources.salt[i] > 0) expect([Koppen.BW, Koppen.BS]).toContain(w.climate.koppen[i]);
    }
    const deposits = RESOURCE_TYPES.filter((k) => w.resources[k].some((v) => v >= DEPOSIT_THRESHOLD));
    expect(deposits.length).toBeGreaterThanOrEqual(6);
  });
});

describe('説明チェーン', () => {
  it.each(SEEDS)('seed=%s: 陸は 11 項目（水を含む）、海は地形・気温・マナ・海流（次の作業 12 周目）。結論は計算値と一致', (seed) => {
    const w = world(seed);
    let landSeen = 0, seaSeen = 0;
    for (let i = 0; i < g.N; i += 97) {
      const ex = explainCell(w, i);
      if (w.elevation[i] >= 0) {
        landSeen++;
        expect(ex.map((x) => x.topic)).toEqual(['地形', '気温', 'マナ', '水', '降水', '気候区分', '土壌', '人口収容力', '天然資源', '魔物と生態', '地域性']);
        expect(ex[1].result).toContain(w.climate.temperature[i].toFixed(1));
        for (const x of ex) for (const r of x.reasons) expect(r.cause.length + r.effect.length).toBeGreaterThan(2);
      } else {
        seaSeen++;
        expect(ex.map((x) => x.topic)).toEqual(['地形', '気温', 'マナ', '海流']);
      }
    }
    expect(landSeen).toBeGreaterThan(5);
    expect(seaSeen).toBeGreaterThan(5);
  });

  it.each(SEEDS)('seed=%s: 雨陰は近くの高い山地があるときだけ挙げられる', (seed) => {
    const w = world(seed);
    for (let i = 0; i < g.N; i += 13) {
      if (w.elevation[i] < 0) continue;
      const rain = explainCell(w, i).find((x) => x.topic === '降水')!;
      if (rain.reasons.some((r) => r.effect.includes('雨陰'))) {
        const tr = traceUpwind(w, i);
        expect(tr.barrierKm).toBeLessThanOrEqual(RAIN_SHADOW_KM);
        expect(tr.barrier).toBeGreaterThan(w.elevation[i] + 1000);
      }
    }
  });
});
