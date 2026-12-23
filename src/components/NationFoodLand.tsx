// 食の非対称（次の作業 47 周目。表示だけ。値と文は engine/foodLand.ts の結果をそのまま出す）: 人間向け・魔族向けの食料が採れる土地の内訳と、分け方、区画ごとの元の値
import { useMemo, useState } from 'react';
import type { History } from '../engine/history';
import { FL_NOTES, FL_RULES, FOOD_NAME, foodLandText, nationFoodLand, provinceFoodText, rowShare } from '../engine/foodLand';
import { placeLabel } from '../engine/placeLabel';
import { cityNameOf } from './names';
import { fmtArea, term } from './terms';
import { BTN } from './ui';

const FIRST = 6;
export function NationFoodLand({ h, id, year }: { h: History; id: number; year: number }) {
  const c = useMemo(() => nationFoodLand(h, id, year), [h, id, year, h.snapshots.length]);
  const [all, setAll] = useState(false);
  if (!c) return null;
  const t = foodLandText(c), shown = all ? c.list : c.list.slice(0, FIRST);
  return (
    <section className="space-y-1 text-[11px] text-slate-300" data-testid="nation-food-land">
      <h4 className="text-xs font-semibold text-slate-300">採れる食料で分けた土地（推定）</h4>
      <p>{term(t.lead)}。</p>
      <table className="w-full table-fixed" data-testid="food-land-table">
        <colgroup><col /><col className="w-[18%]" /><col className="w-[25%]" /><col className="w-[23%]" /></colgroup>
        <thead><tr className="border-b border-slate-700 text-[10px] text-slate-400"><th scope="col" className="text-left font-normal">採れる食料</th><th scope="col" className="text-right font-normal">区画</th><th scope="col" className="text-right font-normal">面積</th><th scope="col" className="text-right font-normal">面積 %</th></tr></thead>
        <tbody>
          {c.rows.map((r) => (
            <tr key={r.key} className="border-b border-slate-800/70" data-class={r.key}>
              <th scope="row" className="py-0.5 text-left font-normal">{FOOD_NAME[r.key]}</th>
              <td className="text-right font-mono text-slate-200">{r.provinces}</td>
              <td className="text-right font-mono text-slate-200">{fmtArea(r.areaKm2).replace(/ ?km²/, '')}</td>
              <td className="text-right font-mono text-slate-200">{rowShare(c, r)}</td>
            </tr>
          ))}
          <tr className="border-t border-slate-600 font-bold"><th scope="row" className="py-0.5 text-left">合計</th><td className="text-right font-mono">{c.provinces}</td><td className="text-right font-mono">{fmtArea(c.areaKm2).replace(/ ?km²/, '')}</td><td className="text-right font-mono">100.0%</td></tr>
        </tbody>
      </table>
      <p className="text-[10px] text-slate-400">面積の単位は km²。</p>
      <p data-testid="food-land-sums">{term(t.sums)}。</p>
      {t.zero && <p data-testid="food-land-zero">{term(t.zero)}。</p>}
      <p>{term(t.people)}。</p>
      {t.gap && <p>{term(t.gap)}。</p>}
      <details data-testid="food-land-rules">
        <summary className="cursor-pointer text-sky-300 max-sm:py-3.5">分け方と境目（仮置き）</summary>
        <ul className="list-disc space-y-0.5 pl-4">{FL_RULES.map((x) => <li key={x}>{term(x)}。</li>)}</ul>
        <p className="mt-1">{term(t.range)}。</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[10px] text-slate-400">{FL_NOTES.map((x) => <li key={x}>{term(x)}。</li>)}</ul>
      </details>
      <details data-testid="food-land-list">
        <summary className="cursor-pointer text-sky-300 max-sm:py-3.5">区画ごとの元の値（面積の大きい順）</summary>
        <p className="text-[10px] text-slate-400">収容力の単位は 人/km²。</p>
        <ul>
          {shown.map((x) => (
            <li key={x.province} className="border-b border-slate-800/70 py-1">
              <span className="break-words text-slate-200">{placeLabel(h, x.province, c.year, cityNameOf)}: <b>{FOOD_NAME[x.key]}</b></span>
              <div className="text-[10px] text-slate-400">{term(provinceFoodText(x))}</div>
            </li>
          ))}
        </ul>
        {c.list.length > shown.length && <button type="button" onClick={() => setAll(true)} className={`${BTN} mt-1 max-sm:min-h-11`}>ほか {c.list.length - shown.length} 区画も見る</button>}
      </details>
    </section>
  );
}
