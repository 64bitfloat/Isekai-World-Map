// ループ 12（Codex ラウンド 12 判定 8/10）の修正の反例テスト。
// 同定用の計算値（idFact）が差し込み値から作られるだけの自己一致にならないこと・分岐の照合不能が依存する全段へ伝わること・
// 新しい記録（moves・slots・同定の計算値・ident）そのものの検証を、レビューの反例を人工的に注入して確かめる（実生成で起きた不整合の証拠ではない）。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { BORDER_NAME, HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_STEP, simulateHistory, snapshotAt, type Fact, type HistEvent, type History } from '../history';
import { RESOURCE_INFO } from '../resources';
import { auditSlots, branchIssues, groundSlot, newRecordAudit, templateMatch, thresholdClaims, verifyEventRecord } from '../claimAudit';
import { CLAIM_TEMPLATES } from '../claimTemplates';
import { TEMPLATE_SUPPORT } from '../claimTemplateSupport';
import { BIBLIO_CHECK, COMPOSITE_SPECIALTY_CLAIMS, MEDIEVAL_IMPLEMENTATION_SCOPE, SPECIALTY_SOURCES, formatMedievalAudit, medievalAudit } from '../medievalAudit';
import type { Claim, ClaimSlot } from '../claims';

const world = generateWorld({ seed: 'isekai', terrainVersion: 3 });
const h = simulateHistory(world);
const H0 = h;
const withEvent = (k: number, e: HistEvent, hh: History = h): History => ({ ...hh, events: hh.events.map((x, i) => (i === k ? e : x)) });
const allFacts = (e: HistEvent) => [...(e.facts ?? []), ...(e.evidence ?? []).flatMap((m) => m.facts)];
const byIdOf = (e: HistEvent) => new Map(allFacts(e).filter((f) => f.id).map((f) => [f.id!, f]));
const withClaim = (e: HistEvent, s: number, c: Claim): HistEvent => ({ ...e, chain: e.chain.map((t, i) => (i === s ? c.text : t)), claims: e.claims!.map((x, i) => (i === s ? c : x)) });
/** 出来事の計算値（facts と動機の根拠 evidence）のうち、ID が id のものを書き換える */
const mapFact = (e: HistEvent, id: string, fn: (f: Fact) => Fact): HistEvent => ({
  ...e,
  facts: e.facts?.map((f) => (f.id === id ? fn(f) : f)),
  evidence: e.evidence?.map((m) => ({ ...m, facts: m.facts.map((f) => (f.id === id ? fn(f) : f)) })),
});
/** 文の差し込み値 x を、別の名前（label）・ID（ref）に差し替える（後ろの差し込み値・数量・州の位置もずらす） */
function swapSlot(c: Claim, x: ClaimSlot, label: string, ref: string): Claim {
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
/** 差し込み値を別の値にそろえる（文の名前・ID と、同定の計算値の一覧 members を一緒に書き換える = 生成側が別の値を差し込んだ想定） */
function swapConsistently(e: HistEvent, s: number, x: ClaimSlot, label: string, ref: string): HistEvent {
  const e1 = withClaim(e, s, swapSlot(e.claims![s], x, label, ref));
  return mapFact(e1, x.factId, (f) => ({ ...f, members: [ref], label: f.label }));
}
/** 歴史の枠に入った段 s の、差し込み値の種類 kind のもの */
function findSlotStep(kind: string, pred: (e: HistEvent, c: Claim) => boolean = () => true, hh: History = h): { k: number; s: number; x: ClaimSlot } {
  for (let k = 0; k < hh.events.length; k++) {
    const e = hh.events[k];
    const cs = e.claims ?? [];
    for (let s = 0; s < cs.length; s++) {
      const x = (cs[s].slots ?? []).find((y) => y.ref.startsWith(`${kind}:`));
      if (x && pred(e, cs[s]) && verifyEventRecord(hh, k).computed.includes(cs[s].text)) return { k, s, x };
    }
  }
  throw new Error(`no ${kind} slot`);
}

// ------------------------------------------------------------------ 優先 1: P1 同定用の計算値を元の計算状態へ結ぶ
describe('R12 P1-1 同定用の計算値を元の計算状態（計算に使った条件・地図・年ごとの記録・一覧）に結ぶ', () => {
  it('実際の年代記（isekai）: 歴史の枠に入った段の差し込み値はすべて、同定の計算値とは別の計算の入力・結果と照合されている', () => {
    const grounds: Record<string, number> = {};
    let n = 0;
    h.events.forEach((e, k) => {
      const r = verifyEventRecord(h, k);
      const byId = byIdOf(e);
      for (const c of e.claims ?? []) {
        if (!c.slots?.length || !r.computed.includes(c.text)) continue;
        const a = auditSlots(h, e, c, byId);
        expect(a.problems, c.text).toEqual([]);
        expect(a.unverifiable, c.text).toEqual([]);
        for (const g of a.grounds) {
          expect(g.by.length, `${c.text} ${g.ref}`).toBeGreaterThan(0);
          for (const b of g.by) grounds[b] = (grounds[b] ?? 0) + 1;
          n++;
        }
      }
    });
    // 空振りしないことの下限。次の作業 4 周目に既定が地形モデル 3 になり、isekai の歴史の出来事が 1,868 → 1,261 件に減ったので 3000 → 2000（照合した差し込み値は 2,343）
    expect(n).toBeGreaterThan(2000);
    // 資源は地図の鉱床、地形は地図の境、宗教・民族は年ごとの記録（前の年だけでなく同じ年も）・一覧と照合した
    for (const g of ['deposit', 'border', 'snapshot', 'record', 'religionList', 'cultureList', 'polityList']) expect(grounds[g] ?? 0, g).toBeGreaterThan(0);
  });

  const res = findSlotStep('resource');
  const re = h.events[res.k];
  const r0 = res.x.ref.slice(9);
  const tFact = allFacts(re).find((f) => f.ident === res.x.ref && (f.target ?? '').startsWith('province:'))!;
  const t = Number(tFact.target!.slice(9));
  /** 相手の州に鉱床がない別の資源（地図の照合で外れるもの） */
  const r1 = (['iron', 'copper', 'tin', 'gold'] as const).find((r) => r !== r0 && !(h.map.provinces[t].resources as readonly string[]).includes(r))!;

  it('反例（レビュー）: 鉱床の有無を銅などで計算したまま、文の差し込み値と同定の計算値を別の資源にそろえた段は歴史の枠から外れる', () => {
    expect(r1).toBeDefined();
    const bad = swapConsistently(re, res.s, res.x, RESOURCE_INFO[r1].name, `resource:${r1}`);
    const c = bad.claims![res.s];
    // 文・ID・同定の計算値は互いに一致している（前回の照合だけでは通る）
    expect(templateMatch(h, bad, c).known).toBe(true);
    expect(byIdOf(bad).get(res.x.factId)!.members).toEqual([`resource:${r1}`]);
    const r = verifyEventRecord(withEvent(res.k, bad), res.k);
    expect(r.computed).not.toContain(c.text);
    expect(r.unverified.find((u) => u.text === c.text)?.reason).toMatch(/計算に使った鉱床の条件.*の資源と違う/);
  });

  it('反例: 計算に使った条件の資源 ID（ident）まで書き換えても、地図の鉱床・前のターンの領土と照合して外れる', () => {
    let bad = swapConsistently(re, res.s, res.x, RESOURCE_INFO[r1].name, `resource:${r1}`);
    for (const f of allFacts(re).filter((y) => y.ident === res.x.ref)) bad = mapFact(bad, f.id!, (y) => ({ ...y, ident: `resource:${r1}` }));
    const c = bad.claims![res.s];
    const r = verifyEventRecord(withEvent(res.k, bad), res.k);
    expect(r.computed).not.toContain(c.text);
    expect(r.unverified.find((u) => u.text === c.text)?.reason).toMatch(/地図の相手の州 province:\d+ に .* の鉱床がない/);
    // 前のターンの記録で攻撃側の州に鉱床がある（「領内に鉱床がない」と合わない）なら外れる
    const p = Number(res.x.about.slice(7));
    const prev = snapshotAt(h, re.year - HISTORY_STEP);
    const j = h.map.provinces.findIndex((pr, i) => (pr.resources as readonly string[]).includes(r0) && prev.owner[i] !== p && i !== t);
    const owner = Int16Array.from(prev.owner);
    owner[j] = p;
    const hh: History = { ...h, snapshots: h.snapshots.map((s) => (s === prev ? { ...s, owner } : s)) };
    const g = groundSlot(hh, re, re.claims![res.s], res.x, byIdOf(re).get(res.x.factId)!, byIdOf(re));
    expect(g.problems.join()).toMatch(/鉱床があり、このターンに国の外へ移った記録もない/);
  });

  it('反例: 国境の地形を、計算に使った障壁の地形と別の地形にそろえた段は外れる（ident まで書き換えても地図の境と照合して外れる）', () => {
    const b = findSlotStep('border');
    const be = h.events[b.k];
    const k0 = b.x.ref.slice(7);
    const k1 = Object.keys(BORDER_NAME).find((k) => k !== k0 && k !== 'sea')!;
    const bad = swapConsistently(be, b.s, b.x, BORDER_NAME[k1], `border:${k1}`);
    const c = bad.claims![b.s];
    const r = verifyEventRecord(withEvent(b.k, bad), b.k);
    expect(r.computed).not.toContain(c.text);
    expect(r.unverified.find((u) => u.text === c.text)?.reason).toMatch(/計算に使った障壁の計算値の地形.*と違う/);
    let bad2 = bad;
    for (const f of allFacts(be).filter((y) => y.ident === b.x.ref)) bad2 = mapFact(bad2, f.id!, (y) => ({ ...y, ident: `border:${k1}` }));
    const r2 = verifyEventRecord(withEvent(b.k, bad2), b.k);
    expect(r2.computed).not.toContain(c.text);
    expect(r2.unverified.find((u) => u.text === c.text)?.reason).toMatch(/地図の争う州 province:\d+ に、地形 .*・障壁 .* の境がない/);
  });

  it('反例: 同じ年の宗教（戦争の相手の国教）を、世界に存在する別の宗教にそろえた段は、この年の記録と照合して外れる', () => {
    // 同じターンに首都が動かなかった国の国教（首都が動いた場合は照合できない側に倒れるので、記録との食い違いを見るため首都が同じ例を選ぶ）。
    // 次の作業 8 周目: 首都の適合度で歴史が変わり、isekai の年代記にこの例（国教が異なる動機の段が歴史の枠に入るもの）がなくなったので、
    // 見つからなければ alpha の歴史で探す（試すのは照合の関数で、世界には依らない）
    const pred = (hx: History) => (e: HistEvent, c: Claim) => {
      if (e.kind !== 'war' || !c.text.includes('を奉じる（国教が異なる）')) return false;
      const xs = (c.slots ?? []).filter((y) => y.ref.startsWith('religion:'));
      return xs.length > 0 && xs.every((x) => {
        if (!x.about.startsWith('polity:') || x.year !== e.year) return false;
        const p = Number(x.about.slice(7));
        const b = snapshotAt(hx, e.year - HISTORY_STEP).capital[p], a = snapshotAt(hx, e.year).capital[p];
        return b !== undefined && b >= 0 && b === a;
      });
    };
    let h = H0;
    let rs: { k: number; s: number; x: ClaimSlot };
    try { rs = findSlotStep('religion', pred(h)); } catch { h = simulateHistory(generateWorld({ seed: 'alpha', terrainVersion: 3 })); rs = findSlotStep('religion', pred(h), h); }
    const e = h.events[rs.k];
    const x = rs.x;
    expect(x.year).toBe(e.year); // 同じ年の値（前回は前の年だけを記録と照合していた）
    const other = h.religions.find((r) => `religion:${r.id}` !== x.ref && !e.claims![rs.s].text.includes(r.name))!;
    const bad = swapConsistently(e, rs.s, x, other.name, `religion:${other.id}`);
    const c = bad.claims![rs.s];
    const r = verifyEventRecord(withEvent(rs.k, bad, h), rs.k);
    expect(r.computed).not.toContain(c.text);
    expect(r.unverified.find((u) => u.text === c.text)?.reason).toMatch(new RegExp(`${e.year} 年の記録`));
  });

  it('反例: 同じ年の民族（独立の住民の民族）と、民族の分化の元の民族を別の民族にそろえた段は外れる（記録・民族の一覧と照合）', () => {
    const cs = findSlotStep('culture', (e) => e.kind === 'secession');
    const e = h.events[cs.k];
    const other = h.cultures.find((x) => `culture:${x.id}` !== cs.x.ref && !e.claims![cs.s].text.includes(x.name))!;
    const bad = swapConsistently(e, cs.s, cs.x, other.name, `culture:${other.id}`);
    const r = verifyEventRecord(withEvent(cs.k, bad), cs.k);
    expect(r.computed).not.toContain(bad.claims![cs.s].text);
    // 民族の分化: 出来事の about（fromCulture）まで書き換えても、民族の一覧の分化の元と照合して外れる
    const ds = findSlotStep('culture', (x) => x.kind === 'culture');
    const de = h.events[ds.k];
    const o2 = h.cultures.find((x) => `culture:${x.id}` !== ds.x.ref && !de.claims![ds.s].text.includes(x.name))!;
    const bad2 = { ...swapConsistently(de, ds.s, ds.x, o2.name, `culture:${o2.id}`), about: { ...de.about, fromCulture: o2.id } };
    const r2 = verifyEventRecord(withEvent(ds.k, bad2), ds.k);
    expect(r2.computed).not.toContain(bad2.claims![ds.s].text);
    expect(r2.unverified.find((u) => u.text === bad2.claims![ds.s].text)?.reason).toMatch(/民族の一覧の分化の元/);
  });

  it('定型文の record 154 種はすべて主張ごとの検査を持ち、検査が段で働かなければ（依存の条件・閾値の比較が合わなければ）歴史の枠に入らない', () => {
    let rec = 0;
    for (const [kind, m] of Object.entries(TEMPLATE_SUPPORT)) {
      for (const [sk, v] of Object.entries(m)) {
        expect(CLAIM_TEMPLATES[kind]).toContain(sk);
        if (v.verdict !== 'record') continue;
        rec++;
        expect(v.claims?.length, sk).toBeGreaterThan(0);
        // {数} を含む定型文は数量の検査、差し込み値を含む定型文は差し込み値の検査を必ず持つ
        if (sk.includes('{数}')) expect(v.claims!.some((c) => c.check === 'quantity'), sk).toBe(true);
        if (/\{(宗|民|資源|教義|政体|成立理由|動機|地形)\}/.test(sk)) expect(v.claims!.some((c) => c.check === 'slot'), sk).toBe(true);
        if (sk.includes('{州')) expect(v.claims!.some((c) => c.check === 'region'), sk).toBe(true);
      }
    }
    expect(rec).toBe(154); // 次の作業53周目（版35）で、疫病の大流行の段 3 種を足した（151+3。火口のマナの段は書き直しで種類の数は同じ）。 次の作業52周目（版34）で、大噴火の段 6 種・飢饉の理由の内訳 1 種を足し、再生成で再び現れた「国境の干ばつ度」1 種の判定を8周目と同じ形で戻した（143+8）。次の作業49周目で、版31（魔石の売買・生成）の定型文再生成で再び現れた1種（聖都）の判定を17周目の前と同じ形で戻した（142+1）。次の作業22周目追補2で、版29（移動の既定オン）の定型文再生成で再び現れた宗教の2種（魔物の脅威の土地・教義の重み（魔物の脅威））の判定を17周目の前と同じ形で戻した（140+2。warの崩れた骨組み1種はUで数に入らない）。次の作業 17 周目で漂着・初接触の人口減少（voyage）の 9 種を追加し、集めた歴史に現れなくなった 4 種（聖都・魔物の脅威の土地・教義の重み（魔物の脅威）・国境の干ばつ）を外した（135+9-4）。次の作業 12 周目で外洋の航路（voyage）の 12 種と、独立の農耕の起源（agriculture）の 2 種（面積・灌漑のない起源）を追加（検査は quantity・threshold・region・polity・met・value・definition）。次の作業 9 周目で独立後の首都（secession）の 3 種を追加（首都 = 核・首都 ≠ 核・首都と核が同じ呼び名の別の州。検査は quantity・region・branch・definition）。次の作業 8 周目で首都の適合度による遷都（relocate・chosen）の 4 種を追加し、歴史が変わって再び現れた国境の干ばつを戻した（検査は 4 周目〜bf74e18 と同じ）。次の作業 6 周目で国境の干ばつ（集めた歴史に現れなくなった）を外し、聖都（再び現れた。検査は c71ed1d の前と同じ）を戻した（差し引き 0）。次の作業 5 周目で遷都（relocate）の 3 種を追加。 設定整合性 優先度 1 で 5 種を追加（魔導国の成立の根拠 4・魔族の魔法の戦力 1）。次の作業 1 周目で集めた歴史に現れなくなった 2 種（聖都・国境の干ばつ）を一覧から外した。次の作業 4 周目で地形モデル 3 の世界に現れた国境の干ばつを戻した（検査は 5d5ef99 の時と同じ）
    // 「met:」の主張: 依存の条件の計算値の成否を消すと、その段は「検査が働かなかった」で外れる
    const k = h.events.findIndex((e) => e.kind === 'war' && (e.claims ?? []).some((c) => c.text.includes('は海に面する') && verifyEventRecord(h, h.events.indexOf(e)).computed.includes(c.text)));
    const e = h.events[k];
    const s = e.claims!.findIndex((c) => c.text.includes('は海に面する'));
    const f = allFacts(e).find((y) => e.claims![s].deps!.includes(y.id!) && y.label.includes('相手の州は沿岸'))!;
    const bad = mapFact(e, f.id!, (y) => ({ ...y, met: undefined }));
    const r = verifyEventRecord(withEvent(k, bad), k);
    expect(r.computed).not.toContain(e.claims![s].text);
    expect(r.unverified.find((u) => u.text === e.claims![s].text)?.reason).toMatch(/定型文の主張「相手の州は海に面する」を照合する検査（条件の計算値の成否）がこの段で働かなかった/);
    // 閾値の比較: 比較の式の向きを逆にすると（文は「基準以上」のまま）外れる
    const tk = h.events.findIndex((x) => x.kind === 'found' && (x.claims ?? []).some((c) => (c.quantities ?? []).some((q) => q.role === 'threshold')));
    const te = h.events[tk];
    const ts = te.claims!.findIndex((c) => (c.quantities ?? []).some((q) => q.role === 'threshold'));
    const tq = te.claims![ts].quantities!.find((q) => q.role === 'threshold')!;
    expect(thresholdClaims(te.claims![ts], byIdOf(te)).problems).toEqual([]);
    const tbad = mapFact(te, tq.factId, (y) => ({ ...y, test: (y.test ?? '').replace(/^\s*(≥|>)/, '<') }));
    expect(thresholdClaims(tbad.claims![ts], byIdOf(tbad)).problems.join()).toMatch(/比較の式/);
    expect(verifyEventRecord(withEvent(tk, tbad), tk).computed).not.toContain(te.claims![ts].text);
  });

  it('講和の後の併合も、結ばれた同じ年の戦争（transferOf）と移転の記録で照合する（結びがなければ照合できない側に倒す）', () => {
    const k = h.events.findIndex((e) => e.kind === 'annex' && e.outcome?.how === 'peaceAnnex');
    const e = h.events[k];
    const br = branchIssues(e, byIdOf(e), (p) => h.polities[p].name, h)!;
    expect(br.checked).toBe(true);
    expect(br.problems).toEqual([]);
    const bad = { ...e, transferOf: 'ev:none' };
    const br2 = branchIssues(bad, byIdOf(bad), (p) => h.polities[p].name, withEvent(k, bad))!;
    expect(br2.checked).toBe(false);
    const r = verifyEventRecord(withEvent(k, bad), k);
    expect(r.computed.filter((t) => t.includes('講和で'))).toEqual([]);
  });
});

// ------------------------------------------------------------------ 優先 2: P1 分岐の照合不能を依存する全段へ伝える
describe('R12 P1-2 分岐の結果の照合不能・問題を、依存するすべての段へ伝える', () => {
  // 実生成では「独立した州」の計算値に依存する段はない（段に結ばれない結果 = 段 -1 として全段へ伝わる）。
  // レビューの反例（同じ分岐の結果に 2 段が依存する）を作るため、照合済みの計算値の段 2 つに結果の計算値を依存させる
  const secK = h.events.findIndex((e) => e.kind === 'secession' && !!e.moves?.length && allFacts(e).some((f) => f.label.startsWith('独立した州')) && verifyEventRecord(h, h.events.indexOf(e)).computed.length >= 2);
  const e = h.events[secK];
  const moved = allFacts(e).find((f) => f.label.startsWith('独立した州'))!;
  const ok = verifyEventRecord(h, secK).computed;
  const steps = e.claims!.flatMap((c, i) => (c.nature === 'computed' && ok.includes(c.text) ? [i] : []));
  const [first, second] = steps;
  const twoDeps: HistEvent = { ...e, claims: e.claims!.map((c, i) => (i === first || i === second ? { ...c, deps: [...(c.deps ?? []), moved.id!] } : c)) };

  it('反例（レビュー）: 同じ分岐の結果に 2 つの段が依存し、その結果が照合できないとき、2 段目にも理由が伝わり歴史の枠から外れる', () => {
    expect(secK).toBeGreaterThanOrEqual(0);
    expect(second).toBeGreaterThanOrEqual(0);
    // 依存を足しただけ（照合できる状態）では 2 段とも歴史の枠に入る
    const r0 = verifyEventRecord(withEvent(secK, twoDeps), secK);
    expect(r0.computed).toContain(e.claims![second].text);
    // 前の記録の州を無主に書き換えた古い保存（expansions なし）: 独立した州の連鎖を照合できない
    const prev = snapshotAt(h, e.year - HISTORY_STEP);
    const owner = Int16Array.from(prev.owner);
    owner[e.moves![0].p] = -1;
    const hh: History = { ...withEvent(secK, twoDeps), expansions: undefined, snapshots: h.snapshots.map((s) => (s === prev ? { ...s, owner } : s)) };
    const br = branchIssues(twoDeps, byIdOf(twoDeps), (p) => h.polities[p].name, hh)!;
    const steps = new Set(br.unverifiableSteps!.map((x) => x.step));
    expect(steps.has(first)).toBe(true);
    expect(steps.has(second)).toBe(true);
    const r = verifyEventRecord(hh, secK);
    for (const s of [first, second]) {
      expect(r.computed).not.toContain(e.claims![s].text);
      expect(r.unverified.find((u) => u.text === e.claims![s].text)?.reason).toMatch(/分岐の結果を照合できない/);
    }
  });

  it('反例: 分岐の結果の問題（移転の向きの取り違え）も、依存するすべての段に伝わる', () => {
    const m0 = e.moves![0];
    const bad = { ...twoDeps, moves: e.moves!.map((m) => (m === m0 ? { ...m, to: m.from } : m)) };
    const br = branchIssues(bad, byIdOf(bad), (p) => h.polities[p].name, withEvent(secK, bad))!;
    const steps = new Set(br.problems.map((p) => p.step));
    expect(steps.has(first)).toBe(true);
    expect(steps.has(second)).toBe(true);
    const r = verifyEventRecord(withEvent(secK, bad), secK);
    for (const s of [first, second]) expect(r.computed).not.toContain(e.claims![s].text);
  });

  it('反例（レビュー）: 移転の記録（moves）のない古い服属は照合済みにせず、照合できないとして服属の判定の段を歴史の枠から外す', () => {
    const k = h.events.findIndex((x) => x.kind === 'annex' && x.outcome?.how === 'submit' && !!x.moves?.length);
    const sub = h.events[k];
    const rollStep = sub.claims!.findIndex((c) => c.text.includes('服属の確率'));
    expect(verifyEventRecord(h, k).computed).toContain(sub.claims![rollStep].text);
    const old = { ...sub, moves: undefined };
    const br = branchIssues(old, byIdOf(old), (p) => h.polities[p].name, withEvent(k, old))!;
    expect(br.checked).toBe(false);
    expect(br.unverifiable!.join()).toMatch(/moves.*がない/);
    expect(br.unverifiableSteps!.some((x) => x.step === rollStep)).toBe(true);
    const r = verifyEventRecord(withEvent(k, old), k);
    expect(r.computed).not.toContain(sub.claims![rollStep].text);
    expect(r.unverifiableBranches).toBeGreaterThan(0);
    // 歴史を渡さない呼び出しも照合済みにしない
    expect(branchIssues(sub, byIdOf(sub), (p) => h.polities[p].name)!.checked).toBe(false);
  });
});

// ------------------------------------------------------------------ 優先 4: P2 新しい記録そのものの検証
describe('R12 P2-4 新しい記録（moves・expansions・slots・同定の計算値・ident）そのものを検証する', () => {
  it('実生成（isekai）: 移転を順番に当てると毎ターンの記録の所有と州ごとに一致し、同定の計算値・差し込み値・ident に問題がない', () => {
    const a = newRecordAudit(h);
    expect(a.moves.turns).toBeGreaterThan(200);
    expect(a.moves.moves).toBeGreaterThan(1000);
    expect(a.moves.examples).toEqual([]);
    expect([a.moves.fromMismatch, a.moves.ownerMismatch, a.moves.seqDuplicate, a.moves.selfMoves]).toEqual([0, 0, 0, 0]);
    expect(a.idFacts.total).toBeGreaterThan(1000);
    expect(a.idFacts.examples).toEqual([]);
    expect(a.idFacts.badShape).toBe(0);
    // 使われない同定の計算値は分岐の文が書かなかったもの（表示の主張を支えない）。どの段の差し込み値からも参照されないことを確かめる
    expect(a.idFacts.unused).toBeGreaterThan(0);
    for (const e of h.events) {
      const used = new Set((e.claims ?? []).flatMap((c) => (c.slots ?? []).map((x) => x.factId)));
      for (const f of allFacts(e).filter((y) => (y.meaning ?? '').startsWith('同定: ') && !used.has(y.id!))) {
        expect((e.claims ?? []).some((c) => (c.slots ?? []).some((x) => x.factId === f.id))).toBe(false);
      }
    }
    // 下限は 3000 → 2000（次の作業 4 周目: 既定の地形モデル 3 で isekai の出来事が約 3 分の 2 になったため。差し込み値は 2,345）
    expect(a.slots.total).toBeGreaterThan(2000);
    expect(a.slots.problems).toBe(0);
    expect(a.ident.total).toBeGreaterThan(500);
    expect(a.ident.labelMismatch).toBe(0);
  });

  it('反例: 移転の記録を 1 件消す・同定の計算値の一覧を 2 件にする・ident とラベルを食い違わせると検出する', () => {
    const k = h.events.findIndex((e) => (e.moves?.length ?? 0) >= 2 && allFacts(e).some((f) => f.ident));
    const e = h.events[k];
    const dropped = { ...e, moves: e.moves!.slice(1) };
    expect(newRecordAudit(withEvent(k, dropped)).moves.ownerMismatch + newRecordAudit(withEvent(k, dropped)).moves.fromMismatch).toBeGreaterThan(0);
    const idf = allFacts(e).find((f) => (f.meaning ?? '').startsWith('同定: ') && f.meaning !== '同定: 政体の成立理由')!;
    const bad = mapFact(e, idf.id!, (f) => ({ ...f, members: [...(f.members ?? []), 'religion:0'] }));
    expect(newRecordAudit(withEvent(k, bad)).idFacts.badShape).toBe(1);
    const fi = allFacts(e).find((f) => f.ident)!;
    const bad2 = mapFact(e, fi.id!, (f) => ({ ...f, ident: f.ident!.startsWith('border:') ? 'border:desert' : 'resource:salt' }));
    const a2 = newRecordAudit(withEvent(k, bad2));
    expect(a2.ident.labelMismatch).toBe(1);
  });
});

// ------------------------------------------------------------------ 優先 3: P1 架空要素・地球由来
describe('R12 P1-3 文献の書誌照合の状態・複合定義の主張ごとの支持・中世上限の確認範囲', () => {
  it('複合定義（牡蠣と海藻など）は、主張ごとに支持する文献の範囲を分け、支持のない主張を所在なしと明示する', () => {
    expect(COMPOSITE_SPECIALTY_CLAIMS.length).toBeGreaterThan(0);
    for (const c of COMPOSITE_SPECIALTY_CLAIMS) {
      expect(SPECIALTY_SOURCES[c.id], c.id).toBeDefined();
      expect(c.claims.length, c.id).toBeGreaterThanOrEqual(2);
      for (const x of c.claims) expect(x.source === null || x.supports.length > 0, `${c.id} ${x.claim}`).toBe(true);
    }
    const txt = formatMedievalAudit(medievalAudit());
    expect(txt).toMatch(/主張ごとの支持/);
  });

  it('書誌の照合の状態は照合した文献と未照合の文献を分けて記録し、中世上限の確認は語句探索とは別に実装・表示の確認範囲を書く', () => {
    expect(['unverified', 'partial', 'verified']).toContain(BIBLIO_CHECK.status);
    expect(BIBLIO_CHECK.reason.length).toBeGreaterThan(10);
    expect(MEDIEVAL_IMPLEMENTATION_SCOPE).toMatch(/実装/);
    expect(MEDIEVAL_IMPLEMENTATION_SCOPE).toMatch(/表示/);
    expect(MEDIEVAL_IMPLEMENTATION_SCOPE).toMatch(/確認していない/);
    const doc = readFileSync(new URL('../../../docs/思想・要件.md', import.meta.url), 'utf8');
    expect(doc).toMatch(/ループ 12 でも確定していない/);
  });
});

describe('R12 版', () => {
  it('版: 計算値に資源・地形の ID（ident）を記録し段の依存を足したので歴史エンジンの版は 16、乱数の版は 3 のまま', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(16); // 設定整合性 優先度 1 で 17（consistencyP1.test.ts で確かめる）
    expect(HISTORY_RNG_VERSION).toBeGreaterThanOrEqual(3); // 次の作業 17 周目で 4（nextP17.test.ts で確かめる）
  });
});
