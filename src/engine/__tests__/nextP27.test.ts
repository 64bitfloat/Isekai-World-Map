// 次の作業 27 周目（docs/fix-report.md 次の作業 27 周目）: 説得力 10 件の 2 番目「識字と記録」の表示だけの最小形。
//  1. 版 30・乱数版 4 のまま（読み取りの関数 literacy.ts と表示だけ。歴史・乱数・保存は変えない）
//  2. 境界（作った小さな記録で）: 過半ちょうど・継続年数ちょうど／不足・閾値ちょうど／未満・借用が発明より早い／遅い・同じ年の発明と借用・
//     起点の始まりと同じ年の接触は数えない・接触なし・交易量の下限・分化・支配する側の借用
//  3. 6 シードの実例: 借用の起点が接触の記録（その年の持ち主・首都・民族・交易網の区間・民族の成立の出来事）と照合でき、発明は条件の各段を満たし、
//     始まりの前の年にはどの条件も満たさない（最初の年）。分布（種類の内訳・1000/2000/3000 年の文字記録を持つ民族の割合・最初の発明の年・伝承の割合）を固定
//  4. 表示: 伝承の文に「同時代の記録」を書かない、推定・仮置き・歴史の計算に使っていないことを注記、未計算の出来事の語を入れない
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, simulateHistory, snapshotAt, tradeAt, type History } from '../history';
import {
  LIT_CAPITAL_POP, LIT_CONTACT_FLOW, LIT_STATE_SHARE, LIT_TRAFFIC, LIT_YEARS, eventCultures, eventRecordStatus, literacy, literacyStage,
  personCultures, personRecordStatus, recordStatus, type RecordOrigin,
} from '../literacy';
import { personsOf } from '../persons';
import { UNMODELED_RECORD_TERMS } from '../claimAudit';

const histories = new Map<string, History>();
// 実例・分布を固定した試験なので、次の作業 49 周目より前の魔石の計算（crystalV30。版 30 と同じ歴史）で読む。版 31 の歴史は監査（6 シード）で確かめる
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 }), { crystalV30: true }));
  return histories.get(seed)!;
};
const SEEDS = ['isekai', 'alpha', 'bravo', 'charlie', 'delta', 'echo'];

// ------------------------------------------------------------------ 作った小さな記録
interface Frame { owner: number[]; capital: number[]; pop: number[]; culture: number[] }
interface Spec {
  years: number;
  cultures: { parent?: number; founded?: number }[];
  frame: (y: number) => Frame;
  traffic?: (y: number) => number[];
  edges?: (y: number) => { a: number; b: number; flow: number }[];
  events?: { year: number; kind: string; province: number; polities: number[]; about?: { culture?: number; fromCulture?: number } }[];
}
function fake(sp: Spec): History {
  const snapshots = [];
  const trade = [];
  for (let y = 0; y <= sp.years; y += 10) {
    const f = sp.frame(y);
    snapshots.push({
      year: y, owner: Int16Array.from(f.owner), capital: Int32Array.from(f.capital), population: Float32Array.from(f.pop), culture: Int16Array.from(f.culture),
    });
    trade.push({ year: y, traffic: Float32Array.from(sp.traffic ? sp.traffic(y) : f.owner.map(() => 0)), edges: (sp.edges ? sp.edges(y) : []).map((e) => ({ ...e, sea: false })) });
  }
  return {
    snapshots, trade,
    cultures: sp.cultures.map((c, id) => ({ id, name: `民${id}人`, family: 0, parent: c.parent ?? -1, color: [0, 0, 0], founded: c.founded ?? 0, origin: 0, chain: [] })),
    polities: [0, 1, 2, 3].map((id) => ({ id, name: `国${id}` })),
    events: (sp.events ?? []).map((e) => ({ title: '', chain: [], ...e })),
  } as unknown as History;
}
/** 民族 0 だけの 2 州（州 0 は国 0 の首都、州 1 は無主）。share = 州 0 の人口の割合 */
const solo = (share: (y: number) => number, capPop = 2_000_000, traffic = 0) => fake({
  years: 600,
  cultures: [{}],
  frame: (y) => ({ owner: [0, -1], capital: [0], pop: [capPop * 1, capPop * (1 - share(y)) / Math.max(1e-9, share(y))], culture: [0, 0] }),
  traffic: () => [traffic, 0],
});
const P = { stateShare: LIT_STATE_SHARE, years: LIT_YEARS, traffic: LIT_TRAFFIC, capitalPop: LIT_CAPITAL_POP, contactFlow: LIT_CONTACT_FLOW };

describe('次の作業 27 周目: 識字と記録（文字記録の始まり、表示だけ）', () => {
  it('版 30・乱数版 4 のまま、係数は仮置きの値', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(30); // 次の作業 49 周目で 31（nextP49.test.ts で確かめる）
    expect(HISTORY_RNG_VERSION).toBe(4);
    expect([LIT_STATE_SHARE, LIT_YEARS, LIT_TRAFFIC, LIT_CAPITAL_POP, LIT_CONTACT_FLOW]).toEqual([0.5, 200, 0.9, 1_500_000, 0.07]);
  });

  describe('境界', () => {
    it('過半ちょうど（0.5）は過半でなく発明しない。わずかに超えれば、続いた最初の年から 200 年ちょうどで発明', () => {
      expect(literacy(solo(() => 0.5), P).origins[0]).toBeNull();
      const o = literacy(solo(() => 0.5001), P).origins[0]!;
      expect(o.kind).toBe('invent');
      expect(o.year).toBe(LIT_YEARS);
      expect(o.stage.runStart).toBe(0);
      expect(o.stage.runYears).toBe(LIT_YEARS);
    });

    it('継続年数の不足: 190 年で途切れると数え直し（途切れた次の記録の年から 200 年）', () => {
      const h = solo((y) => (y === 190 ? 0.4 : 0.6));
      const o = literacy(h, P).origins[0]!;
      expect(o.year).toBe(200 + LIT_YEARS);
      expect(o.stage.runStart).toBe(200);
      expect(literacyStage(h, 0, 180, P)!.runYears).toBe(180);
      expect(literacyStage(h, 0, 190, P)!.majority).toBe(false);
      expect(literacyStage(h, 0, 390, P)!.longEnough).toBe(false);
    });

    it('閾値: 首都の州の人口 150 万人ちょうど・通行量 0.9 ちょうどで満たし、未満なら発明しない', () => {
      expect(literacy(solo(() => 0.6, LIT_CAPITAL_POP), P).origins[0]?.year).toBe(LIT_YEARS);
      expect(literacy(solo(() => 0.6, LIT_CAPITAL_POP - 1), P).origins[0]).toBeNull();
      // Float32 の通行量は 0.9 を丸めるので、関数と同じ Float32 の値をちょうどの値として使う
      const t9 = Math.fround(LIT_TRAFFIC);
      expect(literacy(solo(() => 0.6, 1, t9), { ...P, traffic: t9 }).origins[0]?.year).toBe(LIT_YEARS);
      expect(literacy(solo(() => 0.6, 1, 0.89), P).origins[0]).toBeNull();
    });

    // 民族 0（州 0、国 0 の首都）と民族 1（州 1・州 2）。民族 1 の州 2 を国 0 がいつ支配するかで借用の年が決まる
    const pair = (ruleFrom: number, selfFrom: number, edgeFrom = Infinity, flow = 0.5) => fake({
      years: 800,
      cultures: [{}, {}],
      frame: (y) => ({
        owner: [0, y >= selfFrom ? 1 : -1, y >= ruleFrom ? 0 : -1],
        capital: [0, y >= selfFrom ? 1 : -1],
        pop: [2_000_000, 2_000_000, 10],
        culture: [0, 1, 1],
      }),
      edges: (y) => (y >= edgeFrom ? [{ a: 0, b: 1, flow }] : []),
    });

    it('借用が発明より早い: 民族 0 の発明（200 年）の後、300 年に支配で接すれば借用（自前の発明の条件は 400 年に満たすが借用が先）', () => {
      const r = literacy(pair(300, 200), P);
      expect(r.origins[0]!.year).toBe(200);
      const o = r.origins[1]!;
      expect(o.kind).toBe('rule');
      expect(o.side).toBe('ruled');
      expect([o.year, o.fromCulture, o.fromStart, o.fromProvince, o.toProvince, o.polity]).toEqual([300, 0, 200, 0, 2, 0]);
      expect(o.stage.longEnough).toBe(false);
    });

    it('借用が発明より遅い: 自前の発明（民族 1 は 0 年から国家、200 年）が先なら、後の支配の接触は始まりを変えない', () => {
      const o = literacy(pair(300, 0), P).origins[1]!;
      expect(o.kind).toBe('invent');
      expect(o.year).toBe(200);
    });

    it('起点の始まりと同じ年の接触は数えず（始まりより前に持った民族からだけ借りる）、次の記録の年に借用。同じ年に発明の条件も満たせば発明', () => {
      const o = literacy(pair(200, 300), P).origins[1]!;
      expect([o.kind, o.year]).toEqual(['rule', 210]);
      // 民族 1 が 10 年から国家（210 年に発明の条件）で、210 年に支配の接触もある → 発明
      expect(literacy(pair(200, 10), P).origins[1]!.kind).toBe('invent');
    });

    it('接触なし: 国家も接触もない民族は 3000 年でも持たない', () => {
      const r = literacy(pair(Infinity, Infinity), P);
      expect(r.origins[0]!.year).toBe(200);
      expect(r.origins[1]).toBeNull();
    });

    it('交易路: 区間の交易量が下限以上なら借用（起点の州・受けた州・交易量を残す）、下限未満なら接触にしない', () => {
      const o = literacy(pair(Infinity, 300, 250, 0.3), P).origins[1]!;
      expect([o.kind, o.year, o.fromProvince, o.toProvince, o.flow]).toEqual(['trade', 250, 0, 1, 0.3]);
      expect(literacy(pair(Infinity, 300, 250, LIT_CONTACT_FLOW - 0.01), P).origins[1]!.kind).toBe('invent');
    });

    it('分化: 文字記録を持つ民族から分化して成立した年に引き継ぎ（split）。支配と同じ年なら分化を優先', () => {
      const h = fake({
        years: 600,
        cultures: [{}, { parent: 0, founded: 400 }],
        frame: (y) => ({ owner: [0, 0], capital: [0], pop: [2_000_000, 10], culture: [0, y >= 400 ? 1 : 0] }),
      });
      const o = literacy(h, P).origins[1]!;
      expect([o.kind, o.year, o.fromCulture, o.fromStart]).toEqual(['split', 400, 0, 200]);
    });

    it('支配する側の借用: 文字記録を持つ民族の州を領内に持つ国の首都の民族も借用（side = ruler、起点 = 領内のその州）', () => {
      const h = fake({
        years: 600,
        cultures: [{}, {}],
        frame: (y) => ({ owner: [0, y >= 300 ? 1 : -1], capital: [0, 1].map((c, i) => (i === 1 && y < 300 ? -1 : c)), pop: [2_000_000, 10], culture: [0, 1] }),
      });
      // 300 年から州 1（民族 1）は国 1 の首都だが、州 0 は国 0 のまま → 接触なし。国 1 が州 0 を取る形にする
      const h2 = fake({
        years: 600,
        cultures: [{}, {}],
        frame: (y) => ({ owner: [y >= 300 ? 1 : 0, 1], capital: [y >= 300 ? -1 : 0, 1], pop: [2_000_000, 10], culture: [0, 1] }),
      });
      expect(literacy(h, P).origins[1]).toBeNull();
      const o = literacy(h2, P).origins[1]!;
      expect([o.kind, o.side, o.year, o.fromProvince, o.toProvince, o.polity]).toEqual(['rule', 'ruler', 300, 0, 1, 1]);
    });

    it('出来事・人物の区別: 始まりより前は伝承（「同時代の記録」と書かない）、始まりの年ちょうど以後は同時代の記録', () => {
      const h = pair(300, Infinity);
      const before = recordStatus(h, [0, 1], 190);
      expect(before.status).toBe('tradition');
      expect(`${before.label}${before.text}`).not.toContain('同時代の記録');
      expect(before.text).toContain('伝承');
      const at = recordStatus(h, [0], 200);
      expect(at.status).toBe('contemporary');
      expect(at.recorder).toBe(0);
      expect(recordStatus(h, [1], 290).status).toBe('tradition');
      expect(recordStatus(h, [1], 300).status).toBe('contemporary');
      expect(recordStatus(h, [-1], 3000).status).toBe('tradition');
    });
  });

  // ------------------------------------------------------------------ 6 シードの実例
  /** 27 周目の測定（fix-report §3）。種類の内訳・最初の発明の年・文字記録を持つ民族の数（1000/2000/3000 年、人口のある民族のうち） */
  const FIXED: Record<string, { kinds: Record<string, number>; firstInvent: number; lit: [number, number][] }> = {
    isekai: { kinds: { invent: 4, rule: 12, trade: 5, split: 5 }, firstInvent: 420, lit: [[11, 23], [24, 25], [24, 24]] },
    alpha: { kinds: { invent: 5, rule: 8, trade: 2, split: 2 }, firstInvent: 660, lit: [[15, 16], [17, 17], [17, 17]] },
    bravo: { kinds: { invent: 2, rule: 19, trade: 1, split: 7 }, firstInvent: 720, lit: [[18, 23], [27, 28], [28, 28]] },
    charlie: { kinds: { invent: 3, rule: 21, trade: 5, split: 6 }, firstInvent: 500, lit: [[20, 31], [34, 34], [34, 34]] },
    delta: { kinds: { invent: 4, rule: 9, trade: 2, split: 9 }, firstInvent: 480, lit: [[17, 22], [23, 24], [24, 24]] },
    echo: { kinds: { invent: 4, rule: 9, trade: 3, split: 16 }, firstInvent: 560, lit: [[16, 22], [29, 29], [32, 32]] },
  };

  it('実例 isekai: 最初の発明はカンイ人の 420 年（交易の通行量の段）、10 年後にクオン人が交易路で借用（起点の州 #45 → 州 #188）', () => {
    const h = hist('isekai');
    const r = literacy(h);
    const first = r.origins.filter((o): o is RecordOrigin => !!o && o.kind === 'invent').sort((a, b) => a.year - b.year)[0];
    expect(h.cultures[first.culture].name).toBe('カンイ人');
    expect(first.year).toBe(420);
    expect([first.stage.runStart, first.stage.trafficProvince]).toEqual([220, 10]);
    expect(first.stage.traffic).toBeGreaterThanOrEqual(LIT_TRAFFIC);
    const b = r.origins.find((o) => o && h.cultures[o.culture].name === 'クオン人')!;
    expect([b.kind, b.year, b.fromCulture, b.fromProvince, b.toProvince]).toEqual(['trade', 430, first.culture, 45, 188]);
  });

  it.each(SEEDS)('%s: 借用の起点は接触の記録と照合でき、発明は条件を満たし、始まりはどの条件も最初に満たした年', (seed) => {
    const h = hist(seed);
    const r = literacy(h);
    const origins = r.origins.filter((o): o is RecordOrigin => !!o);
    expect(origins.length).toBeGreaterThan(0);
    for (const o of origins) {
      const s = snapshotAt(h, o.year);
      const g = literacyStage(h, o.culture, o.year)!;
      expect(g).toEqual(o.stage);
      if (o.kind === 'invent') {
        expect(g.stateShare).toBeGreaterThan(LIT_STATE_SHARE);
        expect(g.runYears).toBeGreaterThanOrEqual(LIT_YEARS);
        expect(g.traffic >= LIT_TRAFFIC || g.capitalPop >= LIT_CAPITAL_POP).toBe(true);
      } else {
        expect(r.origins[o.fromCulture]!.year).toBe(o.fromStart);
        expect(o.fromStart).toBeLessThan(o.year);
        if (o.kind === 'rule') {
          expect(s.owner[o.fromProvince]).toBe(o.polity);
          expect(s.owner[o.toProvince]).toBe(o.polity);
          expect(s.capital[o.polity]).toBe(o.side === 'ruled' ? o.fromProvince : o.toProvince);
          expect(s.culture[o.fromProvince]).toBe(o.fromCulture);
          expect(s.culture[o.toProvince]).toBe(o.culture);
        } else if (o.kind === 'trade') {
          const e = tradeAt(h, o.year).edges.find((x) => (x.a === o.fromProvince && x.b === o.toProvince) || (x.b === o.fromProvince && x.a === o.toProvince))!;
          expect(e.flow).toBeGreaterThanOrEqual(LIT_CONTACT_FLOW);
          expect(s.culture[o.fromProvince]).toBe(o.fromCulture);
          expect(s.culture[o.toProvince]).toBe(o.culture);
        } else {
          expect(h.cultures[o.culture].parent).toBe(o.fromCulture);
          expect(h.events.some((e) => e.kind === 'culture' && e.year === o.year && e.about?.culture === o.culture && e.about?.fromCulture === o.fromCulture)).toBe(true);
        }
      }
      // 最初の年: 前の記録の年には発明の条件を満たさず、文字記録を持つ民族との接触もない
      if (o.year > 0) {
        const py = o.year - 10;
        const pg = literacyStage(h, o.culture, py)!;
        expect(pg.majority && pg.longEnough && pg.complex).toBe(false);
        const ps = snapshotAt(h, py);
        const known = (d: number) => d >= 0 && d !== o.culture && r.origins[d] !== null && r.origins[d]!.year < py;
        for (let i = 0; i < ps.owner.length; i++) {
          const ow = ps.owner[i];
          if (ow < 0 || ps.capital[ow] < 0) continue;
          const cc = ps.culture[ps.capital[ow]], ci = ps.culture[i];
          if (ci === o.culture) expect(known(cc)).toBe(false);
          if (cc === o.culture) expect(known(ci)).toBe(false);
        }
        for (const e of tradeAt(h, py).edges) {
          if (e.flow < LIT_CONTACT_FLOW) continue;
          if (ps.culture[e.a] === o.culture) expect(known(ps.culture[e.b])).toBe(false);
          if (ps.culture[e.b] === o.culture) expect(known(ps.culture[e.a])).toBe(false);
        }
        const cu = h.cultures[o.culture];
        if (cu.founded === py) expect(known(cu.parent)).toBe(false);
      }
    }
    // 分布の固定
    const kinds: Record<string, number> = {};
    for (const o of origins) kinds[o.kind] = (kinds[o.kind] ?? 0) + 1;
    const lit: [number, number][] = [1000, 2000, 3000].map((Y) => {
      const s = snapshotAt(h, Y);
      const alive = new Set<number>();
      for (let i = 0; i < s.culture.length; i++) if (s.culture[i] >= 0 && s.population[i] > 0) alive.add(s.culture[i]);
      return [[...alive].filter((c) => r.origins[c] && r.origins[c]!.year <= Y).length, alive.size];
    });
    const firstInvent = Math.min(...origins.filter((o) => o.kind === 'invent').map((o) => o.year));
    const fx = FIXED[seed];
    if (fx) {
      expect(kinds).toEqual(fx.kinds);
      expect(firstInvent).toBe(fx.firstInvent);
      expect(lit).toEqual(fx.lit);
    }
    // 目安: 0 年から持つ民族はなく、1000 年に全民族でも 0 でもない幅（測定 48〜94%）、3000 年はほぼすべて
    expect(origins.every((o) => o.year > 0)).toBe(true);
    expect(firstInvent).toBeGreaterThanOrEqual(300);
    expect(lit[0][0] / lit[0][1]).toBeGreaterThan(0.3);
    expect(lit[0][0] / lit[0][1]).toBeLessThan(1);
    expect(lit[2][0] / lit[2][1]).toBeGreaterThan(0.9);
    expect(kinds.invent).toBeGreaterThan(0);
    expect((kinds.rule ?? 0) + (kinds.trade ?? 0) + (kinds.split ?? 0)).toBeGreaterThan(0);
  });

  it.each(SEEDS)('%s: 年代記・人物の区別の表示は読み取り関数の値どおりで、伝承に「同時代の記録」を書かず、注記と由来を出す', (seed) => {
    const h = hist(seed);
    const r = literacy(h);
    let ev = 0, evT = 0;
    const check = (info: ReturnType<typeof recordStatus>, cs: number[], year: number) => {
      const expectC = cs.some((c) => c >= 0 && r.origins[c] !== null && r.origins[c]!.year <= year);
      expect(info.status).toBe(expectC ? 'contemporary' : 'tradition');
      const t = `${info.label}${info.text}`;
      if (info.status === 'tradition') {
        expect(t).not.toContain('同時代の記録');
        expect(t).toContain('伝承');
      } else {
        expect(t).toContain('同時代の記録');
        expect(info.notes[0]).toContain(`${h.cultures[info.recorder].name}の文字記録の始まり ${r.origins[info.recorder]!.year} 年`);
      }
      const all = `${t} ${info.notes.join(' ')}`;
      expect(all).toContain('推定');
      expect(all).toContain('仮置き');
      expect(all).toContain('歴史の計算には使っていない');
      expect(all).not.toMatch(UNMODELED_RECORD_TERMS);
      expect(all).not.toMatch(/印刷|活版/);
    };
    h.events.forEach((e, k) => {
      const info = eventRecordStatus(h, k);
      check(info, eventCultures(h, k), e.year);
      ev++; if (info.status === 'tradition') evT++;
    });
    for (const p of personsOf(h)) check(personRecordStatus(h, p), personCultures(h, p), p.year);
    // 伝承の割合は 0 にも 1 にも張り付かない（測定は全期で 13〜21%）
    expect(evT / ev).toBeGreaterThan(0.05);
    expect(evT / ev).toBeLessThan(0.5);
  });
});
