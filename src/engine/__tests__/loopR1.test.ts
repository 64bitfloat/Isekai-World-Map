// ループ 1（Codex 5/10 の指摘）の回帰テスト
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import {
  SECESSION_ALIEN, SECESSION_FAR, SECESSION_POP, STATE_POP, fact, merchantWater, politiesAt, reviveFact,
  secessionBasis, secessionDistanceText, secessionReasons, secessionRuleText, simulateHistory, toDays, type History,
} from '../history';
import { eventClaims } from '../claims';
import { parseSave } from '../historySession';
import { SPECIALTY_DEFS, provinceAvailableFrom, specialtiesOf, specialtyHearths } from '../specialties';
import { SPECIES_BASE } from '../demons';
import { applyContact, phonologyOf } from '../language';
import { getGrid } from '../sphere';
import { buildPointContext, type Evidence, type PointContext } from '../../ai/context';
import { checkProposals, scopeMatches, unsupportedQuantities } from '../../ai/common';

const h = simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }));
const h2 = simulateHistory(generateWorld({ seed: 'alpha', terrainVersion: 3 }));
const BIG = STATE_POP * SECESSION_POP + 1;

describe('P0-1 独立の分岐と閾値を構造化して保存する', () => {
  it('183/192 日・186/192 日の異民族の州は「到達範囲の 0.8 倍」の分岐で、到達範囲を超えたとは書かない', () => {
    for (const d of [183, 186]) {
      const r = secessionReasons({ distance: d, reach: 192, alien: true, pop: BIG, rebel: false });
      expect(r).toEqual(['identityDistance']);
      const b = secessionBasis(r, d, 192);
      expect(b.threshold).toBeCloseTo(192 * SECESSION_ALIEN, 9);
      const t = secessionDistanceText(b);
      // ループ 4: 倍率は規則の段（secessionRuleText）に書き、計算値の段は閾値の計算値（丸める前の到達範囲 × 倍率）を書く
      expect(t).toContain('民族も信仰も違う州の基準 153.60 日');
      expect(secessionRuleText(b)).toContain(`${SECESSION_ALIEN} 倍`);
      expect(t).toContain('到達範囲そのものは超えていない');
      expect(t).not.toMatch(/到達範囲（約|到達範囲を超え/);
      // 同じ距離でも民族・信仰が同じなら候補にならない
      expect(secessionReasons({ distance: d, reach: 192, alien: false, pop: BIG, rebel: false })).toEqual([]);
    }
  });
  it('閾値ちょうどは超えていない（距離・異民族の距離・人口の境界）', () => {
    const reach = 192;
    expect(secessionReasons({ distance: reach * SECESSION_FAR, reach, alien: false, pop: BIG, rebel: false })).toEqual([]);
    expect(secessionReasons({ distance: reach * SECESSION_FAR + 1e-6, reach, alien: false, pop: BIG, rebel: false })).toEqual(['distance']);
    expect(secessionReasons({ distance: reach * SECESSION_ALIEN, reach, alien: true, pop: BIG, rebel: false })).toEqual([]);
    expect(secessionReasons({ distance: reach * SECESSION_ALIEN + 1e-6, reach, alien: true, pop: BIG, rebel: false })).toEqual(['identityDistance']);
    expect(secessionReasons({ distance: 1000, reach, alien: true, pop: STATE_POP * SECESSION_POP, rebel: false })).toEqual([]);
    // 遠すぎて異民族でもある州: 分岐はすべて残り、文は遠すぎる州の基準から作る
    const both = secessionReasons({ distance: 400, reach, alien: true, pop: BIG, rebel: false });
    expect(both).toEqual(['distance', 'identityDistance']);
    expect(secessionDistanceText(secessionBasis(both, 400, reach))).toContain('遠すぎる州の基準');
    expect(secessionRuleText(secessionBasis(both, 400, reach))).toContain(`${SECESSION_FAR} 倍`);
    // 反乱の分岐は距離を使わない
    const reb = secessionBasis(['conqueredRebellion'], 50, reach, 120);
    expect(reb.threshold).toBeNull();
    expect(reb.yearsSinceConquest).toBe(120);
    expect(secessionDistanceText(reb)).toContain('反乱の条件には距離を使わない');
  });
  it('到達不能（∞）は明示の値で保存し、読み直しても欠損（null）と区別する', () => {
    expect(toDays(undefined)).toBe('unreachable');
    expect(toDays(Infinity)).toBe('unreachable');
    const r = secessionReasons({ distance: undefined, reach: 192, alien: false, pop: BIG, rebel: false });
    expect(r).toEqual(['distance']);
    const b = secessionBasis(r, undefined, 192);
    expect(JSON.parse(JSON.stringify(b)).distance).toBe('unreachable');
    expect(secessionDistanceText(b)).toContain('到達不能');
    const f = fact('首都からの距離', Infinity, '> 307.2', true, '日');
    const back = JSON.parse(JSON.stringify(f));
    expect(back.value).toBeNull();
    expect(reviveFact(back).value).toBe(Infinity);
    const missing = JSON.parse(JSON.stringify(fact('欠損', NaN)));
    expect(missing.infinite).toBeUndefined();
    expect(reviveFact(missing).value).toBeNull();
    const save = parseSave(JSON.parse(JSON.stringify({ version: 2, engine: 7, rng: 3, phase1: { params: { seed: 's' }, ops: [] }, year: 0, pending: null, policy: {}, choices: [{ id: 'x', year: 0, title: '', polities: [], options: [], selected: [], mode: 'random', result: '', facts: [f] }] })));
    expect(save!.choices[0].facts[0].value).toBe(Infinity);
  });
  it('歴史の独立の出来事は分岐と閾値を持ち、facts と年代記の文がそれと一致する', () => {
    let n = 0;
    for (const hh of [h, h2]) for (const e of hh.events) {
      if (e.kind !== 'secession' || !e.secession) continue;
      n++;
      const b = e.secession;
      expect(b.reasons).toContain(b.reason);
      if (b.reason !== 'conqueredRebellion') {
        expect(b.threshold).toBeCloseTo(b.reach * (b.reason === 'distance' ? SECESSION_FAR : SECESSION_ALIEN), 6);
        if (b.distance !== 'unreachable') expect(b.distance).toBeGreaterThan(b.threshold!);
        expect(e.chain.join('\n')).toContain(secessionDistanceText(b));
      }
      if (b.reason === 'identityDistance') expect(e.chain.join('\n')).toContain(`${SECESSION_ALIEN} 倍`);
    }
    expect(n).toBeGreaterThan(0);
  });
});

describe('P0-2・P0-3 成立の説明は成立理由に合い、計算値・モデル・解釈を分ける', () => {
  it('聖都だけの教国にマナの泉を書かない。内陸の共和国・遊牧民との境の辺境伯領は計算していない部分を明記する', () => {
    for (const hh of [h, h2]) for (const pol of hh.polities) {
      if (!pol.basis) continue;
      const text = pol.origin.join('\n');
      if (pol.kind === 'theocracy' && !pol.basis.includes('sanctuary')) expect(text).not.toMatch(/マナの泉/);
      if (pol.kind === 'merchant' && pol.basis.includes('inlandHub')) expect(text).toMatch(/可航性・積み替え・通行税.*計算していない/);
      if (pol.kind === 'march' && pol.basis.includes('nomadFrontier') && !pol.basis.includes('monsters')) expect(text).toMatch(/計算していない/);
    }
  });
  it('内陸の水運で成立した共和国だけが、川・湖の州でも交易の上乗せを得る', () => {
    const inland = { coastal: false, riverMouth: false, lakeCells: [] as number[] };
    expect(merchantWater('merchant', ['inlandHub'], inland, true)).toBe(true);
    expect(merchantWater('merchant', ['inlandHub'], { ...inland, lakeCells: [1] }, false)).toBe(true);
    expect(merchantWater('merchant', ['inlandHub'], inland, false)).toBe(false);
    expect(merchantWater('merchant', ['port'], inland, true)).toBe(false);
    expect(merchantWater('kingdom', ['inlandHub'], inland, true)).toBe(false);
    expect(merchantWater('kingdom', undefined, { ...inland, coastal: true }, false)).toBe(true);
  });
  it('講和の併合の「抗戦を続けられない」は解釈で、計算値として書かない', () => {
    for (const hh of [h, h2]) for (const e of hh.events) {
      for (const c of e.claims ?? []) if (/抗戦/.test(c.text)) expect(c.nature).not.toBe('computed');
    }
  });
});

describe('P1-4 計算値に一意の ID、年代記の計算値の段に依存する根拠 ID', () => {
  it('依存の欠けはなく、計算値の段の deps はすべてその出来事の facts の ID', () => {
    for (const hh of [h, h2]) {
      expect(hh.diag.missingDeps).toBe(0);
      const seen = new Set<string>();
      hh.events.forEach((e, k) => {
        const { facts } = eventClaims(hh, k);
        const ids = new Set(facts.map((f) => f.ref!.id));
        expect(ids.size).toBe(facts.length);
        for (const id of ids) { expect(seen.has(id)).toBe(false); seen.add(id); }
        for (const f of facts) { expect(f.ref!.target).toBeTruthy(); expect(f.ref!.year).toBe(f.fact.year ?? e.year); }
        for (const c of e.claims ?? []) {
          if (c.nature !== 'computed') continue;
          expect(c.deps?.length ?? 0).toBeGreaterThan(0);
          for (const d of c.deps!) expect(ids.has(d)).toBe(true);
        }
      });
    }
  });
  it('特産の環境適性は要因ごとに別の ID（気温・降水・土壌）で、一次生産は地球の量', () => {
    let n = 0;
    for (const p of politiesAt(h, 3000)) {
      const sp = specialtiesOf(h, p.id, 3000);
      for (const it of [...sp.items, ...sp.mana]) {
        const ids = it.env.map((c) => c.ref?.id).filter(Boolean);
        expect(new Set(ids).size).toBe(ids.length);
        const score = it.env.find((c) => c.ref?.id.endsWith('/env/score'))!;
        for (const d of score.deps!) expect(ids).toContain(d);
        for (const c of it.env) if (/純一次生産/.test(c.text)) expect(c.subject).toBe('earth');
        n++;
      }
    }
    expect(n).toBeGreaterThan(0);
  });
});

describe('P1-5 AI の根拠検査', () => {
  const g = getGrid();
  const cell = h.map.provinces[h.polities[politiesAt(h, 3000)[0].id].originProvince].center;
  const ctx = buildPointContext(h.world, h, cell % g.W, Math.floor(cell / g.W), 3000);
  const base = (id: string, e: Partial<Evidence>): Evidence => ({ ...ctx.evidence[0], id, group: '人の営み', label: '言語', value: 'x', nature: 'computed', subject: 'earth', ...e } as Evidence);
  const withEv = (...es: Evidence[]): PointContext => ({ ...ctx, evidence: [...ctx.evidence, ...es] });
  const prop = (ev: string[], why = '言語から') => [{ field: 'name' as const, value: 'アルカ', why, evidence: ev }];
  const cul = ctx.anchor.culture ?? 0;

  it('正しい根拠に将来・範囲外の根拠を 1 件でも混ぜた提案は採用しない', () => {
    const c = withEv(base('OK', { scope: { level: 'culture', target: cul, year: 3000 } }), base('FUT', { scope: { level: 'culture', target: cul, year: 3100 } }), base('OUT', { scope: { level: 'culture', target: cul + 1, year: 3000 } }));
    expect(checkProposals(c, prop(['OK']))[0].rejected).toBeNull();
    expect(checkProposals(c, prop(['OK', 'FUT']))[0].rejected).toMatch(/1 件でも/);
    expect(checkProposals(c, prop(['OK', 'OUT']))[0].rejected).toMatch(/1 件でも/);
  });
  it('過去の支配国はその年のスナップショットで照合する（含んでいた国は通り、含まなかった国は通らない）', () => {
    const past = ctx.evidence.filter((e) => e.label.startsWith('過去にこの地点を支配した国'));
    for (const e of past) {
      expect(scopeMatches(ctx, e)).toBeNull();
      expect(ctx.anchorAt[e.scope.year!].polity).toBe(e.scope.target);
    }
    const years = Object.keys(ctx.anchorAt).map(Number);
    if (years.length) {
      const y = years[0];
      const wrong = h.polities.find((p) => p.id !== ctx.anchorAt[y].polity && p.id !== ctx.anchor.polity)!.id;
      const e = base('PAST', { group: '因果', label: '過去にこの地点を支配した国: x', scope: { level: 'polity', target: wrong, year: y } });
      expect(scopeMatches(withEv(e), e)).toMatch(/含まない/);
    }
  });
  it('説明の数値は引用した根拠の値と照合する。項目に関係しない引用は除外する', () => {
    const t = base('T', { group: '気候', label: '年平均気温', value: '12.3 °C' });
    expect(unsupportedQuantities('年平均気温 35 °C の土地', [t])).toEqual(['35 °C']);
    expect(unsupportedQuantities('年平均気温 約 12 °C の土地', [t])).toEqual([]);
    const c = withEv(base('OK', { scope: { level: 'culture', target: cul, year: 3000 } }), { ...t, scope: { level: 'cell', target: ctx.cell, year: 3000 } });
    const r = checkProposals(c, prop(['OK', 'T']))[0];
    expect(r.rejected).toBeNull();
    expect(r.excluded).toEqual(['T']);
    expect(checkProposals(c, prop(['OK'], '人口 5,000 人/km² の言語'))[0].rejected).toMatch(/数値/);
  });
  it('出来事の計算値は 1 件ずつ別の根拠（ID つき）', () => {
    const ev = ctx.evidence.filter((e) => e.label.startsWith('この州の出来事の計算値:'));
    for (const e of ev) expect(e.ref).toMatch(/^ev:\d+\/f\d+$/);
    expect(new Set(ev.map((e) => e.ref)).size).toBe(ev.length);
  });
});

describe('P1-6 特産の文は計算に合わせる', () => {
  it('小麦の生育期の月数は要約と判定で同じ。真珠・イワシ・牡蠣は計算していない要因を断定しない', () => {
    const wheat = SPECIALTY_DEFS.find((d) => d.id === 'wheat') as unknown as { summary: string };
    expect(wheat.summary).toContain('5 か月以上');
    const defs = SPECIALTY_DEFS as unknown as { id: string; summary: string }[];
    for (const id of ['pearl', 'sardine', 'oyster']) {
      const d = defs.find((x) => x.id === id);
      if (d) expect(d.summary).toMatch(/計算していない|代用|代理/);
    }
  });
});

describe('P1-7 魔族の発声', () => {
  it('軟口蓋が閉じない種族は破裂音が鼻音になり（m → b ではない）、くちばしの音は近似の印つき', () => {
    for (const def of SPECIES_BASE) {
      for (const f of def.forms) {
        if (f.id === 'openVelum') {
          for (const r of f.rules) expect(['m', 'n', 'ŋ']).toContain(r.to);
          expect(f.rules.some((r) => r.from === 'm' && r.to === 'b')).toBe(false);
        }
        for (const r of f.rules) if (r.to === 'ǃ') expect(r.approx).toBe(true);
      }
    }
  });
  it('接触の規則は相手の並び順に依らない', () => {
    for (const c of h.cultures.slice(0, 80)) {
      const ph = phonologyOf(h, c.id);
      if (!ph.contact || ph.contact.partners.length < 2) continue;
      const base = { ...ph, rules: [], contact: null };
      const a = applyContact(base, ph.contact);
      const b = applyContact(base, { ...ph.contact, partners: [...ph.contact.partners].reverse(), species: [...ph.contact.species].reverse() });
      expect(b.rules).toEqual(a.rules);
      expect(b.consonants).toEqual(a.consonants);
    }
  });
});

describe('P1-8 参照年より後の定住・民族を変えても、参照年までの起源・利用可能性・表示は変わらない', () => {
  it('反実仮想: 1500 年より後のスナップショットの民族を書き換える', () => {
    const Y = 1500;
    const alt: History = {
      ...h,
      snapshots: h.snapshots.map((s) => (s.year <= Y ? s : { ...s, culture: Int16Array.from(s.culture, (c) => (c >= 0 ? (c + 1) % h.cultures.length : 0)) })),
    };
    for (const d of SPECIALTY_DEFS) {
      const a = provinceAvailableFrom(h, d.id), b = provinceAvailableFrom(alt, d.id);
      for (let i = 0; i < a.length; i++) {
        if (a[i] <= Y) expect(b[i]).toBe(a[i]);
        else expect(b[i]).toBeGreaterThan(Y);
      }
      expect(specialtyHearths(alt, d.id).filter((x) => x.year <= Y)).toEqual(specialtyHearths(h, d.id).filter((x) => x.year <= Y));
    }
    for (const p of politiesAt(h, Y)) expect(specialtiesOf(alt, p.id, Y)).toEqual(specialtiesOf(h, p.id, Y));
  });
});
