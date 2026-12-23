// 宗教・農耕の起点の主張（次の作業 20 周目）: 19 周目の起点の記録（History.faithOrigins / farmingOrigins）を、年代記の段・AI 文脈の根拠に使う形に組み立てる。
//
// 歴史の計算・乱数・保存の形・出来事の連鎖（chain）には触れない（記録を読んで、構造化した主張と文を作るだけ）。
// 連鎖を書き換えないのは 18 周目の footholdWars.ts と同じ理由: 連鎖は歴史の計算の中で作られ、定型文（claimTemplates）・主張の検査・
// 歴史の要約（historyDigest）の対象なので、段を足すと定型文の再生成と保存された出来事の文の差し替えが要る。起点の主張は連鎖とは別の主張として持つ。
//
// 主張は構造化した値（州・時点・記録の番号・経路の種類・起点の州・年・宗教・国・民族・航路・辿った記録の列）を持ち、文はその値だけから作る（originText）。
// 主張の検査（claimAudit.ts auditOriginClaim）は、主張の値を記録から作り直した値と照合し、文も記録から作り直して一致を確かめる。
// 照合を通った主張だけを計算値（computed）の根拠にする。記録がない歴史（古い写し・記録を落とした写し）は「従来の扱い」（grade = legacy）で、
// どこから来たかを主張しない解釈（inference）の文にする（伝播元があるかのように書かない）。
//
// 起点の有無:
//   宗教: trade（交易路の伝播。起点 = 伝播の元の州）・state（国教の影響。起点 = 持ち主の国の首都）は起点あり。
//         founded / reform（成立・改革派の成立）・adopt（国家の選択による国教化）は起点なし（from = −1）。
//   農耕: spread（隣の州からの伝播）・colony（植民で持ち込まれた。起点 = 航路の港の州）は起点あり。cradle（農耕の起源）は起点なし。
//   none: 記録がある歴史で、その時点までにその州の記録がない（宗教: 初めから祖霊・精霊信仰のまま / 農耕: まだ始まっていない）。
import {
  HISTORY_STEP, NO_RELIGION_NAMES, regionLabelOf, snapshotAt,
  type FaithOriginKind, type FaithOriginRecord, type FarmingOriginKind, type FarmingOriginRecord, type History,
} from './history';
import type { ClaimNature } from './claims';
import { faithLabel } from './faithNames';
import { CAPITAL_CONVERTS_LEGACY_GUESS } from './capitalConvertChain';

export type OriginTopic = 'faith' | 'farming';
/** recorded = 起点の記録から組み立てた / legacy = 記録がない歴史（従来の扱い。起点を主張しない） */
export type OriginGrade = 'recorded' | 'legacy';
export type OriginVia = FaithOriginKind | FarmingOriginKind | 'none';
/** 起点なしの種類（from = −1 でなければならない） */
export const ROOT_VIA: ReadonlySet<OriginVia> = new Set<OriginVia>(['founded', 'reform', 'adopt', 'cradle']);
/** 辿った記録の列の終わり: root = 起点なしの記録に着いた / untraced = 起点の州の前の記録が見つからない / limit = 段の上限 */
export type TraceEnd = 'root' | 'untraced' | 'limit' | 'none';
/** 起点を辿る段の上限（農耕の伝播は起源から数十段になる） */
export const TRACE_LIMIT = 80;

export interface OriginClaim {
  topic: OriginTopic;
  grade: OriginGrade;
  /**
   * 主張の範囲: state = その州のその時点（asOf）の宗教・農耕を決めた記録 / event = 出来事（event の番号）が指す記録。
   * どちらも検査は記録から作り直して照合する
   */
  scope: 'state' | 'event';
  event?: number;
  province: number;
  /** 時点（HISTORY_STEP の倍数）。この年のターンの終わりの状態の起点 */
  asOf: number;
  /** 記録の番号（faithOrigins / farmingOrigins の添字）。none・legacy は −1 */
  record: number;
  /** 根拠 ID: fo:<番号>（宗教）・fa:<番号>（農耕）。none は fo:none / fa:none、legacy は legacy:fo / legacy:fa（後ろに @州@年） */
  id: string;
  via: OriginVia;
  /** 書き換えの年（none・legacy は null） */
  year: number | null;
  /** 起点の州（−1 = 起点なし） */
  from: number;
  religion?: number;
  fromReligion?: number;
  polity?: number;
  culture?: number;
  route?: number;
  /** 辿った記録の番号の列（先頭が record）と終わり方。最後の記録が起点なしなら root */
  trace: number[];
  traceEnd: TraceEnd;
  /** 生成時の性質（recorded は検査前の computed、legacy は inference）。根拠にする時の性質は検査の結果で決める */
  nature: ClaimNature;
  text: string;
}

/** 州の呼び名（主張の文で共通。生成と検査で同じ） */
export const provinceText = (h: Pick<History, 'world' | 'map'>, p: number): string =>
  p >= 0 && p < h.map.provinces.length ? `州 #${p}（${regionLabelOf(h, p)}）` : `州 #${p}`;
const religionText = (h: History, r: number | undefined, year: number) => (r === undefined ? '?' : faithLabel(h, r, year));
const polityText = (h: History, id: number | undefined) => (id === undefined || id < 0 ? '?' : h.polities[id]?.name ?? `国 #${id}`);
const cultureText = (h: History, c: number | undefined) => (c === undefined || c < 0 ? '民族の記録なし' : h.cultures[c]?.name ?? `民族 #${c}`);
const asOfOf = (year: number) => Math.floor(year / HISTORY_STEP) * HISTORY_STEP;

// ------------------------------------------------------------------ 記録の索引（州 → 記録の番号の列。記録の一覧の object ごとにキャッシュ）
const provIndex = new WeakMap<readonly unknown[], Map<number, number[]>>();
function byProvince(recs: readonly { province: number }[]): Map<number, number[]> {
  let m = provIndex.get(recs);
  if (!m) {
    m = new Map();
    recs.forEach((r, k) => { const a = m!.get(r.province); if (a) a.push(k); else m!.set(r.province, [k]); });
    provIndex.set(recs, m);
  }
  return m;
}
/** 州 p の記録のうち、条件を満たす最後の記録の番号（なければ −1） */
function lastWhere<T extends { province: number }>(recs: readonly T[], p: number, ok: (r: T, k: number) => boolean): number {
  const list = byProvince(recs).get(p);
  if (!list) return -1;
  for (let m = list.length - 1; m >= 0; m--) if (ok(recs[list[m]], list[m])) return list[m];
  return -1;
}
/** その州のその時点（asOf のターンの終わり）の宗教を決めた記録の番号（なければ −1） */
export function faithRecordAt(recs: readonly FaithOriginRecord[], p: number, asOf: number): number {
  return lastWhere(recs, p, (r) => r.year <= asOf);
}
/** その州のその時点までに農耕を始めた記録の番号（なければ −1） */
export function farmingRecordAt(recs: readonly FarmingOriginRecord[], p: number, asOf: number): number {
  return lastWhere(recs, p, (r) => r.year <= asOf);
}

/**
 * 宗教の記録を起点へ辿る。書き換えの時点の起点の州の宗教を決めた記録へ移る:
 *   trade: 伝播の元の州のそのターンの初めの宗教（成立はターンの初めの写しより前）= 前のターンまでの記録か、同じ年の成立・改革派の記録
 *   state: 首都の州のその時点の宗教 = 記録の一覧でこの記録より前の、首都の州の最後の記録
 *   founded / reform / adopt: 起点なし（root）
 */
export function traceFaith(recs: readonly FaithOriginRecord[], start: number): { trace: number[]; end: TraceEnd } {
  const trace = [start];
  let k = start;
  while (trace.length <= TRACE_LIMIT) {
    const r = recs[k];
    if (ROOT_VIA.has(r.kind)) return { trace, end: 'root' };
    const prev = r.kind === 'trade'
      ? lastWhere(recs, r.from, (x, j) => j < k && (x.year < r.year || (x.year === r.year && (x.kind === 'founded' || x.kind === 'reform'))))
      : lastWhere(recs, r.from, (_x, j) => j < k);
    if (prev < 0 || recs[prev].religion !== r.religion) return { trace, end: 'untraced' };
    trace.push(prev);
    k = prev;
  }
  return { trace: trace.slice(0, TRACE_LIMIT), end: 'limit' };
}
/** 農耕の記録を起点へ辿る（農耕は州ごとに 1 件なので、起点の州の記録へ移る。cradle で終わる） */
export function traceFarming(recs: readonly FarmingOriginRecord[], start: number): { trace: number[]; end: TraceEnd } {
  const trace = [start];
  let k = start;
  while (trace.length <= TRACE_LIMIT) {
    const r = recs[k];
    if (ROOT_VIA.has(r.kind)) return { trace, end: 'root' };
    const prev = lastWhere(recs, r.from, (x) => x.year <= r.year);
    if (prev < 0 || prev === k) return { trace, end: 'untraced' };
    trace.push(prev);
    k = prev;
  }
  return { trace: trace.slice(0, TRACE_LIMIT), end: 'limit' };
}

// ------------------------------------------------------------------ 文（構造化した値だけから作る。生成と検査で共通）
const VIA_NAME: Record<OriginVia, string> = {
  trade: '交易路の伝播', state: '国教の影響', founded: '宗教の成立', reform: '改革派の成立', adopt: '国家の選択による国教化',
  spread: '隣の州からの伝播', colony: '植民', cradle: '農耕の起源', none: '記録なし',
};
export const originViaName = (v: OriginVia) => VIA_NAME[v];

function traceText(h: History, c: Pick<OriginClaim, 'topic' | 'trace' | 'traceEnd'>): string {
  if (c.trace.length <= 1) return '';
  const recs: readonly { province: number; year: number; kind: string }[] = c.topic === 'faith' ? h.faithOrigins ?? [] : h.farmingOrigins ?? [];
  const last = recs[c.trace[c.trace.length - 1]];
  if (!last) return '';
  const hops = c.trace.length - 1;
  if (c.traceEnd === 'root') return `。記録を ${hops} 段さかのぼると、${last.year}年の${provinceText(h, last.province)}の${VIA_NAME[last.kind as OriginVia]}に着く`;
  if (c.traceEnd === 'limit') return `。記録を ${hops} 段さかのぼった先（${last.year}年の${provinceText(h, last.province)}）より前は辿っていない（段の上限）`;
  return `。記録を ${hops} 段さかのぼった先（${last.year}年の${provinceText(h, last.province)}）より前は記録で辿れない`;
}

/**
 * 同じターンの中で首都の宗教が一度変わって戻る形（次の作業 23 周目、監査 C58・C63 の実形）。宗教の段は
 * 交易路の伝播 → 国教の影響 → 国家の選択（adopt）の順なので、交易路の伝播で首都が新しい宗教に変わると、そのターンの国教の影響は
 * その新しい宗教を広め、続く国家の選択が首都を領内の多数派（= ターンの初めの宗教）に戻すことがある。ターンの終わりの首都の宗教は
 * 前のターンと同じなので、国教化の出来事（前のターンの終わりからの国教の変化に対して出す）は出ない。記録の並び（書き換えの順）だけから決める。
 */
export interface FaithSameTurn {
  /** adopt の記録: 同じターンの先の書き換えで変わっていた宗教をターンの初めの宗教に戻した。先の書き換えのうち最初の記録の番号 */
  restoredFrom?: number;
  /** state の記録: 起点の首都の宗教がこの後の同じターンの書き換えで変わった。その最後の記録の番号 */
  capitalLater?: number;
}
export function faithSameTurn(recs: readonly FaithOriginRecord[], k: number): FaithSameTurn {
  const r = recs[k];
  if (!r) return {};
  if (r.kind === 'adopt') {
    let first = -1;
    for (let m = k - 1; m >= 0 && recs[m].year === r.year; m--) if (recs[m].province === r.province) first = m;
    return first >= 0 && recs[first].fromReligion === r.religion ? { restoredFrom: first } : {};
  }
  if (r.kind === 'state' && r.from >= 0) {
    let last = -1;
    for (let m = k + 1; m < recs.length && recs[m].year === r.year; m++) if (recs[m].province === r.from) last = m;
    return last >= 0 && recs[last].religion !== r.religion ? { capitalLater: last } : {};
  }
  return {};
}
/** 記録 k の時点（書き換えの直前）の州 p の宗教: その年の先の記録（成立・改革派の記録を含む）の最後、なければ前のターンの終わりの宗教 */
export function faithBeforeRecord(h: History, k: number, p: number): number {
  const recs = h.faithOrigins ?? [];
  const r = recs[k];
  if (!r) return -1;
  for (let m = k - 1; m >= 0 && recs[m].year === r.year; m--) if (recs[m].province === p) return recs[m].religion;
  return r.year - HISTORY_STEP >= (h.snapshots[0]?.year ?? Infinity) ? snapshotAt(h, r.year - HISTORY_STEP).religion[p] : -1;
}

/** 主張の文（構造化した値から作る） */
export function originText(h: History, c: Omit<OriginClaim, 'text' | 'nature' | 'id'>): string {
  const P = provinceText(h, c.province);
  if (c.grade === 'legacy') {
    return c.topic === 'faith'
      ? `${P}の宗教の伝播の元の州は、起点の記録がない歴史（古い写し）のため記録で確かめられない（従来の扱い: 地図の矢印は候補選びによる推測で、起点を主張しない）`
      : `${P}の農耕の伝播の元の州は、起点の記録がない歴史（古い写し）のため記録で確かめられない（従来の扱い: 地図の矢印は候補選びによる推測で、起点を主張しない）`;
  }
  if (c.via === 'none') {
    return c.topic === 'faith'
      ? `${P}は${c.asOf}年まで記録の初めから${NO_RELIGION_NAMES[0]}のままで、宗教の書き換えの記録はない（どこからも伝わっていない）`
      : `${P}では${c.asOf}年までに農耕が始まっていない（農耕の起点の記録はない）`;
  }
  const F = provinceText(h, c.from);
  const tail = traceText(h, c);
  if (c.topic === 'faith') {
    const at = c.year ?? c.asOf, rel = religionText(h, c.religion, at), before = religionText(h, c.fromReligion, at);
    const recs = h.faithOrigins ?? [];
    const st = c.record >= 0 ? faithSameTurn(recs, c.record) : {};
    switch (c.via) {
      case 'trade': return `${P}の宗教は${c.year}年に${F}から交易路の伝播で${rel}に変わった（直前は${before}）${tail}`;
      case 'state': {
        // 次の作業 23 周目: 首都の宗教が同じターンの後の書き換えで変わった場合は、広めたのがその時点の首都の宗教だったことを書く
        const later = st.capitalLater !== undefined ? recs[st.capitalLater] : null;
        const note = later ? `。首都の${F}の宗教はこの後、同じ ${c.year} 年のターンの${VIA_NAME[later.kind]}で${religionText(h, later.religion, at)}に変わった（${rel}は書き換えの時点の首都の宗教）` : '';
        return `${P}の宗教は${c.year}年に${polityText(h, c.polity)}の国教の影響で${rel}に変わった（起点は首都の${F}。直前は${before}${note}）${tail}`;
      }
      case 'founded': return `${P}で${c.year}年に${rel}が成立した（起点なし: ほかの州からの伝播ではない。直前は${before}）`;
      case 'reform': return `${P}で${c.year}年に${rel}が改革派として成立した（起点なし: ほかの州からの伝播ではない。直前は${before}）`;
      case 'adopt': {
        // 次の作業 23 周目: 同じターンの先の書き換えで変わっていた首都を、ターンの初めの宗教に戻した形（国教化の出来事は出ない）
        const first = st.restoredFrom !== undefined ? recs[st.restoredFrom] : null;
        if (first) return `${c.year}年に${polityText(h, c.polity)}が国家の選択で、同じターンの先の書き換え（${VIA_NAME[first.kind]}）で${before}に変わっていた首都の${P}の宗教を、領内の多数派の${rel}に戻した（起点なし: 領内の多数派の信仰に合わせた選択で、特定の州からの伝播ではない。首都の宗教はターンの初めと同じになったので、国教化の出来事はない）`;
        return `${c.year}年に${polityText(h, c.polity)}が国家の選択で国教を改め、首都の${P}の宗教が${rel}に変わった（起点なし: 領内の多数派の信仰に合わせた選択で、特定の州からの伝播ではない。直前は${before}）`;
      }
    }
  } else {
    switch (c.via) {
      case 'spread': return `${P}の農耕は${c.year}年に${F}から伝わった（民族は${cultureText(h, c.culture)}）${tail}`;
      case 'colony': return `${P}の農耕は${c.year}年に植民で持ち込まれた（外洋の航路 #${c.route}、起点は港の${F}。民族は${cultureText(h, c.culture)}）${tail}`;
      case 'cradle': return `${P}は${c.year}年に農耕が始まった起源の州（起点なし: ほかの州からの伝播ではない）`;
    }
  }
  return `${P}: 起点の種類 ${c.via} の文はない`;
}

// ------------------------------------------------------------------ 組み立て
function finish(h: History, c: Omit<OriginClaim, 'text' | 'nature' | 'id'>): OriginClaim {
  const pre = c.topic === 'faith' ? 'fo' : 'fa';
  const id = c.grade === 'legacy' ? `legacy:${pre}@${c.province}@${c.asOf}` : c.via === 'none' ? `${pre}:none@${c.province}@${c.asOf}` : `${pre}:${c.record}`;
  return { ...c, id, nature: c.grade === 'legacy' ? 'inference' : 'computed', text: originText(h, c) };
}
const legacy = (h: History, topic: OriginTopic, province: number, asOf: number, scope: 'state' | 'event', event?: number): OriginClaim =>
  finish(h, { topic, grade: 'legacy', scope, ...(event !== undefined ? { event } : {}), province, asOf, record: -1, via: 'none', year: null, from: -1, trace: [], traceEnd: 'none' });

/** 宗教の記録 k から主張を作る */
export function faithClaimOf(h: History, k: number, province: number, asOf: number, scope: 'state' | 'event' = 'state', event?: number): OriginClaim {
  const recs = h.faithOrigins!;
  const r = recs[k];
  const t = traceFaith(recs, k);
  return finish(h, {
    topic: 'faith', grade: 'recorded', scope, ...(event !== undefined ? { event } : {}), province, asOf, record: k, via: r.kind, year: r.year, from: r.from,
    religion: r.religion, fromReligion: r.fromReligion, ...(r.polity !== undefined ? { polity: r.polity } : {}), trace: t.trace, traceEnd: t.end,
  });
}
/** 農耕の記録 k から主張を作る */
export function farmingClaimOf(h: History, k: number, province: number, asOf: number, scope: 'state' | 'event' = 'state', event?: number): OriginClaim {
  const recs = h.farmingOrigins!;
  const r = recs[k];
  const t = traceFarming(recs, k);
  return finish(h, {
    topic: 'farming', grade: 'recorded', scope, ...(event !== undefined ? { event } : {}), province, asOf, record: k, via: r.kind, year: r.year, from: r.from,
    culture: r.culture, ...(r.route !== undefined ? { route: r.route } : {}), trace: t.trace, traceEnd: t.end,
  });
}

/** その州のその時点の宗教の起点の主張（記録がなければ従来の扱い） */
export function faithOriginClaim(h: History, province: number, year: number): OriginClaim {
  const asOf = asOfOf(year);
  if (!h.faithOrigins) return legacy(h, 'faith', province, asOf, 'state');
  const k = faithRecordAt(h.faithOrigins, province, asOf);
  if (k < 0) return finish(h, { topic: 'faith', grade: 'recorded', scope: 'state', province, asOf, record: -1, via: 'none', year: null, from: -1, religion: -1, trace: [], traceEnd: 'none' });
  return faithClaimOf(h, k, province, asOf);
}
/** その州のその時点の農耕の起点の主張（記録がなければ従来の扱い） */
export function farmingOriginClaim(h: History, province: number, year: number): OriginClaim {
  const asOf = asOfOf(year);
  if (!h.farmingOrigins) return legacy(h, 'farming', province, asOf, 'state');
  const k = farmingRecordAt(h.farmingOrigins, province, asOf);
  if (k < 0) return finish(h, { topic: 'farming', grade: 'recorded', scope: 'state', province, asOf, record: -1, via: 'none', year: null, from: -1, trace: [], traceEnd: 'none' });
  return farmingClaimOf(h, k, province, asOf);
}

/**
 * 出来事が指す起点の記録（出来事の種類と構造化記録から決まるものだけ）:
 *   religion（成立・改革派。聖戦の教義 militant は除く）: 成立の州・年・宗教の founded / reform の記録
 *   convert（stateFaith = 国家の選択による国教化）: 首都の州・年・国の adopt の記録
 *   convert（capitalConverts = 首都の改宗）: 首都の州のその年の最後の記録（首都の宗教を決めた書き換え）
 *   agriculture（農耕の起源）: 起源の州の cradle の記録
 * 記録で見つからない出来事は主張を作らない（数は検査側で数える）。記録がない歴史は従来の扱い
 */
export function eventOriginClaims(h: History, index: number): OriginClaim[] {
  const e = h.events[index];
  if (!e) return [];
  const topic: OriginTopic | null = e.kind === 'agriculture' ? 'farming'
    : (e.kind === 'religion' && e.about?.variant !== 'militant') || e.kind === 'convert' ? 'faith' : null;
  if (!topic) return [];
  const asOf = asOfOf(e.year);
  if (topic === 'farming') {
    if (!h.farmingOrigins) return [legacy(h, 'farming', e.province, asOf, 'event', index)];
    const k = eventFarmingRecord(h, index);
    return k < 0 ? [] : [farmingClaimOf(h, k, e.province, asOf, 'event', index)];
  }
  if (!h.faithOrigins) return [legacy(h, 'faith', e.province, asOf, 'event', index)];
  const k = eventFaithRecord(h, index);
  return k < 0 ? [] : [faithClaimOf(h, k, e.province, asOf, 'event', index)];
}
/** 出来事が指す宗教の記録の番号（なければ −1。検査も同じ規則で作り直す） */
export function eventFaithRecord(h: History, index: number): number {
  const e = h.events[index];
  const recs = h.faithOrigins;
  if (!recs || !e) return -1;
  const rel = e.about?.religion;
  if (e.kind === 'religion') return lastWhere(recs, e.province, (r) => r.year === e.year && r.religion === rel && (r.kind === 'founded' || r.kind === 'reform'));
  if (e.kind === 'convert' && e.about?.variant === 'stateFaith') return lastWhere(recs, e.province, (r) => r.year === e.year && r.kind === 'adopt' && r.religion === rel && r.polity === e.polities[0]);
  if (e.kind === 'convert' && e.about?.variant === 'capitalConverts') {
    const k = faithRecordAt(recs, e.province, e.year);
    return k >= 0 && recs[k].year === e.year && recs[k].religion === rel ? k : -1;
  }
  return -1;
}
/** 出来事が指す農耕の記録の番号（なければ −1） */
export function eventFarmingRecord(h: History, index: number): number {
  const e = h.events[index];
  const recs = h.farmingOrigins;
  if (!recs || !e || e.kind !== 'agriculture') return -1;
  return lastWhere(recs, e.province, (r) => r.year === e.year && r.kind === 'cradle');
}

/** 記録の一覧の時点の状態の確認に使う: その時点の州の宗教（スナップショット） */
export const religionAt = (h: History, p: number, asOf: number) => snapshotAt(h, asOf).religion[p];

/**
 * 連鎖の推測の文と起点の記録の食い違い（次の作業 20 周目の測定で見つかったもの）: 首都の改宗（capitalConverts）の連鎖は
 * 「交易路・隣の州から首都に広まる」と書く（歴史の計算の中で記録の前に作る文で、起点を見ていない推測。性質は解釈）。
 * 記録の経路が交易路でない（宗教が首都で成立した・改革派が首都で成立した・国教の影響）出来事では、この文は記録と食い違う。
 * 20 周目は連鎖を変えずにこの注記を添えた。21 周目から連鎖の最初の段を記録で書き分ける（capitalConvertChain.ts）ので、新しく計算した歴史では
 * 推測の文は出ず、この注記も出ない。従来の推測の文が残る歴史（21 周目より前の版で作った出来事を、記録のある歴史に持ち込んだもの）でだけ注記を添える。
 * 記録がない歴史・交易路の記録なら null（書き分けた段の照合は claimAudit.ts auditCapitalConvertChain）
 */
export const CAPITAL_CONVERTS_CHAIN_GUESS = CAPITAL_CONVERTS_LEGACY_GUESS;
export function chainConflict(h: History, index: number, c: OriginClaim): string | null {
  const e = h.events[index];
  if (!e || c.grade !== 'recorded' || e.kind !== 'convert' || e.about?.variant !== 'capitalConverts' || c.via === 'trade' || c.via === 'none') return null;
  if (!e.chain.some((t) => t.includes(CAPITAL_CONVERTS_CHAIN_GUESS))) return null;
  return `連鎖の段「${CAPITAL_CONVERTS_CHAIN_GUESS}」は起点を見ずに書いた推測の文で、起点の記録（${VIA_NAME[c.via]}${c.from >= 0 ? `・起点は${provinceText(h, c.from)}` : '・起点なし'}）と食い違う。起点は記録のほうが正しい`;
}
