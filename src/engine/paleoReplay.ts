// 超大陸の分裂の巻き戻し再生（次の作業 55 周目）。表示だけに使い、世界・歴史・保存は変えない。
// どの時点も、生成と同じ関数（supercontinent.ts driftCrust）で分裂の始まりから剛体回転させて求める。だから終点は生成した大陸地殻と一致する。
// プレートの運動は計算したものではなく与えた初期条件で、極と速さは全期間で一定（途中の再編は計算していない）
import type { BreakupReplay, Vec3 } from '../types/world';
import { plateSpeedCmPerYear, rotationMatrix } from './plates';
import { EARTH_RADIUS_KM, getGrid } from './sphere';
import { driftCrust, mulVec, remap, rotateIndex } from './supercontinent';

/** 再生の 1 コマの時間 [Myr] */
export const REPLAY_STEP_MYR = 5;
/** 大陸地殻として塗る地殻率（supercontinent.ts と同じ） */
export const REPLAY_CONT = 0.5;
/** 超大陸の大陸地殻のこの割合以上を載せたプレートだけ、記号と移動を示す */
const LABEL_SHARE = 0.03;

export interface ReplayFrame {
  myr: number;
  crust: Float32Array;
  /** 分裂中のプレート（BreakupReplay.plates の番号） */
  plateId: Int16Array;
}

/** コマの数 − 1（最後のコマは、刻みで割り切れなくても必ず driftMyr ちょうど） */
export const replaySteps = (r: BreakupReplay): number => Math.ceil(r.driftMyr / REPLAY_STEP_MYR);
export const replayMyr = (r: BreakupReplay, step: number): number => Math.min(r.driftMyr, Math.max(0, step) * REPLAY_STEP_MYR);

export function replayFrame(r: BreakupReplay, myr: number): ReplayFrame {
  const grid = getGrid();
  const adv = driftCrust(grid, r.plates, r.plateId, [r.crust], myr);
  if (!r.polarWander) return { myr, crust: adv.fields[0], plateId: adv.plateId };
  const src = rotateIndex(grid, r.polarWander);
  return { myr, crust: remap(adv.fields[0], src), plateId: remap(adv.plateId, src) };
}

export interface PlateTrack {
  plate: number;
  /** 記号（A, B, …。載せた大陸地殻の多い順） */
  label: string;
  /** 載せた大陸地殻が超大陸に占める割合 */
  share: number;
  /** 分裂の始まりから myr 後の、載せた大陸の中心の位置（単位ベクトル） */
  at: (myr: number) => Vec3;
  /** 始まりの位置からの大円距離 [km] */
  km: (myr: number) => number;
  /** 始まりから終点への向き（始まりの位置での 8 方位） */
  dir: string;
  /** 大陸の中心での速さ [cm/年]（一定） */
  cmPerYear: number;
}

const COMPASS = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'];
/** a から b へ向かう大円の、a での 8 方位 */
export function compassFrom(a: Vec3, b: Vec3): string {
  const lon = Math.atan2(a[1], a[0]), sl = a[2], cl = Math.hypot(a[0], a[1]);
  const east = -Math.sin(lon) * b[0] + Math.cos(lon) * b[1];
  const north = -sl * Math.cos(lon) * b[0] - sl * Math.sin(lon) * b[1] + cl * b[2];
  return COMPASS[(Math.round(Math.atan2(east, north) / (Math.PI / 4)) + 8) % 8];
}

/** 大陸を載せたプレートの動き。向き・距離は、真の極移動の近似を掛けた今の自転軸に対するもの */
export function plateTracks(r: BreakupReplay): PlateTrack[] {
  const g = getGrid();
  const sum = r.plates.map(() => [0, 0, 0, 0]);
  let total = 0;
  for (let i = 0; i < g.N; i++) {
    if (r.crust[i] < REPLAY_CONT) continue;
    const s = sum[r.plateId[i]], a = g.area[i];
    s[0] += g.vx[i] * a; s[1] += g.vy[i] * a; s[2] += g.vz[i] * a; s[3] += a;
    total += a;
  }
  const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  return r.plates
    .map((p, k) => ({ p, k, share: sum[k][3] / (total || 1) }))
    .filter((x) => x.share >= LABEL_SHARE)
    .sort((a, b) => b.share - a.share)
    .map(({ p, k, share }, n) => {
      const c0 = mulVec(identity, [sum[k][0], sum[k][1], sum[k][2]]);
      const at = (myr: number): Vec3 => {
        const v = mulVec(rotationMatrix(p.eulerPole, p.angularVelocity * myr), c0);
        return r.polarWander ? mulVec(r.polarWander, v) : v;
      };
      const s = at(0);
      const km = (myr: number) => {
        const v = at(myr);
        return EARTH_RADIUS_KM * Math.acos(Math.max(-1, Math.min(1, s[0] * v[0] + s[1] * v[1] + s[2] * v[2])));
      };
      return { plate: k, label: String.fromCharCode(65 + n), share, at, km, dir: compassFrom(s, at(r.driftMyr)), cmPerYear: plateSpeedCmPerYear(p, c0[0], c0[1], c0[2]) };
    });
}
