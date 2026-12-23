// 次の作業 48 周目（docs/fix-report.md 次の作業 48 周目）: 国ごとの魔石の収支と、世界の余り・不足の分布（読み取り関数）。画面・試験・監査が同じ関数を使う。
// 歴史の計算・乱数・保存には使わない。国どうしの魔石の売買は歴史の計算になく、ここでも起きたことにしない。
//
// 期間 = 記録 1 回分（前の記録の年 y − HISTORY_STEP から、表示年の記録 y まで）。量はすべてこの期間の合計 [マナ]。
// 歴史の計算（history.ts の crystalStep）は、期間の初めの領土で 採掘 → 配分 → 備蓄 の順に行い、その後に戦争・建国がある。
//
// 記録にある値: 期首と期末の備蓄 R0・R1、年間の採掘 M、産業と軍事の充足率 u・m、軍事へ回す比、奪った備蓄 K（滅亡の出来事）、鉱床の在庫
// 記録にない値: 消費の量と需要の量（計算の途中の人口が要る）。次の式で、記録から逆算する:
//   (1) 消費の合計 E = R0 + M × 10 + K − R1
//   (2) 需要は人口 p に比例する: 産業 = CRYSTAL_DEMAND × p × 10、軍事 = MIL_DEMAND × p × 10 × w（w = 期首の年に戦争をした国は WAR_MULT、ほかは 1）
//       E = u × 産業の需要 + m × 軍事の需要 なので p が決まり、需要・消費・不足が決まる
//   (3) E = 0（備蓄も採掘もない）なら、p は期首の領土に表示年の記録で住む人間の数（概算。期間中の戦争で減った後の値）
// (1) があるので、国ごとの等式は消費の決め方から成り立つ。独立の確かめは監査で行う（(2) の消費の世界の合計 = 収支の記録 crystalLedger、p = 記録の人口、不足時の配分 = 配分の式）
import { CRYSTAL_DEMAND, HISTORY_STEP, MIL_DEMAND, RESERVE_YEARS, WAR_MULT, snapshotAt, type History } from './history';
import { spareMining } from './crystalDepletion';
import { people, share } from './nationDeps';
import { RT, netOf } from './tradeRoutes';

export interface CrystalBalance {
  id: number;
  /** 期間の終わり（表示年の記録）と初め */
  year: number;
  from: number;
  /** 期首に国があり、採掘と配分の対象だった。false = この期間に成立した国 */
  counted: boolean;
  /** 等式の項 [マナ / 期間]。start + mined + captured = useInd + useMil + end */
  start: number;
  mined: number;
  captured: number;
  useInd: number;
  useMil: number;
  end: number;
  /** 奪った量の記録がない出来事がある（古い記録）。等式は確かめられない */
  unknownCapture: boolean;
  /** 採掘のうち、同じ期間に結晶化した量までの分と、溜まっていた在庫を減らした分 */
  fresh: number;
  drawn: number;
  /** 需要 [マナ / 期間] と充足率（記録）。対象外なら需要は 0 */
  needInd: number;
  needMil: number;
  fillInd: number;
  fillMil: number;
  /** 需要の基の人口 [人] と、その決め方（balance = 逆算、record = 記録の人口からの概算） */
  people: number;
  peopleFrom: 'balance' | 'record';
  /** 期首の年に戦争をした（軍事の需要が WAR_MULT 倍） */
  war: boolean;
  /** 足りないとき軍事へ回す比（記録） */
  milShare: number;
  /** 期首の領土の鉱床と、期間中に得た鉱床 */
  deposits: number[];
  gained: number[];
}
export const lackOf = (b: CrystalBalance): number => b.needInd * (1 - b.fillInd) + b.needMil * (1 - b.fillMil);
/** 産業と軍事を合わせた充足率。需要が 0 なら null */
export const fillOf = (b: CrystalBalance): number | null => { const n = b.needInd + b.needMil; return n > 0 ? (b.useInd + b.useMil) / n : null; };
/** 平時の需要 [マナ / 年] */
export const peaceNeed = (b: CrystalBalance): number => (CRYSTAL_DEMAND + MIL_DEMAND) * b.people;

/** 国 id の、年 y の記録までの 1 期間の収支。その年に国がなければ null */
export function crystalBalance(h: History, id: number, year: number): CrystalBalance | null {
  const s = snapshotAt(h, year), k = h.snapshots.indexOf(s), q = k > 0 ? h.snapshots[k - 1] : null;
  if (!((s.capital[id] ?? -1) >= 0)) return null;
  const counted = !!q && (q.capital[id] ?? -1) >= 0, P = h.map.provinces;
  const caps = h.events.filter((e) => e.year === s.year && e.outcome?.winner === id && (e.outcome.how === 'fall' || e.outcome.how === 'peaceAnnex'));
  const captured = caps.reduce((a, e) => a + (e.capturedReserve ?? 0), 0), end = s.crystalReserve[id] ?? 0;
  const mine = (i: number, t: typeof s) => t.owner[i] === id && P[i].resources.includes('manaCrystal');
  const deposits = counted ? P.flatMap((_, i) => (mine(i, q!) ? [i] : [])) : [], gained = P.flatMap((_, i) => (mine(i, s) && !(counted && mine(i, q!)) ? [i] : []));
  const base = { id, year: s.year, from: s.year - HISTORY_STEP, counted, captured, end, unknownCapture: caps.some((e) => e.capturedReserve === undefined), deposits, gained };
  if (!counted) return { ...base, start: 0, mined: 0, useInd: 0, useMil: 0, fresh: 0, drawn: 0, needInd: 0, needMil: 0, fillInd: 0, fillMil: 0, people: 0, peopleFrom: 'record', war: false, milShare: 0 };
  const start = q!.crystalReserve[id] ?? 0, mined = (s.crystalMined[id] ?? 0) * HISTORY_STEP, u = s.crystalUse[id] ?? 0, m = s.crystalMilUse[id] ?? 0;
  const war = h.events.some((e) => e.kind === 'war' && e.year === q!.year && !!e.roles && (e.roles.attacker === id || e.roles.defender === id));
  // (1)〜(3)
  const perInd = CRYSTAL_DEMAND * HISTORY_STEP, perMil = MIL_DEMAND * HISTORY_STEP * (war ? WAR_MULT : 1), used = u * perInd + m * perMil;
  const n = used > 0 ? Math.max(0, start + mined + captured - end) / used : P.reduce((a, _, i) => a + (q!.owner[i] === id ? s.population[i] : 0), 0);
  // 採掘の内訳: 鉱床ごとに、期間の採掘 = 前の在庫 + 結晶化 − 今の在庫。結晶化を超えた分が在庫の取り崩し（在庫は単精度の記録なので、合計は採掘の記録に合わせる）
  const drawn = Math.min(mined, deposits.reduce((a, i) => a + Math.max(0, q!.crystalStock[i] - s.crystalStock[i]), 0));
  return {
    ...base, start, mined, useInd: u * perInd * n, useMil: m * perMil * n, fresh: mined - drawn, drawn,
    needInd: perInd * n, needMil: perMil * n, fillInd: u, fillMil: m, people: n, peopleFrom: used > 0 ? 'balance' : 'record', war, milShare: s.crystalMilShare[id] ?? 0,
  };
}

// ---- 国の詳細の文と表
/** 表の量の単位 */
export const CB_UNIT = 1e-6;
/** 表に使う小数の桁: いちばん大きい量が 4 桁以上になるように、表ごとに 1 つに決める */
export function digitsFor(values: readonly number[]): number {
  const top = Math.max(0, ...values) / CB_UNIT;
  return top > 0 ? Math.max(0, Math.min(9, 3 - Math.floor(Math.log10(top)))) : 0;
}
/** 量の表示。0 は「0」、丸めて 0 になる量は「〜未満」 */
export function amount(v: number, d: number): string {
  const x = v / CB_UNIT, step = 10 ** -d;
  return x <= 0 ? '0' : x < step / 2 ? `${step.toFixed(d)} 未満` : x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

export interface BalanceTable { digits: number; flow: { key: string; sign: string; name: string; value: number }[]; need: { key: string; name: string; need: number; use: number; lack: number; fill: number | null }[] }
export function balanceTable(b: CrystalBalance): BalanceTable {
  const row = (key: string, name: string, need: number, fill: number) => ({ key, name, need, use: need * fill, lack: need * (1 - fill), fill: need > 0 ? fill : null });
  const need = [row('ind', '産業', b.needInd, b.fillInd), row('mil', '軍事', b.needMil, b.fillMil)];
  return {
    digits: digitsFor([b.start, b.mined, b.captured, b.end, b.needInd + b.needMil]),
    flow: [
      { key: 'start', sign: '', name: `${b.from} 年の備蓄`, value: b.start },
      { key: 'mined', sign: '＋', name: '採掘', value: b.mined },
      { key: 'captured', sign: '＋', name: '滅ぼした国から奪った備蓄', value: b.captured },
      { key: 'ind', sign: '−', name: '産業の消費', value: b.useInd },
      { key: 'mil', sign: '−', name: '軍事の消費', value: b.useMil },
      { key: 'end', sign: '＝', name: `${b.year} 年の備蓄`, value: b.end },
    ],
    need: b.counted ? [...need, { key: 'all', name: '合計', need: b.needInd + b.needMil, use: b.useInd + b.useMil, lack: lackOf(b), fill: fillOf(b) }] : [],
  };
}

const years = (v: number) => (v > 0 && v < 0.1 ? '0.1 年分未満' : `${v.toFixed(1)} 年分`);
export interface BalanceText { lead: string; state: string; stock: string | null; mined: string | null; need: string | null; gained: string | null }
export function balanceText(b: CrystalBalance): BalanceText {
  const lead = `${b.from} 年の記録から ${b.year} 年の記録までの ${HISTORY_STEP} 年分の合計。1 年あたりは ${HISTORY_STEP} で割った値`;
  const gained = b.gained.length ? `この期間に得た鉱床 ${b.gained.length} 州は、次の期間から採掘の対象になる` : null;
  if (!b.counted) return { lead, state: `この期間に成立した国なので、採掘と配分の対象になっていない（期間の初めの領土で行うため）。0 は不足を意味しない`, stock: null, mined: null, need: null, gained };
  const pool = b.start + b.mined, lack = lackOf(b), py = peaceNeed(b), d = digitsFor([b.start, b.mined, b.captured, b.end, b.needInd + b.needMil]), diff = b.end - b.start;
  const state = b.people <= 0 ? '需要の基になる人間がいないので、需要も消費も 0'
    : pool <= 0 ? '備蓄も採掘もなく、配る魔石がなかった。需要の全量が不足'
    : lack > 0 ? `需要に足りず、備蓄と採掘をすべて配った。軍事へ回す比は ${share(b.milShare)}`
    : '需要をすべて満たし、残りを備蓄に回した';
  const cap = RESERVE_YEARS * py;
  const why = b.mined > 0 ? `採掘のうち、同じ期間に結晶化した量までの分は ${amount(b.fresh, d)}、溜まっていた在庫を減らした分は ${amount(b.drawn, d)}`
    : !b.deposits.length ? '採掘が 0 なのは、期間の初めの領土に鉱床がないため'
    : b.end - b.captured >= cap * (1 - 1e-6) && cap > 0 ? '採掘が 0 なのは、備蓄が上限に達していて、掘らずに鉱床へ残したため'
    : `期間の初めの領土に鉱床が ${b.deposits.length} 州あるが、採掘は 0`;
  return {
    lead, state, gained, mined: why,
    stock: `備蓄の ${HISTORY_STEP} 年間${diff === 0 ? 'の増減はない' : `の${diff > 0 ? '増加' : '減少'}は ${amount(Math.abs(diff), d)}`}。${b.year} 年の残高は${py > 0 ? `平時の需要の ${b.end > 0 ? years(b.end / py) : '0 年分'}` : ` ${amount(b.end, d)}`}${lack > 0 && b.captured > 0 ? '。残高は、配分の後の戦争で奪った備蓄' : ''}`,
    need: `需要は人間 ${people(b.people)}分${b.peopleFrom === 'record' ? '（記録の人口からの概算）' : ''}。魔族は体内のマナで魔法を使うので数えない。${b.war ? `${b.from} 年に戦争をしたので、軍事の需要は平時の ${WAR_MULT} 倍` : `${b.from} 年に戦争の記録はなく、軍事の需要は平時の量`}`,
  };
}

export const CB_ROLE = 'この欄は過ぎた 10 年の出入り。「魔石の見通し」はこれから何年もつかの推定で、別のもの';
/** 配分の決まり（歴史の計算 crystalStep にあるもの。係数は仮置き） */
export const CB_RULES: readonly string[] = [
  `需要: 人口 1 人・1 年あたり、産業は ${CRYSTAL_DEMAND.toExponential(1)} マナ、軍事はその ${MIL_DEMAND / CRYSTAL_DEMAND} 倍。前の記録の年に戦争をした国は、軍事が平時の ${WAR_MULT} 倍になる`,
  `足りるとき: 産業と軍事の需要をすべて満たし、残りを備蓄に回す。積むのは平時の需要の ${RESERVE_YEARS} 年分まで。上限を超える分は掘らずに鉱床へ残す。奪った備蓄は上限を超えても残る`,
  '足りないとき: 備蓄を残さず、備蓄と採掘の全部を配る。先に軍事へ「軍事へ回す比」の分を配り、残りを産業へ配る。片方の需要が満ちたら、余りをもう片方へ回す',
  '軍事へ回す比 = 軍事の重み ÷（軍事の重み + 産業の重み）。軍事の重みは 0.2 + 尚武の度合いで、前の記録の年に戦争をした国は 2 倍。産業の重みは 0.2 + 魔導適性 + 交易の通行量。どれも人口で重みをつけた平均',
];
export const CB_NOTES: readonly string[] = [
  '係数はすべて仮置き',
  '備蓄・採掘・充足率・軍事へ回す比・奪った備蓄は、歴史の記録にある値。消費と需要の量は記録にないので、備蓄の増減と充足率から逆算した。そのため、上の等式は消費の決め方から必ず成り立つ',
  '丸めた値で足し引きすると、最後の桁が最大で 3 ずれる',
  '備蓄に入るのは、自国の採掘と、滅ぼした国から奪った分だけ。国どうしの魔石の売買は歴史の計算にない',
  '魔石の結晶化を年々の量として数えるのは、今の歴史の計算の扱い',
];

// ---- 世界の余りと不足（国際売買を考えるための材料。売買の計算ではない）
/** 手元に残すとみなす備蓄 [平時の需要の年数]。これを超えた分を「余る備蓄」とする。仮置き */
export const CB_KEEP_YEARS = 10;
export type SpreadKind = 'short' | 'spare' | 'even' | 'out';
export interface SpreadRow {
  id: number;
  kind: SpreadKind;
  fill: number | null;
  /** 不足 [マナ / 期間] */
  lack: number;
  /** 余る備蓄 [マナ]（一度きりの量） */
  stock: number;
  /** 掘っていない採掘の余力 [マナ / 年]（crystalDepletion.ts の spareMining） */
  mining: number;
  /** 足りない国だけ: 交易網の道で届く余る国（最近戦った国と、その領内を通る道は除く）と、いちばん近い国までの運ぶ手間 [日]、交易網の区間で直につながる余る国 */
  reach: number[];
  days: number | null;
  next: number[];
}
export interface CrystalSpread {
  year: number;
  rows: SpreadRow[];
  count: Record<SpreadKind, number>;
  /** 足りない国の充足率の内訳: 0 / 半分未満 / 半分以上 */
  fills: [number, number, number];
  need: number;
  lack: number;
  stock: number;
  mining: number;
  /** 余る国に 1 つでも届く足りない国と、その不足の合計 */
  linked: number;
  linkedLack: number;
  adjacent: number;
  /** 足りない国と余る国の組の数と、そこに出る余る国の数（同じ余りを何度も数える度合い） */
  pairs: number;
  sources: number;
  /** 消えた国に残り、どの国にも移っていない備蓄 [マナ] */
  orphan: number;
}
export function crystalSpread(h: History, year: number, keep = CB_KEEP_YEARS): CrystalSpread {
  const s = snapshotAt(h, year), ids = [...s.capital].flatMap((c, i) => (c >= 0 ? [i] : []));
  let need = 0;
  const rows = ids.map((id): SpreadRow => {
    const b = crystalBalance(h, id, s.year)!, lack = lackOf(b);
    need += b.needInd + b.needMil;
    const free = b.counted && !(lack > 0), stock = free ? Math.max(0, b.end - keep * peaceNeed(b)) : 0, mining = free ? spareMining(h, id, s.year) : 0;
    return { id, kind: !b.counted ? 'out' : lack > 0 ? 'short' : stock > 0 || mining > 0 ? 'spare' : 'even', fill: fillOf(b), lack, stock, mining, reach: [], days: null, next: [] };
  });
  const spare = new Set(rows.filter((r) => r.kind === 'spare').map((r) => r.id)), net = netOf(h, s, RT);
  for (const r of rows) {
    if (r.kind !== 'short') continue;
    const foes = net.foes.get(r.id) ?? new Set<number>(), w = net.walk(r.id, foes);
    r.reach = [...w.days.keys()].filter((o) => spare.has(o) && !foes.has(o)).sort((a, b) => a - b);
    r.days = r.reach.length ? Math.min(...r.reach.map((o) => w.days.get(o)!)) : null;
    const next = new Set(net.next.flatMap((xs, i) => (s.owner[i] === r.id ? xs.map((x) => s.owner[x.to]) : [])));
    r.next = r.reach.filter((o) => next.has(o));
  }
  const of = (k: SpreadKind) => rows.filter((r) => r.kind === k), sum = (xs: SpreadRow[], f: (r: SpreadRow) => number) => xs.reduce((a, r) => a + f(r), 0), short = of('short'), linked = short.filter((r) => r.reach.length);
  return {
    year: s.year, rows, count: { short: short.length, spare: spare.size, even: of('even').length, out: of('out').length },
    fills: [short.filter((r) => !(r.fill! > 0)).length, short.filter((r) => r.fill! > 0 && r.fill! < 0.5).length, short.filter((r) => r.fill! >= 0.5).length],
    need, lack: sum(rows, (r) => r.lack), stock: sum(rows, (r) => r.stock), mining: sum(rows, (r) => r.mining),
    linked: linked.length, linkedLack: sum(linked, (r) => r.lack), adjacent: short.filter((r) => r.next.length).length,
    pairs: sum(short, (r) => r.reach.length), sources: new Set(short.flatMap((r) => r.reach)).size,
    orphan: Math.max(0, s.crystalLedger.reserve - s.crystalReserve.reduce((a, v) => a + v, 0)),
  };
}

export const CB_SPREAD_DEFS: readonly string[] = [
  `足りない国: 表示年の記録までの ${HISTORY_STEP} 年間に、産業と軍事の需要を満たせなかった国`,
  `余る国: 不足がなく、平時の需要の ${CB_KEEP_YEARS} 年分（仮置き）を超える備蓄があるか、掘っていない採掘の余力がある国`,
  '採掘の余力: 枯渇していない鉱床で掘れる量から、平時の需要を引いたもの。「魔石の見通し」の輸入の余地と同じ数え方',
  `届く: 交易網の道をたどって行けること。最近 ${RT.hostileYears} 年以内に戦った国と、その領内を通る道は除く`,
];
export const CB_SPREAD_NOTE = '魔石の売買は歴史の計算になく、売買が起きたという意味ではない。複数の足りない国が、同じ余る国を数えている。余る備蓄は一度きりの量、採掘の余力は毎年の量なので、足し合わせていない';
