// 国の詳細のポップアップ: 地図で国を押すと、押した点の近くに開く（一覧から選んだときは地図の左上）。タブで 概要・特色・歴史・外交 を切り替える。
// 高さは固定（内容が多いタブは中でスクロール）で、タブを切り替えてもタブの列は動かない。上の帯をドラッグして動かせる（位置と大きさの基準は上辺）
import { LINEAGE_NOTE } from '../engine/overview';
import { noNeighborText } from '../engine/tradeRoutes';
import { DEMON_POP_NOTE, nationPopulation } from '../engine/demonPopulation';
import { Fragment, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ChevronDown, ChevronLeft, GripHorizontal, Pencil, X } from 'lucide-react';
import { useWorldStore, type DrawerTab } from '../store/useWorldStore';
import { BASIS_LABEL, KIND_NAME, politiesAt, snapshotAt, type History } from '../engine/history';
import { merchantFoundingNote, nationTraits, TONE_NAME, type NationTraits } from '../engine/nationTraits';
import { Chain, ClaimLine, Composition, FaithNoteLines, LanguageDetails, EventItem, Facts, TiesLine, TraitsSection, WealthSection, industryText, traitLabelText, regimeText, AxesNote, areaOf, fmtPop, landPct } from './NationTab';
import { POP_SCOPE, POP_SCOPE_NOTE, fmtArea, term } from './terms';
import { originFaithText } from '../engine/faithNames';
import { PHASE_NAME, phaseEmpty, phaseText, polityPhase } from '../engine/polityPhase';
import { SpecialtiesSection } from './SpecialtiesSection';
import { familyName, languageName, lineageOf } from '../engine/language';
import { BTN, InfoTip, KeepScroll, SectionTitle, TabBar, useNarrow } from './ui';
import { CapitalSection, PersonsSection, RenamedCitiesSection, RuinSection } from './LoreSections';
import { polityNameOf, polityTitleOf } from './names';
import { RenamePanel, type RenameTarget } from './RenamePanel';
import { faithNotes } from '../engine/faithNotes';
import { CompareSummary, NationCompare, capitalName } from './NationCompare';
import { CohesionSummary, NationCohesion } from './NationCohesion';
import { OverseasView, TradeDepsView, WaterDepsView } from './NationDeps';
import { NationCrystalBalance } from './CrystalBalance';
import { NationFoodLand } from './NationFoodLand';
import { NationSoilSalt } from './SoilSalt';
import { NationEruptionImpact } from './EruptionImpact';
import { NationEpidemicImpact } from './EpidemicImpact';
import { CultureRemains } from './CultureRemains';
import { landNeighbors } from '../engine/nationDeps';
import { minusTerms } from '../engine/wealth';

/** ポップアップの高さ（固定）。地図が低いときは地図に収まる高さまで縮める（上辺は動かさない） */
const POPUP_H = 'min(620px, calc(100% - var(--bar-h, 0px) - 1.5rem))';
/** ドラッグで画面の外へ出しても、この幅・高さだけは見えて掴めるように残す */
const GRAB_KEEP_X = 96;
const GRAB_KEEP_Y = 44;
/** 右辺（閉じるボタンのある側）は地図の中に残す余白。右の引き出しのレールや地図の端に×を隠さない */
const RIGHT_KEEP = 4;

/**
 * ドラッグした位置を地図（幅 pw・高さ ph）の中で掴める範囲に収める。左へは掴める幅だけ残して出せるが、
 * 右辺は地図の中に止める（×は右上にあるので、右へ寄せても常に見えて押せる）
 */
/** 地図のうち、右の引き出しに覆われていない幅（次の作業 53 周目）。閉じていれば地図の幅。狭い画面では引き出しと詳細を同時に開かない */
export function visibleWidth(mapLeft: number, mapWidth: number, panel: { left: number; width: number } | null): number {
  return panel && panel.width > 0 ? Math.max(0, Math.min(mapWidth, panel.left - mapLeft)) : mapWidth;
}
const freeWidth = (parent: HTMLElement): number =>
  visibleWidth(parent.getBoundingClientRect().left, parent.clientWidth, document.querySelector('[data-drawer-panel]')?.getBoundingClientRect() ?? null);

export function clampPopupPos(left: number, top: number, pw: number, ph: number, w: number): { left: number; top: number } {
  const maxLeft = Math.max(0, pw - w - RIGHT_KEEP);
  const minLeft = Math.min(GRAB_KEEP_X - w, maxLeft);
  return {
    left: Math.round(Math.max(minLeft, Math.min(maxLeft, left))),
    top: Math.round(Math.max(0, Math.min(ph - GRAB_KEEP_Y, top))),
  };
}

/**
 * 小窓に隠れない範囲（左右の広い側）の中央の x。w = 地図の見えている幅、pop = 小窓の左右の位置（なければ null）。
 * どちらの側も 80 px に足りなければ（幅の狭い画面）、避けずに全体の中央
 */
export function freeCenterX(w: number, pop: { left: number; right: number } | null): number {
  if (!pop) return w / 2;
  const L = Math.min(w, Math.max(0, pop.left)), R = Math.min(w, Math.max(0, pop.right));
  return Math.max(L, w - R) < 80 ? w / 2 : L >= w - R ? L / 2 : (R + w) / 2;
}

type PopTab = 'overview' | 'traits' | 'specialties' | 'history' | 'diplomacy';
const TABS: { id: PopTab; label: string }[] = [
  { id: 'overview', label: '概要' },
  { id: 'traits', label: '特色' },
  { id: 'specialties', label: '特産' },
  { id: 'history', label: '歴史' },
  { id: 'diplomacy', label: '外交' },
];

const TONE_STYLE = { hostile: 'bg-rose-900 text-rose-200', tense: 'bg-amber-900 text-amber-200', friendly: 'bg-emerald-900 text-emerald-200', distant: 'bg-slate-800 text-slate-300' } as const;

/** 狭い画面で、詳細から戻る先の名前 */
const BACK_NAME: Record<DrawerTab, string> = { nation: '国家一覧', language: '言語', religion: '宗教', point: '地点', stats: '統計', history: '履歴', settings: '設定' };

/**
 * 隣国の行。広い画面では行を押すとその国へ移る。狭い画面では根拠が 1 行に収まらないので、押すと折り返して全文を出し、
 * その中のボタンで移る（次の作業 42 周目）。閉じた行には省略記号と下向きの矢印を出す
 */
export function NeighborRow({ h, n, onOpen, initialOpen = false, sea = false }: { h: History; n: NationTraits['neighbors']['list'][number]; onOpen: () => void; initialOpen?: boolean; /** 陸では接さず、近海の海路だけで隣り合う */ sea?: boolean }) {
  const narrow = useNarrow();
  const [open, setOpen] = useState(initialOpen);
  const full = narrow && open;
  const basis = `${sea ? '近海を挟む・' : ''}戦争 ${n.wars} 回${Number.isFinite(n.lastWar) ? `（最後 ${n.lastWar} 年）` : ''}${n.sameFaith ? '・同じ国教' : ''}${n.tradeLinks > 0 ? `・交易路 ${n.tradeLinks}` : ''}`;
  return (
    <li className="rounded-lg border border-slate-800 bg-slate-950/60">
      <button
        type="button"
        aria-expanded={narrow ? open : undefined}
        onClick={narrow ? () => setOpen(!open) : onOpen}
        className={`flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-[11px] transition-colors hover:bg-slate-800 max-sm:min-h-11 ${full ? 'flex-wrap' : ''}`}
      >
        <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-slate-600" style={{ background: `rgb(${h.polities[n.id].color.join(',')})` }} />
        <span className={`font-bold text-slate-100 ${full ? 'min-w-0 break-words' : 'truncate max-sm:max-w-[6.5em] max-sm:shrink-0'}`}>{polityNameOf(h, n.id)}</span>
        <span className={`shrink-0 rounded-full px-1.5 text-[10px] ${TONE_STYLE[n.tone]}`}>{TONE_NAME[n.tone]}</span>
        <span className={`ml-auto text-[10px] text-slate-400 ${narrow ? (full ? 'order-last w-full' : 'min-w-0 truncate') : 'shrink-0'}`}>{basis}</span>
        {narrow && <ChevronDown aria-hidden className={`h-3 w-3 shrink-0 text-slate-500 ${full ? 'ml-auto rotate-180' : ''}`} />}
      </button>
      {full && (
        <button type="button" onClick={onOpen} className={`${BTN} mx-2 mb-2 min-h-9`}>
          {polityNameOf(h, n.id)}の詳細へ
        </button>
      )}
    </li>
  );
}

export function NationPopup() {
  const history = useWorldStore((s) => s.history);
  const world = useWorldStore((s) => s.world);
  const year = useWorldStore((s) => s.year);
  const polity = useWorldStore((s) => s.polity);
  const selectPolity = useWorldStore((s) => s.selectPolity);
  const session = useWorldStore((s) => s.session);
  const toggleWatch = useWorldStore((s) => s.toggleWatch);
  useWorldStore((s) => s.sessionRev);
  const popupAt = useWorldStore((s) => s.popupAt);
  const popupPos = useWorldStore((s) => s.popupPos);
  const setPopupPos = useWorldStore((s) => s.setPopupPos);
  const narrow = useNarrow();
  const detailFrom = useWorldStore((s) => s.detailFrom);
  const detailRev = useWorldStore((s) => s.detailRev);
  const setDrawer = useWorldStore((s) => s.setDrawer);
  const drawer = useWorldStore((s) => s.drawer);
  const [tab, setTab] = useState<PopTab>('overview');
  // 狭い画面で一覧から移ってきたら、前に開いていたタブではなく概要から見せる
  const [seenRev, setSeenRev] = useState(detailRev);
  if (seenRev !== detailRev) {
    setSeenRev(detailRev);
    setTab('overview');
  }
  // 歴史のタブの中: 年代記 / 前後の比較（次の作業 43 周目）/ まとまり（44 周目）。タブの数は 5 つのまま増やさない
  const [histView, setHistView] = useState<'chronicle' | 'compare' | 'cohesion'>('chronicle');
  // 外交のタブの中: 隣国 / 海の向こう / 川 / 通り道（45 周目）
  const [diploView, setDiploView] = useState<'near' | 'sea' | 'river' | 'route'>('near');
  const highlight = useWorldStore((s) => s.highlight);
  const detailMini = useWorldStore((s) => s.detailMini);
  const setDetailMini = useWorldStore((s) => s.setDetailMini);
  const showCapitals = useWorldStore((s) => s.showCapitals);
  const [rename, setRename] = useState<RenameTarget | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; left: number; top: number } | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const open = !!world && !!history && history.world === world && polity !== null && !!history.polities[polity];
  /** ドラッグした位置を、地図の中で掴める範囲に収める（右辺は地図の中） */
  const clampDragged = (left: number, top: number) => {
    const el = ref.current;
    const parent = el?.offsetParent as HTMLElement | null;
    if (!el || !parent) return { left, top };
    return clampPopupPos(left, top, freeWidth(parent), parent.clientHeight, el.offsetWidth);
  };
  // ドラッグで動かした位置があればそこ（閉じて開き直しても保つ）。なければ押した点の右下に置き、はみ出すなら左側へ。
  // 上下は操作バーの上に収める。押した点そのものは隠さない。高さは固定なので、タブを切り替えても位置は変わらない
  useLayoutEffect(() => {
    const el = ref.current;
    if (!open || !el || (!popupAt && !popupPos)) {
      setPos(null);
      return;
    }
    const place = () => {
      const parent = el.offsetParent as HTMLElement | null;
      if (!parent) return;
      let left: number, top: number;
      if (popupPos) {
        ({ left, top } = clampDragged(popupPos.left, popupPos.top));
      } else {
        const pw = freeWidth(parent), ph = parent.clientHeight;
        const barH = parseFloat(getComputedStyle(parent).getPropertyValue('--bar-h')) || 0;
        const w = el.offsetWidth, h = el.offsetHeight;
        const gap = 16, margin = 8;
        left = popupAt!.x + gap;
        if (left + w > pw - margin) left = popupAt!.x - gap - w;
        left = Math.max(margin, Math.min(pw - w - margin, left));
        top = Math.max(margin, Math.min(ph - barH - 16 - h, popupAt!.y - 48));
      }
      setPos((p) => (p && p.left === left && p.top === top ? p : { left, top }));
    };
    place();
    const ro = new ResizeObserver(place);
    if (el.offsetParent) ro.observe(el.offsetParent);
    // 引き出しの開閉でも置き直す（次の作業 53 周目）。閉じれば、ドラッグした元の位置に戻る
    const panel = document.querySelector('[data-drawer-panel]');
    if (panel) ro.observe(panel);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, popupAt, popupPos, polity, drawer]);
  if (!open) return null;
  // 狭い画面で教科書から移ってきた間は、地図を見せるために詳細を出さない（BookPlaceBar の「国の詳細」で開く）
  if (narrow && detailMini && highlight?.kind === 'book') return null;

  // 上の帯のドラッグ（Pointer Events: マウス・タッチ・ペン）。ボタン・入力欄の上では始めない。文字の選択と地図のパンは起こさない
  const onDragStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, input, label, select, a')) return;
    const el = ref.current;
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, left: el.offsetLeft, top: el.offsetTop };
  };
  const onDragMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    e.preventDefault();
    const next = clampDragged(d.left + e.clientX - d.x, d.top + e.clientY - d.y);
    setPos(next);
  };
  const onDragEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    const el = ref.current;
    if (el && (Math.abs(e.clientX - d.x) > 2 || Math.abs(e.clientY - d.y) > 2)) setPopupPos({ left: el.offsetLeft, top: el.offsetTop });
  };

  const p = history.polities[polity];
  // 狭い画面で新旧の首都を地図に出している間は、地図を覆わないように帯だけにする（中身は残し、戻ると同じ位置から読める）
  const mini = narrow && detailMini && highlight?.kind === 'capitals' ? highlight.pair : null;
  const snap = snapshotAt(history, year);
  const cur = politiesAt(history, year).find((x) => x.id === polity);
  // 成立前・存続中・滅亡後（次の作業 41 周目）: 国のない年は称号を付けず（称号はその年の区画の数で決まる）、状態を全部のタブの上に出す
  const phase = polityPhase(history, polity, year);
  const origin = originFaithText(history, polity);
  const events = history.events.filter((e) => e.year <= year && e.polities.includes(polity));
  const wars = events.filter((e) => e.kind === 'war');
  const parent = p.parent >= 0 ? p.parent : null;
  const traits = cur ? nationTraits(history, polity, year) : null;
  const byLand = cur ? landNeighbors(history, polity, year) : null;
  // 教国の成立理由と現在のずれ・代理表示（国教・言語）と多数派のずれの説明（表示だけ。faithNotes）
  const notes = cur ? faithNotes(history, polity, year) : [];
  // 次の作業 9 周目（監査 C08）: 水辺・灌漑の州を持たない商業共和国の、成立時の根拠と現状の区別（表示だけ）
  const merchantNote = cur ? merchantFoundingNote(history, polity, year) : null;

  return (
    <div
      ref={ref}
      className={`paper sheet absolute z-20 flex w-[min(400px,calc(100%-1.5rem))] flex-col overflow-hidden rounded-2xl text-slate-200 ${pos ? '' : 'left-3 top-3'} ${(popupAt || popupPos) && !pos ? 'invisible' : ''}`}
      style={{ height: mini ? 'auto' : POPUP_H, ...(pos ? { left: pos.left, top: pos.top } : {}) }}
      role="dialog"
      data-nation-popup=""
      aria-label={`${polityNameOf(history, polity)}の詳細`}
    >
      {mini && (
        <div className="space-y-1.5 p-2.5 text-[11px]" data-testid="capitals-mini">
          <p className="text-slate-200"><b>{polityNameOf(history, polity)}</b> {mini.year} 年の遷都: 旧首都 {capitalName(history, mini.from, mini.year)} → 新首都 {capitalName(history, mini.to, mini.year)}</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => setDetailMini(false)} className={`${BTN} min-h-11 flex-1`}>詳細に戻る</button>
            <button type="button" onClick={() => showCapitals(null)} className={`${BTN} min-h-11`}>印を消す</button>
          </div>
        </div>
      )}
      <div className={mini ? 'hidden' : 'contents'}>
      {narrow && detailFrom && (
        <button type="button" onClick={() => setDrawer(detailFrom)} className="flex min-h-11 shrink-0 items-center gap-1 border-b border-slate-700/70 px-2 text-left text-xs font-bold text-sky-300 hover:bg-slate-800" data-testid="back-to-list">
          <ChevronLeft className="h-4 w-4" aria-hidden /> {BACK_NAME[detailFrom]}へ戻る
        </button>
      )}
      <div
        className="flex shrink-0 cursor-grab touch-none select-none items-start gap-2 px-3 pb-1.5 pt-2.5 active:cursor-grabbing"
        onPointerDown={onDragStart}
        onPointerMove={onDragMove}
        onPointerUp={onDragEnd}
        onPointerCancel={onDragEnd}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest('button, input, label, select, a')) return;
          setPopupPos(null);
        }}
        title="ドラッグで移動・ダブルクリックで自動の位置に戻す"
      >
        <span className="mt-1 inline-block h-4 w-4 shrink-0 rounded-full border border-slate-600" style={{ background: `rgb(${p.color.join(',')})` }} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1">
            <h2 className="truncate text-base max-sm:whitespace-normal max-sm:break-words font-bold text-slate-100">{cur ? polityTitleOf(history, polity, year) : polityNameOf(history, polity)}</h2>
            <span className={`shrink-0 rounded-full px-1.5 text-[10px] ${phase === 'alive' ? 'bg-emerald-900 text-emerald-200' : 'bg-amber-900 text-amber-200'}`} data-testid="polity-phase" data-phase={phase}>{PHASE_NAME[phase]}</span>
            {session && (
              <button type="button" onClick={() => setRename({ kind: 'polity', polity })} className="shrink-0 rounded-full p-1 text-slate-500 hover:bg-slate-800 hover:text-slate-200" aria-label="国名を変える" title="国名を変える（命名規則の候補・自由入力）">
                <Pencil className="h-3 w-3" />
              </button>
            )}
          </div>
          <div className="text-[11px] text-slate-400">
            建国 {p.founded} 年{p.fell !== null && p.fell <= year ? ` ・ 滅亡 ${p.fell} 年` : ''}
            {parent !== null && ` ・ ${polityNameOf(history, parent)}から独立`}
          </div>
        </div>
        <GripHorizontal className="mt-1.5 h-3.5 w-3.5 shrink-0 text-slate-600 max-sm:hidden" aria-hidden />
        {session && (
          <label className="mt-1 flex shrink-0 items-center gap-1 text-[10px] text-slate-400" title="注目国があると、注目国が関わる分岐点だけを提示します">
            <input type="checkbox" className="accent-amber-600" checked={session.policy.watched.includes(polity)} onChange={() => toggleWatch(polity)} />
            注目国
          </label>
        )}
        <button type="button" onClick={() => selectPolity(null)} className="rounded-full p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200" aria-label="閉じる">
          <X className="h-4 w-4" />
        </button>
      </div>
      <TabBar tabs={TABS} value={tab} onChange={setTab} />
      {phase !== 'alive' && (
        <p className="shrink-0 border-b border-slate-700/70 bg-amber-950/60 px-3 py-1 text-[11px] leading-relaxed text-amber-100" data-testid="polity-phase-note">{phaseText(history, polity, year)}</p>
      )}
      {rename && <RenamePanel target={rename} onClose={() => setRename(null)} />}

      {/* 一覧から移るたびに、どのタブもスクロールの先頭から見せる */}
      <Fragment key={detailRev}>
      <KeepScroll show={tab === 'overview'} className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-slate-900 p-3">
        {cur && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[11px]">
            <dt className="text-slate-400"><InfoTip label="国号"><AxesNote /></InfoTip></dt>
            <dd className="text-slate-100">{polityTitleOf(history, polity, year)}</dd>
            <dt className="text-slate-400">政体</dt>
            <dd className="text-slate-100">{KIND_NAME[p.kind]}<span className="text-slate-400">（成立の時から）</span></dd>
            <dt className="text-slate-400">面積</dt>
            <dd className="font-mono text-slate-100">{fmtArea(areaOf(history, snap.owner, polity))}（陸の {landPct(history, snap.owner, polity)}・{cur.provinces} 区画）</dd>
            <dt className="text-slate-400"><InfoTip label={POP_SCOPE.all}><p>{POP_SCOPE_NOTE}</p></InfoTip></dt>
            <dd className="font-mono text-slate-100">
              {(() => {
                const np = nationPopulation(history, polity, year);
                if (np.demon < 1) return <>{fmtPop(cur.population)}<span className="font-sans text-slate-400">（{POP_SCOPE.human}だけ。{POP_SCOPE.demon} 0）</span></>;
                return (
                  <>
                    {fmtPop(np.total)}
                    <span className="font-sans text-slate-400">
                      （{POP_SCOPE.human} {fmtPop(np.human)}・
                      <InfoTip label={POP_SCOPE.demon}>
                        <p>{term(DEMON_POP_NOTE)}</p>
                        <p className="mt-0.5 text-slate-400">魔族のうち 魔物の知性化 {fmtPop(np.uplift)}・人間型変異 {fmtPop(np.mutate)}</p>
                      </InfoTip>{' '}
                      {fmtPop(np.demon)}）
                    </span>
                  </>
                );
              })()}
            </dd>
            <dt className="text-slate-400">富</dt>
            <dd className="font-mono text-slate-100">
              {snap.wealth[polity]?.toFixed(1) ?? '0'}（交易 {snap.tradeWealth[polity]?.toFixed(1) ?? '0'}・魔導 {snap.magiWealth[polity]?.toFixed(1) ?? '0'}{snap.crystalIncome?.[polity] ? `・魔石の売買 ${snap.crystalIncome[polity] > 0 ? '+' : '−'}${Math.abs(snap.crystalIncome[polity]).toFixed(2)}` : ''}{minusTerms({ unreached: snap.integrationLoss?.[polity] ?? 0, warSpend: snap.warSpend?.[polity] ?? 0 }, 2)}）
            </dd>
            {traits && (
              <>
                {snap.culture[snap.capital[polity]] >= 0 && (
                  <>
                    <dt className="text-slate-400">言語</dt>
                    <dd className="text-slate-100">
                      {languageName(history, snap.culture[snap.capital[polity]])}（{familyName(history, history.cultures[snap.culture[snap.capital[polity]]].family)}）
                      <div className="text-[10px] text-slate-400">
                        <InfoTip label="系譜">
                          <p className="text-[10px] text-slate-400">{LINEAGE_NOTE}</p>
                        </InfoTip>
                        : {lineageOf(history, snap.culture[snap.capital[polity]]).map((c) => languageName(history, c)).join(' → ')}
                      </div>
                      <FaithNoteLines notes={notes} kinds={['languageProxy']} />
                    </dd>
                  </>
                )}
                <dt className="text-slate-400">統治の形</dt>
                <dd className="text-slate-100">{term(regimeText(traits.regime).body)}</dd>
                <dt className="text-slate-400">
                  <InfoTip label="特化部門">
                    <p>世界平均と比べて最も偏った部門（特化係数 ≥ 1.5）。国内で最大の部門ではない</p>
                    {industryText(traits.industry).meta.length > 0 && <p className="text-slate-300">この国: {industryText(traits.industry).meta.join('・')}</p>}
                  </InfoTip>
                </dt>
                <dd className="text-slate-100">{industryText(traits.industry).body}</dd>
                <dt className="text-slate-400">気風</dt>
                <dd className="text-slate-100">{traitLabelText(traits.outlook.label).body}</dd>
              </>
            )}
          </dl>
        )}
        <CompareSummary h={history} id={polity} year={year} onOpen={() => { setTab('history'); setHistView('compare'); }} />
        <CohesionSummary h={history} id={polity} year={year} onOpen={() => { setTab('history'); setHistView('cohesion'); }} />
        {/* 滅亡後だけ: 旧領土の今の持ち主・代表の言語と宗教・旧首都の今（次の作業 47 周目） */}
        {phase === 'after' && <CultureRemains key={`remains-${polity}`} h={history} id={polity} year={year} onSelect={(id) => selectPolity(id, popupAt)} />}
        <div>
          <SectionTitle
            info={
              <>
                <p className="text-slate-400">経緯の原文（計算・解釈の注記つき）:</p>
                <Chain chain={origin} raw />
                {p.basis && p.basis.length > 0 && (
                  <p className="mt-1 text-[10px] text-slate-400">成立理由（政体の制度の効果と説明に使う）: {p.basis.map((b) => BASIS_LABEL[b]).join('・')}</p>
                )}
                {p.kindCandidates.length > 0 && (
                  <div className="mt-1 rounded-lg bg-slate-950/70 px-2 py-1">
                    <div className="text-[10px] text-sky-300">政体の選び方（1. 地理の成立条件を満たす候補 → 2. 地理・近隣の制度・分離元の継承の重みに比例して選ぶ）</div>
                    <KindCandidates p={p} />
                  </div>
                )}
              </>
            }
          >
            建国の経緯{phase === 'before' ? `（後世の情報: ${p.founded} 年の記録）` : ''}
          </SectionTitle>
          <Chain chain={origin} />
          <FaithNoteLines notes={notes} kinds={['theocracyOrigin', 'theocracyFaith', 'theocracyMana']} />
          {merchantNote && (
            <div className="mt-1 rounded bg-slate-950/50 px-2 py-1" data-testid="merchant-founding-note">
              <div className="text-[10px] text-sky-300">商業共和国の成立時の根拠と今の領土（水辺・灌漑の区画がない）</div>
              <ClaimLine claims={merchantNote} />
            </div>
          )}
        </div>
        {cur && <CapitalSection h={history} polity={polity} year={year} onRename={session ? (province, orig) => setRename({ kind: 'capital', polity, province, orig }) : undefined} />}
        {cur && <RenamedCitiesSection h={history} polity={polity} year={year} />}
        <Composition h={history} snap={snap} id={polity} />
      </KeepScroll>

      <KeepScroll show={tab === 'traits'} className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-slate-900 p-3">
        {cur ? (
          <>
            <TraitsSection h={history} id={polity} year={year} />
            <NationCrystalBalance h={history} id={polity} year={year} />
            <NationFoodLand key={`food-${polity}`} h={history} id={polity} year={year} />
            <NationSoilSalt key={`salt-${polity}`} h={history} id={polity} year={year} />
            <NationEruptionImpact key={`eruption-${polity}`} h={history} id={polity} year={year} />
            <NationEpidemicImpact key={`epidemic-${polity}`} h={history} id={polity} year={year} />
            {snap.culture[snap.capital[polity]] >= 0 && (
              <div>
                <h4 className="text-xs font-semibold text-slate-300">言語（首都の民族）</h4>
                <LanguageDetails h={history} culture={snap.culture[snap.capital[polity]]} />
              </div>
            )}
            <WealthSection h={history} id={polity} year={year} />
          </>
        ) : (
          <p className="text-[11px] text-slate-500">{phaseEmpty(history, polity, year, '特色')}</p>
        )}
      </KeepScroll>

      <KeepScroll show={tab === 'specialties'} className="min-h-0 flex-1 overflow-y-auto bg-slate-900 p-3">
        {cur ? <SpecialtiesSection h={history} id={polity} year={year} /> : <p className="text-[11px] text-slate-500">{phaseEmpty(history, polity, year, '特産')}</p>}
      </KeepScroll>

      {tab === 'history' && (
        <div className="flex shrink-0 gap-1.5 bg-slate-900 px-3 pt-2" role="group" aria-label="歴史の見方">
          {([['chronicle', '年代記'], ['compare', '前後の比較'], ['cohesion', 'まとまり']] as const).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={histView === k} onClick={() => setHistView(k)} className={`rounded-full border px-3 py-0.5 text-[11px] max-sm:min-h-11 max-sm:flex-1 ${histView === k ? 'border-sky-600 bg-sky-950 font-bold text-sky-200' : 'border-slate-700 text-slate-300 hover:bg-slate-800'}`}>{l}</button>
          ))}
        </div>
      )}
      <KeepScroll show={tab === 'history' && histView === 'compare'} className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-slate-900 p-3">
        {tab === 'history' && histView === 'compare' && <NationCompare key={polity} h={history} id={polity} year={year} />}
      </KeepScroll>
      <KeepScroll show={tab === 'history' && histView === 'cohesion'} className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-slate-900 p-3">
        {tab === 'history' && histView === 'cohesion' && <NationCohesion key={polity} h={history} id={polity} year={year} />}
      </KeepScroll>
      <KeepScroll show={tab === 'history' && histView === 'chronicle'} className="min-h-0 flex-1 space-y-1 overflow-y-auto bg-slate-900 p-3">
        <PersonsSection h={history} polity={polity} year={year} />
        <RuinSection h={history} polity={polity} year={year} />
        <SectionTitle>{phase === 'before' ? '年代記' : `年代記（${phase === 'after' && p.fell !== null ? `滅亡した ${p.fell}` : year} 年まで・戦争 ${wars.length} 回）`}</SectionTitle>
        {events.length === 0 && <p className="text-[11px] text-slate-500" data-testid="no-events">{phaseEmpty(history, polity, year, '年代記') ?? `存続中の国だが、${year} 年までにこの国がかかわる出来事の記録はない`}</p>}
        {events.slice().reverse().map((e, k) => (
          <EventItem key={k} e={e} h={history} />
        ))}
      </KeepScroll>

      {tab === 'diplomacy' && (
        <div className="flex shrink-0 gap-1 bg-slate-900 px-3 pt-2" role="group" aria-label="外交の見方">
          {([['near', '隣国'], ['sea', '海の向こう'], ['river', '川の上下'], ['route', '通り道']] as const).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={diploView === k} onClick={() => setDiploView(k)} className={`whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] max-sm:min-h-11 max-sm:flex-1 max-sm:px-1 ${diploView === k ? 'border-sky-600 bg-sky-950 font-bold text-sky-200' : 'border-slate-700 text-slate-300 hover:bg-slate-800'}`}>{l}</button>
          ))}
        </div>
      )}
      {([['sea', OverseasView], ['river', WaterDepsView], ['route', TradeDepsView]] as const).map(([k, View]) => (
        <KeepScroll key={`${k}-${polity}`} show={tab === 'diplomacy' && diploView === k} className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-slate-900 p-3">
          {tab === 'diplomacy' && diploView === k && <View h={history} id={polity} year={year} />}
        </KeepScroll>
      ))}
      <KeepScroll show={tab === 'diplomacy' && diploView === 'near'} className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-slate-900 p-3">
        {traits ? (
          <>
            <div>
              <SectionTitle
                info={
                  <>
                    <div className="text-[10px] text-sky-300">関係の分け方（計算値）</div>
                    <Chain chain={traits.neighbors.chain} raw />
                    <Facts facts={traits.neighbors.facts} />
                  </>
                }
              >
                隣国との関係
              </SectionTitle>
              {/* 隣り合う国がないときは、交易網で届く国の数を並べた文だけを出す（次の作業 40 周目） */}
              <p className="mb-1.5 text-[11px] text-slate-300">{term(traits.neighbors.list.length > 0 ? traitLabelText(traits.neighbors.label).body : noNeighborText(history, polity, year) ?? '')}</p>
              <TiesLine h={history} id={polity} year={year} testId="popup-ties" />
              <ul className="space-y-1">
                {traits.neighbors.list
                  .slice()
                  .sort((a, b) => b.wars - a.wars)
                  .map((n) => (
                    <NeighborRow key={`${polity}-${n.id}`} h={history} n={n} sea={!byLand!.has(n.id)} onOpen={() => selectPolity(n.id, popupAt)} />
                  ))}
              </ul>
            </div>
          </>
        ) : (
          <p className="text-[11px] text-slate-500">{phaseEmpty(history, polity, year, '隣国')}</p>
        )}
      </KeepScroll>
      </Fragment>
      </div>
    </div>
  );
}

/** 政体の選び方の候補（地理の成立条件・重み・確率）。建国の経緯の情報の中に出す */
function KindCandidates({ p }: { p: History['polities'][number] }) {
  return (
    <>
      {p.kindCandidates.map((c, k) => {
        // 古い保存は優先順の判定（最初に条件を満たした候補を採用）
        const chosen = c.chosen ?? (p.kindCandidates.every((x) => x.chosen === undefined) && k === p.kindCandidates.findIndex((x) => x.met));
        return (
          <div key={k} className={`mt-1 ${c.met ? '' : 'opacity-50'}`}>
            <div className={`text-[10px] ${chosen ? 'font-bold text-amber-200' : 'text-slate-400'}`}>
              {c.label} {c.p !== undefined ? `（確率 ${(c.p * 100).toFixed(1)}%）` : ''} {chosen ? '← 採用' : c.met ? '' : '（条件を満たさない）'}
            </div>
            {c.weights && (
              <div className="text-[10px] text-slate-500">
                重みの内訳: 地理 {c.weights.geo.toFixed(2)} + 近隣の制度 {c.weights.diffusion.toFixed(2)} + 分離元の継承 {c.weights.inherit.toFixed(1)}{c.weights.steppe < 1 ? ` × 草原 ${c.weights.steppe}` : ''}
              </div>
            )}
            <Facts facts={c.facts} />
          </div>
        );
      })}
    </>
  );
}
