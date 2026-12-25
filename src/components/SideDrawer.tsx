import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { HistoryTab, NationTab } from './NationTab';
import { AiPanel } from './AiPanel';
import { BarChart3, Flag, Languages, MapPin, ScrollText, Settings2, Sparkles, X, type LucideIcon } from 'lucide-react';
import { LanguageTab, ReligionTab } from './LoreSections';
import { useWorldStore, type DrawerTab } from '../store/useWorldStore';
import { HistorySettings, HistoryStats } from './Timeline';
import { PlanetParams, PlanetStats } from './PlanetPanels';
import { WarStatsSection } from './WarStatsSection';
import { CrystalSpreadSection } from './CrystalBalance';
import { ProvinceSoilSalt } from './SoilSalt';
import { EruptionStatsSection, ProvinceEruptionImpact } from './EruptionImpact';
import { EpidemicStatsSection, ProvinceEpidemicImpact } from './EpidemicImpact';
import { InfoTip, KeepScroll, SectionTitle, useNarrow } from './ui';
import { aridWater, aridWaterText, provinceWater, provinceWaterText } from '../engine/water';
import { provinceLandformText } from '../engine/landforms';
import { provinceWaterway, riverNamer, riverNavText, riverNavigation } from '../engine/navigation';
import { getGrid } from '../engine/sphere';
import { plateSpeedCmPerYear, plateVelocity } from '../engine/plates';
import { BoundaryType } from '../types/world';
import { CURRENT_WARM, KOPPEN_INFO } from '../engine/climate';
import { SAIL } from '../engine/voyage';
import { explainCell, type Effect } from '../engine/explain';
import { term } from './terms';
import { fmtElevation, fmtLat, fmtLon, terrainClass } from './format';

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
      <AiPanel />
      <div>
        <SectionTitle>地点</SectionTitle>
        <Row k="緯度 / 経度" v={`${fmtLat(grid.latDeg(i))} ${fmtLon(grid.lonDeg(i))}`} />
        <Row k="グリッド" v={`(${sel.gx}, ${sel.gy})`} />
        <Row k="標高" v={fmtElevation(e)} />
        <Row k="地形区分" v={terrainClass(e)} />
        <Row k="氷床厚" v={`${Math.round(world.ice[i])} m`} />
        <Row k="大陸地殻率" v={world.crust[i].toFixed(2)} />
      </div>
      <div>
        <SectionTitle>プレート</SectionTitle>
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
        <SectionTitle>最寄りのプレート境界</SectionTitle>
        <Row k="種別" v={BOUNDARY_LABEL[bType]} />
        <Row k="距離" v={`${Math.round(b.distanceKm[i]).toLocaleString()} km`} />
        {src >= 0 && <Row k="相対収束速度" v={b.convergence[src].toFixed(2)} />}
        {src >= 0 && b.otherPlate[src] >= 0 && <Row k="相手プレート" v={`#${b.otherPlate[src]}`} />}
      </div>
      <ClimateSection i={i} />
      <ProvinceWaterSection i={i} />
      <ProvinceSoilSalt i={i} />
      <ProvinceEruptionImpact i={i} />
      <ProvinceEpidemicImpact i={i} />
      <ProvinceWaterwaySection i={i} />
      <ProvinceLandformSection i={i} />
      <ExplainSection i={i} />
    </div>
  );
}

const TABS: { id: DrawerTab; label: string; icon: LucideIcon; note: string }[] = [
  { id: 'nation', label: '国家', icon: Flag, note: '国の一覧（選ぶと地図の上に詳細が開く）' },
  { id: 'language', label: '言語', icon: Languages, note: '言語の一覧（選ぶと特徴・モデル言語・地名・魔族語）' },
  { id: 'religion', label: '宗教', icon: Sparkles, note: '宗教の一覧（選ぶと教義の核・起源・分布・関係）' },
  { id: 'point', label: '地点', icon: MapPin, note: '地図で選んだ地点の物理データと AI 対話' },
  { id: 'stats', label: '統計', icon: BarChart3, note: '大陸の分裂の再生と、国と土地・標高・気候・水文の集計' },
  { id: 'history', label: '履歴', icon: ScrollText, note: '選択の履歴と最近の出来事' },
  { id: 'settings', label: '設定', icon: Settings2, note: '保存・自動と手動・惑星パラメータ' },
];

/**
 * 右の引き出し: 細いタブの列を常に出し、選んだタブの中身だけを地図の上に重ねて開く。
 * 中身は消さずに隠すので、タブを切り替えたり閉じたりしても、スクロール位置は保たれる
 */
export function SideDrawer() {
  const tab = useWorldStore((s) => s.drawer);
  const setTab = useWorldStore((s) => s.setDrawer);
  const phase = useWorldStore((s) => s.phase);
  const cur = TABS.find((t) => t.id === tab);
  const narrow = useNarrow();
  // 幅の区分が変わったら（端末の回転・ウィンドウの大きさの変更）、描く前に引き出しと詳細の重なりを直す（次の作業 44 周目）。最初の表示では何もしない
  const fitWidth = useWorldStore((s) => s.fitWidth);
  const was = useRef(narrow);
  useLayoutEffect(() => {
    if (was.current === narrow) return;
    was.current = narrow;
    fitWidth(narrow);
  }, [narrow, fitWidth]);
  return (
    <aside className="paper relative z-30 flex w-14 shrink-0 flex-col items-center gap-1 border-l border-slate-700 py-2">
      {TABS.map((t) => {
        const Icon = t.icon;
        const on = tab === t.id;
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(on ? null : t.id)}
            title={t.note}
            aria-pressed={on}
            className={`flex w-12 flex-col items-center gap-0.5 rounded-xl py-1.5 text-[10px] transition-colors ${on ? 'bg-sky-600 font-bold text-white' : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'}`}
          >
            <Icon className="h-4 w-4" />
            {t.label}
          </button>
        );
      })}
      <div
        className={`paper sheet absolute bottom-2 right-full top-2 mr-2 w-[min(20rem,calc(100vw-4.5rem))] flex-col overflow-hidden rounded-2xl text-slate-200 ${tab ? 'flex' : 'hidden'}`}
        role="region"
        data-drawer-panel=""
        aria-label={cur?.label}
      >
        <div className="flex items-center gap-2 border-b border-slate-700/70 px-3 py-2">
          {/* 見出しは縮めず 1 行に保ち、狭い幅では注記の側を省略（…）で詰める */}
          <h2 className="shrink-0 whitespace-nowrap text-sm font-bold text-slate-100">{cur?.label}</h2>
          <span className="min-w-0 truncate text-[10px] text-slate-400">{narrow && tab === 'nation' ? '国の一覧（選ぶと詳細に移る）' : cur?.note}</span>
          <button type="button" onClick={() => setTab(null)} className="ml-auto shrink-0 rounded-full p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200" aria-label="閉じる">
            <X className="h-4 w-4" />
          </button>
        </div>
        <KeepScroll show={tab === 'nation'} className="min-h-0 flex-1 overflow-y-auto p-3">
          <NationTab />
        </KeepScroll>
        <KeepScroll show={tab === 'language'} className="min-h-0 flex-1 overflow-y-auto p-3">
          {tab === 'language' && <LanguageTab />}
        </KeepScroll>
        <KeepScroll show={tab === 'religion'} className="min-h-0 flex-1 overflow-y-auto p-3">
          {tab === 'religion' && <ReligionTab />}
        </KeepScroll>
        <KeepScroll show={tab === 'point'} className="min-h-0 flex-1 overflow-y-auto p-3">
          <PointTab />
        </KeepScroll>
        <KeepScroll show={tab === 'stats'} className="min-h-0 flex-1 space-y-5 overflow-y-auto p-3">
          {phase === 2 && <HistoryStats />}
          {phase === 2 && <WarStatsSection />}
          {phase === 2 && <CrystalSpreadSection />}
          {phase === 2 && <EruptionStatsSection />}
          {phase === 2 && <EpidemicStatsSection />}
          <PlanetStats />
        </KeepScroll>
        <KeepScroll show={tab === 'history'} className="min-h-0 flex-1 overflow-y-auto p-3">
          <HistoryTab />
        </KeepScroll>
        <KeepScroll show={tab === 'settings'} className="min-h-0 flex-1 space-y-5 overflow-y-auto p-3">
          {phase === 2 && <HistorySettings />}
          <PlanetParams />
        </KeepScroll>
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
      <SectionTitle>気候・水文</SectionTitle>
      <Row k="気候区分" v={ocean ? '海洋' : h.lake[i] ? '湖' : `${KOPPEN_INFO[c.koppen[i]].code} ${KOPPEN_INFO[c.koppen[i]].name}`} />
      <Row k="年平均気温" v={`${t.toFixed(1)} °C`} />
      {!ocean && <Row k="最暖月 / 最寒月" v={`${(t + a / 2).toFixed(1)} / ${(t - a / 2).toFixed(1)} °C`} />}
      {!ocean && <Row k="年降水量" v={`${Math.round(c.precipitation[i]).toLocaleString()} mm`} />}
      {!ocean && <Row k="大陸度" v={c.continentality[i].toFixed(2)} />}
      <Row k="卓越風" v={`${fromDirection(c.windU[i], c.windV[i])}の風`} />
      {ocean && (
        <Row
          k="表層海流"
          v={`${towardDirection(c.currentU[i], c.currentV[i])}向き · 約 ${(Math.hypot(c.currentU[i], c.currentV[i]) * SAIL.currentMs).toFixed(2)} m/s · ${c.sstAnomaly[i] > CURRENT_WARM ? '暖流' : c.sstAnomaly[i] < -CURRENT_WARM ? '寒流' : '暖寒の偏り小'} ${c.sstAnomaly[i] >= 0 ? '+' : ''}${c.sstAnomaly[i].toFixed(1)}°C`}
        />
      )}
      {!ocean && <Row k="累積流量" v={`${Math.round(h.flux[i]).toLocaleString()} m³/s`} />}
      {!ocean && sysId >= 0 && (
        <Row k="大河川" v={`水系 #${sysId}（本流 ${h.systems[sysId].length} マス）`} />
      )}
      {!ocean && <RiverNavRows i={i} />}
    </div>
  );
}

/**
 * 次の作業 28 周目: この地点を通る川の区間の可航限界（推定）。値と文は navigation.ts の読み取り関数（表示・試験・監査で同じ）。
 * 歴史の計算には使っていない（小窓に注記）
 */
function RiverNavRows({ i }: { i: number }) {
  const world = useWorldStore((s) => s.world)!;
  const hist = useWorldStore((s) => s.history);
  const navs = riverNavigation(world).filter((r) => world.hydrology.rivers[r.segment].cells.slice(0, r.endIndex + 1).includes(i));
  if (!navs.length) return null;
  const name = hist && hist.world === world ? riverNamer(hist) : undefined;
  return (
    <>
      {navs.map((r) => {
        const t = riverNavText(r, name);
        const here = r.navCells.includes(i);
        return (
          <div key={r.segment} className="border-b border-slate-800/70 py-1 text-[11px] leading-snug text-slate-200" data-testid="river-nav">
            <span className="text-slate-400">可航（推定）: </span>
            {here ? 'この地点は可航限界より下流 ・ ' : 'この地点は可航限界より上流 ・ '}
            <InfoTip label={term(t.body)}>
              <ul className="space-y-0.5 text-slate-300">
                {t.meta.map((m, k) => <li key={k}>{term(m)}</li>)}
              </ul>
            </InfoTip>
          </div>
        );
      })}
    </>
  );
}

/** 州の水源: この地点を含む州に飲める水があるか（歴史を計算して州があるときだけ）。計算値と仮置きの上限は小窓へ */
function ProvinceWaterSection({ i }: { i: number }) {
  const hist = useWorldStore((s) => s.history);
  if (!hist) return null;
  const p = hist.map.cellProvince[i];
  if (p === undefined || p < 0) return null;
  // 州を作った世界（hist.world）の水で集計する
  const { body, meta } = provinceWaterText(provinceWater(hist.world, hist.map.provinces[p]));
  // 乾燥地の水の上限（次の作業 11 周目）: 水が人口収容力を抑えているかを計算値で示す
  const arid = aridWaterText(aridWater(hist.world, hist.map.provinces[p]));
  return (
    <div>
      <SectionTitle>区画の水源</SectionTitle>
      <p className="text-[11px] leading-snug text-slate-200">
        <InfoTip label={term(body)}>
          <ul className="space-y-0.5 text-slate-300">
            {meta.map((m, k) => <li key={k}>{term(m)}</li>)}
          </ul>
        </InfoTip>
      </p>
      {arid && (
        <p className="mt-1 text-[11px] leading-snug text-slate-200" data-testid="arid-water-limit">
          <InfoTip label={term(arid.body)}>
            <ul className="space-y-0.5 text-slate-300">
              {arid.meta.map((m, k) => <li key={k}>{term(m)}</li>)}
            </ul>
          </InfoTip>
        </p>
      )}
    </div>
  );
}

/** 州の水辺（次の作業 28 周目）: 港の条件（3 つの代理の等級）と州を流れる川の可航（推定）。値と文は navigation.ts の provinceWaterway */
function ProvinceWaterwaySection({ i }: { i: number }) {
  const hist = useWorldStore((s) => s.history);
  if (!hist) return null;
  const p = hist.map.cellProvince[i];
  if (p === undefined || p < 0) return null;
  const t = provinceWaterway(hist.world, hist.map.provinces[p], riverNamer(hist));
  return (
    <div>
      <SectionTitle>区画の水辺（港・可航の川、推定）</SectionTitle>
      <p className="text-[11px] leading-snug text-slate-200" data-testid="province-waterway">
        <InfoTip label={term(t.body)}>
          <ul className="space-y-0.5 text-slate-300">
            {t.meta.map((m, k) => <li key={k}>{term(m)}</li>)}
          </ul>
        </InfoTip>
      </p>
    </div>
  );
}

/** 州の山地・台地の成因（地形モデル 3 の二次地形。成因タグを州で集計: landforms.ts provinceLandformText）。成因の説明は小窓へ */
function ProvinceLandformSection({ i }: { i: number }) {
  const hist = useWorldStore((s) => s.history);
  if (!hist || !hist.world.secondary) return null;
  const p = hist.map.cellProvince[i];
  if (p === undefined || p < 0) return null;
  const t = provinceLandformText(hist.world, hist.map.provinces[p].cells);
  if (!t) return null;
  return (
    <div>
      <SectionTitle>区画の地形の成因</SectionTitle>
      <p className="text-[11px] leading-snug text-slate-200">
        <InfoTip label={term(t.body)}>
          <ul className="space-y-0.5 text-slate-300">
            {t.meta.map((m, k) => <li key={k}>{term(m)}</li>)}
          </ul>
        </InfoTip>
      </p>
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
      <SectionTitle>成り立ち（なぜこうなっているか）</SectionTitle>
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
