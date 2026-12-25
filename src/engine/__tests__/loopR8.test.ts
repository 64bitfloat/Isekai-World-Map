// ループ 8（Codex ラウンド 8 判定 8/10）の修正の反例テスト。
// 年・所有者・対象・役割を人工的にずらして、照合が検出することを確かめる（実生成で起きた不整合の証拠ではない）。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_STEP, HISTORY_YEARS, regionLabelOf, simulateHistory, snapshotAt, type Fact, type HistEvent, type History, type Snapshot } from '../history';
import { movedProvincesOf, personsOf, sameTurnMoves, transferRecorded, verifiedFall, verifiedSecession, verifiedSplit, verifiedTransfer } from '../persons';
import { conditionAudit, directionAfter, verifyEventRecord, CONDITION_AUDIT_SCOPE_NOTE } from '../claimAudit';
import { capitalInfo, reuseRefId, ruinsAt } from '../capitals';
import { groundsOf, implementationTechScan, medievalAudit, formatMedievalAudit } from '../medievalAudit';
import { buildGazetteer } from '../gazetteer';
import { HistorySession, parseSave } from '../historySession';
import { AUDIT_POLICY } from '../decisionAudit';
import { buildPhase1, newPhase1 } from '../continentSpec';
import { historyDigest, choicesDigest, digestDiff } from '../historyDigest';
import { getGrid } from '../sphere';
import { buildPointContext } from '../../ai/context';
import { NARRATIVE_HISTORY_DETAIL, NARRATIVE_HISTORY_NOTE, NARRATIVE_SCOPE_NOTE, REPLY_NOTE, checkReply, parseTurn } from '../../ai/common';
import type { Claim } from '../claims';

const world = generateWorld({ seed: 'isekai', terrainVersion: 3 });
const h = simulateHistory(world);
const Y = HISTORY_YEARS;

const withEvent = (k: number, e: HistEvent, hh: History = h): History => ({ ...hh, events: hh.events.map((x, i) => (i === k ? e : x)) });
const editFact = (e: HistEvent, label: string, patch: Partial<Fact>): HistEvent => ({ ...e, facts: e.facts!.map((f) => (f.label.startsWith(label) ? { ...f, ...patch } : f)) });
/** year の記録の州の所有者を書き換えた歴史 */
const withOwner = (year: number, edits: [number, number][], hh: History = h): History => ({
  ...hh, snapshots: hh.snapshots.map((s) => (s.year === year ? { ...s, owner: Int16Array.from(s.owner, (x, i) => edits.find(([p]) => p === i)?.[1] ?? x) } : s)),
});
const personsAt = (hh: History, k: number) => personsOf(hh).filter((p) => p.event === k);
const findK = (pred: (e: HistEvent) => boolean) => h.events.findIndex(pred);

// ------------------------------------------------------------------ 優先 1: 人物の照合に fact の時点と移転後の状態を結ぶ
describe('R8 P0 人物: fact の時点・移転の前後の記録・同じターンの別の移転を照合する', () => {
  const warK = findK((e) => e.kind === 'war' && verifiedTransfer(h, e) !== null && e.outcome!.gained.length >= 3);
  const submitK = findK((e) => e.kind === 'annex' && e.outcome?.how === 'submit' && verifiedTransfer(h, e) !== null);
  const annexK = findK((e) => e.kind === 'annex' && e.outcome?.how === 'peaceAnnex' && verifiedTransfer(h, e) !== null);
  const fallK = findK((e) => e.kind === 'fall' && verifiedFall(h, e) !== null);
  const civK = findK((e) => e.kind === 'civilwar' && verifiedSplit(h, e) !== null);
  const colK = findK((e) => e.kind === 'collapse' && verifiedSplit(h, e) !== null);
  const secK = findK((e) => e.kind === 'secession' && verifiedSecession(h, e) !== null);

  it('実際の年代記: 人物の根拠の計算値の時点は出来事の年で、移転は前後の記録で確かめ、同じターンの別の移転がない', () => {
    for (const k of [warK, submitK, annexK, fallK, civK, colK, secK]) expect(k).toBeGreaterThanOrEqual(0);
    let n = 0;
    for (const p of personsOf(h)) {
      if (p.event < 0 || p.role === 'founder') continue;
      const e = h.events[p.event];
      const byId = new Map((e.facts ?? []).map((f) => [f.id, f]));
      for (const d of p.reasons[0].deps ?? []) expect(byId.get(d)!.year).toBe(e.year);
      if (p.role === 'conqueror' && e.kind !== 'fall') {
        const v = verifiedTransfer(h, e)!;
        expect(transferRecorded(h, e, v.gained, v.loser, v.winner)).toBe(true);
        for (const i of v.gained) expect(snapshotAt(h, e.year).owner[i]).toBe(v.winner);
        n++;
      }
      if (p.role === 'rebel') {
        const v = verifiedSecession(h, e)!;
        const f = byId.get(v.factId)!;
        for (const m of f.members!) {
          const i = Number(m.slice(9));
          expect(snapshotAt(h, e.year - HISTORY_STEP).owner[i]).toBe(v.from);
          expect(snapshotAt(h, e.year).owner[i]).toBe(v.rebel);
        }
      }
    }
    expect(n).toBeGreaterThan(0);
  });

  it('同じ移転の二重記録（戦争と同じ年の講和の後の併合）は、同じターンの別の移転として扱わない', () => {
    const e = h.events[annexK];
    const war = h.events.find((x) => x.kind === 'war' && x.year === e.year && x.outcome?.winner === e.outcome!.winner && x.outcome?.loser === e.outcome!.loser);
    expect(war).toBeTruthy();
    expect(movedProvincesOf(war!).some((i) => e.outcome!.gained.includes(i))).toBe(true);
    expect(sameTurnMoves(h, e, e.outcome!.gained)).toBe(false);
  });

  it('反例（年）: 移転・服属・滅亡・分立・独立の計算値の観測年か記録年だけを別の年にすると、照合を通らず人物を置かない', () => {
    const cases: [number, string, (hh: History, e: HistEvent) => unknown][] = [
      [warK, '移転した州の総数', verifiedTransfer], [submitK, '小国の州数', verifiedTransfer], [annexK, '移転した州の総数', verifiedTransfer],
      [fallK, '首都を占領した国', verifiedFall], [fallK, '首都を失った後の残りの領土', verifiedFall],
      [civK, '自立した勢力の数', verifiedSplit], [colK, '分立した新しい国', verifiedSplit], [secK, '独立した州', verifiedSecession],
    ];
    for (const [k, label, verify] of cases) {
      const e = h.events[k];
      for (const patch of [{ year: e.year - HISTORY_STEP }, { year: e.year + HISTORY_STEP }, { recordedYear: e.year + HISTORY_STEP }]) {
        const bad = editFact(e, label, patch);
        expect(verify(h, bad), `${label} ${JSON.stringify(patch)}`).toBeNull();
        expect(personsAt(withEvent(k, bad), k)).toEqual([]);
      }
      // 年が合っていれば通る（反例の対照）
      expect(verify(h, e)).not.toBeNull();
    }
  });

  it('反例（移転後の所有者）: 事後の記録で勝者がその州を持っていなければ、前の記録・outcome・fact の一覧が合っていても語らない', () => {
    for (const k of [warK, submitK, annexK]) {
      const e = h.events[k];
      const o = e.outcome!;
      const hh = withOwner(e.year, [[o.gained[0], o.loser]]);
      expect(verifiedTransfer(hh, e)).toBeNull();
      expect(personsAt(withOwner(e.year, [[o.gained[0], o.loser]]), k)).toEqual([]);
      // 第三国が持っている場合も
      const third = h.polities.find((p) => p.id !== o.winner && p.id !== o.loser)!.id;
      expect(verifiedTransfer(withOwner(e.year, [[o.gained.at(-1)!, third]]), e)).toBeNull();
    }
  });

  it('反例（同じターンの別の移転）: 同じ年に別の出来事が同じ州を動かしていれば、前後の記録が合っていても判定できないので語らない', () => {
    for (const k of [warK, submitK]) {
      const e = h.events[k];
      const i = e.outcome!.gained[0];
      const other: HistEvent = { year: e.year, kind: 'secession', title: '注入した独立', chain: [], polities: [e.outcome!.winner], province: i,
        facts: [{ id: 'inj/f0', label: '独立した州（旧支配国から新国に移った州）', value: 1, members: [`province:${i}`], target: 'polity:0', year: e.year }] };
      const hh: History = { ...h, events: [...h.events, other] };
      expect(sameTurnMoves(hh, e, e.outcome!.gained)).toBe(true);
      expect(verifiedTransfer(hh, e)).toBeNull();
      // 別の年なら妨げない
      const hy: History = { ...h, events: [...h.events, { ...other, year: e.year + HISTORY_STEP }] };
      expect(verifiedTransfer(hy, e)).not.toBeNull();
    }
  });

  it('反例（滅亡）: 前の記録で負けた側が州を持っていなければ（すでに消えていた）語らない', () => {
    const e = h.events[fallK];
    const o = e.outcome!;
    const before = snapshotAt(h, e.year - HISTORY_STEP);
    const edits: [number, number][] = [];
    before.owner.forEach((x, i) => { if (x === o.loser) edits.push([i, o.winner]); });
    expect(verifiedFall(withOwner(e.year - HISTORY_STEP, edits), e)).toBeNull();
  });

  it('反例（分立）: この年の記録で新しい国が州を持たなければ祖を置かない。分立した州の移転が記録と合わなければその依存を付けない', () => {
    for (const k of [civK, colK]) {
      const e = h.events[k];
      const p0 = e.split!.parties[0];
      const edits: [number, number][] = [];
      snapshotAt(h, e.year).owner.forEach((x, i) => { if (x === p0) edits.push([i, e.split!.from]); });
      const hh = withOwner(e.year, edits);
      expect(verifiedSplit(hh, e)).toBeNull();
      expect(personsAt(hh, k)).toEqual([]);
    }
    const e = h.events[civK];
    const v = verifiedSplit(h, e)!;
    const moved = e.facts!.find((f) => f.label.startsWith('分立した州'))!;
    if (v.deps.includes(moved.id!)) {
      // 分立した州の一つを、前の記録で元の国の州でなくする → 分立した州の依存は外れる（祖の照合そのものは一覧の計算値で通る）
      const i = Number(moved.members![0].slice(9));
      const other = h.polities.find((p) => p.id !== e.split!.from && !e.split!.parties.includes(p.id))!.id;
      const v2 = verifiedSplit(withOwner(e.year - HISTORY_STEP, [[i, other]]), e);
      expect(v2?.deps.includes(moved.id!) ?? false).toBe(false);
    }
  });

  it('反例（独立）: 件数が同じでも、一覧の州が旧支配国から新国へ移っていなければ語らない（件数だけの照合では通っていた）', () => {
    const e = h.events[secK];
    const [nid, old] = e.polities;
    const f = e.facts!.find((x) => x.label.startsWith('独立した州'))!;
    const i = Number(f.members![0].slice(9));
    // 事後の記録で、その州は旧支配国のまま
    expect(verifiedSecession(withOwner(e.year, [[i, old]]), e)).toBeNull();
    // 前の記録で、その州はもともと新国の州（旧支配国から移っていない）
    expect(verifiedSecession(withOwner(e.year - HISTORY_STEP, [[i, nid]]), e)).toBeNull();
    // 一覧を、件数を変えずに別の州（新国に移っていない州）へ差し替える
    const stranger = snapshotAt(h, e.year).owner.findIndex((x, j) => x !== nid && !f.members!.includes(`province:${j}`));
    const swapped = editFact(e, '独立した州', { members: [`province:${stranger}`, ...f.members!.slice(1)] });
    expect(verifiedSecession(h, swapped)).toBeNull();
    expect(personsAt(withEvent(secK, swapped), secK)).toEqual([]);
  });
});

// ------------------------------------------------------------------ 優先 2-2: 計算済みの歴史の保証範囲
describe('R8 P1-2 計算済みの歴史: 段と題を fact・対象・時点に照合してから歴史の枠へ入れる。返答は未検証・創作扱い', () => {
  const warK = findK((e) => e.kind === 'war' && !!e.roles && !!e.claims && e.claims.length === e.chain.length);
  const e = h.events[warK];
  const A = e.roles!.attacker, B = e.roles!.defender;
  const nm = (p: number) => h.polities[p].name;
  const fA = e.facts!.find((f) => f.target === `polity:${A}`)!;
  const outsider = h.polities.find((p) => !e.polities.includes(p.id) && !h.polities.some((q) => q.id !== p.id && (q.name.includes(p.name) || p.name.includes(q.name))) && !h.religions.some((r) => r.name.includes(p.name)) && !h.cultures.some((c) => c.name.includes(p.name)))!;

  it('実際の年代記: 全出来事で、段は「照合した計算値・照合できない計算値・モデルと解釈」のどれか 1 つに入り、照合できない段・題は 0 件', () => {
    let computed = 0, interp = 0;
    const bad: string[] = [];
    h.events.forEach((x, k) => {
      const r = verifyEventRecord(h, k);
      expect(r.computed.length + r.unverified.length + r.interpretive.length).toBe(x.chain.length);
      if (r.titleProblem) bad.push(`#${k} 題: ${r.titleProblem}`);
      for (const u of r.unverified) bad.push(`#${k} ${u.text}: ${u.reason}`);
      computed += r.computed.length;
      interp += r.interpretive.length;
    });
    // ループ 10 の P1-2: 関係する国に同じ名前の別の国がある段（例「X が X に加勢」）は、役割の向きを ID で照合できないので照合できない段に分ける（名前の一致では通さない）
    const sameName = bad.filter((x) => x.includes('同じ名前の別の国'));
    // ループ 12 の P1-1: 差し込み値を元の計算状態（年ごとの記録の首都など）と照合できない段は、自己一致で通さず照合できない段に分ける（食い違いではなく照合不能）
    const ungrounded = bad.filter((x) => !sameName.includes(x) && x.slice(x.indexOf(': ') + 2).split(' / ').every((p) => p.startsWith('差し込み値を元の計算状態と照合できない') || p.startsWith('定型文の主張「')));
    // 次の作業 6 周目: 遷都した国が同じターンの後の出来事（併合・滅亡）でなくなり、この年の記録に首都がない遷都先の段（claimAudit.ts branchIssues の relocate）。
    // 前提（遷都先が国の州だったことと滅亡の年）は照合したうえで照合できない段に分ける（isekai の地形モデル 3 の調整後の歴史で 2 件。foundingRecords.test.ts で前提を確かめる）
    const endedSameTurn = bad.filter((x) => !sameName.includes(x) && !ungrounded.includes(x) && x.includes('遷都: 同じターンの後の出来事（併合・滅亡）で国がなくなり'));
    // 次の作業 9 周目: 同じターンに首都を何度も失った国の、前の遷都の遷都先の段（この年の記録の首都では確かめられない。版 23 の isekai でヴェラムナードゥ 820 年の 2 件。
    // 前提 = 同じ年・同じ国の後の遷都があり、記録の首都が最後の遷都先であることは foundingRecords.test.ts で確かめる）
    const movedAgainSameTurn = bad.filter((x) => !sameName.includes(x) && !ungrounded.includes(x) && !endedSameTurn.includes(x) && x.includes('遷都: 同じターンの後の出来事でまた首都が動き'));
    expect(bad.filter((x) => !sameName.includes(x) && !ungrounded.includes(x) && !endedSameTurn.includes(x) && !movedAgainSameTurn.includes(x))).toEqual([]);
    expect(endedSameTurn.length).toBeLessThanOrEqual(3);
    expect(movedAgainSameTurn.length).toBeLessThanOrEqual(3);
    expect(sameName.length).toBeLessThanOrEqual(5);
    // 次の作業 22 周目: 上限は緩めない。超えたときに切り分けられるよう、照合できない段の一覧を失敗の文に出す（版 28 の isekai で 11 件の既存の失敗）。
    // 22 周目追補: 11 件の原因（同じターンの途中の首都で決めた戦争の動機の民族・国教 8 件、同じターンの後で首都を失った遷都の分岐の巻き添え 3 件）に、
    // 記録の根拠（claimAudit.ts capitalAtEvent・nextCapitalLoss、滅亡・併合の lostCapital）を足した。上限・検査の条件は変えていない（nextP22b.test.ts）
    expect(ungrounded.length, `照合できない段（差し込み値）:\n${ungrounded.join('\n')}`).toBeLessThanOrEqual(10);
    expect(computed).toBeGreaterThan(1000);
    expect(interp).toBeGreaterThan(1000);
  });

  // 49 周目の CI の修正: 起きなかった独立の分岐カードの題に書いた同じ呼び名の別の州が残り、枯渇の段の州を ID に結べなかった（isekai 2450 年、版 31）
  it('魔導産業の衰退: 枯渇した鉱山の段の州の呼び名は、すべて枯渇した鉱山の州の ID に順に結ばれる', () => {
    let n = 0;
    for (const x of h.events) {
      if (x.kind !== 'decline') continue;
      n++;
      const dep = x.facts!.find((f) => f.label === '領内の枯渇した魔石鉱山')!.members!;
      expect((x.claims![0].regions ?? []).map((r) => `province:${r.province}`), `${x.year} 年 ${x.title}`).toEqual(dep.slice(0, 2));
    }
    expect(n).toBeGreaterThan(0);
  });

  it('反例: computed と型付けされた段でも、対象違い（依存の対象にない国名）・未来の時点の依存・依存なし・依存の欠落は歴史の枠に入れない', () => {
    const fFuture: Fact = { ...fA, id: `ev:${warK}/fx`, year: e.year + HISTORY_STEP };
    const steps: Claim[] = [
      { nature: 'computed', subject: 'earth', text: `${nm(outsider.id)}が${nm(A)}を助けた`, deps: [fA.id!] },
      { nature: 'computed', subject: 'earth', text: `${nm(A)}の値（未来の観測）`, deps: [fFuture.id!] },
      { nature: 'computed', subject: 'earth', text: `${nm(A)}は勝った`, deps: [] },
      { nature: 'computed', subject: 'earth', text: `${nm(A)}は勝った`, deps: ['ev:999999/f0'] },
      { nature: 'computed', subject: 'earth', text: `${nm(A)}の王は${nm(B)}の謀略を恐れたと考えられる`, deps: [fA.id!] },
    ];
    const hh = withEvent(warK, { ...e, facts: [...e.facts!, fFuture], chain: steps.map((c) => c.text), claims: steps });
    const r = verifyEventRecord(hh, warK);
    expect(r.computed).toEqual([]);
    expect(r.unverified.map((x) => x.text)).toEqual(steps.slice(0, 4).map((c) => c.text));
    expect(r.unverified[0].reason).toContain(nm(outsider.id));
    expect(r.unverified[1].reason).toMatch(/時点/);
    // 因果・解釈の語を含む段は、モデル・解釈の欄へ
    expect(r.interpretive.map((x) => x.text)).toEqual([steps[4].text]);
  });

  it('反例: 題に出来事と関係のない国名・計算していない出来事の語があれば、題を歴史の枠に出さない', () => {
    expect(verifyEventRecord(withEvent(warK, { ...e, title: `${outsider.name}・${e.title}` }), warK).titleProblem).toContain(outsider.name);
    expect(verifyEventRecord(withEvent(warK, { ...e, title: `${nm(A)}の疫病` }), warK).titleProblem).toContain('疫病');
    expect(verifyEventRecord(h, warK).titleProblem).toBeNull();
  });

  it('地点の文脈の年代記の記録は照合した記録で、物語の計算済みの歴史もそれを使う', () => {
    const snap = snapshotAt(h, Y);
    const pol = [...new Set(h.events.flatMap((x) => x.polities))].find((p) => snap.capital[p] >= 0)!;
    const cell = h.map.provinces[snap.capital[pol]].center;
    const g = getGrid();
    const ctx = buildPointContext(world, h, cell % g.W, Math.floor(cell / g.W), Y);
    const recs = ctx.evidence.filter((x) => x.event);
    expect(recs.length).toBeGreaterThan(0);
    for (const x of recs) expect(x.event).toEqual(verifyEventRecord(h, x.event!.index));
    const chron = ctx.evidence.find((x) => x.label.startsWith('この国の年代記: '))!;
    const turn = parseTurn(ctx, JSON.stringify({ reply: '', proposals: [], narrative: [{ text: '王は都を治めた。', evidence: [chron.id] }] }));
    expect(turn.history![0]).toEqual(verifyEventRecord(h, chron.event!.index));
    expect(NARRATIVE_HISTORY_NOTE + NARRATIVE_HISTORY_DETAIL).toMatch(/照合したものだけ/);
  });

  it('反例: 返答（reply）に「疫病で国が滅んだ」と書いても通常の本文にせず、未検証・創作扱いで警告する', () => {
    const snap = snapshotAt(h, Y);
    const cell = h.map.provinces[snap.capital.findIndex((c) => c >= 0)].center;
    const g = getGrid();
    const ctx = buildPointContext(world, h, cell % g.W, Math.floor(cell / g.W), Y);
    const turn = parseTurn(ctx, JSON.stringify({ reply: '昔、この国は疫病で滅んだ。地震もあった。', proposals: [] }));
    expect(turn.replyCheck!.status).toBe('unverified');
    expect(turn.replyCheck!.unmodeled).toEqual(['疫病', '地震']);
    expect(turn.replyCheck!.note).toContain('計算していない');
    expect(checkReply('この土地は肥沃です。').unmodeled).toEqual([]);
    expect(checkReply('この土地は肥沃です。').note).toBe(REPLY_NOTE);
    expect(REPLY_NOTE).toMatch(/未検証・創作扱い/);
    expect(NARRATIVE_SCOPE_NOTE).toMatch(/返答（reply）の文は根拠の照合をしないので「未検証・創作扱い」/);
    const src = readFileSync(new URL('../../components/AiPanel.tsx', import.meta.url), 'utf8');
    expect(src).toContain('m.replyCheck ?? checkReply(m.text)');
    expect(src).toContain('計算済みの歴史に入れない段');
    expect(src).toContain('r.titleProblem');
  });
});

// ------------------------------------------------------------------ 優先 2-3: 条件監査
describe('R8 P1-3 条件の監査: 等号の境界・複数の国の役割・州の ID・分岐の結果。照合できない段は件数と理由を残す', () => {
  const audit = conditionAudit(h);
  const warK = findK((e) => e.kind === 'war' && !!e.roles && !!e.claims && e.claims.length === e.chain.length && e.success === true && !!e.outcome?.gained.length);
  const e = h.events[warK];
  const A = e.roles!.attacker, B = e.roles!.defender;
  const nm = (p: number) => h.polities[p].name;
  const synth = (facts: Fact[], claims: Claim[], patch: Partial<HistEvent> = {}): History =>
    withEvent(warK, { ...e, ...patch, facts, evidence: [], chain: claims.map((c) => c.text), claims });
  const mine = (hh: History) => conditionAudit(hh).issues.filter((x) => x.event === warK);

  it('実際の年代記（isekai）: 問題 0 件。照合した数（役割・州・分岐）と、照合できない段・数量の件数と理由を持つ', () => {
    expect(audit.issues).toEqual([]);
    expect(audit.checked.polityRoles).toBeGreaterThan(0);
    expect(audit.checked.regions).toBeGreaterThan(0);
    expect(audit.checked.branches).toBeGreaterThan(0);
    const steps = audit.unverifiable.find((x) => x.unit === '段' && x.reason.startsWith('照合できない段'))!;
    expect(steps.count).toBeGreaterThan(0);
    expect(steps.count).toBeLessThan(audit.checked.steps);
    for (const x of audit.unverifiable) { expect(x.reason.length).toBeGreaterThan(0); expect(Number.isInteger(x.count)).toBe(true); }
    expect(CONDITION_AUDIT_SCOPE_NOTE).toMatch(/0 件に含めず/);
  });

  it('反例（等号の境界）: 値と閾値がともに 1.2 で「基準を上回った」は検出し、「以上」は検出しない', () => {
    const f: Fact = { id: `ev:${warK}/f0`, label: '局地的な兵力比', value: 1.2, test: '≥ 1.2', threshold: 1.2, met: true, target: `polity:${A}`, year: e.year };
    const mk = (word: string) => {
      const text = `${nm(A)}の兵力比 1.20 ${word}`;
      return synth([f], [{ nature: 'computed', subject: 'earth', text, deps: [f.id!], quantities: [{ factId: f.id!, meaning: f.label, unit: '', target: f.target!, year: f.year!, role: 'value', form: 'fixed', digits: 2, precision: 0.01, display: '1.20', at: text.indexOf('1.20') }] }]);
    };
    expect(mine(mk('で基準を上回った')).some((x) => x.problem.includes('等号の境界'))).toBe(true);
    expect(mine(mk('で基準を超えた')).some((x) => x.problem.includes('等号の境界'))).toBe(true);
    expect(mine(mk('で基準以上だった'))).toEqual([]);
    expect(directionAfter('で基準以上')).toMatchObject({ dir: 'up', strict: false });
    expect(directionAfter('で基準を上回った')).toMatchObject({ dir: 'up', strict: true });
    // 等号でない値なら厳密な比較は問題にしない
    const f2 = { ...f, value: 1.3 };
    const text = `${nm(A)}の兵力比 1.30 で基準を上回った`;
    expect(mine(synth([f2], [{ nature: 'computed', subject: 'earth', text, deps: [f2.id!], quantities: [{ factId: f2.id!, meaning: f2.label, unit: '', target: f2.target!, year: f2.year!, role: 'value', form: 'fixed', digits: 2, precision: 0.01, display: '1.30', at: text.indexOf('1.30') }] }]))).toEqual([]);
  });

  it('反例（複数の国）: 「A 国が B 国を攻めた」が A 国だけを対象とする条件に依存していれば、B 国を支持する依存がないことを検出する', () => {
    const fA: Fact = { id: `ev:${warK}/f0`, label: '動機の重みの合計', value: 1, test: '≥ 0.4', threshold: 0.4, met: true, target: `polity:${A}`, year: e.year };
    const fB: Fact = { id: `ev:${warK}/f1`, label: '防衛側の兵力', value: 1, test: '> 0', threshold: 0, met: true, target: `polity:${B}`, year: e.year };
    const text = `${nm(A)}が${nm(B)}を攻めた`;
    const bad = mine(synth([fA, fB], [{ nature: 'computed', subject: 'earth', text, deps: [fA.id!] }, { nature: 'computed', subject: 'earth', text: `${nm(B)}は守った`, deps: [fB.id!] }]));
    expect(bad.some((x) => x.step === 0 && x.problem.includes(nm(B)) && x.problem.includes('複数の国'))).toBe(true);
    // 両国の計算値に依存していれば通る
    expect(mine(synth([fA, fB], [{ nature: 'computed', subject: 'earth', text, deps: [fA.id!, fB.id!] }]))).toEqual([]);
  });

  it('反例（州の ID）: 段に書いた州の呼び名が、依存する計算値の州の対象と違う州なら検出する', () => {
    const P = h.map.provinces;
    const t = e.roles!.province;
    const other = P.findIndex((_, i) => regionLabelOf(h, i) !== regionLabelOf(h, t));
    const f: Fact = { id: `ev:${warK}/f0`, label: '争う州の価値', value: 1, test: '> 0', threshold: 0, met: true, target: `province:${t}`, year: e.year };
    const ok = `${regionLabelOf(h, t)}を争った`;
    const ng = `${regionLabelOf(h, other)}を争った`;
    // ループ 9: 呼び名は生成時の州 ID（claim.regions）で照合する（呼び名どうしでは比べない）
    expect(mine(synth([f], [{ nature: 'computed', subject: 'earth', text: ok, deps: [f.id!], regions: [{ at: 0, label: regionLabelOf(h, t), province: t }] }]))).toEqual([]);
    expect(mine(synth([f], [{ nature: 'computed', subject: 'earth', text: ng, deps: [f.id!], regions: [{ at: 0, label: regionLabelOf(h, other), province: other }] }])).some((x) => x.problem.includes('段に書いた州'))).toBe(true);
  });

  it('反例（分岐の結果）: 勝敗の乱数の成否・勝敗・勝者・段に書いた勝者のどれかが食い違えば検出する', () => {
    const roll = e.facts!.find((f) => f.label.startsWith('勝敗の乱数'))!;
    const base = conditionAudit(withEvent(warK, e)).issues.filter((x) => x.event === warK);
    expect(base).toEqual([]);
    const flipRoll = editFact(e, '勝敗の乱数', { met: !roll.met });
    expect(conditionAudit(withEvent(warK, flipRoll)).issues.some((x) => x.event === warK && x.problem.includes('勝敗の乱数の成否'))).toBe(true);
    const flipWinner: HistEvent = { ...e, outcome: { ...e.outcome!, winner: B, loser: A } };
    expect(conditionAudit(withEvent(warK, flipWinner)).issues.some((x) => x.event === warK && x.problem.includes('outcome.winner'))).toBe(true);
    const k = e.claims!.findIndex((c) => (c.deps ?? []).includes(roll.id!));
    const wrongText = e.claims![k].text.replace(`${nm(A)}が勝利`, `${nm(B)}が防衛に成功`);
    const flipText: HistEvent = { ...e, chain: e.chain.map((t, j) => (j === k ? wrongText : t)), claims: e.claims!.map((c, j) => (j === k ? { ...c, text: wrongText } : c)) };
    expect(conditionAudit(withEvent(warK, flipText)).issues.some((x) => x.event === warK && x.problem.includes('勝敗の段'))).toBe(true);
  });
});

// ------------------------------------------------------------------ 優先 2-4: 遺跡の根拠を別々に
describe('R8 P1-4 遺跡: 成立・滅亡・前後の首都記録を別々の根拠にし、首都なしと別の州を区別する', () => {
  const ruins = ruinsAt(h, Y);
  // 次の作業 22 周目: 反例に使う「滅亡前の首都の記録が別の州で、後に首都になった遺跡」は歴史（シード）による。
  // isekai の歴史に例がないとき（版 28 で既存の失敗 3 件。上限や検査は変えていない）は、同じ条件の例を固定の順のシードから探して使う。
  // 照合の内容（前の記録を −1 にした反例・首都の詳細の参照の分け方）は例のある歴史でそのまま確かめる
  const PICK_SEEDS = ['alpha', 'bravo', 'charlie', 'delta', 'echo'];
  const reusePick = (hh: History) => ruinsAt(hh, Y).flatMap((r) => r.reused.filter((u) => u.after && u.prior?.kind === 'other').map((u) => ({ r, u, hh })))[0];
  let pickMemo: ReturnType<typeof reusePick> | null | undefined;
  const findPick = () => {
    if (pickMemo !== undefined) return pickMemo;
    pickMemo = reusePick(h) ?? null;
    for (const seed of PICK_SEEDS) {
      if (pickMemo) break;
      pickMemo = reusePick(simulateHistory(generateWorld({ seed, terrainVersion: 3 }))) ?? null;
    }
    if (pickMemo && pickMemo.hh !== h) console.info(`[loopR8] 遺跡の反例: isekai に例がないため ${pickMemo.hh.world.params.seed} の歴史の例を使う（${pickMemo.hh.polities[pickMemo.r.polity]?.name} → ${pickMemo.hh.polities[pickMemo.u.polity]?.name}、${pickMemo.u.year} 年）`);
    return pickMemo;
  };

  it('後の首都化の結論は、滅亡・前の根拠・後の記録の 3 つの別の根拠（対象・年）に依存する', () => {
    let n = 0;
    for (const r of ruins) for (const u of r.reused) {
      const late = r.reasons.find((c) => c.ref?.id === reuseRefId(r.polity, u.polity))!;
      expect(late.ref!.year).toBe(u.year);
      expect(late.ref!.target).toBe(`polity:${u.polity},province:${r.province}`);
      if (!u.after) { expect(r.reasons.some((c) => c.ref?.id === reuseRefId(r.polity, u.polity, 'after'))).toBe(false); continue; }
      n++;
      const prior = r.reasons.find((c) => c.ref?.id === reuseRefId(r.polity, u.polity, 'prior'))!;
      const after = r.reasons.find((c) => c.ref?.id === reuseRefId(r.polity, u.polity, 'after'))!;
      expect(after.deps).toEqual([`ruin:${r.polity}/fell`, prior.ref!.id, late.ref!.id]);
      expect(prior.ref!.year).toBe(u.prior!.year);
      if (u.prior!.kind === 'founded') expect(prior.ref!.year).toBe(h.polities[u.polity].founded);
      else expect(snapshotAt(h, u.prior!.year).capital[u.polity] ?? -1).toBe(u.prior!.kind === 'none' ? -1 : (u.prior as { province: number }).province);
      // 結論の文だけが「滅亡の後に首都になった」と書く（ループ 9: 区間内に少なくとも一度、の形）
      expect(after.text).toContain('少なくとも一度この州が首都になった');
      expect(late.text).not.toContain('首都になった（');
    }
    expect(n).toBeGreaterThan(0);
    expect(findPick(), `isekai と ${PICK_SEEDS.join('・')} のどの歴史にも、滅亡前の首都の記録が別の州で後に首都になった遺跡がない`).toBeTruthy();
  }, 600_000);

  it('反例: 前の記録の首都を −1（首都なし）にすると「首都の記録がない」と書き、「別の州」とは書かない', () => {
    const { r, u, hh } = findPick()!;
    const py = u.prior!.year;
    const snaps: Snapshot[] = hh.snapshots.map((s) => (s.year === py ? { ...s, capital: Int32Array.from(s.capital, (c, id) => (id === u.polity ? -1 : c)) } : s));
    const r2 = ruinsAt({ ...hh, snapshots: snaps }, Y).find((x) => x.polity === r.polity)!;
    const u2 = r2.reused.find((x) => x.polity === u.polity)!;
    expect(u2.prior).toEqual({ kind: 'none', year: py });
    const prior = r2.reasons.find((c) => c.ref?.id === reuseRefId(r.polity, u.polity, 'prior'))!;
    expect(prior.text).toContain('首都の記録がない');
    expect(prior.text).not.toContain('別の州');
    expect(prior.ref!.target).toBe(`polity:${u.polity}`);
    expect(r2.reasons.find((c) => c.ref?.id === reuseRefId(r.polity, u.polity, 'after'))!.text).toContain('首都なし');
    // 元の（別の州の）記録は、その州を対象に含める
    const prior0 = r.reasons.find((c) => c.ref?.id === reuseRefId(r.polity, u.polity, 'prior'))!;
    expect(prior0.text).toContain('別の州');
    expect(prior0.ref!.target).toBe(`polity:${u.polity},province:${(u.prior as { province: number }).province}`);
  }, 600_000);

  it('首都の詳細（capitalInfo）も、滅亡・滅亡前の首都の記録・後の記録・前の根拠を別々の参照で示す（1 つの参照にまとめない）', () => {
    const { r, u, hh } = findPick()!;
    const info = capitalInfo(hh, u.polity, u.year)!;
    expect(info.ruin?.polity).toBe(r.polity);
    const ids = info.facts.map((c) => c.ref?.id);
    for (const id of [`ruin:${r.polity}/fell`, `ruin:${r.polity}/seen`, reuseRefId(r.polity, u.polity), reuseRefId(r.polity, u.polity, 'prior'), reuseRefId(r.polity, u.polity, 'after')]) expect(ids).toContain(id);
    const years = new Set(info.facts.filter((c) => c.ref?.id?.startsWith(`ruin:${r.polity}/`)).map((c) => c.ref!.year));
    expect(years.size).toBeGreaterThanOrEqual(3);
    // 複数の年を含む旧形式の 1 文（滅亡年・観測年・後の記録年を 1 つの参照で）は出さない
    expect(info.facts.some((c) => c.text.includes('滅亡前に最後に記録された首都（') && c.text.includes('年の記録で一致'))).toBe(false);
  }, 600_000);
});

// ------------------------------------------------------------------ 優先 2-5: 架空要素・地球の知見と仮定・中世上限
describe('R8 P1-5 架空要素の範囲・地球の知見と仮定の区別・実装と表示の中世上限', () => {
  const ROOT = new URL('../../../', import.meta.url);
  const srcFiles = (dir: string): { path: string; text: string }[] => readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === '__tests__' ? [] : srcFiles(p);
    return /\.(ts|tsx)$/.test(n) ? [{ path: p.slice(ROOT.pathname.length), text: readFileSync(p, 'utf8') }] : [];
  });

  it('思想・要件に、独立した架空要素はマナ・魔石・魔族だけで、霊草・魔獣・地脈の泉水・魔境はそこから導出する扱いを明記する', () => {
    const doc = readFileSync(new URL('docs/思想・要件.md', ROOT), 'utf8');
    expect(doc).toContain('### 架空要素の範囲');
    expect(doc).toContain('マナ・魔石・魔族の 3 つだけ');
    for (const w of ['霊草', '魔獣の角・皮・魔核', '地脈の泉水', '魔境', '魔物・魔獣']) expect(doc).toContain(w);
  });

  it('監査表の全行に、地球由来の知見と調整用の仮定を分けて付ける（未分類なし）。仮定の係数は実証の根拠がないと書く', () => {
    const rows = medievalAudit();
    for (const r of rows) {
      expect(r.grounds, r.name).toBeTruthy();
      expect(r.grounds!.earth).not.toBe('（未分類）');
      expect(r.grounds!.assumption).not.toBe('（未分類）');
    }
    const crisis = rows.find((r) => r.name === '王位継承の危機')!;
    expect(crisis.grounds!.assumption).toMatch(/×0\.45.*実証的な根拠はない/);
    expect(rows.filter((r) => r.source?.startsWith('specialty:mana') || r.name.includes('霊草')).every((r) => r.grounds!.earth.startsWith('架空'))).toBe(true);
    expect(groundsOf({ ...crisis, grounds: undefined }).earth).toContain('継承');
    expect(formatMedievalAudit(rows)).toContain('| 地球由来の知見 | 調整用の仮定 |');
  });

  it('実装（src の全ソース）と表示の文（年代記・人物・地名・遺跡・首都）に、中世より後の技術・計算していない出来事の語はない（否定の文脈は許可して理由を残す）', () => {
    const files = srcFiles(new URL('src', ROOT).pathname);
    expect(files.length).toBeGreaterThan(50);
    const display: { where: string; text: string }[] = [];
    h.events.forEach((x, k) => display.push({ where: `年代記 ev:${k}`, text: [x.title, ...x.chain, ...(x.facts ?? []).map((f) => f.label)].join(' ') }));
    for (const p of personsOf(h)) display.push({ where: `人物 ${p.id}`, text: [p.name, p.title, ...p.reasons.map((c) => c.text)].join(' ') });
    for (const f of buildGazetteer(h).features) display.push({ where: `地名 ${f.key}`, text: [f.name, f.etymology, f.stats, ...(f.chain ?? [])].join(' ') });
    for (const r of ruinsAt(h, Y)) display.push({ where: `遺跡 ${r.polity}`, text: r.reasons.map((c) => c.text).join(' ') });
    const snap = snapshotAt(h, Y);
    snap.capital.forEach((c, id) => { if (c >= 0) { const info = capitalInfo(h, id, Y)!; display.push({ where: `首都 ${id}`, text: [...info.facts, ...info.rule, ...info.chain].map((x) => x.text).join(' ') }); } });
    const scan = implementationTechScan(files, display);
    expect(scan.hits).toEqual([]);
    expect(scan.allowed.length).toBeGreaterThan(0);
    for (const a of scan.allowed) expect(a.reason.length).toBeGreaterThan(0);
    // 反例: 否定の文脈のない「大砲」「印刷機」「伝染病」は検出する（「疫病」は次の作業 53 周目から計算しているので、実装の文の探索から外れた。出来事・物語での検査は nextP53）
    const neg = implementationTechScan([{ path: 'x.ts', text: "const a = '城壁を大砲で崩した';\nconst b = '印刷機で布告を刷った';\nconst c = '伝染病が広がった';" }]);
    expect(neg.hits.map((x) => x.where)).toEqual(['x.ts:1', 'x.ts:2', 'x.ts:3']);
  });
});

// ------------------------------------------------------------------ 優先 3-6: 保存・再生の比較（fact・依存・役割を含む）
describe('R8 P2-6 保存と再生: 選択ありの歴史を、計算値・依存・役割・全記録・選択の全項目で比べる', () => {
  it('選択あり（交互に選ぶ）で 800 年まで進め、保存 → JSON → 読み直し → 再生の前後で要約がすべて一致する。改ざんは要約の差で検出する', () => {
    const spec = newPhase1({ seed: 'isekai', terrainVersion: 3 });
    const w = buildPhase1(spec);
    const s = new HistorySession(w, spec, AUDIT_POLICY);
    for (let n = 0; n < 50_000; n++) {
      if (s.advance({ untilYear: 800 }) !== 'card') break;
      const opts = s.pending!.options;
      s.resolve(n % 3 === 0 ? [opts[0].key] : n % 3 === 1 ? opts.map((o) => o.key) : [], () => (n * 0.618) % 1);
    }
    expect(s.choices.length).toBeGreaterThan(0);
    const r = HistorySession.restore(w, parseSave(JSON.parse(JSON.stringify(s.save())))!);
    expect(r.mismatch ?? null).toBeNull();
    const a = historyDigest(s.history!), b = historyDigest(r.history!);
    expect(digestDiff(a, b)).toEqual([]);
    expect(choicesDigest(s.choices)).toBe(choicesDigest(r.choices));
    // 要約の感度: 計算値の対象・段の依存・役割・全記録を 1 か所だけ変えると、その項目だけ違う
    const hh = r.history!;
    const k = hh.events.findIndex((e) => e.kind === 'war' && e.roles && e.facts?.length && e.claims?.some((c) => c.deps?.length));
    const e = hh.events[k];
    const mut = (ev: HistEvent): History => ({ ...hh, events: hh.events.map((x, i) => (i === k ? ev : x)) });
    expect(digestDiff(a, historyDigest(mut({ ...e, facts: e.facts!.map((f, j) => (j === 0 ? { ...f, target: 'polity:99999' } : f)) })))).toEqual(['facts']);
    const ci = e.claims!.findIndex((c) => c.deps?.length);
    expect(digestDiff(a, historyDigest(mut({ ...e, claims: e.claims!.map((c, j) => (j === ci ? { ...c, deps: c.deps!.slice(1) } : c)) })))).toEqual(['claims']);
    expect(digestDiff(a, historyDigest(mut({ ...e, roles: { ...e.roles!, allies: [...e.roles!.allies, 99999] } })))).toEqual(['roles']);
    const snaps = hh.snapshots.map((x, j) => (j === 1 ? { ...x, crystalStock: Float32Array.from(x.crystalStock, (v, i) => (i === 0 ? v + 1 : v)) } : x));
    expect(digestDiff(a, historyDigest({ ...hh, snapshots: snaps }))).toEqual(['snapshots']);
  }, 600_000);
});
