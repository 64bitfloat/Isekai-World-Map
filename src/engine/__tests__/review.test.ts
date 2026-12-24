// Codex レビュー（docs/codex-review-result.md）の再現条件による回帰テスト
import { describe, expect, it } from 'vitest';
import { Koppen, type World } from '../../types/world';
import { generateWorld } from '../world';
import { classifyKoppen } from '../climate';
import { getGrid } from '../sphere';

export const REVIEW_SEEDS = ['isekai', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const cache = new Map<string, World>();
export function reviewWorld(seed: string, terrainVersion?: 1 | 2): World {
  const key = terrainVersion ? `${seed}|t${terrainVersion}` : seed;
  let w = cache.get(key);
  if (!w) cache.set(key, (w = generateWorld(terrainVersion ? { seed, terrainVersion } : { seed })));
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
      const k = classifyKoppen(T, T + A / 2, T - A / 2, c.precipitation[i], c.summerFrac[i], lat, w.ice[i] > 50);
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

import { simulateHistory } from '../history';

describe('§9 出来事には計算した根拠を残し、解釈（仮説）と区別する', () => {
  const seeds = ['isekai', 'a', 'e'];
  it.each(seeds)('seed=%s: 戦争の根拠は判定を再現する（重みの合計・兵力比・閾値）', (seed) => {
    const h = simulateHistory(reviewWorld(seed));
    const wars = h.events.filter((e) => e.kind === 'war');
    expect(wars.length).toBeGreaterThan(20);
    for (const e of wars) {
      expect(e.evidence?.length).toBeGreaterThan(0);
      const sum = e.evidence!.reduce((s, m) => s + m.weight, 0);
      const score = e.facts!.find((f) => f.label.startsWith('動機の重みの合計'))!;
      expect(Math.abs(sum - score.value)).toBeLessThan(1e-9);
      expect(score.value).toBeGreaterThanOrEqual(0.4);
      expect(e.facts!.find((f) => f.label.startsWith('局地的な兵力比'))!.value).toBeGreaterThanOrEqual(1.1);
      // 主動機（重み最大）が記録の先頭
      expect(e.evidence![0].kind).toBe(e.motives![0]);
      for (const m of e.evidence!) for (const f of m.facts) if (f.met !== undefined && f.test && !f.label.includes('前期比')) expect(f.met).toBe(true);
    }
  });

  it.each(seeds)('seed=%s: 「伸長」と記録するのは相手の総合軍事力が前期比で伸びたときだけ（「軍備増強」とは呼ばない）', (seed) => {
    const h = simulateHistory(reviewWorld(seed));
    let n = 0;
    for (const e of h.events.filter((x) => x.kind === 'war')) {
      const sec = e.evidence!.find((m) => m.kind === 'security');
      if (!sec) continue;
      n++;
      const growth = sec.facts.find((f) => f.label.includes('前期比'))!;
      const ratio = sec.facts.find((f) => f.label.includes('総合軍事力 / '))!.value;
      expect(ratio).toBeGreaterThan(0.6);
      expect(ratio).toBeLessThan(1.6);
      if (e.motives![0] === 'security') {
        expect(e.chain.some((c) => c.includes('軍備増強'))).toBe(false);
        const says = e.chain.some((c) => c.includes('伸び'));
        expect(says).toBe(Number.isFinite(growth.value) && growth.value >= 1.15);
      }
    }
    expect(n).toBeGreaterThan(0);
  });

  it.each(seeds)('seed=%s: 開戦・勝敗の乱数を丸めずに保存し、確率との比較で結果を厳密に再現できる', (seed) => {
    const h = simulateHistory(reviewWorld(seed));
    const val = (e: { facts?: { label: string; value: number }[] }, l: string) => e.facts!.find((f) => f.label.startsWith(l))!.value;
    let n = 0;
    for (const e of h.events.filter((x) => x.kind === 'war')) {
      const pStart = val(e, '開戦確率'), rollStart = val(e, '開戦の乱数');
      const pWin = val(e, '攻撃側の勝利確率'), rollWin = val(e, '勝敗の乱数');
      expect(rollStart <= pStart).toBe(true);
      const win = e.facts!.find((f) => f.label.startsWith('勝敗の乱数'))!.met;
      expect(rollWin < pWin).toBe(win);
      // 丸めた値ではない（小数 3 桁で表せない値が残っている）
      if (Math.round(rollWin * 1000) / 1000 !== rollWin) n++;
    }
    expect(n).toBeGreaterThan(0);
  });

  // 51 周目の CI の修正: 以前はシードごとに「分離元と同じ政体の割合 > 0.5」を求め、版 33 の seed=e の 0.490 で外れた。この割合は、分離元の政体の条件を
  // 満たさない土地での独立（e では 24%。継承しようがない）の多さで歴史ごとに 0.41〜0.79 と動き、重みが効いているかを表さない。逆に、継承の重みを
  // 外しても全体で約 0.56 になるので、0.5 との比較では、抽選が継承を無視しても 3 シード中 2 シードが通ってしまう。そこで次の 3 つに分ける（測定は docs/fix-report.md の 51 周目の 11 節）:
  //  ・独立 1 件ごとに、継承の重み 1 が分離元の政体の候補だけに付き、選ばれる確率を実際に上げている（厳密。例外なし）
  //  ・9 シードの合計で、同じ政体になった数が記録した確率の合計と合い（標準偏差の 4 倍以内）、継承がない場合の見込みより明らかに多い（4 倍を超える）
  //  ・9 シードの合計で、割合が 0.5 を超える（以前と同じ境目）が、継承できる土地でも別の政体になることがある（継承しやすいが、必ずではない）
  describe('独立国の政体は、分離元の継承を重みに含めて選び、根拠を残す', () => {
    const tally = (seed: string) => {
      // 保存した世界の写しを渡し、歴史を世界の控えに残さない（9 シードぶんは持てない）。根拠のテストの 3 シードは控えを使う
      const w = reviewWorld(seed), h = simulateHistory(seeds.includes(seed) ? w : { ...w });
      const split = h.polities.filter((p) => p.parent >= 0);
      expect(split.length).toBeGreaterThan(0);
      const t = { n: split.length, same: 0, expected: 0, without: 0, variance: 0, declined: 0 };
      for (const p of split) {
        const parentKind = h.polities[p.parent].kind;
        const kindOf = (c: (typeof p.kindCandidates)[number]) => (c.kind === 'irrigation' ? 'kingdom' : c.kind);
        const chosen = p.kindCandidates.filter((c) => c.chosen);
        expect(chosen.length).toBe(1);
        expect(chosen[0].met).toBe(true);
        expect(kindOf(chosen[0])).toBe(p.kind);
        const met = p.kindCandidates.filter((c) => c.met);
        for (const c of met) {
          const x = c.weights!;
          // 灌漑の王国には制度の項を付けない（王国の継承は農耕の王国の候補で 1 回だけ数える）
          expect(x.inherit).toBe(c.kind === parentKind ? 1 : 0);
          expect(c.weight!).toBeCloseTo((x.geo + x.diffusion + x.inherit) * x.steppe, 12);
        }
        const total = met.reduce((s, c) => s + c.weight!, 0);
        for (const c of met) expect(c.p!).toBeCloseTo(c.weight! / total, 12);
        const pk = met.find((c) => c.kind === parentKind);
        if (pk) expect(pk.facts.some((f) => f.label === '選ばれる重み' && f.test!.includes('分離元の継承 1.0'))).toBe(true);
        /** 分離元と同じ政体が選ばれる確率（記録のまま）と、継承の項だけを除いた確率 */
        const same = met.filter((c) => kindOf(c) === parentKind);
        const prob = same.reduce((s, c) => s + c.p!, 0);
        const bare = (c: (typeof met)[number]) => (c.weights!.geo + c.weights!.diffusion) * c.weights!.steppe;
        const without = same.reduce((s, c) => s + bare(c), 0) / met.reduce((s, c) => s + bare(c), 0);
        if (same.length && same.length < met.length) expect(prob).toBeGreaterThan(without);
        t.expected += prob;
        t.without += without;
        t.variance += prob * (1 - prob);
        if (p.kind === parentKind) t.same++;
        else if (same.length) t.declined++;
      }
      return t;
    };
    const tallies = new Map<string, ReturnType<typeof tally>>();

    it.each(REVIEW_SEEDS)('seed=%s: 継承の重みは分離元の政体の候補だけに付き、選ばれる確率を上げる', (seed) => {
      tallies.set(seed, tally(seed));
    });

    it('全シードの合計で、継承の数は記録した確率と合い、継承がない場合より多い。継承しやすいが、必ずではない', () => {
      const all = REVIEW_SEEDS.map((s) => tallies.get(s) ?? tally(s));
      const sum = (k: keyof (typeof all)[number]) => all.reduce((s, t) => s + t[k], 0);
      const sd = Math.sqrt(sum('variance'));
      expect(Math.abs(sum('same') - sum('expected')) / sd).toBeLessThan(4);
      expect((sum('same') - sum('without')) / sd).toBeGreaterThan(4);
      expect(sum('same') / sum('n')).toBeGreaterThan(0.5);
      expect(sum('declined')).toBeGreaterThan(0);
    });
  });

  it.each(seeds)('seed=%s: 計算していない具体的な出来事を断定しない', (seed) => {
    const h = simulateHistory(reviewWorld(seed));
    const texts = [...h.events.flatMap((e) => e.chain), ...h.polities.flatMap((p) => p.origin), ...h.religions.flatMap((r) => r.chain)];
    for (const t of texts) {
      for (const w of ['重税', '差別', '貴族として存続', '軍備増強', '対立の末']) expect(t.includes(w)).toBe(false);
      if (t.includes('病が癒え')) expect(t).toContain('推測');
    }
  });

  it.each(seeds)('seed=%s: 政体は条件を満たす候補から重みで選び、確率の合計は 1、条件を満たさない候補は選ばれない', (seed) => {
    const h = simulateHistory(reviewWorld(seed));
    const founded = h.polities.filter((p) => p.parent < 0);
    expect(founded.length).toBeGreaterThan(10);
    for (const p of founded) {
      expect(p.kindCandidates.length).toBe(7);
      const chosen = p.kindCandidates.find((c) => c.chosen)!;
      expect(chosen.met).toBe(true);
      expect(chosen.kind === 'irrigation' ? 'kingdom' : chosen.kind).toBe(p.kind);
      expect(p.kindCandidates.reduce((a, c) => a + (c.p ?? 0), 0)).toBeCloseTo(1, 6);
      for (const c of p.kindCandidates) if (!c.met) expect(c.p).toBe(0);
      // 乱数は、重みの累積のうち選ばれた候補の区間に入る
      const ev = h.events.find((e) => e.kind === 'found' && e.polities[0] === p.id)!;
      const u = ev.facts!.find((f) => f.label.startsWith('政体の乱数'))!.value;
      let acc = 0;
      for (const c of p.kindCandidates) {
        if (c === chosen) { expect(u).toBeGreaterThanOrEqual(acc - 1e-9); expect(u).toBeLessThan(acc + c.p! + 1e-9); break; }
        acc += c.p!;
      }
      for (const c of p.kindCandidates) for (const f of c.facts) if (f.met !== undefined && f.test) expect(c.met || !f.met || c.facts.some((g) => g.met === false)).toBe(true);
    }
  });
});

import { aridityThreshold, monthlyRain, rainRegime } from '../climate';

describe('§2 乾燥限界は降水の季節配分で補正し、緯度で決めない', () => {
  it('季節配分の型は Köppen–Geiger の表 A2 どおり（夏集中 280・偏りなし 140・冬集中 0）', () => {
    expect(rainRegime(0.8).offset).toBe(280);
    expect(rainRegime(0.5).offset).toBe(140);
    expect(rainRegime(0.2).offset).toBe(0);
    expect(aridityThreshold(1.25, 0.5)).toBeCloseTo(165, 6);
  });

  // レビュー時の大陸図（地形モデル 1）の特定のセルの事例なので、その版で作る
  it('レビューの事例（seed e, セル 27136: 南緯 59.8 度・年降水 約 110 mm）は偏りなしなら BS', () => {
    const w = reviewWorld('e', 1);
    const c = w.climate;
    const i = 27136;
    expect(rainRegime(c.summerFrac[i]).offset).toBe(140);
    expect(c.koppen[i]).toBe(Koppen.BS);
  });

  it.each(REVIEW_SEEDS)('seed=%s: 地中海性は冬雨型・サバナは夏雨型で、月別の乾季条件を満たす', (seed) => {
    const w = reviewWorld(seed);
    const c = w.climate;
    for (let i = 0; i < w.elevation.length; i++) {
      const k = c.koppen[i];
      const m = monthlyRain(c.precipitation[i], c.summerFrac[i]);
      if (k === Koppen.Cs) {
        expect(m.driestSummer).toBeLessThan(40);
        expect(m.driestSummer).toBeLessThan(m.wettestWinter / 3);
      }
      if (k === Koppen.Af) expect(m.driest).toBeGreaterThanOrEqual(60);
      if (k === Koppen.Aw) expect(m.driest).toBeLessThan(60);
    }
  });
});

import { computeHydrology } from '../hydrology';

describe('§6 湖は盆地の水収支で決まる（越流湖・内陸湖・干上がり）', () => {
  it.each(REVIEW_SEEDS)('seed=%s: 盆地の水収支が閉じ、内陸湖・塩原からは流れ出さない', (seed) => {
    const w = reviewWorld(seed);
    const h = w.hydrology;
    for (const b of h.basins) {
      // 流入 = 湖面が消費する水 + 越流量（未計上の余りなし）
      expect(Math.abs(b.inflow - b.evaporation - b.outflow)).toBeLessThan(1e-9 * Math.max(1, b.inflow));
      // 第 2 段（実際の流向）で独立に集計した流入が、判定に使った流入と一致する
      expect(Math.abs(b.inflowCheck - b.inflow)).toBeLessThan(1e-3 * Math.max(1, b.inflow));
      expect(b.partialFrac).toBeGreaterThanOrEqual(0);
      expect(b.partialFrac).toBeLessThan(1);
      if (b.kind === 'overflow') {
        expect(b.terminal).toBe(-1);
        expect(b.outflow).toBeGreaterThan(0);
        expect(b.partialCell).toBe(-1);
        // 越流点の流量 = 越流量で、そのまま下流へ渡る
        expect(Math.abs(h.flux[b.spill] - b.outflow)).toBeLessThanOrEqual(1e-6 * b.outflow + 1e-6); // flux は float32
        // 盆地の外へ出る水は越流点からだけ
        for (const c of b.cells) {
          const j = h.flowTo[c];
          if (c !== b.spill && j >= 0 && h.basinOf[j] !== b.id && w.elevation[j] >= 0) {
            // 盆地の縁から外へ向かうセルがあっても、その水は越流点経由で数える（下流へは渡さない）
            expect(h.basinOf[j]).not.toBe(b.id);
          }
        }
      } else {
        expect(h.flowTo[b.terminal]).toBe(-1);
        expect(b.outflow).toBe(0);
        for (const c of b.cells) expect(h.drainEnd[c]).toBe(b.terminal);
        if (b.kind === 'closed') {
          expect(b.lakeKm2).toBeLessThan(b.fullKm2 + 1);
          expect(b.evaporation).toBeCloseTo(b.inflow, 9);
        } else {
          expect(b.lakeKm2).toBe(0);
          expect(b.partialFrac).toBeLessThan(0.5);
        }
      }
    }
  });

  it.each(REVIEW_SEEDS)('seed=%s: 越流湖の下流の流量は、越流量を含めて上流から積み上げた値と一致する', (seed) => {
    const w = reviewWorld(seed);
    const h = w.hydrology;
    // 盆地を 1 ノードとして、独立に流量を積み直す（盆地の外のセルだけ）
    const g = getGrid();
    const inflowTo = new Float64Array(g.N);
    for (const i of h.order) {
      if (h.basinOf[i] >= 0) {
        const b = h.basins[h.basinOf[i]];
        if (i !== b.spill || b.kind !== 'overflow') continue;
      }
      const j = h.flowTo[i];
      if (j >= 0 && w.elevation[j] >= 0 && h.basinOf[j] < 0) inflowTo[j] += h.flux[i];
    }
    let checked = 0;
    for (const b of h.basins) {
      if (b.kind !== 'overflow') continue;
      const j = h.flowTo[b.spill];
      if (j < 0 || w.elevation[j] < 0 || h.basinOf[j] >= 0) continue;
      // 越流点の下流セルの流量は、越流量を含む流入 + 自セルの流出（乾燥地の損失 4% 以内）
      expect(h.flux[j]).toBeGreaterThanOrEqual(inflowTo[j] * 0.96 - 1e-6);
      expect(inflowTo[j]).toBeGreaterThanOrEqual(b.outflow * (1 - 1e-6));
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('同じ盆地で降水だけを変えると、湖は干上がり → 内陸湖 → 越流湖の順に広がる', () => {
    const w = reviewWorld('a');
    const rank = { dry: 0, closed: 1, overflow: 2 } as const;
    const run = (k: number) => {
      const precipitation = Float32Array.from(w.climate.precipitation, (v) => v * k);
      return computeHydrology({ ...w, climate: { ...w.climate, precipitation } });
    };
    const runs = [0.3, 1, 3].map(run);
    let compared = 0, changed = 0;
    for (const b0 of runs[0].basins) {
      const same = runs.map((h) => h.basins.find((b) => b.spill === b0.spill));
      if (same.some((b) => !b)) continue;
      compared++;
      for (let k = 0; k + 1 < same.length; k++) {
        expect(rank[same[k + 1]!.kind]).toBeGreaterThanOrEqual(rank[same[k]!.kind]);
        expect(same[k + 1]!.lakeKm2).toBeGreaterThanOrEqual(same[k]!.lakeKm2 - 1e-6);
      }
      if (same[0]!.kind !== same[2]!.kind) changed++;
    }
    expect(compared).toBeGreaterThan(5);
    expect(changed).toBeGreaterThan(0);
  });
});

import { buildProvinces } from '../provinces';

describe('§8 河口争奪・商業共和国は「海に注ぐ河口」と上流の経路を照合して判定する', () => {
  it.each(REVIEW_SEEDS)('seed=%s: 州の河口は海に注ぐ水系の河口だけ。湖に注ぐ川の終点は河口に数えない', (seed) => {
    const w = reviewWorld(seed);
    const { provinces, cellProvince } = buildProvinces(w);
    const hyd = w.hydrology;
    for (const p of provinces) {
      expect(p.riverMouth).toBe(p.seaMouths.length > 0);
      for (const s of p.seaMouths) {
        const sys = hyd.systems[s];
        expect(sys.terminal).toBe('sea');
        expect(cellProvince[sys.mouth]).toBe(p.id);
        expect(w.elevation[hyd.flowTo[sys.mouth]]).toBeLessThan(0); // 河口セルの先は海
      }
    }
    // 湖・塩原に注ぐ水系の終点を含む州は、それだけでは河口を持たない
    for (const sys of hyd.systems.filter((x) => x.terminal !== 'sea')) {
      const p = cellProvince[sys.mouth];
      if (p >= 0) expect(provinces[p].seaMouths.includes(sys.id)).toBe(false);
    }
  });

  it.each(REVIEW_SEEDS)('seed=%s: 二流域にまたがる州の流域は州都の水の行き先で決まり、海への河口は州都の下流にある', (seed) => {
    const w = reviewWorld(seed);
    const { provinces, cellProvince } = buildProvinces(w);
    const hyd = w.hydrology;
    let twoBasins = 0;
    for (const p of provinces) {
      const ends = new Set(p.cells.map((c) => hyd.drainEnd[c]));
      if (ends.size >= 2) twoBasins++;
      if (p.basin < 0) continue;
      const sys = hyd.systems[p.basin];
      const end = sys.terminal === 'sea' ? sys.mouth : hyd.basins[sys.basin].terminal;
      expect(hyd.drainEnd[p.center]).toBe(end);
      if (sys.terminal === 'sea') {
        const mp = cellProvince[sys.mouth];
        if (mp >= 0) expect(mp === p.id || p.downstream.includes(mp)).toBe(true);
      }
    }
    expect(twoBasins).toBeGreaterThan(0);
  });

  // 「州都と別の水系に水を出す州がある」はレビュー時の大陸図（地形モデル 1）の事例なので、その版で作る
  it.each(REVIEW_SEEDS)('seed=%s: 州内のすべてのセルの水の行き先が集約され、州都以外の経路も見落とさない', (seed) => {
    const w = reviewWorld(seed, 1);
    const map = buildProvinces(w);
    const hyd = w.hydrology;
    let extra = 0;
    for (const p of map.provinces) {
      const systems = new Set(p.drains.map((d) => d.system));
      for (const c of p.cells) {
        const end = hyd.drainEnd[c];
        const sys = hyd.systems.find((s) => (s.terminal === 'sea' ? s.mouth : hyd.basins[s.basin].terminal) === end);
        if (sys) expect(systems.has(sys.id)).toBe(true);
      }
      if (p.basin >= 0 && systems.size > 1) extra++;
      // 州都の下流の州は、州都の水系の through に含まれる
      const capDrain = p.drains.find((d) => d.system === p.basin);
      for (const q of p.downstream) if (capDrain) expect(capDrain.through).toContain(q);
    }
    // 州都と別の水系に水を出す州がある（州都だけを見ていた修正前は、これらの経路を見落としていた）
    expect(extra).toBeGreaterThan(0);
  });

  it.each(REVIEW_SEEDS)('seed=%s: 海への河口はすべて帰属が決まり、州に属さないのは氷床の河口だけ', (seed) => {
    const w = reviewWorld(seed);
    const map = buildProvinces(w);
    const seaSystems = w.hydrology.systems.filter((s) => s.terminal === 'sea');
    expect(map.mouths.length).toBe(seaSystems.length);
    for (const m of map.mouths) {
      if (m.province < 0) expect(m.how).toBe('ice');
      else expect(map.provinces[m.province].seaMouths).toContain(m.system);
      if (m.how === 'lake') expect(map.provinces[m.province].lakeCells).toContain(m.cell);
    }
  });

  it('河口争奪の戦争は、攻撃側の上流の州の水が相手の州を通って海に出る場合だけ', () => {
    let n = 0;
    for (const seed of ['isekai', 'a', 'e']) {
      const h = simulateHistory(reviewWorld(seed));
      const P = h.map.provinces;
      for (const e of h.events.filter((x) => x.kind === 'war')) {
        const m = e.evidence!.find((x) => x.kind === 'rivermouth');
        if (!m) continue;
        n++;
        const up = m.facts.find((f) => f.label.startsWith('自国の上流の州'))!.value;
        const sys = m.facts.find((f) => f.label.startsWith('相手の州にある海への河口'))!.value;
        const t = e.province;
        const hyd = h.world.hydrology;
        expect(P[t].seaMouths).toContain(sys);
        expect(hyd.systems[sys].terminal).toBe('sea');
        // 独立に確かめる: up の州のどこかのセルから実際の流向を辿ると、相手の州（または相手の州が持つ河口）を通ってその河口に着く
        const mouth = hyd.systems[sys].mouth;
        const ownerOfMouth = h.map.mouths.find((x) => x.cell === mouth)!.province;
        expect(ownerOfMouth).toBe(t);
        const reaches = P[up].cells.some((c) => {
          if (hyd.drainEnd[c] !== mouth) return false;
          let j = c;
          for (let k = 0; k < 4000 && j >= 0 && h.world.elevation[j] >= 0; k++) {
            if (h.map.cellProvince[j] === t || j === mouth) return true;
            j = hyd.flowTo[j];
          }
          return false;
        });
        expect(reaches).toBe(true);
      }
    }
    expect(n).toBeGreaterThan(0);
  });
});

import { recalibrateWorld } from '../world';

describe('§7 マナは流れ出る水の分だけ下流へ運ばれ、魔石は供給と採掘で増減する', () => {
  it.each(REVIEW_SEEDS)('seed=%s: 流れ出る水のないセルからは下流へ運ばれず、全体収支も閉じる', (seed) => {
    const w = reviewWorld(seed);
    const h = w.hydrology;
    let noOut = 0;
    for (let i = 0; i < w.elevation.length; i++) {
      if (w.elevation[i] < 0) continue;
      if (h.flux[i] === 0 || h.flowTo[i] < 0) {
        noOut++;
        expect(w.mana.transported[i]).toBe(0);
      }
    }
    expect(noOut).toBeGreaterThan(0);
    const b = w.mana.budget;
    const sinks = b.crustDecay + b.airDecay + b.uptake + b.oceanLoss + b.soil + b.crystal;
    expect(Math.abs(sinks / b.source - 1)).toBeLessThan(0.005);
  });

  it.each(['isekai', 'a', 'e'])('seed=%s: 魔石の在庫は 供給 − 採掘 で推移し、枯渇は在庫が 5% を割った年に記録される', (seed) => {
    const h = simulateHistory(reviewWorld(seed));
    const P = h.map.provinces;
    const first = h.snapshots[0];
    for (const s of h.snapshots) for (let i = 0; i < P.length; i++) {
      expect(s.crystalStock[i]).toBeGreaterThanOrEqual(-1e-12);
      // 在庫は初期在庫 + 経過年数分の供給を超えない
      expect(s.crystalStock[i]).toBeLessThanOrEqual(first.crystalStock[i] * (1 + (s.year - first.year + 10) / 3000) + 1e-12);
    }
    for (const e of h.events.filter((x) => x.kind === 'deplete')) {
      const s = h.snapshots.find((x) => x.year === e.year)!;
      const init = h.snapshots[0].crystalStock[e.province];
      expect(s.crystalStock[e.province]).toBeLessThanOrEqual(init * 0.05 * 1.01 + 1e-12);
      const f = e.facts!.find((x) => x.label === '年間採掘量')!;
      expect(f.met).toBe(true);
    }
  });

  // 次の作業 4 周目: 以前は「枯渇の件数が減る」も確かめていたが、マナを増やすと人口・国も増えて採掘が増えるので、件数は世界によって増える
  // （地形モデル 2 の seed b で 30 → 47、版 3 の a で 47 → 59。版 2 の a で減っていたのは偶然）。件数の比較は外し、
  // 相対評価で相殺されないこと（州ごとの初期在庫・年間供給が増え、どの州でも減らない）を絶対量で確かめる
  it('マナ噴出量を増やすと魔石の供給（州ごとの初期在庫）が増える（相対評価で相殺されない）', () => {
    const base = reviewWorld('a');
    const rich = recalibrateWorld(base, { manaOutput: 4 });
    const hb = simulateHistory(base), hr = simulateHistory(rich);
    expect(hb.events.filter((e) => e.kind === 'deplete').length).toBeGreaterThan(0);
    // 年間供給 = 州の結晶化量（history.ts crystalSupply、× CRYSTAL_SOLID。初期在庫はその CRYSTAL_ACCUM_YEARS 年分）。結晶化量はセルごとに比べる
    const cb = base.mana.crystal, cr = rich.mana.crystal;
    const sum = (a: Float32Array) => a.reduce((x, y) => x + y, 0);
    expect(sum(cr)).toBeGreaterThan(sum(cb) * 1.5);
    let lower = 0;
    for (let i = 0; i < cb.length; i++) if (cr[i] < cb[i] * (1 - 1e-6)) lower++;
    expect(lower).toBe(0);
    // 枯渇は相対評価の鉱床フラグではなく絶対量で起きる（豊かな世界でも人口が増えれば枯渇は起きうる）
    expect(hr.events.filter((e) => e.kind === 'deplete').every((e) => e.province >= 0)).toBe(true);
  });
});

import { advanceDeepTime } from '../world';
import { heightToElevation, oceanVolume } from '../elevation';

describe('§4 海の深さを海棚・深海平原・海溝ごとに較正し、地史では水量から海面を決める', () => {
  it.each(REVIEW_SEEDS)('seed=%s: 海の面積加重平均水深は地球（3,682 m）に近く、大陸棚・深海平原・海溝の割合も地球型', (seed) => {
    const w = reviewWorld(seed);
    const g = getGrid();
    let area = 0, sum = 0, shelf = 0, abyss = 0, trench = 0;
    for (let i = 0; i < g.N; i++) {
      const e = w.elevation[i];
      if (e >= 0) continue;
      area += g.area[i];
      sum += -e * g.area[i];
      if (e > -200) shelf += g.area[i];
      else if (e <= -3000 && e > -6000) abyss += g.area[i];
      else if (e <= -6000) trench += g.area[i];
    }
    const mean = sum / area;
    expect(mean).toBeGreaterThan(3400);
    expect(mean).toBeLessThan(4000);
    expect(shelf / area).toBeGreaterThan(0.04);
    expect(shelf / area).toBeLessThan(0.12);
    expect(abyss / area).toBeGreaterThan(0.6);
    expect(trench / area).toBeLessThan(0.04);
  });

  it('地史モードでは高度換算を固定したまま、海水の体積を保って海面を決める（海洋比率は結果として変わる）', () => {
    const w0 = reviewWorld('isekai');
    const w1 = advanceDeepTime(w0);
    const w2 = advanceDeepTime(w1);
    const g = getGrid();
    for (const w of [w1, w2]) {
      expect(w.relief).toEqual(w0.relief);
      expect(w.heightScale).toEqual(w0.heightScale);
      const v = oceanVolume(w.heightNorm, g.area, w.seaLevel, w.relief);
      expect(Math.abs(v / w0.waterVolume - 1)).toBeLessThan(1e-4);
      // 海の水深は固定した換算で計算されている（陸は窪地の補正 §1 で変わるので海だけ比べる）
      for (let i = 0; i < g.N; i++) {
        if (w.elevation[i] >= 0) continue;
        expect(w.elevation[i]).toBeCloseTo(heightToElevation(w.heightNorm[i], w.seaLevel, w.relief), 2);
      }
    }
    // 海洋比率は目標値（70%）に固定されない
    const oceanFrac = (w: typeof w0) => {
      let o = 0;
      for (let i = 0; i < g.N; i++) if (w.elevation[i] < 0) o += g.area[i];
      return o;
    };
    expect(Math.abs(oceanFrac(w0) - 0.7)).toBeLessThan(0.01);
    expect(Math.abs(oceanFrac(w2) - 0.7)).toBeGreaterThan(0.0005);
  });

  it('生成モード（パラメータ変更）は全球の分位点を保ち、地史モードと区別される', () => {
    const w0 = reviewWorld('isekai');
    const r = recalibrateWorld(w0, { oceanFraction: 0.6 });
    const g = getGrid();
    let o = 0;
    for (let i = 0; i < g.N; i++) if (r.elevation[i] < 0) o += g.area[i];
    expect(Math.abs(o - 0.6)).toBeLessThan(0.02);
    expect(r.waterVolume).toBeGreaterThan(0);
    expect(r.waterVolume).not.toBeCloseTo(w0.waterVolume, 0);
  });

  it('地史を進めた後に気温・水分量・マナ量を変えても、海面・高度換算・海水の体積は変わらない', () => {
    const deep = advanceDeepTime(advanceDeepTime(reviewWorld('isekai')));
    expect(deep.calibMode).toBe('volume');
    for (const change of [{ globalTemperature: 22 }, { moisture: 1.4 }, { manaOutput: 2 }]) {
      const r = recalibrateWorld(deep, change);
      expect(r.calibMode).toBe('volume');
      expect(r.seaLevel).toBe(deep.seaLevel);
      expect(r.waterVolume).toBe(deep.waterVolume);
      expect(r.relief).toEqual(deep.relief);
      expect(r.heightScale).toEqual(deep.heightScale);
      for (let i = 0; i < r.heightNorm.length; i += 37) expect(r.heightNorm[i]).toBe(deep.heightNorm[i]);
    }
    // 気温を変えれば氷床と気候は変わる
    const warm = recalibrateWorld(deep, { globalTemperature: 22 });
    expect(warm.iceLatitude).not.toBe(deep.iceLatitude);
  });

  it('地史モードで海の広さを指定すると、高度換算は地史の値のまま、海面と保存量だけが変わる', () => {
    const deep = advanceDeepTime(reviewWorld('isekai'));
    const r = recalibrateWorld(deep, { oceanFraction: 0.6 });
    expect(r.calibMode).toBe('volume');
    expect(r.relief).toEqual(deep.relief);
    expect(r.heightScale).toEqual(deep.heightScale);
    expect(r.waterVolume).toBeLessThan(deep.waterVolume);
    // その後の地史は新しい保存量で進む
    const next = advanceDeepTime(r);
    expect(Math.abs(next.waterVolume - r.waterVolume) / r.waterVolume).toBeLessThan(1e-9);
  });

  it('生成モードで気温だけを変えても、海面と高度換算は変わらない', () => {
    const w0 = reviewWorld('isekai');
    const r = recalibrateWorld(w0, { globalTemperature: 20 });
    expect(r.calibMode).toBe('quantile');
    expect(r.seaLevel).toBe(w0.seaLevel);
    expect(r.relief).toEqual(w0.relief);
  });
});

import { ConvergentRole } from '../plates';
import { manaSourceParts } from '../mana';

describe('§5 沈み込む側・上盤・大陸衝突を境界の対ごとに決め、地形・鉱床・マナで共有する', () => {
  it.each(REVIEW_SEEDS)('seed=%s: 境界の両側で種別と役割が全対で対応し、沈み込む側はプレート対ごとに 1 つ', (seed) => {
    const w = reviewWorld(seed);
    const b = w.boundary;
    let mutual = 0;
    for (let i = 0; i < b.type.length; i++) {
      if (b.otherCell[i] >= 0) expect(w.plateId[b.otherCell[i]]).toBe(b.otherPlate[i]); // 三重点でも相手のセルとプレートは同じ対
      if (b.type[i] === 0) continue;
      const oc = b.otherCell[i];
      // 同じ境界辺（互いを相手に選んだ組）は、種別・役割が両側で必ず対応する
      if (b.otherCell[oc] === i) {
        mutual++;
        expect(b.type[oc]).toBe(b.type[i]);
        expect(b.pairIndex[oc]).toBe(b.pairIndex[i]);
        const r = b.role[i], ro = b.role[oc];
        if (r === ConvergentRole.Overriding) expect(ro).toBe(ConvergentRole.Subducting);
        if (r === ConvergentRole.Subducting) expect(ro).toBe(ConvergentRole.Overriding);
        if (r === ConvergentRole.Collision) expect(ro).toBe(ConvergentRole.Collision);
      }
      // 沈み込む側はプレート対のレコードで決まり、同じ対のどの区間でも同じプレート
      if (b.role[i] === ConvergentRole.Subducting) expect(w.plateId[i]).toBe(b.pairs[b.pairIndex[i]].subducting);
      if (b.role[i] === ConvergentRole.Overriding) expect(w.plateId[i]).not.toBe(b.pairs[b.pairIndex[i]].subducting);
    }
    expect(mutual).toBeGreaterThan(100);
    for (let i = 0; i < b.type.length; i++) {
      const r = b.nearest[i] >= 0 ? b.role[b.nearest[i]] : 0;
      if (r === ConvergentRole.Overriding) expect(b.signedKm[i]).toBeGreaterThanOrEqual(0);
      else if (r === ConvergentRole.Subducting) expect(b.signedKm[i]).toBeLessThanOrEqual(0);
      else expect(b.signedKm[i]).toBe(0);
    }
  });

  it.each(REVIEW_SEEDS)('seed=%s: 斑岩銅鉱床とマナの火山弧は上盤側だけ、衝突圧のマナは大陸衝突帯だけ', (seed) => {
    const w = reviewWorld(seed);
    const b = w.boundary;
    let arcCells = 0;
    for (let i = 0; i < b.type.length; i++) {
      const near = b.nearest[i] >= 0 ? b.nearest[i] : i;
      const parts = manaSourceParts(w, i, w.mana.hotspots);
      if (parts.arc > 0) {
        arcCells++;
        expect(b.role[near]).toBe(ConvergentRole.Overriding);
      }
      if (parts.collision > 0) expect(b.role[near]).toBe(ConvergentRole.Collision);
      if (w.resources.copper[i] > 0) expect(b.role[near]).toBe(ConvergentRole.Overriding);
    }
    expect(arcCells).toBeGreaterThan(0);
  });
});

import { runoffMm } from '../hydrology';

describe('第2ラウンド 1: マナの流出割合は水文と同じ面積で換算する', () => {
  it.each(REVIEW_SEEDS)('seed=%s: 上流のない源流セルでは、流出割合 = 流出高 × 乾燥地の損失 / 降水（緯度・セル面積によらない）', (seed) => {
    const w = reviewWorld(seed);
    const g = getGrid();
    const h = w.hydrology;
    const hasUp = new Uint8Array(g.N);
    for (const i of h.order) if (h.flowTo[i] >= 0) hasUp[h.flowTo[i]] = 1;
    let n = 0;
    const byLat: number[][] = [[], []];
    for (const i of h.order) {
      if (hasUp[i] || h.basinOf[i] >= 0 || w.ice[i] > 50 || h.flowTo[i] < 0) continue;
      const P = w.climate.precipitation[i], T = w.climate.temperature[i];
      if (P < 50) continue;
      const pet = Math.max(60, 30 * T + 420);
      const deficit = Math.max(0, pet - P);
      const trans = deficit > 0 ? 1 - 0.04 * (deficit / pet) : 1;
      const expected = Math.min(1, (runoffMm(P, T) * trans) / P);
      expect(w.mana.outFrac[i]).toBeCloseTo(expected, 4);
      const lat = Math.abs(g.rowLat[Math.floor(i / g.W)]);
      byLat[lat < 0.6 ? 0 : 1].push(w.mana.outFrac[i]);
      n++;
    }
    expect(n).toBeGreaterThan(100);
    // 修正前は降水を約 2 万倍に数えていたため、流出割合がほぼ 0 だった
    const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
    expect(mean(byLat[0])).toBeGreaterThan(0.05);
    expect(mean(byLat[1])).toBeGreaterThan(0.05);
  });

  it.each(REVIEW_SEEDS)('seed=%s: 結晶化の原因別量の合計が魔石量に一致する', (seed) => {
    const w = reviewWorld(seed);
    const by = w.mana.crystalBy;
    for (let i = 0; i < w.mana.crystal.length; i++) {
      const sum = by.lake[i] + by.terminal[i] + by.evaporite[i] + by.delta[i];
      expect(Math.abs(sum - w.mana.crystal[i])).toBeLessThanOrEqual(1e-5 * Math.max(1e-12, w.mana.crystal[i]) + 1e-20);
    }
  });
});

import { summerDryShape } from '../climate';
import { Koppen as K2 } from '../../types/world';

/**
 * 第2ラウンド 8: 季節降水の推定を、推定式と独立なデータで検証する。
 * 観測所の月降水（平年値の概略）から、12 か月の値を使う Köppen–Geiger（Peel ら 2007）の参照分類器で正解を求め、
 * 分類器に「年降水・夏半年の割合・気温」だけを渡した結果と比べる（このアプリの 10 区分にまとめて比較）。
 */
const STATIONS: { name: string; south?: boolean; t: number; tw: number; tc: number; rain: number[] }[] = [
  { name: 'ロンドン', t: 11.3, tw: 18.7, tc: 5.2, rain: [55, 41, 42, 44, 49, 45, 45, 50, 49, 69, 59, 55] },
  { name: 'パリ', t: 12.5, tw: 20.5, tc: 5.0, rain: [51, 41, 48, 52, 63, 50, 62, 53, 48, 62, 51, 58] },
  { name: 'ローマ', t: 15.5, tw: 24.5, tc: 7.5, rain: [67, 73, 58, 81, 53, 34, 19, 37, 73, 113, 115, 81] },
  { name: 'ロサンゼルス', t: 18.6, tw: 24.0, tc: 14.5, rain: [79, 97, 62, 23, 7, 2, 0.5, 2, 6, 15, 26, 59] },
  { name: 'シアトル', t: 11.5, tw: 19.5, tc: 5.5, rain: [140, 89, 93, 68, 48, 39, 17, 22, 38, 88, 153, 138] },
  { name: 'アテネ', t: 18.5, tw: 28.0, tc: 10.0, rain: [57, 47, 41, 30, 23, 10, 6, 7, 15, 53, 69, 71] },
  { name: '東京', t: 15.8, tw: 27.0, tc: 5.4, rain: [52, 56, 118, 125, 138, 168, 154, 168, 210, 198, 93, 51] },
  { name: 'シンガポール', t: 27.5, tw: 28.3, tc: 26.5, rain: [234, 114, 176, 154, 171, 162, 158, 176, 169, 194, 256, 288] },
  { name: 'マイアミ', t: 25.0, tw: 29.0, tc: 20.0, rain: [47, 53, 63, 78, 154, 240, 148, 201, 224, 164, 72, 51] },
  { name: 'ダーウィン', south: true, t: 27.6, tw: 30.0, tc: 25.0, rain: [427, 374, 317, 100, 21, 2, 1, 5, 15, 70, 142, 248] },
  { name: 'カイロ', t: 22.5, tw: 28.5, tc: 14.0, rain: [5, 4, 4, 1, 0.5, 0, 0, 0, 0, 1, 3, 6] },
  { name: 'モスクワ', t: 5.8, tw: 19.0, tc: -6.5, rain: [52, 41, 35, 37, 49, 80, 85, 82, 68, 71, 55, 52] },
];

function referenceKoppen(s: (typeof STATIONS)[number]): K2 {
  const P = s.rain.reduce((a, b) => a + b, 0);
  const summerIdx = s.south ? [9, 10, 11, 0, 1, 2] : [3, 4, 5, 6, 7, 8];
  const S = summerIdx.map((i) => s.rain[i]);
  const Wn = s.rain.filter((_, i) => !summerIdx.includes(i));
  const sumS = S.reduce((a, b) => a + b, 0);
  if (s.tw < 0) return K2.EF;
  if (s.tw < 10) return K2.ET;
  const pth = 20 * s.t + (sumS >= 0.7 * P ? 280 : P - sumS >= 0.7 * P ? 0 : 140);
  if (P < pth) return P < pth / 2 ? K2.BW : K2.BS;
  if (s.tc >= 18) return Math.min(...s.rain) >= 60 ? K2.Af : K2.Aw; // Am・As は Aw にまとめる
  if (s.tc >= -3) {
    if (Math.min(...S) < 40 && Math.min(...S) < Math.max(...Wn) / 3) return K2.Cs;
    return s.tw >= 22 ? K2.Cfa : K2.Cfb; // Cw は Cf にまとめる
  }
  return K2.D;
}

describe('第2ラウンド 8: 季節降水の推定を、推定式と独立な観測所データで検証する', () => {
  it.each(STATIONS.map((s) => [s.name, s] as const))('%s: 年降水と夏半年の割合だけから、12 か月の値による分類と同じ区分になる', (_n, s) => {
    const P = s.rain.reduce((a, b) => a + b, 0);
    const summerIdx = s.south ? [9, 10, 11, 0, 1, 2] : [3, 4, 5, 6, 7, 8];
    const sf = summerIdx.reduce((a, i) => a + s.rain[i], 0) / P;
    expect(classifyKoppen(s.t, s.tw, s.tc, P, sf, s.south ? -20 : 40, false)).toBe(referenceKoppen(s));
  });

  it('参照分類器は既知の区分を返す（データの確認）', () => {
    const want: Record<string, K2> = { ロンドン: K2.Cfb, ローマ: K2.Cs, シアトル: K2.Cs, 東京: K2.Cfa, シンガポール: K2.Af, ダーウィン: K2.Aw, カイロ: K2.BW, モスクワ: K2.D };
    for (const s of STATIONS) if (want[s.name] !== undefined) expect(referenceKoppen(s)).toBe(want[s.name]);
  });

  it('単調性と境界条件: 夏の割合が増えるほど夏の最少月は増え冬の最多月は減る。地中海性は夏の割合 0.47 未満でしか起きない', () => {
    let prev = { dS: -1, wW: Infinity };
    for (let sf = 0.08; sf <= 0.92; sf += 0.01) {
      const m = monthlyRain(800, sf);
      expect(m.driestSummer).toBeGreaterThan(prev.dS);
      expect(m.wettestWinter).toBeLessThan(prev.wW);
      expect(m.driest).toBeLessThanOrEqual(800 / 12);
      prev = { dS: m.driestSummer, wW: m.wettestWinter };
      // 年降水がいくら少なくても、夏の割合が 0.47 以上なら Cs にならない（乾燥気候にならない範囲で）
      if (sf >= 0.47) expect(classifyKoppen(12, 20, 4, 20 * 12 + 300, sf, 40, false)).not.toBe(K2.Cs);
    }
    expect(summerDryShape(0.3)).toBeCloseTo(0.4, 6);
    expect(summerDryShape(0.5)).toBeCloseTo(0.9, 6);
    // 乾燥限界は気温に単調、季節配分で 280 / 140 / 0 の 3 段
    expect(aridityThreshold(20, 0.8) - aridityThreshold(20, 0.5)).toBe(140);
    expect(aridityThreshold(20, 0.5) - aridityThreshold(20, 0.2)).toBe(140);
    expect(aridityThreshold(21, 0.5)).toBeGreaterThan(aridityThreshold(20, 0.5));
  });
});

import { sphereBlur } from '../sphere';
import { explainCell } from '../explain';

describe('第2ラウンド 9: 降水の計算の診断値を保存し、説明では推定と計算値を分ける', () => {
  it.each(REVIEW_SEEDS)('seed=%s: 保存した規格化前の降水と倍率から、年降水を再現できる', (seed) => {
    const w = reviewWorld(seed);
    const d = w.climate.diag;
    const g = getGrid();
    const raw = Float32Array.from(d.precipModel, (v) => v * d.precipScale);
    const p = sphereBlur(raw, g, 1, 1);
    let mean = 0;
    for (let i = 0; i < g.N; i++) {
      expect(Math.abs(p[i] - w.climate.precipitation[i])).toBeLessThanOrEqual(1e-3 * Math.max(1, w.climate.precipitation[i]));
      mean += raw[i] * g.area[i];
    }
    expect(mean).toBeCloseTo(1000 * w.params.moisture, 0);
    for (let i = 0; i < g.N; i++) {
      if (w.elevation[i] < 0) continue;
      expect(d.rate[i]).toBeGreaterThan(0);
      expect(d.rate[i]).toBeLessThanOrEqual(0.85 + 1e-6);
      expect(d.coldStable[i]).toBeGreaterThanOrEqual(0);
      expect(d.coldStable[i]).toBeLessThanOrEqual(1);
      // 陸の降水 = 水蒸気 × 降水率 + 飽和超過（反復の平均どうしの積なので近似で一致）
      expect(d.precipModel[i]).toBeGreaterThanOrEqual(d.excess[i] - 1e-6);
    }
  });

  it('寒流で安定した陸セルがあり、その降水率は同緯度の平均より低い', () => {
    const w = reviewWorld('isekai');
    const g = getGrid();
    const d = w.climate.diag;
    let cold = 0, coldRate = 0, other = 0, otherRate = 0;
    for (let i = 0; i < g.N; i++) {
      if (w.elevation[i] < 0) continue;
      const lat = Math.abs(g.rowLat[Math.floor(i / g.W)] * 180 / Math.PI);
      if (lat < 15 || lat > 35) continue;
      if (d.coldStable[i] > 0.5) { cold++; coldRate += d.rate[i]; } else { other++; otherRate += d.rate[i]; }
    }
    expect(cold).toBeGreaterThan(0);
    expect(coldRate / cold).toBeLessThan(otherRate / other);
  });

  it('地点の説明は、風上をたどった解釈に「推定」と付け、計算値を別に示す', () => {
    const w = reviewWorld('isekai');
    const g = getGrid();
    let i = 0;
    while (w.elevation[i] < 0 || w.ice[i] > 50) i += 97;
    const rain = explainCell(w, i % g.N).find((x) => x.topic === '降水')!;
    expect(rain.reasons.some((r) => r.cause.startsWith('計算値: 風上から届く水蒸気'))).toBe(true);
    for (const r of rain.reasons) if (!r.cause.startsWith('計算値')) expect(r.effect).toContain('推定');
  });
});

import { balanceSalt, saltCapacity, SALT_PER_CAPITA } from '../salt';
import { SALT_SHORT } from '../history';

describe('第2ラウンド 10: 塩の産地 → 消費 → 交易路での輸送 → 輸入後の不足量 → 外交の動機', () => {
  it.each(['isekai', 'a', 'e'])('seed=%s: 塩の収支が閉じ、交易路で運んだ量は送り出した量と一致する', (seed) => {
    const h = simulateHistory(reviewWorld(seed));
    for (const ep of h.trade) {
      const s = ep.salt;
      let imp = 0, exp = 0;
      for (let i = 0; i < s.prod.length; i++) {
        imp += s.imported[i];
        exp += s.exported[i];
        // 不足量 = 需要 − 自給 − 輸入（≥ 0）
        expect(s.deficit[i]).toBeCloseTo(Math.max(0, s.demand[i] - s.prod[i] - s.imported[i]), 6);
        // 送り出せるのは余剰だけ
        expect(s.exported[i]).toBeLessThanOrEqual(Math.max(0, s.prod[i] - s.demand[i]) + 1e-6);
        if (s.imported[i] > 0) {
          // 経路は産地から始まりこの州で終わる、隣接した州の列
          const r = s.route.get(i)!;
          expect(r[0]).toBe(s.source[i]);
          expect(r[r.length - 1]).toBe(i);
          for (let k = 1; k < r.length; k++) expect(h.map.provinces[r[k - 1]].links.some((l) => l.to === r[k])).toBe(true);
        }
      }
      expect(Math.abs(imp - exp)).toBeLessThanOrEqual(1e-6 * Math.max(1, imp));
    }
  });

  it('同じ地形と人口で交易路の有無だけを変えると、交易路がないほうが不足量が多い（純粋関数で比較）', () => {
    const h = simulateHistory(reviewWorld('isekai'));
    const cap = saltCapacity(h.world, h.map.provinces);
    const snap = h.snapshots[h.snapshots.length - 1];
    const pop = snap.population;
    const on = balanceSalt(h.map.provinces, cap, pop, true);
    const off = balanceSalt(h.map.provinces, cap, pop, false);
    let dOn = 0, dOff = 0, flipped = 0;
    for (let i = 0; i < pop.length; i++) {
      expect(off.imported[i]).toBe(0);
      expect(off.deficit[i]).toBeGreaterThanOrEqual(on.deficit[i] - 1e-9);
      expect(on.prod[i]).toBe(off.prod[i]);
      expect(on.demand[i]).toBeCloseTo(pop[i] * SALT_PER_CAPITA, 6);
      dOn += on.deficit[i];
      dOff += off.deficit[i];
      const r = (b: typeof on) => (b.demand[i] > 0 ? b.deficit[i] / b.demand[i] : 0);
      if (r(off) >= SALT_SHORT && r(on) < SALT_SHORT) flipped++;
    }
    expect(dOff).toBeGreaterThan(dOn * 1.5);
    // 交易路で不足が解消され、動機の閾値を下回る州がある
    expect(flipped).toBeGreaterThan(10);
  });

  it('歴史の中で交易路の有無だけを変えると、最初の交易の更新で不足量が変わり、塩を求める動機が増える', () => {
    const w = reviewWorld('isekai');
    const on = simulateHistory(w);
    const off = simulateHistory(w, { saltTrade: false });
    // 塩は動機を通してしか歴史に効かないので、最初の更新では人口と生産が同じで、不足量だけが違う
    const a = on.trade[0].salt, b = off.trade[0].salt;
    let dA = 0, dB = 0;
    for (let i = 0; i < a.prod.length; i++) {
      expect(b.prod[i]).toBe(a.prod[i]);
      expect(b.demand[i]).toBe(a.demand[i]);
      dA += a.deficit[i];
      dB += b.deficit[i];
    }
    expect(dB).toBeGreaterThan(dA);
    const saltWars = (h: typeof on) => h.events.filter((e) => e.kind === 'war' && e.evidence!.some((m) => m.facts.some((f) => f.label.startsWith('輸入後の不足率')))).length;
    expect(saltWars(off)).toBeGreaterThan(saltWars(on) * 3);
  });

  it.each(['isekai', 'a', 'e'])('seed=%s: 塩を求める戦争の根拠は、その時点の塩の収支と所有から再計算できる', (seed) => {
    const h = simulateHistory(reviewWorld(seed));
    let n = 0;
    for (const e of h.events.filter((x) => x.kind === 'war')) {
      const m = e.evidence!.find((x) => x.facts.some((f) => f.label.startsWith('輸入後の不足率')));
      if (!m) continue;
      n++;
      const val = (l: string) => m.facts.find((f) => f.label.startsWith(l))!.value;
      expect(val('輸入後の不足率')).toBeGreaterThanOrEqual(SALT_SHORT);
      // 不足率 = 州ごとの輸入後の不足量の合計 / 需要（余った州の塩は交易路を通らなければ使えない）
      expect(val('輸入後の不足率')).toBeCloseTo(val('輸入後の不足量') / val('国の塩の需要'), 9);
      expect(val('輸入後の不足量')).toBeGreaterThanOrEqual(val('国の塩の需要') - val('国内の生産') - val('交易路での輸入') - 1e-6);
      expect(val('相手の州の塩の余剰')).toBeGreaterThan(0);
    }
    expect(n).toBeGreaterThan(0);
  });
});
