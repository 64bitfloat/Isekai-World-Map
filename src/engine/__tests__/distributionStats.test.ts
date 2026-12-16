import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { generateWorld, recalibrateWorld } from '../world';
import { simulateHistory } from '../history';
import { DIST_AXES, addDistribution, emptyDistribution, formatDistribution, formatManaControl, manaControl, manaRun } from '../distributionStats';

/**
 * 分布の集計とマナの対照実験（ループ 1 P2。再実行できる計測）。重いので本番の集計は既定では飛ばす。
 * 実行: DIST_STATS=1 npx vitest run distributionStats（DIST_STATS_OUT=ファイル で書き出す）
 */
const SEEDS = ['isekai', 'alpha', 'nova', 'gaia'];
const OUTPUTS = [0, 0.5, 1, 2, 4];

describe('分布の集計（P2-9）', () => {
  it('1 つの世界・1 つの年で、どの軸も国の数・人口・面積の合計が全体と一致する', () => {
    const h = simulateHistory(generateWorld({ seed: 'isekai' }));
    const s = emptyDistribution();
    addDistribution(s, h, [3000]);
    expect(s.nationYears).toBeGreaterThan(0);
    for (const a of DIST_AXES) {
      if (a === '特産') continue; // 1 国が複数持つ
      const d = s.axes[a];
      expect(Object.values(d.count).reduce((x, y) => x + y, 0)).toBe(s.nationYears);
      expect(Object.values(d.pop).reduce((x, y) => x + y, 0)).toBeCloseTo(s.pop, -2);
      expect(Object.values(d.area).reduce((x, y) => x + y, 0)).toBeCloseTo(s.area, -2);
    }
    expect(formatDistribution(s)).toContain('国の数');

    // マナの対照実験の 1 回分の集計が整合する
    const r = manaRun(h, 1, [3000]);
    expect(Object.values(r.primaryMotives).reduce((x, y) => x + y, 0)).toBeLessThanOrEqual(r.wars);
    expect(Object.values(r.kinds).reduce((x, y) => x + y, 0)).toBe(r.polities);
    expect(r.byYear[0].alive).toBe(s.nationYears);
  }, 300_000);

  it.runIf(process.env.DIST_STATS)('4 つの世界 × 3 つの年の分布と、マナだけを変えた対照実験', () => {
    const s = emptyDistribution();
    for (const seed of SEEDS) addDistribution(s, simulateHistory(generateWorld({ seed })));
    const runs = manaControl(generateWorld({ seed: 'isekai' }), OUTPUTS, recalibrateWorld, simulateHistory);
    const text = `${formatDistribution(s)}\n\n--- マナの噴出量だけを変えた対照実験（seed isekai） ---\n${formatManaControl(runs)}`;
    if (process.env.DIST_STATS_OUT) writeFileSync(process.env.DIST_STATS_OUT, text);
    else console.log(text);
  }, 7_200_000);
});
