// ゲームのフェーズ 1（惑星づくり）の確定。シード・惑星パラメータと、そこから大陸図を作った操作の順を記録し、
// 同じ大陸図をいつでも作り直せるようにする。フェーズ 2 はこの大陸図を固定して歴史だけを動かす。
import { DEFAULT_PARAMS, type World, type WorldParams } from '../types/world';
import { advanceDeepTime, generateWorld, recalibrateWorld } from './world';

/** 大陸図を作った操作: 地質時間を進める / 惑星パラメータを変えて再計算 */
export type Phase1Op = { op: 'deep' } | { op: 'recalibrate'; params: Partial<WorldParams> };

export interface Phase1Spec {
  params: WorldParams;
  ops: Phase1Op[];
}

export const newPhase1 = (params: Partial<WorldParams> = {}): Phase1Spec => ({ params: { ...DEFAULT_PARAMS, ...params }, ops: [] });

/** 操作の記録から大陸図を作り直す（同じ記録なら同じ大陸図） */
export function buildPhase1(spec: Phase1Spec): World {
  let w = generateWorld(spec.params);
  for (const o of spec.ops) w = o.op === 'deep' ? advanceDeepTime(w) : recalibrateWorld(w, o.params);
  return w;
}
