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
}

export interface SpeciesDef {
  id: SpeciesId;
  name: string;
  /** 形態（設定） */
  form: string;
  /** 声で話せるか（声帯・共鳴腔がない種族は話せない） */
  voiced: boolean;
  /** 出せない人の音素と、その代わりの発音（対応規則） */
  rules: Correspondence[];
  /** 生息地の好み（地球の動物の分布に倣う） */
  habitat: string;
}

export const SPECIES: SpeciesDef[] = [
  {
    id: 'avian', name: '翼人（鳥型の魔族）', form: 'くちばしを持ち、唇がない', voiced: true, habitat: '急な山地と崖（猛禽・海鳥の営巣地に倣う）',
    rules: [
      { from: 'p', to: 'ǃ', how: 'くちばしを打ち合わせる音（人は吸着音 ǃ で写す）' },
      { from: 'b', to: 'ǃ', how: 'くちばしを打ち合わせる音（有声と無声の区別はない）' },
      { from: 'm', to: 'ŋ', how: '舌の奥で鼻に抜く' },
      { from: 'w', to: 'ɰ', how: '唇を丸めない半母音' },
      { from: 'f', to: 'x', how: '喉の奥の摩擦' },
      { from: 'v', to: 'ɣ', how: '喉の奥の有声の摩擦' },
      { from: 'u', to: 'ɯ', how: '唇を丸めない「う」（日本語の「う」に近い）' },
      { from: 'o', to: 'ɤ', how: '唇を丸めない「お」' },
      { from: 'ɔ', to: 'ʌ', how: '唇を丸めない広い「お」' },
      { from: 'y', to: 'i', how: '唇を丸めない' },
    ],
  },
  {
    id: 'serpent', name: '蛇身族（爬虫類型の魔族）', form: '鼻と口を仕切る軟口蓋が閉じない', voiced: true, habitat: '温暖湿潤な低地と湿地（爬虫類の分布に倣う）',
    rules: [
      { from: 'm', to: 'b', how: '鼻に抜かずに破裂させる' },
      { from: 'n', to: 'd', how: '鼻に抜かずに破裂させる' },
      { from: 'ŋ', to: 'g', how: '鼻に抜かずに破裂させる' },
      { from: 'ɲ', to: 'j', how: '鼻に抜かない' },
    ],
  },
  {
    id: 'beast', name: '獣人（長い鼻面の魔族）', form: '鼻面が長く、牙が唇の内側にある', voiced: true, habitat: '温帯・亜寒帯の森と草原（大型哺乳類に倣う）',
    rules: [
      { from: 'f', to: 'h', how: '下唇を歯に当てられないので、喉で息を擦る' },
      { from: 'v', to: 'w', how: '下唇を歯に当てられないので、唇で軽く狭める' },
      { from: 'θ', to: 's', how: '舌先を歯の間に出せない' },
    ],
  },
  {
    id: 'insect', name: '甲蟲族（節足動物型の魔族）', form: '大顎を持ち、声帯も声の共鳴腔もない', voiced: false, habitat: '暑く乾いた土地（乾燥地の節足動物に倣う）',
    rules: [],
  },
  {
    id: 'ogre', name: '鬼人（人に近い形の魔族）', form: '人とほぼ同じ発声器官', voiced: true, habitat: 'どこにでも住む',
    rules: [],
  },
];

let NAMES: Record<string, string> = {};
/** 種族名の上書き（キー: 種族 id） */
export function setDemonNames(names: Record<string, string>): void { NAMES = { ...names }; }
export const speciesName = (id: SpeciesId) => NAMES[id] || SPECIES.find((s) => s.id === id)!.name;
export const speciesDef = (id: SpeciesId) => SPECIES.find((s) => s.id === id)!;

/** 生息地の適合（地球の動物の分布に倣う重み。0..1） */
function habitatFit(id: SpeciesId, x: { T: number; P: number; slope: number; elev: number; coastal: boolean; wet: number }): number {
  switch (id) {
    case 'avian': return Math.max(smoothstep(30, 150, x.slope), smoothstep(800, 2500, x.elev), x.coastal ? 0.35 : 0);
    case 'serpent': return smoothstep(14, 22, x.T) * Math.max(smoothstep(800, 1600, x.P), x.wet);
    case 'beast': return smoothstep(-8, 2, x.T) * (1 - smoothstep(20, 27, x.T)) * smoothstep(300, 700, x.P);
    case 'insect': return smoothstep(15, 24, x.T) * (1 - smoothstep(300, 700, x.P));
    case 'ogre': return 0.25;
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

/** 人と言葉を交わす魔族の数（人を 1 とした相対値）= 係数 × (生息密度 × 人に慣れる度合い)^指数。
 *  知性を持つ魔族は魔性生物の濃い土地に集中する、と仮定（仮置き。4 つの世界で、州の 1 割ほどが共住、1% 未満が魔族主体になる値） */
export const DEMON_COEF = 1.5;
export const DEMON_EXP = 4;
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
  register: 'none' | 'jargon' | 'spoken' | 'manaSense';
  /** 使用場面 */
  settings: string[];
  reasons: Claim[];
}

const cache = new WeakMap<History, Map<number, DemonContact>>();

/** 州の話者構成と接触の形（州のセルの平均） */
export function demonContactAt(h: History, province: number): DemonContact {
  let m = cache.get(h);
  if (!m) { m = new Map(); cache.set(h, m); }
  const hit = m.get(province);
  if (hit) return hit;
  const w = h.world, g = getGrid();
  const p = h.map.provinces[province];
  let A = 0, T = 0, P = 0, sl = 0, el = 0, den = 0, agg = 0, mana = 0, wet = 0;
  for (const i of p.cells) {
    const a = g.area[i];
    A += a; T += a * w.climate.temperature[i]; P += a * w.climate.precipitation[i]; sl += a * w.ecology.slope[i]; el += a * w.elevation[i];
    den += a * w.monsters.density[i]; agg += a * w.monsters.aggression[i]; mana += a * w.mana.index[i]; wet += a * w.ecology.irrigable[i];
  }
  const inv = 1 / Math.max(1e-9, A);
  const x = { T: T * inv, P: P * inv, slope: sl * inv, elev: el * inv, coastal: p.coastal, wet: Math.min(1, wet * inv + (p.lakeCells.length ? 0.4 : 0)) };
  const density = den * inv, aggression = agg * inv;
  const manaIdx = mana * inv;
  const fits = SPECIES.map((s) => ({ id: s.id, f: habitatFit(s.id, x) }));
  const tot = fits.reduce((a, s) => a + s.f, 0);
  const species = fits.map((s) => ({ id: s.id, share: s.f / Math.max(1e-9, tot) })).sort((a, b) => b.share - a.share);
  // 話者構成: 人を 1 として、魔族の数 ≈ 生息密度（人が住める土地での相対値）。攻撃的な個体は人と暮らさない
  const tame = Math.max(0, 1 - aggression / HOSTILE_AGGRESSION);
  const d = DEMON_COEF * Math.pow(density * tame, DEMON_EXP);
  const demonShare = d / (1 + d);
  const mode: ContactMode =
    aggression >= HOSTILE_AGGRESSION && density > 0.1 ? 'hostile'
    : demonShare >= MAJORITY_SHARE ? 'demonMajority'
    : demonShare >= COEXIST_SHARE ? 'coexist'
    : demonShare >= TRADE_SHARE ? 'trade'
    : 'none';
  const partners = mode === 'none' || mode === 'hostile' ? [] : species.filter((s) => s.share >= PARTNER_SHARE).map((s) => s.id);
  // 発声の合わない主体（声で話せない種族がいる、または合流が必要な音が多い）
  const mute = partners.filter((s) => !speciesDef(s).voiced);
  const senseOk = manaIdx >= MANA_SENSE_INDEX;
  const register: DemonContact['register'] =
    mode === 'none' || mode === 'hostile' ? 'none'
    : mode === 'trade' ? (mute.length && senseOk ? 'manaSense' : 'jargon')
    : mode === 'demonMajority' ? (senseOk ? 'manaSense' : 'spoken')
    : mute.length && senseOk ? 'manaSense' : 'spoken';
  const settings =
    register === 'none' ? []
    : mode === 'trade' ? ['市と交易']
    : mode === 'coexist' ? ['家と畑', '市と交易', ...(p.sanctuary > 0.5 ? ['聖地の儀礼'] : [])]
    : ['暮らしのすべて'];
  const pc = (v: number) => `${Math.round(v * 100)}%`;
  const ref = { id: `demon:province:${province}`, target: `province:${province}` };
  const reasons: Claim[] = [
    claim('computed', 'fictional', `故地の魔物の生息密度 ${density.toFixed(2)}・攻撃性 ${aggression.toFixed(2)}・マナ指数 ${manaIdx.toFixed(2)}`, { ...ref, formula: '州のセルの面積加重平均' }),
    claim('model', 'fictional', `話者のうち魔族の割合 ${pc(demonShare)}（人を 1 とした魔族の数 = ${DEMON_COEF} × (生息密度 × (1 − 攻撃性 / ${HOSTILE_AGGRESSION}))^${DEMON_EXP}。係数は仮置き）`, { ...ref, formula: `≥ ${TRADE_SHARE} 交易 / ≥ ${COEXIST_SHARE} 共住 / ≥ ${MAJORITY_SHARE} 魔族主体、攻撃性 ≥ ${HOSTILE_AGGRESSION} は敵対` }),
  ];
  if (mode !== 'none') {
    reasons.push(claim('premise', 'fictional', `種族構成（生息地の好みによる）: ${species.filter((s) => s.share >= 0.05).map((s) => `${speciesName(s.id)} ${pc(s.share)}`).join('・')}`));
    reasons.push(claim('model', 'earth', `接触の形: ${CONTACT_LABEL[mode]}${settings.length ? `。使う場面: ${settings.join('・')}` : ''}（地球の接触言語学: 交易だけの接触では片言の交易語、共に住めば共通語、少数の側は多数の言葉に寄る）`));
  }
  if (register === 'manaSense') {
    reasons.push(claim('premise', 'fictional', `マナ指数 ${manaIdx.toFixed(2)} ≥ ${MANA_SENSE_INDEX} の土地では、マナの揺らぎで意図を伝える第六感の言語が使える。調音の制約がないので、${mode === 'demonMajority' ? '魔族が主体の社会の言葉になる' : `声で話せない${mute.map(speciesName).join('・')}とも通じる共通語になる`}`));
  }
  const out: DemonContact = { mode, demonShare, species, partners, density, aggression, mana: manaIdx, sanctuary: p.sanctuary, register, settings, reasons };
  m.set(province, out);
  return out;
}
