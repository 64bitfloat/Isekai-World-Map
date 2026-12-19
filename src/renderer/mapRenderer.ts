// 高解像度レンダラー
//  - 計算グリッド（256×128）と描画解像度（既定 2048×1024）を分離
//  - バイリニア補間（東西周期）+ 高周波 fBM（球面サンプリング）で滑らかな海岸線
//  - 北西光源の陰影起伏をキャッシュし、レイヤーごとに配色
//  - fillRect によるセル描画は一切行わない
import { BoundaryType, Koppen, type World } from '../types/world';
import { heightToElevation } from '../engine/elevation';
import { KOPPEN_INFO, LAPSE_RATE, aridityThreshold, classifyKoppen } from '../engine/climate';
import { Noise3D } from '../engine/noise';
import { Rng } from '../engine/random';
import { smoothstep } from '../engine/sphere';
import { computeHillshade } from './hillshade';
import { riverValleyField } from './riverRenderer';

export const RENDER_W = 2048;
export const RENDER_H = 1024;

export type LayerId =
  | 'atlas'
  | 'parchment'
  | 'tectonic'
  | 'climate'
  | 'hydrology'
  | 'currents'
  | 'arcane'
  | 'political';

export interface HiResTerrain {
  W: number;
  H: number;
  /** 描画範囲（全球画像なら fullRegion） */
  region: RenderRegion;
  /** 正規化高度（ディテール込み） */
  height: Float32Array;
  /** 標高 [m] */
  elevation: Float32Array;
  /** 陰影（平坦 = 1） */
  shade: Float32Array;
  /** 高周波ディテール（-1..1 程度、テクスチャにも流用） */
  detail: Float32Array;
  /** 湖（窪地の湛水域） */
  lake: Uint8Array;
  /** 画素ごとのケッペン区分（補間した気温・降水量 + 高解像度標高の気温減率で分類） */
  koppen: Uint8Array;
  /** 海面高度換算気温 [°C]（補間） */
  seaLevelTemp: Float32Array;
  /** 年平均気温 [°C]（気温減率込み） */
  temperature: Float32Array;
  /** 年降水量 [mm]（補間） */
  precipitation: Float32Array;
  /** 海面水温偏差 [°C]（補間） */
  sstAnomaly: Float32Array;
  /** 乾燥度指数 = 年降水量 / 乾燥限界（<1 で乾燥気候） */
  aridity: Float32Array;
  /** 最暖月気温 [°C] */
  tWarm: Float32Array;
}

// ---------------------------------------------------------------- render region
/**
 * 描画範囲: 仮想的な全球画像（totalW × totalH, 正距円筒）の一部を切り出す。
 * ズーム時は totalW を画面の拡大率に合わせて大きくし、表示範囲だけを描き直す。
 * x0 は東西周期（範囲外でも折り返す）、y は極でクランプ。
 */
export interface RenderRegion {
  totalW: number;
  totalH: number;
  x0: number;
  y0: number;
  w: number;
  h: number;
}

export const fullRegion = (W = RENDER_W, H = RENDER_H): RenderRegion => ({ totalW: W, totalH: H, x0: 0, y0: 0, w: W, h: H });
const isFull = (r: RenderRegion) => r.x0 === 0 && r.y0 === 0 && r.w === r.totalW && r.h === r.totalH;

/** 画素 → 緯度経度 [rad] */
const pixelLon = (r: RenderRegion, px: number) => ((r.x0 + px + 0.5) / r.totalW) * Math.PI * 2 - Math.PI;
const pixelLat = (r: RenderRegion, py: number) => {
  const v = Math.min(1, Math.max(0, (r.y0 + py + 0.5) / r.totalH));
  return (0.5 - v) * Math.PI;
};

// ---------------------------------------------------------------- detail noise
/** 全球 2048px でのオクターブ数（ズームで増やす高周波オクターブの基準） */
const BASE_OCTAVES = 4;
const DETAIL_FREQ = 18;
const DETAIL_LAC = 2.1;
const DETAIL_GAIN = 0.55;
/** 追加オクターブの減衰（やや強めに残してフラクタルな海岸線・山ひだを出す） */
const EXTRA_GAIN = 0.68;

/** 仮想全球幅に対して、画素で解像できる最高オクターブまでのオクターブ数 */
export function detailOctaves(totalW: number): number {
  const k = Math.log(totalW / 340) / Math.log(DETAIL_LAC);
  return Math.max(BASE_OCTAVES, Math.min(9, Math.ceil(k) + 1));
}

const detailCache = new Map<string, Float32Array>();

/**
 * シードごとの高周波 fBM（球面サンプリング → 東西の継ぎ目なし）。
 * 低次 4 オクターブは全ズームで共通、拡大率に応じて高次オクターブを足す
 * （ズームを切り替えても海岸線が跳ばず、拡大するほど細部が現れる）。
 */
export function detailNoiseRegion(seed: string, r: RenderRegion): Float32Array {
  const full = isFull(r);
  const key = `${seed}|${r.totalW}x${r.totalH}`;
  if (full) {
    const hit = detailCache.get(key);
    if (hit) return hit;
  }
  const n = new Noise3D(new Rng(seed).fork('detail'));
  const oct = detailOctaves(r.totalW);
  const amps: number[] = [];
  const freqs: number[] = [];
  let a = 1, f = DETAIL_FREQ, norm = 0;
  for (let o = 0; o < oct; o++) {
    amps.push(a);
    freqs.push(f);
    if (o < BASE_OCTAVES) norm += a;
    a *= o < BASE_OCTAVES - 1 ? DETAIL_GAIN : EXTRA_GAIN;
    f *= DETAIL_LAC;
  }
  for (let o = 0; o < oct; o++) amps[o] /= norm;
  const { w, h } = r;
  const out = new Float32Array(w * h);
  const cosLon = new Float64Array(w);
  const sinLon = new Float64Array(w);
  for (let x = 0; x < w; x++) {
    const lon = pixelLon(r, x);
    cosLon[x] = Math.cos(lon);
    sinLon[x] = Math.sin(lon);
  }
  for (let y = 0; y < h; y++) {
    const lat = pixelLat(r, y);
    const cl = Math.cos(lat);
    const z = Math.sin(lat);
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const px = cl * cosLon[x], py = cl * sinLon[x];
      let v = 0;
      for (let o = 0; o < oct; o++) v += amps[o] * n.noise(px * freqs[o], py * freqs[o], z * freqs[o]);
      out[row + x] = v;
    }
  }
  if (full) {
    if (detailCache.size > 4) detailCache.delete(detailCache.keys().next().value as string);
    detailCache.set(key, out);
  }
  return out;
}

/** 互換: 全球画像のディテール */
export const detailNoise = (seed: string, W: number, H: number) => detailNoiseRegion(seed, fullRegion(W, H));

// ---------------------------------------------------------------- sampling
/** 描画画素 → グリッド座標（東西周期 / 南北クランプは呼び出し側） */
const gridX = (r: RenderRegion, gridW: number, px: number) => ((r.x0 + px + 0.5) * gridW) / r.totalW - 0.5;
const gridY = (r: RenderRegion, gridH: number, py: number) => ((r.y0 + py + 0.5) * gridH) / r.totalH - 0.5;
const wrapI = (i: number, n: number) => ((i % n) + n) % n;

/** グリッド場をバイリニア補間（東西周期, 南北クランプ） */
export function sampleBilinear(field: ArrayLike<number>, gridW: number, gridH: number, r: RenderRegion): Float32Array {
  const { w, h } = r;
  const out = new Float32Array(w * h);
  const x0 = new Int32Array(w), x1 = new Int32Array(w), fx = new Float32Array(w);
  for (let px = 0; px < w; px++) {
    const g = gridX(r, gridW, px);
    const f = Math.floor(g);
    x0[px] = wrapI(f, gridW);
    x1[px] = wrapI(f + 1, gridW);
    fx[px] = g - f;
  }
  for (let py = 0; py < h; py++) {
    const g = Math.min(gridH - 1, Math.max(0, gridY(r, gridH, py)));
    const y0 = Math.min(gridH - 1, Math.floor(g));
    const y1 = Math.min(gridH - 1, y0 + 1);
    const fy = g - y0;
    const r0 = y0 * gridW, r1 = y1 * gridW, row = py * w;
    for (let px = 0; px < w; px++) {
      const a = x0[px], b = x1[px], t = fx[px];
      const top = field[r0 + a] + (field[r0 + b] - field[r0 + a]) * t;
      const bot = field[r1 + a] + (field[r1 + b] - field[r1 + a]) * t;
      out[row + px] = top + (bot - top) * fy;
    }
  }
  return out;
}

/** Catmull-Rom の重み */
function crWeights(t: number, out: Float32Array, o: number) {
  const t2 = t * t, t3 = t2 * t;
  out[o] = (-t + 2 * t2 - t3) / 2;
  out[o + 1] = (2 - 5 * t2 + 3 * t3) / 2;
  out[o + 2] = (t + 4 * t2 - 3 * t3) / 2;
  out[o + 3] = (-t2 + t3) / 2;
}

/**
 * グリッド場をバイキュービック（Catmull-Rom）補間。勾配が連続するので、
 * 拡大しても陰影起伏にセル境界の折れ目（ローポリ状のファセット）が出ない。
 */
export function sampleBicubic(field: ArrayLike<number>, gridW: number, gridH: number, r: RenderRegion): Float32Array {
  const { w, h } = r;
  const out = new Float32Array(w * h);
  const xi = new Int32Array(w * 4), xw = new Float32Array(w * 4);
  for (let px = 0; px < w; px++) {
    const g = gridX(r, gridW, px);
    const f = Math.floor(g);
    for (let k = 0; k < 4; k++) xi[px * 4 + k] = wrapI(f - 1 + k, gridW);
    crWeights(g - f, xw, px * 4);
  }
  const yw = new Float32Array(4);
  const yr = new Int32Array(4);
  for (let py = 0; py < h; py++) {
    const g = Math.min(gridH - 1, Math.max(0, gridY(r, gridH, py)));
    const f = Math.floor(g);
    for (let k = 0; k < 4; k++) yr[k] = Math.min(gridH - 1, Math.max(0, f - 1 + k)) * gridW;
    crWeights(g - f, yw, 0);
    const row = py * w;
    for (let px = 0; px < w; px++) {
      const o = px * 4;
      let v = 0;
      for (let ky = 0; ky < 4; ky++) {
        const rr = yr[ky];
        v += yw[ky] * (xw[o] * field[rr + xi[o]] + xw[o + 1] * field[rr + xi[o + 1]] + xw[o + 2] * field[rr + xi[o + 2]] + xw[o + 3] * field[rr + xi[o + 3]]);
      }
      out[row + px] = v;
    }
  }
  return out;
}

/** 互換: 全球画像へのバイリニア補間 */
export function upsampleBilinear(field: Float32Array, gridW: number, gridH: number, W: number, H: number): Float32Array {
  return sampleBilinear(field, gridW, gridH, fullRegion(W, H));
}

// ---------------------------------------------------------------- terrain
const terrainCache = new WeakMap<World, HiResTerrain>();

/** 陰影の鉛直誇張: 拡大するほど細かな起伏が見えるよう緩やかに強める */
/** 海岸線をフラクタル化する高周波ディテールの振幅（正規化高度） */
const COAST_DETAIL = 0.032;

const shadeExaggeration = (totalW: number) => 22 * Math.pow(totalW / RENDER_W, 0.45);

export function buildTerrain(world: World, W = RENDER_W, H = RENDER_H): HiResTerrain {
  const useCache = W === RENDER_W && H === RENDER_H;
  if (useCache) {
    const hit = terrainCache.get(world);
    if (hit) return hit;
  }
  const t = buildTerrainRegion(world, fullRegion(W, H));
  if (useCache) terrainCache.set(world, t);
  return t;
}

/** 任意範囲・任意解像度の高解像度地形（全球 2048×1024 はその特殊例） */
export function buildTerrainRegion(world: World, r: RenderRegion): HiResTerrain {
  const W = r.w, H = r.h;
  const gW = world.width, gH = world.height;
  const detail = detailNoiseRegion(world.params.seed, r);
  const height = sampleBicubic(world.heightNorm, gW, gH, r);
  const ice = sampleBilinear(world.ice, gW, gH, r);
  // 海洋セルの指示関数を補間 → 0 の画素は「海から 1 セル以上離れた内陸」。
  // 高周波ディテールで海岸線をフラクタル化するのは海の近傍だけに限定し、
  // 内陸低地に画素単位の水たまりが散らばるのを防ぐ。
  const oceanCell = new Float32Array(world.heightNorm.length);
  for (let i = 0; i < oceanCell.length; i++) oceanCell[i] = world.heightNorm[i] < world.seaLevel ? 1 : 0;
  const oceanness = sampleBilinear(oceanCell, gW, gH, r);
  const elevation = new Float32Array(W * H);
  const hs = world.seaLevel;
  for (let i = 0; i < W * H; i++) {
    let h = height[i] + COAST_DETAIL * detail[i];
    if (oceanness[i] <= 0 && h < hs) h = hs + (hs - h) * 0.1;
    height[i] = h;
    elevation[i] = heightToElevation(h, hs, world.relief) + (h >= hs ? ice[i] : 0);
  }
  // 川の谷: 描いている川の線に沿って地形を掘り下げ、微地形の尾根を均す
  // （計算グリッドの川は D8 で低い方へ流れているが、描画用の微地形はそれと無関係なので、ここで揃える）
  const valley = riverValleyField(world, r);
  for (let i = 0; i < W * H; i++) {
    const v = valley[i];
    if (v <= 0 || elevation[i] < 0) continue;
    elevation[i] = Math.max(1, elevation[i] - (40 + 0.2 * elevation[i]) * v);
  }
  // 陰影用の微地形: 標高データは変えずに、陸の起伏感（丘陵・山ひだ）だけを足す。
  // 高い山ほど起伏を大きくする。ディテールの高次オクターブは拡大時にだけ現れる。
  // 谷底では微地形の起伏を抑え（氾濫原・谷底平野）、川が尾根を横切らないようにする。
  const shadeElev = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const e = elevation[i];
    const v = valley[i];
    shadeElev[i] = e >= 0 ? e + (90 + 0.22 * e) * detail[i] * (1 - 0.85 * v) - (60 + 0.15 * e) * v : e;
  }
  const metersPerPixel = 40075000 / r.totalW;
  const shade = computeHillshade(shadeElev, W, H, metersPerPixel, shadeExaggeration(r.totalW), 5, isFull(r));

  // ---- 気候・湖（Phase 2）
  const c = world.climate;
  const seaLevelTemp = sampleBilinear(c.seaLevelTemp, gW, gH, r);
  const amplitude = sampleBilinear(c.amplitude, gW, gH, r);
  const precipitation = sampleBilinear(c.precipitation, gW, gH, r);
  const summerFrac = sampleBilinear(c.summerFrac, gW, gH, r);
  const sstAnomaly = sampleBilinear(c.sstAnomaly, gW, gH, r);
  const lakeness = sampleBilinear(world.hydrology.lake, gW, gH, r);
  const lake = new Uint8Array(W * H);
  const koppen = new Uint8Array(W * H);
  const temperature = new Float32Array(W * H);
  const aridity = new Float32Array(W * H);
  const tWarm = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const lat = (pixelLat(r, y) * 180) / Math.PI;
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const e = elevation[i];
      if (e < 0) {
        temperature[i] = seaLevelTemp[i];
        koppen[i] = Koppen.Ocean;
        continue;
      }
      const t = seaLevelTemp[i] - (LAPSE_RATE * e) / 1000;
      temperature[i] = t;
      tWarm[i] = t + amplitude[i] / 2;
      aridity[i] = precipitation[i] / Math.max(60, aridityThreshold(t, summerFrac[i]));
      if (lakeness[i] + 0.18 * detail[i] > 0.5) lake[i] = 1;
      koppen[i] = classifyKoppen(t, t + amplitude[i] / 2, t - amplitude[i] / 2, precipitation[i], summerFrac[i], lat, ice[i] > 50);
    }
  }
  return {
    W, H, region: r, height, elevation, shade, detail, lake, koppen, seaLevelTemp, temperature, precipitation,
    sstAnomaly, aridity, tWarm,
  };
}

// ---------------------------------------------------------------- color ramps
type RGB = [number, number, number];
interface Stop {
  at: number;
  c: RGB;
}

function buildLut(stops: Stop[], min: number, max: number, step: number): Uint8Array {
  const n = Math.ceil((max - min) / step) + 1;
  const lut = new Uint8Array(n * 3);
  for (let k = 0; k < n; k++) {
    const v = min + k * step;
    let j = 0;
    while (j < stops.length - 2 && v > stops[j + 1].at) j++;
    const a = stops[j], b = stops[j + 1];
    const t = Math.min(1, Math.max(0, (v - a.at) / (b.at - a.at)));
    lut[k * 3] = a.c[0] + (b.c[0] - a.c[0]) * t;
    lut[k * 3 + 1] = a.c[1] + (b.c[1] - a.c[1]) * t;
    lut[k * 3 + 2] = a.c[2] + (b.c[2] - a.c[2]) * t;
  }
  return lut;
}

const LUT_MIN = -7000;
const LUT_MAX = 9500;
const LUT_STEP = 10;
const LUT_LAST = (LUT_MAX - LUT_MIN) / LUT_STEP;
const LUT_ZERO = -LUT_MIN / LUT_STEP;
/** 陸（e ≥ 0）は必ず海面より上の色、海（e < 0）は必ず海面下の色を参照する */
const lutIndex = (e: number) => {
  let k = Math.round((e - LUT_MIN) / LUT_STEP);
  if (e >= 0) k = Math.max(k, LUT_ZERO + 1);
  else k = Math.min(k, LUT_ZERO - 1);
  return Math.max(0, Math.min(LUT_LAST, k)) * 3;
};

const ATLAS_LUT = buildLut(
  [
    { at: -7000, c: [6, 18, 46] },
    { at: -4800, c: [11, 34, 78] },
    { at: -3000, c: [18, 56, 112] },
    { at: -1200, c: [26, 84, 146] },
    { at: -200, c: [42, 124, 176] },
    { at: -40, c: [74, 162, 196] },
    { at: 0, c: [96, 178, 200] },
    { at: 0.01, c: [74, 116, 62] },
    { at: 150, c: [92, 132, 70] },
    { at: 400, c: [128, 146, 86] },
    { at: 900, c: [156, 144, 98] },
    { at: 1600, c: [142, 118, 88] },
    { at: 2600, c: [118, 100, 88] },
    { at: 3600, c: [140, 134, 130] },
    { at: 4600, c: [222, 224, 230] },
    { at: 9500, c: [250, 250, 255] },
  ],
  LUT_MIN,
  LUT_MAX,
  LUT_STEP,
);


// ---------------------------------------------------------------- layers
export function renderLayerPixels(world: World, layer: LayerId, terrain: HiResTerrain): Uint8ClampedArray {
  switch (layer) {
    case 'parchment':
      return renderParchment(world, terrain);
    case 'political':
      return renderPoliticalBase(world, terrain);
    case 'tectonic':
      return renderTectonic(world, terrain);
    case 'climate':
      return renderClimate(terrain);
    case 'hydrology':
      return renderHydrology(terrain);
    case 'currents':
      return renderCurrents(terrain);
    case 'arcane':
      return renderArcane(world, terrain);
    default:
      return renderAtlas(world, terrain);
  }
}

const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const C_DESERT: RGB = [214, 188, 138];
const C_STEPPE: RGB = [166, 154, 100];
const C_SAVANNA: RGB = [120, 134, 64];
const C_RAINFOREST: RGB = [30, 84, 40];
const C_TEMPERATE: RGB = [74, 118, 58];
const C_BOREAL: RGB = [50, 84, 60];
const C_TUNDRA: RGB = [134, 130, 110];
const C_ICE: RGB = [238, 243, 250];

/**
 * 衛星風の地表色: 乾燥度指数と気温から連続的に決める（区分境界で色が段差にならない）。
 * 砂漠 → ステップ → 植生（熱帯: サバナ → 熱帯雨林 / 温帯 / 亜寒帯）→ ツンドラ → 氷雪
 */
function surfaceColor(ai: number, t: number, tWarm: number, iced: boolean): RGB {
  if (iced) return C_ICE;
  const dry = mix(C_DESERT, C_STEPPE, smoothstep(0.35, 0.85, ai));
  const tropical = mix(C_SAVANNA, C_RAINFOREST, smoothstep(1.3, 2.6, ai));
  const temperate = mix(C_STEPPE, C_TEMPERATE, smoothstep(0.9, 1.6, ai));
  let wet = mix(C_BOREAL, temperate, smoothstep(1, 8, t));
  wet = mix(wet, tropical, smoothstep(16, 22, t));
  let c = mix(dry, wet, smoothstep(0.75, 1.35, ai));
  c = mix(c, C_TUNDRA, smoothstep(13, 8, tWarm));
  c = mix(c, C_ICE, smoothstep(2, -2, tWarm));
  return c;
}
const ROCK: RGB = [128, 112, 98];
const SNOW: RGB = [240, 243, 248];
const LAKE_RGB: RGB = [52, 112, 160];

/** 海岸（水域に 4 近傍で接する陸画素 = 1, 陸に接する水画素 = 2） */
function coastMask(t: HiResTerrain): Uint8Array {
  const { W, H, elevation, lake } = t;
  const water = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) water[i] = elevation[i] < 0 || lake[i] ? 1 : 0;
  const m = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const w0 = water[i];
      if ((x > 0 && water[i - 1] !== w0) || (x < W - 1 && water[i + 1] !== w0) || (y > 0 && water[i - W] !== w0) || (y < H - 1 && water[i + W] !== w0)) {
        m[i] = w0 ? 2 : 1;
      }
    }
  }
  return m;
}

function renderAtlas(_world: World, t: HiResTerrain): Uint8ClampedArray {
  const { W, H, elevation, shade, detail, koppen, lake, temperature, aridity, tWarm } = t;
  const out = new Uint8ClampedArray(W * H * 4);
  const coast = coastMask(t);
  for (let i = 0; i < W * H; i++) {
    const e = elevation[i];
    let r: number, g: number, b: number;
    let s = shade[i];
    if (e < 0 || lake[i]) {
      if (lake[i]) {
        [r, g, b] = LAKE_RGB;
      } else {
        const k = lutIndex(e);
        r = ATLAS_LUT[k]; g = ATLAS_LUT[k + 1]; b = ATLAS_LUT[k + 2];
      }
      s = 1 + (s - 1) * (lake[i] ? 0.15 : 0.5);
      // 海氷（海面水温 −1.8°C 付近から）
      const seaIce = lake[i] ? 0 : smoothstep(-0.5, -5, temperature[i]);
      if (seaIce > 0) {
        const f = seaIce * 0.9 * smoothstep(-0.25, 0.15, detail[i] + seaIce * 0.4 - 0.3);
        r += (226 - r) * f; g += (236 - g) * f; b += (244 - b) * f;
      }
    } else {
      [r, g, b] = surfaceColor(aridity[i] * (1 + 0.12 * detail[i]), temperature[i], tWarm[i], koppen[i] === Koppen.EF);
      // 高山: 岩肌 → 万年雪（年平均気温で雪線を決める）
      const rock = smoothstep(1400, 3600, e) * (koppen[i] === Koppen.EF ? 0 : 1);
      r += (ROCK[0] - r) * rock; g += (ROCK[1] - g) * rock; b += (ROCK[2] - b) * rock;
      const snow = e > 600 ? smoothstep(-3, -10, temperature[i]) : 0;
      r += (SNOW[0] - r) * snow; g += (SNOW[1] - g) * snow; b += (SNOW[2] - b) * snow;
      const tex = 1 + 0.07 * detail[i];
      r *= tex; g *= tex; b *= tex;
      s = 1 + (s - 1) * 0.95;
    }
    // 海岸線: 陸側に細い墨線、水側に明るい波打ち際
    if (coast[i] === 1) {
      r *= 0.62; g *= 0.62; b *= 0.6;
    } else if (coast[i] === 2) {
      r += (190 - r) * 0.35; g += (225 - g) * 0.35; b += (232 - b) * 0.35;
    }
    const o = i * 4;
    out[o] = r * s;
    out[o + 1] = g * s;
    out[o + 2] = b * s;
    out[o + 3] = 255;
  }
  return out;
}

function renderClimate(t: HiResTerrain): Uint8ClampedArray {
  const { W, H, elevation, shade, koppen, lake, temperature } = t;
  const out = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const e = elevation[i];
    let r: number, g: number, b: number;
    let s = shade[i];
    if (lake[i]) {
      [r, g, b] = [60, 120, 190];
      s = 1;
    } else if (e < 0) {
      // 海: 水温でわずかに色付け
      const w = Math.max(0, Math.min(1, (temperature[i] + 2) / 30));
      r = 16 + 20 * w; g = 30 + 26 * w; b = 52 + 30 * w;
      s = 1 + (s - 1) * 0.3;
    } else {
      [r, g, b] = KOPPEN_INFO[koppen[i]].color;
      s = 1 + (s - 1) * 0.6;
    }
    const o = i * 4;
    out[o] = r * s;
    out[o + 1] = g * s;
    out[o + 2] = b * s;
    out[o + 3] = 255;
  }
  return out;
}

function renderHydrology(t: HiResTerrain): Uint8ClampedArray {
  const { W, H, elevation, shade, lake, precipitation, sstAnomaly } = t;
  const out = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const e = elevation[i];
    let r: number, g: number, b: number;
    let s = shade[i];
    if (lake[i]) {
      [r, g, b] = [80, 170, 220];
      s = 1;
    } else if (e < 0) {
      // 海面水温偏差: 暖流 = 赤, 寒流 = 青
      const a = Math.max(-1, Math.min(1, sstAnomaly[i] / 5));
      r = 18; g = 30; b = 54;
      if (a > 0) { r += 150 * a; g += 30 * a; b -= 10 * a; }
      else { r -= 6 * a; g -= 70 * a; b -= 120 * a; }
      s = 1 + (s - 1) * 0.3;
    } else {
      // 年降水量（対数）: 乾燥 = 褐色 → 湿潤 = 青緑
      const w = Math.max(0, Math.min(1, Math.log10(Math.max(20, precipitation[i]) / 100) / Math.log10(30)));
      r = 92 - 62 * w; g = 76 + 30 * w; b = 56 + 70 * w;
      s = 1 + (s - 1) * 0.9;
    }
    const o = i * 4;
    out[o] = r * s;
    out[o + 1] = g * s;
    out[o + 2] = b * s;
    out[o + 3] = 255;
  }
  return out;
}

/**
 * 海流（次の作業 12 周目）: 海は海面水温偏差（気候の計算値 sstAnomaly の補間）で暖流 = 赤・寒流 = 青の 2 色の発散配色、
 * 陸は灰色の陰影だけ（海の流れを読む地図なので陸の情報は載せない）。向き・速さは地図の上に矢印と流れの粒子で描く（MapCanvas）
 */
function renderCurrents(t: HiResTerrain): Uint8ClampedArray {
  const { W, H, elevation, shade, lake, sstAnomaly } = t;
  const out = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const e = elevation[i];
    let r: number, g: number, b: number;
    let s = shade[i];
    if (e < 0 && !lake[i]) {
      const a = Math.max(-1, Math.min(1, sstAnomaly[i] / 5));
      // 中立は濃い紺。暖 → 赤（+5°C で最大）、寒 → 青（−5°C で最大）
      r = 22; g = 34; b = 58;
      if (a > 0) { r += 170 * a; g += 26 * a; b -= 14 * a; }
      else { r -= 8 * a; g -= 74 * a; b -= 150 * a; }
      s = 1;
    } else {
      r = 96; g = 96; b = 92;
      if (lake[i]) { r = 70; g = 84; b = 98; s = 1; }
      else s = 1 + (s - 1) * 0.8;
    }
    const o = i * 4;
    out[o] = r * s;
    out[o + 1] = g * s;
    out[o + 2] = b * s;
    out[o + 3] = 255;
  }
  return out;
}

/** 2パスのチャンファー距離（海陸境界からのピクセル距離, 東西周期近似） */
function coastDistance(land: Uint8Array, W: number, H: number, cap = 24): Float32Array {
  const d = new Float32Array(W * H).fill(cap);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const xr = x < W - 1 ? i + 1 : i - x;
      const xl = x > 0 ? i - 1 : i + W - 1;
      if (land[i] !== land[xr] || land[i] !== land[xl] || (y > 0 && land[i] !== land[i - W]) || (y < H - 1 && land[i] !== land[i + W])) {
        d[i] = 0;
      }
    }
  }
  const D1 = 1, D2 = 1.4142;
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const xl = x > 0 ? i - 1 : i + W - 1;
        let v = d[i];
        v = Math.min(v, d[xl] + D1);
        if (y > 0) {
          const u = i - W;
          v = Math.min(v, d[u] + D1, d[x > 0 ? u - 1 : u + W - 1] + D2, d[x < W - 1 ? u + 1 : u - x] + D2);
        }
        d[i] = v;
      }
    }
    for (let y = H - 1; y >= 0; y--) {
      for (let x = W - 1; x >= 0; x--) {
        const i = y * W + x;
        const xr = x < W - 1 ? i + 1 : i - x;
        let v = d[i];
        v = Math.min(v, d[xr] + D1);
        if (y < H - 1) {
          const dn = i + W;
          v = Math.min(v, d[dn] + D1, d[x > 0 ? dn - 1 : dn + W - 1] + D2, d[x < W - 1 ? dn + 1 : dn - x] + D2);
        }
        d[i] = v;
      }
    }
  }
  return d;
}

/**
 * 古地図風（ファンタジー地図帳）: 紙の地に墨の海岸線、浅瀬の明るい縁、
 * 気候でわずかに色づく陸と強めの陰影。数値の正確さより「読める地図」を優先する。
 */
const PAPER: RGB = [233, 216, 172];
const P_DRY: RGB = [238, 214, 160];
const P_STEPPE: RGB = [222, 206, 150];
const P_FOREST: RGB = [190, 186, 128];
const P_JUNGLE: RGB = [168, 176, 112];
const P_COLD: RGB = [226, 222, 202];
const P_HIGH: RGB = [176, 146, 104];
const P_SNOW: RGB = [246, 244, 236];
const SEA_SHALLOW: RGB = [104, 158, 176];
const SEA_DEEP: RGB = [40, 76, 112];
const SEA_ABYSS: RGB = [28, 54, 88];
const INK: RGB = [52, 38, 26];

function renderParchment(_world: World, t: HiResTerrain): Uint8ClampedArray {
  const { W, H, elevation, shade, detail, aridity, temperature, tWarm, koppen, lake } = t;
  const land = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) land[i] = elevation[i] >= 0 && !lake[i] ? 1 : 0;
  const dist = coastDistance(land, W, H, 40);
  const out = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const e = elevation[i];
    const d = dist[i];
    // 紙のむら（低周波）と繊維（高周波の別位相）
    const grain = 1 - 0.045 * (detail[i] * 0.5 + 0.5) - 0.025 * Math.abs(detail[(i * 7 + 13) % (W * H)]);
    let c: RGB;
    if (land[i]) {
      const ai = aridity[i] * (1 + 0.15 * detail[i]);
      let base = mix(P_DRY, P_STEPPE, smoothstep(0.3, 0.8, ai));
      const wet = mix(PAPER, mix(P_FOREST, P_JUNGLE, smoothstep(16, 23, temperature[i])), smoothstep(1.1, 2.2, ai));
      base = mix(base, wet, smoothstep(0.75, 1.3, ai));
      base = mix(base, P_COLD, smoothstep(12, 6, tWarm[i]));
      base = mix(base, P_HIGH, smoothstep(1200, 3600, e) * 0.85);
      const snow = koppen[i] === Koppen.EF ? 1 : e > 600 ? smoothstep(-3, -10, temperature[i]) : 0;
      base = mix(base, P_SNOW, snow);
      // 陰影は強め（山脈を手描きの暈渲のように見せる）
      const sh = 1 + (shade[i] - 1) * 1.25;
      c = [base[0] * sh, base[1] * sh * 0.985, base[2] * sh * 0.95];
      // 海岸の墨線（陸側）と、内側にかすかな滲み
      if (d < 1.2) c = mix(c, INK, 0.85);
      else if (d < 3.5) c = mix(c, INK, 0.12 * (1 - (d - 1.2) / 2.3));
    } else if (lake[i]) {
      c = mix(SEA_SHALLOW, [150, 190, 200], 0.25);
      if (d < 1.2) c = mix(c, INK, 0.75);
    } else {
      // 海: 水深で深い藍へ。海岸から数画素は明るい浅瀬の縁（グロー）
      const depth = smoothstep(-30, -4500, e);
      c = mix(SEA_SHALLOW, SEA_DEEP, smoothstep(0, 0.55, depth));
      c = mix(c, SEA_ABYSS, smoothstep(0.55, 1, depth));
      const glow = Math.exp(-d / 5);
      c = mix(c, [176, 214, 214], 0.55 * glow);
      if (d < 1.0) c = mix(c, INK, 0.7);
      // 海の紙質感をやや強く
      const s2 = 1 + (shade[i] - 1) * 0.25;
      c = [c[0] * s2, c[1] * s2, c[2] * s2];
    }
    const o = i * 4;
    out[o] = c[0] * grain;
    out[o + 1] = c[1] * grain;
    out[o + 2] = c[2] * grain;
    out[o + 3] = 255;
  }
  return out;
}

/**
 * 国家地図の下地（古地図の体裁）: 海も陸と同じ系統の羊皮紙色にし、海と陸の境は墨の海岸線と、
 * 海側に沿う細い水線（古地図の海岸のなぞり線）で示す。海の水深の色・雲のようなむらは描かない。
 * 陸は国の水彩の塗りが乗るので、色を淡く・陰影を控えめにする。
 */
const PB_SEA: RGB = [229, 218, 188];
const PB_LAKE: RGB = [221, 214, 190];
const PB_INK: RGB = [74, 56, 38];

function renderPoliticalBase(_world: World, t: HiResTerrain): Uint8ClampedArray {
  const { W, H, elevation, shade, detail, aridity, temperature, tWarm, koppen, lake } = t;
  const land = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) land[i] = elevation[i] >= 0 && !lake[i] ? 1 : 0;
  const dist = coastDistance(land, W, H, 16);
  const out = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const e = elevation[i];
    const d = dist[i];
    // 紙のむらは陸海で同じ（海だけ質感を変えない）
    const grain = 1 - 0.035 * (detail[i] * 0.5 + 0.5) - 0.02 * Math.abs(detail[(i * 7 + 13) % (W * H)]);
    let c: RGB;
    if (land[i]) {
      const ai = aridity[i] * (1 + 0.15 * detail[i]);
      let base = mix(P_DRY, P_STEPPE, smoothstep(0.3, 0.8, ai));
      const wet = mix(PAPER, mix(P_FOREST, P_JUNGLE, smoothstep(16, 23, temperature[i])), smoothstep(1.1, 2.2, ai));
      base = mix(base, wet, smoothstep(0.75, 1.3, ai));
      base = mix(base, P_COLD, smoothstep(12, 6, tWarm[i]));
      base = mix(base, P_HIGH, smoothstep(1200, 3600, e) * 0.7);
      const snow = koppen[i] === Koppen.EF ? 1 : e > 600 ? smoothstep(-3, -10, temperature[i]) : 0;
      base = mix(base, P_SNOW, snow);
      // 地の色は紙へ寄せて淡く（国の塗りと山の陰影が主役）
      base = mix(base, PAPER, 0.35);
      const sh = 1 + (shade[i] - 1) * 0.85;
      c = [base[0] * sh, base[1] * sh * 0.99, base[2] * sh * 0.96];
      if (d < 1.2) c = mix(c, PB_INK, 0.8);
    } else if (lake[i]) {
      c = PB_LAKE;
      if (d < 1.2) c = mix(c, PB_INK, 0.65);
      else if (d > 2.6 && d < 3.6) c = mix(c, PB_INK, 0.12);
    } else {
      c = PB_SEA;
      // 海岸線の墨と、沿岸に 2 本の細い水線（外ほど淡い）
      if (d < 1.0) c = mix(c, PB_INK, 0.55);
      else if (d > 3.2 && d < 4.2) c = mix(c, PB_INK, 0.16);
      else if (d > 7.2 && d < 8.1) c = mix(c, PB_INK, 0.08);
    }
    const o = i * 4;
    out[o] = c[0] * grain;
    out[o + 1] = c[1] * grain;
    out[o + 2] = c[2] * grain;
    out[o + 3] = 255;
  }
  return out;
}

/**
 * マナ（Arcane）: 体感マナ指数を紫 → 白の発光で、地脈を青白い線で、魔物の脅威を赤い斜線で示す。
 * 地形は灰色の陰影で下敷きにする。
 */
const ARCANE_STOPS: RGB[] = [
  [18, 12, 34],
  [70, 34, 130],
  [150, 60, 200],
  [220, 110, 230],
  [150, 230, 255],
  [245, 250, 255],
];
function arcaneRamp(v: number): RGB {
  const x = Math.max(0, Math.min(1, v)) * (ARCANE_STOPS.length - 1);
  const k = Math.min(ARCANE_STOPS.length - 2, Math.floor(x));
  return mix(ARCANE_STOPS[k], ARCANE_STOPS[k + 1], x - k);
}

function renderArcane(world: World, t: HiResTerrain): Uint8ClampedArray {
  const { W, H, elevation, shade, lake } = t;
  const r = t.region;
  const gW = world.width, gH = world.height;
  const index = sampleBilinear(world.mana.index, gW, gH, r);
  const ley = sampleBilinear(world.mana.ley, gW, gH, r);
  const threat = sampleBilinear(world.monsters.threat, gW, gH, r);
  // 斜線の間隔は画面上でほぼ一定に（全球幅に比例させない）
  const hatch = Math.max(6, Math.round(10 * Math.sqrt(r.totalW / RENDER_W)));
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const e = elevation[i];
      const isLand = e >= 0 && !lake[i];
      const s = shade[i];
      const base: RGB = isLand ? [92 * s, 96 * s, 104 * s] : [16, 22, 36];
      const v = (Math.log2(Math.max(0.05, index[i])) + 2.2) / 5.4;
      const ramp = arcaneRamp(v);
      // 海は海嶺の湧出で濃くなるが、主役は陸なので暗めに
      let c = isLand ? mix(base, ramp, 0.72) : mix(base, [ramp[0] * 0.55, ramp[1] * 0.55, ramp[2] * 0.6], 0.55);
      // 地脈（プレート境界の破砕帯）: 細い線で。海上は控えめに
      const line = smoothstep(0.9, 0.995, ley[i]);
      if (line > 0) c = mix(c, [170, 240, 255], (isLand ? 0.6 : 0.22) * line);
      // 魔物の脅威（陸のみ, 斜線）
      if (isLand && threat[i] > 0.25) {
        const gx = r.x0 + x, gy = r.y0 + y;
        if ((((gx + gy) % hatch) + hatch) % hatch < Math.max(2, hatch / 4)) c = mix(c, [235, 60, 50], 0.75 * smoothstep(0.25, 0.9, threat[i]));
      }
      if (isLand) {
        const sh = 1 + (s - 1) * 0.5;
        c = [c[0] * sh, c[1] * sh, c[2] * sh];
      }
      const o = i * 4;
      out[o] = c[0];
      out[o + 1] = c[1];
      out[o + 2] = c[2];
      out[o + 3] = 255;
    }
  }
  return out;
}

function renderTectonic(world: World, t: HiResTerrain): Uint8ClampedArray {
  const { W, H, elevation, shade, detail } = t;
  const gW = world.width;
  const gH = world.height;
  const plateAt = new Int16Array(W * H);
  const cellAt = new Int32Array(W * H);
  // 最近傍セル + ノイズジッター（ブロック状の階段境界を避ける）
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const j1 = detail[i];
      const j2 = detail[((y * 13 + 7) % H) * W + ((x * 7 + 101) % W)];
      const gx = gridX(t.region, gW, x) + 0.9 * j1;
      const gy = gridY(t.region, gH, y) + 0.9 * j2;
      const cx = ((Math.round(gx) % gW) + gW) % gW;
      const cy = Math.max(0, Math.min(gH - 1, Math.round(gy)));
      const c = cy * gW + cx;
      cellAt[i] = c;
      plateAt[i] = world.plateId[c];
    }
  }
  const out = new Uint8ClampedArray(W * H * 4);
  const b = world.boundary;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const p = world.plates[plateAt[i]];
      const e = elevation[i];
      const base = e < 0 ? 70 + 50 * (1 + Math.max(-6000, e) / 6000) : 150 + 70 * Math.min(1, e / 3000);
      const s = shade[i];
      const tint = p.isOceanic ? 0.42 : 0.62;
      let r = base * (1 - tint) + p.color[0] * tint;
      let g = base * (1 - tint) + p.color[1] * tint;
      let bl = base * (1 - tint) + p.color[2] * tint;
      r *= s; g *= s; bl *= s;
      // 境界線
      const xr = x < W - 1 ? i + 1 : i - x;
      const dn = y < H - 1 ? i + W : i;
      if (plateAt[xr] !== plateAt[i] || plateAt[dn] !== plateAt[i]) {
        let c = cellAt[i];
        if (b.type[c] === BoundaryType.None) c = b.nearest[c] >= 0 ? b.nearest[c] : c;
        const ty = b.type[c];
        let col: RGB = [255, 255, 255];
        if (ty === BoundaryType.Convergent) col = [235, 52, 45];
        else if (ty === BoundaryType.Divergent) col = [255, 205, 50];
        else if (ty === BoundaryType.Transform) col = [70, 230, 150];
        r = col[0]; g = col[1]; bl = col[2];
      }
      const o = i * 4;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = bl;
      out[o + 3] = 255;
    }
  }
  return out;
}

// ---------------------------------------------------------------- region render
/** 部分描画の余白（陰影・海岸距離が範囲端で途切れないよう外側も計算して切り捨てる） */
const REGION_MARGIN = 16;

/**
 * 表示範囲だけを高解像度で描画（ズーム時の詳細レイヤー）。Web Worker からも呼べる純関数。
 * r.y0 / r.h は 0..totalH に収まっていること。
 */
export function renderRegionPixels(world: World, layer: LayerId, r: RenderRegion): Uint8ClampedArray {
  const M = REGION_MARGIN;
  const ry0 = Math.max(0, r.y0 - M);
  const ry1 = Math.min(r.totalH, r.y0 + r.h + M);
  const ext: RenderRegion = { totalW: r.totalW, totalH: r.totalH, x0: r.x0 - M, y0: ry0, w: r.w + 2 * M, h: ry1 - ry0 };
  const px = renderLayerPixels(world, layer, buildTerrainRegion(world, ext));
  const out = new Uint8ClampedArray(r.w * r.h * 4);
  const oy = r.y0 - ry0;
  for (let y = 0; y < r.h; y++) {
    const src = ((y + oy) * ext.w + M) * 4;
    out.set(px.subarray(src, src + r.w * 4), y * r.w * 4);
  }
  return out;
}

// ---------------------------------------------------------------- canvas (browser)
const canvasCache = new WeakMap<World, Map<LayerId, HTMLCanvasElement>>();

/** オフスクリーン Canvas にレイヤーを描画してキャッシュ */
export function getLayerCanvas(world: World, layer: LayerId): HTMLCanvasElement {
  let m = canvasCache.get(world);
  if (!m) {
    m = new Map();
    canvasCache.set(world, m);
  }
  const hit = m.get(layer);
  if (hit) return hit;
  const terrain = buildTerrain(world);
  const px = renderLayerPixels(world, layer, terrain);
  const canvas = document.createElement('canvas');
  canvas.width = terrain.W;
  canvas.height = terrain.H;
  const ctx = canvas.getContext('2d')!;
  const img = new ImageData(terrain.W, terrain.H);
  img.data.set(px);
  ctx.putImageData(img, 0, 0);
  m.set(layer, canvas);
  return canvas;
}

export function hasLayerCanvas(world: World, layer: LayerId): boolean {
  return !!canvasCache.get(world)?.has(layer);
}
