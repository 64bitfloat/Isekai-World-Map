// 灌漑地の塩分の計測（次の作業 51 周目）。同じシードの歴史を、塩分なし（版 32 と同じ）とあり（画面と同じ）で解き、表（Markdown）と生の集計（JSON）を書く。歴史・保存は変えない。
// 実行（リポジトリの直下で）: ./node_modules/.bin/jiti scripts/salinity-distribution.ts <出力の名前（拡張子なし）> [シード...]
// 比べる歴史のほかに、効きの上限だけをごく小さく（TINY）した歴史も解く。塩分がほとんど効かないのに出る差は、歴史が小さな違いから分かれるための揺れで、「あり」の差を読む物差しにする
// 1 シード 40〜120 秒・約 900 MB。シードは 1 つずつ計算し、歴史は残さない
import { writeFileSync } from 'node:fs';
import { generateWorld } from '../src/engine/world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, aridityWeight, foundingCapital, simulateHistory, snapshotAt, type History } from '../src/engine/history';
import { SL, saltFields, saltLoss } from '../src/engine/salinity';
import { medianLife, middleMean, quantile, warDistribution, type Life } from '../src/engine/warStats';

const [out = 'salinity-distribution', ...args] = process.argv.slice(2);
const seeds = args.length ? args : ['isekai', 'alpha', 'bravo', 'charlie', 'delta', 'echo'];
/** 揺れの物差し: 効きの上限 lossMax をこの値にした歴史 */
const TINY = [0.01, 0.02];
const YEARS = [500, 1000, 1500, 2000, 2500, 3000];
const sum = (xs: ArrayLike<number>) => Array.from(xs).reduce((a, b) => a + b, 0);

/** 塩の有無だけが違う 2 つの歴史から、同じ物差しで取る値 */
function measure(h: History, dryLand: Set<number>) {
  const d = warDistribution(h, 3000), end = snapshotAt(h, 3000), firstCap = h.polities.map((_, id) => foundingCapital(h, id));
  const life = (on: boolean): Life[] => h.polities.filter((p) => dryLand.has(firstCap[p.id]) === on).map((p) => ({ id: p.id, from: p.founded, end: p.fell, years: (p.fell ?? 3000) - p.founded }));
  return {
    people: YEARS.map((y) => sum(snapshotAt(h, y).population)),
    dryPeople: YEARS.map((y) => { const s = snapshotAt(h, y).population; return [...dryLand].reduce((a, i) => a + s[i], 0); }),
    top3000: d.tops[300].share, topEver: Math.max(...d.tops.map((t) => t.share)), nations: end.capital.filter((c) => c >= 0).length, largeLife: medianLife(d.largeLives),
    dryLives: life(true), wetLives: life(false),
    /** 乾燥灌漑州に首都がある国の、首都の州の人口（2000・3000 年） */
    dryCapitals: [2000, 3000].map((y) => { const s = snapshotAt(h, y); return [...s.capital].filter((c) => c >= 0 && dryLand.has(c)).map((c) => s.population[c]); }),
    /** 乾燥灌漑州に首都がある国の、最大の区画数（全期間） */
    dryLargest: Math.max(0, ...h.snapshots.flatMap((s) => { const n = new Map<number, number>(); for (const o of s.owner) if (o >= 0) n.set(o, (n.get(o) ?? 0) + 1); return [...s.capital].flatMap((c, id) => (c >= 0 && dryLand.has(c) ? [n.get(id) ?? 0] : [])); })),
  };
}
type M = ReturnType<typeof measure>;
interface Row { seed: string; provinces: number; fields: number; dryLand: number; capShare: number; topShare: number[]; salt: number[][]; cut: number[][]; worldCut: number[]; off: M; on: M; tiny: M[] }
const all: Row[] = [];
for (const seed of seeds) {
  const t = Date.now(), world = generateWorld({ seed }), on = simulateHistory(world), P = on.map.provinces, arid = P.map((p) => aridityWeight(world, p)), F = saltFields(world, P, arid);
  // 乾燥灌漑州 = 塩が効く畑があり、乾燥度が灌漑王国の境目 0.5 以上の州
  const ids = F.flatMap((f, i) => (f ? [i] : [])), dry = ids.filter((i) => arid[i] >= 0.5), cap = sum(P.map((p) => Math.max(0, p.capacity))), set = new Set(dry);
  const at = (y: number, f: (i: number, S: number) => number) => { const s = snapshotAt(on, y).salinity; return dry.map((i) => f(i, s[i])); };
  const row = {
    seed, provinces: P.length, fields: ids.length, dryLand: dry.length, capShare: sum(dry.map((i) => P[i].capacity)) / cap, topShare: dry.map((i) => F[i]!.lossTop / P[i].capacity),
    salt: YEARS.map((y) => at(y, (_, S) => S)), cut: YEARS.map((y) => at(y, (i, S) => saltLoss(F[i]!.cells, S) / P[i].capacity)),
    worldCut: YEARS.map((y) => { const s = snapshotAt(on, y).salinity; return sum(ids.map((i) => saltLoss(F[i]!.cells, s[i]))) / cap; }), on: measure(on, set),
  };
  const off = simulateHistory(world, { salinity: false });
  if (off.snapshots.some((s) => s.salinity.some((v) => v !== 0))) throw new Error(`${seed}: 止めた歴史に塩分がある`);
  // 係数を一時的に替える。世界の写しを渡して、既定の歴史の控えを使わせない
  const coef = SL as { lossMax: number }, keep = coef.lossMax, tiny: M[] = [];
  for (const v of TINY) { coef.lossMax = v; tiny.push(measure(simulateHistory({ ...world }), set)); }
  coef.lossMax = keep;
  all.push({ ...row, off: measure(off, set), tiny });
  console.log(`${seed} 塩が効く州 ${ids.length}/${P.length} 乾燥灌漑州 ${dry.length} ${((Date.now() - t) / 1000).toFixed(0)}s`);
}
const pct = (v: number, d = 1) => (Number.isFinite(v) ? `${(v * 100).toFixed(d)}%` : '—'), mil = (v: number) => (v / 1e6).toFixed(1), man = (v: number) => (Number.isFinite(v) ? `${Math.round(v / 1e4)} 万` : '—');
const spread = (xs: number[]) => `${pct(quantile(xs, 0.5))} / ${pct(quantile(xs, 0.9))} / ${pct(Math.max(...xs))}`, rel = (a: number, b: number) => `${b >= a ? '+' : '−'}${Math.abs((b / a - 1) * 100).toFixed(1)}%`;
const two = (f: (m: M) => number, show: (v: number) => string, diff: (a: number, b: number) => string) => { const a = all.map((r) => f(r.off)), b = all.map((r) => f(r.on)); return `${show(middleMean(a))} | ${show(middleMean(b))} | ${diff(middleMean(a), middleMean(b))} | ${a.map((v, k) => diff(v, b[k])).join('・')} | ${TINY.map((_, t) => { const c = all.map((r) => f(r.tiny[t])); return `${diff(middleMean(a), middleMean(c))}（${a.map((v, k) => diff(v, c[k])).join('・')}）`; }).join(' ／ ')}`; };
const pt = (a: number, b: number) => `${b >= a ? '+' : '−'}${Math.abs((b - a) * 100).toFixed(1)}pt`, num = (a: number, b: number) => `${b >= a ? '+' : '−'}${Number(Math.abs(b - a).toFixed(1))}`;
const lives = (k: 'dryLives' | 'wetLives', w: 'on' | 'off' | number) => { const l = all.flatMap((r) => (typeof w === 'number' ? r.tiny[w] : r[w])[k]), m = medianLife(l); return `${m ?? '出せない'}${m === null ? '' : ' 年'}（${l.length} か国・継続中 ${l.filter((x) => x.end === null).length}）`; };
const caps = (w: 'on' | 'off' | number, k: number) => { const c = all.flatMap((r) => (typeof w === 'number' ? r.tiny[w] : r[w]).dryCapitals[k]); return `${man(quantile(c, 0.5))}（${c.length} か国）`; };
writeFileSync(`${out}.md`, `# 灌漑地の塩分の計測

- 作り方: \`./node_modules/.bin/jiti scripts/salinity-distribution.ts ${out}${args.length ? ` ${args.join(' ')}` : ''}\`（この表は自動で書いたもの。手で直さない）
- 対象: ${seeds.length} シード（${seeds.join('・')}）、すべて自動で進めた歴史。エンジン版 ${HISTORY_ENGINE_VERSION}・乱数版 ${HISTORY_RNG_VERSION}。「なし」は版 32 と同じ歴史
- 係数（仮置き）: ${JSON.stringify(SL)}
- 乾燥灌漑州: 川の水に頼る畑があり、乾燥度が 0.5 以上の州。全 ${sum(all.map((r) => r.provinces))} 州のうち ${sum(all.map((r) => r.dryLand))} 州（塩が少しでも効く州は ${sum(all.map((r) => r.fields))}）
- 歴史は小さな違いからも大きく分かれるので、シードごとの差の多くは塩分の効きそのものではない。塩分がほとんど効かない歴史（右端の列）でも同じくらい動く項目は、塩分の効果とは読めない

## 乾燥灌漑州の塩分と収容力の低下（全シードの州をまとめた 中央 / 上位 1 割 / 最大）
| 年 | 塩分（1 = 上限） | 収容力の低下 | 世界の収容力の低下（シードの 最小〜最大） |
|---|---|---|---|
${YEARS.map((y, k) => `| ${y} | ${spread(all.flatMap((r) => r.salt[k]))} | ${spread(all.flatMap((r) => r.cut[k]))} | ${pct(Math.min(...all.map((r) => r.worldCut[k])), 2)}〜${pct(Math.max(...all.map((r) => r.worldCut[k])), 2)} |`).join('\n')}

塩分が 1 になったときの低下（到達しうる上限）: ${spread(all.flatMap((r) => r.topShare))}

## 塩分なしとの比較（「なし」「あり」はシードの中央 2 つの値の平均）
| 項目 | なし | あり | 差 | シードごとの差（${seeds.join('・')}） | 揺れの物差し: 効きの上限を ${TINY.map((v) => `${v * 100}%`).join('・')} にした歴史の、「なし」との差 |
|---|---|---|---|---|---|
| 3000 年の世界の人口（百万人） | ${two((m) => m.people[5], mil, rel)} |
| 2000 年の世界の人口（百万人） | ${two((m) => m.people[3], mil, rel)} |
| 3000 年の、乾燥灌漑州の人口（百万人） | ${two((m) => m.dryPeople[5], mil, rel)} |
| 2000 年の、乾燥灌漑州の人口（百万人） | ${two((m) => m.dryPeople[3], mil, rel)} |
| 3000 年の最大の国の面積（陸に占める割合） | ${two((m) => m.top3000, pct, pt)} |
| 全期間の最大の国の面積 | ${two((m) => m.topEver, pct, pt)} |
| 3000 年の国の数 | ${two((m) => m.nations, String, num)} |
| 乾燥灌漑州に首都がある国の、最大の区画数 | ${two((m) => m.dryLargest, String, num)} |

## 乾燥灌漑州で始まった国（全シードをまとめた値。寿命はカプラン・マイヤー法の中央値）
| 項目 | なし | あり |${TINY.map((v) => ` 上限 ${v * 100}% |`).join('')}
|---|---|---|${TINY.map(() => '---|').join('')}
| 成立時の首都が乾燥灌漑州の国の寿命 | ${lives('dryLives', 'off')} | ${lives('dryLives', 'on')} | ${TINY.map((_, t) => lives('dryLives', t)).join(' | ')} |
| それ以外の国の寿命 | ${lives('wetLives', 'off')} | ${lives('wetLives', 'on')} | ${TINY.map((_, t) => lives('wetLives', t)).join(' | ')} |
| 2000 年に乾燥灌漑州にある首都の、州の人口の中央値 | ${caps('off', 0)} | ${caps('on', 0)} | ${TINY.map((_, t) => caps(t, 0)).join(' | ')} |
| 3000 年に乾燥灌漑州にある首都の、州の人口の中央値 | ${caps('off', 1)} | ${caps('on', 1)} | ${TINY.map((_, t) => caps(t, 1)).join(' | ')} |

## シードごと
| シード | 塩が効く州 | 乾燥灌漑州 | その収容力が世界に占める割合 | 3000 年の塩分 中央 / 上位 1 割 / 最大 | 3000 年の収容力の低下 中央 / 上位 1 割 / 最大 |
|---|---|---|---|---|---|
${all.map((r) => `| ${r.seed} | ${r.fields}/${r.provinces} | ${r.dryLand} | ${pct(r.capShare)} | ${spread(r.salt[5])} | ${spread(r.cut[5])} |`).join('\n')}
`);
const slim = (m: M) => ({ ...m, dryLives: medianLife(m.dryLives), wetLives: medianLife(m.wetLives), dryCapitals: m.dryCapitals.map((c) => c.map(Math.round)) });
writeFileSync(`${out}.json`, JSON.stringify({ seeds, engine: HISTORY_ENGINE_VERSION, rng: HISTORY_RNG_VERSION, coef: SL, years: YEARS, results: all.map((r) => ({ ...r, on: slim(r.on), off: slim(r.off), tiny: r.tiny.map(slim) })) }));
console.log(`書き出した: ${out}.md / ${out}.json`);
