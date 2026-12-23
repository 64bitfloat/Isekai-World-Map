// 政治レイヤー: 州 → 国の塗り分けと国境線（古地図の上に重ねる）
// 国境は計算グリッド（約 156km）のセル境界をそのまま描かず、ノイズで揺らした座標で
// 最寄りのセルを引くことで、地形に沿った有機的な線にする（セルの矩形を描かない）。
import { familyColor } from '../engine/language';
import type { World } from '../types/world';
import { snapshotAt, type History } from '../engine/history';
import { demonLanguages } from '../engine/demonLanguage';
import { demonSettingsVersion } from '../engine/demons';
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
const PAPER = [244, 232, 204] as const;
/** 水彩の滲み: 国の境から何画素まで縁を濃くするか */
const WASH_EDGE = 5;

/**
 * 国の色をくすんだ水彩調にする: 彩度を落とし（灰へ寄せる）、紙の色を透かす。
 * 塗りは境の近くほど濃く（水彩の絵の具が縁に溜まる）、内側は淡い
 */
function watercolor(c: readonly [number, number, number]): [number, number, number] {
  const g = (c[0] + c[1] + c[2]) / 3;
  const d = [c[0] + (g - c[0]) * 0.4, c[1] + (g - c[1]) * 0.4, c[2] + (g - c[2]) * 0.4];
  // 少し暖色へ（羊皮紙の上で浮かないように）
  return [d[0] * 0.92 + 18, d[1] * 0.9 + 12, d[2] * 0.85 + 4];
}

/** 塗りの境（国の境・海岸）からの画素距離（上限 cap、2 パスのチャンファー。東西は周期） */
function edgeDistance(key: (p: number) => number, W: number, H: number, cap: number): Uint8Array {
  const d = new Uint8Array(W * H).fill(cap);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = y * W + x;
      const k = key(p);
      if (k < 0) continue;
      const r = y * W + ((x + 1) % W), l = y * W + ((x - 1 + W) % W);
      if (key(r) !== k || key(l) !== k || (y > 0 && key(p - W) !== k) || (y < H - 1 && key(p + W) !== k)) d[p] = 0;
    }
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = y * W + x;
      let v = d[p];
      v = Math.min(v, d[y * W + ((x - 1 + W) % W)] + 1);
      if (y > 0) v = Math.min(v, d[p - W] + 1);
      d[p] = v;
    }
  }
  for (let y = H - 1; y >= 0; y--) {
    for (let x = W - 1; x >= 0; x--) {
      const p = y * W + x;
      let v = d[p];
      v = Math.min(v, d[y * W + ((x + 1) % W)] + 1);
      if (y < H - 1) v = Math.min(v, d[p + W] + 1);
      d[p] = v;
    }
  }
  return d;
}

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
  const edge = edgeDistance((p) => (pp[p] < 0 ? -2 : owner[pp[p]] < 0 ? -1 : owner[pp[p]]), W, H, WASH_EDGE);
  const washCache = new Map<number, [number, number, number]>();
  const wash = (k: number) => {
    let c = washCache.get(k);
    if (!c) washCache.set(k, (c = watercolor(color(k))));
    return c;
  };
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
          d[o] = 120; d[o + 1] = 105; d[o + 2] = 90; d[o + 3] = 80;
        } else {
          d[o] = 170; d[o + 1] = 160; d[o + 2] = 145; d[o + 3] = 40;
        }
      } else if (s >= 0) {
        // 水彩の国塗り: 内側は淡く紙を透かし、境に近いほど絵の具が溜まったように濃い。境は同じ色を沈ませた細い線
        const c = wash(s);
        if (border) {
          d[o] = c[0] * 0.55 + 20; d[o + 1] = c[1] * 0.5 + 14; d[o + 2] = c[2] * 0.45 + 10; d[o + 3] = 150;
        } else {
          const t = 1 - edge[p] / WASH_EDGE; // 境で 1 → 内側で 0
          const k = 0.72 - 0.12 * t;
          d[o] = c[0] * k + PAPER[0] * (1 - k); d[o + 1] = c[1] * k + PAPER[1] * (1 - k); d[o + 2] = c[2] * k + PAPER[2] * (1 - k);
          d[o + 3] = 78 + 52 * t * t;
        }
      } else if (border) {
        d[o] = 90; d[o + 1] = 65; d[o + 2] = 45; d[o + 3] = 95;
      } else if (blank) {
        const k = blank[prov];
        if (k && k !== 'empty') {
          const c = BLANK_INFO[k].color;
          const on = blankPattern(k, x, y);
          d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = on ? 150 : 22;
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

/**
 * 言語（民族）・宗教の分布のハイライト: その年のスナップショットで、州の代表の民族／宗教が id の州を淡く灯す（province は id の州 1 つ）。
 * 古地図に合わせて、朱の淡い滲みと細い輪郭（透明背景の 2048×1024）
 */
const distCache = new WeakMap<History, Map<string, HTMLCanvasElement>>();
export function distributionCanvas(h: History, year: number, kind: 'culture' | 'religion' | 'demonLanguage' | 'province', id: number): HTMLCanvasElement {
  const snap = snapshotAt(h, year);
  let m = distCache.get(h);
  if (!m) {
    m = new Map();
    distCache.set(h, m);
  }
  const ck = `${kind}:${id}:${kind === 'province' ? 0 : snap.year}:${kind === 'demonLanguage' ? demonSettingsVersion : 0}`;
  const hit = m.get(ck);
  if (hit) return hit;
  const W = RENDER_W, H = RENDER_H;
  const pp = pixelProvinces(h);
  // 魔族語は話される州（生息地のまとまり。年に依らない）を灯す
  const dl = kind === 'demonLanguage' ? new Set(demonLanguages(h)[id]?.provinces ?? []) : null;
  const arr = kind === 'culture' ? snap.culture : snap.religion;
  const on = kind === 'province' ? (p: number) => pp[p] === id : dl ? (p: number) => pp[p] >= 0 && dl.has(pp[p]) : (p: number) => pp[p] >= 0 && arr[pp[p]] === id;
  const img = new ImageData(W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = y * W + x;
      if (!on(p)) continue;
      const edge = !on(y * W + ((x + 1) % W)) || !on(y * W + ((x - 1 + W) % W)) || (y > 0 && !on(p - W)) || (y < H - 1 && !on(p + W));
      const o = p * 4;
      if (edge) { d[o] = 150; d[o + 1] = 52; d[o + 2] = 28; d[o + 3] = 210; }
      else { d[o] = 214; d[o + 1] = 128; d[o + 2] = 60; d[o + 3] = 88; }
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  canvas.getContext('2d')!.putImageData(img, 0, 0);
  if (m.size > 30) m.delete(m.keys().next().value!);
  m.set(ck, canvas);
  return canvas;
}

/** 選んだ国の輪郭（朱の細い線と、ごく淡い内側の滲み）。表示年の領土 */
const polityOutlineCache = new WeakMap<History, Map<string, HTMLCanvasElement>>();
export function polityOutlineCanvas(h: History, year: number, id: number): HTMLCanvasElement {
  const snap = snapshotAt(h, year);
  let m = polityOutlineCache.get(h);
  if (!m) {
    m = new Map();
    polityOutlineCache.set(h, m);
  }
  const ck = `${id}:${snap.year}`;
  const hit = m.get(ck);
  if (hit) return hit;
  const W = RENDER_W, H = RENDER_H;
  const pp = pixelProvinces(h);
  const on = (p: number) => pp[p] >= 0 && snap.owner[pp[p]] === id;
  const img = new ImageData(W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = y * W + x;
      if (!on(p)) continue;
      const r = y * W + ((x + 1) % W), l = y * W + ((x - 1 + W) % W);
      const edge = !on(r) || !on(l) || (y > 0 && !on(p - W)) || (y < H - 1 && !on(p + W));
      const o = p * 4;
      if (edge) { d[o] = 140; d[o + 1] = 30; d[o + 2] = 18; d[o + 3] = 235; }
      else { d[o] = 200; d[o + 1] = 90; d[o + 2] = 50; d[o + 3] = 22; }
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  canvas.getContext('2d')!.putImageData(img, 0, 0);
  if (m.size > 20) m.delete(m.keys().next().value!);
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
