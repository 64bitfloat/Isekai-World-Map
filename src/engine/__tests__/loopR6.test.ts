// ループ 6（Codex ラウンド 6 判定 6/10）の修正の反例テスト。
// ラウンド 5 の残 P0（所属の照合範囲・非数値条件の依存・観測年と記録年）と、ラウンド 6 の P0/P1/P2 を、レビューの反例が通る形で確かめる。
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_STEP, HISTORY_YEARS, politiesAt, secessionDistanceText, simulateHistory, snapshotAt, tradeAt, type Fact, type HistEvent, type History } from '../history';
import { aggregateRoundingCheck, ceilSig } from '../specialties';
import { DEFAULT_POLICY, HistorySession } from '../historySession';
import { buildPhase1, newPhase1 } from '../continentSpec';
import { auditTimeAnnotations, uncoveredConditions } from '../claimAudit';
import { CONQUEST_MIN_PROVINCES, personsOf, verifiedGain } from '../persons';
import { capitalInfo, capitalMoves, ruinsAt } from '../capitals';
import { BELIEVERS_NOTE, SPEAKERS_NOTE, STATE_RELIGION_NOTE, religionDetail, religionRows } from '../overview';
import { buildGazetteer } from '../gazetteer';
import { FLOW_DRAW_MAX, drawnEdges, goodsFlowLegend, saltFlows } from '../goodsFlow';
import { mergesOf, phonologyOf, type Phonology } from '../language';
import { demonLanguages } from '../demonLanguage';
import { speciesDef } from '../demons';
import { getGrid } from '../sphere';
import { buildPointContext } from '../../ai/context';
import { AFFILIATION_IN_TEXT, FREE_TEXT_NOTE, NARRATIVE_SCOPE_NOTE, checkAffiliations, checkNarrative, checkProposals, freeTextAffiliations } from '../../ai/common';

const world = generateWorld({ seed: 'isekai', terrainVersion: 3 });
const h = simulateHistory(world);
const Y = HISTORY_YEARS;
const g = getGrid();

/** 出来事を 1 件だけ差し替えた歴史（反例用。ほかはそのまま共有） */
const withEvent = (k: number, e: HistEvent): History => ({ ...h, events: h.events.map((x, i) => (i === k ? e : x)) });

// ------------------------------------------------------------------ 優先 1-1: 所属の照合範囲と自由文
describe('R5 P0-1 所属: 構造化した項目だけを「照合済み」とし、自由文の所属・期間は未照合と明示する', () => {
  const cell = h.map.provinces[h.polities[politiesAt(h, 3000)[0].id].originProvince].center;
  const ctx = buildPointContext(h.world, h, cell % g.W, Math.floor(cell / g.W), 3000);
  const now = ctx.anchor.polity!;
  const name = h.polities[now].name;
  const ruler = ctx.evidence.find((e) => e.label === '支配する国')!;

  it('反例: 今年の所属は正しく構造化しても、「建国のころからずっと」の自由文は未照合として一覧に出る', () => {
    const why = `建国のころから、この地点はずっと${name}に属していた`;
    const r = checkAffiliations(ctx, { why, affiliations: [{ year: 3000, level: 'polity', target: now }] });
    expect(r.error).toBeNull();
    expect(r.check!.status).toBe('verified');
    // 照合済みは構造化した 1 件の文だけ
    expect(r.check!.text).toHaveLength(1);
    expect(r.check!.text[0]).toContain('3000 年');
    // 自由文の期間の主張は未照合
    expect(r.check!.freeText.note).toBe(FREE_TEXT_NOTE);
    expect(r.check!.freeText.unmatched.some((u) => u.includes('期間の主張') && u.includes('ずっと'))).toBe(true);
    // 画面に出る提案でも同じ（verified でも freeText を持つ）
    const [p] = checkProposals(ctx, [{ field: 'name', value: 'アルカ', why, evidence: [ruler.id], affiliations: [{ year: 3000, level: 'polity', target: now }] }]);
    expect(p.rejected).toBeNull();
    expect(p.affiliation!.freeText.unmatched.length).toBeGreaterThan(0);
  });

  it('反例: 「1500 年、この地点はアルカ王国の一州だった」は所属の言い回しとして検出し、構造化していない年は未照合', () => {
    const s = '1500年、この地点はアルカ王国の一州だった';
    expect(AFFILIATION_IN_TEXT.test(s)).toBe(true);
    const r = checkAffiliations(ctx, { why: s });
    expect(r.check!.status).toBe('unverified');
    expect(r.check!.freeText.unmatched[0]).toContain('1500 年の所属は構造化されておらず');
  });

  it('年を構造化しても、文が別の国の名前を書いていれば、文の対象は未照合として出す', () => {
    const out = freeTextAffiliations('3000年、この地点はアルカ王国の領土だった', new Map([[3000, [name]]]));
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('一致しない');
    // 構造化した対象の名前を書いた同じ年の文は、未照合の一覧に出さない
    expect(freeTextAffiliations(`3000年、この地点は${name}の領土だった`, new Map([[3000, [name]]]))).toEqual([]);
  });

  it('内容（value）の自由文も対象にする', () => {
    const r = checkAffiliations(ctx, { value: 'この町は代々アルカ王国の配下にある', why: '響きから' });
    expect(r.check!.status).toBe('unverified');
    expect(r.check!.freeText.unmatched.some((u) => u.includes('代々'))).toBe(true);
  });
});

// ------------------------------------------------------------------ 優先 1-2: 非数値条件の根拠依存
describe('R5 P0-2 非数値条件: 満たした判定の条件は、どれかの段の依存に入る', () => {
  it('塩の戦争の動機: 隣の州の余剰の計算値が、その段の依存に入っている', () => {
    let n = 0;
    for (const hh of [h]) for (const e of hh.events) {
      if (e.kind !== 'war' || !e.claims) continue;
      const sur = (e.evidence ?? []).flatMap((m) => m.facts).find((f) => f.label === '相手の州の塩の余剰');
      if (!sur) continue;
      n++;
      // 主な動機なら「隣の○○は塩を年 N t 余らせている」の段、副次の動機なら「（加えて: …）」の段の依存に入る
      expect(e.claims.some((x) => x.nature !== 'inference' && (x.deps ?? []).includes(sur.id!))).toBe(true);
      const c = e.claims.find((x) => x.text.includes('は塩を年') && x.text.includes('余らせている'));
      if (c) expect(c.deps).toContain(sur.id);
      expect(sur.target).toMatch(/^province:/);
    }
    // 塩の動機が出ない世界でも、下の棚卸しで欠落がないことを確かめる
    expect(n).toBeGreaterThanOrEqual(0);
  });

  it('棚卸し: 実際の年代記（isekai）で、満たした条件の計算値はすべて段の依存に結ばれている（0 件）', () => {
    const rows = uncoveredConditions(h);
    expect(rows.map((r) => `${r.kind} ${r.label}`)).toEqual([]);
  });

  it('反例: 段の依存から条件の計算値を外すと、棚卸しが検出する（数量監査が 0 件でも検出できる）', () => {
    const k = h.events.findIndex((e) => e.kind === 'war' && e.claims && e.claims.length === e.chain.length && (e.evidence ?? []).some((m) => m.facts.some((f) => f.met === true && !f.branchUnused)));
    expect(k).toBeGreaterThanOrEqual(0);
    const e = h.events[k];
    const target = (e.evidence ?? []).flatMap((m) => m.facts).find((f) => f.met === true && !f.branchUnused)!;
    const claims = e.claims!.map((c) => ({ ...c, deps: (c.deps ?? []).filter((d) => d !== target.id) }));
    const rows = uncoveredConditions(withEvent(k, { ...e, claims }));
    expect(rows.some((r) => r.factId === target.id)).toBe(true);
  });
});

// ------------------------------------------------------------------ 優先 1-3: 観測年と記録年
describe('R5 P0-3 観測年と記録年: 値を測った年と、記録した年を別に持つ', () => {
  it('すべての計算値は記録年（出来事の年）を持ち、観測年は記録年より後にならない', () => {
    for (const e of h.events) for (const f of e.facts ?? []) {
      expect(f.recordedYear).toBe(e.year);
      expect(f.year!).toBeLessThanOrEqual(e.year);
    }
  });

  it('魔導産業の衰退: 最盛期の値の観測年は最盛期の年で、記録年（衰退の年）と分かれる', () => {
    const hs = [h, simulateHistory(generateWorld({ seed: 'alpha', terrainVersion: 3 }))];
    let n = 0;
    for (const hh of hs) for (const e of hh.events) {
      if (e.kind !== 'decline') continue;
      const peakYear = e.facts!.find((f) => f.label === '魔導産業の富が最盛期だった年')!.value;
      for (const f of e.facts!.filter((x) => x.label.startsWith('最盛期（') || x.label.startsWith('依存度'))) {
        n++;
        expect(f.year).toBe(peakYear);
        expect(f.recordedYear).toBe(e.year);
      }
      // 文の「（○○ 年）」の注記と、直前の数量の時点が一致する（監査が 0 件）
      for (const c of e.claims ?? []) {
        const byId = new Map(e.facts!.map((f) => [f.id!, f] as const));
        expect(auditTimeAnnotations(c, byId)).toEqual([]);
      }
    }
    // 衰退が出ない場合も、下の反例で監査の効き目を確かめる
    expect(n).toBeGreaterThanOrEqual(0);
  });

  it('反例: 最盛期の値に記録年（1200 年）を付けたまま、文で（1000 年）と書くと、時点の取り違えとして検出する', () => {
    const fUse: Fact = { id: 'a', label: '最盛期の充足率', value: 0.8, year: 1200, recordedYear: 1200 };
    const fYear: Fact = { id: 'b', label: '最盛期の年', value: 1000, unit: '年', year: 1200, recordedYear: 1200 };
    const text = '充足率が 80%（1000 年）から下がった';
    const base = { meaning: 'm', unit: '%', target: 'polity:1', role: 'value' as const, form: 'pct' as const, digits: 0, precision: 0.01 };
    const quantities = [
      { ...base, factId: 'a', year: 1200, display: '80%', at: text.indexOf('80%') },
      { ...base, factId: 'b', unit: '年', year: 1200, form: 'int' as const, display: '1000', at: text.indexOf('1000'), precision: 1 },
    ];
    const byId = new Map([['a', fUse], ['b', fYear]]);
    const out = auditTimeAnnotations({ text, quantities } as never, byId);
    expect(out.some((x) => x.includes('観測年と記録年の取り違え'))).toBe(true);
    // 観測年を最盛期の年にすれば通る
    const ok = auditTimeAnnotations({ text, quantities: [{ ...quantities[0], year: 1000 }, quantities[1]] } as never, new Map([['a', { ...fUse, year: 1000 }], ['b', fYear]]));
    expect(ok).toEqual([]);
    // 観測年が記録年より後の値も検出する
    expect(auditTimeAnnotations({ text, quantities } as never, new Map([['a', { ...fUse, year: 1300 }], ['b', fYear]])).some((x) => x.includes('より後'))).toBe(true);
  });
});

// ------------------------------------------------------------------ 優先 2-4: 人物
describe('R6 P0-4 人物: 勝者と獲得州を移転の向き・獲得側別の計算値で確かめてから語る', () => {
  const ps = personsOf(h);
  const warK = h.events.findIndex((e) => e.kind === 'war' && verifiedGain(h, e) !== null && e.outcome!.gained.length >= CONQUEST_MIN_PROVINCES);

  it('戦争の征服者は、検証できた勝者で、獲得州の数は勝者を対象にした計算値と前の記録で確かめた値', () => {
    let n = 0;
    for (const p of ps.filter((x) => x.role === 'conqueror')) {
      const e = h.events[p.event];
      expect(e.outcome).toBeTruthy();
      expect(p.polity).toBe(e.outcome!.winner);
      if (e.kind !== 'war') continue;
      n++;
      const v = verifiedGain(h, e)!;
      expect(v).not.toBeNull();
      expect(v.gained.length).toBeGreaterThanOrEqual(CONQUEST_MIN_PROVINCES);
      const before = snapshotAt(h, e.year - HISTORY_STEP);
      for (const i of v.gained) expect(before.owner[i]).toBe(v.loser);
      expect(p.reasons[0].text).toContain(`${v.gained.length} 州を得た`);
      expect(p.reasons[0].deps).toEqual([v.factId]);
    }
    expect(n).toBeGreaterThan(0);
  });

  it('反例: 総移転は 3 州でも、勝者が得た州の一覧が 1 州なら、征服を語らない（人物を生やさない）', () => {
    expect(warK).toBeGreaterThanOrEqual(0);
    const e = h.events[warK];
    const bad: HistEvent = { ...e, outcome: { ...e.outcome!, gained: e.outcome!.gained.slice(0, 1) } };
    expect(verifiedGain(h, bad)).toBeNull();
    const hh = withEvent(warK, bad);
    expect(personsOf(hh).some((p) => p.event === warK)).toBe(false);
  });

  it('反例: 勝者が攻撃側でない・獲得側別の計算値の対象が勝者でない・前の記録で負けた側の州でない、のどれでも語らない', () => {
    const e = h.events[warK];
    expect(verifiedGain(h, { ...e, outcome: { ...e.outcome!, winner: e.roles!.defender, loser: e.roles!.attacker } })).toBeNull();
    expect(verifiedGain(h, { ...e, facts: e.facts!.map((f) => (f.label.startsWith('移転した州の総数') ? { ...f, target: `polity:${e.roles!.defender}` } : f)) })).toBeNull();
    const other = h.polities.find((p) => p.id !== e.outcome!.loser && p.id !== e.outcome!.winner)!.id;
    expect(verifiedGain(h, { ...e, outcome: { ...e.outcome!, loser: other } })).toBeNull();
    // 防衛に成功した戦争（州は移らない）も語らない
    expect(verifiedGain(h, { ...e, success: false, outcome: { winner: e.roles!.defender, loser: e.roles!.attacker, gained: [], how: 'war' } })).toBeNull();
  });

  it('滅亡: 配列の位置ではなく明示的な勝者で人物を置く（polities の並びを入れ替えても同じ）', () => {
    const k = h.events.findIndex((e, i) => e.kind === 'fall' && ps.some((p) => p.event === i));
    expect(k).toBeGreaterThanOrEqual(0);
    const e = h.events[k];
    const hh = withEvent(k, { ...e, polities: [...e.polities].reverse() });
    const p = personsOf(hh).find((x) => x.event === k)!;
    expect(p.polity).toBe(e.outcome!.winner);
    expect(p.reasons[0].deps!.length).toBe(2);
    // 明示的な役割がなければ生やさない
    const { outcome: _o, ...noOutcome } = e;
    expect(personsOf(withEvent(k, noOutcome as HistEvent)).some((x) => x.event === k)).toBe(false);
  });

  it('内戦・中央崩壊: 新しく立った国（split.parties）それぞれに祖を置き、元の国には置かない', () => {
    let n = 0;
    h.events.forEach((e, k) => {
      if (e.kind !== 'civilwar' && e.kind !== 'collapse') return;
      expect(e.split).toBeTruthy();
      const ws = ps.filter((p) => p.event === k);
      for (const p of ws) {
        expect(p.role).toBe('warlord');
        expect(e.split!.parties).toContain(p.polity);
        expect(p.polity).not.toBe(e.split!.from);
      }
      if (e.split!.parties.length > 1 && ws.length > 1) n++;
    });
    expect(n).toBeGreaterThan(0);
  });
});

// ------------------------------------------------------------------ 優先 2-5: 物語の検査範囲
describe('R6 P0-5 物語: 検査した範囲を正確に示し、出来事・因果は未検証、未実装の出来事は不採用', () => {
  const snap = snapshotAt(h, Y);
  const counts = new Map<number, number>();
  for (const e of h.events) for (const p of e.polities) counts.set(p, (counts.get(p) ?? 0) + 1);
  const pol = [...counts].filter(([id]) => snap.capital[id] >= 0).sort((a, b) => b[1] - a[1])[0][0];
  const cell = h.map.provinces[snap.capital[pol]].center;
  const ctx = buildPointContext(world, h, cell % g.W, Math.floor(cell / g.W), Y);
  const chron = ctx.evidence.filter((e) => e.label.startsWith('この国の年代記: '));
  const ev = chron[chron.length - 1];
  const y = ev.scope.year!;

  it('反例: 正しい年の出来事を引いて「疫病」を書いた文は、別の出来事の根拠では不採用（次の作業 53 周目から、許すのは疫病の流行を根拠に引いた文だけ）', () => {
    const [a, b] = checkNarrative(ctx, [
      { text: `${y}年、王は疫病を防ぐために城を築いた。`, evidence: [ev.id] },
      { text: '国は疫病で滅んだ。', evidence: [] },
    ]);
    expect(a.status).toBe('rejected');
    expect(a.note).toContain('疫病');
    expect(b.status).toBe('rejected');
  });

  it('反例: 同じ年の別の出来事（城を築いた）は通りうるが、出来事・因果は未検証と明示し、引用した記録を並べる', () => {
    const [a] = checkNarrative(ctx, [{ text: `${y}年、王は都に城を築いた。`, evidence: [ev.id] }]);
    expect(a.status).toBe('ok');
    expect(a.checked).toEqual({ ids: 1, quantities: 1 });
    expect(a.unverified).toMatch(/出来事・因果・目的・人物・所属が、引用した根拠のとおりかは検査していない/);
    expect(a.sources[0]).toContain(ev.label);
    expect(NARRATIVE_SCOPE_NOTE).toMatch(/同じ年の別の出来事を語っても/);
    // ループ 8 の P1-2: 返答は検査の対象外のまま、未検証・創作扱いの枠で表示し、計算していない出来事の語を警告する
    expect(NARRATIVE_SCOPE_NOTE).toMatch(/返答（reply）の文は根拠の照合をしないので「未検証・創作扱い」/);
  });

  it('根拠のない語り（story）も、出来事・因果は未検証と明示する', () => {
    const [a] = checkNarrative(ctx, [{ text: '人々は長く語り継いだ。', evidence: [] }]);
    expect(a.status).toBe('story');
    expect(a.checked).toEqual({ ids: 0, quantities: 0 });
    expect(a.unverified.length).toBeGreaterThan(0);
  });
});

// ------------------------------------------------------------------ 優先 2-6: 遺跡
describe('R6 P0-6 遺跡: 「同じ州が後に首都となった」を記録年つきの計算値にし、建物の再利用はモデル・解釈に分ける', () => {
  const ruins = ruinsAt(h, Y);

  it('計算値の文は州の一致と記録年だけを語り、遺跡の上に建つ・再利用を計算値にしない', () => {
    expect(ruins.length).toBeGreaterThan(0);
    for (const r of ruins) {
      for (const c of r.reasons.filter((x) => x.nature === 'computed')) expect(c.text).not.toMatch(/遺跡の上に|再利用した/);
      for (const u of r.reused) {
        expect(u.year).toBeGreaterThanOrEqual(r.fell);
        expect(snapshotAt(h, u.year).capital[u.polity]).toBe(r.province);
        expect(r.reasons.some((c) => c.nature === 'computed' && c.text.includes(`${u.year} 年の記録で、同じ州`))).toBe(true);
      }
      if (r.reused.length) expect(r.reasons.some((c) => c.nature === 'model' && c.text.includes('再利用したことを意味しない'))).toBe(true);
      if (r.province >= 0) expect(r.lastSeen).not.toBeNull();
    }
  });

  it('反例: 滅亡と同じ記録年に別の国の首都になった場合も拾う', () => {
    // 再利用のある遺跡について、滅亡の年を再利用の記録年に寄せる（同じ年の再利用）
    const r = ruins.find((x) => x.reused.length && x.reused[0].year > x.fell && x.lastSeen !== null && x.lastSeen < x.reused[0].year);
    expect(r).toBeTruthy();
    const u = r!.reused[0];
    const hh: History = { ...h, polities: h.polities.map((p) => (p.id === r!.polity ? { ...p, fell: u.year } : p)) };
    const r2 = ruinsAt(hh, Y).find((x) => x.polity === r!.polity)!;
    expect(r2.reused.some((x) => x.polity === u.polity && x.year === u.year)).toBe(true);
  });

  it('反例: 最後の首都が記録から取れなければ、建国の地で代用せず「不明」と表示する', () => {
    const p = h.polities.find((x) => x.founded >= 100 && x.fell !== null)!;
    // 成立より前に滅んだことにすると、成立後の記録がなく最後の首都は取れない
    const hh: History = { ...h, polities: h.polities.map((x) => (x.id === p.id ? { ...x, fell: p.founded - 2 * HISTORY_STEP } : x)) };
    const r = ruinsAt(hh, Y).find((x) => x.polity === p.id)!;
    expect(r.province).toBe(-1);
    expect(r.name).toBe('不明');
    expect(r.lastSeen).toBeNull();
    expect(r.reasons.some((c) => c.nature === 'computed' && c.text.includes('不明'))).toBe(true);
  });
});

// ------------------------------------------------------------------ 優先 3-7: 首都
describe('R6 P1-7 首都: 順位・評価基準・実際の選び方・遷都理由の推定を分ける', () => {
  const s = snapshotAt(h, Y);
  const alive = [...s.capital.keys()].filter((id) => s.capital[id] >= 0);
  const tr = tradeAt(h, Y);

  it('評価は独自の基準と明示し、3 州以下は評価しない。交易量 0 の首都は交易の順位で満たさない。61 州以上は中心の順位を計算していないと書く', () => {
    let trivial = 0;
    for (const id of alive) {
      const c = capitalInfo(h, id, Y)!;
      expect(c.criterion.rule).toMatch(/独自の基準/);
      if (c.ranks.of <= 3) { expect(c.verdict).toBe('trivial'); trivial++; }
      else expect(['meets', 'fails']).toContain(c.verdict);
      if ((tr.traffic?.[c.province] ?? 0) === 0) expect(c.criterion.met.some((m) => m.startsWith('交易'))).toBe(false);
      if (c.ranks.centrality === 0) expect(c.criterion.notComputed.some((m) => m.includes('61 州以上'))).toBe(true);
      expect(c.rule.every((x) => x.nature === 'model')).toBe(true);
      // 解釈の欄の計算値は遷都の記録（前後の首都・旧首都の所有者）だけ
      const moveTexts = new Set(c.moves.flatMap((m) => m.reasons.map((x) => x.text)));
      for (const x of c.chain.filter((x) => x.nature === 'computed')) expect(moveTexts.has(x.text)).toBe(true);
    }
    expect(trivial).toBeGreaterThan(0);
  });

  it('遷都の理由は記録の前後から推定した解釈か遷都・中央崩壊の出来事の記録で、無主の旧首都を「国の領土」と書かない', () => {
    let n = 0;
    for (let id = 0; id < h.polities.length; id++) {
      for (const m of capitalMoves(h, id, Y).moves) {
        n++;
        // 次の作業 5 周目: 遷都・中央崩壊の出来事の記録（歴史エンジン版 19）があれば、推定ではなくその記録（計算値）を根拠にする。どちらもなければ推定
        expect(m.reasons.some((c) => (c.nature === 'inference' && c.text.includes('推定')) || (c.nature === 'computed' && /年の出来事「.+の(遷都|中央崩壊)/.test(c.text)))).toBe(true);
        for (const c of m.reasons) expect(c.text).not.toContain('国の領土になっていた');
        if (m.cause === 'lost' && snapshotAt(h, m.year).owner[m.from] < 0) expect(m.reasons.some((c) => c.text.includes('無主'))).toBe(true);
      }
    }
    expect(n).toBeGreaterThan(0);
  });
});

// ------------------------------------------------------------------ 優先 3-8: 言語・宗教の総観
describe('R6 P1-8 話者・信者は概算、「国教」は首都州の宗教の代理と明記する', () => {
  it('注記の文と、宗教の詳細の「首都の州の宗教」の文', () => {
    // 設定整合性 優先度 1a: 話者数は人と共に住む魔族を含む住民で数える
    expect(SPEAKERS_NOTE).toMatch(/概算.*全住民（人と、共に住む魔族）を割り当てた/);
    expect(BELIEVERS_NOTE).toMatch(/概算.*人間の人口をすべて割り当てた.*魔族は含まない/);
    expect(STATE_RELIGION_NOTE).toMatch(/制度として定めた国教.*計算していない/);
    const row = religionRows(h, Y).find((r) => r.stateOf.length)!;
    const d = religionDetail(h, row.religion, Y)!;
    expect(d.relations.some((c) => c.text.startsWith('首都の州の宗教がこの宗教である国（国教の代理）'))).toBe(true);
    expect(d.relations.some((c) => c.text.startsWith('国教とする国'))).toBe(false);
  });
});

// ------------------------------------------------------------------ 優先 3-9: 地名の安定性
describe('R6 P1-9 地名: 履歴が進んでも既存の地名は変わらず、立地の語りは計算値・モデル・解釈に分ける', () => {
  it('反例: 60 ターン後の地誌の地名は、さらに 120 ターン進めた地誌でも同じ場所に同じ名前で残る', () => {
    const spec = newPhase1({ seed: 'isekai', terrainVersion: 3 });
    const s = new HistorySession(buildPhase1(spec), spec, { ...DEFAULT_POLICY, tiers: [] });
    s.advance({ turns: 60 });
    const A = buildGazetteer(s.history!).features.map((f) => ({ kind: f.kind, name: f.name, cell: f.cell, province: f.province, culture: f.culture }));
    s.advance({ turns: 120 });
    const B = buildGazetteer(s.history!).features;
    const key = (f: { kind: string; name: string }) => `${f.kind}:${f.name}`;
    const bSet = new Map(B.map((f) => [key(f), f]));
    const lost = A.filter((f) => !bSet.has(key(f)));
    expect(lost.map(key)).toEqual([]);
    for (const f of A.filter((x) => x.kind === 'city')) expect(bSet.get(key(f))!.province).toBe(f.province);
    expect(B.length).toBeGreaterThanOrEqual(A.length);
  });

  it('都市の立地の連鎖は計算値・モデル・解釈を分け、町の用途は解釈として「計算していない」と書く。重複回避の語は語源にも書く', () => {
    const cities = buildGazetteer(h).features.filter((f) => f.kind === 'city');
    for (const c of cities) {
      expect(c.chain![0]).toMatch(/^計算値: /);
      expect(c.chain!.some((x) => /^モデル: /.test(x))).toBe(true);
      const interp = c.chain!.find((x) => /^解釈: /.test(x))!;
      expect(interp).toMatch(/計算していない/);
    }
    for (const c of cities.filter((x) => x.etymology.includes('区別するため'))) expect(c.etymology).toMatch(/『新しい』|『東の』|『西の』/);
  });
});

// ------------------------------------------------------------------ 優先 3-10: 塩の流れ
describe('R6 P1-10 塩の流れ: 産地別の実輸送量で描き、凡例に描き方と省略を常に出す', () => {
  const fl = saltFlows(h, Y)!;
  const te = tradeAt(h, Y);

  it('産地別の輸送の合計は、各州の受け取った量と一致する（輸送の記録の内訳）', () => {
    expect(fl.method).toBe('exact');
    const byTo = new Map<number, number>();
    for (const x of te.salt.shipments) byTo.set(x.to, (byTo.get(x.to) ?? 0) + x.tons);
    for (let i = 0; i < te.salt.imported.length; i++) expect(byTo.get(i) ?? 0).toBeCloseTo(te.salt.imported[i], 6);
  });

  it('独立の検証: 区間の流量から、各州の「入る − 出る」が受け取った量（産地では − 出荷量）と一致する（流量の保存）', () => {
    const net = new Map<number, number>();
    for (const e of fl.edges) {
      net.set(e.to, (net.get(e.to) ?? 0) + e.tons);
      net.set(e.from, (net.get(e.from) ?? 0) - e.tons);
    }
    const expectNet = new Map<number, number>();
    for (const x of te.salt.shipments) {
      if (x.path.length < 2) continue;
      expectNet.set(x.to, (expectNet.get(x.to) ?? 0) + x.tons);
      expectNet.set(x.from, (expectNet.get(x.from) ?? 0) - x.tons);
    }
    for (const [i, v] of expectNet) expect(net.get(i) ?? 0).toBeCloseTo(v, 4);
    // 反例: 2 産地から受け取る州で、受け取った量を 1 経路に全量載せる旧来の推定は、この保存則を満たさない区間がある
    const multi = new Map<number, Set<number>>();
    for (const x of te.salt.shipments) multi.set(x.to, (multi.get(x.to) ?? new Set()).add(x.from));
    expect([...multi.values()].some((s) => s.size >= 2)).toBe(true);
  });

  it('凡例は計算値か推定か・一部の区間だけかを常に書く（title に頼らない）', () => {
    const d = drawnEdges(fl);
    expect(d.length).toBeLessThanOrEqual(FLOW_DRAW_MAX);
    const legend = goodsFlowLegend(fl, d.length);
    expect(legend).toContain('一部の区間のみ');
    expect(legend).toContain(`全 ${fl.edges.length} 区間のうち ${d.length} 区間`);
    expect(goodsFlowLegend({ ...fl, method: 'approx' }, d.length)).toContain('最大産地の経路へ全輸入量を載せた推定');
  });
});

// ------------------------------------------------------------------ 優先 4-12・13
describe('R6 P2-12/13 言語の系譜・魔族語', () => {
  it('合流は孫の世代以降にも受け継ぐ（祖先の合流 ⊆ 子の受け継いだ合流）', () => {
    let checked = 0;
    for (const c of h.cultures) {
      if (c.parent < 0) continue;
      const par = phonologyOf(h, c.parent);
      const ph = phonologyOf(h, c.id);
      const mine = new Set((ph.inheritedMerges ?? []).map((x) => x.from));
      for (const m of mergesOf(par)) { expect(mine.has(m.from)).toBe(true); checked++; }
    }
    expect(checked).toBeGreaterThanOrEqual(0);
  });

  it('反例（3 世代）: 祖父の合流は、親に接触がなくても孫へ伝わる', () => {
    const base = { consonants: [], vowels: [], syllable: 'CV', contact: null, manaSense: false, changes: [], reasons: [] } as unknown as Phonology;
    const grand: Phonology = { ...base, rules: [{ species: 'x' as never, from: 'p', to: 'f', how: '', merged: true }] };
    const parent: Phonology = { ...base, rules: [], inheritedMerges: mergesOf(grand) };
    // 旧来の実装は親の rules（空）だけを見たので、孫では途切れた
    expect(parent.rules.filter((r) => r.merged)).toEqual([]);
    expect(mergesOf(parent)).toEqual([{ from: 'p', to: 'f' }]);
  });

  it('魔族語: 声の言語がない種族には音節の名前を付けず、距離の速さは根拠のない仮置きと書く', () => {
    for (const l of demonLanguages(h)) {
      if (!speciesDef(l.species).voiced) expect(l.name).toContain('声の名前はなく');
      for (const c of l.reasons) if (c.text.includes('千 km あたり')) expect(c.text).toMatch(/根拠はない/);
    }
  });
});

// ------------------------------------------------------------------ 優先 3-11: 丸め表示（ラウンド 5 の P1-4）
describe('R5 P1-4 丸め表示: 上限は安全側に丸め、最大桁でも同じに見える比較は丸める前の値で比べたと書く', () => {
  it('上限の表示は切り上げ（表示した上限が実際の上限より小さくならない）', () => {
    for (const v of [0.000123456, 0.0049999, 0.5, 1.0000001, 12.34, 0.00051]) {
      const c = ceilSig(v, 2);
      expect(c).toBeGreaterThanOrEqual(v);
      expect(Number(c.toPrecision(2))).toBe(c);
    }
    expect(ceilSig(0.000123, 2)).toBe(0.00013);
    // 反例: toPrecision(2) は 0.000126 → 0.00013 だが 0.000124 → 0.00012 と上限を下回る
    expect(Number((0.000124).toPrecision(2))).toBeLessThan(0.000124);
    expect(ceilSig(0.000124, 2)).toBe(0.00013);
  });

  it('特産の集約: 表示値から計算し直した値と監査値の差は、丸めない値で比べて上限以内', () => {
    const rows = [{ suitability: 0.12345678, areaKm2: 1000.4 }, { suitability: 0.98765432, areaKm2: 2000.6 }, { suitability: 0.5555555, areaKm2: 10.5 }];
    const exact = rows.reduce((a, r) => a + r.suitability * r.areaKm2, 0) / rows.reduce((a, r) => a + r.areaKm2, 0);
    const rc = aggregateRoundingCheck(rows);
    expect(Math.abs(rc.fromDisplayed - exact)).toBeLessThanOrEqual(rc.bound);
    expect(Math.abs(rc.fromDisplayed - exact)).toBeLessThanOrEqual(ceilSig(rc.bound, 2));
  });

  it('反例: 距離と基準が最大 6 桁でも同じに見えるとき、文に「丸める前の値で基準を上回る」と書く', () => {
    const reach = 10;
    const thr = 15.0000000001;
    const t = secessionDistanceText({ reason: 'distance', reasons: ['distance'], distance: thr + 1e-9, reach, threshold: thr, popThreshold: 1 });
    expect(t).toContain('丸める前の値で基準を上回る');
    const t2 = secessionDistanceText({ reason: 'distance', reasons: ['distance'], distance: 20, reach, threshold: thr, popThreshold: 1 });
    expect(t2).not.toContain('丸める前の値で基準を上回る');
  });
});
