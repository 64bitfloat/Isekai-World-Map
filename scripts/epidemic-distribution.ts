// 疫病の計測（次の作業 53 周目）。同じシードの歴史を、疫病なし（版 34 と同じ）とあり（画面と同じ）で解き、表（Markdown）と生の集計（JSON）を書く。歴史・保存は変えない。
// 実行（リポジトリの直下で）: ./node_modules/.bin/jiti scripts/epidemic-distribution.ts <出力の名前（拡張子なし）> [シード...]
// 1 回ごとの死者は、歴史の計算がその場で引いた人数（History.epidemics）そのもの。後の歴史の分かれは混じらない。
// 歴史どうしの比較には、死ぬ割合の上限だけをごく小さく（TINY）した歴史も並べる。疫病がほとんど効かないのに出る差は、歴史が小さな違いから分かれるための揺れで、「あり」の差を読む物差しにする
// （0.0005・0.001 では、6 シードのうち 5 つで歴史がほとんど分かれず物差しにならなかったので、噴火の計測と同じくらいの 0.005・0.01 にした）
// 1 シード 1〜2 分・約 900 MB。シードは 1 つずつ計算し、歴史は残さない
import { writeFileSync } from 'node:fs';
import { generateWorld } from '../src/engine/world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_STEP, HISTORY_YEARS, simulateHistory, snapshotAt, type History } from '../src/engine/history';
import { EPI, type EpidemicPath } from '../src/engine/epidemic';
import { PATH_NAME, isMajor, landEpidemic, recoveryYears } from '../src/engine/epidemicView';
import { middleMean, quantile, warDistribution } from '../src/engine/warStats';

const [out = 'epidemic-distribution', ...args] = process.argv.slice(2);
const seeds = args.length ? args : ['isekai', 'alpha', 'bravo', 'charlie', 'delta', 'echo'];
/** 回数と規模は、疫病ありの歴史だけを解いて多めのシードでも数える */
const COUNT_SEEDS = [...new Set([...seeds, 'foxtrot', 'golf', 'hotel', 'india', 'juliet', 'kilo'])];
const TINY = [0.005, 0.01];
const YEARS = [1000, 2000, 3000];
const sum = (xs: ArrayLike<number>) => Array.from(xs).reduce((a, b) => a + b, 0);

function measure(h: History) {
  const d = warDistribution(h, HISTORY_YEARS);
  return { people: YEARS.map((y) => sum(snapshotAt(h, y).population)), top3000: d.tops[HISTORY_YEARS / HISTORY_STEP].share, topEver: Math.max(...d.tops.map((t) => t.share)), nations: snapshotAt(h, HISTORY_YEARS).capital.filter((c) => c >= 0).length };
}
type M = ReturnType<typeof measure>;
/** 疫病ごとの記録 */
function rowsOf(h: History) {
  return h.epidemics!.map((e) => {
    const x = landEpidemic(h, e, HISTORY_YEARS)!, last = Math.max(...e.hits.map((v) => v.turn)), by: Partial<Record<EpidemicPath, number>> = {};
    for (const v of e.hits) by[v.by] = (by[v.by] ?? 0) + 1;
    // 最も重かった 10 年: 疫病で減った人数 ÷ 前の記録の世界の人口 = その 10 年の人口増減率の低下（人の移動・戦争の前の直接の分）
    const turns = [...new Set(e.hits.map((v) => v.turn))].map((t) => sum(e.hits.filter((v) => v.turn === t).map((v) => v.lost)) / sum(snapshotAt(h, t - HISTORY_STEP).population));
    // 国ごと: 流行したターンごとに、その記録の領土で「疫病で減った人数 ÷ 疫病の直前の人口」を出し、ターンをまたぐ分は残る割合を掛け合わせる（州が 4 つ以上の国だけ）。
    // 分母も同じターンの領土で数える（後の年の人口で割ると、その間に州を失った国の割合が実際より大きく出る）
    const keep = new Map<number, number>();
    for (const t of new Set(e.hits.map((v) => v.turn))) {
      const s = snapshotAt(h, t), now = new Map(e.hits.filter((v) => v.turn === t).map((v) => [v.province, v]));
      for (const id of new Set([...now.keys()].map((i) => s.owner[i]))) {
        const mine = [...s.owner].flatMap((o, i) => (o === id ? [i] : []));
        if (id < 0 || mine.length < 4) continue;
        const before = sum(mine.map((i) => { const v = now.get(i); return v ? v.lost / v.loss : s.population[i]; })), lost = sum(mine.map((i) => now.get(i)?.lost ?? 0));
        keep.set(id, (keep.get(id) ?? 1) * (1 - lost / before));
      }
    }
    const nations = [...keep.values()].map((v) => 1 - v);
    // 交易の通行量: 流行した州が世界に占める割合の、流行の前と、終わった後の最初の引き直し
    const share = (t: { traffic: Float32Array } | undefined) => { const all = t ? sum(t.traffic) : 0; return all > 0 ? sum(e.hits.map((v) => t!.traffic[v.province])) / all : NaN; };
    return { year: e.year, end: e.end, spread: e.spread, fatal: e.fatal, by, places: e.hits.length, lost: x.lost, world: x.lost / e.people, rate: x.rate, worst: Math.max(...e.hits.map((v) => v.loss)), decade: Math.max(...turns), back: x.back === null ? null : x.back - last, last, reached: x.to, major: isMajor(e, x.lost), nation: Math.max(0, ...nations), traffic: [share(h.trade.filter((t) => t.year < e.year).at(-1)), share(h.trade.find((t) => t.year >= last))] };
  });
}
type R = ReturnType<typeof rowsOf>[number];
interface Row { seed: string; list: R[]; on: M; off: M; tiny: M[] }
const all: Row[] = [], counts: { seed: string; list: R[] }[] = [];
for (const seed of COUNT_SEEDS) {
  const t = Date.now(), world = generateWorld({ seed }), on = simulateHistory({ ...world }), list = rowsOf(on);
  counts.push({ seed, list });
  if (seeds.includes(seed)) {
    const mOn = measure(on), off = simulateHistory(world, { epidemic: false });
    if (off.epidemics?.length) throw new Error(`${seed}: 止めた歴史に疫病がある`);
    const mOff = measure(off), coef = EPI as { lossMax: number }, keep = coef.lossMax, tiny: M[] = [];
    for (const v of TINY) { coef.lossMax = v; tiny.push(measure(simulateHistory({ ...world }))); }
    coef.lossMax = keep;
    all.push({ seed, list, on: mOn, off: mOff, tiny });
  }
  console.log(`${seed} 疫病 ${list.length} 回・大流行 ${list.filter((x) => x.major).length} 回 ${((Date.now() - t) / 1000).toFixed(0)}s`);
}
const pct = (v: number, d = 1) => (Number.isFinite(v) ? `${(v * 100).toFixed(d)}%` : '—'), mil = (v: number) => (v / 1e6).toFixed(1), sign = (v: number) => (v >= 0 ? '+' : '−');
const rel = (a: number, b: number) => `${sign(b / a - 1)}${Math.abs((b / a - 1) * 100).toFixed(1)}%`, pt = (a: number, b: number) => `${sign(b - a)}${Math.abs((b - a) * 100).toFixed(1)} ポイント`, num = (a: number, b: number) => `${sign(b - a)}${Number(Math.abs(b - a).toFixed(1))}`;
const two = (f: (m: M) => number, show: (v: number) => string, diff: (a: number, b: number) => string) => { const a = all.map((r) => f(r.off)), b = all.map((r) => f(r.on)); return `${show(middleMean(a))} | ${show(middleMean(b))} | ${diff(middleMean(a), middleMean(b))} | ${a.map((v, k) => diff(v, b[k])).join('・')} | ${TINY.map((_, t) => { const c = all.map((r) => f(r.tiny[t])); return `${diff(middleMean(a), middleMean(c))}（${a.map((v, k) => diff(v, c[k])).join('・')}）`; }).join(' ／ ')}`; };
const E = counts.flatMap((c) => c.list), big = E.filter((x) => x.major), tri = (xs: number[], f: (v: number) => string) => (xs.length ? `${f(quantile(xs, 0.5))} / ${f(quantile(xs, 0.9))} / ${f(Math.max(...xs))}` : '—');
const PLACES = [1, 2, 10, 30, 60, 1e9], WORLD = [0, 0.001, 0.005, EPI.major, 0.02, 0.05, 1];
const bins = (cut: number[], f: (x: R) => number, name: (a: number, b: number) => string) => cut.slice(0, -1).map((a, k) => { const n = E.filter((x) => f(x) >= a && f(x) < cut[k + 1]).length; return `| ${name(a, cut[k + 1])} | ${n} | ${pct(n / E.length)} |`; }).join('\n');
const back = (list: R[]) => { const done = list.filter((x) => x.back !== null).map((x) => x.back!); return `戻った ${done.length}/${list.length} 回。戻った分の年数 中央 / 上位 1 割 / 最大 ${tri(done, String)}`; };
const paths = (x: R) => (Object.keys(PATH_NAME) as EpidemicPath[]).filter((k) => x.by[k]).map((k) => `${PATH_NAME[k]} ${x.by[k]}`).join('・');
const gaps = counts.flatMap((c) => { const y = c.list.filter((x) => x.major).map((x) => x.year); return y.slice(1).map((v, k) => v - y[k]); });
writeFileSync(`${out}.md`, `# 疫病の計測

- 作り方: \`./node_modules/.bin/jiti scripts/epidemic-distribution.ts ${out}${args.length ? ` ${args.join(' ')}` : ''}\`（この表は自動で書いたもの。手で直さない）
- 対象: 疫病なしとの比較は ${seeds.length} シード（${seeds.join('・')}）、回数と規模は ${counts.length} シード。すべて自動で進めた歴史。エンジン版 ${HISTORY_ENGINE_VERSION}・乱数版 ${HISTORY_RNG_VERSION}。「なし」は版 34 と同じ歴史
- 係数（すべて仮置き）: ${JSON.stringify(EPI)}
- 死者は、歴史の計算がその場で引いた人数。流行の始まりから最終到達の記録年までの直接の分だけで、後の歴史の分かれは含まない
- 年の読み方: 「記録年」は 10 年の刻みの初めの年で、その年から 10 年の間に届いた流行をまとめて人口に入れる。「到達年」は州に実際に届いた年（小数は切り捨て）。最終到達の記録年は、最後の州の到達年より最大 ${HISTORY_STEP - 1} 年早い。画面の「疫病の記録」に出る年は到達年
- 流行した州の人口（被害の前の人口）: 州ごとの、流行の直前の人口の合計。2 つ以上の記録年にまたがる流行では、始まりの年に一斉に数えた人口ではない

## 回数（3000 年）
${counts.length} シードで ${E.length} 回。1 シードの回数 最小 ${Math.min(...counts.map((c) => c.list.length))}・中央 ${middleMean(counts.map((c) => c.list.length))}・最大 ${Math.max(...counts.map((c) => c.list.length))}。大流行（死者が世界の人口の ${EPI.major * 100}% 以上）は ${big.length} 回、1 シードで 最小 ${Math.min(...counts.map((c) => c.list.filter((x) => x.major).length))}・中央 ${middleMean(counts.map((c) => c.list.filter((x) => x.major).length))}・最大 ${Math.max(...counts.map((c) => c.list.filter((x) => x.major).length))}。大流行から次の大流行の始まりまで 中央 / 上位 1 割 / 最大 ${tri(gaps, String)} 年。最初の疫病の年 ${counts.map((c) => `${c.seed} ${c.list[0]?.year ?? 'なし'}`).join('・')}

| 流行した州の数 | 回数 | 割合 |
|---|---|---|
${bins(PLACES, (x) => x.places, (a, b) => (a === 1 ? '1（始まりの州だけ）' : b > 1e6 ? `${a} 以上` : `${a}〜${b - 1}`))}

| 死者 / 始まる前の世界の人口 | 回数 | 割合 |
|---|---|---|
${bins(WORLD, (x) => x.world, (a, b) => (b === 1 ? `${pct(a)} 以上` : `${pct(a)}〜${pct(b)}`))}

届いた道（始まりの州を除く ${sum(E.map((x) => x.places - 1))} 州）: ${(['land', 'sea', 'ocean', 'migration'] as const).map((k) => `${PATH_NAME[k]} ${sum(E.map((x) => x.by[k] ?? 0))}`).join('・')}

## 1 回ごとの大きさ（中央 / 上位 1 割 / 最大）
| 項目 | 全部（${E.length} 回） | 大流行（${big.length} 回） |
|---|---|---|
| 死者 / 始まる前の世界の人口 | ${tri(E.map((x) => x.world), (v) => pct(v, 2))} | ${tri(big.map((x) => x.world), (v) => pct(v, 2))} |
| 死者 / 流行した州の人口 | ${tri(E.map((x) => x.rate), pct)} | ${tri(big.map((x) => x.rate), pct)} |
| 最も重い州で減った割合 | ${tri(E.map((x) => x.worst), pct)} | ${tri(big.map((x) => x.worst), pct)} |
| 最も重い国で減った割合（4 州以上の国） | ${tri(E.map((x) => x.nation), pct)} | ${tri(big.map((x) => x.nation), pct)} |
| 最も重い 10 年の、世界の人口増減率の低下（ポイント） | ${tri(E.map((x) => x.decade), (v) => (v * 100).toFixed(2))} | ${tri(big.map((x) => x.decade), (v) => (v * 100).toFixed(2))} |
| 始まりの年から最終到達の記録年までの年数 | ${tri(E.map((x) => x.last - x.year), String)} | ${tri(big.map((x) => x.last - x.year), String)} |

## 回復
- 式の見込み（目標より少ない州で、減った分が戻るまで）: 半分 ${recoveryYears(0.5)} 年・9 割 ${recoveryYears(0.1)} 年
- 記録（流行した州の人口の合計が、流行の前の数（州ごとの直前の人口の合計）に戻るまで、最後に被害を計上した記録年から数えた年数。人の移動・戦争・農法の伸びを含むので、疫病だけの回復ではない）: 全部は ${back(E)}。大流行は ${back(big)}。戻っていないのは ${E.filter((x) => x.back === null).map((x) => x.year).sort((a, b) => a - b).join('・') || 'なし'} 年に始まったもの
- 交易: 大流行の州が世界の通行量に占める割合は、流行の前 中央 ${pct(quantile(big.map((x) => x.traffic[0]).filter(Number.isFinite), 0.5))} → 終わった後の最初の引き直し 中央 ${pct(quantile(big.map((x) => x.traffic[1]).filter(Number.isFinite), 0.5))}。下がったのは ${big.filter((x) => x.traffic[1] < x.traffic[0]).length}/${big.filter((x) => Number.isFinite(x.traffic[0] + x.traffic[1])).length} 回（間に起きたほかの変化も含む）

## 大流行の一覧（${counts.length} シード）
| シード | 開始年→最終到達の記録年 | 最後の州の到達年 | 広がりやすさ | 死ぬ割合 | 州 | 届いた道 | 死者（百万人） | 世界の人口比 | 流行した州の人口比 | 最も重い州 | 元の数に戻るまで（最後に被害を計上した記録年から） |
|---|---|---|---|---|---|---|---|---|---|---|---|
${counts.flatMap((c) => c.list.filter((x) => x.major).map((x) => `| ${c.seed} | ${x.year}→${x.last} | ${x.reached} | ${x.spread.toFixed(1)} | ${pct(x.fatal, 0)} | ${x.places} | ${paths(x)} | ${mil(x.lost)} | ${pct(x.world, 2)} | ${pct(x.rate)} | ${pct(x.worst)} | ${x.back === null ? '3000 年までに戻らない' : `${x.back} 年`} |`)).join('\n')}

## 疫病なしとの比較（「なし」「あり」はシードの中央 2 つの値の平均）
歴史は小さな違いからも大きく分かれる。疫病がほとんど効かない歴史（右端の列）でも同じくらい動く項目は、疫病の効果とは読めない。

| 項目 | なし | あり | 差 | シードごとの差（${seeds.join('・')}） | 揺れの物差し: 1 州で減る割合の上限を ${TINY.join('・')} にした歴史の、「なし」との差 |
|---|---|---|---|---|---|
${YEARS.map((y, k) => `| ${y} 年の世界の人口（百万人） | ${two((m) => m.people[k], mil, rel)} |`).join('\n')}
| 3000 年の最大の国の面積（陸に占める割合） | ${two((m) => m.top3000, pct, pt)} |
| 全期間の最大の国の面積 | ${two((m) => m.topEver, pct, pt)} |
| 3000 年の国の数 | ${two((m) => m.nations, String, num)} |
`);
writeFileSync(`${out}.json`, JSON.stringify({ seeds, engine: HISTORY_ENGINE_VERSION, rng: HISTORY_RNG_VERSION, coef: EPI, years: YEARS, counts, results: all.map(({ list: _, ...r }) => r) }));
console.log(`書き出した: ${out}.md / ${out}.json`);
