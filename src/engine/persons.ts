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

/**
 * 移った州を、出来事の明示的な役割（outcome）と、計算値（値・対象・所属州の一覧）・前の記録で確かめる（ループ 6 の P0-4、ループ 7 の P0-1）。
 *  - outcome.how が出来事の種類と合い、winner・loser・gained（負けた側から勝った側へ移った州）が記録されている
 *  - 支持する計算値（戦争・講和の併合 = 勝者を対象にした「移転した州の総数」、服属 = 服属した小国を対象にした「小国の州数」）があり、
 *    その値・所属州の一覧（members）が outcome.gained と同じ
 *  - 前の記録（10 年前のスナップショット）で、移った州はすべて負けた側の州だった（移転の向き）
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
  if (f.value !== o.gained.length || !sameSet(f.members ?? [], o.gained.map((i) => `province:${i}`))) return null;
  const before = snapshotAt(h, e.year - HISTORY_STEP);
  if (before.year >= e.year || !o.gained.every((i) => before.owner[i] === o.loser)) return null;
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
 *  - 負けた側はこの年に滅び、この年の記録で州を持たない
 */
export function verifiedFall(h: History, e: HistEvent): { winner: number; loser: number; capturedId: string; leftId: string } | null {
  const o = e.outcome;
  if (e.kind !== 'fall' || !o || o.how !== 'fall') return null;
  const cap = (e.facts ?? []).find((x) => x.label.startsWith('首都を占領した国') && x.target === `polity:${o.loser},polity:${o.winner}`);
  const left = (e.facts ?? []).find((x) => x.label.startsWith('首都を失った後の残りの領土') && x.target === `polity:${o.loser}`);
  if (!cap?.id || !left?.id || cap.value !== 1 || cap.met !== true || left.value !== 0 || left.met !== true) return null;
  if (h.polities[o.loser]?.fell !== e.year) return null;
  const after = snapshotAt(h, e.year);
  if (after.year !== e.year || after.owner.some((x) => x === o.loser)) return null;
  return { winner: o.winner, loser: o.loser, capturedId: cap.id, leftId: left.id };
}

/**
 * 分立（内戦・中央崩壊、ループ 7 の P0-1）: 新しく立った国（split.parties）を、計算値の値・対象・一覧と国の記録で照合する。
 *  - 「自立した勢力の数」（内戦）/「分立した新しい国」（中央崩壊）: 対象が元の国、値が新しい国の数、一覧（members）が split.parties と同じ
 *  - 新しい国はそれぞれ、元の国を親にこの年に成立した
 * 確かめられれば、各国を示す計算値の ID（一覧の計算値。内戦は分立した州の計算値も）を返す
 */
export function verifiedSplit(h: History, e: HistEvent): { from: number; parties: number[]; deps: string[] } | null {
  if ((e.kind !== 'civilwar' && e.kind !== 'collapse') || !e.split || !e.split.parties.length) return null;
  const { from, parties } = e.split;
  const label = e.kind === 'civilwar' ? '自立した勢力の数' : '分立した新しい国';
  const f = (e.facts ?? []).find((x) => x.label.startsWith(label) && x.target === `polity:${from}`);
  if (!f?.id || f.value !== parties.length || !sameSet(f.members ?? [], parties.map((p) => `polity:${p}`))) return null;
  if (!parties.every((p) => h.polities[p] && h.polities[p].parent === from && h.polities[p].founded === e.year)) return null;
  const deps = [f.id];
  if (e.kind === 'civilwar') {
    const moved = (e.facts ?? []).find((x) => x.label.startsWith('分立した州') && x.target === parties.map((p) => `polity:${p}`).join(','));
    if (moved?.id && moved.value === (moved.members ?? []).length) deps.push(moved.id);
  }
  return { from, parties: [...parties], deps };
}

/**
 * 独立（ループ 7 の P0-1）: 「独立した州」の計算値の対象が「新国, 旧支配国」で、値が一覧の州数と同じ。新国は旧支配国を親にこの年に成立した
 */
export function verifiedSecession(h: History, e: HistEvent): { rebel: number; from: number; moved: number; factId: string } | null {
  if (e.kind !== 'secession' || e.polities.length < 2) return null;
  const [nid, old] = e.polities;
  const f = (e.facts ?? []).find((x) => x.label.startsWith('独立した州') && x.target === `polity:${nid},polity:${old}`);
  if (!f?.id || f.value !== (f.members ?? []).length || f.value < 1) return null;
  if (!h.polities[nid] || h.polities[nid].parent !== old || h.polities[nid].founded !== e.year) return null;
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
