// 次の作業 24 周目: 鉱床も採掘もない国の魔石の配分の出どころ（監査 C19 の形）を、記録から辿る。
//
// 魔石の配分（crystalStep）はターンの初めの領土で、「ターンの初めの備蓄 + そのターンの採掘」の池から行う。
// 鉱床を失った国は、それまでに貯めた備蓄（自国の採掘）と、滅ぼした国・服属した国（服属は版 31 から）から移った備蓄（HistEvent.capturedReserve）を使い切るまで配分を続ける。
// 版 31（次の作業 49 周目）から、国の外から買った魔石（Snapshot.crystalDeals）も配分に使う。買うのは不足の分までなので、そのターンのうちに使い切り、備蓄には残らない。
// 備蓄に入る道は採掘と奪取の 2 つだけ（国は備蓄 0 で成立する）で、売った分は備蓄から出るので、
//  ターンの初めの備蓄 = 前のターンの終わりの記録（Snapshot.crystalReserve）
//  ≤ 成立から前のターンまでの自国の採掘（Snapshot.crystalMined × ターン）+ 奪った備蓄（出来事の記録）
// が成り立ち、採掘のないターンの終わりの備蓄はターンの初めの備蓄 + そのターンに奪った分を超えない。この 2 つを記録で確かめたものだけを
// 「出どころを記録で確かめた」（confirmed）とする。奪った量の記録がない出来事（24 周目より前の記録）があれば照合できない。
// 歴史・乱数・判定には使わない（表示と監査のための読み取り）。
import { CRYSTAL_DEMAND, HISTORY_STEP, MIL_DEMAND, RESERVE_YEARS, WAR_MULT, type HistEvent, type History } from './history';

export interface ReserveCapture {
  year: number;
  /** 滅ぼした国・服属した国 */
  loser: number;
  /** 奪った備蓄 [マナ]（記録がない出来事は null） */
  amount: number | null;
  title: string;
  /** 戦わずに服属した国の備蓄（版 31 から）。false = 滅ぼして奪った */
  submitted: boolean;
}

/** このターンに国の外から届いた魔石 [マナ] と、売った国 */
function importsAt(s: History['snapshots'][number], polity: number): { amount: number; from: number[] } {
  const ds = (s.crystalDeals ?? []).filter((d) => d.to === polity);
  return { amount: ds.reduce((a, d) => a + d.sent - d.lost, 0), from: ds.map((d) => d.from) };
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
  /** このターンに国の外から届いた量 [マナ]（売買の記録） */
  importedNow: number;
  /** 年間需要（産業 + 軍事の平時）[マナ/年]（このターンの終わりの人口） */
  demandYr: number;
  /** 出どころの種類 */
  kind: 'ownMining' | 'captured' | 'mixed' | 'imported' | 'none';
  /** 出どころを記録で確かめた */
  confirmed: boolean;
  /** 確かめられなかった理由 */
  issue: string | null;
  /** 説明の文 */
  text: string;
}

const isCapture = (e: HistEvent, polity: number) =>
  !!e.outcome && e.outcome.winner === polity && (e.outcome.how === 'fall' || e.outcome.how === 'peaceAnnex' || (e.outcome.how === 'submit' && e.capturedReserve !== undefined));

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
    if (prevYear !== null && e.year <= prevYear) captures.push({ year: e.year, loser: e.outcome!.loser, amount, title: e.title, submitted: e.outcome!.how === 'submit' });
  }
  const capTotal = captures.reduce((a, c) => a + (c.amount ?? 0), 0);
  const capPositive = captures.filter((c) => c.amount === null || c.amount > 0);
  const bought = importsAt(s, polity);
  const kind: CrystalReserveOrigin['kind'] = !(reserveBefore > 0) && bought.amount > 0 ? 'imported' : total > 0 && capTotal > 0 ? 'mixed' : total > 0 ? 'ownMining' : capTotal > 0 ? 'captured' : 'none';
  // 照合
  let issue: string | null = null;
  if (minedNow > 0) issue = 'このターンに採掘している（備蓄だけの形ではない）';
  else if (!(reserveBefore > 0) && !(bought.amount > 0)) issue = 'ターンの初めの備蓄が記録で 0（配分の池が空）';
  else if (captures.some((c) => c.amount === null)) issue = '奪った備蓄の量が記録にない出来事がある（24 周目より前の記録。量は照合できない）';
  else if (total + capTotal < reserveBefore * (1 - TOL)) issue = `ターンの初めの備蓄 ${reserveBefore.toExponential(3)} が、記録にある入り（採掘 ${total.toExponential(3)} + 奪った備蓄 ${capTotal.toExponential(3)}）を超える`;
  else if (capNowUnknown) issue = 'このターンに奪った備蓄の量が記録にない';
  else if (reserveEnd > (reserveBefore + capturedNow) * (1 + TOL)) issue = `採掘のないターンに備蓄が増えた（初め ${reserveBefore.toExponential(3)} + 奪った ${capturedNow.toExponential(3)} < 終わり ${reserveEnd.toExponential(3)}）`;
  const confirmed = issue === null;
  const yrs = (v: number) => (demandYr > 0 ? `年間需要の ${(v / demandYr).toFixed(1)} 年分` : `${v.toExponential(2)} マナ`);
  const name = (id: number) => h.polities[id]?.name ?? `国${id}`;
  const parts: string[] = [];
  if (total > 0) parts.push(`成立（${pol.founded} 年）からの自国の採掘 ${yrs(total)}（${turns} ターン、最後は ${lastYear} 年）`);
  for (const c of capPositive) parts.push(`${c.year} 年に${name(c.loser)}${c.submitted ? 'が服属して移った' : 'を滅ぼして奪った'}備蓄 ${c.amount === null ? '（量は記録にない）' : yrs(c.amount)}`);
  const lostText = lost ? `。${lost.year} 年に鉱床の州をすべて失った${lost.events.length ? `（${lost.events.join('・')}）` : ''}` : '';
  const buy = bought.amount > 0 ? `${bought.from.map(name).join('・')}から届いた輸入 ${yrs(bought.amount)}` : '';
  const text = minedNow > 0
    ? `このターンの初めの領土の鉱床で掘った魔石を配分に使い、ターンの中で鉱床の州を失った`
    : !confirmed
      ? `このターンは掘っていない。配分の出どころ（前のターンの終わりの備蓄 ${yrs(reserveBefore)}）を記録から確かめられない: ${issue}`
      : !(reserveBefore > 0)
        ? `このターンは掘っておらず、ターンの初めの備蓄も 0。配分の出どころは、このターンに${buy}。輸入は不足の分までで、備蓄には残らない${capturedNow > 0 ? `（終わりの備蓄 ${yrs(reserveEnd)}は、このターンに、滅ぼした国・服属した国から移った分）` : ''}`
      : `このターンは掘っていない。配分の出どころは${buy ? `、このターンに${buy}と、` : ''}前のターンの終わりの備蓄 ${yrs(reserveBefore)}で、${buy ? '備蓄' : 'そ'}の入りは${parts.join('と')}${lostText}。備蓄を使い切るまで配分が続き、このターンの終わりの備蓄は ${yrs(reserveEnd)}${capturedNow > 0 ? `（このターンに、滅ぼした国・服属した国から移った ${yrs(capturedNow)} を含む）` : ''}`;
  return { polity, year: s.year, deposits, minedNow, reserveBefore, reserveEnd, mined: { total, turns, lastYear }, lost, captures, capturedNow, importedNow: bought.amount, demandYr, kind, confirmed, issue, text };
}

// 次の作業 25 周目: 魔石の採掘・配分の時期の形（24 周目 Codex P2「鉱床取得・建国直後の採掘開始時期の説明」）。
//
// 魔石の採掘と配分（crystalStep）はターンの初め・戦争と建国の前に、ターンの初めの領土で行う。記録（Snapshot）の領土はターンの終わり。
// そのため次の形は、記録の上で「鉱床があるのに採掘も配分も 0」「鉱床も配分もない」に見える。どれも記録から辿れるときだけ形を決める。
//  - foundedThisTurn: そのターンに成立した国（ターンの初めにはまだない）。成立のターンは採掘・配分の対象外で、成立時の鉱床は次のターンから採掘の対象になる
//  - acquiredThisTurn: ターンの初めの領土に鉱床がなく、そのターンの移転の記録（出来事の moves、無主の州の取り込みは h.expansions）で鉱床の州を得た。得た鉱床は次のターンから採掘の対象になる
//  - lostDeposits: かつて鉱床を持っていた（または備蓄を奪った）が、鉱床の州をすべて失い、備蓄も空になった（24 周目の備蓄だけの形を通り過ぎた後）
//  - reserveOnly: 鉱床がなく、貯めた・奪った備蓄で配分が続く（24 周目の crystalReserveOrigin の形）。足りない分を買ったターンも含む（備蓄と輸入の両方を文に書く）
//  - imported: 鉱床も初めの備蓄もなく、このターンに国の外から買った魔石で配分する（版 31、次の作業 49 周目）
//  - neverHad: 成立から一度も鉱床を持たず、奪った備蓄もない（今は輸入もない）
//  - noDemand: 鉱床がなく備蓄は残っているが、領内に住む人がいない（需要が人口に比例して 0 なので、配分も 0。次の作業 53 周目。戦争で州を失い、人の住めない州だけが残った国）
// 「次のターンから採掘の対象になる」は規則で（採掘能力は州の人口に比例するので、人口 0 の鉱床の州は対象でも掘れない）、次のターンの記録（採掘・配分の充足率）があればそれで確かめる。最後の年など次のターンの記録がなければ
// 確かめられないと書き、掘り始めたとは書かない。歴史・乱数・判定には使わない（表示と監査のための読み取り）。
export type CrystalTimingKind = 'foundedThisTurn' | 'acquiredThisTurn' | 'lostDeposits' | 'reserveOnly' | 'imported' | 'neverHad' | 'noDemand';

export interface CrystalTiming {
  polity: number;
  year: number;
  kind: CrystalTimingKind;
  /** 形を記録で確かめた */
  confirmed: boolean;
  /** 確かめられなかった理由 */
  issue: string | null;
  /** ターンの終わりの領土の鉱床の州 */
  depositsEnd: number[];
  /** ターンの初めの領土（前のターンの終わりの記録）の鉱床の州（成立のターンは空） */
  depositsStart: number[];
  /** このターンに得た鉱床の州と、その移転の出来事（年代記の番号・題）。無主の州の取り込み（出来事にしない移転 h.expansions）は event = -2・題は空。記録がない州は event = -1 */
  acquired: { p: number; event: number; title: string }[];
  /** 成立の出来事（foundedThisTurn のとき。年代記の番号・題） */
  founding: { event: number; title: string } | null;
  /** 次のターンの記録（採掘量 [マナ/年]・充足率）。最後の年・次のターンの記録がなければ null */
  next: { year: number; mined: number; use: number; milUse: number } | null;
  /** 次のターンに掘り始めたことを記録で確かめた（true）／記録では掘っていない（false）／次のターンの記録がない（null） */
  nextStarted: boolean | null;
  /** lostDeposits: 鉱床の州をすべて失った年・その出来事・最後に配分があった年 */
  lost: { year: number; events: string[]; lastAllocYear: number | null } | null;
  /** reserveOnly のときの出どころ（24 周目） */
  reserve: CrystalReserveOrigin | null;
  /** 説明の文（富の説明・国の特色に出す） */
  text: string;
}

/** 形の表示名（因果の語を含まない。計算値の段の見出しに使う） */
export const CRYSTAL_TIMING_LABEL: Record<CrystalTimingKind, string> = {
  foundedThisTurn: '成立のターン（成立時の鉱床は次のターンから採掘の対象）',
  acquiredThisTurn: '鉱床を得たターン（得た鉱床は次のターンから採掘の対象）',
  lostDeposits: '鉱床の州をすべて失い、備蓄も空',
  reserveOnly: '鉱床がなく、前のターンからの備蓄で配分（輸入と合わせて配るターンも含む）',
  imported: '鉱床も備蓄もなく、国の外から買った魔石で配分',
  neverHad: '成立以来、鉱床も、ほかの国から移った備蓄もない',
  noDemand: '領内に住む人がなく需要が 0（備蓄は残るが配分は 0）',
};

const pctOf = (v: number) => `${Math.round(v * 100)}%`;

export function crystalTiming(h: History, polity: number, year: number): CrystalTiming | null {
  const S = h.snapshots;
  const k = Math.max(0, Math.min(S.length - 1, Math.round((year - S[0].year) / HISTORY_STEP)));
  const s = S[k];
  if (s.capital[polity] === undefined || s.capital[polity] < 0) return null;
  const P = h.map.provinces;
  const pol = h.polities[polity];
  const isDep = (i: number) => P[i].resources.includes('manaCrystal');
  const depsAt = (j: number) => {
    const out: number[] = [];
    for (let i = 0; i < P.length; i++) if (S[j].owner[i] === polity && isDep(i)) out.push(i);
    return out;
  };
  const minedNow = s.crystalMined[polity] ?? 0;
  const use = s.crystalUse[polity] ?? 0;
  const milUse = s.crystalMilUse[polity] ?? 0;
  const reserveEnd = s.crystalReserve[polity] ?? 0;
  const prev = k > 0 ? S[k - 1] : null;
  const existedAtStart = !!prev && prev.capital[polity] !== undefined && prev.capital[polity] >= 0;
  const depositsEnd = depsAt(k);
  const depositsStart = existedAtStart ? depsAt(k - 1) : [];
  const nx = k + 1 < S.length ? S[k + 1] : null;
  const next = nx ? { year: nx.year, mined: nx.crystalMined[polity] ?? 0, use: nx.crystalUse[polity] ?? 0, milUse: nx.crystalMilUse[polity] ?? 0 } : null;
  const base = { polity, year: s.year, depositsEnd, depositsStart, acquired: [] as CrystalTiming['acquired'], founding: null as CrystalTiming['founding'], next, nextStarted: null as boolean | null, lost: null as CrystalTiming['lost'], reserve: null as CrystalReserveOrigin | null };
  // このターンの出来事で州 i を自国へ移した記録（最後のもの）
  const moveInto = (i: number) => {
    let hit = -1;
    h.events.forEach((e, idx) => {
      if (e.year === s.year && (e.moves ?? []).some((m) => m.p === i && m.to === polity && m.from !== polity)) hit = idx;
    });
    // 無主の州の取り込み（服属の段）は出来事にしないが、h.expansions に移転として残る（ループ 11 以降の記録。古い写しにはない）
    if (hit < 0 && (h.expansions ?? []).some((x) => x.year === s.year && x.p === i && x.to === polity)) hit = -2;
    return hit;
  };
  const acqText = (a: { event: number; title: string }[]) => {
    const t = [...new Set(a.filter((x) => x.event >= 0).map((x) => x.title))];
    const ex = a.filter((x) => x.event === -2).length;
    return [...t, ...(ex ? [`無主の州の取り込み ${ex} 州`] : [])].join('・');
  };
  const nextText = (deps: number[]) => {
    if (!deps.length) return { started: null as boolean | null, text: '' };
    if (!next) return { started: null, text: `。次のターンの記録はない（${s.year} 年が最後の記録）ので、掘り始めたことは記録で確かめられない` };
    if (next.mined > 0) return { started: true, text: `。記録では次のターン（${next.year} 年）に採掘が始まり（年 ${next.mined.toExponential(2)} マナ）、産業への配分は需要の ${pctOf(next.use)}、軍事は ${pctOf(next.milUse)}` };
    // 採掘能力は鉱床の州の人口に比例する（MINE_CAPACITY × 人口）。このターンの終わりと次のターンの終わりの記録で人口が 0 なら、掘る人がいない
    const empty = deps.every((i) => s.population[i] === 0 && nx!.population[i] === 0);
    // 備蓄が上限（平時の需要の RESERVE_YEARS 年分）以上なら、掘った分はすべて鉱床へ戻る（crystalStep）。次のターンの初めの備蓄（このターンの終わりの記録）から
    // そのターンの需要（多めに見て戦時の軍事）を配っても上限以上のときだけ、そう書く（次の作業 53 周目。戦争で人が減る前を見るため、人口は 2 つの記録の多い方）
    const people = (q: typeof s) => q.population.reduce((a, v, i) => a + (s.owner[i] === polity ? v : 0), 0);
    const pop = Math.max(people(s), people(nx!)), peace = (CRYSTAL_DEMAND + MIL_DEMAND) * pop;
    const full = !empty && pop > 0 && reserveEnd - (CRYSTAL_DEMAND + MIL_DEMAND * WAR_MULT) * pop * HISTORY_STEP >= RESERVE_YEARS * peace;
    return { started: false, text: empty
      ? `。記録では次のターン（${next.year} 年）も採掘は 0。鉱床の州の人口は ${s.year} 年・${next.year} 年の記録とも 0 で、採掘能力（州の人口に比例）が 0`
      : full ? `。記録では次のターン（${next.year} 年）も採掘は 0。ターンの初めの備蓄が年間需要の ${(reserveEnd / peace).toFixed(0)} 年分あり、需要を配っても上限（平時の需要の ${RESERVE_YEARS} 年分）を超えるので、掘らずに鉱床へ残す`
      : `。記録では次のターン（${next.year} 年）も採掘は 0（理由はこの文では区別していない）` };
  };

  if (!existedAtStart) {
    if (pol.founded !== s.year) return null;
    // 成立のターン: ターンの初めにはまだなく、採掘・配分の対象外
    let fIdx = -1;
    h.events.forEach((e, idx) => {
      if (e.year !== s.year) return;
      if ((['found', 'secession'].includes(e.kind) && e.polities[0] === polity) || (['civilwar', 'collapse'].includes(e.kind) && (e.split?.parties ?? []).includes(polity))) fIdx = idx;
    });
    let issue: string | null = null;
    if (fIdx < 0) issue = '成立の出来事の記録がない';
    else if (minedNow > 0 || use > 0 || milUse > 0) issue = '成立のターンに採掘・配分の記録がある（成立のターンは対象外のはず）';
    else if (reserveEnd > 0) issue = '成立のターンの終わりの備蓄が 0 でない';
    const nt = nextText(depositsEnd);
    const founding = fIdx >= 0 ? { event: fIdx, title: h.events[fIdx].title } : null;
    const acquired = depositsEnd.map((p) => { const ev = moveInto(p); return { p, event: ev, title: ev >= 0 ? h.events[ev].title : '' }; });
    const text = issue
      ? `成立のターン（${s.year} 年）の魔石の記録を確かめられない: ${issue}`
      : `${s.year} 年に成立した（${founding!.title}）。魔石の採掘と配分はターンの初め（建国・戦争の前）にその時の領土で行うので、成立のターンは採掘も配分もなく、備蓄 0 で始まる${depositsEnd.length ? `。成立時の領内の鉱床 ${depositsEnd.length} 州は次のターンから採掘の対象になる${nt.text}` : '。領内に魔石の鉱床はない'}`;
    return { ...base, kind: 'foundedThisTurn', confirmed: issue === null, issue, acquired, founding, nextStarted: nt.started, text };
  }

  if (minedNow > 0) return null; // 採掘している（ふつうの形）
  if (depositsEnd.length > 0) {
    if (depositsStart.length > 0) return null; // ターンの初めに鉱床があるのに掘っていない（枯渇・在庫 0 など。この関数の形ではない）
    // このターンに鉱床を得た
    const acquired = depositsEnd.map((p) => { const ev = moveInto(p); return { p, event: ev, title: ev >= 0 ? h.events[ev].title : '' }; });
    const reserveBefore = prev!.crystalReserve[polity] ?? 0;
    let issue: string | null = null;
    if (acquired.some((a) => a.event === -1)) issue = `鉱床の州 ${acquired.filter((a) => a.event === -1).map((a) => `#${a.p}`).join('・')} をこのターンに得た移転の記録がない${h.expansions ? '' : '（無主の州の取り込みの記録 expansions のない古い写し）'}`;
    else if (!(reserveBefore > 0) && !(importsAt(s, polity).amount > 0) && (use > 0 || milUse > 0)) issue = 'ターンの初めの備蓄が 0 で採掘も輸入もないのに配分がある';
    // 配分の出どころ: ターンの初めの備蓄と、このターンに届いた輸入の両方を見る（次の作業 50 周目。49 周目の P2-2）
    const bought = importsAt(s, polity), fills = `（産業 ${pctOf(use)}・軍事 ${pctOf(milUse)}）`;
    const buy = bought.amount > 0 ? `${[...new Set(bought.from)].map((o) => h.polities[o]?.name ?? `国${o}`).join('・')}からこのターンに届いた輸入` : '';
    const source = reserveBefore > 0 && buy ? `配分はターンの初めの備蓄と、${buy}から${fills}`
      : reserveBefore > 0 ? `配分はターンの初めの備蓄から${fills}`
      : buy ? `ターンの初めの備蓄も 0 で、配分は${buy}から${fills}`
      : 'ターンの初めの備蓄も 0 で、輸入もなく、配分はない';
    const nt = nextText(depositsEnd);
    const text = issue
      ? `このターンに得た鉱床の時期を記録から確かめられない: ${issue}`
      : `ターンの初め（前のターンの終わりの記録）の領内に鉱床はなく、鉱床 ${depositsEnd.length} 州は ${s.year} 年の移転の記録（${acqText(acquired)}）で得た。魔石の採掘と配分はターンの初め（戦争の前）にその時の領土で行うので、このターンは掘っておらず、${source}。得た鉱床は次のターンから採掘の対象になる${nt.text}`;
    return { ...base, kind: 'acquiredThisTurn', confirmed: issue === null, issue, acquired, nextStarted: nt.started, text };
  }

  // 鉱床がない
  if (use > 0 || milUse > 0) {
    const og = crystalReserveOrigin(h, polity, year);
    if (!og) return null;
    return { ...base, kind: og.kind === 'imported' ? 'imported' : 'reserveOnly', confirmed: og.confirmed, issue: og.issue, reserve: og, text: og.text };
  }
  let lastDepK = -1, lastAllocYear: number | null = null, minedTotal = 0;
  for (let j = 0; j < k; j++) {
    if (S[j].year < pol.founded) continue;
    if (depsAt(j).length) lastDepK = j;
    if ((S[j].crystalUse[polity] ?? 0) > 0 || (S[j].crystalMilUse[polity] ?? 0) > 0) lastAllocYear = S[j].year;
    minedTotal += (S[j].crystalMined[polity] ?? 0) * HISTORY_STEP;
  }
  const captured = h.events.filter((e) => isCapture(e, polity) && e.year >= pol.founded && e.year <= s.year);
  const capturedPos = captured.some((e) => typeof e.capturedReserve !== 'number' || e.capturedReserve > 0);
  // 過去の輸入（版 31）: 記録のあるターンの数と最後の年
  let buys = 0, lastBuy = 0;
  for (let j = 0; j < k; j++) if (S[j].year >= pol.founded && importsAt(S[j], polity).amount > 0) { buys++; lastBuy = S[j].year; }
  const buyText = buys ? `輸入は ${buys} ターンの記録があり、最後は ${lastBuy} 年。このターンに輸入の記録はない` : '輸入の記録もない';
  const reserveBefore = prev!.crystalReserve[polity] ?? 0;
  if (lastDepK < 0 && minedTotal === 0 && !capturedPos) {
    const issue = reserveBefore > 0 ? 'ターンの初めの備蓄が 0 でない' : null;
    const text = issue
      ? `魔石の記録を確かめられない: ${issue}`
      : `成立（${pol.founded} 年）から ${s.year} 年まで、記録のどのターンにも領内に魔石の鉱床がなく、滅ぼした国・服属した国から移った備蓄もない。${buyText}ので、${buys ? 'このターンの' : '成立以来、'}配分はない`;
    return { ...base, kind: 'neverHad', confirmed: issue === null, issue, text };
  }
  // 需要は人口に比例する。ターンの初めの領土にも今の領土にも住む人がいなければ、備蓄が残っていても配分は 0（次の作業 53 周目）
  if (reserveBefore > 0 && s.population.every((v, i) => v === 0 || (prev!.owner[i] !== polity && s.owner[i] !== polity))) {
    return { ...base, kind: 'noDemand', confirmed: true, issue: null, text: `${s.year} 年の記録で領内に住む人がいないので、魔石の需要が 0 で、配分もない。前のターンの終わりの備蓄（${reserveBefore.toExponential(2)} マナ）は使われずに残る` };
  }
  let lost: CrystalTiming['lost'] = null;
  if (lastDepK >= 0 && lastDepK + 1 <= k) {
    const ly = S[lastDepK + 1].year;
    const events = h.events.filter((e) => e.year === ly && (e.moves ?? []).some((m) => m.from === polity && m.to !== polity && isDep(m.p))).map((e) => e.title);
    lost = { year: ly, events, lastAllocYear };
  } else lost = { year: s.year, events: [], lastAllocYear };
  let issue: string | null = null;
  if (reserveBefore > 0) issue = 'ターンの初めの備蓄が残っているのに配分が 0';
  else if (lastDepK >= 0 && !lost.events.length) issue = `${lost.year} 年に鉱床の州を失った移転の記録がない`;
  const lostEndReserve = lastDepK >= 0 ? S[lastDepK + 1].crystalReserve[polity] ?? 0 : null;
  const text = issue
    ? `魔石の記録を確かめられない: ${issue}`
    : `${lastDepK >= 0 ? `${lost.year} 年に鉱床の州をすべて失った（${lost.events.join('・')}。その年の終わりの備蓄は ${lostEndReserve! > 0 ? `${lostEndReserve!.toExponential(2)} マナ` : '0'}）` : '鉱床を持ったことはなく、ほかの国から移った備蓄で配分した'}。${lastAllocYear !== null ? `記録で最後に配分があったのは ${lastAllocYear} 年で、` : ''}今は鉱床も備蓄もなく、魔石の配分は 0（${buyText}）`;
  return { ...base, kind: 'lostDeposits', confirmed: issue === null, issue, lost, text };
}
