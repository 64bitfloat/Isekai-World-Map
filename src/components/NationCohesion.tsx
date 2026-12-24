// 国のまとまりの内訳（次の作業 44 周目。表示だけ。値は engine/nationCohesion.ts の結果をそのまま出す）:
//  1. 統治の届かない土地・新しく加わった土地  2. 首都から遠い人口  3. 割れる条件（いまの値と、要る値）  4. 実際に割れた・割れなかった記録
// 別々の内訳のまま並べ、一つの点数にはまとめない。条件（起こりうること）と記録（起きたこと）は欄を分ける
import { useMemo, useState, type ReactNode } from 'react';
import { CONQUEST_MEMORY, HISTORY_STEP, HISTORY_YEARS, REVOLT_POP, SECESSION_ALIEN, SECESSION_FAR, SECESSION_POP, STATE_POP, secessionPopThreshold, type History } from '../engine/history';
import { CO, CO_RULE, OPEN_RULE, bandNote, crisisHistory, nationCohesion, openWhy, type BandKey, type Check, type Cohesion, type CrisisRecord, type OpenLands, type Part } from '../engine/nationCohesion';
import { WC } from '../engine/warCost';
import { capitalName } from './NationCompare';
import { phaseEmpty } from '../engine/polityPhase';
import { eventFaithText } from '../engine/faithNames';
import { polityNameOf } from './names';
import { POP_SCOPE, term } from './terms';
import { BTN, InfoTip, SectionTitle } from './ui';

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const man = (v: number) => Number((v / 1e4).toFixed(1));
const days = (v: number) => (Number.isFinite(v) ? `${v.toFixed(0)} 日` : '領内をたどって届かない');

/** 概要に出す 1 行: 別々の二つの数と、内訳を開くボタン */
export function CohesionSummary({ h, id, year, onOpen }: { h: History; id: number; year: number; onOpen: () => void }) {
  const c = useMemo(() => nationCohesion(h, id, year), [h, id, year, h.snapshots.length]);
  if (!c) return null;
  return (
    <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-2 py-1 text-[11px]" data-testid="cohesion-summary">
      <span className="min-w-0 flex-1 text-slate-300">
        <span className="text-slate-400">統治の到達範囲の外: </span>{c.beyond.provinces} 区画（{POP_SCOPE.human}の {pct(c.beyond.humanShare)}）
        <span className="text-slate-400">・直近 {CO.recent} 年に力で取った土地: </span>{c.taken.provinces} 区画
      </span>
      <button type="button" onClick={onOpen} className={`${BTN} shrink-0 max-sm:min-h-11`}>まとまりの内訳</button>
    </div>
  );
}

/** 区画の数と三つの割合の表。375 px でも 5 列で読めるように、数だけを短く出す */
function PartTable({ head, rows, testId }: { head: string; rows: { k: ReactNode; note?: string; part: Part; strong?: boolean }[]; testId: string }) {
  return (
    <table className="w-full table-fixed text-[11px]" data-testid={testId}>
      <colgroup><col className="w-[36%]" /><col className="w-[13%]" /><col /><col /><col /></colgroup>
      <thead>
        <tr className="border-b border-slate-700 align-bottom text-[10px] text-slate-400">
          <th scope="col" className="py-0.5 text-left font-normal">{head}</th>
          {['区画', '区画 %', '面積 %', `${POP_SCOPE.human} %`].map((x) => <th key={x} scope="col" className="py-0.5 pl-1 text-right font-normal">{x}</th>)}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className={`align-top ${r.strong ? 'border-t border-slate-600 font-bold' : 'border-b border-slate-800/70'}`}>
            <th scope="row" className="py-0.5 pr-1 text-left font-normal text-slate-300">{r.k}{r.note && <div className="text-[10px] text-slate-500">{r.note}</div>}</th>
            {[String(r.part.provinces), pct(r.part.provinceShare), pct(r.part.areaShare), pct(r.part.humanShare)].map((x, j) => <td key={j} className="py-0.5 pl-1 text-right font-mono text-slate-200">{x}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const BAND_NAME: Record<BandKey, (R: number) => [string, string]> = {
  near: (R) => ['近い', `${(R * CO_RULE.rivalReach).toFixed(0)} 日以内`],
  mid: (R) => ['範囲の内', `〜${R.toFixed(0)} 日`],
  outer: (R) => ['範囲の外', `〜${(R * SECESSION_FAR).toFixed(0)} 日`],
  far: (R) => ['遠すぎる', `${(R * SECESSION_FAR).toFixed(0)} 日超`],
  cut: () => ['届かない', '領内をたどれない'],
};
const Mark = ({ ok }: { ok: boolean }) => <span className={`shrink-0 font-bold ${ok ? 'text-amber-300' : 'text-slate-500'}`}>{ok ? '満たす' : '満たさない'}</span>;
function CheckLine({ what, c, unit }: { what: string; c: Check; unit: string }) {
  return (
    <li className="flex items-baseline gap-2 border-l border-slate-700 pl-2">
      <span className="min-w-0 flex-1 text-slate-300">{what}: いま {c.now} {unit}（{c.need} 以上{c.met ? '' : `。あと ${c.need - c.now}`}）</span>
      <Mark ok={c.met} />
    </li>
  );
}
const Line = ({ children }: { children: ReactNode }) => <li className="border-l border-slate-700 pl-2 text-slate-300">{children}</li>;
function RiskCard({ title, when, children, result, testId }: { title: string; when: string; children: ReactNode; result: ReactNode; testId: string }) {
  return (
    <div className="rounded border border-slate-800 bg-slate-950/60 px-2 py-1.5 text-[11px]" data-testid={testId}>
      <div className="font-bold text-slate-100">{title}</div>
      <div className="text-[10px] text-slate-400">{when}</div>
      <ul className="mt-1 space-y-0.5">{children}</ul>
      <p className="mt-1 text-slate-200">{result}</p>
    </div>
  );
}

function Risks({ c }: { c: Cohesion }) {
  const { civil, collapse, secession: s } = c.risk, r = c.risk;
  return (
    <div className="space-y-1.5" data-testid="cohesion-risks">
      <SectionTitle
        info={
          <div className="space-y-1">
            <p>歴史の計算と同じ条件・同じ式を、{c.year} 年の記録に当てはめた値。これから起こることの予測ではない。次の判定までに領土・人口・勢いは動く。係数と閾値はすべて仮置き。</p>
            <p className="text-slate-400">征服の勢いは、勝つたびに増えて 10 年ごとに薄れる値で、記録にないので戦争と分立の記録から作り直した。征服の記憶は、勢いの頂点がゆっくり薄れた値。</p>
            <p className="text-slate-400">「力で取られた区画」は、前の持ち主が取った分も数える（歴史の計算と同じ数え方）。</p>
          </div>
        }
      >
        割れる条件（起こりうること）
      </SectionTitle>
      <p className="text-[11px] text-slate-300" data-testid="risk-inputs">
        条件に入る値: 範囲の外の区画 {pct(r.over)}・{CONQUEST_MEMORY} 年以内に力で取られた区画 {pct(r.conq)}・征服の勢い {r.momentum.toFixed(2)}・征服の記憶と今の勢いの差 {r.heir.toFixed(2)}
      </p>
      <RiskCard
        testId="risk-civil" title="1. 継承争いが内戦になる" when={`継承の危機が続いていないとき、${HISTORY_STEP} 年ごとに判定。現在の条件なら ${pct(r.crisisP)}`}
        result={civil.met ? <>条件がそろっている。継承争いが起きたとき、内戦で割れる確率は <b>{pct(civil.p)}</b>（最大 {civil.parties} か国が分かれる）</> : <>条件がそろわないので、継承争いが起きても内戦の判定はない</>}
      >
        <CheckLine what="区画の数" c={civil.size} unit="区画" />
        <CheckLine what={`首都から ${civil.rivalDays.toFixed(0)} 日より遠く、${POP_SCOPE.human}が ${(STATE_POP * CO_RULE.rivalPop) / 1e4} 万人を超える区画`} c={civil.rivals} unit="区画" />
        {!civil.rivals.met && <Line>{civil.farthest === null ? 'この人口の区画がない' : `この人口の区画のうち最も遠いものは、首都から ${days(civil.farthest)}`}</Line>}
      </RiskCard>
      <RiskCard
        testId="risk-collapse" title="2. 首都を奪われて中央が崩れる" when="首都を失ったときだけ判定する"
        result={collapse.size.met ? <>首都を奪われたとき、崩れる確率の目安は <b>{pct(collapse.p)}</b>、継承の危機の最中なら <b>{pct(collapse.pCrisis)}</b>（残る土地と新しい首都で変わる）</> : <>残る区画が少ないので、首都を失っても崩壊の判定はない</>}
      >
        <CheckLine what="首都のほかに残る区画" c={collapse.size} unit="区画" />
      </RiskCard>
      <RiskCard
        testId="risk-secession" title="3. 遠い土地・征服地が独立する" when={s.next > HISTORY_YEARS ? `判定は ${CO_RULE.secessionEvery} 年ごと（計算は ${HISTORY_YEARS} 年まで）` : `判定は ${CO_RULE.secessionEvery} 年ごと（次は ${s.next} 年）`}
        result={!s.size.met ? <>国が小さいので、独立の判定はない</> : <>
          {s.candidates > 0 ? <>いまの候補は {s.candidates} 区画で、独立が起きる確率は <b>{pct(s.p)}</b></> : <>いまは候補がないので、独立の判定はない</>}
          。{s.candidatesCrisis > 0 ? <>継承の危機の最中なら、候補は {s.candidatesCrisis} 区画・確率 <b>{pct(s.pCrisis)}</b></> : <>継承の危機の最中でも候補はない</>}
        </>}
      >
        <CheckLine what="区画の数" c={s.size} unit="区画" />
        <Line>遠すぎる区画（到達範囲の {SECESSION_FAR} 倍 = {(c.reach * SECESSION_FAR).toFixed(0)} 日超。領内をたどって届かない区画も含む）{c.bands.filter((b) => b.key === 'far' || b.key === 'cut').reduce((a, b) => a + b.provinces, 0)} 区画のうち、人口条件を満たすもの: {s.far} 区画</Line>
        <Line>民族も信仰も首都と違い、{(c.reach * SECESSION_ALIEN).toFixed(0)} 日より遠く、人口条件を満たす区画: {s.alien}</Line>
        <Line>{CONQUEST_MEMORY} 年以内に力で取られた、民族が違い、人口条件（反乱）を満たす区画: {s.revoltCrisis}（候補になるのは、継承の危機か、征服の勢いが {CO_RULE.weak} 未満のとき。{s.weak ? 'いまは勢いが足りず、候補に入る' : 'いまは勢いがあり、危機でなければ候補に入らない'}）</Line>
        <li className="pl-2 text-[10px] text-slate-400" data-testid="secession-pop">人口条件: {POP_SCOPE.human}が {man(secessionPopThreshold(SECESSION_POP))} 万人（反乱は {man(secessionPopThreshold(REVOLT_POP))} 万人）を超える。乾燥気候で水源のない区画は {man(secessionPopThreshold(SECESSION_POP, true))} 万人（反乱は {man(secessionPopThreshold(REVOLT_POP, true))} 万人）。小さな区画は遠くても候補にならない。</li>
      </RiskCard>
    </div>
  );
}

const KIND: Record<CrisisRecord['kind'], string> = { civilwar: '継承争いの内戦', collapse: '首都を失った後の中央崩壊', secession: '一部の独立', held: '首都を失ったが、中央崩壊は起きなかった', crisis: '継承の危機' };
const PAGE = 6;
function CrisisList({ h, id, year, alive }: { h: History; id: number; year: number; alive: boolean }) {
  const { records, now } = useMemo(() => crisisHistory(h, id, year), [h, id, year, h.snapshots.length]);
  const [all, setAll] = useState(false);
  const shown = all ? records : records.slice(0, PAGE), count = (k: CrisisRecord['kind']) => records.filter((r) => r.kind === k).length, split = records.filter((r) => r.split).length;
  const floor = <p className="mb-1 text-[10px] text-slate-400" data-testid="crisis-floor">継承の危機は、内戦になったときか、その最中の戦争・独立の記録があるときしか分からない。ほかにも耐えた危機がありうるので、割れなかった回数は下限。</p>;
  return (
    <div data-testid="crisis-history" data-split={split} data-held={records.length - split}>
      <SectionTitle
        info={
          <div className="space-y-1">
            <p>出来事の記録から集めた、割れた記録と、割れずに残った記録。</p>
            <p className="text-slate-400">継承の危機そのものは、内戦になったときだけ出来事として記録される。ほかの危機は、その間に攻められた・独立が起きた記録に「継承の危機の最中」とあるときだけ分かる。回数は少なくともの数で、記録に残らない危機がありうる。</p>
            <p className="text-slate-400">独立の判定で割れなかった回と、継承争いが内戦にならずに収まった回は、記録にないので出せない。</p>
          </div>
        }
      >
        実際に起きた危機と結果（{year} 年までの記録）
      </SectionTitle>
      {alive && <p className="mb-1 text-[11px] text-slate-300" data-testid="crisis-now" data-now={now}>{now === 'yes' ? `${year} 年は、継承の危機の最中` : now === 'no' ? `${year} 年は、継承の危機ではない（この年の戦争・独立の記録から）` : `${year} 年に継承の危機の最中かどうかは、記録からは分からない`}。</p>}
      {records.length === 0 ? <><p className="text-[11px] text-slate-400" data-testid="crisis-none">割れた記録も、危機に耐えた記録もない。</p>{floor}</> : (
        <>
          <p className="mb-1 text-[11px] text-slate-200">
            <b>割れた {split} 回</b>（内戦 {count('civilwar')}・中央崩壊 {count('collapse')}・独立 {count('secession')}）／{records.length > split ? <><b>割れなかった記録は少なくとも {records.length - split} 回</b>（首都を失って残った {count('held')}・継承の危機 {count('crisis')} 以上）</> : <b>割れなかった記録なし</b>}
          </p>
          {floor}
          <ul className="space-y-1">
            {shown.map((r) => (
              <li key={`${r.kind}-${r.events[0]}`} className="rounded border border-slate-800 bg-slate-950/60 px-2 py-1 text-[11px]" data-testid="crisis-record" data-kind={r.kind} data-year={r.year}>
                <div className="flex items-baseline gap-2">
                  <span className="min-w-0 flex-1 text-slate-200"><span className="font-mono text-slate-400">{r.year}年</span> {KIND[r.kind]}</span>
                  <span className={`shrink-0 rounded-full px-1.5 text-[10px] ${r.split ? 'bg-rose-900 text-rose-200' : 'bg-emerald-900 text-emerald-200'}`}>{r.split ? '割れた' : '割れなかった'}</span>
                </div>
                <div className="text-slate-400">
                  {r.split && <>{r.parties.map((p) => polityNameOf(h, p)).join('・')}が分かれ、{r.lost} 区画が離れた。</>}
                  {r.kind === 'crisis' && <>始まりは {r.start![0] === r.start![1] ? `${r.start![0]} 年` : `${r.start![0]}〜${r.start![1]} 年のどこか`}。その間に攻められ、守った {r.defended} 回・敗れた {r.defeated} 回。割れた記録はない。</>}
                  {r.kind === 'held' && <>{term(eventFaithText(h, h.events[r.events[0]], 'title').text)}。</>}
                  {r.p !== null && <>判定の確率 {pct(r.p)}{r.kind === 'held' ? '（崩壊しなかった）' : ''}。</>}
                  {(r.kind === 'secession' || r.kind === 'collapse') && r.crisis !== null && <>{r.crisis ? '継承の危機の最中だった' : '継承の危機ではなかった'}。</>}
                </div>
              </li>
            ))}
          </ul>
          {records.length > shown.length && <button type="button" onClick={() => setAll(true)} className={`${BTN} mt-1 max-sm:min-h-11`}>前の {records.length - shown.length} 件も見る</button>}
        </>
      )}
    </div>
  );
}

const OPEN_PAGE = 4;
/** 統合の途中の土地と、戦争の疲弊（次の作業 50 周目） */
function OpenSection({ h, o, year }: { h: History; o: OpenLands; year: number }) {
  const [all, setAll] = useState(false), shown = all ? o.lands : o.lands.slice(0, OPEN_PAGE);
  return (
    <div data-testid="cohesion-open" data-lands={o.lands.length}>
      <SectionTitle info={<p>{term(OPEN_RULE)}。</p>}>統合の途中の土地（{year} 年）</SectionTitle>
      {!o.lands.length ? <p className="text-[11px] text-slate-400">力で取られて、まだ統合の途中の区画はない。</p> : (
        <>
          <p className="mb-1 text-[11px] text-slate-300">
            {o.lands.length} 区画で、税と兵が中央に届く割合は平均 <b>{pct(o.mean!)}</b>（{POP_SCOPE.human}の人口で重みをつけた平均）。届かない富は {o.lost > 0 && o.lost < 0.0005 ? '0.001 未満' : o.lost.toFixed(3)}（交易と魔導産業の富の {pct(o.lostShare)}）。
          </p>
          <ul className="space-y-1 text-[11px]">
            {shown.map((x) => (
              <li key={x.province} className="border-l border-slate-700 pl-2" data-testid="open-land" data-province={x.province}>
                <div className="flex items-baseline gap-2 text-slate-200"><span className="min-w-0 flex-1">{capitalName(h, x.province, year)}</span><span className="shrink-0 font-mono">{pct(x.level)}・あと約 {x.left} 年</span></div>
                <div className="text-[10px] text-slate-400">{openWhy(x)}。</div>
              </li>
            ))}
          </ul>
          {o.lands.length > shown.length && <button type="button" onClick={() => setAll(true)} className={`${BTN} mt-1 max-sm:min-h-11`}>ほか {o.lands.length - shown.length} 区画も見る</button>}
          <p className="mt-0.5 text-[10px] text-slate-400">残りの年数は、いまの領土・首都・富・交易が続いたときの目安で、長い順。</p>
        </>
      )}
      <p className="mt-1 text-[11px] text-slate-300" data-testid="war-fatigue">戦争の疲弊: {o.fatigue > 0 && o.fatigue < 0.005 ? '0.01 未満' : o.fatigue.toFixed(2)}<span className="text-[10px] text-slate-400">（戦争 1 回ごとに {WC.fatigueAdd} 増え、10 年ごとに {WC.fatigueKeep} 倍に戻る。勝った戦争の費用が、1 + 疲弊 倍になる。仮置き）</span></p>
    </div>
  );
}

/** 国のまとまりの内訳（歴史のタブの中） */
export function NationCohesion({ h, id, year }: { h: History; id: number; year: number }) {
  const c = useMemo(() => nationCohesion(h, id, year), [h, id, year, h.snapshots.length]);
  const past = <CrisisList h={h} id={id} year={year} alive={!!c} />;
  if (!c) return <><p className="text-[11px] text-slate-500" data-testid="cohesion-empty">{phaseEmpty(h, id, year, 'まとまりの内訳')}</p>{past}</>;
  return (
    <>
      <div data-testid="cohesion-land">
        <SectionTitle
          info={
            <div className="space-y-1">
              <p>統治の到達範囲は、首都から何日の所まで治められるか。歴史の計算と同じ式を、その年の領土・首都・富に当てはめた値（係数は仮置き）。</p>
              <p className="text-slate-400">「力で取った」は、戦争・併合・服属でこの国に移り、今も持つ区画。それ以外は、無主の土地の取り込みや植民など。{CO.recent} 年は仮置き。{CONQUEST_MEMORY} 年は、割れる条件に使う期間で、前の持ち主が取った分も数える。</p>
              <p className="text-slate-400">人口は{POP_SCOPE.human}だけ（割れる条件が{POP_SCOPE.human}の人口で決まるため）。</p>
            </div>
          }
        >
          {polityNameOf(h, id)}の土地の内訳（{c.year} 年・{c.provinces} 区画）
        </SectionTitle>
        <p className="mb-1 text-[11px] text-slate-300">統治の到達範囲: 首都から {c.reach.toFixed(0)} 日</p>
        <PartTable
          testId="cohesion-parts" head="国全体に占める割合"
          rows={[
            { k: '到達範囲の外', part: c.beyond },
            { k: '力で取った土地', note: `${c.since} 年より後`, part: c.taken },
            { k: 'それ以外で加わった土地', note: `${c.since} 年より後`, part: c.joined },
            { k: '力で取られた土地', note: `${CONQUEST_MEMORY} 年以内・前の持ち主の分も`, part: c.memory },
            { k: '統合の途中の土地', note: '税と兵の一部しか届かない', part: c.open },
          ]}
        />
        <p className="mt-0.5 text-[10px] text-slate-400">同じ区画が複数の行に入ることがあるので、行どうしは足せない。</p>
      </div>
      <OpenSection key={`${id}:${c.year}`} h={h} o={c.openLands} year={c.year} />
      <div data-testid="cohesion-distance">
        <SectionTitle info={<p>首都から領内をたどって何日かかるかで、区画を分けた。日数は統治の距離（地形の障壁・川・海の渡りを含む）で、区切りは割れる条件に使う倍率（{CO_RULE.rivalReach}・1・{SECESSION_FAR} 倍）。</p>}>首都から遠い人口</SectionTitle>
        <p className="mb-1 text-[11px] text-slate-300" data-testid="cohesion-median">{POP_SCOPE.human}の半分は {days(c.medianDays)}{Number.isFinite(c.medianDays) ? '以内' : ''}、{CO.tail * 100}% は {days(c.tailDays)}{Number.isFinite(c.tailDays) ? '以内' : ''}に住む。</p>
        <PartTable testId="cohesion-bands" head="首都からの日数" rows={c.bands.map((b) => { const [k, note] = BAND_NAME[b.key](c.reach); return { k, note, part: b }; })} />
        <p className="mt-0.5 text-[10px] text-slate-400" data-testid="band-note">{bandNote(c)}。</p>
      </div>
      <Risks c={c} />
      {past}
      <p className="text-[10px] text-slate-500">内訳は一つの点数にまとめていない。どれか一つが大きくても、割れるとは限らない。<InfoTip label="読み方"><p>「割れる条件」は起こりうることの計算、「実際に起きた」は記録。条件を満たしていても、判定で割れないことがある。</p></InfoTip></p>
    </>
  );
}
