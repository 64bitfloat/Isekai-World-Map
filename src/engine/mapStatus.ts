// 地図の見せ方のための分類（第 3 ラウンド §6・§7）。どちらも履歴のスナップショットから計算するだけで、歴史の計算には影響しない。
import { STATE_POP, politiesAt, snapshotAt, type History } from './history';

// ------------------------------------------------------------------ §6 空白地帯の内訳
/**
 * 国に属さない陸の州の分類。歴史の計算の条件と同じ基準で分ける:
 * - empty: 人口収容力がない（氷床・魔境など）。定住できない
 * - forager: 農耕がまだ届いていない（遊牧適地を除く）。狩猟採集の人々だけが住む
 * - pending: 農耕（または遊牧）があり、障壁の低い国境で国と接している。独立の建国はできず（建国の条件）、
 *   国の統治の到達範囲に入れば取り込まれる（服属の条件）
 * - stateless: 農耕（または遊牧）があり人口もいるが、国と接しておらず、建国に必要な人口に達していない
 */
export type BlankKind = 'empty' | 'forager' | 'pending' | 'stateless';

export const BLANK_INFO: Record<BlankKind, { name: string; note: string; color: [number, number, number] }> = {
  stateless: { name: '無主（人口あり）', note: `農耕・遊牧の人々が住むが、建国に必要な人口 ${STATE_POP / 10000} 万に達していない`, color: [196, 128, 40] },
  pending: { name: '服属待ち', note: '国と障壁の低い国境で接している。独立の建国はできず、統治の到達範囲に入れば取り込まれる', color: [128, 70, 150] },
  forager: { name: '農耕未到達', note: '農耕がまだ伝わっていない（狩猟採集の人々）', color: [70, 120, 70] },
  empty: { name: '無人', note: '人口収容力がない（氷床・魔境など）', color: [110, 110, 110] },
};

/** 州ごとの空白地帯の分類（国に属する州と海は null） */
export function blankStatus(h: History, year: number): (BlankKind | null)[] {
  const s = snapshotAt(h, year);
  const P = h.map.provinces;
  return P.map((p, i) => {
    if (s.owner[i] >= 0) return null;
    if (p.capacity <= 0) return 'empty';
    const a = h.agricultureYear[i];
    const farming = !Number.isNaN(a) && a <= year;
    if (!farming && !p.nomadic) return 'forager';
    if (p.links.some((l) => s.owner[l.to] >= 0 && l.barrier < 0.6)) return 'pending';
    return 'stateless';
  });
}

export function blankCounts(h: History, year: number): Record<BlankKind, { provinces: number; population: number }> {
  const s = snapshotAt(h, year);
  const out = { empty: { provinces: 0, population: 0 }, forager: { provinces: 0, population: 0 }, pending: { provinces: 0, population: 0 }, stateless: { provinces: 0, population: 0 } };
  blankStatus(h, year).forEach((k, i) => {
    if (!k) return;
    out[k].provinces++;
    out[k].population += s.population[i];
  });
  return out;
}

// ------------------------------------------------------------------ §7 主要国と小国
export type PolityTier = 'major' | 'middle' | 'minor';

/** 主要国の数: その年の国の数の 1 割（最低 5、最大 12） */
export const majorCount = (states: number) => Math.min(12, Math.max(5, Math.ceil(states * 0.1)));
/** 小国: 州の数がこれ以下 */
export const MINOR_PROVINCES = 3;

/**
 * 主要国 = 人口の順位か州の数の順位が上位（その年の国の数の 1 割、最低 5・最大 12）。
 * 小国 = 主要国でなく、州の数が 3 以下。残りは中規模の国
 */
export function polityTiers(h: History, year: number): Map<number, PolityTier> {
  const list = politiesAt(h, year);
  const k = majorCount(list.length);
  const byPop = new Set(list.slice(0, k).map((x) => x.id));
  const byProv = new Set([...list].sort((a, b) => b.provinces - a.provinces || b.population - a.population).slice(0, k).map((x) => x.id));
  const out = new Map<number, PolityTier>();
  for (const x of list) out.set(x.id, byPop.has(x.id) || byProv.has(x.id) ? 'major' : x.provinces <= MINOR_PROVINCES ? 'minor' : 'middle');
  return out;
}

export const TIER_NAME: Record<PolityTier, string> = { major: '主要国', middle: '中規模の国', minor: '小国' };
