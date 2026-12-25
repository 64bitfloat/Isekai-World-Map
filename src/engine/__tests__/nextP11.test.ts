// 次の作業 11 周目: 水源なし乾燥地の居住適性・人口上限＋河川等を物理的に説明できる形で増やす
//  1. 乾燥気候（BW/BS）で常時の水源（灌漑できる川・湖）がないセルは、水（水源なし・ワジ・河道の伝達損失による地下水の涵養）で
//     人口収容力の上限が決まる（ecology.ts ARID_WATER）。歴史の人口・国家形成・首都の人口・話者数は同じ収容力から辿る（エンジン版 25）
//  2. 灌漑に使える川の基準を主要流路の閾値の 0.25 → 0.1 倍（ナイル級の川を水源に数える）、地形モデル 3 の水系に細い支流を描く（描く川の上限は不変）
//  閾値は前後の測定（docs/fix-report.md 次の作業 11 周目）に基づく。是正前（版 24）の値は各検査の注記
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_YEARS, STATE_POP, farmFracAt, simulateHistory, snapshotAt, type History } from '../history';
import { ARID_WATER, IRRIGATION_RATIO, PREMODERN_SHARE, WADI_RATIO, WaterAccess, aridCeiling, computeEcology, groundwaterDensity } from '../ecology';
import { HEADWATER_RATIO, MINOR_TRIBUTARY_RATIO, RIVER_MAX_DRAWN_FRACTION } from '../hydrology';
import { aridWater, aridWaterText, nationWater, nationWaterText } from '../water';
import { explainCell } from '../explain';
import { getGrid } from '../sphere';
import { Koppen, type World } from '../../types/world';

const g = getGrid();
const worlds = new Map<string, World>();
const world = (seed: string, terrainVersion?: 2 | 3) => {
  const key = `${seed}|${terrainVersion ?? ''}`;
  if (!worlds.has(key)) worlds.set(key, generateWorld({ seed, terrainVersion: terrainVersion ?? 3 }));
  return worlds.get(key)!;
};
const histories = new Map<string, History>();
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(world(seed)));
  return histories.get(seed)!;
};
const isArid = (w: World, c: number) => w.climate.koppen[c] === Koppen.BW || w.climate.koppen[c] === Koppen.BS;
/** 監査 C38 と同じ水源の根拠（灌漑可能セル・湖岸・河口・大河級の流量セル。海岸だけは数えない） */
const hasWater = (h: History, pi: number) => {
  const pr = h.map.provinces[pi];
  return pr.cells.some((c) => h.world.ecology.irrigable[c] === 1) || pr.lakeCells.length > 0 || pr.riverMouth
    || Math.max(0, ...pr.cells.map((c) => h.world.hydrology.flux[c])) >= h.world.hydrology.riverThreshold;
};
const aridDry = (h: History, pi: number) => isArid(h.world, h.map.provinces[pi].center) && !hasWater(h, pi);

describe('版と定数', () => {
  it('歴史エンジン版 25 以上・乱数版 3（生態の収容力が変わり歴史の結果が変わる。乱数は新たに引かない。今の版の固定は nextP12）', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(25);
    expect(HISTORY_RNG_VERSION).toBeGreaterThanOrEqual(3); // 次の作業 17 周目で 4（nextP17.test.ts で確かめる）
    expect(hist('isekai').engineVersion).toBe(HISTORY_ENGINE_VERSION);
  });
  it('水の上限の単位換算 PREMODERN_SHARE は歴史の前近代の農法の上限 farmFracAt(HISTORY_YEARS) と同じ。細い支流の下限は灌漑の基準と同じ。ワジは灌漑の基準より細い流れ', () => {
    expect(PREMODERN_SHARE).toBeCloseTo(farmFracAt(HISTORY_YEARS), 9);
    expect(MINOR_TRIBUTARY_RATIO).toBe(IRRIGATION_RATIO);
    expect(WADI_RATIO).toBeLessThan(IRRIGATION_RATIO);
    expect(IRRIGATION_RATIO).toBeLessThan(HEADWATER_RATIO);
  });
});

describe('生態: 乾燥地の水の区分と上限', () => {
  it.each(['isekai', 'alpha'])('%s: 乾燥気候のセルだけ区分し、常時の水源のないセルの収容力は水で決まる上限以下。上限は有限（地下水は oasisMax で頭打ち）', (seed) => {
    const w = world(seed);
    const eco = w.ecology, hy = w.hydrology;
    const maxCeil = Math.max(ARID_WATER.dryDensity.BW, ARID_WATER.dryDensity.BS) * ARID_WATER.wadiMult + ARID_WATER.oasisMax;
    const n = { perennial: 0, wadi: 0, oasis: 0, dry: 0 };
    for (let i = 0; i < g.N; i++) {
      if (w.elevation[i] < 0 || hy.lake[i]) continue; // 湖のセルは生態の計算の対象外
      const a = eco.waterAccess[i];
      if (!isArid(w, i)) {
        expect(a).toBe(WaterAccess.Rain);
        expect(eco.waterFactor[i]).toBe(1);
        continue;
      }
      expect(a).not.toBe(WaterAccess.Rain);
      if (a === WaterAccess.Perennial) {
        n.perennial++;
        expect(eco.waterCeiling[i]).toBe(-1);
        expect(eco.waterFactor[i]).toBe(1);
        continue;
      }
      // 常時の水源がない: 灌漑できる川がない
      expect(eco.irrigable[i]).toBe(0);
      expect(eco.capacity[i]).toBeLessThanOrEqual(eco.waterCeiling[i] + 1e-4);
      expect(eco.waterCeiling[i]).toBeLessThanOrEqual(maxCeil + 1e-6);
      expect(eco.recharge[i]).toBeGreaterThanOrEqual(0);
      const km2 = g.area[i] * 4 * Math.PI * 6371 * 6371;
      const ac = aridCeiling(w.climate.koppen[i], a === WaterAccess.Wadi, eco.recharge[i], km2);
      expect(eco.waterCeiling[i]).toBeCloseTo(ac.ceiling, 4);
      if (a === WaterAccess.Wadi) { n.wadi++; expect(hy.flux[i]).toBeGreaterThanOrEqual(hy.riverThreshold * WADI_RATIO); }
      else {
        expect(hy.flux[i]).toBeLessThan(hy.riverThreshold * WADI_RATIO);
        if (a === WaterAccess.Oasis) { n.oasis++; expect(ac.groundwater).toBeGreaterThanOrEqual(ARID_WATER.oasisMin); } else { n.dry++; expect(ac.groundwater).toBeLessThan(ARID_WATER.oasisMin); }
      }
    }
    // 4 区分がどれも現れる
    expect(Math.min(n.perennial, n.wadi, n.oasis, n.dry)).toBeGreaterThan(0);
  });

  it('ワジは常時の河川より効きが弱い（上限が掛かる）。地下水は涵養に比例し、無制限の水源にしない', () => {
    const km2 = 30000;
    const dry = aridCeiling(Koppen.BW, false, 0, km2);
    const wadi = aridCeiling(Koppen.BW, true, 0, km2);
    expect(wadi.ceiling).toBeCloseTo(dry.ceiling * ARID_WATER.wadiMult, 9);
    expect(groundwaterDensity(2, km2)).toBeCloseTo(2 * groundwaterDensity(1, km2), 9);
    expect(aridCeiling(Koppen.BW, false, 1e6, km2).groundwater).toBe(ARID_WATER.oasisMax);
    expect(aridCeiling(Koppen.BS, false, 0, km2).ceiling).toBeGreaterThan(dry.ceiling); // ステップは砂漠より降水が多い
  });

  it('決定論: 同じ世界の生態を計算し直すと同じ区分・上限。同じシードで生成し直すと同じ収容力（魔物の圧力は生成の後段で掛かる）', () => {
    const w = world('bravo');
    const e = computeEcology(w);
    expect(Array.from(e.waterAccess)).toEqual(Array.from(w.ecology.waterAccess));
    expect(Array.from(e.waterCeiling)).toEqual(Array.from(w.ecology.waterCeiling));
    expect(Array.from(e.recharge)).toEqual(Array.from(w.ecology.recharge));
    expect(Array.from(generateWorld({ seed: 'bravo', terrainVersion: 3 }).ecology.capacity)).toEqual(Array.from(w.ecology.capacity));
  });
});

describe('(a) 全州乾燥・水源なしの土地の人口（版 24 では isekai・alpha・bravo に首都人口 11〜48 万人の国が 10 国年）', () => {
  const SEEDS = ['isekai', 'alpha', 'bravo'];
  // 次の作業 52 周目（版 34）: 大噴火で歴史が変わり、alpha 3000 年にクダが当たった。戦争で首都の州を取られ、残った 1 州（乾燥・水源なし）へ移った国で、ほかに選べる州はない。首都の選び方の誤りではない。
  // 噴火のない歴史（版 33）でも、表示年でない年には同じ形の国があった（bravo 2620 年 ティショ。領土は乾燥・水源なしの 1 州だけ）。
  // そこで、領土にほかの選択肢（乾燥・水源なしでない州）がある国では 0 件のまま求め、選択肢のない国は、版 33 まで 0 だった数が今の実測（alpha の 1 件）を超えないことを歯止めにする。人口 10 万人未満の条件は変えていない
  const CORNERED: Record<string, number> = { isekai: 0, alpha: 1, bravo: 0 };
  // 次の作業 53 周目（版 35）: 疫病で歴史が変わり、alpha 2000 年にホイン（1960 年の内戦で分立。領土は乾燥・水源なしの州 492 だけ）が当たった。首都の人口は 100,252 人で、10 万人を 0.25% 超える。
  // 州 492 は疫病が一度も届かず、人の移動の出入りもない。広さが 24.9 万 km² あるので、収容力どおり（目標 108,433 人、0.40 人/km²）でこの人数になる。疫病のない歴史（版 34）でも、同じ州に 2300 年 114,745 人が住む（全州乾燥の国の首都ではないので、この試験には当たらなかった）。
  // 版 24 の不具合（水の上限がなく 11〜48 万人）とは別なので計算は変えない。10 万人の境目も変えず、当たる国を名指しの 1 件に固定し、密度が遊牧の水準（下の試験と同じ 0.6 人/km² 未満）であることを足して確かめる。監査 C40 は条件を変えず 1 件と数える
  const OVER: Record<string, string[]> = { isekai: [], alpha: ['2000 ホイン'], bravo: [] };
  it.each(SEEDS)('%s: ほかに選べる州のある国に、乾燥・水源なしの首都（監査 C38 型）がなく、全州乾燥・水源なしの国があっても首都の州の人口は 10 万人未満（53 周目から alpha のホインだけ名指しで除く）', (seed) => {
    const h = hist(seed);
    const bad: string[] = [], over: string[] = [];
    let cornered = 0;
    for (const year of [1000, 2000, 3000]) {
      const s = snapshotAt(h, year);
      for (let id = 0; id < s.capital.length; id++) {
        const cap = s.capital[id];
        if (cap < 0) continue;
        const mine = s.owner.reduce<number[]>((a, o, i) => (o === id ? [...a, i] : a), []);
        if (aridDry(h, cap)) { if (mine.every((i) => aridDry(h, i))) cornered++; else bad.push(`C38 ${year} ${h.polities[id].name} 首都人口 ${Math.round(s.population[cap])}`); }
        if (mine.every((i) => aridDry(h, i)) && s.population[cap] >= 100_000) { over.push(`${year} ${h.polities[id].name}`); expect(s.population[cap] / h.map.provinces[cap].areaKm2).toBeLessThan(0.6); }
      }
    }
    expect(bad).toEqual([]);
    expect(over).toEqual(OVER[seed]);
    expect(cornered).toBeLessThanOrEqual(CORNERED[seed]);
  });

  it.each(SEEDS)('%s: 3000 年の乾燥・水源なしの州の人口密度の中央値は 0.6 人/km² 未満（遊牧の小集団の水準。版 24 は 1.16〜2.00）', (seed) => {
    const h = hist(seed);
    const s = snapshotAt(h, 3000);
    const d = h.map.provinces.map((p, i) => ({ p, i })).filter(({ i }) => aridDry(h, i) && s.owner[i] >= 0).map(({ p, i }) => s.population[i] / p.areaKm2).sort((a, b) => a - b);
    expect(d.length).toBeGreaterThan(0);
    expect(d[Math.floor(d.length / 2)]).toBeLessThan(0.6);
  });

  it('人口は収容力から辿れる: 州の水の集計の収容力は州の収容力と同じ。乾燥・水源なしの州の説明に水の制約の計算値が出る', () => {
    const h = hist('alpha');
    let shown = 0;
    for (let i = 0; i < h.map.provinces.length; i++) {
      const pr = h.map.provinces[i];
      const aw = aridWater(h.world, pr);
      expect(Math.abs(aw.capacity - pr.capacity)).toBeLessThanOrEqual(pr.capacity * 1e-6 + 1e-3);
      if (aridDry(h, i) && aw.limited) {
        const t = aridWaterText(aw)!;
        expect(t.body).toContain('乾燥地の水が人口を抑える');
        expect(aw.uncapped).toBeGreaterThan(aw.capacity);
        expect(t.meta.join(' ')).toContain('仮置き');
        shown++;
      }
    }
    expect(shown).toBeGreaterThan(0);
    // セルの説明: 水源なしのセルに上限の内訳
    const w = h.world;
    const dry = Array.from({ length: g.N }, (_, i) => i).find((i) => w.ecology.waterAccess[i] === WaterAccess.Dry && w.ecology.waterFactor[i] < 1)!;
    const ex = explainCell(w, dry).find((e) => e.topic === '人口収容力')!;
    expect(ex.reasons.some((r) => r.effect.includes('水で決まる上限') && r.sign === 'down')).toBe(true);
    // 国の水源の文: 水の上限が効いた州の数と減り方
    const nw = nationWater(w, h.map.provinces.filter((_, i) => aridDry(h, i)));
    expect(nationWaterText(nw)).toContain('水が人口を抑える州');
  });
});

describe('(b) 水源のある乾燥地の首都（カイロ型）は残る', () => {
  it('isekai・alpha で、乾燥気候で水源の根拠のある首都に国家形成の人口以上の州がある', () => {
    let n = 0;
    for (const seed of ['isekai', 'alpha']) {
      const h = hist(seed);
      for (const year of [1000, 2000, 3000]) {
        const s = snapshotAt(h, year);
        for (let id = 0; id < s.capital.length; id++) {
          const cap = s.capital[id];
          if (cap >= 0 && isArid(h.world, h.map.provinces[cap].center) && hasWater(h, cap) && s.population[cap] >= STATE_POP) n++;
        }
      }
    }
    expect(n).toBeGreaterThan(0);
  });
});

describe('(c) 決定論', () => {
  it('同じ世界・同じ歴史用シードで同じ人口・首都', () => {
    const w = world('bravo');
    const a = simulateHistory(w, { historySeed: 'p11-repeat' });
    const b = simulateHistory(w, { historySeed: 'p11-repeat' });
    const sig = (x: History) => x.snapshots.map((s) => `${Array.from(s.capital).join(',')}/${Math.round(s.population.reduce((p, v) => p + v, 0))}`).join('|');
    expect(sig(a)).toBe(sig(b));
  });
});

describe('河川等: 物理的に説明できる形で増やす', () => {
  it.each(['isekai', 'alpha'])('%s: 灌漑できるセルは主要流路の 0.25 倍以上の流量のセルを含み、それより多い。描く川は上限以下', (seed) => {
    const w = world(seed);
    const hy = w.hydrology;
    let old = 0, now = 0;
    for (let i = 0; i < g.N; i++) {
      if (w.elevation[i] < 0) continue;
      if (w.ecology.irrigable[i]) now++;
      if (hy.flux[i] >= hy.riverThreshold * 0.25 && w.ice[i] <= 50 && hy.basinOf[i] < 0 && w.ecology.irrigable[i] === 0) old++;
    }
    // 旧基準を満たす流量の盆地外のセルは、すべて灌漑できるセルに入っている（基準を下げただけで、ほかの条件は変えていない）
    expect(old).toBe(0);
    expect(now).toBeGreaterThan(0);
    let land = 0;
    const cells = new Set<number>();
    for (let i = 0; i < g.N; i++) if (w.elevation[i] >= 0) land++;
    for (const r of hy.rivers) for (const c of r.cells) if (w.elevation[c] >= 0) cells.add(c);
    expect(cells.size / land).toBeLessThanOrEqual(RIVER_MAX_DRAWN_FRACTION);
  });

  it('地形モデル 3 では細い支流（合流点の手前の流量が本流・支流の基準未満）を描き、地形モデル 2 では描かない', () => {
    const minor = (w: World) => w.hydrology.rivers.filter((r) => r.order > 0 && r.cells.length >= 3 && Math.max(...r.flux.slice(0, -1)) < w.hydrology.riverThreshold * HEADWATER_RATIO);
    const m3 = minor(world('isekai'));
    expect(m3.length).toBeGreaterThan(0);
    // 細い支流の上流は源流の延長（SOURCE_RATIO まで）を含むので、下限は合流点の手前のセルで見る
    for (const r of m3) {
      const hy = world('isekai').hydrology;
      expect(r.flux[r.flux.length - 2]).toBeGreaterThanOrEqual(hy.riverThreshold * MINOR_TRIBUTARY_RATIO);
    }
    expect(minor(world('isekai', 2)).length).toBe(0);
  });
});

describe('水の上限の表示文（Codexレビュー11周目P2）', () => {
  it('上限が効いていない理由を区分で出し分ける（水源なしでも「常時の水源がある」と書かない）', () => {
    const base = { limited: 0, capacity: 1000, uncapped: 1000, recharge: 0 };
    const dry = aridWaterText({ ...base, cells: { rain: 0, perennial: 0, oasis: 0, wadi: 1, dry: 2 } })!;
    expect(dry.body).toContain('水の上限による収容力の減少はない');
    expect(dry.body).not.toContain('常時の水源がある');
    const wet = aridWaterText({ ...base, cells: { rain: 1, perennial: 3, oasis: 0, wadi: 0, dry: 0 } })!;
    expect(wet.body).toContain('すべて常時の水源がある');
  });
});
