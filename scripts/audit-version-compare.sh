#!/usr/bin/env bash
# 版間比較（ループ 8・9 の P2-6）: 比べるコミット（既定 HEAD）と、対象（既定は今の作業ツリー。コミットを指定すればそのコミット）で、
# 同じ要約スクリプト（src/engine/__tests__/loopR8Digest.test.ts・src/engine/historyDigest.ts）を実行し、
# 選択なし・選択あり（3 通りの選び方）・保存再生の要約を比べて docs/audit/<出力名>（既定 loop-r9-version-compare.md）に書く。
#
# 使い方: bash scripts/audit-version-compare.sh [比べるコミット] [対象のコミット（省略 = 作業ツリー）] [出力名] [意図した差の JSON]
# 意図した差の JSON（ループ 10 の P2-4）: { "<内訳の鍵（例 claims.claims.regions）>": "<意図した理由>" }。内訳の差のうち、ここにない鍵は「意図しない差」として問題に数える。
# 意図した差のモジュール（.mjs、ループ 11 の P2-4）: export const keys（鍵 → 理由）と export function normalizeTarget(event)（対象の出来事から意図した変更だけを
# 元に戻す関数）を持つ。指定すると、出来事のすべての項目を両側で書き出し、元に戻した対象の出来事が基準の出来事と 1 件ずつ値まで一致するかを比べる
# （鍵名の許可だけでは、その鍵の中に意図しない値の変更が混ざっていても区別できないため）。
# 要約スクリプト 2 本（historyDigest.ts・loopR8Digest.test.ts）は、基準にも対象のコミットにも今の作業ツリーのものを写す（同じ要約・同じ内訳で比べる）。
# コミットは一時ディレクトリに git worktree で取り出し、終わったら削除する（node_modules は今の作業ツリーのものを共有する）。
# 対象をコミットにすると、未コミットの変更のない状態のコミットそのものを比べる（最終コミットの再実行用）。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BASE="${1:-HEAD}"
TARGET="${2:-}"
OUTNAME="${3:-loop-r9-version-compare.md}"
INTENDED="${4:-}"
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
(cd "$WT" && LOOP_AUDIT_HOW="基準: 一時 worktree（要約スクリプト 2 本を写した）" LOOP_R8_DIGEST="$TMP/base.json" LOOP_R8_DIGEST_EVENTS="$TMP/base.events.jsonl" npx vitest run loopR8Digest >/dev/null)
if [ -n "$TARGET" ]; then
  TARGET_SHA="$(git -C "$ROOT" rev-parse "$TARGET")"
  git -C "$ROOT" worktree add --detach "$TW" "$TARGET_SHA" >/dev/null
  ln -s "$ROOT/node_modules" "$TW/node_modules"
  cp "$ROOT/src/engine/historyDigest.ts" "$TW/src/engine/historyDigest.ts"
  cp "$ROOT/src/engine/__tests__/loopR8Digest.test.ts" "$TW/src/engine/__tests__/loopR8Digest.test.ts"
  echo "target $TARGET_SHA ..."
  (cd "$TW" && LOOP_AUDIT_HOW="対象: コミット $TARGET_SHA の一時 worktree（要約スクリプト 2 本だけを今の作業ツリーのものに差し替え。エンジンのコードはコミットのまま）" LOOP_R8_DIGEST="$TMP/work.json" LOOP_R8_DIGEST_EVENTS="$TMP/work.events.jsonl" npx vitest run loopR8Digest >/dev/null)
else
  echo "working tree ..."
  (cd "$ROOT" && LOOP_AUDIT_HOW="対象: 作業ツリー" LOOP_R8_DIGEST="$TMP/work.json" LOOP_R8_DIGEST_EVENTS="$TMP/work.events.jsonl" npx vitest run loopR8Digest >/dev/null)
fi

node "$ROOT/scripts/audit-version-compare-report.mjs" "$TMP/base.json" "$TMP/work.json" "$ROOT/docs/audit/$OUTNAME" "$INTENDED" "$TMP/base.events.jsonl" "$TMP/work.events.jsonl"
echo "wrote docs/audit/$OUTNAME"
