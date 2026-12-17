import { applyRenames } from './names';

// 画面の言葉の整理。歴史の計算で使う「州」は、計算のために陸を区切った単位で、行政区分（統治単位）ではない。
// 画面では「区画」と呼び、国や土地の広さは区画の数ではなく陸地の面積で示す
export const CELL_NOTE = '区画 = 計算のために陸を区切った単位（行政区分ではない）。大きさがまちまちなので、広さは陸地の面積で示す';

/** 計算の説明文（facts・chain・題）の「州」を、画面では「区画」と表示する。改名した国名・首都名も差し替える */
export const term = (s: string): string => applyRenames(s).replaceAll('州', '区画');

/** 面積 [km²] を「12.3 万km²」のように */
export const fmtArea = (km2: number): string => (km2 >= 1e4 ? `${(km2 / 1e4).toFixed(km2 >= 1e6 ? 0 : 1)} 万km²` : `${Math.round(km2).toLocaleString()} km²`);
