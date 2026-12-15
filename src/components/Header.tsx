import { useEffect, useMemo, useState } from 'react';
import {
  CloudSun,
  Dices,
  RotateCcw,
  Droplets,
  Flag,
  Globe,
  Hourglass,
  Layers,
  Scroll,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { loadSessionSave, useWorldStore } from '../store/useWorldStore';
import type { LayerId } from '../renderer/mapRenderer';

interface LayerDef {
  id: LayerId;
  label: string;
  icon: LucideIcon;
  /** 未実装フェーズ（null = 利用可） */
  phase: number | null;
}

export const LAYERS: LayerDef[] = [
  { id: 'parchment', label: '古地図', icon: Scroll, phase: null },
  { id: 'atlas', label: 'Atlas', icon: Globe, phase: null },
  { id: 'tectonic', label: 'Tectonic', icon: Layers, phase: null },
  { id: 'climate', label: 'Climate', icon: CloudSun, phase: null },
  { id: 'hydrology', label: 'Hydrology', icon: Droplets, phase: null },
  { id: 'arcane', label: 'マナ', icon: Sparkles, phase: null },
  { id: 'political', label: '国家', icon: Flag, phase: null },
];

const SYLLABLES = ['ar', 'vel', 'thor', 'ka', 'ri', 'mon', 'sel', 'dra', 'nai', 'gal', 'os', 'lun', 'ze', 'qua', 'fen'];

function randomSeed(): string {
  const n = 2 + Math.floor(Math.random() * 2);
  let s = '';
  for (let i = 0; i < n; i++) s += SYLLABLES[Math.floor(Math.random() * SYLLABLES.length)];
  return `${s}-${Math.floor(Math.random() * 1000)}`;
}

export function Header() {
  const seed = useWorldStore((s) => s.params.seed);
  const world = useWorldStore((s) => s.world);
  const layer = useWorldStore((s) => s.layer);
  const busy = useWorldStore((s) => s.busy);
  const generate = useWorldStore((s) => s.generate);
  const deepTime = useWorldStore((s) => s.deepTime);
  const setLayer = useWorldStore((s) => s.setLayer);
  const phase = useWorldStore((s) => s.phase);
  const saveStatus = useWorldStore((s) => s.saveStatus);
  // この大陸の保存した歴史（フェーズ 1 から再開の導線を出す）。進めるたびに保存が変わるので saveStatus でも読み直す
  const saved = useMemo(() => (world ? loadSessionSave(world) : null), [world, phase, saveStatus]);
  const startPhase2 = useWorldStore((s) => s.startPhase2);
  const backToPhase1 = useWorldStore((s) => s.backToPhase1);
  const [seedText, setSeedText] = useState(seed);

  useEffect(() => setSeedText(seed), [seed]);

  return (
    <header className="flex h-14 shrink-0 items-center gap-4 border-b border-slate-800 bg-slate-900/95 px-4 text-slate-200">
      <div className="flex items-center gap-2 pr-2">
        <Globe className="h-5 w-5 text-sky-400" />
        <span className="whitespace-nowrap text-sm font-semibold tracking-wide">Isekai World Map</span>
      </div>

      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          generate(seedText.trim() || randomSeed());
        }}
      >
        <label className="text-xs text-slate-400" htmlFor="seed">
          Seed
        </label>
        <input
          id="seed"
          value={seedText}
          onChange={(e) => setSeedText(e.target.value)}
          className="w-36 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-100 outline-none focus:border-sky-500"
        />
        <button
          type="submit"
          title="このシードの世界を再生成（同じシードなら必ず同じ世界になります）"
          className="rounded border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800"
          disabled={!!busy || phase === 2}
        >
          <RotateCcw className="h-4 w-4" />
        </button>
        <button
          type="button"
          title="ランダムなシードで新しい世界を作る"
          onClick={() => {
            const s = randomSeed();
            setSeedText(s);
            generate(s);
          }}
          disabled={!!busy || phase === 2}
          className="flex items-center gap-1.5 whitespace-nowrap rounded bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
        >
          <Dices className="h-4 w-4" />
          New World
        </button>
      </form>

      <button
        onClick={deepTime}
        disabled={!world || !!busy || phase === 2}
        title="全プレートをオイラー極まわりに 5,000万年分 剛体回転させる"
        className="flex items-center gap-1.5 whitespace-nowrap rounded border border-amber-700/70 bg-amber-900/30 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-800/40 disabled:opacity-50"
      >
        <Hourglass className="h-4 w-4" />
        +5,000万年
        <span className="ml-1 font-mono text-[11px] text-amber-300/80">
          {world ? `${world.ageMyr} Myr` : ''}
        </span>
      </button>

      <div className="flex items-center gap-1 text-[11px]" title="フェーズ 1 で惑星と大陸図を決め、フェーズ 2 ではその大陸図を固定して歴史だけを作ります">
        <button
          type="button"
          disabled={!!busy || phase === 1}
          onClick={() => {
            if (window.confirm('フェーズ 1（惑星づくり）に戻りますか？ 歴史の進行はこの大陸の保存データとして残ります。大陸図を変えると、別の大陸として扱われます。')) backToPhase1();
          }}
          className={`rounded px-2 py-1 ${phase === 1 ? 'bg-sky-700 text-white' : 'border border-slate-700 text-slate-300 hover:bg-slate-800'}`}
        >
          1 惑星
        </button>
        <span className="text-slate-500">→</span>
        <button
          type="button"
          disabled={!world || !!busy || phase === 2}
          onClick={() => startPhase2(true)}
          title={saved ? `この大陸の保存した歴史（${saved.year} 年・選択 ${saved.choices.length} 回）から再開します` : 'この大陸で歴史を始めます'}
          className={`rounded px-2 py-1 ${phase === 2 ? 'bg-amber-600 text-slate-950' : 'border border-amber-700/70 text-amber-200 hover:bg-amber-900/40'}`}
        >
          2 歴史{phase === 1 && saved ? `（続き ${saved.year} 年から再開）` : ''}
        </button>
      </div>

      <nav className="ml-auto flex items-center gap-1" aria-label="レイヤー">
        {LAYERS.map((l) => {
          const Icon = l.icon;
          const active = layer === l.id;
          const disabled = l.phase !== null;
          return (
            <button
              key={l.id}
              disabled={disabled}
              onClick={() => setLayer(l.id)}
              title={disabled ? `Phase ${l.phase} で実装予定` : l.label}
              className={`flex items-center gap-1 rounded px-2 py-1.5 text-xs transition-colors ${
                active
                  ? 'bg-sky-600 text-white'
                  : disabled
                    ? 'cursor-not-allowed text-slate-600'
                    : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span className="hidden xl:inline">{l.label}</span>
            </button>
          );
        })}
      </nav>
    </header>
  );
}
