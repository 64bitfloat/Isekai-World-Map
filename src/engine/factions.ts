// 次の作業 33 周目（docs/fix-report.md 次の作業 33 周目）: 魔族と人が共に住むことへの賛否（迎合派・排斥派）の勢力比、国の類型、対立の強さ、
// 魔族だけの土地の推定（読み取り関数）。表示・試験・監査が同じ関数を使う。歴史の計算・乱数・保存には使わない。
//
// 迎合派 = 人と魔族が同じ土地で暮らすのを受け入れる側、排斥派 = もう一方の種族を追い出したい側。人が多い土地では魔族を、魔族が多い土地では人を指す。
// 勢力比は州ごとに持ち、国の値は領内の接触のある州の住民（人 + 魔族）で重みをつけた平均。州の歩みは、持ち主が変わっても続く。
//
// 式（i = 州、1 ターン = 10 年。x = 住民のうち魔族の割合の推定、demonLand.ts）:
//   (1) 接触 c = min(1, 共住 + tradeW × 交易)。共住 = min(1, min(x, 1−x) / 共住の下限 20%)、
//       交易 = min(1, Σ 交易路の流れ × 会う相手が別の種族である見込み / 20%)。定住していない州・どちらの種族もいない州は 0
//   (2) 危機 C = 1 − Π(1 − 各危機の大きさ)。大きさは記録から: 凶作 = 国の人口のうち凶作の州の割合、敗戦 = その年に奪われた州の人口の割合、
//       富の落ち込み = 住民 1 人あたりの富の減り（領土が変わらない国だけ。wealthMin 以上。交易網を引き直した年は数えない）、初接触の人口減少 = その減少率
//   (3) 平時の水準 L += grow × 10 年 × c × (1 − C) × (1 − S / L) × (top − L)。接触の年数に比例してゆっくり増え、上限で飽和する
//       高まり S が残る間と危機の年は増え方が鈍る
//   (4) 反動 q = min(reactMax, (react + reactX × x) × C)、排斥の高まり S += q × A。危機の大きさに比例し、魔族の割合が高いほど大きい
//   (5) 傷跡: L −= scar × q × A × (L − 下限) / L。S が消えても L は危機の前より低い（履歴が残る）
//   (6) 鎮まり: S ×= exp(−10 × calm × (1 + calmX × x))。魔族の割合が高いほど早い。下限 = floor × x も割合とともに上がる
//   (7) 迎合派の割合 A = L − S、排斥派の割合 = 1 − A
//   (8) 対立の強さ = 2 min(A, 1 − A) × min(1, min(x, 1−x) / 20%)（国の値から）。勢力が半々で、少ない側の種族も多いほど強い
import { COEXIST_SHARE } from './demons';
import { DL_PER_KM2, demonLand } from './demonLand';
import { HISTORY_STEP, STATE_POP, regionLabelOf, snapshotAt, tradeAt, type History } from './history';
import { sharePct } from './nationTraits';

/**
 * 係数はすべて仮置き（6 シードの分布が 1 つの類型に張り付かない範囲で選んだ。史料・設定から決めた値ではない）。
 * scar は、接触の薄い土地（接触 < 0.2）の迎合派が 3000 年で減り続けず、濃い土地では増え続ける値（0.3 では薄い土地の平均が 500 → 3000 年に 41% → 33% へ下がり続けた）
 */
export interface FactionParams {
  start: number; top: number; grow: number; tradeW: number;
  react: number; reactX: number; reactMax: number;
  scar: number; calm: number; calmX: number; floor: number; wealthMin: number;
}
export const FA: FactionParams = {
  start: 0.4, top: 0.9, grow: 0.002, tradeW: 0.5,
  react: 0.4, reactX: 0.8, reactMax: 0.7,
  scar: 0.15, calm: 0.025, calmX: 2, floor: 0.4, wealthMin: 0.1,
};
/** 類型の境目（仮置き） */
export const FT = { present: 0.01, only: 0.9, low: 0.35, high: 0.55 } as const;
const pc = (v: number) => `${Math.round(v * 100)}%`;
/** 対立の強さの段の境目（仮置き） */
export const FA_STRIFE = { mid: 0.3, high: 0.6 } as const;
/** 記録された分立・独立、危機を数える期間 [年] */
export const FA_WINDOW = 100;

export type CrisisKind = 'famine' | 'defeat' | 'wealth' | 'contact' | 'epidemic';
export const CRISIS_NAME: Record<CrisisKind, string> = { famine: '凶作', defeat: '敗戦', wealth: '富の落ち込み', contact: '初接触の人口減少', epidemic: '疫病' };
export type Crisis = Record<CrisisKind, number>;
const NONE: Crisis = { famine: 0, defeat: 0, wealth: 0, contact: 0, epidemic: 0 };
export const crisisSize = (c: Crisis) => 1 - (1 - c.famine) * (1 - c.defeat) * (1 - c.wealth) * (1 - c.contact) * (1 - c.epidemic);

export interface FactionState { level: number; surge: number }
export const acceptOf = (s: FactionState) => s.level - s.surge;
export const floorOf = (x: number, p = FA) => p.floor * x;
export const reactionOf = (x: number, crisis: number, p = FA) => Math.min(p.reactMax, (p.react + p.reactX * x) * crisis);

/** 1 ターンの更新（式 3〜7）。接触のない州は動かない（賛否の相手がいない） */
export function factionStep(s: FactionState, x: number, contact: number, crisis: number, p = FA): FactionState {
  if (contact <= 0) return s;
  const floor = floorOf(x, p);
  let level = s.level + p.grow * HISTORY_STEP * contact * (1 - crisis) * (1 - s.surge / s.level) * Math.max(0, p.top - s.level);
  let surge = s.surge * Math.exp(-HISTORY_STEP * p.calm * (1 + p.calmX * x));
  const drop = reactionOf(x, crisis, p) * (level - surge);
  if (drop > 0) {
    surge += drop;
    level -= (p.scar * drop * Math.max(0, level - floor)) / level;
  }
  level = Math.max(level, floor);
  return { level, surge };
}

/** 接触のうち共住の分: 少ない側の種族の割合が共住の下限（20%）に届けば 1 */
export const livingTogether = (x: number) => Math.min(1, Math.min(x, 1 - x) / COEXIST_SHARE);

export interface FactionTurn {
  year: number;
  level: Float64Array;
  surge: Float64Array;
  /** 住民のうち魔族の割合（推定） */
  share: Float64Array;
  contact: Float64Array;
  /** 接触の強さで重みをつけた接触の年数の累計 */
  contactYears: Float64Array;
  /** 州に効いた危機の大きさ */
  crisis: Float64Array;
  /** 国（前のターンの持ち主）ごとの危機。初接触と疫病は州ごとなので含めない */
  nations: Map<number, Crisis>;
}

/** 国ごとの危機（凶作・敗戦・富の落ち込み）。国は前のターンの記録の持ち主で数える */
export function nationCrises(h: History, k: number, p = FA): Map<number, Crisis> {
  const out = new Map<number, Crisis>();
  if (k < 1) return out;
  const a = h.snapshots[k - 1], b = h.snapshots[k], n = a.owner.length;
  const pop = new Map<number, number>(), after = new Map<number, number>(), moved = new Set<number>();
  for (let i = 0; i < n; i++) {
    if (a.owner[i] >= 0) pop.set(a.owner[i], (pop.get(a.owner[i]) ?? 0) + a.population[i]);
    if (b.owner[i] >= 0) after.set(b.owner[i], (after.get(b.owner[i]) ?? 0) + b.population[i]);
    if (a.owner[i] !== b.owner[i]) { moved.add(a.owner[i]); moved.add(b.owner[i]); }
  }
  const at = (id: number) => out.get(id) ?? out.set(id, { ...NONE }).get(id)!;
  const add = (id: number, key: 'famine' | 'defeat', i: number) => { const t = pop.get(id) ?? 0; if (t > 0) at(id)[key] += a.population[i] / t; };
  for (const i of new Set(h.migrationTurns?.find((t) => t.year === b.year)?.faminePlaces ?? [])) if (a.owner[i] >= 0) add(a.owner[i], 'famine', i);
  const lost = new Map<number, Set<number>>();
  for (const e of eventsAt(h).get(b.year) ?? []) {
    // 講和の後の併合は同じ年の戦争の移転を記録し直したものなので、州の集合で数えて二重にしない。戦わない服属は敗戦に数えない
    if (!e.outcome || e.outcome.how === 'submit') continue;
    const s = lost.get(e.outcome.loser) ?? lost.set(e.outcome.loser, new Set()).get(e.outcome.loser)!;
    for (const i of e.outcome.gained) if (a.owner[i] === e.outcome.loser) s.add(i);
  }
  for (const [id, s] of lost) for (const i of s) add(id, 'defeat', i);
  // 富のもとになる交易の通行量は 50 年ごとに引き直す相対値（世界最大 = 1）なので、引き直した年は経路と尺度が一斉に変わる。
  // 40% 以上の落ち込みの 9 割がその年に集まり、国の危機と見分けられないので、引き直した年は富の落ち込みを数えない
  if (!h.trade.some((t) => t.year === b.year)) for (const [id, before] of pop) {
    const now = after.get(id) ?? 0;
    if (moved.has(id) || !(a.wealth[id] > 0) || !(before > 0) || !(now > 0)) continue;
    const drop = 1 - b.wealth[id] / now / (a.wealth[id] / before);
    if (drop >= p.wealthMin) at(id).wealth = drop;
  }
  for (const c of out.values()) { c.famine = Math.min(1, c.famine); c.defeat = Math.min(1, c.defeat); }
  return out;
}

/** 年 → 出来事。記録の数が変わったら（歴史を進めている途中なら）作り直す */
const eventIndex = new WeakMap<History, { n: number; m: Map<number, History['events']> }>();
function eventsAt(h: History) {
  const hit = eventIndex.get(h);
  if (hit && hit.n === h.events.length) return hit.m;
  const m = new Map<number, History['events']>();
  for (const e of h.events) (m.get(e.year) ?? m.set(e.year, []).get(e.year)!).push(e);
  eventIndex.set(h, { n: h.events.length, m });
  return m;
}

/** 歴史 → 係数 → 歩み。記録が増えたら（歴史を進めている途中なら）作り直す */
const cache = new WeakMap<History, WeakMap<FactionParams, { n: number; r: FactionTurn[] }>>();

/** 記録のある全ターンの、州ごとの勢力比の歩み */
export function factionTurns(h: History, p = FA): FactionTurn[] {
  const byParams = cache.get(h) ?? cache.set(h, new WeakMap()).get(h)!, hit = byParams.get(p);
  if (hit && hit.n === h.snapshots.length) return hit.r;
  const n = h.map.provinces.length;
  const out: FactionTurn[] = [];
  let state: FactionState[] = Array.from({ length: n }, () => ({ level: p.start, surge: 0 }));
  let years = new Float64Array(n);
  const shocks = (h.oceanRoutes ?? []).flatMap((r) => r.contacts ?? []);
  h.snapshots.forEach((s, k) => {
    const share = new Float64Array(n);
    for (let i = 0; i < n; i++) { const d = demonLand(h, i, s.year), t = d.demons + d.human; share[i] = t > 0 ? d.demons / t : 0; }
    const meet = new Float64Array(n);
    for (const e of tradeAt(h, s.year).edges) {
      const v = e.flow * (share[e.a] * (1 - share[e.b]) + (1 - share[e.a]) * share[e.b]);
      meet[e.a] += v; meet[e.b] += v;
    }
    const nations = nationCrises(h, k, p);
    const contact = new Float64Array(n), crisis = new Float64Array(n), level = new Float64Array(n), surge = new Float64Array(n);
    years = years.slice();
    const now = shocks.filter((c) => c.year === s.year);
    // 疫病（次の作業 53 周目）: 大きさは、その 10 年に州の人口が減った割合
    const alive = new Map<number, number>();
    for (const e of h.epidemics ?? []) for (const x of e.hits) if (x.turn === s.year) alive.set(x.province, (alive.get(x.province) ?? 1) * (1 - x.loss));
    for (let i = 0; i < n; i++) {
      contact[i] = s.culture[i] >= 0 && s.population[i] > 0 ? Math.min(1, livingTogether(share[i]) + p.tradeW * Math.min(1, meet[i] / COEXIST_SHARE)) : 0;
      years[i] += contact[i] * HISTORY_STEP;
      const o = k > 0 ? h.snapshots[k - 1].owner[i] : -1;
      const shock = 1 - now.reduce((a, c) => (h.landGroup?.[i] === c.group ? a * (1 - c.rate) : a), 1);
      crisis[i] = crisisSize({ ...(nations.get(o) ?? NONE), contact: shock, epidemic: 1 - (alive.get(i) ?? 1) });
      state[i] = factionStep(state[i], share[i], contact[i], crisis[i], p);
      level[i] = state[i].level; surge[i] = state[i].surge;
    }
    out.push({ year: s.year, level, surge, share, contact, contactYears: years, crisis, nations });
  });
  byParams.set(p, { n: h.snapshots.length, r: out });
  return out;
}

export type FactionType = 'none' | 'untouched' | 'demonOnly' | 'antiHuman' | 'demonMajority' | 'antiDemon' | 'divided' | 'coexist';
export const TYPE_NAME: Record<FactionType, string> = {
  none: '魔族のほとんどいない国', untouched: '魔族と人の接触が始まっていない国', demonOnly: '魔族だけの国', antiHuman: '人間排斥派の強い国', demonMajority: '魔族が多数の国',
  antiDemon: '魔族排斥派の強い国', divided: '迎合派と排斥派が割れる国', coexist: '迎合派の強い国（共存国）',
};
/** 国の類型: 魔族の割合（推定）と迎合派の割合から */
export function factionType(share: number, accept: number): FactionType {
  if (share < FT.present) return 'none';
  if (share >= FT.only) return 'demonOnly';
  if (share > 0.5) return accept < FT.low ? 'antiHuman' : 'demonMajority';
  return accept < FT.low ? 'antiDemon' : accept >= FT.high ? 'coexist' : 'divided';
}
/** 対立の強さ 0..1（式 8） */
export const strifeOf = (share: number, accept: number) => 2 * Math.min(accept, 1 - accept) * livingTogether(share);
export const strifeWord = (v: number) => (v >= FA_STRIFE.high ? '強い' : v >= FA_STRIFE.mid ? '中くらい' : '弱い');

export interface CrisisRecord extends Crisis { year: number; size: number }
export interface NationFaction {
  id: number;
  year: number;
  human: number;
  /** 推定（demonLand.ts） */
  demons: number;
  share: number;
  /** 賛否を持つ住民（接触のある州の人 + 魔族）。0 なら賛否の相手がいない */
  weighed: number;
  accept: number;
  level: number;
  surge: number;
  contactYears: number;
  /** 今の領土の同じ州・同じ重みでの、前の年の迎合派の割合（年は記録の範囲） */
  past: { year: number; accept: number }[];
  /** 直近 FA_WINDOW 年にこの国に起きた危機（記録から。初接触は国の単位の記録ではないので州の値にだけ入る） */
  crises: CrisisRecord[];
  strife: number;
  type: FactionType;
  /** 直近 FA_WINDOW 年にこの国から分かれた記録（計算済みの出来事の番号） */
  splits: number[];
}

/** 国が割れた出来事（内戦・中央崩壊の分立、独立）で、この国が元の国のもの */
export const splitsFrom = (h: History, id: number, from: number, to: number): number[] =>
  h.events.flatMap((e, k) => (e.year > from && e.year <= to && (e.split?.from === id || (e.kind === 'secession' && e.polities[1] === id)) ? [k] : []));

/** 国 id の年 y の勢力比・類型・対立の強さ。その年に国がなければ null */
export function nationFaction(h: History, id: number, year: number, p = FA): NationFaction | null {
  const s = snapshotAt(h, year);
  if (!(id >= 0 && id < s.capital.length && s.capital[id] >= 0)) return null;
  const turns = factionTurns(h, p), k = h.snapshots.indexOf(s), T = turns[k];
  let human = 0, demons = 0, W = 0;
  const own: { i: number; w: number }[] = [];
  for (let i = 0; i < s.owner.length; i++) {
    if (s.owner[i] !== id) continue;
    const d = demonLand(h, i, s.year);
    human += d.human; demons += d.demons;
    if (T.contact[i] > 0) { const w = d.human + d.demons; W += w; own.push({ i, w }); }
  }
  const mean = (f: (i: number) => number, empty = 0) => (W > 0 ? own.reduce((a, o) => a + o.w * f(o.i), 0) / W : empty);
  const share = human + demons > 0 ? demons / (human + demons) : 0;
  const level = mean((i) => T.level[i], p.start), surge = mean((i) => T.surge[i]), accept = level - surge;
  const crises: CrisisRecord[] = [];
  for (let j = Math.max(0, k - FA_WINDOW / HISTORY_STEP + 1); j <= k; j++) {
    const c = turns[j].nations.get(id);
    if (c && crisisSize(c) > 0) crises.push({ ...c, year: turns[j].year, size: crisisSize(c) });
  }
  return {
    id, year: s.year, human, demons, share, weighed: W, accept, level, surge, contactYears: mean((i) => T.contactYears[i]),
    past: [100, 500].filter((d) => s.year - d >= 0).map((d) => { const t = turns[k - d / HISTORY_STEP]; return { year: t.year, accept: mean((i) => t.level[i] - t.surge[i], p.start) }; }),
    crises, strife: W > 0 ? strifeOf(share, accept) : 0, type: W > 0 || share < FT.present ? factionType(share, accept) : 'untouched',
    splits: splitsFrom(h, id, s.year - FA_WINDOW, s.year),
  };
}

/** 魔族だけの土地: どの国の領土でもなく、推定で魔族が人より多い州が陸で連なるまとまり。歴史の国ではない */
export interface DemonRealm {
  provinces: number[];
  human: number;
  demons: number;
  share: number;
  /** 国にあたる規模（魔族が STATE_POP 人以上） */
  stateSize: boolean;
  /** 人が 1 割以下（魔族の割合が FT.only 以上） */
  only: boolean;
  /** 代表の州（魔族の最も多い州）と、その州が続けて「無主で魔族が多数」である最初の年 */
  core: number;
  since: number;
}
export function demonRealms(h: History, year: number): DemonRealm[] {
  const s = snapshotAt(h, year), P = h.map.provinces;
  const land = P.map((_, i) => demonLand(h, i, s.year));
  const free = P.map((_, i) => s.owner[i] < 0 && land[i].majority);
  const out: DemonRealm[] = [];
  for (let a = 0; a < P.length; a++) {
    if (!free[a]) continue;
    const xs = [a];
    free[a] = false;
    for (let q = 0; q < xs.length; q++) for (const l of P[xs[q]].links) if (l.kind !== 'sea' && free[l.to]) { free[l.to] = false; xs.push(l.to); }
    const human = xs.reduce((t, i) => t + land[i].human, 0), demons = xs.reduce((t, i) => t + land[i].demons, 0);
    const core = xs.reduce((m, i) => (land[i].demons > land[m].demons ? i : m), a);
    let k = h.snapshots.indexOf(s);
    while (k > 0 && h.snapshots[k - 1].owner[core] < 0 && demonLand(h, core, h.snapshots[k - 1].year).majority) k--;
    const share = demons / (human + demons);
    out.push({ provinces: xs.sort((x, y) => x - y), human, demons, share, stateSize: demons >= STATE_POP, only: share >= FT.only, core, since: h.snapshots[k].year });
  }
  return out.sort((x, y) => y.demons - x.demons);
}

/** 国 id の領土と陸で接する、魔族だけの土地（国にあたる規模のものだけ） */
export function neighborRealms(h: History, id: number, year: number, realms = demonRealms(h, year)): DemonRealm[] {
  const owner = snapshotAt(h, year).owner;
  return realms.filter((r) => r.stateSize && r.provinces.some((i) => h.map.provinces[i].links.some((l) => l.kind !== 'sea' && owner[l.to] === id)));
}

export const FA_ASSUMPTIONS = `初めの迎合派 ${pc(FA.start)}・上限 ${pc(FA.top)}・接触 1 年あたりの増え方 ${FA.grow}・交易の重み ${FA.tradeW}・反動 ${FA.react} + ${FA.reactX} × 魔族の割合（上限 ${FA.reactMax}）・傷跡 ${FA.scar}・鎮まる速さ ${FA.calm}/年・迎合派の下限 ${FA.floor} × 魔族の割合・富の落ち込みの下限 ${pc(FA.wealthMin)}`;
export const FA_NOTE = '迎合派・排斥派の勢力比、国の類型、対立の強さは、記録から作った表示専用の推定で、歴史の計算（建国・戦争・内戦・独立・魔物との関係の分類）には使っていない';
export const FA_SPLIT_NOTE = '内戦・独立の判定に迎合派と排斥派の対立は入っていないので、国が割れた理由としては扱わない';

const people = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}百万人` : v >= 1e4 ? `${Math.round(v / 1e4)}万人` : `${Math.round(v).toLocaleString()}人`);
/** 迎合派・排斥派の割合の表示。丸めても類型の境目の反対側に見えず、2 つの和は 100% */
export function sidesText(accept: number): [string, string] {
  const a = sharePct(accept, [FT.low, FT.high]);
  return [a, `${(100 - parseFloat(a)).toFixed(a.includes('.') ? a.length - a.indexOf('.') - 2 : 0)}%`];
}
const crisisText = (c: CrisisRecord) =>
  `${c.year} 年 ${(['famine', 'defeat', 'wealth'] as const).filter((k) => c[k] > 0).map((k) => `${CRISIS_NAME[k]} ${sharePct(c[k], [])}`).join('・')}`;

const TYPE_WHY: Record<FactionType, string> = {
  none: `魔族が住民の ${pc(FT.present)} 未満`,
  untouched: '魔族の住む州はあるが、定住した人の州との接触がまだない',
  demonOnly: `魔族が住民の ${pc(FT.only)} 以上`,
  antiHuman: `魔族が住民の半分を超え、迎合派が ${pc(FT.low)} 未満。排斥派は少数の人を追い出したい側`,
  demonMajority: `魔族が住民の半分を超え、迎合派が ${pc(FT.low)} 以上`,
  antiDemon: `魔族は少数で、迎合派が ${pc(FT.low)} 未満。排斥派は魔族を追い出したい側`,
  divided: `魔族は少数で、迎合派が ${pc(FT.low)} 以上 ${pc(FT.high)} 未満`,
  coexist: `魔族は少数で、迎合派が ${pc(FT.high)} 以上`,
};

/** 表示の文: 見出し・推定の文・計算済みの文・各段の値と注記 */
export function factionText(h: History, f: NationFaction, realms = demonRealms(h, f.year)): { label: string; text: string; computed: string[]; notes: string[] } {
  const [a, b] = sidesText(f.accept), quiet = f.type === 'none' || f.type === 'untouched';
  const big = realms.filter((r) => r.stateSize), near = neighborRealms(h, f.id, f.year, realms);
  const top = [...f.crises].sort((x, y) => y.size - x.size).slice(0, 3).sort((x, y) => x.year - y.year);
  return {
    label: `${TYPE_NAME[f.type]}${quiet ? '' : `・迎合派 ${a}／排斥派 ${b}・対立は${strifeWord(f.strife)}`}（推定）`,
    text: `${f.year} 年の住民のうち魔族は ${sharePct(f.share, [FT.present, 0.5, FT.only])}（土地とマナから置いた推定）。${quiet ? `${f.type === 'none' ? '魔族がごく少ない' : '定住した州に魔族との接触がない'}ので、国の中の賛否は出さない`
      : `魔族と人が共に住むことへの賛否は、迎合派 ${a}・排斥派 ${b}（推定）${f.past.length ? `。今の領土の同じ土地では、迎合派は ${f.past.map((p) => `${p.year} 年に ${sidesText(p.accept)[0]}`).join('、')}` : ''}`}`,
    computed: [
      `歴史の記録（計算済み）: 直近 ${FA_WINDOW} 年の危機は ${f.crises.length} 件${top.length ? `（大きいもの ${top.length} 件: ${top.map(crisisText).join('、')}）` : ''}`,
      `歴史の記録（計算済み）: 直近 ${FA_WINDOW} 年にこの国が割れた内戦・中央崩壊・独立は ${f.splits.length} 件。${FA_SPLIT_NOTE}`,
    ],
    notes: [
      `類型の理由: ${TYPE_WHY[f.type]}（境目は仮置き）`,
      ...(quiet ? [] : [
        `迎合派 ${a} = 平時の水準 ${sharePct(f.level, [])} − 危機の後の排斥の高まり ${sharePct(f.surge, [])}。接触の年数は平均 ${Math.round(f.contactYears).toLocaleString()} 年分（共住と交易の強さで重みをつけた年数）`,
        `対立の強さ ${f.strife.toFixed(2)}（0〜1）= 勢力の近さ × 少ない側の種族の多さ。${FA_STRIFE.mid} 以上で中くらい、${FA_STRIFE.high} 以上で強い（仮置き）`,
      ]),
      '迎合派は、共住と交易の年数に比例してゆっくり増える。危機（凶作・敗戦・富の落ち込み・初接触の人口減少・疫病）では、大きさに比例して排斥派が一気に増える。鎮まった後の迎合派は危機の前より少し低く、そこからまた増える。魔族の割合が高いほど、鎮まるのは早く、危機の反動は大きい。富の落ち込みは、交易網を引き直す年（50 年ごと）には数えない',
      `どの国の領土でもなく、推定で魔族が人より多い土地のうち、国にあたる規模（魔族 ${STATE_POP / 1e4} 万人以上）は世界に ${big.length} か所。人が 1 割以下（魔族 ${pc(FT.only)} 以上）のはそのうち ${big.filter((r) => r.only).length} か所。どれも歴史の国としては成立していない`,
      ...near.slice(0, 2).map((r) => `この国と陸で接する魔族の土地（推定）: ${regionLabelOf(h, r.core)}のあたりの ${r.provinces.length} 州。魔族 ${people(r.demons)}・人 ${people(r.human)}。中心の州は ${r.since} 年から続けて、無主で魔族が人より多い`),
      `係数（仮置き）: ${FA_ASSUMPTIONS}。魔族の人口は 1 km² あたり ${DL_PER_KM2} 人を基準にした推定`,
      '「魔物・魔族との関係」の分類は、魔物の脅威と計算済みの魔族の割合だけで決めていて、危機の歴史を見ない。この推定とは別の見方なので、食い違うことがある',
      FA_NOTE,
    ],
  };
}
