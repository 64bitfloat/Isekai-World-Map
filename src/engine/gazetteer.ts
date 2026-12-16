// 地誌（地名）: 地形を自動認識し、最初にその土地に住んだ民族の言葉で名付ける。
//
// 原則: 地名は最初に住んだ民族の言葉で付き、後から来た支配者が変わっても残る（基層地名）。
// 民族ごとに「白い」「峰」「川」などの語彙があり、地名はその組み合わせなので、
// 同じ言語圏の地名には同じ語根が繰り返し現れる。名前の意味（語源）も地形の性質から決まる。
import { Koppen, type World } from '../types/world';
import { BoundaryType } from '../types/world';
import { makeName, HISTORY_STEP, type History } from './history';
import type { Province } from './provinces';
import { applyElement, modelById, modelWord, placeElement, type ModelLanguage, type PlaceSense } from './languageModels';
import { DEPOSIT_THRESHOLD } from './resources';
import { circulationBand, traceUpwind } from './explain';
import { Rng } from './random';
import { getGrid } from './sphere';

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
  id: number;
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
}

export interface Gazetteer {
  features: Feature[];
}

/** 歴史は進行中に同じオブジェクトのまま伸びる（最初に住んだ民族が増える）ので、スナップショットの数を鍵に作り直す */
const cache = new WeakMap<History, { n: number; gz: Gazetteer }>();

type Word =
  | 'white' | 'high' | 'great' | 'red' | 'black' | 'blue' | 'long' | 'deep' | 'salt' | 'mana' | 'holy'
  | 'north' | 'south' | 'east' | 'west' | 'old'
  | 'peak' | 'water' | 'lake' | 'sand' | 'sea' | 'forest' | 'town' | 'port' | 'fort' | 'spring' | 'ford';

const GLOSS: Record<Word, string> = {
  white: '白い', high: '高い', great: '大いなる', red: '赤い', black: '黒い', blue: '青い', long: '長い', deep: '深い',
  salt: '塩の', mana: '魔の', holy: '聖なる', north: '北の', south: '南の', east: '東の', west: '西の', old: '古い',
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
const CITY_SITE_NOTE: Record<CitySite, string> = {
  spring: 'マナの泉のほとりに開けた巡礼の町',
  port: '海に面した港町',
  fort: '魔物の侵入に備えた城塞の町',
  ford: '大河の渡し場に開けた町（交通の結節点）',
  town: '農耕地の中心の町',
};

/** 都市の立地（地名要素の意味を選ぶ）: 聖地の泉 > 港 > 城塞 > 渡し > 町 */
export function citySite(world: World, p: Province): CitySite {
  return p.sanctuary > 0.5 ? 'spring' : p.coastal ? 'port' : p.fortress > 0.4 ? 'fort' : world.hydrology.flux[p.center] >= world.hydrology.riverThreshold * 0.5 ? 'ford' : 'town';
}

/** 州 → 最初に住んだ民族（州の文化が初めて記録されたスナップショットの値。-1 = まだいない）。基層地名の言語 */
export function firstCultures(h: History): Int16Array {
  const P = h.map.provinces.length;
  const first = new Int16Array(P).fill(-1);
  for (const s of h.snapshots) for (let i = 0; i < P; i++) if (first[i] < 0 && s.culture[i] >= 0) first[i] = s.culture[i];
  return first;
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
  const firstCulture = firstCultures(h);
  // セル → 最寄りの「最初の民族が記録された陸の州」の民族（陸から海へ幅優先で伝える。外洋にも届く）
  const nearCulture = new Int16Array(N).fill(-1);
  {
    const q: number[] = [];
    for (let i = 0; i < N; i++) if (cp[i] >= 0 && firstCulture[cp[i]] >= 0) { nearCulture[i] = firstCulture[cp[i]]; q.push(i); }
    for (let k = 0; k < q.length; k++) {
      const c = q[k];
      const n = g.neighbors8(c, nb);
      for (let m = 0; m < n; m++) {
        const j = nb[m];
        if (nearCulture[j] < 0) { nearCulture[j] = nearCulture[c]; q.push(j); }
      }
    }
  }
  /** セル c の近くの陸の州の、最初の民族 */
  const cultureNear = (c: number): number => nearCulture[c];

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

  const add = (f: Omit<Feature, 'id'>) => features.push({ ...f, id: features.length });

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
        kind: 'sea', name, etymology, culture: cul, gx: (c % W) + 0.5, gy: Math.floor(c / W) + 0.5, angle: 0, size: 40, cell: c, province: -1,
        stats: `周囲の陸地 ${Math.round(lf * 100)}% ・ 水深 ${Math.round(-elev[c]).toLocaleString()} m`,
        chain: ['陸に囲まれた縁海・湾', '→ 波が穏やかで沿岸航海がしやすい', '→ 海運と漁の舞台になり、周囲の港町を結ぶ'],
      });
    }
  }

  // ---- 都市（州都）: 最初に住んだ民族の言葉（基層）で、立地を表す地名要素を添える。同じ名前は作らない
  {
    const used = new Set(features.map((f) => f.name));
    for (const p of P) {
      const cul = firstCulture[p.id];
      if (cul < 0) continue;
      const m = modelOf(cul);
      const rng = new Rng(`${seed}::city::${p.id}`);
      const site = citySite(world, p);
      const el = m ? placeElement(m, SENSE_OF[site]!, rng) : null;
      let root = '', name = '';
      for (let k = 0; k < 12; k++) {
        root = m ? modelWord(rng, m, 1, 2) : makeName(rng, h.cultures[cul].family).slice(0, 2 + (rng.next() < 0.5 ? 1 : 0));
        name = el ? applyElement(root, el.form) : root + word(cul, site);
        if (!used.has(name)) break;
      }
      // 12 回試して重なるなら、『新しい』に当たる語（古い言葉の語）を前に付けて区別する
      if (used.has(name)) name = word(cul, 'old') + name;
      for (let k = 2; used.has(name); k++) name = `${name}${word(cul, k % 2 ? 'east' : 'west')}`;
      used.add(name);
      add({
        kind: 'city', name,
        etymology: el ? `${langName(cul)}で「${root}」＋地名要素「${el.form.replace('~', '…')}」『${el.gloss}』` : `${langName(cul)}で「${root}」＋『${GLOSS[site]}』`,
        culture: cul,
        gx: (p.center % W) + 0.5, gy: Math.floor(p.center / W) + 0.5, angle: 0, size: p.capacity, cell: p.center, province: p.id,
        stats: `州の人口収容力 ${(p.capacity * 0.15 / 1e4).toFixed(0)} 万人（前近代）`,
        chain: [CITY_SITE_NOTE[site], `→ ${h.cultures[cul].name}が最初に住み、その言葉の名が残る（基層地名。後の支配者が変わっても名は残るものとする: モデル）`],
      });
    }
  }

  const gz = { features };
  cache.set(h, { n: h.snapshots.length, gz });
  void HISTORY_STEP;
  return gz;
}

/** その州の都市 */
export function cityOf(gz: Gazetteer, province: number): Feature | undefined {
  return gz.features.find((f) => f.kind === 'city' && f.province === province);
}
