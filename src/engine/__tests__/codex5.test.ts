// Codex 再レビュー（4/10 据え置き）: 魔石分類の不等号・辺境伯領の成立理由・特産と鉱床の名前・年代記の型・
// AI の根拠の対象範囲と時点・魔族の形態の設定と係数の感度・政体候補の段階と重みの分解・特産の伝播の時点
import { afterEach, describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { BASIS_LABEL, KIND_EFFECT, politiesAt, simulateHistory, stepTexts } from '../history';
import { nationTraits } from '../nationTraits';
import { contactWith, DEFAULT_PARAMS, demonContactAt, demonSensitivity, MANA_SENSE_INDEX, setDemonSettings, speciesDef, SENSITIVITY_VARIANTS } from '../demons';
import { phonologyOf } from '../language';
import { eventClaims } from '../claims';
import { provinceSettled, specialtiesOf, specialtyHearths } from '../specialties';
import { getGrid } from '../sphere';
import { buildPointContext, type Evidence, type PointContext } from '../../ai/context';
import { checkProposals, scopeMatches } from '../../ai/common';

const h = simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }));
const h2 = simulateHistory(generateWorld({ seed: 'alpha', terrainVersion: 3 }));
const years = [1000, 2000, 3000];

describe('P0-1 魔石の分類の不等号は実際の充足率と一致する', () => {
  it('軍事の充足率が産業より高いのに「産業」が上の分類にならない', () => {
    let n = 0;
    for (const hh of [h, h2]) for (const y of years) for (const p of politiesAt(hh, y)) {
      const t = nationTraits(hh, p.id, y)!;
      const mil = t.magic.facts.find((f) => f.label.startsWith('軍事への魔石'))!.value;
      const ind = t.magic.facts.find((f) => f.label.startsWith('産業への魔石'))!.value;
      if (t.magic.kind === 'little') continue;
      n++;
      if (mil > ind) expect(t.magic.label).not.toMatch(/産業 [>≥] 軍事/);
      if (ind > mil) expect(t.magic.label).not.toMatch(/軍事 [>≥] 産業/);
      expect(t.magic.label).not.toContain('≥');
    }
    expect(n).toBeGreaterThan(0);
  });
});

describe('P0-2 辺境伯領の成立理由を保存し、説明と制度の効果に使う', () => {
  it('採用された候補の成立理由が国に保存され、辺境伯領は魔物か遊牧民との境のどちらか（両方）を持つ', () => {
    for (const hh of [h, h2]) for (const pol of hh.polities) {
      if (!pol.kindCandidates.length) continue;
      const ch = pol.kindCandidates.find((c) => c.chosen)!;
      expect(pol.basis).toEqual(ch.basis);
      for (const b of pol.basis!) expect(BASIS_LABEL[b]).toBeDefined();
      if (pol.kind === 'march') expect(pol.basis!.some((b) => b === 'monsters' || b === 'nomadFrontier')).toBe(true);
    }
  });
  it('遊牧民との境だけで生まれた辺境伯領を「魔物と戦う辺境伯領」と書かず、魔物との対立を政体から決めない', () => {
    let n = 0;
    for (const hh of [h, h2]) for (const y of years) for (const p of politiesAt(hh, y)) {
      const pol = hh.polities[p.id];
      if (pol.kind !== 'march' || pol.basis!.includes('monsters')) continue;
      n++;
      const t = nationTraits(hh, p.id, y)!;
      const text = [...t.story, ...t.monsters.chain].join('');
      expect(text).not.toContain('魔物と戦う辺境伯領');
      expect(pol.origin.join('')).not.toMatch(/魔物の脅威/);
      expect(t.monsters.facts.find((f) => f.label.startsWith('政体が魔物の脅威から'))!.value).toBe(0);
    }
    expect(n).toBeGreaterThan(0);
    // 制度の効果の係数は政体ごと（遊牧民との境の辺境伯領は、境の州の砦で防衛の上乗せを得る）
    expect(KIND_EFFECT.march.defense).toBeGreaterThan(0);
  });
});

describe('P0-3 特産の第 3 層は生産代理指数、鉱物はモデル上の豊度と成因候補', () => {
  it('実際の生産・鉱床を断定する語を使わない', () => {
    for (const y of [1500, 3000]) for (const p of politiesAt(h, y)) {
      const sp = specialtiesOf(h, p.id, y);
      for (const it of [...sp.items, ...sp.mana]) {
        const all = it.reasons.map((c) => c.text).join('\n');
        expect(it.output[0].text).toContain('生産代理指数');
        expect(all).not.toMatch(/確認された|計算上ある|可能な成因|主な産地/);
        if (it.category === 'mineral') expect(it.summary).toMatch(/^地球での典型的な成因/);
      }
    }
  });
});

describe('P0-4 年代記の連鎖は生成時に型を決めた原子的な主張', () => {
  it('すべての出来事が型つきの段を持ち、表示の文と一致する。計算値・モデル・架空の対象の段がある', () => {
    const natures = new Set<string>();
    let fictional = 0;
    h.events.forEach((e, k) => {
      expect(e.claims).toBeDefined();
      expect(e.claims!.map((c) => c.text)).toEqual(e.chain);
      const { chain } = eventClaims(h, k);
      for (const c of chain) { natures.add(c.nature); if (c.subject === 'fictional') fictional++; }
      if (e.kind === 'deplete' || e.kind === 'decline') expect(e.subject).toBe('fictional');
    });
    expect([...natures].sort()).toEqual(['computed', 'inference', 'model']);
    expect(fictional).toBeGreaterThan(0);
  });
  it('型は文章の中身では決まらない（同じ文でも、生成した箇所の型をそのまま持つ）', () => {
    expect(stepTexts(['a', { nature: 'computed', subject: 'earth', text: 'b' }])).toEqual(['a', 'b']);
    // 「仮置き」を含む解釈の段があっても、モデルに変えない
    // 同じ出来事に「モデルの仮定」の段が先にあることもあるので、見つけた解釈の段そのものを、年代記の型（eventClaims）でも確かめる
    const isTarget = (c: { nature: string; text: string }) => c.nature === 'inference' && /仮置き|モデル/.test(c.text);
    const k = h.events.findIndex((x) => x.claims!.some(isTarget));
    expect(k).toBeGreaterThanOrEqual(0);
    const j = h.events[k].claims!.findIndex(isTarget);
    expect(eventClaims(h, k).chain[j].nature).toBe('inference');
  });
});

describe('P1-5 AI の根拠検査は対象範囲と時点を照合する', () => {
  const g = getGrid();
  const cell = h.map.provinces[politiesAt(h, 3000).map((p) => h.polities[p.id]).map((p) => p.originProvince)[0]].center;
  const ctx = buildPointContext(h.world, h, cell % g.W, Math.floor(cell / g.W), 3000);
  const with_ = (e: Partial<Evidence>): PointContext => ({ ...ctx, evidence: [...ctx.evidence, { ...ctx.evidence[0], id: 'EX', group: '人の営み', label: '言語', value: 'x', nature: 'computed', subject: 'earth', ...e } as Evidence] });
  const prop = (ev: string[]) => [{ field: 'name' as const, value: 'アルカ', why: '言語から', evidence: ev }];
  it('参照年より後の値・この地点を含まない対象・別の年の状態は根拠にならない', () => {
    const future = with_({ scope: { level: 'culture', target: ctx.anchor.culture ?? 0, year: 3100 } });
    expect(scopeMatches(future, future.evidence.at(-1)!)).toMatch(/より後/);
    expect(checkProposals(future, prop(['EX']))[0].rejected).toMatch(/対象範囲・時点/);
    const other = with_({ scope: { level: 'culture', target: (ctx.anchor.culture ?? 0) + 1, year: 3000 } });
    expect(checkProposals(other, prop(['EX']))[0].rejected).toMatch(/含まない/);
    const past = with_({ scope: { level: 'culture', target: ctx.anchor.culture ?? 0, year: 2000 } });
    expect(checkProposals(past, prop(['EX']))[0].rejected).toMatch(/参照年 3000 年の状態ではない/);
    const ok = with_({ scope: { level: 'culture', target: ctx.anchor.culture ?? 0, year: 3000 } });
    expect(checkProposals(ok, prop(['EX']))[0].rejected).toBeNull();
  });
  it('解釈は計算値の根拠として通らない。出来事の連鎖と計算値は別の根拠', () => {
    const inf = with_({ nature: 'inference', scope: { level: 'culture', target: ctx.anchor.culture ?? 0, year: 3000 } });
    expect(checkProposals(inf, prop(['EX']))[0].rejected).toMatch(/解釈/);
    for (const e of ctx.evidence.filter((x) => x.label.startsWith('この州の出来事:'))) expect(e.nature).toBe('inference');
    for (const e of ctx.evidence.filter((x) => x.label.startsWith('この州の出来事の計算値:'))) expect(e.nature).toBe('computed');
    for (const e of ctx.evidence) expect(scopeMatches(ctx, e)).toBeNull();
  });
  it('人の移動の記録は移動の年の出来事として渡し、参照年の状態と偽らず、根拠として引ける（50 周目の CI 修正）', () => {
    let past = 0;
    for (const y of years) for (let i = 0; i < h.map.provinces.length; i += 10) {
      const c = h.map.provinces[i].center;
      const x = buildPointContext(h.world, h, c % g.W, Math.floor(c / g.W), y);
      for (const e of x.evidence) expect(scopeMatches(x, e)).toBeNull();
      for (const e of x.evidence.filter((q) => q.ref?.startsWith('mig:'))) {
        const r = h.migrations![Number(e.ref!.slice(4))];
        expect(e.scope.year).toBe(r.year);
        expect(e.label).toContain(`${r.year}年`);
        expect(e.group).toBe('因果');
        if (r.year < y) past++;
        const cite = (field: 'industry' | 'religion' | 'ecosystem') => checkProposals(x, [{ field, value: 'x', why: '人の移動から', evidence: [e.id] }])[0].rejected;
        if (e.nature === 'computed') expect(cite('industry')).toBeNull();
        // 使える項目は広げない
        for (const f of ['religion', 'ecosystem'] as const) expect(cite(f)).toMatch(/関係しない/);
      }
    }
    expect(past).toBeGreaterThan(0);
  });
});

describe('P1-6 魔族の形態は設定で選べ、係数の感度を示す。声で話せない種族は声の共通語を持たない', () => {
  afterEach(() => setDemonSettings({ forms: {}, disabled: [] }));
  it('声で話せない種族が接触の主体なら、マナ指数で第六感の言語か身振りになり、声の共通語にはならない', () => {
    for (const hh of [h, h2]) for (let i = 0; i < hh.map.provinces.length; i++) {
      const c = demonContactAt(hh, i);
      if (!c.partners.some((s) => !speciesDef(s).voiced)) continue;
      expect(['manaSense', 'gesture']).toContain(c.register);
      if (c.register === 'manaSense') expect(c.mana).toBeGreaterThanOrEqual(MANA_SENSE_INDEX);
      else expect(c.mana).toBeLessThan(MANA_SENSE_INDEX);
    }
  });
  it('形態を変えると対応規則が変わり、種族を外すと接触の主体から消える', () => {
    const lang = h.cultures.findIndex((_, c) => phonologyOf(h, c).rules.some((r) => r.species === 'avian'));
    if (lang >= 0) {
      setDemonSettings({ forms: { avian: 'humanFace' }, disabled: [] });
      expect(phonologyOf(h, lang).rules.some((r) => r.species === 'avian')).toBe(false);
      setDemonSettings({ forms: {}, disabled: ['avian'] });
      expect(demonContactAt(h, h.cultures[lang].origin).partners).not.toContain('avian');
    }
    setDemonSettings({ forms: { insect: 'spiracle' }, disabled: [] });
    expect(speciesDef('insect').voiced).toBe(true);
  });
  it('係数の感度: 係数を変えると接触の形の割合が単調に変わり、各州の理由に感度が出る', () => {
    const sens = demonSensitivity(h);
    expect(sens.map((x) => x.label)).toEqual(SENSITIVITY_VARIANTS.map((x) => x.label));
    for (const v of sens) expect(Object.values(v.modes).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    const none = (l: string) => sens.find((x) => x.label === l)!.modes.none;
    // 優先度 1a: 係数は魔族の発生の 2 系統（知性化・変異）と補充の上限（旧: 代理値の係数・指数）
    expect(none('知性化の係数 ×2')).toBeLessThanOrEqual(none('既定'));
    expect(none('知性化の係数 ×0.5')).toBeGreaterThanOrEqual(none('既定'));
    expect(none('変異の係数 ×2')).toBeLessThanOrEqual(none('既定'));
    expect(none('変異の係数 ×0.5')).toBeGreaterThanOrEqual(none('既定'));
    expect(none('補充の上限 ×0.5')).toBeGreaterThanOrEqual(none('既定'));
    const i = h.map.provinces.findIndex((_, k) => contactWith(h, k, DEFAULT_PARAMS).mode !== 'none');
    expect(demonContactAt(h, i).reasons.some((c) => c.text.startsWith('係数の感度'))).toBe(true);
  });
});

describe('P1-7 政体候補は 2 段階で、重みの内訳を数値で持つ', () => {
  it('条件を満たす候補だけが重みを持ち、重み = (地理 + 近隣の制度 + 継承) × 草原。確率は重み / 合計', () => {
    for (const pol of h.polities) {
      const c = pol.kindCandidates;
      if (!c.length) continue;
      const total = c.reduce((a, x) => a + (x.weight ?? 0), 0);
      for (const x of c) {
        if (!x.met) { expect(x.weight).toBe(0); expect(x.weights).toBeUndefined(); continue; }
        const w = x.weights!;
        expect(x.weight).toBeCloseTo((w.geo + w.diffusion + w.inherit) * w.steppe, 9);
        expect(x.p).toBeCloseTo(x.weight! / total, 9);
        // 灌漑の王国には制度の項を付けない（王国の伝播・継承を二重に数えない）
        if (x.kind === 'irrigation') { expect(w.diffusion).toBe(0); expect(w.inherit).toBe(0); }
      }
    }
  });
});

describe('P1-8 特産の伝播は参照年までの情報で決まる', () => {
  it('発明の地は発明の年までに人が住んでいた州。参照年より後の栽培化・発明は示さない', () => {
    const settled = provinceSettled(h);
    for (const id of ['silk', 'porcelain']) for (const hz of specialtyHearths(h, id)) expect(settled[hz.province]).toBeLessThanOrEqual(hz.year);
    for (const y of [800, 1500, 2500]) for (const p of politiesAt(h, y)) {
      const sp = specialtiesOf(h, p.id, y);
      for (const it of sp.items) for (const c of it.access) {
        const m = /最も早いのは\S+の州（(\d+) 年）/.exec(c.text);
        if (m) expect(Number(m[1])).toBeLessThanOrEqual(y);
      }
      for (const x of sp.potential) {
        const t = x.why.map((c) => c.text).join('');
        expect(t).not.toMatch(/領内に届くのは/);
        const m = /最も早いのは\S+の州（(\d+) 年）/.exec(t);
        if (m) expect(Number(m[1])).toBeLessThanOrEqual(y);
      }
    }
  });
});
