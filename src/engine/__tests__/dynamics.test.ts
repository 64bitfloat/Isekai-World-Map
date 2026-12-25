// Codex レビュー: 地形（山が海岸に偏る）と歴史動態（興亡の勢いと崩壊）
// 1. 地形モデル 2（大陸核をプレートから独立させる）と、モデル 1 の再現性
// 2. 講和の領土移転・征服の勢い・内戦・中央崩壊・征服地の反乱と、興亡の釣り合い
import { describe, expect, it } from 'vitest';
import { advanceDeepTime, generateWorld } from '../world';
import { terrainStats } from '../terrainStats';
import { worldKey } from '../../ai/records';
import { parseSave } from '../historySession';
import { HISTORY_YEARS, historyRun, simulateHistory, snapshotAt, type History } from '../history';
import type { Decision } from '../factors';

/** 標高の重み付き和（地形が 1 セルでも変われば変わる） */
const checksum = (e: Float32Array, m: number) => {
  let s = 0;
  for (let i = 0; i < e.length; i++) s += e[i] * ((i % m) + 1);
  return s;
};

describe('1. 地形モデル', () => {
  it('モデル 1 は、版の項目を入れる前と同じ大陸図になる（地質時間を進めても同じ）', () => {
    // 版の項目を入れる前のコード（d3c1b00）で計算した値
    const before: Record<string, [number, number]> = {
      isekai: [-4878545953.336, -4288903335.308],
      'terra-42': [-4542509928.869, -4093619520.025],
    };
    for (const [seed, [s1, s2]] of Object.entries(before)) {
      const w = generateWorld({ seed, terrainVersion: 1 });
      expect(checksum(w.elevation, 97)).toBeCloseTo(s1, 1);
      expect(checksum(advanceDeepTime(w).elevation, 89)).toBeCloseTo(s2, 1);
    }
  });

  it('新しい世界はモデル 4（次の作業 55 周目から）。版のない保存はモデル 1 として読み、記録の鍵もモデル 1・2 は前と同じ', () => {
    expect(generateWorld({ seed: 'k' }).params.terrainVersion).toBe(4);
    const save = parseSave({ version: 2, engine: 3, rng: 2, phase1: { params: { seed: 'old', oceanFraction: 0.7, globalTemperature: 15, moisture: 1, manaOutput: 1, plateCount: 9 }, ops: [] }, year: 0, pending: null, policy: {}, choices: [] });
    expect(save!.phase1.params.terrainVersion).toBe(1);
    const w1 = generateWorld({ seed: 'k', terrainVersion: 1 });
    expect(worldKey(w1)).toBe('k|0.7|15|1|1|9|0|quantile');
    expect(worldKey(generateWorld({ seed: 'k', terrainVersion: 2 }))).toBe('k|0.7|15|1|1|9|0|quantile|t2');
    expect(worldKey(generateWorld({ seed: 'k', terrainVersion: 3 }))).toBe('k|0.7|15|1|1|9|0|quantile|t3|d240');
  });

  const SEEDS = ['isekai', 'alpha', 'terra-42', 'nova', 'zephyr', '12345'];
  const stats = SEEDS.map((seed) => ({
    v1: terrainStats(generateWorld({ seed, terrainVersion: 1 })),
    v2: terrainStats(generateWorld({ seed, terrainVersion: 2 })),
  }));

  it('モデル 2 では山が海岸に集まらない: 山地のうち海岸から 400 km 以内の割合が下がり、内陸が海岸より低くならない', () => {
    const mean = (f: (s: (typeof stats)[number]) => number) => stats.reduce((x, s) => x + f(s), 0) / stats.length;
    expect(mean((s) => s.v1.mountainsNearCoast)).toBeGreaterThan(0.6);
    expect(mean((s) => s.v2.mountainsNearCoast)).toBeLessThan(0.35);
    for (const s of stats) expect(s.v2.mountainsNearCoast).toBeLessThan(0.45);
    // 内陸（海岸から 700 km 超）の平均標高 / 海岸部（400 km 以内）の平均標高
    expect(mean((s) => s.v1.interiorToCoastRatio)).toBeLessThan(0.75);
    expect(mean((s) => s.v2.interiorToCoastRatio)).toBeGreaterThan(1);
    // 陸の上の収束境界も、海岸際だけでなく大陸の内側にある
    expect(mean((s) => s.v2.convergentNearCoast)).toBeLessThan(mean((s) => s.v1.convergentNearCoast) - 0.3);
  });

  it('モデル 2 では大陸が複数のプレートにまたがる', () => {
    const multi = stats.filter((s) => s.v2.multiPlateContinents > 0).length;
    expect(multi).toBe(SEEDS.length);
    const share = stats.reduce((x, s) => x + s.v2.multiPlateContinents, 0) / stats.length;
    expect(share).toBeGreaterThan(0.6);
  });
});

describe('2. 歴史の興亡', () => {
  const SEEDS = ['isekai', 'alpha', 'nova'];
  const runs: History[] = SEEDS.map((seed) => simulateHistory(generateWorld({ seed, terrainVersion: 3 })));

  it('3000 年前（500 年まで）に建った国で最後まで残るのは片手で数えるほど', () => {
    for (const h of runs) {
      const last = snapshotAt(h, HISTORY_YEARS);
      const ancient = h.polities.filter((p) => p.fell === null && p.founded <= 500 && last.owner.some((o) => o === p.id));
      expect(ancient.length).toBeLessThanOrEqual(6);
    }
  });

  it('講和では戦争目的・兵站・兵力比に応じて複数の州が移る', () => {
    for (const h of runs) {
      const won = h.diag.transfers.filter((x) => x > 0);
      expect(won.reduce((a, b) => a + b, 0) / won.length).toBeGreaterThan(2.5);
      expect(won.filter((x) => x >= 5).length).toBeGreaterThan(20);
      // 講和で獲得した州の数は根拠（講和の上限）を超えない（併合で追加移転した州は別の計算値）
      for (const e of h.events.filter((x) => x.kind === 'war' && x.success)) {
        const cap = e.facts!.find((f) => f.label === '講和で取れる州の上限')!.value;
        const got = e.facts!.find((f) => f.label.startsWith('講和で獲得した州'))!.value;
        expect(got).toBeLessThanOrEqual(cap);
      }
    }
  });

  it('征服の勢い: 勝ち続けた国が大陸の大半を占めることがあり、勢いのある国に小国が服属する', () => {
    let empires = 0;
    for (const h of runs) {
      expect(h.diag.submit).toBeGreaterThan(10);
      const cont = h.map.provinces.map((pv) => h.world.hydrology.continentId[pv.center]);
      const size = new Map<number, number>();
      for (const c of cont) if (c >= 0) size.set(c, (size.get(c) ?? 0) + 1);
      let peak = 0;
      for (const [c, n] of size) {
        if (n < 80) continue;
        for (let y = 800; y <= HISTORY_YEARS; y += 50) {
          const s = snapshotAt(h, y);
          const cnt = new Map<number, number>();
          let tot = 0;
          for (let i = 0; i < s.owner.length; i++) if (cont[i] === c && s.owner[i] >= 0) { cnt.set(s.owner[i], (cnt.get(s.owner[i]) ?? 0) + 1); tot++; }
          for (const v of cnt.values()) peak = Math.max(peak, v / Math.max(1, tot));
        }
      }
      if (peak >= 0.5) empires++;
      expect(h.events.some((e) => e.kind === 'war' && e.motives?.includes('conquest'))).toBe(true);
    }
    expect(empires).toBeGreaterThanOrEqual(2);
  });

  it('帝国の崩壊: 継承争いの内戦・首都陥落後の中央崩壊・征服地の反乱で大国が割れる', () => {
    for (const h of runs) {
      expect(h.diag.civilWar).toBeGreaterThan(20);
      expect(h.diag.collapse).toBeGreaterThan(0);
      expect(h.diag.revolt).toBeGreaterThan(20);
      for (const e of h.events.filter((x) => x.kind === 'civilwar' || x.kind === 'collapse')) {
        // 分立した国は、元の国を分離元に持つ
        const parent = e.kind === 'civilwar' ? e.polities[1] : e.polities[0];
        const children = e.kind === 'civilwar' ? [e.polities[0], ...e.polities.slice(2)] : e.polities.slice(2);
        for (const c of children) expect(h.polities[c].parent).toBe(parent);
        expect(e.facts!.length).toBeGreaterThan(3);
      }
    }
  });

  it('統一して終わりにも、小国が並ぶだけにもならない', () => {
    for (const h of runs) {
      for (const y of [1500, 2000, 2500, 3000]) {
        const s = snapshotAt(h, y);
        const cnt = new Map<number, number>();
        let tot = 0;
        for (const o of s.owner) if (o >= 0) { cnt.set(o, (cnt.get(o) ?? 0) + 1); tot++; }
        // 世界の国に属する州のうち、最大の国が 6 割を超えない。国は 15 か国以上ある
        expect(Math.max(...cnt.values()) / tot).toBeLessThan(0.6);
        expect(cnt.size).toBeGreaterThanOrEqual(15);
      }
    }
  });
});

describe('3. 内戦の分岐点', () => {
  /** すべて自動で最後まで回し、出てきた分岐点も集める */
  const decisions: Decision[] = [];
  const gen = historyRun(generateWorld({ seed: 'isekai', terrainVersion: 3 }));
  let r = gen.next();
  while (!r.done) {
    if (r.value.type === 'decision') decisions.push(r.value.decision);
    r = gen.next(undefined);
  }
  const h = r.value;

  it('内戦のカードの確率の合計は 1 で、起きた割合がカードの確率とおおむね一致する', () => {
    const civ = decisions.filter((d) => d.kind === 'civilwar');
    expect(civ.length).toBeGreaterThan(20);
    for (const d of civ) expect(d.options.reduce((s, o) => s + o.p, 0)).toBeCloseTo(1, 6);
    const expected = civ.reduce((s, d) => s + d.p, 0);
    const happened = h.events.filter((e) => e.kind === 'civilwar').length;
    expect(Math.abs(happened - expected)).toBeLessThan(4 * Math.sqrt(expected) + 5);
    // 独立のカードも同じ
    const sec = decisions.filter((d) => d.kind === 'secession');
    const expSec = sec.reduce((s, d) => s + d.p, 0);
    expect(Math.abs(h.events.filter((e) => e.kind === 'secession').length - expSec)).toBeLessThan(4 * Math.sqrt(expSec) + 5);
  });

  it('内戦が起きたときは、乱数が内戦の確率以下（facts と結果が一致する）', () => {
    for (const e of h.events.filter((x) => x.kind === 'civilwar')) {
      const p = e.facts!.find((f) => f.label === '内戦の確率')!.value;
      const u = e.facts!.find((f) => f.label.startsWith('内戦の乱数'))!.value;
      expect(u).toBeLessThanOrEqual(p);
    }
  });
});
