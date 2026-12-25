// 次の作業 19 周目: 宗教・農耕の伝播の起点の記録（History.faithOrigins / farmingOrigins）と、表示の候補選びの記録どおりへの置き換え
// （歴史エンジン版 28・乱数版 4 据え置き。docs/fix-report.md 次の作業 19 周目）
//  1. 起点の記録は、記録の宗教・農耕の変化を 1 回ずつ覆い（宗教: 州ごとのその年の書き換えの連なりが前の記録 → この記録を結ぶ / 農耕: 農耕の始まった州ごとにちょうど 1 件）、
//     書き換えの時点の条件を満たす（交易路: その年に使える隣接で接し伝播の元が新しい宗教、国教: 起点が持ち主の首都、農耕: 起点が先に農耕を持つ隣の州 等）
//  2. 表示の矢印は記録どおりの起点から引く（候補の数・両方の条件はない）。記録を落とした写しでは従来の候補選びに戻る。記録と合わない変化は由来不明
//  3. 同化には記録を付けない（記録の種類にない。同化の矢印は従来どおり候補選び）
//  4. 歴史の結果は変わらない（17・18 周目と同じ戦争の数・宗教の変化の総数）。保存の形には起点の記録を出さない（AI 文脈は 20 周目から照合つきの主張を通して使う）
// 測定値は `[nextP19 測定]` の行に出す（期待値にはしない）
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, simulateHistory, type FaithOriginRecord, type FarmingOriginRecord, type History } from '../history';
import { linkOpenAt } from '../provinces';
import { faithAt, faithStats, faithStep, lastOrigins, moveStats, movesAt, originsOfYear, stepMoves, type FaithArrow } from '../../renderer/migrationArrows';

const SEEDS = ['isekai', 'alpha', 'bravo', 'charlie', 'delta', 'echo'];
const histories = new Map<string, History>();
const hist = (seed: string) => {
  // 次の作業 22 周目追補: 版 29 で陸の人の移動が既定になった。この試験の固定値は版 28 の歴史（移動なし）の実測なので、
  // 移動なし（migration: false）の歴史で確かめる（移動なしの歴史は版 28 と同じ。移動ありの既定の歴史は nextP22・nextP22b）
  // 次の作業 49 周目（版 31）: 21 周目までの歴史の数を固定した試験なので、魔石の計算も当時のもの（crystalV30）で読む
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 }), { migration: false, crystalV30: true }));
  return histories.get(seed)!;
};
/** 17・18 周目と同じ歴史（版 28）の戦争の数と、宗教の記録の変化の総数（18 周目 fix-report §1-2）。19 周目は歴史を変えない */
const WARS: Record<string, number> = { isekai: 711, alpha: 778, bravo: 1020, charlie: 971, delta: 1021, echo: 756 };
const FAITH_CHANGES: Record<string, number> = { isekai: 1131, alpha: 1426, bravo: 1721, charlie: 1880, delta: 1394, echo: 1581 };
/** 起点の記録を落とした写し（古い歴史・記録を欠いた写しと同じ。記録の object は共有する） */
const strip = (h: History): History => ({ ...h, faithOrigins: undefined, farmingOrigins: undefined });
/** 記録の object も新しくした写し（キャッシュを通らない） */
const fresh = (h: History, over: Partial<History>): History => ({ ...h, ...over, snapshots: h.snapshots.map((s) => ({ ...s })) });

describe('版', () => {
  it('歴史エンジン版 28 以上・乱数版 4（起点の記録は歴史を変えない）', () => {
    // 次の作業 22 周目追補で 29（移動の既定オン）。今の版の固定は nextP22b.test.ts
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(28);
    expect(HISTORY_RNG_VERSION).toBe(4);
  });
});

describe('宗教の起点の記録（6 シード）', () => {
  it.each(SEEDS)('%s: 記録の宗教の変化を 1 回ずつ覆い、書き換えの時点の条件を満たす', (seed) => {
    const h = hist(seed);
    const recs = h.faithOrigins!;
    expect(recs).toBeDefined();
    const P = h.map.provinces;
    const n = P.length;
    // 年の順（表示の二分探索の前提）
    for (let k = 1; k < recs.length; k++) expect(recs[k].year).toBeGreaterThanOrEqual(recs[k - 1].year);
    const kinds: Record<string, number> = {};
    let changes = 0, overwritten = 0;
    for (let k = 0; k < h.snapshots.length; k++) {
      const cur = h.snapshots[k];
      const year = cur.year;
      const prev = k > 0 ? h.snapshots[k - 1] : null;
      const prevRel = (i: number) => (prev ? prev.religion[i] : -1);
      const ys = originsOfYear(recs, year)!;
      // 州ごとの書き換えの連なり: 最初の直前の宗教 = 前の記録、次々につながり、最後 = この記録
      const byProv = new Map<number, FaithOriginRecord[]>();
      for (const r of ys) {
        kinds[r.kind] = (kinds[r.kind] ?? 0) + 1;
        expect(r.religion).not.toBe(r.fromReligion);
        if (!byProv.has(r.province)) byProv.set(r.province, []);
        byProv.get(r.province)!.push(r);
      }
      for (let i = 0; i < n; i++) {
        const chain = byProv.get(i);
        if (prevRel(i) !== cur.religion[i]) {
          changes++;
          expect(chain, `${seed} ${year} 州 ${i} の変化に記録がない`).toBeDefined();
        }
        if (!chain) continue;
        expect(chain[0].fromReligion, `${seed} ${year} 州 ${i}`).toBe(prevRel(i));
        for (let m = 1; m < chain.length; m++) expect(chain[m].fromReligion).toBe(chain[m - 1].religion);
        expect(chain[chain.length - 1].religion, `${seed} ${year} 州 ${i}`).toBe(cur.religion[i]);
        if (chain.length > 1) overwritten++;
      }
      // 書き換えの時点の条件
      const base = Int16Array.from({ length: n }, (_, i) => prevRel(i));
      for (const r of h.religions) if (r.founded === year) base[r.origin] = r.id;
      for (const r of ys) {
        if (r.kind === 'founded' || r.kind === 'reform') {
          // 起点なし。成立の州・年・改革派かどうかが宗教の記録と一致
          expect(r.from).toBe(-1);
          const rl = h.religions[r.religion];
          expect(rl.origin).toBe(r.province);
          expect(rl.founded).toBe(year);
          expect((rl.parent ?? -1) >= 0).toBe(r.kind === 'reform');
        } else if (r.kind === 'adopt') {
          // 起点なし（領内の多数派）。原則は国教化の出来事と照合する。出来事が出ないのは、
          // 国の最初の宗教のターン（前ターンに建国。stateCapPrev が未設定で sameCapital が偽）と、
          // 前ターンの宗教の区間の後で遷都したターン（宗教の区間の時点の首都が前回と違う）の 2 形だけ
          // （調整役の実測 2026-12-19: 出来事と合わない 11 件/6 シードは全てこのどちらか。記録は正しく、出来事の側の条件）
          expect(r.from).toBe(-1);
          expect([prev?.capital[r.polity!] ?? -1, cur.capital[r.polity!]]).toContain(r.province);
          const ev = h.events.some((e) => e.year === year && e.kind === 'convert' && e.about?.variant === 'stateFaith' && e.province === r.province && e.about.religion === r.religion);
          const firstTurn = (h.polities[r.polity!]?.founded ?? -Infinity) >= year - 10;
          const relocated = h.events.some((e) => e.year === year - 10 && e.kind === 'relocate' && e.polities?.includes(r.polity!));
          expect(ev || firstTurn || relocated, `${seed} ${year} adopt 州 ${r.province} 国 ${r.polity}`).toBe(true);
        } else if (r.kind === 'trade') {
          // 交易路: 起点の州から、その年に使える陸・近海の隣接で接し、起点のそのターンの初めの宗教が新しい宗教。収容力のない州には伝わらない
          expect(r.from).toBeGreaterThanOrEqual(0);
          const l = P[r.from].links.find((x) => x.to === r.province);
          expect(l, `${seed} ${year} 交易路 ${r.from}→${r.province}`).toBeDefined();
          expect(linkOpenAt(l!, year)).toBe(true);
          expect(base[r.from]).toBe(r.religion);
          expect(P[r.province].capacity).toBeGreaterThan(0);
        } else {
          // 国教: 起点は持ち主（前後の記録）の首都の州（宗教の区間の時点の首都 = 前の記録の首都。そのターンに建った国は今の記録の首都）
          expect(r.kind).toBe('state');
          const o = r.polity!;
          expect(o).toBeGreaterThanOrEqual(0);
          expect([prev?.owner[r.province] ?? -1, cur.owner[r.province]]).toContain(o);
          const pc = prev && o < prev.capital.length ? prev.capital[o] : -1;
          expect(r.from).toBe(pc >= 0 ? pc : cur.capital[o]);
          expect(r.from).not.toBe(r.province);
        }
      }
    }
    // 記録の種類は 5 つだけ（植民で信仰を持ち込む書き換えはない）
    expect(Object.keys(kinds).every((x) => ['trade', 'state', 'founded', 'reform', 'adopt'].includes(x))).toBe(true);
    // 歴史は変わらない: 宗教の記録の変化の総数は 18 周目と同じ（0 年の記録の分を除く）
    const changesAfter0 = changes - h.snapshots[0].religion.reduce((a, v) => a + (v !== -1 ? 1 : 0), 0);
    expect(changesAfter0).toBe(FAITH_CHANGES[seed]);
    console.info(`[nextP19 測定] ${seed} 宗教の起点の記録 ${recs.length} 件 ${JSON.stringify(kinds)} 同じターンで 2 度以上書き換わった州 ${overwritten}`);
  }, 600_000);
});

describe('農耕の起点の記録（6 シード）', () => {
  it.each(SEEDS)('%s: 農耕の始まった州ごとにちょうど 1 件で、起点は先に農耕を持つ隣の州（起源は起点なし）', (seed) => {
    const h = hist(seed);
    const recs = h.farmingOrigins!;
    expect(recs).toBeDefined();
    const P = h.map.provinces;
    const agri = h.agricultureYear;
    for (let k = 1; k < recs.length; k++) expect(recs[k].year).toBeGreaterThanOrEqual(recs[k - 1].year);
    const byProv = new Map<number, FarmingOriginRecord>();
    for (const r of recs) {
      expect(byProv.has(r.province), `${seed} 州 ${r.province} が 2 件`).toBe(false);
      byProv.set(r.province, r);
      expect(agri[r.province]).toBe(r.year);
    }
    let started = 0;
    for (let i = 0; i < P.length; i++) if (!Number.isNaN(agri[i])) { started++; expect(byProv.has(i), `${seed} 州 ${i} に記録がない`).toBe(true); }
    expect(recs.length).toBe(started);
    const cradleEvents = new Set(h.events.filter((e) => e.kind === 'agriculture').map((e) => e.province));
    const kinds: Record<string, number> = {};
    for (const r of recs) {
      kinds[r.kind] = (kinds[r.kind] ?? 0) + 1;
      if (r.kind === 'cradle') {
        expect(r.from).toBe(-1);
        expect(cradleEvents.has(r.province)).toBe(true);
      } else if (r.kind === 'colony') {
        const rt = (h.oceanRoutes ?? []).find((x) => x.id === r.route);
        expect(rt?.from).toBe(r.from);
        expect(rt!.colonies.some((c) => c.year === r.year && c.province === r.province)).toBe(true);
      } else {
        expect(r.kind).toBe('spread');
        // 起点は先に農耕を持つ（同じ年なら番号の小さい州か起源）
        const fa = agri[r.from];
        const fromRec = byProv.get(r.from);
        expect(fa < r.year || (fa === r.year && (r.from < r.province || fromRec?.kind === 'cradle')), `${seed} ${r.year} ${r.from}→${r.province}`).toBe(true);
        // 起点はその年に使える陸・近海の隣接か、それより前の年の外洋の航路でつながる州
        const land = P[r.province].links.some((l) => l.to === r.from && linkOpenAt(l, r.year));
        const ocean = (h.oceanRoutes ?? []).some((rt) => (rt.year < r.year && ((rt.from === r.from && rt.to === r.province) || (rt.to === r.from && rt.from === r.province)))
          || rt.colonies.some((c) => c.year < r.year && ((rt.from === r.from && c.province === r.province) || (c.province === r.from && rt.from === r.province))));
        expect(land || ocean, `${seed} ${r.year} ${r.from}→${r.province} が隣でない`).toBe(true);
      }
    }
    // 起源の出来事はすべて起点なしの記録
    for (const c of cradleEvents) expect(byProv.get(c)?.kind).toBe('cradle');
    console.info(`[nextP19 測定] ${seed} 農耕の起点の記録 ${recs.length} 件 / 州 ${P.length} ${JSON.stringify(kinds)}`);
  }, 600_000);
});

describe('表示: 記録どおりの起点から引く（6 シード）', () => {
  it.each(SEEDS)('%s: 宗教・農耕の矢印は記録の起点と一致し、記録の変化は 1 回ずつ数えられ、由来不明は 0', (seed) => {
    const h = hist(seed);
    const legacy = strip(h);
    let same = 0, diffFrom = 0, legacyAsTrade = 0, total = 0;
    let farmRec = 0, farmSame = 0, farmLegacyOnly = 0, farmRecOnly = 0;
    for (let k = 1; k < h.snapshots.length; k++) {
      const prev = h.snapshots[k - 1], cur = h.snapshots[k];
      const year = cur.year;
      const last = lastOrigins(h.faithOrigins, year)!;
      const s = faithStep(h, k);
      let diff = 0;
      for (let i = 0; i < cur.religion.length; i++) if (prev.religion[i] !== cur.religion[i]) diff++;
      expect(s.arrows.length + s.marks.filter((m) => m.changed).length + s.unknown.length).toBe(diff);
      expect(s.unknown).toEqual([]);
      for (const a of s.arrows) {
        expect(a.recorded).toBe(true);
        expect(a.candidates).toBeUndefined();
        expect(a.alsoState).toBeUndefined();
        const r = last.get(a.to)!;
        expect(r.religion).toBe(a.religion);
        expect(r.from).toBe(a.from);
        expect(r.kind).toBe(a.kind === 'trade' ? 'trade' : 'state');
        if (a.kind !== 'trade') expect(r.polity).toBe(a.polity);
      }
      for (const m of s.marks.filter((x) => x.kind === 'adopt')) expect(last.get(m.province)?.kind).toBe('adopt');
      // 従来の候補選びとの比べ（測定）
      const old = new Map<number, FaithArrow>(faithStep(legacy, k).arrows.map((a) => [a.to, a] as const));
      for (const a of s.arrows) {
        total++;
        const o = old.get(a.to);
        if (!o) continue;
        if (o.kind === a.kind && o.from === a.from) same++;
        else diffFrom++;
        if (o.kind === 'trade' && a.kind !== 'trade') legacyAsTrade++;
      }
      // 農耕の矢印（言語の表示）
      const lastF = lastOrigins(h.farmingOrigins, year)!;
      const lm = stepMoves(h, k);
      const lo = new Map(stepMoves(strip(h), k).arrows.filter((a) => a.kind === 'farming').map((a) => [a.to, a] as const));
      for (const a of lm.arrows) {
        if (a.kind === 'assimilation') { expect(a.recorded).toBeUndefined(); expect(a.candidates).toBeGreaterThanOrEqual(1); }
        if (a.kind !== 'farming') continue;
        farmRec++;
        expect(a.recorded).toBe(true);
        expect(a.candidates).toBeUndefined();
        const r = lastF.get(a.to)!;
        expect(r.kind).toBe('spread');
        expect(r.from).toBe(a.from);
        expect(r.culture).toBe(a.culture);
        const o = lo.get(a.to);
        if (!o) farmRecOnly++;
        else if (o.from === a.from) farmSame++;
        lo.delete(a.to);
      }
      farmLegacyOnly += lo.size;
      // 言語の変化も 1 回ずつ（16 周目と同じ数え方）
      let changed = 0;
      for (let i = 0; i < cur.culture.length; i++) if ((prev.culture[i] ?? -1) !== (cur.culture[i] ?? -1) && (cur.culture[i] ?? -1) >= 0) changed++;
      expect(lm.arrows.length + lm.splitMembers + lm.rootChanges + lm.unknown.length).toBe(changed);
    }
    const st = faithStats(h);
    expect(st.alsoState).toBe(0);
    expect(st.recorded).toBe(st.byKind.trade + st.byKind.state + st.byKind.colony);
    expect(st.changes).toBe(FAITH_CHANGES[seed]);
    const ms = moveStats(h);
    console.info(`[nextP19 測定] ${seed} 宗教の矢印 ${total} 本: 従来の候補選びと同じ起点・種類 ${same}、違う ${diffFrom}（うち従来は交易路・記録は国教/植民地 ${legacyAsTrade}）/ 内訳 ${JSON.stringify(st.byKind)} 由来不明 ${st.unknown}`);
    console.info(`[nextP19 測定] ${seed} 農耕の矢印（記録どおり）${farmRec} 本: 従来と同じ起点 ${farmSame}、記録だけ ${farmRecOnly}、従来だけ ${farmLegacyOnly} / 言語 ${JSON.stringify(ms.byKind)} 由来不明 ${ms.unknown}`);
  }, 600_000);
});

describe('記録がない歴史は従来の候補選びに戻る', () => {
  it('記録を落とした写しでは候補の数・両方の条件つきの従来の矢印になり、元の歴史の分類（記録どおり）には触れない', () => {
    const h = hist('isekai');
    const legacy = strip(h);
    let tradeWithCands = 0, alsoState = 0, farmWithCands = 0;
    for (let k = 1; k < h.snapshots.length; k++) {
      const s = faithStep(legacy, k);
      for (const a of s.arrows) {
        expect(a.recorded).toBeUndefined();
        if (a.kind === 'trade') { expect(a.candidates).toBeGreaterThanOrEqual(1); tradeWithCands++; }
        if (a.alsoState) alsoState++;
      }
      for (const a of stepMoves(legacy, k).arrows) {
        expect(a.recorded).toBeUndefined();
        if (a.kind === 'farming') { expect(a.candidates).toBeGreaterThanOrEqual(1); farmWithCands++; }
      }
      // 同じ記録の object を共有していても、元の歴史は記録どおり（キャッシュを分けている）
      for (const a of faithStep(h, k).arrows) expect(a.recorded).toBe(true);
    }
    expect(tradeWithCands).toBeGreaterThan(0);
    expect(alsoState).toBeGreaterThan(0); // 18 周目の測定: isekai 523 本
    expect(farmWithCands).toBeGreaterThan(0);
    // 窓の集計と凡例の切り替えの値
    expect(faithAt(legacy, 1110).recorded).toBe(false);
    expect(faithAt(h, 1110).recorded).toBe(true);
    expect(faithAt(h, 1110).alsoState).toBe(0);
    expect(movesAt(legacy, 540).farmingRecorded).toBe(false);
    expect(movesAt(h, 540).farmingRecorded).toBe(true);
    // 18 周目の 1110 年の窓の測定（矢印 54 本・うち 28 本は国教の条件も満たす）と、記録を落とした写しの値が同じ
    const m = faithAt(legacy, 1110);
    expect(m.total).toBe(54);
    expect(m.alsoState).toBe(28);
    // 記録がある歴史でも矢印の本数（変化の数）は同じで、経路の内訳が出る
    const r = faithAt(h, 1110);
    expect(r.total).toBe(54);
    expect(r.byKind.trade + r.byKind.state + r.byKind.colony).toBe(54);
    console.info(`[nextP19 測定] isekai 1110 年の窓: 記録どおり ${JSON.stringify(r.byKind)} / 従来 ${JSON.stringify(m.byKind)}（両方の条件 ${m.alsoState}）`);
  }, 600_000);

  it('記録があっても、ある変化の記録が欠けていれば候補選びに戻さず由来不明にする（矢印を捏造しない）', () => {
    const h0 = hist('isekai');
    const recs = h0.faithOrigins!;
    // 1000 年以降で、交易路の記録が最後の書き換えになっている変化を 1 つ選ぶ
    let target: FaithOriginRecord | null = null;
    let kk = -1;
    for (let k = 1; k < h0.snapshots.length && !target; k++) {
      const year = h0.snapshots[k].year;
      if (year < 1000) continue;
      for (const s of faithStep(h0, k).arrows) if (s.kind === 'trade') { target = lastOrigins(recs, year)!.get(s.to)!; kk = k; break; }
    }
    expect(target).not.toBeNull();
    const h = fresh(h0, { faithOrigins: recs.filter((r) => !(r.year === target!.year && r.province === target!.province)) });
    const s = faithStep(h, kk);
    expect(s.arrows.some((a) => a.to === target!.province)).toBe(false);
    expect(s.unknown.map((u) => u.province)).toContain(target!.province);
    // ほかの変化は記録どおりのまま
    expect(s.arrows.every((a) => a.recorded)).toBe(true);
    expect(faithStep(h0, kk).unknown).toEqual([]);
  }, 600_000);
});

describe('同化には起点の記録を付けない', () => {
  it('記録の種類に同化はなく、同化の矢印は従来どおり候補から選ぶ（モデルが起点の州を選んでいないため）', () => {
    const h = hist('isekai');
    const kinds = new Set((h.farmingOrigins ?? []).map((r) => r.kind));
    expect([...kinds].every((x) => ['spread', 'colony', 'cradle'].includes(x))).toBe(true);
    const src = readFileSync(new URL('../history.ts', import.meta.url), 'utf8');
    // 同化の書き換えの行に記録がない
    const assim = src.slice(src.indexOf('// 同化: 支配者の言葉は役所・軍・交易の言葉'), src.indexOf('// 宗教の発生'));
    expect(assim).not.toMatch(/Origins\.push/);
    let n = 0;
    for (let k = 1; k < h.snapshots.length; k++) for (const a of stepMoves(h, k).arrows) if (a.kind === 'assimilation') { n++; expect(a.recorded).toBeUndefined(); }
    expect(n).toBeGreaterThan(0);
    const legend = readFileSync(new URL('../../components/MapCanvas.tsx', import.meta.url), 'utf8');
    expect(legend).toMatch(/同化は、モデルが起点の区画を決めていない/);
  }, 600_000);
});

describe('凡例・保存・AI 文脈', () => {
  it('記録がある場合の凡例は「候補から選んだ」と書かず経路の内訳を出し、計算していないことを断定しない', () => {
    const map = readFileSync(new URL('../../components/MapCanvas.tsx', import.meta.url), 'utf8');
    const faithLegend = map.slice(map.indexOf('data-testid="faith-legend"'), map.indexOf('{world && <ControlBar />}'));
    const rec = faithLegend.slice(faithLegend.indexOf('faith.recorded'), faithLegend.indexOf(': \'交易路の伝播は、どの隣の区画から'));
    expect(rec).toMatch(/記録した経路と起点の区画から引く/);
    expect(rec).toMatch(/faith\.byKind\.trade/);
    expect(rec).not.toMatch(/選んで|候補/);
    expect(faithLegend).toMatch(/!faith\.recorded && faith\.alsoState > 0/);
    expect(faithLegend).toMatch(/信徒や宣教師の人数、改宗の進み具合は計算していない/);
    expect(faithLegend).not.toMatch(/宣教師が(運|広め|渡)|信徒が(移|増え)|布教した/);
    const movesLegend = map.slice(map.indexOf('data-testid="moves-legend"'), map.indexOf('data-testid="faith-legend"'));
    expect(movesLegend).toMatch(/moves\.farmingRecorded/);
    expect(movesLegend).toMatch(/農耕の伝播は、歴史の計算が記録した伝わった元の区画から引く/);
  });

  // 次の作業 20 周目で判断を変えた: AI 文脈・主張の検査は、起点の記録を originClaims.ts の主張と claimAudit.ts auditOriginClaim の照合を通してだけ使う
  // （照合を通らない文は計算値の根拠にしない。nextP20 で固定）。保存の形・定型文・出来事の主張の型には今も出さない
  it('保存の形・定型文・出来事の主張の型には起点の記録を出さず、AI 文脈は照合つきの起点の主張を通してだけ読む', () => {
    const session = readFileSync(new URL('../historySession.ts', import.meta.url), 'utf8');
    expect(session).not.toMatch(/faithOrigins|farmingOrigins/);
    for (const f of ['../../ai/context.ts', '../../ai/records.ts', '../claims.ts', '../claimTemplates.ts']) {
      expect(readFileSync(new URL(f, import.meta.url), 'utf8')).not.toMatch(/faithOrigins|farmingOrigins/);
    }
    const ctx = readFileSync(new URL('../../ai/context.ts', import.meta.url), 'utf8');
    expect(ctx).toMatch(/originEvidence/);
  });
});

describe('歴史の結果は変わらない', () => {
  it.each(SEEDS)('%s: 戦争の数は 17・18 周目と同じで、起点の記録を作っても読んでも記録・出来事は変わらない', (seed) => {
    const h = hist(seed);
    expect(h.events.filter((e) => e.kind === 'war').length).toBe(WARS[seed]);
    const sig = (x: History) => `${x.events.length}|${x.snapshots.length}|${(x.oceanRoutes ?? []).length}|${x.snapshots.reduce((a, s) => a + s.population.reduce((p, v) => p + v, 0) + s.owner.reduce((p, v) => p + v, 0) + s.religion.reduce((p, v) => p + v, 0) + s.culture.reduce((p, v) => p + v, 0), 0)}|${Array.from(x.agricultureYear).reduce((a, v) => a + (Number.isNaN(v) ? -1 : v), 0)}`;
    const before = sig(h);
    for (let y = 0; y <= 3000; y += 250) { faithAt(h, y); movesAt(h, y); faithAt(strip(h), y); movesAt(strip(h), y); }
    expect(sig(h)).toBe(before);
  }, 600_000);
});
