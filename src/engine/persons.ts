// 人物: 建国者・征服者・独立の指導者・地方政権の祖・宗教の開祖を、年代記の出来事（因果）から生やす。
//
// 人物は、計算した出来事に「代表者」を置いたもの（架空）。人物の行動・性格・寿命は計算していない。
// 名前は、その出来事の州の民族のモデル言語の音で作る（languageModels.ts）。歴史の結果は変えない。
import { snapshotAt, type HistEvent, type History } from './history';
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

/** 戦争の講和で移った州の数（年代記の計算値から） */
const transferred = (e: HistEvent) => {
  const f = (e.facts ?? []).find((x) => x.label.startsWith('移転した州の総数'));
  return f ? f.value : 0;
};

/** 歴史は進行中に同じオブジェクトのまま伸びるので、出来事の数を鍵に作り直す */
const cache = new WeakMap<History, { n: number; list: Person[] }>();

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
  const conquests = new Map<number, number>();
  h.events.forEach((e, k) => {
    let role: PersonRole | null = null;
    let polity = -1;
    let why = '';
    if (e.kind === 'found') { role = 'founder'; polity = e.polities[0]; why = '国家の成立（国家形成の人口に達した州で国が立った）'; }
    else if (e.kind === 'secession') { role = 'rebel'; polity = e.polities[0]; why = `${h.polities[e.polities[1]]?.name ?? '旧支配国'}からの独立`; }
    else if (e.kind === 'civilwar' || e.kind === 'collapse') {
      // 分立した新しい国それぞれの祖（先頭以外の新しい国は、出来事の polities の 3 番目以降にも並ぶ）
      role = 'warlord'; polity = e.kind === 'civilwar' ? e.polities[0] : e.polities[2] ?? -1; why = e.kind === 'civilwar' ? '継承争いの内戦で分立' : '中央崩壊で地方政権が分立';
    } else if (e.kind === 'annex' || e.kind === 'fall' || (e.kind === 'war' && e.success && e.roles)) {
      // 征服者: 併合・滅亡させた国、または講和で 3 州以上を得た戦争の勝者。同じ国では 100 年に 1 人
      const a = e.kind === 'annex' ? e.polities[0] : e.kind === 'fall' ? e.polities[1] : e.roles!.attacker;
      if (a === undefined || a < 0) return;
      if (e.kind === 'war' && transferred(e) < 3) return;
      const last = conquests.get(a);
      if (last !== undefined && e.year - last < 100) return;
      conquests.set(a, e.year);
      role = 'conqueror'; polity = a; why = e.kind === 'war' ? `戦争に勝ち、講和で ${transferred(e)} 州を得た` : e.kind === 'annex' ? '敵国を併合した' : '敵国の首都を落とし、滅ぼした';
    }
    if (!role || polity < 0 || !h.polities[polity]) return;
    const culture = cultureAt(e.province, e.year);
    const nm = nameIn(`${k}`, culture);
    if (!nm) return;
    const ref = { id: `person:ev:${k}`, target: `polity:${polity}`, year: e.year };
    out.push({
      id: `ev:${k}`, name: nm, role, year: e.year, polity, event: k, religion: -1, culture,
      title: `${h.polities[polity].name}の${ROLE_NAME[role]}`,
      reasons: [
        claim('computed', 'earth', `${e.year} 年の出来事「${e.title}」（年代記 #${k}）: ${why}`, ref),
        claim('model', 'earth', '人物は計算した出来事に置いた代表者（架空）。人物の行動・性格・寿命は計算していない'),
        claim('model', 'earth', `名前は${culture >= 0 ? `${h.cultures[culture].name}の言葉（モデル: ${modelById(h.cultures[culture].model)?.real ?? '—'}）` : '—'}の音で作る`),
      ],
    });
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
