// Codex 第 5 回レビューの指摘と、選択カードの情報の充実
// 1. カードの確率と実際の抽選の一致 / 2. 衰退の反実仮想 / 3. 魔石の収支 / 4. 保存形式 / 5. 国家の特色の説明文 / 目録の ID と名前
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_YEARS, historyRun, politiesAt, type HistEvent, type History } from '../history';
import { FACTORS, factorOfMotive, type Decision } from '../factors';
import { FACTOR_CATALOG, CATALOG_BY_ID } from '../factorCatalog';
import { DEFAULT_POLICY, HistorySession, parseSave } from '../historySession';
import { buildPhase1, newPhase1 } from '../continentSpec';
import { nationTraits } from '../nationTraits';

const spec = newPhase1({ seed: 'isekai', terrainVersion: 3 });
const world = buildPhase1(spec);

/** すべて自動で最後まで回し、出てきた分岐点も集める */
function autoRun(): { h: History; decisions: Decision[] } {
  const decisions: Decision[] = [];
  const gen = historyRun(world);
  let r = gen.next();
  while (!r.done) {
    if (r.value.type === 'decision') decisions.push(r.value.decision);
    r = gen.next(undefined);
  }
  return { h: r.value, decisions };
}
const { h, decisions } = autoRun();

describe('1. カードの確率と実際の抽選の一致', () => {
  it('自動（ランダム）でも、開戦の乱数をカードの確率の累積に当てた 1 枚になる（主な動機は最大の圧力とは限らない）', () => {
    const byKey = new Map(decisions.filter((d) => d.kind === 'war').map((d) => [`${d.year}:${d.polities[0]}:${d.polities[1]}:${d.province}`, d]));
    const wars = h.events.filter((e) => e.kind === 'war');
    let checked = 0, notMax = 0;
    for (const e of wars) {
      const d = byKey.get(`${e.year}:${e.polities[0]}:${e.polities[1]}:${e.province}`);
      if (!d) continue;
      const u = e.facts!.find((f) => f.label.startsWith('開戦の乱数'))!.value;
      let x = u, drawn = d.options[d.options.length - 2];
      for (const o of d.options.filter((o) => o.key !== 'none')) {
        x -= o.p;
        if (x <= 0) { drawn = o; break; }
      }
      const primary = factorOfMotive({ kind: e.evidence![0].kind, weight: e.evidence![0].weight, facts: e.evidence![0].facts, chain: [] });
      expect(primary.cause).toBe(drawn.cause);
      if (drawn.key !== d.options[0].key) notMax++;
      checked++;
    }
    expect(checked).toBeGreaterThan(50);
    // 圧力の小さい共通因果のカードも、その確率で引かれている
    expect(notMax).toBeGreaterThan(0);
  });

  it('起きた割合が、カードに示した確率の合計とおおむね一致する', () => {
    const war = decisions.filter((d) => d.kind === 'war');
    const expected = war.reduce((s, d) => s + d.p, 0);
    const happened = h.events.filter((e) => e.kind === 'war').length;
    // 独立の判定と違い、戦争は 1 つの分岐点で 1 回だけ起きうる
    expect(Math.abs(happened - expected)).toBeLessThan(4 * Math.sqrt(expected) + 5);
    for (const d of decisions) expect(d.options.reduce((s, o) => s + o.p, 0)).toBeCloseTo(1, 6);
  });
});

describe('2. 衰退の反実仮想', () => {
  it('反実仮想は「現在の条件を固定した直接効果」と説明し、採掘前の在庫で計算している', () => {
    const dec = h.events.filter((e) => e.kind === 'decline');
    for (const e of dec) {
      const f = e.facts!.find((x) => x.label.startsWith('枯渇した鉱山が採掘能力どおりに掘れた場合'))!;
      expect(f.label).toContain('採掘前の在庫');
      expect(f.label).toContain('固定');
      expect(e.chain.join('')).toContain('直接効果');
      expect(e.chain.join('')).toContain('含まない');
      expect(e.chain.join('')).not.toContain('枯渇がなかった場合の計算値');
    }
  });
});

describe('3. 魔石の収支を全量追跡する', () => {
  it('初期在庫 + 結晶化 = 在庫 + 備蓄 + 産業で使った量 + 軍事で使った量 + 売買で運ぶ間に失われた量（すべてのターンで）', () => {
    for (const s of h.snapshots) {
      const L = s.crystalLedger;
      const lhs = L.initial + L.supplied;
      const rhs = L.stock + L.reserve + L.usedInd + L.usedMil + L.lost;
      expect(Math.abs(lhs - rhs) / lhs).toBeLessThan(1e-4);
      // 備蓄 = 掘った量 − 使った量 − 運ぶ間に失われた量（滅んだ国の備蓄は奪った国に移るだけ）
      expect(Math.abs(L.reserve - (L.mined - L.usedInd - L.usedMil - L.lost)) / Math.max(1, L.mined)).toBeLessThan(1e-6);
    }
    const last = h.snapshots[h.snapshots.length - 1].crystalLedger;
    expect(last.mined).toBeGreaterThan(0);
  });

  it('鉱床でない州は採掘しない（在庫は減らない）。鉱床の判定は 1 つにそろえる', () => {
    const P = h.map.provinces;
    const first = h.snapshots[0].crystalStock;
    for (let i = 0; i < P.length; i++) {
      if (P[i].resources.includes('manaCrystal')) continue;
      for (const s of h.snapshots) expect(s.crystalStock[i]).toBeGreaterThanOrEqual(first[i] * (1 - 1e-6));
    }
    for (const e of h.events.filter((x) => x.kind === 'deplete')) expect(P[e.province].resources).toContain('manaCrystal');
  });
});

describe('4. 保存形式', () => {
  it('保存にエンジンと乱数の版を持ち、版 1 の保存も読める', () => {
    const s = new HistorySession(world, spec);
    s.advance({ turns: 2 });
    const save = s.save();
    expect(save.version).toBe(2);
    expect(save.engine).toBe(HISTORY_ENGINE_VERSION);
    expect(save.rng).toBe(HISTORY_RNG_VERSION);
    expect(HistorySession.restore(world, save).mismatch).toBeNull();
    const v1 = parseSave({ version: 1, phase1: spec, year: 10, policy: DEFAULT_POLICY, choices: [] })!;
    expect(v1.version).toBe(2);
    expect(HistorySession.restore(world, v1).mismatch).toContain('版が違う');
    expect(parseSave({ version: 9 })).toBeNull();
  });

  it('分岐点で止まったまま保存すると、再開でそのターンの途中（同じカード）に戻り、同じターンで先に答えた選択も残る', () => {
    const s = new HistorySession(world, spec, { ...DEFAULT_POLICY, all: true });
    // 同じターンに 2 枚目のカードが出るまで、ランダム・1 枚選択を交互に答える
    let found = false;
    for (let k = 0; k < 400 && !found; k++) {
      if (s.advance({ untilYear: HISTORY_YEARS }) !== 'card') break;
      const d = s.pending!;
      if (s.choices.some((c) => c.year === d.year)) { found = true; break; }
      s.resolve(k % 2 ? [] : [d.options[0].key], () => 0.3);
    }
    expect(found).toBe(true);
    const save = JSON.parse(JSON.stringify(s.save()));
    expect(save.pending).toBe(s.pending!.id);
    expect(save.year).toBeLessThan(s.pending!.year);
    const r = HistorySession.restore(world, parseSave(save)!);
    expect(r.pending?.id).toBe(s.pending!.id);
    expect(r.choices.map((c) => c.id)).toEqual(s.choices.map((c) => c.id));
    expect(r.mismatch).toBeNull();
    // 同じカードに同じ答えを返せば、同じ歴史が続く
    const key = s.pending!.options[0].key;
    s.resolve([key]);
    r.resolve([key]);
    s.advance({ untilYear: s.pending ? s.year : s.year + 50 });
    r.advance({ untilYear: r.pending ? r.year : r.year + 50 });
    expect(r.history!.events.length).toBe(s.history!.events.length);
  });
});

describe('5. 国家の特色の説明文は facts の分類条件に合わせる', () => {
  it('説明文は、分類の条件で裏付けられない断定をしない', () => {
    let n = 0;
    for (const year of [600, 1500, 2500]) {
      for (const p of politiesAt(h, year).slice(0, 12)) {
        const t = nationTraits(h, p.id, year);
        if (!t) continue;
        n++;
        const story = t.story.join('');
        expect(story).not.toContain('海と大河の河口に面し');
        expect(story).not.toContain('優先して回され');
        expect(story).not.toContain('ので魔導適性が高く');
        expect(t.industry.chain.join('')).not.toContain('魔導適性が高い');
        if (t.industry.kind !== t.food.kind) expect(story).toContain('1.5 以上で最大の部門を特化部門に分類');
        // 優先度 1b: 「魔族の魔法が中心」は魔石の充足率で分けない（魔族の魔法の量で分類する）
        if (t.magic.kind !== 'little' && t.magic.kind !== 'demonic') expect(story).toContain('10 ポイントを超えて上回ればその側が上');
        if (t.magic.kind === 'demonic') expect(story).toContain('体内のマナで魔法を使い');
        // 説明文は主張の種類つきの文をつないだもの
        expect(t.story).toEqual(t.claims.map((cs) => `${cs.map((c) => c.text).join('')}。`));
      }
    }
    expect(n).toBeGreaterThan(10);
  });
});

describe('選択カードの情報: 攻撃側の思惑・防衛側の見方・土地の利点', () => {
  it('戦争の分岐点には 3 つの見方があり、それぞれ計算値（facts）と思惑の言葉（chain）を持つ', () => {
    const war = decisions.filter((d) => d.kind === 'war');
    expect(war.length).toBeGreaterThan(20);
    for (const d of war) {
      expect(d.views.map((v) => v.title.replace(/^.*（|）.*$/g, ''))).toEqual(['攻撃側', '防衛側', d.views[2].title.replace(/^.*（|）.*$/g, '')]);
      expect(d.views[2].title).toContain('を手にする利点');
      for (const v of d.views) {
        expect(v.facts.length).toBeGreaterThan(0);
        expect(v.chain.length).toBeGreaterThan(0);
        for (const f of v.facts) expect(Number.isNaN(f.value)).toBe(false);
      }
      const land = d.views[2].chain.join('');
      for (const k of ['資源', '交易路', '安全保障']) expect(land).toContain(k);
      expect(d.views[0].chain[0]).toContain('求めているもの');
    }
  });

  it('独立の分岐点にも、独立する側と中央の見方がある', () => {
    const sec = decisions.filter((d) => d.kind === 'secession');
    for (const d of sec) expect(d.views.length).toBe(2);
  });
});

describe('ファクター目録（docs/factors-100.md・docs/factors-additional-15.md）', () => {
  const read = (f: string) => readFileSync(resolve(__dirname, '../../../docs', f), 'utf8');
  const parse = (txt: string) => [...txt.matchAll(/^\| \*\*([A-Z]+\d+)\*\* \| ([^|]+?) \| ([SABC]) \|/gm)].map((m) => ({ id: m[1], name: m[2].trim(), priority: m[3] }));

  it('目録の ID・名前・優先度は文書と同じ（100 + 15 件）', () => {
    const docs = [...parse(read('factors-100.md')), ...parse(read('factors-additional-15.md'))];
    expect(docs.length).toBe(115);
    expect(FACTOR_CATALOG.map(({ id, name, priority }) => ({ id, name, priority }))).toEqual(docs);
  });

  it('実装済みのファクターは、目録のものは目録と同じ ID と名前、目録外は EXT- で近い目録の ID を持つ', () => {
    expect(new Set(FACTORS.map((f) => f.id)).size).toBe(FACTORS.length);
    for (const f of FACTORS) {
      if (f.catalog) {
        expect(CATALOG_BY_ID[f.id]?.name).toBe(f.name);
      } else {
        expect(f.id.startsWith('EXT-')).toBe(true);
        expect(f.near.length).toBeGreaterThan(0);
        for (const id of f.near) expect(CATALOG_BY_ID[id]).toBeDefined();
      }
    }
  });

  it('記録された戦争の動機は、すべて登録済みのファクターに対応する', () => {
    const ev: HistEvent[] = h.events.filter((e) => e.kind === 'war');
    for (const e of ev) for (const m of e.evidence!) expect(factorOfMotive({ kind: m.kind, weight: m.weight, facts: m.facts, chain: [] })).toBeDefined();
  });
});
