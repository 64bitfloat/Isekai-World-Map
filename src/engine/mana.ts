// マナ物理（Phase 3B）
//
// マナは「惑星内部から湧き出し、地脈を通り、地表で大気に放出され、風で運ばれ、雨で落ち、
// 川で流され、湖や三角州で結晶化し、生物に吸収され、時間とともに散逸する」保存量として扱う。
//
//   発生源 S（地殻内）: 発散境界・リフト / 沈み込み帯の火山弧 / 高山の深い山根からの漏出 / ホットスポット
//   地殻内 U: 地脈（プレート境界の破砕帯）で伝導率が高い拡散 + ゆっくり散逸 + 地表への放出
//   大気 A : 卓越風で風下へ輸送（保存形の風上差分）+ 散逸 + 降水による洗い落とし + 生物の吸収
//   地表  : 洗い落とされたマナは川で下流へ。土壌・水辺の生物が一部を吸収、湖・河口で結晶化、残りは海へ
//
// 定常状態では「発生量 = 地殻内散逸 + 大気散逸 + 生物吸収 + 海への流出 + 土壌吸収 + 結晶化」が成り立つ（テストで検証）。
// そこから生態系（魔性生物・魔物）への作用を決める。
import { BoundaryType, Genesis, type World } from '../types/world';
import type { EcologyField } from './ecology';
import { Rng } from './random';
import { getGrid, smoothstep } from './sphere';
import { ConvergentRole } from './plates';

/** 反復回数（定常解の収束: 保存則の誤差 < 0.5% をテストで確認） */
export let CRUST_ITERS = 900;
export let AIR_ITERS = 400;
const SOR = 1.75;
export function setIters(c: number, a: number) {
  CRUST_ITERS = c;
  AIR_ITERS = a;
}

export interface Hotspot {
  lat: number;
  lon: number;
  strength: number;
}

export interface ManaBudget {
  source: number;
  crustDecay: number;
  airDecay: number;
  uptake: number;
  oceanLoss: number;
  soil: number;
  crystal: number;
}

export interface ManaField {
  /** 発生源の強さ（面積あたり） */
  source: Float32Array;
  /** 地脈（破砕帯）の強さ 0..1 */
  ley: Float32Array;
  /** 地殻内マナ濃度 */
  underground: Float32Array;
  /** 地表への放出（面積あたり） */
  emission: Float32Array;
  /** 大気中マナ濃度 */
  ambient: Float32Array;
  /** 降水による地表への沈着（面積あたり） */
  deposition: Float32Array;
  /** 河川経由で土壌・水辺に吸収された量（面積あたり） */
  soil: Float32Array;
  /** 結晶化（魔石の生成）量（面積あたり） */
  crystal: Float32Array;
  /** 生物による吸収（面積あたり） */
  uptake: Float32Array;
  /** 体感マナ指数（陸の中央値 = 1） */
  index: Float32Array;
  /** 水が下流へ運んだマナ（面積あたり）。流れ出る水がなければ 0 */
  transported: Float32Array;
  /** セルに入る水（上流からの流量 + 降水）のうち下流へ流れ出る割合 0..1。マナはこの割合だけ運ばれる */
  outFrac: Float32Array;
  /** 結晶化の原因別の量（面積あたり）: 湖・内陸の終点・乾燥地の蒸発岩・河口の三角州。合計が crystal */
  crystalBy: { lake: Float32Array; terminal: Float32Array; evaporite: Float32Array; delta: Float32Array };
  /**
   * 水中マナ濃度指数（大気の ambient・体感の index とは別。index と同じく陸（湖を除く）の中央値 = 1、manaOutput 倍。海は 0）。
   * 川・小川の水: セルを流れる水（上流からの流量 + 降水）に溶けているマナ（河川が運ぶ carry ÷ 水量）。
   * 湖: 流入したマナが、流れ出る水だけに残る形で滞留・蒸発により濃縮される（結晶化 crystalBy.lake の元になる濃さ）。
   * 河川のない陸セル: 雨水起源（洗い落とされた沈着 ÷ 降水）。上流に発生源がなければ低い＝クリーン。
   * 世界生成から決定的に再計算できるので保存しない。
   */
  waterMana: Float32Array;
  hotspots: Hotspot[];
  budget: ManaBudget;
}

/** 物理係数（世界観に合わせて調整可能） */
export const MANA = {
  /** 地殻内の拡散係数（地脈外） */
  crustDiffusion: 0.5,
  /** 地脈での伝導率の倍率 */
  leyConductivity: 7,
  /** 地殻内での散逸率 */
  crustDecay: 0.05,
  /** 地表への放出率（基本 / 高山 / 地脈） */
  emitBase: 0.05,
  emitMountain: 0.3,
  emitLey: 0.12,
  /**
   * 現役のホットスポット火山の火道からの放出率（地形モデル 3 だけ。次の作業 6 周目、仮置き）。
   * プルームの範囲（PLUME_RADIUS_KM）で exp(-(km/r)²) を掛けて放出率に足す。高山の放出 emitMountain（0.3）の 10 倍:
   * 開いた火道では、プルームのマナが地殻内で広く拡散する前に地表へ噴き出す
   */
  emitVent: 3,
  /**
   * マントルプルーム（ホットスポット）の発生量の倍率（地形モデル 3 だけ。次の作業 6 周目、仮置き）。
   * 版 3 は超大陸の分裂でリフト・衝突の弱〜中程度の発生源が陸に広く散らばり、正規化の分母（陸の中央値）が版 2 の約 2 倍になる
   * （terra-42 で陸の放出の中央値 0.034 → 0.069）。プルームの相対的な突出を版 2 並みに戻すための倍率
   */
  plumeGainV3: 3,
  /** 大気中での散逸率 */
  airDecay: 0.3,
  /** 降水 1000mm あたりの洗い落とし率 */
  washout: 0.6,
  /** NPP 1000 g/m²/年 あたりの生物吸収率 */
  bioUptake: 0.4,
  /** 風による輸送の強さ（セル / 単位時間, 風速 1 あたり） */
  windTransport: 10,
  /** 河川を 1 セル流れるごとに土壌・水辺の生物が吸収する割合 */
  riparianAbsorb: 0.12,
  /** 湖での結晶化率（湿潤 / 乾燥した塩湖） */
  lakeCrystalWet: 0.6,
  lakeCrystalArid: 0.9,
  /** 河口（三角州）での結晶化率 */
  deltaCrystal: 0.15,
  /** 乾燥地で蒸発により残ったマナが結晶化する割合（残りは土壌へ） */
  evaporiteCrystal: 0.5,
  /**
   * 湖の濃縮の上限: 流れ出る水が入る水のこの割合を下回っても、これ以上は濃くならない（結晶化して沈むため）。
   * 内陸湖・塩原の終点（流出 0）は 1 / 0.1 = 10 倍まで濃縮。仮置き
   */
  lakeMinOutFrac: 0.1,
};

/**
 * 飲用できる水の水中マナ濃度指数の上限（仮置き。waterMana は陸（湖を除く）の中央値 = 1）。
 * これ以下の水は人間が飲める。超えると硫黄泉の水のように、飲み続けると体調を崩す（薄ければ平気、濃いとまずい）。
 * 居住適性・人口・歴史の計算には使わない（表示と監査だけ）。
 */
export const DRINKABLE_WATER_MANA_MAX = 2;

/** 水中マナ濃度指数が飲用できる範囲か（閾値は仮置き: DRINKABLE_WATER_MANA_MAX） */
export function isDrinkable(waterMana: number): boolean {
  return waterMana <= DRINKABLE_WATER_MANA_MAX;
}

/**
 * 地殻の活動性の目安（仮置きの係数。docs/fix-report.md「次の作業 1 周目」に一覧）。
 * 成因タグ（地形モデル 3）はまだないので、既存の境界情報（種別・距離・収束速度・上盤/衝突の役割）と
 * ホットスポットへの近さだけから決める。活動帯から ACTIVITY_FAR_KM を超えて離れた山は活動性ほぼ 0（古い山地として扱う）。
 */
export const ACTIVITY = {
  /** これより遠い境界の影響は 0 にする [km]（仮置き） */
  farKm: 700,
  /** 発散境界・リフト: 活動性 1 とみなす距離 [km]（ここから farKm へ滑らかに 0 へ。仮置き） */
  riftNearKm: 150,
  /** 沈み込みの火山弧（上盤側）: 活動性 1 とみなす距離 [km]（仮置き） */
  arcNearKm: 200,
  /** 大陸衝突帯: 活動性 1 とみなす距離 [km]（仮置き） */
  collisionNearKm: 150,
  /** 衝突帯の収束速度（正規化）がこの範囲で 0 → 1（収束が続いている衝突帯ほど活動的。仮置き） */
  collisionConv: [0.1, 0.35] as [number, number],
  /** ホットスポットの活動半径の目安 [km]（exp(-(km/r)²)。仮置き） */
  hotspotKm: 400,
};

/** 2 点（単位ベクトルのセル i と緯度経度）の大円距離 [km] */
function hotspotKm(i: number, h: Hotspot): number {
  const g = getGrid();
  const la = (h.lat * Math.PI) / 180, lo = (h.lon * Math.PI) / 180;
  const dot = g.vx[i] * Math.cos(la) * Math.cos(lo) + g.vy[i] * Math.cos(la) * Math.sin(lo) + g.vz[i] * Math.sin(la);
  return Math.acos(Math.max(-1, Math.min(1, dot))) * 6371;
}

/**
 * 地殻の活動性 0..1。活動的: 発散境界・リフト近傍、沈み込みの火山弧（上盤側）、収束が続く衝突帯、現役のホットスポット近傍。
 * 各要素の「確率的な和」1 − Π(1 − a) で合成する。境界からもホットスポットからも遠い所はほぼ 0。
 */
export function tectonicActivity(world: World, i: number, hotspots: Hotspot[]): number {
  const b = world.boundary;
  const near = b.nearest[i] >= 0 ? b.nearest[i] : i;
  const bt = b.type[near];
  const d = b.distanceKm[i];
  const role = b.role[near];
  const conv = b.convergence[near];
  const A = ACTIVITY;
  const rift = bt === BoundaryType.Divergent ? smoothstep(A.farKm, A.riftNearKm, d) : 0;
  const arc = bt === BoundaryType.Convergent && conv > 0.1 && role === ConvergentRole.Overriding ? smoothstep(A.farKm, A.arcNearKm, d) : 0;
  const collision = bt === BoundaryType.Convergent && role === ConvergentRole.Collision
    ? smoothstep(A.farKm, A.collisionNearKm, d) * smoothstep(A.collisionConv[0], A.collisionConv[1], conv) : 0;
  let rest = (1 - rift) * (1 - arc) * (1 - collision);
  for (const h of hotspots) rest *= 1 - Math.exp(-((hotspotKm(i, h) / A.hotspotKm) ** 2));
  return Math.max(0, Math.min(1, 1 - rest));
}

/**
 * 成因ごとの、高山項・高山の放出に使う活動性の上限（mana.ts manaSourceParts）。
 * 二次隆起がその場の高さの主因（タグが付く）のときだけ効く。活動していない山地は高くてもマナを漏らさない。
 * 断層隆起（活動中のリフトの肩）は、マグマを伴わない地熱として弱い放出だけを許す（判断: 完全にクリーンにはしない）
 */
export const GENESIS_ACTIVITY_CAP: Record<number, number> = {
  [Genesis.FaultBlock]: 0.3,
  [Genesis.RiftedMargin]: 0.1,
  [Genesis.Remnant]: 0.05,
  [Genesis.HotspotExtinct]: 0.1,
  [Genesis.Isostatic]: 0.05,
};

/** 高山項・高山の放出に使う活動性（地形モデル 3 の成因タグで上限をかける。タグなし・版 1・2 の世界はそのまま） */
export function reliefActivity(world: World, i: number, activity: number): number {
  const t = world.secondary?.genesis[i] ?? 0;
  const cap = GENESIS_ACTIVITY_CAP[t];
  return cap === undefined ? activity : Math.min(activity, cap);
}

/**
 * 地殻から地表への放出率（1 / 年）。高山の放出も活動している山だけ（古い山地では断層が閉じていて地表へ抜けにくい）。
 * elev: 標高 [m]、activity: 地殻の活動性 0..1（tectonicActivity）、ley: 地脈 0..1
 */
export function manaEmitRate(elev: number, activity: number, ley: number): number {
  return MANA.emitBase + MANA.emitMountain * smoothstep(1000, 4000, elev) * activity + MANA.emitLey * ley;
}

/**
 * 発生源の内訳（説明用にも使う）。activity は境界・ホットスポットから決めた地殻の活動性、
 * reliefActivity は高山項・高山の放出に掛けた活動性（地形モデル 3 で、活動していない二次地形が主因の所は上限をかける）
 */
export function manaSourceParts(world: World, i: number, hotspots: Hotspot[]): { rift: number; arc: number; collision: number; mountain: number; hotspot: number; activity: number; reliefActivity: number } {
  const b = world.boundary;
  const near = b.nearest[i] >= 0 ? b.nearest[i] : i;
  const bt = b.type[near];
  const d = b.distanceKm[i];
  const e = world.elevation[i];
  // 発散境界・リフト: マントル上昇流の真上
  const rift = bt === BoundaryType.Divergent ? Math.exp(-d / 250) : 0;
  // 火山弧: 沈み込むスラブから脱水したマナがマグマと上昇する。上盤側だけ（沈み込む側・大陸衝突では生じない）
  const role = b.role[near];
  const arc = bt === BoundaryType.Convergent && b.convergence[near] > 0.1 && role === ConvergentRole.Overriding ? 0.5 * smoothstep(650, 200, d) : 0;
  // 衝突圧: 大陸どうしが押し合う境界では、圧縮された地殻からマナが絞り出される（火山弧とは別の発生項）
  const collision = bt === BoundaryType.Convergent && b.convergence[near] > 0.1 && role === ConvergentRole.Collision ? 0.3 * smoothstep(700, 150, d) : 0;
  // 高山: 活動している造山帯・火山帯の高山だけ、厚い山根が深部の地脈に届き、断層からマナが漏れ出す。
  // 活動していない（境界・ホットスポットから遠い）古い山地は標高が高くてもマナを漏らさない
  const activity = tectonicActivity(world, i, hotspots);
  const relief = reliefActivity(world, i, activity);
  const mountain = 0.8 * smoothstep(1500, 5000, e) * relief;
  // ホットスポット: マントルプルーム
  let hotspot = 0;
  const gain = (world.params?.terrainVersion ?? 1) >= 3 ? MANA.plumeGainV3 : 1;
  for (const h of hotspots) hotspot += gain * h.strength * Math.exp(-((hotspotKm(i, h) / PLUME_RADIUS_KM) ** 2));
  return { rift, arc, collision, mountain, hotspot, activity, reliefActivity: relief };
}

/** マントルプルームの発生源の広がり [km]（exp(-(km/r)²)。火道の放出の範囲にも使う） */
export const PLUME_RADIUS_KM = 350;

/**
 * 現役のホットスポット火山の火道の強さ 0..1（地形モデル 3 の火山列の現役の火山だけ。版 1・2 の世界は 0）。
 * 現役の火山からの距離 km で exp(-(km/PLUME_RADIUS_KM)²) の最大
 */
export function ventAt(world: World, i: number): number {
  const vols = world.secondary?.volcanoes;
  if (!vols) return 0;
  const g = getGrid();
  let best = 0;
  for (const vo of vols) {
    if (!vo.active) continue;
    const dot = g.vx[i] * g.vx[vo.cell] + g.vy[i] * g.vy[vo.cell] + g.vz[i] * g.vz[vo.cell];
    const km = Math.acos(Math.max(-1, Math.min(1, dot))) * 6371;
    best = Math.max(best, Math.exp(-((km / PLUME_RADIUS_KM) ** 2)));
  }
  return best;
}

export function generateHotspots(seed: string): Hotspot[] {
  const rng = new Rng(seed).fork('mana-hotspot');
  const n = 6 + rng.int(0, 4);
  const out: Hotspot[] = [];
  for (let k = 0; k < n; k++) {
    const [x, y, z] = rng.unitVector();
    out.push({ lat: (Math.asin(z) * 180) / Math.PI, lon: (Math.atan2(y, x) * 180) / Math.PI, strength: rng.range(0.8, 1.6) });
  }
  return out;
}

export function emptyMana(N: number): ManaField {
  const f = () => new Float32Array(N);
  return {
    source: f(), ley: f(), underground: f(), emission: f(), ambient: f(), deposition: f(), soil: f(), crystal: f(),
    uptake: f(), index: f(), transported: f(), outFrac: f(),
    crystalBy: { lake: f(), terminal: f(), evaporite: f(), delta: f() }, waterMana: f(), hotspots: [],
    budget: { source: 0, crustDecay: 0, airDecay: 0, uptake: 0, oceanLoss: 0, soil: 0, crystal: 0 },
  };
}

export function computeMana(world: World, eco: EcologyField): ManaField {
  const g = getGrid();
  const { W, H, N } = g;
  const M = MANA;
  // 系は線形なので噴出量 1 で解き、最後に倍率を掛ける（指数は「標準的な世界の陸の中央値 = 1」）
  const out = 1;
  const k = Math.max(0, world.params.manaOutput);
  const hotspots = generateHotspots(world.params.seed);
  const elev = world.elevation;
  const c = world.climate;
  const hyd = world.hydrology;
  const area = new Float64Array(N);
  const cosLat = new Float64Array(H);
  for (let y = 0; y < H; y++) cosLat[y] = Math.max(0.02, Math.cos(g.rowLat[y]));
  for (let i = 0; i < N; i++) area[i] = cosLat[Math.floor(i / W)];

  const source = new Float32Array(N);
  const ley = new Float32Array(N);
  const emitRate = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const p = manaSourceParts(world, i, hotspots);
    source[i] = out * (p.rift + p.arc + p.collision + p.mountain + p.hotspot);
    ley[i] = Math.exp(-world.boundary.distanceKm[i] / 200);
    // 高山の放出も活動している山だけ（古い山地では断層が閉じていて地表へ抜けにくい）
    // 地形モデル 3: 現役のホットスポット火山の火道からも放出する（版 1・2 は ventAt = 0）
    emitRate[i] = manaEmitRate(elev[i], p.reliefActivity, ley[i]) + M.emitVent * ventAt(world, i);
  }

  // ---------------- 地殻内: 拡散（地脈で高伝導）の定常解（ガウス・ザイデル）
  const K = new Float64Array(N);
  for (let i = 0; i < N; i++) K[i] = M.crustDiffusion * (1 + (M.leyConductivity - 1) * ley[i]);
  // 東向き・南向きのコンダクタンス（正距円筒格子の面の長さ / 中心間距離）
  const cE = new Float64Array(N), cS = new Float64Array(N);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const e = y * W + ((x + 1) % W);
      // 極付近で東西の幅が 0 に近づくと拡散が硬くなり収束しないので、幅の下限を設ける
      cE[i] = ((K[i] + K[e]) / 2) / Math.max(0.12, cosLat[y]);
      if (y < H - 1) {
        const s = i + W;
        const midCos = Math.cos((g.rowLat[y] + g.rowLat[y + 1]) / 2);
        cS[i] = ((K[i] + K[s]) / 2) * midCos;
      }
    }
  }
  const U = new Float64Array(N);
  for (let it = 0; it < CRUST_ITERS; it++) {
    const rev = it % 2 === 1;
    for (let k = 0; k < N; k++) {
      const i = rev ? N - 1 - k : k;
      const x = i % W, y = (i - x) / W;
      const wI = y * W + ((x - 1 + W) % W);
      const eI = y * W + ((x + 1) % W);
      let num = source[i] * area[i] + cE[i] * U[eI] + cE[wI] * U[wI];
      let den = area[i] * (M.crustDecay + emitRate[i]) + cE[i] + cE[wI];
      if (y < H - 1) { num += cS[i] * U[i + W]; den += cS[i]; }
      if (y > 0) { num += cS[i - W] * U[i - W]; den += cS[i - W]; }
      // 過緩和（SOR）で収束を早める
      U[i] += SOR * (num / den - U[i]);
    }
  }
  const emission = new Float32Array(N);
  for (let i = 0; i < N; i++) emission[i] = emitRate[i] * U[i];

  // ---------------- 大気: 風による保存形の輸送 + 散逸 + 洗い落とし + 生物吸収
  const wash = new Float64Array(N);
  const bio = new Float64Array(N);
  const rx = new Float64Array(N), ry = new Float64Array(N);
  const dx = new Int32Array(N), dy = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    const y = Math.floor(i / W);
    const x = i % W;
    wash[i] = (M.washout * c.precipitation[i]) / 1000;
    bio[i] = elev[i] >= 0 ? (M.bioUptake * eco.npp[i]) / 1000 : 0.1 * M.bioUptake;
    const u = c.windU[i], v = c.windV[i];
    rx[i] = (M.windTransport * Math.abs(u)) / cosLat[y];
    dx[i] = y * W + ((x + (u >= 0 ? 1 : -1) + W) % W);
    const ty = v >= 0 ? y - 1 : y + 1;
    if (ty < 0 || ty >= H) { ry[i] = 0; dy[i] = i; }
    else { ry[i] = M.windTransport * Math.abs(v); dy[i] = ty * W + x; }
  }
  const A = new Float64Array(N);
  const removal = new Float64Array(N);
  for (let i = 0; i < N; i++) removal[i] = area[i] * (M.airDecay + wash[i] + bio[i] + rx[i] + ry[i]);
  const inflow = new Float64Array(N);
  for (let it = 0; it < AIR_ITERS; it++) {
    // 流入の集計（ヤコビ）→ 更新
    inflow.fill(0);
    for (let j = 0; j < N; j++) {
      const a = area[j] * A[j];
      inflow[dx[j]] += a * rx[j];
      if (ry[j] > 0) inflow[dy[j]] += a * ry[j];
    }
    for (let i = 0; i < N; i++) A[i] = (emission[i] * area[i] + inflow[i]) / removal[i];
  }

  // ---------------- 地表: 沈着 → 河川で下流へ → 土壌吸収・結晶化・海へ
  const deposition = new Float32Array(N);
  const uptake = new Float32Array(N);
  const soil = new Float32Array(N);
  const crystal = new Float32Array(N);
  const byLake = new Float32Array(N), byTerminal = new Float32Array(N), byEvaporite = new Float32Array(N), byDelta = new Float32Array(N);
  const budget: ManaBudget = { source: 0, crustDecay: 0, airDecay: 0, uptake: 0, oceanLoss: 0, soil: 0, crystal: 0 };
  const carry = new Float64Array(N);
  /** 下流へ運ばれたマナ（診断用） */
  const transported = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    budget.source += source[i] * area[i];
    budget.crustDecay += M.crustDecay * U[i] * area[i];
    budget.airDecay += M.airDecay * A[i] * area[i];
    budget.uptake += bio[i] * A[i] * area[i];
    uptake[i] = bio[i] * A[i];
    const dep = wash[i] * A[i];
    deposition[i] = dep;
    if (elev[i] < 0) budget.oceanLoss += dep * area[i];
    else carry[i] = dep * area[i];
  }
  // 水が運べるのは流れ出る水に溶けた分だけ: セルに入る水（上流からの流量 + 降水）のうち、
  // 下流へ流れ出る割合 outFrac だけマナを運ぶ。蒸発した水のマナは残る（流量 0 なら移送 0）。
  const planetAreaKm2 = 4 * Math.PI * 6371 * 6371;
  const waterIn = new Float64Array(N);
  for (const i of hyd.order) {
    const j = hyd.flowTo[i];
    if (j >= 0 && elev[j] >= 0) waterIn[j] += hyd.flux[i];
  }
  const outFrac = new Float32Array(N);
  /** セルを通る水（上流からの流量 + 降水）[m³/s]。水中マナ濃度の分母 */
  const waterTot = new Float64Array(N);
  for (const i of hyd.order) {
    // 降水量も水文と同じ面積（g.area は全球に対する割合）で m³/s に換算する
    const rain = (c.precipitation[i] * g.area[i] * planetAreaKm2) / 31536;
    waterTot[i] = waterIn[i] + rain;
    if (hyd.flowTo[i] < 0) continue; // 内陸湖・塩原の終点: 流れ出さない
    outFrac[i] = Math.min(1, hyd.flux[i] / Math.max(1e-9, waterIn[i] + rain));
  }
  /** 水中マナ濃度（正規化前）: 運ばれるマナ ÷ 水量 */
  const waterRaw = new Float64Array(N);
  // 実際の流向で上流 → 下流の順に処理
  for (const i of hyd.order) {
    let m = carry[i];
    if (m <= 0) continue;
    const isLake = hyd.lake[i] === 1;
    const arid = c.koppen[i] === 3 || c.koppen[i] === 4; // BW / BS
    const wt = Math.max(1e-9, waterTot[i]);
    // 湖: 流入したマナが流れ出る水だけに残る（蒸発・滞留で濃縮。流出が少ないほど濃く、上限は lakeMinOutFrac）
    if (isLake) waterRaw[i] = m / Math.max(hyd.flowTo[i] < 0 ? 0 : hyd.flux[i], M.lakeMinOutFrac * wt);
    if (isLake) {
      const cr = m * (arid ? M.lakeCrystalArid : M.lakeCrystalWet);
      crystal[i] += cr / area[i];
      byLake[i] += cr / area[i];
      budget.crystal += cr;
      m -= cr;
    }
    const ab = m * M.riparianAbsorb;
    soil[i] += ab / area[i];
    budget.soil += ab;
    m -= ab;
    // 川・小川・雨水: 岸の吸収の後、セルを通る水に溶けている濃さ（上流のない所は降水に洗い落とされた分だけ）
    if (!isLake) waterRaw[i] = m / wt;
    // 流れ出る水に溶けた分だけが下流へ。残りは湖なら結晶化、陸なら土壌に貯まる
    const moved = m * outFrac[i];
    const stay = m - moved;
    if (stay > 0) {
      // 湖と内陸の終点では結晶化。乾燥地では蒸発した水に溶けていたマナの一部が地表で結晶化（蒸発岩）、
      // 残りは土壌に貯まる
      const cr = isLake || hyd.flowTo[i] < 0 ? stay : arid ? stay * M.evaporiteCrystal : 0;
      crystal[i] += cr / area[i];
      if (isLake) byLake[i] += cr / area[i];
      else if (hyd.flowTo[i] < 0) byTerminal[i] += cr / area[i];
      else byEvaporite[i] += cr / area[i];
      budget.crystal += cr;
      soil[i] += (stay - cr) / area[i];
      budget.soil += stay - cr;
    }
    transported[i] = moved;
    const j = hyd.flowTo[i];
    if (j < 0 || moved <= 0) continue;
    if (elev[j] < 0) {
      // 河口: 三角州で一部が結晶化し、残りは海へ
      const cr = moved * M.deltaCrystal;
      crystal[i] += cr / area[i];
      byDelta[i] += cr / area[i];
      budget.crystal += cr;
      budget.oceanLoss += moved - cr;
    } else {
      carry[j] += moved;
    }
  }

  // ---------------- 体感マナ指数: 大気 + 湧出口（泉）+ 土壌に染みたマナ。陸の中央値で正規化
  const raw = new Float64Array(N);
  for (let i = 0; i < N; i++) raw[i] = A[i] + 0.6 * emission[i] + 0.5 * soil[i];
  const landVals: number[] = [];
  for (let i = 0; i < N; i++) if (elev[i] >= 0) landVals.push(raw[i]);
  landVals.sort((a, b) => a - b);
  const median = landVals.length ? landVals[Math.floor(landVals.length / 2)] : 1;
  const index = new Float32Array(N);
  for (let i = 0; i < N; i++) index[i] = raw[i] / (median || 1);

  // ---------------- 水中マナ濃度指数: index と同じ流儀で、陸（湖を除く）の中央値 = 1 に正規化し、その後に倍率 k を掛ける（仮置き）
  const waterVals: number[] = [];
  for (let i = 0; i < N; i++) if (elev[i] >= 0 && !hyd.lake[i]) waterVals.push(waterRaw[i]);
  waterVals.sort((a, b) => a - b);
  const waterMedian = waterVals.length ? waterVals[Math.floor(waterVals.length / 2)] : 1;
  const waterMana = new Float32Array(N);
  for (let i = 0; i < N; i++) waterMana[i] = elev[i] >= 0 ? waterRaw[i] / (waterMedian || 1) : 0;

  const scale = (a: Float32Array) => {
    for (let i = 0; i < a.length; i++) a[i] *= k;
    return a;
  };
  for (const key of Object.keys(budget) as (keyof ManaBudget)[]) budget[key] *= k;
  return {
    source: scale(source), ley, underground: scale(Float32Array.from(U)), emission: scale(emission), ambient: scale(Float32Array.from(A)),
    deposition: scale(deposition), soil: scale(soil), crystal: scale(crystal), uptake: scale(uptake), index: scale(index), hotspots, budget,
    transported: scale(Float32Array.from(transported, (v, i) => v / area[i])),
    outFrac,
    crystalBy: { lake: scale(byLake), terminal: scale(byTerminal), evaporite: scale(byEvaporite), delta: scale(byDelta) },
    waterMana: scale(waterMana),
  };
}

/** マナ濃度の段階 */
export function manaLevel(index: number): { name: string; note: string } {
  if (index < 0.4) return { name: '希薄', note: '魔法はほとんど働かない' };
  if (index < 1.5) return { name: '普通', note: '日常的な魔法が使える' };
  if (index < 3) return { name: '濃い', note: '大規模な魔術が成立し、生物に魔性が現れる' };
  if (index < 6) return { name: '極めて濃い', note: '魔物が群れをなし、植生も変質する' };
  return { name: '魔境', note: '人の定住が困難なほどマナが飽和している' };
}
