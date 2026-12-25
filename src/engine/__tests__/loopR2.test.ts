// ループ 2（Codex 7/10 の指摘）の回帰テスト・反例テスト
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import {
  HISTORY_YEARS, MIL_BONUS, MOMENTUM_MAX, farmFracAt, milBonusFacts, milStepText, politiesAt, polityRef, provinceRef, reachAt,
  simulateHistory, warRatioText, fact, type History,
} from '../history';
import { eventClaims } from '../claims';
import { COTTON_FROST_PROXY, SPECIALTY_DEFS, provinceAvailableFrom, provinceSettled, specialtiesOf, specialtyHearths, summaryPartsOf } from '../specialties';
import { EXCLUDED_TECH, formatMedievalAudit, medievalAudit } from '../medievalAudit';
import { getGrid } from '../sphere';
import { buildPointContext, factQuantities, parseQuantities, type Evidence, type PointContext } from '../../ai/context';
import { CHECK_SCOPE_NOTE, checkProposals, scopeMatches, unsupportedQuantities } from '../../ai/common';

const h = simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }));
const h2 = simulateHistory(generateWorld({ seed: 'alpha', terrainVersion: 3 }));
const HS = [h, h2];
const pctOf = (v: number) => `${Math.round(v * 100)}%`;

describe('P0-1 魔石の戦力上乗せは分母を揃え、表示文は上乗せ率の計算値から作る', () => {
  it('上乗せ率（基礎戦力に対する増加率）と総戦力に占める割合は別の値（0% と 32% の回帰）', () => {
    const z = milBonusFacts('攻撃側', 0, polityRef(1));
    expect(z.rate.value).toBe(0);
    expect(z.share.value).toBe(0);
    const u = 0.32 / MIL_BONUS; // 上乗せ率 32%
    const m = milBonusFacts('攻撃側', u, polityRef(1));
    expect(m.rate.value).toBeCloseTo(0.32, 12);
    expect(m.share.value).toBeCloseTo(0.32 / 1.32, 12); // 約 24%
    expect(m.rate.label).toMatch(/上乗せ率.*基礎戦力に対する増加率/);
    expect(m.share.label).toMatch(/総戦力に占める割合/);
    expect(m.rate.label).not.toBe(m.share.label);
    const t = milStepText('甲', '乙', m.rate, z.rate);
    expect(t).toContain('甲の戦力は魔石なしの基礎戦力より +32%');
    expect(t).toContain('乙は +0%');
    expect(t).not.toContain('24%');
  });
  it('歴史の戦争: 魔石の段の % は依存する上乗せ率の計算値から再現でき、総戦力に占める割合は依存に入れない', () => {
    let n = 0, differ = 0;
    for (const hh of HS) hh.events.forEach((e, k) => {
      if (e.kind !== 'war') return;
      const { facts } = eventClaims(hh, k);
      const byId = new Map(facts.map((f) => [f.ref!.id, f.fact]));
      const step = (e.claims ?? []).find((c) => c.text.startsWith('魔石: 軍事に回した魔石'));
      if (!step) return;
      n++;
      const rates = step.deps!.map((d) => byId.get(d)!).filter((f) => f.label.startsWith('魔石による戦力の上乗せ率'));
      expect(rates.length).toBe(2);
      for (const d of step.deps!) expect(byId.get(d)!.label).not.toMatch(/総戦力に占める割合/);
      expect(step.text).toContain(`+${pctOf(rates[0].value)}`);
      expect(step.text).toContain(`は +${pctOf(rates[1].value)}`);
      const shareA = e.facts!.find((f) => f.label.startsWith('魔石分が総戦力に占める割合（攻撃側'))!;
      expect(shareA.value).toBeCloseTo(rates[0].value / (1 + rates[0].value), 9);
      if (pctOf(shareA.value) !== pctOf(rates[0].value)) differ++;
    });
    expect(n).toBeGreaterThan(0);
    expect(differ).toBeGreaterThan(0);
  });
  it('局地的な兵力比の文は、加勢・兵站込みで国全体の動員力の比ではないと書く', () => {
    const r = fact('局地的な兵力比', 2.1);
    expect(warRatioText('ソヤ', '北の州', r, '平原', 2)).toMatch(/局地的な兵力比はソヤの約 2\.1 倍.*加勢した 2 か国.*兵站.*国全体の動員力の比ではない/);
    expect(warRatioText('ソヤ', '北の州', r, '平原', 0)).toContain('加勢はない');
    for (const hh of HS) for (const e of hh.events) {
      if (e.kind !== 'war') continue;
      const c = (e.claims ?? []).find((x) => x.text.startsWith('能力:'))!;
      expect(c.text).toMatch(/局地的な兵力比/);
      expect(c.text).toMatch(/兵站/);
      expect(c.text).not.toMatch(/動員できる兵力は/);
    }
  });
});

describe('P0-2 過去の所属は、その年にこの地点を含んでいた対象だけ', () => {
  const g = getGrid();
  const cell = h.map.provinces[h.polities[politiesAt(h, 3000)[0].id].originProvince].center;
  const ctx = buildPointContext(h.world, h, cell % g.W, Math.floor(cell / g.W), 3000);
  const now = ctx.anchor.polity!;
  const other = h.polities.find((p) => p.id !== now)!.id;
  const Y = 1500;
  // 反例: 今の支配国だが、1500 年にはこの地点を含んでいなかった（その年の支配国は別の国）
  const c2: PointContext = { ...ctx, anchorAt: { ...ctx.anchorAt, [Y]: { ...(ctx.anchorAt[Y] ?? ctx.anchor), polity: other } } };
  const ev = (e: Partial<Evidence>): Evidence => ({ ...ctx.evidence[0], id: 'X', group: '因果', label: 'x', value: 'x', nature: 'computed', subject: 'earth', ...e } as Evidence);

  it('今の国だが当時は地点を含まない根拠は、過去の状態・所属としては通らない', () => {
    expect(now).not.toBeNull();
    const e = ev({ scope: { level: 'polity', target: now, year: Y } });
    expect(scopeMatches(c2, e)).toMatch(/含まない.*今の対象だが、当時の所属・状態の根拠にはならない/);
    // 当時含んでいた国は通る
    expect(scopeMatches(c2, ev({ scope: { level: 'polity', target: other, year: Y } }))).toBeNull();
    // 当時の所属が照合できない年は通さない（今の国でも）
    const c3: PointContext = { ...ctx, anchorAt: {} };
    expect(scopeMatches(c3, e)).toMatch(/照合できない/);
  });
  it('今の対象の成り立ちは relation: currentEntityHistory で明示したときだけ、今の対象に限って通る', () => {
    const hist = ev({ scope: { level: 'polity', target: now, year: Y, relation: 'currentEntityHistory' } });
    expect(scopeMatches(c2, hist)).toBeNull();
    expect(scopeMatches(c2, ev({ scope: { level: 'polity', target: other, year: Y, relation: 'currentEntityHistory' } }))).toMatch(/今この地点を含む対象ではない/);
    // 実際の文脈: 国・民族・宗教の成り立ちは relation 付きで、表示にもその意味が出る
    const origin = ctx.evidence.filter((e) => /^(国|民族|宗教)の成り立ち/.test(e.label));
    expect(origin.length).toBeGreaterThan(0);
    for (const e of origin) {
      expect(e.scope.relation).toBe('currentEntityHistory');
      expect(scopeMatches(ctx, e)).toBeNull();
    }
    const prop = [{ field: 'name' as const, value: 'アルカ', why: '国の成り立ちから', evidence: ['X'] }];
    expect(checkProposals({ ...c2, evidence: [...ctx.evidence, ev({ scope: { level: 'polity', target: now, year: Y } })] }, prop)[0].rejected).not.toBeNull();
  });
});

describe('P1-3 AI 検査の数量は値・単位・役割で照合する', () => {
  const ev = (value: string, extra: Partial<Evidence> = {}): Evidence => ({ id: 'E', group: '気候', label: 'q', value, scope: { level: 'cell', target: 0, year: null }, nature: 'computed', subject: 'earth', ...extra } as Evidence);

  it('12°C を 12 km の根拠にしない（単位が違えば通さない）。℃ と °C、万人と人は正規化する', () => {
    const t = ev('年平均気温 12 °C');
    expect(unsupportedQuantities('川まで 12 km', [t])).toEqual(['12 km']);
    expect(unsupportedQuantities('気温は 12°C', [t])).toEqual([]);
    expect(unsupportedQuantities('気温は 12℃', [t])).toEqual([]);
    expect(unsupportedQuantities('人口 12 万人', [ev('人口 120,000 人')])).toEqual([]);
    expect(parseQuantities('人口 3.5 万人', 'x')[0]).toMatchObject({ value: 35000, unit: '人' });
  });
  it('閾値を実測値として引用しても通さない', () => {
    const qs = factQuantities({ label: '年降水量', value: 640, unit: 'mm', test: '≥ 800' });
    expect(qs.find((q) => q.role === 'measured')).toMatchObject({ value: 640, unit: 'mm' });
    expect(qs.find((q) => q.role === 'threshold')).toMatchObject({ value: 800, unit: 'mm' });
    const e = ev('640 mm（条件 ≥ 800 を満たさない）', { quantities: qs });
    expect(unsupportedQuantities('年降水量 800 mm なので', [e])).toEqual(['800 mm']);
    expect(unsupportedQuantities('年降水量 640 mm なので', [e])).toEqual([]);
    // 確率は % の値も持つ
    const p = ev('0.62', { quantities: factQuantities({ label: '攻撃側の勝利確率', value: 0.62 }) });
    expect(unsupportedQuantities('勝つ見込みは 62%', [p])).toEqual([]);
    expect(unsupportedQuantities('勝つ見込みは 80%', [p])).toEqual(['80%']);
  });
  it('番号（#12）は数量ではない', () => {
    expect(parseQuantities('水系 #12', 'x')[0].role).toBe('id');
    expect(unsupportedQuantities('12 州が', [ev('水系 #12 の州')])).toEqual(['12 州']);
  });
  it('一致の幅は表示の丸めの幅で、一律の 5% ではない', () => {
    const t = ev('12.3 °C');
    expect(unsupportedQuantities('約 12 °C', [t])).toEqual([]);
    expect(unsupportedQuantities('12.9 °C', [t])).toEqual(['12.9 °C']);
    // ループ 3 で変更: 末尾の 0 は「約」と書いた数だけ丸めとして読む（約 1,200 は 100 の丸め → 幅 50）。
    // 「約」のない 1,200 は 1 の幅。根拠の側の丸めは生成時に渡す（末尾の 0 から推測しない）
    expect(unsupportedQuantities('約 1,200 mm', [ev('1,240 mm')])).toEqual([]);
    expect(unsupportedQuantities('約 1,200 mm', [ev('1,260 mm')])).toEqual(['1,200 mm']);
    expect(unsupportedQuantities('1,200 mm', [ev('1,240 mm')])).toEqual(['1,200 mm']);
  });
  it('大小の逆転・量の意味は検査しない（限界として表示に明記する）', () => {
    // 数値と単位が一致すれば、意味が逆の文でも通る（自動判定できない限界）
    expect(unsupportedQuantities('気温が低い（12 °C）', [ev('年平均気温 12 °C（世界で高い方）')])).toEqual([]);
    expect(CHECK_SCOPE_NOTE).toMatch(/大小関係/);
    expect(CHECK_SCOPE_NOTE).toMatch(/意味が逆でも通りうる/);
    expect(CHECK_SCOPE_NOTE).toMatch(/閾値・番号を除く/);
  });
});

describe('P1-4 計算値の対象・一覧・式を個別に持つ', () => {
  it('戦争: 攻撃側・防衛側・争う州は個別の対象、加勢国名の主張は国 ID 一覧を持つ計算値に結ぶ', () => {
    let allied = 0;
    for (const hh of HS) hh.events.forEach((e, k) => {
      if (e.kind !== 'war') return;
      const r = e.roles!;
      expect(r).toBeDefined();
      expect([r.attacker, r.defender, ...r.allies]).toEqual(e.polities);
      expect(r.province).toBe(e.province);
      const { facts } = eventClaims(hh, k);
      const ratio = facts.find((f) => f.fact.label.startsWith('局地的な兵力比'))!;
      expect(ratio.ref!.target).toBe(`${polityRef(r.attacker)},${polityRef(r.defender)},${provinceRef(r.province)}`);
      expect(ratio.ref!.formula).toBeTruthy();
      expect(facts.find((f) => f.fact.label.startsWith('魔石による戦力の上乗せ率（攻撃側'))!.ref!.target).toBe(polityRef(r.attacker));
      expect(facts.find((f) => f.fact.label.startsWith('魔石による戦力の上乗せ率（防衛側'))!.ref!.target).toBe(polityRef(r.defender));
      const al = facts.find((f) => f.fact.label === '加勢した国')!;
      expect(al.ref!.members).toEqual(r.allies.map(polityRef));
      if (!r.allies.length) return;
      allied++;
      const c = (e.claims ?? []).find((x) => x.text.startsWith('勢力均衡:'))!;
      expect(c.deps).toContain(al.ref!.id);
      expect(c.text.startsWith(`勢力均衡: ${r.allies.map((x) => hh.polities[x].name).join('・')}が`)).toBe(true);
    });
    expect(allied).toBeGreaterThan(0);
  });
  it('特産: 鉱床の根拠 ID は州と年を含み、要因の式は導出ごと（有無の 0/1 などに台形の式を付けない）', () => {
    let ores = 0, seas = 0;
    for (const p of politiesAt(h, 3000)) {
      const sp = specialtiesOf(h, p.id, 3000);
      for (const it of [...sp.items, ...sp.mana]) {
        for (const c of it.env) {
          if (c.ref?.id.startsWith('res:')) { ores++; expect(c.ref.id).toMatch(/^res:\w+@province:\d+@3000$/); expect(c.ref.target).toMatch(/^province:\d+$/); }
          if (c.ref?.id.includes('/env/') && !c.ref.id.endsWith('/score')) {
            expect(c.ref.target).toMatch(/^province:\d+$/);
            expect(c.ref.formula).toBeTruthy();
            if (c.ref.id.endsWith('-sea')) { seas++; expect(c.ref.formula).not.toMatch(/台形/); }
            if (/-(fuel|associatedOre)$|-res:/.test(c.ref.id)) expect(c.ref.formula).not.toMatch(/台形/);
          }
        }
      }
    }
    expect(ores + seas).toBeGreaterThan(0);
  });
});

describe('P1-5 特産の代理表示', () => {
  it('綿の「霜のない期間」は月平均 15°C 以上の月数による高温期の代理で、日々の霜は未計算と書く', () => {
    const cotton = SPECIALTY_DEFS.find((d) => d.id === 'cotton') as unknown as { summary: string };
    expect(cotton.summary).toMatch(/代理.*日々の霜は計算していない/);
    expect(COTTON_FROST_PROXY).toMatch(/月平均 15°C 以上の月数.*日々の霜.*計算していない/);
    for (const hh of HS) for (const p of politiesAt(hh, 3000)) {
      const it = specialtiesOf(hh, p.id, 3000).items.find((x) => x.id === 'cotton');
      if (!it) continue;
      const c = it.env.find((x) => x.ref?.id.includes('season15'))!;
      expect(c.text).toContain(COTTON_FROST_PROXY);
      expect(c.text).not.toMatch(/綿の生育（霜のない期間）/);
    }
  });
  it('鉄器などの交易路は環境要因ではなく生産代理指数の段に書く', () => {
    for (const d of SPECIALTY_DEFS) {
      const parts = summaryPartsOf(d);
      expect(parts.env).not.toMatch(/交易路/);
      if (d.market) expect(parts.output).toMatch(/交易路.*環境適性の条件ではない/);
      else expect(parts.output).not.toMatch(/交易路/);
    }
    const iron = summaryPartsOf(SPECIALTY_DEFS.find((d) => d.id === 'ironware')!);
    expect(iron.env).toMatch(/鉄鉱石.*木炭/);
    expect(iron.access).toMatch(/製鉄の技術.*1000 年から/);
  });
});

describe('P1-6 参照年より後の定住・人口・所有者・文化の成立を変えても、参照年までの起源・到達年・表示・代理指数は変わらない', () => {
  const Y = 1500;
  const after = (hh: History, f: (s: History['snapshots'][number]) => History['snapshots'][number]): History => ({ ...hh, snapshots: hh.snapshots.map((s) => (s.year <= Y ? s : f(s))) });
  // 文化の成立の変更は、参照年より後に成立した民族がある歴史で試す（次の作業 4 周目: 既定の地形モデル 3 の isekai では
  // 民族の成立が 820 年までで、変更が空振りする。isekai・alpha の順に探し、なければ事例のある地形モデル 2 の isekai）
  const hasLate = (x: History) => x.cultures.some((c) => c.founded > Y);
  const cultureBase = HS.find(hasLate) ?? simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 2 }));
  const variants: [string, History, History][] = [
    ['定住時点（参照年より後に、未定住の州へ民族を置く）', h, after(h, (s) => ({ ...s, culture: Int16Array.from(s.culture, (c) => (c < 0 ? 0 : c)) }))],
    ['人口（参照年より後を 3 倍）', h, after(h, (s) => ({ ...s, population: Float32Array.from(s.population, (p) => p * 3) }))],
    ['所有者（参照年より後の州の国を入れ替える）', h, after(h, (s) => ({ ...s, owner: Int16Array.from(s.owner, (o) => (o >= 0 ? (o + 1) % h.polities.length : o)) }))],
    ['文化の成立（参照年より後に成立した民族の語族・成立年）', cultureBase, { ...cultureBase, cultures: cultureBase.cultures.map((c) => (c.founded > Y ? { ...c, family: c.family + 1000, founded: c.founded + 7 } : c)) }],
  ];
  for (const [name, base, alt] of variants) {
    it(name, () => {
      const h = base;
      // 変更が実際に対象データを変えたこと
      const changed =
        alt.cultures !== h.cultures ? alt.cultures.some((c, i) => c !== h.cultures[i])
        : alt.snapshots.some((s, i) => s !== h.snapshots[i] && (s.culture.some((v, j) => v !== h.snapshots[i].culture[j]) || s.population.some((v, j) => v !== h.snapshots[i].population[j]) || s.owner.some((v, j) => v !== h.snapshots[i].owner[j])));
      expect(changed).toBe(true);
      if (name.startsWith('定住')) {
        const a = provinceSettled(h), b = provinceSettled(alt);
        expect(Array.from(a).some((v, i) => v !== b[i])).toBe(true);
        for (let i = 0; i < a.length; i++) if (a[i] <= Y) expect(b[i]).toBe(a[i]);
      }
      for (const d of SPECIALTY_DEFS) {
        const a = provinceAvailableFrom(h, d.id), b = provinceAvailableFrom(alt, d.id);
        for (let i = 0; i < a.length; i++) {
          if (a[i] <= Y) expect(b[i]).toBe(a[i]);
          else expect(b[i]).toBeGreaterThan(Y);
        }
        expect(specialtyHearths(alt, d.id).filter((x) => x.year <= Y)).toEqual(specialtyHearths(h, d.id).filter((x) => x.year <= Y));
      }
      // 表示（理由の文・代理指数）も同じ
      for (const p of politiesAt(h, Y)) expect(specialtiesOf(alt, p.id, Y)).toEqual(specialtiesOf(h, p.id, Y));
    }, 300_000);
  }
});

describe('P2-9 中世上限と選択肢の一覧監査', () => {
  const rows = medievalAudit();
  it('技術・制度・軍事・魔石・選択肢・含まないものを、解禁年・前提・効果・最大値つきで並べる', () => {
    for (const c of ['技術', '制度', '軍事', '魔石', '選択肢', '含まないもの'] as const) expect(rows.some((r) => r.category === c)).toBe(true);
    for (const r of rows) {
      expect(r.prerequisite).toBeTruthy();
      expect(r.effect).toBeTruthy();
      expect(r.max).toBeTruthy();
      if (r.unlock != null) expect(r.unlock).toBeLessThanOrEqual(HISTORY_YEARS);
    }
    expect(formatMedievalAudit(rows).split('\n').length).toBe(rows.length + 2);
  });
  it('最大値はエンジンの定数・式と一致する', () => {
    const get = (name: string) => rows.find((r) => r.name.startsWith(name))!.maxValue!;
    expect(get('統治の到達範囲')).toBeCloseTo(reachAt(HISTORY_YEARS) * 1.6, 9);
    expect(get('統治の到達範囲')).toBeCloseTo(192, 9);
    expect(get('農法')).toBeCloseTo(farmFracAt(HISTORY_YEARS) * 1.3, 9);
    expect(get('魔石による戦力の上乗せ率')).toBe(MIL_BONUS);
    expect(get('征服の勢い')).toBe(MOMENTUM_MAX);
    expect(get('地方が独立するか')).toBe(0.8);
    // 特産の技術・発明の解禁年は定義と同じ
    for (const d of SPECIALTY_DEFS) {
      if (d.access.type === 'tech') expect(rows.some((r) => r.name.includes(d.name) && r.unlock === (d.access as { from: number }).from)).toBe(true);
      if (d.access.type === 'invention') expect(rows.some((r) => r.name.includes(d.name) && r.unlock === (d.access as { after: number }).after)).toBe(true);
    }
  });
  it('中世より後の技術は含まない（一覧に「含まないもの」として出し、特産・制度の名前にも出ない）', () => {
    for (const t of EXCLUDED_TECH) expect(rows.find((r) => r.name === t)!.category).toBe('含まないもの');
    for (const r of rows) if (r.category !== '含まないもの') expect(r.name).not.toMatch(/火薬|火器|大砲|銃|蒸気|印刷/);
    for (const d of SPECIALTY_DEFS) expect(d.name).not.toMatch(/火薬|大砲|銃|蒸気/);
  });
});
