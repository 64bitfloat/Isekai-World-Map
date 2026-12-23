// 魔石の収支（次の作業 48 周目。表示だけ。値と文は engine/crystalBalance.ts の結果をそのまま出す）
// 国の詳細「特色」: 1 期間（10 年）の備蓄・採掘・消費の等式と、需要・配分・不足。統計タブ: 世界の余りと不足の分布（開いたときだけ計算する）
import { useMemo, useState } from 'react';
import type { History } from '../engine/history';
import { CB_KEEP_YEARS, CB_NOTES, CB_ROLE, CB_RULES, CB_SPREAD_DEFS, CB_SPREAD_NOTE, amount, balanceTable, balanceText, crystalBalance, crystalSpread, digitsFor } from '../engine/crystalBalance';
import { share } from '../engine/nationDeps';
import { useWorldStore } from '../store/useWorldStore';
import { term } from './terms';
import { SectionTitle } from './ui';

export function NationCrystalBalance({ h, id, year }: { h: History; id: number; year: number }) {
  const b = useMemo(() => crystalBalance(h, id, year), [h, id, year, h.snapshots.length]);
  if (!b) return null;
  const t = balanceText(b), { digits, flow, need } = balanceTable(b), num = (v: number) => amount(v, digits);
  return (
    <section className="space-y-1 text-[11px] text-slate-300" data-testid="nation-crystal-balance">
      <h4 className="text-xs font-semibold text-slate-300">魔石の収支（{b.from}〜{b.year} 年）</h4>
      <p>{term(t.lead)}。</p>
      <p data-testid="crystal-state">{term(t.state)}。</p>
      <table className="w-full" data-testid="crystal-flow">
        <caption className="pb-0.5 text-left text-[10px] text-slate-400">備蓄の出入り（単位: 100 万分の 1 マナ）</caption>
        <tbody>
          {flow.map((r) => (
            <tr key={r.key} data-row={r.key} className={r.key === 'end' ? 'border-t border-slate-600 font-bold' : 'border-b border-slate-800/70'}>
              <td className="w-4 text-slate-400">{r.sign}</td>
              <th scope="row" className={`py-0.5 text-left ${r.key === 'end' ? '' : 'font-normal'}`}>{r.name}</th>
              <td className="text-right font-mono text-slate-200">{num(r.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {b.unknownCapture && <p>奪った備蓄の量が記録にない出来事があり、この期間の等式は確かめられない。</p>}
      {t.stock && <p>{term(t.stock)}。</p>}
      {t.mined && <p>{term(t.mined)}。</p>}
      {need.length > 0 && (
        <table className="w-full" data-testid="crystal-need">
          <caption className="pb-0.5 text-left text-[10px] text-slate-400">需要と配分（同じ期間・同じ単位）</caption>
          <thead><tr className="border-b border-slate-700 text-[10px] text-slate-400"><th scope="col" className="text-left font-normal">使い道</th><th scope="col" className="text-right font-normal">需要</th><th scope="col" className="text-right font-normal">配分</th><th scope="col" className="text-right font-normal">不足</th><th scope="col" className="text-right font-normal">充足率</th></tr></thead>
          <tbody>
            {need.map((r) => (
              <tr key={r.key} data-row={r.key} className={r.key === 'all' ? 'border-t border-slate-600 font-bold' : 'border-b border-slate-800/70'}>
                <th scope="row" className={`py-0.5 text-left ${r.key === 'all' ? '' : 'font-normal'}`}>{r.name}</th>
                <td className="text-right font-mono text-slate-200">{num(r.need)}</td>
                <td className="text-right font-mono text-slate-200">{num(r.use)}</td>
                <td className="text-right font-mono text-slate-200">{num(r.lack)}</td>
                <td className="text-right font-mono text-slate-200">{r.fill === null ? '—' : share(r.fill)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {t.need && <p>{term(t.need)}。</p>}
      {t.gained && <p>{term(t.gained)}。</p>}
      <details data-testid="crystal-rules">
        <summary className="cursor-pointer text-sky-300 max-sm:py-3.5">配分の決まりと数え方（仮置き）</summary>
        <ul className="list-disc space-y-0.5 pl-4">{CB_RULES.map((x) => <li key={x}>{term(x)}。</li>)}</ul>
        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[10px] text-slate-400">{[...CB_NOTES, CB_ROLE].map((x) => <li key={x}>{term(x)}。</li>)}</ul>
      </details>
    </section>
  );
}

export function CrystalSpreadBody({ h, year }: { h: History; year: number }) {
  const d = useMemo(() => crystalSpread(h, year), [h, year, h.snapshots.length]);
  const c = d.count, all = d.rows.length, digits = digitsFor([d.need]), num = (v: number) => amount(v, digits), days = d.rows.flatMap((r) => (r.days === null ? [] : [r.days])).sort((a, b) => a - b);
  const rows: [string, string][] = [
    ['足りない国', `${c.short} / ${all} か国`],
    ['　充足率 0・半分未満・半分以上', d.fills.join('・')],
    ['余る国', `${c.spare} か国`],
    ['過不足なし', `${c.even} か国`],
    ...(c.out ? [['この期間に成立（対象外）', `${c.out} か国`] as [string, string]] : []),
    ['需要の合計（10 年分）', num(d.need)],
    ['不足の合計（10 年分）', `${num(d.lack)}（需要の ${d.need > 0 ? share(d.lack / d.need) : '—'}）`],
    [`余る備蓄（${CB_KEEP_YEARS} 年分を超える分）`, num(d.stock)],
    ['採掘の余力（1 年あたり）', num(d.mining)],
    ['余る国に届く足りない国', `${d.linked} か国`],
    ['　うち交易網で直につながる', `${d.adjacent} か国`],
    ['　最も近い余る国への運ぶ手間', days.length ? `中央値 ${Math.round(days[Math.floor((days.length - 1) / 2)])} 日` : '—'],
    ['届く組の数', `${d.pairs} 組（余る国は ${d.sources} か国）`],
    ['消えた国に残り、移っていない備蓄', num(d.orphan)],
  ];
  return (
    <div className="space-y-1 text-[11px]" data-testid="crystal-spread">
      <dl>
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-2 border-b border-slate-800/70 py-0.5"><dt className="text-slate-400">{k}</dt><dd className="text-right text-slate-200">{v}</dd></div>
        ))}
      </dl>
      <p className="text-[10px] text-slate-400">量の単位は 100 万分の 1 マナ。</p>
      <ul className="list-disc space-y-0.5 pl-4 text-[10px] leading-relaxed text-slate-400">{[...CB_SPREAD_DEFS, CB_SPREAD_NOTE].map((x) => <li key={x}>{term(x)}。</li>)}</ul>
    </div>
  );
}

export function CrystalSpreadSection() {
  const h = useWorldStore((s) => s.history), world = useWorldStore((s) => s.world), year = useWorldStore((s) => s.year);
  const [open, setOpen] = useState(false);
  if (!h || h.world !== world) return null;
  return (
    <section>
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary className="cursor-pointer max-sm:py-2"><span className="inline-block align-middle"><SectionTitle>魔石の余りと不足（{year} 年）</SectionTitle></span></summary>
        {open && <CrystalSpreadBody h={h} year={year} />}
      </details>
    </section>
  );
}
