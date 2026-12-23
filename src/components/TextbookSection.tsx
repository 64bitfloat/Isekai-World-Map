// 履歴タブの「教科書の形で書き出す」（次の作業 39 周目）。表示中の年までの記録を、この欄の中で読む（次の作業 46 周目）か、1 枚の HTML にして新しいタブで開くか保存する
import { useState } from 'react';
import type { History } from '../engine/history';
import { buildTextbook, type Textbook } from '../engine/textbook';
import { textbookHtml } from '../renderer/textbookHtml';
import { BTN, SectionTitle } from './ui';
import { saveBlob } from './saveBlob';
import { term } from './terms';
import { TextbookReader } from './TextbookReader';

export function TextbookSection({ h, year }: { h: History; year: number }) {
  const [message, setMessage] = useState('');
  // 開いた時の歴史と教科書。やり直しなどで別の歴史になったら出さない（地図へ移って年が変わっても、開いた時の内容を保つ）
  const [read, setRead] = useState<{ h: History; b: Textbook } | null>(null);
  const shown = read && read.h === h ? read.b : null;
  const seed = String(h.world.params.seed);
  const run = (use: (blob: Blob) => string) => {
    const b = buildTextbook(h, year);
    setMessage(`${use(new Blob([textbookHtml(h, b, { world: seed, tx: term })], { type: 'text/html;charset=utf-8' }))}（${b.until}年まで・${b.chapters.length}章）`);
  };
  const open = () => run((blob) => {
    const url = URL.createObjectURL(blob), w = window.open(url, '_blank');
    // 開いたタブが読み終えるまで残してから放す
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return w ? '新しいタブで開きました' : '新しいタブを開けませんでした。保存を使ってください';
  });
  return (
    <div data-testid="textbook-export">
      <SectionTitle
        info={
          <p className="text-slate-300">
            年代記のうち主張検査を通った出来事と、記録から数えた計算値だけを、時代ごとの章・表・地図にまとめます。時代の分け方は推定で、係数は仮置きです。
          </p>
        }
      >
        世界史の教科書（{year} 年まで）
      </SectionTitle>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={`${BTN} max-sm:min-h-11`} onClick={() => setRead({ h, b: buildTextbook(h, year) })}>{shown ? `${year} 年までで開き直す` : 'ここで読む（地図へ移れる）'}</button>
        <button type="button" className={`${BTN} max-sm:min-h-11`} onClick={open}>新しいタブで読む</button>
        <button type="button" className={`${BTN} max-sm:min-h-11`} onClick={() => run((blob) => { saveBlob(blob, `isekai-textbook-${seed}-${year}.html`); return '保存しました'; })}>HTML で保存</button>
      </div>
      {message && <p className="mt-1 text-[11px] text-slate-400" role="status">{message}</p>}
      {shown && <TextbookReader h={h} b={shown} onClose={() => setRead(null)} />}
    </div>
  );
}
