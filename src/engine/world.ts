// 世界生成パイプライン（Phase 1: プレート → 地殻 → 標高）
import {
  DEFAULT_DRIFT_MYR,
  DEFAULT_PARAMS,
  DRIFT_MYR_RANGE,
  type ClimateField,
  type HydrologyField,
  type World,
  type WorldParams,
} from '../types/world';
import { computeClimateAndHydrology } from './hydrology';
import { computeEcology, emptyEcology } from './ecology';
import { applyManaCrystals, computeResources, emptyResources } from './resources';
import { computeMana, emptyMana } from './mana';
import { applyMonsterPressure, computeMonsters, emptyMonsters } from './monsters';
import {
  calibrateRelief,
  calibrateSeaLevel,
  oceanVolume,
  seaLevelForVolume,
  computeHypsometryStats,
  computeIce,
  fillClosedBasins,
  heightToElevation,
  iceLatitudeFor,
  initCrustAndBase,
  normalize01,
  tectonicUplift,
} from './elevation';
import { Noise3D } from './noise';
import { advectPlates, assignSubductionRoles, computeBoundaries, computePlateAreas, generatePlates } from './plates';
import { Rng } from './random';
import { getGrid, sphereBlur } from './sphere';
import { accreteLostCrust, BREAKUP_V3, BREAKUP_V4, buildSupercontinent, clampDrift, distanceFrom, seedDriftMyr, supercontinentMetrics, type SupercontinentResult } from './supercontinent';
import { computeSecondary } from './landforms';

export const DEEP_TIME_STEP_MYR = 50;

/**
 * 地史（advanceDeepTime）の版ごとの扱い（次の作業 7 周目、仮置き。docs/fix-report.md）。
 * collisionGain: 移流で重なった（収束した）セルに足す衝突の造山の係数。版 1・2 は従来どおり 0.1。
 *   版 3 は 0: 版 3 の地史は現在のプレート（再編後）をそのまま動かし続けるので、収束帯の山（大陸衝突・陸弧・弧状列島）は
 *   次の段のテクトニクス隆起（今の境界から計算）と、移動した後の古い山として運ぶ焼き込み（bake × 隆起）ですでに表している。
 *   衝突の造山を足すと同じ収束帯の山を二重に数え、地史を進めるたびに高地が積み上がる（terra-42 の +100 Myr で 1500 m 以上の陸 6.7% → 15.2%）。
 *   生成時の 0.05 × 衝突（分裂中の衝突帯）は、再編で消えた分裂中の境界の山を残すためのもので、地史の段とは役割が違う（変えない）。
 *   各段の真の極移動の近似は試したが入れていない（地球全体の回転で高さの場を写すと、最近傍では列ごとの段差、補間では海岸線の変化で陸が減る。fix-report 7 周目）
 */
export const DEEP_TIME = {
  collisionGain: { v1: 0.1, v3: 0 },
};
/** これ未満のセル数の閉塞水域は内陸低地として埋める（≒ 300万 km² 未満） */
export const MIN_INLAND_SEA_CELLS = 160;

function terrainNoise(seed: string): Noise3D {
  return new Noise3D(new Rng(seed).fork('terrain'));
}

/** 分裂時間 [Myr]。地形モデル 4 はシードから決まる。3 は指定の値（未設定・範囲外は既定値・範囲の端） */
export function driftMyrOf(params: Partial<WorldParams>): number {
  if (params.terrainVersion === 4) return seedDriftMyr(params.seed ?? DEFAULT_PARAMS.seed);
  return clampDrift(params.driftMyr, DEFAULT_DRIFT_MYR, DRIFT_MYR_RANGE);
}

export function generateWorld(input: Partial<WorldParams> = {}): World {
  const params: WorldParams = { ...DEFAULT_PARAMS, ...input };
  if ((params.terrainVersion ?? 1) >= 3) return generateWorldV3(params);
  const grid = getGrid();
  const rng = new Rng(params.seed);
  const noise = terrainNoise(params.seed);
  const { plates, plateId } = generatePlates(
    grid,
    rng.fork('plates'),
    new Noise3D(rng.fork('warp')),
    params.plateCount,
  );
  const boundary = computeBoundaries(grid, plates, plateId);
  const { crust, baseHeight } = initCrustAndBase(grid, plates, plateId, boundary, noise, params.terrainVersion ?? 1, rng.fork('cratons'));
  assignSubductionRoles(boundary, plates, plateId, crust);
  const N = grid.N;
  const world: World = {
    width: grid.W,
    height: grid.H,
    params,
    ageMyr: 0,
    calibMode: 'quantile',
    plates,
    plateId,
    crust,
    baseHeight,
    orogeny: new Float32Array(N),
    boundary,
    heightRaw: new Float32Array(N),
    heightNorm: new Float32Array(N),
    seaLevel: 0.5,
    relief: { dh: [0.1, 0.2, 0.3, 0.4], t: [0.23, 0.33, 0.5, 1], odh: [0.1, 0.5], depth: [200, 6000] },
    waterVolume: 0,
    heightScale: [0, 1],
    elevation: new Float32Array(N),
    ice: new Float32Array(N),
    iceLatitude: 70,
    stats: computeHypsometryStats(new Float32Array(N), grid.area),
    climate: emptyClimate(N),
    hydrology: emptyHydrology(N),
    ecology: emptyEcology(N),
    resources: emptyResources(N),
    mana: emptyMana(N),
    monsters: emptyMonsters(N),
  };
  composeHeight(world, noise);
  calibrate(world);
  return world;
}

/** 世界の骨組み（地形以外は空。composeHeight → calibrate で埋める） */
function shellWorld(params: WorldParams, parts: Pick<World, 'plates' | 'plateId' | 'crust' | 'baseHeight' | 'orogeny' | 'boundary'>): World {
  const N = getGrid().N;
  return {
    width: getGrid().W,
    height: getGrid().H,
    params,
    ageMyr: 0,
    calibMode: 'quantile',
    ...parts,
    heightRaw: new Float32Array(N),
    heightNorm: new Float32Array(N),
    seaLevel: 0.5,
    relief: { dh: [0.1, 0.2, 0.3, 0.4], t: [0.23, 0.33, 0.5, 1], odh: [0.1, 0.5], depth: [200, 6000] },
    waterVolume: 0,
    heightScale: [0, 1],
    elevation: new Float32Array(N),
    ice: new Float32Array(N),
    iceLatitude: 70,
    stats: computeHypsometryStats(new Float32Array(N), getGrid().area),
    climate: emptyClimate(N),
    hydrology: emptyHydrology(N),
    ecology: emptyEcology(N),
    resources: emptyResources(N),
    mana: emptyMana(N),
    monsters: emptyMonsters(N),
  };
}

/**
 * 地形モデル 3・4: 超大陸の初期条件から driftMyr 後の大陸配置（supercontinent.ts）→ 基盤（地形モデル 2 と同じ式）
 * → テクトニクス隆起 + 成因タグ付きの二次地形（landforms.ts）→ 校正
 */
function generateWorldV3(input: WorldParams): World {
  const params: WorldParams = { ...input, driftMyr: driftMyrOf(input) };
  const grid = getGrid();
  const noise = terrainNoise(params.seed);
  const v4 = params.terrainVersion === 4;
  const rule = v4 ? BREAKUP_V4 : BREAKUP_V3;
  const attempt = (from: number) => buildSupercontinent(params.seed, grid, noise, params.plateCount, params.driftMyr!, rule, from);
  let sc = attempt(0);
  let world = terrainV3(params, sc, noise);
  // 地形モデル 4: 海面を決めた後の陸でも分裂済みの条件を満たすまで、次の試行へ進む（浅い海で陸が続くと、大陸地殻は分かれていても地図では 1 つに見える）。
  // 上限まで満たさなければ、陸の最大の割合が最も小さいものを採る。海洋面積の指定で大陸の配置まで変わらないように、既定の海洋面積（7 割）の陸で判定する
  if (v4) {
    const { minMasses, largestMax } = rule.criteria;
    let best: World | null = null;
    for (;;) {
      const m = supercontinentMetrics(grid, standardLand(world));
      const ok = m.masses >= minMasses && m.largestShare <= largestMax;
      const p = world.paleo!;
      p.land = { masses: m.masses, largestShare: m.largestShare };
      p.metrics = { ...p.metrics, passed: p.metrics.passed && ok };
      if (!best || p.metrics.passed || m.largestShare < best.paleo!.land!.largestShare) best = world;
      if (p.metrics.passed || !sc.metrics.passed || sc.attempt + 1 >= rule.maxAttempts) break;
      sc = attempt(sc.attempt + 1);
      world = terrainV3(params, sc, noise);
    }
    world = best;
  }
  computeDerived(world);
  return world;
}

/** 既定の海洋面積での陸（海面より高いセル）= 1。氷床の厚さは海面下を陸に変えないので、既定の海洋面積の世界では標高 0 m 以上と同じ */
function standardLand(world: World): Float32Array {
  let w = world;
  if (world.params.oceanFraction !== DEFAULT_PARAMS.oceanFraction) {
    w = { ...world, params: { ...world.params, oceanFraction: DEFAULT_PARAMS.oceanFraction } };
    calibrateTerrain(w, 'quantile');
  }
  return Float32Array.from(w.heightNorm, (h) => (h >= w.seaLevel ? 1 : 0));
}

/** 分裂後の大陸配置から、基盤・隆起・海面までを決める（標高より先の気候などは computeDerived） */
function terrainV3(params: WorldParams, sc: SupercontinentResult, noise: Noise3D): World {
  const grid = getGrid();
  const N = grid.N;
  const { plates, plateId, crust } = sc;
  const boundary = computeBoundaries(grid, plates, plateId);
  assignSubductionRoles(boundary, plates, plateId, crust);
  // 基盤の高さは地形モデル 1・2 と同じ式（大陸地殻は高く、ノイズで起伏）
  const baseHeight = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const x = grid.vx[i], y = grid.vy[i], z = grid.vz[i];
    baseHeight[i] =
      0.3 +
      0.27 * crust[i] +
      0.085 * noise.fbm(x * 2.6 - 7.7, y * 2.6 + 2.2, z * 2.6 + 9.1, 5) +
      0.035 * noise.fbm(x * 7.5 + 3.3, y * 7.5 - 8.8, z * 7.5, 3);
  }
  // 分裂中の大陸どうしの衝突（若い衝突帯）は、地史モードと同じく造山量として焼き込む
  const orogeny = new Float32Array(N);
  for (let i = 0; i < N; i++) orogeny[i] = 0.05 * sc.collision[i];
  const world = shellWorld(params, { plates, plateId, crust, baseHeight, orogeny: sphereBlurField(orogeny), boundary });
  world.paleo = {
    suture: sc.suture, cratonEdge: sc.cratonEdge, riftKm: sc.riftKm, center: sc.center,
    replay: sc.replay, attempt: sc.attempt, metrics: sc.metrics, polarWanderDeg: sc.polarWanderDeg,
  };
  composeHeight(world, noise);
  calibrateTerrain(world, 'quantile');
  return world;
}

function sphereBlurField(f: Float32Array): Float32Array {
  return sphereBlur(f, getGrid(), 1, 1);
}

function emptyClimate(N: number): ClimateField {
  const f = () => new Float32Array(N);
  return {
    temperature: f(), seaLevelTemp: f(), amplitude: f(), precipitation: f(), continentality: f(),
    summerDry: f(), summerFrac: f(), windU: f(), windV: f(), currentU: f(), currentV: f(), sstAnomaly: f(),
    koppen: new Uint8Array(N),
    diag: { moistureUp: f(), rate: f(), excess: f(), coldStable: f(), liftM: f(), lee: new Uint8Array(N), precipModel: f(), precipScale: 1 },
  };
}

function emptyHydrology(N: number): HydrologyField {
  return {
    filled: new Float64Array(N), flowTo: new Int32Array(N).fill(-1), flowToTopo: new Int32Array(N).fill(-1), order: new Int32Array(0),
    basins: [], basinOf: new Int32Array(N).fill(-1), drainEnd: new Int32Array(N).fill(-1), flux: new Float32Array(N),
    lake: new Uint8Array(N), continentId: new Int32Array(N).fill(-1), riverThreshold: 1, maxFlux: 1,
    rivers: [], systems: [],
  };
}

/**
 * baseHeight + orogeny + テクトニクス隆起 → 正規化高度。
 * 生成時は [0, 1] に正規化し、その換算を heightScale に保存する。
 * 地史モード（fixedScale）では初期の換算を使い続ける（局地的な造山で全球の高度が変わらないように）。
 */
function composeHeight(world: World, noise: Noise3D, fixedScale = false): void {
  const grid = getGrid();
  const tect = tectonicUplift(grid, world.plates, world.plateId, world.crust, world.boundary, noise, world.params.terrainVersion ?? 1);
  const h = new Float32Array(grid.N);
  for (let i = 0; i < grid.N; i++) h[i] = world.baseHeight[i] + world.orogeny[i] + tect[i];
  // 地形モデル 3: 成因タグ付きの二次地形を足す（最終標高 = 基盤 + テクトニクス隆起 + 二次隆起 → 校正）
  const sec = computeSecondary(world, noise, tect);
  if (sec) {
    world.secondary = sec;
    for (let i = 0; i < grid.N; i++) h[i] += sec.uplift[i];
  }
  if (fixedScale) {
    const [mn, mx] = world.heightScale;
    const r = mx - mn || 1;
    for (let i = 0; i < h.length; i++) h[i] = (h[i] - mn) / r;
  } else {
    let mn = Infinity, mx = -Infinity;
    for (let i = 0; i < h.length; i++) {
      if (h[i] < mn) mn = h[i];
      if (h[i] > mx) mx = h[i];
    }
    world.heightScale = [mn, mx];
    normalize01(h);
  }
  world.heightRaw = h;
  world.heightNorm = h;
}

/**
 * 海面水準・高度換算・氷床・標高を再計算する。
 * - 'quantile'（生成・パラメータ変更）: 海洋面積を目標比率に、陸と海の高度分布を地球型の分位点に合わせ、
 *   そのときの海水の体積を保存する
 * - 'volume'（地史モード）: 高度換算を固定し、保存した海水の体積から海面を決める。
 *   海の広さ・陸の高さは造山と海盆の変化の結果として変わる
 */
function calibrate(world: World, mode: 'quantile' | 'volume' = 'quantile'): void {
  calibrateTerrain(world, mode);
  computeDerived(world);
}

/** 海面・高度換算・高度の正規化を決める */
function calibrateTerrain(world: World, mode: 'quantile' | 'volume'): void {
  const grid = getGrid();
  const p = world.params;
  world.calibMode = mode;
  const solve = (h: Float32Array) =>
    mode === 'volume' ? seaLevelForVolume(h, grid.area, world.relief, world.waterVolume) : calibrateSeaLevel(h, grid.area, p.oceanFraction);
  // 閉塞窪地の埋め立てと海面の決定を交互に反復して収束させる
  let h = world.heightRaw;
  let hs = solve(h);
  for (let it = 0; it < 4; it++) {
    h = fillClosedBasins(grid, world.heightRaw, hs, MIN_INLAND_SEA_CELLS);
    hs = solve(h);
  }
  h = fillClosedBasins(grid, world.heightRaw, hs, MIN_INLAND_SEA_CELLS);
  world.heightNorm = h;
  world.seaLevel = hs;
  if (mode === 'quantile') {
    world.relief = calibrateRelief(world.heightNorm, grid.area, world.seaLevel);
    world.waterVolume = oceanVolume(world.heightNorm, grid.area, world.seaLevel, world.relief);
  }
}

/** 標高と、それに依存するすべて（氷床・気候・水文・生態・資源・マナ・魔物）を計算する */
function computeDerived(world: World): void {
  const grid = getGrid();
  const p = world.params;
  world.iceLatitude = iceLatitudeFor(p.globalTemperature);
  world.ice = computeIce(grid, world.heightNorm, world.seaLevel, world.iceLatitude);
  const e = new Float32Array(grid.N);
  for (let i = 0; i < grid.N; i++) {
    e[i] = heightToElevation(world.heightNorm[i], world.seaLevel, world.relief) + world.ice[i];
  }
  world.elevation = e;
  // Phase 2: 気候・海流・水文（標高・海面・気温・水分量に依存）
  Object.assign(world, computeClimateAndHydrology(world));
  // Phase 3A: 生態・土壌・収容力 → 天然資源
  world.ecology = computeEcology(world);
  world.resources = computeResources(world, world.ecology);
  // Phase 3B: マナ（発生 → 地脈 → 風と雨 → 川 → 結晶化・生物吸収）→ 魔物 → 人口収容力
  world.mana = computeMana(world, world.ecology);
  applyManaCrystals(world, world.resources, world.mana.crystal);
  world.monsters = computeMonsters(world, world.ecology, world.mana);
  applyMonsterPressure(world.ecology, world.monsters);
  world.stats = computeHypsometryStats(world.elevation, grid.area);
}

/** 海面水準・気温など「地形を作り直さない」パラメータ変更（ディープタイム状態を保持） */
export function recalibrateWorld(world: World, params: Partial<WorldParams>): World {
  const next: World = { ...world, params: { ...world.params, ...params } };
  const grid = getGrid();
  if (next.params.oceanFraction !== world.params.oceanFraction) {
    if (world.calibMode === 'volume') {
      // 地史モードで海の広さを指定した: 高度換算と高度の正規化は地史の値のまま、海面だけを決め直し、
      // そのときの海水の体積を新しい保存量とする
      let h = world.heightRaw;
      let hs = calibrateSeaLevel(h, grid.area, next.params.oceanFraction);
      for (let it = 0; it < 4; it++) {
        h = fillClosedBasins(grid, world.heightRaw, hs, MIN_INLAND_SEA_CELLS);
        hs = calibrateSeaLevel(h, grid.area, next.params.oceanFraction);
      }
      next.heightNorm = fillClosedBasins(grid, world.heightRaw, hs, MIN_INLAND_SEA_CELLS);
      next.seaLevel = hs;
      next.waterVolume = oceanVolume(next.heightNorm, grid.area, hs, world.relief);
      next.calibMode = 'volume';
    } else {
      calibrateTerrain(next, 'quantile');
    }
  }
  // 気温・水分量・マナ量などの変更では、海面・高度換算・海水の体積は変えない（地史の状態を保つ）
  computeDerived(next);
  return next;
}

/** ディープタイム: +dt Myr のプレート剛体回転を適用（ウィルソン・サイクル） */
export function advanceDeepTime(world: World, dtMyr = DEEP_TIME_STEP_MYR): World {
  const grid = getGrid();
  const N = grid.N;
  const noise = terrainNoise(world.params.seed);
  const rng = new Rng(world.params.seed).fork(`deep-${world.ageMyr}`);

  // 1) 現在の山脈を地殻に焼き込み（プレートと共に運ばれる）
  const tectOld = tectonicUplift(grid, world.plates, world.plateId, world.crust, world.boundary, noise, world.params.terrainVersion ?? 1);
  const orogeny = new Float32Array(N);
  // v2 は大陸の内側にも衝突帯があるので、焼き込む割合を下げて高地が積み上がりすぎないようにする
  const bake = (world.params.terrainVersion ?? 1) >= 2 ? 0.18 : 0.3;
  for (let i = 0; i < N; i++) orogeny[i] = world.orogeny[i] + bake * Math.max(0, tectOld[i]);

  // 2) 剛体回転で移流
  // 地形モデル 3: 古い構造（縫合帯・大陸核の縁）もプレートと共に運ぶ
  const paleo = world.paleo;
  const adv = advectPlates(
    grid,
    world.plates,
    world.plateId,
    paleo ? [world.crust, world.baseHeight, orogeny, paleo.suture, paleo.cratonEdge, paleo.riftKm] : [world.crust, world.baseHeight, orogeny],
    0,
    dtMyr,
  );
  const [crust, baseHeight, oro] = adv.fields;

  // 3) 衝突造山・新生海洋地殻・侵食（衝突造山の係数は版 3 で 0。DEEP_TIME の説明）
  const v3 = (world.params.terrainVersion ?? 1) >= 3;
  const collisionGain = v3 ? DEEP_TIME.collisionGain.v3 : DEEP_TIME.collisionGain.v1;
  for (let i = 0; i < N; i++) {
    if (adv.newCrust[i]) {
      const x = grid.vx[i], y = grid.vy[i], z = grid.vz[i];
      crust[i] = 0;
      oro[i] = 0;
      baseHeight[i] = 0.3 + 0.05 * noise.fbm(x * 4 + world.ageMyr, y * 4, z * 4, 4);
    }
    if (adv.collision[i] > 0 && collisionGain > 0) oro[i] += collisionGain * adv.collision[i];
    oro[i] *= 0.5; // 侵食
  }

  // 3b) 地形モデル 2: 大陸がプレートをまたぐので、大陸どうしの収束で大陸地殻が重なって消える。
  //     実際の衝突では地殻は厚くなって残り、縁辺には付加体や弧が付け加わるので、失った量を大陸の縁に付け加える
  if ((world.params.terrainVersion ?? 1) >= 2) accreteLostCrust(grid, world.crust, crust, baseHeight);

  // 4) オイラー極の揺らぎ（プレート運動の再編）
  const plates = world.plates.map((p) => {
    const [ax, ay, az] = p.eulerPole;
    const j = rng.unitVector();
    const nx = ax + 0.25 * j[0], ny = ay + 0.25 * j[1], nz = az + 0.25 * j[2];
    const l = Math.hypot(nx, ny, nz);
    return { ...p, eulerPole: [nx / l, ny / l, nz / l] as [number, number, number] };
  });
  computePlateAreas(grid, plates, adv.plateId);

  const boundary = computeBoundaries(grid, plates, adv.plateId);
  assignSubductionRoles(boundary, plates, adv.plateId, crust);
  const next: World = {
    ...world,
    ageMyr: world.ageMyr + dtMyr,
    plates,
    plateId: adv.plateId,
    crust,
    baseHeight,
    orogeny: oro,
    boundary,
  };
  if (paleo) {
    // 新しく開いた海洋地殻からの距離を、分裂で開いた海からの距離と合わせて更新する（裂けた大陸縁のリフトの肩）
    const fresh = distanceFrom(grid, (i) => adv.newCrust[i] === 1, 1500);
    const moved = adv.fields[5];
    const riftKm = new Float32Array(N);
    for (let i = 0; i < N; i++) riftKm[i] = adv.newCrust[i] ? 0 : Math.min(fresh[i], moved[i]);
    next.paleo = { ...paleo, suture: adv.fields[3], cratonEdge: adv.fields[4], riftKm };
  }
  // 地史モード: 初期の高度換算を固定し、海水の体積から海面を求める
  composeHeight(next, noise, true);
  calibrate(next, 'volume');
  return next;
}

export interface CellInfo {
  index: number;
  gx: number;
  gy: number;
  lat: number;
  lon: number;
  elevation: number;
  plateId: number;
}

export function cellInfo(world: World, gx: number, gy: number): CellInfo {
  const grid = getGrid();
  const x = ((Math.floor(gx) % grid.W) + grid.W) % grid.W;
  const y = Math.max(0, Math.min(grid.H - 1, Math.floor(gy)));
  const i = y * grid.W + x;
  return {
    index: i,
    gx: x,
    gy: y,
    lat: grid.latDeg(i),
    lon: grid.lonDeg(i),
    elevation: world.elevation[i],
    plateId: world.plateId[i],
  };
}
