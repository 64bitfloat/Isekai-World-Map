// ゲームのフェーズ 2（選択しながら歴史を作る）の進行管理。
// - 歴史は 10 年ずつ進める。3000 年を一括では計算しない
// - 分岐点（アクションが起きそうな所）で、手動の対象なら止めてカードを出す。確率がほぼ確実・ほぼ 0 のものは止めずに進む
// - 選択の履歴（根拠つき）を保存する。同じ大陸で、同じ履歴を再生すれば同じ歴史になる（乱数は年ごとに固定）
import type { World } from '../types/world';
import { HISTORY_STEP, HISTORY_YEARS, historyRun, type History, type HistoryYield } from './history';
import type { Decision, DecisionReply } from './factors';
import { polityTiers, type PolityTier } from './mapStatus';
import type { Phase1Spec } from './continentSpec';

/** 自動と手動の切り替え。条件は組み合わせられる */
export interface Policy {
  /** すべての分岐点を手動にする */
  all: boolean;
  /** 手動にする国の規模（主要国・中規模の国・小国） */
  tiers: PolityTier[];
  /** 注目国。1 つ以上あれば、注目国が関わる分岐点だけを手動にする（規模の条件より優先） */
  watched: number[];
  /** 重要度（関係する国の州の割合）がこれ未満の分岐点は自動 */
  minImportance: number;
  /** 確率がこれ以上（または 1 − これ以下）のアクションは提示せずに自動で進める */
  certain: number;
}

export const DEFAULT_POLICY: Policy = { all: false, tiers: ['major'], watched: [], minImportance: 0, certain: 0.95 };

/** 選択の履歴 1 件（なぜその歴史になったかを追えるように、提示したカードと根拠を残す） */
export interface ChoiceRecord {
  id: string;
  year: number;
  title: string;
  polities: number[];
  /** 提示したカード（名前・確率） */
  options: { key: string; title: string; factor: string | null; p: number }[];
  /** ユーザーが選んだカード（random のときは空） */
  selected: string[];
  /** pick: 1 枚 / multi: 2 枚以上から確率で / random: 乱数に任せた */
  mode: 'pick' | 'multi' | 'random';
  /** 結果のカード。random は ''（再生でも乱数に任せる。年ごとの乱数は固定なので同じ結果になる） */
  result: string | null;
  /** random のとき、乱数で決まった結果（起きた / 起きなかった） */
  outcome?: 'happened' | 'none';
  /** 分岐点の根拠（開戦確率などの計算値） */
  facts: Decision['facts'];
}

export interface SessionSave {
  version: 1;
  phase1: Phase1Spec;
  year: number;
  policy: Policy;
  choices: ChoiceRecord[];
}

export type AdvanceLimit = { turns: number } | { untilYear: number } | { untilCard: true; maxYears?: number };
export type AdvanceResult = 'card' | 'limit' | 'done';

export class HistorySession {
  readonly world: World;
  readonly phase1: Phase1Spec;
  policy: Policy;
  /** これまでの選択（提示したものだけ） */
  readonly choices: ChoiceRecord[] = [];
  history: History | null = null;
  /** 計算済みの最後の年（まだ 1 ターンも進めていなければ −10） */
  year = -HISTORY_STEP;
  done = false;
  /** 応答を待っている分岐点 */
  pending: Decision | null = null;
  private gen: Generator<HistoryYield, History, DecisionReply | undefined>;
  private reply: DecisionReply | undefined;
  /** 再生用: 分岐点 id → 選ばれたカード */
  private forced = new Map<string, string>();
  /** 再生中は止めない */
  private replaying = false;
  /** random を選んだ分岐点（結果を記録するため） */
  private awaitingResult: ChoiceRecord | null = null;
  private tierCache: { year: number; tiers: Map<number, PolityTier> } | null = null;

  constructor(world: World, phase1: Phase1Spec, policy: Policy = DEFAULT_POLICY) {
    this.world = world;
    this.phase1 = phase1;
    this.policy = { ...policy };
    this.gen = historyRun(world);
  }

  /** 保存した状態から再開する: 選択の履歴を再生して、保存した年まで進める */
  static restore(world: World, save: SessionSave): HistorySession {
    const s = new HistorySession(world, save.phase1, save.policy);
    s.replay(save.choices, save.year);
    return s;
  }

  /** 同じ大陸で、指定した年より前の選択だけを残してやり直す（year = 0 なら最初から） */
  rewind(year: number): HistorySession {
    const s = new HistorySession(this.world, this.phase1, this.policy);
    s.replay(this.choices.filter((c) => c.year < year), Math.max(-HISTORY_STEP, year - HISTORY_STEP));
    return s;
  }

  private replay(choices: ChoiceRecord[], toYear: number) {
    for (const c of choices) if (c.result) this.forced.set(c.id, c.result);
    this.replaying = true;
    if (toYear >= 0) this.advance({ untilYear: toYear });
    this.replaying = false;
    // 再生した選択を履歴として持つ（再生で到達した年まで）
    this.choices.push(...choices.filter((c) => c.year <= this.year));
  }

  save(): SessionSave {
    return { version: 1, phase1: this.phase1, year: this.year, policy: this.policy, choices: this.choices };
  }

  /** この分岐点を手動（カードを出す）にするか */
  shouldAsk(d: Decision): boolean {
    const pol = this.policy;
    if (d.p >= pol.certain || d.p <= 1 - pol.certain) return false;
    if (d.importance < pol.minImportance) return false;
    if (pol.all) return true;
    if (pol.watched.length > 0) return d.polities.some((id) => pol.watched.includes(id));
    const tiers = this.tiers();
    return d.polities.some((id) => {
      const t = tiers.get(id);
      return t !== undefined && pol.tiers.includes(t);
    });
  }

  private tiers(): Map<number, PolityTier> {
    if (!this.history || this.history.snapshots.length === 0) return new Map();
    if (this.tierCache?.year !== this.year) this.tierCache = { year: this.year, tiers: polityTiers(this.history, this.year) };
    return this.tierCache.tiers;
  }

  /** 進める。止まった理由を返す: card = 分岐点で応答待ち / limit = 指定の分だけ進んだ / done = 3000 年に達した */
  advance(limit: AdvanceLimit): AdvanceResult {
    if (this.done) return 'done';
    if (this.pending) return 'card';
    const startYear = this.year;
    let turns = 0;
    for (;;) {
      const r = this.gen.next(this.reply);
      this.reply = undefined;
      if (r.done) {
        this.history = r.value;
        this.done = true;
        return 'done';
      }
      const y = r.value;
      if (y.type === 'turn') {
        this.history = y.history;
        this.year = y.year;
        this.recordRandomResult();
        turns++;
        if (this.year >= HISTORY_YEARS) {
          this.done = true;
          return 'done';
        }
        if ('turns' in limit && turns >= limit.turns) return 'limit';
        if ('untilYear' in limit && this.year >= limit.untilYear) return 'limit';
        if ('untilCard' in limit && limit.maxYears !== undefined && this.year - startYear >= limit.maxYears) return 'limit';
        continue;
      }
      const d = y.decision;
      const forced = this.forced.get(d.id);
      if (forced !== undefined) {
        this.reply = forced === '' ? undefined : { key: forced, mode: 'pick' };
        continue;
      }
      if (!this.replaying && this.shouldAsk(d)) {
        this.pending = d;
        return 'card';
      }
      // 自動: 乱数で決める（reply = undefined）
    }
  }

  /**
   * 提示中の分岐点に答える。keys が 1 枚なら pick、2 枚以上なら確率の比でそのどれか（rand を使う）、
   * 0 枚（random）なら歴史の乱数に任せる。選ばれたカードの key を返す（random は結果が出るまで null）
   */
  resolve(keys: string[], rand: () => number = Math.random): string | null {
    const d = this.pending;
    if (!d) throw new Error('応答を待っている分岐点はない');
    let result: string | null = null;
    let mode: ChoiceRecord['mode'];
    if (keys.length === 0) {
      mode = 'random';
      this.reply = undefined;
    } else {
      mode = keys.length === 1 ? 'pick' : 'multi';
      const opts = d.options.filter((o) => keys.includes(o.key));
      const tot = opts.reduce((s, o) => s + o.p, 0);
      let x = rand() * (tot > 0 ? tot : opts.length);
      result = opts[opts.length - 1].key;
      for (const o of opts) {
        x -= tot > 0 ? o.p : 1;
        if (x < 0) { result = o.key; break; }
      }
      this.reply = { key: result, mode };
    }
    const rec: ChoiceRecord = {
      id: d.id, year: d.year, title: d.title, polities: d.polities,
      options: d.options.map((o) => ({ key: o.key, title: o.title, factor: o.factor?.name ?? null, p: o.p })),
      selected: keys, mode, result, facts: d.facts,
    };
    this.choices.push(rec);
    if (mode === 'random') this.awaitingResult = rec;
    this.pending = null;
    return result;
  }

  /** random にした分岐点の結果を、そのターンの出来事から記録する（再生で同じ結果になるように） */
  private recordRandomResult() {
    const rec = this.awaitingResult;
    if (!rec || !this.history) return;
    this.awaitingResult = null;
    const [a, b] = rec.polities;
    const happened = this.history.events.some((e) =>
      e.year === rec.year && (rec.id.startsWith('war:') ? e.kind === 'war' && e.polities[0] === a && e.polities[1] === b : e.kind === 'secession' && e.polities[1] === a));
    rec.result = '';
    rec.outcome = happened ? 'happened' : 'none';
  }
}
