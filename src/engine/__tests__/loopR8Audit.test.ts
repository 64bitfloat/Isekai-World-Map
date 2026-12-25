// ループ 8・9 の監査の実出力（docs/audit/loop-<TAG>-*.md、TAG の既定は r9）を作る。重いので既定では実行しない。
// 再実行（作業ツリー）: LOOP_R8_AUDIT=1 npx vitest run loopR8Audit
// 再実行（コミットを対象。ループ 9 の P2-6）: scripts/audit-at-commit.sh <コミット>（一時的な worktree で実行し、出力を docs/audit/ に写す）
// 版間比較・保存再生比較（選択あり）は scripts/audit-version-compare.sh（docs/audit/loop-r8-version-compare.md）。
// 出力の先頭に、対象のコミット ID・未コミットの変更の数と指紋（src・scripts の差分の SHA-256）・版・Node・実行条件を書く。
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_STEP, HISTORY_YEARS, snapshotAt, simulateHistory, type HistEvent, type History } from '../history';
import { CONDITION_AUDIT_SCOPE_NOTE, SLOT_GROUND_NAME, VERIFIED_RECORD_SCOPE, conditionAudit, newRecordAudit, verifyEventRecord } from '../claimAudit';
import { CONQUEST_MIN_PROVINCES, movedProvincesOf, personsOf, sameTurnMoves, verifiedFall, verifiedSecession, verifiedSplit, verifiedTransfer } from '../persons';
import { capitalInfo, ruinsAt } from '../capitals';
import { HistorySession } from '../historySession';
import { AUDIT_POLICY } from '../decisionAudit';
import { buildPhase1, newPhase1 } from '../continentSpec';
import { BIBLIO_CHECK, GROUNDS_NOTE, IMPLEMENTATION_ALLOW, MEDIEVAL_IMPLEMENTATION_SCOPE, MEDIEVAL_SCAN_LIMITS, auditCoverage, formatMedievalAudit, implementationTechScan, medievalAudit } from '../medievalAudit';
import { buildGazetteer } from '../gazetteer';
import * as templateModule from '../claimTemplates';

/** 段の定型文の一覧（ループ 10。古いコミットにはないので、あれば使う） */
const templateSource = (templateModule as { CLAIM_TEMPLATE_SOURCE?: unknown }).CLAIM_TEMPLATE_SOURCE;
const templates = (templateModule as { CLAIM_TEMPLATES?: Record<string, readonly string[]> }).CLAIM_TEMPLATES;

const RUN = !!process.env.LOOP_R8_AUDIT;
const TAG = process.env.LOOP_AUDIT_TAG ?? 'r10';
/** 実行の仕方（scripts/audit-at-commit.sh から呼ぶとコミットの worktree で実行したことを残す） */
const HOW = process.env.LOOP_AUDIT_HOW ?? '作業ツリーで直接実行';
const ROOT = new URL('../../../', import.meta.url);
const OUT = new URL('docs/audit/', ROOT);
const sh = (c: string) => { try { return execSync(c, { cwd: ROOT }).toString().trim(); } catch { return '?'; } };
const fingerprint = () => createHash('sha256').update(sh('git diff HEAD -- src scripts') + sh('git ls-files --others --exclude-standard src scripts | sort | xargs -r cat')).digest('hex').slice(0, 16);
const header = (title: string, cond: string) => [
  `# ${title}`, '',
  `生成: ${new Date().toISOString().slice(0, 10)}。対象: コミット ${sh('git rev-parse HEAD')} + 未コミットの変更 ${sh('git status --porcelain | wc -l')} ファイル（src・scripts の差分の指紋 ${fingerprint()}。未コミットの変更が 0 ならコミットそのものが対象）。実行の仕方: ${HOW}。`,
  `歴史エンジン版 ${HISTORY_ENGINE_VERSION}・乱数版 ${HISTORY_RNG_VERSION}・Node ${process.version}。再実行: \`LOOP_R8_AUDIT=1 npx vitest run loopR8Audit\`（作業ツリー）か \`scripts/audit-at-commit.sh <コミット>\`（コミットを対象）。`,
  `実行条件: ${cond}`, '',
];
const cell = (s: string) => s.replace(/\|/g, '｜').replace(/\n/g, ' ');
const bump = (m: Record<string, number>, k: string) => { m[k] = (m[k] ?? 0) + 1; };

/** 人物を置かなかった理由の分類（照合のどの段で止まったか。分類は監査用で、照合そのものは persons.ts） */
function personReason(h: History, e: HistEvent): string {
  const moved = movedProvincesOf(e);
  if (moved.length && sameTurnMoves(h, e, moved)) return '同じターンの別の出来事が同じ州を動かした（前後の記録で判定できない）';
  const after = snapshotAt(h, e.year);
  const dest = e.outcome?.gained.length ? [e.outcome.winner] : e.split ? e.split.parties : e.kind === 'secession' ? [e.polities[0]] : [];
  if (moved.length && dest.length && !moved.every((i) => dest.includes(after.owner[i]))) return 'この年の記録で移った先の国の州でない';
  if (e.split && !e.split.parties.every((p) => after.owner.some((x) => x === p))) return 'この年の記録で新しい国が州を持たない';
  if ((e.facts ?? []).some((f) => f.year !== undefined && f.year !== e.year && /移転した州の総数|小国の州数|首都を占領した国|首都を失った後|自立した勢力の数|分立した新しい国|独立した州/.test(f.label))) return '根拠の計算値の時点が出来事の年と違う';
  const before = snapshotAt(h, e.year - HISTORY_STEP);
  if (e.kind === 'fall' && e.outcome && !before.owner.some((x) => x === e.outcome!.loser)) return '前の記録で負けた側が州を持たない（その年に滅んだと確かめられない）';
  if (moved.length && e.outcome && !moved.every((i) => before.owner[i] === e.outcome!.loser)) return '前の記録で負けた側の州でない';
  return 'その他（値・対象・一覧・成否・親・成立年の不一致）';
}

function inventory(label: string, h: History): string[] {
  const L: string[] = [`## ${label}`, ''];
  // 条件の監査
  const a = conditionAudit(h);
  const c = a.checked;
  L.push(`条件の監査: 監査した段 ${c.steps}・組 ${c.pairs}・比較の向き ${c.directions}・変化の向き ${c.changes}・複数の国の役割 ${c.polityRoles}・州（州 ID）${c.regions}・分岐の結果 ${c.branches}・役割の向き ${c.roleDirections}。問題 ${a.issues.length} 件・未被覆 ${a.uncovered.length} 件。`, '');
  for (const x of a.issues) L.push(`- 問題: ${x.year} ${x.kind} #${x.event} 段 ${x.step}（${x.factId} ${x.label}）: ${cell(x.text)} — ${x.problem}`);
  L.push('| 照合できなかったもの（0 件に含めない） | 件数 | 単位 |', '|---|---|---|', ...a.unverifiable.map((x) => `| ${x.reason} | ${x.count} | ${x.unit} |`), '');
  L.push('| 除外の理由 | 件数 | 単位 |', '|---|---|---|', ...a.excluded.map((x) => `| ${x.reason} | ${x.count} | ${x.unit} |`), '');
  // 計算済みの歴史の記録
  let comp = 0, interp = 0, unver = 0, title = 0, brEvents = 0, brResults = 0, brSteps = 0, modelTpl = 0, slots = 0;
  const unverReasons: Record<string, number> = {};
  h.events.forEach((e, k) => {
    const r = verifyEventRecord(h, k);
    comp += r.computed.length; interp += r.interpretive.length; unver += r.unverified.length; if (r.titleProblem) title++;
    // ループ 11: 分岐の結果の照合不能で外した段・定型文の意味の対応でモデルの欄へ分けた段・照合した差し込み値（古いコミットにはない項目は 0）
    const nb = (r as { unverifiableBranches?: number }).unverifiableBranches ?? 0;
    if (nb) { brEvents++; brResults += nb; }
    brSteps += r.unverified.filter((u) => u.reason.includes('分岐の結果を照合できない')).length;
    modelTpl += r.interpretive.filter((x) => x.nature === 'model' && (e.claims ?? []).some((c) => c.text === x.text && c.nature === 'computed')).length;
    for (const t of r.computed) slots += ((e.claims ?? []).find((c) => c.text === t) as { slots?: unknown[] } | undefined)?.slots?.length ?? 0;
    for (const u of r.unverified) bump(unverReasons, u.reason.replace(/[\d.]+/g, 'N').slice(0, 80));
  });
  L.push(`計算済みの歴史の記録（verifyEventRecord）: 照合した計算値の段 ${comp}・モデルと解釈の段 ${interp}・照合できない計算値の段 ${unver}・題を出さない出来事 ${title}。` +
    (typeof templateSource === 'object' && templateSource ? ` 段の定型文の一覧（ループ 10）: ${Object.values(templates ?? {}).flat().length} 種、集めた歴史 ${(templateSource as { histories: string[] }).histories.join('・')}。` : ''), `分岐の結果を照合できなかった出来事 ${brEvents}（結果 ${brResults} 件）・そのために歴史の枠から外した段 ${brSteps}。計算値の型だが定型文の意味の対応がモデル・解釈のため歴史の枠の外に置いた段 ${modelTpl}。歴史の枠に入れた段の差し込み値（ID で照合済み）${slots}。`, ...Object.entries(unverReasons).map(([k, v]) => `- 照合できない理由: ${k}（${v} 段）`), '', VERIFIED_RECORD_SCOPE, '');
  // ループ 12 の P2-4: 新しい記録（移転・同定の計算値・差し込み値・ident）そのものの検証（版比較で消して比べるのとは別）
  const na = newRecordAudit(h);
  L.push(`新しい記録の検証（newRecordAudit）: 移転の再生 ${na.moves.turns} ターン・${na.moves.moves} 件（前の所有と合わない ${na.moves.fromMismatch}・当てた所有が記録と合わない州 ${na.moves.ownerMismatch}・順番の重複 ${na.moves.seqDuplicate}・同じ国への移転 ${na.moves.selfMoves}）。` +
    `同定の計算値 ${na.idFacts.total}（形の問題 ${na.idFacts.badShape}・どの差し込み値からも使われない参考 ${na.idFacts.unused}）。` +
    `差し込み値 ${na.slots.total}（元の計算状態と食い違う ${na.slots.problems}・照合できない ${na.slots.unverifiable}・結べない ${na.slots.ungrounded}）。ident ${na.ident.total}（ラベルと合わない ${na.ident.labelMismatch}）。`, '',
    '| 差し込み値を照合した元の計算状態 | 件数 |', '|---|---|', ...Object.entries(na.slots.grounds).map(([k, v]) => `| ${SLOT_GROUND_NAME[k as keyof typeof SLOT_GROUND_NAME] ?? k} | ${v} |`), '',
    ...[...na.moves.examples, ...na.idFacts.examples, ...na.slots.examples, ...na.ident.examples].map((x) => `- 例: ${cell(x)}`), '');
  // 人物
  const ps = personsOf(h);
  const total: Record<string, number> = {}, skipped: Record<string, number> = {}, reasons: Record<string, number> = {};
  for (const e of h.events) {
    let key = '', ok = true;
    if (e.kind === 'war' && e.outcome && e.outcome.gained.length >= CONQUEST_MIN_PROVINCES) { key = '戦争（獲得 3 州以上）'; ok = !!verifiedTransfer(h, e); }
    else if (e.kind === 'annex') { key = e.outcome?.how === 'submit' ? '服属' : '講和の後の併合'; ok = !!verifiedTransfer(h, e); }
    else if (e.kind === 'fall') { key = '滅亡'; ok = !!verifiedFall(h, e); }
    else if (e.kind === 'civilwar' || e.kind === 'collapse') { key = e.kind === 'civilwar' ? '内戦の分立' : '中央崩壊の分立'; ok = !!verifiedSplit(h, e); }
    else if (e.kind === 'secession') { key = '独立'; ok = !!verifiedSecession(h, e); }
    else continue;
    bump(total, key);
    if (!ok) { bump(skipped, key); bump(reasons, `${key}: ${personReason(h, e)}`); }
  }
  L.push(`人物 ${ps.length} 人。`, '', '| 出来事 | 件数 | 照合できず人物を置かなかった |', '|---|---|---|', ...Object.keys(total).map((k) => `| ${k} | ${total[k]} | ${skipped[k] ?? 0} |`), '');
  L.push('人物を置かなかった理由（監査用の分類）:', ...Object.entries(reasons).sort().map(([k, v]) => `- ${k}: ${v}`), '');
  // 遺跡
  const ruins = ruinsAt(h, HISTORY_YEARS);
  const reused = ruins.flatMap((r) => r.reused);
  const kinds: Record<string, number> = {};
  for (const u of reused) bump(kinds, u.after ? `確かめた（前の根拠: ${u.prior!.kind === 'founded' ? '成立が滅亡より後' : u.prior!.kind === 'none' ? '前の記録で首都なし' : '前の記録で首都は別の州'}）` : '時期を決められない');
  L.push(`遺跡 ${ruins.length}（首都が記録から取れない ${ruins.filter((r) => r.province < 0).length}）・同じ州を後の記録で首都とした国 ${reused.length}:`, ...Object.entries(kinds).map(([k, v]) => `- ${k}: ${v}`), '');
  return L;
}

const srcFiles = (dir: string): { path: string; text: string }[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  if (statSync(p).isDirectory()) return n === '__tests__' ? [] : srcFiles(p);
  return /\.(ts|tsx)$/.test(n) ? [{ path: p.slice(ROOT.pathname.length), text: readFileSync(p, 'utf8') }] : [];
});

describe.skipIf(!RUN)('ループ 8・9 の監査の実出力', () => {
  it('棚卸し（3 世界・選択なし、1 世界・選択あり）', () => {
    const L = header(`ループ ${TAG.slice(1)} の棚卸し（実出力）`, 'seed isekai・alpha・beta（歴史用シード = 世界のシード、選択はすべて乱数）の全期間と、seed isekai で全分岐点を提示し交互（pick・multi・random）に選んだ歴史（1500 年まで）。');
    L.push('3〜4 つの歴史で 0 件であることは、全 seed・全分岐で 0 件であることの保証ではない。', '', CONDITION_AUDIT_SCOPE_NOTE, '');
    for (const seed of ['isekai', 'alpha', 'beta']) L.push(...inventory(`seed ${seed}（選択なし）`, simulateHistory(generateWorld({ seed, terrainVersion: 3 }))));
    const spec = newPhase1({ seed: 'isekai', terrainVersion: 3 });
    const s = new HistorySession(buildPhase1(spec), spec, AUDIT_POLICY);
    for (let n = 0; n < 50_000; n++) {
      if (s.advance({ untilYear: 1500 }) !== 'card') break;
      const k = s.pending!.options.map((o) => o.key);
      s.resolve(n % 3 === 0 ? [k[0]] : n % 3 === 1 ? k : [], () => (n * 0.618) % 1);
    }
    L.push(...inventory(`seed isekai（選択あり: 交互、1500 年まで、選択 ${s.choices.length} 件）`, s.history!));
    writeFileSync(new URL(`loop-${TAG}-inventory.md`, OUT), L.join('\n') + '\n');
  }, 3_600_000);

  it('中世上限・架空要素・地球の知見と仮定: 一覧と、実装・表示の探索', () => {
    const rows = medievalAudit();
    const L = header(`ループ ${TAG.slice(1)} の中世上限・架空要素の監査（実出力）`, '監査表は medievalAudit()。実装の探索は src の全 .ts・.tsx（__tests__ を除く）の全行、表示の探索は seed isekai の 3000 年の年代記・人物・地名・遺跡・各国の首都の文。');
    L.push('架空要素の範囲は `docs/思想・要件.md` の「架空要素の範囲」（独立に置く架空要素はマナ・魔石・魔族だけ。霊草・魔獣・地脈の泉水・魔境はそこから導出。ユーザー確認待ち）。', '');
    const cov = auditCoverage(rows);
    L.push('## 登録元の網羅', '', '| 登録元 | 登録数 | 一覧にない |', '|---|---|---|', ...cov.map((c) => `| ${c.registry} | ${c.total} | ${c.missing.join('・') || 'なし'} |`), '');
    L.push('## 一覧（地球由来の知見と調整用の仮定を分け、知見の所在と出典の検証の状態を別に示す）', '', formatMedievalAudit(rows), '', GROUNDS_NOTE, '');
    const h = simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }));
    const display: { where: string; text: string }[] = [];
    h.events.forEach((x, k) => display.push({ where: `年代記 ev:${k}`, text: [x.title, ...x.chain, ...(x.facts ?? []).map((f) => f.label)].join(' ') }));
    for (const p of personsOf(h)) display.push({ where: `人物 ${p.id}`, text: [p.name, p.title, ...p.reasons.map((c) => c.text)].join(' ') });
    for (const f of buildGazetteer(h).features) display.push({ where: `地名 ${f.key}`, text: [f.name, f.etymology, f.stats, ...f.chain].join(' ') });
    for (const r of ruinsAt(h, HISTORY_YEARS)) display.push({ where: `遺跡 ${r.polity}`, text: r.reasons.map((c) => c.text).join(' ') });
    snapshotAt(h, HISTORY_YEARS).capital.forEach((c, id) => { if (c >= 0) { const i = capitalInfo(h, id, HISTORY_YEARS)!; display.push({ where: `首都 ${id}`, text: [...i.facts, ...i.rule, ...i.chain].map((x) => x.text).join(' ') }); } });
    const files = srcFiles(new URL('src', ROOT).pathname);
    const scan = implementationTechScan(files, display);
    L.push('## 実装と表示の探索', '', `探した: ソース ${scan.files} ファイル・${scan.lines} 行、表示の文 ${scan.displayTexts} 件。該当（許可の文脈なし）: ${scan.hits.length} 件。`, ...scan.hits.map((x) => `- ${x.term}（${x.where}）: ${cell(x.text)}`), '');
    const allowedBy: Record<string, number> = {};
    for (const x of scan.allowed) bump(allowedBy, `${x.term} — ${x.reason}`);
    L.push('許可した文脈（件数）:', ...Object.entries(allowedBy).map(([k, v]) => `- ${k}: ${v}`), '', '許可の規則:', ...IMPLEMENTATION_ALLOW.map((a) => `- ${a.reason}（語: \`${a.re.source}\`${a.path ? `、対象: \`${a.path.source}\`` : ''}）`), '');
    L.push('範囲: 語の一覧による探索で、技術・制度・数式が地球の知見と中世上限に適合することの証明ではない。仮定の係数の実証的な根拠は一覧の「調整用の仮定」に書いたとおりない。', '', MEDIEVAL_SCAN_LIMITS, '', MEDIEVAL_IMPLEMENTATION_SCOPE, '', `書誌の照合（${BIBLIO_CHECK.date}）: ${BIBLIO_CHECK.status === 'unverified' ? '照合できた文献 0 件' : `照合した文献 ${BIBLIO_CHECK.verified.length} 件`}。${BIBLIO_CHECK.reason}`);
    writeFileSync(new URL(`loop-${TAG}-medieval.md`, OUT), L.join('\n') + '\n');
    expect(scan.hits).toEqual([]);
  }, 1_800_000);
});
