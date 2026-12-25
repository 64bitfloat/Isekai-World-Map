// 大噴火の影響（次の作業 52 周目。値と文は engine/eruptionView.ts の結果をそのまま出す）: 国の欄（特色）・地点の欄（区画）・統計の欄（世界）
import { useMemo, useState } from 'react';
import type { History } from '../engine/history';
import { placeLabel } from '../engine/placeLabel';
import { ERUPTION_RULES, landColdText, nationEruptionText, nationEruptions, provinceEruption, provinceEruptionText, provinceManaText, sourceName, worldEruptions, type LandCold } from '../engine/eruptionView';
import { saltPct } from '../engine/salinityView';
import { useWorldStore } from '../store/useWorldStore';
import { cityNameOf } from './names';
import { term } from './terms';
import { BTN, InfoTip, SectionTitle } from './ui';

const FIRST = 5;
function Rules() {
  return (
    <details data-testid="eruption-rules">
      <summary className="cursor-pointer text-sky-300 max-sm:py-3.5">大噴火の計算のきまり（仮置き）</summary>
      <ul className="list-disc space-y-0.5 pl-4">{ERUPTION_RULES.map((x) => <li key={x}>{term(x)}。</li>)}</ul>
    </details>
  );
}
function EruptionTable({ h, list, lossHead }: { h: History; list: readonly LandCold[]; lossHead: string }) {
  const [all, setAll] = useState(false), shown = all ? list : list.slice(0, FIRST);
  if (!list.length) return null;
  return (
    <>
      <table className="w-full table-fixed" data-testid="eruption-table">
        <colgroup><col /><col className="w-[26%]" /></colgroup>
        <thead><tr className="border-b border-slate-700 text-[10px] text-slate-400"><th scope="col" className="text-left font-normal">噴火（新しい順）</th><th scope="col" className="text-right font-normal">{lossHead}</th></tr></thead>
        <tbody>
          {shown.map((x) => (
            <tr key={x.eruption.year} className="border-b border-slate-800/70 align-top">
              <th scope="row" className="break-words py-1 text-left font-normal text-slate-200">
                {x.eruption.year} 年・規模 {x.eruption.size.toFixed(1)}・{sourceName(x.eruption)}
                <div className="text-[10px] text-slate-400">{placeLabel(h, x.eruption.province, x.eruption.year, cityNameOf)}</div>
                <div className="text-[10px] text-slate-400">{term(landColdText(x))}</div>
              </th>
              <td className="py-1 text-right font-mono text-slate-200">{x.farms ? saltPct(x.loss) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.length > shown.length && <button type="button" onClick={() => setAll(true)} className={`${BTN} max-sm:min-h-11`}>ほか {list.length - shown.length} 回も見る</button>}
    </>
  );
}

export function NationEruptionImpact({ h, id, year }: { h: History; id: number; year: number }) {
  const c = useMemo(() => nationEruptions(h, id, year), [h, id, year, h.snapshots.length]);
  if (!c) return null;
  return (
    <section className="space-y-1 text-[11px] text-slate-300" data-testid="nation-eruptions">
      <h4 className="text-xs font-semibold text-slate-300">大噴火の影響</h4>
      <p>{term(nationEruptionText(c))}。</p>
      <EruptionTable h={h} list={c.list} lossHead="領土の収容力の減り" />
      <Rules />
    </section>
  );
}

/** 地点を含む区画の、最後の大噴火の影響。表示年までに噴火がなければ出さない */
export function ProvinceEruptionImpact({ i }: { i: number }) {
  const h = useWorldStore((s) => s.history), year = useWorldStore((s) => s.year), p = h?.map.cellProvince[i] ?? -1;
  const x = h && p >= 0 ? provinceEruption(h, p, year) : null;
  if (!x) return null;
  return (
    <div data-testid="province-eruption">
      <SectionTitle>区画への大噴火の影響（{x.year} 年まで）</SectionTitle>
      <p className="text-[11px] leading-snug text-slate-200">
        <InfoTip label={`${term(provinceEruptionText(x))}。${term(provinceManaText(x))}`}>
          <ul className="space-y-0.5 text-slate-300">{ERUPTION_RULES.map((m) => <li key={m}>{term(m)}</li>)}</ul>
        </InfoTip>
      </p>
    </div>
  );
}

/** 統計タブ: 世界の大噴火の記録（表示年まで。開いたときだけ計算する） */
export function EruptionStatsBody({ h, year }: { h: History; year: number }) {
  const list = useMemo(() => worldEruptions(h, year).reverse(), [h, year, h.snapshots.length]);
  return (
    <div className="space-y-1 text-[11px] text-slate-300" data-testid="eruption-stats">
      <p>{list.length ? `${year} 年までに ${list.length} 回。` : `${year} 年までに、大噴火の記録はない。`}</p>
      <EruptionTable h={h} list={list} lossHead="世界の収容力の減り" />
      <Rules />
    </div>
  );
}
export function EruptionStatsSection() {
  const h = useWorldStore((s) => s.history), world = useWorldStore((s) => s.world), year = useWorldStore((s) => s.year);
  const [open, setOpen] = useState(false);
  if (!h || h.world !== world || !h.eruptions) return null;
  return (
    <section>
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary className="cursor-pointer max-sm:py-2"><span className="inline-block align-middle"><SectionTitle>大噴火の記録（{year} 年まで）</SectionTitle></span></summary>
        {open && <EruptionStatsBody h={h} year={year} />}
      </details>
    </section>
  );
}
