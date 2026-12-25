// 大噴火の計測（次の作業 52 周目）。同じシードの歴史を、噴火なし（版 33 と同じ）とあり（画面と同じ）で解き、表（Markdown）と生の集計（JSON）を書く。歴史・保存は変えない。
// 実行（リポジトリの直下で）: ./node_modules/.bin/jiti scripts/eruption-distribution.ts <出力の名前（拡張子なし）> [シード...]
// 噴火 1 回ごとの値は、噴火の直前の記録から「冷え込みあり・なし」の人口の更新を 1 回ずつ進めて比べる。歴史が分かれる前なので、揺れは混じらない。
// 53 周目からは疫病を切って解く（疫病を切った歴史は版 34 と同じ）ので、噴火だけの計測のまま変わらない
// 歴史どうしの比較には、効きだけをごく小さく（TINY）した歴史も並べる。噴火がほとんど効かないのに出る差は、歴史が小さな違いから分かれるための揺れで、「あり」の差を読む物差しにする
// 回数と規模は、歴史を解かなくても世界と乱数の列だけで決まるので、多めのシード（COUNT_SEEDS）でも数える
// 1 シード 2〜4 分・約 900 MB。シードは 1 つずつ計算し、歴史は残さない
import { writeFileSync } from 'node:fs';
import { generateWorld } from '../src/engine/world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_STEP, HISTORY_YEARS, MAGI_YIELD, farmFracAt, simulateHistory, snapshotAt, type History } from '../src/engine/history';
import { ER, coolingYears, drawEruption, eruptionCold, eruptionSites, manaSurge, type Eruption } from '../src/engine/eruption';
import { worldEruptions } from '../src/engine/eruptionView';
import { droughtTurns } from '../src/engine/climateShift';
import { buildProvinces } from '../src/engine/provinces';
import { Rng } from '../src/engine/random';
import { saltLossOf } from '../src/engine/salinityView';
import { middleMean, quantile, warDistribution } from '../src/engine/warStats';

const [out = 'eruption-distribution', ...args] = process.argv.slice(2);
const seeds = args.length ? args : ['isekai', 'alpha', 'bravo', 'charlie', 'delta', 'echo'];
const COUNT_SEEDS = [...new Set([...seeds, 'foxtrot', 'golf', 'hotel', 'india', 'juliet', 'kilo', 'lima', 'mike', 'november', 'oscar', 'papa', 'quebec', 'romeo', 'sierra', 'tango', 'uniform', 'victor', 'whiskey'])];
/** 揺れの物差し: 州の低下の上限とマナの増し分の係数を、この値にした歴史（噴火の場所・年・規模は同じ） */
const TINY = [0.01, 0.02];
const YEARS = [1000, 2000, 3000], AFTER = [0, 10, 20, 50, 100];
const sum = (xs: ArrayLike<number>) => Array.from(xs).reduce((a, b) => a + b, 0);

function measure(h: History) {
  const d = warDistribution(h, HISTORY_YEARS);
  return { people: YEARS.map((y) => sum(snapshotAt(h, y).population)), top3000: d.tops[HISTORY_YEARS / HISTORY_STEP].share, topEver: Math.max(...d.tops.map((t) => t.share)), nations: snapshotAt(h, HISTORY_YEARS).capital.filter((c) => c >= 0).length, magi: YEARS.map((y) => sum(snapshotAt(h, y).crystalStock)) };
}
type M = ReturnType<typeof measure>;

/** 噴火の年の人口の更新を、直前の記録から冷え込みあり・なしで 1 回進める（人の移動・戦争の前） */
function turnOf(h: History, e: Eruption) {
  const P = h.map.provinces, k = e.year / HISTORY_STEP, q = h.snapshots[k - 1], dry = droughtTurns(h)[k].drought, cold = eruptionCold(h.world, P, e);
  const go = (chill: boolean) => sum(P.map((p, i) => {
    const colony = h.farmingOrigins?.find((o) => o.province === i)?.kind === 'colony', farm = h.agricultureYear[i] < e.year || (h.agricultureYear[i] === e.year && !colony);
    const t = (p.capacity - saltLossOf(h, i, e.year)) * (farm ? farmFracAt(e.year) * (1 + MAGI_YIELD * q.magi[i]) * (chill ? 1 - cold.mean[i] : 1) : 0.002) * (1 - dry[i]), v = q.population[i];
    return v + (t - v) * (v < t ? 0.18 : 0.5);
  }));
  const before = sum(q.population), on = go(true), off = go(false), rec = h.migrationTurns!.find((t) => t.year === e.year)!;
  if (Math.abs(on - rec.popBefore) > 1e-4 * on) throw new Error(`${e.year} 年: 引き直した人口 ${on} が記録 ${rec.popBefore} と合わない`);
  // マナ: 増し分のある州の数と最大の、噴火からの年数ごとの値（この噴火だけ）
  const mana = AFTER.map((a) => { const v = P.map((p) => manaSurge([e], p.center, e.year + a)).filter((x) => x > 0); return [v.length, Math.max(0, ...v)]; });
  const share = (y: number) => { const s = snapshotAt(h, y), n = new Map<number, number>(); s.owner.forEach((o, i) => { if (o >= 0) n.set(o, (n.get(o) ?? 0) + P[i].areaKm2); }); return Math.max(0, ...n.values()) / sum(P.map((p) => p.areaKm2)); };
  return { on: on / before - 1, off: off / before - 1, starved: rec.famineDecline / before, top: [share(e.year - 10), share(e.year), share(Math.min(HISTORY_YEARS, e.year + 50))], mana };
}
interface Row { seed: string; provinces: number; list: (Eruption & { cool: number; years: number; farms: number; loss: number; hard: number; famine: number; people: number; turn: ReturnType<typeof turnOf> })[]; on: M; off: M; tiny: M[]; step: { grow: number[]; top: number[] } }
const all: Row[] = [];
for (const seed of seeds) {
  const t = Date.now(), world = generateWorld({ seed }), on = simulateHistory(world, { epidemic: false }), off = simulateHistory(world, { eruption: false, epidemic: false });
  if (off.eruptions?.length) throw new Error(`${seed}: 止めた歴史に噴火がある`);
  const list = worldEruptions(on, HISTORY_YEARS).map((x) => ({ ...x.eruption, cool: x.cool, years: x.years, farms: x.farms, loss: x.loss, hard: x.hard, famine: x.famine, people: x.people, turn: turnOf(on, x.eruption) }));
  // 物差し: 噴火のない歴史の、10 年ごとの人口の増減と、最大の国の面積の割合の動き
  const tops = warDistribution(off, HISTORY_YEARS).tops.map((x) => x.share), step = { grow: off.migrationTurns!.map((x, k) => x.popBefore / sum(off.snapshots[k].population) - 1), top: tops.slice(1).map((v, k) => v - tops[k]) };
  // 係数を一時的に替える。世界の写しを渡して、既定の歴史の控えを使わせない
  const coef = ER as { lossMax: number; mana: number }, keep = [coef.lossMax, coef.mana], tiny: M[] = [];
  for (const v of TINY) { coef.lossMax = v; coef.mana = v; tiny.push(measure(simulateHistory({ ...world }, { epidemic: false }))); }
  [coef.lossMax, coef.mana] = keep;
  all.push({ seed, provinces: on.map.provinces.length, list, on: measure(on), off: measure(off), tiny, step });
  console.log(`${seed} 噴火 ${list.length} 回 ${((Date.now() - t) / 1000).toFixed(0)}s`);
}
/** 回数と規模だけ（歴史を解かない） */
const counts = COUNT_SEEDS.map((seed) => {
  const world = generateWorld({ seed }), sites = eruptionSites(world, buildProvinces(world).provinces), rng = new Rng(seed).fork('history'), rate = sum(sites.map((s) => s.rate)), list: Eruption[] = [];
  for (let y = HISTORY_STEP; y <= HISTORY_YEARS; y += HISTORY_STEP) { const e = drawEruption(rng.fork(`eruption-y${y}`), sites, y, HISTORY_STEP); if (e) list.push(e); }
  const same = all.find((r) => r.seed === seed);
  if (same && same.list.map((e) => `${e.year}/${e.cell}/${e.size}`).join() !== list.map((e) => `${e.year}/${e.cell}/${e.size}`).join()) throw new Error(`${seed}: 数え直した噴火が歴史の記録と違う`);
  return { seed, arcs: sites.filter((s) => s.source === 'arc').length, hotspots: sites.filter((s) => s.source === 'hotspot').length, rate, sizes: list.map((e) => e.size), years: list.map((e) => e.year), arcEruptions: list.filter((e) => e.source === 'arc').length };
});
const pct = (v: number, d = 1) => (Number.isFinite(v) ? `${(v * 100).toFixed(d)}%` : '—'), mil = (v: number) => (v / 1e6).toFixed(1), sg = (v: number, d = 2) => `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(d)}%`;
const rel = (a: number, b: number) => sg(b / a - 1, 1), pt = (a: number, b: number) => `${b >= a ? '+' : '−'}${Math.abs((b - a) * 100).toFixed(1)}pt`, num = (a: number, b: number) => `${b >= a ? '+' : '−'}${Number(Math.abs(b - a).toFixed(1))}`;
const two = (f: (m: M) => number, show: (v: number) => string, diff: (a: number, b: number) => string) => { const a = all.map((r) => f(r.off)), b = all.map((r) => f(r.on)); return `${show(middleMean(a))} | ${show(middleMean(b))} | ${diff(middleMean(a), middleMean(b))} | ${a.map((v, k) => diff(v, b[k])).join('・')} | ${TINY.map((_, t) => { const c = all.map((r) => f(r.tiny[t])); return `${diff(middleMean(a), middleMean(c))}（${a.map((v, k) => diff(v, c[k])).join('・')}）`; }).join(' ／ ')}`; };
const E = all.flatMap((r) => r.list), sizes = counts.flatMap((c) => c.sizes), gaps = counts.flatMap((c) => c.years.slice(1).map((y, k) => y - c.years[k])), grow = all.flatMap((r) => r.step.grow), top = all.flatMap((r) => r.step.top.map(Math.abs));
const over = (s: number) => (s ** -ER.sizePower - ER.sizeMax ** -ER.sizePower) / (1 - ER.sizeMax ** -ER.sizePower);
const BINS = [1, 1.5, 2, 3, 4, 6], tri = (xs: number[], f: (v: number) => string) => `${f(quantile(xs, 0.5))} / ${f(quantile(xs, 0.9))} / ${f(Math.max(...xs))}`;
writeFileSync(`${out}.md`, `# 大噴火の計測

- 作り方: \`./node_modules/.bin/jiti scripts/eruption-distribution.ts ${out}${args.length ? ` ${args.join(' ')}` : ''}\`（この表は自動で書いたもの。手で直さない）
- 対象: ${seeds.length} シード（${seeds.join('・')}）、すべて自動で進めた歴史。回数と規模だけは ${counts.length} シード。エンジン版 ${HISTORY_ENGINE_VERSION}・乱数版 ${HISTORY_RNG_VERSION}。疫病（版 35）は切って解いたので、「あり」は版 34、「なし」は版 33 と同じ歴史
- 係数（すべて仮置き）: ${JSON.stringify(ER)}
- 歴史は小さな違いからも大きく分かれるので、「噴火なしとの比較」の差の多くは噴火の効きそのものではない。噴火がほとんど効かない歴史（右端の列）でも同じくらい動く項目は、噴火の効果とは読めない。効きの大きさは「噴火 1 回ごと」の表で読む

## 回数（3000 年）
${counts.length} シードの合計 ${sizes.length} 回（期待 ${sum(counts.map((c) => (HISTORY_YEARS / HISTORY_STEP) * (1 - Math.exp(-c.rate * HISTORY_STEP)))).toFixed(1)} 回）。1 シードの回数 最小 ${Math.min(...counts.map((c) => c.sizes.length))}・中央 ${middleMean(counts.map((c) => c.sizes.length))}・最大 ${Math.max(...counts.map((c) => c.sizes.length))}。次の噴火までの年数 中央 ${quantile(gaps, 0.5)}・上位 1 割 ${quantile(gaps, 0.9)}。活火山の前線 ${sum(counts.map((c) => c.arcEruptions))} 回・ホットスポット火山 ${sizes.length - sum(counts.map((c) => c.arcEruptions))} 回

| シード | 前線のある州 | 現役のホットスポット火山（陸） | 1000 年あたりの割合 | 回数 | 規模（年） |
|---|---|---|---|---|---|
${counts.map((c) => `| ${c.seed} | ${c.arcs} | ${c.hotspots} | ${(c.rate * 1000).toFixed(2)} | ${c.sizes.length} | ${c.sizes.map((s, k) => `${s.toFixed(1)}（${c.years[k]}）`).join('・') || 'なし'} |`).join('\n')}

## 規模の分布（${counts.length} シード）
| 規模 | 回数 | 割合 | 式の割合 | 噴火の年の冷え込み | 続く年数 |
|---|---|---|---|---|---|
${BINS.slice(0, -1).map((a, k) => { const b = BINS[k + 1], n = sizes.filter((s) => s >= a && (s < b || (b === ER.sizeMax && s <= b))).length; return `| ${a}〜${b} | ${n} | ${pct(n / sizes.length)} | ${pct(over(a) - over(b))} | ${coolingYears(a)[0].toFixed(1)}〜${coolingYears(b)[0].toFixed(1)}℃ | ${coolingYears(a).length}〜${coolingYears(b).length} 年 |`; }).join('\n')}

## 噴火 1 回ごと（噴火の直前の記録から、冷え込みあり・なしで人口の更新を 1 回進めた比較。人の移動と戦争の前）
比べる期間は 10 年。「始まりの記録」は噴火の 1 つ前の記録の年、「比較の終わり」は人口の更新が終わる年で、歴史の刻みの上では噴火の年と同じ（噴火の後の 10 年ではない）。差は増減率どうしの引き算なので、% ではなくポイント

| シード | 噴火の年 | 始まりの記録 → 比較の終わり（更新の終わり） | 規模 | 冷え込み | 世界の収容力の低下（最も冷えた年） | 凶作の強さを超えた州（農耕の州のうち） | そこに住む人の割合 | 凶作になった州 | 世界の人口の 10 年の増減率 あり / なし | 人口増減率の低下（ポイント） | 最大の国の面積 直前→その年→50 年後 |
|---|---|---|---|---|---|---|---|---|---|---|---|
${all.flatMap((r) => r.list.map((e) => `| ${r.seed} | ${e.year} | ${e.year - HISTORY_STEP} → ${e.year} 年 | ${e.size.toFixed(2)} | ${e.cool.toFixed(1)}℃・${e.years} 年 | ${pct(e.loss)} | ${e.hard}/${e.farms} | ${pct(e.people)} | ${e.famine} | ${sg(e.turn.on)} / ${sg(e.turn.off)} | ${((e.turn.off - e.turn.on) * 100).toFixed(2)} | ${e.turn.top.map((v) => pct(v)).join('→')} |`)).join('\n')}

- 人口増減率の低下（ポイント。冷え込みなしの 10 年の増減率 − ありの増減率）: 中央 / 上位 1 割 / 最大 ${tri(E.map((e) => e.turn.off - e.turn.on), (v) => (v * 100).toFixed(2))}。世界の人口が減った噴火は ${E.filter((e) => e.turn.on < 0).length}/${E.length} 回
- この低下は、冷え込みがその回の人口の更新を直接下げた分だけ。冷え込みの補正は噴火の年の回だけに掛かり、次の回からは掛からない。その後の人口・国境への影響は、歴史が分かれるための揺れと混ざり、この計測では見分けられない
- 凶作になった州: 中央 / 上位 1 割 / 最大 ${tri(E.map((e) => e.famine), String)}
- 物差し: 噴火のない歴史の 10 年ごとの人口の増減は 下位 1 割 ${sg(quantile(grow, 0.1))}・中央 ${sg(quantile(grow, 0.5))}・上位 1 割 ${sg(quantile(grow, 0.9))}。最大の国の面積の割合の 10 年ごとの動きの大きさは 中央 / 上位 1 割 / 最大 ${tri(top, (v) => `${(v * 100).toFixed(1)}pt`)}

## マナの濃化（噴火からの年数ごと。増し分は元のマナ指数に対する割合）
| 噴火からの年数 | 増し分のある州の数 中央 / 上位 1 割 / 最大 | 最も大きい増し分 中央 / 上位 1 割 / 最大 |
|---|---|---|
${AFTER.map((a, k) => `| ${a} | ${tri(E.map((e) => e.turn.mana[k][0]), String)} | ${tri(E.map((e) => e.turn.mana[k][1]), (v) => pct(v))} |`).join('\n')}

全 ${sum(all.map((r) => r.provinces))} 州・${E.length} 回のうち。効くのは魔族の補充率だけで、魔石・魔物・魔族の人口は動かない

## 噴火なしとの比較（「なし」「あり」はシードの中央 2 つの値の平均）
| 項目 | なし | あり | 差 | シードごとの差（${seeds.join('・')}） | 揺れの物差し: 州の低下の上限とマナの係数を ${TINY.join('・')} にした歴史の、「なし」との差 |
|---|---|---|---|---|---|
${YEARS.map((y, k) => `| ${y} 年の世界の人口（百万人） | ${two((m) => m.people[k], mil, rel)} |`).join('\n')}
| 3000 年の最大の国の面積（陸に占める割合） | ${two((m) => m.top3000, pct, pt)} |
| 全期間の最大の国の面積 | ${two((m) => m.topEver, pct, pt)} |
| 3000 年の国の数 | ${two((m) => m.nations, String, num)} |
| 3000 年の鉱床の魔石の在庫 | ${two((m) => m.magi[2], (v) => v.toExponential(3), rel)} |
`);
writeFileSync(`${out}.json`, JSON.stringify({ seeds, engine: HISTORY_ENGINE_VERSION, rng: HISTORY_RNG_VERSION, coef: ER, years: YEARS, after: AFTER, counts, results: all.map(({ step: _, ...r }) => r) }));
console.log(`書き出した: ${out}.md / ${out}.json`);
