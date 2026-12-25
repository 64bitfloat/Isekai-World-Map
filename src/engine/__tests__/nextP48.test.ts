// 次の作業 48 周目（docs/fix-report.md 次の作業 48 周目）: 国ごとの魔石の収支・世界の余りと不足・47 周目の P2 2 件（表示だけ。歴史・乱数・保存は変えない）。
// 全部の国・全部の記録年の照合と、世界の収支の記録との一致は監査 C223〜C230。幅 375 px と広い画面での見え方は、ブラウザで確かめた（fix-report）
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CrystalSpreadBody, NationCrystalBalance } from '../../components/CrystalBalance';
import { UNMODELED_RECORD_TERMS } from '../claimAudit';
import { CB_KEEP_YEARS, CB_NOTES, CB_ROLE, CB_RULES, CB_SPREAD_DEFS, CB_SPREAD_NOTE, CB_UNIT, amount, balanceTable, balanceText, crystalBalance, crystalSpread, digitsFor, fillOf, lackOf, peaceNeed, type CrystalBalance } from '../crystalBalance';
import { FL, edgeText, foodClass, foodLandText, nationFoodLand, provinceFoodText, type ProvinceFood } from '../foodLand';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, RESERVE_YEARS, allocateCrystal, simulateHistory, snapshotAt, type History } from '../history';
import { generateWorld } from '../world';

let cached: History | undefined;
const isekai = () => (cached ??= simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 })));
const alive = (h: History, y: number) => [...snapshotAt(h, y).capital].flatMap((c, i) => (c >= 0 ? [i] : []));
const YEARS = [10, 500, 1000, 1590, 2000, 2500, 3000]; // 版 34（52 周目）: 備蓄を奪った記録のある年（版 33 は 1560 年、版 32 は 1570 年）を差し替えた。確かめる式と件数の条件は同じ
const each = (h: History) => YEARS.flatMap((y) => alive(h, y).map((id) => crystalBalance(h, id, y)!));
const CLAIMY = /繁栄|衰退|栄え|停滞|輸入に頼|依存|禁輸|NaN|Infinity|undefined|null/;
const clean = (q: string) => { expect(q).not.toMatch(CLAIMY); expect(q).not.toMatch(UNMODELED_RECORD_TERMS); };

it('表示だけの変更なので、版 30・乱数版 4 のまま', () => { expect([HISTORY_ENGINE_VERSION >= 30, HISTORY_RNG_VERSION]).toEqual([true, 4]); });

describe('国ごとの収支', () => {
  it('等式が合い、需要 = 配分 + 不足。不足があるのは、備蓄を使い切ったときだけ', () => {
    let short = 0, met = 0, war = 0, took = 0, fresh = 0;
    for (const b of each(isekai())) {
      const all = b.start + b.mined + b.imported + b.captured; // 版 31（49 周目）: 輸入と輸出の項。版 32（50 周目）: 勝った戦争で使った量の項
      expect(Math.abs(all - b.useInd - b.useMil - b.useWar - b.exported - b.end)).toBeLessThanOrEqual(1e-6 * all + 1e-18);
      expect(b.fresh + b.drawn).toBeCloseTo(b.mined, 12);
      if (!b.counted) { fresh++; expect([b.start, b.mined, b.needInd, b.needMil, fillOf(b)]).toEqual([0, 0, 0, 0, null]); continue; }
      expect(b.needMil / b.needInd).toBeCloseTo(b.war ? 1.5 : 0.5, 9);
      const r = allocateCrystal(b.start + b.mined + b.imported - b.exported, b.needInd, b.needMil, b.milShare), tol = 1e-4 * (b.needInd + b.needMil) + 1e-18;
      expect(Math.abs(r.ind - b.useInd)).toBeLessThanOrEqual(tol); expect(Math.abs(r.mil - b.useMil)).toBeLessThanOrEqual(tol);
      if (lackOf(b) > 0) { short++; expect(b.end).toBeLessThanOrEqual(b.captured * (1 + 1e-6) + tol); } else met++;
      if (b.war) war++;
      if (b.captured > 0) took++;
    }
    for (const n of [short, met, war, took, fresh]) expect(n).toBeGreaterThan(0);
  });
  it('世界の合計が、歴史の計算が残した収支の記録と一致する（国が消えていない期間）', () => {
    const h = isekai(); let checked = 0;
    for (let k = 50; k < h.snapshots.length; k += 5) { // 版 32（50 周目）: 国の消えない期間が減ったので刻みを細かくして照合件数を保つ
      const s = h.snapshots[k], q = h.snapshots[k - 1];
      if ([...q.capital].some((c, i) => c >= 0 && !(s.capital[i] >= 0))) continue;
      const bs = alive(h, s.year).map((id) => crystalBalance(h, id, s.year)!), sum = (f: (b: CrystalBalance) => number) => bs.reduce((a, b) => a + f(b), 0);
      expect(sum((b) => b.useInd) / (s.crystalLedger.usedInd - q.crystalLedger.usedInd)).toBeCloseTo(1, 5);
      expect(sum((b) => b.useMil + b.useWar) / (s.crystalLedger.usedMil - q.crystalLedger.usedMil)).toBeCloseTo(1, 5);
      checked++;
    }
    expect(checked).toBeGreaterThan(3);
  });
  it('国のない年には出ない。読み取りだけで記録を変えない', () => {
    const h = isekai(), gone = h.polities.find((p) => p.fell !== null)!, s = snapshotAt(h, 3000), before = JSON.stringify([[...s.crystalReserve], s.crystalLedger]);
    expect([crystalBalance(h, gone.id, 3000), crystalBalance(h, gone.id, gone.founded - 10)]).toEqual([null, null]);
    crystalSpread(h, 3000);
    expect(JSON.stringify([[...s.crystalReserve], s.crystalLedger])).toBe(before);
  });
  it('0 の意味: 鉱床なし・配る魔石なし・成立した期間・人間なしを書き分ける。文に評価や起きていない出来事を書かない', () => {
    const h = isekai(), seen = new Set<string>();
    for (const b of each(h)) {
      const t = balanceText(b);
      for (const q of Object.values(t)) if (q) clean(q);
      if (!b.counted) { seen.add('new'); expect(t.state).toContain('0 は不足を意味しない'); expect(balanceTable(b).need).toEqual([]); continue; }
      if (b.mined === 0 && !b.deposits.length) { seen.add('none'); expect(t.mined).toContain('領土に鉱床がない'); }
      if (b.start + b.mined + b.imported === 0 && b.people > 0) { seen.add('empty'); expect(t.state).toContain('需要の全量が不足'); expect(b.peopleFrom).toBe('record'); expect(t.need).toContain('概算'); }
      if (lackOf(b) > 0 && b.captured > 0) expect(t.stock).toContain('滅ぼした国・服属した国から移った備蓄');
    }
    expect([...seen].sort()).toEqual(['empty', 'new', 'none']);
    const b = each(h).find((x) => x.counted)!, zero = { ...b, start: 0, mined: 0, imported: 0, exported: 0, captured: 0, end: 0, useInd: 0, useMil: 0, needInd: 0, needMil: 0, fillInd: 0, fillMil: 0, people: 0 };
    expect(balanceText(zero).state).toContain('需要も消費も 0'); expect(balanceTable(zero).need.map((r) => r.fill)).toEqual([null, null, null]); clean(Object.values(balanceText(zero)).join(''));
  });
  it('量の丸め: 桁は表で 1 つ。0 でない量を 0 と書かない', () => {
    const u = CB_UNIT;
    expect([digitsFor([12345 * u]), digitsFor([12.3 * u, 1 * u]), digitsFor([0])]).toEqual([0, 2, 0]);
    expect([amount(0, 1), amount(0.01 * u, 1), amount(1234.56 * u, 1)]).toEqual(['0', '0.1 未満', '1,234.6']);
  });
  it('配分の決まりの説明が、歴史の計算の式と係数に合う', () => {
    const src = readFileSync('src/engine/history.ts', 'utf8');
    for (const q of ['const wMil = (0.2 + pw(e.martial)) * (atWar ? 2 : 1);', 'const wInd = 0.2 + pw(e.arcane) + pw(e.traffic);', 'const cap = RESERVE_YEARS * (demandPerPerson + MIL_DEMAND) * e.pop;', 'shareMil: wMil / (wMil + wInd)']) expect(src).toContain(q);
    expect(CB_RULES.join('')).toContain(`平時の需要の ${RESERVE_YEARS} 年分まで`); expect(CB_RULES.join('')).toContain('0.5 倍'); expect(CB_RULES.join('')).toContain('平時の 3 倍');
  });
  it('画面: 表・決まり・注記・「魔石の見通し」との役割の違いが出る', () => {
    const h = isekai(), id = alive(h, 3000).find((i) => crystalBalance(h, i, 3000)!.mined > 0)!, html = renderToStaticMarkup(createElement(NationCrystalBalance, { h, id, year: 3000 }));
    for (const q of [...CB_RULES, ...CB_NOTES, CB_ROLE]) expect(html).toContain(q.replaceAll('州', '区画'));
    for (const q of ['2990 年の備蓄', '3000 年の備蓄', '採掘', '産業の消費', '軍事の消費', '充足率', '単位: 100 万分の 1 マナ']) expect(html).toContain(q);
    expect(html).not.toContain('州');
  });
});

describe('余りと不足の分布', () => {
  it('分類は重ならず、合計が国ごとの値と合う。余る備蓄の線を上げると余りは増えない', () => {
    const h = isekai();
    for (const y of [1000, 2000, 3000]) {
      const d = crystalSpread(h, y), sum = (f: (r: (typeof d.rows)[number]) => number) => d.rows.reduce((a, r) => a + f(r), 0);
      expect(Object.values(d.count).reduce((a, b) => a + b, 0)).toBe(alive(h, y).length);
      expect(d.fills.reduce((a, b) => a + b, 0)).toBe(d.count.short);
      expect(d.lack).toBeCloseTo(sum((r) => r.lack), 12);
      for (const r of d.rows) {
        const b = crystalBalance(h, r.id, y)!;
        expect(r.kind === 'short').toBe(lackOf(b) > 0);
        if (r.kind !== 'spare') expect([r.stock, r.mining]).toEqual([0, 0]); else expect(r.stock).toBeCloseTo(Math.max(0, b.end - CB_KEEP_YEARS * peaceNeed(b)), 12);
        for (const o of r.reach) expect(d.rows.find((x) => x.id === o)!.kind).toBe('spare');
        for (const o of r.next) expect(r.reach).toContain(o);
      }
      expect(crystalSpread(h, y, 5).stock).toBeGreaterThanOrEqual(d.stock); expect(crystalSpread(h, y, 20).stock).toBeLessThanOrEqual(d.stock);
      expect(d.orphan).toBeLessThanOrEqual(1e-6 * snapshotAt(h, y).crystalLedger.reserve); // 次の作業 49 周目から、服属した国の備蓄も勝者へ移る
    }
  });
  it('売買の後に残った余りであること、同じ余りを何度も数えること、仮置きを書く', () => {
    const html = renderToStaticMarkup(createElement(CrystalSpreadBody, { h: isekai(), year: 3000 }));
    for (const q of [...CB_SPREAD_DEFS, CB_SPREAD_NOTE]) { expect(html).toContain(q.replaceAll('州', '区画')); clean(q); }
    expect(CB_SPREAD_NOTE).toContain('売買と戦争が済んだ後に残ったもの'); expect(CB_SPREAD_NOTE).toContain('同じ余る国を数えている'); expect(CB_SPREAD_DEFS.join('')).toContain('仮置き');
    expect(html).not.toMatch(/NaN|Infinity|undefined/);
  });
});

describe('47 周目の P2', () => {
  const x = (o: Partial<ProvinceFood>) => { const v: ProvinceFood = { province: 0, areaKm2: 1, mana: 1, farm: 0, herd: 0, fish: 0, ...o }; return provinceFoodText({ ...v, key: foodClass(v) }); };
  it('丸めた値で境目の側が読めない区画だけ、判定を添える', () => {
    expect(x({ mana: 2.004605, farm: 5 })).toContain('魔性生物量 2.00（2超）・'); expect(x({ mana: 2, farm: 5 })).toContain('魔性生物量 2.00・'); expect(x({ mana: 2.01, farm: 5 })).toContain('魔性生物量 2.01・'); expect(x({ mana: 1.996 })).toContain('魔性生物量 2.00・');
    expect(x({ farm: 0.96 })).toMatch(/人間が食べられる分 1\.0（1未満）$/); expect(x({ farm: 1 })).toMatch(/人間が食べられる分 1\.0$/); expect(x({ farm: 0.94 })).toMatch(/人間が食べられる分 0\.9$/);
    expect(edgeText(1.04, 1, FL.humanMin, (v) => v >= FL.humanMin, '以上', '未満')).toBe('1.0');
  });
  it('住民の説明に、領内にない分類を書かない。両方あれば合計で書く', () => {
    const h = isekai(); let one = 0;
    for (const id of alive(h, 3000)) {
      const c = nationFoodLand(h, id, 3000)!, gap = foodLandText(c).gap, has = (k: string) => c.rows.find((r) => r.key === k)!.provinces > 0;
      if (!gap) continue;
      expect([gap.includes('「魔族向けだけ」'), gap.includes('「どちらでもない」')]).toEqual([has('demon'), has('none')]);
      expect(gap.includes('人間が計 ')).toBe(has('demon') && has('none'));
      if (has('demon') !== has('none')) one++;
    }
    expect(one).toBeGreaterThan(0);
  });
});
