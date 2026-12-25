// 次の作業 21 周目: 首都の改宗（convert・capitalConverts）の連鎖の最初の段を、起点の記録（History.faithOrigins）で書き分ける
// （engine/capitalConvertChain.ts・claimAudit.ts auditCapitalConvertChain。歴史エンジン版 28・乱数版 4 据え置き。docs/fix-report.md 次の作業 21 周目）
//  1. 6 シードで、首都の改宗の連鎖の最初の段がすべて記録から作り直した文と一致し、照合を通る（従来の推測の文は出ない）。
//     20 周目に記録と食い違っていた 19 件（首都での成立 17・改革派 2）は成立・改革派の文になり、伝わった元を書かない
//  2. 記録と食い違う文（従来の推測の文・別の州・別の経路・記録にない伝播元・計算値の型を名乗る段）は照合で落ちる。既存の段の検査（解釈の段に数値など）も通る
//  3. 記録がない写しは照合できない（legacy・推測として扱う）。記録どおりと混同させない
//  4. AI 文脈・年代記の構造化記録に格付けが載る
//  5. 歴史の結果・乱数・保存の形は変わらない（戦争の数・出来事の数・首都の改宗の件数が 20 周目と同じ）
// 測定値は `[nextP21 測定]` の行に出す
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, RELIGION_KIND, regionLabelOf, simulateHistory, type HistEvent, type History } from '../history';
import { CAPITAL_CONVERTS_LEGACY_GUESS, CAPITAL_CONVERTS_RECORDED, capitalConvertLead, capitalConvertLeadVia } from '../capitalConvertChain';
import { chainConflict, eventFaithRecord, eventOriginClaims } from '../originClaims';
import { auditCapitalConvertChain, auditEvent, capitalConvertExpectedLead, verifyEventRecord } from '../claimAudit';
import { buildPointContext } from '../../ai/context';
import { getGrid } from '../sphere';

const SEEDS = ['isekai', 'alpha', 'bravo', 'charlie', 'delta', 'echo'];
const histories = new Map<string, History>();
const hist = (seed: string) => {
  // 次の作業 22 周目追補: 版 29 で陸の人の移動が既定になった。この試験の固定値は版 28 の歴史（移動なし）の実測なので、
  // 移動なし（migration: false）の歴史で確かめる（移動なしの歴史は版 28 と同じ。移動ありの既定の歴史は nextP22・nextP22b）
  // 次の作業 49 周目（版 31）: 21 周目までの歴史の数を固定した試験なので、魔石の計算も当時のもの（crystalV30）で読む
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 }), { migration: false, crystalV30: true }));
  return histories.get(seed)!;
};
/** 17〜20 周目と同じ歴史（版 28。版 29 以降は移動なしの歴史）の戦争の数 */
const WARS: Record<string, number> = { isekai: 711, alpha: 778, bravo: 1020, charlie: 971, delta: 1021, echo: 756 };
/** 20 周目の測定（docs/fix-report.md 次の作業 20 周目 §4）: 首都の改宗の件数と、記録の経路が交易路でない件数（従来の推測の文と食い違っていたもの） */
const CAP_CONV_P20: Record<string, { total: number; other: number }> = {
  isekai: { total: 22, other: 2 }, alpha: { total: 34, other: 3 }, bravo: { total: 72, other: 2 },
  charlie: { total: 45, other: 2 }, delta: { total: 59, other: 7 }, echo: { total: 46, other: 3 },
};
/**
 * 次の作業 23 周目（版 30）: 出来事が比べる前のターンの首都・宗教をターンの終わりで控える形にしたため、宗教の段より後に首都が動いた
 * 次のターンの首都の改宗にも出来事が出るようになり、件数だけ増えた（スナップショット・乱数・記録は同じ。交易路でない件数 other は 20 周目と同じ）
 */
const CAP_CONV_TOTAL_V30: Record<string, number> = { isekai: 24, alpha: 35, bravo: 74, charlie: 48, delta: 59, echo: 46 };
const strip = (h: History): History => ({ ...h, faithOrigins: undefined, farmingOrigins: undefined });
const isCapConv = (e: HistEvent) => e.kind === 'convert' && e.about?.variant === 'capitalConverts';
const withEvent = (h: History, k: number, ev: HistEvent): History => ({ ...h, events: h.events.map((x, j) => (j === k ? ev : x)) });
/** 最初の段の文を差し替えた出来事（型つきの主張の文も同じに差し替える） */
const withLead = (e: HistEvent, text: string): HistEvent => ({ ...e, chain: [text, ...e.chain.slice(1)], claims: e.claims ? [{ ...e.claims[0], text }, ...e.claims.slice(1)] : e.claims });
/** 伝わった元を主張する言い回し（起点なしの文に出てはならない） */
const ASSERTS_SOURCE = /から交易路の伝播で|から伝わった|国教の影響で|植民で持ち込まれた|起点は/;
const nameOf = (h: History) => (p: number) => h.polities[p]?.name ?? '';

describe('版', () => {
  it('歴史エンジン版 28 以上・乱数版 4（連鎖の文の組み立て方だけを変える）', () => {
    // 次の作業 22 周目追補で 29（移動の既定オン）。今の版の固定は nextP22b.test.ts
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(28);
    expect(HISTORY_RNG_VERSION).toBe(4);
  });
});

describe('首都の改宗の連鎖の最初の段は記録で書き分け、すべて照合を通る（6 シード）', () => {
  const total = { events: 0, other: 0, founded: 0, reform: 0 };
  it.each(SEEDS)('%s', (seed) => {
    const h = hist(seed);
    expect(h.events.filter((e) => e.kind === 'war').length).toBe(WARS[seed]);
    const via: Record<string, number> = {};
    let n = 0, verified = 0, other = 0, legacyText = 0, noRecord = 0;
    const examples: string[] = [];
    h.events.forEach((e, k) => {
      if (!isCapConv(e)) return;
      n++;
      const a = auditCapitalConvertChain(h, k)!;
      expect(a.problems, `${seed} ${e.year} ${e.title}: ${a.problems.join(' / ')}`).toEqual([]);
      expect(a.grade).toBe('recorded');
      if (a.verified) verified++;
      // 記録から作り直した文と同じ。従来の推測の文は出ない
      const k2 = eventFaithRecord(h, k);
      expect(k2).toBeGreaterThanOrEqual(0);
      expect(e.chain[0]).toBe(capitalConvertExpectedLead(h, k2, e.about!.religion!));
      expect(e.chain[0]).not.toContain(CAPITAL_CONVERTS_LEGACY_GUESS);
      if (e.chain[0].includes(CAPITAL_CONVERTS_LEGACY_GUESS)) legacyText++;
      if (a.grade !== 'recorded') noRecord++;
      // 文から読む経路の種類 = 記録の経路の種類
      const rec = h.faithOrigins![k2];
      const v = capitalConvertLeadVia(e.chain[0]);
      expect(v).toBe(rec.kind);
      via[v] = (via[v] ?? 0) + 1;
      if (rec.kind !== 'trade') {
        other++;
        // 首都で成立した（起点なし）: 伝わった元を書かない
        expect(['founded', 'reform']).toContain(rec.kind);
        expect(rec.province).toBe(e.province);
        expect(e.chain[0]).not.toMatch(ASSERTS_SOURCE);
        expect(e.chain[0]).toMatch(/首都の.+で(改革派として)?成立した（起点なし/);
        if (examples.length < 2) examples.push(`${e.year}年 ${e.title}: ${e.chain[0]}`);
      } else {
        expect(e.chain[0]).toContain('から交易路の伝播で首都に広まる');
      }
      // 20 周目の食い違いの注記は出ない（文が記録どおりになった）
      for (const c of eventOriginClaims(h, k)) expect(chainConflict(h, k, c)).toBeNull();
      // 年代記の構造化記録: 段は解釈の欄のまま、格付けは記録どおり
      const r = verifyEventRecord(h, k);
      expect(r.chainOrigin).toMatchObject({ verified: true, grade: 'recorded', step: e.chain[0] });
      expect(r.chainOrigin!.label).toBe(`起点の記録どおり・fo:${k2}`);
      expect(r.interpretive.map((x) => x.text)).toContain(e.chain[0]);
      expect(r.computed).not.toContain(e.chain[0]);
      expect(e.claims?.[0]).toMatchObject({ nature: 'inference', text: e.chain[0] });
      // 既存の段の検査（解釈の段に数値など）は緩めずに通る
      expect(auditEvent(h, k, nameOf(h))).toEqual([]);
    });
    // 20 周目と同じ歴史（スナップショット）: 交易路でない件数は同じ。件数は版 30 で首都が動いた次のターンの出来事が増えた分だけ多い（CAP_CONV_TOTAL_V30）
    expect(n).toBe(CAP_CONV_TOTAL_V30[seed]);
    expect(other).toBe(CAP_CONV_P20[seed].other);
    expect(verified).toBe(n);
    expect(legacyText).toBe(0);
    expect(noRecord).toBe(0);
    total.events += n; total.other += other; total.founded += via.founded ?? 0; total.reform += via.reform ?? 0;
    console.log(`[nextP21 測定] ${seed} 首都の改宗 ${n} 件: 照合 ${verified}・経路の内訳 ${JSON.stringify(via)}・記録が見つからない ${noRecord}・従来の推測の文 ${legacyText}。20 周目に食い違っていた（交易路でない）${other} 件は成立・改革派の文に書き分けた`);
    for (const x of examples) console.log(`[nextP21 測定] ${seed} 例 ${x}`);
  }, 600_000);
  it('6 シードの合計: 20 周目の食い違い 19 件（成立 17・改革派 2）がすべて書き分けられた', () => {
    for (const s of SEEDS) hist(s);
    if (total.events === 0) return; // 単独実行（上の it.each を通らない）では数えない
    expect(total.other).toBe(19);
    expect(total.founded).toBe(17);
    expect(total.reform).toBe(2);
    console.log(`[nextP21 測定] 合計 首都の改宗 ${total.events} 件・交易路でない ${total.other}（成立 ${total.founded}・改革派 ${total.reform}）`);
  });
});

describe('記録と食い違う文は照合で落ちる', () => {
  const H = () => hist('delta');
  const pick = (kind: 'trade' | 'founded') => {
    const h = H();
    const k = h.events.findIndex((e, j) => isCapConv(e) && h.faithOrigins![eventFaithRecord(h, j)]?.kind === kind);
    expect(k).toBeGreaterThanOrEqual(0);
    return k;
  };
  const fails = (h: History, k: number) => {
    const a = auditCapitalConvertChain(h, k)!;
    expect(a.verified).toBe(false);
    expect(a.problems.length).toBeGreaterThan(0);
    expect(verifyEventRecord(h, k).chainOrigin?.verified).toBe(false);
    return a;
  };

  it('首都で成立した出来事に従来の推測の文・交易路の伝播元を書くと落ちる（推測の文には 20 周目の注記が残る）', () => {
    const h = H();
    const k = pick('founded');
    const e = h.events[k];
    expect(auditCapitalConvertChain(h, k)!.verified).toBe(true);
    const rel = h.religions[e.about!.religion!];
    // 従来の推測の文
    const guess = withEvent(h, k, withLead(e, `${rel.name}（${'?'}）が${CAPITAL_CONVERTS_LEGACY_GUESS}`));
    const a = fails(guess, k);
    expect(a.grade).toBe('mismatch');
    expect(a.problems.join(' ')).toMatch(/従来の推測の文/);
    const oc = eventOriginClaims(guess, k)[0];
    expect(chainConflict(guess, k, oc)).toMatch(/食い違う/);
    // 成立の記録に、隣の州からの交易路の伝播を書く（文の形は書き分けの形のまま、記録にない伝播元）
    const rec = h.faithOrigins![eventFaithRecord(h, k)];
    const nb = (e.province + 1) % h.map.provinces.length;
    const fake = capitalConvertLead(rel.name, RELIGION_KIND[rel.kind], { ...rec, kind: 'trade', from: nb }, eventFaithRecord(h, k), (p) => regionLabelOf(h, p));
    expect(fake).toContain('から交易路の伝播で');
    fails(withEvent(h, k, withLead(e, fake)), k);
  }, 600_000);

  it('交易路の起点の州・経路を言い換えた文、計算値の型を名乗る段、別の宗教を指す出来事は落ちる', () => {
    const h = H();
    const k = pick('trade');
    const e = h.events[k];
    const a0 = auditCapitalConvertChain(h, k)!;
    expect(a0.verified).toBe(true);
    // 起点の州を別の呼び名の州に変える
    const rk = eventFaithRecord(h, k);
    const rec = h.faithOrigins![rk];
    const lab = (p: number) => regionLabelOf(h, p);
    const rel = h.religions[rec.religion];
    // 呼び名が違う州（呼び名は一意でないので、同じ呼び名の州への言い換えは文では区別できない。ここでは呼び名が違う州を選ぶ）
    const other = h.map.provinces.findIndex((_p, j) => regionLabelOf(h, j) !== regionLabelOf(h, rec.from));
    expect(other).toBeGreaterThanOrEqual(0);
    const moved = capitalConvertLead(rel.name, RELIGION_KIND[rel.kind], { ...rec, from: other }, rk, lab);
    expect(moved).not.toBe(e.chain[0]);
    fails(withEvent(h, k, withLead(e, moved)), k);
    // 経路の言い換え（宣教師によって）
    fails(withEvent(h, k, withLead(e, e.chain[0].replace('交易路の伝播で', '宣教師によって'))), k);
    // 首都で成立したと書く（記録は交易路）
    const asFounded = capitalConvertLead(rel.name, RELIGION_KIND[rel.kind], { ...rec, kind: 'founded' }, rk, lab);
    fails(withEvent(h, k, withLead(e, asFounded)), k);
    // 段の型を計算値にする（記録どおりかは照合で決める段）
    const typed: HistEvent = { ...e, claims: [{ ...e.claims![0], nature: 'computed' }, ...e.claims!.slice(1)] };
    expect(fails(withEvent(h, k, typed), k).problems.join(' ')).toMatch(/計算値の型/);
    // 連鎖と型つきの主張の文が食い違う
    const split: HistEvent = { ...e, chain: [e.chain[0].replace('首都に広まる', '首都に伝わる'), ...e.chain.slice(1)] };
    fails(withEvent(h, k, split), k);
    // 出来事の宗教を別の宗教にする（出来事が指す記録が見つからない）
    const otherRel = (e.about!.religion! + 1) % h.religions.length;
    const a = fails(withEvent(h, k, { ...e, about: { ...e.about, religion: otherRel } }), k);
    expect(a.grade).toBe('norecord');
  }, 600_000);

  it('別のシードの歴史に持ち込んだ出来事は落ちる', () => {
    const h = H();
    const A = hist('alpha');
    const k = pick('trade');
    const ka = A.events.findIndex(isCapConv);
    expect(auditCapitalConvertChain(withEvent(A, ka, h.events[k]), ka)!.verified).toBe(false);
  }, 600_000);
});

describe('記録がない写しは照合できない（推測として扱う）', () => {
  it.each(['isekai', 'bravo'])('%s: 記録を落とした写しの首都の改宗はすべて legacy で、記録どおりにならない', (seed) => {
    const h = hist(seed);
    const L = strip(h);
    let n = 0;
    L.events.forEach((e, k) => {
      if (!isCapConv(e)) return;
      n++;
      const a = auditCapitalConvertChain(L, k)!;
      expect(a.grade).toBe('legacy');
      expect(a.verified).toBe(false);
      expect(a.expected).toBeNull();
      expect(a.problems.join(' ')).toMatch(/起点の記録がない写し/);
      const r = verifyEventRecord(L, k);
      expect(r.chainOrigin?.verified).toBe(false);
      expect(r.chainOrigin?.label).toMatch(/照合できない（推測として扱う）/);
      // 従来の推測の文が残る写し（20 周目より前の版の出来事）も legacy
      const old = withEvent(L, k, withLead(e, `x（y）が${CAPITAL_CONVERTS_LEGACY_GUESS}`));
      const b = auditCapitalConvertChain(old, k)!;
      expect(b.grade).toBe('legacy');
      expect(b.problems.join(' ')).toMatch(/従来の推測の文/);
    });
    expect(n).toBe(CAP_CONV_TOTAL_V30[seed]); // 23 周目: 版 30 の件数
    console.log(`[nextP21 測定] ${seed} 記録を落とした写し: 首都の改宗 ${n} 件がすべて照合できない（legacy・推測として扱う）`);
  }, 600_000);
});

describe('AI 文脈', () => {
  it.each(['isekai', 'delta'])('%s: 首都の改宗の連鎖の根拠に格付けが付く（記録どおり / 写しでは照合できない）', (seed) => {
    const h = hist(seed);
    const g = getGrid();
    let found = 0, legacy = 0;
    h.events.forEach((e, k) => {
      if (!isCapConv(e) || found >= 6) return;
      const cell = h.map.provinces[e.province].center;
      const ctx = buildPointContext(h.world, h, cell % g.W, Math.floor(cell / g.W), e.year);
      const ev = ctx.evidence.find((x) => x.ref === `ev:${k}` && x.label.startsWith('この州の出来事'));
      if (!ev) return;
      found++;
      expect(ev.nature).toBe('inference');
      expect(ev.label).toContain(`首都の改宗の起点の段: 起点の記録どおり・fo:${eventFaithRecord(h, k)}`);
      expect(ev.value).toContain(CAPITAL_CONVERTS_RECORDED);
      const L = buildPointContext(h.world, strip(h), cell % g.W, Math.floor(cell / g.W), e.year);
      const lv = L.evidence.find((x) => x.ref === `ev:${k}` && x.label.startsWith('この州の出来事'));
      expect(lv?.label).toMatch(/起点の記録がない写し・照合できない（推測として扱う）/);
      expect(lv?.label).not.toMatch(/起点の記録どおり/);
      legacy++;
    });
    expect(found).toBeGreaterThan(0);
    console.log(`[nextP21 測定] ${seed} AI 文脈: 首都の改宗の根拠 ${found} 件に記録どおりの格付け、写しでは ${legacy} 件が照合できない`);
  }, 600_000);
});

describe('歴史の結果・乱数・保存の形は変わらない', () => {
  it('文の組み立ては乱数・記録の追加を使わない（capitalConvertChain.ts はほかのモジュールを読まない）', () => {
    const src = readFileSync(new URL('../capitalConvertChain.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/^import /m);
    expect(src).not.toMatch(/rng|Math\.random|\.push\(/);
    const session = readFileSync(new URL('../historySession.ts', import.meta.url), 'utf8');
    expect(session).not.toMatch(/capitalConvertChain|faithOrigins/);
    // 生成側の変更は首都の改宗の最初の段を作る所だけ（記録を読むループは乱数を引かない）
    const hs = readFileSync(new URL('../history.ts', import.meta.url), 'utf8');
    const at = hs.indexOf('let capK = -1;');
    expect(at).toBeGreaterThan(0);
    expect(hs.slice(at, at + 600)).not.toMatch(/trng|rng\.|Math\.random|\.push\(/);
  });
  it('解釈の段に数を書かない（既存の検査「解釈の段に数値」を緩めない）', () => {
    const rec = { kind: 'trade' as const, year: 660, province: 3, from: 5 };
    for (const kind of ['trade', 'founded', 'reform', 'state', 'adopt'] as const) {
      const t = capitalConvertLead('ムツヘア泉教', '泉の信仰', { ...rec, kind }, 12, () => '河川沿いの平野（11°N）', () => 'ヘヴァ', 2);
      expect(t.replace(/（\d+°[NS]）/g, '')).not.toMatch(/\d/);
    }
    expect(capitalConvertLead('ムツヘア泉教', '泉の信仰', null, -1, () => '')).toMatch(/起点の記録が見つからない: 伝わった元は推測で書かない/);
  });
});
