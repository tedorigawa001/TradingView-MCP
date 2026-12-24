# 取引開始時点の相場特徴量

`analyze_trade_features` は [取引と1分足の登録](TRADE_PATHS.md) で発行した不変の `artifactId` を使う。
MCPにファイル名やコードを渡す必要はない。チャート、口座、外部カレンダーにはアクセスしない。
計算の基準 `asOf` は新規約定足の開始時刻（UTC秒）。決済時刻・損益・新規約定足の高安と終値は計算に使わない。

```json
{
  "artifactId": "<artifact_id>",
  "pipTicks": 10,
  "timeZone": "America/New_York",
  "offset": 0,
  "limit": 20
}
```

- `pipTicks` は1 pipに相当する整数ティック数。例として1 pipが0.01、登録時の価格単位が0.001なら10。配信の最小変動幅と登録単位が異なる場合は登録単位を使う。
- `localHour` は指定した地域の0～23時。既定のニューヨークのほか `UTC`、`Asia/Tokyo`、`Europe/London` に対応し、夏時間は実行環境のタイムゾーン情報に従う。
- 登録順で最大50件。次ページは `nextOffset` を使い、全ページの `runSha256` が同じことを確認する。ハッシュは方式の版、台帳ID、価格単位の指定、時間帯を固定する。ページ指定は含めない。

## 履歴と発表時刻の追加

既定では、分足が60本揃うUTC正時区切りの時間足を合成する。保有中の足しか残っていない台帳には、登録前に次のような `featureEvidence` を最上位に追加できる。どちらの項目も任意。ハッシュは元資料のSHA-256に置き換える。出所と履歴の網羅性は取込者の申告で、MCPは元資料を再取得しない。

```json
{
  "featureEvidence": {
    "hourly": {
      "sourceSha256": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "bars": [[1799996400, 1000, 1020, 996, 1008, 60]]
    },
    "calendar": {
      "sourceSha256": "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      "timing": "observed",
      "fromTime": 1799996400,
      "toTime": 1800003600,
      "releases": [{"id":"event-1","releasedAt":1799998200,"knownAt":1799998205}]
    }
  }
}
```

時間足は同じ銘柄・系列・価格単位で、開始UTC秒、始値、高値、安値、終値、元の分足本数60の順。昇順、重複なし、最大15万本。終了が `confirmedThrough` 以内の足だけを指定する。指定時はこの系列だけからH1を作り、分足との重複区間で始終値・値幅の矛盾があれば拒否する。登録全体の上限は32 MiB。既存の登録を変更せず、新しいIDを発行する。

発表は指定範囲（開始以上、終了未満）に最大1万件。発表時刻 `releasedAt` 以降の利用可能時刻 `knownAt` が判定時刻以下のものから直近の発表を選ぶ。同時ならID昇順の先頭。受信時刻がない履歴では `timing: "release_time_proxy"` と両時刻の同値指定で発表時刻を代用できる。実際の配信遅延は未検証となる。

`eventStatus` は `known`（`lastRelease.elapsedSeconds` を返す）、`no_known_release`（範囲内で該当記録なし）、`outside_window`（範囲外）、`unavailable`（資料なし）を区別する。予定時刻や未来の発表までの距離は使わない。

## 計算規則と欠損

H1は直前の正時、H4はUTCの0・4・8・12・16・20時を終了境界とし、約定時刻と同時に閉じた足を含む。H4には連続した完全なH1が4本必要。対象の足がなければ古い足に置き換えない。

| 項目 | 定義 |
|---|---|
| `h1.atrPips`、`atrChangePct` | 最初のTRを初期値にし、以降は（前値×13＋TR）÷14。14本以降に表示。変化率は4本前に対する百分率。実際の比較時刻は `atrBaseTime`。 |
| `rangeRatio` | 直近24本のTR合計をその前の24本のTR合計で割る。`rangeFrom` が窓の開始時刻。 |
| `bodyRatio`、`upperWickRatio`、`lowerWickRatio` | 実体の絶対値、上ヒゲ、下ヒゲを各々高安差で割る。`adverseWickRatio` は買いで下ヒゲ、売りで上ヒゲ。 |
| `ema20` | 初回終値を初期値、係数2/21。直近2本が連続し前回まで20本以上あれば、傾き（1本あたりpips）と乖離率（約定価格÷EMA−1を百分率化）を返す。どちらも買いを正方向、売りを逆方向に揃える。 |
| `structure` | 直近299本のH1と次の正時の始値を使う。左右3本の確定ピボットと既存のスイング判定で bullish、bearish、range を返す。高安各2点を確保できなければ未判定。`lastConfirmedAt` は最後の採用ピボットの確認時刻。 |

TRは前回終値を含む高安差で、初回は高安差。履歴の窓は観測できた完全な足の本数で数え、休場・欠損を補間しない。期間が連続かは参照時刻で検査する。入力不足や分母ゼロは該当欄が `null` となる。

価格特徴量の `status` は全項目が揃うと `complete`、一部不足なら `partial`。新規約定足の始値を確認できない場合は `missing_entry` で価格特徴量を返さない。`missing` は不足項目。カレンダーの充足は別に判定する。取引件数を分母とする場合は項目ごとの有効件数も記録する。
