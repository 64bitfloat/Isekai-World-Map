// 歴史の要約ハッシュ（ループ 8 の P2-6）: 保存 → 再生や、版の違うエンジンの間で、歴史が一致するかを比べる。
// 監査（loopR8Audit）・テスト・版間比較のスクリプト（scripts/audit-version-compare.sh）で共通に使う。
// 歴史エンジンの型だけに依存し、版 13 以降のどの版の作業ツリーにも写して実行できるようにする（ほかのモジュールを import しない）。
import { createHash } from 'node:crypto';
import type { History } from './history';

const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);

/** 配列を JSON にできる形へ（型付き配列は普通の配列に） */
const plain = (x: ArrayLike<number>) => Array.from(x);

/** 計算値の比較に使う項目（ID・対象・時点・記録年・値・条件・成否・一覧・分岐の明示） */
const factKey = (f: { id?: string; target?: string; year?: number; recordedYear?: number; label: string; value: number; test?: string; met?: boolean; members?: string[]; infinite?: 1 | -1; branchUnused?: true; threshold?: number }) =>
  [f.id ?? '', f.target ?? '', f.year ?? '', f.recordedYear ?? '', f.label, Number.isFinite(f.value) ? f.value : `inf${f.infinite ?? ''}`, f.test ?? '', f.met ?? '', (f.members ?? []).join('.'), f.branchUnused ? 'u' : '', f.threshold ?? ''].join('|');

export interface HistoryDigest {
  events: number;
  /** 出来事（年・種類・国・州・題） */
  eventHead: string;
  /** 段の文と型・依存・数量の根拠 */
  claims: string;
  /** 計算値（facts・evidence）の ID・対象・時点・値・成否・一覧 */
  facts: string;
  /** 役割（roles）・勝敗（success）・移転（outcome）・分立（split）・独立の分岐（secession）・選択（decision） */
  roles: string;
  /** 全記録のすべての項目（州の所有者・人口・文化・宗教・魔石・国の首都・富など） */
  snapshots: string;
  /** 国・宗教・民族の一覧（成立・滅亡・親・政体） */
  entities: string;
}

export function historyDigest(h: History): HistoryDigest {
  const ev = h.events;
  return {
    events: ev.length,
    eventHead: hash(ev.map((e) => `${e.year}:${e.kind}:${e.polities.join('.')}:${e.province}:${e.title}`).join('\n')),
    claims: hash(ev.map((e) => JSON.stringify([e.chain, (e.claims ?? []).map((c) => [c.nature, c.subject, c.text, c.deps ?? [], (c.quantities ?? []).map((q) => [q.factId, q.meaning, q.unit, q.target, q.year, q.role, q.display, q.at])])])).join('\n')),
    facts: hash(ev.map((e) => [...(e.facts ?? []).map(factKey), ...(e.evidence ?? []).flatMap((m) => [`${m.kind}:${m.weight}`, ...m.facts.map(factKey)])].join(';')).join('\n')),
    roles: hash(ev.map((e) => JSON.stringify([e.roles ?? null, e.success ?? null, e.outcome ?? null, e.split ?? null, e.secession ?? null, e.decision ?? null, e.motives ?? null])).join('\n')),
    snapshots: hash(h.snapshots.map((s) => JSON.stringify({
      year: s.year, owner: plain(s.owner), capital: plain(s.capital), wealth: plain(s.wealth), tradeWealth: plain(s.tradeWealth), magiWealth: plain(s.magiWealth),
      crystalUse: plain(s.crystalUse), crystalMilUse: plain(s.crystalMilUse), crystalMilShare: plain(s.crystalMilShare), crystalReserve: plain(s.crystalReserve), crystalMined: plain(s.crystalMined),
      crystalLedger: s.crystalLedger, magi: plain(s.magi), population: plain(s.population), culture: plain(s.culture), religion: plain(s.religion), crystalStock: plain(s.crystalStock),
    })).join('\n')),
    entities: hash(JSON.stringify([
      h.polities.map((p) => [p.id, p.name, p.kind, p.founded, p.fell, p.parent, p.originProvince, p.basis ?? null]),
      h.religions.map((r) => [r.id, r.name, r.kind, r.founded, r.origin, r.parent ?? null, r.militant ?? null]),
      h.cultures.map((c) => [c.id, c.name, c.family, c.parent, c.founded, c.origin, c.model ?? null]),
    ])),
  };
}

/** 選択の記録の全項目（id・モード・結果・選択肢・確率・理由など）のハッシュ */
export function choicesDigest(choices: readonly unknown[]): string {
  return hash(JSON.stringify(choices));
}

/** 2 つの要約の違う項目 */
export function digestDiff(a: HistoryDigest, b: HistoryDigest): string[] {
  return (Object.keys(a) as (keyof HistoryDigest)[]).filter((k) => a[k] !== b[k]);
}
