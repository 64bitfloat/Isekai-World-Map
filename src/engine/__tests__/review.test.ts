// Codex レビュー（docs/codex-review-result.md）の再現条件による回帰テスト
import { describe, expect, it } from 'vitest';
import { Koppen, type World } from '../../types/world';
import { generateWorld } from '../world';
import { classifyKoppen } from '../climate';
import { getGrid } from '../sphere';

export const REVIEW_SEEDS = ['isekai', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const cache = new Map<string, World>();
export function reviewWorld(seed: string): World {
  let w = cache.get(seed);
  if (!w) cache.set(seed, (w = generateWorld({ seed })));
  return w;
}

describe('§1 標高を確定してから気候と流量を計算する', () => {
  it.each(REVIEW_SEEDS)('seed=%s: 全陸セルで保存値からの気候再分類が保存区分と一致する', (seed) => {
    const w = reviewWorld(seed);
    const g = getGrid();
    const c = w.climate;
    let mismatch = 0;
    for (let i = 0; i < g.N; i++) {
      if (w.elevation[i] < 0) continue;
      const T = c.temperature[i];
      const A = c.amplitude[i];
      const lat = (g.rowLat[Math.floor(i / g.W)] * 180) / Math.PI;
      const k = classifyKoppen(T, T + A / 2, T - A / 2, c.precipitation[i], c.summerDry[i], lat, w.ice[i] > 50);
      if (k !== c.koppen[i]) mismatch++;
    }
    expect(mismatch).toBe(0);
  });

  it.each(REVIEW_SEEDS)('seed=%s: 保存気温は保存標高から気温減率で再現できる', (seed) => {
    const w = reviewWorld(seed);
    const c = w.climate;
    for (let i = 0; i < w.elevation.length; i++) {
      if (w.elevation[i] < 0 || c.koppen[i] === Koppen.Ocean) continue;
      expect(Math.abs(c.seaLevelTemp[i] - 6.5 * Math.max(0, w.elevation[i]) / 1000 - c.temperature[i])).toBeLessThan(0.01);
    }
  });
});
