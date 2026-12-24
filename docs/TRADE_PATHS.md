# 取引の価格推移と利確・損切りの先着判定

`analyze_trade_paths` は指定水準に一度でも到達したかを調べる。
`analyze_barrier_order` は二つの水準のどちらに先に触れたかを調べる。
たとえば損切り水準に触れ、次の足で利確水準に届いた場合、前者は利確水準への到達を数え、後者は損切り先着を返す。

どちらも登録済みの確定1分足を使う読取り専用の分析。チャート操作、発注、損益の再計算、研究期間の自動記録は行わない。単一の価格系列上の接触から実際の約定や費用控除後の利益は確定できない。

決済条件の変更や取引数量の再計算には [決済比較と台帳再現](LEDGER_REPLAY.md) を使う。固定数量で比較する場合は、取込前に各取引の `lots` を記録する。

## 登録

取引とOHLCを同じ銘柄、配信元、価格基準で揃え、次の形式のUTF-8 JSONにまとめる。
従来の損益率台帳や終値系列だけでは足内の接触順を検証できないため、取込時に `--trade-paths` を付ける。

```sh
bdo npm run import:backtest-ledger -- --trade-paths --input example.json --confirm-local-import
```

以下は合成例。実際には元資料のSHA-256を `sourceSha256` に記録する。

```json
{
  "schemaVersion": "trade-paths-v1",
  "symbol": "TEST:FX",
  "sourceId": "example",
  "sourceSha256": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "priceBasis": "mid",
  "intervalSeconds": 60,
  "tickSize": 0.01,
  "confirmedThrough": 1800000240,
  "trades": [
    {
      "id": "trade-1", "direction": "long",
      "entryTime": 1800000000, "exitTime": 1800000060, "exitAtClose": true,
      "entryTicks": 1000, "initialStopTicks": 900, "exitTicks": 1040
    }
  ],
  "bars": [
    [1800000000, 1000, 1010, 995, 1005],
    [1800000060, 1005, 1040, 1000, 1040],
    [1800000120, 1040, 1045, 1015, 1030],
    [1800000180, 1030, 1070, 1025, 1060]
  ]
}
```

- 各足は `[開始時刻, 始値, 高値, 安値, 終値]`。時刻はUTCのUnix秒で60の倍数。昇順、重複なし。`confirmedThrough` は確定済み期間の終了境界（含まない）。欠損足は補間せずに省く。休場をまたぐ空白も欠損扱いになる。
- 価格はすべて正の整数ティック。`tickSize` は1ティックの価格幅。`priceBasis` は `bid`、`ask`、`mid`、`last` のいずれか。1R は建値と初期損切りの距離。建値からの差をその距離で割り、`short` では符号を反転する。初期損切りは `long` なら建値未満、`short` なら建値超。R水準は丸めず、等号を含めて判定する。
- 1件は一意のIDを持つ単一の売買。時刻は約定を含む足の開始時刻。新規は始値約定に限定する。決済が終値約定なら `exitAtClose: true`、足の途中なら `false` とする。対応足があれば建値と始値、決済値と終値または足の値幅を照合する。異なる価格基準や分割約定の平均価格を混ぜない。
- 上限は入力・正規化後とも32 MiB、5,000取引、60万本。取引の周囲の必要な足だけに絞れる。1回の分析で延べ200万本を超える探索はエラーにする。
- 保存先は既存の取引台帳ディレクトリ下の `trade-paths/`。CLIの返す `artifact_id` は正規化した一式のSHA-256。読取り時に保存内容と照合する。配信元、元資料ハッシュ、確定状態は取込者の申告であり、出所の真正性は別途確認する。

## 呼出し

次の `artifactId` を登録結果で置き換える。上の合成例で `analyze_trade_paths` の到達数は1件、到達足は決済の2本後になる。

```json
{
  "artifactId": "<artifact_id>",
  "anchor": "exit",
  "forwardMinutes": 2,
  "targetR": [0.6]
}
```

同じ例で `analyze_barrier_order` は決済の1本後に `sl_first` を返す。利益保護を想定して `stopR` を正にもできる。

```json
{
  "artifactId": "<artifact_id>",
  "anchor": "exit",
  "forwardMinutes": 2,
  "takeProfitR": 0.6,
  "stopR": 0.2
}
```

| 起点 `anchor` | 観測の範囲 |
|---|---|
| `entry` | 新規約定足の始値から実際の決済まで。`forwardMinutes` は省略する |
| `exit` | 決済足を除き、次の足から `forwardMinutes` 本（1〜1,440） |
| `first_reach` | 保有中に正の `anchorR` に初めて届いた足の次から `forwardMinutes` 本。決済後も追跡する。到達前の欠損があれば最初の到達時刻を確定しない |

`delayMinutes` は観測開始を遅らせる整数分（既定0、最大1,439）。終了境界は延ばさない。注文の有効開始は `activeFrom`。足内の厳密な秒順は分からない。
`offset`（既定0）と `limit`（既定25、最大100）は明細だけに適用する。同じ引数で `nextOffset` を次の `offset` に使う。集計は毎回全件分なのでページ間で加算しない。

## 結果の読み方

- **価格推移**　`targetR` は重複しない正の水準を1〜12件。各水準の `hits`、`denominator`、`rate` は全窓を観測できた取引だけで算出する。分母0の率は `null`。明細の `firstTimes` と `firstMinutes` は指定順に初回到達足の開始時刻と起点足からの分数を返す。未到達は要素が `null`、観測不足は配列自体が `null`。
- **値幅**　`mfeR` と `maeR` は建値からの順行幅と逆行幅をそれぞれ非負のRで示す。`captureRatio` は全保有期間を観測できてMFEが正の場合の決済R÷MFE。`maxPullbackR` は終値のピークから後続終値までの最大下落幅、`pullbackRPerMinute` はその区間の毎分平均。`recoveryMinutes` は最初の赤字終値から建値以上の終値までの分数。赤字なし・回復未確認なら `null`。
- **先着**　`takeProfitR` は正、`stopR` はそれ未満。全水準は−100〜100R。始値が水準に達していれば始値を優先し、`openThroughR` に記録する。始値が水準間で同じ足の高安が両方に届けば `ambiguous`。他は `tp_first`、`sl_first`、`neither`（未到達）、`insufficient`（証拠不足）。`tpFirstBounds` の最小件数は利確先着確定数、最大件数はそれに順序不明数を加えた値。先着確定後に欠損しても先着は有効で、分母からは `insufficient` だけを除く。
- **観測状況**　`coverageCounts` は `complete`、`gap`（途中欠損）、`short_tail`（末尾不足）、`missing_anchor`（起点足なし）、`partial_exit`（足内決済）、`not_active`（有効化前に終了）、`not_reached`（起点の水準に未到達）を集計する。足内決済の保有中の値幅は、最終足の始値と決済値までを下限、その足の高安までを上限として `excursionBounds` に示す。決済後の高安で保有中の先着を断定しない。
