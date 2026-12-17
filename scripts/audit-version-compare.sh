#!/usr/bin/env bash
# 版間比較（ループ 8・9 の P2-6）: 比べるコミット（既定 HEAD）と、対象（既定は今の作業ツリー。コミットを指定すればそのコミット）で、
# 同じ要約スクリプト（src/engine/__tests__/loopR8Digest.test.ts・src/engine/historyDigest.ts）を実行し、
# 選択なし・選択あり（3 通りの選び方）・保存再生の要約を比べて docs/audit/<出力名>（既定 loop-r9-version-compare.md）に書く。
#
# 使い方: bash scripts/audit-version-compare.sh [比べるコミット] [対象のコミット（省略 = 作業ツリー）] [出力名]
# コミットは一時ディレクトリに git worktree で取り出し、終わったら削除する（node_modules は今の作業ツリーのものを共有する）。
# 対象をコミットにすると、未コミットの変更のない状態のコミットそのものを比べる（最終コミットの再実行用）。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BASE="${1:-HEAD}"
TARGET="${2:-}"
OUTNAME="${3:-loop-r9-version-compare.md}"
BASE_SHA="$(git -C "$ROOT" rev-parse "$BASE")"
TMP="$(mktemp -d)"
WT="$TMP/base"
TW="$TMP/target"
cleanup() {
  git -C "$ROOT" worktree remove --force "$WT" >/dev/null 2>&1 || true
  git -C "$ROOT" worktree remove --force "$TW" >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT

git -C "$ROOT" worktree add --detach "$WT" "$BASE_SHA" >/dev/null
ln -s "$ROOT/node_modules" "$WT/node_modules"
cp "$ROOT/src/engine/historyDigest.ts" "$WT/src/engine/historyDigest.ts"
cp "$ROOT/src/engine/__tests__/loopR8Digest.test.ts" "$WT/src/engine/__tests__/loopR8Digest.test.ts"

echo "base $BASE_SHA ..."
(cd "$WT" && LOOP_AUDIT_HOW="基準: 一時 worktree（要約スクリプト 2 本を写した）" LOOP_R8_DIGEST="$TMP/base.json" npx vitest run loopR8Digest >/dev/null)
if [ -n "$TARGET" ]; then
  TARGET_SHA="$(git -C "$ROOT" rev-parse "$TARGET")"
  git -C "$ROOT" worktree add --detach "$TW" "$TARGET_SHA" >/dev/null
  ln -s "$ROOT/node_modules" "$TW/node_modules"
  echo "target $TARGET_SHA ..."
  (cd "$TW" && LOOP_AUDIT_HOW="対象: コミット $TARGET_SHA の一時 worktree（未コミットの変更なし）" LOOP_R8_DIGEST="$TMP/work.json" npx vitest run loopR8Digest >/dev/null)
else
  echo "working tree ..."
  (cd "$ROOT" && LOOP_AUDIT_HOW="対象: 作業ツリー" LOOP_R8_DIGEST="$TMP/work.json" npx vitest run loopR8Digest >/dev/null)
fi

node "$ROOT/scripts/audit-version-compare-report.mjs" "$TMP/base.json" "$TMP/work.json" "$ROOT/docs/audit/$OUTNAME"
echo "wrote docs/audit/$OUTNAME"
