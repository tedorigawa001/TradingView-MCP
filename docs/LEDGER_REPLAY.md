# 決済条件の比較と取引数量の再計算

`simulate_exit_policies` は同じ新規約定に複数の決済条件を適用する。
`replay_strategy_ledger` は口座を一つに固定し、先の取引の確定損益が後続の取引に与える影響を再計算する。
両方とも保存した確定1分足をローカルで読み取る。チャート操作、発注、フォワード台帳の更新は行わない。

## 1. 固定数量で決済条件を比較する

[取引と1分足の登録例](TRADE_PATHS.md)の各取引に `"lots": 2` のように約定数量の刻み数を追加して登録する。
`lots` は正の整数。1刻みが1,000通貨なら2は2,000通貨を表す。元の決済後まで調べる場合はその期間の確定足も含める。
既存の登録IDは引き続き①②で利用できる。数量がない記録を固定数量で比較する場合は保留する。

`simulate_exit_policies` の入力例。CLIの `artifact_id` を `artifactId` に指定する。

```json
{
  "artifactId": "<artifact_id>",
  "account": {
    "currency": "JPY", "moneyDecimals": 0, "initialBalanceMinor": 20000,
    "lotUnits": 1000, "minimumLots": 1,
    "tickValuePerLotMinor": 1, "marginPerLotMinor": 1000
  },
  "costs": {"commissionMinorPerLotPerSide": 1},
  "policies": [
    {"id": "target", "takeProfitR": 0.6, "maxHoldingMinutes": 4},
    {"id": "protect", "takeProfitR": 0.6, "maxHoldingMinutes": 4,
     "partial": {"targetR": 0.3, "percent": 50},
     "protection": {"triggerR": 0.4, "stopR": 0.2},
     "trailing": {"triggerR": 0.5, "distanceR": 0.3}}
  ]
}
```

`results` の先頭は元の決済時刻・価格の `recorded`。続いて指定した1〜7方式を返す。
各方式は元の全エントリーを独立に評価する。保有時間の重複を許し、口座の余力による見送りは適用しない。
`netChangeFromRecordedMinor` と `maxDrawdownChangeMinor` は各方式から元の成績を引いた差で、どちらかが保留なら `null`。
時間制限が同じ足で利確と競合した場合は、価格への接触を優先する。

### 約定の前提

- **共通**　1Rは約定建値から当初の損切りまでの距離。全方式が初期損切りを使用する。R指定は小数6桁まで、正の水準は100R以下。買いと売りで順行方向を揃える。
- **利確と時間決済**　`takeProfitR` は省略可。`maxHoldingMinutes` は新規約定足を1本目とする1〜1,440本の上限。最終足の終値で残数量を決済する。指定された保有時間内は元の決済条件を引き継がない。
- **建値移動と利益保護**　`protection.triggerR` への到達を確認した次の足から `stopR` に変更する。0なら建値、正なら利益保護。費用控除後には建値決済でも損失になり得る。
- **トレーリング**　`trailing.triggerR` 到達以降の順行側の極値から `distanceR` 離した価格を次足の候補にする。既存の損切り、利益保護、トレーリングのうち利益を最も多く残す水準を採用する。利確・発動・トレーリング幅は距離をティック単位に切り上げ、確保する利益幅は切り捨てる。
- **部分利確**　`partial.targetR` で一度だけ `percent`（整数1〜99）を決済する。数量を刻み単位に切り捨て、決済数量または残数量が最低数量を下回れば部分決済を見送る。部分利確と最終利確が丸めで同じ水準になった場合は方式を保留する。
- **窓開けと順序**　始値が注文水準を越えていれば始値で決済する。始値で順序が確定せず同一足内で損切りと利確の両方に触れたら、部分利確を含めて方式を保留する。必要な1分足の欠損時も同様。保留した方式には途中までの成績を出さない。

## 2. 同じ口座で後続数量を再計算する

`replay_strategy_ledger` には、1回につき一つの `policy` を指定する。`fixed` と `resize` は省略時に記録済み決済を使う。

```json
{
  "artifactId": "<artifact_id>",
  "mode": "resize",
  "account": {
    "currency": "JPY", "moneyDecimals": 0, "initialBalanceMinor": 20000,
    "lotUnits": 1000, "minimumLots": 1,
    "tickValuePerLotMinor": 1, "marginPerLotMinor": 1000
  },
  "policy": {"id": "target", "takeProfitR": 0.6, "maxHoldingMinutes": 4},
  "sizing": {
    "riskBps": 100, "maximumLots": 5, "marginPolicy": "reduce_to_affordable",
    "recent": {"lookback": 4, "scaleBps": 5000}
  }
}
```

| `mode` | 機会と数量 | 証拠不足・重複時の扱い |
|---|---|---|
| `fixed` | 記録済みの機会と数量を固定。`sizing` は指定しない | 数量不明、必要証拠金不足、建玉の重複で保留 |
| `resize` | 記録済みの機会を固定。`sizing` で残高から数量を再計算。開始時の直近損益履歴は空 | 新規機会が前の建玉に重なれば保留。最低数量・証拠金により見送り可 |
| `full` | 保存した全シグナルを1建玉制で時系列処理。`sizing`、`policy`、`cooldownMinutes`、下記の記録が必要 | 保有中と待機中の機会を見送り、解放後は追加機会も評価。開始状態や全件性の根拠がなければ保留 |

`riskBps` は残高に対する1〜10,000bp。1刻みの想定損失は初期損切り幅のティック数×1刻みのティック価値に、新規時の片道費用2回分を足す。
許容損失をこの額で割って切り捨て、任意の `maximumLots` を適用する。
`recent` があれば指定数（1〜100）の決済済み取引が揃い、合計純損益が負のときだけ、切捨て前の許容損失を `scaleBps` / 10,000 倍する。見送りは履歴に加えない。
証拠金不足なら `skip` は見送り、`reduce_to_affordable` は最低数量以上で保有可能な数量まで下げる。
証拠金・ティック価値は固定の口座通貨換算値。新規時のみ余力を検査し、保有中の強制清算や為替換算の変動は扱わない。

### 全シグナル再現の根拠

登録するJSONの最上位に、以下のような `signalEvidence` を追加する。
例は登録例の1取引と、保有中に見送った1機会を合わせたもの。`sourceSha256` は元のシグナル記録のハッシュに置き換える。

```json
{
  "sourceSha256": "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  "fromTime": 1800000000, "toTime": 1800000240,
  "complete": true, "signalCount": 2,
  "initial": {"flat": true, "pendingOrders": 0, "cooldownUntil": 1800000000,
              "priorTradeCount": 0, "recentNetMinor": []},
  "additionalSignals": [
    {"id": "other-1", "direction": "long", "entryTime": 1800000060,
     "entryTicks": 1005, "initialStopTicks": 905}
  ]
}
```

- 対象期間は開始以上、終了未満のUTC秒。確定済み期間の外側には延長できない。初期状態は建玉なし・未約定注文なしに限定する。直近損益は同じ通貨・金額単位で古い順に指定する。必要な履歴が不足している場合は保留する。
- `signalCount` は元の取引と追加機会の合計。IDと時刻を一意にし、追加機会の価格も対応足の始値と照合する。全機会の記録と出所は取込者の申告。シグナルの発生自体を戦略コードから再計算する機能は含まない。
- 最終決済の次足から `cooldownMinutes`（0〜10,080）分間、新規取引を抑止する。解除時刻ちょうどの機会は評価する。占有中の行にはその分の始値までに確定した残高だけを表示する。

## 3. 費用と集計

- 口座金額・手数料・ティック価値はすべて最小通貨単位の整数。`costs` 省略時は追加費用ゼロ。`commissionMinorPerLotPerSide` は1刻み片道分。部分決済ごとに対応数量分の新規費用と決済費用を一度だけ配賦する。
- [コストストレステスト](STRATEGY_COST_STRESS.md)と同じ `sessions`、`eventRules`、`events` を必要に応じて `costs` 内に指定できる。時刻は足の開始時刻で近似し、イベントの `releaseMs` はUTCミリ秒。半スプレッドの加算は `mid` のみ。遅延と追加のギャップ費用はこの2ツールでは指定しない。
- `fills` は各決済の足、基準価格（ティック数）、理由、数量、費用、純損益、残数量を示す。最大DDは初期残高を含む確定残高から計算し、同じ分の決済損益を合算してから残高に反映する。含み損によるDDは含まない。
- `status: "held"` では `reason` と対象が分かる場合の `tradeId` を返し、`metrics` は `null`。金額・数量が安全な整数範囲を超えた場合や入力矛盾はエラーにする。
- 1回の比較は全方式で延べ200万回の足参照まで。明細は `offset`、`limit`（既定10、上限50）で取得する。集計は全件分。`runSha256` はページ設定を除く入力と方式の版を固定する。ページをまたいで同じ値か照合する。
