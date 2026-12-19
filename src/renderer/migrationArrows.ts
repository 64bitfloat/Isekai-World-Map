// 言語の移動・人類の移動の矢印（次の作業 16 周目。表示専用: 歴史の計算・乱数・保存の形には触れない）
//
// 既存の記録だけを読んで矢印にする。新しい移動のモデル・補間による捏造はしない。
//
// 言語の矢印（州の民族 = 言語の、10 年ごとの記録 Snapshot.culture の変化から）:
//   記録 k−1 → k の間に州 i の民族が c0 → c1 に変わったものを、同じ記録から由来を辿れる順に分類する。
//   history.ts で州の民族が書き換わるのは次の 5 か所だけで、どれも記録で照合できる:
//     1. 植民（voyageStep）: 民族のない植民先に港の州の民族を入れる → OceanRoute.colonies（年・州）と港の州 r.from の民族で照合
//     2. 分化（国家形成）: 建国の州で元の民族から新しい民族が分かれ、隣の同じ民族の州も移る → 出来事 kind = 'culture'（about.culture / fromCulture・州）
//     3. 語族の祖（国家形成・農耕の起源）: 民族のない州に新しい語族が生まれる → Culture.parent = −1・founded・origin（由来の記録がない「祖」。矢印は引かない）
//     4. 農耕の伝播: 隣の州（州の隣接と、それより前の年に記録した外洋の航路）から農耕と民族が移る → agricultureYear（その州の農耕の始まり = この記録の年）
//        次の作業 19 周目から、歴史の計算が伝播の元の州を History.farmingOrigins に記録しているので、その州から引く（候補選びをしない。
//        記録した民族 = この記録の民族のときだけ。そのターンの中で後から分化・同化に上書きされた変化は、ほかの分類に回す）。
//        記録がない歴史（古い歴史・記録を欠いた写し）では従来どおり: 条件を満たす隣の州（農耕がそれまでに始まっていて、前後の記録で同じ民族）のうち、
//          農耕の始まりが最も早い州（同じなら番号の小さい州）から引き、候補の数を残す
//     5. 同化: 支配国の言葉（首都の州の民族）が、陸で接する同じ言葉の州から広まる → 前後の記録の持ち主・首都・隣の州の民族で照合
//        ※ どの隣の州からかは記録していない。候補のうち同じ国の州 → 人口の多い州 → 番号の小さい州の順で 1 つ選び、候補の数を残す
//          （19 周目でも記録しない: モデルは「陸で接する州に支配者の言葉を話す州がある」という条件だけで、起点の州を選んでいない。
//            記録しても起点は決まらず、起点を決めるならモデルの変更になる）
//   どれにも当たらない変化（記録で由来を辿れない）は矢印を引かず「由来不明」として数だけ返す（推奨案: 矢印を捏造しない・件数は隠さない）。
//
// 人類の矢印（外洋の航路の記録 History.oceanRoutes から）:
//   history.ts の人口は州ごとに収容力へ向かって増減するだけで、州の間で人口を動かす計算はない（陸の移住・難民・遊牧民の移動は計算していない）。
//   人の移動として記録にあるのは外洋の航路の「発見」（船団の到達）と「植民」（植民者が農耕を持ち込む: history.ts の植民の連鎖のモデルの仮定）だけなので、
//   その 2 つだけを描く（港の州 → 到着・植民先の州。線は弧で、実際の帆走の経路は国家表示で国を選ぶと帆走経路として描く）。
import { HISTORY_STEP, type FaithOriginRecord, type FarmingOriginRecord, type History, type Snapshot } from '../engine/history';
import { linkOpenAt, type ProvinceLink } from '../engine/provinces';

/** 表示の係数（仮置き。docs/fix-report.md 16 周目の窓・間引きの項） */
export const MOVE_ARROWS = {
  /** 言語の矢印を出す表示年の前の年数（この年数の記録の変化を出す。表示年の記録を含む） */
  langWindow: 50,
  /** 人類の矢印を出す表示年の前の年数（航路の発見・植民は数が少ないので言語より長く出す） */
  peopleWindow: 100,
  /** 言語の矢印の上限（新しい変化から。超えた分は数だけ） */
  maxLang: 300,
  /** 人類の矢印の上限（新しい記録から） */
  maxPeople: 60,
  /** 窓の一番古い矢印の不透明度（表示年の記録 = 1 から直線で下げる） */
  minAlpha: 0.35,
};

/** 矢印の上を流れる粒子（表示の係数、仮置き）: 起点 → 終点を periodMs で 1 周。描画の間隔はマナの粒子と同じ 30 fps */
export const MOVE_ANIM = { periodMs: 1600, frameMs: 33 };

export type LangMoveKind = 'farming' | 'assimilation' | 'split' | 'colony';
export type PeopleMoveKind = 'discover' | 'colony';

/** 言語の矢印 1 本 */
export interface LangArrow {
  layer: 'language';
  kind: LangMoveKind;
  /** 変化を見つけた記録の年 */
  year: number;
  /** 由来の州（分化は元の民族の故地 = Culture.origin）→ 変わった州 */
  from: number;
  to: number;
  /** 新しい民族 / 変わる前の民族（−1 = 民族の記録がない = 狩猟採集民） */
  culture: number;
  fromCulture: number;
  /** 由来の州の候補の数（農耕の伝播・同化だけ。記録にない「どの隣か」を選んだことを示す。起点の記録どおりに引いた矢印にはない） */
  candidates?: number;
  /** 起点の記録（History.farmingOrigins）どおりに引いた（農耕の伝播だけ。19 周目） */
  recorded?: boolean;
  /** 植民の航路の番号 */
  route?: number;
}

/** 人類の矢印 1 本 */
export interface PeopleArrow {
  layer: 'people';
  kind: PeopleMoveKind;
  year: number;
  /** 港の州 → 到着（植民先）の州 */
  from: number;
  to: number;
  route: number;
  /** 発見した国 / 植民した国 */
  polity: number;
}

/** 由来を辿れない変化（矢印は引かない） */
export interface UnknownChange { year: number; province: number; culture: number; fromCulture: number }
/** 語族の祖が現れた州（由来の記録がない祖。矢印は引かず印だけ） */
export interface RootMark { year: number; province: number; culture: number }

/** 記録 1 つ分（k−1 → k）の分類 */
export interface StepMoves {
  year: number;
  arrows: LangArrow[];
  /** 分化で一緒に新しい民族に移った隣の州（建国の州の矢印に含める。別に矢印は引かない） */
  splitMembers: number;
  /** 民族のなかった州に、その州で語族の祖が生まれた変化（矢印なし） */
  rootChanges: number;
  roots: RootMark[];
  unknown: UnknownChange[];
}

/** 州 i の分類の前後の記録の民族（Int16Array の外は −1） */
const cul = (s: Snapshot, i: number) => (i >= 0 && i < s.culture.length ? s.culture[i] : -1);

/** 州 a と b が記録の年 year の農耕の伝播の時点でつながっているか: 州の隣接（陸・近海）か、それより前の年に記録した外洋の航路 */
function oceanNeighbors(h: History, year: number): Map<number, Set<number>> {
  const m = new Map<number, Set<number>>();
  const add = (a: number, b: number) => {
    if (!m.has(a)) m.set(a, new Set());
    m.get(a)!.add(b);
  };
  // history.ts の農耕の伝播は、その年の外洋の航路の判定（voyageStep）より前に行うので、同じ年に足された航路はまだ使えない
  for (const r of h.oceanRoutes ?? []) {
    if (r.year < year) { add(r.from, r.to); add(r.to, r.from); }
    for (const c of r.colonies) if (c.year < year) { add(r.from, c.province); add(c.province, r.from); }
  }
  return m;
}

/** 起点の記録のうち、年 year のもの（記録は年の順に足していくので二分探索）。記録がない歴史は null */
export function originsOfYear<T extends { year: number }>(recs: readonly T[] | undefined, year: number): T[] | null {
  if (!recs) return null;
  let lo = 0, hi = recs.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (recs[m].year < year) lo = m + 1;
    else hi = m;
  }
  const out: T[] = [];
  for (let k = lo; k < recs.length && recs[k].year === year; k++) out.push(recs[k]);
  return out;
}

/** 州 → その年の最後の起点の記録（同じターンで 2 度以上書き換わった州は、記録の値を決めた最後の 1 件）。記録がない歴史は null */
export function lastOrigins<T extends { year: number; province: number }>(recs: readonly T[] | undefined, year: number): Map<number, T> | null {
  const ys = originsOfYear(recs, year);
  if (!ys) return null;
  const m = new Map<number, T>();
  for (const r of ys) m.set(r.province, r);
  return m;
}

// キャッシュは記録の object ごと。起点の記録を落とした写し（{ ...h, farmingOrigins: undefined }）は同じ記録の object を共有するので、記録の有無で分ける
const stepCache = new WeakMap<Snapshot, StepMoves>();
const stepCacheLegacy = new WeakMap<Snapshot, StepMoves>();

/**
 * 記録 k（k ≥ 1）の言語の変化の分類。前後の記録・出来事・航路・農耕の始まりの年だけを読む（キャッシュは記録の object ごと）。
 * k = 0 は前の記録がないので変化を出さない（語族の祖の印だけ）
 */
export function stepMoves(h: History, k: number): StepMoves {
  const cur = h.snapshots[k];
  const cache = h.farmingOrigins ? stepCache : stepCacheLegacy;
  const hit = cache.get(cur);
  if (hit) return hit;
  const year = cur.year;
  const prevYear = k > 0 ? h.snapshots[k - 1].year : -Infinity;
  const out: StepMoves = { year, arrows: [], splitMembers: 0, rootChanges: 0, roots: [], unknown: [] };
  // 語族の祖（parent = −1）: 成立の年がこの記録の区間にあるもの
  for (const c of h.cultures) {
    if (c.parent < 0 && c.founded > prevYear && c.founded <= year) out.roots.push({ year: c.founded, province: c.origin, culture: c.id });
  }
  if (k === 0) { cache.set(cur, out); return out; }
  const prev = h.snapshots[k - 1];
  const P = h.map.provinces;
  const n = P.length;
  // この年の分化の出来事（新しい民族 → 出来事の州・元の民族）
  const splits = new Map<number, { province: number; parent: number }>();
  for (const e of h.events) {
    if (e.year === year && e.kind === 'culture' && e.about?.culture !== undefined && e.about.fromCulture !== undefined) {
      splits.set(e.about.culture, { province: e.province, parent: e.about.fromCulture });
    }
  }
  // この年の植民（植民先の州 → 航路）
  const colonies = new Map<number, { from: number; route: number }>();
  for (const r of h.oceanRoutes ?? []) for (const c of r.colonies) if (c.year === year) colonies.set(c.province, { from: r.from, route: r.id });
  const cradles = new Set(h.events.filter((e) => e.kind === 'agriculture').map((e) => e.province));
  const open = (l: ProvinceLink) => (h.engineVersion ?? 0) < 28 || linkOpenAt(l, year);
  let ocean: Map<number, Set<number>> | null = null;
  const agri = h.agricultureYear;
  // 農耕の起点の記録（19 周目）。記録がない歴史は null（従来の候補選び）
  const farmRec: Map<number, FarmingOriginRecord> | null = lastOrigins(h.farmingOrigins, year);
  for (let i = 0; i < n; i++) {
    const c0 = cul(prev, i), c1 = cul(cur, i);
    if (c0 === c1 || c1 < 0) continue;
    const base = { layer: 'language' as const, year, to: i, culture: c1, fromCulture: c0 };
    // 1. 植民: 民族のなかった植民先が、港の州の民族になった
    const col = colonies.get(i);
    if (col && c0 < 0 && (cul(prev, col.from) === c1 || cul(cur, col.from) === c1)) {
      out.arrows.push({ ...base, kind: 'colony', from: col.from, route: col.route });
      continue;
    }
    // 2. 分化: この年に元の民族から分かれた民族（出来事の州に 1 本。隣の州は数だけ）
    const sp = splits.get(c1);
    if (sp) {
      if (i === sp.province) {
        const origin = h.cultures[sp.parent]?.origin;
        if (origin !== undefined && origin >= 0) { out.arrows.push({ ...base, kind: 'split', from: origin }); continue; }
      } else if (P[sp.province]?.links.some((l) => l.to === i && open(l))) { out.splitMembers++; continue; }
    }
    // 3. 語族の祖: この州で生まれた祖の民族（矢印なし。印は上で数えた）
    const cu = h.cultures[c1];
    if (cu && cu.parent < 0 && cu.origin === i && cu.founded > prevYear && cu.founded <= year) { out.rootChanges++; continue; }
    // 4. 農耕の伝播: 起点の記録がある歴史は、この年の伝播の記録の元の州から（記録した民族 = この記録の民族のときだけ。起源・植民の記録は矢印にしない）
    if (farmRec) {
      const fr = farmRec.get(i);
      if (fr && fr.kind === 'spread' && fr.from >= 0 && fr.culture === c1) { out.arrows.push({ ...base, kind: 'farming', from: fr.from, recorded: true }); continue; }
    } else if (agri[i] === year && !cradles.has(i)) {
      // 記録がない歴史: この記録の年に農耕が始まった州（起源を除く）。隣の州のうち、それまでに農耕が始まっていて同じ民族の州
      ocean ??= oceanNeighbors(h, year);
      // 版 28 以降（近海の海路の時代絞り）: その年に使えた近海の海路だけを伝播の元の候補にする（history.ts と同じ linkOpenAt）
      const nb = [...P[i].links.filter((l) => open(l)).map((l) => l.to), ...(ocean.get(i) ?? [])];
      let best = -1, cands = 0;
      for (const j of new Set(nb)) {
        const a = agri[j];
        // 同じ年の伝播は、州の番号の順に処理する（番号の小さい州で先に始まった農耕は使える）。農耕の起源は年の初めから使える
        if (!(a < year || (a === year && (j < i || cradles.has(j))))) continue;
        if (cul(prev, j) !== c1 && cul(cur, j) !== c1) continue;
        cands++;
        if (best < 0 || agri[j] < agri[best] || (agri[j] === agri[best] && j < best)) best = j;
      }
      if (best >= 0) { out.arrows.push({ ...base, kind: 'farming', from: best, candidates: cands }); continue; }
    }
    // 5. 同化: 州の持ち主（前後の記録）の首都の民族が c1 で、陸で接する州に c1 を話す州がある
    {
      const owners = [...new Set([prev.owner[i], cur.owner[i]])].filter((o) => o >= 0);
      const ruled = owners.some((o) => [prev.capital[o], cur.capital[o]].some((cp) => cp !== undefined && cp >= 0 && (cul(prev, cp) === c1 || cul(cur, cp) === c1)));
      if (ruled) {
        let best = -1, cands = 0;
        const score = (j: number) => [owners.includes(cur.owner[j]) ? 1 : 0, cur.population[j] ?? 0] as const;
        for (const l of P[i].links) {
          if (l.kind === 'sea') continue;
          const j = l.to;
          if (cul(prev, j) !== c1 && cul(cur, j) !== c1) continue;
          cands++;
          if (best < 0) { best = j; continue; }
          const [so, sp2] = score(j), [bo, bp] = score(best);
          if (so > bo || (so === bo && (sp2 > bp || (sp2 === bp && j < best)))) best = j;
        }
        if (best >= 0) { out.arrows.push({ ...base, kind: 'assimilation', from: best, candidates: cands }); continue; }
      }
    }
    // 6. 由来不明: 矢印を引かない
    out.unknown.push({ year, province: i, culture: c1, fromCulture: c0 });
  }
  cache.set(cur, out);
  return out;
}

/** 表示年の記録の番号（snapshotAt と同じ丸め） */
export function snapshotIndex(h: History, year: number): number {
  return Math.max(0, Math.min(h.snapshots.length - 1, Math.round(year / HISTORY_STEP)));
}

/** 表示年の矢印（窓・上限を適用したもの）と数 */
export interface MovesAt {
  /** 表示年に当たる記録の年 */
  year: number;
  lang: LangArrow[];
  people: PeopleArrow[];
  roots: RootMark[];
  /** 窓の中の数（上限で省く前） */
  langTotal: number;
  peopleTotal: number;
  /** 窓の中の由来不明の変化の数・分化で一緒に移った隣の州の数 */
  unknown: number;
  splitMembers: number;
  /** 農耕の伝播の起点を記録した歴史か（19 周目。false = 古い歴史・記録を欠いた写しで、従来の候補選び） */
  farmingRecorded: boolean;
}

// 歴史は年送りで同じ object に記録を足していく（history.ts historyRun）。表示年の記録ができた時点で、その年までの記録・出来事・航路・起点の記録は
// もう変わらないので、表示年の記録の object ごとにキャッシュする（起点の記録の有無で分ける）
const atCache = new WeakMap<Snapshot, MovesAt>();
const atCacheLegacy = new WeakMap<Snapshot, MovesAt>();

/** 表示年 year の言語・人類の矢印。言語は表示年の記録から MOVE_ARROWS.langWindow 年前まで、人類は peopleWindow 年前まで（新しい順に上限まで） */
export function movesAt(h: History, year: number): MovesAt {
  const k = snapshotIndex(h, year);
  const y = h.snapshots[k].year;
  const cache = h.farmingOrigins ? atCache : atCacheLegacy;
  const hit = cache.get(h.snapshots[k]);
  if (hit) return hit;
  const lang: LangArrow[] = [];
  const roots: RootMark[] = [];
  let unknown = 0, splitMembers = 0;
  for (let j = k; j >= 0 && h.snapshots[j].year > y - MOVE_ARROWS.langWindow; j--) {
    const s = stepMoves(h, j);
    lang.push(...s.arrows);
    roots.push(...s.roots);
    unknown += s.unknown.length;
    splitMembers += s.splitMembers;
  }
  const people: PeopleArrow[] = [];
  const lo = y - MOVE_ARROWS.peopleWindow;
  for (const r of h.oceanRoutes ?? []) {
    if (r.year <= y && r.year > lo) people.push({ layer: 'people', kind: 'discover', year: r.year, from: r.from, to: r.to, route: r.id, polity: r.polity });
    for (const c of r.colonies) if (c.year <= y && c.year > lo) people.push({ layer: 'people', kind: 'colony', year: c.year, from: r.from, to: c.province, route: r.id, polity: c.polity });
  }
  // 新しい順（同年は航路の番号順・発見 → 植民）
  people.sort((a, b) => b.year - a.year || a.route - b.route || (a.kind === b.kind ? a.to - b.to : a.kind === 'discover' ? -1 : 1));
  const res: MovesAt = {
    year: y,
    lang: lang.slice(0, MOVE_ARROWS.maxLang),
    people: people.slice(0, MOVE_ARROWS.maxPeople),
    roots,
    langTotal: lang.length,
    peopleTotal: people.length,
    unknown,
    splitMembers,
    farmingRecorded: !!h.farmingOrigins,
  };
  cache.set(h.snapshots[k], res);
  return res;
}

// ============================================================================================================
// 宗教の伝播の矢印（次の作業 18 周目。表示専用: 歴史の計算・乱数・保存の形には触れない）
//
// 州の代表宗教の 10 年ごとの記録 Snapshot.religion の変化を、同じ記録から由来を辿れる順に分類する。
// history.ts で州の宗教（relOf）が書き換わるのは次の 4 か所だけ（「文化の同化と宗教」の区間。1 ターン = 1 記録の中でこの順に起きる）:
//   1. 宗教の成立（newReligion）: 成立の州（Religion.origin・founded・出来事 kind = 'religion'）が新しい宗教になる。
//      改革派（Religion.parent ≥ 0）は元の信仰の州そのもので生まれる（元の信仰の分布から別の州へ移る記録はない）→ どちらも矢印は引かず印だけ
//   2. 交易路の伝播: そのターンの初め（成立の後）の宗教 prevRel を、その年に使える近海・陸の隣接（nearLinks）で隣の州へ運ぶ
//      → 前の記録 + そのターンに成立した宗教の聖都 で prevRel を作り直し、隣の州のうち新しい宗教だった州を候補にする
//        （どの隣から伝わったかは記録にない。候補のうち境の障壁が低い州 → 人口の多い州 → 番号の小さい州の順で 1 つ選び、候補の数を残す）
//   3. 国教の影響: 州の持ち主の国の首都の州の宗教（国教）が、隣接によらず領内の州に広がる → 起点は首都の州（記録の持ち主・首都で照合）
//      植民地（外洋の航路の植民の記録で、植民した国 = 持ち主）に広がったものは「植民地に国教が広がった」と分ける。
//      植民者が信仰を運ぶ計算はない（植民の時に宗教は書き換えない）ので、港の州の宗教との一致は分類に使わない（件数だけ測る）
//   4. 国教化（国家の選択）: 首都の州だけが領内の多数派の信仰に変わる → 出来事 convert（variant stateFaith）で照合。
//      起点は「領内の多数派」で 1 つの州ではないので、矢印は引かず首都に印だけ
// 首都の改宗（出来事 convert・variant capitalConverts）は 2 の交易路の伝播で首都が変わったもの → 交易路の矢印にその旨を残す。
// 次の作業 19 周目から、歴史の計算が書き換えの 1 回ごとに種類と起点（交易路 = 伝播の元の州、国教 = 首都の州、成立・改革派・国教化 = 起点なし）を
// History.faithOrigins に記録しているので、記録の変化ごとに「その州のその年の最後の書き換え」の記録どおりに分類する（候補選びも「両方の条件」の曖昧さもない）。
// 記録がない歴史（古い歴史・記録を欠いた写し）では従来どおり、上の 2 → 3 の順で記録の条件から分類する:
// 2 と 3 の両方の条件を満たす変化は、どちらで変わったかが記録にないので交易路として引き、「両方の条件」を数える（凡例に出す）。
// どれにも当たらない変化（記録で由来を辿れない）は矢印を引かず「由来不明」として数だけ返す（16 周目と同じ: 捏造しない・隠さない）。
// 信徒の人数・宣教師の人数・改宗の速さの段階は計算していない（州単位の代表宗教が変わったことだけが記録）。

/** 宗教の矢印の表示の係数（仮置き。docs/fix-report.md 18 周目の窓・上限の項） */
export const FAITH_ARROWS = {
  /** 表示年の前の年数（この年数の記録の変化を出す。表示年の記録を含む） */
  window: 50,
  /** 矢印の上限（新しい変化から。超えた分は数だけ） */
  max: 300,
};

export type FaithMoveKind = 'trade' | 'state' | 'colony';
export type FaithMarkKind = 'founded' | 'reform' | 'adopt';

/** 宗教の矢印 1 本 */
export interface FaithArrow {
  layer: 'faith';
  kind: FaithMoveKind;
  /** 変化を見つけた記録の年 */
  year: number;
  /** 由来の州（交易路: 隣の州、国教・植民地: 首都の州）→ 変わった州 */
  from: number;
  to: number;
  /** 新しい宗教 / 変わる前の宗教（−1 = 祖霊・精霊信仰） */
  religion: number;
  fromReligion: number;
  /** 由来の州の候補の数（交易路だけ。記録にない「どの隣か」を選んだことを示す。起点の記録どおりに引いた矢印にはない） */
  candidates?: number;
  /** 国教の条件も満たしていた（交易路を優先した。どちらで変わったかは記録にない。起点の記録どおりに引いた矢印にはない） */
  alsoState?: boolean;
  /** 起点の記録（History.faithOrigins）どおりに引いた（19 周目） */
  recorded?: boolean;
  /** 首都の改宗の出来事（convert・capitalConverts）と照合できた */
  capitalConverts?: boolean;
  /** 国教・植民地: 持ち主の国 */
  polity?: number;
  /** 植民地: 植民の航路の番号 */
  route?: number;
}

/** 宗教の印（矢印なし）: 成立・改革派の成立・国教化 */
export interface FaithMark { kind: FaithMarkKind; year: number; province: number; religion: number; changed: boolean }
export interface UnknownFaithChange { year: number; province: number; religion: number; fromReligion: number }

/** 記録 1 つ分（k−1 → k）の宗教の変化の分類 */
export interface FaithStep {
  year: number;
  arrows: FaithArrow[];
  /** 成立・改革派・国教化の印（changed = その州の記録の宗教が変わった。成立の後に同じターンで上書きされた聖都は false） */
  marks: FaithMark[];
  unknown: UnknownFaithChange[];
  /** 記録の宗教が変わった州の数（矢印 + 印（changed）+ 由来不明 と一致する） */
  changes: number;
}

const rel = (s: Snapshot, i: number) => (s.religion && i >= 0 && i < s.religion.length ? s.religion[i] : -1);
const capOf = (s: Snapshot, o: number) => (o >= 0 && o < s.capital.length ? s.capital[o] : -1);

// 起点の記録の有無でキャッシュを分ける（記録を落とした写しは同じ記録の object を共有する）
const faithCache = new WeakMap<Snapshot, FaithStep>();
const faithCacheLegacy = new WeakMap<Snapshot, FaithStep>();

/**
 * 記録 k（k ≥ 1）の宗教の変化の分類。前後の記録・出来事・航路だけを読む（キャッシュは記録の object ごと）。
 * k = 0 は前の記録がないので変化を出さない（成立の印だけ）
 */
export function faithStep(h: History, k: number): FaithStep {
  const cur = h.snapshots[k];
  const cache = h.faithOrigins ? faithCache : faithCacheLegacy;
  const hit = cache.get(cur);
  if (hit) return hit;
  const year = cur.year;
  const prevYear = k > 0 ? h.snapshots[k - 1].year : -Infinity;
  const out: FaithStep = { year, arrows: [], marks: [], unknown: [], changes: 0 };
  const founded = h.religions.filter((r) => r.founded > prevYear && r.founded <= year);
  const markKind = (r: (typeof founded)[number]): FaithMarkKind => ((r.parent ?? -1) >= 0 ? 'reform' : 'founded');
  if (k === 0) {
    for (const r of founded) out.marks.push({ kind: markKind(r), year: r.founded, province: r.origin, religion: r.id, changed: false });
    cache.set(cur, out);
    return out;
  }
  // 宗教の起点の記録（19 周目）。記録がない歴史は null（従来の分類）
  const faithRec: Map<number, FaithOriginRecord> | null = lastOrigins(h.faithOrigins, year);
  const prev = h.snapshots[k - 1];
  const P = h.map.provinces;
  const n = P.length;
  // そのターンの交易路の伝播の元（前の記録 + そのターンに成立した宗教の聖都）
  const base = Int16Array.from({ length: n }, (_, i) => rel(prev, i));
  for (const r of founded) if (r.origin >= 0 && r.origin < n) base[r.origin] = r.id;
  // この年の国教化・首都の改宗の出来事（州 → 宗教）
  const adopt = new Map<number, number>(), capConv = new Map<number, number>();
  for (const e of h.events) {
    if (e.year !== year || e.kind !== 'convert' || e.about?.religion === undefined) continue;
    if (e.about.variant === 'stateFaith') adopt.set(e.province, e.about.religion);
    else if (e.about.variant === 'capitalConverts') capConv.set(e.province, e.about.religion);
  }
  // 植民の記録（州 → 植民した国・航路。この年までのもの: 未来の記録は引かない）
  const colonyOf = new Map<number, { polity: number; route: number }[]>();
  for (const r of h.oceanRoutes ?? []) for (const c of r.colonies) {
    if (c.year > year) continue;
    if (!colonyOf.has(c.province)) colonyOf.set(c.province, []);
    colonyOf.get(c.province)!.push({ polity: c.polity, route: r.id });
  }
  const open = (l: ProvinceLink) => (h.engineVersion ?? 0) < 28 || linkOpenAt(l, year);
  // 成立の印（聖都の記録の宗教が成立した宗教になっていれば changed）
  const foundedAt = new Map<number, number>();
  for (const r of founded) {
    const changed = rel(cur, r.origin) === r.id && rel(prev, r.origin) !== r.id;
    out.marks.push({ kind: markKind(r), year: r.founded, province: r.origin, religion: r.id, changed });
    if (changed) foundedAt.set(r.origin, r.id);
  }
  for (let i = 0; i < n; i++) {
    const r0 = rel(prev, i), r1 = rel(cur, i);
    if (r0 === r1) continue;
    out.changes++;
    // 1. 成立（印は上で数えた）
    if (foundedAt.get(i) === r1) continue;
    if (r1 < 0) { out.unknown.push({ year, province: i, religion: r1, fromReligion: r0 }); continue; }
    // 起点の記録がある歴史（19 周目）: その州のその年の最後の書き換えの記録どおり。記録の値と合わない変化は由来不明（候補選びに戻さない）
    if (faithRec) {
      const rec = faithRec.get(i);
      const fa = { layer: 'faith' as const, year, to: i, religion: r1, fromReligion: r0, recorded: true };
      if (rec && rec.religion === r1) {
        if (rec.kind === 'adopt') { out.marks.push({ kind: 'adopt', year, province: i, religion: r1, changed: true }); continue; }
        if (rec.kind === 'trade' && rec.from >= 0) {
          out.arrows.push({ ...fa, kind: 'trade', from: rec.from, ...(capConv.get(i) === r1 ? { capitalConverts: true } : {}) });
          continue;
        }
        if (rec.kind === 'state' && rec.from >= 0 && rec.polity !== undefined) {
          const po = rec.polity;
          const col = colonyOf.get(i)?.find((c) => c.polity === po);
          out.arrows.push({ ...fa, kind: col ? 'colony' : 'state', from: rec.from, polity: po, ...(col ? { route: col.route } : {}) });
          continue;
        }
      }
      out.unknown.push({ year, province: i, religion: r1, fromReligion: r0 });
      continue;
    }
    // 4. 国教化: 首都の州が、この年の国教化の出来事の宗教になった（印だけ）
    if (adopt.get(i) === r1) { out.marks.push({ kind: 'adopt', year, province: i, religion: r1, changed: true }); continue; }
    const fa = { layer: 'faith' as const, year, to: i, religion: r1, fromReligion: r0 };
    // 3 の条件（交易路と両方満たすかを数えるため先に調べる）: 持ち主（前後の記録）の首都の州の宗教が r1
    let state: { polity: number; cap: number } | null = null;
    for (const o of [...new Set([prev.owner[i], cur.owner[i]])]) {
      if (o < 0) continue;
      // 宗教の区間の時点の首都: 前の記録の首都（そのターンに建った国は今の記録の首都）。遷都・内戦・戦争はこの区間の後
      const pc = capOf(prev, o);
      const cap = pc >= 0 ? pc : capOf(cur, o);
      if (cap < 0 || cap === i) continue;
      // 国教 = 宗教の区間の時点の首都の州の宗教。その年に国教化した首都は、改める前の宗教（伝播の元）で照合する
      const sr = adopt.has(cap) ? base[cap] : rel(cur, cap);
      if (sr === r1) { state = { polity: o, cap }; break; }
    }
    // 2. 交易路の伝播: その年に使える隣接で接し、伝播の元（base）が r1 の州（収容力のない州には伝わらない）
    if (P[i].capacity > 0) {
      let best = -1, bestBar = Infinity, cands = 0;
      const popOf = (j: number) => cur.population[j] ?? 0;
      for (const l0 of P[i].links) {
        const j = l0.to;
        if (base[j] !== r1) continue;
        const l = P[j].links.find((x) => x.to === i);
        if (!l || !open(l)) continue;
        cands++;
        if (best < 0 || l.barrier < bestBar || (l.barrier === bestBar && (popOf(j) > popOf(best) || (popOf(j) === popOf(best) && j < best)))) { best = j; bestBar = l.barrier; }
      }
      if (best >= 0) {
        out.arrows.push({ ...fa, kind: 'trade', from: best, candidates: cands, ...(state ? { alsoState: true } : {}), ...(capConv.get(i) === r1 ? { capitalConverts: true } : {}) });
        continue;
      }
    }
    // 3. 国教の影響（植民地は分ける）
    if (state) {
      const st = state;
      const col = colonyOf.get(i)?.find((c) => c.polity === st.polity);
      out.arrows.push({ ...fa, kind: col ? 'colony' : 'state', from: st.cap, polity: st.polity, ...(col ? { route: col.route } : {}) });
      continue;
    }
    // 由来不明
    out.unknown.push({ year, province: i, religion: r1, fromReligion: r0 });
  }
  cache.set(cur, out);
  return out;
}

/** 表示年の宗教の矢印（窓・上限を適用したもの）と数 */
export interface FaithAt {
  year: number;
  arrows: FaithArrow[];
  marks: FaithMark[];
  /** 窓の中の矢印の数（上限で省く前）・由来不明の変化の数 */
  total: number;
  unknown: number;
  /** 窓の中で交易路と国教の両方の条件を満たした変化（交易路として引いた）の数（起点の記録がある歴史では 0: 記録で解ける） */
  alsoState: number;
  /** 起点の記録どおりに分類した歴史か（19 周目。false = 古い歴史・記録を欠いた写しで、従来の候補選び） */
  recorded: boolean;
  /** 窓の中の矢印の経路の内訳（上限で省く前） */
  byKind: Record<FaithMoveKind, number>;
}
const faithAtCache = new WeakMap<Snapshot, FaithAt>();
const faithAtCacheLegacy = new WeakMap<Snapshot, FaithAt>();

/** 表示年 year の宗教の矢印。表示年の記録から FAITH_ARROWS.window 年前まで（新しい順に上限まで） */
export function faithAt(h: History, year: number): FaithAt {
  const k = snapshotIndex(h, year);
  const y = h.snapshots[k].year;
  const cache = h.faithOrigins ? faithAtCache : faithAtCacheLegacy;
  const hit = cache.get(h.snapshots[k]);
  if (hit) return hit;
  const arrows: FaithArrow[] = [];
  const marks: FaithMark[] = [];
  let unknown = 0;
  for (let j = k; j >= 0 && h.snapshots[j].year > y - FAITH_ARROWS.window; j--) {
    const s = faithStep(h, j);
    arrows.push(...s.arrows);
    marks.push(...s.marks);
    unknown += s.unknown.length;
  }
  const byKind: Record<FaithMoveKind, number> = { trade: 0, state: 0, colony: 0 };
  for (const a of arrows) byKind[a.kind]++;
  const res: FaithAt = {
    year: y, arrows: arrows.slice(0, FAITH_ARROWS.max), marks, total: arrows.length, unknown, alsoState: arrows.filter((a) => a.alsoState).length,
    recorded: !!h.faithOrigins, byKind,
  };
  cache.set(h.snapshots[k], res);
  return res;
}

/** 件数の集計（窓・上限の根拠の測定用。表示には使わない） */
export interface FaithStats {
  changes: number;
  byKind: Record<FaithMoveKind, number>;
  marks: Record<FaithMarkKind, number>;
  /** 印のうち、記録の宗教の変化に当たるもの（成立の後に同じターンで上書きされた聖都を除く） */
  markChanges: number;
  unknown: number;
  alsoState: number;
  capitalConverts: number;
  /** 交易路の矢印の候補の数の分布（1 / 2 / 3 以上。起点の記録どおりに引いた矢印は数えない） */
  tradeCands: [number, number, number];
  /** 起点の記録どおりに引いた矢印の数 */
  recorded: number;
  /** 植民地の矢印のうち、港の州の宗教（前の記録）が新しい宗教と一致したもの（分類には使わない） */
  colonyPortMatch: number;
  window: { max: number; p95: number; maxYear: number };
}
export function faithStats(h: History): FaithStats {
  const byKind: Record<FaithMoveKind, number> = { trade: 0, state: 0, colony: 0 };
  const marks: Record<FaithMarkKind, number> = { founded: 0, reform: 0, adopt: 0 };
  let changes = 0, markChanges = 0, unknown = 0, alsoState = 0, capitalConverts = 0, colonyPortMatch = 0, recorded = 0;
  const tradeCands: [number, number, number] = [0, 0, 0];
  const portOf = new Map<number, number>();
  for (const r of h.oceanRoutes ?? []) portOf.set(r.id, r.from);
  for (let k = 0; k < h.snapshots.length; k++) {
    const s = faithStep(h, k);
    changes += s.changes;
    for (const a of s.arrows) {
      byKind[a.kind]++;
      if (a.alsoState) alsoState++;
      if (a.capitalConverts) capitalConverts++;
      if (a.recorded) recorded++;
      else if (a.kind === 'trade') tradeCands[Math.min(2, (a.candidates ?? 1) - 1)]++;
      if (a.kind === 'colony' && k > 0 && rel(h.snapshots[k - 1], portOf.get(a.route!) ?? -1) === a.religion) colonyPortMatch++;
    }
    for (const m of s.marks) { marks[m.kind]++; if (m.changed) markChanges++; }
    unknown += s.unknown.length;
  }
  const w: [number, number][] = [];
  for (let k = 0; k < h.snapshots.length; k++) {
    const m = faithAt(h, h.snapshots[k].year);
    w.push([m.total, m.year]);
  }
  const sorted = w.map((x) => x[0]).sort((a, b) => a - b);
  const top = w.reduce((a, b) => (b[0] > a[0] ? b : a), [0, 0]);
  return {
    changes, byKind, marks, markChanges, unknown, alsoState, capitalConverts, tradeCands, recorded, colonyPortMatch,
    window: { max: top[0], p95: sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(0.95 * sorted.length))] : 0, maxYear: top[1] },
  };
}

/** 宗教の矢印・印の凡例の文言（地図の凡例とテストで共有。計算していないこと（信徒・宣教師の人数、改宗の速さ）を断定しない） */
export const FAITH_LABEL: Record<FaithMoveKind, string> = {
  trade: '交易路の伝播: 州の代表宗教が隣の州の宗教になった（その年に使える陸・近海の隣接で接する、その宗教だった州から）',
  state: '国教の影響: 州の代表宗教が持ち主の国の国教（首都の州の宗教）になった（首都の州から）',
  colony: '植民地に国教が広がった（植民した国の首都の州から。植民者が信仰を運ぶ計算はない）',
};
export const FAITH_MARK_LABEL: Record<FaithMarkKind, string> = {
  founded: '宗教が成立した州（聖都。成立には由来の記録がないので矢印なし）',
  reform: '改革派が成立した州（元の信仰の州で生まれる。矢印なし）',
  adopt: '国家が国教を改めた首都（領内の多数派の信仰に合わせた。起点は 1 つの州ではないので矢印なし）',
};

/**
 * 矢印の形（地図の幅を 1・高さを 1 とした座標。x は日付変更線をまたぐとき 0..1 の外に出る）。
 * 起点・終点は州の中心のセル（Province.center）の中心。人類の矢印は進む向きの左へふくらむ弧（言語の直線と形で区別する）。c は 2 次ベジエの制御点（直線は中点）。
 * 宗教の矢印は直線
 */
export interface ArrowGeom { ax: number; ay: number; bx: number; by: number; cx: number; cy: number }
export function arrowGeom(h: History, a: { from: number; to: number; layer: 'language' | 'people' | 'faith' }): ArrowGeom {
  const W = h.world.width, H = h.world.height;
  const pos = (p: number): [number, number] => {
    const c = h.map.provinces[p].center;
    return [((c % W) + 0.5) / W, (Math.floor(c / W) + 0.5) / H];
  };
  const [ax, ay] = pos(a.from);
  let [bx, by] = pos(a.to);
  if (bx - ax > 0.5) bx -= 1;
  else if (ax - bx > 0.5) bx += 1;
  let cx = (ax + bx) / 2, cy = (ay + by) / 2;
  if (a.layer === 'people') {
    // 地図は横 2 : 縦 1 なので、x を 2 倍した座標で垂直に 0.2 × 長さだけずらす
    const dx = (bx - ax) * 2, dy = by - ay, len = Math.hypot(dx, dy);
    if (len > 0) { cx += ((dy / len) * 0.2 * len) / 2; cy += (-dx / len) * 0.2 * len; }
  }
  return { ax, ay, bx, by, cx, cy };
}

/** 矢印の上の点（t = 0 起点 → 1 終点。2 次ベジエ） */
export function pointOn(g: ArrowGeom, t: number): [number, number] {
  const u = 1 - t;
  return [u * u * g.ax + 2 * u * t * g.cx + t * t * g.bx, u * u * g.ay + 2 * u * t * g.cy + t * t * g.by];
}

/**
 * 件数の集計（窓・上限の根拠の測定用。表示には使わない）: 3000 年の言語の変化の種類ごとの数・由来不明・分化で一緒に移った州・語族の祖、
 * 表示年ごと（記録ごと）の窓の中の言語・人類の矢印の数の最大と 95 パーセンタイル
 */
export interface MoveStats {
  changes: number;
  byKind: Record<LangMoveKind, number>;
  unknown: number;
  splitMembers: number;
  roots: number;
  rootChanges: number;
  people: Record<PeopleMoveKind, number>;
  langWindow: { max: number; p95: number; maxYear: number };
  peopleWindow: { max: number; p95: number; maxYear: number };
}
export function moveStats(h: History): MoveStats {
  const byKind: Record<LangMoveKind, number> = { farming: 0, assimilation: 0, split: 0, colony: 0 };
  let unknown = 0, splitMembers = 0, roots = 0, rootChanges = 0;
  for (let k = 0; k < h.snapshots.length; k++) {
    const s = stepMoves(h, k);
    for (const a of s.arrows) byKind[a.kind]++;
    unknown += s.unknown.length;
    splitMembers += s.splitMembers;
    roots += s.roots.length;
    rootChanges += s.rootChanges;
  }
  const people: Record<PeopleMoveKind, number> = { discover: 0, colony: 0 };
  for (const r of h.oceanRoutes ?? []) { people.discover++; people.colony += r.colonies.length; }
  const lw: [number, number][] = [], pw: [number, number][] = [];
  for (let k = 0; k < h.snapshots.length; k++) {
    const m = movesAt(h, h.snapshots[k].year);
    lw.push([m.langTotal, m.year]);
    pw.push([m.peopleTotal, m.year]);
  }
  const summ = (xs: [number, number][]) => {
    const sorted = xs.map((x) => x[0]).sort((a, b) => a - b);
    const top = xs.reduce((a, b) => (b[0] > a[0] ? b : a), [0, 0]);
    return { max: top[0], p95: sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(0.95 * sorted.length))] : 0, maxYear: top[1] };
  };
  const changes = byKind.farming + byKind.assimilation + byKind.split + byKind.colony + unknown + splitMembers + rootChanges;
  return { changes, byKind, unknown, splitMembers, roots, rootChanges, people, langWindow: summ(lw), peopleWindow: summ(pw) };
}

/** 窓の中の古さに応じた不透明度（表示年の記録 = 1 → 窓の端で MOVE_ARROWS.minAlpha） */
export function arrowAlpha(age: number, window: number): number {
  const t = Math.max(0, Math.min(1, age / Math.max(1, window)));
  return 1 - (1 - MOVE_ARROWS.minAlpha) * t;
}

/** 種類ごとの凡例の文言（地図の凡例とテストで共有。計算していないこと（移住の人数・陸の移動）を断定しない） */
export const LANG_LABEL: Record<LangMoveKind, string> = {
  farming: '農耕の伝播とともに民族が変わった（農耕が先に始まっていた隣の同じ民族の州から）',
  assimilation: '同化: 支配国の言葉になった（陸で接する同じ言葉の州から）',
  split: '分化: 元の民族から新しい民族が分かれた（元の民族の故地から、分かれた建国の州へ）',
  colony: '植民先が港の州の民族になった（港の州から）',
};
export const PEOPLE_LABEL: Record<PeopleMoveKind, string> = {
  discover: '航路の発見（船団が到達。港の州 → 到着の州）',
  colony: '植民（港の州 → 植民先の州）',
};

/**
 * 矢印の線の形（地図・凡例・粒子で共有。色だけで区別しない: 線種・矢じり・起点の印・直線か弧か）。
 * 宗教（18 周目）は起点に菱形（交易路は白抜き・国教と植民地は塗り）を付け、言語・人の矢印の起点（なし・丸・四角）と形で分ける
 */
export const ARROW_STYLE: Record<`${'language' | 'people' | 'faith'}:${string}`, { rgb: string; dash: number[]; width: number; head: 'filled' | 'open'; start: 'none' | 'circle' | 'square' | 'diamond' | 'diamondOpen'; arc: boolean }> = {
  'faith:trade': { rgb: '140,20,70', dash: [5, 2, 1.5, 2], width: 1.6, head: 'filled', start: 'diamondOpen', arc: false },
  'faith:state': { rgb: '70,40,120', dash: [], width: 1.4, head: 'open', start: 'diamond', arc: false },
  'faith:colony': { rgb: '70,40,120', dash: [7, 4], width: 2.0, head: 'filled', start: 'diamond', arc: false },
  'language:farming': { rgb: '150,82,0', dash: [], width: 1.6, head: 'filled', start: 'none', arc: false },
  'language:assimilation': { rgb: '105,35,145', dash: [1.5, 3], width: 1.6, head: 'open', start: 'none', arc: false },
  'language:split': { rgb: '0,105,95', dash: [8, 3, 2, 3], width: 1.5, head: 'open', start: 'circle', arc: false },
  'language:colony': { rgb: '125,55,20', dash: [], width: 1.6, head: 'filled', start: 'square', arc: false },
  'people:discover': { rgb: '20,45,120', dash: [6, 4], width: 2.2, head: 'open', start: 'none', arc: true },
  'people:colony': { rgb: '20,45,120', dash: [], width: 2.6, head: 'filled', start: 'none', arc: true },
};
