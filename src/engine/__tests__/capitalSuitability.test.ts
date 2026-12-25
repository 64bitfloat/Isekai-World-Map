// 次の作業 8 周目: 首都の適合度（citySuitability.ts）で首都を選ぶ（ユーザー提案 2026-12-18 17:38 JST・設計案 capital-suitability-design.md）
//  - 静的な要素（水源・気候・港・地形・聖地・魔導適性と魔石）＋動的な要素（国内の人口の比・交易・中心への近さ）、政体の重み、乾燥気候で水源の根拠がなければ ×ARID_NO_WATER
//  - 首都を失った国・中央崩壊の元の国は残る州で適合度の最も高い州へ、独立の核は人口の核の近傍から適合度の最も高い州
//  - 50 年ごとの慣性つきの遷都の天秤（据え置きの上乗せ・保有年数の割引・遷都の費用・首都の年数）。出来事「遷都」（relocation = chosen）として記録
//  - 首都の詳細（capitalInfo）は適合度の内訳・国内の順位・遷都の天秤を計算値から出す
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_STEP, STATE_POP, snapshotAt, simulateHistory, type Fact, type HistEvent, type History } from '../history';
import { ARID_NO_WATER, STAY_BONUS, STAY_MIN_YEARS, KIND_WEIGHT_MULT, SUIT_WEIGHTS, holdFactor, moveCost, realmSuitability, relocationBalance, staticSuitability, weightsFor } from '../citySuitability';
import { branchIssues, verifyEventRecord } from '../claimAudit';
import { capitalInfo, capitalMoves } from '../capitals';
import { CO_RULE } from '../nationCohesion';
import { adminReach } from '../nationCompare';

const histories = new Map<string, History>();
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 })));
  return histories.get(seed)!;
};
const allFacts = (e: HistEvent) => [...(e.facts ?? []), ...(e.evidence ?? []).flatMap((m) => m.facts)];
const byIdOf = (e: HistEvent) => new Map(allFacts(e).filter((f) => f.id).map((f) => [f.id!, f]));
const realmOf = (h: History, id: number, year: number) => { const s = snapshotAt(h, year); const r: number[] = []; for (let i = 0; i < s.owner.length; i++) if (s.owner[i] === id) r.push(i); return r; };

describe('版', () => {
  it('歴史エンジン版 22 以上・乱数版 3（首都の選び方が変わり歴史の結果が変わる。乱数は新たに引かない。次の作業 9 周目で独立の首都の選び方を変え版 23: nextP9.test.ts）', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(22);
    expect(HISTORY_RNG_VERSION).toBeGreaterThanOrEqual(3); // 次の作業 17 周目で 4（nextP17.test.ts で確かめる）
  });
});

describe('適合度の計算', () => {
  const h = hist('isekai');
  const st = staticSuitability(h.world, h.map);

  it('静的な要素は 0〜1、水源の根拠は灌漑・湖岸・河口・大河のいずれか（海岸だけは数えない）', () => {
    for (let i = 0; i < st.length; i++) {
      for (const v of Object.values(st[i].parts)) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
      const p = h.map.provinces[i];
      expect(st[i].water.any).toBe(st[i].water.irrigable || st[i].water.lake || st[i].water.mouth || st[i].water.bigRiver);
      expect(st[i].water.mouth).toBe(p.riverMouth);
      expect(st[i].water.lake).toBe(p.lakeCells.length > 0);
    }
  });

  it(`乾燥気候で水源の根拠がない州は合計 × ${ARID_NO_WATER}（同じ要素の値なら、水源のある州より明確に低い）`, () => {
    const all = h.map.provinces.map((p) => p.id);
    const sc = realmSuitability(h.world, h.map, 'kingdom', all, snapshotAt(h, 2000).population, new Float32Array(all.length));
    let dry = 0;
    for (const s of sc) {
      const x = st[s.province];
      const sum = Object.values(s.contrib).reduce((a, b) => a + b, 0);
      if (x.arid && !x.water.any) { dry++; expect(s.aridFactor).toBe(ARID_NO_WATER); expect(s.total).toBeCloseTo(sum * ARID_NO_WATER, 12); }
      else { expect(s.aridFactor).toBe(1); expect(s.total).toBeCloseTo(sum, 12); }
    }
    expect(dry).toBeGreaterThan(0);
  });

  it('政体の重みの倍率は表のとおり（王国 = 人口・中心、教国 = 聖地、魔導国 = 魔導適性・魔石、商業共和国 = 港・交易、辺境伯領 = 守り）', () => {
    expect(weightsFor('theocracy').sanctuary).toBeCloseTo(SUIT_WEIGHTS.sanctuary * 3, 12);
    expect(weightsFor('arcane').arcane).toBeCloseTo(SUIT_WEIGHTS.arcane * 3, 12);
    expect(weightsFor('merchant').harbor).toBeCloseTo(SUIT_WEIGHTS.harbor * 2, 12);
    expect(weightsFor('march').defense).toBeCloseTo(SUIT_WEIGHTS.defense * 3, 12);
    expect(weightsFor('kingdom').centrality).toBeCloseTo(SUIT_WEIGHTS.centrality * (KIND_WEIGHT_MULT.kingdom.centrality ?? 1), 12);
  });

  it('遷都の天秤: 据え置き = 適合度 × (1 + 上乗せ)、候補 = 適合度 × 保有年数の割引 − 費用、首都の年数が足りなければ移さない', () => {
    const s = (province: number, total: number) => ({ province, total, parts: {} as never, contrib: {} as never, aridFactor: 1 });
    const scores = [s(1, 0.5), s(2, 0.9)];
    const b = relocationBalance(scores, 1, () => 300, () => 500, 200)!;
    expect(b.stay).toBeCloseTo(0.5 * (1 + STAY_BONUS), 12);
    expect(b.candidate!.value).toBeCloseTo(0.9 * holdFactor(300) - moveCost(500), 12);
    expect(b.move).toBe(true);
    expect(relocationBalance(scores, 1, () => 300, () => 500, STAY_MIN_YEARS - 10)!.move).toBe(false);
    // 取ったばかりの州は割引が大きい（0.9 × 0.5 − 費用 < 0.675）
    expect(relocationBalance(scores, 1, () => 0, () => 500, 200)!.move).toBe(false);
  });
});

describe('歴史の首都の選び方', () => {
  it('isekai: 天秤による遷都（chosen）が記録され、題・段・分岐の結果がすべて照合される（照合できない段 0）', () => {
    const h = hist('isekai');
    const ch = h.events.map((e, k) => ({ e, k })).filter((x) => x.e.kind === 'relocate' && x.e.relocation === 'chosen');
    expect(ch.length).toBeGreaterThan(3);
    for (const { e, k } of ch) {
      const v = verifyEventRecord(h, k);
      expect(v.titleProblem, e.title).toBeNull();
      expect(v.unverified, e.title).toEqual([]);
      expect(v.computed.some((t) => t.endsWith('に遷都する'))).toBe(true);
      const br = branchIssues(e, byIdOf(e), (p) => h.polities[p]?.name ?? '', h)!;
      expect(br.checked, e.title).toBe(true);
      expect(br.problems, e.title).toEqual([]);
      // 遷都の後の記録の首都が遷都先で、旧首都は国内に残る
      const after = snapshotAt(h, e.year);
      expect(after.capital[e.polities[0]]).toBe(e.province);
      // 首都の変遷にも chosen の移動として出る
      const m = capitalMoves(h, e.polities[0], e.year).moves.find((x) => x.year === e.year);
      expect(m?.cause, e.title).toBe('chosen');
      expect(m!.reasons.some((c) => c.nature === 'computed' && c.text.includes('据え置きの値'))).toBe(true);
    }
  });

  it('反例: 天秤の値・保有年数・遷都先を書き換えると、分岐の結果の照合で問題になる', () => {
    const h = hist('isekai');
    const e = h.events.find((x) => x.kind === 'relocate' && x.relocation === 'chosen')!;
    const name = (p: number) => h.polities[p]?.name ?? '';
    const mut = (fn: (f: Fact) => Fact): HistEvent => ({ ...e, facts: e.facts!.map(fn) });
    const probs = (x: HistEvent) => branchIssues(x, byIdOf(x), name, h)!.problems;
    // 遷都先の値を据え置きの値より下に
    expect(probs(mut((f) => (f.label.startsWith('遷都先の値') ? { ...f, value: 0 } : f))).length).toBeGreaterThan(0);
    // 保有年数を偽る（割引の式・記録と合わない）
    expect(probs(mut((f) => (f.label.startsWith('遷都先の州を保有した年数') ? { ...f, value: f.value + 50 } : f))).length).toBeGreaterThan(0);
    // 首都の年数を基準未満に
    expect(probs(mut((f) => (f.label.startsWith('今の首都を首都にしてからの年数') ? { ...f, value: STAY_MIN_YEARS - 10 } : f))).length).toBeGreaterThan(0);
    // 遷都先の州を別の州に
    const other = h.map.provinces.findIndex((_, i) => i !== e.province);
    expect(probs({ ...e, province: other }).length).toBeGreaterThan(0);
  });

  // 次の作業 53 周目（版 35）の CI 失敗: alpha 2000 年のホイン（1960 年にムヤンニンの内戦で分立）が若い分立の拠点の型に当たった。
  // 選定時の値を追うと、元の国 10 州のうち内戦の拠点の候補（首都から到達範囲の半分より遠く、人口が STATE_POP の半分を超える州）は州 492 の 1 つだけで、
  // その州が乾燥・水源なしだった。倍率を掛けても選べる州がほかになく、拠点選びの誤りではない（docs/fix-report.md 次の作業 53 周目 12 節）。
  // 件数の上限にはせず、当たる国を名指しで固定し、避けられなかったこと（候補も領土も全部が乾燥・水源なし）を記録から計算し直して確かめる
  const YOUNG_SPLIT: Record<string, string[]> = { alpha: ['2000 ホイン'], bravo: [], charlie: [] };
  /** 内戦の拠点の候補を記録から計算し直す: 人口は内戦の年の記録（選定時の値と同じ）、領土・首都からの日数・到達範囲は 1 ターン前の記録 */
  const civilSeatCandidates = (h: History, e: HistEvent) => {
    const from = e.split!.from, before = e.year - HISTORY_STEP, r = adminReach(h, from, before)!, pop = snapshotAt(h, e.year).population;
    const land = realmOf(h, from, before);
    // 領土がこのターンの内戦の前に動いていないこと（動いていれば、この計算し直しは使えない）
    expect(land.length).toBe(e.facts!.find((f) => f.label === '国の州数')!.value);
    expect(e.moves!.every((m) => land.includes(m.p))).toBe(true);
    return land.filter((i) => (r.days.get(i) ?? Infinity) > r.reach * CO_RULE.rivalReach && pop[i] > STATE_POP * CO_RULE.rivalPop);
  };

  it.each(['alpha', 'bravo', 'charlie'])('%s: 乾燥気候で水源の根拠がない首都は、領内に水源の根拠のある州も乾燥気候でない州もない国だけ（監査 C38 の残り）', (seed) => {
    const h = hist(seed);
    const st = staticSuitability(h.world, h.map);
    const aw = (i: number) => st[i].arid && !st[i].water.any;
    const youngSplit: string[] = [];
    let dry = 0;
    for (const year of [1000, 2000, 3000]) {
      const s = snapshotAt(h, year);
      for (let id = 0; id < s.capital.length; id++) {
        const cap = s.capital[id];
        if (cap < 0 || !(st[cap].arid && !st[cap].water.any)) continue;
        dry++;
        const realm = realmOf(h, id, year);
        // 次の作業 9 周目（版 23 の alpha 3000 年のアル）: 内戦で分立した地方政権の首都は拠点の州（人口と距離で選ぶ。版 22 から変えていない規則）で、
        // 成立から STAY_MIN_YEARS 年未満は任意の遷都の判定に入らないので、乾燥で水源のない拠点が首都のまま残る。前提（内戦の分立で成立・首都が
        // 起源の州のまま・首都の年数が基準未満）を確かめたものだけを分けて数え、それ以外は従来どおり領内のすべてが乾燥で水源なしであること。
        // 分立の拠点の選び方に適合度を使うかは次周の論点（docs/fix-report.md 次の作業 9 周目）
        const p = h.polities[id];
        const label = `${year} ${p.name}`;
        // 領土の全部が乾燥・水源なしであることは、分立の拠点にも同じに求める（53 周目の CI 修正まで、分立の拠点はこの検査を飛ばしていた）
        expect(realm.every(aw), `${seed} ${label}`).toBe(true);
        const war = cap === p.originProvince && year - p.founded < STAY_MIN_YEARS
          ? h.events.find((e) => e.year === p.founded && e.kind === 'civilwar' && (e.split?.parties.includes(id) ?? false)) : undefined;
        if (!war) continue;
        youngSplit.push(label);
        const cands = civilSeatCandidates(h, war);
        expect(cands, `${seed} ${label} 拠点が候補にない`).toContain(cap);
        expect(cands.filter((i) => !aw(i)), `${seed} ${label} 乾燥・水源なしでない候補があった`).toEqual([]);
        expect(war.moves!.filter((m) => m.to === id).every((m) => aw(m.p)), `${seed} ${label} 分立した時の領土`).toBe(true);
      }
    }
    // 該当の件数は監査の写しで alpha 2・bravo 1・charlie 1（docs/fix-report.md 次の作業 8 周目）。0 件になってもよい
    // 次の作業 9 周目: 版 23 の alpha は全州乾燥・水源なしの国 3（1000/2000/3000 年の延べ）＋若い分立の拠点 1。上限は従来の区分（全州乾燥）に掛け、分立の拠点は別に 1 件まで
    expect(dry - youngSplit.length).toBeLessThanOrEqual(3);
    // 次の作業 10 周目（版 24）: 分立の拠点の点数に乾燥・水源なしの倍率を掛けたので、若い分立の拠点の型（版 23 の alpha アル）は 0 件になった。
    // 53 周目（版 35）から、避けられなかった alpha のホインだけを名指しで認める（YOUNG_SPLIT）。ほかの国が当たる・ホインが消えると落ちる
    // 経路別の検査は nextP10.test.ts
    expect(youngSplit).toEqual(YOUNG_SPLIT[seed]);
  });

  it('決定論: 同じ世界から同じ首都の列・遷都の記録になる（保存・再開の再生と同じ）', () => {
    const w = generateWorld({ seed: 'isekai', terrainVersion: 3 });
    const a = simulateHistory(w, { historySeed: 'p8-repeat' });
    const b = simulateHistory(w, { historySeed: 'p8-repeat' });
    expect(a.snapshots.map((s) => Array.from(s.capital).join(',')).join('|')).toBe(b.snapshots.map((s) => Array.from(s.capital).join(',')).join('|'));
    expect(a.events.filter((e) => e.kind === 'relocate').map((e) => e.id)).toEqual(b.events.filter((e) => e.kind === 'relocate').map((e) => e.id));
  });
});

describe('首都の詳細（capitalInfo）の理由は計算値から', () => {
  const h = hist('isekai');
  const Y = 2000;
  const s = snapshotAt(h, Y);
  const alive = [...s.capital.keys()].filter((id) => s.capital[id] >= 0);

  it('適合度・国内の順位・遷都の天秤は、この年の記録から計算し直した値と一致し、選び方の規則に「使っていない」と書かない', () => {
    expect(alive.length).toBeGreaterThan(3);
    for (const id of alive) {
      const c = capitalInfo(h, id, Y)!;
      const realm = realmOf(h, id, Y);
      const tr = h.trade.length ? (() => { let best = h.trade[0]; for (const t of h.trade) if (t.year <= Y) best = t; return best.traffic; })() : new Float32Array(h.map.provinces.length);
      const sc = realmSuitability(h.world, h.map, h.polities[id].kind, realm, s.population, tr);
      const me = sc.find((x) => x.province === c.province)!;
      expect(c.suitability.score.total).toBeCloseTo(me.total, 12);
      expect(c.suitability.rank).toBe(1 + sc.filter((x) => x.total > me.total).length);
      const f = c.facts.find((x) => x.ref?.id === `capital:${id}@${Y}/suitability`)!;
      expect(f.nature).toBe('computed');
      expect(f.text).toContain(`国内 ${realm.length} 州のうち ${c.suitability.rank} 位`);
      if (c.suitability.balance) expect(c.suitability.balance.stay).toBeCloseTo(me.total * (1 + STAY_BONUS), 12);
      if (c.suitability.balance?.candidate) expect(c.facts.some((x) => x.ref?.id === `capital:${id}@${Y}/balance`)).toBe(true);
      for (const r of c.rule) { expect(r.nature).toBe('model'); expect(r.text).not.toContain('首都の選び方に使っていない'); }
      expect(c.rule.some((r) => r.text.includes('首都の適合度') && r.text.includes('仮置き'))).toBe(true);
      // 立地の因果の文は解釈のまま（計算した因果として断定しない）
      for (const x of c.chain) if (/交易路の結節点|水運|灌漑農耕の余剰|守りやすい地形が都/.test(x.text)) expect(x.nature).toBe('inference');
    }
  });

  it('乾燥気候の首都は、水源の根拠（または「なし」）を計算値として示す', () => {
    let n = 0;
    for (const seed of ['isekai', 'alpha']) {
      const hh = hist(seed);
      const st = staticSuitability(hh.world, hh.map);
      for (const year of [1000, 2000, 3000]) {
        const sn = snapshotAt(hh, year);
        for (let id = 0; id < sn.capital.length; id++) {
          const cap = sn.capital[id];
          if (cap < 0 || !st[cap].arid) continue;
          n++;
          const f = capitalInfo(hh, id, year)!.facts.find((x) => x.ref?.id === `capital:${id}@${year}/water`)!;
          expect(f.text).toMatch(/乾燥気候（(砂漠気候 BW|ステップ気候 BS)）。水源の根拠: /);
          expect(f.text.includes('なし')).toBe(!st[cap].water.any);
        }
      }
    }
    expect(n).toBeGreaterThan(0);
  });
});
