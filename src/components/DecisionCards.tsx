// フェーズ 2 の選択カード: アクションが起きそうな分岐点で止まり、最大 5 枚のカードを出す。
// 各カードは「こういう要因でこうなる」: ファクター名・共通因果・発生条件の計算値（facts）・確率・波及（ripple）・解釈（chain）
import { useState } from 'react';
import { Dices } from 'lucide-react';
import { useWorldStore } from '../store/useWorldStore';
import { CAUSE_NAME } from '../engine/factors';
import { polityTitle } from '../engine/history';
import { Chain, Facts } from './NationTab';

const pct = (v: number) => `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`;

export function DecisionCards() {
  const session = useWorldStore((s) => s.session);
  useWorldStore((s) => s.sessionRev);
  const resolve = useWorldStore((s) => s.resolveCard);
  const advance = useWorldStore((s) => s.advanceHistory);
  const toggleWatch = useWorldStore((s) => s.toggleWatch);
  const [sel, setSel] = useState<string[]>([]);
  const d = session?.pending;
  if (!session || !d || !session.history) return null;
  const h = session.history;
  const done = (keys: string[]) => {
    setSel([]);
    resolve(keys);
    // 答えたら、次の分岐点まで続けて進める
    advance({ untilCard: true });
  };
  const flip = (k: string) => setSel(sel.includes(k) ? sel.filter((x) => x !== k) : [...sel, k]);
  return (
    <div className="absolute inset-x-0 top-3 z-20 mx-auto max-h-[calc(100%-7rem)] w-[min(1040px,94%)] overflow-y-auto rounded-lg border border-amber-700/60 bg-slate-950/95 p-3 text-slate-200 shadow-2xl">
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="font-mono text-sm text-amber-200">{d.year} 年の分岐点</span>
        <h3 className="text-sm font-semibold">{d.title}</h3>
        <span className="text-[11px] text-slate-400">
          起きる確率 {pct(d.p)} ・ 重要度 {pct(d.importance)}（関係する国の州の割合）・ {d.polities.map((id) => polityTitle(h, id, d.year)).join(' / ')}
        </span>
        <span className="ml-auto flex gap-2 text-[10px] text-slate-400">
          {d.polities.map((id) => (
            <label key={id} className="flex items-center gap-1" title="注目国の分岐点だけを提示するようになります">
              <input type="checkbox" className="accent-amber-400" checked={session.policy.watched.includes(id)} onChange={() => toggleWatch(id)} />
              {h.polities[id].name}を注目国に
            </label>
          ))}
        </span>
      </div>
      <details className="mt-1 text-[11px]">
        <summary className="cursor-pointer text-sky-300">分岐点の計算値（確率の根拠）</summary>
        <Facts facts={d.facts} />
      </details>
      {d.views.length > 0 && (
        <div className="mt-2 grid gap-2" style={{ gridTemplateColumns: `repeat(${d.views.length}, minmax(0, 1fr))` }}>
          {d.views.map((v) => (
            <div key={v.title} className="rounded border border-slate-700/70 bg-slate-900/50 p-2 text-[11px]">
              <div className="mb-0.5 text-xs font-semibold text-sky-200">{v.title}</div>
              <div className="text-[10px] text-slate-500">思惑（計算値を言葉にした解釈）</div>
              <Chain chain={v.chain} />
              <details className="mt-1">
                <summary className="cursor-pointer text-[10px] text-sky-300">計算値</summary>
                <Facts facts={v.facts} />
              </details>
            </div>
          ))}
        </div>
      )}
      <div className="mt-2 grid gap-2" style={{ gridTemplateColumns: `repeat(${d.options.length}, minmax(0, 1fr))` }}>
        {d.options.map((o) => {
          const on = sel.includes(o.key);
          return (
            <button
              key={o.key}
              type="button"
              onClick={() => flip(o.key)}
              className={`flex flex-col gap-1 rounded border p-2 text-left text-[11px] ${on ? 'border-amber-400 bg-amber-900/30' : 'border-slate-700 bg-slate-900/70 hover:border-slate-500'}`}
            >
              <div className="flex items-center gap-1">
                <span className="text-xs font-semibold text-slate-100">{o.title}</span>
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
              {o.facts.length > 0 && (
                <div onClick={(e) => e.stopPropagation()}>
                  <div className="text-[10px] text-slate-400">発生条件（計算値）</div>
                  <Facts facts={o.facts} />
                </div>
              )}
              <div className="text-[10px] text-slate-400">波及</div>
              <ul className="list-disc pl-4 text-slate-300">
                {o.ripple.map((r, k) => <li key={k}>{r}</li>)}
              </ul>
              <div className="text-[10px] text-slate-400">解釈</div>
              <Chain chain={o.chain} />
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          disabled={sel.length === 0}
          onClick={() => done(sel)}
          className="rounded bg-amber-600 px-3 py-1 font-semibold text-slate-950 hover:bg-amber-500 disabled:opacity-40"
        >
          {sel.length <= 1 ? '選んだカードで決める' : `選んだ ${sel.length} 枚のどれかにする（確率の比で）`}
        </button>
        <button type="button" onClick={() => done([])} className="flex items-center gap-1 rounded border border-slate-600 px-3 py-1 hover:bg-slate-800">
          <Dices className="h-3.5 w-3.5" /> ランダムに任せる（起きるかどうかは表示の確率どおり）
        </button>
        <span className="text-[10px] text-slate-500">確率は開戦・独立の確率を共通因果の圧力の比で分けたもの。ランダムでも、この確率どおりに 1 枚を引く。数値は計算値、「解釈」「思惑」は計算値から立てた説明です</span>
      </div>
    </div>
  );
}
