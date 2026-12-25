// 次の作業 50 周目（docs/fix-report.md 次の作業 50 周目）: 勝った側の戦争の費用と疲弊・力で取った土地の統合の時間（歴史の計算。版 32・乱数版 4）と、49 周目の P2 3 件・分岐カードの呼び名の後始末。
// 全部の戦争・全部の記録年の照合は監査 C243〜C250
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CrystalSpreadBody } from '../../components/CrystalBalance';
import { NationCohesion } from '../../components/NationCohesion';
import { UNMODELED_RECORD_TERMS } from '../claimAudit';
import { buildPhase1, newPhase1 } from '../continentSpec';
import { balanceTable, crystalBalance, crystalMarket, tradeText } from '../crystalBalance';
import { CRYSTAL_TIMING_LABEL, crystalTiming } from '../crystalOrigin';
import { unpaidOf } from '../crystalTrade';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, MIL_DEMAND, simulateHistory, snapshotAt, type HistEvent, type History, type ProvinceMove, type Snapshot } from '../history';
import { HistorySession, parseSave, saveMismatch } from '../historySession';
import { OPEN_RULE, openLands, openWhy } from '../nationCohesion';
import { IG, WC, integrate, integrationYears, restFatigue, warCostShares, warCostSize, type IntegrationInputs, type WarCostInputs } from '../warCost';
import { explainWealth, minusTerms } from '../wealth';
import { generateWorld } from '../world';

let cached: History | undefined;
const isekai = () => (cached ??= simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 })));
const alive = (h: History, y: number) => [...snapshotAt(h, y).capital].flatMap((c, i) => (c >= 0 ? [i] : []));
const wars = (h: History) => h.events.filter((e) => e.kind === 'war' && e.roles);
const total = (xs: ArrayLike<number>) => Array.from(xs).reduce((a, b) => a + b, 0);
const BAD = /繁栄|衰退|停滞|弱体|崩れ|NaN|Infinity|undefined|null/;

it('歴史の計算が変わったので版 32 から。乱数は引かないので乱数版は 4 のまま', () => {
  expect([HISTORY_ENGINE_VERSION >= 32, HISTORY_RNG_VERSION]).toEqual([true, 4]); // 次の作業 51 周目で 33（nextP51.test.ts で確かめる）
  expect(readFileSync('src/engine/warCost.ts', 'utf8')).not.toMatch(/Rng|Math\.random|\.fork\(|\.next\(/);
  expect(isekai().engineVersion).toBe(HISTORY_ENGINE_VERSION);
});

describe('費用の式', () => {
  const even: WarCostInputs = { ratio: 1, winnerPeople: 1e6, loserPeople: 1e6, days: 0, reach: 40, fatigue: 0 };
  const size = (x: Partial<WarCostInputs>) => warCostSize({ ...even, ...x });
  it('互角・同じ規模・首都での戦い・疲弊なしで 1（人口の 3% = 攻めて敗れた国と同じ）', () => {
    expect(size({})).toBeCloseTo(1, 12);
    expect(warCostShares(1)).toEqual({ people: 0.03, wealth: 0.2, crystalYears: 10 });
  });
  it('兵力で勝るほど減り、相手が大きい・遠い・戦争が続くほど増える。負にならず、上限で止まる', () => {
    const falling = [0.5, 1, 1.5, 2, 5, 50].map((ratio) => size({ ratio }));
    for (let k = 1; k < falling.length; k++) expect(falling[k]).toBeLessThan(falling[k - 1]);
    for (const xs of [[0, 1e5, 5e5, 1e6].map((loserPeople) => size({ loserPeople })), [0, 20, 40, 80].map((days) => size({ days })), [0, 0.5, 1.5].map((fatigue) => size({ fatigue }))]) {
      for (let k = 1; k < xs.length; k++) expect(xs[k]).toBeGreaterThan(xs[k - 1]);
      expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    }
    expect(size({ loserPeople: 9e6 })).toBe(size({})); // 相手の規模は、同じ規模で頭打ち
    expect(size({ days: Infinity })).toBe(size({ days: 40 * WC.farMax })); expect(size({ winnerPeople: 0 })).toBe(0);
    expect(warCostShares(1e9)).toMatchObject({ people: WC.peopleMax, wealth: WC.wealthMax });
  });
  it('疲弊は戦争がなければ減り続け、0 に近づく', () => {
    let v: number = WC.fatigueAdd * 4; const first = v;
    for (let k = 0; k < 10; k++) { const w = restFatigue(v); expect(w).toBeLessThan(v); expect(w).toBeGreaterThan(0); v = w; }
    expect(v).toBeLessThan(0.03 * first);
  });
});

describe('統合の式', () => {
  const near: IntegrationInputs = { sameCulture: true, barrier: 0, days: 0, reach: 40, traffic: 0 };
  const years = (x: Partial<IntegrationInputs>) => integrationYears({ ...near, ...x });
  it('言葉が違う・境が越えにくい・遠いほど遅く、交易が多いほど早い', () => {
    expect(years({})).toBe(IG.years);
    for (const x of [{ sameCulture: false }, { barrier: 0.5 }, { days: 20 }]) expect(years(x)).toBeGreaterThan(years({}));
    expect(years({ traffic: 0.5 })).toBeLessThan(years({})); expect(Number.isFinite(years({ days: Infinity, barrier: 1, sameCulture: false }))).toBe(true);
  });
  it('どんな土地でも時間とともに進み、1 で止まる', () => {
    const slow = years({ days: Infinity, barrier: 1, sameCulture: false }); let v: number = IG.start, k = 0;
    while (v < 1 && k < 200) { const w = integrate(v, slow, 10); expect(w).toBeGreaterThan(v); v = w; k++; }
    expect(v).toBe(1); expect(integrate(1, slow, 10)).toBe(1);
  });
});

describe('歴史の中の費用', () => {
  it('どの戦争にも費用の記録があり、式と合う。勝った側の費用と、敗れた側の損失を重ねない', () => {
    const h = isekai(); let atk = 0, def = 0, spent = 0;
    for (const e of wars(h)) {
      const c = e.warCost!, x = warCostShares(warCostSize(c));
      expect(c.winner).toBe(e.success ? e.roles!.attacker : e.roles!.defender);
      expect(c.size).toBeCloseTo(warCostSize(c), 9); expect(c.wealthShare).toBeCloseTo(x.wealth, 9);
      expect(Math.min(c.size, c.people, c.wealthShare, c.crystal, c.field, c.beaten)).toBeGreaterThanOrEqual(0);
      expect(c.crystalWant).toBeCloseTo(x.crystalYears * MIL_DEMAND * c.winnerPeople, 12); expect(c.crystal).toBeLessThanOrEqual(c.crystalWant * (1 + 1e-9));
      // 州の人口は単精度で引くので、国の人口の 100 万分の 1 まで許す
      const tol = 1e-6 * (c.winnerPeople + c.loserPeople) + 1;
      expect(c.people).toBeLessThanOrEqual(x.people * c.winnerPeople + tol);
      if (e.success) { atk++; expect(c.beaten).toBe(0); expect(Math.abs(c.people - x.people * c.winnerPeople)).toBeLessThanOrEqual(tol); }
      else { def++; expect(Math.abs(c.beaten - 0.03 * c.loserPeople)).toBeLessThanOrEqual(tol); }
      if (c.crystal > 0) spent++;
    }
    for (const n of [atk, def, spent]) expect(n).toBeGreaterThan(0);
  });
  it('人口: 移動の後の合計 − 初接触の減少 − 疫病の死者（53 周目） − 戦争の損失 = 記録の人口の合計', () => {
    const h = isekai(); let seen = 0;
    for (const t of h.migrationTurns!) {
      const s = snapshotAt(h, t.year), sick = (h.oceanRoutes ?? []).flatMap((r) => r.contacts ?? []).filter((c) => c.year === t.year).reduce((a, c) => a + c.before - c.after, 0);
      const war = wars(h).filter((e) => e.year === t.year).reduce((a, e) => a + e.warCost!.people + e.warCost!.field + e.warCost!.beaten, 0);
      const plague = (h.epidemics ?? []).flatMap((e) => e.hits).filter((x) => x.turn === t.year).reduce((a, x) => a + x.lost, 0);
      if (war > 0) seen++;
      expect(Math.abs(t.popAfter - sick - plague - war - total(s.population))).toBeLessThanOrEqual(1e-7 * t.popAfter + 1);
    }
    expect(seen).toBeGreaterThan(10);
  });
  it('疲弊: 前の値 × 0.7 に、戦争 1 回ごとに 0.5 を足した値。戦わない期間は必ず減る', () => {
    const h = isekai(), S = h.snapshots; let rest = 0;
    for (let k = 1; k < S.length; k++) for (const id of alive(h, S[k].year)) {
      const n = wars(h).filter((e) => e.year === S[k].year && (e.roles!.attacker === id || e.roles!.defender === id)).length, was = S[k - 1].fatigue[id] ?? 0;
      expect(S[k].fatigue[id]).toBeCloseTo(was * WC.fatigueKeep + n * WC.fatigueAdd, 4);
      if (n === 0 && was > 1e-6) { // 単精度の記録なので、0 にごく近い値は比べない
 rest++; expect(S[k].fatigue[id]).toBeLessThan(was); }
    }
    expect(rest).toBeGreaterThan(10);
  });
  it('魔石: 出来事の合計が国の記録と合い、国の収支の表に行が出る', () => {
    const h = isekai(); let shown = 0;
    for (const s of h.snapshots) for (const id of alive(h, s.year)) {
      const sum = wars(h).filter((e) => e.year === s.year && e.warCost!.winner === id).reduce((a, e) => a + e.warCost!.crystal, 0);
      expect(Math.abs(s.crystalWarUse[id] - sum)).toBeLessThanOrEqual(1e-6 * sum);
      if (sum > 0 && shown < 5) { shown++; const b = crystalBalance(h, id, s.year)!; expect(b.useWar).toBe(s.crystalWarUse[id]); expect(balanceTable(b).flow.find((x) => x.key === 'war')!.value).toBe(b.useWar); }
    }
    expect(shown).toBeGreaterThan(0);
  });
});

describe('歴史の中の統合', () => {
  /** その年に州 i が最後に移った記録と、それが力によるものか */
  const lastMoves = (h: History) => {
    const out = new Map<string, { m: ProvinceMove; forced: boolean }>();
    const put = (year: number, m: ProvinceMove, forced: boolean) => { const q = out.get(`${year}:${m.p}`); if (!q || m.seq > q.m.seq) out.set(`${year}:${m.p}`, { m, forced }); };
    for (const e of h.events) for (const m of e.moves ?? []) put(e.year, m, e.kind === 'war' || e.kind === 'annex');
    for (const m of h.expansions ?? []) put(m.year, m, false);
    return out;
  };
  it('力で取られた年は 30%、自ら立った国・無主の土地は 100%。持ち主が続けば増えるだけ', () => {
    const h = isekai(), S = h.snapshots, last = lastMoves(h); let start = 0, grow = 0, done = 0;
    for (let k = 1; k < S.length; k++) for (let i = 0; i < S[k].owner.length; i++) {
      const v = S[k].integration[i], q = last.get(`${S[k].year}:${i}`), was = S[k - 1].integration[i];
      if (q) { if (q.forced) start++; expect(v).toBe(q.forced ? Math.fround(IG.start) : 1); continue; }
      if (was < 1) { grow++; expect(v).toBeGreaterThan(was); if (v === 1) done++; } else expect(v).toBe(1);
    }
    for (const n of [start, grow, done]) expect(n).toBeGreaterThan(0);
  });
  it('届かない富は、稼いだ富を超えない。富の内訳の式と文に出る', () => {
    const h = isekai(); let open = 0, spend = 0;
    for (const s of h.snapshots) for (const id of alive(h, s.year)) {
      const made = s.tradeWealth[id] + s.magiWealth[id];
      expect(s.integrationLoss[id]).toBeGreaterThanOrEqual(0); expect(s.integrationLoss[id]).toBeLessThanOrEqual(made * (1 - IG.start) * (1 + 1e-5) + 1e-9);
      expect(s.warSpend[id]).toBeGreaterThanOrEqual(0);
      expect(s.wealth[id]).toBeCloseTo(made - s.integrationLoss[id] + s.crystalIncome[id] - s.warSpend[id], 4);
      if (s.integrationLoss[id] > 0.01 && open++ < 3) expect(explainWealth(h, id, s.year)!.chain.join('')).toContain('税がまだ全部は中央に届かない');
      if (s.warSpend[id] > 0.01 && spend++ < 3) expect(explainWealth(h, id, s.year)!.chain.join('')).toContain('戦費');
    }
    expect(open).toBeGreaterThan(0); expect(spend).toBeGreaterThan(0);
    expect(minusTerms({ unreached: 0, warSpend: 0 }, 2)).toBe(''); expect(minusTerms({ unreached: 0.001, warSpend: 0.5 }, 2)).toBe(' − 統合の途中で届かない分 0.01 未満 − 戦費 0.50');
  });
  it('兵も税と同じ度合いで減る（兵力の式に掛けている）', () => {
    expect(readFileSync('src/engine/history.ts', 'utf8')).toContain('* loyal * integ[i];');
  });
  it('「まとまり」に、途中の土地・理由・目安の年数・疲弊が出る', () => {
    const h = isekai(); let seen = 0;
    for (const y of [1000, 2000, 3000]) for (const id of alive(h, y)) {
      const o = openLands(h, id, y)!, s = snapshotAt(h, y);
      expect(o.lands.map((x) => x.province).sort((a, b) => a - b)).toEqual([...s.owner].flatMap((v, i) => (v === id && s.integration[i] < 1 ? [i] : [])));
      if (!o.lands.length || seen >= 5) continue;
      seen++;
      expect(o.mean!).toBeGreaterThan(0); expect(o.mean!).toBeLessThan(1); for (const x of o.lands) { expect(x.left).toBeGreaterThan(0); expect(openWhy(x)).not.toMatch(BAD); }
      const t = renderToStaticMarkup(createElement(NationCohesion, { h, id, year: y }));
      for (const q of ['cohesion-open', 'open-land', 'war-fatigue', '統合の途中の土地']) expect(t).toContain(q);
      expect(t.replace(/<[^>]+>/g, '')).not.toMatch(/NaN|undefined|Infinity|州(?!都)/);
    }
    expect(seen).toBeGreaterThan(0);
    expect(OPEN_RULE).not.toMatch(BAD); expect(OPEN_RULE).not.toMatch(UNMODELED_RECORD_TERMS);
  });
});

it('費用も統合も止めると、費用・疲弊・途中の土地がどこにも残らない', () => {
  const h = simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }), { warCost: false, integration: false });
  expect(wars(h).every((e) => e.warCost === undefined)).toBe(true);
  for (const s of h.snapshots) expect([total(s.warSpend), total(s.crystalWarUse), total(s.fatigue), total(s.integrationLoss), s.integration.every((v) => v === 1)]).toEqual([0, 0, 0, 0, true]);
});

it('保存: 選択の再生で同じ費用・統合になる。版 31 の保存は読めて、版の違いを示す', () => {
  const spec = newPhase1({ seed: 'isekai', terrainVersion: 3 }), world = buildPhase1(spec), s = new HistorySession(world, spec);
  s.advance({ untilYear: 700 }, { auto: true });
  const save = parseSave(JSON.parse(JSON.stringify(s.save())))!, again = HistorySession.restore(world, save), look = (x: HistorySession) => x.history!.snapshots.map((q) => [[...q.fatigue], [...q.integration], [...q.wealth]]);
  expect([saveMismatch(save), save.engine]).toEqual([null, HISTORY_ENGINE_VERSION]);
  expect(look(again)).toEqual(look(s));
  expect(s.history!.events.some((e: HistEvent) => e.warCost)).toBe(true);
  expect(saveMismatch(parseSave({ ...save, engine: 31 })!)).toContain(`保存時 31 → 今 ${HISTORY_ENGINE_VERSION}`);
});

describe('49 周目の P2', () => {
  it('P2-1: 不足の埋まった割合は、分子も分母も表示年まで残った国で数える', () => {
    const h = isekai(); let gone = 0;
    for (const s of h.snapshots) {
      if (!s.crystalDeals.length) continue;
      const m = crystalMarket(h, s.year), got = s.crystalDeals.reduce((a, d) => a + (s.capital[d.to] >= 0 ? d.sent - d.lost : 0), 0);
      expect(m.gotAlive).toBeCloseTo(got, 12); expect(m.gotAlive).toBeLessThanOrEqual(m.got * (1 + 1e-9)); expect(m.gotAlive).toBeLessThanOrEqual(m.lackBefore * (1 + 1e-4));
      expect(m.got).toBeCloseTo(m.sent - m.lost, 12);
      if (m.gotAlive < m.got) gone++;
    }
    // 買った国が同じ期間に滅びた実例がこの歴史になくても、式が分けて数えることを作った記録で確かめる
    const s = h.snapshots.find((x) => x.crystalDeals.length)!, d = s.crystalDeals[0], fake = { ...h, snapshots: h.snapshots.map((x) => (x === s ? { ...x, capital: x.capital.map((c, i) => (i === d.to ? -1 : c)) } : x)) } as History, m = crystalMarket(fake, s.year);
    expect(m.got).toBeCloseTo(s.crystalDeals.reduce((a, x) => a + x.sent - x.lost, 0), 12);
    expect(m.gotAlive).toBeCloseTo(s.crystalDeals.reduce((a, x) => a + (x.to !== d.to && s.capital[x.to] >= 0 ? x.sent - x.lost : 0), 0), 12);
    expect(gone).toBeGreaterThanOrEqual(0);
  });
  it('P2-2: 鉱床を得たターンの配分の説明が、備蓄・輸入・両方・なしを書き分ける', () => {
    const h = isekai();
    const found = h.snapshots.flatMap((s, k) => (k === 0 || k % 3 ? [] : alive(h, s.year).map((id) => ({ s, k, id })))).find((x) => crystalTiming(h, x.id, x.s.year)?.kind === 'acquiredThisTurn');
    expect(found).toBeDefined();
    const { s, k, id } = found!, other = alive(h, s.year).find((x) => x !== id)!, name = h.polities[other].name;
    // 備蓄と輸入の組み合わせだけを差し替えた記録
    const set = (a: Float32Array, v: number) => a.map((x, i) => (i === id ? v : x));
    const make = (reserve: number, bought: boolean): History => {
      const now: Partial<Snapshot> = { crystalDeals: bought ? [{ from: other, to: id, days: 10, sent: 2e-6, lost: 1e-6, pay: 0.01 }] : [], crystalUse: set(s.crystalUse, reserve || bought ? 0.5 : 0), crystalMilUse: set(s.crystalMilUse, reserve || bought ? 0.5 : 0) };
      return { ...h, snapshots: h.snapshots.map((x, j) => (j === k ? { ...x, ...now } : j === k - 1 ? { ...x, crystalReserve: set(x.crystalReserve, reserve) } : x)) } as History;
    };
    const text = (reserve: number, bought: boolean) => { const t = crystalTiming(make(reserve, bought), id, s.year)!; expect([t.kind, t.confirmed]).toEqual(['acquiredThisTurn', true]); return t.text; };
    expect(text(1e-6, true)).toContain(`配分はターンの初めの備蓄と、${name}からこのターンに届いた輸入から`);
    expect(text(1e-6, false)).toContain('配分はターンの初めの備蓄から'); expect(text(1e-6, false)).not.toContain('輸入');
    expect(text(0, true)).toContain(`備蓄も 0 で、配分は${name}からこのターンに届いた輸入から`); expect(text(0, true)).not.toContain('配分はない');
    expect(text(0, false)).toContain('輸入もなく、配分はない');
    expect(CRYSTAL_TIMING_LABEL.reserveOnly).toContain('輸入'); expect(CRYSTAL_TIMING_LABEL.reserveOnly).not.toContain('だけ');
  });
  it('P2-3: 決めた対価と、富から引かれた額の差を出す', () => {
    expect([unpaidOf(2, -2), unpaidOf(2, -0.5), unpaidOf(2, 0), unpaidOf(0, 0.3)]).toEqual([0, 1.5, 2, 0]);
    expect(unpaidOf(2, Math.fround(-1.9999999))).toBe(0); // 単精度の丸めは差としない
    const h = isekai(); let sold = 0;
    for (const s of h.snapshots) {
      if (!s.crystalDeals.length) continue;
      const m = crystalMarket(h, s.year); sold++;
      expect(m.paid).toBeLessThanOrEqual(m.pay * (1 + 1e-5) + 1e-9); expect(m.earned).toBeLessThanOrEqual(m.pay * (1 + 1e-5) + 1e-9);
      if (!m.unpaidNations) expect(Math.abs(m.paid - m.pay)).toBeLessThanOrEqual(1e-5 * m.pay + 1e-9);
    }
    expect(sold).toBeGreaterThan(0);
    const s = h.snapshots.find((x) => x.crystalDeals.some((d) => x.capital[d.to] >= 0))!, d = s.crystalDeals.find((x) => s.capital[x.to] >= 0)!, b = crystalBalance(h, d.to, s.year)!;
    expect(tradeText(b).note).toContain('売買の時に決めた額'); expect(tradeText({ ...b, settled: 0 }).note).toContain('払いきれず');
    const html = renderToStaticMarkup(createElement(CrystalSpreadBody, { h, year: s.year }));
    for (const q of ['買った国の富から引かれた額', '売った国の富に入った額']) expect(html).toContain(q);
  });
});

it('分岐カードの呼び名: どのカードも作り終えた所で控えを捨て、出来事の記録の終わりでも捨てる', () => {
  // 段が州の ID に結べることは loopR8・loopR10 の照合で確かめる。ここでは、捨てる処理を通らないカードが増えないことだけを見る
  const src = readFileSync('src/engine/history.ts', 'utf8');
  expect(src.match(/decision: card\(\{/g)).toHaveLength(src.match(/type: 'decision',/g)!.length);
  expect(src).not.toMatch(/decision: \{\n/);
});
