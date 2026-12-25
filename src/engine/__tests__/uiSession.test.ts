// 画面の見やすさ改善を支えるエンジン側: 1 ターン戻す・選択に戻る（同じ年の複数の分岐も特定）・全自動・表示の絞り込み・面積の割合
import { describe, expect, it } from 'vitest';
import { HISTORY_YEARS, simulateHistory } from '../history';
import { DEFAULT_POLICY, HistorySession } from '../historySession';
import { buildPhase1, newPhase1 } from '../continentSpec';
import { blankCounts, conflictPolities, polityTiers, visiblePolities } from '../mapStatus';

const spec = newPhase1({ seed: 'isekai', terrainVersion: 3 });
const world = buildPhase1(spec);
const ALL = { ...DEFAULT_POLICY, all: true };

/** すべて手動にして、カードに交互に答えながら n 回選ぶ */
function play(n: number): HistorySession {
  const s = new HistorySession(world, spec, ALL);
  for (let k = 0; k < n; k++) {
    if (s.advance({ untilYear: HISTORY_YEARS }) !== 'card') break;
    const d = s.pending!;
    s.resolve(k % 3 === 2 ? [] : [d.options[k % 2 ? d.options.length - 1 : 0].key], () => 0.4);
  }
  return s;
}

describe('戻る', () => {
  it('1 ターン戻すと、最後に終わったターンが取り消され、それより前の歴史と選択は同じ', () => {
    const s = new HistorySession(world, spec, { ...DEFAULT_POLICY, tiers: [] });
    expect(s.advance({ turns: 20 })).toBe('limit');
    const b = s.stepBack();
    expect(b.year).toBe(s.year - 10);
    expect(b.choices.every((c) => c.year < s.year)).toBe(true);
    expect(b.history!.events.length).toBe(s.history!.events.filter((e) => e.year <= b.year).length);
  });

  it('分岐点で止まっているときに 1 ターン戻すと、そのターンの初め（最新の年）に戻る', () => {
    const s = new HistorySession(world, spec, ALL);
    expect(s.advance({ untilYear: HISTORY_YEARS })).toBe('card');
    const y = s.year;
    const b = s.stepBack();
    expect(b.pending).toBeNull();
    expect(b.year).toBe(y);
  });

  it('選択に戻ると、そのカードがもう一度出る。同じ年に分岐が複数あっても id で特定できる', () => {
    const s = play(40);
    const years = s.choices.map((c) => c.year);
    const dupIdx = s.choices.findIndex((c, i) => years.indexOf(c.year) !== i);
    expect(dupIdx).toBeGreaterThan(0); // 同じ年の 2 つ目以降の分岐
    for (const idx of [dupIdx, s.choices.length - 1, 0]) {
      const b = s.backTo(idx);
      expect(b.pending?.id).toBe(s.choices[idx].id);
      expect(b.choices.map((c) => c.id)).toEqual(s.choices.slice(0, idx).map((c) => c.id));
      expect(b.mismatch).toBeNull();
    }
  });
});

describe('全自動', () => {
  it('手動の設定を変えずに、すべての分岐を乱数に任せて止まらずに進む（結果は一括計算と同じ）', () => {
    const s = new HistorySession(world, spec, ALL);
    expect(s.advance({ untilYear: HISTORY_YEARS }, { auto: true })).toBe('done');
    expect(s.policy.all).toBe(true);
    expect(s.choices.length).toBe(0);
    const h = simulateHistory(world);
    expect(s.history!.events.length).toBe(h.events.length);
    // 設定どおりなら、次は止まる
    const t = new HistorySession(world, spec, ALL);
    expect(t.advance({ untilYear: HISTORY_YEARS })).toBe('card');
  });
});

describe('表示の絞り込みと面積', () => {
  const h = simulateHistory(world);
  it('主要国だけ・いざこざのある国だけ', () => {
    const year = 1500;
    const major = visiblePolities(h, year, 'major')!;
    expect([...major].every((id) => polityTiers(h, year).get(id) === 'major')).toBe(true);
    const c = conflictPolities(h, year, [999]);
    expect(c.has(999)).toBe(true);
    const wars = h.events.filter((e) => e.kind === 'war' && e.year <= year && e.year > year - 50);
    for (const e of wars) expect(c.has(e.polities[0])).toBe(true);
    expect(visiblePolities(h, year, 'all')).toBeNull();
  });

  it('国に属さない土地を、陸地の面積の割合で出す（区画の数は参考）', () => {
    const b = blankCounts(h, 300);
    const total = Object.values(b).reduce((s, x) => s + x.landShare, 0);
    expect(total).toBeGreaterThan(0);
    expect(total).toBeLessThanOrEqual(1 + 1e-9);
    for (const x of Object.values(b)) if (x.provinces > 0) expect(x.area).toBeGreaterThan(0);
  });
});
