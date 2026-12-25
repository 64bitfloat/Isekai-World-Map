// 次の作業 47 周目（docs/fix-report.md 次の作業 47 周目）: 採れる食料で分けた土地・滅んだ国の旧領土と言語と宗教の残り方・46 周目の P2 2 件（表示だけ。歴史・乱数・保存は変えない）。
// 値の全数の照合は監査 C216〜C221。幅 375 px と広い画面での見え方は、ブラウザで確かめた（fix-report）
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CultureRemains } from '../../components/CultureRemains';
import { NationFoodLand } from '../../components/NationFoodLand';
import { TextbookReader } from '../../components/TextbookReader';
import { UNMODELED_RECORD_TERMS } from '../claimAudit';
import { RM_NOTES, RM_SCOPE, RM_UNKNOWN, cultureRemains, landShare, remainsText, type Remains } from '../cultureRemains';
import { nationPopulation } from '../demonPopulation';
import { DM_MANA_FOOD_MAX } from '../domestication';
import { FL, FL_NOTES, FL_RULES, FOOD_CLASSES, foodClass, foodLandText, nationFoodLand, provinceFoods, rowShare, type ProvinceFood } from '../foodLand';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, simulateHistory, snapshotAt, type History } from '../history';
import { splitTenths, tenthsText } from '../shareSplit';
import { buildTextbook, checkTextbook, lastSeat } from '../textbook';
import { generateWorld } from '../world';

let cached: History | undefined;
const isekai = () => (cached ??= simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 })));
const alive = (h: History, y: number) => [...snapshotAt(h, y).capital].flatMap((c, i) => (c >= 0 ? [i] : []));
/** 評価や意識の断定に読める語 */
const CLAIMY = /繁栄|衰退|栄え|停滞|受け継い|伝統|愛国|誇り|同化|弾圧|NaN|Infinity|undefined|null/;

it('表示だけの変更なので、版 30・乱数版 4 のまま', () => { expect([HISTORY_ENGINE_VERSION >= 30, HISTORY_RNG_VERSION]).toEqual([true, 4]); });

describe('割合の丸め', () => {
  it('足すと必ず 100.0%。1 つずつのずれは 0.1 ポイント未満。中身のある 0.0% と、残りのある 100.0% は出さない', () => {
    for (const v of [[1, 1, 1], [1, 2, 4, 0], [99999, 1], [7], [3, 3, 3, 3, 3, 3, 3]]) { const t = splitTenths(v), all = v.reduce((a, b) => a + b, 0); expect(t.reduce((a, b) => a + b, 0)).toBe(1000); t.forEach((x, k) => expect(Math.abs(x - (v[k] / all) * 1000)).toBeLessThan(1)); }
    expect(splitTenths([0, 0])).toEqual([0, 0]);
    expect([tenthsText(0, false, true), tenthsText(0, true, true), tenthsText(1000, true, true), tenthsText(1000, true, false), tenthsText(125, true, true)]).toEqual(['0%', '0.1% 未満', '99.9% 以上', '100.0%', '12.5%']);
  });
});

describe('採れる食料で分けた土地', () => {
  const x = (o: Partial<ProvinceFood>): ProvinceFood => ({ province: 0, areaKm2: 1, mana: 1, farm: 0, herd: 0, fish: 0, ...o });
  it('分け方: マナの多い土地では家畜を除き、穀物と魚は人間が食べられる。境目は既存の値と同じ', () => {
    expect(FL.manaMax).toBe(DM_MANA_FOOD_MAX);
    expect([x({ herd: 5 }), x({}), x({ mana: 3, herd: 5 }), x({ mana: 3, farm: 5 }), x({ mana: 3, fish: 5 }), x({ mana: FL.manaMax, herd: FL.humanMin })].map((v) => foodClass(v))).toEqual(['human', 'none', 'demon', 'both', 'both', 'human']);
  });
  it('4 つは重ならず、区画・面積・割合が領土と一致する。0% には意味の説明が付く', () => {
    const h = isekai(); let zero = 0;
    for (const y of [1000, 3000]) for (const id of alive(h, y)) {
      const c = nationFoodLand(h, id, y)!, s = snapshotAt(h, y), t = foodLandText(c);
      expect(c.rows.map((r) => r.key)).toEqual(FOOD_CLASSES);
      expect(c.rows.reduce((a, r) => a + r.provinces, 0)).toBe([...s.owner].filter((o) => o === id).length);
      expect(c.rows.reduce((a, r) => a + r.areaKm2, 0) / c.areaKm2).toBeCloseTo(1, 9);
      expect(c.rows.reduce((a, r) => a + r.tenths, 0)).toBe(1000);
      for (const r of c.rows) { expect(rowShare(c, r) === '0%').toBe(r.provinces === 0); expect(c.range[r.key][0]).toBeLessThanOrEqual(r.share); expect(c.range[r.key][1]).toBeGreaterThanOrEqual(r.share); }
      expect(t.zero !== null).toBe(c.rows.some((r) => r.provinces === 0));
      if (t.zero) zero++;
      for (const q of Object.values(t)) if (q) { expect(q).not.toMatch(CLAIMY); expect(q).not.toMatch(UNMODELED_RECORD_TERMS); }
    }
    expect(zero).toBeGreaterThan(0);
  });
  it('魔族のほぼいない国・人間のほぼいない国でも、割合は出て、住民の数とは別だと書く', () => {
    const h = isekai(), none = alive(h, 3000).map((id) => nationFoodLand(h, id, 3000)!).find((c) => c.demon < 1)!;
    expect(none).toBeDefined();
    expect(foodLandText(none).people).toMatch(/魔族 (0 人|1 人未満)（魔族は概算）。魔族はほぼいないが、土地の割合は食料の条件だけで決まり、住民の数とは別/);
    expect(foodLandText({ ...none, human: 0 }).people).toContain('魔族と人間はほぼいないが');
    expect(nationFoodLand(h, 0, 0) === null || alive(h, 0).includes(0)).toBe(true);
  });
  it('読み取りだけ: 人口・魔族の数・記録を変えない。二重に数えないことを画面に書く', () => {
    const h = isekai(), id = alive(h, 3000)[0], before = JSON.stringify([nationPopulation(h, id, 3000), [...snapshotAt(h, 3000).population]]);
    const html = renderToStaticMarkup(createElement(NationFoodLand, { h, id, year: 3000 }));
    expect(JSON.stringify([nationPopulation(h, id, 3000), [...snapshotAt(h, 3000).population]])).toBe(before);
    for (const q of [...FL_RULES, ...FL_NOTES]) expect(html).toContain(q.replaceAll('州', '区画'));
    expect(html).toContain('足したり、置き換えたりはしていない'); expect(html).toContain('仮置き'); expect(html).toContain('（推定）'); expect(html).not.toContain('州');
    expect(provinceFoods(h).length).toBe(h.map.provinces.length);
  });
});

describe('旧領土と言語・宗教の残り方', () => {
  const each = (h: History, y: number) => h.polities.flatMap((p) => { const c = cultureRemains(h, p.id, y); return c && c !== 'unknown' ? [c] : []; });
  it('滅亡後だけに出る。成立前と存続中は出さず、領土の記録がない国は出せないと書く', () => {
    const h = isekai(); let unknown = 0;
    for (const y of [1000, 3000]) for (const p of h.polities) {
      const c = cultureRemains(h, p.id, y), gone = p.fell !== null && p.fell <= y;
      expect(c !== null).toBe(gone);
      if (c === 'unknown') { unknown++; expect(lastSeat(h, p.id)).toBeNull(); }
    }
    expect(unknown).toBeGreaterThan(0);
    const p = h.polities.find((q) => q.fell !== null && !lastSeat(h, q.id))!;
    expect(renderToStaticMarkup(createElement(CultureRemains, { h, id: p.id, year: 3000, onSelect: () => {} }))).toContain(RM_UNKNOWN.replaceAll('州', '区画'));
    const live = alive(h, 3000)[0];
    expect(renderToStaticMarkup(createElement(CultureRemains, { h, id: live, year: 3000, onSelect: () => {} }))).toBe('');
  });
  it('持ち主の内訳は旧領土と一致し、無主地は 0 でも行がある。代表の数は記録と一致する', () => {
    const h = isekai();
    for (const c of each(h, 3000)) {
      const s = snapshotAt(h, 3000), old = snapshotAt(h, c.seen);
      expect(c.land).toEqual([...old.owner.keys()].filter((i) => old.owner[i] === c.id));
      expect(c.owners.reduce((a, r) => a + r.provinces, 0)).toBe(c.land.length); expect(c.owners.reduce((a, r) => a + r.tenths, 0)).toBe(1000);
      expect(c.owners.filter((r) => r.id === -1).length).toBe(1); expect(c.owners.some((r) => r.id === c.id)).toBe(false);
      for (const [t, key] of [[c.language, 'culture'], [c.faith, 'religion']] as const) {
        expect(t.id).toBe(old[key][c.seat.province]); expect(t.then).toBeGreaterThan(0);
        expect(t.now).toBe(c.land.filter((i) => s[key][i] === t.id).length); expect(t.kept).toBeLessThanOrEqual(Math.min(t.then, t.now)); expect(t.now + t.branch).toBeLessThanOrEqual(c.land.length);
      }
      expect(c.seat.holder).toBe(s.owner[c.seat.province]); expect(c.seat.capital).toBe([...s.capital].includes(c.seat.province));
    }
  });
  it('文は記録の残り方だけを書き、意識や続き方を断定しない。無主地の旧首都はその旨を書く', () => {
    const h = isekai(), list = [...each(h, 1000), ...each(h, 3000)];
    for (const c of list) for (const q of Object.values(remainsText(h, c))) { expect(q).not.toMatch(CLAIMY); expect(q).not.toMatch(UNMODELED_RECORD_TERMS); expect(q).not.toContain('意識'); }
    const c: Remains = { ...list[0], seat: { ...list[0].seat, holder: -1, capital: false } };
    expect(remainsText(h, c).seat).toContain('どの国の領土でもない（無主地）');
    expect(landShare(list[0], 0)).toBe('0%');
    const html = renderToStaticMarkup(createElement(CultureRemains, { h, id: list[0].id, year: list[0].year, onSelect: () => {} }));
    for (const q of [RM_SCOPE, ...RM_NOTES]) expect(html).toContain(q.replaceAll('州', '区画'));
    expect(html).toContain('建物や都市が続いたかは計算していない'); expect(html).toContain('無主地');
  });
});

describe('46 周目の P2', () => {
  it('章の本文に、首都だった区画を分ける条件（4 区画以上の国）がある。照合も通る', () => {
    const h = isekai(), b = buildTextbook(h, 3000);
    expect(b.chapters[1].changes.seats[0].text).toMatch(/か国の分が、首都ではないが、4州以上の国の中で人口が3位までの州、/);
    expect(checkTextbook(h, b)).toEqual([]);
    const html = renderToStaticMarkup(createElement(TextbookReader, { h, b, onClose: () => {} }));
    expect(html).toContain('首都ではないが、4区画以上の国の中で人口が3位までの区画');
    expect(html).toContain('年のボタンで、その年の地図へ移る。出来事や国など、場所のある項目には印が付く。'); expect(html).not.toContain('場所に印を付ける');
  });
});
