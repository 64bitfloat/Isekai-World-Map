// 次の作業 13 周目: 外洋の航路の往復を同じ地点の組で照合する（Codex 12 周目レビューの P1）＋ oceanField の上限の意味
//  1. voyage.ts roundTripAt: 港の州の海岸セル s と到着の州の海岸セル c の同じ組で、往路 s → c・復路 c → s がともに航続日数以内のときだけ成立。
//     版 26 は往路と復路を別々に最小化していたので、別々の海の組（往路 A → B・復路 C → D）でも成立と記録され得た
//  2. oceanField: maxDays を超える値は場に書かない（Infinity）。maxDays 以内の値は上限を設けない探索と同じ
//  3. 歴史（エンジン版 27）: 記録された航路・植民は、記録した組（fromSea / toSea）で往復の日数を作り直せる
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, simulateHistory, type History } from '../history';
import { NAV, coastIndex, coastSeaCells, oceanField, roundTripAt, sailable, type PortFields } from '../voyage';
import { getGrid } from '../sphere';
import type { World } from '../../types/world';

const g = getGrid();
const worlds = new Map<string, World>();
const world = (seed: string) => {
  if (!worlds.has(seed)) worlds.set(seed, generateWorld({ seed, terrainVersion: 3 }));
  return worlds.get(seed)!;
};
const histories = new Map<string, History>();
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(world(seed)));
  return histories.get(seed)!;
};
const SEEDS = ['isekai', 'alpha', 'delta'];

/** 合成の港の往復の場: sources[k] からの往路・復路の日数を海岸セルごとに与える（距離は日数 × 100 km） */
function synthetic(sources: number[], targets: number[], out: Record<string, number>, back: Record<string, number>): PortFields {
  const idx = coastIndex([sources, targets]);
  const K = idx.cells.length;
  const mk = (tbl: Record<string, number>, s: number, scale: number) => {
    const a = new Float32Array(K).fill(Infinity);
    for (let k = 0; k < K; k++) { const v = tbl[`${s}>${idx.cells[k]}`]; if (v !== undefined) a[k] = v * scale; }
    return a;
  };
  const pf: PortFields = {
    sources, idx,
    outDays: sources.map((s) => mk(out, s, 1)), outKm: sources.map((s) => mk(out, s, 100)),
    backDays: sources.map((s) => mk(back, s, 1)), backKm: sources.map((s) => mk(back, s, 100)),
    anyOut: new Float32Array(K).fill(Infinity),
  };
  for (const od of pf.outDays) for (let k = 0; k < K; k++) pf.anyOut[k] = Math.min(pf.anyOut[k], od[k]);
  return pf;
}
/** 版 26 の判定（往路・復路を別々に最小化）を合成の場で再現したもの。反例の構成が版 26 では成立と判定されたことを示すためだけに使う */
function v26Accepts(pf: PortFields, cells: number[], range: number) {
  let o = Infinity, b = Infinity;
  for (let k = 0; k < pf.sources.length; k++) for (const c of cells) {
    const sl = pf.idx.slot[c];
    o = Math.min(o, pf.outDays[k][sl]);
    b = Math.min(b, pf.backDays[k][sl]);
  }
  return o <= range && b <= range;
}

describe('版', () => {
  it('歴史エンジン版 27・乱数版 3（往復の組の判定は乱数を使わない）', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(27); // 次の作業 17 周目で 28（nextP17.test.ts で確かめる）
    expect(HISTORY_RNG_VERSION).toBeGreaterThanOrEqual(3); // 次の作業 17 周目で 4（近海の海路の時代絞り。往復の組の判定は今も乱数を使わない）
  });
});

describe('往復は同じ出発・到着の地点の組でだけ成立する（P1 の反例構成）', () => {
  // 港の州は海 X（海岸セル A = 10）と海 Y（海岸セル D = 20）の 2 つの海に面し、到着の州も海 X（B = 30）と海 Y（C = 40）に面する。
  // X と Y は海路でつながらない。往路は X で A → B（5 日）だけ、復路は Y で C → D（5 日）だけが航続日数以内
  const A = 10, D = 20, B = 30, C = 40;
  it('別々の海の組（往路 A → B・復路 C → D）では往復が成立しない。版 26 の判定では成立していた', () => {
    // 往路の表: A → B だけ 5 日。復路の表（キーは「帰着の海岸セル > 復路の出発の海岸セル」）: C → D だけ 5 日、B → A は 99 日
    const pf = synthetic([A, D], [B, C], { [`${A}>${B}`]: 5 }, { [`${D}>${C}`]: 5, [`${A}>${B}`]: 99 });
    expect(v26Accepts(pf, [B, C], 30)).toBe(true);
    const r = roundTripAt(pf, [B, C], 30);
    expect(r.trip).toBeNull();
    // 往路だけなら着ける（一方通行・別の組でしか成り立たない先として数える）
    expect(r.outReach).toBe(true);
  });
  it('同じ組で往復が成り立つなら、往路・復路それぞれの最小が別の組にあっても、その組の日数を返す（保守側の取りこぼしがない）', () => {
    // 往路の最小は D → C（2 日）だが C → D の復路は 50 日。復路の最小は B → A（1 日）だが A → B の往路は 40 日。
    // 同じ組で往復とも 30 日以内なのは A ↔ C（往路 10 日・復路 12 日）だけ
    const pf = synthetic([A, D], [B, C],
      { [`${D}>${C}`]: 2, [`${A}>${B}`]: 40, [`${A}>${C}`]: 10 },
      { [`${D}>${C}`]: 50, [`${A}>${B}`]: 1, [`${A}>${C}`]: 12 });
    const r = roundTripAt(pf, [B, C], 30);
    expect(r.trip).toEqual({ fromSea: A, toSea: C, out: { days: 10, km: 1000 }, back: { days: 12, km: 1200 } });
  });
  it('成り立つ組が複数なら往路＋復路の最小。同点は出発・到着の海岸セルの番号の小さい方', () => {
    const pf = synthetic([A, D], [B, C],
      { [`${A}>${B}`]: 8, [`${D}>${C}`]: 6, [`${A}>${C}`]: 7 },
      { [`${A}>${B}`]: 8, [`${D}>${C}`]: 10, [`${A}>${C}`]: 9 });
    // 3 組とも往路＋復路 16 日で同点 → 出発 A（10）・到着 B（30）
    expect(roundTripAt(pf, [B, C], 30).trip).toMatchObject({ fromSea: A, toSea: B });
    // 航続日数を 8.5 日にすると A ↔ B（8・8）だけが残る。8 日未満なら成り立つ組はない
    expect(roundTripAt(pf, [B, C], 8.5).trip).toMatchObject({ fromSea: A, toSea: B });
    expect(roundTripAt(pf, [B, C], 7.5).trip).toBeNull();
    // 入力が未整列でも同点の扱いは同じ（番号の小さい組。Codex 13周目レビュー別件）
    const pf2 = synthetic([D, A], [C, B],
      { [`${A}>${B}`]: 8, [`${D}>${C}`]: 6, [`${A}>${C}`]: 7 },
      { [`${A}>${B}`]: 8, [`${D}>${C}`]: 10, [`${A}>${C}`]: 9 });
    expect(roundTripAt(pf2, [C, B], 30).trip).toMatchObject({ fromSea: A, toSea: B });
  });
});

describe('oceanField: maxDays を超える値は場に書かない（コメントどおり）。maxDays 以内の値は上限なしの探索と同じ', () => {
  it('isekai: 上限 10 日の場は、上限 1e9 日の場のうち 10 日以内の値と一致し、それ以外は Infinity（日数も距離も）', () => {
    const w = world('isekai');
    const src = [w.elevation.findIndex((v, i) => v < 0 && sailable(w, i) && Math.abs(g.latDeg(i)) < 30)];
    for (const reverse of [false, true]) {
      const lim = oceanField(w, src, reverse, 10), all = oceanField(w, src, reverse, 1e9);
      let inside = 0, outside = 0;
      for (let i = 0; i < g.N; i++) {
        if (all.days[i] <= 10) {
          expect(lim.days[i]).toBe(all.days[i]);
          expect(lim.km[i]).toBe(all.km[i]);
          inside++;
        } else {
          expect(lim.days[i]).toBe(Infinity);
          expect(lim.km[i]).toBe(Infinity);
          if (Number.isFinite(all.days[i])) outside++;
        }
      }
      expect(inside).toBeGreaterThan(20);
      expect(outside).toBeGreaterThan(20);
    }
  });
});

describe('歴史（版 27）: 記録された航路・植民は記録した組で往復の日数を作り直せる', () => {
  it.each(SEEDS)('%s: fromSea は港の州の海岸セル、toSea は到着（植民先）の州の海岸セルで、その組の往路・復路の日数と距離が記録・出来事の計算値と一致', (seed) => {
    const h = hist(seed);
    const w = h.world;
    const P = h.map.provinces;
    const routes = h.oceanRoutes!;
    expect(routes.length).toBeGreaterThan(0);
    const check = (from: number, to: number, fromSea: number | undefined, toSea: number | undefined, outDays: number, backDays: number, range: number) => {
      expect(fromSea).toBeDefined();
      expect(toSea).toBeDefined();
      expect(coastSeaCells(w, P[from])).toContain(fromSea);
      expect(coastSeaCells(w, P[to])).toContain(toSea);
      const o = oceanField(w, [fromSea!], false, NAV.rangeDays), b = oceanField(w, [fromSea!], true, NAV.rangeDays);
      expect(o.days[toSea!]).toBeCloseTo(outDays, 4);
      expect(b.days[toSea!]).toBeCloseTo(backDays, 4);
      expect(outDays).toBeLessThanOrEqual(range + 1e-6);
      expect(backDays).toBeLessThanOrEqual(range + 1e-6);
      return { o, b };
    };
    let colonies = 0;
    for (const r of routes) {
      const { o, b } = check(r.from, r.to, r.fromSea, r.toSea, r.outDays, r.backDays, r.range);
      expect(o.km[r.toSea!]).toBeCloseTo(r.outKm, 1);
      expect(b.km[r.toSea!]).toBeCloseTo(r.backKm, 1);
      // 発見の出来事の「往路◯日・復路◯日」は同じ組の日数
      const e = h.events.find((x) => x.kind === 'voyage' && x.voyage!.route === r.id && x.voyage!.stage === 'discover')!;
      expect(e.facts!.find((f) => f.label.startsWith('往路の日数'))!.value).toBe(r.outDays);
      expect(e.facts!.find((f) => f.label.startsWith('復路の日数'))!.value).toBe(r.backDays);
      for (const c of r.colonies) {
        // 植民の判定は、植民の年の航続日数で行う（記録の range は発見の年のもの）。航続日数は NAV.rangeDays 以下
        check(r.from, c.province, c.fromSea, c.toSea, c.outDays!, c.backDays!, NAV.rangeDays);
        const ce = h.events.find((x) => x.kind === 'voyage' && x.voyage!.route === r.id && x.voyage!.stage === 'colony' && x.year === c.year)!;
        expect(ce.facts!.find((f) => f.label.startsWith('往路の日数'))!.value).toBe(c.outDays);
        expect(ce.facts!.find((f) => f.label.startsWith('復路の日数'))!.value).toBe(c.backDays);
        expect(c.outDays!).toBeLessThanOrEqual(ce.facts!.find((f) => f.label === '外洋の航続日数')!.value + 1e-6);
        expect(c.backDays!).toBeLessThanOrEqual(ce.facts!.find((f) => f.label === '外洋の航続日数')!.value + 1e-6);
        colonies++;
      }
    }
    if (seed === 'alpha') expect(colonies).toBeGreaterThan(0);
  });
});
