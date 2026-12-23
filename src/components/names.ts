// 国名・首都名の改名（表示層）。歴史の計算・根拠 ID・監査には触れず、画面に出す名前と文だけを差し替える。
// 改名は進行の保存（SessionSave.names）に入り、保存・再開・書き出しで保たれる。
// 同じ国・州かどうかは ID と「元の名前」の両方で確かめる（やり直しで別の国が同じ ID になったら当てない）
import { polityTitle, snapshotAt, type History } from '../engine/history';
import type { NameOverrides } from '../engine/historySession';
import { applyElement, modelWord, placeElement, PLACE_SENSE_NAME, type ModelLanguage, type PlaceSense } from '../engine/languageModels';
import { languageName, languageOf } from '../engine/language';
import { buildGazetteer, cityOf } from '../engine/gazetteer';
import { provinceName } from '../engine/capitals';
import { quotedTitles } from '../engine/faithNames';
import { Rng } from '../engine/random';
import { useWorldStore } from '../store/useWorldStore';

const EMPTY: NameOverrides = { polity: {}, capital: {} };

function current(): { h: History | null; names: NameOverrides } {
  const st = useWorldStore.getState();
  return { h: st.history, names: st.session?.names ?? EMPTY };
}

/** 国の表示名（改名していれば新しい名前） */
export function polityNameOf(h: History, id: number): string {
  const p = h.polities[id];
  const o = current().names.polity[id];
  return o && o.orig === p.name ? o.name : p.name;
}

/** 国の称号つきの名前（「○○王国」）。称号は計算どおり、名前の部分だけ差し替える */
export function polityTitleOf(h: History, id: number, year: number): string {
  const t = polityTitle(h, id, year);
  const p = h.polities[id];
  const o = current().names.polity[id];
  return o && o.orig === p.name && t.startsWith(p.name) ? o.name + t.slice(p.name.length) : t;
}

/** 州（都市）の表示名 */
export function cityNameOf(province: number, orig: string): string {
  const o = current().names.capital[province];
  return o && o.orig === orig ? o.name : orig;
}

// ---- 文の中の名前の差し替え（年代記の題・因果の段・根拠の文など、計算時に名前を埋め込んだ文）
const KATA = /[ァ-ヺー]/;
/** 名前の直後に続いてよい片仮名の語（称号の一部） */
const OK_AFTER = ['ハン国', '大ハン国'];
let cache: { h: History | null; names: NameOverrides | null; pairs: [string, string][] } = { h: null, names: null, pairs: [] };

function pairs(): [string, string][] {
  const { h, names } = current();
  if (cache.h === h && cache.names === names) return cache.pairs;
  const out: [string, string][] = [];
  if (h) {
    for (const [k, o] of Object.entries(names.polity)) {
      const p = h.polities[Number(k)];
      if (p && o.orig === p.name && o.name !== o.orig) out.push([o.orig, o.name]);
    }
    for (const o of Object.values(names.capital)) if (o.name !== o.orig) out.push([o.orig, o.name]);
  }
  // 長い名前から（短い名前が長い名前の一部のとき、先に長い方を当てる）
  out.sort((a, b) => b[0].length - a[0].length);
  cache = { h, names, pairs: out };
  return out;
}

/** 文の中の元の名前を新しい名前に置き換える。前後が片仮名に続く所（別の語の一部）は置き換えない */
export function applyRenames(text: string): string {
  const ps = pairs();
  if (!ps.length || !text) return text;
  let s = text;
  for (const [from, to] of ps) {
    if (!s.includes(from)) continue;
    let out = '';
    let i = 0;
    for (;;) {
      const j = s.indexOf(from, i);
      if (j < 0) break;
      const before = j > 0 ? s[j - 1] : '';
      const rest = s.slice(j + from.length);
      const okBefore = !KATA.test(before) && before !== '大';
      const okAfter = !KATA.test(rest[0] ?? '') || OK_AFTER.some((x) => rest.startsWith(x));
      out += s.slice(i, j) + (okBefore && okAfter ? to : from);
      i = j + from.length;
    }
    s = out + s.slice(i);
  }
  return s;
}

/** 文が引く出来事の題の、同じ名前の宗教を識別子つきにする（engine/faithNames.ts） */
export const sayQuotes = (text: string): string => {
  const { h } = current();
  return h ? quotedTitles(h, text) : text;
};

// ---- 候補の生成（同じ言語モデルの命名規則。乱数は表示用に分け、世界と歴史の乱数には触れない）

export interface NameCandidate {
  name: string;
  /** 語義・作り方（首都名は地名要素の意味） */
  gloss: string;
}

/** 国の言語（首都の州の民族）のモデル */
export function polityModel(h: History, id: number, year: number): { model: ModelLanguage | null; lang: string } {
  const snap = snapshotAt(h, year);
  const cap = snap.capital[id];
  const cul = cap >= 0 ? snap.culture[cap] : -1;
  if (cul < 0) return { model: null, lang: '' };
  return { model: languageOf(h, cul)?.model ?? null, lang: languageName(h, cul) };
}

/** 国名の候補（modelPolityName と同じ規則: 語根 2〜3 音節、3 割ほどで「国・土地」の地名要素を付ける） */
export function polityNameCandidates(h: History, id: number, year: number, round: number, n = 10): NameCandidate[] {
  const { model, lang } = polityModel(h, id, year);
  if (!model) return [];
  const r = new Rng(`ui-rename|polity|${h.world.params.seed}|${id}|${round}`);
  const land = model.place.land ?? [];
  const seen = new Set<string>([h.polities[id].name]);
  const out: NameCandidate[] = [];
  for (let k = 0; k < n * 6 && out.length < n; k++) {
    const root = modelWord(r, model, 2, 3);
    const el = land.length && r.next() < 0.3 ? land[Math.floor(r.next() * land.length) % land.length] : null;
    const name = el ? applyElement(root, el.form) : root;
    if (seen.has(name)) continue;
    seen.add(name);
    out.push({ name, gloss: el ? `${lang}の語根「${root}」＋地名要素「${el.form.replace('~', '…')}」『${el.gloss}』` : `${lang}の語根「${root}」` });
  }
  return out;
}

/** 首都の州の立地から、地名要素の意味の候補（州の性質。なければ町・村） */
function capitalSenses(h: History, province: number): PlaceSense[] {
  const p = h.map.provinces[province];
  const xs: PlaceSense[] = ['town'];
  if (p.riverMouth || p.coastal) xs.push('port');
  if (p.fortress >= 0.4) xs.push('fort');
  if (p.sanctuary > 0.5) xs.push('holy', 'spring');
  if (p.lakeCells.length) xs.push('lake');
  if (p.riverMouth) xs.push('ford', 'river');
  return xs;
}

/**
 * 首都名の候補: その町の今の名の言語（地名の命名と同じ。最初に住んだ民族の言語、規模で付け直した後は付け直した言語）の
 * 語根 1〜2 音節＋立地の地名要素。語義つき。year を省くと最初の名の言語
 */
export function capitalNameCandidates(h: History, province: number, round: number, n = 10, year?: number): NameCandidate[] {
  const city = cityOf(buildGazetteer(h), province, year === undefined ? undefined : snapshotAt(h, year).year);
  const cul = city?.culture ?? -1;
  const model = cul >= 0 ? languageOf(h, cul)?.model ?? null : null;
  if (!model) return [];
  const lang = languageName(h, cul);
  const senses = capitalSenses(h, province).filter((s) => model.place[s]?.length);
  if (!senses.length) return [];
  const r = new Rng(`ui-rename|capital|${h.world.params.seed}|${province}|${round}`);
  const seen = new Set<string>([provinceName(h, province, year).name]);
  const out: NameCandidate[] = [];
  for (let k = 0; k < n * 6 && out.length < n; k++) {
    const sense = senses[Math.floor(r.next() * senses.length) % senses.length];
    const el = placeElement(model, sense, r)!;
    const root = modelWord(r, model, 1, 2);
    const name = applyElement(root, el.form);
    if (seen.has(name)) continue;
    seen.add(name);
    out.push({ name, gloss: `『${el.gloss}』（${PLACE_SENSE_NAME[sense]}）: ${lang}の語根「${root}」＋地名要素「${el.form.replace('~', '…')}」` });
  }
  return out;
}
