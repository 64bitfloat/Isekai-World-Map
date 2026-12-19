import { useMemo, useState } from 'react';
import { KeyRound, Send, Trash2, Check, Sparkles } from 'lucide-react';
import { useWorldStore } from '../store/useWorldStore';
import { getGrid } from '../engine/sphere';
import { buildPointContext, scopeText, type PointContext } from '../ai/context';
import { NATURE_LABEL } from '../engine/claims';
import { RECORD_FIELDS, RECORD_FIELD_LABEL, type PointRecord, type RecordField } from '../ai/records';
import { AiError, CHECK_SCOPE_NOTE, ERROR_TITLE, checkReply, type ReplyCheck, NARRATIVE_FICTION_NOTE, NARRATIVE_HISTORY_DETAIL, NARRATIVE_HISTORY_NOTE, NARRATIVE_SCOPE_NOTE, type AiErrorKind, type CheckedProposal, type CheckedSentence } from '../ai/common';
import type { EventRecord } from '../ai/context';
import { InfoTip } from './ui';
import { PROVIDERS, PROVIDER_MODELS, ask, emptyHistory, getApiKey, getModel, getProvider, setApiKey, setModel, setProvider, type History, type ProviderId } from '../ai/provider';

/** 地点タブの下半分: 環境データ・保存済みの記録・AI 対話 */
export function AiPanel() {
  const world = useWorldStore((s) => s.world);
  const sel = useWorldStore((s) => s.selected);
  const history = useWorldStore((s) => s.history);
  const year = useWorldStore((s) => s.year);
  const ctx = useMemo(() => (world && sel ? buildPointContext(world, history, sel.gx, sel.gy, year) : null), [world, sel, history, year]);
  if (!world || !sel || !ctx) return null;
  return (
    <div className="space-y-3">
      <SavedRecord ctx={ctx} />
      <EvidenceList ctx={ctx} />
      <Chat key={`${ctx.world}:${ctx.cell}`} ctx={ctx} />
    </div>
  );
}

function EvidenceList({ ctx }: { ctx: PointContext }) {
  return (
    <details className="rounded bg-slate-900/60 px-2 py-1.5">
      <summary className="cursor-pointer text-xs text-slate-200">
        AI に渡す環境データ（{ctx.evidence.length} 項目{ctx.year === null ? '・歴史は未計算' : ''}）
      </summary>
      <ul className="mt-1 space-y-0.5">
        {ctx.evidence.map((e) => (
          <li key={e.id} className="text-[11px] leading-snug">
            <span className="font-mono text-sky-400">{e.id}</span> <span className="text-slate-400">{e.label}:</span> <span className="text-slate-200">{e.value}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function SavedRecord({ ctx }: { ctx: PointContext }) {
  const rec = useWorldStore((s) => s.records[ctx.cell]);
  const del = useWorldStore((s) => s.deleteRecord);
  if (!rec) return null;
  return (
    <div className="rounded border border-amber-700/60 bg-amber-950/30 p-2">
      <div className="mb-1 flex items-center justify-between">
        <h3 className="text-xs font-semibold text-amber-200">この地点の記録</h3>
        <button onClick={() => del(ctx.cell)} className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-rose-300" title="記録を削除">
          <Trash2 className="h-3 w-3" />削除
        </button>
      </div>
      {RECORD_FIELDS.filter((f) => rec.fields[f]).map((f) => {
        const x = rec.fields[f]!;
        return (
          <div key={f} className="border-t border-amber-900/40 py-1 text-[11px] leading-snug">
            <div>
              <span className="text-amber-300/80">{RECORD_FIELD_LABEL[f]}:</span> <span className="text-slate-100">{x.value}</span>
            </div>
            {x.why && (
              <div className="text-slate-400">
                なぜ: {x.why}
                {x.evidence.length > 0 && <EvidenceChips ids={x.evidence} ctx={ctx} />}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** 引用した根拠: 本文には「根拠 N 件」の語だけを置き、タップで ID・項目・値・分類を開く（本文を ID で埋めない） */
function EvidenceChips({ ids, ctx }: { ids: string[]; ctx: PointContext }) {
  const byId = new Map(ctx.evidence.map((e) => [e.id, e]));
  if (!ids.length) return null;
  return (
    <span className="ml-1 text-[10px] text-sky-300">
      <InfoTip label={`根拠 ${ids.length} 件`}>
        <ul className="space-y-0.5">
          {ids.map((id) => {
            const e = byId.get(id);
            return (
              <li key={id}>
                <span className="rounded bg-sky-950 px-1 font-mono text-[10px] text-sky-300">{id}</span>{' '}
                {e ? (
                  <>
                    <span className="text-slate-400">{e.label}:</span> <span className="text-slate-200">{e.value}</span>
                    <span className="text-[10px] text-slate-500">（{e.group}・{scopeText(e.scope)}・{NATURE_LABEL[e.nature]}{e.subject === 'fictional' ? '・架空の対象' : ''}）</span>
                  </>
                ) : (
                  <span className="text-rose-300">（この地点のデータにない ID）</span>
                )}
              </li>
            );
          })}
        </ul>
      </InfoTip>
    </span>
  );
}

interface Entry {
  role: 'user' | 'ai' | 'error' | 'info';
  kind?: AiErrorKind;
  text: string;
  proposals?: CheckedProposal[];
  narrative?: CheckedSentence[];
  /** 物語が引用した出来事の構造化した記録（計算済みの歴史） */
  history?: EventRecord[];
  /** 返答の扱い（未検証・創作。計算していない出来事の語の警告） */
  replyCheck?: ReplyCheck;
}

function Chat({ ctx }: { ctx: PointContext }) {
  const save = useWorldStore((s) => s.saveRecord);
  const ensureHistory = useWorldStore((s) => s.ensureHistory);
  const [provider, setProviderState] = useState<ProviderId>(getProvider());
  const [key, setKey] = useState(getApiKey(provider));
  const [model, setModelState] = useState(getModel(provider));
  const [editingKey, setEditingKey] = useState(!getApiKey(provider));
  const [draftKey, setDraftKey] = useState('');
  const [log, setLog] = useState<Entry[]>([]);
  const [hist, setHist] = useState<History>(emptyHistory(provider));
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [adopted, setAdopted] = useState<Set<string>>(new Set());

  const g = getGrid();
  const adopt = (p: CheckedProposal, id: string) => {
    const rec: PointRecord = {
      world: ctx.world,
      cell: ctx.cell,
      gx: ctx.gx,
      gy: ctx.gy,
      fields: { [p.field]: { value: p.value, why: p.why, evidence: p.evidence, cited: ctx.evidence.filter((e) => p.evidence.includes(e.id)).map((e) => ({ id: e.id, group: e.group, label: e.label, value: e.value, scope: e.scope })) } },
      savedAt: new Date().toISOString(),
    };
    save(rec);
    setAdopted(new Set(adopted).add(id));
  };

  /** プロバイダを切り替える。会話の形式が違うので履歴は捨てる（記録は残る） */
  const switchProvider = (p: ProviderId) => {
    setProvider(p);
    setProviderState(p);
    const k = getApiKey(p);
    setKey(k);
    setModelState(getModel(p));
    setEditingKey(!k);
    setDraftKey('');
    setHist(emptyHistory(p));
    setLog((l) => (l.length ? [...l, { role: 'info', text: `${PROVIDERS.find((x) => x.id === p)!.label} に切り替えました。会話は新しく始まります。` }] : l));
  };

  async function send(text: string) {
    if (!text.trim() || sending || !key) return;
    setLog((l) => [...l, { role: 'user', text }]);
    setInput('');
    setSending(true);
    try {
      const r = await ask(key, model, ctx, hist, text);
      setHist(r.history);
      setLog((l) => [...l, { role: 'ai', text: r.turn.reply, replyCheck: r.turn.replyCheck ?? checkReply(r.turn.reply), proposals: r.turn.proposals, narrative: r.turn.narrative, history: r.turn.history ?? [] }]);
    } catch (err) {
      const e = err instanceof AiError ? err : null;
      setLog((l) => [...l, { role: 'error', kind: e?.kind ?? 'other', text: e ? e.message : 'エラーが発生しました。もう一度お試しください。' }]);
    } finally {
      setSending(false);
    }
  }

  const keyBox = (
    <div className="space-y-1.5 rounded border border-slate-700 p-2 text-[11px] text-slate-400">
      {provider === 'gemini' ? (
        <>
          <p>
            AI 対話には Gemini API のキーが必要です（利用者のキーを使います）。
            <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer" className="text-sky-400 underline">
              Google AI Studio
            </a>
            で無料のキーを取得できます。キーはこのブラウザにだけ保存され、リクエストはこのブラウザから Gemini API へ直接送られます。
          </p>
          <GeminiDataNote />
        </>
      ) : (
        <p>
          Claude（Anthropic）は<strong className="text-amber-300">有料</strong>です。使った分だけ Anthropic の API キーに課金されます。キーはこのブラウザにだけ保存され、リクエストはこのブラウザから
          Anthropic API へ直接送られます。
        </p>
      )}
      <input
        type="password"
        value={draftKey}
        onChange={(e) => setDraftKey(e.target.value)}
        placeholder={provider === 'gemini' ? 'Gemini API キー' : 'sk-ant-...'}
        autoComplete="off"
        className="w-full rounded bg-slate-950 px-2 py-1 font-mono text-slate-200 outline-none ring-1 ring-slate-700 focus:ring-sky-600"
      />
      <div className="flex gap-2">
        <button
          onClick={() => {
            setApiKey(provider, draftKey.trim());
            setKey(draftKey.trim());
            setDraftKey('');
            setEditingKey(!draftKey.trim());
          }}
          className="rounded bg-sky-700 px-2 py-0.5 text-slate-100 hover:bg-sky-600"
        >
          保存
        </button>
        {key && (
          <button onClick={() => setEditingKey(false)} className="text-slate-400 hover:text-slate-200">
            キャンセル
          </button>
        )}
      </div>
      {!key && <p>キーがなくても、上の環境データと「成り立ち」の説明はそのまま使えます。</p>}
    </div>
  );

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="inline-flex items-center gap-1 text-xs font-semibold text-slate-300">
          <Sparkles className="h-3.5 w-3.5 text-sky-400" />
          AI 対話
        </h3>
        <select
          value={provider}
          onChange={(e) => switchProvider(e.target.value as ProviderId)}
          disabled={sending}
          aria-label="AI のプロバイダ"
          className="rounded bg-slate-950 px-1 py-0.5 text-[11px] text-slate-300 ring-1 ring-slate-700"
        >
          {PROVIDERS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </div>
      {key && !editingKey && (
        <div className="flex items-center justify-end gap-2 text-[11px]">
          <select
            value={model}
            onChange={(e) => {
              setModelState(e.target.value);
              setModel(provider, e.target.value);
            }}
            aria-label="モデル"
            className="rounded bg-slate-950 px-1 py-0.5 text-slate-300 ring-1 ring-slate-700"
          >
            {PROVIDER_MODELS[provider].map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
          <button onClick={() => setEditingKey(true)} className="inline-flex items-center gap-0.5 text-slate-400 hover:text-slate-200" title="API キーの設定">
            <KeyRound className="h-3 w-3" />
            キー
          </button>
          <button
            onClick={() => {
              setApiKey(provider, '');
              setKey('');
              setEditingKey(true);
            }}
            className="text-slate-500 hover:text-rose-300"
            title="保存したキーを削除"
          >
            削除
          </button>
        </div>
      )}
      {editingKey || !key ? keyBox : null}
      {ctx.ocean ? (
        <p className="text-[11px] text-slate-500">海の上です。都市を置くには陸地をクリックしてください。</p>
      ) : (
        <>
          {ctx.year === null && (
            <button onClick={ensureHistory} className="w-full rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800">
              フェーズ 2（歴史）を始めて、支配する国・民族・言語・宗教・交易も AI に渡す
            </button>
          )}
          <div className="space-y-2">
            {log.map((m, k) =>
              m.role === 'user' ? (
                <div key={k} className="ml-6 rounded bg-sky-950/60 px-2 py-1 text-[11px] text-slate-100">
                  {m.text}
                </div>
              ) : m.role === 'error' ? (
                <div key={k} role="alert" className={`rounded px-2 py-1 text-[11px] ${m.kind === 'quota' ? 'bg-amber-950/60 text-amber-200' : 'bg-rose-950/60 text-rose-200'}`}>
                  <span className="font-semibold">{ERROR_TITLE[m.kind ?? 'other']}</span> {m.text}
                </div>
              ) : m.role === 'info' ? (
                <p key={k} className="text-[10px] text-slate-500">
                  {m.text}
                </p>
              ) : (
                <div key={k} className="space-y-1.5 rounded bg-slate-800/70 px-2 py-1.5 text-[11px] text-slate-200">
                  {/* 返答は根拠の照合の対象外: 未検証・創作扱いの枠で出し、計算していない出来事の語は警告する（ループ 8 の P1-2） */}
                  {m.text && (
                    <section className="rounded border border-dashed border-slate-600 px-1.5 py-1">
                      <p className={`text-[10px] ${(m.replyCheck ?? checkReply(m.text)).unmodeled.length ? 'text-rose-300' : 'text-slate-400'}`}>{(m.replyCheck ?? checkReply(m.text)).note}</p>
                      <p className="whitespace-pre-wrap leading-relaxed">{m.text}</p>
                    </section>
                  )}
                  {m.narrative && m.narrative.length > 0 && <NarrativeView items={m.narrative} history={m.history ?? []} />}
                  {m.proposals?.map((p, j) => (
                    <ProposalCard key={j} p={p} ctx={ctx} done={adopted.has(`${k}:${j}`)} onAdopt={() => adopt(p, `${k}:${j}`)} />
                  ))}
                </div>
              ),
            )}
            {sending && <p className="text-[11px] text-slate-500">考えています…</p>}
          </div>
          {key && !editingKey && (
            <>
              {log.length === 0 && (
                <div className="flex flex-wrap gap-1">
                  {['ここに都市を作るなら？', 'この土地の産業と暮らしは？', 'どんな信仰が根付きそう？', '周りの生態系を教えて', ...(ctx.anchor.polity != null ? ['この国の歴史を物語として語って'] : [])].map((q) => (
                    <button key={q} onClick={() => send(q)} disabled={sending} className="rounded-full border border-slate-700 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-800">
                      {q}
                    </button>
                  ))}
                </div>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  send(input);
                }}
                className="flex gap-1"
              >
                <input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="この地点について相談する…"
                  className="min-w-0 flex-1 rounded bg-slate-950 px-2 py-1 text-[11px] text-slate-200 outline-none ring-1 ring-slate-700 focus:ring-sky-600"
                />
                <button type="submit" disabled={sending || !input.trim()} className="rounded bg-sky-700 px-2 text-slate-100 hover:bg-sky-600 disabled:opacity-40" title="送信">
                  <Send className="h-3.5 w-3.5" />
                </button>
              </form>
            </>
          )}
          <ManualEntry ctx={ctx} onSave={save} />
          <p className="text-[10px] text-slate-600">
            グリッド ({ctx.gx}, {ctx.gy}) / {g.W}×{g.H}
          </p>
        </>
      )}
    </div>
  );
}

/** 語りの 1 文の根拠への入口の語（EvidenceChips の「根拠 N 件」と同じ形。引用のない語りは「根拠なし」、注だけなら「注」） */
export function narrativeEntryLabel(x: Pick<CheckedSentence, 'evidence' | 'status' | 'note'>): string {
  if (x.evidence.length > 0) return `根拠 ${x.evidence.length} 件`;
  return x.status === 'story' ? '根拠なし' : '注';
}

/**
 * 物語（年代記の語り直し）: 2 つの層に分けて表示する（ループ 7 の P1-4）。
 *  - 計算済みの歴史: 物語が引用した出来事を、年代記の構造化した記録（年・題・計算値の段）から組み立てる。AI の文は使わない
 *  - AI の創作: AI の文はすべて創作として別の枠に出す（引用の照合が通っても、出来事・因果は計算済みの歴史ではない）
 */
function NarrativeView({ items, history }: { items: CheckedSentence[]; history: EventRecord[] }) {
  const rejected = items.filter((x) => x.status === 'rejected').length;
  const ok = items.filter((x) => x.status === 'ok').length;
  const story = items.filter((x) => x.status === 'story').length;
  return (
    <div className="space-y-1">
      <section className="rounded border border-sky-800/70 bg-sky-950/30 px-2 py-1">
        <p className="text-[10px] font-semibold text-sky-300">計算済みの歴史（年代記の記録から組み立て・{history.length} 件）</p>
        <p className="text-[10px] text-slate-400">{NARRATIVE_HISTORY_NOTE}</p>
        <details className="text-[10px] text-slate-500">
          <summary className="cursor-pointer">検査の範囲</summary>
          <p>{NARRATIVE_HISTORY_DETAIL}</p>
        </details>
        {history.length ? (
          <ol className="mt-0.5 space-y-0.5 text-[11px] text-slate-100">
            {history.map((r) => (
              <li key={r.index}>
                <span className="font-mono text-[10px] text-slate-400">{r.year}年</span>{' '}
                {r.titleProblem ? <span className="text-[10px] text-amber-300">（題は照合できないので出さない: {r.titleProblem}）</span> : r.title}
                <span className="ml-1 text-[9px] text-slate-500">
                  <InfoTip label="記録">
                    <p className="font-mono">根拠 ID ev:{r.index}</p>
                  </InfoTip>
                </span>
                {/* 照合した計算値の段だけ。段の頭の「→」（因果のつながり）は計算した値ではないので外し、個別の記録として並べる */}
                {r.computed.length > 0 && <p className="pl-2 text-[9px] text-slate-500">照合した段（生成の定型文と構造化記録の値の対応を照合。定型文が言う関係・段の間の意味・因果は未検証）</p>}
                {r.computed.length > 0 && (
                  <ul className="pl-2 text-[10px] text-slate-300">
                    {r.computed.map((t, j) => <li key={j}>・{t.replace(/^→\s*/, '')}</li>)}
                  </ul>
                )}
                {/* 次の作業 20 周目: 出来事が指す宗教・農耕の起点の記録から組み立てた主張（連鎖とは別。記録と照合したものだけ計算済みの歴史に載せる） */}
                {(r.origins ?? []).some((o) => o.verified) && (
                  <ul className="pl-2 text-[10px] text-sky-200" data-testid="narrative-origins">
                    {(r.origins ?? []).filter((o) => o.verified).map((o) => <li key={o.id}>・起点の記録（{o.id}）: {o.text}{o.conflict && <span className="block text-amber-300/90">{o.conflict}</span>}</li>)}
                  </ul>
                )}
                {(r.origins ?? []).some((o) => !o.verified) && (
                  <ul className="pl-2 text-[10px] text-slate-400">
                    {(r.origins ?? []).filter((o) => !o.verified).map((o) => <li key={o.id}>{o.grade === 'legacy' ? '起点の記録なし（従来の扱い）' : '起点の主張を照合できない'}: {o.text}{o.grade === 'legacy' ? '' : `（${o.reason}）`}</li>)}
                  </ul>
                )}
                {/* 次の作業 21 周目: 首都の改宗の連鎖の最初の段（記録で書き分けた文）の照合の格付け。段そのものは解釈の欄のまま */}
                {r.chainOrigin && (
                  <div className={`pl-2 text-[10px] ${r.chainOrigin.verified ? 'text-sky-200' : 'text-amber-300/90'}`} data-testid="narrative-chain-origin">
                    連鎖の最初の段（{r.chainOrigin.label}）: {r.chainOrigin.step}{r.chainOrigin.reason ? `（${r.chainOrigin.reason}）` : ''}
                  </div>
                )}
                {(r.unverified.length > 0 || r.interpretive.length > 0) && (
                  <details className="pl-2 text-[10px] text-slate-400">
                    <summary className="cursor-pointer py-0.5 text-slate-400">
                      計算済みの歴史に入れない段（モデル・解釈 {r.interpretive.length}・主張単位で照合できない計算値 {r.unverified.length}。0 でも意味・因果の検証済みではない）
                    </summary>
                    <ul className="pl-1">
                      {r.interpretive.map((x, j) => <li key={`i${j}`} className="text-slate-400">{x.nature === 'model' ? 'モデルの規則' : '解釈'}: {x.text}</li>)}
                      {r.unverified.map((x, j) => <li key={`u${j}`} className="text-amber-300/90">照合できない: {x.text}（{x.reason}）</li>)}
                    </ul>
                  </details>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-[10px] text-slate-500">物語は年代記の出来事を引用していない（計算済みの歴史として示せるものはない）</p>
        )}
      </section>
      <section className="rounded border border-dashed border-amber-700/70 bg-amber-950/20 px-2 py-1">
        <p className="text-[10px] font-semibold text-amber-300">
          AI の創作（自由文・計算済みの歴史ではない。引用を照合 {ok} 文・根拠なし {story} 文{rejected ? `・不採用 ${rejected} 文` : ''}）
        </p>
        <p className="text-[10px] text-amber-200/80">{NARRATIVE_FICTION_NOTE}</p>
        <p className="mt-0.5 italic leading-relaxed">
          {/* 本文は文だけで読ませ、引用の ID・根拠なし・注への入口は文の後ろの小さな「根拠 N 件」（EvidenceChips と同じ形）に置く。
              引用のない語りは「根拠なし」、引用も語りの別もなく注だけの文は「注」を入口にする。不採用だけは読み違えないよう本文に残す */}
          {items.map((x, k) => (
            <span key={k} className={x.status === 'rejected' ? 'text-rose-300 line-through' : 'text-amber-100/90'}>
              {x.text}
              {x.status === 'rejected' && <sup className="ml-0.5 text-[9px] not-italic text-rose-400">不採用</sup>}
              {(x.evidence.length > 0 || x.status === 'story' || x.note) && (
                <span className="ml-1 text-[10px] not-italic text-sky-300">
                  <InfoTip label={narrativeEntryLabel(x)}>
                    <p>{x.status === 'ok' ? `創作の文。引用 ${x.checked.ids} 件と数値 ${x.checked.quantities} 件を照合` : x.status === 'story' ? '創作の文。根拠を引かない語り（根拠なし）' : '不採用'}</p>
                    {x.evidence.length > 0 && <p className="font-mono text-[10px] text-sky-300">引用: {x.evidence.join(', ')}</p>}
                    {x.note && <p className="text-amber-300">注: {x.note}</p>}
                    {x.sources.length > 0 && <p className="text-slate-400">引用した記録（計算値）: {x.sources.join(' / ')}</p>}
                  </InfoTip>
                </span>
              )}{' '}
            </span>
          ))}
        </p>
        <details className="text-[10px] text-slate-400">
          <summary className="cursor-pointer py-1 text-sky-300">文ごとの照合の範囲と、引用した記録</summary>
          <ol className="mt-0.5 list-decimal space-y-0.5 pl-4">
            {items.map((x, k) => (
              <li key={k}>
                <span className={x.status === 'rejected' ? 'text-rose-300' : 'text-slate-300'}>
                  {x.status === 'ok' ? `創作の文。引用 ${x.checked.ids} 件と数値 ${x.checked.quantities} 件を照合` : x.status === 'story' ? '創作の文。根拠を引かない語り' : '不採用'}
                </span>
                {x.note && <span className="text-amber-300"> ・ {x.note}</span>}
                <span className="text-slate-500"> ・ {x.unverified}</span>
                {x.sources.length > 0 && <div className="pl-1 text-slate-400">引用した記録（計算値）: {x.sources.join(' / ')}</div>}
              </li>
            ))}
          </ol>
          <p className="mt-0.5 text-slate-500">{NARRATIVE_SCOPE_NOTE}</p>
        </details>
      </section>
    </div>
  );
}

/** Gemini 無料枠のデータの扱い（Gemini API 追加利用規約、2026-12-15 に確認） */
function GeminiDataNote() {
  return (
    <p className="rounded bg-slate-900/80 px-1.5 py-1 text-[10px] leading-snug text-slate-400">
      注意: 無料枠（課金を有効にしていない Google Cloud プロジェクトのキー）では、送った内容と応答が Google の製品の改善に使われ、人のレビュアーが読むことがあります。個人情報や秘密は入力しないでください。送られるのはこの地点の環境データと相談の文章です。課金を有効にしたプロジェクトのキーは有料扱いになります。欧州経済領域・スイス・英国では扱いが異なります。
      <a href="https://ai.google.dev/gemini-api/terms" target="_blank" rel="noreferrer" className="ml-1 text-sky-400 underline">
        利用規約
      </a>
    </p>
  );
}

function ProposalCard({ p, ctx, done, onAdopt }: { p: CheckedProposal; ctx: PointContext; done: boolean; onAdopt: () => void }) {
  return (
    <div className={`rounded border px-2 py-1 ${p.rejected ? 'border-rose-900/60 opacity-70' : 'border-slate-600'}`}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <span className="text-slate-400">{RECORD_FIELD_LABEL[p.field] ?? p.field}:</span> <span className="font-semibold text-slate-100">{p.value}</span>
        </div>
        {p.rejected ? null : done ? (
          <span className="inline-flex shrink-0 items-center gap-0.5 text-emerald-400">
            <Check className="h-3 w-3" />
            採用済み
          </span>
        ) : (
          <button onClick={onAdopt} className="shrink-0 rounded bg-emerald-800 px-1.5 py-0.5 text-emerald-50 hover:bg-emerald-700">
            採用して保存
          </button>
        )}
      </div>
      <div className="mt-0.5 text-slate-400">
        なぜここで: {p.why}
        <EvidenceChips ids={p.evidence} ctx={ctx} />
      </div>
      {p.rejected && <div className="mt-0.5 text-rose-300">採用できません: {p.rejected}</div>}
      {p.excluded?.length ? <div className="mt-0.5 text-slate-500">項目に関係しないので検査から除いた引用: {p.excluded.join(', ')}</div> : null}
      {!p.rejected && p.affiliation?.status === 'verified' && (
        <div className="mt-0.5 text-emerald-300">
          構造化した所属 {p.affiliation.text.length} 件を照合済み（その年・その対象だけ）: {p.affiliation.text.join(' / ')}
        </div>
      )}
      {!p.rejected && p.affiliation?.status === 'unverified' && (
        <div className="mt-0.5 text-amber-300">
          所属は未照合（自動では保証していない）: {p.affiliation.text.join(' ')}
          {p.affiliation.evidence.length ? <> 所属の根拠: <EvidenceChips ids={p.affiliation.evidence} ctx={ctx} /></> : null}
        </div>
      )}
      {!p.rejected && p.affiliation && (
        <div className="mt-0.5 text-amber-300">
          説明の文の所属・期間は未照合: {p.affiliation.freeText.note}
          {p.affiliation.freeText.unmatched.length > 0 && (
            <ul className="list-disc pl-4">
              {p.affiliation.freeText.unmatched.map((u, k) => <li key={k}>{u}</li>)}
            </ul>
          )}
          {p.affiliation.status === 'verified' && p.affiliation.evidence.length ? <> 所属の根拠: <EvidenceChips ids={p.affiliation.evidence} ctx={ctx} /></> : null}
        </div>
      )}
      {!p.rejected && <div className="mt-0.5 text-[10px] text-slate-500">{CHECK_SCOPE_NOTE}</div>}
    </div>
  );
}

/** キーがなくても記録を残せるように、手入力の欄を用意する */
function ManualEntry({ ctx, onSave }: { ctx: PointContext; onSave: (r: PointRecord) => void }) {
  const [field, setField] = useState<RecordField>('name');
  const [value, setValue] = useState('');
  return (
    <details className="rounded bg-slate-900/60 px-2 py-1.5 text-[11px]">
      <summary className="cursor-pointer text-slate-300">手入力で記録する</summary>
      <div className="mt-1 flex gap-1">
        <select value={field} onChange={(e) => setField(e.target.value as RecordField)} className="rounded bg-slate-950 px-1 text-slate-300 ring-1 ring-slate-700">
          {RECORD_FIELDS.map((f) => (
            <option key={f} value={f}>
              {RECORD_FIELD_LABEL[f]}
            </option>
          ))}
        </select>
        <input value={value} onChange={(e) => setValue(e.target.value)} className="min-w-0 flex-1 rounded bg-slate-950 px-2 py-0.5 text-slate-200 ring-1 ring-slate-700" />
        <button
          disabled={!value.trim()}
          onClick={() => {
            onSave({ world: ctx.world, cell: ctx.cell, gx: ctx.gx, gy: ctx.gy, fields: { [field]: { value: value.trim(), why: '', evidence: [] } }, savedAt: new Date().toISOString() });
            setValue('');
          }}
          className="rounded bg-slate-700 px-2 text-slate-100 hover:bg-slate-600 disabled:opacity-40"
        >
          保存
        </button>
      </div>
    </details>
  );
}

