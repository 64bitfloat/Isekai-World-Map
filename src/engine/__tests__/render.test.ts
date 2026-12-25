// ズーム時の詳細レイヤー（任意範囲・任意解像度の描画）の検証
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import {
  RENDER_H,
  RENDER_W,
  buildTerrain,
  buildTerrainRegion,
  detailOctaves,
  renderRegionPixels,
  type RenderRegion,
} from '../../renderer/mapRenderer';

const world = generateWorld({ seed: 'isekai', terrainVersion: 3 });

/** 海陸境界の画素数 */
function coastPixels(elev: Float32Array, w: number, h: number): number {
  let n = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x + 1 < w; x++) {
      const i = y * w + x;
      if (elev[i] >= 0 !== elev[i + 1] >= 0) n++;
      if (y + 1 < h && elev[i] >= 0 !== elev[i + w] >= 0) n++;
    }
  }
  return n;
}

describe('詳細レイヤーの描画範囲', () => {
  it('オクターブ数は全球 2048px で 4、拡大するほど増える（上限 9）', () => {
    expect(detailOctaves(RENDER_W)).toBe(4);
    expect(detailOctaves(RENDER_W * 4)).toBeGreaterThan(4);
    expect(detailOctaves(RENDER_W * 64)).toBe(9);
  });

  it('同じ解像度の部分範囲は全球画像の切り出しと一致する（ズーム切替で地形が跳ばない）', () => {
    const full = buildTerrain(world);
    const r: RenderRegion = { totalW: RENDER_W, totalH: RENDER_H, x0: 900, y0: 300, w: 160, h: 120 };
    const part = buildTerrainRegion(world, r);
    for (let y = 0; y < r.h; y++) {
      for (let x = 0; x < r.w; x++) {
        const a = part.elevation[y * r.w + x];
        const b = full.elevation[(r.y0 + y) * RENDER_W + r.x0 + x];
        expect(Math.abs(a - b)).toBeLessThan(0.5);
        expect(part.koppen[y * r.w + x]).toBe(full.koppen[(r.y0 + y) * RENDER_W + r.x0 + x]);
      }
    }
  });

  it('日付変更線（x = 0）をまたぐ範囲も継ぎ目なく描ける', () => {
    const totalW = RENDER_W * 4;
    const a = buildTerrainRegion(world, { totalW, totalH: totalW / 2, x0: totalW - 64, y0: 1800, w: 128, h: 96 });
    const b = buildTerrainRegion(world, { totalW, totalH: totalW / 2, x0: -64, y0: 1800, w: 128, h: 96 });
    expect(Array.from(a.elevation)).toEqual(Array.from(b.elevation));
    // 継ぎ目（列 63 → 64）の段差は、範囲内の典型的な隣接差と同程度
    let seam = 0, typical = 0, n = 0;
    for (let y = 0; y < 96; y++) {
      const row = y * 128;
      seam += Math.abs(a.elevation[row + 64] - a.elevation[row + 63]);
      for (let x = 1; x < 128; x++) typical += Math.abs(a.elevation[row + x] - a.elevation[row + x - 1]);
      n += 127;
    }
    expect(seam / 96).toBeLessThan((typical / n) * 3 + 1);
  });

  it('拡大すると海岸線が細かくなる（フラクタル: 4 倍解像度で境界画素が 4 倍超）', () => {
    let lo = 0, hi = 0;
    for (const [x0, y0] of [[700, 380], [1100, 420], [300, 500], [1500, 300]]) {
      const r1: RenderRegion = { totalW: RENDER_W, totalH: RENDER_H, x0, y0, w: 128, h: 96 };
      const r4: RenderRegion = { totalW: RENDER_W * 4, totalH: RENDER_H * 4, x0: x0 * 4, y0: y0 * 4, w: 512, h: 384 };
      lo += coastPixels(buildTerrainRegion(world, r1).elevation, r1.w, r1.h);
      hi += coastPixels(buildTerrainRegion(world, r4).elevation, r4.w, r4.h);
    }
    expect(lo).toBeGreaterThan(0);
    expect(hi / lo).toBeGreaterThan(4.2);
  });

  it.each(['atlas', 'parchment', 'tectonic', 'climate', 'hydrology'] as const)('%s レイヤーを部分描画できる', (layer) => {
    const r: RenderRegion = { totalW: RENDER_W * 3, totalH: RENDER_H * 3, x0: 2500, y0: 1300, w: 200, h: 150 };
    const px = renderRegionPixels(world, layer, r);
    expect(px.length).toBe(r.w * r.h * 4);
    for (let i = 3; i < px.length; i += 4 * 97) expect(px[i]).toBe(255);
  });
});
