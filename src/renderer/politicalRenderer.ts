// 政治レイヤー: 州 → 国の塗り分けと国境線（古地図の上に重ねる）
// 国境は計算グリッド（約 156km）のセル境界をそのまま描かず、ノイズで揺らした座標で
// 最寄りのセルを引くことで、地形に沿った有機的な線にする（セルの矩形を描かない）。
import type { World } from '../types/world';
import { snapshotAt, type History } from '../engine/history';
import { Noise3D } from '../engine/noise';
import { Rng } from '../engine/random';
import { buildTerrain, RENDER_H, RENDER_W } from './mapRenderer';
import { BLANK_INFO, blankStatus, type BlankKind } from '../engine/mapStatus';

const pixelCache = new WeakMap<World, Int32Array>();

/** 画素 → 州 id（海・湖・無人の氷床は -1） */
export function pixelProvinces(h: History): Int32Array {
  const world = h.world;
  const hit = pixelCache.get(world);
  if (hit) return hit;
  const W = RENDER_W, H = RENDER_H;
  const gW = world.width, gH = world.height;
  const t = buildTerrain(world);
  const noise = new Noise3D(new Rng(world.params.seed).fork('borders'));
  const out = new Int32Array(W * H).fill(-1);
  const cp = h.map.cellProvince;
  for (let y = 0; y < H; y++) {
    const lat = (0.5 - (y + 0.5) / H) * Math.PI;
    const cl = Math.cos(lat), sl = Math.sin(lat);
    for (let x = 0; x < W; x++) {
      const p = y * W + x;
      if (t.elevation[p] < 0 || t.lake[p]) continue;
      const lon = ((x + 0.5) / W) * Math.PI * 2 - Math.PI;
      const vx = cl * Math.cos(lon), vy = cl * Math.sin(lon);
      // 揺らぎ: 約 0.7 セル（~110km）。2 オクターブで国境が川筋や尾根のように曲がる
      const nx = noise.fbm(vx * 9, vy * 9, sl * 9, 2);
      const ny = noise.fbm(vx * 9 + 31.7, vy * 9 - 12.3, sl * 9 + 5.1, 2);
      let gx = ((x + 0.5) / W) * gW - 0.5 + nx * 1.4;
      let gy = ((y + 0.5) / H) * gH - 0.5 + ny * 1.4;
      gy = Math.max(0, Math.min(gH - 1, Math.round(gy)));
      gx = ((Math.round(gx) % gW) + gW) % gW;
      let prov = cp[gy * gW + gx];
      if (prov < 0) {
        // 揺らした先が海なら元のセル
        const ox = Math.min(gW - 1, Math.floor((x / W) * gW));
        const oy = Math.min(gH - 1, Math.floor((y / H) * gH));
        prov = cp[oy * gW + ox];
      }
      out[p] = prov;
    }
  }
  pixelCache.set(world, out);
  return out;
}

const canvasCache = new WeakMap<History, Map<string, HTMLCanvasElement>>();

export type OverlayMode = 'nation' | 'culture' | 'religion';

/** 州 → 塗り分けのキー（国 / 民族 / 宗教）と色 */
export function overlayKeys(h: History, year: number, mode: OverlayMode): { key: ArrayLike<number>; color: (k: number) => [number, number, number] } {
  const snap = snapshotAt(h, year);
  if (mode === 'culture') return { key: snap.culture, color: (k) => h.cultures[k].color };
  if (mode === 'religion') return { key: snap.religion, color: (k) => h.religions[k].color };
  return { key: snap.owner, color: (k) => h.polities[k].color };
}

/** その年の政治オーバーレイ（透明背景の 2048×1024 キャンバス） */
export function politicalCanvas(h: History, year: number, mode: OverlayMode = 'nation'): HTMLCanvasElement {
  const snap = snapshotAt(h, year);
  let m = canvasCache.get(h);
  if (!m) {
    m = new Map();
    canvasCache.set(h, m);
  }
  const ck = `${mode}:${snap.year}`;
  const hit = m.get(ck);
  if (hit) return hit;
  const W = RENDER_W, H = RENDER_H;
  const pp = pixelProvinces(h);
  const { key: owner, color } = overlayKeys(h, year, mode);
  const img = new ImageData(W, H);
  const d = img.data;
  const stateAt = (p: number) => (pp[p] < 0 ? -2 : owner[pp[p]]);
  // 国家表示では、国に属さない土地を内訳（無主・服属待ち・農耕未到達）で塗り分ける
  const blank: (BlankKind | null)[] | null = mode === 'nation' ? blankStatus(h, year) : null;
  /** 空白地帯の模様: 無主 = 右上がりの斜線、服属待ち = 点、農耕未到達 = 右下がりの斜線（無人は塗らない） */
  const blankPattern = (k: BlankKind, x: number, y: number) =>
    k === 'stateless' ? (x + y) % 7 === 0 : k === 'pending' ? x % 5 === 0 && y % 5 === 0 : k === 'forager' ? ((x - y) % 9 + 9) % 9 === 0 : false;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = y * W + x;
      const prov = pp[p];
      if (prov < 0) continue;
      const s = owner[prov];
      const r = y * W + ((x + 1) % W);
      const l = y * W + ((x - 1 + W) % W);
      const u = y > 0 ? p - W : p;
      const dn = y < H - 1 ? p + W : p;
      let border = false, provBorder = false;
      for (const q of [r, l, u, dn]) {
        const sq = stateAt(q);
        if (sq === -2) continue; // 海岸は古地図の輪郭線に任せる
        if (sq !== s) border = true;
        else if (pp[q] !== prov) provBorder = true;
      }
      const o = p * 4;
      if (s >= 0) {
        const c = color(s);
        if (border) {
          d[o] = c[0] * 0.35; d[o + 1] = c[1] * 0.3; d[o + 2] = c[2] * 0.3; d[o + 3] = 235;
        } else {
          d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = provBorder ? 125 : 92;
        }
      } else if (border) {
        d[o] = 60; d[o + 1] = 45; d[o + 2] = 35; d[o + 3] = 120;
      } else if (blank) {
        const k = blank[prov];
        if (k && k !== 'empty') {
          const c = BLANK_INFO[k].color;
          const on = blankPattern(k, x, y);
          d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = on ? 200 : 28;
        }
      }
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  canvas.getContext('2d')!.putImageData(img, 0, 0);
  if (m.size > 40) m.delete(m.keys().next().value!);
  m.set(ck, canvas);
  return canvas;
}

export interface PolityLabel {
  id: number;
  /** 地図画素座標（全球 2048×1024） */
  x: number;
  y: number;
  provinces: number;
  capital: number;
}

/** ラベルの位置（州の中心の球面平均）と首都。mode が国家以外なら民族・宗教ごと */
export function polityLabels(h: History, year: number, mode: OverlayMode = 'nation'): PolityLabel[] {
  const snap = snapshotAt(h, year);
  const keys = overlayKeys(h, year, mode).key;
  const W = h.world.width, Hh = h.world.height;
  const acc = new Map<number, { x: number; y: number; z: number; n: number }>();
  h.map.provinces.forEach((p, i) => {
    const s = keys[i];
    if (s < 0) return;
    const gx = p.center % W, gy = Math.floor(p.center / W);
    const lat = (0.5 - (gy + 0.5) / Hh) * Math.PI;
    const lon = ((gx + 0.5) / W) * Math.PI * 2 - Math.PI;
    const a = acc.get(s) ?? { x: 0, y: 0, z: 0, n: 0 };
    a.x += Math.cos(lat) * Math.cos(lon);
    a.y += Math.cos(lat) * Math.sin(lon);
    a.z += Math.sin(lat);
    a.n++;
    acc.set(s, a);
  });
  const out: PolityLabel[] = [];
  for (const [id, a] of acc) {
    const lon = Math.atan2(a.y, a.x);
    const lat = Math.atan2(a.z, Math.hypot(a.x, a.y));
    out.push({
      id,
      x: ((lon + Math.PI) / (2 * Math.PI)) * RENDER_W,
      y: (0.5 - lat / Math.PI) * RENDER_H,
      provinces: a.n,
      capital: mode === 'nation' ? snap.capital[id] : -1,
    });
  }
  return out.sort((a, b) => b.provinces - a.provinces);
}

/** 州の中心の地図画素座標 */
export function provincePixel(h: History, prov: number): [number, number] {
  const W = h.world.width, Hh = h.world.height;
  const c = h.map.provinces[prov].center;
  return [((c % W) + 0.5) / W * RENDER_W, (Math.floor(c / W) + 0.5) / Hh * RENDER_H];
}
