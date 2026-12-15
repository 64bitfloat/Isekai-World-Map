// カメラ: 東西のみ無限ループ、南北は極（±90°）で停止（トーラス化しない）

export interface Camera {
  /** 地図ピクセル座標でのカメラ中心 X（0..mapW に正規化） */
  cx: number;
  /** 地図ピクセル座標でのカメラ中心 Y */
  cy: number;
  /** 1 = 地図の南北全体がビューポートの高さに収まる */
  zoom: number;
}

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 12;

/** cameraX = ((cameraX % mapPixelWidth) + mapPixelWidth) % mapPixelWidth */
export function wrapCameraX(cx: number, mapW: number): number {
  return ((cx % mapW) + mapW) % mapW;
}

/** 地図ピクセル → 画面ピクセルの倍率 */
export function viewScale(zoom: number, viewH: number, mapH: number): number {
  return (zoom * viewH) / mapH;
}

/** 南北は極で停止: ビューの上端が北極、下端が南極を越えないようにクランプ */
export function clampCameraY(cy: number, zoom: number, viewH: number, mapH: number): number {
  const half = viewH / 2 / viewScale(zoom, viewH, mapH);
  if (half * 2 >= mapH) return mapH / 2;
  return Math.min(mapH - half, Math.max(half, cy));
}

export function normalizeCamera(c: Camera, viewH: number, mapW: number, mapH: number): Camera {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, c.zoom));
  return {
    zoom,
    cx: wrapCameraX(c.cx, mapW),
    cy: clampCameraY(c.cy, zoom, viewH, mapH),
  };
}

/** 画面座標 → 地図ピクセル座標（X は周期的に正規化） */
export function screenToMap(
  c: Camera,
  sx: number,
  sy: number,
  viewW: number,
  viewH: number,
  mapW: number,
  mapH: number,
): { mx: number; my: number } {
  const s = viewScale(c.zoom, viewH, mapH);
  return {
    mx: wrapCameraX(c.cx + (sx - viewW / 2) / s, mapW),
    my: c.cy + (sy - viewH / 2) / s,
  };
}

/** カーソル位置を固定したままズーム */
export function zoomAround(
  c: Camera,
  sx: number,
  sy: number,
  factor: number,
  viewW: number,
  viewH: number,
  mapW: number,
  mapH: number,
): Camera {
  const s0 = viewScale(c.zoom, viewH, mapH);
  const wx = c.cx + (sx - viewW / 2) / s0;
  const wy = c.cy + (sy - viewH / 2) / s0;
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, c.zoom * factor));
  const s1 = viewScale(zoom, viewH, mapH);
  return normalizeCamera(
    { zoom, cx: wx - (sx - viewW / 2) / s1, cy: wy - (sy - viewH / 2) / s1 },
    viewH,
    mapW,
    mapH,
  );
}

/**
 * 東西ループ描画のためのタイル左端 X 座標列（画面ピクセル）。
 * 何周ドラッグしても画面を隙間なく覆う。
 */
export function tileOffsets(c: Camera, viewW: number, viewH: number, mapW: number, mapH: number): number[] {
  const s = viewScale(c.zoom, viewH, mapH);
  const tileW = mapW * s;
  const origin = viewW / 2 - wrapCameraX(c.cx, mapW) * s;
  const first = origin - Math.ceil(origin / tileW) * tileW;
  const out: number[] = [];
  for (let x = first; x < viewW; x += tileW) out.push(x);
  return out;
}
