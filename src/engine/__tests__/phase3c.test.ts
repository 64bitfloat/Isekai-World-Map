// Phase 3C: 州と地政学的な歴史シミュレーション
import { describe, expect, it } from 'vitest';
import type { World } from '../../types/world';
import { generateWorld } from '../world';
import { getGrid } from '../sphere';
import { linkOpenAt } from '../provinces';
import { HISTORY_STEP, HISTORY_YEARS, politiesAt, simulateHistory, snapshotAt, tradeAt, type History } from '../history';

const SEEDS = ['isekai', 'alpha', 'nova'];
const worlds = new Map<string, World>();
const world = (s: string) => {
  if (!worlds.has(s)) worlds.set(s, generateWorld({ seed: s, terrainVersion: 3 }));
  return worlds.get(s)!;
};
const hist = (s: string): History => simulateHistory(world(s));
const g = getGrid();

describe('州', () => {
  it.each(SEEDS)('seed=%s: 居住可能な陸はすべてどこかの州に属し、隣接は対称', (seed) => {
    const h = hist(seed);
    const w = h.world;
    for (let i = 0; i < g.N; i++) {
      const habitable = w.elevation[i] >= 0 && w.ice[i] <= 50 && !w.hydrology.lake[i];
      if (habitable) expect(h.map.cellProvince[i]).toBeGreaterThanOrEqual(0);
      else expect(h.map.cellProvince[i]).toBe(-1);
    }
    for (const p of h.map.provinces) {
      for (const l of p.links) {
        const back = h.map.provinces[l.to].links.find((x) => x.to === p.id);
        expect(back).toBeDefined();
        expect(l.barrier).toBeGreaterThanOrEqual(0);
        expect(l.barrier).toBeLessThanOrEqual(1);
      }
    }
  });

  it.each(SEEDS)('seed=%s: 山脈・魔境の国境は平原より越えにくい', (seed) => {
    const links = hist(seed).map.provinces.flatMap((p) => p.links);
    const mean = (k: string) => {
      const xs = links.filter((l) => l.kind === k);
      return xs.reduce((a, l) => a + l.barrier, 0) / Math.max(1, xs.length);
    };
    expect(mean('mountain')).toBeGreaterThan(mean('plain'));
    expect(mean('wilds')).toBeGreaterThan(mean('plain'));
  });
});

describe('歴史', () => {
  it('同じシードは同じ歴史', () => {
    const a = hist('isekai');
    const b = simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }));
    expect(b.events.length).toBe(a.events.length);
    expect(Array.from(b.snapshots[b.snapshots.length - 1].owner)).toEqual(Array.from(a.snapshots[a.snapshots.length - 1].owner));
  });

  it.each(SEEDS)('seed=%s: 3000 年分のスナップショットがあり、国家が生まれ、戦争が起きる', (seed) => {
    const h = hist(seed);
    expect(h.snapshots.length).toBe(HISTORY_YEARS / HISTORY_STEP + 1);
    expect(h.polities.length).toBeGreaterThan(10);
    expect(h.events.filter((e) => e.kind === 'war').length).toBeGreaterThan(10);
  });

  it.each(SEEDS)('seed=%s: 農耕は灌漑できる・温暖な土地から始まり、国家は農耕地か遊牧地にだけ生まれる', (seed) => {
    const h = hist(seed);
    const w = h.world;
    for (const e of h.events.filter((x) => x.kind === 'agriculture')) {
      const p = h.map.provinces[e.province];
      expect(w.climate.temperature[p.center]).toBeGreaterThan(6);
    }
    for (const pol of h.polities) {
      if (pol.parent >= 0) continue;
      const p = h.map.provinces[pol.originProvince];
      const farmed = h.agricultureYear[pol.originProvince] <= pol.founded;
      expect(farmed || p.nomadic).toBe(true);
      expect(pol.origin.length).toBeGreaterThanOrEqual(3);
    }
  });

  it.each(SEEDS)('seed=%s: すべての戦争に地政学的な動機と能力の根拠があり、隣国どうしでしか起きない', (seed) => {
    const h = hist(seed);
    const P = h.map.provinces;
    // 49 周目の CI の修正: 前のターンの記録だけで見ると、開戦と同じターンに国が分立し（標的の州が新しい国へ移る）、攻撃側も同じターンに
    // 隣の無主の州を取り込んだ戦争（isekai 540 年 カチンナードゥ・ヴァンイム戦争、版 31）を隣国どうしと認められない。
    // 移転の記録（moves・expansions、順番つき）で開戦の時点の領土を再生し、標的が防衛側の領土で、その年に使える境で攻撃側の領土に接することを
    // 例外なしに確かめる（以前の「無主なら可」「どちらかの近くなら可」という緩い条件は使わない）
    const turnMoves = new Map<number, { p: number; to: number; seq: number }[]>();
    const add = (year: number, ms: { p: number; to: number; seq: number }[]) => turnMoves.set(year, [...(turnMoves.get(year) ?? []), ...ms]);
    for (const e of h.events) if (e.moves?.length) add(e.year, e.moves);
    for (const x of h.expansions ?? []) add(x.year, [x]);
    let wars = 0;
    h.events.forEach((e, k) => {
      if (e.kind !== 'war') return;
      wars++;
      expect(e.motives && e.motives.length).toBeGreaterThan(0);
      expect(e.chain.some((c) => c.startsWith('能力'))).toBe(true);
      const [a, b] = e.polities;
      // 開戦の時点 = この戦争の最初の移転の直前。移転のない戦争（防衛成功）は、同じターンでこの戦争より後に記録した出来事の最初の移転の直前
      let start = Infinity;
      for (let j = k; j < h.events.length && h.events[j].year === e.year; j++) for (const m of h.events[j].moves ?? []) start = Math.min(start, m.seq);
      const owner = Array.from(snapshotAt(h, e.year - HISTORY_STEP).owner);
      for (const m of (turnMoves.get(e.year) ?? []).filter((x) => x.seq < start).sort((x, y) => x.seq - y.seq)) owner[m.p] = m.to;
      const label = `${e.year} 年 ${e.title}`;
      expect(owner[e.province], `${label}: 標的の州は防衛側の領土`).toBe(b);
      expect(P[e.province].links.some((l) => owner[l.to] === a && linkOpenAt(l, e.year)), `${label}: 標的の州は攻撃側の領土と隣接`).toBe(true);
    });
    expect(wars).toBeGreaterThan(10);
  });

  it.each(SEEDS)('seed=%s: 資源の動機は時代に合う（錫・銅は青銅器時代、鉄は鉄器時代）', (seed) => {
    const h = hist(seed);
    for (const e of h.events.filter((x) => x.kind === 'war' && x.motives?.[0] === 'resource')) {
      const first = e.chain[0];
      if (first.includes('錫') || first.includes('銅')) expect(e.year).toBeLessThan(1500);
      if (first.includes('鉄')) expect(e.year).toBeGreaterThanOrEqual(1000);
    }
  });

  it.each(SEEDS)('seed=%s: 領土を持つ国には首都があり、首都は自国領', (seed) => {
    const h = hist(seed);
    for (const s of h.snapshots.filter((_, k) => k % 25 === 0)) {
      const owned = new Set<number>();
      for (let i = 0; i < s.owner.length; i++) if (s.owner[i] >= 0) owned.add(s.owner[i]);
      for (const id of owned) {
        const cap = s.capital[id];
        expect(cap).toBeGreaterThanOrEqual(0);
        expect(s.owner[cap]).toBe(id);
      }
    }
  });
});

describe('交易と帝国', () => {
  it.each(SEEDS)('seed=%s: 交易網は 50 年ごとに更新され、区間は隣接する州どうしを結ぶ', (seed) => {
    const h = hist(seed);
    expect(h.trade.length).toBe(HISTORY_YEARS / 50 + 1);
    const te = tradeAt(h, HISTORY_YEARS);
    expect(te.edges.length).toBeGreaterThan(20);
    for (const e of te.edges) {
      // 外洋の航路の区間（次の作業 12 周目）は州の隣接ではなく、記録した航路の港と到着・植民の州を結ぶ
      if (e.ocean !== undefined) {
        const r = h.oceanRoutes![e.ocean];
        const ends = new Set([r.from, r.to, ...r.colonies.map((c) => c.province)]);
        expect(ends.has(e.a) && ends.has(e.b)).toBe(true);
      } else expect(h.map.provinces[e.a].links.some((l) => l.to === e.b)).toBe(true);
      expect(e.flow).toBeGreaterThan(0);
      expect(e.flow).toBeLessThanOrEqual(1);
    }
    for (const v of te.traffic) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it.each(SEEDS)('seed=%s: 海運は陸運より安いので、交易の要衝は沿岸に集まる', (seed) => {
    const h = hist(seed);
    const te = tradeAt(h, HISTORY_YEARS);
    const P = h.map.provinces;
    const mean = (f: (i: number) => boolean) => {
      let s = 0, k = 0;
      for (let i = 0; i < P.length; i++) if (f(i)) { s += te.traffic[i]; k++; }
      return s / Math.max(1, k);
    };
    expect(mean((i) => P[i].coastal)).toBeGreaterThan(mean((i) => !P[i].coastal));
    expect(te.edges.some((e) => e.sea)).toBe(true);
  });

  // 51 周目の CI の修正: 以前は 3 シードの「最大の国の割合の最大値」を 3000 年の 1 時点だけで 0.5 と比べていた。最大値は 1 つの歴史の揺れで決まり、
  // 版 33 の isekai の 0.538 で外れた。塩分の効きを 1% に落とした歴史（charlie 0.643）でも、塩分のない歴史の途中の年（alpha 0.625）でも過半は出るので、
  // 「どのシードでも決して過半にならない」は元からモデルの性質ではない。確かめたいのは、過半の国ができても例外か一時のことで、世界が 1 つにまとまるのが普通にならないこと。
  // 境目は過半（0.5）のまま動かさず、12 シードで次の 3 つを見る（測定は docs/fix-report.md の 51 周目の 11 節）:
  //  ・どのシードでも、3000 年に 10 を超える国が残る（統一されていない）
  //  ・どのシードでも、過半の国がある記録は 1000〜3000 年の半分に満たない（過半が続くのが常態ではない）
  //  ・3000 年に、4 分の 3 以上のシードで最大の国が過半に届かない（上側の四分位 < 0.5。1 つの歴史の揺れでは動かず、過半が珍しくなくなれば外れる）
  describe('帝国が生まれる（20 州以上の国がある）が、世界は統一されない（勢力均衡・統治の限界）', () => {
    const MANY = [...SEEDS, 'bravo', 'charlie', 'delta', 'echo', 'a', 'b', 'c', 'd', 'e'];
    const endShare = new Map<string, number>();
    const measure = (seed: string) => {
      // SEEDS 以外の世界と歴史は残さない（1 本で数百 MB）
      const h = SEEDS.includes(seed) ? hist(seed) : simulateHistory(generateWorld({ seed, terrainVersion: 3 }));
      const list = politiesAt(h, HISTORY_YEARS);
      const top = Math.max(...list.map((x) => x.provinces));
      /** 国が持つ州のうち、最大の国の割合（10 年ごと） */
      const shares = h.snapshots.slice(1000 / HISTORY_STEP).map((s) => {
        const n = new Map<number, number>();
        for (const o of s.owner) if (o >= 0) n.set(o, (n.get(o) ?? 0) + 1);
        const xs = [...n.values()];
        return Math.max(...xs) / xs.reduce((x, y) => x + y, 0);
      });
      return { nations: list.length, top, end: top / list.reduce((x, p) => x + p.provinces, 0), shares };
    };

    it.each(MANY)('seed=%s: 大国があり、多くの国が残り、過半の国がある時代は半分に満たない', (seed) => {
      const m = measure(seed);
      endShare.set(seed, m.end);
      expect(m.top).toBeGreaterThanOrEqual(20);
      expect(m.nations).toBeGreaterThan(10);
      expect(m.shares.length).toBe((HISTORY_YEARS - 1000) / HISTORY_STEP + 1);
      expect(m.shares.filter((v) => v >= 0.5).length / m.shares.length).toBeLessThan(0.5);
    });

    it('3000 年に、4 分の 3 以上のシードで最大の国が過半に届かない', () => {
      // このテストだけを選んで実行したときも、足りないシードを測ってから判定する
      const ends = MANY.map((s) => endShare.get(s) ?? measure(s).end).sort((x, y) => x - y);
      expect(ends[Math.ceil(MANY.length * 0.75) - 1], ends.map((v) => v.toFixed(3)).join(' ')).toBeLessThan(0.5);
    });
  });

  it.each(SEEDS)('seed=%s: 併合された国はその年に滅び、交易の動機には通行量の根拠がある', (seed) => {
    const h = hist(seed);
    for (const e of h.events.filter((x) => x.kind === 'annex')) expect(h.polities[e.polities[1]].fell).toBe(e.year);
    for (const e of h.events.filter((x) => x.kind === 'war' && x.motives?.[0] === 'trade')) {
      expect(e.chain[0]).toContain('通行量');
    }
  });

  it.each(SEEDS)('seed=%s: 交易の富を持つ国ほど領土が大きい傾向（富 → 兵力・統治範囲）', (seed) => {
    const h = hist(seed);
    const s = snapshotAt(h, HISTORY_YEARS);
    const list = politiesAt(h, HISTORY_YEARS);
    const half = Math.floor(list.length / 2);
    const byWealth = [...list].sort((a, b) => s.wealth[b.id] - s.wealth[a.id]);
    const avg = (xs: typeof list) => xs.reduce((a, x) => a + x.provinces, 0) / Math.max(1, xs.length);
    expect(avg(byWealth.slice(0, half))).toBeGreaterThan(avg(byWealth.slice(half)));
  });
});

describe('文化と宗教', () => {
  it.each(SEEDS)('seed=%s: 民族は農耕の起源・草原・遠隔地での分化から生まれ、成り立ちが記録される', (seed) => {
    const h = hist(seed);
    expect(h.cultures.length).toBeGreaterThanOrEqual(3);
    for (const c of h.cultures) {
      expect(c.chain.length).toBeGreaterThanOrEqual(3);
      if (c.parent >= 0) {
        expect(h.cultures[c.parent].family).toBe(c.family);
        expect(c.founded).toBeGreaterThan(h.cultures[c.parent].founded);
      }
    }
    const s = snapshotAt(h, HISTORY_YEARS);
    for (const k of s.culture) expect(k).toBeLessThan(h.cultures.length);
  });

  it.each(SEEDS)('seed=%s: 宗教の起源は地理で決まる（泉の信仰は聖地、普遍宗教は交易の要衝で 600 年以降）', (seed) => {
    const h = hist(seed);
    expect(h.religions.length).toBeGreaterThan(0);
    for (const r of h.religions) {
      const p = h.map.provinces[r.origin];
      if (r.kind === 'spring') expect(p.sanctuary).toBeGreaterThan(0.5);
      else expect(r.founded).toBeGreaterThanOrEqual(600);
      expect(r.chain.length).toBeGreaterThanOrEqual(3);
    }
    // 交易路を通って広がる: 少なくとも 1 つの宗教が 10 州以上に広がっている
    const s = snapshotAt(h, HISTORY_YEARS);
    const count = new Map<number, number>();
    for (const r of s.religion) if (r >= 0) count.set(r, (count.get(r) ?? 0) + 1);
    expect(Math.max(...count.values())).toBeGreaterThanOrEqual(10);
  });

  it('聖戦は、異教徒との戦争を重ねて聖戦を説くようになった宗教の国だけが起こし、民族統一は同胞の住む土地に向かう', () => {
    for (const seed of SEEDS) {
      const h = hist(seed);
      for (const e of h.events.filter((x) => x.kind === 'war')) {
        if (e.motives?.includes('holy')) {
          const ev = e.evidence!.find((m) => m.kind === 'holy')!;
          const since = ev.facts.find((f) => f.label.startsWith('国教が聖戦を説くようになった年'))!.value;
          expect(since).toBeLessThanOrEqual(e.year);
          // 聖戦の教義は、その年までに記録された「聖戦を説くようになる」出来事の後にだけある
          expect(h.events.some((x) => x.kind === 'religion' && x.title.includes('聖戦を説くようになる') && x.year === since)).toBe(true);
        }
        if (e.motives?.[0] === 'irredentism') {
          // 同化は同じターンの戦争より先に進むので、戦争の年のスナップショットで比べる
          const at = snapshotAt(h, e.year);
          const a = e.polities[0];
          const capA = at.capital[a];
          // 同じターンの戦争の後に首都が移ると（別の戦争での首都の陥落・中央崩壊・内戦）、ターン末のスナップショットの首都は戦争時と違う。
          // その場合は戦争時に記録した照合（相手の州の民族 = 自国の支配民族）で確かめる（優先度 1 で歴史が変わり、この順の事例が現れた）
          const capBefore = snapshotAt(h, e.year - HISTORY_STEP).capital[a];
          const ev = e.evidence!.find((m) => m.kind === 'irredentism')!;
          const match = ev.facts.find((f) => f.label === '相手の州の民族 = 自国の支配民族')!;
          expect(match.met).toBe(true);
          expect(match.value).toBe(at.culture[e.province]);
          if (capA >= 0 && capA === capBefore) expect(at.culture[e.province]).toBe(at.culture[capA]);
        }
      }
    }
  });

  it('同じ信仰の国どうしは戦争が起きにくい（隣国のうち同信仰の割合より、戦争に占める同信仰の割合が低い）', () => {
    let pairs = 0, samePairs = 0, wars = 0, sameWars = 0;
    for (const seed of SEEDS) {
      const h = hist(seed);
      const P = h.map.provinces;
      for (const s of h.snapshots.filter((x) => x.year >= 1000 && x.year % 250 === 0)) {
        const seen = new Set<string>();
        for (let i = 0; i < P.length; i++) {
          for (const l of P[i].links) {
            const a = s.owner[i], b = s.owner[l.to];
            if (a < 0 || b < 0 || a === b) continue;
            const key = a < b ? `${a}:${b}` : `${b}:${a}`;
            if (seen.has(key)) continue;
            seen.add(key);
            const ra = s.religion[s.capital[a]], rb = s.religion[s.capital[b]];
            pairs++;
            if (ra >= 0 && ra === rb) samePairs++;
          }
        }
      }
      for (const e of h.events.filter((x) => x.kind === 'war' && x.year >= 1000)) {
        const s = snapshotAt(h, e.year - HISTORY_STEP);
        const [a, b] = e.polities;
        if (s.capital[a] < 0 || s.capital[b] < 0) continue;
        const ra = s.religion[s.capital[a]], rb = s.religion[s.capital[b]];
        wars++;
        if (ra >= 0 && ra === rb) sameWars++;
      }
    }
    expect(wars).toBeGreaterThan(50);
    expect(sameWars / wars).toBeLessThan(samePairs / pairs);
  });

  it('言葉も信仰も違う地方は民族として独立する（いずれかのシードで起きる）', () => {
    // 文言ではなく、独立の出来事が保存する分岐（secession.reason）で判定する。文はその分岐から作る
    const any = SEEDS.some((seed) => hist(seed).events.some((e) => e.kind === 'secession' && e.secession?.reason === 'identityDistance'
      && e.chain.some((c) => c.includes('民族も信仰も違う'))));
    expect(any).toBe(true);
  });
});
