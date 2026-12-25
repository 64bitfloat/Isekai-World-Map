// ループ 11（Codex ラウンド 11 判定 8/10）の修正の反例テスト。
// 宗教・民族の取り違え・定型文の関係・照合できない分岐の結果・移転の連鎖などを人工的に注入して、照合が検出することを確かめる
// （実生成で起きた不整合の証拠ではない）。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_STEP, MOTIVE_INFO, simulateHistory, snapshotAt, type HistEvent, type History } from '../history';
import { VERIFIED_RECORD_SCOPE, auditSlots, branchIssues, claimSkeleton, conditionAudit, movesCheck, slotNames, templateMatch, verifyEventRecord } from '../claimAudit';
import { CLAIM_TEMPLATES } from '../claimTemplates';
import { TEMPLATE_SUPPORT } from '../claimTemplateSupport';
import { NARRATIVE_HISTORY_DETAIL, NARRATIVE_HISTORY_NOTE } from '../../ai/common';
import { SPECIALTY_SOURCES, BIBLIO_CHECK, formatMedievalAudit, medievalAudit } from '../medievalAudit';
import type { Claim, ClaimSlot } from '../claims';

const world = generateWorld({ seed: 'isekai', terrainVersion: 3 });
const h = simulateHistory(world);
const withEvent = (k: number, e: HistEvent, hh: History = h): History => ({ ...hh, events: hh.events.map((x, i) => (i === k ? e : x)) });
const findK = (pred: (e: HistEvent, k: number) => boolean) => h.events.findIndex(pred);
const byIdOf = (e: HistEvent) => new Map([...(e.facts ?? []), ...(e.evidence ?? []).flatMap((m) => m.facts)].filter((f) => f.id).map((f) => [f.id!, f]));
/** 段 s の文と差し込み値を置き換えた出来事 */
const withClaim = (e: HistEvent, s: number, c: Claim): HistEvent => ({ ...e, chain: e.chain.map((t, i) => (i === s ? c.text : t)), claims: e.claims!.map((x, i) => (i === s ? c : x)) });
/** 文の差し込み値 x を、別の名前（label）・ID（ref）に差し替える（後ろの差し込み値・数量・州の位置もずらす） */
function swapSlot(c: Claim, x: ClaimSlot, label: string, ref = x.ref): Claim {
  const d = label.length - x.label.length;
  const shift = <T extends { at: number }>(y: T): T => (y.at > x.at ? { ...y, at: y.at + d } : y);
  return {
    ...c,
    text: c.text.slice(0, x.at) + label + c.text.slice(x.at + x.label.length),
    slots: c.slots!.map((y) => (y === x ? { ...y, label, ref } : shift(y))),
    quantities: c.quantities?.map(shift),
    regions: c.regions?.map(shift),
  };
}

// ------------------------------------------------------------------ 優先 1: P1 主張の各値と関係を根拠に結ぶ
describe('R11 P1-1 差し込み値を ID・根拠の計算値・主体・時点・構造化記録に結ぶ', () => {
  const convK = findK((e, k) => e.kind === 'convert' && e.about?.variant === 'stateFaith' && verifyEventRecord(h, k).computed.length > 0);
  const conv = h.events[convK];
  const cs = conv.claims!.findIndex((c) => (c.slots ?? []).length >= 2);
  const relSlot = conv.claims![cs].slots!.find((x) => x.ref === `religion:${conv.about!.religion}`)!;
  const other = h.religions.find((r) => r.id !== conv.about!.religion && !conv.claims![cs].text.includes(r.name))!;

  it('実際の年代記（isekai）: 改宗の段は差し込み値（宗教・教義・改める前の首都の信仰）を持ち、照合を通って歴史の枠に入る', () => {
    expect(convK).toBeGreaterThanOrEqual(0);
    expect(relSlot).toBeDefined();
    expect(other).toBeDefined();
    const r = verifyEventRecord(h, convK);
    expect(r.computed).toContain(conv.claims![cs].text);
    expect(auditSlots(h, conv, conv.claims![cs], byIdOf(conv)).problems).toEqual([]);
  });

  it('反例（レビュー）: 宗教 A を世界に存在する別の宗教 C に差し替えた文は、骨組みが同じでも歴史の枠に入らない', () => {
    // 1) 文の名前だけを C に替える（差し込み値の ID は A のまま）: ID から作り直した名前と違う
    const c1 = swapSlot(conv.claims![cs], relSlot, other.name);
    expect(claimSkeleton(h, c1)).toBe(claimSkeleton(h, conv.claims![cs]));
    expect(templateMatch(h, conv, c1).known).toBe(true);
    const r1 = verifyEventRecord(withEvent(convK, withClaim(conv, cs, c1)), convK);
    expect(r1.computed).not.toContain(c1.text);
    expect(r1.unverified.find((u) => u.text === c1.text)?.reason).toMatch(/ID から作り直した名前.*と違う/);
    // 2) 名前と ID を C にそろえる（生成側が別の宗教を差し込んだ想定）: 根拠の計算値の一覧（members）と出来事の宗教（about）にない
    const c2 = swapSlot(conv.claims![cs], relSlot, other.name, `religion:${other.id}`);
    const r2 = verifyEventRecord(withEvent(convK, withClaim(conv, cs, c2)), convK);
    expect(r2.computed).not.toContain(c2.text);
    expect(r2.unverified.find((u) => u.text === c2.text)?.reason).toMatch(/根拠 .* の一覧/);
    // 3) 根拠の計算値の一覧まで C にそろえても、出来事の構造化記録（about.religion）と違う
    const fid = relSlot.factId;
    const e3 = { ...withClaim(conv, cs, c2), facts: conv.facts!.map((f) => (f.id === fid ? { ...f, members: [`religion:${other.id}`] } : f)) };
    const r3 = verifyEventRecord(withEvent(convK, e3), convK);
    expect(r3.computed).not.toContain(c2.text);
    expect(r3.unverified.find((u) => u.text === c2.text)?.reason).toMatch(/出来事の宗教/);
  });

  it('反例: 差し込み値に結ばない宗教・民族の名前（生成時の ID がない固有名）は、骨組みに残って定型文と一致せず、名前の照合でも外れる', () => {
    const c = { ...conv.claims![cs], slots: conv.claims![cs].slots!.filter((x) => x !== relSlot) };
    expect(templateMatch(h, conv, c).known).toBe(false);
    expect(auditSlots(h, conv, c, byIdOf(conv)).problems.join()).toMatch(/結んでいない/);
  });

  it('反例: 主体・時点の取り違え（差し込み値の主体を別の国に、時点を別の年に）を検出する', () => {
    const bad = { ...conv.claims![cs], slots: conv.claims![cs].slots!.map((x) => (x === relSlot ? { ...x, about: 'polity:99999', year: x.year - 50 } : x)) };
    const p = auditSlots(h, conv, bad, byIdOf(conv)).problems.join('\n');
    expect(p).toMatch(/主体 polity:99999/);
    expect(p).toMatch(/時点/);
  });

  it('反例: 独立の段の民族を、世界に存在する別の民族に差し替えた文は歴史の枠に入らない', () => {
    const secK = findK((e, k) => e.kind === 'secession' && (e.claims ?? []).some((c) => (c.slots ?? []).some((x) => x.ref.startsWith('culture:') && !x.ref.endsWith(':-1'))) && verifyEventRecord(h, k).computed.length > 0);
    expect(secK).toBeGreaterThanOrEqual(0);
    const e = h.events[secK];
    const s = e.claims!.findIndex((c) => (c.slots ?? []).some((x) => x.ref.startsWith('culture:') && !x.ref.endsWith(':-1')));
    const x = e.claims![s].slots!.find((y) => y.ref.startsWith('culture:') && !y.ref.endsWith(':-1'))!;
    const oc = h.cultures.find((c) => `culture:${c.id}` !== x.ref && !e.claims![s].text.includes(c.name))!;
    const c = swapSlot(e.claims![s], x, oc.name, `culture:${oc.id}`);
    expect(templateMatch(h, e, c).known).toBe(true);
    const r = verifyEventRecord(withEvent(secK, withClaim(e, s, c)), secK);
    expect(r.computed).not.toContain(c.text);
  });

  it('反例: 戦争目的の動機を別の動機に差し替えた講和の段は、出来事の主な動機と違うので外す', () => {
    const warK = findK((e, k) => e.kind === 'war' && (e.claims ?? []).some((c) => (c.slots ?? []).some((x) => x.ref.startsWith('motive:') && c.text.includes('戦争目的'))) && verifyEventRecord(h, k).computed.length > 0);
    expect(warK).toBeGreaterThanOrEqual(0);
    const e = h.events[warK];
    const s = e.claims!.findIndex((c) => (c.slots ?? []).some((x) => x.ref.startsWith('motive:') && c.text.includes('戦争目的')));
    const x = e.claims![s].slots!.find((y) => y.ref.startsWith('motive:'))!;
    const otherKey = Object.keys(MOTIVE_INFO).find((k) => `motive:${k}` !== x.ref && slotNames(h, `motive:${k}`))!;
    const c = swapSlot(e.claims![s], x, slotNames(h, `motive:${otherKey}`)![0], `motive:${otherKey}`);
    const fid = x.factId;
    const e2 = { ...withClaim(e, s, c), facts: e.facts!.map((f) => (f.id === fid ? { ...f, members: [`motive:${otherKey}`] } : f)) };
    const r = verifyEventRecord(withEvent(warK, e2), warK);
    expect(r.computed).not.toContain(c.text);
    expect(r.unverified.find((u) => u.text === c.text)?.reason).toMatch(/主な動機/);
  });

  it('定型文の関係: 「勝ちの勢いに押され、…が服属」は生成しない（勝利の後の服属は事実の段 + モデルの規則の段に分け、同じ年の服属の出来事と照合）', () => {
    expect(Object.values(CLAIM_TEMPLATES).flat().some((t) => t.includes('勝ちの勢いに押され'))).toBe(false);
    expect(Object.values(CLAIM_TEMPLATES).flat().some((t) => t.startsWith('干ばつで'))).toBe(false);
    for (const e of h.events) for (const c of e.claims ?? []) expect(c.text).not.toMatch(/勝ちの勢いに押され|勝ち続けている|勝つたびに増え、時とともに冷める/);
    const warK = findK((e) => e.kind === 'war' && (e.facts ?? []).some((f) => f.label === '勝ちの勢いで服属した国' && (f.members ?? []).length > 0));
    if (warK >= 0) {
      const e = h.events[warK];
      expect(branchIssues(e, byIdOf(e), (p) => h.polities[p].name, h)!.problems).toEqual([]);
      // 同じ年の服属の出来事を消すと、服属した国の照合で問題になる
      const sub = e.facts!.find((f) => f.label === '勝ちの勢いで服属した国')!;
      const c = Number(sub.members![0].slice(7));
      const hh = { ...h, events: h.events.filter((x) => !(x.kind === 'annex' && x.year === e.year && x.outcome?.loser === c)) };
      const k2 = hh.events.indexOf(e);
      expect(branchIssues(e, byIdOf(e), (p) => h.polities[p].name, hh)!.problems.map((p) => p.problem).join()).toMatch(/同じ年の「服属」の出来事/);
      expect(verifyEventRecord(hh, k2).computed.some((t) => t.includes('勝利の後、同じターンに'))).toBe(false);
      // 元の歴史では、勝利の後の服属の段は照合を通って歴史の枠に入る（役割の向きの語を使わない文）
      expect(verifyEventRecord(h, warK).computed.some((t) => t.includes('勝利の後、同じターンに服属した国'))).toBe(true);
    }
  });

  it('定型文の意味の対応（手書きの判定）: 定型文の一覧と判定の一覧の鍵が一致し、モデル・未判定の定型文は歴史の枠に入らない', () => {
    for (const [kind, ts] of Object.entries(CLAIM_TEMPLATES)) {
      expect(Object.keys(TEMPLATE_SUPPORT[kind] ?? {}).sort(), kind).toEqual([...ts].sort());
    }
    expect(Object.keys(TEMPLATE_SUPPORT).sort()).toEqual(Object.keys(CLAIM_TEMPLATES).sort());
    // 一般論を含む定型文（教義の選択の地球の宗教史）は、計算値の型でもモデル・解釈の欄へ
    // 判定が model の定型文のどれか（どの教義の文が現れるかは歴史による。設定整合性 優先度 1 で歴史が変わり、最初の 1 種だけでは現れなくなった）
    const modelTs = new Set(Object.entries(TEMPLATE_SUPPORT.religion).filter(([, v]) => v.verdict === 'model').map(([t]) => t));
    expect(modelTs.size).toBeGreaterThan(0);
    let seenModel = 0;
    h.events.forEach((e, k) => {
      if (e.kind !== 'religion') return;
      const c = e.claims?.find((x) => x.nature === 'computed' && modelTs.has(claimSkeleton(h, x)));
      if (!c) return;
      const r = verifyEventRecord(h, k);
      expect(r.computed).not.toContain(c.text);
      expect(r.interpretive.some((x) => x.text === c.text && x.nature === 'model')).toBe(true);
      seenModel++;
    });
    expect(seenModel).toBeGreaterThan(0);
    // 判定を外した定型文（deny-by-default）: 一致しても歴史の枠に入れない
    // 飢饉の出来事で確かめる（次の作業 1 周目でマナ分布が変わり isekai の歴史に飢饉が現れなくなったので、なければ魔石の枯渇で）。
    // その種類の判定をすべて外すと、段は歴史の枠に入らない
    const kindOf = (kd: string) => findK((e, kk) => e.kind === kd && verifyEventRecord(h, kk).computed.length > 0);
    const kind = kindOf('famine') >= 0 ? 'famine' : 'deplete';
    const k = kindOf(kind);
    expect(k).toBeGreaterThanOrEqual(0);
    const table = TEMPLATE_SUPPORT[kind] as Record<string, unknown>;
    const saved = { ...table };
    for (const t of CLAIM_TEMPLATES[kind]) delete table[t];
    try {
      const r = verifyEventRecord(h, k);
      expect(r.computed).toEqual([]);
      expect(r.unverified.some((u) => u.reason.includes('意味の対応') && u.reason.includes('未判定'))).toBe(true);
    } finally { Object.assign(table, saved); }
  });

  it('実際の年代記（isekai）: 歴史の枠に入れた段の差し込み値はすべて照合を通り、宗教・民族の名前はすべて差し込み値に結ばれている', () => {
    let slots = 0, snap = 0;
    h.events.forEach((e, k) => {
      const r = verifyEventRecord(h, k);
      const byId = byIdOf(e);
      for (const t of r.computed) {
        const c = e.claims!.find((x) => x.text === t)!;
        const a = auditSlots(h, e, c, byId);
        expect(a.problems, t).toEqual([]);
        slots += (c.slots ?? []).length;
        snap += a.snapshotChecked;
      }
    });
    expect(slots).toBeGreaterThan(500);
    expect(snap).toBeGreaterThan(0);
  });
});

// ------------------------------------------------------------------ 優先 2: P1 分岐の照合不能を表示にも反映する
describe('R11 P1-2 分岐の結果の照合不能を段に対応づけ、歴史の枠から外す', () => {
  /** 独立の結果を主張する段（独立の乱数の判定の段）が歴史の枠に入っている独立 */
  const rollStep = (e: HistEvent) => {
    const roll = (e.facts ?? []).find((f) => f.label.startsWith('独立の乱数'));
    return roll ? e.claims!.findIndex((c) => c.nature === 'computed' && (c.deps ?? []).includes(roll.id!)) : -1;
  };
  const secK = findK((e, k) => e.kind === 'secession' && !!e.moves?.length && rollStep(e) >= 0 && verifyEventRecord(h, k).computed.includes(e.claims![rollStep(e)].text));
  const e = h.events[secK];
  const moved = e.facts!.find((f) => f.label.startsWith('独立した州'))!;
  // 独立した州の計算値は段に結ばれていない（step = -1）ので、照合できないときは結果を主張する段（乱数の判定の段）を外す
  const step = rollStep(e);

  it('出来事ごとの州の移転（moves）を記録し、同じターンの移転の連鎖で照合する（実生成の独立・内戦・中央崩壊・戦争・服属で問題 0）', () => {
    expect(secK).toBeGreaterThanOrEqual(0);
    let n = 0;
    for (const x of h.events) {
      if (!['secession', 'civilwar', 'collapse', 'war', 'annex'].includes(x.kind)) continue;
      const br = branchIssues(x, byIdOf(x), (p) => h.polities[p].name, h);
      if (!br) continue;
      expect(br.problems.map((p) => p.problem), `${x.year} ${x.title}`).toEqual([]);
      if (x.moves?.length) n++;
    }
    expect(n).toBeGreaterThan(50);
    // 同じターンの別の出来事が同じ州を動かしても、移転の順番で照合できる（前回は照合不能だった型）
    const busy = h.events.filter((x) => x.moves?.some((m) => h.events.some((y) => y !== x && y.year === x.year && y.moves?.some((z) => z.p === m.p))));
    expect(busy.length).toBeGreaterThan(0);
    // 前の記録で無主の州が同じターンの取り込み（出来事として記録しない移転 h.expansions）で元の国に入ってから移った場合も、連鎖で照合できる（前回は照合不能）
    expect(h.expansions!.length).toBeGreaterThan(0);
    const viaExp = h.events.filter((x) => x.moves?.some((m) => m.from >= 0 && snapshotAt(h, x.year - HISTORY_STEP).owner[m.p] === -1));
    expect(viaExp.length).toBeGreaterThan(0);
    for (const x of viaExp) {
      const br = branchIssues(x, byIdOf(x), (p) => h.polities[p].name, h);
      if (br) expect(br.unverifiableSteps, x.title).toEqual([]);
    }
    // 全出来事で、分岐の結果を照合できなかった件数は 0（isekai）。
    // 次の作業 6 周目: ただし、遷都した国が同じターンの後の出来事（併合・滅亡）でなくなり、この年の記録に首都がない遷都は除く（前提を照合したうえで照合できない側。2 件）
    // 次の作業 9 周目: 同じターンに首都を何度も失った国の前の遷都（版 23 の isekai で 2 件）も除く。前提（同じ年・同じ国の後の遷都があり、
    // この年の記録の首都が遷都先と違う）を確かめる
    let unv = 0, ended = 0, again = 0;
    h.events.forEach((x, k) => {
      const r = branchIssues(x, byIdOf(x), (p) => h.polities[p].name, h);
      const steps = r?.unverifiableSteps ?? [];
      const e = steps.filter((s) => s.reason.startsWith('遷都: 同じターンの後の出来事（併合・滅亡）で国がなくなり'));
      if (e.length) { ended++; expect(x.kind).toBe('relocate'); expect(h.polities[x.polities[0]].fell).toBe(x.year); }
      const a = steps.filter((s) => s.reason.startsWith('遷都: 同じターンの後の出来事でまた首都が動き'));
      if (a.length) {
        again++;
        expect(x.kind).toBe('relocate');
        // 後の出来事は同じ国の遷都か、同じ国の中央崩壊（split.from。次の作業 11 周目に版 25 の isekai カチ 1800 年で現れた）
        expect(h.events.some((y, j) => j > k && y.year === x.year && ((y.kind === 'relocate' && y.polities[0] === x.polities[0]) || (y.kind === 'collapse' && y.split?.from === x.polities[0])))).toBe(true);
        expect(snapshotAt(h, x.year).capital[x.polities[0]]).not.toBe(x.province);
      }
      unv += steps.length - e.length - a.length;
    });
    expect(unv).toBe(0);
    expect(ended).toBeLessThanOrEqual(3);
    expect(again).toBeLessThanOrEqual(3);
  });

  it('反例: 照合できない分岐の結果（前の記録で無主の州）は、その結果を主張する段を歴史の枠から外し、件数と理由を残す', () => {
    const p = e.moves![0].p;
    const prev = snapshotAt(h, e.year - HISTORY_STEP);
    const k = h.snapshots.indexOf(prev);
    const owner = Array.from(prev.owner);
    owner[p] = -1;
    // 記録しない移転（expansions）のない古い保存として扱う（新しい歴史では、無主の州の連鎖は expansions で照合できる）
    const hh: History = { ...h, expansions: undefined, snapshots: h.snapshots.map((s, i) => (i === k ? { ...s, owner: Int16Array.from(owner) } : s)) };
    const br = branchIssues(e, byIdOf(e), (q) => h.polities[q].name, hh)!;
    expect(br.checked).toBe(false);
    expect(br.unverifiableSteps!.length).toBeGreaterThan(0);
    expect(br.unverifiable!.join()).toMatch(/無主/);
    const r = verifyEventRecord(hh, secK);
    expect(step).toBeGreaterThanOrEqual(0);
    expect(verifyEventRecord(h, secK).computed).toContain(e.claims![step].text);
    expect(r.computed).not.toContain(e.claims![step].text);
    expect(r.unverified.find((u) => u.text === e.claims![step].text)?.reason).toMatch(/分岐の結果を照合できない/);
    expect(r.unverifiableBranches).toBeGreaterThan(0);
    // 監査表: 一部を照合できなかった出来事は照合済みに数えず、理由ごとの件数を残す
    const ca = conditionAudit(hh, undefined, [secK]);
    expect(ca.unverifiable.find((u) => u.reason.includes('一部を照合できなかった'))!.count).toBe(1);
    expect(ca.unverifiable.some((u) => u.reason.includes('無主') && u.count === 1)).toBe(true);
  });

  it('反例: 移転の記録の向き・連鎖の取り違え（to を別の国に・この年の記録とつながらない）を問題として検出する', () => {
    const m0 = e.moves![0];
    const bad = { ...e, moves: e.moves!.map((m) => (m === m0 ? { ...m, to: m.from } : m)) };
    const r = movesCheck(withEvent(secK, bad), bad, (moved.members ?? []).map((x) => Number(x.slice(9))), e.polities[1], [e.polities[0]]);
    expect(r.problems.join()).toMatch(/向き|つながらない/);
    const rec = verifyEventRecord(withEvent(secK, bad), secK);
    expect(rec.computed).not.toContain(e.claims![step].text);
  });

  it('古い保存（moves のない出来事）は、同じターンの別の移転があれば前後の記録では照合できないとして外す', () => {
    const old = { ...e, moves: undefined };
    const br = branchIssues(old, byIdOf(old), (q) => h.polities[q].name, withEvent(secK, old));
    expect(br).not.toBeNull();
  });
});

// ------------------------------------------------------------------ 優先 3: P1 架空要素・地球由来
describe('R11 P1-3 特産の文献の所在と書誌の照合の状態', () => {
  it('所在なしだった 5 定義（イワシ・マグロ・牡蠣・真珠・硫黄と黒曜石）に文献の所在を付け、書誌の照合の状態を区別して記録する', () => {
    for (const id of ['sardine', 'tuna', 'oyster', 'pearl', 'sulfur']) expect(SPECIALTY_SOURCES[id], id).not.toBeNull();
    const rows = medievalAudit();
    expect(rows.filter((r) => r.grounds?.check === 'none' && r.source?.startsWith('specialty:'))).toEqual([]);
    // 書誌の照合: 照合した / 未照合（理由つき）を区別する。今回は照合できた文献はない（Web の取得が許可されず）
    expect(BIBLIO_CHECK.status).toBe('unverified');
    expect(BIBLIO_CHECK.reason).toMatch(/取得/);
    const txt = formatMedievalAudit(rows);
    expect(txt).toMatch(/書誌未照合/);
  });

  it('マナ由来要素（霊草・魔獣など）の整理はユーザー確認待ちのまま明示する', () => {
    const doc = readFileSync(new URL('../../../docs/思想・要件.md', import.meta.url), 'utf8');
    expect(doc).toMatch(/ユーザー確認待ち/);
  });
});

// ------------------------------------------------------------------ 優先 4: P2 版比較を値まで追う
describe('R11 P2-4 版比較: 意図した変更だけを元に戻す関数（normalizeTarget）', () => {
  it('意図した変更（差し込み値・同定の計算値・移転の記録・書き換えた文）は元に戻し、それ以外の値の変更は元に戻さない（空回りしない）', async () => {
    const url = new URL('../../../docs/audit/intended-diff-a4bc09e-worktree.mjs', import.meta.url).href;
    const mod = (await import(/* @vite-ignore */ url)) as { normalizeTarget: (e: unknown) => Record<string, unknown>; keys: Record<string, string>; changes: string[] };
    const k = findK((e) => e.kind === 'war' && !!e.moves?.length && (e.claims ?? []).some((c) => !!c.slots?.length));
    const ev = JSON.parse(JSON.stringify(h.events[k]));
    const n = mod.normalizeTarget(ev) as unknown as HistEvent;
    expect(n.moves).toBeUndefined();
    expect(n.claims!.some((c) => c.slots)).toBe(false);
    expect([...(n.facts ?? []), ...(n.evidence ?? []).flatMap((m) => m.facts)].some((f) => f.meaning?.startsWith('同定: '))).toBe(false);
    // ID は記録の順に振り直され、依存はすべて残った計算値を指す
    const ids = new Set([...(n.facts ?? []), ...(n.evidence ?? []).flatMap((m) => m.facts)].map((f) => f.id));
    for (const c of n.claims!) for (const d of c.deps ?? []) expect(ids.has(d), d).toBe(true);
    // 意図していない変更（計算値の値・段の文）は残る
    const t1 = JSON.parse(JSON.stringify(h.events[k]));
    t1.facts[0].value = t1.facts[0].value + 1;
    expect(JSON.stringify(mod.normalizeTarget(t1))).not.toBe(JSON.stringify(n));
    const t2 = JSON.parse(JSON.stringify(h.events[k]));
    t2.claims[0].text += '。王は刺客に倒れた';
    expect(JSON.stringify(mod.normalizeTarget(t2))).not.toBe(JSON.stringify(n));
    expect(mod.changes.length).toBeGreaterThan(3);
    expect(mod.keys['links.moves']).toBeDefined();
    // 版比較の報告（最終コミット a4bc09e と作業ツリー）: 値まで追う比較の意図しない差 0 件
    const rep = readFileSync(new URL('../../../docs/audit/loop-r11-version-compare-a4bc09e-worktree.md', import.meta.url), 'utf8');
    expect(rep).toContain('### 値まで追う比較の意図しない差: 0 件');
    expect(rep).toContain('### 内訳の意図しない差: 0 件');
    expect(rep).toContain('a4bc09e531adbde6475beef8983c0c68fb84be16');
  });
});

// ------------------------------------------------------------------ 保証文・版
describe('R11 画面の保証文と版', () => {
  it('保証文: 差し込み値の ID 照合・定型文の意味の対応（人の判定）・分岐の照合不能の除外を書き、証明ではないことを書く', () => {
    const all = NARRATIVE_HISTORY_NOTE + NARRATIVE_HISTORY_DETAIL;
    expect(all).toMatch(/意味の対応/);
    expect(all).toMatch(/ID で照合/);
    expect(all).toMatch(/分岐の結果を照合できなかった段は外す/);
    expect(all).toMatch(/人の読み/);
    expect(VERIFIED_RECORD_SCOPE).toMatch(/claimTemplateSupport/);
    expect(VERIFIED_RECORD_SCOPE).toMatch(/名前の一致では通さない/);
    const panel = readFileSync(new URL('../../components/AiPanel.tsx', import.meta.url), 'utf8');
    expect(panel).toMatch(/NARRATIVE_HISTORY_DETAIL/);
  });

  it('版: 年代記の記録（差し込み値・同定の計算値・移転の記録・段の文）を変えたので歴史エンジンの版は 15、乱数の版は 3 のまま', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(15); // ループ 12 で 16（loopR12.test.ts で確かめる）
    expect(HISTORY_RNG_VERSION).toBeGreaterThanOrEqual(3); // 次の作業 17 周目で 4（nextP17.test.ts で確かめる）
  });
});
