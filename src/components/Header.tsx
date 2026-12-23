import { useMemo } from 'react';
import { CloudSun, Compass, Droplets, Flag, Globe, Layers, Map as MapIcon, Scroll, Sparkles, WavesHorizontal, type LucideIcon } from 'lucide-react';
import { loadSessionSave, useWorldStore } from '../store/useWorldStore';
import { ScrollRow } from './ui';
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
  { id: 'atlas', label: '地勢', icon: MapIcon, phase: null },
  { id: 'tectonic', label: 'プレート', icon: Layers, phase: null },
  { id: 'climate', label: '気候', icon: CloudSun, phase: null },
  { id: 'hydrology', label: '水文', icon: Droplets, phase: null },
  { id: 'currents', label: '海流', icon: WavesHorizontal, phase: null },
  { id: 'arcane', label: 'マナ', icon: Sparkles, phase: null },
  { id: 'political', label: '国家', icon: Flag, phase: null },
];

/** 上の細い帯: 題・フェーズ（惑星 → 歴史）・地図の種類。世界をつくる操作と歴史を進める操作は下のバーに置く */
export function Header() {
  const world = useWorldStore((s) => s.world);
  const layer = useWorldStore((s) => s.layer);
  const busy = useWorldStore((s) => s.busy);
  const setLayer = useWorldStore((s) => s.setLayer);
  const phase = useWorldStore((s) => s.phase);
  const saveStatus = useWorldStore((s) => s.saveStatus);
  // この大陸の保存した歴史（フェーズ 1 から再開の導線を出す）。進めるたびに保存が変わるので saveStatus でも読み直す
  const saved = useMemo(() => (world ? loadSessionSave(world) : null), [world, phase, saveStatus]);
  const startPhase2 = useWorldStore((s) => s.startPhase2);
  const backToPhase1 = useWorldStore((s) => s.backToPhase1);
  // 狭い幅（390px 等）でも折り返さない: 文字は 1 行に保ち、余白を詰める
  const step = (on: boolean) => `flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-1 transition-colors sm:px-3 ${on ? 'bg-sky-600 font-bold text-white' : 'text-slate-300 hover:bg-slate-800'}`;

  return (
    <header className="paper relative z-30 flex h-12 shrink-0 items-center gap-2 border-b border-slate-700 px-2 text-slate-200 sm:gap-4 sm:px-4">
      {/* 狭い幅では題字を羅針盤の印だけにして、フェーズの切り替えと重ならないようにする */}
      <div className="flex shrink-0 items-center gap-2" title="Isekai World Map">
        <Compass className="h-5 w-5 text-sky-400" aria-label="Isekai World Map" />
        <span className="font-engrave hidden whitespace-nowrap text-base font-semibold text-slate-100 sm:inline">Isekai World Map</span>
        <span className="hidden whitespace-nowrap text-[10px] text-slate-500 lg:inline">地球物理と因果でつくる架空の世界</span>
      </div>

      <div className="flex shrink-0 items-center gap-1 rounded-full border border-slate-700 bg-slate-950/60 p-0.5 text-[11px]" title="フェーズ 1 で惑星と大陸図を決め、フェーズ 2 ではその大陸図を固定して歴史だけを作ります">
        <button
          type="button"
          disabled={!!busy || phase === 1}
          onClick={() => {
            if (window.confirm('フェーズ 1（惑星づくり）に戻りますか？ 歴史の進行はこの大陸の保存データとして残ります。大陸図を変えると、別の大陸として扱われます。')) backToPhase1();
          }}
          className={step(phase === 1)}
          aria-current={phase === 1 ? 'step' : undefined}
        >
          <Globe className="h-3.5 w-3.5" /> 1 惑星
        </button>
        <span className="text-slate-500">›</span>
        <button
          type="button"
          disabled={!world || !!busy || phase === 2}
          onClick={() => startPhase2(true)}
          title={saved ? `この大陸の保存した歴史（${saved.year} 年・選択 ${saved.choices.length} 回）から再開します` : 'この大陸で歴史を始めます'}
          className={step(phase === 2)}
          aria-current={phase === 2 ? 'step' : undefined}
        >
          <Scroll className="h-3.5 w-3.5" /> 2 歴史
          {phase === 1 && saved && <span className="hidden sm:inline">（続き {saved.year} 年から）</span>}
        </button>
      </div>

      <ScrollRow label="地図の種類" active={layer} className="ml-auto rounded-full border border-slate-700 bg-slate-950/60">
        {LAYERS.map((l) => {
          const Icon = l.icon;
          const active = layer === l.id;
          return (
            <button
              key={l.id}
              onClick={() => setLayer(l.id)}
              title={l.label}
              aria-pressed={active}
              className={`flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-xs transition-colors sm:px-2.5 ${active ? 'bg-sky-600 font-bold text-white' : 'text-slate-300 hover:bg-slate-800'}`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">{l.label}</span>
            </button>
          );
        })}
      </ScrollRow>
    </header>
  );
}
