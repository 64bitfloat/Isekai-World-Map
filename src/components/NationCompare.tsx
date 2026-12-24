// 国の前後の比較（次の作業 43 周目。表示だけ。値は engine/nationCompare.ts の結果をそのまま出す）:
//  1. 二つの年の国の比較  2. 人口の変化の分解  3. 首都・主要な区画を失った前後  4. 遷都の新旧と地図の連動
// 変化の原因は計算していないので、「〜したため」とは書かず、前後の値を並べる
import { useMemo, useState, type ReactNode } from 'react';
import { MapPin } from 'lucide-react';
import { HISTORY_STEP, type History } from '../engine/history';
import { NC, capitalChanges, comparePresets, defaultCompare, lossRecords, nationSide, popSplit, popUnit, splitText, type CompareKey, type LossRecord, type LossSide, type NationSide, type PopParts, type PopUnit } from '../engine/nationCompare';
import { DEMON_POP_NOTE } from '../engine/demonPopulation';
import { eventFaithText } from '../engine/faithNames';
import { placeLabel } from '../engine/placeLabel';
import { PHASE_NAME, phaseText } from '../engine/polityPhase';
import { provinceName } from '../engine/capitals';
import { useWorldStore } from '../store/useWorldStore';
import { ClaimLine, fmtPop } from './NationTab';
import { cityNameOf, polityNameOf } from './names';
import { POP_SCOPE, POP_SCOPE_NOTE, term } from './terms';
import { BTN, InfoTip, SectionTitle } from './ui';

/** 首都の区画の名前（改名を含む） */
export const capitalName = (h: History, p: number, year: number) => term(cityNameOf(p, provinceName(h, p, year).name));
const pct = (v: number | null) => (v === null ? '—' : `${(v * 100).toFixed(1)}%`);
const signed = (v: number, digits: number, unit = '') => {
  const t = Math.abs(v).toFixed(digits);
  return `${Number(t) === 0 ? '±' : v > 0 ? '+' : '−'}${t}${unit}`;
};
const tone = (t: string) => (t.startsWith('+') ? 'text-emerald-300' : t.startsWith('−') ? 'text-rose-300' : 'text-slate-400');
const Diff = ({ t }: { t: string }) => <span className={tone(t)}>{t}</span>;
/** 人口の差の表示（二つの年の差。分解の総変化と同じ丸め） */
const popDiff = (v: number, u?: PopUnit) => splitText({ same: v, gained: 0, lost: 0, change: v }, u);
const popIn = (v: number, u: PopUnit) => (v / u.per).toFixed(u.digits);
const WEALTH_NOTE = '富は、交易網の通行量（世界で最も多い区画を 1 とする比）と魔導産業から計算し、魔石を売買した対価を足し引きして、力で取って間もない土地から届かない分と、その年に勝った戦争の戦費を引いた値。通行量は世界の最大との比なので、年をまたぐ差は、生産や財産の量の差そのものではない。交易網は 50 年ごとに引き直す';

/** 概要に出す 1 行: 既定の比べる年からの差と、比較を開くボタン */
export function CompareSummary({ h, id, year, onOpen }: { h: History; id: number; year: number; onOpen: () => void }) {
  const t = useMemo(() => {
    const c = defaultCompare(h, id, year);
    if (!c) return null;
    const a = nationSide(h, id, c.year!), b = nationSide(h, id, year), [x, y] = a.year < b.year ? [a, b] : [b, a];
    return { head: `${x.year} 年 → ${y.year} 年`, why: c.label, area: `${signed(y.provinces - x.provinces, 0)} 区画`, pop: (({ change, unit }) => change + unit)(popDiff(y.total - x.total)) };
  }, [h, id, year, h.snapshots.length]);
  return (
    <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-2 py-1 text-[11px]" data-testid="compare-summary">
      <span className="min-w-0 flex-1 text-slate-300">
        {t ? <><span className="text-slate-400">{t.head}（{t.why}と比べる）: </span>領土 <Diff t={t.area} />・{POP_SCOPE.all} <Diff t={t.pop} /></> : '比べる年を選ぶと、二つの年の差を見られる'}
      </span>
      <button type="button" onClick={onOpen} className={`${BTN} shrink-0 max-sm:min-h-11`}>前後を比べる</button>
    </div>
  );
}

/** 見出し・前・後・差の表。375 px でも 4 列で読めるように、数は短い単位にする */
function Table({ head, rows, testId }: { head: [string, string, string]; rows: { k: ReactNode; a: string; b: string; d: string }[]; testId: string }) {
  return (
    <table className="w-full table-fixed text-[11px]" data-testid={testId}>
      <colgroup><col className="w-[29%]" /><col /><col /><col /></colgroup>
      <thead>
        <tr className="border-b border-slate-700 text-[10px] text-slate-400">
          <th scope="col" className="py-0.5 text-left font-normal">項目</th>
          {head.map((x, i) => <th key={i} scope="col" className="py-0.5 text-right font-normal">{x}</th>)}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-slate-800/70 align-top">
            <th scope="row" className="py-0.5 text-left font-normal text-slate-400">{r.k}</th>
            <td className="break-words py-0.5 text-right font-mono text-slate-200">{r.a}</td>
            <td className="break-words py-0.5 text-right font-mono text-slate-200">{r.b}</td>
            <td className="break-words py-0.5 text-right font-mono"><Diff t={r.d} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const perM = (v: number | null) => (v === null ? '—' : v.toFixed(3));
const perMDiff = (a: number | null, b: number | null) => (a === null || b === null ? '—' : signed(b - a, 3));

function SideTable({ a, b }: { a: NationSide; b: NationSide }) {
  const u = popUnit(a.total, b.total);
  const pop = (f: 'total' | 'human' | 'demon') => ({ a: popIn(a[f], u), b: popIn(b[f], u), d: popDiff(b[f] - a[f], u).change });
  return (
    <Table
      testId="compare-table"
      head={[`${a.year} 年`, `${b.year} 年`, '差']}
      rows={[
        { k: '領土（区画）', a: String(a.provinces), b: String(b.provinces), d: signed(b.provinces - a.provinces, 0) },
        { k: '面積（万km²）', a: (a.areaKm2 / 1e4).toFixed(1), b: (b.areaKm2 / 1e4).toFixed(1), d: signed((b.areaKm2 - a.areaKm2) / 1e4, 1) },
        { k: '陸に占める割合', a: `${(a.landShare * 100).toFixed(2)}%`, b: `${(b.landShare * 100).toFixed(2)}%`, d: signed((b.landShare - a.landShare) * 100, 2, ' pt') },
        { k: <><InfoTip label={POP_SCOPE.all}><p>{POP_SCOPE_NOTE}</p></InfoTip>（{u.unit}）</>, ...pop('total') },
        { k: `うち${POP_SCOPE.human}`, ...pop('human') },
        { k: <>うち<InfoTip label={POP_SCOPE.demon}><p>{term(DEMON_POP_NOTE)}</p></InfoTip></>, ...pop('demon') },
        { k: <InfoTip label="富"><p>{WEALTH_NOTE}</p></InfoTip>, a: a.wealth.toFixed(2), b: b.wealth.toFixed(2), d: signed(b.wealth - a.wealth, 2) },
        { k: 'うち交易', a: a.trade.toFixed(2), b: b.trade.toFixed(2), d: signed(b.trade - a.trade, 2) },
        { k: 'うち魔導', a: a.magi.toFixed(2), b: b.magi.toFixed(2), d: signed(b.magi - a.magi, 2) },
        ...(a.crystal || b.crystal ? [{ k: 'うち魔石の売買', a: signed(a.crystal, 2), b: signed(b.crystal, 2), d: signed(b.crystal - a.crystal, 2) }] : []),
        ...(a.unreached || b.unreached ? [{ k: 'うち統合の途中で届かない分', a: signed(-a.unreached, 2), b: signed(-b.unreached, 2), d: signed(a.unreached - b.unreached, 2) }] : []),
        ...(a.warSpend || b.warSpend ? [{ k: 'うち戦費', a: signed(-a.warSpend, 2), b: signed(-b.warSpend, 2), d: signed(a.warSpend - b.warSpend, 2) }] : []),
        { k: `富÷${POP_SCOPE.human}100万人`, a: perM(a.perMillion), b: perM(b.perMillion), d: perMDiff(a.perMillion, b.perMillion) },
      ]}
    />
  );
}

/** 人口の変化の分解の表。三つの和と総変化を並べて、合うことを数で示す */
export function PopSplitTable({ h, id, y0, y1 }: { h: History; id: number; y0: number; y1: number }) {
  const s = useMemo(() => popSplit(h, id, y0, y1), [h, id, y0, y1]);
  const cols: [string, PopParts][] = [[POP_SCOPE.all, s.total], [POP_SCOPE.human, s.human], [POP_SCOPE.demon, s.demon]];
  // 単位は総人口に合わせて、三つの列でそろえる
  const u = popUnit(...Object.values(s.total), ...Object.values(s.human)), ts = cols.map(([, p]) => splitText(p, u));
  const rows: [string, string, 'same' | 'gained' | 'lost' | 'sum' | 'change'][] = [
    ['同じ領土の増減', `両方の年に持つ ${s.both.length} 区画`, 'same'],
    ['領土の取得で加わった分', `${s.to} 年だけに持つ ${s.gained.length} 区画の、${s.to} 年の人口`, 'gained'],
    ['領土の喪失で外れた分', `${s.from} 年だけに持つ ${s.lost.length} 区画の、${s.from} 年の人口`, 'lost'],
    ['三つの和', '表示した数の足し算', 'sum'],
    ['総変化', '国の人口どうしの差', 'change'],
  ];
  const off = cols.flatMap(([n], i) => (ts[i].exact ? [] : [`${n}: ${ts[i].note}`]));
  return (
    <div data-testid="pop-split" data-exact={off.length ? '0' : '1'}>
      <SectionTitle
        info={
          <div className="space-y-1">
            <p>二つの年の記録で、区画の持ち主を比べて分ける。取得した区画は後の年の人口、喪失した区画は前の年の人口で数える。</p>
            <p className="text-slate-400">取得で加わった分には、取得した後のその区画の増減も入る。外れた人は集計の対象から外れただけで、亡くなったとも移り住んだとも限らない。同じ領土の増減の内訳（出生・死亡・移住）は分けていない。</p>
            <p className="text-slate-400">{term(DEMON_POP_NOTE)}</p>
          </div>
        }
      >
        人口の変化の内訳（{s.from} 年 → {s.to} 年）
      </SectionTitle>
      <table className="w-full table-fixed text-[11px]">
        <colgroup><col className="w-[37%]" /><col /><col /><col /></colgroup>
        <thead>
          <tr className="border-b border-slate-700 text-[10px] text-slate-400">
            <th scope="col" className="text-left font-normal">内訳（{u.unit}）</th>
            {cols.map(([n]) => <th key={n} scope="col" className="text-right font-normal">{n}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map(([k, note, f]) => (
            <tr key={f} className={`align-top ${f === 'sum' ? 'border-t border-slate-600' : 'border-b border-slate-800/70'} ${f === 'change' ? 'font-bold' : ''}`}>
              <th scope="row" className="py-0.5 pr-1 text-left font-normal text-slate-300">{k}<div className="text-[10px] font-normal text-slate-500">{note}</div></th>
              {ts.map((t, i) => <td key={i} className="py-0.5 pl-1 text-right font-mono"><Diff t={t[f]} /></td>)}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-[10px] text-slate-400" data-testid="split-check">{off.length ? off.join('。') : '三つの和は総変化と一致する'}。</p>
      {(s.returned > 0 || s.passing > 0) && (
        <p className="text-[10px] text-slate-400" data-testid="split-between">
          間の記録では: {[s.returned > 0 && `同じ領土のうち ${s.returned} 区画は、いったん手放した年がある`, s.passing > 0 && `ほかに ${s.passing} 区画を一時だけ持ったが、どちらの年にも持たないので数えない`].filter(Boolean).join('。')}。
        </p>
      )}
    </div>
  );
}

const sideRow = (k: ReactNode, f: (x: LossSide) => string) => ({ k, f });
const lossRows = (u: PopUnit) => [
  sideRow('区画', (x) => String(x.provinces)),
  sideRow(`${POP_SCOPE.human}（${u.unit}）`, (x) => popIn(x.human, u)),
  sideRow('富', (x) => x.wealth.toFixed(2)),
  sideRow(`富÷${POP_SCOPE.human}100万人`, (x) => perM(x.perMillion)),
  sideRow('統治の到達範囲', (x) => `${x.reach.toFixed(0)} 日`),
  sideRow('範囲の外の区画', (x) => String(x.beyond)),
];

/** 首都・主要な区画を失った 1 回分。閉じていても、年・失った区画・交易の割合が読める */
function LossItem({ h, r, open }: { h: History; r: LossRecord; open: boolean }) {
  const main = r.places[0];
  const cols: [string, LossSide | null][] = [[r.before ? `前 ${r.before.year}` : '前', r.before], [`直後 ${r.year}`, r.after], [`${NC.later} 年後`, r.later]];
  return (
    <details open={open} className="rounded border border-slate-800 bg-slate-950/60 px-2 py-1" data-testid="loss-item" data-year={r.year}>
      <summary className="cursor-pointer text-[11px] text-slate-200 max-sm:py-2">
        <span className="font-mono text-slate-400">{r.year}年</span> {main.capital ? <b className="text-amber-200">首都</b> : `人口 ${main.rank} 位`}の{capitalName(h, main.province, r.year)}{r.places.length > 1 ? `ほか主要な ${r.places.length - 1} 区画` : ''}
        {r.before && <span className="text-slate-400">（この年に失った {r.lost.length} 区画は、交易の通行量の {pct(r.tradeShare)}）</span>}
        {!r.after && <span className="text-rose-300"> 滅亡</span>}
      </summary>
      <ul className="mt-1 space-y-1 text-[11px]">
        {r.places.map((p) => (
          <li key={p.province} className="border-l border-slate-700 pl-2">
            <div className="text-slate-200">{p.capital ? '首都: ' : ''}{term(placeLabel(h, p.province, r.year, cityNameOf))}</div>
            <div className="text-slate-400">
              {r.before && <>人口 国内 {p.rank} 位（{pct(p.popShare)}）・交易の通行量 {pct(p.tradeShare)}・</>}
              {p.riverMouth ? '河口がある' : p.coastal ? '海に面する（河口はない）' : '海に面さない'}
              ・{r.year} 年の持ち主: {p.to >= 0 ? polityNameOf(h, p.to) : 'なし（無主）'}
            </div>
            {p.event !== null && <div className="text-slate-400">離れた時の記録: {term(eventFaithText(h, h.events[p.event], 'title').text)}</div>}
          </li>
        ))}
      </ul>
      {r.before ? (
        <>
          <table className="mt-1.5 w-full table-fixed text-[11px]">
            <colgroup><col className="w-[34%]" /><col /><col /><col /></colgroup>
            <thead><tr className="border-b border-slate-700 text-[10px] text-slate-400"><th scope="col" className="text-left font-normal">国全体</th>{cols.map(([n]) => <th key={n} scope="col" className="text-right font-normal">{n}</th>)}</tr></thead>
            <tbody>
              {lossRows(popUnit(...cols.map(([, x]) => x?.human ?? 0))).map(({ k, f }, i) => (
                <tr key={i} className="border-b border-slate-800/70 align-top">
                  <th scope="row" className="py-0.5 text-left font-normal text-slate-400">{k}</th>
                  {cols.map(([n, x]) => <td key={n} className="break-words py-0.5 text-right font-mono text-slate-200">{x ? f(x) : '—'}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          {!r.after && <p className="mt-0.5 text-[10px] text-slate-400">この年に滅んだので、後の値はない。</p>}
          {r.after && !r.later && <p className="mt-0.5 text-[10px] text-slate-400">{NC.later} 年後の値は、表示する年より後か、国が滅んだ後なのでない。</p>}
          {r.redraw && r.after && <p className="mt-0.5 text-[10px] text-amber-200/90">{r.year} 年は交易網を引き直した年なので、富の差には、失った区画の分のほかに引き直しの分も入る。</p>}
        </>
      ) : (
        <p className="mt-1 text-[10px] text-slate-400">成立と同じ年に失ったので、失う前の記録がなく、前後を比べられない。</p>
      )}
    </details>
  );
}

const LOSS_PAGE = 5;
export function LossSection({ h, id, year }: { h: History; id: number; year: number }) {
  const list = useMemo(() => lossRecords(h, id, year), [h, id, year, h.snapshots.length]);
  const [all, setAll] = useState(false);
  const shown = all ? list : list.slice(0, LOSS_PAGE);
  return (
    <div data-testid="loss-section">
      <SectionTitle
        info={
          <div className="space-y-1">
            <p>10 年ごとの記録で、前の記録に持っていた首都か、人口が国内 {NC.top} 位までの区画を、次の記録で持っていない年を集めた（{NC.top} 位までを見るのは区画が {NC.minRealm} 以上の国だけ。どちらも仮置き）。10 年の間に失って取り戻した区画は入らない。</p>
            <p className="text-slate-400">交易の通行量の割合は、失う前の交易網で、領内の区画の通行量の合計に占める割合。貿易の額ではない。</p>
            <p className="text-slate-400">{WEALTH_NOTE}。</p>
            <p className="text-slate-400">統治の到達範囲は、首都から何日の所まで治められるか。その年の記録の領土・首都・富に、歴史の計算と同じ式を当てはめ直した値（係数は仮置き）。</p>
            <p className="text-slate-400">前後の値を並べたもので、差のすべてが失ったことによるとは限らない。</p>
          </div>
        }
      >
        首都・主要な区画を失った前後{list.length ? `（${list.length} 回）` : ''}
      </SectionTitle>
      {list.length === 0
        ? <p className="text-[11px] text-slate-400" data-testid="loss-none">{year} 年までの記録に、この国が首都や人口の多い区画を失ったことはない（記録の欠けではない）。</p>
        : <div className="space-y-1">{shown.map((r, k) => <LossItem key={r.year} h={h} r={r} open={k === 0} />)}</div>}
      {list.length > shown.length && <button type="button" onClick={() => setAll(true)} className={`${BTN} mt-1 max-sm:min-h-11`}>前の {list.length - shown.length} 回も見る</button>}
    </div>
  );
}

const CAUSE = { lost: '首都を失った後の遷都', reseat: '国が割れて拠点が変わった', chosen: '自ら移した遷都' } as const;
export function CapitalChangeSection({ h, id, year }: { h: History; id: number; year: number }) {
  const list = useMemo(() => capitalChanges(h, id, year), [h, id, year, h.snapshots.length]);
  const highlight = useWorldStore((s) => s.highlight);
  const showCapitals = useWorldStore((s) => s.showCapitals);
  return (
    <div data-testid="capital-changes">
      <SectionTitle info={<p>遷都の年と理由は、概要の「首都」の欄と同じ記録。人口・順位・通行量は、遷都の前の記録の値（成立と同じ年に移った国は、その年の記録）。立地は区画の性質で、年によらない。</p>}>
        遷都の新旧{list.length ? `（${list.length} 回）` : ''}
      </SectionTitle>
      {list.length === 0 && <p className="text-[11px] text-slate-400" data-testid="capital-none">{year} 年までの記録に、この国の遷都はない（記録の欠けではない）。</p>}
      <div className="space-y-2">
        {list.map(({ move: m, base, from: a, to: b }) => {
          const on = highlight?.kind === 'capitals' && highlight.pair.polity === id && highlight.pair.year === m.year && highlight.pair.to === m.to;
          const rows: [string, (x: typeof a) => string][] = [
            [`${POP_SCOPE.human}の人口`, (x) => fmtPop(x.population)],
            ['国内の人口の順位', (x) => (x.rank === null ? '領土の外' : `${x.rank} 位`)],
            ['交易の通行量', (x) => x.traffic.toFixed(2)],
            ['海・河口', (x) => (x.riverMouth ? '河口' : x.coastal ? '沿岸' : '内陸')],
            ['水源の根拠', (x) => (x.water ? 'ある' : 'ない')],
          ];
          return (
            <div key={`${m.year}-${m.to}`} className="rounded border border-slate-800 bg-slate-950/60 px-2 py-1.5" data-testid="capital-change" data-year={m.year}>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-200">
                <span><span className="font-mono text-slate-400">{m.year}年</span> {CAUSE[m.cause]}</span>
                <button type="button" aria-pressed={on} onClick={() => showCapitals(on ? null : { polity: id, from: m.from, to: m.to, year: m.year })} className={`${BTN} ml-auto inline-flex items-center gap-1 max-sm:min-h-11 ${on ? 'border-amber-500 text-amber-200' : ''}`}>
                  <MapPin className="h-3 w-3" aria-hidden />{on ? '地図の印を消す' : '新旧を地図で見る'}
                </button>
              </div>
              <table className="mt-1 w-full table-fixed text-[11px]">
                <colgroup><col className="w-[32%]" /><col /><col /></colgroup>
                <thead>
                  <tr className="border-b border-slate-700 align-top text-[10px] text-slate-400">
                    <th scope="col" className="text-left font-normal">{base} 年の記録</th>
                    <th scope="col" className="pl-1 text-left font-normal">旧首都<div className="text-[11px] text-slate-200">{term(placeLabel(h, m.from, m.year, cityNameOf))}</div></th>
                    <th scope="col" className="pl-1 text-left font-normal">新首都<div className="text-[11px] text-slate-200">{term(placeLabel(h, m.to, m.year, cityNameOf))}</div></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(([k, f]) => (
                    <tr key={k} className="border-b border-slate-800/70 align-top"><th scope="row" className="py-0.5 text-left font-normal text-slate-400">{k}</th><td className="py-0.5 pl-1 font-mono text-slate-200">{f(a)}</td><td className="py-0.5 pl-1 font-mono text-slate-200">{f(b)}</td></tr>
                  ))}
                </tbody>
              </table>
              <details className="mt-1">
                <summary className="cursor-pointer text-[10px] text-sky-300 max-sm:py-2">遷都の記録と理由</summary>
                <div className="mt-0.5 space-y-0.5">{m.reasons.map((c, k) => <ClaimLine key={k} claims={[c]} />)}</div>
              </details>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** 国の前後の比較（歴史のタブの中） */
export function NationCompare({ h, id, year, initial }: { h: History; id: number; year: number; initial?: CompareKey | number }) {
  // 選び方（◯年前・建国年など）を覚えるので、表示する年を動かしても同じ意味の年と比べる。年を直に選んだときだけ、その年に固定する
  const [pick, setPick] = useState<CompareKey | number | null>(initial ?? null);
  const presets = useMemo(() => comparePresets(h, id, year), [h, id, year, h.snapshots.length]);
  const now = nationSide(h, id, year);
  const chosen = typeof pick === 'number' ? { label: '選んだ年', year: pick <= h.snapshots[h.snapshots.length - 1].year ? pick : null, why: '自分で選んだ年', key: null } : (pick && presets.find((x) => x.key === pick && x.year !== null)) || defaultCompare(h, id, year);
  const other = chosen?.year ?? null;
  const [y0, y1] = other === null || other >= now.year ? [now.year, other ?? now.year] : [other, now.year];
  const a = nationSide(h, id, y0), b = nationSide(h, id, y1);
  const cap = (s: NationSide) => (s.capital >= 0 ? capitalName(h, s.capital, s.year) : `なし（${PHASE_NAME[s.phase]}）`);
  const moved = capitalChanges(h, id, y1).filter((x) => x.move.year > y0).length;
  // 表示中の年の状態の説明は、詳細の上の帯に出ているので繰り返さない
  const notes = [a, b].flatMap((s) => (s.phase === 'alive' ? [] : [`${s.year === now.year ? '' : `${phaseText(h, id, s.year)}。`}${s.year} 年は${PHASE_NAME[s.phase]}なので、領土・人口・富を 0 として比べる`]));
  return (
    <>
      <div data-testid="nation-compare" data-from={y0} data-to={y1}>
        <SectionTitle info={<p>二つの年の記録を、早い年・遅い年の順に並べる。差は遅い年から早い年を引いた値で、丸める前の値から出すので、表示した数の引き算とは最後の桁がずれることがある。国のない年は領土・人口・富を 0 とする。</p>}>
          {polityNameOf(h, id)}の前後の比較
        </SectionTitle>
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-[11px]" role="group" aria-label="比べる年">
          <span className="text-slate-400">表示中の {now.year} 年と比べる年:</span>
          {presets.map((p) => (
            <button key={p.key} type="button" disabled={p.year === null} aria-pressed={chosen?.key === p.key} title={p.why} onClick={() => setPick(p.key)} className={`${BTN} max-sm:min-h-11 ${chosen?.key === p.key ? 'border-sky-500 font-bold text-sky-200' : ''}`}>
              {p.label}{p.year !== null ? `（${p.year}）` : ''}
            </button>
          ))}
          <select aria-label="比べる年を選ぶ" value={other ?? ''} onChange={(e) => setPick(Number(e.target.value))} className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-slate-200 max-sm:min-h-11">
            {other === null && <option value="">年を選ぶ</option>}
            {h.snapshots.map((s) => <option key={s.year} value={s.year}>{s.year} 年</option>)}
          </select>
        </div>
        {chosen && other !== null && <p className="mb-1 text-[10px] text-slate-400" data-testid="compare-why">{chosen.label}: {chosen.why}</p>}
        {notes.map((t) => <p key={t} className="mb-1 rounded bg-amber-950/50 px-2 py-1 text-[11px] text-amber-100" data-testid="compare-phase">{t}。</p>)}
        {y0 === y1 ? (
          <p className="text-[11px] text-slate-400" data-testid="compare-same">表示中の年と同じ年なので、差はない。別の年を選ぶと比べられる。</p>
        ) : (
          <>
            <SideTable a={a} b={b} />
            <p className="mt-1 text-[11px] text-slate-200" data-testid="compare-capital">
              <span className="text-slate-400">首都: </span>{a.capital >= 0 && a.capital === b.capital ? `${cap(b)}（二つの年で同じ区画${moved ? `。間に遷都の記録 ${moved} 回` : ''}）` : `${cap(a)} → ${cap(b)}${moved ? `（間に遷都の記録 ${moved} 回）` : ''}`}
            </p>
          </>
        )}
      </div>
      {y0 !== y1 && <PopSplitTable h={h} id={id} y0={y0} y1={y1} />}
      <LossSection h={h} id={id} year={year} />
      <CapitalChangeSection h={h} id={id} year={year} />
      <p className="text-[10px] text-slate-500">どれも {HISTORY_STEP} 年ごとの記録から読んだ値で、変化の原因は計算していない。</p>
    </>
  );
}
