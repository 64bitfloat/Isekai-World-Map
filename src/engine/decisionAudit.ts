// 選択肢の結果差と再生の監査（Codex ループ 3 の P2-9。歴史の計算には使わない）。
// 分岐点の種類（war・civilwar・secession）ごとに、同じ初期状態・同じ乱数状態（保存した選択の再生でそのカードの所まで進めた状態）から
// 各選択肢を選び、そのターンの直後の出来事・所有者・国の数・記録された選択を比べる。さらに保存 → 読み直し → 再生で同じ結果になるかを確かめる。
import type { World } from '../types/world';
import type { Decision } from './factors';
import { politiesAt, snapshotAt } from './history';
import { HistorySession, parseSave, type Policy, DEFAULT_POLICY } from './historySession';
import type { Phase1Spec } from './continentSpec';

/** すべての分岐点を提示する（確率がほぼ確実なものも） */
export const AUDIT_POLICY: Policy = { ...DEFAULT_POLICY, all: true, certain: 1.01 };

export interface OptionOutcome {
  key: string;
  /** そのターンの、分岐点の後に記録された出来事（年・種類・題） */
  events: string[];
  /** ターンの終わりの州の所有者の要約（チェックサム） */
  owners: number;
  /** ターンの終わりの国の数 */
  polities: number;
  /** 記録された選択（ChoiceRecord.result） */
  recorded: string | null;
  /** 保存 → 読み直し → 再生で、出来事と所有者が同じだったか */
  replayed: boolean;
}

export interface DecisionAuditRow {
  kind: Decision['kind'];
  id: string;
  year: number;
  outcomes: OptionOutcome[];
  /** 結果が同じだった選択肢の組と、その理由 */
  same: { keys: [string, string]; reason: string }[];
}

const sum = (a: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s = (s * 31 + a[i] + 7) % 1_000_000_007; return s; };

/** 分岐点の種類 kind の最初のカードまで進める（ほかのカードは乱数に任せる）。見つからなければ null */
function firstCard(world: World, spec: Phase1Spec, kind: Decision['kind']): HistorySession | null {
  const s = new HistorySession(world, spec, AUDIT_POLICY);
  for (let k = 0; k < 20_000; k++) {
    const r = s.advance({ untilCard: true });
    if (r !== 'card') return null;
    if (s.pending!.kind === kind) return s;
    s.resolve([]);
  }
  return null;
}

/** カードを選んでそのターンを終える。ターン内の後の分岐点は乱数に任せる */
function finishTurn(s: HistorySession, year: number) {
  for (let k = 0; k < 1000; k++) {
    const r = s.advance({ untilYear: year });
    if (r !== 'card') return;
    s.resolve([]);
  }
}

function outcomeOf(s: HistorySession, d: Decision, eventsBefore: number) {
  const h = s.history!;
  const events = h.events.slice(eventsBefore).filter((e) => e.year === d.year).map((e) => `${e.year} ${e.kind} ${e.title}`);
  return { events, owners: sum(snapshotAt(h, d.year).owner), polities: politiesAt(h, d.year).length };
}

/** 結果が同じ選択肢の組の理由（分かっている構造から書く。分からなければ「理由不明」で、テストで 0 件を確かめる） */
function sameReason(kind: Decision['kind'], a: string, b: string): string {
  if (kind === 'war' && a.startsWith('war:') && b.startsWith('war:')) return '同じ開戦で共通因果（主な動機）だけが違う。勝敗の乱数は同じで、講和の目的の倍率が同じ州数になる場合は所有者も同じ';
  return '理由不明';
}

export function auditDecision(world: World, spec: Phase1Spec, kind: Decision['kind']): DecisionAuditRow | null {
  const base = firstCard(world, spec, kind);
  if (!base) return null;
  const d = base.pending!;
  // 同じ初期状態・同じ乱数状態: 保存（カードで止まった状態）から再開すると、同じカードの所まで再生される
  const save = JSON.parse(JSON.stringify(base.save()));
  const eventsBefore = base.history?.events.length ?? 0;
  const outcomes: OptionOutcome[] = [];
  for (const o of d.options) {
    const s = HistorySession.restore(world, parseSave(save)!);
    if (s.pending?.id !== d.id) throw new Error(`同じカード ${d.id} を再現できない`);
    s.resolve([o.key]);
    const rec = s.choices[s.choices.length - 1];
    finishTurn(s, d.year);
    const out = outcomeOf(s, d, eventsBefore);
    // 保存 → 読み直し → 再生
    const again = HistorySession.restore(world, parseSave(JSON.parse(JSON.stringify(s.save())))!);
    const back = outcomeOf(again, d, eventsBefore);
    outcomes.push({ key: o.key, ...out, recorded: rec.result, replayed: JSON.stringify(back) === JSON.stringify(out) });
  }
  const same: DecisionAuditRow['same'] = [];
  for (let i = 0; i < outcomes.length; i++) for (let j = i + 1; j < outcomes.length; j++) {
    const x = outcomes[i], y = outcomes[j];
    if (x.owners === y.owners && x.polities === y.polities && JSON.stringify(x.events) === JSON.stringify(y.events)) same.push({ keys: [x.key, y.key], reason: sameReason(kind, x.key, y.key) });
  }
  return { kind, id: d.id, year: d.year, outcomes, same };
}

export function formatDecisionAudit(rows: DecisionAuditRow[]): string {
  const lines = ['| 分岐 | カード | 選択肢 | 直後の出来事 | 所有者 | 国の数 | 記録 | 再生 |', '|---|---|---|---|---|---|---|---|'];
  for (const r of rows) for (const o of r.outcomes) {
    lines.push(`| ${r.kind} | ${r.id} | ${o.key} | ${o.events.length ? o.events.join(' / ') : '（なし）'} | ${o.owners} | ${o.polities} | ${o.recorded} | ${o.replayed ? '同じ' : '違う'} |`);
  }
  for (const r of rows) for (const s of r.same) lines.push(`- ${r.kind}: ${s.keys.join(' と ')} は結果が同じ（${s.reason}）`);
  return lines.join('\n');
}
