// 統計タブ: 超大陸の分裂の巻き戻し再生（次の作業 55 周目）。表示だけで、世界・歴史・保存は変えない。両方のフェーズで見られる
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, Rewind } from 'lucide-react';
import { useWorldStore } from '../store/useWorldStore';
import type { Vec3, World } from '../types/world';
import { getGrid } from '../engine/sphere';
import { plateTracks, REPLAY_CONT, replayFrame, replayMyr, replaySteps, type PlateTrack, type ReplayFrame } from '../engine/paleoReplay';
import { fmtPct } from './format';
import { BTN, SectionTitle } from './ui';

/** 操作バーのボタンから、この欄へ送るための id */
export const BREAKUP_ID = 'breakup-replay';
/** 1 コマ（500 万年）を見せる時間 [ms]。全体で 5〜6 秒（遅い端末では 1 コマの計算の分だけ延びる） */
const FRAME_MS = 100;
/** 大陸を載せたプレートの陸の色（大陸地殻の多い順）。記号も併記するので色だけに頼らない */
const LAND: [number, number, number][] = [[226, 170, 92], [116, 182, 128], [208, 128, 138], [146, 160, 222], [190, 186, 98], [98, 184, 190], [200, 146, 206], [222, 146, 104]];
const OTHER: [number, number, number] = [150, 150, 150];
const SEA: [number, number, number] = [22, 40, 66];
const SCALE = 3;
/** 記号の丸の半径 [画素] */
const DOT = 19;

const oku = (myr: number) => `${(myr / 100).toFixed(2)} 億年`;
const colorOf = (tracks: PlateTrack[], plate: number) => {
  const k = tracks.findIndex((t) => t.plate === plate);
  return k < 0 ? OTHER : LAND[k % LAND.length];
};

/** 地図の画素の位置（SphereGrid.vecToIndex と同じ図法。セルの中の端数まで使う） */
function toXY(v: Vec3): [number, number] {
  const g = getGrid();
  const lon = Math.atan2(v[1], v[0]), lat = Math.asin(Math.max(-1, Math.min(1, v[2])));
  return [((lon + Math.PI) / (Math.PI * 2)) * g.W * SCALE, (0.5 - lat / Math.PI) * g.H * SCALE];
}

function drawFrame(cv: HTMLCanvasElement, f: ReplayFrame, tracks: PlateTrack[], coast: Float32Array | null) {
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  const g = getGrid();
  const small = document.createElement('canvas');
  small.width = g.W;
  small.height = g.H;
  const sctx = small.getContext('2d')!;
  const img = sctx.createImageData(g.W, g.H);
  for (let i = 0; i < g.N; i++) {
    const c = colorOf(tracks, f.plateId[i]);
    const land = f.crust[i] >= REPLAY_CONT;
    for (let k = 0; k < 3; k++) img.data[i * 4 + k] = land ? c[k] : SEA[k] + 0.2 * (c[k] - SEA[k]);
    img.data[i * 4 + 3] = 255;
  }
  sctx.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small, 0, 0, cv.width, cv.height);
  // 隣のセルと値が違う辺をなぞる（プレートの境界・今の海岸線）
  const edges = (differs: (a: number, b: number) => boolean) => {
    ctx.beginPath();
    for (let y = 0; y < g.H; y++) for (let x = 0; x < g.W; x++) {
      const i = y * g.W + x;
      if (differs(i, y * g.W + ((x + 1) % g.W))) { ctx.moveTo((x + 1) * SCALE, y * SCALE); ctx.lineTo((x + 1) * SCALE, (y + 1) * SCALE); }
      if (y + 1 < g.H && differs(i, i + g.W)) { ctx.moveTo(x * SCALE, (y + 1) * SCALE); ctx.lineTo((x + 1) * SCALE, (y + 1) * SCALE); }
    }
    ctx.stroke();
  };
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.6)';
  edges((a, b) => f.plateId[a] !== f.plateId[b]);
  if (coast) {
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgb(20,20,20)';
    edges((a, b) => coast[a] >= 0 !== coast[b] >= 0);
  }
  /** 位置の列を結ぶ（地図の左右の端をまたぐ所は切る） */
  const line = (pts: [number, number][]) => {
    ctx.beginPath();
    pts.forEach(([x, y], n) => (n > 0 && Math.abs(x - pts[n - 1][0]) < cv.width / 2 ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
  };
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // 始まりからここまでの道のり（点線）
  ctx.setLineDash([3, 8]);
  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgb(255,255,255)';
  if (f.myr > 0) for (const t of tracks) line(Array.from({ length: 25 }, (_, n) => toXY(t.at((f.myr * n) / 24))));
  ctx.setLineDash([]);
  // 記号の丸と、その縁から出る動きの矢印（向き = 地図の上でこの先動く向き、長さ = 速さ）。地図の端では丸が切れないように内側へ寄せる
  const inside = (v: number, max: number) => Math.max(DOT + 1, Math.min(max - DOT - 1, v));
  const marks = tracks.map((t) => {
    const [x, y] = toXY(t.at(f.myr)), [x2, y2] = toXY(t.at(f.myr + 5));
    const dx = ((x2 - x + cv.width * 1.5) % cv.width) - cv.width / 2;
    return { t, x: inside(x, cv.width), y: inside(y, cv.height), a: Math.atan2(y2 - y, dx), len: DOT + 14 + 12 * t.cmPerYear };
  });
  for (const [w, color] of [[11, 'rgb(20,20,20)'], [6, 'rgb(255,255,255)']] as const) {
    ctx.lineWidth = w;
    ctx.strokeStyle = color;
    for (const { x, y, a, len } of marks) {
      const x1 = x + len * Math.cos(a), y1 = y + len * Math.sin(a);
      line([[x, y], [x1, y1]]);
      line([[x1 - 15 * Math.cos(a - 0.6), y1 - 15 * Math.sin(a - 0.6)], [x1, y1], [x1 - 15 * Math.cos(a + 0.6), y1 - 15 * Math.sin(a + 0.6)]]);
    }
  }
  ctx.font = 'bold 30px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const { t, x, y } of marks) {
    ctx.fillStyle = 'rgb(20,20,20)';
    ctx.beginPath();
    ctx.arc(x, y, DOT, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgb(255,255,255)';
    ctx.fillText(t.label, x, y + 2);
  }
}

export function BreakupReplaySection() {
  const world = useWorldStore((s) => s.world);
  if (!world) return null;
  return (
    <section id={BREAKUP_ID} data-testid="breakup-replay" className="scroll-mt-2 space-y-2">
      <SectionTitle>超大陸からの分裂（巻き戻し再生）</SectionTitle>
      {world.paleo ? (
        <Replay key={`${world.params.seed}|${world.params.terrainVersion}|${world.params.plateCount}|${world.params.driftMyr}`} world={world} />
      ) : (
        <p className="text-[11px] leading-snug text-slate-400">この大陸は、超大陸の分裂を計算しない前の版の地形で作ったものなので、再生できる記録がありません。</p>
      )}
    </section>
  );
}

export function Replay({ world }: { world: World }) {
  const paleo = world.paleo!;
  const replay = paleo.replay;
  const m = paleo.metrics;
  const last = replaySteps(replay);
  const [step, setStep] = useState(last);
  /** 動かしている向き（0 = 止まっている）。押すまで動かさない */
  const [dir, setDir] = useState<-1 | 0 | 1>(0);
  const shown = useWorldStore((s) => s.drawer === 'stats');
  const ref = useRef<HTMLCanvasElement>(null);
  const cache = useRef(new Map<number, ReplayFrame>());
  const tracks = useMemo(() => plateTracks(replay), [replay]);
  const myr = replayMyr(replay, step);
  const atEnd = step === last;

  useEffect(() => {
    if (!shown || !ref.current) return;
    let f = cache.current.get(step);
    if (!f) cache.current.set(step, (f = replayFrame(replay, myr)));
    // 今の海岸線は、生成した大陸のままの世界の終点だけに重ねる
    drawFrame(ref.current, f, tracks, atEnd && world.ageMyr === 0 ? world.elevation : null);
  }, [shown, step, myr, atEnd, replay, tracks, world]);

  // 端まで来たら止める。欄を閉じたら止める
  useEffect(() => {
    if (!dir) return;
    if (!shown || (dir > 0 ? step >= last : step <= 0)) return setDir(0);
    const id = setTimeout(() => setStep(step + dir), FRAME_MS);
    return () => clearTimeout(id);
  }, [dir, step, last, shown]);

  const run = (d: -1 | 1) => {
    if (dir === d) return setDir(0);
    // 端にいるときは、反対の端から動かす
    if (d > 0 && step >= last) setStep(0);
    if (d < 0 && step <= 0) setStep(last);
    setDir(d);
  };
  const button = `${BTN} flex min-h-9 items-center gap-1 max-sm:min-h-11`;
  const when = step === 0 ? '分裂の始まり（1 つの超大陸）' : atEnd ? '生成した大陸の位置' : `生成した位置の ${oku(replay.driftMyr - myr)}前`;
  return (
    <>
      <canvas ref={ref} width={getGrid().W * SCALE} height={getGrid().H * SCALE} className="h-auto w-full rounded" role="img" aria-label={`分裂の始まりから ${oku(myr)} の大陸とプレート。${when}`} />
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-[11px]">
        <span className="font-mono font-bold text-slate-100" data-testid="replay-time">分裂の始まりから {oku(myr)}（{myr} Myr）</span>
        <span className="text-slate-400">{when}</span>
      </div>
      <input
        type="range"
        min={0}
        max={last}
        step={1}
        value={step}
        aria-label="分裂の始まりからの時間"
        aria-valuetext={`${oku(myr)}。${when}`}
        onChange={(e) => {
          setDir(0);
          setStep(Number(e.target.value));
        }}
        className="block w-full max-sm:h-11"
      />
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={button} onClick={() => run(-1)}>
          {dir < 0 ? <Pause className="h-3.5 w-3.5" /> : <Rewind className="h-3.5 w-3.5" />} {dir < 0 ? '一時停止' : '巻き戻す'}
        </button>
        <button type="button" className={button} onClick={() => run(1)}>
          {dir > 0 ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />} {dir > 0 ? '一時停止' : '再生'}
        </button>
      </div>
      <p className="text-[10px] leading-snug text-slate-400">
        色 = 分裂中のプレート（明るい色が大陸地殻、暗い色が海）。白い細線 = プレートの境界。灰色 = 大陸をほとんど載せないプレート。矢印 = その時点に動く向き（長いほど速い）。記号 = 始まりに載せていた大陸の中心を追ったもの（衝突で下に入っても動かす）。点線 = 始まりからの道のり。表の「終点への向き」は始まりの位置から見た向きで、極の近くを越えるプレートでは途中の矢印と違う向きになる。図法のため、高緯度ほど横に伸びて見えます。
        {world.ageMyr === 0 && '黒い線 = 今の海岸線（終点だけ。大陸地殻の縁の浅い海は海岸線の外になる）。'}
      </p>
      <table className="w-full text-[11px]" data-testid="replay-plates">
        <thead className="text-slate-400">
          <tr>
            <th className="text-left font-normal">プレート</th>
            <th className="text-left font-normal">終点への向き</th>
            <th className="text-right font-normal">ここまでの移動</th>
            <th className="text-right font-normal">速さ</th>
          </tr>
        </thead>
        <tbody>
          {tracks.map((t) => (
            <tr key={t.plate}>
              <td>
                <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: `rgb(${colorOf(tracks, t.plate).join(',')})` }} />
                <span className="font-bold text-slate-100">{t.label}</span>
              </td>
              <td className="text-slate-200">{t.dir}</td>
              <td className="text-right font-mono text-slate-200">{(Math.round(t.km(myr) / 10) * 10).toLocaleString()} km</td>
              <td className="text-right font-mono text-slate-300">{t.cmPerYear.toFixed(1)} cm/年</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="grid grid-cols-[1fr_auto] gap-1 font-mono text-[11px] text-slate-400">
        <span>分裂からの時間</span>
        <span className="text-right text-slate-200">{oku(replay.driftMyr)}</span>
        <span>大陸地殻: 大きな陸塊 / 最大の割合</span>
        <span className="text-right text-slate-200">{m.masses} / {fmtPct(m.largestShare)}</span>
        {paleo.land && (
          <>
            <span>陸（海が 7 割のとき）: 同</span>
            <span className="text-right text-slate-200">{paleo.land.masses} / {fmtPct(paleo.land.largestShare)}</span>
          </>
        )}
        <span>大陸地殻の割合</span>
        <span className="text-right text-slate-200">{fmtPct(m.crustShare)}</span>
        <span>高緯度（60° 超）の大陸</span>
        <span className="text-right text-slate-200">{fmtPct(m.polarShare)}</span>
        <span>判定（試行）</span>
        <span className="text-right text-slate-200">{m.passed ? '合格' : '最良を採用'}（{paleo.attempt + 1} 回目）</span>
        <span>真の極移動（地球全体の回転）</span>
        <span className="text-right text-slate-200">{paleo.polarWanderDeg ? `${paleo.polarWanderDeg}°` : 'なし'}</span>
      </div>
      <div className="space-y-1 text-[10px] leading-snug text-slate-500">
        <p>
          プレートの運動はマントル対流から計算しておらず、与えた初期条件（超大陸の中心から外向き＋ばらつき）の一定の剛体回転です。裂ける位置は初期のプレート境界が前提です。
        </p>
        <p>
          ここの色分けは分裂中のプレートです。今のプレート（地図・地点）は、分裂の後に境界と運動を作り直したもので、この図の終点の境界とは一致しません。
          {paleo.polarWanderDeg > 0 && '地球全体の回転は、全期間に掛けて今の自転軸に合わせた向きで描いています。'}
          大陸どうしの衝突で重なった分の大陸地殻は、大陸の縁に付け足しています。
        </p>
        {world.ageMyr > 0 && (
          <p className="text-amber-300">この世界は、生成した後にさらに {oku(world.ageMyr)}分プレートを動かした記録を持つ、前の版の保存です。再生の終点は動かす前の大陸で、今の地図とは一致しません。</p>
        )}
      </div>
    </>
  );
}
