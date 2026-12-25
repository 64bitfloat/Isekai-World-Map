import { applyRenames, sayQuotes } from './names';
import { DEFAULT_PARAMS, type TerrainVersion } from '../types/world';
import { sayApart } from '../engine/wording';

// 画面の言葉の整理。歴史の計算で使う「州」は、計算のために陸を区切った単位で、行政区分（統治単位）ではない。
// 画面では「区画」と呼び、国や土地の広さは区画の数ではなく陸地の面積で示す
export const CELL_NOTE = '区画 = 計算のために陸を区切った単位（行政区分ではない）。歴史の記録の「州」と同じもので、画面では「区画」と書く。大きさがまちまちなので、広さは陸地の面積で示す。マス = 地図の格子の 1 目（区画はマスの集まり）';

/** 国の呼び名と分類の軸（次の作業 41 周目）: 3 つは別の軸なので、「公国」という国号の国の政体が「王国」でも食い違いではない */
export const POLITY_AXES = [
  ['国号', '国の名前と称号。称号（公国・王国・帝国・ハン国など）は、政体と、その年の区画の数で決まる'],
  ['政体', '統治の担い手（王権・部族の連合・聖職者・軍事貴族・商人・魔術師）。成立の時に決まり、その後は変わらない'],
  ['統治の形', '治め方（首長国・小王国・封建・官僚・灌漑の集権）。その年の区画の数・灌漑・首都からの距離で決まり、年ごとに変わる'],
] as const;

/** 人口の数え方（次の作業 41 周目）: 数の横に、誰を数えたかを必ず書く */
export const POP_SCOPE = { human: '人間', all: '総人口', speakers: '話者（人間＋魔族）', believers: '信者（人間）', demon: '魔族' } as const;
export const POP_SCOPE_NOTE = '人口の数え方: 「人間」は人間だけ、「総人口」は人間と魔族の合計。国の一覧・民族・語族・宗教・教科書は人間だけ、国の詳細の総人口と言語の話者は魔族を含む。魔族の数は仮置きの係数による推定';

/** 計算の説明文（facts・chain・題）の「州」を、画面では「区画」と表示する。改名した国名・首都名も差し替え、ほかの画面の言葉と食い違って見える文を言い分ける（engine/wording.ts） */
export const term = (s: string): string => sayApart(applyRenames(sayQuotes(s))).replaceAll('州', '区画');

/** 面積 [km²] を「12.3 万km²」のように */
export const fmtArea = (km2: number): string => (km2 >= 1e4 ? `${(km2 / 1e4).toFixed(km2 >= 1e6 ? 0 : 1)} 万km²` : `${Math.round(km2).toLocaleString()} km²`);

/** 地形の生成の版の名前（選択・統計の表示）。新しい世界の既定の版（DEFAULT_PARAMS.terrainVersion）に「既定」、ほかの版に「再現用」を付ける */
const TERRAIN_VERSION_NAME: Record<TerrainVersion, string> = { 1: '旧プレート', 2: '大陸核', 3: '超大陸の分裂', 4: '分裂した大陸' };
export const terrainVersionLabel = (v: number): string => {
  const tv = (v === 2 || v === 3 || v === 4 ? v : 1) as TerrainVersion;
  return `${TERRAIN_VERSION_NAME[tv]}（${tv === DEFAULT_PARAMS.terrainVersion ? '既定' : '再現用'}）`;
};
/** 選択肢の並び（既定の版を先頭に、あとは新しい順） */
export const TERRAIN_VERSION_ORDER: readonly TerrainVersion[] = [DEFAULT_PARAMS.terrainVersion, ...([4, 3, 2, 1] as const).filter((v) => v !== DEFAULT_PARAMS.terrainVersion)];
