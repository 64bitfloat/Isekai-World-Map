// 滅んだ国の旧領土・言語・宗教・旧首都の、その後の記録（次の作業 47 周目。表示だけ。値と文は engine/cultureRemains.ts の結果をそのまま出す）。滅亡後の年だけに出す
import { useMemo, useState } from 'react';
import type { History } from '../engine/history';
import { RM_NOTES, RM_SCOPE, RM_UNKNOWN, cultureRemains, landShare, ownerShare, remainsText } from '../engine/cultureRemains';
import { polityLabel } from '../engine/polityNames';
import { term } from './terms';
import { BTN } from './ui';

const FIRST = 5;
const HEAD = 'border-b border-slate-700 align-bottom text-[10px] text-slate-400';
export function CultureRemains({ h, id, year, onSelect }: { h: History; id: number; year: number; onSelect: (id: number) => void }) {
  const c = useMemo(() => cultureRemains(h, id, year), [h, id, year, h.snapshots.length]);
  const [all, setAll] = useState(false);
  if (!c) return null;
  const title = <h4 className="text-xs font-semibold text-slate-300">旧領土と言語・宗教の残り方（推定）</h4>;
  if (c === 'unknown') return <section className="space-y-1 text-[11px] text-slate-300" data-testid="culture-remains" data-state="unknown">{title}<p>{term(RM_UNKNOWN)}。</p></section>;
  const t = remainsText(h, c), nations = c.owners.filter((r) => r.id >= 0), free = c.owners[c.owners.length - 1], shown = all ? nations : nations.slice(0, FIRST);
  return (
    <section className="space-y-1.5 text-[11px] text-slate-300" data-testid="culture-remains" data-state="known">
      {title}
      <p className="text-[10px] text-slate-400" data-testid="remains-scope">{term(RM_SCOPE)}。</p>
      <p>{term(t.lead)}。</p>
      <table className="w-full table-fixed" data-testid="remains-owners">
        <colgroup><col /><col className="w-[16%]" /><col className="w-[24%]" /></colgroup>
        <thead><tr className={HEAD}><th scope="col" className="text-left font-normal">{c.year} 年の持ち主</th><th scope="col" className="text-right font-normal">区画</th><th scope="col" className="text-right font-normal">旧領土の %</th></tr></thead>
        <tbody>
          {shown.map((r) => (
            <tr key={r.id} className="border-b border-slate-800/70">
              <th scope="row" className="text-left font-normal"><button type="button" onClick={() => onSelect(r.id)} className="break-words py-0.5 text-left text-sky-300 underline max-sm:min-h-11 max-sm:min-w-11">{term(polityLabel(h, r.id, c.year))}</button></th>
              <td className="text-right font-mono text-slate-200">{r.provinces}</td><td className="text-right font-mono text-slate-200">{ownerShare(c, r)}</td>
            </tr>
          ))}
          <tr className="border-b border-slate-800/70"><th scope="row" className="py-0.5 text-left font-normal">無主地</th><td className="text-right font-mono text-slate-200">{free.provinces}</td><td className="text-right font-mono text-slate-200">{ownerShare(c, free)}</td></tr>
          <tr className="border-t border-slate-600 font-bold"><th scope="row" className="py-0.5 text-left">合計{nations.length > shown.length ? `（全 ${nations.length} か国）` : ''}</th><td className="text-right font-mono">{c.land.length}</td><td className="text-right font-mono">100.0%</td></tr>
        </tbody>
      </table>
      {nations.length > shown.length && <button type="button" onClick={() => setAll(true)} className={`${BTN} max-sm:min-h-11`}>ほか {nations.length - shown.length} か国も見る</button>}
      <table className="w-full table-fixed" data-testid="remains-traces">
        <colgroup><col /><col className="w-[17%]" /><col className="w-[17%]" /><col className="w-[24%]" /></colgroup>
        <thead><tr className={HEAD}><th scope="col" className="text-left font-normal">代表が同じ区画</th><th scope="col" className="text-right font-normal">{c.seen} 年</th><th scope="col" className="text-right font-normal">{c.year} 年</th><th scope="col" className="text-right font-normal">旧領土の %<br />（{c.year} 年）</th></tr></thead>
        <tbody>
          {([['言語', t.languageName, c.language], ['宗教', t.faithName, c.faith]] as const).map(([k, name, x]) => (
            <tr key={k} className="border-b border-slate-800/70 align-top">
              <th scope="row" className="break-words py-0.5 pr-1 text-left font-normal"><span className="text-slate-400">{k}: </span>{term(name)}</th>
              <td className="text-right font-mono text-slate-200">{x.then}</td><td className="text-right font-mono text-slate-200">{x.now}</td><td className="text-right font-mono text-slate-200">{landShare(c, x.now)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>{term(t.language)}。</p>
      <p>{term(t.faith)}。</p>
      <p data-testid="remains-seat"><span className="text-slate-400">旧首都: </span>{term(t.seat)}。</p>
      <details>
        <summary className="cursor-pointer text-sky-300 max-sm:py-3.5">数え方</summary>
        <ul className="list-disc space-y-0.5 pl-4 text-[10px] text-slate-400">{RM_NOTES.map((x) => <li key={x}>{term(x)}。</li>)}</ul>
      </details>
    </section>
  );
}
