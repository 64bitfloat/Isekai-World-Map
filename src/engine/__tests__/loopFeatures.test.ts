// 追加要望（2026-12-16）: 歴史用シード・モデル言語・魔族語・言語と宗教の総観・首都・人物・遺跡・塩の流れ・物語の根拠検査
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_YEARS, effectiveHistorySeed, simulateHistory, snapshotAt, tradeAt, type History } from '../history';
import { DEFAULT_POLICY, HistorySession, parseSave } from '../historySession';
import { buildPhase1, newPhase1 } from '../continentSpec';
import { LANGUAGE_MODELS, MODEL_FAMILIES, applyElement, assignModel, familyOrder, modelById, modelSummary } from '../languageModels';
import { languageName, languageOf, phonologyOf } from '../language';
import { buildGazetteer, cityOf, firstCultures } from '../gazetteer';
import { demonLanguages, speciesInventory } from '../demonLanguage';
import { SPECIES_BASE, speciesDef } from '../demons';
import { languageRows, religionDetail, religionRows } from '../overview';
import { inhabitantsAt } from '../demonPopulation';
import { capitalInfo, capitalMoves, ruinsAt } from '../capitals';
import { personsOf } from '../persons';
import { saltFlows } from '../goodsFlow';
import { getGrid } from '../sphere';
import { buildPointContext } from '../../ai/context';
import { SCHEMA, checkNarrative, parseTurn } from '../../ai/common';

const world = generateWorld({ seed: 'isekai', terrainVersion: 3 });
const h = simulateHistory(world);
const Y = HISTORY_YEARS;

/** 歴史の署名（出来事の年・種類・題と、最後の年の領有） */
const sig = (x: History) => JSON.stringify([x.events.map((e) => `${e.year}:${e.kind}:${e.title}`), [...snapshotAt(x, Y).owner]]);
/** 名前を除いた歴史の署名（領有・人口・出来事の年と種類） */
const shape = (x: History) => JSON.stringify([x.events.map((e) => `${e.year}:${e.kind}:${e.polities.join(',')}`), [...snapshotAt(x, Y).owner], x.polities.length]);

describe('1. 歴史用シード', () => {
  const alt1 = simulateHistory(world, { historySeed: 'other-1' });
  const alt2 = simulateHistory(world, { historySeed: 'other-2' });

  it('未指定・空文字なら世界のシード（従来と同じ歴史。既存の保存はこれで再生される）', () => {
    expect(effectiveHistorySeed(world, undefined)).toBe(String(world.params.seed));
    expect(effectiveHistorySeed(world, '')).toBe(String(world.params.seed));
    expect(h.historySeed).toBe(String(world.params.seed));
    const same = simulateHistory(world, { historySeed: String(world.params.seed) });
    expect(sig(same)).toBe(sig(h));
  });

  it('同じ世界シード + 同じ歴史シード = 同じ歴史', () => {
    const again = simulateHistory(world, { historySeed: 'other-1' });
    expect(sig(again)).toBe(sig(alt1));
    expect(alt1.historySeed).toBe('other-1');
  });

  it('歴史シードを変えると、同じ大陸でも違う歴史になる（名前だけでなく領有と出来事が変わる）', () => {
    expect(shape(alt1)).not.toBe(shape(h));
    expect(shape(alt2)).not.toBe(shape(h));
    expect(shape(alt1)).not.toBe(shape(alt2));
    // 大陸（州の分割）は同じ
    expect(alt1.map.provinces.length).toBe(h.map.provinces.length);
  });

  it('保存・再開・書き出しの JSON に歴史シードが入り、読み込むと同じ歴史を再生する', () => {
    const spec = newPhase1({ seed: 'isekai', terrainVersion: 3 });
    const w = buildPhase1(spec);
    const s = new HistorySession(w, spec, { ...DEFAULT_POLICY, tiers: [] }, 'saved-seed');
    s.advance({ turns: 30 });
    const save = s.save();
    expect(save.historySeed).toBe('saved-seed');
    const parsed = parseSave(JSON.parse(JSON.stringify(save)))!;
    expect(parsed.historySeed).toBe('saved-seed');
    const r = HistorySession.restore(w, parsed);
    expect(r.historySeed).toBe('saved-seed');
    expect(r.effectiveSeed).toBe('saved-seed');
    expect(sig(r.history!)).toBe(sig(s.history!));
    // やり直し・戻るでも同じシードを保つ
    expect(r.rewind(0).historySeed).toBe('saved-seed');
  });

  it('歴史シードのない以前の保存・壊れた値は、世界のシード（従来の歴史）として読む', () => {
    const spec = newPhase1({ seed: 'isekai', terrainVersion: 3 });
    const w = buildPhase1(spec);
    const s = new HistorySession(w, spec, { ...DEFAULT_POLICY, tiers: [] });
    s.advance({ turns: 3 });
    const save = s.save();
    expect('historySeed' in save).toBe(false);
    expect(parseSave(JSON.parse(JSON.stringify(save)))!.historySeed).toBeUndefined();
    expect(parseSave({ ...JSON.parse(JSON.stringify(save)), historySeed: 42 })!.historySeed).toBeUndefined();
    expect(HistorySession.restore(w, parseSave(JSON.parse(JSON.stringify(save)))!).effectiveSeed).toBe(String(w.params.seed));
  });

  it('歴史の結果が変わる変更なのでエンジンの版を上げた（乱数の引く順番は変えていない。ループ 6 で年代記の記録の形を変えたので 12、ループ 7 で滅亡の段を主語つきに分けたので 13）', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(14); // ループ 11 で 15 に上げた（loopR11.test.ts）
    expect(HISTORY_RNG_VERSION).toBeGreaterThanOrEqual(3); // 次の作業 17 周目で 4（nextP17.test.ts で確かめる）
  });
});

describe('2. モデル言語（人間語）', () => {
  it('40 以上のモデルを、多様な語族から用意し、各モデルに音韻・音節・語順・地名要素・特徴メモがある', () => {
    expect(LANGUAGE_MODELS.length).toBeGreaterThanOrEqual(40);
    expect(new Set(LANGUAGE_MODELS.map((m) => m.id)).size).toBe(LANGUAGE_MODELS.length);
    expect(MODEL_FAMILIES.length).toBeGreaterThanOrEqual(10);
    const reals = MODEL_FAMILIES.map((f) => f.real).join(' ');
    for (const k of ['ゲルマン', 'スラヴ', 'シナ', 'テュルク', 'アフロアジア', 'ニジェール', 'オーストロネシア', 'ドラヴィダ', 'ウラル']) expect(reals).toContain(k);
    for (const m of LANGUAGE_MODELS) {
      expect(m.consonants.length).toBeGreaterThan(5);
      expect(m.vowels.length).toBeGreaterThanOrEqual(3);
      expect(m.syllables.length).toBeGreaterThan(3);
      expect(Object.keys(m.place).length).toBeGreaterThan(0);
      expect(m.notes.length).toBeGreaterThan(5);
      expect(modelSummary(m)).toMatch(/^モデル: /);
    }
  });

  it('語族の系譜ごとの割り当て: 祖語のモデルと子言語（姉妹言語）のモデルは同じ現実の語族', () => {
    for (const f of MODEL_FAMILIES) {
      expect(modelById(f.proto)?.family).toBe(f.id);
      expect(f.daughters.length).toBeGreaterThan(0);
      for (const d of f.daughters) expect(modelById(d)?.family).toBe(f.id);
    }
    const order = familyOrder('x');
    expect(assignModel(order, 0, -1).id).toBe(order[0].proto);
    expect(assignModel(order, 0, 0).family).toBe(order[0].id);
  });

  it('世界の民族にはモデル言語が付き、子の民族は親と同じ現実の語族のモデルになる', () => {
    expect(h.cultures.length).toBeGreaterThan(0);
    for (const c of h.cultures) {
      const m = modelById(c.model);
      expect(m).not.toBeNull();
      if (c.parent >= 0 && h.cultures[c.parent].family === c.family) expect(m!.family).toBe(modelById(h.cultures[c.parent].model)!.family);
    }
  });

  it('言語の表示名は架空（現実の言語名をそのまま使わない）。モデル言語は特徴として「モデル: ○○」で示す', () => {
    const reals = new Set(LANGUAGE_MODELS.map((m) => m.real));
    for (const c of h.cultures) {
      const L = languageOf(h, c.id)!;
      expect(reals.has(L.name)).toBe(false);
      expect(L.name).not.toContain(L.model!.real);
      expect(L.modelFamily).toBeTruthy();
    }
    for (const p of h.polities) expect(reals.has(p.name)).toBe(false);
  });

  it('祖語の音素はモデル言語の目録から（アプリの音声記号の範囲）', () => {
    const roots = h.cultures.filter((c) => c.parent < 0);
    for (const c of roots.slice(0, 5)) {
      const m = modelById(c.model)!;
      const ph = phonologyOf(h, c.id);
      for (const s of ph.consonants) expect(m.consonants).toContain(s);
      expect(ph.syllable).toBe(m.syllable);
    }
  });

  it('都市名（地誌）は最初に住んだ民族のモデル言語の地名要素で作り、同じ名前は作らない', () => {
    const gz = buildGazetteer(h);
    const cities = gz.features.filter((f) => f.kind === 'city');
    expect(cities.length).toBeGreaterThan(10);
    expect(new Set(cities.map((f) => f.name)).size).toBe(cities.length);
    const first = firstCultures(h);
    let withElement = 0;
    for (const f of cities) {
      expect(f.culture).toBe(first[f.province!]);
      expect(f.etymology).toContain('モデル: ');
      if (f.etymology.includes('地名要素')) withElement++;
    }
    expect(withElement / cities.length).toBeGreaterThan(0.5);
    expect(applyElement('ハイ', '~ブルク')).toBe('ハイブルク');
    expect(applyElement('ベル', 'サン~')).toBe('サンベル');
  });

  it('進行中の歴史（スナップショットが増える）では地誌を作り直す', () => {
    const spec = newPhase1({ seed: 'isekai', terrainVersion: 3 });
    const w = buildPhase1(spec);
    const s = new HistorySession(w, spec, { ...DEFAULT_POLICY, tiers: [] });
    s.advance({ turns: 60 });
    const gzA = buildGazetteer(s.history!);
    const a = gzA.features.filter((f) => f.kind === 'city').length;
    s.advance({ turns: 120 });
    const gzB = buildGazetteer(s.history!);
    expect(gzB).not.toBe(gzA);
    expect(gzB.features.filter((f) => f.kind === 'city').length).toBeGreaterThan(a);
    expect(buildGazetteer(s.history!)).toBe(gzB);
  });
});

describe('2. 魔族語', () => {
  it('種族の祖の音素目録は、出せない音を含まず、代わりの音を含む（くちばしの翼人は両唇破裂音がなく、くちばし打ちの音がある）', () => {
    for (const base of SPECIES_BASE) {
      const inv = speciesInventory(base.id);
      for (const b of inv.banned) {
        expect(inv.consonants).not.toContain(b);
        expect(inv.vowels).not.toContain(b);
      }
      for (const r of speciesDef(base.id).rules) if (!inv.banned.includes(r.to)) expect([...inv.consonants, ...inv.vowels]).toContain(r.to);
    }
    const beak = SPECIES_BASE.find((b) => b.forms.some((f) => f.id === 'beak'));
    expect(beak).toBeTruthy();
  });

  it('魔族語は生息地のまとまりごとに分かれ、分かれた言語も出せない音を獲得しない', () => {
    const list = demonLanguages(h);
    for (const l of list) {
      const banned = speciesInventory(l.species).banned;
      for (const b of banned) expect(l.consonants).not.toContain(b);
      expect(l.name.length).toBeGreaterThan(1);
      expect(l.naming.examples.length).toBe(3);
      if (l.parent) expect(list.some((x) => x.id === l.parent)).toBe(true);
      // 架空の前提と計算値・モデルを分けて書く
      expect(l.reasons.some((c) => c.nature === 'premise')).toBe(true);
    }
  });
});

describe('3. 言語・宗教の総観', () => {
  const s = snapshotAt(h, Y);
  it('言語の一覧: 話者の合計は民族のいる州の住民（人 + 共に住む魔族。設定整合性 優先度 1a）の合計、話者の多い順', () => {
    const rows = languageRows(h, Y);
    const inh = inhabitantsAt(h, Y);
    let total = 0;
    for (let i = 0; i < s.culture.length; i++) if (s.culture[i] >= 0) total += inh[i];
    expect(rows.reduce((a, r) => a + r.speakers, 0)).toBeCloseTo(total, 0);
    for (let k = 1; k < rows.length; k++) expect(rows[k - 1].speakers).toBeGreaterThanOrEqual(rows[k].speakers);
    for (const r of rows) {
      expect(r.model).toBeTruthy();
      expect(r.name).toBe(languageName(h, r.culture));
    }
  });

  it('宗教の一覧と詳細: 信者の合計・教義の核（モデル）・関係（計算値）', () => {
    const rows = religionRows(h, Y);
    expect(rows.length).toBeGreaterThan(0);
    let total = 0;
    for (let i = 0; i < s.religion.length; i++) if (s.religion[i] >= 0) total += s.population[i];
    expect(rows.reduce((a, r) => a + r.believers, 0)).toBeCloseTo(total, 0);
    for (const r of rows) {
      const d = religionDetail(h, r.religion, Y)!;
      expect(d.doctrine.every((c) => c.nature === 'model')).toBe(true);
      expect(d.relations.length).toBeGreaterThan(0);
      expect(d.relations.filter((c) => c.nature === 'computed').every((c) => !!c.ref)).toBe(true);
      // 国教とする国は、首都の州の宗教が一致する国
      for (const id of r.stateOf) expect(s.religion[s.capital[id]]).toBe(r.religion);
    }
    expect(religionDetail(h, 0, -100)).toBeNull();
  });
});

describe('4. 首都', () => {
  const s = snapshotAt(h, Y);
  const alive = [...s.capital.keys()].filter((id) => s.capital[id] >= 0);

  it('首都はスナップショットの首都の州で、名前は地誌の都市名（命名法に従う）', () => {
    expect(alive.length).toBeGreaterThan(3);
    const gz = buildGazetteer(h);
    for (const id of alive.slice(0, 20)) {
      const c = capitalInfo(h, id, Y)!;
      expect(c.province).toBe(s.capital[id]);
      const city = cityOf(gz, c.province, s.year); // 次の作業 15 周目: 首都名は表示年の記録の時点の名
      if (city) expect(c.name).toBe(city.name);
    }
  });

  it('国内の人口順位は計算し直した値と一致し、計算値（facts）と解釈（chain）を分ける', () => {
    for (const id of alive.slice(0, 20)) {
      const c = capitalInfo(h, id, Y)!;
      const realm: number[] = [];
      for (let i = 0; i < s.owner.length; i++) if (s.owner[i] === id) realm.push(i);
      expect(c.ranks.of).toBe(realm.length);
      expect(c.ranks.population).toBe(1 + realm.filter((i) => s.population[i] > s.population[c.province]).length);
      expect(c.facts.every((x) => x.nature === 'computed' && !!x.ref)).toBe(true);
      // 交易・港・灌漑・地形の理由は解釈（首都の選び方には使っていない）。計算値として断定しない
      for (const x of c.chain) if (/交易路の結節点|水運|灌漑農耕の余剰|守りやすい地形が都/.test(x.text)) expect(x.nature).toBe('inference');
      // モデル上の評価（独自の基準。ループ 6 で strong / inertia から改名）
      expect(['meets', 'fails', 'trivial']).toContain(c.verdict);
    }
  });

  it('遷都の記録は、前後の首都がスナップショットの首都と一致し、理由（奪われた / 分立）を持つ', () => {
    let n = 0;
    for (let id = 0; id < h.polities.length && n < 30; id++) {
      const { moves } = capitalMoves(h, id, Y);
      for (const m of moves) {
        n++;
        expect(snapshotAt(h, m.year).capital[id]).toBe(m.to);
        if (m.cause === 'lost') expect(snapshotAt(h, m.year).owner[m.from]).not.toBe(id);
        expect(m.reasons.some((c) => c.nature === 'model')).toBe(true);
      }
    }
    expect(n).toBeGreaterThan(0);
  });
});

describe('5b. 人物', () => {
  it('人物は年代記の出来事（建国・独立・征服・分立）と宗教の成立から生やし、名前は民族のモデル言語の音', () => {
    const ps = personsOf(h);
    expect(ps.length).toBeGreaterThan(10);
    const roles = new Set(ps.map((p) => p.role));
    expect(roles.has('founder')).toBe(true);
    for (const p of ps) {
      expect(p.name.length).toBeGreaterThan(1);
      if (p.event >= 0) {
        const e = h.events[p.event];
        expect(e.year).toBe(p.year);
        if (p.role === 'founder') expect(e.kind).toBe('found');
        if (p.role === 'rebel') expect(e.kind).toBe('secession');
      } else {
        expect(p.role).toBe('prophet');
        expect(h.religions[p.religion].founded).toBe(p.year);
      }
      // 人物は架空の代表者（モデル）と明示する
      expect(p.reasons.some((c) => c.nature === 'model' && /架空/.test(c.text))).toBe(true);
    }
    // 同じ国の征服者は 100 年に 1 人まで
    const byPol = new Map<number, number[]>();
    for (const p of ps) if (p.role === 'conqueror') byPol.set(p.polity, [...(byPol.get(p.polity) ?? []), p.year]);
    for (const ys of byPol.values()) for (let k = 1; k < ys.length; k++) expect(ys[k] - ys[k - 1]).toBeGreaterThanOrEqual(100);
  });
});

describe('5e. 遺跡', () => {
  it('滅んだ国の最後の首都が遺跡になり、後の国の首都としての再利用はスナップショットと一致する', () => {
    const ruins = ruinsAt(h, Y);
    expect(ruins.length).toBeGreaterThan(0);
    for (const r of ruins) {
      const p = h.polities[r.polity];
      expect(p.fell).not.toBeNull();
      expect(p.fell!).toBeLessThanOrEqual(Y);
      for (const u of r.reused) {
        // 滅亡と同じ年の記録も含める（ループ 6 の P0-6）
        expect(u.year).toBeGreaterThanOrEqual(p.fell!);
        expect(snapshotAt(h, u.year).capital[u.polity]).toBe(r.province);
      }
      expect(r.reasons[0].nature).toBe('computed');
    }
  });
});

describe('5c. 塩の流れ', () => {
  it('区間の流量は、受け取った量を経路の区間に載せた合計で、区間は州の隣接（陸路・海路）', () => {
    const fl = saltFlows(h, Y)!;
    expect(fl).not.toBeNull();
    const te = tradeAt(h, Y);
    expect(fl.year).toBe(te.year);
    let total = 0;
    for (const [i, path] of te.salt.route) if (te.salt.imported[i] > 0 && path.length >= 2) total += te.salt.imported[i];
    expect(fl.total).toBeCloseTo(total, 6);
    for (const e of fl.edges) {
      expect(e.tons).toBeGreaterThan(0);
      expect(h.map.provinces[e.from].links.some((l) => l.to === e.to)).toBe(true);
    }
    // 産地から出る区間の流量の合計 = その産地を経路の起点とする受け取り量の合計
    const src = new Map<number, number>();
    for (const [i, path] of te.salt.route) if (te.salt.imported[i] > 0 && path.length >= 2) src.set(path[0], (src.get(path[0]) ?? 0) + te.salt.imported[i]);
    for (const [sIdx, q] of [...src].slice(0, 10)) {
      const firstHop = [...te.salt.route].filter(([i, path]) => te.salt.imported[i] > 0 && path.length >= 2 && path[0] === sIdx).reduce((a, [i]) => a + te.salt.imported[i], 0);
      expect(firstHop).toBeCloseTo(q, 6);
    }
    expect(saltFlows(h, Y)).toBe(fl);
  });
});

describe('5a. 年代記の物語（AI の物語の文も根拠を検査する）', () => {
  const g = getGrid();
  const snap = snapshotAt(h, Y);
  // 年代記の出来事の多い国の首都の地点
  const counts = new Map<number, number>();
  for (const e of h.events) for (const p of e.polities) counts.set(p, (counts.get(p) ?? 0) + 1);
  const pol = [...counts].filter(([id]) => snap.capital[id] >= 0).sort((a, b) => b[1] - a[1])[0][0];
  const cell = h.map.provinces[snap.capital[pol]].center;
  const ctx = buildPointContext(world, h, cell % g.W, Math.floor(cell / g.W), Y);
  const chron = ctx.evidence.filter((e) => e.label.startsWith('この国の年代記: '));
  const chain = ctx.evidence.find((e) => e.label.startsWith('この国の年代記の連鎖'))!;

  it('地点の環境データに、今の国の年代記（出来事の年と題は計算値、連鎖は解釈）を渡す', () => {
    expect(chron.length).toBeGreaterThan(0);
    for (const e of chron) {
      expect(e.nature).toBe('computed');
      expect(e.scope.level).toBe('polity');
      expect(e.scope.target).toBe(pol);
    }
    expect(chain.nature).toBe('inference');
  });

  it('根拠つきで年の合う文は通り、年の違う文・根拠のない数値の文・解釈だけを根拠にした数値の文・存在しない ID は不採用', () => {
    const e = chron[chron.length - 1];
    const y = e.scope.year!;
    const r = checkNarrative(ctx, [
      { text: `${y}年、国は大きな転機を迎えた。`, evidence: [e.id] },
      { text: `${y + 7}年、国は大きな転機を迎えた。`, evidence: [e.id] },
      { text: `${y}年、国は大きな転機を迎えた。`, evidence: [] },
      { text: '人々は長く語り継いだ。', evidence: [] },
      { text: `${y}年、国は大きな転機を迎えた。`, evidence: [chain.id] },
      { text: '国は栄えた。', evidence: ['E99999'] },
    ]);
    expect(r.map((x) => x.status)).toEqual(['ok', 'rejected', 'rejected', 'story', 'rejected', 'rejected']);
    expect(r[4].note).toContain('解釈の根拠は数値の根拠にしない');
  });

  it('応答のスキーマに narrative があり、ない応答は空として読む（提案の検査は従来どおり）', () => {
    expect(Object.keys(SCHEMA.properties)).toContain('narrative');
    expect(SCHEMA.required).toEqual(['reply', 'proposals']);
    const t = parseTurn(ctx, JSON.stringify({ reply: 'x', proposals: [] }));
    expect(t.narrative).toEqual([]);
    const t2 = parseTurn(ctx, JSON.stringify({ reply: 'x', proposals: [], narrative: [{ text: '昔々。', evidence: [] }, { text: 3 }] }));
    expect(t2.narrative.map((x) => x.status)).toEqual(['story']);
  });
});
