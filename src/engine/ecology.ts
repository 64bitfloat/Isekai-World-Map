// 生態・土壌・人口収容力（Phase 3A: 人文地理の土台）
//
// 因果: 気候（気温・降水・季節）+ 地形（勾配・標高）+ 水文（河川流量）+ テクトニクス（火山）
//   → 純一次生産 NPP（Miami モデル）
//   → 土壌型（成因で決める: 沖積・火山灰・草原黒土・森林褐色土・ポドゾル・ラテライト・乾燥土・岩屑土・凍土）
//   → 農業・牧畜・漁労の収容力（前近代の人口密度 [人/km²]）と、その制限要因
import { BoundaryType, Koppen, type World } from '../types/world';
import { getGrid, smoothstep } from './sphere';
import { channelTransmission, potentialEvapotranspiration } from './hydrology';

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
  /** 水の入手の区分（WaterAccess。乾燥気候 BW/BS のセルだけ常時の水源・オアシス・ワジ・水源なしに分ける。次の作業 11 周目） */
  waterAccess: Uint8Array;
  /** 帯水層の涵養 [m³/s]: 乾燥地の河道の伝達損失（川床から浸み込む水）。オアシスの地下水の元（無制限の水源にしない） */
  recharge: Float32Array;
  /** 水で決まる収容力の上限 [人/km²]（乾燥気候で常時の水源がないセルだけ。上限のないセルは −1） */
  waterCeiling: Float32Array;
  /** 水の上限を掛けた倍率（収容力 / 上限を掛ける前の収容力。上限のないセルは 1） */
  waterFactor: Float32Array;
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
/**
 * 灌漑に使える河川: 主要流路の閾値（陸地流量上位 1.75%）に対する比。
 * 次の作業 11 周目に 0.25 → 0.1: 主要流路の閾値は 33,000〜51,000 m³/s（コンゴ川級）で、0.25 倍では 8,000〜13,000 m³/s の川しか灌漑に数えず、
 * ナイル（約 2,800 m³/s）・ティグリス（約 1,000）・アムダリヤ（約 1,400）級の灌漑文明の川が水源にならなかった。
 * この世界の海への総流出は地球の約 2.7 倍（陸の面積はほぼ同じ）なので、0.1 倍（3,300〜5,100 m³/s）は地球換算で約 1,200〜1,900 m³/s
 */
export const IRRIGATION_RATIO = 0.1;
/** ワジ（季節河川・間欠河川）: 乾燥気候で常時の水源がないセルのうち、流量が主要流路の閾値のこの比以上（雨の後に流れる谷がある） */
export const WADI_RATIO = 0.01;

/** 水の入手の区分（乾燥気候 BW/BS のセルだけ。ほかは降水で足りる） */
export const WaterAccess = {
  /** 乾燥気候でない（降水で足りる） */
  Rain: 0,
  /** 常時の水源: 灌漑できる川か、湖に接する */
  Perennial: 1,
  /** 地下水のオアシス: ワジでないセルで、河道の伝達損失による帯水層の涵養で養える分が ARID_WATER.oasisMin 以上 */
  Oasis: 2,
  /** ワジ・小河川: 流量が WADI_RATIO 以上で灌漑の基準に届かない流れ（乾燥気候では季節的・間欠的）。常時の水源より効きが弱い。地下水の分も足す */
  Wadi: 3,
  /** 水源なし: 雨水と散在する井戸だけ */
  Dry: 4,
} as const;
export type WaterAccess = (typeof WaterAccess)[keyof typeof WaterAccess];
export const WATER_ACCESS_NAME: Record<number, string> = {
  [WaterAccess.Rain]: '降水で足りる',
  [WaterAccess.Perennial]: '常時の水源（灌漑できる川・湖）',
  [WaterAccess.Oasis]: '地下水のオアシス',
  [WaterAccess.Wadi]: 'ワジ・小河川（季節的な流れ）',
  [WaterAccess.Dry]: '水源なし',
};

/**
 * 収容力のうち、前近代の農法の上限で実際に養える割合（歴史の farmFracAt(HISTORY_YEARS) と同じ値。テストで照合）。
 * 水で決まる上限は「実際に住める人口」から逆算するので、この割合で収容力の単位に戻す
 */
export const PREMODERN_SHARE = 0.15;
/**
 * 乾燥気候（BW/BS）で常時の水源（灌漑できる川・湖）がないセルの収容力の上限（次の作業 11 周目。値はすべて仮置き）。
 *  - dryDensity: 水源なしの上限 [人/km²、収容力の単位]。前近代の上限（× PREMODERN_SHARE）で BW 約 0.1・BS 約 0.3 人/km²。
 *    根拠の方向: サハラ・ルブアルハリ内陸の遊牧民は 0.1 人/km² 前後、水場の乏しいゴビ・サヘル縁辺の乾燥ステップの牧畜は 0.2〜1 人/km²
 *  - wadiMult: ワジのセルは水源なしの上限にこの倍率（季節の洪水を使う耕作・家畜の水場。常時の川よりずっと弱い）
 *  - 地下水: 涵養 [m³/s] × gwUsable（河道の伝達損失のうち帯水層に届く割合 約 1/3（残りは浅い砂礫からの蒸発・河畔植生の蒸散）×
 *    持続的に汲める割合 約 1/3）÷ waterPerCapita（1 人が年に使う水 [m³]。灌漑込みのオアシス農業）
 *    で養える人口を、PREMODERN_SHARE と面積で収容力の単位にして上限に足す（oasisMax で頭打ち。実在のオアシスは数千〜数万人）
 *  - oasisMin: 地下水の分がこれ以上のセルをオアシスとする
 */
export const ARID_WATER = {
  dryDensity: { BW: 0.7, BS: 2.0 },
  wadiMult: 1.5,
  gwUsable: 0.1,
  waterPerCapita: 3000,
  oasisMin: 1.0,
  oasisMax: 6.0,
} as const;

/** 地下水（涵養 [m³/s]）で養える分の収容力の上限への上乗せ [人/km²]（oasisMax で頭打ちする前の値） */
export function groundwaterDensity(rechargeM3s: number, areaKm2: number): number {
  if (!(rechargeM3s > 0) || !(areaKm2 > 0)) return 0;
  const people = (rechargeM3s * 31_536_000 * ARID_WATER.gwUsable) / ARID_WATER.waterPerCapita;
  return people / PREMODERN_SHARE / areaKm2;
}

/** 乾燥気候で常時の水源がないセルの収容力の上限 [人/km²] */
export function aridCeiling(koppen: number, wadi: boolean, rechargeM3s: number, areaKm2: number): { ceiling: number; dry: number; groundwater: number } {
  const base = koppen === Koppen.BW ? ARID_WATER.dryDensity.BW : ARID_WATER.dryDensity.BS;
  const dry = base * (wadi ? ARID_WATER.wadiMult : 1);
  const groundwater = Math.min(ARID_WATER.oasisMax, groundwaterDensity(rechargeM3s, areaKm2));
  return { ceiling: dry + groundwater, dry, groundwater };
}
/** 氾濫原（沖積平野）ができる河川: 主要流路の閾値に対する比 */
export const FLOODPLAIN_RATIO = 0.6;

export function emptyEcology(N: number): EcologyField {
  const f = () => new Float32Array(N);
  return {
    npp: f(), soil: new Uint8Array(N), fertility: f(), slope: f(), irrigable: new Uint8Array(N),
    waterAccess: new Uint8Array(N), recharge: f(), waterCeiling: f().fill(-1), waterFactor: f().fill(1), agriculture: f(),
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

/** 農耕の制限要因のうち気候で決まる 3 つ（年平均気温 t・年較差 amp・年降水 p から）。climateShift.ts の感度の計算も同じ式を使う */
export function farmClimateFactors(o: { t: number; amp: number; p: number; elevation: number; irrigable: boolean; iced: boolean }): { temp: number; water: number; health: number } {
  const temp = o.iced ? 0 : smoothstep(9, 18, o.t + o.amp / 2) * (1 - 0.4 * smoothstep(-8, -25, o.t - o.amp / 2));
  // 水: 降水 / 蒸発散。灌漑できる大河があれば乾燥地でも耕作できる
  const rain = smoothstep(0.35, 1.0, o.p / potentialEvapotranspiration(o.t));
  const water = o.irrigable ? Math.max(rain, 0.9) : rain;
  // 風土病（マラリアなど）: 高温多湿の低地
  const health = 1 - 0.4 * smoothstep(20, 26, o.t) * smoothstep(1000, 2200, o.p) * (1 - smoothstep(800, 1800, o.elevation));
  return { temp, water, health };
}

/** 遊牧の暖かさの係数（最も暖かい月の気温 tWarm から）。大噴火の冷え込み（eruption.ts）も同じ式を使う（次の作業 52 周目に切り出し。式・値は同じ） */
export const herdWarmth = (tWarm: number): number => smoothstep(5, 12, tWarm);

export function computeEcology(world: World): EcologyField {
  const g = getGrid();
  const N = g.N;
  const { climate: c, hydrology: hyd, elevation: elev, boundary: b } = world;
  const npp = new Float32Array(N);
  const soil = new Uint8Array(N);
  const fertility = new Float32Array(N);
  const slope = new Float32Array(N);
  const irrigable = new Uint8Array(N);
  const waterAccess = new Uint8Array(N);
  const recharge = new Float32Array(N);
  const waterCeiling = new Float32Array(N).fill(-1);
  const waterFactor = new Float32Array(N).fill(1);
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
    let lakeAdj = false;
    for (let k = 0; k < n; k++) {
      const j = nb[k];
      if (hyd.lake[j]) lakeAdj = true;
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
    // 気温・水・風土病の係数は farmClimateFactors（次の作業 30 周目に切り出し。式・値は同じ）
    const { temp, water, health } = farmClimateFactors({ t, amp, p, elevation: e, irrigable: irrigable[i] === 1, iced: world.ice[i] > 50 });
    const soilF = 0.1 + 0.9 * Math.pow(fertility[i], 1.3);
    const slopeF = 1 - smoothstep(6, 25, maxS);
    fT[i] = temp; fW[i] = water; fS[i] = soilF; fG[i] = slopeF; fH[i] = health;
    const agri = MAX_AGRI_DENSITY * temp * water * soilF * slopeF * health;
    agriculture[i] = agri;
    // 遊牧: 草原・ステップ（NPP が中程度、寒すぎない）
    pastoral[i] = MAX_PASTORAL_DENSITY * smoothstep(80, 300, npp[i]) * herdWarmth(tWarm) * (1 - 0.5 * smoothstep(6, 25, maxS));
    // 漁労: 隣接する海の漁場の豊かさ
    fishing[i] = 25 * coastFish;
    capacity[i] = Math.max(agri, pastoral[i]) + fishing[i];

    // ---- 水の入手（次の作業 11 周目）: 乾燥気候（BW/BS）で常時の水源（灌漑できる川・湖）がなければ、水が人口の上限を決める。
    // 帯水層の涵養 = 河道の伝達損失（hydrology.ts の流量から差し引かれ、川床から浸み込んだ水。盆地の外の陸だけ）
    const koppen = c.koppen[i];
    if (hyd.basinOf[i] < 0 && world.ice[i] <= 50) {
      const tr = channelTransmission(p, t);
      if (tr < 1 && tr > 0) recharge[i] = flux * (1 / tr - 1);
    }
    if (koppen === Koppen.BW || koppen === Koppen.BS) {
      if (irrigable[i] || lakeAdj) waterAccess[i] = WaterAccess.Perennial;
      else {
        const areaKm2 = g.area[i] * 4 * Math.PI * 6371 * 6371;
        const wadi = flux >= hyd.riverThreshold * WADI_RATIO;
        const ac = aridCeiling(koppen, wadi, recharge[i], areaKm2);
        waterAccess[i] = wadi ? WaterAccess.Wadi : ac.groundwater >= ARID_WATER.oasisMin ? WaterAccess.Oasis : WaterAccess.Dry;
        waterCeiling[i] = ac.ceiling;
        if (capacity[i] > ac.ceiling) {
          // 農耕・牧畜・漁労を同じ倍率で下げる（漁村も飲み水が要る）。農耕の水の係数にも掛けて、制限要因に「水が足りない」が出るようにする
          const fw = ac.ceiling / capacity[i];
          waterFactor[i] = fw;
          fW[i] *= fw;
          agriculture[i] *= fw;
          pastoral[i] *= fw;
          fishing[i] *= fw;
          capacity[i] = ac.ceiling;
        }
      }
    }

    // 最大の制限要因（係数が最も小さいもの）
    if (world.ice[i] > 50) limit[i] = Limit.Ice;
    else {
      const f = [
        [temp, Limit.Cold],
        [fW[i], Limit.Dry],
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
    npp, soil, fertility, slope, irrigable, waterAccess, recharge, waterCeiling, waterFactor, agriculture, pastoral, fishing, capacity, limit,
    factors: { temperature: fT, water: fW, soil: fS, slope: fG, health: fH, safety: new Float32Array(N).fill(1) },
  };
}
