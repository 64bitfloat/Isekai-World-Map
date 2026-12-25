// 疫病の影響（次の作業 53 周目。値と文は engine/epidemicView.ts の結果をそのまま出す）: 国の欄（特色）・地点の欄（区画）・統計の欄（世界）
import { useMemo, useState } from 'react';
import type { HistEvent, History } from '../engine/history';
import { fmtPopQ } from '../engine/claims';
import { placeLabel } from '../engine/placeLabel';
import { EPIDEMIC_RULES, NATION_SCOPE_NOTE, epidemicEventNote, isMajor, isOngoing, landEpidemicText, listNote, majorCountText, nationEpidemicText, nationEpidemics, provinceEpidemic, provinceEpidemicText, spanText, worldEpidemics, type LandEpidemic } from '../engine/epidemicView';
import { useWorldStore } from '../store/useWorldStore';
import { cityNameOf } from './names';
import { term } from './terms';
import { BTN, InfoTip, SectionTitle } from './ui';

const FIRST = 5;
function Rules() {
  return (
    <details data-testid="epidemic-rules">
      <summary className="cursor-pointer text-sky-300 max-sm:py-3.5">疫病の計算のきまり（仮置き）</summary>
      <ul className="list-disc space-y-0.5 pl-4">{EPIDEMIC_RULES.map((x) => <li key={x}>{term(x)}。</li>)}</ul>
    </details>
  );
}
function EpidemicTable({ h, list, year, world }: { h: History; list: readonly LandEpidemic[]; year: number; world?: boolean }) {
  const [all, setAll] = useState(false), shown = all ? list : list.slice(0, FIRST);
  if (!list.length) return null;
  return (
    <>
      <table className="w-full table-fixed" data-testid="epidemic-table">
        <colgroup><col /><col className="w-[26%]" /></colgroup>
        <thead><tr className="border-b border-slate-700 text-[10px] text-slate-400"><th scope="col" className="text-left font-normal">流行（新しい順）</th><th scope="col" className="text-right font-normal">減った人口</th></tr></thead>
        <tbody>
          {shown.map((x) => (
            <tr key={x.epidemic.year} className="border-b border-slate-800/70 align-top">
              <th scope="row" className="break-words py-1 text-left font-normal text-slate-200">
                {spanText(x)}{world && isMajor(x.epidemic, x.lost) ? '・大流行' : ''}{world && isOngoing(x.epidemic, year) ? '・流行中' : ''}
                <div className="text-[10px] text-slate-400">始まり: {x.epidemic.year} 年、{placeLabel(h, x.epidemic.province, x.epidemic.year, cityNameOf)}</div>
                <div className="text-[10px] text-slate-400">{term(landEpidemicText(x, year))}</div>
              </th>
              <td className="py-1 text-right font-mono text-slate-200">{x.lost < 1e4 ? '1万未満' : fmtPopQ(x.lost)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.length > shown.length && <button type="button" onClick={() => setAll(true)} className={`${BTN} max-sm:min-h-11`}>ほか {list.length - shown.length} 回も見る</button>}
    </>
  );
}

export function NationEpidemicImpact({ h, id, year }: { h: History; id: number; year: number }) {
  const c = useMemo(() => nationEpidemics(h, id, year), [h, id, year, h.snapshots.length]);
  if (!c) return null;
  return (
    <section className="space-y-1 text-[11px] text-slate-300" data-testid="nation-epidemics">
      <h4 className="text-xs font-semibold text-slate-300">疫病の影響</h4>
      <p>{term(nationEpidemicText(c))}。</p>
      <p className="text-[10px] text-slate-400" data-testid="nation-epidemic-scope">{term(NATION_SCOPE_NOTE)}。</p>
      <EpidemicTable h={h} list={c.list} year={c.year} />
      <Rules />
    </section>
  );
}

/** 地点を含む区画で流行した最後の疫病。表示年までになければ出さない */
export function ProvinceEpidemicImpact({ i }: { i: number }) {
  const h = useWorldStore((s) => s.history), year = useWorldStore((s) => s.year), p = h?.map.cellProvince[i] ?? -1;
  const x = h && p >= 0 ? provinceEpidemic(h, p, year) : null;
  if (!x) return null;
  return (
    <div data-testid="province-epidemic">
      <SectionTitle>区画での疫病（{x.year} 年まで）</SectionTitle>
      <p className="text-[11px] leading-snug text-slate-200">
        <InfoTip label={term(provinceEpidemicText(x))}>
          <ul className="space-y-0.5 text-slate-300">{EPIDEMIC_RULES.map((m) => <li key={m}>{term(m)}</li>)}</ul>
        </InfoTip>
      </p>
    </div>
  );
}

/** 大流行の記事の範囲（世界全体の値と、載る国）。ほかの種類の出来事には出さない */
export function EpidemicEventNote({ e }: { e: HistEvent }) {
  return e.kind === 'epidemic' ? <p className="mt-1 text-[10px] text-slate-400" data-testid="epidemic-event-scope">{term(epidemicEventNote(e))}。</p> : null;
}

/** 統計タブ: 世界の疫病の記録（表示年まで。開いたときだけ計算する） */
export function EpidemicStatsBody({ h, year }: { h: History; year: number }) {
  const list = useMemo(() => worldEpidemics(h, year).reverse(), [h, year, h.snapshots.length]);
  const major = list.filter((x) => isMajor(x.epidemic, x.lost)).length;
  return (
    <div className="space-y-1 text-[11px] text-slate-300" data-testid="epidemic-stats">
      <p>{list.length ? `${year} 年までに ${list.length} 回。うち大流行（死者が世界の人口の 1% 以上）${major} 回${listNote(list, year)}。` : `${year} 年までに、疫病の記録はない。`}</p>
      {list.length > 0 && <p className="text-[10px] text-slate-400" data-testid="epidemic-major-note">{term(majorCountText(list, year))}。</p>}
      <EpidemicTable h={h} list={list} year={year} world />
      <Rules />
    </div>
  );
}
export function EpidemicStatsSection() {
  const h = useWorldStore((s) => s.history), world = useWorldStore((s) => s.world), year = useWorldStore((s) => s.year);
  const [open, setOpen] = useState(false);
  if (!h || h.world !== world || !h.epidemics) return null;
  return (
    <section>
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary className="cursor-pointer max-sm:py-2.5"><span className="inline-block align-middle"><SectionTitle>疫病の記録（{year} 年まで）</SectionTitle></span></summary>
        {open && <EpidemicStatsBody h={h} year={year} />}
      </details>
    </section>
  );
}
