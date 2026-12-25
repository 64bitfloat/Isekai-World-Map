// ゲームのフェーズ 2（選択しながら歴史を作る）の骨格: フェーズ 1 の大陸の固定、10 年ずつの進行、選択カード、自動と手動、保存と再開
import { describe, expect, it } from 'vitest';
import { HISTORY_STEP, HISTORY_YEARS, simulateHistory, snapshotAt, type Motive } from '../history';
import { CAUSE_NAME, FACTORS, causePressure, factorOfMotive, groupByCause, logistic } from '../factors';
import { DEFAULT_POLICY, HistorySession } from '../historySession';
import { buildPhase1, newPhase1 } from '../continentSpec';

const spec = newPhase1({ seed: 'isekai', terrainVersion: 3 });
const world = buildPhase1(spec);
const ALL = { ...DEFAULT_POLICY, all: true };

const checksum = (a: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s = (s * 31 + Math.round(a[i] * 1e4)) % 1e9; return s; };
const worldSum = () => [checksum(world.elevation), checksum(world.mana.crystal), checksum(world.resources.manaCrystal), checksum(world.climate.precipitation), checksum(world.ecology.capacity)];

/** 最後まで進める。手動の分岐点では chooser で答える */
function runTo(s: HistorySession, year: number, chooser: (s: HistorySession) => string[]) {
  for (let k = 0; k < 10_000; k++) {
    const r = s.advance({ untilYear: year });
    if (r !== 'card') return;
    s.resolve(chooser(s), () => 0.5);
  }
  throw new Error('終わらない');
}

describe('フェーズ 1 の大陸の固定', () => {
  it('操作の記録から同じ大陸図を作り直せる', () => {
    const w2 = buildPhase1(spec);
    expect(checksum(w2.elevation)).toBe(checksum(world.elevation));
    const deep = buildPhase1({ ...spec, ops: [{ op: 'deep' }] });
    expect(deep.ageMyr).toBeGreaterThan(world.ageMyr);
    expect(checksum(buildPhase1({ ...spec, ops: [{ op: 'deep' }] }).elevation)).toBe(checksum(deep.elevation));
  });

  it('フェーズ 2 で歴史を最後まで進めても、大陸（標高・気候・マナ・資源）は変わらない', () => {
    const before = worldSum();
    const s = new HistorySession(world, spec);
    s.advance({ untilYear: HISTORY_YEARS });
    expect(worldSum()).toEqual(before);
  });
});

describe('時代進行（10 年単位）', () => {
  it('指定したターン数だけ進み、先の年は計算されていない', () => {
    const s = new HistorySession(world, spec, { ...DEFAULT_POLICY, tiers: [] });
    expect(s.advance({ turns: 5 })).toBe('limit');
    expect(s.year).toBe(4 * HISTORY_STEP);
    expect(s.history!.snapshots.length).toBe(5);
    s.advance({ turns: 10 });
    expect(s.year).toBe(14 * HISTORY_STEP);
    expect(s.history!.snapshots.length).toBe(15);
  });

  it('すべて自動で最後まで進めると、一括計算と同じ歴史になる', () => {
    const s = new HistorySession(world, spec, { ...DEFAULT_POLICY, tiers: [] });
    expect(s.advance({ untilYear: HISTORY_YEARS })).toBe('done');
    const h = simulateHistory(world);
    expect(s.history!.events.length).toBe(h.events.length);
    expect([...snapshotAt(s.history!, HISTORY_YEARS).owner]).toEqual([...snapshotAt(h, HISTORY_YEARS).owner]);
  });
});

describe('選択カード', () => {
  it('分岐点で止まり、3〜5 枚以内のカードにファクター名・計算値・確率・波及がそろう', () => {
    const s = new HistorySession(world, spec, ALL);
    let seen = 0;
    while (seen < 20 && s.advance({ untilCard: true }) === 'card') {
      const d = s.pending!;
      expect(d.options.length).toBeGreaterThanOrEqual(2);
      expect(d.options.length).toBeLessThanOrEqual(5);
      expect(d.p).toBeGreaterThan(1 - ALL.certain);
      expect(d.p).toBeLessThan(ALL.certain);
      expect(d.options.reduce((x, o) => x + o.p, 0)).toBeCloseTo(1, 6);
      for (const o of d.options) {
        expect(o.ripple.length).toBeGreaterThan(0);
        if (o.key !== 'none') {
          expect(o.factor).not.toBeNull();
          expect(o.facts.length).toBeGreaterThan(0);
        }
      }
      expect(d.facts.length).toBeGreaterThan(0);
      s.resolve([], () => 0.5);
      seen++;
    }
    expect(seen).toBe(20);
  });

  it('「開戦しない」を選べば戦争は起きず、開戦カードを選べばそのファクターの共通因果が主な動機になる', () => {
    const s = new HistorySession(world, spec, ALL);
    let peace = 0, war = 0;
    for (let k = 0; k < 400 && (peace < 3 || war < 3); k++) {
      if (s.advance({ untilCard: true }) !== 'card') break;
      const d = s.pending!;
      if (d.kind !== 'war') { s.resolve([]); continue; }
      const pick = k % 2 === 0 ? 'none' : d.options[0].key;
      s.resolve([pick]);
      s.advance({ turns: 1 });
      const ev = s.history!.events.find((e) => e.decision?.id === d.id);
      if (pick === 'none') {
        expect(ev).toBeUndefined();
        peace++;
      } else {
        expect(ev).toBeDefined();
        expect(ev!.decision!.key).toBe(pick);
        const head = ev!.evidence![0];
        expect(factorOfMotive({ kind: head.kind, weight: head.weight, facts: head.facts, chain: [] }).cause).toBe(d.options[0].cause);
        war++;
      }
    }
    expect(peace).toBeGreaterThanOrEqual(3);
    expect(war).toBeGreaterThanOrEqual(3);
  });

  it('2 枚以上を選ぶと、そのうちのどれかに確率の比で決まる', () => {
    const s = new HistorySession(world, spec, ALL);
    s.advance({ untilCard: true });
    const d = s.pending!;
    const keys = d.options.map((o) => o.key);
    const r = s.resolve(keys, () => 0.999);
    expect(keys).toContain(r);
    expect(s.choices.at(-1)!.mode).toBe('multi');
  });
});

describe('自動と手動', () => {
  it('注目国を決めると、注目国が関わる分岐点だけで止まる', () => {
    const probe = new HistorySession(world, spec, { ...DEFAULT_POLICY, tiers: [] });
    probe.advance({ untilYear: 500 });
    const target = [...snapshotAt(probe.history!, 500).capital.keys()].find((i) => snapshotAt(probe.history!, 500).capital[i] >= 0)!;
    const s = new HistorySession(world, spec, { ...DEFAULT_POLICY, watched: [target] });
    for (let k = 0; k < 15 && s.advance({ untilCard: true }) === 'card'; k++) {
      expect(s.pending!.polities).toContain(target);
      s.resolve([]);
    }
  });

  it('手動の対象がなければ、止まらずに最後まで進む', () => {
    const s = new HistorySession(world, spec, { ...DEFAULT_POLICY, tiers: [], watched: [] });
    expect(s.advance({ untilCard: true })).toBe('done');
    expect(s.choices.length).toBe(0);
  });

  it('重要度の下限を上げると、止まる回数が減る', () => {
    const count = (minImportance: number) => {
      const s = new HistorySession(world, spec, { ...ALL, minImportance });
      let n = 0;
      while (s.advance({ untilYear: 1500 }) === 'card') { s.resolve([]); n++; }
      return n;
    };
    expect(count(0.05)).toBeLessThan(count(0));
  });
});

describe('状態の保存と再開', () => {
  it('保存した選択の履歴を再生すると、同じ年の同じ歴史に戻る', () => {
    const s = new HistorySession(world, spec, ALL);
    let k = 0;
    runTo(s, 1200, (x) => (k++ % 3 === 0 ? ['none'] : k % 3 === 1 ? [x.pending!.options[0].key] : []));
    const save = JSON.parse(JSON.stringify(s.save()));
    const r = HistorySession.restore(buildPhase1(save.phase1), save);
    expect(r.year).toBe(s.year);
    expect(r.history!.events.length).toBe(s.history!.events.length);
    expect([...snapshotAt(r.history!, s.year).owner]).toEqual([...snapshotAt(s.history!, s.year).owner]);
    expect(r.choices.length).toBe(s.choices.length);
  });

  it('同じ大陸で、ある年から歴史をやり直せる（それより前の選択は残る）', () => {
    const s = new HistorySession(world, spec, ALL);
    runTo(s, 800, (x) => [x.pending!.options.at(-1)!.key]);
    const before400 = s.choices.filter((c) => c.year < 400).length;
    const r = s.rewind(400);
    expect(r.year).toBe(400 - HISTORY_STEP);
    expect(r.world).toBe(s.world);
    expect(r.choices.length).toBe(before400);
    expect([...snapshotAt(r.history!, 390).owner]).toEqual([...snapshotAt(s.history!, 390).owner]);
    const fresh = s.rewind(0);
    expect(fresh.year).toBe(-HISTORY_STEP);
    expect(fresh.choices.length).toBe(0);
  });
});

describe('ファクター（表示は個別、計算は共通因果）', () => {
  it('同じ共通因果の動機は最大値だけを数え、二重計上しない', () => {
    const m = (kind: Motive['kind'], weight: number): Motive => ({ kind, weight, facts: [], chain: [] });
    const groups = groupByCause([m('trade', 0.5), m('rivermouth', 0.3), m('holy', 0.3)]);
    expect(groups.map((g) => g.cause)).toEqual(['flow', 'conflict']);
    expect(causePressure(groups)).toBeCloseTo(0.8, 6);
    expect(groups[0].factors.map((f) => f.id)).toEqual(['W07', 'EXT-river-mouth']);
    expect(groups[0].factors[0].name).toBe('海峡・峠のチョークポイント制圧戦');
  });

  it('ファクターは個別の名前を持ち、すべて共通因果のどれかに属する', () => {
    expect(new Set(FACTORS.map((f) => f.name)).size).toBe(FACTORS.length);
    for (const f of FACTORS) expect(CAUSE_NAME[f.cause]).toBeDefined();
  });

  it('開戦確率はロジスティック関数: 圧力が低いとほぼ 0、閾値を超えると急に上がる', () => {
    expect(logistic(0.1, 0.6, 8)).toBeLessThan(0.02);
    expect(logistic(0.6, 0.6, 8)).toBeCloseTo(0.5, 6);
    expect(logistic(1.2, 0.6, 8)).toBeGreaterThan(0.99);
  });
});
