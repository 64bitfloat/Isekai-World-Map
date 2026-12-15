// 国家タブ: その年の国家一覧、選択した国の建国の経緯と年代記（すべて因果連鎖つき）
import { ChevronLeft, Swords, Crown, Flame, Wheat, Split, Sparkles, BookOpen, Languages, Gem, TrendingDown } from 'lucide-react';
import { useWorldStore } from '../store/useWorldStore';
import { MOTIVE_INFO, RELIGION_KIND, politiesAt, polityTitle, snapshotAt, type Fact, type HistEvent, type History, type Snapshot } from '../engine/history';
import { eraName, LoadSaveButton } from './Timeline';
import { explainWealth } from '../engine/wealth';
import { nationTraits } from '../engine/nationTraits';
import { loadSessionSave } from '../store/useWorldStore';
import { MINOR_PROVINCES, TIER_NAME, majorCount, polityTiers, provinceAreas, type PolityTier } from '../engine/mapStatus';
import { CELL_NOTE, fmtArea, term } from './terms';

const fmtPop = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}百万人` : `${Math.round(v / 1e4)}万人`);

const ICON = { war: Swords, found: Crown, fall: Flame, famine: Wheat, agriculture: Wheat, secession: Split, annex: Crown, religion: Sparkles, convert: BookOpen, culture: Languages, deplete: Gem, decline: TrendingDown } as const;

/** 国の陸の面積 [km²] */
function areaOf(h: History, owner: ArrayLike<number>, id: number): number {
  const A = provinceAreas(h);
  let a = 0;
  for (let i = 0; i < owner.length; i++) if (owner[i] === id) a += A[i];
  return a;
}
/** 国の面積が陸地全体に占める割合 */
function landPct(h: History, owner: ArrayLike<number>, id: number): string {
  const A = provinceAreas(h);
  const land = A.reduce((x, y) => x + y, 0);
  const v = areaOf(h, owner, id) / Math.max(1, land) * 100;
  return `${v < 1 ? v.toFixed(2) : v.toFixed(1)}%`;
}

export function Chain({ chain }: { chain: string[] }) {
  return (
    <ol className="mt-1 space-y-0.5 border-l border-slate-700 pl-2 text-[11px] leading-relaxed text-slate-300">
      {chain.map((c, k) => (
        <li key={k} className={c.startsWith('→') ? 'text-slate-200' : c.startsWith('能力') || c.startsWith('勢力均衡') ? 'text-sky-300' : 'text-slate-400'}>
          {term(c)}
        </li>
      ))}
    </ol>
  );
}

function fmtVal(f: Fact): string {
  if (!Number.isFinite(f.value)) return '未計算';
  const a = Math.abs(f.value);
  const v = a >= 1000 ? Math.round(f.value).toLocaleString() : Number.isInteger(f.value) ? String(f.value) : a < 0.01 ? f.value.toPrecision(3) : f.value.toFixed(2);
  return f.unit ? `${v} ${term(f.unit)}` : v;
}

/** 計算した根拠（保存値から再現できる入力値・比較・閾値） */
export function Facts({ facts }: { facts: Fact[] }) {
  return (
    <table className="mt-0.5 w-full text-[10px] leading-snug">
      <tbody>
        {facts.map((f, k) => (
          <tr key={k} className="align-top">
            <td className={`w-3 ${f.met === true ? 'text-emerald-400' : f.met === false ? 'text-slate-600' : 'text-slate-700'}`}>{f.met === true ? '✓' : f.met === false ? '✗' : '·'}</td>
            <td className="pr-1 text-slate-400">{term(f.label)}</td>
            <td className="whitespace-nowrap pr-1 text-right font-mono text-slate-200">{fmtVal(f)}</td>
            <td className="text-slate-500">{term(f.test ?? '')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function EventItem({ e, h, open }: { e: HistEvent; h: History; open?: boolean }) {
  const Icon = ICON[e.kind];
  const selectPolity = useWorldStore((s) => s.selectPolity);
  return (
    <details open={open} className="rounded border border-slate-800 bg-slate-900/60 px-2 py-1">
      <summary className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-200">
        <Icon className={`h-3 w-3 shrink-0 ${e.kind === 'war' ? 'text-rose-400' : e.kind === 'found' ? 'text-amber-300' : 'text-slate-400'}`} />
        <span className="font-mono text-[10px] text-slate-500">{e.year}年</span>
        <span className="truncate">{term(e.title)}</span>
        {e.kind === 'war' && <span className={`ml-auto shrink-0 text-[10px] ${e.success ? 'text-emerald-400' : 'text-slate-500'}`}>{e.success ? '攻撃側勝利' : '防衛成功'}</span>}
      </summary>
      {e.motives && (
        <div className="mt-1 flex flex-wrap gap-1">
          {e.motives.map((m) => (
            <span key={m} className="rounded bg-rose-950/60 px-1.5 text-[10px] text-rose-200">{MOTIVE_INFO[m].name}</span>
          ))}
        </div>
      )}
      {(e.facts || e.evidence) && <div className="mt-1 text-[10px] text-slate-500">解釈（地理から立てた仮説）</div>}
      <Chain chain={e.chain} />
      {(e.facts || e.evidence) && (
        <details className="mt-1 rounded bg-slate-950/60 px-1.5 py-0.5">
          <summary className="cursor-pointer text-[10px] text-sky-300">計算した根拠（判定に使った値・閾値）</summary>
          {e.evidence?.map((m) => (
            <div key={m.kind} className="mt-1">
              <div className="text-[10px] text-rose-200">動機: {MOTIVE_INFO[m.kind].name}（重み {m.weight.toFixed(2)}）</div>
              <Facts facts={m.facts} />
            </div>
          ))}
          {e.facts && (
            <div className="mt-1">
              {e.evidence && <div className="text-[10px] text-slate-300">開戦と勝敗</div>}
              <Facts facts={e.facts} />
            </div>
          )}
        </details>
      )}
      {e.polities.length > 1 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {e.polities.map((id) => (
            <button key={id} type="button" onClick={() => selectPolity(id)} className="rounded bg-slate-800 px-1.5 text-[10px] text-slate-300 hover:bg-slate-700">
              {h.polities[id].name}
            </button>
          ))}
        </div>
      )}
    </details>
  );
}

/** 国の民族・信仰の構成 */
function Composition({ h, snap, id }: { h: History; snap: Snapshot; id: number }) {
  const mine: number[] = [];
  for (let i = 0; i < snap.owner.length; i++) if (snap.owner[i] === id) mine.push(i);
  const cap = snap.capital[id];
  if (cap < 0 || mine.length === 0) return null;
  const tally = (arr: Int16Array) => {
    const m = new Map<number, number>();
    for (const i of mine) m.set(arr[i], (m.get(arr[i]) ?? 0) + snap.population[i]);
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ k, share: v / Math.max(1, total) }));
  };
  const cul = tally(snap.culture);
  const rel = tally(snap.religion);
  const sc = snap.culture[cap], sr = snap.religion[cap];
  const cName = (k: number) => (k < 0 ? '狩猟採集民' : h.cultures[k].name);
  const rName = (k: number) => (k < 0 ? '祖霊・精霊信仰' : h.religions[k].name);
  const minority = cul.filter((c) => c.k !== sc).reduce((a, c) => a + c.share, 0);
  const heresy = rel.filter((c) => c.k !== sr).reduce((a, c) => a + c.share, 0);
  return (
    <div className="space-y-2">
      <h4 className="text-xs font-semibold text-slate-300">民族と信仰</h4>
      <div className="text-[11px] text-slate-300">
        支配層: <span className="text-amber-200">{cName(sc)}</span> ・ 国教: <span className="text-violet-300">{rName(sr)}</span>
        {sr >= 0 && <span className="text-slate-500">（{RELIGION_KIND[h.religions[sr].kind]}）</span>}
      </div>
      <div className="text-[11px] text-slate-400">
        人口の構成: {cul.slice(0, 4).map((c) => `${cName(c.k)} ${Math.round(c.share * 100)}%`).join('・')}
      </div>
      <div className="text-[11px] text-slate-400">
        信仰の構成: {rel.slice(0, 4).map((c) => `${rName(c.k)} ${Math.round(c.share * 100)}%`).join('・')}
      </div>
      {(minority > 0.3 || heresy > 0.3) && (
        <p className="rounded bg-rose-950/40 px-2 py-1 text-[11px] leading-relaxed text-rose-200">
          {minority > 0.3 && `人口の ${Math.round(minority * 100)}% が支配層と違う民族`}
          {minority > 0.3 && heresy > 0.3 && '、'}
          {heresy > 0.3 && `${Math.round(heresy * 100)}% が国教と違う信仰`}
          {' → 徴税・徴兵が進まず、首都から遠い地域ほど民族の独立が起きやすい'}
        </p>
      )}
      {sr >= 0 && (
        <details className="text-[11px]">
          <summary className="cursor-pointer text-slate-400">{rName(sr)}の成り立ち（{h.religions[sr].founded} 年）</summary>
          <Chain chain={h.religions[sr].chain} />
        </details>
      )}
    </div>
  );
}

/** 民族・宗教モードの一覧 */
function GroupList({ h, snap, mode }: { h: History; snap: Snapshot; mode: 'culture' | 'religion' }) {
  const arr = mode === 'culture' ? snap.culture : snap.religion;
  const m = new Map<number, { n: number; pop: number }>();
  for (let i = 0; i < arr.length; i++) {
    const e = m.get(arr[i]) ?? { n: 0, pop: 0 };
    e.n++;
    e.pop += snap.population[i];
    m.set(arr[i], e);
  }
  const rows = [...m.entries()].filter(([k]) => k >= 0).sort((a, b) => b[1].pop - a[1].pop);
  return (
    <div className="space-y-1">
      <h4 className="text-xs font-semibold text-slate-300">{mode === 'culture' ? '民族（言語）' : '宗教'}</h4>
      {rows.map(([k, v]) => {
        const g = mode === 'culture' ? h.cultures[k] : h.religions[k];
        const parent = mode === 'culture' && h.cultures[k].parent >= 0 ? h.cultures[h.cultures[k].parent].name : null;
        return (
          <details key={k} className="rounded border border-slate-800 bg-slate-900/60 px-2 py-1">
            <summary className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-200">
              <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: `rgb(${g.color.join(',')})` }} />
              <span className="truncate">{g.name}</span>
              <span className="ml-auto shrink-0 font-mono text-[10px] text-slate-500">{v.n} 区画 {fmtPop(v.pop)}</span>
            </summary>
            <div className="mt-1 text-[10px] text-slate-500">
              {g.founded} 年成立{mode === 'religion' ? ` ・ ${RELIGION_KIND[h.religions[k].kind]}` : parent ? ` ・ ${parent}から分化` : ''}
            </div>
            <Chain chain={g.chain} />
          </details>
        );
      })}
    </div>
  );
}

export function NationTab() {
  const mode = useWorldStore((s) => s.politicalMode);
  const world = useWorldStore((s) => s.world);
  const history = useWorldStore((s) => s.history);
  const year = useWorldStore((s) => s.year);
  const polity = useWorldStore((s) => s.polity);
  const selectPolity = useWorldStore((s) => s.selectPolity);
  const startPhase2 = useWorldStore((s) => s.startPhase2);
  const session = useWorldStore((s) => s.session);
  const loadSave = useWorldStore((s) => s.loadSave);
  const backToChoice = useWorldStore((s) => s.backToChoice);
  const busy = useWorldStore((s) => s.busy);
  const autoRun = useWorldStore((s) => s.autoRun);
  useWorldStore((s) => s.sessionRev);
  const toggleWatch = useWorldStore((s) => s.toggleWatch);

  if (!world) return null;
  if (!history || history.world !== world) {
    const saved = loadSessionSave(world);
    return (
      <div className="space-y-3 text-xs text-slate-400">
        <p className="leading-relaxed">
          フェーズ 2: この大陸図を固定して、農耕の始まりから 3000 年の歴史を 10 年ずつ作ります。
          戦争や独立が起きそうな分岐点では止まり、要因（ファクター）・計算値・確率・波及を示したカードから選べます。
          主要国の分岐点は手動、それ以外は自動で進みます（下の年表の「自動と手動」で変えられます）。
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => startPhase2(false)} className="rounded bg-sky-600 px-3 py-1.5 text-white hover:bg-sky-500">
            この大陸で歴史を始める
          </button>
          {saved && (
            <button type="button" onClick={() => startPhase2(true)} className="rounded border border-amber-600 px-3 py-1.5 text-amber-200 hover:bg-amber-900/40">
              保存した続きから再開（{saved.year} 年・選択 {saved.choices.length} 回{saved.pending ? '・分岐点で停止中' : ''}）
            </button>
          )}
          <LoadSaveButton className="rounded border border-slate-600 px-3 py-1.5 text-slate-200 hover:bg-slate-800" onLoad={loadSave} />
        </div>
      </div>
    );
  }

  const list = politiesAt(history, year);
  const snap = snapshotAt(history, year);

  if (polity !== null && history.polities[polity]) {
    const p = history.polities[polity];
    const cur = list.find((x) => x.id === polity);
    const events = history.events.filter((e) => e.year <= year && e.polities.includes(polity));
    const wars = events.filter((e) => e.kind === 'war');
    const parent = p.parent >= 0 ? history.polities[p.parent] : null;
    return (
      <div className="space-y-3">
        <button type="button" onClick={() => selectPolity(null)} className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-200">
          <ChevronLeft className="h-3 w-3" /> 国家一覧
        </button>
        <div className="flex items-center gap-2">
          <span className="inline-block h-4 w-4 rounded-sm" style={{ background: `rgb(${p.color.join(',')})` }} />
          <h3 className="text-sm font-semibold text-slate-100">{polityTitle(history, polity, year)}</h3>
          {session && (
            <label className="ml-auto flex items-center gap-1 text-[10px] text-slate-400" title="注目国があると、注目国が関わる分岐点だけを提示します">
              <input type="checkbox" className="accent-amber-400" checked={session.policy.watched.includes(polity)} onChange={() => toggleWatch(polity)} />
              注目国
            </label>
          )}
        </div>
        <div className="text-[11px] text-slate-400">
          建国 {p.founded} 年{p.fell !== null && p.fell <= year ? ` ・ 滅亡 ${p.fell} 年` : ''}
          {parent && ` ・ ${parent.name}から独立`}
          {cur ? ` ・ 面積 ${fmtArea(areaOf(history, snap.owner, polity))}（陸の ${landPct(history, snap.owner, polity)}、${cur.provinces} 区画）・ 人口 ${fmtPop(cur.population)} ・ 富 ${snap.wealth[polity]?.toFixed(1) ?? '0'}（交易 ${snap.tradeWealth[polity]?.toFixed(1) ?? '0'}・魔導 ${snap.magiWealth[polity]?.toFixed(1) ?? '0'}）` : year < p.founded ? '（まだ存在しない）' : ''}
          {snap.capital[polity] < 0 && year >= p.founded && '（この年には存在しない）'}
        </div>
        <div>
          <h4 className="text-xs font-semibold text-slate-300">建国の経緯</h4>
          <Chain chain={p.origin} />
          {p.kindCandidates.length > 0 && (
            <details className="mt-1 rounded bg-slate-950/60 px-1.5 py-0.5">
              <summary className="cursor-pointer text-[10px] text-sky-300">政体の判定（候補を優先順に評価）</summary>
              {p.kindCandidates.map((c, k) => {
                const first = p.kindCandidates.findIndex((x) => x.met);
                return (
                  <div key={k} className={`mt-1 ${k > first ? 'opacity-50' : ''}`}>
                    <div className={`text-[10px] ${k === first ? 'text-amber-200' : 'text-slate-400'}`}>
                      {k + 1}. {c.label} {k === first ? '← 採用' : c.met ? '（条件は満たすが優先順位が低い）' : ''}
                    </div>
                    <Facts facts={c.facts} />
                  </div>
                );
              })}
            </details>
          )}
        </div>
        <WealthSection h={history} id={polity} year={year} />
        <TraitsSection h={history} id={polity} year={year} />
        <Composition h={history} snap={snap} id={polity} />
        <div>
          <h4 className="mb-1 text-xs font-semibold text-slate-300">年代記（{year} 年まで・戦争 {wars.length} 回）</h4>
          <div className="space-y-1">
            {events.length === 0 && <p className="text-[11px] text-slate-500">記録なし</p>}
            {events.slice().reverse().map((e, k) => (
              <EventItem key={k} e={e} h={history} />
            ))}
          </div>
        </div>
      </div>
    );
  }

  const recent = history.events.filter((e) => e.year <= year && e.kind !== 'agriculture').slice(-12).reverse();
  const tiers = polityTiers(history, year);
  const k = majorCount(list.length);
  const TIER_NOTE: Record<PolityTier, string> = {
    major: `人口か区画の数が上位 ${k} 位以内（国の数の 1 割、最低 5・最大 12）`,
    middle: '主要国でも小国でもない国',
    minor: `主要国でなく、区画が ${MINOR_PROVINCES} 以下`,
  };
  return (
    <div className="space-y-3">
      <div className="text-[11px] text-slate-400">
        農耕暦 {year} 年（{eraName(year)}）・ 国家 {list.length} ・ 地図の国をクリックで詳細
      </div>
      <div className="text-[10px] text-slate-500">{CELL_NOTE}</div>
      {mode !== 'nation' && <GroupList h={history} snap={snap} mode={mode} />}
      <div className={`max-h-72 space-y-0.5 overflow-y-auto pr-1 ${mode !== 'nation' ? 'hidden' : ''}`}>
        {(['major', 'middle', 'minor'] as PolityTier[]).map((tier) => {
          const rows = list.filter((x) => tiers.get(x.id) === tier);
          if (rows.length === 0) return null;
          return (
            <div key={tier}>
              <div className="sticky top-0 bg-slate-900/95 px-1 pt-1 text-[10px] text-slate-400" title={TIER_NOTE[tier]}>
                {TIER_NAME[tier]}（{rows.length}）
              </div>
              {rows.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  onClick={() => selectPolity(x.id)}
                  className={`flex w-full items-center gap-2 rounded px-1.5 py-0.5 text-left hover:bg-slate-800 ${tier === 'major' ? 'text-xs font-semibold text-amber-100' : tier === 'minor' ? 'text-[11px] text-slate-400' : 'text-xs text-slate-200'}`}
                >
                  <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: `rgb(${history.polities[x.id].color.join(',')})` }} />
                  <span className="truncate">{polityTitle(history, x.id, year)}</span>
                  <span className="ml-auto shrink-0 font-mono text-[10px] font-normal text-slate-500">陸の{landPct(history, snap.owner, x.id)} {fmtPop(x.population)} 富{(snap.wealth[x.id] ?? 0).toFixed(1)}</span>
                </button>
              ))}
            </div>
          );
        })}
      </div>
      <div>
        <h4 className="mb-1 text-xs font-semibold text-slate-300">最近の出来事</h4>
        <div className="space-y-1">
          {recent.map((e, k) => (
            <EventItem key={k} e={e} h={history} />
          ))}
        </div>
      </div>
      {session && session.choices.length > 0 && (
        <div>
          <h4 className="mb-1 text-xs font-semibold text-slate-300">選択の履歴（{session.choices.length} 回・新しい順）</h4>
          <div className="space-y-1">
            {session.choices.map((c, idx) => ({ c, idx })).slice(-15).reverse().map(({ c, idx }) => {
              const sameYear = session.choices.filter((x) => x.year === c.year);
              const res = c.mode === 'random'
                ? `ランダム → ${c.outcome === 'happened' ? '起きた' : c.outcome === 'none' ? '起きなかった' : '判定待ち'}`
                : `${c.mode === 'multi' ? `${c.selected.length} 枚から確率で` : '選択'} → ${c.options.find((o) => o.key === c.result)?.title ?? c.result}`;
              return (
                <details key={c.id} className="rounded bg-slate-950/50 px-1.5 py-0.5 text-[11px]">
                  <summary className="cursor-pointer">
                    <span className="font-mono text-amber-200">{c.year}</span>
                    {sameYear.length > 1 && <span className="text-slate-500">（同じ年の {sameYear.indexOf(c) + 1}/{sameYear.length}）</span>} {term(c.title)} <span className="text-slate-400">{term(res)}</span>
                  </summary>
                  <button
                    type="button"
                    disabled={!!busy || !!autoRun}
                    onClick={() => window.confirm(`${c.year} 年の分岐「${term(c.title)}」に戻り、カードをもう一度出しますか？ これ以降の選択（${session.choices.length - idx} 回）は消えます。`) && backToChoice(idx)}
                    className="mt-0.5 rounded border border-slate-600 px-1.5 text-[10px] text-sky-200 hover:bg-slate-800 disabled:opacity-40"
                  >
                    この分岐に戻る
                  </button>
                  <ul className="mt-0.5 pl-3 text-slate-400">
                    {c.options.map((o) => (
                      <li key={o.key} className={o.key === c.result ? 'text-amber-100' : ''}>
                        {c.selected.includes(o.key) ? '☑' : '☐'} {o.title}（{(o.p * 100).toFixed(1)}%{o.factor ? `・${o.factor}` : ''}）
                      </li>
                    ))}
                  </ul>
                  <Facts facts={c.facts} />
                </details>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/** 豊かさの内訳: 交易の富と魔導産業の富、その因果と計算値 */
function WealthSection({ h, id, year }: { h: History; id: number; year: number }) {
  const w = explainWealth(h, id, year);
  if (!w) return null;
  return (
    <div>
      <h4 className="text-xs font-semibold text-slate-300">
        豊かさの内訳（富 {w.total.toFixed(2)} = 交易 {w.trade.toFixed(2)} + 魔導産業 {w.magi.toFixed(2)}）
      </h4>
      <div className="my-1 flex h-1.5 overflow-hidden rounded bg-slate-800" title={`魔導産業 ${Math.round(w.magiShare * 100)}%`}>
        <div className="bg-amber-500" style={{ width: `${(1 - w.magiShare) * 100}%` }} />
        <div className="bg-violet-500" style={{ width: `${w.magiShare * 100}%` }} />
      </div>
      <Chain chain={w.chain} />
      <details className="mt-1 rounded bg-slate-950/60 px-1.5 py-0.5">
        <summary className="cursor-pointer text-[10px] text-sky-300">計算値</summary>
        <Facts facts={w.facts} />
      </details>
    </div>
  );
}

/** 国の特色の材料（計算値による分類）。説明文の生成は第 3 ラウンド §5 で行う */
function TraitsSection({ h, id, year }: { h: History; id: number; year: number }) {
  const t = nationTraits(h, id, year);
  if (!t) return null;
  const rows: [string, string, Fact[], string[]][] = [
    ['主要産業', `${t.industry.label}${t.industry.specialties.length ? `（特産品: ${t.industry.specialties.join('、')}）` : ''}`, t.industry.facts, t.industry.chain],
    ['食の基盤', t.food.label, t.food.facts, t.food.chain],
    ['魔物との関係', t.monsters.label, t.monsters.facts, t.monsters.chain],
    ['魔法の使われ方', t.magic.label, t.magic.facts, t.magic.chain],
    ['気風', t.outlook.label, t.outlook.facts, t.outlook.chain],
    ['近隣との関係', t.neighbors.label, t.neighbors.facts, t.neighbors.chain],
  ];
  return (
    <div>
      <h4 className="text-xs font-semibold text-slate-300">国の特色（計算値による分類）</h4>
      <details className="mt-0.5 rounded bg-slate-950/40 px-1.5 py-0.5" open>
        <summary className="cursor-pointer text-[11px] text-slate-400">なぜこの特色か（解釈。根拠は下の計算値と各項目）</summary>
        <p className="mt-0.5 text-[11px] leading-relaxed text-slate-200">{t.story.join('')}</p>
        <Facts facts={t.geography.facts} />
      </details>
      {rows.map(([k, v, facts, chain]) => (
        <details key={k} className="mt-0.5 rounded bg-slate-950/40 px-1.5 py-0.5">
          <summary className="cursor-pointer text-[11px]">
            <span className="text-slate-400">{k}:</span> <span className="text-slate-100">{v}</span>
          </summary>
          <Chain chain={chain} />
          <Facts facts={facts} />
        </details>
      ))}
    </div>
  );
}
