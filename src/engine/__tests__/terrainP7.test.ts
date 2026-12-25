// 次の作業 7 周目: 地形モデル 3 の地史（advanceDeepTime）の見直し（版 3 の経路だけ。版 1・2 の地史・生成は変えない）
//  - 衝突の造山を足さない（DEEP_TIME.collisionGain.v3 = 0）: 収束帯の山は次の段のテクトニクス隆起と焼き込みで表しているので二重に数えない
//  - 各段の真の極移動の近似は試したが入れていない（docs/fix-report.md 7 周目）
import { describe, expect, it } from 'vitest';
import { advanceDeepTime, DEEP_TIME, generateWorld } from '../world';
import { Koppen, type World } from '../../types/world';
import { getGrid } from '../sphere';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION } from '../history';
import { buildPhase1, newPhase1 } from '../continentSpec';

/** 値の列の指紋（terrainV3.test.ts・terrainP6.test.ts と同じ関数） */
function fp(a: ArrayLike<number>): string {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < a.length; i++) {
    h ^= Math.round(a[i] * 1000) | 0;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16);
}
const cache = new Map<string, World[]>();
/** [生成時, +50 Myr, +100 Myr] */
const deep = (seed: string, terrainVersion?: 1 | 2 | 3): World[] => {
  const key = `${seed}|${terrainVersion ?? ''}`;
  let ws = cache.get(key);
  if (!ws) {
    const w0 = generateWorld({ seed, terrainVersion: terrainVersion ?? 3 });
    const w1 = advanceDeepTime(w0);
    cache.set(key, (ws = [w0, w1, advanceDeepTime(w1)]));
  }
  return ws;
};

describe('版', () => {
  it('歴史エンジン版 21 以上・乱数版 3（地史を進めた版 3 の大陸図が変わるので歴史の結果が変わる。判定・乱数の引き方は変えない）', () => {
    // 次の作業 8 周目で 22（首都の適合度）。今の版の固定は capitalSuitability.test.ts に移した
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(21);
    expect(HISTORY_RNG_VERSION).toBeGreaterThanOrEqual(3); // 次の作業 17 周目で 4（nextP17.test.ts で確かめる）
  });

  it('版 1・2 の地史（+100 Myr）は変更の前（a13b3e9）と同じ標高・プレート・造山量・気候区分になる', () => {
    // 変更前のコード（a13b3e9）で同じ指紋関数で計算した値
    const before: [string, 1 | 2, string, string, string, string][] = [
      ['terra-42', 1, 'af2bdfd8', '8bfe19dd', '1b8074c8', '588611a5'],
      ['terra-42', 2, 'b845fda6', 'a71c6add', '914f1167', '10c110b5'],
      ['k', 2, '54c531e2', 'e6db02fd', 'bc8c5c9e', '392d1d35'],
    ];
    for (const [seed, tv, elev, plate, oro, koppen] of before) {
      const w = deep(seed, tv)[2];
      expect(fp(w.elevation)).toBe(elev);
      expect(fp(w.plateId)).toBe(plate);
      expect(fp(w.orogeny)).toBe(oro);
      expect(fp(w.climate.koppen)).toBe(koppen);
      expect(w.paleo).toBeUndefined();
    }
  }, 300_000);

  it('版 3 の地史は変わる（変更前の terra-42 +100 Myr の標高の指紋 acb9d270 と違う）', () => {
    expect(fp(deep('terra-42')[2].elevation)).not.toBe('acb9d270');
  });
});

describe('地史の版 3 の扱い（DEEP_TIME）', () => {
  it('係数: 衝突の造山は版 1・2 が 0.1、版 3 が 0', () => {
    expect(DEEP_TIME.collisionGain).toEqual({ v1: 0.1, v3: 0 });
  });

  it('版 3 の変更はこの係数だけ: 0.1 に戻すと変更前（a13b3e9）の terra-42 +100 Myr と同じ。戻した方より高地が少なく低地が広い', () => {
    const after = deep('terra-42')[2];
    const keep = DEEP_TIME.collisionGain.v3;
    let before: World;
    try {
      DEEP_TIME.collisionGain.v3 = 0.1;
      before = advanceDeepTime(advanceDeepTime(generateWorld({ seed: 'terra-42', terrainVersion: 3 })));
    } finally {
      DEEP_TIME.collisionGain.v3 = keep;
    }
    expect(fp(before.elevation)).toBe('acb9d270');
    // 変更前: 1500 m 以上の陸 15.2%・低地 0.207 → 変更後 9.9%・0.254（生成時 6.7%・0.349）
    expect(after.stats.highlands).toBeLessThan(before.stats.highlands);
    expect(after.stats.lowland).toBeGreaterThan(before.stats.lowland);
  }, 300_000);

  it('テストのシードの地史後の低地（+50・+100 Myr）が基準 0.25 以上（12345 は範囲外: docs/fix-report.md 7 周目）', () => {
    // テストのシード（phase1・phase2 と同じ組）のうち 12345 は 0.236 / 0.241（変更前 0.220 / 0.211）で改善したが基準に届かない。
    // 変更前から地史の低地の検査の対象外（検査は terra-42 だけ）だった。歯止めは置かず、ここでも検査しない（30 シードの分布と残りは fix-report 7 周目）
    for (const seed of ['isekai', 'alpha', 'terra-42', 'nova', 'zephyr', 'bravo']) {
      const [, w1, w2] = deep(seed);
      expect(w1.stats.lowland, `${seed} +50`).toBeGreaterThanOrEqual(0.25);
      expect(w2.stats.lowland, `${seed} +100`).toBeGreaterThanOrEqual(0.25);
    }
  }, 600_000);

  it('保存・再開: 地史を含む操作の記録から同じ大陸図を作り直せる（terra-42 の +100 Myr）', () => {
    const spec = { ...newPhase1({ seed: 'terra-42', terrainVersion: 3 }), ops: [{ op: 'deep' as const }, { op: 'deep' as const }] };
    const a = buildPhase1(spec);
    expect(fp(a.elevation)).toBe(fp(deep('terra-42')[2].elevation));
    expect(fp(a.plateId)).toBe(fp(deep('terra-42')[2].plateId));
  }, 300_000);
});

/**
 * 次の作業 8 周目（Codex P1）: 地史後の世界の地球型の範囲の外れを既知の問題として管理する（悪化検知の歯止め）。
 * 基準（乾燥気候 BW+BS ≥ 8%・陸の割合 0.28〜0.32・低地 ≥ 0.25）は生成時の世界の基準と同じで、広げない・緩めない。
 * 表にあるシードと段（+50 / +100 Myr）だけ、今の値から KNOWN_TOL を引いた値を下限にする（今の値はそのまま通り、悪化すれば落ちる）。
 * 表にないテストのシードと段は基準そのものを検査する（新しい外れが出れば落ちる）。直って基準に入ったら表から外すこと（外さなくても落ちないが、fix-report に書く）。
 * 原因の見立てと次に要るもの（docs/fix-report.md「次の作業 8 周目」の 2.）: 乾燥は地史で雨陰の高地が減ったこと（7 周目の衝突の造山の二重計上の解消）、
 * 陸の割合は地史モードの海面（海水の体積を保つ）で浅い海の島・大陸縁が沈むこと、12345 の低地は地史の段ごとの高地の積み上がり。
 * どれも真の極移動の近似を「回した後に基盤の高さを地殻率から作り直す」形で入れる見直し（次周以降）で扱う
 */
const KNOWN_TOL = 0.003;
const KNOWN_PALEO: Record<'arid' | 'landLow' | 'lowland', Record<string, number>> = {
  // 乾燥気候 BW+BS の陸に占める割合（基準 ≥ 0.08）。測定 2026-12-18（版 3・エンジン版 22。地形は 7 周目と同じ）
  arid: { 'isekai|50': 0.0611, 'isekai|100': 0.0648, 'terra-42|100': 0.0715, 'zephyr|100': 0.0644 },
  // 陸の割合（基準 0.28〜0.32。外れはすべて下側）
  landLow: { 'alpha|50': 0.273, 'alpha|100': 0.253, '12345|100': 0.277, 'nova|100': 0.263 },
  // 低地の割合（基準 ≥ 0.25。12345 は 7 周目から地史の低地の検査の対象外だったものを、ここで悪化検知に入れる）
  lowland: { '12345|50': 0.236, '12345|100': 0.241 },
};

describe('地史後の地球型の範囲: 既知の外れの悪化検知（次の作業 8 周目）', () => {
  const aridOf = (w: World) => {
    const g = getGrid();
    let land = 0, arid = 0;
    for (let i = 0; i < g.N; i++) {
      if (w.elevation[i] < 0) continue;
      land += g.area[i];
      const k = w.climate.koppen[i];
      if (k === Koppen.BW || k === Koppen.BS) arid += g.area[i];
    }
    return arid / land;
  };
  it('テストのシード（7 つ）の +50・+100 Myr: 表にない組は基準そのもの、表にある組は今の値 − 許容差を下回らない', () => {
    for (const seed of ['isekai', 'alpha', 'terra-42', '12345', 'nova', 'zephyr', 'bravo']) {
      const [, w1, w2] = deep(seed);
      for (const [step, w] of [[50, w1], [100, w2]] as const) {
        const key = `${seed}|${step}`;
        const a = aridOf(w);
        if (key in KNOWN_PALEO.arid) expect(a, `${key} 乾燥（既知 ${KNOWN_PALEO.arid[key]}）`).toBeGreaterThanOrEqual(KNOWN_PALEO.arid[key] - KNOWN_TOL);
        else expect(a, `${key} 乾燥`).toBeGreaterThanOrEqual(0.08);
        expect(a, `${key} 乾燥の上限`).toBeLessThanOrEqual(0.5);
        const land = w.stats.landFraction;
        if (key in KNOWN_PALEO.landLow) expect(land, `${key} 陸（既知 ${KNOWN_PALEO.landLow[key]}）`).toBeGreaterThanOrEqual(KNOWN_PALEO.landLow[key] - KNOWN_TOL);
        else expect(land, `${key} 陸`).toBeGreaterThanOrEqual(0.28);
        expect(land, `${key} 陸の上限`).toBeLessThanOrEqual(0.32);
        const low = w.stats.lowland;
        if (key in KNOWN_PALEO.lowland) expect(low, `${key} 低地（既知 ${KNOWN_PALEO.lowland[key]}）`).toBeGreaterThanOrEqual(KNOWN_PALEO.lowland[key] - KNOWN_TOL);
        else expect(low, `${key} 低地`).toBeGreaterThanOrEqual(0.25);
      }
    }
  }, 900_000);
});
