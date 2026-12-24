// 次の作業 48・49 周目（docs/fix-report.md）: 国ごとの魔石の収支と、世界の売買・余り・不足の分布（読み取り関数）。画面・試験・監査が同じ関数を使う。
// 歴史の計算・乱数・保存には使わない。売買は歴史の計算の記録（Snapshot.crystalDeals、決め方は crystalTrade.ts）をそのまま読む。
//
// 期間 = 記録 1 回分（前の記録の年 y − HISTORY_STEP から、表示年の記録 y まで）。量はすべてこの期間の合計 [マナ]。
// 歴史の計算（history.ts の crystalStep）は、期間の初めの領土で 採掘 → 売買 → 配分 → 備蓄 の順に行い、その後に戦争・建国がある。
//
// 記録にある値: 期首と期末の備蓄 R0・R1、年間の採掘 M、産業と軍事の充足率 u・m、軍事へ回す比、移った備蓄 K（滅亡・併合・服属の出来事）、売買（届いた量 I・送り出した量 X）、鉱床の在庫
// 記録にない値: 消費の量と需要の量（計算の途中の人口が要る）。次の式で、記録から逆算する:
//   (1) 配分による消費の合計 E = R0 + M × 10 + K + I − X − V − R1（V = 勝った戦争で備蓄から使った量。記録 Snapshot.crystalWarUse。版 32、次の作業 50 周目）
//   (2) 需要は人口 p に比例する: 産業 = CRYSTAL_DEMAND × p × 10、軍事 = MIL_DEMAND × p × 10 × w（w = 期首の年に戦争をした国は WAR_MULT、ほかは 1）
//       E = u × 産業の需要 + m × 軍事の需要 なので p が決まり、需要・消費・不足が決まる
//   (3) E = 0（備蓄も採掘も輸入もない）なら、p は期首の領土に表示年の記録で住む人間の数（概算。期間中の戦争で減った後の値）
// (1) があるので、国ごとの等式は消費の決め方から成り立つ。独立の確かめは監査で行う（(2) の消費の世界の合計 = 収支の記録 crystalLedger、p = 記録の人口、不足時の配分 = 配分の式）
import { CRYSTAL_ACCUM_YEARS, CRYSTAL_DEMAND, HISTORY_STEP, MIL_DEMAND, RESERVE_YEARS, WAR_MULT, snapshotAt, type History } from './history';
import { spareMining } from './crystalDepletion';
import { CT, crystalPairs, unpaidOf } from './crystalTrade';
import { people, share } from './nationDeps';
import { RT, netOf } from './tradeRoutes';
import { WC } from './warCost';

/** 売買の相手 1 国分。sent = 送り出した量、got = 届いた量 [マナ / 期間]、pay = 対価 [富。1 年あたり] */
export interface CrystalPartner { id: number; days: number; sent: number; got: number; pay: number }
export interface CrystalBalance {
  id: number;
  /** 期間の終わり（表示年の記録）と初め */
  year: number;
  from: number;
  /** 期首に国があり、採掘と配分の対象だった。false = この期間に成立した国 */
  counted: boolean;
  /** 等式の項 [マナ / 期間]。start + mined + imported + captured = useInd + useMil + useWar + exported + end */
  start: number;
  mined: number;
  captured: number;
  /** 国の外から届いた量（運ぶ間に失われた分を引いた後）と、国の外へ送り出した量（失われる分を含む） */
  imported: number;
  exported: number;
  useInd: number;
  useMil: number;
  /** 勝った戦争で備蓄から使った量（記録。軍事への配分とは別で、需要・充足率には入らない。版 32） */
  useWar: number;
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
  /** 買った相手・売った相手（量の多い順）と、売りに出した量 */
  sellers: CrystalPartner[];
  buyers: CrystalPartner[];
  offer: number;
  /** 売買で富に実際に入った額（売り）・引かれた額（買い。負の値）[富。1 年あたり]。富が足りなければ、売買で決めた対価より少ない */
  settled: number;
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
  const caps = h.events.filter((e) => e.year === s.year && e.outcome?.winner === id && (e.outcome.how === 'fall' || e.outcome.how === 'peaceAnnex' || (e.outcome.how === 'submit' && e.capturedReserve !== undefined)));
  const captured = caps.reduce((a, e) => a + (e.capturedReserve ?? 0), 0), end = s.crystalReserve[id] ?? 0;
  const mine = (i: number, t: typeof s) => t.owner[i] === id && P[i].resources.includes('manaCrystal');
  const deposits = counted ? P.flatMap((_, i) => (mine(i, q!) ? [i] : [])) : [], gained = P.flatMap((_, i) => (mine(i, s) && !(counted && mine(i, q!)) ? [i] : []));
  const deals = (mineIs: 'from' | 'to', other: 'from' | 'to'): CrystalPartner[] => (s.crystalDeals ?? []).filter((x) => x[mineIs] === id)
    .map((x) => ({ id: x[other], days: x.days, sent: x.sent, got: x.sent - x.lost, pay: x.pay })).sort((a, b) => b.sent - a.sent || a.id - b.id);
  const sellers = deals('to', 'from'), buyers = deals('from', 'to'), imported = sellers.reduce((a, x) => a + x.got, 0), exported = buyers.reduce((a, x) => a + x.sent, 0);
  const useWar = s.crystalWarUse?.[id] ?? 0;
  const base = { useWar, settled: s.crystalIncome?.[id] ?? 0, imported, exported, sellers, buyers, offer: s.crystalOffer?.[id] ?? 0, id, year: s.year, from: s.year - HISTORY_STEP, counted, captured, end, unknownCapture: caps.some((e) => e.capturedReserve === undefined), deposits, gained };
  if (!counted) return { ...base, start: 0, mined: 0, useInd: 0, useMil: 0, fresh: 0, drawn: 0, needInd: 0, needMil: 0, fillInd: 0, fillMil: 0, people: 0, peopleFrom: 'record', war: false, milShare: 0 };
  const start = q!.crystalReserve[id] ?? 0, mined = (s.crystalMined[id] ?? 0) * HISTORY_STEP, u = s.crystalUse[id] ?? 0, m = s.crystalMilUse[id] ?? 0;
  const war = h.events.some((e) => e.kind === 'war' && e.year === q!.year && !!e.roles && (e.roles.attacker === id || e.roles.defender === id));
  // (1)〜(3)
  const perInd = CRYSTAL_DEMAND * HISTORY_STEP, perMil = MIL_DEMAND * HISTORY_STEP * (war ? WAR_MULT : 1), used = u * perInd + m * perMil;
  const n = used > 0 ? Math.max(0, start + mined + imported + captured - exported - useWar - end) / used : P.reduce((a, _, i) => a + (q!.owner[i] === id ? s.population[i] : 0), 0);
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
    digits: digitsFor([b.start, b.mined, b.imported, b.captured, b.exported, b.useWar, b.end, b.needInd + b.needMil]),
    flow: [
      { key: 'start', sign: '', name: `${b.from} 年の備蓄`, value: b.start },
      { key: 'mined', sign: '＋', name: '採掘', value: b.mined },
      { key: 'imported', sign: '＋', name: '輸入（届いた量）', value: b.imported },
      { key: 'captured', sign: '＋', name: '滅ぼした国・服属した国の備蓄', value: b.captured },
      { key: 'ind', sign: '−', name: '産業の消費', value: b.useInd },
      { key: 'mil', sign: '−', name: '軍事の消費', value: b.useMil },
      { key: 'war', sign: '−', name: '勝った戦争で使った量', value: b.useWar },
      { key: 'exported', sign: '−', name: '輸出（送り出した量）', value: b.exported },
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
  const pool = b.start + b.mined + b.imported, lack = lackOf(b), py = peaceNeed(b), d = digitsFor([b.start, b.mined, b.imported, b.captured, b.exported, b.useWar, b.end, b.needInd + b.needMil]), diff = b.end - b.start;
  const state = b.people <= 0 ? '需要の基になる人間がいないので、需要も消費も 0'
    : pool <= 0 ? '備蓄も採掘も輸入もなく、配る魔石がなかった。需要の全量が不足'
    : lack > 0 ? `需要に足りず、備蓄と採掘${b.imported > 0 ? 'と輸入' : ''}をすべて配った。軍事へ回す比は ${share(b.milShare)}`
    : b.imported > 0 ? '自国の備蓄と採掘では需要に足りず、輸入で需要をすべて満たした'
    : `需要をすべて満たし、${b.exported > 0 ? '一部を国の外へ売って、' : ''}残りを備蓄に回した`;
  const cap = RESERVE_YEARS * py;
  const why = b.mined > 0 ? `採掘のうち、同じ期間に結晶化した量までの分は ${amount(b.fresh, d)}、溜まっていた在庫を減らした分は ${amount(b.drawn, d)}`
    : !b.deposits.length ? '採掘が 0 なのは、期間の初めの領土に鉱床がないため'
    : b.end - b.captured + b.useWar >= cap * (1 - 1e-6) && cap > 0 ? '採掘が 0 なのは、備蓄が上限に達していて、掘らずに鉱床へ残したため'
    : `期間の初めの領土に鉱床が ${b.deposits.length} 州あるが、採掘は 0`;
  return {
    lead, state, gained, mined: why,
    stock: `備蓄の ${HISTORY_STEP} 年間${diff === 0 ? 'の増減はない' : `の${diff > 0 ? '増加' : '減少'}は ${amount(Math.abs(diff), d)}`}。${b.year} 年の残高は${py > 0 ? `平時の需要の ${b.end > 0 ? years(b.end / py) : '0 年分'}` : ` ${amount(b.end, d)}`}${lack > 0 && b.captured > 0 ? '。残高は、配分の後に、滅ぼした国・服属した国から移った備蓄' : ''}${b.useWar > 0 ? `。配分の後、勝った戦争で備蓄から ${amount(b.useWar, d)} を使った` : ''}`,
    need: `需要は人間 ${people(b.people)}分${b.peopleFrom === 'record' ? '（記録の人口からの概算）' : ''}。魔族は体内のマナで魔法を使うので数えない。${b.war ? `${b.from} 年に戦争をしたので、軍事の需要は平時の ${WAR_MULT} 倍` : `${b.from} 年に戦争の記録はなく、軍事の需要は平時の量`}`,
  };
}

const wealthNum = (v: number) => (v > 0 && v < 0.0005 ? '0.001 未満' : v.toFixed(3));
/** 売買の相手の表の行と、対価の文。売買がなければ文だけ */
export function tradeText(b: CrystalBalance): { rows: { key: string; way: string; other: number; days: string; sent: number; got: number; pay: string }[]; note: string | null } {
  const row = (way: string) => (x: CrystalPartner) => ({ key: `${way}${x.id}`, way, other: x.id, days: `${Math.round(x.days)}`, sent: x.sent, got: x.got, pay: wealthNum(x.pay) });
  const rows = [...b.sellers.map(row('買')), ...b.buyers.map(row('売'))];
  if (!b.counted) return { rows, note: null };
  const total = (xs: CrystalPartner[]) => xs.reduce((a, x) => a + x.pay, 0), sum = (xs: CrystalPartner[]) => wealthNum(total(xs));
  // 対価は売買の時に決めた額。買った国の富がその後の戦争などで足りなくなると、富から引かれるのはそれより少ない（次の作業 50 周目。49 周目の P2-3）
  const unpaid = unpaidOf(total(b.sellers), b.settled);
  return {
    rows,
    note: b.sellers.length ? `買った対価は 1 年あたり富 ${sum(b.sellers)}（売買の時に決めた額）。運ぶ間に失われた分にも払う${unpaid > 0 ? `。その後に富が減って払いきれず、富から引かれたのは ${wealthNum(-b.settled)}、引けなかったのは ${wealthNum(unpaid)}` : ''}`
      : b.buyers.length ? `売った対価は 1 年あたり富 ${sum(b.buyers)}`
      : b.offer > 0 ? `売りに出せる量は ${amount(b.offer, digitsFor([b.offer]))} あったが、売買の記録はない`
      : lackOf(b) > 0 ? '足りなかったが、輸入の記録はない' : null,
  };
}

export const CB_ROLE = 'この欄は過ぎた 10 年の出入り。「魔石の見通し」はこれから何年もつかの推定で、別のもの';
/** 配分の決まり（歴史の計算 crystalStep にあるもの。係数は仮置き） */
export const CB_RULES: readonly string[] = [
  `需要: 人口 1 人・1 年あたり、産業は ${CRYSTAL_DEMAND.toExponential(1)} マナ、軍事はその ${MIL_DEMAND / CRYSTAL_DEMAND} 倍。前の記録の年に戦争をした国は、軍事が平時の ${WAR_MULT} 倍になる`,
  `足りるとき: 産業と軍事の需要をすべて満たし、残りを備蓄に回す。積むのは平時の需要の ${RESERVE_YEARS} 年分まで。上限を超える分は掘らずに鉱床へ残す。滅ぼした国・服属した国から移った備蓄は、上限を超えても残る`,
  `売買: 採掘の後、配分の前に行う。売るのは、需要を満たせる国が、掘っていない採掘の余力と、平時の需要の ${CT.keepYears} 年分を超える備蓄から。買うのは、自国の備蓄と採掘で足りない国が、不足の分まで`,
  `売買の相手: 交易網の道で ${CT.maxDays} 日以内に届く国。売る国か買う国と ${CT.hostileYears} 年以内に戦った国とは売買せず、その領内も通らない。日数の短い組から順に決める`,
  `運ぶ間の損耗: 1 日に ${CT.lossPerDay * 100}% ずつ失われる。負担は買う国で、送り出した量に払い、届いた量を使う`,
  `対価: 平時の 100 万人分の需要を 1 年まかなう量で、富 ${CT.pricePerMillion}。値段は動かない。買う国が 1 年に払うのは、前の記録の年の富の ${CT.budget * 100}% まで。売買の後に富が減って払いきれない国は、富が 0 になる所までしか引かない。売った国には、決めた額がそのまま入る`,
  `勝った戦争の消費: 戦争に勝った国は、配分の後の備蓄から、軍事の平時の需要の ${WC.crystalYears} 年分 × 費用の大きさを使う（備蓄にある分まで）。費用の大きさは、兵力が拮抗し、相手が大きく、首都から遠く、戦争が続くほど大きい。軍事への配分とは別で、需要と充足率には入れない`,
  '足りないとき: 備蓄を残さず、備蓄と採掘と輸入の全部を配る。先に軍事へ「軍事へ回す比」の分を配り、残りを産業へ配る。片方の需要が満ちたら、余りをもう片方へ回す',
  '軍事へ回す比 = 軍事の重み ÷（軍事の重み + 産業の重み）。軍事の重みは 0.2 + 尚武の度合いで、前の記録の年に戦争をした国は 2 倍。産業の重みは 0.2 + 魔導適性 + 交易の通行量。どれも人口で重みをつけた平均',
];
export const CB_NOTES: readonly string[] = [
  '係数はすべて仮置き',
  '備蓄・採掘・充足率・軍事へ回す比・ほかの国から移った備蓄・勝った戦争で使った量・売買は、歴史の記録にある値。消費と需要の量は記録にないので、備蓄の増減と充足率から逆算した。そのため、上の等式は消費の決め方から必ず成り立つ',
  '丸めた値で足し引きすると、最後の桁が最大で 4 ずれる',
  '輸入・輸出・相手・日数・対価は、歴史の記録にある値。輸入は不足の分までなので、その期間のうちに使い切り、備蓄には残らない',
  `魔石は年々少しずつできるが、1 年にできるのは、初めに地中にあった量の ${CRYSTAL_ACCUM_YEARS / 1e4} 万分の 1（仮置き）。使う量に比べてわずかで、掘れば減っていく`,
];

// ---- 世界の売買（次の作業 49 周目）
/** 売れ残りの理由: poor = 届く国に不足はあるが、払える分を使い切った / hostile = 不足のある国へは、最近の敵か敵の領内を通る道しかない / filled = 届く国に、不足の残る国がない / alone = 買う側の国に道が届かない */
export type UnsoldWhy = 'poor' | 'hostile' | 'filled' | 'alone';
export const UNSOLD_NAME: Record<UnsoldWhy, string> = { alone: '買う国に道が届かない', hostile: '最近戦った国が相手か、道の途中にある', poor: '買う国の払える分が尽きた', filled: '届く国の不足がなくなった' };
export interface CrystalMarket {
  year: number;
  deals: number;
  sellers: number;
  buyers: number;
  /** 売りに出した量・送り出した量・失われた量・届いた量 [マナ / 期間] */
  offer: number;
  sent: number;
  lost: number;
  got: number;
  /** 届いた量のうち、表示年まで残った国に届いた分。lackBefore と同じ国々で数える（次の作業 50 周目。49 周目の P2-1） */
  gotAlive: number;
  /** 売買の前の不足（届いた量を足し戻した値。表示年まで残った国の合計）と、買う側の国の数 */
  lackBefore: number;
  short: number;
  /** 対価の合計（売買の時に決めた額）[富。1 年あたり] */
  pay: number;
  /** 買った国の富から実際に引かれた額と、売った国の富に実際に入った額。その年までに滅びた国の分は、どちらも 0（次の作業 50 周目。49 周目の P2-3） */
  paid: number;
  earned: number;
  /** 決めた額どおりには引かれなかった国の数（滅びた国を含む） */
  unpaidNations: number;
  days: number | null;
  /** 売れ残りの量を、理由ごとに */
  unsold: Record<UnsoldWhy, number>;
  /** 理由ごとの、売れ残りのある国の数 */
  unsoldNations: Record<UnsoldWhy, number>;
}
/** 中央値。偶数件なら中央の 2 つの平均。0 件なら null */
export function medianOf(xs: readonly number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), k = s.length >> 1;
  return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2;
}
/** 年 y の記録までの 1 期間の売買のまとめ。売れ残りの理由は、期首の記録の交易網と戦争の記録から道を引き直して分ける */
export function crystalMarket(h: History, year: number): CrystalMarket {
  const s = snapshotAt(h, year), q = h.snapshots[h.snapshots.indexOf(s) - 1], ds = s.crystalDeals ?? [], sum = (f: (d: (typeof ds)[number]) => number) => ds.reduce((a, d) => a + f(d), 0);
  const zero = (): Record<UnsoldWhy, number> => ({ alone: 0, hostile: 0, poor: 0, filled: 0 });
  const out: CrystalMarket = {
    year: s.year, deals: ds.length, sellers: new Set(ds.map((d) => d.from)).size, buyers: new Set(ds.map((d) => d.to)).size, offer: 0, sent: sum((d) => d.sent), lost: sum((d) => d.lost), got: sum((d) => d.sent - d.lost),
    gotAlive: sum((d) => (s.capital[d.to] >= 0 ? d.sent - d.lost : 0)), lackBefore: 0, short: 0, pay: sum((d) => d.pay), paid: 0, earned: 0, unpaidNations: 0, days: medianOf(ds.map((d) => d.days)), unsold: zero(), unsoldNations: zero(),
  };
  const income = (id: number) => (s.capital[id] >= 0 ? s.crystalIncome[id] ?? 0 : 0), due = new Map<number, number>();
  for (const d of ds) due.set(d.to, (due.get(d.to) ?? 0) + d.pay);
  for (const [id, pay] of due) { out.paid += Math.max(0, -income(id)); if (unpaidOf(pay, income(id)) > 0) out.unpaidNations++; }
  for (const id of new Set(ds.map((d) => d.from))) out.earned += Math.max(0, income(id));
  if (!q) return out;
  // 期首にあった国。期間中に消えた国の不足は記録から分からないので、不足の合計は残った国だけ
  const ids = [...q.capital].flatMap((c, i) => (c >= 0 ? [i] : [])), lack = new Map<number, number>(), buying: number[] = [];
  for (const id of ids) {
    const b = crystalBalance(h, id, s.year), rest = b ? lackOf(b) : (s.crystalUse[id] ?? 0) < 1 || (s.crystalMilUse[id] ?? 0) < 1 ? Infinity : 0, got = b ? b.imported : ds.some((d) => d.to === id) ? 1 : 0;
    if (b) out.lackBefore += rest + b.imported;
    if (rest > 0) lack.set(id, rest);
    if (rest > 0 || got > 0) { buying.push(id); if (b) out.short++; }
  }
  const sold = new Map<number, number>(), offers = ids.filter((id) => (s.crystalOffer?.[id] ?? 0) > 0);
  for (const d of ds) sold.set(d.from, (sold.get(d.from) ?? 0) + d.sent);
  const left = offers.map((id) => ({ id, v: s.crystalOffer[id] - (sold.get(id) ?? 0) })).filter((x) => x.v > 1e-6 * s.crystalOffer[x.id]);
  out.offer = offers.reduce((a, id) => a + s.crystalOffer[id], 0);
  if (!left.length) return out;
  const net = netOf(h, q, { ...RT, hostileYears: CT.hostileYears, water: 1 }), roads = { owner: q.owner, next: net.next, foes: net.foes }, from = left.map((x) => x.id);
  const open = crystalPairs(roads, from, buying), any = crystalPairs(roads, from, buying, CT, false);
  for (const x of left) {
    const to = (xs: typeof open) => xs.filter((p) => p.from === x.id), needy = (xs: typeof open) => to(xs).some((p) => lack.has(p.to));
    const why: UnsoldWhy = needy(open) ? 'poor' : needy(any) ? 'hostile' : to(any).length ? 'filled' : 'alone';
    out.unsold[why] += x.v; out.unsoldNations[why]++;
  }
  return out;
}

// ---- 世界の余りと不足（売買の後に残ったもの）
/** 手元に残すとみなす備蓄 [平時の需要の年数]。これを超えた分を「余る備蓄」とする。売買の計算で売る国が手元に残す分と同じ値。仮置き */
export const CB_KEEP_YEARS: number = CT.keepYears;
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
  /** 消えた国に残り、どの国にも移っていない備蓄 [マナ]。版 31 から服属した国の備蓄も移るので 0（監査で確かめる。画面には出さない） */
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
  `足りない国: 表示年の記録までの ${HISTORY_STEP} 年間に、産業と軍事の需要を（輸入を足しても）満たせなかった国`,
  `余る国: 不足がなく、平時の需要の ${CB_KEEP_YEARS} 年分（仮置き）を超える備蓄があるか、掘っていない採掘の余力がある国`,
  '採掘の余力: 枯渇していない鉱床で掘れる量から、平時の需要を引いたもの。「魔石の見通し」の輸入の余地と同じ数え方',
  `届く: 交易網の道をたどって行けること。最近 ${RT.hostileYears} 年以内に戦った国と、その領内を通る道は除く`,
];
export const CB_SPREAD_NOTE = '余りと不足は、売買と戦争が済んだ後に残ったもの。複数の足りない国が、同じ余る国を数えている。余る備蓄は一度きりの量、採掘の余力は毎年の量なので、足し合わせていない';
export const CB_MARKET_DEFS: readonly string[] = [
  `売買は、表示年の記録までの ${HISTORY_STEP} 年間の合計。売りに出した量は、掘っていない採掘の余力 ${HISTORY_STEP} 年分と、需要を引いた後の備蓄のうち平時の需要の ${CT.keepYears} 年分を超える分`,
  '届いた割合は、表示年まで残った国の、売買の前の不足の合計に対する、同じ国々に届いた量の割合。この期間に滅びた国に届いた量は、割合に入れない',
  '対価は、売買の時に決めた額。買った国の富がその後に減れば、引かれる額はそれより少ない。この期間に滅びた国の富からは引かず、滅びた国の富には入らない',
  '売れ残りの理由は、期間の初めの交易網と戦争の記録から道を引き直して、売る国ごとに 1 つに分けたもの',
];
