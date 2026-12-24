// 次の作業 49 周目（docs/fix-report.md 次の作業 49 周目）: 魔石の国際売買の決め方。歴史の計算（history.ts の crystalStep）が使う。乱数は使わない。
//
// 期間 = 1 ターン（10 年）。期間の初めの領土・人口・備蓄・富と、その時の交易網（50 年ごとの記録のうち最後のもの）で決める。採掘の後、配分の前に行う。
//   (1) 売る側: 自国の採掘と備蓄で、その期間の産業と軍事の需要を満たせる国。売りに出す量 = 掘っていない採掘能力 + 需要を引いた後の備蓄のうち、平時の需要の keepYears 年分を超える分
//   (2) 買う側: 自国の採掘と備蓄で需要に足りない国。届く量が不足分までしか買わない（備蓄を積むためには買わない）
//   (3) 道: 交易網の区間だけをたどる最短の道。日数は交易網の計算と同じ（近海は移動日数の半分、陸は 移動日数 × (1 + 2 × 障壁)、外洋は帆走の日数の半分）。maxDays 日まで
//       売る国か買う国と hostileYears 年以内に戦った国とは売買せず、その領内も通らない。通る国どうしの戦い・領海・通行の許しは見ない
//   (4) 運ぶ間に失われる量 = 送り出した量 × (1 − exp(−lossPerDay × 日数))。買う側の負担（送り出した量に払い、届いた量だけを使える）
//   (5) 対価 = price × 送り出した量 ÷ 10 年。単位は 1 年あたりの富（通行税・魔導産業の富と同じ）。買う側が払えるのは、前のターンの富の budget 倍まで。値段は動かない
//   (6) 取り合い: 日数の短い組から順に、売る側の残り・買う側の不足・払える分のうち最小の量で決める（同じ日数なら国の番号の小さい順）。使った分は残りから引くので、同じ魔石を二度数えない
import { MinHeap } from './hydrology';

/** 係数はすべて仮置き（史料との照合なし） */
export const CT = {
  /** 売った後も手元に残す備蓄 [平時の需要の年数]。1 ターン = 10 年分 */
  keepYears: 10,
  /** この年数以内に戦った相手には売らない（技術の広がり・交易の道の推定と同じ値） */
  hostileYears: 20,
  /** 運ぶ日数の上限（交易網の計算の上限と同じ値） */
  maxDays: 400,
  /** 1 日に失われる割合 */
  lossPerDay: 0.0025,
  /** 値段: 平時の 100 万人分の需要を 1 年まかなう魔石 = 富 0.1（1 年あたり） */
  pricePerMillion: 0.1,
  /** 買うのに使える、前のターンの富の割合 */
  budget: 0.2,
} as const;
export type CrystalTradeParams = { [K in keyof typeof CT]: number };

/** 1 件の売買（1 ターンの合計）。届いた量 = sent − lost */
export interface CrystalDeal {
  from: number;
  to: number;
  days: number;
  /** 送り出した量・運ぶ間に失われた量 [マナ / ターン] */
  sent: number;
  lost: number;
  /** 対価 [富。1 年あたり] */
  pay: number;
}
export interface CrystalSeller { id: number; offer: number }
export interface CrystalBuyer { id: number; lack: number; /** 払える上限 [富。1 年あたり] */ purse: number }

export const lossShare = (days: number, p: Pick<CrystalTradeParams, 'lossPerDay'> = CT): number => 1 - Math.exp(-p.lossPerDay * days);

/** 交易網の上の最短の道。next = 州 → 隣の州と日数、foes = 国 → 最近戦った国 */
export interface CrystalRoads { owner: ArrayLike<number>; next: readonly (readonly { to: number; days: number }[])[]; foes: ReadonlyMap<number, ReadonlySet<number>> }
const NONE: ReadonlySet<number> = new Set();

/** 国 id の領内から、avoid の国の領内を通らずに行ける国 → 日数と、道の上で通る国 */
export function crystalWalk(r: CrystalRoads, id: number, avoid: ReadonlySet<number>, maxDays: number = CT.maxDays): Map<number, { days: number; through: Set<number> }> {
  const n = r.owner.length, d = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), done = new Uint8Array(n), heap = new MinHeap(), out = new Map<number, { days: number; through: Set<number> }>();
  for (let i = 0; i < n; i++) if (r.owner[i] === id && r.next[i].length) { d[i] = 0; heap.push(0, i); }
  while (heap.size > 0) {
    const u = heap.pop();
    if (done[u]) continue;
    done[u] = 1;
    const o = r.owner[u];
    if (o >= 0 && o !== id && !out.has(o)) {
      const through = new Set<number>();
      for (let c = prev[u]; c >= 0; c = prev[c]) if (r.owner[c] >= 0 && r.owner[c] !== id && r.owner[c] !== o) through.add(r.owner[c]);
      out.set(o, { days: d[u], through });
    }
    for (const e of r.next[u]) {
      const nd = d[u] + e.days;
      if (nd > maxDays || nd >= d[e.to] || avoid.has(r.owner[e.to])) continue;
      d[e.to] = nd; prev[e.to] = u;
      heap.push(nd, e.to);
    }
  }
  return out;
}

/** (3) 売る国と買う国の組と日数。両国の敵の領内を避ける。hostile = false なら敵対を見ない（売れなかった理由を調べるため） */
export function crystalPairs(r: CrystalRoads, sellers: readonly number[], buyers: readonly number[], p: CrystalTradeParams = CT, hostile = true): { from: number; to: number; days: number }[] {
  const out: { from: number; to: number; days: number }[] = [];
  for (const a of sellers) {
    const fa = hostile ? r.foes.get(a) ?? NONE : NONE, base = crystalWalk(r, a, fa, p.maxDays);
    for (const b of buyers) {
      const hit = base.get(b);
      if (a === b || !hit) continue;
      const fb = hostile ? r.foes.get(b) ?? NONE : NONE;
      if (fb.has(a)) continue;
      const days = [...hit.through].some((o) => fb.has(o)) ? crystalWalk(r, a, new Set([...fa, ...fb]), p.maxDays).get(b)?.days : hit.days;
      if (days !== undefined) out.push({ from: a, to: b, days });
    }
  }
  return out;
}

/** 引き算の誤差で残る量（比）。これ以下の売買はしない */
const DUST = 1e-9;
/** (4)〜(6)。pricePerMana = 1 年に 1 マナを買うときの富、turn = 1 ターンの年数 */
export function settleCrystal(sellers: readonly CrystalSeller[], buyers: readonly CrystalBuyer[], pairs: readonly { from: number; to: number; days: number }[], pricePerMana: number, turn: number, p: CrystalTradeParams = CT): CrystalDeal[] {
  const left = new Map(sellers.map((s) => [s.id, s.offer])), want = new Map(buyers.map((b) => [b.id, { ...b }])), offer = new Map(left), out: CrystalDeal[] = [];
  for (const x of [...pairs].sort((a, b) => a.days - b.days || a.from - b.from || a.to - b.to)) {
    const have = left.get(x.from)!, b = want.get(x.to)!, loss = lossShare(x.days, p);
    const sent = Math.min(have, b.lack / (1 - loss), (b.purse * turn) / pricePerMana);
    if (!(sent > DUST * offer.get(x.from)!)) continue;
    const pay = (pricePerMana * sent) / turn;
    left.set(x.from, have - sent);
    b.lack = Math.max(0, b.lack - sent * (1 - loss)); b.purse = Math.max(0, b.purse - pay);
    out.push({ ...x, sent, lost: sent * loss, pay });
  }
  return out;
}

/** 決めた対価 pay のうち、買った国の富から引けなかった分 [富。1 年あたり]（読み取り用。次の作業 50 周目）。settled = 富に入った額（買った国は負。Snapshot.crystalIncome）。単精度の記録の丸めは 0 とみなす */
export const unpaidOf = (pay: number, settled: number): number => { const d = pay + Math.min(0, settled); return d > 1e-6 * pay ? d : 0; };
