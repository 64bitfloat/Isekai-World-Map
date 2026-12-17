# 歴史エンジンの版間比較（ループ 8・9 の P2-6、ループ 10 の P2-4、実出力）

生成: 2026-12-17。スクリプト: `scripts/audit-version-compare.sh`（要約は `src/engine/historyDigest.ts`、実行は `src/engine/__tests__/loopR8Digest.test.ts`）。

| 側 | コミット | 未コミットの変更 | 実行の仕方 | 歴史エンジン版 | 乱数版 | Node |
|---|---|---|---|---|---|---|
| 基準 | a4bc09e531adbde6475beef8983c0c68fb84be16 | 2 ファイル（要約スクリプト 2 本を写したもの） | 基準: 一時 worktree（要約スクリプト 2 本を写した） | 14 | 3 | v24.22.1 |
| 対象 | 5d5ef99dde7572b7ee221d86306860eb4bd21380 | 0 ファイル（要約スクリプト 2 本を写したもの） | 対象: コミット 5d5ef99dde7572b7ee221d86306860eb4bd21380 の一時 worktree（要約スクリプト 2 本だけを今の作業ツリーのものに差し替え。エンジンのコードはコミットのまま） | 15 | 3 | v24.22.1 |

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
| isekai | none | 1883 | — | claims・facts・links・extra | — | — | — |
| isekai | first | 711 | 435 | claims・facts・links・extra | 一致 | 一致 | 一致 |
| isekai | last | 149 | 1213 | claims・facts・links・extra | 一致 | 一致 | 一致 |
| isekai | alternate | 577 | 509 | claims・facts・links・extra | 一致 | 一致 | 一致 |
| alpha | none | 1838 | — | claims・facts・links・extra | — | — | — |
| alpha | first | 859 | 515 | claims・facts・links・extra | 一致 | 一致 | 一致 |
| alpha | last | 172 | 1155 | claims・facts・links・extra | 一致 | 一致 | 一致 |
| alpha | alternate | 734 | 618 | claims・facts・links・extra | 一致 | 一致 | 一致 |

## 差の内訳（ループ 10 の P2-4）

要約の項目を、出来事・段・計算値・記録・国などのオブジェクトの鍵ごとのハッシュに分けて比べた（`historyDigest.ts` の `digestBreakdown`。鍵は両方の歴史に現れるものの和）。
意図した差の一覧: `docs/audit/intended-diff-a4bc09e-worktree.mjs`

| 鍵 | 意図した差か | 理由 | 差のあった実行の数 |
|---|---|---|---|
| claims.chain | 意図した差 | 因果・規則を含む段の文を分けた（征服の勢い・勝利の後の服属・凶作・魔石の充足率）。モデルの規則の段を 2 つ足した | 6 / 8 |
| claims.claims.deps | 意図した差 | 差し込み値の同定の計算値を依存に足した。同定の計算値を足したので、後ろの計算値の ID がずれる | 8 / 8 |
| claims.claims.nature | 意図した差 | 段を足したので、同じ位置の段の型がずれる | 6 / 8 |
| claims.claims.quantities | 意図した差 | 文を変えた段の数量の位置（at）がずれる。計算値の ID がずれる | 6 / 8 |
| claims.claims.regions | 意図した差 | 文を変えた段の州の位置（at）がずれる | 6 / 8 |
| claims.claims.slots | 意図した差 | 段の差し込み値（ID・主体・根拠の計算値・時点）を足した | 8 / 8 |
| claims.claims.subject | 意図した差 | 段を足したので、同じ位置の段の主体がずれる | 6 / 8 |
| claims.claims.text | 意図した差 | 同上（段の文） | 6 / 8 |
| extra.expansions | 意図した差 | 出来事として記録しない州の移転（無主の州の取り込み）を歴史に足した（基準にはない項目。項目ごと新しい） | 8 / 8 |
| facts.evidence.facts.branchUnused | 意図した差 | 動機の根拠に同定の計算値を足した | 0 / 8 |
| facts.evidence.facts.formula | 意図した差 | 動機の根拠に同定の計算値を足した | 0 / 8 |
| facts.evidence.facts.id | 意図した差 | 動機の根拠に同定の計算値を足したので ID がずれる | 6 / 8 |
| facts.evidence.facts.infinite | 意図した差 | 動機の根拠に同定の計算値を足した | 0 / 8 |
| facts.evidence.facts.label | 意図した差 | 動機の根拠に同定の計算値を足した | 6 / 8 |
| facts.evidence.facts.meaning | 意図した差 | 動機の根拠に同定の計算値を足した | 6 / 8 |
| facts.evidence.facts.members | 意図した差 | 動機の根拠に同定の計算値を足した | 6 / 8 |
| facts.evidence.facts.met | 意図した差 | 動機の根拠に同定の計算値を足した | 6 / 8 |
| facts.evidence.facts.recordedYear | 意図した差 | 動機の根拠に同定の計算値を足した | 6 / 8 |
| facts.evidence.facts.subject | 意図した差 | 動機の根拠に同定の計算値を足した（計算値の主体の項目） | 6 / 8 |
| facts.evidence.facts.target | 意図した差 | 動機の根拠に同定の計算値を足した | 6 / 8 |
| facts.evidence.facts.targetFromEvent | 意図した差 | 動機の根拠に同定の計算値を足した | 0 / 8 |
| facts.evidence.facts.test | 意図した差 | 動機の根拠に同定の計算値を足した | 6 / 8 |
| facts.evidence.facts.threshold | 意図した差 | 動機の根拠に同定の計算値を足した | 6 / 8 |
| facts.evidence.facts.unit | 意図した差 | 動機の根拠に同定の計算値を足した | 6 / 8 |
| facts.evidence.facts.value | 意図した差 | 動機の根拠に同定の計算値を足した | 6 / 8 |
| facts.evidence.facts.year | 意図した差 | 動機の根拠に同定の計算値を足した | 6 / 8 |
| facts.facts.branchUnused | 意図した差 | 同定の計算値を足した | 7 / 8 |
| facts.facts.formula | 意図した差 | 同定の計算値を足した | 6 / 8 |
| facts.facts.id | 意図した差 | 同定の計算値を足したので、後ろの計算値の ID がずれる | 8 / 8 |
| facts.facts.infinite | 意図した差 | 同定の計算値を足した | 6 / 8 |
| facts.facts.label | 意図した差 | 同定の計算値を足した | 8 / 8 |
| facts.facts.meaning | 意図した差 | 同定の計算値を足した | 8 / 8 |
| facts.facts.members | 意図した差 | 同定の計算値を足した | 8 / 8 |
| facts.facts.met | 意図した差 | 同定の計算値を足した | 8 / 8 |
| facts.facts.recordedYear | 意図した差 | 同定の計算値を足した | 8 / 8 |
| facts.facts.subject | 意図した差 | 同定の計算値を足した（計算値の主体の項目） | 8 / 8 |
| facts.facts.target | 意図した差 | 同定の計算値を足した | 8 / 8 |
| facts.facts.targetFromEvent | 意図した差 | 同定の計算値を足した | 8 / 8 |
| facts.facts.test | 意図した差 | 同定の計算値を足した | 8 / 8 |
| facts.facts.threshold | 意図した差 | 同定の計算値を足した | 8 / 8 |
| facts.facts.unit | 意図した差 | 同定の計算値を足した | 8 / 8 |
| facts.facts.value | 意図した差 | 同定の計算値を足した | 8 / 8 |
| facts.facts.year | 意図した差 | 同定の計算値を足した | 8 / 8 |
| links.moves | 意図した差 | 出来事ごとの州の移転（前後の国と順番）を足した | 8 / 8 |

| seed | 選び方 | 内訳の違う鍵 | 意図しない差 |
|---|---|---|---|
| isekai | none | claims.chain<br>claims.claims.deps<br>claims.claims.nature<br>claims.claims.quantities<br>claims.claims.regions<br>claims.claims.slots<br>claims.claims.subject<br>claims.claims.text<br>extra.expansions<br>facts.evidence.facts.id<br>facts.evidence.facts.label<br>facts.evidence.facts.meaning<br>facts.evidence.facts.members<br>facts.evidence.facts.met<br>facts.evidence.facts.recordedYear<br>facts.evidence.facts.subject<br>facts.evidence.facts.target<br>facts.evidence.facts.test<br>facts.evidence.facts.threshold<br>facts.evidence.facts.unit<br>facts.evidence.facts.value<br>facts.evidence.facts.year<br>facts.facts.branchUnused<br>facts.facts.formula<br>facts.facts.id<br>facts.facts.infinite<br>facts.facts.label<br>facts.facts.meaning<br>facts.facts.members<br>facts.facts.met<br>facts.facts.recordedYear<br>facts.facts.subject<br>facts.facts.target<br>facts.facts.targetFromEvent<br>facts.facts.test<br>facts.facts.threshold<br>facts.facts.unit<br>facts.facts.value<br>facts.facts.year<br>links.moves | なし |
| isekai | first | claims.chain<br>claims.claims.deps<br>claims.claims.nature<br>claims.claims.quantities<br>claims.claims.regions<br>claims.claims.slots<br>claims.claims.subject<br>claims.claims.text<br>extra.expansions<br>facts.evidence.facts.id<br>facts.evidence.facts.label<br>facts.evidence.facts.meaning<br>facts.evidence.facts.members<br>facts.evidence.facts.met<br>facts.evidence.facts.recordedYear<br>facts.evidence.facts.subject<br>facts.evidence.facts.target<br>facts.evidence.facts.test<br>facts.evidence.facts.threshold<br>facts.evidence.facts.unit<br>facts.evidence.facts.value<br>facts.evidence.facts.year<br>facts.facts.branchUnused<br>facts.facts.formula<br>facts.facts.id<br>facts.facts.infinite<br>facts.facts.label<br>facts.facts.meaning<br>facts.facts.members<br>facts.facts.met<br>facts.facts.recordedYear<br>facts.facts.subject<br>facts.facts.target<br>facts.facts.targetFromEvent<br>facts.facts.test<br>facts.facts.threshold<br>facts.facts.unit<br>facts.facts.value<br>facts.facts.year<br>links.moves | なし |
| isekai | last | claims.claims.deps<br>claims.claims.slots<br>extra.expansions<br>facts.facts.branchUnused<br>facts.facts.id<br>facts.facts.label<br>facts.facts.meaning<br>facts.facts.members<br>facts.facts.met<br>facts.facts.recordedYear<br>facts.facts.subject<br>facts.facts.target<br>facts.facts.targetFromEvent<br>facts.facts.test<br>facts.facts.threshold<br>facts.facts.unit<br>facts.facts.value<br>facts.facts.year<br>links.moves | なし |
| isekai | alternate | claims.chain<br>claims.claims.deps<br>claims.claims.nature<br>claims.claims.quantities<br>claims.claims.regions<br>claims.claims.slots<br>claims.claims.subject<br>claims.claims.text<br>extra.expansions<br>facts.evidence.facts.id<br>facts.evidence.facts.label<br>facts.evidence.facts.meaning<br>facts.evidence.facts.members<br>facts.evidence.facts.met<br>facts.evidence.facts.recordedYear<br>facts.evidence.facts.subject<br>facts.evidence.facts.target<br>facts.evidence.facts.test<br>facts.evidence.facts.threshold<br>facts.evidence.facts.unit<br>facts.evidence.facts.value<br>facts.evidence.facts.year<br>facts.facts.branchUnused<br>facts.facts.formula<br>facts.facts.id<br>facts.facts.infinite<br>facts.facts.label<br>facts.facts.meaning<br>facts.facts.members<br>facts.facts.met<br>facts.facts.recordedYear<br>facts.facts.subject<br>facts.facts.target<br>facts.facts.targetFromEvent<br>facts.facts.test<br>facts.facts.threshold<br>facts.facts.unit<br>facts.facts.value<br>facts.facts.year<br>links.moves | なし |
| alpha | none | claims.chain<br>claims.claims.deps<br>claims.claims.nature<br>claims.claims.quantities<br>claims.claims.regions<br>claims.claims.slots<br>claims.claims.subject<br>claims.claims.text<br>extra.expansions<br>facts.evidence.facts.id<br>facts.evidence.facts.label<br>facts.evidence.facts.meaning<br>facts.evidence.facts.members<br>facts.evidence.facts.met<br>facts.evidence.facts.recordedYear<br>facts.evidence.facts.subject<br>facts.evidence.facts.target<br>facts.evidence.facts.test<br>facts.evidence.facts.threshold<br>facts.evidence.facts.unit<br>facts.evidence.facts.value<br>facts.evidence.facts.year<br>facts.facts.branchUnused<br>facts.facts.formula<br>facts.facts.id<br>facts.facts.infinite<br>facts.facts.label<br>facts.facts.meaning<br>facts.facts.members<br>facts.facts.met<br>facts.facts.recordedYear<br>facts.facts.subject<br>facts.facts.target<br>facts.facts.targetFromEvent<br>facts.facts.test<br>facts.facts.threshold<br>facts.facts.unit<br>facts.facts.value<br>facts.facts.year<br>links.moves | なし |
| alpha | first | claims.chain<br>claims.claims.deps<br>claims.claims.nature<br>claims.claims.quantities<br>claims.claims.regions<br>claims.claims.slots<br>claims.claims.subject<br>claims.claims.text<br>extra.expansions<br>facts.evidence.facts.id<br>facts.evidence.facts.label<br>facts.evidence.facts.meaning<br>facts.evidence.facts.members<br>facts.evidence.facts.met<br>facts.evidence.facts.recordedYear<br>facts.evidence.facts.subject<br>facts.evidence.facts.target<br>facts.evidence.facts.test<br>facts.evidence.facts.threshold<br>facts.evidence.facts.unit<br>facts.evidence.facts.value<br>facts.evidence.facts.year<br>facts.facts.branchUnused<br>facts.facts.formula<br>facts.facts.id<br>facts.facts.infinite<br>facts.facts.label<br>facts.facts.meaning<br>facts.facts.members<br>facts.facts.met<br>facts.facts.recordedYear<br>facts.facts.subject<br>facts.facts.target<br>facts.facts.targetFromEvent<br>facts.facts.test<br>facts.facts.threshold<br>facts.facts.unit<br>facts.facts.value<br>facts.facts.year<br>links.moves | なし |
| alpha | last | claims.claims.deps<br>claims.claims.slots<br>extra.expansions<br>facts.facts.id<br>facts.facts.label<br>facts.facts.meaning<br>facts.facts.members<br>facts.facts.met<br>facts.facts.recordedYear<br>facts.facts.subject<br>facts.facts.target<br>facts.facts.targetFromEvent<br>facts.facts.test<br>facts.facts.threshold<br>facts.facts.unit<br>facts.facts.value<br>facts.facts.year<br>links.moves | なし |
| alpha | alternate | claims.chain<br>claims.claims.deps<br>claims.claims.nature<br>claims.claims.quantities<br>claims.claims.regions<br>claims.claims.slots<br>claims.claims.subject<br>claims.claims.text<br>extra.expansions<br>facts.evidence.facts.id<br>facts.evidence.facts.label<br>facts.evidence.facts.meaning<br>facts.evidence.facts.members<br>facts.evidence.facts.met<br>facts.evidence.facts.recordedYear<br>facts.evidence.facts.subject<br>facts.evidence.facts.target<br>facts.evidence.facts.test<br>facts.evidence.facts.threshold<br>facts.evidence.facts.unit<br>facts.evidence.facts.value<br>facts.evidence.facts.year<br>facts.facts.branchUnused<br>facts.facts.formula<br>facts.facts.id<br>facts.facts.infinite<br>facts.facts.label<br>facts.facts.meaning<br>facts.facts.members<br>facts.facts.met<br>facts.facts.recordedYear<br>facts.facts.subject<br>facts.facts.target<br>facts.facts.targetFromEvent<br>facts.facts.test<br>facts.facts.threshold<br>facts.facts.unit<br>facts.facts.value<br>facts.facts.year<br>links.moves | なし |

### 内訳の意図しない差: 0 件

## 値まで追う比較（ループ 11 の P2-4）

意図した差を元に戻す関数: `docs/audit/intended-diff-a4bc09e-worktree.mjs` の normalizeTarget。対象（新しい版）の各出来事から、下の意図した変更だけを元に戻したうえで、基準の出来事とすべての項目（stableJson）を 1 件ずつ比べた。
元に戻した後に 1 か所でも値が違う出来事は「意図しない差」として数える（鍵名の許可では区別できない、同じ鍵の中の意図しない値の変更を検出する）。記録（snapshots）・国と宗教と民族の一覧・交易網は意図した差がないので、上の内訳でハッシュが一致することを求める。

意図した変更（元に戻す変換）:
- 出来事の moves（州の移転の記録）を消す
- 段の slots（差し込み値）を消す
- 計算値（facts と動機の根拠 evidence の facts）のうち meaning が「同定: 」で始まるもの（差し込み値の同定の計算値）を消し、残りの計算値の ID（ev:<出来事>/f<番号>）を記録の順に振り直す。段の依存（deps）からも消し、すべての ID の参照を振り直した ID に置き換える
- 段「→ モデルの規則: 征服の勢いは勝つたびに増え、10 年ごとに ×0.94 で冷める（仮置き）」と「→ モデルの規則: 勝者の征服の勢いが 0.5 以上なら、…服属する（…仮置き）」を消す（chain と claims の同じ位置）
- 文を元に戻す: 「X の征服の勢いは V（征服の動機になる基準 T 以上）」→「…以上。勝つたびに増え、時とともに冷める）」、「X の征服の勢い V（服属が起きる基準 T 以上）」→「X は勝ち続けている（征服の勢い V。服属が起きる基準 T 以上）」、「→ 勝利の後、同じターンに服属した国: L（服属先は W。判定は同じ年の「服属」の記録）」→「→ 勝ちの勢いに押され、L が服属」、「X の人口の … を占める州が凶作。…」→「干ばつで X の人口の …」、「→ 産業への魔石の配分の充足率が」→「→ 国の備蓄に入る魔石が減り、産業への配分の充足率が」
- 文を元に戻した段の数量・州の位置（at）を、文の中で表示の文字列を前から順に探して付け直す

| seed | 選び方 | 出来事（基準 / 対象） | 元に戻して一致した出来事 | 一致しない出来事 | 元に戻す前から一致していた出来事 |
|---|---|---|---|---|---|
| isekai | none | 1883 / 1883 | 1883 | 0 | 452 |
| isekai | first | 711 / 711 | 711 | 0 | 155 |
| isekai | last | 149 / 149 | 149 | 0 | 47 |
| isekai | alternate | 577 / 577 | 577 | 0 | 128 |
| alpha | none | 1838 / 1838 | 1838 | 0 | 466 |
| alpha | first | 859 / 859 | 859 | 0 | 169 |
| alpha | last | 172 / 172 | 172 | 0 | 42 |
| alpha | alternate | 734 / 734 | 734 | 0 | 153 |

### 値まで追う比較の意図しない差: 0 件


### 対象の問題（基準との差を含む。版の変更で意図した差は fix-report に理由を書く）: 8 件（うち基準との差 8 件は、上の内訳ですべて意図した差の鍵だけからなる）
- isekai none: 基準と対象で claims・facts・links・extra が違う
- isekai first: 基準と対象で claims・facts・links・extra が違う
- isekai last: 基準と対象で claims・facts・links・extra が違う
- isekai alternate: 基準と対象で claims・facts・links・extra が違う
- alpha none: 基準と対象で claims・facts・links・extra が違う
- alpha first: 基準と対象で claims・facts・links・extra が違う
- alpha last: 基準と対象で claims・facts・links・extra が違う
- alpha alternate: 基準と対象で claims・facts・links・extra が違う

範囲: 2 世界・選択ありは 3 通りの選び方で指定の年まで。全 seed・全期間・全選択の組み合わせの一致を保証するものではない。
