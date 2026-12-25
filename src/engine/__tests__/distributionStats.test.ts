import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { generateWorld, recalibrateWorld } from '../world';
import { simulateHistory } from '../history';
import {
  DIST_AXES, SIZE_CLASSES, addDistribution, emptyDistribution, formatDistribution, formatManaControl, formatManaPaired, manaControlSeeds, manaRun, quantile,
} from '../distributionStats';
import { formatMedievalAudit } from '../medievalAudit';

/**
 * 分布の集計とマナの対照実験（ループ 1 P2・ループ 2 P2-7・P2-8。再実行できる計測）。重いので本番の集計は既定では飛ばす。
 * 実行: DIST_STATS=1 npx vitest run distributionStats（DIST_STATS_OUT=ファイル で書き出す）
 */
const SEEDS = ['isekai', 'alpha', 'nova', 'gaia'];
const OUTPUTS = [0, 0.5, 1, 2, 4];

describe('分布の集計（P2-9・ループ 2 P2-7）', () => {
  it('1 つの世界・1 つの年で、どの軸も国の数・人口・面積の合計が全体と一致する。主要産業は分類 ID で数える', () => {
    const h = simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }));
    const s = emptyDistribution();
    addDistribution(s, h, [3000], 'isekai');
    expect(s.nationYears).toBeGreaterThan(0);
    for (const a of DIST_AXES) {
      if (a === '特産') continue; // 1 国が複数持つ
      const d = s.axes[a];
      expect(Object.values(d.count).reduce((x, y) => x + y, 0)).toBe(s.nationYears);
      expect(Object.values(d.pop).reduce((x, y) => x + y, 0)).toBeCloseTo(s.pop, -2);
      expect(Object.values(d.area).reduce((x, y) => x + y, 0)).toBeCloseTo(s.area, -2);
      // 世界別・年別の数も全体と一致する（1 世界・1 年なので同じ）
      expect(s.byWorld.isekai[a]).toEqual(d.count);
      expect(s.byYear['3000'][a]).toEqual(d.count);
    }
    // 主要産業のキーは安定した分類 ID（係数の数字を含まない）。係数は分類ごとの値の一覧に分けて持つ
    const ind = s.axes['主要産業（分類 ID）'].count;
    for (const k of Object.keys(ind)) expect(['none', 'magi', 'trade', 'mining', 'farming', 'herding', 'fishing']).toContain(k);
    for (const [k, xs] of Object.entries(s.industryLq)) expect(xs.length).toBe(ind[k]);
    const text = formatDistribution(s);
    expect(text).toContain('国の数');
    expect(text).toMatch(/合算（単一の世界・単一の年の値ではない）/);
    expect(text).toMatch(/首都の州の宗教で代理/);
    expect(text).toMatch(/首都の民族の音韻で代理/);
    expect(text).toMatch(/中央値 .*四分位/);
    expect(text).not.toMatch(/なし（最大は/);

    // マナの対照実験の 1 回分の集計が整合する
    const r = manaRun(h, 1, [3000], 'isekai');
    expect(Object.values(r.primaryMotives).reduce((x, y) => x + y, 0)).toBeLessThanOrEqual(r.wars);
    expect(Object.values(r.kinds).reduce((x, y) => x + y, 0)).toBe(r.polities);
    expect(r.byYear[0].alive).toBe(s.nationYears);
    // 寿命: 滅んだ国だけの平均と、打ち切られた（存続中の）国の数を別に持つ
    expect(r.fallen + r.censored).toBeLessThanOrEqual(h.polities.length);
    expect(r.censored).toBe(r.byYear[0].alive);
    // 規模別の国の数の合計は存続している国の数
    expect(r.bySize.map((x) => x.size)).toEqual(SIZE_CLASSES.map((c) => c.key));
    expect(r.bySize.reduce((a, x) => a + x.nations, 0)).toBe(r.byYear[0].alive);
    expect(formatManaControl([r])).toMatch(/3000 年で打ち切り/);
  }, 300_000);

  it('分位数と、対にした実験の差（seed ごとの差・中央値・範囲）の書式', () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(quantile([5], 0.25)).toBe(5);
    const fake = (seed: string, manaOutput: number, wars: number) => ({
      seed, manaOutput, polities: 10, byYear: [{ year: 3000, alive: 5, meanProvinces: 3, maxProvinces: 9, population: 1e6 }],
      meanLifespan: 500, fallenLifespan: 300, fallen: 5, censored: 5, wars, primaryMotives: {}, anyMotives: {}, kinds: {}, bySize: [],
    });
    const t = formatManaPaired([[fake('a', 0, 10), fake('a', 1, 12)], [fake('b', 0, 20), fake('b', 1, 15)]]);
    expect(t).toContain('基準との差 -2.0 / +5.0（中央値 1.5・範囲 -2.0〜5.0）');
    expect(t).toMatch(/総合効果/);
  });

  it.runIf(process.env.DIST_STATS)('4 つの世界 × 3 つの年の分布と、マナだけを変えた複数 seed の対照実験・中世上限の監査', () => {
    const s = emptyDistribution();
    for (const seed of SEEDS) addDistribution(s, simulateHistory(generateWorld({ seed, terrainVersion: 3 })), undefined, seed);
    const bySeed = manaControlSeeds(SEEDS, OUTPUTS, (seed) => generateWorld({ seed, terrainVersion: 3 }), recalibrateWorld, simulateHistory);
    const text = [
      formatDistribution(s),
      '--- マナの噴出量だけを変えた対照実験（seed ごとに対にする） ---',
      formatManaPaired(bySeed),
      '--- seed・噴出量ごとの詳細 ---',
      formatManaControl(bySeed.flat()),
      '--- 中世上限と選択肢の一覧監査 ---',
      formatMedievalAudit(),
    ].join('\n\n');
    if (process.env.DIST_STATS_OUT) writeFileSync(process.env.DIST_STATS_OUT, text);
    else console.log(text);
  }, 7_200_000);
});
