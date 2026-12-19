// 国名・首都名の変更: 同じ言語モデルの命名規則で候補を出して選ぶ（再生成できる）か、自由に入力する（命名規則から外れる警告つき）。
// 変更は表示だけで、歴史の計算には使わない。進行の保存に入り、保存・再開・書き出しで保たれる
import { useMemo, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { useWorldStore } from '../store/useWorldStore';
import { capitalNameCandidates, cityNameOf, polityModel, polityNameCandidates, polityNameOf } from './names';
import { BTN, BTN_PRIMARY } from './ui';

export type RenameTarget = { kind: 'polity'; polity: number } | { kind: 'capital'; polity: number; province: number; orig: string };

/** 自由入力を確定する前の警告（命名規則の候補から選ばない名前） */
export const FREE_NAME_WARNING = '命名規則から外れてしまいますが良いですか？';

export function RenamePanel({ target, onClose }: { target: RenameTarget; onClose: () => void }) {
  const history = useWorldStore((s) => s.history);
  const year = useWorldStore((s) => s.year);
  const renamePolity = useWorldStore((s) => s.renamePolity);
  const renameCapital = useWorldStore((s) => s.renameCapital);
  useWorldStore((s) => s.sessionRev);
  const [round, setRound] = useState(0);
  const [free, setFree] = useState('');
  const cands = useMemo(
    () => (!history ? [] : target.kind === 'polity' ? polityNameCandidates(history, target.polity, year, round) : capitalNameCandidates(history, target.province, round, 10, year)),
    [history, target, year, round],
  );
  if (!history) return null;
  const orig = target.kind === 'polity' ? history.polities[target.polity].name : target.orig;
  const now = target.kind === 'polity' ? polityNameOf(history, target.polity) : cityNameOf(target.province, target.orig);
  const apply = (name: string | null) => {
    if (target.kind === 'polity') renamePolity(target.polity, name);
    else renameCapital(target.province, target.orig, name);
  };
  const lang = target.kind === 'polity' ? polityModel(history, target.polity, year).lang : '';
  const submitFree = () => {
    const v = free.trim();
    if (!v) return;
    if (!window.confirm(FREE_NAME_WARNING)) return;
    apply(v);
    setFree('');
  };
  return (
    <div className="paper absolute inset-0 z-30 flex flex-col" role="dialog" aria-label={target.kind === 'polity' ? '国名を変える' : '首都名を変える'}>
      <div className="flex items-center gap-2 border-b border-slate-700/70 px-3 py-2">
        <h3 className="text-sm font-bold text-slate-100">{target.kind === 'polity' ? '国名を変える' : '首都名を変える'}</h3>
        <span className="truncate text-[10px] text-slate-400">今: {now}{now !== orig ? `（元: ${orig}）` : ''}</span>
        <button type="button" onClick={onClose} className="ml-auto rounded-full p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200" aria-label="閉じる">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-slate-900 p-3 text-[11px]">
        <div>
          <div className="mb-1 flex items-center gap-2">
            <span className="font-display text-xs font-bold text-slate-200">命名規則の候補</span>
            <button type="button" onClick={() => setRound((r) => r + 1)} className={`${BTN} ml-auto inline-flex items-center gap-1`}>
              <RefreshCw className="h-3 w-3" />
              別の候補
            </button>
          </div>
          <p className="mb-1 text-[10px] text-slate-500">
            {target.kind === 'polity'
              ? `${lang || 'この国の言語'}の命名規則（国名と同じ: 語根 2〜3 音節、ときに「国・土地」の地名要素）で作った候補。`
              : 'その町に最初に住んだ民族の言葉の命名規則（地名と同じ: 語根＋立地の地名要素）で作った候補。『』は地名要素の意味。'}
            名前を変えても歴史の計算は変わりません。
          </p>
          {cands.length === 0 && <p className="text-slate-500">この{target.kind === 'polity' ? '国' : '町'}の言語に命名規則のモデルがないので、候補を作れません（自由入力は使えます）。</p>}
          <ul className="space-y-1">
            {cands.map((c) => (
              <li key={c.name}>
                <button
                  type="button"
                  onClick={() => apply(c.name)}
                  className={`flex w-full flex-col items-start rounded-lg border px-2 py-1 text-left transition-colors hover:bg-slate-800 ${c.name === now ? 'border-amber-600 bg-amber-950/60' : 'border-slate-800 bg-slate-950/60'}`}
                >
                  <span className="font-display text-[13px] font-bold text-slate-100">{c.name}</span>
                  <span className="text-[10px] text-slate-400">{c.gloss}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <div className="mb-1 font-display text-xs font-bold text-slate-200">自由に入力する</div>
          <form
            className="flex gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              submitFree();
            }}
          >
            <input value={free} onChange={(e) => setFree(e.target.value)} placeholder="新しい名前" aria-label="新しい名前" className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100" />
            <button type="submit" disabled={!free.trim()} className={BTN_PRIMARY}>
              決定
            </button>
          </form>
          <p className="mt-0.5 text-[10px] text-slate-500">決定の前に「{FREE_NAME_WARNING}」と確かめます。</p>
        </div>
        {now !== orig && (
          <button type="button" onClick={() => apply(null)} className={BTN}>
            元の名前（{orig}）に戻す
          </button>
        )}
      </div>
    </div>
  );
}
