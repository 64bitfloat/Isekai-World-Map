// 交易品の流れ（地図の矢印）: 計算した塩の輸送（salt.ts の balanceSalt）を、州と州の区間ごとの流量にまとめる。
//
// 計算値: 各州が受け取った塩の量（imported）と、最も多く受け取った産地からの経路（route）。
// 近似: 州が受け取った量の合計を、最も多く受け取った産地の経路に載せる（2 つ目以降の産地の経路は記録していないため）。
// 魔石は国ごとの共通の備蓄で配る計算（州から州への輸送は計算していない）なので、流れは描かない。
import { tradeAt, type History } from './history';

export interface FlowEdge {
  /** 送り出す側の州 */
  from: number;
  /** 受け取る側の州 */
  to: number;
  /** この区間を通る塩の量 [t/年] */
  tons: number;
}

export interface GoodsFlow {
  good: 'salt';
  /** 流れの記録の年（交易網の更新の年） */
  year: number;
  edges: FlowEdge[];
  /** 輸送された塩の総量 [t/年]（受け取った量の合計） */
  total: number;
  note: string;
}

export const GOODS_FLOW_NOTE =
  '塩の流れ: 各州が受け取った量（計算値）を、最も多く受け取った産地からの経路（計算値）に載せた近似。2 つ目以降の産地の経路は描かない。魔石は国ごとの備蓄で配る計算で、州の間の輸送は計算していないので描かない。';

const cache = new WeakMap<History, Map<number, GoodsFlow>>();

/** その年の塩の流れ（区間ごとの流量。多い順） */
export function saltFlows(h: History, year: number): GoodsFlow | null {
  if (!h.trade.length) return null;
  const te = tradeAt(h, year);
  let m = cache.get(h);
  if (!m) { m = new Map(); cache.set(h, m); }
  const hit = m.get(te.year);
  if (hit) return hit;
  const s = te.salt;
  const seg = new Map<string, FlowEdge>();
  let total = 0;
  for (const [i, path] of s.route) {
    const q = s.imported[i];
    if (!(q > 0) || path.length < 2) continue;
    total += q;
    for (let k = 0; k + 1 < path.length; k++) {
      const key = `${path[k]}>${path[k + 1]}`;
      const e = seg.get(key);
      if (e) e.tons += q;
      else seg.set(key, { from: path[k], to: path[k + 1], tons: q });
    }
  }
  const edges = [...seg.values()].sort((a, b) => b.tons - a.tons || a.from - b.from || a.to - b.to);
  const out: GoodsFlow = { good: 'salt', year: te.year, edges, total, note: GOODS_FLOW_NOTE };
  m.set(te.year, out);
  return out;
}
