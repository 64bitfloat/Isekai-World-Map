import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { generateWorld } from '../world';
import { simulateHistory } from '../history';
import { addKindStats, emptyKindStats, finalizeKindStats, formatKindStats } from '../polityKindStats';

/**
 * 政体選択の内訳（再実行できる計測）。4 つの世界で 3000 年を回すので重く、既定では飛ばす。
 * 実行: KIND_STATS=1 npx vitest run polityKindStats（KIND_STATS_OUT=ファイル で書き出す）
 */
const SEEDS = ['isekai', 'alpha', 'nova', 'gaia'];

describe('政体選択の内訳', () => {
  it('1 つの世界で集計が整合する', () => {
    const world = generateWorld({ seed: 'isekai', terrainVersion: 3 });
    const s = emptyKindStats();
    addKindStats(s, world, simulateHistory(world), [3000], false);
    const f = finalizeKindStats(s);
    expect(f.creations).toBeGreaterThan(0);
    expect(f.onlyKingdom + f.kingdomDespiteAlternatives).toBe(f.kingdom);
    expect(f.founded + f.split).toBe(f.creations);
    expect(Object.values(f.chosen).reduce((a, b) => a + b, 0)).toBe(f.creations);
    expect(f.meanPKingdom).toBeGreaterThanOrEqual(0);
    expect(f.meanPKingdom).toBeLessThanOrEqual(1);
  }, 300_000);

  it.runIf(process.env.KIND_STATS)('4 つの世界の内訳', () => {
    const s = emptyKindStats();
    for (const seed of SEEDS) {
      const world = generateWorld({ seed, terrainVersion: 3 });
      addKindStats(s, world, simulateHistory(world));
    }
    const text = formatKindStats(finalizeKindStats(s));
    if (process.env.KIND_STATS_OUT) writeFileSync(process.env.KIND_STATS_OUT, text);
    else console.log(text);
  }, 3_600_000);
});
