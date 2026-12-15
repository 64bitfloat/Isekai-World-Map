import { useEffect, useState, type ReactNode } from 'react';
import { NationTab } from './NationTab';
import { Flag, Landmark, MapPin } from 'lucide-react';
import { useWorldStore } from '../store/useWorldStore';
import { getGrid } from '../engine/sphere';
import { plateSpeedCmPerYear, plateVelocity } from '../engine/plates';
import { BoundaryType } from '../types/world';
import { KOPPEN_INFO } from '../engine/climate';
import { explainCell, type Effect } from '../engine/explain';
import { fmtElevation, fmtLat, fmtLon, terrainClass } from './format';

type Tab = 'point' | 'nation' | 'landmark';

const BOUNDARY_LABEL: Record<number, string> = {
  [BoundaryType.None]: '—',
  [BoundaryType.Divergent]: '発散境界（海嶺・地溝帯）',
  [BoundaryType.Convergent]: '収束境界（海溝・弧状列島・褶曲山脈）',
  [BoundaryType.Transform]: 'トランスフォーム断層',
};

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex justify-between gap-3 border-b border-slate-800/70 py-1 text-xs">
      <span className="text-slate-400">{k}</span>
      <span className="text-right font-mono text-slate-200">{v}</span>
    </div>
  );
}

function PointTab() {
  const world = useWorldStore((s) => s.world);
  const sel = useWorldStore((s) => s.selected);
  if (!world || !sel) {
    return <p className="text-xs leading-relaxed text-slate-500">地図をクリックすると、その地点の物理データを表示します。</p>;
  }
  const grid = getGrid();
  const i = sel.gy * grid.W + sel.gx;
  const plate = world.plates[world.plateId[i]];
  const e = world.elevation[i];
  const [vx, vy, vz] = plateVelocity(plate, grid.vx[i], grid.vy[i], grid.vz[i]);
  const lat = grid.rowLat[sel.gy];
  const lon = grid.colLon[sel.gx];
  const east = -Math.sin(lon) * vx + Math.cos(lon) * vy;
  const north = -Math.sin(lat) * Math.cos(lon) * vx - Math.sin(lat) * Math.sin(lon) * vy + Math.cos(lat) * vz;
  const bearing = ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360;
  const b = world.boundary;
  const src = b.nearest[i];
  const bType = src >= 0 ? b.type[src] : BoundaryType.None;

  return (
    <div className="space-y-4">
      <div>
        <h3 className="mb-1 text-xs font-semibold text-slate-300">地点</h3>
        <Row k="緯度 / 経度" v={`${fmtLat(grid.latDeg(i))} ${fmtLon(grid.lonDeg(i))}`} />
        <Row k="グリッド" v={`(${sel.gx}, ${sel.gy})`} />
        <Row k="標高" v={fmtElevation(e)} />
        <Row k="地形区分" v={terrainClass(e)} />
        <Row k="氷床厚" v={`${Math.round(world.ice[i])} m`} />
        <Row k="大陸地殻率" v={world.crust[i].toFixed(2)} />
      </div>
      <div>
        <h3 className="mb-1 text-xs font-semibold text-slate-300">プレート</h3>
        <Row
          k="ID"
          v={
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: `rgb(${plate.color.join(',')})` }} />#
              {plate.id}
              {plate.isMinor ? '（小）' : ''}
            </span>
          }
        />
        <Row k="種別" v={plate.isOceanic ? '海洋プレート' : '大陸プレート'} />
        <Row k="密度" v={`${plate.density.toFixed(2)} g/cm³`} />
        <Row k="移動速度" v={`${plateSpeedCmPerYear(plate, grid.vx[i], grid.vy[i], grid.vz[i]).toFixed(1)} cm/yr`} />
        <Row k="移動方位" v={`${bearing.toFixed(0)}°`} />
        <Row k="面積比" v={`${(plate.area * 100).toFixed(1)}%`} />
      </div>
      <div>
        <h3 className="mb-1 text-xs font-semibold text-slate-300">最寄りのプレート境界</h3>
        <Row k="種別" v={BOUNDARY_LABEL[bType]} />
        <Row k="距離" v={`${Math.round(b.distanceKm[i]).toLocaleString()} km`} />
        {src >= 0 && <Row k="相対収束速度" v={b.convergence[src].toFixed(2)} />}
        {src >= 0 && b.otherPlate[src] >= 0 && <Row k="相手プレート" v={`#${b.otherPlate[src]}`} />}
      </div>
      <ClimateSection i={i} />
      <ExplainSection i={i} />
      <div className="rounded border border-dashed border-slate-700 p-3 text-[11px] leading-relaxed text-slate-500">
        AI 対話（BYOK: OpenAI / Anthropic / Gemini）は Phase 4 で実装予定です。ここに表示している物理数値がシステムプロンプトに自動注入されます。
      </div>
    </div>
  );
}

function Placeholder({ phase, text }: { phase: number; text: string }) {
  return (
    <div className="rounded border border-dashed border-slate-700 p-3 text-[11px] leading-relaxed text-slate-500">
      Phase {phase} で実装予定: {text}
    </div>
  );
}

export function RightSidebar() {
  const [tab, setTab] = useState<Tab>('point');
  const polity = useWorldStore((s) => s.polity);
  useEffect(() => {
    if (polity !== null) setTab('nation');
  }, [polity]);
  const tabs: { id: Tab; label: string; icon: typeof MapPin }[] = [
    { id: 'point', label: '地点 & AI対話', icon: MapPin },
    { id: 'nation', label: '国家', icon: Flag },
    { id: 'landmark', label: '地名', icon: Landmark },
  ];
  return (
    <aside className="flex w-80 shrink-0 flex-col border-l border-slate-800 bg-slate-900/80 text-slate-200">
      <div className="flex border-b border-slate-800">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex flex-1 items-center justify-center gap-1 px-2 py-2.5 text-xs ${
                tab === t.id ? 'border-b-2 border-sky-500 text-sky-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>
      <div className="flex-1 overflow-y-auto p-4">
        {tab === 'point' && <PointTab />}
        {tab === 'nation' && <NationTab />}
        {tab === 'landmark' && <Placeholder phase={3} text="山脈・大河川・湖・砂漠の自動認識と、地名・伝承の記録、アトラス風ラベル描画。" />}
      </div>
    </aside>
  );
}

const COMPASS = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'];
/** 東向き u・北向き v の「流れていく方位」→ 16 方位風の「吹いてくる方位」 */
function fromDirection(u: number, v: number): string {
  const toward = (Math.atan2(u, v) * 180) / Math.PI;
  const from = (toward + 180 + 360) % 360;
  return COMPASS[Math.round(from / 45) % 8];
}
function towardDirection(u: number, v: number): string {
  const toward = ((Math.atan2(u, v) * 180) / Math.PI + 360) % 360;
  return COMPASS[Math.round(toward / 45) % 8];
}

function ClimateSection({ i }: { i: number }) {
  const world = useWorldStore((s) => s.world)!;
  const c = world.climate;
  const h = world.hydrology;
  const ocean = world.elevation[i] < 0;
  const t = c.temperature[i];
  const a = c.amplitude[i];
  const sysId = (() => {
    for (const seg of h.rivers) if (seg.cells.includes(i)) return seg.system;
    return -1;
  })();
  return (
    <div>
      <h3 className="mb-1 text-xs font-semibold text-slate-300">気候・水文</h3>
      <Row k="気候区分" v={ocean ? '海洋' : h.lake[i] ? '湖' : `${KOPPEN_INFO[c.koppen[i]].code} ${KOPPEN_INFO[c.koppen[i]].name}`} />
      <Row k="年平均気温" v={`${t.toFixed(1)} °C`} />
      {!ocean && <Row k="最暖月 / 最寒月" v={`${(t + a / 2).toFixed(1)} / ${(t - a / 2).toFixed(1)} °C`} />}
      {!ocean && <Row k="年降水量" v={`${Math.round(c.precipitation[i]).toLocaleString()} mm`} />}
      {!ocean && <Row k="大陸度" v={c.continentality[i].toFixed(2)} />}
      <Row k="卓越風" v={`${fromDirection(c.windU[i], c.windV[i])}の風`} />
      {ocean && (
        <Row
          k="表層海流"
          v={`${towardDirection(c.currentU[i], c.currentV[i])}向き · ${c.sstAnomaly[i] >= 0 ? '暖流' : '寒流'} ${c.sstAnomaly[i] >= 0 ? '+' : ''}${c.sstAnomaly[i].toFixed(1)}°C`}
        />
      )}
      {!ocean && <Row k="累積流量" v={`${Math.round(h.flux[i]).toLocaleString()} m³/s`} />}
      {!ocean && sysId >= 0 && (
        <Row k="大河川" v={`水系 #${sysId}（本流 ${h.systems[sysId].length} セル）`} />
      )}
    </div>
  );
}

const SIGN_STYLE: Record<Effect, string> = {
  up: 'text-emerald-400',
  down: 'text-rose-400',
  neutral: 'text-slate-500',
};
const SIGN_MARK: Record<Effect, string> = { up: '▲', down: '▼', neutral: '●' };

/** 成り立ち: 上流の原因から「なぜこうなっているか」を示す */
function ExplainSection({ i }: { i: number }) {
  const world = useWorldStore((s) => s.world);
  if (!world) return null;
  const items = explainCell(world, i);
  return (
    <div>
      <h3 className="mb-1 text-xs font-semibold text-slate-300">成り立ち（なぜこうなっているか）</h3>
      <div className="space-y-2">
        {items.map((x) => (
          <details key={x.topic} className="rounded bg-slate-900/60 px-2 py-1.5" open={x.topic === '降水' || x.topic === '人口収容力'}>
            <summary className="cursor-pointer text-xs text-slate-200">
              <span className="text-slate-400">{x.topic}</span> — {x.result}
            </summary>
            <ul className="mt-1 space-y-1">
              {x.reasons.map((r, k) => (
                <li key={k} className="flex gap-1.5 text-[11px] leading-snug">
                  <span className={SIGN_STYLE[r.sign]}>{SIGN_MARK[r.sign]}</span>
                  <span>
                    <span className="text-slate-300">{r.cause}</span>
                    <span className="text-slate-500"> → {r.effect}</span>
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
    </div>
  );
}
