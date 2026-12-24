// 魔石の収支と売買（次の作業 48・49 周目。値と文は engine/crystalBalance.ts の結果をそのまま出す）
// 国の詳細「特色」: 1 期間（10 年）の備蓄・採掘・売買・消費の等式と、売買の相手、需要・配分・不足。統計タブ: 世界の売買と、余り・不足の分布（開いたときだけ計算する）
import { useMemo, useState } from 'react';
import type { History } from '../engine/history';
import { CB_KEEP_YEARS, CB_MARKET_DEFS, CB_NOTES, CB_ROLE, CB_RULES, CB_SPREAD_DEFS, CB_SPREAD_NOTE, UNSOLD_NAME, amount, balanceTable, balanceText, crystalBalance, crystalMarket, crystalSpread, digitsFor, medianOf, tradeText, type UnsoldWhy } from '../engine/crystalBalance';
import { share } from '../engine/nationDeps';
import { useWorldStore } from '../store/useWorldStore';
import { polityNameOf } from './names';
import { term } from './terms';
import { SectionTitle } from './ui';

/** 1% に届かない割合も読めるように、小数 2 桁で出す */
const fine = (v: number) => (v > 0 && v < 0.00005 ? '0.01% 未満' : `${(v * 100).toFixed(2)}%`);

export function NationCrystalBalance({ h, id, year }: { h: History; id: number; year: number }) {
  const b = useMemo(() => crystalBalance(h, id, year), [h, id, year, h.snapshots.length]);
  if (!b) return null;
  const t = balanceText(b), deal = tradeText(b), { digits, flow, need } = balanceTable(b), num = (v: number) => amount(v, digits);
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
      {b.unknownCapture && <p>ほかの国から移った備蓄の量が記録にない出来事があり、この期間の等式は確かめられない。</p>}
      {deal.rows.length > 0 && (
        <table className="w-full" data-testid="crystal-deals">
          <caption className="pb-0.5 text-left text-[10px] text-slate-400">売買の相手（量は同じ単位、対価は売買の時に決めた額で、1 年あたりの富）</caption>
          <thead><tr className="border-b border-slate-700 text-[10px] text-slate-400"><th scope="col" className="text-left font-normal">相手</th><th scope="col" className="text-right font-normal">日数</th><th scope="col" className="whitespace-nowrap pl-1.5 text-right font-normal">送り出し</th><th scope="col" className="whitespace-nowrap pl-1.5 text-right font-normal">届いた</th><th scope="col" className="whitespace-nowrap pl-1.5 text-right font-normal">対価</th></tr></thead>
          <tbody>
            {deal.rows.map((r) => (
              <tr key={r.key} data-row={r.way} className="border-b border-slate-800/70 align-top">
                <th scope="row" className="py-0.5 pr-1 text-left font-normal">{r.way === '買' ? '買った: ' : '売った: '}{polityNameOf(h, r.other)}</th>
                <td className="text-right font-mono text-slate-200">{r.days}</td>
                <td className="pl-1.5 text-right font-mono text-slate-200">{num(r.sent)}</td>
                <td className="pl-1.5 text-right font-mono text-slate-200">{num(r.got)}</td>
                <td className="pl-1.5 text-right font-mono text-slate-200">{r.pay}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {deal.note && <p data-testid="crystal-pay">{deal.note}。</p>}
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
  const c = d.count, all = d.rows.length, digits = digitsFor([d.need]), num = (v: number) => amount(v, digits), days = d.rows.flatMap((r) => (r.days === null ? [] : [r.days])), near = medianOf(days);
  const m = useMemo(() => crystalMarket(h, year), [h, year, h.snapshots.length]), whys = (Object.keys(m.unsold) as UnsoldWhy[]).filter((k) => m.unsoldNations[k] > 0);
  const trade: [string, string][] = [
    ['売買の件数', m.deals ? `${m.deals} 件（売る国 ${m.sellers}・買う国 ${m.buyers}）` : '0 件'],
    ['売りに出した量', num(m.offer)],
    ['送り出した量', `${num(m.sent)}（売りに出した量の ${m.offer > 0 ? share(m.sent / m.offer) : '—'}）`],
    ['　運ぶ間に失われた量', num(m.lost)],
    ['　届いた量', num(m.got)],
    ['届いた量の、売買の前の不足に対する割合', m.lackBefore > 0 ? fine(m.gotAlive / m.lackBefore) : '—'],
    ['運ぶ日数', m.days === null ? '—' : `中央値 ${Math.round(m.days)} 日`],
    ['対価の合計（1 年あたりの富）', m.pay.toFixed(3)],
    ['　買った国の富から引かれた額', `${m.paid.toFixed(3)}${m.unpaidNations ? `（${m.unpaidNations} か国は、滅びたか富が足りず、決めた額より少ない）` : ''}`],
    ['　売った国の富に入った額', m.earned.toFixed(3)],
    ...whys.map((k): [string, string] => [`売れ残り: ${UNSOLD_NAME[k]}`, `${num(m.unsold[k])}（${m.unsoldNations[k]} か国）`]),
  ];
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
    ['　最も近い余る国への運ぶ手間', near === null ? '—' : `中央値 ${Math.round(near)} 日`],
    ['届く組の数', `${d.pairs} 組（余る国のうち届くのは ${d.sources} か国）`],
  ];
  return (
    <div className="space-y-1 text-[11px]" data-testid="crystal-spread">
      <h5 className="text-[11px] font-semibold text-slate-300">この 10 年の売買</h5>
      <dl data-testid="crystal-market">
        {trade.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-2 border-b border-slate-800/70 py-0.5"><dt className="text-slate-400">{k}</dt><dd className="text-right text-slate-200">{v}</dd></div>
        ))}
      </dl>
      <h5 className="pt-1 text-[11px] font-semibold text-slate-300">売買の後に残った余りと不足</h5>
      <dl>
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-2 border-b border-slate-800/70 py-0.5"><dt className="text-slate-400">{k}</dt><dd className="text-right text-slate-200">{v}</dd></div>
        ))}
      </dl>
      <p className="text-[10px] text-slate-400">量の単位は 100 万分の 1 マナ。</p>
      <ul className="list-disc space-y-0.5 pl-4 text-[10px] leading-relaxed text-slate-400">{[...CB_MARKET_DEFS, ...CB_SPREAD_DEFS, CB_SPREAD_NOTE].map((x) => <li key={x}>{term(x)}。</li>)}</ul>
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
        <summary className="cursor-pointer max-sm:py-2"><span className="inline-block align-middle"><SectionTitle>魔石の売買と余り・不足（{year} 年）</SectionTitle></span></summary>
        {open && <CrystalSpreadBody h={h} year={year} />}
      </details>
    </section>
  );
}
