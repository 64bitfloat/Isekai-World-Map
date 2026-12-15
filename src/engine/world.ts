// 世界生成パイプライン（Phase 1: プレート → 地殻 → 標高）
import {
  DEFAULT_PARAMS,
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
import { getGrid } from './sphere';

export const DEEP_TIME_STEP_MYR = 50;
/** これ未満のセル数の閉塞水域は内陸低地として埋める（≒ 300万 km² 未満） */
export const MIN_INLAND_SEA_CELLS = 160;

function terrainNoise(seed: string): Noise3D {
  return new Noise3D(new Rng(seed).fork('terrain'));
}

export function generateWorld(input: Partial<WorldParams> = {}): World {
  const params: WorldParams = { ...DEFAULT_PARAMS, ...input };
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
  const bake = (world.params.terrainVersion ?? 1) === 2 ? 0.18 : 0.3;
  for (let i = 0; i < N; i++) orogeny[i] = world.orogeny[i] + bake * Math.max(0, tectOld[i]);

  // 2) 剛体回転で移流
  const adv = advectPlates(
    grid,
    world.plates,
    world.plateId,
    [world.crust, world.baseHeight, orogeny],
    0,
    dtMyr,
  );
  const [crust, baseHeight, oro] = adv.fields;

  // 3) 衝突造山・新生海洋地殻・侵食
  for (let i = 0; i < N; i++) {
    if (adv.newCrust[i]) {
      const x = grid.vx[i], y = grid.vy[i], z = grid.vz[i];
      crust[i] = 0;
      oro[i] = 0;
      baseHeight[i] = 0.3 + 0.05 * noise.fbm(x * 4 + world.ageMyr, y * 4, z * 4, 4);
    }
    if (adv.collision[i] > 0) oro[i] += 0.1 * adv.collision[i];
    oro[i] *= 0.5; // 侵食
  }

  // 3b) 地形モデル 2: 大陸がプレートをまたぐので、大陸どうしの収束で大陸地殻が重なって消える。
  //     実際の衝突では地殻は厚くなって残り、縁辺には付加体や弧が付け加わるので、失った量を大陸の縁に付け加える
  if ((world.params.terrainVersion ?? 1) === 2) accreteLostCrust(world.crust, crust, baseHeight);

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
  // 地史モード: 初期の高度換算を固定し、海水の体積から海面を求める
  composeHeight(next, noise, true);
  calibrate(next, 'volume');
  return next;
}

/**
 * 大陸地殻の総量を保つ: 減った分を、大陸の縁の浅い海（大陸棚・弧）から順に大陸地殻へ変える。
 * 縁を 1 周ずつ広げるので、付け加わる場所は大陸の輪郭に沿う
 */
function accreteLostCrust(before: Float32Array, crust: Float32Array, baseHeight: Float32Array): void {
  const grid = getGrid();
  const N = grid.N;
  const A = grid.area;
  // 大陸地殻（地殻率 0.5 以上）の面積を保つ
  let a0 = 0, a1 = 0;
  for (let i = 0; i < N; i++) {
    if (before[i] >= 0.5) a0 += A[i];
    if (crust[i] >= 0.5) a1 += A[i];
  }
  let deficit = a0 - a1;
  if (deficit <= 0) return;
  // 付け加えた縁は、大陸の低地と同じ高さにする（付加体・弧は海面付近の低地になる）
  const contBase: number[] = [];
  for (let i = 0; i < N; i++) if (crust[i] >= 0.5) contBase.push(baseHeight[i]);
  contBase.sort((a, b) => a - b);
  // 縁ごとに大陸の高さの分布の下側（10〜40 パーセンタイル）から選ぶ: 一部は大陸棚、一部は海岸の低地になる
  const baseAt = (i: number) => {
    const u = ((Math.imul(i, 2654435761) >>> 0) % 1000) / 1000;
    return contBase[Math.floor(contBase.length * (0.04 + 0.2 * u))] ?? 0.55;
  };
  const nb = new Int32Array(8);
  for (let ring = 0; ring < 6 && deficit > 0; ring++) {
    const margin: number[] = [];
    for (let i = 0; i < N; i++) {
      if (crust[i] >= 0.5) continue;
      const k = grid.neighbors8(i, nb);
      for (let n = 0; n < k; n++) {
        if (crust[nb[n]] >= 0.5) {
          margin.push(i);
          break;
        }
      }
    }
    if (margin.length === 0) break;
    margin.sort((a, b) => baseHeight[b] - baseHeight[a]);
    for (const i of margin) {
      if (deficit <= 0) break;
      deficit -= A[i];
      baseHeight[i] = Math.max(baseHeight[i], baseAt(i));
      crust[i] = Math.max(crust[i], 0.6);
    }
  }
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
