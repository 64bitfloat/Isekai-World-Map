# 歴史エンジンの版間比較（ループ 8・9 の P2-6、ループ 10 の P2-4、実出力）

生成: 2026-12-17。スクリプト: `scripts/audit-version-compare.sh`（要約は `src/engine/historyDigest.ts`、実行は `src/engine/__tests__/loopR8Digest.test.ts`）。

| 側 | コミット | 未コミットの変更 | 実行の仕方 | 歴史エンジン版 | 乱数版 | Node |
|---|---|---|---|---|---|---|
| 基準 | 5d5ef99dde7572b7ee221d86306860eb4bd21380 | 0 ファイル（要約スクリプト 2 本を写したもの） | 基準: 一時 worktree（要約スクリプト 2 本を写した） | 15 | 3 | v24.22.1 |
| 対象 | 5d5ef99dde7572b7ee221d86306860eb4bd21380 | 17 ファイル | 対象: 作業ツリー | 16 | 3 | v24.22.1 |

条件: seed isekai・alpha。選択なしは全期間、選択ありは AUDIT_POLICY（全分岐点を提示） で 1200 年まで、選び方 first・last・alternate（multi のときの乱数 (n × 0.618) mod 1）。
要約が比べる範囲（「全項目一致」と言えるのはこの範囲だけ。historyDigest.ts の DIGEST_SCOPE）:
- 比べる: events: 出来事のすべての項目（eventHead = 年・種類・国・州・題 / claims = 段の文 chain と型つきの主張 claims のすべての項目（性質・主体・文・参照・依存・数量の根拠の factId・意味・単位・対象・時点・役割・表示の仕方 form・桁 digits・精度 precision・表示・位置・主体 about）/ facts = 計算値 facts と動機の根拠 evidence のすべての項目（ID・対象・時点・記録年・ラベル・値・比較 test・式 formula・単位・成否・主体・無限大・一覧・出来事の対象の代用・意味 meaning・閾値・未使用の分岐）/ roles = 役割・勝敗・移転・分立・独立の分岐・選択・動機 / links = それ以外のすべての項目（安定 ID・移転の結び transferOf・題の構造化記録 about・主体 subject など））
- 比べる: snapshots: 全記録のすべての項目（州の所有者・首都・富・魔石・人口・文化・宗教など。項目を列挙せず、記録のオブジェクトの全項目）
- 比べる: entities: 国・宗教・民族の一覧のすべての項目
- 比べる: historySeed・agricultureYear・trade（交易網の時代ごとの記録）・expansions（出来事として記録しない州の移転。ループ 11 の版 15 から）: すべての項目
- 比べない: world・map: 大陸（フェーズ 1）の生成結果。歴史の入力で、同じシードなら歴史エンジンの版によらず同じ（大陸の生成は別の検査で比べる）
- 比べない: diag: 計測用のカウンタ（関門の通過数）。歴史の結果には影響しない（版の改修で数え方を変えることがある）
値は SHA-256 の先頭 16 桁。

| seed | 選び方 | 出来事数 | 選択数 | 基準と対象の差（実行した歴史） | 基準の保存再生の差 | 対象の保存再生の差 | 選択の記録（対象: 保存前と再生後） |
|---|---|---|---|---|---|---|---|
| isekai | none | 1883 | — | claims・facts | — | — | — |
| isekai | first | 711 | 435 | claims・facts | 一致 | 一致 | 一致 |
| isekai | last | 149 | 1213 | 一致 | 一致 | 一致 | 一致 |
| isekai | alternate | 577 | 509 | claims・facts | 一致 | 一致 | 一致 |
| alpha | none | 1838 | — | claims・facts | — | — | — |
| alpha | first | 859 | 515 | claims・facts | 一致 | 一致 | 一致 |
| alpha | last | 172 | 1155 | 一致 | 一致 | 一致 | 一致 |
| alpha | alternate | 734 | 618 | claims・facts | 一致 | 一致 | 一致 |

## 差の内訳（ループ 10 の P2-4）

要約の項目を、出来事・段・計算値・記録・国などのオブジェクトの鍵ごとのハッシュに分けて比べた（`historyDigest.ts` の `digestBreakdown`。鍵は両方の歴史に現れるものの和）。
意図した差の一覧: `docs/audit/intended-diff-5d5ef99-worktree.mjs`

| 鍵 | 意図した差か | 理由 | 差のあった実行の数 |
|---|---|---|---|
| claims.claims.deps | 意図した差 | 兵力比の段の依存に「加勢した国」の計算値を足した（加勢 0 か国でも依存に入る。加勢があるときは依存の中の順番が変わる） | 6 / 8 |
| facts.evidence.facts.ident | 意図した差 | 動機の根拠の資源の鉱床の条件の計算値に、計算した資源の ID（ident）を足した | 6 / 8 |
| facts.facts.ident | 意図した差 | 資源の鉱床の条件・国境の障壁の計算値に、計算した資源・地形の ID（ident）を足した | 6 / 8 |
| facts.facts.test | 意図した差 | 独立の「国の征服の勢い」の計算値に比較の式（< 0.15）を足した | 6 / 8 |

| seed | 選び方 | 内訳の違う鍵 | 意図しない差 |
|---|---|---|---|
| isekai | none | claims.claims.deps<br>facts.evidence.facts.ident<br>facts.facts.ident<br>facts.facts.test | なし |
| isekai | first | claims.claims.deps<br>facts.evidence.facts.ident<br>facts.facts.ident<br>facts.facts.test | なし |
| isekai | last | 一致 | なし |
| isekai | alternate | claims.claims.deps<br>facts.evidence.facts.ident<br>facts.facts.ident<br>facts.facts.test | なし |
| alpha | none | claims.claims.deps<br>facts.evidence.facts.ident<br>facts.facts.ident<br>facts.facts.test | なし |
| alpha | first | claims.claims.deps<br>facts.evidence.facts.ident<br>facts.facts.ident<br>facts.facts.test | なし |
| alpha | last | 一致 | なし |
| alpha | alternate | claims.claims.deps<br>facts.evidence.facts.ident<br>facts.facts.ident<br>facts.facts.test | なし |

### 内訳の意図しない差: 0 件

## 値まで追う比較（ループ 11 の P2-4）

意図した差を元に戻す関数: `docs/audit/intended-diff-5d5ef99-worktree.mjs` の normalizeTarget。対象（新しい版）の各出来事から、下の意図した変更だけを元に戻したうえで、基準の出来事とすべての項目（stableJson）を 1 件ずつ比べた。
元に戻した後に 1 か所でも値が違う出来事は「意図しない差」として数える（鍵名の許可では区別できない、同じ鍵の中の意図しない値の変更を検出する）。記録（snapshots）・国と宗教と民族の一覧・交易網は意図した差がないので、上の内訳でハッシュが一致することを求める。

意図した変更（元に戻す変換）:
- 計算値（facts と動機の根拠 evidence の facts）の ident を消す
- 独立の出来事の計算値「国の征服の勢い」の比較の式 test（「< 0.15」）を消す
- 兵力比の段（「能力: 」で始まる段）の依存から「加勢した国」の計算値を消し、加勢が文の数量にあるとき（加勢 1 か国以上）は兵力比の計算値の直後に戻す（基準の依存の順番 = 段の uses の後に数量の計算値の順）

| seed | 選び方 | 出来事（基準 / 対象） | 元に戻して一致した出来事 | 一致しない出来事 | 元に戻す前から一致していた出来事 |
|---|---|---|---|---|---|
| isekai | none | 1883 / 1883 | 1883 | 0 | 980 |
| isekai | first | 711 / 711 | 711 | 0 | 386 |
| isekai | last | 149 / 149 | 149 | 0 | 149 |
| isekai | alternate | 577 / 577 | 577 | 0 | 318 |
| alpha | none | 1838 / 1838 | 1838 | 0 | 1008 |
| alpha | first | 859 / 859 | 859 | 0 | 471 |
| alpha | last | 172 / 172 | 172 | 0 | 172 |
| alpha | alternate | 734 / 734 | 734 | 0 | 407 |

### 値まで追う比較の意図しない差: 0 件


### 対象の問題（基準との差を含む。版の変更で意図した差は fix-report に理由を書く）: 6 件（うち基準との差 6 件は、上の内訳ですべて意図した差の鍵だけからなる）
- isekai none: 基準と対象で claims・facts が違う
- isekai first: 基準と対象で claims・facts が違う
- isekai alternate: 基準と対象で claims・facts が違う
- alpha none: 基準と対象で claims・facts が違う
- alpha first: 基準と対象で claims・facts が違う
- alpha alternate: 基準と対象で claims・facts が違う

範囲: 2 世界・選択ありは 3 通りの選び方で指定の年まで。全 seed・全期間・全選択の組み合わせの一致を保証するものではない。
