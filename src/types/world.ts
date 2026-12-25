// ============================================================
// 型定義: 地球物理準拠 架空世界シミュレーター
// ============================================================

import type { EcologyField } from '../engine/ecology';
import type { ResourceField } from '../engine/resources';
import type { ManaField } from '../engine/mana';
import type { MonsterField } from '../engine/monsters';

export type Vec3 = [number, number, number];

/** 内部計算グリッド解像度（正距円筒, 2:1） */
export const GRID_W = 256;
export const GRID_H = 128;

/** 地形の生成バージョン（説明は engine/elevation.ts） */
export type TerrainVersion = 1 | 2 | 3 | 4;

export interface WorldParams {
  seed: string;
  /** 目標海洋面積比率（0.55〜0.85, 既定 0.70）→ 海面水準 h_sea を自動キャリブレーション */
  oceanFraction: number;
  /** 全球平均気温 [°C]（既定 15） */
  globalTemperature: number;
  /** 大気水分量 倍率（既定 1.0） */
  moisture: number;
  /** マナ噴出量 倍率（既定 1.0） */
  manaOutput: number;
  /** 主要プレート枚数（5〜14）。小プレート2〜3枚は自動追加 */
  plateCount: number;
  /**
   * 地形の生成バージョン（engine/elevation.ts の TerrainVersion）。新しい世界は DEFAULT_PARAMS の版（今は 4。1〜3 は同じ大陸図を作り直す再現用に選べる）、
   * この項目のない古い保存は 1 として読む（同じシードで同じ大陸図を作り直せるように）
   */
  terrainVersion: TerrainVersion;
  /**
   * 地形モデル 3: 超大陸の分裂開始から現在までの時間 [Myr]（剛体回転で一気に進める。既定 DEFAULT_DRIFT_MYR）。
   * 版 1・2 では使わない。この項目のない古い保存は既定値で読む。
   * 版 4 ではシードから決まり（supercontinent.ts seedDriftMyr）、ここに値があっても使わない。作った世界の params には使った値が入る
   */
  driftMyr?: number;
}

/** 地形モデル 3 の既定の分裂時間 [Myr]（2 億〜3 億年の範囲の仮置き） */
export const DEFAULT_DRIFT_MYR = 240;
/** 分裂時間として受け付ける範囲 [Myr] */
export const DRIFT_MYR_RANGE: [number, number] = [100, 400];

export const DEFAULT_PARAMS: WorldParams = {
  seed: 'isekai',
  oceanFraction: 0.7,
  globalTemperature: 15,
  moisture: 1.0,
  manaOutput: 1.0,
  plateCount: 9,
  // 新しい世界の既定は地形モデル 4（次の作業 55 周目で 3 から切り替え。生成した時点で分裂済み。docs/fix-report.md）。古い保存の版の欠落は版 1 として読む（historySession.ts parseSave・useWorldStore.ts parseResume）
  terrainVersion: 4,
};

export const BoundaryType = {
  None: 0,
  Divergent: 1,
  Convergent: 2,
  Transform: 3,
} as const;
export type BoundaryType = (typeof BoundaryType)[keyof typeof BoundaryType];

export interface Plate {
  id: number;
  /** 海洋地殻プレートか（false=大陸地殻プレート） */
  isOceanic: boolean;
  /** 小プレートか */
  isMinor: boolean;
  /** オイラー極（単位ベクトル, 惑星中心座標系） */
  eulerPole: Vec3;
  /** 角速度 [rad / Myr] */
  angularVelocity: number;
  /** 地殻密度 [g/cm³]（沈み込み判定用） */
  density: number;
  /** ボロノイ母点（単位ベクトル） */
  seed: Vec3;
  /** 面積比（全球=1） */
  area: number;
  color: [number, number, number];
}

export interface BoundaryField {
  /** 各セルの境界種別（境界セルのみ非0） */
  type: Uint8Array;
  /** 正規化収束速度（+収束 / −発散, -1..1） */
  convergence: Float32Array;
  /** 境界を挟んだ相手プレートID（非境界は -1） */
  otherPlate: Int16Array;
  /** 境界を挟んだ相手側セル index（非境界は -1） */
  otherCell: Int32Array;
  /** 同一プレート内で最寄りの境界セル index */
  nearest: Int32Array;
  /** 最寄り境界までの大円距離 [km] */
  distanceKm: Float32Array;
  /** 収束境界セルの役割（1 = 上盤, -1 = 沈み込む側, 2 = 大陸衝突, 0 = なし） */
  role: Int8Array;
  /** 最寄りの収束境界からの符号付き距離 [km]（上盤側 +、沈み込む側 −、それ以外 0） */
  signedKm: Float32Array;
  /** プレート対ごとのレコード（両側で共有） */
  pairs: BoundaryPair[];
  /** 境界セルが属するプレート対（pairs の添字、非境界は -1） */
  pairIndex: Int16Array;
}

export interface BoundaryPair {
  /** プレート ID（a < b） */
  a: number;
  b: number;
  cells: number;
  convergentCells: number;
  /** この対で沈み込むプレート（両側で共有）。大陸衝突の辺では沈み込まない */
  subducting: number;
  /** 収束境界沿いが両側とも大陸地殻主体 */
  collision: boolean;
}

export interface HypsometryStats {
  /** 面積加重 陸地比率 */
  landFraction: number;
  /** 陸地のうち 0〜200m の比率 */
  lowland: number;
  /** 陸地のうち 200〜500m の比率 */
  hills: number;
  /** 陸地のうち 500〜1500m の比率 */
  uplands: number;
  /** 陸地のうち 1500m以上 の比率 */
  highlands: number;
  maxElevation: number;
  minElevation: number;
}

export interface World {
  width: number;
  height: number;
  params: WorldParams;
  /** 生成からの経過時間 [Myr] */
  ageMyr: number;
  /** 海面・高度換算の決め方: 'quantile'（生成時: 全球の分位点）/ 'volume'（地史を進めた後: 海水の体積を保存） */
  calibMode: 'quantile' | 'volume';
  plates: Plate[];
  plateId: Int16Array;
  /** 大陸地殻率 0..1（プレートと共に移流） */
  crust: Float32Array;
  /** 基盤起伏（プレートと共に移流する正規化高度） */
  baseHeight: Float32Array;
  /** 蓄積造山量（ディープタイムで移流・侵食） */
  orogeny: Float32Array;
  boundary: BoundaryField;
  /** 合成直後の正規化高度 0..1 */
  heightRaw: Float32Array;
  /** 閉塞窪地を埋めた正規化高度 0..1（ヒュプソメトリック変換前, 描画・標高の基準） */
  heightNorm: Float32Array;
  /** 海面水準閾値 h_sea */
  seaLevel: number;
  /** 高度換算の較正曲線: 陸側 (h - h_sea) → t、海側 (h_sea - h) → 水深 [m] */
  relief: { dh: number[]; t: number[]; odh: number[]; depth: number[] };
  /** 海水の体積（全球平均水深 [m] 換算）。地史モードではこれを保って海面を決める */
  waterVolume: number;
  /** 正規化高度の換算（生の高度の [min, max]）。地史モードでは初期値に固定する */
  heightScale: [number, number];
  /** 標高 [m]（氷床込み） */
  elevation: Float32Array;
  /** 氷床厚 [m] */
  ice: Float32Array;
  /** 氷床が始まる緯度 [deg] */
  iceLatitude: number;
  stats: HypsometryStats;
  climate: ClimateField;
  hydrology: HydrologyField;
  /** Phase 3A: 生態・土壌・人口収容力 */
  ecology: EcologyField;
  /** Phase 3A: 天然資源の豊度 */
  resources: ResourceField;
  /** Phase 3B: マナ場 */
  mana: ManaField;
  /** Phase 3B: 魔物（マナ → 生態系） */
  monsters: MonsterField;
  /**
   * 地形モデル 3: 超大陸の分裂の過程から得た、プレートと共に運ばれる古い構造（縫合帯・大陸核の縁・裂けた大陸縁）。
   * 版 1・2 の世界にはない
   */
  paleo?: PaleoFields;
  /** 地形モデル 3: 成因タグ付きの二次地形（版 1・2 の世界にはない） */
  secondary?: SecondaryTerrain;
}

/** 地形モデル 3 の古い構造（engine/supercontinent.ts）。値はプレートと共に移流する */
export interface PaleoFields {
  /** 超大陸を作った大陸核どうしの縫合帯（古い衝突帯）0..1 */
  suture: Float32Array;
  /** 大陸核（クラトン）の縁 0..1 */
  cratonEdge: Float32Array;
  /** 分裂で生まれた海洋地殻（リフトが開いた所）からの距離 [km]（大陸側の裂けた縁の判定に使う。遠い所は大きな値） */
  riftKm: Float32Array;
  /** 超大陸の中心（初期配置。単位ベクトル） */
  center: Vec3;
  /** 分裂の始まりの状態。巻き戻し再生（engine/paleoReplay.ts）の表示だけに使う */
  replay: BreakupReplay;
  /** 判定に通った試行番号（0 始まり）と、試行の指標 */
  attempt: number;
  metrics: SupercontinentMetrics;
  /** 真の極移動の近似で地球全体を回した角度 [度]（0 = 回していない。supercontinent.ts choosePolarWander） */
  polarWanderDeg: number;
  /** 地形モデル 4: 標高から決まる陸（既定の海洋面積 7 割のとき）の、大きな陸塊の数と最大の割合（生成した時点の値） */
  land?: { masses: number; largestShare: number };
}

/** 分裂の始まりの状態と運動。これを driftMyr だけ剛体回転させたものが、生成した大陸地殻 */
export interface BreakupReplay {
  /** 分裂中のプレート（極・角速度は一定。再編後の現在のプレート World.plates とは別） */
  plates: Plate[];
  /** 分裂の始まりのプレートの範囲と大陸地殻率 */
  plateId: Int16Array;
  crust: Float32Array;
  driftMyr: number;
  /** 真の極移動の近似の回転行列（3×3、行ごと。null = 回していない） */
  polarWander: number[] | null;
}

/** 超大陸の分裂後の指標（引き直しの判定に使う。閾値は supercontinent.ts の SUPER_CRITERIA） */
export interface SupercontinentMetrics {
  /** 大陸地殻（地殻率 0.5 以上）の面積の割合 */
  crustShare: number;
  /** 大陸地殻のうち緯度 60 度より高緯度にある割合 */
  polarShare: number;
  /** 大きな陸塊（大陸地殻の 3% 以上）の数 */
  masses: number;
  /** 最大の陸塊が大陸地殻に占める割合 */
  largestShare: number;
  passed: boolean;
}

/** 二次地形の成因（engine/landforms.ts）。0 = なし */
export const Genesis = {
  None: 0,
  /** 1a 断層隆起（地塁・傾動地塊）: 活動中のリフトの肩 */
  FaultBlock: 1,
  /** 1a 断層隆起: 超大陸の分裂で裂けた大陸縁に残るリフトの肩（今は大陸縁） */
  RiftedMargin: 2,
  /** 1b 侵食残存山地: 古い造山帯（縫合帯・大陸核の縁）が侵食で削られて残った山地 */
  Remnant: 3,
  /** 1c ホットスポット火山（現役） */
  HotspotActive: 4,
  /** 1c ホットスポット火山列の古い火山（活動停止） */
  HotspotExtinct: 5,
  /** 1d アイソスタシー隆起（旧氷床域） */
  Isostatic: 6,
} as const;
export type Genesis = (typeof Genesis)[keyof typeof Genesis];

export interface SecondaryTerrain {
  /** 二次隆起の合計（正規化高度単位。composeHeight で基盤 + テクトニクス隆起に足す） */
  uplift: Float32Array;
  /** 主な成因（二次隆起がテクトニクス隆起を上回り、かつ一定以上のセルだけ。それ以外は 0） */
  genesis: Uint8Array;
  /** ホットスポット火山の年齢 [Myr]（火山のないセルは -1） */
  volcanoAge: Float32Array;
  /** ホットスポット火山列（説明・検証用）: 火山ごとの位置・年齢・高さ */
  volcanoes: { cell: number; hotspot: number; ageMyr: number; amp: number; active: boolean }[];
}

// ============================================================
// Phase 2: 気候・海流・水文
// ============================================================

/** ケッペン気候区分（簡略 10 区分 + 海洋） */
export const Koppen = {
  Ocean: 0,
  /** 熱帯雨林気候 */
  Af: 1,
  /** サバナ気候 */
  Aw: 2,
  /** 砂漠気候 */
  BW: 3,
  /** ステップ気候 */
  BS: 4,
  /** 地中海性気候 */
  Cs: 5,
  /** 温暖湿潤気候 */
  Cfa: 6,
  /** 西岸海洋性気候 */
  Cfb: 7,
  /** 亜寒帯（冷帯）気候 */
  D: 8,
  /** ツンドラ気候 */
  ET: 9,
  /** 氷雪気候 */
  EF: 10,
} as const;
export type Koppen = (typeof Koppen)[keyof typeof Koppen];

export interface ClimateField {
  /** 年平均気温 [°C]（気温減率込み） */
  temperature: Float32Array;
  /** 海面高度換算の年平均気温 [°C]（高解像度描画で標高から再計算するため） */
  seaLevelTemp: Float32Array;
  /** 年較差（最暖月 − 最寒月）[°C] */
  amplitude: Float32Array;
  /** 年降水量 [mm] */
  precipitation: Float32Array;
  /** 大陸度 0（海洋性）〜1（大陸性） */
  continentality: Float32Array;
  /** 夏季乾燥度 0..1（地中海性） */
  summerDry: Float32Array;
  /** 夏半年に降る降水の割合 0..1（季節の大気循環からの推定。乾燥限界の補正に使う） */
  summerFrac: Float32Array;
  /** 卓越風（東向き・北向き成分, |v|≤1） */
  windU: Float32Array;
  windV: Float32Array;
  /** 表層海流（東向き・北向き成分） */
  currentU: Float32Array;
  currentV: Float32Array;
  /** 海面水温偏差 [°C]（暖流 +, 寒流 −） */
  sstAnomaly: Float32Array;
  koppen: Uint8Array;
  /** 降水の計算の診断値（降水を積算した反復での平均。説明に使い、分布には影響しない） */
  diag: ClimateDiagnostics;
}

export interface ClimateDiagnostics {
  /** 風上から届く水蒸気（モデル単位） */
  moistureUp: Float32Array;
  /** 降水率（水蒸気のうち雨になる割合 0..0.85: 収束帯・地形上昇・雨陰・寒流を反映） */
  rate: Float32Array;
  /** 飽和を超えた分の降水（モデル単位） */
  excess: Float32Array;
  /** 風上に寒流があって大気が安定した反復の割合 0..1（降水率 ×0.5） */
  coldStable: Float32Array;
  /** 風上 1 セルからの標高差 [m]（+ 上昇、− 下降） */
  liftM: Float32Array;
  /** 下降流（雨陰、降水率 ×0.45）を受ける */
  lee: Uint8Array;
  /** 全球の規格化と平滑化の前の降水（モデル単位）= 水蒸気 × 降水率 + 飽和超過分 */
  precipModel: Float32Array;
  /** 規格化の倍率: 降水 [mm] = 平滑化(precipModel × precipScale)。全球平均が 1000 mm × 大気水分量になる */
  precipScale: number;
}

export interface RiverSegment {
  id: number;
  system: number;
  /** 0 = 本流, 1 以上 = 支流 */
  order: number;
  /** 水源 → 合流点（または河口の海セル）までのセル index */
  cells: number[];
  /** 各セルの累積流量 [m³/s] */
  flux: number[];
}

/** 川の終点: 海・内陸湖・干上がった盆地（塩原） */
export type RiverTerminal = 'sea' | 'lake' | 'sink';

/**
 * 盆地（閉じた窪地）と、その水収支で決まる湖。
 * - overflow: 満水でも流入が蒸発を上回り、越流点から下流へ流れ出す湖
 * - closed: 流入と湖面の蒸発が釣り合う面積で止まる内陸湖（流出なし）
 * - dry: 流入が少なく湖にならない盆地（塩原・プラヤ）
 */
export interface LakeBasin {
  id: number;
  kind: 'overflow' | 'closed' | 'dry';
  /** 盆地（越流高度まで満たした湛水域）のセル */
  cells: number[];
  /** 地形上の越流点（盆地の中で湛水面が最も低いセル） */
  spill: number;
  /** 越流高度 [m] */
  spillLevel: number;
  /** 湖面（干上がった盆地は底）の標高 [m] */
  level: number;
  /** 内陸湖・塩原で流れが尽きるセル（越流湖は -1） */
  terminal: number;
  /** 盆地への流入（上流と盆地内の陸の流出の合計）[m³/s] */
  inflow: number;
  /**
   * 湖面が消費する水 [m³/s]: 湖にしたセルで、陸の流出の代わりに湖面の蒸発が差し引く量（部分セルを含む）。
   * 常に inflow = evaporation + outflow（未計上の余りはない）
   */
  evaporation: number;
  /** 越流量 [m³/s]（内陸湖・塩原は 0） */
  outflow: number;
  /** 水面の面積 [km²]（内陸湖は満たしきれない最後のセルの一部を含む） */
  lakeKm2: number;
  /** 満たしきれずに一部だけ水面になったセル（-1 = なし。越流湖はなし、塩原では湿った湖底） */
  partialCell: number;
  /** そのセルのうち水面の割合 0..1 */
  partialFrac: number;
  /** 第 2 段（実際の流向）で独立に集計した盆地への流入 [m³/s]。inflow と一致するはず */
  inflowCheck: number;
  /** 深さ LAKE_MIN_DEPTH 超の部分が満水のときの面積 [km²] */
  fullKm2: number;
  maxDepth: number;
}

export interface RiverSystem {
  id: number;
  /** 河口（海に注ぐ陸セル） */
  mouth: number;
  /** 河口の先の海セル */
  outlet: number;
  continent: number;
  /** 本流の長さ [セル] */
  length: number;
  /** 河口流量 [m³/s] */
  mouthFlux: number;
  /** 終点の種別（海・内陸湖・塩原） */
  terminal: RiverTerminal;
  /** 終点の盆地（海なら -1） */
  basin: number;
  segments: number[];
}

export interface HydrologyField {
  /** 湛水後の水面高 [m]（D8 用, 海は元の標高） */
  filled: Float64Array;
  /** 実際の流下先セル（海セルと、内陸湖・塩原の終点は -1） */
  flowTo: Int32Array;
  /** 地形上の流下先（窪地を越流高度まで満たした湛水面での D8） */
  flowToTopo: Int32Array;
  /** 陸セルの上流 → 下流の順（flowTo のトポロジカル順序） */
  order: Int32Array;
  /** 盆地と湖の水収支 */
  basins: LakeBasin[];
  /** セル → 盆地 id（-1 = 盆地外） */
  basinOf: Int32Array;
  /** セル → 水が最終的に行き着く陸セル（海への河口、または内陸湖・塩原の終点） */
  drainEnd: Int32Array;
  /** 累積流量 [m³/s] */
  flux: Float32Array;
  /** 湖（窪地の湛水域） */
  lake: Uint8Array;
  /** 陸塊（大陸・島）ID（海は -1） */
  continentId: Int32Array;
  /** 河川として描画する累積流量の閾値（陸地セル上位 1.5〜2.0%） */
  riverThreshold: number;
  maxFlux: number;
  rivers: RiverSegment[];
  systems: RiverSystem[];
}
