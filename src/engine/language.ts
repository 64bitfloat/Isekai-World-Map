// 言語: 語族・系譜と音韻。歴史の計算（民族の分化）から導き、歴史の結果は変えない。
// 音韻は地球の言語学の知見で作る:
//  - 民族にモデル言語（languageModels.ts、現実の言語）が割り当てられていれば、祖語はその語族の祖語のモデル、
//    分化した言語は姉妹言語のモデルの音素目録の概略を使う（親との差は現実の姉妹言語の差で、年数から計算した変化ではない）
//  - モデルのない古い版の歴史では、祖語の音素目録は地球の言語での出現頻度（PHOIBLE の概数）に比例して選び、
//    分化した言語は親の目録から音の合流・脱落・獲得で少しずつ変わる（時間と距離が大きいほど多く変わる）
//  - 魔族と接する地域では、話者構成で変わり方が決まる（demons.ts）。接触の主体の種族が出せない音だけが対象で、
//    少数の側は同じ音素の別の発音（対応規則）で話し、出せない側が話者の大きな割合を占めると共通語の中で合流する
// 名前は後から変えられる（setLanguageNames）。
import type { History } from './history';
import { Rng } from './random';
import { claim, type Claim } from './claims';
import { modelById, modelFamilyById, type ModelLanguage } from './languageModels';
import { demonContactAt, demonSettingsVersion, MERGE_SHARE, speciesDef, speciesName, type DemonContact, type SpeciesId } from './demons';

/** 子音: 記号・出現頻度（地球の言語のうち持つ割合の概数）・唇を使うか */
const CONSONANTS: { s: string; f: number; labial?: boolean; back?: boolean }[] = [
  { s: 'm', f: 0.96, labial: true }, { s: 'k', f: 0.9 }, { s: 'j', f: 0.9 }, { s: 'p', f: 0.86, labial: true }, { s: 'w', f: 0.82, labial: true },
  { s: 'n', f: 0.78 }, { s: 't', f: 0.68 }, { s: 's', f: 0.67 }, { s: 'b', f: 0.63, labial: true }, { s: 'l', f: 0.68 },
  { s: 'h', f: 0.56 }, { s: 'g', f: 0.56 }, { s: 'ŋ', f: 0.63 }, { s: 'd', f: 0.45 }, { s: 'f', f: 0.43, labial: true },
  { s: 'r', f: 0.44 }, { s: 'tʃ', f: 0.4 }, { s: 'ʃ', f: 0.37 }, { s: 'z', f: 0.3 }, { s: 'v', f: 0.29, labial: true },
  { s: 'x', f: 0.17, back: true }, { s: 'ts', f: 0.2 }, { s: 'ɲ', f: 0.42 }, { s: 'q', f: 0.14, back: true }, { s: 'ʁ', f: 0.05, back: true },
  { s: 'ħ', f: 0.04, back: true }, { s: 'ʕ', f: 0.03, back: true }, { s: 'ʔ', f: 0.48 }, { s: 'θ', f: 0.06 }, { s: 'ɬ', f: 0.09 },
  { s: 'ɣ', f: 0.14 }, { s: 'ɰ', f: 0.02 }, { s: 'ǃ', f: 0.01 },
];
const VOWELS: { s: string; f: number; round?: boolean }[] = [
  { s: 'i', f: 0.92 }, { s: 'a', f: 0.87 }, { s: 'u', f: 0.88, round: true }, { s: 'e', f: 0.6 }, { s: 'o', f: 0.6, round: true },
  { s: 'ɛ', f: 0.37 }, { s: 'ɔ', f: 0.33, round: true }, { s: 'ə', f: 0.22 }, { s: 'ɨ', f: 0.15 }, { s: 'y', f: 0.07, round: true },
  { s: 'ɯ', f: 0.06 }, { s: 'ɤ', f: 0.03 }, { s: 'ʌ', f: 0.05 },
];
const isVowel = (s: string) => VOWELS.some((v) => v.s === s);
/** 音声記号の表（記号・地球の言語での出現頻度）。魔族語・モデル言語の検査で使う */
export const CONSONANT_TABLE: readonly { s: string; f: number }[] = CONSONANTS;
export const VOWEL_TABLE: readonly { s: string; f: number }[] = VOWELS;
/** 唇を使う子音・円唇母音（テスト・表示用） */
export const LABIAL = new Set([...CONSONANTS.filter((c) => c.labial).map((c) => c.s), ...VOWELS.filter((v) => v.round).map((v) => v.s)]);

export type Syllable = 'CV' | 'CVC' | 'CCVC';
export interface Phonology {
  consonants: string[];
  vowels: string[];
  syllable: Syllable;
  /** 魔族との接触（交易・共住・魔族主体。接触がない・敵対なら null） */
  contact: DemonContact | null;
  /** 接触の主体の種族ごとの対応規則（merged = 共通語で合流した。false なら魔族の側の発音の違いだけ） */
  rules: { species: SpeciesId; from: string; to: string; how: string; merged: boolean; approx?: boolean }[];
  /** 親の言語から受け継いだ合流（表示用の文字列） */
  inherited?: string[];
  /**
   * 祖先の言語で起きた合流をすべて受け継いだ一覧（ループ 6 の P2-12: 孫の世代以降にも伝える）。
   * 親の受け継いだ合流（inheritedMerges）と、親自身の接触で起きた合流（rules の merged）の和
   */
  inheritedMerges?: { from: string; to: string }[];
  /** 共通語が第六感の言語（マナの揺らぎで意図を伝える。架空） */
  manaSense: boolean;
  /** 親の言語から変わった音（獲得 +、脱落 −） */
  changes: string[];
  /** 理由（主張の種類つき） */
  reasons: Claim[];
}

export interface LanguageInfo {
  /** 言語名（民族名から。架空の名前） */
  name: string;
  family: number;
  familyName: string;
  /** 祖から自分までの系譜（民族 id） */
  lineage: number[];
  phonology: Phonology;
  /** モデル言語（現実の言語。表示は「モデル: ○○語」。古い版の歴史では null） */
  model: ModelLanguage | null;
  /** モデル言語の語族（現実の語族） */
  modelFamily: string | null;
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

/** 言語のキャッシュ（魔族の設定を変えたら作り直す） */
const cache = new WeakMap<History, { v: number; m: Map<number, Phonology> }>();

/** 歴史用シード（古い歴史の値にはないので世界のシード） */
const seedOf = (h: History) => h.historySeed || String(h.world.params.seed);

/** モデル言語の目録を、このアプリの音声記号の範囲に絞る */
const knownCons = (xs: readonly string[]) => xs.filter((s) => CONSONANTS.some((c) => c.s === s));
const knownVow = (xs: readonly string[]) => {
  const v = xs.filter((s) => VOWELS.some((x) => x.s === s));
  for (const x of ['i', 'a', 'u']) if (!v.includes(x) && v.length < 3) v.push(x);
  return v;
};

/** 祖語: モデル言語（現実の語族の祖語・保守的な古い言語）の音素目録の概略 */
function protoFromModel(m: ModelLanguage): Phonology {
  const consonants = knownCons(m.consonants);
  const vowels = knownVow(m.vowels);
  return {
    consonants, vowels, syllable: m.syllable, contact: null, rules: [], manaSense: false, changes: [],
    reasons: [
      claim('model', 'earth', `祖語の音は、モデル言語（${m.real}。${modelFamilyById(m.family)?.real ?? ''}）の音素目録の概略（このアプリの音声記号に写した近似。方言差・異音は省く）`),
      claim('computed', 'earth', `子音 ${consonants.length}・母音 ${vowels.length}・音節 ${m.syllable}・語順 ${m.wordOrder}（地球の言語の中央値は子音 21・母音 5 前後）`),
    ],
  };
}

function proto(seed: string, family: number): Phonology {
  const r = new Rng(`${seed}|lang|${family}`);
  // 頻度に比例して選ぶ（地球の言語の子音は 20 前後、母音は 5 前後が多い）
  const consonants = CONSONANTS.filter((c) => r.next() < Math.min(0.98, c.f * 1.35)).map((c) => c.s);
  const vowels = VOWELS.filter((v) => r.next() < v.f * 0.9).map((v) => v.s);
  for (const v of ['i', 'a', 'u']) if (!vowels.includes(v)) vowels.push(v);
  const u = r.next();
  const syllable: Syllable = u < 0.3 ? 'CV' : u < 0.8 ? 'CVC' : 'CCVC';
  return {
    consonants, vowels, syllable, contact: null, rules: [], manaSense: false, changes: [],
    reasons: [
      claim('model', 'earth', `祖語の音は、地球の言語での出現頻度に比例して選ぶ（/m/ /k/ /i/ /a/ はほぼどの言語にもあり、/q/ /ʕ/ はまれ）`),
      claim('computed', 'earth', `子音 ${consonants.length}・母音 ${vowels.length}・音節 ${syllable}（地球の言語の中央値は子音 21・母音 5 前後）`),
    ],
  };
}

/** 接触の主体の種族が出せない音について、対応規則（少数の側の発音）か合流（共通語の変化）を決める（テストでも使う） */
export function applyContact(ph: Phonology, dc: DemonContact): Phonology {
  if (dc.mode === 'none' || dc.mode === 'hostile') {
    return dc.mode === 'hostile' ? { ...ph, reasons: [...ph.reasons, ...dc.reasons, claim('model', 'earth', '敵対する相手とは言葉を交わす場がなく、音は変わらない')] } : ph;
  }
  const changes = [...ph.changes];
  // 魔族主体で第六感の言語を使う社会では、人の言葉は少数の側の言葉として残り、合流は起きない
  const spokenCommon = dc.register === 'spoken';
  // 規則は、接触前の目録に対して全種族ぶんを同時に当てる（種族を処理する順番に依らない。合流の結果にさらに規則を当てて連鎖させない）。
  // 同じ音を複数の種族が別の音にするときは、話者の割合が大きい種族の音に合流し、他の種族の規則は発音の違いとして残す
  const shareOf = (sp: SpeciesId) => dc.demonShare * (dc.species.find((x) => x.id === sp)?.share ?? 0);
  const partners = [...new Set(dc.partners)].sort((a, b) => shareOf(b) - shareOf(a) || (a < b ? -1 : a > b ? 1 : 0));
  const rules: Phonology['rules'] = [];
  const winner = new Map<string, string>();
  for (const sp of partners) {
    const merge = spokenCommon && shareOf(sp) >= MERGE_SHARE;
    for (const r of speciesDef(sp).rules) {
      const inv = isVowel(r.from) ? ph.vowels : ph.consonants;
      if (!inv.includes(r.from) || rules.some((x) => x.species === sp && x.from === r.from)) continue;
      const m = merge && !winner.has(r.from);
      if (m) winner.set(r.from, r.to);
      rules.push({ species: sp, from: r.from, to: r.to, how: r.how, merged: m, ...(r.approx ? { approx: true } : {}) });
    }
  }
  const mapInv = (inv: string[]) => {
    const out: string[] = [];
    for (const s of inv) { const t = winner.get(s) ?? s; if (!out.includes(t)) out.push(t); }
    return out;
  };
  const cons = mapInv(ph.consonants), vow = mapInv(ph.vowels);
  for (const [f, t] of winner) changes.push(`${f}→${t}`);
  // 表示と比較のために順番を正規化する（種族・音の順）
  rules.sort((a, b) => (a.species < b.species ? -1 : a.species > b.species ? 1 : a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  const merged = rules.filter((r) => r.merged), kept = rules.filter((r) => !r.merged);
  const reasons: Claim[] = [...ph.reasons, ...dc.reasons];
  if (dc.partners.length) {
    reasons.push(claim('premise', 'fictional', `接触の主体: ${dc.partners.map((s) => `${speciesName(s)}（${speciesDef(s).form}）`).join('・')}`));
  }
  const sym = (r: Phonology['rules'][number]) => (r.approx ? `${r.to}（人の音声記号で近い音を仮に写したもの。同じ音ではない）` : r.to);
  if (merged.length) {
    const analogs = [...new Set(merged.map((r) => speciesDef(r.species).analog).filter((x): x is string => !!x))];
    reasons.push(claim('model', 'earth', `出せない種族が話者の ${Math.round(MERGE_SHARE * 100)}% 以上を占める音は、共通語の中で合流する: ${merged.map((r) => `${r.from}→${sym(r)}`).join(' ')}（接触前の目録に全種族の規則を同時に当てる。同じ音を複数の種族が変えるときは話者の多い種族の音。${analogs.length ? `地球の類例: ${analogs.join('、')}` : ''}）`));
  }
  if (kept.length) {
    reasons.push(claim('model', 'earth', `少数の側の発音の違いは、同じ音素の対応として残る（聞き手は同じ音と受け取る。側音化構音に似る）: ${kept.map((r) => `${speciesName(r.species)}は ${r.from} を ${sym(r)}（${r.how}）`).join('、')}`));
  }
  if (dc.partners.length) {
    reasons.push(claim('model', 'fictional', `話者の割合は、魔族の発生（マナの濃さによる魔物の知性化と人の系統の変異、補充の上限）から計算した定常の比（魔族の ${Math.round(dc.demonShare * 100)}%。係数は仮置き）。魔族の人口動態や接触の歴史を計算した値ではない`));
  }
  if (!rules.length && dc.partners.length) reasons.push(claim('model', 'earth', '接触の主体の種族は人の言語の音をすべて出せるので、音は変わらない'));
  return { ...ph, consonants: cons, vowels: vow, contact: dc, rules, manaSense: dc.register === 'manaSense', changes, reasons };
}

/** 言語が子孫に伝える合流: 祖先から受け継いだ合流と、この言語の接触で起きた合流（同じ音は先に起きた方） */
export function mergesOf(ph: Phonology): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [...(ph.inheritedMerges ?? [])];
  for (const r of ph.rules) if (r.merged && !out.some((x) => x.from === r.from)) out.push({ from: r.from, to: r.to });
  return out;
}

export function phonologyOf(h: History, culture: number): Phonology {
  let cc = cache.get(h);
  if (!cc || cc.v !== demonSettingsVersion) { cc = { v: demonSettingsVersion, m: new Map() }; cache.set(h, cc); }
  const m = cc.m;
  const hit = m.get(culture);
  if (hit) return hit;
  const c = h.cultures[culture];
  const model = modelById(c.model);
  let ph: Phonology;
  if (c.parent < 0) ph = model ? protoFromModel(model) : proto(seedOf(h), c.family);
  else if (model) {
    // 分化した言語: 姉妹言語のモデルの目録を当てる。親との差は、現実の姉妹言語の差をモデルにしたもの（隔たりの年数から計算した変化ではない）
    const par = phonologyOf(h, c.parent);
    const inheritedRules = mergesOf(par);
    const inherited = inheritedRules.map((x) => `${x.from}→${x.to}`);
    // 親の言語で起きた合流は受け継ぐ（子孫の言語は親の音変化を引き継ぐ）
    const mapMerged = (inv: string[]) => {
      const out: string[] = [];
      for (const s of inv) { const t = inheritedRules.find((x) => x.from === s)?.to ?? s; if (!out.includes(t)) out.push(t); }
      return out;
    };
    const cons = mapMerged(knownCons(model.consonants));
    const vow = mapMerged(knownVow(model.vowels));
    const changes = [...cons.filter((s) => !par.consonants.includes(s)).map((s) => `+${s}`), ...par.consonants.filter((s) => !cons.includes(s)).map((s) => `−${s}`)];
    const years = Math.max(0, c.founded - h.cultures[c.parent].founded);
    ph = {
      consonants: cons, vowels: vow, syllable: model.syllable, contact: null, rules: [], manaSense: false, changes,
      reasons: [
        claim('computed', 'earth', `${h.cultures[c.parent].name}から ${years} 年の隔たりで分化`),
        claim('model', 'earth', `音は姉妹言語のモデル（${model.real}）の目録の概略。親の言語との差: ${changes.length ? changes.join(' ') : 'なし'}（現実の姉妹言語の差を当てたもので、隔たりの年数から計算した変化ではない）`),
        ...(inherited.length ? [claim('computed', 'fictional', `親の${h.cultures[c.parent].name}の言葉（とその祖先の言葉）で魔族との接触により起きた合流（${inherited.join(' ')}）を受け継ぐ`)] : []),
      ],
      inherited, inheritedMerges: inheritedRules,
    };
  } else {
    const par = phonologyOf(h, c.parent);
    const inheritedRules = mergesOf(par);
    const inherited = inheritedRules.map((x) => `${x.from}→${x.to}`);
    const r = new Rng(`${seedOf(h)}|lang-change|${culture}`);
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
      // 親の言語で起きた合流は受け継ぐ（地球でも、子孫の言語は親の音変化を引き継ぐ）
      consonants: cons, vowels: vow, syllable: par.syllable, contact: null, rules: [], manaSense: false, changes,
      reasons: [
        claim('computed', 'earth', `${h.cultures[c.parent].name}から ${years} 年の隔たりで分化`),
        claim('model', 'earth', `音変化は千年あたり 2〜3 音（脱落はまれな音ほど起きやすい）: ${changes.length ? changes.join(' ') : '変化なし'}`),
        ...(inherited.length ? [claim('computed', 'fictional', `親の${h.cultures[c.parent].name}の言葉（とその祖先の言葉）で魔族との接触により起きた合流（${inherited.join(' ')}）を受け継ぐ`)] : []),
      ],
      inherited, inheritedMerges: inheritedRules,
    };
  }
  ph = applyContact(ph, demonContactAt(h, c.origin));
  m.set(culture, ph);
  return ph;
}

export function languageOf(h: History, culture: number): LanguageInfo | null {
  if (culture < 0 || !h.cultures[culture]) return null;
  const c = h.cultures[culture];
  const model = modelById(c.model);
  return {
    name: languageName(h, culture), family: c.family, familyName: familyName(h, c.family), lineage: lineageOf(h, culture), phonology: phonologyOf(h, culture),
    model, modelFamily: model ? modelFamilyById(model.family)?.real ?? null : null,
  };
}

/** 語族の色: 祖の民族の色 */
export function familyColor(h: History, family: number): [number, number, number] {
  const r = familyRoot(h, family);
  return r >= 0 ? h.cultures[r].color : [128, 128, 128];
}
