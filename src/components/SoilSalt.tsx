// 灌漑地の塩分（次の作業 51 周目。値と文は engine/salinityView.ts の結果をそのまま出す）: 国の欄（特色）と、地点の欄（区画）
import { useMemo, useState } from 'react';
import type { History } from '../engine/history';
import { placeLabel } from '../engine/placeLabel';
import { SALT_RULES, nationSalt, nationSaltText, provinceSalt, provinceSaltText, saltPct, saltTrend, saltWhy } from '../engine/salinityView';
import { useWorldStore } from '../store/useWorldStore';
import { cityNameOf } from './names';
import { term } from './terms';
import { BTN, InfoTip, SectionTitle } from './ui';

const FIRST = 5;
export function NationSoilSalt({ h, id, year }: { h: History; id: number; year: number }) {
  const c = useMemo(() => nationSalt(h, id, year), [h, id, year, h.snapshots.length]);
  const [all, setAll] = useState(false);
  if (!c) return null;
  const shown = all ? c.list : c.list.slice(0, FIRST);
  return (
    <section className="space-y-1 text-[11px] text-slate-300" data-testid="nation-soil-salt">
      <h4 className="text-xs font-semibold text-slate-300">灌漑地の塩分</h4>
      <p>{term(nationSaltText(c))}。</p>
      {c.list.length > 0 && (
        <table className="w-full table-fixed" data-testid="soil-salt-table">
          <colgroup><col /><col className="w-[22%]" /><col className="w-[24%]" /></colgroup>
          <thead><tr className="border-b border-slate-700 text-[10px] text-slate-400"><th scope="col" className="text-left font-normal">区画（減る人数の多い順）</th><th scope="col" className="text-right font-normal">塩分</th><th scope="col" className="text-right font-normal">収容力の減り</th></tr></thead>
          <tbody>
            {shown.map((x) => (
              <tr key={x.province} className="border-b border-slate-800/70 align-top">
                <th scope="row" className="break-words py-1 text-left font-normal text-slate-200">
                  {placeLabel(h, x.province, c.year, cityNameOf)}
                  <div className="text-[10px] text-slate-400">{term(saltTrend(x))}。{term(saltWhy(x))}</div>
                </th>
                <td className="py-1 text-right font-mono text-slate-200">{saltPct(x.salt)}</td>
                <td className="py-1 text-right font-mono text-slate-200">{saltPct(x.cut)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {c.list.length > shown.length && <button type="button" onClick={() => setAll(true)} className={`${BTN} max-sm:min-h-11`}>ほか {c.list.length - shown.length} 区画も見る</button>}
      <details data-testid="soil-salt-rules">
        <summary className="cursor-pointer text-sky-300 max-sm:py-3.5">塩分のたまり方と抜け方（仮置き）</summary>
        <ul className="list-disc space-y-0.5 pl-4">{SALT_RULES.map((x) => <li key={x}>{term(x)}。</li>)}</ul>
      </details>
    </section>
  );
}

/** 地点を含む区画の塩分。塩がたまる条件に当たらない区画には出さない */
export function ProvinceSoilSalt({ i }: { i: number }) {
  const h = useWorldStore((s) => s.history), year = useWorldStore((s) => s.year), p = h?.map.cellProvince[i] ?? -1;
  const x = h && p >= 0 ? provinceSalt(h, p, year) : null;
  if (!x) return null;
  return (
    <div data-testid="province-soil-salt">
      <SectionTitle>区画の灌漑地の塩分（{x.year} 年）</SectionTitle>
      <p className="text-[11px] leading-snug text-slate-200">
        <InfoTip label={term(provinceSaltText(x))}>
          <ul className="space-y-0.5 text-slate-300">{[saltWhy(x), ...SALT_RULES].map((m) => <li key={m}>{term(m)}</li>)}</ul>
        </InfoTip>
      </p>
    </div>
  );
}
