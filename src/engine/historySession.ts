// ゲームのフェーズ 2（選択しながら歴史を作る）の進行管理。
// - 歴史は 10 年ずつ進める。3000 年を一括では計算しない
// - 分岐点（アクションが起きそうな所）で、手動の対象なら止めてカードを出す。確率がほぼ確実・ほぼ 0 のものは止めずに進む
// - 選択の履歴（根拠つき）を保存する。同じ大陸で、同じ履歴を再生すれば同じ歴史になる（乱数は年ごとに固定）
import type { World } from '../types/world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_STEP, HISTORY_YEARS, effectiveHistorySeed, historyRun, reviveFact, type History, type HistoryYield } from './history';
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
  /** 保存形式の版（2 から歴史エンジン・乱数の版と、分岐の途中の状態を持つ） */
  version: 2;
  /** 保存したときの歴史エンジンの版。違う版で再生すると、同じ選択でも違う歴史になりうる */
  engine: number;
  /** 保存したときの乱数の使い方の版 */
  rng: number;
  phase1: Phase1Spec;
  /** 最後に終わったターンの年 */
  year: number;
  /** 分岐点で止まっていたなら、その id（そのターンの途中で止まっている）。再開するとこのカードの所まで進める */
  pending: string | null;
  policy: Policy;
  choices: ChoiceRecord[];
  /**
   * 歴史用シード（世界のシードとは別）。ない・空文字なら世界のシード（歴史用シードを導入する前の保存はこれ。
   * 以前と同じ乱数で再生される）
   */
  historySeed?: string;
  /** 国名・首都名の改名（表示だけ。歴史の計算には使わない）。ないなら改名なし */
  names?: NameOverrides;
}

/**
 * 国名・首都名の改名（画面の表示だけに使う。歴史の計算・根拠・監査は元の名前のまま）。
 * キーは国 id・首都の州 id。orig は改名したときの元の名前で、やり直しで同じ id が別の国・町になったら当てない
 */
export interface NameOverrides {
  polity: Record<number, { orig: string; name: string }>;
  capital: Record<number, { orig: string; name: string }>;
}

/** 保存から読んだ改名を検める（壊れた項目は捨てる） */
export function parseNames(x: unknown): NameOverrides {
  const out: NameOverrides = { polity: {}, capital: {} };
  const o = x as Partial<Record<'polity' | 'capital', Record<string, unknown>>> | null;
  if (!o || typeof o !== 'object') return out;
  for (const k of ['polity', 'capital'] as const) {
    const m = o[k];
    if (!m || typeof m !== 'object') continue;
    for (const [id, v] of Object.entries(m)) {
      const e = v as { orig?: unknown; name?: unknown } | null;
      if (/^\d+$/.test(id) && e && typeof e.orig === 'string' && typeof e.name === 'string' && e.name.trim()) out[k][Number(id)] = { orig: e.orig, name: e.name.trim() };
    }
  }
  return out;
}

const hasNames = (n: NameOverrides) => Object.keys(n.polity).length > 0 || Object.keys(n.capital).length > 0;

/** 以前の保存形式（版 1: エンジンの版と分岐の途中の状態がない） */
interface SessionSaveV1 {
  version: 1;
  phase1: Phase1Spec;
  year: number;
  policy: Policy;
  choices: ChoiceRecord[];
}

/** 保存したものを読む。版 1 は版 2 に直す（エンジンの版は不明 = 0）。読めない形式なら null */
export function parseSave(x: unknown): SessionSave | null {
  const o = x as Partial<SessionSave> | Partial<SessionSaveV1> | null;
  if (!o || typeof o !== 'object' || !o.phase1 || !Array.isArray(o.choices) || typeof o.year !== 'number') return null;
  // 地形の版の項目がない保存は、地形モデル 1 で作った大陸
  const phase1 = { ...o.phase1, params: { ...o.phase1.params, terrainVersion: o.phase1.params?.terrainVersion ?? 1 } };
  // 根拠の無限大（到達不能など）は JSON で null になるので、infinite から戻す（数値の欠損と区別する）
  const revive = (cs: ChoiceRecord[]) => cs.map((c) => ({ ...c, facts: (c.facts ?? []).map(reviveFact) }));
  if (o.version === 2) {
    const v2 = o as SessionSave;
    // 歴史用シードは文字列のときだけ使う（壊れた値は世界のシードに戻す）
    const out: SessionSave = { ...v2, phase1, choices: revive(v2.choices) };
    if (!(typeof v2.historySeed === 'string' && v2.historySeed)) delete out.historySeed;
    if (v2.names !== undefined) {
      const names = parseNames(v2.names);
      if (hasNames(names)) out.names = names;
      else delete out.names;
    }
    return out;
  }
  if (o.version === 1) {
    const v1 = o as SessionSaveV1;
    return { version: 2, engine: 0, rng: 0, phase1, year: v1.year, pending: null, policy: v1.policy, choices: revive(v1.choices) };
  }
  return null;
}

/** 保存したときと今で、歴史エンジン・乱数の版が違うか（違えば、同じ選択を再生しても同じ歴史になるとは限らない） */
export function saveMismatch(save: SessionSave): string | null {
  const diffs: string[] = [];
  if (save.engine !== HISTORY_ENGINE_VERSION) diffs.push(`歴史エンジン（保存時 ${save.engine || '不明'} → 今 ${HISTORY_ENGINE_VERSION}）`);
  if (save.rng !== HISTORY_RNG_VERSION) diffs.push(`乱数（保存時 ${save.rng || '不明'} → 今 ${HISTORY_RNG_VERSION}）`);
  return diffs.length ? `${diffs.join('・')}の版が違うので、同じ選択を再生しても保存時と同じ歴史になるとは限らない` : null;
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
  /** 国名・首都名の改名（表示だけ。歴史の計算には使わない）。変えるときは新しいオブジェクトに置き換える */
  names: NameOverrides = { polity: {}, capital: {} };
  private gen: Generator<HistoryYield, History, DecisionReply | undefined>;
  private reply: DecisionReply | undefined;
  /** 再生用: 分岐点 id → 選ばれたカードと選び方（ループ 8: 選び方 multi も再生の出来事の記録に残す） */
  private forced = new Map<string, { key: string; mode: DecisionReply['mode'] }>();
  /** 再生中は止めない */
  private replaying = false;
  /** 再開: この id の分岐点では、手動の条件によらず止める（保存時に止まっていたカード）。ほかの分岐点では止めない */
  private stopAt: string | null = null;
  /** random を選んだ分岐点（結果を記録するため） */
  private awaitingResult: ChoiceRecord | null = null;
  private tierCache: { year: number; tiers: Map<number, PolityTier> } | null = null;

  /** 歴史用シード（null = 世界のシード。導入前と同じ乱数の系列） */
  readonly historySeed: string | null;

  constructor(world: World, phase1: Phase1Spec, policy: Policy = DEFAULT_POLICY, historySeed: string | null = null) {
    this.world = world;
    this.phase1 = phase1;
    this.policy = { ...policy };
    this.historySeed = historySeed ? historySeed : null;
    this.gen = historyRun(world, this.historySeed ? { historySeed: this.historySeed } : {});
  }

  /** 実際に使っている歴史用シード（指定がなければ世界のシード） */
  get effectiveSeed(): string {
    return effectiveHistorySeed(this.world, this.historySeed);
  }

  /** 再開したときに、保存時と版が違っていればその説明 */
  mismatch: string | null = null;

  /**
   * 保存した状態から再開する: 選択の履歴を再生して、保存した年まで進める。
   * 分岐点で止まっていた保存なら、そのターンの途中（同じカード）まで進めて止める
   */
  static restore(world: World, save: SessionSave): HistorySession {
    const s = new HistorySession(world, save.phase1, save.policy, save.historySeed ?? null);
    s.mismatch = saveMismatch(save);
    if (save.names) s.names = parseNames(save.names);
    s.replay(save.choices, save.year, save.pending);
    return s;
  }

  /** 同じ大陸で、指定した年より前の選択だけを残してやり直す（year = 0 なら最初から） */
  rewind(year: number): HistorySession {
    const s = new HistorySession(this.world, this.phase1, this.policy, this.historySeed);
    s.names = this.names;
    s.replay(this.choices.filter((c) => c.year < year), Math.max(-HISTORY_STEP, year - HISTORY_STEP));
    return s;
  }

  private replay(choices: ChoiceRecord[], toYear: number, pending: string | null = null) {
    // result が '' のもの（ランダム）は、再生でも乱数に任せる
    for (const c of choices) if (c.result !== null) this.forced.set(c.id, { key: c.result, mode: c.mode === 'multi' ? 'multi' : 'pick' });
    this.replaying = true;
    if (toYear >= 0) this.advance({ untilYear: toYear });
    if (pending) this.stopAt = pending;
    this.replaying = false;
    if (pending) {
      // 止まっていたターンの途中まで: そのターンで先に答えた選択は forced で再生し、保存したカードで止まる
      this.advance({ untilCard: true, maxYears: HISTORY_STEP });
      if (this.pending?.id !== pending) this.mismatch = (this.mismatch ? this.mismatch + '。' : '') + '保存したときの分岐点が再現できなかった';
    }
    this.stopAt = null;
    // 再生した選択を履歴として持つ（再生で到達した所まで。止まっていたターンの途中の選択も含む）
    const reached = this.pending ? this.pending.year : this.year;
    this.choices.push(...choices.filter((c) => c.year <= reached && (!this.pending || c.id !== this.pending.id)));
  }

  save(): SessionSave {
    return {
      version: 2, engine: HISTORY_ENGINE_VERSION, rng: HISTORY_RNG_VERSION, phase1: this.phase1, year: this.year,
      pending: this.pending?.id ?? null, policy: this.policy, choices: this.choices,
      ...(this.historySeed ? { historySeed: this.historySeed } : {}),
      ...(hasNames(this.names) ? { names: this.names } : {}),
    };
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

  /** 全自動: 手動の設定によらず、すべての分岐点を乱数に任せる（advance の auto で一時的に立てる） */
  private autoAll = false;

  /**
   * 進める。止まった理由を返す: card = 分岐点で応答待ち / limit = 指定の分だけ進んだ / done = 3000 年に達した。
   * auto なら、手動の設定（Policy）を変えずに、すべての分岐点を乱数に任せて止まらない
   */
  advance(limit: AdvanceLimit, opts: { auto?: boolean } = {}): AdvanceResult {
    this.autoAll = !!opts.auto;
    try {
      return this.advanceInner(limit);
    } finally {
      this.autoAll = false;
    }
  }

  /** 進行の末尾（最後に終わったターンの年。止まっているカードがあれば、そのターンの途中） */
  get frontierYear(): number {
    return this.pending ? this.pending.year : Math.max(0, this.year);
  }

  /**
   * 1 ターン戻す。分岐点で止まっている（ターンの途中）なら、そのターンの初め（最後に終わったターン）に戻す。
   * そうでなければ、最後に終わったターンを取り消す。そのターンの選択は消え、それより前の選択は残る
   */
  stepBack(): HistorySession {
    const partial = this.pending || this.choices.some((c) => c.year > this.year);
    return this.rewind(partial ? this.year + HISTORY_STEP : this.year);
  }

  /**
   * index 番目の選択の直前に戻り、そのカードをもう一度出す（同じ年に分岐が複数あっても、id で特定する）。
   * それより前の選択は再生し、index 以降の選択は消える
   */
  backTo(index: number): HistorySession {
    const target = this.choices[index];
    if (!target) throw new Error('その選択はない');
    const s = new HistorySession(this.world, this.phase1, this.policy, this.historySeed);
    s.mismatch = this.mismatch;
    s.names = this.names;
    s.replay(this.choices.slice(0, index), target.year - HISTORY_STEP, target.id);
    return s;
  }

  private advanceInner(limit: AdvanceLimit): AdvanceResult {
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
        // 以前は再生で選び方を常に pick にしていたので、multi で選んだ出来事の記録（decision.mode）が保存前と違った（ループ 8 の保存再生比較で検出）
        this.reply = forced.key === '' ? undefined : { key: forced.key, mode: forced.mode };
        continue;
      }
      const ask = this.stopAt !== null ? d.id === this.stopAt : !this.autoAll && this.shouldAsk(d);
      if (!this.replaying && ask) {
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
      options: d.options.map((o) => ({ key: o.key, title: o.title, factor: o.factor ? `${o.factor.id} ${o.factor.name}` : null, p: o.p })),
      // random は、ターンの途中で保存しても再生で乱数に任せるように、すぐ '' にする（結果はターンの終わりに outcome に記録）
      selected: keys, mode, result: mode === 'random' ? '' : result, facts: d.facts,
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
      e.year === rec.year && (rec.id.startsWith('war:') ? e.kind === 'war' && e.polities[0] === a && e.polities[1] === b
        : rec.id.startsWith('civ:') ? e.kind === 'civilwar' && e.polities[1] === a : e.kind === 'secession' && e.polities[1] === a));
    rec.result = '';
    rec.outcome = happened ? 'happened' : 'none';
  }
}
