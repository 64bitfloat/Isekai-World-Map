// 国家タブ: その年の国家一覧、選択した国の建国の経緯と年代記（すべて因果連鎖つき）
import { LINEAGE_NOTE, STATE_RELIGION_NOTE } from '../engine/overview';
import { Swords, Crown, Flame, Wheat, Split, Sparkles, BookOpen, Languages, Gem, TrendingDown, Castle, ChevronDown, Ship, Mountain, HeartPulse } from 'lucide-react';
import { useWorldStore } from '../store/useWorldStore';
import { MOTIVE_INFO, RELIGION_KIND, HISTORY_YEARS, politiesAt, snapshotAt, type Fact, type HistEvent, type History, type Snapshot } from '../engine/history';
import { EpidemicEventNote } from './EpidemicImpact';
import { MAJOR_COUNT_NOTE } from '../engine/epidemicView';
import { EVENT_GROUPS, EVENT_PAGE, NO_FILTER, filterEvents, type EventFilter } from './eventFilter';
import { TextbookSection } from './TextbookSection';
import { eraName, LoadSaveButton } from './Timeline';
import { explainWealth, minusTerms } from '../engine/wealth';
import { nationTraits, type NationTraits } from '../engine/nationTraits';
import { eventClaims, NATURE_DESC, NATURE_LABEL, SUBJECT_DESC, SUBJECT_LABEL, type Claim, type ClaimNature, type ClaimSubject } from '../engine/claims';
import { CONTACT_LABEL, REGISTER_LABEL, SPECIES_BASE, demonSettings, setDemonSettings, speciesName, type DemonSettings, type SpeciesId } from '../engine/demons';
import { useEffect, useRef, useState, type ReactNode } from 'react';

// 魔族の形態の設定（ブラウザに保存する。言語の接触の計算に使い、歴史の計算には影響しない）
const DEMON_KEY = 'isekai-demon-settings';
function loadDemonSettings(): DemonSettings {
  try {
    const o = JSON.parse(localStorage.getItem(DEMON_KEY) ?? '{}') as Partial<DemonSettings>;
    return { forms: o.forms ?? {}, disabled: Array.isArray(o.disabled) ? o.disabled : [] };
  } catch {
    return { forms: {}, disabled: [] };
  }
}
if (typeof localStorage !== 'undefined') setDemonSettings(loadDemonSettings());

/** 魔族の形態を選ぶ（設定）。どの音を出せないかは形態で決まる */
export function DemonSettingsPanel({ onChange }: { onChange: () => void }) {
  const cur = demonSettings();
  const save = (next: DemonSettings) => {
    localStorage.setItem(DEMON_KEY, JSON.stringify(next));
    setDemonSettings(next);
    onChange();
  };
  return (
    <details className="rounded bg-slate-950/50 px-1.5 py-0.5 text-[10px]">
      <summary className="cursor-pointer text-sky-300">魔族の形態（設定。言語の接触の計算に使う）</summary>
      <div className="mt-0.5 space-y-0.5">
        {SPECIES_BASE.map((b) => {
          const off = cur.disabled.includes(b.id);
          return (
            <div key={b.id} className="flex flex-wrap items-center gap-1">
              <label className="flex items-center gap-0.5 text-slate-300">
                <input type="checkbox" checked={!off} onChange={(e) => save({ ...cur, disabled: e.target.checked ? cur.disabled.filter((x) => x !== b.id) : [...cur.disabled, b.id as SpeciesId] })} />
                {speciesName(b.id)}
              </label>
              {b.forms.length > 1 && (
                <select className="rounded bg-slate-800 px-0.5 text-slate-200" disabled={off} value={cur.forms[b.id] ?? b.forms[0].id} onChange={(e) => save({ ...cur, forms: { ...cur.forms, [b.id]: e.target.value } })}>
                  {b.forms.map((f) => <option key={f.id} value={f.id}>{f.form}{f.voiced ? '' : '（声で話せない）'}</option>)}
                </select>
              )}
            </div>
          );
        })}
      </div>
    </details>
  );
}
import { loadSessionSave } from '../store/useWorldStore';
import { MINOR_PROVINCES, TIER_NAME, majorCount, polityTiers, provinceAreas, type PolityTier } from '../engine/mapStatus';
import { CELL_NOTE, POLITY_AXES, POP_SCOPE, POP_SCOPE_NOTE, term } from './terms';
import { eventFaithNote, eventFaithText, faithLabel, faithOriginText } from '../engine/faithNames';
import { PHASE_NAME, phaseText, polityPhase } from '../engine/polityPhase';
import { formatFact } from '../engine/factFormat';
import { familyColor, familyName, languageName, languageOf, lineageOf, phonologyOf } from '../engine/language';
import { BTN, BTN_ACCENT, BTN_PRIMARY, InfoTip, SectionTitle, useNarrow, splitMeta } from './ui';
import { cityNameOf, polityNameOf, polityTitleOf } from './names';
import { personsOf } from '../engine/persons';
import { ARID_WATER_NOTE, DRINKABLE_NOTE, nationWaterText } from '../engine/water';
import { modelSummary } from '../engine/languageModels';
import { faithNotes, type FaithNote, type FaithNoteKind } from '../engine/faithNotes';
import { SEA_WAR_NOTE, seaWar, seaWarLines } from '../engine/footholdWars';
import { chainConflict, eventOriginClaims } from '../engine/originClaims';
import { CAPITAL_CONVERT_CHAIN_SCOPE_NOTE, ORIGIN_AUDIT_SCOPE_NOTE, auditCapitalConvertChain, capitalConvertChainGradeLabel, originEvidence } from '../engine/claimAudit';
import { provinceName } from '../engine/capitals';
import { eventRecordStatus, personRecordStatus, type RecordStatusInfo } from '../engine/literacy';
import { eventOutbreaks, outbreakText } from '../engine/contactOutbreak';
import { climateText, nationClimate } from '../engine/climateShift';
import { herdText, nationHerds } from '../engine/domestication';
import { crystalText, nationCrystal } from '../engine/crystalDepletion';
import { demonLandText, nationDemonLand } from '../engine/demonLand';
import { factionText, nationFaction } from '../engine/factions';
import { nationTech, techText } from '../engine/techSpread';
import { nationPriceText, priceRanges, rangeText } from '../engine/goodsPrice';
import { tiesText } from '../engine/dynasticTies';
import { routesText } from '../engine/tradeRoutes';

export const fmtPop = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}百万人` : `${Math.round(v / 1e4)}万人`);

const ICON = { war: Swords, found: Crown, fall: Flame, famine: Wheat, agriculture: Wheat, secession: Split, annex: Crown, religion: Sparkles, convert: BookOpen, culture: Languages, deplete: Gem, decline: TrendingDown, civilwar: Split, collapse: Flame, relocate: Castle, voyage: Ship, eruption: Mountain, epidemic: HeartPulse } as const;

/** 国の陸の面積 [km²] */
export function areaOf(h: History, owner: ArrayLike<number>, id: number): number {
  const A = provinceAreas(h);
  let a = 0;
  for (let i = 0; i < owner.length; i++) if (owner[i] === id) a += A[i];
  return a;
}
/** 国の面積が陸地全体に占める割合 */
export function landPct(h: History, owner: ArrayLike<number>, id: number): string {
  const A = provinceAreas(h);
  const land = A.reduce((x, y) => x + y, 0);
  const v = areaOf(h, owner, id) / Math.max(1, land) * 100;
  return `${v < 1 ? v.toFixed(2) : v.toFixed(1)}%`;
}

const chainColor = (c: string) => (c.startsWith('→') ? 'text-slate-200' : c.startsWith('能力') || c.startsWith('勢力均衡') ? 'text-sky-300' : 'text-slate-400');

/**
 * 因果の連鎖。本文には世界の中の出来事だけを出し、括弧書きの計算・解釈・モデルの注記と、判定の手続きの段は
 * タップで開く情報へ回す（raw なら分けずにそのまま出す: 情報の中で使う）
 */
export function Chain({ chain, raw }: { chain: string[]; raw?: boolean }) {
  if (raw) {
    return (
      <ol className="mt-1 space-y-0.5 border-l border-slate-700 pl-2 text-[11px] leading-relaxed text-slate-300">
        {chain.map((c, k) => (
          <li key={k} className={chainColor(c)}>
            {term(c)}
          </li>
        ))}
      </ol>
    );
  }
  const lines = chain.map((c) => ({ c, ...splitMeta(term(c)) }));
  const procedures = lines.filter((l) => !l.body);
  return (
    <ol className="mt-1 space-y-0.5 border-l border-slate-700 pl-2 text-[11px] leading-relaxed text-slate-300">
      {lines.map((l, k) =>
        l.body ? (
          <li key={k} className={chainColor(l.c)}>
            {l.meta.length ? (
              <InfoTip label={l.body}>
                <p className="text-slate-300">{term(l.c)}</p>
                <ul className="mt-1 list-disc pl-4 text-slate-400">{l.meta.map((m, j) => <li key={j}>{m}</li>)}</ul>
              </InfoTip>
            ) : (
              l.body
            )}
          </li>
        ) : null,
      )}
      {procedures.length > 0 && (
        <li className="text-[10px] text-slate-500">
          <InfoTip label={`判定の記録 ${procedures.length} 段`}>
            <p className="text-slate-400">本文から外した、計算の手続き（判定・確率）の段:</p>
            <Chain chain={procedures.map((l) => l.c)} raw />
          </InfoTip>
        </li>
      )}
    </ol>
  );
}

function fmtVal(f: Fact): string {
  // 無限大（到達不能など）は保存すると value が null になるので infinite で見る。欠損（未計算）とは別に表示する
  if (f.infinite) return f.infinite > 0 ? '∞（到達不能）' : '−∞';
  if (!Number.isFinite(f.value)) return '未計算';
  const v = formatFact(f);
  return f.unit ? `${v} ${term(f.unit)}` : v;
}

/** 計算した根拠（保存値から再現できる入力値・比較・閾値） */
export function Facts({ facts, say = (s) => s }: { facts: Fact[]; say?: (s: string) => string }) {
  return (
    <table className="mt-0.5 w-full text-[10px] leading-snug">
      <tbody>
        {facts.map((f, k) => (
          <tr key={k} className="align-top" title={f.id ? `根拠 ID ${f.id}${f.target ? `・対象 ${f.target}` : ''}${f.year != null ? `・${f.recordedYear != null && f.recordedYear !== f.year ? `観測 ${f.year}年（記録 ${f.recordedYear}年）` : `${f.year}年`}` : ''}${f.formula ? `・式 ${f.formula}` : ''}` : undefined}>
            <td className={`w-3 ${f.met === true ? 'text-emerald-400' : f.met === false ? 'text-slate-600' : 'text-slate-700'}`}>{f.met === true ? '✓' : f.met === false ? '✗' : '·'}</td>
            <td className="pr-1 text-slate-400">
              {term(say(f.label))}
              {f.recordedYear != null && f.year != null && f.recordedYear !== f.year && (
                <div className="text-[9px] text-amber-300">観測 {f.year}年・記録 {f.recordedYear}年（過去の値を後の出来事で記録）</div>
              )}
            </td>
            <td className="whitespace-nowrap pr-1 text-right font-mono text-slate-200">{fmtVal(f)}</td>
            <td className="text-slate-500">{term(f.test ?? '')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** 出来事の連鎖を主張として表示する。本文は文だけ、性質と対象の由来・根拠 ID は文をタップしたときの情報に出す */
function EventChain({ e, h }: { e: HistEvent; h: History }) {
  const idx = h.events.indexOf(e);
  if (idx < 0) return <Chain chain={e.chain} />;
  const { chain } = eventClaims(h, idx);
  return (
    <ol className="mt-1 space-y-0.5 border-l border-slate-700 pl-2 text-[11px] leading-relaxed text-slate-300">
      {chain.map((c, k) => (
        <li key={k} className={c.text.startsWith('→') ? 'text-slate-200' : 'text-slate-400'}>
          <ClaimText c={{ ...c, text: eventFaithText(h, e, k).text }} />
        </li>
      ))}
    </ol>
  );
}

/**
 * 海を越えた戦争の植民・足場の段（次の作業 18 周目。表示専用: engine/footholdWars.ts）。出来事の連鎖（主張／根拠の検査の対象）とは分けて、
 * 記録から組み立てた段であることを見出しに書く。AI の文脈には出さない（検査で照合する連鎖の段ではないため）
 */
function SeaWarSteps({ e, h }: { e: HistEvent; h: History }) {
  if (e.kind !== 'war') return null;
  const idx = h.events.indexOf(e);
  const f = idx >= 0 ? seaWar(h, idx) : null;
  if (!f) return null;
  const lines = seaWarLines(f, {
    province: (p) => cityNameOf(p, provinceName(h, p, e.year).name),
    polity: (id) => (h.polities[id] ? polityNameOf(h, id) : `国 #${id}`),
    event: (k) => term(h.events[k]?.title ?? `出来事 #${k}`),
  });
  return (
    <div className="mt-1 rounded border border-sky-900/60 bg-sky-950/20 px-1.5 py-1" data-testid="sea-war-steps">
      <div className="text-[10px] text-sky-300">
        <InfoTip label="海を越えた戦争の植民・足場の段">
          <p className="text-slate-300">{term(SEA_WAR_NOTE)}</p>
        </InfoTip>
      </div>
      <ol className="mt-0.5 space-y-0.5 text-[11px] leading-relaxed text-slate-300">
        {lines.map((l, k) => <li key={k} className={l.startsWith('→') ? 'text-slate-200' : 'text-slate-400'}>{term(l)}</li>)}
      </ol>
    </div>
  );
}

/**
 * 宗教・農耕の起点の段（次の作業 20 周目。engine/originClaims.ts）: 出来事が指す起点の記録から組み立てた主張を、連鎖とは別に出す。
 * 記録と照合した（claimAudit.ts auditOriginClaim）ものは「起点の記録どおり」、記録がない歴史は「起点の記録なし（従来の扱い）」と格付けを書く
 */
function OriginSteps({ e, h }: { e: HistEvent; h: History }) {
  if (e.kind !== 'religion' && e.kind !== 'convert' && e.kind !== 'agriculture') return null;
  const idx = h.events.indexOf(e);
  const claims = idx >= 0 ? eventOriginClaims(h, idx) : [];
  // 次の作業 21 周目: 首都の改宗の連鎖の最初の段（記録で書き分けた文）の照合の格付け
  const cc = idx >= 0 ? auditCapitalConvertChain(h, idx) : null;
  if (!claims.length && !cc) return null;
  return (
    <div className="mt-1 rounded border border-teal-900/60 bg-teal-950/20 px-1.5 py-1" data-testid="origin-steps">
      <div className="text-[10px] text-teal-300">
        <InfoTip label="起点の段（起点の記録から組み立てた主張）">
          <p className="text-slate-300">{term(ORIGIN_AUDIT_SCOPE_NOTE)}</p>
        </InfoTip>
      </div>
      <ul className="mt-0.5 space-y-0.5 text-[11px] leading-relaxed text-slate-300">
        {claims.map((c) => {
          const v = originEvidence(h, c);
          return (
            <li key={c.id} className={v.verified ? 'text-slate-200' : 'text-slate-400'}>
              <span className={`mr-1 rounded px-1 text-[9px] ${v.verified ? 'bg-teal-900/70 text-teal-200' : 'bg-slate-800 text-slate-400'}`}>
                {v.verified ? `起点の記録どおり（${c.id}）` : c.grade === 'legacy' ? '起点の記録なし（従来の扱い）' : '照合できない'}
              </span>
              {term(c.text)}
              {v.verified && chainConflict(h, idx, c) && <div className="text-[10px] text-amber-300/90" data-testid="origin-conflict">{term(chainConflict(h, idx, c) ?? '')}</div>}
            </li>
          );
        })}
      </ul>
      {cc && (
        <div className={`mt-0.5 text-[10px] ${cc.verified ? 'text-teal-200' : 'text-amber-300/90'}`} data-testid="chain-origin-grade">
          <InfoTip label={`連鎖の最初の段: ${term(capitalConvertChainGradeLabel(cc))}`}>
            <p className="text-slate-300">{term(CAPITAL_CONVERT_CHAIN_SCOPE_NOTE)}</p>
            {!cc.verified && <p className="mt-1 text-amber-300/90">{term(cc.problems.join(' / '))}</p>}
          </InfoTip>
        </div>
      )}
    </div>
  );
}

/**
 * 次の作業 27 周目: 同時代の記録／伝承の区別（literacy.ts の読み取り関数の結果をそのまま出す。表示専用の計算はしない）。
 * 本文はラベルだけ、文・由来（発明／借用の起点）・仮置きの条件・注記は小窓に出す
 */
export function RecordStatusLine({ info, testId }: { info: RecordStatusInfo; testId?: string }) {
  return (
    <div className={`text-[10px] ${info.status === 'contemporary' ? 'text-teal-300' : 'text-slate-400'}`} data-testid={testId} data-status={info.status}>
      <InfoTip label={info.label}>
        <p className="text-slate-200">{term(info.text)}</p>
        <div className="mt-1 space-y-0.5 text-slate-400">{info.notes.map((n, k) => <p key={k}>{term(n)}</p>)}</div>
      </InfoTip>
    </div>
  );
}

/**
 * 次の作業 29 周目: 外洋の出来事（発見・交易・植民・初接触の人口減少）に、接触による病気の流行の起こりやすさと被害の規模の推定（contactOutbreak.ts の読み取り関数の結果をそのまま出す。
 * 表示専用の計算はしない）。歴史の計算の初接触の人口減少（計算済み）と並べ、推定であることを区別して出す
 */
export function OutbreakLines({ h, k }: { h: History; k: number }) {
  const list = eventOutbreaks(h, k);
  if (list.length === 0) return null;
  return (
    <div className="text-[10px] text-slate-400" data-testid="event-outbreak">
      {list.map((est, j) => {
        const t = outbreakText(est);
        return (
          <div key={j} data-side={est.side} data-shared={est.shared ? '1' : '0'}>
            <InfoTip label={`病気の流行（推定）: ${est.shared ? '接触済み 0' : `被害の推定 ${(est.damage * 100).toFixed(1)}%`}（まとまり #${est.group}）`}>
              <p className="text-slate-200">{term(t.text)}</p>
              <p className="mt-1 text-amber-200">{term(t.computedText)}</p>
              <div className="mt-1 space-y-0.5 text-slate-400">{t.notes.map((n, i) => <p key={i}>{term(n)}</p>)}</div>
            </InfoTip>
          </div>
        );
      })}
    </div>
  );
}

/**
 * 次の作業 30 周目: 国の気候の変化の推定（climateShift.ts の読み取り関数の結果をそのまま出す。表示専用の計算はしない）。
 * 歴史の計算の干ばつ・凶作（計算済み）と並べ、平年からのずれが推定であることを区別して出す
 */
export function ClimateLine({ h, id, year }: { h: History; id: number; year: number }) {
  const c = nationClimate(h, id, year);
  if (!c) return null;
  const t = climateText(c);
  return (
    <div className="mt-1 text-[10px] text-slate-400" data-testid="nation-climate" data-state={c.state}>
      <InfoTip label={`気候の変化: ${term(t.label)}`}>
        <p className="text-slate-200">{term(t.text)}</p>
        <div className="mt-1 text-amber-200">{t.computed.map((n, i) => <p key={i}>{term(n)}</p>)}</div>
        <div className="mt-1 space-y-0.5 text-slate-400">{t.notes.map((n, i) => <p key={i}>{term(n)}</p>)}</div>
      </InfoTip>
    </div>
  );
}

/**
 * 次の作業 31 周目: 国の家畜の広がりと用途の推定（domestication.ts の読み取り関数の結果をそのまま出す。表示専用の計算はしない）。
 * 歴史の計算の牧畜の収容力（計算済み）と並べ、始まりの年・経路・用途が推定であることを区別して出す
 */
export function HerdLine({ h, id, year }: { h: History; id: number; year: number }) {
  const c = nationHerds(h, id, year);
  if (!c) return null;
  const t = herdText(h, c);
  return (
    <div className="mt-1 text-[10px] text-slate-400" data-testid="nation-herds" data-state={c.state}>
      <InfoTip label={`家畜: ${term(t.label)}`}>
        <p className="text-slate-200">{term(t.text)}</p>
        <div className="mt-1 text-amber-200">{t.computed.map((n, i) => <p key={i}>{term(n)}</p>)}</div>
        <div className="mt-1 space-y-0.5 text-slate-400">{t.notes.map((n, i) => <p key={i}>{term(n)}</p>)}</div>
      </InfoTip>
    </div>
  );
}

/** 推定の 1 行と小窓: 推定の文・計算済みの文（色で区別）・注記の順（次の作業 32 周目） */
function EstimateLine({ name, t, more, ...data }: { name: string; more?: ReactNode; t: { label: string; text: string; computed: string[]; notes: string[] }; 'data-testid': string; 'data-state': string }) {
  return (
    <div className="mt-1 text-[10px] text-slate-400" {...data}>
      <InfoTip label={`${name}: ${term(t.label)}`}>
        <p className="text-slate-200">{term(t.text)}</p>
        {more}
        <div className="mt-1 text-amber-200">{t.computed.map((n, i) => <p key={i}>{term(n)}</p>)}</div>
        <div className="mt-1 space-y-0.5 text-slate-400">{t.notes.map((n, i) => <p key={i}>{term(n)}</p>)}</div>
      </InfoTip>
    </div>
  );
}

/** 次の作業 32 周目: 人の人口と切り離した魔族の人口の推定（demonLand.ts の結果をそのまま出す。表示専用の計算はしない） */
export function DemonLandLine({ h, id, year }: { h: History; id: number; year: number }) {
  const c = nationDemonLand(h, id, year);
  return c && <EstimateLine name="魔族の多い土地" t={demonLandText(c)} data-testid="nation-demon-land" data-state={c.own.majority.length ? 'majority' : 'none'} />;
}

/** 次の作業 33 周目: 迎合派・排斥派の勢力比、国の類型、対立の強さの推定（factions.ts の結果をそのまま出す。表示専用の計算はしない） */
export function FactionLine({ h, id, year }: { h: History; id: number; year: number }) {
  const f = nationFaction(h, id, year);
  return f && <EstimateLine name="魔族をめぐる派閥" t={factionText(h, f)} data-testid="nation-faction" data-state={f.type} />;
}

/** 次の作業 34 周目: 貨幣鋳造・水車・製紙の起源・到達年・経路の推定（techSpread.ts の結果をそのまま出す。表示専用の計算はしない） */
export function TechLine({ h, id, year }: { h: History; id: number; year: number }) {
  const c = nationTech(h, id, year);
  return c && <EstimateLine name="技術の広がり" t={techText(h, c)} data-testid="nation-tech" data-state={c.items.map((x) => `${x.tech}:${x.state}`).join(' ')} />;
}

/** 係数を振ったときの範囲。解き直しが要るので、小窓を開いたときだけ描く */
function LevelRange({ h, id, year }: { h: History; id: number; year: number }) {
  const r = priceRanges(h, year).get(id)?.level;
  return r ? <p className="mt-1 text-slate-300">{rangeText(r, '水準')}</p> : null;
}

/** 次の作業 36 周目: 貨幣と物価の目安の推定（goodsPrice.ts の結果をそのまま出す。表示専用の計算はしない） */
export function PriceLevelLine({ h, id, year }: { h: History; id: number; year: number }) {
  const t = nationPriceText(h, id, year);
  return t && <EstimateLine name="貨幣と物価" t={t} more={<LevelRange h={h} id={id} year={year} />} data-testid="nation-price" data-state={`${t.coin}:${t.grade}`} />;
}

/** 次の作業 37 周目: 国どうしの婚姻の素地と人質の素地の推定（dynasticTies.ts の結果をそのまま出す。表示専用の計算はしない） */
export function TiesLine({ h, id, year, testId = 'nation-ties' }: { h: History; id: number; year: number; testId?: string }) {
  const t = tiesText(h, id, year, (x) => polityNameOf(h, x));
  return t && <EstimateLine name="婚姻と人質の素地" t={t} data-testid={testId} data-state={t.state} />;
}

/** 次の作業 38 周目: 交易の道の中継地と、最近戦った国の領内を避ける道の推定（tradeRoutes.ts の結果をそのまま出す。表示専用の計算はしない） */
export function RoutesLine({ h, id, year }: { h: History; id: number; year: number }) {
  const t = routesText(h, id, year, (x) => polityNameOf(h, x));
  return t && <EstimateLine name="交易の道と中継地" t={t} data-testid="nation-routes" data-state={t.state} />;
}

/** 次の作業 32 周目: 魔石の残存年数・枯渇の時期・代替の推定（crystalDepletion.ts の結果をそのまま出す。表示専用の計算はしない） */
export function CrystalLine({ h, id, year }: { h: History; id: number; year: number }) {
  const c = nationCrystal(h, id, year);
  return c && <EstimateLine name="魔石の見通し" t={crystalText(h, c)} data-testid="nation-crystal" data-state={c.state} />;
}

export function EventItem({ e, h, open }: { e: HistEvent; h: History; open?: boolean }) {
  const Icon = ICON[e.kind];
  const openNation = useWorldStore((s) => s.openNation);
  const narrow = useNarrow();
  const setYear = useWorldStore((s) => s.setYear);
  const setLayer = useWorldStore((s) => s.setLayer);
  const setPoliticalMode = useWorldStore((s) => s.setPoliticalMode);
  // 次の作業 15 周目（余裕分 1）: 航路の出来事から、その年・国家表示・その国を選んだ地図へ移る（帆走経路の線は 14 周目の表示がそのまま出る。表示だけ）
  // 次の作業 17 周目: 漂着は航路ではない（帆走経路の線を描かない）ので、地図へ移るボタンを出さず、線を描かないことを書く
  const isDrift = e.kind === 'voyage' && e.voyage?.stage === 'drift';
  const voyageTarget = e.kind === 'voyage' && !isDrift && e.polities.length ? e.polities[0] : null;
  return (
    <details open={open} className="group/ev rounded border border-slate-800 bg-slate-900/60 px-2 py-1">
      {/* 閉じている間は 1 行に省略し、開くと題の全文を折り返して出す（次の作業 42 周目） */}
      <summary className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-200 group-open/ev:items-start max-sm:py-1.5">
        <Icon className={`h-3 w-3 shrink-0 ${e.kind === 'war' ? 'text-rose-400' : e.kind === 'found' ? 'text-amber-300' : 'text-slate-400'}`} />
        <span className="shrink-0 font-mono text-[10px] text-slate-500">{e.year}年</span>
        <span className="min-w-0 truncate group-open/ev:whitespace-normal group-open/ev:break-words">{term(eventFaithText(h, e, 'title').text)}</span>
        {e.kind === 'war' && <span className={`ml-auto shrink-0 text-[10px] ${e.success ? 'text-emerald-400' : 'text-slate-500'}`}>{e.success ? '攻撃側勝利' : '防衛成功'}</span>}
        {e.kind === 'epidemic' && <span className="ml-auto shrink-0 text-[10px] text-slate-400">世界全体</span>}
        <ChevronDown aria-hidden className={`h-3 w-3 shrink-0 text-slate-500 transition-transform group-open/ev:rotate-180 ${e.kind === 'war' || e.kind === 'epidemic' ? '' : 'ml-auto'}`} />
      </summary>
      <EpidemicEventNote e={e} />
      {voyageTarget !== null && (
        <button
          type="button"
          data-testid="voyage-jump"
          onClick={() => { setLayer('political'); setPoliticalMode('nation'); setYear(e.year); openNation(voyageTarget, narrow); }}
          className="mt-1 rounded border border-sky-800 px-1.5 py-0.5 text-[10px] text-sky-300 hover:bg-sky-950"
          title="この出来事の年に移り、国家表示で関わった国を選んで、記録した航路の帆走経路の線を地図に出す"
        >
          地図で航路を見る（{e.year} 年・{h.polities[voyageTarget]?.name ?? `国 #${voyageTarget}`}を選ぶ）
        </button>
      )}
      {isDrift && (
        <div className="mt-1 text-[10px] text-slate-400" data-testid="drift-note">
          漂着は航路ではない（帰りの航路が成り立たない）ので、帆走経路の線は描かない
        </div>
      )}
      {e.motives && (
        <div className="mt-1 flex flex-wrap gap-1">
          {e.motives.map((m, k) => {
            const ev = e.evidence?.find((x) => x.kind === m);
            return (
              <span key={`${m}-${k}`} className="rounded bg-rose-950/60 px-1.5 text-[10px] text-rose-200">
                {ev ? (
                  <InfoTip label={MOTIVE_INFO[m].name}>
                    <div className="text-[10px] text-rose-200">動機: {MOTIVE_INFO[m].name}（重み {ev.weight.toFixed(2)}）</div>
                    <Facts facts={ev.facts} say={(s) => eventFaithNote(h, e, s)} />
                  </InfoTip>
                ) : (
                  MOTIVE_INFO[m].name
                )}
              </span>
            );
          })}
        </div>
      )}
      {h.events.indexOf(e) >= 0 && <RecordStatusLine info={eventRecordStatus(h, h.events.indexOf(e))} testId="event-record-status" />}
      {e.kind === 'voyage' && h.events.indexOf(e) >= 0 && <OutbreakLines h={h} k={h.events.indexOf(e)} />}
      {e.kind === 'famine' && e.polities.length > 0 && <ClimateLine h={h} id={e.polities[0]} year={e.year} />}
      {(() => {
        const idx = h.events.indexOf(e);
        const people = idx >= 0 ? personsOf(h).filter((x) => x.event === idx) : [];
        return people.length ? (
          <div className="mt-1 space-y-0.5 text-[10px] text-amber-200">
            {people.map((person) => (
              <div key={person.id} className="py-0.5">
                人物:{' '}
                <InfoTip label={`${person.name}（${person.title}）`}>
                  <p className="text-amber-200">出来事から生やした架空の代表者</p>
                  <div className="text-slate-300">{person.reasons.map((c, k) => <div key={k}>{term(c.text)}</div>)}</div>
                </InfoTip>
                <RecordStatusLine info={personRecordStatus(h, person)} testId="person-record-status" />
              </div>
            ))}
          </div>
        ) : null;
      })()}
      <EventChain e={e} h={h} />
      <SeaWarSteps e={e} h={h} />
      <OriginSteps e={e} h={h} />
      {(e.facts || e.evidence) && (
        <div className="mt-1 text-[10px] text-slate-500">
          <InfoTip label="この記録の根拠">
            <p className="text-slate-400">解釈（地理から立てた仮説）。根拠 ID は ev:{h.events.indexOf(e)}</p>
            <div className="mt-1 text-[10px] text-sky-300">計算した根拠（判定に使った値・閾値）</div>
            {e.evidence?.map((m, k) => (
              <div key={`${m.kind}-${k}`} className="mt-1">
                <div className="text-[10px] text-rose-200">動機: {MOTIVE_INFO[m.kind].name}（重み {m.weight.toFixed(2)}）</div>
                <Facts facts={m.facts} say={(s) => eventFaithNote(h, e, s)} />
              </div>
            ))}
            {e.facts && (
              <div className="mt-1">
                {e.evidence && <div className="text-[10px] text-slate-300">開戦と勝敗</div>}
                <Facts facts={e.facts} say={(s) => eventFaithNote(h, e, s)} />
              </div>
            )}
          </InfoTip>
        </div>
      )}
      {e.polities.length > 1 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {e.polities.map((id) => (
            <button key={id} type="button" onClick={() => openNation(id, narrow)} className="rounded bg-slate-800 px-1.5 text-[10px] text-slate-300 hover:bg-slate-700">
              {polityNameOf(h, id)}
            </button>
          ))}
        </div>
      )}
    </details>
  );
}

/**
 * 教国の成立理由と現在のずれ・代理表示と多数派のずれ・泉や魔導系の国教とマナの薄さの説明（faithNotes）。
 * 本文は文だけ、主張の性質・注記（閾値の仮置きなど）・計算値は文をタップしたときの小窓に出す
 */
export function FaithNoteLines({ notes, kinds }: { notes: FaithNote[]; kinds: FaithNoteKind[] }) {
  const shown = notes.filter((n) => kinds.includes(n.kind));
  if (!shown.length) return null;
  return (
    <div className="space-y-0.5">
      {shown.map((n) => (
        <p key={n.kind} className={`rounded px-2 py-1 text-[11px] leading-relaxed ${n.kind === 'theocracyOrigin' ? 'text-slate-300' : 'bg-amber-950/40 text-amber-100'}`}>
          <InfoTip label={term(n.body)}>
            <p>
              <span className={`mr-1 rounded px-0.5 text-[9px] ${NATURE_STYLE[n.nature]}`}>{NATURE_LABEL[n.nature]}</span>
              <span className="text-slate-400">{NATURE_DESC[n.nature]}。文中の「解釈」の部分は計算していない</span>
            </p>
            {n.meta.length > 0 && <ul className="mt-0.5 list-disc pl-4 text-slate-300">{n.meta.map((m, k) => <li key={k}>{term(m)}</li>)}</ul>}
            {n.facts.length > 0 && <Facts facts={n.facts} />}
          </InfoTip>
        </p>
      ))}
    </div>
  );
}

/** 国の民族・信仰の構成 */
export function Composition({ h, snap, id }: { h: History; snap: Snapshot; id: number }) {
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
  const rName = (k: number) => faithLabel(h, k, snap.year);
  const minority = cul.filter((c) => c.k !== sc).reduce((a, c) => a + c.share, 0);
  const heresy = rel.filter((c) => c.k !== sr).reduce((a, c) => a + c.share, 0);
  const notes = faithNotes(h, id, snap.year);
  return (
    <div className="space-y-2">
      <h4 className="text-xs font-semibold text-slate-300">民族と信仰</h4>
      <div className="text-[11px] text-slate-300">
        支配層: <span className="text-amber-200">{cName(sc)}</span> ・{' '}
        <InfoTip label="国教">
          <p>国教 = 首都の区画の宗教。</p>
          <p className="text-[10px] text-slate-400">{term(STATE_RELIGION_NOTE)}</p>
        </InfoTip>
        : <span className="text-violet-300">{rName(sr)}</span>
        {sr >= 0 && <span className="text-slate-500">（{RELIGION_KIND[h.religions[sr].kind]}）</span>}
      </div>
      <FaithNoteLines notes={notes} kinds={['spiritualMana']} />
      <div className="text-[11px] text-slate-400">
        民族の構成（人間の人口の割合）: {cul.slice(0, 4).map((c) => `${cName(c.k)} ${Math.round(c.share * 100)}%`).join('・')}
      </div>
      <div className="text-[11px] text-slate-400">
        信仰の構成（人間の人口の割合）: {rel.slice(0, 4).map((c) => `${rName(c.k)} ${Math.round(c.share * 100)}%`).join('・')}
      </div>
      <FaithNoteLines notes={notes} kinds={['religionProxy']} />
      {(minority > 0.3 || heresy > 0.3) && (
        <p className="rounded bg-rose-950/40 px-2 py-1 text-[11px] leading-relaxed text-rose-200">
          {minority > 0.3 && `人間の人口の ${Math.round(minority * 100)}% が支配層と違う民族`}
          {minority > 0.3 && heresy > 0.3 && '、'}
          {heresy > 0.3 && `${Math.round(heresy * 100)}% が国教と違う信仰`}
          {' → 徴税・徴兵が進まず、首都から遠い地域ほど民族の独立が起きやすい'}
        </p>
      )}
      {sr >= 0 && (
        <details className="text-[11px]">
          <summary className="cursor-pointer text-slate-400">{rName(sr)}の成り立ち（{h.religions[sr].founded} 年）</summary>
          <Chain chain={faithOriginText(h, sr)} />
        </details>
      )}
    </div>
  );
}

/** 言語: 語族・系譜・音韻 */
export function LanguageDetails({ h, culture }: { h: History; culture: number }) {
  const [, setRev] = useState(0);
  const L = languageOf(h, culture);
  if (!L) return null;
  const ph = L.phonology;
  return (
    <div className="mt-1 space-y-0.5 text-[11px]">
      <div className="text-slate-300">
        <span className="text-slate-400">言語</span>{' '}
        {L.model ? (
          <InfoTip label={L.name}>
            <p>{modelSummary(L.model)}</p>
            <p className="mt-0.5 text-slate-400">{L.model.notes}</p>
            <p className="mt-0.5 text-[10px] text-slate-500">言語名は架空。響き・音韻・地名要素は現実の言語（モデル）に倣う。</p>
          </InfoTip>
        ) : (
          L.name
        )}
        （{L.familyName}）{ph.contact && <span className="ml-1 rounded bg-fuchsia-950 px-1 text-[10px] text-fuchsia-300">{CONTACT_LABEL[ph.contact.mode]}</span>}
      </div>
      {ph.contact && (
        <div className="text-slate-300">
          <InfoTip label={<span className="text-slate-400">魔族との接触</span>}>
            <p>話者の魔族の割合は、故地の魔族の発生（マナの濃さによる魔物の知性化と人の系統の変異、周囲のマナで養える上限）から計算した定常の比。係数は仮置き。</p>
          </InfoTip>{' '}
          話者の {Math.round(ph.contact.demonShare * 100)}% が魔族
          {ph.contact.partners.length > 0 && <>（主体: {ph.contact.partners.map(speciesName).join('・')}）</>}
          {ph.contact.register !== 'none' && <span className="ml-1 rounded bg-fuchsia-950 px-1 text-[10px] text-fuchsia-300">共通の言葉は{REGISTER_LABEL[ph.contact.register]}</span>}
        </div>
      )}
      <DemonSettingsPanel onChange={() => setRev((r) => r + 1)} />
      <div className="text-slate-300">
        <InfoTip label={<span className="text-slate-400">系譜</span>}>
          <p className="text-[10px] text-slate-400">{LINEAGE_NOTE}</p>
        </InfoTip>{' '}
        {L.lineage.map((c) => languageName(h, c)).join(' → ')}
      </div>
      <details className="rounded bg-slate-950/50 px-1.5 py-0.5">
        <summary className="cursor-pointer text-[10px] text-sky-300">音韻（子音 {ph.consonants.length}・母音 {ph.vowels.length}・音節 {ph.syllable}）</summary>
        <div className="mt-0.5 font-mono text-[11px] text-slate-200">/{ph.consonants.join(' ')}/ ・ /{ph.vowels.join(' ')}/</div>
        {ph.rules.length > 0 && (
          <table className="mt-0.5 w-full text-[10px] leading-snug">
            <tbody>
              {ph.rules.map((r, k) => (
                <tr key={k} className="align-top">
                  <td className="pr-1 text-slate-400">{speciesName(r.species)}</td>
                  <td className="whitespace-nowrap pr-1 font-mono text-slate-200" title={r.approx ? '人の音声記号で近い音を仮に写したもの（同じ音ではない）' : undefined}>{r.from} → {r.approx ? `≈${r.to}` : r.to}</td>
                  <td className="text-slate-500">{r.how}{r.merged ? '（共通語で合流）' : '（同じ音素の別の発音）'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="mt-0.5 space-y-0.5">{ph.reasons.map((c, k) => <ClaimLine key={k} claims={[c]} />)}</div>
      </details>
    </div>
  );
}

/** 語族モードの一覧: 語族ごとの話者と、属する言語 */
function FamilyList({ h, snap }: { h: History; snap: Snapshot }) {
  const m = new Map<number, { n: number; pop: number; langs: Set<number> }>();
  for (let i = 0; i < snap.culture.length; i++) {
    const c = snap.culture[i];
    if (c < 0) continue;
    const f = h.cultures[c].family;
    const e = m.get(f) ?? { n: 0, pop: 0, langs: new Set<number>() };
    e.n++;
    e.pop += snap.population[i];
    e.langs.add(c);
    m.set(f, e);
  }
  const rows = [...m.entries()].sort((a, b) => b[1].pop - a[1].pop);
  return (
    <div className="space-y-1">
      <h4 className="text-xs font-semibold text-slate-300">語族（同じ祖語から分かれた言語のまとまり）</h4>
      {rows.map(([f, v]) => (
        <details key={f} className="rounded border border-slate-800 bg-slate-900/60 px-2 py-1">
          <summary className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-200">
            <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: `rgb(${familyColor(h, f).join(',')})` }} />
            <span className="truncate">{familyName(h, f)}</span>
            <span className="ml-auto shrink-0 font-mono text-[10px] text-slate-500">{v.langs.size} 言語・{v.n} 区画・{POP_SCOPE.human} {fmtPop(v.pop)}</span>
          </summary>
          <ul className="mt-1 space-y-0.5 text-[11px] text-slate-300">
            {[...v.langs].map((c) => <li key={c}>{lineageOf(h, c).map((x) => languageName(h, x)).join(' → ')}{phonologyOf(h, c).contact ? `（${CONTACT_LABEL[phonologyOf(h, c).contact!.mode]}）` : ''}</li>)}
          </ul>
        </details>
      ))}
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
              <span className="truncate">{mode === 'religion' ? faithLabel(h, k, snap.year) : g.name}</span>
              <span className="ml-auto shrink-0 font-mono text-[10px] text-slate-500">{v.n} 区画・{POP_SCOPE.human} {fmtPop(v.pop)}</span>
            </summary>
            <div className="mt-1 text-[10px] text-slate-500">
              {g.founded} 年成立{mode === 'religion' ? ` ・ ${RELIGION_KIND[h.religions[k].kind]}` : parent ? ` ・ ${parent}から分化` : ''}
              {mode === 'religion' && h.religions[k].militant != null ? ` ・ ${h.religions[k].militant} 年から聖戦を説く` : ''}
              {mode === 'religion' && (h.religions[k].parent ?? -1) >= 0 ? ` ・ ${faithLabel(h, h.religions[k].parent!, snap.year)}の改革派` : ''}
            </div>
            <Chain chain={mode === 'religion' ? faithOriginText(h, k) : g.chain} />
            {mode === 'culture' && <LanguageDetails h={h} culture={k} />}
          </details>
        );
      })}
    </div>
  );
}

/** 国家タブ（引き出し）: フェーズ 2 の始め方と、その年の国の一覧。国を選ぶと地図の上に詳細のポップアップが開く */
export function NationTab() {
  const mode = useWorldStore((s) => s.politicalMode);
  const world = useWorldStore((s) => s.world);
  const history = useWorldStore((s) => s.history);
  const year = useWorldStore((s) => s.year);
  const polity = useWorldStore((s) => s.polity);
  const openNation = useWorldStore((s) => s.openNation);
  const narrow = useNarrow();
  // 幅が変わって畳んだ一覧を開き直した時は、行の高さが前と違うので、選んでいる国の行が隠れていたら見える所まで送る（次の作業 44 周目）
  const listReveal = useWorldStore((s) => s.listReveal);
  const picked = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!listReveal) return;
    // 元のスクロール位置に戻す処理（KeepScroll）が次の描画まで続くので、その後に確かめる
    let id = requestAnimationFrame(() => {
      id = requestAnimationFrame(() => {
        const el = picked.current, box = el?.closest('.overflow-y-auto')?.getBoundingClientRect(), r = el?.getBoundingClientRect();
        if (el && box && r && (r.top < box.top + 24 || r.bottom > box.bottom)) el.scrollIntoView({ block: 'center' });
      });
    });
    return () => cancelAnimationFrame(id);
  }, [listReveal]);

  if (!world) return null;
  if (!history || history.world !== world) return <Phase2Start />;

  const list = politiesAt(history, year);
  const snap = snapshotAt(history, year);
  const tiers = polityTiers(history, year);
  const k = majorCount(list.length);
  const TIER_NOTE: Record<PolityTier, string> = {
    major: `人間の人口か区画の数が上位 ${k} 位以内（国の数の 1 割、最低 5・最大 12）`,
    middle: '主要国でも小国でもない国',
    minor: `主要国でなく、区画が ${MINOR_PROVINCES} 以下`,
  };
  return (
    <div className="space-y-3">
      <div className="text-[11px] text-slate-400">
        農耕暦 {year} 年（{eraName(year)}）・ 国家 {list.length}。{narrow ? '国を選ぶと詳細に移り、「国家一覧へ戻る」でこの位置に戻れます' : '国を選ぶと、地図の上に詳細が開きます'}
      </div>
      <p className="text-[10px] text-slate-500" data-testid="nation-list-scope">
        国名は
        <InfoTip label="国号">
          <AxesNote />
        </InfoTip>
        、右の数は陸に占める面積と
        <InfoTip label="人間の人口">
          <p>{POP_SCOPE_NOTE}</p>
        </InfoTip>
        。
      </p>
      {polity !== null && history.polities[polity] && polityPhase(history, polity, year) !== 'alive' && (
        <p className="rounded bg-slate-950/60 px-2 py-1 text-[11px] text-amber-200" data-testid="nation-list-phase" data-phase={polityPhase(history, polity, year)}>
          選択中の国は下の一覧にない — {polityNameOf(history, polity)}（{PHASE_NAME[polityPhase(history, polity, year)]}）: {phaseText(history, polity, year)}
        </p>
      )}
      {(mode === 'culture' || mode === 'religion') && <GroupList h={history} snap={snap} mode={mode} />}
      {mode === 'family' && <FamilyList h={history} snap={snap} />}
      <div className={`space-y-0.5 ${mode !== 'nation' ? 'hidden' : ''}`}>
        {(['major', 'middle', 'minor'] as PolityTier[]).map((tier) => {
          const rows = list.filter((x) => tiers.get(x.id) === tier);
          if (rows.length === 0) return null;
          return (
            <div key={tier}>
              <div className="sticky top-0 z-10 bg-slate-900/95 px-1 pb-0.5 pt-1.5 font-display text-[11px] font-bold text-slate-400">
                <InfoTip label={TIER_NAME[tier]}>
                  <p>{TIER_NOTE[tier]}</p>
                </InfoTip>
                （{rows.length}）
              </div>
              {rows.map((x) => (
                <button
                  key={x.id}
                  ref={polity === x.id ? picked : undefined}
                  type="button"
                  onClick={() => openNation(x.id, narrow)}
                  className={`flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-slate-800 max-sm:min-h-11 ${polity === x.id ? 'bg-amber-900/70' : ''} ${tier === 'major' ? 'text-xs font-bold text-slate-100' : tier === 'minor' ? 'text-[11px] text-slate-400' : 'text-xs text-slate-200'}`}
                >
                  <span className="inline-block h-3 w-3 shrink-0 rounded-full border border-slate-600" style={{ background: `rgb(${history.polities[x.id].color.join(',')})` }} />
                  <span className="truncate">{polityTitleOf(history, x.id, year)}</span>
                  <span className="ml-auto shrink-0 font-mono text-[10px] font-normal text-slate-500">陸の{landPct(history, snap.owner, x.id)}・{POP_SCOPE.human} {fmtPop(x.population)}</span>
                </button>
              ))}
            </div>
          );
        })}
      </div>
      <p className="text-[10px] leading-relaxed text-slate-500">{CELL_NOTE}</p>
    </div>
  );
}

/** 国号・政体・統治の形の違い（次の作業 41 周目） */
export function AxesNote() {
  return (
    <>
      <p className="text-slate-400">国の呼び名と分類には、別々の軸が 3 つある。同じ国で違う語が並んでも食い違いではない。</p>
      <dl className="mt-0.5 space-y-0.5">
        {POLITY_AXES.map(([k, v]) => (
          <div key={k}><dt className="inline font-bold text-slate-200">{k}</dt><dd className="inline text-slate-300">: {v}</dd></div>
        ))}
      </dl>
    </>
  );
}

/** フェーズ 2 の始め方: 始める・保存から再開・ファイルから読み込む */
export function Phase2Start() {
  const world = useWorldStore((s) => s.world);
  const startPhase2 = useWorldStore((s) => s.startPhase2);
  const loadSave = useWorldStore((s) => s.loadSave);
  if (!world) return null;
  const saved = loadSessionSave(world);
  return (
    <div className="space-y-3 text-xs text-slate-300">
      <p className="leading-relaxed">
        フェーズ 2 では、この大陸図を固定して、農耕の始まりから 3000 年の歴史を 10 年ずつ作ります。
        戦争や独立が起きそうな分岐点では止まり、要因・計算値・確率・波及を示したカードから選べます。
        主要国の分岐点は手動、それ以外は自動で進みます（「設定」で変えられます）。
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => startPhase2(false)} className={BTN_PRIMARY}>
          この大陸で歴史を始める
        </button>
        {saved && (
          <button type="button" onClick={() => startPhase2(true)} className={BTN_ACCENT}>
            保存した続きから再開（{saved.year} 年・選択 {saved.choices.length} 回{saved.pending ? '・分岐点で停止中' : ''}）
          </button>
        )}
        <LoadSaveButton className={BTN} onLoad={loadSave} />
      </div>
    </div>
  );
}

/** 履歴タブ: 選択の履歴（各分岐へ戻れる）と、最近の出来事 */
export function HistoryTab() {
  const history = useWorldStore((s) => s.history);
  const world = useWorldStore((s) => s.world);
  const year = useWorldStore((s) => s.year);
  const session = useWorldStore((s) => s.session);
  const backToChoice = useWorldStore((s) => s.backToChoice);
  const busy = useWorldStore((s) => s.busy);
  const autoRun = useWorldStore((s) => s.autoRun);
  useWorldStore((s) => s.sessionRev);
  if (!world || !history || history.world !== world) return <p className="text-xs text-slate-500">歴史を始めると、ここに選択の履歴と出来事が並びます。</p>;
  return (
    <div className="space-y-4">
      <TextbookSection h={history} year={year} />
      {session && (
        <div>
          <SectionTitle>選択の履歴（{session.choices.length} 回・新しい順）</SectionTitle>
          {session.choices.length === 0 && <p className="text-[11px] text-slate-500">まだ選択していません。</p>}
          <div className="space-y-1">
            {session.choices.map((c, idx) => ({ c, idx })).reverse().map(({ c, idx }) => {
              const sameYear = session.choices.filter((x) => x.year === c.year);
              const res = c.mode === 'random'
                ? `ランダム → ${c.outcome === 'happened' ? '起きた' : c.outcome === 'none' ? '起きなかった' : '判定待ち'}`
                : `${c.mode === 'multi' ? `${c.selected.length} 枚から確率で` : '選択'} → ${c.options.find((o) => o.key === c.result)?.title ?? c.result}`;
              return (
                <details key={c.id} className="rounded-lg border border-slate-800 bg-slate-950/60 px-2 py-1 text-[11px]">
                  <summary>
                    <span className="font-mono text-amber-200">{c.year}</span>
                    {sameYear.length > 1 && <span className="text-slate-500">（同じ年の {sameYear.indexOf(c) + 1}/{sameYear.length}）</span>} {term(c.title)} <span className="text-slate-400">{term(res)}</span>
                  </summary>
                  <button
                    type="button"
                    disabled={!!busy || !!autoRun}
                    onClick={() => window.confirm(`${c.year} 年の分岐「${term(c.title)}」に戻り、カードをもう一度出しますか？ これ以降の選択（${session.choices.length - idx} 回）は消えます。`) && backToChoice(idx)}
                    className={`${BTN} mt-1`}
                  >
                    この分岐に戻る
                  </button>
                  <ul className="mt-1 pl-3 text-slate-400">
                    {c.options.map((o) => (
                      <li key={o.key} className={o.key === c.result ? 'font-bold text-amber-100' : ''}>
                        {c.selected.includes(o.key) ? '☑' : '☐'} {term(o.title)}（{(o.p * 100).toFixed(1)}%{o.factor ? `・${o.factor}` : ''}）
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
      <EventList h={history} year={year} />
    </div>
  );
}

const SELECT = 'min-w-0 rounded-full border border-slate-700 bg-slate-950 px-2 py-0.5 text-xs text-slate-100 outline-none focus:border-sky-500 disabled:opacity-40 max-sm:min-h-9';

/** 全体の出来事（次の作業 42 周目）: 既定は最近の 20 件。種類・戦争の結果・期間で絞り込める（記録から選ぶだけで、数え方は変えない） */
export function EventList({ h, year, initial = NO_FILTER }: { h: History; year: number; initial?: EventFilter }) {
  const [f, setF] = useState(initial);
  const [limit, setLimit] = useState(EVENT_PAGE);
  const change = (p: Partial<EventFilter>) => { setF({ ...f, ...p }); setLimit(EVENT_PAGE); };
  const on = f.group !== 'all' || f.result !== 'all' || f.from !== null || f.to !== null;
  const hits = filterEvents(h.events, f, year);
  const shown = hits.slice(-limit).reverse();
  const centuries = Array.from({ length: Math.floor(HISTORY_YEARS / 100) + 1 }, (_, k) => k * 100);
  return (
    <div data-testid="event-list">
      <SectionTitle>{on ? `絞り込んだ出来事（${hits.length} 件・新しい順）` : `最近の出来事（${year} 年まで）`}</SectionTitle>
      <div className="mb-1.5 flex flex-wrap items-center gap-1 text-[11px] text-slate-400">
        <select aria-label="出来事の種類" className={SELECT} value={f.group} onChange={(e) => { const group = e.target.value as EventFilter['group']; change({ group, ...(group !== 'all' && group !== 'war' ? { result: 'all' } : {}) }); }}>
          <option value="all">すべての種類（農耕の始まりを除く）</option>
          {EVENT_GROUPS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select aria-label="戦争の結果" className={SELECT} value={f.result} disabled={f.group !== 'all' && f.group !== 'war'} onChange={(e) => change({ result: e.target.value as EventFilter['result'] })}>
          <option value="all">結果を問わない</option>
          <option value="win">戦争: 攻撃側勝利</option>
          <option value="hold">戦争: 防衛成功</option>
        </select>
        <span className="flex items-center gap-1">
          <select aria-label="期間の始め" className={SELECT} value={f.from ?? ''} onChange={(e) => change({ from: e.target.value === '' ? null : Number(e.target.value) })}>
            <option value="">最初</option>
            {centuries.map((y) => <option key={y} value={y}>{y} 年</option>)}
          </select>
          から
          <select aria-label="期間の終わり" className={SELECT} value={f.to ?? ''} onChange={(e) => change({ to: e.target.value === '' ? null : Number(e.target.value) })}>
            <option value="">表示年</option>
            {centuries.map((y) => <option key={y} value={y}>{y} 年</option>)}
          </select>
          まで
        </span>
        {on && <button type="button" className={BTN} onClick={() => change(NO_FILTER)}>絞り込みを解く</button>}
      </div>
      {on && f.from !== null && f.from > Math.min(year, f.to ?? year) && <p className="text-[11px] text-amber-200">期間の始めが、終わり（または表示年 {year} 年）より後になっている</p>}
      {on && f.to !== null && f.to > year && <p className="text-[11px] text-slate-400">表示年 {year} 年までの記録から選んでいる</p>}
      {f.group === 'epidemic' && <p className="mb-1 text-[10px] text-slate-400" data-testid="epidemic-list-note">{term(MAJOR_COUNT_NOTE)}（回数は「統計」の疫病の記録）。</p>}
      {hits.length === 0 && <p className="text-[11px] text-slate-500">当てはまる出来事の記録はない。</p>}
      <div className="space-y-1">
        {shown.map((e) => <EventItem key={h.events.indexOf(e)} e={e} h={h} />)}
      </div>
      {hits.length > shown.length && (
        <button type="button" className={`${BTN} mt-1.5`} onClick={() => setLimit(limit + EVENT_PAGE)}>
          前の {Math.min(EVENT_PAGE, hits.length - shown.length)} 件も見る（残り {hits.length - shown.length} 件）
        </button>
      )}
    </div>
  );
}

/** 豊かさの内訳: 交易の富と魔導産業の富、その因果と計算値 */
export function WealthSection({ h, id, year }: { h: History; id: number; year: number }) {
  const w = explainWealth(h, id, year);
  if (!w) return null;
  return (
    <div>
      <h4 className="text-xs font-semibold text-slate-300">
        <InfoTip label="豊かさの内訳">
          <div className="text-[10px] text-sky-300">計算値</div>
          <Facts facts={w.facts} />
          <div className="mt-1 text-[10px] text-slate-400">原因の連鎖（注記つき）</div>
          <Chain chain={w.chain} raw />
        </InfoTip>
        （富 {w.total.toFixed(2)} = 交易 {w.trade.toFixed(2)} + 魔導産業 {w.magi.toFixed(2)}{w.crystal !== 0 && ` ${w.crystal > 0 ? '+' : '−'} 魔石の売買 ${Math.abs(w.crystal).toFixed(2)}`}{minusTerms(w, 2)}）
      </h4>
      <div className="my-1 flex h-1.5 overflow-hidden rounded bg-slate-800" title={`魔導産業 ${Math.round(w.magiShare * 100)}%`}>
        <div className="bg-amber-500" style={{ width: `${(1 - w.magiShare) * 100}%` }} />
        <div className="bg-violet-500" style={{ width: `${w.magiShare * 100}%` }} />
      </div>
      <Chain chain={w.chain} />
    </div>
  );
}

/** 主張の性質の色と、対象の由来の印（架空の対象は紫の枠） */
const NATURE_STYLE: Record<ClaimNature, string> = {
  computed: 'bg-emerald-950 text-emerald-300',
  model: 'bg-sky-950 text-sky-300',
  inference: 'bg-amber-950 text-amber-300',
  premise: 'bg-slate-800 text-slate-200',
};
const SUBJECT_STYLE: Record<ClaimSubject, string> = { earth: '', fictional: 'ring-1 ring-fuchsia-500' };
function ClaimBadge({ c }: { c: Claim }) {
  const title = `${NATURE_LABEL[c.nature]}（${NATURE_DESC[c.nature]}）・対象: ${SUBJECT_LABEL[c.subject]}${c.ref ? `・根拠 ID ${c.ref.id}・対象 ${c.ref.target}${c.ref.year != null ? `・${c.ref.year}年` : ''}${c.ref.test ? `・条件 ${c.ref.test}` : ''}${c.ref.formula ? `・式 ${c.ref.formula}` : ''}` : ''}${c.deps?.length ? `・依存する根拠 ${c.deps.join(', ')}` : ''}`;
  return (
    <span title={title} className={`mr-0.5 rounded px-0.5 align-[1px] text-[9px] ${NATURE_STYLE[c.nature]} ${SUBJECT_STYLE[c.subject]}`}>
      {NATURE_LABEL[c.nature]}{c.subject === 'fictional' ? '・架空' : ''}
    </span>
  );
}
/** 主張の分類・対象の由来・根拠 ID（文をタップしたときの情報の中身） */
function ClaimInfo({ c, notes = [] }: { c: Claim; notes?: string[] }) {
  return (
    <div className="space-y-0.5">
      <p>
        <span className={`mr-1 rounded px-0.5 text-[9px] ${NATURE_STYLE[c.nature]} ${SUBJECT_STYLE[c.subject]}`}>{NATURE_LABEL[c.nature]}{c.subject === 'fictional' ? '・架空' : ''}</span>
        <span className="text-slate-400">{NATURE_DESC[c.nature]}</span>
      </p>
      <p className="text-slate-400">対象: {SUBJECT_LABEL[c.subject]}（{SUBJECT_DESC[c.subject]}）</p>
      {notes.length > 0 && <ul className="list-disc pl-4 text-slate-300">{notes.map((n, k) => <li key={k}>{n}</li>)}</ul>}
      <p className="text-slate-300">原文: {term(c.text)}</p>
      {c.ref && (
        <p className="font-mono text-[10px] text-slate-500">
          根拠 ID {c.ref.id}・対象 {c.ref.target}{c.ref.year != null ? `・${c.ref.year}年` : ''}{c.ref.test ? `・条件 ${c.ref.test}` : ''}{c.ref.formula ? `・式 ${c.ref.formula}` : ''}
        </p>
      )}
      {c.deps?.length ? <p className="font-mono text-[10px] text-slate-500">依存する根拠 {c.deps.join(', ')}</p> : null}
    </div>
  );
}

/** 1 つの主張の本文: 括弧書きのメタ注記を外した文。タップで分類・根拠が開く */
function ClaimText({ c }: { c: Claim }) {
  const full = term(c.text);
  const { body, meta } = splitMeta(full);
  return (
    <InfoTip label={body || full}>
      <ClaimInfo c={c} notes={body ? meta : []} />
    </InfoTip>
  );
}

/**
 * 主張を 1 文として表示する。本文は文だけ（分類の印や括弧の注記は出さない）で、文をタップすると
 * 性質（計算値・モデル・解釈・設定）・対象の由来（地球・架空）・根拠 ID が開く。meta なら従来どおり印つきで出す（情報の中で使う）
 */
export function ClaimLine({ claims, meta }: { claims: Claim[]; meta?: boolean }) {
  // モデルの規則だけの文（計算の方法の説明）は本文に出さず、小さな「モデルの規則」の語から開く
  if (!meta && claims.length > 0 && claims.every((c) => c.nature === 'model')) {
    return (
      <p className="text-[10px] leading-relaxed text-slate-500">
        <InfoTip label="モデルの規則">
          <div className="space-y-1">{claims.map((c, k) => <ClaimInfo key={k} c={c} />)}</div>
        </InfoTip>
      </p>
    );
  }
  return (
    <p className="text-[11px] leading-relaxed text-slate-200">
      {claims.map((c, k) =>
        meta ? (
          <span key={k}>
            <ClaimBadge c={c} />
            {term(c.text)}
          </span>
        ) : (
          <span key={k}>
            <ClaimText c={c} />{' '}
          </span>
        ),
      )}
    </p>
  );
}
export function ClaimLegend() {
  return (
    <p className="mt-1 text-[10px] leading-snug text-slate-500">
      {(Object.keys(NATURE_LABEL) as ClaimNature[]).map((k) => (
        <span key={k} className="mr-2"><span className={`rounded px-0.5 text-[9px] ${NATURE_STYLE[k]}`}>{NATURE_LABEL[k]}</span> {NATURE_DESC[k]}</span>
      ))}
      {(Object.keys(SUBJECT_LABEL) as ClaimSubject[]).map((k) => (
        <span key={k} className="mr-2"><span className={`rounded px-0.5 text-[9px] bg-slate-800 text-slate-300 ${SUBJECT_STYLE[k]}`}>{k === 'fictional' ? '・架空' : '印なし'}</span> {SUBJECT_DESC[k]}</span>
      ))}
      <span>本文の文をタップすると、その文の種類・対象・根拠 ID・年・式が出ます。</span>
    </p>
  );
}

/**
 * 特色の分類名を、本文（世界の中の設定の言葉）と小窓へ移すメタ（計算の用語・係数・値）に分ける。
 * 本文に計算方式・係数・括弧タグを残さない。分けた後に本文が空になるなら、元の文はメタとして小窓へ回す
 */
export function traitLabelText(label: string): { body: string; meta: string[] } {
  const { body, meta } = splitMeta(label);
  const tagless = body.replace(/\s*[[［][^\]］]*[\]］]\s*/g, '');
  return tagless ? { body: tagless, meta } : { body: '', meta: [label] };
}
/** 特化部門の本文。どの部門も偏っていない国は「なし（最大は…の特化係数 …）」ではなく設定の言葉で言う */
export function industryText(t: NationTraits['industry']): { body: string; meta: string[] } {
  const r = traitLabelText(t.label);
  return t.category === 'none' ? { body: '特に偏った産業はない', meta: r.meta.length ? r.meta : [t.label] } : r;
}

/** 魔法の使われ方の本文。分類の不等号・差の閾値（計算の用語）は小窓へ回し、設定の言葉で言う */
const MAGIC_BODY: Record<NationTraits['magic']['kind'], string> = {
  industry: '魔石は主に産業に回る', military: '魔石は主に軍事に回る', balanced: '魔石は軍事と産業にほぼ等しく回る',
  little: '魔法をほとんど使わない（人は魔石をほとんど使わず、魔族も少ない）', demonic: '魔族の魔法が中心（体内のマナで使い、魔石によらない）',
};
export function magicText(t: NationTraits['magic']): { body: string; meta: string[] } {
  const body = `${MAGIC_BODY[t.kind]}${t.label.includes('・魔族の魔法も使う') ? '・魔族の魔法も使う' : ''}${t.sacred ? '・信仰と結びつく' : ''}`;
  return { body, meta: t.kind === 'little' ? [] : [`分類: ${t.label}`] };
}

/** 統治の形の本文。分類名の括弧（政体）は別の軸なので外す（政体は国の詳細の概要に別の行で出す） */
export function regimeText(t: NationTraits['regime']): { body: string; meta: string[] } {
  const r = traitLabelText(t.label), m = r.body.match(/^(.+)（([^（）]+)）$/);
  return m ? { body: m[1], meta: [...r.meta, `政体（成立の時に決まる別の軸）: ${m[2]}`] } : r;
}

export function TraitsSection({ h, id, year }: { h: History; id: number; year: number }) {
  const t = nationTraits(h, id, year);
  if (!t) return null;
  const ind = industryText(t.industry);
  const rows: [string, { body: string; meta: string[] }, Fact[], string[]][] = [
    ['特化部門', { body: `${ind.body}${t.industry.specialties.length ? `（特産品: ${t.industry.specialties.join('、')}）` : ''}`, meta: ind.meta }, t.industry.facts, t.industry.chain],
    ['統治の形', regimeText(t.regime), t.regime.facts, t.regime.chain],
    ['食の基盤', traitLabelText(t.food.label), t.food.facts, t.food.chain],
    ['魔物・魔族との関係', traitLabelText(t.monsters.label), t.monsters.facts, t.monsters.chain],
    ['魔法の使われ方', magicText(t.magic), t.magic.facts, t.magic.chain],
    ['気風', traitLabelText(t.outlook.label), t.outlook.facts, t.outlook.chain],
    ['近隣との関係', traitLabelText(t.neighbors.label), t.neighbors.facts, t.neighbors.chain],
    // 都市化率（次の作業 26 周目）: 推定値。首都州の人口の割合とは別の値であることを小窓に出す
    ['都市化率', { body: t.urban.label, meta: ['推定（余剰の食糧・交易・首都から見積もる。係数は仮置き）', `首都の区画の人口の割合 ${Math.round(t.urban.estimate.capitalPopShare * 100)}% とは別`] }, t.urban.facts, t.urban.chain],
    // 水源: 飲める水のある州の割合とマナ水の湖・川（飲用の上限は仮置きで、小窓に注記する）
    ['水源', { body: nationWaterText(t.geography.water), meta: [DRINKABLE_NOTE, ...(t.geography.water.aridLimited ? [ARID_WATER_NOTE] : [])] }, t.geography.facts.filter((f) => f.label.startsWith('飲める水源') || f.label.startsWith('マナ水')), []],
  ];
  return (
    <div>
      <h4 className="text-xs font-semibold text-slate-300">
        <InfoTip label="国の特色">
          <p className="text-slate-400">計算値による分類。なぜこの特色か（印は主張の種類。根拠は下の計算値と各項目）:</p>
          <div className="mt-0.5 space-y-1">
            {t.claims.map((cs, k) => <ClaimLine key={k} claims={cs} meta />)}
          </div>
          <ClaimLegend />
          <Facts facts={t.geography.facts} />
        </InfoTip>
      </h4>
      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[11px]">
        {rows.map(([k, v, facts, chain]) => {
          const { body, meta } = splitMeta(k);
          return (
            <div key={k} className="contents">
              <dt className="text-slate-400">
                <InfoTip label={body}>
                  {meta.length > 0 && <p className="text-slate-400">{term(meta.join('・'))}</p>}
                  {v.meta.length > 0 && <p className="text-slate-300">{term(v.meta.join('・'))}</p>}
                  {k.startsWith('特化部門') && <p className="text-slate-400">世界平均との比で、最も偏った部門（特化係数 ≥ 1.5）。国内で最大の部門ではない</p>}
                  <Chain chain={chain} raw />
                  <Facts facts={facts} />
                </InfoTip>
              </dt>
              <dd className="text-slate-100">{term(v.body)}</dd>
            </div>
          );
        })}
      </dl>
      <ClimateLine h={h} id={id} year={year} />
      <HerdLine h={h} id={id} year={year} />
      <DemonLandLine h={h} id={id} year={year} />
      <FactionLine h={h} id={id} year={year} />
      <CrystalLine h={h} id={id} year={year} />
      <TechLine h={h} id={id} year={year} />
      <PriceLevelLine h={h} id={id} year={year} />
      <TiesLine h={h} id={id} year={year} />
      <RoutesLine h={h} id={id} year={year} />
    </div>
  );
}
