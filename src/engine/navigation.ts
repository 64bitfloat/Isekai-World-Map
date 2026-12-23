// 次の作業 28 周目（docs/fix-report.md 次の作業 28 周目）: 港の条件と河川の可航限界（推定）の読み取り関数。表示・試験・監査が同じ関数を使う。
// 歴史の計算・乱数・保存には使わない（地図の水文・気候・標高と州の区切りを読むだけ）。係数・閾値・等級の境界はすべて仮置き（出典照合なし）。
// 歴史の「内陸の水運」の判定（history.ts の waterway = 灌漑できるセルか湖）は変えていない。ここの可航限界はその判定に使わない。
//
// (a) 川ごとの可航限界（区間 = RiverSegment ごと）:
//   下流の端（本流 = 河口のセル sys.mouth、支流 = 合流点のセル）から 1 セルずつ上流へ遡る。1 歩（下流のセル d → 上流のセル u）ごとに
//     勾配 = (湛水後の水面高 filled[u] − filled[d]) / セル間の大円距離 [m/km]
//     流量 = 累積流量 flux[u] [m³/s]
//   勾配 > NAV_SLOPE_MAX（早瀬の代理）なら「勾配超過」、流量 < NAV_FLUX_MIN なら「流量不足」で止める（勾配を先に見る）。
//   ちょうど NAV_SLOPE_MAX・ちょうど NAV_FLUX_MIN は遡れる。止まらずに区間の上流の端まで来たら「源流到達」。
//   支流は合流点が親の区間の可航の範囲（下流の端から可航限界まで）に入るときだけ遡る。入らなければ「親の区間の可航限界より上流で合流」。
//   可航の範囲 = 下流の端から可航限界のセルまで（下流の端だけで止まったら長さ 0）。
//   結氷の月数 = 可航の範囲の各セルで、月平均気温 t + (年較差/2)·cos(2πm/12)（m = 0..11、最暖月 = m 0）が NAV_FREEZE_C 未満の月の数の最大。
//   渇水の季節 = 可航の範囲のセルの「夏半年の降水の割合」（climate.summerFrac）の平均が NAV_DRY_SUMMER 未満なら夏、NAV_DRY_WINTER を超えれば冬、間は偏り小。
//     局地の降水の季節で、上流の流域全体の流出の季節ではない（表示でもそう書く）。
// (b) 港の条件（沿岸の州 = 州のセルの 8 近傍に標高 < 0 のセルがある州。provinces.ts の coastal と同じ定義）:
//   水深の数字は出さない（格子は約 156 km 四方で、港・泊地の水深はそれより細かく直接測れない）。かわりに 3 つの代理の等級:
//   - 沖が浅い: 接する海のセル（州のセルの 8 近傍で標高 < 0）のうち水深 ≤ PORT_SHELF_DEPTH（大陸棚）のセルの割合 s。
//       s ≥ PORT_SHELF_WIDE なら「広い」、s > 0 なら「狭い」、0 なら「接しない」
//   - 湾に囲まれる: 接する海のセルごとに、周囲（半径 PORT_BAY_RADIUS セル、2 セルおき）の陸のセルの割合（地名帳の海・湾の名付けと同じ量）の最大 b。
//       b ≥ PORT_BAY_ENCLOSED なら「囲まれる」、それ未満は「開けた海」
//   - 河口港: 州に海への河口がある（Province.seaMouths）。その水系の本流の可航の長さ > 0 なら「可航の川に通じる」、0 なら「河口のみ」、なければ「なし」
import type { World } from '../types/world';
import type { Province } from './provinces';
import type { History } from './history';
import { buildGazetteer } from './gazetteer';
import { EARTH_RADIUS_KM, getGrid } from './sphere';

/** 早瀬の代理: 1 歩の勾配の上限 [m/km]（これを超えたら止める。仮置き） */
export const NAV_SLOPE_MAX = 0.5;
/** 可航の流量の下限 [m³/s]（これ未満で止める。仮置き） */
export const NAV_FLUX_MIN = 300;
/** 結氷とみなす月平均気温 [°C]（これ未満。仮置き） */
export const NAV_FREEZE_C = 0;
/** 渇水の季節: 夏半年の降水の割合の平均がこれ未満なら夏に渇水（仮置き） */
export const NAV_DRY_SUMMER = 0.35;
/** 渇水の季節: 夏半年の降水の割合の平均がこれを超えれば冬に渇水（仮置き） */
export const NAV_DRY_WINTER = 0.75;
/** 大陸棚とみなす水深 [m]（以下。仮置き） */
export const PORT_SHELF_DEPTH = 200;
/** 沖が浅い「広い」の大陸棚の割合の下限（以上。仮置き） */
export const PORT_SHELF_WIDE = 0.75;
/** 湾の囲まれ方を測る半径 [セル]（地名帳の海・湾と同じ） */
export const PORT_BAY_RADIUS = 7;
/** 湾に「囲まれる」の周囲の陸の割合の下限（以上。仮置き） */
export const PORT_BAY_ENCLOSED = 0.55;

export interface NavParams {
  slopeMax: number;
  fluxMin: number;
}
export const NAV_PARAMS: NavParams = { slopeMax: NAV_SLOPE_MAX, fluxMin: NAV_FLUX_MIN };

export type NavStop = 'gradient' | 'flux' | 'source' | 'parent';
export const NAV_STOP_LABEL: Record<NavStop, string> = {
  gradient: '勾配超過（早瀬の代理）',
  flux: '流量不足',
  source: '源流到達',
  parent: '親の区間の可航限界より上流で合流',
};
export type DrySeason = 'summer' | 'winter' | 'none';
export const DRY_LABEL: Record<DrySeason, string> = { summer: '夏に水位が下がる', winter: '冬に水位が下がる', none: '季節の偏り小' };

export interface RiverNav {
  segment: number;
  system: number;
  /** 0 = 本流, 1 = 支流 */
  order: number;
  terminal: 'sea' | 'lake' | 'sink';
  /** 下流の端のセル（本流 = 河口、支流 = 合流点） */
  end: number;
  /** 下流の端の区間内の位置（cells の添字） */
  endIndex: number;
  /** 支流の親の区間（本流は -1） */
  parent: number;
  /** 下流の端から上流へ、可航の範囲のセル（先頭が下流の端。parent で止まったときは空） */
  navCells: number[];
  /** 可航限界のセル（可航の範囲の最も上流。空なら -1） */
  limit: number;
  stop: NavStop;
  /** 止めた 1 歩の上流のセル（源流到達・parent は -1） */
  stopCell: number;
  /** 止めた 1 歩の勾配 [m/km]（源流到達・parent は NaN） */
  stopSlope: number;
  /** 止めた 1 歩の上流のセルの流量 [m³/s]（源流到達・parent は NaN） */
  stopFlux: number;
  /** 下流の端から区間の上流の端までのセル間距離の和 [km] */
  lengthKm: number;
  /** 可航の範囲のセル間距離の和 [km]（下流の端だけなら 0） */
  navKm: number;
  /** 可航の範囲での結氷の月数の最大（範囲が空なら 0） */
  freezeMonths: number;
  /** その最大のセル（範囲が空なら -1） */
  freezeCell: number;
  /** 可航の範囲の夏半年の降水の割合の平均（範囲が空なら NaN） */
  summerFrac: number;
  dry: DrySeason;
}

/** 月平均気温が threshold 未満の月の数（m = 0..11、最暖月 = m 0 の正弦の近似） */
export function freezeMonthsOf(t: number, amplitude: number, threshold = NAV_FREEZE_C): number {
  let n = 0;
  for (let m = 0; m < 12; m++) if (t + (amplitude / 2) * Math.cos((2 * Math.PI * m) / 12) < threshold) n++;
  return n;
}

export function drySeasonOf(summerFrac: number): DrySeason {
  if (!(summerFrac === summerFrac)) return 'none';
  return summerFrac < NAV_DRY_SUMMER ? 'summer' : summerFrac > NAV_DRY_WINTER ? 'winter' : 'none';
}

/** 1 歩（下流 d → 上流 u）の勾配 [m/km] */
export function stepSlope(world: Pick<World, 'hydrology'>, d: number, u: number): number {
  const km = getGrid().angle(d, u) * EARTH_RADIUS_KM;
  return (world.hydrology.filled[u] - world.hydrology.filled[d]) / Math.max(1e-6, km);
}

const cache = new WeakMap<object, { key: string; out: RiverNav[] }>();

/** 全区間の可航限界（世界ごとにキャッシュ。params は係数の比較・試験用） */
export function riverNavigation(world: Pick<World, 'hydrology' | 'climate'>, params: NavParams = NAV_PARAMS): RiverNav[] {
  const key = `${params.slopeMax}/${params.fluxMin}`;
  const hit = cache.get(world.hydrology);
  if (hit && hit.key === key) return hit.out;
  const g = getGrid();
  const hyd = world.hydrology;
  const clim = world.climate;
  const out: RiverNav[] = [];
  const byId = new Map<number, RiverNav>();
  for (const sys of hyd.systems) {
    sys.segments.forEach((sid, k) => {
      const seg = hyd.rivers[sid];
      const cells = seg.cells;
      let endIndex: number;
      let parent = -1;
      if (k === 0) {
        endIndex = cells.lastIndexOf(sys.mouth);
        if (endIndex < 0) endIndex = cells.length - 1;
      } else {
        endIndex = cells.length - 1;
        const conf = cells[endIndex];
        for (let j = 0; j < k; j++) {
          const ps = hyd.rivers[sys.segments[j]];
          const at = ps.cells.indexOf(conf);
          if (at >= 0 && at < ps.cells.length) { parent = ps.id; break; }
        }
      }
      const end = cells[endIndex];
      let lengthKm = 0;
      for (let q = endIndex; q > 0; q--) lengthKm += g.angle(cells[q], cells[q - 1]) * EARTH_RADIUS_KM;
      const r: RiverNav = {
        segment: seg.id, system: sys.id, order: seg.order, terminal: sys.terminal, end, endIndex, parent,
        navCells: [], limit: -1, stop: 'source', stopCell: -1, stopSlope: NaN, stopFlux: NaN,
        lengthKm, navKm: 0, freezeMonths: 0, freezeCell: -1, summerFrac: NaN, dry: 'none',
      };
      const par = parent >= 0 ? byId.get(parent) : undefined;
      if (k > 0 && !(par && par.navCells.includes(end))) {
        r.stop = 'parent';
      } else {
        r.navCells.push(end);
        let q = endIndex;
        for (; q > 0; q--) {
          const d = cells[q], u = cells[q - 1];
          const km = g.angle(d, u) * EARTH_RADIUS_KM;
          const slope = (hyd.filled[u] - hyd.filled[d]) / Math.max(1e-6, km);
          const fx = hyd.flux[u];
          if (slope > params.slopeMax || fx < params.fluxMin) {
            r.stop = slope > params.slopeMax ? 'gradient' : 'flux';
            r.stopCell = u;
            r.stopSlope = slope;
            r.stopFlux = fx;
            break;
          }
          r.navCells.push(u);
          r.navKm += km;
        }
        r.limit = r.navCells[r.navCells.length - 1];
        let sf = 0;
        for (const c of r.navCells) {
          const f = freezeMonthsOf(clim.temperature[c], clim.amplitude[c]);
          if (r.freezeCell < 0 || f > r.freezeMonths) { r.freezeMonths = f; r.freezeCell = c; }
          sf += clim.summerFrac[c];
        }
        r.summerFrac = sf / r.navCells.length;
        r.dry = drySeasonOf(r.summerFrac);
      }
      out.push(r);
      byId.set(seg.id, r);
    });
  }
  cache.set(world.hydrology, { key, out });
  return out;
}

export type ShelfGrade = 'wide' | 'narrow' | 'none';
export type BayGrade = 'enclosed' | 'open';
export type MouthGrade = 'navigable' | 'mouthOnly' | 'none';
export const SHELF_LABEL: Record<ShelfGrade, string> = { wide: '広い', narrow: '狭い', none: '接しない' };
export const BAY_LABEL: Record<BayGrade, string> = { enclosed: '湾に囲まれる', open: '開けた海' };
export const MOUTH_LABEL: Record<MouthGrade, string> = { navigable: '可航の川に通じる河口港', mouthOnly: '河口のみ（本流は河口で止まる）', none: '河口なし' };

export interface PortGrade {
  province: number;
  /** 接する海のセル（州のセルの 8 近傍で標高 < 0、番号順） */
  seaCells: number[];
  /** うち水深 ≤ PORT_SHELF_DEPTH のセルの数 */
  shelfCells: number;
  shelfShare: number;
  shelf: ShelfGrade;
  /** 接する海のセルの周囲の陸の割合の最大と、そのセル */
  bayLand: number;
  bayCell: number;
  bay: BayGrade;
  /** 州にある海への河口の水系（Province.seaMouths） */
  mouths: number[];
  /** 河口の水系の本流の可航の長さの最大 [km]（河口がなければ NaN） */
  mouthNavKm: number;
  mouth: MouthGrade;
}

/** セルの周囲（半径 r、2 セルおき）の陸の割合（地名帳の海・湾の名付けと同じ量） */
export function landFraction(world: Pick<World, 'elevation'>, c: number, r = PORT_BAY_RADIUS): number {
  const g = getGrid();
  const W = g.W;
  const elev = world.elevation;
  const x0 = c % W, y0 = Math.floor(c / W);
  let land = 0, tot = 0;
  for (let dy = -r; dy <= r; dy += 2) {
    const y = y0 + dy;
    if (y < 0 || y >= g.H) continue;
    for (let dx = -r; dx <= r; dx += 2) {
      tot++;
      if (elev[y * W + ((((x0 + dx) % W) + W) % W)] >= 0) land++;
    }
  }
  return land / Math.max(1, tot);
}

/** 本流の区間（system → RiverNav） */
export function mainNav(world: Pick<World, 'hydrology' | 'climate'>, system: number): RiverNav | undefined {
  const seg = world.hydrology.systems[system]?.segments[0];
  return seg === undefined ? undefined : riverNavigation(world).find((r) => r.segment === seg);
}

/** 州の港の条件（沿岸でない州は null） */
export function portGrade(world: Pick<World, 'hydrology' | 'climate' | 'elevation'>, p: Pick<Province, 'id' | 'cells' | 'seaMouths'>): PortGrade | null {
  const g = getGrid();
  const nb = new Int32Array(8);
  const sea = new Set<number>();
  for (const c of p.cells) {
    const n = g.neighbors8(c, nb);
    for (let k = 0; k < n; k++) if (world.elevation[nb[k]] < 0) sea.add(nb[k]);
  }
  if (!sea.size) return null;
  const seaCells = [...sea].sort((a, b) => a - b);
  let shelfCells = 0, bayLand = -1, bayCell = -1;
  for (const c of seaCells) {
    if (-world.elevation[c] <= PORT_SHELF_DEPTH) shelfCells++;
    const f = landFraction(world, c);
    if (f > bayLand) { bayLand = f; bayCell = c; }
  }
  const shelfShare = shelfCells / seaCells.length;
  const mouths = [...p.seaMouths];
  let mouthNavKm = NaN;
  for (const s of mouths) {
    const m = mainNav(world, s);
    if (m && !(m.navKm <= mouthNavKm)) mouthNavKm = m.navKm;
  }
  return {
    province: p.id, seaCells, shelfCells, shelfShare,
    shelf: shelfShare >= PORT_SHELF_WIDE ? 'wide' : shelfCells > 0 ? 'narrow' : 'none',
    bayLand, bayCell, bay: bayLand >= PORT_BAY_ENCLOSED ? 'enclosed' : 'open',
    mouths, mouthNavKm,
    mouth: !mouths.length ? 'none' : mouthNavKm > 0 ? 'navigable' : 'mouthOnly',
  };
}

export interface ProvinceRiver {
  nav: RiverNav;
  /** 州のセルのうち、この区間の可航の範囲に入るセル（下流から） */
  navHere: number[];
  /** 州のセルのうち、この区間に入るが可航の範囲の外のセル */
  aboveHere: number[];
}

/** 州を流れる区間と、州のセルが可航の範囲に入るか（区間の順） */
export function provinceRivers(world: Pick<World, 'hydrology' | 'climate'>, p: Pick<Province, 'cells'>): ProvinceRiver[] {
  const mine = new Set(p.cells);
  const out: ProvinceRiver[] = [];
  for (const nav of riverNavigation(world)) {
    const seg = world.hydrology.rivers[nav.segment];
    const inSeg = seg.cells.slice(0, nav.endIndex + 1).filter((c) => mine.has(c));
    if (!inSeg.length) continue;
    const navSet = new Set(nav.navCells);
    out.push({ nav, navHere: nav.navCells.filter((c) => mine.has(c)), aboveHere: inSeg.filter((c) => !navSet.has(c)) });
  }
  return out;
}

export const NAV_NOTE = '可航限界・港の条件は、地形・水文・気候の格子の値から仮置きの閾値で推定した表示専用の値で、歴史の計算（交易路・政体・内陸の水運の判定など）には使っていない';
export const PORT_DEPTH_NOTE = '港の水深の数字は出さない（格子は約 156 km 四方で、港・泊地の水深はそれより細かく直接測れない）。かわりに沖の浅さ・湾の囲まれ方・河口の 3 つの代理の等級で示す';
export const NAV_PARAMS_TEXT = `仮置きの閾値: 1 歩の勾配の上限 ${NAV_SLOPE_MAX} m/km（早瀬の代理）・流量の下限 ${NAV_FLUX_MIN} m³/s・結氷は月平均気温 ${NAV_FREEZE_C} °C 未満（年平均気温と年較差の正弦の近似）・渇水の季節は夏半年の降水の割合 ${NAV_DRY_SUMMER} 未満で夏／${NAV_DRY_WINTER} 超で冬`;
export const PORT_PARAMS_TEXT = `仮置きの境界: 大陸棚は水深 ${PORT_SHELF_DEPTH} m 以下・沖が浅い「広い」は大陸棚の割合 ${PORT_SHELF_WIDE} 以上・湾は周囲（半径 ${PORT_BAY_RADIUS} セル）の陸の割合 ${PORT_BAY_ENCLOSED} 以上で「囲まれる」`;

/** 地名帳の川の名前（水系 → 名前。名付けていない水系は undefined）。表示の名前だけに使う */
export function riverNamer(h: History): (system: number) => string | undefined {
  const gz = buildGazetteer(h);
  const byKey = new Map(gz.features.filter((f) => f.kind === 'river').map((f) => [f.key, f.name]));
  return (system: number) => {
    const sys = h.world.hydrology.systems[system];
    return sys ? byKey.get(`river:${sys.mouth}`) : undefined;
  };
}

const km = (v: number) => `約 ${Math.round(v).toLocaleString()} km`;
const segName = (nav: RiverNav, riverName?: (system: number) => string | undefined) => `${riverName?.(nav.system) ? `${riverName(nav.system)}（水系 #${nav.system}）` : `水系 #${nav.system}`}の${nav.order === 0 ? '本流' : `支流（区間 #${nav.segment}）`}`;

/** 区間の可航限界の文（本文 1 行と小窓の行） */
export function riverNavText(nav: RiverNav, riverName?: (system: number) => string | undefined): { body: string; meta: string[] } {
  const name = segName(nav, riverName);
  const from = nav.order === 0 ? (nav.terminal === 'sea' ? '河口' : '終点の湖・盆地') : '合流点';
  let body: string;
  if (nav.stop === 'parent') body = `${name}: 合流点が親の区間の可航限界より上流なので、下流から船で入れない（推定）`;
  else if (nav.navKm <= 0) body = `${name}: ${from}で止まり、遡れない（推定。${NAV_STOP_LABEL[nav.stop]}）`;
  else body = `${name}: ${from}から${km(nav.navKm)}（区間 ${km(nav.lengthKm)} のうち）まで船で遡れる（推定。限界は${NAV_STOP_LABEL[nav.stop]}）`;
  const meta: string[] = [];
  if (nav.stop === 'gradient' || nav.stop === 'flux') {
    meta.push(`止めた 1 歩: セル #${nav.limit} → #${nav.stopCell} の勾配 ${nav.stopSlope.toFixed(2)} m/km・上流のセルの流量 ${Math.round(nav.stopFlux).toLocaleString()} m³/s（${nav.stop === 'gradient' ? `勾配が上限 ${NAV_SLOPE_MAX} m/km を超える` : `流量が下限 ${NAV_FLUX_MIN} m³/s 未満`}）`);
  } else if (nav.stop === 'source') meta.push(`区間の上流の端（セル #${nav.limit}）まで勾配・流量の閾値に掛からない`);
  else meta.push(`合流点のセル #${nav.end} が親の区間（#${nav.parent}）の可航の範囲に入らない`);
  if (nav.navCells.length) {
    meta.push(`結氷: 可航の範囲で月平均気温が ${NAV_FREEZE_C} °C 未満の月 最大 ${nav.freezeMonths} か月（推定、セル #${nav.freezeCell}）`);
    meta.push(`渇水の季節: 可航の範囲の夏半年の降水の割合の平均 ${nav.summerFrac.toFixed(2)} → ${DRY_LABEL[nav.dry]}（推定。局地の降水の季節で、上流の流域全体の流出の季節ではない）`);
  }
  meta.push('距離はセル間の大円距離の和（蛇行は数えない）。勾配は湛水後の水面高の差 / 距離');
  meta.push(NAV_PARAMS_TEXT);
  meta.push(NAV_NOTE);
  if (nav.navCells.length) body += ` ・ 結氷 ${nav.freezeMonths} か月 ・ ${DRY_LABEL[nav.dry]}（推定）`;
  return { body, meta };
}

/** 港の条件の文 */
export function portGradeText(pg: PortGrade): { body: string; meta: string[] } {
  const body = `港の条件（推定・代理の等級）: 沖が浅い＝${SHELF_LABEL[pg.shelf]} ・ ${BAY_LABEL[pg.bay]} ・ ${MOUTH_LABEL[pg.mouth]}`;
  const meta = [
    `沖が浅い: 接する海のセル ${pg.seaCells.length} のうち水深 ${PORT_SHELF_DEPTH} m 以下（大陸棚）は ${pg.shelfCells}（割合 ${pg.shelfShare.toFixed(2)}）→ ${SHELF_LABEL[pg.shelf]}`,
    `湾の囲まれ方: 接する海のセルの周囲の陸の割合の最大 ${Math.round(pg.bayLand * 100)}%（セル #${pg.bayCell}）→ ${BAY_LABEL[pg.bay]}`,
    pg.mouths.length
      ? `河口: 海への河口の水系 ${pg.mouths.map((s) => `#${s}`).join('・')}、本流の可航の長さの最大 ${km(pg.mouthNavKm)} → ${MOUTH_LABEL[pg.mouth]}`
      : '河口: この州に海への河口はない',
    PORT_DEPTH_NOTE,
    PORT_PARAMS_TEXT,
    NAV_NOTE,
  ];
  return { body, meta };
}

export interface ProvinceWaterway {
  province: number;
  port: PortGrade | null;
  rivers: ProvinceRiver[];
  /** 州のセルのどれかが、終点（海・湖・盆地）までつながる可航の範囲に入る */
  navigable: boolean;
  /** 歴史の計算の内陸の水運の代理（灌漑できるセルか湖に面する。history.ts の waterway と同じ） */
  proxy: boolean;
  body: string;
  meta: string[];
}

/** 州の水辺（港の条件と州を流れる川の可航）。表示・監査が使う */
export function provinceWaterway(world: World, p: Province, riverName?: (system: number) => string | undefined): ProvinceWaterway {
  const port = portGrade(world, p);
  const rivers = provinceRivers(world, p);
  const navigable = rivers.some((r) => r.navHere.length > 0);
  const proxy = p.cells.some((c) => world.ecology.irrigable[c] === 1) || p.lakeCells.length > 0;
  const parts: string[] = [];
  if (port) parts.push(portGradeText(port).body);
  const navR = rivers.filter((r) => r.navHere.length > 0);
  if (navR.length) parts.push(`可航の川（推定）: ${navR.map((r) => segName(r.nav, riverName)).join('・')}（州内は可航限界より下流）`);
  else if (rivers.length) parts.push('州を流れる川はすべて可航限界より上流（推定）');
  else parts.push('地図に線で描く長い川は州を流れない（短い川の流量は「成り立ち」に出す）');
  const meta: string[] = [];
  if (port) meta.push(...portGradeText(port).meta.slice(0, 3));
  for (const r of rivers) {
    const t = riverNavText(r.nav, riverName);
    meta.push(`${t.body} ／ 州内のセル: 可航 ${r.navHere.length}・可航限界より上流 ${r.aboveHere.length}`);
  }
  meta.push(`歴史の計算の「内陸の水運」の代理（灌漑できるセルか湖に面する）: ${proxy ? 'あり' : 'なし'}（可航限界の推定とは別の量）`);
  if (port) meta.push(PORT_DEPTH_NOTE, PORT_PARAMS_TEXT);
  if (rivers.length) meta.push(NAV_PARAMS_TEXT);
  meta.push(NAV_NOTE);
  return { province: p.id, port, rivers, navigable, proxy, body: parts.join(' ／ '), meta };
}
