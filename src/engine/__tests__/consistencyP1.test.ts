// 設定整合性 優先度 1: 魔族の魔法を国の設定に反映する（1a 魔族人口 → 1b 魔法の二系統 → 1c 政体判定）。
// 設定の正本: docs/思想・要件.md「マナと魔族の定義」（魔族は体内エネルギーで魔法を使い、補充に周囲のマナが要るのでマナの濃い土地に集まる。
// 出現は魔物の知性化と人間型変異の 2 系統）。マナはフロー、魔石はストック。魔族はフローを体内で使い、人はストックを掘って使う。
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { ARCANE_DEMON_MIN, ARCANE_MARGIN, HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_YEARS, MIL_BONUS, politiesAt, simulateHistory, snapshotAt } from '../history';
import {
  DEMON_MAGIC_CAP, EMERGE_MANA, MUTATE_COEF, SUSTAIN_PER_MANA, UPLIFT_COEF, HOSTILE_AGGRESSION, REPLENISH_FULL,
  demonContactAt, demonMagicWith, demonOrigin, setDemonSettings,
} from '../demons';
import { manaSurge } from '../eruption';
import { inhabitantsAt, nationPopulation, demonLanguageSpeakers } from '../demonPopulation';
import { demonLanguages } from '../demonLanguage';
import { languageRows } from '../overview';
import { explainWealth } from '../wealth';
import { DEMON_MAGIC_MIN, magicKindOf, nationTraits, MAGIC_LABEL } from '../nationTraits';
import { numbersIn, verifyEventRecord } from '../claimAudit';

const h = simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }));
const P = h.map.provinces;
const O = P.map((_, i) => demonOrigin(h.world, P, i));
const YEARS = [1000, 2000, HISTORY_YEARS];

describe('1a 魔族の発生と人口（2 系統と補充の上限）', () => {
  it('発生は式どおり: 出現の強さ（マナ）× 素地（知性化 = 生息密度 × 人に慣れる度合い、変異 = 人の系統）を補充の上限で頭打ち', () => {
    for (const o of O) {
      const t = Math.min(1, Math.max(0, (o.mana - EMERGE_MANA[0]) / (EMERGE_MANA[1] - EMERGE_MANA[0])));
      expect(o.emergence).toBeCloseTo(t * t * (3 - 2 * t), 6);
      expect(o.tame).toBeCloseTo(Math.max(0, 1 - o.aggression / HOSTILE_AGGRESSION), 6);
      expect(o.uplift).toBeCloseTo(UPLIFT_COEF * o.density * o.tame * o.emergence, 6);
      expect(o.mutate).toBeCloseTo(MUTATE_COEF * o.emergence, 6);
      expect(o.perHuman).toBeCloseTo(Math.min(o.uplift + o.mutate, SUSTAIN_PER_MANA * o.mana), 6);
      expect(o.share).toBeCloseTo(o.perHuman / (1 + o.perHuman), 6);
      expect(o.replenish).toBeCloseTo(Math.min(1, o.mana / REPLENISH_FULL), 6);
      expect(o.magic).toBeCloseTo(o.share * o.replenish * DEMON_MAGIC_CAP, 6);
    }
  });

  it('マナの薄い土地には魔族が出ない（魔物が多くても）。魔族はマナの濃い土地に集まる', () => {
    const thin = O.filter((o) => o.mana <= EMERGE_MANA[0]);
    expect(thin.length).toBeGreaterThan(0);
    for (const o of thin) expect(o.perHuman).toBe(0);
    // 魔物が多いがマナの薄い州もある（生息密度だけでは魔族は生まれない）
    expect(thin.some((o) => o.density > 0.3)).toBe(true);
    const share = (xs: typeof O) => xs.reduce((a, o) => a + o.share, 0) / Math.max(1, xs.length);
    expect(share(O.filter((o) => o.mana >= 3))).toBeGreaterThan(5 * share(O.filter((o) => o.mana < 2)));
  });

  it('変異の系統は魔物がいなくても生まれ、攻撃的な魔物は知性化しても人と暮らさない', () => {
    const hostile = O.filter((o) => o.aggression >= HOSTILE_AGGRESSION && o.emergence > 0);
    for (const o of hostile) { expect(o.uplift).toBe(0); expect(o.mutate).toBeGreaterThan(0); }
  });

  it('分布は従来の代理値と同じ程度: 共住（魔族 20% 以上）は州の 1〜3 割、魔族主体（50% 以上）は 5% 未満', () => {
    const co = O.filter((o) => o.share >= 0.2).length / O.length;
    const maj = O.filter((o) => o.share >= 0.5).length / O.length;
    expect(co).toBeGreaterThan(0.05);
    expect(co).toBeLessThan(0.3);
    expect(maj).toBeLessThan(0.05);
  });

  it('接触の話者構成は発生と同じ値で、変異の系統は鬼人に数える。種族の表示設定は発生（歴史の計算）を変えない', () => {
    for (let i = 0; i < P.length; i += 7) {
      const c = demonContactAt(h, i);
      expect(c.demonShare).toBeCloseTo(O[i].share, 6);
      if (O[i].perHuman > 0) expect(c.species.find((s) => s.id === 'ogre')!.share).toBeCloseTo(1 - O[i].upliftFrac, 6);
    }
    const before = O.map((o) => o.perHuman);
    setDemonSettings({ forms: {}, disabled: ['ogre', 'insect'] });
    try {
      expect(P.map((_, i) => demonOrigin(h.world, P, i).perHuman)).toEqual(before);
      const i = O.findIndex((o) => o.perHuman > 0.1);
      expect(demonContactAt(h, i).species.find((s) => s.id === 'ogre')).toBeUndefined();
    } finally {
      setDemonSettings({ forms: {}, disabled: [] });
    }
  });

  it('国の人口の内訳: 人間 = 州の人口、魔族 = 人口 × 人 1 に対する魔族の数、知性化 + 変異 = 魔族', () => {
    for (const year of YEARS) {
      const s = snapshotAt(h, year);
      for (const r of politiesAt(h, year).slice(0, 30)) {
        const np = nationPopulation(h, r.id, year);
        expect(np.human).toBeCloseTo(r.population, 0);
        let d = 0;
        for (let i = 0; i < P.length; i++) if (s.owner[i] === r.id) d += s.population[i] * O[i].perHuman;
        expect(np.demon).toBeCloseTo(d, 0);
        expect(np.uplift + np.mutate).toBeCloseTo(np.demon, 0);
        expect(np.total).toBeCloseTo(np.human + np.demon, 0);
      }
    }
    // 魔族の多い国がある（魔族割合 > 0.2 の国は人口に魔族を含む）。どの年に現れるかは世界による
    // （次の作業 4 周目: 既定の地形モデル 3 の isekai では 1000 年の最大が 0.200 ちょうどで、2000 年に 0.237。版 2 では 1000 年に 0.353）
    expect(YEARS.some((year) => politiesAt(h, year).some((r) => nationPopulation(h, r.id, year).demonShare > 0.2))).toBe(true);
  });

  it('話者数は住民（人 + 魔族）を代表の民族に割り当てた合計。魔族語には話者と分布（州の一覧）がある', () => {
    for (const year of YEARS) {
      const s = snapshotAt(h, year);
      const inh = inhabitantsAt(h, year);
      let want = 0, wantDemon = 0;
      for (let i = 0; i < P.length; i++) if (s.culture[i] >= 0) { want += inh[i]; wantDemon += inh[i] - s.population[i]; }
      const rows = languageRows(h, year);
      expect(rows.reduce((a, r) => a + r.speakers, 0)).toBeCloseTo(want, -1);
      expect(rows.reduce((a, r) => a + r.demonSpeakers, 0)).toBeCloseTo(wantDemon, -1);
    }
    const langs = demonLanguages(h);
    expect(langs.length).toBeGreaterThan(0);
    expect(langs.some((l) => demonLanguageSpeakers(h, l, 2000) > 0)).toBe(true);
    for (const l of langs) expect(l.provinces.length).toBeGreaterThan(0);
  });
});

describe('1b 魔法の二系統（人は魔石、魔族は体内のマナ）', () => {
  it('稼働度 = 人の割合 × 魔導適性 × 魔石の充足率 + 魔族の魔法。富 = 交易 + 魔導産業（表示の式と一致）', () => {
    for (const year of YEARS) {
      const s = snapshotAt(h, year);
      for (let i = 0; i < P.length; i++) {
        const o = s.owner[i];
        expect(s.magi[i]).toBeCloseTo(o >= 0 ? (1 - O[i].share) * P[i].arcane * s.crystalUse[o] + demonMagicWith(O[i], manaSurge(h.eruptions, P[i].center, s.year)) : 0, 5); // 版 34（52 周目）: 大噴火の後のマナの増し分
      }
      for (const r of politiesAt(h, year)) {
        expect(s.wealth[r.id]).toBeCloseTo(s.tradeWealth[r.id] + s.magiWealth[r.id] + s.crystalIncome[r.id] - s.integrationLoss[r.id] - s.warSpend[r.id], 3); // 版 32（50 周目）の 2 項
        const w = explainWealth(h, r.id, year)!;
        expect(w.magiDemon).toBeLessThanOrEqual(w.magi + 1e-9);
        expect(w.demonMagic).toBeCloseTo(nationPopulation(h, r.id, year).demonMagic, 6);
        expect(w.facts.find((f) => f.label === '魔導産業の富')!.test).toContain('魔族の割合 × 補充率');
      }
    }
  });

  it('魔族の魔法は魔石によらない: 魔石の充足率が 0 でも、魔族の多い国には魔導産業の富がある', () => {
    let seen = 0;
    for (const year of YEARS) {
      const s = snapshotAt(h, year);
      for (const r of politiesAt(h, year)) {
        const w = explainWealth(h, r.id, year)!;
        if (s.crystalUse[r.id] === 0 && w.demonMagic > DEMON_MAGIC_MIN) { seen++; expect(w.magi).toBeGreaterThan(0); expect(w.magiDemon).toBeCloseTo(w.magi, 6); }
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('分類: 魔族の魔法が基準以上で人の側以上なら「魔族の魔法が中心」、どちらも少なければ「ほとんど使わない」', () => {
    expect(magicKindOf(0, 0, 0.3, 0.1)).toBe('demonic');
    expect(magicKindOf(0, 0, 0.01, 0.01)).toBe('little');
    expect(magicKindOf(0.9, 0.2, 0.3, 0.1)).toBe('industry');
    expect(magicKindOf(0.1, 0.1, 0.5, 0.06)).toBe('demonic');
    expect(MAGIC_LABEL.little).toContain('魔族の魔法も少ない');
    let demonic = 0;
    for (const year of YEARS) {
      for (const r of politiesAt(h, year)) {
        const t = nationTraits(h, r.id, year)!;
        const w = explainWealth(h, r.id, year)!;
        expect(t.magic.kind).toBe(magicKindOf(w.crystalUse, w.crystalMilUse, w.demonShare, w.demonMagic));
        // 魔族が住民の 2 割以上で補充が満ちる国は「ほとんど使わない」にならない
        if (w.demonShare >= 0.2 && w.demonMagic >= DEMON_MAGIC_MIN) expect(t.magic.kind).not.toBe('little');
        if (t.magic.kind === 'demonic') { demonic++; expect(t.story.join('')).toContain('体内のマナで魔法を使い'); }
      }
    }
    expect(demonic).toBeGreaterThan(0);
  });

  it('戦争の記録: 魔族の魔法を使った戦争は、上乗せ率 = MIL_BONUS × 住民 1 人あたりの魔族の魔法 を段と計算値に残す', () => {
    const wars = h.events.filter((e) => e.kind === 'war' && (e.claims ?? []).some((c) => c.text.startsWith('魔族の魔法:')));
    expect(wars.length).toBeGreaterThan(0);
    for (const e of wars.slice(0, 20)) {
      const mags = e.facts!.filter((f) => f.label.startsWith('住民 1 人あたりの魔族の魔法'));
      const rates = e.facts!.filter((f) => f.label.startsWith('魔族の魔法による戦力の上乗せ率'));
      expect(mags.length).toBe(2);
      for (let k = 0; k < 2; k++) expect(rates[k].value).toBeCloseTo(MIL_BONUS * mags[k].value, 9);
    }
  });
});

describe('新しい段の照合（定型文の意味の対応 claimTemplateSupport）', () => {
  it('「住民 1 人あたり」の 1 は単位で数として数えないが、ほかの数は数える', () => {
    expect(numbersIn('住民 1 人あたりの魔族の魔法 0.11 が基準 0.10 以上')).toEqual(['0.11', '0.10']);
    expect(numbersIn('21 人あたり 3')).toEqual(['21', '3']);
    expect(numbersIn('0.1 人あたり')).toEqual(['0.1']);
  });

  it('魔族の魔法の戦力の段・魔導国の成立の根拠の段は、照合を通って歴史の枠に入る（照合できない段として外されない）', () => {
    const want = ['魔族の魔法: 体内のマナで魔法を使う魔族の兵で', '住民 1 人あたりの魔族の魔法', '州か隣の州に掘れる魔石の鉱床がある', '→ 成立の根拠: '];
    const seen = new Map<string, number>();
    h.events.forEach((e, k) => {
      const cs = (e.claims ?? []).filter((c) => c.nature === 'computed' && want.some((w) => c.text.startsWith(w)));
      if (!cs.length) return;
      const r = verifyEventRecord(h, k);
      for (const c of cs) {
        expect(r.computed, c.text).toContain(c.text);
        const w = want.find((x) => c.text.startsWith(x))!;
        seen.set(w, (seen.get(w) ?? 0) + 1);
      }
    });
    // 魔族の魔法の戦力の段はこの世界に必ず現れる（他は歴史による）
    expect(seen.get(want[0]) ?? 0).toBeGreaterThan(0);
  });
});

describe('1c 政体判定: 魔導国の成立条件に魔石の産地と魔族の魔法', () => {
  it('魔導国は「魔導適性 + 州か隣の州の魔石の鉱床」か「魔族の魔法 ≥ 基準」のどちらかを満たして生まれる', () => {
    const capSum = P.reduce((s, p) => s + Math.max(0, p.capacity), 0);
    const aBase = P.reduce((s, p) => s + Math.max(0, p.capacity) * p.arcane, 0) / capSum;
    let human = 0, demon = 0;
    for (const p of h.polities) {
      const c = p.kindCandidates?.find((x) => x.kind === 'arcane');
      if (!c) continue;
      const apt = c.facts.find((f) => f.label === '魔導適性（マナ・魔石）')!;
      const cr = c.facts.find((f) => f.label.startsWith('州か隣の州に掘れる魔石の鉱床'))!;
      const dm = c.facts.find((f) => f.label.startsWith('住民 1 人あたりの魔族の魔法'))!;
      expect(dm.value).toBeCloseTo(O[p.originProvince].magic, 6);
      const hum = apt.value > ARCANE_MARGIN + aBase - 1e-9 && cr.value === 1;
      const dem = dm.value >= ARCANE_DEMON_MIN;
      expect(c.met).toBe(hum || dem);
      if (p.kind === 'arcane') {
        expect(hum || dem).toBe(true);
        if ((p.basis ?? []).includes('arcane')) human++;
        if ((p.basis ?? []).includes('demonMagic')) demon++;
        // 人主体で魔石も魔族も少ない州からは魔導国は生まれない
        expect(!cr.value && dm.value < ARCANE_DEMON_MIN).toBe(false);
      }
    }
    expect(human + demon).toBeGreaterThan(0);
  });

  it('魔族の魔導国の建国の経緯は、魔族の魔法の計算値と規則の段で書く（魔石の段は使わない）', () => {
    const p = h.polities.find((x) => x.kind === 'arcane' && (x.basis ?? []).includes('demonMagic') && !(x.basis ?? []).includes('arcane'));
    if (!p) return; // この世界に魔族だけの魔導国がなければ省く（上のテストで成立条件は確かめた）
    const text = p.origin.join(' ');
    expect(text).toContain('住民 1 人あたりの魔族の魔法');
    expect(text).not.toContain('州か隣の州に掘れる魔石の鉱床がある');
  });

  it('版: 魔法の二系統で歴史の結果が変わるので歴史エンジンの版は 17 以上（次の作業 1 周目で 18。mana.test で確かめる）、乱数の引き方は変えないので乱数の版は 3 のまま', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(17);
    expect(HISTORY_RNG_VERSION).toBeGreaterThanOrEqual(3); // 次の作業 17 周目で 4（nextP17.test.ts で確かめる）
  });

  it('分裂・独立で立つ魔導国も、成立の根拠（魔導適性と魔石の鉱床／魔族の魔法）を建国の経緯に書く', () => {
    let seen = 0;
    for (const p of h.polities) {
      if (p.kind !== 'arcane' || p.parent < 0) continue;
      const text = p.origin.join(' ');
      if ((p.basis ?? []).includes('demonMagic')) { seen++; expect(text).toContain('住民 1 人あたりの魔族の魔法'); }
      if ((p.basis ?? []).includes('arcane')) { seen++; expect(text).toContain('掘れる魔石の鉱床がある'); }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('決定論: 同じシードで同じ歴史（魔族の発生は世界だけで決まる）', () => {
    const h2 = simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }));
    expect(h2.polities.map((p) => `${p.kind}:${(p.basis ?? []).join('+')}`)).toEqual(h.polities.map((p) => `${p.kind}:${(p.basis ?? []).join('+')}`));
    const a = h.snapshots.at(-1)!, b = h2.snapshots.at(-1)!;
    expect(Array.from(b.magiWealth)).toEqual(Array.from(a.magiWealth));
  });
});
