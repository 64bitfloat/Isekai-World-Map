// 陰影起伏（Hillshading）: 北西光源（方位 315°, 高度 ~45°）
// 正距円筒図法の「見た目」に合わせ、地図ピクセル空間（dx = dy）で勾配を計算する。

const LIGHT = (() => {
  // x: 東, y: 南（画面下向き）, z: 上。北西上空からの光。
  const v = [-1, -1, 1.45];
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
})();

/**
 * @param elevation 高解像度標高 [m]（W×H, 東西周期）
 * @param metersPerPixel 1 ピクセルの水平距離 [m]
 * @param exaggeration 鉛直誇張
 * @param wrap 東西周期（全球画像）。部分範囲では端をクランプ
 * @returns 平坦面 = 1 の相対照度（>1 明, <1 影）
 */
export function computeHillshade(
  elevation: Float32Array,
  W: number,
  H: number,
  metersPerPixel: number,
  exaggeration = 18,
  oceanExaggeration = 4,
  wrap = true,
): Float32Array {
  const out = new Float32Array(W * H);
  const flat = LIGHT[2];
  const inv = 1 / (2 * metersPerPixel);
  for (let y = 0; y < H; y++) {
    const yu = y > 0 ? y - 1 : y;
    const yd = y < H - 1 ? y + 1 : y;
    const row = y * W;
    for (let x = 0; x < W; x++) {
      const xl = x > 0 ? x - 1 : wrap ? W - 1 : 0;
      const xr = x < W - 1 ? x + 1 : wrap ? 0 : W - 1;
      const e = elevation[row + x];
      const k = e < 0 ? oceanExaggeration : exaggeration;
      const dzdx = (elevation[row + xr] - elevation[row + xl]) * inv * k;
      const dzdy = (elevation[yd * W + x] - elevation[yu * W + x]) * inv * k;
      // 法線 n = (-dz/dx, -dz/dy, 1)
      const nl = Math.hypot(dzdx, dzdy, 1);
      const d = (-dzdx * LIGHT[0] - dzdy * LIGHT[1] + LIGHT[2]) / nl;
      out[row + x] = Math.max(0, d) / flat;
    }
  }
  return out;
}
