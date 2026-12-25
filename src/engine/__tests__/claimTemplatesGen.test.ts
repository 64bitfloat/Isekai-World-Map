// 段の定型文の一覧（src/engine/claimTemplates.ts）を作る（ループ 10 の P1-1）。重いので既定では実行しない。
// 再生成: LOOP_GEN_TEMPLATES=1 npx vitest run claimTemplatesGen
// 年代記の生成コードが作った計算値の段（nature = computed）の文から、構造化記録の差し込み口（国・州 ID・数量・宗教・民族・語彙の一覧）を抜いた骨組み
// （claimAudit.ts の claimSkeleton）を、出来事の種類ごとに集める。集める歴史は選択なしの 6 世界と、選択ありの 2 世界 × 3 通りを、
// 既定の地形の版（4）と版 3・版 2 のそれぞれで作ったもの（TEMPLATE_TERRAIN_VERSIONS）と、まれな文のために足した歴史（TEMPLATE_EXTRA_CHOICES）。
// 一覧にない骨組みの段は、計算済みの歴史の枠に入れない（照合できない段として理由つきで分ける）。生成コードの文を変えたら再生成する。
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { DEFAULT_PARAMS } from '../../types/world';
import { HISTORY_ENGINE_VERSION, REGION_LABEL_RE, simulateHistory, type History } from '../history';
import { HistorySession } from '../historySession';
import { AUDIT_POLICY } from '../decisionAudit';
import { buildPhase1, newPhase1 } from '../continentSpec';
import { CAUSAL_TERMS, INTERPRETIVE_TERMS, UNMODELED_RECORD_TERMS, claimSkeleton } from '../claimAudit';

const RUN = !!process.env.LOOP_GEN_TEMPLATES;
export const TEMPLATE_SEEDS = ['isekai', 'alpha', 'beta', 'gamma', 'delta', 'epsilon'];
export const TEMPLATE_CHOICE_SEEDS = ['isekai', 'alpha'];
/** 集める地形の版（undefined = 新しい世界の既定 DEFAULT_PARAMS.terrainVersion） */
export const TEMPLATE_TERRAIN_VERSIONS: readonly (2 | 3 | undefined)[] = [undefined, 3, 2];
/**
 * まれな文を集めるために足す、選択ありの歴史（地形の版 3）。次の作業 50 周目（版 32）: 建国の段「{宗}が生まれた州（聖都）」は、宗教が生まれた州がそのまま国になった時だけ出る。
 * 上の 24 の歴史には現れず、選択なしの 32 シード × 地形版 2・3 にもなかった。選択ありの歴史を探し、delta の last（850 年の建国）に現れたので足した
 */
export const TEMPLATE_EXTRA_CHOICES = [{ seed: 'delta', chooser: 'last' }] as const;
const CHOOSERS: Record<string, (k: string[], n: number) => string[]> = {
  first: (k) => [k[0]],
  last: (k) => [k[k.length - 1]],
  alternate: (k, n) => (n % 3 === 0 ? [k[0]] : n % 3 === 1 ? k : []),
};

describe.skipIf(!RUN)('段の定型文の一覧を作る', () => {
  it('生成', () => {
    const out: Record<string, Set<string>> = {};
    const histories: string[] = [];
    const collect = (h: History) => {
      for (const e of h.events) for (const c of e.claims ?? []) {
        if (c.nature !== 'computed') continue;
        const s = claimSkeleton(h, c);
        // 生成側の定型文に、計算していない出来事の語・因果の接続・解釈の語があれば一覧に入れない（入っていたら生成側を直す）
        expect(s).not.toMatch(UNMODELED_RECORD_TERMS);
        expect(s.replace(/^→\s*/, '')).not.toMatch(CAUSAL_TERMS);
        expect(s).not.toMatch(INTERPRETIVE_TERMS);
        // 生成時の州 ID に結べなかった呼び名が残る骨組みは一覧に入れない（その段は州の照合で照合できない段に分かれる）
        if (new RegExp(REGION_LABEL_RE.source).test(s)) continue;
        (out[e.kind] ??= new Set()).add(s);
      }
    };
    const collectChoice = (spec: ReturnType<typeof newPhase1>, w: ReturnType<typeof buildPhase1>, name: string, label: string) => {
      const s = new HistorySession(w, spec, AUDIT_POLICY);
      for (let n = 0; n < 50_000; n++) {
        if (s.advance({ untilYear: 3000 }) !== 'card') break;
        s.resolve(CHOOSERS[name](s.pending!.options.map((o) => o.key), n), () => (n * 0.618) % 1);
      }
      collect(s.history!);
      histories.push(`seed ${spec.params.seed}（${label}・選択あり: ${name}・全分岐点を提示・全期間）`);
    };
    // 既定の地形（次の作業 55 周目から版 4）と、選べる版 3・版 2 の世界から集める（保存した世界の段も照合できるように）。版 1 は集めない
    for (const tv of TEMPLATE_TERRAIN_VERSIONS) {
      const label = tv === undefined ? `既定の地形 版 ${DEFAULT_PARAMS.terrainVersion}` : `地形 版 ${tv}`;
      const params = (seed: string) => (tv === undefined ? { seed } : { seed, terrainVersion: tv });
      for (const seed of TEMPLATE_SEEDS) { collect(simulateHistory(generateWorld(params(seed)))); histories.push(`seed ${seed}（${label}・選択なし・全期間）`); }
      for (const seed of TEMPLATE_CHOICE_SEEDS) {
        const spec = newPhase1(params(seed));
        const w = buildPhase1(spec);
        for (const name of Object.keys(CHOOSERS)) collectChoice(spec, w, name, label);
      }
    }
    for (const x of TEMPLATE_EXTRA_CHOICES) {
      const spec = newPhase1({ seed: x.seed, terrainVersion: 3 });
      collectChoice(spec, buildPhase1(spec), x.chooser, '地形 版 3');
    }
    const kinds = Object.keys(out).sort();
    const body = kinds.map((k) => `  ${JSON.stringify(k)}: [\n${[...out[k]].sort().map((s) => `    ${JSON.stringify(s)},`).join('\n')}\n  ],`).join('\n');
    const src = [
      '// 生成物（手で編集しない）: LOOP_GEN_TEMPLATES=1 npx vitest run claimTemplatesGen（src/engine/__tests__/claimTemplatesGen.test.ts）',
      '// 年代記の生成コードが作った計算値の段の骨組み（claimAudit.ts の claimSkeleton: 構造化記録の差し込み口 {国}・{国列}・{州}・{州列}・{数} と、生成時に ID と根拠の計算値に結んだ',
      '// 差し込み値 {宗}・{民}・{資源}・{教義}・{政体}・{成立理由}・{動機}・{地形}（ループ 11）以外の文字はそのまま）。出来事の種類ごと。意味の対応は claimTemplateSupport.ts（手書き）。',
      '// 一覧にない骨組みの段は、計算済みの歴史の枠に入れない（ループ 10 の P1-1）。集めた歴史に現れなかった生成側の文は一覧になく、照合できない段に分かれる。',
      `export const CLAIM_TEMPLATE_SOURCE = ${JSON.stringify({ generated: new Date().toISOString().slice(0, 10), engine: HISTORY_ENGINE_VERSION, histories })} as const;`,
      'export const CLAIM_TEMPLATES: Readonly<Record<string, readonly string[]>> = {',
      body,
      '};',
      '',
    ].join('\n');
    writeFileSync(new URL('../claimTemplates.ts', import.meta.url), src);
  }, 3_600_000);
});
