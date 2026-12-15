// 歴史の年表バー（政治レイヤー）: 年の移動・再生、出来事の目盛り
import { useEffect, useMemo, useState } from 'react';
import { Pause, Play, Settings2 } from 'lucide-react';
import { useWorldStore } from '../store/useWorldStore';
import { HISTORY_STEP, HISTORY_YEARS, politiesAt } from '../engine/history';
import { BLANK_INFO, blankCounts, MAP_FILTER_NAME, polityTiers, TIER_NAME, CONFLICT_WINDOW, type BlankKind, type MapFilter, type PolityTier } from '../engine/mapStatus';
import { parseSave, type SessionSave } from '../engine/historySession';
import type { SaveStatus } from '../store/useWorldStore';

export function eraName(year: number): string {
  return year < 1000 ? '青銅器時代' : year < 1500 ? '青銅器・鉄器の移行期' : year < 2400 ? '鉄器時代' : '中世後期';
}

export function Timeline() {
  const history = useWorldStore((s) => s.history);
  const year = useWorldStore((s) => s.year);
  const setYear = useWorldStore((s) => s.setYear);
  const [playing, setPlaying] = useState(false);
  const showTrade = useWorldStore((s) => s.showTrade);
  const setShowTrade = useWorldStore((s) => s.setShowTrade);
  const mode = useWorldStore((s) => s.politicalMode);
  const setMode = useWorldStore((s) => s.setPoliticalMode);
  const session = useWorldStore((s) => s.session);
  useWorldStore((s) => s.sessionRev);
  const filter = useWorldStore((s) => s.mapFilter);
  const collapsed = useWorldStore((s) => s.cardsCollapsed);
  /** 選択カードを右に開いている間は、年表を左に寄せて重ならないようにする */
  const cardsOpen = !!session?.pending && !collapsed;
  const setFilter = useWorldStore((s) => s.setMapFilter);
  /** 計算済みの最後の年（フェーズ 2 ではこれより先は見られない） */
  const maxYear = session ? Math.max(0, session.year) : HISTORY_YEARS;

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      const y = useWorldStore.getState().year;
      const max = useWorldStore.getState().session?.year ?? HISTORY_YEARS;
      if (y >= max) {
        setPlaying(false);
        return;
      }
      setYear(Math.min(max, y + HISTORY_STEP * 2));
    }, 120);
    return () => clearInterval(id);
  }, [playing, setYear]);

  const ticks = useMemo(
    () => (history ? history.events.filter((e) => e.kind === 'war' || e.kind === 'secession' || e.kind === 'fall' || e.kind === 'annex') : []),
    [history],
  );
  const blank = useMemo(() => (history ? blankCounts(history, year) : null), [history, year]);
  const majors = useMemo(() => (history ? [...polityTiers(history, year).values()].filter((t) => t === 'major').length : 0), [history, year]);
  if (!history) return null;
  const states = politiesAt(history, year).length;

  return (
    <div
      className={`absolute bottom-10 rounded-lg bg-slate-950/85 px-3 py-2 text-slate-200 shadow-lg ${
        cardsOpen ? 'left-2 w-[min(760px,calc(54%-1rem))]' : 'left-1/2 w-[min(760px,86%)] -translate-x-1/2'
      }`}
    >
      <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1 whitespace-nowrap text-xs">
        <button
          type="button"
          onClick={() => {
            if (!playing && year >= maxYear) setYear(0);
            setPlaying(!playing);
          }}
          className="flex h-6 w-6 items-center justify-center rounded bg-sky-600 hover:bg-sky-500"
          title={playing ? '一時停止' : '再生'}
        >
          {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
        </button>
        <span className="font-mono text-sm text-amber-200" title="地図に表示している年">表示 {year} 年</span>
        {session && (
          <span className="font-mono text-slate-300" title="歴史を計算した最後の年（進めるのはここから）">
            ／ 進行の最新 {maxYear} 年{session.pending ? '（分岐点で停止中）' : ''}
            {year < maxYear && (
              <button type="button" className="ml-1 rounded border border-slate-600 px-1 text-[10px] text-sky-200 hover:bg-slate-800" onClick={() => { setPlaying(false); setYear(maxYear); }}>
                最新を表示
              </button>
            )}
          </span>
        )}
        <span className="text-slate-400">農耕暦・{eraName(year)}</span>
        <div className="ml-auto flex overflow-hidden rounded border border-slate-700">
          {(['nation', 'culture', 'religion'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`px-2 py-0.5 ${mode === m ? 'bg-amber-500/80 text-slate-950' : 'text-slate-300 hover:bg-slate-800'}`}
            >
              {m === 'nation' ? '国家' : m === 'culture' ? '民族' : '宗教'}
            </button>
          ))}
        </div>
        <label className="flex cursor-pointer items-center gap-1 text-slate-400">
          <input type="checkbox" checked={showTrade} onChange={(e) => setShowTrade(e.target.checked)} className="accent-amber-400" />
          交易路
        </label>
        <span className="text-slate-400">国家 {states}（主要国 {majors}）</span>
      </div>
      {mode === 'nation' && (
        <div className="mb-1 flex flex-wrap items-center gap-1 text-[10px] text-slate-400">
          <span>表示する国:</span>
          {(['all', 'major', 'conflict'] as MapFilter[]).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              title={f === 'conflict' ? `表示年までの ${CONFLICT_WINDOW} 年に、戦争・独立・併合・滅亡に関わった国と、提示中の分岐に関わる国` : undefined}
              className={`rounded border px-1.5 py-0.5 ${filter === f ? 'border-amber-500 bg-amber-500/20 text-amber-100' : 'border-slate-700 hover:bg-slate-800'}`}
            >
              {MAP_FILTER_NAME[f]}
            </button>
          ))}
          {filter !== 'all' && <span>（ほかの国は灰色）</span>}
        </div>
      )}
      {mode === 'nation' && blank && (
        <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-slate-400">
          <span title="区画は、計算のために陸を区切った単位（行政区分ではない）。大きさがまちまちなので、割合は陸地の面積で示す">国に属さない土地（陸地面積の割合）:</span>
          {(['stateless', 'pending', 'forager', 'empty'] as BlankKind[]).map((k) => (
            <span key={k} className="flex items-center gap-1" title={`${BLANK_INFO[k].note}（${blank[k].provinces} 区画。区画は計算単位）`}>
              <span
                className="inline-block h-2.5 w-2.5 rounded-sm border border-slate-500"
                style={{
                  background:
                    k === 'empty'
                      ? 'transparent'
                      : k === 'pending'
                        ? `radial-gradient(rgb(${BLANK_INFO[k].color.join(',')}) 35%, transparent 40%) 0 0 / 4px 4px`
                        : `repeating-linear-gradient(${k === 'stateless' ? '-45deg' : '45deg'}, rgb(${BLANK_INFO[k].color.join(',')}) 0 1px, transparent 1px 4px)`,
                }}
              />
              {BLANK_INFO[k].name} {(blank[k].landShare * 100).toFixed(1)}%
            </span>
          ))}
        </div>
      )}
      {session && <Phase2Controls viewYear={year} />}
      <div className="relative">
        {session && (
          <div
            className="pointer-events-none absolute -bottom-0.5 right-0 h-1 rounded bg-slate-700/80"
            style={{ left: `${(maxYear / HISTORY_YEARS) * 100}%` }}
            title="まだ計算していない期間"
          />
        )}
        <div className="pointer-events-none absolute inset-x-0 -top-0.5 h-1.5">
          {ticks.map((e, k) => (
            <span
              key={k}
              className={`absolute top-0 h-1.5 w-px ${e.kind === 'war' ? 'bg-rose-500/70' : 'bg-amber-400/80'}`}
              style={{ left: `${(e.year / HISTORY_YEARS) * 100}%` }}
            />
          ))}
        </div>
        <input
          type="range"
          min={0}
          max={HISTORY_YEARS}
          step={HISTORY_STEP}
          value={year}
          onChange={(e) => {
            setPlaying(false);
            // まだ計算していない年へは行けない（フェーズ 2）
            setYear(Math.min(maxYear, Number(e.target.value)));
          }}
          className="mt-1 w-full accent-amber-400"
        />
      </div>
    </div>
  );
}

/** フェーズ 2 の操作: 最新から進める・全自動・戻る / やり直す・保存・自動と手動の設定 */
function Phase2Controls({ viewYear }: { viewYear: number }) {
  const session = useWorldStore((s) => s.session)!;
  useWorldStore((s) => s.sessionRev);
  const busy = useWorldStore((s) => s.busy);
  const advance = useWorldStore((s) => s.advanceHistory);
  const restart = useWorldStore((s) => s.restartHistory);
  const stepBack = useWorldStore((s) => s.stepBack);
  const backToChoice = useWorldStore((s) => s.backToChoice);
  const autoRun = useWorldStore((s) => s.autoRun);
  const startAutoRun = useWorldStore((s) => s.startAutoRun);
  const stopAutoRun = useWorldStore((s) => s.stopAutoRun);
  const saveStatus = useWorldStore((s) => s.saveStatus);
  const setPolicy = useWorldStore((s) => s.setPolicy);
  const loadSave = useWorldStore((s) => s.loadSave);
  const [open, setOpen] = useState(false);
  const pol = session.policy;
  const latest = Math.max(0, session.year);
  const running = !!autoRun;
  const dis = !!busy || !!session.pending || session.done || running;
  const btn = 'rounded border border-slate-700 px-1.5 py-0.5 hover:bg-slate-800 disabled:opacity-40';
  const toggleTier = (t: PolityTier) => setPolicy({ tiers: pol.tiers.includes(t) ? pol.tiers.filter((x) => x !== t) : [...pol.tiers, t] });
  const lastIdx = session.choices.length - 1;
  const last = session.choices[lastIdx];
  const canBack = !busy && !running && (session.year > 0 || !!session.pending);
  const exportSave = () => {
    const blob = new Blob([JSON.stringify(session.save())], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `isekai-history-${session.phase1.params.seed}-${session.year}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const progress = autoRun ? (latest - autoRun.from) / Math.max(1, HISTORY_YEARS - autoRun.from) : 0;
  return (
    <div className="mb-1 space-y-1 text-[11px]">
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-slate-400">最新（{latest} 年）から進める:</span>
        <button type="button" disabled={dis} className={btn} onClick={() => advance({ turns: 1 })}>1 ターン</button>
        <button type="button" disabled={dis} className={btn} onClick={() => advance({ turns: 10 })}>100 年</button>
        <button type="button" disabled={dis} className={`${btn} border-amber-600/70 text-amber-200`} onClick={() => advance({ untilCard: true })}>選択が出るまで</button>
        <button type="button" disabled={dis} className={btn} onClick={() => advance({ untilYear: HISTORY_YEARS })} title="手動の分岐点（自動と手動の設定）では止まります">手動の分岐で止まりつつ 3000 年まで</button>
        {session.done && <span className="text-emerald-300">3000 年まで計算済み</span>}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-slate-400">全自動:</span>
        {running ? (
          <>
            <span className="relative h-2 w-40 overflow-hidden rounded bg-slate-800">
              <span className="absolute inset-y-0 left-0 bg-sky-500" style={{ width: `${Math.round(progress * 100)}%` }} />
            </span>
            <span className="font-mono text-sky-200">{latest} / {HISTORY_YEARS} 年</span>
            <button type="button" className={`${btn} border-rose-600 text-rose-200`} onClick={stopAutoRun}>停止</button>
            {autoRun?.stop && <span className="text-slate-400">止めています…</span>}
          </>
        ) : (
          <button
            type="button"
            disabled={!!busy || session.done}
            className={`${btn} border-sky-700 text-sky-200`}
            onClick={() => window.confirm(`すべての分岐を乱数に任せて、${latest} 年から 3000 年まで進めますか？（自動と手動の設定は変えません。途中で止められます）`) && startAutoRun()}
          >
            全分岐をランダムに任せて 3000 年まで
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-slate-400">戻る:</span>
        <button type="button" disabled={!canBack} className={btn} onClick={stepBack} title={session.pending ? 'このターンの初め（最新の年）に戻ります' : `${latest} 年のターンを取り消し、${Math.max(0, latest - HISTORY_STEP)} 年に戻ります`}>
          1 ターン戻す
        </button>
        <button
          type="button"
          disabled={!last || !!busy || running}
          className={`${btn} max-w-[22rem] truncate`}
          onClick={() => backToChoice(lastIdx)}
          title={last ? `${last.year} 年の分岐「${last.title}」に戻り、カードをもう一度出す（分岐 ${last.id}）` : '選択の履歴がありません'}
        >
          直前の選択に戻る{last ? `（${last.year} 年・${session.choices.filter((c) => c.year === last.year).length > 1 ? `同じ年の ${session.choices.filter((c) => c.year === last.year).indexOf(last) + 1} 番目・` : ''}${last.title}）` : ''}
        </button>
        <span className="ml-2 text-slate-400">やり直す（同じ大陸）:</span>
        <button type="button" disabled={!!busy || running} className={btn} onClick={() => window.confirm(`表示中の ${viewYear} 年から歴史をやり直しますか？ ${viewYear} 年以降の選択は消え、それより前の選択は残ります。`) && restart(viewYear)}>
          表示中の {viewYear} 年から
        </button>
        <button type="button" disabled={!!busy || running} className={btn} onClick={() => window.confirm('同じ大陸で、歴史を最初からやり直しますか？ これまでの選択は消えます。') && restart(0)}>最初から</button>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <SaveBadge status={saveStatus} />
        <button type="button" className={`${btn} ${saveStatus && !saveStatus.ok ? 'border-rose-500 text-rose-200' : ''}`} onClick={exportSave}>ファイルに書き出す</button>
        <LoadSaveButton className={btn} onLoad={loadSave} />
        {session.mismatch && <span className="w-full text-amber-300">注意: {session.mismatch}</span>}
        <button type="button" className={`${btn} ml-auto flex items-center gap-1`} onClick={() => setOpen(!open)}>
          <Settings2 className="h-3 w-3" /> 自動と手動の設定
        </button>
      </div>
      {open && (
        <div className="space-y-1 rounded bg-slate-900/90 p-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-slate-400">手動にする国:</span>
            {(['major', 'middle', 'minor'] as PolityTier[]).map((t) => (
              <label key={t} className="flex items-center gap-1">
                <input type="checkbox" className="accent-amber-400" checked={pol.tiers.includes(t)} onChange={() => toggleTier(t)} />
                {TIER_NAME[t]}
              </label>
            ))}
            <label className="flex items-center gap-1">
              <input type="checkbox" className="accent-amber-400" checked={pol.all} onChange={(e) => setPolicy({ all: e.target.checked })} />
              すべて手動
            </label>
            <span className="text-slate-400">
              注目国 {pol.watched.length}
              {pol.watched.length > 0 && (
                <>
                  （注目国の分岐点だけ提示）
                  <button type="button" className="ml-1 text-sky-300 hover:underline" onClick={() => setPolicy({ watched: [] })}>解除</button>
                </>
              )}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1" title="関係する国の区画が、国に属する区画全体に占める割合">
              重要度の下限 {Math.round(pol.minImportance * 100)}%
              <input type="range" min={0} max={0.2} step={0.01} value={pol.minImportance} onChange={(e) => setPolicy({ minImportance: Number(e.target.value) })} className="w-24 accent-amber-400" />
            </label>
            <label className="flex items-center gap-1" title="確率がこれ以上（またはその逆以下）のアクションは提示せずに自動で進める">
              ほぼ確実とみなす確率 {Math.round(pol.certain * 100)}%
              <input type="range" min={0.8} max={0.99} step={0.01} value={pol.certain} onChange={(e) => setPolicy({ certain: Number(e.target.value) })} className="w-24 accent-amber-400" />
            </label>
          </div>
        </div>
      )}
    </div>
  );
}

/** 自動保存の状態（失敗したら赤で、書き出しを促す） */
export function SaveBadge({ status }: { status: SaveStatus | null }) {
  if (!status) return <span className="text-slate-500">自動保存: まだ保存していない</span>;
  const t = new Date(status.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return status.ok ? (
    <span className="text-emerald-300/90" title={`${Math.round(status.bytes / 1024)} KB をこのブラウザに保存`}>
      自動保存 済み {t}（{status.year} 年・選択 {status.choices} 回、このブラウザ）
    </span>
  ) : (
    <span className="rounded bg-rose-900/60 px-1 text-rose-200">
      自動保存に失敗（{t}・{status.error}）。再読み込みすると進行が失われます。ファイルに書き出してください
    </span>
  );
}

/** 保存ファイル（JSON）を読み込むボタン（フェーズ 1 でも使う） */
export function LoadSaveButton({ className, onLoad }: { className: string; onLoad: (s: SessionSave) => void }) {
  const importSave = (f: File) => {
    f.text().then((t) => {
      try {
        const save = parseSave(JSON.parse(t));
        if (!save) throw new Error('形式が違います');
        onLoad(save);
      } catch (e) {
        window.alert(`保存ファイルを読み込めませんでした: ${(e as Error).message}`);
      }
    });
  };
  return (
    <label className={`${className} cursor-pointer`}>
      ファイルから読み込む
      <input type="file" accept="application/json" className="hidden" onChange={(e) => { if (e.target.files?.[0]) importSave(e.target.files[0]); e.target.value = ''; }} />
    </label>
  );
}
