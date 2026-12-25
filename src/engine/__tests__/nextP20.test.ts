// 次の作業 20 周目: 宗教・農耕の起点の記録を、年代記の段・AI 文脈の根拠に使う（engine/originClaims.ts）と、主張の検査での照合（claimAudit.ts auditOriginClaim）
// （歴史エンジン版 28・乱数版 4 据え置き。docs/fix-report.md 次の作業 20 周目）
//  1. 記録から組み立てた起点の主張（州の時点の状態・出来事が指す記録）は、6 シードですべて照合を通る（計算値の根拠になる）
//  2. 記録と食い違う主張（起点の州・年・経路・記録の番号・文の言い換え・起点なしに伝わった元を書いた文・別の歴史の主張）は照合で落ちる
//  3. 記録がない歴史（記録を落とした写し）では従来の扱い: 起点を主張しない解釈の文になり、計算値にならない。記録がある歴史の従来の扱いの主張も落ちる
//  4. AI 文脈: 起点の主張は照合を通ったものだけ計算値。年代記（出来事の構造化記録）の起点の主張も同じ
//  5. 歴史の結果・保存の形・出来事の連鎖は変わらない
// 測定値は `[nextP20 測定]` の行に出す（期待値にはしない）
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, simulateHistory, type History } from '../history';
import { CAPITAL_CONVERTS_CHAIN_GUESS, ROOT_VIA, chainConflict, eventOriginClaims, faithOriginClaim, farmingOriginClaim, originText, type OriginClaim } from '../originClaims';
import { auditOriginClaim, originEvidence, verifyEventRecord } from '../claimAudit';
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
/** 17〜19 周目と同じ歴史（版 28。版 29 以降は移動なしの歴史）の戦争の数。20 周目は歴史を変えない */
const WARS: Record<string, number> = { isekai: 711, alpha: 778, bravo: 1020, charlie: 971, delta: 1021, echo: 756 };
const strip = (h: History): History => ({ ...h, faithOrigins: undefined, farmingOrigins: undefined });
/** 年代記・AI 文脈に載る州の時点（AI 文脈の参照年の代表） */
const YEARS = [500, 1000, 1500, 2000, 2500, 3000];
const ORIGIN_EVENT = (k: string) => k === 'religion' || k === 'convert' || k === 'agriculture';
/** 起点を主張する言い回し（起点なしの文・従来の扱いの文に出てはならない） */
const ASSERTS_SOURCE = /から交易路の伝播で|から伝わった|国教の影響で|植民で持ち込まれた|起点は/;

describe('版', () => {
  it('歴史エンジン版 28 以上・乱数版 4（起点の主張は記録を読むだけ）', () => {
    // 次の作業 22 周目追補で 29（移動の既定オン）。今の版の固定は nextP22b.test.ts
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(28);
    expect(HISTORY_RNG_VERSION).toBe(4);
  });
});

describe('記録から組み立てた起点の主張はすべて照合を通る（6 シード）', () => {
  it.each(SEEDS)('%s', (seed) => {
    const h = hist(seed);
    const n = h.map.provinces.length;
    // 州の時点の状態
    const st = { faith: 0, faithOk: 0, farming: 0, farmingOk: 0, none: 0, root: 0, untraced: 0, limit: 0, maxHops: 0 };
    const via: Record<string, number> = {};
    for (const y of YEARS) {
      for (let p = 0; p < n; p++) {
        if (h.map.provinces[p].capacity <= 0) continue;
        for (const c of [faithOriginClaim(h, p, y), farmingOriginClaim(h, p, y)]) {
          const a = auditOriginClaim(h, c);
          expect(a.problems, `${seed} ${y} 州 ${p} ${c.topic}: ${a.problems.join(' / ')}`).toEqual([]);
          expect(c.grade).toBe('recorded');
          if (c.topic === 'faith') { st.faith++; if (a.ok) st.faithOk++; } else { st.farming++; if (a.ok) st.farmingOk++; }
          via[`${c.topic}:${c.via}`] = (via[`${c.topic}:${c.via}`] ?? 0) + 1;
          if (c.via === 'none') st.none++;
          else st[c.traceEnd as 'root' | 'untraced' | 'limit']++;
          st.maxHops = Math.max(st.maxHops, c.trace.length - 1);
          // 起点なしの種類は起点の州が −1 で、伝わった元を書かない
          if (ROOT_VIA.has(c.via) || c.via === 'none') { expect(c.from).toBe(-1); expect(c.text).not.toMatch(ASSERTS_SOURCE); }
          else { expect(c.from).toBeGreaterThanOrEqual(0); expect(c.text).toContain(`州 #${c.from}`); }
        }
      }
    }
    // 出来事が指す記録
    const ev = { events: 0, claims: 0, ok: 0, missing: 0, capConv: 0, capConvTrade: 0, capConvOther: 0 };
    const missingKinds: Record<string, number> = {};
    const otherKinds: Record<string, number> = {};
    h.events.forEach((e, k) => {
      if (!ORIGIN_EVENT(e.kind) || (e.kind === 'religion' && e.about?.variant === 'militant')) return;
      ev.events++;
      const cs = eventOriginClaims(h, k);
      if (!cs.length) { ev.missing++; missingKinds[`${e.kind}:${e.about?.variant ?? ''}`] = (missingKinds[`${e.kind}:${e.about?.variant ?? ''}`] ?? 0) + 1; return; }
      for (const c of cs) {
        ev.claims++;
        const a = auditOriginClaim(h, c);
        expect(a.problems, `${seed} 出来事 ${k} ${e.title}: ${a.problems.join(' / ')}`).toEqual([]);
        if (a.ok) ev.ok++;
        if (e.kind === 'convert' && e.about?.variant === 'capitalConverts') {
          ev.capConv++;
          // 21 周目: 連鎖の最初の段は記録で書き分けた文（従来の「交易路・隣の州から首都に広まる」は出ない）。食い違いの注記も出ない
          // （従来の文が残る歴史での注記は nextP21 で確かめる）
          expect(e.chain.some((t) => t.includes(CAPITAL_CONVERTS_CHAIN_GUESS))).toBe(false);
          expect(chainConflict(h, k, c)).toBeNull();
          expect(verifyEventRecord(h, k).origins?.[0].conflict).toBeUndefined();
          if (c.via === 'trade') ev.capConvTrade++;
          else { ev.capConvOther++; otherKinds[c.via] = (otherKinds[c.via] ?? 0) + 1; }
        }
        if (e.kind === 'religion') expect(['founded', 'reform']).toContain(c.via);
        if (e.kind === 'convert' && e.about?.variant === 'stateFaith') expect(c.via).toBe('adopt');
        if (e.kind === 'agriculture') expect(c.via).toBe('cradle');
      }
      // 年代記の構造化記録にも同じ主張が照合済みで載る
      const r = verifyEventRecord(h, k);
      expect(r.origins?.map((o) => o.id)).toEqual(cs.map((c) => c.id));
      expect(r.origins?.every((o) => o.verified)).toBe(true);
    });
    expect(ev.missing, `${seed} 記録の見つからない出来事 ${JSON.stringify(missingKinds)}`).toBe(0);
    console.log(`[nextP20 測定] ${seed} 州の時点の主張: 宗教 ${st.faithOk}/${st.faith}・農耕 ${st.farmingOk}/${st.farming} 照合（記録なし none ${st.none}、辿った列 root ${st.root}・辿れない ${st.untraced}・上限 ${st.limit}、最大 ${st.maxHops} 段）経路 ${JSON.stringify(via)}`);
    console.log(`[nextP20 測定] ${seed} 出来事の主張: 対象の出来事 ${ev.events}・主張 ${ev.claims}・照合 ${ev.ok}・記録が見つからない ${ev.missing}。首都の改宗 ${ev.capConv}（記録は交易路 ${ev.capConvTrade}・それ以外 ${ev.capConvOther} ${JSON.stringify(otherKinds)}。21 周目から連鎖はどちらも記録で書き分ける）`);
    if (seed === 'isekai') {
      const ex = h.events.findIndex((e) => e.kind === 'convert' && e.about?.variant === 'capitalConverts');
      if (ex >= 0) console.log(`[nextP20 測定] isekai 例 ${h.events[ex].year}年 ${h.events[ex].title}: ${eventOriginClaims(h, ex)[0]?.text}`);
    }
  }, 600_000);
});

describe('記録と食い違う主張は照合で落ちる', () => {
  const h = () => hist('isekai');
  const find = (pred: (c: OriginClaim) => boolean, topic: 'faith' | 'farming'): OriginClaim => {
    const H = h();
    for (const y of [1000, 2000, 3000]) for (let p = 0; p < H.map.provinces.length; p++) {
      const c = topic === 'faith' ? faithOriginClaim(H, p, y) : farmingOriginClaim(H, p, y);
      if (pred(c)) return c;
    }
    throw new Error('例がない');
  };
  const fails = (c: OriginClaim) => { const a = auditOriginClaim(h(), c); expect(a.ok).toBe(false); expect(a.problems.length).toBeGreaterThan(0); return a.problems; };

  it('起点の州・年・経路・記録の番号・辿った列を変えると落ちる（文を作り直しても落ちる）', () => {
    const H = h();
    const c = find((x) => x.via === 'trade' && x.trace.length > 2, 'faith');
    expect(auditOriginClaim(H, c).ok).toBe(true);
    const other = (c.from + 1) % H.map.provinces.length;
    // 起点の州を変え、文もその値から作り直した主張（文と値は自己一致するが記録と違う）
    const moved = { ...c, from: other };
    fails({ ...moved, text: originText(H, moved) });
    const later = { ...c, year: c.year! + 10 };
    fails({ ...later, text: originText(H, later) });
    const asState = { ...c, via: 'state' as const, polity: 0 };
    fails({ ...asState, text: originText(H, asState) });
    fails({ ...c, record: c.record - 1 });
    fails({ ...c, trace: c.trace.slice(0, 1) });
    fails({ ...c, religion: (c.religion! + 1) % H.religions.length });
    const f = find((x) => x.via === 'spread', 'farming');
    expect(auditOriginClaim(H, f).ok).toBe(true);
    const fm = { ...f, from: (f.from + 1) % H.map.provinces.length };
    fails({ ...fm, text: originText(H, fm) });
  }, 600_000);

  it('文の言い換え・起点なしの記録に伝わった元を書いた文・記録にない起点を主張する文は落ちる', () => {
    const H = h();
    const c = find((x) => x.via === 'trade', 'faith');
    fails({ ...c, text: c.text.replace('交易路の伝播で', '宣教師によって') });
    // 起点なし（成立）の記録に、伝わった元を書く
    const fd = find((x) => x.via === 'founded', 'faith');
    expect(auditOriginClaim(H, fd).ok).toBe(true);
    const fake = { ...fd, via: 'trade' as const, from: (fd.province + 1) % H.map.provinces.length };
    const p1 = fails({ ...fake, text: originText(H, fake) });
    expect(p1.join(' ')).toMatch(/via|from|文/);
    fails({ ...fd, from: (fd.province + 1) % H.map.provinces.length });
    // 記録のない州・時点（初めから祖霊・精霊信仰）に、記録の起点を主張する
    const none = find((x) => x.via === 'none', 'faith');
    expect(auditOriginClaim(H, none).ok).toBe(true);
    const claimed = { ...none, via: 'trade' as const, from: 0, year: none.asOf, record: 0 };
    fails({ ...claimed, text: originText(H, claimed) });
    // 農耕の起源（cradle）に伝わった元を書く
    const cr = find((x) => x.via === 'cradle', 'farming');
    expect(auditOriginClaim(H, cr).ok).toBe(true);
    const cs = { ...cr, via: 'spread' as const, from: (cr.province + 1) % H.map.provinces.length };
    fails({ ...cs, text: originText(H, cs) });
    // 時点の区切りが合わない
    fails({ ...c, asOf: c.asOf + 5 });
  }, 600_000);

  it('別の歴史の主張・出来事の主張の出来事を差し替えたものは落ちる', () => {
    const H = h();
    const A = hist('alpha');
    const c = find((x) => x.via === 'trade', 'faith');
    expect(auditOriginClaim(A, c).ok).toBe(false);
    const k = H.events.findIndex((e) => e.kind === 'convert' && e.about?.variant === 'capitalConverts');
    const ec = eventOriginClaims(H, k)[0];
    expect(auditOriginClaim(H, ec).ok).toBe(true);
    const k2 = H.events.findIndex((e, j) => j > k && e.kind === 'convert');
    fails({ ...ec, event: k2 });
  }, 600_000);

  it('照合を通らない主張は計算値の根拠にならない（性質を computed と書いても originEvidence は解釈にする）', () => {
    const H = h();
    const c = find((x) => x.via === 'trade', 'faith');
    const bad = { ...c, from: (c.from + 1) % H.map.provinces.length, nature: 'computed' as const };
    const v = originEvidence(H, bad);
    expect(v.nature).toBe('inference');
    expect(v.verified).toBe(false);
    expect(v.reason).toBeTruthy();
    expect(originEvidence(H, c).nature).toBe('computed');
  }, 600_000);
});

describe('記録がない歴史は従来の扱い', () => {
  it('記録を落とした写しの主張は起点を主張しない解釈で、計算値にならない。記録がある歴史の従来の扱いの主張は落ちる', () => {
    const H = hist('isekai');
    const L = strip(H);
    let n = 0;
    for (let p = 0; p < H.map.provinces.length; p += 7) {
      for (const c of [faithOriginClaim(L, p, 2000), farmingOriginClaim(L, p, 2000)]) {
        n++;
        expect(c.grade).toBe('legacy');
        expect(c.nature).toBe('inference');
        expect(c.from).toBe(-1);
        expect(c.text).toMatch(/起点の記録がない歴史/);
        expect(c.text).toMatch(/起点を主張しない/);
        expect(c.text).not.toMatch(/から交易路の伝播で|から伝わった|国教の影響で|植民で持ち込まれた/);
        const v = originEvidence(L, c);
        expect(v.nature).toBe('inference');
        expect(v.verified).toBe(false);
        // 記録がある歴史に従来の扱いの主張を持ち込むと落ちる
        expect(auditOriginClaim(H, c).problems.join(' ')).toMatch(/起点の記録がある歴史/);
        // 従来の扱いの主張を computed と書いても計算値にならない
        expect(originEvidence(L, { ...c, nature: 'computed' }).nature).toBe('inference');
      }
    }
    // 出来事の主張も従来の扱い（年代記の構造化記録で verified にならない）
    let evN = 0;
    L.events.forEach((e, k) => {
      if (!ORIGIN_EVENT(e.kind) || evN > 40) return;
      const cs = eventOriginClaims(L, k);
      for (const c of cs) { evN++; expect(c.grade).toBe('legacy'); }
      const r = verifyEventRecord(L, k);
      for (const o of r.origins ?? []) { expect(o.verified).toBe(false); expect(o.grade).toBe('legacy'); }
    });
    expect(evN).toBeGreaterThan(0);
    // 記録の object を共有する写しでも、元の歴史の主張は記録どおりのまま（キャッシュは記録の一覧ごと）
    expect(faithOriginClaim(H, 0, 2000).grade).toBe('recorded');
    console.log(`[nextP20 測定] isekai 記録を落とした写し: 州の時点の主張 ${n} 件・出来事の主張 ${evN} 件がすべて従来の扱い（解釈）`);
  }, 600_000);
});

describe('AI 文脈', () => {
  it.each(['isekai', 'bravo', 'echo'])('%s: 起点の主張は照合を通ったものだけ計算値で、記録を落とした写しでは解釈', (seed) => {
    const h = hist(seed);
    const g = getGrid();
    const year = 2000;
    // 歴史のある陸の州の中心のセル（州 10 件ごと）
    const cells: number[] = [];
    for (let p = 0; p < h.map.provinces.length; p += 10) if (h.map.provinces[p].capacity > 0) cells.push(h.map.provinces[p].center);
    let total = 0, computed = 0, faithSrc = 0, events = 0;
    for (const cell of cells.slice(0, 30)) {
      const ctx = buildPointContext(h.world, h, cell % g.W, Math.floor(cell / g.W), year);
      const os = ctx.evidence.filter((e) => e.origin);
      expect(os.some((e) => e.label.startsWith('宗教の起点'))).toBe(true);
      expect(os.some((e) => e.label.startsWith('農耕の起点'))).toBe(true);
      for (const e of os) {
        total++;
        const a = auditOriginClaim(h, e.origin!.claim);
        expect(e.nature).toBe(a.ok ? 'computed' : 'inference');
        expect(e.origin!.verified).toBe(a.ok);
        expect(e.ref).toBe(e.origin!.claim.id);
        expect(e.value).toBe(e.origin!.claim.text);
        if (e.nature === 'computed') { computed++; expect(e.label).toMatch(/起点の記録どおり/); }
        if (e.origin!.claim.from >= 0) faithSrc++;
        if (e.label.startsWith('出来事の起点')) events++;
        // 年の数量は記録の年
        if (e.origin!.claim.year !== null) expect(e.quantities?.[0]).toMatchObject({ value: e.origin!.claim.year, unit: '年', role: 'year' });
      }
      const L = buildPointContext(h.world, strip(h), cell % g.W, Math.floor(cell / g.W), year);
      for (const e of L.evidence.filter((x) => x.origin)) {
        expect(e.nature).toBe('inference');
        expect(e.label).toMatch(/起点の記録なし・従来の扱い/);
        expect(e.value).not.toMatch(/から交易路の伝播で|から伝わった/);
      }
    }
    expect(computed).toBe(total);
    console.log(`[nextP20 測定] ${seed} AI 文脈（${year}年・${Math.min(30, cells.length)} 地点）: 起点の主張 ${total} 件・照合 ${computed} 件（起点の州あり ${faithSrc}・出来事の起点 ${events}）`);
  }, 600_000);
});

describe('歴史の結果・保存の形・出来事の連鎖は変わらない', () => {
  it.each(SEEDS)('%s: 戦争の数が同じで、起点の主張を作っても記録・出来事は変わらない', (seed) => {
    const h = hist(seed);
    expect(h.events.filter((e) => e.kind === 'war').length).toBe(WARS[seed]);
    const before = JSON.stringify([h.events.length, h.faithOrigins!.length, h.farmingOrigins!.length, h.events.slice(0, 50).map((e) => e.chain)]);
    for (let p = 0; p < h.map.provinces.length; p += 13) { faithOriginClaim(h, p, 1500); farmingOriginClaim(h, p, 1500); }
    h.events.forEach((e, k) => { if (ORIGIN_EVENT(e.kind)) eventOriginClaims(h, k); });
    expect(JSON.stringify([h.events.length, h.faithOrigins!.length, h.farmingOrigins!.length, h.events.slice(0, 50).map((e) => e.chain)])).toBe(before);
  }, 600_000);

  it('保存の形・定型文・出来事の生成には触れない（起点の主張は originClaims.ts の読み取りだけ）', () => {
    const session = readFileSync(new URL('../historySession.ts', import.meta.url), 'utf8');
    expect(session).not.toMatch(/originClaims|faithOrigins|farmingOrigins/);
    for (const f of ['../history.ts', '../claimTemplates.ts', '../claims.ts']) expect(readFileSync(new URL(f, import.meta.url), 'utf8')).not.toMatch(/originClaims/);
    const src = readFileSync(new URL('../originClaims.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/\.push\(\{|rng|Math\.random/);
  });
});
