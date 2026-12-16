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

/**
 * 勝者が獲得した州を、出来事の明示的な役割（outcome）と、勝者を対象にした計算値（獲得側別の fact）で確かめる（ループ 6 の P0-4）。
 *  - outcome.winner と outcome.gained（負けた側から勝った側へ移った州）が記録されている
 *  - 勝者を対象（target）にした「移転した州の総数」の計算値があり、その州の一覧（members）が outcome.gained と同じ
 *  - 前の記録（10 年前のスナップショット）で、獲得した州はすべて負けた側の州だった（移転の向き）
 * どれかが確かめられなければ null（人物を生やさない）
 */
export function verifiedGain(h: History, e: HistEvent): { winner: number; loser: number; gained: number[]; factId: string } | null {
  const o = e.outcome;
  if (!o || o.how !== 'war' || !o.gained.length) return null;
  if (e.roles && o.winner !== e.roles.attacker) return null;
  const W = `polity:${o.winner}`;
  const f = (e.facts ?? []).find((x) => x.label.startsWith('移転した州の総数') && x.target === W);
  if (!f || !f.id) return null;
  const members = new Set(f.members ?? []);
  if (members.size !== o.gained.length || !o.gained.every((i) => members.has(`province:${i}`)) || f.value !== o.gained.length) return null;
  const before = snapshotAt(h, e.year - HISTORY_STEP);
  if (before.year >= e.year || !o.gained.every((i) => before.owner[i] === o.loser)) return null;
  return { winner: o.winner, loser: o.loser, gained: [...o.gained], factId: f.id };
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
    const factId = (label: string, target?: string) => (e.facts ?? []).find((x) => x.label.startsWith(label) && (target === undefined || x.target === target))?.id;
    if (e.kind === 'found') {
      push(k, e, 'founder', e.polities[0], '国家の成立（国家形成の人口に達した州で国が立った）', [], e.province, `${k}`);
    } else if (e.kind === 'secession') {
      // 独立: 出来事の対象は [新国, 旧支配国]（独立の計算値の対象で確かめる）
      const moved = (e.facts ?? []).find((x) => x.label.startsWith('独立した州') && x.target === `polity:${e.polities[0]},polity:${e.polities[1]}`);
      if (!moved?.id) return;
      push(k, e, 'rebel', e.polities[0], `${h.polities[e.polities[1]]?.name ?? '旧支配国'}からの独立（新国に移った州 ${moved.value} 州）`, [moved.id], e.province, `${k}`);
    } else if (e.kind === 'civilwar' || e.kind === 'collapse') {
      // 分立: 明示的な役割（split.parties = 新しく立った国）の国それぞれに祖を置く。役割の記録がない古い保存では生やさない
      if (!e.split) return;
      const f = factId(e.kind === 'civilwar' ? '自立した勢力の数' : '分立した新しい国');
      for (const p of e.split.parties) {
        const seat = capitalAt(p, e.year);
        push(k, e, 'warlord', p, e.kind === 'civilwar' ? `継承争いの内戦で${h.polities[e.split.from]?.name ?? '元の国'}から分立` : `中央崩壊で${h.polities[e.split.from]?.name ?? '元の国'}から地方政権が分立`, f ? [f] : [], seat >= 0 ? seat : e.province, `${k}:${p}`);
      }
    } else if (e.kind === 'annex' || e.kind === 'fall' || e.kind === 'war') {
      // 征服者: 明示的な勝者（outcome.winner）だけ。配列の位置では決めない。同じ国では 100 年に 1 人
      const o = e.outcome;
      if (!o) return;
      let why = '';
      let deps: string[] = [];
      if (e.kind === 'war') {
        // 戦争: 勝者と獲得州を、移転の向き・獲得側別の計算値で確かめてから語る
        const g = verifiedGain(h, e);
        if (!g || g.gained.length < CONQUEST_MIN_PROVINCES) return;
        why = `戦争に勝ち、講和と併合で${h.polities[g.loser]?.name ?? '敗者'}から ${g.gained.length} 州を得た（移転の向きと州の一覧は計算値 ${g.factId} と前の記録で確認）`;
        deps = [g.factId];
      } else if (e.kind === 'fall') {
        const capBy = factId('首都を占領した国', `polity:${o.loser},polity:${o.winner}`);
        const left = factId('首都を失った後の残りの領土', `polity:${o.loser}`);
        if (o.how !== 'fall' || !capBy || !left) return;
        why = `${h.polities[o.loser]?.name ?? '敵国'}の首都を落とし、残る領土もなく滅んだ`;
        deps = [capBy, left];
      } else {
        const total = factId(o.how === 'submit' ? '小国の州数' : '移転した州の総数', o.how === 'submit' ? `polity:${o.loser}` : `polity:${o.winner}`);
        if (!total) return;
        why = o.how === 'submit' ? `勝ちの勢いで、隣の小国${h.polities[o.loser]?.name ?? ''}（${o.gained.length} 州）を服属させた` : `戦争の講和の後、${h.polities[o.loser]?.name ?? '敵国'}を併合した`;
        deps = [total];
      }
      const last = conquests.get(o.winner);
      if (last !== undefined && e.year - last < 100) return;
      conquests.set(o.winner, e.year);
      push(k, e, 'conqueror', o.winner, why, deps, e.province, `${k}`);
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
