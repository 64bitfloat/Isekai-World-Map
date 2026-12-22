// 次の作業 27 周目（docs/fix-report.md 次の作業 27 周目）: 識字と記録（文字記録の始まり）の読み取り関数。表示・試験・監査が同じ関数を使う。
// 歴史の計算・乱数・保存には使わない（記録 Snapshot・交易網 h.trade・民族 h.cultures から読むだけ）。条件の係数・閾値はすべて仮置き。
// 26 周目の都市化率（推定値）は判定に使わない（推定値を判定に重ねない。表示で妥当さを見てから）。
//
// 文化（民族）c の「文字記録の始まり」の年（記録の年ごと = 10 年ごと、年の順に一度だけ決める）:
//   発明（invent）: その年に次の 3 つをすべて満たす最初の年
//     (1) 国家の下の人口の割合 = Σ(c の州のうち持ち主のある州の人口) / Σ(c の州の人口) > LIT_STATE_SHARE（過半。ちょうど 0.5 は過半でない）
//     (2) (1) が途切れずに続いた年数（続いた最初の記録の年からの年数）≥ LIT_YEARS
//     (3) c の州の交易の通行量の最大 ≥ LIT_TRAFFIC、または c の州にある首都の州の人口の最大 ≥ LIT_CAPITAL_POP（首都への集中）
//   借用（rule / trade / split）: 発明の条件を満たす前に、それより前の年に文字記録を持った文化 d と次のどれかで接した最初の年
//     rule  = 支配: c の州の持ち主の国の首都の州が d の州（支配される側）、または c の州を首都とする国の領内に d の州がある（支配する側）。d ≠ c
//     trade = 交易路: その年の交易網（tradeAt）の区間（交易量 ≥ LIT_CONTACT_FLOW）の両端が c の州と d の州
//     split = 分化: c がその年に d から分化して成立した（Culture.parent = d・Culture.founded = その年）
//   同じ年に発明と借用の両方を満たせば発明。借用の起点が複数あれば split → rule → trade の順、同じ種類の中は起点の文化の始まりが早い順・州の番号の順。
//   一度持った文字記録は失わない（衰退・断絶はモデルにない）。狩猟採集民（文化 −1）は持たない。
import { snapshotAt, tradeAt, type History } from './history';

/** 国家の下の人口の割合の閾値（これを超えれば過半）。仮置き */
export const LIT_STATE_SHARE = 0.5;
/** 過半が続く年数（発明の条件）。仮置き */
export const LIT_YEARS = 200;
/** 交易の通行量（その年の世界最大 = 1 の相対値）の閾値。相対値なので「その時代の世界の主要な交易の要衝」を指す。仮置き */
export const LIT_TRAFFIC = 0.9;
/** 首都の州の人口の閾値 [人]。仮置き */
export const LIT_CAPITAL_POP = 1_500_000;
/** 交易路で接したとみなす区間の交易量の下限（世界最大の区間 = 1。交易網に載る区間は 0.07 超）。仮置き */
export const LIT_CONTACT_FLOW = 0.07;

export type RecordOriginKind = 'invent' | 'rule' | 'trade' | 'split';
export const RECORD_ORIGIN_LABEL: Record<RecordOriginKind, string> = {
  invent: '発明', rule: '支配で接して借用', trade: '交易路で接して借用', split: '分化の時に元の民族から引き継ぎ',
};

/** 発明の条件の各段の値（その年の記録から） */
export interface LiteracyStage {
  culture: number;
  year: number;
  /** 文化の州の人口の和・そのうち持ち主のある州の人口の和 */
  population: number;
  statePopulation: number;
  stateShare: number;
  /** 過半が途切れずに続いた最初の記録の年（過半でなければ null）と、そこからの年数 */
  runStart: number | null;
  runYears: number;
  /** 文化の州の交易の通行量の最大と、その州 */
  traffic: number;
  trafficProvince: number;
  /** 文化の州にある首都の州の人口の最大と、その州・その国（なければ 0・−1・−1） */
  capitalPop: number;
  capitalProvince: number;
  capitalPolity: number;
  /** 各段を満たすか */
  majority: boolean;
  longEnough: boolean;
  complex: boolean;
}

export interface RecordOrigin {
  culture: number;
  /** 文字記録の始まりの年 */
  year: number;
  kind: RecordOriginKind;
  /** 借用の起点の文化と、その文化の始まりの年（発明は −1・NaN） */
  fromCulture: number;
  fromStart: number;
  /** 借用の起点の州（d の州。rule: 支配される側なら国の首都の州、支配する側なら領内の d の州。trade: 区間の d 側の州。split・invent: −1）と受けた側の c の州（split・invent: −1） */
  fromProvince: number;
  toProvince: number;
  /** rule: 支配した国 */
  polity: number;
  /** trade: 区間の交易量 */
  flow: number;
  /** rule: c が支配される側（ruled）か支配する側（ruler）か。ほかは null */
  side: 'ruled' | 'ruler' | null;
  /** その年の発明の条件の段（発明はすべて満たす。借用は満たさない段がある） */
  stage: LiteracyStage;
}

export interface LiteracyResult {
  /** 文化 → 文字記録の始まり（持たなければ null） */
  origins: (RecordOrigin | null)[];
}

export interface LiteracyParams { stateShare: number; years: number; traffic: number; capitalPop: number; contactFlow: number }
export const LIT_PARAMS: LiteracyParams = { stateShare: LIT_STATE_SHARE, years: LIT_YEARS, traffic: LIT_TRAFFIC, capitalPop: LIT_CAPITAL_POP, contactFlow: LIT_CONTACT_FLOW };

const cache = new WeakMap<History, { n: number; r: LiteracyResult }>();

/** 文字記録の始まりを全文化について決める（記録を年の順に読むだけ）。params は試験・測定用（既定は仮置きの係数） */
export function literacy(h: History, params: LiteracyParams = LIT_PARAMS): LiteracyResult {
  const useCache = params === LIT_PARAMS;
  if (useCache) {
    const hit = cache.get(h);
    if (hit && hit.n === h.snapshots.length) return hit.r;
  }
  const C = h.cultures.length;
  const origins: (RecordOrigin | null)[] = new Array(C).fill(null);
  const runStart: (number | null)[] = new Array(C).fill(null);
  for (const s of h.snapshots) {
    const y = s.year;
    const st = stagesAt(h, y, runStart, params);
    // 借用の起点（その年より前に文字記録を持った文化だけ）
    const known = (d: number) => d >= 0 && d < C && origins[d] !== null && origins[d]!.year < y;
    const borrow = new Map<number, Omit<RecordOrigin, 'stage' | 'culture' | 'year'>>();
    const better = (c: number, o: Omit<RecordOrigin, 'stage' | 'culture' | 'year'>) => {
      const cur = borrow.get(c);
      const rank = (k: RecordOriginKind) => (k === 'split' ? 0 : k === 'rule' ? 1 : 2);
      if (!cur || rank(o.kind) < rank(cur.kind) || (rank(o.kind) === rank(cur.kind) && (o.fromStart < cur.fromStart || (o.fromStart === cur.fromStart && o.toProvince < cur.toProvince)))) borrow.set(c, o);
    };
    for (let c = 0; c < C; c++) {
      const cu = h.cultures[c];
      if (origins[c] || cu.founded !== y || !known(cu.parent)) continue;
      better(c, { kind: 'split', fromCulture: cu.parent, fromStart: origins[cu.parent]!.year, fromProvince: -1, toProvince: -1, polity: -1, flow: 0, side: null });
    }
    for (let i = 0; i < s.owner.length; i++) {
      const c = s.culture[i];
      if (c < 0 || origins[c]) continue;
      const o = s.owner[i];
      if (o < 0) continue;
      const cap = s.capital[o];
      const d = cap >= 0 ? s.culture[cap] : -1;
      // 支配される側の民族 c が、首都の民族 d（文字記録あり）から
      if (d !== c && known(d)) better(c, { kind: 'rule', fromCulture: d, fromStart: origins[d]!.year, fromProvince: cap, toProvince: i, polity: o, flow: 0, side: 'ruled' });
    }
    for (let i = 0; i < s.owner.length; i++) {
      // 支配する側（首都の民族 c）が、領内の民族 d（文字記録あり）の州から
      const d = s.culture[i];
      const o = s.owner[i];
      if (d < 0 || o < 0 || !known(d)) continue;
      const cap = s.capital[o];
      const c = cap >= 0 ? s.culture[cap] : -1;
      if (c < 0 || c === d || origins[c]) continue;
      better(c, { kind: 'rule', fromCulture: d, fromStart: origins[d]!.year, fromProvince: i, toProvince: cap, polity: o, flow: 0, side: 'ruler' });
    }
    for (const e of tradeAt(h, y).edges) {
      if (e.flow < params.contactFlow) continue;
      for (const [a, b] of [[e.a, e.b], [e.b, e.a]] as const) {
        const c = s.culture[a], d = s.culture[b];
        if (c < 0 || origins[c] || d === c || !known(d)) continue;
        better(c, { kind: 'trade', fromCulture: d, fromStart: origins[d]!.year, fromProvince: b, toProvince: a, polity: -1, flow: e.flow, side: null });
      }
    }
    for (let c = 0; c < C; c++) {
      if (origins[c]) continue;
      const g = st[c];
      if (g.majority && g.longEnough && g.complex) {
        origins[c] = { culture: c, year: y, kind: 'invent', fromCulture: -1, fromStart: NaN, fromProvince: -1, toProvince: -1, polity: -1, flow: 0, side: null, stage: g };
      } else {
        const b = borrow.get(c);
        if (b) origins[c] = { culture: c, year: y, ...b, stage: g };
      }
    }
  }
  const r = { origins };
  if (useCache) cache.set(h, { n: h.snapshots.length, r });
  return r;
}

/** その年の各文化の発明の条件の段。runStart は前の年までの過半の続き（書き換える） */
function stagesAt(h: History, year: number, runStart: (number | null)[], params: LiteracyParams): LiteracyStage[] {
  const s = snapshotAt(h, year);
  const tr = tradeAt(h, year);
  const C = h.cultures.length;
  const pop = new Float64Array(C), stp = new Float64Array(C), traffic = new Float64Array(C), capPop = new Float64Array(C);
  const trP = new Int32Array(C).fill(-1), capP = new Int32Array(C).fill(-1), capO = new Int32Array(C).fill(-1);
  for (let i = 0; i < s.owner.length; i++) {
    const c = s.culture[i];
    if (c < 0 || c >= C) continue;
    const p = s.population[i];
    pop[c] += p;
    const o = s.owner[i];
    if (o >= 0) stp[c] += p;
    const t = tr.traffic[i] ?? 0;
    if (trP[c] < 0 || t > traffic[c]) { traffic[c] = t; trP[c] = i; }
    if (o >= 0 && s.capital[o] === i && (p > capPop[c] || capP[c] < 0)) { capPop[c] = p; capP[c] = i; capO[c] = o; }
  }
  const out: LiteracyStage[] = [];
  for (let c = 0; c < C; c++) {
    const share = pop[c] > 0 ? stp[c] / pop[c] : 0;
    const majority = share > params.stateShare;
    if (!majority) runStart[c] = null;
    else if (runStart[c] === null) runStart[c] = s.year;
    const runYears = runStart[c] === null ? 0 : s.year - runStart[c]!;
    out.push({
      culture: c, year: s.year, population: pop[c], statePopulation: stp[c], stateShare: share, runStart: runStart[c], runYears,
      traffic: traffic[c], trafficProvince: trP[c], capitalPop: capPop[c], capitalProvince: capP[c], capitalPolity: capO[c],
      majority, longEnough: majority && runYears >= params.years, complex: traffic[c] >= params.traffic || capPop[c] >= params.capitalPop,
    });
  }
  return out;
}

/** 文化 c の y 年の発明の条件の段（表示・試験用。年の順に読み直す） */
export function literacyStage(h: History, culture: number, year: number, params: LiteracyParams = LIT_PARAMS): LiteracyStage | null {
  if (culture < 0 || culture >= h.cultures.length) return null;
  const runStart: (number | null)[] = new Array(h.cultures.length).fill(null);
  const y = snapshotAt(h, year).year;
  let g: LiteracyStage | null = null;
  for (const s of h.snapshots) {
    if (s.year > y) break;
    g = stagesAt(h, s.year, runStart, params)[culture];
  }
  return g;
}

/** 文化の文字記録の始まりの年（持たなければ NaN） */
export const recordStartOf = (h: History, culture: number): number => {
  const o = culture >= 0 ? literacy(h).origins[culture] : null;
  return o ? o.year : NaN;
};

/** 仮置きの係数の一覧（表示・fix-report・試験で同じ値を出す） */
export const LIT_ASSUMPTIONS = `民族の人口のうち国家の下の割合 > ${LIT_STATE_SHARE}（過半）が ${LIT_YEARS} 年以上続き、民族の州の交易の通行量（世界最大 = 1）≥ ${LIT_TRAFFIC} か民族の州にある首都の州の人口 ≥ ${LIT_CAPITAL_POP / 10_000} 万人。交易路で接したとみなす区間の交易量 ≥ ${LIT_CONTACT_FLOW}`;

const cultureName = (h: History, c: number) => (c >= 0 && h.cultures[c] ? h.cultures[c].name : '狩猟採集民');

/** 文字記録の始まりの由来の文（借用は起点の文化・経路・年・州） */
export function recordOriginText(h: History, o: RecordOrigin): string {
  const nm = cultureName(h, o.culture);
  if (o.kind === 'invent') {
    const g = o.stage;
    const by = [g.traffic >= LIT_TRAFFIC ? `交易の通行量 ${g.traffic.toFixed(2)}（州 #${g.trafficProvince}）` : '', g.capitalPop >= LIT_CAPITAL_POP ? `首都の州 #${g.capitalProvince} の人口 ${Math.round(g.capitalPop / 10_000)} 万人` : ''].filter(Boolean).join('・');
    return `${nm}の文字記録の始まり ${o.year} 年（発明: 国家の下の人口の割合 ${Math.round(g.stateShare * 100)}% が ${g.runStart} 年から ${g.runYears} 年続き、${by}）`;
  }
  const from = cultureName(h, o.fromCulture);
  if (o.kind === 'split') return `${nm}の文字記録の始まり ${o.year} 年（${from}（${o.fromStart} 年に文字記録を持った）から分化した時に引き継ぎ）`;
  const pol = h.polities[o.polity]?.name ?? `国 #${o.polity}`;
  if (o.kind === 'rule' && o.side === 'ruled') return `${nm}の文字記録の始まり ${o.year} 年（借用: ${from}（${o.fromStart} 年に文字記録を持った）の州 #${o.fromProvince} を首都とする${pol}に${nm}の州 #${o.toProvince} が支配されて接した）`;
  if (o.kind === 'rule') return `${nm}の文字記録の始まり ${o.year} 年（借用: ${nm}の州 #${o.toProvince} を首都とする${pol}が${from}（${o.fromStart} 年に文字記録を持った）の州 #${o.fromProvince} を支配して接した）`;
  return `${nm}の文字記録の始まり ${o.year} 年（借用: ${from}（${o.fromStart} 年に文字記録を持った）の州 #${o.fromProvince} と${nm}の州 #${o.toProvince} の交易路の区間（交易量 ${o.flow.toFixed(2)}）で接した）`;
}

export type RecordStatus = 'contemporary' | 'tradition';
export const RECORD_STATUS_LABEL: Record<RecordStatus, string> = { contemporary: '同時代の記録（推定）', tradition: '伝承（推定）' };

export interface RecordStatusInfo {
  status: RecordStatus;
  year: number;
  /** 関わる民族（出来事の州・関わる国の首都の州の民族。重複なし、狩猟採集民を除く） */
  cultures: number[];
  /** 同時代の記録を残せた民族（始まり ≤ 年のうち始まりが最も早い。なければ −1） */
  recorder: number;
  label: string;
  /** 本文の短い文と、小窓の文 */
  text: string;
  notes: string[];
}

export const RECORD_NOTE = '文字記録の始まりは、記録（国家の下の人口・交易網・首都・民族の分化）から仮置きの条件で推定した年で、世界の中の文書や識字の担い手を計算したものではない。歴史の計算には使っていない';

/** 年 y の出来事・人物について、関わる民族の文字記録の始まりと比べた区別 */
export function recordStatus(h: History, cultures: readonly number[], year: number): RecordStatusInfo {
  const cs = [...new Set(cultures.filter((c) => c >= 0 && c < h.cultures.length))];
  const lit = literacy(h);
  let recorder = -1;
  for (const c of cs) {
    const o = lit.origins[c];
    if (o && o.year <= year && (recorder < 0 || o.year < lit.origins[recorder]!.year)) recorder = c;
  }
  const status: RecordStatus = recorder >= 0 ? 'contemporary' : 'tradition';
  const names = cs.map((c) => cultureName(h, c)).join('・') || '（民族の記録なし）';
  const starts = cs.map((c) => { const o = lit.origins[c]; return `${cultureName(h, c)} ${o ? `${o.year} 年` : 'なし'}`; }).join('・') || 'なし';
  const text = status === 'contemporary'
    ? `${year} 年は、${cultureName(h, recorder)}の文字記録の始まり（${lit.origins[recorder]!.year} 年）以後なので、同時代の記録があるとみなす（推定）`
    : `${year} 年は、関わる民族（${names}）の文字記録の始まり（${starts}）より前なので、後の時代の伝承として扱う（推定）`;
  const notes = [
    ...(recorder >= 0 ? [recordOriginText(h, lit.origins[recorder]!)] : cs.flatMap((c) => (lit.origins[c] ? [recordOriginText(h, lit.origins[c]!)] : []))),
    `条件（仮置き）: ${LIT_ASSUMPTIONS}で発明、それより前でも文字記録を持つ民族と支配・交易路・分化で接すれば借用`,
    RECORD_NOTE,
  ];
  return { status, year, cultures: cs, recorder, label: RECORD_STATUS_LABEL[status], text, notes };
}

/** 出来事に関わる民族: 出来事の州の民族と、関わる国の首都の州の民族（その年の記録。滅んだ国は前の年の記録の首都） */
export function eventCultures(h: History, k: number): number[] {
  const e = h.events[k];
  if (!e) return [];
  const s = snapshotAt(h, e.year);
  const prev = snapshotAt(h, e.year - 10);
  const out: number[] = [];
  if (e.province >= 0 && e.province < s.culture.length) out.push(s.culture[e.province]);
  for (const p of e.polities) {
    const cap = p >= 0 && p < s.capital.length && s.capital[p] >= 0 ? s.capital[p] : p >= 0 && p < prev.capital.length ? prev.capital[p] : -1;
    if (cap >= 0) out.push(s.culture[cap] >= 0 ? s.culture[cap] : prev.culture[cap]);
  }
  return out;
}

/** 年代記の出来事 k の区別 */
export const eventRecordStatus = (h: History, k: number): RecordStatusInfo => recordStatus(h, eventCultures(h, k), h.events[k]?.year ?? 0);

/** 人物の区別: 名前の民族と、関わる国の首都の州の民族（その年の記録） */
export function personCultures(h: History, p: { culture: number; polity: number; year: number }): number[] {
  const s = snapshotAt(h, p.year);
  const out = [p.culture];
  const cap = p.polity >= 0 && p.polity < s.capital.length ? s.capital[p.polity] : -1;
  if (cap >= 0) out.push(s.culture[cap]);
  return out;
}
export const personRecordStatus = (h: History, p: { culture: number; polity: number; year: number }): RecordStatusInfo => recordStatus(h, personCultures(h, p), p.year);
