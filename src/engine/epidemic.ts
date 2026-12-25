// 次の作業 53 周目（docs/fix-report.md 次の作業 53 周目）: 疫病。歴史の計算（history.ts）と表示・試験・監査が、同じ式と係数を使う。
// 係数はすべて仮置き（向きと桁だけを、交易路に沿って数年で広がった地球の大流行に合わせた。値は文献と照合していない）。病気の種類・症状は計算しない。
//
// 1. 込み具合（州ごと 0..1）= 人口密度 / (人口密度 + crowdKm2) × (tradeless + (1 − tradeless) × 交易の通行量)。都市の規模は歴史の計算に記録がないので、人口密度と交易の通行量で代える
// 2. 起きる場所と頻度: 人口 × 込み具合 caseYears 人年ごとに 1 度の割合で、込み具合で重みをつけた人口の多い州に起きる。10 年に多くて 1 度。人が少なくまばらな時代にはほとんど起きない
// 3. 疫病ごとに、広がりやすさ c（1 人が何人にうつすかの代わり。spreadMin〜spreadMax で、大きいほどまれ）と、かかった人のうち死ぬ割合 f（fatalMin〜fatalMax、対数で一様）を引く
// 4. 根付くか・かかる人: 州でかかる人の割合 = かかりうる人の割合 − 1 / (c × 込み具合)。takeHold 未満なら、その州では流行しない（まばらな土地や、免疫の人が多い土地で止まる）
// 5. 伝わり方: 既存のつながりだけをたどる。交易網の区間（陸・近海・外洋の航路）は交易量 0..1、陸の人の移動は 1 ターンの人数 / movers（上限 1）を、つながりの強さ w とする。
//    隣の州まで 州の間の距離 / (速さ × w) 年かかり、1 つの州の流行の続く stay 年より長くかかるつながりは伝わらない。最も早く着く道を選ぶ。つながりのない州には届かない。
//    10 年の刻みをまたぐときは、次の刻みの交易網・人の移動で続きを解く。同じ疫病は同じ州に 2 度は来ないので、必ず終わる
// 6. 人口: 流行した州の人口が min(lossMax, かかる人の割合 × f) だけ減る。人口の目標（土地の収容力・干ばつ・冷え込み・塩分）は動かさないので、凶作の成分とは重ならない。
//    以後は歴史の人口の式（目標より少なければ 10 年で差の 18% を埋める）と人の移動で戻る。別の倍率は足さない: 兵力は人口から、交易の富は次に交易網を引き直す年の人口から決まる
// 7. 免疫: かかった人の割合だけ、かかりうる人が減る。人が入れ替わる immuneYears 年ごとに 1/e になる。病気の種類を分けないので、別の疫病にも同じだけ効く
// 死ぬのは人間だけを数える（魔族がかかるかは設定に定めがなく、計算しない。ただし魔族の数は人の人口に対する比で出しているので、推定の数は人と一緒に減って戻る）。魔物は動かさない
import type { Rng } from './random';

export const EPI = {
  crowdKm2: 5, tradeless: 0.5,
  caseYears: 5e9,
  spreadMin: 1.5, spreadMax: 8,
  fatalMin: 0.05, fatalMax: 0.5,
  takeHold: 0.05, lossMax: 0.35,
  landKm: 1000, seaKm: 4000, stay: 3, movers: 20_000,
  immuneYears: 40,
  /** 年代記に大流行として書く境目: 死者 / 始まる前の世界の人口 */
  major: 0.01,
} as const;

export type EpidemicPath = 'origin' | 'land' | 'sea' | 'ocean' | 'migration';
export interface EpidemicHit {
  province: number;
  /** うつした州（始まりの州は −1）と、たどったつながり */
  from: number;
  by: EpidemicPath;
  /** 届いた年（小数。始まりの州は始まりの年）と、人口を減らしたターンの年 */
  at: number;
  turn: number;
  /** かかった人の割合・人口の減る割合・減った人数 */
  attack: number;
  loss: number;
  lost: number;
}
/** 歴史に記録する疫病 */
export interface Epidemic {
  year: number;
  province: number;
  spread: number;
  fatal: number;
  /** 始まる前の世界の人口 */
  people: number;
  hits: EpidemicHit[];
  /** 最後の州の流行が終わった年（続いている間は null） */
  end: number | null;
}

export const crowding = (density: number, traffic: number): number =>
  (density / (density + EPI.crowdKm2)) * (EPI.tradeless + (1 - EPI.tradeless) * traffic);
/** かかる人の割合（全住民に対する。根付かなければ 0） */
export function attackShare(spread: number, crowd: number, immune: number): number {
  const v = crowd > 0 ? 1 - immune - 1 / (spread * crowd) : 0;
  return v >= EPI.takeHold ? v : 0;
}
/** つながりをたどるのにかかる年数。1 つの州の流行の続く年数より長ければ伝わらない（Infinity） */
export function passYears(km: number, by: EpidemicPath, weight: number): number {
  const t = km / ((by === 'sea' || by === 'ocean' ? EPI.seaKm : EPI.landKm) * Math.min(1, weight));
  return t <= EPI.stay ? t : Infinity;
}
/** 1 年あたりに疫病の起きる割合（州ごと） */
export const outbreakRate = (people: number, crowd: number): number => (people * crowd) / EPI.caseYears;

/** 疫病だけの乱数の列（history.ts が年ごとに fork('epidemic-y' + 年) で作る）で、起きるか・場所・性質を引く。ほかの判定の列には触れない */
export function drawEpidemic(rng: Rng, rates: ArrayLike<number>, years: number): { province: number; spread: number; fatal: number } | null {
  let total = 0;
  for (let i = 0; i < rates.length; i++) total += rates[i];
  if (!(total > 0) || rng.next() >= 1 - Math.exp(-total * years)) return null;
  let u = rng.next() * total, k = 0;
  while (k < rates.length - 1 && u >= rates[k]) u -= rates[k++];
  const spread = 1 / (1 / EPI.spreadMin - rng.next() * (1 / EPI.spreadMin - 1 / EPI.spreadMax));
  return { province: k, spread, fatal: EPI.fatalMin * (EPI.fatalMax / EPI.fatalMin) ** rng.next() };
}

export interface EpidemicInput {
  year: number;
  step: number;
  /** 州の人口（このターンの人口の更新と人の移動の後。流行した州の分だけ書き換える） */
  pop: Float32Array;
  areaKm2: (i: number) => number;
  traffic: ArrayLike<number>;
  /** このターンの前の交易網の区間と、このターンの陸の人の移動 */
  edges: readonly { a: number; b: number; flow: number; sea: boolean; ocean?: number }[];
  moves: readonly { from: number; to: number; amount: number }[];
  km: (a: number, b: number) => number;
  rng: Rng;
}
interface Link { to: number; by: EpidemicPath; weight: number }
/** そのターンに疫病をうつしうるつながり（交易は両向き、人の移動は移った向きだけ） */
export function epidemicLinks(n: number, edges: EpidemicInput['edges'], moves: EpidemicInput['moves']): Link[][] {
  const out: Link[][] = Array.from({ length: n }, () => []);
  for (const e of edges) {
    const by = e.ocean !== undefined ? 'ocean' as const : e.sea ? 'sea' as const : 'land' as const;
    out[e.a].push({ to: e.b, by, weight: e.flow });
    out[e.b].push({ to: e.a, by, weight: e.flow });
  }
  const sum = new Map<string, { from: number; to: number; amount: number }>();
  for (const m of moves) {
    const k = `${m.from}/${m.to}`, x = sum.get(k);
    if (x) x.amount += m.amount; else sum.set(k, { from: m.from, to: m.to, amount: m.amount });
  }
  for (const m of sum.values()) out[m.from].push({ to: m.to, by: 'migration', weight: Math.min(1, m.amount / EPI.movers) });
  return out;
}

/** 疫病の 1 ターン。immune（州 → 免疫のある人の割合）と list（記録）を書き換え、このターンに終わった疫病を返す */
export function epidemicStep(inp: EpidemicInput, immune: Float64Array, list: Epidemic[]): Epidemic[] {
  const { year, pop } = inp, n = pop.length, until = year + inp.step, fade = Math.exp(-inp.step / EPI.immuneYears);
  for (let i = 0; i < n; i++) immune[i] *= fade;
  const crowd = Float64Array.from({ length: n }, (_, i) => crowding(pop[i] / Math.max(1, inp.areaKm2(i)), inp.traffic[i]));
  const drawn = drawEpidemic(inp.rng, Float64Array.from(crowd, (c, i) => outbreakRate(pop[i], c)), inp.step);
  if (drawn && attackShare(drawn.spread, crowd[drawn.province], immune[drawn.province]) > 0) {
    let people = 0;
    for (let i = 0; i < n; i++) people += pop[i];
    list.push({ year, ...drawn, people, hits: [], end: null });
  }
  const done: Epidemic[] = [];
  const active = list.filter((e) => e.end === null);
  if (!active.length) return done;
  const links = epidemicLinks(n, inp.edges, inp.moves);
  for (const e of active) {
    const had = new Set(e.hits.map((x) => x.province));
    // 届く年の早い順に確かめる（同じ年なら州の番号の順）
    const best = new Map<number, { from: number; by: EpidemicPath; at: number }>();
    const reach = (from: number, at: number) => {
      for (const l of links[from]) {
        if (had.has(l.to)) continue;
        const t = Math.max(year, at + passYears(inp.km(from, l.to), l.by, l.weight)), old = best.get(l.to);
        if (t < until && (!old || t < old.at)) best.set(l.to, { from, by: l.by, at: t });
      }
    };
    if (!e.hits.length) best.set(e.province, { from: -1, by: 'origin', at: e.year });
    // 前のターンに届いた州のうち、まだ流行の続いている州から
    for (const x of e.hits) if (x.at + EPI.stay > year) reach(x.province, x.at);
    while (best.size) {
      let i = -1;
      for (const [k, v] of best) if (i < 0 || v.at < best.get(i)!.at || (v.at === best.get(i)!.at && k < i)) i = k;
      const v = best.get(i)!, attack = attackShare(e.spread, crowd[i], immune[i]);
      best.delete(i);
      had.add(i);
      if (!attack) continue;
      const before = pop[i], loss = Math.min(EPI.lossMax, attack * e.fatal);
      pop[i] *= 1 - loss;
      immune[i] += attack;
      e.hits.push({ province: i, ...v, turn: year, attack, loss, lost: before - pop[i] });
      reach(i, v.at);
    }
    // 同じターンに先の疫病が始まりの州へ届き、免疫で根付かなかったものは、起きなかったものとして記録しない
    if (!e.hits.length) { list.splice(list.indexOf(e), 1); continue; }
    const last = Math.max(...e.hits.map((x) => x.at)) + EPI.stay;
    if (last <= until) { e.end = last; done.push(e); }
  }
  return done;
}
