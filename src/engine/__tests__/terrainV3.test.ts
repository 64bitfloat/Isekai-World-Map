// 次の作業 3 周目: 超大陸の初期条件（地形モデル 3）と、成因タグ付きの二次地形・拡大時の表示ランク
import { describe, expect, it } from 'vitest';
import { advanceDeepTime, driftMyrOf, generateWorld } from '../world';
import { BoundaryType, DEFAULT_DRIFT_MYR, DEFAULT_PARAMS, DRIFT_MYR_RANGE, Genesis, type World } from '../../types/world';
import { getGrid } from '../sphere';
import { GENESIS_ACTIVITY_CAP, MANA, generateHotspots, manaEmitRate, manaSourceParts } from '../mana';
import { GENESIS_INFO, LANDFORM, provinceLandformText } from '../landforms';
import { SUPER, SUPER_CRITERIA, choosePolarWander, supercontinentMetrics } from '../supercontinent';
import { replayFrame } from '../paleoReplay';
import { iceLatitudeFor } from '../elevation';
import { terrainStats } from '../terrainStats';
import { explainCell } from '../explain';
import { worldKey } from '../../ai/records';
import { buildPhase1, newPhase1 } from '../continentSpec';
import { parseSave } from '../historySession';
import { parseResume } from '../../store/useWorldStore';
import { TERRAIN_VERSION_ORDER, terrainVersionLabel } from '../../components/terms';
import { DISPLAY_RANK, rankAlpha, riverRank, riverRankThresholds, secondaryMarks } from '../../renderer/displayRank';

/** 値の列の指紋（地形が 1 セルでも変われば変わる） */
function fp(a: ArrayLike<number>): string {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < a.length; i++) {
    h ^= Math.round(a[i] * 1000) | 0;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16);
}

const cache = new Map<string, World>();
const v3 = (seed: string, driftMyr?: number) => {
  const key = `${seed}|${driftMyr ?? ''}`;
  let w = cache.get(key);
  if (!w) cache.set(key, (w = generateWorld({ seed, terrainVersion: 3, ...(driftMyr !== undefined ? { driftMyr } : {}) })));
  return w;
};
const SEEDS = ['isekai', 'k', 'c3'];
const g = getGrid();
const INACTIVE = [Genesis.RiftedMargin, Genesis.Remnant, Genesis.HotspotExtinct, Genesis.Isostatic];

describe('1. 版 1・2 の再現性と版 3 の決定論', () => {
  it('版 1・2 は今回の変更の前（454a5a0）と同じ大陸図・マナになる', () => {
    // 変更前のコード（454a5a0）で同じ指紋関数で計算した値
    const before: [string, 1 | 2, string, string][] = [
      ['k', 1, '91d24666', '413233b3'],
      ['k', 2, 'dfe2f2c5', '3fa60a3a'],
      ['isekai', 2, '5e8debc9', '38c29e3c'],
    ];
    for (const [seed, tv, elev, mana] of before) {
      const w = generateWorld({ seed, terrainVersion: tv });
      expect(fp(w.elevation)).toBe(elev);
      expect(fp(w.mana.index)).toBe(mana);
      expect(w.paleo).toBeUndefined();
      expect(w.secondary).toBeUndefined();
    }
  });

  it('版 3 は同じシード・同じ分裂時間で同じ世界（大陸図・成因タグ・火山列）になる', () => {
    const a = v3('isekai');
    const b = generateWorld({ seed: 'isekai', terrainVersion: 3 });
    expect(fp(b.elevation)).toBe(fp(a.elevation));
    expect(fp(b.secondary!.genesis)).toBe(fp(a.secondary!.genesis));
    expect(b.secondary!.volcanoes).toEqual(a.secondary!.volcanoes);
    expect(b.paleo!.attempt).toBe(a.paleo!.attempt);
    expect(b.params.driftMyr).toBe(DEFAULT_DRIFT_MYR);
  });

  it('新しい世界の既定は版 4（次の作業 55 周目から。nextP55.test.ts。版 1〜3 は選べる）。版 3 の分裂時間は範囲に収め、なければ既定値', () => {
    expect(DEFAULT_PARAMS.terrainVersion).toBe(4);
    expect(generateWorld({ seed: 'k' }).params.terrainVersion).toBe(4);
    expect(generateWorld({ seed: 'k' }).paleo).toBeDefined();
    expect(generateWorld({ seed: 'k', terrainVersion: 2 }).paleo).toBeUndefined();
    expect(driftMyrOf({})).toBe(DEFAULT_DRIFT_MYR);
    expect(driftMyrOf({ driftMyr: 10 })).toBe(DRIFT_MYR_RANGE[0]);
    expect(driftMyrOf({ driftMyr: 9999 })).toBe(DRIFT_MYR_RANGE[1]);
    expect(driftMyrOf({ driftMyr: Number.NaN })).toBe(DEFAULT_DRIFT_MYR);
    expect(DEFAULT_DRIFT_MYR).toBeGreaterThanOrEqual(200);
    expect(DEFAULT_DRIFT_MYR).toBeLessThanOrEqual(300);
  });
});

describe('2. 超大陸の分裂', () => {
  it('超大陸は 1 つにまとまり、分裂後は陸塊が分かれ、陸の割合・高地・極への集中が地球型の範囲', () => {
    for (const seed of SEEDS) {
      const w = v3(seed);
      const p = w.paleo!;
      // 初期の超大陸: 最大の陸塊が大陸地殻のほとんど
      const init = supercontinentMetrics(g, p.replay.crust);
      expect(init.largestShare).toBeGreaterThan(0.85);
      // 分裂後
      const m = p.metrics;
      expect(m.crustShare).toBeGreaterThanOrEqual(SUPER_CRITERIA.crustShare[0]);
      expect(m.crustShare).toBeLessThanOrEqual(SUPER_CRITERIA.crustShare[1]);
      expect(m.masses).toBeGreaterThanOrEqual(2);
      expect(m.largestShare).toBeLessThan(init.largestShare);
      expect(m.polarShare).toBeLessThanOrEqual(SUPER_CRITERIA.polarMax);
      // 地形統計（phase1 の地球型の範囲と同じ）
      const s = w.stats;
      expect(s.landFraction).toBeGreaterThanOrEqual(0.28);
      expect(s.landFraction).toBeLessThanOrEqual(0.32);
      expect(s.lowland).toBeGreaterThanOrEqual(0.25);
      expect(s.highlands).toBeLessThanOrEqual(0.1);
      expect(s.maxElevation).toBeGreaterThan(7000);
      expect(s.minElevation).toBeLessThan(-9000);
      // 巻き戻し再生の終点は生成した大陸地殻（次の作業 55 周目に、途中経過の 3 枚の静止画から替えた）
      expect(replayFrame(p.replay, p.replay.driftMyr).crust).toEqual(w.crust);
    }
  });

  it('プレートの速さは地球型（分裂中の大陸プレートは数 cm/年、再編後のプレートも 10 cm/年 未満）', () => {
    expect(SUPER.continentalSpeedCm[0]).toBeGreaterThanOrEqual(1);
    expect(SUPER.continentalSpeedCm[1]).toBeLessThanOrEqual(5);
    for (const seed of SEEDS) {
      const w = v3(seed);
      for (const pl of w.plates) {
        // オイラー極から 90 度の所の速さ [cm/年]
        const cm = pl.angularVelocity * 6371 * 0.1;
        expect(cm).toBeGreaterThan(0.5);
        expect(cm).toBeLessThan(10);
      }
    }
  });

  it('分裂時間が長いほど、大陸は散らばる（最大の陸塊の割合が下がるか同じ）', () => {
    const short = v3('k', 120);
    const long = v3('k', 360);
    expect(short.params.driftMyr).toBe(120);
    expect(long.params.driftMyr).toBe(360);
    expect(fp(short.elevation)).not.toBe(fp(long.elevation));
    const ls = supercontinentMetrics(g, short.crust).largestShare;
    const ll = supercontinentMetrics(g, long.crust).largestShare;
    // 試行の引き直しで別の初期条件になることがあるので、同じ試行どうしのときだけ単調性を確かめる
    if (short.paleo!.attempt === long.paleo!.attempt) expect(ll).toBeLessThanOrEqual(ls + 0.05);
  });

  it('真の極移動の近似は、極に寄った配置だけを回し、回さない配置はそのまま', () => {
    // 赤道の帯だけの大陸地殻: 回さない
    const eq = new Float32Array(g.N);
    for (let i = 0; i < g.N; i++) if (Math.abs(g.latDeg(i)) < 20) eq[i] = 1;
    expect(choosePolarWander(g, eq)).toBeNull();
    // 北極域の大陸地殻: 回して極の割合が下がる
    const polar = new Float32Array(g.N);
    for (let i = 0; i < g.N; i++) if (g.latDeg(i) > 55) polar[i] = 1;
    const r = choosePolarWander(g, polar);
    expect(r).not.toBeNull();
    expect(r!.angle).toBeGreaterThan(0);
  });

  it('地史（+5,000 万年）でも古い構造が運ばれ、二次地形が作り直される（決定論）', () => {
    const w = v3('k');
    const a = advanceDeepTime(w);
    const b = advanceDeepTime(w);
    expect(a.paleo).toBeDefined();
    expect(a.secondary).toBeDefined();
    expect(fp(a.elevation)).toBe(fp(b.elevation));
    expect(a.stats.landFraction).toBeGreaterThan(0.26);
    expect(a.stats.landFraction).toBeLessThan(0.34);
  });
});

describe('3. 成因タグと配置条件', () => {
  it('断層隆起は発散境界の肩の帯（境界から 100〜600 km）、裂けた大陸縁の地塁は分裂で開いた海から 100〜600 km', () => {
    for (const seed of SEEDS) {
      const w = v3(seed);
      const b = w.boundary;
      let fault = 0, margin = 0;
      for (let i = 0; i < g.N; i++) {
        const t = w.secondary!.genesis[i];
        if (t === Genesis.FaultBlock) {
          fault++;
          expect(b.type[b.nearest[i]]).toBe(BoundaryType.Divergent);
          expect(b.distanceKm[i]).toBeGreaterThan(LANDFORM.fault.nearKm);
          expect(b.distanceKm[i]).toBeLessThan(LANDFORM.fault.farKm);
        } else if (t === Genesis.RiftedMargin) {
          margin++;
          expect(w.paleo!.riftKm[i]).toBeGreaterThan(LANDFORM.margin.nearKm);
          expect(w.paleo!.riftKm[i]).toBeLessThan(LANDFORM.margin.farKm);
        }
      }
      expect(fault + margin).toBeGreaterThan(0);
    }
  });

  it('侵食残存山地は大陸核の縁・縫合帯にあり、今のプレート境界から遠い。丸い低山（標高の中央値 300〜1,800 m）', () => {
    for (const seed of SEEDS) {
      const w = v3(seed);
      const p = w.paleo!;
      const old = (i: number) => Math.max(p.suture[i], LANDFORM.remnant.edgeWeight * p.cratonEdge[i]);
      // 二次隆起は 1 セルぼかして丸めるので、隣のセルまで含めて古い構造があるか
      const nb = new Int32Array(8);
      const nearOld = (i: number) => {
        if (old(i) > 0.02) return true;
        const k = g.neighbors8(i, nb);
        for (let n = 0; n < k; n++) if (old(nb[n]) > 0.02) return true;
        return false;
      };
      const elev: number[] = [];
      let n = 0, okOld = 0, okFar = 0, sumOld = 0, sumCont = 0, nCont = 0;
      for (let i = 0; i < g.N; i++) {
        if (w.crust[i] >= 0.5) { sumCont += old(i); nCont++; }
        if (w.secondary!.genesis[i] !== Genesis.Remnant) continue;
        n++;
        if (nearOld(i)) okOld++;
        if (w.boundary.distanceKm[i] >= LANDFORM.remnant.boundaryKm[0] - 120) okFar++;
        sumOld += old(i);
        if (w.elevation[i] >= 0) elev.push(w.elevation[i]);
      }
      expect(n).toBeGreaterThan(50);
      expect(okOld / n).toBeGreaterThan(0.97);
      expect(okFar / n).toBeGreaterThan(0.97);
      // 大陸全体の平均より、古い構造がずっと濃い所に集まる
      expect(sumOld / n).toBeGreaterThan(3 * (sumCont / nCont));
      elev.sort((a, b) => a - b);
      const med = elev[Math.floor(elev.length / 2)];
      expect(med).toBeGreaterThan(300);
      expect(med).toBeLessThan(1800);
    }
  });

  it('ホットスポット火山列: マナのホットスポットと同じ位置から始まり、古いほど低く、現役は若いものだけ', () => {
    for (const seed of SEEDS) {
      const w = v3(seed);
      const hs = generateHotspots(seed);
      expect(w.mana.hotspots.map((h) => [h.lat, h.lon])).toEqual(hs.map((h) => [h.lat, h.lon]));
      const vs = w.secondary!.volcanoes;
      expect(vs.length).toBeGreaterThan(0);
      for (let hi = 0; hi < hs.length; hi++) {
        const chain = vs.filter((v) => v.hotspot === hi);
        if (!chain.length) continue;
        const h = hs[hi];
        const la = (h.lat * Math.PI) / 180, lo = (h.lon * Math.PI) / 180;
        expect(chain[0].ageMyr).toBe(0);
        expect(chain[0].cell).toBe(g.vecToIndex(Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)));
        for (let k = 1; k < chain.length; k++) {
          expect(chain[k].ageMyr).toBeGreaterThan(chain[k - 1].ageMyr);
          expect(chain[k].amp).toBeLessThan(chain[k - 1].amp);
        }
        for (const v of chain) expect(v.active).toBe(v.ageMyr < LANDFORM.hotspot.activeMyr);
      }
    }
  });

  it('アイソスタシー隆起は旧氷床域（今の氷床の縁より 24 度以内の低緯度側から極側）', () => {
    for (const seed of SEEDS) {
      const w = v3(seed);
      const iceLat = iceLatitudeFor(w.params.globalTemperature);
      for (let i = 0; i < g.N; i++) if (w.secondary!.genesis[i] === Genesis.Isostatic) expect(Math.abs(g.latDeg(i))).toBeGreaterThan(iceLat - 24);
    }
  });

  it('成因タグは二次隆起がその場の主因のときだけ付き、説明がある', () => {
    for (const seed of SEEDS) {
      const w = v3(seed);
      const counts = new Map<number, number>();
      for (let i = 0; i < g.N; i++) {
        const t = w.secondary!.genesis[i];
        if (!t) continue;
        counts.set(t, (counts.get(t) ?? 0) + 1);
        // 主因の成分は tagMin 以上（アイソスタシーの縁の窪地の負の成分を足しても正）
        expect(w.secondary!.uplift[i]).toBeGreaterThan(0);
        expect(GENESIS_INFO[t]).toBeDefined();
      }
      // 侵食残存とホットスポット火山（核の優先順位の上位）はどのシードにもある
      expect(counts.get(Genesis.Remnant) ?? 0).toBeGreaterThan(0);
      expect((counts.get(Genesis.HotspotActive) ?? 0) + (counts.get(Genesis.HotspotExtinct) ?? 0)).toBeGreaterThan(0);
    }
  });
});

describe('4. マナとの整合（活動していない二次山地はマナを漏らさない）', () => {
  it('活動していない成因の所では、高山の項・高山の放出の活動性が成因の上限以下', () => {
    for (const seed of SEEDS) {
      const w = v3(seed);
      let n = 0, sum = 0;
      for (let i = 0; i < g.N; i++) {
        const t = w.secondary!.genesis[i];
        if (!INACTIVE.includes(t as (typeof INACTIVE)[number]) || w.elevation[i] < 0) continue;
        const p = manaSourceParts(w, i, w.mana.hotspots);
        expect(p.reliefActivity).toBeLessThanOrEqual(GENESIS_ACTIVITY_CAP[t] + 1e-9);
        expect(p.mountain).toBeLessThanOrEqual(0.8 * GENESIS_ACTIVITY_CAP[t] + 1e-9);
        // 放出率の高山の項（computeMana は reliefActivity で放出率を決める）
        expect(manaEmitRate(w.elevation[i], p.reliefActivity, 0) - MANA.emitBase).toBeLessThanOrEqual(MANA.emitMountain * GENESIS_ACTIVITY_CAP[t] + 1e-9);
        sum += p.mountain;
        n++;
      }
      expect(n).toBeGreaterThan(0);
      expect(sum / n).toBeLessThan(0.02);
    }
  });

  it('マナの保存則は版 3 でも誤差 0.5% 未満', () => {
    for (const seed of SEEDS) {
      const b = v3(seed).mana.budget;
      const sinks = b.crustDecay + b.airDecay + b.uptake + b.oceanLoss + b.soil + b.crystal;
      expect(Math.abs(sinks / b.source - 1)).toBeLessThan(0.005);
    }
  });

  it('地点の説明に成因が出て、活動していない山地は成因の言葉でマナが漏れないと書く', () => {
    const w = v3('isekai');
    const i = w.secondary!.genesis.findIndex((t, j) => t === Genesis.Remnant && w.elevation[j] >= 500 && manaSourceParts(w, j, w.mana.hotspots).mountain <= 0.15);
    expect(i).toBeGreaterThanOrEqual(0);
    const ex = explainCell(w, i);
    const terrain = ex.find((e) => e.topic === '地形')!;
    expect(terrain.reasons.some((r) => r.cause.includes('侵食残存山地'))).toBe(true);
    const mana = ex.find((e) => e.topic === 'マナ')!;
    expect(mana.reasons.some((r) => r.cause.includes('古い造山帯の名残') && r.effect.includes('活動していない古い山地') && r.effect.includes('マナはほとんど漏れていない'))).toBe(true);
    for (const r of mana.reasons) expect(r.effect).not.toContain('成因の判定は未実装');
  });

  it('州の説明: 成因タグを州で集計し、成因の短い名前と割合を出す（版 2 の世界では出さない）', () => {
    const w = v3('isekai');
    const cells: number[] = [];
    const i0 = w.secondary!.genesis.findIndex((t, j) => t === Genesis.Remnant && w.elevation[j] >= 0);
    const gx = i0 % g.W, gy = (i0 - gx) / g.W;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) cells.push((gy + dy) * g.W + ((gx + dx + g.W) % g.W));
    const t = provinceLandformText(w, cells)!;
    expect(t.body).toContain('古い造山帯の名残');
    expect(t.meta.some((m) => m.includes('侵食残存山地'))).toBe(true);
    expect(provinceLandformText(generateWorld({ seed: 'k', terrainVersion: 2 }), cells)).toBeNull();
  });
});

describe('5. 新しいパラメータの保存・再開', () => {
  it('分裂時間は大陸図の操作の記録（保存・書き出し）に入り、作り直すと同じ大陸図になる', () => {
    const spec = newPhase1({ seed: 'k', terrainVersion: 3, driftMyr: 360 });
    const json = JSON.parse(JSON.stringify({ version: 2, engine: 18, rng: 2, phase1: spec, year: 0, pending: null, policy: {}, choices: [] }));
    const save = parseSave(json)!;
    expect(save.phase1.params.driftMyr).toBe(360);
    expect(save.phase1.params.terrainVersion).toBe(3);
    expect(fp(buildPhase1(save.phase1).elevation)).toBe(fp(v3('k', 360).elevation));
  });

  it('分裂時間のない古い保存（版 2）は今まで通り読め、版 3 で分裂時間がなければ既定値', () => {
    const old = parseSave({ version: 2, engine: 18, rng: 2, phase1: { params: { seed: 'k', oceanFraction: 0.7, globalTemperature: 15, moisture: 1, manaOutput: 1, plateCount: 9, terrainVersion: 2 }, ops: [] }, year: 0, pending: null, policy: {}, choices: [] })!;
    expect(old.phase1.params.terrainVersion).toBe(2);
    expect(fp(buildPhase1(old.phase1).elevation)).toBe('dfe2f2c5');
    const noDrift = generateWorld({ seed: 'k', terrainVersion: 3, driftMyr: undefined });
    expect(noDrift.params.driftMyr).toBe(DEFAULT_DRIFT_MYR);
  });

  it('既定の版が上がっても、地形の版・分裂時間のない古い保存は版 1 の大陸図で作り直す（新しい版に化けない）。新しい大陸図の操作の記録は既定の版（4）', () => {
    const old = parseSave({ version: 2, engine: 18, rng: 2, phase1: { params: { seed: 'k', oceanFraction: 0.7, globalTemperature: 15, moisture: 1, manaOutput: 1, plateCount: 9 }, ops: [] }, year: 0, pending: null, policy: {}, choices: [] })!;
    expect(old.phase1.params.terrainVersion).toBe(1);
    const w = buildPhase1(old.phase1);
    expect(fp(w.elevation)).toBe('91d24666');
    expect(w.paleo).toBeUndefined();
    expect(w.secondary).toBeUndefined();
    expect(worldKey(w)).toBe('k|0.7|15|1|1|9|0|quantile');
    const r = parseResume({ v: 1, phase: 2, phase1: { params: { seed: 'k' }, ops: [] }, params: { seed: 'k' }, year: 500 })!;
    expect(r.phase1.params.terrainVersion).toBe(1);
    expect(r.params.terrainVersion).toBe(1);
    expect(newPhase1({ seed: 'k' }).params.terrainVersion).toBe(4);
  });

  it('地形の版の表示: 既定の版（4）に「既定」、版 1〜3 に「再現用」。「試験」は付けない。選択肢は既定の版が先頭で、4 つとも選べる', () => {
    expect(terrainVersionLabel(DEFAULT_PARAMS.terrainVersion)).toBe('分裂した大陸（既定）');
    expect(terrainVersionLabel(3)).toBe('超大陸の分裂（再現用）');
    expect(terrainVersionLabel(2)).toBe('大陸核（再現用）');
    expect(terrainVersionLabel(1)).toBe('旧プレート（再現用）');
    for (const v of [1, 2, 3, 4]) expect(terrainVersionLabel(v)).not.toContain('試験');
    expect(TERRAIN_VERSION_ORDER[0]).toBe(DEFAULT_PARAMS.terrainVersion);
    expect([...TERRAIN_VERSION_ORDER].sort()).toEqual([1, 2, 3, 4]);
  });

  it('前回の続き（再開の状態）: 分裂時間を保ち、地形の版のない古い状態は版 1 として読む', () => {
    const r = parseResume({ v: 1, phase: 1, phase1: { params: { seed: 'a', terrainVersion: 3, driftMyr: 300 }, ops: [] } })!;
    expect(r.phase1.params.driftMyr).toBe(300);
    expect(r.params.driftMyr).toBe(300);
    const old = parseResume({ v: 1, phase: 1, phase1: { params: { seed: 'a' }, ops: [] } })!;
    expect(old.phase1.params.terrainVersion).toBe(1);
  });

  it('記録の鍵: 版 3 は分裂時間を含み、版 1・2 の鍵は今まで通り', () => {
    expect(worldKey(v3('k'))).toBe(`k|0.7|15|1|1|9|0|quantile|t3|d${DEFAULT_DRIFT_MYR}`);
    expect(worldKey(v3('k', 360))).toBe('k|0.7|15|1|1|9|0|quantile|t3|d360');
    expect(worldKey(generateWorld({ seed: 'k', terrainVersion: 2 }))).toBe('k|0.7|15|1|1|9|0|quantile|t2');
  });
});

describe('6. 拡大時に現れる小規模地形（表示ランク: 描画側のフィルタのみ）', () => {
  it('ランク 0 は常に、ランク 1 は中拡大、ランク 2 は大拡大でフェードインする', () => {
    expect(rankAlpha(0, 1)).toBe(1);
    expect(rankAlpha(1, 1)).toBe(0);
    expect(rankAlpha(2, 1)).toBe(0);
    expect(rankAlpha(1, DISPLAY_RANK.midZoom[1])).toBe(1);
    expect(rankAlpha(2, DISPLAY_RANK.midZoom[1])).toBe(0);
    expect(rankAlpha(2, DISPLAY_RANK.highZoom[1])).toBe(1);
    for (let z = 1; z < 6; z += 0.25) {
      expect(rankAlpha(1, z + 0.25)).toBeGreaterThanOrEqual(rankAlpha(1, z));
      expect(rankAlpha(2, z)).toBeLessThanOrEqual(rankAlpha(1, z));
    }
  });

  it('川のランクは流量の分位点で決まり、シードによらず割合が揃う', () => {
    for (const seed of SEEDS) {
      const w = v3(seed);
      const t = riverRankThresholds(w);
      const n = [0, 0, 0];
      for (const seg of w.hydrology.rivers) for (const f of seg.flux) n[riverRank(f, t)]++;
      const total = n[0] + n[1] + n[2];
      expect(n[0] / total).toBeGreaterThan(0.35);
      expect(n[0] / total).toBeLessThan(0.55);
      expect(n[2] / total).toBeGreaterThan(0.15);
    }
  });

  it('二次地形の山地記号は成因タグのある陸だけに置き、隆起量の分位点で中拡大・大拡大に半分ずつ分かれる。版 2 では置かない', () => {
    for (const seed of SEEDS) {
      const w = v3(seed);
      const marks = secondaryMarks(w);
      expect(marks.length).toBeGreaterThan(10);
      for (const m of marks) {
        expect(w.secondary!.genesis[m.cell]).toBeGreaterThan(0);
        expect(w.elevation[m.cell]).toBeGreaterThanOrEqual(0);
      }
      const r1 = marks.filter((m) => m.rank === 1).length / marks.length;
      expect(r1).toBeGreaterThan(0.4);
      expect(r1).toBeLessThan(0.6);
      // エンジンの生成物は変えない
      expect(secondaryMarks(w)).toBe(marks);
    }
    expect(secondaryMarks(generateWorld({ seed: 'k', terrainVersion: 2 }))).toEqual([]);
  });

  it('版 3 の地形の偏り（terrainStats）: 山は版 1 ほど海岸に集まらない（分裂後のプレートの再編）', () => {
    // 版 1 は 6 シード平均で山地の 6 割超が海岸 400 km 以内、版 2 は 0.35 未満（dynamics.test.ts）。
    // 版 3 は大陸が分かれて小さく海岸線が長い分だけ版 2 より高い（実測 8 シード平均 約 0.39、docs/fix-report.md）
    const ts = SEEDS.map((seed) => terrainStats(v3(seed)));
    for (const t of ts) {
      expect(t.mountainsNearCoast).toBeLessThan(0.6);
      expect(t.interiorToCoastRatio).toBeGreaterThan(0.7);
    }
    expect(ts.reduce((a, t) => a + t.mountainsNearCoast, 0) / ts.length).toBeLessThan(0.45);
  });
});
