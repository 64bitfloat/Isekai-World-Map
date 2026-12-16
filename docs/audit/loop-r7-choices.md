# ループ 7 の選択肢の保存前後の比較（実出力）

生成: 2026-12-16、対象: 作業ツリー（HEAD 3180143 + 未コミットの変更 18 ファイル）、歴史エンジン版 13・乱数版 3。再実行: `LOOP_R7_AUDIT=1 npx vitest run loopR7Audit`

方法: 全分岐点を提示する設定（確率がほぼ確実なものも提示）で、3 通りの選び方で 1200 年まで進め、保存 → JSON 文字列 → parseSave → restore で再生した歴史と、出来事（年・種類・国・州・題・段の文）・全記録（州の所有者・人口・首都）・選択の記録を比べる。
あわせて、選択なし（乱数）の歴史との違い、600 年に巻き戻して選び直した歴史、カードで止まった状態の保存と再開を比べる。値は SHA-256 の先頭 16 桁。

| seed | 選び方 | 選択の数（pick / multi / random） | 出来事 | 全記録 | 再生後の出来事 | 再生後の全記録 | 選択の記録が一致 | 選択なしと違う |
|---|---|---|---|---|---|---|---|---|
| isekai | 先頭を選ぶ（pick） | 435（435 / 0 / 0） | d3ad6892d102abba | 92d4d3a02837ae53 | d3ad6892d102abba | 92d4d3a02837ae53 | 一致 | 違う |
| isekai | 先頭を選ぶ（pick） → 600 年に巻き戻して選び直し | 623 | 3e08e68496bd415f | 9cb95762021b08f6 | 3e08e68496bd415f | 9cb95762021b08f6 | 一致 | 元の選択と違う |
| isekai | 最後を選ぶ（pick） | 1213（1213 / 0 / 0） | 14efdd7685688aba | f0a061259b3990db | 14efdd7685688aba | f0a061259b3990db | 一致 | 違う |
| isekai | 最後を選ぶ（pick） → 600 年に巻き戻して選び直し | 700 | 73af5f0deaf18233 | 62818e0e085aa0f0 | 73af5f0deaf18233 | 62818e0e085aa0f0 | 一致 | 元の選択と違う |
| isekai | 交互（pick・multi・random） | 509（170 / 170 / 169） | d931d15cef7c7dae | 22ac9b4a9d3b7eb5 | d931d15cef7c7dae | 22ac9b4a9d3b7eb5 | 一致 | 違う |
| isekai | 交互（pick・multi・random） → 600 年に巻き戻して選び直し | 492 | bde8853d8517a600 | a7e299553a267cb0 | bde8853d8517a600 | a7e299553a267cb0 | 一致 | 元の選択と違う |

isekai: カードで止まった保存（war:710:59:72:30）→ 再開後のカード war:710:59:72:30・出来事 一致・mismatch なし

| alpha | 先頭を選ぶ（pick） | 515（515 / 0 / 0） | 047314217c6badb4 | e896e293a38a0cf8 | 047314217c6badb4 | e896e293a38a0cf8 | 一致 | 違う |
| alpha | 先頭を選ぶ（pick） → 600 年に巻き戻して選び直し | 734 | 74ff7c6856f4351c | d5400f03958aa582 | 74ff7c6856f4351c | d5400f03958aa582 | 一致 | 元の選択と違う |
| alpha | 最後を選ぶ（pick） | 1155（1155 / 0 / 0） | 12b0974d75760748 | 7b3ba59057f0a2f0 | 12b0974d75760748 | 7b3ba59057f0a2f0 | 一致 | 違う |
| alpha | 最後を選ぶ（pick） → 600 年に巻き戻して選び直し | 669 | 34e6fedb6c87b92b | 846189bfd0051867 | 34e6fedb6c87b92b | 846189bfd0051867 | 一致 | 元の選択と違う |
| alpha | 交互（pick・multi・random） | 618（206 / 206 / 206） | 42213f4d501d7fe2 | 3f73b5f3fcf8426b | 42213f4d501d7fe2 | 3f73b5f3fcf8426b | 一致 | 違う |
| alpha | 交互（pick・multi・random） → 600 年に巻き戻して選び直し | 683 | e7f7dedd1bdecfed | bd0c9d4f311dbf8a | e7f7dedd1bdecfed | bd0c9d4f311dbf8a | 一致 | 元の選択と違う |

alpha: カードで止まった保存（war:710:65:10:405）→ 再開後のカード war:710:65:10:405・出来事 一致・mismatch なし


### 出現した選択肢と未出現の分岐

選択肢の key は「種類:共通因果」か none。共通因果は shortage・flow・conflict・choice・consequence。

- war: 出現 none・war:conflict・war:consequence・war:flow・war:shortage / 未出現 war:choice
- civilwar: 出現 civ:consequence・none / 未出現 civ:shortage・civ:flow・civ:conflict・civ:choice
- secession: 出現 none・sec:consequence / 未出現 sec:shortage・sec:flow・sec:conflict・sec:choice

### 問題の全行: 0 件

範囲: 2 世界・1200 年まで・3 通りの選び方。全 seed・全期間・全選択の組み合わせの一致を保証するものではない。
