// 球面グリッド幾何: 周期境界（東西ループ）と極越え隣接（トーラス化しない）
import { GRID_H, GRID_W } from '../types/world';

export const EARTH_RADIUS_KM = 6371;

export function wrapX(x: number, width: number): number {
  return ((x % width) + width) % width;
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

export class SphereGrid {
  readonly W: number;
  readonly H: number;
  readonly N: number;
  /** 行ごとの緯度 [rad]（北が y=0） */
  readonly rowLat: Float64Array;
  /** 列ごとの経度 [rad] */
  readonly colLon: Float64Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly vz: Float32Array;
  /** セル面積重み（cos 緯度, 総和 = 1 に正規化） */
  readonly area: Float32Array;

  constructor(W = GRID_W, H = GRID_H) {
    this.W = W;
    this.H = H;
    this.N = W * H;
    this.rowLat = new Float64Array(H);
    this.colLon = new Float64Array(W);
    for (let y = 0; y < H; y++) this.rowLat[y] = (0.5 - (y + 0.5) / H) * Math.PI;
    for (let x = 0; x < W; x++) this.colLon[x] = ((x + 0.5) / W) * Math.PI * 2 - Math.PI;
    this.vx = new Float32Array(this.N);
    this.vy = new Float32Array(this.N);
    this.vz = new Float32Array(this.N);
    this.area = new Float32Array(this.N);
    let total = 0;
    for (let y = 0; y < H; y++) {
      const lat = this.rowLat[y];
      const cl = Math.cos(lat);
      const sl = Math.sin(lat);
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const lon = this.colLon[x];
        this.vx[i] = cl * Math.cos(lon);
        this.vy[i] = cl * Math.sin(lon);
        this.vz[i] = sl;
        this.area[i] = cl;
        total += cl;
      }
    }
    for (let i = 0; i < this.N; i++) this.area[i] /= total;
  }

  idx(x: number, y: number): number {
    return y * this.W + wrapX(x, this.W);
  }

  latDeg(i: number): number {
    return (this.rowLat[Math.floor(i / this.W)] * 180) / Math.PI;
  }

  lonDeg(i: number): number {
    return (this.colLon[i % this.W] * 180) / Math.PI;
  }

  /**
   * 隣接セル（8近傍）。東西は周期境界、南北端は極を越えて反対経度へ接続（球面トポロジー）。
   * out に index を書き込み、個数を返す。
   */
  neighbors8(i: number, out: Int32Array): number {
    const W = this.W;
    const H = this.H;
    const x = i % W;
    const y = (i - x) / W;
    let n = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        let ny = y + dy;
        let nx = x + dx;
        if (ny < 0) {
          ny = 0;
          nx += W / 2;
        } else if (ny >= H) {
          ny = H - 1;
          nx += W / 2;
        }
        const j = ny * W + wrapX(nx, W);
        if (j !== i) out[n++] = j;
      }
    }
    return n;
  }

  /** 4近傍（東西周期・極越え） */
  neighbors4(i: number, out: Int32Array): number {
    const W = this.W;
    const H = this.H;
    const x = i % W;
    const y = (i - x) / W;
    out[0] = y * W + wrapX(x - 1, W);
    out[1] = y * W + wrapX(x + 1, W);
    out[2] = y > 0 ? i - W : wrapX(x + W / 2, W);
    out[3] = y < H - 1 ? i + W : (H - 1) * W + wrapX(x + W / 2, W);
    return 4;
  }

  /** 単位ベクトル → 最寄りセル index */
  vecToIndex(x: number, y: number, z: number): number {
    const lat = Math.asin(Math.max(-1, Math.min(1, z)));
    const lon = Math.atan2(y, x);
    const gx = Math.floor(((lon + Math.PI) / (Math.PI * 2)) * this.W);
    const gy = Math.min(this.H - 1, Math.max(0, Math.floor((0.5 - lat / Math.PI) * this.H)));
    return gy * this.W + wrapX(gx, this.W);
  }

  /** 2セル間の大円角 [rad] */
  angle(i: number, j: number): number {
    const d = this.vx[i] * this.vx[j] + this.vy[i] * this.vy[j] + this.vz[i] * this.vz[j];
    return Math.acos(Math.max(-1, Math.min(1, d)));
  }

  distanceKm(i: number, j: number): number {
    return this.angle(i, j) * EARTH_RADIUS_KM;
  }
}

let cachedGrid: SphereGrid | null = null;
export function getGrid(): SphereGrid {
  if (!cachedGrid) cachedGrid = new SphereGrid(GRID_W, GRID_H);
  return cachedGrid;
}

/**
 * 球面ボックスブラー: 経度方向の半径を 1/cos(緯度) で広げ、実距離でほぼ等方にぼかす。
 * 東西は周期境界。
 */
export function sphereBlur(
  field: Float32Array,
  grid: SphereGrid,
  radius: number,
  passes = 2,
): Float32Array {
  const { W, H } = grid;
  let src = Float32Array.from(field);
  let dst = new Float32Array(field.length);
  const r = Math.max(1, Math.round(radius));
  for (let p = 0; p < passes; p++) {
    // 経度方向
    for (let y = 0; y < H; y++) {
      const cl = Math.max(0.08, Math.cos(grid.rowLat[y]));
      const rx = Math.min(Math.floor(W / 2) - 1, Math.max(1, Math.round(r / cl)));
      const row = y * W;
      let sum = 0;
      for (let k = -rx; k <= rx; k++) sum += src[row + wrapX(k, W)];
      const inv = 1 / (2 * rx + 1);
      for (let x = 0; x < W; x++) {
        dst[row + x] = sum * inv;
        sum += src[row + wrapX(x + rx + 1, W)] - src[row + wrapX(x - rx, W)];
      }
    }
    [src, dst] = [dst, src];
    // 緯度方向（極でクランプ）
    for (let x = 0; x < W; x++) {
      for (let y = 0; y < H; y++) {
        let sum = 0;
        let cnt = 0;
        for (let k = -r; k <= r; k++) {
          const yy = y + k;
          if (yy < 0 || yy >= H) continue;
          sum += src[yy * W + x];
          cnt++;
        }
        dst[y * W + x] = sum / cnt;
      }
    }
    [src, dst] = [dst, src];
  }
  return src;
}
