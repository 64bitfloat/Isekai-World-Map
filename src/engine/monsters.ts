// マナ → 生態系 → 魔物（Phase 3B）
//
// 因果:
//   生物が吸収するマナ（= 大気マナ × 一次生産）→ 魔性を帯びた生物量（食物網の底辺）
//   → 魔物の生息密度（餌となる魔性生物量に比例）
//   → 狂暴化: マナが濃いのに餌（一次生産）が乏しい場所ほど、飢えたマナ過多の個体が攻撃的になる
//   → 人への脅威 = 密度 × 攻撃性。耕地・家畜を守るコストとして人口収容力を下げる
import type { World } from '../types/world';
import { Limit, type EcologyField } from './ecology';
import type { ManaField } from './mana';
import { getGrid, smoothstep } from './sphere';

export interface MonsterField {
  /** 魔性生物量（陸の中央値 = 1） */
  magicBiomass: Float32Array;
  /** 魔物の生息密度 0..1 */
  density: Float32Array;
  /** 攻撃性（狂暴化しやすさ）0..1 */
  aggression: Float32Array;
  /** 人への脅威 0..1 */
  threat: Float32Array;
}

/** 脅威が最大のとき人口収容力を何割減らすか（防衛・被害のコスト） */
export const MONSTER_CAPACITY_COST = 0.45;

export function emptyMonsters(N: number): MonsterField {
  const f = () => new Float32Array(N);
  return { magicBiomass: f(), density: f(), aggression: f(), threat: f() };
}

export function computeMonsters(world: World, eco: EcologyField, mana: ManaField): MonsterField {
  const g = getGrid();
  const N = g.N;
  const out = emptyMonsters(N);
  const vals: number[] = [];
  for (let i = 0; i < N; i++) if (world.elevation[i] >= 0 && mana.uptake[i] > 0) vals.push(mana.uptake[i]);
  vals.sort((a, b) => a - b);
  const median = vals.length ? vals[Math.floor(vals.length / 2)] : 1;
  for (let i = 0; i < N; i++) {
    if (world.elevation[i] < 0) continue;
    // 中央値は噴出量に比例するので、倍率を戻して「標準世界の中央値 = 1」で測る
    const mb = (mana.uptake[i] / (median || 1)) * Math.max(0, world.params.manaOutput);
    out.magicBiomass[i] = mb;
    out.density[i] = 1 - Math.exp(-mb / 2.5);
    // マナ過多 × 餌不足 → 狂暴化
    const saturation = smoothstep(2, 9, mana.index[i]);
    const scarcity = 1 - smoothstep(200, 1400, eco.npp[i]);
    out.aggression[i] = saturation * (0.45 + 0.55 * scarcity);
    out.threat[i] = smoothstep(0.2, 1.0, out.density[i] * (0.35 + 0.65 * out.aggression[i]) + 0.35 * out.aggression[i]);
  }
  return out;
}

/** 魔物の脅威を人口収容力に反映（安全係数と制限要因を更新） */
export function applyMonsterPressure(eco: EcologyField, mon: MonsterField): void {
  for (let i = 0; i < eco.capacity.length; i++) {
    const safety = 1 - MONSTER_CAPACITY_COST * mon.threat[i];
    eco.factors.safety[i] = safety;
    if (safety >= 1) continue;
    eco.agriculture[i] *= safety;
    eco.pastoral[i] *= safety;
    eco.capacity[i] = Math.max(eco.agriculture[i], eco.pastoral[i]) + eco.fishing[i] * (0.6 + 0.4 * safety);
    const f = eco.factors;
    const others = Math.min(f.temperature[i], f.water[i], f.soil[i], f.slope[i], f.health[i]);
    if (safety < 0.85 && safety < others) eco.limit[i] = Limit.Monster;
  }
}
