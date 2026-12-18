// 拡大時に現れる小規模地形の表示ランク（描画側のフィルタのみ。エンジンの生成物は変えない）
//  rank 0: 全体図から見える（主山脈・大河）
//  rank 1: 中拡大でフェードイン（二次地形の大きめの山地記号・中河川）
//  rank 2: 大拡大でフェードイン（二次地形の小さな山地記号・小河川）
// ランクは流量・隆起量の世界内の分位点で決める（シードによらず、各ランクの数の割合が揃う）。
// 湖のランク表示は未実施（湖はラスタの地形画像に焼き込んでおり、その解像度が画面の画素密度で変わるため。docs/fix-report.md）
import type { World } from '../types/world';
import { getGrid } from '../engine/sphere';

/** 表示ランクの係数（仮置き） */
export const DISPLAY_RANK = {
  /** rank 1 が現れ始める・出そろう拡大率 */
  midZoom: [1.6, 2.4] as [number, number],
  /** rank 2 が現れ始める・出そろう拡大率 */
  highZoom: [3.2, 4.8] as [number, number],
  /** 川の区間（流量）の分位点: これより上が rank 0、[1] より上が rank 1、残りが rank 2 */
  riverQ: [0.55, 0.25] as [number, number],
  /** 二次地形の山地記号（隆起量）の分位点: これより上が rank 1、残りが rank 2 */
  markQ: 0.5,
  /** 山地記号の候補: 周囲 (2r+1)×(2r+1) セルで二次隆起が最大のセルだけ（記号の密度を抑える） */
  markRadius: 2,
};

/** ランクの見え方 0..1（拡大率 zoom に応じてフェードイン。rank 0 は常に 1） */
export function rankAlpha(rank: number, zoom: number): number {
  if (rank <= 0) return 1;
  const [a, b] = rank === 1 ? DISPLAY_RANK.midZoom : DISPLAY_RANK.highZoom;
  if (zoom <= a) return 0;
  if (zoom >= b) return 1;
  return (zoom - a) / (b - a);
}

/** 値の配列の分位点（q は 0..1。空なら 0） */
export function quantile(values: ArrayLike<number>, q: number): number {
  const n = values.length;
  if (!n) return 0;
  const s = Float64Array.from(values).sort();
  return s[Math.min(n - 1, Math.max(0, Math.floor(q * (n - 1))))];
}

/** 川の区間の流量 → ランクを決める閾値（world ごとに一度。全区間の流量の分位点） */
export function riverRankThresholds(world: World): [number, number] {
  const flux: number[] = [];
  for (const seg of world.hydrology.rivers) for (let k = 0; k < seg.flux.length; k++) flux.push(seg.flux[k]);
  return [quantile(flux, DISPLAY_RANK.riverQ[0]), quantile(flux, DISPLAY_RANK.riverQ[1])];
}

export function riverRank(flux: number, t: [number, number]): number {
  return flux >= t[0] ? 0 : flux >= t[1] ? 1 : 2;
}

export interface SecondaryMark {
  cell: number;
  genesis: number;
  uplift: number;
  rank: 1 | 2;
}

const markCache = new WeakMap<World, SecondaryMark[]>();

/**
 * 二次地形の山地記号の位置とランク（地形モデル 3 の世界だけ。ほかは空）。
 * 陸で成因タグのあるセルのうち、周囲で二次隆起が最大のセルを記号の位置とし、隆起量の分位点で rank 1・2 に分ける
 */
export function secondaryMarks(world: World): SecondaryMark[] {
  const hit = markCache.get(world);
  if (hit) return hit;
  const sec = world.secondary;
  const out: SecondaryMark[] = [];
  if (sec) {
    const g = getGrid();
    const R = DISPLAY_RANK.markRadius;
    for (let i = 0; i < g.N; i++) {
      const t = sec.genesis[i];
      if (!t || world.elevation[i] < 0 || world.hydrology.lake[i]) continue;
      const u = sec.uplift[i];
      const gx = i % g.W, gy = (i - gx) / g.W;
      let isMax = true;
      for (let dy = -R; dy <= R && isMax; dy++) {
        const yy = gy + dy;
        if (yy < 0 || yy >= g.H) continue;
        for (let dx = -R; dx <= R; dx++) {
          if (!dx && !dy) continue;
          const j = yy * g.W + (((gx + dx) % g.W) + g.W) % g.W;
          // 同じ値は index の小さい方を採る（決定論）
          if (sec.uplift[j] > u || (sec.uplift[j] === u && j < i)) { isMax = false; break; }
        }
      }
      if (isMax) out.push({ cell: i, genesis: t, uplift: u, rank: 2 });
    }
    const q = quantile(out.map((m) => m.uplift), DISPLAY_RANK.markQ);
    for (const m of out) m.rank = m.uplift >= q ? 1 : 2;
  }
  markCache.set(world, out);
  return out;
}
