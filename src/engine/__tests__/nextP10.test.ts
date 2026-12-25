// 次の作業 10 周目: C38 の切り分け＋都市表示＋C08 の実画面確認の材料
//  1. 分立（内戦・中央崩壊）の拠点の点数に、乾燥気候で水源の根拠がない州は ARID_NO_WATER を掛ける（エンジン版 24）。
//     首都の選定時に領内に水源の根拠のある州があるのに乾燥・水源なしの州が首都になる事例が、どの経路にも残らないこと
//  2. 都市表示（首都でない適合地の名前を拡大時に書く。表示だけ）
//  3. C08 の該当例（echo 1000 年 コミルペコ商業共和国）で、国の小窓と特化部門の説明の両方の経路に説明が出ること
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, politiesAt, simulateHistory, snapshotAt, type HistEvent, type History } from '../history';
import { ARID_NO_WATER, staticSuitability } from '../citySuitability';
import { capitalInfo, capitalRule, capitalRuleEra } from '../capitals';
import { CAPITAL_LABEL_SCALE, CITY_LABEL, capitalLabelShown, cityLabelShown, cityLabels, cityThreshold, staticCityScore } from '../mapStatus';
import { buildGazetteer, cityOf } from '../gazetteer';
import { merchantFoundingNote, merchantWaterProvince, nationTraits } from '../nationTraits';

const histories = new Map<string, History>();
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 })));
  return histories.get(seed)!;
};

describe('版', () => {
  it('歴史エンジン版 24 以上・乱数版 3（分立の拠点の選び方を変え歴史の結果が変わる。乱数は新たに引かない。11 周目に 25、今の版の固定は nextP11.test.ts）', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(24);
    expect(HISTORY_RNG_VERSION).toBeGreaterThanOrEqual(3); // 次の作業 17 周目で 4（nextP17.test.ts で確かめる）
    expect(hist('isekai').engineVersion).toBeGreaterThanOrEqual(24);
  });

  it('首都の規則の文: 版 24 は分立の拠点の乾燥・水源なしの倍率と「候補でない州」を書き、版 23 の記録には版 23 の注記と倍率なしの規則', () => {
    const h = hist('isekai');
    expect(capitalRuleEra(h)).toBe('v24'); // 版 25 は首都の選び方の規則を変えていない（v24 の規則のまま）
    expect(capitalRuleEra({ ...h, engineVersion: 23 })).toBe('v23');
    const t = (era: Parameters<typeof capitalRule>[0], how: Parameters<typeof capitalRule>[1]) => capitalRule(era, how).map((c) => c.text).join(' ');
    expect(t('v24', 'split')).toContain(`× ${ARID_NO_WATER}`);
    expect(t('v24', 'split')).toContain('候補でない州');
    expect(t('v24', 'split')).not.toContain('版 2');
    expect(t('v23', 'split')).toContain('版 23 の計算');
    expect(t('v23', 'split')).not.toContain('候補でない州');
    // 独立の規則は版 23 と同じ
    expect(t('v24', 'secession')).toContain('独立した州の全体を新国の政体の重みで評価');
    for (const c of capitalRule('v24', 'split')) expect(c.nature).toBe('model');
  });
});

/** 首都を決めた出来事ごとの経路・首都・選定時の領土（出来事の移転の記録。遷都・中央崩壊の残存国はこの年の記録の領土） */
function capitalChoices(h: History) {
  const out: { path: string; e: HistEvent; id: number; cap: number; realm: number[] }[] = [];
  const movesTo = (e: HistEvent, id: number) => [...new Set((e.moves ?? []).filter((m) => m.to === id).map((m) => m.p))];
  const realmAt = (id: number, year: number) => { const s = snapshotAt(h, year); const r: number[] = []; for (let i = 0; i < s.owner.length; i++) if (s.owner[i] === id) r.push(i); return r; };
  for (const e of h.events) {
    if (e.kind === 'found') out.push({ path: 'found', e, id: e.polities[0], cap: e.province!, realm: [e.province!] });
    else if (e.kind === 'secession') out.push({ path: 'secession', e, id: e.polities[0], cap: e.capital ?? e.province!, realm: movesTo(e, e.polities[0]) });
    else if (e.kind === 'civilwar' || e.kind === 'collapse') {
      for (const id of e.split?.parties ?? []) out.push({ path: `${e.kind}Seat`, e, id, cap: h.polities[id].originProvince, realm: movesTo(e, id) });
      if (e.kind === 'collapse') out.push({ path: 'collapseRemain', e, id: e.split!.from, cap: e.province!, realm: realmAt(e.split!.from, e.year) });
    } else if (e.kind === 'relocate') out.push({ path: e.relocation ?? 'relocate', e, id: e.polities[0], cap: e.province!, realm: realmAt(e.polities[0], e.year) });
  }
  return out;
}

describe('C38: 乾燥気候で水源の根拠がない首都の経路（版 24）', () => {
  const SEEDS = ['isekai', 'alpha', 'bravo'];
  it.each(SEEDS)('%s: どの経路でも、選定時に領内に水源の根拠のある州があるのに乾燥・水源なしの州を首都にしない', (seed) => {
    const h = hist(seed);
    const st = staticSuitability(h.world, h.map);
    const aw = (i: number) => st[i].arid && !st[i].water.any;
    const ch = capitalChoices(h);
    expect(ch.length).toBeGreaterThan(100);
    const bad = ch.filter((c) => aw(c.cap) && c.realm.some((i) => st[i].water.any));
    expect(bad.map((c) => `${c.path} ${c.e.year} ${h.polities[c.id].name}`)).toEqual([]);
    // 分立の拠点の点数に倍率を掛けた: 経路の中で乾燥・水源なしの拠点は、領内のすべてが乾燥・水源なしか、乾燥でない州が拠点の候補の外の場合だけ（下の検査）
    expect(ch.some((c) => c.path === 'civilwarSeat')).toBe(true);
  });

  it('分立の拠点が乾燥・水源なしで、領内に乾燥・水源なしでない州がある残りの事例は、首都の詳細に計算値（ほかの州の数と最適合地）と規則（候補でない州も入る）が出る', () => {
    let rest = 0;
    for (const seed of SEEDS) {
      const h = hist(seed);
      const st = staticSuitability(h.world, h.map);
      const aw = (i: number) => st[i].arid && !st[i].water.any;
      for (const c of capitalChoices(h)) {
        if (!(c.path === 'civilwarSeat' || c.path === 'collapseSeat') || !aw(c.cap) || !c.realm.some((i) => !aw(i))) continue;
        rest++;
        // 中央崩壊の拠点の候補は残る州すべて（倍率で負けた）。内戦は候補が首都から遠い有力な州に限られる（候補の条件は変えていない）
        const s = snapshotAt(h, c.e.year);
        if (s.capital[c.id] !== c.cap) continue; // 同じターンにまた首都が動いた
        const info = capitalInfo(h, c.id, c.e.year)!;
        const alt = info.facts.find((f) => f.text.startsWith('領内のほかの州のうち'));
        expect(alt?.nature, `${seed} ${c.e.year} ${h.polities[c.id].name}`).toBe('computed');
        expect(alt!.text).toMatch(/乾燥気候で水源の根拠がない州でない州 [1-9]\d* 州/);
        expect(info.rule.map((r) => r.text).join(' ')).toContain('候補でない州');
        // 据え置きの理由は遷都の天秤の行で辿る
        expect(info.facts.some((f) => f.text.startsWith('遷都の天秤'))).toBe(true);
      }
    }
    // 版 24 の 3 シードで alpha 2240 年 ギョロア（内戦の拠点。領内の乾燥でない州は首都に近く、内戦の拠点の候補の外）の 1 件。増えれば落ちる歯止め（仮置き）
    expect(rest).toBeLessThanOrEqual(1);
  });

  // 次の作業 11 周目（版 25）: 水源なし乾燥地の収容力に水の上限を掛けたので、alpha・bravo の表示年に乾燥・水源なしの首都はなくなった（版 24 は 6 国年）。
  // 出る場合の表示の検査はそのまま残し、件数は 0 であること（是正の結果）を確かめる。表示の関数は nextP11.test.ts（aridWater・aridWaterText）でも確かめる
  // 次の作業 52 周目（版 34）: 大噴火で歴史が変わり、alpha 3000 年にクダ（1 州。その州が乾燥・水源なしで、ほかの選択肢がない）が当たるようになった。首都の選び方の誤りではない。
  // 版 33 でも、表示年でない年には乾燥・水源なしの首都があった（10 年ごとの国年で alpha 14・bravo 3）。0 件だったのは表示年に当たらなかっただけ。
  // 首都を選ぶ時に選択肢があれば選ばないことは、上の「どの経路でも」の試験が全部の年で見ている。ここでは、表示年に当たった国の領土が全部の州で乾燥・水源なしであることを足し、
  // 件数は今の実測（1）を超えないことを歯止めにする
  it('表示年 1000/2000/3000 の乾燥・水源なしの首都は、領内の全部の州が乾燥・水源なしの国だけで、選択肢の有無を計算値で示す', () => {
    let n = 0;
    for (const seed of ['alpha', 'bravo']) {
      const h = hist(seed);
      const st = staticSuitability(h.world, h.map);
      for (const year of [1000, 2000, 3000]) {
        const s = snapshotAt(h, year);
        for (let id = 0; id < s.capital.length; id++) {
          const cap = s.capital[id];
          if (cap < 0 || !(st[cap].arid && !st[cap].water.any)) continue;
          n++;
          expect([...s.owner].every((o, i) => o !== id || (st[i].arid && !st[i].water.any)), `${seed} ${year} ${h.polities[id].name} に選択肢がある`).toBe(true);
          const info = capitalInfo(h, id, year)!;
          const f = info.facts.find((x) => x.text.startsWith('領内') && x.text.includes('乾燥気候で水源の根拠がない'));
          expect(f?.nature, `${seed} ${year} ${h.polities[id].name}`).toBe('computed');
          expect(f!.text).toContain('すべてが乾燥気候で水源の根拠がない州');
        }
      }
    }
    expect(n).toBeLessThanOrEqual(1);
  });

  it('決定論: 同じ世界・同じ歴史用シードで同じ分立の拠点と首都の列', () => {
    const w = generateWorld({ seed: 'alpha', terrainVersion: 3 });
    const a = simulateHistory(w, { historySeed: 'p10-repeat' });
    const b = simulateHistory(w, { historySeed: 'p10-repeat' });
    const seats = (x: History) => x.events.filter((e) => e.kind === 'civilwar' || e.kind === 'collapse').map((e) => `${e.year}:${(e.split?.parties ?? []).map((p) => x.polities[p].originProvince).join('/')}`).join(',');
    expect(seats(a)).toBe(seats(b));
    expect(seats(a).length).toBeGreaterThan(0);
    expect(a.snapshots.map((s) => Array.from(s.capital).join(',')).join('|')).toBe(b.snapshots.map((s) => Array.from(s.capital).join(',')).join('|'));
  });
});

describe('都市表示（首都でない適合地。表示だけ）', () => {
  it('候補は所有国のある首都でない州で、静的な適合度が閾値以上、1 国あたり上限まで。名前は地誌の都市名', () => {
    const h = hist('isekai');
    const gz = buildGazetteer(h);
    const t = cityThreshold(h);
    for (const year of [1000, 2000, 3000]) {
      const s = snapshotAt(h, year);
      const caps = new Set(Array.from(s.capital).filter((c) => c >= 0));
      const list = cityLabels(h, year);
      expect(list.length).toBeGreaterThan(0);
      const per = new Map<number, number>();
      for (const c of list) {
        expect(s.owner[c.province]).toBe(c.polity);
        expect(c.polity).toBeGreaterThanOrEqual(0);
        expect(caps.has(c.province)).toBe(false);
        expect(c.score).toBeGreaterThanOrEqual(t);
        expect(c.score).toBeCloseTo(staticCityScore(h, c.province), 12);
        // 次の作業 15 周目: 名前は表示年の記録の時点の名（規模で付け直した都市は付け直した年から新しい名）
        expect(c.name).toBe(cityOf(gz, c.province, s.year)!.name);
        per.set(c.polity, (per.get(c.polity) ?? 0) + 1);
      }
      for (const v of per.values()) expect(v).toBeLessThanOrEqual(CITY_LABEL.perPolity);
      // 置く順は静的な適合度の高い順（同点は州の番号）
      for (let k = 1; k < list.length; k++) expect(list[k - 1].score > list[k].score || (list[k - 1].score === list[k].score && list[k - 1].province < list[k].province)).toBe(true);
    }
  });

  it('乾燥気候で水源の根拠がない州は静的な適合度に倍率が掛かり、歴史の結果を変えない（同じ歴史から同じ一覧・首都の列は不変）', () => {
    const h = hist('isekai');
    const st = staticSuitability(h.world, h.map);
    const dry = h.map.provinces.findIndex((_, i) => st[i].arid && !st[i].water.any);
    if (dry >= 0) expect(staticCityScore(h, dry)).toBeLessThanOrEqual(ARID_NO_WATER + 1e-12);
    const before = h.snapshots.map((s) => Array.from(s.capital).join(',')).join('|');
    const a = JSON.stringify(cityLabels(h, 2000));
    expect(JSON.stringify(cityLabels(h, 2000))).toBe(a);
    expect(h.snapshots.map((s) => Array.from(s.capital).join(',')).join('|')).toBe(before);
  });

  it('拡大の段: 全体図・国以外の表示では書かず、首都名（主要国・中規模の国）より一段後に出る。選んでいる国は早めに出る', () => {
    expect(cityLabelShown({ mode: 'nation', zoom: 1, scale: 5 })).toBe(false);
    expect(cityLabelShown({ mode: 'culture', zoom: 3, scale: 5 })).toBe(false);
    expect(cityLabelShown({ mode: 'nation', zoom: 2, scale: CITY_LABEL.scale - 0.01 })).toBe(false);
    expect(cityLabelShown({ mode: 'nation', zoom: 2, scale: CITY_LABEL.scale })).toBe(true);
    expect(cityLabelShown({ mode: 'nation', zoom: 2, scale: CITY_LABEL.selected, selected: true })).toBe(true);
    expect(CITY_LABEL.scale).toBeGreaterThan(CAPITAL_LABEL_SCALE.normal);
    expect(CITY_LABEL.selected).toBeGreaterThan(CAPITAL_LABEL_SCALE.selected);
    // 都市名が出る段では首都名も出ている（首都名 ＞ 都市名）
    expect(capitalLabelShown({ mode: 'nation', zoom: 2, scale: CITY_LABEL.scale, tier: 'middle' })).toBe(true);
  });
});

// 次の作業 11 周目: 灌漑の基準（IRRIGATION_RATIO 0.25 → 0.1）と乾燥地の水の上限（版 25）で、既定の地形（版 3）の歴史に C08 の該当がほぼなくなった
// （監査 6 シード 0/68、版 3 の 7 シード × 6 表示年で 0）。説明の経路を試すため、該当の残る golf（地形モデル 2）1500 年 アリョウに替えた（条件・検査は同じ）
// 次の作業 12 周目: 版 26 で歴史が変わり（独立の農耕の起源・外洋の航路）、golf 1500 年 アリョウは該当しなくなった。同じ golf（地形モデル 2）の 1500 年 ムジュラ（1 州。2000・2500 年も該当）に替えた（条件・検査は同じ）
// 次の作業 17 周目: 近海の時代絞り（版 28）で golf に該当がなくなった。15 シード×地形版 2・3 で探し、zephyr（既定の地形）2500 年 エイケランド（1 州。3000 年も該当）に替えた（条件・検査は同じ）
// 次の作業 22 周目追補2: 移動の既定オン（版 29）で zephyr にエイケランド商業共和国が現れなくなった（旧: zephyr 2500 年 エイケランド。記録として残す）。
// 27 シード × 地形版 2・3 × 6 表示年を探し、既定の地形の該当は charlie のハルハランド（500 年 6 州・1000 年 3 州・1500 年 4 州）だけだったので、
// charlie 1000 年 ハルハランド（3 州）に替えた（条件・検査は同じ。代表例は実画面確認の材料なので固定する）
// 次の作業 49 周目の CI の修正: 魔石の売買（版 31）で charlie に該当がなくなった（旧: charlie 1000 年 ハルハランド）。29 シード × 地形版 2・3 × 6 表示年を探し、
// 該当は zulu（地形モデル 2）500 年 シルダタだけだったので替えた（条件・検査は同じ）
// 次の作業 50 周目の追補: 勝った側の戦争の費用と取った土地の統合（版 32）で zulu（地形モデル 2）に該当がなくなった（旧: zulu 500 年 シルダタ）。32 シード × 地形版 2・3 × 6 表示年を探し、
// 該当は sierra（既定の地形）の オルトオル（2500・3000 年、1 州）だけだったので 2500 年に替えた（条件・検査は同じ）
// 次の作業 51 周目: 灌漑地の塩分（版 33）で sierra のオルトオルは該当しなくなった。同じ sierra の 2500 年 ガンニュ（2 州）に替えた（条件・検査は同じ）
// 次の作業 52 周目: 大噴火（版 34）で sierra のガンニュ商業共和国は現れなくなった（sierra に該当なし）。既定の地形の 6 シードと sierra の 6 表示年を探し、該当は charlie 1500 年 スンエイ（3 州）だけだったので替えた（条件・検査は同じ）
describe('C08 の実画面確認の材料: charlie（既定の地形）1500 年 スンエイ商業共和国', () => {
  it('監査 C08 の条件に当たり、国の小窓（politiesAt にあり merchantFoundingNote が出る）と特化部門の説明（nationTraits の industry.chain）の両方に説明がある', () => {
    const h = simulateHistory(generateWorld({ seed: 'charlie', terrainVersion: 3 }));
    const year = 1500;
    const id = h.polities.findIndex((p) => p.name === 'スンエイ' && p.kind === 'merchant');
    expect(id).toBeGreaterThanOrEqual(0);
    const s = snapshotAt(h, year);
    const mine: number[] = [];
    for (let i = 0; i < s.owner.length; i++) if (s.owner[i] === id) mine.push(i);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.some((i) => merchantWaterProvince(h, i))).toBe(false);
    // 国の小窓は「その年に国がある」（politiesAt）ときに merchantFoundingNote を出す（NationPopup.tsx）
    expect(politiesAt(h, year).some((x) => x.id === id)).toBe(true);
    const note = merchantFoundingNote(h, id, year)!;
    expect(note).not.toBeNull();
    expect(note.some((c) => c.text.includes('成立時の根拠'))).toBe(true);
    expect(note.some((c) => c.text.includes('起源の州の行方'))).toBe(true);
    // 特化部門の説明（国の特色の小窓 TraitsSection が industry.chain を出す）
    const tr = nationTraits(h, id, year)!;
    for (const c of note) expect(tr.industry.chain).toContain(c.text);
    // 首都の詳細も出る（首都州の特定に使う）
    expect(capitalInfo(h, id, year)!.province).toBe(s.capital[id]);
  });
});
