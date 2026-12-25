// 下の操作バー: 常に出すのは「年と進行の状態」「進める・戻る操作」「年の目盛り」だけ。
// 表示の切り替えとやり直しは、バーの上側の「補助の段」に置き、畳める。
// バーは下端に固定し、補助の段はバーの上側に足すので、畳んでも常時の段とボタンの位置は動かない（高さだけ変わる）
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Dices, History, Pause, Play, RotateCcw, Square, Undo2 } from 'lucide-react';
import { loadSessionSave, useWorldStore } from '../store/useWorldStore';
import { HISTORY_STEP, HISTORY_YEARS, politiesAt } from '../engine/history';
import { drawnEdges, goodsFlowLegend, saltFlows } from '../engine/goodsFlow';
import { BLANK_INFO, blankCounts, MAP_FILTER_NAME, polityTiers, TIER_NAME, CONFLICT_WINDOW, type BlankKind, type MapFilter, type PolityTier } from '../engine/mapStatus';
import { parseSave, type SessionSave } from '../engine/historySession';
import type { SaveStatus } from '../store/useWorldStore';
import { BTN, BTN_ACCENT, BTN_DANGER, BTN_PRIMARY, SectionTitle, useNarrow } from './ui';
import { saveBlob } from './saveBlob';
import type { TerrainVersion } from '../types/world';
import { BREAKUP_ID } from './BreakupReplay';
import { CELL_NOTE, TERRAIN_VERSION_ORDER, terrainVersionLabel } from './terms';

export function eraName(year: number): string {
  return year < 1000 ? '青銅器時代' : year < 1500 ? '青銅器・鉄器の移行期' : year < 2400 ? '鉄器時代' : '中世後期';
}

const SYLLABLES = ['ar', 'vel', 'thor', 'ka', 'ri', 'mon', 'sel', 'dra', 'nai', 'gal', 'os', 'lun', 'ze', 'qua', 'fen'];
function randomSeed(): string {
  const n = 2 + Math.floor(Math.random() * 2);
  let s = '';
  for (let i = 0; i < n; i++) s += SYLLABLES[Math.floor(Math.random() * SYLLABLES.length)];
  return `${s}-${Math.floor(Math.random() * 1000)}`;
}

/** 右側（選択カード・引き出し）が開いている幅。バーはその左に収める */
function useRightInset(): string {
  const session = useWorldStore((s) => s.session);
  useWorldStore((s) => s.sessionRev);
  const collapsed = useWorldStore((s) => s.cardsCollapsed);
  const drawer = useWorldStore((s) => s.drawer);
  const narrow = useNarrow();
  // 狭い画面では引き出しがバーの上を覆うので、避けない（避けると幅が 0 になる）
  if (drawer) return narrow ? '0px' : '22rem';
  if (session?.pending && !collapsed) return 'min(480px, 48%)';
  return '0px';
}

/** 下の操作バー（フェーズ 1 は世界づくり、フェーズ 2 は歴史の進行） */
export function ControlBar() {
  const phase = useWorldStore((s) => s.phase);
  const history = useWorldStore((s) => s.history);
  const world = useWorldStore((s) => s.world);
  const right = useRightInset();
  const ref = useRef<HTMLDivElement>(null);
  // バーの高さを地図の領域に知らせる（国のポップアップがバーに重ならないように）
  useLayoutEffect(() => {
    const el = ref.current;
    const host = el?.parentElement;
    if (!el || !host) return;
    const ro = new ResizeObserver(() => host.style.setProperty('--bar-h', `${el.offsetHeight}px`));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      className="paper sheet absolute bottom-3 left-3 z-20 rounded-2xl px-3 py-2 text-slate-200"
      style={{ width: `min(900px, calc(100% - 1.5rem - ${right}))` }}
    >
      {phase === 2 && history && history.world === world ? <HistoryBar /> : <WorldBar />}
    </div>
  );
}

/** フェーズ 1: 世界をつくる操作と、歴史へ進む操作 */
function WorldBar() {
  const seed = useWorldStore((s) => s.params.seed);
  const world = useWorldStore((s) => s.world);
  const busy = useWorldStore((s) => s.busy);
  const generate = useWorldStore((s) => s.generate);
  const setDrawer = useWorldStore((s) => s.setDrawer);
  const startPhase2 = useWorldStore((s) => s.startPhase2);
  const loadSave = useWorldStore((s) => s.loadSave);
  const saveStatus = useWorldStore((s) => s.saveStatus);
  const saved = useMemo(() => (world ? loadSessionSave(world) : null), [world, saveStatus]);
  const terrainVersion = useWorldStore((s) => s.params.terrainVersion ?? 1);
  const [seedText, setSeedText] = useState(seed);
  useEffect(() => setSeedText(seed), [seed]);
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline gap-2">
        <span className="shrink-0 whitespace-nowrap font-display text-sm font-bold text-slate-100">惑星をつくる</span>
        <span className="text-[11px] text-slate-400">超大陸が分かれた後の大陸・気候・川が、シードから決まります。決まったら、この大陸で歴史を始めます</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <form
          className="flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            generate(seedText.trim() || randomSeed());
          }}
        >
          <label className="text-[11px] text-slate-400" htmlFor="seed">
            シード
          </label>
          <input
            id="seed"
            value={seedText}
            onChange={(e) => setSeedText(e.target.value)}
            className="w-32 rounded-full border border-slate-700 bg-slate-950 px-2.5 py-0.5 font-mono text-xs text-slate-100 outline-none focus:border-sky-500"
          />
          <button type="submit" title="このシードの世界を作る（同じシード・同じ地形の版なら必ず同じ世界）。今と違うシードなら、地形の版は既定に戻る" className={`${BTN} flex items-center gap-1`} disabled={!!busy}>
            <RotateCcw className="h-3 w-3" /> 作り直す
          </button>
        </form>
        <button
          type="button"
          onClick={() => {
            const s = randomSeed();
            setSeedText(s);
            generate(s);
          }}
          disabled={!!busy}
          className={`${BTN} flex items-center gap-1`}
        >
          <Dices className="h-3.5 w-3.5" /> 新しい世界
        </button>
        <button
          type="button"
          disabled={!world}
          onClick={() => {
            setDrawer('stats');
            // 引き出しが開いてから、再生の欄へ送る
            requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(BREAKUP_ID)?.scrollIntoView({ block: 'start' })));
          }}
          title="1 つの超大陸から今の大陸の位置まで、プレートがどう動いたかを統計タブで見る（見るだけで、世界は変わらない）"
          className={`${BTN} flex items-center gap-1`}
        >
          <History className="h-3.5 w-3.5" /> 分裂の動きを見る
        </button>
        <label className="flex items-center gap-1 text-[11px] text-slate-400" title="地形の生成の版。同じシードでも版が違えば別の大陸になる（前の版で作った大陸を作り直すときは、シードを入れてから、その版（再現用）を選ぶ）">
          地形
          <select
            value={terrainVersion}
            disabled={!!busy}
            onChange={(e) => generate(seedText.trim() || seed, Number(e.target.value) as TerrainVersion)}
            className="rounded-full border border-slate-700 bg-slate-950 px-2 py-0.5 text-xs text-slate-100 outline-none focus:border-sky-500"
          >
            {TERRAIN_VERSION_ORDER.map((v) => (
              <option key={v} value={v}>{terrainVersionLabel(v)}</option>
            ))}
          </select>
        </label>
        <span className="ml-auto flex flex-wrap items-center gap-1.5">
          <HistorySeedInput />
          {saved && (
            <button type="button" disabled={!world || !!busy} onClick={() => startPhase2(true)} className={BTN_ACCENT}>
              続きから再開（{saved.year} 年・選択 {saved.choices.length} 回）
            </button>
          )}
          <button type="button" disabled={!world || !!busy} onClick={() => startPhase2(false)} className={BTN_PRIMARY}>
            この大陸で歴史を始める
          </button>
          <LoadSaveButton className={BTN} onLoad={loadSave} />
        </span>
      </div>
    </div>
  );
}

/** 歴史用シードの入力（フェーズ 1: 次に始める歴史に使う。空なら世界のシード = 導入前と同じ乱数の系列） */
function HistorySeedInput() {
  const historySeed = useWorldStore((s) => s.historySeed);
  const setHistorySeed = useWorldStore((s) => s.setHistorySeed);
  const busy = useWorldStore((s) => s.busy);
  return (
    <span className="flex items-center gap-1" title="歴史用シード: 大陸は同じまま、歴史の乱数だけを変える。空なら世界のシードを使う（歴史用シード導入前と同じ乱数の系列。版 10・11・12 で 2 世界の出来事・領有・人口・首都が一致することを確認済み。国名などの名前は版 11 の言語モデルで変わった）。続きから再開するときは保存したシードを使う">
      <label className="text-[11px] text-slate-400" htmlFor="history-seed">歴史シード</label>
      <input
        id="history-seed"
        value={historySeed}
        placeholder="世界と同じ"
        onChange={(e) => setHistorySeed(e.target.value)}
        className="w-24 rounded-full border border-slate-700 bg-slate-950 px-2.5 py-0.5 font-mono text-xs text-slate-100 outline-none focus:border-sky-500"
      />
      <button type="button" disabled={!!busy} onClick={() => setHistorySeed(randomSeed())} className={`${BTN} flex items-center gap-1`} aria-label="歴史シードをランダムにする" title="歴史シードをランダムにする">
        <Dices className="h-3.5 w-3.5" />
      </button>
    </span>
  );
}

/** 設定タブ（フェーズ 2）: 歴史用シードの表示と、そのシードでのやり直し */
function HistorySeedSection() {
  const session = useWorldStore((s) => s.session);
  const busy = useWorldStore((s) => s.busy);
  const autoRun = useWorldStore((s) => s.autoRun);
  const restartWithHistorySeed = useWorldStore((s) => s.restartWithHistorySeed);
  const [text, setText] = useState(session?.historySeed ?? '');
  useEffect(() => setText(session?.historySeed ?? ''), [session]);
  if (!session) return null;
  return (
    <section className="space-y-1.5 text-[11px]">
      <SectionTitle>歴史用シード</SectionTitle>
      <p className="text-slate-400">
        いまの歴史のシード: <span className="font-mono text-slate-200">{session.effectiveSeed}</span>
        {session.historySeed ? '' : '（世界のシードと同じ）'}。大陸はそのままで、シードを変えると違う歴史になります（保存・書き出しに含まれます）。
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          value={text}
          placeholder="空 = 世界と同じ"
          onChange={(e) => setText(e.target.value)}
          className="w-28 rounded-full border border-slate-700 bg-slate-950 px-2.5 py-0.5 font-mono text-xs text-slate-100 outline-none focus:border-sky-500"
          aria-label="歴史用シード"
        />
        <button type="button" className={`${BTN} flex items-center gap-1`} onClick={() => setText(randomSeed())} aria-label="ランダムにする">
          <Dices className="h-3.5 w-3.5" /> ランダム
        </button>
        <button
          type="button"
          disabled={!!busy || !!autoRun}
          className={BTN}
          onClick={() => window.confirm(`歴史用シード「${text.trim() || '（世界のシード）'}」で、同じ大陸の歴史を最初からやり直しますか？ これまでの選択は消えます。`) && restartWithHistorySeed(text)}
        >
          このシードで最初から
        </button>
      </div>
    </section>
  );
}

/** フェーズ 2: 年と進行の状態・進める / 戻る操作・年の目盛り。補助の段（表示・やり直す）は畳める */
function HistoryBar() {
  const history = useWorldStore((s) => s.history)!;
  const year = useWorldStore((s) => s.year);
  const setYear = useWorldStore((s) => s.setYear);
  const session = useWorldStore((s) => s.session);
  useWorldStore((s) => s.sessionRev);
  const busy = useWorldStore((s) => s.busy);
  const advance = useWorldStore((s) => s.advanceHistory);
  const autoRun = useWorldStore((s) => s.autoRun);
  const startAutoRun = useWorldStore((s) => s.startAutoRun);
  const stopAutoRun = useWorldStore((s) => s.stopAutoRun);
  const saveStatus = useWorldStore((s) => s.saveStatus);
  const collapsed = useWorldStore((s) => s.barCollapsed);
  const setCollapsed = useWorldStore((s) => s.setBarCollapsed);
  const [playing, setPlaying] = useState(false);
  /** 計算済みの最後の年（これより先は見られない） */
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

  const ticks = useMemo(() => history.events.filter((e) => e.kind === 'war' || e.kind === 'secession' || e.kind === 'fall' || e.kind === 'annex' || e.kind === 'civilwar' || e.kind === 'collapse'), [history]);
  if (!session) return null;

  const latest = maxYear;
  const running = !!autoRun;
  const done = session.done && !running;
  const dis = !!busy || !!session.pending || session.done || running;
  const progress = autoRun ? (latest - autoRun.from) / Math.max(1, HISTORY_YEARS - autoRun.from) : 0;

  return (
    <div className="space-y-1.5">
      {/* 補助の段: 上側に足す（畳むとここだけが消え、下の段は動かない） */}
      {!collapsed && <BarExtras viewYear={year} back={done} />}
      {session.mismatch && <div className="rounded-lg bg-amber-900 px-2 py-0.5 text-[11px] text-amber-200">注意: {session.mismatch}</div>}

      {/* 年と進行の状態 */}
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <button
          type="button"
          onClick={() => {
            if (!playing && year >= maxYear) setYear(0);
            setPlaying(!playing);
          }}
          className="flex h-7 w-7 shrink-0 items-center max-sm:h-9 max-sm:w-9 justify-center rounded-full bg-sky-600 text-white transition-colors hover:bg-sky-500"
          title={playing ? '再生を止める' : '計算済みの歴史を再生する'}
          aria-label={playing ? '再生を止める' : '再生'}
        >
          {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
        </button>
        <span className="font-display text-lg font-bold leading-none text-slate-100" title="地図に表示している年">
          {year}
          <span className="ml-0.5 text-xs">年</span>
        </span>
        <span className="text-[11px] text-slate-400">{eraName(year)}</span>
        <span className={`text-[11px] text-slate-400 ${done ? 'max-sm:hidden' : ''}`} title="歴史を計算した最後の年（進めるのはここから）">
          ／ 進行の最新 <span className="font-mono font-bold text-slate-200">{latest}</span> 年
        </span>
        {year < latest && (
          <button type="button" className={BTN} onClick={() => { setPlaying(false); setYear(latest); }}>
            最新を表示
          </button>
        )}
        <StateChip />
        <span className="ml-auto flex items-center gap-1.5">
          <SaveChip status={saveStatus} />
          <button
            type="button"
            onClick={() => setCollapsed(!collapsed)}
            className="flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            aria-expanded={!collapsed}
            title={`表示の切り替え${done ? '・戻る操作' : ''}とやり直しを${collapsed ? '出す' : '畳む'}`}
          >
            {collapsed ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {collapsed ? (done ? '表示・戻る・やり直し' : '表示・やり直し') : '畳む'}
          </button>
        </span>
      </div>

      {/* 進める・戻る。3000 年まで計算し終えたら進められないので畳み、「戻る」は補助の段へ移す（次の作業 42 周目） */}
      {!done && <div className="flex flex-wrap items-center gap-1" data-testid="advance-row">
        <span className="mr-0.5 text-[11px] text-slate-400">進める</span>
        <button type="button" disabled={dis} className={BTN} onClick={() => advance({ turns: 1 })}>1 ターン</button>
        <button type="button" disabled={dis} className={BTN} onClick={() => advance({ turns: 10 })}>100 年</button>
        <button type="button" disabled={dis} className={BTN_ACCENT} onClick={() => advance({ untilCard: true })}>選択が出るまで</button>
        <button type="button" disabled={dis} className={BTN} onClick={() => advance({ untilYear: HISTORY_YEARS })} title="手動の分岐点（設定の「自動と手動」）では止まります">
          3000 年まで（分岐で止まる）
        </button>
        {running ? (
          <span className="flex items-center gap-1.5">
            <span className="relative h-2 w-28 overflow-hidden rounded-full bg-slate-800" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
              <span className="absolute inset-y-0 left-0 rounded-full bg-sky-500" style={{ width: `${Math.round(progress * 100)}%` }} />
            </span>
            <span className="font-mono text-[11px] text-sky-200">{latest} / {HISTORY_YEARS} 年</span>
            <button type="button" className={`${BTN_DANGER} flex items-center gap-1`} onClick={stopAutoRun}>
              <Square className="h-2.5 w-2.5" /> 停止
            </button>
            {autoRun?.stop && <span className="text-[11px] text-slate-400">止めています…</span>}
          </span>
        ) : (
          <button
            type="button"
            disabled={!!busy || session.done}
            className={`${BTN} border-sky-400 text-sky-200`}
            title="すべての分岐を乱数に任せて 3000 年まで進めます（自動と手動の設定は変えません。途中で止められます）"
            onClick={() => window.confirm(`すべての分岐を乱数に任せて、${latest} 年から 3000 年まで進めますか？（自動と手動の設定は変えません。途中で止められます）`) && startAutoRun()}
          >
            全自動で 3000 年まで
          </button>
        )}
        <span className="mx-1 h-4 w-px bg-slate-700" />
        <BackButtons />
      </div>}

      {/* 年の目盛り */}
      <div className="relative">
        <div
          className="pointer-events-none absolute bottom-[3px] right-0 h-1 rounded-full bg-slate-700/80"
          style={{ left: `${(maxYear / HISTORY_YEARS) * 100}%` }}
          title="まだ計算していない期間"
        />
        <div className="pointer-events-none absolute inset-x-0 -top-0.5 h-1.5">
          {ticks.map((e, k) => (
            <span key={k} className={`absolute top-0 h-1.5 w-px ${e.kind === 'war' ? 'bg-rose-500/80' : 'bg-amber-500/80'}`} style={{ left: `${(e.year / HISTORY_YEARS) * 100}%` }} />
          ))}
        </div>
        <input
          type="range"
          min={0}
          max={HISTORY_YEARS}
          step={HISTORY_STEP}
          value={year}
          aria-label="表示する年"
          onChange={(e) => {
            setPlaying(false);
            // まだ計算していない年へは行けない
            setYear(Math.min(maxYear, Number(e.target.value)));
          }}
          className="mt-1 w-full"
        />
      </div>
    </div>
  );
}

/** 進行の状態（分岐点で停止中・全自動中・計算済み） */
function StateChip() {
  const session = useWorldStore((s) => s.session);
  const autoRun = useWorldStore((s) => s.autoRun);
  const busy = useWorldStore((s) => s.busy);
  const setCollapsed = useWorldStore((s) => s.setCardsCollapsed);
  if (!session) return null;
  const [cls, text] = autoRun
    ? ['bg-sky-950 text-sky-200', '全自動で進行中']
    : busy
      ? ['bg-slate-800 text-slate-300', '計算中…']
      : session.pending
        ? ['bg-amber-900 text-amber-200', '分岐点で停止中（カードで選ぶ）']
        : session.done
          ? ['bg-emerald-900 text-emerald-200', '3000 年まで計算済み']
          : ['bg-slate-800 text-slate-300', '待機中'];
  if (session.pending && !busy && !autoRun) {
    // カードを畳んだり引き出しで隠したりしていても、ここから開き直せる
    return (
      <button type="button" className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${cls} ring-1 ring-amber-500 hover:bg-amber-800`} onClick={() => setCollapsed(false)} title="選択カードを開く">
        {text}
      </button>
    );
  }
  const finished = session.done && !busy && !autoRun;
  // 狭い画面では、年と同じ行に収まるように短く書く
  return <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${cls}`} title={text}>{finished ? <><span className="max-sm:hidden">3000 年まで</span>計算済み</> : text}</span>;
}

/** バーに常に出す保存の状態（小さく）。失敗したら赤で、その場で書き出せる */
function SaveChip({ status }: { status: SaveStatus | null }) {
  const session = useWorldStore((s) => s.session);
  if (!status) return <span className="text-[10px] text-slate-500">未保存</span>;
  const t = new Date(status.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  if (status.ok) {
    return (
      <span className="text-[10px] text-emerald-300" title={`自動保存 済み ${t}（${status.year} 年・選択 ${status.choices} 回、このブラウザ・${Math.round(status.bytes / 1024)} KB）`}>
        ✓ 自動保存 {t}
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1 rounded-full bg-rose-900 px-2 py-0.5 text-[11px] font-bold text-rose-200" role="alert" title={`自動保存に失敗（${t}・${status.error}）。再読み込みすると進行が失われます`}>
      自動保存に失敗（{status.error}）
      {session && (
        <button type="button" className="rounded-full bg-rose-600 px-2 text-white hover:bg-rose-500" onClick={() => exportSave(session.save(), session.phase1.params.seed, session.year)}>
          ファイルに書き出す
        </button>
      )}
    </span>
  );
}

/** 戻る操作（1 ターン・直前の選択）。進めている間は進める段に、3000 年まで計算し終えたら補助の段に置く */
function BackButtons() {
  const session = useWorldStore((s) => s.session);
  useWorldStore((s) => s.sessionRev);
  const busy = useWorldStore((s) => s.busy);
  const running = useWorldStore((s) => !!s.autoRun);
  const stepBack = useWorldStore((s) => s.stepBack);
  const backToChoice = useWorldStore((s) => s.backToChoice);
  if (!session) return null;
  const latest = Math.max(0, session.year);
  const canBack = !busy && !running && (session.year > 0 || !!session.pending);
  const lastIdx = session.choices.length - 1;
  const last = session.choices[lastIdx];
  const sameYear = last ? session.choices.filter((c) => c.year === last.year) : [];
  return (
    <>
      <span className="mr-0.5 text-[11px] text-slate-400">戻る</span>
      <button
        type="button"
        disabled={!canBack}
        className={`${BTN} flex items-center gap-1`}
        onClick={stepBack}
        title={session.pending ? 'このターンの初め（最新の年）に戻ります' : `${latest} 年のターンを取り消し、${Math.max(0, latest - HISTORY_STEP)} 年に戻ります`}
      >
        <Undo2 className="h-3 w-3" /> 1 ターン
      </button>
      <button
        type="button"
        disabled={!last || !!busy || running}
        className={`${BTN} max-w-[16rem] truncate`}
        onClick={() => backToChoice(lastIdx)}
        title={last ? `${last.year} 年の分岐「${last.title}」に戻り、カードをもう一度出す（${sameYear.length > 1 ? `同じ年の ${sameYear.indexOf(last) + 1} 番目・` : ''}分岐 ${last.id}）` : '選択の履歴がありません'}
      >
        直前の選択{last ? `（${last.year} 年${sameYear.length > 1 ? `・${sameYear.indexOf(last) + 1} 番目` : ''}）` : ''}
      </button>
    </>
  );
}

/** 補助の段: 表示の切り替え（国家・民族・宗教、交易路、表示する国）とやり直し */
function BarExtras({ viewYear, back }: { viewYear: number; back: boolean }) {
  const showTrade = useWorldStore((s) => s.showTrade);
  const setShowTrade = useWorldStore((s) => s.setShowTrade);
  const showGoods = useWorldStore((s) => s.showGoods);
  const setShowGoods = useWorldStore((s) => s.setShowGoods);
  const mode = useWorldStore((s) => s.politicalMode);
  const hist = useWorldStore((s) => s.history);
  // 塩の流れの凡例（常に表示。title に頼らない）: 描き方（計算値か推定か）と、描いた区間が一部だけであること
  const flow = showGoods && hist ? saltFlows(hist, viewYear) : null;
  const setMode = useWorldStore((s) => s.setPoliticalMode);
  const filter = useWorldStore((s) => s.mapFilter);
  const setFilter = useWorldStore((s) => s.setMapFilter);
  const restart = useWorldStore((s) => s.restartHistory);
  const busy = useWorldStore((s) => s.busy);
  const autoRun = useWorldStore((s) => s.autoRun);
  const seg = (on: boolean) => `px-2.5 py-0.5 transition-colors ${on ? 'bg-sky-600 font-bold text-white' : 'text-slate-300 hover:bg-slate-800'}`;
  return (
    <div className="space-y-1 border-b border-dashed border-slate-700 pb-1.5 text-[11px]">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-slate-400">地図に塗る</span>
        <div className="flex overflow-hidden rounded-full border border-slate-700">
          {(['nation', 'culture', 'family', 'religion'] as const).map((m) => (
            <button key={m} type="button" onClick={() => setMode(m)} className={seg(mode === m)} aria-pressed={mode === m} title={m === 'family' ? '同じ祖語から分かれた言語のまとまり（語族）で塗る' : undefined}>
              {m === 'nation' ? '国家' : m === 'culture' ? '民族' : m === 'family' ? '語族' : '宗教'}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1 text-slate-300">
          <input type="checkbox" checked={showTrade} onChange={(e) => setShowTrade(e.target.checked)} className="accent-amber-600" />
          交易路
        </label>
        <label className="flex items-center gap-1 text-slate-300">
          <input type="checkbox" checked={showGoods} onChange={(e) => setShowGoods(e.target.checked)} className="accent-amber-600" />
          塩の流れ
        </label>
        {mode === 'nation' && (
          <>
            <span className="ml-2 text-slate-400">表示する国</span>
            <div className="flex overflow-hidden rounded-full border border-slate-700">
              {(['all', 'major', 'conflict'] as MapFilter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilter(f)}
                  aria-pressed={filter === f}
                  title={f === 'conflict' ? `表示年までの ${CONFLICT_WINDOW} 年に、戦争・独立・併合・滅亡に関わった国と、提示中の分岐に関わる国` : undefined}
                  className={seg(filter === f)}
                >
                  {MAP_FILTER_NAME[f]}
                </button>
              ))}
            </div>
            {filter !== 'all' && <span className="text-slate-500">（ほかの国は灰色）</span>}
          </>
        )}
      </div>
      {showGoods && (
        <p className="text-[10px] leading-snug text-slate-400">
          {flow ? <>凡例（{flow.year} 年の交易網）: {goodsFlowLegend(flow, drawnEdges(flow).length)}。{flow.note}</> : '塩の流れ: この年の交易網の記録がない'}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-slate-400">やり直す（同じ大陸）</span>
        <button type="button" disabled={!!busy || !!autoRun} className={BTN} onClick={() => window.confirm(`表示中の ${viewYear} 年から歴史をやり直しますか？ ${viewYear} 年以降の選択は消え、それより前の選択は残ります。`) && restart(viewYear)}>
          表示中の {viewYear} 年から
        </button>
        <button type="button" disabled={!!busy || !!autoRun} className={BTN} onClick={() => window.confirm('同じ大陸で、歴史を最初からやり直しますか？ これまでの選択は消えます。') && restart(0)}>
          最初から
        </button>
      </div>
      {back && <div className="flex flex-wrap items-center gap-1.5" data-testid="back-row"><BackButtons /></div>}
    </div>
  );
}

function exportSave(save: SessionSave, seed: string, year: number) {
  saveBlob(new Blob([JSON.stringify(save)], { type: 'application/json' }), `isekai-history-${seed}-${year}.json`);
}

/** 統計タブ（フェーズ 2）: 国の数と、国に属さない土地の内訳 */
export function HistoryStats() {
  const history = useWorldStore((s) => s.history);
  const world = useWorldStore((s) => s.world);
  const year = useWorldStore((s) => s.year);
  const blank = useMemo(() => (history ? blankCounts(history, year) : null), [history, year]);
  const majors = useMemo(() => (history ? [...polityTiers(history, year).values()].filter((t) => t === 'major').length : 0), [history, year]);
  if (!history || !blank || history.world !== world) return null;
  const states = politiesAt(history, year).length;
  return (
    <section className="space-y-2">
      <SectionTitle>{year} 年の国と土地</SectionTitle>
      <div className="text-[11px] text-slate-300">
        国家 <span className="font-mono font-bold">{states}</span>（主要国 <span className="font-mono font-bold">{majors}</span>）
      </div>
      <div className="text-[11px] text-slate-400">国に属さない土地（陸地面積の割合）</div>
      <div className="space-y-1">
        {(['stateless', 'pending', 'forager', 'empty'] as BlankKind[]).map((k) => (
          <div key={k} className="flex items-center gap-2 text-[11px]" title={`${BLANK_INFO[k].note}（${blank[k].provinces} 区画）`}>
            <span
              className="inline-block h-3 w-3 shrink-0 rounded-sm border border-slate-600"
              style={{
                background:
                  k === 'empty'
                    ? 'transparent'
                    : k === 'pending'
                      ? `radial-gradient(rgb(${BLANK_INFO[k].color.join(',')}) 35%, transparent 40%) 0 0 / 4px 4px`
                      : `repeating-linear-gradient(${k === 'stateless' ? '-45deg' : '45deg'}, rgb(${BLANK_INFO[k].color.join(',')}) 0 1px, transparent 1px 4px)`,
              }}
            />
            <span className="flex-1 text-slate-300">{BLANK_INFO[k].name}</span>
            <span className="font-mono text-slate-200">{(blank[k].landShare * 100).toFixed(1)}%</span>
          </div>
        ))}
      </div>
      <p className="text-[10px] leading-relaxed text-slate-500">{CELL_NOTE}</p>
    </section>
  );
}

/** 設定タブ（フェーズ 2）: 保存と、自動と手動の設定 */
export function HistorySettings() {
  const session = useWorldStore((s) => s.session);
  useWorldStore((s) => s.sessionRev);
  const saveStatus = useWorldStore((s) => s.saveStatus);
  const setPolicy = useWorldStore((s) => s.setPolicy);
  const loadSave = useWorldStore((s) => s.loadSave);
  if (!session) return null;
  const pol = session.policy;
  const toggleTier = (t: PolityTier) => setPolicy({ tiers: pol.tiers.includes(t) ? pol.tiers.filter((x) => x !== t) : [...pol.tiers, t] });
  return (
    <>
      <section className="space-y-1.5 text-[11px]">
        <SectionTitle>保存</SectionTitle>
        <SaveBadge status={saveStatus} />
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={saveStatus && !saveStatus.ok ? BTN_DANGER : BTN} onClick={() => exportSave(session.save(), session.phase1.params.seed, session.year)}>
            ファイルに書き出す
          </button>
          <LoadSaveButton className={BTN} onLoad={loadSave} />
        </div>
        {session.mismatch && <p className="text-amber-300">注意: {session.mismatch}</p>}
      </section>
      <HistorySeedSection />
      <section className="space-y-2 text-[11px]">
        <SectionTitle>自動と手動</SectionTitle>
        <p className="text-slate-400">手動にした国が関わる分岐点で止まり、カードを出します。それ以外は確率どおりに自動で進みます。</p>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-slate-400">手動にする国:</span>
          {(['major', 'middle', 'minor'] as PolityTier[]).map((t) => (
            <label key={t} className="flex items-center gap-1">
              <input type="checkbox" className="accent-amber-600" checked={pol.tiers.includes(t)} onChange={() => toggleTier(t)} />
              {TIER_NAME[t]}
            </label>
          ))}
          <label className="flex items-center gap-1">
            <input type="checkbox" className="accent-amber-600" checked={pol.all} onChange={(e) => setPolicy({ all: e.target.checked })} />
            すべて手動
          </label>
        </div>
        <div className="text-slate-400">
          注目国 {pol.watched.length}
          {pol.watched.length > 0 && (
            <>
              （注目国の分岐点だけ提示）
              <button type="button" className="ml-1 text-sky-300 underline-offset-2 hover:underline" onClick={() => setPolicy({ watched: [] })}>
                解除
              </button>
            </>
          )}
        </div>
        <label className="block" title="関係する国の区画が、国に属する区画全体に占める割合">
          <span className="flex justify-between text-slate-300">
            重要度の下限 <span className="font-mono font-bold text-sky-300">{Math.round(pol.minImportance * 100)}%</span>
          </span>
          <input type="range" min={0} max={0.2} step={0.01} value={pol.minImportance} onChange={(e) => setPolicy({ minImportance: Number(e.target.value) })} className="w-full" />
        </label>
        <label className="block" title="確率がこれ以上（またはその逆以下）のアクションは提示せずに自動で進める">
          <span className="flex justify-between text-slate-300">
            ほぼ確実とみなす確率 <span className="font-mono font-bold text-sky-300">{Math.round(pol.certain * 100)}%</span>
          </span>
          <input type="range" min={0.8} max={0.99} step={0.01} value={pol.certain} onChange={(e) => setPolicy({ certain: Number(e.target.value) })} className="w-full" />
        </label>
      </section>
    </>
  );
}

/** 自動保存の状態（詳しく）。失敗したら赤で、書き出しを促す */
export function SaveBadge({ status }: { status: SaveStatus | null }) {
  if (!status) return <p className="text-slate-500">自動保存: まだ保存していない</p>;
  const t = new Date(status.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return status.ok ? (
    <p className="text-emerald-300" title={`${Math.round(status.bytes / 1024)} KB をこのブラウザに保存`}>
      ✓ 自動保存 済み {t}（{status.year} 年・選択 {status.choices} 回、このブラウザ）
    </p>
  ) : (
    <p className="rounded-lg bg-rose-900 px-2 py-1 font-bold text-rose-200" role="alert">
      自動保存に失敗（{t}・{status.error}）。再読み込みすると進行が失われます。ファイルに書き出してください
    </p>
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
