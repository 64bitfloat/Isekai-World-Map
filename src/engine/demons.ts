// 魔族（架空の要素）: 種族ごとの形態・発声器官と、生息地・人との接触の形。
//
// 設定（架空）: 魔族の形態は多様で、発声器官も種族ごとに違う。どの種族がどの音を出せないかは種族ごとの設定。
// モデル（地球の知見）:
//  - 生息地の好みは地球の動物の分布に倣う（猛禽・海鳥は山地と崖、爬虫類は温暖湿潤な低地、獣は森と草原、昆虫は乾燥地にも多い）
//  - 接触の形は、話者構成・接触の目的・使用場面で決まる（地球の接触言語学: 交易のジャーゴン・ピジン、共住のクレオール、言語の取り替え）
//  - 一方が出せない音は、少数派の側では「同じ音素の別の発音」として対応し（側音化構音のように、聞き手は同じ音と受け取る）、
//    出せない側が話者の大きな割合を占めると、共通語の中で合流する（地球の例: ピュージェット湾のサリシュ諸語は鼻音を失い m n → b d、
//    バントゥー諸語はコイサン諸語との接触で吸着音を取り込んだ）
//  - マナの濃い土地では、マナの揺らぎで意図を伝える「第六感の言語」が使える（架空の設定）。調音の制約がないので、
//    魔族が主体の社会や、発声の合わない種族どうしの共住地域で共通語になる
// 名前は後から変えられる（setDemonNames）。
import type { History } from './history';
import { getGrid, smoothstep } from './sphere';
import { claim, type Claim } from './claims';

export type SpeciesId = 'avian' | 'serpent' | 'beast' | 'insect' | 'ogre';

export interface Correspondence {
  /** 人の言語の音素 */
  from: string;
  /** その種族の発音（共通語で合流するときの音） */
  to: string;
  /** どう発音するか */
  how: string;
  /** to は人の音声記号で近い音を仮に写したもので、同じ音ではない（くちばしの音など） */
  approx?: boolean;
}

/** 種族の形態の選択肢（設定）。どの音を出せないかは形態で決まる */
export interface FormOption {
  id: string;
  /** 形態（設定） */
  form: string;
  /** 声で話せるか（声帯・共鳴腔がない形態は話せない） */
  voiced: boolean;
  /** 出せない人の音素と、その代わりの発音（対応規則） */
  rules: Correspondence[];
  /** 地球の類例（音が合流するときの説明に使う。言語接触の例か、調音の似た例か） */
  analog?: string;
}

export interface SpeciesDef {
  id: SpeciesId;
  name: string;
  /** 選んだ形態（設定） */
  form: string;
  voiced: boolean;
  rules: Correspondence[];
  analog?: string;
  /** 生息地の好み（地球の動物の分布に倣う） */
  habitat: string;
}

interface SpeciesBase {
  id: SpeciesId;
  name: string;
  habitat: string;
  /** 形態の選択肢（先頭が既定） */
  forms: FormOption[];
}

/** 鼻腔がない（鼻に息を抜けない）形態: 鼻音が出せず、同じ場所の口の音になる */
const NASAL_STOP: Correspondence[] = [
  { from: 'm', to: 'b', how: '鼻腔がないので鼻に抜けず、唇で破裂させる' },
  { from: 'n', to: 'd', how: '鼻腔がないので鼻に抜けず、舌先で破裂させる' },
  { from: 'ŋ', to: 'g', how: '鼻腔がないので鼻に抜けず、舌の奥で破裂させる' },
  { from: 'ɲ', to: 'j', how: '鼻腔がないので鼻に抜けない' },
];
/**
 * 軟口蓋が閉じない（鼻への通り道を塞げない）形態: 口の中に息を溜められないので破裂音が作れず、
 * 息が鼻に抜けて同じ場所の鼻音になる（鼻音は出せる。NASAL_STOP とは逆向き）
 */
const ORAL_TO_NASAL: Correspondence[] = [
  { from: 'b', to: 'm', how: '鼻への通り道を塞げず、息が鼻に抜けて唇の鼻音になる' },
  { from: 'p', to: 'm', how: '鼻への通り道を塞げず、息が鼻に抜けて唇の鼻音になる（有声・無声の区別は残らない）' },
  { from: 'd', to: 'n', how: '鼻への通り道を塞げず、息が鼻に抜けて舌先の鼻音になる' },
  { from: 't', to: 'n', how: '鼻への通り道を塞げず、息が鼻に抜けて舌先の鼻音になる（有声・無声の区別は残らない）' },
  { from: 'g', to: 'ŋ', how: '鼻への通り道を塞げず、息が鼻に抜けて舌の奥の鼻音になる' },
  { from: 'k', to: 'ŋ', how: '鼻への通り道を塞げず、息が鼻に抜けて舌の奥の鼻音になる（有声・無声の区別は残らない）' },
];
const UNROUNDED: Correspondence[] = [
  { from: 'u', to: 'ɯ', how: '唇を丸めない「う」（日本語の「う」に近い）' },
  { from: 'o', to: 'ɤ', how: '唇を丸めない「お」' },
  { from: 'ɔ', to: 'ʌ', how: '唇を丸めない広い「お」' },
  { from: 'y', to: 'i', how: '唇を丸めない' },
];

export const SPECIES_BASE: SpeciesBase[] = [
  {
    id: 'avian', name: '翼人（鳥型の魔族）', habitat: '急な山地と崖（猛禽・海鳥の営巣地に倣う）',
    forms: [
      { id: 'beak', form: 'くちばしを持ち、唇がない', voiced: true, analog: 'バントゥー諸語が接触で吸着音を取り込んだ例（くちばしの音そのものの地球の例はない）', rules: [
        { from: 'p', to: 'ǃ', approx: true, how: 'くちばしを打ち合わせる音。人の音声記号に同じ音はないので、近い吸着音 ǃ で仮に写す' },
        { from: 'b', to: 'ǃ', approx: true, how: 'くちばしを打ち合わせる音（有声と無声の区別はない。ǃ は仮の表記）' },
        { from: 'm', to: 'ŋ', how: '舌の奥で鼻に抜く' },
        { from: 'w', to: 'ɰ', how: '唇を丸めない半母音' },
        { from: 'f', to: 'x', how: '喉の奥の摩擦' },
        { from: 'v', to: 'ɣ', how: '喉の奥の有声の摩擦' },
        ...UNROUNDED,
      ] },
      { id: 'beakLips', form: 'くちばしの縁に肉質の唇があり、閉じられるが丸められない', voiced: true, rules: [...UNROUNDED] },
      { id: 'humanFace', form: '翼を持つが、顔と口は人に近い', voiced: true, rules: [] },
    ],
  },
  {
    id: 'serpent', name: '蛇身族（爬虫類型の魔族）', habitat: '温暖湿潤な低地と湿地（爬虫類の分布に倣う）',
    forms: [
      { id: 'openVelum', form: '鼻と口を仕切る軟口蓋が閉じない（破裂音が鼻に抜ける）', voiced: true, analog: '口蓋裂の発話の開鼻声（破裂音が鼻に抜ける。言語接触ではなく調音の似た例）', rules: ORAL_TO_NASAL.map((r) => ({ ...r })) },
      { id: 'forkedTongue', form: '軟口蓋は閉じるが、舌先が二股に分かれている', voiced: true, rules: [
        { from: 'θ', to: 's', how: '二股の舌先を歯の間に出せない' },
        { from: 'r', to: 'l', how: '舌先を震わせられない' },
      ] },
    ],
  },
  {
    id: 'beast', name: '獣人（長い鼻面の魔族）', habitat: '温帯・亜寒帯の森と草原（大型哺乳類に倣う）',
    forms: [
      { id: 'longSnout', form: '鼻面が長く、牙が唇の内側にある', voiced: true, rules: [
        { from: 'f', to: 'h', how: '下唇を歯に当てられないので、喉で息を擦る' },
        { from: 'v', to: 'w', how: '下唇を歯に当てられないので、唇で軽く狭める' },
        { from: 'θ', to: 's', how: '舌先を歯の間に出せない' },
      ] },
      { id: 'shortSnout', form: '鼻面が短く、口は人に近い', voiced: true, rules: [] },
    ],
  },
  {
    id: 'insect', name: '甲蟲族（節足動物型の魔族）', habitat: '暑く乾いた土地（乾燥地の節足動物に倣う）',
    forms: [
      { id: 'mute', form: '大顎を持ち、声帯も声の共鳴腔もない', voiced: false, rules: [] },
      { id: 'spiracle', form: '気門の膜を震わせて声を出すが、鼻腔がない', voiced: true, analog: 'ピュージェット湾のサリシュ諸語の鼻音の消失 m n → b d', rules: NASAL_STOP.map((r) => ({ ...r })) },
    ],
  },
  {
    id: 'ogre', name: '鬼人（人に近い形の魔族）', habitat: 'マナの濃い土地に住む人の系統が変異して生まれる（人間型変異の系統）',
    forms: [{ id: 'humanlike', form: '人とほぼ同じ発声器官', voiced: true, rules: [] }],
  },
];

/** 魔族の設定（ユーザーが選ぶ）: 種族ごとの形態と、その種族が世界にいるか */
export interface DemonSettings {
  forms: Partial<Record<SpeciesId, string>>;
  disabled: SpeciesId[];
}
let SETTINGS: DemonSettings = { forms: {}, disabled: [] };
/** 設定の版（変えるたびに増える。言語・接触のキャッシュの鍵） */
export let demonSettingsVersion = 0;
export function setDemonSettings(s: DemonSettings): void {
  SETTINGS = { forms: { ...s.forms }, disabled: [...s.disabled] };
  demonSettingsVersion++;
}
export const demonSettings = (): DemonSettings => SETTINGS;
const formOf = (b: SpeciesBase): FormOption => b.forms.find((f) => f.id === SETTINGS.forms[b.id]) ?? b.forms[0];
/** 今の設定での種族（形態は選んだもの） */
export const SPECIES_LIST = (): SpeciesDef[] => SPECIES_BASE.map((b) => { const f = formOf(b); return { id: b.id, name: b.name, habitat: b.habitat, form: f.form, voiced: f.voiced, rules: f.rules, analog: f.analog }; });
/** 既定の形態の種族（設定を変えない参照用） */
export const SPECIES: SpeciesDef[] = SPECIES_BASE.map((b) => ({ id: b.id, name: b.name, habitat: b.habitat, form: b.forms[0].form, voiced: b.forms[0].voiced, rules: b.forms[0].rules, analog: b.forms[0].analog }));

let NAMES: Record<string, string> = {};
/** 種族名の上書き（キー: 種族 id） */
export function setDemonNames(names: Record<string, string>): void { NAMES = { ...names }; }
export const speciesName = (id: SpeciesId) => NAMES[id] || SPECIES_BASE.find((s) => s.id === id)!.name;
export const speciesDef = (id: SpeciesId): SpeciesDef => SPECIES_LIST().find((s) => s.id === id)!;

/** 生息地の適合（地球の動物の分布に倣う重み。0..1） */
function habitatFit(id: SpeciesId, x: { T: number; P: number; slope: number; elev: number; coastal: boolean; wet: number }): number {
  switch (id) {
    case 'avian': return Math.max(smoothstep(30, 150, x.slope), smoothstep(800, 2500, x.elev), x.coastal ? 0.35 : 0);
    case 'serpent': return smoothstep(14, 22, x.T) * Math.max(smoothstep(800, 1600, x.P), x.wet);
    case 'beast': return smoothstep(-8, 2, x.T) * (1 - smoothstep(20, 27, x.T)) * smoothstep(300, 700, x.P);
    case 'insect': return smoothstep(15, 24, x.T) * (1 - smoothstep(300, 700, x.P));
    case 'ogre': return 0; // 鬼人は変異の系統（生息地の好みでは分けない）
  }
}

/** 接触の形 */
export type ContactMode = 'none' | 'hostile' | 'trade' | 'coexist' | 'demonMajority';
export const CONTACT_LABEL: Record<ContactMode, string> = {
  none: '魔族との接触はほとんどない',
  hostile: '魔族とは敵対し、共通の言葉を持たない',
  trade: '交易での接触（片言の交易語）',
  coexist: '魔族と共に住む（共通語）',
  demonMajority: '魔族が主体の社会',
};

// ---- 魔族の発生（設定の正本: docs/思想・要件.md「マナと魔族の定義」・ゲーム設計の詳細 6）
// 魔族は体内エネルギーで魔法が出せる者。出現は 2 系統:
//  (1) 知性化: マナ噴出地域の魔物（魔性生物を食べて育つ）が知性を帯びる。素地 = 魔物の生息密度 × 人に慣れる度合い
//      （攻撃的な個体は魔物のまま人と暮らさない）
//  (2) 人間型変異: マナ濃度の高い地域に住む人の系統が変異する。素地 = その土地に住む人（変異した系統は鬼人＝人に近い形の魔族）
// どちらもマナの濃さが出現の引き金で（出現の強さ = マナ指数のなだらかな段差）、さらに魔族は体内エネルギーの補充に
// 周囲のマナが要るので、養える数はマナの濃さで頭打ちになる（補充の上限）。だから魔族はマナの濃い土地に集まる。
// 魔石（ストック: 地質学的時間で結晶化し、掘れば減る）とマナ（フロー: 土地に湧き続ける）を区別し、
// 魔族はフローを体内で使い、人はストック（魔石）を掘って使う。ここではフロー（マナ指数）だけを使い、魔石には触れない。
// 決定済みの設定（ユーザー決定 2026-12-18）と、ここでの扱い:
//  - 魔族は長命・低繁殖で増えすぎない → 人口動態（寿命・繁殖の速さ）は数値で計算せず、人 1 に対する定常の比で置く（補充の上限で頭打ち）
//  - 知性化はマナ濃度に比例し、閾値を超えると知性化する（グラデーション。ここでは人と意思疎通できる段階）。遺伝する
//    → 出現の強さ = マナ指数のなだらかな段差（EMERGE_MANA の下端が閾値）。遺伝するので、変異・知性化した系統はその土地に定着した数として数える
//  - 魔族の魔法の上限は人の肉体労働に近く、疲労があり持続できない → 上限は瞬間の出力ではなく、労働として続けられる量（DEMON_MAGIC_CAP）
// 係数の値はどれも仮置き。
/** 出現の強さが 0 → 1 に上がるマナ指数の範囲（「濃い」の手前から「魔境」まで。仮置き） */
export const EMERGE_MANA: readonly [number, number] = [1.5, 6];
/** 知性化の係数: 出現の強さ 1・生息密度 1・攻撃性 0 のとき、人 1 に対する知性化した魔族の数（仮置き） */
export const UPLIFT_COEF = 0.9;
/** 変異の係数: 出現の強さ 1 のとき、人 1 に対する変異した系統の数（仮置き。変異は遺伝して定着すると仮定） */
export const MUTATE_COEF = 0.15;
/** 補充の上限: マナ指数 1 あたり、人 1 に対して養える魔族の数（仮置き） */
export const SUSTAIN_PER_MANA = 0.2;
/** このマナ指数で、魔族の体内エネルギーが使うそばから満たされる（補充率 1。仮置き） */
export const REPLENISH_FULL = 3;
/**
 * 魔族の魔法の上限: 補充が満ちた魔族 1 人が労働として続けられる魔法を、魔石を需要どおり使う人 1 人の魔法に対する比で表す（仮置き）。
 * 魔族の魔法は人の肉体労働に近く、全力は疲労で続かないので、持続できる量で数える。1 未満なので、魔族がいても魔石の価値は消えない
 */
export const DEMON_MAGIC_CAP = 0.5;

/** 州の魔族の発生（世界だけで決まる。魔族の種族の表示設定には依らない） */
export interface DemonOrigin {
  /** マナ指数（州のセルの面積加重平均）。魔族が使うフロー */
  mana: number;
  density: number;
  aggression: number;
  /** 人に慣れる度合い 0..1 = 1 − 攻撃性 / HOSTILE_AGGRESSION */
  tame: number;
  /** 出現の強さ 0..1（マナの濃さ） */
  emergence: number;
  /** 人 1 に対する知性化した魔族の数（補充の上限を掛ける前） */
  uplift: number;
  /** 人 1 に対する変異した系統の数（補充の上限を掛ける前） */
  mutate: number;
  /** 補充の上限（人 1 に対して養える魔族の数） */
  sustainCap: number;
  /** 補充の上限で頭打ちになったか */
  capped: boolean;
  /** 人 1 に対する魔族の数（2 系統の和を補充の上限で頭打ち） */
  perHuman: number;
  /** 住民（人 + 魔族）のうち魔族の割合 */
  share: number;
  /** うち知性化の系統の割合（魔族のうち）。残りが変異の系統 */
  upliftFrac: number;
  /** 補充率 0..1 = min(1, マナ指数 / REPLENISH_FULL) */
  replenish: number;
  /** 州の住民 1 人あたりの魔族の魔法（魔石を需要どおり使う人 = 1）= 魔族の割合 × 補充率 × 上限 */
  magic: number;
}

const originCache = new WeakMap<object, DemonOrigin[]>();

/**
 * マナ指数が up の割合だけ一時的に増した年の、住民 1 人あたりの魔族の魔法（次の作業 52 周目。大噴火の後のマナ、eruption.ts）。
 * 変わるのは補充率だけで、1 で頭打ち。魔族の割合（人口）は動かさない
 */
export const demonMagicWith = (o: Pick<DemonOrigin, 'share' | 'mana' | 'magic'>, up: number): number =>
  (up > 0 ? o.share * Math.min(1, (o.mana * (1 + up)) / REPLENISH_FULL) * DEMON_MAGIC_CAP : o.magic);

/** 州の魔族の発生（2 系統と補充の上限）。歴史の計算にも使うので、種族の表示設定には依らない */
export function demonOrigin(world: History['world'], provinces: History['map']['provinces'], province: number): DemonOrigin {
  let arr = originCache.get(provinces);
  if (!arr) { arr = []; originCache.set(provinces, arr); }
  const hit = arr[province];
  if (hit) return hit;
  const w = world, g = getGrid();
  const p = provinces[province];
  let A = 0, den = 0, agg = 0, mana = 0;
  for (const i of p.cells) {
    const a = g.area[i];
    A += a; den += a * w.monsters.density[i]; agg += a * w.monsters.aggression[i]; mana += a * w.mana.index[i];
  }
  const inv = 1 / Math.max(1e-9, A);
  const density = den * inv, aggression = agg * inv, m = mana * inv;
  const tame = Math.max(0, 1 - aggression / HOSTILE_AGGRESSION);
  const emergence = smoothstep(EMERGE_MANA[0], EMERGE_MANA[1], m);
  const uplift = UPLIFT_COEF * density * tame * emergence;
  const mutate = MUTATE_COEF * emergence;
  const raw = uplift + mutate;
  const sustainCap = SUSTAIN_PER_MANA * m;
  const perHuman = Math.min(raw, sustainCap);
  const share = perHuman / (1 + perHuman);
  const replenish = Math.min(1, m / REPLENISH_FULL);
  const out: DemonOrigin = {
    mana: m, density, aggression, tame, emergence, uplift, mutate, sustainCap, capped: raw > sustainCap, perHuman, share,
    upliftFrac: raw > 0 ? uplift / raw : 0, replenish, magic: share * replenish * DEMON_MAGIC_CAP,
  };
  arr[province] = out;
  return out;
}

/** 州の魔族の発生を説明する主張（2 系統・補充の上限・仮置きの係数） */
export function demonOriginClaims(o: DemonOrigin, province: number): Claim[] {
  const pc = (v: number) => `${Math.round(v * 100)}%`;
  const ref = { id: `demon:origin:${province}`, target: `province:${province}` };
  return [
    claim('computed', 'fictional', `マナ指数 ${o.mana.toFixed(2)} → 魔族の出現の強さ ${o.emergence.toFixed(2)}（マナ指数 ${EMERGE_MANA[0]}〜${EMERGE_MANA[1]} で 0 → 1。マナの濃い土地で魔物が知性を帯び、人の系統が変異する）`, { ...ref, formula: `smoothstep(${EMERGE_MANA[0]}, ${EMERGE_MANA[1]}, マナ指数)` }),
    claim('computed', 'fictional', `知性化の系統: 人 1 に対して ${o.uplift.toFixed(2)}（= ${UPLIFT_COEF} × 魔物の生息密度 ${o.density.toFixed(2)} × 人に慣れる度合い ${o.tame.toFixed(2)} × 出現の強さ。攻撃的な魔物は知性を帯びても人と暮らさない）`, { ...ref, formula: `${UPLIFT_COEF} × 生息密度 × (1 − 攻撃性 / ${HOSTILE_AGGRESSION}) × 出現の強さ` }),
    claim('computed', 'fictional', `人間型変異の系統: 人 1 に対して ${o.mutate.toFixed(2)}（= ${MUTATE_COEF} × 出現の強さ。マナの濃い土地に住む人の系統が変異し、鬼人として定着する）`, { ...ref, formula: `${MUTATE_COEF} × 出現の強さ` }),
    claim('computed', 'fictional', `補充の上限: 魔族は体内エネルギーの補充に周囲のマナが要るので、人 1 に対して ${o.sustainCap.toFixed(2)} まで（= ${SUSTAIN_PER_MANA} × マナ指数）${o.capped ? '。上限で頭打ち' : '。上限には届かない'} → 魔族は人 1 に対して ${o.perHuman.toFixed(2)}、住民の ${pc(o.share)}`, { ...ref, formula: `min(知性化 + 変異, ${SUSTAIN_PER_MANA} × マナ指数)` }),
    claim('model', 'fictional', `係数は仮置き（出現のマナ指数の範囲・知性化 ${UPLIFT_COEF}・変異 ${MUTATE_COEF}・補充 ${SUSTAIN_PER_MANA}）。魔族は長命・低繁殖で増えすぎない（設定）が、寿命・繁殖の速さは計算していないので、州の魔族の数は人の人口に対する定常の比で置き、人の住まない土地の魔族は数えない`),
  ];
}
/** 話者構成の閾値（仮置き） */
export const TRADE_SHARE = 0.05;
export const COEXIST_SHARE = 0.2;
export const MAJORITY_SHARE = 0.5;
/** 攻撃性がこれ以上なら敵対して共通の言葉を持たない */
export const HOSTILE_AGGRESSION = 0.4;
/** 種族が話者のこれだけを占めると、その種族が出せない音は共通語で合流する */
export const MERGE_SHARE = 0.15;
/** 第六感の言語が使えるマナ指数（架空の設定） */
export const MANA_SENSE_INDEX = 3;
/** 種族を接触の主体に数える、魔族のうちの割合 */
export const PARTNER_SHARE = 0.15;

export interface DemonContact {
  mode: ContactMode;
  /** 話者（人 + 魔族）のうち魔族の割合 */
  demonShare: number;
  /** 魔族のうちの種族構成（多い順） */
  species: { id: SpeciesId; share: number }[];
  /** 接触の主体（魔族のうち PARTNER_SHARE 以上を占める種族） */
  partners: SpeciesId[];
  density: number;
  aggression: number;
  mana: number;
  sanctuary: number;
  /** 共通の言葉の形 */
  register: 'none' | 'jargon' | 'spoken' | 'manaSense' | 'gesture';
  /** 使用場面 */
  settings: string[];
  reasons: Claim[];
}

/** 共通の言葉の形の名前 */
export const REGISTER_LABEL: Record<DemonContact['register'], string> = {
  none: 'なし', jargon: '片言の交易語', spoken: '声の共通語', manaSense: '第六感の言語', gesture: '身振りと合図の共通語',
};

/** 接触の計算の係数（感度を調べるときに変える） */
export interface ContactParams {
  /** 知性化の係数 */
  coef: number;
  /** 変異の係数 */
  mutate: number;
  /** 補充の上限（マナ指数 1 あたり） */
  sustain: number;
  manaSense: number;
}
export const DEFAULT_PARAMS: ContactParams = { coef: UPLIFT_COEF, mutate: MUTATE_COEF, sustain: SUSTAIN_PER_MANA, manaSense: MANA_SENSE_INDEX };

/** 係数を変えたときの、人 1 に対する魔族の数（感度の計算用） */
function originWith(o: DemonOrigin, prm: ContactParams): number {
  const up = prm.coef * o.density * o.tame * o.emergence, mu = prm.mutate * o.emergence;
  return Math.min(up + mu, prm.sustain * o.mana);
}

const cache = new WeakMap<History, { v: number; m: Map<number, DemonContact> }>();

/** 州の話者構成と接触の形（州のセルの平均）。今の魔族の設定と既定の係数で計算する */
export function demonContactAt(h: History, province: number): DemonContact {
  let c = cache.get(h);
  if (!c || c.v !== demonSettingsVersion) { c = { v: demonSettingsVersion, m: new Map() }; cache.set(h, c); }
  const hit = c.m.get(province);
  if (hit) return hit;
  const out = contactWith(h, province, DEFAULT_PARAMS, true);
  c.m.set(province, out);
  return out;
}

/** 係数を変えた接触（感度の計算用。理由の文は作らない） */
export function contactWith(h: History, province: number, prm: ContactParams, explain = false): DemonContact {
  const w = h.world, g = getGrid();
  const p = h.map.provinces[province];
  let A = 0, T = 0, P = 0, sl = 0, el = 0, wet = 0;
  for (const i of p.cells) {
    const a = g.area[i];
    A += a; T += a * w.climate.temperature[i]; P += a * w.climate.precipitation[i]; sl += a * w.ecology.slope[i]; el += a * w.elevation[i];
    wet += a * w.ecology.irrigable[i];
  }
  const inv = 1 / Math.max(1e-9, A);
  const x = { T: T * inv, P: P * inv, slope: sl * inv, elev: el * inv, coastal: p.coastal, wet: Math.min(1, wet * inv + (p.lakeCells.length ? 0.4 : 0)) };
  const list = SPECIES_LIST().filter((s) => !SETTINGS.disabled.includes(s.id));
  // 話者構成は魔族の発生（2 系統 + 補充の上限）から。種族構成: 変異の系統は鬼人（人に近い形）、知性化の系統は生息地の好みで分ける
  const o = demonOrigin(w, h.map.provinces, province);
  const scaled = prm.coef === DEFAULT_PARAMS.coef && prm.mutate === DEFAULT_PARAMS.mutate && prm.sustain === DEFAULT_PARAMS.sustain ? o.perHuman : originWith(o, prm);
  const ogreOn = list.some((s) => s.id === 'ogre');
  const wild = list.filter((s) => s.id !== 'ogre');
  const fits = wild.map((s) => ({ id: s.id, f: habitatFit(s.id, x) }));
  const tot = fits.reduce((a, s) => a + s.f, 0);
  // 鬼人が無効なら変異の系統も生息地の好みで分け、知性化の種族がすべて無効なら知性化の系統も鬼人に数える
  const upF = !wild.length ? 0 : ogreOn ? o.upliftFrac : 1;
  const shares = new Map<SpeciesId, number>();
  for (const s of fits) shares.set(s.id, upF * (tot > 0 ? s.f / tot : 1 / fits.length));
  if (ogreOn) shares.set('ogre', 1 - upF);
  const species = [...shares.entries()].map(([id, share]) => ({ id, share })).sort((a, b) => b.share - a.share || a.id.localeCompare(b.id));
  const density = o.density, aggression = o.aggression;
  const manaIdx = o.mana;
  const d = list.length ? scaled : 0;
  const demonShare = d / (1 + d);
  const mode: ContactMode =
    aggression >= HOSTILE_AGGRESSION && density > 0.1 ? 'hostile'
    : demonShare >= MAJORITY_SHARE ? 'demonMajority'
    : demonShare >= COEXIST_SHARE ? 'coexist'
    : demonShare >= TRADE_SHARE ? 'trade'
    : 'none';
  const partners = mode === 'none' || mode === 'hostile' ? [] : species.filter((s) => s.share >= PARTNER_SHARE).map((s) => s.id);
  // 声で話せない種族が主体にいると、声の共通語は成り立たない。マナが濃ければ第六感の言語、薄ければ身振りと合図
  // （以前は魔族主体でマナ指数 3 未満なら、声で話せない種族が主体でも「声の共通語」になっていた）
  const mute = partners.filter((s) => !speciesDef(s).voiced);
  const senseOk = manaIdx >= prm.manaSense;
  const register: DemonContact['register'] =
    mode === 'none' || mode === 'hostile' ? 'none'
    : mute.length ? (senseOk ? 'manaSense' : 'gesture')
    : mode === 'trade' ? 'jargon'
    : mode === 'demonMajority' && senseOk ? 'manaSense'
    : 'spoken';
  const settings =
    register === 'none' ? []
    : mode === 'trade' ? ['市と交易']
    : mode === 'coexist' ? ['家と畑', '市と交易', ...(p.sanctuary > 0.5 ? ['聖地の儀礼'] : [])]
    : ['暮らしのすべて'];
  const pc = (v: number) => `${Math.round(v * 100)}%`;
  const ref = { id: `demon:province:${province}`, target: `province:${province}` };
  if (!explain) return { mode, demonShare, species, partners, density, aggression, mana: manaIdx, sanctuary: p.sanctuary, register, settings, reasons: [] };
  const reasons: Claim[] = [
    claim('computed', 'fictional', `故地の魔物の生息密度 ${density.toFixed(2)}・攻撃性 ${aggression.toFixed(2)}・マナ指数 ${manaIdx.toFixed(2)}`, { ...ref, formula: '州のセルの面積加重平均' }),
    claim('model', 'fictional', `住民のうち魔族の割合 ${pc(demonShare)}: 魔族の発生（マナの濃さによる知性化と人間型変異の 2 系統、補充の上限）から計算した定常の比。魔族の人口動態と接触の歴史は計算していない（係数は仮置き）`, { ...ref, formula: `min(${UPLIFT_COEF} × 生息密度 × (1 − 攻撃性 / ${HOSTILE_AGGRESSION}) × 出現の強さ + ${MUTATE_COEF} × 出現の強さ, ${SUSTAIN_PER_MANA} × マナ指数)`, test: `≥ ${TRADE_SHARE} 交易 / ≥ ${COEXIST_SHARE} 共住 / ≥ ${MAJORITY_SHARE} 魔族主体、攻撃性 ≥ ${HOSTILE_AGGRESSION} は敵対` }),
    ...demonOriginClaims(o, province),
  ];
  if (mode !== 'none') {
    reasons.push(claim('premise', 'fictional', `種族構成（変異の系統は鬼人、知性化の系統は生息地の好みで分ける）: ${species.filter((s) => s.share >= 0.05).map((s) => `${speciesName(s.id)} ${pc(s.share)}`).join('・')}`));
    reasons.push(claim('model', 'earth', `接触の形: ${CONTACT_LABEL[mode]}${settings.length ? `。使う場面: ${settings.join('・')}` : ''}（地球の接触言語学: 交易だけの接触では片言の交易語、共に住めば共通語、少数の側は多数の言葉に寄る）`));
  }
  // 係数の感度: 仮置きの係数を変えると、この州の魔族の割合がどれだけ変わるか
  const shareWith = (q: Partial<ContactParams>) => { const dd = originWith(o, { ...prm, ...q }); return dd / (1 + dd); };
  reasons.push(claim('model', 'fictional', `係数の感度（この州の魔族の割合）: 知性化の係数 ×0.5 で ${pc(shareWith({ coef: prm.coef * 0.5 }))}・×2 で ${pc(shareWith({ coef: prm.coef * 2 }))}、変異の係数 ×0.5 で ${pc(shareWith({ mutate: prm.mutate * 0.5 }))}・×2 で ${pc(shareWith({ mutate: prm.mutate * 2 }))}、補充の上限 ×0.5 で ${pc(shareWith({ sustain: prm.sustain * 0.5 }))}（今は ${pc(demonShare)}）`, { ...ref, formula: '係数を 1 つずつ変えた値' }));
  if (register === 'gesture') {
    reasons.push(claim('premise', 'fictional', `声で話せない${mute.map(speciesName).join('・')}が主体にいて、マナ指数 ${manaIdx.toFixed(2)} < ${prm.manaSense} で第六感の言語も使えない。共通の言葉は身振りと合図になり、声の言語の音は合流しない`));
  }
  if (register === 'manaSense') {
    reasons.push(claim('premise', 'fictional', `マナ指数 ${manaIdx.toFixed(2)} ≥ ${MANA_SENSE_INDEX} の土地では、マナの揺らぎで意図を伝える第六感の言語が使える。調音の制約がないので、${mode === 'demonMajority' ? '魔族が主体の社会の言葉になる' : `声で話せない${mute.map(speciesName).join('・')}とも通じる共通語になる`}`));
  }
  return { mode, demonShare, species, partners, density, aggression, mana: manaIdx, sanctuary: p.sanctuary, register, settings, reasons };
}

/** 世界全体の係数の感度: 係数を 1 つずつ変えたときの、州の接触の形の割合と共通語の形 */
export function demonSensitivity(h: History, variants: { label: string; prm: ContactParams }[] = SENSITIVITY_VARIANTS): { label: string; modes: Record<ContactMode, number>; registers: Record<DemonContact['register'], number> }[] {
  const n = h.map.provinces.length;
  return variants.map(({ label, prm }) => {
    const modes: Record<ContactMode, number> = { none: 0, hostile: 0, trade: 0, coexist: 0, demonMajority: 0 };
    const registers: Record<DemonContact['register'], number> = { none: 0, jargon: 0, spoken: 0, manaSense: 0, gesture: 0 };
    for (let i = 0; i < n; i++) { const c = contactWith(h, i, prm); modes[c.mode] += 1 / n; registers[c.register] += 1 / n; }
    return { label, modes, registers };
  });
}
export const SENSITIVITY_VARIANTS: { label: string; prm: ContactParams }[] = [
  { label: '既定', prm: DEFAULT_PARAMS },
  { label: '知性化の係数 ×0.5', prm: { ...DEFAULT_PARAMS, coef: UPLIFT_COEF * 0.5 } },
  { label: '知性化の係数 ×2', prm: { ...DEFAULT_PARAMS, coef: UPLIFT_COEF * 2 } },
  { label: '変異の係数 ×0.5', prm: { ...DEFAULT_PARAMS, mutate: MUTATE_COEF * 0.5 } },
  { label: '変異の係数 ×2', prm: { ...DEFAULT_PARAMS, mutate: MUTATE_COEF * 2 } },
  { label: '補充の上限 ×0.5', prm: { ...DEFAULT_PARAMS, sustain: SUSTAIN_PER_MANA * 0.5 } },
  { label: `第六感の閾値 ${MANA_SENSE_INDEX - 1}`, prm: { ...DEFAULT_PARAMS, manaSense: MANA_SENSE_INDEX - 1 } },
  { label: `第六感の閾値 ${MANA_SENSE_INDEX + 1}`, prm: { ...DEFAULT_PARAMS, manaSense: MANA_SENSE_INDEX + 1 } },
];
