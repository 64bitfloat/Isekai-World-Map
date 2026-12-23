// 画面の共通部品: ボタンの見た目、タブ、スクロール位置を保つ領域、メタ情報のポップオーバー
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { createPortal } from 'react-dom';

/** 主な操作（茶色の地に白文字、丸い角） */
export const BTN_PRIMARY = 'rounded-full bg-sky-600 px-3 py-1 text-xs font-bold text-white transition-colors hover:bg-sky-500 disabled:opacity-40';
/** 普通の操作（紙の地に縁取り） */
export const BTN = 'rounded-full border border-slate-700 bg-slate-950/70 px-2.5 py-0.5 text-[11px] text-slate-200 transition-colors hover:bg-slate-800 disabled:opacity-40';
/** 強調の操作（黄土の縁取り） */
export const BTN_ACCENT = 'rounded-full border border-amber-600 bg-amber-950/80 px-2.5 py-0.5 text-[11px] font-bold text-amber-200 transition-colors hover:bg-amber-900 disabled:opacity-40';
/** 注意の操作（朱の縁取り） */
export const BTN_DANGER = 'rounded-full border border-rose-500 bg-rose-950/80 px-2.5 py-0.5 text-[11px] text-rose-200 transition-colors hover:bg-rose-900 disabled:opacity-40';

/** 狭い画面の境目（Tailwind の sm 未満 = 640 px 未満。仮置き）。引き出しと国の詳細が同時に並ばない幅 */
export const NARROW_QUERY = '(max-width: 639px)';
const narrowNow = () => typeof window !== 'undefined' && !!window.matchMedia?.(NARROW_QUERY).matches;
/** 狭い画面か（幅が変わったら描き直す） */
export function useNarrow(): boolean {
  const sub = useCallback((f: () => void) => {
    const m = window.matchMedia(NARROW_QUERY);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  return useSyncExternalStore(sub, narrowNow, narrowNow);
}

/** 横に続く列の、左右に隠れている側（1 px 以下の端数は隠れていないとみなす） */
export function scrollEdges(e: { scrollLeft: number; clientWidth: number; scrollWidth: number }): { left: boolean; right: boolean } {
  return { left: e.scrollLeft > 1, right: e.scrollLeft + e.clientWidth < e.scrollWidth - 1 };
}

/**
 * 横に続く列（次の作業 42 周目）: 隠れている側の端を薄れさせて矢印を出す。矢印を押しても送れる。全部見えていれば何も出さない。
 * active が変わったら、選んでいる項目（aria-pressed）が見える位置まで送る
 */
export function ScrollRow({ label, active, className = '', children }: { label: string; active: string; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const e = scrollEdges(el);
    setEdge((p) => (p.left === e.left && p.right === e.right ? p : e));
  }, []);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);
  useLayoutEffect(() => {
    const el = ref.current, on = el?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (el && on) el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
    measure();
  }, [active, measure]);
  const move = (dir: 1 | -1) => {
    const el = ref.current;
    if (!el) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: dir * el.clientWidth * 0.7, behavior: still ? 'auto' : 'smooth' });
  };
  const arrow = 'absolute inset-y-0 flex w-8 items-center from-slate-950 from-50% to-transparent text-sky-300';
  return (
    <div className={`relative flex min-w-0 overflow-hidden ${className}`}>
      <nav ref={ref} onScroll={measure} className="relative flex min-w-0 items-center gap-0.5 overflow-x-auto p-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label={label}>
        {children}
      </nav>
      {edge.left && (
        <button type="button" onClick={() => move(-1)} className={`${arrow} left-0 justify-start bg-gradient-to-r`} aria-label={`${label}の左の続きを見る`} title="左に続きがあります">
          <ChevronLeft className="h-4 w-4" />
        </button>
      )}
      {edge.right && (
        <button type="button" onClick={() => move(1)} className={`${arrow} right-0 justify-end bg-gradient-to-l`} aria-label={`${label}の右の続きを見る`} title="右に続きがあります">
          <ChevronRight className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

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

/** 見出し（明朝・小さな飾り）。info を渡すと、見出しの語をタップしてメタ情報（計算の方法・なぜ）を開ける */
export function SectionTitle({ children, info }: { children: ReactNode; info?: ReactNode }) {
  return (
    <h3 className="mb-1.5 flex items-center gap-1.5 text-[13px] font-bold text-slate-200">
      <span className="text-amber-400">❧</span>
      {info ? <InfoTip label={children}>{info}</InfoTip> : children}
    </h3>
  );
}

/**
 * メタ情報のポップオーバー: 本文は世界の中の設定だけにし、分類（計算値・解釈・架空…）・計算方法・「なぜ」・根拠 ID は
 * 用語をタップしたときにここへ出す（情報は消さず、表示の層だけを分ける）。
 * 画面の外へはみ出さない位置に固定で開き、外を押す・Esc・周りのスクロールで閉じる
 */
export function InfoTip({ label, children, className = '' }: { label: ReactNode; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; width: number; top?: number; bottom?: number; maxH: number } | null>(null);
  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    const width = Math.min(360, vw - 16);
    const left = Math.max(8, Math.min(vw - width - 8, r.left));
    const below = vh - r.bottom - 12, above = r.top - 12;
    setPlace(below >= 220 || below >= above ? { left, width, top: r.bottom + 4, maxH: below } : { left, width, bottom: vh - r.top + 4, maxH: above });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const inside = (t: EventTarget | null) => !!t && t instanceof Node && (!!pop.current?.contains(t) || !!btn.current?.contains(t));
    const onDown = (e: PointerEvent) => { if (!inside(e.target)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const onScroll = (e: Event) => { if (!(e.target instanceof Node && pop.current?.contains(e.target))) setOpen(false); };
    const onResize = () => setOpen(false);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);
  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={(e) => {
          // 畳む欄（summary）の中でも、開閉せずにポップオーバーだけを開く
          e.preventDefault();
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        className={`inline cursor-help text-left underline decoration-slate-600 decoration-dotted underline-offset-[3px] hover:decoration-sky-400 ${className}`}
      >
        {label}
        <span aria-hidden className="ml-0.5 align-super text-[8px] font-normal text-sky-400">ⓘ</span>
      </button>
      {open &&
        createPortal(
          <div
            ref={pop}
            role="dialog"
            aria-label="この項目の情報"
            onClick={(e) => e.stopPropagation()}
            className={`paper sheet fixed z-[60] overflow-y-auto rounded-xl p-2 text-left text-[11px] font-normal leading-relaxed text-slate-200 ${place ? '' : 'invisible'}`}
            style={place ? { left: place.left, width: place.width, top: place.top, bottom: place.bottom, maxHeight: place.maxH } : undefined}
          >
            <div className="mb-1 flex items-center gap-1 border-b border-slate-700/60 pb-0.5 text-[10px] text-sky-300">ⓘ この項目の情報（計算・分類・根拠）</div>
            {children}
          </div>,
          document.body,
        )}
    </>
  );
}

/** メタ情報の印になる語（括弧の中にこれがあれば、本文から外して情報へ回す） */
const META_WORD = /解釈|モデル|判定|計算|確率|架空|根拠|代理|閾値|推測|仮説|係数|指数|検証|基準|仮置き|未照合|照合|記録の|区画 #|州 #|ID/;
/** 段そのものが計算の手続き（判定・確率）を言う文 */
const META_LINE = /の判定で|確率 [0-9.]+|^\s*(→\s*)?(計算|モデル|判定)[:：]/;

/**
 * 文を本文（世界の中の設定）とメタ情報（括弧書きの計算・解釈・モデルの注記）に分ける。
 * 全角括弧の入れ子を数えて、メタの語を含む括弧だけを外す。文全体が計算の手続きなら本文を空にする
 */
export function splitMeta(text: string): { body: string; meta: string[] } {
  const meta: string[] = [];
  let body = '';
  let depth = 0, start = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '（') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '）' && depth > 0) {
      depth--;
      if (depth === 0) {
        const inner = text.slice(start + 1, i);
        if (META_WORD.test(inner)) meta.push(inner);
        else body += text.slice(start, i + 1);
        start = -1;
      }
    } else if (depth === 0) body += ch;
  }
  if (depth > 0 && start >= 0) body += text.slice(start);
  body = body.replace(/\s+([。、・])/g, '$1').trim();
  if (META_LINE.test(body)) return { body: '', meta: [text] };
  return { body, meta };
}
