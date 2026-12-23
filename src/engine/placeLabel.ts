// 区画の表示名（次の作業 41 周目。表示だけ）: 地名・立地・緯度と経度・区画の番号。
// 地名と「沿岸・緯度」だけでは、同じ緯度の別の区画が同じ書き方になる。番号はこの地図の中で 1 つだけなので、必ず区別できる
import { cityOf, buildGazetteer } from './gazetteer';
import { snapshotAt, type History } from './history';
import { getGrid } from './sphere';

const deg = (v: number, pos: string, neg: string) => `${Math.abs(Math.round(v))}°${v >= 0 ? pos : neg}`;
/** 緯度と経度（度。区画の中心） */
export function placeCoords(h: Pick<History, 'map'>, p: number): string {
  const g = getGrid(), c = h.map.provinces[p].center;
  return `${deg(g.latDeg(c), 'N', 'S')} ${deg(g.lonDeg(c), 'E', 'W')}`;
}
/** nameOf は、町の名前の画面での呼び名（改名）。町の名前がない区画は立地で呼ぶ */
export function placeLabel(h: History, p: number, year: number, nameOf: (p: number, name: string) => string = (_, n) => n): string {
  const P = h.map.provinces[p], site = P.riverMouth ? '河口' : P.coastal ? '沿岸' : '内陸';
  const city = cityOf(buildGazetteer(h), p, snapshotAt(h, year).year);
  return `${city ? nameOf(p, city.name) : `${site}の区画`}（${city ? `${site}・` : ''}${placeCoords(h, p)}・区画 #${p}）`;
}
