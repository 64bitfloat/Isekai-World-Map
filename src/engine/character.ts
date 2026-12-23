// 地域性（Phase 3B）: 「ここに都市ができるなら、どんな性格になりやすいか」を地理の因果から導く。
// 風が吹けば桶屋が儲かる式の連鎖を、すべてシミュレーション値から組み立てる。
// Phase 3C の歴史シミュレーションでは、これが都市の特色・軍事力・交易の動機になる。
import type { World } from '../types/world';
import { RESOURCE_INFO } from './resources';
import { manaLevel } from './mana';
import { getGrid, smoothstep } from './sphere';

export interface Trait {
  id: 'fortress' | 'martial' | 'arcane' | 'sanctuary' | 'mining' | 'port' | 'granary' | 'nomad' | 'wilds';
  name: string;
  score: number;
  /** 原因 → 結果の連鎖 */
  chain: string[];
}

export const TRAIT_SHOW_THRESHOLD = 0.3;

const pct = (v: number) => `${Math.round(v * 100)}%`;
const f1 = (v: number) => v.toFixed(1);

/** 周囲 r セル以内の最大値 */
function nearbyMax(world: World, field: Float32Array, i: number, r: number): number {
  const g = getGrid();
  const x0 = i % g.W, y0 = Math.floor(i / g.W);
  let m = 0;
  for (let dy = -r; dy <= r; dy++) {
    const y = y0 + dy;
    if (y < 0 || y >= g.H) continue;
    for (let dx = -r; dx <= r; dx++) {
      const j = y * g.W + (((x0 + dx) % g.W) + g.W) % g.W;
      if (world.elevation[j] >= 0) m = Math.max(m, field[j]);
    }
  }
  return m;
}

/** 隣接セルに海があるか */
function coastal(world: World, i: number): boolean {
  const g = getGrid();
  const nb = new Int32Array(8);
  const n = g.neighbors8(i, nb);
  for (let k = 0; k < n; k++) if (world.elevation[nb[k]] < 0) return true;
  return false;
}

/** 軍事ポテンシャル（人口 × 尚武の気風）: 歴史シミュレーションの動員力の基礎 */
export function militaryPotential(world: World, i: number): number {
  const t = regionalTraits(world, i, 0).find((x) => x.id === 'martial');
  return world.ecology.capacity[i] * (1 + (t ? t.score : 0));
}

export function regionalTraits(world: World, i: number, threshold = TRAIT_SHOW_THRESHOLD): Trait[] {
  if (world.elevation[i] < 0) return [];
  const eco = world.ecology;
  const mon = world.monsters;
  const mana = world.mana;
  const hyd = world.hydrology;
  const cap = eco.capacity[i];
  const idx = mana.index[i];
  const lvl = manaLevel(idx);
  const threat = mon.threat[i];
  const agg = mon.aggression[i];
  const npp = eco.npp[i];
  const out: Trait[] = [];

  // ---- 魔境: 定住そのものが困難
  if (idx > 6 && threat > 0.8) {
    out.push({
      id: 'wilds',
      name: '魔境（定住困難）',
      score: Math.min(1, threat),
      chain: [`マナ指数 ${f1(idx)}（${lvl.name}）`, `魔物の脅威 ${pct(threat)}`, '→ 畑も家畜も守りきれない', '→ 恒久的な都市は育たず、辺境の砦や冒険者の拠点だけが置かれる'],
    });
  }

  // ---- 城塞都市
  const fortress = threat * smoothstep(3, 25, cap);
  out.push({
    id: 'fortress',
    name: '城塞都市',
    score: fortress,
    chain: [
      `魔物の生息密度 ${pct(mon.density[i])}・攻撃性 ${pct(agg)}`,
      `→ 人への脅威 ${pct(threat)}（耕地と街道が日常的に襲われる）`,
      `→ 人口 ${f1(cap)} 人/km² を養える土地なので、城壁を築く労働力がある`,
      '→ 城壁と見張り塔を巡らせた城塞都市になりやすい（守りは堅いが、周辺への拡張は遅い）',
    ],
  });

  // ---- 尚武の気風（戦闘特化）→ 軍事力
  const martial = agg * smoothstep(0.25, 0.7, threat);
  out.push({
    id: 'martial',
    name: '尚武の気風（軍事力が強い）',
    score: martial,
    chain: [
      `マナ指数 ${f1(idx)}（${lvl.name}）`,
      `一次生産 ${Math.round(npp)} g/m²/年 と${npp < 600 ? '餌が乏しい' : '餌はある'}`,
      `→ マナ過多の魔物が${npp < 600 ? '飢えて' : ''}狂暴化する（攻撃性 ${pct(agg)}）`,
      '→ 住民は日常的に魔物と戦い、戦士階級と武具の工房が育つ',
      '→ 兵の練度と動員率が高く、軍事力が強い（周辺国にとっては脅威にも傭兵の供給源にもなる）',
    ],
  });

  // ---- 魔法都市
  const crystalNear = nearbyMax(world, world.resources.manaCrystal, i, 2);
  const arcane = smoothstep(2, 5, idx) * (0.35 + 0.65 * crystalNear) * (1 - 0.7 * threat) * smoothstep(3, 15, cap);
  out.push({
    id: 'arcane',
    name: '魔法都市',
    score: arcane,
    chain: [
      `マナ指数 ${f1(idx)}（${lvl.name}: ${lvl.note}）`,
      crystalNear > 0.45 ? '→ 近くに魔石の鉱床（雨で落ちたマナが川で運ばれ、湖・三角州で結晶化）' : '→ 魔石の産出は少ない',
      threat < 0.3 ? '→ マナは濃いが魔物の脅威は抑えられ、研究に専念できる' : `→ 魔物の脅威 ${pct(threat)} が研究の足を引っ張る`,
      '→ 魔術師の学院と魔道具の工房が集まる魔法都市になりやすい',
    ],
  });

  // ---- 聖地（マナの泉）
  const spring = mana.emission[i];
  const springRef = 0.5;
  const sanctuary = smoothstep(springRef * 0.4, springRef * 1.6, spring) * (1 - 0.6 * threat);
  out.push({
    id: 'sanctuary',
    name: '聖地・巡礼地',
    score: sanctuary,
    chain: [
      `地脈の強さ ${pct(mana.ley[i])}、地表へのマナ湧出 ${f1(spring)}`,
      '→ 地下のマナが地表に噴き出す「泉」がある',
      '→ 奇跡や治癒が起こりやすく、信仰の中心・巡礼地になりやすい（宗教的権威が政治を左右する）',
    ],
  });

  // ---- 鉱山都市
  let bestRes: keyof typeof RESOURCE_INFO = 'iron';
  let bestV = 0;
  for (const k of ['copper', 'gold', 'iron', 'tin', 'manaCrystal'] as const) {
    if (world.resources[k][i] > bestV) {
      bestV = world.resources[k][i];
      bestRes = k;
    }
  }
  out.push({
    id: 'mining',
    name: `鉱山都市（${RESOURCE_INFO[bestRes].name}）`,
    score: smoothstep(0.35, 0.8, bestV) * smoothstep(0.5, 6, cap + 2),
    chain: [`${RESOURCE_INFO[bestRes].name}の鉱床（豊度 ${pct(bestV)}）`, `→ 成因: ${RESOURCE_INFO[bestRes].origin}`, '→ 鉱夫と精錬の町ができ、富を狙う勢力の争奪の的になる'],
  });

  // ---- 港湾・交易都市
  const isCoast = coastal(world, i);
  const bigRiver = hyd.flux[i] >= hyd.riverThreshold * 0.5;
  out.push({
    id: 'port',
    name: '港湾・交易都市',
    score: isCoast ? (bigRiver ? 0.9 : 0.25 + 0.5 * smoothstep(5, 40, cap)) : bigRiver ? 0.35 : 0,
    chain: [
      isCoast ? '海に面している' : '内陸',
      bigRiver ? `流量 ${Math.round(hyd.flux[i])} m³/s の川が流れる（内陸への水運路）` : 'この地点に水運路になる大きさの川はない',
      isCoast && bigRiver ? '→ 内陸と海を結ぶ結節点で、物資が集まる' : '→ 地域の物資の集散地',
      '→ 港湾・交易都市になりやすい（河口を押さえる者が流域の交易を握る）',
    ],
  });

  // ---- 穀倉地帯
  out.push({
    id: 'granary',
    name: '穀倉地帯',
    score: smoothstep(35, 80, eco.agriculture[i]),
    chain: [
      `農耕で ${f1(eco.agriculture[i])} 人/km² を養える`,
      eco.irrigable[i] ? `→ 流量 ${Math.round(hyd.flux[i])} m³/s の川の水で灌漑できる` : '→ 雨と土壌に恵まれる',
      '→ 人口が多く、国家の財政と兵站の基盤になる（だからこそ周辺から狙われる）',
    ],
  });

  // ---- 遊牧
  out.push({
    id: 'nomad',
    name: '遊牧民の地',
    score: eco.pastoral[i] > eco.agriculture[i] ? smoothstep(1.5, 5, eco.pastoral[i]) : 0,
    chain: [
      `農耕 ${f1(eco.agriculture[i])} < 牧畜 ${f1(eco.pastoral[i])} 人/km²`,
      '→ 定住農耕より家畜と移動する暮らしが合理的',
      '→ 騎馬の機動力を持ち、干ばつの年には豊かな農耕地へ南下・侵入しやすい',
    ],
  });

  return out.filter((t) => t.score >= threshold).sort((a, b) => b.score - a.score);
}
