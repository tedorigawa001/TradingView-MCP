# エンジン・投票・相場環境別の収益貢献

`analyze_strategy_contribution` は、保存した1銘柄・1戦略実行の確定取引と見送りを集計する読取り専用ツール。金額はすべて口座通貨の最小単位、日時はUTCのUnixミリ秒で指定する。

## 入力例

合成例では、ORBとSARが支持し、実際の発注を担当したORBの取引で80円を得た。もう1件は見送り、同じ機会にエントリーした比較台帳では30円の損失が出た。

```json
{
  "sample": {
    "scope": {"symbol":"GBPJPY","currency":"JPY","moneyDecimals":0,"fromMs":1000,"toMs":2000},
    "sourceSha256":"sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "complete":true, "opportunityCount":2, "closedTradeCount":1,
    "opportunities":[
      {"id":"signal-1","signalMs":1100,"labelsAsOfMs":1100,"direction":"long","engine":"ORB","votes":["SAR","ORB"],"regime":"trend",
       "outcome":{"status":"closed","tradeId":"trade-1","entryMs":1110,"exitMs":1250,"netProfitMinor":80,"mfeMinor":120,"maeMinor":10}},
      {"id":"signal-2","signalMs":1500,"labelsAsOfMs":1490,"direction":"short","engine":null,"votes":["SAR"],"regime":"range",
       "outcome":{"status":"skipped"}}
    ]
  },
  "skippedComparison":{
    "scope":{"symbol":"GBPJPY","currency":"JPY","moneyDecimals":0,"fromMs":1000,"toMs":2000},
    "sourceSha256":"sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    "trades":[{"opportunityId":"signal-2","signalMs":1500,"direction":"short","tradeId":"comparison-2","entryMs":1510,"exitMs":1610,"netProfitMinor":-30}]
  }
}
```

この例の確定純損益は80円、MFEは120円、MAEは10円、利益回収率は約66.7%。見送りによる損失回避30円は比較結果として別欄に出る。

## 元台帳の準備

- 同じ実行から、開始を含み終了を除く期間内の取引機会を1機会1行で渡す。最大500件。見送りは判断時に記録したものを使う。建玉や期間をまたぐ取引がある場合は、決済まで含む期間または該当取引を含まない完全な標本を用意する。`complete` と宣言件数で入力の整合を確認する。
- 部分決済は元台帳で1取引にまとめ、手数料等を引いた純損益を使う。MFE・MAEは、同じ建玉・数量の保有中に達した最大順行益と最大逆行損を、ともに非負の金額で指定する。売買方向に応じた符号変換と通貨換算は入力側で行う。未観測は個別に `null`、観測して値動きがなければ `0`。
- エンジン、エントリー方向を支持した票、相場環境は判断時点に利用できた分類を使い、その時刻を `labelsAsOfMs` に指定する。ツールは渡された分類の時刻を検査する。元台帳のSHA-256は呼出し側が指定し、返却する `runSha256` は配列の順序を含む入力と計算方式から生成する。

## 集計の読み方

| 出力 | 帰属と計算 |
| --- | --- |
| `byEngine` | 発注担当エンジンが明示されていればそこに全額を帰属。担当不明で単独票ならそのエンジン、複数票なら `shared`、票も特定できない場合は `unknown` に1度だけ計上する。 |
| `byVotes` | 支持票の集合を順序に依存せず分類する。空配列は支持票ゼロ、`null` は票の記録不足。 |
| `byRegime` | 判断時点の相場環境ごとに分類する。`null` は環境の記録不足。 |
| `excursions` | MFE・MAEの平均にはそれぞれの観測件数を併記する。利益回収率はMFEを観測した取引の純損益合計 ÷ 同じ取引のMFE合計 × 100。観測済みMFEが0の取引の損益も分子に含み、分母が0なら `null`。損失なら負の値を取り得る。 |
| `skips` | 比較台帳と機会ID・判断時刻・方向が一致した見送りについて、損失回避額、逸失利益、その差を返す。未対応件数を併記し、対応0件なら金額は `null`。 |

各分類はそれぞれ単独で全体の件数・純損益と一致する。3分類は同じ機会を別々の観点から集計する。1分類64グループを超えた場合、重複した機会・取引・票、矛盾する比較行、後から付けた分類時刻、金額の安全整数範囲超過がある場合は集計を止める。

見送り効果は比較台帳に記録された約定と数量で評価する。見送り解除後の資金推移・後続取引の変化や、個々のエンジンを無効にした場合の成績は別の再現実行が必要になる。
