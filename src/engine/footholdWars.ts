// 海を越えた戦争の「植民・足場の段」（次の作業 18 周目。表示専用: 歴史の計算・乱数・保存の形・出来事の連鎖には触れない）
//
// 17 周目の判断（足場のない渡海の征服は入れない。植民地を経由した海を越えた戦争・移転は既に起きている）の続き。
// 戦争の出来事の連鎖（chain）は歴史の計算の中で作られ、主張／根拠の検査（claimAudit）・定型文（claimTemplates）・AI の文脈に出る。
// そこへ段を足すと保存された出来事の文が変わり定型文の再生成も要るので、連鎖は変えず、既存の記録だけから表示側で段を組み立てる。
//
// 18 周目の測定（6 シード）では、攻撃側が自国の植民地を足場に海の向こうを攻めた戦争は 0 件で、海を越えた戦争・移転は次の 3 つの形だった:
//   (A) 首都のまとまりでの戦争の講和・併合で、負けた国の海の向こうの植民地が一緒に移る
//   (B) 攻撃側の近くにある植民地（争う州）を攻め、併合で植民した国の海の向こうの本国の州が移る
//   (C) (B) で得た海の向こうの州を足場に、そのまとまりで戦争をする（首都と争う州が別のまとまり）
// 対象: 争う州が攻撃側の首都と別のまとまり（C）か、勝った国に移った州のうち勝った国の首都と別のまとまりの州がある（A・B）戦争。
// 段（どれも記録で辿れるものだけ。辿れないものは段を足さず数える）:
//   - 植民の記録: 争う州・海を越えて移った州の植民の記録（OceanRoute.colonies。植民の年 ≤ 開戦の年のものだけ: 未来の記録は引かない）。
//     往路・復路の日数は植民の記録の帆走の日数（版 27 以降。港の海岸セル → 植民先の海岸セル → 港 の同じ組）。
//     植民した国が当事国と一致するときだけ段にする（争う州: 攻撃側か防衛側、移った州: 負けた国）。一致しないものは数だけ
//   - 足場（C）: 開戦の時点（直前の記録 + 同じ年にそれより前の出来事・服属で得た州）で攻撃側が争う州のまとまりに持つ州と、その来歴
//     （攻撃側の植民の記録 → なければそれより前の出来事で攻撃側に移った記録）。どちらもなければ「来歴を記録で辿れない」
//   - 統治距離（C）: 戦争の記録の兵力比の入力（攻撃側の首都から争う州までの統治距離・実効の到達範囲）。歴史の判定に使った値そのもの（再計算しない）。
//     統治の経路が届かず到達範囲の 2 倍を当てた場合（モデルの規則）はその旨を書く
// 足場の州から争う州までの距離は記録にも既存の計算にもないので出さない（表示専用の別計算を作らない）。動機は連鎖の動機の段のとおりで、この段は動機を足さない。
import { HISTORY_STEP, snapshotAt, type History } from './history';
import { linkOpenAt } from './provinces';

/** 兵力比の入力の計算値の名前（history.ts の戦争の記録と同じ文字列） */
export const ATK_DIST_LABEL = '兵力比の入力: 攻撃側の首都から争う州までの統治距離';
export const ATK_REACH_LABEL = '兵力比の入力: 攻撃側の実効の到達範囲（勢い込み）';

/** 植民の記録 1 件（航路の発見の年・発見した国つき） */
export interface ColonyRef {
  route: number;
  discovered: number;
  discoverer: number;
  /** 港の州 → 植民先の州、植民の年・植民した国 */
  port: number;
  province: number;
  year: number;
  polity: number;
  /** 植民の記録の往路・復路の日数（版 26 以前の記録にはない） */
  outDays?: number;
  backDays?: number;
}

/** 足場の州を攻撃側に移した、それより前の出来事 */
export interface FootholdGain { event: number; year: number; provinces: number[] }

export interface SeaWar {
  /** 出来事の番号 */
  event: number;
  year: number;
  attacker: number;
  defender: number;
  winner: number;
  loser: number;
  /** 争う州 */
  province: number;
  /** 開戦の時点（直前の記録）の攻撃側・勝った国の首都 */
  attackerCapital: number;
  winnerCapital: number;
  /** 争う州が攻撃側の首都と別のまとまり（C） */
  crossTarget: boolean;
  /** 勝った国に移った州のうち、勝った国の首都と別のまとまりの州（A・B） */
  crossMoves: number[];
  /** 争う州の植民の記録（開戦の年まで・最も新しいもの）と、植民した国が当事国か */
  targetColony: (ColonyRef & { role: 'attacker' | 'defender' | 'other' }) | null;
  /** 海を越えて移った州（争う州を除く）の植民の記録のうち、植民した国 = 負けた国のもの / 植民の記録はあるが一致しない州の数 */
  movedColonies: ColonyRef[];
  movedUnmatched: number;
  /** 足場（C だけ） */
  foothold: {
    provinces: number[];
    /** そのうち争う州にその年に使える隣接で接する州 */
    adjacent: number[];
    /** 攻撃側自身の植民の記録（あれば） */
    colony: ColonyRef | null;
    /** 植民の記録がないとき: 足場の州を攻撃側に移した、それより前の出来事（古い順、最大 3 件） */
    gains: FootholdGain[];
  } | null;
  /** 戦争の記録の兵力比の入力（C だけ。なければ undefined） */
  atkDist?: number;
  atkReach?: number;
  /** 統治の経路が届かず、到達範囲の 2 倍を当てた（atkDist = 2 × atkReach） */
  distFallback: boolean;
}

const cache = new WeakMap<History, Map<number, SeaWar | null>>();

/** 出来事 idx が海を越えた戦争（A・B・C）なら、その植民・足場の記録。それ以外は null */
export function seaWar(h: History, idx: number): SeaWar | null {
  let m = cache.get(h);
  if (!m) { m = new Map(); cache.set(h, m); }
  if (m.has(idx)) return m.get(idx)!;
  const res = build(h, idx);
  m.set(idx, res);
  return res;
}

/** 州 p の植民の記録（植民の年 ≤ year のうち最も新しいもの） */
function colonyOf(h: History, p: number, year: number): ColonyRef | null {
  let best: ColonyRef | null = null;
  for (const r of h.oceanRoutes ?? []) for (const c of r.colonies) {
    if (c.province !== p || c.year > year) continue;
    if (best && c.year <= best.year) continue;
    best = {
      route: r.id, discovered: r.year, discoverer: r.polity, port: r.from, province: c.province, year: c.year, polity: c.polity,
      ...(c.outDays !== undefined ? { outDays: c.outDays } : {}), ...(c.backDays !== undefined ? { backDays: c.backDays } : {}),
    };
  }
  return best;
}

function build(h: History, idx: number): SeaWar | null {
  const e = h.events[idx];
  const lg = h.landGroup;
  if (!e || e.kind !== 'war' || !e.roles || !lg) return null;
  const a = e.roles.attacker, b = e.roles.defender, t = e.roles.province;
  const winner = e.outcome?.winner ?? (e.success ? a : b);
  const loser = winner === a ? b : a;
  const P = h.map.provinces;
  const n = P.length;
  const prev = snapshotAt(h, e.year - HISTORY_STEP);
  const capOf = (o: number) => (o >= 0 && o < prev.capital.length ? prev.capital[o] : -1);
  const attackerCapital = capOf(a), winnerCapital = capOf(winner);
  if (attackerCapital < 0) return null;
  const crossTarget = lg[attackerCapital] !== lg[t];
  const crossMoves = winnerCapital < 0 ? [] : [...new Set((e.moves ?? []).filter((mv) => mv.to === winner && lg[mv.p] !== lg[winnerCapital]).map((mv) => mv.p))].sort((x, y) => x - y);
  if (!crossTarget && !crossMoves.length) return null;

  // 植民の記録（開戦の年まで）
  const tc = colonyOf(h, t, e.year);
  const targetColony = tc ? { ...tc, role: tc.polity === a ? 'attacker' as const : tc.polity === b ? 'defender' as const : 'other' as const } : null;
  const movedColonies: ColonyRef[] = [];
  let movedUnmatched = 0;
  for (const p of crossMoves) {
    if (p === t) continue;
    const c = colonyOf(h, p, e.year);
    if (!c) continue;
    if (c.polity === loser) movedColonies.push(c);
    else movedUnmatched++;
  }

  // 足場（C）: 開戦の時点の攻撃側の州（直前の記録 + 同じ年にそれより前の出来事・服属の移転）
  let foothold: SeaWar['foothold'] = null;
  if (crossTarget) {
    const own = new Set<number>();
    for (let j = 0; j < n; j++) if (prev.owner[j] === a) own.add(j);
    const moves: { p: number; to: number; seq: number }[] = [];
    for (let k = 0; k < idx; k++) if (h.events[k].year === e.year) for (const mv of h.events[k].moves ?? []) moves.push(mv);
    for (const x of h.expansions ?? []) if (x.year === e.year) moves.push(x);
    const mySeq = Math.min(Infinity, ...(e.moves ?? []).map((mv) => mv.seq));
    moves.sort((x, y) => x.seq - y.seq);
    for (const mv of moves) {
      if (mv.seq >= mySeq) continue;
      if (mv.to === a) own.add(mv.p);
      else own.delete(mv.p);
    }
    const provinces = [...own].filter((j) => lg[j] === lg[t]).sort((x, y) => x - y);
    const adjacent = provinces.filter((j) => P[j].links.some((l) => l.to === t && ((h.engineVersion ?? 0) < 28 || linkOpenAt(l, e.year))));
    // 攻撃側自身の植民の記録（争う州のまとまり・開戦の年まで）: 接する足場の州 → 足場の州 → 古い順
    let colony: ColonyRef | null = null;
    const rank = (p: number) => (adjacent.includes(p) ? 0 : own.has(p) ? 1 : 2);
    for (const r of h.oceanRoutes ?? []) for (const c of r.colonies) {
      if (c.polity !== a || c.year > e.year || lg[c.province] !== lg[t]) continue;
      const cand = colonyOf(h, c.province, c.year)!;
      if (!colony || rank(cand.province) < rank(colony.province) || (rank(cand.province) === rank(colony.province) && cand.year < colony.year)) colony = cand;
    }
    // 植民の記録がなければ: 足場の州を攻撃側に移した、それより前の出来事（古い順）
    const gains: FootholdGain[] = [];
    if (!colony) {
      const want = new Set(provinces);
      for (let k = 0; k < idx && gains.length < 3; k++) {
        const ps = [...new Set((h.events[k].moves ?? []).filter((mv) => mv.to === a && want.has(mv.p)).map((mv) => mv.p))];
        if (ps.length) gains.push({ event: k, year: h.events[k].year, provinces: ps.sort((x, y) => x - y) });
      }
    }
    foothold = { provinces, adjacent, colony, gains };
  }
  const atkDist = crossTarget ? e.facts?.find((f) => f.label === ATK_DIST_LABEL)?.value : undefined;
  const atkReach = crossTarget ? e.facts?.find((f) => f.label === ATK_REACH_LABEL)?.value : undefined;
  return {
    event: idx, year: e.year, attacker: a, defender: b, winner, loser, province: t, attackerCapital, winnerCapital,
    crossTarget, crossMoves, targetColony, movedColonies, movedUnmatched, foothold,
    ...(atkDist !== undefined ? { atkDist } : {}), ...(atkReach !== undefined ? { atkReach } : {}),
    distFallback: atkDist !== undefined && atkReach !== undefined && atkDist === atkReach * 2,
  };
}

/** 全部の海を越えた戦争 */
export function seaWars(h: History): SeaWar[] {
  const out: SeaWar[] = [];
  h.events.forEach((e, k) => {
    if (e.kind !== 'war') return;
    const f = seaWar(h, k);
    if (f) out.push(f);
  });
  return out;
}

const fx = (v: number, d = 1) => v.toFixed(d);
const LIST_MAX = 4;

export interface SeaWarNames { province: (p: number) => string; polity: (id: number) => string; event: (k: number) => string }

const daysText = (c: ColonyRef) => (c.outDays !== undefined && c.backDays !== undefined ? `植民の記録の往路 ${fx(c.outDays)} 日・復路 ${fx(c.backDays)} 日` : '往復の組の日数の記録なし（版 26 以前）');
const colonyText = (c: ColonyRef, nm: SeaWarNames) =>
  `${c.year} 年に${nm.polity(c.polity)}が港の州${nm.province(c.port)}から植民（外洋の航路 #${c.route}、${c.discovered} 年に${nm.polity(c.discoverer)}が発見。${daysText(c)}）`;
const list = (ps: number[], nm: SeaWarNames) => `${ps.slice(0, LIST_MAX).map(nm.province).join('・')}${ps.length > LIST_MAX ? ` ほか ${ps.length - LIST_MAX} 州` : ''}`;

/**
 * 植民・足場の段の文（計算値・年・州・日数・比だけで辿れる形）。名前は呼ぶ側が渡す（州の名前は地名録、国・出来事の名前は記録）。
 * 記録で辿れない来歴は段を足さず、辿れないことと件数だけ書く
 */
export function seaWarLines(f: SeaWar, nm: SeaWarNames): string[] {
  const A = nm.polity(f.attacker), W = nm.polity(f.winner), L = nm.polity(f.loser);
  const lines: string[] = [];
  if (f.crossTarget) lines.push(`海を越えた戦争: ${A}の首都${nm.province(f.attackerCapital)}と争う州${nm.province(f.province)}は別の陸のまとまり（州の隣接は外洋をまたがない）`);
  if (f.crossMoves.length) lines.push(`海を越えた移転: ${W}に移った州のうち ${f.crossMoves.length} 州は${W}の首都${nm.province(f.winnerCapital)}と別の陸のまとまり（${list(f.crossMoves, nm)}）`);
  if (f.targetColony && f.targetColony.role !== 'other') {
    lines.push(`→ 争う州${nm.province(f.province)}は${f.targetColony.role === 'defender' ? '防衛側' : '攻撃側'}の植民地: ${colonyText(f.targetColony, nm)}`);
  }
  if (f.movedColonies.length) {
    lines.push(`→ 海を越えて移った州のうち ${f.movedColonies.length} 州は負けた${L}の植民地: ${f.movedColonies.slice(0, LIST_MAX).map((c) => `${nm.province(c.province)}（${colonyText(c, nm)}）`).join('、')}${f.movedColonies.length > LIST_MAX ? ` ほか ${f.movedColonies.length - LIST_MAX} 州` : ''}`);
  }
  // 照合できない植民の記録は段にせず、件数だけ断る（捏造しない・隠さない）
  if (f.targetColony && f.targetColony.role === 'other') lines.push(`（争う州の植民の記録の植民した国はこの戦争の当事国ではないので、植民の段を足さない）`);
  if (f.movedUnmatched > 0) lines.push(`（海を越えて移った州のうち ${f.movedUnmatched} 州は、植民の記録の植民した国が負けた${L}と違うので、植民の段を足さない）`);
  const fh = f.foothold;
  if (fh) {
    lines.push(`→ 足場: 開戦の時点で${A}が争う州のまとまりに持つ州 ${fh.provinces.length} 州、うち争う州に接する州: ${fh.adjacent.length ? list(fh.adjacent, nm) : 'なし（その年に使える隣接で接する州はない）'}`);
    if (fh.colony) lines.push(`→ 足場の来歴: ${nm.province(fh.colony.province)}は${A}の植民地: ${colonyText(fh.colony, nm)}`);
    else if (fh.gains.length) lines.push(`→ 足場の来歴: ${fh.gains.map((g) => `${g.year} 年の「${nm.event(g.event)}」で${A}に移った州（${list(g.provinces, nm)}）`).join('、')}（${A}がこのまとまりへ植民した記録はない）`);
    else lines.push(`→ 足場の来歴: ${A}がこのまとまりへ植民した記録も、それより前に足場の州が${A}に移った記録もない（来歴を記録で辿れない）`);
  }
  if (f.crossTarget && f.atkDist !== undefined && f.atkReach !== undefined) {
    lines.push(f.distFallback
      ? `→ 統治距離: 首都から争う州まで自国の州を経る統治の経路がなく、兵力比の入力には実効の到達範囲 ${fx(f.atkReach)} 日の 2 倍 ${fx(f.atkDist)} 日を当てた（モデルの規則）`
      : `→ 統治距離: 兵力比の入力の、首都から争う州までの統治距離 ${fx(f.atkDist)} 日 = 実効の到達範囲 ${fx(f.atkReach)} 日の ${fx(f.atkDist / f.atkReach, 2)} 倍（外洋の区間は自国の州へ渡る航路だけを経る。どの航路を経たかは記録していない）`);
  }
  return lines;
}

/** 段の断り（表示の見出しに添える） */
export const SEA_WAR_NOTE = '表示側で記録（植民の記録・開戦の時点の領土・それより前の出来事の移転・兵力比の入力）から組み立てた段。開戦の判定の段ではなく、動機は足さない。足場の州から争う州までの距離は計算していないので出さない';
