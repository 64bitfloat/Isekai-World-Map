// 版間比較の報告を書く（scripts/audit-version-compare.sh から呼ぶ）。
// 引数: <基準の要約 JSON> <作業ツリーの要約 JSON> <出力する Markdown>
import { readFileSync, writeFileSync } from 'node:fs';

const [basePath, workPath, outPath] = process.argv.slice(2);
const base = JSON.parse(readFileSync(basePath, 'utf8'));
const work = JSON.parse(readFileSync(workPath, 'utf8'));
const keys = ['events', 'eventHead', 'claims', 'facts', 'roles', 'snapshots', 'entities'];
const diff = (a, b) => (a && b ? keys.filter((k) => a[k] !== b[k]) : ['（要約なし）']);
const fmt = (d) => (d.length ? d.join('・') : '一致');

const L = [
  '# 歴史エンジンの版間比較（ループ 8 の P2-6、実出力）',
  '',
  `生成: ${new Date().toISOString().slice(0, 10)}。スクリプト: \`scripts/audit-version-compare.sh\`（要約は \`src/engine/historyDigest.ts\`、実行は \`src/engine/__tests__/loopR8Digest.test.ts\`）。`,
  '',
  '| 側 | コミット | 未コミットの変更 | 歴史エンジン版 | 乱数版 | Node |',
  '|---|---|---|---|---|---|',
  `| 基準 | ${base.meta.commit} | ${base.meta.dirtyFiles} ファイル（要約スクリプト 2 本を写したもの） | ${base.meta.engine} | ${base.meta.rng} | ${base.meta.node} |`,
  `| 作業ツリー | ${work.meta.commit} | ${work.meta.dirtyFiles} ファイル | ${work.meta.engine} | ${work.meta.rng} | ${work.meta.node} |`,
  '',
  `条件: seed ${work.meta.seeds.join('・')}。選択なしは全期間、選択ありは ${work.meta.policy} で ${work.meta.until} 年まで、選び方 ${work.meta.choosers.join('・')}（multi のときの乱数 ${work.meta.rand}）。`,
  '要約の項目: 出来事（年・種類・国・州・題）・段（文・型・依存・数量の根拠）・計算値（ID・対象・時点・記録年・値・条件・成否・一覧）・役割（roles・勝敗・移転・分立・独立の分岐・選択）・全記録の全項目・国と宗教と民族の一覧。値は SHA-256 の先頭 16 桁。',
  '',
  '| seed | 選び方 | 出来事数 | 選択数 | 基準と作業ツリーの差（実行した歴史） | 基準の保存再生の差 | 作業ツリーの保存再生の差 | 選択の記録（作業ツリー: 保存前と再生後） |',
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
  if (live.length) problems.push(`${w.seed} ${w.mode}: 基準と作業ツリーで ${live.join('・')} が違う`);
  if (w.restored && rw !== '一致') problems.push(`${w.seed} ${w.mode}: 作業ツリーの保存再生で ${rw} が違う`);
  if (ch === '不一致') problems.push(`${w.seed} ${w.mode}: 選択の記録が保存前と再生後で違う`);
}
L.push('', `### 作業ツリーの問題: ${problems.length} 件`, ...problems.map((x) => `- ${x}`));
L.push('', '範囲: 2 世界・選択ありは 3 通りの選び方で指定の年まで。全 seed・全期間・全選択の組み合わせの一致を保証するものではない。');
writeFileSync(outPath, L.join('\n') + '\n');
