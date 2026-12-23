// 言語・宗教の総観タブ（引き出し）と、国の詳細の「首都」「人物」の欄。
// 情報は全部前に出さない: 一覧 → 選ぶと詳細、詳細の中も畳む。
import { useLayoutEffect, useMemo, useRef } from 'react';
import { Pencil } from 'lucide-react';
import { useWorldStore } from '../store/useWorldStore';
import { snapshotAt, type History } from '../engine/history';
import { BELIEVERS_NOTE, LINEAGE_NOTE, SPEAKERS_NOTE, languageDetail, languageRows, religionDetail, religionRows } from '../engine/overview';
import { buildGazetteer, cityNameAt, cityNameBasis, renamedCitiesOf } from '../engine/gazetteer';
import { capitalInfo, ruinsAt } from '../engine/capitals';
import { personsOf, personsOfPolity, ROLE_NAME } from '../engine/persons';
import { modelSummary, placeElementsText } from '../engine/languageModels';
import { demonLanguages } from '../engine/demonLanguage';
import { DEMON_POP_NOTE, demonLanguageSpeakers } from '../engine/demonPopulation';
import { CONTACT_LABEL, REGISTER_LABEL, speciesName } from '../engine/demons';
import { languageName } from '../engine/language';
import { Chain, ClaimLegend, ClaimLine, RecordStatusLine, fmtPop } from './NationTab';
import { personRecordStatus } from '../engine/literacy';
import { InfoTip, SectionTitle, splitMeta } from './ui';
import { cityNameOf } from './names';
import { faithLabel } from '../engine/faithNames';
import { POP_SCOPE, POP_SCOPE_NOTE, term } from './terms';

const ROW = 'flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left text-xs transition-colors hover:bg-slate-800';

/**
 * 首都: 場所・名前・そこにある理由・遷都・遺跡。本文は町の名前と立地の事実と解釈の文だけにし、
 * モデル上の評価・首都の選び方の規則・語源のモデル言語は、首都名をタップしたときの情報に出す
 */
export function CapitalSection({ h, polity, year, onRename }: { h: History; polity: number; year: number; onRename?: (province: number, orig: string) => void }) {
  const info = useMemo(() => capitalInfo(h, polity, year), [h, polity, year, h.snapshots.length]);
  // 次の作業 15 周目: 名前の由来（規模による付け直し・引き継ぎ）を計算値で辿る文と、表示年までの旧名
  const origin = useMemo(() => {
    if (!info) return null;
    const at = cityNameAt(buildGazetteer(h), info.province, snapshotAt(h, year).year);
    return { renames: at?.renames ?? [], basis: cityNameBasis(h, info.province, year) };
  }, [h, info, year, h.snapshots.length]);
  if (!info) return null;
  const name = cityNameOf(info.province, info.name);
  const ety = splitMeta(info.etymology);
  return (
    <div>
      <SectionTitle
        info={
          <>
            <p className="text-slate-300">{name !== info.name ? `元の名前: ${info.name}。` : ''}語源: {info.etymology}</p>
            <p className={`mt-1 text-[10px] ${info.verdict === 'meets' ? 'text-emerald-300' : info.verdict === 'fails' ? 'text-amber-300' : 'text-slate-400'}`}>
              モデル上の評価（独自の基準・妥当性の検証ではない）:{' '}
              {info.verdict === 'trivial' ? '3 区画以下の国なので評価しない（人口の順位だけで必ず満たすため）' : info.verdict === 'meets' ? `基準を満たす（${info.criterion.met.join('・')}）` : '基準をどれも満たさない（解釈を参照）'}
            </p>
            <p className="text-[10px] text-slate-500">
              {info.criterion.rule}
              {info.criterion.notComputed.length ? `。評価に使っていない項目: ${info.criterion.notComputed.join('・')}` : ''}
            </p>
            <div className="mt-1 text-[10px] text-sky-300">実際の首都の選び方（モデルの規則）</div>
            <div className="space-y-0.5">{info.rule.map((c, k) => <ClaimLine key={k} claims={[c]} meta />)}</div>
            <div className="mt-1 text-[10px] text-sky-300">首都の事実と立地の解釈（印つき）</div>
            <div className="space-y-0.5">{[...info.facts, ...info.chain].map((c, k) => <ClaimLine key={k} claims={[c]} meta />)}</div>
            <ClaimLegend />
          </>
        }
      >
        首都 {name}
      </SectionTitle>
      {onRename && (
        <button type="button" onClick={() => onRename(info.province, info.name)} className="float-right -mt-6 rounded-full p-1 text-slate-500 hover:bg-slate-800 hover:text-slate-200" aria-label="首都名を変える" title="首都名を変える（命名規則の候補・自由入力）">
          <Pencil className="h-3 w-3" />
        </button>
      )}
      {name === info.name && <p className="text-[10px] text-slate-400">{ety.body || info.etymology}</p>}
      {origin && origin.renames.length > 0 && (
        <p className="text-[10px] text-slate-400" data-testid="city-former-names">
          旧名: {origin.renames.map((r) => `${r.former}（${r.year} 年まで）`).join('、')}
        </p>
      )}
      {origin && origin.basis.length > 0 && (
        <details className="mt-1 rounded bg-slate-950/60 px-1.5 py-0.5" data-testid="city-name-basis">
          <summary className="cursor-pointer text-[10px] text-sky-300">名前の由来（{origin.renames.length ? `付け直し ${origin.renames.length} 回` : '付け直しなし'}・計算値）</summary>
          <ul className="mt-0.5 space-y-0.5 text-[10px] text-slate-300">{origin.basis.map((x, k) => <li key={k}>{x}</li>)}</ul>
        </details>
      )}
      <div className="mt-1 space-y-0.5">{info.facts.map((c, k) => <ClaimLine key={k} claims={[c]} />)}</div>
      {info.chain.length > 0 && (
        <details className="mt-1 rounded bg-slate-950/60 px-1.5 py-0.5">
          <summary className="cursor-pointer text-[10px] text-sky-300">立地{info.moves.length ? `・遷都 ${info.moves.length} 回` : ''}</summary>
          <div className="mt-0.5 space-y-0.5">{info.chain.map((c, k) => <ClaimLine key={k} claims={[c]} />)}</div>
        </details>
      )}
    </div>
  );
}

/**
 * 付け直した都市（次の作業 15 周目）: 表示年の領内で、規模で支配者の言葉に付け直した都市。名前・旧名と、由来の計算値（移った年・P0・支配の年数・人口の伸び・境目）。
 * 付け直した都市がなければ出さない
 */
export function RenamedCitiesSection({ h, polity, year }: { h: History; polity: number; year: number }) {
  const list = useMemo(() => renamedCitiesOf(h, polity, year).map((x) => ({ ...x, basis: cityNameBasis(h, x.province, year) })), [h, polity, year, h.snapshots.length]);
  if (!list.length) return null;
  return (
    <div data-testid="renamed-cities">
      <SectionTitle info={<p className="text-slate-300">別の言葉の国に移った時点の区画の人口が小さく、その国の下で大きく育った町は、支配者の言葉で付け直す（境目は計算値と並べて示す）。移った時点で既に大きかった町は名前を引き継ぐ。</p>}>
        付け直した都市 {list.length}
      </SectionTitle>
      <ul className="space-y-0.5">
        {list.map((x) => (
          <li key={x.province}>
            <details className="rounded bg-slate-950/60 px-1.5 py-0.5">
              <summary className="cursor-pointer text-[11px] text-slate-200">
                {cityNameOf(x.province, x.at.name)} <span className="text-[10px] text-slate-400">旧名 {x.at.former.join('・')}（{x.at.renames[x.at.renames.length - 1].year} 年に付け直し）</span>
              </summary>
              <ul className="mt-0.5 space-y-0.5 text-[10px] text-slate-300">{x.basis.map((t, k) => <li key={k}>{t}</li>)}</ul>
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 遺跡: 滅んだ国の、滅亡前に最後に記録された首都（同じ州が別の国の首都として記録されたか）。国が year までに滅んでいなければ出さない */
export function RuinSection({ h, polity, year }: { h: History; polity: number; year: number }) {
  const ruin = useMemo(() => ruinsAt(h, year).find((r) => r.polity === polity) ?? null, [h, polity, year, h.snapshots.length]);
  if (!ruin) return null;
  const name = ruin.province >= 0 ? cityNameOf(ruin.province, ruin.name) : '（場所は不明）';
  return (
    <details className="rounded-lg bg-slate-950/60 px-2 py-1">
      <summary className="cursor-pointer text-[11px] text-sky-300">
        旧首都の区画{' '}
        <InfoTip label={name}>
          <p className="text-slate-300">
            {ruin.fell} 年に滅んだ国の首都が、滅亡前に最後に記録された区画{ruin.lastSeen !== null ? `（${ruin.lastSeen} 年の記録）` : ''}{ruin.reused.some((u) => u.after) ? `。滅亡の後、同じ区画に ${ruin.reused.filter((u) => u.after).length} 国の首都が置かれた` : ''}{ruin.reused.some((u) => !u.after) ? `。同じ区画を首都とした記録がほかに ${ruin.reused.filter((u) => !u.after).length} 国ある（時期は未確定）` : ''}
          </p>
          <p className="mt-0.5 text-slate-400">
            区画の単位の記録で、同じ都市が続いたか、建物や城壁が残ったかは計算していない。
          </p>
          <div className="mt-1 space-y-0.5">{ruin.reasons.map((c, k) => <ClaimLine key={k} claims={[c]} meta />)}</div>
        </InfoTip>
        （{ruin.fell} 年に滅んだ国の首都の記録。都市や建物が残ったかは不明）
      </summary>
      <div className="mt-1 space-y-0.5">{ruin.reasons.map((c, k) => <ClaimLine key={k} claims={[c]} />)}</div>
    </details>
  );
}

/** 人物: 年代記の出来事から生やした建国者・征服者など */
export function PersonsSection({ h, polity, year }: { h: History; polity: number; year: number }) {
  const list = personsOfPolity(h, polity, year);
  if (!list.length) return null;
  return (
    <details className="rounded-lg bg-slate-950/60 px-2 py-1">
      <summary className="cursor-pointer text-[11px] text-sky-300">
        <InfoTip label={`人物（${list.length} 人）`}>
          <p>年代記の出来事から生やした架空の代表者。出来事の計算には使っていない。</p>
        </InfoTip>
      </summary>
      <ul className="mt-1 space-y-1">
        {list.map((p) => (
          <li key={p.id} className="text-[11px]">
            <span className="font-mono text-[10px] text-slate-500">{p.year}年</span> <span className="font-bold text-amber-100">{p.name}</span> <span className="text-slate-400">{ROLE_NAME[p.role]}</span>
            <div className="pl-2">{p.reasons.map((c, k) => <ClaimLine key={k} claims={[c]} />)}</div>
            <div className="pl-2"><RecordStatusLine info={personRecordStatus(h, p)} testId="person-record-status" /></div>
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * 一覧のアコーディオン: 選んだ項目の直下に詳細を開き、地図にその分布を灯す（ストアの highlight が唯一の状態）。
 * 開閉で上の項目が畳まれても、押した項目が画面の同じ高さに留まるようにスクロールを補正する
 */
function useAccordion(kind: 'culture' | 'religion' | 'demonLanguage') {
  const highlight = useWorldStore((s) => s.highlight);
  const setHighlight = useWorldStore((s) => s.setHighlight);
  const sel = highlight?.kind === kind ? highlight.id : null;
  const anchor = useRef<{ el: HTMLElement; top: number } | null>(null);
  useLayoutEffect(() => {
    const a = anchor.current;
    anchor.current = null;
    if (!a || !a.el.isConnected) return;
    let sc: HTMLElement | null = a.el.parentElement;
    while (sc && !(sc.scrollHeight > sc.clientHeight && /(auto|scroll)/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    const d = a.el.getBoundingClientRect().top - a.top;
    if (sc && d) sc.scrollTop += d;
  }, [sel]);
  const toggle = (id: number, el: HTMLElement) => {
    anchor.current = { el, top: el.getBoundingClientRect().top };
    setHighlight(sel === id ? null : { kind, id });
  };
  return { sel, toggle };
}

/** 言語タブ: 一覧（話者の多い順）→ 選ぶとその項目の直下に詳細が開き、地図に話されている区画が灯る。魔族語は畳んだ欄に */
export function LanguageTab() {
  const history = useWorldStore((s) => s.history);
  const world = useWorldStore((s) => s.world);
  const year = useWorldStore((s) => s.year);
  useWorldStore((s) => s.sessionRev);
  const { sel, toggle } = useAccordion('culture');
  if (!world || !history || history.world !== world) return <p className="text-xs text-slate-500">歴史を始めると、ここに言語の一覧が並びます。</p>;
  const rows = languageRows(history, year);
  return (
    <div className="space-y-3">
      <p className="text-[11px] text-slate-400">
        {year} 年の言語 {rows.length}。
        <InfoTip label="言語名">
          <p>言語名は架空で、響き・音韻・地名要素は現実の言語（モデル）に倣います。</p>
        </InfoTip>
        を選ぶと、その下に詳細が開き、地図に話されている区画が灯ります。
      </p>
      <p className="text-[10px] text-slate-500">
        右の数は、人間と魔族を合わせた
        <InfoTip label="話者（概算）">
          <p>{term(SPEAKERS_NOTE)}</p>
        </InfoTip>
        。
      </p>
      <div className="space-y-0.5">
        {rows.map((r) => (
          <div key={r.culture}>
            <button type="button" aria-expanded={sel === r.culture} onClick={(e) => toggle(r.culture, e.currentTarget)} className={`${ROW} ${sel === r.culture ? 'bg-amber-900/70' : ''}`}>
              <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: `rgb(${history.cultures[r.culture].color.join(',')})` }} />
              <span className="truncate text-slate-100">{r.name}</span>
              {r.contact && <span className="shrink-0 rounded bg-fuchsia-950 px-1 text-[9px] text-fuchsia-300">接触</span>}
              <span className="ml-auto shrink-0 font-mono text-[10px] text-slate-500">{fmtPop(r.speakers)}</span>
            </button>
            {sel === r.culture && <LanguageDetailView h={history} culture={r.culture} year={year} />}
          </div>
        ))}
      </div>
      <DemonLanguageList h={history} year={year} />
    </div>
  );
}

function LanguageDetailView({ h, culture, year }: { h: History; culture: number; year: number }) {
  const d = languageDetail(h, culture, year);
  const places = useMemo(() => buildGazetteer(h).features.filter((f) => f.culture === culture).slice(0, 12), [h, culture, h.snapshots.length]);
  if (!d) return null;
  const ph = d.phonology;
  return (
    <section className="mb-1 ml-3 mt-0.5 space-y-1 rounded-lg border-l-2 border-amber-600/60 bg-slate-950/60 p-2 text-[11px]">
      <h3 className="text-sm font-bold text-slate-100">
        {d.model ? (
          <InfoTip label={d.name}>
            <p>{modelSummary(d.model)}</p>
            <p className="mt-0.5 text-slate-400">{d.model.notes}</p>
          </InfoTip>
        ) : (
          d.name
        )}
      </h3>
      <p className="text-slate-400">
        語族: {d.familyName} ・{' '}
        <InfoTip label="系譜">
          <p className="text-[10px] text-slate-400">{LINEAGE_NOTE}</p>
        </InfoTip>
        : {d.lineage.map((c) => languageName(h, c)).join(' → ')}
      </p>
      {d.row && (
        <p className="text-slate-400">
          <InfoTip label="話者">
            <p>概算。{year} 年。{term(SPEAKERS_NOTE)}</p>
          </InfoTip>{' '}
          {fmtPop(d.row.speakers)}（{POP_SCOPE.human} {fmtPop(d.row.speakers - d.row.demonSpeakers)}・{POP_SCOPE.demon} {fmtPop(d.row.demonSpeakers)}）・{d.row.provinces} 区画・地図に灯った所
        </p>
      )}
      <p className="text-slate-400">
        音韻: 子音 {ph.consonants.length}・母音 {ph.vowels.length}・音節 {ph.syllable}
        {ph.contact ? ` ・ ${CONTACT_LABEL[ph.contact.mode]}${ph.contact.register !== 'none' ? `（共通の言葉は${REGISTER_LABEL[ph.contact.register]}）` : ''}` : ' ・ 接触言語ではない'}
      </p>
      <details className="rounded bg-slate-900/70 px-1.5 py-0.5">
        <summary className="cursor-pointer text-[10px] text-sky-300">特徴（音素・地名要素・成り立ち）</summary>
        <div className="mt-0.5 font-mono text-slate-200">/{ph.consonants.join(' ')}/ ・ /{ph.vowels.join(' ')}/</div>
        {d.model && <p className="mt-0.5 text-slate-400">地名要素: {placeElementsText(d.model)}</p>}
        <div className="mt-0.5 space-y-0.5">{ph.reasons.map((c, k) => <ClaimLine key={k} claims={[c]} />)}</div>
      </details>
      {places.length > 0 && (
        <details className="rounded bg-slate-900/70 px-1.5 py-0.5">
          <summary className="cursor-pointer text-[10px] text-sky-300">この言語で名付けられた地名（最初に住んだ民族の言葉が残る基層地名）{places.length}</summary>
          <ul className="mt-0.5 space-y-0.5">
            {places.map((f) => <li key={f.id}><span className="font-bold text-slate-100">{f.kind === 'city' && f.province >= 0 ? cityNameOf(f.province, f.name) : f.name}</span> <span className="text-slate-500">{splitMeta(f.etymology).body || f.etymology}</span></li>)}
          </ul>
        </details>
      )}
    </section>
  );
}

function DemonLanguageList({ h, year }: { h: History; year: number }) {
  const list = demonLanguages(h);
  const { sel, toggle } = useAccordion('demonLanguage');
  return (
    <details className="rounded-lg bg-slate-950/60 px-2 py-1 text-[11px]" open={sel !== null && sel < list.length ? true : undefined}>
      <summary className="cursor-pointer text-sky-300">魔族語（{list.length}。種族の発声の制約から音素を導き、生息地のまとまりごとに分かれる）</summary>
      {list.length === 0 && <p className="mt-1 text-slate-500">人と言葉を交わす魔族の住む土地がありません。</p>}
      {list.length > 0 && (
        <p className="mt-1 text-[10px] text-slate-500">
          選ぶと地図に話される区画が灯ります。右の数は、魔族だけの
          <InfoTip label="話者（概算）">
            <p>{year} 年の、話される区画の魔族のうちその種族の数。{term(DEMON_POP_NOTE)}</p>
          </InfoTip>
          。
        </p>
      )}
      <ul className="mt-1 space-y-1.5">
        {list.map((l, k) => (
          <li key={l.id}>
            <button type="button" aria-expanded={sel === k} onClick={(e) => toggle(k, e.currentTarget)} className={`${ROW} ${sel === k ? 'bg-amber-900/70' : ''}`}>
              <span className="truncate font-bold text-fuchsia-200">{l.name}</span>
              <span className="ml-auto shrink-0 font-mono text-[10px] text-slate-500">{fmtPop(demonLanguageSpeakers(h, l, year))}</span>
            </button>
            <div><span className="text-slate-400">{speciesName(l.species)}・{l.provinces.length} 区画{l.parent ? '・源郷から分かれた' : '・源郷'}{l.voiced ? '' : '・声の言語なし'}{l.manaSense ? '・第六感の言語も使う' : ''}</span></div>
            {l.voiced && <div className="font-mono text-slate-300">/{l.consonants.join(' ')}/ ・ /{l.vowels.join(' ')}/{l.special.length ? `（人にない音: ${l.special.join(' ')}。仮の表記）` : ''}</div>}
            <div className="text-slate-400">地名: {l.naming.rule}（例: {l.naming.examples.join('・')}）</div>
            <details className="pl-2">
              <summary className="cursor-pointer text-[10px] text-sky-300">成り立ち</summary>
              {l.reasons.map((c, k) => <ClaimLine key={k} claims={[c]} />)}
            </details>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** 宗教タブ: 一覧（信者の多い順）→ 選ぶと詳細（教義の核・起源・分布・関係） */
export function ReligionTab() {
  const history = useWorldStore((s) => s.history);
  const world = useWorldStore((s) => s.world);
  const year = useWorldStore((s) => s.year);
  useWorldStore((s) => s.sessionRev);
  const { sel, toggle } = useAccordion('religion');
  if (!world || !history || history.world !== world) return <p className="text-xs text-slate-500">歴史を始めると、ここに宗教の一覧が並びます。</p>;
  const rows = religionRows(history, year);
  return (
    <div className="space-y-3">
      <p className="text-[11px] text-slate-400">{year} 年の宗教 {rows.length}（祖霊・精霊信仰の土地を除く）。選ぶと、その下に詳細が開き、地図に信仰されている区画が灯ります。</p>
      <p className="text-[10px] text-slate-500">
        右の数は、人間だけの
        <InfoTip label="信者（概算）">
          <p>{term(BELIEVERS_NOTE)}</p>
          <p className="mt-0.5 text-slate-400">{POP_SCOPE_NOTE}</p>
        </InfoTip>
        。
      </p>
      <div className="space-y-0.5">
        {rows.map((r) => (
          <div key={r.religion}>
            <button type="button" aria-expanded={sel === r.religion} onClick={(e) => toggle(r.religion, e.currentTarget)} className={`${ROW} ${sel === r.religion ? 'bg-amber-900/70' : ''}`}>
              <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: `rgb(${history.religions[r.religion].color.join(',')})` }} />
              <span className="min-w-0 text-slate-100">{r.label}</span>
              <span className="ml-auto shrink-0 font-mono text-[10px] text-slate-500">{fmtPop(r.believers)}</span>
            </button>
            {sel === r.religion && <ReligionDetailView h={history} religion={r.religion} year={year} />}
          </div>
        ))}
      </div>
    </div>
  );
}

function ReligionDetailView({ h, religion, year }: { h: History; religion: number; year: number }) {
  const d = religionDetail(h, religion, year);
  if (!d) return null;
  const prophet = personsOf(h).find((p) => p.religion === religion);
  return (
    <section className="mb-1 ml-3 mt-0.5 space-y-1 rounded-lg border-l-2 border-amber-600/60 bg-slate-950/60 p-2 text-[11px]">
      <h3 className="text-sm font-bold text-slate-100">{faithLabel(h, religion, year)}</h3>
      <p className="text-slate-400">
        {h.religions[religion].founded} 年成立
        {d.row ? (
          <>
            {' ・ '}
            <InfoTip label="信者">
              <p>概算。{term(BELIEVERS_NOTE)}</p>
            </InfoTip>{' '}
            {fmtPop(d.row.believers)}（{POP_SCOPE.human}だけ）・{d.row.provinces} 区画・地図に灯った所
          </>
        ) : (
          ' ・ この年に代表の宗教とする区画はない'
        )}
      </p>
      {d.doctrine.map((c, k) => <ClaimLine key={k} claims={[c]} />)}
      {prophet && (
        <p className="text-amber-200">
          開祖:{' '}
          <InfoTip label={prophet.name}>
            <p>出来事から生やした架空の代表者</p>
          </InfoTip>
        </p>
      )}
      {prophet && <RecordStatusLine info={personRecordStatus(h, prophet)} testId="person-record-status" />}
      <details className="rounded bg-slate-900/70 px-1.5 py-0.5">
        <summary className="cursor-pointer text-[10px] text-sky-300">起源（成立の連鎖）</summary>
        <Chain chain={d.origin} />
      </details>
      <details className="rounded bg-slate-900/70 px-1.5 py-0.5" open>
        <summary className="cursor-pointer text-[10px] text-sky-300">他の宗教との関係</summary>
        {d.relations.map((c, k) => <ClaimLine key={k} claims={[c]} />)}
      </details>
    </section>
  );
}
