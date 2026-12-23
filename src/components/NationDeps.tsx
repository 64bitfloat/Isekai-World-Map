// 外交のタブの中の 3 つの見方（次の作業 45 周目。表示だけ。値と文は engine/nationDeps.ts の結果をそのまま出す）:
//  1. 海の向こう: 海上接続（道があるか）と、関係の記録（何があったか）を欄で分ける  2. 川の上下: 水の出どころと行き先  3. 通り道: 通り抜けられないと仮定した場合
import { useMemo, useState, type ReactNode } from 'react';
import type { History } from '../engine/history';
import {
  CHOKE_ASSUME, CHOKE_GOODS_NOTE, CHOKE_NOTE, OVERSEAS_NOTE, WATER_LIMIT, WATER_NOTE, chokeText, detourText, nationWaterDeps, overseas, overseasLead, partnerText, people, share, shockText, tradeDeps, tradeDepsLead, waterLead, waterName,
  type Choke, type OverseasPartner, type TradeDeps, type WaterSystem,
} from '../engine/nationDeps';
import { placeLabel } from '../engine/placeLabel';
import { phaseEmpty } from '../engine/polityPhase';
import { useWorldStore } from '../store/useWorldStore';
import { cityNameOf, polityNameOf } from './names';
import { POP_SCOPE } from './terms';
import { BTN, SectionTitle } from './ui';

interface P { h: History; id: number; year: number }
const CARD = 'rounded border border-slate-800 bg-slate-950/60 px-2 py-1.5 text-[11px]';
const Empty = ({ h, id, year, what }: P & { what: string }) => <p className="text-[11px] text-slate-500" data-testid="deps-empty">{phaseEmpty(h, id, year, what)}</p>;
const More = ({ n, unit, onClick }: { n: number; unit: string; onClick: () => void }) => (n > 0 ? <button type="button" onClick={onClick} className={`${BTN} max-sm:min-h-11`}>ほか {n} {unit}も見る</button> : null);
const Dot = ({ h, id }: { h: History; id: number }) => <span className="mr-1 inline-block h-2 w-2 shrink-0 rounded-full border border-slate-600" style={{ background: `rgb(${h.polities[id].color.join(',')})` }} />;

// ------------------------------------------------------------------ 1. 海の向こう
function Items({ title, rows, tone }: { title: string; rows: [string, string][]; tone: string }) {
  return (
    <div className={`border-l-2 pl-2 ${tone}`}>
      <div className="text-[10px] font-bold text-slate-400">{title}</div>
      <dl className="grid grid-cols-[5.5em_1fr] gap-x-2">
        {rows.map(([k, v]) => [<dt key={`${k}-t`} className="text-slate-400">{k}</dt>, <dd key={k} className={`min-w-0 break-words ${v === 'ない' || v === '届かない' ? 'text-slate-500' : 'text-slate-200'}`}>{v}</dd>])}
      </dl>
    </div>
  );
}
function Partner({ h, x, year }: { h: History; x: OverseasPartner; year: number }) {
  const t = partnerText(h, x, year, (i) => polityNameOf(h, i));
  return (
    <li className={`${CARD} space-y-1`} data-testid="overseas-partner" data-id={x.id}>
      <div className="font-bold text-slate-100"><Dot h={h} id={x.id} />{polityNameOf(h, x.id)}<span className="ml-1 text-[10px] font-normal text-slate-400">海の向こう{x.landTouch ? '（渡った先の領土どうしは陸で接する）' : ''}</span></div>
      <Items title="海上接続（道があるか）" rows={t.link} tone="border-sky-700" />
      <Items title="関係の記録（何があったか）" rows={t.relation} tone="border-amber-700" />
    </li>
  );
}
const PAGE = 5;
export function OverseasView({ h, id, year }: P) {
  const v = useMemo(() => overseas(h, id, year), [h, id, year, h.snapshots.length]);
  const [all, setAll] = useState(false), [names, setNames] = useState(false);
  if (!v) return <Empty h={h} id={id} year={year} what="海の向こうの国" />;
  const shown = all ? v.partners : v.partners.slice(0, PAGE), shock = shockText(v);
  return (
    <div className="space-y-2" data-testid="overseas">
      <SectionTitle info={<div className="space-y-1"><p>{OVERSEAS_NOTE}。</p><p className="text-slate-400">海の向こう = 首都のある陸地（区画の陸の隣り合いだけでたどれる範囲）が違う国。同じ陸地で湾などを挟む国は「隣国」に「近海を挟む」と出す。</p><p className="text-slate-400">運ぶ手間の日数は、海の区間を帆走の日数の半分に数えるので、帆走の日数より短いことがある。接触の記録は、両国がともにかかわった到達・漂着・交易の流れなどの出来事だけ。</p></div>}>海の向こうの国</SectionTitle>
      <p className="text-[11px] text-slate-300" data-testid="overseas-lead">{overseasLead(v)}</p>
      {shock && <p className="text-[11px] text-slate-300" data-testid="overseas-shock">{shock}</p>}
      {shown.length > 0 && <ul className="space-y-1.5">{shown.map((x) => <Partner key={x.id} h={h} x={x} year={v.year} />)}</ul>}
      <More n={v.partners.length - shown.length} unit="か国" onClick={() => setAll(true)} />
      {v.none.length > 0 && (
        <p className="text-[11px] text-slate-400" data-testid="overseas-none">
          海上接続も関係の記録もない国: {v.none.length} か国{names ? `（${v.none.map((x) => polityNameOf(h, x)).join('・')}）` : ''}。{!names && <button type="button" onClick={() => setNames(true)} className={`${BTN} max-sm:min-h-11`}>名前を見る</button>}
        </p>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ 2. 川の上下
function Table({ head, rows, testId }: { head: [string, string, string]; rows: { k: ReactNode; v: string; w: string; dim?: boolean }[]; testId: string }) {
  return (
    <table className="w-full table-fixed text-[11px]" data-testid={testId}>
      <colgroup><col /><col className="w-[31%]" /><col className="w-[24%]" /></colgroup>
      <thead><tr className="border-b border-slate-700 align-bottom text-[10px] text-slate-400">{head.map((x, i) => <th key={x} scope="col" className={`py-0.5 font-normal ${i ? 'pl-1 text-right' : 'text-left'}`}>{x}</th>)}</tr></thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-slate-800/70 align-top">
            <th scope="row" className={`break-words py-0.5 pr-1 text-left font-normal ${r.dim ? 'text-slate-400' : 'text-slate-200'}`}>{r.k}</th>
            <td className="py-0.5 pl-1 text-right text-slate-200">{r.v}</td><td className="py-0.5 pl-1 text-right text-slate-200">{r.w}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
const SIDE = 4;
function System({ h, x }: { h: History; x: WaterSystem }) {
  const [all, setAll] = useState(false), cut = <T,>(q: T[]) => (all ? q : q.slice(0, SIDE)), rest = Math.max(0, x.up.length - SIDE) + Math.max(0, x.down.length - SIDE);
  const mine = (v: number) => share(v / x.irrigated), nation = (o: number) => <><Dot h={h} id={o} />{polityNameOf(h, o)}</>;
  return (
    <li className={`${CARD} space-y-1.5`} data-testid="water-system" data-end={x.end}>
      <div className="font-bold text-slate-100">{waterName(h, x)}</div>
      <p className="text-slate-300">{x.flux > 0 ? `領内で最も太い所の流量 約 ${Math.round(x.flux).toLocaleString()} m³/s。この川の灌漑で養う${POP_SCOPE.human}は ${people(x.irrigated)}。` : '領内には灌漑できる太さの川がなく、下流へ水を出すだけ。'}</p>
      {x.flux > 0 && !(x.irrigated > 0) && (
        <p className="text-slate-400" data-testid="water-up-none"><span className="text-sky-300">上流の他国: </span>{x.up.length ? `${cut(x.up).map((q) => polityNameOf(h, q.id)).join('・')}${!all && x.up.length > SIDE ? ` ほか ${x.up.length - SIDE} か国` : ''}（この川の水に頼る自国の人は、推定ではいない）` : 'ない'}</p>
      )}
      {x.irrigated > 0 && (
        <div>
          <div className="text-[10px] font-bold text-sky-300">上流: この国が使う水の出どころ</div>
          <Table testId="water-up" head={['出どころ', '頼る自国の人', 'その割合']} rows={[
            { k: '自国の土地', v: people(x.own), w: mine(x.own), dim: true },
            ...cut(x.up).map((q) => ({ k: nation(q.id), v: people(q.people), w: mine(q.people) })),
            ...(!all && x.up.length > SIDE ? [{ k: `ほか ${x.up.length - SIDE} か国`, v: people(x.up.slice(SIDE).reduce((a, q) => a + q.people, 0)), w: mine(x.up.slice(SIDE).reduce((a, q) => a + q.people, 0)), dim: true }] : []),
            { k: 'どの国のものでもない土地・湖面など', v: people(x.nobody), w: mine(x.nobody), dim: true },
          ]} />
          {x.up.length === 0 && <p className="text-[10px] text-slate-400">上流に他国はない。</p>}
        </div>
      )}
      <div>
        <div className="text-[10px] font-bold text-amber-300">下流: この国から出る水に頼る国</div>
        {x.down.length === 0 && !(x.downNobody > 0) ? <p className="text-slate-400">下流に、灌漑できる川を持つ他国はない。</p> : (
          <Table testId="water-down" head={['下流の国', 'この国の水に頼る人', '灌漑の人の内']} rows={[
            ...cut(x.down).map((q) => ({ k: nation(q.id), v: people(q.people), w: q.irrigated > 0 ? share(q.people / q.irrigated) : '—' })),
            ...(!all && x.down.length > SIDE ? [{ k: `ほか ${x.down.length - SIDE} か国`, v: people(x.down.slice(SIDE).reduce((a, q) => a + q.people, 0)), w: '', dim: true }] : []),
            ...(x.downNobody > 0 ? [{ k: 'どの国にも属さない人', v: people(x.downNobody), w: '', dim: true }] : []),
          ]} />
        )}
      </div>
      {x.up.some((q) => x.down.some((z) => z.id === q.id)) && <p className="text-[10px] text-slate-400">上流と下流の両方に出る国は、川や支流が国境を行き来している。</p>}
      {x.apart > 0 && <p className="text-[10px] text-slate-400">同じ水系に土地を持つが、灌漑できる川で水の行き来のない国: {x.apart} か国。</p>}
      {!all && <More n={rest} unit="行" onClick={() => setAll(true)} />}
    </li>
  );
}
const SYSTEMS = 3;
export function WaterDepsView({ h, id, year }: P) {
  const w = useMemo(() => nationWaterDeps(h, id, year), [h, id, year, h.snapshots.length]);
  const [all, setAll] = useState(false);
  if (!w) return <Empty h={h} id={id} year={year} what="川の上流と下流" />;
  const shown = all ? w.systems : w.systems.slice(0, SYSTEMS);
  return (
    <div className="space-y-2" data-testid="water-deps">
      <SectionTitle info={<div className="space-y-1"><p>{WATER_NOTE}。</p><p className="text-slate-400">{WATER_LIMIT}。</p><p className="text-slate-400">水系の並びは、灌漑で養う自国の人と、この国の水に頼る下流の人の和が大きい順。人口は{POP_SCOPE.human}だけ。</p></div>}>川の上流と下流（推定）</SectionTitle>
      <p className="text-[11px] text-slate-300" data-testid="water-lead">{waterLead(w)}</p>
      <p className="text-[10px] text-slate-400">前提: 人は収容力に比例して住み、水は出どころの割合で分けて数える。上流の国が水を止めた記録ではない。</p>
      <ul className="space-y-1.5">{shown.map((x) => <System key={x.end} h={h} x={x} />)}</ul>
      <More n={w.systems.length - shown.length} unit="水系" onClick={() => setAll(true)} />
    </div>
  );
}

// ------------------------------------------------------------------ 3. 通り道
const HITS = 5;
function ChokeCard({ h, id, year, t, c, k }: P & { t: TradeDeps; c: Choke; k: number }) {
  const focus = useWorldStore((s) => s.focusProvince), [all, setAll] = useState(false);
  const x = chokeText(t, c), hit = all ? c.hit : c.hit.slice(0, HITS);
  return (
    <li className={`${CARD} space-y-1`} data-testid="choke" data-province={c.province}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1 font-bold text-slate-100">{k + 1}. {placeLabel(h, c.province, year, cityNameOf)}</div>
        <button type="button" onClick={() => focus(c.province)} className={`${BTN} shrink-0 max-sm:hidden`}>地図の中央へ</button>
      </div>
      <p className="text-[10px] text-slate-400">{c.owner === id ? '自国の区画' : c.owner < 0 ? 'どの国のものでもない区画' : `${polityNameOf(h, c.owner)}の区画`}・交易の通行量は世界最大の {share(c.traffic)}</p>
      <p className="text-slate-300"><span className="text-slate-400">選んだ理由: </span>{x.why}</p>
      <p className="text-slate-100"><span className="text-amber-300">仮定: </span>{x.reach}</p>
      <p className="text-slate-300">{x.goods}</p>
      {hit.length > 0 && (
        <ul className="border-l border-slate-700 pl-2" data-testid="choke-hits">
          {hit.map((q) => <li key={q.other} className={q.after === null ? 'text-rose-200' : 'text-slate-300'}><b>{polityNameOf(h, q.other)}</b>: {detourText(q)}</li>)}
        </ul>
      )}
      <More n={c.hit.length - hit.length} unit="か国" onClick={() => setAll(true)} />
      <p className="text-[10px] text-slate-400">{x.salt}</p>
      <p className="text-[10px] text-slate-400" data-testid="choke-range">{x.range}</p>
    </li>
  );
}
export function TradeDepsView({ h, id, year }: P) {
  const t = useMemo(() => tradeDeps(h, id, year), [h, id, year, h.snapshots.length]);
  if (!t) return <Empty h={h} id={id} year={year} what="通り道への依存" />;
  return (
    <div className="space-y-2" data-testid="trade-deps">
      <SectionTitle info={<div className="space-y-1"><p>{CHOKE_NOTE}。</p><p className="text-slate-400">{CHOKE_GOODS_NOTE}。</p></div>}>交易の通り道への依存（仮定）</SectionTitle>
      <p className="rounded border border-amber-800 bg-amber-950/50 px-2 py-1 text-[11px] text-amber-100" data-testid="choke-assume">{CHOKE_ASSUME}。</p>
      <p className="text-[11px] text-slate-300" data-testid="choke-lead">{tradeDepsLead(t)}</p>
      <ul className="space-y-1.5">{t.chokes.map((c, k) => <ChokeCard key={c.province} h={h} id={id} year={t.year} t={t} c={c} k={k} />)}</ul>
    </div>
  );
}
