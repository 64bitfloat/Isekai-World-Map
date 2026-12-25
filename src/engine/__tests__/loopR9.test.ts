// ループ 9（Codex ラウンド 9 判定 8/10）の修正の反例テスト。
// 似た別の出来事・役割の反転・同じ呼び名の別の州などを人工的に注入して、照合が検出することを確かめる（実生成で起きた不整合の証拠ではない）。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_YEARS, regionLabelOf, simulateHistory, type Fact, type HistEvent, type History } from '../history';
import { personsOf, sameTransfer, sameTurnMoves, transferRecorded, verifiedSecession, verifiedTransfer } from '../persons';
import {
  CAUSAL_TERMS, CONDITION_AUDIT_SCOPE_NOTE, UNMODELED_RECORD_TERMS, VERIFIED_RECORD_SCOPE, branchIssues, conditionAudit, expectedTitle, regionCheck, roleDirection, verifyEventRecord,
} from '../claimAudit';
import { capitalInfo, reuseRefId, ruinsAt } from '../capitals';
import { EARTH_SOURCES, GROUNDS_NOTE, MEDIEVAL_SCAN_LIMITS, formatAuditScope, formatMedievalAudit, medievalAudit } from '../medievalAudit';
import { DIGEST_SCOPE, digestDiff, historyDigest } from '../historyDigest';
import { NARRATIVE_HISTORY_DETAIL, NARRATIVE_HISTORY_NOTE } from '../../ai/common';
import type { Claim } from '../claims';

const world = generateWorld({ seed: 'isekai', terrainVersion: 3 });
const h = simulateHistory(world);
const Y = HISTORY_YEARS;
const nm = (p: number) => h.polities[p].name;
const withEvent = (k: number, e: HistEvent, hh: History = h): History => ({ ...hh, events: hh.events.map((x, i) => (i === k ? e : x)) });
const addEvent = (e: HistEvent, hh: History = h): History => ({ ...hh, events: [...hh.events, e] });
const personsAt = (hh: History, k: number) => personsOf(hh).filter((p) => p.event === k);
const findK = (pred: (e: HistEvent) => boolean) => h.events.findIndex(pred);
const byIdOf = (e: HistEvent) => new Map([...(e.facts ?? []), ...(e.evidence ?? []).flatMap((m) => m.facts)].filter((f) => f.id).map((f) => [f.id!, f]));

// ------------------------------------------------------------------ 優先 1: P0 人物の移転照合をイベント ID で閉じる
describe('R9 P0 人物: 同じ出来事・同じ移転の二重記録をイベント ID で識別し、似た別の出来事を同一視しない', () => {
  const annexK = findK((e) => e.kind === 'annex' && e.outcome?.how === 'peaceAnnex' && verifiedTransfer(h, e) !== null);
  const annex = h.events[annexK];
  const warK = h.events.findIndex((x) => x.id === annex.transferOf);
  const war = h.events[warK];

  it('実際の年代記: 出来事の ID は一意で、講和の後の併合はすべて同じ年の戦争の ID を結び、勝者・敗者・州の一覧が同じ', () => {
    const ids = h.events.map((e) => e.id);
    expect(ids.every((x) => typeof x === 'string')).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    h.events.forEach((e, k) => expect(e.id).toBe(`ev:${k}`));
    const annexes = h.events.filter((e) => e.kind === 'annex' && e.outcome?.how === 'peaceAnnex');
    expect(annexes.length).toBeGreaterThan(0);
    for (const a of annexes) {
      const w = h.events.find((x) => x.id === a.transferOf)!;
      expect(w.kind).toBe('war');
      expect(w.year).toBe(a.year);
      expect(sameTransfer(a, w)).toBe(true);
    }
    // 服属・ほかの出来事は結ばない
    expect(h.events.filter((e) => e.transferOf !== undefined).every((e) => e.kind === 'annex' && e.outcome?.how === 'peaceAnnex')).toBe(true);
    expect(warK).toBeGreaterThanOrEqual(0);
    expect(sameTurnMoves(h, annex, annex.outcome!.gained)).toBe(false);
    expect(sameTurnMoves(h, war, war.outcome!.gained)).toBe(false);
  });

  it('反例（似た別の出来事）: 年・種類・題・州・勝者・敗者・州の一覧がすべて同じでも、ID が違う出来事は別の移転として扱い、人物を置かない', () => {
    // 旧来の照合（年・種類・題・州で同じ出来事とする）なら同一視して見逃していた
    const twin: HistEvent = { ...war, id: 'ev:inj-twin' };
    const hh = addEvent(twin);
    expect(sameTurnMoves(hh, war, war.outcome!.gained)).toBe(true);
    expect(verifiedTransfer(hh, war)).toBeNull();
    expect(verifiedTransfer(hh, annex)).toBeNull();
    expect(personsAt(hh, warK)).toEqual([]);
    // ID のない写しも別の出来事
    const { id: _drop, ...noId } = war;
    void _drop;
    expect(sameTurnMoves(addEvent(noId as HistEvent), war, war.outcome!.gained)).toBe(true);
  });

  it('反例（別の種類で勝者・敗者・州の一覧が同じ）: 戦争と明示的に結ばれていない併合は、同じ移転の二重記録として扱わない', () => {
    // transferOf がない・別の戦争を指す・別の年の戦争を指す
    for (const patch of [{ transferOf: undefined }, { transferOf: 'ev:999999' }]) {
      const other: HistEvent = { ...annex, id: 'ev:inj-annex', ...patch };
      expect(sameTransfer(other, war)).toBe(false);
      expect(sameTurnMoves(addEvent(other), war, war.outcome!.gained)).toBe(true);
      expect(verifiedTransfer(addEvent(other), war)).toBeNull();
    }
    // 服属（how = submit）として同じ一覧を記録した別の出来事
    const submit: HistEvent = { ...annex, id: 'ev:inj-submit', title: annex.title, outcome: { ...annex.outcome!, how: 'submit' } };
    expect(sameTransfer(submit, war)).toBe(false);
    expect(sameTurnMoves(addEvent(submit), war, war.outcome!.gained)).toBe(true);
  });

  it('反例（役割の反転）: ID で結ばれていても、勝者と敗者が入れ替わっていれば二重記録ではない（照合できない側に倒す）', () => {
    const flipped: HistEvent = { ...annex, outcome: { ...annex.outcome!, winner: annex.outcome!.loser, loser: annex.outcome!.winner } };
    expect(sameTransfer(flipped, war)).toBe(false);
    const hh = withEvent(annexK, flipped);
    expect(sameTurnMoves(hh, war, war.outcome!.gained)).toBe(true);
    expect(verifiedTransfer(hh, war)).toBeNull();
    // 州の一覧が違う（1 州足りない）
    const short: HistEvent = { ...annex, outcome: { ...annex.outcome!, gained: annex.outcome!.gained.slice(1) } };
    expect(sameTransfer(short, war)).toBe(false);
  });

  it('反例（ID がない）: 出来事に安定 ID がなければ、前後の記録が合っていても判定できないので人物を置かない', () => {
    const { id: _a, ...warNoId } = war;
    void _a;
    const e = warNoId as HistEvent;
    expect(transferRecorded(withEvent(warK, e), e, war.outcome!.gained, war.outcome!.loser, war.outcome!.winner)).toBe(false);
    expect(verifiedTransfer(withEvent(warK, e), e)).toBeNull();
    expect(personsAt(withEvent(warK, e), warK)).toEqual([]);
    // 併合の transferOf が消えると、戦争の移転も同じターンの別の移転として判定できなくなる
    const { transferOf: _t, ...annexNoLink } = annex;
    void _t;
    const hh = withEvent(annexK, annexNoLink as HistEvent);
    expect(verifiedTransfer(hh, war)).toBeNull();
    // 独立も ID がなければ語らない
    const secK = findK((x) => x.kind === 'secession' && verifiedSecession(h, x) !== null);
    const { id: _s, ...secNoId } = h.events[secK];
    void _s;
    expect(verifiedSecession(withEvent(secK, secNoId as HistEvent), secNoId as HistEvent)).toBeNull();
  });

  it('版: 出来事に安定 ID・移転の結び・題の構造化記録を足したので歴史エンジンの版は 14（乱数の版は 3 のまま）', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(14); // ループ 11 で 15 に上げた（loopR11.test.ts）
    expect(HISTORY_RNG_VERSION).toBeGreaterThanOrEqual(3); // 次の作業 17 周目で 4（nextP17.test.ts で確かめる）
  });
});

// ------------------------------------------------------------------ 優先 2-2: 歴史枠の保証
describe('R9 P1-2 歴史枠: 題を構造化記録から作り直して照合し、段の未計算の出来事・因果の接続・役割の向きを検査する', () => {
  const warK = h.events.findIndex((e, k) => e.kind === 'war' && !!e.roles && e.success === true && !!e.outcome?.gained.length && verifyEventRecord(h, k).computed.length > 0);
  const e = h.events[warK];
  const A = e.roles!.attacker, B = e.roles!.defender;
  const okStep = e.claims!.findIndex((c) => c.nature === 'computed' && verifyEventRecord(h, warK).computed.includes(c.text) && !!c.deps?.length);
  /** 照合を通る段の依存を使い、文だけを差し替えた段を足す */
  const withText = (text: string, base = e.claims![okStep]): History => {
    const c: Claim = { nature: 'computed', subject: base.subject, text, deps: base.deps };
    return withEvent(warK, { ...e, chain: [...e.chain, text], claims: [...e.claims!, c] });
  };
  const lastOf = (hh: History) => { const r = verifyEventRecord(hh, warK); return { r, text: hh.events[warK].chain.at(-1)! }; };

  it('実際の年代記: すべての出来事の題を構造化記録から作り直せて一致し、照合した段に未計算の出来事の語・因果の接続はない', () => {
    let comp = 0;
    h.events.forEach((x, k) => {
      expect(expectedTitle(h, x), `${x.kind} ${x.title}`).toBe(x.title);
      const r = verifyEventRecord(h, k);
      expect(r.titleProblem).toBeNull();
      for (const t of r.computed) {
        comp++;
        expect(UNMODELED_RECORD_TERMS.test(t)).toBe(false);
        expect(CAUSAL_TERMS.test(t.replace(/^→\s*/, ''))).toBe(false);
      }
    });
    expect(comp).toBeGreaterThan(1000);
    expect(okStep).toBeGreaterThanOrEqual(0);
  });

  it('反例（段の未計算の出来事・因果）: 対象と時点が合う依存を持つ computed 段に「疫病で国が滅んだ」「兵力が増えたため王は暗殺された」と書けば歴史枠に入れない', () => {
    for (const [text, why] of [
      [`${nm(A)}は疫病で滅んだ`, '疫病'],
      [`${nm(A)}の兵力が増えたため王は暗殺された`, '暗殺'],
      [`${nm(A)}の兵力が増えたため${nm(B)}を攻めた`, 'ため'],
      [`${nm(A)}は兵力の差により勝った`, 'により'],
      [`${nm(A)}の首都で大火が起きた`, '大火'],
    ] as const) {
      const { r } = lastOf(withText(text));
      expect(r.computed, text).not.toContain(text);
      const u = r.unverified.find((x) => x.text === text);
      expect(u, text).toBeTruthy();
      expect(u!.reason).toContain(why);
    }
    // 対照: 同じ依存で、未計算の語も因果の接続もない文は（国名が依存の対象にあれば）通る
    const base = e.claims![okStep];
    expect(lastOf(withText(base.text)).r.computed).toContain(base.text);
  });

  it('反例（題）: 国名が正しくても、題の出来事・向きが構造化記録と違えば題を歴史の枠に出さない', () => {
    const cases = [
      `${nm(B)}・${nm(A)}戦争（${e.title.match(/（(.+)）$/)![1]}）`, // 攻撃側と防衛側の反転
      `${nm(A)}が${nm(B)}を併合（同年の戦争の講和）`, // 別の種類の出来事の題
      `${nm(A)}・${nm(B)}戦争（宗教）`.replace('宗教', e.title.includes('宗教') ? '資源' : '宗教'), // 動機の違い
    ];
    for (const title of cases) {
      const r = verifyEventRecord(withEvent(warK, { ...e, title }), warK);
      expect(r.titleProblem, title).toMatch(/作り直した題|作り直せない|題の国/);
    }
    // 構造化記録（about）を失った宗教・民族・改宗の題は作り直せないので出さない
    const relK = findK((x) => x.kind === 'religion' && !!x.about);
    const { about: _a, ...noAbout } = h.events[relK];
    void _a;
    expect(verifyEventRecord(withEvent(relK, noAbout as HistEvent), relK).titleProblem).toContain('作り直せない');
    // 聖戦の教義の題を「成立」の題に差し替えても、about.variant と合わないので出さない
    const milK = findK((x) => x.kind === 'religion' && x.about?.variant === 'militant');
    if (milK >= 0) {
      const x = h.events[milK];
      expect(verifyEventRecord(withEvent(milK, { ...x, title: `${h.religions[x.about!.religion!].name}の成立` }), milK).titleProblem).toContain('作り直した題');
    }
  });

  it('画面の保証文と検査範囲: 0 件を意味・因果の検証済みと読ませない', () => {
    expect(NARRATIVE_HISTORY_NOTE + NARRATIVE_HISTORY_DETAIL).toMatch(/意味・因果を検証済みという意味ではない/);
    expect(NARRATIVE_HISTORY_NOTE + NARRATIVE_HISTORY_DETAIL).toMatch(/作り直した題/);
    expect(VERIFIED_RECORD_SCOPE).toMatch(/保証しない/);
    const panel = readFileSync(new URL('../../components/AiPanel.tsx', import.meta.url), 'utf8');
    expect(panel).toMatch(/0 でも意味・因果の検証済みではない/);
    expect(panel).toMatch(/意味・因果は未検証/);
  });
});

// ------------------------------------------------------------------ 優先 2-3: 条件監査（役割の向き・州 ID・分岐）
describe('R9 P1-3 条件監査: 役割の向き・州 ID・独立などの分岐の結果を照合し、照合不能は件数と理由を残す', () => {
  const audit = conditionAudit(h);

  it('実際の年代記（isekai）: 問題 0 件。役割の向き・州 ID・分岐の結果を照合した数と、照合不能の理由ごとの件数を持つ', () => {
    expect(audit.issues).toEqual([]);
    expect(audit.checked.roleDirections).toBeGreaterThan(0);
    expect(audit.checked.regions).toBeGreaterThan(0);
    expect(audit.checked.branches).toBeGreaterThan(0);
    const reasons = audit.unverifiable.map((x) => x.reason);
    expect(reasons.some((r) => r.includes('生成時の州 ID に結べなかった'))).toBe(true);
    expect(reasons.some((r) => r.includes('役割の構造化記録'))).toBe(true);
    expect(reasons.some((r) => r.includes('分岐の結果の構造化照合の対象でない'))).toBe(true);
    expect(CONDITION_AUDIT_SCOPE_NOTE).toMatch(/役割の向き/);
    expect(CONDITION_AUDIT_SCOPE_NOTE).toMatch(/州の ID/);
  });

  it('反例（役割の反転）: 「B は A に敗れる」を「A は B に敗れる」に入れ替えると、両国が依存にあっても向きの取り違えを検出する', () => {
    const k = findK((e) => e.kind === 'annex' && e.outcome?.how === 'peaceAnnex' && e.claims![0].text.startsWith(`${nm(e.outcome!.loser)}は同年の戦争で${nm(e.outcome!.winner)}に敗れる`) && nm(e.outcome!.loser) !== nm(e.outcome!.winner));
    expect(k).toBeGreaterThanOrEqual(0);
    const e = h.events[k];
    const W = e.outcome!.winner, L = e.outcome!.loser;
    expect(roleDirection(e, e.claims![0].text, nm)).toMatchObject({ checked: 1, problems: [] });
    const wrong = e.claims![0].text.replace(`${nm(L)}は同年の戦争で${nm(W)}に敗れる`, `${nm(W)}は同年の戦争で${nm(L)}に敗れる`);
    const rd = roleDirection(e, wrong, nm);
    expect(rd.problems.length).toBe(1);
    expect(rd.problems[0]).toContain('役割の向きの取り違え');
    const ev: HistEvent = { ...e, chain: e.chain.map((t, j) => (j === 0 ? wrong : t)), claims: e.claims!.map((c, j) => (j === 0 ? { ...c, text: wrong } : c)) };
    expect(conditionAudit(withEvent(k, ev)).issues.some((x) => x.event === k && x.problem.includes('役割の向き'))).toBe(true);
    expect(verifyEventRecord(withEvent(k, ev), k).unverified.some((x) => x.text === wrong && x.reason.includes('役割の向き'))).toBe(true);
  });

  it('反例（攻撃・加勢・独立の向き）: 主語と相手を入れ替えた文を検出し、正しい向きは通す。役割の記録がない出来事の役割の語は照合不能に数える', () => {
    const e = h.events[findK((x) => x.kind === 'war' && !!x.roles && x.roles.allies.length > 0)];
    const { attacker: A, defender: B, allies } = e.roles!;
    expect(roleDirection(e, `${nm(A)}が${nm(B)}を攻めた`, nm).problems).toEqual([]);
    expect(roleDirection(e, `${nm(B)}が${nm(A)}を攻めた`, nm).problems.length).toBe(1);
    expect(roleDirection(e, `${allies.map(nm).join('・')}が${nm(B)}に加勢`, nm).problems).toEqual([]);
    expect(roleDirection(e, `${allies.map(nm).join('・')}が${nm(A)}に加勢`, nm).problems.length).toBe(1);
    expect(roleDirection(e, `${nm(A)}が${nm(B)}に加勢`, nm).problems.length).toBe(1);
    const s = h.events[findK((x) => x.kind === 'secession' && x.polities.length >= 2)];
    expect(roleDirection(s, `${nm(s.polities[0])}が${nm(s.polities[1])}から独立`, nm).problems).toEqual([]);
    expect(roleDirection(s, `${nm(s.polities[1])}が${nm(s.polities[0])}から独立`, nm).problems.length).toBe(1);
    // 役割の記録がない出来事（飢饉。次の作業 1 周目で isekai の歴史に飢饉が現れなくなったので、なければ魔石の枯渇）
    const fk = findK((x) => x.kind === 'famine' && x.polities.length >= 1);
    const f = h.events[fk >= 0 ? fk : findK((x) => x.kind === 'deplete' && x.polities.length >= 1 && !x.roles && !x.outcome && !x.split)];
    const other = h.polities.find((p) => p.id !== f.polities[0])!.id;
    expect(roleDirection({ ...f, polities: [f.polities[0], other] }, `${nm(f.polities[0])}が${nm(other)}を攻めた`, nm)).toMatchObject({ checked: 0, unstructured: 1 });
  });

  it('反例（同じ呼び名の別の州）: 呼び名が同じでも、生成時の州 ID と違う州の計算値に依存していれば検出する（呼び名どうしでは通さない）', () => {
    const labelOf = (i: number) => regionLabelOf(h, i);
    const byLabel = new Map<string, number[]>();
    h.map.provinces.forEach((_, i) => { const l = labelOf(i); (byLabel.get(l) ?? byLabel.set(l, []).get(l)!).push(i); });
    let found: { k: number; step: number; prov: number; twin: number; fid: string } | null = null;
    for (let k = 0; k < h.events.length && !found; k++) {
      const e = h.events[k];
      const byId = byIdOf(e);
      e.claims?.forEach((c, step) => {
        if (found || c.nature !== 'computed') return;
        for (const r of c.regions ?? []) {
          const twin = (byLabel.get(r.label) ?? []).find((i) => i !== r.province);
          // その州を対象に持つ依存がちょうど 1 つ（すり替えると、段の依存から元の州が消える）
          const fs = (c.deps ?? []).map((d) => byId.get(d)!).filter((x) => x && [...(x.target ?? '').split(','), ...(x.members ?? [])].includes(`province:${r.province}`));
          if (twin !== undefined && fs.length === 1 && !(fs[0].members ?? []).includes(`province:${r.province}`)) { found = { k, step, prov: r.province, twin, fid: fs[0].id! }; return; }
        }
      });
    }
    expect(found).not.toBeNull();
    const { k, step, prov, twin, fid } = found!;
    expect(labelOf(twin)).toBe(labelOf(prov));
    const e = h.events[k];
    const c = e.claims![step];
    const refsOk = new Set((c.deps ?? []).flatMap((d) => (byIdOf(e).get(d)?.target ?? '').split(',')));
    expect(regionCheck(c, refsOk, labelOf).problems).toEqual([]);
    // 依存の計算値の州の対象を、同じ呼び名の別の州にすり替える
    const swap = (f: Fact): Fact => (f.id === fid ? { ...f, target: f.target!.split(',').map((t) => (t === `province:${prov}` ? `province:${twin}` : t)).join(',') } : f);
    const bad: HistEvent = { ...e, facts: e.facts!.map(swap), evidence: e.evidence?.map((m) => ({ ...m, facts: m.facts.map(swap) })) };
    const refsBad = new Set((c.deps ?? []).flatMap((d) => (byIdOf(bad).get(d)?.target ?? '').split(',')));
    // 呼び名どうしの照合（旧来）なら同じ呼び名なので通っていた
    expect([...refsBad].some((r) => r.startsWith('province:') && labelOf(Number(r.slice(9))) === labelOf(prov))).toBe(true);
    expect(refsBad.has(`province:${prov}`)).toBe(false);
    expect(regionCheck(c, refsBad, labelOf).problems.some((p) => p.includes(`province:${prov}`))).toBe(true);
    expect(conditionAudit(withEvent(k, bad)).issues.some((x) => x.event === k && x.step === step && x.problem.includes('段に書いた州')) || verifyEventRecord(withEvent(k, bad), k).unverified.some((x) => x.text === c.text && x.reason.includes('段に書いた州'))).toBe(true);
    // 段の州 ID を同じ呼び名の別の州にすり替えても検出する
    const c2: Claim = { ...c, regions: c.regions!.map((r) => (r.province === prov ? { ...r, province: twin } : r)) };
    expect(regionCheck(c2, refsOk, labelOf).problems.some((p) => p.includes(`province:${twin}`))).toBe(true);
    // 生成時の州 ID がない呼び名は、照合できないものとして数える（通さない・問題にもしない）
    const c3: Claim = { ...c, regions: undefined };
    expect(regionCheck(c3, refsOk, labelOf)).toMatchObject({ checked: false, problems: [] });
    expect(regionCheck(c3, refsOk, labelOf).unbound).toBeGreaterThan(0);
  });

  it('反例（独立・中央崩壊・滅亡・聖戦の分岐の結果）: 乱数の成否・対象・結果の食い違いを検出する', () => {
    const check = (k: number, label: string, patch: Partial<Fact>, expectText: string) => {
      const e = h.events[k];
      // ループ 11 の P1-2: 歴史の記録を渡さないと州の移転を照合できないので、照合できない結果があれば checked は false（問題は 0 のまま）
      expect(branchIssues(e, byIdOf(e), nm)).toMatchObject({ problems: [] });
      const bad: HistEvent = { ...e, facts: e.facts!.map((f) => (f.label.startsWith(label) ? { ...f, ...patch } : f)) };
      const r = branchIssues(bad, byIdOf(bad), nm)!;
      expect(r.problems.some((p) => p.problem.includes(expectText)), `${e.kind} ${label}`).toBe(true);
    };
    const secK = findK((x) => x.kind === 'secession' && !!x.facts?.some((f) => f.label.startsWith('独立の乱数')));
    check(secK, '独立の乱数', { met: false }, '独立の乱数の判定が満たされていない');
    const s = h.events[secK];
    check(secK, '独立した州', { target: `polity:${s.polities[1]},polity:${s.polities[0]}` }, '新国・旧支配国');
    const colK = findK((x) => x.kind === 'collapse');
    check(colK, '中央崩壊の乱数', { met: false }, '中央崩壊の乱数の判定が満たされていない');
    const fallK = findK((x) => x.kind === 'fall' && x.outcome?.how === 'fall');
    const f = h.events[fallK];
    check(fallK, '首都を占領した国', { target: `polity:${f.outcome!.winner},polity:${f.outcome!.loser}` }, '首都の占領');
    check(fallK, '首都を失った後の残りの領土', { value: 2 }, '残り 0 州');
    const milK = findK((x) => x.kind === 'religion' && x.about?.variant === 'militant');
    if (milK >= 0) check(milK, '乱数', { met: false }, '聖戦の教義の乱数');
    // 分立の国がない中央崩壊
    const c = h.events[colK];
    expect(branchIssues({ ...c, split: { from: c.split!.from, parties: [] } }, byIdOf(c), nm)!.problems.some((p) => p.problem.includes('分立した国'))).toBe(true);
  });
});

// ------------------------------------------------------------------ 優先 2-4: 遺跡の依存と時期の表現
describe('R9 P1-4 遺跡: 比較・州一致の結論に必要な記録への依存を付け、時期は記録の間で確定できる範囲だけ述べる', () => {
  const ruins = ruinsAt(h, Y);

  it('「成立は滅亡より後」の主張は滅亡に依存し、後の首都化の結論は「区間内に少なくとも一度」の形で、最初の首都化の年を確定しない', () => {
    let founded = 0, after = 0;
    for (const r of ruins) for (const u of r.reused) {
      if (!u.after) continue;
      after++;
      const prior = r.reasons.find((c) => c.ref?.id === reuseRefId(r.polity, u.polity, 'prior'))!;
      const concl = r.reasons.find((c) => c.ref?.id === reuseRefId(r.polity, u.polity, 'after'))!;
      if (u.prior!.kind === 'founded') {
        founded++;
        expect(prior.text).toContain('より後');
        expect(prior.deps).toEqual([`ruin:${r.polity}/fell`]);
        expect(r.reasons.some((c) => c.ref?.id === `ruin:${r.polity}/fell`)).toBe(true);
      }
      expect(concl.text).toContain(`${u.since}〜${u.year} 年の間に少なくとも一度この州が首都になった`);
      expect(concl.text).toContain('最初の首都化の年や、首都であり続けたかは決めない');
      expect(concl.text).not.toContain('正確な年');
    }
    expect(after).toBeGreaterThan(0);
    expect(founded).toBeGreaterThanOrEqual(0);
  });

  it('首都の詳細の「遺跡の州と同じ」は、旧首都の記録と現在の首都の記録の両方に依存し、その 2 つの記録が同じ一覧にある', () => {
    let n = 0;
    for (const r of ruins) for (const u of r.reused) {
      const info = capitalInfo(h, u.polity, u.year);
      if (!info?.ruin || info.ruin.polity !== r.polity) continue;
      n++;
      const same = info.facts.find((c) => c.ref?.id === `capital:${u.polity}@${u.year}/ruin`)!;
      expect(same.deps).toEqual([`ruin:${r.polity}/seen`, `capital:${u.polity}@${u.year}/site`]);
      const ids = new Set(info.facts.map((c) => c.ref?.id));
      for (const d of same.deps!) expect(ids.has(d)).toBe(true);
      expect(same.ref!.target).toContain(`polity:${r.polity}`);
    }
    expect(n).toBeGreaterThan(0);
  });
});

// ------------------------------------------------------------------ 優先 2-5: 架空要素・地球由来の出典・中世上限の探索範囲
describe('R9 P1-5 架空要素の確認待ち・知見の所在と検証の状態・中世上限の探索の限界', () => {
  it('監査表の各行は、手書きの分類（地球由来の知見）と、知見の所在・出典の検証の状態を別の欄に持つ', () => {
    const rows = medievalAudit();
    for (const r of rows) {
      const g = r.grounds!;
      expect(g.source.length, r.name).toBeGreaterThan(0);
      if (g.earth.startsWith('架空')) expect(g.check).toBe('fictional');
      else if (r.category === '含まないもの') expect(g.check).toBe('spec');
      // ループ 10: 特産は定義ごとに文献の所在（SPECIALTY_SOURCES）を示すか、示せなければ「所在なし」
      else if (r.source?.startsWith('specialty:')) expect(g.check === 'cited' || (g.check === 'none' && g.source.includes('所在なし'))).toBe(true);
      else { expect(g.check, r.name).toBe('cited'); expect(Object.values(EARTH_SOURCES)).toContain(g.source); }
    }
    const table = formatMedievalAudit(rows);
    expect(table).toContain('知見の所在');
    expect(table).toContain('出典の検証');
    expect(formatAuditScope(rows)).toContain(GROUNDS_NOTE);
    expect(GROUNDS_NOTE).toMatch(/検証していない/);
  });

  it('中世上限の探索の限界（世界・文・語）を明記し、範囲の注記に含める。架空要素の導出の整理はユーザー確認待ちのまま', () => {
    expect(MEDIEVAL_SCAN_LIMITS).toMatch(/\(世界\)/);
    expect(MEDIEVAL_SCAN_LIMITS).toMatch(/\(文\)/);
    expect(MEDIEVAL_SCAN_LIMITS).toMatch(/\(語\)/);
    expect(formatAuditScope()).toContain(MEDIEVAL_SCAN_LIMITS);
    const doc = readFileSync(new URL('../../../docs/思想・要件.md', import.meta.url), 'utf8');
    expect(doc).toContain('ユーザー確認待ち（ループ 9 でも未確定のまま維持）');
    expect(doc).toContain('MEDIEVAL_SCAN_LIMITS');
    expect(doc).toContain('EARTH_SOURCES');
  });
});

// ------------------------------------------------------------------ 優先 3-6: 保存・版比較の要約の範囲と監査の再実行
describe('R9 P2-6 要約: 省略していた項目（式・意味・数量の表示の仕方・ID・結び）も比べ、比べない項目は理由を残す。監査はコミットを対象に再実行できる', () => {
  const k = findK((e) => e.kind === 'annex' && !!e.transferOf && !!e.claims?.some((c) => c.quantities?.length));
  const e = h.events[k];
  const a = historyDigest(h);
  const mut = (ev: HistEvent) => historyDigest(withEvent(k, ev));

  it('fact の formula・meaning・unit、数量の form・digits・precision、出来事の ID・transferOf・about の変化を検出する', () => {
    const f0 = e.facts![0];
    expect(digestDiff(a, mut({ ...e, facts: e.facts!.map((f) => (f === f0 ? { ...f, formula: 'x + 1' } : f)) }))).toEqual(['facts']);
    expect(digestDiff(a, mut({ ...e, facts: e.facts!.map((f) => (f === f0 ? { ...f, meaning: '別の意味' } : f)) }))).toEqual(['facts']);
    expect(digestDiff(a, mut({ ...e, facts: e.facts!.map((f) => (f === f0 ? { ...f, unit: '別の単位' } : f)) }))).toEqual(['facts']);
    const ci = e.claims!.findIndex((c) => c.quantities?.length);
    const q = (patch: object) => ({ ...e, claims: e.claims!.map((c, j) => (j === ci ? { ...c, quantities: c.quantities!.map((x, i) => (i === 0 ? { ...x, ...patch } : x)) } : c)) });
    expect(digestDiff(a, mut(q({ form: 'sig' })))).toEqual(['claims']);
    expect(digestDiff(a, mut(q({ digits: 7 })))).toEqual(['claims']);
    expect(digestDiff(a, mut(q({ precision: 123 })))).toEqual(['claims']);
    expect(digestDiff(a, mut({ ...e, transferOf: 'ev:0' }))).toEqual(['links']);
    expect(digestDiff(a, mut({ ...e, id: 'ev:x' }))).toEqual(['links']);
    expect(digestDiff(a, mut({ ...e, about: { religion: 0 } }))).toEqual(['links']);
    expect(digestDiff(a, historyDigest({ ...h, historySeed: `${h.historySeed}x` }))).toEqual(['extra']);
    // 古い要約（項目が少ない）と比べると、ない項目も違いとして出す
    const { links: _l, ...old } = a;
    void _l;
    expect(digestDiff(old as typeof a, a)).toEqual(['links']);
  });

  it('比べる範囲と比べない範囲（理由つき）を明記する', () => {
    const inc = DIGEST_SCOPE.included.join(' ');
    for (const w of ['formula', 'meaning', 'form', 'digits', 'precision', 'transferOf', 'about']) expect(inc).toContain(w);
    expect(DIGEST_SCOPE.excluded.length).toBeGreaterThan(0);
    for (const x of DIGEST_SCOPE.excluded) expect(x).toMatch(/: .+/);
  });

  it('監査はコミットを対象に再実行でき、出力に対象のコミット ID・未コミットの変更・実行の仕方を記録する', () => {
    const at = readFileSync(new URL('../../../scripts/audit-at-commit.sh', import.meta.url), 'utf8');
    expect(at).toContain('git -C "$ROOT" worktree add --detach "$WT" "$SHA"');
    expect(at).toContain('LOOP_AUDIT_HOW');
    const cmp = readFileSync(new URL('../../../scripts/audit-version-compare.sh', import.meta.url), 'utf8');
    expect(cmp).toContain('TARGET="${2:-}"');
    const audit = readFileSync(new URL('./loopR8Audit.test.ts', import.meta.url), 'utf8');
    expect(audit).toContain("git rev-parse HEAD");
    expect(audit).toContain('実行の仕方');
    const digest = readFileSync(new URL('./loopR8Digest.test.ts', import.meta.url), 'utf8');
    expect(digest).toContain('DIGEST_SCOPE');
  });
});
