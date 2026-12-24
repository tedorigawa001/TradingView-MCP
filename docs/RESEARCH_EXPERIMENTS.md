# ローカル研究の保存と再現

`save_research_experiment` は登録済みの [取引機会台帳](STRATEGY_DELTA.md) を読み、[ウォークフォワード](LOCAL_WALK_FORWARD.md) または [複数方式のモンテカルロ比較](STRATEGY_MONTE_CARLO.md) を実行する。同じツールで保存、読戻し、再計算、差分確認、HTML出力ができる。チャートや外部接続を使わず、ファイルパス、実行コード、呼出側が計算した成績は入力に取らない。

## 保存例

以下は MCP 引数の組み立て例。`plan` は事前に確認したローカルのウォークフォワード計画。`dataVersion` と `strategySha256` は、それぞれ元データと戦略の固定版を表す `sha256:` ＋小文字16進64桁の値を指定する。複数ファイルの場合は対象と順序を固定した一覧のハッシュを使う。

```js
const spec = {
  researchId: "exit-study", seriesId: "feed.symbol.H1", timeframe: "H1",
  dataVersion, strategySha256,
  executionModel: "Recorded entries and exits, UTC, no overlapping positions",
  costModel: "Net of recorded round-trip costs plus plan adjustments per lot",
  decision: "hold", reason: "Awaiting an unused validation period",
  evaluation: {kind: "walkForward", plan, costIndex: 0}
}
const preview = await call({action: "preview", spec})
const saved = await call({
  action: "save", spec, expectedExperimentId: preview.experimentId, confirm: true
})
const experimentId = saved.experimentId
```

- `preview` は計算し、保存予定の実験IDを返す。書込みは行わない。`save` は再計算し、記録全体のハッシュが予定IDと一致した場合だけ保存する。保留結果、参照不明、確認漏れは保存しない。同じ内容で再試行しても記録は増えない。
- ウォークフォワードは計画全体を記録し、1件につき指定した費用条件を評価する。評価明細全件、各期の学習成績・同点・選択と評価結果を出力ハッシュに含める。選択規則は計画に従う。乱数を使わないためシードは null、試行数は1。
- モンテカルロは `evaluation: {kind: "pairedMonteCarlo", options: {seed, blockLength, comparison}}` とする。任意の `expectedSampleSha256` も options に渡せる。各方式10,000試行の分布と試行列のハッシュを記録する。
- 判断は `adopt`、`hold`、`reject` のいずれかと理由を指定する。変更時は同一研究の既存IDを `spec.parentExperimentId` に指定して別の記録にする。親は上書きしない。判断は利用者の記録であり、自動採用や運用を開始しない。
- 任意の `spec.trialSetId` は [試行記録](RESEARCH_TRIALS.md) を参照する。研究ID、対象系列、データ版、台帳のUTC期間を照合し、記録のハッシュ・申告条件数・計数根拠を保存する。照会の返却上限で対象が見えない場合も不成立。省略すると `trial: null` となり、試行総数は推定しない。試行記録への追記は行わない。

## 読戻しと再実行

| 引数 | 確認できる内容 |
|---|---|
| `{action:"read", experimentId}` | 設定、出所、台帳ID、実行環境、入力・設定・出力ハッシュ、集計結果 |
| `{action:"rerun", experimentId}` | 保存した条件で元台帳を再読込みして再計算。保存内容は変更しない |
| `{action:"compare", experimentId, otherExperimentId}` | 2件の保存内容の差。再計算なし |
| `{action:"report", experimentId}` | 元記録を開く引数と設定・結果を含む静的HTML文字列。自動公開・ファイル出力なし |

`compare` は保存内容が一致すると `identical` を返す。`rerun` は元台帳から再計算し、実行環境を含めて一致した場合にだけ `reproduced` を返す。

差は `changedInputs`、`changedEnvironment`、`changedOutputs`、`changedDecision`、`changedParent` に分かれる。例えば戦略ハッシュが変わり損益が同じでも `different` になる。元台帳を失った場合、保存記録だけは読めるが再計算は失敗する。

## 保証範囲

保存先は `TRADINGVIEW_MCP_BACKTEST_LEDGER_DIRECTORY` または既定の台帳ディレクトリの `research-experiments/`。実験IDは正規化した記録のJSONバイト列のSHA-256。読戻し時はこのIDに加え、設定・入力・出力の各ハッシュと、出力から取り出した集計値が保存内容と一致するかを検査する。保存時は一時ファイルの同期後、既存記録を置換せず公開し、再読込みで検証する。実験ID、元台帳、任意の試行記録、対象のビルドは一緒に保全する。

MCPが照合するのは台帳の内容とID。元データ・戦略のハッシュ、時間足、約定・費用の説明は申告情報であり、原資料の真正性は別途確認する。環境記録はNode.js、OS種別、CPUアーキテクチャ、起動時の計算関連JS六つの合成ハッシュを含む。依存ライブラリやOS全体の同一性は保証しない。再現一致から未使用期間、統計的妥当性、将来の成績を認定しない。自由記述やHTMLに秘密情報を含めない。
