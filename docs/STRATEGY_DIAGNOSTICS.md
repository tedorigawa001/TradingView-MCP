# Pine共通診断仕様 MCP1

`get_strategy_diagnostics` は自作Pineの直近確定足を指定ペインから読む。GBPJPY Golden ScalpとTOP5で同じ単位・同じ判定コードを使えるようにする。既存の保存版に出力が追加されることはない。実機での互換性は未確認。

## 呼出し例

IDと入力名は例。対象は分足（1〜1440）、日足（1D）、週足（1W）。Replayは対象外。
`currency` は呼出し元の申告通貨で、換算や真偽の確認は行わない。

```json
{
  "layout": "Lab",
  "chart_index": 0,
  "study_id": "exampleStudy",
  "pine_id": "USER;abcdefgh",
  "pine_version": "1.0",
  "symbol": "FX_IDC:AUDUSD",
  "resolution": "1W",
  "currency": "USD",
  "mode_input_id": "in_4",
  "mode": "Validation"
}
```

最初の読取りでは `inputs_sha256` を返す。次回から `expected_inputs_sha256` にこの値を指定すると、入力が変わった時点で拒否する。指定しない場合でも読取り中は入力の一致が必須。設定のハッシュはPine本文のハッシュとは別に扱う。

## Pine出力例

次のコードは組込み用の例。売買と台帳の更新後、グローバルスコープで使用する。各変数を対象Pineの実際の値に対応付ける必要がある。すべて同じ台帳を参照し、同名プロットを併設しない。既存のプロット数に余裕がなければ、検証用の別版で不要な出力と置き換える。注文の計算頻度や売買ルールは変えない。

```pine
plot(barstate.isconfirmed ? time_close : na, "MCP1.close_ms", display=display.data_window)
plot(time_close, "MCP1.end_ms", display=display.data_window)
plot(runMode == "Realtime" ? 1 : runMode == "Validation" ? 0 : na, "MCP1.mode", display=display.data_window)
plot(realizedBalance, "MCP1.balance", display=display.data_window)
plot(signedUnits, "MCP1.position", display=display.data_window)
plot(math.max(0, math.ceil((waitUntilMs - time_close) / 60000.0)), "MCP1.cooldown_minutes", display=display.data_window)
plot(continuityId, "MCP1.continuity_id", display=display.data_window)
plot(entryTimeMs, "MCP1.entry_ms", display=display.data_window)
plot(fillPrice, "MCP1.entry_price", display=display.data_window)
plot(initialRiskPrice, "MCP1.initial_r", display=display.data_window)
plot(activeStop, "MCP1.stop_loss", display=display.data_window)
plot(activeTarget, "MCP1.take_profit", display=display.data_window)
plot(pendingSignedUnits, "MCP1.pending_units", display=display.data_window)
plot(pendingDueMs, "MCP1.pending_due_ms", display=display.data_window)
plot(waitUntilMs, "MCP1.cooldown_until_ms", display=display.data_window)
plot(entryAllowedCode, "MCP1.entry_allowed", display=display.data_window)
plot(reasonCode, "MCP1.reason", display=display.data_window)
plot(calendarValidCode, "MCP1.calendar_valid", display=display.data_window)
plot(calendarUntilMs, "MCP1.calendar_until_ms", display=display.data_window)
plot(ledgerConsistentCode, "MCP1.ledger_consistent", display=display.data_window)
```

- 時刻はUTCのUnixミリ秒。形成中は `close_ms` だけを必ず `na` とし、`end_ms` にはその足の予定終了時刻を出す。確定後は両方を一致させる。形成中の行を出力しないPineでは診断を保留する。
- 残高は確定損益反映後。数量は買いを正、売りを負、なしを0とする。1建玉まで。残り時間は分単位で切り上げる。建玉・未約定注文・待機期限の9項目は[復元用プロット](FORWARD_TEST_LEDGER.md#復元用のプロット)と同じ制約を使う。未保有時の建値など、該当しない項目は `na`。初期Rは約定時の価格幅を保持する。
- 3つのフラグは1が真、0が偽、`na` が不明。カレンダー期限は有効範囲の排他的な終端。発表日時や台帳照合結果の正しさはPine側で検証する。未実装のフラグに固定の1を入れない。
- エントリー判定は確定足の状態更新後に新しい建玉を作れるかを示す。注文を送信したかどうかとは区別する。拒否時はPine側が採用した主な理由を1件返す。

| コード | 返却名 | 意味 |
|---|---|---|
| 0 | eligible | 条件成立 |
| 1 | position_open | 保有中 |
| 2 | pending_order | 新規注文の約定待ち |
| 3 | cooldown | 待機中 |
| 4 | event_window | 経済指標前後の抑止 |
| 5 | calendar_unavailable | カレンダー不足・期限切れ |
| 6 | ledger_mismatch | 台帳不一致 |
| 7 | insufficient_margin | 証拠金不足 |
| 8 | below_minimum_size | 最低数量未満 |
| 9 | data_gap | 必要データ不足 |
| 10 | no_signal | シグナルなし |
| 11 | manual_hold | 手動保留 |

## 判定の読み方

- `reported_entry_allowed` と `reason` は確定足時点のPineの申告。MCPは実行可否を決めず、`execution_authorized` は常に `false`。ValidationをRealtimeの判断に使わない。
- `observed` は診断値を照合できた状態。正常な拒否も含む。`held` は未取得、期限切れ、フラグと理由の矛盾、足の非連続などで、`holds` に要因を列挙する。日足・週足で空白がある場合は、対象ペイン・銘柄・時間足の取引時間表を2回読み、直前の終了と次の開始が配信元のセッション境界に一致し、その間に取引時間がないことを確認する。時間表が不足する場合や取引時間中の空白は保留する。カレンダー期限は読取り完了時のローカル時計で比較する。
- 誤ったペイン・版・設定、Replay、取得中の変化、足境界不明、必須プロット欠落、数値や建玉状態の不正はツールエラー。過去の結果や別の戦略に切り替えない。
- 共通ロック中に直近2本を2回読み、対象と入力を最後に再確認する。形成中の終値や損益は採用しない。日足・週足は終了予定時刻を使い、夏時間を考慮して長さの上限を25時間・169時間とする。開始から終了までの間に変化して元に戻った事実を完全に検出する仕組みはない。
- 診断では台帳を書き換えず、Pineの保存、注文、通知、監視開始を行わない。日足・週足の対応は診断のみ。フォワード台帳への記録は引き続き固定長の分足に限定する。
