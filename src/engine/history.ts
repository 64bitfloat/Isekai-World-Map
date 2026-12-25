// 歴史シミュレーション（Phase 3C）: 地政学モデル
//
// 原則: 「国を大きくしたい」という漠然とした理由では戦争を起こさない。
// 戦争が起きるのは 動機（地理から計算） × 能力（動員力 × 兵站） × 機会（相手の弱体・到達性）
// がそろったときだけで、起きた戦争には必ず動機の因果連鎖を記録する。
//
// 1 ターン = 10 年。農耕の起源（沖積平野）→ 伝播（東西方向に伝わりやすい）→ 人口増加 →
// 国家形成 → 服属 → 戦争・同盟・分裂 を 3000 年分進める。
import type { World } from '../types/world';
import { balanceSalt, saltCapacity, type SaltBalance } from './salt';
import { Koppen } from '../types/world';
import { SEA_ERA, buildProvinces, linkOpenAt, STRATEGIC, type Province, type ProvinceLink, type ProvinceMap } from './provinces';
import { RESOURCE_INFO, type ResourceType } from './resources';
import { MinHeap } from './hydrology';
import { Rng } from './random';
import { CAUSE_NAME, FACTOR_BY_ID, WAR_LOGISTIC, causePressure, groupByCause, leadMotive, logistic, motiveSubject, otherMotives, type Decision, type DecisionOption, type DecisionReply, type DecisionView } from './factors';
import { getGrid, smoothstep } from './sphere';
import { DEMON_MAGIC_CAP, demonMagicWith, demonOrigin } from './demons';
import { EPI, epidemicStep, type Epidemic } from './epidemic';
import { ER, drawEruption, eruptionCold, eruptionSites, manaRise, manaSurge, type Eruption, type EruptionCold } from './eruption';
import { ARID_NO_WATER, NUCLEUS_POP, RELOCATE_EVERY, STAY_BONUS, STAY_MIN_YEARS, HOLD_FULL_YEARS, HOLD_MIN, MOVE_COST_BASE, MOVE_COST_KM, aridWithoutWater, bestOf, realmSuitability, relocationBalance, staticCityScore, staticSuitability } from './citySuitability';
import { claim, eventTarget, q, qcat, qt, sl, toClaimQuantity, toClaimSlot, type Claim, type ClaimNature, type ClaimRegion, type ClaimSubject, type QuantityText, type SlotToken } from './claims';
import { capitalConvertLead } from './capitalConvertChain';
import { CT, crystalPairs, settleCrystal, type CrystalDeal } from './crystalTrade';
import { saltFields, saltLoss, saltRates, saltStep, tilledShare } from './salinity';
import { IG, WC, integrate, integrationYears, restFatigue, warCostShares, warCostSize, type WarCostRecord } from './warCost';
import { attractionOf, migrationStep, type MigrationCause, type MigrationRecord, type MigrationTurn } from './migration';
import { LANGUAGE_MODELS, assignModel, familyOrder, modelById, modelPolityName, modelWord, type ModelLanguage } from './languageModels';
import { COLONY, CONTACT_SHOCK, INDEPENDENT_CRADLE_AREA, NAV, SAIL, coastIndex, coastSeaCells, contactIsolation, linkComponents, navigation, oneWayAt, portFields, roundTripAt, type ContactStage, type OneWay, type PortFields, type RoundTrip } from './voyage';

/**
 * 年代記の連鎖の 1 段。生成する箇所で主張の型（性質・対象の由来）を決める（文章を検索して型を決めない）。
 * 文字列の段は「解釈」で、対象の由来は出来事の既定（record の subject）。計算値・モデルの段は Claim で書く
 */
/**
 * 型つきの段。uses はこの段が依存する計算値（同じ出来事の facts に入れる Fact そのもの）。
 * record が facts に ID を振り、uses を依存 ID（Claim.deps）に置き換える
 */
export type TypedStep = Claim & { uses?: readonly Fact[]; qs?: QuantityText['qs']; ss?: QuantityText['ss'] };
export type Step = string | TypedStep;
export const stepTexts = (ss: readonly Step[]): string[] => ss.map((x) => (typeof x === 'string' ? x : x.text));
/** 段を作る。数量つきの文（qt）なら、数量の根拠の計算値も依存に加える */
const withUses = (c: Claim, uses: readonly Fact[], qs?: QuantityText['qs'], ss?: QuantityText['ss']): TypedStep => {
  const all = qs?.length || ss?.length ? [...new Set([...uses, ...(qs ?? []).map((x) => x.fact), ...(ss ?? []).map((x) => x.fact)])] : uses;
  return { ...c, ...(all.length ? { uses: all } : {}), ...(qs?.length ? { qs } : {}), ...(ss?.length ? { ss } : {}) };
};
/**
 * 生成時の州の呼び名と州 ID（ループ 9 の P1-3）: 歴史の計算の regionName が積み、次に作る段（mk）が自分の文の呼び名をその ID に結んで消費する。
 * 同じ呼び名に別の州の ID が積まれていれば（一意に決まらない）結ばない。積む先は歴史の計算ごとの一覧で、regionName を呼んだ計算の一覧を
 * 次の段が使う（分岐点で止まった別の歴史の計算の呼び名と混ざらない）
 */
let pendingRegions: { label: string; province: number }[] = [];
function bindRegions(text: string): ClaimRegion[] {
  const out: ClaimRegion[] = [];
  if (pendingRegions.length) {
    for (const m of text.matchAll(REGION_LABEL_RE)) {
      const ids = new Set(pendingRegions.filter((r) => r.label === m[0]).map((r) => r.province));
      if (ids.size === 1) out.push({ at: m.index!, label: m[0], province: [...ids][0] });
    }
  }
  pendingRegions.length = 0;
  return out;
}
const mk = (nature: ClaimNature, subject: ClaimSubject, text: string | QuantityText, uses: Fact[]) => {
  const t = typeof text === 'string' ? text : text.text;
  const regions = bindRegions(t);
  const c = claim(nature, subject, t);
  const step = typeof text === 'string' ? withUses(c, uses) : withUses(c, uses, text.qs, text.ss);
  return regions.length ? { ...step, regions } : step;
};
/** 計算値の段（地球の対象 / 架空の対象）。uses に依存する計算値を渡す。文中の数は qt`…${q(計算値)}…` で計算値から作る */
const cE = (text: string | QuantityText, ...uses: Fact[]) => mk('computed', 'earth', text, uses);
const cF = (text: string | QuantityText, ...uses: Fact[]) => mk('computed', 'fictional', text, uses);
/** モデルの仮定の段 */
const mE = (text: string | QuantityText, ...uses: Fact[]) => mk('model', 'earth', text, uses);
const mF = (text: string | QuantityText, ...uses: Fact[]) => mk('model', 'fictional', text, uses);
/** 解釈の段（地球 / 架空の対象）。根拠にした計算値を uses に渡せる */
const iE = (text: string, ...uses: Fact[]) => mk('inference', 'earth', text, uses);
const iF = (text: string, ...uses: Fact[]) => mk('inference', 'fictional', text, uses);
/** 架空の対象の計算値（facts の対象の由来） */
export function ffact(label: string, value: number, test?: string, met?: boolean, unit?: string): Fact {
  return { ...fact(label, value, test, met, unit), subject: 'fictional' };
}
/** 宗教の教義ごとの対象の由来（泉の信仰・魔導の学派・魔物を討つ武神はマナ・魔物を対象にする） */
const RELIGION_SUBJECT: Record<ReligionKind, ClaimSubject> = { spring: 'fictional', arcane: 'fictional', war: 'fictional', sky: 'earth', river: 'earth' };

export const HISTORY_STEP = 10;
export const HISTORY_YEARS = 3000;

export type MotiveKind =
  | 'food'
  | 'nomad'
  | 'resource'
  | 'rivermouth'
  | 'basin'
  | 'sea'
  | 'security'
  | 'sanctuary'
  | 'trade'
  | 'holy'
  | 'irredentism'
  | 'conquest';

/** 動機 → 攻撃側が何を求めているか（カードの題と、攻撃側の思惑の言葉） */
export const MOTIVE_AIM: Record<MotiveKind, (subject: string | null) => string> = {
  food: () => '飢えた民を養う穀倉を求めて',
  nomad: () => '家畜を養う土地と略奪の富を求めて',
  resource: (s) => `${s ?? '資源'}の産地を求めて`,
  rivermouth: () => '流域の出口（河口）を求めて',
  basin: () => '同じ川の流域をまとめるために',
  sea: () => '海への出口を求めて',
  trade: () => '通行税の入る要衝を求めて',
  security: () => '攻められる前に叩くために',
  sanctuary: () => '聖地を押さえるために',
  holy: () => '異教徒を討つ大義のために',
  irredentism: () => '同胞の土地を取り戻すために',
  conquest: () => '連勝の勢いに乗って版図を広げるために',
};
/** 国境の地形の名前 */
export const BORDER_NAME: Record<string, string> = { plain: '平原', mountain: '山脈', river: '大河', wilds: '魔境', desert: '砂漠', forest: '密林', sea: '海' };

export const MOTIVE_INFO: Record<MotiveKind, { name: string }> = {
  food: { name: '食糧・生存圏' },
  nomad: { name: '遊牧民の南下' },
  resource: { name: '資源の偏在' },
  rivermouth: { name: '河口・交易路の支配' },
  basin: { name: '流域の統一' },
  sea: { name: '海へのアクセス' },
  security: { name: '天然の国境がない（安全保障のジレンマ）' },
  sanctuary: { name: '聖地の支配' },
  trade: { name: '交易路の要衝' },
  holy: { name: '聖戦（異教徒の討伐）' },
  irredentism: { name: '同胞の土地の回収（民族統一）' },
  conquest: { name: '征服の勢い' },
};

/**
 * 講和で取る州の数の、戦争目的ごとの倍率。征服・略奪・聖戦は広く取り、資源・港・要衝・聖地のような
 * 限られた目的は、目的の州とそのまわりで止める
 */
export const GOAL_MULT: Record<MotiveKind, number> = {
  conquest: 1.5, nomad: 1.3, holy: 1.3, irredentism: 1.2, food: 1, security: 1, basin: 1,
  resource: 0.6, rivermouth: 0.6, sea: 0.6, trade: 0.6, sanctuary: 0.6,
};

/**
 * 計算した値: 保存値から再現できる判定の根拠（入力値・比較対象・閾値・成否）。
 * chain（因果の物語）は地理から立てた解釈で、facts が実際に計算した条件。
 */
export interface Fact {
  /** 一意の根拠 ID（出来事の計算値は record が振る: `ev:<出来事の番号>/f<番号>`） */
  id?: string;
  /** 対象（例: `polity:5`・`province:120`。出来事の計算値は record が出来事の対象を入れる） */
  target?: string;
  /**
   * 時点（年）: 値が観測・計算された年（ループ 6 の P0-3）。省くと record が出来事の年を入れる。
   * 最盛期の値のように、出来事の年より前に観測した値は withMeta で観測年を渡す
   */
  year?: number;
  /** 記録した年（出来事の年。record が付ける）。観測年（year）と違えば、過去の値を後の出来事で記録したもの */
  recordedYear?: number;
  label: string;
  /** 値。無限大（到達不能など）は JSON で null になるので、infinite にも符号を残す */
  value: number;
  /** 比較の仕方（例: '> 0.3'、'0.6〜1.6'）。導出の式ではない */
  test?: string;
  /** 導出の式（あれば。比較の条件は test） */
  formula?: string;
  unit?: string;
  /** 条件を満たしたか（判定に使わない参考値は undefined） */
  met?: boolean;
  /** 対象の由来（架空の対象なら 'fictional'。省くと出来事の既定） */
  subject?: ClaimSubject;
  /** 値が無限大（1 = +∞・-1 = −∞）。保存して読み直しても、数値の欠損（null）と区別する */
  infinite?: 1 | -1;
  /** 値が数える・並べる対象の ID 一覧（例: 加勢した国 `polity:3`）。主張に国名を並べるときは、この一覧と同じ国を書く */
  members?: string[];
  /** 個別の対象を持たず、出来事全体の対象（関係する国すべて）を入れた計算値（record が付ける） */
  targetFromEvent?: true;
  /** 意味 ID（省くとラベル）。文中の数量（ClaimQuantity.meaning）と照合する */
  meaning?: string;
  /** 比較の閾値の数値（文に閾値を書くときは、test の文字列ではなくこの値から作る） */
  threshold?: number;
  /**
   * この計算値が何についての値か（ループ 12 の P1-1）: 資源の鉱床の条件なら `resource:<資源>`、国境の障壁なら `border:<地形>`。
   * 文の差し込み値（同定の計算値）が、計算に実際に使った条件の対象と同じかを監査が照合する（同定の計算値どうしの自己一致にしない）
   */
  ident?: string;
  /** 条件は満たしたが、この出来事の文が使わなかった分岐の参考値（条件の根拠の棚卸しの対象外。文はこの条件を主張しない） */
  branchUnused?: true;
}

export function fact(label: string, value: number, test?: string, met?: boolean, unit?: string): Fact {
  const f: Fact = { label, value, test, met, unit };
  if (value === Infinity) f.infinite = 1;
  else if (value === -Infinity) f.infinite = -1;
  return f;
}
/** 計算値に、個別の対象（target）・導出の式（formula）・対象の一覧（members）を付ける。
 *  record は target を持つ計算値の対象を上書きしない（攻撃側・防衛側・争う州を区別する） */
export function withMeta(f: Fact, meta: Pick<Fact, 'target' | 'formula' | 'members' | 'meaning' | 'threshold' | 'year' | 'branchUnused' | 'ident'>): Fact {
  return { ...f, ...Object.fromEntries(Object.entries(meta).filter(([, v]) => v !== undefined)) };
}
/**
 * 差し込み値の同定の計算値（ループ 11 の P1-1）: 主体（target）の、その時点（year。省くと出来事の年）の名前の ID（members に 1 件）。
 * 文の差し込み値（宗教・民族・資源・教義・政体・成立理由・動機・地形）はこの計算値に結び、監査は ID・主体・時点で照合する。値は一覧の件数（1）
 */
export function idFact(label: string, ref: string, target: string, year?: number): Fact {
  return withMeta(fact(label, 1), { target, members: [ref], meaning: `同定: ${label}`, year });
}
/** 宗教の差し込み値の名前（-1 = 祖霊・精霊信仰。文によって短い呼び方「祖霊信仰」も使う） */
export const NO_RELIGION_NAMES = ['祖霊・精霊信仰', '祖霊信仰'] as const;
/** 民族の差し込み値の名前（-1 = 支配民族のない国） */
export const NO_CULTURE_NAMES = ['他民族', '—'] as const;
/**
 * 年代記の文に書く州の呼び名（例: 「沿岸（12°N）」）。一意ではない（同じ呼び名の州が複数ありうる）。
 * 条件の監査（claimAudit）が、文中の呼び名と計算値の州の対象（province:）を照合するために共有する（ループ 8 の P1-3）
 */
export function regionLabel(p: { riverMouth: boolean; coastal: boolean; nomadic: boolean }, irrigated: boolean, latDeg: number): string {
  const r = p.riverMouth ? '大河の河口' : irrigated ? '河川沿いの平野' : p.coastal ? '沿岸' : p.nomadic ? '草原' : latDeg > 0 ? '北方' : '南方';
  return `${r}（${Math.abs(Math.round(latDeg))}°${latDeg >= 0 ? 'N' : 'S'}）`;
}
/** 州の呼び名を、保存した歴史から作り直す（年代記の生成と同じ式） */
export function regionLabelOf(h: Pick<History, 'world' | 'map'>, i: number): string {
  const g = getGrid();
  const p = h.map.provinces[i];
  const latDeg = (g.rowLat[Math.floor(p.center / g.W)] * 180) / Math.PI;
  return regionLabel(p, p.cells.some((c) => h.world.ecology.irrigable[c] === 1), latDeg);
}
/** 文中の州の呼び名 */
export const REGION_LABEL_RE = /(?:大河の河口|河川沿いの平野|沿岸|草原|北方|南方)（\d+°[NS]）/g;
/** 対象の書き方（年代記の計算値・主張の根拠で共通） */
export const polityRef = (id: number) => `polity:${id}`;
export const provinceRef = (id: number) => `province:${id}`;

/**
 * 魔石による戦力の上乗せ（戦力 = 基礎戦力 × (1 + MIL_BONUS × 軍事への配分の充足率)）。
 *  - rate: 魔石なしの基礎戦力に対する増加率（MIL_BONUS × 充足率）。年代記の「戦力は +X%」はこの値から作る
 *  - share: 上乗せ後の総戦力に占める魔石分の割合（rate / (1 + rate)）。rate とは別の量なので、別の計算値・別のラベルにする
 */
export function milBonusFacts(side: '攻撃側' | '防衛側', milUse: number, target: string): { rate: Fact; share: Fact } {
  const r = MIL_BONUS * milUse;
  return {
    rate: withMeta(ffact(`魔石による戦力の上乗せ率（${side}、魔石なしの基礎戦力に対する増加率）`, r), { target, formula: `MIL_BONUS ${MIL_BONUS} × 軍事への魔石の配分の充足率` }),
    share: withMeta(ffact(`魔石分が総戦力に占める割合（${side}、上乗せ後の総戦力に対する比。上乗せ率とは別の量）`, r / (1 + r)), { target, formula: '上乗せ率 / (1 + 上乗せ率)' }),
  };
}
/**
 * 魔族の魔法による戦力の上乗せ（戦力 = 基礎戦力 × (1 + MIL_BONUS × 軍事への配分の充足率) × (1 + MIL_BONUS × 魔族の魔法)）。
 * 魔族の魔法 = 国の住民 1 人あたりの魔族の魔法（魔族の割合 × 補充率 × 上限、住民で加重）。魔石を使わない（体内エネルギー）
 */
export function demonMilFacts(side: '攻撃側' | '防衛側', demonMagic: number, target: string): { magic: Fact; rate: Fact } {
  return {
    magic: withMeta(ffact(`住民 1 人あたりの魔族の魔法（${side}）`, demonMagic), { target, formula: 'Σ 住民 × 魔族の割合 × 補充率 × 上限 / Σ 住民（州の魔族の発生から）' }),
    rate: withMeta(ffact(`魔族の魔法による戦力の上乗せ率（${side}、魔族の魔法なしの戦力に対する増加率）`, MIL_BONUS * demonMagic), { target, formula: `MIL_BONUS ${MIL_BONUS} × 住民 1 人あたりの魔族の魔法` }),
  };
}
/** 年代記の魔族の魔法の段の文（上乗せ率から作る） */
export const demonMilStepQ = (nameA: string, nameB: string, rateA: Fact, rateB: Fact): QuantityText =>
  qt`魔族の魔法: 体内のマナで魔法を使う魔族の兵で、${nameA}の戦力は魔族の魔法なしより +${q(rateA, 'pct', 0, { about: rateA.target })}、${nameB}は +${q(rateB, 'pct', 0, { about: rateB.target })}`;
/** 年代記の魔石の段の文: 上乗せ率の計算値（rate）から作る（総戦力に占める割合は使わない） */
//  戦時の消費の倍率（固定の係数）は文に入れず、モデルの規則の段で別に示す
//  数量の主体（about）は各計算値の対象（攻撃側・防衛側）。監査は文中の直前の国名と照合する（取り違えの検出）
export const milStepQ = (nameA: string, nameB: string, rateA: Fact, rateB: Fact): QuantityText =>
  qt`魔石: 軍事に回した魔石で、${nameA}の戦力は魔石なしの基礎戦力より +${q(rateA, 'pct', 0, { about: rateA.target })}、${nameB}は +${q(rateB, 'pct', 0, { about: rateB.target })}`;
export const milStepText = (nameA: string, nameB: string, rateA: Fact, rateB: Fact) => milStepQ(nameA, nameB, rateA, rateB).text;
/** 年代記の局地的な兵力比の段の文（加勢・兵站・障壁を含む比であることを書く）。
 *  固定の係数（加勢の 0.3 倍・兵站の 1.2 など）は文に書かず、モデルの規則の段（WAR_RATIO_RULE）で別に示す。
 *  加勢した国の数は計算値（allies）から作る（数を渡せば、その数の計算値を作る） */
export const warRatioQ = (nameB: string, region: string, ratio: Fact, barrier: string | SlotToken, allies: Fact | number): QuantityText => {
  const fa = typeof allies === 'number' ? fact('加勢した国', allies, undefined, undefined, 'か国') : allies;
  return qcat(
    qt`能力: ${region}付近の局地的な兵力比は${nameB}の約 ${q(ratio, 'fixed', 1)} 倍（攻撃側 / 防衛側。`,
    fa.value ? qt`防衛側に加勢した ${q(fa, 'int')} か国の兵力の一部を含む。` : '加勢はない。',
    qt`双方の兵力は人口 × 尚武の気風 × 富 × 魔石 × 魔族の魔法 × 勢いで、首都からの距離による兵站の減衰、国境の障壁「${barrier}」・砦・政体の防衛係数を考慮。国全体の動員力の比ではない）`,
  );
};
export const warRatioText = (nameB: string, region: string, ratio: Fact, barrier: string | SlotToken, allies: Fact | number) => warRatioQ(nameB, region, ratio, barrier, allies).text;

/** 局地的な兵力比の固定の係数（モデルの規則。計算値ではない） */
export const WAR_RATIO_COEF = { reachAtk: 1.2, momentumReach: 0.7, barrier: 0.8, fortress: 0.5, atWar: 0.6, crisis: 0.45, ally: 0.3 } as const;
/**
 * 局地的な兵力比の規則の文（warAttack・warDefense・warAllyFactor・warLocalRatio と同じ式）。
 * 条件つきの係数は「該当時の値、それ以外は 1」、防衛力と加勢の係数の下限 max(1, …) も実装どおりに書く（ループ 4 の P0-1）
 */
export const WAR_RATIO_RULE = 'モデルの規則: 局地的な兵力比 = 攻撃側の争う州での兵力 ÷ max(1, 防衛力) ÷ max(1, 加勢の係数)。'
  + `攻撃側の争う州での兵力 = 攻撃側の兵力 × exp(−攻撃側の首都からの距離 / (攻撃側の到達範囲 × (1 + ${WAR_RATIO_COEF.momentumReach} × 勢い) × ${WAR_RATIO_COEF.reachAtk}))。`
  + `防衛力 = 防衛側の兵力 × exp(−防衛側の首都からの距離 / (防衛側の到達範囲 × ${WAR_RATIO_COEF.reachAtk})) × (1 + ${WAR_RATIO_COEF.barrier} × 障壁) × (1 + ${WAR_RATIO_COEF.fortress} × 砦) × 政体の防衛係数 × 戦時中の係数 × 継承危機の係数。`
  + `戦時中の係数 = 防衛側が別の戦争の最中なら ${WAR_RATIO_COEF.atWar}、それ以外は 1。継承危機の係数 = 防衛側が王位継承の危機にあるなら ${WAR_RATIO_COEF.crisis}、それ以外は 1。`
  + `加勢の係数 = 1 + Σ（加勢国の兵力 × ${WAR_RATIO_COEF.ally} / max(1, 防衛力)）（加勢がなければ 1）。係数は仮置き`;

/** 局地的な兵力比の入力（年代記の計算値に保存し、保存値から比を再計算できる） */
export interface WarRatioInputs {
  /** 攻撃側の兵力（powerOf） */
  atkPower: number;
  /** 攻撃側の首都から争う州までの統治距離（届かなければ到達範囲 × 2） */
  atkDist: number;
  /** 攻撃側の実効の到達範囲（到達範囲 × (1 + 0.7 × 勢い)） */
  atkReach: number;
  defPower: number;
  defDist: number;
  /** 防衛側の到達範囲 */
  defReach: number;
  barrier: number;
  fortress: number;
  /** 政体の防衛係数（1 + 係数 × 州の尚武か砦） */
  defenseMult: number;
  atWar: 0 | 1;
  crisis: 0 | 1;
  /** 加勢した国の兵力（加勢した順） */
  allyPowers: number[];
}
/** 防衛側の州 t での防衛力 */
export function warDefense(x: WarRatioInputs): number {
  const proj = Math.exp(-x.defDist / (x.defReach * WAR_RATIO_COEF.reachAtk));
  return x.defPower * proj * (1 + WAR_RATIO_COEF.barrier * x.barrier) * (1 + WAR_RATIO_COEF.fortress * x.fortress) * x.defenseMult
    * (x.atWar ? WAR_RATIO_COEF.atWar : 1) * (x.crisis ? WAR_RATIO_COEF.crisis : 1);
}
/** 攻撃側の争う州での兵力 */
export const warAttack = (x: WarRatioInputs) => x.atkPower * Math.exp(-x.atkDist / (x.atkReach * WAR_RATIO_COEF.reachAtk));
/** 加勢の係数（1 + Σ 加勢国の兵力 × 0.3 / 防衛力。加勢した順に足す） */
export function warAllyFactor(x: WarRatioInputs, defense = warDefense(x)): number {
  let def = 1;
  for (const pc of x.allyPowers) def += (pc * WAR_RATIO_COEF.ally) / Math.max(1, defense);
  return def;
}
/** 局地的な兵力比（加勢なしの比 / 加勢の係数）。歴史の計算もこの関数を使う */
export function warLocalRatio(x: WarRatioInputs): { atk: number; defense: number; allyFactor: number; ratio: number } {
  const atk = warAttack(x);
  const defense = warDefense(x);
  const allyFactor = warAllyFactor(x, defense);
  return { atk, defense, allyFactor, ratio: atk / Math.max(1, defense) / Math.max(1, allyFactor) };
}

/**
 * 講和で移った州の 3 つの計算値（講和で獲得・併合で追加・総数）と州 ID の一覧。
 * 年代記の文はこの 3 つの値から作り、講和 + 併合 = 総数・一覧の一致を検査する
 */
export function peaceTransferFacts(peace: readonly number[], annexed: readonly number[], target: string): { peace: Fact; annex: Fact; total: Fact } {
  return {
    peace: withMeta(fact('講和で獲得した州（講和の条件で移った州）', peace.length, undefined, undefined, '州'), { target, members: peace.map(provinceRef) }),
    annex: withMeta(fact('併合で追加移転した州（講和の後に残った州。併合しなければ 0）', annexed.length, undefined, undefined, '州'), { target, members: annexed.map(provinceRef) }),
    total: withMeta(fact('移転した州の総数（講和 + 併合）', peace.length + annexed.length, undefined, undefined, '州'), { target, members: [...peace, ...annexed].map(provinceRef), formula: '講和で獲得した州 + 併合で追加移転した州' }),
  };
}
/** 講和の段の文（3 つの計算値の値と一覧・講和の上限の計算値から作る） */
export function peaceQ(f: { peace: Fact; annex: Fact; total: Fact }, loserName: string, budget: Fact | number, capped: boolean, goalName: string | SlotToken): QuantityText {
  if (f.annex.value > 0) {
    return qt`→ 講和で ${q(f.peace, 'int')} 州を獲得。残る ${q(f.annex, 'int')} 州も明け渡され、${loserName}は併合される（移転は計 ${q(f.total, 'int')} 州。同じ年の「併合」の記録と同じ出来事）`;
  }
  const fb = typeof budget === 'number' ? fact('講和で取れる州の上限', budget, undefined, undefined, '州') : budget;
  return qt`→ 講和で ${q(f.peace, 'int')} 州を獲得（戦争目的「${goalName}」と兵力比から最大 ${q(fb, 'int')} 州${capped ? '。兵站の届かない州は取らない' : ''}）`;
}
export function peaceText(f: { peace: Fact; annex: Fact; total: Fact }, loserName: string, budget: Fact | number, capped: boolean, goalName: string | SlotToken): string {
  return peaceQ(f, loserName, budget, capped, goalName).text;
}
/** 保存したもの（JSON）から読んだ計算値を戻す: 無限大は null になっているので infinite から復元する */
export function reviveFact(f: Fact): Fact {
  if (f.infinite) return { ...f, value: f.infinite * Infinity };
  return f;
}

export interface Motive {
  kind: MotiveKind;
  weight: number;
  /** 解釈（地理からの仮説）。型つきの段を含められる */
  chain: Step[];
  /** 計算した根拠 */
  facts: Fact[];
}

/**
 * 政体の候補。選び方は 2 段階:
 *  1. 成立条件（地理）: 候補ごとの地理の条件を満たすか（met）。満たさない候補は選ばれない
 *  2. 重み: 条件を満たした候補の重み = (地理 + 近隣の制度 + 分離元の継承) × 草原の係数。重みに比例して乱数で 1 つ選ぶ
 * 分類の単位: 政体の種類は国ごとに成立時に 1 回だけ決める「統治の担い手」（王権・祭司団・軍事貴族・商人の寡頭制・
 * 魔術師の評議会・部族連合）。以後は変わらない。統治の形（首長国・小王国・封建・官僚・灌漑）は年ごとの規模と行政の段階で、別の軸
 */
export interface KindCandidate {
  kind: PolityKind | 'irrigation';
  label: string;
  /** 地理の条件を満たす（満たさない候補の重みは 0） */
  met: boolean;
  facts: Fact[];
  /** 選ばれる重み（地理 + 近隣の制度の伝播 + 分離元の継承） */
  weight?: number;
  /** 選ばれる確率 = 重み / 重みの合計 */
  p?: number;
  /** 採用された候補 */
  chosen?: boolean;
  /** 満たした成立条件（条件を満たした候補だけ。説明と制度の効果に使う） */
  basis?: KindBasis[];
  /** 重みの内訳（条件を満たした候補だけ）。weight = (geo + diffusion + inherit) × steppe */
  weights?: { geo: number; diffusion: number; inherit: number; steppe: number };
}

/**
 * 政体の成立理由（満たした地理の条件）。同じ辺境伯領でも、魔物に備えたものと遊牧民との境を守るものでは説明と効果が違う
 */
export type KindBasis = 'nomadic' | 'sanctuary' | 'holyCity' | 'monsters' | 'nomadFrontier' | 'arcane' | 'demonMagic' | 'riverMouth' | 'port' | 'inlandHub' | 'irrigation' | 'farming';
export const BASIS_LABEL: Record<KindBasis, string> = {
  nomadic: '遊牧適地', sanctuary: '聖地（マナの泉）', holyCity: '宗教が生まれた州', monsters: '魔物の脅威（尚武・要害）', nomadFrontier: '遊牧民との境',
  arcane: '魔導適性と魔石の産地', demonMagic: '魔族の魔法', riverMouth: '大河の河口の港', port: '交易量の多い港', inlandHub: '内陸の水運の結節点', irrigation: '乾燥地の灌漑', farming: '農耕の人口',
};
/** 採用された候補の政体と成立理由の文（候補の名前は複数の理由をまとめたものなので、説明には実際に満たした理由を使う） */
export const kindText = (c: KindCandidate) => `${KIND_NAME[c.kind === 'irrigation' ? 'kingdom' : c.kind]}（${(c.basis ?? []).map((b) => BASIS_LABEL[b]).join('・') || c.label}）`;
/** 遊牧民との境の辺境伯領が、境の州で砦と常備の騎兵を防衛に使える強さ（魔物の辺境伯領の尚武に相当。仮置き） */
export const FRONTIER_FORT = 0.5;

export type EventKind = 'agriculture' | 'found' | 'war' | 'secession' | 'fall' | 'famine' | 'annex' | 'religion' | 'convert' | 'culture' | 'deplete' | 'decline' | 'civilwar' | 'collapse' | 'relocate' | 'voyage' | 'eruption' | 'epidemic';

export interface HistEvent {
  /**
   * 出来事の安定 ID（ループ 9 の P0）: 記録した順の番号から `ev:<番号>`。同じ歴史の中で一意。
   * 人物の移転の照合は、年・種類・題・州の類似ではなくこの ID で同じ出来事かを判定する（古い保存・ID のない出来事は判定できないとする）
   */
  id?: string;
  /**
   * 同じ移転の二重記録（ループ 9 の P0）: 講和の後の併合（peaceAnnex）が、同じ年のどの戦争の講和の移転を記録し直したものか（戦争の出来事の id）。
   * 戦争と講和の後の併合は同じ州の移転を 2 つの出来事として記録するので、明示的に結ぶ
   */
  transferOf?: string;
  /**
   * 題を作った構造化記録（ループ 9 の P1-2）: 国・役割・分立のほかに題に出る宗教・民族の ID と、同じ種類の出来事の題の型。
   * 計算済みの歴史として表示する前に、題をこの記録と出来事の種類・役割から作り直して照合する（claimAudit.ts expectedTitle）
   */
  about?: { religion?: number; culture?: number; fromCulture?: number; variant?: 'stateFaith' | 'capitalConverts' | 'militant' };
  /**
   * 遷都の理由（次の作業 8 周目）: lost = 首都を失った国が残る州へ移した / chosen = 首都の適合度の天秤（慣性つき）で自ら移した。
   * 版 21 以前の遷都の記録にはない（すべて lost）
   */
  relocation?: 'lost' | 'chosen';
  /**
   * 外洋の航路（次の作業 12 周目、版 26 以降）: 航路の段階（discover = 発見・航路の記録 / trade = 航路に交易の流れ / colony = 植民）、
   * 航路の番号（History.oceanRoutes）、出発の港の州（from）と到着・植民の州（to）。
   * 版 28（次の作業 17 周目）から: contact = 初接触の人口減少（route は最初の接触の航路、to は人口が減ったまとまりの代表の州。OceanRoute.contacts と同じ記録）、
   * drift = 漂着（航路ではないので route = -1。drift は History.drifts の番号、from は港の州、to は流れ着いた州）
   */
  voyage?: { stage: VoyageStage; route: number; from: number; to: number; drift?: number };
  /** 大噴火（次の作業 52 周目、版 34 以降）: 噴火の記録の番号（History.eruptions） */
  eruption?: number;
  /** 疫病の大流行（次の作業 53 周目、版 35 以降）: 疫病の記録の番号（History.epidemics） */
  epidemic?: number;
  year: number;
  kind: EventKind;
  title: string;
  /** 原因 → 結果 の連鎖（表示用の文。数値の根拠は facts） */
  chain: string[];
  /** 連鎖の各段の型つきの主張（chain と同じ順・同じ数）。生成時に型を決める */
  claims?: Claim[];
  /** この出来事の既定の対象の由来（facts に subject がなければこれ） */
  subject?: ClaimSubject;
  /** 計算した根拠（判定に使った入力値・比較対象・閾値） */
  facts?: Fact[];
  /** 戦争: 動機ごとの重みと根拠 */
  evidence?: { kind: MotiveKind; weight: number; facts: Fact[] }[];
  /** 関係する国（先頭が主体） */
  polities: number[];
  province: number;
  /** 戦争: 主な動機 */
  motives?: MotiveKind[];
  /** 戦争: 勝敗（攻撃側が勝ったか） */
  success?: boolean;
  /** フェーズ 2 で、提示した分岐点のカードから選ばれた結果（乱数で決まった場合はなし） */
  decision?: { id: string; key: string; mode: DecisionReply['mode'] };
  /** 独立: 核の州が実際に通った分岐と閾値（連鎖の距離の段はここから作る） */
  secession?: SecessionBasis;
  /**
   * 独立: 独立後の首都の州（次の作業 9 周目、版 23 以降）。独立した州の全体を新国の政体の重みで評価し、首都の適合度の最も高い州。
   * 出来事の州（province）は独立の核の州で、首都と違うことがある。版 22 以前の記録にはない（首都 = 核の州）
   */
  capital?: number;
  /**
   * 滅亡・講和の後の併合（戦争で全土を失った国。outcome.how = fall / peaceAnnex）: 失った首都の州（次の作業 22 周目追補、版 29 以降）。
   * 首都を失った判定（首都の州の持ち主が変わった）に使った州の記録で、判定・乱数には使わない。同じターンの前の遷都の遷都先が、
   * 滅亡の時点まで首都だったことを監査が辿るために使う（claimAudit.ts branchIssues の relocate）。版 28 以前の記録にはない
   */
  lostCapital?: number;
  /**
   * 滅亡・講和の後の併合・服属（outcome.how = fall / peaceAnnex / submit）: 勝った国に移った、消えた国の魔石の備蓄 [マナ]（次の作業 24 周目。服属は 49 周目、版 31 から）。
   * 奪った時点（そのターンの魔石の配分の後）の滅びた国の備蓄で、奪わなかった（備蓄がなかった）ときは 0。判定・乱数には使わない。
   * 鉱床も採掘もない国の魔石の配分の出どころ（crystalOrigin.ts）を記録から辿るために使う。24 周目より前の記録にはない（量は照合できない）
   */
  capturedReserve?: number;
  /** 戦争: 人口の損失と、勝った側の費用（次の作業 50 周目、版 32 から。warCost.ts）。費用を計算しない歴史にはない */
  warCost?: WarCostRecord;
  /** 戦争: 攻撃側・防衛側・争う州・加勢した国（polities の並びに頼らず、個別の対象として持つ） */
  roles?: { attacker: number; defender: number; province: number; allies: number[] };
  /**
   * 勝敗と移転の向き（ループ 6 の P0-4）: 戦争・併合・服属・滅亡で、勝った側（winner）・負けた側（loser）と、
   * 負けた側から勝った側へ移った州（gained）。配列の位置に頼らず、人物などはこれで勝者と獲得州を確かめる。
   * how: war = 戦争の講和 / peaceAnnex = 講和の後の併合 / submit = 服属 / fall = 首都を落として滅ぼした
   */
  outcome?: { winner: number; loser: number; gained: number[]; how: 'war' | 'peaceAnnex' | 'submit' | 'fall' };
  /** 分立（内戦・中央崩壊）: 元の国（from）と、新しく立った国（parties。元の国を含まない） */
  split?: { from: number; parties: number[] };
  /**
   * この出来事が動かした州の前後（ループ 11 の P1-2）: 州（p）・移る前の国（from）・移った先の国（to）・歴史の計算の中で州を動かした順番（seq）。
   * 年ごとの記録（snapshots）は 1 ターンの終わりの状態しか持たないので、同じターンに別の出来事が同じ州を動かすと前後の記録では照合できない。
   * 出来事ごとの前後と順番を残し、前のターンの記録 → 同じターンの移転（順番どおり）→ この年の記録 の連鎖で照合する
   */
  moves?: ProvinceMove[];
}
/** 外洋の出来事の段階（版 28 で contact・drift を追加） */
export type VoyageStage = 'discover' | 'trade' | 'colony' | 'contact' | 'drift';
/** 州の移転の 1 件（HistEvent.moves） */
export interface ProvinceMove { p: number; from: number; to: number; seq: number }

/** 歴史の計算が 1 歩ごとに返すもの: 分岐点（応答を待つ）か、ターンの終わり */
export type HistoryYield =
  | { type: 'decision'; decision: Decision }
  | { type: 'turn'; year: number; history: History };

export type PolityKind = 'kingdom' | 'theocracy' | 'march' | 'horde' | 'merchant' | 'arcane';

/**
 * 政体ごとの力学係数（第 3 ラウンド §3）。値はすべて仮置きで、根拠は成り立ちの条件とそのコスト。
 * - 辺境伯領: 魔物に備えた城壁と常備の戦士団を防衛に使える（防衛力 × (1 + defense × 防衛する州の尚武)）。
 *   戦士団を養う負担と、魔物の出る街道 → 交易の富 × trade
 * - 商業共和国: 港の商人組合が関税と仲介を握る（沿岸・河口の州の交易の富 × portTrade）。
 *   市民は兵役より傭兵を雇う → 徴兵 × levy（富による戦力の上乗せは全政体共通）
 * - 魔導国: 学院が魔道具の技術を集める（魔導産業の富 × magi）。評議会は常備軍を小さく保つ → 徴兵 × levy
 * 王国・教国・ハン国は 1（教国は宗教の伝播、ハン国は遊牧と略奪の別の処理を持つ）
 */
export interface KindEffect { levy: number; defense: number; trade: number; portTrade: number; magi: number }
/** 政体の種類の名前 */
export const KIND_NAME: Record<PolityKind, string> = { kingdom: '王国', horde: '遊牧国家', theocracy: '教国', march: '辺境伯領', merchant: '商業共和国', arcane: '魔導国' };

export const KIND_EFFECT: Record<PolityKind, KindEffect> = {
  kingdom: { levy: 1, defense: 0, trade: 1, portTrade: 1, magi: 1 },
  theocracy: { levy: 1, defense: 0, trade: 1, portTrade: 1, magi: 1 },
  horde: { levy: 1, defense: 0, trade: 1, portTrade: 1, magi: 1 },
  march: { levy: 1, defense: 0.6, trade: 0.85, portTrade: 1, magi: 1 },
  merchant: { levy: 0.8, defense: 0, trade: 1, portTrade: 1.3, magi: 1 },
  arcane: { levy: 0.85, defense: 0, trade: 1, portTrade: 1, magi: 1.3 },
};
/**
 * 内戦・分裂・独立で立つ国の成立文に添える、制度の効果のモデルの段。
 * 建国（foundingSteps）と同じく、遊牧民との境の辺境伯領と内陸の水運の共和国は、計算していない部分を明記する
 */
export function kindModelNotes(c: KindCandidate): Step[] {
  const b = c.basis ?? [];
  const out: Step[] = [];
  if (c.kind === 'march' && b.includes('nomadFrontier')) {
    out.push(mE(`→ 制度の効果: 境の州の防衛に、砦と常備の騎兵を表す係数 ${FRONTIER_FORT} を与える（仮置き。遊牧集団の実在・略奪・砦の建設は計算していない）`));
  }
  if (c.kind === 'merchant' && b.includes('inlandHub')) {
    out.push(mE(`→ 制度の効果: 大河か湖に面する州の交易の富 ×${KIND_EFFECT.merchant.portTrade}（内陸の水運。仮置き。川の可航性・積み替え・通行税と土地の収入の比較は計算していない）`));
  }
  // 魔導国（優先度 1c）: 分裂・独立で立つ魔導国も、建国と同じく満たした成立条件の計算値を段に結ぶ（候補の facts。新しい因果は足さない）
  if (c.kind === 'arcane') {
    const f = (label: string) => c.facts.find((x) => x.label === label);
    const fa = f(ARCANE_APT_LABEL), fc = f(ARCANE_CRYSTAL_LABEL), fd = f(ARCANE_DEMON_LABEL);
    if (b.includes('arcane') && fa && fc) {
      out.push(cF(qt`→ 成立の根拠: 魔導適性 ${q(fa)} が魔導国の基準 ${q(fa, 'fixed', 2, { role: 'threshold' })} を上回り、州か隣の州に掘れる魔石の鉱床がある（人は魔石を掘って魔法を使う）`, fc));
    }
    if (b.includes('demonMagic') && fd) {
      out.push(cF(qt`→ 成立の根拠: 住民 1 人あたりの魔族の魔法 ${q(fd)} が魔族の魔導国の基準 ${q(fd, 'fixed', 2, { role: 'threshold' })} 以上（体内のマナで魔法を使う魔族が多く、魔石によらない）`),
        mF(`→ モデルの規則: 魔族の魔法 = 魔族の割合 × 補充率 × 上限 ${DEMON_MAGIC_CAP}。魔族の割合はマナの濃さによる魔物の知性化と人の系統の変異から（係数は仮置き）`));
    }
  }
  return out;
}
/** 魔導国の候補の計算値の名前（建国・分裂・独立の段が同じ計算値を引く） */
export const ARCANE_APT_LABEL = '魔導適性（マナ・魔石）';
export const ARCANE_CRYSTAL_LABEL = '州か隣の州に掘れる魔石の鉱床がある（人は魔石を掘って魔法を使う）';
export const ARCANE_DEMON_LABEL = '住民 1 人あたりの魔族の魔法（体内のマナ。魔石によらない）';
/** 段が依存する計算値（記録の facts に入れる分） */
export const stepUses = (ss: readonly Step[]): Fact[] => ss.flatMap((x) => (typeof x === 'string' ? [] : [...(x.uses ?? [])]));
/** 辺境伯領の判定: 尚武・要害が、世界の定住地の平均（収容力加重）をこれだけ上回る */
export const MARCH_MARGIN = { martial: 0.4, fortress: 0.5 };
/** 魔導国の判定: 魔導適性が、世界の定住地の平均（収容力加重）をこれだけ上回る */
export const ARCANE_MARGIN = 0.4;
/**
 * 魔族の魔導国の基準: 州の住民 1 人あたりの魔族の魔法（魔石を需要どおり使う人 = 1）がこれ以上なら、魔石がなくても魔導国になり得る。
 * 0.1 は、補充が満ちた土地で住民の 2 割ほどが魔族（上限 0.5 の魔法）に当たる（仮置き）
 */
export const ARCANE_DEMON_MIN = 0.1;
/**
 * 商業共和国の判定（交易量は世界最大 = 1）: 河口のない港は交易量がこれを超えるとき。
 * 内陸では、大河が流れるか湖に面する州（水運がある）で、交易量が INLAND_TRADE を超えるとき（海の輸送より高くつくので、港の倍）
 */
export const PORT_TRADE = 0.15;
export const INLAND_TRADE = 0.3;
/** 辺境伯領の判定: 遊牧の州と、越えやすい陸の境（障壁がこれ未満）で接する */
export const NOMAD_FRONTIER_BARRIER = 0.6;
/**
 * 商業共和国の交易の上乗せ（portTrade）を掛ける州か: 沿岸・河口の州。内陸の水運（inlandHub）で成立した共和国は、
 * 成立理由に合わせて大河が流れる（灌漑可能）か湖に面する州にも掛ける（ラウンド 1 で成立理由と効果を対応させた）
 */
export function merchantWater(kind: PolityKind, basis: readonly KindBasis[] | undefined, p: { coastal: boolean; riverMouth: boolean; lakeCells: readonly number[] }, riverProv: boolean): boolean {
  if (p.coastal || p.riverMouth) return true;
  return kind === 'merchant' && (basis ?? []).includes('inlandHub') && (riverProv || p.lakeCells.length > 0);
}

export interface Polity {
  id: number;
  name: string;
  kind: PolityKind;
  color: [number, number, number];
  founded: number;
  fell: number | null;
  /** 建国の因果連鎖（地理から立てた解釈） */
  origin: string[];
  /** 政体の候補ごとの判定根拠（優先順） */
  kindCandidates: KindCandidate[];
  /** 起源の州 */
  originProvince: number;
  /** 分離独立元（なければ -1） */
  parent: number;
  /** 成立理由（採用された候補が満たした条件）。古い保存データにはないので省略可 */
  basis?: KindBasis[];
}

export interface Culture {
  id: number;
  /** 民族名（〜人） */
  name: string;
  /** 語族（農耕の起源・草原の民ごと） */
  family: number;
  parent: number;
  color: [number, number, number];
  founded: number;
  origin: number;
  chain: string[];
  /** モデル言語の id（languageModels.ts。祖は現実の語族の祖語、子は姉妹言語）。古い版の歴史にはない */
  model?: string;
}

export type ReligionKind = 'spring' | 'sky' | 'war' | 'arcane' | 'river';

export const RELIGION_KIND: Record<ReligionKind, string> = {
  spring: '泉の信仰（マナ崇拝）',
  sky: '天空神の一神教',
  war: '武神と守護聖人の信仰',
  arcane: '魔導の学派',
  river: '豊穣の神々（多神教）',
};

export interface Religion {
  id: number;
  name: string;
  kind: ReligionKind;
  color: [number, number, number];
  founded: number;
  origin: number;
  chain: string[];
  /** 分かれた元の宗教（なければ -1。古い保存にはない） */
  parent?: number;
  /** 聖戦を説くようになった年（説かなければ null。古い保存にはない） */
  militant?: number | null;
}

/** 魔石の収支（世界全体、0 年からの累計）[マナ] */
export interface CrystalLedger {
  /** 0 年の在庫の合計 */
  initial: number;
  /** 結晶化して在庫に加わった量 */
  supplied: number;
  /** 掘り出して国の備蓄に入った量（備蓄の上限を超えて鉱床に戻した分を除く） */
  mined: number;
  /** 備蓄の上限を超えたので、掘らずに鉱床に残した量 */
  returned: number;
  usedInd: number;
  usedMil: number;
  /** 滅んだ国・服属した国から、勝った国に移った備蓄 */
  captured: number;
  /** 国どうしの売買で送り出した量と、そのうち運ぶ間に失われた量（次の作業 49 周目、版 31） */
  traded: number;
  lost: number;
  /** 現在の在庫の合計（全州） */
  stock: number;
  /** 現在の備蓄の合計（全国） */
  reserve: number;
}

export interface Snapshot {
  year: number;
  /** 州 → 国 id（-1 = 無主） */
  owner: Int16Array;
  /** 国 → 首都の州（-1 = 滅亡） */
  capital: Int32Array;
  /** 国 → 富（= 交易の富 + 魔導産業の富 − 統合の途中の土地から届かない分 + 魔石の売買の収支 − 戦費） */
  wealth: Float32Array;
  /** 国 → 交易の富（通行税・関税）。統合の途中の土地の分も全部含む（届かない分は integrationLoss で引く） */
  tradeWealth: Float32Array;
  /** 国 → 魔導産業の富（魔道具の生産と輸出）。統合の途中の土地の分も全部含む */
  magiWealth: Float32Array;
  /** 国 → 統合の途中の土地の交易・魔導産業の富のうち、中央に届かない分（0 以上。次の作業 50 周目、版 32） */
  integrationLoss: Float32Array;
  /** 国 → このターンに勝った戦争の戦費として富から引いた分（0 以上。版 32） */
  warSpend: Float32Array;
  /** 国 → このターンに勝った戦争で備蓄から使った魔石 [マナ / ターン]。軍事への配分（crystalMilUse）とは別（版 32） */
  crystalWarUse: Float32Array;
  /** 国 → ターンの終わりの戦争の疲弊（版 32） */
  fatigue: Float32Array;
  /** 州 → 統合の度合い 0..1（力で取られていない州は 1。版 32） */
  integration: Float32Array;
  /** 州 → 灌漑地の塩分 0..1（川の水に頼る畑のない州・乾いていない州は 0。次の作業 51 周目、版 33。salinity.ts） */
  salinity: Float32Array;
  /** 国 → 魔石の売買の収支（売った対価 − 買った対価）[富。1 年あたり]。このターンに富が減って払いきれない国は、富が 0 になる所まで（次の作業 49 周目、版 31） */
  crystalIncome: Float32Array;
  /** 国 → 売りに出した魔石の量 [マナ / ターン]（売れた量は crystalDeals） */
  crystalOffer: Float32Array;
  /** このターンの魔石の売買（決めた順 = 日数の短い順） */
  crystalDeals: readonly CrystalDeal[];
  /** 国 → 産業への魔石の配分の充足率 0..1（配分量 / 産業の需要） */
  crystalUse: Float32Array;
  /** 国 → 軍事への魔石の配分の充足率 0..1 */
  crystalMilUse: Float32Array;
  /** 国 → 魔石が足りないときに軍事へ回す割合（国の性格で決まる） */
  crystalMilShare: Float32Array;
  /** 国 → 魔石の備蓄 [マナ] */
  crystalReserve: Float32Array;
  /** 国 → このターンの年間採掘量 [マナ/年] */
  crystalMined: Float32Array;
  /** 魔石の収支（世界全体、累計）。初期在庫 + 結晶化 = 在庫 + 備蓄 + 産業で使った量 + 軍事で使った量 + 運ぶ間に失われた量 */
  crystalLedger: CrystalLedger;
  /** 州 → 魔導産業の稼働度 0..1（魔導適性 × 国の魔石の充足率） */
  magi: Float32Array;
  /** 州 → 人口 [人] */
  population: Float32Array;
  /** 州 → 文化（-1 = 狩猟採集民） */
  culture: Int16Array;
  /** 州 → 宗教（-1 = 祖霊・精霊信仰） */
  religion: Int16Array;
  /** 州 → 魔石の在庫（マナ量。年間供給で増え、採掘で減る） */
  crystalStock: Float32Array;
}

/** 交易網の区間（隣接する 2 州の間） */
export interface TradeEdge {
  a: number;
  b: number;
  /** 区間を通る交易量 0..1（世界最大 = 1, 平方根で圧縮） */
  flow: number;
  sea: boolean;
  /** 外洋の航路の区間（航路の番号。次の作業 12 周目） */
  ocean?: number;
}

/** 50 年ごとの交易網 */
export interface TradeEpoch {
  year: number;
  /** 州 → 交易の通行量 0..1（世界最大 = 1） */
  traffic: Float32Array;
  edges: TradeEdge[];
  /** 塩の収支（産地 → 消費 → 交易路での輸送 → 輸入後の不足量） */
  salt: SaltBalance;
}

export interface HistoryOptions {
  /** 交易路で塩を運ぶか（false = 自給だけ。比較実験用） */
  saltTrade?: boolean;
  /**
   * 歴史用シード（世界生成のシードとは別）。同じ大陸でも、これを変えると違う歴史になる。
   * 省略・空文字なら世界のシードを使う（歴史用シードを導入する前と同じ乱数。既存の保存はこれで再生される）
   */
  historySeed?: string;
  /**
   * 陸の人の移動（州間人口移動。次の作業 22 周目、migration.ts）を計算するか。既定は計算する（版 29、次の作業 22 周目追補）。
   * 明示的に false のときだけ計算しない（版 28 と同じ人口の推移。比較・試験用）。
   * 計算すると人口の推移が変わり、兵力・国家形成・戦争を通じて歴史の結果が変わる（乱数の引き方は変わらない）。
   * 計算した歴史には History.migration = true と記録（migrations・migrationTurns）が付く
   */
  migration?: boolean;
  /** 国どうしの魔石の売買（次の作業 49 周目、crystalTrade.ts）を計算するか。明示的に false のときだけ計算しない（比較・試験用） */
  crystalTrade?: boolean;
  /** 勝った側の戦争の費用と連戦の疲弊（次の作業 50 周目、warCost.ts）を計算するか。明示的に false のときだけ計算しない（比較・試験用） */
  warCost?: boolean;
  /** 力で取った土地の統合の時間（次の作業 50 周目、warCost.ts）を計算するか。明示的に false のときだけ計算しない（比較・試験用。warCost・salinity・eruption・epidemic も false なら版 31 と同じ歴史） */
  integration?: boolean;
  /** 灌漑地の塩分（次の作業 51 周目、salinity.ts）を計算するか。明示的に false のときだけ計算しない（比較・試験用。eruption・epidemic も false なら版 32 と同じ歴史） */
  salinity?: boolean;
  /** 大噴火（次の作業 52 周目、eruption.ts）を計算するか。明示的に false のときだけ計算しない（比較・試験用。epidemic も false なら版 33 と同じ歴史） */
  eruption?: boolean;
  /** 疫病（次の作業 53 周目、epidemic.ts）を計算するか。明示的に false のときだけ計算しない（比較・試験用。版 34 と同じ歴史） */
  epidemic?: boolean;
  /** true のときだけ、版 30 の魔石の計算（売買なし・服属した国の備蓄は帳簿に残る・生成は今の 100 倍）で歴史を解く。戦費と統合（版 32）・灌漑地の塩分（版 33）・大噴火（版 34）・疫病（版 35）も止める。歴史の結果は版 30 と同じ。比較・試験用で、画面・保存からは使わない */
  crystalV30?: boolean;
}

/** 実際に使う歴史用シード: 指定がなければ（空文字も）世界のシード */
export function effectiveHistorySeed(world: World, historySeed?: string | null): string {
  return historySeed ? historySeed : String(world.params.seed);
}

/** 国の塩の不足率（輸入後の不足量 / 需要）がこれ以上なら、塩の産地を求める動機になる */
export const SALT_SHORT = 0.25;

export interface History {
  world: World;
  /**
   * この歴史を計算した歴史エンジンの版（次の作業 9 周目、版 23 から記録）。ない歴史は版 22 以前の計算（版は記録から推定するしかない）。
   * 表示の規則文（首都の選び方など）を、実際の計算の版に合わせて書き分けるのに使う
   */
  engineVersion?: number;
  /** 大噴火の記録（年の順。次の作業 52 周目、版 34 以降。計算しない歴史では空、版 33 以前の写しにはない）。州ごとの冷え込みとマナの増し分は eruption.ts で作り直す */
  eruptions?: Eruption[];
  /** 疫病の記録（始まった年の順。次の作業 53 周目、版 35 以降。計算しない歴史では空、版 34 以前の写しにはない）。流行した州・届いた年・減った人数を持つ */
  epidemics?: Epidemic[];
  /** 実際に使った歴史用シード（指定がなければ世界のシード。effectiveHistorySeed） */
  historySeed: string;
  trade: TradeEpoch[];
  cultures: Culture[];
  religions: Religion[];
  map: ProvinceMap;
  polities: Polity[];
  snapshots: Snapshot[];
  events: HistEvent[];
  /**
   * 出来事として記録しない州の移転（ループ 11 の P1-2）: 統治の到達範囲内の無主の州の取り込み（年・州・前後の国・順番）。
   * 出来事ごとの移転（HistEvent.moves）と合わせると、ターンの中のすべての州の移転が順番つきでそろい、前のターンの記録 → 移転 → この年の記録 の連鎖を確かめられる。
   * 古い保存から作った歴史にはない（そのときは無主の州の連鎖を照合できないとする）
   */
  expansions?: (ProvinceMove & { year: number })[];
  /** 州 → 農耕の始まった年（未到達は NaN） */
  agricultureYear: Float32Array;
  /**
   * 外洋の航路（次の作業 12 周目、版 26 以降）: 陸路と近海の海路でつながらない州のまとまりの間で、往復とも航続日数以内に成り立った航路
   * （版 27 以降は同じ出発・到着の海岸セルの組で往復とも。版 26 は往路と復路を別々に最小化していた）。
   * 発見・交易・植民の出来事（kind = 'voyage'）と同じ記録。古い歴史にはない
   */
  oceanRoutes?: OceanRoute[];
  /** 州 → 陸路と近海の海路でつながる州のまとまり（連結成分）の番号（版 26 以降。voyage.ts linkComponents） */
  landGroup?: Int32Array;
  /** 独立の農耕の起源（版 26 以降）: 既存の起源と陸路・近海でつながらないまとまりで、独立に農耕が始まった州 */
  independentCradles?: number[];
  /**
   * 漂着（版 28 以降。次の作業 17 周目）: 往路は航続日数以内でも、どの海岸の組でも往復が成り立たなかった先。まとまりの組ごとに 1 度だけ。
   * 航路（oceanRoutes）ではなく、交易・農耕の伝播・植民・人口・民族を動かさない。古い歴史にはない
   */
  drifts?: DriftRecord[];
  /**
   * 宗教の起点の記録（次の作業 19 周目）: 州の宗教（relOf）を実際に書き換えた（値が変わった）1 回ごとの疎な一覧（年の順）。
   * 書き換えの傍らで控えるだけで、乱数・判定・確率・候補の集合には使わない（歴史の結果は記録の有無で変わらない）。
   * 同じターンで同じ州が 2 度以上書き換わることがあり、その年の記録の宗教を決めたのは、その州のその年の最後の 1 件。
   * 古い歴史・記録を欠いた写しにはない（そのときの表示は記録の宗教の変化から候補を選ぶ従来の分類に戻る）
   */
  faithOrigins?: FaithOriginRecord[];
  /**
   * 農耕の起点の記録（次の作業 19 周目）: 州の農耕の始まり（agricultureYear）を決めた 1 回ごとの疎な一覧（年の順。農耕の始まった州ごとにちょうど 1 件）。
   * 乱数・判定には使わない。古い歴史・記録を欠いた写しにはない（そのときの表示は従来の候補選びに戻る）
   */
  farmingOrigins?: FarmingOriginRecord[];
  /**
   * 陸の人の移動を計算した歴史か（HistoryOptions.migration。次の作業 22 周目）。ない・false の歴史は移動を計算していない（記録もない）
   */
  migration?: boolean;
  /** 陸の人の移動の記録（年の順。1 件 = 1 ターンの州 → 州の移動と主因。migration.ts）。移動を計算した歴史だけ */
  migrations?: MigrationRecord[];
  /** ターンごとの移動の集計と飢饉の死亡（別勘定）。移動を計算した歴史だけ */
  migrationTurns?: MigrationTurn[];
  /** 計測: 開戦・独立などの関門をいくつ通ったか（結果には影響しない） */
  diag: HistoryDiag;
}

/** 外洋の航路の州の隣接の障壁（農耕の伝播の確率を下げる。仮置き。近海の海路は 0.5 + 0.08 × 海のセル数） */
export const OCEAN_BARRIER = 0.6;

/** 外洋の航路（次の作業 12 周目）。日数は帆走の航路の計算（voyage.ts。海流と卓越風を含む） */
export interface OceanRoute {
  id: number;
  /** 発見の年と、発見した国 */
  year: number;
  polity: number;
  /** 出発の港の州 / 到着の州 */
  from: number;
  to: number;
  /** 出発 / 到着の州のまとまり（連結成分） */
  fromGroup: number;
  toGroup: number;
  /** 往路・復路の日数と経路の距離 [km] */
  outDays: number;
  backDays: number;
  outKm: number;
  backKm: number;
  /**
   * 往路・復路の日数が指す組（版 27 以降）: 港の州の海岸セル fromSea（出発 = 帰着）と、到着の州の海岸セル toSea（到着 = 復路の出発）。
   * 往路は fromSea → toSea、復路は toSea → fromSea。版 26 以前の記録にはない（往路と復路を別々に最小化していたので組がない）
   */
  fromSea?: number;
  toSea?: number;
  /** 発見の時の発見した国の外洋の航続日数 */
  range: number;
  /** 航路に交易の流れが初めて出た年（なければ null） */
  tradeYear: number | null;
  /** 植民（年・州・植民した国。版 27 以降は往復の組の海岸セルと、その組の往路・復路の日数も） */
  colonies: { year: number; province: number; polity: number; fromSea?: number; toSea?: number; outDays?: number; backDays?: number }[];
  /**
   * 初接触の人口減少（版 28 以降。次の作業 17 周目）: この航路がまとまりにとって最初の外洋の航路だったとき、段ごと（発見・交易・植民）に一度ずつ。
   * 値は voyage.ts CONTACT_SHOCK の式の計算値（年代記の contact の出来事と同じ）。古い記録にはない
   */
  contacts?: ContactRecord[];
}

/** 初接触の人口減少の記録（OceanRoute.contacts） */
export interface ContactRecord {
  year: number;
  stage: 'discover' | 'trade' | 'colony';
  /** 人口が減ったまとまり（連結成分）と、出来事の代表の州（到着の側は航路の到着・植民の州、出発の側は港の州） */
  group: number;
  province: number;
  side: 'to' | 'from';
  /** 隔絶年数（航路の発見の年 − まとまりで最初に農耕が始まった年。農耕がなければ 0 年から）と隔絶の度合い */
  isolationYears: number;
  isolation: number;
  /** 段の強さ・既に受けた強さ・増分・側の倍率・減少率 */
  strength: number;
  received: number;
  increment: number;
  sideMult: number;
  rate: number;
  /** まとまりの人口（減少の前・後） */
  before: number;
  after: number;
}

/** 漂着の記録（History.drifts）。日数は帆走の航路の計算（往路と復路は同じ海岸の組。復路が場の上限 NAV.rangeDays でも届かなければ null） */
export interface DriftRecord {
  id: number;
  year: number;
  polity: number;
  from: number;
  to: number;
  fromGroup: number;
  toGroup: number;
  fromSea: number;
  toSea: number;
  outDays: number;
  backDays: number | null;
  range: number;
}

/**
 * 宗教の書き換えの種類（History.faithOrigins）。history.ts で州の宗教が書き換わる所はこの 5 つだけ:
 *   trade = 交易路の伝播（起点 = 伝播の元の州。そのターンの初めの宗教を、その年に使える陸・近海の隣接で運ぶ）
 *   state = 国教の影響（起点 = 持ち主の国の首都の州。隣接によらない）
 *   founded / reform = 宗教・改革派の成立（起点なし。成立の州そのもので生まれる）
 *   adopt = 国家の選択による国教化（起点なし。首都の州が領内の多数派の信仰に変わる。多数派は 1 つの州ではない）
 * 植民の時に信仰を持ち込む書き換えはない（植民地の宗教は国教の影響で変わる）。首都の改宗（出来事 convert の capitalConverts）は、
 * 多くは交易路の書き換えだが、首都そのもので宗教・改革派が成立した場合もある（次の作業 20 周目の測定で 6 シード 19 件）。
 * 21 周目から、首都の改宗の連鎖の最初の段はこの記録の経路で書き分ける（capitalConvertChain.ts。照合は claimAudit.ts auditCapitalConvertChain）
 */
export type FaithOriginKind = 'trade' | 'state' | 'founded' | 'reform' | 'adopt';
export interface FaithOriginRecord {
  year: number;
  /** 書き換わった州 */
  province: number;
  /** 書き換えた後 / 直前の州の宗教（−1 = 祖霊・精霊信仰） */
  religion: number;
  fromReligion: number;
  kind: FaithOriginKind;
  /** 起点の州（trade: 伝播の元の州、state: 首都の州）。起点のない書き換え（founded・reform・adopt）は −1（記録がない、とは区別する） */
  from: number;
  /** state・adopt: その国 */
  polity?: number;
}

/**
 * 農耕の始まりの種類（History.farmingOrigins）。agricultureYear を決める所はこの 3 つだけ:
 *   spread = 隣の州（その年に使える陸・近海の隣接と外洋の航路）からの伝播（起点 = 伝播の元の州 from。民族も from の民族になる）
 *   colony = 植民で持ち込まれた（起点 = 航路の港の州）
 *   cradle = 農耕の起源（独立の起源を含む。起点なし = −1）
 */
export type FarmingOriginKind = 'spread' | 'colony' | 'cradle';
export interface FarmingOriginRecord {
  year: number;
  province: number;
  kind: FarmingOriginKind;
  /** 起点の州（cradle は −1） */
  from: number;
  /** 書き換えの直後の州の民族（spread は起点の州の民族。−1 = 民族の記録がない） */
  culture: number;
  /** colony: 航路の番号 */
  route?: number;
}

/** 興亡の詰まりどころを測るための関門の通過数 */
export interface HistoryDiag {
  /** 開戦: 動機のある国（攻め先の候補がある） → 兵力比 1.1 以上 → 開戦 → 勝利 */
  warMotive: number;
  warRatio: number;
  warStart: number;
  warWin: number;
  /** 講和で移った州の数（戦争ごと） */
  transfers: number[];
  /** 独立: 判定した国（6 州以上） → 遠い州がある → 独立 */
  secCheck: number;
  secFar: number;
  secession: number;
  /** 征服地の反乱が独立の候補になった回数 */
  revolt: number;
  /** 継承危機（大国） → 内戦で分裂 */
  crisisLarge: number;
  civilWar: number;
  /** 首都の陥落（残る州のある国） → 中央の崩壊（地方政権の分立） */
  capitalLost: number;
  collapse: number;
  /**
   * 外洋: 往路は航続日数以内だが復路が成り立たない（一方通行。航路として記録しない）先を見つけた回数（版 26 以降。国 × 州 × 判定の延べ数）。
   * 版 27 以降は「往路が航続日数以内の組はあるが、同じ組で復路も航続日数以内の組がない」先（往路と復路が別の海岸の組でしか成り立たない先を含む）。
   * 版 28 以降は、このうちまとまりの組ごとに 1 度だけを漂着として記録する（History.drifts）。この数は延べ数のまま
   */
  oceanOneWay?: number;
  /** 勢いのある国への小国の服属 */
  submit: number;
  /** 年代記の段が、その出来事の facts にない計算値に依存していた数（生成側の誤り。0 であるべき） */
  missingDeps: number;
}

// ------------------------------------------------------------------ 定数
/** 国家形成に必要な人口（首長制 → 国家: 専業の支配層・兵を養える余剰） */
export const STATE_POP = 150_000;
/** 統治の限界による独立の確率（50 年ごとの判定 1 回あたり。仮置き） */
export const SECESSION_P = 0.35;
/**
 * 条件の文（test）の閾値の表示: 小数 1 桁を基本に、丸めると値との大小が逆に読める時だけ桁を足す
 * （値 66.09・閾値 66.08 を「> 66.1」と書くと、満たしているのに満たさないように読める）
 */
export function thrText(thr: number, value: number): string {
  for (let d = 1; d <= 6; d++) {
    const s = thr.toFixed(d);
    if ((value > Number(s)) === (value > thr)) return s;
  }
  return String(thr);
}
/** 独立の候補になる首都からの距離（統治の到達範囲に対する倍率）: 遠すぎる州 / 民族も信仰も支配層と違う州 */
export const SECESSION_FAR = 1.6;
export const SECESSION_ALIEN = 0.8;
/** 独立の候補になる州の人口（国家形成の人口に対する比）: 距離の分岐 / 征服地の反乱 */
export const SECESSION_POP = 0.8;
export const REVOLT_POP = 0.4;
/**
 * 独立の分岐: 遠すぎる州（distance）・民族も信仰も違い、ある程度離れた州（identityDistance）・
 * 近年力で奪われた異民族の州の反乱（conqueredRebellion）
 */
export type SecessionReason = 'distance' | 'identityDistance' | 'conqueredRebellion';
export const SECESSION_REASON_NAME: Record<SecessionReason, string> = {
  distance: `遠すぎる州（到達範囲の ${SECESSION_FAR} 倍超）`,
  identityDistance: `民族も信仰も違う州（到達範囲の ${SECESSION_ALIEN} 倍超）`,
  conqueredRebellion: '征服地の反乱',
};
/** 分岐の短い名前（計算値の段の文に使う。倍率は書かず、規則の段に書く） */
export const SECESSION_REASON_SHORT: Record<SecessionReason, string> = {
  distance: '遠すぎる州', identityDistance: '民族も信仰も違う州', conqueredRebellion: '征服地の反乱',
};
/** 移動日数。首都から自国領を通って届かない州は 'unreachable'（JSON に保存しても欠損の null と区別できる） */
export type Days = number | 'unreachable';
export const toDays = (d: number | undefined): Days => (d === undefined || !Number.isFinite(d) ? 'unreachable' : d);
/** 独立の判定で、核の州が実際に通った分岐と閾値（年代記の文はここから作る） */
export interface SecessionBasis {
  /** 年代記の文を作った分岐（反乱 → 遠すぎる → 異民族・異教の順で、満たしたものの最初） */
  reason: SecessionReason;
  /** 核の州が満たした分岐すべて */
  reasons: SecessionReason[];
  distance: Days;
  /** 統治の到達範囲 [日] */
  reach: number;
  /** reason の距離の閾値 [日]（反乱は null） */
  threshold: number | null;
  /** reason の人口の閾値 [人] */
  popThreshold: number;
  /** 反乱: 力で奪われてからの年数 */
  yearsSinceConquest?: number;
  /** 版 26: 核の州が乾燥気候で水源の根拠がない（人口の閾値 ÷ ARID_NO_WATER） */
  aridDry?: true;
}
/**
 * 独立の候補になる州の人口の閾値 [人]（ratio = SECESSION_POP / REVOLT_POP）。
 * 版 26（次の作業 12 周目の再開分）: 独立の核は新国の首都になる（版 23 以降、首都は独立した州から選ぶ）ので、
 * 乾燥気候で水源の根拠がない州は、分立の拠点（版 24）・首都の適合度と同じ倍率 ARID_NO_WATER で不利にする（閾値 ÷ ARID_NO_WATER）。
 * 水の乏しい土地の人口は散らばっていて、同じ人数でも一つの政権を立てて保つ力が小さいとするモデルの仮定（倍率は既存の仮置き）
 */
export function secessionPopThreshold(ratio: number, aridDry?: boolean): number {
  return STATE_POP * ratio / (aridDry ? ARID_NO_WATER : 1);
}
/**
 * 独立の候補の判定（エンジンの判定と年代記の文の両方がこれを使う）。満たした分岐を返す（なければ空）。
 * rebel は征服地の反乱の条件（近年力で奪った異民族の州・国が弱っている・人口 > REVOLT_POP × 国家形成の人口）を満たしたか
 */
export function secessionReasons(x: { distance: number | undefined; reach: number; alien: boolean; pop: number; rebel: boolean; aridDry?: boolean }): SecessionReason[] {
  const d = x.distance === undefined ? Infinity : x.distance;
  const popOk = x.pop > secessionPopThreshold(SECESSION_POP, x.aridDry);
  const out: SecessionReason[] = [];
  if (x.rebel) out.push('conqueredRebellion');
  if (popOk && d > x.reach * SECESSION_FAR) out.push('distance');
  if (popOk && x.alien && d > x.reach * SECESSION_ALIEN) out.push('identityDistance');
  return out;
}
/** 分岐ごとの閾値 */
export function secessionBasis(reasons: SecessionReason[], distance: number | undefined, reach: number, yearsSinceConquest?: number, aridDry?: boolean): SecessionBasis {
  const reason = reasons[0];
  const threshold = reason === 'distance' ? reach * SECESSION_FAR : reason === 'identityDistance' ? reach * SECESSION_ALIEN : null;
  return {
    reason, reasons, distance: toDays(distance), reach, threshold,
    popThreshold: secessionPopThreshold(reason === 'conqueredRebellion' ? REVOLT_POP : SECESSION_POP, aridDry),
    ...(aridDry ? { aridDry: true as const } : {}),
    ...(reason === 'conqueredRebellion' && yearsSinceConquest !== undefined ? { yearsSinceConquest } : {}),
  };
}
/** 2 つの値が表示で同じに見えない小数の桁数（min 桁から増やす。閾値と距離が同じ表示になって大小が読めなくなるのを防ぐ） */
export function distinctDigits(a: number, b: number, min = 2, max = 6): number {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return min;
  for (let d = min; d < max; d++) if (a.toFixed(d) !== b.toFixed(d)) return d;
  return max;
}
/** 独立の距離の段の計算値（距離・到達範囲・分岐の閾値）。年代記では record が対象を振った同じ値の計算値を渡す */
export interface SecessionDistanceFacts { dist: Fact; reach: Fact; thr: Fact | null }
export function secessionDistanceFacts(b: SecessionBasis, target?: string, reachTarget?: string): SecessionDistanceFacts {
  const d = b.distance === 'unreachable' ? Infinity : b.distance;
  return {
    dist: withMeta(fact('首都からの距離', d, undefined, undefined, '日'), { target }),
    reach: withMeta(fact('統治の到達範囲', b.reach, undefined, undefined, '日'), { target: reachTarget }),
    thr: b.threshold === null ? null : secessionThresholdFact(b, reachTarget),
  };
}
/** 独立の分岐の距離の閾値の計算値（到達範囲の丸める前の値 × 倍率。倍率はモデルの規則の段） */
export function secessionThresholdFact(b: SecessionBasis, target?: string): Fact {
  const far = b.reason === 'distance';
  return withMeta(fact(far ? '遠すぎる州の基準の距離' : '民族も信仰も違う州の基準の距離', b.threshold!, undefined, undefined, '日'), {
    target, formula: `統治の到達範囲（丸める前の値）× ${far ? SECESSION_FAR : SECESSION_ALIEN}`,
  });
}
/**
 * 独立の距離の段の文（分岐と閾値の計算値から作る。閾値を書き換えずに「到達範囲を超えた」とは書かない）。
 * 倍率（固定の係数）は文に入れず、モデルの規則の段（secessionRuleText）で示す。到達範囲は小数 1 桁で表示するが、
 * 基準は丸める前の到達範囲から計算するので、表示の到達範囲 × 倍率とは丸めの分だけ違いうる（ループ 4 の P1-6）
 */
export function secessionDistanceQ(b: SecessionBasis, f: SecessionDistanceFacts): QuantityText {
  const reach = qt`統治の到達範囲は約 ${q(f.reach, 'fixed', 1)} 日`;
  const dd = b.distance === 'unreachable' || !f.thr ? 2 : distinctDigits(b.distance, f.thr.value);
  const dist = b.distance === 'unreachable' ? '到達不能（自国領を通って届かない）' : qt`${q(f.dist, 'fixed', dd)} 日`;
  if (b.reason === 'conqueredRebellion' || !f.thr) return qcat('首都からの距離は ', dist, '（', reach, '。反乱の条件には距離を使わない）');
  const name = b.reason === 'distance' ? '遠すぎる州' : '民族も信仰も違う州';
  return qcat(
    '首都から ', dist, qt`: ${name}の基準 ${q(f.thr, 'fixed', dd)} 日を超えた（`, reach, '。基準は丸める前の到達範囲から計算）',
    // 表示の最大桁でも同じ値に見えるとき（ループ 5 の P1-4）: 丸める前の値で比べたことを書く
    b.distance !== 'unreachable' && b.distance.toFixed(dd) === f.thr.value.toFixed(dd) ? '（表示の桁では基準と同じ値に見えるが、丸める前の値で基準を上回る）' : '',
    b.reason === 'identityDistance' && b.distance !== 'unreachable' && b.distance <= b.reach ? '（到達範囲そのものは超えていない）' : '',
  );
}
export function secessionDistanceText(b: SecessionBasis): string {
  return secessionDistanceQ(b, secessionDistanceFacts(b)).text;
}
/** 独立の距離の基準の規則の文（モデルの規則の段。反乱の分岐は距離を使わないので null） */
export function secessionRuleText(b: SecessionBasis): string | null {
  if (b.reason === 'conqueredRebellion') return null;
  const [name, k] = b.reason === 'distance' ? ['遠すぎる州', SECESSION_FAR] : ['民族も信仰も違う州', SECESSION_ALIEN];
  return `モデルの規則: ${name}の基準 = 統治の到達範囲（丸める前の値）の ${k} 倍。表示した到達範囲（小数 1 桁）の ${k} 倍とは、丸めの分だけ違いうる（倍率は仮置き）`;
}
/**
 * 歴史エンジンの版。同じ大陸・同じ選択の履歴でも、計算が変われば違う歴史になる。保存した選択の履歴を再生するときに比べる。
 * 計算の結果が変わる変更をしたら上げる。13（ループ 7）: 滅亡の段を主語つきの 2 段に分けた（年代記の記録だけ変更。歴史の結果は版 12 と同じ）
 * 14（ループ 9）: 出来事に安定 ID（id）と、講和の後の併合から同じ年の戦争への結び（transferOf）を記録した（年代記の記録だけ変更。州の所有・人口などの歴史の結果は版 13 と同じ）
 * 15（ループ 11）: 段の差し込み値（claim.slots）と同定の計算値（meaning が「同定: 」の facts）、出来事ごとの州の移転（moves）を記録し、
 *   因果・規則を含む段の文を分けた（征服の勢い・勝利の後の服属・凶作・魔石の充足率の段）。年代記の記録だけ変更。乱数の使い方・州の所有・人口などの歴史の結果は版 14 と同じ
 * 16（ループ 12）: 資源の鉱床の条件と国境の障壁の計算値に、計算した資源・地形の ID（ident）を記録した。年代記の記録だけ変更。乱数の使い方・州の所有・人口などの歴史の結果は版 15 と同じ
 * 17（設定整合性 優先度 1）: 魔法を二系統にした（人は魔石、魔族は体内エネルギーでマナのフローを使う）。魔導産業の稼働度に魔族の側を足し、
 *   戦力に魔族の魔法の上乗せを掛け、魔導国の成立条件に魔石の産地と魔族の魔法を入れた。乱数の引き方は版 16 と同じだが、歴史の結果は変わる
 * 18（次の作業 1 周目）: マナの高山項・高山の放出を地殻の活動性で重み付けした（活動していない古い山地はマナを漏らさない）。
 *   世界のマナ分布が変わるので、魔族人口・魔石・魔導国などを通じて歴史の結果も変わる。水の飲用可否は表示だけで歴史の入力にしない。乱数の引き方は版 17 と同じ
 * 19（次の作業 5 周目）: 首都を失って中央崩壊しなかった国の遷都を、出来事の種類「遷都」（relocate）として年代記に記録した。
 *   年代記の記録だけ変更（出来事が増えるので、後の出来事の安定 ID の番号はずれる）。乱数の引き方・首都の選び方・州の所有・人口などの歴史の結果は版 18 と同じ
 * 20（次の作業 6 周目）: 地形モデル 3 の世界の生成を調整した（アイソスタシー隆起の範囲、描画する川の細い源流の間引き、
 *   マントルプルームの発生量の倍率と現役のホットスポット火山の火道からの放出）。版 3 の世界の地形・気候・マナ・魔物が変わり、歴史の結果も変わる。
 *   地形モデル 1・2 の世界の生成と歴史は版 19 と同じ。歴史エンジンの判定・乱数の引き方は版 19 と同じ
 * 21（次の作業 7 周目）: 地形モデル 3 の地史（advanceDeepTime）で衝突の造山を足さないようにした（収束帯の山の二重計上をやめた。world.ts DEEP_TIME）。
 *   地史を進めた版 3 の大陸図（保存の ops に deep を含むもの）の地形・気候・マナ・魔物が変わり、そこからの歴史の結果も変わる。
 *   生成直後の世界（地史を進めていない大陸図）と、地形モデル 1・2 の世界（地史を進めたものを含む）は版 20 と同じ。歴史エンジンの判定・乱数の引き方は版 20 と同じ
 * 22（次の作業 8 周目）: 首都の適合度（citySuitability.ts）で首都を選ぶようにした。首都を失った国・中央崩壊で残った元の国は、残る州で
 *   人口最大ではなく適合度の最も高い州へ移す。独立の核は、候補の州のうち人口が最大の州の半分以上の州から適合度の最も高い州にする。
 *   50 年ごとに、慣性つきの遷都の天秤（据え置きの上乗せ・保有年数の割引・遷都の費用・今の首都を保った年数）で自ら遷都する（遷都の記録 relocation = chosen）。
 *   乱数は新たに引かない（乱数の引き方の版は 3 のまま）が、首都が変わるので国の文化・宗教・統治の距離を通じて歴史の結果が変わる（地形モデル 1・2 の世界でも変わる）
 * 23（次の作業 9 周目）: 独立した国の首都を、独立が成立し領土（移った州）と新国の政体が決まった後に、独立した州の全体を新国の政体の重みで
 *   評価し直して首都の適合度の最も高い州に置くようにした（版 22 は独立の核 = 首都で、核は人口の核の近傍から分離元の政体の重みで選んだ）。
 *   独立の核（独立と政体の判定の対象の州）の選び方は版 22 と同じ。独立の出来事に首都（capital）と首都・核の適合度の計算値、連鎖に首都の段を足した。
 *   歴史に版の番号（History.engineVersion）を持たせた。乱数は新たに引かない（乱数の引き方の版は 3 のまま）が、首都が変わるので統治の距離などを通じて
 *   歴史の結果が変わる（地形モデル 1・2 の世界でも変わる）
 * 24（次の作業 10 周目）: 内戦・中央崩壊で分立する地方政権の拠点（= 新しい国の首都・起源の州・政体の判定の対象）の選び方で、
 *   乾燥気候で水源の根拠がない州の点数に、首都の適合度と同じ倍率 ARID_NO_WATER を掛けるようにした（内戦の最初の拠点 = 人口 × 首都からの距離、
 *   2 つ目以降の拠点 = 既存の拠点からの距離 × √人口。分立の候補の条件・拠点の数・州の割り振り（最も近い拠点）は版 23 と同じ）。
 *   監査 C38 の切り分けで、選定時に領内に乾燥・水源なしでない州があるのに乾燥・水源なしの州が首都になった経路が分立の拠点だけだったため。
 *   乱数は新たに引かない（乱数の引き方の版は 3 のまま）が、拠点が変わると州の割り振り・首都を通じて歴史の結果が変わる（地形モデル 1・2 の世界でも変わる）
 * 25（次の作業 11 周目）: 世界の生態（ecology.ts）で、乾燥気候（BW/BS）で常時の水源（灌漑できる川・湖）がないセルの人口収容力に、
 *   水で決まる上限（水源なし・ワジ・河道の伝達損失による地下水の涵養。ARID_WATER）を掛けた。灌漑に使える川の基準を主要流路の閾値の 0.25 → 0.1 倍にした
 *   （IRRIGATION_RATIO。ナイル級の川が灌漑の水源にならなかったため）。地形モデル 3 では採用した水系に細い支流（MINOR_TRIBUTARY_RATIO）も描く（描く川の上限は変えない）。
 *   収容力が変わるので、州の区切り・人口・国家形成・独立・話者数・首都の人口を通じて歴史の結果が変わる（地形モデル 1・2 の世界でも生態が変わるので変わる。
 *   細い支流は地形モデル 3 だけ）。歴史エンジンの判定・首都の選び方の規則・乱数の引き方は版 24 と同じ（乱数の版は 3 のまま）
 * 26（次の作業 12 周目）: 陸路・近海でつながらない大きなまとまりに独立の農耕の起源を置き、外洋の航路（voyage.ts。外洋航海の能力 → 発見 → 交易 → 植民、
 *   往路・復路の日数は海流と卓越風で別に計算）を足した。乾燥気候で水源の根拠がない州は、独立の候補になる人口の基準を ÷ ARID_NO_WATER にした（secessionPopThreshold）。
 *   乱数は新たに引かない（乱数の版は 3 のまま）が、農耕の伝播・国家形成・独立の候補が変わり乱数を引く位置がずれるので、接触と関係のない地域を含めて歴史の結果が変わる
 * 27（次の作業 13 周目、Codex 12 周目レビューの P1）: 外洋の航路の発見・植民で、往路と復路を別々に最小化するのをやめ、港の州の海岸セル s と
 *   到着の州の海岸セル c の同じ組で往路 s → c・復路 c → s がともに航続日数以内のときだけ成立とした（voyage.ts roundTripAt。組の海岸セルを
 *   OceanRoute.fromSea / toSea と植民の記録に残す）。oceanField は航続日数の上限を超える値を場に書かないようにした（上限以内の値は同じ）。
 *   判定の規則が変わるので、測った世界で歴史が変わらなくても版を上げる（版 26 の保存は saveMismatch で版の違いを示す）。乱数は新たに引かない（乱数の版は 3 のまま）
 * 28（次の作業 17 周目）: (1) 近海の海路の時代絞り: 州の隣接の海路を、海のセル数で使える年を分けた（provinces.ts SEA_ERA・linkOpenAt。2 セル以内は 0 年から、
 *   3〜4 セルは 500 年から、5〜6 セルは 1000 年から）。農耕の伝播・交易網・塩の輸送・統治の距離・戦争の攻め先・講和の割譲・同盟と服属の隣国・宗教の伝播・
 *   政体の近隣の制度・民族の分化の広がり・独立の合流で同じ隣接（nearLinks）を使う。国家形成の抑止（障壁 < 0.6 = 海 1 セル）と魔石の「州か隣の州」は州の隣接のまま
 *   （海 1 セルは常に使えるので国家形成は同じ。魔石は地理の条件として表示・首都の適合度と同じ定義を保つ）。
 *   (2) 漂着: 一方通行の先を、まとまりの組ごとに 1 度だけ History.drifts と出来事（voyage の drift）に記録（航路・交易・人口・民族は動かさない）。
 *   (3) 初接触の人口減少: まとまりにとって最初の外洋の航路の段（発見・交易・植民）で、隔絶年数・段の強さ・側の倍率から決まる減少率を人口に一度ずつ掛ける
 *   （voyage.ts CONTACT_SHOCK。OceanRoute.contacts と出来事（voyage の contact）に記録）。
 * 乱数版 4（同じ周）: 近海の海路の時代絞りで、農耕の伝播（州ごと 1 回、伝わる元がある州だけ引く）と宗教の伝播（隣接ごとに 1 回引く）の
 *   乱数を引く候補の集合が年で変わる（同じ状態でも、500 年・1000 年より前は使えない海路の分だけ引く回数が減る）。年ごとの fork と判定の順は版 3 と同じ。
 *   漂着・初接触の人口減少は乱数を引かない
 * 次の作業 19 周目: 宗教・農耕の起点の記録（History.faithOrigins / farmingOrigins）を足したが、版は上げない（28 のまま）。
 *   版は「同じシードなら同じ歴史」の印で、記録は書き換えの傍らで控えるだけ（乱数を引かず、判定・確率・候補の集合に使わない）なので歴史は変わらない。
 *   保存は世界の設定と選択だけを持ち歴史は読み込み時に計算し直す（historySession.ts）ので、記録は保存の形に触れない。
 *   記録の有無は表示側が項目の有無で見分ける（ない歴史は従来の候補選び）
 * 次の作業 22 周目: 陸の人の移動（migration.ts）を HistoryOptions.migration で選べるようにした。既定は計算しない（false）ので、
 *   既定の歴史は 21 周目と同じで版は 28 のまま（足した foughtAt・目標人口の控え・飢饉の死亡の集計は読むだけで、判定・乱数に使わない）。
 *   移動を計算した歴史は人口の推移が変わり歴史の結果も変わる（History.migration = true で見分ける）。乱数は新たに引かず引く順も変わらないので、
 *   既定を「計算する」に変えるときは版 29・乱数版 4 のままにする（推奨。理由は docs/fix-report.md 次の作業 22 周目）
 * 29（次の作業 22 周目追補）: 陸の人の移動を既定で計算する（HistoryOptions.migration が明示的に false のときだけ計算しない）。
 *   人口の推移が変わり、兵力・国家形成・戦争を通じて歴史の結果が変わるので版を上げた。移動は乱数を引かず、年ごとの fork と各判定の引く順・
 *   候補の集合の決め方は変わらないので乱数版は 4 のまま（歴史が変われば引く回数は変わるが、それは版 29 で示す）。
 *   同じ周に、滅亡・講和の後の併合の出来事に「失った首都の州」（HistEvent.lostCapital）を記録として足した（判定・乱数には使わない。
 *   同じターンの前の遷都の遷都先を監査が辿るため。claimAudit.ts）。移動を計算しない歴史（migration: false）は、この記録の追加を除き版 28 と同じ
 * 30（次の作業 23 周目）: 国教化・首都の改宗の出来事が比べる「前のターンの首都と国の宗教」を、宗教の段ではなくターンの終わりで控える形にした。
 *   宗教の段より後に首都が動いた（遷都・中央崩壊・独立・建国）次のターンに、国家の選択（adopt の記録）や首都の改宗があっても出来事が出なかった穴の修正
 *   （監査 C63 の echo 2240 年）。スナップショット（領土・首都・宗教・人口ほか）と乱数を引く順は変わらない（6 シードで一致を確認）が、
 *   出来事が増え（6 シードで国教化 +6・首都の改宗 +15）年代記と出来事の番号が変わるので版を上げた。乱数版は 4 のまま
 * 次の作業 24 周目: 滅亡・講和の後の併合の出来事に、勝った国が奪った魔石の備蓄の量（HistEvent.capturedReserve）を記録として足したが、
 *   版は上げない（30 のまま。19 周目の起点の記録と同じ扱い）。奪う処理（ledger.captured・reserveOf の移し替え）の値を控えるだけで、
 *   乱数を引かず判定・確率・候補の集合に使わないので歴史は変わらない。記録のない出来事は表示・監査が「量は照合できない」と扱う
 * 31（次の作業 49 周目）: 国どうしの魔石の売買（crystalTrade.ts）を、採掘の後・配分の前に入れた。余る国の備蓄と採掘の余力が、交易網の道で足りない国へ移る
 *   （最近戦った国には売らず、その領内も通らない）。運ぶ間の損耗を収支（CrystalLedger.lost）に、対価を富（Snapshot.crystalIncome）に入れた。
 *   充足率・備蓄・在庫・富を通じて、人口・兵力・統治の到達範囲・戦争の動機が変わり、歴史の結果が変わる。
 *   売買は乱数を引かず、年ごとの fork と各判定の引く順・候補の集合の決め方も変わらないので、乱数版は 4 のまま（版 29 と同じ扱い）。
 *   同じ版で、服属した国の備蓄を勝者へ移し（版 30 までは帳簿に残っていた）、魔石の生成を版 30 の 1/200 にした（CRYSTAL_SOLID。初期在庫・需要・採掘の係数は同じ）。
 *   どちらも乱数を引かない。HistoryOptions.crystalTrade が明示的に false のときは売買だけを止め、crystalV30 が true のときは 3 つとも版 30 に戻す（歴史の結果は版 30 と同じ）
 * 32（次の作業 50 周目）: 勝った側の戦争の費用・連戦の疲弊と、力で取った土地の統合の時間を入れた（warCost.ts）。
 *   費用: 勝った国（攻めて勝った国・守りきった国）が、拮抗の度合い・相手の規模・遠さ・疲弊に応じて人口・富・備蓄の魔石を失う。どれも消え、相手には移らない。
 *   敗れた側の損失（争った州・取られた州・攻めて敗れた国の 3%）は前のままで、勝った側の費用と重ねて引かない。
 *   統合: 力で取られた州は、税と兵が初めは一部しか中央に届かず、首都からの日数・境の障壁・言葉・交易の通行量で決まる速さで戻る。
 *   人口・富・兵力・備蓄を通じて歴史の結果が変わるので版を上げた。どちらも乱数を引かず、年ごとの fork と各判定の引く順・候補の集合の決め方は変わらないので、
 *   乱数版は 4 のまま（版 29・31 と同じ扱い）。HistoryOptions.warCost・integration を両方 false にすると版 31、crystalV30 を true にすると版 30 と同じ歴史になる
 * 33（次の作業 51 周目）: 灌漑地の塩分を入れた（salinity.ts）。乾いた土地で川の水に頼る畑に、耕す間は少しずつ塩がたまり、農耕の収容力（人口の目標）が下がる。
 *   休ませる土地・川の氾濫（流量で代用）・雨で抜ける。牧畜・漁労の分は減らさず、水の上限の掛かるマスには効かない。人口を通じて歴史の結果が変わるので版を上げた。
 *   乱数を引かず、年ごとの fork と各判定の引く順・候補の集合の決め方は変わらないので、乱数版は 4 のまま（版 29・31・32 と同じ扱い）。
 *   HistoryOptions.salinity を false にすると版 32 と同じ歴史になる（版 31 と同じにするには、warCost・integration も false にする）
 * 34（次の作業 52 周目）: まれな大噴火を入れた（eruption.ts）。沈み込み帯の活火山の前線と現役のホットスポット火山の陸でだけ起き、数年の冷え込みで農耕と牧畜の収容力
 *   （その 10 年の人口の目標）が下がり、噴火した場所の近くではマナが数十年増して魔族の補充率が上がる。人口・稼働度・凶作を通じて歴史の結果が変わるので版を上げた。
 *   噴火の有無・場所・規模は、噴火だけの乱数の列（年ごとの fork('eruption-y' + 年)）で引く。ほかの判定の列（fork('y' + 年)）は、引く順・候補の集合の決め方とも変わらないので、
 *   乱数版は 4 のまま。HistoryOptions.eruption を false にすると版 33 と同じ歴史になる（版 32 より前と同じにするには、上の各項目と合わせて false にする）
 * 35（次の作業 53 周目）: 疫病を入れた（epidemic.ts）。人の多く込み合う州でまれに起き、交易網の区間と陸の人の移動のつながりだけをたどって数年で広がり、流行した州の人口が減る。
 *   人口の目標は動かさず、減った後は今までの人口の式と人の移動で戻る。人口を通じて歴史の結果が変わるので版を上げた。
 *   疫病の有無・場所・性質は、疫病だけの乱数の列（年ごとの fork('epidemic-y' + 年)）で引き、広がり方は乱数を使わない。ほかの判定の列（fork('y' + 年)）は、引く順・候補の集合の決め方とも変わらないので、
 *   乱数版は 4 のまま。HistoryOptions.epidemic を false にすると版 34 と同じ歴史になる（版 33 より前と同じにするには、上の各項目と合わせて false にする）
 * 36（次の作業 55 周目）: 新しい世界の既定の地形を地形モデル 4 にした（計算は 3 と同じ。分裂時間をシードから決め、生成した時点で大陸が分かれている条件を満たすまで
 *   引き直す。elevation.ts TerrainVersion）。同じシードで新しく作る世界は大陸図が変わるので、歴史の結果も変わる。歴史エンジンの判定・係数・乱数の引き方は版 35 と同じで、
 *   地形モデル 1〜3 の世界（保存した世界を含む）の歴史も版 35 と同じ（大陸図は nextP55.test.ts、歴史は今までの要約と比べる nextP53.test.ts などで確かめる）。乱数の版は 4 のまま
 */
export const HISTORY_ENGINE_VERSION = 36;
/** 乱数の使い方の版（年ごとに rng.fork('y' + 年) し、各判定で順に引く）。引く順番・引く候補の集合の決め方を変えたら上げる */
export const HISTORY_RNG_VERSION = 4;
/** 交易網: 対象とする大都市の数、到達日数の上限、更新間隔 [年] */
const TRADE_CITIES = 90;
const TRADE_MAX_DAYS = 400;
const TRADE_EVERY = 50;
/** これ以下の州しか持たない国は、圧倒的な敗北で丸ごと併合される */
const ANNEX_MAX_PROVINCES = 4;
/** 文化: 起源からこれ以上離れた土地に国ができると、言葉が分かれて新しい民族になる [km] */
const CULTURE_SPLIT_KM = 2200;
/** 支配者の文化への同化率（1 ターンあたり） */
const ASSIMILATION = 0.003;
/** 宗教: 普遍宗教が生まれ始める年（枢軸時代）、宗教の上限数、伝播の強さ */
export const AXIAL_START = 600;
/** 異教徒の国との戦争がこの回数に達すると、聖戦の教義が育ちうる */
const INFIDEL_WARS = 5;
/**
 * 異教徒との戦争 1 回あたりに聖戦の教義が育つ確率（仮置き）。地球では、普遍宗教の一神教（十字軍・ジハード）や
 * 戦士の信仰で聖戦の観念が育ち、多神教の豊穣信仰ではまれだった
 */
const MILITANT_P: Record<ReligionKind, number> = { war: 0.1, sky: 0.05, spring: 0.01, river: 0.002, arcane: 0.002 };
export const MAX_RELIGIONS = 9;
export const MAX_SPRING_RELIGIONS = 3;
const RELIGION_SPREAD = 0.06;
/** 王位継承争いなどの内政危機の発生率（1 ターン = 10 年あたり） */
export const CRISIS_RATE = 0.06;
/** 内戦・独立・中央崩壊の確率の上限 */
export const CIVIL_P_MAX = 0.85;
export const SECESSION_P_MAX = 0.8;
export const COLLAPSE_P_MAX = 0.9;
/** 攻撃側の勝利確率（兵力比² / (1 + 兵力比²)）。歴史の計算と監査表で共通 */
export const winProbability = (ratio: number) => ratio * ratio / (1 + ratio * ratio);
/** 内戦の確率。歴史の計算と監査表で共通 */
export const civilWarP = (over: number, conq: number, momentum: number, heir: number) =>
  Math.min(CIVIL_P_MAX, 0.1 + 0.6 * over + 0.4 * conq + (momentum < 0.2 ? 0.1 : 0) + 0.2 * Math.min(1, heir));
/** 独立の確率。歴史の計算と監査表で共通 */
export const secessionP = (revolt: boolean, crisis: boolean) => Math.min(SECESSION_P_MAX, SECESSION_P + (revolt ? 0.2 : 0) + (crisis ? 0.15 : 0));
/** 講和で取れる州の上限。歴史の計算と監査表で共通 */
export const peaceBudget = (ratio: number, goal: MotiveKind, momentum: number) =>
  Math.max(1, Math.round((1 + 1.6 * Math.log2(Math.max(1, ratio))) * GOAL_MULT[goal] * (1 + 0.5 * momentum)));
/** 征服の勢い: 勝つたびに増え、10 年ごとに減衰する（半減期 ~110 年 = 征服者の一代）。兵力に (1 + 勢い) を掛ける */
export const MOMENTUM_DECAY = 0.94;
export const MOMENTUM_MAX = 2;
/** 勢いが戦争の動機になる下限 */
export const MOMENTUM_MOTIVE = 0.3;
/** 内戦・中央崩壊の判定をする国の大きさ（州数） */
export const LARGE_STATE = 8;
/** 征服地とみなす期間 [年]（この間は反乱・分立の火種になる） */
export const CONQUEST_MEMORY = 200;
/**
 * 魔石の生成（次の作業 49 周目、版 31。ユーザーの決定 2026-12-24: 化石燃料のようにゆっくり作られ、消費が生成を大きく上回るので枯渇していく）。
 * CRYSTAL_SOLID = 地表で結晶になるマナ（mana.crystal）のうち、掘れる鉱床に固まる割合。残りは固まらない（行き先は計算していない）。
 * CRYSTAL_ACCUM_YEARS = 農耕以前に蓄積した年数。初期在庫 = 結晶になる量 × 割合 × 年数。
 * 版 30 までは割合 1・3000 年で、3000 年の歴史の間に初期在庫と同じ量がもう一度できていた。積は 3000 のまま変えていないので、初期在庫は版 30 と同じ。どちらも仮置き
 */
export const CRYSTAL_SOLID = 0.005;
export const CRYSTAL_ACCUM_YEARS = 600000;
/** 枯渇とみなす残量（初期在庫に対する比） */
export const DEPLETED = 0.05;
/**
 * 魔石の 1 人あたり年間需要 [マナ / 人 / 年]。標準のマナ噴出量（×1）で、
 * 鉱床のある州で 1 年に結晶になるマナ（mana.crystal。鉱床に固まる前の量）の中央値（約 1×10⁻⁶）を、国家形成規模の人口 2 つ分（30 万人）で使い切る量。
 */
export const CRYSTAL_DEMAND = 3.5e-12;
/**
 * 魔石の共通収支（国ごと、10 年ごと）。
 * - 採掘能力: 魔石のある州の労働力で決まる（MINE_CAPACITY × 人口）。需要とは別に持つ。
 *   掘れる量 = min(採掘能力, 在庫 + 年間供給)。備蓄が上限に近ければ、必要な分まで掘る量を絞る。
 * - 掘った魔石は国の備蓄に入り、産業（魔道具の工房）と軍事（魔術兵・魔道具の武具）に配る。
 *   産業の需要 = CRYSTAL_DEMAND × 人口、軍事の需要 = MIL_DEMAND × 人口（戦時は WAR_MULT 倍）。
 *   備蓄 + 採掘量で足りなければ、国の性格（人口加重の尚武 / 魔導適性 + 交易の通行量）の比で配分する。
 *   余りは備蓄に回す（需要の RESERVE_YEARS 年分まで）。
 * - 売買（版 31、crystalTrade.ts）: 配分の前に、余る国から足りない国へ、交易網の道で不足分までを売る。
 * - 産業: 魔導産業の稼働度（州）= 魔導適性 × 産業への配分の充足率。
 *   生産性: 農耕で実現できる人口が最大 MAGI_YIELD 倍だけ増える（魔道具による揚水・土壌の賦活・治癒）。
 *   交易収入: 魔道具を交易路で売る。富 = MAGI_TRADE × 稼働度 × 市場への近さ（0.3 + 0.7 × 交易の通行量）。
 * - 軍事: 総合軍事力 × (1 + MIL_BONUS × 軍事への配分の充足率)。戦時は需要が増え、備蓄を使う。
 * 鉱山が枯渇すると、掘れる量は残りの在庫、掘り切った後は年間の結晶化量（ごくわずか）まで落ち、配分の充足率が下がる。
 */
export const MINE_CAPACITY = 3 * CRYSTAL_DEMAND;
export const MIL_DEMAND = 0.5 * CRYSTAL_DEMAND;
export const WAR_MULT = 3;
export const RESERVE_YEARS = 30;
export const MIL_BONUS = 0.4;
/** 魔石の充足率（産業 + 軍事への配分 / 需要）がこれ未満なら、鉱床があっても魔石を求める動機になる */
const CRYSTAL_SHORT = 0.5;
export const MAGI_YIELD = 0.3;
export const MAGI_TRADE = 0.8;
/** 魔導産業の富が最盛期のこの比以下に落ちたら「魔導産業の衰退」とする（最盛期がこれ以上の国だけ） */
const MAGI_DECLINE = 0.5;
const MAGI_DECLINE_MIN = 0.15;
/** 「軍備増強」とみなす兵力の前期比 */
const ARMAMENT_GROWTH = 1.15;
/** 青銅器時代の終わり・鉄器時代の始まり（年） */
export const BRONZE_END = 1500;
export const IRON_START = 1000;
/** 狩猟採集の人口（収容力に対する比） */
const FORAGER_FRAC = 0.002;
/** 統治の到達範囲（移動日数）: 技術・道路の発達で伸びる */
export const reachAt = (year: number) => 40 + 80 * smoothstep(0, HISTORY_YEARS, year);
/** 農耕で実現できる人口（収容力に対する比）: 農法・道具の改良で上がる */
export const farmFracAt = (year: number) => 0.015 + 0.135 * smoothstep(0, HISTORY_YEARS, year);

// ---- 干ばつ・農耕の伝播の式と人口の後追いの速さ（次の作業 30 周目に関数・定数へ切り出しただけ。値・乱数の引き方は同じ）。
// climateShift.ts が、記録に残していない毎ターンの干ばつを同じ乱数の列から作り直すのに使う
/** 干ばつの効きやすさの乾燥の重み（州都の気候区分と年降水） */
export function aridityWeight(world: World, p: Pick<Province, 'center'>): number {
  const k = world.climate.koppen[p.center];
  return k === Koppen.BW ? 1 : k === Koppen.BS ? 0.6 : smoothstep(900, 300, world.climate.precipitation[p.center]) * 0.5;
}
/** 農耕が隣の州から 1 ターンに伝わる確率（dT = 州都の年平均気温の差） */
export const farmingSpreadChance = (dT: number, l: Pick<ProvinceLink, 'barrier' | 'kind'>, nomadic: boolean) =>
  0.35 * Math.exp(-dT / 4) * (1 - 0.8 * l.barrier) * (l.kind === 'sea' ? 0.3 : 1) * (nomadic ? 0.25 : 1);
export interface DroughtZone { province: number; severity: number }
/** そのターンの干ばつ域（1〜3 か所の中心の州と強さ）を引く */
export function drawDroughtZones(trng: Rng, n: number): DroughtZone[] {
  const k = trng.int(1, 3);
  const out: DroughtZone[] = [];
  for (let m = 0; m < k; m++) {
    const province = trng.int(0, n - 1);
    out.push({ province, severity: trng.range(0.25, 0.6) });
  }
  return out;
}
/** 干ばつ域 → 州ごとの干ばつの強さ（人口の目標が下がる割合） */
export function droughtField(P: readonly Pick<Province, 'center'>[], arid: ArrayLike<number>, zones: readonly DroughtZone[]): Float32Array {
  const g = getGrid();
  const d = new Float32Array(P.length);
  for (const z of zones) {
    const c = P[z.province].center;
    for (let i = 0; i < P.length; i++) {
      const a = P[i].center;
      const dot = g.vx[a] * g.vx[c] + g.vy[a] * g.vy[c] + g.vz[a] * g.vz[c];
      const km = Math.acos(Math.max(-1, Math.min(1, dot))) * 6371;
      d[i] = Math.max(d[i], z.severity * Math.exp(-((km / 1500) ** 2)) * (0.4 + 0.6 * arid[i]));
    }
  }
  return d;
}
/** 人口が目標へ近づく 1 ターンの割合（目標より少ないとき / 多いとき） */
export const POP_FOLLOW = { rise: 0.18, fall: 0.5 } as const;
/** 凶作の条件: 干ばつの強さか、大噴火の後の最も冷えた年の収容力の低下（版 34）> drought、人口 > 目標 × over */
export const FAMINE_RULE = { drought: 0.25, over: 1.08 } as const;

// ------------------------------------------------------------------ 名前
const SYL_SETS = [
  ['ア', 'ル', 'カ', 'ディ', 'ア', 'ス', 'ラ', 'ン', 'テ', 'ミ', 'ヴァ', 'ロ'],
  ['ゴ', 'ル', 'ド', 'グ', 'ラ', 'ム', 'ザ', 'ク', 'バ', 'ン', 'ガ', 'ト'],
  ['エ', 'リ', 'シ', 'オ', 'ン', 'ネ', 'ル', 'フィ', 'セ', 'レ', 'ナ', 'ウ'],
  ['カ', 'ン', 'タ', 'ル', 'ス', 'イ', 'マ', 'ハ', 'ジ', 'ラ', 'ク', 'ム'],
  ['ヴェ', 'ル', 'ノ', 'ア', 'ス', 'ト', 'リ', 'ア', 'ベ', 'ル', 'ク', 'ン'],
  ['ソ', 'ラ', 'ン', 'ヤ', 'キ', 'リ', 'ト', 'ウ', 'ホ', 'ナ', 'カ', 'ミ'],
];

export function makeName(rng: Rng, family: number): string {
  const set = SYL_SETS[((family % SYL_SETS.length) + SYL_SETS.length) % SYL_SETS.length];
  const n = rng.int(2, 3);
  let s = '';
  let prev = '';
  for (let i = 0; i < n; i++) {
    let syl = set[rng.int(0, set.length - 1)];
    for (let k = 0; k < 4 && (syl === prev || (i === 0 && syl === 'ン')); k++) syl = set[rng.int(0, set.length - 1)];
    s += syl;
    prev = syl;
  }
  return s.replace(/ンン/g, 'ン').replace(/^ン/, 'ア');
}

export function polityTitle(h: History, id: number, year: number): string {
  const p = h.polities[id];
  const snap = snapshotAt(h, year);
  let n = 0;
  for (let i = 0; i < snap.owner.length; i++) if (snap.owner[i] === id) n++;
  const suffix =
    p.kind === 'horde' ? (n >= 15 ? '大ハン国' : 'ハン国')
    : p.kind === 'theocracy' ? (n >= 15 ? '神聖帝国' : '教国')
    : p.kind === 'march' ? (n >= 15 ? '武断帝国' : '辺境伯領')
    : p.kind === 'merchant' ? (n >= 8 ? '海上帝国' : '商業共和国')
    : p.kind === 'arcane' ? (n >= 15 ? '魔導帝国' : '魔導国')
    : n >= 20 ? '帝国' : n >= 4 ? '王国' : '公国';
  return `${p.name}${suffix}`;
}

export function tradeAt(h: History, year: number): TradeEpoch {
  let best = h.trade[0];
  for (const t of h.trade) if (t.year <= year) best = t;
  return best;
}

/** 備蓄 + 採掘量（pool）を産業と軍事に配る。足りなければ shareMil の比で分け、片方の余りはもう片方へ回す */
export function allocateCrystal(pool: number, dInd: number, dMil: number, shareMil: number): { ind: number; mil: number } {
  if (pool >= dInd + dMil) return { ind: dInd, mil: dMil };
  let mil = Math.min(dMil, pool * shareMil);
  const ind = Math.min(dInd, pool - mil);
  mil = Math.min(dMil, pool - ind);
  return { ind, mil };
}

export function snapshotAt(h: History, year: number): Snapshot {
  const k = Math.max(0, Math.min(h.snapshots.length - 1, Math.round(year / HISTORY_STEP)));
  return h.snapshots[k];
}

function hsl(hue: number, s: number, l: number): [number, number, number] {
  const f = (n: number) => {
    const k = (n + hue / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

// ------------------------------------------------------------------ 本体
const fmtPop = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}百万` : `${Math.round(v / 1e4)}万`);
const pct = (v: number) => `${Math.round(v * 100)}%`;

const cache = new WeakMap<World, History>();

export function simulateHistory(world: World, options: HistoryOptions = {}): History {
  // 既定の設定（塩の交易あり・歴史用シード = 世界のシード）だけをキャッシュする
  const plain = (options.saltTrade === undefined || options.saltTrade) && options.migration !== false && options.crystalTrade !== false && options.warCost !== false && options.integration !== false && options.salinity !== false && options.eruption !== false && options.epidemic !== false && !options.crystalV30 && effectiveHistorySeed(world, options.historySeed) === String(world.params.seed);
  const hit = plain ? cache.get(world) : undefined;
  if (hit) return hit;
  const h = runHistory(world, options);
  if (plain) cache.set(world, h);
  return h;
}

function runHistory(world: World, options: HistoryOptions = {}): History {
  const it = historyRun(world, options);
  let r = it.next();
  while (!r.done) r = it.next(undefined);
  return r.value;
}

/**
 * 歴史を 10 年ずつ進める生成器（フェーズ 2）。分岐点では { type: 'decision' } を返して応答を待ち、
 * 応答がなければ（undefined）乱数で決める。ターンの終わりごとに { type: 'turn' } を返す。
 * 大陸（world）は読むだけで変更しない。変わるのは国・民族・宗教・人口などの文化の側だけ
 */
export function* historyRun(world: World, options: HistoryOptions = {}): Generator<HistoryYield, History, DecisionReply | undefined> {
  const saltTrade = options.saltTrade ?? true;
  const g = getGrid();
  const map = buildProvinces(world);
  const P = map.provinces;
  const n = P.length;
  // 辺境伯領の閾値をマナの水準に合わせる: 魔物がどこにでもいる世界では、尚武は「普通」で、辺境の印にならない
  const capSum = P.reduce((s, p) => s + Math.max(0, p.capacity), 0) || 1;
  const martialBase = P.reduce((s, p) => s + Math.max(0, p.capacity) * p.martial, 0) / capSum;
  const fortressBase = P.reduce((s, p) => s + Math.max(0, p.capacity) * p.fortress, 0) / capSum;
  const marchMartial = MARCH_MARGIN.martial + martialBase;
  const marchFortress = MARCH_MARGIN.fortress + fortressBase;
  // 魔導国も同じ: 魔術がどこでも使われる世界では、魔術師の評議会が治めるのは魔導適性が際立つ土地だけ
  const arcaneBase = P.reduce((s, p) => s + Math.max(0, p.capacity) * p.arcane, 0) / capSum;
  const arcaneMin = ARCANE_MARGIN + arcaneBase;
  // 魔族の発生（州ごと、世界だけで決まる）: 魔法の二系統のうち魔族の側（体内エネルギー、マナのフローを使う）
  const demonO = P.map((_, i) => demonOrigin(world, P, i));
  /** 州 → 住民 1 人あたりの魔族の魔法。大噴火の後の数十年だけ、近くの州で補充率が上がる（版 34。eruption.ts）。政体の成立の判定には、噴火で動かない demonO の値を使う */
  const demonMagic = demonO.map((o) => o.magic);
  /** 州の魔導産業の稼働度 = 人の側（人の割合 × 魔導適性 × 産業への魔石の充足率）+ 魔族の側（魔族の割合 × 補充率 × 上限） */
  const magiOf = (i: number, use: number) => (1 - demonO[i].share) * P[i].arcane * use + demonMagic[i];
  /** 国の住民 1 人あたりの魔族の魔法（住民 = 人 × (1 + 人 1 に対する魔族の数) で加重） */
  const demonMilOf = (id: number) => {
    let inh = 0, m = 0;
    for (let i = 0; i < n; i++) {
      if (owner[i] !== id) continue;
      const w = pop[i] * (1 + demonO[i].perHuman);
      inh += w;
      m += w * demonMagic[i];
    }
    return inh > 0 ? m / inh : 0;
  };
  const effectOf = (id: number) => KIND_EFFECT[polities[id].kind];
  /**
   * 辺境伯領の防衛の上乗せに使う州の強さ: 魔物に備えた辺境伯領は州の尚武（戦士団）、
   * 遊牧民との境を守る辺境伯領は境の州の砦と騎兵（FRONTIER_FORT）。両方なら大きい方
   */
  const defenseBase = (id: number, t: number) => {
    const b = polities[id].basis ?? [];
    const monsters = polities[id].kind !== 'march' || b.includes('monsters') || !b.length;
    return Math.max(monsters ? P[t].martial : 0, b.includes('nomadFrontier') && nomadFrontier[t] ? FRONTIER_FORT : 0);
  };
  /**
   * 交易の富の政体の係数。商業共和国の上乗せ（portTrade）は成立理由に対応する州に掛ける:
   * 港・河口の共和国は沿岸・河口の州、内陸の水運で成立した共和国は、それに加えて大河が流れるか湖に面する州
   */
  const tradeMult = (o: number, i: number) => {
    const e = effectOf(o);
    return e.trade * (merchantWater(polities[o].kind, polities[o].basis, P[i], irrigated[i]) ? e.portTrade : 1);
  };
  // 歴史の乱数は歴史用シードから（省略時は世界のシード = 従来と同じ）。大陸の生成には使わない
  const historySeed = effectiveHistorySeed(world, options.historySeed);
  const rng = new Rng(historySeed).fork('history');
  const eco = world.ecology;

  // ---- 州の静的な性質
  const lat = P.map((p) => (g.rowLat[Math.floor(p.center / g.W)] * 180) / Math.PI);
  const temp = P.map((p) => world.climate.temperature[p.center]);
  const arid = P.map((p) => aridityWeight(world, p));
  const irrigated = P.map((p) => p.cells.some((c) => eco.irrigable[c] === 1));
  /** 遊牧の州と越えやすい陸の境で接する定住の州（遊牧民との境） */
  const nomadFrontier = P.map((p) => !p.nomadic && p.links.some((l) => l.kind !== 'sea' && l.barrier < NOMAD_FRONTIER_BARRIER && P[l.to].nomadic));
  const strategic = P.map((p) => p.resources.filter((r) => STRATEGIC.includes(r)));
  // ---- 魔石の年間供給と在庫: 川が運んだマナが結晶になり、そのうち鉱床に固まる量（マナ / 年）が年間供給。
  // 農耕以前の CRYSTAL_ACCUM_YEARS 年分が在庫として地中にあり、人口に比例して採掘される。
  // 採掘が供給を上回れば在庫が減り、やがて枯渇する（相対評価の鉱床フラグとは別の絶対量）。
  const gArea = getGrid().area;
  const crystalSupply = P.map((p) => [...p.cells, ...p.lakeCells].reduce((acc, c) => acc + world.mana.crystal[c] * gArea[c], 0) * (options.crystalV30 ? 1 : CRYSTAL_SOLID));
  const crystalStock = Float32Array.from(crystalSupply, (v) => v * (options.crystalV30 ? CRYSTAL_ACCUM_YEARS * CRYSTAL_SOLID : CRYSTAL_ACCUM_YEARS));
  const crystalInitial = Float32Array.from(crystalStock);
  // 1 人あたりの年間需要は世界によらない定数（マナ噴出量を変えると供給だけが変わり、枯渇の起きやすさが変わる）
  const demandPerPerson = CRYSTAL_DEMAND;
  // 魔石の鉱床の判定は 1 つにそろえる（資源の鉱床フラグ）。採掘・枯渇・戦争の動機・特色はすべてこれを使う。
  // 鉱床でない州にも結晶化はあるが、採掘はしない（在庫として地中に残り、収支には在庫として数える）
  const isDeposit = strategic.map((r) => r.includes('manaCrystal'));
  const crystalAvail = (i: number) => isDeposit[i] && crystalStock[i] > crystalInitial[i] * DEPLETED;
  // ---- 塩: 産地の生産能力（地理）。収支は交易の更新ごとに、その時の人口と交易路で計算する
  const saltCap = saltCapacity(world, P);
  let salt = null as SaltBalance | null;
  /** 州の呼び名（生成時の州 ID を次に作る段に渡す。ループ 9 の P1-3） */
  const myRegions: { label: string; province: number }[] = [];
  const regionName = (i: number) => { const label = regionLabel(P[i], irrigated[i], lat[i]); pendingRegions = myRegions; myRegions.push({ label, province: i }); return label; };
  /**
   * 分岐点のカードができたら、段にならなかった呼び名（題・見方・波及）を捨てる（次の作業 50 周目。出来事の記録の終わりでも捨てる: record）。
   * 残すと、同じ呼び名の別の州と区別できず、後の出来事の段を州の ID に結べない（49 周目の CI の isekai 2450 年 フンス）
   */
  const card = (d: Decision): Decision => { myRegions.length = 0; return d; };

  // ---- 都市適合度の候補（次の作業 8 周目）: 静的な要素（水源・灌漑・気候・地形・港・マナ・魔石）は世界だけで決まるので、歴史の初めに一度計算して持つ。
  // 首都の選択では、国ごとに動的な要素（国内の人口の比・交易の通行量・国土の中心への近さ）と政体の重みを足す（citySuitability.ts）
  staticSuitability(world, map);
  // ---- 状態
  const owner = new Int16Array(n).fill(-1);
  const pop = new Float32Array(n);
  const agri = new Float32Array(n).fill(NaN);
  for (let i = 0; i < n; i++) pop[i] = P[i].capacity * FORAGER_FRAC;
  const polities: Polity[] = [];
  const capital: number[] = [];
  const culture: number[] = [];
  const atWarUntil: number[] = [];
  const crisisUntil: number[] = [];
  /** 国 → 征服の勢い（連勝で増え、負けると減る） */
  const momentum: number[] = [];
  /** 国 → 征服の記憶（勢いの最大値がゆっくり冷めたもの）。勢いが記憶より大きく落ちた = 征服者の世代が去った */
  const glory: number[] = [];
  /** 州 → 力で奪われた年（征服地。なければ −∞） */
  const conqueredAt = new Float32Array(n).fill(-1e9);
  /** 国 → 戦争の疲弊、州 → 統合の度合い 0..1（次の作業 50 周目、版 32。warCost.ts）。止めた歴史では 0 と 1 のまま */
  const useWarCost = options.warCost !== false && !options.crystalV30, useIntegration = options.integration !== false && !options.crystalV30;
  const fatigue: number[] = [];
  const integ = new Float32Array(n).fill(1);
  /** 州 → 塩が効く畑（世界だけで決まる）と、灌漑地の塩分 0..1（次の作業 51 周目、版 33。salinity.ts）。止めた歴史では 0 のまま */
  const saltField = options.salinity !== false && !options.crystalV30 ? saltFields(world, P, arid) : [];
  const soilSalt = new Float32Array(n);
  /** 大噴火の起きうる場所（世界だけで決まる）と、起きた噴火の記録（次の作業 52 周目、版 34。eruption.ts） */
  const vents = options.eruption !== false && !options.crystalV30 ? eruptionSites(world, P) : [];
  const eruptions: Eruption[] = [];
  /** 疫病の記録と、州 → 免疫のある人の割合（次の作業 53 周目、版 35。epidemic.ts） */
  const useEpidemic = options.epidemic !== false && !options.crystalV30;
  const epidemics: Epidemic[] = [];
  const immune = new Float64Array(n);
  /** 国 → このターンの戦費（ターンの終わりの富から引く割合と、備蓄から使った魔石 [マナ]） */
  const warSpendShare = new Map<number, number>(), warCrystalOf = new Map<number, number>();
  /** 州 → 戦争の講和で奪われ人口が減った年（陸の人の移動の避難・入植の主因。判定には使わない。なければ −∞） */
  const foughtAt = new Float32Array(n).fill(-1e9);
  /** 州 → その講和で奪った国（foughtAt と同じ時に書く。判定には使わない。なければ −1） */
  const foughtBy = new Int16Array(n).fill(-1);
  const famineUntil = new Float32Array(n);
  /** 州 → ターンの終わりの記録での持ち主と、その持ち主になった記録の年（保有年数。記録から同じ値を作り直せるように、ターンの終わりで更新する） */
  const heldOwner = new Int16Array(n).fill(-1);
  const heldSince = new Float32Array(n);
  /** 国 → ターンの終わりの記録での首都と、その州が首都になった記録の年 */
  const capSnap: number[] = [];
  const capSince: number[] = [];
  /** 州 → 魔導産業の稼働度（前のターンの値で人口の目標を決める） */
  const magi = new Float32Array(n);
  /** 州 → このターンの年間採掘量 [マナ/年] */
  const minedYr = new Float32Array(n);
  const events: HistEvent[] = [];
  const snapshots: Snapshot[] = [];

  // ---- 農耕の起源: 灌漑できる沖積平野・温暖・高収容力（肥沃な三日月地帯・黄河・ナイル型）
  const cradleScore = P.map((p, i) =>
    (irrigated[i] ? 2 : 0.6) * (p.capacity / Math.max(1, p.areaKm2)) * smoothstep(8, 18, temp[i]) * (1 - 0.8 * p.threat) * (0.7 + 0.6 * rng.next()),
  );
  const cradles = cradleScore
    .map((s, i) => ({ s, i }))
    .sort((a, b) => b.s - a.s)
    .filter((c, k, arr) => {
      // 互いに離れた 3〜5 か所
      for (let m = 0; m < k; m++) if (P[arr[m].i].links.some((l) => l.to === c.i)) return false;
      return c.s > 0;
    })
    .slice(0, rng.int(3, 5));
  // ---- 独立の農耕の起源（次の作業 12 周目、版 26）: 上の起源と陸路・近海の海路（州の隣接）でつながらない州のまとまりのうち、
  // 面積が INDEPENDENT_CRADLE_AREA 以上のものは、同じ得点（cradleScore。乱数は上で引いたもの）が最も高い州で独立に農耕が始まる
  // （地球ではアメリカ大陸・ニューギニアの独立した栽培化に当たる。面積の基準は仮置き）。乱数は新たに引かない
  const landGroup = linkComponents(P);
  const groupArea = new Map<number, number>();
  for (let i = 0; i < n; i++) groupArea.set(landGroup[i], (groupArea.get(landGroup[i]) ?? 0) + P[i].areaKm2);
  const cradleGroups = new Set(cradles.map((c) => landGroup[c.i]));
  const independentCradles: number[] = [];
  for (const [grp, area] of [...groupArea.entries()].sort((a, b) => a[0] - b[0])) {
    if (cradleGroups.has(grp) || area < INDEPENDENT_CRADLE_AREA) continue;
    let best = -1;
    for (let i = 0; i < n; i++) if (landGroup[i] === grp && cradleScore[i] > 0 && (best < 0 || cradleScore[i] > cradleScore[best])) best = i;
    if (best < 0) continue;
    cradles.push({ s: cradleScore[best], i: best });
    independentCradles.push(best);
  }
  cradles.forEach((c, k) => {
    agri[c.i] = k * 150; // 起源ごとに少しずつ時期がずれる
  });
  // ---- 文化と宗教
  const cultures: Culture[] = [];
  const religions: Religion[] = [];
  const cultureOf = new Int16Array(n).fill(-1);
  const relOf = new Int16Array(n).fill(-1);
  // 起点の記録（次の作業 19 周目）: 書き換えの傍らで控えるだけ。乱数を引かず、判定・確率・候補の集合には使わない
  const faithOrigins: FaithOriginRecord[] = [];
  const farmingOrigins: FarmingOriginRecord[] = [];
  const kmBetween = (a: number, b: number) => {
    const ca = P[a].center, cb = P[b].center;
    const dot = g.vx[ca] * g.vx[cb] + g.vy[ca] * g.vy[cb] + g.vz[ca] * g.vz[cb];
    return Math.acos(Math.max(-1, Math.min(1, dot))) * 6371;
  };
  // モデル言語: 語族の祖には現実の語族の祖語のモデル、分化した民族には姉妹言語のモデル（languageModels.ts）。
  // 割り当ての順番は歴史用シードで決める（地理は根拠にしない）。名前の乱数は別の系列なので、歴史の計算の乱数は変わらない
  const modelOrder = familyOrder(historySeed);
  const familySlot = new Map<number, number>();
  const daughterCount = new Map<number, number>();
  const modelOfCulture = (c: number): ModelLanguage => modelById(cultures[c]?.model) ?? assignModel(modelOrder, c, -1);
  /** 民族のない土地（記録がない）の国名のモデル: 国の番号から機械的に選ぶ */
  const fallbackModel = (id: number) => LANGUAGE_MODELS[id % LANGUAGE_MODELS.length];
  const newCulture = (prov: number, year: number, family: number, parent: number, steps: readonly Step[]) => {
    const chain = stepTexts(steps);
    const id = cultures.length;
    const fam = family < 0 ? 100 + id : family;
    let model: ModelLanguage;
    if (parent < 0 || !familySlot.has(fam)) {
      if (!familySlot.has(fam)) familySlot.set(fam, familySlot.size);
      model = assignModel(modelOrder, familySlot.get(fam)!, -1);
    } else {
      const k = daughterCount.get(fam) ?? 0;
      daughterCount.set(fam, k + 1);
      model = assignModel(modelOrder, familySlot.get(fam)!, k);
    }
    cultures.push({
      id,
      name: `${modelWord(rng.fork(`culture-${id}`), model)}人`,
      model: model.id,
      family: fam,
      parent,
      color: hsl((fam * 67 + id * 23) % 360, 0.45, 0.55),
      founded: year,
      origin: prov,
      chain,
    });
    return id;
  };
  cradles.forEach((c) => {
    cultureOf[c.i] = newCulture(c.i, agri[c.i], -1, -1, [
      `${regionName(c.i)}で農耕が始まった人々`,
      '→ 定住と人口増加で、共通の言葉と習慣を持つ集団になる',
      '→ 農耕とともに周囲へ広がる語族の祖',
    ]);
  });

  const newPolity = (prov: number, year: number, kind: PolityKind, originSteps: readonly Step[], parent = -1, kindCandidates: KindCandidate[] = []) => {
    const origin = stepTexts(originSteps);
    const id = polities.length;
    const prng = rng.fork(`polity-${id}`);
    const cul = cultureOf[prov] >= 0 ? cultures[cultureOf[prov]].family : 100 + id;
    const hue = (id * 137.508 + 20) % 360;
    polities.push({
      id,
      name: modelPolityName(prng, cultureOf[prov] >= 0 ? modelOfCulture(cultureOf[prov]) : fallbackModel(id)),
      kind,
      color: hsl(hue, 0.55, 0.5),
      founded: year,
      fell: null,
      origin,
      kindCandidates,
      originProvince: prov,
      parent,
      basis: kindCandidates.find((c) => c.chosen)?.basis ?? [],
    });
    capital.push(prov);
    culture.push(cul);
    atWarUntil.push(-1);
    crisisUntil.push(-1);
    momentum.push(0);
    glory.push(0);
    fatigue.push(0);
    owner[prov] = id;
    integ[prov] = 1;
    return id;
  };

  /**
   * 政体を選ぶ: 地理の条件を満たす候補から、重みに比例して乱数で選ぶ（優先順の固定表にしない）。
   * 重み = 地理（条件をどれだけ超えるか）+ 近隣の国の制度の伝播（隣国の政体の割合 × 0.6）+ 分離元の制度の継承（+1）。
   * 重みの値は仮置き（モデルの仮定）で、すべて facts に残す
   */
  const chooseKind = (i: number, parent: number, r: Rng): { kind: PolityKind; cands: KindCandidate[]; chosen: KindCandidate; roll: number } => {
    const p = P[i];
    const marchExcess = Math.max(p.martial - marchMartial, p.fortress - marchFortress);
    const arcaneExcess = p.arcane - arcaneMin;
    // 魔法の二系統（優先度 1c）: 人は魔石（ストック）を掘って魔法を使うので、人の魔導国には州か隣の州に掘れる魔石の鉱床が要る。
    // 魔族は体内のマナ（フロー）で魔法を使うので、魔族の魔法が多い州は魔石がなくても魔導国になり得る
    const crystalNearby = crystalAvail(i) || p.links.some((l) => crystalAvail(l.to));
    const humanArcane = arcaneExcess > 0 && crystalNearby;
    const demonMagicI = demonO[i].magic;
    const demonArcane = demonMagicI >= ARCANE_DEMON_MIN;
    const nb = new Map<PolityKind, number>();
    const seen = new Set<number>();
    // 近隣の制度: その年に使える隣接の国（版 28。近海の海路の時代絞り）
    for (const l of nearLinks[i]) {
      const o = owner[l.to];
      if (o < 0 || o === parent || seen.has(o) || polities[o].fell !== null) continue;
      seen.add(o);
      nb.set(polities[o].kind, (nb.get(polities[o].kind) ?? 0) + 1);
    }
    const nbN = seen.size;
    const holyCity = relOf[i] >= 0 && religions[relOf[i]].origin === i;
    const port = p.coastal && (p.riverMouth || traffic[i] > PORT_TRADE);
    // 内陸の水運の結節点（大河が流れるか湖に面する）: 地球ではノヴゴロド・ハンザの内陸都市・北イタリアの都市国家
    const waterway = irrigated[i] || p.lakeCells.length > 0;
    const inlandHub = !p.coastal && waterway && traffic[i] > INLAND_TRADE;
    // 遊牧民との境: 騎馬の略奪に備える定住地（地球では中国の長城の軍鎮・ハンガリーやオーストリアの辺境伯領・コサック）
    const nomadNb = p.nomadic ? [] : p.links.filter((l) => l.kind !== 'sea' && l.barrier < NOMAD_FRONTIER_BARRIER && P[l.to].nomadic);
    const frontier = nomadNb.length > 0;
    const cands: KindCandidate[] = [
      { kind: 'horde', label: '遊牧（ハン国）', met: p.nomadic, weight: 4, facts: [fact('遊牧適地（草原・乾燥）', p.nomadic ? 1 : 0, '= 1', p.nomadic)] },
      { kind: 'theocracy', label: '聖地・聖都（教国）', met: p.sanctuary > 0.5 || holyCity, weight: 0.8 + 2 * Math.max(0, p.sanctuary - 0.5) + (holyCity ? 1 : 0), facts: [
        withMeta(ffact('聖地度（マナの泉）', p.sanctuary, '> 0.5', p.sanctuary > 0.5), { threshold: 0.5 }),
        fact('宗教が生まれた州（聖都）', holyCity ? 1 : 0, '= 1', holyCity),
      ] },
      { kind: 'march', label: '魔物の脅威・遊牧民との境（辺境伯領）', met: marchExcess > 0 || frontier, weight: 0.8 + 3 * Math.max(0, marchExcess), facts: [
        ffact('尚武', p.martial, `> ${MARCH_MARGIN.martial} + 世界の定住地の平均 ${martialBase.toFixed(2)}`, p.martial > marchMartial),
        ffact('要害', p.fortress, `> ${MARCH_MARGIN.fortress} + 世界の定住地の平均 ${fortressBase.toFixed(2)}`, p.fortress > marchFortress),
        ffact('魔物の脅威', p.threat),
        fact('遊牧の州と越えやすい陸の境で接する（尚武・要害がなくても）', nomadNb.length, '≥ 1', frontier, 'か所'),
      ] },
      { kind: 'arcane', label: '魔術（魔導国）', met: humanArcane || demonArcane, weight: 0.8 + 3 * (humanArcane ? arcaneExcess : 0) + 3 * Math.max(0, demonMagicI - ARCANE_DEMON_MIN), facts: [
        // 人の魔導国の 2 条件は、片方だけ満たしても人の魔導国にならない。そのとき満たした方は文が主張しない参考値（魔族の魔導国だけで立つ場合など）
        withMeta(ffact('魔導適性（マナ・魔石）', p.arcane, `> ${ARCANE_MARGIN} + 世界の定住地の平均 ${arcaneBase.toFixed(2)}`, arcaneExcess > 0), { threshold: arcaneMin, ...(humanArcane ? {} : { branchUnused: true as const }) }),
        withMeta(fact(ARCANE_CRYSTAL_LABEL, crystalNearby ? 1 : 0, '= 1（人の魔導国の条件）', crystalNearby), humanArcane ? {} : { branchUnused: true as const }),
        withMeta(ffact(ARCANE_DEMON_LABEL, demonMagicI, `≥ ${ARCANE_DEMON_MIN}（魔族の魔導国の条件）`, demonArcane), { threshold: ARCANE_DEMON_MIN }),
      ] },
      { kind: 'merchant', label: '港・水運の結節点（商業共和国）', met: port || inlandHub, weight: (p.riverMouth ? 0.8 : 0.4) + 2 * traffic[i], facts: [
        fact('海に面する', p.coastal ? 1 : 0, '= 1（内陸なら水運と交易量の条件）', p.coastal),
        fact('海に注ぐ大河の河口がある', p.riverMouth ? 1 : 0, `= 1（なければ交易量 > ${PORT_TRADE}）`, p.riverMouth),
        // 河口の港は交易量の条件を使わない（満たしていても文が主張しない参考値）
        withMeta(fact('交易量（世界最大 = 1）', traffic[i], p.coastal ? `> ${PORT_TRADE}（河口のない港）` : `> ${INLAND_TRADE}（内陸の水運の結節点）`, traffic[i] > (p.coastal ? PORT_TRADE : INLAND_TRADE)), { threshold: p.coastal ? PORT_TRADE : INLAND_TRADE, ...(p.coastal && p.riverMouth ? { branchUnused: true as const } : {}) }),
        ...(p.coastal ? [] : [fact('大河が流れるか湖に面する（内陸の水運）', waterway ? 1 : 0, '= 1', waterway)]),
      ] },
      { kind: 'irrigation', label: '灌漑（王国）', met: irrigated[i] && arid[i] >= 0.5, weight: 1.2, facts: [
        fact('灌漑可能（大河が流れる）', irrigated[i] ? 1 : 0, '= 1', irrigated[i]),
        withMeta(fact('乾燥度', arid[i], '≥ 0.5', arid[i] >= 0.5), { threshold: 0.5 }),
      ] },
      { kind: 'kingdom', label: '農耕（王国）', met: true, weight: 1, facts: [withMeta(fact('人口', pop[i], `≥ ${STATE_POP}`, pop[i] >= STATE_POP, '人'), { threshold: STATE_POP })] },
    ];
    const basisOf: Record<KindCandidate['kind'], KindBasis[]> = {
      horde: ['nomadic'],
      theocracy: [...(p.sanctuary > 0.5 ? ['sanctuary' as const] : []), ...(holyCity ? ['holyCity' as const] : [])],
      march: [...(marchExcess > 0 ? ['monsters' as const] : []), ...(frontier ? ['nomadFrontier' as const] : [])],
      arcane: [...(humanArcane ? ['arcane' as const] : []), ...(demonArcane ? ['demonMagic' as const] : [])],
      merchant: p.riverMouth ? ['riverMouth'] : port ? ['port'] : ['inlandHub'],
      irrigation: ['irrigation'],
      kingdom: ['farming'],
    };
    for (const c of cands) if (c.met) c.basis = basisOf[c.kind];
    let total = 0;
    for (const c of cands) {
      const k: PolityKind = c.kind === 'irrigation' ? 'kingdom' : c.kind;
      if (!c.met) { c.weight = 0; continue; }
      const geo = c.weight!;
      // 近隣の制度と分離元の継承は、政体の種類ごとに 1 回だけ数える。灌漑の王国と農耕の王国はどちらも王国なので、
      // 制度の項は農耕の王国の候補にだけ付ける（以前は灌漑の候補にも近隣の制度が付き、王国の伝播が二重に数えられていた）
      const institutional = c.kind !== 'irrigation';
      const diffusion = institutional && nbN ? (0.6 * (nb.get(k) ?? 0)) / nbN : 0;
      const inherit = institutional && parent >= 0 && polities[parent].kind === k ? 1 : 0;
      // 草原では定住の制度は根づきにくい
      const steppe = p.nomadic && k !== 'horde' ? 0.15 : 1;
      c.weight = (geo + diffusion + inherit) * steppe;
      c.weights = { geo, diffusion, inherit, steppe };
      c.facts.push(fact('選ばれる重み', c.weight, `= (地理 ${geo.toFixed(2)} + 近隣の制度 ${diffusion.toFixed(2)} + 分離元の継承 ${inherit.toFixed(1)})${steppe < 1 ? ' × 草原 0.15' : ''}`));
      total += c.weight;
    }
    const roll = r.next();
    let acc = 0;
    let chosen = cands[cands.length - 1];
    for (const c of cands) c.p = total > 0 ? c.weight! / total : 0;
    for (const c of cands) {
      if (!c.met) continue;
      if (roll * total < acc + c.weight!) { chosen = c; acc = Infinity; break; }
      acc += c.weight!;
    }
    for (const c of cands) if (c.met) c.facts.push(fact('選ばれる確率（重み / 合計）', c.p!));
    chosen.chosen = true;
    return { kind: chosen.kind === 'irrigation' ? 'kingdom' : chosen.kind, cands, chosen, roll };
  };

  /**
   * 建国の連鎖: 採用された候補が実際に満たした成立条件（basis）ごとに、計算値の段を候補の facts に結んで書く。
   * 計算していない中間段階（巡礼・舟運・砦など）は、解釈かモデルの仮定として分ける。facts は連鎖が使う追加の計算値
   */
  const foundingSteps = (i: number, chosen: KindCandidate, roll: number): { steps: Step[]; facts: Fact[] } => {
    const cf = (label: string) => {
      const f = chosen.facts.find((x) => x.label === label);
      if (!f) throw new Error(`政体の候補に計算値「${label}」がない`);
      return f;
    };
    const b = chosen.basis ?? [];
    const steps: Step[] = [];
    const extra: Fact[] = [];
    const fPop = withMeta(fact('人口', pop[i], `≥ ${STATE_POP}`, pop[i] >= STATE_POP, '人'), { threshold: STATE_POP });
    const popStep = (f: Fact, lead: string) => cE(qt`${lead}${q(f, 'pop')}（国家形成の基準 ${q(f, 'pop', 0, { role: 'threshold' })} 以上）`);
    if (chosen.kind === 'horde') {
      steps.push(cE('遊牧適地（草原・乾燥）', cf('遊牧適地（草原・乾燥）')), '→ 家畜を連れて移動する遊牧民（解釈）', '→ 騎馬の機動力で部族が連合し、ハン国が生まれる（解釈）');
    } else if (chosen.kind === 'theocracy') {
      if (b.includes('sanctuary')) {
        const f = cf('聖地度（マナの泉）');
        steps.push(cF(qt`聖地度 ${q(f)}（> ${q(f, 'fixed', 1, { role: 'threshold' })}）: 地脈のマナが噴き出す泉がある`), iF('→ 奇跡と治癒を求める巡礼者が集まる（巡礼は計算していない: 解釈）'));
      }
      if (b.includes('holyCity')) {
        const rel = religions[relOf[i]];
        const subj = RELIGION_SUBJECT[rel.kind];
        const fHolyRel = idFact('この州で生まれた宗教', `religion:${relOf[i]}`, provinceRef(i));
        extra.push(fHolyRel);
        steps.push(mk('computed', subj, qt`${sl(rel.name, `religion:${relOf[i]}`, provinceRef(i), fHolyRel)}が生まれた州（聖都）`, [cf('宗教が生まれた州（聖都）')]), withUses(claim('inference', subj, `→ ${rel.name}の本山として、祭司団が権威を持つ（解釈）`), []));
      }
      steps.push('→ 神殿の祭司団が富と権威を握り、教国が生まれる（解釈）');
    } else if (chosen.kind === 'march') {
      if (b.includes('monsters')) {
        const fm = cf('尚武'), ff = cf('要害'), ft = cf('魔物の脅威');
        steps.push(cF(qt`尚武 ${q(fm)}・要害 ${q(ff)} のどちらかが辺境伯領の基準（世界の定住地の平均 + 幅）を上回る（魔物の脅威 ${q(ft, 'pct', 0)}）`),
          mF(`→ モデルの規則: 辺境伯領の基準 = 世界の定住地の平均（収容力加重）+ 尚武 ${MARCH_MARGIN.martial}・要害 ${MARCH_MARGIN.fortress}（仮置き）`),
          mF('→ 尚武と要害は魔物の脅威（マナ過多で狂暴化した魔物）から計算する州の性質（モデルの仮定）'),
          iF('→ 集落を守る城壁と戦士団が不可欠になり、最も強い戦士の家系が支配者になる（解釈）'));
      }
      if (b.includes('nomadFrontier')) {
        const fn = cf('遊牧の州と越えやすい陸の境で接する（尚武・要害がなくても）');
        steps.push(cE(qt`遊牧適地の州と、越えやすい陸の境で ${q(fn, 'int')} か所接する`),
          mE(`→ モデルの規則: 越えやすい陸の境 = 国境の障壁 < ${NOMAD_FRONTIER_BARRIER}（仮置き）`),
          mE(`→ 制度の効果: 境の州の防衛に、砦と常備の騎兵を表す係数 ${FRONTIER_FORT} を与える（仮置き。遊牧集団の実在・略奪・砦の建設は計算していない）`),
          '→ 騎馬の略奪に備えて、境の守りを任された軍事貴族が治める（解釈）');
      }
      steps.push('→ 辺境伯領が生まれる');
    } else if (chosen.kind === 'arcane') {
      if (b.includes('arcane')) {
        const fa = cf('魔導適性（マナ・魔石）');
        steps.push(cF(qt`魔導適性 ${q(fa)} が魔導国の基準 ${q(fa, 'fixed', 2, { role: 'threshold' })} を上回る（マナと魔石）`),
          cF(ARCANE_CRYSTAL_LABEL, cf(ARCANE_CRYSTAL_LABEL)),
          mF(`→ モデルの規則: 魔導国の基準 = 世界の定住地の平均（収容力加重）+ ${ARCANE_MARGIN}、かつ州か隣の州に掘れる魔石の鉱床（仮置き）`), iF('→ 魔術の知識が富と力になる（解釈）'));
      }
      if (b.includes('demonMagic')) {
        const fd = cf(ARCANE_DEMON_LABEL);
        steps.push(cF(qt`住民 1 人あたりの魔族の魔法 ${q(fd)} が魔族の魔導国の基準 ${q(fd, 'fixed', 2, { role: 'threshold' })} 以上（体内のマナで魔法を使う魔族が多い）`),
          mF(`→ モデルの規則: 魔族の魔法 = 魔族の割合 × 補充率 × 上限 ${DEMON_MAGIC_CAP}。魔族の割合はマナの濃さによる魔物の知性化と人の系統の変異から（係数は仮置き）`),
          iF('→ 魔石によらずに魔法を使う魔族の術者が力を持つ（解釈）'));
      }
      steps.push('→ 魔術師の評議会が治める魔導国が生まれる（解釈）');
    } else if (chosen.kind === 'merchant') {
      const ftr = cf('交易量（世界最大 = 1）');
      if (b.includes('riverMouth')) {
        steps.push(cE('海に注ぐ大河の河口に面した港', cf('海に注ぐ大河の河口がある'), cf('海に面する')), '→ 流域の産物と海の交易が集まる（解釈）');
      } else if (b.includes('port')) {
        steps.push(cE(qt`交易量が世界最大の ${q(ftr, 'pct', 0)}（> ${q(ftr, 'pct', 0, { role: 'threshold' })}）の港`, cf('海に面する')), '→ 海の交易が集まる（解釈）');
      } else {
        steps.push(cE(qt`内陸で、大河が流れるか湖に面し、交易量が世界最大の ${q(ftr, 'pct', 0)}（> ${q(ftr, 'pct', 0, { role: 'threshold' })}）`, cf('大河が流れるか湖に面する（内陸の水運）'), cf('海に面する')),
          iE('→ 交易路が集まる水辺の州なので、商人の勢力が強いと解釈する（川の可航性・積み替え・通行税と土地の収入の比較は計算していない）', ftr),
          mE(`→ 制度の効果: 大河か湖に面する州の交易の富 ×${KIND_EFFECT.merchant.portTrade}（内陸の水運。仮置き）`));
      }
      steps.push('→ 商人の寡頭制が治める商業共和国が生まれる（解釈）');
    } else if (chosen.kind === 'irrigation') {
      extra.push(fPop);
      const fArid = cf('乾燥度');
      steps.push(cE(qt`乾燥地（乾燥度 ${q(fArid)} ≥ ${q(fArid, 'fixed', 1, { role: 'threshold' })}）を大河が流れ、灌漑できる`, cf('灌漑可能（大河が流れる）')), '→ 用水路の建設と配水の管理には強い統制が要る（と考えられる: 解釈）', popStep(fPop, '→ 人口 '), '→ これを束ねる王権が生まれる（解釈）');
    } else {
      const fp = cf('人口');
      steps.push(popStep(fp, '農耕地の人口 '), mE('→ 余剰食糧で専業の戦士・役人・祭司を養える人口を国家形成の基準とする（モデルの仮定）'), '→ 首長制から王国へ（解釈）');
    }
    const fRoll = fact('政体の乱数（丸めない値、重みの累積に当てる）', roll);
    extra.push(fRoll);
    steps.push(cE(qt`政体は重みに比例して選んだ（この政体の確率 ${q(cf('選ばれる確率（重み / 合計）'), 'pct', 0)}。ほかの候補になる可能性もあった）`, fRoll));
    return { steps, facts: extra };
  };

  const newReligion = (prov: number, year: number, kind: ReligionKind, steps: readonly Step[], parent = -1) => {
    const id = religions.length;
    const chain = stepTexts(steps);
    relSteps.set(id, [...steps]);
    const base = modelWord(rng.fork(`religion-${id}`), cultureOf[prov] >= 0 ? modelOfCulture(cultureOf[prov]) : fallbackModel(id));
    const name = kind === 'spring' ? `${base}泉教` : kind === 'sky' ? `${base}教` : kind === 'war' ? `${base}武神教` : kind === 'arcane' ? `${base}学派` : `${base}神殿信仰`;
    religions.push({ id, name, kind, color: hsl((id * 97 + 200) % 360, 0.6, 0.45), founded: year, origin: prov, chain, parent, militant: null });
    infidelWars.push(0);
    faithOrigins.push({ year, province: prov, religion: id, fromReligion: relOf[prov], kind: parent >= 0 ? 'reform' : 'founded', from: -1 });
    relOf[prov] = id;
    return id;
  };
  /** 国の文化・宗教 = 首都の文化・宗教 */
  const stateCulture = (id: number) => (capital[id] >= 0 ? cultureOf[capital[id]] : -1);
  const stateReligion = (id: number) => (capital[id] >= 0 ? relOf[capital[id]] : -1);
  const stateRelPrev: number[] = [];
  /** 宗教ごとの、異教徒の国との戦争の回数（聖戦の教義が育つ材料） */
  const infidelWars: number[] = [];
  /** 国家が意図して国教を定めた年（首都の改宗と区別する） */
  const adoptedAt = new Map<number, { year: number; share: number; from: number }>();
  const stateCapPrev: number[] = [];

  // ---- 外洋の航路（次の作業 12 周目、版 26）: 記録した航路は州の隣接（陸・近海）とは別に持ち、
  // 農耕の伝播・交易網・統治の距離（植民した州だけ）に使う。戦争の攻め先・服属の判定・政体の近隣の制度には使わない
  const oceanRoutes: OceanRoute[] = [];
  /** 漂着の記録（版 28。History.drifts） */
  const drifts: DriftRecord[] = [];
  const oceanLinks: ProvinceLink[][] = Array.from({ length: n }, () => []);
  // ---- 近海の海路の時代絞り（次の作業 17 周目、版 28）: その年に使える州の隣接（陸路 + 使える年に達した近海の海路）。
  // 年の初めに refreshSeaEra が SEA_ERA の区切り（0 年・500 年・1000 年）で作り直す。歴史の計算で州の隣接を辿る所はこれを使う
  // （国家形成の抑止と魔石の「州か隣の州」だけ州の隣接のまま。HISTORY_ENGINE_VERSION の版 28 の注記）
  const nearLinks: ProvinceLink[][] = P.map((p) => p.links.filter((l) => linkOpenAt(l, 0)));
  const allLinks: ProvinceLink[][] = nearLinks.map((ls) => ls);
  const linksOf = (i: number): readonly ProvinceLink[] => allLinks[i];
  let seaEraStage = 0;
  const refreshSeaEra = (year: number) => {
    const st = year >= SEA_ERA.farYear ? 2 : year >= SEA_ERA.midYear ? 1 : 0;
    if (st === seaEraStage) return;
    seaEraStage = st;
    for (let i = 0; i < n; i++) {
      nearLinks[i] = P[i].links.filter((l) => linkOpenAt(l, year));
      allLinks[i] = oceanLinks[i].length ? [...nearLinks[i], ...oceanLinks[i]] : nearLinks[i];
    }
  };
  const addOceanLink = (a: number, b: number, cost: number, route: number) => {
    if (oceanLinks[a].some((l) => l.to === b)) return;
    oceanLinks[a].push({ to: b, cost, barrier: OCEAN_BARRIER, kind: 'sea', ocean: route });
    allLinks[a] = [...nearLinks[a], ...oceanLinks[a]];
  };

  // ---- 統治距離（首都からの移動日数, 自国領と隣接州のみ）
  const heap = new MinHeap();
  const adminDist = new Float64Array(n);
  const distStamp = new Int32Array(n).fill(-1);
  let stamp = 0;
  const computeAdmin = (id: number) => {
    stamp++;
    const cap = capital[id];
    adminDist[cap] = 0;
    distStamp[cap] = stamp;
    heap.push(0, cap);
    const done = new Set<number>();
    while (heap.size > 0) {
      const c = heap.pop();
      if (done.has(c)) continue;
      done.add(c);
      if (owner[c] !== id && c !== cap) continue; // 他国・無主の州へは入れるが、そこから先へは進まない
      for (const l of linksOf(c)) {
        // 外洋の航路は、渡った先が自国の州（植民した州）のときだけ統治の経路に使う（航路の先の無主の州を服属で取り込まない）
        if (l.ocean !== undefined && owner[l.to] !== id) continue;
        const nd = adminDist[c] + l.cost * (1 + 1.5 * l.barrier);
        if (distStamp[l.to] !== stamp || nd < adminDist[l.to]) {
          adminDist[l.to] = nd;
          distStamp[l.to] = stamp;
          heap.push(nd, l.to);
        }
      }
    }
  };
  const distFrom = (id: number) => {
    computeAdmin(id);
    const out = new Map<number, number>();
    for (let i = 0; i < n; i++) if (distStamp[i] === stamp) out.set(i, adminDist[i]);
    return out;
  };

  /** 軍事力: 人口 × 尚武 × 兵站（首都から遠いほど動員できない） */
  const powerOf = (id: number, dist: Map<number, number>, year: number) => {
    let s = 0;
    const reach = reachOf(id, year);
    for (let i = 0; i < n; i++) {
      if (owner[i] !== id) continue;
      const d = dist.get(i) ?? reach * 3;
      // 支配層と言語・信仰が違う州は、徴税も徴兵も思うように進まない
      const loyal = (cultureOf[i] === stateCulture(id) ? 1 : 0.85) * (relOf[i] === stateReligion(id) ? 1 : 0.9);
      s += pop[i] * effectOf(id).levy * (1 + 1.5 * P[i].martial) * Math.exp(-d / (reach * 1.5)) * (famineUntil[i] > year ? 0.7 : 1) * loyal * integ[i];
    }
    // 富は傭兵・艦隊・兵站を買う。軍事に配った魔石は魔術兵・魔道具の武具として戦力を上げる（使えば減る）
    // 征服の勢い: 連勝した軍は経験と自信を持ち、戦利品で兵を雇い、周辺の諸勢力が加わる
    // 魔族の魔法（体内エネルギー）も兵の力になる。魔石を使わないので、戦時の消費や備蓄とは無関係
    return s * (1 + 0.35 * Math.min(4, wealthOf.get(id) ?? 0)) * (1 + MIL_BONUS * milUseOf(id)) * (1 + MIL_BONUS * demonMilOf(id)) * (1 + momentum[id]);
  };

  // ---- 干ばつ: 毎ターン数か所に大規模な干ばつ域（半径 ~1500km）。乾燥地ほど影響が大きい
  const droughtAt = (trng: Rng) => droughtField(P, arid, drawDroughtZones(trng, n));

  const ownedBy = (id: number) => {
    const out: number[] = [];
    for (let i = 0; i < n; i++) if (owner[i] === id) out.push(i);
    return out;
  };
  /** 国内の州の首都の適合度（国の政体の重み・この時点の人口と交易の通行量。citySuitability.ts） */
  const suitOf = (id: number, realm: number[]) => realmSuitability(world, map, polities[id].kind, realm, pop, traffic);

  /** 出来事を記録する。連鎖の段の型（Step）は生成した箇所で決め、表示用の文と型つきの主張に分けて持つ */
  type EventInput = Omit<HistEvent, 'chain' | 'claims' | 'id'> & { chain: readonly Step[] };
  /**
   * 州の移転の記録（ループ 11 の P1-2）: 出来事が州を動かすときは、この関数で前後の国と順番を残す（乱数は使わない）。
   * 同じ国への書き換え（変化なし）は記録しない
   */
  let moveSeq = 0;
  const expansions: NonNullable<History['expansions']> = [];
  const moveTo = (log: ProvinceMove[], i: number, to: number) => {
    if (owner[i] === to) return;
    log.push({ p: i, from: owner[i], to, seq: moveSeq++ });
    owner[i] = to;
    integ[i] = 1;
  };
  /** 力で取った州（戦争の講和・併合・服属）。奪い返した州も同じ。独立・内戦・中央崩壊で自ら立った国の州と、植民・取り込みの州は 1（moveTo・newPolity） */
  const seized = (i: number) => { if (useIntegration) integ[i] = IG.start; };
  /** 統合を 1 ターン進める（ターンの終わり、富の計算の前）。このターンに取った州は次のターンから進む */
  const stepIntegration = (year: number) => {
    const open = new Map<number, number[]>();
    for (let i = 0; i < n; i++) if (owner[i] >= 0 && integ[i] < 1 && conqueredAt[i] !== year) (open.get(owner[i]) ?? open.set(owner[i], []).get(owner[i])!).push(i);
    for (const [o, ps] of open) {
      const dist = distFrom(o), reach = reachOf(o, year), sc = stateCulture(o);
      for (const i of ps) {
        const barrier = nearLinks[i].reduce((m, l) => (owner[l.to] === o ? Math.min(m, l.barrier) : m), 1);
        integ[i] = integrate(integ[i], integrationYears({ sameCulture: cultureOf[i] === sc, barrier, days: dist.get(i) ?? Infinity, reach, traffic: traffic[i] }), HISTORY_STEP);
      }
    }
  };
  /** newPolity が拠点の州を新しい国に移したときの記録（newPolity は州の持ち主を直接書き換える） */
  const logSeat = (log: ProvinceMove[], i: number, from: number) => {
    if (owner[i] !== from) log.push({ p: i, from, to: owner[i], seq: moveSeq++ });
  };
  /** 記録して、出来事の安定 ID を返す（ループ 9 の P0） */
  const record = ({ chain, facts, evidence, ...e }: EventInput): string => {
    const subject = e.subject ?? 'earth';
    const idx = events.length;
    const eventId = `ev:${idx}`;
    const target = eventTarget(e);
    // 計算値に一意の ID・対象・時点を振る（元の Fact は分岐点のカードとも共有するので、写しに書く）
    const ids = new Map<Fact, string>();
    const stamped = new Map<Fact, Fact>();
    let k = 0;
    const stamp = (f: Fact): Fact => {
      const id = `ev:${idx}/f${k++}`;
      ids.set(f, id);
      // 個別の対象がなければ出来事全体の対象を入れ、そのことを残す（主体が曖昧な計算値の一覧に使う）
      // 時点: 観測年（生成側が渡した year）があればそれ、なければ出来事の年。記録した年は別に持つ（ループ 6 の P0-3）
      const s: Fact = f.target
        ? { ...f, id, year: f.year ?? e.year, recordedYear: e.year }
        : { ...f, id, target, targetFromEvent: true, year: f.year ?? e.year, recordedYear: e.year };
      stamped.set(f, s);
      return s;
    };
    const fs = facts?.map(stamp);
    const ev = evidence?.map((m) => ({ ...m, facts: m.facts.map(stamp) }));
    const claims: Claim[] = chain.map((x) => {
      if (typeof x === 'string') return claim('inference', subject, x);
      const { uses, qs, ss, ...c } = x;
      if (!uses) return c;
      const deps = uses.map((f) => ids.get(f)).filter((d): d is string => d !== undefined);
      // 出来事の facts にない計算値への依存は、生成側の誤り（テストで 0 件を確かめる）
      if (deps.length !== uses.length) diag.missingDeps++;
      // 文中の数量を、記録した計算値（ID・対象・時点つき）に結ぶ
      const quantities = qs?.flatMap((t) => { const s = stamped.get(t.fact); return s ? [toClaimQuantity(t, s)] : []; });
      // 差し込み値を、記録した計算値（ID・対象・時点つき）に結ぶ（ループ 11 の P1-1）
      const slots = ss?.flatMap((t) => { const s = stamped.get(t.fact); return s ? [toClaimSlot(t, s)] : []; });
      return { ...c, deps, ...(quantities?.length ? { quantities } : {}), ...(slots?.length ? { slots } : {}) };
    });
    events.push({ id: eventId, ...e, subject, chain: stepTexts(chain), claims, ...(fs ? { facts: fs } : {}), ...(ev ? { evidence: ev } : {}) });
    myRegions.length = 0;
    return eventId;
  };
  /** 宗教の成り立ちの型つきの段（religions[id].chain は表示用の文） */
  const relSteps = new Map<number, Step[]>();
  /** この国の州が、国に属する州全体に占める割合（分岐点の重要度） */
  const ownedShare = (ids: number[]) => {
    let mine = 0, all = 0;
    for (let i = 0; i < n; i++) if (owner[i] >= 0) { all++; if (ids.includes(owner[i])) mine++; }
    return all > 0 ? mine / all : 0;
  };
  // 各国の兵力（前のターン）: 「軍備増強」の判定に使う
  let lastPower = new Map<number, number>();
  let prevPower = new Map<number, number>();

  // ---- 交易網: 大きな都市どうしを結ぶ最短経路（重力モデル）。経路が集中する州が交易の要衝になる
  const trade: TradeEpoch[] = [];
  /** 計算中の歴史（配列は進むにつれて伸びる）。ターンの終わりごとに返す */
  const diag: HistoryDiag = {
    warMotive: 0, warRatio: 0, warStart: 0, warWin: 0, transfers: [], secCheck: 0, secFar: 0, secession: 0, revolt: 0,
    crisisLarge: 0, civilWar: 0, capitalLost: 0, collapse: 0, submit: 0, missingDeps: 0, oceanOneWay: 0,
  };
  /** この国の州のうち、首都から統治の到達範囲を超える州の割合（版図の広げすぎ） */
  const overextOf = (id: number, dist: Map<number, number>, year: number) => {
    const mine = ownedBy(id);
    const rp = reachOf(id, year);
    return mine.length ? mine.filter((i) => (dist.get(i) ?? Infinity) > rp).length / mine.length : 0;
  };
  /** この国の州のうち、CONQUEST_MEMORY 年以内に力で奪った州の割合 */
  const conqShareOf = (id: number, year: number) => {
    const mine = ownedBy(id);
    return mine.length ? mine.filter((i) => conqueredAt[i] > year - CONQUEST_MEMORY).length / mine.length : 0;
  };
  /**
   * 国を地域ごとに割る: seats[0] の地域が元の国に残り、他の席はそれぞれ新しい国（地方政権）になる。
   * 各州は、いちばん近い席の地域に入る。新しい国の id を返す
   */
  const splitPolity = (id: number, seats: number[], year: number, origin: Step[], label: string, r: Rng) => {
    const mine = ownedBy(id);
    const nids: number[] = [];
    const moves: ProvinceMove[] = [];
    for (let k = 1; k < seats.length; k++) {
      const seat = seats[k];
      const ck = chooseKind(seat, id, r);
      const seatFrom = owner[seat];
      const nid = newPolity(seat, year, ck.kind, [...origin, `→ ${regionName(seat)}を拠点に${label}（政体は${kindText(ck.chosen)}）`, ...kindModelNotes(ck.chosen)], id, ck.cands);
      polities[nid].name = modelPolityName(rng.fork(`split-${nid}`), cultureOf[seat] >= 0 ? modelOfCulture(cultureOf[seat]) : stateCulture(id) >= 0 ? modelOfCulture(stateCulture(id)) : fallbackModel(nid));
      momentum[nid] = 0;
      nids.push(nid);
      logSeat(moves, seat, seatFrom);
    }
    for (const i of mine) {
      let bestK = 0, bestD = Infinity;
      for (let k = 0; k < seats.length; k++) {
        const d = kmBetween(i, seats[k]);
        if (d < bestD) { bestD = d; bestK = k; }
      }
      if (bestK > 0) moveTo(moves, i, nids[bestK - 1]);
    }
    capital[id] = seats[0];
    momentum[id] = 0;
    return { nids, moves };
  };
  /**
   * 分立の拠点の点数の倍率（版 24）: 拠点は新しい国の首都（起源の州）になるので、乾燥気候で水源の根拠がない州は
   * 首都の適合度と同じ倍率 ARID_NO_WATER を掛ける（citySuitability.ts。仮置き）。それ以外は 1
   */
  const seatFactor = (i: number) => (aridWithoutWater(world, map, i) ? ARID_NO_WATER : 1);
  /** 地域の拠点を選ぶ: 最初は first、次からは既存の拠点から最も遠い（距離 × 人口の重み × 乾燥・水源なしの倍率）州 */
  const pickSeats = (cands: number[], first: number, m: number) => {
    const seats = [first];
    while (seats.length < m) {
      let best = -1, bestS = -1;
      for (const i of cands) {
        if (seats.includes(i)) continue;
        const d = Math.min(...seats.map((sx) => kmBetween(i, sx)));
        const sc = d * Math.sqrt(Math.max(1, pop[i])) * seatFactor(i);
        if (sc > bestS) { bestS = sc; best = i; }
      }
      if (best < 0) break;
      seats.push(best);
    }
    return seats;
  };
  const history: History = { world, engineVersion: HISTORY_ENGINE_VERSION, historySeed, map, polities, snapshots, events, expansions, agricultureYear: agri, trade, cultures, religions, diag, oceanRoutes, landGroup, independentCradles, drifts, faithOrigins, farmingOrigins, eruptions, epidemics };
  // 陸の人の移動（次の作業 22 周目）: 計算するときだけ項目を付ける（計算しない歴史の形は 21 周目と同じ）。
  // 版 29（22 周目追補）から既定で計算する。明示的に false のときだけ計算しない
  const useMigration = options.migration !== false;
  const migrations: MigrationRecord[] = [];
  const migrationTurns: MigrationTurn[] = [];
  if (useMigration) { history.migration = true; history.migrations = migrations; history.migrationTurns = migrationTurns; }
  const targetYr = new Float64Array(n);
  let migStatic: { city: Float64Array; closed: Uint8Array; threat: number[]; basin: number[] } | undefined;
  let traffic = new Float32Array(n);
  const provWealth = new Float32Array(n);
  const tradeHeap = new MinHeap();
  const tDist = new Float64Array(n);
  const tPrev = new Int32Array(n);
  const tSea = new Uint8Array(n);
  /** 交易の経路で、その州へ入った外洋の航路の番号（-1 = 陸・近海） */
  const tOcean = new Int32Array(n).fill(-1);
  /** 航路の番号 → このターンの交易網での交易量（区間の交易量と同じ尺度） */
  const routeFlow = new Map<number, number>();
  const computeTrade = (year: number) => {
    const farming = (i: number) => !Number.isNaN(agri[i]) && agri[i] <= year;
    const cities = Array.from({ length: n }, (_, i) => i)
      .filter((i) => farming(i) || P[i].nomadic)
      .sort((a, b) => pop[b] - pop[a])
      .slice(0, TRADE_CITIES)
      .filter((i) => pop[i] > STATE_POP * 0.5);
    const raw = new Float64Array(n);
    const edgeFlow = new Map<number, { a: number; b: number; f: number; sea: boolean; ocean?: number }>();
    const isCity = new Map(cities.map((c, k) => [c, k]));
    routeFlow.clear();
    for (const s of cities) {
      tDist.fill(Infinity);
      tPrev.fill(-1);
      tOcean.fill(-1);
      tDist[s] = 0;
      tradeHeap.push(0, s);
      const done = new Uint8Array(n);
      while (tradeHeap.size > 0) {
        const c = tradeHeap.pop();
        if (done[c]) continue;
        done[c] = 1;
        if (tDist[c] > TRADE_MAX_DAYS) continue;
        for (const l of linksOf(c)) {
          // 海運は陸運より桁違いに安い（帆船 1 隻 = 荷車数百台）。陸は障壁ほど高くつく。外洋の航路は帆走の日数（往路・復路で違う）
          const cost = l.kind === 'sea' ? l.cost * 0.5 : l.cost * (1 + 2 * l.barrier);
          const nd = tDist[c] + cost;
          if (nd < tDist[l.to]) {
            tDist[l.to] = nd;
            tPrev[l.to] = c;
            tSea[l.to] = l.kind === 'sea' ? 1 : 0;
            tOcean[l.to] = l.ocean ?? -1;
            tradeHeap.push(nd, l.to);
          }
        }
      }
      const ks = isCity.get(s)!;
      for (const t of cities) {
        if (isCity.get(t)! <= ks || !Number.isFinite(tDist[t]) || tDist[t] > TRADE_MAX_DAYS) continue;
        // 補完性: 産物（資源・気候帯）が違うほど交易の価値が高い
        const ra = new Set(P[s].resources), rb = new Set(P[t].resources);
        let diff = 0;
        for (const r of ra) if (!rb.has(r)) diff++;
        for (const r of rb) if (!ra.has(r)) diff++;
        const compl = 1 + 0.15 * diff + (Math.abs(temp[s] - temp[t]) > 8 ? 0.6 : 0);
        // 重力モデル: 人口の積 × 補完性 ÷ 距離（輸送費）
        const flow = ((pop[s] / 1e6) * (pop[t] / 1e6) * compl) / (1 + tDist[t] / 40) ** 1.5;
        for (let c = t; c !== s && c >= 0; c = tPrev[c]) {
          raw[c] += flow;
          const pr = tPrev[c];
          if (pr < 0) break;
          const key = Math.min(c, pr) * n + Math.max(c, pr);
          const e = edgeFlow.get(key) ?? { a: pr, b: c, f: 0, sea: tSea[c] === 1, ...(tOcean[c] >= 0 ? { ocean: tOcean[c] } : {}) };
          e.f += flow;
          edgeFlow.set(key, e);
          if (tOcean[c] >= 0) routeFlow.set(tOcean[c], (routeFlow.get(tOcean[c]) ?? 0) + flow);
        }
        raw[s] += flow;
      }
    }
    let max = 0;
    for (let i = 0; i < n; i++) max = Math.max(max, raw[i]);
    traffic = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      traffic[i] = max > 0 ? Math.sqrt(raw[i] / max) : 0;
      // 通行税・関税: 港と河口は積み替えの拠点になるので取り分が大きい
      provWealth[i] = traffic[i] * (P[i].coastal || P[i].riverMouth ? 1.3 : 1);
    }
    let fmax = 0;
    for (const e of edgeFlow.values()) fmax = Math.max(fmax, e.f);
    // 外洋の航路の交易量（世界最大の区間 = 1、平方根で圧縮。区間の交易量と同じ尺度）
    for (const [r, f] of routeFlow) routeFlow.set(r, fmax > 0 ? Math.sqrt(f / fmax) : 0);
    const edges: TradeEdge[] = [...edgeFlow.values()]
      .map((e) => ({ a: e.a, b: e.b, sea: e.sea, ...(e.ocean !== undefined ? { ocean: e.ocean } : {}), flow: fmax > 0 ? Math.sqrt(e.f / fmax) : 0 }))
      .filter((e) => e.flow > 0.07)
      .sort((x, y) => y.flow - x.flow)
      .slice(0, 500);
    // 塩の収支（その時の人口で、交易路を通って余剰のある州から足りない州へ）
    const settled = Float64Array.from(pop, (v, i) => (farming(i) || P[i].nomadic ? v : 0));
    // 版 28: 塩もその年に使える近海の海路だけを通る（外洋の航路は今までどおり使わない）
    salt = balanceSalt(P, saltCap, settled, saltTrade, (i) => nearLinks[i]);
    trade.push({ year, traffic: traffic.slice(), edges, salt });
  };
  // ---- 外洋の航路の探索・交易・植民（次の作業 12 周目、版 26）: NAV.every 年ごと（交易網の更新の後）。乱数は使わない
  /** 州 → 州に接する帆走できる海のセル（海岸の外側） */
  const coastSea = P.map((p) => coastSeaCells(world, p));
  const coastIdx = coastIndex(coastSea);
  /**
   * 港の州 → 港の海岸セルごとの往路・復路の日数の場（世界だけで決まるので一度だけ計算する。版 27）。
   * 往復の成立は roundTripAt で、同じ出発の海岸セル・同じ到着の海岸セルの組についてだけ判定する
   */
  const fieldCache = new Map<number, PortFields>();
  const fieldsOf = (port: number) => {
    let f = fieldCache.get(port);
    if (!f) {
      f = portFields(world, coastSea[port], coastIdx, NAV.rangeDays);
      fieldCache.set(port, f);
    }
    return f;
  };
  /** 接触したまとまりの組（向きによらない） */
  const contacted = new Set<string>();
  const pairKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);
  /** 国の港（海に面し、河口があるか交易量が港の基準を超える州。商業共和国の港と同じ定義）と沿岸の州の人口 */
  const seafaring = (id: number) => {
    let coastalPop = 0, home = -1;
    for (let i = 0; i < n; i++) {
      if (owner[i] !== id || !P[i].coastal) continue;
      coastalPop += pop[i];
      const port = (P[i].riverMouth || traffic[i] > PORT_TRADE) && coastSea[i].length > 0;
      if (port && (home < 0 || pop[i] > pop[home])) home = i;
    }
    return { coastalPop, home };
  };
  /** まとまりの国（このまとまりに州を持つ生きている国）と人口 */
  const groupStatus = (grp: number) => {
    const ids = new Set<number>();
    let people = 0, provs = 0;
    for (let i = 0; i < n; i++) {
      if (landGroup[i] !== grp) continue;
      provs++;
      people += pop[i];
      if (owner[i] >= 0 && polities[owner[i]].fell === null) ids.add(owner[i]);
    }
    return { states: ids.size, people, provs };
  };
  // ---- 漂着（次の作業 17 周目、版 28）: まとまりの組ごとに 1 度だけ。航路・交易・植民・人口・民族は動かさない（記録の一覧 drifts は oceanRoutes の隣で宣言）
  const drifted = new Set<string>();
  // ---- 初接触の人口減少（次の作業 17 周目、版 28）: まとまり → 最初の外洋の航路の番号 / 既に受けた接触の強さ
  const firstRoute = new Map<number, number>();
  const shockGot = new Map<number, number>();
  const groupPeople = (grp: number) => { let s = 0; for (let i = 0; i < n; i++) if (landGroup[i] === grp) s += pop[i]; return s; };
  /** まとまりで最初に農耕が始まった年（year 以前。なければ 0 年 = 歴史の始まりから隔絶していたとする） */
  const groupAgriStart = (grp: number, year: number) => {
    let y = Infinity;
    for (let i = 0; i < n; i++) if (landGroup[i] === grp && !Number.isNaN(agri[i]) && agri[i] <= year && agri[i] < y) y = agri[i];
    return Number.isFinite(y) ? y : 0;
  };
  const STAGE_LABEL: Record<ContactStage, string> = { discover: '発見', trade: '交易の流れ', colony: '植民' };
  /**
   * 初接触の人口減少: 航路 r の段 stage で、r がまとまりにとって最初の外洋の航路なら、到着の側（代表の州 toRep）・出発の側（港の州）の順に判定する。
   * 側の比べ方（前の航路の数・人口）は、どちらの側の人口も減らす前の値で決める。乱数は引かない
   */
  const contactShock = (year: number, r: OceanRoute, stage: ContactStage, toRep: number, actor: number) => {
    const S = CONTACT_SHOCK.strength[stage];
    const routesBefore = (g: number) => oceanRoutes.filter((x) => x.id < r.id && (x.fromGroup === g || x.toGroup === g)).length;
    const cntTo = routesBefore(r.toGroup), cntFrom = routesBefore(r.fromGroup);
    const popTo = groupPeople(r.toGroup), popFrom = groupPeople(r.fromGroup);
    const sides = [
      { side: 'to' as const, grp: r.toGroup, rep: toRep, mine: cntTo, theirs: cntFrom, pm: popTo, po: popFrom },
      { side: 'from' as const, grp: r.fromGroup, rep: r.from, mine: cntFrom, theirs: cntTo, pm: popFrom, po: popTo },
    ];
    for (const s of sides) {
      if (firstRoute.get(s.grp) !== r.id) continue;
      const got = shockGot.get(s.grp) ?? 0;
      const inc = S - got;
      if (!(inc > 1e-9)) continue;
      const start = groupAgriStart(s.grp, r.year);
      const isoYears = Math.max(0, r.year - start);
      const iso = contactIsolation(isoYears);
      const more = s.mine > s.theirs || (s.mine === s.theirs && (s.pm > s.po || (s.pm === s.po && s.side === 'from')));
      const mult = more ? CONTACT_SHOCK.otherSide : 1;
      const rate = CONTACT_SHOCK.max * iso * inc * mult;
      if (!(rate > 0)) continue;
      let before = 0, after = 0, provs = 0;
      for (let i = 0; i < n; i++) {
        if (landGroup[i] !== s.grp) continue;
        provs++;
        before += pop[i];
        pop[i] *= 1 - rate;
        after += pop[i];
      }
      shockGot.set(s.grp, S);
      (r.contacts ??= []).push({ year, stage, group: s.grp, province: s.rep, side: s.side, isolationYears: isoYears, isolation: iso, strength: S, received: got, increment: inc, sideMult: mult, rate, before, after });
      const T = provinceRef(s.rep);
      const on = (f: Fact, extra: Partial<Pick<Fact, 'formula' | 'threshold'>> = {}) => withMeta(f, { target: T, ...extra });
      const fFirst = on(fact('このまとまりにとって最初の外洋の航路', 1, '= 1', true));
      const fProvs = on(fact('まとまりの州数', provs, undefined, undefined, '州'));
      const fStart = on(fact('まとまりで最初に農耕が始まった年（なければ 0 年）', start, undefined, undefined, '年'));
      const fIsoY = on(fact('隔絶年数（航路の発見の年 − まとまりで最初に農耕が始まった年）', isoYears, undefined, undefined, '年'));
      const fIso = on(fact('隔絶の度合い', iso), { formula: `smoothstep(${CONTACT_SHOCK.isoFrom}, ${CONTACT_SHOCK.isoFull}, 隔絶年数)` });
      const fStr = on(fact(`接触の強さ（${STAGE_LABEL[stage]}の段）`, S));
      const fGot = on(fact('このまとまりが既に受けた接触の強さ', got));
      const fInc = on(fact('接触の強さの増分', inc, '> 0', true), { threshold: 0 });
      const fMine = on(fact('この航路より前の外洋の航路の数（このまとまり）', s.mine, undefined, undefined, '本'));
      const fTheirs = on(fact('この航路より前の外洋の航路の数（相手のまとまり）', s.theirs, undefined, undefined, '本'));
      const fPm = on(fact('このまとまりの人口（減少の判定の前）', s.pm, undefined, undefined, '人'));
      const fPo = on(fact('相手のまとまりの人口（減少の判定の前）', s.po, undefined, undefined, '人'));
      const fMore = on(fact('このまとまりが接触の多い側', more ? 1 : 0, more ? '= 1' : '= 0', true));
      const fMult = on(fact('側の倍率', mult));
      const fRate = on(fact('人口の減少率', rate, '> 0', true), { threshold: 0, formula: `${CONTACT_SHOCK.max} × 隔絶の度合い × 接触の強さの増分 × 側の倍率` });
      const fBefore = on(fact('まとまりの人口（減少の前）', before, undefined, undefined, '人'));
      const fAfter = on(fact('まとまりの人口（減少の後）', after, undefined, undefined, '人'));
      const owners = [...new Set([actor, owner[s.rep]].filter((o) => o >= 0))];
      record({
        year, kind: 'voyage', voyage: { stage: 'contact', route: r.id, from: r.from, to: s.rep },
        title: `${regionName(s.rep)}を含むまとまりの人口が外洋の初接触の後に減る`, polities: owners, province: s.rep,
        chain: [
          cE(qt`${regionName(s.rep)}を含むまとまり（${q(fProvs, 'int')} 州）にとって最初の外洋の航路`, fFirst),
          cE(qt`→ 隔絶年数 ${q(fIsoY, 'int')} 年（まとまりで最初に農耕が始まった ${q(fStart, 'int')} 年から航路の発見まで）、隔絶の度合い ${q(fIso, 'fixed', 2)}`),
          cE(qt`→ 接触の強さ ${q(fStr, 'fixed', 1)}（既に受けた強さ ${q(fGot, 'fixed', 1)} を差し引いた増分 ${q(fInc, 'fixed', 1)}）`),
          cE(qt`→ この航路より前の外洋の航路はこのまとまり ${q(fMine, 'int')} 本・相手のまとまり ${q(fTheirs, 'int')} 本、人口はこのまとまり ${q(fPm, 'pop')}・相手 ${q(fPo, 'pop')}（側の倍率 ${q(fMult, 'fixed', 1)}）`, fMore),
          cE(qt`→ 人口の減少率 ${q(fRate, 'pct', 1)}: まとまりの人口 ${q(fBefore, 'pop')} → ${q(fAfter, 'pop')}`),
          mE(`→ モデルの規則: まとまりにとって最初の外洋の航路の段（発見 ${CONTACT_SHOCK.strength.discover}・交易の流れ ${CONTACT_SHOCK.strength.trade}・植民 ${CONTACT_SHOCK.strength.colony}）ごとに一度だけ、減少率 = ${CONTACT_SHOCK.max} × 隔絶の度合い（隔絶年数 ${CONTACT_SHOCK.isoFrom}〜${CONTACT_SHOCK.isoFull} 年で 0 → 1）× 接触の強さの増分（段の強さ − 既に受けた強さ）× 側の倍率（接触の多い側は ${CONTACT_SHOCK.otherSide}。前の外洋の航路の数、同じなら人口の多い側）を、まとまりの全州の人口に掛ける。以後は人口の式（収容力 × 農法の水準へ寄せる）で戻る（係数は仮置き）`),
          mE('→ モデルの仮定: 長く隔絶していた人々が初めて接触した後の人口の一度の減少（地球では大航海時代の新大陸で、持ち込まれた病気の流行で人口が大きく減ったことに当たる）。病気の種類・症状・広がり方は計算していない'),
        ],
        facts: [fFirst, fProvs, fStart, fIsoY, fIso, fStr, fGot, fInc, fMine, fTheirs, fPm, fPo, fMore, fMult, fRate, fBefore, fAfter],
      });
    }
  };
  const voyageStep = (year: number) => {
    // 1. 交易: 記録した航路に交易網の流れが初めて出た
    for (const r of oceanRoutes) {
      if (r.tradeYear !== null) continue;
      const flow = routeFlow.get(r.id) ?? 0;
      if (flow <= 0) continue;
      r.tradeYear = year;
      const fFlow = withMeta(fact('外洋の航路の交易量（交易網の区間の交易量。世界最大の区間との比）', flow, '> 0', true), { target: provinceRef(r.to), threshold: 0 });
      const fTrFrom = withMeta(fact('港の州の交易の通行量（世界最大 = 1）', traffic[r.from]), { target: provinceRef(r.from) });
      const fTrTo = withMeta(fact('到着の州の交易の通行量（世界最大 = 1）', traffic[r.to]), { target: provinceRef(r.to) });
      const owners = [...new Set([owner[r.from], owner[r.to]].filter((o) => o >= 0))];
      record({
        year, kind: 'voyage', voyage: { stage: 'trade', route: r.id, from: r.from, to: r.to },
        title: `${regionName(r.from)}と${regionName(r.to)}を結ぶ外洋の航路に交易の流れ`, polities: owners, province: r.to,
        chain: [
          cE(qt`${regionName(r.from)}と${regionName(r.to)}を結ぶ外洋の航路の交易量 ${q(fFlow, 'fixed', 3)}（交易網の区間の交易量。世界最大の区間との比）`, fTrFrom),
          cE(qt`→ 港の州の交易の通行量 ${q(fTrFrom, 'fixed', 2)}、到着の州は ${q(fTrTo, 'fixed', 2)}`),
          mE(`→ モデルの規則: 交易網（重力モデル）は ${NAV.every} 年ごとに大都市どうしの最短経路を引き直し、外洋の航路は帆走の日数を海運の費用として使う（運ぶ物の種類は計算していない。病気は、まとまりにとって最初の外洋の航路の段ごとの人口の一度の減少としてだけ計算し、病気の種類・広がり方は計算していない）`),
        ],
        facts: [fFlow, fTrFrom, fTrTo],
      });
      contactShock(year, r, 'trade', r.to, owner[r.from]);
    }
    // 2. 発見: 外洋航海の能力のある国が、港から往復とも航続日数以内で着ける、つながっていないまとまりの州
    for (const pol of polities) {
      const id = pol.id;
      if (pol.fell !== null) continue;
      const { coastalPop, home } = seafaring(id);
      const nav = navigation(year, coastalPop, home >= 0);
      if (!nav.capable || home < 0) continue;
      const f = fieldsOf(home);
      let best = -1, bestTrip: RoundTrip | null = null;
      /** 漂着の候補（版 28）: まとまり → 往路の日数が最小の一方通行の州と組 / 往復が成り立つ州のあるまとまり */
      const driftCand = new Map<number, { t: number; ow: OneWay }>();
      const roundGroups = new Set<number>();
      for (let t = 0; t < n; t++) {
        if (!P[t].coastal || landGroup[t] === landGroup[home] || P[t].capacity <= 0 || contacted.has(pairKey(landGroup[home], landGroup[t]))) continue;
        // 往路・復路は同じ組（港の海岸セル s → 到着の海岸セル c → s）でだけ照合する（版 27）
        const { trip, outReach } = roundTripAt(f, coastSea[t], nav.range);
        if (!trip) {
          if (outReach) {
            diag.oceanOneWay = (diag.oceanOneWay ?? 0) + 1;
            if (!drifted.has(pairKey(landGroup[home], landGroup[t]))) {
              const ow = oneWayAt(f, coastSea[t], nav.range);
              const cur = driftCand.get(landGroup[t]);
              if (ow && (!cur || ow.out.days < cur.ow.out.days)) driftCand.set(landGroup[t], { t, ow });
            }
          }
          continue;
        }
        roundGroups.add(landGroup[t]);
        if (!bestTrip || trip.out.days + trip.back.days < bestTrip.out.days + bestTrip.back.days) { best = t; bestTrip = trip; }
      }
      // 漂着（版 28）: 港から往復の成り立つ州が 1 つもないまとまりのうち、往路だけなら着ける州（往路の日数が最小の州）を、まとまりの組ごとに 1 度だけ記録する。
      // 航路（oceanLinks・oceanRoutes）・接触の記録（contacted）・交易・植民・人口・民族は動かさない（流れ着いた人の数や行方は計算していない）
      for (const [grp, { t, ow }] of [...driftCand].sort((x, y) => x[0] - y[0])) {
        if (roundGroups.has(grp)) continue;
        const key = pairKey(landGroup[home], grp);
        drifted.add(key);
        const did = drifts.length;
        drifts.push({ id: did, year, polity: id, from: home, to: t, fromGroup: landGroup[home], toGroup: grp, fromSea: ow.fromSea, toSea: ow.toSea, outDays: ow.out.days, backDays: ow.back ? ow.back.days : null, range: nav.range });
        const pn = polities[id].name;
        // 題の州の呼び名を先に作る（呼び名の積み残しを次の出来事の段に持ち越さない。最初の段の同じ州の呼び名と一緒に結ばれる）
        const titleD = `${pn}の船が${regionName(t)}に流れ着く（帰りの航路は成り立たない）`;
        const fPortD = withMeta(fact('港（海に面し、河口があるか交易量が港の基準を超える州で、人口が最大）', 1, '= 1', true), { target: provinceRef(home) });
        const fRangeD = withMeta(fact('外洋の航続日数', nav.range, undefined, undefined, '日'), { target: polityRef(id), formula: `${NAV.rangeDays} × 時代の進み × min(1, 沿岸の州の人口 / ${NAV.coastalPopFull})` });
        const fOutD = withMeta(fact('往路の日数（帆走。海流と卓越風を含む）', ow.out.days, `≤ ${nav.range}`, true, '日'), { target: provinceRef(t), threshold: nav.range });
        const fRoundD = withMeta(fact('往路・復路とも航続日数以内の海岸の組（港 → 流れ着いた州のまとまり）', 0, '= 0', true), { target: provinceRef(t) });
        const fSameD = withMeta(fact('港の州と同じまとまり（陸路・近海の海路でつながる）', 0, '= 0', true), { target: provinceRef(t) });
        const facts: Fact[] = [fPortD, fRangeD, fOutD, fRoundD, fSameD];
        const chain: Step[] = [
          cE(qt`${pn}の港${regionName(home)}から${regionName(t)}まで往路 ${q(fOutD, 'fixed', 1)} 日（${pn}の外洋の航続日数 ${q(fRangeD, 'fixed', 1)} 日以内）`, fPortD, fSameD),
        ];
        if (ow.back) {
          const fBackD = withMeta(fact('同じ海岸の組の復路の日数（帆走。海流と卓越風を含む）', ow.back.days, `> ${nav.range}`, true, '日'), { target: provinceRef(t), threshold: nav.range });
          facts.push(fBackD);
          chain.push(cE(qt`→ 同じ海岸の組の復路は ${q(fBackD, 'fixed', 1)} 日で、航続日数 ${q(fBackD, 'fixed', 1, { role: 'threshold' })} 日を超える`));
        } else {
          const fCapD = withMeta(fact('帆走の航路の計算の上限の日数', NAV.rangeDays, undefined, undefined, '日'), { target: provinceRef(t) });
          const fNoBackD = withMeta(fact('同じ海岸の組の復路が計算の上限の日数以内に届く', 0, '= 0', true), { target: provinceRef(home) });
          facts.push(fCapD, fNoBackD);
          chain.push(cE(qt`→ 同じ海岸の組の復路は、計算の上限 ${q(fCapD, 'int')} 日以内では${regionName(home)}に届かない`, fNoBackD));
        }
        chain.push(
          cE(qt`→ ${regionName(t)}のまとまりへは、港から往路・復路とも航続日数以内の海岸の組がない`, fRoundD),
          mE(`→ モデルの規則: 往路は航続日数以内でも、どの海岸の組でも往復が成り立たない先は航路として記録せず、まとまりの組ごとに 1 度だけ漂着として記録する（往路の日数が最小の州と組。往復の成り立つ州があるまとまりは漂着にしない）。漂着は交易網・農耕の伝播・植民・統治の経路に使わず、人口・民族も動かさない（流れ着いた人の数や行方は計算していない。係数は仮置き）`),
        );
        record({
          year, kind: 'voyage', voyage: { stage: 'drift', route: -1, from: home, to: t, drift: did },
          title: titleD, polities: owner[t] >= 0 && owner[t] !== id ? [id, owner[t]] : [id], province: t,
          chain, facts,
        });
      }
      if (best < 0 || !bestTrip) continue;
      const t = best;
      const bestOut = bestTrip.out, bestBack = bestTrip.back;
      const rid = oceanRoutes.length;
      const route: OceanRoute = {
        id: rid, year, polity: id, from: home, to: t, fromGroup: landGroup[home], toGroup: landGroup[t],
        outDays: bestOut.days, backDays: bestBack.days, outKm: bestOut.km, backKm: bestBack.km, fromSea: bestTrip.fromSea, toSea: bestTrip.toSea,
        range: nav.range, tradeYear: null, colonies: [],
      };
      oceanRoutes.push(route);
      contacted.add(pairKey(landGroup[home], landGroup[t]));
      addOceanLink(home, t, bestOut.days, rid);
      addOceanLink(t, home, bestBack.days, rid);
      const gs = groupStatus(landGroup[t]);
      const fCoast = withMeta(fact('沿岸の州の人口の合計', coastalPop, `≥ ${NAV.coastalPopMin}`, true, '人'), { target: polityRef(id), threshold: NAV.coastalPopMin });
      const fPort = withMeta(fact('港（海に面し、河口があるか交易量が港の基準を超える州で、人口が最大）', 1, '= 1', true), { target: provinceRef(home) });
      const fEra = withMeta(fact('外洋航海の時代の進み（年だけで決まる 0〜1）', nav.era), { target: polityRef(id) });
      const fRange = withMeta(fact('外洋の航続日数', nav.range, undefined, undefined, '日'), { target: polityRef(id), formula: `${NAV.rangeDays} × 時代の進み × min(1, 沿岸の州の人口 / ${NAV.coastalPopFull})` });
      const fOut = withMeta(fact('往路の日数（帆走。海流と卓越風を含む）', bestOut.days, `≤ ${nav.range}`, true, '日'), { target: provinceRef(t), threshold: nav.range });
      const fBack = withMeta(fact('復路の日数（帆走。海流と卓越風を含む）', bestBack.days, `≤ ${nav.range}`, true, '日'), { target: provinceRef(t), threshold: nav.range });
      const fKm = withMeta(fact('往路の経路の距離', bestOut.km, undefined, undefined, 'km'), { target: provinceRef(t) });
      const fBase = withMeta(fact('往路の経路を海流と風なしで帆走した日数', bestOut.km / SAIL.shipKmPerDay, undefined, undefined, '日'), { target: provinceRef(t) });
      const fGroup = withMeta(fact('到着の州のまとまり（陸路・近海の海路でつながる州）の州数', gs.provs, undefined, undefined, '州'), { target: provinceRef(t) });
      const fStates = withMeta(fact('到着の州のまとまりの国の数', gs.states, undefined, undefined, 'か国'), { target: provinceRef(t) });
      const fPeople = withMeta(fact('到着の州のまとまりの人口', gs.people, undefined, undefined, '人'), { target: provinceRef(t) });
      const fSame = withMeta(fact('港の州と同じまとまり（陸路・近海の海路でつながる）', 0, '= 0', true), { target: provinceRef(t) });
      const pn = polities[id].name;
      record({
        year, kind: 'voyage', voyage: { stage: 'discover', route: rid, from: home, to: t },
        title: `${pn}の船団が${regionName(t)}に到達`, polities: owner[t] >= 0 && owner[t] !== id ? [id, owner[t]] : [id], province: t,
        chain: [
          cE(qt`${pn}の沿岸の州の人口 ${q(fCoast, 'pop')}（外洋航海の基準 ${q(fCoast, 'pop', 0, { role: 'threshold' })} 以上）。港は${regionName(home)}`, fPort),
          cE(qt`→ ${pn}の外洋の航続日数 ${q(fRange, 'fixed', 1)} 日（外洋航海の時代の進み ${q(fEra, 'fixed', 2)}）`),
          mE(`→ モデルの規則: 外洋の航続日数 = ${NAV.rangeDays} 日 × 時代の進み（${NAV.eraStart} 年から ${NAV.eraFull} 年にかけて 0 → 1）× min(1, 沿岸の州の人口 / ${NAV.coastalPopFull.toLocaleString('en-US')} 人)。港と沿岸の州の人口 ${NAV.coastalPopMin.toLocaleString('en-US')} 人以上が要る（仮置き）`),
          cE(qt`→ ${regionName(t)}まで往路 ${q(fOut, 'fixed', 1)} 日・復路 ${q(fBack, 'fixed', 1)} 日（どちらも航続日数 ${q(fOut, 'fixed', 1, { role: 'threshold' })} 日以内）`, fBack),
          cE(qt`→ 往路の経路の距離は約 ${q(fKm, 'int', -2)} km（海流と風がなければ ${q(fBase, 'fixed', 1)} 日）`),
          mE(`→ モデルの規則: 区間の日数 = 距離 ÷（帆走の速さ ${SAIL.shipKmPerDay} km/日 ×（1 + ${SAIL.windGain} × 卓越風の追い成分）＋ 表層海流の追い成分 × ${SAIL.currentMs} m/s）。港の海岸の同じ地点から出て到着の州の海岸の同じ地点との間を往復する組で、往路・復路とも航続日数以内の先だけを航路として記録する。復路が成り立たない先や往路と復路が別の海岸の組でしか成り立たない先は航路にせず、まとまりの組ごとに 1 度だけ漂着として別に記録する（係数は仮置き）`),
          cE(qt`${regionName(t)}は、港と陸路・近海の海路でつながらない州のまとまり（${q(fGroup, 'int')} 州・国 ${q(fStates, 'int')} か国・人口 ${q(fPeople, 'pop')}）にある`, fSame),
          mE('→ モデルの規則: 以後、この航路を交易網と農耕の伝播に使い、植民した州の統治の経路にも使う（戦争の攻め先・服属には使わない。病気は、まとまりにとって最初の外洋の航路の段ごとの人口の一度の減少としてだけ計算し、病気の種類・広がり方は計算していない）'),
        ],
        facts: [fCoast, fPort, fEra, fRange, fOut, fBack, fKm, fBase, fGroup, fStates, fPeople, fSame],
      });
      // 初接触の人口減少（版 28）: このまとまりにとって最初の外洋の航路なら、発見の段の分
      if (!firstRoute.has(route.toGroup)) firstRoute.set(route.toGroup, rid);
      if (!firstRoute.has(route.fromGroup)) firstRoute.set(route.fromGroup, rid);
      contactShock(year, route, 'discover', t, id);
    }
    // 3. 植民: 航路の港の国が、航路の先のまとまりの無主の州に植民する
    for (const r of oceanRoutes) {
      if (year - r.year < COLONY.delay) continue;
      const last = r.colonies.length ? r.colonies[r.colonies.length - 1].year : -Infinity;
      if (year - last < COLONY.every) continue;
      const col = owner[r.from];
      if (col < 0 || polities[col].fell !== null) continue;
      const { coastalPop, home } = seafaring(col);
      const nav = navigation(year, coastalPop, home >= 0);
      if (!nav.capable) continue;
      const gs = groupStatus(r.toGroup);
      // 国のあるまとまりでは、航路に交易の流れが出た後だけ
      if (gs.states > 0 && r.tradeYear === null) continue;
      const f = fieldsOf(r.from);
      const foodMin = STATE_POP * COLONY.foodShare;
      let best = -1, bestTrip: RoundTrip | null = null;
      for (let t = 0; t < n; t++) {
        if (landGroup[t] !== r.toGroup || !P[t].coastal || owner[t] >= 0) continue;
        if (P[t].capacity * farmFracAt(year) < foodMin) continue;
        // 往路・復路は同じ組（港の海岸セル s → 植民先の海岸セル c → s）でだけ照合する（版 27）
        const { trip } = roundTripAt(f, coastSea[t], nav.range);
        if (!trip) continue;
        if (best < 0 || P[t].capacity > P[best].capacity) { best = t; bestTrip = trip; }
      }
      if (best < 0 || !bestTrip) continue;
      const t = best;
      const bestOut = bestTrip.out, bestBack = bestTrip.back;
      const moves: ProvinceMove[] = [];
      moveTo(moves, t, col);
      const broughtFarming = Number.isNaN(agri[t]) || agri[t] > year;
      if (broughtFarming) agri[t] = year;
      const newCul = cultureOf[t] < 0 && cultureOf[r.from] >= 0;
      if (newCul) cultureOf[t] = cultureOf[r.from];
      if (broughtFarming) farmingOrigins.push({ year, province: t, kind: 'colony', from: r.from, culture: cultureOf[t], route: r.id });
      addOceanLink(r.from, t, bestOut.days, r.id);
      addOceanLink(t, r.from, bestBack.days, r.id);
      r.colonies.push({ year, province: t, polity: col, fromSea: bestTrip.fromSea, toSea: bestTrip.toSea, outDays: bestOut.days, backDays: bestBack.days });
      const pn = polities[col].name;
      const fPort = withMeta(fact('航路の港の州を持つ', 1, '= 1', true), { target: polityRef(col) });
      const fFrom = withMeta(fact('航路の港', 1, '= 1', true), { target: provinceRef(r.from) });
      const fRange = withMeta(fact('外洋の航続日数', nav.range, undefined, undefined, '日'), { target: polityRef(col) });
      const fOut = withMeta(fact('往路の日数（帆走。海流と卓越風を含む）', bestOut.days, `≤ ${nav.range}`, true, '日'), { target: provinceRef(t), threshold: nav.range });
      const fBack = withMeta(fact('復路の日数（帆走。海流と卓越風を含む）', bestBack.days, `≤ ${nav.range}`, true, '日'), { target: provinceRef(t), threshold: nav.range });
      const fFood = withMeta(fact('収容力 × その年の農法の水準', P[t].capacity * farmFracAt(year), `≥ ${foodMin}`, true, '人'), { target: provinceRef(t), threshold: foodMin });
      const fUnowned = withMeta(fact('無主の州', 1, '= 1', true), { target: provinceRef(t) });
      const fYears = withMeta(fact('航路の発見からの年数', year - r.year, `≥ ${COLONY.delay}`, true, '年'), { target: provinceRef(t), threshold: COLONY.delay });
      const fStates = withMeta(fact('植民先の州のまとまりの国の数', gs.states, undefined, undefined, 'か国'), { target: provinceRef(t) });
      const facts: Fact[] = [fPort, fFrom, fRange, fOut, fBack, fFood, fUnowned, fYears, fStates];
      const chain: Step[] = [
        cE(qt`${pn}の港${regionName(r.from)}から${regionName(t)}まで往路 ${q(fOut, 'fixed', 1)} 日・復路 ${q(fBack, 'fixed', 1)} 日（どちらも${pn}の外洋の航続日数 ${q(fRange, 'fixed', 1)} 日以内）`, fPort, fFrom, fBack),
        cE(qt`${regionName(t)}は無主の州で、収容力 × 農法の水準は ${q(fFood, 'pop')}（植民の基準 ${q(fFood, 'pop', 0, { role: 'threshold' })} 以上）`, fUnowned),
        cE(qt`→ 航路の発見から ${q(fYears, 'int')} 年（植民の基準 ${q(fYears, 'int', 0, { role: 'threshold' })} 年以上）`),
      ];
      if (gs.states > 0) {
        const fTrade = withMeta(fact('航路に交易の流れが出た', 1, '= 1', true), { target: provinceRef(r.to) });
        facts.push(fTrade);
        chain.push(cE(qt`→ 植民先のまとまりには国が ${q(fStates, 'int')} か国あり、航路にはすでに交易の流れがある`, fTrade));
      } else {
        chain.push(cE(qt`→ 植民先のまとまりには国がない（${q(fStates, 'int')} か国）`));
      }
      chain.push(
        mE(`→ モデルの規則: 植民は、発見から ${COLONY.delay} 年以上・同じ航路の前の植民から ${COLONY.every} 年以上たち、港の国が外洋航海の能力を保つときに、航路の先のまとまりで（港の海岸の同じ地点と植民先の海岸の同じ地点の間の組で）往復とも航続日数以内の無主の州のうち、収容力が最大の州に置く。国のあるまとまりでは航路に交易の流れが出た後だけ（係数は仮置き）`),
        mE(`→ モデルの仮定: 植民者は農耕を持ち込み${broughtFarming ? '（この州の農耕はこの年から）' : ''}、州に民族がなければ港の州の民族になる${newCul ? '（この州はそうなった）' : ''}。移住した人数は計算していない`),
      );
      record({
        year, kind: 'voyage', voyage: { stage: 'colony', route: r.id, from: r.from, to: t },
        title: `${pn}が${regionName(t)}に植民`, polities: [col], province: t, chain, facts, moves,
      });
      contactShock(year, r, 'colony', t, col);
    }
  };
  const wealthOf = new Map<number, number>();
  const tradeWealthOf = new Map<number, number>();
  const magiWealthOf = new Map<number, number>();
  /** 国 → このターンの魔石の売買の対価（売った分 − 買った分）[富。1 年あたり] */
  const crystalPayOf = new Map<number, number>();
  /** 国 → 統合の途中の土地から届かない富・このターンの戦費 [富。1 年あたり]（次の作業 50 周目、版 32） */
  const lostWealthOf = new Map<number, number>(), warSpendOf = new Map<number, number>();
  /** 国 → このターンの魔石の収支 */
  interface CrystalBook {
    /** 採掘能力どおりに掘れる量の合計 [マナ/年]（在庫で頭打ち） */
    potentialYr: number;
    /** 必要量（需要 + 備蓄の不足分 + 国の外へ売るために掘る分）[マナ/年] */
    needYr: number;
    /** 掘る量の絞り込み 0..1 */
    factor: number;
    minedYr: number;
    /** 需要と配分 [マナ / ターン] */
    dInd: number;
    dMil: number;
    ind: number;
    mil: number;
    shareMil: number;
    reserveBefore: number;
    reserve: number;
    atWar: boolean;
    /** 売買 [マナ / ターン]: 売りに出した量・送り出した量・届いた量 */
    offer: number;
    sold: number;
    bought: number;
  }
  const crystalBook = new Map<number, CrystalBook>();
  const reserveOf = new Map<number, number>();
  const indUseOf = (o: number) => {
    const b = crystalBook.get(o);
    return b && b.dInd > 0 ? b.ind / b.dInd : 0;
  };
  const milUseOf = (o: number) => {
    const b = crystalBook.get(o);
    return b && b.dMil > 0 ? b.mil / b.dMil : 0;
  };
  const allocate = allocateCrystal;
  /** このターンの州ごとの採掘能力と、掘れる上限（採掘前の在庫で計算）[マナ/年] */
  const capacityYr = new Float64Array(n);
  const potentialYr = new Float64Array(n);
  const minedTurn = new Float64Array(n);
  const ledger: CrystalLedger = { initial: crystalInitial.reduce((x, y) => x + y, 0), supplied: 0, mined: 0, returned: 0, usedInd: 0, usedMil: 0, captured: 0, traded: 0, lost: 0, stock: 0, reserve: 0 };
  let deals: CrystalDeal[] = [];
  /** 平時の 100 万人分の需要を 1 年まかなう魔石の値段から、1 年に 1 マナを買うときの富 */
  const crystalPrice = CT.pricePerMillion / ((CRYSTAL_DEMAND + MIL_DEMAND) * 1e6);
  /** 交易網の区間（最後の更新）の、州 → 隣の州と日数。日数は computeTrade と同じ式 */
  const tradeRoads = () => {
    const next: { to: number; days: number }[][] = P.map(() => []);
    for (const e of trade.length ? trade[trade.length - 1].edges : []) for (const [a, b] of [[e.a, e.b], [e.b, e.a]] as const) {
      let days = Infinity;
      for (const l of allLinks[a]) if (l.to === b && l.ocean === e.ocean) days = Math.min(days, l.kind === 'sea' ? l.cost * 0.5 : l.cost * (1 + 2 * l.barrier));
      if (days < Infinity) next[a].push({ to: b, days });
    }
    return next;
  };
  /** 魔石の国際売買（crystalTrade.ts）。採掘の前に、このターンに掘る量・需要・備蓄から決め、売るために掘る分を必要量に足す */
  const crystalMarket = (year: number) => {
    deals = [];
    crystalPayOf.clear();
    if (options.crystalTrade === false || options.crystalV30) return;
    const sellers: { id: number; offer: number }[] = [], buyers: { id: number; lack: number; purse: number }[] = [], idle = new Map<number, number>();
    for (const [id, b] of crystalBook) {
      const need = b.dInd + b.dMil, rest = b.reserveBefore + b.potentialYr * b.factor * HISTORY_STEP - need;
      // 割り算の誤差で需要ちょうどに届かないだけの国は、買う側にしない
      if (rest < -1e-9 * need) { buyers.push({ id, lack: -rest, purse: CT.budget * (wealthOf.get(id) ?? 0) }); continue; }
      const spare = b.potentialYr * (1 - b.factor) * HISTORY_STEP, keep = CT.keepYears * (b.dInd + b.dMil / (b.atWar ? WAR_MULT : 1)) / HISTORY_STEP;
      b.offer = spare + Math.max(0, rest - keep);
      idle.set(id, spare);
      if (b.offer > 0) sellers.push({ id, offer: b.offer });
    }
    if (!sellers.length || !buyers.length) return;
    // 最近戦った国: 前のターンの記録の年から数えて hostileYears 年以内（戦争の記録は年の順）
    const foes = new Map<number, Set<number>>(), foe = (a: number, b: number) => { (foes.get(a) ?? foes.set(a, new Set()).get(a)!).add(b); };
    for (let k = events.length - 1; k >= 0 && events[k].year > year - HISTORY_STEP - CT.hostileYears; k--) {
      const r = events[k].kind === 'war' ? events[k].roles : undefined;
      if (r) { foe(r.attacker, r.defender); foe(r.defender, r.attacker); }
    }
    deals = settleCrystal(sellers, buyers, crystalPairs({ owner, next: tradeRoads(), foes }, sellers.map((x) => x.id), buyers.map((x) => x.id)), crystalPrice, HISTORY_STEP);
    for (const x of deals) {
      crystalBook.get(x.from)!.sold += x.sent;
      crystalBook.get(x.to)!.bought += x.sent - x.lost;
      crystalPayOf.set(x.from, (crystalPayOf.get(x.from) ?? 0) + x.pay);
      crystalPayOf.set(x.to, (crystalPayOf.get(x.to) ?? 0) - x.pay);
      ledger.traded += x.sent;
      ledger.lost += x.lost;
    }
    // 売った分は、まず掘っていない採掘能力で掘り、足りない分を備蓄から出す
    for (const [id, spare] of idle) {
      const b = crystalBook.get(id)!;
      if (!(b.sold > 0) || !(spare > 0)) continue;
      b.needYr += Math.min(spare, b.sold) / HISTORY_STEP;
      b.factor = Math.min(1, b.needYr / b.potentialYr);
    }
  };
  /** 魔石の採掘・備蓄・配分（ターンの初め、戦争の前）。枯渇の出来事もここで記録する */
  const crystalStep = (year: number) => {
    const agg = new Map<number, { pop: number; martial: number; arcane: number; traffic: number; pot: number }>();
    capacityYr.fill(0);
    potentialYr.fill(0);
    minedTurn.fill(0);
    for (let i = 0; i < n; i++) {
      const o = owner[i];
      if (o < 0) continue;
      const e = agg.get(o) ?? { pop: 0, martial: 0, arcane: 0, traffic: 0, pot: 0 };
      e.pop += pop[i];
      e.martial += pop[i] * P[i].martial;
      e.arcane += pop[i] * P[i].arcane;
      e.traffic += pop[i] * traffic[i];
      if (isDeposit[i] && crystalInitial[i] > 0) {
        capacityYr[i] = MINE_CAPACITY * pop[i];
        potentialYr[i] = Math.min(capacityYr[i], crystalStock[i] / HISTORY_STEP + crystalSupply[i]);
        e.pot += potentialYr[i];
      }
      agg.set(o, e);
    }
    crystalBook.clear();
    for (const [o, e] of agg) {
      const atWar = atWarUntil[o] >= year;
      const dIndYr = demandPerPerson * e.pop;
      const dMilYr = MIL_DEMAND * e.pop * (atWar ? WAR_MULT : 1);
      const reserve = reserveOf.get(o) ?? 0;
      const cap = RESERVE_YEARS * (demandPerPerson + MIL_DEMAND) * e.pop;
      const needYr = dIndYr + dMilYr + Math.max(0, cap - reserve) / HISTORY_STEP;
      const factor = e.pot > 0 ? Math.min(1, needYr / e.pot) : 0;
      // 国の性格: 尚武の州が多い国は軍事に、魔導適性・交易の多い国は産業に回す（戦時は軍事の重みが 2 倍）
      const pw = (v: number) => (e.pop > 0 ? v / e.pop : 0);
      const wMil = (0.2 + pw(e.martial)) * (atWar ? 2 : 1);
      const wInd = 0.2 + pw(e.arcane) + pw(e.traffic);
      crystalBook.set(o, { potentialYr: e.pot, needYr, factor, minedYr: 0, dInd: dIndYr * HISTORY_STEP, dMil: dMilYr * HISTORY_STEP, ind: 0, mil: 0, shareMil: wMil / (wMil + wInd), reserveBefore: reserve, reserve, atWar, offer: 0, sold: 0, bought: 0 });
    }
    crystalMarket(year);
    const minedBy = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      minedYr[i] = 0;
      if (crystalInitial[i] <= 0) continue;
      const o = owner[i];
      const b = o >= 0 && isDeposit[i] ? crystalBook.get(o) : undefined;
      const mined = b ? potentialYr[i] * b.factor * HISTORY_STEP : 0;
      crystalStock[i] = Math.max(0, crystalStock[i] + crystalSupply[i] * HISTORY_STEP - mined);
      ledger.supplied += crystalSupply[i] * HISTORY_STEP;
      minedTurn[i] = mined;
      if (b && mined > 0) {
        b.minedYr += mined / HISTORY_STEP;
        minedBy.set(o, [...(minedBy.get(o) ?? []), i]);
      }
    }
    for (const [o, b] of crystalBook) {
      const minedTot = b.minedYr * HISTORY_STEP;
      const pool = Math.max(0, b.reserveBefore + minedTot + b.bought - b.sold);
      const { ind, mil } = allocate(pool, b.dInd, b.dMil, b.shareMil);
      const cap = RESERVE_YEARS * (b.dInd + b.dMil / (b.atWar ? WAR_MULT : 1)) / HISTORY_STEP;
      b.ind = ind;
      b.mil = mil;
      // 備蓄の上限を超えた分は消さない。このターンに掘った分の範囲で、掘らずに鉱床へ残す（採掘量から差し引く）。
      // それでも超える分（領土を失って上限が下がった、滅んだ国の備蓄を奪った）は、備蓄にそのまま残る
      // 使い切った後に引き算の誤差（±1e-16 の比。負にもなる）だけが残るときは 0 にする。輸入した国で「備蓄がある」と読まれるため
      const left = pool - ind - mil;
      const rest = !options.crystalV30 && left < 1e-12 * pool ? 0 : left;
      const back = Math.min(minedTot, Math.max(0, rest - cap));
      if (back > 0 && minedTot > 0) {
        for (const i of minedBy.get(o) ?? []) {
          const r = back * (minedTurn[i] / minedTot);
          crystalStock[i] += r;
          minedTurn[i] -= r;
        }
      }
      b.minedYr = (minedTot - back) / HISTORY_STEP;
      b.reserve = rest - back;
      reserveOf.set(o, b.reserve);
      ledger.mined += minedTot - back;
      ledger.returned += back;
      ledger.usedInd += ind;
      ledger.usedMil += mil;
    }
    for (let i = 0; i < n; i++) minedYr[i] = minedTurn[i] / HISTORY_STEP;
  };
  /**
   * 枯渇した鉱床が採掘能力どおりに掘れていた場合の、国の魔導産業の富（反実仮想）。富の尺度で比べるために使う。
   * このターンの採掘前の在庫で計算した「掘れる上限」と採掘能力の差だけを足し、領土・人口・需要・備蓄・売買・配分の比は
   * このターンの値に固定する。つまり「現在の条件を固定した、枯渇の直接効果」で、その後の戦争・人口・交易への波及は含まない
   */
  const magiWealthIfNotDepleted = (o: number, dep: number[]) => {
    const b = crystalBook.get(o);
    if (!b) return 0;
    const extra = dep.reduce((s, i) => s + Math.max(0, capacityYr[i] - potentialYr[i]), 0);
    const potIf = b.potentialYr + extra;
    const minedIf = potIf * (potIf > 0 ? Math.min(1, b.needYr / potIf) : 0);
    const { ind } = allocate(Math.max(0, b.reserveBefore + minedIf * HISTORY_STEP + b.bought - b.sold), b.dInd, b.dMil, b.shareMil);
    const useIf = b.dInd > 0 ? ind / b.dInd : 0;
    let w = 0;
    for (let i = 0; i < n; i++) if (owner[i] === o) w += MAGI_TRADE * effectOf(o).magi * magiOf(i, useIf) * (0.3 + 0.7 * traffic[i]);
    return w;
  };
  /** 領内の工房の稼働度 = 人の側（人の割合 × 魔導適性 × 産業への配分の充足率）+ 魔族の側（ターンの終わりの領土で） */
  const updateMagi = () => {
    for (let i = 0; i < n; i++) magi[i] = owner[i] >= 0 ? magiOf(i, indUseOf(owner[i])) : 0;
  };
  /** 国 → 魔導産業の富の最盛期（値・年・その時の充足率・富に占める割合）と、衰退を記録済みか */
  const magiPeak = new Map<number, { w: number; year: number; use: number; share: number; declined: boolean }>();
  const checkMagiDecline = (year: number) => {
    for (const [o, w] of magiWealthOf) {
      if (polities[o].fell !== null) continue;
      // 依存度は、稼いだ富に占める割合（版 32 の、届かない分と戦費を引く前。引いた後だと、戦争の年に依存度が上がって見える）
      const total = (wealthOf.get(o) ?? 0) + (lostWealthOf.get(o) ?? 0) + (warSpendOf.get(o) ?? 0);
      const pk = magiPeak.get(o) ?? { w: 0, year, use: 0, share: 0, declined: false };
      if (w > pk.w) Object.assign(pk, { w, year, use: indUseOf(o), share: total > 0 ? Math.min(1, w / total) : 0 });
      if (pk.declined && w > pk.w * 0.8) pk.declined = false;
      magiPeak.set(o, pk);
      if (pk.declined || pk.w < MAGI_DECLINE_MIN || w > pk.w * MAGI_DECLINE) continue;
      // 衰退の主な原因が領内の鉱床の枯渇であるときだけ記録する。落ち込みのうち枯渇の分を、富の尺度の反実仮想
      // （枯渇した鉱床が採掘能力どおりに掘れていたら魔導産業の富はいくらか）で測る。領土を失った・需要が増えた分は含めない
      const dep = ownedBy(o).filter((i) => isDeposit[i] && crystalStock[i] <= crystalInitial[i] * DEPLETED);
      if (!dep.length) continue;
      const wIf = magiWealthIfNotDepleted(o, dep);
      const loss = Math.max(0, wIf - w);
      const drop = pk.w - w;
      if (loss < 0.5 * drop) continue;
      const use = indUseOf(o);
      // 枯渇の衰退は、魔石の充足率が最盛期より下がっていることが前提（領土を失って富が減っただけなら記録しない）
      if (use >= pk.use) continue;
      pk.declined = true;
      const tw = tradeWealthOf.get(o) ?? 0;
      const fW = fact('魔導産業の富', w, `≤ 最盛期 ${pk.w.toFixed(2)} × ${MAGI_DECLINE}`, true);
      // 最盛期の値は最盛期の年に観測した値: 観測年（year）を最盛期の年にし、記録の年（出来事の年）と分ける（ループ 6 の P0-3）
      const O = polityRef(o);
      const fPeak = withMeta(fact(`最盛期（${pk.year} 年）の魔導産業の富`, pk.w), { target: O, year: pk.year });
      const fIf = fact('枯渇した鉱山が採掘能力どおりに掘れた場合の魔導産業の富（反実仮想: このターンの領土・人口・需要・備蓄・売買を固定、採掘前の在庫で計算）', wIf);
      const fLoss = fact('枯渇の直接効果 / 最盛期からの減少', drop > 0 ? loss / drop : 0, '≥ 0.5', true);
      const fShare = withMeta(fact('依存度（最盛期の富に占める魔導産業の割合）', pk.share), { target: O, year: pk.year });
      const fUse = fact('産業への魔石の配分の充足率', use, `< 最盛期 ${pct(pk.use)}`, use < pk.use);
      const fDep = withMeta(fact('領内の枯渇した魔石鉱山', dep.length, '≥ 1', true, '州'), { members: dep.map(provinceRef), target: polityRef(o) });
      const fPeakYear = fact('魔導産業の富が最盛期だった年', pk.year, undefined, undefined, '年');
      const fPeakUse = withMeta(fact(`最盛期（${pk.year} 年）の産業への魔石の配分の充足率`, pk.use), { target: O, year: pk.year });
      const fLossAbs = withMeta(fact('枯渇の直接効果（反実仮想の富 − 今の富）', loss), { formula: 'max(0, 反実仮想の富 − 今の魔導産業の富)' });
      const fDrop = withMeta(fact('最盛期からの減少（最盛期の富 − 今の富）', drop), { formula: '最盛期の魔導産業の富 − 今の魔導産業の富' });
      const shown = dep.slice(0, 2).map(regionName).join('・');
      record({
        year, kind: 'decline', title: `${polities[o].name}の魔導産業が衰退`, polities: [o], province: dep[0], subject: 'fictional',
        chain: [
          cF(dep.length > 2 ? qt`${shown}など計 ${q(fDep, 'int')} 州の魔石鉱山が枯渇し、掘れる量の上限は残りの在庫と年々の結晶化量になった` : qt`${shown}の魔石鉱山が枯渇し、掘れる量の上限は残りの在庫と年々の結晶化量になった`, fDep),
          cF(qt`→ 産業への魔石の配分の充足率が ${q(fPeakUse, 'pct', 0)}（${q(fPeakYear, 'int')} 年）から ${q(fUse, 'pct', 0)} に下がった`),
          cF(qt`→ 魔導産業の富は ${q(fPeak)} から ${q(fW)} に減った。今の領土・人口・需要・備蓄・売買のまま枯渇した鉱山だけが掘れたとすると ${q(fIf)} で、その差 ${q(fLossAbs)} を枯渇の直接効果とみなす（減少分 ${q(fDrop)} のうち）`, fLoss),
          mF('→ この比較は現在の条件を固定した直接効果だけで、枯渇がなかった場合に戦争・人口・交易がどう変わったかは含まない'),
          cF(qt`→ 最盛期には富の ${q(fShare, 'pct', 0)} を魔導産業に頼っていた（依存度）`),
          iF('→ 依存度が高い国ほど、同じ枯渇で富全体が大きく落ちる（解釈）', fShare),
          mF('→ 計算上、魔導産業による人口の上乗せ（最大 +30%）も縮む'),
        ],
        facts: [
          fW, fPeak, fIf, fLoss, fShare,
          fact('枯渇の直接効果 / 反実仮想の富の合計', loss / Math.max(1e-9, total + loss)),
          fUse, fDep, fPeakYear, fPeakUse, fLossAbs, fDrop,
          fact('交易の富', tw),
        ],
      });
    }
  };
  /** カードの確率の累積に乱数を当てて 1 枚を引く（「起きない」以外を先に積み、超えたら「起きない」） */
  const drawCard = (opts: DecisionOption[], u: number): DecisionOption => {
    const none = opts.find((o) => o.key === 'none')!;
    const acts = opts.filter((o) => o.key !== 'none');
    const pAct = acts.reduce((x, o) => x + o.p, 0);
    if (u > pAct) return none;
    let x = u;
    for (const o of acts) {
      x -= o.p;
      if (x <= 0) return o;
    }
    return acts[acts.length - 1];
  };
  const borderName = (k: string) => BORDER_NAME[k] ?? k;
  /** 戦争の分岐点を立場ごとに見る。facts は計算値、chain はそれを攻撃側・防衛側の思惑の言葉にした解釈 */
  const warViews = (a: number, b: number, t: number, best: { border: number; kind: string }, groups: ReturnType<typeof groupByCause>,
    ratio: number, pWin: number, allies: number[], hasRes: Set<ResourceType>, year: number): DecisionView[] => {
    const tp = P[t];
    const aProv = ownedBy(a), bProv = ownedBy(b);
    const sumPop = (xs: number[]) => xs.reduce((x, i) => x + pop[i], 0);
    const aPop = sumPop(aProv), bPop = sumPop(bProv);
    const bTraffic = bProv.reduce((x, i) => x + traffic[i], 0);
    const rank = Array.from(traffic).filter((v) => v > traffic[t]).length + 1;
    const isCap = capital[b] === t;
    const nearCap = !isCap && nearLinks[t].some((l) => l.to === capital[b]);
    const bCrystal = bProv.filter((i) => crystalAvail(i));
    const tCrystal = crystalAvail(t);
    // 取った後の国境: t から、攻撃側の領土でない州への境界（その年に使える隣接）
    const outward = nearLinks[t].filter((l) => owner[l.to] !== a);
    const newMin = outward.length ? Math.min(...outward.map((l) => l.barrier)) : 1;
    const weakest = outward.length ? outward.reduce((m, l) => (l.barrier < m.barrier ? l : m), outward[0]) : null;
    const newNeighbors = new Set(outward.map((l) => owner[l.to]).filter((o) => o >= 0 && o !== b));
    const famineA = aProv.filter((i) => famineUntil[i] > year).length / Math.max(1, aProv.length);
    const crisisB = crisisUntil[b] >= year;

    // ---- 主な動機は攻撃側と防衛側で共有する（次の作業 40 周目: 防衛側だけ計算した順の先頭の動機を読み、同じ判断の説明が食い違っていた）
    const lead = leadMotive(groups);
    const others = otherMotives(groups).map((m) => MOTIVE_INFO[m.kind].name).join('・');

    // ---- 攻撃側の思惑: 主な動機を「何を求めているか」の言葉にし、ほかの動機は名前で添える
    const attacker: DecisionView = {
      title: `${polities[a].name}（攻撃側）の思惑`,
      facts: [
        ...groups.slice(0, 4).map((gr) => fact(`${CAUSE_NAME[gr.cause]}の圧力（${gr.factors[0].name}）`, gr.weight)),
        fact('局地的な兵力比（攻撃側 / 防衛側・加勢込み）', ratio),
        fact('勝つ見込み（兵力比² / (1 + 兵力比²)）', pWin),
        fact('自国の人口 / 相手国の人口', aPop / Math.max(1, bPop)),
        fact('自国の凶作の州の割合', famineA),
        fact('相手は王位継承の危機', crisisB ? 1 : 0),
      ],
      chain: [
        `${polities[a].name}が${regionName(t)}に求めているもの: ${MOTIVE_AIM[lead.kind](motiveSubject(lead))}（主な動機は${MOTIVE_INFO[lead.kind].name}。${groups[0].factors[0].name}、圧力 ${groups[0].weight.toFixed(2)}）`,
        ...(others ? [`→ 関連する事情: ${others}`] : []),
        pWin >= 0.75 ? `→ 兵力は約 ${ratio.toFixed(1)} 倍。勝てると踏んでいる（勝つ見込み ${pct(pWin)}）`
        : pWin >= 0.55 ? `→ 兵力は約 ${ratio.toFixed(1)} 倍。分は良いが、負ける恐れも残る（勝つ見込み ${pct(pWin)}）`
        : `→ 兵力は約 ${ratio.toFixed(1)} 倍で、勝算は五分に近い（勝つ見込み ${pct(pWin)}）。それでも動機が強ければ賭けに出る`,
        ...(crisisB ? [`→ ${polities[b].name}は王位継承で割れており、今が好機と見ている`] : []),
        ...(famineA > 0.3 ? [`→ 国内の ${pct(famineA)} が凶作で、待つ余裕がない`] : []),
      ],
    };

    // ---- 防衛側の見方: 失うものと、攻撃側の動機をどう受け取るか
    const bShare = pop[t] / Math.max(1, bPop);
    const read: Record<MotiveKind, string> = {
      food: `飢えた隣国が穀物を奪いに来る。土地を守れば、${polities[a].name}は他所を探すしかない`,
      nomad: '草原から騎馬が略奪に来る。追い返しても、干ばつが続けばまた来る',
      resource: `${motiveSubject(lead) ?? '資源'}の産地を狙われている。交易で譲るか、守り抜くかの選択になる`,
      rivermouth: '河口を奪われれば、流域の産物の出口を握られる',
      basin: '同じ川の流域を一つにまとめたい相手の野心の的になっている',
      sea: '海への出口を求める相手にとって、この港は代わりがない。簡単にはあきらめない',
      trade: '要衝の通行税を狙われている。失えば富と、それで養う兵を失う',
      security: `${polities[a].name}は先制攻撃を「守り」と称するだろう。こちらから見れば侵略`,
      sanctuary: '聖地を奪いに来る。信仰が絡むので、住民も激しく抵抗するだろう',
      holy: '異教徒討伐の名目で攻めてくる。和解の余地は小さい',
      irredentism: `住民は${polities[a].name}と同じ民族で、${polities[a].name}はそれを領有の根拠に掲げている`,
      conquest: `${polities[a].name}は勝ち続けて勢いがある。ここで止めなければ、次は周りの国が狙われる`,
    };
    const defender: DecisionView = {
      title: `${polities[b].name}（防衛側）の見方`,
      facts: [
        fact(`${regionName(t)}の人口 / 国の人口`, bShare),
        fact('首都', isCap ? 1 : 0),
        fact('首都に隣接', nearCap ? 1 : 0),
        fact(`${regionName(t)}の交易量 / 国の交易量の合計`, traffic[t] / Math.max(1e-9, bTraffic)),
        fact('国の掘れる魔石鉱床の州数', bCrystal.length, undefined, undefined, '州'),
        fact(`${regionName(t)}は掘れる魔石鉱床`, tCrystal ? 1 : 0),
        withMeta(fact('加勢する周辺国', allies.length, undefined, undefined, 'か国'), { members: allies.map(polityRef) }),
        fact('攻撃側の勝つ見込み', pWin),
      ],
      chain: [
        `${polities[b].name}にとって${regionName(t)}は人口の ${pct(bShare)}${isCap ? '、首都そのもの' : nearCap ? '、首都の隣' : ''}`,
        ...(isCap ? ['→ 落ちれば遷都に追い込まれ、国の存続が危うい'] : nearCap ? ['→ 失えば首都が前線になる'] : []),
        ...(tCrystal && bCrystal.length === 1 ? ['→ 国で唯一の、掘れる魔石の鉱床。失えば魔石は備蓄と輸入だけになる'] : tCrystal ? [`→ 国の魔石鉱床 ${bCrystal.length} 州のひとつ`] : []),
        ...(traffic[t] / Math.max(1e-9, bTraffic) > 0.3 ? [`→ 国の交易の ${pct(traffic[t] / Math.max(1e-9, bTraffic))} がここを通る。失えば富が大きく減る`] : []),
        `→ 相手の主な狙い（${MOTIVE_INFO[lead.kind].name}）の受け取り方: ${read[lead.kind]}（解釈）`,
        ...(others ? [`→ 相手の関連する事情: ${others}`] : []),
        allies.length ? `→ ${allies.map((c) => polities[c].name).join('・')}が${polities[a].name}の膨張を警戒して加勢する見込み` : `→ 加勢する国はなく、単独で守る`,
        pWin >= 0.75 ? (allies.length ? '→ 加勢があっても守りきるのは難しい' : '→ 単独で守りきるのは難しい') : pWin >= 0.55 ? '→ 守りきれる可能性もある' : '→ 守りきれる見込みが十分ある',
      ],
    };

    // ---- その土地を手にする利点: 資源・交易路・安全保障・人口
    const resNames = strategic[t].filter((r) => r !== 'manaCrystal' || tCrystal).map((r) => RESOURCE_INFO[r].name);
    const lacking = strategic[t].filter((r) => (r !== 'manaCrystal' || tCrystal) && !hasRes.has(r)).map((r) => RESOURCE_INFO[r].name);
    const saltSurplus = salt ? salt.prod[t] - salt.demand[t] : 0;
    const safer = newMin > best.border + 0.1;
    const land: DecisionView = {
      title: `${regionName(t)}を手にする利点`,
      facts: [
        fact(`戦略資源の鉱床: ${resNames.length ? resNames.join('・') : 'なし'}`, resNames.length, undefined, undefined, '種'),
        fact(`そのうち${polities[a].name}の領内で掘れないもの: ${lacking.length ? lacking.join('・') : 'なし'}`, lacking.length, undefined, undefined, '種'),
        ...(isDeposit[t] ? [fact('魔石の在庫 / 初期在庫', crystalStock[t] / Math.max(1e-12, crystalInitial[t]), `> ${DEPLETED} なら掘れる`, tCrystal)] : []),
        ...(salt ? [fact('塩の余剰（生産 − 州の需要、t/年）', saltSurplus)] : []),
        fact('交易量（世界最大 = 1）', traffic[t]),
        fact('交易量の順位', rank),
        fact('港（沿岸）/ 大河の河口', (tp.coastal ? 1 : 0) + (tp.riverMouth ? 1 : 0), '沿岸 +1・河口 +1'),
        fact('今の国境の障壁', best.border),
        fact('取った後の国境の障壁（最も低い所）', newMin, `> 今の障壁 + 0.1 なら守りやすくなる`, safer),
        fact('取ると新たに接する国の数', newNeighbors.size),
        fact('人口', pop[t], undefined, undefined, '人'),
        fact('人口収容力', tp.capacity, undefined, undefined, '人'),
      ],
      chain: [
        resNames.length
          ? `資源: ${resNames.join('・')}の鉱床がある${lacking.length ? `。うち${lacking.join('・')}は${polities[a].name}の領内では掘れない` : '（どれも自国でも掘れる）'}`
          : '資源: 戦略資源の鉱床はない',
        ...(salt && saltSurplus > 0 ? [`資源: 塩を年 ${Math.round(saltSurplus).toLocaleString()} t 余らせている産地`] : []),
        traffic[t] > 0.3
          ? `交易路: 通行量は世界で ${rank} 番目。${tp.coastal || tp.riverMouth ? '港を通る船' : '街道を通る隊商'}から通行税・関税が入る`
          : `交易路: 通行量は多くない（世界で ${rank} 番目）`,
        ...(tp.riverMouth ? ['交易路: 大河の河口で、流域の産物の出口になる'] : tp.coastal ? ['交易路: 海への出口（港）になる'] : []),
        safer
          ? `安全保障: 取れば国境は${weakest ? borderName(weakest.kind) : '—'}の線（障壁 ${newMin.toFixed(2)}）まで下がり、今の国境（${borderName(best.kind)}、障壁 ${best.border.toFixed(2)}）より守りやすい`
          : `安全保障: 取っても国境の守りやすさは変わらない（最も低い障壁 ${newMin.toFixed(2)}）${newNeighbors.size ? `。新たに ${newNeighbors.size} か国と接する` : ''}`,
        `人口: ${fmtPop(pop[t])}（収容力 ${fmtPop(tp.capacity)}）の民と税、兵が加わる`,
      ],
    };
    return [attacker, defender, land];
  };
  /** 独立の分岐点を立場ごとに見る */
  const secessionViews = (id: number, core: number, far: number[], ethnic: boolean, d: number | undefined, rp: number): DecisionView[] => {
    const mine = ownedBy(id);
    const tot = mine.reduce((x, i) => x + pop[i], 0);
    const farPop = far.reduce((x, i) => x + pop[i], 0);
    const dd = Number.isFinite(d) ? d! : Infinity;
    return [
      {
        title: `${regionName(core)}（独立する側）の思惑`,
        facts: [fact('首都からの距離 / 統治の到達範囲', dd / rp), fact('民族も信仰も支配層と異なる', ethnic ? 1 : 0), fact('州の人口', pop[core], undefined, undefined, '人')],
        chain: [
          ethnic ? '言葉も信仰も違う支配者に税と兵を出し続ける理由が薄い' : `首都は ${Number.isFinite(dd) ? Math.round(dd) : '∞'} 日の彼方で、命令も援軍も遅い`,
          '→ 自分たちで治めた方が得だ、と地方の有力者が考える（解釈）',
        ],
      },
      {
        title: `${polities[id].name}（中央）の見方`,
        facts: [fact('独立の候補の州の人口 / 国の人口', farPop / Math.max(1, tot)), fact('独立の候補の州', far.length, undefined, undefined, '州')],
        chain: [
          `失いうるのは人口の ${pct(farPop / Math.max(1, tot))}（${far.length} 州）`,
          '→ 遠すぎて軍を送るのに時間がかかる。引き留められるかは統治の到達範囲（富・道路）次第（解釈）',
        ],
      },
    ];
  };
  /** 統治の到達範囲: 富があれば道路・駅伝・官僚制を維持でき、遠くまで支配できる */
  const reachOf = (id: number, year: number) => reachAt(year) * (1 + 0.6 * smoothstep(0, 3, wealthOf.get(id) ?? 0));

  /** 大噴火の出来事（版 34）。人口の更新の後に、凶作になった州の数まで分かってから記録する */
  const recordEruption = (e: Eruption, cold: EruptionCold, before: ArrayLike<number>) => {
    const farms = Array.from({ length: n }, (_, i) => i).filter((i) => !Number.isNaN(agri[i]) && agri[i] <= e.year);
    const hard = farms.filter((i) => cold.worst[i] > FAMINE_RULE.drought), sum = (xs: readonly number[], f: (i: number) => number) => xs.reduce((a, i) => a + f(i), 0);
    const at = { target: provinceRef(e.province) }, world1 = { target: 'world' };
    const fSite = withMeta(fact(e.source === 'arc' ? '活火山の前線の強さ（沈み込み帯の上盤側、収束境界から 350 km で 0・150 km で 1）' : '現役のホットスポットの噴出の強さ', e.strength, '> 0', true), { ...at, threshold: 0 });
    const fSize = withMeta(fact('噴火の規模', e.size, '≥ 1', true), { ...at, threshold: 1 });
    const fCool = withMeta(fact('噴火の年の、陸の生育期の気温の低下', cold.years[0], undefined, undefined, '℃'), { ...at, formula: `${ER.cool} × 規模^(2/3)` });
    const fYears = withMeta(fact('冷え込みの続く年数', cold.years.length, undefined, undefined, '年'), { ...at, formula: `1 年ごとに exp(−1 / ${ER.decayYears}) 倍になり、${ER.coolCut}℃ を下回るまで` });
    const fWorld = withMeta(fact('農耕の始まっている州の収容力の低下（最も冷えた年）', sum(farms, (i) => P[i].capacity * cold.worst[i]) / Math.max(1, sum(farms, (i) => P[i].capacity))), world1);
    const fHard = withMeta(fact('最も冷えた年の低下が凶作の強さを超えた州', hard.length, undefined, undefined, '州'), { ...world1, members: hard.map(provinceRef) });
    const fFam = withMeta(fact('そのうち凶作になった州', hard.filter((i) => famineUntil[i] > e.year).length, undefined, undefined, '州'), world1);
    const fPeople = withMeta(fact('凶作の強さを超えた州に住む人 / 世界の人口', sum(hard, (i) => before[i]) / Math.max(1, sum(Array.from({ length: n }, (_, i) => i), (i) => before[i]))), world1);
    const fMana = withMeta(ffact('火口のマナ指数の増し分（元のマナ指数に対する割合。最大の所）', manaRise(e.size)), { ...at, formula: `min(${ER.manaMax}, ${ER.mana} × 規模)` });
    const fManaHere = withMeta(ffact('火口のある州の中心のマナ指数の増し分（元のマナ指数に対する割合。州の計算に使う値）', manaSurge([e], P[e.province].center, e.year)), { ...at, formula: `火口の増し分 × exp(−(火口から州の中心までの km / ${ER.manaKm})²)` });
    record({
      year: e.year, kind: 'eruption', eruption: eruptions.length - 1, title: `${regionName(e.province)}で大噴火`, polities: owner[e.province] >= 0 ? [owner[e.province]] : [], province: e.province,
      chain: [
        cE(e.source === 'arc' ? qt`沈み込み帯の活火山の前線にある（前線の強さ ${q(fSite, 'fixed', 2)}）` : qt`現役のホットスポット火山がある（噴出の強さ ${q(fSite, 'fixed', 2)}）`),
        cE(qt`→ 噴火の規模 ${q(fSize, 'fixed', 1)}（大噴火として数える基準 ${q(fSize, 'int', 0, { role: 'threshold' })} 以上）`),
        cE(qt`→ 陸の生育期の気温が、噴火の年に ${q(fCool, 'fixed', 1)}℃ 下がる。冷え込みは ${q(fYears, 'int')} 年続く`),
        cE(qt`→ 最も冷えた年に、農耕の始まっている州の収容力は合わせて ${q(fWorld, 'pct', 1)} 下がる。凶作の強さを超えたのは ${q(fHard, 'int')} 州（世界の人口の ${q(fPeople, 'pct', 1)} が住む）、そのうち凶作になったのは ${q(fFam, 'int')} 州`),
        cF(qt`→ マナ指数は火口で最大 ${q(fMana, 'pct', 0)} 増す。火口のある州の計算に使うのは州の中心の値で、${q(fManaHere, 'pct', 1)} 増す`),
        mE(`→ モデルの規則: 冷え込みは人口の目標をこの ${HISTORY_STEP} 年だけ下げる（州の低下は最大 ${ER.lossMax * 100}%）。噴火の緯度が高いほど反対の半球には届きにくい。冷えて下がるのは農耕と牧畜の収容力で、漁労と降水は動かさない（仮置き）`),
        mF(`→ モデルの規則: マナの増し分は、噴火した場所から離れるほど小さく（約 ${ER.manaKm} km で 1/e）、約 ${ER.manaYears} 年ごとに 1/e になる。魔族の体内エネルギーの補充だけを早め、魔石の結晶化・魔物・魔族の人口は動かさない（仮置き）`),
        mE('→ モデルの仮定: 成層圏に届いた噴出物が日射を弱め、数年だけ冷える（地球では 1257 年のサマラス、1815 年のタンボラの後の冷え込みに当たる）。近くの降灰の被害は計算していない'),
      ],
      facts: [fSite, fSize, fCool, fYears, fWorld, fHard, fPeople, fFam, fMana, fManaHere],
    });
  };

  /** 疫病の大流行の出来事（版 35）。広がり終えたターンに、死者が始まる前の世界の人口の EPI.major 以上だったものだけを記録する */
  const recordEpidemic = (e: Epidemic, year: number) => {
    const H = e.hits, lost = H.reduce((a, x) => a + x.lost, 0), there = H.reduce((a, x) => a + x.lost / x.loss, 0), first = H[0];
    if (lost < EPI.major * e.people) return;
    const at = { target: provinceRef(e.province) }, all = { target: 'world' }, by = (f: (x: Epidemic['hits'][number]) => boolean) => H.filter(f).length;
    const fSpread = withMeta(fact('疫病の広がりやすさ', e.spread), { ...at, formula: `${EPI.spreadMin}〜${EPI.spreadMax}。大きいほどまれ` });
    const fFatal = withMeta(fact('かかった人のうち死ぬ割合', e.fatal), { ...at, formula: `${EPI.fatalMin}〜${EPI.fatalMax}` });
    const fAttack = withMeta(fact('始まりの州でかかった人の割合', first.attack, `≥ ${EPI.takeHold}`, true), { ...at, threshold: EPI.takeHold, formula: 'かかりうる人の割合 − 1 / (広がりやすさ × 込み具合)' });
    const fStart = withMeta(fact('疫病が始まった年', e.year, undefined, undefined, '年'), at);
    const fLast = withMeta(fact('最後の州に届いた年', Math.floor(Math.max(...H.map((x) => x.at))), undefined, undefined, '年'), all);
    const fHits = withMeta(fact('流行した州', H.length, undefined, undefined, '州'), { ...all, members: H.map((x) => provinceRef(x.province)) });
    const fSea = withMeta(fact('そのうち海の交易路で届いた州', by((x) => x.by === 'sea' || x.by === 'ocean'), undefined, undefined, '州'), all);
    const fLand = withMeta(fact('そのうち陸の交易路で届いた州', by((x) => x.by === 'land'), undefined, undefined, '州'), all);
    const fMove = withMeta(fact('そのうち陸の人の移動で届いた州', by((x) => x.by === 'migration'), undefined, undefined, '州'), all);
    const fLost = withMeta(fact('疫病で減った人口', lost, undefined, undefined, '人'), all);
    const fHere = withMeta(fact('疫病で減った人口 / 流行した州の人口', lost / there), all);
    const fWorld = withMeta(fact('疫病で減った人口 / 始まる前の世界の人口', lost / e.people, `≥ ${EPI.major}`, true), { ...all, threshold: EPI.major });
    record({
      year, kind: 'epidemic', epidemic: epidemics.indexOf(e), title: `${regionName(e.province)}から疫病の大流行`, polities: owner[e.province] >= 0 ? [owner[e.province]] : [], province: e.province,
      chain: [
        cE(qt`始まりの州では住民の ${q(fAttack, 'pct', 0)} がかかった（疫病の広がりやすさ ${q(fSpread, 'fixed', 1)}、かかった人のうち死ぬ割合 ${q(fFatal, 'pct', 0)}）`),
        cE(qt`→ ${q(fStart, 'int')} 年に始まり、${q(fLast, 'int')} 年までに ${q(fHits, 'int')} 州で流行した。始まりの州のほかは、陸の交易路で ${q(fLand, 'int')} 州、海の交易路で ${q(fSea, 'int')} 州、陸の人の移動で ${q(fMove, 'int')} 州に届いた`),
        cE(qt`→ 流行した州の人口は合わせて ${q(fLost, 'pop')} 減った（流行した州の人口の ${q(fHere, 'pct', 1)}、始まる前の世界の人口の ${q(fWorld, 'pct', 1)}）`),
        mE(`→ モデルの規則: 疫病は交易網の区間と陸の人の移動だけをたどり、1 つの州で ${EPI.stay} 年続く間に隣へ届かなければ止まる。込み合わない州と、免疫のある人の多い州には根付かない。記録の年から ${HISTORY_STEP} 年の間に届いた流行は、その年の記録の人口にまとめて入れる（仮置き）`),
        mE(`→ モデルの規則: 減るのは人口だけで、土地の収容力は変わらない。目標までの差は ${HISTORY_STEP} 年ごとに ${Math.round(POP_FOLLOW.rise * 100)}% ずつ埋まる（仮置き）`),
        mE(`→ モデルの規則: 大流行として記録するのは、死者が世界の人口の ${EPI.major * 100}% 以上の疫病だけ。病気の種類・症状は計算していない（仮置き）`),
      ],
      facts: [fSpread, fFatal, fAttack, fStart, fLast, fHits, fLand, fSea, fMove, fLost, fHere, fWorld],
    });
  };

  for (let year = 0; year <= HISTORY_YEARS; year += HISTORY_STEP) {
    const trng = rng.fork(`y${year}`);
    const farmFrac = farmFracAt(year);
    // 版 28: この年に使える近海の海路（SEA_ERA の区切りの年に作り直す）
    refreshSeaEra(year);

    // ---- 1. 農耕の伝播: 隣の州へ。気温（緯度）の差が小さく、障壁が低いほど伝わりやすい（東西に長い大陸が有利）
    for (let i = 0; i < n; i++) {
      if (!Number.isNaN(agri[i]) || P[i].capacity <= 0) continue;
      let best = 0, from = -1;
      for (const l of linksOf(i)) {
        const j = l.to;
        if (Number.isNaN(agri[j]) || agri[j] > year) continue;
        const dT = Math.abs(temp[i] - temp[j]);
        const p = farmingSpreadChance(dT, l, P[i].nomadic);
        if (p > best) { best = p; from = j; }
      }
      if (from >= 0 && trng.next() < best) {
        agri[i] = year;
        cultureOf[i] = cultureOf[from];
        farmingOrigins.push({ year, province: i, kind: 'spread', from, culture: cultureOf[i] });
      }
    }
    for (const c of cradles) {
      if (agri[c.i] === year) {
        farmingOrigins.push({ year, province: c.i, kind: 'cradle', from: -1, culture: cultureOf[c.i] });
        const fT = fact('年平均気温', temp[c.i], undefined, undefined, '℃');
        const fIrr = fact('灌漑可能（大河が流れる）', irrigated[c.i] ? 1 : 0);
        // 独立の農耕の起源（版 26）: ほかの起源と陸路・近海の海路でつながらない州のまとまりの面積
        const indep = independentCradles.includes(c.i);
        const fArea = indep
          ? withMeta(fact('陸路・近海の海路でつながる州のまとまりの面積（ほかの農耕の起源を含まない）', groupArea.get(landGroup[c.i]) ?? 0, `≥ ${INDEPENDENT_CRADLE_AREA}`, true, 'km²'), { threshold: INDEPENDENT_CRADLE_AREA, target: provinceRef(c.i) })
          : null;
        record({
          year, kind: 'agriculture', title: `${regionName(c.i)}で農耕が始まる`, polities: [], province: c.i,
          chain: [
            cE(irrigated[c.i] ? '大河が流れ、灌漑に使える水がある' : '大河の灌漑はない', fIrr),
            cE(qt`年平均気温 ${q(fT, 'fixed', 0)}℃`),
            ...(fArea
              ? [cE(qt`ほかの農耕の起源と陸路・近海の海路でつながらない州のまとまり（面積 ${q(fArea, 'int', -4)} km²。独立の起源の基準 ${q(fArea, 'int', -4, { role: 'threshold' })} km² 以上）`),
                 mE(`→ モデルの規則: ほかの起源とつながらない州のまとまりのうち面積が ${INDEPENDENT_CRADLE_AREA.toLocaleString('en-US')} km² 以上のものでは、同じ得点が最も高い州で独立に農耕が始まる（仮置き。地球のアメリカ大陸・ニューギニアの独立した栽培化に当たる）`)]
              : [mE('→ 農耕の起源は、灌漑・気温（8〜18℃ で上がる）・面積あたりの収容力・魔物の少なさの得点が高く、互いに離れた州を 0 年の地理だけで選ぶ（モデルの仮定。野生の穀物の分布は計算していない）')]),
            '→ 定住農耕が始まる（ここから東西の同じ気候帯へ広がりやすい: 伝播のモデル）',
          ],
          facts: fArea ? [fIrr, fT, fArea] : [fIrr, fT],
        });
      }
    }

    // ---- 2. 人口: 収容力 × 農法の水準 に向かって増える。干ばつの年と大噴火の後の冷え込みの年は目標が下がり、飢饉になる
    const drought = droughtAt(trng);
    // 大噴火（版 34）: 噴火だけの乱数の列で引く（trng には触れない）。冷え込みは、このターンの人口の目標にだけ効く
    const eruption = year > 0 && vents.length ? drawEruption(rng.fork(`eruption-y${year}`), vents, year, HISTORY_STEP) : null;
    const cold = eruption ? eruptionCold(world, P, eruption) : null;
    if (eruption) eruptions.push(eruption);
    if (eruptions.length) for (let i = 0; i < n; i++) demonMagic[i] = demonMagicWith(demonO[i], manaSurge(eruptions, P[i].center, year));
    const popStart = eruption ? pop.slice() : pop;
    let famineDecline = 0;
    for (let i = 0; i < n; i++) {
      const farming = !Number.isNaN(agri[i]) && agri[i] <= year;
      // 魔導産業（魔道具による揚水・土壌の賦活・治癒）が農耕の生産性を上げる
      // 灌漑地の塩分（版 33）: ターンの初めの人口と、この年の干ばつで進め、農耕の収容力だけを下げる
      const field = saltField[i];
      if (field && year > 0) soilSalt[i] = saltStep(soilSalt[i], saltRates(field, tilledShare(pop[i], field.capacity, farming), drought[i]), HISTORY_STEP);
      const capacity = field ? P[i].capacity - saltLoss(field.cells, soilSalt[i]) : P[i].capacity;
      const target = capacity * (farming ? farmFrac * (1 + MAGI_YIELD * magi[i]) : FORAGER_FRAC) * (1 - drought[i]) * (cold && farming ? 1 - cold.mean[i] : 1);
      targetYr[i] = target;
      if (pop[i] > target * FAMINE_RULE.over && farming && (drought[i] > FAMINE_RULE.drought || (cold && cold.worst[i] > FAMINE_RULE.drought))) famineUntil[i] = year + HISTORY_STEP;
      const before = pop[i];
      pop[i] += (target - pop[i]) * (pop[i] < target ? POP_FOLLOW.rise : POP_FOLLOW.fall);
      pop[i] = Math.max(pop[i], 0);
      // 飢饉の死亡（別勘定）: このターンに凶作になった州の人口の更新での減少
      if (famineUntil[i] === year + HISTORY_STEP && pop[i] < before) famineDecline += before - pop[i];
    }
    if (eruption && cold) recordEruption(eruption, cold, popStart);
    // ---- 2b. 陸の人の移動（次の作業 22 周目。HistoryOptions.migration のときだけ。乱数は引かない）
    if (useMigration) {
      const first = migrations.length;
      let popBefore = 0;
      for (let i = 0; i < n; i++) popBefore += pop[i];
      // 世界だけで決まる値（都市の静的な適合度・移り先にしない州・魔物の脅威・流域）は最初のターンに一度だけ作る
      const ms = (migStatic ??= {
        city: Float64Array.from({ length: n }, (_, i) => staticCityScore({ world, map }, i)),
        closed: Uint8Array.from({ length: n }, (_, i) => (P[i].capacity <= 0 || aridWithoutWater(world, map, i) ? 1 : 0)),
        threat: P.map((p) => p.threat),
        basin: P.map((p) => p.basin),
      });
      // 交易の通行量は前の交易の更新（このターンの更新は人口の後）の値。記録 History.trade の、この年より前の最後の項目と同じ
      const attraction = Float64Array.from({ length: n }, (_, i) => attractionOf(ms.city[i], traffic[i]));
      const faminePlaces: number[] = [];
      for (let i = 0; i < n; i++) if (famineUntil[i] === year + HISTORY_STEP) faminePlaces.push(i);
      const recs = migrationStep({
        year, pop, target: targetYr, step: HISTORY_STEP,
        links: (i) => linksOf(i),
        km: kmBetween,
        threat: ms.threat,
        basin: ms.basin,
        closed: (i) => ms.closed[i] === 1,
        farming: (i) => !Number.isNaN(agri[i]) && agri[i] <= year,
        agricultureYear: agri,
        famineNow: (i) => famineUntil[i] === year + HISTORY_STEP,
        foughtAt, foughtBy, conqueredAt, owner, attraction,
      });
      const byCause: Record<MigrationCause, number> = { pressure: 0, famine: 0, war: 0, attraction: 0 };
      let moved = 0;
      for (const r of recs) { migrations.push(r); byCause[r.cause] += r.amount; moved += r.amount; }
      let popAfter = 0, minAfter = Infinity;
      for (let i = 0; i < n; i++) { popAfter += pop[i]; if (pop[i] < minAfter) minAfter = pop[i]; }
      migrationTurns.push({ year, moved, byCause, first, count: recs.length, famineDecline, faminePlaces, popBefore, popAfter, minAfter });
    }

    // ---- 2c. 疫病（版 35）: 疫病だけの乱数の列で引く（trng には触れない）。このターンの人の移動と、前の更新の交易網をたどる。人口の目標は動かさない
    if (useEpidemic && year > 0) {
      const net = trade.at(-1), moves = useMigration ? migrations.slice(migrationTurns.at(-1)!.first) : [];
      const over = epidemicStep({
        year, step: HISTORY_STEP, pop, areaKm2: (i) => P[i].areaKm2, traffic, edges: net?.edges ?? [], moves, km: kmBetween, rng: rng.fork(`epidemic-y${year}`),
      }, immune, epidemics);
      for (const e of over) recordEpidemic(e, year);
    }

    // ---- 魔石: 採掘（採掘能力 × 絞り込み）→ 備蓄 → 産業・軍事への配分。在庫は年間供給の分だけ増えるが、採掘に比べてごくわずか
    const stockBefore = crystalStock.slice();
    crystalStep(year);
    for (let i = 0; i < n; i++) {
      if (crystalInitial[i] <= 0) continue;
      const limit = crystalInitial[i] * DEPLETED;
      if (!(isDeposit[i] && stockBefore[i] > limit && crystalStock[i] <= limit)) continue;
      const b = owner[i] >= 0 ? crystalBook.get(owner[i]) : undefined;
      const demandYr = b ? (b.dInd + b.dMil) / HISTORY_STEP : 0;
      const fSup = fact('年間供給（結晶化量）', crystalSupply[i], undefined, undefined, 'マナ/年');
      const fMined = fact('年間採掘量', minedYr[i], '> 年間供給', minedYr[i] > crystalSupply[i], 'マナ/年');
      const fStock = withMeta(fact('在庫 / 初期在庫', crystalStock[i] / crystalInitial[i], `≤ ${DEPLETED}`, true), { threshold: DEPLETED });
      const fPopM = fact('州の人口（採掘能力の基）', pop[i], undefined, undefined, '人');
      record({
        year, kind: 'deplete', title: `${regionName(i)}の魔石鉱山が枯渇`, polities: owner[i] >= 0 ? [owner[i]] : [], province: i, subject: 'fictional',
        chain: [
          cF(qt`川が運ぶマナのうち鉱床に固まるのは年 ${q(fSup, 'mana', 3)}、採掘は年 ${q(fMined, 'mana', 3)}（人口 ${q(fPopM, 'pop')} の採掘能力の範囲で、国の需要・備蓄・国の外へ売る量に応じて掘る）`),
          '→ 掘る量が結晶化する量を上回り、長い年月をかけて溜まった鉱床が減り続ける',
          cF(qt`→ 在庫が初期在庫の ${q(fStock, 'pct', 1)}（枯渇の基準 ${q(fStock, 'pct', 0, { role: 'threshold' })} 以下）になる。残りを掘り切ると、掘れる量は年々の結晶化量だけになる`),
          '→ 国の備蓄に入る魔石が減る。ほかの鉱山・備蓄・輸入で補えなければ、産業（魔導産業）と軍事（魔石による戦力）への配分が足りなくなる',
        ],
        facts: [
          fSup, fMined, fStock, fPopM,
          ...(b && demandYr > 0
            ? [fact('この鉱山の採掘量 / 国の魔石の需要（産業 + 軍事）', minedYr[i] / demandYr),
               fact('枯渇後に掘れる量（年間の結晶化量）/ 国の需要', crystalSupply[i] / demandYr),
               fact('国の備蓄 / 国の年間需要', b.reserve / Math.max(1e-30, demandYr), undefined, undefined, '年分')]
            : []),
        ],
      });
    }

    // ---- 交易網の更新（50 年ごと）と各国の富
    if (year % TRADE_EVERY === 0) computeTrade(year);
    // ---- 外洋の航路（版 26）: 交易網の更新の後に、交易の流れ・発見・植民を判定する（乱数は使わない）
    if (year % NAV.every === 0 && year >= NAV.eraStart) voyageStep(year);

    // ---- 3. 国家形成: 余剰食糧で専業の支配層を養える人口に達した無主の州
    for (let i = 0; i < n; i++) {
      if (owner[i] >= 0 || pop[i] < STATE_POP) continue;
      const p = P[i];
      const farming = !Number.isNaN(agri[i]) && agri[i] <= year;
      if (!farming && !p.nomadic) continue;
      // 周囲に既存国家の首都が近ければ、その国に服属する（下の 4 で処理）。障壁 < 0.6 の海路は海 1 セルだけで、0 年から使える（版 28 でも州の隣接のまま同じ）
      if (p.links.some((l) => owner[l.to] >= 0 && l.barrier < 0.6)) continue;
      // 政体: 地理の条件を満たす候補から、重み（地理・近隣の制度・継承）に比例して選ぶ
      const { kind, cands, chosen, roll: kindRoll } = chooseKind(i, -1, trng);
      // 建国の連鎖は、採用された候補が実際に満たした成立条件（basis）から作り、計算値の段は候補の facts に結ぶ
      const { steps: origin, facts: originFacts } = foundingSteps(i, chosen, kindRoll);
      // 文化: 草原の民は独自の語族、農耕の起源から遠く離れた土地では言葉が分かれる
      if (cultureOf[i] < 0) {
        cultureOf[i] = newCulture(i, year, -1, -1, [
          p.nomadic ? '草原で家畜とともに移動する遊牧民' : '農耕の起源から独立に定住した人々',
          '→ 農耕民とは別の言葉と習慣を持つ',
          '→ 独自の語族の祖になる',
        ]);
      } else {
        const parent = cultures[cultureOf[i]];
        const km = kmBetween(i, parent.origin);
        if (km > CULTURE_SPLIT_KM && year - parent.founded > 300) {
          const fKm = fact(`${parent.name}の故地からの距離`, km, `> ${CULTURE_SPLIT_KM}`, true, 'km');
          const fYrs = fact(`${parent.name}の成立からの年数`, year - parent.founded, '> 300', true, '年');
          const fParent = idFact('分化の元の民族（この州の分化前の民族）', `culture:${parent.id}`, provinceRef(i));
          const chain: Step[] = [
            cE(qt`${sl(parent.name, `culture:${parent.id}`, provinceRef(i), fParent)}の故地から約 ${q(fKm, 'int', -2)} km、${q(fYrs, 'int')} 年の隔たり`),
            mE(`→ 故地から ${CULTURE_SPLIT_KM} km・300 年を超えて離れた土地に国ができると、言葉が分かれるとする（モデルの仮定）`),
            `→ ${p.nomadic ? '草原' : '新しい国'}を核に、新しい民族が生まれる（解釈）`,
          ];
          const nc = newCulture(i, year, parent.family, parent.id, chain);
          // 周囲の同じ文化の州も新しい民族に属する
          cultureOf[i] = nc;
          for (const l of nearLinks[i]) if (cultureOf[l.to] === parent.id && kmBetween(l.to, parent.origin) > CULTURE_SPLIT_KM * 0.8) cultureOf[l.to] = nc;
          record({ year, kind: 'culture', title: `${cultures[nc].name}の成立（${parent.name}から分化）`, chain, facts: [fKm, fYrs, fParent], polities: [], province: i, about: { culture: nc, fromCulture: parent.id } });
        }
      }
      const foundFrom = owner[i];
      const id = newPolity(i, year, kind, origin, -1, cands);
      const foundMoves: ProvinceMove[] = [];
      logSeat(foundMoves, i, foundFrom);
      // 服属しなかった条件（障壁の低い境で既存国家と接していない）も段の依存に結ぶ（ループ 6: 条件の根拠の棚卸し）
      const fNoNb = fact('周囲に障壁の低い既存国家', 0, '= 0', true);
      record({ year, kind: 'found', title: `${polities[id].name}の建国`, chain: [...origin, cE('（障壁の低い境で接する既存の国家はない。あれば、その国に服属する）', fNoNb)], facts: [...chosen.facts, ...originFacts, fNoNb], polities: [id], province: i, moves: foundMoves });
    }

    // ---- 文化の同化と宗教（発生・伝播・国教化）
    {
      // 同化: 支配者の言葉は役所・軍・交易の言葉なので、支配が長いほど広まる（交易の要衝ほど速い）
      for (let i = 0; i < n; i++) {
        const o = owner[i];
        if (o < 0) continue;
        const sc = stateCulture(o);
        if (sc < 0 || cultureOf[i] === sc) continue;
        // 言葉は接触で広がる: 隣に支配者の言葉を話す州がなければ同化は進まない
        if (!P[i].links.some((l) => cultureOf[l.to] === sc && l.kind !== 'sea')) continue;
        if (trng.next() < ASSIMILATION * (1 + 2 * traffic[i]) * (cultureOf[i] < 0 ? 3 : 1)) cultureOf[i] = sc;
      }
      // 宗教の発生
      if (religions.length < MAX_RELIGIONS) {
        for (let i = 0; i < n && religions.length < MAX_RELIGIONS; i++) {
          const p = P[i];
          const springs = religions.filter((r) => r.kind === 'spring').length;
          if (relOf[i] < 0 && p.sanctuary > 0.5 && springs < MAX_SPRING_RELIGIONS && pop[i] > STATE_POP * 0.7 && trng.next() < 0.006) {
            const fS = withMeta(ffact('聖地度（マナの泉）', p.sanctuary, '> 0.5', true), { threshold: 0.5, target: provinceRef(i) });
            const fPopR = withMeta(fact('州の人口', pop[i], `> ${Math.round(STATE_POP * 0.7)}`, true, '人'), { threshold: STATE_POP * 0.7, target: provinceRef(i) });
            const id = newReligion(i, year, 'spring', [
              cF(qt`${regionName(i)}は聖地度 ${q(fS)}（> ${q(fS, 'fixed', 1, { role: 'threshold' })}）: 地脈のマナが地表に噴き出す`),
              cE(qt`→ 人口 ${q(fPopR, 'pop')} の定住地（泉の信仰が生まれる人口の基準 ${q(fPopR, 'pop', 0, { role: 'threshold' })} 超）`),
              '→ 泉のそばでは病が癒え、奇跡が起きると信じられる（推測: 治癒は計算していない）',
              '→ 泉を神の恵みとして祀る巡礼の信仰が生まれる（解釈）',
            ]);
            record({ year, kind: 'religion', title: `${religions[id].name}の成立`, about: { religion: id }, chain: relSteps.get(id)!, facts: [fS, fPopR], subject: RELIGION_SUBJECT[religions[id].kind], polities: owner[i] >= 0 ? [owner[i]] : [], province: i });
          } else if (year >= AXIAL_START && traffic[i] > 0.5 && pop[i] > STATE_POP * 1.5 && trng.next() < (relOf[i] >= 0 ? 0.005 : 0.01)) {
            // 教義は地理と既存の信仰から重みで選ぶ（乾燥地なら一神教、という固定表にしない）。
            // 既存の信仰がある土地では、その改革派として生まれやすい（教義の連続性）
            const par = relOf[i] >= 0 ? relOf[i] : -1;
            const parKind = par >= 0 ? religions[par].kind : null;
            const pastoralShare = (() => { let a = 0, h2 = 0; for (const c of p.cells) { a += eco.agriculture[c]; h2 += eco.pastoral[c]; } return h2 / Math.max(1e-9, a + h2); })();
            // 教義の重みの入力（州の計算値）。文の数はこの計算値から作る
            const I = provinceRef(i);
            const fAridR = withMeta(fact('乾燥度', arid[i]), { target: I });
            const fPastR = withMeta(fact('牧畜の割合（牧畜 / (農耕 + 牧畜)）', pastoralShare), { target: I });
            const fThreatR = withMeta(ffact('魔物の脅威', p.threat), { target: I });
            const fArcR = withMeta(ffact('魔導適性', p.arcane), { target: I });
            const wts: { kind: ReligionKind; geo: number; why: QuantityText | string }[] = [
              { kind: 'river', geo: 1 + (irrigated[i] ? 0.5 : 0), why: '農耕の豊穣を祈る多神教は、前近代の農耕社会で最も多い（地球の宗教史）' },
              { kind: 'sky', geo: 0.3 + 0.8 * arid[i] + 0.6 * pastoralShare, why: qt`乾燥度 ${q(fAridR)}・牧畜の割合 ${q(fPastR)}（牧畜民の天空神の伝統は一神教の土壌の一つ）` },
              { kind: 'war', geo: 2 * p.threat, why: qt`魔物の脅威 ${q(fThreatR)}` },
              { kind: 'arcane', geo: 1.5 * Math.max(0, p.arcane - 0.2), why: qt`魔導適性 ${q(fArcR)}` },
            ];
            const totalW = wts.reduce((acc, x) => acc + x.geo + (x.kind === parKind ? 1.5 : 0), 0);
            const u = trng.next() * totalW;
            let accW = 0;
            let pick = wts[0];
            for (const x of wts) { accW += x.geo + (x.kind === parKind ? 1.5 : 0); if (u < accW) { pick = x; break; } }
            const kind: ReligionKind = pick.kind;
            const pk = (x: (typeof wts)[number]) => (x.geo + (x.kind === parKind ? 1.5 : 0)) / totalW;
            const head = [
              '交易の要衝で、多くの民族と思想が出会う',
              par >= 0 ? `→ 土地の信仰（${religions[par].name}）の改革を説く一派が生まれる（都市の不安や格差は計算していない: 推測）` : '→ 民族を越えた救いを説く教えが生まれる（都市の不安や格差は計算していない: 推測）',
            ];
            const doctrine: Step[] =
              kind === 'sky' ? ['→ 天の唯一神を仰ぎ、契約と律法を重んじる教えになる（聖戦の教義は、異教徒との戦争を重ねたときにだけ育つ）']
              : kind === 'war' ? [cF(qt`→ 魔物の脅威 ${q(fThreatR, 'pct', 0)} の土地`), iF('→ 魔物を討つ武神と英雄を守護聖人として祀る（解釈）')]
              : kind === 'arcane' ? ['→ 世界をマナの原理で説明し、神々より法則を重んじる学派になる']
              : [irrigated[i] ? '→ 大河の氾濫と豊穣の神々を祀る多神教になる（神殿と暦が発達すると考えられる: 推測）' : '→ 季節の雨と豊穣の神々を祀る多神教になる（神殿と暦が発達すると考えられる: 推測）'];
            // 教義ごとの選ばれる確率（計算値）と、重みの式（モデルの規則）を分ける
            const fDoc = wts.map((x) => withMeta(fact(`教義の選ばれる確率: ${RELIGION_KIND[x.kind]}`, pk(x)), { target: I }));
            const parts: (string | QuantityText)[] = ['（教義は重みに比例して選んだ: '];
            wts.forEach((x, k) => parts.push(...(k ? ['・'] : []), qt`${RELIGION_KIND[x.kind]} ${q(fDoc[k], 'pct', 0)}`));
            parts.push('。', pick.why, '）');
            doctrine.push(
              (RELIGION_SUBJECT[kind] === 'fictional' ? cF : cE)(qcat(...parts)),
              mE(`→ モデルの規則: 教義の重み = 豊穣の神々 1（灌漑できれば +0.5）・天空神 0.3 + 0.8 × 乾燥度 + 0.6 × 牧畜の割合・武神 2 × 魔物の脅威・魔導 1.5 × max(0, 魔導適性 − 0.2)${par >= 0 ? '、元の信仰と同じ教義に +1.5' : ''}（仮置き）`),
            );

            const id = newReligion(i, year, kind, [...head, ...doctrine], par);
            record({ year, kind: 'religion', title: `${religions[id].name}の成立`, about: { religion: id }, chain: relSteps.get(id)!, subject: RELIGION_SUBJECT[religions[id].kind], polities: owner[i] >= 0 ? [owner[i]] : [], province: i,
              facts: [fAridR, fPastR, fThreatR, fArcR, ...fDoc] });
          }
        }
      }
      // 伝播: 交易路を通って商人・巡礼者・宣教師が運ぶ。祖霊信仰の土地ほど改宗しやすい
      const prevRel = relOf.slice();
      for (let i = 0; i < n; i++) {
        const r = prevRel[i];
        if (r < 0) continue;
        const theo = owner[i] >= 0 && polities[owner[i]].kind === 'theocracy' ? 1.8 : 1;
        const universal = religions[r].kind === 'spring' ? 0.6 : 1;
        for (const l of nearLinks[i]) {
          const j = l.to;
          if (prevRel[j] === r || P[j].capacity <= 0) continue;
          // 首都は王権と神殿が旧来の信仰を守るので改宗しにくい
          const isCap = owner[j] >= 0 && capital[owner[j]] === j ? 0.25 : 1;
          const pr = RELIGION_SPREAD * (0.15 + traffic[i] + traffic[j]) * (1 - 0.7 * l.barrier) * universal * theo * (prevRel[j] < 0 ? 1.5 : 0.35) * isCap;
          if (trng.next() < pr) {
            // 起点の記録（19 周目）: 値が変わる書き換えだけ（同じターンで既に同じ宗教になっていた州は書き換えても変わらない）
            if (relOf[j] !== r) faithOrigins.push({ year, province: j, religion: r, fromReligion: relOf[j], kind: 'trade', from: i });
            relOf[j] = r;
          }
        }
      }
      // 国教の影響: 国の信仰が領内に広がる
      for (let i = 0; i < n; i++) {
        const o = owner[i];
        if (o < 0) continue;
        const sr = stateReligion(o);
        if (sr >= 0 && relOf[i] !== sr && trng.next() < 0.012) {
          faithOrigins.push({ year, province: i, religion: sr, fromReligion: relOf[i], kind: 'state', from: capital[o], polity: o });
          relOf[i] = sr;
        }
      }
      // 国家の選択による国教化: 領内の多数派の信仰が首都の信仰と違うと、支配層は多数派に合わせて国をまとめようとする
      for (const pol of polities) {
        if (pol.fell !== null || capital[pol.id] < 0) continue;
        const cur = stateReligion(pol.id);
        const byRel = new Map<number, number>();
        let tot = 0;
        for (let i = 0; i < n; i++) {
          if (owner[i] !== pol.id) continue;
          tot += pop[i];
          if (relOf[i] >= 0) byRel.set(relOf[i], (byRel.get(relOf[i]) ?? 0) + pop[i]);
        }
        let topR = -1, topP = 0;
        for (const [r, v] of byRel) if (v > topP) { topP = v; topR = r; }
        const share = tot > 0 ? topP / tot : 0;
        if (topR < 0 || topR === cur || share < 0.5) continue;
        if (trng.next() >= 0.05) continue;
        faithOrigins.push({ year, province: capital[pol.id], religion: topR, fromReligion: relOf[capital[pol.id]], kind: 'adopt', from: -1, polity: pol.id });
        relOf[capital[pol.id]] = topR;
        adoptedAt.set(pol.id, { year, share, from: cur });
      }
      // 国教化（首都の信仰が変わった）
      for (const pol of polities) {
        if (pol.fell !== null) continue;
        const now = stateReligion(pol.id);
        // 次の作業 23 周目: 比べる相手は前のターンの終わりの首都とその宗教（ターンの終わりで控える。下の snapshots.push の直前）。
        // 以前は宗教の段で控えていたため、宗教の段より後に首都が動いた（遷都・中央崩壊・独立・建国）次のターンは首都が違うとみなされ、
        // 国家の選択（adopt の記録）や首都の改宗があっても出来事が出なかった（監査 C63 の echo 2240 年）
        const before = stateRelPrev[pol.id] ?? -1;
        const sameCapital = stateCapPrev[pol.id] === capital[pol.id];
        if (now >= 0 && now !== before && sameCapital && year > pol.founded) {
          const rel = religions[now];
          const ad = adoptedAt.get(pol.id);
          const intended = ad !== undefined && ad.year === year;
          // 次の作業 21 周目: 首都の宗教を決めた起点の記録 = この年の首都の州の最後の記録で、宗教が今の国の宗教と同じもの
          // （出来事が指す記録を決め直す照合 claimAudit.ts auditCapitalConvertChain と同じ規則。見つからなければ −1 で、文は「起点の記録が見つからない」）
          let capK = -1;
          if (!intended) {
            for (let m = faithOrigins.length - 1; m >= 0 && faithOrigins[m].year === year; m--) {
              if (faithOrigins[m].province === capital[pol.id]) { capK = faithOrigins[m].religion === now ? m : -1; break; }
            }
          }
          const capRec = capK >= 0 ? faithOrigins[capK] : null;
          const fShareR = intended ? fact(`領内の人口のうち${rel.name}の割合`, ad.share, '≥ 0.5', true) : null;
          const fPConv = fact('国家が国教を改める確率（10 年あたり）', 0.05);
          // 差し込み値の同定（ループ 11 の P1-1）: 多数派の信仰・その教義（この年）、改める前の首都の信仰（前のターンの終わり）
          const PR = polityRef(pol.id);
          const fMajRel = idFact('領内で最も多い信仰', `religion:${now}`, PR);
          const fMajDoc = idFact('信仰の教義', `doctrine:${rel.kind}`, `religion:${now}`);
          const fCapRelBefore = idFact('首都の信仰（改める前、前のターンの終わり）', `religion:${before}`, PR, year - HISTORY_STEP);
          record(intended
            ? {
                year, kind: 'convert', title: `${pol.name}が${rel.name}を国教に定める`, subject: RELIGION_SUBJECT[rel.kind], about: { religion: now, variant: 'stateFaith' },
                chain: [
                  cE(qt`領内の人口の ${q(fShareR!, 'pct', 0)} が${sl(rel.name, `religion:${now}`, PR, fMajRel)}（${sl(RELIGION_KIND[rel.kind], `doctrine:${rel.kind}`, `religion:${now}`, fMajDoc)}）を奉じ、首都の信仰（${sl(before >= 0 ? religions[before].name : NO_RELIGION_NAMES[0], `religion:${before}`, PR, fCapRelBefore)}）と違う`),
                  mE('→ 支配層が多数派の信仰に合わせて国をまとめようとする（国家の意図としてモデル化: 確率 5%/10 年は仮置き）', fPConv),
                  `→ 首都の神殿を${rel.name}に改め、国教とする`,
                ],
                facts: [fShareR!, fPConv, fMajRel, fMajDoc, fCapRelBefore],
                polities: [pol.id], province: capital[pol.id],
              }
            : {
                year, kind: 'convert', title: `${pol.name}の首都が${rel.name}に改宗`, subject: RELIGION_SUBJECT[rel.kind], about: { religion: now, variant: 'capitalConverts' },
                chain: [
                  // 次の作業 21 周目: 最初の段を起点の記録で書き分ける（記録を読むだけ。乱数・判定・記録の件数は変えない）
                  capitalConvertLead(rel.name, RELIGION_KIND[rel.kind], capRec, capK,
                    (p) => regionLabel(P[p], irrigated[p], lat[p]), (id) => polities[id]?.name ?? `国 #${id}`, capRec?.polity),
                  `→ 首都の住民の信仰が${before >= 0 ? `${religions[before].name}から` : '祖霊・精霊信仰から'}${rel.name}に変わる`,
                  mE('→ 国の宗教は首都の宗教として計算するので、国の宗教も変わる（国家の政策による国教化かは計算していない）'),
                ],
                polities: [pol.id], province: capital[pol.id],
              });
        }
      }
    }

    // ---- 4. 服属: 統治の到達範囲内にある隣の無主の州を取り込む
    const alive = polities.filter((p) => p.fell === null).map((p) => p.id);
    const dists = new Map<number, Map<number, number>>();
    for (const id of alive) dists.set(id, distFrom(id));
    for (const id of alive) {
      const dist = dists.get(id)!;
      for (const [j, d] of dist) {
        const rp = reachOf(id, year);
        if (owner[j] >= 0 || d > rp) continue;
        if (pop[j] < P[j].capacity * FORAGER_FRAC * 0.5) continue;
        const nomadMismatch = P[j].nomadic !== (polities[id].kind === 'horde');
        if (trng.next() < (nomadMismatch ? 0.05 : 0.3) * (1 - d / rp)) {
          // ループ 11 の P1-2: 出来事として記録しない移転も、順番つきで残す
          expansions.push({ year, p: j, from: owner[j], to: id, seq: moveSeq++ });
          owner[j] = id;
        }
      }
    }

    // ---- 5. 戦争: 動機 × 能力 × 機会
    prevPower = lastPower;
    const power = new Map<number, number>();
    for (const id of alive) power.set(id, powerOf(id, dists.get(id)!, year));
    lastPower = power;
    warSpendShare.clear();
    warCrystalOf.clear();
    // 征服の勢いは時とともに冷める（征服者の世代が去る）。戦争の疲弊も戻る（版 32）
    for (const id of alive) {
      momentum[id] *= MOMENTUM_DECAY;
      fatigue[id] = restFatigue(fatigue[id]);
      glory[id] = Math.max(momentum[id], glory[id] * 0.985);
    }
    // 内政の危機（王位継承争い・反乱）: 毎ターン一定確率で起き、20 年ほど国が割れる。版図を広げすぎた国ほど起きやすい
    for (const id of alive) {
      if (polities[id].fell !== null || crisisUntil[id] >= year) continue;
      const dist = dists.get(id)!;
      const over = overextOf(id, dist, year);
      // 勝ち続けている間は、征服者の威信が諸侯をまとめる（勢いが危機を抑える）
      // 征服者の世代が去ると（勢いが征服の記憶より大きく落ちると）、広げた版図をまとめる威信が失われ、危機が起きやすい
      const heir = Math.max(0, glory[id] - momentum[id]);
      if (trng.next() >= CRISIS_RATE * (1 + 1.5 * over) * (1 - 0.5 * Math.min(1, momentum[id])) * (1 + 2 * heir)) continue;
      crisisUntil[id] = year + 2 * HISTORY_STEP;
      // 大国では、継承争いが地方の有力者どうしの内戦になり、国が割れることがある
      const mine = ownedBy(id);
      if (mine.length < LARGE_STATE) continue;
      const rp = reachOf(id, year);
      const rivals = mine.filter((i) => (dist.get(i) ?? Infinity) > rp * 0.5 && pop[i] > STATE_POP * 0.5);
      if (rivals.length === 0) continue;
      diag.crisisLarge++;
      const conq = conqShareOf(id, year);
      const pCivil = civilWarP(over, conq, momentum[id], heir);
      // 版 24: 拠点は分立した国の首都になるので、乾燥気候で水源の根拠がない州は首都の適合度と同じ倍率（ARID_NO_WATER）で不利にする
      const seatScore = (i: number) => pop[i] * (dist.get(i) ?? rp) * seatFactor(i);
      const seat = rivals.reduce((m, i) => (seatScore(i) > seatScore(m) ? i : m), rivals[0]);
      const rollCivil = trng.next();
      const civFactor = FACTOR_BY_ID.W08;
      // 対象: 内戦の前の国（旧支配国）。分立した国・州は記録のときに別の計算値で持つ
      const OLD = polityRef(id);
      const civFacts = [
        withMeta(fact('国の州数', mine.length, `≥ ${LARGE_STATE}`, true, '州'), { target: OLD, threshold: LARGE_STATE }),
        withMeta(fact('統治の到達範囲を超える州の割合（版図の広げすぎ）', over), { target: OLD }),
        withMeta(fact(`${CONQUEST_MEMORY} 年以内に力で奪った州の割合`, conq), { target: OLD }),
        withMeta(fact('征服の勢い（0.2 未満なら +0.1）', momentum[id]), { target: OLD }),
        withMeta(fact('征服の記憶 − 今の勢い（征服者の世代が去った度合い）', heir), { target: OLD }),
        withMeta(fact('内戦の確率', pCivil, '0.1 + 0.6 × 広げすぎ + 0.4 × 征服地 (+0.1) + 0.2 × 世代交代、上限 0.85'), { target: OLD }),
      ];
      const civId = `civ:${year}:${id}`;
      const civReply: DecisionReply | undefined = yield {
        type: 'decision',
        decision: card({
          id: civId, year, kind: 'civilwar', title: `${polities[id].name}の継承争いが内戦になるか`,
          polities: [id], province: seat, p: pCivil, importance: ownedShare([id]), facts: civFacts,
          views: [{ title: `${polities[id].name}の宮廷`, facts: civFacts.slice(0, 3), chain: [
            `${polities[id].name}の王位をめぐって継承争いが起きた`,
            `→ 首都から遠い${regionName(seat)}の有力者が対立する候補を立てる`,
            over > 0.3 ? '→ 版図が広く、首都の命令は地方に届きにくい' : '→ 首都の統制は比較的保たれている',
          ] }],
          options: [
            { key: `civ:${civFactor.cause}`, title: '内戦で国が割れる', factor: civFactor, also: [], cause: civFactor.cause, p: pCivil, facts: civFacts,
              chain: [civFactor.ripple], ripple: [`${regionName(seat)}などを拠点に地方政権が立ち（最大 ${Math.min(5, 2 + Math.floor((over * mine.length) / 15)) - 1} 勢力）、近い州が従う`, `${polities[id].name}の征服の勢いは失われる`] },
            { key: 'none', title: '継承が収まる', factor: null, also: [], cause: null, p: 1 - pCivil, facts: [], chain: [`${polities[id].name}は新しい王のもとにまとまる`], ripple: ['20 年ほど守りが弱まる（危機）'] },
          ],
        }),
      };
      if (civReply ? civReply.key === 'none' : rollCivil > pCivil) continue;
      diag.civilWar++;
      const fCivRoll = withMeta(fact('内戦の乱数（丸めない値）', rollCivil, civReply ? 'カードで決めたので使っていない' : `≤ ${pCivil} で内戦`, civReply ? undefined : true), { target: OLD });
      const origin: Step[] = [
        `${polities[id].name}で王位継承をめぐる争いが起きる（危機の発生は確率のモデル）`,
        cE(qt`→ ${polities[id].name}は ${q(civFacts[0], 'int', 0, { about: OLD })} 州の大国（継承争いの内戦は ${q(civFacts[0], 'int', 0, { role: 'threshold' })} 州以上の国で判定）`),
        cE(qt`→ 版図の ${q(civFacts[1], 'pct', 0)} が統治の到達範囲の外にある`),
        '→ 地方の有力者が独自の兵と財を持つ（解釈）',
        cE(qt`→ 内戦の確率 ${q(civFacts[5])} の判定で${civReply ? '内戦が選ばれた' : '内戦になった'}`, ...(civReply ? [] : [fCivRoll])),
        `→ ${regionName(seat)}の有力者が対立する候補を立てる（解釈）`,
      ];
      // 版図が広すぎる国ほど、多くの地方が同時に自立する（到達範囲の外の州 15 州ごとに 1 勢力、最大 5）
      const parties = Math.min(5, 2 + Math.floor((over * mine.length) / 15));
      const seats = [capital[id], seat, ...pickSeats(rivals, seat, parties - 1).slice(1)];
      const { nids, moves: civMoves } = splitPolity(id, seats, year, origin, '地方政権が立つ', trng);
      const nid = nids[0];
      for (const x of [id, ...nids]) dists.set(x, distFrom(x));
      record({ year, kind: 'civilwar', title: `${polities[id].name}の内戦（${nids.map((x) => polities[x].name).join('・')}の分立）`, chain: origin, polities: [nid, id, ...nids.slice(1)], province: seat,
        split: { from: id, parties: [...nids] }, moves: civMoves,
        ...(civReply ? { decision: { id: civId, key: civReply.key, mode: civReply.mode } } : {}),
        facts: [...civFacts, fCivRoll,
          // 新しく立った国（新国）の一覧と、その国々に移った州の一覧
          withMeta(fact('自立した勢力の数（元の国を除く）', nids.length, '1 + 到達範囲の外の州 15 州ごとに 1、最大 4'), { target: OLD, members: nids.map(polityRef) }),
          withMeta(fact('分立した州', nids.reduce((x, y) => x + ownedBy(y).length, 0), undefined, undefined, '州'), { target: nids.map(polityRef).join(','), members: nids.flatMap((y) => ownedBy(y)).map(provinceRef) })] });
    }
    // 内戦で領土が変わったので、兵力を数え直す（分立した国も含める）
    for (const pl of polities) {
      if (pl.fell !== null) continue;
      if (!dists.has(pl.id)) dists.set(pl.id, distFrom(pl.id));
      power.set(pl.id, powerOf(pl.id, dists.get(pl.id)!, year));
    }
    /** 局地的な兵力比の入力（州 t 付近）。加勢国の兵力は allies に渡す。比の計算は warLocalRatio（保存値からの再計算と同じ関数） */
    const ratioInputs = (a: number, b: number, t: number, barrier: number, allies: readonly number[] = []): WarRatioInputs => {
      const da = dists.get(a)!;
      // 勢いのある軍は遠征に慣れ、現地で兵と糧を集めるので、遠くまで攻め込める
      const ra = reachOf(a, year) * (1 + WAR_RATIO_COEF.momentumReach * momentum[a]);
      return {
        atkPower: power.get(a)!, atkDist: da.get(t) ?? ra * 2, atkReach: ra,
        defPower: power.get(b)!, defDist: dists.get(b)!.get(t) ?? 0, defReach: reachOf(b, year),
        barrier, fortress: P[t].fortress, defenseMult: 1 + effectOf(b).defense * defenseBase(b, t),
        atWar: atWarUntil[b] >= year ? 1 : 0, crisis: crisisUntil[b] >= year ? 1 : 0,
        allyPowers: allies.map((c) => power.get(c)!),
      };
    };
    /** 攻撃側の兵力 / 防衛側の兵力（州 t 付近、加勢なし） */
    const localRatio = (a: number, b: number, t: number, barrier: number) => warLocalRatio(ratioInputs(a, b, t, barrier)).ratio;
    /**
     * 講和の条件: 勝った側が取る州。数は兵力比と戦争目的で決まり（目的が限られていれば少なく）、
     * 取れるのは占領地から続く相手の州のうち、攻撃側の統治の到達範囲の 1.5 倍以内（兵站の届く所）だけ
     */
    const termsBudget = (a: number, ratio: number, goal: MotiveKind) => peaceBudget(ratio, goal, momentum[a]);
    const peaceTerms = (a: number, b: number, t: number, ratio: number, goal: MotiveKind) => {
      const budget = termsBudget(a, ratio, goal);
      const da = dists.get(a) ?? distFrom(a);
      const ra = reachOf(a, year) * (1 + 0.7 * momentum[a]);
      const taken = [t];
      const inSet = new Set([t]);
      let capped = false;
      while (taken.length < budget) {
        let bestJ = -1, bestS = -Infinity;
        for (const i of taken) {
          for (const l of nearLinks[i]) {
            const j = l.to;
            if (owner[j] !== b || inSet.has(j)) continue;
            if (j === capital[b] && ratio < 1.6) continue;
            const d = da.get(j) ?? Infinity;
            if (d > ra * 1.5) { capped = true; continue; }
            let sc = -d / ra - 2 * l.barrier;
            if (goal === 'irredentism' && cultureOf[j] === stateCulture(a)) sc += 3;
            if (goal === 'basin' && P[j].basin === P[capital[a]].basin) sc += 3;
            if ((goal === 'sea' || goal === 'rivermouth') && P[j].coastal) sc += 1;
            if (sc > bestS) { bestS = sc; bestJ = j; }
          }
        }
        if (bestJ < 0) break;
        taken.push(bestJ);
        inSet.add(bestJ);
      }
      return { taken, budget, capped };
    };
    for (const a of trng.shuffle([...alive])) {
      if (polities[a].fell !== null || atWarUntil[a] >= year) continue;
      const myProv = ownedBy(a);
      if (myProv.length === 0) continue;
      const famine = myProv.filter((i) => famineUntil[i] > year);
      const famineShare = famine.reduce((s, i) => s + pop[i], 0) / Math.max(1, myProv.reduce((s, i) => s + pop[i], 0));
      const hasRes = new Set<ResourceType>();
      for (const i of myProv) for (const r of strategic[i]) if (r !== 'manaCrystal' || crystalAvail(i)) hasRes.add(r);
      const hasCoast = myProv.some((i) => P[i].coastal);
      // 魔石の充足率（産業 + 軍事への配分 / 需要）。鉱床があっても足りなければ魔石を求める
      const cb = crystalBook.get(a);
      const crystalSufficiency = cb && cb.dInd + cb.dMil > 0 ? (cb.ind + cb.mil) / (cb.dInd + cb.dMil) : 1;
      const crystalShort = crystalSufficiency < CRYSTAL_SHORT && year >= 100;
      const saltShort = { demand: 0, prod: 0, imported: 0, deficit: 0, ratio: 0 };
      if (salt) {
        for (const i of myProv) {
          saltShort.demand += salt.demand[i];
          saltShort.prod += salt.prod[i];
          saltShort.imported += salt.imported[i];
          saltShort.deficit += salt.deficit[i];
        }
        saltShort.ratio = saltShort.demand > 0 ? saltShort.deficit / saltShort.demand : 0;
      }
      const hasSanct = myProv.some((i) => P[i].sanctuary > 0.5);
      const capBasin = P[capital[a]].basin;

      // 隣接する他国の州ごとに動機を評価
      let best: { t: number; motives: Motive[]; score: number; border: number; kind: string; value: number } | null = null;
      for (const i of myProv) {
        // 攻め先の候補: その年に使える州の隣接（陸路・使える年に達した近海の海路。外洋の航路は使わない）
        for (const l of nearLinks[i]) {
          const t = l.to;
          const b = owner[t];
          if (b < 0 || b === a) continue;
          const motives: Motive[] = [];
          const tp = P[t];
          // 動機の計算値の対象: 攻撃側（自国・領内）・争う州（相手の州）・その組み合わせ
          const onA = (f: Fact) => withMeta(f, { target: polityRef(a) });
          const onT = (f: Fact) => withMeta(f, { target: provinceRef(t) });
          const onAT = (f: Fact) => withMeta(f, { target: `${polityRef(a)},${provinceRef(t)}` });
          const onAB = (f: Fact) => withMeta(f, { target: `${polityRef(a)},${polityRef(b)}` });
          if (famineShare > 0.3 && famineUntil[t] <= year && !polities[a].kind.startsWith('horde')) {
            const fFam = withMeta(fact('凶作の州の人口比', famineShare, '> 0.3', true), { target: polityRef(a) });
            const fNoFam = withMeta(fact('相手の州は凶作でない', 1, '= 1', true), { target: provinceRef(t) });
            // 動機の連鎖は 3 種の段に分ける: 計算した条件（計算値）・モデル上の目的（モデル）・歴史の解釈（解釈・推測）
            motives.push({ kind: 'food', weight: 0.5 + famineShare, facts: [fFam, fNoFam], chain: [
              cE(qt`${polities[a].name}の人口の ${q(fFam, 'pct', 0, { about: polityRef(a) })} を占める州が凶作。隣の${regionName(t)}は凶作でない`, fNoFam),
              iE('→ 民と兵を養えなくなると考えられる（解釈。凶作の州の人口減と徴兵の減少はモデルで計算するが、飢饉の社会的な影響は計算していない）'),
              mE(`→ モデル上の目的: 凶作でない隣の${regionName(t)}（食糧・生存圏）`),
            ] });
          }
          if (polities[a].kind === 'horde' && drought[i] > 0.2 && !tp.nomadic) {
            const fDr = withMeta(fact('国境の州の干ばつ度', drought[i], '> 0.2', true), { target: provinceRef(i), threshold: 0.2 });
            const fFarm = onT(fact('相手の州は農耕地（遊牧適地でない）', 1, '= 1', true));
            motives.push({ kind: 'nomad', weight: 0.6 + drought[i], facts: [fDr, fFarm], chain: [
              cE(qt`国境の${regionName(i)}の干ばつ度 ${q(fDr)}（> ${q(fDr, 'fixed', 1, { role: 'threshold' })}）。隣の${regionName(t)}は農耕地`, fFarm),
              iE('→ 牧草が減り、遊牧民は移動を迫られると考えられる（牧草と家畜の被害は計算していない: 推測）'),
              mE(`→ モデル上の目的: 農耕地帯の${regionName(t)}への南下・略奪（遊牧国家の動機）`),
            ] });
          }
          for (const r of strategic[t]) {
            if (r === 'salt') continue; // 塩は輸入後の不足量で判定する（下）
            if (hasRes.has(r) && !(r === 'manaCrystal' && crystalShort)) continue;
            if (r === 'manaCrystal' && !crystalAvail(t)) continue; // 掘り尽くされた鉱山は奪う価値がない
            // 時代によって必要な資源が変わる: 青銅器時代（〜1500年）は銅と錫、鉄器時代（1000年〜）は鉄
            if ((r === 'tin' || r === 'copper') && year >= BRONZE_END) continue;
            if (r === 'iron' && year < IRON_START) continue;
            if (r === 'manaCrystal') {
              const own = myProv.filter((i) => crystalAvail(i)).length;
              const exhausted = myProv.filter((i) => isDeposit[i] && !crystalAvail(i)).length;
              const fOwn = onA(fact('領内の魔石鉱床の州数（枯渇したものを除く）', own, own === 0 ? '= 0' : undefined, own === 0 ? true : undefined, '州'));
              const fSuff = onA(fact('国の魔石の充足率（産業 + 軍事への配分 / 需要）', crystalSufficiency, `< ${CRYSTAL_SHORT} または鉱床なし`, own === 0 || crystalShort));
              const fExh = onA(own === 0 && exhausted > 0
                ? fact('領内の枯渇した魔石鉱床の州数', exhausted, '≥ 1 かつ掘れる鉱床なし（魔石枯渇に伴う生存圏拡大戦）', true, '州')
                : fact('領内の枯渇した魔石鉱床の州数', exhausted, undefined, undefined, '州'));
              const fTDep = onT(fact('相手の州の魔石鉱床', 1, '= 1', true));
              const fTStock = onT(fact('相手の州の魔石の在庫 / 初期在庫', crystalStock[t] / Math.max(1e-12, crystalInitial[t]), `> ${DEPLETED}`, true));
              motives.push({ kind: 'resource', weight: 0.6, facts: [fOwn, fExh, fSuff, fTDep, fTStock], chain: [
                cF(own === 0 ? (exhausted > 0 ? qt`${polities[a].name}の領内には掘れる魔石の鉱床がない（${q(fExh, 'int')} 州の鉱床は掘り尽くされた）` : `${polities[a].name}の領内には掘れる魔石の鉱床がない`) : qt`${polities[a].name}の魔石は需要の ${q(fSuff, 'pct', 0, { about: polityRef(a) })} しか賄えていない（鉱床 ${q(fOwn, 'int')} 州）`, fOwn, fSuff, fExh),
                // 相手の州の条件（鉱床があり、掘り尽くされていない）も段の依存に結ぶ（ループ 6: 条件の根拠の棚卸し）
                cF(qt`→ 隣の${regionName(t)}には魔石の鉱床があり、在庫は初期の ${q(fTStock, 'pct', 0, { about: provinceRef(t) })}（掘り尽くされていない）`, fTDep),
                mF(`→ 魔石は魔道具の工房（産業）と魔術兵・魔道具の武具（軍事、戦力を最大 +${pct(MIL_BONUS)}）の触媒（モデルの規則）`),
                mF(`→ モデル上の目的: 掘れる魔石の鉱床がある${regionName(t)}`),
              ] });
              break;
            }
            const w = r === 'iron' || r === 'tin' ? 0.5 : 0.3;
            // ループ 12 の P1-1: 鉱床の条件の計算値に、計算した資源の ID（ident）を付ける（差し込み値の資源と照合する）
            const fNoRes = withMeta(fact(`領内の${RESOURCE_INFO[r].name}鉱床の州数`, 0, '= 0', true, '州'), { target: polityRef(a), ident: `resource:${r}` });
            const fHasRes = withMeta(fact(`相手の州の${RESOURCE_INFO[r].name}鉱床`, 1, '= 1', true), { target: provinceRef(t), ident: `resource:${r}` });
            const fEra = onA(fact('年', year, r === 'iron' ? `≥ ${IRON_START}（鉄器時代）` : r === 'tin' || r === 'copper' ? `< ${BRONZE_END}（青銅器時代）` : undefined, true));
            const fResKind = idFact('求める資源（自国の領内に鉱床がなく、相手の州にある資源）', `resource:${r}`, polityRef(a));
            motives.push({ kind: 'resource', weight: w, facts: [fNoRes, fHasRes, fEra, fResKind], chain: [
              cE(qt`${r === 'tin' || r === 'copper' ? '青銅器時代: ' : r === 'iron' ? '鉄器時代: ' : ''}${polities[a].name}の領内には${sl(RESOURCE_INFO[r].name, `resource:${r}`, polityRef(a), fResKind)}の鉱床がなく、隣の${regionName(t)}にはある`, fNoRes, fHasRes, fEra),
              mE(`→ 地球の知見（モデルの仮定）: ${RESOURCE_INFO[r].name}は${r === 'tin' ? '青銅の武具に不可欠' : r === 'iron' ? '鉄の武具・農具に不可欠' : '富と交易の源'}`),
              mE(`→ モデル上の目的: ${RESOURCE_INFO[r].name}の鉱床がある${regionName(t)}（交易で手に入るかは計算していない）`),
            ] });
            break;
          }
          // 塩: 交易路で輸入しても国全体の需要の SALT_SHORT 以上が足りず、相手の州が塩を余らせている産地
          if (salt && saltShort.ratio >= SALT_SHORT && salt.prod[t] > salt.demand[t]) {
            const fSaltRatio = withMeta(fact('輸入後の不足率', saltShort.ratio, `≥ ${SALT_SHORT}`, true), { target: polityRef(a) });
            // 相手の州の余剰も動機の条件: 段の依存に入れ、文の後半の根拠をたどれるようにする（ループ 5 の P0-2）
            const fSaltSurplus = withMeta(fact('相手の州の塩の余剰', salt.prod[t] - salt.demand[t], '> 0', true, 't/年'), { target: provinceRef(t) });
            motives.push({ kind: 'resource', weight: 0.4 * Math.min(2, saltShort.ratio / SALT_SHORT), facts: [
              withMeta(fact('国の塩の需要（t/年）', saltShort.demand), { target: polityRef(a) }),
              withMeta(fact('国内の生産（t/年）', saltShort.prod), { target: polityRef(a) }),
              withMeta(fact('交易路での輸入（t/年）', saltShort.imported), { target: polityRef(a) }),
              withMeta(fact('輸入後の不足量（州ごとの合計、t/年）', saltShort.deficit), { target: polityRef(a) }),
              fSaltRatio,
              fSaltSurplus,
            ], chain: [
              cE(qt`${polities[a].name}は塩の需要の ${q(fSaltRatio, 'pct', 0, { about: polityRef(a) })} を、交易で輸入しても賄えない`),
              cE(qt`隣の${regionName(t)}は塩を年 ${q(fSaltSurplus, 'sep', 0, { about: provinceRef(t) })} t 余らせている（生産 − 州内の需要）`),
              mE('→ 地球の知見（モデルの仮定）: 塩は食料の保存と家畜に不可欠'),
              mE(`→ モデル上の目的: 塩の産地の${regionName(t)}`),
            ] });
          }
          // 河口争奪: 相手の州に海への河口があり、自国のいずれかの州のどこかのセルの水が、その州を通ってその河口から海へ出る場合だけ
          // （州都の経路に限らず、州内の全セルの経路で判定する）
          let up: { prov: number; system: number; through: number[] } | undefined;
          if (tp.seaMouths.length > 0) {
            for (const i of myProv) {
              const d = P[i].drains.find((x) => tp.seaMouths.includes(x.system) && x.through.includes(t));
              if (d) { up = { prov: i, system: d.system, through: d.through }; break; }
            }
          }
          if (up !== undefined) {
            const fMouth = withMeta(fact('相手の州にある海への河口（水系 id）', up.system, '= 自国の上流の州の水系', true), { target: `${polityRef(b)},${provinceRef(t)}` });
            const fUp = withMeta(fact('自国の上流の州（州 id）', up.prov), { target: `${polityRef(a)},${provinceRef(up.prov)}` });
            const fThrough = withMeta(fact('その州の水が相手の州を通って海へ出る', 1, '= 1', true), { target: `${provinceRef(up.prov)},${provinceRef(t)}` });
            motives.push({ kind: 'rivermouth', weight: 0.7, facts: [
              fMouth, fUp, fThrough,
              withMeta(fact('その水系で通る下流の州の数', up.through.length), { target: provinceRef(up.prov), members: up.through.map(provinceRef) }),
            ], chain: [
              cE(`${polities[a].name}の${regionName(up.prov)}の水は、${polities[b].name}領の${regionName(t)}を通って海へ出る（水の経路で計算）`, fMouth, fUp, fThrough),
              iE('→ 河口を押さえた国は、海への出口と川の交易に通行税をかけられると考えられる（通行税・川の交易量は計算していない: 解釈）'),
              mE(`→ モデル上の目的: 流域の出口（河口）の${regionName(t)}`),
            ] });
          } else if (tp.basin >= 0 && tp.basin === capBasin) {
            // 上流・下流の関係は、州の水の経路（州内の全セルの経路）で判定する
            const aUp = myProv.some((i) => P[i].drains.some((x) => x.through.includes(t)));
            const aDown = P[t].drains.some((x) => x.through.some((j) => owner[j] === a));
            const fBasin = onAT(fact('相手の州の水系 = 自国首都の水系', tp.basin, `= ${capBasin}`, true));
            const fAUp = onAT(fact('自国の州の水が相手の州を通って流れる（自国が上流）', aUp ? 1 : 0));
            const fADown = onAT(fact('相手の州の水が自国の州を通って流れる（自国が下流）', aDown ? 1 : 0));
            motives.push({ kind: 'basin', weight: 0.35, facts: [fBasin, fAUp, fADown], chain: [
              cE(`${regionName(t)}は${polities[a].name}の首都と同じ大河の流域にある`, fBasin),
              aUp ? cE(`→ ${polities[a].name}の州の水は${regionName(t)}を通って流れる（${polities[a].name}が上流）`, fAUp)
              : aDown ? cE(`→ ${regionName(t)}の水は${polities[a].name}の州を通って流れる（${polities[a].name}が下流）`, fADown)
              : cE('→ 水の経路で両国の州が直接つながってはいない', fAUp, fADown),
              mE('→ 流域を一国にまとめれば、治水と水運を一体で管理できる（動機のモデル。取水や伐採の影響の大きさは計算していない）'),
              mE(`→ モデル上の目的: 同じ流域の${regionName(t)}`),
            ] });
          }
          if (!hasCoast && tp.coastal) {
            // factから言えるのは「沿岸州がない」こと。港・交易経路・関税は計算していないので、推測として分ける
            const fNoCoast = onA(fact('自国の沿岸州の数', 0, '= 0', true, '州'));
            const fCoastT = onT(fact('相手の州は沿岸', 1, '= 1', true));
            motives.push({ kind: 'sea', weight: 0.5, facts: [fNoCoast, fCoastT], chain: [
              cE(qt`${polities[a].name}の沿岸州は ${q(fNoCoast, 'int', 0, { about: polityRef(a) })} 州（内陸国）。隣の${regionName(t)}は海に面する`, fCoastT),
              iE('→ 自前の港を持てず、海の交易は隣国の港を経由すると推測する（港・交易経路・関税・封鎖は計算していない: 推測）'),
              mE(`→ モデル上の目的: 海に面した${regionName(t)}（海へのアクセス）`),
            ] });
          }
          const relA = stateReligion(a), relB = stateReligion(b);
          /** 国教の同定（ループ 11 の P1-1）: 国教 = 首都の州の宗教（この年）。動機ごとに別の計算値にする（同じ計算値を 2 つの動機に入れない） */
          const relSlot = (x: number, rx: number, short = false) => {
            const f = idFact('国教（首都の州の宗教）', `religion:${rx}`, polityRef(x));
            return { f, s: sl(rx >= 0 ? religions[rx].name : NO_RELIGION_NAMES[short ? 1 : 0], `religion:${rx}`, polityRef(x), f) };
          };
          if (tp.sanctuary > 0.5 && !hasSanct) {
            const infidel = relA >= 0 && relB !== relA;
            const fSan = withMeta(ffact('相手の州の聖地度', tp.sanctuary, '> 0.5', true), { target: provinceRef(t), threshold: 0.5 });
            const fOwnSan = onA(fact('自国の聖地の数', 0, '= 0', true));
            const fInfidel = onAB(fact('国教が異なる（= 1 なら重み 0.6）', infidel ? 1 : 0));
            const sA = relSlot(a, relA), sB = relSlot(b, relB, true);
            motives.push({ kind: 'sanctuary', weight: infidel ? 0.6 : 0.45, facts: [fSan, fOwnSan, fInfidel, ...(infidel ? [sA.f, sB.f] : [])], chain: [
              cF(qt`${regionName(t)}は聖地度 ${q(fSan)}（> ${q(fSan, 'fixed', 1, { role: 'threshold' })}）の聖地（地脈のマナが噴き出す）で、自国に聖地はない`, fOwnSan),
              iF('→ 聖地を押さえた者が信仰上の正統性を得る（解釈）'),
              ...(infidel ? [cE(qt`→ ${polities[a].name}の国教（${sA.s}）と${polities[b].name}の国教（${sB.s}）は異なる`, fInfidel)] : []),
              mF(`→ モデル上の目的: 聖地の${regionName(t)}${infidel ? '（異教徒の手からの奪還を名目にすると解釈する）' : '（「解放・保護」を名目にすると解釈する）'}`),
            ] });
          }
          if (relA >= 0 && relB !== relA && religions[relA].militant != null) {
            const fMilYear = withMeta(fact('国教が聖戦を説くようになった年', religions[relA].militant!, `異教徒の国との戦争 ${INFIDEL_WARS} 回以上で育つ`, true, '年'), { target: polityRef(a) });
            const fOtherRel = withMeta(fact('相手の国教が異なる', 1, '= 1', true), { target: `${polityRef(a)},${polityRef(b)}` });
            const sA = relSlot(a, relA), sB = relSlot(b, relB);
            const fDocA = idFact('信仰の教義', `doctrine:${religions[relA].kind}`, `religion:${relA}`);
            motives.push({ kind: 'holy', weight: 0.3, facts: [fMilYear, fOtherRel, sA.f, sB.f, fDocA], chain: [
              cE(qt`${polities[a].name}の国教 ${sA.s}（${sl(RELIGION_KIND[religions[relA].kind], `doctrine:${religions[relA].kind}`, `religion:${relA}`, fDocA)}）は、${q(fMilYear, 'int')} 年から異教徒との戦いを説く`),
              cE(qt`→ 隣の${polities[b].name}は${sB.s}を奉じる（国教が異なる）`, fOtherRel),
              iE('→ 聖職者が聖戦を呼びかけると考えられる（推測）'),
              mE(`→ モデル上の目的: 異教徒の${polities[b].name}の討伐（聖戦）`),
            ] });
          }
          const ca = stateCulture(a);
          if (ca >= 0 && cultureOf[t] === ca && stateCulture(b) !== ca) {
            const fSameCul = withMeta(fact('相手の州の民族 = 自国の支配民族', cultureOf[t], `= ${ca}`, true), { target: `${polityRef(a)},${polityRef(b)},${provinceRef(t)}` });
            const fOtherCul = onAB(fact('相手国の支配民族が異なる', 1, '= 1', true));
            const cb = stateCulture(b);
            const fCulT = idFact('州の住民の民族', `culture:${ca}`, provinceRef(t));
            const fCulB = idFact('支配民族（首都の州の民族）', `culture:${cb}`, polityRef(b));
            motives.push({ kind: 'irredentism', weight: 0.35, facts: [fSameCul, fOtherCul, fCulT, fCulB], chain: [
              cE(qt`${regionName(t)}には${sl(cultures[ca].name, `culture:${ca}`, provinceRef(t), fCulT)}が住むが、${polities[b].name}（${sl(cb >= 0 ? cultures[cb].name : NO_CULTURE_NAMES[0], `culture:${cb}`, polityRef(b), fCulB)}の国）の支配下にある`, fSameCul, fOtherCul),
              iE('→ 言葉と習慣を同じくする同胞の土地とみなされると解釈する'),
              mE(`→ モデル上の目的: 同胞の住む${regionName(t)}（民族の統一を名目にすると解釈する）`),
            ] });
          }
          if (traffic[t] > 0.5) {
            const rank = Array.from(traffic).filter((v) => v > traffic[t]).length + 1;
            const fTraffic = withMeta(fact('相手の州の交易量（世界最大 = 1）', traffic[t], '> 0.5', true), { target: provinceRef(t) });
            const fRank = withMeta(fact('交易量の順位', rank, undefined, undefined, '位'), { target: provinceRef(t) });
            motives.push({ kind: 'trade', weight: 0.2 + (traffic[t] - 0.5), facts: [fTraffic, fRank], chain: [
              cE(qt`${regionName(t)}は交易路の要衝（通行量は世界で ${q(fRank, 'int')} 番目）`, fTraffic),
              // 関税・傭兵・艦隊・官僚制の個々の機構は計算していない。交易の富（wealth）が兵力に掛かることだけがモデルにある
              iE(`→ 動機の解釈（以下の機構は個別に計算していない）: ${tp.coastal || tp.riverMouth ? '港を通る船から関税・通行税が入り' : '街道を通る隊商から関所の通行税が入り'}、その富で傭兵や艦隊を養い、統治を遠くまで広げられると考えられる。モデルで計算するのは、交易の富が兵力に掛かる係数だけ`, fTraffic),
              mE(`→ モデル上の目的: ${polities[b].name}の要衝の${regionName(t)}`),
            ] });
          }
          const pa = power.get(a)!, pb = power.get(b)!;
          if (l.barrier < 0.15 && l.kind !== 'sea' && pb > pa * 0.6 && pb < pa * 1.6) {
            // 比べるのは総合軍事力 powerOf（人口・尚武・兵站・富・飢饉・忠誠）。軍備そのものは計算していないので
            // 「軍備増強」とは呼ばず、「総合軍事力が前期（10 年前）比で伸びた」とだけ言う
            const prevB = prevPower.get(b);
            const growth = prevB ? pb / prevB : NaN;
            const buildup = growth >= ARMAMENT_GROWTH;
            const fBar = withMeta(fact('国境の障壁', l.barrier, '< 0.15', true), { target: `${polityRef(a)},${polityRef(b)}` });
            const fPow = withMeta(fact('相手の総合軍事力 / 自国の総合軍事力', pb / pa, '0.6〜1.6', true), { target: `${polityRef(b)},${polityRef(a)}` });
            const fGrowth = withMeta(fact('相手の総合軍事力の前期比（人口・尚武・兵站・富・飢饉・忠誠の合成）', Number.isFinite(growth) ? growth : NaN, `≥ ${ARMAMENT_GROWTH} なら「伸長」`, Number.isFinite(growth) ? buildup : undefined), { target: polityRef(b) });
            const facts = [fBar, fPow, fGrowth];
            // 計算した条件（障壁・総合軍事力）・歴史の解釈（先制の意図）・モデル上の目的を別の段にする（ループ 4 の P1-5）
            motives.push({ kind: 'security', weight: buildup ? 0.35 : 0.25, facts, chain: buildup
              ? [
                  cE(`${polities[a].name}と${polities[b].name}の間は障壁の小さい国境（山も川もない）`, fBar),
                  cE(qt`→ 総合軍事力は拮抗している（相手 / 自国 = ${q(fPow)}）`),
                  cE(qt`→ ${polities[b].name}の総合軍事力（人口・富などを含む）が前のターンの ${q(fGrowth, 'fixed', 2, { about: polityRef(b) })} 倍に伸びた`),
                  iE('→ 先に攻められれば守りきれないため、その伸長を脅威とみなすと推測する（相手の意図・軍備そのものは計算していない: 推測）'),
                  mE(`→ モデル上の目的: 伸長する隣国${polities[b].name}への先制攻撃（安全保障）`),
                ]
              : [
                  cE(qt`${polities[a].name}と${polities[b].name}の間は障壁が小さく、戦力が拮抗（総合軍事力の比 ${q(fPow)}）`, fBar),
                  iE('→ どちらも先に攻められれば守りきれないと考えられる（安全保障のジレンマ。相手の意図は計算していない: 解釈）'),
                  mE(`→ モデル上の目的: 隣国${polities[b].name}への先制攻撃（安全保障）`),
                ] });
          }
          if (momentum[a] >= MOMENTUM_MOTIVE) {
            // 征服の勢い: 連勝した君主と軍は次の征服を求め、勝ち馬に乗る諸侯・傭兵が集まる（正のフィードバック）
            const fMomA = onA(withMeta(fact('征服の勢い（勝つたびに増え、10 年ごとに ×0.94）', momentum[a], `≥ ${MOMENTUM_MOTIVE}`, true), { threshold: MOMENTUM_MOTIVE }));
            motives.push({ kind: 'conquest', weight: 0.2 + 0.5 * momentum[a], facts: [
              fMomA,
              onA(fact('兵力への上乗せ（1 + 勢い）', 1 + momentum[a])),
            ], chain: [
              cE(qt`${polities[a].name}の征服の勢いは ${q(fMomA, 'fixed', 2, { about: polityRef(a) })}（征服の動機になる基準 ${q(fMomA, 'fixed', 2, { role: 'threshold' })} 以上）`),
              mE('→ モデルの規則: 征服の勢いは勝つたびに増え、10 年ごとに ×0.94 で冷める（仮置き）'),
              mE('→ モデルの規則: 兵力に (1 + 征服の勢い) を掛け、勢いのある軍は遠くまで攻め込める（到達範囲を広げる。係数は仮置き）'),
              iE('→ 戦利品と名声で兵が集まり、軍は勝つことに慣れていると解釈する（兵の募集・士気は個別に計算していない）'),
              mE(`→ モデル上の目的: 隣の${polities[b].name}への版図の拡大（征服の勢い）`),
            ] });
          }
          if (motives.length === 0) continue;
          const score = motives.reduce((s, m) => s + m.weight, 0);
          if (score < 0.4) continue;
          // 勝ち目の見積もり（動機があっても勝てない相手は攻めない）
          const est = localRatio(a, b, t, l.barrier);
          const value = score * smoothstep(0.7, 1.8, est);
          if (!best || value > best.value) best = { t, motives, score, border: l.barrier, kind: l.kind, value };
        }
      }
      if (!best || best.score < 0.4) continue;
      diag.warMotive++;

      // 能力と機会
      const t = best.t;
      const b = owner[t];
      const db = dists.get(b) ?? distFrom(b);
      void db;
      // 勢力均衡: 攻撃側が突出していれば、B の他の隣国が加勢する
      const allies: number[] = [];
      // 地域の勢力均衡: A と、A に接する国々の合計兵力のうち A が 4 割を超えると、周辺が警戒して加勢する
      const aNeighbors = new Set<number>();
      for (const i of myProv) for (const l of nearLinks[i]) if (owner[l.to] >= 0 && owner[l.to] !== a) aNeighbors.add(owner[l.to]);
      let regional = power.get(a)!;
      for (const c of aNeighbors) regional += power.get(c) ?? 0;
      if (power.get(a)! > regional * 0.4) {
        const bNeighbors = new Set<number>();
        for (const i of ownedBy(b)) for (const l of nearLinks[i]) if (owner[l.to] >= 0 && owner[l.to] !== a && owner[l.to] !== b) bNeighbors.add(owner[l.to]);
        for (const c of bNeighbors) {
          const touchesA = ownedBy(c).some((i) => nearLinks[i].some((l) => owner[l.to] === a));
          if (touchesA && power.get(c)! < power.get(a)!) {
            if (trng.next() > 0.6) continue; // 同盟は確実ではない（自国の都合・距離）
            allies.push(c);
          }
        }
      }
      // 局地的な兵力比: 入力を保存し、同じ関数で計算する（保存値から再計算できる）
      const rIn = ratioInputs(a, b, t, best.border, allies);
      const rOut = warLocalRatio(rIn);
      const ratio = rOut.ratio;
      if (ratio < 1.1) continue;
      diag.warRatio++;
      // 同じ信仰の国どうしは教会・神殿が調停し、戦争は起きにくい
      const sameFaith = stateReligion(a) >= 0 && stateReligion(a) === stateReligion(b);
      // 開戦確率: 動機を共通因果にまとめ（同じ共通因果は最大値だけ）、その圧力のロジスティック関数 × 機会（兵力比）× 調停
      const groups = groupByCause(best.motives);
      const pressure = causePressure(groups);
      const pPressure = logistic(pressure, WAR_LOGISTIC.mid, WAR_LOGISTIC.slope);
      const pStart = pPressure * smoothstep(1.1, 1.9, ratio) * (sameFaith ? 0.55 : 1);
      const rollStart = trng.next();
      const pWin = winProbability(ratio);
      // 分岐点: 共通因果ごとに 1 枚（最大 4 枚）+「開戦しない」。確率は開戦確率を共通因果の圧力の比で分ける
      const warOptions: DecisionOption[] = groups.slice(0, 4).map((gr) => ({
        key: `war:${gr.cause}`,
        title: `${MOTIVE_AIM[gr.motives[0].kind](motiveSubject(gr.motives[0]))}: ${polities[b].name}と開戦`,
        factor: gr.factors[0],
        also: gr.factors.slice(1),
        cause: gr.cause,
        p: pStart * (gr.weight / groups.slice(0, 4).reduce((x, y) => x + y.weight, 0)),
        facts: gr.motives[0].facts,
        chain: stepTexts(gr.motives[0].chain),
        ripple: [
          `勝つ見込み ${pct(pWin)}（兵力比 ${ratio.toFixed(2)}）。勝てば${regionName(t)}から続く州を最大 ${termsBudget(a, ratio, gr.motives[0].kind)} 州得る（兵站の届く範囲だけ）${ratio > 2.2 ? '。小国なら併合もありうる' : ''}`,
          `負ければ${polities[a].name}の人口が 3% 減る。戦時は魔石の消費が ${WAR_MULT} 倍`,
          ...(useWarCost ? [`勝っても${polities[a].name}の人口・富・備蓄の魔石が減る（兵力が拮抗し、相手が大きく、首都から遠く、戦争が続くほど多い）`] : []),
          ...(useIntegration ? [`取った州の税と兵は、初めは ${pct(IG.start)} しか届かず、年月をかけて戻る`] : []),
          gr.factors[0].ripple,
        ],
      }));
      warOptions.push({
        key: 'none', title: '開戦しない', factor: null, also: [], cause: null, p: 1 - pStart, facts: [], chain: [`${polities[a].name}は${polities[b].name}への攻撃を見送る`],
        ripple: ['国境の緊張は残り、動機は次のターンも評価される'],
      });
      const decisionFacts = [
        fact('共通因果の圧力（同じ共通因果は最大値だけ）', pressure, groups.map((gr) => `${CAUSE_NAME[gr.cause]} ${gr.weight.toFixed(2)}`).join(' + ')),
        fact('圧力のロジスティック関数', pPressure, `1 / (1 + exp(−${WAR_LOGISTIC.slope} × (圧力 − ${WAR_LOGISTIC.mid})))`),
        fact('局地的な兵力比（攻撃側 / 防衛側・加勢込み）', ratio, '1.1〜1.9 で機会が 0 → 1', ratio >= 1.1),
        fact('同じ国教（教会の調停で開戦確率 ×0.55）', sameFaith ? 1 : 0),
        fact('開戦確率', pStart),
      ];
      const reply: DecisionReply | undefined = yield {
        type: 'decision',
        decision: card({
          id: `war:${year}:${a}:${b}:${t}`, year, kind: 'war', title: `${polities[a].name}が${polities[b].name}（${regionName(t)}）を攻めるか`,
          polities: [a, b], province: t, p: pStart, importance: ownedShare([a, b]), options: warOptions, facts: decisionFacts,
          views: warViews(a, b, t, best, groups, ratio, pWin, allies, hasRes, year),
        }),
      };
      const chosen = reply ? warOptions.find((o) => o.key === reply.key) : undefined;
      // 自動・ランダムのときも、カードに示した確率どおりに 1 枚を引く: 開戦の乱数をカードの確率の累積に当てる
      // （乱数 ≤ 開戦確率なら開戦で、どの共通因果のカードかは区間で決まる。引く乱数は 1 つなので、起きる・起きないは従来と同じ）
      const drawn = chosen ?? drawCard(warOptions, rollStart);
      if (drawn.key === 'none') continue;
      diag.warStart++;
      // 選ばれた（引かれた）共通因果の動機を先頭（主な動機）にする
      if (drawn.cause) {
        const head = groups.find((gr) => gr.cause === drawn.cause)!.motives;
        best.motives = [...head, ...best.motives.filter((m) => !head.includes(m))];
      }

      // 戦争の結果
      const rollWin = trng.next();
      const win = rollWin < pWin;
      atWarUntil[a] = year + HISTORY_STEP;
      atWarUntil[b] = year + HISTORY_STEP;
      const taken: number[] = [];
      let annexed = false;
      let annexRest = 0;
      let annexList: number[] = [];
      const annexPowerRatio = (power.get(b) ?? 0) / Math.max(1e-12, power.get(a) ?? 0);
      const goal = best.motives[0].kind;
      let terms = { taken: [] as number[], budget: 0, capped: false };
      const momentumBefore = momentum[a];
      const submitted: number[] = [];
      const warMoves: ProvinceMove[] = [];
      /** 州の人口を keep 倍にして、減った人数を返す */
      const cut = (i: number, keep: number) => { const before = pop[i]; pop[i] *= keep; return before - pop[i]; };
      let field = 0, beaten = 0;
      let warCost: WarCostRecord | undefined;
      // 勝った側の費用（次の作業 50 周目、版 32。warCost.ts）: 戦前の領土・人口・備蓄で決め、州と備蓄が移る前に引く
      if (useWarCost) {
        const own = [ownedBy(a), ownedBy(b)], people = own.map((ps) => ps.reduce((x, i) => x + pop[i], 0));
        const winner = win ? a : b, k = win ? 0 : 1, reach = reachOf(winner, year);
        const x = {
          ratio: win ? ratio : 1 / ratio, winnerPeople: people[k], loserPeople: people[1 - k],
          // 争う州は勝った側の領土か隣の州なので届く。届かない記録なら遠さの上限にする
          days: dists.get(winner)!.get(t) ?? WC.farMax * reach, reach, fatigue: fatigue[winner],
        };
        const size = warCostSize(x), share = warCostShares(size);
        let lost = 0;
        for (const i of own[k]) if (i !== t) lost += cut(i, 1 - share.people);
        const want = share.crystalYears * MIL_DEMAND * x.winnerPeople, have = reserveOf.get(winner) ?? 0, crystal = Math.min(have, want);
        if (crystal > 0) {
          reserveOf.set(winner, have - crystal);
          ledger.usedMil += crystal;
          warCrystalOf.set(winner, (warCrystalOf.get(winner) ?? 0) + crystal);
        }
        warSpendShare.set(winner, 1 - (1 - (warSpendShare.get(winner) ?? 0)) * (1 - share.wealth));
        warCost = { ...x, winner, size, people: lost, wealthShare: share.wealth, crystal, crystalWant: want, field: 0, beaten: 0 };
        fatigue[a] += WC.fatigueAdd;
        fatigue[b] += WC.fatigueAdd;
      }
      if (win) {
        terms = peaceTerms(a, b, t, ratio, goal);
        for (const i of terms.taken) { moveTo(warMoves, i, a); seized(i); taken.push(i); conqueredAt[i] = year; foughtAt[i] = year; foughtBy[i] = a; field += cut(i, i === t ? 0.85 : 0.92); }
        const bLeft = ownedBy(b);
        if (ratio > 2.2 && bLeft.length > 0 && (bLeft.length <= ANNEX_MAX_PROVINCES || power.get(b)! < power.get(a)! * 0.25)) {
          // 併合: 抗戦をあきらめた支配層が臣従し、全土が編入される
          for (const i of bLeft) { moveTo(warMoves, i, a); seized(i); taken.push(i); conqueredAt[i] = year; }
          annexed = true;
          annexRest = bLeft.length;
          annexList = bLeft;
        }
        // 勢い: 勝つたびに増える（取った州が多いほど大きい）。負けた側の勢いは失われる
        momentum[a] = Math.min(MOMENTUM_MAX, momentum[a] + 0.2 + 0.06 * Math.sqrt(taken.length));
        momentum[b] *= 0.5;
        // 服属: 勢いのある勝者のまわりの小国は、攻められる前に臣従する
        if (momentum[a] >= 0.5) {
          const near = new Set<number>();
          for (const i of taken) for (const l of nearLinks[i]) { const c = owner[l.to]; if (c >= 0 && c !== a && c !== b) near.add(c); }
          for (const c of near) {
            if (polities[c].fell !== null) continue;
            const cp = ownedBy(c);
            const pc = power.get(c) ?? 0;
            if (cp.length > ANNEX_MAX_PROVINCES || pc >= power.get(a)! * 0.12 * (1 + momentum[a])) continue;
            const pSub = 0.3 * momentum[a];
            const rollSub = trng.next();
            if (rollSub >= pSub) continue;
            const subMoves: ProvinceMove[] = [];
            for (const i of cp) { moveTo(subMoves, i, a); seized(i); conqueredAt[i] = year; }
            polities[c].fell = year;
            capital[c] = -1;
            submitted.push(c);
            // 服属した国の魔石の備蓄は、領土とともに勝者の国へ移る（次の作業 49 周目、版 31。版 30 までは誰のものにもならず帳簿に残っていた）
            const handedReserve = options.crystalV30 ? undefined : reserveOf.get(c) ?? 0;
            if (handedReserve !== undefined) {
              ledger.captured += handedReserve;
              reserveOf.set(a, (reserveOf.get(a) ?? 0) + handedReserve);
              reserveOf.set(c, 0);
            }
            diag.submit++;
            // 対象: 勝者（宗主になる国）・服属した小国とその州
            const W = polityRef(a), S = polityRef(c);
            const fMom = withMeta(fact('勝者の征服の勢い', momentum[a], '≥ 0.5', true), { target: W, threshold: 0.5 });
            const fCp = withMeta(fact('小国の州数', cp.length, `≤ ${ANNEX_MAX_PROVINCES}`, true), { target: S, members: cp.map(provinceRef) });
            const fPc = withMeta(fact('小国の兵力 / 勝者の兵力', pc / power.get(a)!, `< 0.12 × (1 + 勢い) = ${(0.12 * (1 + momentum[a])).toFixed(2)}`, true), { target: `${S},${W}` });
            const fPSub = withMeta(fact('服属の確率（0.3 × 勢い）', pSub), { target: `${S},${W}` });
            const fRollSub = withMeta(fact('服属の乱数（丸めない値）', rollSub, `< ${pSub.toFixed(3)} で服属`, true), { target: `${S},${W}` });
            record({ year, kind: 'annex', title: `${polities[c].name}が${polities[a].name}に服属`, polities: [a, c], province: cp[0], chain: [
              cE(qt`${polities[a].name}の征服の勢い ${q(fMom, 'fixed', 2, { about: W })}（服属が起きる基準 ${q(fMom, 'fixed', 1, { role: 'threshold' })} 以上）`),
              cE(qt`→ 隣の小国${polities[c].name}（${q(fCp, 'int', 0, { about: S })} 州）は、兵力が${polities[a].name}の ${q(fPc, 'pct', 0)} しかない`),
              mE(`→ モデルの規則: 勝者の勢いが 0.5 以上のとき、${ANNEX_MAX_PROVINCES} 州以下で兵力が勝者の 0.12 × (1 + 勢い) 倍未満の隣の小国は、確率 0.3 × 勢い で服属する（仮置き）`),
              cE(qt`→ 服属の確率 ${q(fPSub)} の判定で服属した`, fRollSub),
              '→ 攻め滅ぼされる前に臣従し、領土ごと従う（解釈。旧王家の処遇は計算していない: 推測）',
            ], facts: [fMom, fCp, fPc, fPSub, fRollSub], outcome: { winner: a, loser: c, gained: [...cp], how: 'submit' }, moves: subMoves, ...(handedReserve !== undefined && { capturedReserve: handedReserve }) });
          }
        }
      } else {
        for (const i of ownedBy(a)) beaten += cut(i, 0.97);
        momentum[a] *= 0.4;
        momentum[b] = Math.min(MOMENTUM_MAX, momentum[b] + 0.05);
      }
      if (win) diag.warWin++;
      diag.transfers.push(taken.length);
      field += cut(t, 0.95);
      if (warCost) Object.assign(warCost, { field, beaten });
      const motives = best.motives;
      // 計算値は対象ごとに分ける（攻撃側 a・防衛側 b・争う州 t・加勢した国）。文は計算値から作る
      const A = polityRef(a), B = polityRef(b), T = provinceRef(t);
      const AB = `${A},${B}`, ABT = `${A},${B},${T}`;
      const barrierName = best.kind === 'plain' ? '平原' : best.kind === 'mountain' ? '山脈' : best.kind === 'river' ? '大河' : best.kind === 'wilds' ? '魔境' : best.kind === 'desert' ? '砂漠' : best.kind === 'forest' ? '密林' : '海';
      // 局地的な兵力比の入力（保存値から warLocalRatio で比を再計算できる）
      const fIn = {
        atkPower: withMeta(fact('兵力比の入力: 攻撃側の兵力（国全体）', rIn.atkPower), { target: A }),
        atkDist: withMeta(fact('兵力比の入力: 攻撃側の首都から争う州までの統治距離', rIn.atkDist), { target: `${A},${T}` }),
        atkReach: withMeta(fact('兵力比の入力: 攻撃側の実効の到達範囲（勢い込み）', rIn.atkReach), { target: A, formula: `到達範囲 × (1 + ${WAR_RATIO_COEF.momentumReach} × 勢い)` }),
        defPower: withMeta(fact('兵力比の入力: 防衛側の兵力（国全体）', rIn.defPower), { target: B }),
        defDist: withMeta(fact('兵力比の入力: 防衛側の首都から争う州までの統治距離', rIn.defDist), { target: `${B},${T}` }),
        defReach: withMeta(fact('兵力比の入力: 防衛側の到達範囲', rIn.defReach), { target: B }),
        // ループ 12 の P1-1: 障壁の計算値に、境の地形の ID（ident）を付ける（差し込み値の地形と照合する）
        barrier: withMeta(fact(`兵力比の入力: 国境の障壁（${barrierName}）`, rIn.barrier), { target: T, ident: `border:${best.kind}` }),
        fortress: withMeta(fact('兵力比の入力: 争う州の砦', rIn.fortress), { target: T }),
        defenseMult: withMeta(fact('政体による防衛の係数（防衛側）', rIn.defenseMult), { target: `${B},${T}`, formula: '1 + 係数 × 争う州の尚武か遊牧民との境の砦' }),
        atWar: withMeta(fact('兵力比の入力: 防衛側は別の戦争の最中', rIn.atWar), { target: B }),
        allies: allies.map((c, k) => withMeta(fact(`兵力比の入力: 加勢国の兵力（加勢の ${k + 1} 番目）`, rIn.allyPowers[k]), { target: polityRef(c) })),
      };
      const fCrisis = withMeta(fact('相手は王位継承の危機', rIn.crisis), { target: B });
      const fAtk = withMeta(fact('争う州での攻撃側の兵力（兵站の減衰後）', rOut.atk), { target: `${A},${T}`, formula: `攻撃側の兵力 × exp(−距離 / (実効の到達範囲 × ${WAR_RATIO_COEF.reachAtk}))` });
      const fDef = withMeta(fact('争う州での防衛側の防衛力', rOut.defense), { target: `${B},${T}`, formula: '防衛側の兵力 × 兵站 × 障壁 × 砦 × 政体の防衛係数 × 戦時中 × 継承の危機（係数はモデルの規則の段）' });
      const fAllyF = withMeta(fact('加勢の係数', rOut.allyFactor), { target: allies.length ? allies.map(polityRef).join(',') : B, formula: `1 + Σ 加勢国の兵力 × ${WAR_RATIO_COEF.ally} / max(1, 防衛力)` });
      const fWRatio = withMeta(fact('局地的な兵力比（攻撃側 / 防衛側。防衛側の加勢と双方の兵站の減衰を含む）', ratio, '≥ 1.1', true, '倍'), {
        target: ABT, formula: '争う州での攻撃側の兵力 / max(1, 防衛力) / 加勢の係数',
      });
      const ratioInputFacts = [fIn.atkPower, fIn.atkDist, fIn.atkReach, fIn.defPower, fIn.defDist, fIn.defReach, fIn.barrier, fIn.fortress, fIn.defenseMult, fIn.atWar, fCrisis, ...fIn.allies, fAtk, fDef, fAllyF];
      const milA = milBonusFacts('攻撃側', milUseOf(a), A);
      const milB = milBonusFacts('防衛側', milUseOf(b), B);
      const fMilUseA = withMeta(ffact('軍事への魔石の配分の充足率（攻撃側）', milUseOf(a)), { target: A });
      const fMilUseB = withMeta(ffact('軍事への魔石の配分の充足率（防衛側）', milUseOf(b)), { target: B });
      const dmA = demonMilFacts('攻撃側', demonMilOf(a), A), dmB = demonMilFacts('防衛側', demonMilOf(b), B);
      // 対象は加勢を受けた防衛側、加勢した国は一覧（members）
      const fAllies = withMeta(fact('加勢した国', allies.length, undefined, undefined, 'か国'), { target: B, members: allies.map(polityRef) });
      const fPWin = withMeta(fact('攻撃側の勝利確率', pWin), { target: ABT, formula: '兵力比² / (1 + 兵力比²)' });
      const fRollWin = withMeta(fact('勝敗の乱数（丸めない値）', rollWin, `< ${pWin}（勝利確率）で攻撃側の勝利`, win), { target: ABT });
      const fMomBefore = withMeta(fact('攻撃側の征服の勢い（戦前）', momentumBefore), { target: A });
      const fBudget = win ? withMeta(fact('講和で取れる州の上限', terms.budget, undefined, undefined, '州'), { target: A, formula: `max(1, round((1 + 1.6 × log2 兵力比) × 目的の倍率 ${GOAL_MULT[goal]} × (1 + 0.5 × 勢い)))` }) : null;
      const fCapped = win ? withMeta(fact('兵站の届かない州を講和の候補から除いた', terms.capped ? 1 : 0), { target: AB }) : null;
      // 講和で獲得・併合で追加・総数を別の計算値にする（州 ID の一覧つき）。文はこの 3 つの値から作る
      const tf = win ? peaceTransferFacts(terms.taken, annexList, A) : null;
      const fSubmitted = withMeta(fact('勝ちの勢いで服属した国', submitted.length, undefined, undefined, 'か国'), { target: A, members: submitted.map(polityRef) });
      const nameOf = (m: string) => polities[Number(m.split(':')[1])].name;
      // 差し込み値の同定（ループ 11 の P1-1）: 主な動機（戦争目的）・副次の動機・争う州の国境の地形
      const fGoal = idFact('戦争目的（主な動機）', `motive:${goal}`, A);
      const fSubMotives = motives.slice(1).map((m) => idFact('副次の動機', `motive:${m.kind}`, A));
      const fBorder = idFact('国境の地形（争う州の、攻撃側との境で最も越えやすい境）', `border:${best.kind}`, T);
      // 開戦の判定（動機の重みの合計・開戦確率・乱数）も段に結ぶ（ループ 6: 条件の根拠の棚卸し）
      const fScore = withMeta(fact('動機の重みの合計', best.score, '≥ 0.4', true), { target: A, threshold: 0.4 });
      const fPStart = withMeta(fact('開戦確率', pStart), { target: ABT });
      // 勝った側の費用（版 32）。年代記の段には書かず、計算値として残す（合否の条件はない）
      const costFacts: Fact[] = [];
      if (warCost) {
        const c = warCost, W = polityRef(c.winner), L = polityRef(win ? b : a);
        costFacts.push(
          withMeta(fact('戦費: 費用の大きさ（互角・同じ規模・首都での戦い・疲弊なしで 1）', c.size), { target: `${W},${L},${T}`, formula: `2 / (1 + 兵力比²) × min(1, 人口比) × (1 + min(${WC.farMax}, 日数 / 到達範囲)) × (1 + 疲弊)。兵力比 = 勝った側 / 負けた側、人口比 = 負けた側 / 勝った側（次の 4 つの値）` }),
          // 守りきった国では、上の「局地的な兵力比」（攻撃側 / 防衛側）の逆数になる（50 周目の P2-1）
          withMeta(fact('戦費: 勝った側 / 負けた側の兵力比（争った州で）', c.ratio, undefined, undefined, '倍'), { target: `${W},${L},${T}`, formula: win ? '局地的な兵力比（攻撃側 / 防衛側）と同じ' : '1 / 局地的な兵力比（攻撃側 / 防衛側）' }),
          withMeta(fact('戦費: 負けた側 / 勝った側の人口比（戦争の前。1 を超える分は数えない）', c.winnerPeople > 0 ? c.loserPeople / c.winnerPeople : 0, undefined, undefined, '倍'), { target: `${W},${L}` }),
          withMeta(fact(`戦費: 勝った側の首都から争った州までの日数 / 統治の到達範囲（${WC.farMax} を超える分は数えない）`, c.days / c.reach), { target: `${W},${T}` }),
          withMeta(fact('戦費: 勝った側の疲弊（この戦争の前）', c.fatigue), { target: W, formula: `戦争 1 回ごとに +${WC.fatigueAdd}、10 年ごとに ×${WC.fatigueKeep}` }),
          withMeta(fact('戦費: 勝った側が失った人口（争った州と取った州を除く）', c.people, undefined, undefined, '人'), { target: W, formula: `戦前からの州の人口 × min(${WC.peopleMax}, ${WC.people} × 費用の大きさ)` }),
          withMeta(fact('戦費: 勝った側の富から引く割合（その年の終わり）', c.wealthShare), { target: W, formula: `min(${WC.wealthMax}, ${WC.wealth} × 費用の大きさ)` }),
          withMeta(ffact('戦費: 勝った側が備蓄から使った魔石', c.crystal, undefined, undefined, 'マナ'), { target: W, formula: `min(備蓄, 軍事の平時の需要 × ${WC.crystalYears} 年 × 費用の大きさ)` }),
          withMeta(fact('争った州と取られた州で失われた人口', c.field, undefined, undefined, '人'), { target: win ? L : `${W},${T}` }),
        );
        if (!win) costFacts.push(withMeta(fact('攻めて敗れた国が失った人口', c.beaten, undefined, undefined, '人'), { target: L }));
      }
      const fRollStart = withMeta(chosen
        ? fact('開戦の乱数（丸めない値。カードで決めたので使っていない）', rollStart)
        : fact('開戦の乱数（丸めない値）', rollStart, `≤ 開戦確率 ${pStart} で開戦。カードの確率を積み上げた区間で、どのカードかが決まる`, true), { target: ABT });
      const chain: Step[] = [
        ...motives[0].chain,
        // 副次の動機も計算した条件（動機の計算値）に結ぶ（ループ 6: 条件の根拠の棚卸し）
        ...motives.slice(1).map((m, k) => (m.facts.length ? cE(qt`（加えて: ${sl(MOTIVE_INFO[m.kind].name, `motive:${m.kind}`, A, fSubMotives[k])}。条件は動機の根拠の計算値）`, ...m.facts) : `（加えて: ${MOTIVE_INFO[m.kind].name}）`)),
        // ループ 12 の P1-1: 「加勢はない」も加勢した国の計算値（0 か国）に結ぶ（段の依存に入れる）
        cE(warRatioQ(polities[b].name, regionName(t), fWRatio, sl(barrierName, `border:${best.kind}`, T, fBorder), fAllies), ...ratioInputFacts, fAllies),
        mE(`→ ${WAR_RATIO_RULE}`),
        ...(milUseOf(a) > 0 || milUseOf(b) > 0 ? [cF(milStepQ(polities[a].name, polities[b].name, milA.rate, milB.rate), fMilUseA, fMilUseB), mF(`→ モデルの規則: 戦時は魔石の消費が ${WAR_MULT} 倍になり、備蓄を使う（仮置き）`)] : []),
        ...(dmA.magic.value > 0 || dmB.magic.value > 0 ? [cF(demonMilStepQ(polities[a].name, polities[b].name, dmA.rate, dmB.rate), dmA.magic, dmB.magic), mF(`→ モデルの規則: 魔族の魔法は魔石を使わず、領内のマナで補充される（上限は魔石を需要どおり使う人の ${DEMON_MAGIC_CAP} 倍。仮置き）`)] : []),
        ...(rIn.crisis ? [cE(`機会: ${polities[b].name}は王位継承の危機にある（防衛力の係数はモデルの規則の段）`, fCrisis)] : []),
        // 国名は加勢した国の計算値（members）と同じ一覧から書く
        ...(allies.length ? [cE(`勢力均衡: ${fAllies.members!.map(nameOf).join('・')}が${polities[b].name}に加勢`, fAllies), `→ ${polities[a].name}の膨張を恐れたと考えられる（解釈）`] : []),
        cE(qt`→ 動機の重みの合計 ${q(fScore)}（開戦を検討する基準 ${q(fScore, 'fixed', 1, { role: 'threshold' })} 以上）。開戦確率 ${q(fPStart)} の判定で${chosen ? '開戦が選ばれた' : '開戦した'}`, ...(chosen ? [] : [fRollStart])),
        cE(qt`→ 攻撃側の勝利確率 ${q(fPWin)} の判定で${win ? `${polities[a].name}が勝利` : `${polities[b].name}が防衛に成功`}`, fRollWin),
        ...(tf ? [cE(peaceQ(tf, polities[b].name, fBudget!, terms.capped, sl(MOTIVE_INFO[goal].name, `motive:${goal}`, A, fGoal)), tf.peace, tf.annex, tf.total, fBudget!, fCapped!)] : []),
        // ループ 11 の P1-1: 「勝ちの勢いに押され」（勢い → 服属の因果）は文に書かない。計算した事実（同じターンの勝利の後に服属した国）と、
        // 服属の確率が勝者の勢いで決まるモデルの規則を別の段にする（服属の判定そのものは同じ年の「服属」の記録）
        ...(submitted.length ? [
          cE(`→ 勝利の後、同じターンに服属した国: ${fSubmitted.members!.map(nameOf).join('・')}（服属先は${polities[a].name}。判定は同じ年の「服属」の記録）`, fSubmitted),
          mE(`→ モデルの規則: 勝者の征服の勢いが 0.5 以上なら、隣の小国は確率 0.3 × 勢い で服属する（勝つたびに勢いが増える。仮置き）`),
        ] : []),
      ];
      const warEventId = record({
        year, kind: 'war', title: `${polities[a].name}・${polities[b].name}戦争（${MOTIVE_INFO[motives[0].kind].name}）`,
        chain, polities: [a, b, ...allies], province: t, motives: motives.map((m) => m.kind), success: win,
        roles: { attacker: a, defender: b, province: t, allies: [...allies] },
        // 勝敗と移転の向き: 攻撃側が勝てば防衛側の州が攻撃側へ移る（講和 + 併合）。防衛に成功すれば州は移らない
        outcome: win ? { winner: a, loser: b, gained: [...terms.taken, ...annexList], how: 'war' } : { winner: b, loser: a, gained: [], how: 'war' },
        moves: warMoves,
        evidence: motives.map((m) => ({ kind: m.kind, weight: m.weight, facts: m.facts })),
        ...(chosen && reply ? { decision: { id: `war:${year}:${a}:${b}:${t}`, key: chosen.key, mode: reply.mode } } : {}),
        facts: [
          fScore,
          withMeta(fact('共通因果の圧力（同じ共通因果は最大値だけ）', pressure), { target: A, formula: groups.map((gr) => `${CAUSE_NAME[gr.cause]} ${gr.weight.toFixed(2)}`).join(' + ') }),
          fWRatio, fAllies, ...ratioInputFacts, milA.rate, milB.rate, milA.share, milB.share, fMilUseA, fMilUseB,
          withMeta(fact('政体による徴兵の係数（攻撃側）', effectOf(a).levy), { target: A }),
          withMeta(fact('政体による徴兵の係数（防衛側）', effectOf(b).levy), { target: B }),
          withMeta(fact('同じ国教（教会の調停で開戦確率 ×0.55）', sameFaith ? 1 : 0), { target: AB }),
          fPStart,
          fRollStart,
          withMeta(fact(`${chosen ? '選ばれた' : '乱数で引いた'}カード: ${drawn.title}（共通因果: ${drawn.cause ? CAUSE_NAME[drawn.cause] : '—'}）の確率`, drawn.p), { target: A }),
          fPWin, fRollWin, fMomBefore,
          ...(win ? [fBudget!, fCapped!, tf!.peace, tf!.annex, tf!.total] : []),
          ...(submitted.length ? [fSubmitted] : []),
          fGoal, ...fSubMotives.filter((_, k) => motives[k + 1].facts.length), fBorder,
          // 魔族の魔法（優先度 1b）: 使ったときだけ（使わない戦争の記録は版 16 と同じ形）
          ...(dmA.magic.value > 0 || dmB.magic.value > 0 ? [dmA.magic, dmB.magic, dmA.rate, dmB.rate] : []),
          ...costFacts,
        ],
        ...(warCost && { warCost }),
      });
      // 聖戦の教義: 異教徒の国との戦争を重ねた宗教は、戦いを信仰で正当化する教えを育てうる（教義は戦争の結果であって前提ではない）
      for (const [x, y] of [[a, b], [b, a]] as const) {
        const rx = stateReligion(x), ry = stateReligion(y);
        if (rx < 0 || rx === ry) continue;
        infidelWars[rx]++;
        const rel = religions[rx];
        if (rel.militant != null || infidelWars[rx] < INFIDEL_WARS) continue;
        const pMil = MILITANT_P[rel.kind];
        const uMil = trng.next();
        if (uMil >= pMil) continue;
        rel.militant = year;
        const relRef = `religion:${rx}`;
        const fWars = withMeta(fact('異教徒の国との戦争の回数（この宗教を国教とする国の合計）', infidelWars[rx], `≥ ${INFIDEL_WARS}`, true, '回'), { target: relRef });
        const fPMil = withMeta(fact(`聖戦の教義が育つ確率（${RELIGION_KIND[rel.kind]}、異教徒との戦争 1 回あたり）`, pMil, '武神 0.1 / 天空神 0.05 / 泉 0.01 / 多神教・魔導 0.002（仮置き）'), { target: relRef });
        const fUMil = withMeta(fact('乱数（丸めない値）', uMil, `< ${pMil}`, true), { target: relRef });
        const fMilRel = idFact('異教徒の国と戦った国々の国教', relRef, relRef);
        record({ year, kind: 'religion', title: `${rel.name}が聖戦を説くようになる`, about: { religion: rx, variant: 'militant' }, subject: RELIGION_SUBJECT[rel.kind], polities: [x], province: capital[x] >= 0 ? capital[x] : t, chain: [
          cE(qt`${sl(rel.name, relRef, relRef, fMilRel)}を奉じる国は、異教徒の国と ${q(fWars, 'int')} 回戦った`),
          cE(`→ 聖戦の教義が育つ確率の判定で、教えが育った`, fPMil, fUMil),
          '→ 戦いを信仰で正当化し、戦死者を殉教者とする教えが育つ（解釈）',
          '→ 以後、異教徒の国への戦争の動機（聖戦）になりうる',
        ], facts: [fWars, fPMil, fUMil, fMilRel] });
      }
      // 首都を失った国は遷都、領土がなくなれば滅亡
      if (owner[capital[b]] !== b) {
        const rest = ownedBy(b);
        if (rest.length === 0) {
          // 版 29: 失った首都の州を出来事に記録する（判定・乱数には使わない。HistEvent.lostCapital）
          const lostCapital = capital[b];
          polities[b].fell = year;
          capital[b] = -1;
          // 滅びた国の魔石の備蓄は、首都を落とした国が奪う（次の作業 24 周目: 奪った量を出来事に記録する。判定・乱数には使わない）
          const capturedReserve = reserveOf.get(b) ?? 0;
          ledger.captured += capturedReserve;
          reserveOf.set(a, (reserveOf.get(a) ?? 0) + (reserveOf.get(b) ?? 0));
          reserveOf.set(b, 0);
          const A = polityRef(a), B = polityRef(b), T = provinceRef(t);
          const fRatio = withMeta(fact('局地的な兵力比（攻撃側 / 防衛側・加勢込み）', ratio, '> 2.2', ratio > 2.2), { target: `${A},${B},${T}` });
          // 講和で獲得・併合で追加・総数（戦争の記録と同じ値・同じ一覧）
          const tfA = peaceTransferFacts(terms.taken, annexList, A);
          const fRest = withMeta(fact('講和の後に残った州（併合の条件の判定）', annexRest, `≤ ${ANNEX_MAX_PROVINCES}、または兵力が勝者の 25% 未満`, annexRest <= ANNEX_MAX_PROVINCES || annexPowerRatio < 0.25, '州'), { target: B, members: annexList.map(provinceRef) });
          const fPow = withMeta(fact('敗者の兵力 / 勝者の兵力（戦前）', annexPowerRatio, '< 0.25', annexPowerRatio < 0.25), { target: `${B},${A}` });
          const fLeft = withMeta(fact('首都を失った後の残りの領土', 0, '= 0', true, '州'), { target: B });
          const fCapBy = withMeta(fact('首都を占領した国（攻撃側）', 1, '= 1', true), { target: `${B},${A}` });
          record(annexed
            ? { year, kind: 'annex', title: `${polities[a].name}が${polities[b].name}を併合（同年の戦争の講和）`, chain: [
                cE(qt`${polities[b].name}は同年の戦争で${polities[a].name}に敗れる（兵力比 ${q(fRatio)} 倍）`),
                cE(qt`→ 講和で ${q(tfA.peace, 'int')} 州を失い、残りは ${q(tfA.annex, 'int')} 州（移転は計 ${q(tfA.total, 'int')} 州）`, fRest),
                mE(`→ 併合の規則（兵力比 > 2.2 で、残りが ${ANNEX_MAX_PROVINCES} 州以下か兵力が勝者の 25% 未満なら全土を編入）の条件を満たし、モデル上併合される`, fRatio, fRest, fPow),
                iE('→ これ以上の抗戦は続けられないと支配層が判断したと考えられる（抗戦の能力そのものは計算していない: 解釈）', fRest),
                '→ 残りの領土も明け渡す（旧王家の処遇は計算していない: 推測）',
              ], facts: [fRatio, tfA.peace, tfA.annex, tfA.total, fRest, fPow], polities: [a, b], province: t,
                outcome: { winner: a, loser: b, gained: [...terms.taken, ...annexList], how: 'peaceAnnex' },
                // 同じ年の戦争の講和の移転の二重記録（ループ 9 の P0: 年・題・州の類似ではなく ID で結ぶ）
                transferOf: warEventId, lostCapital, capturedReserve }
            : { year, kind: 'fall', title: `${polities[b].name}の滅亡`, chain: [
                // ループ 7 の P1-3: 段ごとに主語（対象）を書き、条件の計算値の対象と合わせる（占領 = 負けた側と勝った側、残りの領土 = 負けた側）
                cE(`${polities[b].name}は${polities[a].name}に首都を奪われる`, fCapBy),
                cE(`→ ${polities[b].name}には残る領土がない`, fLeft),
              ], facts: [fCapBy, fLeft], polities: [b, a], province: t,
                outcome: { winner: a, loser: b, gained: [], how: 'fall' }, lostCapital, capturedReserve });
        } else {
          diag.capitalLost++;
          // 次の作業 8 周目: 残る州で首都の適合度の最も高い州へ移す（版 21 までは人口の最も多い州）
          const newBest = bestOf(suitOf(b, rest))!;
          const newCap = newBest.province;
          // 大国が首都を失うと、中央の権威が崩れて地方の有力者がそれぞれ自立することがある（群雄割拠）
          const db = distFrom(b);
          const over = overextOf(b, db, year);
          const conq = conqShareOf(b, year);
          const pCollapse = rest.length >= 6 ? Math.min(COLLAPSE_P_MAX, 0.2 + 0.4 * over + 0.3 * conq + (crisisUntil[b] >= year ? 0.3 : 0)) : 0;
          const rollCol = pCollapse > 0 ? trng.next() : 1;
          if (rollCol < pCollapse) {
            diag.collapse++;
            const m = Math.min(4, 1 + Math.floor(rest.length / 6));
            const seats = pickSeats(rest, newCap, m);
            // 対象: 首都を失った国（旧支配国 B）・占領した国（A）・地方政権の拠点の州
            const OLD = polityRef(b);
            const fCapLost = withMeta(fact(`首都（${regionName(capital[b])}）を${polities[a].name}が占領`, 1, '= 1', true), { target: `${OLD},${polityRef(a)},${provinceRef(capital[b])}` });
            const fRestC = withMeta(fact('首都陥落後に残った州', rest.length, '≥ 6', true, '州'), { target: OLD, members: rest.map(provinceRef) });
            const fPCol = withMeta(fact('中央崩壊の確率', pCollapse, '0.2 + 0.4 × 広げすぎ + 0.3 × 征服地 (+0.3 危機)、上限 0.9'), { target: OLD });
            const fRollCol = withMeta(fact('中央崩壊の乱数（丸めない値）', rollCol, `< ${pCollapse.toFixed(3)} で崩壊`, true), { target: OLD });
            const fSeats = withMeta(fact('並び立った地方政権（元の国の残りを含む）', seats.length), { target: OLD, members: seats.map(provinceRef) });
            const origin: Step[] = [
              cE(qt`${polities[b].name}の首都が${polities[a].name}に落ちる（残る州 ${q(fRestC, 'int')}）`, fCapLost),
              cE(qt`→ 中央崩壊の確率 ${q(fPCol)} の判定で崩壊した`, fRollCol),
              mE(`→ モデルの規則: 中央崩壊は首都を失い 6 州以上が残った国で、確率 0.2 + 0.4 × 広げすぎ + 0.3 × 征服地（継承の危機なら +0.3、上限 ${COLLAPSE_P_MAX}）。地方政権の数 = min(4, 1 + floor(残る州 / 6))（仮置き）`),
              '→ 王権と官僚の中枢を失い、地方の総督・有力者に命令が届かなくなる（解釈）',
              cE(qt`→ ${q(fSeats, 'int')} の地方政権が並び立つ（元の国の残りを含む）`),
            ];
            const { nids, moves: colMoves } = splitPolity(b, seats, year, origin, '地方政権が立つ', trng);
            for (const x of [b, ...nids]) { dists.set(x, distFrom(x)); power.set(x, powerOf(x, dists.get(x)!, year)); }
            record({ year, kind: 'collapse', title: `${polities[b].name}の中央崩壊（${nids.map((x) => polities[x].name).join('・')}の分立）`, chain: origin, polities: [b, a, ...nids], province: newCap,
              split: { from: b, parties: [...nids] }, moves: colMoves, facts: [
              fCapLost, fRestC,
              withMeta(fact('統治の到達範囲を超える州の割合', over), { target: OLD }),
              withMeta(fact(`${CONQUEST_MEMORY} 年以内に力で奪った州の割合`, conq), { target: OLD }),
              withMeta(fact('継承の危機の最中', crisisUntil[b] >= year ? 1 : 0), { target: OLD }),
              fPCol, fRollCol, fSeats,
              withMeta(fact('分立した新しい国', nids.length, undefined, undefined, 'か国'), { target: OLD, members: nids.map(polityRef) }),
            ] });
          } else {
            // 次の作業 5 周目: 崩壊しなかった国の遷都を年代記に記録する（記録の追加だけ。乱数・首都の選び方・州の所有は変えない）。
            // 以前は記録がなく、成立と同じターンに首都を失った国では「成立後最初の記録で首都が起源の州でない」経緯が追えなかった
            const OLD = polityRef(b);
            const oldCap = capital[b];
            const fCapLost = withMeta(fact(`首都（${regionName(oldCap)}）を${polities[a].name}が占領`, 1, '= 1', true), { target: `${OLD},${polityRef(a)},${provinceRef(oldCap)}` });
            const fRestR = withMeta(fact('首都陥落後に残った州', rest.length, undefined, undefined, '州'), { target: OLD, members: rest.map(provinceRef) });
            const fPColR = pCollapse > 0 ? withMeta(fact('中央崩壊の確率', pCollapse, '0.2 + 0.4 × 広げすぎ + 0.3 × 征服地 (+0.3 危機)、上限 0.9'), { target: OLD }) : null;
            const fRollColR = pCollapse > 0 ? withMeta(fact('中央崩壊の乱数（丸めない値）', rollCol, `≥ ${pCollapse.toFixed(3)} で崩壊しない`, true), { target: OLD }) : null;
            const fNewCap = withMeta(fact('遷都先の州の首都適合度（首都陥落後に残った州で最大）', newBest.total), { target: `${OLD},${provinceRef(newCap)}` });
            const fNewPop = withMeta(fact('遷都先の州の人口', pop[newCap], undefined, undefined, '人'), { target: `${OLD},${provinceRef(newCap)}` });
            capital[b] = newCap;
            record({ year, kind: 'relocate', relocation: 'lost', title: `${polities[b].name}の遷都（${regionName(newCap)}へ）`, polities: [b, a], province: newCap, chain: [
              cE(qt`${polities[b].name}の首都が${polities[a].name}に落ちる（残る州 ${q(fRestR, 'int')}）`, fCapLost),
              ...(fPColR && fRollColR
                ? [cE(qt`→ 中央崩壊の確率 ${q(fPColR)} の判定で崩壊しなかった`, fRollColR)]
                : [mE('→ モデルの規則: 中央崩壊は首都を失い 6 州以上が残った国でだけ判定する（残る州が少ないので判定しない。仮置き）')]),
              mE(`→ モデルの規則: 首都を失って崩壊しなかった国は、残る州のうち首都の適合度（水源・気候・港・地形・マナ・魔石・人口・交易・中心への近さの重み付き和。乾燥気候で水源の根拠がなければ ×${ARID_NO_WATER}。重みは政体で変わる。仮置き）の最も高い州へ首都を移す`),
              cE(`→ ${regionName(newCap)}に遷都する`, fNewCap),
            ], facts: [fCapLost, fRestR, ...(fPColR && fRollColR ? [fPColR, fRollColR] : []), fNewCap, fNewPop] });
          }
        }
      }
    }

    // ---- 5b. 慣性つきの遷都（次の作業 8 周目）: RELOCATE_EVERY 年ごとに、国内で最も値の高い州（適合度 × 保有年数の割引 − 遷都の費用）が
    // 今の首都の据え置きの値（適合度 × (1 + STAY_BONUS)）を上回り、今の首都を STAY_MIN_YEARS 年以上保っていれば遷都する。乱数は使わない
    if (year % RELOCATE_EVERY === 0) {
      for (const id of alive) {
        if (polities[id].fell !== null || capital[id] < 0) continue;
        const cap = capital[id];
        // このターンに首都が動いた（記録の首都と違う）・首都を失った国は判定しない
        if (owner[cap] !== id || capSnap[id] !== cap) continue;
        const mine = ownedBy(id);
        if (mine.length < 2) continue;
        const held = (i: number) => (heldOwner[i] === id ? year - heldSince[i] : 0);
        const bal = relocationBalance(suitOf(id, mine), cap, held, (i) => kmBetween(cap, i), year - capSince[id]);
        if (!bal || !bal.move || !bal.candidate) continue;
        const c = bal.candidate;
        const dest = c.score.province;
        const OLD = polityRef(id), CUR = `${OLD},${provinceRef(cap)}`, DST = `${OLD},${provinceRef(dest)}`;
        const fCur = withMeta(fact('今の首都の首都適合度', bal.current.total), { target: CUR });
        const fStay = withMeta(fact(`据え置きの値（今の首都の適合度 × ${1 + STAY_BONUS}）`, bal.stay), { target: CUR });
        const fDest = withMeta(fact('遷都先の州の首都適合度（国内で遷都の値が最大の州）', c.score.total), { target: DST, members: mine.map(provinceRef) });
        const fHeld = withMeta(fact('遷都先の州を保有した年数（ターンの終わりの記録）', c.held, undefined, undefined, '年'), { target: DST });
        const fHold = withMeta(fact('保有年数の割引', c.hold, `${HOLD_MIN} + ${1 - HOLD_MIN} × min(1, 保有年数 / ${HOLD_FULL_YEARS})`), { target: DST });
        const fKm = withMeta(fact('旧首都から遷都先までの距離', c.km, undefined, undefined, 'km'), { target: `${OLD},${provinceRef(cap)},${provinceRef(dest)}` });
        const fCost = withMeta(fact('遷都の費用', c.cost, `${MOVE_COST_BASE} + ${MOVE_COST_KM} × min(1, 距離 / 2000 km)`), { target: `${OLD},${provinceRef(cap)},${provinceRef(dest)}` });
        const fValue = withMeta(fact('遷都先の値（適合度 × 保有年数の割引 − 遷都の費用）', c.value, `> ${bal.stay.toFixed(3)}（据え置きの値）`, true), { target: DST, threshold: bal.stay });
        const fCapYears = withMeta(fact('今の首都を首都にしてからの年数（ターンの終わりの記録）', bal.capitalYears, `≥ ${STAY_MIN_YEARS}`, true, '年'), { target: CUR, threshold: STAY_MIN_YEARS });
        const pn = polities[id].name;
        // 題の呼び名は段の州 ID の結び付けに積まない（次の作業 9 周目: 旧首都と遷都先の呼び名が同じとき、題で積んだ遷都先の ID が
        // 最初の段の旧首都の呼び名と重なり一意に結べなくなっていた。文は変わらない）
        const destLabel = regionLabel(P[dest], irrigated[dest], lat[dest]);
        record({ year, kind: 'relocate', relocation: 'chosen', title: `${pn}の遷都（${destLabel}へ）`, polities: [id], province: dest, chain: [
          cE(qt`${pn}の首都${regionName(cap)}の首都適合度 ${q(fCur, 'fixed', 3)}、据え置きの値 ${q(fStay, 'fixed', 3)}`, fCur, fStay),
          cE(qt`→ ${regionName(dest)}の首都適合度 ${q(fDest, 'fixed', 3)}・保有 ${q(fHeld, 'int')} 年の割引 ×${q(fHold, 'fixed', 2)}・遷都の費用 ${q(fCost, 'fixed', 3)}（旧首都から約 ${q(fKm, 'int', -1)} km）`, fKm),
          cE(qt`→ 遷都先の値 ${q(fValue, 'fixed', 3)} が据え置きの値 ${q(fValue, 'fixed', 3, { role: 'threshold' })} を上回る`),
          cE(qt`→ 今の首都を首都にしてから ${q(fCapYears, 'int')} 年（遷都の判定は ${q(fCapYears, 'int', 0, { role: 'threshold' })} 年以上で行う）`),
          mE(`→ モデルの規則: ${RELOCATE_EVERY} 年ごとに、国内で最も値の高い州（首都の適合度 × 保有年数の割引 − 遷都の費用）が、今の首都の据え置きの値（適合度 × ${1 + STAY_BONUS}）を上回り、今の首都を ${STAY_MIN_YEARS} 年以上保っていれば遷都する（係数は仮置き）`),
          cE(`→ ${regionName(dest)}に遷都する`, fValue),
          '→ 水源・人口・交易の集まる土地へ都を移し、統治と物資の集まりを良くしようとしたと考えられる（遷都の経過・宮廷の議論は計算していない: 解釈）',
        ], facts: [fCur, fStay, fDest, fHeld, fHold, fKm, fCost, fValue, fCapYears] });
        capital[id] = dest;
      }
    }

    // ---- 6. 統治の限界: 首都から遠すぎる州が独立する
    if (year % 50 === 0) {
      for (const id of alive) {
        if (polities[id].fell !== null) continue;
        const dist = distFrom(id);
        const mine = ownedBy(id);
        if (mine.length < 6) continue;
        diag.secCheck++;
        const rp = reachOf(id, year);
        const sc = stateCulture(id), sr = stateReligion(id);
        const alien = (i: number) => cultureOf[i] >= 0 && cultureOf[i] !== sc && relOf[i] !== sr;
        // 遠すぎる州、または言語も信仰も支配層と違い、首都からある程度離れた州
        // 判定は secessionReasons（年代記の文と同じ関数）で行う
        const farOnly = mine.filter((i) => secessionReasons({ distance: dist.get(i), reach: rp, alien: alien(i), pop: pop[i], rebel: false, aridDry: aridWithoutWater(world, map, i) }).length > 0);
        // 征服地の反乱: 近年力で奪った異民族の州は、国が危機にあるか勢いを失うと自治・独立を求めて立つ
        const weak = crisisUntil[id] >= year || momentum[id] < 0.15;
        const revolt = weak ? mine.filter((i) => conqueredAt[i] > year - CONQUEST_MEMORY && cultureOf[i] >= 0 && cultureOf[i] !== sc && i !== capital[id] && pop[i] > secessionPopThreshold(REVOLT_POP, aridWithoutWater(world, map, i))) : [];
        const far = [...new Set([...farOnly, ...revolt])];
        if (far.length === 0) continue;
        diag.secFar++;
        if (revolt.length) diag.revolt++;
        const pSec = secessionP(revolt.length > 0, crisisUntil[id] >= year);
        const rollSec = trng.next();
        // 次の作業 8 周目: 独立の核（新国の首都）は、候補の州のうち人口が最大の州の NUCLEUS_POP 倍以上の州（人口の核の近傍）から、
        // 首都の適合度（分離元の政体の重み）の最も高い州にする（版 21 までは人口の最も多い州）
        const farMaxPop = far.reduce((m, i) => Math.max(m, pop[i]), 0);
        const nucleus = far.filter((i) => pop[i] >= farMaxPop * NUCLEUS_POP);
        const core = bestOf(suitOf(id, nucleus))!.province;
        const rebel = revolt.includes(core);
        const d = dist.get(core);
        const ethnic = alien(core);
        const secFactor = FACTOR_BY_ID[ethnic ? 'EXT-ethnic-secession' : 'F03'];
        // 独立の候補になった条件を、核の州について実際に判定し直す（✓ は値が条件を満たすときだけ）
        // 核の州が通った分岐（エンジンの判定と同じ関数）。年代記の距離の段は、この分岐と閾値から作る
        const coreDry = aridWithoutWater(world, map, core);
        const reasons = secessionReasons({ distance: d, reach: rp, alien: ethnic, pop: pop[core], rebel, aridDry: coreDry });
        const basis = secessionBasis(reasons, d, rp, rebel ? year - conqueredAt[core] : undefined, coreDry);
        const dCore = Number.isFinite(d) ? d! : Infinity;
        const farMet = reasons.includes('distance');
        const alienMet = reasons.includes('identityDistance');
        const weakNow = crisisUntil[id] >= year || momentum[id] < 0.15;
        // 対象: 旧支配国（OLD）・独立の核の州（CORE）。新国は独立の後に別の計算値で持つ
        const OLD = polityRef(id), CORE = provinceRef(core);
        const OC = `${OLD},${CORE}`;
        // 満たしていても核の州が通らなかった分岐（人口が足りないなど）の条件は、文が主張しない参考値として印を付ける
        const fDist = withMeta(fact('首都からの距離', dCore, `> ${thrText(rp * SECESSION_FAR, dCore)}（到達範囲の ${SECESSION_FAR} 倍。遠すぎる州の基準）`, dCore > rp * SECESSION_FAR, '日'), { target: OC, ...(farMet ? {} : { branchUnused: true as const }) });
        const fEthnic = withMeta(fact('民族も信仰も支配層と異なる', ethnic ? 1 : 0, `= 1 なら、距離 > 到達範囲の ${SECESSION_ALIEN} 倍で候補`, ethnic), { target: OC, ...(alienMet ? {} : { branchUnused: true as const }) });
        // 次の作業22周目追補2: 異民族・異教の分岐の距離も、分岐を通らなかったとき（距離は満たしたが州の人口が独立の基準に届かず、
        // 征服地の反乱の分岐で独立した核の州）は fEthnic と同じく文が使わない分岐の参考値にする（版 29 の isekai 1450 年 #834 で、
        // この印だけが欠けて満たした条件がどの段の依存にもない形になっていた。判定・乱数・文は変わらない）
        const fAlienDist = ethnic ? withMeta(fact('首都からの距離（異民族・異教の基準）', dCore, `> ${thrText(rp * SECESSION_ALIEN, dCore)}（到達範囲の ${SECESSION_ALIEN} 倍）`, dCore > rp * SECESSION_ALIEN, '日'), { target: OC, ...(alienMet ? {} : { branchUnused: true as const }) }) : null;
        const fReach = withMeta(fact('統治の到達範囲', rp, undefined, undefined, '日'), { target: OLD });
        // 年数は「核の州が旧支配国に奪われてから」なので、対象は旧支配国と核の州（文はどちらの名前も書く）
        const fYears = rebel ? withMeta(fact(`力で奪われてからの年数`, year - conqueredAt[core], `< ${CONQUEST_MEMORY}`, year - conqueredAt[core] < CONQUEST_MEMORY, '年'), { target: OC }) : null;
        const fCul = rebel ? withMeta(fact('住民の民族が支配層と異なる', cultureOf[core] !== sc ? 1 : 0, '= 1', cultureOf[core] !== sc), { target: OC }) : null;
        const fWeak = rebel ? withMeta(fact('国が継承の危機にあるか、征服の勢いを失っている（勢い < 0.15）', weakNow ? 1 : 0, '= 1', weakNow), { target: OLD }) : null;
        const popRebel = basis.reason === 'conqueredRebellion' && !farMet && !alienMet;
        const fPop = withMeta(fact('州の人口', pop[core], `> ${Math.round(basis.popThreshold)}${popRebel ? '（征服地の反乱の基準）' : ''}${basis.aridDry ? `（乾燥気候で水源の根拠がない州は基準 ÷ ${ARID_NO_WATER}）` : ''}`, pop[core] > basis.popThreshold, '人'), { target: CORE, threshold: basis.popThreshold });
        // 判定の前提（6 州以上の国だけ判定する）。年代記の前提の段の依存にする
        const fStates = withMeta(fact('国の州数', mine.length, '≥ 6', mine.length >= 6, '州'), { target: OLD, threshold: 6 });
        const fReason = withMeta(fact(`独立の分岐（${reasons.map((r) => SECESSION_REASON_NAME[r]).join('・')}）`, reasons.length, '≥ 1', reasons.length > 0, '件'), { target: CORE });
        // ループ 12 の P1-1: 文の「反乱の条件 < 0.15」を比較の式（test）でも記録する（閾値との比較を照合できるように。met は付けない = 判定の条件の計算値は別）
        const fMomSec = withMeta(fact('国の征服の勢い', momentum[id], '< 0.15'), { target: OLD, threshold: 0.15 });
        // 核の州が通った分岐の距離の閾値（到達範囲の丸める前の値 × 倍率）。距離の段の文はこの値から作る
        const fThr = basis.threshold === null ? null : secessionThresholdFact(basis, OLD);
        const coreFacts = [
          fDist, fEthnic, ...(fAlienDist ? [fAlienDist] : []), fReach, ...(fThr ? [fThr] : []),
          ...(rebel ? [fYears!, fCul!, fWeak!, fMomSec] : []),
          fPop, fReason,
        ];
        const secFacts = [
          ...coreFacts,
          withMeta(fact('独立の候補の州（遠すぎる州・征服地の反乱）', far.length, '≥ 1', true, '州'), { target: OLD, members: far.map(provinceRef) }),
          withMeta(fact('そのうち征服地の反乱の候補', revolt.length, undefined, undefined, '州'), { target: OLD, members: revolt.map(provinceRef) }),
          withMeta(fact('独立の確率', pSec, `基準 ${SECESSION_P} + 征服地の反乱 0.2 + 継承の危機 0.15、上限 0.8`), { target: OC }),
        ];
        const secReply: DecisionReply | undefined = yield {
          type: 'decision',
          decision: card({
            id: `sec:${year}:${id}`, year, kind: 'secession', title: `${regionName(core)}が${polities[id].name}から独立するか`,
            polities: [id], province: core, p: pSec, importance: ownedShare([id]), facts: secFacts,
            views: secessionViews(id, core, far, ethnic, d, rp),
            options: [
              { key: `sec:${secFactor.cause}`, title: `${regionName(core)}が独立する`, factor: secFactor, also: [], cause: secFactor.cause, p: pSec, facts: secFacts,
                chain: [secFactor.ripple], ripple: [`${polities[id].name}は遠い州（最大 ${far.length} 州）を失う`, '独立国の政体は、地理の条件・近隣の制度・分離元の制度の継承の重みで選ぶ', '首都は独立した州のうち、新国の政体の重みで首都の適合度が最も高い州に置く（独立の核の州と違うことがある）'] },
              { key: 'none', title: '統治が保たれる', factor: null, also: [], cause: null, p: 1 - pSec, facts: [], chain: [`${polities[id].name}は地方を引き留める`], ripple: ['50 年後にまた独立の判定がある'] },
            ],
          }),
        };
        if (secReply ? secReply.key === 'none' : rollSec > pSec) continue;
        diag.secession++;
        // 連鎖は、核の州が実際に通った分岐（basis.reason）から作る。距離の段の文は secessionDistanceText（閾値と倍率を書く）
        const fP = withMeta(fact('独立の確率', pSec, `基準 ${SECESSION_P} + 征服地の反乱 0.2 + 継承の危機 0.15、上限 0.8`), { target: OC });
        const fRoll = secReply ? null : withMeta(fact('独立の乱数（丸めない値）', rollSec, `≤ ${pSec} で独立`, rollSec <= pSec), { target: OC });
        // 距離の段は、分岐の距離・到達範囲・閾値の計算値から作る（倍率はモデルの規則の段）
        const distQ = secessionDistanceQ(basis, { dist: basis.reason === 'identityDistance' ? fAlienDist! : fDist, reach: fReach, thr: fThr });
        const rule = secessionRuleText(basis);
        const outcome = cE(qt`→ 独立の確率 ${q(fP)} の判定で${secReply ? '独立が選ばれた' : '独立した'}`, ...(fRoll ? [fRoll] : []));
        // 差し込み値の同定（ループ 11 の P1-1）: 核の州の住民の民族・信仰、支配層（旧支配国の首都の州）の民族・信仰（この年の判定の時点）
        const idSlot = (label: string, ref: string, about: string, name: string) => { const f = idFact(label, ref, about); slotFacts.push(f); return { f, s: sl(name, ref, about, f) }; };
        const slotFacts: Fact[] = [];
        const culCore = idSlot('州の住民の民族', `culture:${cultureOf[core]}`, CORE, cultureOf[core] >= 0 ? cultures[cultureOf[core]].name : NO_CULTURE_NAMES[1]);
        const culRule = idSlot('支配民族（首都の州の民族）', `culture:${sc}`, OLD, sc >= 0 ? cultures[sc].name : NO_CULTURE_NAMES[1]);
        const relCore = idSlot('州の住民の信仰', `religion:${relOf[core]}`, CORE, relOf[core] >= 0 ? religions[relOf[core]].name : NO_RELIGION_NAMES[1]);
        const relRule = idSlot('国教（首都の州の宗教）', `religion:${sr}`, OLD, sr >= 0 ? religions[sr].name : NO_RELIGION_NAMES[1]);
        const origin: Step[] = basis.reason === 'conqueredRebellion'
          ? [
              cE(qt`${regionName(core)}は ${q(fYears!, 'int')} 年前に${polities[id].name}に力で奪われた土地（征服地の反乱の分岐）`),
              cE(qt`→ 住民は${culCore.s}で、支配層（${culRule.s}）とは民族が違う`, fCul!),
              crisisUntil[id] >= year
                ? cE(`→ ${polities[id].name}は継承の危機にある`, fWeak!)
                : cE(qt`→ ${polities[id].name}の征服の勢いが ${q(fMomSec, 'fixed', 2, { about: OLD })}（反乱の条件 < ${q(fMomSec, 'fixed', 2, { role: 'threshold' })}）に衰えている`, fWeak!),
              outcome,
              '→ 守りが手薄になった隙に反乱を起こし、自治を取り戻した（反乱の経過は計算していない: 解釈）',
            ]
          : basis.reason === 'identityDistance'
          ? [
              cE(qt`${regionName(core)}の住民は${culCore.s}で${relCore.s}を奉じ、支配層（${culRule.s}・${relRule.s}）とは民族も信仰も違う`, fEthnic),
              mE('→ 民族・信仰の違う州は忠誠が低い（徴税・徴兵の効率 ×0.85〜0.9 とするモデルの仮定）'),
              cE(qcat('→ ', distQ), fAlienDist!),
              mE(`→ ${rule}`),
              outcome,
              '→ 民族として自立した（独立運動の経過は計算していない: 解釈）',
            ]
          : [
              // 距離が到達不能（数で書かない）でも、距離の計算値を依存に入れる
              cE(qcat(`${polities[id].name}の`, distQ), fDist),
              mE(`→ ${rule}`),
              '→ 命令も軍も届くのに時間がかかる（解釈）',
              outcome,
              '→ 地方の有力者が実権を握ったと考えられる（推測）',
            ];
        // 核の州が他の分岐も満たしていれば、それも書く（文を作った分岐は 1 つ。分岐の倍率は名前に入れず、規則の段に書く）
        const others = basis.reasons.slice(1).map((r) => SECESSION_REASON_SHORT[r]);
        // 他の分岐の条件の計算値も依存に入れる（ループ 6: 文の条件をすべて根拠へたどれるように）
        const otherFacts = basis.reasons.slice(1).flatMap((r): Fact[] => r === 'distance' ? [fDist] : r === 'identityDistance' ? [fEthnic, ...(fAlienDist ? [fAlienDist] : [])] : [fYears!, fCul!, fWeak!]);
        if (others.length) origin.splice(origin.length - 1, 0, cE(`（この州は${others.join('・')}の条件も満たしていた）`, fReason, ...otherFacts));
        // 判定の前提（国の州数・核の州の人口）の段を、判定の結果の段の前に置く
        origin.splice(origin.indexOf(outcome), 0, cE(qt`→ 判定の前提: ${polities[id].name}は ${q(fStates, 'int', 0, { about: OLD })} 州の国（${q(fStates, 'int', 0, { role: 'threshold' })} 州以上の国だけ判定）で、核の州の人口 ${q(fPop, 'sep', 0)} 人は基準 ${q(fPop, 'sep', 0, { role: 'threshold' })} 人を上回る`, fReason));
        // 版 26: 乾燥気候で水源の根拠がない核の州は、人口の基準を分立の拠点・首都の適合度と同じ倍率で厳しくした（規則の段）
        if (basis.aridDry) origin.splice(origin.indexOf(outcome), 0, mE(`→ モデルの規則: 乾燥気候で水源の根拠がない州は、独立の候補になる人口の基準を ÷ ${ARID_NO_WATER}（首都の適合度・分立の拠点と同じ倍率。水の乏しい土地の人口は散らばり、一つの政権を立てて保つ力が小さいとする仮定）`));
        // 独立国の政体: 分離元の制度を継承しやすいが、地理と近隣の制度でも変わりうる
        const ck = chooseKind(core, id, trng);
        // 新国の政体の選択（新国の ID はまだないので、新国の首都になる核の州を対象にする）
        const fKindP = withMeta(fact(`政体（${KIND_NAME[ck.kind]}）の選ばれる確率（重み / 合計）`, ck.chosen.p ?? 0), { target: CORE });
        const fKindRoll = withMeta(fact('政体の乱数（丸めない値、重みの累積に当てる）', ck.roll), { target: CORE });
        // 政体・成立理由・分離元の政体も差し込み値として計算値に結ぶ（ループ 11 の P1-1）。新国の ID はまだないので主体は核の州
        const kk: PolityKind = ck.chosen.kind === 'irrigation' ? 'kingdom' : ck.chosen.kind;
        const kb = ck.chosen.basis ?? [];
        const fKindId = idFact('選ばれた政体', `polityKind:${kk}`, CORE);
        const fBasisId = withMeta(fact('政体の成立理由（満たした条件）', kb.length), { target: CORE, members: kb.map((b) => `basis:${b}`), meaning: '同定: 政体の成立理由' });
        const fParentKind = idFact('分離元の政体', `polityKind:${polities[id].kind}`, OLD);
        slotFacts.push(fKindId, fBasisId, fParentKind);
        const basisQ = kb.length ? qcat(...kb.flatMap((b, k) => [...(k ? ['・'] : []), qt`${sl(BASIS_LABEL[b], `basis:${b}`, CORE, fBasisId)}`])) : ck.chosen.label;
        // 成立の根拠の計算値は核の州のもの（独立の出来事は旧支配国と新国にまたがるので、対象を核の州に明記する）
        const kindNotes = kindModelNotes({ ...ck.chosen, facts: ck.chosen.facts.map((f) => (f.target ? f : withMeta(f, { target: CORE }))) });
        slotFacts.push(...stepUses(kindNotes).filter((f) => !slotFacts.includes(f)));
        origin.push(cE(qcat(qt`→ 政体は${sl(KIND_NAME[kk], `polityKind:${kk}`, CORE, fKindId)}（`, basisQ, qt`）（分離元は${sl(KIND_NAME[polities[id].kind], `polityKind:${polities[id].kind}`, OLD, fParentKind)}。重みで選ぶ）`), fKindP, fKindRoll), ...kindNotes);
        const secMoves: ProvinceMove[] = [];
        const coreFrom = owner[core];
        const nid = newPolity(core, year, ck.kind, origin, id, ck.cands);
        logSeat(secMoves, core, coreFrom);
        polities[nid].name = modelPolityName(rng.fork(`sec-${nid}`), cultureOf[core] >= 0 ? modelOfCulture(cultureOf[core]) : stateCulture(id) >= 0 ? modelOfCulture(stateCulture(id)) : fallbackModel(nid));
        // 遠い州のうち、新首都に近いものが合流
        for (const i of far) if (nearLinks[i].some((l) => owner[l.to] === nid) || i === core) moveTo(secMoves, i, nid);
        for (const l of nearLinks[core]) if (owner[l.to] === id && l.to !== capital[id] && (dist.get(l.to) ?? 0) > rp) moveTo(secMoves, l.to, nid);
        const moved = mine.filter((i) => owner[i] === nid);
        // 次の作業 9 周目（Codex P1）: 首都は、独立が成立し領土（移った州）と新国の政体が決まった後に、その領内の全州を新国の政体の重みで評価し、
        // 首都の適合度の最も高い州に置く（版 22 までは独立の核 = 首都で、核は分離元の政体の重みで選んでいた）。核の州は独立と政体の判定の対象のまま。
        // 乱数は引かない。人口・交易の通行量はこのターンの値（ターンの終わりの記録と同じ: 独立の後に人口は動かず、交易はターンの初めに更新済み）
        const NEW = polityRef(nid);
        const capScores = suitOf(nid, moved);
        const capBest = bestOf(capScores)!;
        const newCap = capBest.province;
        const coreScore = capScores.find((x) => x.province === core)!;
        capital[nid] = newCap;
        const fMoved = withMeta(fact('独立した州（旧支配国から新国に移った州）', moved.length, undefined, undefined, '州'), { target: `${NEW},${OLD}`, members: moved.map(provinceRef) });
        const fCapSuit = withMeta(fact('独立後の首都の州の首都適合度（新国の政体の重み・独立した州で最大）', capBest.total), { target: `${NEW},${provinceRef(newCap)}`, members: moved.map(provinceRef) });
        const fCoreSuit = withMeta(fact('独立の核の州の首都適合度（新国の政体の重み）', coreScore.total), { target: `${NEW},${CORE}` });
        // 首都と核の州の呼び名が同じ（緯度の丸めが同じ別の州）なら、呼び名を州 ID に一意に結べないので、核の州は呼び名を書かず値だけ書く
        const sameLabel = newCap !== core && regionLabel(P[newCap], irrigated[newCap], lat[newCap]) === regionLabel(P[core], irrigated[core], lat[core]);
        origin.push(
          newCap === core
            ? cE(qt`→ 首都は核の州${regionName(core)}（独立した ${q(fMoved, 'int')} 州のうち、新国の政体の重みで首都の適合度 ${q(fCapSuit, 'fixed', 3)} が最も高い）`, fCapSuit, fCoreSuit)
            : sameLabel
              ? cE(qt`→ 首都は${regionName(newCap)}（独立した ${q(fMoved, 'int')} 州のうち、新国の政体の重みで首都の適合度 ${q(fCapSuit, 'fixed', 3)} が最も高い。核の州は同じ呼び名の別の州で ${q(fCoreSuit, 'fixed', 3)}）`, fCapSuit, fCoreSuit)
              : cE(qt`→ 首都は${regionName(newCap)}（独立した ${q(fMoved, 'int')} 州のうち、新国の政体の重みで首都の適合度 ${q(fCapSuit, 'fixed', 3)} が最も高い。核の州${regionName(core)}は ${q(fCoreSuit, 'fixed', 3)}）`, fCapSuit, fCoreSuit),
          mE(`→ モデルの規則: 独立の核（独立と政体の判定の対象の州）は、候補の州のうち人口が最大の州の ${NUCLEUS_POP} 倍以上の州から、分離元の政体の重みで首都の適合度の最も高い州。首都は独立した州の全体を新国の政体の重みで評価し直し、最も適合度の高い州に置く（核と違う州になりうる。重み・係数は仮置き）`),
        );
        polities[nid].origin = stepTexts(origin);
        record({ year, kind: 'secession', title: `${polities[nid].name}が${polities[id].name}から独立`, chain: origin, polities: [nid, id], province: core, capital: newCap, moves: secMoves,
          ...(secReply ? { decision: { id: `sec:${year}:${id}`, key: secReply.key, mode: secReply.mode } } : {}), secession: basis, facts: [
          ...coreFacts,
          fStates,
          fP,
          ...(fRoll ? [fRoll] : []),
          fKindP, fKindRoll, ...slotFacts,
          // 新国と、旧支配国から新国に移った州
          fMoved,
          // 独立後の首都の選択（次の作業 9 周目）
          fCapSuit, fCoreSuit,
        ] });
      }
    }

    // 飢饉の記録（大規模なものだけ）
    for (const id of alive) {
      if (polities[id].fell !== null) continue;
      const mine = ownedBy(id);
      const f = mine.filter((i) => famineUntil[i] > year);
      if (mine.length >= 4 && f.length / mine.length > 0.6 && trng.next() < 0.3) {
        // 凶作の理由の内訳（版 34）: 冷え込みの強さが条件を超えた州があるときだけ書く
        const over = (test: (i: number) => boolean) => f.filter(test).length / mine.length;
        const byCold = cold ? over((i) => cold.worst[i] > FAMINE_RULE.drought) : 0;
        const fCold = withMeta(fact('冷え込みの強さが凶作の条件を超えた凶作の州 / 領土の州', byCold), { target: polityRef(id) });
        const fDry = withMeta(fact('干ばつの強さが凶作の条件を超えた凶作の州 / 領土の州', over((i) => drought[i] > FAMINE_RULE.drought)), { target: polityRef(id) });
        const fFam = withMeta(fact('凶作の州 / 領土の州', f.length / mine.length, '> 0.6', true), { target: polityRef(id), members: f.map(provinceRef) });
        record({ year, kind: 'famine', title: `${polities[id].name}の大飢饉`, chain: [
          ...(byCold > 0 ? [mE('大噴火の後の数年の冷え込みと、干ばつ（毎ターン 1〜3 か所、半径 ~1500 km の干ばつ域を乱数で置くモデル）')] : [mE('大規模な干ばつ（毎ターン 1〜3 か所、半径 ~1500 km の干ばつ域を乱数で置くモデル）')]),
          cE(qt`→ 領土の ${q(fFam, 'pct', 0)} で凶作`),
          ...(byCold > 0 ? [cE(qt`冷え込みの強さが凶作の条件を超えたのは領土の ${q(fCold, 'pct', 0)}、干ばつの強さが超えたのは ${q(fDry, 'pct', 0)}（両方の州は両方に数える）`)] : []),
          mE(`→ モデルの規則: 凶作の州 = 干ばつの強さ${byCold > 0 ? '（大噴火の年は、最も冷えた年の収容力の低下も）' : ''} > 0.25 で、人口が目標の 1.08 倍を上回った州。大飢饉として記録するのは凶作の州が領土の 6 割を超えた国（仮置き）`),
          mE('→ 凶作の州は人口が減り、徴兵が ×0.7 になる'),
          '→ 周辺国にとっては侵攻の好機（解釈）',
        ], facts: byCold > 0 ? [fFam, fCold, fDry] : [fFam], polities: [id], province: f[0] });
      }
    }

    // ---- 魔導産業と各国の富: このターンの終わりの領土で計算する（戦争・建国で領土が変わった後）。
    // 戦争の兵力・統治の到達範囲は、前のターンの終わりの富を使う
    // 統合（版 32）も同じく、前のターンの終わりの富の到達範囲で進める
    stepIntegration(year);
    updateMagi();
    wealthOf.clear();
    tradeWealthOf.clear();
    magiWealthOf.clear();
    lostWealthOf.clear();
    warSpendOf.clear();
    for (let i = 0; i < n; i++) {
      const o = owner[i];
      if (o < 0) continue;
      const mw = MAGI_TRADE * effectOf(o).magi * magi[i] * (0.3 + 0.7 * traffic[i]);
      const tw = provWealth[i] * tradeMult(o, i);
      tradeWealthOf.set(o, (tradeWealthOf.get(o) ?? 0) + tw);
      magiWealthOf.set(o, (magiWealthOf.get(o) ?? 0) + mw);
      wealthOf.set(o, (wealthOf.get(o) ?? 0) + tw + mw);
      if (integ[i] < 1) lostWealthOf.set(o, (lostWealthOf.get(o) ?? 0) + (tw + mw) * (1 - integ[i]));
    }
    // 統合の途中の土地の富は、度合いの分だけ中央に届く（版 32。残りは消える: 土地の側に残るとも、誰かに移るとも計算しない）
    for (const [o, v] of lostWealthOf) wealthOf.set(o, Math.max(0, wealthOf.get(o)! - v));
    // 魔石の売買の対価（版 31）。残っている国だけ。ターンの中で領土を失って払いきれない国は、富が 0 になる所まで
    for (const [o, pay] of crystalPayOf) {
      const w = wealthOf.get(o);
      if (w === undefined) { crystalPayOf.delete(o); continue; }
      crystalPayOf.set(o, Math.max(-w, pay));
      wealthOf.set(o, Math.max(0, w + pay));
    }
    // 戦費（版 32）: 残った富から、このターンに勝った戦争の分を引く。同じターンに滅びた国の分は引く先がない
    for (const [o, share] of warSpendShare) {
      const w = wealthOf.get(o);
      if (w === undefined) continue;
      warSpendOf.set(o, w * share);
      wealthOf.set(o, w * (1 - share));
    }
    checkMagiDecline(year);

    // 保有年数・首都の年数（ターンの終わりの記録と同じ状態で更新する。表示は記録から同じ値を作り直す）
    for (let i = 0; i < n; i++) if (owner[i] !== heldOwner[i]) { heldOwner[i] = owner[i]; heldSince[i] = year; }
    for (let id = 0; id < polities.length; id++) {
      const c = polities[id].fell === null ? capital[id] : -1;
      if (capSnap[id] !== c) { capSnap[id] = c; capSince[id] = year; }
    }
    // 国教化・首都の改宗の出来事が比べる「前のターンの終わり」の首都と国の宗教（次の作業 23 周目。宗教は宗教の段でしか変わらないので、
    // ここで控える値は宗教の段の後の値と同じで、首都だけがその後の遷都・中央崩壊・独立・建国を反映する。読むだけで乱数・判定には使わない）
    for (const pol of polities) {
      if (pol.fell !== null) continue;
      stateCapPrev[pol.id] = capital[pol.id];
      stateRelPrev[pol.id] = stateReligion(pol.id);
    }
    snapshots.push({
      year,
      owner: owner.slice(),
      capital: Int32Array.from(capital.map((c, id) => (polities[id].fell === null ? c : -1))),
      wealth: Float32Array.from(polities.map((p) => wealthOf.get(p.id) ?? 0)),
      tradeWealth: Float32Array.from(polities.map((p) => tradeWealthOf.get(p.id) ?? 0)),
      magiWealth: Float32Array.from(polities.map((p) => magiWealthOf.get(p.id) ?? 0)),
      integrationLoss: Float32Array.from(polities.map((p) => lostWealthOf.get(p.id) ?? 0)),
      warSpend: Float32Array.from(polities.map((p) => warSpendOf.get(p.id) ?? 0)),
      crystalWarUse: Float32Array.from(polities.map((p) => warCrystalOf.get(p.id) ?? 0)),
      fatigue: Float32Array.from(fatigue),
      integration: integ.slice(),
      salinity: soilSalt.slice(),
      crystalIncome: Float32Array.from(polities.map((p) => crystalPayOf.get(p.id) ?? 0)),
      crystalOffer: Float32Array.from(polities.map((p) => crystalBook.get(p.id)?.offer ?? 0)),
      crystalDeals: deals,
      crystalUse: Float32Array.from(polities.map((p) => indUseOf(p.id))),
      crystalMilUse: Float32Array.from(polities.map((p) => milUseOf(p.id))),
      crystalMilShare: Float32Array.from(polities.map((p) => crystalBook.get(p.id)?.shareMil ?? 0)),
      crystalReserve: Float32Array.from(polities.map((p) => (polities[p.id].fell === null ? reserveOf.get(p.id) ?? 0 : 0))),
      crystalMined: Float32Array.from(polities.map((p) => crystalBook.get(p.id)?.minedYr ?? 0)),
      crystalLedger: { ...ledger, stock: crystalStock.reduce((x, y) => x + y, 0), reserve: [...reserveOf.values()].reduce((x, y) => x + y, 0) },
      magi: magi.slice(),
      population: pop.slice(),
      culture: cultureOf.slice(),
      religion: relOf.slice(),
      crystalStock: crystalStock.slice(),
    });
    yield { type: 'turn', year, history };
  }

  return history;
}

/**
 * 国の成立時の首都（次の作業 9 周目）: 版 23 以降の独立は、独立の出来事の首都（capital。独立した州で新国の政体の重みの最適合地）で、
 * 独立の核（originProvince）と違うことがある。それ以外（建国・分立・版 22 以前の独立）は起源の州
 */
export function foundingCapital(h: History, id: number): number {
  const pol = h.polities[id];
  if (!pol) return -1;
  const ev = h.events.find((e) => e.kind === 'secession' && e.year === pol.founded && e.polities[0] === id);
  return ev?.capital ?? pol.originProvince;
}

/** ある年に存在する国の一覧（領土の大きい順） */
export function politiesAt(h: History, year: number): { id: number; provinces: number; population: number }[] {
  const s = snapshotAt(h, year);
  const m = new Map<number, { provinces: number; population: number }>();
  for (let i = 0; i < s.owner.length; i++) {
    const o = s.owner[i];
    if (o < 0) continue;
    const e = m.get(o) ?? { provinces: 0, population: 0 };
    e.provinces++;
    e.population += s.population[i];
    m.set(o, e);
  }
  return [...m.entries()].map(([id, v]) => ({ id, ...v })).sort((a, b) => b.population - a.population);
}

export type { Province };
