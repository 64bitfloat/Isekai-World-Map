// 帝国のまとまりの内訳（次の作業 44 周目。表示だけ）: 統治の届かない土地・征服して間もない土地・首都から遠い人口・割れる条件・実際に割れた記録。
// 一つの点数にはまとめない（どれが効いているかが読めなくなるため）。10 年ごとの記録と出来事の記録を読むだけで、歴史の判定・乱数・保存には使わない。
// 条件の判定は歴史の計算と同じ式・同じ定数を、表示する年の記録に当てはめ直した値。次のターンの判定そのものではない（人口・領土・勢いはそれまでに動く）
import {
  COLLAPSE_P_MAX, CONQUEST_MEMORY, CRISIS_RATE, HISTORY_STEP, LARGE_STATE, MOMENTUM_DECAY, MOMENTUM_MAX, REVOLT_POP, SECESSION_FAR, STATE_POP,
  civilWarP, secessionP, secessionPopThreshold, secessionReasons, snapshotAt, type HistEvent, type History,
} from './history';
import { aridWithoutWater } from './citySuitability';
import { provinceAreas } from './mapStatus';
import { adminReach } from './nationCompare';
import { linkOpenAt } from './provinces';
import { IG, integrationYears } from './warCost';

/** 仮置きの値: 征服して間もないとみなす年数・遠い側として読む人口の割合 */
export const CO = { recent: 50, tail: 0.9 } as const;
/** 歴史の計算の中に直に書かれている条件（history.ts の内戦・中央崩壊・独立の判定。関係テスト nextP44 が元の式と照合する） */
export const CO_RULE = { rivalReach: 0.5, rivalPop: 0.5, collapseRest: 6, secessionSize: 6, weak: 0.15, crisisTurns: 2, secessionEvery: 50 } as const;

// ------------------------------------------------------------------ 征服の勢い・力で取った年の復元
export interface ConquestState {
  /** 国 → 征服の勢い / 征服の記憶（勢いの頂点がゆっくり薄れた値） */
  momentum: Float64Array;
  glory: Float64Array;
  /** 区画 → 最後に力で取られた年（なければ -Infinity）と、取った国（なければ -1） */
  takenAt: Float64Array;
  takenBy: Int32Array;
}
/**
 * 征服の勢いは記録に残っていないので、戦争・分立の記録から同じ規則で作り直す（year 年の終わりの値）。
 * visit は、出来事を当てはめる直前の状態で呼ぶ（記録にある勢いとの照合用）
 */
export function conquestState(h: History, year: number, visit?: (e: HistEvent, s: ConquestState) => void): ConquestState {
  const n = h.polities.length, m = h.map.provinces.length;
  const s: ConquestState = { momentum: new Float64Array(n), glory: new Float64Array(n), takenAt: new Float64Array(m).fill(-Infinity), takenBy: new Int32Array(m).fill(-1) };
  const { momentum, glory } = s;
  let k = 0;
  for (let y = 0; y <= year; y += HISTORY_STEP) {
    for (let i = 0; i < n; i++) {
      momentum[i] *= MOMENTUM_DECAY;
      glory[i] = Math.max(momentum[i], glory[i] * 0.985);
    }
    for (; k < h.events.length && h.events[k].year <= y; k++) {
      const e = h.events[k];
      visit?.(e, s);
      if ((e.kind === 'war' && e.success) || e.kind === 'annex') for (const x of e.moves ?? []) { s.takenAt[x.p] = e.year; s.takenBy[x.p] = x.to; }
      if (e.kind === 'war' && e.roles) {
        const { attacker: a, defender: b } = e.roles;
        if (e.success) {
          momentum[a] = Math.min(MOMENTUM_MAX, momentum[a] + 0.2 + 0.06 * Math.sqrt(e.outcome?.gained.length ?? 0));
          momentum[b] *= 0.5;
        } else {
          momentum[a] *= 0.4;
          momentum[b] = Math.min(MOMENTUM_MAX, momentum[b] + 0.05);
        }
      }
      if (e.split) momentum[e.split.from] = 0;
    }
  }
  return s;
}

// ------------------------------------------------------------------ 統合の途中の土地（次の作業 50 周目、版 32）
/** 力で取られ、税と兵がまだ一部しか中央に届かない区画。度合いは記録、年数は表示する年の条件が続くとした目安 */
export interface OpenLand {
  province: number;
  /** 統合の度合い 0..1（記録） */
  level: number;
  /** 度合いが 1 になるまでの年数の目安（10 年単位） */
  left: number;
  /** 速さを決める条件: 首都と民族が違う・境の障壁・首都からの日数 ÷ 到達範囲・交易の通行量 */
  alien: boolean;
  barrier: number;
  far: number;
  traffic: number;
}
export interface OpenLands {
  /** 残りの年数の長い順 */
  lands: OpenLand[];
  /** 中央に届く割合の、人間の人口で重みをつけた平均（途中の土地だけ。人がいなければ区画の平均。土地がなければ null） */
  mean: number | null;
  /** 届かない富と、その、国の交易・魔導産業の富の全部に対する割合 */
  lost: number;
  lostShare: number;
  /** 戦争の疲弊（記録） */
  fatigue: number;
}
export function openLands(h: History, id: number, year: number): OpenLands | null {
  const r = adminReach(h, id, year);
  if (!r) return null;
  const s = snapshotAt(h, year), sc = s.culture[s.capital[id]], traffic = h.trade.filter((t) => t.year <= s.year).at(-1)?.traffic, lands: OpenLand[] = [];
  for (let i = 0; i < s.owner.length; i++) {
    const level = s.integration?.[i] ?? 1;
    if (s.owner[i] !== id || level >= 1) continue;
    const barrier = h.map.provinces[i].links.reduce((m, l) => (s.owner[l.to] === id && linkOpenAt(l, s.year) ? Math.min(m, l.barrier) : m), 1);
    const x = { sameCulture: s.culture[i] === sc, barrier, days: r.days.get(i) ?? Infinity, reach: r.reach, traffic: traffic?.[i] ?? 0 };
    lands.push({ province: i, level, left: Math.ceil(((1 - level) * integrationYears(x)) / HISTORY_STEP - 1e-6) * HISTORY_STEP, alien: !x.sameCulture, barrier, far: x.days / x.reach, traffic: x.traffic });
  }
  lands.sort((a, b) => b.left - a.left || a.province - b.province);
  const pop = lands.reduce((a, x) => a + s.population[x.province], 0), lost = s.integrationLoss?.[id] ?? 0, all = s.tradeWealth[id] + s.magiWealth[id];
  return {
    lands, mean: !lands.length ? null : pop > 0 ? lands.reduce((a, x) => a + x.level * s.population[x.province], 0) / pop : lands.reduce((a, x) => a + x.level, 0) / lands.length,
    lost, lostShare: all > 0 ? lost / all : 0, fatigue: s.fatigue?.[id] ?? 0,
  };
}
/** 遅くなる条件（0.5 以上の障壁・到達範囲の半分より遠い）と速くなる条件（通行量が 0.2 以上）。区切りは説明のためで、計算は連続（仮置き） */
export function openWhy(x: OpenLand): string {
  const slow = [...(x.alien ? ['首都と民族が違う'] : []), ...(x.barrier >= 0.5 ? ['国内の土地との境が越えにくい'] : []), ...(!Number.isFinite(x.far) ? ['領内をたどって首都に届かない'] : x.far > 0.5 ? [`首都から遠い（到達範囲の ${x.far.toFixed(1)} 倍）`] : [])];
  return [slow.length ? `遅くする条件: ${slow.join('・')}` : '遅くする目立った条件はない', ...(x.traffic >= 0.2 ? ['交易の通行量が多く、その分は速い'] : [])].join('。');
}
export const OPEN_RULE = `力で取られた区画は、はじめ税と兵の ${IG.start * 100}% だけが中央に届く。首都と民族が同じ・境が越えやすい・首都に近い・交易の通行量が多いほど早く戻る（条件がよければ ${Math.ceil(((1 - IG.start) * IG.years) / HISTORY_STEP) * HISTORY_STEP} 年ほど、交易の要衝ならさらに早い）。途中で別の国に取られたら、奪い返しても初めから。独立・内戦で自ら国を立てた区画は、その国に全部届く。係数は仮置き`;

// ------------------------------------------------------------------ 1〜3. 土地と人口の内訳
/** 領土の一部: 区画の数・面積・人間の人口と、国全体に占める割合 0..1 */
export interface Part { provinces: number; areaKm2: number; human: number; provinceShare: number; areaShare: number; humanShare: number }
export type BandKey = 'near' | 'mid' | 'outer' | 'far' | 'cut';
export interface Band extends Part { key: BandKey; /** 首都からの日数の範囲（lo < 日数 ≤ hi。near は首都を含む。cut は領内をたどって届かない） */ lo: number; hi: number }

export interface Check { /** 今の値と、要る値 */ now: number; need: number; met: boolean }
export interface CohesionRisk {
  /** 継承争いの起こりやすさ（10 年あたり） */
  crisisP: number;
  momentum: number;
  /** 征服の記憶 − 今の勢い（征服した世代が去った度合い） */
  heir: number;
  /** 到達範囲の外の区画の割合・CONQUEST_MEMORY 年以内に力で取られた区画の割合（前の持ち主が取った分も含む。歴史の計算と同じ数え方） */
  over: number;
  conq: number;
  civil: { size: Check; rivals: Check; /** 人口の条件を満たす区画のうち、首都から最も遠いものの日数（なければ null。届かない区画は Infinity） */ farthest: number | null; rivalDays: number; met: boolean; p: number; /** 割れたときに立つ国の数の上限（元の国を除く） */ parties: number };
  collapse: { size: Check; p: number; pCrisis: number };
  secession: { size: Check; /** 次に判定する年 */ next: number; far: number; alien: number; revolt: number; /** 継承の危機なら加わる征服地の反乱の候補 */ revoltCrisis: number; candidates: number; candidatesCrisis: number; p: number; pCrisis: number; weak: boolean };
}
export interface Cohesion {
  year: number;
  provinces: number;
  human: number;
  reach: number;
  beyond: Part;
  /** 直近 CO.recent 年に力で取った土地（今も持つもの）・それ以外で加わった土地・CONQUEST_MEMORY 年以内に力で取られた土地 */
  taken: Part;
  joined: Part;
  memory: Part;
  /** 統合の途中の土地（版 32）: 国全体に占める割合と内訳 */
  open: Part;
  openLands: OpenLands;
  /** taken・joined を数え始めた年（建国がそれより後なら建国年） */
  since: number;
  bands: Band[];
  /** 人間の人口の半分・CO.tail が、この日数以内に住む（届かない区画にかかれば Infinity） */
  medianDays: number;
  tailDays: number;
  risk: CohesionRisk;
}

/** 表示する年の内訳。国のない年は null */
export function nationCohesion(h: History, id: number, year: number): Cohesion | null {
  const r = adminReach(h, id, year);
  if (!r) return null;
  const s = snapshotAt(h, year), y = s.year, A = provinceAreas(h), pop = s.population, cap = s.capital[id];
  const mine: number[] = [];
  for (let i = 0; i < s.owner.length; i++) if (s.owner[i] === id) mine.push(i);
  const day = (i: number) => r.days.get(i) ?? Infinity;
  const area = mine.reduce((a, i) => a + A[i], 0), human = mine.reduce((a, i) => a + pop[i], 0);
  const part = (xs: number[]): Part => {
    const a = xs.reduce((v, i) => v + A[i], 0), q = xs.reduce((v, i) => v + pop[i], 0);
    return { provinces: xs.length, areaKm2: a, human: q, provinceShare: xs.length / Math.max(1, mine.length), areaShare: area > 0 ? a / area : 0, humanShare: human > 0 ? q / human : 0 };
  };
  const R = r.reach;
  const bands = ([['near', -1, R * CO_RULE.rivalReach], ['mid', R * CO_RULE.rivalReach, R], ['outer', R, R * SECESSION_FAR], ['far', R * SECESSION_FAR, Number.MAX_VALUE], ['cut', Number.MAX_VALUE, Infinity]] as [BandKey, number, number][])
    .map(([key, lo, hi]): Band => ({ key, lo, hi, ...part(mine.filter((i) => day(i) > lo && day(i) <= hi)) }));
  const order = mine.slice().sort((i, j) => day(i) - day(j) || i - j);
  const within = (q: number) => {
    let v = 0;
    for (const i of order) { v += pop[i]; if (v >= human * q) return day(i); }
    return order.length ? day(order[order.length - 1]) : 0;
  };
  const C = conquestState(h, y), p = h.polities[id], opened = openLands(h, id, y)!;
  // 建国がこの期間の中なら、建国の年の領土は「加わった土地」に入れない
  const since = Math.max(p.founded, y - CO.recent), before = snapshotAt(h, since).owner;
  const forced = (i: number) => C.takenBy[i] === id && C.takenAt[i] > y - CO.recent;
  const recalled = (i: number) => C.takenAt[i] > y - CONQUEST_MEMORY;

  // 割れる条件: 歴史の計算と同じ式。区画の数で数える割合も同じ
  const over = r.beyond / Math.max(1, mine.length), conq = mine.filter(recalled).length / Math.max(1, mine.length);
  const momentum = C.momentum[id], heir = Math.max(0, C.glory[id] - momentum), n = mine.length;
  const strong = mine.filter((i) => pop[i] > STATE_POP * CO_RULE.rivalPop), rivalDays = R * CO_RULE.rivalReach, rivals = strong.filter((i) => day(i) > rivalDays).length;
  const check = (now: number, need: number): Check => ({ now, need, met: now >= need });
  const sc = s.culture[cap], sr = s.religion[cap], dry = (i: number) => aridWithoutWater(h.world, h.map, i);
  const alien = (i: number) => s.culture[i] >= 0 && s.culture[i] !== sc && s.religion[i] !== sr;
  const why = new Map(mine.map((i) => [i, secessionReasons({ distance: r.days.get(i), reach: R, alien: alien(i), pop: pop[i], rebel: false, aridDry: dry(i) })] as const));
  const apart = mine.filter((i) => why.get(i)!.length > 0);
  const rebels = mine.filter((i) => recalled(i) && s.culture[i] >= 0 && s.culture[i] !== sc && i !== cap && pop[i] > secessionPopThreshold(REVOLT_POP, dry(i)));
  const weak = momentum < CO_RULE.weak, all = new Set([...apart, ...rebels]).size;
  const civil = { size: check(n, LARGE_STATE), rivals: check(rivals, 1) };
  return {
    year: y, provinces: n, human, reach: R, beyond: part(mine.filter((i) => day(i) > R)),
    taken: part(mine.filter(forced)), joined: part(mine.filter((i) => !forced(i) && before[i] !== id)), memory: part(mine.filter(recalled)), since,
    open: part(opened.lands.map((x) => x.province)), openLands: opened,
    bands, medianDays: within(0.5), tailDays: within(CO.tail),
    risk: {
      crisisP: CRISIS_RATE * (1 + 1.5 * over) * (1 - 0.5 * Math.min(1, momentum)) * (1 + 2 * heir), momentum, heir, over, conq,
      civil: { ...civil, farthest: strong.length ? Math.max(...strong.map(day)) : null, rivalDays, met: civil.size.met && civil.rivals.met, p: civilWarP(over, conq, momentum, heir), parties: Math.min(5, 2 + Math.floor((over * n) / 15)) - 1 },
      collapse: { size: check(n - 1, CO_RULE.collapseRest), p: Math.min(COLLAPSE_P_MAX, 0.2 + 0.4 * over + 0.3 * conq), pCrisis: Math.min(COLLAPSE_P_MAX, 0.2 + 0.4 * over + 0.3 * conq + 0.3) },
      secession: {
        size: check(n, CO_RULE.secessionSize), next: (Math.floor(y / CO_RULE.secessionEvery) + 1) * CO_RULE.secessionEvery,
        far: mine.filter((i) => why.get(i)!.includes('distance')).length, alien: mine.filter((i) => why.get(i)!.includes('identityDistance')).length,
        revolt: weak ? rebels.length : 0, revoltCrisis: rebels.length, candidates: weak ? all : apart.length, candidatesCrisis: all,
        p: secessionP(weak && rebels.length > 0, false), pCrisis: secessionP(rebels.length > 0, true), weak,
      },
    },
  };
}

/** 表示した割合の和が 100.0% にならないときの注記（丸める前の和は 100%） */
export function bandNote(c: Cohesion): string {
  const f = (k: 'provinceShare' | 'areaShare' | 'humanShare') => c.bands.reduce((a, b) => a + Number((b[k] * 100).toFixed(1)), 0).toFixed(1);
  const off = ([['区画', 'provinceShare'], ['面積', 'areaShare'], ['人間', 'humanShare']] as const).filter(([, k]) => f(k) !== '100.0').map(([n, k]) => `${n} ${f(k)}%`);
  return off.length ? `表示した割合の和が 100% にならない（${off.join('・')}）のは丸めのため` : '割合の和は、どの列も 100%';
}

// ------------------------------------------------------------------ 4. 実際に起きた危機と結果
/**
 * civilwar・collapse・secession = 割れた記録。held = 首都を失い、中央崩壊の判定で崩壊しなかった記録。
 * crisis = 継承の危機にあったことが戦争の記録（防衛側の危機の値）から分かる、割れた記録のない危機
 */
export type CrisisKind = 'civilwar' | 'collapse' | 'secession' | 'held' | 'crisis';
export interface CrisisRecord {
  kind: CrisisKind;
  year: number;
  /** 割れたか（held・crisis は false） */
  split: boolean;
  /** 新しく立った国と、その国々に移った区画の数 */
  parties: number[];
  lost: number;
  /** 記録にある判定の確率（crisis は null） */
  p: number | null;
  /** 継承の危機の最中だったか（記録から分からなければ null。civilwar は継承争いそのものなので true） */
  crisis: boolean | null;
  /** crisis: 危機が始まった年の範囲（始まりの年そのものは記録にない） */
  start: [number, number] | null;
  /** crisis: その間に攻められて勝った回数・負けた回数 */
  defended: number;
  defeated: number;
  /** もとになった出来事（h.events の番号） */
  events: number[];
}
export type CrisisNow = 'yes' | 'no' | 'unknown';
export interface CrisisHistory {
  /** 新しい順 */
  records: CrisisRecord[];
  /** 表示する年に継承の危機の最中か。戦争・分立の記録がある年だけ分かる */
  now: CrisisNow;
}

const factOf = (e: HistEvent, label: string) => e.facts?.find((f) => f.label === label)?.value;
/** その出来事の時点で、この国が継承の危機にあったか（記録にないなら null） */
function crisisSeen(e: HistEvent, id: number): boolean | null {
  if (e.kind === 'war' && e.roles?.defender === id) { const v = factOf(e, '相手は王位継承の危機'); return v === undefined ? null : v === 1; }
  if (e.kind === 'collapse' && e.split?.from === id) { const v = factOf(e, '継承の危機の最中'); return v === undefined ? null : v === 1; }
  if (e.kind === 'secession' && e.polities[1] === id) {
    // 独立の確率は、反乱の有無・危機の有無の 4 通りで値が違うので、確率から危機の有無が分かる
    const v = factOf(e, '独立の確率');
    if (v === undefined) return null;
    const is = (r: boolean, c: boolean) => Math.abs(v - secessionP(r, c)) < 1e-9;
    return is(false, true) || is(true, true) ? true : is(false, false) || is(true, false) ? false : null;
  }
  return null;
}

export function crisisHistory(h: History, id: number, year: number): CrisisHistory {
  const y1 = snapshotAt(h, year).year, span = CO_RULE.crisisTurns * HISTORY_STEP, records: CrisisRecord[] = [];
  /** 危機の始まりの年の範囲。civil なら始まりの年が分かっている */
  interface Spell { lo: number; hi: number; civil: boolean; year: number; events: number[]; split: boolean; won: number; lost: number }
  const spells: Spell[] = [];
  let quiet = -Infinity, here: boolean | null = null;
  h.events.forEach((e, k) => {
    if (e.year > y1) return;
    const from = e.split?.from === id || (e.kind === 'secession' && e.polities[1] === id);
    const seen = crisisSeen(e, id), civil = e.kind === 'civilwar' && from;
    if (from) {
      const parties = e.split ? e.split.parties : [e.polities[0]];
      records.push({
        kind: e.kind as CrisisKind, year: e.year, split: true, parties: [...parties], lost: (e.moves ?? []).filter((m) => m.from === id && parties.includes(m.to)).length,
        p: factOf(e, e.kind === 'civilwar' ? '内戦の確率' : e.kind === 'collapse' ? '中央崩壊の確率' : '独立の確率') ?? null, crisis: civil ? true : seen, start: null, defended: 0, defeated: 0, events: [k],
      });
    }
    if (e.kind === 'relocate' && e.relocation === 'lost' && e.polities[0] === id && factOf(e, '中央崩壊の確率') !== undefined)
      records.push({ kind: 'held', year: e.year, split: false, parties: [], lost: 0, p: factOf(e, '中央崩壊の確率')!, crisis: null, start: null, defended: 0, defeated: 0, events: [k] });
    if (civil) { spells.push({ lo: e.year, hi: e.year, civil: true, year: e.year, events: [k], split: true, won: 0, lost: 0 }); if (e.year === y1) here = true; return; }
    if (seen === null) return;
    if (e.year === y1) here = seen;
    if (!seen) { quiet = e.year; return; }
    // 危機は始まりから span 年続き、終わるまで次は始まらない。前に分かった危機と同じでありうるなら、同じ危機として数える（回数は少なくともの数）
    const lo = Math.max(e.year - span, quiet + HISTORY_STEP), last = spells[spells.length - 1];
    let sp = last && last.hi >= lo ? last : null;
    if (sp) { sp.lo = Math.max(sp.lo, lo); if (!sp.civil) sp.hi = Math.min(sp.hi, e.year); }
    else spells.push(sp = { lo: Math.min(e.year, last ? Math.max(lo, last.lo + span + HISTORY_STEP) : lo), hi: e.year, civil: false, year: e.year, events: [], split: false, won: 0, lost: 0 });
    sp.events.push(k);
    if (from) sp.split = true;
    if (e.kind === 'war') { if (e.success) sp.lost++; else sp.won++; }
  });
  for (const s of spells) if (!s.split) records.push({ kind: 'crisis', year: s.year, split: false, parties: [], lost: 0, p: null, crisis: true, start: [Math.max(h.polities[id].founded, s.lo), s.hi], defended: s.won, defeated: s.lost, events: s.events });
  const last = spells[spells.length - 1];
  const now: CrisisNow = here !== null ? (here ? 'yes' : 'no') : last && y1 <= last.lo + span && quiet < last.lo ? 'yes' : 'unknown';
  records.sort((a, b) => b.year - a.year || b.events[0] - a.events[0]);
  return { records, now };
}
