// 版間比較・保存再生比較の要約を JSON に書く（ループ 8 の P2-6）。重いので既定では実行しない。
// 単独で実行: LOOP_R8_DIGEST=/tmp/out.json npx vitest run loopR8Digest
// 版間比較: scripts/audit-version-compare.sh <比べるコミット>（このファイルと historyDigest.ts を古いコミットの作業ツリーに写して両方で実行する）
// 依存するのは版 13 以降にある API（generateWorld・simulateHistory・HistorySession・AUDIT_POLICY・buildPhase1）だけ。
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, simulateHistory } from '../history';
import { HistorySession, parseSave } from '../historySession';
import { AUDIT_POLICY } from '../decisionAudit';
import { buildPhase1, newPhase1 } from '../continentSpec';
import * as digestModule from '../historyDigest';
import { choicesDigest, historyDigest, stableJson } from '../historyDigest';
import { appendFileSync } from 'node:fs';

/** 項目ごとの内訳（ループ 10 の P2-4。古い版の historyDigest.ts にはないので、あれば使う） */
const breakdown = (h: Parameters<typeof historyDigest>[0]) => (digestModule as { digestBreakdown?: (x: typeof h) => Record<string, string> }).digestBreakdown?.(h) ?? null;

const OUT = process.env.LOOP_R8_DIGEST;
/**
 * 出来事の内容の書き出し（ループ 11 の P2-4）: 指定すると、実行ごとに出来事のすべての項目（stableJson）を 1 行 1 実行の JSON Lines で書く。
 * 版間比較の報告が、意図した差を元に戻す関数（docs/audit/intended-diff-*.mjs）を通して、出来事ごとに値まで基準と比べるのに使う
 */
const EVENTS_OUT = process.env.LOOP_R8_DIGEST_EVENTS;
export const DIGEST_SEEDS = ['isekai', 'alpha'];
export const DIGEST_UNTIL = 1200;
type Chooser = (keys: string[], n: number) => string[];
export const DIGEST_CHOOSERS: Record<string, Chooser> = {
  first: (k) => [k[0]],
  last: (k) => [k[k.length - 1]],
  alternate: (k, n) => (n % 3 === 0 ? [k[0]] : n % 3 === 1 ? k : []),
};

const sh = (c: string) => { try { return execSync(c, { cwd: new URL('../../../', import.meta.url) }).toString().trim(); } catch { return '?'; } };

describe.skipIf(!OUT)('ループ 8 の要約（版間比較・保存再生比較）', () => {
  it('要約を JSON に書く', () => {
    const rows: Record<string, unknown>[] = [];
    if (EVENTS_OUT) writeFileSync(EVENTS_OUT, '');
    const dumpEvents = (seed: string, mode: string, h: Parameters<typeof historyDigest>[0]) => {
      if (EVENTS_OUT) appendFileSync(EVENTS_OUT, JSON.stringify({ seed, mode, events: h.events.map((e) => stableJson(e)) }) + '\n');
    };
    for (const seed of DIGEST_SEEDS) {
      // 選択なし（全期間）
      const h = simulateHistory(generateWorld({ seed, terrainVersion: 3 }));
      rows.push({ seed, mode: 'none', live: historyDigest(h), liveFields: breakdown(h) });
      dumpEvents(seed, 'none', h);
      // 選択あり（全分岐点を提示し、選び方ごとに DIGEST_UNTIL 年まで）と、その保存 → JSON → 読み直し → 再生
      const spec = newPhase1({ seed, terrainVersion: 3 });
      const w = buildPhase1(spec);
      for (const [name, ch] of Object.entries(DIGEST_CHOOSERS)) {
        const s = new HistorySession(w, spec, AUDIT_POLICY);
        for (let n = 0; n < 50_000; n++) {
          if (s.advance({ untilYear: DIGEST_UNTIL }) !== 'card') break;
          s.resolve(ch(s.pending!.options.map((o) => o.key), n), () => (n * 0.618) % 1);
        }
        const r = HistorySession.restore(w, parseSave(JSON.parse(JSON.stringify(s.save())))!);
        dumpEvents(seed, name, s.history!);
        rows.push({ seed, mode: name, choices: s.choices.length, choicesLive: choicesDigest(s.choices), choicesRestored: choicesDigest(r.choices), live: historyDigest(s.history!), restored: historyDigest(r.history!), liveFields: breakdown(s.history!), restoredFields: breakdown(r.history!), mismatch: r.mismatch ?? null });
      }
    }
    const meta = {
      commit: sh('git rev-parse HEAD'), dirtyFiles: Number(sh('git status --porcelain | wc -l')), engine: HISTORY_ENGINE_VERSION, rng: HISTORY_RNG_VERSION,
      // 要約が比べる範囲（ループ 9: historyDigest.ts の DIGEST_SCOPE。古い要約スクリプトにはない）
      scope: (digestModule as { DIGEST_SCOPE?: unknown }).DIGEST_SCOPE ?? null, how: process.env.LOOP_AUDIT_HOW ?? '作業ツリーで直接実行',
      node: process.version, seeds: DIGEST_SEEDS, until: DIGEST_UNTIL, policy: 'AUDIT_POLICY（全分岐点を提示）', choosers: Object.keys(DIGEST_CHOOSERS), rand: '(n × 0.618) mod 1',
    };
    writeFileSync(OUT!, JSON.stringify({ meta, rows }, null, 1));
    expect(rows.length).toBe(DIGEST_SEEDS.length * (1 + Object.keys(DIGEST_CHOOSERS).length));
  }, 3_600_000);
});
