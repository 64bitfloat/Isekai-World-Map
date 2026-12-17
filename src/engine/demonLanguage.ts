// 魔族語: 既存の人工言語を当てず、種族ごとの発声の制約から使える音素を導き、地名の命名法だけを軽く作る。
//
// 設定（架空）: 魔族の発声器官は種族ごと（demons.ts の形態）。どの音が出せないかは形態で決まる。
//   「魔族には唇がない」のではなく、例えばくちばしのある翼人は両唇の破裂音が出せず、くちばしを打ち合わせる音で代わりにする。
//   代わりの音（くちばし打ち・吸着音・側面の音など）は、人の言葉の同じ音素に対応しうる（接触言語の対応規則）。
// モデル（地球の知見）:
//  - 音素目録は、地球の言語でよく使われる音（出現頻度の高い音）から、その種族が出せない音を除き、代わりの音を加えたもの
//  - 語族的な流動: 種族の生息地のまとまり（州のつながり）ごとに言語が分かれ、源郷（最大のまとまり）から遠いほど
//    多くの音が変わる（千 km あたり約 1 音。距離とともに差が増えるという方言連続体の傾向だけを借りた仮置きで、速さの数値に地球の知見の根拠はない）。変わっても、出せない音は獲得しない
//  - 単語・文法は作らない。地名は「語根 + 種族の住まいを表す語」で作る
//  - 声で話せない種族（声帯も共鳴腔もない形態）は声の言語を持たず、マナの濃い土地では第六感の言語で話す。地名は人が意味を訳して呼ぶ
// 話者の分布は demons.ts の魔族の発生（マナの濃さによる知性化と人間型変異の 2 系統、補充の上限）から。魔族の人口動態や移住の歴史は計算していない。
import type { History } from './history';
import { Rng } from './random';
import { claim, type Claim } from './claims';
import { COEXIST_SHARE, MANA_SENSE_INDEX, demonContactAt, demonSettingsVersion, speciesDef, speciesName, SPECIES_BASE, type SpeciesId } from './demons';
import { CONSONANT_TABLE, VOWEL_TABLE } from './language';
import { getGrid } from './sphere';

export interface DemonLanguage {
  id: string;
  species: SpeciesId;
  /** 言語名（架空） */
  name: string;
  /** 源郷の言語（自分が源郷なら null） */
  parent: string | null;
  /** 声で話すか（false = 第六感の言語・身振り） */
  voiced: boolean;
  /** 第六感の言語も使う（マナ指数が閾値以上の土地） */
  manaSense: boolean;
  consonants: string[];
  vowels: string[];
  /** 人の言葉にない、種族の代わりの音（人の音声記号で仮に写したもの） */
  special: string[];
  /** 源郷の言語から変わった音 */
  changes: string[];
  /** 話される州（生息地のまとまり） */
  provinces: number[];
  /** 源郷からの距離 [km]（源郷は 0） */
  distanceKm: number;
  /** 地名の命名法と例 */
  naming: { rule: string; examples: string[] };
  reasons: Claim[];
}

/** 種族の住まいを表す語の意味（地名の後ろに付ける） */
const DWELLING: Record<SpeciesId, string> = {
  avian: '崖の営巣地', serpent: '沼の巣穴', beast: '群れの縄張り', insect: '塚', ogre: '里',
};

/** 音声記号 → カタカナ（母音 a i u e o の段）。人の言葉にない音は近い音で仮に写す */
const KANA: Record<string, [string, string, string, string, string]> = {
  k: ['カ', 'キ', 'ク', 'ケ', 'コ'], g: ['ガ', 'ギ', 'グ', 'ゲ', 'ゴ'], s: ['サ', 'シ', 'ス', 'セ', 'ソ'], z: ['ザ', 'ジ', 'ズ', 'ゼ', 'ゾ'],
  t: ['タ', 'ティ', 'トゥ', 'テ', 'ト'], d: ['ダ', 'ディ', 'ドゥ', 'デ', 'ド'], n: ['ナ', 'ニ', 'ヌ', 'ネ', 'ノ'], h: ['ハ', 'ヒ', 'フ', 'ヘ', 'ホ'],
  b: ['バ', 'ビ', 'ブ', 'ベ', 'ボ'], p: ['パ', 'ピ', 'プ', 'ペ', 'ポ'], m: ['マ', 'ミ', 'ム', 'メ', 'モ'], j: ['ヤ', 'イ', 'ユ', 'イェ', 'ヨ'],
  r: ['ラ', 'リ', 'ル', 'レ', 'ロ'], l: ['ラ', 'リ', 'ル', 'レ', 'ロ'], w: ['ワ', 'ウィ', 'ウ', 'ウェ', 'ウォ'], f: ['ファ', 'フィ', 'フ', 'フェ', 'フォ'],
  v: ['ヴァ', 'ヴィ', 'ヴ', 'ヴェ', 'ヴォ'], 'ʃ': ['シャ', 'シ', 'シュ', 'シェ', 'ショ'], 'tʃ': ['チャ', 'チ', 'チュ', 'チェ', 'チョ'], ts: ['ツァ', 'ツィ', 'ツ', 'ツェ', 'ツォ'],
  x: ['ハ', 'ヒ', 'フ', 'ヘ', 'ホ'], 'ɣ': ['ガ', 'ギ', 'グ', 'ゲ', 'ゴ'], q: ['カ', 'キ', 'ク', 'ケ', 'コ'], 'ʁ': ['ラ', 'リ', 'ル', 'レ', 'ロ'],
  'ħ': ['ハ', 'ヒ', 'フ', 'ヘ', 'ホ'], 'ʕ': ['ア', 'イ', 'ウ', 'エ', 'オ'], 'ʔ': ['ア', 'イ', 'ウ', 'エ', 'オ'], 'θ': ['サ', 'シ', 'ス', 'セ', 'ソ'],
  'ɬ': ['シャ', 'シ', 'シュ', 'シェ', 'ショ'], 'ŋ': ['ンガ', 'ンギ', 'ング', 'ンゲ', 'ンゴ'], 'ɲ': ['ニャ', 'ニ', 'ニュ', 'ニェ', 'ニョ'], 'ɰ': ['ワ', 'ウィ', 'ウ', 'ウェ', 'ウォ'],
  'ǃ': ['ッカ', 'ッキ', 'ック', 'ッケ', 'ッコ'],
};
const VOWEL_ROW: Record<string, number> = { a: 0, i: 1, u: 2, 'ɯ': 2, y: 2, 'ə': 2, 'ɨ': 2, e: 3, 'ɛ': 3, o: 4, 'ɔ': 4, 'ɤ': 4, 'ʌ': 4 };

/** 音素の並び（子音 + 母音の音節）をカタカナに写す */
export function kanaOf(syllables: { c: string; v: string }[]): string {
  const s = syllables.map(({ c, v }) => (KANA[c] ?? KANA.k)[VOWEL_ROW[v] ?? 0]).join('');
  return s.replace(/^ッ/, '');
}

/** 地球の言語でよく使われる音（出現頻度 0.3 以上の子音、0.3 以上の母音）: 魔族語の目録の出発点 */
const COMMON_CONS = CONSONANT_TABLE.filter((c) => c.f >= 0.3).map((c) => c.s);
const COMMON_VOW = VOWEL_TABLE.filter((v) => v.f >= 0.3).map((v) => v.s);

/** 種族の祖の音素目録: よく使われる音から出せない音を除き、代わりの音を加える */
export function speciesInventory(sp: SpeciesId): { consonants: string[]; vowels: string[]; special: string[]; banned: string[] } {
  const def = speciesDef(sp);
  const banned = def.rules.map((r) => r.from);
  const isV = (s: string) => VOWEL_TABLE.some((v) => v.s === s);
  const cons = COMMON_CONS.filter((s) => !banned.includes(s));
  const vow = COMMON_VOW.filter((s) => !banned.includes(s));
  const special: string[] = [];
  for (const r of def.rules) {
    // 代わりの音が、別の規則で出せない音になっていることはない（形態の設定の整合）
    if (banned.includes(r.to)) continue;
    const inv = isV(r.to) ? vow : cons;
    if (!inv.includes(r.to)) {
      inv.push(r.to);
      if (r.approx || (!COMMON_CONS.includes(r.to) && !COMMON_VOW.includes(r.to))) special.push(r.to);
    }
  }
  return { consonants: cons, vowels: vow, special: [...new Set(special)], banned };
}

const cache = new WeakMap<History, { v: number; list: DemonLanguage[] }>();

/** 世界の魔族語（人と言葉を交わす魔族の、生息地のまとまりごと）。今の魔族の設定で計算する */
export function demonLanguages(h: History): DemonLanguage[] {
  const hit = cache.get(h);
  if (hit && hit.v === demonSettingsVersion) return hit.list;
  const seed = h.historySeed || String(h.world.params.seed);
  const P = h.map.provinces;
  const g = getGrid();
  const km = (a: number, b: number) => {
    const ca = P[a].center, cb = P[b].center;
    const dot = g.vx[ca] * g.vx[cb] + g.vy[ca] * g.vy[cb] + g.vz[ca] * g.vz[cb];
    return Math.acos(Math.max(-1, Math.min(1, dot))) * 6371;
  };
  const out: DemonLanguage[] = [];
  for (const base of SPECIES_BASE) {
    const sp = base.id;
    const def = speciesDef(sp);
    // 話される州: 共住・魔族主体の州で、その種族が接触の主体（魔族のうち 15% 以上）
    const home = new Uint8Array(P.length);
    for (let i = 0; i < P.length; i++) {
      const c = demonContactAt(h, i);
      if (c.demonShare >= COEXIST_SHARE && c.partners.includes(sp)) home[i] = 1;
    }
    // 州のつながり（陸・海の隣接）でまとまりに分ける
    const comp = new Int32Array(P.length).fill(-1);
    const groups: number[][] = [];
    for (let s = 0; s < P.length; s++) {
      if (!home[s] || comp[s] >= 0) continue;
      const q = [s];
      comp[s] = groups.length;
      for (let k = 0; k < q.length; k++) for (const l of P[q[k]].links) if (home[l.to] && comp[l.to] < 0) { comp[l.to] = groups.length; q.push(l.to); }
      groups.push(q.sort((a, b) => a - b));
    }
    if (!groups.length) continue;
    // 源郷: 最大のまとまり（同じ大きさなら州の番号の小さい方）
    groups.sort((a, b) => b.length - a.length || a[0] - b[0]);
    const inv = speciesInventory(sp);
    const r0 = new Rng(`${seed}|demonlang|${sp}`);
    const word = (r: Rng, cons: string[], vows: string[], n: number) => kanaOf(Array.from({ length: n }, () => ({ c: cons[Math.floor(r.next() * cons.length)], v: vows[Math.floor(r.next() * vows.length)] })));
    const protoId = `${sp}:0`;
    groups.forEach((grp, k) => {
      const id = `${sp}:${k}`;
      const r = k === 0 ? r0 : new Rng(`${seed}|demonlang|${id}`);
      const d = k === 0 ? 0 : Math.min(...grp.map((i) => Math.min(...groups[0].map((j) => km(i, j)))));
      // 分化: 源郷から千 km あたり約 1 音（根拠のない仮置きの速さ。上限 5）。出せない音は獲得しない
      const nChange = k === 0 ? 0 : Math.min(5, Math.round(d / 1000 + r.next()));
      const cons = [...inv.consonants];
      const changes: string[] = [];
      for (let m = 0; m < nChange; m++) {
        if (r.next() < 0.6 && cons.length > 8) {
          const cands = cons.filter((s) => !inv.special.includes(s));
          const lost = cands[Math.floor(r.next() * cands.length)];
          if (lost) { cons.splice(cons.indexOf(lost), 1); changes.push(`−${lost}`); }
        } else {
          const cands = CONSONANT_TABLE.filter((c) => !cons.includes(c.s) && !inv.banned.includes(c.s) && KANA[c.s]).map((c) => c.s);
          if (!cands.length) continue;
          const got = cands[Math.floor(r.next() * cands.length)];
          cons.push(got);
          changes.push(`+${got}`);
        }
      }
      const vows = inv.vowels.length ? inv.vowels : ['a'];
      const mana = grp.reduce((a, i) => a + demonContactAt(h, i).mana, 0) / grp.length;
      // 声の言語がない種族（発声できない）には音節の名前を付けない: 人が意味で呼ぶ名前にする（ループ 6 の P2-13）
      const name = def.voiced
        ? `${word(r, cons, vows, 2)}語`
        : `${speciesName(sp)}の${mana >= MANA_SENSE_INDEX ? '第六感の言葉' : '身振りと合図'}${k === 0 ? '' : `（第 ${k + 1} のまとまり）`}（声の名前はなく、人が意味で呼ぶ）`;
      const dwelling = word(new Rng(`${seed}|demonlang|${id}|dwelling`), cons, vows, 2);
      const examples = def.voiced
        ? Array.from({ length: 3 }, () => `${word(r, cons, vows, r.int(1, 2))}${dwelling}`)
        : Array.from({ length: 3 }, (_, e) => `${['北', '深い', '古い'][e]}${DWELLING[sp]}（意味を人の言葉に訳した呼び名）`);
      const reasons: Claim[] = [
        claim('premise', 'fictional', `${speciesName(sp)}の発声器官: ${def.form}`),
        def.voiced
          ? claim('model', 'earth', `音素目録 = 地球の言語でよく使われる音（出現頻度 30% 以上）から、出せない音（${inv.banned.join(' ') || 'なし'}）を除き、代わりの音（${inv.special.join(' ') || 'なし'}）を加えたもの`)
          : claim('premise', 'fictional', '声帯も声の共鳴腔もないので声の言語はない。マナの濃い土地では第六感の言語で、薄い土地では身振りと合図で通じ合う'),
        claim('computed', 'fictional', `話される州 ${grp.length}（共住・魔族主体の州で、${speciesName(sp)}が魔族の 15% 以上を占める州のつながり）。平均マナ指数 ${mana.toFixed(2)}`),
        ...(k === 0 ? [claim('model', 'fictional', '最大のまとまりを源郷の言語とする（移住の歴史は計算していない: 仮置き）')]
          : [claim('computed', 'fictional', `源郷のまとまりから約 ${Math.round(d / 100) * 100} km`), claim('model', 'earth', `源郷から千 km あたり約 1 音が変わる（仮置き: 離れるほど差が増えるという方言連続体の傾向だけを借りたもので、千 km あたり 1 音という速さに地球の知見の根拠はない。上限 5）: ${changes.join(' ') || '変化なし'}。出せない音は獲得しない`)]),
      ];
      out.push({
        id, species: sp, name, parent: k === 0 ? null : protoId, voiced: def.voiced, manaSense: mana >= MANA_SENSE_INDEX,
        consonants: def.voiced ? cons : [], vowels: def.voiced ? vows : [], special: def.voiced ? inv.special : [], changes, provinces: grp, distanceKm: d,
        naming: def.voiced
          ? { rule: `語根 + 「${dwelling}」（『${DWELLING[sp]}』）`, examples }
          : { rule: '声の名前はない。人は意味を訳して呼ぶ', examples },
        reasons,
      });
    });
  }
  cache.set(h, { v: demonSettingsVersion, list: out });
  return out;
}
