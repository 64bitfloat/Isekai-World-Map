// Codex 厳密レビュー（4/10）: 魔族の発声の種族差・主張の 2 軸・分類の名前・特産の 3 層
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { politiesAt, simulateHistory, snapshotAt } from '../history';
import { nationTraits } from '../nationTraits';
import { applyContact, LABIAL, phonologyOf, type Phonology } from '../language';
import { COEXIST_SHARE, demonContactAt, MERGE_SHARE, speciesDef, type DemonContact, type SpeciesId } from '../demons';
import { eventClaims } from '../claims';
import { DEPOSIT_THRESHOLD } from '../resources';
import { provinceAvailableFrom, provinceEnv, provinceSuitability, specialtiesOf, specialtyHearth } from '../specialties';

const h = simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }));
const h2 = simulateHistory(generateWorld({ seed: 'alpha', terrainVersion: 3 }));
// 次の作業 6 周目: 地形モデル 3 の調整後の isekai・alpha には合流した音の事例がなくなった（空振りさせないため、事例のある beta を足した）
const h3 = simulateHistory(generateWorld({ seed: 'beta', terrainVersion: 3 }));

const base: Phonology = {
  consonants: ['p', 'b', 'm', 'w', 'f', 'v', 't', 'd', 'n', 'k', 'g', 'ŋ', 's', 'l', 'j', 'h'], vowels: ['i', 'e', 'a', 'o', 'u'],
  syllable: 'CVC', contact: null, rules: [], manaSense: false, changes: [], reasons: [],
};
const dc = (mode: DemonContact['mode'], demonShare: number, species: SpeciesId[], register: DemonContact['register'] = 'spoken'): DemonContact => ({
  mode, demonShare, species: species.map((id) => ({ id, share: 1 / species.length })), partners: species,
  density: 0.8, aggression: 0, mana: 1, sanctuary: 0, register, settings: [], reasons: [],
});
const has = (ph: Phonology, s: string) => ph.consonants.includes(s) || ph.vowels.includes(s);

describe('1. 魔族の発声は種族ごとに違い、話者構成で変わり方が決まる', () => {
  it('くちばしの種族（翼人）と共住し、話者の大きな割合を占めると、唇音と円唇母音が合流する（吸着音などに置き換わる）', () => {
    const ph = applyContact(base, dc('coexist', 0.3, ['avian']));
    for (const s of ['p', 'b', 'm', 'w', 'f', 'v', 'u', 'o']) expect(has(ph, s)).toBe(false);
    for (const s of ['ǃ', 'ŋ', 'ɰ', 'ɯ', 'ɤ']) expect(has(ph, s)).toBe(true);
    expect(ph.syllable).toBe('CVC'); // 音節を CV に固定しない
    expect(ph.rules.every((r) => r.merged && r.species === 'avian')).toBe(true);
  });
  it('唇音を出せる種族（獣人）との共住では唇音を消さず、出せない音（f v）だけが対応する', () => {
    const ph = applyContact(base, dc('coexist', 0.3, ['beast']));
    for (const s of ['p', 'b', 'm', 'w', 'u', 'o']) expect(has(ph, s)).toBe(true);
    expect(has(ph, 'f')).toBe(false);
    expect(ph.rules.map((r) => r.from).sort()).toEqual(['f', 'v']);
  });
  it('鬼人（人に近い発声）だけとの接触では音は変わらない', () => {
    const ph = applyContact(base, dc('coexist', 0.4, ['ogre']));
    expect(ph.consonants).toEqual(base.consonants);
    expect(ph.rules).toHaveLength(0);
  });
  it('交易だけの接触や少数の魔族では、音を消さず、対応規則（同じ音素の別の発音）として記録する', () => {
    const ph = applyContact(base, dc('trade', 0.08, ['avian'], 'jargon'));
    expect(ph.consonants).toEqual(base.consonants);
    expect(ph.rules.length).toBeGreaterThan(0);
    expect(ph.rules.every((r) => !r.merged)).toBe(true);
    expect(ph.rules.find((r) => r.from === 'p')!.to).toBe('ǃ');
  });
  it('第六感の言語が共通語の土地では、声の言語の合流は起きない', () => {
    const ph = applyContact(base, dc('coexist', 0.4, ['insect', 'avian'], 'manaSense'));
    expect(ph.manaSense).toBe(true);
    expect(ph.consonants).toEqual(base.consonants);
  });
  it('実際の世界でも、合流した音は接触の主体の種族が出せない音で、その種族が話者の閾値以上を占め、共通語が声の言語', () => {
    let n = 0;
    for (const x of [h, h2, h3]) for (const c of x.cultures) {
      const ph = phonologyOf(x, c.id);
      for (const r of ph.rules) {
        expect(ph.contact!.partners).toContain(r.species);
        expect(speciesDef(r.species).rules.some((q) => q.from === r.from && q.to === r.to)).toBe(true);
        if (r.merged) {
          n++;
          const share = ph.contact!.demonShare * ph.contact!.species.find((s) => s.id === r.species)!.share;
          expect(share).toBeGreaterThanOrEqual(MERGE_SHARE);
          expect(ph.contact!.register).toBe('spoken');
        }
      }
      // 接触がない・敵対の故地で、親から受け継いだ合流もなければ、唇音を失うのは音変化（まれな音の脱落）だけ
      if (!ph.contact && !(ph.inherited ?? []).length) expect(ph.rules).toHaveLength(0);
    }
    expect(n).toBeGreaterThan(0);
  });
  it('州ごとの接触の形は話者構成で決まり、共住は一部の地域だけ', () => {
    const P = h.map.provinces.length;
    const modes = Array.from({ length: P }, (_, i) => demonContactAt(h, i));
    const share = (m: string) => modes.filter((d) => d.mode === m).length / P;
    expect(share('none')).toBeGreaterThan(0.3);
    expect(share('coexist')).toBeLessThan(0.3);
    for (const d of modes) {
      if (d.mode === 'coexist') expect(d.demonShare).toBeGreaterThanOrEqual(COEXIST_SHARE);
      if (d.mode === 'none' || d.mode === 'hostile') expect(d.partners).toHaveLength(0);
      if (d.register === 'manaSense') expect(d.mana).toBeGreaterThanOrEqual(3);
    }
  });
  it('唇音の記号表は p b m f v w と円唇母音', () => {
    for (const s of ['p', 'b', 'm', 'f', 'v', 'w', 'u', 'o']) expect(LABIAL.has(s)).toBe(true);
  });
});

describe('2. 主張の 2 軸と根拠 ID', () => {
  it('国の特色の主張は根拠 ID（国・年・材料）と結ぶ', () => {
    const p = politiesAt(h, 2000)[0].id;
    const t = nationTraits(h, p, 2000)!;
    const refs = t.claims.flat().filter((c) => c.ref);
    expect(refs.length).toBeGreaterThan(2);
    for (const c of refs) {
      expect(c.ref!.id).toMatch(new RegExp(`^trait:${p}@2000/`));
      expect(c.ref!.target).toBe(`polity:${p}`);
      expect(c.ref!.year).toBe(2000);
    }
  });
  it('年代記の主張: 計算値は facts（式つき）、連鎖の段は生成時に型を決めた主張。ID は出来事ごとに一意で、年と対象を持つ', () => {
    const ids = new Set<string>();
    for (let k = 0; k < h.events.length; k += 7) {
      const e = h.events[k];
      const { chain, facts } = eventClaims(h, k);
      expect(chain).toHaveLength(e.chain.length);
      // 型は生成時に決めたもの（HistEvent.claims）をそのまま使う
      expect(e.claims).toHaveLength(e.chain.length);
      chain.forEach((c, j) => { expect(c.nature).toBe(e.claims![j].nature); expect(c.subject).toBe(e.claims![j].subject); expect(c.text).toBe(e.chain[j]); });
      for (const c of chain) expect(['computed', 'inference', 'model']).toContain(c.nature);
      for (const f of facts) {
        expect(f.nature).toBe('computed');
        // 比較の条件は test、導出の式は formula（ラウンド 1 で分けた）
        expect(f.ref!.test).toBe(f.fact.test);
        expect(f.ref!.formula).toBe(f.fact.formula);
      }
      for (const c of [...chain, ...facts]) {
        expect(ids.has(c.ref!.id)).toBe(false);
        ids.add(c.ref!.id);
      }
      for (const c of chain) expect(c.ref!.year).toBe(e.year);
      // 計算値の時点は観測年（ループ 6: 最盛期の値などは記録年より前）。記録年は出来事の年
      for (const f of facts) {
        expect(f.ref!.year).toBe(f.fact.year ?? e.year);
        expect(f.ref!.year).toBeLessThanOrEqual(e.year);
        expect(f.fact.recordedYear).toBe(e.year);
      }
    }
    // 架空の対象（マナ・魔石・魔物）の計算値は、性質 = 計算値・対象 = 架空
    const mana = h.events.findIndex((e) => (e.facts ?? []).some((f) => /マナ|魔石/.test(f.label)));
    if (mana >= 0) expect(eventClaims(h, mana).facts.some((f) => f.subject === 'fictional' && f.nature === 'computed')).toBe(true);
  });
});

describe('3. 分類の名前は測った量に合わせる', () => {
  it('特化係数による分類は「特化部門」、魔法は充足率の大小で呼ぶ', () => {
    for (const y of [1500, 3000]) for (const p of politiesAt(h, y)) {
      const t = nationTraits(h, p.id, y)!;
      for (const f of t.industry.facts.filter((f) => f.label.startsWith('特化係数'))) expect(f.test).toContain('特化部門');
      expect(t.industry.label).not.toContain('主要産業');
      expect(t.magic.label).not.toMatch(/産業中心|軍事中心/);
      if (t.magic.kind === 'military') expect(t.magic.label).toContain('軍事 > 産業');
    }
  });
});

describe('4. 特産: 環境適性・利用可能性・生産の実績を分ける', () => {
  it('絹・陶磁器は発明の年より前にはどこでも利用できず、届いていない州では生産されない', () => {
    for (const x of [h, h2]) {
      const silk = provinceAvailableFrom(x, 'silk'), por = provinceAvailableFrom(x, 'porcelain');
      for (let i = 0; i < silk.length; i++) {
        expect(silk[i]).toBeGreaterThanOrEqual(800);
        expect(por[i]).toBeGreaterThanOrEqual(2000);
      }
      for (const y of [1000, 2000, 3000]) for (const p of politiesAt(x, y)) {
        const sp = specialtiesOf(x, p.id, y);
        for (const it of sp.items) {
          expect(it.available.since).toBeLessThanOrEqual(snapshotAt(x, y).year);
          for (const i of it.provinces) expect(provinceAvailableFrom(x, it.id)[i]).toBeLessThanOrEqual(snapshotAt(x, y).year);
          expect(it.env.length).toBeGreaterThan(0);
          expect(it.access.length).toBeGreaterThan(0);
          expect(it.output.length).toBeGreaterThan(0);
        }
        if (y < 800) expect(sp.items.some((it) => it.id === 'silk')).toBe(false);
        if (y < 2000) expect(sp.items.some((it) => it.id === 'porcelain')).toBe(false);
      }
    }
  });
  it('作物は栽培化の地から伝わり、栽培化の地は環境の合う州', () => {
    for (const id of ['rice', 'wheat', 'olive']) {
      const hz = specialtyHearth(h, id);
      if (hz.province < 0) continue;
      expect(provinceSuitability(h, id)[hz.province]).toBeGreaterThanOrEqual(0.5);
      const av = provinceAvailableFrom(h, id);
      expect(av[hz.province]).toBeLessThanOrEqual(hz.year + 1e-6);
      for (let i = 0; i < av.length; i++) expect(av[i]).toBeGreaterThanOrEqual(hz.year - 1e-6);
    }
  });
  it('季節の要因: 米は 20°C 以上の月が 3 か月以上、柑橘は凍る月がない州でだけ適性がある', () => {
    const rice = provinceSuitability(h, 'rice'), citrus = provinceSuitability(h, 'citrus');
    for (let i = 0; i < rice.length; i++) {
      const e = provinceEnv(h, i);
      if (rice[i] > 0) expect(e.grow20).toBeGreaterThanOrEqual(3);
      if (citrus[i] > 0) expect(e.frostMonths).toBeLessThanOrEqual(1);
      expect(e.Psummer + e.Pwinter).toBeCloseTo(e.P, 3);
    }
  });
  it('乾いた夏は計算値で示し、要約で断定しない', () => {
    for (const p of politiesAt(h, 2500)) for (const it of specialtiesOf(h, p.id, 2500).items) {
      expect(it.summary).not.toMatch(/雨が少ないので|乾いた夏(?!.*条件)/);
      if (it.id === 'onion' || it.id === 'grape' || it.id === 'olive') expect(it.env.some((c) => c.text.includes('夏半年の降水'))).toBe(true);
    }
  });
  it('鉱物は成因候補とモデル上の豊度を分け、豊度の主張は閾値以上のときだけ。実際の鉱床があるとは断定しない', () => {
    let n = 0;
    for (const y of [1500, 3000]) for (const p of politiesAt(h, y)) for (const it of specialtiesOf(h, p.id, y).items.filter((x) => x.category === 'mineral')) {
      const t = it.env.map((c) => c.text).join('\n');
      expect(t).toMatch(/成因候補/);
      expect(t).toMatch(/モデル上の豊度|計算していない|手がかり/);
      expect(t).not.toMatch(/確認された|計算上ある|可能な成因/);
      const m = /モデル上の豊度: \S+? ([\d.]+) ≥/.exec(t);
      if (m) { n++; expect(Number(m[1])).toBeGreaterThanOrEqual(DEPOSIT_THRESHOLD); }
    }
    expect(n).toBeGreaterThan(0);
  });
});
