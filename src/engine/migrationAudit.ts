// 陸の人の移動（次の作業 22 周目）の主張検査。
//
// 移動の説明文（migration.ts migrationText）は記録 History.migrations だけから組み立てる。ここでは
//   (1) 記録そのものを、記録とは別の歴史の状態（地図の隣接・乾燥と水源・農耕の始まり・戦争の出来事・前のターンの記録の持ち主・
//       交易の記録・ターンの凶作の州の一覧）と照合し、
//   (2) 文が記録から作り直した文と完全に一致するか
// を確かめる。記録にない理由の文・言い換えた文・記録と食い違う記録は照合を通らない。
// 照合に使えない値（充足率: 移動の直前のターンの途中の人口と目標人口で、年ごとの記録からは作り直せない）は「記録の値」として
// 主因の規則との内部の整合（比 1.3 倍以上など）だけを確かめ、照合した項目には数えない（checked に入れない）。
import { aridWithoutWater, staticCityScore } from './citySuitability';
import { HISTORY_STEP, snapshotAt, type History } from './history';
import { MIGRATION, attractionOf, migrationText, type MigrationRecord } from './migration';

export interface MigrationRecordAudit {
  /** 食い違い（1 件でもあれば記録どおりとは言えない） */
  problems: string[];
  /** 記録とは別の歴史の状態と照合して通った項目 */
  checked: string[];
  /** 照合できなかった項目（古い写しで記録が足りないなど）。食い違いではない */
  unverifiable: string[];
}

const EPS = 1e-9;

/** 移動の記録 h.migrations[k] を、記録とは別の歴史の状態と照合する */
export function auditMigrationRecord(h: History, k: number): MigrationRecordAudit {
  const problems: string[] = [];
  const checked: string[] = [];
  const unverifiable: string[] = [];
  const r: MigrationRecord | undefined = h.migrations?.[k];
  if (!h.migration || !r) return { problems: [`移動の記録 #${k} がない（移動を計算していない歴史か、範囲の外）`], checked, unverifiable };
  const M = MIGRATION;
  const at = `移動 #${k}（${r.year} 年 province:${r.from} → province:${r.to}）`;
  // ターンの集計の範囲に入っている
  const turn = h.migrationTurns?.find((t) => t.year === r.year);
  if (!turn) problems.push(`${at}: ${r.year} 年のターンの集計がない`);
  else if (!(k >= turn.first && k < turn.first + turn.count)) problems.push(`${at}: ${r.year} 年のターンの集計の範囲（#${turn.first}〜）に入っていない`);
  if (!(Number.isFinite(r.amount) && r.amount >= M.minAmount)) problems.push(`${at}: 量 ${r.amount} が記録の下限 ${M.minAmount} 人未満か有限でない`);
  if (r.year % HISTORY_STEP !== 0) problems.push(`${at}: 年がターンの区切りでない`);
  // 陸の隣接（海路の移動は扱わない）
  const pf = h.map.provinces[r.from], pt = h.map.provinces[r.to];
  if (!pf || !pt) { problems.push(`${at}: 州が地図にない`); return { problems, checked, unverifiable }; }
  if (pf.links.some((l) => l.to === r.to && l.kind !== 'sea')) checked.push('陸の隣接');
  else problems.push(`${at}: 地図で陸の隣接でない（海路だけの隣か、隣でない）`);
  // 移り先は人の住める州（収容力あり・乾燥で水源の根拠のない州でない）
  if (pt.capacity <= 0) problems.push(`${at}: 移り先の収容力が 0`);
  else if (aridWithoutWater(h.world, h.map, r.to)) problems.push(`${at}: 移り先が乾燥気候で水源の根拠のない州（11 周目の是正と同じ条件）`);
  else checked.push('移り先の水と収容力');
  const ay = (i: number) => h.agricultureYear[i];
  const farmingAt = (i: number) => Number.isFinite(ay(i)) && ay(i) <= r.year;
  switch (r.cause) {
    case 'pressure': {
      // 充足率は記録の値（作り直せない）。規則との内部の整合だけ
      if (!(r.fillFrom >= M.pressMinFill - EPS && r.fillFrom >= M.pressRatio * r.fillTo - EPS)) problems.push(`${at}: 人口圧の記録の充足率 ${r.fillFrom} → ${r.fillTo} が規則（出る側 ${M.pressMinFill} 以上・比 ${M.pressRatio} 倍以上）に合わない`);
      // 農耕の開拓地: 移り先の農耕の始まった年（History.agricultureYear）と照合する。開拓地なら必ず sub = frontier（規則で決まる）
      const frontier = farmingAt(r.to) && ay(r.to) >= r.year - M.frontierYears;
      if (r.sub === 'frontier') {
        if (!frontier) problems.push(`${at}: 農耕の開拓地への入植と記録したが、移り先の農耕の始まり（${Number.isFinite(ay(r.to)) ? ay(r.to) : 'なし'}）が ${r.year - M.frontierYears}〜${r.year} 年にない`);
        else if (r.frontierYear !== ay(r.to)) problems.push(`${at}: 記録の農耕の始まり ${r.frontierYear} 年が、歴史の農耕の始まり ${ay(r.to)} 年と違う`);
        else checked.push('農耕の始まり');
      } else if (r.sub !== undefined) problems.push(`${at}: 人口圧の記録に開拓地以外の区分 ${r.sub}`);
      else if (frontier) problems.push(`${at}: 移り先は ${ay(r.to)} 年に農耕が始まった開拓地なのに、開拓地の区分がない`);
      else checked.push('農耕の始まり（開拓地でない）');
      break;
    }
    case 'famine': {
      if (r.sub !== undefined) problems.push(`${at}: 飢饉の記録に区分 ${r.sub}`);
      if (!(r.fillTo < 1 + EPS)) problems.push(`${at}: 飢饉の移り先の充足率 ${r.fillTo} が 1 以上（目標に達していない州へ移る規則）`);
      const fp = turn?.faminePlaces;
      if (!fp) unverifiable.push(`${at}: ターンの凶作の州の一覧がない（古い写し）`);
      else if (!fp.includes(r.from)) problems.push(`${at}: 移った元がこのターンに凶作になった州の一覧にない（記録にない飢饉を主張している）`);
      else if (fp.includes(r.to)) problems.push(`${at}: 移り先もこのターンに凶作になった州`);
      else checked.push('凶作の州の一覧');
      break;
    }
    case 'war': {
      const fy = r.year - HISTORY_STEP;
      const prov = r.sub === 'settle' ? r.to : r.from;
      if (r.sub !== 'refuge' && r.sub !== 'settle') { problems.push(`${at}: 征服・戦乱の記録の区分 ${r.sub} が避難・入植でない`); break; }
      if (r.foughtYear !== fy) problems.push(`${at}: 記録の戦争の年 ${r.foughtYear} が前のターン ${fy} 年でない`);
      const wars = h.events.filter((e) => e.kind === 'war' && e.year === fy && e.outcome?.how === 'war' && e.outcome.gained.includes(prov));
      if (!wars.length) { problems.push(`${at}: ${fy} 年に province:${prov} を奪った戦争の出来事がない（記録にない戦乱を主張している）`); break; }
      checked.push('戦争の出来事');
      const snap = snapshotAt(h, fy);
      if (snap.year !== fy) { unverifiable.push(`${at}: ${fy} 年の記録がなく、持ち主を確かめられない`); break; }
      const winners = new Set(wars.map((e) => e.outcome!.winner));
      if (r.sub === 'refuge') {
        if (!winners.has(snap.owner[r.from])) problems.push(`${at}: ${fy} 年の記録で移った元の持ち主が、奪った国でない`);
        else if (snap.owner[r.to] === snap.owner[r.from]) problems.push(`${at}: 避難の移り先が奪った国の州（${fy} 年の記録）`);
        else checked.push('前のターンの記録の持ち主');
      } else {
        const o = snap.owner[r.to];
        if (!winners.has(o)) problems.push(`${at}: ${fy} 年の記録で移り先の持ち主が、奪った国でない`);
        else if (snap.owner[r.from] !== o) problems.push(`${at}: 入植の移った元が、${fy} 年の記録で奪った国の州でない`);
        else checked.push('前のターンの記録の持ち主');
      }
      break;
    }
    case 'attraction': {
      if (r.sub !== undefined) problems.push(`${at}: 引力の記録に区分 ${r.sub}`);
      if (!farmingAt(r.from)) problems.push(`${at}: 移った元が ${r.year} 年に農耕の州でない`);
      if (!(r.fillTo < 1 + EPS)) problems.push(`${at}: 引力の移り先の充足率 ${r.fillTo} が 1 以上`);
      // 引力 = 0.5 × 都市の静的な適合度 + 0.5 × 交易の通行量（この年より前の最後の交易の記録）を作り直す
      let tr: Float32Array | undefined;
      for (const t of h.trade) if (t.year < r.year) tr = t.traffic;
      const aF = attractionOf(staticCityScore(h, r.from), tr?.[r.from] ?? 0);
      const aT = attractionOf(staticCityScore(h, r.to), tr?.[r.to] ?? 0);
      if (r.attractFrom === undefined || r.attractTo === undefined) problems.push(`${at}: 引力の値の記録がない`);
      else if (Math.abs(aF - r.attractFrom) > EPS || Math.abs(aT - r.attractTo) > EPS) problems.push(`${at}: 記録の引力 ${r.attractFrom} → ${r.attractTo} が、地図と交易の記録から作り直した ${aF} → ${aT} と違う`);
      else if (!(aT - aF >= M.attractGap - EPS)) problems.push(`${at}: 引力の差 ${aT - aF} が規則の ${M.attractGap} 未満`);
      else checked.push('都市の適合度と交易の記録');
      break;
    }
    default:
      problems.push(`${at}: 主因 ${String((r as MigrationRecord).cause)} が規則にない`);
  }
  return { problems, checked, unverifiable };
}

/** 格付け: 記録どおり（照合を通った）/ 照合できない（食い違いはないが確かめられない項目がある）/ 食い違い */
export type MigrationClaimGrade = 'recorded' | 'unverifiable' | 'mismatch';

export interface MigrationClaim { index: number; text: string }

/**
 * 移動の説明文の主張検査: 記録 h.migrations[index] を照合し、文が記録から作り直した文と完全に一致することを確かめる。
 * 移動の記録のない歴史（古い歴史・移動を計算していない歴史）では、移動の理由を主張する文はすべて照合を通らない
 */
export function auditMigrationClaim(h: History, c: MigrationClaim, label: (i: number) => string): { grade: MigrationClaimGrade; problems: string[]; unverifiable: string[] } {
  const r = h.migrations?.[c.index];
  if (!h.migration || !r) return { grade: 'mismatch', problems: ['移動の記録がない歴史・番号で、移動の理由は主張できない'], unverifiable: [] };
  const a = auditMigrationRecord(h, c.index);
  const problems = [...a.problems];
  const expect = migrationText(r, label);
  if (c.text !== expect) problems.push(`文が記録から作り直した文と違う（記録: 「${expect}」）`);
  return { grade: problems.length ? 'mismatch' : a.unverifiable.length ? 'unverifiable' : 'recorded', problems, unverifiable: a.unverifiable };
}

/** 記録から主張を作る（年代記・AI 文脈で使う形。文は記録だけから組み立てる） */
export function migrationClaims(h: History, label: (i: number) => string, pick: (r: MigrationRecord, k: number) => boolean = () => true): MigrationClaim[] {
  const out: MigrationClaim[] = [];
  (h.migrations ?? []).forEach((r, k) => { if (pick(r, k)) out.push({ index: k, text: migrationText(r, label) }); });
  return out;
}

export interface MigrationTurnAudit {
  problems: string[];
  /** 検査したターン数 */
  turns: number;
  /** 全ターンで最大の保存則の差（|直後 − 直前| ÷ 直前） */
  maxRelDiff: number;
  /** 乾燥・水源なしの州への流入の件数（規則では 0） */
  aridInflow: number;
}

/** ターンの集計の検査: 保存則（移動では人口が増減しない）・非負・記録の件数と量の一致・乾燥・水源なしの州への流入がない */
export function auditMigrationTurns(h: History): MigrationTurnAudit {
  const problems: string[] = [];
  let maxRelDiff = 0, aridInflow = 0;
  const recs = h.migrations ?? [];
  const turns = h.migrationTurns ?? [];
  const arid = new Map<number, boolean>();
  const isArid = (i: number) => { let v = arid.get(i); if (v === undefined) { v = aridWithoutWater(h.world, h.map, i); arid.set(i, v); } return v; };
  let next = 0;
  for (const t of turns) {
    if (t.first !== next) problems.push(`${t.year} 年: 記録の始まり #${t.first} が前のターンの続き #${next} でない`);
    next = t.first + t.count;
    const rs = recs.slice(t.first, t.first + t.count);
    if (rs.some((r) => r.year !== t.year)) problems.push(`${t.year} 年: 範囲に別の年の記録がある`);
    const sum = rs.reduce((s, r) => s + r.amount, 0);
    if (Math.abs(sum - t.moved) > 1e-6 * Math.max(1, t.moved)) problems.push(`${t.year} 年: 記録の量の和 ${sum} が集計 ${t.moved} と違う`);
    for (const cause of ['pressure', 'famine', 'war', 'attraction'] as const) {
      const s = rs.filter((r) => r.cause === cause).reduce((a, r) => a + r.amount, 0);
      if (Math.abs(s - t.byCause[cause]) > 1e-6 * Math.max(1, s)) problems.push(`${t.year} 年: 主因 ${cause} の量の和が集計と違う`);
    }
    // 保存則: 人口は Float32 で持つので、丸めの差だけを許す（全州の和の 1e-5 まで）
    const rel = Math.abs(t.popAfter - t.popBefore) / Math.max(1, t.popBefore);
    maxRelDiff = Math.max(maxRelDiff, rel);
    if (rel > 1e-5) problems.push(`${t.year} 年: 移動の前後で人口の和が変わった（${t.popBefore} → ${t.popAfter}）`);
    if (!(t.minAfter >= 0)) problems.push(`${t.year} 年: 移動の後に負の人口の州がある（最小 ${t.minAfter}）`);
    for (const r of rs) if (isArid(r.to)) aridInflow++;
  }
  if (next !== recs.length) problems.push(`記録 ${recs.length} 件のうち、ターンの集計に入っていないものがある（集計の終わり #${next}）`);
  if (aridInflow) problems.push(`乾燥・水源なしの州への移動が ${aridInflow} 件ある`);
  return { problems, turns: turns.length, maxRelDiff, aridInflow };
}

/** 移動の主張検査の範囲の注記（画面・AI 文脈で、照合の意味を言い過ぎないため） */
export const MIGRATION_AUDIT_SCOPE_NOTE =
  '陸の人の移動の文は、移動の記録（州・年・量・主因）だけから組み立て、記録を地図の隣接・乾燥と水源・農耕の始まり・戦争の出来事・前のターンの持ち主・交易の記録・凶作の州の一覧と照合する。' +
  '充足率（移動の直前の人口 ÷ 目標人口）はターンの途中の値で年ごとの記録から作り直せないため、記録の値として規則との整合だけを確かめる。移った人の民族・宗教は計算していない。';
