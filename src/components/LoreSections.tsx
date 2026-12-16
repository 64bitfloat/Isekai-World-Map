// 言語・宗教の総観タブ（引き出し）と、国の詳細の「首都」「人物」の欄。
// 情報は全部前に出さない: 一覧 → 選ぶと詳細、詳細の中も畳む。
import { useMemo, useState } from 'react';
import { useWorldStore } from '../store/useWorldStore';
import type { History } from '../engine/history';
import { BELIEVERS_NOTE, LINEAGE_NOTE, SPEAKERS_NOTE, languageDetail, languageRows, religionDetail, religionRows } from '../engine/overview';
import { buildGazetteer } from '../engine/gazetteer';
import { capitalInfo, ruinsAt } from '../engine/capitals';
import { personsOf, personsOfPolity, ROLE_NAME } from '../engine/persons';
import { modelSummary, placeElementsText } from '../engine/languageModels';
import { demonLanguages } from '../engine/demonLanguage';
import { CONTACT_LABEL, REGISTER_LABEL, speciesName } from '../engine/demons';
import { languageName } from '../engine/language';
import { Chain, ClaimLegend, ClaimLine, fmtPop } from './NationTab';
import { SectionTitle } from './ui';

const ROW = 'flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left text-xs transition-colors hover:bg-slate-800';

/** 首都: 場所・名前・そこにある理由（計算値と解釈を分ける）・遷都・遺跡 */
export function CapitalSection({ h, polity, year }: { h: History; polity: number; year: number }) {
  const info = useMemo(() => capitalInfo(h, polity, year), [h, polity, year, h.snapshots.length]);
  if (!info) return null;
  return (
    <div>
      <SectionTitle>首都 {info.name}</SectionTitle>
      <p className="text-[10px] text-slate-400">{info.etymology}</p>
      <p className={`mt-0.5 text-[10px] ${info.verdict === 'meets' ? 'text-emerald-300' : info.verdict === 'fails' ? 'text-amber-300' : 'text-slate-400'}`}>
        モデル上の評価（独自の基準・妥当性の検証ではない）:{' '}
        {info.verdict === 'trivial' ? '3 州以下の国なので評価しない（人口の順位だけで必ず満たすため）' : info.verdict === 'meets' ? `基準を満たす（${info.criterion.met.join('・')}）` : '基準をどれも満たさない（解釈を参照）'}
      </p>
      <p className="text-[10px] text-slate-500">
        {info.criterion.rule}
        {info.criterion.notComputed.length ? `。評価に使っていない項目: ${info.criterion.notComputed.join('・')}` : ''}
      </p>
      <div className="mt-1 space-y-0.5">{info.facts.map((c, k) => <ClaimLine key={k} claims={[c]} />)}</div>
      <details className="mt-1 rounded bg-slate-950/60 px-1.5 py-0.5">
        <summary className="cursor-pointer text-[10px] text-sky-300">実際の首都の選び方（モデルの規則）</summary>
        <div className="mt-0.5 space-y-0.5">{info.rule.map((c, k) => <ClaimLine key={k} claims={[c]} />)}</div>
      </details>
      <details className="mt-1 rounded bg-slate-950/60 px-1.5 py-0.5">
        <summary className="cursor-pointer text-[10px] text-sky-300">立地の解釈{info.moves.length ? `・遷都 ${info.moves.length} 回（記録の前後と推定した理由）` : ''}</summary>
        <div className="mt-0.5 space-y-0.5">{info.chain.map((c, k) => <ClaimLine key={k} claims={[c]} />)}</div>
        <ClaimLegend />
      </details>
    </div>
  );
}

/** 遺跡: 滅んだ国の、滅亡前に最後に記録された首都（同じ州が別の国の首都として記録されたか）。国が year までに滅んでいなければ出さない */
export function RuinSection({ h, polity, year }: { h: History; polity: number; year: number }) {
  const ruin = useMemo(() => ruinsAt(h, year).find((r) => r.polity === polity) ?? null, [h, polity, year, h.snapshots.length]);
  if (!ruin) return null;
  return (
    <details className="rounded-lg bg-slate-950/60 px-2 py-1">
      <summary className="cursor-pointer text-[11px] text-sky-300">遺跡 {ruin.province >= 0 ? ruin.name : '（場所は不明）'}（{ruin.fell} 年に滅んだ国の、滅亡前に最後に記録された首都{ruin.lastSeen !== null ? `・${ruin.lastSeen} 年の記録` : ''}{ruin.reused.some((u) => u.after) ? `・滅亡の後に同じ州が ${ruin.reused.filter((u) => u.after).length} 国の首都になった` : ''}{ruin.reused.some((u) => !u.after) ? `・同じ州を首都とした記録 ${ruin.reused.filter((u) => !u.after).length} 国（時期は未確定）` : ''}）</summary>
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
      <summary className="cursor-pointer text-[11px] text-sky-300">人物（{list.length} 人。出来事から生やした架空の代表者）</summary>
      <ul className="mt-1 space-y-1">
        {list.map((p) => (
          <li key={p.id} className="text-[11px]">
            <span className="font-mono text-[10px] text-slate-500">{p.year}年</span> <span className="font-bold text-amber-100">{p.name}</span> <span className="text-slate-400">{ROLE_NAME[p.role]}</span>
            <div className="pl-2">{p.reasons.map((c, k) => <ClaimLine key={k} claims={[c]} />)}</div>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** 言語タブ: 一覧（話者の多い順）→ 選ぶと詳細。魔族語は畳んだ欄に */
export function LanguageTab() {
  const history = useWorldStore((s) => s.history);
  const world = useWorldStore((s) => s.world);
  const year = useWorldStore((s) => s.year);
  useWorldStore((s) => s.sessionRev);
  const [sel, setSel] = useState<number | null>(null);
  if (!world || !history || history.world !== world) return <p className="text-xs text-slate-500">歴史を始めると、ここに言語の一覧が並びます。</p>;
  const rows = languageRows(history, year);
  return (
    <div className="space-y-3">
      <p className="text-[11px] text-slate-400">{year} 年の言語 {rows.length}。言語名は架空で、響き・音韻・地名要素は現実の言語（モデル）に倣います。選ぶと詳細が開きます。</p>
      <p className="text-[10px] text-slate-500">右の数は話者（概算）。{SPEAKERS_NOTE}</p>
      <div className="space-y-0.5">
        {rows.map((r) => (
          <button key={r.culture} type="button" onClick={() => setSel(sel === r.culture ? null : r.culture)} className={`${ROW} ${sel === r.culture ? 'bg-amber-900/70' : ''}`}>
            <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: `rgb(${history.cultures[r.culture].color.join(',')})` }} />
            <span className="truncate text-slate-100">{r.name}</span>
            {r.contact && <span className="shrink-0 rounded bg-fuchsia-950 px-1 text-[9px] text-fuchsia-300">接触</span>}
            <span className="ml-auto shrink-0 font-mono text-[10px] text-slate-500">{fmtPop(r.speakers)}</span>
          </button>
        ))}
      </div>
      {sel !== null && <LanguageDetailView h={history} culture={sel} year={year} />}
      <DemonLanguageList h={history} />
    </div>
  );
}

function LanguageDetailView({ h, culture, year }: { h: History; culture: number; year: number }) {
  const d = languageDetail(h, culture, year);
  const places = useMemo(() => buildGazetteer(h).features.filter((f) => f.culture === culture).slice(0, 12), [h, culture, h.snapshots.length]);
  if (!d) return null;
  const ph = d.phonology;
  return (
    <section className="space-y-1 rounded-lg border border-slate-800 bg-slate-950/60 p-2 text-[11px]">
      <h3 className="text-sm font-bold text-slate-100">{d.name}</h3>
      {d.model && <p className="text-slate-300" title={d.model.notes}>{modelSummary(d.model)}</p>}
      <p className="text-slate-400">語族（世界の中の名前）: {d.familyName} ・ 系譜: {d.lineage.map((c) => languageName(h, c)).join(' → ')}</p>
      <p className="text-[10px] text-slate-500">{LINEAGE_NOTE}</p>
      {d.row && <p className="text-slate-400">話者（概算） {fmtPop(d.row.speakers)}・{d.row.provinces} 区画（{year} 年。州の全人口を代表の民族に割り当てた合計）</p>}
      <p className="text-slate-400">
        音韻: 子音 {ph.consonants.length}・母音 {ph.vowels.length}・音節 {ph.syllable}
        {ph.contact ? ` ・ ${CONTACT_LABEL[ph.contact.mode]}${ph.contact.register !== 'none' ? `（共通の言葉は${REGISTER_LABEL[ph.contact.register]}）` : ''}` : ' ・ 接触言語ではない'}
      </p>
      <details className="rounded bg-slate-900/70 px-1.5 py-0.5">
        <summary className="cursor-pointer text-[10px] text-sky-300">特徴（音素・地名要素・成り立ち）</summary>
        <div className="mt-0.5 font-mono text-slate-200">/{ph.consonants.join(' ')}/ ・ /{ph.vowels.join(' ')}/</div>
        {d.model && <p className="mt-0.5 text-slate-300">{d.model.notes}</p>}
        {d.model && <p className="mt-0.5 text-slate-400">地名要素: {placeElementsText(d.model)}</p>}
        <div className="mt-0.5 space-y-0.5">{ph.reasons.map((c, k) => <ClaimLine key={k} claims={[c]} />)}</div>
      </details>
      {places.length > 0 && (
        <details className="rounded bg-slate-900/70 px-1.5 py-0.5">
          <summary className="cursor-pointer text-[10px] text-sky-300">この言語で名付けられた地名（最初に住んだ民族の言葉が残る基層地名）{places.length}</summary>
          <ul className="mt-0.5 space-y-0.5">
            {places.map((f) => <li key={f.id}><span className="font-bold text-slate-100">{f.name}</span> <span className="text-slate-500">{f.etymology}</span></li>)}
          </ul>
        </details>
      )}
    </section>
  );
}

function DemonLanguageList({ h }: { h: History }) {
  const list = demonLanguages(h);
  return (
    <details className="rounded-lg bg-slate-950/60 px-2 py-1 text-[11px]">
      <summary className="cursor-pointer text-sky-300">魔族語（{list.length}。種族の発声の制約から音素を導き、生息地のまとまりごとに分かれる）</summary>
      {list.length === 0 && <p className="mt-1 text-slate-500">人と言葉を交わす魔族の住む土地がありません。</p>}
      <ul className="mt-1 space-y-1.5">
        {list.map((l) => (
          <li key={l.id}>
            <div><span className="font-bold text-fuchsia-200">{l.name}</span> <span className="text-slate-400">{speciesName(l.species)}・{l.provinces.length} 区画{l.parent ? '・源郷から分かれた' : '・源郷'}{l.voiced ? '' : '・声の言語なし'}{l.manaSense ? '・第六感の言語も使う' : ''}</span></div>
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
  const [sel, setSel] = useState<number | null>(null);
  if (!world || !history || history.world !== world) return <p className="text-xs text-slate-500">歴史を始めると、ここに宗教の一覧が並びます。</p>;
  const rows = religionRows(history, year);
  const d = sel !== null ? religionDetail(history, sel, year) : null;
  const prophet = sel !== null ? personsOf(history).find((p) => p.religion === sel) : undefined;
  return (
    <div className="space-y-3">
      <p className="text-[11px] text-slate-400">{year} 年の宗教 {rows.length}（祖霊・精霊信仰の土地を除く）。選ぶと詳細が開きます。</p>
      <p className="text-[10px] text-slate-500">右の数は信者（概算）。{BELIEVERS_NOTE}</p>
      <div className="space-y-0.5">
        {rows.map((r) => (
          <button key={r.religion} type="button" onClick={() => setSel(sel === r.religion ? null : r.religion)} className={`${ROW} ${sel === r.religion ? 'bg-amber-900/70' : ''}`}>
            <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: `rgb(${history.religions[r.religion].color.join(',')})` }} />
            <span className="truncate text-slate-100">{r.name}</span>
            <span className="ml-auto shrink-0 font-mono text-[10px] text-slate-500">{fmtPop(r.believers)}</span>
          </button>
        ))}
      </div>
      {d && sel !== null && (
        <section className="space-y-1 rounded-lg border border-slate-800 bg-slate-950/60 p-2 text-[11px]">
          <h3 className="text-sm font-bold text-slate-100">{history.religions[sel].name}</h3>
          <p className="text-slate-400">{history.religions[sel].founded} 年成立{d.row ? ` ・ 信者（概算） ${fmtPop(d.row.believers)}・${d.row.provinces} 区画` : ' ・ この年に代表の宗教とする州はない'}</p>
          {d.doctrine.map((c, k) => <ClaimLine key={k} claims={[c]} />)}
          {prophet && <p className="text-amber-200">開祖: {prophet.name}（出来事から生やした架空の代表者）</p>}
          <details className="rounded bg-slate-900/70 px-1.5 py-0.5">
            <summary className="cursor-pointer text-[10px] text-sky-300">起源（成立の連鎖）</summary>
            <Chain chain={d.origin} />
          </details>
          <details className="rounded bg-slate-900/70 px-1.5 py-0.5" open>
            <summary className="cursor-pointer text-[10px] text-sky-300">他の宗教との関係</summary>
            {d.relations.map((c, k) => <ClaimLine key={k} claims={[c]} />)}
          </details>
        </section>
      )}
    </div>
  );
}
