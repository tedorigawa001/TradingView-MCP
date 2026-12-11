# Pineの経済指標予定を更新する

`prepare_pine_calendar_update` は非公開Pineの指定版を読み戻し、同じ国・重要度でTradingViewの経済指標を取得する。対象は次の形式で管理区間を1か所だけ持つソース。既存戦略へ導入する際は、その戦略が実際に参照する予定配列と期限をこの区間に接続してレビューする。取引抑止の動作やコンパイル結果は予定の照合とは別に確認する。

```pine
// MCP_CALENDAR_V1 GB,US high
int mcpCalendarUntilMs = 1798761600000
var array<int> mcpCalendarTimes = array.new_int()
if barstate.isfirst
    array.push(mcpCalendarTimes, 1797341400000) // US/example01
// END_MCP_CALENDAR_V1
```

時刻はUTCのUnixミリ秒。例のIDと時刻は説明用の架空値。対象国は重複のない2文字コード、最低重要度は `low`、`medium`、`high` のいずれかを指定する。予定は対象範囲の全指標を含み、コメントの「国/発表回ID」で照合する。同じ指標でも別の発表回には別IDが必要。区間の行形式は固定する。

1. `get_pine_source` で自身のPine ID、固定版番号、本文SHA-256を確認する。`prepare_pine_calendar_update` に `pine_id`、`version`、`source_sha256`、`new_script_name`、UTCオフセット付きの `from` と `to` を渡す。
2. 対象期間は開始を含み終了を除く最大92日。現在が期間内にあり、旧期限から新期限までに空白が生じない期間を指定する。新期限は `to`。期間前の履歴を保持する。現在時刻が旧期限に達していれば `expired: true` と表示する。
3. `changes` の追加・延期・前倒し・未確定、期限、対象名、更新後ソースとハッシュを確認する。日付だけの予定、未定・キャンセル等のフラグ、同一発表IDの重複、旧予定の消失、応答の切捨て、対象期間に予定がない場合は保留する。延期先が窓外の場合も旧予定の消失として扱い、自動削除しない。読める範囲は供給元の返した予定と状態に限られる。
4. 利用者が更新案を承認した後、同じ入力に `approved_proposal_sha256` と `confirm: true` を加えて `save_pine_calendar_update` を呼ぶ。固定版と指標予定を再取得し、更新後ソース・新規名・対象期間を含むハッシュを照合する。元版は保持し、新しい非公開スクリプトを作る。結果では保存、コンパイル、読戻しをそれぞれ確認する。保存後にコンパイルエラーとなる場合も新規版が残るため、応答が不明なときは保存状況を確認する。

対応形式以外のPineは停止する。初版の開発検証は合成ソースと模擬カレンダーで実施した。
