# 歴史エンジンの版間比較（ループ 8・9 の P2-6、実出力）

生成: 2026-12-17。スクリプト: `scripts/audit-version-compare.sh`（要約は `src/engine/historyDigest.ts`、実行は `src/engine/__tests__/loopR8Digest.test.ts`）。

| 側 | コミット | 未コミットの変更 | 実行の仕方 | 歴史エンジン版 | 乱数版 | Node |
|---|---|---|---|---|---|---|
| 基準 | 96129912a3d574ebd9b5dc8211bb4a9cf8815f49 | 2 ファイル（要約スクリプト 2 本を写したもの） | 基準: 一時 worktree（要約スクリプト 2 本を写した） | 13 | 3 | v24.22.1 |
| 対象 | 0e0660ecd4f3082dcda9a1f2849bb2e8fe5ced61 | 2 ファイル（要約スクリプト 2 本を写したもの） | 対象: コミット 0e0660ecd4f3082dcda9a1f2849bb2e8fe5ced61 の一時 worktree（要約スクリプト 2 本だけを今の作業ツリーのものに差し替え。エンジンのコードはコミットのまま） | 14 | 3 | v24.22.1 |

条件: seed isekai・alpha。選択なしは全期間、選択ありは AUDIT_POLICY（全分岐点を提示） で 1200 年まで、選び方 first・last・alternate（multi のときの乱数 (n × 0.618) mod 1）。
要約が比べる範囲（「全項目一致」と言えるのはこの範囲だけ。historyDigest.ts の DIGEST_SCOPE）:
- 比べる: events: 出来事のすべての項目（eventHead = 年・種類・国・州・題 / claims = 段の文 chain と型つきの主張 claims のすべての項目（性質・主体・文・参照・依存・数量の根拠の factId・意味・単位・対象・時点・役割・表示の仕方 form・桁 digits・精度 precision・表示・位置・主体 about）/ facts = 計算値 facts と動機の根拠 evidence のすべての項目（ID・対象・時点・記録年・ラベル・値・比較 test・式 formula・単位・成否・主体・無限大・一覧・出来事の対象の代用・意味 meaning・閾値・未使用の分岐）/ roles = 役割・勝敗・移転・分立・独立の分岐・選択・動機 / links = それ以外のすべての項目（安定 ID・移転の結び transferOf・題の構造化記録 about・主体 subject など））
- 比べる: snapshots: 全記録のすべての項目（州の所有者・首都・富・魔石・人口・文化・宗教など。項目を列挙せず、記録のオブジェクトの全項目）
- 比べる: entities: 国・宗教・民族の一覧のすべての項目
- 比べる: historySeed・agricultureYear・trade（交易網の時代ごとの記録）: すべての項目
- 比べない: world・map: 大陸（フェーズ 1）の生成結果。歴史の入力で、同じシードなら歴史エンジンの版によらず同じ（大陸の生成は別の検査で比べる）
- 比べない: diag: 計測用のカウンタ（関門の通過数）。歴史の結果には影響しない（版の改修で数え方を変えることがある）
値は SHA-256 の先頭 16 桁。

| seed | 選び方 | 出来事数 | 選択数 | 基準と対象の差（実行した歴史） | 基準の保存再生の差 | 対象の保存再生の差 | 選択の記録（対象: 保存前と再生後） |
|---|---|---|---|---|---|---|---|
| isekai | none | 1883 | — | claims・links | — | — | — |
| isekai | first | 711 | 435 | claims・links | 一致 | 一致 | 一致 |
| isekai | last | 149 | 1213 | claims・links | 一致 | 一致 | 一致 |
| isekai | alternate | 577 | 509 | claims・links | 一致 | 一致 | 一致 |
| alpha | none | 1838 | — | claims・links | — | — | — |
| alpha | first | 859 | 515 | claims・links | 一致 | 一致 | 一致 |
| alpha | last | 172 | 1155 | claims・links | 一致 | 一致 | 一致 |
| alpha | alternate | 734 | 618 | claims・links | 一致 | 一致 | 一致 |

## 差の内訳（ループ 10 の P2-4）

要約の項目を、出来事・段・計算値・記録・国などのオブジェクトの鍵ごとのハッシュに分けて比べた（`historyDigest.ts` の `digestBreakdown`。鍵は両方の歴史に現れるものの和）。
意図した差の一覧: `docs/audit/intended-diff-9612991-0e0660e.json`

| 鍵 | 意図した差か | 理由 | 差のあった実行の数 |
|---|---|---|---|
| claims.claims.regions | 意図した差 | エンジン版 14（0e0660e）で段に生成時の州 ID（claim.regions）を記録した（ループ 9 の P1-3）。段の文・型・依存・数量は変えていない | 8 / 8 |
| links.about | 意図した差 | エンジン版 14 で題の構造化記録（宗教・民族の ID と題の型）を出来事に記録した（ループ 9 の P1-2） | 8 / 8 |
| links.id | 意図した差 | エンジン版 14 で出来事に安定 ID（ev:<記録した順の番号>）を付けた（ループ 9 の P0） | 8 / 8 |
| links.transferOf | 意図した差 | エンジン版 14 で講和の後の併合に同じ年の戦争の ID を結んだ（ループ 9 の P0） | 6 / 8 |

| seed | 選び方 | 内訳の違う鍵 | 意図しない差 |
|---|---|---|---|
| isekai | none | claims.claims.regions<br>links.about<br>links.id<br>links.transferOf | なし |
| isekai | first | claims.claims.regions<br>links.about<br>links.id<br>links.transferOf | なし |
| isekai | last | claims.claims.regions<br>links.about<br>links.id | なし |
| isekai | alternate | claims.claims.regions<br>links.about<br>links.id<br>links.transferOf | なし |
| alpha | none | claims.claims.regions<br>links.about<br>links.id<br>links.transferOf | なし |
| alpha | first | claims.claims.regions<br>links.about<br>links.id<br>links.transferOf | なし |
| alpha | last | claims.claims.regions<br>links.about<br>links.id | なし |
| alpha | alternate | claims.claims.regions<br>links.about<br>links.id<br>links.transferOf | なし |

### 内訳の意図しない差: 0 件


### 対象の問題（基準との差を含む。版の変更で意図した差は fix-report に理由を書く）: 8 件（うち基準との差 8 件は、上の内訳ですべて意図した差の鍵だけからなる）
- isekai none: 基準と対象で claims・links が違う
- isekai first: 基準と対象で claims・links が違う
- isekai last: 基準と対象で claims・links が違う
- isekai alternate: 基準と対象で claims・links が違う
- alpha none: 基準と対象で claims・links が違う
- alpha first: 基準と対象で claims・links が違う
- alpha last: 基準と対象で claims・links が違う
- alpha alternate: 基準と対象で claims・links が違う

範囲: 2 世界・選択ありは 3 通りの選び方で指定の年まで。全 seed・全期間・全選択の組み合わせの一致を保証するものではない。
