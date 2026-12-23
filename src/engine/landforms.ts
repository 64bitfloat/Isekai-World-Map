// 地形モデル 3: 成因タグ付きの二次地形
//
// 基盤 + テクトニクス隆起（プレート境界の主山脈）の上に、一段小さい隆起（目安 500〜2,500 m 級）を足す。
// 起きる場所は物理の条件で決め、細部（途切れ方・高さのばらつき）はシードのノイズで決める（条件付きランダム）。
//  1a 断層隆起（地塁・傾動地塊）: 発散境界・リフトの肩（境界から 100〜600 km、引張場）。断層側が急な非対称の断面
//      - 活動中のリフト（今の発散境界が大陸地殻を割っている所）
//      - 超大陸の分裂で裂けた大陸縁（分裂で開いた新生海洋地殻からの距離。今は大陸縁で活動していない）
//  1b 侵食残存山地: 超大陸を作った大陸核どうしの縫合帯・大陸核の縁（supercontinent.ts から運ばれた古い構造）のうち、
//      今のプレート境界から遠い内陸。丸みを帯びた低山
//  1c ホットスポット火山列: マナのホットスポット（mana.ts generateHotspots）から、乗っているプレートの運動の逆向き
//      （過去の通過軌跡）に火山体を並べる。年齢 = 距離 / 速さ、古いほど低く小さい。現役付近だけ活動的
//  1d アイソスタシー隆起: 旧氷床域（今の氷床の縁〜内側、高緯度側）の緩やかなドーム状の隆起。縁に湖沼帯ができる窪地
// 係数はすべて仮置き（docs/fix-report.md「次の作業 3 周目」に一覧）。
import { BoundaryType, Genesis, type SecondaryTerrain, type World } from '../types/world';
import { iceLatitudeFor } from './elevation';
import { generateHotspots, type Hotspot } from './mana';
import { Noise3D } from './noise';
import { getGrid, smoothstep, sphereBlur } from './sphere';

/** 二次地形の係数（正規化高度単位。参考: 大陸衝突の主山脈の峰 0.27、陸弧 0.27、リフト肩 0.04。仮置き） */
export const LANDFORM = {
  /** 1a 断層隆起 */
  fault: { amp: 0.045, nearKm: 100, crestKm: 170, farKm: 600 },
  /** 1a 裂けた大陸縁のリフトの肩 */
  margin: { amp: 0.045, nearKm: 100, crestKm: 190, farKm: 600 },
  /** 1b 侵食残存山地: 今のプレート境界からこの距離 [km] で 0 → 1（内陸ほど残る） */
  remnant: { amp: 0.075, boundaryKm: [250, 500] as [number, number], edgeWeight: 0.7 },
  /** 1c ホットスポット火山列 */
  hotspot: { amp: 0.12, spacingKm: 260, maxAgeMyr: 80, decayMyr: 22, activeMyr: 5, radiusKm: 120, minSpeedCm: 0.3 },
  /** 1d アイソスタシー隆起: ドームの高さ、縁の窪地の深さ（ドームの高さに対する割合）、ドームの立ち上がり・最大・縁の窪地の位置（今の氷床の縁から何度低緯度側か。次の作業 6 周目） */
  isostatic: { amp: 0.028, rimDepth: 0.4, domeFromDeg: 14, domeFullDeg: 5, rimDeg: 15 },
  /** 成因タグを付ける二次隆起の下限（正規化高度単位） */
  tagMin: 0.012,
};

// 成因ごとの活動性の上限（GENESIS_ACTIVITY_CAP）と reliefActivity は mana.ts に置く（mana.ts → landforms.ts の循環参照を避ける）
export { GENESIS_ACTIVITY_CAP, reliefActivity } from './mana';

/** 成因の説明（地点・州の説明に使う） */
export const GENESIS_INFO: Record<number, { name: string; short: string; explain: string; mana: string; active: boolean }> = {
  [Genesis.FaultBlock]: {
    name: '断層隆起（地塁）', short: 'リフトの肩の地塁', active: true,
    explain: 'リフト（大陸が裂けつつある発散境界）の肩が断層で持ち上がった地塁。断層側が急で、反対側はなだらかに傾く',
    mana: 'マグマは伴わないが地熱があり、マナはわずかに漏れる（温泉のような弱い湧出）',
  },
  [Genesis.RiftedMargin]: {
    name: '大陸縁の地塁（古いリフトの肩）', short: '裂けた大陸縁の地塁', active: false,
    explain: '超大陸が裂けたときのリフトの肩が断層で持ち上がり、海が開いた今も大陸縁の高まりとして残っている',
    mana: '裂け目はもう海の中央へ遠ざかり、活動していない。マナはほとんど漏れていない',
  },
  [Genesis.Remnant]: {
    name: '侵食残存山地', short: '古い造山帯の名残', active: false,
    explain: '超大陸ができたときに大陸核どうしがぶつかった古い造山帯（縫合帯・大陸核の縁）が、侵食で削られて残った丸みのある低い山地',
    mana: '断層が閉じていて、マナはほとんど漏れていない。湧き水はきれい',
  },
  [Genesis.HotspotActive]: {
    name: 'ホットスポット火山（現役）', short: '現役のホットスポット火山', active: true,
    explain: 'マントルプルームの真上で今も活動している火山',
    mana: 'マントルプルームとともにマナが噴き上がる',
  },
  [Genesis.HotspotExtinct]: {
    name: 'ホットスポット火山列の古い火山', short: '古いホットスポット火山', active: false,
    explain: 'プレートがマントルプルームの上を通り過ぎた軌跡に並ぶ火山。プルームから離れて活動を止め、古いものほど侵食で低い',
    mana: '活動を止めた火山で、マナはほとんど漏れていない',
  },
  [Genesis.Isostatic]: {
    name: 'アイソスタシー隆起', short: '氷床が溶けて浮き上がった台地', active: false,
    explain: 'かつての氷床の重しが取れて、地殻がゆっくり浮き上がった緩やかな台地。縁には湖沼の多い窪地ができる',
    mana: 'マナとは関係のない隆起で、マナはほとんど漏れていない',
  },
};

/** 2 つの単位ベクトルの大円距離 [km] */
const angKm = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) =>
  Math.acos(Math.max(-1, Math.min(1, ax * bx + ay * by + az * bz))) * 6371;

/** 単位ベクトル v を軸 a まわりに角 t 回す */
function rotate(v: [number, number, number], a: [number, number, number], t: number): [number, number, number] {
  const c = Math.cos(t), s = Math.sin(t);
  const d = a[0] * v[0] + a[1] * v[1] + a[2] * v[2];
  const cx = a[1] * v[2] - a[2] * v[1], cy = a[2] * v[0] - a[0] * v[2], cz = a[0] * v[1] - a[1] * v[0];
  return [v[0] * c + cx * s + a[0] * d * (1 - c), v[1] * c + cy * s + a[1] * d * (1 - c), v[2] * c + cz * s + a[2] * d * (1 - c)];
}

const hotspotVec = (h: Hotspot): [number, number, number] => {
  const la = (h.lat * Math.PI) / 180, lo = (h.lon * Math.PI) / 180;
  return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
};

/** 非対称の断面（断層側 = 近い側が急、遠い側はなだらか）: 境界からの距離 d [km] */
function tiltProfile(d: number, near: number, crest: number, far: number): number {
  if (d <= near || d >= far) return 0;
  return d < crest ? smoothstep(near, crest, d) : 1 - smoothstep(crest, far, d);
}

/**
 * 二次地形を計算する（地形モデル 3 の世界だけ。world.paleo がなければ null）。
 * tect: テクトニクス隆起（成因タグは二次隆起がそれを上回るセルだけに付ける）
 */
export function computeSecondary(world: World, noise: Noise3D, tect: Float32Array): SecondaryTerrain | null {
  const paleo = world.paleo;
  if (!paleo) return null;
  const g = getGrid();
  const N = g.N;
  const b = world.boundary;
  const crust = world.crust;
  const L = LANDFORM;
  const fault = new Float32Array(N), margin = new Float32Array(N), remnantRaw = new Float32Array(N), iso = new Float32Array(N);
  const hotA = new Float32Array(N), hotE = new Float32Array(N);
  const volcanoAge = new Float32Array(N).fill(-1);
  const iceLat = iceLatitudeFor(world.params.globalTemperature);
  for (let i = 0; i < N; i++) {
    const x = g.vx[i], y = g.vy[i], z = g.vz[i];
    const cont = smoothstep(0.45, 0.7, crust[i]);
    if (cont <= 0) continue;
    // 軸方向に途切れさせるノイズ（低周波）
    const seg = smoothstep(-0.12, 0.28, noise.fbm(x * 4.1 + 31.7, y * 4.1 - 12.3, z * 4.1 + 6.6, 3));
    // 1a 活動中のリフトの肩: 最寄りの境界が発散（相対運動が離れる向き）で、大陸地殻を割っている
    const src = b.nearest[i];
    if (src >= 0 && b.type[src] === BoundaryType.Divergent && b.convergence[src] < 0) {
      const oc = b.otherCell[src];
      if (crust[src] > 0.45 || (oc >= 0 && crust[oc] > 0.45)) {
        const s = Math.min(1, 0.4 - b.convergence[src] * 3);
        fault[i] = L.fault.amp * s * tiltProfile(b.distanceKm[i], L.fault.nearKm, L.fault.crestKm, L.fault.farKm) * seg * cont;
      }
    }
    // 1a 裂けた大陸縁のリフトの肩（分裂で開いた海からの距離）
    margin[i] = L.margin.amp * tiltProfile(paleo.riftKm[i], L.margin.nearKm, L.margin.crestKm, L.margin.farKm) * seg * cont;
    // 1b 侵食残存山地: 縫合帯・大陸核の縁のうち、今の境界から遠い内陸
    const old = Math.max(paleo.suture[i], L.remnant.edgeWeight * paleo.cratonEdge[i]);
    if (old > 0.02) {
      const interior = smoothstep(L.remnant.boundaryKm[0], L.remnant.boundaryKm[1], b.distanceKm[i]);
      // 丸い低山: 低周波の滑らかなノイズで山塊ごとに途切れさせ、後でぼかして頂部を丸める
      const lump = smoothstep(-0.2, 0.35, noise.fbm(x * 3.3 - 8.1, y * 3.3 + 17.9, z * 3.3 - 2.4, 3));
      remnantRaw[i] = L.remnant.amp * old * interior * lump * cont;
    }
    // 1d アイソスタシー隆起: 今の氷床の縁（iceLat）より domeFromDeg（14）度低緯度側から立ち上がり domeFullDeg（5）度で最大のドーム（旧氷床の厚かった中心側。次の作業 6 周目に 20→9 度から変更）。今の氷床の下は重しが残るので低め
    const a = Math.abs(g.latDeg(i));
    const dome = smoothstep(iceLat - L.isostatic.domeFromDeg, iceLat - L.isostatic.domeFullDeg, a) * (1 - 0.6 * smoothstep(iceLat, iceLat + 12, a));
    const rimU = (a - (iceLat - L.isostatic.rimDeg)) / 3;
    const rim = Math.exp(-rimU * rimU);
    const wav = 0.75 + 0.25 * noise.fbm(x * 2.2 + 3.3, y * 2.2 + 41.1, z * 2.2 - 9.9, 3);
    iso[i] = L.isostatic.amp * (dome * wav - L.isostatic.rimDepth * rim) * cont;
  }
  // 丸みを帯びた形にする（侵食で削れた山地: 頂部がなだらか）。
  // ぼかしで内陸条件（境界から boundaryKm[0] 以上）の外へ広がった分は落とす（監査C34・Codexレビュー指摘）
  const remnant = sphereBlur(remnantRaw, g, 1, 1);
  for (let i = 0; i < N; i++) if (b.distanceKm[i] < L.remnant.boundaryKm[0]) remnant[i] = 0;

  // 1c ホットスポット火山列
  const hotspots = generateHotspots(world.params.seed);
  const volcanoes: SecondaryTerrain['volcanoes'] = [];
  const H = L.hotspot;
  hotspots.forEach((h, hi) => {
    const p0 = hotspotVec(h);
    const start = g.vecToIndex(p0[0], p0[1], p0[2]);
    const plate = world.plates[world.plateId[start]];
    const pole = plate.eulerPole;
    const w = plate.angularVelocity;
    // ホットスポットでのプレートの速さ [km/Myr]
    const sinA = Math.sqrt(Math.max(0, 1 - (pole[0] * p0[0] + pole[1] * p0[1] + pole[2] * p0[2]) ** 2));
    const kmPerMyr = w * sinA * 6371;
    const speedCm = kmPerMyr / 10;
    const ages: number[] = [0];
    if (speedCm >= H.minSpeedCm) {
      const dt = H.spacingKm / kmPerMyr;
      for (let t = dt; t <= H.maxAgeMyr; t += dt) ages.push(t);
    }
    for (const age of ages) {
      // 年齢 age の火山: そのときプルームの上にあった地殻は、プレートと共に回転して今は R(ω·age) p0 にある
      const v = age === 0 ? p0 : rotate(p0, pole, w * age);
      const cell = g.vecToIndex(v[0], v[1], v[2]);
      // 軌跡が別のプレートへ入ったら、その先は沈み込んだか別のプレートの上（列はそこで終わる）
      if (world.plateId[cell] !== plate.id) break;
      const amp = H.amp * h.strength * Math.exp(-age / H.decayMyr) / 1.2;
      const active = age < H.activeMyr;
      volcanoes.push({ cell, hotspot: hi, ageMyr: age, amp, active });
    }
  });
  // 火山体（円錐に近いガウス形）を加える
  const reach = (H.radiusKm * 2.5) / 6371;
  for (const vo of volcanoes) {
    const vx = g.vx[vo.cell], vy = g.vy[vo.cell], vz = g.vz[vo.cell];
    const cy = Math.floor(vo.cell / g.W);
    const dy = Math.ceil(reach / (Math.PI / g.H)) + 1;
    for (let yy = Math.max(0, cy - dy); yy <= Math.min(g.H - 1, cy + dy); yy++) {
      const cosL = Math.max(0.05, Math.cos(g.rowLat[yy]));
      const dx = Math.min(g.W / 2, Math.ceil(reach / ((2 * Math.PI) / g.W) / cosL) + 1);
      const cx = vo.cell % g.W;
      for (let xx = cx - dx; xx <= cx + dx; xx++) {
        const j = yy * g.W + (((xx % g.W) + g.W) % g.W);
        const d = angKm(vx, vy, vz, g.vx[j], g.vy[j], g.vz[j]);
        if (d > H.radiusKm * 2.5) continue;
        const u = d / H.radiusKm;
        const v = vo.amp * Math.exp(-u * u);
        if (vo.active) hotA[j] = Math.max(hotA[j], v);
        else hotE[j] = Math.max(hotE[j], v);
        if (v > L.tagMin && (volcanoAge[j] < 0 || vo.ageMyr < volcanoAge[j])) volcanoAge[j] = vo.ageMyr;
      }
    }
  }

  const uplift = new Float32Array(N);
  const genesis = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const parts: [number, number][] = [
      [Genesis.FaultBlock, fault[i]],
      [Genesis.RiftedMargin, margin[i]],
      [Genesis.Remnant, remnant[i]],
      [Genesis.HotspotActive, hotA[i]],
      [Genesis.HotspotExtinct, hotE[i]],
      [Genesis.Isostatic, iso[i]],
    ];
    // 断層隆起どうし・火山どうしは重ねず大きい方（同じ場所に二重に積まない）。成因の違うものは足す
    const faultMax = Math.max(fault[i], margin[i]);
    const hotMax = Math.max(hotA[i], hotE[i]);
    uplift[i] = faultMax + remnant[i] + hotMax + iso[i];
    let best = 0, bestV = 0;
    for (const [k, v] of parts) if (v > bestV) { bestV = v; best = k; }
    // タグは二次隆起がその場の主因のときだけ（主山脈の上の小さな上乗せには付けない）
    if (bestV >= L.tagMin && bestV >= Math.max(0, tect[i])) genesis[i] = best;
  }
  return { uplift, genesis, volcanoAge, volcanoes };
}

/** セルの成因タグ（地形モデル 3 以外・タグなしは 0） */
export function genesisAt(world: World, i: number): number {
  return world.secondary?.genesis[i] ?? 0;
}

/** 州（セルの集まり）の二次地形の成因の内訳（陸のセルの面積の割合、多い順） */
export function provinceLandforms(world: World, cells: number[]): { genesis: number; share: number; cells: number }[] {
  const sec = world.secondary;
  if (!sec || !cells.length) return [];
  const g = getGrid();
  const by = new Map<number, { a: number; n: number }>();
  let total = 0;
  for (const i of cells) {
    if (world.elevation[i] < 0) continue;
    total += g.area[i];
    const t = sec.genesis[i];
    if (!t) continue;
    const e = by.get(t) ?? { a: 0, n: 0 };
    e.a += g.area[i];
    e.n++;
    by.set(t, e);
  }
  return [...by.entries()].map(([genesis, e]) => ({ genesis, share: total ? e.a / total : 0, cells: e.n })).sort((a, b) => b.share - a.share);
}

/** 州の二次地形の本文（成因の説明）と小窓の計算値。二次地形がなければ null */
export function provinceLandformText(world: World, cells: number[]): { body: string; meta: string[] } | null {
  const parts = provinceLandforms(world, cells).filter((p) => p.share >= 0.05 || p.cells >= 2);
  if (!parts.length) return null;
  const body = parts.slice(0, 2).map((p) => `${GENESIS_INFO[p.genesis].short}（州の ${Math.round(p.share * 100)}%）`).join('・');
  const meta = parts.map((p) => `${GENESIS_INFO[p.genesis].name}: ${p.cells} マス。${GENESIS_INFO[p.genesis].explain}。${GENESIS_INFO[p.genesis].mana}`);
  return { body: `州の山地・台地: ${body}`, meta };
}
