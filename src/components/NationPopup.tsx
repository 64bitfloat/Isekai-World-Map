// 国の詳細のポップアップ: 地図で国を押すと、押した点の近くに開く（一覧から選んだときは地図の左上）。タブで 概要・特色・歴史・外交 を切り替える
import { LINEAGE_NOTE } from '../engine/overview';
import { useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useWorldStore } from '../store/useWorldStore';
import { BASIS_LABEL, politiesAt, polityTitle, snapshotAt } from '../engine/history';
import { nationTraits, TONE_NAME } from '../engine/nationTraits';
import { Chain, Composition, LanguageDetails, EventItem, Facts, TraitsSection, WealthSection, areaOf, fmtPop, landPct } from './NationTab';
import { fmtArea } from './terms';
import { SpecialtiesSection } from './SpecialtiesSection';
import { familyName, languageName, lineageOf } from '../engine/language';
import { KeepScroll, SectionTitle, TabBar } from './ui';
import { CapitalSection, PersonsSection, RuinSection } from './LoreSections';

type PopTab = 'overview' | 'traits' | 'specialties' | 'history' | 'diplomacy';
const TABS: { id: PopTab; label: string }[] = [
  { id: 'overview', label: '概要' },
  { id: 'traits', label: '特色' },
  { id: 'specialties', label: '特産' },
  { id: 'history', label: '歴史' },
  { id: 'diplomacy', label: '外交' },
];

const TONE_STYLE = { hostile: 'bg-rose-900 text-rose-200', tense: 'bg-amber-900 text-amber-200', friendly: 'bg-emerald-900 text-emerald-200', distant: 'bg-slate-800 text-slate-300' } as const;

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
  const [tab, setTab] = useState<PopTab>('overview');
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const open = !!world && !!history && history.world === world && polity !== null && !!history.polities[polity];
  // 押した点の右下に置き、はみ出すなら左側へ。上下は操作バーの上に収める。押した点そのものは隠さない
  useLayoutEffect(() => {
    const el = ref.current;
    if (!open || !el || !popupAt) {
      setPos(null);
      return;
    }
    const place = () => {
      const parent = el.offsetParent as HTMLElement | null;
      if (!parent) return;
      const pw = parent.clientWidth, ph = parent.clientHeight;
      const barH = parseFloat(getComputedStyle(parent).getPropertyValue('--bar-h')) || 0;
      const w = el.offsetWidth, h = el.offsetHeight;
      const gap = 16, margin = 8;
      let left = popupAt.x + gap;
      if (left + w > pw - margin) left = popupAt.x - gap - w;
      left = Math.max(margin, Math.min(pw - w - margin, left));
      const top = Math.max(margin, Math.min(ph - barH - 16 - h, popupAt.y - 48));
      setPos((p) => (p && p.left === left && p.top === top ? p : { left, top }));
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    if (el.offsetParent) ro.observe(el.offsetParent);
    return () => ro.disconnect();
  }, [open, popupAt, polity, tab]);
  if (!open) return null;

  const p = history.polities[polity];
  const snap = snapshotAt(history, year);
  const cur = politiesAt(history, year).find((x) => x.id === polity);
  const events = history.events.filter((e) => e.year <= year && e.polities.includes(polity));
  const wars = events.filter((e) => e.kind === 'war');
  const parent = p.parent >= 0 ? history.polities[p.parent] : null;
  const traits = cur ? nationTraits(history, polity, year) : null;

  return (
    <div
      ref={ref}
      className={`paper sheet absolute z-20 flex w-[min(400px,calc(100%-1.5rem))] flex-col overflow-hidden rounded-2xl text-slate-200 ${pos ? '' : 'left-3 top-3'} ${popupAt && !pos ? 'invisible' : ''}`}
      style={{ maxHeight: 'calc(100% - var(--bar-h, 0px) - 2rem)', ...(pos ? { left: pos.left, top: pos.top } : {}) }}
      role="dialog"
      aria-label={`${p.name}の詳細`}
    >
      <div className="flex items-start gap-2 px-3 pb-1.5 pt-2.5">
        <span className="mt-1 inline-block h-4 w-4 shrink-0 rounded-full border border-slate-600" style={{ background: `rgb(${p.color.join(',')})` }} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-bold text-slate-100">{polityTitle(history, polity, year)}</h2>
          <div className="text-[11px] text-slate-400">
            建国 {p.founded} 年{p.fell !== null && p.fell <= year ? ` ・ 滅亡 ${p.fell} 年` : ''}
            {parent && ` ・ ${parent.name}から独立`}
            {!cur && (year < p.founded ? '（まだ存在しない）' : '（この年には存在しない）')}
          </div>
        </div>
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

      <KeepScroll show={tab === 'overview'} className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-slate-900 p-3">
        {cur && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[11px]">
            <dt className="text-slate-400">面積</dt>
            <dd className="font-mono text-slate-100">{fmtArea(areaOf(history, snap.owner, polity))}（陸の {landPct(history, snap.owner, polity)}・{cur.provinces} 区画）</dd>
            <dt className="text-slate-400">人口</dt>
            <dd className="font-mono text-slate-100">{fmtPop(cur.population)}</dd>
            <dt className="text-slate-400">富</dt>
            <dd className="font-mono text-slate-100">
              {snap.wealth[polity]?.toFixed(1) ?? '0'}（交易 {snap.tradeWealth[polity]?.toFixed(1) ?? '0'}・魔導 {snap.magiWealth[polity]?.toFixed(1) ?? '0'}）
            </dd>
            {traits && (
              <>
                {snap.culture[snap.capital[polity]] >= 0 && (
                  <>
                    <dt className="text-slate-400">言語</dt>
                    <dd className="text-slate-100">
                      {languageName(history, snap.culture[snap.capital[polity]])}（{familyName(history, history.cultures[snap.culture[snap.capital[polity]]].family)}）
                      <div className="text-[10px] text-slate-400">系譜: {lineageOf(history, snap.culture[snap.capital[polity]]).map((c) => languageName(history, c)).join(' → ')}</div>
                      <div className="text-[10px] text-slate-500">{LINEAGE_NOTE}</div>
                    </dd>
                  </>
                )}
                <dt className="text-slate-400">統治の形</dt>
                <dd className="text-slate-100">{traits.regime.label}</dd>
                <dt className="text-slate-400" title="世界平均と比べて最も偏った部門（特化係数 ≥ 1.5）。国内で最大の部門ではない">特化部門</dt>
                <dd className="text-slate-100">{traits.industry.label}</dd>
                <dt className="text-slate-400">気風</dt>
                <dd className="text-slate-100">{traits.outlook.label}</dd>
              </>
            )}
          </dl>
        )}
        <div>
          <SectionTitle>建国の経緯</SectionTitle>
          <Chain chain={p.origin} />
          {p.basis && p.basis.length > 0 && (
            <p className="mt-0.5 text-[10px] text-slate-400">成立理由（政体の制度の効果と説明に使う）: {p.basis.map((b) => BASIS_LABEL[b]).join('・')}</p>
          )}
          {p.kindCandidates.length > 0 && (
            <details className="mt-1 rounded-lg bg-slate-950/70 px-2 py-1">
              <summary className="text-[10px] text-sky-300">政体の選び方（1. 地理の成立条件を満たす候補 → 2. 地理・近隣の制度・分離元の継承の重みに比例して選ぶ）</summary>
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
            </details>
          )}
        </div>
        {cur && <CapitalSection h={history} polity={polity} year={year} />}
        <Composition h={history} snap={snap} id={polity} />
      </KeepScroll>

      <KeepScroll show={tab === 'traits'} className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-slate-900 p-3">
        {cur ? (
          <>
            <TraitsSection h={history} id={polity} year={year} />
            {snap.culture[snap.capital[polity]] >= 0 && (
              <div>
                <h4 className="text-xs font-semibold text-slate-300">言語（首都の民族）</h4>
                <LanguageDetails h={history} culture={snap.culture[snap.capital[polity]]} />
              </div>
            )}
            <WealthSection h={history} id={polity} year={year} />
          </>
        ) : (
          <p className="text-[11px] text-slate-500">この年には国がないので、特色は計算できません。</p>
        )}
      </KeepScroll>

      <KeepScroll show={tab === 'specialties'} className="min-h-0 flex-1 overflow-y-auto bg-slate-900 p-3">
        {cur ? <SpecialtiesSection h={history} id={polity} year={year} /> : <p className="text-[11px] text-slate-500">この年には国がないので、特産は計算できません。</p>}
      </KeepScroll>

      <KeepScroll show={tab === 'history'} className="min-h-0 flex-1 space-y-1 overflow-y-auto bg-slate-900 p-3">
        <PersonsSection h={history} polity={polity} year={year} />
        <RuinSection h={history} polity={polity} year={year} />
        <SectionTitle>年代記（{year} 年まで・戦争 {wars.length} 回）</SectionTitle>
        {events.length === 0 && <p className="text-[11px] text-slate-500">記録なし</p>}
        {events.slice().reverse().map((e, k) => (
          <EventItem key={k} e={e} h={history} />
        ))}
      </KeepScroll>

      <KeepScroll show={tab === 'diplomacy'} className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-slate-900 p-3">
        {traits ? (
          <>
            <div>
              <SectionTitle>隣国との関係</SectionTitle>
              <p className="mb-1.5 text-[11px] text-slate-300">{traits.neighbors.label}</p>
              {traits.neighbors.list.length === 0 && <p className="text-[11px] text-slate-500">隣接する国がありません。</p>}
              <ul className="space-y-1">
                {traits.neighbors.list
                  .slice()
                  .sort((a, b) => b.wars - a.wars)
                  .map((n) => (
                    <li key={n.id}>
                      <button
                        type="button"
                        onClick={() => selectPolity(n.id, popupAt)}
                        className="flex w-full items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-2 py-1 text-left text-[11px] transition-colors hover:bg-slate-800"
                      >
                        <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-slate-600" style={{ background: `rgb(${history.polities[n.id].color.join(',')})` }} />
                        <span className="truncate font-bold text-slate-100">{history.polities[n.id].name}</span>
                        <span className={`shrink-0 rounded-full px-1.5 text-[10px] ${TONE_STYLE[n.tone]}`}>{TONE_NAME[n.tone]}</span>
                        <span className="ml-auto shrink-0 text-[10px] text-slate-400">
                          戦争 {n.wars} 回{Number.isFinite(n.lastWar) ? `（最後 ${n.lastWar} 年）` : ''}
                          {n.sameFaith ? '・同じ国教' : ''}
                          {n.tradeLinks > 0 ? `・交易路 ${n.tradeLinks}` : ''}
                        </span>
                      </button>
                    </li>
                  ))}
              </ul>
            </div>
            <details className="rounded-lg bg-slate-950/70 px-2 py-1 text-[11px]">
              <summary className="text-[10px] text-sky-300">関係の分け方（計算値）</summary>
              <Chain chain={traits.neighbors.chain} />
              <Facts facts={traits.neighbors.facts} />
            </details>
          </>
        ) : (
          <p className="text-[11px] text-slate-500">この年には国がないので、隣国はありません。</p>
        )}
      </KeepScroll>
    </div>
  );
}
