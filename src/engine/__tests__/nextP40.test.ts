// 次の作業 40 周目（docs/fix-report.md 次の作業 40 周目）: 分岐カードの動機整合と、同じ画面に並ぶ文の組の言い分け。
//  1. 版 30・乱数版 4 のまま（表示と説明だけ）
//  2. 攻撃側と防衛側が同じ主な動機を読むこと（isekai 60 年のイマ対カチイで再現した食い違い）
//  3. 海・川・水・交易・国の大きさ・隣国の文の組
//  4. 年代記・建国の経緯の記録は書き換えず、画面に出すときだけ言い換えること
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, historyRun, simulateHistory, snapshotAt, type History, type Motive } from '../history';
import { groupByCause, leadMotive, otherMotives, type Decision } from '../factors';
import { sayApart } from '../wording';
import { explainCell } from '../explain';
import { provinceWaterway } from '../navigation';
import { nationTraits } from '../nationTraits';
import { nationWaterText } from '../water';
import { explainWealth } from '../wealth';
import { nationRoutes, noNeighborText } from '../tradeRoutes';
import { WaterAccess } from '../ecology';
import { term } from '../../components/terms';
import { Chain } from '../../components/NationTab';

let cached: History | undefined;
const isekai = () => (cached ??= simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 })));
const alive = (h: History, y: number) => h.polities.map((p) => p.id).filter((id) => snapshotAt(h, y).capital[id] >= 0);

describe('版', () => {
  it('表示と説明だけの変更なので、版 30・乱数版 4 のまま', () => expect([HISTORY_ENGINE_VERSION >= 30, HISTORY_RNG_VERSION]).toEqual([true, 4]));
});

describe('分岐カードの主な動機', () => {
  const m = (kind: Motive['kind'], weight: number): Motive => ({ kind, weight, facts: [], chain: [] });
  it('主な動機は、計算した順の先頭ではなく、圧力が最も大きい共通因果の最も重い動機', () => {
    const gs = groupByCause([m('basin', 0.35), m('trade', 0.7), m('conquest', 0.5)]);
    expect(leadMotive(gs).kind).toBe('trade');
    expect(otherMotives(gs).map((x) => x.kind)).toEqual(['basin', 'conquest']); // 流域は要衝と同じ共通因果なので先に来る
    expect(otherMotives(groupByCause([m('sea', 0.5)]))).toEqual([]);
  });

  const upTo = (year: number): Decision[] => {
    const it = historyRun(generateWorld({ seed: 'isekai', terrainVersion: 3 })), out: Decision[] = [];
    for (let r = it.next(); !r.done; r = it.next()) {
      if (r.value.type === 'decision') { if (r.value.decision.kind === 'war') out.push(r.value.decision); }
      else if (r.value.year >= year) break;
    }
    return out;
  };
  it('isekai: 60 年のイマ対カチイと、500 年までのすべての開戦の分岐で、両側の主な動機とほかの事情がそろう', () => {
    const ds = upTo(500), first = ds.find((d) => d.year === 60 && d.title.startsWith('イマがカチイ'))!;
    expect(first.options[0].title).toContain('通行税の入る要衝を求めて');
    expect(first.views[0].chain[0]).toContain('主な動機は交易路の要衝');
    expect(first.views[1].chain.join('\n')).toContain('相手の主な狙い（交易路の要衝）の受け取り方: 要衝の通行税を狙われている');
    expect(first.views[0].chain).toContain('→ 関連する事情: 流域の統一');
    expect(first.views[1].chain).toContain('→ 相手の関連する事情: 流域の統一');
    expect(ds.length).toBeGreaterThan(50);
    let helped = 0;
    for (const d of ds) {
      const [a, b] = d.views.map((v) => v.chain.join('\n'));
      expect(b.match(/主な狙い（(.+?)）の受け取り方/)![1]).toBe(a.match(/主な動機は(.+?)。/)![1]);
      expect(b.match(/関連する事情: (.+)/)?.[1]).toBe(a.match(/関連する事情: (.+)/)?.[1]);
      expect(a.split('\n')[0].split('求めているもの: ')[1].startsWith(d.options[0].title.split(': ')[0])).toBe(true);
      if (b.includes('加勢する見込み')) { helped++; expect(b).not.toContain('単独で'); }
    }
    expect(helped).toBeGreaterThan(0);
  }, 60_000);
});

describe('同じ画面に並ぶ文の組', () => {
  const cell = 61 * 256 + 131; // 3.5°N 4.9°E（Opus の実操作レビューの地点）
  const textOf = (i: number, topic?: string) => explainCell(isekai().world, i).filter((x) => !topic || x.topic === topic).flatMap((x) => x.reasons.map((r) => `${r.cause} → ${r.effect}`)).join('\n');
  it('海: 風の来る向きの距離と、向きを問わない最も近い海の距離を書き分ける', () => {
    const t = textOf(cell, '降水');
    // 41 周目: 625 km は風の道のり、642 km は中心どうしの近似の直線で、測り方が違うため大小が逆だった。どちらも大円距離で書く
    const up = t.match(/風の来る向きにたどって出る海まで直線で約 ([\d,]+) km/), near = t.match(/向きを問わず最も近い海から直線で約 ([\d,]+) km、標高 1,398 m の山地/);
    expect(Number(near![1])).toBeLessThanOrEqual(Number(up![1]));
    expect(t).not.toMatch(/海に近い|落ちきる/);
  });
  it('川: 灌漑の文は流量で言い、線で描く長い川の有無と食い違わない', () => {
    const h = isekai(), p = h.map.provinces[h.map.cellProvince[cell]];
    expect(provinceWaterway(h.world, p).body).toContain('地図に線で描く長い川は州を流れない');
    expect(textOf(cell)).toContain('流量 5,949 m³/s の川の水で灌漑できる');
    expect(textOf(cell)).not.toContain('大河');
  });
  it('水: 飲み水と、農耕と暮らしの水の量を分ける。水の上限が効かない国の文は変えない', () => {
    const w = { provinces: 1, drinkable: 1, manaLake: 0, manaRiver: 0 };
    expect(nationWaterText(w)).toBe('どの州にも飲める水がある');
    expect(nationWaterText({ ...w, aridLimited: 1, capacity: 68, uncapped: 100 })).toBe('飲み水: どの州にも飲める水がある。農耕と暮らしの水の量: 乾いた土地に年中使える川・湖がなく水が人口を抑える州 1 州（領内の人口収容力は水の上限で 32% 減）');
    const eco = isekai().world.ecology, dry = eco.waterAccess.findIndex((v, i) => v === WaterAccess.Dry && eco.waterCeiling[i] >= 0);
    expect(textOf(dry, '人口収容力')).toContain('飲める水の有無とは別');
  });
  it('交易: 魔道具を売る文は領内のことだと断る（交易網で届く国がない国でも読める）', () => {
    const h = isekai(), alone = alive(h, 3000).filter((id) => nationRoutes(h, id, 3000)!.length === 0);
    const sells = alone.map((id) => explainWealth(h, id, 3000)!.chain.join('\n')).filter((t) => t.includes('魔道具を'));
    expect(sells.length).toBeGreaterThan(0);
    for (const t of sells) expect(t).toContain('領内の市場と領内を通る交易路で売り（国の外へ売った量は計算していない）');
  });
  it('大きさ: 記録の「大国」は残し、画面では判定の中身を書く', () => {
    const raw = '→ エイヨルルは 11 州の大国（継承争いの内戦は 8 州以上の国で判定）';
    expect(sayApart(raw)).toBe('→ エイヨルルは 11 州を持ち、継承争いで割れうる広さの国（継承争いの内戦は 8 州以上の国で判定）');
    expect(sayApart('大国の跡')).toBe('大国の跡');
    expect(term(raw)).toContain('11 区画を持ち、継承争いで割れうる広さの国');
    const p = isekai().polities.find((x) => x.origin.some((t) => t.includes('州の大国')))!;
    expect(p).toBeDefined();
    for (const props of [{ chain: p.origin }, { chain: p.origin, raw: true }]) expect(renderToStaticMarkup(createElement(Chain, props))).not.toContain('大国');
  });
  it('隣国: 隣り合う国のない国は、交易網で届く国の数を並べて書く', () => {
    const h = isekai();
    let n = 0;
    for (const y of [500, 1000, 1500, 2000, 2500, 3000]) for (const id of alive(h, y)) {
      const t = nationTraits(h, id, y)!;
      if (t.neighbors.list.length) continue;
      n++;
      const k = nationRoutes(h, id, y)!.length;
      expect(t.neighbors.label).toBe('陸と近海で隣り合う国はない');
      expect(noNeighborText(h, id, y)).toContain(k ? `交易網をたどれば ${k} か国に届く` : '交易網をたどって届く国もない');
    }
    expect(n).toBeGreaterThan(0);
    expect(noNeighborText(h, -1, 3000)).toBeNull();
  });
});
