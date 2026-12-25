// ループ 3（Codex 8/10 の指摘）の回帰テスト・反例テスト
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import {
  CIVIL_P_MAX, SECESSION_P_MAX, WAR_RATIO_COEF, WAR_RATIO_RULE, civilWarP, peaceBudget, peaceText, peaceTransferFacts, politiesAt, polityRef, provinceRef,
  secessionP, simulateHistory, snapshotAt, warLocalRatio, winProbability, type History, type MotiveKind, type WarRatioInputs,
} from '../history';
import { auditEvent, fallbackFacts, numbersIn } from '../claimAudit';
import { aggregateSuitability, provinceSuitability, specialtiesOf } from '../specialties';
import { nationTraits } from '../nationTraits';
import { EXCLUDED_TECH, auditCoverage, excludedTechScan, formatAuditScope, medievalAudit } from '../medievalAudit';
import { auditDecision, formatDecisionAudit } from '../decisionAudit';
import { NO_RELIGION, SIZE_POPULATION_NOTE, formatManaControl, formatSizeRow, list, manaRun } from '../distributionStats';
import { buildPhase1, newPhase1 } from '../continentSpec';
import { getGrid } from '../sphere';
import { buildPointContext, meaningBefore, qty, type Evidence, type PointContext } from '../../ai/context';
import { CHECK_SCOPE_NOTE, checkProposals, unsupportedQuantities } from '../../ai/common';

const h = simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }));
const h2 = simulateHistory(generateWorld({ seed: 'alpha', terrainVersion: 3 }));
const HS = [h, h2];
const byLabel = (e: History['events'][number], prefix: string) => e.facts!.find((f) => f.label.startsWith(prefix));

describe('P0-1 講和で獲得・併合で追加・移転の総数は別の計算値', () => {
  it('3 つの計算値と州 ID の一覧、文はその値から作る（単体）', () => {
    const f = peaceTransferFacts([5, 6], [7], polityRef(1));
    expect([f.peace.value, f.annex.value, f.total.value]).toEqual([2, 1, 3]);
    expect(f.peace.members).toEqual([provinceRef(5), provinceRef(6)]);
    expect(f.annex.members).toEqual([provinceRef(7)]);
    expect(f.total.members).toEqual([...f.peace.members!, ...f.annex.members!]);
    expect(peaceText(f, 'アンル', 2, false, '征服')).toBe('→ 講和で 2 州を獲得。残る 1 州も明け渡され、アンルは併合される（移転は計 3 州。同じ年の「併合」の記録と同じ出来事）');
    const g = peaceTransferFacts([5], [], polityRef(1));
    expect(g.annex.value).toBe(0);
    expect(peaceText(g, 'アンル', 3, true, '資源')).toBe('→ 講和で 1 州を獲得（戦争目的「資源」と兵力比から最大 3 州。兵站の届かない州は取らない）');
  });
  it('実際の戦争（併合あり・なし）: 講和数 + 併合追加数 = 総数、一覧も一致し、講和の段はこの 3 つに依存する', () => {
    let annexed = 0, plain = 0;
    for (const hh of HS) hh.events.forEach((e, k) => {
      if (e.kind !== 'war' || !e.success) return;
      const peace = byLabel(e, '講和で獲得した州')!, annex = byLabel(e, '併合で追加移転した州')!, total = byLabel(e, '移転した州の総数')!;
      expect(peace.value + annex.value).toBe(total.value);
      expect(peace.members!.length).toBe(peace.value);
      expect(annex.members!.length).toBe(annex.value);
      expect(total.members).toEqual([...peace.members!, ...annex.members!]);
      expect(new Set(total.members).size).toBe(total.value);
      expect(peace.members![0]).toBe(provinceRef(e.province));
      expect(peace.value).toBeLessThanOrEqual(byLabel(e, '講和で取れる州の上限')!.value);
      const step = e.claims!.find((c) => c.text.startsWith('→ 講和で'))!;
      for (const f of [peace, annex, total]) expect(step.deps).toContain(f.id);
      expect(step.text).toContain(`講和で ${peace.value} 州を獲得`);
      if (annex.value > 0) {
        annexed++;
        expect(step.text).toContain(`残る ${annex.value} 州も明け渡され`);
        expect(step.text).toContain(`計 ${total.value} 州`);
        // 同じ年の併合の記録も同じ値・同じ一覧
        const ax = hh.events.find((x) => x.kind === 'annex' && x.year === e.year && x.title.includes('講和') && x.polities[0] === e.polities[0] && x.polities[1] === e.polities[1])!;
        expect(byLabel(ax, '講和で獲得した州')!.members).toEqual(peace.members);
        expect(byLabel(ax, '併合で追加移転した州')!.members).toEqual(annex.members);
        const ast = ax.claims!.find((c) => c.text.startsWith('→ 講和で'))!;
        expect(ast.text).toContain(`講和で ${peace.value} 州を失い、残りは ${annex.value} 州（移転は計 ${total.value} 州）`);
      } else {
        plain++;
        expect(step.text).not.toContain('残る');
      }
      void k;
    });
    expect(annexed).toBeGreaterThan(0);
    expect(plain).toBeGreaterThan(0);
  });
});

describe('P0-2 計算値の文章を対象単位で監査する', () => {
  it('戦争・併合・滅亡・中央崩壊の計算値の段: 数値は依存先の値（か比較の条件）、依存先は対象と時点を持ち、文中の国名は依存先の対象にある', () => {
    let n = 0;
    for (const hh of HS) hh.events.forEach((e, k) => {
      if (!['war', 'annex', 'fall', 'collapse'].includes(e.kind)) return;
      n++;
      expect(auditEvent(hh, k, (p) => hh.polities[p].name).map((x) => `${x.kind} ${x.text} :: ${x.problem}`)).toEqual([]);
    });
    expect(n).toBeGreaterThan(100);
  });
  it('固定の係数は計算値の段に書かず、モデルの規則の段で別に示す', () => {
    for (const hh of HS) for (const e of hh.events) {
      if (e.kind !== 'war') continue;
      const rule = e.claims!.find((c) => c.text.includes('モデルの規則: 局地的な兵力比'))!;
      expect(rule.nature).toBe('model');
      expect(rule.text).toBe(`→ ${WAR_RATIO_RULE}`);
      for (const c of e.claims!) if (c.nature === 'computed') {
        expect(c.text).not.toMatch(/×0\.45|3 割|倍になり、備蓄/);
      }
    }
    expect(WAR_RATIO_RULE).toContain(String(WAR_RATIO_COEF.ally));
    expect(numbersIn('南方（23°S）は 5 番目')).toEqual(['5']);
  });
});

describe('P1-3 今の対象の成り立ちは由来の根拠で、所属の文は判定しない（反例）', () => {
  const g = getGrid();
  const cell = h.map.provinces[h.polities[politiesAt(h, 3000)[0].id].originProvince].center;
  const ctx = buildPointContext(h.world, h, cell % g.W, Math.floor(cell / g.W), 3000);
  const now = ctx.anchor.polity!;
  const other = h.polities.find((p) => p.id !== now)!.id;
  const Y = 1500;
  const c2: PointContext = { ...ctx, anchorAt: { ...ctx.anchorAt, [Y]: { ...(ctx.anchorAt[Y] ?? ctx.anchor), polity: other } } };
  it('混在引用: 今の国の成り立ち + 今の支配国の計算値を引けば、誤った過去の所属の文も通ってしまう（検査の限界）', () => {
    const origin = c2.evidence.find((e) => e.label.startsWith('国の成り立ち'))!;
    const ruler = c2.evidence.find((e) => e.label === '支配する国')!;
    expect(origin.scope.relation).toBe('currentEntityHistory');
    // c2 では 1500 年の支配国は別の国なので、この文は誤り（数値を書かない所属の主張）
    const why = `建国のころから、この地点はずっと${h.polities[now].name}に属していた`;
    const [r] = checkProposals(c2, [{ field: 'name', value: 'アルカ', why, evidence: [origin.id, ruler.id] }]);
    expect(r.rejected).toBeNull();
    // 成り立ちだけなら「解釈だけ」で通らない
    expect(checkProposals(c2, [{ field: 'name', value: 'アルカ', why, evidence: [origin.id] }])[0].rejected).toMatch(/解釈だけ/);
    // 限界を注記に書く
    expect(CHECK_SCOPE_NOTE).toMatch(/今の対象の成り立ち」は今の国・民族・宗教の由来を示す根拠/);
    expect(CHECK_SCOPE_NOTE).toMatch(/文の中の所属の主張は照合しない/);
  });
});

describe('P1-4 数量の意味・役割・表示の精度', () => {
  const ev = (value: string, extra: Partial<Evidence> = {}): Evidence => ({ id: 'E', group: '気候', label: 'q', value, scope: { level: 'cell', target: 0, year: null }, nature: 'computed', subject: 'earth', ...extra } as Evidence);
  const annual = ev('800 mm', { label: '年降水量', quantities: [qty(800, 'mm', '年降水量', 'precip.annual', 1)] });
  it('年降水量 800 mm を「夏半年の降水量 800 mm」の根拠にしない（反例）', () => {
    expect(unsupportedQuantities('夏半年の降水量 800 mm なので', [annual])).toEqual(['800 mm']);
    expect(unsupportedQuantities('夏半年降水量 800 mm', [annual])).toEqual(['800 mm']);
    expect(unsupportedQuantities('年降水量 800 mm なので', [annual])).toEqual([]);
    // 量の名前がなければ単位と値だけで照合する（限界）
    expect(unsupportedQuantities('雨は 800 mm', [annual])).toEqual([]);
    expect(meaningBefore('夏半年降水量 800', 7)).toBe('precip.summer');
    expect(meaningBefore('年降水量 800', 5)).toBe('precip.annual');
  });
  it('生成時に設定していない数量は「役割未確認」。閾値・条件の印がある文字列の数は根拠にしない', () => {
    expect(unsupportedQuantities('640 mm', [ev('640 mm（条件 ≥ 800）')])).toEqual(['640 mm']);
    expect(unsupportedQuantities('800 mm', [ev('640 mm（条件 ≥ 800）')])).toEqual(['800 mm']);
    expect(unsupportedQuantities('640 mm', [ev('640 mm')])).toEqual([]);
  });
  it('表示の丸めの幅は生成側が渡す（末尾の 0 から推測しない）。「約」と書いた数だけ末尾の 0 を丸めとして読む', () => {
    const rounded = ev('1,200 mm', { quantities: [qty(1240, 'mm', '年降水量', 'precip.annual', 100)] });
    expect(unsupportedQuantities('年降水量 1,200 mm', [rounded])).toEqual([]);
    const exact = ev('1,240 mm', { quantities: [qty(1240, 'mm', '年降水量', 'precip.annual', 1)] });
    expect(unsupportedQuantities('年降水量 1,200 mm', [exact])).toEqual(['1,200 mm']);
    expect(unsupportedQuantities('年降水量は約 1,200 mm', [exact])).toEqual([]);
  });
  it('地点の文脈: 気候・地形・人口の根拠は値・単位・意味 ID・丸めの幅を生成時に持つ', () => {
    const g = getGrid();
    const cell = h.map.provinces[h.polities[politiesAt(h, 3000)[0].id].originProvince].center;
    const ctx = buildPointContext(h.world, h, cell % g.W, Math.floor(cell / g.W), 3000);
    const q = (label: string) => ctx.evidence.find((e) => e.label === label)!.quantities!;
    expect(q('年降水量')[0]).toMatchObject({ unit: 'mm', meaningId: 'precip.annual', role: 'measured', precision: 1 });
    expect(q('年平均気温')[0]).toMatchObject({ unit: '°C', meaningId: 'temp.annual', precision: 0.1 });
    expect(q('州の人口')[0]).toMatchObject({ unit: '人', meaningId: 'pop.province' });
  });
});

describe('P1-5 集約の入力を追跡できる', () => {
  it('特産の領内の平均: 集約の根拠（州ごとの適性・面積）から同じ値を再計算でき、環境適性の段はその根拠に依存する', () => {
    let n = 0;
    for (const p of politiesAt(h, 3000)) {
      const snap = snapshotAt(h, 3000);
      const mine = Array.from(snap.owner).flatMap((o, i) => (o === p.id ? [i] : []));
      for (const it of [...specialtiesOf(h, p.id, 3000).items, ...specialtiesOf(h, p.id, 3000).mana]) {
        n++;
        expect(it.aggregate.rows.map((r) => r.province)).toEqual(mine);
        const suit = provinceSuitability(h, it.id);
        for (const r of it.aggregate.rows) {
          expect(r.suitability).toBe(suit[r.province]);
          expect(r.areaKm2).toBe(h.map.provinces[r.province].areaKm2);
        }
        expect(aggregateSuitability(it.aggregate.rows)).toBe(it.suitability);
        const score = it.env.find((c) => c.ref?.id.endsWith('/env/score'))!;
        expect(score.deps).toContain(it.aggregate.id);
        expect(it.env.some((c) => c.ref?.id === it.aggregate.id)).toBe(true);
      }
    }
    expect(n).toBeGreaterThan(0);
  });
  it('戦争の局地的な兵力比: 保存した入力値から warLocalRatio で同じ値を再計算できる', () => {
    let n = 0, allied = 0;
    for (const hh of HS) for (const e of hh.events) {
      if (e.kind !== 'war') continue;
      const v = (l: string) => byLabel(e, l)!.value;
      const allies = e.facts!.filter((f) => f.label.startsWith('兵力比の入力: 加勢国の兵力')).map((f) => f.value);
      expect(allies.length).toBe(e.roles!.allies.length);
      const x: WarRatioInputs = {
        atkPower: v('兵力比の入力: 攻撃側の兵力'), atkDist: v('兵力比の入力: 攻撃側の首都から'), atkReach: v('兵力比の入力: 攻撃側の実効の到達範囲'),
        defPower: v('兵力比の入力: 防衛側の兵力'), defDist: v('兵力比の入力: 防衛側の首都から'), defReach: v('兵力比の入力: 防衛側の到達範囲'),
        barrier: v('兵力比の入力: 国境の障壁'), fortress: v('兵力比の入力: 争う州の砦'), defenseMult: v('政体による防衛の係数（防衛側）'),
        atWar: v('兵力比の入力: 防衛側は別の戦争の最中') as 0 | 1, crisis: v('相手は王位継承の危機') as 0 | 1, allyPowers: allies,
      };
      const r = warLocalRatio(x);
      expect(r.ratio).toBe(v('局地的な兵力比'));
      expect(r.atk).toBe(v('争う州での攻撃側の兵力'));
      expect(r.defense).toBe(v('争う州での防衛側の防衛力'));
      expect(r.allyFactor).toBe(v('加勢の係数'));
      // 勝利確率・講和の上限も保存値から再計算できる
      expect(v('攻撃側の勝利確率')).toBe(winProbability(r.ratio));
      if (e.success) expect(v('講和で取れる州の上限')).toBe(peaceBudget(r.ratio, e.motives![0] as MotiveKind, v('攻撃側の征服の勢い（戦前）')));
      // 兵力比の段はこれらの入力に依存する
      const step = e.claims!.find((c) => c.text.startsWith('能力:'))!;
      expect(step.deps).toContain(byLabel(e, '兵力比の入力: 攻撃側の兵力')!.id);
      n++;
      if (allies.length) allied++;
    }
    expect(n).toBeGreaterThan(0);
    expect(allied).toBeGreaterThan(0);
  });
});

describe('P1-6 非戦争の出来事の対象を役割ごとに分ける', () => {
  it('関係する国が 2 つ以上の出来事で、出来事全体の対象へフォールバックした計算値はない', () => {
    for (const hh of HS) expect([...fallbackFacts(hh)].map(([k, m]) => `${k}: ${[...m.keys()].join(' / ')}`)).toEqual([]);
  });
  it('内戦: 旧支配国・新しく立った国・分立した州は別の対象と一覧', () => {
    let n = 0;
    for (const hh of HS) for (const e of hh.events) {
      if (e.kind !== 'civilwar') continue;
      n++;
      const old = e.polities[1];
      expect(byLabel(e, '内戦の確率')!.target).toBe(polityRef(old));
      const nf = byLabel(e, '自立した勢力の数')!;
      expect(nf.target).toBe(polityRef(old));
      expect(new Set(nf.members)).toEqual(new Set([e.polities[0], ...e.polities.slice(2)].map(polityRef)));
      expect(byLabel(e, '分立した州')!.members!.length).toBe(byLabel(e, '分立した州')!.value);
    }
    expect(n).toBeGreaterThan(0);
  });
  it('独立: 旧支配国・核の州・新国は別の対象', () => {
    let n = 0;
    for (const hh of HS) for (const e of hh.events) {
      if (e.kind !== 'secession') continue;
      n++;
      const [nid, old] = e.polities;
      expect(byLabel(e, '統治の到達範囲')!.target).toBe(polityRef(old));
      expect(byLabel(e, '州の人口')!.target).toBe(provinceRef(e.province));
      const moved = byLabel(e, '独立した州')!;
      expect(moved.target).toBe(`${polityRef(nid)},${polityRef(old)}`);
      expect(moved.members).toContain(provinceRef(e.province));
    }
    expect(n).toBeGreaterThan(0);
  });
  it('服属: 勝者と服属した小国は別の対象', () => {
    let n = 0;
    for (const hh of HS) for (const e of hh.events) {
      if (e.kind !== 'annex' || e.title.includes('講和')) continue;
      n++;
      const [w, s] = e.polities;
      expect(byLabel(e, '勝者の征服の勢い')!.target).toBe(polityRef(w));
      expect(byLabel(e, '小国の州数')!.target).toBe(polityRef(s));
    }
    expect(n).toBeGreaterThan(0);
  });
});

describe('P1-7 推測文の強さ', () => {
  it('特化のない国の産業は分類の規則と計算済みの食の基盤で書き、就業割合は計算していないと書く', () => {
    let n = 0;
    for (const p of politiesAt(h, 3000)) {
      const t = nationTraits(h, p.id, 3000);
      if (!t) continue;
      const texts = [...t.claims.flat().map((c) => c.text), ...t.industry.chain];
      for (const x of texts) expect(x).not.toMatch(/働き手の大半は.*にあたる(と考えられる)?$/);
      const m = t.claims.flat().find((c) => c.text.includes('特に偏った産業はない'));
      if (m) { n++; expect(m.nature).toBe('model'); expect(m.text).toContain('就業割合は計算していない'); }
    }
    expect(n).toBeGreaterThan(0);
  });
  it('交易の要衝の動機: 関税・傭兵・艦隊・統治の機構は、個別に計算していない解釈として 1 段で示す', () => {
    let n = 0;
    for (const hh of HS) for (const e of hh.events) {
      if (e.kind !== 'war' || e.motives?.[0] !== 'trade') continue;
      n++;
      const c = e.claims!.find((x) => x.text.includes('傭兵'))!;
      expect(c.nature).toBe('inference');
      expect(c.text).toContain('個別に計算していない');
      expect(c.text).toContain('交易の富が兵力に掛かる係数だけ');
    }
    expect(n).toBeGreaterThan(0);
  });
});

describe('P2-8 監査の網羅範囲', () => {
  const rows = medievalAudit();
  it('登録元（特産・政体・分岐点・戦争の動機）のすべてのキーが一覧にある', () => {
    for (const c of auditCoverage(rows)) expect({ registry: c.registry, missing: c.missing }).toEqual({ registry: c.registry, missing: [] });
    // 未掲載があれば検出できる（反例）
    const without = rows.filter((r) => r.source !== 'specialty:iron');
    expect(auditCoverage(without).find((c) => c.registry === 'specialty')!.missing).toEqual(['specialty:iron']);
    expect(formatAuditScope(rows)).toMatch(/specialty \d+\/\d+/);
  });
  it('境界の入力で、監査の値と共有の関数の値・手計算の値が一致する', () => {
    const b = (name: string) => rows.find((r) => r.name.startsWith(name))!.boundary!;
    expect(b('勝利確率')[1].value).toBeCloseTo(0.9, 12);
    expect(b('勝利確率')[0].value).toBe(winProbability(1.1));
    expect(b('講和で取れる州の上限')[0].value).toBe(1);
    expect(b('講和で取れる州の上限')[1].value).toBe(Math.round((1 + 1.6 * 3) * 1.5 * 2));
    expect(b('継承争いが内戦になるか')[1].value).toBe(CIVIL_P_MAX);
    expect(b('継承争いが内戦になるか')[0].value).toBeCloseTo(0.1, 12);
    // 独立の確率の式の最大は 0.35 + 0.2 + 0.15 = 0.7 で、上限 0.8 には届かない（監査の表にもそう書く）
    expect(b('地方が独立するか')[1].value).toBeCloseTo(0.7, 12);
    expect(b('地方が独立するか')[1].value).toBeLessThan(SECESSION_P_MAX);
    expect(rows.find((r) => r.name.startsWith('地方が独立するか'))!.max).toContain('上限には届かない');
    expect(secessionP(false, false)).toBe(b('地方が独立するか')[0].value);
    // 実際の歴史の内戦の確率も、保存した入力から共有の関数で再計算できる
    let n = 0;
    for (const hh of HS) for (const e of hh.events) {
      if (e.kind !== 'civilwar') continue;
      n++;
      const v = (l: string) => byLabel(e, l)!.value;
      expect(v('内戦の確率')).toBe(civilWarP(v('統治の到達範囲を超える州の割合'), v('200 年以内に力で奪った州の割合'), v('征服の勢い'), v('征服の記憶 − 今の勢い')));
    }
    expect(n).toBeGreaterThan(0);
  });
  it('含まないものは一覧上の宣言で、実際に探した対象（年代記を含む）では語が見つからない', () => {
    for (const t of EXCLUDED_TECH) expect(rows.find((r) => r.name === t)!.prerequisite).toContain('一覧上の宣言');
    for (const hh of HS) {
      const s = excludedTechScan(hh);
      expect(s.hits).toEqual([]);
      expect(s.searched.some((x) => x.startsWith('年代記'))).toBe(true);
    }
  });
});

describe('P2-9 選択肢ごとの結果差と保存・再生', () => {
  const spec = newPhase1({ seed: 'isekai', terrainVersion: 3 });
  const world = buildPhase1(spec);
  for (const kind of ['war', 'civilwar', 'secession'] as const) {
    it(`${kind}: 同じ状態から各選択肢を選ぶと、記録された選択どおりに結果が分かれ、保存・再生で同じになる`, () => {
      const r = auditDecision(world, spec, kind)!;
      expect(r).not.toBeNull();
      expect(r.outcomes.length).toBeGreaterThanOrEqual(2);
      for (const o of r.outcomes) {
        expect(o.recorded).toBe(o.key);
        expect(o.replayed).toBe(true);
      }
      // 「起きない」と起きる選択肢は、直後の出来事が違う
      const none = r.outcomes.find((o) => o.key === 'none')!;
      for (const o of r.outcomes) if (o.key !== 'none') expect(o.events).not.toEqual(none.events);
      // 結果が同じ組は、理由が分かっているものだけ
      for (const s of r.same) expect(s.reason).not.toBe('理由不明');
      expect(formatDecisionAudit([r])).toContain(r.id);
    }, 300_000);
  }
});

describe('P2-10 実験表の母集団', () => {
  const runs = [manaRun(h, 1, [1000, 2000, 3000], 'isekai')];
  it('規模別の表に母集団を書き、空の区分は「対象なし」', () => {
    const out = formatManaControl(runs);
    expect(out).toContain(SIZE_POPULATION_NOTE(3000));
    expect(SIZE_POPULATION_NOTE(3000)).toMatch(/3000 年に存続する国を 3000 年の州の数で分類.*戦争の回数は建国から 3000 年まで/);
    expect(formatSizeRow({ size: '大（10 州以上）', nations: 0, meanPopulation: null, meanMilBonus: null, meanTradeWealth: null, meanWars: null })).toContain('対象なし');
    for (const s of runs[0].bySize) if (s.nations === 0) expect(s.meanPopulation).toBeNull();
  });
  it('国教は宗教なしを独立のカテゴリにし、上位表示で省いたカテゴリの数を示す', () => {
    expect(NO_RELIGION).toMatch(/^宗教なし/);
    const m: Record<string, number> = { a: 5, b: 3, c: 1, d: 1 };
    expect(list(m, 10, 2)).toBe('a 50.0%、b 30.0%（ほか 2 分類・計 20.0% を省略）');
    expect(list(m, 10, 12)).not.toContain('省略');
  });
});
