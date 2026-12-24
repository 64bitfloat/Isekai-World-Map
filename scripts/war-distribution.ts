// 戦争と大国の分布の計測（次の作業 44 周目）。複数のシードの 3000 年の歴史を数え、表（Markdown）と生の集計（JSON）を書く。歴史・保存は変えない。
// 実行（リポジトリの直下で）: ./node_modules/.bin/jiti scripts/war-distribution.ts <出力の名前（拡張子なし）> [シード...]
// 例: ./node_modules/.bin/jiti scripts/war-distribution.ts docs/audit/war-distribution-p44
// 1 シード 20〜60 秒・約 700 MB。シードは 1 つずつ計算し、歴史は残さない
// 次の作業 50 周目: --mode で、勝った側の戦争の費用（cost）と取った土地の統合の時間（integration）を別々に止めて比べる。
//   none = 両方なし（版 31 と同じ歴史）・cost = 費用だけ・integration = 統合だけ・both = 両方（版 32 と同じ歴史）。どれも灌漑地の塩分（51 周目、版 33）は止める
//   full = 全部あり（既定。画面と同じ歴史）
// 次の作業 51 周目（50 周目の P2-3）: 「中央」は小さい方から数える分位点（quantile。偶数個なら中央 2 つの小さい方）。少ないシードでは中央 2 つの平均と大きく違いうるので、両方を並べる
//   --against=<別の実行の JSON> を付けると、シードごとの増減も出す
// 例: ./node_modules/.bin/jiti scripts/war-distribution.ts docs/audit/war-distribution-p50-none --mode=none isekai alpha bravo charlie delta echo
import { readFileSync, writeFileSync } from 'node:fs';
import { generateWorld } from '../src/engine/world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, LARGE_STATE, simulateHistory } from '../src/engine/history';
import { WS, medianLife, middleMean, momentumGap, quantile, warDistribution, type Life, type Rate, type WarDistribution } from '../src/engine/warStats';

const argv = process.argv.slice(2), modeArg = argv.find((a) => a.startsWith('--mode=')), againstArg = argv.find((a) => a.startsWith('--against='));
const [out = 'war-distribution', ...args] = argv.filter((a) => a !== modeArg && a !== againstArg);
const MODES = {
  none: { name: '戦争の費用も統合の時間もなし（版 31 と同じ歴史）', options: { warCost: false, integration: false, salinity: false } },
  cost: { name: '勝った側の戦争の費用だけ', options: { integration: false, salinity: false } },
  integration: { name: '取った土地の統合の時間だけ', options: { warCost: false, salinity: false } },
  both: { name: '戦争の費用と統合の時間の両方（灌漑地の塩分なし。版 32 と同じ歴史）', options: { salinity: false } },
  full: { name: '全部あり（画面と同じ歴史）', options: {} },
};
const modeKey = modeArg?.slice('--mode='.length) ?? 'full';
if (!(modeKey in MODES)) throw new Error(`--mode は ${Object.keys(MODES).join('・')} のどれか`);
const mode = MODES[modeKey as keyof typeof MODES];
const seeds = args.length ? args : ['isekai', 'alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet', 'kilo'];
const YEARS = [500, 1000, 1500, 2000, 2500, 3000];
const pct = (v: number) => (Number.isFinite(v) ? `${(v * 100).toFixed(1)}%` : '—');
const rate = (r: Rate) => (r.n ? `${pct(r.win / r.n)} (${r.win}/${r.n})` : '— (0)');
const sum = (rs: Rate[]): Rate => rs.reduce((a, r) => ({ n: a.n + r.n, win: a.win + r.win }), { n: 0, win: 0 });
const med = (ls: Life[]) => { const m = medianLife(ls); return `${m ?? '出せない'}${m === null ? '' : ' 年'}（${ls.length} 件・継続中 ${ls.filter((l) => l.end === null).length}）`; };
const range = (xs: number[], f: (v: number) => string) => `${f(Math.min(...xs))} / ${f(quantile(xs, 0.5))} / ${f(Math.max(...xs))}${xs.length % 2 ? '' : `（中央 2 つの平均 ${f(middleMean(xs))}）`}`;

/** 費用と統合の合計（50 周目）: 人口は人、魔石はマナ、富は各年の記録の合計 */
interface Load { wars: number; people: number; field: number; beaten: number; crystal: number; spend: number; unreached: number; made: number; open: number; owned: number }
const all: { seed: string; d: WarDistribution; wars: number; load: Load }[] = [];
for (const seed of seeds) {
  const t = Date.now(), h = simulateHistory(generateWorld({ seed }), mode.options), d = warDistribution(h, 3000), gap = momentumGap(h, 3000);
  // 前提の確認: 歴史の計算が自分で数えた開戦・勝利の数と一致し、作り直した勢いが記録と一致する
  if (d.attack.n !== h.diag.warStart || d.attack.win !== h.diag.warWin || gap > 1e-9) throw new Error(`${seed}: 数が合わない 戦争 ${d.attack.n}/${h.diag.warStart} 勝ち ${d.attack.win}/${h.diag.warWin} 勢いの差 ${gap}`);
  const load: Load = { wars: 0, people: 0, field: 0, beaten: 0, crystal: 0, spend: 0, unreached: 0, made: 0, open: 0, owned: 0 };
  for (const e of h.events) if (e.warCost) { load.wars++; load.people += e.warCost.people; load.field += e.warCost.field; load.beaten += e.warCost.beaten; load.crystal += e.warCost.crystal; }
  for (const s of h.snapshots) {
    s.warSpend.forEach((v, i) => { load.spend += v; load.unreached += s.integrationLoss[i]; load.made += s.tradeWealth[i] + s.magiWealth[i]; });
    s.owner.forEach((o, i) => { if (o >= 0) { load.owned++; if (s.integration[i] < 1) load.open++; } });
  }
  all.push({ seed, d, wars: h.diag.warStart, load });
  console.log(`${seed} 戦争 ${d.attack.n} 勝率 ${pct(d.attack.win / d.attack.n)} ${((Date.now() - t) / 1000).toFixed(0)}s`);
}
const D = all.map((x) => x.d), pool = <T,>(f: (d: WarDistribution) => T[]) => D.flatMap(f), topAt = (d: WarDistribution, y: number) => d.tops[y / 10];
const W = sum(D.map((d) => d.attack)), names = ['連勝なし', '1 連勝の後', '2 連勝の後', '3 連勝以上の後'], moms = ['0.15 未満', '0.15〜0.5', '0.5〜1', '1 以上'];
const grp = (f: (d: WarDistribution) => { n: number; alive: number; delta: number }) => { const g = D.map(f), n = g.reduce((a, x) => a + x.n, 0); return `${n} 件・残った国 ${pct(g.reduce((a, x) => a + x.alive, 0) / n)}・面積の割合の差の平均 ${((g.reduce((a, x) => a + x.delta * x.n, 0) / n) * 100).toFixed(2)} pt`; };
const len = (xs: number[]) => `中央値 ${quantile(xs, 0.5)}・上位 1 割 ${quantile(xs, 0.9)} 以上・上位 1% ${quantile(xs, 0.99)} 以上・最大 ${Math.max(...xs)}（${xs.length} 列）`;
/** 別の実行（--against）とのシードごとの増減。全期間の最大は、51 周目より前の JSON にはない */
const against = againstArg ? JSON.parse(readFileSync(againstArg.slice('--against='.length), 'utf8')) as { mode: string; engine: number; results: { seed: string; topEver?: number; attack: Rate; topShare: [number, number, number][] }[] } : null;
const everTop = (d: WarDistribution) => Math.max(...d.tops.map((t) => t.share)), pt = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}pt`;
const versus = () => {
  if (!against) return '';
  const pairs = all.flatMap(({ seed, d }) => { const o = against.results.find((r) => r.seed === seed); return o ? [{ seed, rate: d.attack.win / d.attack.n - o.attack.win / o.attack.n, last: topAt(d, 3000).share - (o.topShare.find((t) => t[0] === 3000)?.[2] ?? NaN), ever: everTop(d) - (o.topEver ?? NaN) }] : []; });
  const show = (v: number) => (Number.isFinite(v) ? pt(v) : '—');
  return `\n## シードごとの増減（比べた相手: ${againstArg!.slice('--against='.length)}、エンジン版 ${against.engine}・${against.mode}）\n| シード | 勝率 | 3000 年の最大の国 | 全期間の最大 |\n|---|---|---|---|\n${pairs.map((p) => `| ${p.seed} | ${show(p.rate)} | ${show(p.last)} | ${show(p.ever)} |`).join('\n')}\n\n増えた・減ったシードの数がどちらかに寄っていなければ、中央の値の差を効果とは読めない。\n`;
};
const big = (v: number) => Math.round(v).toLocaleString('en-US'), tot = (k: keyof Load) => all.reduce((a, x) => a + x.load[k], 0);
const md = `# 戦争と大国の分布の計測（${mode.name}）

- 作り方: \`./node_modules/.bin/jiti scripts/war-distribution.ts ${out}${modeArg ? ` ${modeArg}` : ''}${againstArg ? ` ${againstArg}` : ''}${args.length ? ` ${args.join(' ')}` : ''}\`（この表は自動で書いたもの。手で直さない）
- 対象: ${seeds.length} シード（${seeds.join('・')}）の 0〜3000 年、すべて自動で進めた歴史。エンジン版 ${HISTORY_ENGINE_VERSION}・乱数版 ${HISTORY_RNG_VERSION}
- 分母: 全国家・全戦争 ${W.n} 件。1 つの戦争は種類 war の出来事 1 件。出来事の ID と「同じ年・同じ攻撃側」の二つで重複がないことを確かめ、歴史の計算が自分で数えた開戦・勝利の数とシードごとに一致する
- 戦争に入れなかった記録: 講和の後の併合 ${D.reduce((a, d) => a + d.excluded.peaceAnnex, 0)} 件・服属 ${D.reduce((a, d) => a + d.excluded.submit, 0)} 件（同じ戦争の結果の記録なので、入れると二重に数える）
- 「最小 / 中央 / 最大」はシードの間の幅。中央は小さい順の分位点で、シードが偶数なら中央 2 つの小さい方（6 シードなら 3 番目）。中央 2 つの平均も括弧に出す。区切り（${WS.chainGap} 年・${WS.window} 年・${WS.after} 年・陸の ${WS.bigShare * 100}%）は仮置き
- この表は数を示すだけで、勝つほど強くなる循環があるかの判断と、係数の決定は行わない

## 攻撃側の勝率
攻める国は、争う土地での兵力比が 1.1 以上のときだけ開戦するので、勝利確率は初めから 54.8% 以上になる。

| 区分 | 勝率（勝ち/戦争） |
|---|---|
| 全体 | ${rate(W)} |
| 記録にある勝利確率の平均 | ${pct(D.reduce((a, d) => a + d.expected * d.attack.n, 0) / W.n)} |
| シードごとの勝率（最小 / 中央 / 最大） | ${range(D.map((d) => d.attack.win / d.attack.n), pct)} |
${D[0].byEra.map((e, i) => `| ${e.from + 10}〜${e.to} 年 | ${rate(sum(D.map((d) => d.byEra[i].rate)))} |`).join('\n')}
${names.map((n, i) => `| 攻めた戦争: ${n} | ${rate(sum(D.map((d) => d.byStreak[i])))} |`).join('\n')}
${moms.map((n, i) => `| 戦前の征服の勢い ${n} | ${rate(sum(D.map((d) => d.byMomentum[i])))} |`).join('\n')}

攻めてから ${WS.after} 年後の、攻めた国（前の記録との差。滅んだ国は 0 として入れる。${WS.after} 年後が 3000 年を超える戦争は除く）:
- 勝った戦争の後: ${grp((d) => d.after.win)}
- 負けた戦争の後: ${grp((d) => d.after.loss)}

## 最大の国の面積（陸に占める割合）
| 年 | 最小 / 中央 / 最大 |
|---|---|
${YEARS.map((y) => `| ${y} | ${range(D.map((d) => topAt(d, y).share), pct)} |`).join('\n')}
| 全期間の最大 | ${range(D.map((d) => Math.max(...d.tops.map((t) => t.share))), pct)} |

- 最大の国が代わった回数（10 年ごとの記録で）: ${range(D.map((d) => d.topChanges), String)}
- 1000 年以後の記録のうち、最大の国が陸の 10% 以上の記録 ${pct(pool((d) => d.tops.filter((t) => t.year >= 1000)).filter((t) => t.share >= 0.1).length / pool((d) => d.tops.filter((t) => t.year >= 1000)).length)}・20% 以上 ${pct(pool((d) => d.tops.filter((t) => t.year >= 1000)).filter((t) => t.share >= 0.2).length / pool((d) => d.tops.filter((t) => t.year >= 1000)).length)}・30% 以上 ${pct(pool((d) => d.tops.filter((t) => t.year >= 1000)).filter((t) => t.share >= 0.3).length / pool((d) => d.tops.filter((t) => t.year >= 1000)).length)}

## 大国の寿命
中央値はカプラン・マイヤー法（3000 年に続いている国は「それ以上」として扱う）。

| 定義 | 中央値（全シード） |
|---|---|
| ${LARGE_STATE} 区画以上になったことのある国の、成立から滅亡まで | ${med(pool((d) => d.largeLives))} |
| ${LARGE_STATE} 区画以上でいた期間（1 つの国に何度もありうる） | ${med(pool((d) => d.largeSpells))} |
| 陸の ${WS.bigShare * 100}% 以上でいた期間 | ${med(pool((d) => d.bigSpells))} |

## 連戦
| 数え方 | 戦争の数 |
|---|---|
| 任意の ${WS.window} 年に関わった戦争の最多（国ごと、攻守とも） | ${len(pool((d) => d.busiest.map((b) => b.wars))).replace('列', 'か国')} |
| 任意の ${WS.window} 年に攻めた戦争の最多（国ごと。戦争に関わった国） | ${len(pool((d) => d.busiest.map((b) => b.attacks))).replace('列', 'か国')} |
| 連戦の長さ（前の戦争から ${WS.chainGap} 年以内に次の戦争。攻守とも） | ${len(pool((d) => d.chains))} |
| 連戦の長さ（攻めた戦争だけ） | ${len(pool((d) => d.attackChains))} |

## 戦争の費用と統合の途中の土地（全シード・全期間の合計）
| 項目 | 量 |
|---|---|
| 費用の記録のある戦争 | ${big(tot('wars'))} |
| 勝った側が失った人口（争った州と取った州を除く） | ${big(tot('people'))} 人 |
| 争った州と取られた州で失われた人口 | ${tot('wars') ? `${big(tot('field'))} 人` : '記録なし（損失はあるが、費用を止めた歴史では出来事に残らない）'} |
| 攻めて敗れた国が失った人口 | ${tot('wars') ? `${big(tot('beaten'))} 人` : '記録なし（同上）'} |
| 勝った側が使った魔石（100 万分の 1 マナ） | ${big(tot('crystal') * 1e6)} |
| 戦費（交易と魔導産業の富に対する割合） | ${pct(tot('spend') / tot('made'))} |
| 統合の途中の土地から届かない富（同） | ${pct(tot('unreached') / tot('made'))} |
| 国のある区画のうち、統合の途中の区画（全記録年の平均） | ${pct(tot('open') / tot('owned'))} |

## シードごと
| シード | 戦争 | 勝率 | 3000 年の最大の国 | 全期間の最大 | 大国の寿命の中央値 | 最長の連戦 |
|---|---|---|---|---|---|---|
${all.map(({ seed, d }) => { const m = d.tops.reduce((a, b) => (b.share > a.share ? b : a)); return `| ${seed} | ${d.attack.n} | ${pct(d.attack.win / d.attack.n)} | ${pct(topAt(d, 3000).share)} | ${pct(m.share)}（${m.year} 年） | ${medianLife(d.largeLives) ?? '—'} 年 | ${Math.max(...d.chains)} |`; }).join('\n')}
${versus()}`;
writeFileSync(`${out}.md`, md);
writeFileSync(`${out}.json`, JSON.stringify({ seeds, engine: HISTORY_ENGINE_VERSION, rng: HISTORY_RNG_VERSION, mode: modeKey, bounds: WS, results: all.map(({ seed, d, load }) => ({ seed, load, attack: d.attack, expected: d.expected, excluded: d.excluded, byEra: d.byEra, byStreak: d.byStreak, byMomentum: d.byMomentum, after: d.after, topShare: d.tops.filter((t) => t.year % 100 === 0).map((t) => [t.year, t.id, Number(t.share.toFixed(5))]), topEver: everTop(d), topChanges: d.topChanges, medianLarge: medianLife(d.largeLives) })) }));
console.log(`書き出した: ${out}.md / ${out}.json`);
