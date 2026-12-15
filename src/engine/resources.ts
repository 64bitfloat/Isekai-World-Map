// 地質・気候から決まる天然資源（Phase 3A）
// どの鉱床も「どのプレート過程・気候でできたか」を成因として持つ（説明チェーンで提示）。
import { BoundaryType, Koppen, type World } from '../types/world';
import type { EcologyField } from './ecology';
import { Noise3D } from './noise';
import { Rng } from './random';
import { ConvergentRole } from './plates';
import { getGrid, smoothstep } from './sphere';

export const RESOURCE_TYPES = ['copper', 'gold', 'iron', 'tin', 'salt', 'coal', 'timber', 'fish', 'manaCrystal'] as const;
export type ResourceType = (typeof RESOURCE_TYPES)[number];

export const RESOURCE_INFO: Record<ResourceType, { name: string; origin: string; color: [number, number, number] }> = {
  copper: { name: '銅', origin: '沈み込み帯の火山弧の下でマグマから熱水が上がり、斑岩銅鉱床ができる', color: [214, 120, 60] },
  gold: { name: '金', origin: '火山弧の熱水鉱脈と、大陸衝突帯の造山運動でできた金鉱脈', color: [240, 200, 60] },
  iron: { name: '鉄', origin: '古く安定した大陸（クラトン）に残る縞状鉄鉱層', color: [150, 70, 60] },
  tin: { name: '錫', origin: '大陸同士の衝突で厚くなった地殻が溶けた花崗岩に伴う', color: [170, 180, 190] },
  salt: { name: '塩', origin: '乾燥地の閉じた湖盆・内海で水が蒸発して析出した蒸発岩', color: [235, 235, 245] },
  coal: { name: '石炭', origin: '大陸内部の沈降盆地に湿潤な低地の植物が埋もれた堆積層（推定）', color: [50, 50, 55] },
  timber: { name: '木材', origin: '純一次生産の高い森林', color: [40, 110, 50] },
  fish: { name: '漁場', origin: '大陸棚と、寒流の湧昇で栄養塩が上がる海域', color: [60, 160, 210] },
  manaCrystal: { name: '魔石', origin: '雨で地表に落ちたマナが川に運ばれ、湖（特に乾燥した塩湖）や三角州で結晶化した', color: [190, 110, 255] },
};

/** 各資源の豊度 0..1（セルごと） */
export type ResourceField = Record<ResourceType, Float32Array>;
/** これ以上なら「鉱床あり」とみなす */
export const DEPOSIT_THRESHOLD = 0.45;

export function emptyResources(N: number): ResourceField {
  return Object.fromEntries(RESOURCE_TYPES.map((k) => [k, new Float32Array(N)])) as ResourceField;
}

/**
 * 魔石鉱床の豊度の基準となる結晶化量（面積あたり、マナの単位）。
 * 噴出量 ×1 の 6 シード（isekai, alpha, nova, pc, gaia, terra）で、陸の結晶化量の 90 パーセンタイルは 0.017〜0.038（平均 0.026）。
 * その付近の値に固定する。世界ごとの順位で正規化しないので、噴出量を変えれば鉱床の数も変わる
 */
export const CRYSTAL_DEPOSIT_REF = 0.025;

/** 結晶化量の絶対量から魔石鉱床の豊度を決める（Phase 3B, マナ計算後に呼ぶ）。基準の 1.5 倍で豊度 1 */
export function applyManaCrystals(world: World, res: ResourceField, crystal: Float32Array): void {
  for (let i = 0; i < crystal.length; i++) res.manaCrystal[i] = world.elevation[i] >= 0 ? smoothstep(0, CRYSTAL_DEPOSIT_REF * 1.5, crystal[i]) : 0;
}

export function computeResources(world: World, eco: EcologyField): ResourceField {
  const g = getGrid();
  const N = g.N;
  const out = Object.fromEntries(RESOURCE_TYPES.map((k) => [k, new Float32Array(N)])) as ResourceField;
  const { boundary: b, elevation: elev, crust, climate: c, hydrology: hyd } = world;
  // 鉱床の偏在（同じ成因でも濃集する場所は限られる）
  const noise = new Noise3D(new Rng(world.params.seed).fork('ore'));
  const patch = (i: number, k: number) => {
    const f = 9 + k * 1.7;
    return smoothstep(0.12, 0.5, noise.fbm(g.vx[i] * f + k * 13.1, g.vy[i] * f, g.vz[i] * f, 3));
  };
  for (let i = 0; i < N; i++) {
    const e = elev[i];
    if (e < 0) {
      out.fish[i] = Math.min(1, smoothstep(-400, -100, e) * 0.6 + smoothstep(-0.5, -3, c.sstAnomaly[i]) * 0.7) * smoothstep(-3, 2, c.temperature[i]);
      continue;
    }
    const near = b.nearest[i] >= 0 ? b.nearest[i] : i;
    const bt = b.type[near];
    const conv = b.convergence[near];
    const d = b.distanceKm[i];
    const continental = crust[i] > 0.5;
    const role = b.role[near];
    // 火山弧（斑岩銅鉱床）: 沈み込み帯の上盤側だけ、境界から 150〜500km
    const arc = bt === BoundaryType.Convergent && conv > 0.1 && role === ConvergentRole.Overriding ? smoothstep(600, 250, d) * smoothstep(0, 100, d + 60) : 0;
    // 大陸衝突帯: 大陸どうしの収束境界
    const collision = bt === BoundaryType.Convergent && role === ConvergentRole.Collision && continental ? smoothstep(700, 150, d) : 0;
    // クラトン: 境界から遠い安定大陸
    const craton = continental ? smoothstep(900, 1600, d) * (1 - smoothstep(600, 1500, e)) : 0;
    out.copper[i] = arc * (0.4 + 0.6 * patch(i, 1));
    out.gold[i] = Math.max(arc * 0.7, collision * 0.8) * patch(i, 2);
    out.iron[i] = craton * (0.3 + 0.7 * patch(i, 3));
    out.tin[i] = collision * patch(i, 4);
    // 蒸発岩: 乾燥気候の湖・低地、または乾燥した海岸
    const arid = c.koppen[i] === Koppen.BW ? 1 : c.koppen[i] === Koppen.BS ? 0.5 : 0;
    const basin = hyd.lake[i] ? 1 : smoothstep(400, 50, e) * 0.6;
    out.salt[i] = arid * basin * (0.5 + 0.5 * patch(i, 5));
    // 石炭: 大陸内部の沈降盆地（低地・境界から離れる）で、湿潤な植生が埋没しうる
    const sedBasin = continental ? smoothstep(400, 900, d) * smoothstep(700, 150, e) : 0;
    out.coal[i] = sedBasin * smoothstep(500, 1100, c.precipitation[i]) * patch(i, 6);
    out.timber[i] = smoothstep(600, 1600, eco.npp[i]) * (1 - smoothstep(10, 30, eco.slope[i]) * 0.5);
    out.fish[i] = eco.fishing[i] / 25;
  }
  return out;
}

/** 鉱床の成因となる地質の場（豊度の偏在ノイズを除いた、成因の条件だけ）。
 *  鉱床の豊度（computeResources）はこの場 × 偏在で決まるので、「可能な成因」（場がある）と
 *  「確認された成因」（豊度が鉱床の閾値を超えた）を分けて示せる。地質の履歴は蓄積造山量（orogeny: 過去の造山運動が
 *  プレートと共に移流・侵食されて残った量）で見る */
export interface OreSetting {
  /** 火山弧（沈み込み帯の上盤側、境界から 150〜500 km） */
  arc: number;
  /** 活火山の前線（上盤側、境界から 300 km 以内） */
  volcanicFront: number;
  /** 大陸衝突帯（今の収束境界） */
  collision: number;
  /** 古い造山帯（蓄積造山量が多いが、今の収束境界から離れている = 過去の衝突・沈み込みの跡） */
  oldOrogen: number;
  /** 安定大陸（クラトン） */
  craton: number;
  /** 大陸内部の沈降盆地 */
  sedBasin: number;
  /** 境界の種類・役割・距離・地殻 */
  boundary: BoundaryType;
  role: number;
  distanceKm: number;
  continental: boolean;
  orogeny: number;
}

export function oreSetting(world: World, i: number): OreSetting {
  const b = world.boundary;
  const near = b.nearest[i] >= 0 ? b.nearest[i] : i;
  const bt = b.type[near] as BoundaryType;
  const conv = b.convergence[near];
  const d = b.distanceKm[i];
  const e = world.elevation[i];
  const continental = world.crust[i] > 0.5;
  const role = b.role[near];
  const arc = bt === BoundaryType.Convergent && conv > 0.1 && role === ConvergentRole.Overriding ? smoothstep(600, 250, d) * smoothstep(0, 100, d + 60) : 0;
  const volcanicFront = bt === BoundaryType.Convergent && conv > 0.1 && role === ConvergentRole.Overriding ? smoothstep(350, 150, d) : 0;
  const collision = bt === BoundaryType.Convergent && role === ConvergentRole.Collision && continental ? smoothstep(700, 150, d) : 0;
  const craton = continental ? smoothstep(900, 1600, d) * (1 - smoothstep(600, 1500, e)) : 0;
  const sedBasin = continental ? smoothstep(400, 900, d) * smoothstep(700, 150, e) : 0;
  const orogeny = world.orogeny[i];
  const oldOrogen = continental ? smoothstep(0.03, 0.12, orogeny) * smoothstep(400, 900, d) : 0;
  return { arc, volcanicFront, collision, oldOrogen, craton, sedBasin, boundary: bt, role, distanceKm: d, continental, orogeny };
}
