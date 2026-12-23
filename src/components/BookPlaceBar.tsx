// 教科書から地図へ移ってきたときの帯（次の作業 46 周目。狭い画面だけ）: どの文から来たかと、教科書・国の詳細への道を出す。広い画面では教科書の欄が横に残るので出さない
import { X } from 'lucide-react';
import { useWorldStore } from '../store/useWorldStore';
import { polityNameOf } from './names';
import { BTN, useNarrow } from './ui';

export function BookPlaceBar() {
  const h = useWorldStore((s) => s.history), hl = useWorldStore((s) => s.highlight), mini = useWorldStore((s) => s.detailMini), polity = useWorldStore((s) => s.polity);
  const setDrawer = useWorldStore((s) => s.setDrawer), setDetailMini = useWorldStore((s) => s.setDetailMini), setHighlight = useWorldStore((s) => s.setHighlight);
  const narrow = useNarrow();
  if (!narrow || !h || hl?.kind !== 'book' || !(mini || polity === null)) return null;
  return (
    <div className="paper sheet absolute left-3 top-3 z-20 w-[calc(100%-1.5rem)] space-y-1.5 rounded-2xl p-2.5 text-[11px] text-slate-200" data-testid="book-place-bar">
      <div className="flex items-start gap-1">
        <p className="line-clamp-3 min-w-0 flex-1 break-words">{hl.label}</p>
        <button type="button" onClick={() => setHighlight(null)} className="-mr-1.5 -mt-1.5 grid h-11 w-11 shrink-0 place-items-center rounded-full text-slate-400 hover:bg-slate-800" aria-label="印を消す"><X className="h-4 w-4" /></button>
      </div>
      <div className="flex gap-2">
        <button type="button" onClick={() => setDrawer('history')} className={`${BTN} min-h-11 flex-1`}>教科書へ戻る</button>
        {polity !== null && h.polities[polity] && <button type="button" onClick={() => setDetailMini(false)} className={`${BTN} min-h-11 min-w-0 flex-1 break-words`}>{polityNameOf(h, polity)}の詳細</button>}
      </div>
    </div>
  );
}
