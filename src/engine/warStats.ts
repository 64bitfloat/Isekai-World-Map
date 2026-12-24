// 戦争と大国の分布の計測（次の作業 44 周目。測定だけ）: 攻撃側の勝率・最大の国の面積の割合・大国の寿命・連戦。
// 記録を数えるだけで、歴史の判定には使わない。偏りの理由や、勝つほど強くなるかどうかの判断は書かない（数だけを返す）。
// 数え方の注意: 1 つの戦争は種類 war の出来事 1 件。講和の後の併合（transferOf で戦争と結ばれた記録）と服属は、同じ戦争の結果の記録なので戦争として数えない
import { HISTORY_STEP, LARGE_STATE, snapshotAt, type HistEvent, type History } from './history';
import { conquestState } from './nationCohesion';
import { provinceAreas } from './mapStatus';

/** 仮置きの値: 連戦とみなす間隔・戦争の回数を数える期間・勝敗の後を見る間隔 [年]、面積で見た大国の下限（陸に占める割合） */
export const WS = { chainGap: 20, window: 50, after: 50, bigShare: 0.05 } as const;

export interface War {
  /** h.events の番号 */
  event: number;
  year: number;
  attacker: number;
  defender: number;
  win: boolean;
  /** 記録にある攻撃側の勝利確率 */
  p: number;
  /** 戦争の直前の攻撃側の征服の勢い */
  momentum: number;
  /** 直前までの、攻撃側が攻めた戦争の連勝の数 */
  streak: number;
}

const factOf = (e: HistEvent, label: string) => e.facts?.find((f) => f.label === label)?.value ?? NaN;

/** 戦争の一覧。同じ出来事を二度数えない（出来事の ID で確かめ、同じ年・同じ攻撃側の二重記録があれば例外にする: 1 ターンに攻めるのは 1 回だけ） */
export function warList(h: History, year: number): War[] {
  const out: War[] = [], ids = new Set<string>(), once = new Set<string>(), streak = new Map<number, number>();
  h.events.forEach((e, k) => {
    if (e.kind !== 'war' || e.year > year || !e.roles) return;
    const { attacker, defender } = e.roles, id = e.id ?? `#${k}`, key = `${e.year}:${attacker}`;
    if (ids.has(id) || once.has(key)) throw new Error(`戦争の二重の記録: ${id} ${key}`);
    ids.add(id); once.add(key);
    const s = streak.get(attacker) ?? 0, win = e.success === true;
    out.push({ event: k, year: e.year, attacker, defender, win, p: factOf(e, '攻撃側の勝利確率'), momentum: factOf(e, '攻撃側の征服の勢い（戦前）'), streak: s });
    streak.set(attacker, win ? s + 1 : 0);
  });
  return out;
}

export interface Rate { n: number; win: number }
const rate = (ws: War[]): Rate => ({ n: ws.length, win: ws.filter((w) => w.win).length });

/** 最大の国（その年の記録で陸の面積が最も大きい国）。国がなければ id = -1 */
export interface Top { year: number; id: number; share: number }
function landShares(h: History, year: number): Map<number, number> {
  const o = snapshotAt(h, year).owner, A = provinceAreas(h), land = A.reduce((a, b) => a + b, 0), m = new Map<number, number>();
  for (let i = 0; i < o.length; i++) if (o[i] >= 0) m.set(o[i], (m.get(o[i]) ?? 0) + A[i] / land);
  return m;
}

/** 大国の寿命の 1 件。end が null なら計算済みの最後の年まで続いている（打ち切り） */
export interface Life { id: number; from: number; end: number | null; years: number }

export interface WarDistribution {
  year: number;
  /** 戦争として数えなかった、同じ戦争の結果の記録（講和の後の併合・服属） */
  excluded: { peaceAnnex: number; submit: number };
  wars: War[];
  attack: Rate;
  /** 記録にある勝利確率の平均（勝率の期待値） */
  expected: number;
  /** 500 年ごとの勝率 */
  byEra: { from: number; to: number; rate: Rate }[];
  /** 直前までの連勝の数（0・1・2・3 以上）ごと / 戦前の勢い（0.15 未満・〜0.5・〜1・1 以上）ごと */
  byStreak: Rate[];
  byMomentum: Rate[];
  /** 攻めた後 WS.after 年の、攻めた国の面積の割合の変化（陸に占める割合の差の平均）と、国が残った数。勝ち・負け別。見る年が記録の外の戦争は入れない */
  after: { win: { n: number; alive: number; delta: number }; loss: { n: number; alive: number; delta: number } };
  tops: Top[];
  /** 最大の国の交代の数（前の記録と違う国が最大になった） */
  topChanges: number;
  /** 区画が LARGE_STATE 以上になった国の、成立から滅亡まで（国の寿命） */
  largeLives: Life[];
  /** 区画が LARGE_STATE 以上であり続けた期間（1 つの国に何度もありうる） */
  largeSpells: Life[];
  /** 陸の WS.bigShare 以上を持ち続けた期間 */
  bigSpells: Life[];
  /** 国ごとの、任意の WS.window 年に関わった戦争（攻守とも）の最多の回数。攻めた分だけの最多も */
  busiest: { id: number; wars: number; attacks: number }[];
  /** 連戦の長さ（前の戦争から WS.chainGap 年以内に次の戦争がある列の、戦争の数）。攻守とも / 攻めた分だけ */
  chains: number[];
  attackChains: number[];
}

const chainsOf = (years: number[]) => {
  const out: number[] = [];
  years.forEach((y, k) => { if (k > 0 && y - years[k - 1] <= WS.chainGap) out[out.length - 1]++; else out.push(1); });
  return out;
};
const busiestOf = (years: number[]) => years.reduce((m, y, k) => { let j = k; while (j >= 0 && years[j] > y - WS.window) j--; return Math.max(m, k - j); }, 0);

export function warDistribution(h: History, year: number): WarDistribution {
  const y1 = snapshotAt(h, year).year, wars = warList(h, y1), excluded = { peaceAnnex: 0, submit: 0 };
  for (const e of h.events) if (e.kind === 'annex' && e.year <= y1) { if (e.outcome?.how === 'submit') excluded.submit++; else if (e.outcome?.how === 'peaceAnnex') excluded.peaceAnnex++; }
  const shares: Map<number, number>[] = [], tops: Top[] = [];
  const spell = () => ({ open: new Map<number, number>(), out: [] as Life[] }), large = spell(), big = spell(), everLarge = new Set<number>();
  const track = (t: ReturnType<typeof spell>, on: Set<number>, y: number) => {
    for (const [id, from] of t.open) if (!on.has(id)) { t.out.push({ id, from, end: y, years: y - from }); t.open.delete(id); }
    for (const id of on) if (!t.open.has(id)) t.open.set(id, y);
  };
  for (let y = 0; y <= y1; y += HISTORY_STEP) {
    const m = landShares(h, y), count = new Map<number, number>();
    for (const o of snapshotAt(h, y).owner) if (o >= 0) count.set(o, (count.get(o) ?? 0) + 1);
    shares.push(m);
    let id = -1, share = 0;
    for (const [k, v] of m) if (v > share || (v === share && k < id)) { id = k; share = v; }
    tops.push({ year: y, id, share });
    const L = new Set([...count].filter(([, n]) => n >= LARGE_STATE).map(([k]) => k));
    L.forEach((k) => everLarge.add(k));
    track(large, L, y);
    track(big, new Set([...m].filter(([, v]) => v >= WS.bigShare).map(([k]) => k)), y);
  }
  const close = (t: ReturnType<typeof spell>): Life[] => [...t.out, ...[...t.open].map(([id, from]) => ({ id, from, end: null, years: y1 - from }))];
  const after = { win: { n: 0, alive: 0, delta: 0 }, loss: { n: 0, alive: 0, delta: 0 } };
  for (const w of wars) {
    const a = w.year - HISTORY_STEP, b = w.year + WS.after;
    if (a < 0 || b > y1) continue;
    const g = after[w.win ? 'win' : 'loss'], v = shares[b / HISTORY_STEP].get(w.attacker) ?? 0;
    g.n++; if (v > 0) g.alive++; g.delta += v - (shares[a / HISTORY_STEP].get(w.attacker) ?? 0);
  }
  for (const g of [after.win, after.loss]) g.delta /= Math.max(1, g.n);
  const both = new Map<number, number[]>(), atk = new Map<number, number[]>();
  const add = (m: Map<number, number[]>, id: number, y: number) => { const l = m.get(id); if (l) l.push(y); else m.set(id, [y]); };
  for (const w of wars) { add(both, w.attacker, w.year); add(both, w.defender, w.year); add(atk, w.attacker, w.year); }
  const eras: WarDistribution['byEra'] = [];
  for (let f = 0; f < y1; f += 500) eras.push({ from: f, to: Math.min(y1, f + 500), rate: rate(wars.filter((w) => w.year > f && w.year <= f + 500)) });
  const mom = [-Infinity, 0.15, 0.5, 1, Infinity];
  return {
    year: y1, excluded, wars, attack: rate(wars), expected: wars.reduce((a, w) => a + w.p, 0) / Math.max(1, wars.length), byEra: eras,
    byStreak: [0, 1, 2, 3].map((k) => rate(wars.filter((w) => (k < 3 ? w.streak === k : w.streak >= 3)))),
    byMomentum: [0, 1, 2, 3].map((k) => rate(wars.filter((w) => w.momentum >= mom[k] && w.momentum < mom[k + 1]))),
    after, tops, topChanges: tops.filter((t, k) => k > 0 && t.id >= 0 && tops[k - 1].id >= 0 && t.id !== tops[k - 1].id).length,
    largeLives: [...everLarge].sort((a, b) => a - b).map((id) => { const p = h.polities[id], end = p.fell !== null && p.fell <= y1 ? p.fell : null; return { id, from: p.founded, end, years: (end ?? y1) - p.founded }; }),
    largeSpells: close(large), bigSpells: close(big),
    busiest: [...both].map(([id, ys]) => ({ id, wars: busiestOf(ys), attacks: busiestOf(atk.get(id) ?? []) })),
    chains: [...both.values()].flatMap(chainsOf), attackChains: [...atk.values()].flatMap(chainsOf),
  };
}

/** 寿命の中央値（カプラン・マイヤー法。最後の年まで続くものは「それ以上」として扱う）。半分が終わらなければ null */
export function medianLife(lives: readonly Life[], q = 0.5): number | null {
  const ys = [...new Set(lives.filter((l) => l.end !== null).map((l) => l.years))].sort((a, b) => a - b);
  let s = 1;
  for (const y of ys) {
    s *= 1 - lives.filter((l) => l.end !== null && l.years === y).length / lives.filter((l) => l.years >= y).length;
    if (s <= 1 - q + 1e-12) return y;
  }
  return null;
}
/** 分位点（小さい順の、下から q の位置の値。空なら NaN）。偶数個の中央（q = 0.5）は、中央 2 つのうち小さい方になる（6 個なら 3 番目）。少ない個数の比較には middleMean も使う */
export const quantile = (xs: readonly number[], q: number): number => {
  const v = [...xs].sort((a, b) => a - b);
  return v.length ? v[Math.min(v.length - 1, Math.max(0, Math.ceil(q * v.length) - 1))] : NaN;
};
/** 中央値（偶数個なら中央 2 つの値の平均。空なら NaN）。少ないシードの比較用（50 周目の P2-3） */
export const middleMean = (xs: readonly number[]): number => {
  const v = [...xs].sort((a, b) => a - b), m = v.length >> 1;
  return v.length % 2 ? v[m] : v.length ? (v[m - 1] + v[m]) / 2 : NaN;
};
/** 作り直した勢いと、戦争の記録の勢いの差の最大（測定の前提の確認） */
export function momentumGap(h: History, year: number): number {
  let gap = 0;
  conquestState(h, year, (e, s) => { if (e.kind === 'war' && e.roles) gap = Math.max(gap, Math.abs(s.momentum[e.roles.attacker] - factOf(e, '攻撃側の征服の勢い（戦前）'))); });
  return gap;
}
