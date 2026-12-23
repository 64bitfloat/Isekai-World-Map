// 説明チェーン: 「なぜこの地点はこうなっているのか」を上流の原因から組み立てる。
// すべてシミュレーション結果そのものから計算し、後付けの物語は作らない。
// LLM 対話（Phase 4）にも、この構造化された事実だけを根拠として渡す。
import { BoundaryType, Koppen, type World } from '../types/world';
import { CURRENT_MAXD, KOPPEN_INFO, LAPSE_RATE, aridityThreshold, baseSeaLevelTemp, currentExplain, prevailingWind, rainRegime, monthlyRain } from './climate';
import { SAIL } from './voyage';
import { ARID_WATER, IRRIGATION_RATIO, LIMIT_INFO, Limit, PREMODERN_SHARE, SOIL_INFO, Soil, WADI_RATIO, WATER_ACCESS_NAME, WaterAccess, aridCeiling } from './ecology';
import { DEPOSIT_THRESHOLD, RESOURCE_INFO, RESOURCE_TYPES } from './resources';
import { getGrid, wrapX } from './sphere';
import { DRINKABLE_WATER_MANA_MAX, isDrinkable, manaLevel, manaSourceParts, ventAt } from './mana';
import { cutText, waterKind } from './water';
import { MONSTER_CAPACITY_COST } from './monsters';
import { regionalTraits } from './character';
import { GENESIS_INFO, genesisAt } from './landforms';

export type Effect = 'up' | 'down' | 'neutral';
export interface Reason {
  /** 原因 */
  cause: string;
  /** その結果 */
  effect: string;
  sign: Effect;
}
export interface Explanation {
  topic: string;
  /** 結論 */
  result: string;
  reasons: Reason[];
}

/** 緯度による大気大循環の帯 */
export function circulationBand(latDeg: number): { name: string; note: string; sign: Effect } {
  const a = Math.abs(latDeg);
  if (a < 8) return { name: '熱帯収束帯', note: '貿易風が収束して上昇気流が起こり、スコールが多い', sign: 'up' };
  if (a < 23) return { name: '貿易風帯', note: '東風が海から湿気を運ぶ（大陸東岸で多雨・西岸で乾燥）', sign: 'neutral' };
  if (a < 35) return { name: '亜熱帯高圧帯', note: 'ハドレー循環の下降気流で雲ができにくく、砂漠ができやすい', sign: 'down' };
  if (a < 60) return { name: '偏西風帯', note: '西風が温帯低気圧を運ぶ（大陸西岸で多雨）', sign: 'neutral' };
  if (a < 70) return { name: '寒帯前線帯', note: '寒気と暖気がぶつかり前線性の降水がある', sign: 'up' };
  return { name: '極高圧帯', note: '冷たい下降気流で極めて乾燥する（寒冷砂漠）', sign: 'down' };
}

interface UpwindTrace {
  /** 風上で最初に海に出るまでの、風の道のりの距離 [km]（見つからなければ null） */
  oceanKm: number | null;
  /** その海の、地点からの大円距離 [km]。最寄りの海（nearestOceanKm）と同じ測り方なので、画面にはこちらを出す（次の作業 41 周目） */
  oceanDirectKm: number | null;
  /** そこまでに越える最高標高 [m] */
  barrier: number;
  barrierKm: number;
  /** 風上の海の海面水温偏差 */
  oceanAnomaly: number;
  /** 2 セル風上の標高 */
  upwind2: number;
}

/** 雨陰を作りうる山地の最大距離 [km]（それより遠い山の影響は大陸度として扱う） */
export const RAIN_SHADOW_KM = 1200;

/** 卓越風を風上へたどる */
export function traceUpwind(world: World, i: number, maxSteps = 40): UpwindTrace {
  const g = getGrid();
  const cellKm = (Math.PI * 6371) / g.H;
  let x = i % g.W;
  let y = Math.floor(i / g.W);
  const out: UpwindTrace = { oceanKm: null, oceanDirectKm: null, barrier: -Infinity, barrierKm: 0, oceanAnomaly: 0, upwind2: world.elevation[i] };
  let fx = x + 0.5, fy = y + 0.5, km = 0;
  for (let s = 1; s <= maxSteps; s++) {
    const lat = g.rowLat[Math.min(g.H - 1, Math.max(0, Math.floor(fy)))];
    const [u, v] = prevailingWind((lat * 180) / Math.PI);
    const m = Math.hypot(u, v) || 1;
    const cl = Math.max(0.2, Math.cos(lat));
    fx -= u / m / cl;
    fy += v / m;
    if (fy < 0 || fy >= g.H) break;
    km += cellKm;
    x = wrapX(Math.floor(fx), g.W);
    y = Math.floor(fy);
    const j = y * g.W + x;
    const e = world.elevation[j];
    if (s === 2) out.upwind2 = e;
    if (e < 0) {
      out.oceanKm = km;
      out.oceanDirectKm = g.distanceKm(i, j);
      out.oceanAnomaly = world.climate.sstAnomaly[j];
      break;
    }
    if (e > out.barrier && km <= RAIN_SHADOW_KM) {
      out.barrier = e;
      out.barrierKm = km;
    }
  }
  return out;
}

/**
 * 最寄りの海までの大円距離 [km]（風向きによらない。南北に maxCells 行の中になければ null）。
 * 東西は、maxCells 行ぶんの距離に入るセルをすべて見る（高緯度ほど列の幅が狭いので広く取る）。
 * このため、maxCells 行ぶんの距離までは、どの海のセルよりも遠い値を返すことがない（次の作業 41 周目）
 */
export function nearestOceanKm(world: World, i: number, maxCells = 8): number | null {
  const g = getGrid();
  const x0 = i % g.W, y0 = Math.floor(i / g.W);
  let best: number | null = null;
  for (let dy = -maxCells; dy <= maxCells; dy++) {
    const y = y0 + dy;
    if (y < 0 || y >= g.H) continue;
    const cos = Math.min(Math.cos(g.rowLat[y0]), Math.cos(g.rowLat[y]));
    const wide = Math.min(g.W >> 1, Math.ceil((maxCells * g.W) / (2 * g.H) / Math.max(1e-6, cos)) + 1);
    for (let dx = -wide; dx <= wide; dx++) {
      const j = y * g.W + wrapX(x0 + dx, g.W);
      if (world.elevation[j] >= 0) continue;
      const d = g.distanceKm(i, j);
      if (best === null || d < best) best = d;
    }
  }
  return best;
}

const fmt = (v: number, d = 0) => v.toLocaleString('ja-JP', { maximumFractionDigits: d, minimumFractionDigits: d });

export function explainCell(world: World, i: number): Explanation[] {
  const g = getGrid();
  const lat = g.latDeg(i);
  const e = world.elevation[i];
  const c = world.climate;
  const out: Explanation[] = [];
  const land = e >= 0;

  // ---------------- 地形
  {
    const b = world.boundary;
    const near = b.nearest[i] >= 0 ? b.nearest[i] : i;
    const bt = b.type[near];
    const d = b.distanceKm[i];
    const reasons: Reason[] = [];
    const plate = world.plates[world.plateId[i]];
    reasons.push({
      cause: `${plate.isOceanic ? '海洋' : '大陸'}プレート #${plate.id} の上`,
      effect: plate.isOceanic ? '重い玄武岩質の地殻で、ふつうは海底になる' : '軽い花崗岩質の地殻が浮かび、陸地を作る',
      sign: 'neutral',
    });
    if (d < 600) {
      const k = b.convergence[near];
      const what =
        bt === BoundaryType.Convergent
          ? k > 0.15
            ? 'プレートの収束で地殻が押し上げられ、山脈や火山弧ができる'
            : '弱い収束で丘陵が隆起する'
          : bt === BoundaryType.Divergent
            ? 'プレートが離れて地殻が裂け、地溝や海嶺ができる'
            : '横ずれ断層で地形が食い違う';
      reasons.push({ cause: `プレート境界から ${fmt(d)} km`, effect: what, sign: bt === BoundaryType.Convergent ? 'up' : 'down' });
    } else {
      reasons.push({ cause: `プレート境界から ${fmt(d)} km 離れた安定地塊`, effect: '長い侵食で起伏がなだらかになっている', sign: 'neutral' });
    }
    // 地形モデル 3: 二次地形の成因（landforms.ts。二次隆起がその場の高さの主因のセルだけ）
    const gen = genesisAt(world, i);
    if (gen && GENESIS_INFO[gen]) {
      const info = GENESIS_INFO[gen];
      const age = world.secondary!.volcanoAge[i];
      const ageNote = age >= 0 && info.name.includes('ホットスポット') ? `（火山の年齢 約 ${fmt(age * 100)} 万年）` : '';
      reasons.push({ cause: `${info.name}${ageNote}`, effect: info.explain, sign: 'up' });
    }
    if (world.ice[i] > 50) reasons.push({ cause: `氷床 ${fmt(world.ice[i])} m`, effect: '氷の厚みの分だけ標高が上がっている', sign: 'up' });
    out.push({ topic: '地形', result: land ? `標高 ${fmt(e)} m` : `水深 ${fmt(-e)} m`, reasons });
  }

  // ---------------- 気温
  {
    const base = baseSeaLevelTemp(lat, world.params.globalTemperature);
    const lapse = land ? (LAPSE_RATE * e) / 1000 : 0;
    const marine = c.seaLevelTemp[i] - base;
    const reasons: Reason[] = [
      { cause: `緯度 ${fmt(Math.abs(lat), 1)}°${lat >= 0 ? 'N' : 'S'}`, effect: `日射量から決まる基準気温は ${fmt(base, 1)}°C`, sign: 'neutral' },
    ];
    if (lapse > 0.5) reasons.push({ cause: `標高 ${fmt(e)} m`, effect: `気温減率 6.5°C/km により −${fmt(lapse, 1)}°C`, sign: 'down' });
    if (Math.abs(marine) > 0.5) {
      reasons.push({
        cause: land ? '海流と海からの距離' : '海流',
        effect: `${marine > 0 ? '暖流・海洋性の気団で' : '寒流・湧昇で'} ${marine > 0 ? '+' : ''}${fmt(marine, 1)}°C`,
        sign: marine > 0 ? 'up' : 'down',
      });
    }
    if (land) {
      const cont = c.continentality[i];
      reasons.push({
        cause: `大陸度 ${fmt(cont * 100)}%`,
        effect: `年較差 ${fmt(c.amplitude[i], 1)}°C（${cont > 0.6 ? '内陸で夏暑く冬寒い' : cont < 0.3 ? '海に近く温和' : '中間'}）`,
        sign: 'neutral',
      });
    }
    out.push({ topic: '気温', result: `年平均 ${fmt(c.temperature[i], 1)}°C`, reasons });
  }

  out.push(explainMana(world, i));
  const water = explainWater(world, i);
  if (water) out.push(water);
  if (!land) {
    const cur = explainCurrent(world, i);
    if (cur) out.push(cur);
    return out;
  }

  // ---------------- 降水
  {
    const p = c.precipitation[i];
    const band = circulationBand(lat);
    const tr = traceUpwind(world, i);
    const reasons: Reason[] = [{ cause: band.name, effect: band.note, sign: band.sign }];
    if (tr.oceanKm !== null && tr.oceanKm < 400) {
      reasons.push({ cause: `風上に直線で約 ${fmt(tr.oceanDirectKm!)} km 離れた海`, effect: '湿った海風が直接吹き込む', sign: 'up' });
    } else {
      reasons.push({
        cause: tr.oceanKm === null ? '風の来る向きにたどった先では海が遠い' : `風の来る向きにたどって出る海まで直線で約 ${fmt(tr.oceanDirectKm!)} km`,
        effect: `内陸へ運ばれる途中で水蒸気が雨として落ち、減っていく（大陸度）${tr.oceanKm === null ? '' : '。海までの距離はどれも、マスの中心どうしの大円距離'}`,
        sign: 'down',
      });
    }
    const coastKm = nearestOceanKm(world, i);
    if (coastKm !== null && coastKm <= 500 && (tr.oceanKm === null || tr.oceanKm > 400)) {
      reasons.push({ cause: `向きを問わず最も近い海まで直線で約 ${fmt(coastKm)} km`, effect: '卓越風は陸から吹くが、海陸風・季節風や低気圧の渦で海の湿気が入り込む', sign: 'up' });
    }
    if (coastKm !== null && coastKm <= 650 && e > 800) {
      reasons.push({ cause: `向きを問わず最も近い海から直線で約 ${fmt(coastKm)} km、標高 ${fmt(e)} m の山地`, effect: '湿った空気が山にぶつかって持ち上げられ、大量の雨になる', sign: 'up' });
    }
    if (coastKm === null && tr.oceanKm !== null && tr.oceanKm > 800 && p > 900) {
      reasons.push({ cause: '内陸でも湿潤', effect: '森林の蒸散で水分が再循環し、雨が繰り返し降る（アマゾン型）', sign: 'up' });
    }
    if (tr.barrier > e + 1000 && tr.barrier > 1500) {
      reasons.push({ cause: `風上 ${fmt(tr.barrierKm)} km に標高 ${fmt(tr.barrier)} m の山地`, effect: '風上側で雨を降らせ尽くした乾いた風が吹き下ろす（雨陰）', sign: 'down' });
    } else if (e - Math.max(0, tr.upwind2) > 300) {
      reasons.push({ cause: '風上に向いた斜面', effect: '空気が持ち上げられて冷え、地形性の雨が降る', sign: 'up' });
    }
    if (tr.oceanKm !== null && tr.oceanKm < 800 && Math.abs(tr.oceanAnomaly) > 1) {
      reasons.push(
        tr.oceanAnomaly < 0
          ? { cause: '風上の海が寒流', effect: '下層の空気が冷やされて安定し、雲が育たない（海岸砂漠の原因）', sign: 'down' }
          : { cause: '風上の海が暖流', effect: '蒸発が盛んで湿った空気が届く', sign: 'up' },
      );
    }
    // ここまでは風上をたどった地理的な解釈（推定）。以下は降水の計算で実際に使った値
    for (const r of reasons) r.effect += '（地理からの解釈・推定）';
    const d = c.diag;
    const pct = (x: number) => `${Math.round(x * 100)}%`;
    reasons.push({
      cause: `計算値: 風上から届く水蒸気 ${fmt(d.moistureUp[i], 1)} × 降水率 ${pct(d.rate[i])}${d.excess[i] > 0.05 ? ` + 飽和超過 ${fmt(d.excess[i], 1)}` : ''}`,
      effect: `規格化前の降水 ${fmt(d.precipModel[i], 2)} × 倍率 ${fmt(d.precipScale, 1)}（全球平均 = 1,000 mm × 大気水分量）→ 周囲と平滑化して年 ${fmt(p)} mm`,
      sign: 'neutral',
    });
    const parts: string[] = [];
    if (d.liftM[i] > 0) parts.push(`風上から ${fmt(d.liftM[i])} m 上る斜面（地形上昇）`);
    if (d.lee[i]) parts.push(`風上から ${fmt(-d.liftM[i])} m 下る風下の下降流（降水率 ×0.45）`);
    if (d.coldStable[i] > 0) parts.push(`風上の寒流で大気が安定（反復の ${pct(d.coldStable[i])} で降水率 ×0.5）`);
    if (parts.length) reasons.push({ cause: '計算値: 降水率に効いた条件', effect: parts.join('、'), sign: 'neutral' });
    out.push({ topic: '降水', result: `年 ${fmt(p)} mm`, reasons });
  }

  // ---------------- 気候区分
  {
    const t = c.temperature[i];
    const tw = t + c.amplitude[i] / 2;
    const tc = t - c.amplitude[i] / 2;
    const k = c.koppen[i];
    const sf = c.summerFrac[i];
    const regime = rainRegime(sf);
    const pth = aridityThreshold(t, sf);
    const reasons: Reason[] = [];
    // 採用した判定条件をそのまま示す（EF は「氷床に覆われている」か「最暖月 0°C 未満」のどちらで決まったか）
    if (k === Koppen.EF) {
      const iced = world.ice[i] > 50;
      reasons.push(
        iced && tw >= 0
          ? { cause: `氷床 ${fmt(world.ice[i])} m に覆われている`, effect: `最暖月は ${fmt(tw, 1)}°C だが、氷床の上は氷雪気候とする`, sign: 'down' }
          : { cause: `最暖月 ${fmt(tw, 1)}°C`, effect: '最暖月も 0°C 未満 → 氷雪気候', sign: 'down' },
      );
    } else if (k === Koppen.ET) reasons.push({ cause: `最暖月 ${fmt(tw, 1)}°C`, effect: '最暖月が 0〜10°C → ツンドラ（樹木が育たない）', sign: 'down' });
    else if (k === Koppen.BW || k === Koppen.BS) {
      // 乾燥限界は分類の指標で、蒸発量を計算した結果ではない
      reasons.push({ cause: `年降水 ${fmt(c.precipitation[i])} mm < 乾燥限界 ${fmt(pth)} mm`, effect: 'Köppen の乾燥指標で乾燥気候（気温と推定した季節配分から求めた閾値。実際の蒸発量の計算ではない）', sign: 'down' });
    }
    // 乾燥限界の内訳（すべての陸で表示: 判定を保存値から再現できるように）
    if (k !== Koppen.EF && k !== Koppen.ET) {
      reasons.push({
        cause: `乾燥限界 ${fmt(pth)} mm = 20 × ${fmt(t, 1)}°C + ${regime.offset}（降水の季節配分: ${regime.label}、夏半年 ${Math.round(sf * 100)}%・推定）`,
        effect: `砂漠（BW）の境界は ${fmt(pth / 2)} mm、ステップ（BS）は ${fmt(pth)} mm 未満（最暖月 ${fmt(tw, 1)}°C）`,
        sign: 'neutral',
      });
    }
    if (k !== Koppen.EF && k !== Koppen.ET && k !== Koppen.BW && k !== Koppen.BS) {
      const m = monthlyRain(c.precipitation[i], sf);
      reasons.push({ cause: `最寒月 ${fmt(tc, 1)}°C`, effect: tc >= 18 ? '一年中 18°C 以上 → 熱帯' : tc >= -3 ? '冬も −3°C 以上 → 温帯' : '冬は −3°C 未満 → 冷帯', sign: 'neutral' });
      if (k === Koppen.Af || k === Koppen.Aw) reasons.push({ cause: `最少月の降水 約 ${fmt(m.driest)} mm（推定）`, effect: k === Koppen.Af ? '60 mm 以上で乾季がない → 熱帯雨林' : '60 mm 未満の乾季がある → サバナ', sign: 'neutral' });
      if (k === Koppen.Cs) reasons.push({ cause: `夏の最少月 約 ${fmt(m.driestSummer)} mm・冬の最多月 約 ${fmt(m.wettestWinter)} mm（推定）`, effect: '夏の最少月が 40 mm 未満かつ冬の最多月の 1/3 未満 → 地中海性（夏は亜熱帯高圧帯に覆われると考えられる）', sign: 'neutral' });
      else if (k === Koppen.Cfa || k === Koppen.Cfb) reasons.push({ cause: `夏の最少月 約 ${fmt(m.driestSummer)} mm・冬の最多月 約 ${fmt(m.wettestWinter)} mm（推定）`, effect: '夏の最少月が 40 mm 以上か、冬の最多月の 1/3 以上 → 夏の乾季はない', sign: 'neutral' });
      reasons.push({ cause: '月別の降水は計算していない', effect: '年降水と推定した夏半年の割合から、観測所に合わせた経験式で月の値を推定している', sign: 'neutral' });
    }
    out.push({ topic: '気候区分', result: `${KOPPEN_INFO[k].code} ${KOPPEN_INFO[k].name}`, reasons });
  }

  // ---------------- 土壌
  {
    const eco = world.ecology;
    const s = eco.soil[i];
    const hyd = world.hydrology;
    const why: Record<number, string> = {
      [Soil.Alluvial]: `流量 ${fmt(hyd.flux[i])} m³/s の川が氾濫し、上流の養分を毎年運んでくる`,
      [Soil.Andosol]: '近くの火山弧・リフトの火山灰が鉱物養分を供給する',
      [Soil.Chernozem]: '半乾燥の草原で、草の根が毎年枯れて厚い腐植層になる',
      [Soil.Cambisol]: '温帯の落葉樹林で、落ち葉がほどよく分解される',
      [Soil.Podzol]: '冷涼で針葉樹の落ち葉が分解されにくく、酸性の水が養分を流す',
      [Soil.Laterite]: '高温多雨で養分が流し去られ、鉄とアルミだけが残る',
      [Soil.Aridisol]: '雨が少なく植物が育たないので腐植ができない',
      [Soil.Lithosol]: '急斜面・高山で、土ができる前に崩れ落ちる',
      [Soil.Cryosol]: '永久凍土で根が張れず、分解も進まない',
      [Soil.None]: '氷床の下',
    };
    out.push({
      topic: '土壌',
      result: `${SOIL_INFO[s].name}（肥沃度 ${fmt(SOIL_INFO[s].fertility * 100)}%）`,
      reasons: [{ cause: SOIL_INFO[s].name, effect: why[s], sign: SOIL_INFO[s].fertility >= 0.7 ? 'up' : 'down' }],
    });
  }

  // ---------------- 人口収容力
  {
    const eco = world.ecology;
    const f = eco.factors;
    const pct = (v: Float32Array) => `${fmt(v[i] * 100)}%`;
    const reasons: Reason[] = [
      { cause: `生育期の気温 ${pct(f.temperature)}`, effect: '最暖月 9〜18°C で作物が育つようになる', sign: f.temperature[i] > 0.8 ? 'up' : 'down' },
      {
        cause: `水 ${pct(f.water)}`,
        effect: eco.irrigable[i] ? `この地点を流れる流量 ${fmt(world.hydrology.flux[i])} m³/s の川の水で灌漑できる` : `降水と蒸発散の比（灌漑には流量 ${fmt(world.hydrology.riverThreshold * IRRIGATION_RATIO)} m³/s 以上の川が必要）`,
        sign: f.water[i] > 0.8 ? 'up' : 'down',
      },
      { cause: `土壌 ${pct(f.soil)}`, effect: SOIL_INFO[eco.soil[i]].name, sign: f.soil[i] > 0.6 ? 'up' : 'down' },
      { cause: `地形 ${pct(f.slope)}`, effect: `最大勾配 ${fmt(eco.slope[i], 1)} m/km`, sign: f.slope[i] > 0.8 ? 'up' : 'down' },
      { cause: `健康 ${pct(f.health)}`, effect: '高温多湿の低地ではマラリアなどの風土病が人口を抑える', sign: f.health[i] > 0.9 ? 'neutral' : 'down' },
    ];
    if (eco.pastoral[i] > eco.agriculture[i]) reasons.push({ cause: '農耕より牧畜が有利', effect: `遊牧で ${fmt(eco.pastoral[i], 1)} 人/km² を養える`, sign: 'neutral' });
    if (eco.fishing[i] > 2) reasons.push({ cause: '豊かな漁場に面する', effect: `漁労で +${fmt(eco.fishing[i], 1)} 人/km²`, sign: 'up' });
    // 乾燥地の水の上限（次の作業 11 周目）: 区分と上限の内訳（ecology.ts の計算と同じ関数）
    const acc = eco.waterAccess[i];
    if (acc === WaterAccess.Perennial) reasons.push({ cause: `乾燥気候だが、農耕と暮らしの水の量をまかなう${WATER_ACCESS_NAME[acc]}がある`, effect: '水の上限は掛からない', sign: 'up' });
    else if (acc !== WaterAccess.Rain && eco.waterCeiling[i] >= 0) {
      const km2 = getGrid().area[i] * 4 * Math.PI * 6371 * 6371;
      const ac = aridCeiling(world.climate.koppen[i], acc === WaterAccess.Wadi, eco.recharge[i], km2);
      reasons.push({
        cause: `乾燥気候で、農耕と暮らしの水の量をまかなえる年中の川・湖がない（区分: ${WATER_ACCESS_NAME[acc]}。飲める水の有無とは別）`,
        effect: `水で決まる上限 ${fmt(ac.ceiling, 2)} 人/km²（水源なし${acc === WaterAccess.Wadi ? `×ワジ ${ARID_WATER.wadiMult}` : ''} ${fmt(ac.dry, 2)} ＋ 地下水 ${fmt(ac.groundwater, 2)}: 河道の伝達損失 ${fmt(eco.recharge[i], 2)} m³/s の ${ARID_WATER.gwUsable} を 1 人年 ${ARID_WATER.waterPerCapita} m³ で割った人数 ÷ ${PREMODERN_SHARE}）${eco.waterFactor[i] < 1 ? `。上限で収容力は ${cutText(1 - eco.waterFactor[i])}` : '。上限より低いので効いていない'}。ワジは流量 ${fmt(world.hydrology.riverThreshold * WADI_RATIO)} m³/s 以上。係数は仮置き`,
        sign: eco.waterFactor[i] < 1 ? 'down' : 'neutral',
      });
    }
    const lim = eco.limit[i];
    out.push({
      topic: '人口収容力',
      result: `${fmt(eco.capacity[i], 1)} 人/km²（${lim === Limit.None ? '目立った制約なし' : `主な制約: ${LIMIT_INFO[lim]}`}）`,
      reasons,
    });
  }

  // ---------------- 資源
  {
    const reasons: Reason[] = [];
    for (const k of RESOURCE_TYPES) {
      const v = world.resources[k][i];
      if (v >= DEPOSIT_THRESHOLD) reasons.push({ cause: `${RESOURCE_INFO[k].name}（豊度 ${fmt(v * 100)}%）`, effect: RESOURCE_INFO[k].origin, sign: 'up' });
    }
    out.push({ topic: '天然資源', result: reasons.length ? reasons.map((r) => r.cause.split('（')[0]).join('・') : '目立った資源なし', reasons });
  }

  // ---------------- 魔物と生態
  {
    const mon = world.monsters;
    const mana = world.mana;
    const reasons: Reason[] = [
      {
        cause: `生物が吸収するマナ（大気マナ × 一次生産 ${fmt(world.ecology.npp[i])} g/m²）`,
        effect: `魔性を帯びた生物量は平均の ${fmt(mon.magicBiomass[i], 1)} 倍 → 魔物の生息密度 ${fmt(mon.density[i] * 100)}%`,
        sign: mon.density[i] > 0.5 ? 'up' : 'neutral',
      },
      {
        cause: `マナ指数 ${fmt(mana.index[i], 1)}・餌${world.ecology.npp[i] < 600 ? 'が乏しい' : 'は十分'}`,
        effect: `マナ過多で飢えた個体ほど狂暴化する → 攻撃性 ${fmt(mon.aggression[i] * 100)}%`,
        sign: mon.aggression[i] > 0.4 ? 'up' : 'neutral',
      },
    ];
    if (mon.threat[i] > 0.05) {
      reasons.push({
        cause: `人への脅威 ${fmt(mon.threat[i] * 100)}%`,
        effect: `耕地・家畜の防衛と被害で人口収容力は ${cutText(mon.threat[i] * MONSTER_CAPACITY_COST)}`,
        sign: 'down',
      });
    }
    const level = mon.threat[i] > 0.7 ? '魔物が跋扈する' : mon.threat[i] > 0.3 ? '魔物が出没する' : mon.density[i] > 0.4 ? '魔性の生物は多いがおとなしい' : '魔物は少ない';
    out.push({ topic: '魔物と生態', result: level, reasons });
  }

  // ---------------- 地域性（ここに都市ができたら）
  {
    const traits = regionalTraits(world, i);
    const reasons: Reason[] = traits.flatMap((t) => [
      { cause: `${t.name}（${fmt(t.score * 100)}%）`, effect: t.chain.join(' '), sign: 'up' as Effect },
    ]);
    out.push({ topic: '地域性', result: traits.length ? traits.map((t) => t.name).slice(0, 3).join('・') : '目立った特色なし', reasons });
  }
  return out;
}

/** マナ: どこで湧き、どう運ばれ、どこへ消えるか */
function explainMana(world: World, i: number): Explanation {
  const m = world.mana;
  const lvl = manaLevel(m.index[i]);
  const parts = manaSourceParts(world, i, m.hotspots);
  const reasons: Reason[] = [];
  if (parts.rift > 0.2) reasons.push({ cause: '発散境界・リフトの近く', effect: 'マントルの上昇流とともにマナが湧き上がる', sign: 'up' });
  if (parts.arc > 0.15) reasons.push({ cause: '沈み込み帯の火山弧', effect: '沈み込むプレートから絞り出されたマナがマグマとともに上昇する', sign: 'up' });
  if (parts.collision > 0.1) reasons.push({ cause: '大陸どうしの衝突帯', effect: '押し合う地殻の圧力でマナが絞り出される（火山弧とは別の発生源）', sign: 'up' });
  // 高山の項は地殻が活動している山だけ（mana.ts の tectonicActivity）。活動していない高い山は「漏れていない」と説明する
  const gen = genesisAt(world, i);
  const info = gen ? GENESIS_INFO[gen] : undefined;
  const e = world.elevation[i];
  if (parts.mountain > 0.15) reasons.push({ cause: `標高 ${fmt(e)} m の活動中の山地（地殻の活動性 ${fmt(parts.reliefActivity * 100)}%）`, effect: '造山・火山の活動が続き、厚い山根が深部の地脈に届いて、断層からマナが漏れ出す', sign: 'up' });
  else if (info && e >= 500 && !info.active) {
    // 地形モデル 3: 活動していない二次地形が主因の山地（mana.ts reliefActivity で高山の項の活動性に上限をかけている）
    reasons.push({
      cause: `標高 ${fmt(e)} m の${info.short}（成因: ${info.name}。高山の項に使う活動性 ${fmt(parts.reliefActivity * 100)}%、境界・ホットスポットからの近似では ${fmt(parts.activity * 100)}%）`,
      effect: `成因から、活動していない古い山地と判定。${info.mana}`,
      sign: 'down',
    });
  } else if (info && e >= 500 && parts.reliefActivity < parts.activity - 1e-6) {
    // 活動中の成因でも、マグマを伴わない断層隆起は弱い放出だけ（GENESIS_ACTIVITY_CAP）
    reasons.push({ cause: `標高 ${fmt(e)} m の${info.short}（成因: ${info.name}。高山の項に使う活動性 ${fmt(parts.reliefActivity * 100)}%）`, effect: info.mana, sign: 'neutral' });
  } else if (e >= 1500 && parts.activity < 0.2) {
    reasons.push({
      cause: `標高 ${fmt(e)} m の山地（プレート境界から ${fmt(world.boundary.distanceKm[i])} km、活動中の境界・ホットスポットから遠い。活動性 ${fmt(parts.activity * 100)}%）`,
      effect: info
        ? `${info.short}だが、境界・ホットスポットからの近似で活動性が低く、活動していない古い山地と見なす。断層が閉じていて、マナはほとんど漏れていない`
        : world.secondary
          ? '二次地形の成因は付いていない（テクトニクスの隆起が主の山地）が、境界・ホットスポットからの近似で活動性が低く、活動していない古い山地と見なす。断層が閉じていて、マナはほとんど漏れていない'
          : '活動していない古い山地と見なす（地形モデル 1・2 の世界では成因を判定していない）。断層が閉じていて、マナはほとんど漏れていない',
      sign: 'down',
    });
  }
  if (parts.hotspot > 0.2) reasons.push({ cause: 'ホットスポット（マントルプルーム）', effect: '地球深部から直接マナが噴き上がる', sign: 'up' });
  // 地形モデル 3: 現役のホットスポット火山の火道（mana.ts ventAt・MANA.emitVent）
  const vent = ventAt(world, i);
  if (vent > 0.2) reasons.push({ cause: `現役のホットスポット火山の火道（火道の強さ ${fmt(vent * 100)}%）`, effect: 'プルームのマナが地殻の中で広がる前に、開いた火道から地表へ噴き出す', sign: 'up' });
  if (m.ley[i] > 0.5) reasons.push({ cause: `地脈 ${fmt(m.ley[i] * 100)}%`, effect: 'プレート境界の破砕帯がマナの通り道（レイライン）になっている', sign: 'up' });
  const local = 0.6 * m.emission[i];
  if (m.ambient[i] > local * 1.5) reasons.push({ cause: '卓越風', effect: '風上の湧出地から大気に乗って運ばれてきたマナが大半', sign: 'neutral' });
  if (world.climate.precipitation[i] > 1500) reasons.push({ cause: `年 ${fmt(world.climate.precipitation[i])} mm の雨`, effect: '大気中のマナが雨で洗い落とされ、川へ流れる', sign: 'down' });
  if (world.elevation[i] >= 0 && world.ecology.npp[i] > 1200) reasons.push({ cause: '豊かな森林', effect: '生物がマナを吸収する（森はマナの吸収源）', sign: 'down' });
  if (world.resources.manaCrystal[i] >= DEPOSIT_THRESHOLD) {
    // 結晶化の原因別量のうち最も多いもので説明する
    const by = m.crystalBy;
    const causes: [number, string, string][] = [
      [by.lake[i], '湖', '川が湖に運んだマナが湖底で結晶化し、魔石の鉱床になっている'],
      [by.terminal[i], '内陸の終点（塩原・内陸湖の底）', '流れが尽きる所で、水が運んだマナが蒸発とともに結晶化している'],
      [by.evaporite[i], '乾燥地の蒸発岩', '蒸発した水に溶けていたマナが地表で結晶化している（運ばれずに残った分）'],
      [by.delta[i], '河口・三角州', '川が海まで運んだマナの一部が三角州で結晶化している'],
    ];
    causes.sort((a, b) => b[0] - a[0]);
    reasons.push({ cause: causes[0][1], effect: causes[0][2], sign: 'up' });
  }
  if (!reasons.length) reasons.push({ cause: '湧出源から遠い', effect: '安定した地塊で、マナはわずかに漂う程度', sign: 'down' });
  return { topic: 'マナ', result: `${lvl.name}（指数 ${fmt(m.index[i], 1)}）`, reasons };
}

/** 水: この地点の水にどれだけマナが溶けているか（水中マナ濃度指数 waterMana。大気のマナとは別） */
export function explainWater(world: World, i: number): Explanation | null {
  const kind = waterKind(world, i);
  if (kind === 'sea') return null;
  const m = world.mana;
  const h = world.hydrology;
  const wm = m.waterMana[i];
  const ok = isDrinkable(wm);
  const reasons: Reason[] = [];
  if (kind === 'lake') {
    const out = h.flowTo[i] < 0 ? 0 : m.outFrac[i];
    reasons.push({
      cause: h.flowTo[i] < 0 ? '流れ出る川のない湖（内陸湖・塩原の終点）' : `湖（入る水のうち流れ出るのは ${fmt(out * 100)}%）`,
      effect: '川が運んだマナが湖にとどまり、蒸発で濃くなる。濃い分は湖底で結晶化する',
      sign: out < 0.5 ? 'up' : 'neutral',
    });
  } else if (kind === 'river') {
    reasons.push({
      cause: `流量 ${fmt(h.flux[i])} m³/s の川`,
      effect: ok ? '上流で雨に落ちたマナを運ぶが、水量が多く、岸の土や生物に吸われて薄まっている' : '上流で雨に落ちたマナが溶けたまま運ばれてきている',
      sign: ok ? 'down' : 'up',
    });
  } else {
    reasons.push({
      cause: `大気のマナ（指数 ${fmt(m.index[i], 1)}）と年 ${fmt(world.climate.precipitation[i])} mm の雨`,
      effect: ok ? '近くにマナの湧出地がなく、雨が洗い落とすマナは薄い。雨が斜面を流れるだけの小川・湧き水はきれい' : '近くの湧出地のマナが雨に溶け、小川・湧き水にもマナが混じる',
      sign: ok ? 'down' : 'up',
    });
  }
  reasons.push({
    cause: `水中マナ濃度指数 ${fmt(wm, 2)}`,
    effect: `飲める上限 ${DRINKABLE_WATER_MANA_MAX}（仮置き）${ok ? '以下' : 'を超える'}。マナは硫黄に似て、薄ければ平気だが濃い水を飲み続けると人は体調を崩す`,
    sign: ok ? 'neutral' : 'up',
  });
  const what = kind === 'lake' ? '湖' : kind === 'river' ? '川' : '小川・湧き水';
  return { topic: '水', result: ok ? `飲める${what}の水` : `マナの溶けた${what}の水（人には飲めない）`, reasons };
}


/** 16 方位の 8 分割（流れていく向き） */
const DIR8 = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'];
export const towardName = (u: number, v: number) => DIR8[Math.round(((((Math.atan2(u, v) * 180) / Math.PI) + 360) % 360) / 45) % 8];

/**
 * 海流の説明（次の作業 12 周目）: 気候の計算（climate.ts currentParts）の内訳を、同じ式・同じ東西の陸までの距離で示す。
 * 計算していないもの（深層循環・季節変動・中規模渦・潮汐・エクマン層の鉛直構造）は計算していないと明記する
 */
export function explainCurrent(world: World, i: number): Explanation | null {
  const c = currentExplain(world, i);
  if (!c) return null;
  const cellKm = (Math.PI * 6371) / getGrid().H;
  const a = Math.abs(c.lat);
  const hemi = c.lat >= 0 ? '北半球' : '南半球';
  const ms = c.speed * SAIL.currentMs;
  const reasons: Reason[] = [];
  const band = c.wSub > 0.5 ? '亜熱帯環流' : c.wPolar > 0.5 ? (c.open ? '周極流' : '亜寒帯環流') : '高緯度の弱い西向きの流れ';
  reasons.push({
    cause: `緯度 ${fmt(a, 1)}°（${hemi}）`,
    effect: `${band}の帯（亜熱帯環流の重み ${fmt(c.wSub * 100)}%・亜寒帯環流と周極流の重み ${fmt(c.wPolar * 100)}%）。風成循環の環流は${hemi === '北半球' ? '時計回り' : '反時計回り'}（${hemi === '北半球' ? '北半球' : '南半球'}のコリオリ力によるエクマン輸送の向き。このモデルでは回る向きを緯度で与え、コリオリ力そのものは計算していない）`,
    sign: 'neutral',
  });
  const wDist = c.dW >= CURRENT_MAXD ? `${fmt(CURRENT_MAXD * cellKm)} km 以内に陸なし` : `約 ${fmt(c.dW * cellKm)} km`;
  const eDist = c.dE >= CURRENT_MAXD ? `${fmt(CURRENT_MAXD * cellKm)} km 以内に陸なし` : `約 ${fmt(c.dE * cellKm)} km`;
  reasons.push({ cause: `西の陸まで ${wDist}・東の陸まで ${eDist}`, effect: '海盆の中の位置（西岸に近いほど西岸境界流、東岸に近いほど東岸境界流が強い）', sign: 'neutral' });
  if (c.wSub > 0.05) {
    reasons.push({ cause: `赤道海流・偏西風海流（東西成分 ${fmt(c.subU, 2)}）`, effect: c.subU < 0 ? '低緯度の貿易風に押されて西へ流れる（赤道海流）' : '中緯度の偏西風に押されて東へ流れる（偏西風海流）', sign: 'neutral' });
    if (Math.abs(c.subWest) > 0.05) reasons.push({ cause: `西岸境界流（南北成分 ${fmt(c.subWest, 2)}）`, effect: '海盆の西の縁（大陸の東岸沖）で極向きに強く流れる（西岸強化。地球の黒潮・湾流）→ 暖流', sign: 'up' });
    if (Math.abs(c.subEast) > 0.05) reasons.push({ cause: `東岸境界流（南北成分 ${fmt(c.subEast, 2)}）`, effect: '海盆の東の縁（大陸の西岸沖）で赤道向きにゆっくり流れる（地球のカリフォルニア海流・ペルー海流）→ 寒流', sign: 'down' });
  }
  if (c.wPolar > 0.05) reasons.push({ cause: `${c.open ? '周極流' : '亜寒帯環流'}（東西 ${fmt(c.polU, 2)}・南北 ${fmt(c.polV, 2)}）`, effect: c.open ? '東西に陸のない帯を偏西風が東へ押し続ける（地球の南極環流）' : '亜熱帯環流と逆回りの環流（地球の親潮・アラスカ海流の環流）', sign: 'neutral' });
  reasons.push({
    cause: `海面水温偏差 ${c.sst >= 0 ? '+' : ''}${fmt(c.sst, 1)}°C`,
    effect: `南北の流れの分 ${c.anomalyFlow >= 0 ? '+' : ''}${fmt(c.anomalyFlow, 1)}°C（極向き = 暖・赤道向き = 寒）${c.anomalyUpwelling < 0 ? `、東岸の湧昇の分 ${fmt(c.anomalyUpwelling, 1)}°C（冷たい深層水が上がる）` : ''}。合計を ±7°C で頭打ちにし、海の上で平滑化した値`,
    sign: c.sst > 0.8 ? 'up' : c.sst < -0.8 ? 'down' : 'neutral',
  });
  reasons.push({ cause: '計算していないもの', effect: '深層循環（熱塩循環）・季節変動・中規模の渦・潮汐・エクマン層の鉛直構造は計算していない。流速は無次元の成分を 1 = 0.5 m/s として航路の計算に使う（仮置き）', sign: 'neutral' });
  return {
    topic: '海流',
    result: `${towardName(c.u, c.v)}向き・約 ${fmt(ms, 2)} m/s・${c.sst > 0.8 ? '暖流' : c.sst < -0.8 ? '寒流' : '暖寒の偏りは小さい'}`,
    reasons,
  };
}
