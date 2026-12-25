// 国の設定のもっともらしさ（矛盾の解消・分類の是正・説明文・特産物・言語）
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { politiesAt, simulateHistory, snapshotAt } from '../history';
import { nationTraits } from '../nationTraits';
import { formatFact, formatValue } from '../factFormat';
import { provinceEnv, provinceSuitability, specialtiesOf } from '../specialties';
import { languageOf, lineageOf } from '../language';
import { overlayKeys } from '../../renderer/politicalRenderer';

const h = simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }));
const h2 = simulateHistory(generateWorld({ seed: 'alpha', terrainVersion: 3 }));

describe('1. 矛盾の解消', () => {
  it('戦争の後の併合は「戦わずに」と書かず、同じ年の同じ 2 国の戦争（攻撃側の勝利）を伴う', () => {
    for (const x of [h, h2]) {
      for (const e of x.events.filter((e) => e.kind === 'annex' && e.title.includes('講和'))) {
        expect(e.chain.join('')).not.toContain('戦わずに');
        expect(x.events.some((w) => w.kind === 'war' && w.year === e.year && w.success && w.polities[0] === e.polities[0] && w.polities[1] === e.polities[1])).toBe(true);
      }
      for (const e of x.events) expect(e.chain.join('')).not.toContain('戦わずに全土');
    }
  });

  it('独立の条件の ✓ は値が閾値を満たすときだけ付く（距離の条件）', () => {
    let n = 0;
    for (const x of [h, h2]) {
      for (const e of x.events.filter((e) => e.kind === 'secession')) {
        for (const f of e.facts!.filter((f) => f.label.startsWith('首都からの距離'))) {
          const th = Number(/> ([\d.]+)/.exec(f.test!)![1]);
          expect(f.met).toBe(f.value > th);
          n++;
        }
        // 候補になった理由（遠い・異民族で遠い・征服地の反乱）の少なくとも 1 つが ✓
        const ok = e.facts!.some((f) => f.label.startsWith('首都からの距離') && f.met) || e.facts!.some((f) => f.label.startsWith('力で奪われてからの年数') && f.met);
        expect(ok).toBe(true);
      }
    }
    expect(n).toBeGreaterThan(5);
  });

  it('表示する値は、閾値との大小が表示からも読み取れる桁で出す', () => {
    expect(formatValue(0.296, [0.3])).toBe('0.296');
    expect(formatValue(0.3004, [0.3])).toBe('0.3004');
    expect(formatValue(0.42, [0.3])).toBe('0.42');
    expect(formatFact({ label: 'x', value: 1.4996, test: '≥ 1.5' })).toBe('1.4996');
    // すべての出来事の facts で、表示値と閾値の大小が実値と一致する
    for (const e of h.events.slice(0, 3000)) for (const f of e.facts ?? []) {
      const th = /^[≥>≤<] (-?[\d.]+)$/.exec(f.test ?? '');
      if (!th || !Number.isFinite(f.value)) continue;
      const t = Number(th[1]);
      const shown = Number(formatFact(f).replace(/,/g, ''));
      expect(Math.sign(shown - t)).toBe(Math.sign(f.value - t));
    }
  });
});

describe('2. 分類の是正', () => {
  const all = [600, 1500, 3000].flatMap((y) => politiesAt(h, y).map((p) => nationTraits(h, p.id, y)!).filter(Boolean));
  it('主要産業は特化係数（同じ尺度）で決まり、鉱業は採掘量の特化による', () => {
    for (const t of all) {
      const lq = t.industry.facts.filter((f) => f.label.startsWith('特化係数'));
      expect(lq.length).toBe(6);
      const top = lq.reduce((m, f) => (f.value > m.value ? f : m), lq[0]);
      if (t.industry.kind === 'mining') expect(top.label).toContain('鉱業');
      if (top.value < 1.5) expect(t.industry.kind).toBe(t.food.kind);
    }
  });
  it('魔法の分類は実際の充足率による（配分の方針は分類に使わない）', () => {
    for (const t of all) {
      const d = t.magic.facts.find((f) => f.label.startsWith('実際の充足率の差'))!;
      if (t.magic.kind === 'military') expect(d.value).toBeGreaterThan(0.1);
      if (t.magic.kind === 'industry') expect(d.value).toBeLessThan(-0.1);
      if (t.magic.kind === 'balanced') expect(Math.abs(d.value)).toBeLessThanOrEqual(0.1);
      // 不等号は実際の充足率の大小と一致する（軍事が高いのに「産業 > 軍事」と書かない）
      if (t.magic.label.includes('産業 > 軍事')) expect(d.value).toBeLessThan(0);
      if (t.magic.label.includes('軍事 > 産業')) expect(d.value).toBeGreaterThan(0);
    }
  });
  it('分類の偏りが小さい（気風・隣国関係）', () => {
    const share = (f: (t: (typeof all)[number]) => boolean) => all.filter(f).length / all.length;
    expect(share((t) => t.outlook.kind === 'innovative')).toBeGreaterThan(0.15);
    expect(share((t) => t.outlook.kind === 'conservative')).toBeGreaterThan(0.15);
    const tones = all.flatMap((t) => t.neighbors.list.map((n) => n.tone));
    expect(tones.filter((x) => x === 'friendly').length / tones.length).toBeLessThan(0.5);
  });
  it('聖戦の教義は異教徒との戦争の後に育ち、宗教の種類だけでは決まらない', () => {
    for (const r of h.religions) {
      if (r.militant == null) continue;
      expect(r.militant).toBeGreaterThan(r.founded);
      expect(h.events.some((e) => e.kind === 'religion' && e.year === r.militant && e.title.startsWith(r.name))).toBe(true);
    }
  });
});

describe('3. 説明文', () => {
  it('同じ水系の動機は死活問題と断定せず、民族の動機は引き留めの難しさを断定しない', () => {
    for (const e of [...h.events, ...h2.events]) {
      const t = [...e.chain, ...(e.evidence ?? []).flatMap(() => [])].join('');
      expect(t).not.toContain('死活問題');
      expect(t).not.toContain('引き留めるのは難しい');
    }
  });
  it('国教化は、国家の選択（多数派の信仰に合わせる）と首都の改宗を分けて書く', () => {
    const cv = [...h.events, ...h2.events].filter((e) => e.kind === 'convert');
    expect(cv.some((e) => e.title.includes('国教に定める'))).toBe(true);
    expect(cv.some((e) => e.title.includes('首都が'))).toBe(true);
    for (const e of cv) {
      if (e.title.includes('国教に定める')) expect(e.facts![0].value).toBeGreaterThanOrEqual(0.5);
      else expect(e.chain.join('')).toContain('国家の政策による国教化かは計算していない');
    }
  });
  it('説明文の主張は、性質（計算値・モデル・解釈・設定）と対象の由来（地球・架空）の 2 軸で分かれる', () => {
    const t = nationTraits(h, politiesAt(h, 2000)[0].id, 2000)!;
    const cs = t.claims.flat();
    for (const c of cs) {
      expect(['computed', 'model', 'inference', 'premise']).toContain(c.nature);
      expect(['earth', 'fictional']).toContain(c.subject);
    }
    expect(cs.some((c) => c.nature === 'computed' && c.subject === 'earth')).toBe(true);
    expect(cs.some((c) => c.nature === 'computed' && c.subject === 'fictional')).toBe(true);
  });
});

describe('4. 特産物', () => {
  const n = h.map.provinces.length;
  it('作物の適性は地球の生育範囲に従う（米は最暖月 18°C 以上、オリーブは最寒月 −7°C 超、海産物は海に面した州だけ）', () => {
    const rice = provinceSuitability(h, 'rice'), olive = provinceSuitability(h, 'olive'), cod = provinceSuitability(h, 'cod');
    for (let i = 0; i < n; i++) {
      const e = provinceEnv(h, i);
      if (rice[i] > 0) expect(e.Tw).toBeGreaterThan(18);
      if (olive[i] > 0) expect(e.Tc).toBeGreaterThan(-7);
      if (cod[i] > 0) expect(e.hasSea).toBe(true);
    }
  });
  it('国ごとに特産があり、理由（値と範囲）を持ち、マナ由来は分けて持つ', () => {
    const list = politiesAt(h, 2500);
    let withItems = 0;
    const ids = new Set<string>();
    for (const p of list) {
      const sp = specialtiesOf(h, p.id, 2500);
      if (sp.items.length) withItems++;
      for (const x of sp.items) {
        ids.add(x.id);
        expect(x.basis).toBe('earth');
        expect(x.reasons.length).toBeGreaterThan(1);
        expect(x.production.lq).toBeGreaterThanOrEqual(1.5);
      }
      for (const x of sp.mana) expect(x.basis).toBe('mana');
    }
    expect(withItems / list.length).toBeGreaterThan(0.7);
    expect(ids.size).toBeGreaterThan(10);
  });
});

describe('5. 言語', () => {
  it('系譜は祖（親のない民族）から自分まで続き、語族は祖と同じ', () => {
    for (const c of h.cultures) {
      const L = lineageOf(h, c.id);
      expect(L[L.length - 1]).toBe(c.id);
      expect(h.cultures[L[0]].parent).toBe(-1);
      for (const x of L) expect(h.cultures[x].family).toBe(c.family);
      expect(languageOf(h, c.id)!.familyName).toMatch(/語族$/);
    }
  });
  it('語族で塗ると、同じ語族の民族の州は同じ色になる', () => {
    const s = snapshotAt(h, 2000);
    const { key } = overlayKeys(h, 2000, 'family');
    for (let i = 0; i < s.culture.length; i++) if (s.culture[i] >= 0) expect(key[i]).toBe(h.cultures[s.culture[i]].family);
  });
});
