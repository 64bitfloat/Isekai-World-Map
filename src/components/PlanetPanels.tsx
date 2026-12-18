import type { ReactNode } from 'react';
import { useWorldStore } from '../store/useWorldStore';
import { DEFAULT_DRIFT_MYR, DRIFT_MYR_RANGE, type WorldParams } from '../types/world';
import { fmtPct } from './format';
import { KOPPEN_INFO } from '../engine/climate';
import { getGrid } from '../engine/sphere';
import { Koppen, type World } from '../types/world';
import { useEffect, useMemo, useRef } from 'react';
import { SectionTitle } from './ui';
import { MOUNTAIN_M, terrainStats } from '../engine/terrainStats';

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  note?: ReactNode;
  disabled?: boolean;
  onChange: (v: number) => void;
  onCommit?: () => void;
}

function Slider({ label, value, min, max, step, display, note, disabled, onChange, onCommit }: SliderProps) {
  return (
    <div className={`space-y-1 ${disabled ? 'opacity-50' : ''}`}>
      <div className="flex items-baseline justify-between text-xs">
        <span className="text-slate-300">{label}</span>
        <span className="font-mono font-bold text-sky-300">{display}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={onCommit}
        onKeyUp={onCommit}
        className="w-full"
      />
      {note && <p className="text-[10px] leading-snug text-slate-500">{note}</p>}
    </div>
  );
}

function Bar({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="flex items-center gap-2 text-[11px]">
      <span className="w-20 shrink-0 text-slate-400">{label}</span>
      <div className="h-2 flex-1 overflow-hidden rounded bg-slate-800">
        <div className={`h-full ${color}`} style={{ width: `${Math.min(100, value * 100)}%` }} />
      </div>
      <span className="w-12 text-right font-mono text-slate-300">{fmtPct(value)}</span>
    </div>
  );
}

/** 惑星パラメータ（設定タブ）。フェーズ 2 では固定 */
export function PlanetParams() {
  const params = useWorldStore((s) => s.params);
  const world = useWorldStore((s) => s.world);
  const busy = useWorldStore((s) => s.busy);
  const setParams = useWorldStore((s) => s.setParams);
  const recalibrate = useWorldStore((s) => s.recalibrate);
  const generate = useWorldStore((s) => s.generate);
  // フェーズ 2 では惑星パラメータと大陸図を固定する（変えられるのは文化だけ）
  const locked = useWorldStore((s) => s.phase === 2);

  const set = (k: keyof WorldParams) => (v: number) => setParams({ [k]: v } as Partial<WorldParams>);
  const commitIfChanged = (k: keyof WorldParams, fn: () => void) => () => {
    if (world && world.params[k] !== params[k]) fn();
  };

  return (
    <section className="space-y-4">
        <SectionTitle>惑星パラメータ</SectionTitle>
        {locked && <p className="rounded bg-amber-900/30 px-2 py-1 text-[11px] text-amber-200">フェーズ 2（歴史）中は惑星と大陸図を固定しています。変えるにはフェーズ 1 に戻ってください。</p>}
        <Slider
          label="海面水準（海洋面積）"
          value={params.oceanFraction}
          min={0.55}
          max={0.85}
          step={0.01}
          display={fmtPct(params.oceanFraction, 0)}
          note="h_sea を二分探索で自動較正"
          disabled={!!busy || locked}
          onChange={set('oceanFraction')}
          onCommit={commitIfChanged('oceanFraction', recalibrate)}
        />
        <Slider
          label="全球平均気温"
          value={params.globalTemperature}
          min={0}
          max={30}
          step={0.5}
          display={`${params.globalTemperature.toFixed(1)} °C`}
          note={world ? `氷床緯度 ≈ ${world.iceLatitude.toFixed(0)}°（気候・河川も再計算）` : undefined}
          disabled={!!busy || locked}
          onChange={set('globalTemperature')}
          onCommit={commitIfChanged('globalTemperature', recalibrate)}
        />
        <Slider
          label="大気水分量"
          value={params.moisture}
          min={0.3}
          max={2}
          step={0.05}
          display={`× ${params.moisture.toFixed(2)}`}
          note="全球平均降水量 = 1,000 mm × 倍率（気候・河川を再計算）"
          disabled={!!busy || locked}
          onChange={set('moisture')}
          onCommit={commitIfChanged('moisture', recalibrate)}
        />
        <Slider
          label="マナ噴出量"
          value={params.manaOutput}
          min={0}
          max={2}
          step={0.05}
          display={`× ${params.manaOutput.toFixed(2)}`}
          note="惑星内部からのマナ湧出量（マナ場・魔物・地域性を再計算）"
          disabled={!!busy || locked}
          onChange={set('manaOutput')}
          onCommit={commitIfChanged('manaOutput', recalibrate)}
        />
        <Slider
          label="主要プレート数"
          value={params.plateCount}
          min={5}
          max={14}
          step={1}
          display={`${params.plateCount} 枚 + 小 2〜3`}
          note="変更すると同じシードで再生成"
          disabled={!!busy || locked}
          onChange={set('plateCount')}
          onCommit={commitIfChanged('plateCount', () => generate())}
        />
        {(params.terrainVersion ?? 1) === 3 && (
          <Slider
            label="超大陸の分裂からの時間"
            value={params.driftMyr ?? DEFAULT_DRIFT_MYR}
            min={DRIFT_MYR_RANGE[0]}
            max={DRIFT_MYR_RANGE[1]}
            step={10}
            display={`${((params.driftMyr ?? DEFAULT_DRIFT_MYR) / 100).toFixed(1)} 億年`}
            note="短いほど大陸がまとまり、長いほど散らばる（同じシードで再生成。分散の具合はシードの引き直しでも変わる）"
            disabled={!!busy || locked}
            onChange={set('driftMyr')}
            onCommit={commitIfChanged('driftMyr', () => generate())}
          />
        )}
      </section>
  );
}

/** 惑星の統計（統計タブ）: 標高分布・気候区分・水文 */
export function PlanetStats() {
  const world = useWorldStore((s) => s.world);
  if (!world) return null;
  return (
    <>
        <section className="space-y-2">
          <SectionTitle>ヒュプソメトリー</SectionTitle>
          <Bar label="陸地比率" value={world.stats.landFraction} color="bg-emerald-500" />
          <div className="pt-1 text-[10px] text-slate-500">陸地の標高分布</div>
          <Bar label="0–200 m" value={world.stats.lowland} color="bg-lime-500" />
          <Bar label="200–500 m" value={world.stats.hills} color="bg-yellow-500" />
          <Bar label="500–1500 m" value={world.stats.uplands} color="bg-orange-500" />
          <Bar label="1500 m 以上" value={world.stats.highlands} color="bg-rose-500" />
          <div className="grid grid-cols-2 gap-1 pt-2 font-mono text-[11px] text-slate-400">
            <span>最高峰</span>
            <span className="text-right text-slate-200">{Math.round(world.stats.maxElevation).toLocaleString()} m</span>
            <span>最深部</span>
            <span className="text-right text-slate-200">{Math.round(world.stats.minElevation).toLocaleString()} m</span>
            <span>h_sea</span>
            <span className="text-right text-slate-200">{world.seaLevel.toFixed(4)}</span>
            <span>プレート</span>
            <span className="text-right text-slate-200">
              {world.plates.filter((p) => !p.isMinor).length} + {world.plates.filter((p) => p.isMinor).length}
            </span>
          </div>
        </section>
      <TerrainBias world={world} />
      {world.paleo && <SupercontinentHistory world={world} />}
      <ClimateStats world={world} />
    </>
  );
}

/** 山がどこにあるか: 海岸からの距離ごとの平均標高と山地の割合（地形モデルの比較用） */
function TerrainBias({ world }: { world: World }) {
  const t = useMemo(() => terrainStats(world), [world]);
  const maxE = Math.max(1, ...t.bins.map((b) => b.meanElevation));
  const km = (v: number) => (Number.isFinite(v) ? v.toLocaleString() : '');
  return (
    <section className="space-y-2">
      <SectionTitle>山の配置</SectionTitle>
      <div className="text-[10px] text-slate-500">海岸からの距離ごとの平均標高（棒）と、標高 {MOUNTAIN_M.toLocaleString()} m 以上の山地の割合</div>
      {t.bins.map((b) => (
        <div key={b.from} className="flex items-center gap-2 text-[11px]">
          <span className="w-20 shrink-0 text-slate-400">{Number.isFinite(b.to) ? `${km(b.from)}–${km(b.to)}` : `${km(b.from)}+`} km</span>
          <div className="h-2 flex-1 overflow-hidden rounded bg-slate-800">
            <div className="h-full bg-amber-600" style={{ width: `${(b.meanElevation / maxE) * 100}%` }} />
          </div>
          <span className="w-12 text-right font-mono text-slate-300">{Math.round(b.meanElevation)} m</span>
          <span className="w-9 text-right font-mono text-slate-400">{fmtPct(b.mountainShare)}</span>
        </div>
      ))}
      <div className="grid grid-cols-2 gap-1 pt-1 font-mono text-[11px] text-slate-400">
        <span>海岸 400 km 内の山地</span>
        <span className="text-right text-slate-200">{fmtPct(t.mountainsNearCoast)}</span>
        <span>内陸 / 海岸の標高</span>
        <span className="text-right text-slate-200">{t.interiorToCoastRatio.toFixed(2)}</span>
        <span>複数プレートの大陸</span>
        <span className="text-right text-slate-200">{fmtPct(t.multiPlateContinents)}（{t.continents}）</span>
        <span>地形の版</span>
        <span className="text-right text-slate-200">{TERRAIN_VERSION_LABEL[world.params.terrainVersion ?? 1]}</span>
      </div>
    </section>
  );
}

export const TERRAIN_VERSION_LABEL: Record<number, string> = { 1: '旧（プレート）', 2: '大陸核（既定）', 3: '超大陸の分裂（試験）' };

/** 地形モデル 3: 超大陸 → 分裂の途中 → 現在の大陸地殻（同じ剛体回転を途中の時間で止めたもの。プレビューのみ） */
function SupercontinentHistory({ world }: { world: World }) {
  const paleo = world.paleo!;
  const m = paleo.metrics;
  return (
    <section className="space-y-1.5">
      <SectionTitle>超大陸からの分裂</SectionTitle>
      <div className="grid grid-cols-3 gap-1">
        {paleo.snapshots.map((s) => (
          <figure key={s.t} className="space-y-0.5">
            <LandMask land={s.land} />
            <figcaption className="text-center font-mono text-[10px] text-slate-400">{s.t === 0 ? '超大陸' : s.t === 1 ? '現在' : '分裂の途中'}（{s.myr === 0 ? '開始' : `${(s.myr / 100).toFixed(1)} 億年後`}）</figcaption>
          </figure>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-1 font-mono text-[11px] text-slate-400">
        <span>大陸地殻の割合</span>
        <span className="text-right text-slate-200">{fmtPct(m.crustShare)}</span>
        <span>高緯度（60° 超）の大陸</span>
        <span className="text-right text-slate-200">{fmtPct(m.polarShare)}</span>
        <span>大きな陸塊 / 最大の割合</span>
        <span className="text-right text-slate-200">{m.masses} / {fmtPct(m.largestShare)}</span>
        <span>判定（試行）</span>
        <span className="text-right text-slate-200">{m.passed ? '合格' : '最良を採用'}（{paleo.attempt + 1} 回目）</span>
        <span>真の極移動（地球全体の回転）</span>
        <span className="text-right text-slate-200">{paleo.polarWanderDeg ? `${paleo.polarWanderDeg}°` : 'なし'}</span>
      </div>
      <p className="text-[10px] leading-snug text-slate-500">
        プレートの運動はマントル対流から計算しておらず、与えた初期条件（超大陸の中心から外向き＋ばらつき）の一定の剛体回転です。裂ける位置は初期のプレート境界が前提です。
      </p>
    </section>
  );
}

function LandMask({ land }: { land: Uint8Array }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const g = getGrid();
  useEffect(() => {
    const cv = ref.current;
    const ctx = cv?.getContext('2d');
    if (!cv || !ctx) return;
    const img = ctx.createImageData(g.W, g.H);
    for (let i = 0; i < g.N; i++) {
      const o = i * 4;
      const l = land[i] === 1;
      img.data[o] = l ? 196 : 30;
      img.data[o + 1] = l ? 170 : 58;
      img.data[o + 2] = l ? 120 : 92;
      img.data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, [land, g]);
  return <canvas ref={ref} width={g.W} height={g.H} className="h-auto w-full rounded" />;
}

function ClimateStats({ world }: { world: World }) {
  const shares = useMemo(() => {
    const g = getGrid();
    const acc = new Array(11).fill(0);
    let land = 0;
    for (let i = 0; i < g.N; i++) {
      if (world.elevation[i] < 0) continue;
      land += g.area[i];
      acc[world.climate.koppen[i]] += g.area[i];
    }
    return acc.map((v) => v / (land || 1));
  }, [world]);
  const hyd = world.hydrology;
  return (
    <section className="space-y-1.5">
      <SectionTitle>気候区分（陸地比）</SectionTitle>
      {Object.values(Koppen)
        .filter((k) => k !== Koppen.Ocean)
        .map((k) => (
          <div key={k} className="flex items-center gap-2 text-[11px]">
            <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: `rgb(${KOPPEN_INFO[k].color.join(',')})` }} />
            <span className="flex-1 truncate text-slate-400">{KOPPEN_INFO[k].name}</span>
            <span className="font-mono text-slate-300">{fmtPct(shares[k])}</span>
          </div>
        ))}
      <div className="pt-3"><SectionTitle>水文</SectionTitle></div>
      <div className="grid grid-cols-2 gap-1 font-mono text-[11px] text-slate-400">
        <span>大河川水系</span>
        <span className="text-right text-slate-200">{hyd.systems.length}</span>
        <span>河川区間</span>
        <span className="text-right text-slate-200">{hyd.rivers.length}</span>
        <span>描画閾値</span>
        <span className="text-right text-slate-200">{Math.round(hyd.riverThreshold).toLocaleString()} m³/s</span>
        <span>最大流量</span>
        <span className="text-right text-slate-200">{Math.round(hyd.maxFlux).toLocaleString()} m³/s</span>
      </div>
    </section>
  );
}
