// 次の作業 45 周目（docs/fix-report.md 次の作業 45 周目）: 海の向こうの国・川の上流と下流・交易の通り道への依存、44 周目の P2 3 件（表示だけ。歴史・乱数・保存は変えない）。
// 値の全数の照合は監査 C202〜C209。幅 375 px と広い画面での見え方は、ブラウザで確かめた（fix-report）
import { readFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, REVOLT_POP, SECESSION_POP, politiesAt, secessionPopThreshold, simulateHistory, snapshotAt, type History } from '../history';
import { UNMODELED_RECORD_TERMS } from '../claimAudit';
import { goodsAt } from '../goodsShare';
import { crisisHistory, nationCohesion } from '../nationCohesion';
import { CHOKES, CHOKE_ASSUME, OVERSEAS_NOTE, WATER_LIMIT, WATER_NOTE, chokeText, detourText, landMass, landNeighbors, nationWaterDeps, overseas, partnerText, people, share, tradeDeps, tradeDepsLead, walkShut, waterCells, waterLead, type Choke, type TradeDeps } from '../nationDeps';
import { RT, netOf } from '../tradeRoutes';
import { nationTraits } from '../nationTraits';
import { NationCohesion } from '../../components/NationCohesion';
import { OverseasView, TradeDepsView, WaterDepsView } from '../../components/NationDeps';
import { NeighborRow } from '../../components/NationPopup';

let cached: History | undefined;
// 実例・分布を固定した試験なので、次の作業 49 周目より前の魔石の計算（crystalV30。版 30 と同じ歴史）で読む。版 31 の歴史は監査（6 シード）で確かめる
const isekai = () => (cached ??= simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }), { crystalV30: true }));
const idOf = (name: string) => isekai().polities.find((p) => p.name === name)!.id;
const text = (el: ReactElement) => renderToStaticMarkup(el).replace(/<[^>]+>/g, '');
const YEARS = [1000, 2000, 3000];
const each = (f: (id: number, year: number) => void) => { for (const y of YEARS) for (const { id } of politiesAt(isekai(), y)) f(id, y); };

it('表示だけの変更なので、版 30・乱数版 4 のまま。読み取りは記録を書き換えない', () => {
  expect([HISTORY_ENGINE_VERSION >= 30, HISTORY_RNG_VERSION]).toEqual([true, 4]);
  const h = isekai(), id = idOf('スンビル'), sum = () => JSON.stringify([h.snapshots.map((s) => [...s.owner].reduce((a, b, i) => a + b * i, 0) + [...s.population].reduce((a, b) => a + b, 0)), h.events.length, h.trade.map((t) => [t.edges.length, [...t.traffic].reduce((a, b) => a + b, 0)])]);
  const was = sum();
  overseas(h, id, 3000); nationWaterDeps(h, id, 3000); tradeDeps(h, id, 3000);
  expect(sum()).toBe(was);
});

describe('海の向こうの国', () => {
  it('首都の陸地が違う国だけを、記録のある国とない国に余さず分ける', () => {
    const h = isekai(), mass = landMass(h);
    each((id, y) => {
      const v = overseas(h, id, y)!, cap = snapshotAt(h, y).capital, want = politiesAt(h, y).filter((p) => p.id !== id && mass[cap[p.id]] !== mass[cap[id]]).map((p) => p.id);
      expect([...v.partners.map((x) => x.id), ...v.none].sort((a, b) => a - b)).toEqual(want.sort((a, b) => a - b));
      for (const x of v.partners) { expect(x.linked || x.related).toBe(true); expect(x.linked).toBe(!!x.near || x.ocean.length > 0 || (x.net?.sea ?? 0) > 0); }
    });
  });
  it('海上接続と関係の記録は別の項目で、道があっても記録がなければ「ない」と書く', () => {
    const h = isekai(), v = overseas(h, idOf('スンビル'), 3000)!;
    expect([v.partners.length, v.none.length, v.partners.filter((x) => x.linked).length, v.partners.filter((x) => x.related).length]).toEqual([15, 10, 15, 2]);
    const calm = v.partners.find((x) => x.linked && !x.related)!, t = partnerText(h, calm, 3000);
    expect(t.link.map((r) => r[0])).toEqual(['近海の海路', '外洋の航路', '交易網の道']);
    expect(t.relation.map((r) => r[0])).toEqual(['直の交易', '塩の行き来', '同じ信仰', '接触の記録', '戦争の記録']);
    expect(t.relation.filter(([k]) => k !== '同じ信仰').map((r) => r[1])).toEqual(['ない', 'ない', 'ない', 'ない']);
    expect(t.relation[2][1]).toMatch(/^いいえ/); expect(t.link[2][1]).toMatch(/^届く/);
    expect(OVERSEAS_NOTE).toContain('仲が良いとは限らず'); expect(OVERSEAS_NOTE).toContain('計算にないので、出さない');
  });
  it('接触の記録は、両国がかかわった外洋の出来事だけ。相手から見ても同じ数', () => {
    const h = isekai(); let n = 0;
    each((id, y) => { for (const x of overseas(h, id, y)!.partners) {
      const back = overseas(h, x.id, y)!.partners.find((q) => q.id === id)!; n += x.contacts.length;
      expect(back.contacts).toEqual(x.contacts); expect(back.wars).toEqual(x.wars); expect([back.trade.saltIn, back.trade.saltOut]).toEqual([x.trade.saltOut, x.trade.saltIn]);
      for (const k of x.contacts) { expect(h.events[k].kind).toBe('voyage'); expect(h.events[k].year).toBeLessThanOrEqual(y); expect(h.events[k].polities).toEqual(expect.arrayContaining([id, x.id])); }
    } });
    expect(n).toBeGreaterThan(0);
  });
  it('隣国の欄では、海だけで隣り合う国に「近海を挟む」と出し、陸で接する国には出さない', () => {
    const h = isekai(); let sea = 0, land = 0;
    each((id, y) => { const by = landNeighbors(h, id, y); for (const n of nationTraits(h, id, y)!.neighbors.list) {
      const t = text(createElement(NeighborRow, { h, n, onOpen: () => {}, sea: !by.has(n.id) }));
      expect(t.includes('近海を挟む')).toBe(!by.has(n.id)); if (by.has(n.id)) land++; else sea++;
    } });
    expect(sea).toBeGreaterThan(0); expect(land).toBeGreaterThan(0);
  });
});

describe('川の上流と下流', () => {
  it('水の出どころの割合の和は 1。灌漑で養う人口は、自国・持ち主のない土地・上流の国の和と一致する', () => {
    const h = isekai();
    for (const w of waterCells(h)) { expect([...w.from.values()].reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9); expect(w.lost).toBeGreaterThanOrEqual(0); }
    expect(new Set(waterCells(h).map((w) => w.cell)).size).toBe(waterCells(h).length);
    each((id, y) => {
      const w = nationWaterDeps(h, id, y)!;
      expect(w.own + w.nobody + w.abroad).toBeCloseTo(w.irrigated, 2); expect(w.irrigated).toBeLessThanOrEqual(w.human);
      for (const x of w.systems) expect(x.own + x.nobody + x.up.reduce((a, q) => a + q.people, 0)).toBeCloseTo(x.irrigated, 2);
      expect(new Set(w.systems.map((x) => x.end)).size).toBe(w.systems.length);
    });
  });
  it('上流の国から見た人口と下流の国から見た人口は同じ（二重計上がない）', () => {
    const h = isekai(); let n = 0;
    for (const y of YEARS) {
      const all = new Map(politiesAt(h, y).map((p) => [p.id, nationWaterDeps(h, p.id, y)!]));
      for (const [id, w] of all) for (const x of w.systems) for (const q of x.down) { n++; expect(all.get(q.id)!.systems.find((z) => z.end === x.end)!.up.find((u) => u.id === id)!.people).toBeCloseTo(q.people, 3); }
      const add = (f: (w: NonNullable<ReturnType<typeof nationWaterDeps>>) => number) => [...all.values()].reduce((a, w) => a + f(w), 0);
      expect(add((w) => w.abroad) / add((w) => w.downstream)).toBeCloseTo(1, 9);
    }
    expect(n).toBeGreaterThan(50);
  });
  it('推定であることと、出せないものを書く。0 でない人数や割合を 0 と書かない', () => {
    expect(WATER_NOTE).toMatch(/^推定/); expect(WATER_LIMIT).toMatch(/^出せないもの/);
    expect(waterLead(nationWaterDeps(isekai(), idOf('スンビル'), 3000)!)).toContain('推定で 943.2 万人');
    expect([people(0), people(0.4), people(12), people(25_000)]).toEqual(['0 人', '1 人未満', '12 人', '2.5 万人']);
    expect([share(0), share(0.001), share(0.5), share(0.999), share(1)]).toEqual(['0%', '1% 未満', '50%', '99% 以上', '100%']);
  });
});

describe('交易の通り道への依存（仮定）', () => {
  // 区画 0（国 0）— 1 — 2（国 1）、遠回り 0 — 3 — 2、行き止まりの 4（国 2）は 1 の先だけ
  const arcs = (xs: [number, number, number][]) => { const next: { to: number; days: number }[][] = Array.from({ length: 5 }, () => []); for (const [a, b, d] of xs) { next[a].push({ to: b, days: d }); next[b].push({ to: a, days: d }); } return { next }; };
  const net = arcs([[0, 1, 1], [1, 2, 1], [0, 3, 4], [3, 2, 4], [1, 4, 2]]), owner = [0, -1, 1, -1, 2];
  it('小さい網: 閉じると、代わりの道のある国は日数が延び、ない国は届かない。閉じた区画に着くことはできる', () => {
    const days = (shut: number) => Object.fromEntries(walkShut(net, owner, 0, new Set(), shut).days);
    expect(days(-1)).toEqual({ 1: 2, 2: 3 }); expect(days(1)).toEqual({ 1: 8 });
    expect(walkShut(arcs([[0, 1, 1], [1, 4, 2]]), owner, 0, new Set(), 1).days.size).toBe(0);
    expect(days(4)[2]).toBe(3);
    expect(walkShut(net, owner, 0, new Set([1]), -1).days.has(1)).toBe(false);
  });
  it('閉じないときの日数は、特産の輸出の推定が使う日数と同じ', () => {
    const h = isekai();
    each((id, y) => { const s = snapshotAt(h, y), N = netOf(h, s, RT); expect(new Map(walkShut(N, s.owner, id, N.foes.get(id)!, -1).days)).toEqual(goodsAt(h, y).reach.get(id)!.open); });
  });
  it('届かない国と代わりの道のある国を余さず分け、追加は負にならず、売り買いの内訳の和も合う。幅は基準の値を挟む', () => {
    const h = isekai(); let lost = 0, detour = 0;
    each((id, y) => {
      const t = tradeDeps(h, id, y)!;
      expect(t.chokes.length).toBe(Math.min(CHOKES, t.chokes.length)); expect(t.chokes.map((c) => c.work)).toEqual(t.chokes.map((c) => c.work).sort((a, b) => b - a));
      for (const c of t.chokes) {
        expect(c.lost + c.detour).toBe(c.hit.length); lost += c.lost; detour += c.detour;
        for (const x of c.hit) if (x.after !== null) expect(x.after).toBeGreaterThanOrEqual(x.before - 1e-9);
        expect(c.workLost + c.workFar + c.workKept).toBeCloseTo(c.work, 3); expect(c.work).toBeLessThanOrEqual(t.work * (1 + 1e-9));
        expect(c.range.lost[0]).toBeLessThanOrEqual(c.lost); expect(c.range.lost[1]).toBeGreaterThanOrEqual(c.lost);
        expect(c.range.detour[0]).toBeLessThanOrEqual(c.detour); expect(c.range.detour[1]).toBeGreaterThanOrEqual(c.detour);
      }
    });
    expect(lost).toBeGreaterThan(0); expect(detour).toBeGreaterThan(0);
  });
  it('仮定であることと選び方を文の中に書き、代わりの道がある場合とない場合を書き分ける', () => {
    expect(CHOKE_ASSUME).toMatch(/^もし.*仮定の計算。実際に通れなくなった記録ではない$/);
    const c: Choke = { province: 1, owner: -1, traffic: 0.5, hit: [{ other: 1, before: 2, after: null }, { other: 2, before: 3, after: 10 }], lost: 1, detour: 1, work: 10, workLost: 5, workFar: 2, workKept: 3, salt: 0, range: { lost: [1, 2], detour: [1, 1], added: [7, 9], shown: [7, 9] } };
    const t: TradeDeps = { year: 3000, reach: 4, work: 20, salt: 0, chokes: [c], passed: 3 }, x = chokeText(t, c);
    expect(x.why).toBe('届く 4 か国のうち 2 か国への道が、ここを通る。売り買いの推定では、手間で量って 50% が通る。');
    expect(x.reach).toBe('ここを通れないと仮定すると、1 か国へは交易網の区間に代わりの道がなく、届かない。1 か国へは代わりの道があり、追加は最大で 7 日。');
    expect(x.goods).toContain('届かない分 50%・代わりの道では遠すぎて見合わない分 20%・代わりの道で続けられる分 30%'); expect(x.range).toContain('届かない国 1〜2');
    expect(c.hit.map(detourText)).toEqual(['いまの道 2 日 → 代わりの道なし', 'いまの道 3 日 → 代わりの道 10 日（追加 7 日）']);
    expect(chokeText(t, { ...c, hit: [], lost: 0, detour: 0 }).reach).toContain('変わらない');
    expect(tradeDepsLead(t)).toContain('仮定'); expect(tradeDepsLead({ ...t, reach: 0, chokes: [] })).toContain('届く国はない');
    // この国からは出られないが、他国は売りに来られる場合（避ける相手は売る側の国で決まる）: 「出せない」と書いた下に評価を並べない
    const shut = { ...t, reach: 0 }, only = chokeText(shut, { ...c, hit: [], lost: 0, detour: 0 });
    expect(tradeDepsLead(shut)).toContain('他国がこの国へ売りに来る道はある'); expect(tradeDepsLead(shut)).not.toContain('出せない');
    expect(only.why).toMatch(/^この国から届く国はないので、他国が売りに来る道だけを見た。売り買いの推定では/); expect(only.reach).toContain('他国が売りに来る分だけ');
  });
});

describe('画面', () => {
  it('3 つの見方に、計算していない出来事の語・壊れた数・「州」を書かない。通り道には仮定の断りをいつも出す', () => {
    const h = isekai();
    each((id, y) => {
      const p = { h, id, year: y }, all = [OverseasView, WaterDepsView, TradeDepsView].map((V) => text(createElement(V, p)));
      for (const t of all) { expect(t).not.toMatch(UNMODELED_RECORD_TERMS); expect(t).not.toMatch(/NaN|undefined|Infinity|州(?!都)|スコア|封鎖/); }
      expect(all[1]).toContain('推定'); expect(all[2]).toContain(CHOKE_ASSUME);
    });
  });
  it('川の表は、灌漑で養う人がいる水系だけに出し、いない水系は上流の国の名前だけを 1 行で出す', () => {
    const h = isekai(); let line = 0;
    each((id, y) => {
      const xs = nationWaterDeps(h, id, y)!.systems.slice(0, 3), t = renderToStaticMarkup(createElement(WaterDepsView, { h, id, year: y })), n = (k: string) => t.split(`data-testid="${k}"`).length - 1;
      expect(n('water-system')).toBe(xs.length); expect(n('water-up')).toBe(xs.filter((x) => x.irrigated > 0).length);
      expect(n('water-up-none')).toBe(xs.filter((x) => x.flux > 0 && !(x.irrigated > 0)).length); line += n('water-up-none');
    });
    expect(line).toBeGreaterThan(0);
  });
  it('海の相手は、海上接続と関係の記録を別の欄に出す。国のない年は値を出さない', () => {
    const h = isekai(), id = idOf('スンビル'), t = renderToStaticMarkup(createElement(OverseasView, { h, id, year: 3000 }));
    expect(t.match(/data-testid="overseas-partner"/g)).toHaveLength(5); expect(t.match(/海上接続（道があるか）/g)).toHaveLength(5); expect(t.match(/関係の記録（何があったか）/g)).toHaveLength(5); expect(t).toContain('ほか 10 か国も見る');
    for (const V of [OverseasView, WaterDepsView, TradeDepsView]) expect(renderToStaticMarkup(createElement(V, { h, id, year: 1000 }))).toContain('deps-empty');
    const src = readFileSync(new URL('../../components/NationPopup.tsx', import.meta.url), 'utf8');
    expect(src).toContain("[['near', '隣国'], ['sea', '海の向こう'], ['river', '川の上下'], ['route', '通り道']]");
  });
});

describe('44 周目のレビューの P2 3 件（まとまり）', () => {
  const view = (id: number, year = 3000) => createElement(NationCohesion, { h: isekai(), id, year });
  it('P2-1: 割れなかった回数に「少なくとも」を付け、0 件は「記録なし」。下限である理由をいつも出す', () => {
    const h = isekai(); let some = 0, none = 0;
    for (const { id } of politiesAt(h, 3000)) {
      const r = crisisHistory(h, id, 3000).records, held = r.filter((x) => !x.split).length, t = text(view(id));
      expect(t).toContain('割れなかった回数は下限'); expect(t).not.toMatch(/割れなかった \d+ 回/);
      if (held) { some++; expect(t).toContain(`割れなかった記録は少なくとも ${held} 回`); } else if (r.length) { none++; expect(t).toContain('割れなかった記録なし'); }
    }
    expect(some).toBeGreaterThan(0); expect(none).toBeGreaterThan(0);
  });
  it('P2-2: 遠すぎる区画の数と、そのうち人口条件を満たす数を並べる（スンビル 96 → 90）。民族・信仰・反乱にも人口条件を書く', () => {
    const h = isekai(), t = text(view(idOf('スンビル')));
    expect(t).toMatch(/日超。領内をたどって届かない区画も含む）96 区画のうち、人口条件を満たすもの: 90 区画/);
    expect(t).toContain('日より遠く、人口条件を満たす区画'); expect(t).toContain('人口条件（反乱）を満たす区画');
    expect(t).toContain(`${Number((secessionPopThreshold(SECESSION_POP) / 1e4).toFixed(1))} 万人（反乱は ${Number((secessionPopThreshold(REVOLT_POP) / 1e4).toFixed(1))} 万人）を超える`);
    for (const { id } of politiesAt(h, 3000)) { const c = nationCohesion(h, id, 3000)!; expect(c.bands.filter((b) => b.key === 'far' || b.key === 'cut').reduce((a, b) => a + b.provinces, 0)).toBeGreaterThanOrEqual(c.risk.secession.far); }
  });
  it('P2-3: 継承の危機の確率に、危機が続いていないときの判定であることを書く', () => {
    const h = isekai(), id = idOf('イチム');
    expect(text(view(id))).toContain(`継承の危機が続いていないとき、10 年ごとに判定。現在の条件なら ${(nationCohesion(h, id, 3000)!.risk.crisisP * 100).toFixed(1)}%`);
  });
});
