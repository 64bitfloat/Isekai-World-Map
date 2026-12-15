// 生態・土壌・人口収容力（Phase 3A: 人文地理の土台）
//
// 因果: 気候（気温・降水・季節）+ 地形（勾配・標高）+ 水文（河川流量）+ テクトニクス（火山）
//   → 純一次生産 NPP（Miami モデル）
//   → 土壌型（成因で決める: 沖積・火山灰・草原黒土・森林褐色土・ポドゾル・ラテライト・乾燥土・岩屑土・凍土）
//   → 農業・牧畜・漁労の収容力（前近代の人口密度 [人/km²]）と、その制限要因
import { BoundaryType, Koppen, type World } from '../types/world';
import { getGrid, smoothstep } from './sphere';
import { potentialEvapotranspiration } from './hydrology';

export const Soil = {
  None: 0,
  /** 沖積土: 大河の氾濫原。毎年の洪水が養分を運ぶ（ナイル・メソポタミア型） */
  Alluvial: 1,
  /** 火山灰土: 沈み込み帯・リフトの火山の周り。鉱物養分が豊富 */
  Andosol: 2,
  /** 草原黒土（チェルノーゼム）: 半乾燥の草原。腐植が厚く積もる */
  Chernozem: 3,
  /** 森林褐色土: 温帯の落葉広葉樹林 */
  Cambisol: 4,
  /** ポドゾル: 冷涼湿潤な針葉樹林。酸性で痩せる */
  Podzol: 5,
  /** ラテライト: 高温多雨で養分が流され、鉄・アルミだけが残る */
  Laterite: 6,
  /** 乾燥土: 砂漠。水がなければ耕作できない */
  Aridisol: 7,
  /** 岩屑土: 急斜面・高山。土壌が薄い */
  Lithosol: 8,
  /** 凍土: ツンドラ。永久凍土で根が張れない */
  Cryosol: 9,
} as const;
export type Soil = (typeof Soil)[keyof typeof Soil];

export const SOIL_INFO: Record<number, { name: string; fertility: number; color: [number, number, number] }> = {
  [Soil.None]: { name: '—', fertility: 0, color: [40, 60, 90] },
  [Soil.Alluvial]: { name: '沖積土', fertility: 1.0, color: [70, 160, 90] },
  [Soil.Andosol]: { name: '火山灰土', fertility: 0.9, color: [150, 90, 70] },
  [Soil.Chernozem]: { name: '草原黒土', fertility: 0.95, color: [60, 50, 40] },
  [Soil.Cambisol]: { name: '森林褐色土', fertility: 0.7, color: [150, 120, 70] },
  [Soil.Podzol]: { name: 'ポドゾル', fertility: 0.35, color: [170, 170, 150] },
  [Soil.Laterite]: { name: 'ラテライト', fertility: 0.35, color: [190, 80, 50] },
  [Soil.Aridisol]: { name: '乾燥土', fertility: 0.2, color: [225, 200, 150] },
  [Soil.Lithosol]: { name: '岩屑土', fertility: 0.12, color: [120, 115, 110] },
  [Soil.Cryosol]: { name: '凍土', fertility: 0.04, color: [190, 205, 220] },
};

/** 収容力を最も強く制限している要因 */
export const Limit = {
  None: 0,
  Ice: 1,
  Cold: 2,
  Dry: 3,
  Soil: 4,
  Slope: 5,
  Disease: 6,
  Monster: 7,
} as const;
export type Limit = (typeof Limit)[keyof typeof Limit];

export const LIMIT_INFO: Record<number, string> = {
  [Limit.None]: '制約は小さい',
  [Limit.Ice]: '氷床に覆われている',
  [Limit.Cold]: '生育期の気温が低い',
  [Limit.Dry]: '水が足りない',
  [Limit.Soil]: '土壌が痩せている',
  [Limit.Slope]: '地形が急峻',
  [Limit.Disease]: '高温多湿で風土病が多い',
  [Limit.Monster]: '魔物の脅威が大きい',
};

export interface EcologyField {
  /** 純一次生産 [g/m²/年]（Miami モデル） */
  npp: Float32Array;
  soil: Uint8Array;
  /** 土壌肥沃度 0..1 */
  fertility: Float32Array;
  /** 最大勾配 [m/km] */
  slope: Float32Array;
  /** 灌漑に使える河川水がある（流量 ≥ 閾値） */
  irrigable: Uint8Array;
  /** 前近代の収容力 [人/km²]: 農耕・牧畜・漁労 */
  agriculture: Float32Array;
  pastoral: Float32Array;
  fishing: Float32Array;
  /** 合計の収容力 [人/km²] */
  capacity: Float32Array;
  /** 最大の制限要因 */
  limit: Uint8Array;
  /** 各要因の係数 0..1（説明用） */
  factors: {
    temperature: Float32Array;
    water: Float32Array;
    soil: Float32Array;
    slope: Float32Array;
    health: Float32Array;
    /** 魔物の脅威に対する安全係数（Phase 3B で設定） */
    safety: Float32Array;
  };
}

/** 前近代の農耕で到達できる最大人口密度 [人/km²]（セル平均。ナイル・長江デルタ級の沖積平野） */
export const MAX_AGRI_DENSITY = 100;
/** 遊牧の最大人口密度 [人/km²] */
export const MAX_PASTORAL_DENSITY = 8;
/** 灌漑に使える河川: 主要流路の閾値（陸地流量上位 1.75%）に対する比 */
export const IRRIGATION_RATIO = 0.25;
/** 氾濫原（沖積平野）ができる河川: 主要流路の閾値に対する比 */
export const FLOODPLAIN_RATIO = 0.6;

export function emptyEcology(N: number): EcologyField {
  const f = () => new Float32Array(N);
  return {
    npp: f(), soil: new Uint8Array(N), fertility: f(), slope: f(), irrigable: new Uint8Array(N), agriculture: f(),
    pastoral: f(), fishing: f(), capacity: f(), limit: new Uint8Array(N),
    factors: { temperature: f(), water: f(), soil: f(), slope: f(), health: f(), safety: f().fill(1) },
  };
}

/** Miami モデル（Lieth 1975）: 気温と降水量のうち厳しい方が生産を決める */
export function miamiNpp(t: number, p: number): number {
  const nT = 3000 / (1 + Math.exp(1.315 - 0.119 * t));
  const nP = 3000 * (1 - Math.exp(-0.000664 * p));
  return Math.min(nT, nP);
}

/** 土壌型を成因から決める（優先順: 氷 → 凍土 → 急斜面 → 沖積 → 火山 → 気候帯） */
export function classifySoil(o: {
  koppen: number;
  t: number;
  tWarm: number;
  p: number;
  aridity: number;
  slope: number;
  elevation: number;
  floodplain: boolean;
  volcanic: boolean;
}): Soil {
  if (o.koppen === Koppen.EF) return Soil.None;
  if (o.koppen === Koppen.ET || o.tWarm < 10) return Soil.Cryosol;
  if (o.slope > 22 || o.elevation > 3200) return Soil.Lithosol;
  if (o.floodplain) return Soil.Alluvial;
  if (o.volcanic) return Soil.Andosol;
  if (o.aridity < 0.5) return Soil.Aridisol;
  if (o.aridity < 1.15 && o.t < 20) return Soil.Chernozem;
  if (o.t >= 20 && o.p >= 1500) return Soil.Laterite;
  if (o.t < 6) return Soil.Podzol;
  return Soil.Cambisol;
}

export function computeEcology(world: World): EcologyField {
  const g = getGrid();
  const N = g.N;
  const { climate: c, hydrology: hyd, elevation: elev, boundary: b } = world;
  const npp = new Float32Array(N);
  const soil = new Uint8Array(N);
  const fertility = new Float32Array(N);
  const slope = new Float32Array(N);
  const irrigable = new Uint8Array(N);
  const agriculture = new Float32Array(N);
  const pastoral = new Float32Array(N);
  const fishing = new Float32Array(N);
  const capacity = new Float32Array(N);
  const limit = new Uint8Array(N);
  const fT = new Float32Array(N), fW = new Float32Array(N), fS = new Float32Array(N), fG = new Float32Array(N), fH = new Float32Array(N);

  const nb = new Int32Array(8);
  const cellKm = (Math.PI * 6371) / g.H;
  // 漁場: 大陸棚（< 200m）と湧昇域（寒流 = 海面水温偏差が負）の海セル
  const fishery = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    if (elev[i] >= 0) continue;
    const shelf = smoothstep(-400, -100, elev[i]);
    const upwelling = smoothstep(-0.5, -3, c.sstAnomaly[i]);
    const cold = smoothstep(-3, 2, c.temperature[i]); // 海氷の海は除く
    fishery[i] = Math.min(1, shelf * 0.6 + upwelling * 0.7) * cold;
  }

  for (let i = 0; i < N; i++) {
    const e = elev[i];
    if (e < 0 || hyd.lake[i]) {
      if (hyd.lake[i]) fishery[i] = 0.5;
      continue;
    }
    const y = Math.floor(i / g.W);
    const kx = cellKm * Math.cos(g.rowLat[y]);
    let maxS = 0;
    const n = g.neighbors8(i, nb);
    let coastFish = 0;
    for (let k = 0; k < n; k++) {
      const j = nb[k];
      const dx = (j % g.W) - (i % g.W);
      const dy = Math.floor(j / g.W) - y;
      const d = Math.hypot(dx === 0 ? 0 : kx, dy === 0 ? 0 : cellKm) || cellKm;
      maxS = Math.max(maxS, Math.abs(Math.max(0, elev[j]) - e) / d);
      coastFish = Math.max(coastFish, fishery[j]);
    }
    slope[i] = maxS;

    const t = c.temperature[i];
    const amp = c.amplitude[i];
    const tWarm = t + amp / 2;
    const p = c.precipitation[i];
    const pet = potentialEvapotranspiration(t);
    const aridity = p / pet;
    npp[i] = world.ice[i] > 50 ? 0 : miamiNpp(t, p);

    const flux = hyd.flux[i];
    irrigable[i] = flux >= hyd.riverThreshold * IRRIGATION_RATIO ? 1 : 0;
    // 氾濫原: 大河沿いの低平地（勾配が緩く標高が低い）
    const floodplain = flux >= hyd.riverThreshold * FLOODPLAIN_RATIO && maxS < 4 && e < 500;
    // 火山: 沈み込み帯の火山弧（収束境界から 400km 以内の陸）と陸上リフト
    const near = b.nearest[i] >= 0 ? b.nearest[i] : i;
    const bt = b.type[near];
    const dist = b.distanceKm[i];
    const volcanic = (bt === BoundaryType.Convergent && dist < 400 && b.convergence[near] > 0.15) || (bt === BoundaryType.Divergent && dist < 200);
    const s = classifySoil({ koppen: c.koppen[i], t, tWarm, p, aridity, slope: maxS, elevation: e, floodplain, volcanic });
    soil[i] = s;
    fertility[i] = SOIL_INFO[s].fertility;

    // ---- 農耕の制限要因（すべて 0..1, 掛け算 = リービッヒの最小律に近い）
    const temp = world.ice[i] > 50 ? 0 : smoothstep(9, 18, tWarm) * (1 - 0.4 * smoothstep(-8, -25, t - amp / 2));
    // 水: 降水 / 蒸発散。灌漑できる大河があれば乾燥地でも耕作できる
    const rain = smoothstep(0.35, 1.0, aridity);
    const water = irrigable[i] ? Math.max(rain, 0.9) : rain;
    const soilF = 0.1 + 0.9 * Math.pow(fertility[i], 1.3);
    const slopeF = 1 - smoothstep(6, 25, maxS);
    // 風土病（マラリアなど）: 高温多湿の低地
    const health = 1 - 0.4 * smoothstep(20, 26, t) * smoothstep(1000, 2200, p) * (1 - smoothstep(800, 1800, e));
    fT[i] = temp; fW[i] = water; fS[i] = soilF; fG[i] = slopeF; fH[i] = health;
    const agri = MAX_AGRI_DENSITY * temp * water * soilF * slopeF * health;
    agriculture[i] = agri;
    // 遊牧: 草原・ステップ（NPP が中程度、寒すぎない）
    pastoral[i] = MAX_PASTORAL_DENSITY * smoothstep(80, 300, npp[i]) * smoothstep(5, 12, tWarm) * (1 - 0.5 * smoothstep(6, 25, maxS));
    // 漁労: 隣接する海の漁場の豊かさ
    fishing[i] = 25 * coastFish;
    capacity[i] = Math.max(agri, pastoral[i]) + fishing[i];

    // 最大の制限要因（係数が最も小さいもの）
    if (world.ice[i] > 50) limit[i] = Limit.Ice;
    else {
      const f = [
        [temp, Limit.Cold],
        [water, Limit.Dry],
        [soilF, Limit.Soil],
        [slopeF, Limit.Slope],
        [health, Limit.Disease],
      ] as const;
      let m = 0.85;
      let l: number = Limit.None;
      for (const [v, id] of f) if (v < m) { m = v; l = id; }
      limit[i] = l;
    }
  }
  return {
    npp, soil, fertility, slope, irrigable, agriculture, pastoral, fishing, capacity, limit,
    factors: { temperature: fT, water: fW, soil: fS, slope: fG, health: fH, safety: new Float32Array(N).fill(1) },
  };
}
