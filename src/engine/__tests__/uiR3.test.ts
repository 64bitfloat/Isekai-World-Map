// UI 修正ラウンド 3
// - 再読み込み: 惑星パラメータ（シード含む）・フェーズ・表示年を保存し、初期値以外の大陸でも続きへ戻る。旧形式だけなら初期画面
// - 自動保存した続きを消す操作（新しく始める・ファイルから読み込む）の前に確かめ、取り消せば何も変わらない
// - 国のポップアップは右へ寄せても×が地図の中に残る
// - 特色の本文に計算の用語・係数・括弧タグを残さない
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_POLICY, HistorySession } from '../historySession';
import { buildPhase1, newPhase1 } from '../continentSpec';
import { politiesAt } from '../history';
import { nationTraits } from '../nationTraits';
import { worldKey } from '../../ai/records';

// ストアの自動保存が使う localStorage（node には無いので最小の代わり）
const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};

const store = () => import('../../store/useWorldStore');
/** defer した重い処理が終わるまで待つ */
async function idle() {
  const { useWorldStore } = await store();
  for (let i = 0; i < 3000 && useWorldStore.getState().busy; i++) await new Promise((r) => setTimeout(r, 20));
  expect(useWorldStore.getState().busy).toBeNull();
}
/** 再読み込み: ストアを初期状態に戻す（localStorage は残る） */
async function reload() {
  const { useWorldStore } = await store();
  useWorldStore.setState(useWorldStore.getInitialState(), true);
}

// 初期値以外の大陸（シードと海の割合を変える）
const spec = newPhase1({ seed: 'r3-not-default', oceanFraction: 0.6, terrainVersion: 3 });
const world = buildPhase1(spec);
let s: HistorySession;
beforeAll(() => {
  s = new HistorySession(world, spec, { ...DEFAULT_POLICY, tiers: [] });
  s.advance({ turns: 60 });
  s.names = { polity: { 0: { orig: s.history!.polities[0].name, name: 'テスタリア' } }, capital: {} };
});

describe('再読み込みで続きへ戻る', () => {
  it('フェーズ 2・表示年・惑星パラメータを保存し、再読み込みでそのまま戻る（初期値以外の大陸）', async () => {
    const { useWorldStore, loadResume, RESUME_KEY } = await store();
    mem.clear();
    useWorldStore.setState({ world, params: { ...spec.params }, phase1: spec, phase: 2, session: s, history: s.history, year: 0 });
    useWorldStore.getState().setPolicy({}); // 進行を自動保存する
    useWorldStore.getState().setYear(300);
    const r = loadResume()!;
    expect(mem.has(RESUME_KEY)).toBe(true);
    expect(r).toMatchObject({ v: 1, phase: 2, year: 300 });
    expect(r.phase1.params.seed).toBe('r3-not-default');
    expect(r.params.oceanFraction).toBe(0.6);

    await reload();
    expect(useWorldStore.getState().world).toBeNull();
    expect(useWorldStore.getState().restoreLast()).toBe(true);
    await idle();
    const st = useWorldStore.getState();
    expect(st.phase).toBe(2);
    expect(st.params.seed).toBe('r3-not-default');
    expect(st.params.oceanFraction).toBe(0.6);
    expect(worldKey(st.world!)).toBe(worldKey(world));
    expect(st.year).toBe(300);
    expect(st.session!.year).toBe(s.year);
    expect(st.session!.choices.length).toBe(s.choices.length);
    expect(st.session!.names.polity[0].name).toBe('テスタリア');
  });

  it('表示年が保存した進行より先なら、進行の最新年に収める', async () => {
    const { useWorldStore, RESUME_KEY } = await store();
    const r = JSON.parse(mem.get(RESUME_KEY)!);
    mem.set(RESUME_KEY, JSON.stringify({ ...r, year: 2999 }));
    await reload();
    useWorldStore.getState().restoreLast();
    await idle();
    expect(useWorldStore.getState().year).toBe(Math.max(0, s.year));
  });

  it('フェーズ 1 に戻ってから再読み込みすると、同じ大陸のフェーズ 1 に戻り、続きは残る', async () => {
    const { useWorldStore, loadResume, loadSessionSave } = await store();
    useWorldStore.getState().backToPhase1();
    expect(loadResume()!.phase).toBe(1);
    await reload();
    useWorldStore.getState().restoreLast();
    await idle();
    const st = useWorldStore.getState();
    expect(st.phase).toBe(1);
    expect(st.session).toBeNull();
    expect(worldKey(st.world!)).toBe(worldKey(world));
    expect(loadSessionSave(st.world!)?.year).toBe(s.year);
  });

  it('旧形式（歴史の自動保存だけ）や壊れた記録なら、戻さずに初期画面から始める', async () => {
    const { useWorldStore, parseResume, RESUME_KEY } = await store();
    mem.delete(RESUME_KEY);
    await reload();
    expect(useWorldStore.getState().restoreLast()).toBe(false);
    expect(useWorldStore.getState().busy).toBeNull();
    mem.set(RESUME_KEY, '{壊れた');
    expect(useWorldStore.getState().restoreLast()).toBe(false);
    for (const x of [null, 1, {}, { v: 2, phase: 1, phase1: spec }, { v: 1, phase: 3, phase1: spec }, { v: 1, phase: 1, phase1: { params: {}, ops: [] } }, { v: 1, phase: 1, phase1: { params: { seed: 'a' }, ops: [{ op: 'x' }] } }]) {
      expect(parseResume(x)).toBeNull();
    }
    // 項目が欠けていても読める所は既定値で補う
    expect(parseResume({ v: 1, phase: 1, phase1: { params: { seed: 'a' }, ops: [] } })).toMatchObject({ year: 0, historySeed: '', params: { seed: 'a' } });
  });
});

describe('自動保存を上書きする前の確認', () => {
  it('続きがなければ確かめない。あれば年・選択・改名が消える旨の文を出す', async () => {
    const { overwriteMessage } = await store();
    expect(overwriteMessage(null)).toBeNull();
    const m = overwriteMessage(s.save())!;
    expect(m).toContain(`${s.year} 年`);
    expect(m).toContain('改名 1 件');
    expect(m).toContain('消えます');
  });

  it('「この大陸で歴史を始める」: 取り消せば何も変わらず、了承すれば最初から始める', async () => {
    const { useWorldStore, loadSessionSave } = await store();
    await reload();
    useWorldStore.setState({ world, params: { ...spec.params }, phase1: spec });
    const before = JSON.stringify(loadSessionSave(world));
    expect(JSON.parse(before).year).toBe(s.year);
    let asked = '';
    useWorldStore.getState().startPhase2(false, (msg) => ((asked = msg), false));
    expect(asked).toContain('消えます');
    expect(useWorldStore.getState().busy).toBeNull();
    await new Promise((r) => setTimeout(r, 80));
    expect(useWorldStore.getState().session).toBeNull();
    expect(useWorldStore.getState().phase).toBe(1);
    expect(JSON.stringify(loadSessionSave(world))).toBe(before);

    useWorldStore.getState().startPhase2(false, () => true);
    await idle();
    expect(useWorldStore.getState().phase).toBe(2);
    expect(useWorldStore.getState().session!.year).toBeLessThan(s.year);
    expect(loadSessionSave(world)!.names).toBeUndefined();
  });

  it('続きから再開は確かめない。続きがない大陸で始めるときも確かめない', async () => {
    const { useWorldStore } = await store();
    // いまの自動保存を s の進行に戻す
    useWorldStore.setState({ session: s });
    useWorldStore.getState().setPolicy({});
    await reload();
    useWorldStore.setState({ world, params: { ...spec.params }, phase1: spec });
    let asked = 0;
    useWorldStore.getState().startPhase2(true, () => (asked++, false));
    await idle();
    expect(asked).toBe(0);
    expect(useWorldStore.getState().session!.year).toBe(s.year);
    mem.clear();
    await reload();
    useWorldStore.setState({ world, params: { ...spec.params }, phase1: spec });
    useWorldStore.getState().startPhase2(false, () => (asked++, false));
    await idle();
    expect(asked).toBe(0);
    expect(useWorldStore.getState().phase).toBe(2);
  });

  it('ファイルから読み込む: その大陸に別の続きがあれば確かめ、取り消せば自動保存も画面も変わらない', async () => {
    const { useWorldStore, loadSessionSave } = await store();
    // 自動保存は s の続き（60 ターン）。読み込むファイルは 10 ターン分の別の進行
    useWorldStore.setState({ session: s });
    useWorldStore.getState().setPolicy({});
    const before = JSON.stringify(loadSessionSave(world));
    const other = new HistorySession(world, spec, { ...DEFAULT_POLICY, tiers: [] });
    other.advance({ turns: 10 });
    await reload();
    let asked = '';
    useWorldStore.getState().loadSave(other.save(), (m) => ((asked = m), false));
    await idle();
    expect(asked).toContain('ファイルから読み込む');
    expect(useWorldStore.getState().world).toBeNull();
    expect(useWorldStore.getState().session).toBeNull();
    expect(JSON.stringify(loadSessionSave(world))).toBe(before);
    // 同じ内容のファイルなら確かめずに読む
    asked = '';
    useWorldStore.getState().loadSave(s.save(), () => false);
    await idle();
    expect(useWorldStore.getState().session!.year).toBe(s.year);
  });
});

describe('国のポップアップの位置（モバイル幅）', () => {
  it('右へ寄せても右辺（×）は地図の中に残る。左へは掴める幅だけ残して出せる。上下も収める', async () => {
    const { clampPopupPos } = await import('../../components/NationPopup');
    // 390px 幅: 地図は右のレール（56px）を除いた 334px、ポップアップは 100% − 1.5rem
    const pw = 334, w = 310;
    const r = clampPopupPos(12 + 40, 60, pw, 700, w);
    expect(r.left + w).toBeLessThanOrEqual(pw);
    expect(clampPopupPos(-500, -50, pw, 700, w)).toEqual({ left: 96 - w, top: 0 });
    // デスクトップ: 右端までは動かせ、はみ出しは止める
    expect(clampPopupPos(500, 100, 1200, 800, 400)).toEqual({ left: 500, top: 100 });
    expect(clampPopupPos(1000, 900, 1200, 800, 400)).toEqual({ left: 796, top: 756 });
  });
});

describe('特色の本文に計算の用語を残さない', () => {
  it('特化部門がない国は「特に偏った産業はない」。係数は小窓（meta）へ', async () => {
    const { industryText, traitLabelText, magicText } = await import('../../components/NationTab');
    const none = industryText({ kind: 'farming', category: 'none', topLq: 1.11, label: 'なし（最大は農業の特化係数 1.11）', specialties: [], facts: [], chain: [] } as never);
    expect(none.body).toBe('特に偏った産業はない');
    expect(none.meta.join()).toContain('特化係数 1.11');
    expect(traitLabelText('漁業（特化係数 2.04）')).toEqual({ body: '漁業', meta: ['特化係数 2.04'] });
    expect(traitLabelText('交易（通行税・関税）（特化係数 1.55）').body).toBe('交易（通行税・関税）');
    expect(traitLabelText('友好 [計算値・架空]').body).toBe('友好');
    expect(magicText({ kind: 'balanced', label: '魔石の充足は 軍事と産業がほぼ同じ（差 10 ポイント以内）', sacred: false } as never).body).toBe('魔石は軍事と産業にほぼ等しく回る');
  });

  it('実際の国の特色（全項目）の本文に、係数・計算・指数・小数・括弧タグ・不等号が出ない', async () => {
    const { industryText, traitLabelText, magicText } = await import('../../components/NationTab');
    const h = s.history!;
    const bodies = new Set<string>();
    let none = 0;
    for (const y of [Math.floor(s.year / 2), s.year]) {
      for (const p of politiesAt(h, y)) {
        const t = nationTraits(h, p.id, y);
        if (!t) continue;
        if (t.industry.category === 'none') none++;
        bodies.add(industryText(t.industry).body);
        bodies.add(magicText(t.magic).body);
        for (const k of ['regime', 'food', 'monsters', 'outlook', 'neighbors'] as const) bodies.add(traitLabelText(t[k].label).body);
      }
    }
    expect(bodies.size).toBeGreaterThan(5);
    for (const b of bodies) {
      expect(b).not.toMatch(/係数|計算|指数|閾値|[0-9]+\.[0-9]|\[|［|[<>]|ポイント/);
      expect(b.length).toBeGreaterThan(0);
    }
    // 特化部門のない国が含まれていて、その本文が言い換えられている
    if (none > 0) expect(bodies.has('特に偏った産業はない')).toBe(true);
  });
});
