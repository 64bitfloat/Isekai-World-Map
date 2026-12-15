// 言語: 語族・系譜と音韻。歴史の計算（民族の分化）から導き、歴史の結果は変えない。
// 音韻は地球の言語学の知見で作る:
//  - 祖語の音素目録は、地球の言語での出現頻度（PHOIBLE の概数）に比例して選ぶ（/m/ /k/ /i/ /a/ はほぼ普遍、/q/ /ʕ/ はまれ）
//  - 分化した言語は、親の目録から音の合流・脱落・獲得で少しずつ変わる（時間と距離が大きいほど多く変わる）
//  - 魔族と共存する地域では、両者が発音できる音だけの体系に収束した接触言語が生まれる
//    （地球のピジン・クレオールは、話し手どうしに共通の音に寄り、音節も単純な CV に寄る傾向がある）
// 魔族の発音器官（唇がなく、口蓋垂・咽頭の音が得意）は架空の設定。名前は後から変えられる（setLanguageNames）。
import type { History } from './history';
import { Rng } from './random';
import type { Claim } from './nationTraits';

/** 子音: 記号・出現頻度（地球の言語のうち持つ割合の概数）・唇を使うか */
const CONSONANTS: { s: string; f: number; labial?: boolean; back?: boolean }[] = [
  { s: 'm', f: 0.96, labial: true }, { s: 'k', f: 0.9 }, { s: 'j', f: 0.9 }, { s: 'p', f: 0.86, labial: true }, { s: 'w', f: 0.82, labial: true },
  { s: 'n', f: 0.78 }, { s: 't', f: 0.68 }, { s: 's', f: 0.67 }, { s: 'b', f: 0.63, labial: true }, { s: 'l', f: 0.68 },
  { s: 'h', f: 0.56 }, { s: 'g', f: 0.56 }, { s: 'ŋ', f: 0.63 }, { s: 'd', f: 0.45 }, { s: 'f', f: 0.43, labial: true },
  { s: 'r', f: 0.44 }, { s: 'tʃ', f: 0.4 }, { s: 'ʃ', f: 0.37 }, { s: 'z', f: 0.3 }, { s: 'v', f: 0.29, labial: true },
  { s: 'x', f: 0.17, back: true }, { s: 'ts', f: 0.2 }, { s: 'ɲ', f: 0.42 }, { s: 'q', f: 0.14, back: true }, { s: 'ʁ', f: 0.05, back: true },
  { s: 'ħ', f: 0.04, back: true }, { s: 'ʕ', f: 0.03, back: true }, { s: 'ʔ', f: 0.48 }, { s: 'θ', f: 0.06 }, { s: 'ɬ', f: 0.09 },
];
const VOWELS: { s: string; f: number; round?: boolean }[] = [
  { s: 'i', f: 0.92 }, { s: 'a', f: 0.87 }, { s: 'u', f: 0.88, round: true }, { s: 'e', f: 0.6 }, { s: 'o', f: 0.6, round: true },
  { s: 'ɛ', f: 0.37 }, { s: 'ɔ', f: 0.33, round: true }, { s: 'ə', f: 0.22 }, { s: 'ɨ', f: 0.15 }, { s: 'y', f: 0.07, round: true },
];
/** 魔族が発音できない音（架空: 唇がない → 唇音・円唇母音が出せない） */
const DEMON_CANNOT = (s: string) => CONSONANTS.find((c) => c.s === s)?.labial || VOWELS.find((v) => v.s === s)?.round;

export type Syllable = 'CV' | 'CVC' | 'CCVC';
export interface Phonology {
  consonants: string[];
  vowels: string[];
  syllable: Syllable;
  /** 魔族との接触言語 */
  contact: boolean;
  /** 親の言語から変わった音（獲得 +、脱落 −） */
  changes: string[];
  /** 理由（主張の種類つき） */
  reasons: Claim[];
}

export interface LanguageInfo {
  /** 言語名（民族名から） */
  name: string;
  family: number;
  familyName: string;
  /** 祖から自分までの系譜（民族 id） */
  lineage: number[];
  phonology: Phonology;
}

let NAMES: Record<string, string> = {};
/** 言語名・語族名の上書き（キー: `lang:民族 id` / `family:語族 id`） */
export function setLanguageNames(names: Record<string, string>): void { NAMES = { ...names }; }

const stem = (cultureName: string) => cultureName.replace(/人$/, '');
export function languageName(h: History, culture: number): string {
  return NAMES[`lang:${culture}`] || `${stem(h.cultures[culture].name)}語`;
}
/** 語族の祖（同じ語族で、親のない最初の民族） */
export function familyRoot(h: History, family: number): number {
  const c = h.cultures.find((x) => x.family === family && x.parent < 0) ?? h.cultures.find((x) => x.family === family);
  return c ? c.id : -1;
}
export function familyName(h: History, family: number): string {
  const r = familyRoot(h, family);
  return NAMES[`family:${family}`] || (r >= 0 ? `${stem(h.cultures[r].name)}語族` : '不明の語族');
}
export function lineageOf(h: History, culture: number): number[] {
  const out: number[] = [];
  for (let c = culture; c >= 0 && out.length < 50; c = h.cultures[c].parent) out.unshift(c);
  return out;
}

/** 魔族と共存する土地の条件（魔性生物量・攻撃性。仮置き） */
export const CONTACT_BIOMASS = 5;
export const CONTACT_AGGRESSION = 0.25;
/** 魔族と共存する土地: 魔性生物が多く、攻撃性が低い（架空の要素の計算値で判定） */
export function demonContact(h: History, culture: number): { contact: boolean; biomass: number; aggression: number } {
  const c = h.map.provinces[h.cultures[culture].origin]?.center ?? 0;
  const biomass = h.world.monsters.magicBiomass[c];
  const aggression = h.world.monsters.aggression[c];
  return { contact: biomass >= CONTACT_BIOMASS && aggression < CONTACT_AGGRESSION, biomass, aggression };
}

const cache = new WeakMap<History, Map<number, Phonology>>();

function proto(seed: string, family: number): Phonology {
  const r = new Rng(`${seed}|lang|${family}`);
  // 頻度に比例して選ぶ（地球の言語の子音は 20 前後、母音は 5 前後が多い）
  const consonants = CONSONANTS.filter((c) => r.next() < Math.min(0.98, c.f * 1.35)).map((c) => c.s);
  const vowels = VOWELS.filter((v) => r.next() < v.f * 0.9).map((v) => v.s);
  for (const v of ['i', 'a', 'u']) if (!vowels.includes(v)) vowels.push(v);
  const u = r.next();
  const syllable: Syllable = u < 0.3 ? 'CV' : u < 0.8 ? 'CVC' : 'CCVC';
  return {
    consonants, vowels, syllable, contact: false, changes: [],
    reasons: [
      { kind: 'model', text: `祖語の音は、地球の言語での出現頻度に比例して選ぶ（/m/ /k/ /i/ /a/ はほぼどの言語にもあり、/q/ /ʕ/ はまれ）` },
      { kind: 'fact', text: `子音 ${consonants.length}・母音 ${vowels.length}・音節 ${syllable}（地球の言語の中央値は子音 21・母音 5 前後）` },
    ],
  };
}

export function phonologyOf(h: History, culture: number): Phonology {
  let m = cache.get(h);
  if (!m) { m = new Map(); cache.set(h, m); }
  const hit = m.get(culture);
  if (hit) return hit;
  const c = h.cultures[culture];
  let ph: Phonology;
  if (c.parent < 0) ph = proto(String(h.world.params.seed), c.family);
  else {
    const par = phonologyOf(h, c.parent);
    const r = new Rng(`${h.world.params.seed}|lang-change|${culture}`);
    const years = Math.max(0, c.founded - h.cultures[c.parent].founded);
    // 音変化の数: 千年あたり 2〜3 音（地球の語族で観察される変化の速さの概数）
    const n = Math.min(6, Math.round((years / 1000) * 2.5 + r.next()));
    const cons = [...par.consonants];
    const vow = [...par.vowels];
    const changes: string[] = [];
    for (let k = 0; k < n; k++) {
      if (r.next() < 0.55 && cons.length > 8) {
        // 脱落・合流: まれな音ほど失われやすい
        const rare = [...cons].sort((a, b) => (CONSONANTS.find((x) => x.s === a)?.f ?? 1) - (CONSONANTS.find((x) => x.s === b)?.f ?? 1));
        const lost = rare[Math.floor(r.next() * Math.min(5, rare.length))];
        cons.splice(cons.indexOf(lost), 1);
        changes.push(`−${lost}`);
      } else {
        const cand = CONSONANTS.filter((x) => !cons.includes(x.s));
        if (!cand.length) continue;
        const tot = cand.reduce((a, x) => a + x.f, 0);
        let u = r.next() * tot;
        const got = cand.find((x) => (u -= x.f) < 0) ?? cand[0];
        cons.push(got.s);
        changes.push(`+${got.s}`);
      }
    }
    ph = {
      consonants: cons, vowels: vow, syllable: par.syllable, contact: false, changes,
      reasons: [
        { kind: 'fact', text: `${h.cultures[c.parent].name}から ${years} 年の隔たりで分化` },
        { kind: 'model', text: `音変化は千年あたり 2〜3 音（脱落はまれな音ほど起きやすい）: ${changes.length ? changes.join(' ') : '変化なし'}` },
      ],
    };
  }
  const dc = demonContact(h, culture);
  if (dc.contact) {
    const lost = [...ph.consonants, ...ph.vowels].filter((s) => DEMON_CANNOT(s));
    const gained = CONSONANTS.filter((x) => x.back && !ph.consonants.includes(x.s)).map((x) => x.s);
    ph = {
      consonants: [...ph.consonants.filter((s) => !DEMON_CANNOT(s)), ...gained],
      vowels: ph.vowels.filter((s) => !DEMON_CANNOT(s)),
      syllable: 'CV',
      contact: true,
      changes: [...ph.changes, ...lost.map((s) => `−${s}`), ...gained.map((s) => `+${s}`)],
      reasons: [
        ...ph.reasons,
        { kind: 'fiction', text: `故地は魔性生物量 ${dc.biomass.toFixed(2)}・攻撃性 ${dc.aggression.toFixed(2)} で、魔族と共存する土地（魔性生物量 ≥ ${CONTACT_BIOMASS}、攻撃性 < ${CONTACT_AGGRESSION}）。魔族には唇がなく、唇音（p b m f v w）と円唇母音（u o）を出せない` },
        { kind: 'model', text: '話し手どうしに共通の音だけが残り、音節は CV に単純化する（地球のピジン・クレオールの傾向）。魔族の得意な口蓋垂・咽頭の音（q x ʁ ħ ʕ）は人も出せるので取り込まれる' },
      ],
    };
  }
  m.set(culture, ph);
  return ph;
}

export function languageOf(h: History, culture: number): LanguageInfo | null {
  if (culture < 0 || !h.cultures[culture]) return null;
  const c = h.cultures[culture];
  return { name: languageName(h, culture), family: c.family, familyName: familyName(h, c.family), lineage: lineageOf(h, culture), phonology: phonologyOf(h, culture) };
}

/** 語族の色: 祖の民族の色 */
export function familyColor(h: History, family: number): [number, number, number] {
  const r = familyRoot(h, family);
  return r >= 0 ? h.cultures[r].color : [128, 128, 128];
}
