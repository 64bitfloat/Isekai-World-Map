// 歴史ファクターの目録（フェーズ 2）。
// 表示用のファクターは統合せずに個別に持ち（「また同じ理由の戦争だ」を避ける）、
// 内部の計算は 5 つの共通因果（資源不足・流通・利害対立・選択・結果）にまとめて二重計上を防ぐ。
// 同じ共通因果に属する複数のファクターは、重みを足さずに最大値だけを数える。
import type { Fact, Motive, MotiveKind } from './history';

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
  id: string;
  /** 表示するファクター名（具体的に） */
  name: string;
  cause: CommonCause;
  category: FactorCategory;
  /** 起きたときの波及（一般的な説明。個別の値はカードで計算する） */
  ripple: string;
}

const F = (id: string, name: string, cause: CommonCause, category: FactorCategory, ripple: string): FactorDef => ({ id, name, cause, category, ripple });

/**
 * 実装済みのファクター。135 件の目録のうち、現在の歴史エンジンの計算で条件を判定できるものから登録する。
 * 残りは、判定に必要な計算（技術・魔族・外交など）を入れながら段階的に追加する。
 */
export const FACTORS: FactorDef[] = [
  F('food-land', '食糧不足による生存圏の拡大', 'shortage', '資源と立地', '肥沃な土地を奪えば人口を養える'),
  F('nomad-drought', '干ばつによる遊牧民の南下', 'shortage', '環境変動', '牧草地を失った遊牧民が農耕地へ移る'),
  F('crystal-shortage', '魔石の不足', 'shortage', 'マナと魔族', '魔石の鉱床を得れば、魔導産業と軍事の配分が回復する'),
  F('salt-shortage', '塩の不足', 'shortage', '資源と立地', '塩の産地を得れば、輸入への依存が減る'),
  F('metal-deposit', '金属資源の偏在', 'shortage', '資源と立地', '鉄・錫・銅・金の鉱床を得れば、武具と富が増える'),
  F('river-mouth', '河口の支配', 'flow', '資源と立地', '河口を押さえれば、流域の産物の出口を握れる'),
  F('basin-unity', '流域の統一', 'flow', '資源と立地', '同じ大河の流域を一国にまとめ、治水と水運を一体にする'),
  F('sea-access', '海へのアクセス', 'flow', '資源と立地', '港を得れば、隣国の関税と封鎖に左右されなくなる'),
  F('trade-hub', '交易路の要衝', 'flow', '資源と立地', '要衝を押さえれば、通行税と関税が入る'),
  F('security-dilemma', '天然の国境がない（安全保障のジレンマ）', 'conflict', '選択と外交', '先に攻めなければ守りきれない'),
  F('armament-race', '隣国の軍備拡張への先制', 'conflict', '選択と外交', '伸長する隣国を、強くなりきる前に叩く'),
  F('holy-site', '聖地の支配', 'conflict', '長期の政治・文化', '聖地を得れば、巡礼と宗教的権威が手に入る'),
  F('holy-war', '聖戦（異教徒の討伐）', 'conflict', '長期の政治・文化', '教義が異教徒との戦いを正当化する'),
  F('irredentism', '同胞の土地の回収（民族統一）', 'conflict', '長期の政治・文化', '同じ民族の住む土地を取り戻す'),
  F('overreach', '統治の限界（首都から遠すぎる地方）', 'consequence', '長期の政治・文化', '命令と軍が届かず、地方が独立する'),
  F('ethnic-secession', '異民族・異教の地方の独立', 'consequence', '長期の政治・文化', '言葉も信仰も違う地方が、民族として独立する'),
];

export const FACTOR_BY_ID: Record<string, FactorDef> = Object.fromEntries(FACTORS.map((f) => [f.id, f]));

/** 戦争の動機 → 具体的なファクター（資源は根拠の値から、魔石・塩・金属を区別する） */
export function factorOfMotive(m: Motive): FactorDef {
  const has = (s: string) => m.facts.some((f) => f.label.includes(s));
  const id: Record<MotiveKind, string> = {
    food: 'food-land',
    nomad: 'nomad-drought',
    resource: has('魔石') ? 'crystal-shortage' : has('塩') ? 'salt-shortage' : 'metal-deposit',
    rivermouth: 'river-mouth',
    basin: 'basin-unity',
    sea: 'sea-access',
    trade: 'trade-hub',
    security: m.facts.some((f) => f.label.includes('前期比') && f.met) ? 'armament-race' : 'security-dilemma',
    sanctuary: 'holy-site',
    holy: 'holy-war',
    irredentism: 'irredentism',
  };
  return FACTOR_BY_ID[id[m.kind]];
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

/** アクションが起きそうな分岐点 */
export interface Decision {
  /** 同じ選択の履歴なら同じ値になる（やり直しの再生に使う） */
  id: string;
  year: number;
  kind: 'war' | 'secession';
  title: string;
  polities: number[];
  province: number;
  /** アクションが起きる確率（「起きない」以外のカードの合計） */
  p: number;
  /** 0..1。関係する国の州が、国に属する州全体に占める割合 */
  importance: number;
  options: DecisionOption[];
  facts: Fact[];
}

/** 分岐点への応答。key は選ばれたカード。undefined なら乱数で決める（自動） */
export interface DecisionReply {
  key: string;
  mode: 'pick' | 'multi';
}
