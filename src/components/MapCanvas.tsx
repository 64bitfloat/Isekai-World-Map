import { familyName } from '../engine/language';
import { useCallback, useEffect, useRef, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { useWorldStore } from '../store/useWorldStore';
import {
  RENDER_H,
  RENDER_W,
  buildTerrain,
  getLayerCanvas,
  hasLayerCanvas,
  type LayerId,
  type RenderRegion,
} from '../renderer/mapRenderer';
import type { WorkerRequest, WorkerResponse } from '../renderer/renderWorker';
import {
  normalizeCamera,
  screenToMap,
  tileOffsets,
  MIN_ZOOM,
  viewScale,
  zoomAround,
  type Camera,
} from '../renderer/camera';
import { plateVelocity } from '../engine/plates';
import { CURRENT_WARM, KOPPEN_INFO } from '../engine/climate';
import { buildRiverGeometry, drawRivers } from '../renderer/riverRenderer';
import { Genesis, Koppen } from '../types/world';
import { DISPLAY_RANK, rankAlpha, secondaryMarks } from '../renderer/displayRank';
import { DEPOSIT_THRESHOLD } from '../engine/resources';
import { MANA } from '../engine/mana';
import { getGrid } from '../engine/sphere';
import type { World } from '../types/world';
import { fmtElevation, fmtLat, fmtLon, terrainClass } from './format';
import { LAYERS } from './Header';
import { snapshotAt, tradeAt, type History } from '../engine/history';
import { demonLanguages } from '../engine/demonLanguage';
import { drawnEdges, saltFlows } from '../engine/goodsFlow';
import { distributionCanvas, politicalCanvas, polityLabels, polityOutlineCanvas, provinceOutline, provincePixel } from '../renderer/politicalRenderer';
import { cityNameOf, polityTitleOf } from './names';
import { visiblePolities } from '../engine/mapStatus';
import { capitalLabelShown, cityLabelShown, cityLabels, placeCapitalLabel, polityTiers } from '../engine/mapStatus';
import { provinceName } from '../engine/capitals';
import { faithLabel } from '../engine/faithNames';
import { ControlBar } from './Timeline';
import { NationPopup, freeCenterX } from './NationPopup';
import { BookPlaceBar } from './BookPlaceBar';
import { DecisionCards } from './DecisionCards';
import { MANA_FLOW, airLossAt, airVelocityAt, airVelocityCell, ambientLevel, manaFlowField, spawnCell } from '../renderer/manaFlow';
import { pathPolylines, voyageLines, type VoyageLine } from '../renderer/voyageRoutes';
import { ARROW_STYLE, FAITH_ARROWS, FAITH_LABEL, FAITH_MARK_LABEL, LANG_LABEL, MOVE_ARROWS, MOVE_ANIM, PEOPLE_LABEL, arrowAlpha, arrowGeom, faithAt, movesAt, pointOn, type FaithMarkKind, type FaithMoveKind, type LangMoveKind, type PeopleMoveKind } from '../renderer/migrationArrows';

/**
 * 地図の文字の書体。和文（国名は片仮名＋漢字）は明朝（Shippori Mincho B1）。英字・数字だけ、
 * 大きい名前は刻字系（Cinzel）、小さい注記は古書系（IM Fell English）に当たるよう、英字の書体を先頭に置く
 * （英字の書体は和文の字形を持たないので、和文は 1 字ずつ後ろの明朝へ落ちる）
 */
const MINCHO = '"Shippori Mincho B1", "Yu Mincho", "Hiragino Mincho ProN", "Noto Serif JP", serif';
const FONT_ENGRAVE = `"Cinzel", ${MINCHO}`;
const FONT_OLDBOOK = `"IM Fell English", ${MINCHO}`;
/** 地図の文字で先に読み込んでおく書体（読み込めたら描き直す） */
const MAP_FONTS = ['700 20px "Cinzel"', '600 20px "Cinzel"', '400 12px "IM Fell English"', '500 20px "Shippori Mincho B1"', '600 20px "Shippori Mincho B1"', '700 20px "Shippori Mincho B1"', '800 20px "Shippori Mincho B1"'];
/**
 * 古地図の文字のインク（縁取り・光彩なしで紙の上に直接書く）。地形の陰影・国境の線に負けないよう、
 * 主要国・中位の国は濃い墨、小国はそれより淡い墨にして階層を保つ
 */
const INK_MAJOR = 'rgba(36,22,12,0.97)';
const INK_MIDDLE = 'rgba(42,28,16,0.95)';
const INK_MINOR = 'rgba(78,60,44,0.8)';
/** 字の太さ（主要国 > 中位の国 > 小国）。細い明朝は地形の上で線に紛れるので、主要国・中位の国は 1 段太くする */
const WEIGHT_MAJOR = 800;
const WEIGHT_MIDDLE = 700;
/** 中位の国名の最小の字の大きさ（これより小さいと地形の上で読めない。描くかどうかの判定は元の大きさで行う） */
const MIDDLE_MIN_PX = 11.5;

/** 字間を広げて中央揃えで書く（古地図の字取り）。1 字ずつ置くので、どのブラウザでも同じ字間になる */
function spacedText(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, spacing: number): number {
  const chars = Array.from(text);
  const ws = chars.map((c) => ctx.measureText(c).width);
  const total = ws.reduce((a, b) => a + b, 0) + spacing * Math.max(0, chars.length - 1);
  const align = ctx.textAlign;
  ctx.textAlign = 'left';
  let x = cx - total / 2;
  chars.forEach((c, k) => {
    ctx.fillText(c, x, cy);
    x += ws[k] + spacing;
  });
  ctx.textAlign = align;
  return total;
}
function spacedWidth(ctx: CanvasRenderingContext2D, text: string, spacing: number): number {
  const chars = Array.from(text);
  return chars.reduce((a, c) => a + ctx.measureText(c).width, 0) + spacing * Math.max(0, chars.length - 1);
}

interface Hover {
  lat: number;
  lon: number;
  elevation: number;
  plate: number;
  temperature: number;
  precipitation: number;
  koppen: number;
  mana: number;
}

/** この拡大率（画面 px / 全球画像 px）を超えたら表示範囲を高解像度で描き直す */
const DETAIL_MIN_SCALE = 1.15;
/** 詳細描画の画素密度の上限（CSS px あたり） */
const DETAIL_MAX_DENSITY = 1.5;
/** 表示範囲の外側に余分に描く割合（少しのパンなら詳細のまま） */
const DETAIL_PAD = 0.15;
/** カメラが止まってから詳細描画を始めるまで [ms] */
const DETAIL_DEBOUNCE = 160;

interface DetailImage {
  world: World;
  layer: LayerId;
  region: RenderRegion;
  canvas: HTMLCanvasElement;
}

function effectiveLayer(l: LayerId): LayerId {
  const def = LAYERS.find((d) => d.id === l);
  return def && def.phase === null ? l : 'atlas';
}

/** 移動の矢印の凡例のボタン（凡例は pointer-events-none なのでボタンだけ押せるようにする） */
const MOVE_BTN = 'pointer-events-auto rounded-full border border-[#a08660] px-2 py-0.5 text-[10px] text-[#3a2814] hover:bg-[#e8d8b0]';

/** 移動の矢印の凡例の見本（地図と同じ ARROW_STYLE: 線種・矢じり・起点の印・直線か弧か） */
function MoveSample({ k }: { k: `${'language' | 'people' | 'faith'}:${string}` }) {
  const s = ARROW_STYLE[k];
  const col = `rgb(${s.rgb})`;
  return (
    <svg width="26" height="12" aria-hidden="true" className="shrink-0">
      <path d={s.arc ? 'M2 10 Q10 1 19 6' : 'M2 6 L19 6'} fill="none" stroke={col} strokeWidth={s.width} strokeDasharray={s.dash.length ? s.dash.join(' ') : undefined} />
      {s.head === 'filled' ? <path d="M18 2.5 L24.5 6 L18 9.5 Z" fill={col} /> : <path d="M18 2.5 L24.5 6 L18 9.5" fill="none" stroke={col} strokeWidth="1.3" />}
      {s.start === 'circle' && <circle cx="3" cy="6" r="2.3" fill="#f4e8cc" stroke={col} strokeWidth="1.1" />}
      {s.start === 'square' && <rect x="1" y="4" width="4" height="4" fill={col} />}
      {(s.start === 'diamond' || s.start === 'diamondOpen') && <path d="M3.5 2.5 L7 6 L3.5 9.5 L0 6 Z" fill={s.start === 'diamond' ? col : '#f4e8cc'} stroke={col} strokeWidth="1.1" />}
    </svg>
  );
}

/** 宗教の印の見本（地図の印と同じ形: 成立 = 塗りの三角、改革派 = 白抜きの三角、国教化 = 白抜きの四角） */
function FaithMarkSample({ k }: { k: FaithMarkKind }) {
  const col = '#3c1e0a';
  return (
    <svg width="26" height="12" aria-hidden="true" className="shrink-0">
      {k === 'adopt' ? <rect x="8" y="1.5" width="9" height="9" fill="none" stroke={col} strokeWidth="1.3" /> : <path d="M12.5 1 L18 11 L7 11 Z" fill={k === 'founded' ? col : 'none'} stroke={col} strokeWidth="1.2" />}
    </svg>
  );
}

export function MapCanvas() {
  const world = useWorldStore((s) => s.world);
  const layer = useWorldStore((s) => s.layer);
  const busy = useWorldStore((s) => s.busy);
  const selected = useWorldStore((s) => s.selected);
  const select = useWorldStore((s) => s.select);

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const camRef = useRef<Camera>({ cx: RENDER_W / 2, cy: RENDER_H / 2, zoom: 1 });
  const sizeRef = useRef({ w: 1, h: 1, dpr: 1 });
  const imgRef = useRef<HTMLCanvasElement | null>(null);
  const worldRef = useRef<World | null>(null);
  const layerRef = useRef<LayerId>('atlas');
  const selRef = useRef(selected);
  const records = useWorldStore((s) => s.records);
  const recordsRef = useRef(records);
  recordsRef.current = records;
  const frameRef = useRef(0);
  const history = useWorldStore((s) => s.history);
  const year = useWorldStore((s) => s.year);
  const polity = useWorldStore((s) => s.polity);
  const selectPolity = useWorldStore((s) => s.selectPolity);
  const showTrade = useWorldStore((s) => s.showTrade);
  const politicalMode = useWorldStore((s) => s.politicalMode);
  const modeRef = useRef(politicalMode);
  modeRef.current = politicalMode;
  const showTradeRef = useRef(showTrade);
  showTradeRef.current = showTrade;
  const showGoods = useWorldStore((s) => s.showGoods);
  const showGoodsRef = useRef(showGoods);
  showGoodsRef.current = showGoods;
  const historyRef = useRef<History | null>(null);
  const yearRef = useRef(year);
  const polityRef = useRef<number | null>(null);
  historyRef.current = history;
  yearRef.current = year;
  polityRef.current = polity;

  // 海流タブの流れの粒子（表示のみ。計算結果は変えない）: 地図の座標と、粒子を消す関数
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<{ tiles: number[]; top: number; tw: number; th: number; w: number; h: number; dpr: number; zoom: number } | null>(null);
  const clearParticlesRef = useRef<() => void>(() => {});
  const animateCurrents = useWorldStore((s) => s.animateCurrents);
  const setAnimateCurrents = useWorldStore((s) => s.setAnimateCurrents);
  const animateMana = useWorldStore((s) => s.animateMana);
  const setAnimateMana = useWorldStore((s) => s.setAnimateMana);
  // 移動の矢印の出し隠し・動きと凡例（次の作業 16 周目。民族・語族の表示のときだけ。地図の矢印と同じ一覧: renderer/migrationArrows.ts）
  const showLangMoves = useWorldStore((s) => s.showLangMoves);
  const setShowLangMoves = useWorldStore((s) => s.setShowLangMoves);
  const showPeopleMoves = useWorldStore((s) => s.showPeopleMoves);
  const setShowPeopleMoves = useWorldStore((s) => s.setShowPeopleMoves);
  const animateMoves = useWorldStore((s) => s.animateMoves);
  const setAnimateMoves = useWorldStore((s) => s.setAnimateMoves);
  const moves = layer === 'political' && (politicalMode === 'culture' || politicalMode === 'family') && history && history.world === world && history.snapshots.length ? movesAt(history, year) : null;
  // 宗教の伝播の矢印（次の作業 18 周目。宗教の表示のときだけ。言語・人の矢印とは場面を分け、出し隠しも別: renderer/migrationArrows.ts faithAt）
  const showFaithMoves = useWorldStore((s) => s.showFaithMoves);
  const setShowFaithMoves = useWorldStore((s) => s.setShowFaithMoves);
  const faith = layer === 'political' && politicalMode === 'religion' && history && history.world === world && history.snapshots.length ? faithAt(history, year) : null;
  // 帆走経路の凡例（国家表示で国を選んだときだけ。地図の線と同じ一覧: renderer/voyageRoutes.ts）
  const voyage = layer === 'political' && politicalMode === 'nation' && polity !== null && history && history.world === world ? voyageLines(history, year, polity) : null;

  const [rendering, setRendering] = useState(false);
  const [detailBusy, setDetailBusy] = useState(false);

  // ---- ズーム時の詳細レイヤー（Web Worker で表示範囲だけ高解像度に描画）
  const workerRef = useRef<Worker | null>(null);
  const detailRef = useRef<DetailImage | null>(null);
  const detailTimer = useRef(0);
  const detailState = useRef({
    sentWorld: null as World | null,
    worldId: 0,
    req: 0,
    inFlight: null as { world: World; layer: LayerId; region: RenderRegion } | null,
    next: null as { world: World; layer: LayerId; region: RenderRegion } | null,
  });
  const requestDrawRef = useRef<() => void>(() => {});

  /** 現在のビューに必要な詳細描画範囲（不要なら null） */
  function wantedRegion(): RenderRegion | null {
    const { w, h, dpr } = sizeRef.current;
    const cam = camRef.current;
    const s = viewScale(cam.zoom, h, RENDER_H);
    if (s < DETAIL_MIN_SCALE) return null;
    const density = Math.min(DETAIL_MAX_DENSITY, Math.max(1, dpr));
    const totalW = Math.round(RENDER_W * s * density);
    const totalH = Math.round(totalW / 2);
    const k = totalW / RENDER_W;
    const vw = w / s, vh = h / s; // 地図 px
    const mx0 = cam.cx - (vw / 2) * (1 + 2 * DETAIL_PAD);
    const my0 = Math.max(0, cam.cy - (vh / 2) * (1 + 2 * DETAIL_PAD));
    const my1 = Math.min(RENDER_H, cam.cy + (vh / 2) * (1 + 2 * DETAIL_PAD));
    let x0 = Math.floor(mx0 * k);
    x0 = ((x0 % totalW) + totalW) % totalW;
    const y0 = Math.floor(my0 * k);
    return {
      totalW,
      totalH,
      x0,
      y0,
      w: Math.min(totalW, Math.ceil(vw * (1 + 2 * DETAIL_PAD) * k)),
      h: Math.min(totalH - y0, Math.ceil((my1 - my0) * k)),
    };
  }

  /** 既存の詳細画像が現在のビューを同じ解像度で覆っているか */
  function covers(have: RenderRegion, want: RenderRegion): boolean {
    if (Math.abs(have.totalW - want.totalW) / want.totalW > 0.08) return false;
    const { w, h } = sizeRef.current;
    const cam = camRef.current;
    const s = viewScale(cam.zoom, h, RENDER_H);
    const kk = have.totalW / RENDER_W;
    const vx0 = (cam.cx - w / 2 / s) * kk, vx1 = (cam.cx + w / 2 / s) * kk;
    const vy0 = Math.max(0, (cam.cy - h / 2 / s) * kk), vy1 = Math.min(have.totalH, (cam.cy + h / 2 / s) * kk);
    // 東西周期: 左端を have.x0 以降の周期に合わせる
    const shift = Math.floor((vx0 - have.x0) / have.totalW) * have.totalW;
    const ax0 = vx0 - shift, ax1 = vx1 - shift;
    return ax0 >= have.x0 && ax1 <= have.x0 + have.w && vy0 >= have.y0 && vy1 <= have.y0 + have.h;
  }

  function sendDetail(job: { world: World; layer: LayerId; region: RenderRegion }) {
    let worker = workerRef.current;
    if (!worker) {
      worker = new Worker(new URL('../renderer/renderWorker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (e: MessageEvent<WorkerResponse>) => onDetail(e.data);
      workerRef.current = worker;
    }
    const st = detailState.current;
    if (st.sentWorld !== job.world) {
      st.worldId++;
      st.sentWorld = job.world;
      worker.postMessage({ type: 'world', worldId: st.worldId, world: job.world } satisfies WorkerRequest);
    }
    st.req++;
    st.inFlight = job;
    setDetailBusy(true);
    worker.postMessage({ type: 'render', req: st.req, worldId: st.worldId, layer: job.layer, region: job.region } satisfies WorkerRequest);
  }

  function onDetail(m: WorkerResponse) {
    const st = detailState.current;
    const job = st.inFlight;
    st.inFlight = null;
    if (job && m.worldId === st.worldId && job.world === worldRef.current && m.layer === layerRef.current) {
      const canvas = document.createElement('canvas');
      canvas.width = m.region.w;
      canvas.height = m.region.h;
      const img = new ImageData(m.region.w, m.region.h);
      img.data.set(m.pixels);
      canvas.getContext('2d')!.putImageData(img, 0, 0);
      detailRef.current = { world: job.world, layer: m.layer, region: m.region, canvas };
      requestDrawRef.current();
    }
    const next = st.next;
    st.next = null;
    if (next && next.world === worldRef.current && next.layer === layerRef.current) sendDetail(next);
    else setDetailBusy(false);
  }

  function requestDetailNow() {
    const wld = worldRef.current;
    if (!wld || !imgRef.current) return;
    const region = wantedRegion();
    if (!region) return;
    const layer = layerRef.current;
    const det = detailRef.current;
    if (det && det.world === wld && det.layer === layer && covers(det.region, region)) return;
    const job = { world: wld, layer, region };
    if (detailState.current.inFlight) detailState.current.next = job;
    else sendDetail(job);
  }

  function scheduleDetail() {
    clearTimeout(detailTimer.current);
    detailTimer.current = window.setTimeout(requestDetailNow, DETAIL_DEBOUNCE);
  }

  useEffect(
    () => () => {
      clearTimeout(detailTimer.current);
      workerRef.current?.terminate();
    },
    [],
  );
  const [hover, setHover] = useState<Hover | null>(null);

  worldRef.current = world;
  layerRef.current = effectiveLayer(layer);
  selRef.current = selected;

  const draw = useCallback(() => {
    frameRef.current = 0;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { w, h, dpr } = sizeRef.current;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#d9c7a4';
    ctx.fillRect(0, 0, w, h);
    const img = imgRef.current;
    const wld = worldRef.current;
    if (!img || !wld) return;

    const cam = normalizeCamera(camRef.current, h, RENDER_W, RENDER_H);
    camRef.current = cam;
    const s = viewScale(cam.zoom, h, RENDER_H);
    const top = h / 2 - cam.cy * s;
    const tw = RENDER_W * s;
    const th = RENDER_H * s;
    const tiles = tileOffsets(cam, w, h, RENDER_W, RENDER_H);

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    for (const x of tiles) ctx.drawImage(img, x, top, tw, th);

    // 詳細レイヤー（地図空間に固定されているので、パン・ズーム中もそのまま重ねられる）
    const det = detailRef.current;
    if (det && det.world === wld && det.layer === layerRef.current && s >= DETAIL_MIN_SCALE * 0.9) {
      const k = RENDER_W / det.region.totalW;
      const mx = det.region.x0 * k;
      const my = det.region.y0 * k;
      const mw = det.region.w * k * s;
      const mh = det.region.h * k * s;
      for (const x of [tiles[0] - tw, ...tiles]) {
        const sx = x + mx * s;
        if (sx > w || sx + mw < 0) continue;
        ctx.drawImage(det.canvas, sx, top + my * s, mw, mh);
      }
    }
    scheduleDetail();

    // 古地図: 10° ごとの細い方眼（海図の罫線）。国家地図は海も紙色なので、セピアのごく淡い線
    const paperLike = layerRef.current === 'parchment' || layerRef.current === 'political';
    if (paperLike) {
      ctx.lineWidth = 0.6;
      ctx.strokeStyle = layerRef.current === 'political' ? 'rgba(100,72,44,0.13)' : 'rgba(30,50,70,0.22)';
      ctx.beginPath();
      for (let lat = -80; lat <= 80; lat += 10) {
        const y = top + ((90 - lat) / 180) * th;
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      for (const x0 of tiles) {
        for (let lon = -180; lon < 180; lon += 10) {
          const x = x0 + ((lon + 180) / 360) * tw;
          if (x < -1 || x > w + 1) continue;
          ctx.moveTo(x, Math.max(0, top));
          ctx.lineTo(x, Math.min(h, top + th));
        }
      }
      ctx.stroke();
    }

    // 経緯線（紙の地図ではセピアのインク、暗い地図では白）
    const sepia = layerRef.current === 'political';
    const gMain = sepia ? 'rgba(96,66,38,0.34)' : 'rgba(255,255,255,0.28)';
    const gSub = sepia ? 'rgba(96,66,38,0.2)' : 'rgba(255,255,255,0.13)';
    ctx.lineWidth = sepia ? 0.8 : 1;
    for (let lat = -60; lat <= 60; lat += 30) {
      const y = top + ((90 - lat) / 180) * th;
      ctx.strokeStyle = lat === 0 ? gMain : gSub;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.setLineDash([4, 6]);
    ctx.strokeStyle = sepia ? 'rgba(140,72,40,0.26)' : 'rgba(255,220,150,0.18)';
    for (const lat of [23.44, -23.44, 66.56, -66.56]) {
      const y = top + ((90 - lat) / 180) * th;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.strokeStyle = gSub;
    for (const x0 of tiles) {
      for (let lon = -180; lon < 180; lon += 30) {
        const x = x0 + ((lon + 180) / 360) * tw;
        if (x < -1 || x > w + 1) continue;
        ctx.strokeStyle = lon === 0 ? gMain : gSub;
        ctx.beginPath();
        ctx.moveTo(x, Math.max(0, top));
        ctx.lineTo(x, Math.min(h, top + th));
        ctx.stroke();
      }
    }
    ctx.lineWidth = 1;
    ctx.fillStyle = sepia ? 'rgba(90,62,36,0.75)' : 'rgba(255,255,255,0.55)';
    ctx.font = sepia ? `italic 11px ${FONT_OLDBOOK}` : '10px ui-monospace, monospace';
    for (let lat = -60; lat <= 60; lat += 30) {
      const y = top + ((90 - lat) / 180) * th;
      ctx.fillText(lat === 0 ? '0°' : `${Math.abs(lat)}°${lat > 0 ? 'N' : 'S'}`, 6, y - 3);
    }

    const grid = getGrid();
    const lyr = layerRef.current;

    // 政治: 国の塗り分けと国境（河川・ラベルより下）
    const hist = historyRef.current && historyRef.current.world === wld ? historyRef.current : null;
    // 表示の絞り込み（国家表示）: 提示中のカードに関わる国は常に表示する
    const st = useWorldStore.getState();
    const pend = st.session?.pending && hist ? st.session.pending : null;
    const visible = lyr === 'political' && hist && modeRef.current === 'nation' ? visiblePolities(hist, yearRef.current, st.mapFilter, pend?.polities ?? []) : null;
    const visKey = `${st.mapFilter}:${pend?.id ?? ''}`;
    if (lyr === 'political' && hist) {
      const ov = politicalCanvas(hist, yearRef.current, modeRef.current, visible, visKey);
      for (const x of tiles) ctx.drawImage(ov, x, top, tw, th);
      // 選んだ国の輪郭（水彩の塗りの上でも分かるように、朱の細い線）
      const sp = polityRef.current;
      if (sp !== null && modeRef.current === 'nation' && hist.polities[sp]) {
        const oc = polityOutlineCanvas(hist, yearRef.current, sp);
        for (const x of tiles) ctx.drawImage(oc, x, top, tw, th);
      }
    }
    // 言語・宗教の一覧で開いた項目の分布（表示年のスナップショットの州ごとの民族・宗教）。どの地図の層でも灯す
    const hl = st.highlight;
    if (hist && hl && (hl.kind === 'culture' ? hist.cultures[hl.id] : hl.kind === 'religion' ? hist.religions[hl.id] : hl.kind === 'capitals' || hl.kind === 'book' ? false : hl.kind === 'province' ? polityRef.current !== null && hist.map.provinces[hl.id] : demonLanguages(hist)[hl.id])) {
      const dc = distributionCanvas(hist, yearRef.current, hl.kind as Exclude<typeof hl.kind, 'capitals' | 'book'>, hl.id);
      for (const x of tiles) ctx.drawImage(dc, x, top, tw, th);
    }

    // 河川（ベクター, 中点補間ベジエ）
    if (lyr !== 'tectonic' && lyr !== 'currents') {
      const color =
        lyr === 'political'
          ? 'rgba(66,92,112,0.78)'
          : lyr === 'parchment'
          ? 'rgba(46,84,120,0.92)'
          : lyr === 'hydrology'
            ? 'rgba(120,220,255,0.95)'
            : lyr === 'climate'
              ? 'rgba(20,40,110,0.85)'
              : lyr === 'arcane'
                ? 'rgba(140,200,255,0.7)'
              : 'rgba(64,130,190,0.95)';
      drawRivers(ctx, buildRiverGeometry(wld), tiles, top, s, cam.zoom, w, h, color);
    }

    // 二次地形の山地記号（地形モデル 3。拡大したときだけフェードインする: 表示ランク displayRank.ts）
    if ((lyr === 'atlas' || lyr === 'parchment' || lyr === 'political') && wld.secondary && cam.zoom > DISPLAY_RANK.midZoom[0]) {
      const marks = secondaryMarks(wld);
      const ink = lyr === 'parchment' ? '92,64,40' : lyr === 'political' ? '70,60,50' : '60,50,40';
      const sz = 2.2 * Math.min(2.2, Math.sqrt(cam.zoom));
      ctx.save();
      ctx.lineWidth = 0.9;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const rank of [1, 2] as const) {
        const a = rankAlpha(rank, cam.zoom);
        if (a <= 0) continue;
        ctx.strokeStyle = `rgba(${ink},${(0.75 * a).toFixed(3)})`;
        ctx.beginPath();
        for (const mk of marks) {
          if (mk.rank !== rank) continue;
          const gx = mk.cell % grid.W, gy = (mk.cell - gx) / grid.W;
          const k = mk.rank === 1 ? 1.2 : 0.85;
          // 丸い低山（侵食残存・アイソスタシー）は弧、尖った山（断層隆起・火山）は山形
          const round = mk.genesis === Genesis.Remnant || mk.genesis === Genesis.Isostatic;
          for (const x0 of tiles) {
            const sx = x0 + ((gx + 0.5) / grid.W) * tw;
            const sy = top + ((gy + 0.5) / grid.H) * th;
            if (sx < -10 || sx > w + 10 || sy < -10 || sy > h + 10) continue;
            const r = sz * k;
            if (round) {
              ctx.moveTo(sx - r, sy + r * 0.35);
              ctx.quadraticCurveTo(sx, sy - r * 1.3, sx + r, sy + r * 0.35);
            } else {
              ctx.moveTo(sx - r, sy + r * 0.5);
              ctx.lineTo(sx, sy - r * 0.8);
              ctx.lineTo(sx + r, sy + r * 0.5);
            }
          }
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    // 魔石の鉱床とホットスポット（マナ）
    if (lyr === 'arcane') {
      const res = wld.resources.manaCrystal;
      const r0 = 3 * Math.min(2, Math.sqrt(cam.zoom));
      ctx.lineWidth = 1;
      for (let i = 0; i < grid.N; i++) {
        if (res[i] < DEPOSIT_THRESHOLD) continue;
        const gx = i % grid.W, gy = (i - gx) / grid.W;
        for (const x0 of tiles) {
          const sx = x0 + ((gx + 0.5) / grid.W) * tw;
          const sy = top + ((gy + 0.5) / grid.H) * th;
          if (sx < -10 || sx > w + 10 || sy < -10 || sy > h + 10) continue;
          ctx.beginPath();
          ctx.moveTo(sx, sy - r0 * 1.4);
          ctx.lineTo(sx + r0, sy);
          ctx.lineTo(sx, sy + r0 * 1.4);
          ctx.lineTo(sx - r0, sy);
          ctx.closePath();
          ctx.fillStyle = 'rgba(235,200,255,0.95)';
          ctx.strokeStyle = 'rgba(60,20,90,0.9)';
          ctx.fill();
          ctx.stroke();
        }
      }
      ctx.strokeStyle = 'rgba(255,230,140,0.9)';
      ctx.lineWidth = 1.5;
      for (const hs of wld.mana.hotspots) {
        for (const x0 of tiles) {
          const sx = x0 + ((hs.lon + 180) / 360) * tw;
          const sy = top + ((90 - hs.lat) / 180) * th;
          if (sx < -30 || sx > w + 30 || sy < -30 || sy > h + 30) continue;
          for (const rr of [6, 11]) {
            ctx.beginPath();
            ctx.arc(sx, sy, rr * Math.min(2, Math.sqrt(cam.zoom)), 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      }

      // 大気中マナの流れ（次の作業 14 周目。静止画でも読めるように、粒子とは別に常に描く。読み方は renderer/manaFlow.ts）:
      // 矢印の向き = 卓越風（computeMana の大気の輸送の向き）、長さ = 輸送の速さ、段（太さ・矢じりの大きさ・明るさ）= 大気中マナ濃度 ambient の分位。
      // 地表放出 emission の上位のセルには湧く所の印（上向きの三角）
      const mf = manaFlowField(wld);
      const mana = wld.mana;
      const step = cam.zoom >= 3 ? 3 : cam.zoom >= 1.6 ? 5 : 7;
      const zk = Math.min(2, Math.sqrt(cam.zoom));
      ctx.lineCap = 'round';
      for (let gy = Math.floor(step / 2); gy < grid.H; gy += step) {
        for (let gx = Math.floor(step / 2); gx < grid.W; gx += step) {
          const i = gy * grid.W + gx;
          const lv = ambientLevel(mf, mana.ambient[i]);
          const src = mana.emission[i] >= mf.sourceCut && mf.sourceCut > 0;
          if (!lv && !src) continue;
          const [vx, vy] = airVelocityCell(wld, i);
          const m = Math.hypot(vx, vy);
          const k = (5 + 3 * lv) * Math.min(1.6, m / MANA.windTransport) * zk;
          const dx = m > 0 ? (vx / m) * k : 0;
          const dy = m > 0 ? (vy / m) * k : 0;
          const a = Math.atan2(dy, dx);
          const hd = (2 + 1.2 * lv) * zk;
          for (const x0 of tiles) {
            const sx = x0 + ((gx + 0.5) / grid.W) * tw;
            const sy = top + ((gy + 0.5) / grid.H) * th;
            if (sx < -20 || sx > w + 20 || sy < -20 || sy > h + 20) continue;
            if (lv && m > 0.5) {
              ctx.lineWidth = 0.6 + 0.55 * lv;
              ctx.strokeStyle = `rgba(${lv === 3 ? '250,240,255' : lv === 2 ? '220,200,250' : '185,165,225'},${0.45 + 0.17 * lv})`;
              ctx.fillStyle = ctx.strokeStyle;
              const ex = sx + dx / 2, ey = sy + dy / 2;
              ctx.beginPath();
              ctx.moveTo(sx - dx / 2, sy - dy / 2);
              ctx.lineTo(ex, ey);
              ctx.stroke();
              ctx.beginPath();
              ctx.moveTo(ex - hd * Math.cos(a - 0.6), ey - hd * Math.sin(a - 0.6));
              ctx.lineTo(ex, ey);
              ctx.lineTo(ex - hd * Math.cos(a + 0.6), ey - hd * Math.sin(a + 0.6));
              // 段 3 は塗りの矢じり、段 1・2 は開いた矢じり（色だけに頼らない）
              if (lv === 3) { ctx.closePath(); ctx.fill(); } else ctx.stroke();
            }
            if (src) {
              const r = 3.2 * zk;
              ctx.beginPath();
              ctx.moveTo(sx, sy - r);
              ctx.lineTo(sx + r * 0.9, sy + r * 0.6);
              ctx.lineTo(sx - r * 0.9, sy + r * 0.6);
              ctx.closePath();
              ctx.lineWidth = 1;
              ctx.strokeStyle = 'rgba(40,10,60,0.9)';
              ctx.fillStyle = 'rgba(255,170,230,0.9)';
              ctx.fill();
              ctx.stroke();
            }
          }
        }
      }
      ctx.lineCap = 'butt';
    }

    // 表層海流（次の作業 12 周目: 水文タブから海流タブへ移した）。気候の計算値（currentU/V・sstAnomaly）をそのまま描く。
    // 矢印の長さ = 流れの速さ、形で暖寒を分ける（暖流 = 実線＋塗りの矢じり、寒流 = 破線＋開いた矢じり、偏りの小さい流れ = 細い灰色）
    if (lyr === 'currents') {
      const step = cam.zoom >= 3 ? 3 : cam.zoom >= 1.6 ? 4 : 6;
      const cl = wld.climate;
      const zk = Math.min(2, Math.sqrt(cam.zoom));
      for (let gy = Math.floor(step / 2); gy < grid.H; gy += step) {
        for (let gx = Math.floor(step / 2); gx < grid.W; gx += step) {
          const i = gy * grid.W + gx;
          if (wld.elevation[i] >= 0) continue;
          const u = cl.currentU[i];
          const v = cl.currentV[i];
          const m = Math.hypot(u, v);
          if (m < 0.08) continue;
          const an = cl.sstAnomaly[i];
          const warm = an > CURRENT_WARM, cold = an < -CURRENT_WARM;
          const k = 10 * Math.min(1.6, m) * zk;
          const dx = (u / m) * k;
          const dy = (-v / m) * k;
          const a = Math.atan2(dy, dx);
          const hd = 3.5 + 1.5 * zk;
          ctx.lineWidth = warm || cold ? 1.6 : 1;
          ctx.strokeStyle = warm ? 'rgba(255,196,170,0.95)' : cold ? 'rgba(170,220,255,0.95)' : 'rgba(225,232,240,0.55)';
          ctx.fillStyle = ctx.strokeStyle;
          ctx.setLineDash(cold ? [3, 2.5] : []);
          for (const x0 of tiles) {
            const sx = x0 + ((gx + 0.5) / grid.W) * tw;
            const sy = top + ((gy + 0.5) / grid.H) * th;
            if (sx < -20 || sx > w + 20 || sy < -20 || sy > h + 20) continue;
            const ex = sx + dx / 2, ey = sy + dy / 2;
            ctx.beginPath();
            ctx.moveTo(sx - dx / 2, sy - dy / 2);
            ctx.lineTo(ex, ey);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.moveTo(ex - hd * Math.cos(a - 0.55), ey - hd * Math.sin(a - 0.55));
            ctx.lineTo(ex, ey);
            ctx.lineTo(ex - hd * Math.cos(a + 0.55), ey - hd * Math.sin(a + 0.55));
            if (warm) { ctx.closePath(); ctx.fill(); } else ctx.stroke();
            ctx.setLineDash(cold ? [3, 2.5] : []);
          }
        }
      }
      ctx.setLineDash([]);
    }
    // 流れの粒子のための座標（描き直すたびに更新。粒子の重ね描きは別の層 currentsOverlay）
    viewRef.current = { tiles, top, tw, th, w, h, dpr: sizeRef.current.dpr, zoom: cam.zoom };
    clearParticlesRef.current();

    // プレート運動ベクトル
    if (lyr === 'tectonic') {
      const step = cam.zoom >= 3 ? 4 : 8;
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 1.2;
      for (let gy = step / 2; gy < grid.H; gy += step) {
        for (let gx = step / 2; gx < grid.W; gx += step) {
          const i = gy * grid.W + gx;
          const p = wld.plates[wld.plateId[i]];
          const lat = grid.rowLat[gy];
          const lon = grid.colLon[gx];
          const [vx, vy, vz] = plateVelocity(p, grid.vx[i], grid.vy[i], grid.vz[i]);
          const east = -Math.sin(lon) * vx + Math.cos(lon) * vy;
          const north = -Math.sin(lat) * Math.cos(lon) * vx - Math.sin(lat) * Math.sin(lon) * vy + Math.cos(lat) * vz;
          const k = 900 * Math.min(2, cam.zoom);
          const dx = east * k;
          const dy = -north * k;
          for (const x0 of tiles) {
            const sx = x0 + ((gx + 0.5) / grid.W) * tw;
            const sy = top + ((gy + 0.5) / grid.H) * th;
            if (sx < -20 || sx > w + 20 || sy < -20 || sy > h + 20) continue;
            ctx.beginPath();
            ctx.moveTo(sx, sy);
            ctx.lineTo(sx + dx, sy + dy);
            ctx.stroke();
            const a = Math.atan2(dy, dx);
            ctx.beginPath();
            ctx.moveTo(sx + dx, sy + dy);
            ctx.lineTo(sx + dx - 4 * Math.cos(a - 0.5), sy + dy - 4 * Math.sin(a - 0.5));
            ctx.lineTo(sx + dx - 4 * Math.cos(a + 0.5), sy + dy - 4 * Math.sin(a + 0.5));
            ctx.closePath();
            ctx.fill();
          }
        }
      }
    }

    // 交易路: 州の中心を結ぶ折れ線（海路は青の点線、陸路は茶の破線）。線幅は交易量
    if (lyr === 'political' && hist && showTradeRef.current && modeRef.current !== 'culture') {
      const k = tw / RENDER_W;
      const te = tradeAt(hist, yearRef.current);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let m = te.edges.length - 1; m >= 0; m--) {
        const e = te.edges[m];
        const [ax, ay] = provincePixel(hist, e.a);
        let [bx, by] = provincePixel(hist, e.b);
        // 日付変更線をまたぐ区間は連続した座標に直す
        if (bx - ax > RENDER_W / 2) bx -= RENDER_W;
        else if (ax - bx > RENDER_W / 2) bx += RENDER_W;
        const lw = (0.8 + 3 * e.flow) * Math.max(1, Math.sqrt(k));
        ctx.beginPath();
        for (const x0 of [tiles[0] - tw, ...tiles]) {
          const sx = x0 + ax * k, ex = x0 + bx * k;
          if (Math.max(sx, ex) < 0 || Math.min(sx, ex) > w) continue;
          ctx.moveTo(sx, top + ay * k);
          ctx.lineTo(ex, top + by * k);
        }
        // 下地の淡い縁取り（国の塗りの上でも読めるように）→ 破線
        ctx.setLineDash([]);
        ctx.lineWidth = lw + 2;
        ctx.strokeStyle = `rgba(250,240,215,${0.25 + 0.4 * e.flow})`;
        ctx.stroke();
        // 外洋の航路（次の作業 12 周目）は港と到着の州を結ぶ直線で、実際の帆走の経路（海流・風を含む最短の日数の経路）ではない。点を長めに空けて区別する
        ctx.setLineDash(e.ocean !== undefined ? [1, 7] : e.sea ? [2, 4] : [7, 4]);
        ctx.lineWidth = lw;
        ctx.strokeStyle = e.ocean !== undefined ? `rgba(0,105,120,${0.5 + 0.45 * e.flow})` : e.sea ? `rgba(20,55,130,${0.45 + 0.5 * e.flow})` : `rgba(130,25,10,${0.45 + 0.5 * e.flow})`;
        ctx.stroke();
      }
      ctx.setLineDash([]);
      // 交易の要衝（通行量の上位）: 金の菱形
      const hubs = Array.from(te.traffic, (v, i) => [v, i] as const).sort((a, b) => b[0] - a[0]).slice(0, 10);
      ctx.fillStyle = 'rgba(200,150,30,0.95)';
      ctx.strokeStyle = 'rgba(60,40,10,0.9)';
      ctx.lineWidth = 1;
      for (const [v, i] of hubs) {
        if (v < 0.5) continue;
        const [px, py] = provincePixel(hist, i);
        for (const x0 of tiles) {
          const sx = x0 + px * k, sy = top + py * k + 9;
          if (sx < -10 || sx > w + 10) continue;
          ctx.beginPath();
          ctx.moveTo(sx, sy - 4); ctx.lineTo(sx + 4, sy); ctx.lineTo(sx, sy + 4); ctx.lineTo(sx - 4, sy); ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
      }
    }

    // 交易品（塩）の流れ: 区間ごとの流量を矢印で（トグルで表示。計算値の経路に受け取った量を載せた近似: goodsFlow.ts）
    if (lyr === 'political' && hist && showGoodsRef.current) {
      const fl = saltFlows(hist, yearRef.current);
      if (fl && fl.edges.length) {
        const k = tw / RENDER_W;
        const maxT = fl.edges[0].tons;
        ctx.lineCap = 'round';
        for (const e of drawnEdges(fl)) {
          const r = e.tons / maxT;
          const [ax, ay] = provincePixel(hist, e.from);
          let [bx, by] = provincePixel(hist, e.to);
          if (bx - ax > RENDER_W / 2) bx -= RENDER_W;
          else if (ax - bx > RENDER_W / 2) bx += RENDER_W;
          const lw = (0.8 + 4 * Math.sqrt(r)) * Math.max(1, Math.sqrt(k));
          for (const x0 of [tiles[0] - tw, ...tiles]) {
            const sx = x0 + ax * k, ex = x0 + bx * k, sy = top + ay * k, ey = top + by * k;
            if (Math.max(sx, ex) < 0 || Math.min(sx, ex) > w) continue;
            ctx.beginPath();
            ctx.moveTo(sx, sy);
            ctx.lineTo(ex, ey);
            ctx.lineWidth = lw + 2;
            ctx.strokeStyle = 'rgba(30,30,40,0.55)';
            ctx.stroke();
            ctx.lineWidth = lw;
            ctx.strokeStyle = `rgba(250,250,255,${0.55 + 0.4 * r})`;
            ctx.stroke();
            // 矢じり（区間の中ほど、流れの向き）
            const a = Math.atan2(ey - sy, ex - sx);
            const mx = (sx + ex) / 2, my = (sy + ey) / 2, al = 3 + lw * 1.5;
            ctx.beginPath();
            ctx.moveTo(mx + al * Math.cos(a), my + al * Math.sin(a));
            ctx.lineTo(mx - al * Math.cos(a - 0.6), my - al * Math.sin(a - 0.6));
            ctx.lineTo(mx - al * Math.cos(a + 0.6), my - al * Math.sin(a + 0.6));
            ctx.closePath();
            ctx.fillStyle = 'rgba(250,250,255,0.95)';
            ctx.fill();
          }
        }
      }
    }

    // 帆走経路（次の作業 14 周目。表示専用）: 国家表示で国を選んだとき、その国が関わる記録した航路の往路・復路を、
    // 記録した組（fromSea / toSea）から復元した最短の帆走経路で描く（renderer/voyageRoutes.ts）。
    // 往路 = 濃い青緑の実線＋塗りの矢じり、復路 = 赤茶の破線＋開いた矢じり（色だけでなく線種・矢じりで分ける）
    if (lyr === 'political' && hist && modeRef.current === 'nation' && polityRef.current !== null) {
      const { lines } = voyageLines(hist, yearRef.current, polityRef.current);
      const k = tw / RENDER_W;
      const cellPx = tw / grid.W, cellPy = th / grid.H;
      const offs = [tiles[0] - tw, ...tiles, tiles[tiles.length - 1] + tw];
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const drawLeg = (cells: readonly number[], leg: 'out' | 'back') => {
        // 往路と復路が同じ海を通るときも両方見えるよう、進む向きの右へ少しずらす（表示の係数、仮置き）
        const shift = 1.6 * Math.max(1, Math.sqrt(k));
        for (const pl of pathPolylines(cells)) {
          const pts = pl.map(([x, y]) => [x * cellPx, y * cellPy] as [number, number]);
          for (const x0 of offs) {
            const xs = pts.map((p) => x0 + p[0]);
            if (Math.max(...xs) < -10 || Math.min(...xs) > w + 10) continue;
            const path = pts.map((p, n) => {
              const q = pts[Math.min(pts.length - 1, n + 1)], pp = pts[Math.max(0, n - 1)];
              const tx = q[0] - pp[0], ty = q[1] - pp[1], tl = Math.hypot(tx, ty) || 1;
              return [x0 + p[0] - (ty / tl) * shift, top + p[1] + (tx / tl) * shift] as [number, number];
            });
            ctx.beginPath();
            path.forEach(([x, y], n) => (n ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
            ctx.setLineDash([]);
            ctx.lineWidth = 4;
            ctx.strokeStyle = 'rgba(250,242,220,0.7)';
            ctx.stroke();
            ctx.setLineDash(leg === 'out' ? [] : [5, 3.5]);
            ctx.lineWidth = leg === 'out' ? 2 : 1.7;
            ctx.strokeStyle = leg === 'out' ? 'rgba(0,92,110,0.95)' : 'rgba(150,52,24,0.95)';
            ctx.stroke();
            ctx.setLineDash([]);
            // 矢じり: 経路の 1/3・2/3・終点（進む向き）
            ctx.fillStyle = ctx.strokeStyle;
            for (const t of [1 / 3, 2 / 3, 1]) {
              const n = Math.max(1, Math.min(path.length - 1, Math.round(t * (path.length - 1))));
              const [ex, ey] = path[n], [bx, by] = path[n - 1];
              const a = Math.atan2(ey - by, ex - bx), al = 6;
              ctx.beginPath();
              ctx.moveTo(ex - al * Math.cos(a - 0.5), ey - al * Math.sin(a - 0.5));
              ctx.lineTo(ex, ey);
              ctx.lineTo(ex - al * Math.cos(a + 0.5), ey - al * Math.sin(a + 0.5));
              if (leg === 'out') { ctx.closePath(); ctx.fill(); } else ctx.stroke();
            }
          }
        }
      };
      for (const L of lines) {
        if (L.out) drawLeg(L.out.cells, 'out');
        if (L.back) drawLeg(L.back.cells, 'back');
      }
      ctx.lineCap = 'butt';
    }

    // 言語・人類の移動の矢印（次の作業 16 周目。表示専用: renderer/migrationArrows.ts）: 民族・語族の表示のとき、表示年の記録から
    // 言語は MOVE_ARROWS.langWindow 年・人類は peopleWindow 年さかのぼった記録の変化を描く（新しいほど濃い。静止画でも読めるよう粒子とは別に常に描く）。
    // 種類は線種・矢じり（塗り / 開き）・起点の印（丸 / 四角）・直線か弧か（人類は弧）で分ける（色だけに頼らない）。語族の祖は二重丸（矢印なし）
    if (lyr === 'political' && hist && (modeRef.current === 'culture' || modeRef.current === 'family') && hist.snapshots.length && (st.showLangMoves || st.showPeopleMoves)) {
      const mv = movesAt(hist, yearRef.current);
      const zk = Math.max(1, Math.sqrt(tw / RENDER_W));
      const offs = [tiles[0] - tw, ...tiles, tiles[tiles.length - 1] + tw];
      const list = [...(st.showPeopleMoves ? mv.people : []), ...(st.showLangMoves ? mv.lang : [])].sort((a, b) => a.year - b.year);
      // 線の設定はこの区間だけ（後の国名・首都の描画の線の設定を変えない）
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const a of list) {
        if (a.from === a.to) continue;
        const sty = ARROW_STYLE[`${a.layer}:${a.kind}`];
        const g = arrowGeom(hist, a);
        const al = arrowAlpha(mv.year - a.year, a.layer === 'language' ? MOVE_ARROWS.langWindow : MOVE_ARROWS.peopleWindow);
        for (const x0 of offs) {
          const ax = x0 + g.ax * tw, ay = top + g.ay * th, bx = x0 + g.bx * tw, by = top + g.by * th, cx = x0 + g.cx * tw, cy = top + g.cy * th;
          if (Math.max(ax, bx, cx) < -20 || Math.min(ax, bx, cx) > w + 20) continue;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.quadraticCurveTo(cx, cy, bx, by);
          // 下地の淡い縁取り（民族の塗りの上でも読めるように）→ 種類の線
          ctx.setLineDash([]);
          ctx.lineWidth = sty.width * zk + 2.4;
          ctx.strokeStyle = `rgba(250,244,228,${(0.65 * al).toFixed(3)})`;
          ctx.stroke();
          ctx.setLineDash(sty.dash.map((d) => d * zk));
          ctx.lineWidth = sty.width * zk;
          ctx.strokeStyle = `rgba(${sty.rgb},${(0.95 * al).toFixed(3)})`;
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = ctx.strokeStyle;
          // 矢じり（終点の向き = 制御点 → 終点）
          const ang = Math.atan2(by - cy, bx - cx), hl = (5 + 1.5 * sty.width) * zk;
          ctx.beginPath();
          ctx.moveTo(bx - hl * Math.cos(ang - 0.5), by - hl * Math.sin(ang - 0.5));
          ctx.lineTo(bx, by);
          ctx.lineTo(bx - hl * Math.cos(ang + 0.5), by - hl * Math.sin(ang + 0.5));
          if (sty.head === 'filled') { ctx.closePath(); ctx.fill(); } else ctx.stroke();
          // 起点の印: 分化 = 丸（元の民族の故地）、植民で持ち込まれた言葉 = 四角（港の州）
          if (sty.start === 'circle') {
            ctx.beginPath();
            ctx.arc(ax, ay, 2.6 * zk, 0, Math.PI * 2);
            ctx.lineWidth = 1.2;
            ctx.stroke();
          } else if (sty.start === 'square') {
            const r = 2.4 * zk;
            ctx.fillRect(ax - r, ay - r, 2 * r, 2 * r);
          }
        }
      }
      if (st.showLangMoves) {
        ctx.lineWidth = 1.4;
        for (const r of mv.roots) {
          const c = hist.map.provinces[r.province]?.center;
          if (c === undefined) continue;
          const al = arrowAlpha(mv.year - r.year, MOVE_ARROWS.langWindow);
          const gx = c % grid.W, gy = (c - gx) / grid.W;
          ctx.strokeStyle = `rgba(60,30,10,${(0.9 * al).toFixed(3)})`;
          for (const x0 of tiles) {
            const sx = x0 + ((gx + 0.5) / grid.W) * tw, sy = top + ((gy + 0.5) / grid.H) * th;
            if (sx < -10 || sx > w + 10) continue;
            for (const rr of [3, 6]) {
              ctx.beginPath();
              ctx.arc(sx, sy, rr * zk, 0, Math.PI * 2);
              ctx.stroke();
            }
          }
        }
      }
      ctx.restore();
    }

    // 宗教の伝播の矢印（次の作業 18 周目。表示専用: renderer/migrationArrows.ts faithAt）: 宗教の表示のとき、表示年の記録から FAITH_ARROWS.window 年
    // さかのぼった州の代表宗教の変化を描く（新しいほど濃い。粒子とは別に常に描く）。種類は線種・矢じり・起点の菱形（白抜き / 塗り）で分ける。
    // 成立は三角（改革派は白抜き）、国教化は首都の白抜きの四角（どちらも矢印なし）
    if (lyr === 'political' && hist && modeRef.current === 'religion' && hist.snapshots.length && st.showFaithMoves) {
      const fa = faithAt(hist, yearRef.current);
      const zk = Math.max(1, Math.sqrt(tw / RENDER_W));
      const offs = [tiles[0] - tw, ...tiles, tiles[tiles.length - 1] + tw];
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const a of [...fa.arrows].sort((x, y) => x.year - y.year)) {
        if (a.from === a.to) continue;
        const sty = ARROW_STYLE[`faith:${a.kind}`];
        const g = arrowGeom(hist, a);
        const al = arrowAlpha(fa.year - a.year, FAITH_ARROWS.window);
        for (const x0 of offs) {
          const ax = x0 + g.ax * tw, ay = top + g.ay * th, bx = x0 + g.bx * tw, by = top + g.by * th;
          if (Math.max(ax, bx) < -20 || Math.min(ax, bx) > w + 20) continue;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
          ctx.setLineDash([]);
          ctx.lineWidth = sty.width * zk + 2.4;
          ctx.strokeStyle = `rgba(250,244,228,${(0.65 * al).toFixed(3)})`;
          ctx.stroke();
          ctx.setLineDash(sty.dash.map((d) => d * zk));
          ctx.lineWidth = sty.width * zk;
          ctx.strokeStyle = `rgba(${sty.rgb},${(0.95 * al).toFixed(3)})`;
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = ctx.strokeStyle;
          const ang = Math.atan2(by - ay, bx - ax), hl = (5 + 1.5 * sty.width) * zk;
          ctx.beginPath();
          ctx.moveTo(bx - hl * Math.cos(ang - 0.5), by - hl * Math.sin(ang - 0.5));
          ctx.lineTo(bx, by);
          ctx.lineTo(bx - hl * Math.cos(ang + 0.5), by - hl * Math.sin(ang + 0.5));
          if (sty.head === 'filled') { ctx.closePath(); ctx.fill(); } else ctx.stroke();
          // 起点の菱形: 交易路 = 白抜き（隣の州）、国教・植民地 = 塗り（首都の州）
          const r = 3 * zk;
          ctx.beginPath();
          ctx.moveTo(ax, ay - r); ctx.lineTo(ax + r, ay); ctx.lineTo(ax, ay + r); ctx.lineTo(ax - r, ay); ctx.closePath();
          ctx.lineWidth = 1.2;
          if (sty.start === 'diamond') ctx.fill();
          else { ctx.fillStyle = `rgba(244,232,204,${al.toFixed(3)})`; ctx.fill(); }
          ctx.stroke();
        }
      }
      ctx.lineWidth = 1.4;
      for (const m of fa.marks) {
        const c = hist.map.provinces[m.province]?.center;
        if (c === undefined) continue;
        const al = arrowAlpha(fa.year - m.year, FAITH_ARROWS.window);
        const gx = c % grid.W, gy = (c - gx) / grid.W;
        ctx.strokeStyle = `rgba(60,30,10,${(0.9 * al).toFixed(3)})`;
        ctx.fillStyle = ctx.strokeStyle;
        for (const x0 of tiles) {
          const sx = x0 + ((gx + 0.5) / grid.W) * tw, sy = top + ((gy + 0.5) / grid.H) * th;
          if (sx < -10 || sx > w + 10) continue;
          const s2 = 6 * zk;
          ctx.beginPath();
          if (m.kind === 'adopt') ctx.rect(sx - s2 * 0.75, sy - s2 * 0.75, s2 * 1.5, s2 * 1.5);
          else { ctx.moveTo(sx, sy - s2); ctx.lineTo(sx + s2 * 0.9, sy + s2 * 0.7); ctx.lineTo(sx - s2 * 0.9, sy + s2 * 0.7); ctx.closePath(); }
          if (m.kind === 'founded') ctx.fill();
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // 国名と首都
    if (lyr === 'political' && hist) {
      const yr = yearRef.current;
      const k = tw / RENDER_W;
      const placed: [number, number, number, number][] = [];
      const mode = modeRef.current;
      const labels = polityLabels(hist, yr, mode);
      // 主要国は大きく太く、小国は拡大したときだけ細く小さく描く。主要国を先に置いて重なりで負けないようにする
      const tiers = mode === 'nation' ? polityTiers(hist, yr) : null;
      if (tiers) labels.sort((a, b) => (tiers.get(a.id) === 'major' ? 0 : 1) - (tiers.get(b.id) === 'major' ? 0 : 1) || b.provinces - a.provinces);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      // 古地図の国名: 小さめ・縁取りなし・字間を広く。主要国は刻字系＋明朝のやや太字、小国は古書系＋明朝の細字
      for (const L of labels) {
        if (visible && !visible.has(L.id)) continue;
        const tier = tiers?.get(L.id);
        const size0 = Math.min(mode === 'nation' ? (tier === 'major' ? 26 : 20) : 18, (4 + 2.4 * Math.sqrt(L.provinces)) * k * 1.15 * (tier === 'major' ? 1.15 : tier === 'minor' ? 0.85 : 1));
        if (size0 < 9 || (L.provinces < 3 && size0 < 11) || (tier === 'minor' && k < 1.3)) continue;
        // 中位の国名だけ最小の大きさを持ち上げる（主要国より大きくはならない: 主要国の上限 26・中位の上限 20）
        const size = tier === 'minor' || tier === 'major' ? size0 : Math.max(size0, MIDDLE_MIN_PX);
        const title = mode === 'culture' ? hist.cultures[L.id].name : mode === 'family' ? familyName(hist, L.id) : mode === 'religion' ? faithLabel(hist, L.id, yr) : polityTitleOf(hist, L.id, yr);
        ctx.font = tier === 'minor' ? `500 ${size.toFixed(1)}px ${FONT_OLDBOOK}` : `${tier === 'major' ? WEIGHT_MAJOR : WEIGHT_MIDDLE} ${size.toFixed(1)}px ${FONT_ENGRAVE}`;
        // 字間: 主要国は古地図らしく広く取るが、離しすぎると 1 字ずつ地形に紛れるので少し詰める。中位の国は語のまとまりで読めるよう狭く
        const spacing = size * (tier === 'major' ? 0.26 : 0.12);
        const tw2 = spacedWidth(ctx, title, spacing);
        for (const x0 of tiles) {
          const sx = x0 + L.x * k;
          const sy = top + L.y * k;
          if (sx < -tw2 || sx > w + tw2 || sy < -20 || sy > h + 20) continue;
          const box: [number, number, number, number] = [sx - tw2 / 2, sy - size / 2, sx + tw2 / 2, sy + size / 2];
          if (placed.some((b) => b[0] < box[2] && box[0] < b[2] && b[1] < box[3] && box[1] < b[3])) continue;
          placed.push(box);
          ctx.fillStyle = mode === 'nation' && polityRef.current === L.id ? '#8a1c12' : mode === 'religion' ? 'rgba(40,30,72,0.88)' : tier === 'minor' ? INK_MINOR : tier === 'major' ? INK_MAJOR : INK_MIDDLE;
          spacedText(ctx, title, sx, sy, spacing);
        }
      }
      // 首都（古地図の都の印: 小さな丸に点）
      const snap = snapshotAt(hist, yr);
      const counts = new Map(labels.map((L) => [L.id, L.provinces]));
      const rr = Math.max(2.2, Math.min(4, 1.6 * k));
      snap.capital.forEach((cap, id) => {
        if (mode !== 'nation' || cap < 0 || ((counts.get(id) ?? 0) < 3 && k < 1.3) || (visible && !visible.has(id))) return;
        const [px, py] = provincePixel(hist, cap);
        const selCap = polityRef.current === id;
        for (const x0 of tiles) {
          const sx = x0 + px * k;
          const sy = top + py * k;
          if (sx < -10 || sx > w + 10 || sy < -10 || sy > h + 10) continue;
          ctx.lineWidth = selCap ? 1.6 : 1.1;
          ctx.strokeStyle = selCap ? '#8a1c12' : 'rgba(52,34,20,0.85)';
          ctx.fillStyle = 'rgba(244,232,204,0.9)';
          ctx.beginPath();
          ctx.arc(sx, sy, rr, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = selCap ? '#8a1c12' : 'rgba(52,34,20,0.9)';
          ctx.beginPath();
          ctx.arc(sx, sy, rr * 0.38, 0, Math.PI * 2);
          ctx.fill();
          // 首都名: 拡大したときだけ丸印の傍に古書体の小さな字で（国名を先に置き、重なるなら首都名を省く）
          if (!capitalLabelShown({ mode, zoom: cam.zoom, scale: k, tier: tiers?.get(id), selected: selCap })) continue;
          const name = cityNameOf(cap, provinceName(hist, cap, yr).name);
          const size = Math.min(13, 9 + 1.2 * k);
          ctx.font = `italic 500 ${size.toFixed(1)}px ${FONT_OLDBOOK}`;
          const spacing = size * 0.06;
          const cw = spacedWidth(ctx, name, spacing);
          const at = placeCapitalLabel(sx, sy, rr, cw, size, placed);
          if (!at) continue;
          placed.push(at.box);
          ctx.fillStyle = selCap ? '#8a1c12' : INK_MINOR;
          spacedText(ctx, name, at.x + cw / 2, at.y, spacing);
        }
      });
      // 都市（首都でない適合地。次の作業 10 周目）: 首都名よりさらに拡大したときだけ、小さな点と細い字で。
      // 国名 ＞ 首都名 ＞ 都市名の順に置き、重なるなら都市名（と点）を省く。基準は CITY_LABEL（mapStatus.ts、仮置き）
      if (mode === 'nation' && cityLabelShown({ mode, zoom: cam.zoom, scale: k, selected: polityRef.current !== null })) {
        const cr = Math.max(1.4, rr * 0.55);
        const size = Math.min(11.5, 8 + 1 * k);
        ctx.font = `400 ${size.toFixed(1)}px ${FONT_OLDBOOK}`;
        const spacing = size * 0.04;
        // 首都の丸印にも重ねない（首都の印は placed に積んでいないので、ここで足す）
        const capBoxes: [number, number, number, number][] = [];
        snap.capital.forEach((cap) => {
          if (cap < 0) return;
          const [px, py] = provincePixel(hist, cap);
          for (const x0 of tiles) { const sx = x0 + px * k, sy = top + py * k; capBoxes.push([sx - rr, sy - rr, sx + rr, sy + rr]); }
        });
        placed.push(...capBoxes);
        for (const c of cityLabels(hist, yr)) {
          if (visible && !visible.has(c.polity)) continue;
          const sel = polityRef.current === c.polity;
          if (!cityLabelShown({ mode, zoom: cam.zoom, scale: k, selected: sel })) continue;
          const [px, py] = provincePixel(hist, c.province);
          const name = cityNameOf(c.province, c.name);
          const cw = spacedWidth(ctx, name, spacing);
          for (const x0 of tiles) {
            const sx = x0 + px * k;
            const sy = top + py * k;
            if (sx < -10 || sx > w + 10 || sy < -10 || sy > h + 10) continue;
            const dot: [number, number, number, number] = [sx - cr, sy - cr, sx + cr, sy + cr];
            if (placed.some((b) => b[0] < dot[2] && dot[0] < b[2] && b[1] < dot[3] && dot[1] < b[3])) continue;
            const at = placeCapitalLabel(sx, sy, cr, cw, size, [...placed, dot]);
            if (!at) continue;
            placed.push(dot, at.box);
            ctx.fillStyle = sel ? '#8a1c12' : 'rgba(52,34,20,0.85)';
            ctx.beginPath();
            ctx.arc(sx, sy, cr, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = sel ? '#8a1c12' : INK_MINOR;
            spacedText(ctx, name, at.x + cw / 2, at.y, spacing);
          }
        }
      }
      ctx.textAlign = 'start';
      ctx.textBaseline = 'alphabetic';
    }

    // 記録した地点（AI 対話で保存した都市など）
    const recs = Object.values(recordsRef.current);
    if (recs.length) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.font = `500 12px ${FONT_OLDBOOK}`;
      for (const r of recs) {
        for (const x0 of tiles) {
          const sx = x0 + ((r.gx + 0.5) / grid.W) * tw;
          const sy = top + ((r.gy + 0.5) / grid.H) * th;
          if (sx < -40 || sx > w + 40 || sy < -20 || sy > h + 20) continue;
          ctx.fillStyle = '#facc15';
          ctx.strokeStyle = 'rgba(30,20,5,0.9)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.rect(sx - 4, sy - 4, 8, 8);
          ctx.fill();
          ctx.stroke();
          const label = r.fields.name?.value;
          if (label) {
            ctx.fillStyle = 'rgba(40,28,20,0.95)';
            spacedText(ctx, label, sx, sy - 6, 1.5);
          }
        }
      }
      ctx.textAlign = 'start';
      ctx.textBaseline = 'alphabetic';
    }

    // 遷都の旧首都と新首都（次の作業 43 周目）: 区画の輪郭・輪・語で示し、破線の矢印で結ぶ（線は移った向きで、道筋ではない）
    if (hist && hl?.kind === 'capitals' && polityRef.current !== null) {
      const [ax, ay] = provincePixel(hist, hl.pair.from), [bx0, by] = provincePixel(hist, hl.pair.to);
      const bx = bx0 - Math.round((bx0 - ax) / RENDER_W) * RENDER_W;
      const mark = (sx: number, sy: number, text: string, color: string, up: boolean) => {
        for (const [c, lw] of [['rgba(255,255,255,0.95)', 5], [color, 2.4]] as const) {
          ctx.strokeStyle = c; ctx.lineWidth = lw;
          ctx.beginPath(); ctx.arc(sx, sy, 9, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.font = '700 12px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
        ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(255,255,255,0.95)';
        ctx.strokeText(text, sx, up ? sy - 15 : sy + 25);
        ctx.fillStyle = color; ctx.fillText(text, sx, up ? sy - 15 : sy + 25);
      };
      ctx.save();
      for (const p of [hl.pair.from, hl.pair.to]) {
        const ol = provinceOutline(hist, p);
        if (ol) for (const x0 of tiles) ctx.drawImage(ol.canvas, x0 + ol.x0 * s, top + ol.y0 * s, ol.canvas.width * s, ol.canvas.height * s);
      }
      for (const x0 of tiles) {
        const x1 = x0 + ax * s, y1 = top + ay * s, x2 = x0 + bx * s, y2 = top + by * s, d = Math.hypot(x2 - x1, y2 - y1);
        if (Math.max(x1, x2) < -60 || Math.min(x1, x2) > w + 60) continue;
        if (d > 26) {
          const ux = (x2 - x1) / d, uy = (y2 - y1) / d, tx = x2 - ux * 12, ty = y2 - uy * 12;
          for (const [c, lw] of [['rgba(255,255,255,0.9)', 5], ['#5b2a86', 2]] as const) {
            ctx.strokeStyle = c; ctx.lineWidth = lw;
            ctx.setLineDash(lw > 2 ? [] : [6, 4]);
            ctx.beginPath(); ctx.moveTo(x1 + ux * 12, y1 + uy * 12); ctx.lineTo(tx, ty); ctx.stroke();
            ctx.setLineDash([]);
            ctx.beginPath(); ctx.moveTo(tx - ux * 9 - uy * 5, ty - uy * 9 + ux * 5); ctx.lineTo(tx, ty); ctx.lineTo(tx - ux * 9 + uy * 5, ty - uy * 9 - ux * 5); ctx.stroke();
          }
        }
        // 近い組でも語が重ならないように、北側は上・南側は下に書く
        mark(x1, y1, '旧首都', '#334155', y1 <= y2);
        mark(x2, y2, '新首都', '#9f1239', y2 < y1);
      }
      ctx.restore();
    }

    // 教科書から移ってきた場所（次の作業 46 周目）: 区画の輪郭と輪
    if (hist && hl?.kind === 'book' && hl.id >= 0) {
      const [ax, ay] = provincePixel(hist, hl.id), ol = provinceOutline(hist, hl.id);
      ctx.save();
      for (const x0 of tiles) {
        if (ol) ctx.drawImage(ol.canvas, x0 + ol.x0 * s, top + ol.y0 * s, ol.canvas.width * s, ol.canvas.height * s);
        for (const [c, lw] of [['rgba(255,255,255,0.95)', 5.5], ['#9f1239', 2.6]] as const) { ctx.strokeStyle = c; ctx.lineWidth = lw; ctx.beginPath(); ctx.arc(x0 + ax * s, top + ay * s, 12, 0, Math.PI * 2); ctx.stroke(); }
      }
      ctx.restore();
    }

    // 提示中の分岐点の対象地域: 輪郭と目印（カードを出している間、地図で場所がわかるように）
    if (pend && hist) {
      const ol = provinceOutline(hist, pend.province);
      const [px, py] = provincePixel(hist, pend.province);
      for (const x0 of tiles) {
        if (ol) ctx.drawImage(ol.canvas, x0 + ol.x0 * s, top + ol.y0 * s, ol.canvas.width * s, ol.canvas.height * s);
        const sx = x0 + px * s, sy = top + py * s;
        if (sx < -40 || sx > w + 40) continue;
        for (const [r, c, lw] of [[14, 'rgba(255,255,255,0.95)', 4], [14, '#e11d48', 2], [5, '#e11d48', 2]] as const) {
          ctx.strokeStyle = c;
          ctx.lineWidth = lw;
          ctx.beginPath();
          ctx.arc(sx, sy, r, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.font = '700 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(255,255,255,0.95)';
        ctx.strokeText('分岐の対象', sx, sy - 20);
        ctx.fillStyle = '#be123c';
        ctx.fillText('分岐の対象', sx, sy - 20);
        ctx.textAlign = 'start';
      }
    }

    // 選択地点
    const sel = selRef.current;
    if (sel) {
      for (const x0 of tiles) {
        const sx = x0 + ((sel.gx + 0.5) / grid.W) * tw;
        const sy = top + ((sel.gy + 0.5) / grid.H) * th;
        if (sx < -20 || sx > w + 20) continue;
        // 紙の地図では白の縁が見えないので、墨の縁に朱の輪
        ctx.strokeStyle = paperLike ? 'rgba(40,25,15,0.8)' : '#fff';
        ctx.lineWidth = paperLike ? 3.2 : 2;
        ctx.beginPath();
        ctx.arc(sx, sy, 7, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = '#f43f5e';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sx, sy, 7, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }, []);

  const requestDraw = useCallback(() => {
    if (!frameRef.current) frameRef.current = requestAnimationFrame(draw);
  }, [draw]);
  requestDrawRef.current = requestDraw;

  // レイヤー画像の生成（重い処理は 1 フレーム遅延）
  useEffect(() => {
    if (!world) return;
    const l = effectiveLayer(layer);
    if (hasLayerCanvas(world, l)) {
      imgRef.current = getLayerCanvas(world, l);
      requestDraw();
      return;
    }
    setRendering(true);
    const id = setTimeout(() => {
      imgRef.current = getLayerCanvas(world, l);
      setRendering(false);
      requestDraw();
    }, 20);
    return () => clearTimeout(id);
  }, [world, layer, requestDraw]);

  useEffect(() => requestDraw(), [selected, records, requestDraw]);
  const mapFilter = useWorldStore((s) => s.mapFilter);
  const sessionRev = useWorldStore((s) => s.sessionRev);
  const focus = useWorldStore((s) => s.focus);
  // 狭い画面で教科書から場所を見ている間は、矢印の凡例が印を覆うので出さない（印を消すと出る。次の作業 46 周目）
  const highlight = useWorldStore((s) => s.highlight);
  useEffect(() => requestDraw(), [history, year, polity, showTrade, showGoods, politicalMode, mapFilter, sessionRev, highlight, showLangMoves, showPeopleMoves, showFaithMoves, requestDraw]);
  // 「対象地域を見る」: その地点を中心に拡大する
  useEffect(() => {
    if (!focus) return;
    // 右に選択カード、下に年表があるので、見えている範囲（左寄り・上寄り）の中央に対象を置く
    const { w, h } = sizeRef.current;
    const st = useWorldStore.getState();
    const cardsOpen = !!st.session?.pending && !st.cardsCollapsed;
    // 見えている範囲: 国の詳細の小窓（動かせるので、今ある場所を測る）を除いた広い側、右に選択カードか引き出し、下に操作バー
    const right = cardsOpen ? Math.min(480, w * 0.48) : st.drawer ? 352 : 0;
    const barH = parseFloat(wrapRef.current?.style.getPropertyValue('--bar-h') || '0') || 0;
    const box = wrapRef.current?.getBoundingClientRect(), pop = document.querySelector('[data-nation-popup]')?.getBoundingClientRect();
    const popX = box && pop && pop.width > 0 ? { left: pop.left - box.left, right: pop.right - box.left } : null;
    const sx = freeCenterX(w - right, popX);
    // fit: 2 地点が、空いている幅・高さの 6 割に収まる倍率。離れていなければ、今の倍率（2.5 倍以上）のまま（仮置き）
    const room = 2 * Math.min(sx, w - right - sx);
    const zoom = focus.fit
      ? Math.max(MIN_ZOOM, Math.min(Math.max(2.5, camRef.current.zoom), Math.min((room * 0.6) / Math.max(1, focus.fit.w), ((h - barH) * 0.6) / Math.max(1, focus.fit.h)) / viewScale(1, h, RENDER_H)))
      : Math.max(camRef.current.zoom, focus.zoom);
    const sc = viewScale(zoom, h, RENDER_H);
    const sy = (h - barH - 16) / 2;
    camRef.current = { cx: focus.x + (w / 2 - sx) / sc, cy: focus.y + (h / 2 - sy) / sc, zoom };
    requestDraw();
  }, [focus, requestDraw]);

  // リサイズ
  useEffect(() => {
    const el = wrapRef.current;
    const canvas = canvasRef.current;
    if (!el || !canvas) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      sizeRef.current = { w: r.width, h: r.height, dpr };
      canvas.width = Math.max(1, Math.round(r.width * dpr));
      canvas.height = Math.max(1, Math.round(r.height * dpr));
      canvas.style.width = `${r.width}px`;
      canvas.style.height = `${r.height}px`;
      requestDraw();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [requestDraw]);

  // 海流の流れの粒子（次の作業 12 周目）: 表層海流（currentU/V）の向きと速さで粒子を流し、軌跡を薄く残す。
  // 表示のみ（Math.random は粒子の出現位置だけに使い、世界・歴史の計算には触れない）。止めるときは凡例のボタン（既定は「視差効果を減らす」設定に従う）
  useEffect(() => {
    const cv = overlayRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const clear = () => {
      const { w, h, dpr } = sizeRef.current;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.max(1, Math.round(w * dpr));
        cv.height = Math.max(1, Math.round(h * dpr));
        cv.style.width = `${w}px`;
        cv.style.height = `${h}px`;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
    };
    clearParticlesRef.current = clear;
    clear();
    const wld = world;
    if (!wld || layer !== 'currents' || !animateCurrents) return;
    const grid = getGrid();
    const cl = wld.climate;
    const ocean = (x: number, y: number) => {
      const gy = Math.floor(y), gx = ((Math.floor(x) % grid.W) + grid.W) % grid.W;
      return gy >= 0 && gy < grid.H && wld.elevation[gy * grid.W + gx] < 0;
    };
    /** 粒子の位置の流れ（格子のセルの値の双線形補間） */
    const flow = (x: number, y: number): [number, number] => {
      const x0 = Math.floor(x - 0.5), y0 = Math.max(0, Math.min(grid.H - 2, Math.floor(y - 0.5)));
      const fx = x - 0.5 - x0, fy = Math.max(0, Math.min(1, y - 0.5 - y0));
      let u = 0, v = 0;
      for (const [dx, dy, wgt] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]] as const) {
        const i = (y0 + dy) * grid.W + (((x0 + dx) % grid.W) + grid.W) % grid.W;
        u += cl.currentU[i] * wgt;
        v += cl.currentV[i] * wgt;
      }
      return [u, v];
    };
    const COUNT = 2400;
    const px = new Float32Array(COUNT), py = new Float32Array(COUNT), age = new Float32Array(COUNT);
    const spawn = (k: number) => {
      for (let t = 0; t < 20; t++) {
        const x = Math.random() * grid.W, y = 2 + Math.random() * (grid.H - 4);
        if (ocean(x, y)) { px[k] = x; py[k] = y; age[k] = Math.random() * 120; return; }
      }
      age[k] = 999;
    };
    for (let k = 0; k < COUNT; k++) spawn(k);
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      // 30 fps に抑える（描画の負荷）
      if (now - last < 33) return;
      last = now;
      const vw = viewRef.current;
      if (!vw) return;
      const { tiles, top, tw, th, w, h, dpr, zoom } = vw;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // 軌跡を少しずつ消す
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = 'rgba(0,0,0,0.12)';
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'source-over';
      ctx.lineWidth = 1.1 * Math.min(1.8, Math.sqrt(zoom));
      ctx.strokeStyle = 'rgba(240,248,255,0.8)';
      ctx.beginPath();
      // 1 フレームで進むセル数 = 速さ × 係数（成分 1 ≈ 0.5 m/s。見やすさのための時間の縮尺で、速さの比は保つ）
      const STEP = 0.09;
      for (let k = 0; k < COUNT; k++) {
        if (age[k] > 140 || !ocean(px[k], py[k])) { spawn(k); continue; }
        const [u, v] = flow(px[k], py[k]);
        const lat = (0.5 - py[k] / grid.H) * Math.PI;
        const nx = px[k] + (u * STEP) / Math.max(0.2, Math.cos(lat));
        const ny = py[k] - v * STEP;
        age[k]++;
        if (Math.hypot(u, v) < 0.05 || !ocean(nx, ny)) { age[k] = 999; continue; }
        for (const x0 of tiles) {
          const sx = x0 + (px[k] / grid.W) * tw, sy = top + (py[k] / grid.H) * th;
          const ex = x0 + (nx / grid.W) * tw, ey = top + (ny / grid.H) * th;
          if (Math.max(sx, ex) < 0 || Math.min(sx, ex) > w || Math.max(sy, ey) < 0 || Math.min(sy, ey) > h) continue;
          if (Math.abs(ex - sx) > tw / 2) continue;
          ctx.moveTo(sx, sy);
          ctx.lineTo(ex, ey);
        }
        px[k] = (nx + grid.W) % grid.W;
        py[k] = ny;
      }
      ctx.stroke();
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      clear();
    };
  }, [world, layer, animateCurrents]);

  // マナの流動の粒子（次の作業 14 周目）: 地表放出 emission × 面積に比例した確率で湧き、卓越風で運ばれる大気中マナの輸送の速さ
  // （computeMana と同じ換算: renderer/manaFlow.ts airVelocityAt）で流れ、重みが大気中マナの除去率 λ（散逸＋洗い落とし＋生物の吸収。
  // airLossAt）で exp(−λ × 経過時間) に薄れて消える。表示のみ（Math.random は出現位置だけ）。海流の粒子と同じ層を使い、
  // タブは排他（このタブ以外では何もしない。後始末で層を消す）。止めるときは凡例のボタン（既定は「視差効果を減らす」設定に従う）
  useEffect(() => {
    const cv = overlayRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const clear = () => {
      const { w, h, dpr } = sizeRef.current;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.max(1, Math.round(w * dpr));
        cv.height = Math.max(1, Math.round(h * dpr));
        cv.style.width = `${w}px`;
        cv.style.height = `${h}px`;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
    };
    const wld = world;
    if (!wld || layer !== 'arcane' || !animateMana) return;
    clearParticlesRef.current = clear;
    clear();
    const grid = getGrid();
    const mf = manaFlowField(wld);
    if (!(mf.total > 0)) return () => clear();
    const COUNT = MANA_FLOW.count;
    const px = new Float32Array(COUNT), py = new Float32Array(COUNT), age = new Float32Array(COUNT), wt = new Float32Array(COUNT);
    const spawn = (k: number, scatter: boolean) => {
      const c = spawnCell(mf, Math.random());
      if (c < 0) { age[k] = Infinity; return; }
      const gx = c % grid.W, gy = (c - gx) / grid.W;
      px[k] = gx + Math.random();
      py[k] = gy + Math.random();
      wt[k] = 1;
      // 起動直後に全粒子が同時に湧いて同時に消えないよう、最初だけ年齢をばらす（重みは 1 から）
      age[k] = scatter ? Math.floor(Math.random() * MANA_FLOW.maxAge * 0.5) : 0;
    };
    for (let k = 0; k < COUNT; k++) spawn(k, true);
    /** 重みの段（4 段に束ねて描く: 段ごとに 1 本のパス。描画の負荷の上限） */
    const BANDS = 4;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < MANA_FLOW.frameMs) return;
      last = now;
      const vw = viewRef.current;
      if (!vw) return;
      const { tiles, top, tw, th, w, h, dpr, zoom } = vw;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = 'rgba(0,0,0,0.1)';
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'source-over';
      const paths = Array.from({ length: BANDS }, () => new Path2D());
      const dt = MANA_FLOW.dt;
      for (let k = 0; k < COUNT; k++) {
        if (age[k] > MANA_FLOW.maxAge || wt[k] < MANA_FLOW.minWeight || py[k] < 1 || py[k] > grid.H - 1) { spawn(k, false); continue; }
        const [vx, vy] = airVelocityAt(wld, px[k], py[k]);
        const nx = px[k] + vx * dt, ny = py[k] + vy * dt;
        const lam = airLossAt(wld, px[k], py[k]);
        const band = Math.min(BANDS - 1, Math.floor(wt[k] * BANDS));
        wt[k] *= Math.exp(-lam * dt);
        age[k]++;
        if (Math.hypot(vx, vy) * dt < 0.002) continue; // 凪: 動かないので描かない（薄れはする）
        for (const x0 of tiles) {
          const sx = x0 + (px[k] / grid.W) * tw, sy = top + (py[k] / grid.H) * th;
          const ex = x0 + (nx / grid.W) * tw, ey = top + (ny / grid.H) * th;
          if (Math.max(sx, ex) < 0 || Math.min(sx, ex) > w || Math.max(sy, ey) < 0 || Math.min(sy, ey) > h) continue;
          if (Math.abs(ex - sx) > tw / 2) continue;
          paths[band].moveTo(sx, sy);
          paths[band].lineTo(ex, ey);
        }
        px[k] = (nx + grid.W) % grid.W;
        py[k] = ny;
      }
      // 重みの段: 明るさと太さの両方で濃淡を示す（色だけに頼らない）
      const zw = Math.min(1.8, Math.sqrt(zoom));
      for (let b = 0; b < BANDS; b++) {
        const f = (b + 1) / BANDS;
        ctx.lineWidth = (0.5 + 1.1 * f) * zw;
        ctx.strokeStyle = `rgba(${Math.round(200 + 55 * f)},${Math.round(160 + 90 * f)},255,${(0.25 + 0.6 * f).toFixed(2)})`;
        ctx.stroke(paths[b]);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      clear();
    };
  }, [world, layer, animateMana]);

  // 言語・人類の移動の矢印の上を流れる粒子（次の作業 16 周目）: 地図に描いた矢印（movesAt。表示年の窓の中の記録の変化）と同じ一覧の
  // 起点 → 終点を MOVE_ANIM.periodMs で 1 周する点（言語 = 丸、人類 = 菱形）。表示のみ（乱数は使わない。位相は州の番号で決める）。
  // 表示年は毎コマ読み直すので、再生・年送り・年の直接指定のどれでもその年の矢印に切り替わる。海流・マナの粒子と同じ層を使うが、
  // タブが排他（政治タブの民族・語族の表示のときだけ動く）なので重ならない。止めるときは凡例のボタン（既定は「視差効果を減らす」設定に従う）
  useEffect(() => {
    const cv = overlayRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const clear = () => {
      const { w, h, dpr } = sizeRef.current;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.max(1, Math.round(w * dpr));
        cv.height = Math.max(1, Math.round(h * dpr));
        cv.style.width = `${w}px`;
        cv.style.height = `${h}px`;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
    };
    const wld = world;
    // 宗教の表示（18 周目）では宗教の矢印の粒子（小さな四角）を、民族・語族の表示では言語・人の粒子を流す（場面が排他なので重ならない）
    const faithMode = politicalMode === 'religion';
    if (!wld || layer !== 'political' || !animateMoves) return;
    if (faithMode ? !showFaithMoves : (politicalMode !== 'culture' && politicalMode !== 'family') || (!showLangMoves && !showPeopleMoves)) return;
    clearParticlesRef.current = clear;
    clear();
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < MOVE_ANIM.frameMs) return;
      last = now;
      clear();
      const vw = viewRef.current;
      const hist = historyRef.current;
      if (!vw || !hist || hist.world !== wld || !hist.snapshots.length) return;
      const { tiles, top, tw, th, w, h, dpr, zoom } = vw;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const zk = Math.min(1.8, Math.sqrt(zoom));
      const offs = [tiles[0] - tw, ...tiles, tiles[tiles.length - 1] + tw];
      let mvYear: number;
      let list: (ReturnType<typeof movesAt>['lang'][number] | ReturnType<typeof movesAt>['people'][number] | ReturnType<typeof faithAt>['arrows'][number])[];
      if (faithMode) {
        const fa = faithAt(hist, yearRef.current);
        mvYear = fa.year;
        list = fa.arrows;
      } else {
        const mv = movesAt(hist, yearRef.current);
        mvYear = mv.year;
        list = [...(showPeopleMoves ? mv.people : []), ...(showLangMoves ? mv.lang : [])];
      }
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(250,244,228,0.9)';
      for (const a of list) {
        if (a.from === a.to) continue;
        const sty = ARROW_STYLE[`${a.layer}:${a.kind}`];
        const g = arrowGeom(hist, a);
        const t = (now / MOVE_ANIM.periodMs + ((a.from * 37 + a.to * 101) % 97) / 97) % 1;
        const [px, py] = pointOn(g, t);
        const al = arrowAlpha(mvYear - a.year, a.layer === 'faith' ? FAITH_ARROWS.window : a.layer === 'language' ? MOVE_ARROWS.langWindow : MOVE_ARROWS.peopleWindow);
        ctx.fillStyle = `rgba(${sty.rgb},${al.toFixed(3)})`;
        for (const x0 of offs) {
          const sx = x0 + px * tw, sy = top + py * th;
          if (sx < -6 || sx > w + 6 || sy < -6 || sy > h + 6) continue;
          ctx.beginPath();
          if (a.layer === 'people') {
            const r = 3.4 * zk;
            ctx.moveTo(sx, sy - r); ctx.lineTo(sx + r, sy); ctx.lineTo(sx, sy + r); ctx.lineTo(sx - r, sy); ctx.closePath();
          } else if (a.layer === 'faith') {
            const r = 2.2 * zk;
            ctx.rect(sx - r, sy - r, 2 * r, 2 * r);
          } else {
            ctx.arc(sx, sy, 2.2 * zk, 0, Math.PI * 2);
          }
          ctx.fill();
          ctx.stroke();
        }
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      clear();
    };
  }, [world, layer, animateMoves, politicalMode, showLangMoves, showPeopleMoves, showFaithMoves]);

  // 地図の文字の書体（ウェブフォント）が読み込めたら描き直す。Canvas は CSS と違って書体の到着で自動では描き直さないので、
  // 先に読み込みを頼み、読み込みが終わるたび（和文は字の範囲ごとに分けて届く）に描き直す
  useEffect(() => {
    const fonts = document.fonts;
    if (!fonts) return;
    let alive = true;
    const redraw = () => {
      if (alive) requestDraw();
    };
    Promise.allSettled(MAP_FONTS.map((f) => fonts.load(f, 'Aa国王帝ア'))).then(redraw);
    fonts.ready.then(redraw);
    fonts.addEventListener?.('loadingdone', redraw);
    return () => {
      alive = false;
      fonts.removeEventListener?.('loadingdone', redraw);
    };
  }, [requestDraw]);

  // ホイールズーム（passive: false）
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      const { w, h } = sizeRef.current;
      const factor = Math.exp(-e.deltaY * 0.0015);
      camRef.current = zoomAround(camRef.current, e.clientX - r.left, e.clientY - r.top, factor, w, h, RENDER_W, RENDER_H);
      requestDraw();
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [requestDraw]);

  const drag = useRef<{ x: number; y: number; sx: number; sy: number; moved: boolean } | null>(null);

  const updateHover = (sx: number, sy: number) => {
    const wld = worldRef.current;
    if (!wld) return;
    const { w, h } = sizeRef.current;
    const { mx, my } = screenToMap(camRef.current, sx, sy, w, h, RENDER_W, RENDER_H);
    if (my < 0 || my >= RENDER_H) {
      setHover(null);
      return;
    }
    const t = buildTerrain(wld);
    const px = Math.min(t.W - 1, Math.floor((mx / RENDER_W) * t.W));
    const py = Math.min(t.H - 1, Math.floor((my / RENDER_H) * t.H));
    const grid = getGrid();
    const gx = Math.floor((mx / RENDER_W) * grid.W) % grid.W;
    const gy = Math.min(grid.H - 1, Math.floor((my / RENDER_H) * grid.H));
    setHover({
      lon: (mx / RENDER_W) * 360 - 180,
      lat: 90 - (my / RENDER_H) * 180,
      elevation: t.elevation[py * t.W + px],
      plate: wld.plateId[gy * grid.W + gx],
      temperature: t.temperature[py * t.W + px],
      precipitation: t.precipitation[py * t.W + px],
      koppen: t.lake[py * t.W + px] ? -1 : t.koppen[py * t.W + px],
      mana: wld.mana.index[gy * grid.W + gx],
    });
  };

  return (
    <div ref={wrapRef} className="relative min-w-0 flex-1 overflow-hidden bg-[#d9c7a4]">
      <canvas
        ref={canvasRef}
        className="block cursor-grab touch-none active:cursor-grabbing"
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false };
        }}
        onPointerMove={(e) => {
          const r = (e.target as HTMLElement).getBoundingClientRect();
          const d = drag.current;
          if (d) {
            const { h } = sizeRef.current;
            const s = viewScale(camRef.current.zoom, h, RENDER_H);
            camRef.current = {
              ...camRef.current,
              cx: camRef.current.cx - (e.clientX - d.x) / s,
              cy: camRef.current.cy - (e.clientY - d.y) / s,
            };
            d.x = e.clientX;
            d.y = e.clientY;
            if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 4) d.moved = true;
            requestDraw();
          }
          updateHover(e.clientX - r.left, e.clientY - r.top);
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          if (!d || d.moved || !worldRef.current) return;
          const r = (e.target as HTMLElement).getBoundingClientRect();
          const { w, h } = sizeRef.current;
          const { mx, my } = screenToMap(camRef.current, e.clientX - r.left, e.clientY - r.top, w, h, RENDER_W, RENDER_H);
          if (my < 0 || my >= RENDER_H) return;
          const grid = getGrid();
          const cgx = Math.floor((mx / RENDER_W) * grid.W) % grid.W;
          const cgy = Math.min(grid.H - 1, Math.floor((my / RENDER_H) * grid.H));
          const hist = historyRef.current;
          if (layerRef.current === 'political' && hist && hist.world === worldRef.current) {
            const prov = hist.map.cellProvince[cgy * grid.W + cgx];
            const o = prov >= 0 ? snapshotAt(hist, yearRef.current).owner[prov] : -1;
            // ポップアップは押した点の近くに出す（視線を地図から大きく動かさない）
            selectPolity(o >= 0 ? o : null, { x: e.clientX - r.left, y: e.clientY - r.top });
            if (o >= 0) {
              select({ gx: cgx, gy: cgy });
              return;
            }
          }
          // 国の地図以外: 地点のデータを右の引き出しに出す（選択カードを出している間は、カードを優先して開かない）。国の地図で国以外を押すと、国の詳細を閉じるだけ
          const st = useWorldStore.getState();
          const onNations = layerRef.current === 'political' && !!hist && hist.world === worldRef.current;
          if (!onNations && (!st.session?.pending || st.cardsCollapsed)) st.setDrawer('point');
          select({
            gx: cgx,
            gy: cgy,
          });
        }}
        onPointerLeave={() => setHover(null)}
      />

      <canvas ref={overlayRef} className="pointer-events-none absolute left-0 top-0" aria-hidden="true" />

      {hover && (
        <div className="pointer-events-none absolute left-1/2 top-3 z-10 -translate-x-1/2 whitespace-nowrap rounded-full bg-slate-950/85 px-3 py-1 font-mono text-[11px] text-slate-200 shadow">
          {fmtLat(hover.lat)} {fmtLon(hover.lon)} · {fmtElevation(hover.elevation)} ·{' '}
          {hover.koppen === -1 ? '湖' : hover.elevation < 0 ? terrainClass(hover.elevation) : KOPPEN_INFO[hover.koppen].name} ·{' '}
          {hover.temperature.toFixed(1)}°C
          {hover.elevation >= 0 && ` · ${Math.round(hover.precipitation).toLocaleString()} mm/年`} · マナ {hover.mana.toFixed(1)} · プレート #{hover.plate}
        </div>
      )}
      {layerRef.current === 'climate' && (
        <div className="pointer-events-none absolute right-3 top-3 rounded-xl bg-slate-950/90 p-2 text-[10px] text-slate-200 shadow">
          <div className="mb-1 font-semibold text-slate-300">ケッペン気候区分</div>
          {Object.values(Koppen)
            .filter((k) => k !== Koppen.Ocean)
            .map((k) => (
              <div key={k} className="flex items-center gap-1.5 leading-4">
                <span className="inline-block h-2.5 w-3.5 rounded-sm" style={{ background: `rgb(${KOPPEN_INFO[k].color.join(',')})` }} />
                <span className="w-7 font-mono text-slate-400">{KOPPEN_INFO[k].code}</span>
                {KOPPEN_INFO[k].name}
              </div>
            ))}
        </div>
      )}
      {layerRef.current === 'hydrology' && (
        <div className="pointer-events-none absolute right-3 top-3 space-y-1 rounded-xl bg-slate-950/90 p-2 text-[10px] text-slate-200 shadow">
          <div className="font-semibold text-slate-300">水文</div>
          <div className="flex items-center gap-1.5"><span className="inline-block h-2 w-5 rounded-sm bg-gradient-to-r from-[#5c4c38] to-[#1e6a7e]" />年降水量（乾燥 → 湿潤）</div>
          <div className="flex items-center gap-1.5"><span className="inline-block h-2 w-5 rounded-sm bg-[#a83c30]" />海の暖色: 海面水温 +（暖流の沿岸）</div>
          <div className="flex items-center gap-1.5"><span className="inline-block h-2 w-5 rounded-sm bg-[#1a6eb0]" />海の寒色: 海面水温 −（寒流・湧昇の沿岸）</div>
          <div className="flex items-center gap-1.5"><span className="inline-block h-0.5 w-5 bg-[#78dcff]" />大河川（流量で線幅 0.8〜3px）</div>
          <div className="text-slate-400">海流の向き・速さは「海流」タブ</div>
        </div>
      )}
      {layerRef.current === 'currents' && (
        <div className="absolute right-3 top-3 max-w-[16rem] space-y-1 rounded-xl bg-slate-950/90 p-2 text-[10px] text-slate-200 shadow" data-testid="currents-legend">
          <div className="font-semibold text-slate-300">表層海流（風成循環）</div>
          <div className="flex items-center gap-1.5">
            <svg width="22" height="8" aria-hidden="true"><line x1="1" y1="4" x2="16" y2="4" stroke="#ffc4aa" strokeWidth="1.6" /><path d="M15 1 L21 4 L15 7 Z" fill="#ffc4aa" /></svg>
            暖流（実線・塗りの矢じり。海面水温 +0.8°C 超）
          </div>
          <div className="flex items-center gap-1.5">
            <svg width="22" height="8" aria-hidden="true"><line x1="1" y1="4" x2="16" y2="4" stroke="#aadcff" strokeWidth="1.6" strokeDasharray="3 2.5" /><path d="M15 1 L21 4 L15 7" fill="none" stroke="#aadcff" strokeWidth="1.6" /></svg>
            寒流（破線・開いた矢じり。−0.8°C 未満）
          </div>
          <div className="flex items-center gap-1.5">
            <svg width="22" height="8" aria-hidden="true"><line x1="1" y1="4" x2="16" y2="4" stroke="#e1e8f0" strokeWidth="1" /><path d="M15 1 L21 4 L15 7" fill="none" stroke="#e1e8f0" strokeWidth="1" /></svg>
            暖寒の偏りが小さい流れ
          </div>
          <div>矢印の長さ = 流れの速さ（成分 1 ≈ 0.5 m/s、仮置き）。海の色 = 海面水温偏差（赤 = 暖・青 = 寒）</div>
          <div className="text-slate-400">亜熱帯環流（赤道海流 → 西岸境界流 → 偏西風海流 → 東岸境界流）・亜寒帯環流・周極流を緯度と海盆の形から計算。深層循環・季節変動は計算していない。地点を押すと内訳</div>
          <button
            type="button"
            className="pointer-events-auto mt-0.5 rounded-full border border-slate-600 px-2 py-0.5 text-[10px] text-slate-200 hover:bg-slate-800"
            aria-pressed={animateCurrents}
            onClick={() => setAnimateCurrents(!animateCurrents)}
          >
            {animateCurrents ? '流れの動きを止める' : '流れを動かす'}
          </button>
        </div>
      )}
      {detailBusy && !rendering && (
        <div className="pointer-events-none absolute left-1/2 top-11 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-slate-950/80 px-2.5 py-1 text-[11px] text-slate-300 shadow">
          <LoaderCircle className="h-3 w-3 animate-spin text-sky-400" />
          拡大部分を高精細化中…
        </div>
      )}
      {layerRef.current === 'arcane' && (
        <div className="pointer-events-none absolute right-3 top-3 max-w-[17rem] space-y-1 rounded-xl bg-slate-950/90 p-2 text-[10px] text-slate-200 shadow" data-testid="mana-legend">
          <div className="font-semibold text-slate-300">マナ</div>
          <div className="flex items-center gap-1.5">
            <span className="inline-block h-2 w-10 rounded-sm" style={{ background: 'linear-gradient(90deg,#120c22,#462282,#963cc8,#dc6ee6,#96e6ff,#f5faff)' }} />
            体感マナ指数（希薄 → 魔境）
          </div>
          <div className="flex items-center gap-1.5"><span className="inline-block h-0.5 w-5 bg-[#aaf0ff]" />地脈（プレート境界の破砕帯）</div>
          <div className="flex items-center gap-1.5"><span className="inline-block h-2 w-5 rounded-sm" style={{ background: 'repeating-linear-gradient(45deg,#eb3c32 0 2px,transparent 2px 5px)' }} />魔物の脅威</div>
          <div className="flex items-center gap-1.5"><span className="text-[#ebc8ff]">◆</span>魔石の鉱床</div>
          <div className="flex items-center gap-1.5"><span className="text-[#ffe68c]">◎</span>ホットスポット</div>
          <div className="mt-1 border-t border-slate-700 pt-1 font-semibold text-slate-300">風で運ばれる大気中マナ</div>
          <div className="flex items-center gap-1.5">
            <svg width="22" height="10" aria-hidden="true"><path d="M11 1 L18 8 L4 8 Z" fill="#ffaae6" stroke="#280a3c" strokeWidth="1" /></svg>
            地表放出（地殻から大気へ）の上位 1.5% のセル
          </div>
          <div className="flex items-center gap-1.5">
            <svg width="22" height="10" aria-hidden="true">
              <line x1="1" y1="5" x2="15" y2="5" stroke="#b9a5e1" strokeWidth="1.15" /><path d="M12 2 L16 5 L12 8" fill="none" stroke="#b9a5e1" strokeWidth="1.15" />
            </svg>
            →
            <svg width="22" height="10" aria-hidden="true">
              <line x1="1" y1="5" x2="17" y2="5" stroke="#faf0ff" strokeWidth="2.25" /><path d="M14 1 L21 5 L14 9 Z" fill="#faf0ff" />
            </svg>
            大気中マナ濃度の段（上位 40% / 15% / 4%。太さ・矢じり・明るさ）
          </div>
          <div>矢印の向き = 卓越風（大気中マナを運ぶ向きとして計算している風）、長さ = 輸送の速さ</div>
          <div className="text-slate-400">
            粒子: 地表放出 × 面積に比例して湧き、卓越風の輸送の速さで流れ、大気中の散逸・降水による洗い落とし・生物の吸収の率（沈着と吸収の計算値 ÷ 大気中マナ濃度 ＋ 散逸率）で薄れて消える。明るく太いほど重みが残っている。地殻内の拡散と、沈着後の川・土壌・結晶化は粒子にしていない
          </div>
          <button
            type="button"
            className="pointer-events-auto mt-0.5 rounded-full border border-slate-600 px-2 py-0.5 text-[10px] text-slate-200 hover:bg-slate-800"
            aria-pressed={animateMana}
            onClick={() => setAnimateMana(!animateMana)}
          >
            {animateMana ? 'マナの流れの動きを止める' : 'マナの流れを動かす'}
          </button>
        </div>
      )}
      {voyage && (voyage.lines.length > 0 || voyage.legacy > 0) && (
        <div className={`pointer-events-none absolute bottom-16 right-3 max-w-[18rem] space-y-1 rounded-xl bg-[#f4e8cc]/95 p-2 text-[10px] text-[#3a2814] shadow ${highlight?.kind === 'book' ? 'max-sm:hidden' : ''}`} data-testid="voyage-legend">
          <div className="font-semibold">外洋の帆走経路（記録した航路）</div>
          <div className="flex items-center gap-1.5">
            <svg width="24" height="8" aria-hidden="true"><line x1="1" y1="4" x2="17" y2="4" stroke="#005c6e" strokeWidth="2" /><path d="M16 1 L22 4 L16 7 Z" fill="#005c6e" /></svg>
            往路（実線・塗りの矢じり）
          </div>
          <div className="flex items-center gap-1.5">
            <svg width="24" height="8" aria-hidden="true"><line x1="1" y1="4" x2="17" y2="4" stroke="#963418" strokeWidth="1.7" strokeDasharray="5 3.5" /><path d="M16 1 L22 4 L16 7" fill="none" stroke="#963418" strokeWidth="1.7" /></svg>
            復路（破線・開いた矢じり）
          </div>
          {voyage.lines.map((L: VoyageLine) => (
            <div key={`${L.fromSea}>${L.toSea}`}>
              {L.year}年 {L.stage === 'discover' ? '発見' : '植民'}: {cityNameOf(L.from, provinceName(history!, L.from, L.year).name)} → {cityNameOf(L.to, provinceName(history!, L.to, L.year).name)}
              {' '}往路 {L.out ? `${L.out.days.toFixed(1)} 日・${Math.round(L.out.km / 100) * 100} km` : '経路を復元できず'} / 復路 {L.back ? `${L.back.days.toFixed(1)} 日・${Math.round(L.back.km / 100) * 100} km` : '経路を復元できず'}
            </div>
          ))}
          <div className="text-[#6a5238]">
            線は、記録した往復の組（港の海岸の同じ地点と到着の海岸の同じ地点）の最短日数の帆走経路を、海流と卓越風の計算値から開くたびに作り直したもの（経路を足し合わせた日数・距離は記録値と同じ）。往路と復路が同じ海を通るときは見分けられるよう少しずらして描く。交易路の外洋の点線は港と到着の区画を結ぶ直線のまま
          </div>
          {voyage.omitted > 0 && <div className="text-[#6a5238]">ほかに {voyage.omitted} 組（線は省略）</div>}
          {voyage.legacy > 0 && <div className="text-[#6a5238]">組が記録されていない古い版の記録 {voyage.legacy} 件は線を描かない</div>}
          {/* 次の作業 17 周目: 漂着は航路ではない（帰りの航路が成り立たない）ので線を描かない。この国の漂着の件数だけ書く */}
          {(() => {
            const d = (history?.drifts ?? []).filter((x) => x.year <= year && x.polity === polity).length;
            return d > 0 ? <div className="text-[#6a5238]">漂着 {d} 件（帰りの航路が成り立たない先。航路ではないので線は描かない）</div> : null;
          })()}
        </div>
      )}
      {moves && (
        <div className={`pointer-events-none absolute bottom-16 right-3 max-w-[19rem] space-y-1 rounded-xl bg-[#f4e8cc]/95 p-2 text-[10px] text-[#3a2814] shadow ${highlight?.kind === 'book' ? 'max-sm:hidden' : ''}`} data-testid="moves-legend">
          <div className="font-semibold">言語と人の移動（{moves.year} 年の記録まで）</div>
          <div className="flex flex-wrap gap-1">
            <button type="button" className={MOVE_BTN} aria-pressed={showLangMoves} onClick={() => setShowLangMoves(!showLangMoves)}>
              {showLangMoves ? '言語の移動を隠す' : '言語の移動を出す'}
            </button>
            <button type="button" className={MOVE_BTN} aria-pressed={showPeopleMoves} onClick={() => setShowPeopleMoves(!showPeopleMoves)}>
              {showPeopleMoves ? '人の移動を隠す' : '人の移動を出す'}
            </button>
          </div>
          {showLangMoves && (
            <>
              <div className="mt-1 border-t border-[#c8b48c] pt-1 font-semibold">言語（区画の民族の 10 年ごとの記録の変化。{MOVE_ARROWS.langWindow} 年前まで）</div>
              {(Object.keys(LANG_LABEL) as LangMoveKind[]).map((k) => (
                <div key={k} className="flex items-center gap-1.5"><MoveSample k={`language:${k}`} />{LANG_LABEL[k]}</div>
              ))}
              <div className="flex items-center gap-1.5">
                <svg width="26" height="12" aria-hidden="true" className="shrink-0"><circle cx="12" cy="6" r="2.5" fill="none" stroke="#3c1e0a" strokeWidth="1.2" /><circle cx="12" cy="6" r="5" fill="none" stroke="#3c1e0a" strokeWidth="1.2" /></svg>
                語族の祖が現れた区画（祖なので由来の記録はない。矢印なし）
              </div>
              <div className="text-[#6a5238]">
                矢印 {moves.lang.length} 本{moves.langTotal > moves.lang.length ? `（ほかに ${moves.langTotal - moves.lang.length} 本は省略。新しい順に ${MOVE_ARROWS.maxLang} 本まで）` : ''}。
                由来を記録で辿れない変化 {moves.unknown} 件は矢印を引かない{moves.splitMembers > 0 ? `。分化で一緒に新しい民族になった隣の区画 ${moves.splitMembers} 区画は建国の区画への矢印に含める` : ''}
              </div>
              <div className="text-[#6a5238]">
                {moves.farmingRecorded
                  ? '農耕の伝播は、歴史の計算が記録した伝わった元の区画から引く。同化は、モデルが起点の区画を決めていない（陸で接する区画に支配国の言葉を話す区画があるという条件だけ）ので、条件を満たす隣の区画から決まった順で 1 つ選んで引く（同じ国 → 人口の多い区画 → 番号の小さい区画）'
                  : '農耕の伝播・同化は、どの隣の区画から伝わったかを記録していないので、条件を満たす隣の区画から決まった順で 1 つ選んで引く（農耕: 始まりが最も早い区画、同化: 同じ国 → 人口の多い区画 → 番号の小さい区画）'}
              </div>
            </>
          )}
          {showPeopleMoves && (
            <>
              <div className="mt-1 border-t border-[#c8b48c] pt-1 font-semibold">人（外洋の航路の記録。{MOVE_ARROWS.peopleWindow} 年前まで）</div>
              {(Object.keys(PEOPLE_LABEL) as PeopleMoveKind[]).map((k) => (
                <div key={k} className="flex items-center gap-1.5"><MoveSample k={`people:${k}`} />{PEOPLE_LABEL[k]}</div>
              ))}
              <div className="text-[#6a5238]">
                矢印 {moves.people.length} 本{moves.peopleTotal > moves.people.length ? `（ほかに ${moves.peopleTotal - moves.people.length} 本は省略）` : ''}。
                区画の間で人口を動かす計算はないので、人の移動として描くのは外洋の航路の記録（発見・植民）だけ。移った人数は計算していない。線は港と到着の区画を結ぶ弧で、実際の帆走の経路は国家表示で国を選ぶと出る
              </div>
            </>
          )}
          <div className="text-[#6a5238]">新しい記録ほど濃く、窓の端ほど薄い。動きは矢印の起点から終点へ流れる点（言語 = 丸、人 = 菱形）</div>
          <button type="button" className={MOVE_BTN} aria-pressed={animateMoves} onClick={() => setAnimateMoves(!animateMoves)}>
            {animateMoves ? '移動の動きを止める' : '移動を動かす'}
          </button>
        </div>
      )}
      {faith && (
        <div className={`pointer-events-none absolute bottom-16 right-3 max-w-[19rem] space-y-1 rounded-xl bg-[#f4e8cc]/95 p-2 text-[10px] text-[#3a2814] shadow ${highlight?.kind === 'book' ? 'max-sm:hidden' : ''}`} data-testid="faith-legend">
          <div className="font-semibold">宗教の伝播（区画の代表宗教の 10 年ごとの記録の変化。{faith.year} 年の記録から {FAITH_ARROWS.window} 年前まで）</div>
          <button type="button" className={MOVE_BTN} aria-pressed={showFaithMoves} onClick={() => setShowFaithMoves(!showFaithMoves)}>
            {showFaithMoves ? '宗教の伝播を隠す' : '宗教の伝播を出す'}
          </button>
          {showFaithMoves && (
            <>
              {(Object.keys(FAITH_LABEL) as FaithMoveKind[]).map((k) => (
                <div key={k} className="flex items-center gap-1.5"><MoveSample k={`faith:${k}`} />{FAITH_LABEL[k]}</div>
              ))}
              {(Object.keys(FAITH_MARK_LABEL) as FaithMarkKind[]).map((k) => (
                <div key={k} className="flex items-center gap-1.5"><FaithMarkSample k={k} />{FAITH_MARK_LABEL[k]}</div>
              ))}
              <div className="text-[#6a5238]">
                矢印 {faith.arrows.length} 本{faith.total > faith.arrows.length ? `（ほかに ${faith.total - faith.arrows.length} 本は省略。新しい順に ${FAITH_ARROWS.max} 本まで）` : ''}。
                由来を記録で辿れない変化 {faith.unknown} 件は矢印を引かない
              </div>
              <div className="text-[#6a5238]">
                {faith.recorded
                  ? `矢印は、歴史の計算が区画の宗教を書き換えた時に記録した経路と起点の区画から引く（交易路: 伝わった元の隣の区画、国教・植民地: 首都の区画）。経路の内訳は交易路 ${faith.byKind.trade} 本・国教 ${faith.byKind.state} 本・植民地 ${faith.byKind.colony} 本。`
                  : '交易路の伝播は、どの隣の区画から伝わったかを記録していないので、条件を満たす隣の区画から決まった順で 1 つ選んで引く（境の障壁が低い区画 → 人口の多い区画 → 番号の小さい区画）。'}
                {!faith.recorded && faith.alsoState > 0 ? `うち ${faith.alsoState} 本は国教の条件も満たす（交易路と国教のどちらで変わったかは記録にないので、交易路として引く）。` : ''}
                記録は区画ごとの代表宗教だけで、信徒や宣教師の人数、改宗の進み具合は計算していない
              </div>
              <div className="text-[#6a5238]">新しい記録ほど濃く、窓の端ほど薄い。動きは矢印の起点から終点へ流れる点（宗教 = 小さな四角）</div>
              <button type="button" className={MOVE_BTN} aria-pressed={animateMoves} onClick={() => setAnimateMoves(!animateMoves)}>
                {animateMoves ? '移動の動きを止める' : '移動を動かす'}
              </button>
            </>
          )}
        </div>
      )}
      {world && <ControlBar />}
      {layerRef.current === 'political' && <BookPlaceBar />}
      {layerRef.current === 'political' && <NationPopup />}
      {history && history.world === world && <DecisionCards />}
      <div className="pointer-events-none absolute bottom-3 right-3 rounded-full bg-slate-950/70 px-2.5 py-0.5 text-[10px] text-slate-400">
        ドラッグで移動・ホイールで拡大・クリックで国や地点を選ぶ
      </div>

      {(busy || rendering || !world) && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-slate-950/30">
          <div className="paper sheet flex items-center gap-2 rounded-full px-4 py-2 text-sm text-slate-200">
            <LoaderCircle className="h-4 w-4 animate-spin text-sky-400" />
            {busy ?? (rendering ? '高解像度レンダリング中…' : '準備中…')}
          </div>
        </div>
      )}
    </div>
  );
}
