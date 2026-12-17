#!/usr/bin/env bash
# 版間比較（ループ 8 の P2-6）: 比べるコミット（既定 HEAD）と今の作業ツリーで、同じ要約スクリプト
# （src/engine/__tests__/loopR8Digest.test.ts・src/engine/historyDigest.ts）を実行し、
# 選択なし・選択あり（3 通りの選び方）・保存再生の要約を比べて docs/audit/loop-r8-version-compare.md に書く。
#
# 使い方: scripts/audit-version-compare.sh [比べるコミット]
# 比べるコミットは一時ディレクトリに git worktree で取り出し、終わったら削除する（node_modules は今の作業ツリーのものを共有する）。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BASE="${1:-HEAD}"
BASE_SHA="$(git -C "$ROOT" rev-parse "$BASE")"
TMP="$(mktemp -d)"
WT="$TMP/base"
cleanup() {
  git -C "$ROOT" worktree remove --force "$WT" >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT

git -C "$ROOT" worktree add --detach "$WT" "$BASE_SHA" >/dev/null
ln -s "$ROOT/node_modules" "$WT/node_modules"
cp "$ROOT/src/engine/historyDigest.ts" "$WT/src/engine/historyDigest.ts"
cp "$ROOT/src/engine/__tests__/loopR8Digest.test.ts" "$WT/src/engine/__tests__/loopR8Digest.test.ts"

echo "base $BASE_SHA ..."
(cd "$WT" && LOOP_R8_DIGEST="$TMP/base.json" npx vitest run loopR8Digest >/dev/null)
echo "working tree ..."
(cd "$ROOT" && LOOP_R8_DIGEST="$TMP/work.json" npx vitest run loopR8Digest >/dev/null)

node "$ROOT/scripts/audit-version-compare-report.mjs" "$TMP/base.json" "$TMP/work.json" "$ROOT/docs/audit/loop-r8-version-compare.md"
echo "wrote docs/audit/loop-r8-version-compare.md"
