# 保存済み台帳でウォークフォワード検証を行う

`run_strategy_walk_forward` に `local` だけを渡す。TradingView への接続、チャート変更、発注は行わない。従来のチャート用引数や `confirm` とは併用できない。

## 1. 計画を固定する

[取引別比較](STRATEGY_DELTA.md) と同じ `strategy-outcomes-v1` 台帳を登録し、次の例のハッシュを各台帳の ID に置き換える。2〜8方式、学習分を含む最大500機会を扱う。全方式で対象範囲・金額単位・機会 ID・シグナル時刻をそろえ、見送りも記録する。約定がある方式どうしでは同一のエントリー時刻・方向が必要。期間の完全性は元データでも確認する。

```json
{
  "local": {
    "action": "plan",
    "plan": {
      "candidates": [
        {"id": "A", "artifactId": "sha256:<Aの64桁のハッシュ>"},
        {"id": "B", "artifactId": "sha256:<Bの64桁のハッシュ>", "slippageIds": []}
      ],
      "baselineId": "A",
      "firstTestMs": 1467331200000,
      "trainMonths": 24,
      "testMonths": 6,
      "foldCount": 20,
      "mode": "rolling",
      "embargoMinutes": 0,
      "boundary": "flat",
      "minimumTrainTrades": 30,
      "minimumTestTrades": 10,
      "selectionMetric": "netProfit",
      "tiePriority": ["A", "B"],
      "costs": [{"id": "base", "extraCostPerLotMinor": 0, "slippagePerLotMinor": 0}]
    }
  }
}
```

初回の評価開始は UTC 月初（例では2016年7月1日）。各期間は開始を含み終了を含まない。評価は連続する2〜24期。学習開始は `rolling` なら評価期とともに移動し、`anchored` なら初回のまま。学習終了は各評価開始から `embargoMinutes` 分を引いた時刻。台帳の対象範囲が不足する場合や、いずれかの方式でシグナルから決済までが境界をまたぐ場合は保留する。境界ちょうどの決済も前の期間に含められない。

## 2. 費用条件ごとに評価する

`status: "planned"` の応答で `windows` を確認する。次に同じツールに、返却された `plan` と `planSha256` を使って以下の引数を渡す（JavaScript の例）。

```js
const args = { local: {
  action: "evaluate", plan: preview.plan, expectedPlanSha256: preview.planSha256,
  costIndex: 0, includeTrades: true, offset: 0
} };
```

- 1回に1費用条件を評価。最大48条件を計画に含め、次の条件は `nextCostIndex` で指定する。全約定に1ロット当たり `extraCostPerLotMinor` を追加し、候補ごとの `slippageIds` に限りさらに `slippagePerLotMinor` を引く。台帳に含まれる費用を再度設定しない。学習にも同じ追加費用を適用する。
- 学習だけで純損益（`netProfit`）、平均損益（`expectancy`）、または利益総額÷損失総額（`profitFactor`）を最大化し、同点なら最大DDの小さい方式を選ぶ。さらに同点なら全候補を一度ずつ含む `tiePriority` の先頭を優先する。優先順のない同点、PF選択で損失ゼロ、どれかの方式・期間の最低件数不足では全体が `held` となり、部分成績は返さない。
- `scenario.folds` には期別の学習成績・同点候補・採用方式・評価成績が入る。`scenario.fixed` は固定方式ごと、`scenario.selected` は期ごとに選び直す方式の通算。基準との差額は `vsBaselineMinor`。DDは初期残高から確定損益を累積したピークからの最大下落額で、期別は各期の開始から、通算は全評価期間を通して計算する。
- 明細は任意で最大50機会ずつ。`scenario.nextOffset` が null になるまで同じ `runSha256` で取得する。各明細の `fixed` は `scenario.fixed` と同順で見送りは null。計画のハッシュは設定と台帳 ID を、実行のハッシュはさらに費用条件の番号を固定する。

## 数量履歴

既定では各台帳の数量を使う。数量を再計算する場合は、以下の形の `sizing` を計画内に加える。各 ID は元の取引機会を指す。条件の判定にはその時点で分かる情報だけを使う。

```json
{"normalLots": 2, "reducedLots": 1, "lookback": 4,
 "cappedIds": [], "conditionalIds": [], "resetBeforeIds": []}
```

`cappedIds` は常に縮小し、`conditionalIds` は直近 `lookback` 件がそろい追加費用控除後の合計が負の場合だけ縮小する。`resetBeforeIds` は指定機会の直前に履歴を消す。ロット当たり純損益は整数で割り切れる必要がある。学習は候補別・期別に空の履歴から開始する。評価開始時のみ各費用条件の `initialRecentMinor`（古い順、最大 `lookback` 件、既定は空）を共通で与え、固定方式・選択方式それぞれが自分の履歴を次期へ持ち越す。

この検証は保存済みの約定結果と線形の費用・数量変更が対象。未約定注文の持越し、価格からの再約定、証拠金制約やチャート版の仮説検定は扱わない。
