# 作業中メモ（再開用）

最終更新: 2026-12-15

## 完了済み（公開済み: https://claude.ai/artifact/SccJSSKFKuKxrqubXfCzLL ）
- Phase 1〜2: プレート・標高・気候・河川
- Phase 3A/3B: 生態・資源・マナ・魔物
- Phase 3C: 州・3000 年の歴史（国家の成立・戦争・分裂）、交易と帝国、文化（民族）と宗教
- テスト 459 件すべて通過（`npx vitest run`、レビュー第 2 ラウンド対応後）、`npm run build` 成功

## Codex レビュー対応（2026-12-15、docs/codex-review-result.md）
§1・§2・§4〜§9 は対応済み（テスト: src/engine/__tests__/review.test.ts）。§3（風と海流の診断値）と §10（都市産業と交易）は未対応。

地名の作業を再開するときに影響する変更:
- 湖は盆地の水収支で決まる: `hydrology.basins`（越流湖・内陸湖・干上がった盆地）、`basinOf`、`drainEnd`。
  `filled` は内陸湖の盆地では湖面の高さ（越流高度ではない）。湖の深さは `basins[b].maxDepth` を使う
- `flowTo` は実際の流向（内陸湖・塩原の終点は -1）。地形上の流向は `flowToTopo`。上流 → 下流の順は `order`
- `RiverSystem.terminal`（'sea' | 'lake' | 'sink'）と `basin`。州の `riverMouth` は海への河口だけ（`seaMouths`）
- 湖のセルは州に属さず、岸の州の `lakeCells` に入る
- gazetteer.ts の湖の深さ（`filled - elevation`）と塩湖の判定は、上の `basins`（kind === 'closed' が内陸湖）に置き換える
- 第 2 ラウンド（docs/claude-code-fix-instructions-2.md）で追加: 州の `drains`（州内の全セルの水系）、
  `ProvinceMap.mouths`（海への河口の帰属）、盆地の `partialCell` / `partialFrac`（内陸湖の部分的な水面）。
  川や湖の名前を州に結びつけるときはこれらを使う

## 進行中: 地名と谷（未公開）

### 1. 谷の刻み — 実装済み・目視確認済み
- `src/renderer/riverRenderer.ts` の `riverValleyField()` / `valleyHalfWidth()`:
  描画している川のベジエ曲線に沿って、画素ごとの「谷の近さ」0..1 を求める
- `src/renderer/mapRenderer.ts` の `buildTerrainRegion()`: 標高を掘り下げ、谷底では微地形の起伏を抑える
- 既存の描画テスト（render.test.ts）は通過。谷専用のテストは未作成

### 2. 地誌エンジン — 下書き（`src/engine/gazetteer.ts`）
- 自動認識する地形: 山脈・河川・湖・砂漠・魔境・大洋・縁海・都市（州ごと）
- 名前は「最初に住んだ民族」の語彙（民族の語族ごとの語根）で合成し、語源と成り立ちの因果チェーンを付ける
- `history.ts` の `makeName` を export した（gazetteer から利用）
- 型チェックは通る。まだ UI に繋いでおらず、テストもない

### 試作で見つかった、直すべき点
1. **名前の重複**（1 シード約 190 件）: 「形容詞＋名詞」が同じだと同名になる。
   形容詞の候補を順に試し、尽きたら固有の語根（部族名・人名由来）にする
2. **河川が 3 本しか出ない**: `hydrology.systems` は大陸ごとの主要水系だけ。
   支流（`rivers` の order=1）にも長いものは名前を付ける
3. **大洋の名前が「古い言葉」になる**: `cultureNear` の探索半径（10 セル）が外洋に届かない。
   陸からの BFS で最寄りの海岸セルを伝播させ、その民族を使う
4. **山脈が長すぎる**（28,000 km のものがある）: 連結成分が大陸をまたいで繋がるため。
   大きな成分はピークを種にして分割する。経度方向の距離には cos(緯度) を掛ける
5. 収束速度が 5% 未満なら表示しない
6. 湖の塩湖判定は簡易式（PET = 30T+420）。内陸流域かどうか（流出の有無）も使う
7. 都市は州ごと（約 400〜600）に生成。地図には首都・大都市だけ表示する

### 残りの手順
1. 上の 1〜7 を直す（探索用テストを一時的に作ってシード isekai / alpha / nova で確認）
2. UI:
   - `MapCanvas.tsx` に地名ラベルを描く（種類ごとの書体: 海は斜体の青、山脈は角度付き、川は流れに沿う）
   - 右サイドバーの「地名」タブに一覧と語源・成り立ちを出す
3. テスト（phase3c か新しい phase3d）:
   - 名前の一意性
   - 語源の民族が実際にその土地に最初に住んだ民族であること
   - 塩湖は乾燥地、白い山は高山か氷床
4. `npx vitest run` と `npm run build` を通し、`dist/` をアーティファクトに公開する
   （publish_files, mode replace。base_version は直前の版 1797313103-c325）

## 確認の注意
- Vite の開発サーバーは古いモジュールを返すことがある。目視確認は `npm run build` の後、
  `.claude/launch.json` の preview（`npx vite preview --port 4173`）で行う
