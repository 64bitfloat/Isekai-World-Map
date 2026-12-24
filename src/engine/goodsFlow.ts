// 交易品の流れ（地図の矢印）: 計算した塩の輸送（salt.ts の balanceSalt）を、州と州の区間ごとの流量にまとめる。
//
// 計算値: 産地ごとの輸送（shipments: 産地 → 州の量と経路）。区間の流量は、各輸送の量をその経路の区間に載せた合計。
// 産地別の記録がない古いデータだけ、受け取った量の合計を最も多く受け取った産地の経路に載せる推定（method = approx）。
// 魔石は国ごとの共通の備蓄で配り、国どうしの売買も国と国の間の量だけの計算（州から州への輸送は計算していない）なので、流れは描かない。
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
  /** exact = 産地ごとの輸送量をその経路に載せた（計算値）/ approx = 受け取った量の合計を最も多く受け取った産地の経路に載せた推定（産地別の記録がない古いデータ） */
  method: 'exact' | 'approx';
  note: string;
}

/** 地図に描く区間の上限（流量の多い順）と、描く最小の流量（最大の区間に対する比） */
export const FLOW_DRAW_MAX = 400;
export const FLOW_DRAW_MIN_RATIO = 0.01;

export const GOODS_FLOW_NOTE =
  '塩の流れ: 産地ごとの輸送量（計算値）を、その産地からの経路（計算値）の区間に載せた合計。魔石は国ごとの備蓄と国どうしの売買の計算で、州の間の輸送は計算していないので描かない。';
export const GOODS_FLOW_APPROX_NOTE =
  '塩の流れ（推定）: 産地別の記録がないので、各州が受け取った量の合計を、最も多く受け取った産地の経路に全量載せた推定。2 つ目以降の産地の経路は描かない。';
/** 地図の凡例に常に出す注記（描いた区間は一部だけ） */
export const goodsFlowLegend = (fl: GoodsFlow, drawn: number): string =>
  `${fl.method === 'exact' ? '産地別の輸送量を経路に載せた合計（計算値）' : '最大産地の経路へ全輸入量を載せた推定'}・一部の区間のみ（流量の多い上位 ${FLOW_DRAW_MAX} 区間で最大の ${Math.round(FLOW_DRAW_MIN_RATIO * 100)}% 以上。全 ${fl.edges.length} 区間のうち ${drawn} 区間を描画）`;
/** 描く区間（地図と凡例で共通） */
export function drawnEdges(fl: GoodsFlow): FlowEdge[] {
  if (!fl.edges.length) return [];
  const maxT = fl.edges[0].tons;
  const out: FlowEdge[] = [];
  for (const e of fl.edges.slice(0, FLOW_DRAW_MAX)) { if (e.tons / maxT < FLOW_DRAW_MIN_RATIO) break; out.push(e); }
  return out;
}

const cache = new WeakMap<History, Map<number, GoodsFlow>>();

/** その年の塩の流れ（区間ごとの流量。多い順）。産地別の輸送の記録があればそれを使う */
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
  const put = (path: readonly number[], q: number) => {
    for (let k = 0; k + 1 < path.length; k++) {
      const key = `${path[k]}>${path[k + 1]}`;
      const e = seg.get(key);
      if (e) e.tons += q;
      else seg.set(key, { from: path[k], to: path[k + 1], tons: q });
    }
  };
  const exact = Array.isArray(s.shipments);
  if (exact) {
    for (const x of s.shipments) { if (!(x.tons > 0) || x.path.length < 2) continue; total += x.tons; put(x.path, x.tons); }
  } else {
    for (const [i, path] of s.route) {
      const q = s.imported[i];
      if (!(q > 0) || path.length < 2) continue;
      total += q;
      put(path, q);
    }
  }
  const edges = [...seg.values()].sort((a, b) => b.tons - a.tons || a.from - b.from || a.to - b.to);
  const out: GoodsFlow = { good: 'salt', year: te.year, edges, total, method: exact ? 'exact' : 'approx', note: exact ? GOODS_FLOW_NOTE : GOODS_FLOW_APPROX_NOTE };
  m.set(te.year, out);
  return out;
}
