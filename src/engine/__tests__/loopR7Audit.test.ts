// ループ 7 の監査の実出力（docs/audit/loop-r7-*.md）を作る。重いので既定では実行しない。
// 再実行: LOOP_R7_AUDIT=1 npx vitest run loopR7Audit
//  - 棚卸し: 3 世界（選択なし）と 1 世界（選択あり）の年代記の段・条件の段ごとの対応・人物の照合・遺跡
//  - 選択肢: 保存 → JSON → 読み直し → 再生の前後で、出来事・全記録・選択が一致するか（2 世界 × 3 通りの選び方、巻き戻しと選び直し、カードで止まった保存）
//  - 中世上限: 登録元の網羅・式の境界・探索した語（3 世界の年代記）
//  - マナ対照: 3 世界 × マナ噴出量 0 / 1 / 4
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_YEARS, politiesAt, simulateHistory, type EventKind, type History } from '../history';
import { CONDITION_AUDIT_SCOPE_NOTE, claimInventory, conditionAudit, inventorySummary } from '../claimAudit';
import { personsOf, verifiedFall, verifiedSecession, verifiedSplit, verifiedTransfer, CONQUEST_MIN_PROVINCES } from '../persons';
import { ruinsAt } from '../capitals';
import { HistorySession, parseSave, type ChoiceRecord } from '../historySession';
import { AUDIT_POLICY } from '../decisionAudit';
import { buildPhase1, newPhase1 } from '../continentSpec';
import { DECISION_KINDS, auditCoverage, excludedTechScan, formatAuditScope, formatMedievalAudit, medievalAudit } from '../medievalAudit';
import { CAUSE_NAME } from '../factors';

const RUN = !!process.env.LOOP_R7_AUDIT;
const OUT = new URL('../../../docs/audit/', import.meta.url);
const sh = (c: string) => { try { return execSync(c, { cwd: new URL('../../../', import.meta.url) }).toString().trim(); } catch { return '?'; } };
const HEAD = () => `作業ツリー（HEAD ${sh('git rev-parse --short HEAD')} + 未コミットの変更 ${sh('git status --porcelain | wc -l')} ファイル）`;
const header = (title: string) => [`# ${title}`, '', `生成: ${new Date().toISOString().slice(0, 10)}、対象: ${HEAD()}、歴史エンジン版 ${HISTORY_ENGINE_VERSION}・乱数版 ${HISTORY_RNG_VERSION}。再実行: \`LOOP_R7_AUDIT=1 npx vitest run loopR7Audit\``, ''];
const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);
const eventsHash = (h: History) => hash(h.events.map((e) => `${e.year}:${e.kind}:${e.polities.join('.')}:${e.province}:${e.title}:${e.chain.join('/')}`).join('\n'));
const snapsHash = (h: History) => hash(h.snapshots.map((s) => `${s.year}|${Array.from(s.owner).join(',')}|${Array.from(s.population, (x) => Math.round(x)).join(',')}|${Array.from(s.capital).join(',')}`).join('\n'));
const KINDS: EventKind[] = ['agriculture', 'found', 'war', 'secession', 'fall', 'famine', 'annex', 'religion', 'convert', 'culture', 'deplete', 'decline', 'civilwar', 'collapse'];
const cell = (s: string) => s.replace(/\|/g, '｜').replace(/\n/g, ' ');

/** 1 つの歴史の棚卸し（年代記の段・条件の対応・人物の照合・遺跡） */
function inventory(label: string, h: History): string[] {
  const L: string[] = [`## ${label}`, ''];
  const rows = claimInventory(h);
  const sum = inventorySummary(rows);
  L.push(`出来事 ${h.events.length} 件・年代記の段 ${rows.length} 行。`, '', '| 出来事の種類 | 出来事の数 | 段: 問題なし | 問題あり | 未分類 |', '|---|---|---|---|---|');
  for (const k of KINDS) {
    const s = sum[k] ?? { ok: 0, issue: 0, unclassified: 0 };
    L.push(`| ${k} | ${h.events.filter((e) => e.kind === k).length} | ${s.ok} | ${s.issue} | ${s.unclassified} |`);
  }
  const unseen = KINDS.filter((k) => !h.events.some((e) => e.kind === k));
  L.push('', `未出現の種類: ${unseen.length ? unseen.join('・') : 'なし'}`, '');
  const bad = rows.filter((r) => r.status !== 'ok');
  L.push(`数量監査の問題あり・未分類の全行: ${bad.length} 件`);
  for (const r of bad) L.push(`- ${r.year} ${r.kind} #${r.event} 段 ${r.step}: ${cell(r.text)} — ${r.problems.join(' / ')}`);
  // 条件の段ごとの対応
  const a = conditionAudit(h);
  L.push('', `条件の段ごとの対応（ループ 7 の P1-3）: 監査した段 ${a.checked.steps}・（段, 条件の計算値）の組 ${a.checked.pairs}・比較の向きを照合 ${a.checked.directions}・変化の向きを照合 ${a.checked.changes}。問題 ${a.issues.length} 件・どの段にも入らない満たした条件 ${a.uncovered.length} 件`, '');
  for (const x of a.issues) L.push(`- 問題: ${x.year} ${x.kind} #${x.event} 段 ${x.step}（${x.factId} ${x.label}）: ${cell(x.text)} — ${x.problem}`);
  for (const x of a.uncovered) L.push(`- 未被覆: ${x.year} ${x.kind} #${x.event}（${x.factId} ${x.label} ${x.test}）`);
  L.push('', '| 除外の理由 | 件数 | 単位 |', '|---|---|---|');
  for (const x of a.excluded) L.push(`| ${x.reason} | ${x.count} | ${x.unit} |`);
  // 人物の照合
  const ps = personsOf(h);
  const role = (r: string) => ps.filter((p) => p.role === r).length;
  L.push('', `人物 ${ps.length} 人（founder ${role('founder')}・conqueror ${role('conqueror')}・warlord ${role('warlord')}・rebel ${role('rebel')}・prophet ${role('prophet')}）。`, '');
  const notVerified: Record<string, number> = {};
  const total: Record<string, number> = {};
  const bump = (m: Record<string, number>, k: string) => { m[k] = (m[k] ?? 0) + 1; };
  for (const e of h.events) {
    let key = '', ok = true;
    if (e.kind === 'war' && e.outcome && e.outcome.gained.length >= CONQUEST_MIN_PROVINCES) { key = '戦争（獲得 3 州以上）'; ok = !!verifiedTransfer(h, e); }
    else if (e.kind === 'annex') { key = e.outcome?.how === 'submit' ? '服属' : '講和の後の併合'; ok = !!verifiedTransfer(h, e); }
    else if (e.kind === 'fall') { key = '滅亡'; ok = !!verifiedFall(h, e); }
    else if (e.kind === 'civilwar' || e.kind === 'collapse') { key = e.kind === 'civilwar' ? '内戦の分立' : '中央崩壊の分立'; ok = !!verifiedSplit(h, e); }
    else if (e.kind === 'secession') { key = '独立'; ok = !!verifiedSecession(h, e); }
    else continue;
    bump(total, key);
    if (!ok) bump(notVerified, key);
  }
  L.push('| 出来事 | 件数 | 値・対象・役割・記録を照合できず人物を置かなかった |', '|---|---|---|');
  for (const k of Object.keys(total)) L.push(`| ${k} | ${total[k]} | ${notVerified[k] ?? 0} |`);
  // 遺跡
  const ruins = ruinsAt(h, HISTORY_YEARS);
  const reused = ruins.flatMap((r) => r.reused);
  L.push('', `遺跡 ${ruins.length}（滅亡前の首都が記録から取れない ${ruins.filter((r) => r.province < 0).length}・同じ州を後の記録で首都とした国 ${reused.length}: 滅亡の後に首都になったと前の記録で確かめた ${reused.filter((u) => u.after).length}・時期を決められない ${reused.filter((u) => !u.after).length}）`, '');
  return L;
}

/** 選び方（カードごとに選ぶ key の一覧を返す） */
type Chooser = (s: HistorySession, n: number) => string[];
const CHOOSERS: Record<string, Chooser> = {
  '先頭を選ぶ（pick）': (s) => [s.pending!.options[0].key],
  '最後を選ぶ（pick）': (s) => [s.pending!.options.at(-1)!.key],
  '交互（pick・multi・random）': (s, n) => (n % 3 === 0 ? [s.pending!.options[0].key] : n % 3 === 1 ? s.pending!.options.map((o) => o.key) : []),
};
function runChoices(s: HistorySession, year: number, ch: Chooser) {
  for (let n = 0; n < 50_000; n++) {
    if (s.advance({ untilYear: year }) !== 'card') return;
    s.resolve(ch(s, n), () => (n * 0.618) % 1);
  }
  throw new Error('終わらない');
}
const sameChoices = (a: ChoiceRecord[], b: ChoiceRecord[]) => JSON.stringify(a.map((c) => [c.id, c.mode, c.result, c.outcome ?? null])) === JSON.stringify(b.map((c) => [c.id, c.mode, c.result, c.outcome ?? null]));

describe.skipIf(!RUN)('ループ 7 の監査の実出力', () => {
  it('棚卸し（3 世界・選択なし、1 世界・選択あり）', () => {
    const L = header('ループ 7 の棚卸し（実出力）');
    L.push('対象: seed isekai・alpha・beta（歴史用シード = 世界のシード、選択はすべて乱数）の全期間と、seed isekai で全分岐点を提示し「交互（pick・multi・random）」で選んだ歴史（1500 年まで）。', '',
      '3〜4 つの歴史で 0 件であることは、全 seed・全分岐で 0 件であることの保証ではない。', '', CONDITION_AUDIT_SCOPE_NOTE, '');
    for (const seed of ['isekai', 'alpha', 'beta']) L.push(...inventory(`seed ${seed}（選択なし）`, simulateHistory(generateWorld({ seed, terrainVersion: 3 }))));
    const spec = newPhase1({ seed: 'isekai', terrainVersion: 3 });
    const s = new HistorySession(buildPhase1(spec), spec, AUDIT_POLICY);
    runChoices(s, 1500, CHOOSERS['交互（pick・multi・random）']);
    L.push(...inventory(`seed isekai（選択あり: 交互、1500 年まで、選択 ${s.choices.length} 件）`, s.history!));
    writeFileSync(new URL('loop-r7-inventory.md', OUT), L.join('\n') + '\n');
  }, 1_800_000);

  it('選択肢: 保存前後の比較', () => {
    const L = header('ループ 7 の選択肢の保存前後の比較（実出力）');
    L.push('方法: 全分岐点を提示する設定（確率がほぼ確実なものも提示）で、3 通りの選び方で 1200 年まで進め、保存 → JSON 文字列 → parseSave → restore で再生した歴史と、出来事（年・種類・国・州・題・段の文）・全記録（州の所有者・人口・首都）・選択の記録を比べる。',
      'あわせて、選択なし（乱数）の歴史との違い、600 年に巻き戻して選び直した歴史、カードで止まった状態の保存と再開を比べる。値は SHA-256 の先頭 16 桁。', '',
      '| seed | 選び方 | 選択の数（pick / multi / random） | 出来事 | 全記録 | 再生後の出来事 | 再生後の全記録 | 選択の記録が一致 | 選択なしと違う |', '|---|---|---|---|---|---|---|---|---|');
    const seen = new Map<string, Set<string>>();
    for (const k of DECISION_KINDS) seen.set(k, new Set());
    const problems: string[] = [];
    for (const seed of ['isekai', 'alpha']) {
      const spec = newPhase1({ seed, terrainVersion: 3 });
      const w = buildPhase1(spec);
      const base = new HistorySession(w, spec, { ...AUDIT_POLICY });
      base.advance({ untilYear: 1200 }, { auto: true });
      const baseE = eventsHash(base.history!);
      for (const [name, ch] of Object.entries(CHOOSERS)) {
        const s = new HistorySession(w, spec, AUDIT_POLICY);
        runChoices(s, 1200, ch);
        for (const c of s.choices) {
          const kind = c.id.startsWith('war:') ? 'war' : c.id.startsWith('civ:') ? 'civilwar' : 'secession';
          for (const o of c.options) seen.get(kind)?.add(o.key.replace(/^(war|civ|sec):/, '$1:'));
        }
        const save = parseSave(JSON.parse(JSON.stringify(s.save())))!;
        const r = HistorySession.restore(w, save);
        const e1 = eventsHash(s.history!), e2 = eventsHash(r.history!), s1 = snapsHash(s.history!), s2 = snapsHash(r.history!);
        const sc = sameChoices(s.choices, r.choices);
        const m = (x: ChoiceRecord['mode']) => s.choices.filter((c) => c.mode === x).length;
        L.push(`| ${seed} | ${name} | ${s.choices.length}（${m('pick')} / ${m('multi')} / ${m('random')}） | ${e1} | ${s1} | ${e2} | ${s2} | ${sc ? '一致' : '不一致'} | ${e1 !== baseE ? '違う' : '同じ'} |`);
        if (e1 !== e2 || s1 !== s2 || !sc || r.mismatch) problems.push(`${seed} ${name}: 再生の不一致（出来事 ${e1 === e2}・全記録 ${s1 === s2}・選択 ${sc}・mismatch ${r.mismatch ?? 'なし'}）`);
        // 巻き戻して選び直し → 保存 → 再生
        const rw = s.rewind(600);
        runChoices(rw, 1200, CHOOSERS['先頭を選ぶ（pick）'] === ch ? CHOOSERS['最後を選ぶ（pick）'] : CHOOSERS['先頭を選ぶ（pick）']);
        const rr = HistorySession.restore(w, parseSave(JSON.parse(JSON.stringify(rw.save())))!);
        const same = eventsHash(rw.history!) === eventsHash(rr.history!) && snapsHash(rw.history!) === snapsHash(rr.history!) && sameChoices(rw.choices, rr.choices);
        L.push(`| ${seed} | ${name} → 600 年に巻き戻して選び直し | ${rw.choices.length} | ${eventsHash(rw.history!)} | ${snapsHash(rw.history!)} | ${eventsHash(rr.history!)} | ${snapsHash(rr.history!)} | ${same ? '一致' : '不一致'} | ${eventsHash(rw.history!) !== e1 ? '元の選択と違う' : '元の選択と同じ'} |`);
        if (!same) problems.push(`${seed} ${name}: 巻き戻し後の再生が不一致`);
      }
      // カードで止まった状態の保存と再開
      const p = new HistorySession(w, spec, AUDIT_POLICY);
      runChoices(p, 700, CHOOSERS['先頭を選ぶ（pick）']);
      p.advance({ untilCard: true });
      const pending = p.pending?.id ?? null;
      const pr = HistorySession.restore(w, parseSave(JSON.parse(JSON.stringify(p.save())))!);
      L.push('', `${seed}: カードで止まった保存（${pending ?? 'なし'}）→ 再開後のカード ${pr.pending?.id ?? 'なし'}・出来事 ${eventsHash(p.history!) === eventsHash(pr.history!) ? '一致' : '不一致'}・mismatch ${pr.mismatch ?? 'なし'}`, '');
      if (pending !== (pr.pending?.id ?? null) || eventsHash(p.history!) !== eventsHash(pr.history!)) problems.push(`${seed}: カードで止まった保存の再開が不一致`);
    }
    L.push('', '### 出現した選択肢と未出現の分岐', '', '選択肢の key は「種類:共通因果」か none。共通因果は ' + Object.keys(CAUSE_NAME).join('・') + '。', '');
    for (const k of DECISION_KINDS) {
      const prefix = k === 'war' ? 'war' : k === 'civilwar' ? 'civ' : 'sec';
      const all = [...Object.keys(CAUSE_NAME).map((c) => `${prefix}:${c}`), 'none'];
      const got = seen.get(k)!;
      L.push(`- ${k}: 出現 ${[...got].sort().join('・') || 'なし'} / 未出現 ${all.filter((x) => !got.has(x)).join('・') || 'なし'}`);
    }
    L.push('', `### 問題の全行: ${problems.length} 件`, ...problems.map((x) => `- ${x}`));
    L.push('', '範囲: 2 世界・1200 年まで・3 通りの選び方。全 seed・全期間・全選択の組み合わせの一致を保証するものではない。');
    writeFileSync(new URL('loop-r7-choices.md', OUT), L.join('\n') + '\n');
    expect(problems).toEqual([]);
  }, 3_600_000);

  it('中世上限: 登録元・境界・探索した語', () => {
    const rows = medievalAudit();
    const L = header('ループ 7 の中世上限の監査（実出力）');
    const cov = auditCoverage(rows);
    L.push('## 登録元の網羅', '', '| 登録元 | 登録数 | 一覧にない |', '|---|---|---|', ...cov.map((c) => `| ${c.registry} | ${c.total} | ${c.missing.join('・') || 'なし'} |`), '');
    L.push('## 式の境界（監査の値 = エンジンの共有関数の値）', '', '| 項目 | 入力 | 値 |', '|---|---|---|');
    for (const r of rows) for (const b of r.boundary ?? []) L.push(`| ${r.name} | ${b.input} | ${b.value} |`);
    L.push('', '## 一覧', '', formatMedievalAudit(rows), '');
    for (const seed of ['isekai', 'alpha', 'beta']) {
      const h = simulateHistory(generateWorld({ seed, terrainVersion: 3 }));
      const scan = excludedTechScan(h);
      L.push(`## 探索（seed ${seed} の年代記）`, '', `探した語: ${scan.searched.join('・')}`, `該当: ${scan.hits.length} 件`, ...scan.hits.map((x) => `- ${x.term}（${x.where}）: ${cell(x.text)}`), '');
      if (seed === 'isekai') L.push('### 監査の範囲', '', formatAuditScope(rows, h), '');
    }
    writeFileSync(new URL('loop-r7-medieval.md', OUT), L.join('\n') + '\n');
    expect(cov.every((c) => c.missing.length === 0)).toBe(true);
  }, 1_800_000);

  it('マナ対照実験', () => {
    const L = header('ループ 7 のマナ対照実験（実出力）');
    L.push('方法: 同じ seed で世界パラメータ manaOutput（マナ噴出量の倍率）だけを 0 / 1 / 4 に変え、generateWorld → simulateHistory（3000 年・選択なし）。地形・気候はマナに依存しない（州の境界は魔物の移動費などでわずかに変わる）。', '',
      '| seed | マナ | 州 | 魔石鉱床の州 | 聖地度 > 0.5 の州 | 戦争 | 聖戦の動機 | 聖地の動機 | 魔石の動機の戦争 | 枯渇 | 魔導の衰退 | 教国 | 辺境伯領 | 魔導国 | 王国 | 3000 年の国 | 宗教（種類: 数） |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
    for (const seed of ['isekai', 'alpha', 'beta']) {
      for (const manaOutput of [0, 1, 4]) {
        const w = generateWorld({ seed, manaOutput, terrainVersion: 3 });
        const h = simulateHistory(w);
        const P = h.map.provinces;
        const wars = h.events.filter((e) => e.kind === 'war');
        const mot = (m: string) => wars.filter((e) => (e.motives ?? []).includes(m as never)).length;
        const crystalWars = wars.filter((e) => (e.evidence ?? []).some((v) => v.kind === 'resource' && v.facts.some((f) => f.label.includes('魔石')))).length;
        const kind = (k: string) => h.polities.filter((p) => p.kind === k).length;
        const rel: Record<string, number> = {};
        for (const r of h.religions) rel[r.kind] = (rel[r.kind] ?? 0) + 1;
        L.push(`| ${seed} | ${manaOutput} | ${P.length} | ${P.filter((p) => p.resources.includes('manaCrystal')).length} | ${P.filter((p) => p.sanctuary > 0.5).length} | ${wars.length} | ${mot('holy')} | ${mot('sanctuary')} | ${crystalWars} | ${h.events.filter((e) => e.kind === 'deplete').length} | ${h.events.filter((e) => e.kind === 'decline').length} | ${kind('theocracy')} | ${kind('march')} | ${kind('arcane')} | ${kind('kingdom')} | ${politiesAt(h, HISTORY_YEARS).length} | ${Object.entries(rel).map(([k, v]) => `${k}: ${v}`).join('・')} |`);
      }
    }
    L.push('', '範囲: 3 世界・選択なし。マナの効果の大きさの統計的な推定ではなく、同じ seed でマナだけを変えたときの差の実例。');
    writeFileSync(new URL('loop-r7-mana.md', OUT), L.join('\n') + '\n');
  }, 1_800_000);
});
