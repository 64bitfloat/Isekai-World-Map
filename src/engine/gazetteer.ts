// 地誌（地名）: 地形を自動認識し、最初にその土地に住んだ民族の言葉で名付ける。
//
// 原則: 地名は最初に住んだ民族の言葉で付き、後から来た支配者が変わっても残る（基層地名）。
// 例外（次の作業 15 周目）: 都市名だけは、規模の小さいうちに別の言葉の国の領地になり、その支配の下で大きく育った町を
// 支配者の言葉で付け直す（CITY_RENAME）。移った時点で既に大きかった町は名前を引き継ぐ。旧名は記録して表示する。
// 付け直しは歴史のスナップショットから表示のときに決めるだけで、歴史の計算・乱数・保存の形には触れない。
// 民族ごとに「白い」「峰」「川」などの語彙があり、地名はその組み合わせなので、
// 同じ言語圏の地名には同じ語根が繰り返し現れる。名前の意味（語源）も地形の性質から決まる。
import { Koppen, type World } from '../types/world';
import { BoundaryType } from '../types/world';
import { makeName, HISTORY_STEP, STATE_POP, snapshotAt, type History } from './history';
import type { Province } from './provinces';
import { applyElement, modelById, modelWord, placeElement, type ModelLanguage, type PlaceSense } from './languageModels';
import { DEPOSIT_THRESHOLD } from './resources';
import { circulationBand, traceUpwind } from './explain';
import { Rng } from './random';
import { MinHeap } from './hydrology';
import { getGrid } from './sphere';
import { staticCityScore } from './citySuitability';

export type FeatureKind = 'ocean' | 'sea' | 'range' | 'river' | 'lake' | 'desert' | 'wilds' | 'city';

export const FEATURE_INFO: Record<FeatureKind, { name: string; order: number }> = {
  ocean: { name: '大洋', order: 0 },
  sea: { name: '海・湾', order: 1 },
  range: { name: '山脈', order: 2 },
  river: { name: '河川', order: 3 },
  lake: { name: '湖', order: 4 },
  desert: { name: '砂漠', order: 5 },
  wilds: { name: '魔境', order: 6 },
  city: { name: '都市', order: 7 },
};

export interface Feature {
  /** 表示の番号（名付けた地形の並び順。履歴が進むと変わりうるので、同一性の判定には key を使う） */
  id: number;
  /**
   * 安定した識別子（ループ 7 の P1-5）: 地形の種類と、地形そのものから決まる場所（山脈・湖・砂漠・魔境 = 構成セルの最小の番号、
   * 河川 = 水系の河口のセル、海・大洋 = 代表セル、都市 = 州の番号）。名付けの時期・順番によらない
   */
  key: string;
  /** 構成セルの指紋（セルの数と番号の並びのハッシュ）。同じ key で地形の範囲が同じかを比べる */
  footprint: string;
  kind: FeatureKind;
  name: string;
  /** 語源（〇〇語で『白い』＋『峰』） */
  etymology: string;
  /** 名付けた民族（-1 = 古い言葉） */
  culture: number;
  /** ラベル位置（計算グリッド座標, 小数）と角度 [rad]、大きさの目安 */
  gx: number;
  gy: number;
  angle: number;
  size: number;
  /** 代表セル */
  cell: number;
  /** 州（都市のみ） */
  province: number;
  stats: string;
  chain: string[];
  /**
   * 都市の付け直し（都市のみ。年の順。なければ付け直していない）。name・etymology・culture は最初の名（基層地名）のままで、
   * 表示年の名前は cityNameAt / cityOf(gz, province, year) で引く
   */
  renames?: CityRename[];
}

/**
 * 都市名の付け直しの境目（次の作業 15 周目。仮置き。9 シードの測定で決めた: docs/fix-report.md の 15 周目 §1）。
 * 州が別の言葉の国（支配者 = 国の首都の州の民族）に移った時点の州の人口 P0 が capPop 未満で、同じ国・同じ支配者の言葉の下で
 * holdYears 年以上続けて保たれ、人口が P0 の growth 倍以上かつ minPop 以上に育ったら、支配者の言葉で付け直す。
 * P0 が capPop 以上の町は名前を引き継ぐ（移った時点で既に大きかった）。
 * capPop・minPop は建国に必要な人口 STATE_POP（15 万人）: 「移った時点では自力で国を建てられない規模の町が、
 * 支配の下で国を建てられる規模まで育った」を境目にする
 */
export const CITY_RENAME = { capPop: STATE_POP, holdYears: 100, growth: 3, minPop: STATE_POP } as const;

/** 都市の付け直しの記録（計算値つき。由来の説明に使う） */
export interface CityRename {
  /** 付け直した年（条件を初めて満たした記録の年） */
  year: number;
  name: string;
  etymology: string;
  /** 新しい名の言葉（支配者の民族） */
  culture: number;
  /** 旧名とその言葉 */
  former: string;
  formerCulture: number;
  /** 支配者の国 */
  polity: number;
  /** その国（その支配者の言葉）の下に移った年 */
  since: number;
  /** 移った時点の州の人口 P0 [人] */
  p0: number;
  /** 付け直した年の州の人口 [人] */
  pop: number;
  /** 州の静的な適合度（参考。条件には使っていない） */
  suit: number;
}

/** 表示年の都市名 */
export interface CityNameAt {
  name: string;
  etymology: string;
  culture: number;
  /** 表示年までに付け直した記録（古い順。最後のものが今の名前） */
  renames: CityRename[];
  /** 旧名（古い順） */
  former: string[];
}

export interface Gazetteer {
  features: Feature[];
}

/** 歴史は進行中に同じオブジェクトのまま伸びる（最初に住んだ民族が増える）ので、スナップショットの数を鍵に作り直す */
const cache = new WeakMap<History, { n: number; gz: Gazetteer }>();

type Word =
  | 'white' | 'high' | 'great' | 'red' | 'black' | 'blue' | 'long' | 'deep' | 'salt' | 'mana' | 'holy'
  | 'north' | 'south' | 'east' | 'west' | 'old' | 'new'
  | 'peak' | 'water' | 'lake' | 'sand' | 'sea' | 'forest' | 'town' | 'port' | 'fort' | 'spring' | 'ford';

const GLOSS: Record<Word, string> = {
  white: '白い', high: '高い', great: '大いなる', red: '赤い', black: '黒い', blue: '青い', long: '長い', deep: '深い',
  salt: '塩の', mana: '魔の', holy: '聖なる', north: '北の', south: '南の', east: '東の', west: '西の', old: '古い', new: '新しい',
  peak: '峰', water: '水', lake: '鏡（湖）', sand: '砂', sea: '海', forest: '森', town: '里', port: '港', fort: '砦',
  spring: '泉', ford: '渡し',
};

const SUFFIX: Record<FeatureKind, string> = {
  ocean: '大洋', sea: '海', range: '山脈', river: '川', lake: '湖', desert: '砂漠', wilds: '魔境', city: '',
};

/** 地名要素に対応する語（モデル言語の地名要素を使う） */
const SENSE_OF: Partial<Record<Word, PlaceSense>> = {
  peak: 'mountain', water: 'river', lake: 'lake', town: 'town', port: 'port', fort: 'fort', spring: 'spring', ford: 'ford', holy: 'holy',
};

type CitySite = 'spring' | 'port' | 'fort' | 'ford' | 'town';
/**
 * 立地の条件（計算値: 州の性質と閾値）・地名要素の選び方（モデル）・町の用途の解釈を分ける（ループ 6 の P1-9）。
 * 町の存在・用途（巡礼・城塞・渡し場など）は計算していない
 */
const CITY_SITE_CHAIN: Record<CitySite, (w: World, p: Province) => string[]> = {
  spring: (_w, p) => [`計算値: 州の聖地度 ${p.sanctuary.toFixed(2)}（> 0.5。マナの泉）`, 'モデル: 聖地の州には地名要素『泉』を選ぶ', '解釈: 泉のほとりの巡礼の町と考えることもできる（町の用途・巡礼は計算していない）'],
  port: () => ['計算値: 州は海に面する（聖地度 ≤ 0.5）', 'モデル: 海に面する州には地名要素『港』を選ぶ', '解釈: 港町と考えることもできる（港・海運は計算していない）'],
  fort: (_w, p) => [`計算値: 州の城塞の適性 ${p.fortress.toFixed(2)}（> 0.4。内陸で聖地でない）`, 'モデル: 城塞の適性の高い州には地名要素『砦』を選ぶ', '解釈: 魔物や外敵に備えた城塞の町と考えることもできる（砦の建設は計算していない）'],
  ford: (w, p) => [`計算値: 州の中心の河川流量 ${(w.hydrology.flux[p.center] / Math.max(1e-9, w.hydrology.riverThreshold)).toFixed(2)}（河川の基準の 0.5 倍以上）`, 'モデル: 川の流れる州には地名要素『渡し』を選ぶ', '解釈: 渡し場の町と考えることもできる（渡し・交通は計算していない）'],
  town: () => ['計算値: 聖地・海・城塞・河川の条件のどれにも当たらない州', 'モデル: ほかの州には地名要素『町』を選ぶ', '解釈: 農耕地の中心の町と考えることもできる（町の用途は計算していない）'],
};
/**
 * 名付けの広がる速さ [km/年]（仮置き。地形・海の名前は、最初に住んだ民族がこの速さで「知る」範囲に入った時点で、その言葉で決まる）。
 * 名付けた時点（州の文化が初めて記録された年 + 距離 / 速さ）が今の年以下の地形だけを名付け、決まった名前は後の記録で変わらない
 */
export const NAMING_SPEED_KM_PER_YEAR = 3;

/** 都市の立地（地名要素の意味を選ぶ）: 聖地の泉 > 港 > 城塞 > 渡し > 町 */
export function citySite(world: World, p: Province): CitySite {
  return p.sanctuary > 0.5 ? 'spring' : p.coastal ? 'port' : p.fortress > 0.4 ? 'fort' : world.hydrology.flux[p.center] >= world.hydrology.riverThreshold * 0.5 ? 'ford' : 'town';
}

/** 州 → 最初に住んだ民族（州の文化が初めて記録されたスナップショットの値。-1 = まだいない）。基層地名の言語 */
export function firstCultures(h: History): Int16Array {
  return firstCultureRecords(h).culture;
}
/** 州 → 最初に住んだ民族と、それが初めて記録された年（記録がなければ -1 / NaN） */
export function firstCultureRecords(h: History): { culture: Int16Array; year: Float64Array } {
  const P = h.map.provinces.length;
  const first = new Int16Array(P).fill(-1);
  const year = new Float64Array(P).fill(NaN);
  for (const s of h.snapshots) for (let i = 0; i < P; i++) if (first[i] < 0 && s.culture[i] >= 0) { first[i] = s.culture[i]; year[i] = s.year; }
  return { culture: first, year };
}

/** 州の支配の区間（同じ国・同じ支配者の言葉が続く記録の連なり）のうち、支配者の言葉が今の名の言葉と違うもの */
export interface CityRun {
  polity: number;
  /** 支配者の民族（国の首都の州の民族） */
  culture: number;
  /** 区間の始まり（移った年） */
  since: number;
  /** 移った時点の州の人口 P0 [人] */
  p0: number;
}

/** 州の都市名の付け直しを記録の順にたどった結果（untilYear までの記録だけを見る。名前の文字列は決めない） */
export interface CityWalk {
  renames: Omit<CityRename, 'name' | 'etymology' | 'former' | 'suit'>[];
  /** 最後に見た記録の時点で続いている区間（付け直しの条件を待っている、または引き継いだ区間）。なければ null */
  run: CityRun | null;
  /** 最後に見た記録の時点の名の言葉（-1 = まだ名前がない） */
  nameCulture: number;
  /** 最後に見た記録の年・州の人口・持ち主・支配者の民族 */
  year: number;
  pop: number;
  owner: number;
  rulerCulture: number;
}

/**
 * 都市名の付け直しの判定（CITY_RENAME）。地誌の名付けと由来の説明は、どちらもこの関数でたどるので結果が一致する。
 * 区間は「同じ国・同じ支配者の言葉」が続く記録の連なり。持ち主か支配者の言葉が変われば区間は切れ、P0 は新しい区間の始まりで取り直す。
 * 付け直すと名の言葉が支配者の言葉になり、区間は終わる（同じ言葉の国の下では二度と付け直さない）
 */
export function walkCityNames(h: History, province: number, first: { culture: number; year: number }, untilYear = Infinity): CityWalk {
  const out: CityWalk = { renames: [], run: null, nameCulture: -1, year: NaN, pop: 0, owner: -1, rulerCulture: -1 };
  let run: CityRun | null = null;
  for (const s of h.snapshots) {
    if (s.year > untilYear) break;
    if (out.nameCulture < 0) {
      if (first.culture >= 0 && first.year <= s.year) out.nameCulture = first.culture;
      else continue;
    }
    const o = s.owner[province];
    const cap = o >= 0 && o < s.capital.length ? s.capital[o] : -1;
    const rc = cap >= 0 ? s.culture[cap] : -1;
    const pop = s.population[province];
    if (run && (run.polity !== o || run.culture !== rc)) run = null;
    if (!run && o >= 0 && rc >= 0 && rc !== out.nameCulture) run = { polity: o, culture: rc, since: s.year, p0: pop };
    if (run && run.p0 < CITY_RENAME.capPop && s.year - run.since >= CITY_RENAME.holdYears && pop >= Math.max(CITY_RENAME.growth * run.p0, CITY_RENAME.minPop)) {
      out.renames.push({ year: s.year, culture: rc, formerCulture: out.nameCulture, polity: o, since: run.since, p0: run.p0, pop });
      out.nameCulture = rc;
      run = null;
    }
    out.year = s.year; out.pop = pop; out.owner = o; out.rulerCulture = rc;
  }
  out.run = run;
  return out;
}

export function buildGazetteer(h: History): Gazetteer {
  const hit = cache.get(h);
  if (hit && hit.n === h.snapshots.length) return hit.gz;
  const g = getGrid();
  const world = h.world;
  const N = g.N;
  const W = g.W;
  const P = h.map.provinces;
  const cp = h.map.cellProvince;
  const elev = world.elevation;
  const nb = new Int32Array(8);
  const features: Feature[] = [];
  const cellKm = (Math.PI * 6371) / g.H;
  const latOf = (c: number) => (g.rowLat[Math.floor(c / W)] * 180) / Math.PI;

  // ---- 民族の語彙（モデル言語 × 語 → 音）。地名要素のある語（峰・川・湖・町・港・砦・泉・渡し・聖）は、
  // モデル言語の現実の地名要素（ドイツ語の -ベルク『山』、ペルシア語の -アーバード『町』など）を使う
  const seed = h.historySeed || String(world.params.seed);
  const lexicon = new Map<string, string>();
  const modelOf = (culture: number): ModelLanguage | null => (culture >= 0 ? modelById(h.cultures[culture].model) : null);
  const word = (culture: number, w: Word) => {
    const m = modelOf(culture);
    const key = `${m ? m.id : culture >= 0 ? `fam${h.cultures[culture].family}` : 'old'}:${w}`;
    let v = lexicon.get(key);
    if (!v) {
      const rng = new Rng(`${seed}::lex::${key}`);
      v = m ? modelWord(rng, m, 1, 2) : makeName(rng, culture >= 0 ? h.cultures[culture].family : 999).slice(0, rng.next() < 0.5 ? 2 : 3);
      lexicon.set(key, v);
    }
    return v;
  };
  const langName = (culture: number) => {
    if (culture < 0) return '古い言葉';
    const m = modelOf(culture);
    return `${h.cultures[culture].name.replace(/人$/, '語')}${m ? `（モデル: ${m.real}）` : ''}`;
  };
  const compose = (culture: number, words: Word[], kind: FeatureKind) => {
    const m = modelOf(culture);
    const last = words[words.length - 1];
    const sense = SENSE_OF[last];
    const el = m && sense ? placeElement(m, sense) : null;
    if (m && el) {
      const root = words.slice(0, -1).map((w) => word(culture, w)).join('');
      return {
        name: applyElement(root, el.form) + SUFFIX[kind],
        etymology: `${langName(culture)}で${words.slice(0, -1).map((w) => `『${GLOSS[w]}』`).join('＋')}＋地名要素「${el.form.replace('~', '…')}」『${el.gloss}』`,
      };
    }
    return {
      name: words.map((w) => word(culture, w)).join('') + SUFFIX[kind],
      etymology: `${langName(culture)}で${words.map((w) => `『${GLOSS[w]}』`).join('＋')}`,
    };
  };

  // ---- 最初に住んだ民族: 州の文化が初めて記録された時点のもの（基層地名の言語）
  const { culture: firstCulture, year: firstYear } = firstCultureRecords(h);
  const nowYear = h.snapshots[h.snapshots.length - 1]?.year ?? 0;
  // セル → 名付けた民族（ループ 6 の P1-9: 履歴が進んでも既存の地名が変わらないように、名付けた時点を持つ）。
  // 名付けた時点 = 最初の民族が記録された年 + 距離 / 名付けの速さ。最も早く届いた民族の言葉で名付ける（同時なら近い方・番号の小さい方）。
  // 後から記録された州の民族は、記録より前に届いていない地形にしか届かないので、今の年までに名付けた地形の名前は変わらない
  const nearCulture = new Int16Array(N).fill(-1);
  const nameTime = new Float64Array(N).fill(Infinity);
  {
    const cellKmN = (Math.PI * 6371) / g.H;
    const heap = new MinHeap();
    for (let i = 0; i < N; i++) {
      const pr = cp[i];
      if (pr >= 0 && firstCulture[pr] >= 0) { nameTime[i] = firstYear[pr]; nearCulture[i] = firstCulture[pr]; heap.push(nameTime[i], i); }
    }
    while (heap.size) {
      const c = heap.pop();
      const t = nameTime[c];
      const n = g.neighbors8(c, nb);
      for (let m = 0; m < n; m++) {
        const j = nb[m];
        const tj = t + cellKmN / NAMING_SPEED_KM_PER_YEAR;
        if (tj < nameTime[j] - 1e-9 || (Math.abs(tj - nameTime[j]) <= 1e-9 && nearCulture[c] < nearCulture[j])) {
          nameTime[j] = tj; nearCulture[j] = nearCulture[c]; heap.push(tj, j);
        }
      }
    }
  }
  /** セル c を名付けた民族（今の年までにどの民族の言葉も届いていなければ -2 = まだ名付けていない。その地形は地誌に載せない） */
  const cultureNear = (c: number): number => (nameTime[c] <= nowYear ? nearCulture[c] : -2);

  /** 連結成分（8 近傍） */
  const components = (mask: Uint8Array, minSize: number): number[][] => {
    const seen = new Uint8Array(N);
    const out: number[][] = [];
    for (let s = 0; s < N; s++) {
      if (!mask[s] || seen[s]) continue;
      const comp = [s];
      seen[s] = 1;
      for (let k = 0; k < comp.length; k++) {
        const n = g.neighbors8(comp[k], nb);
        for (let m = 0; m < n; m++) {
          const j = nb[m];
          if (mask[j] && !seen[j]) {
            seen[j] = 1;
            comp.push(j);
          }
        }
      }
      if (comp.length >= minSize) out.push(comp);
    }
    return out;
  };

  /** 成分の重心と主軸の向き（東西の継ぎ目をまたいでも連続になるよう基準セルからの差で計算） */
  const shape = (cells: number[]) => {
    const rx = cells[0] % W;
    let sx = 0, sy = 0;
    const pts = cells.map((c) => {
      let dx = (c % W) - rx;
      if (dx > W / 2) dx -= W;
      if (dx < -W / 2) dx += W;
      return [rx + dx, Math.floor(c / W)] as const;
    });
    for (const [x, y] of pts) { sx += x; sy += y; }
    const mx = sx / pts.length, my = sy / pts.length;
    let cxx = 0, cyy = 0, cxy = 0;
    for (const [x, y] of pts) { cxx += (x - mx) ** 2; cyy += (y - my) ** 2; cxy += (x - mx) * (y - my); }
    let angle = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
    if (angle > Math.PI / 2) angle -= Math.PI;
    if (angle < -Math.PI / 2) angle += Math.PI;
    // 縦長すぎる文字は読みにくいので ±60° に抑える
    angle = Math.max(-1.05, Math.min(1.05, angle));
    const extent = Math.sqrt(Math.max(cxx, cyy) / pts.length) * 2.5;
    return { gx: ((mx % W) + W) % W, gy: my, angle, extent };
  };

  const dirWord = (gx: number, gy: number, cx: number, cy: number): Word | null => {
    let dx = gx - cx;
    if (dx > W / 2) dx -= W;
    if (dx < -W / 2) dx += W;
    const dy = gy - cy;
    if (Math.hypot(dx, dy) < 6) return null;
    return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'east' : 'west') : dy > 0 ? 'south' : 'north';
  };

  // まだ名付けていない地形（culture -2）は載せない
  const add = (f: Omit<Feature, 'id'>) => { if (f.culture !== -2) features.push({ ...f, id: features.length }); };
  /** 構成セルの指紋（FNV-1a。並びに依らないように番号順に並べる） */
  const footprintOf = (cells: readonly number[]) => {
    let x = 0x811c9dc5;
    for (const c of [...cells].sort((a, b) => a - b)) { x ^= c; x = Math.imul(x, 0x01000193) >>> 0; }
    return `${cells.length}:${x.toString(16)}`;
  };
  const minCell = (cells: readonly number[]) => cells.reduce((m, c) => (c < m ? c : m), cells[0]);

  // ---- 山脈
  {
    const mask = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (elev[i] > 1800) mask[i] = 1;
    for (const cells of components(mask, 5)) {
      const peak = cells.reduce((m, c) => (elev[c] > elev[m] ? c : m), cells[0]);
      const s = shape(cells);
      const cul = cultureNear(peak);
      const iced = world.ice[peak] > 50 || elev[peak] > 4800;
      const arid = world.climate.koppen[peak] === Koppen.BW || world.climate.koppen[peak] === Koppen.BS;
      const adj: Word = iced ? 'white' : arid ? 'red' : elev[peak] > 3500 ? 'high' : world.ecology.npp[peak] > 1200 ? 'black' : 'old';
      const b = world.boundary;
      const src = b.nearest[peak];
      const bType = src >= 0 ? b.type[src] : BoundaryType.None;
      const conv = src >= 0 ? b.convergence[src] : 0;
      const origin =
        bType === BoundaryType.Convergent
          ? world.plates[world.plateId[peak]].isOceanic || world.plates[b.otherPlate[src]]?.isOceanic
            ? '海洋プレートの沈み込みで生まれた火山弧'
            : '大陸どうしの衝突で押し上げられた褶曲山脈'
          : bType === BoundaryType.Divergent
            ? 'プレートが引き裂かれる地溝帯の肩が隆起した山地'
            : '古い造山運動の名残りの山地（侵食で丸みを帯びる）';
      const { name, etymology } = compose(cul, [adj, 'peak'], 'range');
      const lengthKm = Math.round(s.extent * cellKm / 10) * 10;
      add({
        key: `range:${minCell(cells)}`, footprint: footprintOf(cells),
        kind: 'range', name, etymology, culture: cul, gx: s.gx, gy: s.gy, angle: s.angle, size: cells.length, cell: peak, province: -1,
        stats: `最高峰 ${Math.round(elev[peak]).toLocaleString()} m ・ 長さ約 ${lengthKm.toLocaleString()} km`,
        chain: [
          `${origin}${bType === BoundaryType.Convergent ? `（収束速度 ${Math.round(Math.abs(conv) * 100)}%）` : ''}`,
          iced ? '→ 山頂は万年雪と氷河に覆われる（名の由来『白い』）' : arid ? '→ 乾いた岩肌がむき出しの赤い山（名の由来『赤い』）' : adj === 'black' ? '→ 深い森に覆われて黒く見える（名の由来『黒い』）' : `→ 標高 ${Math.round(elev[peak])} m の山並み`,
          '→ 湿った風を遮り、風下側に雨陰の乾燥地をつくる・川の源流になる',
        ],
      });
    }
  }

  // ---- 河川
  {
    const hyd = world.hydrology;
    for (const sys of hyd.systems) {
      const main = hyd.rivers[sys.segments[0]];
      if (!main) continue;
      const cells = main.cells.filter((c) => elev[c] >= 0);
      if (cells.length < 4) continue;
      const mid = cells[Math.floor(cells.length / 2)];
      const a = cells[Math.max(0, Math.floor(cells.length / 2) - 2)];
      const b = cells[Math.min(cells.length - 1, Math.floor(cells.length / 2) + 2)];
      let dx = (b % W) - (a % W);
      if (dx > W / 2) dx -= W;
      if (dx < -W / 2) dx += W;
      const dy = Math.floor(b / W) - Math.floor(a / W);
      let angle = Math.atan2(dy, dx);
      if (angle > Math.PI / 2) angle -= Math.PI;
      if (angle < -Math.PI / 2) angle += Math.PI;
      const cul = cultureNear(sys.mouth);
      const src = cells[0];
      const lengthKm = Math.round((sys.length * cellKm * 1.25) / 10) * 10; // 蛇行で実長は 1.25 倍程度
      const manaRich = world.mana.index[mid] > 4;
      const adj: Word = manaRich ? 'mana' : sys.mouthFlux > hyd.riverThreshold * 6 ? 'great' : lengthKm > 2500 ? 'long' : world.climate.koppen[mid] === Koppen.BW ? 'red' : 'blue';
      const { name, etymology } = compose(cul, [adj, 'water'], 'river');
      const intoLake = sys.outlet >= 0 && elev[sys.outlet] >= 0;
      let basinP = 0, nP = 0;
      for (const c of cells) { basinP += world.climate.precipitation[c]; nP++; }
      add({
        key: `river:${sys.mouth}`, footprint: footprintOf(cells),
        kind: 'river', name, etymology, culture: cul, gx: (mid % W) + 0.5, gy: Math.floor(mid / W) + 0.5, angle, size: lengthKm, cell: mid, province: -1,
        stats: `長さ約 ${lengthKm.toLocaleString()} km ・ 河口流量 ${Math.round(sys.mouthFlux).toLocaleString()} m³/s`,
        chain: [
          `源流は標高 ${Math.round(elev[src]).toLocaleString()} m の${elev[src] > 1800 ? '山地' : '丘陵・台地'}`,
          `→ 流域の平均降水量 ${Math.round(basinP / Math.max(1, nP)).toLocaleString()} mm/年 の水を集める`,
          intoLake ? '→ 海に出られず内陸の湖に注ぐ（内陸流域）' : '→ 海に注ぐ。河口は交易と漁の拠点になる',
          manaRich ? '→ 上流で雨に溶けたマナを運び、流域が魔性を帯びる（名の由来『魔の』）' : adj === 'great' ? '→ 水量が多く、大型の船が遡れる（名の由来『大いなる』）' : adj === 'long' ? '→ 大陸を長く横切って流れる（名の由来『長い』）' : adj === 'red' ? '→ 砂漠を流れ、赤い泥を運ぶ（名の由来『赤い』）' : '→ 澄んだ流れ（名の由来『青い』）',
        ],
      });
    }
  }

  // ---- 湖
  {
    const mask = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (world.hydrology.lake[i]) mask[i] = 1;
    for (const cells of components(mask, 1)) {
      const s = shape(cells);
      const c = cells[Math.floor(cells.length / 2)];
      const cul = cultureNear(c);
      // 塩湖: 流出のない内陸湖（盆地の水収支で closed）。湖の深さは盆地の最大水深
      const bid = world.hydrology.basinOf[c];
      const basin = bid >= 0 ? world.hydrology.basins[bid] : null;
      const salty = basin ? basin.kind === 'closed' : false;
      const crystal = cells.some((k) => world.resources.manaCrystal[k] >= DEPOSIT_THRESHOLD);
      const depth = basin ? basin.maxDepth : Math.max(...cells.map((k) => world.hydrology.filled[k] - elev[k]));
      const adj: Word = crystal ? 'mana' : salty ? 'salt' : depth > 400 ? 'deep' : 'blue';
      const b = world.boundary;
      const src = b.nearest[c];
      const rift = src >= 0 && b.type[src] === BoundaryType.Divergent && b.distanceKm[c] < 600;
      const { name, etymology } = compose(cul, [adj, 'lake'], 'lake');
      add({
        key: `lake:${minCell(cells)}`, footprint: footprintOf(cells),
        kind: 'lake', name, etymology, culture: cul, gx: s.gx + 0.5, gy: s.gy + 0.5, angle: 0, size: cells.length, cell: c, province: -1,
        stats: `面積 約 ${Math.round(cells.length * cellKm * cellKm * Math.cos((latOf(c) * Math.PI) / 180) / 1000) * 1000} km² ・ 最大水深 約 ${Math.round(depth)} m`,
        chain: [
          rift ? 'プレートが引き裂かれた地溝帯の窪地' : Math.abs(latOf(c)) > 50 ? '氷河が削った窪地' : '周囲より低い窪地（盆地）',
          '→ 流れ込む川の水が溜まる',
          salty ? '→ 流入と湖面の蒸発が釣り合い、流れ出す川のない内陸湖（塩湖）になる（名の由来『塩の』）' : '→ 余った水は川となって流れ出す',
          ...(crystal ? ['→ 川が運んだマナが湖底で結晶化し、魔石が採れる（名の由来『魔の』）'] : []),
        ],
      });
    }
  }

  // ---- 砂漠
  {
    const mask = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (world.climate.koppen[i] === Koppen.BW) mask[i] = 1;
    for (const cells of components(mask, 12)) {
      const s = shape(cells);
      const c = cells.reduce((m, k) => (world.climate.precipitation[k] < world.climate.precipitation[m] ? k : m), cells[0]);
      const cul = cultureNear(c);
      const lat = latOf(c);
      const band = circulationBand(lat);
      const up = traceUpwind(world, c);
      const salt = cells.some((k) => world.resources.salt[k] >= DEPOSIT_THRESHOLD);
      const cause =
        up.barrier > 1500 && up.barrierKm > 0
          ? `風上 ${Math.round(up.barrierKm)} km の標高 ${Math.round(up.barrier)} m の山脈が湿った風を遮る（雨陰）`
          : band.sign === 'down'
            ? `${band.name}: ${band.note}`
            : up.oceanKm === null || up.oceanKm > 1500
              ? `風上の海から ${up.oceanKm === null ? '非常に' : `${Math.round(up.oceanKm)} km`} 遠い大陸の内部`
              : `${band.name}の乾いた風`;
      const { name, etymology } = compose(cul, [salt ? 'salt' : 'red', 'sand'], 'desert');
      add({
        key: `desert:${minCell(cells)}`, footprint: footprintOf(cells),
        kind: 'desert', name, etymology, culture: cul, gx: s.gx + 0.5, gy: s.gy + 0.5, angle: s.angle * 0.5, size: cells.length, cell: c, province: -1,
        stats: `最少降水量 ${Math.round(world.climate.precipitation[c])} mm/年`,
        chain: [cause, '→ 年降水量が蒸発量の半分に満たない', salt ? '→ 干上がった湖の跡に岩塩が残る（名の由来『塩の』）' : '→ 赤茶けた砂と岩の荒野（名の由来『赤い』）', '→ 隊商はオアシスと川沿いをたどる'],
      });
    }
  }

  // ---- 魔境
  {
    const mask = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (elev[i] >= 0 && world.mana.index[i] > 6 && world.monsters.threat[i] > 0.75) mask[i] = 1;
    for (const cells of components(mask, 3)) {
      const s = shape(cells);
      const c = cells.reduce((m, k) => (world.mana.index[k] > world.mana.index[m] ? k : m), cells[0]);
      const cul = cultureNear(c);
      const { name, etymology } = compose(cul, ['mana', 'forest'], 'wilds');
      add({
        key: `wilds:${minCell(cells)}`, footprint: footprintOf(cells),
        kind: 'wilds', name, etymology, culture: cul, gx: s.gx + 0.5, gy: s.gy + 0.5, angle: 0, size: cells.length, cell: c, province: -1,
        stats: `マナ指数 ${world.mana.index[c].toFixed(1)} ・ 魔物の脅威 ${Math.round(world.monsters.threat[c] * 100)}%`,
        chain: ['マナが飽和するほど濃い', '→ 生き物が魔物化し、狂暴な魔物がひしめく', '→ 人は住めず、周囲の国にとっては越えられない天然の国境になる'],
      });
    }
  }

  // ---- 海と大洋: 陸からの距離で、外洋（大洋）と陸に囲まれた縁海を見分ける
  {
    const dist = new Int32Array(N).fill(-1);
    const q: number[] = [];
    for (let i = 0; i < N; i++) if (elev[i] >= 0) { dist[i] = 0; q.push(i); }
    for (let k = 0; k < q.length; k++) {
      const c = q[k];
      const n = g.neighbors8(c, nb);
      for (let m = 0; m < n; m++) {
        const j = nb[m];
        if (dist[j] < 0) { dist[j] = dist[c] + 1; q.push(j); }
      }
    }
    const landFrac = (c: number, r: number) => {
      const x0 = c % W, y0 = Math.floor(c / W);
      let land = 0, tot = 0;
      for (let dy = -r; dy <= r; dy += 2) {
        const y = y0 + dy;
        if (y < 0 || y >= g.H) continue;
        for (let dx = -r; dx <= r; dx += 2) {
          tot++;
          if (elev[y * W + ((((x0 + dx) % W) + W) % W)] >= 0) land++;
        }
      }
      return land / Math.max(1, tot);
    };
    const pick = (cands: number[], sep: number, max: number) => {
      const chosen: number[] = [];
      for (const c of cands) {
        if (chosen.length >= max) break;
        const ok = chosen.every((o) => {
          let dx = Math.abs((o % W) - (c % W));
          dx = Math.min(dx, W - dx);
          return Math.hypot(dx, Math.floor(o / W) - Math.floor(c / W)) >= sep;
        });
        if (ok) chosen.push(c);
      }
      return chosen;
    };
    const ocean: number[] = [];
    const seas: number[] = [];
    for (let i = 0; i < N; i++) {
      const lat = Math.abs(latOf(i));
      if (elev[i] >= 0 || lat > 72) continue;
      if (dist[i] >= 9) ocean.push(i);
      else if (dist[i] >= 2 && dist[i] <= 5 && landFrac(i, 7) > 0.45) seas.push(i);
    }
    ocean.sort((a, b) => dist[b] - dist[a]);
    seas.sort((a, b) => landFrac(b, 7) - landFrac(a, 7));
    const oceanPts = pick(ocean, 40, 5);
    const seaPts = pick(seas, 16, 10).filter((c) => oceanPts.every((o) => {
      let dx = Math.abs((o % W) - (c % W));
      dx = Math.min(dx, W - dx);
      return Math.hypot(dx, Math.floor(o / W) - Math.floor(c / W)) > 14;
    }));
    const center = { x: W / 2, y: g.H / 2 };
    for (const c of oceanPts) {
      const cul = cultureNear(c);
      const dir = dirWord(c % W, Math.floor(c / W), center.x, center.y) ?? 'great';
      const { name, etymology } = compose(cul, [dir === 'great' ? 'great' : dir, 'sea'], 'ocean');
      add({
        key: `ocean:${c}`, footprint: footprintOf([c]),
        kind: 'ocean', name, etymology, culture: cul, gx: (c % W) + 0.5, gy: Math.floor(c / W) + 0.5, angle: 0, size: 100, cell: c, province: -1,
        stats: `最寄りの陸から約 ${Math.round(dist[c] * cellKm).toLocaleString()} km ・ 水深 ${Math.round(-elev[c]).toLocaleString()} m`,
        chain: ['大陸から遠く離れた外洋', `→ 名付けた${langName(cul)}の民から見た方角で呼ばれる`, '→ 帆船の時代まで、渡りきる者はほとんどいない'],
      });
    }
    for (const c of seaPts) {
      const cul = cultureNear(c);
      const lf = landFrac(c, 7);
      const deep = elev[c] < -3000;
      const { name, etymology } = compose(cul, [deep ? 'deep' : lf > 0.6 ? 'blue' : 'black', 'sea'], 'sea');
      add({
        key: `sea:${c}`, footprint: footprintOf([c]),
        kind: 'sea', name, etymology, culture: cul, gx: (c % W) + 0.5, gy: Math.floor(c / W) + 0.5, angle: 0, size: 40, cell: c, province: -1,
        stats: `周囲の陸地 ${Math.round(lf * 100)}% ・ 水深 ${Math.round(-elev[c]).toLocaleString()} m`,
        chain: ['陸に囲まれた縁海・湾', '→ 波が穏やかで沿岸航海がしやすい', '→ 海運と漁の舞台になり、周囲の港町を結ぶ'],
      });
    }
  }

  // ---- 都市（州都）: 最初に住んだ民族の言葉（基層）で、立地を表す地名要素を添える。同じ名前は作らない。
  // 履歴が進んでも既存の都市名が変わらないように、名付けた順（年 → 最初の名付け → 州の番号）に作り、
  // 重なりは先に名付けた都市とだけ比べる（地形の名前は接尾語「川・海・山脈…」があり、都市名と重ならない）。
  // 次の作業 15 周目: 付け直し（CITY_RENAME）も同じ時間の順に並べて名付ける（付け直しの年までに付いた名前とだけ重なりを比べる）。
  // 付け直しの乱数は州・回ごとの別の系列（`::rename::k`）で、最初の名の系列・歴史の乱数には触れない
  {
    const used = new Set<string>();
    const nameCity = (p: Province, cul: number, rng: Rng) => {
      const m = modelOf(cul);
      const site = citySite(world, p);
      const el = m ? placeElement(m, SENSE_OF[site]!, rng) : null;
      let root = '', name = '';
      for (let k = 0; k < 12; k++) {
        root = m ? modelWord(rng, m, 1, 2) : makeName(rng, h.cultures[cul].family).slice(0, 2 + (rng.next() < 0.5 ? 1 : 0));
        name = el ? applyElement(root, el.form) : root + word(cul, site);
        if (!used.has(name)) break;
      }
      // 12 回試して重なるなら、『新しい』の語を前に付けて区別し、なお重なれば『東の』『西の』を後ろに足す（語源にも書く）
      const added: Word[] = [];
      if (used.has(name)) { name = word(cul, 'new') + name; added.push('new'); }
      for (let k = 2; used.has(name); k++) { const w: Word = k % 2 ? 'east' : 'west'; name = `${name}${word(cul, w)}`; added.push(w); }
      used.add(name);
      const extra = added.length ? `（同名の先の町と区別するため${added.map((w) => `『${GLOSS[w]}』`).join('＋')}を添えた）` : '';
      const etymology = (el ? `${langName(cul)}で「${root}」＋地名要素「${el.form.replace('~', '…')}」『${el.gloss}』` : `${langName(cul)}で「${root}」＋『${GLOSS[site]}』`) + extra;
      return { name, etymology, site };
    };
    type Job = { year: number; p: Province; k: number };
    const jobs: Job[] = [];
    const walks = new Map<number, CityWalk>();
    for (const p of P) {
      if (firstCulture[p.id] < 0) continue;
      jobs.push({ year: firstYear[p.id], p, k: -1 });
      const wk = walkCityNames(h, p.id, { culture: firstCulture[p.id], year: firstYear[p.id] });
      walks.set(p.id, wk);
      wk.renames.forEach((r, k) => jobs.push({ year: r.year, p, k }));
    }
    jobs.sort((a, b) => a.year - b.year || (a.k < 0 ? 0 : 1) - (b.k < 0 ? 0 : 1) || a.p.id - b.p.id || a.k - b.k);
    const byProvince = new Map<number, Feature>();
    const R = CITY_RENAME;
    for (const { p, k } of jobs) {
      if (k < 0) {
        const cul = firstCulture[p.id];
        const { name, etymology, site } = nameCity(p, cul, new Rng(`${seed}::city::${p.id}`));
        add({
          key: `city:${p.id}`, footprint: footprintOf(p.cells),
          kind: 'city', name, etymology, culture: cul,
          gx: (p.center % W) + 0.5, gy: Math.floor(p.center / W) + 0.5, angle: 0, size: p.capacity, cell: p.center, province: p.id,
          stats: `州の人口収容力 ${(p.capacity * 0.15 / 1e4).toFixed(0)} 万人（前近代）`,
          chain: [
            ...CITY_SITE_CHAIN[site](world, p),
            `モデル: ${h.cultures[cul].name}が最初に住み（${firstYear[p.id]} 年の記録）、その言葉の名が付いた（基層地名）。後の支配者が変わっても名は残るものとする。` +
              `ただし、別の言葉の国に移った時点の州の人口が ${R.capPop / 1e4} 万人未満で、その国の下で ${R.holdYears} 年以上続けて保たれ、人口が移った時点の ${R.growth} 倍以上かつ ${R.minPop / 1e4} 万人以上に育った町は、支配者の言葉で付け直す（移った時点で既に大きかった町は名前を引き継ぐ）`,
          ],
        });
        byProvince.set(p.id, features[features.length - 1]);
        continue;
      }
      const f = byProvince.get(p.id);
      const r = walks.get(p.id)!.renames[k];
      if (!f) continue;
      const former = f.renames?.length ? f.renames[f.renames.length - 1].name : f.name;
      const { name, etymology } = nameCity(p, r.culture, new Rng(`${seed}::city::${p.id}::rename::${k}`));
      (f.renames ??= []).push({ ...r, name, etymology, former, suit: staticCityScore(h, p.id) });
    }
  }

  const gz = { features };
  cache.set(h, { n: h.snapshots.length, gz });
  void HISTORY_STEP;
  return gz;
}

/**
 * その州の都市。year を渡すと、その年の名前（付け直しの後なら新しい名・語源・言葉）に差し替えた写しを返す。
 * year を省くと最初の名（基層地名）のまま
 */
export function cityOf(gz: Gazetteer, province: number, year?: number): Feature | undefined {
  const f = gz.features.find((x) => x.kind === 'city' && x.province === province);
  if (!f || year === undefined || !f.renames?.length) return f;
  const at = cityNameOfFeature(f, year);
  return at.renames.length ? { ...f, name: at.name, etymology: at.etymology, culture: at.culture } : f;
}

function cityNameOfFeature(f: Feature, year: number): CityNameAt {
  const renames = (f.renames ?? []).filter((r) => r.year <= year);
  const last = renames[renames.length - 1];
  return last
    ? { name: last.name, etymology: last.etymology, culture: last.culture, renames, former: renames.map((r) => r.former) }
    : { name: f.name, etymology: f.etymology, culture: f.culture, renames: [], former: [] };
}

/** その州の year の年の都市名（都市がなければ undefined）。year は記録の年と比べる（表示年は snapshotAt(h, 表示年).year を渡す） */
export function cityNameAt(gz: Gazetteer, province: number, year: number): CityNameAt | undefined {
  const f = gz.features.find((x) => x.kind === 'city' && x.province === province);
  return f ? cityNameOfFeature(f, year) : undefined;
}

const manNin = (v: number) => `${(v / 1e4).toFixed(1)} 万人`;

/**
 * 都市名の由来の説明（計算値で辿れる文。year の年の名前について）: 付け直した記録（移った年・P0・支配の年数・付け直した年の人口と P0 の倍率と
 * 境目の比較）と、year の年に続いている別の言葉の支配の区間（引き継いだ理由: P0 が境目以上／条件を待っている: 支配の年数・人口の伸びの不足）
 */
export function cityNameBasis(h: History, province: number, displayYear: number): string[] {
  const gz = buildGazetteer(h);
  // 表示年はその年の記録（snapshotAt と同じ丸め）に合わせる
  const year = snapshotAt(h, displayYear).year;
  const at = cityNameAt(gz, province, year);
  if (!at) return [];
  const { culture, year: fy } = firstCultureRecords(h);
  const R = CITY_RENAME;
  const cul = (c: number) => (c >= 0 ? h.cultures[c]?.name.replace(/人$/, '語') ?? `民族 #${c}` : '古い言葉');
  const pol = (id: number) => h.polities[id]?.name ?? `国 #${id}`;
  const lines: string[] = [];
  const base = gz.features.find((x) => x.kind === 'city' && x.province === province)!;
  lines.push(`最初の名: ${base.name}（${cul(base.culture)}。${fy[province]} 年の記録で最初に住んだ民族の言葉）`);
  for (const r of at.renames) {
    lines.push(
      `${r.year} 年に${r.former}（${cul(r.formerCulture)}）から${r.name}（${cul(r.culture)}）へ付け直した: ${r.since} 年に${pol(r.polity)}（支配者の言葉 ${cul(r.culture)}）の領地になった時点の州の人口 ${manNin(r.p0)}（境目 ${R.capPop / 1e4} 万人未満）、` +
        `その下で ${r.year - r.since} 年（${R.holdYears} 年以上）、${r.year} 年の人口 ${manNin(r.pop)} = 移った時点の ${r.p0 > 0 ? `${(r.pop / r.p0).toFixed(1)} 倍` : '0 人からの増加'}（${R.growth} 倍以上かつ ${R.minPop / 1e4} 万人以上）。参考: 州の静的な適合度 ${r.suit.toFixed(3)}（条件には使っていない）`,
    );
  }
  const wk = walkCityNames(h, province, { culture: culture[province], year: fy[province] }, year);
  const run = wk.run;
  if (run) {
    const held = wk.year - run.since;
    const need = Math.max(R.growth * run.p0, R.minPop);
    if (run.p0 >= R.capPop) {
      lines.push(`${wk.year} 年の記録: ${run.since} 年に${pol(run.polity)}（支配者の言葉 ${cul(run.culture)}）の領地になった時点の州の人口 ${manNin(run.p0)} が境目 ${R.capPop / 1e4} 万人以上なので、名前を引き継ぐ（移った時点で既に大きかった町）`);
    } else {
      const lack = [held < R.holdYears ? `支配 ${held} 年（${R.holdYears} 年に満たない）` : `支配 ${held} 年（${R.holdYears} 年以上）`, wk.pop < need ? `人口 ${manNin(wk.pop)}（必要 ${manNin(need)} = 移った時点の ${R.growth} 倍と ${R.minPop / 1e4} 万人の大きい方、に満たない）` : `人口 ${manNin(wk.pop)}（必要 ${manNin(need)} 以上）`];
      lines.push(`${wk.year} 年の記録: ${run.since} 年に${pol(run.polity)}（支配者の言葉 ${cul(run.culture)}）の領地になった時点の州の人口 ${manNin(run.p0)}（境目 ${R.capPop / 1e4} 万人未満）。${lack.join('、')}なので、まだ付け直していない`);
    }
  } else if (wk.nameCulture >= 0) {
    lines.push(
      wk.owner < 0 ? `${wk.year} 年の記録: どの国の領土でもない（付け直しは別の言葉の国の領地のときだけ）`
        : wk.rulerCulture < 0 ? `${wk.year} 年の記録: 支配者の言葉（国の首都の州の民族）が記録されていないので、付け直しの対象ではない`
          : `${wk.year} 年の記録: 支配者の言葉（${cul(wk.rulerCulture)}）が今の名の言葉と同じなので、付け直しの対象ではない`,
    );
  }
  return lines;
}

/**
 * year の年の記録で国 polity の領内にある、付け直した都市（付け直しが year 以前のもの）。並びは最後の付け直しの新しい順・州の番号。
 * 国の詳細の「付け直した都市」の欄に使う（首都でない都市の由来の説明を辿る入口）
 */
export function renamedCitiesOf(h: History, polity: number, displayYear: number): { province: number; at: CityNameAt }[] {
  const s = snapshotAt(h, displayYear);
  const gz = buildGazetteer(h);
  const out: { province: number; at: CityNameAt }[] = [];
  for (const f of gz.features) {
    if (f.kind !== 'city' || !f.renames?.length || s.owner[f.province] !== polity) continue;
    const at = cityNameOfFeature(f, s.year);
    if (at.renames.length) out.push({ province: f.province, at });
  }
  return out.sort((a, b) => b.at.renames[b.at.renames.length - 1].year - a.at.renames[a.at.renames.length - 1].year || a.province - b.province);
}
