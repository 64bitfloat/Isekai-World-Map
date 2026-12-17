#!/usr/bin/env bash
# 監査をコミットを対象に再実行する（ループ 9 の P2-6）。
# 指定のコミット（既定 HEAD）を一時ディレクトリに git worktree で取り出し、未コミットの変更のない状態で
# 監査（src/engine/__tests__/loopR8Audit.test.ts）を実行して、出力（docs/audit/loop-<TAG>-*.md）を今の作業ツリーの docs/audit/ に写す。
# 出力の先頭には、対象のコミット ID・未コミットの変更の数（worktree なので 0）・版・Node・実行条件が入る。
#
# 使い方: bash scripts/audit-at-commit.sh [コミット] [TAG（既定 r10）]
# node_modules は今の作業ツリーのものを共有する（.gitignore の node_modules に当たるので未コミットの変更に数えない）。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TARGET="${1:-HEAD}"
TAG="${2:-r10}"
SHA="$(git -C "$ROOT" rev-parse "$TARGET")"
TMP="$(mktemp -d)"
WT="$TMP/target"
cleanup() {
  git -C "$ROOT" worktree remove --force "$WT" >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT

git -C "$ROOT" worktree add --detach "$WT" "$SHA" >/dev/null
ln -s "$ROOT/node_modules" "$WT/node_modules"
DIRTY="$(git -C "$WT" status --porcelain | wc -l)"
echo "audit at $SHA (uncommitted changes in worktree: $DIRTY) ..."
(cd "$WT" && LOOP_R8_AUDIT=1 LOOP_AUDIT_TAG="$TAG" LOOP_AUDIT_HOW="scripts/audit-at-commit.sh $SHA（一時 worktree、未コミットの変更 $DIRTY ファイル）" npx vitest run loopR8Audit)
mkdir -p "$ROOT/docs/audit"
for f in "$WT"/docs/audit/loop-"$TAG"-*.md; do
  cp "$f" "$ROOT/docs/audit/"
  echo "wrote docs/audit/$(basename "$f")"
done
