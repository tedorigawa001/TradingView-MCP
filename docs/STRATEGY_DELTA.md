# 取引別の純損益差を調べる

`explain_strategy_delta` はローカルの台帳を読み、候補の純損益から基準の純損益を引いた差を取引機会ごとに返す。チャート操作や発注は行わない。各方式で共通のシグナルに、約定する前に同じ ID を付ける。約定順に連番を振り直すと、見送り後の対応が崩れる。

## 確定した台帳を比較する場合

`booked` では各方式を次の形式で保存する。時刻は UTC の Unix ミリ秒で、期間は開始を含み終了を含まない。金額は円やドルに 10 の `moneyDecimals` 乗を掛けた安全な整数で指定する。次の例では 1 単位が 1 円になる。

```json
{
  "schemaVersion": "strategy-outcomes-v1",
  "scope": {
    "symbol": "EXAMPLE:FX", "currency": "JPY", "moneyDecimals": 0,
    "lotUnits": 1000, "initialBalanceMinor": 500000,
    "fromMs": 1767225600000, "toMs": 1767312000000
  },
  "sourceSha256": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "complete": true, "closedTradeCount": 1, "netProfitMinor": 85,
  "trades": [
    {
      "id": "signal-1", "signalMs": 1767225600000,
      "fill": {
        "direction": "long", "entryMs": 1767225660000, "exitMs": 1767229200000,
        "units": 2000, "grossMinor": 100, "costMinor": 15, "netProfitMinor": 85
      }
    },
    {"id": "signal-2", "signalMs": 1767232800000, "fill": null}
  ]
}
```

- 1方式につき取引機会は1〜500件。見送りも `fill: null` で残す。方向は `long` または `short`。1取引の部分決済は数量、損益、費用を集約し、最後の決済時刻を指定する。未決済は含めない。
- 数量は正のロット単位の整数倍とし、総損益から非負の費用を引いた値を純損益とする。二重に費用を引かない。ID重複、期間外、件数・金額の不整合、両側の `scope` の違いは拒否する。
- `sourceSha256` は元の計算記録のハッシュに置き換える。元データや申告した完全性の正しさは呼出側が検証する。登録時に生成する `artifact_id` で正規化後の台帳の内容を照合する。

```sh
bdo npm run import:backtest-ledger -- --strategy-outcomes --input baseline.json --confirm-local-import
bdo npm run import:backtest-ledger -- --strategy-outcomes --input candidate.json --confirm-local-import
```

両方の `artifact_id` を次の引数に指定する。

```json
{"mode":"booked","baselineId":"sha256:<基準の64桁>","candidateId":"sha256:<候補の64桁>","limit":50,"offset":0}
```

## 後続数量を再計算する場合

`mode` を `replay` にして、`baseline` と `candidate` に [replay_strategy_ledger](LEDGER_REPLAY.md) の引数を指定する。両方の `artifactId` と `account` は共通にする。各方式に `offset` と `limit` は含めない。完全なシグナルを使う場合は両側とも `full` が必要。各方式の最初の再現と除外後の再現で合計200万回の足参照上限を共有する。追加シグナルを含めて500機会まで。

```json
{
  "mode": "replay",
  "baseline": {
    "mode": "fixed", "artifactId": "sha256:<価格台帳の64桁>",
    "account": {"currency":"JPY","moneyDecimals":0,"initialBalanceMinor":500000,"lotUnits":1000,"minimumLots":1,"tickValuePerLotMinor":1,"marginPerLotMinor":10000}
  },
  "candidate": {
    "mode": "resize", "artifactId": "sha256:<価格台帳の64桁>",
    "account": {"currency":"JPY","moneyDecimals":0,"initialBalanceMinor":500000,"lotUnits":1000,"minimumLots":1,"tickValuePerLotMinor":1,"marginPerLotMinor":10000},
    "sizing": {"riskBps":20,"maximumLots":2,"marginPolicy":"skip"}
  }
}
```

`fixed` は元の数量を維持し、`resize` は記録済みの機会で数量を再計算する。`full` では保有と待機も再現し、除外前に見送った機会が約定することもある。除外後を含め、どちらかの再現が保留なら、全体を `held` として採点を止める。不正な引数や上限超過はエラーになる。

## 結果の読み方

- `rows` はシグナル時刻とIDの順で並ぶ。`limit` は既定20、最大50。次のページは `nextOffset` を使い、`runSha256` の一致を確認する。集計値は毎ページ全件分を返す。
- `paired` はID、シグナル時刻、方向、エントリー時刻が一致した取引である。両側に機会があり片方だけ見送った場合は `added` または `removed`、両方の見送りは `skipped`。IDが片方しかない場合や時刻・方向の矛盾は `unresolved` に分け、対象IDと理由を返し、上位除外を保留する。残差ゼロだけで対応成立とは判定しない。
- `outcomeMinor` は損失部分の縮小と拡大、利益部分の増加と減少を符号付きで示す。−100から＋25なら回避損失＋100、利益増＋25。追加・消失取引は純損益への寄与を別枠にする。
- `driverMinor` は共通数量での費用控除前損益差、数量差の寄与、費用削減額、追加・消失の総損益寄与を示す。共通数量は少ない方とし、各側の総損益を比例配分して最小金額単位の半分を絶対値の大きい側へ丸める。端数を含む残りの総損益差が数量寄与になる。共通数量の差には価格・決済タイミング・分割決済の影響が含まれる。
- 2つの内訳はそれぞれ独立に `improvementMinor` と突合する。両者を足すと二重計上になる。`quantityChange` は通貨数等の実数量差であり、金額とは別に扱う。
- [取引依存度分析](STRATEGY_TRADE_DEPENDENCE.md) と同じく、正の改善額の上位1・3・5件を両側から同時に除く。同額はシグナル時刻、次にID順。該当数未満なら正の全件を除く。`bookedImprovementMinor` は単純除外で、`replay` の金額は初期状態から再計算した結果。`booked` モードでは後者は `null` になる。
