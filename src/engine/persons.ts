// 人物: 建国者・征服者・独立の指導者・地方政権の祖・宗教の開祖を、年代記の出来事（因果）から生やす。
//
// 人物は、計算した出来事に「代表者」を置いたもの（架空）。人物の行動・性格・寿命は計算していない。
// 名前は、その出来事の州の民族のモデル言語の音で作る（languageModels.ts）。歴史の結果は変えない。
import { HISTORY_STEP, snapshotAt, type HistEvent, type History } from './history';
import { claim, type Claim } from './claims';
import { modelById, modelWord } from './languageModels';
import { Rng } from './random';

export type PersonRole = 'founder' | 'conqueror' | 'rebel' | 'warlord' | 'prophet';

export const ROLE_NAME: Record<PersonRole, string> = {
  founder: '建国者', conqueror: '征服者', rebel: '独立の指導者', warlord: '地方政権の祖', prophet: '開祖',
};

export interface Person {
  id: string;
  name: string;
  role: PersonRole;
  year: number;
  /** 関わる国（開祖は -1） */
  polity: number;
  /** 年代記の出来事の番号（開祖は -1） */
  event: number;
  /** 宗教（開祖のみ） */
  religion: number;
  /** 名前の言語の民族（-1 = 記録なし） */
  culture: number;
  title: string;
  reasons: Claim[];
}

/** 照合の結果: 確かめた値と、その値を支持する計算値の ID（文の依存にする） */
export interface VerifiedTransfer { winner: number; loser: number; gained: number[]; factId: string }

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && new Set(a).size === a.length && b.every((x) => a.includes(x));

/** 州の一覧（`province:<id>`）を番号にする。形が違えば null */
const provinceIds = (members: readonly string[] | undefined): number[] | null => {
  if (!members) return null;
  const out: number[] = [];
  for (const m of members) {
    const x = /^province:(\d+)$/.exec(m);
    if (!x) return null;
    out.push(Number(x[1]));
  }
  return out;
};

/**
 * 出来事単位の移転記録（ループ 8 の P0）: この出来事が持ち主を変えた州。
 * outcome.gained（戦争・併合・服属）、「独立した州」「分立した州」の計算値の一覧
 */
export function movedProvincesOf(e: HistEvent): number[] {
  const out = new Set<number>(e.outcome?.gained ?? []);
  for (const f of e.facts ?? []) {
    if (f.label.startsWith('独立した州') || f.label.startsWith('分立した州')) for (const i of provinceIds(f.members) ?? []) out.add(i);
  }
  return [...out];
}

/**
 * 同じ出来事か（ループ 9 の P0）: 同一のオブジェクトか、安定 ID（`ev:<番号>`）が同じ。
 * 年・種類・題・州が同じでも、ID が違えば（または ID がなければ）別の出来事として扱う（似た別の出来事を同一視しない）
 */
const sameEvent = (a: HistEvent, b: HistEvent) => a === b || (a.id !== undefined && a.id === b.id);

/**
 * 同じ移転の二重記録か（ループ 9 の P0）: 講和の後の併合（peaceAnnex）が transferOf で同じ年の戦争の ID を明示的に指し、
 * 勝者・敗者・州の一覧も同じときだけ。勝者・敗者・州の一覧が同じでも、明示的に結ばれていなければ別の移転（似た別の出来事）として扱う。
 * 結ばれているのに中身が違えば、二重記録ではない（照合できない側に倒す）
 */
export function sameTransfer(a: HistEvent, b: HistEvent): boolean {
  const pair = (war: HistEvent, annex: HistEvent) =>
    war.kind === 'war' && war.id !== undefined && annex.kind === 'annex' && annex.outcome?.how === 'peaceAnnex' && annex.transferOf === war.id && war.year === annex.year;
  if (!pair(a, b) && !pair(b, a)) return false;
  const x = a.outcome, y = b.outcome;
  if (!x || !y || x.winner !== y.winner || x.loser !== y.loser || x.gained.length !== y.gained.length) return false;
  const ys = new Set(y.gained);
  return new Set(x.gained).size === x.gained.length && x.gained.every((i) => ys.has(i));
}

/**
 * 同じターン（同じ年）の別の出来事も、この州のどれかを動かしたか（ループ 8 の P0、ループ 9 の P0）。
 * 動かしていれば、前後の記録（10 年ごとのスナップショット）だけでは、この出来事の移転を確かめられない。
 * 同じ出来事（同一か同じ ID）と、ID で明示的に結んだ同じ移転の二重記録（sameTransfer）だけを除く。
 * 出来事に ID がなければ（古い保存・写し）、二重記録を識別できないので、自分以外の移転はすべて別の移転として扱う
 */
export function sameTurnMoves(h: History, e: HistEvent, provinces: readonly number[]): boolean {
  if (!provinces.length) return false;
  const set = new Set(provinces);
  return h.events.some((x) => x.year === e.year && !sameEvent(x, e) && !sameTransfer(x, e) && movedProvincesOf(x).some((i) => set.has(i)));
}

/**
 * 移転の前後を記録で確かめる（ループ 8 の P0）: 前の記録（1 ターン前）ですべて from の州、
 * この年の記録ですべて to の州（to が配列ならそのどれか）。同じターンの別の出来事が同じ州を動かしていれば、確かめられないので false。
 * 出来事に安定 ID がなければ（ループ 9 の P0）、別の移転と二重記録を区別できないので false
 */
export function transferRecorded(h: History, e: HistEvent, provinces: readonly number[], from: number, to: number | readonly number[]): boolean {
  if (!provinces.length) return false;
  // 安定 ID のない出来事は、同じターンの別の移転と二重記録を区別できないので判定できない（ループ 9 の P0）
  if (e.id === undefined) return false;
  const before = snapshotAt(h, e.year - HISTORY_STEP);
  const after = snapshotAt(h, e.year);
  if (before.year !== e.year - HISTORY_STEP || after.year !== e.year) return false;
  const dest = typeof to === 'number' ? [to] : to;
  if (!provinces.every((i) => before.owner[i] === from && dest.includes(after.owner[i]))) return false;
  return !sameTurnMoves(h, e, provinces);
}

/** 計算値の時点（観測年・記録年）が出来事の年と同じか（ループ 8 の P0: 別の年の値を照合済みとしない） */
const atYear = (f: { year?: number; recordedYear?: number }, year: number) => f.year === year && (f.recordedYear === undefined || f.recordedYear === year);

/**
 * 移った州を、出来事の明示的な役割（outcome）と、計算値（値・対象・所属州の一覧）・前の記録で確かめる（ループ 6 の P0-4、ループ 7 の P0-1）。
 *  - outcome.how が出来事の種類と合い、winner・loser・gained（負けた側から勝った側へ移った州）が記録されている
 *  - 支持する計算値（戦争・講和の併合 = 勝者を対象にした「移転した州の総数」、服属 = 服属した小国を対象にした「小国の州数」）があり、
 *    その値・所属州の一覧（members）が outcome.gained と同じ
 *  - 計算値の時点（観測年・記録年）が出来事の年と同じ（ループ 8 の P0）
 *  - 前の記録（10 年前のスナップショット）で、移った州はすべて負けた側の州で、この年の記録ですべて勝った側の州（移転の前後。ループ 8 の P0）
 *  - 同じターンの別の出来事が同じ州を動かしていない（動かしていれば前後の記録では判定できないので語らない）
 *  - 服属: 小国はこの年に滅んだ（宗主の国に入った）。条件の計算値は満たした（met = true）
 * どれかが確かめられなければ null（その値を語らない）
 */
export function verifiedTransfer(h: History, e: HistEvent): VerifiedTransfer | null {
  const o = e.outcome;
  if (!o || !o.gained.length) return null;
  const how = e.kind === 'war' ? 'war' : e.kind === 'annex' ? (o.how === 'submit' ? 'submit' : 'peaceAnnex') : null;
  if (!how || o.how !== how) return null;
  if (how === 'war' && e.roles && o.winner !== e.roles.attacker) return null;
  const f = how === 'submit'
    ? (e.facts ?? []).find((x) => x.label.startsWith('小国の州数') && x.target === `polity:${o.loser}`)
    : (e.facts ?? []).find((x) => x.label.startsWith('移転した州の総数') && x.target === `polity:${o.winner}`);
  if (!f || !f.id) return null;
  if (how === 'submit' && f.met !== true) return null;
  if (!atYear(f, e.year)) return null;
  if (f.value !== o.gained.length || !sameSet(f.members ?? [], o.gained.map((i) => `province:${i}`))) return null;
  if (!transferRecorded(h, e, o.gained, o.loser, o.winner)) return null;
  if (how === 'submit' && h.polities[o.loser]?.fell !== e.year) return null;
  return { winner: o.winner, loser: o.loser, gained: [...o.gained], factId: f.id };
}

/** 戦争の勝者と獲得州（verifiedTransfer の戦争だけ。ループ 6 の名前を残す） */
export function verifiedGain(h: History, e: HistEvent): VerifiedTransfer | null {
  return e.kind === 'war' ? verifiedTransfer(h, e) : null;
}

/**
 * 首都を落として滅ぼした（ループ 7 の P0-1）: 役割（outcome.how = fall）と計算値の値・対象・成否、滅亡の年・後の記録を照合する。
 *  - 「首都を占領した国」の計算値: 対象が「負けた側, 勝った側」、値 1、満たした
 *  - 「首都を失った後の残りの領土」: 対象が負けた側、値 0、満たした
 *  - 計算値の時点が出来事の年と同じ（ループ 8 の P0）
 *  - 負けた側は前の記録で州を持ち、この年に滅び、この年の記録で州を持たない
 */
export function verifiedFall(h: History, e: HistEvent): { winner: number; loser: number; capturedId: string; leftId: string } | null {
  const o = e.outcome;
  if (e.kind !== 'fall' || !o || o.how !== 'fall') return null;
  const cap = (e.facts ?? []).find((x) => x.label.startsWith('首都を占領した国') && x.target === `polity:${o.loser},polity:${o.winner}`);
  const left = (e.facts ?? []).find((x) => x.label.startsWith('首都を失った後の残りの領土') && x.target === `polity:${o.loser}`);
  if (!cap?.id || !left?.id || cap.value !== 1 || cap.met !== true || left.value !== 0 || left.met !== true) return null;
  if (!atYear(cap, e.year) || !atYear(left, e.year)) return null;
  // 前の記録で負けた側は州を持っていた（この年に滅んだのであって、すでに消えていたのではない）
  const before = snapshotAt(h, e.year - HISTORY_STEP);
  if (before.year !== e.year - HISTORY_STEP || !before.owner.some((x) => x === o.loser)) return null;
  if (h.polities[o.loser]?.fell !== e.year) return null;
  const after = snapshotAt(h, e.year);
  if (after.year !== e.year || after.owner.some((x) => x === o.loser)) return null;
  return { winner: o.winner, loser: o.loser, capturedId: cap.id, leftId: left.id };
}

/**
 * 分立（内戦・中央崩壊、ループ 7 の P0-1）: 新しく立った国（split.parties）を、計算値の値・対象・一覧と国の記録で照合する。
 *  - 「自立した勢力の数」（内戦）/「分立した新しい国」（中央崩壊）: 対象が元の国、値が新しい国の数、一覧（members）が split.parties と同じ
 *  - 計算値の時点が出来事の年と同じ（ループ 8 の P0）
 *  - 新しい国はそれぞれ、元の国を親にこの年に成立し、この年の記録で州を持つ
 * 確かめられれば、各国を示す計算値の ID（一覧の計算値。内戦は分立した州の計算値も）を返す
 */
export function verifiedSplit(h: History, e: HistEvent): { from: number; parties: number[]; deps: string[] } | null {
  if ((e.kind !== 'civilwar' && e.kind !== 'collapse') || !e.split || !e.split.parties.length) return null;
  const { from, parties } = e.split;
  const label = e.kind === 'civilwar' ? '自立した勢力の数' : '分立した新しい国';
  const f = (e.facts ?? []).find((x) => x.label.startsWith(label) && x.target === `polity:${from}`);
  if (!f?.id || !atYear(f, e.year) || f.value !== parties.length || !sameSet(f.members ?? [], parties.map((p) => `polity:${p}`))) return null;
  if (!parties.every((p) => h.polities[p] && h.polities[p].parent === from && h.polities[p].founded === e.year)) return null;
  // この年の記録で、新しい国はそれぞれ州を持つ（立った直後に記録から消えた国の祖は置かない。ループ 8 の P0）
  const after = snapshotAt(h, e.year);
  if (after.year !== e.year || !parties.every((p) => after.owner.some((x) => x === p))) return null;
  const deps = [f.id];
  if (e.kind === 'civilwar') {
    // 分立した州: 値・一覧・時点に加え、元の国 → 新しい国への移転を前後の記録で確かめたときだけ依存にする
    const moved = (e.facts ?? []).find((x) => x.label.startsWith('分立した州') && x.target === parties.map((p) => `polity:${p}`).join(','));
    const ids = provinceIds(moved?.members);
    if (moved?.id && ids && atYear(moved, e.year) && moved.value === ids.length && transferRecorded(h, e, ids, from, parties)) deps.push(moved.id);
  }
  return { from, parties: [...parties], deps };
}

/**
 * 独立（ループ 7 の P0-1、ループ 8 の P0）: 「独立した州」の計算値の対象が「新国, 旧支配国」で、値が一覧の州数と同じ、時点が出来事の年。
 * 新国は旧支配国を親にこの年に成立した。一覧の州はそれぞれ、前の記録で旧支配国の州、この年の記録で新国の州（件数だけでなく移転の向きを照合）。
 * 同じターンの別の出来事が同じ州を動かしていれば判定できないので語らない
 */
export function verifiedSecession(h: History, e: HistEvent): { rebel: number; from: number; moved: number; factId: string } | null {
  if (e.kind !== 'secession' || e.polities.length < 2) return null;
  const [nid, old] = e.polities;
  const f = (e.facts ?? []).find((x) => x.label.startsWith('独立した州') && x.target === `polity:${nid},polity:${old}`);
  const ids = provinceIds(f?.members);
  if (!f?.id || !ids || !atYear(f, e.year) || f.value !== ids.length || f.value < 1 || new Set(ids).size !== ids.length) return null;
  if (!h.polities[nid] || h.polities[nid].parent !== old || h.polities[nid].founded !== e.year) return null;
  if (!transferRecorded(h, e, ids, old, nid)) return null;
  return { rebel: nid, from: old, moved: f.value, factId: f.id };
}

/** 歴史は進行中に同じオブジェクトのまま伸びるので、出来事の数を鍵に作り直す */
const cache = new WeakMap<History, { n: number; list: Person[] }>();

/** 征服者として扱う講和の獲得州の下限（これ未満の戦争の勝者は人物にしない） */
export const CONQUEST_MIN_PROVINCES = 3;

/** 年代記から人物を生やす（計算済みの全期間。表示側で年で絞る） */
export function personsOf(h: History): Person[] {
  const hit = cache.get(h);
  if (hit && hit.n === h.events.length) return hit.list;
  const seed = h.historySeed || String(h.world.params.seed);
  const out: Person[] = [];
  const nameIn = (key: string, culture: number) => {
    const m = culture >= 0 ? modelById(h.cultures[culture].model) : null;
    if (!m) return null;
    const r = new Rng(`${seed}|person|${key}`);
    return modelWord(r, m, 2, 3);
  };
  const cultureAt = (province: number, year: number) => {
    const s = snapshotAt(h, year);
    return province >= 0 && province < s.culture.length ? s.culture[province] : -1;
  };
  const capitalAt = (polity: number, year: number) => {
    const s = snapshotAt(h, year);
    return polity >= 0 && polity < s.capital.length ? s.capital[polity] : -1;
  };
  const conquests = new Map<number, number>();
  const push = (k: number, e: HistEvent, role: PersonRole, polity: number, why: string, deps: string[], province: number, key: string) => {
    if (polity < 0 || !h.polities[polity]) return;
    const culture = cultureAt(province, e.year);
    const nm = nameIn(key, culture);
    if (!nm) return;
    const ref = { id: `person:ev:${key}`, target: `polity:${polity}`, year: e.year };
    out.push({
      id: `ev:${key}`, name: nm, role, year: e.year, polity, event: k, religion: -1, culture,
      title: `${h.polities[polity].name}の${ROLE_NAME[role]}`,
      reasons: [
        { ...claim('computed', 'earth', `${e.year} 年の出来事「${e.title}」（年代記 #${k}）: ${why}`, ref), ...(deps.length ? { deps } : {}) },
        claim('model', 'earth', '人物は計算した出来事に置いた代表者（架空）。人物の行動・性格・寿命は計算していない。出来事の主体（国）を人物の功績として語るのは物語上の置き換え'),
        claim('model', 'earth', `名前は${culture >= 0 ? `${h.cultures[culture].name}の言葉（モデル: ${modelById(h.cultures[culture].model)?.real ?? '—'}）` : '—'}の音で作る`),
      ],
    });
  };
  h.events.forEach((e, k) => {
    if (e.kind === 'found') {
      push(k, e, 'founder', e.polities[0], '国家の成立（国家形成の人口に達した州で国が立った）', [], e.province, `${k}`);
    } else if (e.kind === 'secession') {
      // 独立: 新国・旧支配国・州数を計算値と国の記録で確かめてから語る
      const v = verifiedSecession(h, e);
      if (!v) return;
      push(k, e, 'rebel', v.rebel, `${h.polities[v.from]?.name ?? '旧支配国'}からの独立（新国に移った州 ${v.moved} 州。計算値 ${v.factId} の値・対象で確認）`, [v.factId], e.province, `${k}`);
    } else if (e.kind === 'civilwar' || e.kind === 'collapse') {
      // 分立: 新しく立った国の一覧を計算値と国の記録で確かめ、その国それぞれに祖を置く。確かめられなければ生やさない
      const v = verifiedSplit(h, e);
      if (!v) return;
      for (const p of v.parties) {
        const seat = capitalAt(p, e.year);
        const from = h.polities[v.from]?.name ?? '元の国';
        push(k, e, 'warlord', p, `${e.kind === 'civilwar' ? `継承争いの内戦で${from}から分立` : `中央崩壊で${from}から地方政権が分立`}（分立した ${v.parties.length} か国の一人。一覧は計算値 ${v.deps[0]} で確認）`, v.deps, seat >= 0 ? seat : e.province, `${k}:${p}`);
      }
    } else if (e.kind === 'annex' || e.kind === 'fall' || e.kind === 'war') {
      // 征服者: 明示的な勝者（outcome.winner）だけ。配列の位置では決めない。同じ国では 100 年に 1 人。
      // 文に出す値・対象・役割は、計算値の値・所属州の一覧・勝者・残存州数と照合してから語る（ループ 7 の P0-1）
      let why = '';
      let deps: string[] = [];
      let winner = -1;
      if (e.kind === 'fall') {
        const v = verifiedFall(h, e);
        if (!v) return;
        winner = v.winner;
        why = `${h.polities[v.loser]?.name ?? '敵国'}の首都を落とし、残る領土 0 州で滅んだ（勝者・残存州数は計算値 ${v.capturedId}・${v.leftId} と後の記録で確認）`;
        deps = [v.capturedId, v.leftId];
      } else {
        const g = verifiedTransfer(h, e);
        if (!g) return;
        winner = g.winner;
        const loser = h.polities[g.loser]?.name ?? '敗者';
        if (e.kind === 'war') {
          if (g.gained.length < CONQUEST_MIN_PROVINCES) return;
          why = `戦争に勝ち、講和と併合で${loser}から ${g.gained.length} 州を得た（移転の向きと州の一覧は計算値 ${g.factId} と前の記録で確認）`;
        } else if (e.outcome!.how === 'submit') {
          why = `勝ちの勢いで、隣の小国${loser}（${g.gained.length} 州）を服属させた（州数と州の一覧は計算値 ${g.factId} と前の記録で確認）`;
        } else {
          why = `戦争の講和の後、${loser}を併合した（移った ${g.gained.length} 州は計算値 ${g.factId} と前の記録で確認）`;
        }
        deps = [g.factId];
      }
      const last = conquests.get(winner);
      if (last !== undefined && e.year - last < 100) return;
      conquests.set(winner, e.year);
      push(k, e, 'conqueror', winner, why, deps, e.province, `${k}`);
    }
  });
  h.religions.forEach((r) => {
    const culture = cultureAt(r.origin, r.founded);
    const nm = nameIn(`religion-${r.id}`, culture);
    if (!nm) return;
    out.push({
      id: `rel:${r.id}`, name: nm, role: 'prophet', year: r.founded, polity: -1, event: -1, religion: r.id, culture,
      title: `${r.name}の${ROLE_NAME.prophet}`,
      reasons: [
        claim('computed', 'earth', `${r.founded} 年に${r.name}が成立（成立の連鎖: ${r.chain[0] ?? ''}）`, { id: `person:rel:${r.id}`, target: `religion:${r.id}`, year: r.founded }),
        claim('model', 'earth', '開祖は宗教の成立に置いた代表者（架空）。教えの中身は宗教の種類（地理から決まる）による'),
      ],
    });
  });
  out.sort((a, b) => a.year - b.year);
  cache.set(h, { n: h.events.length, list: out });
  return out;
}

/** 国に関わる人物（year まで） */
export function personsOfPolity(h: History, polity: number, year: number): Person[] {
  return personsOf(h).filter((p) => p.polity === polity && p.year <= year);
}
