// 歴史ファクターの目録（フェーズ 2）。
// 表示用のファクターは統合せずに個別に持ち（「また同じ理由の戦争だ」を避ける）、
// 内部の計算は 5 つの共通因果（資源不足・流通・利害対立・選択・結果）にまとめて二重計上を防ぐ。
// 同じ共通因果に属する複数のファクターは、重みを足さずに最大値だけを数える。
import type { Fact, Motive, MotiveKind } from './history';
import { CATALOG_BY_ID } from './factorCatalog';

export type CommonCause = 'shortage' | 'flow' | 'conflict' | 'choice' | 'consequence';

export const CAUSE_NAME: Record<CommonCause, string> = {
  shortage: '資源不足',
  flow: '流通',
  conflict: '利害対立',
  choice: '選択',
  consequence: '結果',
};

/** 設計書の実装順序のカテゴリ */
export type FactorCategory = '評価基盤' | '資源と立地' | 'マナと魔族' | '選択と外交' | '長期の政治・文化' | '環境変動';

export interface FactorDef {
  /** 目録の ID（W01 など）。目録に対応するものがない拡張は EXT- で始める */
  id: string;
  /** 表示するファクター名。目録にあるものは目録の名前と同じ */
  name: string;
  cause: CommonCause;
  category: FactorCategory;
  /** 起きたときの波及（一般的な説明。個別の値はカードで計算する） */
  ripple: string;
  /** 目録にあるか（false は目録外の拡張） */
  catalog: boolean;
  /** 目録外の拡張が、目録のどれに近いか */
  near: string[];
  /** 目録のファクターのうち、今の計算で判定している部分（目録の条件の一部だけを見ているとき） */
  scope?: string;
}

/** 目録のファクター（ID から名前を引く。名前は目録と同じ） */
const C = (id: string, cause: CommonCause, category: FactorCategory, ripple: string, scope?: string): FactorDef => {
  const e = CATALOG_BY_ID[id];
  if (!e) throw new Error(`目録にない ID: ${id}`);
  return { id, name: e.name, cause, category, ripple, catalog: true, near: [], ...(scope ? { scope } : {}) };
};
/** 目録外の拡張 */
const X = (id: string, name: string, cause: CommonCause, category: FactorCategory, ripple: string, near: string[]): FactorDef =>
  ({ id: `EXT-${id}`, name, cause, category, ripple, catalog: false, near });

/**
 * 実装済みのファクター。目録（docs/factors-100.md・docs/factors-additional-15.md、計 115 件）のうち、
 * 今の歴史エンジンで条件を判定できるもの。目録に対応がない判定は EXT- の拡張として残す（近い目録の ID つき）。
 * 残りは、判定に必要な計算（技術・魔族・外交など）を入れながら段階的に追加する。
 */
export const FACTORS: FactorDef[] = [
  C('C12', 'shortage', '資源と立地', '肥沃な土地を奪えば人口を養える', '干ばつか大噴火の後の冷え込みで収容力が下がり、人口が上回った（凶作）ときの隣国への侵攻だけ'),
  C('W05', 'shortage', '環境変動', '牧草地を失った遊牧民が農耕地へ移る', '干ばつによる遊牧国家の農耕地への侵攻だけ（定住側の防壁・歳幣は未実装）'),
  C('W02', 'shortage', '資源と立地', '産地を得れば、魔石・塩・金属の不足と輸入への依存が減る', '侵攻（①）だけ。交易路の封鎖・代替資源は未実装'),
  C('W06', 'shortage', 'マナと魔族', '魔石の産地を得れば、魔導産業と軍事への配分が回復する', '領内の鉱床がすべて枯渇した国の侵攻だけ'),
  C('W07', 'flow', '資源と立地', '要衝を押さえれば、通行税と関税が入る', '交易量の多い州（要衝）の占領だけ'),
  C('W01', 'flow', '資源と立地', '同じ大河の流域を一国にまとめ、治水と水運を一体にする', '首都と同じ流域の州の占領だけ（取水量は計算していない）'),
  C('W04', 'conflict', '長期の政治・文化', '聖地を得れば、巡礼と宗教的権威が手に入る'),
  C('W03', 'conflict', '長期の政治・文化', '同じ民族の住む土地を取り戻す', '同じ民族の住む州の回収だけ（旧同国の履歴は見ていない）'),
  C('F03', 'consequence', '長期の政治・文化', '命令と軍が届かず、地方が独立する', '首都から遠い地方の独立戦争だけ（自治権の付与は未実装）'),
  X('river-mouth', '河口の支配', 'flow', '資源と立地', '河口を押さえれば、流域の産物の出口を握れる', ['W07']),
  X('sea-access', '海へのアクセス', 'flow', '資源と立地', '港を得れば、隣国の関税と封鎖に左右されなくなる', ['W07', 'I05']),
  X('security-dilemma', '天然の国境がない（安全保障のジレンマ）', 'conflict', '選択と外交', '先に攻めなければ守りきれない', ['X02']),
  X('armament-race', '隣国の総合軍事力の伸長への先制', 'conflict', '選択と外交', '伸長する隣国を、強くなりきる前に叩く', ['X02', 'I06']),
  X('holy-war', '聖戦（異教徒の討伐）', 'conflict', '長期の政治・文化', '教義が異教徒との戦いを正当化する', ['W11', 'R05']),
  X('ethnic-secession', '異民族・異教の地方の独立', 'consequence', '長期の政治・文化', '言葉も信仰も違う地方が、民族として独立する', ['F03', 'F05']),
  C('W08', 'consequence', '選択と外交', '継承争いが地方の有力者どうしの内戦になり、国が割れる', '8 州以上を持つ国の継承危機が、首都から遠い地方の分立になる場合だけ'),
  X('conquest-momentum', '征服の勢い（連勝による正のフィードバック）', 'consequence', '選択と外交', '勝つたびに兵と名声が集まり、次の征服に向かう。周りの小国は服属する', ['W05', 'X01']),
];

export const FACTOR_BY_ID: Record<string, FactorDef> = Object.fromEntries(FACTORS.map((f) => [f.id, f]));

/** 戦争の動機 → 具体的なファクター。資源は根拠の値から魔石・塩・金属を区別し、魔石は領内の鉱床がすべて枯渇していれば W06 */
export function factorOfMotive(m: Motive): FactorDef {
  const has = (s: string) => m.facts.some((f) => f.label.includes(s));
  const exhausted = m.facts.some((f) => f.label.startsWith('領内の枯渇した魔石鉱床') && f.met === true);
  const id: Record<MotiveKind, string> = {
    food: 'C12',
    nomad: 'W05',
    resource: has('魔石') && exhausted ? 'W06' : 'W02',
    rivermouth: 'EXT-river-mouth',
    basin: 'W01',
    sea: 'EXT-sea-access',
    trade: 'W07',
    security: m.facts.some((f) => f.label.includes('前期比') && f.met) ? 'EXT-armament-race' : 'EXT-security-dilemma',
    sanctuary: 'W04',
    holy: 'EXT-holy-war',
    irredentism: 'W03',
    conquest: 'EXT-conquest-momentum',
  };
  return FACTOR_BY_ID[id[m.kind]];
}

/** 資源の動機が何を求めているか（W02 は魔石・塩・金属をまとめた目録の項目なので、カードでは対象を添える） */
export function motiveSubject(m: Motive): string | null {
  if (m.kind !== 'resource') return null;
  const has = (s: string) => m.facts.some((f) => f.label.includes(s));
  if (has('魔石')) return '魔石';
  if (has('塩')) return '塩';
  for (const r of ['鉄', '錫', '銅', '金']) if (has(r)) return r;
  return null;
}

export interface CauseGroup {
  cause: CommonCause;
  /** この共通因果の圧力 = 属する動機の重みの最大値（足さない） */
  weight: number;
  /** 属する動機（重みの大きい順）。先頭がこの共通因果を代表するファクター */
  motives: Motive[];
  factors: FactorDef[];
}

/** 動機を共通因果ごとにまとめる（圧力の大きい順） */
export function groupByCause(motives: Motive[]): CauseGroup[] {
  const m = new Map<CommonCause, Motive[]>();
  for (const x of motives) {
    const c = factorOfMotive(x).cause;
    m.set(c, [...(m.get(c) ?? []), x]);
  }
  return [...m.entries()]
    .map(([cause, ms]) => {
      const sorted = ms.slice().sort((a, b) => b.weight - a.weight);
      return { cause, weight: sorted[0].weight, motives: sorted, factors: sorted.map(factorOfMotive) };
    })
    .sort((a, b) => b.weight - a.weight);
}

/**
 * 分岐カードの主な動機（次の作業 40 周目）: 圧力が最も大きい共通因果の、最も重い動機。攻撃側の思惑と防衛側の見方は、どちらもこれを主な動機として書く。
 * 動機の配列の先頭（計算した順）は主な動機とは限らないので、説明には使わない
 */
export const leadMotive = (groups: CauseGroup[]): Motive => groups[0].motives[0];
/** 主な動機のほかの動機（圧力の大きい共通因果の順）。同じ共通因果の動機は圧力に数えないが、事情としては残す */
export const otherMotives = (groups: CauseGroup[]): Motive[] => groups.flatMap((g) => g.motives).slice(1);

/** 共通因果の圧力の合計（同じ共通因果の動機は最大値だけを数える） */
export const causePressure = (groups: CauseGroup[]) => groups.reduce((s, g) => s + g.weight, 0);

/** ロジスティック関数: 条件が揃っていない（x が mid より十分小さい）ときはほぼ 0、mid を超えると急に 1 に近づく */
export const logistic = (x: number, mid: number, slope: number) => 1 / (1 + Math.exp(-slope * (x - mid)));

/** 開戦の確率の形: 共通因果の圧力に対するロジスティック関数 */
export const WAR_LOGISTIC = { mid: 0.6, slope: 8 };

// ------------------------------------------------------------------ 選択カード
/** 分岐点の選択肢（カード） */
export interface DecisionOption {
  key: string;
  title: string;
  /** 代表のファクター（「起きない」カードは null） */
  factor: FactorDef | null;
  /** 同じ共通因果に含まれる他のファクター（二重計上しない） */
  also: FactorDef[];
  cause: CommonCause | null;
  /** このカードの結果になる確率（全カードの合計は 1） */
  p: number;
  facts: Fact[];
  chain: string[];
  ripple: string[];
}

/** 分岐点を立場ごとに見たもの（攻撃側の思惑・防衛側の見方・土地の利点）。facts は計算値、chain はそれを思惑の言葉にした解釈 */
export interface DecisionView {
  title: string;
  facts: Fact[];
  chain: string[];
}

/** アクションが起きそうな分岐点 */
export interface Decision {
  /** 同じ選択の履歴なら同じ値になる（やり直しの再生に使う） */
  id: string;
  year: number;
  kind: 'war' | 'secession' | 'civilwar';
  title: string;
  polities: number[];
  province: number;
  /** アクションが起きる確率（「起きない」以外のカードの合計） */
  p: number;
  /** 0..1。関係する国の州が、国に属する州全体に占める割合 */
  importance: number;
  options: DecisionOption[];
  facts: Fact[];
  /** 立場ごとの見方（戦争: 攻撃側・防衛側・土地の利点） */
  views: DecisionView[];
}

/** 分岐点への応答。key は選ばれたカード。undefined なら乱数で決める（自動） */
export interface DecisionReply {
  key: string;
  mode: 'pick' | 'multi';
}
