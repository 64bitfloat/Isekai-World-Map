// 歴史の年表バー（政治レイヤー）: 年の移動・再生、出来事の目盛り
import { useEffect, useMemo, useState } from 'react';
import { Pause, Play, Settings2 } from 'lucide-react';
import { useWorldStore } from '../store/useWorldStore';
import { HISTORY_STEP, HISTORY_YEARS, politiesAt } from '../engine/history';
import { BLANK_INFO, blankCounts, polityTiers, TIER_NAME, type BlankKind, type PolityTier } from '../engine/mapStatus';
import type { SessionSave } from '../engine/historySession';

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
    <div className="absolute bottom-10 left-1/2 w-[min(680px,82%)] -translate-x-1/2 rounded-lg bg-slate-950/85 px-3 py-2 text-slate-200 shadow-lg">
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
        <span className="font-mono text-sm text-amber-200">農耕暦 {year} 年</span>
        <span className="text-slate-400">{eraName(year)}</span>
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
      {mode === 'nation' && blank && (
        <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-slate-400">
          <span>国に属さない土地:</span>
          {(['stateless', 'pending', 'forager', 'empty'] as BlankKind[]).map((k) => (
            <span key={k} className="flex items-center gap-1" title={BLANK_INFO[k].note}>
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
              {BLANK_INFO[k].name} {blank[k].provinces}州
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

/** フェーズ 2 の操作: 進める・自動と手動・やり直し・保存 */
function Phase2Controls({ viewYear }: { viewYear: number }) {
  const session = useWorldStore((s) => s.session)!;
  useWorldStore((s) => s.sessionRev);
  const busy = useWorldStore((s) => s.busy);
  const last = useWorldStore((s) => s.lastAdvance);
  const advance = useWorldStore((s) => s.advanceHistory);
  const restart = useWorldStore((s) => s.restartHistory);
  const setPolicy = useWorldStore((s) => s.setPolicy);
  const loadSave = useWorldStore((s) => s.loadSave);
  const [open, setOpen] = useState(false);
  const pol = session.policy;
  const dis = !!busy || !!session.pending || session.done;
  const btn = 'rounded border border-slate-700 px-1.5 py-0.5 hover:bg-slate-800 disabled:opacity-40';
  const toggleTier = (t: PolityTier) => setPolicy({ tiers: pol.tiers.includes(t) ? pol.tiers.filter((x) => x !== t) : [...pol.tiers, t] });
  const exportSave = () => {
    const blob = new Blob([JSON.stringify(session.save())], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `isekai-history-${session.phase1.params.seed}-${session.year}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const importSave = (f: File) => {
    f.text().then((t) => {
      try {
        const save = JSON.parse(t) as SessionSave;
        if (save.version !== 1 || !save.phase1) throw new Error('形式が違います');
        loadSave(save);
      } catch (e) {
        window.alert(`保存ファイルを読み込めませんでした: ${(e as Error).message}`);
      }
    });
  };
  return (
    <div className="mb-1 space-y-1 text-[11px]">
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-slate-400">進める:</span>
        <button type="button" disabled={dis} className={btn} onClick={() => advance({ turns: 1 })}>1 ターン</button>
        <button type="button" disabled={dis} className={btn} onClick={() => advance({ turns: 10 })}>100 年</button>
        <button type="button" disabled={dis} className={`${btn} border-amber-600/70 text-amber-200`} onClick={() => advance({ untilCard: true })}>選択が出るまで</button>
        <button type="button" disabled={dis} className={btn} onClick={() => advance({ untilYear: HISTORY_YEARS })} title="手動の分岐点では止まります">3000 年まで</button>
        <span className="text-slate-500">
          計算済み {Math.max(0, session.year)} 年{session.done ? '（完了）' : ''}
          {last === 'card' && session.pending ? ' ・ 分岐点で停止中' : ''}
          {session.choices.length ? ` ・ 選択 ${session.choices.length} 回` : ''}
        </span>
        <button type="button" className={`${btn} ml-auto flex items-center gap-1`} onClick={() => setOpen(!open)}>
          <Settings2 className="h-3 w-3" /> 自動と手動・保存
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
            <label className="flex items-center gap-1" title="関係する国の州が、国に属する州全体に占める割合">
              重要度の下限 {Math.round(pol.minImportance * 100)}%
              <input type="range" min={0} max={0.2} step={0.01} value={pol.minImportance} onChange={(e) => setPolicy({ minImportance: Number(e.target.value) })} className="w-24 accent-amber-400" />
            </label>
            <label className="flex items-center gap-1" title="確率がこれ以上（またはその逆以下）のアクションは提示せずに自動で進める">
              ほぼ確実とみなす確率 {Math.round(pol.certain * 100)}%
              <input type="range" min={0.8} max={0.99} step={0.01} value={pol.certain} onChange={(e) => setPolicy({ certain: Number(e.target.value) })} className="w-24 accent-amber-400" />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-slate-400">やり直す（同じ大陸）:</span>
            <button type="button" disabled={!!busy} className={btn} onClick={() => window.confirm(`${viewYear} 年から歴史をやり直しますか？ それより前の選択は残ります。`) && restart(viewYear)}>表示中の {viewYear} 年から</button>
            <button type="button" disabled={!!busy} className={btn} onClick={() => window.confirm('同じ大陸で、歴史を最初からやり直しますか？ これまでの選択は消えます。') && restart(0)}>最初から</button>
            <span className="ml-2 text-slate-400">保存（進行はこのブラウザに自動保存）:</span>
            <button type="button" className={btn} onClick={exportSave}>ファイルに書き出す</button>
            <label className={`${btn} cursor-pointer`}>
              ファイルから読み込む
              <input type="file" accept="application/json" className="hidden" onChange={(e) => e.target.files?.[0] && importSave(e.target.files[0])} />
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
