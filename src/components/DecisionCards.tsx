// フェーズ 2 の選択カード: アクションが起きそうな分岐点で止まり、最大 5 枚のカードを出す。
// 各カードは「こういう要因でこうなる」: ファクター名・共通因果・発生条件の計算値（facts）・確率・波及（ripple）・解釈（chain）
// 地図と対象地域が見えるように、地図の右側に縦に並べる（畳める）。対象地域は地図に輪郭と目印を出す
import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Crosshair, Dices } from 'lucide-react';
import { useWorldStore } from '../store/useWorldStore';
import { CAUSE_NAME } from '../engine/factors';
import { polityNameOf, polityTitleOf } from './names';
import { Chain, Facts } from './NationTab';
import { term } from './terms';
import { decisionFaithText } from '../engine/faithNames';
import { BTN, BTN_DANGER, BTN_PRIMARY, KeepScroll } from './ui';

const pct = (v: number) => `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`;

export function DecisionCards() {
  const session = useWorldStore((s) => s.session);
  useWorldStore((s) => s.sessionRev);
  const resolve = useWorldStore((s) => s.resolveCard);
  const advance = useWorldStore((s) => s.advanceHistory);
  const toggleWatch = useWorldStore((s) => s.toggleWatch);
  const focusProvince = useWorldStore((s) => s.focusProvince);
  const collapsed = useWorldStore((s) => s.cardsCollapsed);
  const setCollapsed = useWorldStore((s) => s.setCardsCollapsed);
  const [sel, setSel] = useState<string[]>([]);
  const d = session?.pending;
  // 新しい分岐点が出たら、対象地域を地図の中央へ動かす（拡大はしない）
  const did = d?.id;
  useEffect(() => {
    if (d) {
      focusProvince(d.province);
      // 新しい分岐点はカードを優先して見せる（右の引き出しは閉じる）
      useWorldStore.getState().setCardsCollapsed(false);
    }
    setSel([]);
  }, [did]);
  const drawer = useWorldStore((s) => s.drawer);
  if (!session || !d || !session.history) return null;
  const h = session.history;
  const done = (keys: string[]) => {
    setSel([]);
    resolve(keys);
    // 答えたら、次の分岐点まで続けて進める
    advance({ untilCard: true });
  };
  /** 同じ名前の宗教を、カードの計算値（国教の同定）から識別子つきにする */
  const say = (x: string, facts: typeof d.facts) => decisionFaithText(h, d.year, x, facts);
  const flip = (k: string) => setSel(sel.includes(k) ? sel.filter((x) => x !== k) : [...sel, k]);
  const head = (
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <span className="rounded-full bg-amber-900 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-200">{d.year} 年の分岐点</span>
      <span className="ml-auto flex gap-1">
        <button type="button" onClick={() => focusProvince(d.province, 4)} className={`${BTN_DANGER} flex items-center gap-1`}>
          <Crosshair className="h-3 w-3" /> 対象地域を見る
        </button>
        <button type="button" onClick={() => setCollapsed(!collapsed)} className={`${BTN} flex items-center gap-1`} aria-expanded={!collapsed}>
          {collapsed ? <><ChevronDown className="h-3 w-3" /> 開く</> : <><ChevronUp className="h-3 w-3" /> 畳む</>}
        </button>
      </span>
      <h3 className="w-full text-[15px] font-bold leading-snug text-slate-100">{term(d.title)}</h3>
    </div>
  );
  // 畳んでも同じ場所（右上）に見出しを残し、高さだけ変える。中身は消さずに隠すので、スクロール位置も保つ。
  // 右の引き出しを開いている間は隠す（下のバーの「分岐点で停止中」から開き直せる）
  return (
    <div className={`paper sheet absolute right-2 top-2 z-20 w-[min(460px,46%)] flex-col overflow-hidden rounded-2xl text-slate-200 ${collapsed ? '' : 'bottom-2'} ${drawer ? 'hidden' : 'flex'}`}>
      <div className={`p-2.5 ${collapsed ? '' : 'border-b border-slate-700/70'}`}>
        {head}
        {collapsed && <div className="mt-1 text-[11px] text-slate-400">起きる確率 {pct(d.p)}。カードを開いて選ぶまで、歴史は止まっています</div>}
        <div className="mt-0.5 text-[11px] text-slate-400">
          起きる確率 {pct(d.p)} ・ 重要度 {pct(d.importance)}（関係する国の区画の割合）・ {d.polities.map((id) => polityTitleOf(h, id, d.year)).join(' / ')}
        </div>
        <div className="mt-0.5 flex flex-wrap gap-2 text-[10px] text-slate-400">
          {d.polities.map((id) => (
            <label key={id} className="flex items-center gap-1" title="注目国の分岐点だけを提示するようになります">
              <input type="checkbox" className="accent-amber-400" checked={session.policy.watched.includes(id)} onChange={() => toggleWatch(id)} />
              {polityNameOf(h, id)}を注目国に
            </label>
          ))}
          <span className="text-rose-300">地図の赤い輪郭と ◎ が対象地域</span>
        </div>
      </div>
      <KeepScroll show={!collapsed} className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-slate-900/60 p-2.5">
        <details className="text-[11px]">
          <summary className="cursor-pointer text-sky-300">分岐点の計算値（確率の根拠）</summary>
          <Facts facts={d.facts} />
        </details>
        {d.views.length > 0 && (
          <details className="text-[11px]" open>
            <summary className="cursor-pointer text-sky-300">立場ごとの見方（攻撃側・防衛側・土地の利点）</summary>
            <div className="mt-1 space-y-1.5">
              {d.views.map((v) => (
                <div key={v.title} className="rounded-xl border border-slate-700/70 bg-slate-950/70 p-2">
                  <div className="mb-0.5 text-xs font-semibold text-sky-200">{term(v.title)}</div>
                  <div className="text-[10px] text-slate-500">思惑（計算値を言葉にした解釈）</div>
                  <Chain chain={v.chain.map((x) => say(x, v.facts))} />
                  <details className="mt-1">
                    <summary className="cursor-pointer text-[10px] text-sky-300">計算値</summary>
                    <Facts facts={v.facts} />
                  </details>
                </div>
              ))}
            </div>
          </details>
        )}
        <div className="text-[10px] text-slate-400">カード（クリックで選ぶ。2 枚以上なら確率の比でどれかになる）</div>
        {d.options.map((o) => {
          const on = sel.includes(o.key);
          return (
            <div
              key={o.key}
              role="button"
              tabIndex={0}
              onClick={() => flip(o.key)}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && flip(o.key)}
              className={`flex cursor-pointer flex-col gap-1 rounded-xl border p-2.5 text-left text-[11px] transition-colors ${on ? 'border-amber-500 bg-amber-950 ring-2 ring-amber-500/40' : 'border-slate-700 bg-slate-950/80 hover:border-slate-500'}`}
            >
              <div className="flex items-center gap-1">
                <input type="checkbox" readOnly checked={on} className="pointer-events-none accent-amber-400" />
                <span className="text-xs font-semibold text-slate-100">{term(o.title)}</span>
                <span className="ml-auto font-mono text-amber-200">{pct(o.p)}</span>
              </div>
              {o.factor ? (
                <div className="text-slate-300">
                  ファクター: <span className="font-mono text-amber-300">{o.factor.catalog ? o.factor.id : '目録外'}</span> <span className="text-amber-100">{o.factor.name}</span>
                  <span className="text-slate-500">（共通因果: {CAUSE_NAME[o.factor.cause]}）</span>
                  {o.factor.scope && <div className="text-[10px] text-slate-500">判定している範囲: {o.factor.scope}</div>}
                  {!o.factor.catalog && <div className="text-[10px] text-slate-500">目録にない拡張（近い目録: {o.factor.near.join('・')}）</div>}
                  {o.also.length > 0 && <div className="text-slate-500">同じ共通因果（重みは数えない）: {o.also.map((f) => `${f.catalog ? f.id + ' ' : ''}${f.name}`).join('、')}</div>}
                </div>
              ) : (
                <div className="text-slate-400">アクションは起きない</div>
              )}
              <div className="text-[10px] text-slate-400">波及</div>
              <ul className="list-disc pl-4 text-slate-300">
                {o.ripple.map((r, k) => <li key={k}>{term(r)}</li>)}
              </ul>
              <details onClick={(e) => e.stopPropagation()}>
                <summary className="cursor-pointer text-[10px] text-sky-300">発生条件（計算値）と解釈</summary>
                {o.facts.length > 0 && <Facts facts={o.facts} />}
                <div className="text-[10px] text-slate-400">解釈</div>
                <Chain chain={o.chain.map((x) => say(x, o.facts))} />
              </details>
            </div>
          );
        })}
      </KeepScroll>
      <div className={`space-y-1 border-t border-slate-700/70 p-2.5 text-xs ${collapsed ? 'hidden' : ''}`}>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={sel.length === 0}
            onClick={() => done(sel)}
            className={BTN_PRIMARY}
          >
            {sel.length <= 1 ? '選んだカードで決める' : `選んだ ${sel.length} 枚のどれかにする（確率の比で）`}
          </button>
          <button type="button" onClick={() => done([])} className={`${BTN} flex items-center gap-1`}>
            <Dices className="h-3.5 w-3.5" /> ランダムに任せる
          </button>
        </div>
        <div className="text-[10px] text-slate-500">確率は開戦・独立の確率を共通因果の圧力の比で分けたもの。ランダムでも、この確率どおりに 1 枚を引く。数値は計算値、「解釈」「思惑」は計算値から立てた説明です</div>
      </div>
    </div>
  );
}
