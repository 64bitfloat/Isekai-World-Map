// アプリの中で読む教科書（次の作業 46 周目。表示だけ）: 文は engine/textbook.ts のものをそのまま出し、章・出来事・国・大陸から、その年の地図へ移る。
// 地図へ移ると表示年が変わるが、教科書は開いた時の年までの内容のまま残す
import { type ReactNode } from 'react';
import { MapPin } from 'lucide-react';
import type { History } from '../engine/history';
import { THEMES, THEME_NAME, continents, entryPlace, statePlace, type BookChapter, type BookPlace, type Textbook } from '../engine/textbook';
import { useWorldStore } from '../store/useWorldStore';
import { term } from './terms';
import { BTN, useNarrow } from './ui';

type Go = (x: Omit<BookPlace, 'province'> & { province: number | null; label: string }) => void;
const H4 = ({ children }: { children: ReactNode }) => <h5 className="mt-2 text-[11px] font-bold text-amber-200">{children}</h5>;
const Note = ({ children }: { children: ReactNode }) => <p className="text-[10px] text-slate-400">{children}</p>;
/** 地図へ移るボタン。押す先の年を必ず書く */
const Jump = ({ year, name, onClick }: { year: number; name?: string; onClick: () => void }) => (
  <button type="button" onClick={onClick} data-testid="book-jump" aria-label={`${name ? `${name}: ` : ''}${year}年の地図で見る`} className={`${BTN} inline-flex shrink-0 items-center gap-1 whitespace-nowrap max-sm:min-h-11 max-sm:min-w-11`}>
    <MapPin className="h-3 w-3" aria-hidden />{year}年
  </button>
);

function Chapter({ h, c, go, open }: { h: History; c: BookChapter; go: Go; open: boolean }) {
  const x = c.changes, title = `第${c.number}章 ${term(c.title.text)}`, era = (year: number) => go({ year, province: null, polity: null, mode: 'nation', label: `${title}（${year}年の地図）` });
  const line = (key: ReactNode, text: string, jump: ReactNode) => <li key={String(key)} className="flex items-start gap-2 border-b border-slate-800/70 py-1"><span className="min-w-0 flex-1 break-words">{text}</span>{jump}</li>;
  return (
    <details open={open} className="rounded-lg border border-slate-800 bg-slate-950/60 px-2 py-1" data-testid="book-chapter">
      <summary className="cursor-pointer break-words py-1 text-xs font-bold text-slate-100 max-sm:py-3">{title}<span className="ml-1 text-[10px] font-normal text-slate-400">{c.from}〜{c.to}年</span></summary>
      <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">章の始めと終わりの地図: <Jump year={c.from} name={title} onClick={() => era(c.from)} />{c.to !== c.from && <Jump year={c.to} name={title} onClick={() => era(c.to)} />}</div>
      <p className="mt-1">{c.overview.map((t) => term(t.text)).join('')}</p>
      <H4>前の章の終わりから変わったもの</H4>
      <Note>{x.before}年の記録と{x.to}年の記録を比べる。</Note>
      <p>{x.nations.map((t) => term(t.text)).join('')}</p>
      <table className="mt-1 w-full table-fixed" data-testid="book-lands">
        <colgroup><col /><col className="w-[17%]" /><col className="w-[17%]" /><col className="w-[26%]" /></colgroup>
        <thead><tr className="border-b border-slate-700 align-bottom text-[10px] text-slate-400"><th className="text-left font-normal">人間の人口の割合</th><th className="text-right font-normal">{x.before}年</th><th className="text-right font-normal">{x.to}年</th><th className="text-right font-normal">変化<br />（ポイント）</th></tr></thead>
        <tbody>
          {x.lands.map((r) => {
            const land = r.land >= 0 ? continents(h)[r.land] : null, name = term(r.cells[0].text);
            return (
              <tr key={r.land} className="border-b border-slate-800/70">
                <th className="break-words py-0.5 text-left font-normal">
                  {land ? <button type="button" data-testid="book-land" className="text-left text-sky-300 underline max-sm:min-h-11" onClick={() => go({ year: x.to, province: land.province, polity: null, mode: 'nation', label: `${name}（${x.to}年の地図）` })}>{name}</button> : name}
                </th>
                {r.cells.slice(1).map((t, k) => <td key={k} className="text-right">{t.text.replace('ポイント', '')}</td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
      <Note>合計と変化は、表の割合を足し引きした数。1 つずつ丸めているので、合計が 100% にならないことがある。</Note>
      <p className="mt-1">{x.seats.map((t) => term(t.text)).join('')}</p>
      {x.examples.length > 0 && <ul>{x.examples.map((t) => line(t.polity, term(t.text), <Jump year={x.to} name={term(t.names[0].label)} onClick={() => go({ year: x.to, province: t.province, polity: t.holder, mode: 'nation', label: term(t.text) })} />))}</ul>}
      {x.moreExamples > 0 && <Note>ほかに {x.moreExamples} か国の例がある。</Note>}
      {THEMES.map((k) => (
        <div key={k}>
          <H4>{THEME_NAME[k]}</H4>
          {c.themes[k].length === 0 ? <Note>この章に当たる記録はない。</Note> : <ul>{c.themes[k].map((e) => line(e.event, term(e.text), <Jump year={e.year} name={term(e.names[0].label)} onClick={() => go({ ...entryPlace(h, e.event), label: term(e.text) })} />))}</ul>}
          {c.omitted[k] > 0 && <Note>ほかに {c.omitted[k]} 件の記録がある。</Note>}
        </div>
      ))}
      {c.states.length > 0 && <H4>この章の大きな国</H4>}
      {c.states.length > 0 && <Note>世界の人間の人口に占める割合。章の間の平均が大きい順。</Note>}
      <ul>
        {c.states.map((s) => {
          const at = statePlace(h, s, c.to), [kind, born, fell, first, most, last] = s.cells.map((t) => term(t.text)), text = `${term(s.name.text)}（${kind}・成立 ${born}${fell === '—' ? '' : `・滅亡 ${fell}`}）: 章の初め ${first}・最大 ${most}・章の終わり ${last}`;
          return line(s.polity, text, <Jump year={at.year} name={term(s.name.text)} onClick={() => go({ ...at, label: `${term(s.name.text)}の首都（${at.year}年の地図）` })} />);
        })}
      </ul>
    </details>
  );
}

export function TextbookReader({ h, b, onClose }: { h: History; b: Textbook; onClose: () => void }) {
  const show = useWorldStore((s) => s.showBookPlace), narrow = useNarrow();
  return (
    <div className="mt-2 space-y-1.5 text-[11px] leading-relaxed text-slate-200" data-testid="textbook-reader">
      <div className="flex items-center gap-2"><p className="min-w-0 flex-1 text-slate-300">0〜{b.until}年の内容。年のボタンで、その年の地図へ移る。出来事や国など、場所のある項目には印が付く。</p><button type="button" onClick={onClose} className={`${BTN} shrink-0 max-sm:min-h-11`}>閉じる</button></div>
      {b.chapters.map((c) => <Chapter key={c.number} h={h} c={c} go={(x) => show(x, narrow)} open={c.number === 1} />)}
      <details className="text-[10px] text-slate-400"><summary className="cursor-pointer max-sm:py-3.5">この記録の読み方</summary><ul className="list-disc pl-4">{b.notes.map((n, k) => <li key={k}>{term(n)}</li>)}</ul>{b.rejected.length > 0 && <p>主張検査を通らず本文から外した出来事が {b.rejected.length} 件ある。</p>}</details>
    </div>
  );
}
