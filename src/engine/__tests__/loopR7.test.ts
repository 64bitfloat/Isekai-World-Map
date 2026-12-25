// ループ 7（Codex ラウンド 7 判定 7/10）の修正の反例テスト。
// 根拠 ID の存在だけでなく、その ID が文の値・対象・役割・時点を支持することを照合する。値・対象・時点の食い違いを人工的に注入し、照合が検出することを確かめる。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_STEP, HISTORY_YEARS, snapshotAt, simulateHistory, type Fact, type HistEvent, type History, type Snapshot } from '../history';
import { ceilSig } from '../specialties';
import { DEFAULT_POLICY, HistorySession } from '../historySession';
import { buildPhase1, newPhase1 } from '../continentSpec';
import { CONDITION_AUDIT_SCOPE_NOTE, conditionAudit, uncoveredConditions } from '../claimAudit';
import { personsOf, verifiedFall, verifiedSecession, verifiedSplit, verifiedTransfer } from '../persons';
import { capitalInfo, ruinsAt } from '../capitals';
import { LINEAGE_NOTE, STATE_RELIGION_NOTE } from '../overview';
import { buildGazetteer, firstCultureRecords, type Feature } from '../gazetteer';
import { getGrid } from '../sphere';
import { buildPointContext } from '../../ai/context';
import { NARRATIVE_FICTION_NOTE, NARRATIVE_HISTORY_NOTE, checkNarrative, narrativeHistory, parseTurn } from '../../ai/common';
import type { Claim } from '../claims';

const world = generateWorld({ seed: 'isekai', terrainVersion: 3 });
const h = simulateHistory(world);
const Y = HISTORY_YEARS;
const g = getGrid();

/** 出来事を 1 件だけ差し替えた歴史（反例用。ほかはそのまま共有） */
const withEvent = (k: number, e: HistEvent): History => ({ ...h, events: h.events.map((x, i) => (i === k ? e : x)) });
/** 計算値を 1 件だけ書き換えた出来事 */
const editFact = (e: HistEvent, label: string, patch: Partial<Fact>): HistEvent => ({ ...e, facts: e.facts!.map((f) => (f.label.startsWith(label) ? { ...f, ...patch } : f)) });
const personsAt = (hh: History, k: number) => personsOf(hh).filter((p) => p.event === k);

// ------------------------------------------------------------------ 優先 1-1: 人物の根拠の照合
describe('R7 P0-1 人物: 服属・併合・滅亡・分立・独立でも、文の値・対象・役割を計算値と照合してから語る', () => {
  const ps = personsOf(h);
  const findK = (pred: (e: HistEvent, k: number) => boolean) => h.events.findIndex((e, k) => pred(e, k));
  const submitK = findK((e) => e.kind === 'annex' && e.outcome?.how === 'submit' && verifiedTransfer(h, e) !== null);
  const annexK = findK((e) => e.kind === 'annex' && e.outcome?.how === 'peaceAnnex' && verifiedTransfer(h, e) !== null);
  const fallK = findK((e) => e.kind === 'fall' && verifiedFall(h, e) !== null);
  const civK = findK((e) => e.kind === 'civilwar' && verifiedSplit(h, e) !== null);
  const colK = findK((e) => e.kind === 'collapse' && verifiedSplit(h, e) !== null);
  const secK = findK((e) => e.kind === 'secession' && verifiedSecession(h, e) !== null);

  it('実際の年代記: 照合できる出来事が各種類にあり、人物の文の数は照合した計算値の値と同じ', () => {
    for (const k of [submitK, annexK, fallK, civK, colK, secK]) expect(k).toBeGreaterThanOrEqual(0);
    let checked = 0;
    for (const p of ps) {
      if (p.event < 0) continue;
      const e = h.events[p.event];
      const facts = new Map((e.facts ?? []).map((f) => [f.id, f]));
      const deps = p.reasons[0].deps ?? [];
      if (p.role === 'founder') continue;
      // 人物の依存はすべて、この出来事の実在する計算値
      expect(deps.length).toBeGreaterThan(0);
      for (const d of deps) expect(facts.has(d)).toBe(true);
      if (p.role === 'conqueror' && e.kind !== 'fall') {
        const v = verifiedTransfer(h, e)!;
        const f = facts.get(v.factId)!;
        expect(f.value).toBe(v.gained.length);
        expect([...f.members!].sort()).toEqual(v.gained.map((i) => `province:${i}`).sort());
        expect(p.reasons[0].text).toContain(`${v.gained.length} 州`);
        checked++;
      }
      if (p.role === 'warlord') {
        const v = verifiedSplit(h, e)!;
        // 分立した各国を示す計算値（一覧）が依存にあり、その一覧にこの人物の国がある
        expect(facts.get(deps[0])!.members).toContain(`polity:${p.polity}`);
        expect(v.parties).toContain(p.polity);
      }
      if (p.role === 'rebel') {
        const v = verifiedSecession(h, e)!;
        expect(p.reasons[0].text).toContain(`${v.moved} 州`);
        expect(facts.get(v.factId)!.value).toBe(v.moved);
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('反例（服属）: 小国の州数の値・所属州の一覧・対象・条件の成否・前の記録・滅亡の年のどれが食い違っても語らない', () => {
    const e = h.events[submitK];
    const o = e.outcome!;
    const other = h.map.provinces.findIndex((_, i) => !o.gained.includes(i));
    const cases: HistEvent[] = [
      editFact(e, '小国の州数', { value: o.gained.length + 1 }),
      editFact(e, '小国の州数', { members: [...o.gained.slice(1), other].map((i) => `province:${i}`) }),
      editFact(e, '小国の州数', { target: `polity:${o.winner}` }),
      editFact(e, '小国の州数', { met: false }),
      { ...e, outcome: { ...o, gained: [...o.gained.slice(1), other] } },
      { ...e, outcome: { ...o, how: 'peaceAnnex' } },
    ];
    for (const bad of cases) {
      expect(verifiedTransfer(h, bad)).toBeNull();
      expect(personsAt(withEvent(submitK, bad), submitK)).toEqual([]);
    }
    // 小国がこの年に滅んでいない（服属していない）
    const hh: History = { ...h, polities: h.polities.map((p) => (p.id === o.loser ? { ...p, fell: e.year + HISTORY_STEP } : p)) };
    expect(verifiedTransfer(hh, e)).toBeNull();
  });

  it('反例（講和の後の併合）: 移転した州の総数の値・一覧・対象が食い違えば語らない', () => {
    const e = h.events[annexK];
    const o = e.outcome!;
    expect(verifiedTransfer(h, editFact(e, '移転した州の総数', { value: o.gained.length - 1 }))).toBeNull();
    expect(verifiedTransfer(h, editFact(e, '移転した州の総数', { members: o.gained.slice(1).map((i) => `province:${i}`) }))).toBeNull();
    expect(verifiedTransfer(h, editFact(e, '移転した州の総数', { target: `polity:${o.loser}` }))).toBeNull();
  });

  it('反例（滅亡）: 占領した国の対象・値、残りの領土の値・対象・成否、滅亡の年、後の記録のどれが食い違っても語らない', () => {
    const e = h.events[fallK];
    const o = e.outcome!;
    expect(personsAt(h, fallK).length + (personsOf(h).some((p) => p.polity === o.winner && p.role === 'conqueror') ? 1 : 0)).toBeGreaterThan(0);
    const cases: HistEvent[] = [
      editFact(e, '首都を占領した国', { target: `polity:${o.winner},polity:${o.loser}` }),
      editFact(e, '首都を占領した国', { value: 0 }),
      editFact(e, '首都を失った後の残りの領土', { value: 2 }),
      editFact(e, '首都を失った後の残りの領土', { target: `polity:${o.winner}` }),
      editFact(e, '首都を失った後の残りの領土', { met: false }),
      { ...e, outcome: { ...o, winner: o.loser, loser: o.winner } },
    ];
    for (const bad of cases) {
      expect(verifiedFall(h, bad)).toBeNull();
      expect(personsAt(withEvent(fallK, bad), fallK)).toEqual([]);
    }
    // 滅亡の年が違う・後の記録で州が残る
    expect(verifiedFall({ ...h, polities: h.polities.map((p) => (p.id === o.loser ? { ...p, fell: e.year + HISTORY_STEP } : p)) }, e)).toBeNull();
    const snaps = h.snapshots.map((s) => (s.year === e.year ? { ...s, owner: Int16Array.from(s.owner, (x, i) => (i === e.province ? o.loser : x)) } : s));
    expect(verifiedFall({ ...h, snapshots: snaps }, e)).toBeNull();
  });

  it('反例（分立）: 一覧の計算値の値・一覧・対象、新しい国の親・成立年のどれが食い違っても祖を置かない', () => {
    for (const k of [civK, colK]) {
      const e = h.events[k];
      const label = e.kind === 'civilwar' ? '自立した勢力の数' : '分立した新しい国';
      const { from, parties } = e.split!;
      expect(personsAt(h, k).length).toBe(parties.length);
      const cases: HistEvent[] = [
        editFact(e, label, { value: parties.length + 1 }),
        editFact(e, label, { members: parties.slice(1).map((p) => `polity:${p}`).concat(`polity:${from}`) }),
        editFact(e, label, { target: `polity:${parties[0]}` }),
        { ...e, split: { from, parties: [...parties, from] } },
      ];
      for (const bad of cases) {
        expect(verifiedSplit(h, bad)).toBeNull();
        expect(personsAt(withEvent(k, bad), k)).toEqual([]);
      }
      const hh: History = { ...h, polities: h.polities.map((p) => (p.id === parties[0] ? { ...p, parent: -1 } : p)) };
      expect(verifiedSplit(hh, e)).toBeNull();
    }
  });

  it('反例（独立）: 独立した州の値・対象・新国の親が食い違えば語らない', () => {
    const e = h.events[secK];
    const [nid, old] = e.polities;
    expect(verifiedSecession(h, editFact(e, '独立した州', { value: 999 }))).toBeNull();
    expect(verifiedSecession(h, editFact(e, '独立した州', { target: `polity:${old},polity:${nid}` }))).toBeNull();
    expect(verifiedSecession({ ...h, polities: h.polities.map((p) => (p.id === nid ? { ...p, parent: -1 } : p)) }, e)).toBeNull();
    expect(personsAt(withEvent(secK, editFact(e, '独立した州', { value: 999 })), secK)).toEqual([]);
  });
});

// ------------------------------------------------------------------ 優先 1-2: 遺跡の時点と根拠
describe('R7 P0-2 遺跡: 「滅亡前に最後に記録された首都」とし、滅亡と首都の記録を別の根拠にする。後の首都化は前の記録で確かめる', () => {
  const ruins = ruinsAt(h, Y);

  it('滅亡（対象 = 国・時点 = 滅亡年）と首都の記録（対象 = 国と州・時点 = 観測年）を別々の根拠にし、「最後の首都」と断定しない', () => {
    for (const r of ruins) {
      const computed = r.reasons.filter((c) => c.nature === 'computed');
      for (const c of computed) expect(c.text).not.toMatch(/最後の首都は/);
      const fell = computed.find((c) => c.ref!.id === `ruin:${r.polity}/fell`)!;
      expect(fell.ref!.year).toBe(r.fell);
      expect(fell.ref!.target).toBe(`polity:${r.polity}`);
      const seen = computed.find((c) => c.ref!.id === `ruin:${r.polity}/seen`)!;
      if (r.province < 0) continue;
      expect(seen.text).toContain('滅亡前に最後に記録された首都');
      expect(seen.ref!.year).toBe(r.lastSeen);
      expect(seen.ref!.target).toBe(`polity:${r.polity},province:${r.province}`);
      expect(snapshotAt(h, r.lastSeen!).capital[r.polity]).toBe(r.province);
      expect(r.lastSeen!).toBeLessThan(r.fell);
      expect(r.reasons.some((c) => c.nature === 'model' && c.text.includes('最後の首都）とは断定しない'))).toBe(true);
    }
  });

  it('「滅亡の後に首都になった」は、前の記録（滅亡以降の記録で首都が別の州、か成立が滅亡より後）で確かめたものだけ', () => {
    let after = 0;
    for (const r of ruins) {
      for (const u of r.reused) {
        const q = h.polities[u.polity];
        if (!u.after) {
          expect(r.reasons.find((c) => c.ref?.id === `ruin:${r.polity}/reuse:${u.polity}`)!.text).toContain('除外できない');
          continue;
        }
        after++;
        if (q.founded > r.fell) continue;
        const s = snapshotAt(h, u.since!);
        expect(u.since!).toBeGreaterThanOrEqual(r.fell);
        expect(u.since!).toBeLessThan(u.year);
        expect(s.capital[u.polity]).not.toBe(r.province);
      }
    }
    expect(after).toBeGreaterThan(0);
  });

  it('反例: 滅亡より前から同じ州を首都にしていた国（記録を注入）は「後に首都になった」と書かない', () => {
    const r = ruins.find((x) => x.reused.some((u) => u.after && u.year > x.fell))!;
    expect(r).toBeTruthy();
    const u = r.reused.find((x) => x.after && x.year > r.fell)!;
    // 滅亡の前の記録から u.year まで、u.polity の首都を同じ州にし、成立を滅亡より前にする
    // （その国がまだない記録は首都の配列が短いので、配列を伸ばして入れる）
    const inject = (cap: Int32Array) => Int32Array.from({ length: Math.max(cap.length, u.polity + 1) }, (_, id) => (id === u.polity ? r.province : id < cap.length ? cap[id] : -1));
    const snaps: Snapshot[] = h.snapshots.map((s) => (s.year >= r.lastSeen! && s.year <= u.year ? { ...s, capital: inject(s.capital) } : s));
    const hh: History = { ...h, snapshots: snaps, polities: h.polities.map((p) => (p.id === u.polity ? { ...p, founded: Math.min(p.founded, r.fell - 2 * HISTORY_STEP) } : p)) };
    const r2 = ruinsAt(hh, Y).find((x) => x.polity === r.polity)!;
    const u2 = r2.reused.find((x) => x.polity === u.polity)!;
    expect(u2.after).toBe(false);
    const text = r2.reasons.find((c) => c.ref?.id === `ruin:${r.polity}/reuse:${u.polity}`)!.text;
    expect(text).toContain('除外できない');
    expect(text).not.toContain('滅亡の後に首都になった');
    // 首都の詳細の文も「除外できない」と書く
    const info = capitalInfo(hh, u.polity, u.year);
    if (info?.ruin?.polity === r.polity) expect(info.facts.some((c) => c.text.includes('除外できない'))).toBe(true);
  });

  it('反例: 首都の記録の観測年を滅亡年に取り違えない（観測年は根拠の year、滅亡年は別の根拠）', () => {
    const r = ruins.find((x) => x.province >= 0 && x.lastSeen! < x.fell)!;
    const seen = r.reasons.find((c) => c.ref?.id === `ruin:${r.polity}/seen`)!;
    const fell = r.reasons.find((c) => c.ref?.id === `ruin:${r.polity}/fell`)!;
    expect(seen.ref!.year).not.toBe(fell.ref!.year);
    expect(seen.text).toContain(`${r.lastSeen} 年の記録`);
    expect(fell.text).toContain(`${r.fell} 年に滅んだ`);
  });
});

// ------------------------------------------------------------------ 優先 2-3: 条件の段ごとの対応
describe('R7 P1-3 条件: 段ごとに主張と条件の計算値の対象・比較方向・分岐を対応させ、除外の件数と理由を残す', () => {
  const audit = conditionAudit(h);
  const fallK = h.events.findIndex((e) => e.kind === 'fall');
  const warK = h.events.findIndex((e) => e.kind === 'war' && e.roles && e.claims && e.claims.length === e.chain.length);

  it('実際の年代記（isekai）: 段ごとの対応の問題は 0 件、照合した組と除外の理由・件数を持つ', () => {
    expect(audit.issues).toEqual([]);
    expect(audit.uncovered).toEqual([]);
    expect(audit.checked.pairs).toBeGreaterThan(1000);
    expect(audit.checked.directions).toBeGreaterThan(0);
    for (const x of audit.excluded) {
      expect(x.reason.length).toBeGreaterThan(0);
      expect(Number.isInteger(x.count)).toBe(true);
    }
    expect(audit.excluded.find((x) => x.reason.startsWith('文が使わない分岐'))!.count).toBeGreaterThan(0);
    expect(CONDITION_AUDIT_SCOPE_NOTE).toMatch(/州の名前.*一意でない/);
  });

  it('修正の確認: 滅亡の段は主語（滅んだ国）を書き、占領と残りの領土を別の段の依存にする', () => {
    const e = h.events[fallK];
    const loser = h.polities[e.outcome!.loser].name;
    expect(e.chain.length).toBe(2);
    expect(e.chain[0]).toContain(`${loser}は`);
    expect(e.chain[1]).toContain(loser);
    expect(e.claims![0].deps).toHaveLength(1);
    expect(e.claims![1].deps).toHaveLength(1);
  });

  it('反例: 旧形式の滅亡の段（勝者の名前だけ書き、負けた側の残りの領土の計算値に依存）は対象の食い違いとして検出する', () => {
    const e = h.events[fallK];
    const capBy = e.facts!.find((f) => f.label.startsWith('首都を占領した国'))!;
    const left = e.facts!.find((f) => f.label.startsWith('首都を失った後の残りの領土'))!;
    const text = `${h.polities[e.outcome!.winner].name}に首都を奪われ、残る領土もない`;
    const old: HistEvent = { ...e, chain: [text], claims: [{ nature: 'computed', subject: 'earth', text, deps: [capBy.id!, left.id!] }] };
    const a = conditionAudit(withEvent(fallK, old));
    expect(a.issues.some((x) => x.event === fallK && x.factId === left.id && x.problem.includes('対象'))).toBe(true);
    // 「どこかの段に使われたか」だけの旧来の棚卸しでは検出できない
    expect(uncoveredConditions(withEvent(fallK, old)).filter((x) => x.event === fallK)).toEqual([]);
  });

  /** 1 段だけの人工の出来事（戦争の出来事を土台に、計算値と段を差し替える） */
  const synth = (facts: Fact[], claims: Claim[]): History => {
    const e = h.events[warK];
    return withEvent(warK, { ...e, facts, evidence: [], chain: claims.map((c) => c.text), claims });
  };
  const A = () => h.events[warK].roles!.attacker;
  const B = () => h.events[warK].roles!.defender;
  const nm = (p: number) => h.polities[p].name;

  it('反例: A 国の段が B 国の条件の計算値に依存している（別の段で A 国の計算値を使っていても）なら検出する', () => {
    const fA: Fact = { id: `ev:${warK}/f0`, label: '塩の余剰', value: 3, test: '> 0', met: true, target: `polity:${A()}`, year: h.events[warK].year };
    const fB: Fact = { id: `ev:${warK}/f1`, label: '塩の余剰', value: 2, test: '> 0', met: true, target: `polity:${B()}`, year: h.events[warK].year };
    const hh = synth([fA, fB], [
      { nature: 'computed', subject: 'earth', text: `${nm(A())}には塩の余剰がある`, deps: [fB.id!] },
      { nature: 'model', subject: 'earth', text: 'モデルの規則: 余剰のある国は塩を売る', deps: [fA.id!] },
    ]);
    const a = conditionAudit(hh);
    const mine = a.issues.filter((x) => x.event === warK);
    expect(mine.some((x) => x.factId === fB.id && x.step === 0 && x.problem.includes('対象'))).toBe(true);
    // 旧来の棚卸しは、A の計算値がどこかの段（モデルの段）に、B の計算値が段 0 に入っているので検出しない
    expect(uncoveredConditions(hh).filter((x) => x.event === warK)).toEqual([]);
  });

  it('反例: 比較の向き（閾値を上回った）が値と閾値の大小と逆なら検出する。合っていれば検出しない', () => {
    const f: Fact = { id: `ev:${warK}/f0`, label: '局地的な兵力比', value: 0.8, test: '> 1.2', threshold: 1.2, met: false, target: `polity:${A()}`, year: h.events[warK].year };
    const mk = (word: string) => {
      const text = `${nm(A())}の兵力比 0.80 ${word}`;
      return synth([f], [{ nature: 'computed', subject: 'earth', text, deps: [f.id!], quantities: [{ factId: f.id!, meaning: f.label, unit: '', target: f.target!, year: f.year!, role: 'value', form: 'fixed', digits: 2, precision: 0.01, display: '0.80', at: text.indexOf('0.80') }] }]);
    };
    const bad = conditionAudit(mk('で基準を上回った')).issues.filter((x) => x.event === warK);
    expect(bad.some((x) => x.problem.includes('上回る'))).toBe(true);
    expect(conditionAudit(mk('で基準を下回った')).issues.filter((x) => x.event === warK)).toEqual([]);
  });

  it('反例: 比の数量の後の変化の向き（増えた）が、比が 1 より小さいのと逆なら検出する', () => {
    const f: Fact = { id: `ev:${warK}/f0`, label: '相手の軍事力の前期比', value: 0.9, test: '≥ 0.5', threshold: 0.5, met: true, target: `polity:${B()}`, year: h.events[warK].year };
    const text = `${nm(B())}の軍事力は前期比 0.90 に増えた`;
    const hh = synth([f], [{ nature: 'computed', subject: 'earth', text, deps: [f.id!], quantities: [{ factId: f.id!, meaning: f.label, unit: '', target: f.target!, year: f.year!, role: 'value', form: 'fixed', digits: 2, precision: 0.01, display: '0.90', at: text.indexOf('0.90') }] }]);
    expect(conditionAudit(hh).issues.some((x) => x.event === warK && x.problem.includes('増えた'))).toBe(true);
  });

  it('反例: 文が使わない分岐（branchUnused）を依存にした段を検出する。型のない出来事は除外の件数に数える', () => {
    const f: Fact = { id: `ev:${warK}/f0`, label: '別の分岐の条件', value: 1, test: '= 1', met: true, branchUnused: true, target: `polity:${A()}`, year: h.events[warK].year };
    const hh = synth([f], [{ nature: 'computed', subject: 'earth', text: `${nm(A())}は条件を満たす`, deps: [f.id!] }]);
    expect(conditionAudit(hh).issues.some((x) => x.event === warK && x.problem.includes('branchUnused'))).toBe(true);
    const { claims: _c, ...untyped } = h.events[warK];
    const a2 = conditionAudit(withEvent(warK, untyped as HistEvent));
    expect(a2.excluded.find((x) => x.reason.startsWith('型のない出来事'))!.count).toBe(audit.excluded.find((x) => x.reason.startsWith('型のない出来事'))!.count + 1);
  });
});

// ------------------------------------------------------------------ 優先 2-4: 物語の層の分離
describe('R7 P1-4 物語: 計算済みの歴史は年代記の構造化した記録から組み立て、AI の自由文は創作として分ける', () => {
  const snap = snapshotAt(h, Y);
  const counts = new Map<number, number>();
  for (const e of h.events) for (const p of e.polities) counts.set(p, (counts.get(p) ?? 0) + 1);
  const pol = [...counts].filter(([id]) => snap.capital[id] >= 0).sort((a, b) => b[1] - a[1])[0][0];
  const cell = h.map.provinces[snap.capital[pol]].center;
  const ctx = buildPointContext(world, h, cell % g.W, Math.floor(cell / g.W), Y);
  const chron = ctx.evidence.filter((e) => e.label.startsWith('この国の年代記: '));
  const ev = chron[chron.length - 1];
  const y = ev.scope.year!;

  it('反例: 根拠なしの「人々は大火で町を失った」・正しい年を引いた「王は都に城を築いた」は、計算済みの歴史の欄に入らない', () => {
    const items = checkNarrative(ctx, [
      { text: '人々は大火で町を失った。', evidence: [] },
      { text: `${y}年、王は都に城を築いた。`, evidence: [ev.id] },
    ]);
    // 禁止語の一覧には当たらないので、文としては通る（創作の欄に出る）
    expect(items.map((x) => x.status)).toEqual(['story', 'ok']);
    const hist = narrativeHistory(ctx, items);
    // 計算済みの歴史は、引用した出来事の構造化した記録だけ（AI の文を含まない）
    expect(hist.length).toBe(1);
    const k = hist[0].index;
    expect(hist[0].title).toBe(h.events[k].title);
    expect(hist[0].year).toBe(h.events[k].year);
    expect(hist[0].computed).toEqual(h.events[k].claims!.filter((c) => c.nature === 'computed').map((c) => c.text));
    const all = JSON.stringify(hist);
    expect(all).not.toContain('大火');
    expect(all).not.toContain('城を築いた');
  });

  it('応答の解釈（parseTurn）も、物語の文とは別に計算済みの歴史を返す。不採用の文の引用は使わない', () => {
    const turn = parseTurn(ctx, JSON.stringify({ reply: '', proposals: [], narrative: [
      { text: `${y}年、王は都に城を築いた。`, evidence: [ev.id] },
      { text: '国は疫病で滅んだ。', evidence: [chron[0].id] },
    ] }));
    expect(turn.narrative.map((x) => x.status)).toEqual(['ok', 'rejected']);
    expect(turn.history!.map((r) => r.index)).toEqual([Number(ev.ref!.slice(3))]);
  });

  it('画面: 計算済みの歴史と AI の創作を別の枠・見出しで出す（注記の文）', () => {
    expect(NARRATIVE_HISTORY_NOTE).toMatch(/AI の文は含まない/);
    expect(NARRATIVE_FICTION_NOTE).toMatch(/計算済みの歴史ではない/);
    expect(NARRATIVE_FICTION_NOTE).toMatch(/大火・城の築造/);
    const src = readFileSync(new URL('../../components/AiPanel.tsx', import.meta.url), 'utf8');
    expect(src).toContain('計算済みの歴史（年代記の記録から組み立て');
    expect(src).toContain('AI の創作（自由文・計算済みの歴史ではない');
  });
});

// ------------------------------------------------------------------ 優先 2-5: 地名の安定性
describe('R7 P1-5 地名: 安定した識別子で、名前・代表セル・構成セルを進行前後で比べる（複数 seed・同時到達・巻き戻しと選択変更）', () => {
  type Rec = Pick<Feature, 'key' | 'kind' | 'name' | 'cell' | 'footprint' | 'culture' | 'province'>;
  const recs = (hh: History): Map<string, Rec> => {
    const out = new Map<string, Rec>();
    for (const f of buildGazetteer(hh).features) {
      expect(out.has(f.key)).toBe(false);
      out.set(f.key, { key: f.key, kind: f.kind, name: f.name, cell: f.cell, footprint: f.footprint, culture: f.culture, province: f.province });
    }
    return out;
  };
  const sameIn = (a: Map<string, Rec>, b: Map<string, Rec>) => {
    const bad: string[] = [];
    for (const [k, f] of a) {
      const x = b.get(k);
      if (!x || x.name !== f.name || x.cell !== f.cell || x.footprint !== f.footprint || x.culture !== f.culture || x.province !== f.province) bad.push(`${k} ${f.name}→${x?.name ?? '（なし）'}`);
    }
    return bad;
  };

  it('識別子は地形ごとに一意で、同じ種類・同じ名前の地形が複数あっても区別できる', () => {
    const fs = buildGazetteer(h).features;
    expect(new Set(fs.map((f) => f.key)).size).toBe(fs.length);
    for (const f of fs) expect(f.key.startsWith(`${f.kind}:`)).toBe(true);
  });

  it('反例の検出: 同じ種類・同じ名前の地形の名前が入れ替わると、kind:name の照合は見逃すが、識別子の照合は検出する', () => {
    const a = recs(h);
    const rivers = [...a.values()].filter((f) => f.kind === 'river');
    expect(rivers.length).toBeGreaterThan(1);
    // 名前の違う 2 本を選ぶ（同じ名前の川どうしを入れ替えても何も変わらない。地形モデル 3 の isekai では先頭の 2 本が同じ名前）
    const r1 = rivers[0];
    const r2 = rivers.find((f) => f.name !== r1.name)!;
    expect(r2).toBeDefined();
    // 名前を入れ替えた（＝名前が別の川に移った）地誌
    const b = new Map(a);
    b.set(r1.key, { ...r1, name: r2.name });
    b.set(r2.key, { ...r2, name: r1.name });
    const byName = (m: Map<string, Rec>) => new Set([...m.values()].map((f) => `${f.kind}:${f.name}`));
    expect([...byName(a)].every((x) => byName(b).has(x))).toBe(true);
    expect(sameIn(a, b).length).toBe(2);
  });

  for (const seed of ['isekai', 'alpha']) {
    it(`seed ${seed}: 60 ターン後の地名は、さらに 120 ターン進めても同じ識別子に同じ名前・代表セル・構成セルで残る。同時に名付けた都市もずれない`, () => {
      const spec = newPhase1({ seed, terrainVersion: 3 });
      const s = new HistorySession(buildPhase1(spec), spec, { ...DEFAULT_POLICY, tiers: [] });
      s.advance({ turns: 60 });
      const A = recs(s.history!);
      const fy = firstCultureRecords(s.history!).year;
      // 同時到達: 同じ記録の年に最初の民族が記録された州（同時に名付けた都市）が 2 つ以上ある
      const byYear = new Map<number, number>();
      for (const f of A.values()) if (f.kind === 'city') byYear.set(fy[f.province], (byYear.get(fy[f.province]) ?? 0) + 1);
      expect([...byYear.values()].some((n) => n >= 2)).toBe(true);
      s.advance({ turns: 120 });
      const B = recs(s.history!);
      expect(sameIn(A, B)).toEqual([]);
      expect(B.size).toBeGreaterThanOrEqual(A.size);
    });
  }

  it('巻き戻しと選択の変更: 巻き戻した時点までに名付けた地名は、別の選択で進めた歴史でも同じ識別子に同じ名前で残る', () => {
    const spec = newPhase1({ seed: 'isekai', terrainVersion: 3 });
    const s = new HistorySession(buildPhase1(spec), spec, { ...DEFAULT_POLICY, all: true, certain: 1.01 });
    const run = (x: HistorySession, year: number, pickLast: boolean) => {
      for (let k = 0; k < 10_000; k++) {
        if (x.advance({ untilYear: year }) !== 'card') return;
        const opts = x.pending!.options;
        x.resolve([pickLast ? opts[opts.length - 1].key : opts[0].key], () => 0.5);
      }
    };
    run(s, 900, true);
    const A = recs(s.history!);
    const r = s.rewind(600);
    const R = recs(r.history!);
    expect(R.size).toBeGreaterThan(0);
    expect(sameIn(R, A)).toEqual([]);
    run(r, 900, false);
    // 選択を変えた歴史（同じとは限らない）でも、巻き戻した時点までの地名は変わらない
    expect(r.choices.some((c, i) => c.year >= 600 && c.result !== s.choices.filter((x) => x.year >= 600)[i - r.choices.filter((x) => x.year < 600).length]?.result)).toBe(true);
    const C = recs(r.history!);
    expect(sameIn(R, C)).toEqual([]);
  });
});

// ------------------------------------------------------------------ 優先 3-6: 丸めの上限
describe('R7 P2-6 丸めの上限: 表示した上限は、浮動小数点の境界付近でも元の上限以上', () => {
  it('反例: v = 1.0000000001（2 桁）は 1 に下げず 1.1 にする。境界の直下・直上も元の値以上', () => {
    expect(ceilSig(1.0000000001, 2)).toBe(1.1);
    expect(ceilSig(1.0000000001, 2)).toBeGreaterThanOrEqual(1.0000000001);
    expect(ceilSig(0.9999999999, 2)).toBe(1);
    expect(ceilSig(1, 2)).toBe(1);
    expect(ceilSig(100.00000001, 2)).toBe(110);
    expect(ceilSig(9.9999999999, 2)).toBe(10);
    expect(ceilSig(0.0012000000001, 2)).toBe(0.0013);
  });

  it('境界の掃引: 有効数字 1〜4 桁、10^-6〜10^6 の各格子点の直上・直下で、表示値 ≥ 元の値、かつ桁数どおり、かつ必要以上に上げない', () => {
    for (const digits of [1, 2, 3, 4]) {
      for (let e = -6; e <= 6; e++) {
        for (let k = 10 ** (digits - 1); k < 10 ** digits; k += Math.max(1, Math.floor(10 ** (digits - 1) / 7))) {
          const grid = Number((k * 10 ** (e - digits + 1)).toPrecision(digits));
          for (const v of [grid * (1 + 1e-12), grid * (1 - 1e-12), grid + Number.EPSILON * grid * 4, grid]) {
            const c = ceilSig(v, digits);
            expect(c).toBeGreaterThanOrEqual(v);
            expect(Number(c.toPrecision(digits))).toBe(c);
            // 1 単位下げると元の値を下回る（切り上げの最小値）
            const unit = 10 ** (Math.floor(Math.log10(c * (1 - 1e-12))) - digits + 1);
            expect(Number((c - unit).toPrecision(digits))).toBeLessThan(v);
          }
        }
      }
    }
  });
});

// ------------------------------------------------------------------ 優先 3-7: 表示
describe('R7 P2-7 表示: 観測年と記録年・国教の代理・言語系譜の限界を title に頼らず本文に出す', () => {
  const read = (f: string) => readFileSync(new URL(`../../components/${f}`, import.meta.url), 'utf8');

  it('言語系譜の欄に「実在の系譜の再現ではない」を常に出す（国の言語・言語の詳細・国の詳細のポップアップ）', () => {
    expect(LINEAGE_NOTE).toContain('実在の言語の系譜の再現ではない');
    for (const f of ['NationTab.tsx', 'LoreSections.tsx', 'NationPopup.tsx']) expect(read(f)).toContain('{LINEAGE_NOTE}');
  });

  it('国教の代理の説明は title 属性ではなく本文に出す。観測年と記録年が違う計算値は表の本文に両方の年を出す', () => {
    const src = read('NationTab.tsx');
    expect(STATE_RELIGION_NOTE).toMatch(/制度として定めた国教.*計算していない/);
    expect(src).toContain('{term(STATE_RELIGION_NOTE)}'); // 41 周目: 画面の語（区画）に揃えて出す
    expect(src).not.toMatch(/title="首都の州の代表の宗教/);
    expect(src).toMatch(/>観測 \{f\.year\}年・記録 \{f\.recordedYear\}年/);
  });
});
