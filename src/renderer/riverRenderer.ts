// 河川のベクター描画
//  - グリッドの折れ線をそのまま結ばない: セル中心に決定論的な蛇行ジッターを与え、
//    中点補間の二次ベジエ曲線（p_k を制御点、隣接中点を端点）で滑らかにつなぐ
//  - 線幅は流量の対数で 0.8px（源流・支流）〜 3.0px（河口）
//  - 毎フレーム画面座標で描くため、ズームしてもにじまない。東西ループに対応
import type { World } from '../types/world';
import { SOURCE_RATIO } from '../engine/hydrology';
import { hashString } from '../engine/random';
import { RENDER_H, RENDER_W } from './mapRenderer';
import { rankAlpha, riverRank, riverRankThresholds } from './displayRank';

export const RIVER_MIN_WIDTH = 0.8;
export const RIVER_MAX_WIDTH = 3.0;
const WIDTH_STEP = 0.2;

/** 1 本の二次ベジエ片（地図ピクセル座標, x は流路ごとに連続化済み） */
interface Piece {
  x0: number;
  y0: number;
  cx: number;
  cy: number;
  x1: number;
  y1: number;
}

export interface RiverGeometry {
  /** 線幅（px @ zoom 1）と表示ランク（displayRank.ts: 0 大河・1 中河川・2 小河川）ごとにまとめたベジエ片 */
  buckets: { width: number; rank: number; pieces: Piece[] }[];
}

const cache = new WeakMap<World, RiverGeometry>();

/** 流量 → 線幅 [px]（対数, 源流の下限で最小・最大流量で最大。源流から河口へ太くなる） */
export function riverWidth(flux: number, threshold: number, maxFlux: number): number {
  const lo = Math.log(Math.max(1e-9, threshold * SOURCE_RATIO));
  const hi = Math.log(Math.max(threshold, maxFlux));
  const t = Math.max(0, Math.min(1, (Math.log(Math.max(1e-9, flux)) - lo) / Math.max(1e-9, hi - lo)));
  return RIVER_MIN_WIDTH + (RIVER_MAX_WIDTH - RIVER_MIN_WIDTH) * t;
}

/** セル index → 蛇行ジッター付きの地図ピクセル座標 */
function cellPoint(world: World, cell: number, seed: number): [number, number] {
  const W = world.width;
  const H = world.height;
  const gx = cell % W;
  const gy = (cell - gx) / W;
  const h = hashString(`${seed}:${cell}`);
  const jx = ((h & 0xffff) / 0xffff - 0.5) * 0.7;
  const jy = (((h >>> 16) & 0xffff) / 0xffff - 0.5) * 0.7;
  return [((gx + 0.5 + jx) / W) * RENDER_W, ((gy + 0.5 + jy) / H) * RENDER_H];
}

export function buildRiverGeometry(world: World): RiverGeometry {
  const hit = cache.get(world);
  if (hit) return hit;
  const hyd = world.hydrology;
  const seed = hashString(world.params.seed);
  const map = new Map<number, Piece[]>();
  const thr = riverRankThresholds(world);
  const push = (w: number, p: Piece, flux: number) => {
    const k = Math.round(w / WIDTH_STEP) * 4 + riverRank(flux, thr);
    let arr = map.get(k);
    if (!arr) map.set(k, (arr = []));
    arr.push(p);
  };
  for (const seg of hyd.rivers) {
    const n = seg.cells.length;
    if (n < 2) continue;
    const pts: [number, number][] = [];
    let prevX = 0;
    for (let k = 0; k < n; k++) {
      let [x, y] = cellPoint(world, seg.cells[k], seed);
      // 東西の継ぎ目をまたぐ流路は x を連続化（±地図幅）
      if (k > 0) {
        while (x - prevX > RENDER_W / 2) x -= RENDER_W;
        while (prevX - x > RENDER_W / 2) x += RENDER_W;
      }
      prevX = x;
      pts.push([x, y]);
    }
    const fluxAt = (k: number) => seg.flux[Math.min(k, n - 1)];
    const width = (k: number) => riverWidth(fluxAt(k), hyd.riverThreshold, hyd.maxFlux);
    const inLake = (k: number) => hyd.lake[seg.cells[k]] === 1;
    const mid = (a: [number, number], b: [number, number]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (n === 2) {
      push(width(0), { x0: pts[0][0], y0: pts[0][1], cx: (pts[0][0] + pts[1][0]) / 2, cy: (pts[0][1] + pts[1][1]) / 2, x1: pts[1][0], y1: pts[1][1] }, fluxAt(0));
      continue;
    }
    // 先頭: p0 → m0（直線を退化ベジエで）
    let m = mid(pts[0], pts[1]);
    if (!inLake(0)) push(width(0), { x0: pts[0][0], y0: pts[0][1], cx: (pts[0][0] + m[0]) / 2, cy: (pts[0][1] + m[1]) / 2, x1: m[0], y1: m[1] }, fluxAt(0));
    for (let k = 1; k < n - 1; k++) {
      const next = mid(pts[k], pts[k + 1]);
      // 湖面の内側は描かない（湖に注ぎ、湖から流れ出る）
      if (!inLake(k)) push(width(k), { x0: m[0], y0: m[1], cx: pts[k][0], cy: pts[k][1], x1: next[0], y1: next[1] }, fluxAt(k));
      m = next;
    }
    // 末尾: m → p_{n-1}（合流点 / 河口の海セル）
    const last = pts[n - 1];
    if (!inLake(n - 2)) push(width(n - 1), { x0: m[0], y0: m[1], cx: (m[0] + last[0]) / 2, cy: (m[1] + last[1]) / 2, x1: last[0], y1: last[1] }, fluxAt(n - 1));
  }
  const buckets = [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([k, pieces]) => ({ width: Math.floor(k / 4) * WIDTH_STEP, rank: k % 4, pieces }));
  const geom = { buckets };
  cache.set(world, geom);
  return geom;
}

/**
 * 河川を描画する。
 * @param tiles 地図タイルの左端（画面 px）。東西ループのため複数
 * @param top 地図上端の画面 y, scale 地図 px → 画面 px
 */
export function drawRivers(
  ctx: CanvasRenderingContext2D,
  geom: RiverGeometry,
  tiles: number[],
  top: number,
  scale: number,
  zoom: number,
  viewW: number,
  viewH: number,
  color: string,
): void {
  const tileW = RENDER_W * scale;
  // x が地図幅をはみ出した流路のため、左にもう 1 タイル分を加える
  const offsets = [tiles[0] - tileW, ...tiles];
  const zf = Math.min(2.2, Math.sqrt(zoom));
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const baseAlpha = ctx.globalAlpha;
  for (const b of geom.buckets) {
    // 拡大時に現れる小河川（表示ランク。全体図は大河だけ）
    const a = rankAlpha(b.rank, zoom);
    if (a <= 0) continue;
    ctx.globalAlpha = baseAlpha * a;
    ctx.lineWidth = b.width * zf;
    ctx.beginPath();
    for (const ox of offsets) {
      for (const p of b.pieces) {
        const x0 = ox + p.x0 * scale;
        const x1 = ox + p.x1 * scale;
        if ((x0 < -10 && x1 < -10) || (x0 > viewW + 10 && x1 > viewW + 10)) continue;
        const y0 = top + p.y0 * scale;
        const y1 = top + p.y1 * scale;
        if ((y0 < -10 && y1 < -10) || (y0 > viewH + 10 && y1 > viewH + 10)) continue;
        ctx.moveTo(x0, y0);
        ctx.quadraticCurveTo(ox + p.cx * scale, top + p.cy * scale, x1, y1);
      }
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** 谷の半幅 [全球 2048px 単位]: 大河ほど広い谷・氾濫原を持つ */
export function valleyHalfWidth(lineWidth: number): number {
  return 1.4 + 1.6 * lineWidth;
}

/**
 * 描画範囲の各画素について、描いている川（ベジエ）までの近さ 0..1（川の中心 = 1）。
 * 拡大時の微地形に谷を刻み、川が尾根を横切って見えないようにするために使う。
 */
export function riverValleyField(world: World, r: { totalW: number; totalH: number; x0: number; y0: number; w: number; h: number }): Float32Array {
  const geom = buildRiverGeometry(world);
  const W = r.w, H = r.h;
  const out = new Float32Array(W * H);
  const k = r.totalW / RENDER_W;
  const SUB = 6;
  for (const b of geom.buckets) {
    const hw = valleyHalfWidth(b.width) * k;
    const reach = hw * 2.2;
    for (const p of b.pieces) {
      // ベジエを折れ線に
      let px = p.x0, py = p.y0;
      for (let s = 1; s <= SUB; s++) {
        const t = s / SUB, u = 1 - t;
        const qx = u * u * p.x0 + 2 * u * t * p.cx + t * t * p.x1;
        const qy = u * u * p.y0 + 2 * u * t * p.cy + t * t * p.y1;
        for (const off of [-RENDER_W, 0, RENDER_W]) {
          const ax = (px + off) * k - r.x0, ay = py * k - r.y0;
          const bx = (qx + off) * k - r.x0, by = qy * k - r.y0;
          const minX = Math.max(0, Math.floor(Math.min(ax, bx) - reach));
          const maxX = Math.min(W - 1, Math.ceil(Math.max(ax, bx) + reach));
          const minY = Math.max(0, Math.floor(Math.min(ay, by) - reach));
          const maxY = Math.min(H - 1, Math.ceil(Math.max(ay, by) + reach));
          if (minX > maxX || minY > maxY) continue;
          const dx = bx - ax, dy = by - ay;
          const L2 = dx * dx + dy * dy || 1e-9;
          for (let y = minY; y <= maxY; y++) {
            const cy = y + 0.5;
            for (let x = minX; x <= maxX; x++) {
              const cx = x + 0.5;
              const tt = Math.max(0, Math.min(1, ((cx - ax) * dx + (cy - ay) * dy) / L2));
              const ex = ax + tt * dx - cx, ey = ay + tt * dy - cy;
              const d2 = (ex * ex + ey * ey) / (hw * hw);
              if (d2 > 4.84) continue;
              const v = Math.exp(-d2);
              const i = y * W + x;
              if (v > out[i]) out[i] = v;
            }
          }
        }
        px = qx;
        py = qy;
      }
    }
  }
  return out;
}
