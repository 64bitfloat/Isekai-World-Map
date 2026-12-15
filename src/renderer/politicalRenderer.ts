// 政治レイヤー: 州 → 国の塗り分けと国境線（古地図の上に重ねる）
// 国境は計算グリッド（約 156km）のセル境界をそのまま描かず、ノイズで揺らした座標で
// 最寄りのセルを引くことで、地形に沿った有機的な線にする（セルの矩形を描かない）。
import { familyColor } from '../engine/language';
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

export type OverlayMode = 'nation' | 'culture' | 'family' | 'religion';

/** 州 → 塗り分けのキー（国 / 民族 / 宗教）と色 */
export function overlayKeys(h: History, year: number, mode: OverlayMode): { key: ArrayLike<number>; color: (k: number) => [number, number, number] } {
  const snap = snapshotAt(h, year);
  if (mode === 'culture') return { key: snap.culture, color: (k) => h.cultures[k].color };
  if (mode === 'family') return { key: Int32Array.from(snap.culture, (c) => (c >= 0 ? h.cultures[c].family : -1)), color: (k) => familyColor(h, k) };
  if (mode === 'religion') return { key: snap.religion, color: (k) => h.religions[k].color };
  return { key: snap.owner, color: (k) => h.polities[k].color };
}

/** 国塗りを寄せる紙の色 */
const PAPER = [244, 230, 200] as const;

/** その年の政治オーバーレイ（透明背景の 2048×1024 キャンバス） */
/**
 * visible: 表示の絞り込み（国家表示だけ）。含まれない国は灰色で薄く塗り、国境も細くする。visKey はキャッシュの区別に使う
 */
export function politicalCanvas(h: History, year: number, mode: OverlayMode = 'nation', visible: Set<number> | null = null, visKey = ''): HTMLCanvasElement {
  const snap = snapshotAt(h, year);
  if (mode !== 'nation') visible = null;
  let m = canvasCache.get(h);
  if (!m) {
    m = new Map();
    canvasCache.set(h, m);
  }
  const ck = `${mode}:${snap.year}:${visible ? visKey : ''}`;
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
      const dn = y < H - 1 ? p + W : p;
      // 国境は細く（1 画素）: 右と下の隣だけを見て、境の片側にだけ線を引く。計算の区画の境は描かない
      let border = false;
      for (const q of [r, dn]) {
        const sq = stateAt(q);
        if (sq === -2) continue; // 海岸は古地図の輪郭線に任せる
        if (sq !== s) border = true;
      }
      const o = p * 4;
      if (s >= 0 && visible && !visible.has(s)) {
        // 絞り込みで隠す国: 灰色で薄く（国の境だけ淡く残す）
        if (border) {
          d[o] = 120; d[o + 1] = 105; d[o + 2] = 90; d[o + 3] = 90;
        } else {
          d[o] = 170; d[o + 1] = 160; d[o + 2] = 145; d[o + 3] = 50;
        }
      } else if (s >= 0) {
        // 古地図の淡い国塗り: 国の色を紙の色へ寄せ、境は同じ色を濃くした細い線
        const c = color(s);
        if (border) {
          d[o] = c[0] * 0.42 + 40; d[o + 1] = c[1] * 0.36 + 28; d[o + 2] = c[2] * 0.32 + 18; d[o + 3] = 175;
        } else {
          d[o] = c[0] * 0.62 + PAPER[0] * 0.38; d[o + 1] = c[1] * 0.62 + PAPER[1] * 0.38; d[o + 2] = c[2] * 0.62 + PAPER[2] * 0.38; d[o + 3] = 118;
        }
      } else if (border) {
        d[o] = 90; d[o + 1] = 65; d[o + 2] = 45; d[o + 3] = 110;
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

/** 区画（州）の輪郭（分岐の対象を地図で示す）。画素の外接矩形だけの小さな画像と、その左上の地図画素座標 */
const outlineCache = new WeakMap<History, Map<number, { canvas: HTMLCanvasElement; x0: number; y0: number } | null>>();
export function provinceOutline(h: History, prov: number): { canvas: HTMLCanvasElement; x0: number; y0: number } | null {
  let m = outlineCache.get(h);
  if (!m) {
    m = new Map();
    outlineCache.set(h, m);
  }
  if (m.has(prov)) return m.get(prov)!;
  const pp = pixelProvinces(h);
  const W = RENDER_W, H = RENDER_H;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  // 東西の継ぎ目をまたぐ区画は、中心の経度を基準に画素を並べ直す
  const [cx] = provincePixel(h, prov);
  const unwrap = (x: number) => (x - cx > W / 2 ? x - W : cx - x > W / 2 ? x + W : x);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (pp[y * W + x] !== prov) continue;
    const ux = unwrap(x);
    if (ux < x0) x0 = ux;
    if (ux > x1) x1 = ux;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (x1 < 0) {
    m.set(prov, null);
    return null;
  }
  const cw = x1 - x0 + 3, ch = y1 - y0 + 3;
  const img = new ImageData(cw, ch);
  const d = img.data;
  const at = (ux: number, y: number) => y >= 0 && y < H && pp[y * W + (((ux % W) + W) % W)] === prov;
  for (let y = y0 - 1; y <= y1 + 1; y++) for (let ux = x0 - 1; ux <= x1 + 1; ux++) {
    if (!at(ux, y)) continue;
    const edge = !at(ux + 1, y) || !at(ux - 1, y) || !at(ux, y + 1) || !at(ux, y - 1);
    const o = ((y - y0 + 1) * cw + (ux - x0 + 1)) * 4;
    if (edge) { d[o] = 255; d[o + 1] = 70; d[o + 2] = 40; d[o + 3] = 255; }
    else { d[o] = 255; d[o + 1] = 120; d[o + 2] = 60; d[o + 3] = 60; }
  }
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  canvas.getContext('2d')!.putImageData(img, 0, 0);
  const out = { canvas, x0: x0 - 1, y0: y0 - 1 };
  m.set(prov, out);
  return out;
}
