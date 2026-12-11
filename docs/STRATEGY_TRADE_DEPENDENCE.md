# 特定取引への依存度分析

`analyze_strategy_trade_dependence` は「候補方式が基準方式を上回った金額のうち、少数の取引機会がどれだけを占めたか」を計算する。基準の損失70円が候補で10円に縮小した機会の改善寄与は60円。基準の損失50円を見送った機会の改善寄与は50円になる。

## 入力

| 引数 | 内容 |
| --- | --- |
| `baseline`、`candidate` | 各方式の対象期間の決済済み台帳。各0〜500取引。`scope`、保存元の `sourceSha256`（`sha256:`＋小文字64桁）、`complete: true`、元資料で確認した `closedTradeCount`、`trades` が必要 |
| 各台帳の `scope` | `symbol`、`currency`、`moneyDecimals`、`initialBalanceMinor`、`fromMs`、`toMs`。両方式で同一。約定・決済とも開始時刻以上、終了時刻未満 |
| 各取引 | `{id, entryMs, exitMs, netProfitMinor}`。純損益は費用控除後の符号付き整数。円なら `moneyDecimals=0`、セントなら2。分割決済を含む取引は同じ基準で集約し、全取引が閉じた時刻を使用する |
| `links` | 各機会の `{id, signalMs, baselineId, candidateId, relationship, events}`。各側の取引IDをちょうど1回使う。片側で見送った場合はそのIDを null とする |
| `exclude` | 任意。`{datesUtc, events, opportunityIds}` の3配列。日付は `YYYY-MM-DD`。いずれかに該当した機会を両台帳から一度だけ除外する |
| `periodScenario` | 元の全取引と年・半年ごとに比較する除外条件。既定は `improvement_3`。個別指定を比較するには `custom` を選ぶ |

時刻はUTCのUnixミリ秒。両台帳はそれぞれの固定版・入力・記録元を確定したうえで用意する。返却する `analysisSha256` は正規化済み引数のハッシュで、`sourceSha256` は呼出し側が提供する元資料への参照。

取引機会の対応は、元のシグナルや検証記録を根拠に指定する。`paired` は両方式の対応取引、`replacement` は同じ機会から生じた代替取引、`baseline_only` と `candidate_only` は片側のみの約定を示す。別時刻の代替取引も両側を1組として除外できる。`signalMs` はその共通の機会が発生した時刻である。`events` は確定した経済指標タグを渡し、該当しなければ空配列を渡す。

## 結果

両台帳の決済件数が0の場合は空の対応表を渡せる。個別除外のうち対象が0件だったUTC日・指標タグは `unmatchedExclusions` に返す。

- `results` の `all` が全取引の成績。`improvement_1/3/5` は「候補の純損益 − 基準の純損益」が正で大きい順、`profit_1/3/5` は候補の純利益が大きい順に取り除く。片側見送りの寄与計算ではその側の純損益を0とする。同額ならシグナル時刻、次に機会IDで順序を固定する。正の対象が指定数に満たない場合、`excludedIds` が実際の除外件数を示す。
- 各条件で両方式の純損益・初期資産に対する収益率・最大DD額・取引数を返す。`improvementMinor` は除外後に残った改善額、`removedImprovementMinor` は除外した機会の改善額。元の改善額が正なら `shareOfOriginalImprovementPct` でその割合も返す。100%を超えると、残りの取引では候補が基準を下回る。
- `topImprovement` と `topCandidateProfit` に各機会の両側の損益と指標タグ、`replacements` に代替取引の両IDと改善額を返す。`byRelationship` で対応・代替・片側だけの約定の寄与を確認できる。
- 日付による除外にはシグナルのUTC日を使う。年別・半年別の実現損益には各側の**決済日**を使う。年や半期をまたぐ代替取引はそれぞれが決済された期間に計上する。除外前に決済があった全期間を表示し、全件除外された期間の取引数と純損益は0とする。
- 最大DDは各集計期間の開始残高を最初のピークに含め、同じ決済時刻の純損益をまとめて計算した実現残高の最大下落額。除外後も残った取引の実約定数量と純損益を使う。残高変化による数量再計算や新たな代替エントリーを含む評価には、戦略を再実行した台帳が必要となる。
