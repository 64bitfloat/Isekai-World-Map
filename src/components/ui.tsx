// 画面の共通部品: ボタンの見た目、タブ、スクロール位置を保つ領域
import { useLayoutEffect, useRef, type ReactNode } from 'react';

/** 主な操作（茶色の地に白文字、丸い角） */
export const BTN_PRIMARY = 'rounded-full bg-sky-600 px-3 py-1 text-xs font-bold text-white transition-colors hover:bg-sky-500 disabled:opacity-40';
/** 普通の操作（紙の地に縁取り） */
export const BTN = 'rounded-full border border-slate-700 bg-slate-950/70 px-2.5 py-0.5 text-[11px] text-slate-200 transition-colors hover:bg-slate-800 disabled:opacity-40';
/** 強調の操作（黄土の縁取り） */
export const BTN_ACCENT = 'rounded-full border border-amber-600 bg-amber-950/80 px-2.5 py-0.5 text-[11px] font-bold text-amber-200 transition-colors hover:bg-amber-900 disabled:opacity-40';
/** 注意の操作（朱の縁取り） */
export const BTN_DANGER = 'rounded-full border border-rose-500 bg-rose-950/80 px-2.5 py-0.5 text-[11px] text-rose-200 transition-colors hover:bg-rose-900 disabled:opacity-40';

/**
 * 隠しても中身を消さず、スクロール位置を覚えておく領域。
 * display:none にするとブラウザはスクロール位置を失うので、見えている間の位置を覚えて、また見えたときに戻す
 */
export function KeepScroll({ show, className = '', children }: { show: boolean; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const pos = useRef(0);
  // 隠す直前の位置を覚える（スクロールの通知は描画のたびにまとめて届くので、それを待たずに、隠す描画の時点で読む）
  const shown = useRef(show);
  if (shown.current && !show && ref.current) pos.current = ref.current.scrollTop;
  shown.current = show;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!show || !el) return;
    const top = pos.current;
    el.scrollTop = top;
    // 中身の高さが決まるのが次の描画になることがあるので、もう一度戻す
    const id = requestAnimationFrame(() => {
      el.scrollTop = top;
    });
    return () => cancelAnimationFrame(id);
  }, [show]);
  return (
    <div
      ref={ref}
      onScroll={(e) => {
        // 隠したときにブラウザが位置を 0 に戻す通知は無視する（見えているときの位置だけを覚える）
        const el = e.currentTarget;
        if (show && el.clientHeight > 0) pos.current = el.scrollTop;
      }}
      className={`${className} ${show ? '' : 'hidden'}`}
    >
      {children}
    </div>
  );
}

/** 小さなタブの列（紙の付箋のような見出し） */
export function TabBar<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="flex gap-1 border-b border-slate-700/70 px-2" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={`-mb-px rounded-t-lg border px-3 py-1 font-display text-xs transition-colors ${
            value === t.id ? 'border-slate-700/70 border-b-slate-900 bg-slate-900 font-bold text-sky-200' : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** 見出し（明朝・小さな飾り） */
export function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h3 className="mb-1.5 flex items-center gap-1.5 text-[13px] font-bold text-slate-200">
      <span className="text-amber-400">❧</span>
      {children}
    </h3>
  );
}
