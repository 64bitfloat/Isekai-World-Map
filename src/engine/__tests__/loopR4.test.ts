// ループ 4（Codex 8/10 の指摘）の回帰テスト・反例テスト
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import {
  SECESSION_ALIEN, SECESSION_FAR, WAR_RATIO_RULE, milBonusFacts, milStepQ, politiesAt, polityRef, secessionBasis, secessionDistanceText,
  secessionRuleText, simulateHistory, warLocalRatio, type Fact, type History, type WarRatioInputs,
} from '../history';
import { q, qt, toClaimQuantity, type QuantityText } from '../claims';
import { AUDIT_SCOPE_NOTE, auditClaimNumbers, auditClaimQuantities, claimInventory, formatInventory, inventorySummary, numbersIn } from '../claimAudit';
import { aggregateRoundingCheck, aggregateSuitability, specialtiesOf } from '../specialties';
import { getGrid } from '../sphere';
import { buildPointContext, type PointContext } from '../../ai/context';
import { CHECK_SCOPE_NOTE, checkAffiliations, checkProposals } from '../../ai/common';

const h = simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }));
const h2 = simulateHistory(generateWorld({ seed: 'alpha', terrainVersion: 3 }));
// 次の作業 49 周目（版 31）: isekai・alpha に大飢饉の出来事がなくなった（6 シードで bravo 1・delta 2 件）ので、大飢饉のある delta を足す
const HS: History[] = [h, h2, simulateHistory(generateWorld({ seed: 'delta', terrainVersion: 3 }))];

describe('P0-1 兵力比の表示式（モデルの規則の文）と実計算が一致する', () => {
  /**
   * WAR_RATIO_RULE の文に書いた式を、エンジンの係数の定数を使わずに書き直した独立の式。
   * 攻撃側の実効の到達範囲 = 到達範囲 × (1 + 0.7 × 勢い)（WarRatioInputs.atkReach はこの値）
   */
  const spec = (x: Omit<WarRatioInputs, 'atkReach'> & { reach: number; momentum: number }) => {
    const atk = x.atkPower * Math.exp(-x.atkDist / (x.reach * (1 + 0.7 * x.momentum) * 1.2));
    const atWarF = x.atWar ? 0.6 : 1; // 該当時 0.6、それ以外は 1
    const crisisF = x.crisis ? 0.45 : 1; // 該当時 0.45、それ以外は 1
    const def = x.defPower * Math.exp(-x.defDist / (x.defReach * 1.2)) * (1 + 0.8 * x.barrier) * (1 + 0.5 * x.fortress) * x.defenseMult * atWarF * crisisF;
    const ally = 1 + x.allyPowers.reduce((s, p) => s + (p * 0.3) / Math.max(1, def), 0);
    return { def, ratio: atk / Math.max(1, def) / Math.max(1, ally) };
  };
  const toInputs = (x: Parameters<typeof spec>[0]): WarRatioInputs => {
    const { reach, momentum, ...rest } = x;
    return { ...rest, atkReach: reach * (1 + 0.7 * momentum) };
  };
  const close = (a: number, b: number) => expect(Math.abs(a - b) / Math.max(1e-300, Math.abs(b))).toBeLessThan(1e-12);

  it('規則の文は条件つきの係数（該当時の値、それ以外は 1）と下限 max(1, …) を実装どおりに書く', () => {
    expect(WAR_RATIO_RULE).toContain('戦時中の係数 = 防衛側が別の戦争の最中なら 0.6、それ以外は 1');
    expect(WAR_RATIO_RULE).toContain('継承危機の係数 = 防衛側が王位継承の危機にあるなら 0.45、それ以外は 1');
    expect(WAR_RATIO_RULE).toContain('÷ max(1, 防衛力) ÷ max(1, 加勢の係数)');
    expect(WAR_RATIO_RULE).toContain('/ max(1, 防衛力)）');
    // 以前の表示（「× 戦時中 0.6 × 継承の危機 0.45」）は、条件がなくても 0.27 倍に読めた
    expect(WAR_RATIO_RULE).not.toMatch(/戦時中 0\.6 × 継承の危機 0\.45/);
  });

  it('戦時中・継承の危機の有無 4 通り × 防衛力 1 未満 / 1 以上 × 加勢の有無で、独立の式と warLocalRatio が一致する', () => {
    let below = 0, above = 0;
    for (const atWar of [0, 1] as const) for (const crisis of [0, 1] as const) {
      for (const defPower of [0.4, 3, 5000]) for (const allyPowers of [[], [2000, 0.5]]) {
        const x = { atkPower: 4000, atkDist: 30, reach: 60, momentum: 0.4, defPower, defDist: 20, defReach: 50, barrier: 0.3, fortress: 0.5, defenseMult: 1.2, atWar, crisis, allyPowers };
        const s = spec(x);
        const r = warLocalRatio(toInputs(x));
        close(r.defense, s.def);
        close(r.ratio, s.ratio);
        if (s.def < 1) below++; else above++;
        // 文字どおりに「× 0.6 × 0.45」を常に掛けると、条件のない場合に一致しない（反例）
        if (!atWar && !crisis && s.def * 0.27 >= 1) {
          const naive = (x.atkPower * Math.exp(-x.atkDist / (x.reach * (1 + 0.7 * x.momentum) * 1.2))) / (s.def * 0.27);
          expect(Math.abs(naive - r.ratio)).toBeGreaterThan(1e-6);
        }
      }
    }
    expect(below).toBeGreaterThan(0);
    expect(above).toBeGreaterThan(0);
  });

  it('防衛力がちょうど 1 の前後: 下限 max(1, 防衛力) の境界で、独立の式と一致する', () => {
    // 防衛力 = defPower × exp(−0) × 1 × 1 × 1 × 1 × 1 = defPower（距離 0・障壁 0・砦 0・係数 1）
    for (const defPower of [0.999, 1, 1.001]) {
      const x = { atkPower: 10, atkDist: 0, reach: 10, momentum: 0, defPower, defDist: 0, defReach: 10, barrier: 0, fortress: 0, defenseMult: 1, atWar: 0 as const, crisis: 0 as const, allyPowers: [1] };
      const r = warLocalRatio(toInputs(x));
      close(r.ratio, spec(x).ratio);
      close(r.ratio, 10 / Math.max(1, defPower) / (1 + 0.3 / Math.max(1, defPower)));
    }
  });
});

describe('P0-2 全出来事の計算値の文の棚卸し', () => {
  const rows = HS.map((hh) => claimInventory(hh));
  it('数を含む段と計算値の段を、性質・文・数・依存・対象・年・数量の根拠つきで一覧にし、問題・未分類は 0 件', () => {
    for (const r of rows) {
      const bad = r.filter((x) => x.status !== 'ok').map((x) => `${x.status} ${x.kind} ${x.year} [${x.step}/${x.nature}] ${x.text} :: ${x.problems.join(' / ')}`);
      expect(bad).toEqual([]);
      for (const x of r) if (x.nature === 'computed') {
        expect(x.deps.length).toBeGreaterThan(0);
        expect(x.targets.every((t) => t.length > 0)).toBe(true);
        // 文中の数はすべて数量の根拠を持つ（数量の表示を伏せると、数が残らない）
        let rest = x.text;
        for (const qq of [...x.quantities].sort((a, b) => b.at - a.at)) rest = rest.slice(0, qq.at) + ' '.repeat(qq.display.length) + rest.slice(qq.at + qq.display.length);
        expect(numbersIn(rest)).toEqual([]);
      }
      // 解釈の段に数を書かない
      for (const x of r) if (x.nature === 'inference') expect(x.numbers).toEqual([]);
    }
  });
  it('建国・文化・宗教・枯渇・独立・内戦・戦争などの全種類を含み、計算値の段の数はすべて計算値 ID・意味・単位・対象・時点・精度を持つ', () => {
    const kinds = new Set(rows.flat().map((x) => x.kind));
    for (const k of ['agriculture', 'found', 'culture', 'religion', 'deplete', 'secession', 'civilwar', 'war', 'annex', 'decline', 'famine']) expect(kinds).toContain(k);
    let n = 0;
    for (const x of rows.flat()) for (const qq of x.quantities) {
      n++;
      expect(qq.factId).toMatch(/^ev:\d+\/f\d+$/);
      expect(qq.meaning.length).toBeGreaterThan(0);
      expect(typeof qq.unit).toBe('string');
      expect(qq.target.length).toBeGreaterThan(0);
      expect(Number.isFinite(qq.year)).toBe(true);
      expect(qq.precision).toBeGreaterThan(0);
      expect(x.text.slice(qq.at, qq.at + qq.display.length)).toBe(qq.display);
    }
    expect(n).toBeGreaterThan(1000);
    const sum = inventorySummary(rows[0]);
    expect(Object.values(sum).every((s) => s.issue === 0 && s.unclassified === 0)).toBe(true);
  });
  it('一覧の表示は「数値候補・対象の機械照合」と明示する', () => {
    expect(AUDIT_SCOPE_NOTE).toContain('数値候補・対象の機械照合');
    expect(AUDIT_SCOPE_NOTE).toContain('因果・大小関係・解釈の正しさは照合しない');
    const t = formatInventory(rows[0]);
    expect(t.startsWith(AUDIT_SCOPE_NOTE)).toBe(true);
    expect(t).toContain('| 出来事 | 問題なし | 問題あり | 未分類 |');
  });
  it('未分類（型のない古い保存）は一覧に残して件数を示す', () => {
    const k = h.events.findIndex((e) => (e.claims ?? []).some((c) => c.nature === 'computed' && /\d/.test(c.text)));
    const old: History = { ...h, events: h.events.map((e, i) => (i === k ? { ...e, claims: undefined } : e)) };
    const inv = claimInventory(old).filter((x) => x.event === k);
    expect(inv.length).toBeGreaterThan(0);
    expect(inv.every((x) => x.status === 'unclassified')).toBe(true);
    expect(Object.values(inventorySummary(inv)).reduce((s, x) => s + x.unclassified, 0)).toBe(inv.length);
  });
});

describe('P1-3 計算値の主張の構造化（数量ごとの計算値 ID・意味・単位・対象・時点・精度）と反例', () => {
  // 記録済み（ID・対象・時点つき）の計算値
  const F = (id: string, label: string, value: number, target: string, extra: Partial<Fact> = {}): Fact => ({ id, label, value, target, year: 1000, ...extra });
  const build = (t: QuantityText, deps: Fact[]) => ({ text: t.text, deps: [...new Set([...deps, ...t.qs.map((x) => x.fact)])].map((f) => f.id!), quantities: t.qs.map((x) => toClaimQuantity(x, x.fact)) });
  const byIdOf = (...fs: Fact[]) => new Map(fs.map((f) => [f.id!, f]));
  const names = { polities: [1, 2], nameOf: (p: number) => (p === 1 ? 'アルカ' : 'ベルナ') };

  it('同じ数値の別の計算値: 数量の根拠がない数は通らず、意味の違う計算値を根拠に書いても通らない', () => {
    const win = F('ev:1/f0', '攻撃側の勝利確率', 0.5, 'polity:1,polity:2');
    const col = F('ev:1/f1', '中央崩壊の確率', 0.5, 'polity:2');
    const text = '勝利確率 0.50 の判定';
    // 構造化前の候補照合（依存先のどれかに同じ表示があれば通る）は通してしまう（限界）
    expect(auditClaimNumbers({ nature: 'computed', subject: 'earth', text, deps: [win.id!, col.id!] }, byIdOf(win, col))).toEqual([]);
    // 構造化した監査: 根拠に結んでいない数は検出する
    expect(auditClaimQuantities({ text, deps: [win.id!, col.id!] }, byIdOf(win, col))).toEqual(['根拠に結んでいない数値: 0.50']);
    // 正しい根拠
    const ok = build(qt`勝利確率 ${q(win)} の判定`, []);
    expect(auditClaimQuantities(ok, byIdOf(win, col))).toEqual([]);
    // 数量の意味は勝利確率のまま、根拠の ID だけ中央崩壊の確率に差し替える → 意味が違う
    const swapped = { ...ok, deps: [col.id!], quantities: ok.quantities.map((x) => ({ ...x, factId: col.id! })) };
    expect(auditClaimQuantities(swapped, byIdOf(win, col)).join('\n')).toMatch(/意味 攻撃側の勝利確率 が根拠 中央崩壊の確率 の意味と違う/);
  });

  it('閾値と値を取り違えない: 閾値として書いた数は計算値の閾値（threshold）から、値として書いた数は値から作る', () => {
    const san = F('ev:2/f0', '聖地度（マナの泉）', 0.68, 'province:5', { test: '> 0.5', threshold: 0.5 });
    const good = build(qt`聖地度 ${q(san)}（> ${q(san, 'fixed', 1, { role: 'threshold' })}）`, []);
    expect(good.text).toBe('聖地度 0.68（> 0.5）');
    expect(auditClaimQuantities(good, byIdOf(san))).toEqual([]);
    // 閾値の 0.5 を「値」の役割で書いた → 値（0.7）と違う
    const wrong = { ...good, quantities: good.quantities.map((x, k) => (k === 1 ? { ...x, role: 'value' as const } : x)) };
    expect(auditClaimQuantities(wrong, byIdOf(san)).join('\n')).toMatch(/0\.5 は根拠 聖地度（マナの泉） の値（0\.7）と違う/);
    // 閾値の数値（threshold）を持たない計算値は、比較の条件の文字列（test）に数があっても閾値の根拠にならない
    const noThr = F('ev:2/f1', '聖地度（マナの泉）', 0.68, 'province:5', { test: '> 0.5' });
    const t2 = { ...good, deps: [noThr.id!], quantities: good.quantities.map((x) => ({ ...x, factId: noThr.id! })) };
    expect(auditClaimQuantities(t2, byIdOf(noThr)).join('\n')).toMatch(/閾値がない/);
  });

  it('負数: 符号も数に含め、符号を落とした表示は通らない', () => {
    expect(numbersIn('年平均気温 -3℃')).toEqual(['-3']);
    expect(numbersIn('年平均気温 −3℃')).toEqual(['-3']);
    expect(numbersIn('ID A-3 の州')).toEqual(['3']);
    const t = F('ev:3/f0', '年平均気温', -2.6, 'province:7', { unit: '℃' });
    const good = build(qt`年平均気温 ${q(t, 'fixed', 0)}℃`, []);
    expect(good.text).toBe('年平均気温 -3℃');
    expect(auditClaimQuantities(good, byIdOf(t))).toEqual([]);
    const dropped = { text: '年平均気温 3℃', deps: good.deps, quantities: good.quantities.map((x) => ({ ...x, display: '3' })) };
    expect(auditClaimQuantities(dropped, byIdOf(t)).join('\n')).toMatch(/3 は根拠 年平均気温 の値（-3）と違う/);
  });

  it('割合と件数: 件数（州・か国）の計算値を % で書いても通らない', () => {
    const n = F('ev:4/f0', '講和で獲得した州', 3, 'polity:1', { unit: '州' });
    const asPct = build(qt`領土の ${q(n, 'pct', 0)} を得た`, []);
    expect(asPct.text).toBe('領土の 300% を得た');
    expect(auditClaimQuantities(asPct, byIdOf(n)).join('\n')).toMatch(/割合の表示だが、根拠 講和で獲得した州 は単位「州」の量/);
    const asCount = build(qt`講和で ${q(n, 'int')} 州を獲得`, []);
    expect(auditClaimQuantities(asCount, byIdOf(n))).toEqual([]);
    // 単位を書き換えた数量も通らない
    const unit = { ...asCount, quantities: asCount.quantities.map((x) => ({ ...x, unit: 'か国' })) };
    expect(auditClaimQuantities(unit, byIdOf(n)).join('\n')).toMatch(/単位「か国」が根拠 講和で獲得した州 の単位「州」と違う/);
  });

  it('攻撃側と防衛側の入れ替え: 数量の主体と、文中でその数の直前にある国名が違えば検出する', () => {
    const a = milBonusFacts('攻撃側', 0.5, polityRef(1)).rate, b = milBonusFacts('防衛側', 0.1, polityRef(2)).rate;
    const A = { ...a, id: 'ev:5/f0', year: 1000 }, B = { ...b, id: 'ev:5/f1', year: 1000 };
    const ok = build(milStepQ('アルカ', 'ベルナ', A, B), []);
    expect(auditClaimQuantities(ok, byIdOf(A, B), names)).toEqual([]);
    // 攻撃側の上乗せ率を防衛側の名前の後ろに書いた（入れ替え）
    const swapped = build(milStepQ('アルカ', 'ベルナ', B, A), []);
    const issues = auditClaimQuantities(swapped, byIdOf(A, B), names).join('\n');
    expect(issues).toMatch(/直前の国名 アルカ が主体 polity:2 と違う/);
    expect(issues).toMatch(/直前の国名 ベルナ が主体 polity:1 と違う/);
    // 主体が計算値の対象にない数量も通らない
    const alien = { ...ok, quantities: ok.quantities.map((x, k) => (k === 0 ? { ...x, about: 'polity:9' } : x)) };
    expect(auditClaimQuantities(alien, byIdOf(A, B)).join('\n')).toMatch(/主体 polity:9 が根拠 .* の対象にない/);
  });

  it('対象・時点の違う数量も通らない', () => {
    const f = F('ev:6/f0', '州の人口', 180_000, 'province:3', { unit: '人' });
    const ok = build(qt`人口 ${q(f, 'pop')}`, []);
    expect(ok.text).toBe('人口 18万');
    expect(auditClaimQuantities(ok, byIdOf(f))).toEqual([]);
    const other = { ...ok, quantities: ok.quantities.map((x) => ({ ...x, target: 'province:4', year: 900 })) };
    expect(auditClaimQuantities(other, byIdOf(f)).join('\n')).toMatch(/対象・時点（province:4@900）が根拠（province:3@1000）と違う/);
  });

  it('実際の年代記: 魔石の段の攻撃側・防衛側の数量は、それぞれの国の名前の直後にある', () => {
    let n = 0;
    for (const hh of HS) for (const e of hh.events) {
      if (e.kind !== 'war') continue;
      const c = (e.claims ?? []).find((x) => x.text.startsWith('魔石: 軍事に回した魔石'));
      if (!c) continue;
      n++;
      expect(c.quantities!.map((x) => x.about)).toEqual([polityRef(e.roles!.attacker), polityRef(e.roles!.defender)]);
    }
    expect(n).toBeGreaterThan(0);
  });
});

describe('P1-4 所属を含む AI 提案: 構造化した所属は当時の所有者と照合し、自由文の所属は未照合と表示する', () => {
  const g = getGrid();
  const cell = h.map.provinces[h.polities[politiesAt(h, 3000)[0].id].originProvince].center;
  const ctx = buildPointContext(h.world, h, cell % g.W, Math.floor(cell / g.W), 3000);
  const now = ctx.anchor.polity!;
  const other = h.polities.find((p) => p.id !== now)!.id;
  const Y = 1500;
  // 1500 年の支配国を「別の国」に置き換えた文脈（混在引用の反例と同じ）
  const c2: PointContext = { ...ctx, anchorAt: { ...ctx.anchorAt, [Y]: { ...(ctx.anchorAt[Y] ?? ctx.anchor), polity: other } } };
  const origin = c2.evidence.find((e) => e.label.startsWith('国の成り立ち'))!;
  const ruler = c2.evidence.find((e) => e.label === '支配する国')!;
  const why = `建国のころから、この地点はずっと${h.polities[now].name}に属していた`;

  it('参照年の所属: 文脈の支配国と一致すれば照合済みの文を作り、違えば採用しない', () => {
    const okA = checkAffiliations(ctx, { why, affiliations: [{ year: 3000, level: 'polity', target: now }] });
    expect(okA.error).toBeNull();
    expect(okA.check!.status).toBe('verified');
    expect(okA.check!.text[0]).toContain(`「${h.polities[now].name}」（#${now}）に属していた`);
    expect(checkAffiliations(ctx, { why, affiliations: [{ year: 3000, level: 'polity', target: other }] }).error).toMatch(/当時の記録と違う/);
  });
  it('混在引用の反例は維持: 自由文の所属は採用されうるが、「未照合」と表示し、所属の根拠を添える', () => {
    const [r] = checkProposals(c2, [{ field: 'name', value: 'アルカ', why, evidence: [origin.id, ruler.id] }]);
    expect(r.rejected).toBeNull();
    expect(r.affiliation!.status).toBe('unverified');
    expect(r.affiliation!.evidence).toContain(ruler.id);
    expect(CHECK_SCOPE_NOTE).toMatch(/文の中の所属の主張は照合しない/);
    expect(CHECK_SCOPE_NOTE).toMatch(/構造化せずに説明の文で所属を書いた提案は「所属は未照合」と表示/);
  });
  it('同じ誤った所属を構造化すると、1500 年の所有者と照合して採用しない。照合できない年も採用しない', () => {
    const [r] = checkProposals(c2, [{ field: 'name', value: 'アルカ', why, evidence: [origin.id, ruler.id], affiliations: [{ year: Y, level: 'polity', target: now }] }]);
    expect(r.rejected).toMatch(new RegExp(`${Y} 年にこの地点を含んでいた国は #${other}`));
    const [r2] = checkProposals(c2, [{ field: 'name', value: 'アルカ', why, evidence: [origin.id, ruler.id], affiliations: [{ year: 1234, level: 'polity', target: now }] }]);
    expect(r2.rejected).toMatch(/照合できない/);
    // 所属を主張しない提案には所属の表示を付けない
    const [r3] = checkProposals(c2, [{ field: 'name', value: 'アルカ', why: '言語の響きから', evidence: [origin.id, ruler.id] }]);
    expect(r3.affiliation).toBeUndefined();
  });
});

describe('P1-5 戦争の動機: 計算した条件・モデル上の目的・歴史の解釈を別の段に置く', () => {
  it('どの戦争も、主な動機の連鎖に「モデル上の目的」の段（モデル）を持ち、未計算の港・交易経路を断定しない', () => {
    let n = 0, sea = 0;
    for (const hh of HS) for (const e of hh.events) {
      if (e.kind !== 'war') continue;
      n++;
      const cs = e.claims!;
      expect(cs.some((c) => c.nature === 'model' && c.text.startsWith('→ モデル上の目的'))).toBe(true);
      for (const c of cs) expect(c.text).not.toMatch(/港を持たない|交易は隣国の港を通るしかなく/);
      if (e.motives![0] === 'sea') {
        sea++;
        expect(cs.some((c) => c.nature === 'computed' && /沿岸州は 0 州（内陸国）/.test(c.text))).toBe(true);
        const port = cs.find((c) => c.text.includes('港'))!;
        expect(port.nature).toBe('inference');
        expect(port.text).toMatch(/推測/);
      }
    }
    expect(n).toBeGreaterThan(0);
    void sea;
  });
});

describe('P1-6 丸めの関係を表示する', () => {
  it('独立の距離: 到達範囲は約 145.4 日と表示し、基準は丸める前の値から計算した 232.59 日。倍率は規則の段に書く', () => {
    const reach = 145.366698;
    const b = secessionBasis(['distance'], 240, reach);
    const t = secessionDistanceText(b);
    expect(t).toContain('統治の到達範囲は約 145.4 日');
    expect(t).toContain('遠すぎる州の基準 232.59 日を超えた');
    expect(t).toContain('丸める前の到達範囲から計算');
    expect(t).not.toContain(`${SECESSION_FAR}`);
    const rule = secessionRuleText(b)!;
    expect(rule).toContain(`統治の到達範囲（丸める前の値）の ${SECESSION_FAR} 倍`);
    expect(rule).toContain('丸めの分だけ違いうる');
    // 表示の値どうしの積（145.4 × 1.6 = 232.64）とは違うことを、規則の段で説明している
    expect((145.4 * SECESSION_FAR).toFixed(2)).toBe('232.64');
    // 距離と基準が近いときは、違いが見える桁まで表示する
    const near = secessionBasis(['distance'], reach * SECESSION_FAR + 0.004, reach);
    const tn = secessionDistanceText(near);
    const [d, thr] = tn.match(/\d+\.\d+(?= 日)/g)!;
    expect(d).not.toBe(thr);
  });
  it('歴史の独立: 距離の段は距離・到達範囲・閾値の計算値に結び、直後に規則の段がある', () => {
    let n = 0;
    for (const hh of HS) hh.events.forEach((e) => {
      if (e.kind !== 'secession' || !e.secession || e.secession.reason === 'conqueredRebellion') return;
      n++;
      const b = e.secession;
      const thr = e.facts!.find((f) => f.label === (b.reason === 'distance' ? '遠すぎる州の基準の距離' : '民族も信仰も違う州の基準の距離'))!;
      expect(thr.value).toBe(b.threshold);
      const k = e.claims!.findIndex((c) => c.text.endsWith(secessionDistanceText(b)));
      expect(k).toBeGreaterThanOrEqual(0);
      expect(e.claims![k].deps).toContain(thr.id);
      expect(e.claims![k + 1]).toMatchObject({ nature: 'model', text: `→ ${secessionRuleText(b)}` });
      expect(e.chain.join('\n')).toContain(`${b.reason === 'distance' ? SECESSION_FAR : SECESSION_ALIEN} 倍`);
    });
    expect(n).toBeGreaterThan(0);
  });
  it('特産の集約: 通常表示の丸め値からの再計算は、完全精度の監査値と誤差の上限の範囲で一致する', () => {
    let n = 0;
    for (const p of politiesAt(h, 3000)) {
      const sp = specialtiesOf(h, p.id, 3000);
      for (const it of [...sp.items, ...sp.mana]) {
        n++;
        expect(aggregateSuitability(it.aggregate.rows)).toBe(it.aggregate.value);
        const rc = aggregateRoundingCheck(it.aggregate.rows);
        expect(Math.abs(rc.fromDisplayed - it.aggregate.value)).toBeLessThanOrEqual(rc.bound);
        expect(rc.bound).toBeLessThan(0.01);
      }
    }
    expect(n).toBeGreaterThan(0);
    // 上限の式の確認: 適性が大きく違う小さな州（面積の丸めが効く）でも、丸めの差は上限の内側に収まる
    const rows = [{ suitability: 0.12345, areaKm2: 1.4 }, { suitability: 0.98765, areaKm2: 2.6 }];
    const rc = aggregateRoundingCheck(rows);
    expect(Math.abs(rc.fromDisplayed - aggregateSuitability(rows))).toBeLessThanOrEqual(rc.bound);
    expect(Math.abs(rc.fromDisplayed - aggregateSuitability(rows))).toBeGreaterThan(1e-4);
  });
});
