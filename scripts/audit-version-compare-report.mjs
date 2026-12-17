// 版間比較の報告を書く（scripts/audit-version-compare.sh から呼ぶ）。
// 引数: <基準の要約 JSON> <作業ツリーの要約 JSON> <出力する Markdown>
import { readFileSync, writeFileSync } from 'node:fs';

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [basePath, workPath, outPath, intendedPath, baseEventsPath, workEventsPath] = process.argv.slice(2);
// 意図した差（ループ 10 の P2-4）: 内訳の鍵 → 理由。指定がなければ空（内訳の差はすべて意図しない差）
// ループ 11 の P2-4: .mjs なら keys（鍵 → 理由）と normalizeTarget（対象の出来事から意図した変更だけを元に戻す関数）を読み、出来事ごとに値まで比べる
let intended = {};
let normalizeTarget = null;
let intendedDoc = [];
if (intendedPath && intendedPath.endsWith('.mjs')) {
  const m = await import(pathToFileURL(resolve(intendedPath)).href);
  intended = m.keys;
  normalizeTarget = m.normalizeTarget;
  intendedDoc = m.changes ?? [];
} else if (intendedPath) intended = JSON.parse(readFileSync(intendedPath, 'utf8'));
/** 鍵の順に並べた JSON（historyDigest.ts の stableJson と同じ並べ方。書き出しは stableJson 済みなので、読み直して同じ形に戻す） */
const stable = (x) => {
  const norm = (v) => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(norm);
    const out = {};
    for (const k of Object.keys(v).sort()) if (v[k] !== undefined) out[k] = norm(v[k]);
    return out;
  };
  return JSON.stringify(norm(x));
};
/** 2 つの値の最初に違う場所（パス） */
const firstDiff = (a, b, path = '') => {
  if (stable(a) === stable(b)) return null;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = Array.isArray(a) && Array.isArray(b) ? [...Array(Math.max(a.length, b.length)).keys()] : [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
    for (const k of keys) { const d = firstDiff(a[k], b[k], `${path}${Array.isArray(a) ? `[${k}]` : `.${k}`}`); if (d) return d; }
  }
  const cut = (v) => { const t = v === undefined ? '（なし）' : JSON.stringify(v); return t.length > 120 ? `${t.slice(0, 120)}…` : t; };
  return `${path || '（全体）'}: 基準 ${cut(a)} / 対象（元に戻した後） ${cut(b)}`;
};
const readLines = (p) => (p ? readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const fdiff = (a, b) => (a && b ? [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().filter((k) => a[k] !== b[k]) : null);
const base = JSON.parse(readFileSync(basePath, 'utf8'));
const work = JSON.parse(readFileSync(workPath, 'utf8'));
// ループ 9: 要約の項目は両方の要約の鍵の和（古い要約スクリプトにない項目も「違う」と数える）
const diff = (a, b) => (a && b ? [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]) : ['（要約なし）']);
const fmt = (d) => (d.length ? d.join('・') : '一致');

const L = [
  '# 歴史エンジンの版間比較（ループ 8・9 の P2-6、ループ 10 の P2-4、実出力）',
  '',
  `生成: ${new Date().toISOString().slice(0, 10)}。スクリプト: \`scripts/audit-version-compare.sh\`（要約は \`src/engine/historyDigest.ts\`、実行は \`src/engine/__tests__/loopR8Digest.test.ts\`）。`,
  '',
  '| 側 | コミット | 未コミットの変更 | 実行の仕方 | 歴史エンジン版 | 乱数版 | Node |',
  '|---|---|---|---|---|---|---|',
  `| 基準 | ${base.meta.commit} | ${base.meta.dirtyFiles} ファイル（要約スクリプト 2 本を写したもの） | ${base.meta.how ?? '—'} | ${base.meta.engine} | ${base.meta.rng} | ${base.meta.node} |`,
  `| 対象 | ${work.meta.commit} | ${work.meta.dirtyFiles} ファイル${/差し替え/.test(work.meta.how ?? '') ? '（要約スクリプト 2 本を写したもの）' : ''} | ${work.meta.how ?? '—'} | ${work.meta.engine} | ${work.meta.rng} | ${work.meta.node} |`,
  '',
  `条件: seed ${work.meta.seeds.join('・')}。選択なしは全期間、選択ありは ${work.meta.policy} で ${work.meta.until} 年まで、選び方 ${work.meta.choosers.join('・')}（multi のときの乱数 ${work.meta.rand}）。`,
  ...(work.meta.scope
    ? ['要約が比べる範囲（「全項目一致」と言えるのはこの範囲だけ。historyDigest.ts の DIGEST_SCOPE）:', ...work.meta.scope.included.map((x) => `- 比べる: ${x}`), ...work.meta.scope.excluded.map((x) => `- 比べない: ${x}`)]
    : ['要約の項目: 出来事（年・種類・国・州・題）・段（文・型・依存・数量の根拠）・計算値（ID・対象・時点・記録年・値・条件・成否・一覧）・役割・全記録の全項目・国と宗教と民族の一覧。']),
  '値は SHA-256 の先頭 16 桁。',
  '',
  '| seed | 選び方 | 出来事数 | 選択数 | 基準と対象の差（実行した歴史） | 基準の保存再生の差 | 対象の保存再生の差 | 選択の記録（対象: 保存前と再生後） |',
  '|---|---|---|---|---|---|---|---|',
];
const problems = [];
for (const w of work.rows) {
  const b = base.rows.find((x) => x.seed === w.seed && x.mode === w.mode);
  const live = diff(b?.live, w.live);
  const rb = b?.restored ? fmt(diff(b.live, b.restored)) : '—';
  const rw = w.restored ? fmt(diff(w.live, w.restored)) : '—';
  const ch = w.choicesLive ? (w.choicesLive === w.choicesRestored ? '一致' : '不一致') : '—';
  L.push(`| ${w.seed} | ${w.mode} | ${w.live.events} | ${w.choices ?? '—'} | ${fmt(live)} | ${rb} | ${rw} | ${ch} |`);
  if (live.length) problems.push(`${w.seed} ${w.mode}: 基準と対象で ${live.join('・')} が違う`);
  if (w.restored && rw !== '一致') problems.push(`${w.seed} ${w.mode}: 対象の保存再生で ${rw} が違う`);
  if (ch === '不一致') problems.push(`${w.seed} ${w.mode}: 選択の記録が保存前と再生後で違う`);
}
// 内訳（ループ 10 の P2-4）: 要約の項目に差があれば、どの鍵が違うかと、意図した差か
const fieldRows = [];
const unintended = [];
const seenKeys = new Map();
for (const w of work.rows) {
  const b = base.rows.find((x) => x.seed === w.seed && x.mode === w.mode);
  const d = fdiff(b?.liveFields, w.liveFields);
  if (d === null) { fieldRows.push(`| ${w.seed} | ${w.mode} | （内訳なし: 古い要約スクリプト） | — |`); continue; }
  const un = d.filter((k) => !(k in intended));
  for (const k of d) seenKeys.set(k, (seenKeys.get(k) ?? 0) + 1);
  fieldRows.push(`| ${w.seed} | ${w.mode} | ${d.length ? d.join('<br>') : '一致'} | ${un.length ? un.join('<br>') : 'なし'} |`);
  for (const k of un) unintended.push(`${w.seed} ${w.mode}: 内訳 ${k} が違う（意図した差の一覧にない）`);
  const rd = w.restoredFields ? fdiff(w.liveFields, w.restoredFields) : [];
  if (rd && rd.length) unintended.push(`${w.seed} ${w.mode}: 対象の保存再生で内訳 ${rd.join('・')} が違う`);
}
L.push('', '## 差の内訳（ループ 10 の P2-4）', '', '要約の項目を、出来事・段・計算値・記録・国などのオブジェクトの鍵ごとのハッシュに分けて比べた（`historyDigest.ts` の `digestBreakdown`。鍵は両方の歴史に現れるものの和）。',
  intendedPath ? `意図した差の一覧: \`${intendedPath.replace(/^.*\/docs\//, 'docs/')}\`` : '意図した差の一覧: 指定なし（内訳の差はすべて意図しない差として数える）', '',
  '| 鍵 | 意図した差か | 理由 | 差のあった実行の数 |', '|---|---|---|---|',
  ...[...new Set([...Object.keys(intended), ...seenKeys.keys()])].sort().map((k) => `| ${k} | ${k in intended ? '意図した差' : '**意図しない差**'} | ${intended[k] ?? '—'} | ${seenKeys.get(k) ?? 0} / ${work.rows.length} |`), '',
  '| seed | 選び方 | 内訳の違う鍵 | 意図しない差 |', '|---|---|---|---|', ...fieldRows, '');
L.push(`### 内訳の意図しない差: ${unintended.length} 件`, ...unintended.map((x) => `- ${x}`), '');
// 値まで追う比較（ループ 11 の P2-4）: 対象の出来事から意図した変更だけを元に戻し、基準の出来事と 1 件ずつすべての項目を比べる
const contentProblems = [];
if (normalizeTarget && baseEventsPath && workEventsPath) {
  const be = readLines(baseEventsPath), we = readLines(workEventsPath);
  L.push('## 値まで追う比較（ループ 11 の P2-4）', '',
    `意図した差を元に戻す関数: \`${intendedPath.replace(/^.*\/docs\//, 'docs/')}\` の normalizeTarget。対象（新しい版）の各出来事から、下の意図した変更だけを元に戻したうえで、基準の出来事とすべての項目（stableJson）を 1 件ずつ比べた。`,
    '元に戻した後に 1 か所でも値が違う出来事は「意図しない差」として数える（鍵名の許可では区別できない、同じ鍵の中の意図しない値の変更を検出する）。記録（snapshots）・国と宗教と民族の一覧・交易網は意図した差がないので、上の内訳でハッシュが一致することを求める。', '',
    '意図した変更（元に戻す変換）:', ...intendedDoc.map((x) => `- ${x}`), '',
    '| seed | 選び方 | 出来事（基準 / 対象） | 元に戻して一致した出来事 | 一致しない出来事 | 元に戻す前から一致していた出来事 |', '|---|---|---|---|---|---|');
  const samples = [];
  for (const w of we) {
    const b = be.find((x) => x.seed === w.seed && x.mode === w.mode);
    if (!b) { contentProblems.push(`${w.seed} ${w.mode}: 基準の出来事の書き出しがない`); continue; }
    let same = 0, raw = 0, bad = 0;
    const n = Math.max(b.events.length, w.events.length);
    for (let i = 0; i < n; i++) {
      const bs = b.events[i] === undefined ? undefined : stable(JSON.parse(b.events[i]));
      if (w.events[i] !== undefined && bs !== undefined && stable(JSON.parse(w.events[i])) === bs) raw++;
      const wn = w.events[i] === undefined ? undefined : stable(normalizeTarget(JSON.parse(w.events[i])));
      if (wn !== undefined && wn === bs) same++;
      else {
        bad++;
        if (samples.length < 15) samples.push(`${w.seed} ${w.mode} 出来事 ${i}: ${firstDiff(bs && JSON.parse(bs), wn && JSON.parse(wn))}`);
      }
    }
    L.push(`| ${w.seed} | ${w.mode} | ${b.events.length} / ${w.events.length} | ${same} | ${bad} | ${raw} |`);
    if (bad) contentProblems.push(`${w.seed} ${w.mode}: 意図した変更を元に戻しても基準と一致しない出来事 ${bad} 件`);
  }
  L.push('', `### 値まで追う比較の意図しない差: ${contentProblems.length} 件`, ...contentProblems.map((x) => `- ${x}`), ...(samples.length ? ['', '最初の不一致（最大 15 件）:', ...samples.map((x) => `- ${x}`)] : []), '');
}
const explained = problems.filter((x) => / が違う$/.test(x) && !/保存再生/.test(x));
L.push('', `### 対象の問題（基準との差を含む。版の変更で意図した差は fix-report に理由を書く）: ${problems.length} 件${explained.length && !unintended.length ? `（うち基準との差 ${explained.length} 件は、上の内訳ですべて意図した差の鍵だけからなる）` : ''}`, ...problems.map((x) => `- ${x}`));
L.push('', '範囲: 2 世界・選択ありは 3 通りの選び方で指定の年まで。全 seed・全期間・全選択の組み合わせの一致を保証するものではない。');
writeFileSync(outPath, L.join('\n') + '\n');
