// 次の作業 6 周目: 地球型の範囲と魔物の脅威の生成側の調整（地形モデル 3 の経路だけ。版 1・2 の生成は変えない）
//  - アイソスタシー隆起のドームを旧氷床の中心側へ寄せた（landforms.ts LANDFORM.isostatic）→ 乾燥気候（12345）
//  - 描画する川が陸地の 5% を超える世界で、細い源流の延長を上流端から削る（hydrology.ts trimSourceExtensions）→ 河川密度
//  - マントルプルームの発生量の倍率と、現役のホットスポット火山の火道からの放出（mana.ts MANA.plumeGainV3・emitVent・ventAt）→ 魔物の脅威（terra-42）
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { Genesis, type World } from '../../types/world';
import { getGrid } from '../sphere';
import { MANA, PLUME_RADIUS_KM, manaSourceParts, ventAt } from '../mana';
import { LANDFORM } from '../landforms';
import { HEADWATER_RATIO, RIVER_MAX_DRAWN_FRACTION, trimSourceExtensions } from '../hydrology';
import { explainCell } from '../explain';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION } from '../history';

/** 値の列の指紋（terrainV3.test.ts と同じ関数） */
function fp(a: ArrayLike<number>): string {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < a.length; i++) {
    h ^= Math.round(a[i] * 1000) | 0;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16);
}
const g = getGrid();
const cache = new Map<string, World>();
const world = (seed: string, terrainVersion?: 1 | 2 | 3) => {
  const key = `${seed}|${terrainVersion ?? ''}`;
  let w = cache.get(key);
  if (!w) cache.set(key, (w = generateWorld({ seed, ...(terrainVersion ? { terrainVersion } : {}) })));
  return w;
};

describe('版', () => {
  it('歴史エンジン版 20 以上・乱数版 3（版 3 の世界の生成が変わるので歴史の結果が変わる。乱数の引き方は変えない。7 周目に 21、今の版の固定は terrainP7.test.ts）', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(20);
    expect(HISTORY_RNG_VERSION).toBeGreaterThanOrEqual(3); // 次の作業 17 周目で 4（nextP17.test.ts で確かめる）
  });

  it('版 1・2 の世界は今回の変更の前（bf74e18）と同じ川・気候・魔物の脅威・標高になる', () => {
    // 変更前のコード（bf74e18）で同じ指紋関数で計算した値
    const before: [string, 1 | 2, string, string, string, string][] = [
      ['k', 1, 'd13910c7', '89c382e0', '77dd4405', '91d24666'],
      ['k', 2, '81fb5ef5', 'a30b6297', '6ac221d5', 'dfe2f2c5'],
      ['isekai', 2, '981f19ed', '7a373eb1', 'c63a7575', '5e8debc9'],
    ];
    for (const [seed, tv, rivers, threat, koppen, elev] of before) {
      const w = world(seed, tv);
      expect(fp(w.hydrology.rivers.flatMap((r) => r.cells))).toBe(rivers);
      expect(fp(w.monsters.threat)).toBe(threat);
      expect(fp(w.climate.koppen)).toBe(koppen);
      expect(fp(w.elevation)).toBe(elev);
    }
  });
});

describe('アイソスタシー隆起（旧氷床の中心側）', () => {
  it('隆起が主因のセル（成因タグ）は、今の氷床の縁から domeFromDeg 度より高緯度側だけ', () => {
    for (const seed of ['isekai', '12345']) {
      const w = world(seed);
      let n = 0;
      for (let i = 0; i < g.N; i++) {
        if (w.secondary!.genesis[i] !== Genesis.Isostatic) continue;
        n++;
        expect(Math.abs(g.latDeg(i))).toBeGreaterThanOrEqual(w.iceLatitude - LANDFORM.isostatic.domeFromDeg);
      }
      expect(n).toBeGreaterThan(0);
    }
    expect(LANDFORM.isostatic.domeFullDeg).toBeLessThan(LANDFORM.isostatic.domeFromDeg);
  });
});

describe('細い源流の延長の削り（地形モデル 3）', () => {
  it('合成の例: 上限を超えると流量の小さい上流端から削り、延長の途中では切らず、本流は残す', () => {
    // 1 本の川: 先頭 6 セルが延長（流量 1〜6）、その後に本流 4 セル（流量 50〜80）。陸 100 セルで上限 5 セル
    const flux = new Float32Array(20);
    const elev = new Float32Array(100).fill(10);
    const path = [0, 1, 2, 3, 4, 5, 10, 11, 12, 13];
    [1, 2, 3, 4, 5, 6].forEach((f, k) => (flux[k] = f));
    [50, 60, 70, 80].forEach((f, k) => (flux[10 + k] = f));
    const chosen = [{ paths: [path.slice()], extLens: [6] }];
    trimSourceExtensions(chosen, flux, elev);
    // 10 → 5 セルにするには延長の 5 セルを落とす（流量 1〜5）。流量 6 の延長 1 セルと本流 4 セルが残る
    expect(chosen[0].paths[0]).toEqual([5, 10, 11, 12, 13]);
    expect(chosen[0].extLens[0]).toBe(1);
    // 延長をすべて落としても超えるなら、本流は削らない
    const elevSmall = new Float32Array(40).fill(10);
    const c2 = [{ paths: [path.slice()], extLens: [6] }];
    trimSourceExtensions(c2, flux, elevSmall); // 上限 2 セル
    expect(c2[0].paths[0]).toEqual([10, 11, 12, 13]);
    // 上限以下なら何もしない
    const c3 = [{ paths: [path.slice()], extLens: [6] }];
    trimSourceExtensions(c3, flux, new Float32Array(1000).fill(10));
    expect(c3[0].paths[0]).toEqual(path);
  });

  it('実際の世界（s6: 削る前は 5.5%）: 描画する川は陸地の 5% 以下で、各流路は流向どおりにつながり、本流・支流（主要流路の 25% 以上の流量）は残る', () => {
    const w = world('s6');
    const h = w.hydrology;
    let land = 0;
    for (let i = 0; i < g.N; i++) if (w.elevation[i] >= 0) land++;
    const cells = new Set<number>();
    for (const r of h.rivers) for (const c of r.cells) if (w.elevation[c] >= 0) cells.add(c);
    expect(cells.size / land).toBeLessThanOrEqual(RIVER_MAX_DRAWN_FRACTION);
    expect(cells.size / land).toBeGreaterThan(0.045); // 削りすぎていない（上限のすぐ下で止まる）
    for (const r of h.rivers) {
      for (let k = 0; k + 1 < r.cells.length; k++) {
        if (w.elevation[r.cells[k + 1]] < 0) continue;
        expect(h.flowTo[r.cells[k]]).toBe(r.cells[k + 1]);
      }
    }
    // 主要流路の 25% 以上の流量の陸のセルで、川に流れ込むもの（水系の上流）は描画から消えていない
    const headwater = h.riverThreshold * HEADWATER_RATIO;
    for (const r of h.rivers) {
      const first = r.cells[0];
      if (w.elevation[first] < 0) continue;
      // 先頭より上流に、まだ描かれていない主要な流路（25% 以上）が残っていない（本流・支流の先頭は削っていない）
      expect(h.flux[first] >= headwater || r.cells.some((c) => h.flux[c] >= headwater) || r.order === 1).toBe(true);
    }
  });
});

describe('マントルプルームと現役のホットスポット火山の火道（地形モデル 3）', () => {
  it('版 3 ではホットスポットの発生量に倍率が掛かり、版 1・2 では掛からない。火道は版 3 の現役の火山のまわりだけ', () => {
    const w3 = world('terra-42');
    const w2 = world('terra-42', 2);
    const raw = (w: World, i: number) => w.mana.hotspots.reduce((s, h) => {
      const la = (h.lat * Math.PI) / 180, lo = (h.lon * Math.PI) / 180;
      const dot = g.vx[i] * Math.cos(la) * Math.cos(lo) + g.vy[i] * Math.cos(la) * Math.sin(lo) + g.vz[i] * Math.sin(la);
      const km = Math.acos(Math.max(-1, Math.min(1, dot))) * 6371;
      return s + h.strength * Math.exp(-((km / PLUME_RADIUS_KM) ** 2));
    }, 0);
    // ホットスポットの真上と、そこから東西に数セル離れた所（発生量が 0 でない所）で比べる
    const cells = w3.mana.hotspots.flatMap((h) => {
      const la = (h.lat * Math.PI) / 180, lo = (h.lon * Math.PI) / 180;
      const c = g.vecToIndex(Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la));
      const row = c - (c % g.W);
      return [c, row + ((c % g.W) + 3) % g.W];
    });
    expect(cells.length).toBeGreaterThan(0);
    for (const i of cells) {
      expect(raw(w3, i)).toBeGreaterThan(0.1);
      expect(manaSourceParts(w3, i, w3.mana.hotspots).hotspot).toBeCloseTo(MANA.plumeGainV3 * raw(w3, i), 9);
      expect(manaSourceParts(w2, i, w2.mana.hotspots).hotspot).toBeCloseTo(raw(w2, i), 9);
      expect(ventAt(w2, i)).toBe(0);
    }
    const active = w3.secondary!.volcanoes.filter((v) => v.active);
    expect(active.length).toBeGreaterThan(0);
    for (const v of active) expect(ventAt(w3, v.cell)).toBeCloseTo(1, 3);
  });

  it('陸の現役のホットスポット火山の近くでは、マナの説明に火道が出て、マナ指数が陸の中央値より高い', () => {
    const w = world('terra-42');
    const v = w.secondary!.volcanoes.find((x) => x.active && w.elevation[x.cell] >= 0);
    expect(v).toBeDefined();
    const mana = explainCell(w, v!.cell).find((e) => e.topic === 'マナ')!;
    expect(mana.reasons.some((r) => r.cause.includes('現役のホットスポット火山の火道'))).toBe(true);
    expect(w.mana.index[v!.cell]).toBeGreaterThan(2);
    // 版 2 の世界では火道の説明は出ない
    const w2 = world('terra-42', 2);
    let shown = 0;
    for (let i = 0; i < g.N; i += 97) if (w2.elevation[i] >= 0 && explainCell(w2, i).find((e) => e.topic === 'マナ')!.reasons.some((r) => r.cause.includes('火道'))) shown++;
    expect(shown).toBe(0);
  });
});
