// 次の作業 24 周目: 鉱床も採掘もない国の魔石の配分の出どころ（監査 C19 の形）を、記録から辿る。
//
// 魔石の配分（crystalStep）はターンの初めの領土で、「ターンの初めの備蓄 + そのターンの採掘」の池から行う。
// 鉱床を失った国は、それまでに貯めた備蓄（自国の採掘）と、滅ぼした国から奪った備蓄（HistEvent.capturedReserve）を使い切るまで配分を続ける。
// 備蓄に入る道はこの 2 つだけ（国は備蓄 0 で成立し、交易による魔石の移動はない）なので、
//  ターンの初めの備蓄 = 前のターンの終わりの記録（Snapshot.crystalReserve）
//  ≤ 成立から前のターンまでの自国の採掘（Snapshot.crystalMined × ターン）+ 奪った備蓄（出来事の記録）
// が成り立ち、採掘のないターンの終わりの備蓄はターンの初めの備蓄 + そのターンに奪った分を超えない。この 2 つを記録で確かめたものだけを
// 「出どころを記録で確かめた」（confirmed）とする。奪った量の記録がない出来事（24 周目より前の記録）があれば照合できない。
// 歴史・乱数・判定には使わない（表示と監査のための読み取り）。
import { CRYSTAL_DEMAND, HISTORY_STEP, MIL_DEMAND, type HistEvent, type History } from './history';

export interface ReserveCapture {
  year: number;
  /** 滅ぼした国 */
  loser: number;
  /** 奪った備蓄 [マナ]（記録がない出来事は null） */
  amount: number | null;
  title: string;
}

export interface CrystalReserveOrigin {
  polity: number;
  year: number;
  /** このターンの領土（ターンの終わり）の魔石の鉱床の州数 */
  deposits: number;
  /** このターンの年間採掘量 [マナ/年] */
  minedNow: number;
  /** このターンの初めの備蓄 = 前のターンの終わりの記録 [マナ]（前のターンがなければ 0） */
  reserveBefore: number;
  /** このターンの終わりの備蓄 [マナ] */
  reserveEnd: number;
  /** 成立から前のターンまでの自国の採掘（掘った量）[マナ]・採掘したターン数・最後に採掘した年 */
  mined: { total: number; turns: number; lastYear: number | null };
  /** 最後に鉱床を持っていたターンの次の年（鉱床をすべて失った年）と、そのターンに鉱床の州を動かした出来事 */
  lost: { year: number; events: string[] } | null;
  /** 成立から前のターンまでに奪った備蓄（滅亡・講和の後の併合の勝者） */
  captures: ReserveCapture[];
  /** このターンに奪った備蓄（記録のある分の和） */
  capturedNow: number;
  /** 年間需要（産業 + 軍事の平時）[マナ/年]（このターンの終わりの人口） */
  demandYr: number;
  /** 出どころの種類 */
  kind: 'ownMining' | 'captured' | 'mixed' | 'none';
  /** 出どころを記録で確かめた */
  confirmed: boolean;
  /** 確かめられなかった理由 */
  issue: string | null;
  /** 説明の文 */
  text: string;
}

const isCapture = (e: HistEvent, polity: number) =>
  !!e.outcome && e.outcome.winner === polity && (e.outcome.how === 'fall' || e.outcome.how === 'peaceAnnex');

/** 相対の許容（Float32 の記録の丸め） */
const TOL = 1e-4;

export function crystalReserveOrigin(h: History, polity: number, year: number): CrystalReserveOrigin | null {
  const S = h.snapshots;
  const k = Math.max(0, Math.min(S.length - 1, Math.round((year - S[0].year) / HISTORY_STEP)));
  const s = S[k];
  if (s.capital[polity] === undefined || s.capital[polity] < 0) return null;
  const P = h.map.provinces;
  const pol = h.polities[polity];
  const isDep = (i: number) => P[i].resources.includes('manaCrystal');
  const depAt = (j: number) => {
    let d = 0;
    for (let i = 0; i < P.length; i++) if (S[j].owner[i] === polity && isDep(i)) d++;
    return d;
  };
  let pop = 0;
  for (let i = 0; i < P.length; i++) if (s.owner[i] === polity) pop += s.population[i];
  const demandYr = (CRYSTAL_DEMAND + MIL_DEMAND) * pop;
  const deposits = depAt(k);
  const minedNow = s.crystalMined[polity] ?? 0;
  const reserveBefore = k > 0 ? S[k - 1].crystalReserve[polity] ?? 0 : 0;
  const reserveEnd = s.crystalReserve[polity] ?? 0;
  const prevYear = k > 0 ? S[k - 1].year : null;
  // 成立から前のターンまでの採掘と、最後に鉱床を持っていたターン
  let total = 0, turns = 0, lastYear: number | null = null, lastDepK = -1;
  for (let j = 0; j < k; j++) {
    if (S[j].year < pol.founded) continue;
    const m = S[j].crystalMined[polity] ?? 0;
    if (m > 0) { total += m * HISTORY_STEP; turns++; lastYear = S[j].year; }
    if (depAt(j) > 0) lastDepK = j;
  }
  let lost: CrystalReserveOrigin['lost'] = null;
  if (deposits === 0 && lastDepK >= 0 && lastDepK + 1 <= k) {
    const ly = S[lastDepK + 1].year;
    const events = h.events
      .filter((e) => e.year === ly && (e.moves ?? []).some((m) => m.from === polity && m.to !== polity && isDep(m.p)))
      .map((e) => e.title);
    lost = { year: ly, events };
  }
  const captures: ReserveCapture[] = [];
  let capturedNow = 0;
  let capNowUnknown = false;
  for (const e of h.events) {
    if (!isCapture(e, polity) || e.year < pol.founded) continue;
    const amount = typeof e.capturedReserve === 'number' ? e.capturedReserve : null;
    if (e.year === s.year) {
      if (amount === null) capNowUnknown = true; else capturedNow += amount;
      continue;
    }
    if (prevYear !== null && e.year <= prevYear) captures.push({ year: e.year, loser: e.outcome!.loser, amount, title: e.title });
  }
  const capTotal = captures.reduce((a, c) => a + (c.amount ?? 0), 0);
  const capPositive = captures.filter((c) => c.amount === null || c.amount > 0);
  const kind: CrystalReserveOrigin['kind'] = total > 0 && capTotal > 0 ? 'mixed' : total > 0 ? 'ownMining' : capTotal > 0 ? 'captured' : 'none';
  // 照合
  let issue: string | null = null;
  if (minedNow > 0) issue = 'このターンに採掘している（備蓄だけの形ではない）';
  else if (!(reserveBefore > 0)) issue = 'ターンの初めの備蓄が記録で 0（配分の池が空）';
  else if (captures.some((c) => c.amount === null)) issue = '奪った備蓄の量が記録にない出来事がある（24 周目より前の記録。量は照合できない）';
  else if (total + capTotal < reserveBefore * (1 - TOL)) issue = `ターンの初めの備蓄 ${reserveBefore.toExponential(3)} が、記録にある入り（採掘 ${total.toExponential(3)} + 奪った備蓄 ${capTotal.toExponential(3)}）を超える`;
  else if (capNowUnknown) issue = 'このターンに奪った備蓄の量が記録にない';
  else if (reserveEnd > (reserveBefore + capturedNow) * (1 + TOL)) issue = `採掘のないターンに備蓄が増えた（初め ${reserveBefore.toExponential(3)} + 奪った ${capturedNow.toExponential(3)} < 終わり ${reserveEnd.toExponential(3)}）`;
  const confirmed = issue === null;
  const yrs = (v: number) => (demandYr > 0 ? `年間需要の ${(v / demandYr).toFixed(1)} 年分` : `${v.toExponential(2)} マナ`);
  const name = (id: number) => h.polities[id]?.name ?? `国${id}`;
  const parts: string[] = [];
  if (total > 0) parts.push(`成立（${pol.founded} 年）からの自国の採掘 ${yrs(total)}（${turns} ターン、最後は ${lastYear} 年）`);
  for (const c of capPositive) parts.push(`${c.year} 年に${name(c.loser)}を滅ぼして奪った備蓄 ${c.amount === null ? '（量は記録にない）' : yrs(c.amount)}`);
  const lostText = lost ? `。${lost.year} 年に鉱床の州をすべて失った${lost.events.length ? `（${lost.events.join('・')}）` : ''}` : '';
  const text = minedNow > 0
    ? `このターンの初めの領土の鉱床で掘った魔石を配分に使い、ターンの中で鉱床の州を失った`
    : !confirmed
      ? `このターンは掘っていない。配分の出どころ（前のターンの終わりの備蓄 ${yrs(reserveBefore)}）を記録から確かめられない: ${issue}`
      : `このターンは掘っていない。配分の出どころは前のターンの終わりの備蓄 ${yrs(reserveBefore)}で、その入りは${parts.join('と')}${lostText}。備蓄を使い切るまで配分が続き、このターンの終わりの備蓄は ${yrs(reserveEnd)}${capturedNow > 0 ? `（このターンに奪った ${yrs(capturedNow)} を含む）` : ''}`;
  return { polity, year: s.year, deposits, minedNow, reserveBefore, reserveEnd, mined: { total, turns, lastYear }, lost, captures, capturedNow, demandYr, kind, confirmed, issue, text };
}
