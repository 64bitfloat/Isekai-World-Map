// 言語・宗教の総観: その年の言語（民族）と宗教の一覧と、選んだものの詳細（引き出しの「言語」「宗教」タブ）。
// 一覧 → 選択で詳細、の段階表示のためのデータを作る。数は計算値（その年のスナップショット）、教義の核はモデル（種類ごとの説明）。
import { RELIGION_KIND, snapshotAt, type History, type ReligionKind } from './history';
import { languageOf, type LanguageInfo } from './language';
import { CONTACT_LABEL } from './demons';
import { inhabitantsAt } from './demonPopulation';
import { modelFamilyById } from './languageModels';
import { claim, type Claim } from './claims';
import { faithLabel, faithOriginText } from './faithNames';

/** 話者数の意味（ループ 6 の P1-8）: 州ごとの代表の民族に、その州の全人口を割り当てた合計（概算） */
export const SPEAKERS_NOTE = '話者数は概算: 各州の代表の民族（1 州に 1 つ）に、その州の全住民（人と、共に住む魔族）を割り当てた合計。魔族は自分の種族の言葉（魔族語）と併せて州の共通の言葉を話すと見なす（魔族の数は仮置きの係数による概算）。州内の少数派は計算していない';
/** 信者数の意味: 州ごとの代表の宗教に、その州の全人口を割り当てた合計（概算） */
export const BELIEVERS_NOTE = '信者数は概算: 各州の代表の宗教（1 州に 1 つ）に、その州の人間の人口をすべて割り当てた合計（魔族は含まない）。州内の少数派・無信仰は計算していない';
/** 「国教」の意味: エンジンは首都の州の宗教を国の宗教として扱う（制度としての国教は計算していない） */
/** 言語の系譜の欄に常に出す注記（ループ 7 の P2-7）: 系譜は架空世界の中の分岐で、モデル言語（現実の言語）の祖先・子孫関係ではない */
export const LINEAGE_NOTE = 'この系譜は架空世界の中の言語の分岐（計算した民族の分かれ方）で、実在の言語の系譜の再現ではない。音のモデルにした現実の言語どうしの祖先・子孫関係も表さない';
export const STATE_RELIGION_NOTE = '「首都州の宗教」はエンジンが国の宗教（国教の代理）として扱うもの: 首都の州の代表の宗教。国が制度として定めた国教・改宗の命令は計算していない';

export interface LanguageRow {
  culture: number;
  name: string;
  familyName: string;
  /** モデル言語の名前（「モデル: ○○」の ○○） */
  model: string | null;
  modelFamily: string | null;
  /** 話者（概算: 州の代表の民族に州の全住民（人 + 魔族）を割り当てた合計。SPEAKERS_NOTE） */
  speakers: number;
  /** 話者のうち魔族（概算） */
  demonSpeakers: number;
  provinces: number;
  /** 接触言語か（魔族と交易・共住し、共通の言葉を持つ） */
  contact: boolean;
  contactLabel: string | null;
}

/** その年に話者のいる言語（話者の多い順） */
export function languageRows(h: History, year: number): LanguageRow[] {
  const s = snapshotAt(h, year);
  const inh = inhabitantsAt(h, year);
  const m = new Map<number, { pop: number; demon: number; n: number }>();
  for (let i = 0; i < s.culture.length; i++) {
    const c = s.culture[i];
    if (c < 0) continue;
    const e = m.get(c) ?? { pop: 0, demon: 0, n: 0 };
    e.pop += inh[i];
    e.demon += inh[i] - s.population[i];
    e.n++;
    m.set(c, e);
  }
  const rows: LanguageRow[] = [];
  for (const [c, v] of m) {
    const L = languageOf(h, c);
    if (!L) continue;
    const ct = L.phonology.contact;
    const contact = !!ct && ct.mode !== 'none' && ct.mode !== 'hostile' && ct.register !== 'none';
    rows.push({
      culture: c, name: L.name, familyName: L.familyName, model: L.model?.real ?? null, modelFamily: L.modelFamily,
      speakers: v.pop, demonSpeakers: v.demon, provinces: v.n, contact, contactLabel: ct ? CONTACT_LABEL[ct.mode] : null,
    });
  }
  return rows.sort((a, b) => b.speakers - a.speakers || a.culture - b.culture);
}

/** 言語の詳細（言語情報 + その年の分布） */
export function languageDetail(h: History, culture: number, year: number): (LanguageInfo & { row: LanguageRow | null; modelFamilyReal: string | null }) | null {
  const L = languageOf(h, culture);
  if (!L) return null;
  const row = languageRows(h, year).find((r) => r.culture === culture) ?? null;
  return { ...L, row, modelFamilyReal: L.model ? modelFamilyById(L.model.family)?.real ?? null : null };
}

/** 宗教の種類ごとの教義の核（モデル: 種類の成立条件に合わせた説明。教義の細部は計算していない） */
export const DOCTRINE: Record<ReligionKind, string> = {
  spring: 'マナの泉そのものを聖なるものとして崇め、泉の守りと巡礼を務めとする（マナ崇拝）',
  sky: '唯一の天空神と、民族を越えて通じる普遍の掟を説く（交易路で異なる民をまとめる普遍宗教。地球の枢軸時代の宗教に倣う）',
  war: '武神と守護聖人に戦いの加護を祈り、戦士の徳を尊ぶ（魔物や外敵との戦いの多い土地の信仰）',
  arcane: '魔導を学び究めることを道とし、師から弟子へ知を伝える学派',
  river: '河川と豊穣の神々を祀り、灌漑の暦と季節の祭祀を営む多神教（地球の大河文明の多神教に倣う）',
};

export interface ReligionRow {
  religion: number;
  /** 記録の名前 */
  name: string;
  /** 画面に出す名前（同じ名前の宗教がほかにあれば、成立年などの識別子つき） */
  label: string;
  kind: ReligionKind;
  kindName: string;
  founded: number;
  /** 信者（概算: 州の代表の宗教に州の全人口を割り当てた合計。BELIEVERS_NOTE） */
  believers: number;
  provinces: number;
  /** 首都の州の宗教がこの宗教である国（国教の代理。STATE_RELIGION_NOTE） */
  stateOf: number[];
}

export function religionRows(h: History, year: number): ReligionRow[] {
  const s = snapshotAt(h, year);
  const m = new Map<number, { pop: number; n: number }>();
  for (let i = 0; i < s.religion.length; i++) {
    const r = s.religion[i];
    if (r < 0) continue;
    const e = m.get(r) ?? { pop: 0, n: 0 };
    e.pop += s.population[i];
    e.n++;
    m.set(r, e);
  }
  const state = new Map<number, number[]>();
  for (let id = 0; id < s.capital.length; id++) {
    const c = s.capital[id];
    if (c < 0) continue;
    const r = s.religion[c];
    if (r < 0) continue;
    state.set(r, [...(state.get(r) ?? []), id]);
  }
  return [...m.entries()]
    .map(([r, v]) => ({ religion: r, name: h.religions[r].name, label: faithLabel(h, r, year), kind: h.religions[r].kind, kindName: RELIGION_KIND[h.religions[r].kind], founded: h.religions[r].founded, believers: v.pop, provinces: v.n, stateOf: state.get(r) ?? [] }))
    .sort((a, b) => b.believers - a.believers || a.religion - b.religion);
}

export interface ReligionDetail {
  row: ReligionRow | null;
  doctrine: Claim[];
  origin: string[];
  relations: Claim[];
}

/** 宗教の詳細: 教義の核（モデル）・起源（成立の連鎖）・分布・他宗教との関係（計算値） */
export function religionDetail(h: History, religion: number, year: number): ReligionDetail | null {
  const r = h.religions[religion];
  if (!r || r.founded > year) return null;
  const s = snapshotAt(h, year);
  const row = religionRows(h, year).find((x) => x.religion === religion) ?? null;
  const ref = (k: string) => ({ id: `religion:${religion}@${year}/${k}`, target: `religion:${religion}`, year });
  const fictional = r.kind === 'spring' || r.kind === 'arcane' || r.kind === 'war';
  const doctrine: Claim[] = [
    claim('model', fictional ? 'fictional' : 'earth', `教義の核: ${DOCTRINE[r.kind]}`),
    claim('model', 'earth', '教義の核は宗教の種類（成立した土地の地理・マナから決まる）ごとの説明で、教えの細部や聖典は計算していない'),
  ];
  // 他宗教との関係: 分派の親子・隣り合う宗教（州の境で接する数）・聖戦
  const relations: Claim[] = [];
  if ((r.parent ?? -1) >= 0) relations.push(claim('computed', 'earth', `${faithLabel(h, r.parent!, year)}から分かれた改革派`, ref('parent')));
  const children = h.religions.filter((x) => x.parent === religion && x.founded <= year);
  if (children.length) relations.push(claim('computed', 'earth', `分かれた宗派: ${children.map((x) => faithLabel(h, x.id, year)).join('・')}`, ref('children')));
  const borders = new Map<number, number>();
  const P = h.map.provinces;
  for (let i = 0; i < P.length; i++) {
    if (s.religion[i] !== religion) continue;
    for (const l of P[i].links) {
      const o = s.religion[l.to];
      if (o >= 0 && o !== religion) borders.set(o, (borders.get(o) ?? 0) + 1);
    }
  }
  const nb = [...borders.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  if (nb.length) relations.push(claim('computed', 'earth', `境で接する宗教（接する州の境の数）: ${nb.map(([o, k]) => `${faithLabel(h, o, year)} ${k}`).join('・')}`, ref('borders')));
  if (r.militant != null && r.militant <= year) relations.push(claim('computed', 'fictional', `${r.militant} 年から聖戦を説く（異教徒の国への戦争の動機になる）`, ref('militant')));
  else relations.push(claim('computed', 'earth', '聖戦は説いていない', ref('militant')));
  if (row && row.stateOf.length) {
    relations.push(claim('computed', 'earth', `首都の州の宗教がこの宗教である国（国教の代理）: ${row.stateOf.map((id) => h.polities[id].name).join('・')}`, ref('state')));
    relations.push(claim('model', 'earth', STATE_RELIGION_NOTE));
  }
  return { row, doctrine, origin: faithOriginText(h, religion), relations };
}
