// ループ 10（Codex ラウンド 10 判定 8/10）の修正の反例テスト。
// 未計算の人物事件・言い換えの因果・受け身の役割・同じ名前の国・同じ件数の別の州などを人工的に注入して、照合が検出することを確かめる
// （実生成で起きた不整合の証拠ではない）。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_STEP, REGION_LABEL_RE, snapshotAt, simulateHistory, type Fact, type HistEvent, type History } from '../history';
import {
  CAUSAL_TERMS, CONDITION_AUDIT_SCOPE_NOTE, INTERPRETIVE_TERMS, UNMODELED_RECORD_TERMS, VERIFIED_RECORD_SCOPE,
  branchIssues, claimSkeleton, claimTemplatesOf, conditionAudit, regionCheck, roleDirection, templateMatch, verifyEventRecord,
} from '../claimAudit';
import { CLAIM_TEMPLATES, CLAIM_TEMPLATE_SOURCE } from '../claimTemplates';
import { verifiedSecession } from '../persons';
import { GROUNDS_NOTE, SPECIALTY_SOURCES, formatMedievalAudit, medievalAudit } from '../medievalAudit';
import { SPECIALTY_DEFS } from '../specialties';
import { breakdownDiff, digestBreakdown, digestDiff, historyDigest } from '../historyDigest';
import { NARRATIVE_HISTORY_NOTE } from '../../ai/common';
import type { Claim } from '../claims';

const world = generateWorld({ seed: 'isekai', terrainVersion: 3 });
const h = simulateHistory(world);
const nm = (p: number) => h.polities[p].name;
const withEvent = (k: number, e: HistEvent, hh: History = h): History => ({ ...hh, events: hh.events.map((x, i) => (i === k ? e : x)) });
const findK = (pred: (e: HistEvent, k: number) => boolean) => h.events.findIndex(pred);
const byIdOf = (e: HistEvent) => new Map([...(e.facts ?? []), ...(e.evidence ?? []).flatMap((m) => m.facts)].filter((f) => f.id).map((f) => [f.id!, f]));

// ------------------------------------------------------------------ 優先 1: P1 歴史枠を主張単位で根拠に結ぶ
describe('R10 P1-1 歴史枠: 段の文を生成の定型文と構造化記録の差し込み口に分解して照合し、照合できない文は未検証側へ置く', () => {
  const warK = findK((e, k) => e.kind === 'war' && !!e.roles && e.success === true && !!e.outcome?.gained.length && verifyEventRecord(h, k).computed.length > 0);
  const e = h.events[warK];
  const A = e.roles!.attacker, B = e.roles!.defender;
  const rec = verifyEventRecord(h, warK);
  // 対象と時点が合う依存を持ち、照合を通る段
  const okStep = e.claims!.findIndex((c) => c.nature === 'computed' && rec.computed.includes(c.text) && !!c.deps?.length);
  /**
   * 照合を通る段の依存をそのまま使い、文だけを差し替えた段を足す。文を変えたら、元の文の位置に結んだ数量・州 ID は外す
   * （keep = true なら残す: 元の文の前の部分を保ったまま後ろに足す場合）
   */
  const withText = (text: string, base = e.claims![okStep], keep = false): History => {
    const c: Claim = text === base.text || keep ? { ...base, text } : { ...base, text, quantities: [], regions: [] };
    return withEvent(warK, { ...e, chain: [...e.chain, text], claims: [...e.claims!, c] });
  };
  const lastOf = (hh: History) => verifyEventRecord(hh, warK);

  it('実際の年代記（isekai）: 照合した計算値の段はすべて定型文の一覧に一致し、一覧は指定の歴史から集めたもので、計算していない出来事・因果・解釈の語を含まない', () => {
    expect(okStep).toBeGreaterThanOrEqual(0);
    let comp = 0, miss = 0;
    h.events.forEach((x, k) => {
      const r = verifyEventRecord(h, k);
      for (const t of r.computed) {
        comp++;
        const c = x.claims!.find((y) => y.text === t)!;
        expect(templateMatch(h, x, c).known, t).toBe(true);
      }
      miss += r.unverified.filter((u) => u.reason.split(' / ').some((x) => x.includes('定型文') && !x.startsWith('定型文の主張「'))).length; // ループ 12: 主張ごとの検査が働かなかった理由（差し込み値の照合不能などの帰結）は定型文の不一致ではない
    });
    // 空振りしないことの下限。次の作業 4 周目に既定が地形モデル 3 になり、isekai の歴史の出来事が 1,868 → 1,261 件に減ったので 9000 → 5000
    // （照合した段は 6,953。照合の中身の検査は変えていない）
    expect(comp).toBeGreaterThan(5000);
    // 一覧を集めた歴史（isekai を含む）では、定型文に一致しない計算値の段はない
    expect(miss).toBe(0);
    expect(CLAIM_TEMPLATE_SOURCE.histories.some((x) => x.includes('isekai'))).toBe(true);
    expect(CLAIM_TEMPLATE_SOURCE.engine).toBe(HISTORY_ENGINE_VERSION);
    const all = Object.values(CLAIM_TEMPLATES).flat();
    expect(all.length).toBeGreaterThan(50);
    for (const t of all) {
      expect(UNMODELED_RECORD_TERMS.test(t), t).toBe(false);
      expect(CAUSAL_TERMS.test(t.replace(/^→\s*/, '')), t).toBe(false);
      expect(INTERPRETIVE_TERMS.test(t), t).toBe(false);
      expect(t, t).not.toMatch(/刺客|倒れ/);
    }
  });

  it('一覧を集めていない世界（seed zeta）でも、計算値の段は定型文に一致する（一致しない段は照合できない段に分かれ、0 件に含めない）', () => {
    const hz = simulateHistory(generateWorld({ seed: 'zeta', terrainVersion: 3 }));
    let comp = 0, miss = 0, sameName = 0;
    hz.events.forEach((e, k) => {
      const r = verifyEventRecord(hz, k);
      comp += r.computed.length;
      for (const u of r.unverified) {
        if (!u.reason.split(' / ').some((x) => x.includes('定型文') && !x.startsWith('定型文の主張「'))) continue; // ループ 12: 主張ごとの検査が働かなかった理由（差し込み値の照合不能などの帰結）は定型文の不一致ではない
        // 同じ文に同名の州（例: 沿岸（41°N）が 2 つ）があると呼び名を州 ID に結べず、骨組みに呼び名が残る（照合できない段として外れる、安全側）。
        // その帰結の不一致は、呼び名を {州} に戻せば定型文に一致することを確かめて数えない（設定整合性 優先度 1 で歴史が変わり zeta に現れた）
        if (u.reason.includes('州 ID に結べない')) {
          const c = e.claims!.find((x) => x.text === u.text)!;
          // 次の作業 50 周目: 呼び名の位置を差し込み口にして、骨組みを監査と同じ claimSkeleton で作り直す。後から文字を置き換えると、州が 2 つ並ぶ文が
          // 「{州}・{州}」のまま残り、一覧の形「{州列}」（並びの一般化）と合わなかった。州 ID は使わない（-1。骨組みは位置と呼び名だけを見る）
          const regions = [...u.text.matchAll(REGION_LABEL_RE)].map((m) => ({ at: m.index!, label: m[0], province: -1 }));
          const sk = claimSkeleton(hz, { ...c, regions });
          expect((CLAIM_TEMPLATES as Record<string, readonly string[]>)[e.kind], sk).toContain(sk);
          sameName++;
          continue;
        }
        miss++;
      }
    });
    // 空振りしないことの下限。次の作業 4 周目に既定が地形モデル 3 になり、isekai の歴史の出来事が 1,868 → 1,261 件に減ったので 9000 → 5000
    // （照合した段は 6,953。照合の中身の検査は変えていない）
    expect(comp).toBeGreaterThan(5000);
    expect(miss).toBe(0);
    expect(sameName).toBeLessThanOrEqual(3);
  }, 120_000);

  it('反例（未計算の人物事件・言い換えの因果）: 対象と時点が合う依存を持つ computed 段に「王が刺客の手に倒れた」「兵力が増え、王は刺客に倒れた」と書けば、語の一覧に当たらなくても歴史枠に入れない', () => {
    const texts = [
      '王が刺客の手に倒れた',
      '兵力が増え、王は刺客に倒れた',
      `${nm(A)}の王が刺客の手に倒れた`,
      `${nm(A)}の兵力が増え、${nm(B)}の王は刺客に倒れた`,
      `${nm(A)}は${nm(B)}を滅ぼし尽くした`,
      `${nm(A)}の王は病に伏し、まもなく世を去った`,
    ];
    for (const text of texts) {
      // 旧来の検査（計算していない出来事の語・因果の接続・解釈の語の一覧）には当たらない言い回し
      expect(UNMODELED_RECORD_TERMS.test(text), text).toBe(false);
      expect(CAUSAL_TERMS.test(text), text).toBe(false);
      expect(INTERPRETIVE_TERMS.test(text), text).toBe(false);
      const r = lastOf(withText(text));
      expect(r.computed, text).not.toContain(text);
      const u = r.unverified.find((x) => x.text === text);
      expect(u, text).toBeTruthy();
      expect(u!.reason).toContain('定型文');
    }
    // 対照: 同じ依存・同じ文は通る
    const base = e.claims![okStep];
    expect(lastOf(withText(base.text)).computed).toContain(base.text);
  });

  it('反例（定型文に語を足す・言い換える）: 定型文の後ろに未計算の出来事を足す、定型文の一部を言い換えると、数量・国名・依存が正しくても歴史枠に入れない', () => {
    // 数量つきの段（数量の位置を保ったまま、後ろに文を足す）
    const qStep = e.claims!.findIndex((c) => c.nature === 'computed' && rec.computed.includes(c.text) && !!c.quantities?.length);
    expect(qStep).toBeGreaterThanOrEqual(0);
    const base = e.claims![qStep];
    for (const text of [`${base.text}。王は刺客に倒れた`, `${base.text}。兵力が増え、王は刺客に倒れた`, base.text.replace(/$/, '（王の死による）')]) {
      const r = lastOf(withText(text, base, true));
      // 数量・国名・依存は元の段のまま照合を通る（定型文だけが違う）
      expect(r.unverified.find((x) => x.text === text)?.reason.split(' / ').filter((x) => !x.includes('定型文')), text).toEqual([]);
      expect(r.computed, text).not.toContain(text);
      expect(r.unverified.find((x) => x.text === text)?.reason, text).toContain('定型文');
    }
    // 骨組み: 差し込み口（国・数量）以外の文字は残る
    const sk = claimSkeleton(h, { ...base, text: `${base.text}。王は刺客に倒れた` });
    expect(sk).toContain('王は刺客に倒れた');
    expect(claimTemplatesOf('war').has(sk)).toBe(false);
  });

  it('反例（定型文の差し込み口の外の語彙）: 語彙の一覧（動機など）は決まった文脈でだけ一般化し、一覧にない語は差し込めない', () => {
    const kStep = e.claims!.findIndex((c) => c.nature === 'computed' && /戦争目的「/.test(c.text));
    if (kStep >= 0) {
      const base = e.claims![kStep];
      const text = base.text.replace(/戦争目的「[^」]*」/, '戦争目的「王の仇討ち」');
      const r = lastOf(withText(text, base));
      expect(r.computed).not.toContain(text);
      expect(r.unverified.find((x) => x.text === text)?.reason).toContain('定型文');
    }
    // 別の種類の出来事の定型文は、この種類の一覧にない（種類ごとに照合する）
    const famineT = CLAIM_TEMPLATES.famine[0];
    expect(claimTemplatesOf('war').has(famineT)).toBe(false);
  });

  it('画面の保証文と検査範囲: 定型文と差し込み口の照合であることと、その限界（定型文が言う関係・段の間の因果は証明しない）を書く', () => {
    expect(VERIFIED_RECORD_SCOPE).toMatch(/定型文/);
    expect(VERIFIED_RECORD_SCOPE).toMatch(/1 字でも/);
    expect(VERIFIED_RECORD_SCOPE).toMatch(/CLAIM_TEMPLATE_SOURCE/);
    expect(VERIFIED_RECORD_SCOPE).toMatch(/保証しない/);
    expect(NARRATIVE_HISTORY_NOTE).toMatch(/定型文/);
    expect(NARRATIVE_HISTORY_NOTE).toMatch(/証明ではない/);
    const panel = readFileSync(new URL('../../components/AiPanel.tsx', import.meta.url), 'utf8');
    expect(panel).toMatch(/生成の定型文と構造化記録の値の対応を照合/);
    expect(panel).toMatch(/主張単位で照合できない計算値/);
  });
});

// ------------------------------------------------------------------ 優先 2: P1 条件監査と表示の扱いを揃える
describe('R10 P1-2 条件監査と表示: 州対象のない段・受け身の役割・同じ名前の国・独立と分立の州ごとの照合', () => {
  it('州 ID が結ばれていても依存先に州の対象がない段（noProvince）は、表示側でも照合できない段として歴史枠から外す', () => {
    // 州の呼び名を州 ID に結んだ計算値の段で、依存の州の対象をすべて国にすり替える
    let found: { k: number; step: number } | null = null;
    for (let k = 0; k < h.events.length && !found; k++) {
      const r = verifyEventRecord(h, k);
      h.events[k].claims?.forEach((c, step) => { if (!found && c.nature === 'computed' && c.regions?.length && r.computed.includes(c.text)) found = { k, step }; });
    }
    expect(found).not.toBeNull();
    const { k, step } = found!;
    const e = h.events[k];
    const c = e.claims![step];
    const deps = new Set(c.deps ?? []);
    const strip = (f: Fact): Fact => (f.id && deps.has(f.id) ? { ...f, target: (f.target ?? '').split(',').filter((t) => !t.startsWith('province:')).join(',') || `polity:${e.polities[0] ?? 0}`, members: f.members?.filter((m) => !m.startsWith('province:')) } : f);
    const bad: HistEvent = { ...e, facts: e.facts?.map(strip), evidence: e.evidence?.map((m) => ({ ...m, facts: m.facts.map(strip) })) };
    const refs = new Set([...(c.deps ?? [])].flatMap((d) => { const f = byIdOf(bad).get(d); return f ? [...(f.target ?? '').split(','), ...(f.members ?? [])] : []; }));
    expect(regionCheck(c, refs, () => '')).toMatchObject({ noProvince: true });
    const r = verifyEventRecord(withEvent(k, bad), k);
    expect(r.computed).not.toContain(c.text);
    expect(r.unverified.find((x) => x.text === c.text)?.reason).toContain('州の対象（province:）がなく');
  });

  it('受け身・言い換えの役割: 「A は B から攻撃を受けた」などを主語と相手を入れ替えて照合する（正しい向きは通し、反転は検出する）', () => {
    const e = h.events[findK((x) => x.kind === 'war' && !!x.roles && x.roles.allies.length > 0 && !!x.outcome?.gained.length && x.success === true)];
    const { attacker: A, defender: B, allies } = e.roles!;
    const ok = (t: string) => expect(roleDirection(e, t, nm), t).toMatchObject({ checked: 1, problems: [] });
    const bad = (t: string) => { const r = roleDirection(e, t, nm); expect(r.checked, t).toBe(1); expect(r.problems.length, t).toBe(1); expect(r.problems[0]).toContain('役割の向きの取り違え'); };
    ok(`${nm(B)}は${nm(A)}から攻撃を受けた`);
    bad(`${nm(A)}は${nm(B)}から攻撃を受けた`);
    ok(`${nm(B)}は${nm(A)}に攻められた`);
    bad(`${nm(A)}は${nm(B)}に攻められた`);
    ok(`${nm(B)}は${nm(A)}の侵攻を受けた`);
    bad(`${nm(A)}は${nm(B)}の侵攻を受けた`);
    // 能動の「に攻め」と読まない（受け身を先に当てる）
    expect(roleDirection(e, `${nm(A)}は${nm(B)}に攻め込まれた`, nm).problems.length).toBe(1);
    // 勝敗の言い換え: 勝った側が負けた側を破った
    ok(`${nm(A)}が${nm(B)}を破った`);
    bad(`${nm(B)}が${nm(A)}を破った`);
    ok(`${nm(A)}は${nm(B)}に勝利した`);
    bad(`${nm(B)}は${nm(A)}に勝利した`);
    // 加勢の受け身
    ok(`${nm(B)}は${nm(allies[0])}から加勢を受けた`);
    bad(`${nm(A)}は${nm(allies[0])}から加勢を受けた`);
    // 併合の受け身（講和の後の併合）
    const ak = findK((x) => x.kind === 'annex' && x.outcome?.how === 'peaceAnnex');
    const a = h.events[ak];
    expect(roleDirection(a, `${nm(a.outcome!.loser)}は${nm(a.outcome!.winner)}に併合された`, nm)).toMatchObject({ checked: 1, problems: [] });
    expect(roleDirection(a, `${nm(a.outcome!.winner)}は${nm(a.outcome!.loser)}に併合された`, nm).problems.length).toBe(1);
    // 服属の言い換え（宗主が小国を服属させた）
    const sk = findK((x) => x.kind === 'annex' && x.outcome?.how === 'submit');
    const s = h.events[sk];
    expect(roleDirection(s, `${nm(s.outcome!.winner)}は${nm(s.outcome!.loser)}を服属させた`, nm)).toMatchObject({ checked: 1, problems: [] });
    expect(roleDirection(s, `${nm(s.outcome!.loser)}は${nm(s.outcome!.winner)}を服属させた`, nm).problems.length).toBe(1);
    // 受け身の段を計算値の段に入れると、条件監査と歴史枠の両方で検出する
    const k = h.events.indexOf(e);
    const step = e.claims!.findIndex((c) => c.nature === 'computed' && (c.deps ?? []).some((d) => byIdOf(e).get(d)?.met !== undefined));
    const wrong = `${nm(A)}は${nm(B)}から攻撃を受けた`;
    const ev: HistEvent = { ...e, chain: e.chain.map((t, j) => (j === step ? wrong : t)), claims: e.claims!.map((c, j) => (j === step ? { ...c, text: wrong, quantities: [], regions: [] } : c)) };
    expect(conditionAudit(h, nm, [k]).issues).toEqual([]);
    expect(conditionAudit(withEvent(k, ev), nm, [k]).issues.some((x) => x.problem.includes('役割の向き'))).toBe(true);
    expect(verifyEventRecord(withEvent(k, ev), k).unverified.find((x) => x.text === wrong)?.reason).toContain('役割の向き');
    expect(CONDITION_AUDIT_SCOPE_NOTE).toMatch(/受け身/);
  });

  it('同じ名前の国: 名前が同じでも ID が違えば一致としない（名前から ID を決められない段は照合できない側に数え、歴史枠に入れない）', () => {
    const k = findK((x) => x.kind === 'war' && !!x.roles && x.roles.allies.length === 0 && x.success === true);
    const e = h.events[k];
    const { attacker: A, defender: B } = e.roles!;
    // 防衛側の名前を攻撃側と同じにする（分裂後に同じ名前を持つ国の想定）
    const twin = (p: number) => (p === B ? nm(A) : nm(p));
    // 旧来（名前が同じなら一致）なら「A が A を攻めた」は向きの照合を通っていた
    const r = roleDirection(e, `${nm(A)}が${nm(A)}を攻めた`, twin);
    expect(r).toMatchObject({ checked: 0, ambiguous: 1, problems: [] });
    // 名前の違う国どうしは ID で照合する: 加勢していない国を加勢国と書けば検出（名前の一致では通さない）
    const other = h.polities.find((p) => !e.polities.includes(p.id) && p.id !== A && p.id !== B)!.id;
    const withAlly: HistEvent = { ...e, roles: { ...e.roles!, allies: [other] }, polities: [...e.polities, other] };
    const stranger = h.polities.find((p) => ![...withAlly.polities].includes(p.id) && p.name !== nm(other))!.id;
    const r2 = roleDirection({ ...withAlly, polities: [...withAlly.polities, stranger] }, `${nm(stranger)}が${nm(B)}に加勢`, nm);
    expect(r2.problems.length).toBe(1);
    // 歴史枠: 同じ名前の国のある出来事で役割の語を書いた段は、照合できない段に分ける
    const step = e.claims!.findIndex((c) => c.nature === 'computed' && verifyEventRecord(h, k).computed.includes(c.text));
    const text = `${nm(A)}が${nm(A)}を攻めた`;
    const ev: HistEvent = { ...e, chain: [...e.chain, text], claims: [...e.claims!, { ...e.claims![step], text, quantities: [], regions: [] }] };
    const v = verifyEventRecord(withEvent(k, ev), k, twin);
    expect(v.computed).not.toContain(text);
    expect(v.unverified.find((x) => x.text === text)?.reason).toContain('同じ名前の別の国');
    expect(conditionAudit(h).unverifiable.some((x) => x.reason.includes('同じ名前の別の国'))).toBe(true);
  });

  it('反例（独立の members を同じ件数の別の州に置き換える）: 件数・対象国が合っていても、州ごとに前後の記録と照合して検出する', () => {
    const k = findK((x) => verifiedSecession(h, x) !== null && !!x.facts?.some((f) => f.label.startsWith('独立の乱数')));
    expect(k).toBeGreaterThanOrEqual(0);
    const e = h.events[k];
    const [nid, old] = e.polities;
    const moved = e.facts!.find((f) => f.label.startsWith('独立した州'))!;
    expect(branchIssues(e, byIdOf(e), nm, h)).toMatchObject({ checked: true, problems: [] });
    // 旧支配国に残った州（前後の記録で旧支配国の州）から、同じ件数を選ぶ
    const before = snapshotAt(h, e.year - HISTORY_STEP), after = snapshotAt(h, e.year);
    const kept = [...after.owner.keys()].filter((i) => before.owner[i] === old && after.owner[i] === old);
    expect(kept.length).toBeGreaterThanOrEqual(moved.value);
    const swapped: Fact = { ...moved, members: kept.slice(0, moved.value).map((i) => `province:${i}`) };
    const bad: HistEvent = { ...e, facts: e.facts!.map((f) => (f === moved ? swapped : f)) };
    // 旧来の検査（対象 = 新国,旧支配国・件数 = 一覧の長さ）は通る
    expect(swapped.target).toBe(`polity:${nid},polity:${old}`);
    expect(swapped.members!.length).toBe(swapped.value);
    const r = branchIssues(bad, byIdOf(bad), nm, h)!;
    expect(r.problems.some((p) => p.problem.includes('件数ではなく州ごとの照合'))).toBe(true);
    expect(conditionAudit(withEvent(k, bad), nm, [k]).issues.some((x) => x.problem.includes('州ごとの照合'))).toBe(true);
    // 新国の記録（分離元・成立年）と出来事が合わなければ検出
    // 分離元を実際の元の国（old）と違う国にする（次の作業 6 周目: 歴史が変わって old = 0 の独立が選ばれ、「nid === 0 ? 1 : 0」では分離元が変わらなかった）
    const wrongParent = [0, 1, 2].find((x) => x !== old && x !== nid)!;
    const hp: History = { ...h, polities: h.polities.map((p) => (p.id === nid ? { ...p, parent: wrongParent } : p)) };
    expect(branchIssues(e, byIdOf(e), nm, hp)!.problems.some((p) => p.problem.includes('分離元'))).toBe(true);
    // 歴史が渡されなければ照合できないとして理由を残す（問題にも、照合済みにもしない）
    expect(branchIssues(bad, byIdOf(bad), nm)!.unverifiable!.some((x) => x.includes('歴史の記録が渡されていない'))).toBe(true);
  });

  it('反例（分立先の食い違い）: 内戦・中央崩壊の分立した国の一覧・新国の記録・分立した州を前後の記録と照合する', () => {
    for (const kind of ['civilwar', 'collapse'] as const) {
      const k = findK((x) => x.kind === kind && !!x.split?.parties.length && (branchIssues(x, byIdOf(x), nm, h)?.problems.length ?? 1) === 0 && !(branchIssues(x, byIdOf(x), nm, h)?.unverifiable?.length));
      expect(k, kind).toBeGreaterThanOrEqual(0);
      const e = h.events[k];
      const label = kind === 'civilwar' ? '自立した勢力の数' : '分立した新しい国';
      const list = e.facts!.find((f) => f.label.startsWith(label));
      // 分立した国の計算値の一覧を、同じ件数の別の国に置き換える
      if (list) {
        const others = h.polities.filter((p) => !e.split!.parties.includes(p.id) && p.id !== e.split!.from).slice(0, list.members!.length).map((p) => `polity:${p.id}`);
        const bad: HistEvent = { ...e, facts: e.facts!.map((f) => (f === list ? { ...f, members: others } : f)) };
        expect(branchIssues(bad, byIdOf(bad), nm, h)!.problems.some((p) => p.problem.includes('分立した国の計算値の一覧')), kind).toBe(true);
      }
      // 分立した国を、記録上その国から分かれていない国に置き換える
      const stranger = h.polities.find((p) => p.parent !== e.split!.from && p.id !== e.split!.from)!.id;
      const bad2: HistEvent = { ...e, split: { ...e.split!, parties: [stranger, ...e.split!.parties.slice(1)] } };
      expect(branchIssues(bad2, byIdOf(bad2), nm, h)!.problems.some((p) => p.problem.includes('分離元')), kind).toBe(true);
      if (kind === 'civilwar') {
        const moved = e.facts!.find((f) => f.label.startsWith('分立した州'));
        if (moved) {
          const before = snapshotAt(h, e.year - HISTORY_STEP), after = snapshotAt(h, e.year);
          const kept = [...after.owner.keys()].filter((i) => before.owner[i] === e.split!.from && after.owner[i] === e.split!.from);
          const bad3: HistEvent = { ...e, facts: e.facts!.map((f) => (f === moved ? { ...f, members: kept.slice(0, moved.members!.length).map((i) => `province:${i}`) } : f)) };
          if (kept.length >= moved.members!.length) expect(branchIssues(bad3, byIdOf(bad3), nm, h)!.problems.some((p) => p.problem.includes('州ごとの照合'))).toBe(true);
        }
      }
    }
  });

  it('実際の年代記（isekai）: 条件監査の問題 0 件。前後の記録と照合できなかった分岐の結果・同じ名前の国は理由ごとに件数を残す', () => {
    const a = conditionAudit(h);
    expect(a.issues).toEqual([]);
    const reasons = a.unverifiable.map((x) => x.reason);
    // ループ 11 の P1-2: 出来事ごとの移転の記録（moves）と記録しない移転（expansions）で照合できるようになり、isekai では照合できなかった分岐の結果は 0 件（loopR11.test.ts）
    // 次の作業 6 周目: 遷都した国が同じターンの後の出来事（併合・滅亡）でなくなった遷都（前提は照合済み、loopR11・foundingRecords）だけは残る
    // 次の作業 9 周目: 版 23 の isekai では、同じターンに首都を 3 回失った国（ヴェラムナードゥ 820 年）の前の 2 回の遷都先が、この年の記録の首都では
    // 確かめられない理由も残る（前提 = 同じ年・同じ国の後の遷都があり、記録の首都が最後の遷都先であることは foundingRecords.test.ts で照合）
    expect(reasons.filter((r) => r.startsWith('分岐の結果のうち前後の記録と照合できなかったもの')
      && !r.includes('遷都: 同じターンの後の出来事（併合・滅亡）で国がなくなり')
      && !r.includes('遷都: 同じターンの後の出来事でまた首都が動き'))).toEqual([]);
    expect(reasons.some((r) => r.includes('同じ名前の別の国'))).toBe(true);
    expect(CONDITION_AUDIT_SCOPE_NOTE).toMatch(/各州が前の記録で旧支配国の州/);
  });
});

// ------------------------------------------------------------------ 優先 3: 架空要素・地球由来
describe('R10 P1-3 特産ごとの知見の所在・参照先が支持する範囲と仮定の区別（架空要素の整理はユーザー確認待ちのまま）', () => {
  it('地球由来の特産はすべて定義ごとに所在（文献）か「所在なし」を持ち、マナ由来は架空として文献を付けない', () => {
    const rows = medievalAudit();
    for (const d of SPECIALTY_DEFS) {
      const r = rows.find((x) => x.source === `specialty:${d.id}`)!;
      const g = r.grounds!;
      if (d.basis === 'mana') { expect(g.check, d.id).toBe('fictional'); continue; }
      expect(d.id in SPECIALTY_SOURCES, d.id).toBe(true);
      const src = SPECIALTY_SOURCES[d.id];
      if (src) { expect(g.check).toBe('cited'); expect(g.source).toBe(src.source); expect(g.supports.startsWith(src.supports)).toBe(true); } // ループ 12: 複合定義は主張ごとの支持を後ろに足す
      else { expect(g.check).toBe('none'); expect(g.source).toContain('所在なし'); }
      // 参照先が支持するとした範囲と、調整用の仮定（式・係数）は別の欄
      expect(g.assumption).toMatch(/仮定/);
      expect(g.supports).not.toBe(g.assumption);
    }
    expect(Object.values(SPECIALTY_SOURCES).filter(Boolean).length).toBeGreaterThan(20);
    // ループ 11 で所在なしの 5 定義にも所在を付けた（loopR11.test.ts）。所在なしの扱い（null → 「所在なし」）自体は残す
    expect(Object.values(SPECIALTY_SOURCES).every((x) => x !== null)).toBe(true);
    expect(formatMedievalAudit(rows)).toContain('| 参照先が支持するとした範囲 |');
    expect(GROUNDS_NOTE).toMatch(/式・係数（調整用の仮定）はこの範囲に含めない/);
    const doc = readFileSync(new URL('../../../docs/思想・要件.md', import.meta.url), 'utf8');
    expect(doc).toContain('ループ 10 でも確定していない');
    expect(doc).toContain('SPECIALTY_SOURCES');
  });
});

// ------------------------------------------------------------------ 優先 4: P2 版比較の差の内訳
describe('R10 P2-4 版比較: 要約の項目の差を鍵ごとの内訳に分け、意図した差だけかを確かめられる', () => {
  it('内訳は、段の regions・出来事の transferOf などの鍵の違いを個別に示す（要約の項目は同じ claims・links でも鍵が分かれる）', () => {
    const k = findK((e) => e.kind === 'annex' && !!e.transferOf);
    const e = h.events[k];
    const kr = findK((x) => !!x.claims?.some((c) => c.regions?.length));
    const er = h.events[kr];
    const a = digestBreakdown(h);
    const mut = (ev: HistEvent) => withEvent(k, ev);
    const noRegions = withEvent(kr, { ...er, claims: er.claims!.map((c) => ({ ...c, regions: undefined })) });
    expect(digestDiff(historyDigest(h), historyDigest(noRegions))).toEqual(['claims']);
    expect(breakdownDiff(a, digestBreakdown(noRegions))).toEqual(['claims.claims.regions']);
    const noLink = mut({ ...e, transferOf: undefined });
    expect(digestDiff(historyDigest(h), historyDigest(noLink))).toEqual(['links']);
    expect(breakdownDiff(a, digestBreakdown(noLink))).toEqual(['links.transferOf']);
    const textChanged = mut({ ...e, claims: e.claims!.map((c, j) => (j === 0 ? { ...c, text: `${c.text}。` } : c)) });
    expect(breakdownDiff(a, digestBreakdown(textChanged))).toEqual(['claims.claims.text']);
    expect(breakdownDiff(a, digestBreakdown(h))).toEqual([]);
  });

  it('版比較のスクリプトは意図した差の一覧を受け取り、一覧にない鍵の差を「意図しない差」として数える。最終コミットの監査の出力がある', () => {
    const sh = readFileSync(new URL('../../../scripts/audit-version-compare.sh', import.meta.url), 'utf8');
    const rep = readFileSync(new URL('../../../scripts/audit-version-compare-report.mjs', import.meta.url), 'utf8');
    expect(sh).toContain('意図した差の JSON');
    expect(sh).toMatch(/cp "\$ROOT\/src\/engine\/historyDigest.ts" "\$TW\/src\/engine\/historyDigest.ts"/);
    expect(rep).toContain('意図しない差');
    expect(rep).toContain('liveFields');
    const intended = JSON.parse(readFileSync(new URL('../../../docs/audit/intended-diff-9612991-0e0660e.json', import.meta.url), 'utf8'));
    expect(Object.keys(intended).sort()).toEqual(['claims.claims.regions', 'links.about', 'links.id', 'links.transferOf']);
  });

  it('版: 今回は検査・表示の層の変更で、歴史エンジンの版は 14、乱数の版は 3 のまま', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(14); // ループ 11 で 15 に上げた（loopR11.test.ts）
    expect(HISTORY_RNG_VERSION).toBeGreaterThanOrEqual(3); // 次の作業 17 周目で 4（nextP17.test.ts で確かめる）
  });
});
