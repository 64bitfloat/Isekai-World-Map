import { applyRenames } from './names';
import { DEFAULT_PARAMS } from '../types/world';
import { sayApart } from '../engine/wording';

// 画面の言葉の整理。歴史の計算で使う「州」は、計算のために陸を区切った単位で、行政区分（統治単位）ではない。
// 画面では「区画」と呼び、国や土地の広さは区画の数ではなく陸地の面積で示す
export const CELL_NOTE = '区画 = 計算のために陸を区切った単位（行政区分ではない）。大きさがまちまちなので、広さは陸地の面積で示す';

/** 計算の説明文（facts・chain・題）の「州」を、画面では「区画」と表示する。改名した国名・首都名も差し替え、ほかの画面の言葉と食い違って見える文を言い分ける（engine/wording.ts） */
export const term = (s: string): string => sayApart(applyRenames(s)).replaceAll('州', '区画');

/** 面積 [km²] を「12.3 万km²」のように */
export const fmtArea = (km2: number): string => (km2 >= 1e4 ? `${(km2 / 1e4).toFixed(km2 >= 1e6 ? 0 : 1)} 万km²` : `${Math.round(km2).toLocaleString()} km²`);

/** 地形の生成の版の名前（選択・統計の表示）。新しい世界の既定の版（DEFAULT_PARAMS.terrainVersion）に「既定」、ほかの版に「再現用」を付ける */
const TERRAIN_VERSION_NAME: Record<1 | 2 | 3, string> = { 1: '旧プレート', 2: '大陸核', 3: '超大陸の分裂' };
export const terrainVersionLabel = (v: number): string => {
  const tv = (v === 2 || v === 3 ? v : 1) as 1 | 2 | 3;
  return `${TERRAIN_VERSION_NAME[tv]}（${tv === DEFAULT_PARAMS.terrainVersion ? '既定' : '再現用'}）`;
};
/** 選択肢の並び（既定の版を先頭に、あとは新しい順） */
export const TERRAIN_VERSION_ORDER: readonly (1 | 2 | 3)[] = [DEFAULT_PARAMS.terrainVersion, ...([3, 2, 1] as const).filter((v) => v !== DEFAULT_PARAMS.terrainVersion)];
