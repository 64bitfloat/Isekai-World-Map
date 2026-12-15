// 歴史の年表バー（政治レイヤー）: 年の移動・再生、出来事の目盛り
import { useEffect, useMemo, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { useWorldStore } from '../store/useWorldStore';
import { HISTORY_STEP, HISTORY_YEARS, politiesAt } from '../engine/history';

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

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      const y = useWorldStore.getState().year;
      if (y >= HISTORY_YEARS) {
        setPlaying(false);
        return;
      }
      setYear(Math.min(HISTORY_YEARS, y + HISTORY_STEP * 2));
    }, 120);
    return () => clearInterval(id);
  }, [playing, setYear]);

  const ticks = useMemo(
    () => (history ? history.events.filter((e) => e.kind === 'war' || e.kind === 'secession' || e.kind === 'fall' || e.kind === 'annex') : []),
    [history],
  );
  if (!history) return null;
  const states = politiesAt(history, year).length;

  return (
    <div className="absolute bottom-10 left-1/2 w-[min(680px,82%)] -translate-x-1/2 rounded-lg bg-slate-950/85 px-3 py-2 text-slate-200 shadow-lg">
      <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1 whitespace-nowrap text-xs">
        <button
          type="button"
          onClick={() => {
            if (!playing && year >= HISTORY_YEARS) setYear(0);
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
        <span className="text-slate-400">国家 {states}</span>
      </div>
      <div className="relative">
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
            setYear(Number(e.target.value));
          }}
          className="mt-1 w-full accent-amber-400"
        />
      </div>
    </div>
  );
}
