# 保存済み約定の取引コストストレステスト

`stress_test_execution_costs` は、同じ取引機会と希望数量に最大12通りのコスト条件を適用する。先頭の条件が比較基準になる。時刻はUnixミリ秒、金額は口座通貨の最小単位、価格と値幅は呼出し側が定めた整数ポイントで指定する。

## 計算例

合成の買いシグナルで2,500通貨を希望し、1,000通貨単位で2ロットを建てる。基準の仲値が100から110に動き、1ポイント・1ロットの価値が1円なら、コスト控除前の損益は20円になる。

```json
{
  "sample": {
    "sourceKind":"synthetic","sourceSha256":"sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "symbol":"GBPJPY","currency":"JPY","moneyDecimals":0,"pricePoint":"0.001 JPY","lotUnits":1000,"minimumUnits":1000,"initialBalanceMinor":1000,
    "events":[{"id":"release","type":"CPI","releaseMs":1735732800000}],
    "trades":[{
      "id":"T1","direction":"long","requestedUnits":2500,"pointValuePerLotMinor":1,
      "entry":{"decisionMs":1735732799000,"referenceMidPoints":100,"gapStressEligible":false,"delayedMids":[{"delayMs":1000,"midPoints":103}]},
      "exit":{"decisionMs":1735732860000,"referenceMidPoints":110,"gapStressEligible":true,"delayedMids":[]},
      "observed":{"units":2000,"entryMs":1735732800000,"exitMs":1735732860000,"entryPoints":101,"exitPoints":109,"totalCommissionMinor":2}
    }]
  },
  "scenarios":[
    {"id":"base","sessions":[{"fromMinuteUtc":0,"toMinuteUtc":1440,"halfSpreadPoints":0,"slippagePoints":0}],
     "entryDelayMs":0,"exitDelayMs":0,"eventRules":[],"extraGapPointsPerEligibleSide":0,"commissionMinorPerLotPerSide":0},
    {"id":"stress","sessions":[{"fromMinuteUtc":0,"toMinuteUtc":720,"halfSpreadPoints":1,"slippagePoints":0},{"fromMinuteUtc":720,"toMinuteUtc":1440,"halfSpreadPoints":3,"slippagePoints":1}],
     "entryDelayMs":1000,"exitDelayMs":0,"eventRules":[{"type":"CPI","beforeMs":1000,"decayMs":120000,"extraHalfSpreadPoints":4,"extraSlippagePoints":2}],
     "extraGapPointsPerEligibleSide":2,"commissionMinorPerLotPerSide":1}
  ]
}
```

この例の保存済み約定では、2ロット × (109 − 101) − 手数料2円で純損益は14円。モデル基準は20円。ストレス条件では、遅延6円、時間帯のスプレッド12円と滑り4円、指標による上乗せが各12円と6円、追加ギャップ4円、手数料4円で合計48円。純損益は−28円となり、損益ゼロには往復1ロット当たり14円のコスト削減が必要となる。

## 入力と判定

- `sourceKind` は実履歴なら `historical`、合成資料なら `synthetic`。保存元のSHA-256を `sourceSha256` に指定する。`sampleSha256` はツールが正規化した標本から計算する。再検証では `expectedSampleSha256` で標本を固定できる。`runSha256` はシナリオの値と順序も含む。
- 1銘柄につき1〜500取引を渡す。`pointValuePerLotMinor` は当該取引で固定した1ポイント・1ロット当たりの口座通貨価値。半スプレッドや換算額を整数で表せるポイント幅と金額単位を選ぶ。換算が時間とともに大きく変わる取引には、この固定換算の前提が影響する。
- `observed` は同数量で建てて閉じた実行価格と時刻、実際の往復手数料を表す。部分約定は約定済みの往復数量を指定する。資料不足なら null とする。`suppliedFills.coverage` は資料がある**取引の件数**に基づく。モデル側は希望数量を丸めるため、件数が全て揃っていても実際の数量と異なることがある。合成標本の場合は約定欄も合成値として読む。
- 非ゼロの遅延を指定した側には、判断時刻＋指定遅延における正確な仲値を `delayedMids` に渡す。対応時点の欠落やモデル上の決済が新規約定より前になる場合は集計を停止する。遅延で有利に動いた場合、遅延コストは負になる。
- `sessions` はUTC日内の分で 0 から 1440 までを隙間・重複なく昇順に指定する。始点を含み終点を除く。日付をまたぐ区間はUTC深夜で分割する。適用時刻は新規・決済それぞれの遅延後の時刻。
- 指標の `beforeMs` 前から発表まで、半スプレッドと滑りの上乗せは指定のピーク値になる。発表後は `decayMs` をかけて直線的にゼロまで減衰し、端数をポイント単位で切り上げる。同時に複数指標が該当する場合は、半スプレッド・滑りごとに最大の上乗せを1回適用する。各ルールの `type` は `sample.events` にある種類と大文字・小文字まで一致する必要がある。例えば標本に `CPI` だけがあるとき、`cpi` を指定すると `event rule type absent from sample (case-sensitive)` で全体が停止する。対象の指標がないシナリオは `eventRules: []` とする。
- モデルは仲値を起点に、各側の半スプレッド、滑り、片側手数料を1回ずつ適用する。`gapStressEligible` が真の側に指定する追加ギャップは、遅延後の仲値に既に含まれる値動きに**さらに加える**仮定。既存の値動きだけを評価する場合は0を指定する。
- 希望数量を `lotUnits` 刻みで切り捨て、結果が `minimumUnits` 未満なら見送る。最小数量はロット単位の整数倍。希望数量固定のため、コスト変化による複利・再エントリーの変化を検証する場合は、対応する取引台帳を用意する。

## 出力

最低注文数量は注文時の希望数量に適用する。例えば最低2,000通貨・取引単位1,000通貨のとき、2,500通貨の希望注文に対する1,000通貨の部分約定は実績集計に含む。モデルは同じ希望数量から2,000通貨で計算する。

`suppliedFills` は提供された約定に基づく集計。スプレッド・滑り・ギャップは約定価格に含まれ、手数料だけを別途引く。取得件数が0なら成績は null。`modeled` は各仮定での損益とコスト内訳、基準との差、最低数量による見送り、数量の切捨て件数を返す。最大DDは決済時刻ごとに同時刻の確定損益を合算し、初期資産を含む最高残高から計算する。

`extraCostToBreakEvenMinorPerLot` はモデル純損益を往復成立ロット総数で割った値。正ならさらに負担できるコスト、負なら黒字化の境界までに削減すべき金額を示す。取引が成立しなければ null。同じ取引と数量に一律追加コストを課す場合の分岐点として使う。
