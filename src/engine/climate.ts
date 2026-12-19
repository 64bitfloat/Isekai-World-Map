// 大気大循環・海流・ケッペン気候区分
//
//  1. 卓越風: 0〜30° 貿易風（東風）/ 30〜60° 偏西風 / 60〜90° 極偏東風
//  2. 大洋環流: 北半球時計回り・南半球反時計回り（亜熱帯環流）＋ 亜寒帯環流・周極流
//     → 大陸東岸沖に暖流（極向き）、西岸沖に寒流（赤道向き＋沿岸湧昇）
//  3. 風による水蒸気移流（セミラグランジュ）: 海上で蒸発、陸上で降水。
//     山脈の風上斜面で強制上昇（多雨）、風下で下降流（雨陰）。寒流沿岸は大気が安定し乾燥。
//  4. 年平均気温・年較差（大陸度）・年降水量・夏季乾燥度 → ケッペン 10 区分
import { Koppen, type ClimateField, type World } from '../types/world';
import { SphereGrid, getGrid, smoothstep, sphereBlur, wrapX } from './sphere';

/** 気温減率 [°C / km] */
export const LAPSE_RATE = 6.5;

/** 海面高度の基準年平均気温（緯度のみの関数, 全球平均気温でシフト） */
export function baseSeaLevelTemp(latDeg: number, globalTemperature: number): number {
  const a = Math.abs(latDeg) / 90;
  return 27 - 55 * a * a + (globalTemperature - 15);
}

const gauss = (x: number, c: number, w: number) => Math.exp(-(((x - c) / w) ** 2));

/**
 * 卓越風（東向き u, 北向き v）。帯の境界（30°, 60°）はなめらかに遷移させる。
 */
export function prevailingWind(latDeg: number): [number, number] {
  const a = Math.abs(latDeg);
  const s = latDeg >= 0 ? 1 : -1;
  const wWest = smoothstep(26, 34, a) * (1 - smoothstep(56, 64, a));
  const wPolar = smoothstep(56, 64, a);
  const wTrade = 1 - wWest - wPolar;
  // 貿易風: 北東/南東から赤道へ（赤道直下の収束帯では弱まる）
  const tradeU = -0.9 * (0.55 + 0.45 * smoothstep(0, 10, a));
  const tradeV = -s * 0.35 * smoothstep(0, 8, a);
  // 偏西風: 南西/北西から極側へ
  const westU = 1.0;
  const westV = s * 0.25;
  // 極偏東風
  const polU = -0.6;
  const polV = -s * 0.2;
  let u = wTrade * tradeU + wWest * westU + wPolar * polU;
  let v = wTrade * tradeV + wWest * westV + wPolar * polV;
  const m = Math.hypot(u, v);
  if (m > 1) {
    u /= m;
    v /= m;
  }
  return [u, v];
}

/** 大規模な上昇気流による降水しやすさ（ITCZ・寒帯前線で大, 亜熱帯高圧帯で小） */
export function convectionFactor(latDeg: number): number {
  const a = Math.abs(latDeg);
  return Math.max(0.05, 0.25 + 1.0 * gauss(a, 0, 10) + 0.5 * gauss(a, 55, 12) - 0.15 * gauss(a, 27, 7));
}

/** 飽和水蒸気量（クラウジウス-クラペイロン近似, 27°C で 1） */
export function moistureCapacity(t: number): number {
  return Math.exp(0.04 * (t - 27));
}

export interface OceanCurrents {
  u: Float32Array;
  v: Float32Array;
  anomaly: Float32Array;
}

/** 暖流・寒流と呼ぶ海面水温偏差の境 [°C]（表示の区分。これより偏りが小さい流れは暖寒を付けない） */
export const CURRENT_WARM = 0.8;

/** 海盆の東西の陸までの距離を探す上限 [セル]（これ以上なら「開いた海」） */
export const CURRENT_MAXD = 48;

/**
 * 海流の 1 セル分の内訳（computeOceanCurrents と説明表示で共有する。次の作業 12 周目に式を変えずに切り出した）。
 * 運動方程式は解かず、風成循環の知られた形（緯度帯ごとの環流の回り方・西岸強化・東岸の湧昇）を、緯度と
 * 東西の陸までの距離から組み立てる運動学的なモデル。回る向き（北半球は時計回り・南半球は反時計回り）が
 * コリオリ力の効果（エクマン輸送の向き）に当たるが、コリオリ力そのものは計算していない。
 */
export interface CurrentParts {
  /** 緯度 [度] */
  lat: number;
  /** 西側 / 東側の陸までの距離 [セル]（CURRENT_MAXD なら陸がない） */
  dW: number;
  dE: number;
  /** 東西とも陸がない（周極流の帯） */
  open: boolean;
  /** 亜熱帯環流 / 亜寒帯環流・周極流の重み（残りは高緯度の弱い西向きの流れ） */
  wSub: number;
  wPolar: number;
  /** 亜熱帯環流の東西成分（赤道海流・偏西風海流） */
  subU: number;
  /** 亜熱帯環流の南北成分のうち西岸境界流（極向き） / 東岸境界流（赤道向き）の分（北向き正、符号は半球込み） */
  subWest: number;
  subEast: number;
  polU: number;
  polV: number;
  u: number;
  v: number;
  /** 海面水温偏差の内訳 [°C]: 南北の流れ（極向き = 暖・赤道向き = 寒）、東岸の湧昇、平滑化前の合計（±7 で頭打ち） */
  anomalyFlow: number;
  anomalyUpwelling: number;
  anomalyRaw: number;
}

/** 海流の 1 セル分の計算（式は版 25 までの computeOceanCurrents と同じ） */
export function currentParts(lat: number, dW: number, dE: number): CurrentParts {
  const a = Math.abs(lat);
  const s = lat >= 0 ? 1 : -1;
  const open = dW >= CURRENT_MAXD && dE >= CURRENT_MAXD;
  const wSub = 1 - smoothstep(42, 52, a);
  const wPolar = smoothstep(42, 52, a) * (1 - smoothstep(66, 74, a));
  // 亜熱帯環流: 赤道海流（西向き）→ 西岸境界流（極向き・暖流）→ 偏西風海流（東向き）→ 東岸境界流（赤道向き・寒流）
  const subU = -Math.cos((Math.PI * a) / 40) * 0.8;
  const lowLat = smoothstep(4, 14, a);
  const subWest = s * 1.4 * Math.exp(-dW / 4) * lowLat;
  const subEast = -s * 0.75 * Math.exp(-dE / 5) * lowLat;
  const subV = s * (1.4 * Math.exp(-dW / 4) - 0.75 * Math.exp(-dE / 5)) * lowLat;
  // 亜寒帯環流（逆回転）/ 周極流
  const polU = open ? 1.0 : 0.6;
  const polV = s * (-0.9 * Math.exp(-dW / 4) + 0.8 * Math.exp(-dE / 5));
  const u = wSub * subU + wPolar * polU + (1 - wSub - wPolar) * -0.3;
  const v = wSub * subV + wPolar * polV;
  // 極向きの流れは暖流、赤道向きは寒流。亜熱帯の東岸境界では湧昇でさらに低温。
  const anomalyFlow = 4.5 * v * s;
  const anomalyUpwelling = a > 10 && a < 40 ? -2.2 * Math.exp(-dE / 3) : 0;
  const anomalyRaw = Math.max(-7, Math.min(7, anomalyFlow + anomalyUpwelling));
  return { lat, dW, dE, open, wSub, wPolar, subU, subWest, subEast, polU, polV, u, v, anomalyFlow, anomalyUpwelling, anomalyRaw };
}

/** セルの東西の陸までの距離 [セル]（海のセルだけ。computeOceanCurrents と同じ探し方） */
export function basinDistances(grid: SphereGrid, ocean: Uint8Array, i: number): { dW: number; dE: number } {
  const { W } = grid;
  const y = Math.floor(i / W), x = i % W;
  let dW = CURRENT_MAXD;
  for (let d = 1; d < CURRENT_MAXD; d++) if (!ocean[y * W + wrapX(x - d, W)]) { dW = d; break; }
  let dE = CURRENT_MAXD;
  for (let d = 1; d < CURRENT_MAXD; d++) if (!ocean[y * W + wrapX(x + d, W)]) { dE = d; break; }
  return { dW, dE };
}

/** 世界の海（気候の計算と同じ定義: 標高 < 0）。説明表示で同じ内訳を作り直すときに使う */
export function oceanMask(world: Pick<World, 'elevation'>): Uint8Array {
  const N = world.elevation.length;
  const ocean = new Uint8Array(N);
  for (let i = 0; i < N; i++) ocean[i] = world.elevation[i] < 0 ? 1 : 0;
  return ocean;
}

const oceanMasks = new WeakMap<object, Uint8Array>();
/**
 * 地点の海流の内訳（説明表示用。次の作業 12 周目）: 気候の計算と同じ式（currentParts）を、同じ東西の陸までの距離で作り直す。
 * 平滑化後の海面水温偏差は気候の計算値（climate.sstAnomaly）をそのまま返す（作り直さない）
 */
export function currentExplain(world: Pick<World, 'elevation' | 'climate'>, i: number): CurrentParts & { sst: number; speed: number } | null {
  if (world.elevation[i] >= 0) return null;
  let ocean = oceanMasks.get(world.elevation);
  if (!ocean) { ocean = oceanMask(world); oceanMasks.set(world.elevation, ocean); }
  const grid = getGrid();
  const { dW, dE } = basinDistances(grid, ocean, i);
  const lat = (grid.rowLat[Math.floor(i / grid.W)] * 180) / Math.PI;
  const c = currentParts(lat, dW, dE);
  return { ...c, sst: world.climate.sstAnomaly[i], speed: Math.hypot(world.climate.currentU[i], world.climate.currentV[i]) };
}

/** 大洋環流と海面水温偏差 */
export function computeOceanCurrents(grid: SphereGrid, ocean: Uint8Array): OceanCurrents {
  const { W, H, N } = grid;
  const u = new Float32Array(N);
  const v = new Float32Array(N);
  const raw = new Float32Array(N);
  for (let y = 0; y < H; y++) {
    const lat = (grid.rowLat[y] * 180) / Math.PI;
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!ocean[i]) continue;
      // 西側の陸までの距離 dW（小 = 大陸東岸沖 = 海盆の西岸境界）、東側の陸までの距離 dE
      const { dW, dE } = basinDistances(grid, ocean, i);
      const c = currentParts(lat, dW, dE);
      u[i] = c.u;
      v[i] = c.v;
      raw[i] = c.anomalyRaw;
    }
  }
  // 海上のみで軽く平滑化
  const nb = new Int32Array(8);
  let anomaly = raw;
  for (let pass = 0; pass < 2; pass++) {
    const next = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      if (!ocean[i]) continue;
      let sum = anomaly[i] * 2;
      let w = 2;
      const k = grid.neighbors8(i, nb);
      for (let n = 0; n < k; n++) {
        if (ocean[nb[n]]) {
          sum += anomaly[nb[n]];
          w++;
        }
      }
      next[i] = sum / w;
    }
    anomaly = next;
  }
  return { u, v, anomaly };
}

/** 降水の季節配分の型（ケッペンの乾燥限界の補正に使う） */
export interface RainRegime {
  /** 乾燥限界への加算 [mm]: 夏集中 280・偏りなし 140・冬集中 0 */
  offset: number;
  label: string;
}

/**
 * 降水の季節配分の型（Köppen–Geiger の判定表 A2 / Peel et al. 2007）:
 * 夏半年の降水が 70% 以上なら夏集中、30% 以下なら冬集中、それ以外は偏りなし。
 */
export function rainRegime(summerFrac: number): RainRegime {
  if (summerFrac >= 0.7) return { offset: 280, label: '夏に集中（夏半年 70% 以上）' };
  if (summerFrac <= 0.3) return { offset: 0, label: '冬に集中（夏半年 30% 以下）' };
  return { offset: 140, label: '季節の偏りが小さい' };
}

/** ケッペンの乾燥限界 [mm] = 20 × 年平均気温 + 季節配分の補正 */
export function aridityThreshold(t: number, summerFrac: number): number {
  return 20 * t + rainRegime(summerFrac).offset;
}

/**
 * 月別降水の推定 [mm]。月別の降水は計算していないので、半年ごとの量を 6 か月に配り、
 * 月ごとのばらつき（最少月は半年平均の 0.5 倍、最多月は 1.5 倍）を仮定する。
 */
export function monthlyRain(p: number, summerFrac: number) {
  const summer = (p * summerFrac) / 6;
  const winter = (p * (1 - summerFrac)) / 6;
  return {
    driest: 0.5 * Math.min(summer, winter),
    // 夏の最少月 / 夏半年の月平均: 夏が少し少ないだけの地域（夏半年 47% 以上）は 0.9、
    // 夏の乾季がはっきりした地中海性（37% 以下）は 0.4。観測所の月降水（ロンドン・パリ 0.9 前後、
    // ローマ・シアトル・アテネ 0.4 前後）に合わせた経験式
    driestSummer: summer * summerDryShape(summerFrac),
    // 冬の最多月 / 冬半年の月平均 ≈ 1.3（同じ観測所で 1.2〜1.4）
    wettestWinter: 1.3 * winter,
  };
}

/** 夏の最少月 / 夏半年の月平均（夏半年の降水割合から。経験式） */
export function summerDryShape(summerFrac: number): number {
  return 0.4 + 0.5 * smoothstep(0.37, 0.47, summerFrac);
}

/**
 * 夏半年に降る降水の割合 0..1（推定）。月別の大気循環は解いていないので、季節移動の知られた循環から推定する:
 * - 熱帯収束帯の季節移動（緯度 5〜25°）: 雨帯が来る夏が雨季（サバナ・モンスーン）
 * - 亜熱帯高圧帯の夏の北上・南下（30〜45° の海洋性の地域 = summerDry）: 夏が乾季（地中海性）
 * - 中高緯度の大陸内部: 夏の対流性の雨が多い
 * 赤道付近（雨季が年 2 回）と中緯度の海洋性の地域は偏りが小さい。
 */
export function summerRainFraction(latDeg: number, continentality: number, summerDry: number): number {
  const a = Math.abs(latDeg);
  let f = 0.5;
  f += 0.32 * smoothstep(3, 10, a) * (1 - smoothstep(18, 27, a));
  f -= 0.42 * summerDry;
  f += 0.2 * continentality * smoothstep(25, 40, a);
  return Math.min(0.92, Math.max(0.08, f));
}

/**
 * ケッペン気候区分（簡略 10 区分）
 * @param t 年平均気温, tWarm 最暖月, tCold 最寒月 [°C], p 年降水量 [mm], summerFrac 夏半年の降水割合 0..1
 * 熱帯モンスーン（Am）は分けず、最少月 60 mm 未満は Aw とする。
 */
export function classifyKoppen(
  t: number,
  tWarm: number,
  tCold: number,
  p: number,
  summerFrac: number,
  _latDeg: number,
  iced: boolean,
): Koppen {
  if (iced || tWarm < 0) return Koppen.EF;
  if (tWarm < 10) return Koppen.ET;
  // 乾燥限界（緯度では制限しない。季節配分で補正する）
  const pth = aridityThreshold(t, summerFrac);
  if (p < pth) return p < pth / 2 ? Koppen.BW : Koppen.BS;
  const m = monthlyRain(p, summerFrac);
  if (tCold >= 18) return m.driest >= 60 ? Koppen.Af : Koppen.Aw;
  if (tCold >= -3) {
    // 地中海性: 夏の最少月 40 mm 未満、かつ冬の最多月の 1/3 未満
    if (m.driestSummer < 40 && m.driestSummer < m.wettestWinter / 3) return Koppen.Cs;
    return tWarm >= 22 ? Koppen.Cfa : Koppen.Cfb;
  }
  return Koppen.D;
}

/** 年較差: 高緯度・内陸ほど大きい */
export function seasonalAmplitude(latDeg: number, continentality: number): number {
  return (2 + 0.45 * Math.abs(latDeg)) * (0.3 + 0.7 * continentality);
}

/** 地中海性（夏季乾燥）: 30〜45° で海洋性の気団に覆われる地域 */
export function summerDryness(latDeg: number, maritime: number): number {
  const a = Math.abs(latDeg);
  return smoothstep(26, 32, a) * (1 - smoothstep(42, 48, a)) * smoothstep(0.35, 0.75, maritime);
}

interface Upstream {
  i0: Int32Array;
  i1: Int32Array;
  i2: Int32Array;
  i3: Int32Array;
  w0: Float32Array;
  w1: Float32Array;
  w2: Float32Array;
  w3: Float32Array;
}

/** 各セルの 1 ステップ風上位置のバイリニア補間インデックスと重み（東西周期） */
function upstreamStencil(grid: SphereGrid, windU: Float32Array, windV: Float32Array): Upstream {
  const { W, H, N } = grid;
  const st: Upstream = {
    i0: new Int32Array(N), i1: new Int32Array(N), i2: new Int32Array(N), i3: new Int32Array(N),
    w0: new Float32Array(N), w1: new Float32Array(N), w2: new Float32Array(N), w3: new Float32Array(N),
  };
  for (let y = 0; y < H; y++) {
    const cl = Math.max(0.3, Math.cos(grid.rowLat[y]));
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      // 1 ステップ = 風向に沿って 1 セル（≈156km）。風が弱い収束帯でも定常状態に達するよう長さを正規化
      const m = Math.hypot(windU[i], windV[i]) || 1;
      const gx = x - windU[i] / m / cl;
      const gy = Math.min(H - 1, Math.max(0, y + windV[i] / m));
      const x0 = Math.floor(gx);
      const y0 = Math.min(H - 2, Math.floor(gy));
      const fx = gx - x0;
      const fy = gy - y0;
      const xa = wrapX(x0, W);
      const xb = wrapX(x0 + 1, W);
      st.i0[i] = y0 * W + xa;
      st.i1[i] = y0 * W + xb;
      st.i2[i] = (y0 + 1) * W + xa;
      st.i3[i] = (y0 + 1) * W + xb;
      st.w0[i] = (1 - fx) * (1 - fy);
      st.w1[i] = fx * (1 - fy);
      st.w2[i] = (1 - fx) * fy;
      st.w3[i] = fx * fy;
    }
  }
  return st;
}

const sampleUp = (f: Float32Array, s: Upstream, i: number) =>
  f[s.i0[i]] * s.w0[i] + f[s.i1[i]] * s.w1[i] + f[s.i2[i]] * s.w2[i] + f[s.i3[i]] * s.w3[i];

export function computeClimate(world: World): ClimateField {
  const grid = getGrid();
  const { W, H, N } = grid;
  const p = world.params;
  const elev = world.elevation;
  const ocean = new Uint8Array(N);
  for (let i = 0; i < N; i++) ocean[i] = elev[i] < 0 ? 1 : 0;

  const currents = computeOceanCurrents(grid, ocean);
  const windU = new Float32Array(N);
  const windV = new Float32Array(N);
  const rowConv = new Float32Array(H);
  const rowLatDeg = new Float32Array(H);
  for (let y = 0; y < H; y++) {
    const lat = (grid.rowLat[y] * 180) / Math.PI;
    rowLatDeg[y] = lat;
    rowConv[y] = convectionFactor(lat);
    const [u, v] = prevailingWind(lat);
    for (let x = 0; x < W; x++) {
      windU[y * W + x] = u;
      windV[y * W + x] = v;
    }
  }
  const up = upstreamStencil(grid, windU, windV);

  const base = new Float32Array(N);
  const landElev = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const y = Math.floor(i / W);
    base[i] = baseSeaLevelTemp(rowLatDeg[y], p.globalTemperature);
    landElev[i] = Math.max(0, elev[i]);
  }
  const elevUp = new Float32Array(N);
  for (let i = 0; i < N; i++) elevUp[i] = sampleUp(landElev, up, i);

  // 移流する量: 水蒸気 M, 海洋性トレーサー mar, 海面水温偏差トレーサー an
  let M = new Float32Array(N);
  let mar = new Float32Array(N);
  let an = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    if (ocean[i]) {
      M[i] = moistureCapacity(base[i] + currents.anomaly[i]);
      mar[i] = 1;
      an[i] = currents.anomaly[i];
    }
  }
  const pAcc = new Float32Array(N);
  const ITER = 150;
  const ACC_FROM = 90;
  const nb = new Int32Array(4);
  // 診断値（降水を積算する反復での平均）: 説明に使う。降水分布の計算には影響しない
  const dMoist = new Float32Array(N);
  const dRate = new Float32Array(N);
  const dExcess = new Float32Array(N);
  const dCold = new Float32Array(N);
  const dLift = new Float32Array(N);
  const dLee = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (ocean[i]) continue;
    dLift[i] = landElev[i] - elevUp[i];
    dLee[i] = dLift[i] < -150 ? 1 : 0;
  }
  let Mn = new Float32Array(N);
  let marN = new Float32Array(N);
  let anN = new Float32Array(N);
  for (let it = 0; it < ITER; it++) {
    for (let i = 0; i < N; i++) {
      const mUp = sampleUp(M, up, i);
      const y = (i - (i % W)) / W;
      const conv = rowConv[y];
      let pr: number;
      let m: number;
      if (ocean[i]) {
        const cap = moistureCapacity(base[i] + currents.anomaly[i]);
        m = mUp + (cap - mUp) * 0.35;
        pr = m * (0.012 + 0.05 * conv);
        m -= pr * 0.3;
        marN[i] = 1;
        anN[i] = currents.anomaly[i];
      } else {
        const anUp = sampleUp(an, up, i);
        const marUp = sampleUp(mar, up, i);
        const tLocal = base[i] + anUp * marUp - (LAPSE_RATE * landElev[i]) / 1000;
        const cap = moistureCapacity(tLocal);
        const dz = landElev[i] - elevUp[i];
        let rate = 0.015 + 0.1 * conv + 0.6 * Math.max(0, dz) / 1000;
        if (dz < -150) rate *= 0.45; // 風下の下降流（フェーン・雨陰）
        const cold = anUp < -1.5 && marUp > 0.5;
        if (cold) rate *= 0.5; // 寒流沿岸は大気が安定
        rate = Math.min(0.85, rate);
        pr = mUp * rate;
        if (it >= ACC_FROM) {
          dMoist[i] += mUp;
          dRate[i] += rate;
          if (cold) dCold[i] += 1;
        }
        // 蒸発散による水蒸気リサイクル（温暖湿潤な植生域ほど大きい → 熱帯雨林が内陸まで続く）
        const recycle = 0.5 + 0.35 * smoothstep(5, 24, tLocal);
        m = mUp - pr * (1 - recycle);
        const sat = cap * 1.3;
        if (m > sat) {
          const ex = (m - sat) * 0.7;
          pr += ex;
          m -= ex;
          if (it >= ACC_FROM) dExcess[i] += ex;
        }
        marN[i] = marUp * 0.93;
        anN[i] = anUp * 0.92;
      }
      Mn[i] = Math.max(0, m);
      if (it >= ACC_FROM) pAcc[i] += pr;
    }
    // 水平拡散（モンスーン・擾乱による混合の近似）
    for (let i = 0; i < N; i++) {
      grid.neighbors4(i, nb);
      M[i] = 0.7 * Mn[i] + 0.075 * (Mn[nb[0]] + Mn[nb[1]] + Mn[nb[2]] + Mn[nb[3]]);
    }
    [mar, marN] = [marN, mar];
    [an, anN] = [anN, an];
  }

  // 降水量 [mm]: 全球面積加重平均 = 1000 mm × 大気水分量
  let mean = 0;
  for (let i = 0; i < N; i++) mean += (pAcc[i] / (ITER - ACC_FROM)) * grid.area[i];
  const scale = (1000 * p.moisture) / Math.max(1e-9, mean);
  const pRaw = new Float32Array(N);
  for (let i = 0; i < N; i++) pRaw[i] = (pAcc[i] / (ITER - ACC_FROM)) * scale;
  // セル単位の地形起因ノイズを均す（降水域は数百 km スケールで連続）
  const precipitation = sphereBlur(pRaw, grid, 1, 1);
  const nAcc = ITER - ACC_FROM;
  const precipModel = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    precipModel[i] = pAcc[i] / nAcc;
    dMoist[i] /= nAcc;
    dRate[i] /= nAcc;
    dExcess[i] /= nAcc;
    dCold[i] /= nAcc;
  }

  const temperature = new Float32Array(N);
  const seaLevelTemp = new Float32Array(N);
  const amplitude = new Float32Array(N);
  const continentality = new Float32Array(N);
  const summerDry = new Float32Array(N);
  const summerFrac = new Float32Array(N);
  const sstAnomaly = new Float32Array(N);
  const koppen = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const lat = rowLatDeg[(i - (i % W)) / W];
    if (ocean[i]) {
      seaLevelTemp[i] = base[i] + currents.anomaly[i];
      temperature[i] = seaLevelTemp[i];
      sstAnomaly[i] = currents.anomaly[i];
      continentality[i] = 0;
      amplitude[i] = seasonalAmplitude(lat, 0) * 0.6;
      koppen[i] = Koppen.Ocean;
      continue;
    }
    const m = Math.min(1, mar[i]);
    seaLevelTemp[i] = base[i] + an[i] * m;
    temperature[i] = seaLevelTemp[i] - (LAPSE_RATE * landElev[i]) / 1000;
    continentality[i] = 1 - m;
    amplitude[i] = seasonalAmplitude(lat, continentality[i]);
    summerDry[i] = summerDryness(lat, m);
    summerFrac[i] = summerRainFraction(lat, continentality[i], summerDry[i]);
    koppen[i] = classifyKoppen(
      temperature[i],
      temperature[i] + amplitude[i] / 2,
      temperature[i] - amplitude[i] / 2,
      precipitation[i],
      summerFrac[i],
      lat,
      world.ice[i] > 50,
    );
  }

  return {
    temperature,
    seaLevelTemp,
    amplitude,
    precipitation,
    continentality,
    summerDry,
    summerFrac,
    windU,
    windV,
    currentU: currents.u,
    currentV: currents.v,
    sstAnomaly,
    koppen,
    diag: { moistureUp: dMoist, rate: dRate, excess: dExcess, coldStable: dCold, liftM: dLift, lee: dLee, precipModel, precipScale: scale },
  };
}

export const KOPPEN_INFO: Record<number, { code: string; name: string; color: [number, number, number] }> = {
  [Koppen.Ocean]: { code: '—', name: '海洋', color: [20, 40, 70] },
  [Koppen.Af]: { code: 'Af', name: '熱帯雨林気候', color: [0, 90, 200] },
  [Koppen.Aw]: { code: 'Aw', name: 'サバナ気候', color: [80, 170, 245] },
  [Koppen.BW]: { code: 'BW', name: '砂漠気候', color: [240, 60, 50] },
  [Koppen.BS]: { code: 'BS', name: 'ステップ気候', color: [245, 165, 40] },
  [Koppen.Cs]: { code: 'Cs', name: '地中海性気候', color: [250, 230, 40] },
  [Koppen.Cfa]: { code: 'Cfa', name: '温暖湿潤気候', color: [170, 225, 80] },
  [Koppen.Cfb]: { code: 'Cfb', name: '西岸海洋性気候', color: [70, 190, 70] },
  [Koppen.D]: { code: 'D', name: '亜寒帯（冷帯）気候', color: [40, 150, 160] },
  [Koppen.ET]: { code: 'ET', name: 'ツンドラ気候', color: [170, 175, 180] },
  [Koppen.EF]: { code: 'EF', name: '氷雪気候', color: [235, 240, 248] },
};
