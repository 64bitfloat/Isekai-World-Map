// UI 周回ラウンド 1: 国名・首都名の改名（表示層）と、本文とメタ情報の分離
// - 改名は進行の保存に入り、保存 → 再開（再読み込み）で保たれる。歴史の計算・根拠は元の名前のまま
// - 候補は同じ言語モデルの命名規則で 8〜12 件、別の回は別の候補。乱数は表示用で歴史に触れない
// - 文の中の名前の差し替えは、別の語の一部（前後が片仮名）には当てない
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_POLICY, HistorySession, parseNames, parseSave } from '../historySession';
import { buildPhase1, newPhase1 } from '../continentSpec';
import { snapshotAt } from '../history';
import { splitMeta } from '../../components/ui';

// ストアの自動保存が使う localStorage（node には無いので最小の代わり）
const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};

const spec = newPhase1({ seed: 'isekai' });
const world = buildPhase1(spec);

let s: HistorySession;
let target = -1;
beforeAll(() => {
  s = new HistorySession(world, spec, { ...DEFAULT_POLICY, tiers: [] });
  s.advance({ turns: 40 });
  const snap = snapshotAt(s.history!, s.year);
  target = snap.capital.findIndex((c) => c >= 0);
});

describe('改名の保存', () => {
  it('壊れた項目は捨て、正しい項目だけ読む', () => {
    const n = parseNames({ polity: { 3: { orig: 'ア', name: ' イ ' }, x: { orig: 'a', name: 'b' }, 4: { orig: 'a', name: '  ' } }, capital: { 7: { orig: 1, name: 'b' } } });
    expect(n).toEqual({ polity: { 3: { orig: 'ア', name: 'イ' } }, capital: {} });
    expect(parseNames(null)).toEqual({ polity: {}, capital: {} });
  });

  it('改名は保存に入り、保存から再開しても保たれる。改名なしなら保存に names を書かない', async () => {
    expect('names' in s.save()).toBe(false);
    const { useWorldStore } = await import('../../store/useWorldStore');
    const { polityNameOf, polityTitleOf, applyRenames } = await import('../../components/names');
    useWorldStore.setState({ world, history: s.history, session: s, year: s.year });
    const h = s.history!;
    const orig = h.polities[target].name;
    useWorldStore.getState().renamePolity(target, 'テスタリア');
    expect(polityNameOf(h, target)).toBe('テスタリア');
    expect(polityTitleOf(h, target, s.year).startsWith('テスタリア')).toBe(true);
    // 歴史の計算の名前は変えない
    expect(h.polities[target].name).toBe(orig);
    // 文の中の差し替え: 単独の語は差し替え、別の片仮名語の一部は差し替えない
    expect(applyRenames(`${orig}が独立した`)).toBe('テスタリアが独立した');
    expect(applyRenames(`ア${orig}の地`)).toBe(`ア${orig}の地`);

    // 自動保存（localStorage）から読み直して再開する = 再読み込み
    const raw = [...mem.values()].at(-1)!;
    const save = parseSave(JSON.parse(raw))!;
    expect(save.names?.polity[target]).toEqual({ orig, name: 'テスタリア' });
    const r = HistorySession.restore(world, save);
    expect(r.names.polity[target].name).toBe('テスタリア');
    expect(r.history!.polities[target].name).toBe(orig);
    // やり直し（巻き戻し）でも改名を引き継ぐ
    expect(s.rewind(s.year).names.polity[target].name).toBe('テスタリア');

    // 元に戻すと保存から消える
    useWorldStore.getState().renamePolity(target, null);
    expect(polityNameOf(h, target)).toBe(orig);
    expect(parseSave(JSON.parse([...mem.values()].at(-1)!))!.names).toBeUndefined();
  });

  it('やり直しで同じ id が別の国（元の名前が違う）になったら、改名を当てない', async () => {
    const { polityNameOf } = await import('../../components/names');
    const h = s.history!;
    s.names = { polity: { [target]: { orig: '別の国', name: 'テスタリア' } }, capital: {} };
    expect(polityNameOf(h, target)).toBe(h.polities[target].name);
    s.names = { polity: {}, capital: {} };
  });
});

describe('命名規則の候補', () => {
  it('国名の候補は 8〜12 件・重複なし・元の名前を含まない。別の回は別の候補。歴史は変わらない', async () => {
    const { polityNameCandidates } = await import('../../components/names');
    const h = s.history!;
    const before = JSON.stringify(h.polities.map((p) => p.name)) + h.events.length;
    const a = polityNameCandidates(h, target, s.year, 0);
    const b = polityNameCandidates(h, target, s.year, 1);
    expect(a.length).toBeGreaterThanOrEqual(8);
    expect(a.length).toBeLessThanOrEqual(12);
    expect(new Set(a.map((c) => c.name)).size).toBe(a.length);
    expect(a.some((c) => c.name === h.polities[target].name)).toBe(false);
    expect(a.map((c) => c.name)).not.toEqual(b.map((c) => c.name));
    // 同じ回は同じ候補（表示用の乱数は回ごとに決まる）
    expect(polityNameCandidates(h, target, s.year, 0)).toEqual(a);
    expect(JSON.stringify(h.polities.map((p) => p.name)) + h.events.length).toBe(before);
  });

  it('首都名の候補は語義（地名要素の意味）つき', async () => {
    const { capitalNameCandidates } = await import('../../components/names');
    const h = s.history!;
    const snap = snapshotAt(h, s.year);
    const caps = [...snap.capital].filter((c) => c >= 0);
    const found = caps.map((c) => capitalNameCandidates(h, c, 0)).find((xs) => xs.length > 0);
    expect(found).toBeDefined();
    expect(found!.length).toBeGreaterThanOrEqual(8);
    for (const c of found!) expect(c.gloss).toMatch(/『.+』/);
  });
});

describe('本文とメタ情報の分離', () => {
  it('括弧書きの計算・解釈の注記は本文から外し、情報として残す', () => {
    const r = splitMeta('川の合流点に町が育った（解釈・架空）。港がある（計算値: 河口）');
    expect(r.body).toBe('川の合流点に町が育った。港がある');
    expect(r.meta).toEqual(['解釈・架空', '計算値: 河口']);
  });

  it('メタの語を含まない括弧は本文に残す。判定の手続きの段は本文を空にして全文を情報へ', () => {
    expect(splitMeta('北の王国（のちの帝国）が栄えた').body).toBe('北の王国（のちの帝国）が栄えた');
    const p = splitMeta('戦争の判定で 0.42 を超えた');
    expect(p.body).toBe('');
    expect(p.meta).toEqual(['戦争の判定で 0.42 を超えた']);
  });
});
