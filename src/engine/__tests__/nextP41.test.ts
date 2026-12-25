// 次の作業 41 周目（docs/fix-report.md 次の作業 41 周目）: 識別と表記の統一。
//  1. 版 30・乱数版 4 のまま（表示と説明だけ。記録の名前・題・連鎖は書き換えない）
//  2. 同じ名前の宗教の識別子（その時点までに 2 つ以上あるときだけ）
//  3. 特産の産地・人口の数え方・国号と政体と統治の形・成立前／存続中／滅亡後・旧首都の区画
//  4. 海までの距離の大小と、減った割合の丸め
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, historyRun, simulateHistory, snapshotAt, type History } from '../history';
import { decisionFaithText, eventFaithText, faithLabel, faithTwins, originFaithText, quotedTitles } from '../faithNames';
import { placeLabel } from '../placeLabel';
import { phaseEmpty, phaseText, polityPhase } from '../polityPhase';
import { specialtiesOf } from '../specialties';
import { religionRows } from '../overview';
import { bookTexts, buildTextbook, checkTextbook } from '../textbook';
import { textbookHtml } from '../../renderer/textbookHtml';
import { explainCell, nearestOceanKm, traceUpwind } from '../explain';
import { aridWater, aridWaterText, cutText, nationWaterText } from '../water';
import { ruinsAt } from '../capitals';
import { getGrid } from '../sphere';
import { POLITY_AXES, POP_SCOPE, POP_SCOPE_NOTE, term } from '../../components/terms';
import { NationPopup, freeCenterX } from '../../components/NationPopup';
import { EventItem, NationTab } from '../../components/NationTab';
import { ReligionTab, RuinSection } from '../../components/LoreSections';
import { Places } from '../../components/SpecialtiesSection';
import { useWorldStore } from '../../store/useWorldStore';

let cached: History | undefined;
// 実例・分布を固定した試験なので、次の作業 49 周目より前の魔石の計算（crystalV30。版 30 と同じ歴史）で読む。版 31 の歴史は監査（6 シード）で確かめる
const isekai = () => (cached ??= simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }), { crystalV30: true }));
/** 静的な描画はストアの初期の状態を読むので、初期の状態に差し込んで描く */
const render = (el: ReactElement, st: Record<string, unknown>) => {
  const init = useWorldStore.getInitialState() as unknown as Record<string, unknown>, keep = { ...init };
  Object.assign(init, { history: isekai(), world: isekai().world, phase: 2, ...st });
  try { return renderToStaticMarkup(el).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); } finally { Object.assign(init, keep); }
};
const NAME = 'ライカイ神殿信仰';

it('表示と説明だけの変更なので、版 30・乱数版 4 のまま', () => expect([HISTORY_ENGINE_VERSION >= 30, HISTORY_RNG_VERSION]).toEqual([true, 4]));

describe('同じ名前の宗教', () => {
  it('その時点までに同じ名前が 2 つあるときだけ、成立年と改革派を添える。1 つだけの名前は変えない', () => {
    const h = isekai(), [a, b] = faithTwins(h).get(NAME)!;
    expect(h.religions[b].parent).toBeGreaterThanOrEqual(0);
    expect(faithLabel(h, a, 940)).toBe(NAME);
    expect(faithLabel(h, a, 950)).toBe(`${NAME}（800年成立）`);
    expect(faithLabel(h, b, 950)).toBe(`${NAME}・改革派（950年成立）`);
    for (const y of [900, 950, 2000, 3000]) { const xs = religionRows(h, y).map((r) => r.label); expect(new Set(xs).size).toBe(xs.length); }
    const other = h.religions.findIndex((r) => !faithTwins(h).has(r.name));
    expect(faithLabel(h, other, 3000)).toBe(h.religions[other].name);
  });
  it('同じ年に同じ名前・同じ種類が成り立っても、番号で区別する', () => {
    const r = (founded: number, parent: number | null) => ({ name: 'ア教', founded, parent });
    const h = { religions: [r(100, null), r(100, null), r(100, 0)] } as unknown as History;
    expect([0, 1, 2].map((k) => faithLabel(h, k, 100))).toEqual(['ア教（100年成立・1番目）', 'ア教（100年成立・2番目）', 'ア教・改革派（100年成立）']);
  });
  it('年代記の題と段: どの宗教かを記録から決め、記録そのものは書き換えない', () => {
    const h = isekai(), before = JSON.stringify(h.events.map((e) => [e.title, e.chain]));
    let n = 0;
    h.events.forEach((e) => (['title', ...e.chain.keys()] as const).forEach((k) => {
      const raw = k === 'title' ? e.title : e.chain[k], x = eventFaithText(h, e, k);
      if (!raw.includes(NAME) || e.year < 950) { expect(x.text).toBe(raw); return; }
      n++; expect(x.open, `${e.year} ${raw}`).toEqual([]);
      expect(x.text.replaceAll(/ライカイ神殿信仰(?:・改革派)?（\d+年成立）/g, '')).not.toContain(NAME);
    }));
    expect(n).toBeGreaterThan(50);
    expect(JSON.stringify(h.events.map((e) => [e.title, e.chain]))).toBe(before);
    const k = h.events.findIndex((e) => e.kind === 'religion' && e.year >= 950 && e.title.includes(NAME)), e = h.events[k];
    expect(render(createElement(EventItem, { e, h, open: true }), {})).toContain('年成立）');
    expect(quotedTitles(h, `出来事「${e.title}」（年代記 #${k}）`)).toBe(`出来事「${eventFaithText(h, e, 'title').text}」（年代記 #${k}）`);
  });
  it('建国の経緯と、教科書の本文にも識別子が付き、教科書の検査を通る', () => {
    const h = isekai();
    for (const p of h.polities) if (p.founded >= 950) for (const t of originFaithText(h, p.id)) expect(t.replaceAll(/ライカイ神殿信仰(?:・改革派)?（\d+年成立）/g, '')).not.toContain(NAME);
    const b = buildTextbook(h, 3000), html = textbookHtml(h, b, { world: 'isekai' });
    expect(checkTextbook(h, b)).toEqual([]);
    expect(html).toContain('人間の人口');
    for (const t of bookTexts(b)) expect(t.text).not.toMatch(/undefined|NaN/);
  });
  it('分岐のカード: 国教の名前を、カードの計算値の宗教から決める', () => {
    const it = historyRun(generateWorld({ seed: 'isekai', terrainVersion: 3 }), { crystalV30: true });
    let h: History | undefined, n = 0;
    for (let r = it.next(); !r.done; r = it.next()) {
      if (r.value.type !== 'decision') { h = r.value.history; if (r.value.year >= 1900) break; continue; }
      const d = r.value.decision;
      if (!h || d.year < 960) continue;
      for (const o of d.options) for (const t of o.chain) if (t.includes(NAME)) { n++; expect(decisionFaithText(h, d.year, t, o.facts), t).toContain('年成立）'); }
    }
    expect(n).toBeGreaterThan(0);
  }, 60_000);
});

describe('特産の産地', () => {
  it('1 つの特産の産地は、どれも違う書き方になる。経度と区画の番号を含む', () => {
    const h = isekai(); let n = 0;
    snapshotAt(h, 3000).capital.forEach((c, id) => {
      if (c < 0) return;
      const s = specialtiesOf(h, id, 3000);
      for (const x of [...s.items, ...s.mana]) { n++; const xs = x.provinces.map((p) => placeLabel(h, p, 3000)); expect(new Set(xs).size).toBe(xs.length); xs.forEach((t, k) => { expect(t).toMatch(/\d+°[NS] \d+°[EW]・区画 #\d+）$/); expect(t).toContain(`#${x.provinces[k]}）`); }); }
    });
    expect(n).toBeGreaterThan(100);
  });
  it('押すと地図で灯す仕組み: 産地は強調の 1 種類で、国を替えると消える', () => {
    const st = useWorldStore.getState();
    const html = renderToStaticMarkup(createElement(Places, { h: isekai(), year: 3000, provinces: [5, 6] }));
    expect(html.match(/<button/g)).toHaveLength(2);
    st.selectPolity(1); st.setHighlight({ kind: 'province', id: 5 });
    st.selectPolity(1); expect(useWorldStore.getState().highlight).toEqual({ kind: 'province', id: 5 });
    st.selectPolity(2); expect(useWorldStore.getState().highlight).toBeNull();
    st.setHighlight({ kind: 'religion', id: 0 }); st.selectPolity(3);
    expect(useWorldStore.getState().highlight).toEqual({ kind: 'religion', id: 0 });
    st.setHighlight(null); st.selectPolity(null);
  });
  it('地図の中央へ動かす先は、国の小窓に隠れない広い側', () => {
    expect(freeCenterX(1200, null)).toBe(600);
    expect(freeCenterX(1200, { left: 700, right: 1100 })).toBe(350);
    expect(freeCenterX(1200, { left: 12, right: 412 })).toBe(806);
    expect(freeCenterX(400, { left: 12, right: 388 })).toBe(200);
  });
});

describe('国の小窓と一覧', () => {
  const h = () => isekai(), pick = () => h().polities.find((p) => p.founded >= 500 && p.fell !== null && p.fell - p.founded >= 100)!;
  it('成立前・存続中・滅亡後を同じ規則で決め、成立前は後世の情報と書く', () => {
    const p = pick();
    expect([p.founded - 10, p.founded, p.fell! - 10, p.fell!].map((y) => polityPhase(h(), p.id, y))).toEqual(['before', 'alive', 'alive', 'after']);
    expect(phaseText(h(), p.id, p.founded - 10)).toContain('後世の情報');
    expect(phaseText(h(), p.id, p.founded)).toBeNull();
    expect(phaseEmpty(h(), p.id, p.founded - 10, '特産')).toContain('記録の欠けではない');
    const at = (year: number) => render(createElement(NationPopup), { polity: p.id, year });
    const [b, a, f] = [at(p.founded - 10), at(p.founded + 50), at(p.fell! + 10)];
    expect(b).toContain('成立前'); expect(b).toContain('後世の情報'); expect(b).not.toContain('記録なし');
    expect(a).toContain('存続中'); expect(a).not.toContain('後世の情報');
    expect(f).toContain('滅亡後'); expect(f).toContain(`${p.fell} 年に滅んでいる`);
    for (const t of [b, a, f]) expect(t).not.toMatch(/州|undefined|NaN/);
  });
  it('国号・政体・統治の形を別の行に出し、人口は誰を数えたかを書く', () => {
    const p = pick(), t = render(createElement(NationPopup), { polity: p.id, year: p.founded + 50 });
    for (const w of [...POLITY_AXES.map((x) => x[0]), POP_SCOPE.all, POP_SCOPE.human]) expect(t).toContain(w);
    expect(render(createElement(NationTab), { polity: p.id, year: p.founded - 10 })).toContain('人間');
    expect(render(createElement(ReligionTab), { year: 3000 })).toContain('人間だけの');
    for (const w of ['人間だけ', '総人口', '話者', '宗教', '教科書']) expect(POP_SCOPE_NOTE).toContain(w);
  });
  it('旧首都: 区画の単位で書き、都市や建物が残ったとは書かない', () => {
    const rs = ruinsAt(h(), 3000);
    for (const r of rs.slice(0, 60)) {
      const t = render(createElement(RuinSection, { h: h(), polity: r.polity, year: 3000 }), {});
      expect(t).toContain('旧首都の区画'); expect(t).toContain('都市や建物が残ったかは不明'); expect(t).not.toMatch(/滅んだ都|遺跡の区画|引き継げる|(\d+)〜\1 年/);
    }
    expect(term('滅亡の後、2080〜2080 年の間に少なくとも一度この州が首都になった')).toBe('滅亡の後、2080 年の記録で、この区画に別の国の首都が置かれている（その後も首都が置かれ続けたかは決めない）');
  });
});

describe('40 周目の残り', () => {
  it('海: 最も近い海は、風上の海より遠くならない（全セル。どちらも中心どうしの大円距離）', () => {
    const w = isekai().world, g = getGrid(); let n = 0;
    const num = (t: string, re: RegExp) => { const m = t.match(re); return m && Number(m[1].replaceAll(',', '')); };
    for (let i = 0; i < w.elevation.length; i++) {
      if (w.elevation[i] < 0) continue;
      const t = explainCell(w, i).find((x) => x.topic === '降水')!.reasons.map((r) => r.cause).join('\n');
      const up = num(t, /風(?:の来る向きにたどって出る海まで|上に)直線で約 ([\d,]+) km/), near = num(t, /最も近い海(?:まで|から)直線で約 ([\d,]+) km/);
      if (up !== null && near !== null) { n++; expect(near, `セル ${i}`).toBeLessThanOrEqual(up); }
    }
    expect(n).toBeGreaterThan(1000);
    // 最も近い海の値そのものを、全部の海のセルの総当たりで確かめる
    for (const i of [61 * 256 + 131, 20 * 256 + 40, 100 * 256 + 200].filter((c) => w.elevation[c] >= 0)) {
      const got = nearestOceanKm(w, i); if (got === null) continue;
      let best = Infinity; for (let j = 0; j < w.elevation.length; j++) if (w.elevation[j] < 0) best = Math.min(best, g.distanceKm(i, j));
      expect(got).toBeCloseTo(best, 6);
    }
    expect(traceUpwind).toBeTypeOf('function');
  });
  it('減った割合: 減っているのに 0%、残っているのに 100% と書かない。国・州で同じ規則', () => {
    expect([0, 0.0001, 0.0049, 0.0051, 0.32, 0.994, 0.996, 1].map(cutText)).toEqual(['0% 減', '1% 未満の減少', '1% 未満の減少', '1% 減', '32% 減', '99% 減', '99% を超える減少', '100% 減']);
    const h = isekai(); let small = 0;
    for (const p of h.map.provinces) { const a = aridWater(h.world, p), t = aridWaterText(a)?.body ?? ''; if (!a.limited) continue; expect(t).not.toMatch(/(?<!\d)0% 減/); if (t.includes('1% 未満の減少')) small++; }
    expect(small).toBeGreaterThan(0);
    expect(nationWaterText({ provinces: 1, drinkable: 1, manaLake: 0, manaRiver: 0, aridLimited: 1, capacity: 999, uncapped: 1000 })).toContain('水の上限で 1% 未満の減少');
  });
});
