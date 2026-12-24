# 改善バックログ

2026-07-08 の実分析(EURUSD 1D)で確認された課題と改善案。優先度順。

## #110 取引ごとの価格推移と戦略変更の効果を検証するMCP機能（計画）

固定した取引台帳と価格履歴を使い、決済機会、実際に約定し得た順序、後続取引への影響を順に検証する。以下は開発順。新規ツール名は仮称で、既存機能の拡張は対象を明記した。

### 第1段階　価格推移と先着判定（ローカル実装済み）

[取込形式と判定基準](TRADE_PATHS.md)。確定1分足と初期損切りを含む台帳を一つの不変データとして登録する。合成データでCLI・MCP経由の回帰を確認。判定の対象は価格系列上の接触。実約定の検証と配布は未実施。

- [x] **110-1 取引中・決済後の価格推移分析** `analyze_trade_paths`。エントリー、指定水準への初回到達、決済を起点に、最大順行幅・逆行幅（MFE・MAE）、到達時間、押し戻し幅・速度、建値回復時間、利益回収率を売買方向別に算出する。Rの基準は注文時に定めた初期損切りと約定建値の距離に固定する。決済後は既定で次足から観測し、観測窓ごとに有効件数、欠損、期間不足、到達率の分母を返す。
- [x] **110-2 利確・損切りの先着判定** `analyze_barrier_order`。注文の有効時刻と始値ギャップを反映し、利確先着、損切り先着、どちらも未到達、順序不明、観測不足を区別する。同一足内の両水準への接触で順序を確定できない場合は判定を保留し、楽観・悲観の両方を示す。

**初回の受入条件**　合成した買い・売りの各系列で、利確先着、損切り後に利確水準へ到達、同一足で順序不明の3例を作る。各方向で単純到達3件、利確先着確定1件、損切り先着確定1件、順序不明1件を再現する。決済足だけの接触、注文有効前の接触、ギャップ、未到達、途中欠損、末尾不足も個別に検証する。

### 第2段階　決済と資金管理の再計算（ローカル実装済み）

[入力形式・約定条件・保留条件](LEDGER_REPLAY.md)。独立した決済比較と1建玉制の時系列再現を分離した。全シグナル再現は建玉・未約定注文なしの開始状態に限る。MCP経由の合成テストと、独立した数量・残高計算との突合を実施。実口座・実約定の検証と配布は未実施。

- [x] **110-3 決済ロジックの比較** `simulate_exit_policies`。同じエントリーに対して、固定利確、建値移動、条件付き利益保護、部分利確、トレーリング、時間決済を宣言形式で指定する。110-2と #108-8 の約定・費用条件を共有し、各決済の時刻、理由、価格、数量、費用を返す。分割後の残数量と費用の二重計上を検査する。
- [x] **110-4 後続取引を含む資金管理の再計算** `replay_strategy_ledger`。取引機会と数量を固定する比較、機会を固定して数量を再計算する比較、建玉・待機・代替エントリーまで再現する比較を分ける（#92）。初期残高から複利、損切り幅、直近損益、最低数量・刻み、証拠金を順に反映する。初期状態や見送りを含むシグナル記録が不足すれば完全再現を保留する。

### 第3段階　相場特性と改善要因の分析（高）

- [x] **110-5 取引時点の相場特徴量分析** [`analyze_trade_features`](TRADE_FEATURES.md)。新規約定時点のATR変化率、値幅比、実体・ヒゲ比率、上位足EMAの傾き・乖離率、市場構造、指標発表からの経過時間、取引時間帯を付与する。確定値の参照時刻と欠けた項目を記録。後続の足や発表を変更する合成テストと、保存済み台帳の独立計算との照合を実施。ローカル実装済み。
- [x] **110-6 改善額の取引別要因分解** [`explain_strategy_delta`](STRATEGY_DELTA.md)。共通の取引機会IDで回避損失、逸失利益、新規・消失取引、後続数量の変化、費用差を分け、純損益差と突合する（#92・#93）。対応不明分を明示し、`analyze_strategy_trade_dependence` と連携して上位1・3・5件の除外を比較する。確定損益の単純除外と110-4による再計算を区別する。

### 第4段階　感度と頑健性の検証（110-7・8は高、110-9は中）

- [x] **110-7 パラメータの安定領域検出** [`analyze_parameter_stability`](PARAMETER_STABILITY.md)。#94 の探索範囲と選択基準を固定し、収益・最大DDのヒートマップ、隣接条件の平均と急変点、期間別・特定取引除外後も基準を満たす範囲を返す。未試行・失敗・端点で不足する隣接条件を明示する。確定台帳の単純除外に対応。合成テストと保存済み研究台帳での独立集計照合を実施。
- [x] **110-8 複数方式の同一乱数比較** [`run_strategy_monte_carlo`](STRATEGY_MONTE_CARLO.md) を拡張した（#108-6・8）。共通の営業日ブロックと費用変動を全方式に適用し、収益差の分布、首位・同率の確率、最大DD改善確率を返す。同じ方式同士では全試行の差がゼロになり、方式の入力順を変えても結果が変わらないことを確認した。標準費用・変動費用で保存済み台帳の試行列と独立計算を照合した。
- [x] **110-9 ローカル台帳のウォークフォワード** [`run_strategy_walk_forward`](LOCAL_WALK_FORWARD.md) を保存済み台帳に対応させた（#94）。学習・評価期間と境界の持越し規則を固定し、学習期間だけで方式を選ぶ。学習24か月・評価6か月の例で、固定方式と半年ごとの選択方式の評価損益、貢献額、最大DD、コスト耐性を照合する。

### 第5段階　研究結果の保存と再現（中）

- [x] **110-10 研究結果の保存・再現性管理** [`save_research_experiment`](RESEARCH_EXPERIMENTS.md)。ローカルウォークフォワードと複数方式のモンテカルロ比較に対応。#95・#98 と既存の試行記録に連携し、親実験ID、データ・戦略・全設定のSHA-256、計算環境、約定・費用モデル、期間、初期資産、シード、試行数、選択基準、採用・保留・棄却理由を保存する。HTMLレポートから元の記録を参照でき、再実行時には入力と出力の差を個別に示す。

**共通条件**　#91・#103 に従い、登録済みの不変データをIDとハッシュで照合する。価格系列の出所・銘柄・時間足・時刻基準、損益単位、費用控除の有無を確認する。任意のファイルパスや実行コードは受け付けず、チャート変更・発注を伴わない。公開するのは汎用仕様・実装・合成テストに限り、個別戦略、実台帳、研究結果は非公開の作業領域に置く。

## #108 フォワードテストと検証の共通化 (2026-12-11)

個別戦略の検証で使った仕組みを複数の戦略で共有する。通貨ペア固有の売買条件・数量・コストは個別に検証する。既存の研究期間宣言、稼働中の個別台帳、Replayの採用停止は維持する。

| ID | 優先度 | 課題と確認条件 |
| --- | --- | --- |
| 108-1 | 最優先・着手 | [フォワードテスト台帳](FORWARD_TEST_LEDGER.md)。対象ペイン、戦略、Pine固定版、設定と系列を固定して開始・記録・照会・停止する。確定足ごとの資産、建玉、待機状態をSQLiteに保存し、戦略間の混入・再送の二重計上を防ぐ。 |
| 108-2 | 最優先 | 再起動時の自動復元と欠損検出。セッション間も含めて未取得足を特定し、初期R、SL・TP、未約定、待機期限を引き継ぐ。証拠不足時は保留し、注文を再送しない。 |
| 108-3 | 最優先 | Pineの共通診断仕様。モード、資産、数量、注文、待機、許可・拒否理由、カレンダー期限、台帳整合性を取得し、未取得とゼロを区別する。 |
| 108-4 | 最優先 | 内部台帳・標準テスター・Pythonの三者照合。既存の取引照合を拡張し、分割決済、手数料、残高、最大DDの最初の差と原因確定の可否を分ける。 |
| 108-5 | 高 | Replayシナリオ検証。SL・TP・時間決済、待機境界、最低数量、証拠金不足、ギャップ、欠損、決済競合、再起動と復元を検証する。計算完了の証拠不足は診断に限定する。 |
| 108-6 | 高 | モンテカルロ検証。シード・標本・ブロック長を固定し、複利、数量丸め、証拠金を反映して1万回の最大DD分位点、連敗、元本割れ、収益分布を再現する。 |
| 108-7 | 高 | 特定取引への依存度分析。改善寄与上位1・3・5件、利益上位、特定日・指標を外し、代替取引と年別・半年別成績を比較する。 |
| 108-8 | 高 | コストのストレステスト。時間帯・指標前後のスプレッドと減衰、約定遅延、滑り、ギャップ、最低単位、損益分岐を扱い、実測と仮定を分ける。 |
| 108-9 | 中 | カレンダー管理。既存の経済指標取得とPineの予定を照合し、延期・未確定・期限切れを検出する。更新案と承認後の保存を分ける。 |
| 108-10 | 中 | 収益貢献分析。エンジン、投票の組合せ、相場環境ごとにMFE・MAE・回収率と見送りの影響を集計し、複合票の重複計上を防ぐ。 |

実装順は1〜3、4〜5、既存戦略の旧版との照合、6〜8、9〜10。実機への接続、既存台帳の移行と運用開始は開発・合成テストから分ける。

108-1 初版では固定長の分足を対象に、`start_forward_test`、`record_forward_test`、`get_forward_test_status`、`stop_forward_test` を実装した。レビューで再読取り区間の途中欠損と、読取り中に次の足の確定時刻を迎えた場合の拒否を追加した。記録は呼出しごとに行い、定期起動・実機照合・既存台帳の移行は未実施。開発版の配布対象は台帳モジュールを加えた228件で、0.1.52の配布記録227件は維持する。

108-2 初版では `audit_forward_continuity` と `recover_forward_test` を追加した。復元用プロットを固定した台帳で、次回記録時に保存済み最終足を自動照合する。履歴不一致・初期化・欠損時は追記しない。復元範囲は[ローカルの状態](FORWARD_TEST_LEDGER.md#再起動後の確認)に限り、TradingViewの実機確認と既存Pineへの適用は未実施。

108-3 初版では [MCP1共通診断仕様](STRATEGY_DIAGNOSTICS.md)と読取り専用の `get_strategy_diagnostics` を追加した。直近確定足のPine申告値とMCPの保留理由を分け、実行許可は常に返さない。開発版の配布対象は診断モジュールを含む229件。既存Pineの変更、実機検証と公開は未実施。

108-4 初版では [三者照合](STRATEGY_RECONCILIATION.md)用の `reconcile_strategy_ledgers` を追加した。保存済みの約定明細で分割決済・手数料・実現損益・残高・最大DDを照合する。実データでの確認と原因の確定は未実施。開発版の配布対象は230件で、0.1.52の配布記録227件を維持する。

108-5 初版では [保存済みReplayシナリオ照合](REPLAY_SCENARIOS.md) を追加した。10種類の前後条件を事前に固定し、観測の不足・対象の混在・計算元の不一致なら保留する。合成テストまでで、チャート操作・実データ照合は未実施。Replay採用停止を維持する。開発版の配布対象は231件。

108-6 初版の [モンテカルロ検証](STRATEGY_MONTE_CARLO.md) は標本・シード・ブロック長を固定し、各1万試行で複利、ロット丸め、往復コスト、証拠金を反映する。元本割れは期末資産で判定し、最大DDは初期資産を含む実現残高から計算する。開発版の配布対象は232件。

108-7 初版の [特定取引への依存度分析](STRATEGY_TRADE_DEPENDENCE.md) は、対応済みの2台帳から改善寄与・候補利益の上位1・3・5件を除外し、指定日・指標の除外、代替取引、UTC年別・半年別の成績を比較する。元帳の決済済み純損益で再集計する。開発版の配布対象は233件。

108-8 初版の [取引コストのストレステスト](STRATEGY_COST_STRESS.md) は、保存済みの実行価格とシナリオ仮定を使い、時間帯・指標・遅延・滑り・追加ギャップ・手数料別に損益変化を集計する。最小数量、確定損益の最大DD、往復1ロット当たりの損益分岐点を確認できる。開発版の配布対象は234件。

108-9 初版の[カレンダー管理](PINE_CALENDAR_UPDATE.md)は、固定版Pineの管理区間と経済指標予定を照合し、延期・前倒し・未確定・期限切れを区別する。更新案と承認後の非公開新規保存を別ツールに分け、保存直前に再照合する。既存戦略の移行と実機保存は別途。開発版の配布対象は235件。

108-10 初版の[収益貢献分析](STRATEGY_CONTRIBUTION.md)は、保存済みの取引機会をエンジン・投票集合・判断時の相場環境ごとに集計し、MFE・MAEの観測数と利益回収率、比較台帳と対応した見送りの損失回避額・逸失利益を返す。開発版の配布対象は236件。

## #107 MCPのバックテストとチャート操作 (2026-11-30)

| 優先度 | 課題 | 対応・確認条件 |
| --- | --- | --- |
| 高 | 1. ペインと戦略を指定したレポート取得 | `get_strategy_report` に `chart_index` と `study_id` の直接指定を追加する。対象の損益、PF、勝率、最大DD、Sharpe/Sortino、手数料、平均保有本数と直近取引を返す。対象違い、計算中、読取り中の変化は拒否する。 |
| 高 | 2. パラメータ一括スイープ | `sweep_strategy_inputs` で入力ラベルを一意なIDへ解決して差分だけ適用する。各試行で入力の読戻し・対象レポートの更新・計算完了を確認してから採点する。未確認・タイムアウト・復元失敗時は後続試行を止める。 |
| 高 | 3. 銘柄・時間足の切替完了待ち | `set_symbol`・`set_timeframe` で、指定先の銘柄・時間足とメイン系列の読込み完了を結び付ける。旧系列の足や足数不明で成功を返さない対照を設ける。既定動作の互換性と失敗時の復元を確認する。 |
| 中 | 4. 取引明細の分析とIS/OOS | `get_strategy_trade_ledger` の取引を起点に、エントリーのコメント別、固定したIS/OOS境界別、UTC週別に集計する。混合タグの二重計上、境界をまたぐ建玉、通貨・手数料・資産の扱いを明記し、OOSで入力を選び直さない。 |
| 中 | 5. クラウド保存済みPineの取得 | 既存の `get_pine_source` を利用する。固定版、更新時刻、本文SHA-256によるローカル照合の手順を確認する。 |
| 中 | 6. スタディの除去・差し替え | `studyId` から対象ペインと所有するPineのID・固定版を読み戻し、設定を含めて対象を確認する。差し替えは新版の追加と読戻しに成功してから旧版を除去する。 |
| 安全 | 7. チャート操作ロックの残留対策 | 所有プロセスの不在を確認した場合の回収と診断を見直す。経過時間だけで回収せず、PID再利用と起動世代の確認可否を扱う。 |
| 安全 | 8. 検証用ペインとチャート復元 | 検証用ペインと保護するスタディを明示し、銘柄・時間足・設定・Replay状態の復元をロック保持中に読み戻す。異常終了時の復旧記録と復元未確認時の後続停止を設計する。 |

着手順は1、3、2とし、切替・再計算の確認を自動採点の前提とする。Replayレポートの採用停止と監視・運用の保留を維持する。

項目1はローカルに実装し、ペインの切替なしで指定先を読むこと、対象が一意に定まらない場合や計算中・読取り中の変化が見つかった場合に拒否することを合成テストで確認した。実チャートでの確認は保留。

項目2は銘柄・時間足を固定した1ペインの範囲で先に実装した。同じ一時戦略で差分適用、既定値への復帰、未確認時の採点停止、除去・読戻しを合成テストで確認した。銘柄・時間足をまたぐ実行には項目3の読込み完了確認が引き続き必要。実チャートでの確認は保留。

項目3は、メイン系列の更新番号、旧データの消去、同じ更新番号での読込み完了、正の足数を照合する。銘柄・時間足の切替で既定になり、表示だけの切替は `wait_for_data: false` で指定できる。表示だけ先に変わる場合、旧系列・足数不明、復元時のペイン入替を合成テストで確認した。TradingViewでの切替操作による確認は保留。

項目4は、保存済み取引台帳の `summarize_backtest_ledger` にコメント別、UTC月曜始まりの決済週別、事前に指定するIS/OOS境界を追加した。複合コメントを一度だけ集計し、境界をまたぐ取引は純粋なIS/OOSから分ける。成績は一律往復コストを引いた取引別bpsで、実口座の複利成績やOOSでの再選定は扱わない。

項目5は、既存の `get_pine_source` で保存版・更新情報・本文SHA-256のローカル照合手順を文書化した。通常の固定版取得にも応答のID・版・部分応答の検査を追加した。[照合手順](PINE_HASHES.md#クラウド保存版とローカル本文の照合)

項目6は、`remove_study_by_id` と `upgrade_study` にプレビューとSHA-256照合を追加した。選択したペインと所有Pineを結び付け、差し替えは新版の固定版・準備状態・移行入力を確認してから旧版を除去する。旧版の除去を指示した後に結果が不明になった場合は新版を保持する。実チャートでの除去・差し替えは未検証。

項目7は、共有チャート操作ロックのPIDを照会し、OSがプロセスの不在を返した場合に回収する。PIDとトークンの記録形式は従来どおりで、起動世代やPID再利用が判定できない応答、照会拒否、不完全な記録ではロックを保持し、取得のタイムアウトに理由を付ける。回収には同一ディレクトリ内のハードリンクを使い、回収プロセスが異常終了した場合も、そのPIDの不在を確認してから引き継ぐ。同じロックパスは同一ホスト・PID名前空間で共有し、回収処理を使うプロセスはすべて本修正版以降にそろえる。回収はロックに限り、異常終了時のチャート状態は項目8で扱う。

項目8は、`run_backtest` と `sweep_strategy_inputs` に固定ペイン用の `sandbox` を追加した。明示した `studyId` を別ペインでも保護し、共有ロックのもとで一時戦略だけを除去して、銘柄・時間足・設定・Replay状態・フォーカスを読み戻す。復元未確認時は成績を保留し、変更前に保存した復旧記録で後続のバックテストを止める。異常終了後は対象を確認して手動復旧する。実チャートでの確認は保留。[利用と復旧手順](../README.md#backtest-sandbox-and-recovery)
レビュー後の修正 (2026-12-01): 独立レビューで見つかった7件を直した。
- 切替は既定どおり対象ペインを選択する。`get_closed_chart_snapshot` はこの動作で元の選択を戻すため、選択しない指定をやめた。
- 共有ロックは、所有プロセスの不在に加えて、最後の更新から11分たつまで回収しない。保持中は15秒ごとに更新時刻を進める。終了したプロセスのページ内の評価(最長610秒)が残る間に、別のプロセスがチャートを操作しないため。
- 一括試行は、変えた入力の数に応じて安定待ちを延ばす(1000ミリ秒＋入力1件ごとに750ミリ秒、上限3500ミリ秒)。採点した後にレポートが置き換わった場合は、そのレポートで採点した試行をすべて保留にし、最後の試行の後にも確認する。
- 一時戦略を要求する前に止まった実行は「未開始」として返し、復旧記録を消す。
- 書込み前に失敗した段階は巻き戻し不要として扱い、前の段階の変更を戻せるようにした。
- ペイン指定のレポート取得は、1秒の待ちの間、レポート・ペイン・スタディの不変と非読込みを確認する。

## #106 研究作業の取りこぼしと手作業の削減 (2026-11-12)

2026-11-11〜12 の研究作業(自作インジケーターの表で集計する検証、売買規則を持たない測定の登録)で確認。売買の優位性を追加する課題ではなく、短い標本での気づかない集計と、手作業での写し・照合を減らす改善。

| ID | 優先度 | 状態 | 内容 |
|---|---|---|---|
| 106-1 | 高 | 実装済み・単体検証済み(実機未確認) | 履歴ロードが1回目の「追加0本・`moreAvailable:false`」で打ち切られる不具合。2026-11-12 の実機では61分足で1回目が「300本・追加0本・`moreAvailable:false`」、続く呼出しで3,000本、3,294本が追加された。2026-11-13、`src/chartHistory.ts` に `loadAdditionalHistory` を追加し、`run_strategy_regime_matrix` の対象job・切替参照・不変参照の3か所を共通化。追加5か所・7ツール(cross-asset共通取得、一括評価、carry2種、lead/lag再集約)も対応し、詳細は下記の追記に記載。既存の `loadRequiredHistory` と同じ「空振り2回連続」で終了し、要求数ではなく実際の追加本数から残数を計算する。各箇所の試行上限は24回。`load_more_history` に `until_exhausted`・`max_attempts` と、各回の記録・終了理由(`consecutive_empty` / `attempt_limit` / `requested_count_reached`)を追加。既定は従来どおり1回。ローダー例外は再試行せず返す。偽データで初回空振り・連続空振り・部分追加・上限・要求数達成・チャート復元を検証。 |
| 106-2 | 高 | 実装済み・単体検証済み(実機未確認) | インジケーター測定の一括実行ツール(仮称 `run_indicator_table_study`)。ストラテジーテスターの要約から打ち切り後の価格が漏れるのを避けるため、研究では自作インジケーターの表で集計する形が定着した。現状は銘柄ごとに `set_symbol` → `load_more_history` の反復 → `add_pine_to_chart` → `get_indicator_tables` → `remove_owned_study` → 元の銘柄への切り替え、を手で繰り返している。`run_backtest` と同じく、自作Pineの pine_id と確定版、chart_index(必須)、銘柄の一覧、時間足を受け、履歴を読み切ってから表を1回読み、スタディを外して元の銘柄・時間足に戻し、元のスタディ一覧が変わっていないことを確かめる。返却は表、表のSHA-256(106-3)、履歴の到達範囲(最古の足の時刻、本数、106-1 の終了理由)、表の印のセルの照合結果。途中で失敗しても後片付けをする。指定外のチャートには触れない。 |
| 106-3 | 中 | 実装済み・単体検証済み(実機未確認) | 表とPineソースのハッシュ。`get_indicator_tables` の各表に `hashSchema`・`sha256`、`get_pine_source` に `sourceHashSchema`・`sourceSha256` を追加。`save_pine_script` は投入本文の `submittedSourceSha256` と読戻し一致を確認した保存本文の `sourceSha256` を分け、プレビュー・未確認は保存本文のハッシュをnullにする。既存の本文・版・グリッド・エラー・配列構造を保持し、追加取得なし。106-2と共通化し、表は固定キー順JSON、ソースはCRLFのみLFへ正規化したUTF-8のSHA-256。[規約](PINE_HASHES.md)。 |
| 106-4 | 中低 | 実装済み・単体検証済み(本番登録未実施) | 売買規則を持たない測定研究を `register_measurement_hypothesis` で登録し、`get_measurement_hypothesis` で定義とハッシュを照会する。初期metricは `t_statistic`。取引件数を流用せず、最低観測数・観測単位・検定族・判定規則を必須化する。既定では専用journalへ追記し、既存の戦略・イベントの定義ハッシュ・保存形式・既定ファイルは維持。修正前の5行fixtureでハッシュと保存済みバイト列の互換性を固定。[仕様](MEASUREMENT_RESEARCH.md)。 |
| 106-5 | 中低 | 実装済み・単体検証済み(本番登録未実施) | `record_research_series_relations` と `check_research_series_history` を追加。専用台帳へ版付き系列定義・双方向の別名・方向付き派生の期間対応・未解決の関連・撤回を記録する。旧窓口を変更せず、明示的な拡張照会で双方の元区間を比較。対象→関係のロック順でprefixを固定し、該当試行セットの一意化後にnetを再計算する。旧reuses検査・記録・再送を維持。[仕様](RESEARCH_SERIES_RELATIONS.md)。 |

106-1〜106-5は実装・単体検証済み。実機確認・本番登録と稼働版への反映は別途承認が必要で、既存STOPを解除しない。

106-1 初回検証(2026-11-13): ビルド成功。関連ユニットテスト361件中360件成功。既存のローカルHTTP待受テスト1件は `listen EPERM 127.0.0.1` で実行制限により失敗し、権限変更はしていない。TradingViewへの接続・実チャート操作・実データのバックテストは未実施。

106-1 P2反映(2026-11-13): 各回の `added` の和ではなく初回の本数と各応答の本数で増分を観測し、呼出し間の追加も残数・空振り判定に含める。本数の減少・矛盾は拒否。3経路で終了理由と `requestedCountReached` を保持し、要求未達はjob・matrixの完全判定を防ぐ(通常は `partial`)。不変参照の取得結果は再ロードせず `invariantHistoryLoad` に分けて報告。ビルド・対象回帰21件成功。関連テスト367件成功、上記の既知の待受制限1件は `--test-skip-pattern` で対象外とした。実機・外部モデル・実データのバックテスト・コミットは未実施。

106-1 追加5か所・7ツール対応(2026-11-13): cross-asset共通取得(`preflight_cross_asset_shock` / `classify_cross_asset_shocks` / `evaluate_cross_asset_shock_outcomes`)と `evaluate_due_analyses` の明示的な追加要求を `loadAdditionalHistory` に統一。`measure_carry_panel_dependence` / `run_carry_core_primary_test` と `compute_lead_lag_relationships` の60分足再集約用取得は `loadRequiredHistory` に統一し、既読分を含む総必要本数まで読む。各系列で要求達成・空振り2回連続・24回上限のいずれかで終了し、例外は再試行しない。総本数経路は1要求最大1,000本、既に十分なら追加0回。終了理由・試行数・要求達成可否を返し、未達を `history_request_unmet` または `price_history_request_unmet` として完全判定から除外する(carry本試験は `not_evaluable`、model/bootstrapはnull)。一括評価の個々の価格結果分類、carryの凍結済み統計式、既存の復元処理は保持。追加要求0の既定動作とlead/lagの既定exact UTC経路ではロードしない。初回空振り・部分追加・呼出し間の増加・連続空振り・24回上限・既読充足・例外時の無再試行・復元を偽データで検証。ビルド成功、関連3ファイルの405テスト成功。上記の既知のHTTP待受テスト1件は除外。既存STOP・監視への採用不可条件を維持し、コミット・実チャート操作・DOT起動・外部モデル実行・実データのバックテストは未実施。

106-1 carry依存度のP2反映(2026-11-13): 取得・復元が成功した後の依存度計算を取得記録の返却から分離。計算不能でも `status:partial`・`result:null` と、系列別の `history_loads`・終了理由・要求達成可否を返す。`carry_dependence_not_evaluable` と秘匿処理済み `calculation_error` を追加し、履歴不足の `price_history_request_unmet` は独立して保持する。計算できる部分標本の統計量は従来どおり返し、取得・復元の例外は従来どおりエラーとする。初期50本・要求500本・各系列2回連続空振りの失敗を先に再現し、修正後に取得記録の保持・復元・統計量を捏造しないことを確認。ビルド成功、関連3ファイルの406テスト成功。既知のHTTP待受制限1件は除外。既存STOP・監視への採用不可条件を維持し、コミット・実チャート操作・DOT起動・外部モデル実行・実データのバックテストは未実施。

106-2 実装(2026-11-13): `run_indicator_table_study` を追加。必須chart_index・現在の銘柄/時間足・自作Pine IDと番号で固定した版・最大12銘柄・共通時間足・銘柄別の印セル期待値を受ける。既定はプレビュー。確認済み呼出しでは1つの共有ロック内で、106-1の履歴追加(系列ごと最大24呼出し、空振り2回連続)、版と計算待ち・入力値の照合、表の1回読取り、表SHA-256、印セル照合、追加指標の削除、銘柄/時間足/既存スタディ一覧の復元を行う。試行上限や印不一致を完全取得とせず、異常・中断時は後片付けして残りを停止。追加操作との対応を確認できたIDだけ削除し、応答消失時の指標は手動追加と区別できないため残存として報告する(下記P2修正)。途中結果と最終状態を保持する。`addPineToChart` に任意の確定版指定を追加し、従来の既定latest動作は維持。表ハッシュは106-2内で先行提供し、106-3の既存ツールへの拡張は別途。ビルド成功、関連5ファイルの448テスト成功(うち専用32件)。既知のHTTP待受制限1件は除外。実機の確定版追加・非同期描画・復元・接続断を伴う後片付けは未確認。[仕様と入力例](INDICATOR_TABLE_STUDY.md)。既存STOP・監視への採用不可条件を維持し、コミット・実チャート操作・DOT起動・外部モデル実行・実データのバックテストは未実施。

106-2 P2の2点反映(2026-11-13): Pine ID/版の一致や新規1件だけでは追加操作との対応を認定しない。指定チャートの新規IDを追加応答で確認した指標だけ削除し、応答消失時や同版の手動追加は削除せず残す。`cleanup.remainingStudies` に残存指標のID・名前、`unattributedStudyIds` に対応不明のIDを返し、読戻し不能はnullで示す。対応不明の残存は `unattributed_studies_remaining` として完全判定を防ぐ。トランザクション冒頭の状態読取りのrejectも捕捉し、先行jobs(表・ハッシュ・履歴記録)・停止理由・残件数を保持してabortedを返す。その銘柄は未処理として残件数に含め、トランザクションを再実行しない。独立した最終状態照合も失敗した場合、先行証跡と元の停止理由を維持し、最終状態null・復元未確認とする。修正前の失敗を再現し、応答消失・同版の手動追加・2銘柄目の開始読取り失敗(最終読戻し成功/失敗)を回帰検証。ビルド成功、関連5ファイルの451テスト成功(専用35件)。既知のHTTP待受制限1件は除外。仕様の旧回収方針も更新。既存STOP・監視への採用不可条件を維持し、コミット・実チャート操作・DOT起動・外部モデル実行・実データのバックテストは未実施。

106-3 残り実装(2026-11-13): 既存3ツールの応答へハッシュ情報を追加し、`src/pineHashes.ts` に106-2と共通の定義を集約。表は `indicator_table_v1` のままハッシュ値の互換性を維持し、不完全・エラーの表や指標全体のエラーではsha256:null。ソースは `pine_source_lf_v1` とし、CRLFだけをLFへ正規化、単独CR・BOM・空白・Unicode・本文原文・返却版は保持。保存は投入本文ハッシュと保存本文ハッシュを区別し、後者は保存側のsaved/verified両フラグと所有ID・番号の版を確認できた場合だけ返す。保存後の既存読戻しでは文字列本文・確定版・要求IDとの対応を確認し、欠落本文の暗黙の文字列化や別IDへの読取りを防止。コンパイル失敗でも読戻し一致なら保存本文ハッシュを保持。読戻し未確認はnullとし、保存・取得を再試行しない。プレビューと既存応答構造・confirm条件を維持し、ハッシュ目的の追加取得なし。ビルド成功、関連6ファイルの468テスト成功(ハッシュ専用14件、MCP応答と106-2回帰を含む)。既知のHTTP待受制限1件は除外。[仕様](PINE_HASHES.md)。保存・読取りは偽経路のみで検証し、実機の応答形式と読戻しは未確認。既存STOP・監視への採用不可条件を維持し、コミット・実チャート操作・DOT起動・外部モデル実行・実データのバックテストは未実施。

106-4 実装(2026-11-13): 新しい `measurement_hypothesis_v1` と登録・1件照会の2窓口を追加。`t_statistic`・最低観測数・観測単位・検定族・判定規則・population・銘柄・時間足を定義に含め、未知の項目や売買用の項目を黙って破棄せず拒否する。測定payloadだけを固定キー順に構成し、対象リストを大文字化・重複除去・ソートしてSHA-256を計算する。旧validator・旧payloadのキー順・hash式・metric集合には変更なし。同じID・定義の再登録は元の記録を返し、異なる定義は拒否。既定の専用ファイル `measurement-research-journal.jsonl` と専用環境変数を使い、旧版readerが新kindに遭遇しないよう既存の既定ファイルを保持する。共通readerは明示的な混在にも対応するが、混在ファイルは旧版reader非対応。測定仮説を既存の戦略実験・イベント研究・forward-period参照に自動採用しない。検定族・判定規則の自由記述の意味や統計的な妥当性、事前登録時点、標本数の十分性は検証しない。修正前の戦略仮説・実験・旧イベント仮説・イベント結果・audit付きイベント仮説の5行を固定し、定義/証拠ハッシュ・新規同一payloadのハッシュ・再登録・保存済みバイト列を検証。新規機能の未実装による失敗を先に確認してから実装。ビルド成功、関連12ファイル562テスト成功(106-4専用9件を含む)。既知のHTTP待受制限1件は除外。仕様とREADMEを更新。照会も既存の一時ロック・ディレクトリ作成を伴い得ること、ロック取得の再試行と登録本体の自動再実行を区別して記載。既存STOP・監視への採用不可条件を維持し、本番研究の登録・コミット・実チャート操作・DOT起動・外部モデル実行・実データのバックテストは未実施。

106-4 P3の2点反映(2026-11-13): 測定定義のsymbols・timeframesを全添字で検証し、全要素未設定・一部未設定の疎配列を正規化・追記前に拒否する。修正前の2失敗を再現し、修正後は新規ファイルを作らず、既存バイト列と読取り可能性を保持することを確認。旧戦略・イベントのvalidatorとハッシュ式は維持。測定v1の期待ハッシュを仕様のキー順から独立に計算して固定し、保存済み1行のfixtureを追加。固定行の読取り・再登録時の行/バイト列保持・新規登録の同一ハッシュを検証する。キー順だけを変えた一時コピーで期待ハッシュと固定行読取りの2試験が失敗し、退行を検出することも確認。ビルド成功、関連12ファイル565テスト成功(106-4専用12件、既知のHTTP待受制限1件は除外)。[仕様](MEASUREMENT_RESEARCH.md)を更新。既存STOP・監視への採用不可条件を維持し、本番登録・コミット・実チャート操作・DOT起動・外部モデル実行・実データのバックテストは未実施。

106-5 実装(2026-11-13): 独立した追記型の関係台帳と、旧窓口から独立した明示的な履歴照合を追加。形成規則のhash・フィード/銘柄/価格種別などのidentity・版・適用期間を固定する。派生は研究側が確認した `declared_support_windows_v1` に限定し、窓の一部でも申告した親依存範囲全体を保守的に採用する。61分足の形成を推測せず、実データ・根拠本文の取得や独立した出所認証はしない。双方を元区間へ対応付け、別名の各適用区間・複数入力・循環・欠損を検査。関連は同一化せず未解決として保持する。関係8MiB/行16KiB/8192記録、active定義512/関係1024、対象4096記録、探索比較20000ステップ、状態/サポート各8192、内部経路64要素、各新ロック待ち2秒を固定。上限・破損はエラーとし、未解決を重複ゼロにしない。対象台帳→関係台帳の順で固定したnamespace/末尾連番/prefix hashを返し、追記・撤回後も指定snapshotを再現する。対象の変更・撤回による過去認識の証明とはしない。試行はIDの集合で一意化して既存と同じnet式を一度だけ適用。旧reuses条件・旧照会・記録・再送・forward判定を変更しない。exactモードと旧窓口は関係台帳を読まない。固定v1行・定義hash・物理prefix hashと不正UTF-8拒否を検証。新窓口の未実装による失敗、UTF-8破損の取りこぼしを先に再現してから修正。ビルド成功、関連14ファイル597テスト成功(106-5専用15件、既知のHTTP待受制限1件は除外)。同時更新・部分期間・隣接・複数経路・不足入力・循環・net再集計・撤回・過去prefix・衝突/破損/経路上限を合成記録で検証。実際の出所・期間対応、本番登録、複数クライアントへの稼働版反映は未確認。既存STOP・監視への採用不可条件を維持し、コミット・実チャート操作・DOT起動・外部モデル実行・実データのバックテストは未実施。[仕様](RESEARCH_SERIES_RELATIONS.md)。

106-5 P2反映(2026-11-14): `shared_source`で親区間が不足すると、`aliases`で確認済みの派生系列の一致まで消える不具合を修正。試行セット2件・報告20・net10が0になる失敗を先に再現した。元区間から一致を得られない記録は、同じ固定した関係台帳の別名解決でも照合し、確認済みの交差区間・経路と `match_basis:aliases` を保持する。元区間の不足は `resolution_complete:false` と未解決理由に残す。元区間から既に一致を得た記録は従来どおり返し、追加一致との集合を二重計上せず既存net式で再集計する。別名再確認と元区間解決は単一resolverの状態/サポート/探索上限を共有し、上限エラーを隠さない。利用歴の探索/検証件数、試行数/netの非減少、同じsnapshotでの比較、適用期間、撤回前prefixの再現、元区間の追加一致、旧再送結果・保存済みバイト列、MCP応答を検証。旧台帳・記録hash・reuses検査・snapshot形式・上限・STOP条件は変更なし。[仕様](RESEARCH_SERIES_RELATIONS.md)を更新。ビルド成功、関連14ファイル600テスト成功(106-5専用18件、既知のHTTP待受制限1件は除外)。本番登録・コミット・実チャート操作・DOT起動・外部モデル実行・実データのバックテストは未実施。

106-5 別名再確認の作業量修正(2026-11-14): P2対応後のf995737では不一致の記録すべてで別名だけの解決も行い、related10件の合成条件で800/1200記録が作業量上限に達する問題を再現。照会側か記録側の該当系列の元区間解決が完全なら別名一致も元区間比較に含まれるため、その組の別名再確認を省略する。不完全な照会系列と不完全な記録系列の組だけを追加照合し、複数系列の一部が完全でもほかの不完全な組は省略しない。元区間の解決と未解決理由の収集は維持し、別名一致・件数/netの非減少・一意化・STOP・共有上限・異常時停止も維持。600/800/1200記録×完全な側2種の6ケースで修正前の4失敗を確認し、修正後は6件成功。片側完全時の一致と、完全/不完全が混在する複数系列も回帰検証。一時コピーで計数したステップは、元実装f59ce9eが9013/12013/18013、全不一致で再確認するf995737が17426/上限/上限、最適化後が9013/12013/18013。計測項目を公開応答や台帳へ追加せず、上限値・旧記録・再送・reuses検査・snapshot形式は変更しない。ビルド成功、関連14ファイル609テスト成功(106-5専用27件、既知のHTTP待受制限1件は除外)。[仕様](RESEARCH_SERIES_RELATIONS.md)に条件と測定結果を記載。本番登録・コミット・実チャート操作・DOT起動・外部モデル実行・実データのバックテストは未実施。

対象外: ローカルの1分足から日足を作る処理と、研究ごとの検定統計量(週・四半期でまとめたt値、中心の補正など)はMCPに入れない。データが非公開で、規則が研究ごとに異なるため、合成データの検算と一緒に研究側に置く。

## #105 定期分析の取得・照合・配信証跡 (2026-10-21)

**105-3 R3 G2 chain (2026-11-11 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_R3_G2_CHAIN_DESIGN.md); store and readback derived from ES1-ES11 records, CONDITIONAL_DERIVATION, OPEN; nothing adopted.

**105-3 ES11 read (2026-11-10 JST)**: [report](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES11_READ_REPORT.md); executed once, checks passed; edition facts, CONDITIONAL on HES11, OPEN; nothing adopted.

**105-3 ES11 read plan (2026-11-09 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES11_READ_DESIGN.md); Agents clause of ECMA-262 16.0, set from the draft (locator, scope, route, request, HES11); one browser read, not executed; facts only under HES11, OPEN; nothing adopted.

**105-3 ES10 read (2026-11-09 JST)**: [report](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES10_READ_REPORT.md); executed once, checks passed; edition facts, CONDITIONAL on HES10, OPEN; nothing adopted.

**105-3 ES10 read plan (2026-11-09 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES10_READ_DESIGN.md); algorithm conventions clause of ECMA-262 16.0 without its Mathematical Operations part, one browser read, not executed; facts only under HES10, OPEN; nothing adopted.

**105-3 ES9 read (2026-11-09 JST)**: [report](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES9_READ_REPORT.md); executed once, checks passed; edition facts, CONDITIONAL on HES9, OPEN; nothing adopted.

**105-3 ES9 read plan (2026-11-09 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES9_READ_DESIGN.md); Data Blocks clause of ECMA-262 16.0, one browser read, not executed; facts only under HES9, OPEN; nothing adopted.

**105-3 ES8 read (2026-11-09 JST)**: [report](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES8_READ_REPORT.md); executed once, checks passed; edition facts, CONDITIONAL on HES8, OPEN; nothing adopted.

**105-3 ES8 read plan (2026-11-09 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES8_READ_DESIGN.md); ArrayBuffer abstract operations clause of ECMA-262 16.0, one browser read, not executed; facts only under HES8, OPEN; nothing adopted.

**105-3 retention ceiling: 1024 KiB (2026-11-09 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_G2_RETENTION_1024K_DESIGN.md); approved cap1048576/reservation5120; unallocated127616 before charges. No runtime grant.

**105-3 ES7 read (2026-11-09 JST)**: [report](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES7_READ_REPORT.md); executed once, checks passed; edition facts, CONDITIONAL on HES7, OPEN; nothing adopted.

**105-3 ES7 read plan (2026-11-09 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES7_READ_DESIGN.md); type conversion clause of ECMA-262 16.0 without its BigInt parts, one browser read, not executed; facts only under HES7, OPEN; nothing adopted.

**105-3 R3 integer proof draft (2026-11-09 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_R3_INTEGER_PROOF_DESIGN.md); CONDITIONAL_DERIVATION L0-L8 and candidate Z0, OPEN; no runtime proof; nothing adopted.

**105-3 ES6 read (2026-11-09 JST)**: [report](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES6_READ_REPORT.md); executed once, checks passed; edition facts, CONDITIONAL on HES6, OPEN; nothing adopted.

**105-3 ES6 read plan (2026-11-08 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES6_READ_DESIGN.md); Number type clause of ECMA-262 16.0, one browser read, not executed; facts only under HES6, OPEN; nothing adopted.

**105-3 ES5 read (2026-11-08 JST)**: [report](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES5_READ_REPORT.md); executed once, checks passed; edition facts, CONDITIONAL on HES5, OPEN; nothing adopted.

**105-3 ES5 read plan (2026-11-08 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES5_READ_DESIGN.md); mathematical operations clause of ECMA-262 16.0, one browser read, not executed; facts only under HES5, OPEN; nothing adopted.

**105-3 ES4 read (2026-11-08 JST)**: [report](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES4_READ_REPORT.md); executed once, checks passed; edition facts, CONDITIONAL on HES4, OPEN; nothing adopted.

**105-3 ES4 read plan (2026-11-08 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES4_READ_DESIGN.md); numeric types clause of ECMA-262 16.0 without its BigInt parts, one browser read, not executed; facts only under HES4, OPEN; nothing adopted.

**105-3 ES3 read (2026-11-08 JST)**: [report](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES3_READ_REPORT.md); executed once, checks passed; edition facts, CONDITIONAL on HES3, OPEN; nothing adopted.

**105-3 ES3 read plan (2026-11-08 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES3_READ_DESIGN.md); TypedArray exotic objects clause of ECMA-262 16.0, one browser read, not executed; facts only under HES3, OPEN; nothing adopted.

**105-3 ES2 read (2026-11-08 JST)**: [report](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES2_READ_REPORT.md); executed once, checks passed; edition facts, CONDITIONAL on HES2, OPEN; nothing adopted.

**105-3 ES2 read plan (2026-11-08 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES2_READ_DESIGN.md); TypedArray clause of ECMA-262 16.0 without its %TypedArray% parts, one browser read, not executed; facts only under HES2, OPEN; nothing adopted.

**105-3 ES1 correspondence (2026-11-08 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES1_CORRESPONDENCE_DESIGN.md); conditional use: ES1 facts only under assumption HES1, OPEN; no read; nothing adopted.

**105-3 ES1 read (2026-11-08 JST)**: [report](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES1_READ_REPORT.md); executed once, checks passed; edition facts only; STOP on correspondence to 24.18.0; nothing adopted.

**105-3 ES1 read plan (2026-11-08 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ES1_READ_DESIGN.md); ArrayBuffer clause of ECMA-262 16.0, one browser read, not executed; edition facts only; nothing adopted.

**105-3 Release label and representation (2026-11-07 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_RELEASE_REPRESENTATION_DESIGN.md); label Node 24.18.0; owned-byte keys, one fixed arena per response, Float64 integer fields; nothing adopted.

**105-3 Parser policy exception (2026-11-07 JST)**: [record](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_POLICY_EXCEPTION_DESIGN.md); self-written decoder only.

**105-3 Host evidence plan (2026-11-07 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_HOST_EVIDENCE_PLAN_DESIGN.md); evidence classes, premise map, order and gates for host facts; no read or execution; nothing adopted.

**105-3 Adoption package (2026-11-07 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ADOPTION_PACKAGE_DESIGN.md); candidate act answering the package check; nothing adopted; premises OPEN.

**105-3 retention ceiling: 896 KiB (2026-11-07 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_G2_RETENTION_896K_DESIGN.md); approved cap917504/reservation5120; unallocated127360 before charges. No runtime grant.

**105-3 Package criteria (2026-11-07 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_PACKAGE_CRITERIA_DESIGN.md); two user criteria; package not adoptable yet; unused6656 moved; nothing adopted.

**105-3 Object close span (2026-11-07 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_K5_CLOSE_SPAN_DESIGN.md); candidate commit point across yields; unused9216 moved; nothing adopted.

**105-3 Composite amendments (2026-11-07 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_COMPOSITE_AMENDMENTS_DESIGN.md); candidate text for remaining amendments and object close; unused10752 moved; nothing adopted.

**105-3 Wait carry (2026-11-06 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_WCARRY_PROOF_DESIGN.md); post-colon and colon-wait carry under the composite; later-delivery index budget failure criterion decided by user; nothing adopted.

**105-3 Composite route (2026-11-06 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_COMPOSITE_ROUTE_DESIGN.md); user direction, nothing adopted; unused20992 moved.

**105-3 Zphase proof (2026-11-06 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ZPHASE_PROOF_DESIGN.md); clause correspondence, exact-end traces and termination obligations; no route; Zphase OPEN.

**105-3 Zexit proof (2026-11-06 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ZEXIT_PROOF_DESIGN.md); shared release and waiting-state exit table; unused review+stop24064 moved; unallocated ->15360; no route; Zexit OPEN.

**105-3 C4/C5 timing decision (2026-11-06 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_C4_C5_TIMING_TRACE_DESIGN.md); policy B, next nonempty admission; EOF, limit, copy and cancel reasons accepted; no route; no premise closed.

**105-3 route premise proof (2026-11-05 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ROUTE_PREMISE_PROOF_DESIGN.md); documentary; premises and C4/C5 timing OPEN; no route.

**105-3 retention reallocation (2026-11-05 JST)**: [ledger](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_G2_RETENTION_768K_DESIGN.md#unused-reservation-reallocation); unused review+stop34816 moved; unallocated ->37376; RUN2 C18 reason difference accepted; no route; no premise closed.

**105-3 Z/WH RUN2 result (2026-11-05 JST)**: [report](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_ROUTE_COMPARISON_V1_RUN2_REPORT.md); no violation; assumed premises; no route.

**105-3 Z/WH RUN2 preparation (2026-11-05 JST)**: [prepare](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_ROUTE_COMPARISON_V1_RUN2_PREPARE.md); file-reading runner replaces retyped submission; approved6144, unallocated9728 ->3584; attempts0; execution unapproved.

**105-3 Z/WH RUN1 preparation (2026-11-05 JST)**: [prepare](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_ROUTE_COMPARISON_V1_RUN1_PREPARE.md); approved12288, unallocated26112 ->13824. Artifacts/static review only; model runs0; execution unapproved.

**105-3 Z/WH model fix (2026-11-05 JST)**: report schema adds refusal reason/delivery differences, exhausted-input work and pending waits; duplicate key at EOF replaces an exact copy; same 1156 runs. Charges: source 752 (845 to 93), review 1183 (2592 to 1409), integration 386 (771 to 385); consumed 624198/unspent 135770. Static-only; model runs0; no route/runtime grant.

**105-3 Z/WH corrective model preparation (2026-11-05 JST)**: approved21504 more; unallocated47616 ->26112. Source cap20480; new review6144/integration2048/stop1024; old records/result4096 kept. [model](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_ROUTE_COMPARISON_V1.mjs), [review](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_ROUTE_COMPARISON_V1_FIX_REVIEW.md). Static-only; model runs0; no route/runtime grant.

**105-3 Z/WH model preparation (2026-11-05 JST)**: reserved17408 from unallocated65024 ->47616; source8192/result4096/review3072/integration1024/stop1024. Draft oversized; source/result absent; runs0. [review](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_ROUTE_COMPARISON_V1_REVIEW.md), [stop](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_ROUTE_COMPARISON_V1_STOP.md). No route/runtime grant.

**105-3 Z-A design wording fix (2026-11-05 JST)**: source map now names the "inputless" bans that may catch zero-byte advance; restriction wording clarified. Design charge 61 (317 to 256), integration 262 (403 to 141); consumed 593708/unspent 127348. No grant.

**105-3 Z-A normal-pending/exhaustion contract (2026-11-04 JST)**: [plan](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_ZA_NORMAL_PENDING_DESIGN.md); conditional Z-only PARSE_READY auxiliary/release-entry-exit contract; no route/source-clause adoption or runtime grant; W+H comparison stays open.

**105-3 input route comparison fix (2026-11-04 JST)**: Route-Z ranked by single-route scope only; wait-plus-held-delimiter composite recorded as uncompared; no route selected. Design charge 266 (283 to 17), integration 280 (415 to 135); consumed 576697/unspent 119783. No grant.

**105-3 input-exhaustion driver route comparison (2026-11-04 JST)**: [plan](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_INPUT_EXHAUSTION_ROUTE_DESIGN.md); Z/H/W/F comparison and selection gates only; Z first qualification target, not route/phase/B adoption or runtime grant.

**105-3 write/progress design wording fix (2026-11-04 JST)**: lines 59/63 no longer imply value-admission sufficiency or required unconsumed bytes. Design charge 2 (61 to 59), integration 249 (418 to 169); consumed 563537/unspent 112463. No grant.

**105-3 write/progress/index commit consistency (2026-11-04 JST)**: [plan](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_WRITE_CURSOR_COMMIT_DESIGN.md); conditional effect/acknowledgement and final use-authority contract; no host primitive, driver route or B/runtime adoption.

**105-3 768 KiB ceiling design fix (2026-11-04 JST)**: source pins scoped to the baseline commit, since the design's commit extended the prior ceiling document; boundary review named in full. Design charge 32 (200 to 168), integration 296 (452 to 156); consumed 552501/unspent 107115. No grant.

**105-3 retention ceiling: 768 KiB (2026-11-04 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_G2_RETENTION_768K_DESIGN.md); approved cap786432/reservation8192; old3584 preserved, unallocated126464 before charges. No next-design allocation or runtime grant.

**105-3 representation design line 56 fix (2026-11-04 JST)**: that line now calls the boundary design's real-input premise OPEN, not a rule, per its review; boundary design unchanged; that record still pins the pre-fix text. Design charge 89 (131 to 42), integration 328 (443 to 115); consumed 547705/unspent 103719. No grant.

**105-3 colon/input boundary review (2026-11-04 JST)**: [record](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_COLON_INPUT_BOUNDARY_REVIEW.md); P2: real-input premise not derived from sources, zero-byte READY/YIELDED and held-delimiter routes uncompared; representation design line 56 inherits it. Designs unchanged; no route selected. Review charge 3904 (4096 to 192), integration 461 (503 to 42); consumed 547288/unspent 104136. No grant.

**105-3 index representation/reflection (2026-11-04 JST)**: [plan](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_INDEX_REPRESENTATION_REFLECTION_DESIGN.md); conditional vector/key-record/shift/commit design only; no layout/host qualification or B/runtime adoption.

**105-3 index reference target (2026-11-04 JST)**: [plan](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_INDEX_REFERENCE_TARGET_DESIGN.md); KeyAnchor binding/birth obligations only; no layout, node pre-reservation or B/runtime adoption.

**105-3 B colon/input boundary (2026-11-04 JST)**: [plan](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_COLON_INPUT_BOUNDARY_DESIGN.md); operation/pending-phase candidate only; no new operation, B adoption or runtime grant.

**105-3 index-order review fixes (2026-11-04 JST)**: input-end gate now keyed to pending lookup/Idx work or object-close release, A/C boundaries named; post-colon whitespace placed in PB4; index-reference target/edge timing OPEN; S0/S1 marked labels. Design charge 159 (163 to 4), integration 353 (501 to 148); consumed 510820/unspent 91452. No grant.

**105-3 index-order comparison (2026-11-04 JST)**: [plan](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_INDEX_ORDER_SELECTION_DESIGN.md); B is first detailed-design candidate only; qualification and execution remain blocked.

**105-3 uniqueness/index prerequisites (2026-11-04 JST)**: [plan](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_UNIQUENESS_INDEX_PREREQUISITE_DESIGN.md); binding/lifetime/dependency contracts only; no insertion algorithm or runtime grant.

**105-3 key/value state review fixes (2026-11-04 JST)**: review caps renamed review1/review2 so role R1/R2 stay unique; first-create wording; mapping review entry dated. Design charge 16 (116 to 100), integration 290 (501 to 211); consumed 491129/unspent 80423. No grant.

**105-3 key/uniqueness/value states (2026-11-04 JST)**: [plan](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_KEY_VALUE_STATE_DESIGN.md); role transitions/commit points only; index dependencies and proof/runtime gates stay OPEN.

**105-3 event/guard mapping review (2026-11-04 JST)**: [record](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_EVENT_GUARD_MAPPING_REVIEW.md); two documentary reviews, no findings; proof/runtime gates stay OPEN.

**105-3 legal-event/guard mapping (2026-11-04 JST)**: [plan](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_EVENT_GUARD_MAPPING_DESIGN.md); documentary K0-K9 mapping and open boundaries only; no proof/runtime closure.

**105-3 A1-A3 review fixes (2026-11-04 JST)**: K2-K4 atomic note now covers K3; K2/K3 array starts pass depth; M/P/O/I1-I4 marked non-aliases; two entries dated. Design charge 83 (95 to 12), integration 297 (557 to 260); consumed 470264/unspent 72616. No grant.

**105-3 A1-A3 preservation cases (2026-11-04 JST)**: [plan](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_A1_A3_CASE_DESIGN.md); case obligations only; no E03 closure or runtime grant.

**105-3 retention ceiling 640 KiB (2026-11-04 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_G2_RETENTION_640K_DESIGN.md); ceiling655360/guard352, new reservation8192 only; old reservations unchanged; no A1-A3 allocation or runtime grant.

**105-3 A1-A4 preservation design (2026-11-04 JST)**: [plan](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_PRESERVATION_DESIGN.md); conditional invariants only; no runtime grant.

**105-3 E03-A re-review (2026-11-04 JST)**: [record](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_PROOF_REVIEW.md); E03-P2-01 addressed in docs; E03/E05/E06 OPEN; no runtime grant.

**105-3 E03-A proof design (2026-11-04 JST)**: [plan](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_E03_PROOF_DESIGN.md); conditional logical bounds only; no E03/runtime closure or execution grant.

**105-3 parameter inventory review fixes (2026-11-04 JST)**: Ulive/UkeysLive per response, earlier still-retained bytes in Oretained from next begin; blank lines end both tables; M11 cites S38 only; E12 names existing gates. Design charge 130 (133 to 3), integration 327 (528 to 201); consumed 442594/unspent 57790. No grant.

**105-3 decoder parameter/evidence inventory (2026-11-04 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_PARAMETER_EVIDENCE_DESIGN.md); parameter kinds and proof gaps only; existing limits/rules unchanged; no runtime grant.

**105-3 decoder entry dates (2026-11-03 JST)**: the reconciliation design and re-review entries are dated. Review charge 225 (unreserved 290 to 65); consumed 424366/unspent 51442. No grant.

**105-3 decoder re-review record (2026-11-03 JST)**: [record](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_RECONCILIATION_REVIEW.md); mapped clauses addressed in design only; runtime gates open; historical reviews unchanged.

**105-3 decoder reconciliation design (2026-11-03 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_RECONCILIATION_DESIGN.md); counter, terminal cleanup, lookup and allocation revisions; pending re-review; no runtime grant.

**105-3 decoder contract reviews (2026-11-03 JST)**: [counter](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_COUNTER_REVIEW.md), [ownership](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_OWNERSHIP_REVIEW.md) and [capacity/work](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_CAPACITY_WORK_REVIEW.md) review records; open P2s in all three designs; three entries dated. Records (4891) use their design review reserves; this line and the dates charge 643 to review unreserved 933, leaving 290; consumed 400971/unspent 47701. No implementation grant.

**105-3 decoder capacity/work model (2026-11-03 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_CAPACITY_WORK_DESIGN.md); approved documentation/allocation only; model numbers inactive.

**105-3 decoder ownership contract (2026-11-03 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_OWNERSHIP_DESIGN.md); approved ownership/copy design and recording only, no implementation/test grant.

**105-3 decoder counter contract (2026-11-03 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_COUNTER_DESIGN.md); approved design/recording only, no implementation/test grant.

**105-3 G1/G2 retention512K**: [approved ceiling/reservation](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_G2_RETENTION_512K_DESIGN.md); docs only; history/guard preserved, no source/effect grant.

**105-3 decoder input/state review fix (2026-11-03 JST)**: [acceptDelivery limit breach](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_INPUT_STATE_DESIGN.md) refuses before retention; review record linked; npm review2048 reassigned. Review charge 1115. No parsing grant.

**105-3 decoder input/state (2026-11-03 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_INPUT_STATE_DESIGN.md); partial proposal only.

**105-3 G1 ledger and link fixes (2026-11-03 JST)**: [decoder charge record](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_DESIGN.md); [identity-read report](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_NODE_IDENTITY_READ_REPORT.md) and [tag433 report](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_LOSSLESS_TAG433_READ_REPORT.md) linked; four entries dated. Review charge 821 (unreserved 1033 to 212). No search/read grant.

**105-3 bounded JSON decoder proposal (2026-11-03 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_BOUNDED_JSON_DECODER_DESIGN.md); design only, no policy/runtime grant.

**105-3 lossless tag433 scope (2026-11-03 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_LOSSLESS_TAG433_READ_DESIGN.md); allocation/docs only, no read.

**105-3 lossless npm scope (2026-11-03 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_LOSSLESS_NPM_READ_DESIGN.md); allocation/docs only, no read.

**105-3 lossless intake (2026-11-03 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_LOSSLESS_IDENTITY_INTAKE_DESIGN.md); allocation/docs only, no read.

**105-3 Node review fixes (2026-11-03 JST)**: blank line after the [identity-read table](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_NODE_IDENTITY_READ_DESIGN.md) so the HELD paragraph is not a table row; G1-I1 [identity report](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_IDENTITY_SEARCH_REPORT.md) and [review](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_IDENTITY_SEARCH_REVIEW.md) linked; three entries dated. User-approved review charge 577 (unreserved 3658 to 3081); consumed 330844, allocated unspent 61508. No search/read grant.

**105-3 Node identity scope (2026-11-03 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_NODE_IDENTITY_READ_DESIGN.md); allocation/docs only, no read.

**105-3 G1 Node locator (2026-11-03 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_NODE_LOCATOR_DESIGN.md); allocation/docs only, no search.

**105-3 G1 selection (2026-11-03 JST)**: [policy/intake](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_SELECTION_POLICY_DESIGN.md); allocation/docs only, no search.

**105-3 G1-I1 review fix (2026-11-03 JST)**: [possible Rust/runtime blocker](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_IDENTITY_SEARCH_DESIGN.md) recorded; G1-I1 entry dated. Review charge 1520 (unreserved 16378 to 14858); no search grant.

**105-3 G1-I1 (2026-11-03 JST)**: [identity-locator design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_IDENTITY_SEARCH_DESIGN.md); allocation/docs only, no search.

**105-3 G1/G2 link and date fixes (2026-11-03 JST)**: [G2 gap report](NATIVE_BAR_ADMISSION_WORKER_METADATA_G2_GAP_REPORT.md) is now linked, and the G1 intake and locator-search entries are dated. User-approved integration charge 424, not a review addition: unreserved1512 to 1088, main integration remaining 1222; reserves 73/61 preserved; consumed retention 304024. No search/read grant.

**105-3 G1 locator search (2026-11-03 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_LOCATOR_SEARCH_DESIGN.md); documentation only, no search.

**105-3 G1 intake (2026-11-03 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_NOMINATION_INTAKE_DESIGN.md); documentation only, no investigation.

**105-3 G1/G2 review fixes (2026-11-03 JST)**: [parent note](NATIVE_BAR_ADMISSION_WORKER_METADATA_TOOL_QUALIFICATION_DESIGN.md#exit-criteria-and-next-request) on no-commit lines written before commit and the primary-read exception; BACKLOG date added. Review bucket 987; no read grant.

**105-3 Primary-read exception (2026-11-03 JST)**: [design](NATIVE_BAR_ADMISSION_WORKER_METADATA_PRIMARY_READ_EXCEPTION_DESIGN.md); documentation only, no reads.

**105-3 Primary-document planning (2026-11-02 JST)**: [scope and allocation](NATIVE_BAR_ADMISSION_WORKER_METADATA_PRIMARY_DOCUMENT_READ_SCOPE_DESIGN.md). Documentation only; no URL open or search.

**105-3 Auxiliary locator review fixes (2026-11-02 JST)**: [untrusted output](NATIVE_BAR_ADMISSION_WORKER_METADATA_PUBLIC_LOCATOR_AUXILIARY_EXCEPTION_DESIGN.md) and [STOP pointer](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_G2_QUALIFICATION_SCOPE_DESIGN.md). Review bucket 1067; no search grant.

[Auxiliary locator design](NATIVE_BAR_ADMISSION_WORKER_METADATA_PUBLIC_LOCATOR_AUXILIARY_EXCEPTION_DESIGN.md): allocation only; no search.

**105-3 G1/G2 scope design (2026-11-02 JST)**: [nomination/read gate](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_G2_QUALIFICATION_SCOPE_DESIGN.md). Selected artifacts unknown; no source/effect grant.

**105-3 G1/G2 retention extension (2026-11-02 JST)**: [allocation and authority](NATIVE_BAR_ADMISSION_WORKER_METADATA_G1_G2_RETENTION_EXTENSION_DESIGN.md). Cap393216; old notes112/report12/guard352 preserved. Documentation only; no new source/effect approval.

M2a-2B2 [metadata report](NATIVE_BAR_ADMISSION_WORKER_METADATA_LOCATOR_SCREEN_REPORT.md): L01-L03 concordant; no decoder qualified.

**M2a-2B2 文書限定レビュー**: [結果・commit境界](NATIVE_BAR_ADMISSION_WORKER_METADATA_LOCATOR_SCOPE_DESIGN.md#document-only-independent-review-and-commit-boundary)。独立2名とも指摘なし、追記は既存2048枠へ計上。3文書のlocal commitのみ承認、追加source/実操作/pushなし。

**105-3 M2a-2B2 設計 (文書のみ)**: [範囲・予約](NATIVE_BAR_ADMISSION_WORKER_METADATA_LOCATOR_SCOPE_DESIGN.md)。3件未読、保持上限不変。Dot停止・判定/通知不変、実操作/commitなし。

**105-3 B4-C2c-B2-M2a-2B1 既存文書のみの独立レビュー (2026-11-02 JST、読取専用・local commit別承認)**: [レビューとcommit境界](NATIVE_BAR_ADMISSION_WORKER_METADATA_DECLARATION_SCREEN_REPORT.md#document-only-independent-review-and-commit-boundary)。Aがlocator/根拠/役割・承認境界、Bが文書identity/行番号/台帳・cap/privacy・親/backlogを確認し、両名とも文書範囲で修正を要する指摘なし (宣言値・元snapshot/coverageの独立再検証ではない)。Aはbdo22 command (Git5)、Bは18 (Git6)、各source/cache/config読取・新規予約0。Aの省略文書表示は限定再表示で補完、Bのchecker互換性失敗は再実行で解消。親の文書表検査のescape誤りも修正・再確認し、F01/F02を再読しない。既存disk3934729/retained606046/既知論理36326200/保守的予約50193232・消費済み枠を維持。初回調査と後のreview/local commit承認を区別、対象は報告・B設計・親・backlogの4文書のみ。hook/署名/自動Git保守を無効にしたlocal commitを別承認。Dot停止・判定/通知条件・全上限/seal不変、追加source/依存/実parse/接続・実port/時計/timer/build/test/運用子process/native/fixture/署名/実データ/MCP登録/本番有効化/pushなし。次のartifact読取・source予約は別承認。

**105-3 B4-C2c-B2-M2a-2B1 F01/F02宣言テキスト調査 (2026-11-02 JST、承認済み2件のみ)**: `9eb15ed`を基準に[宣言調査報告](NATIVE_BAR_ADMISSION_WORKER_METADATA_DECLARATION_SCREEN_REPORT.md)。2件60506 bytes/1685行を範囲内で前後照合し、R1のhash/identityと一致。保持本文は分割表示・literal locatorを1回の順次passで確認、追加source/installed metadata/entry/binary/URLは追わない。json-schema-traverse 1.0.0、json-schema-typed 8.0.2、zod-to-json-schema 3.25.2の未確認宣言locator3件を残すが、API/JSON字句・重複key/内部費用/実装所在は未知、decoder/runtime未選定、C03-C06等のrole拒否と全9役割の不足は維持。2 disk pass＋retained1passを消費し追加disk121012/retained60506/既知論理1452144、probe予約32を含む全1452176を保持。累計disk3934729/retained606046/既知論理36326200/保守的予約50193232、旧枠や余剰を返さない。変更は報告・B設計・親・backlogの4文書のみ、Dot停止・判定/通知条件・全上限/seal不変。依存取得/追加・実parse/接続・実port/時計/timer/build/test/運用子process/native/fixture/署名/実データ/MCP登録/本番有効化・独立review/commit/pushなし。追加読取は別承認・別予約。

**105-3 B4-C2c-B2-M2a-2B 既存文書のみの独立レビュー (2026-11-02 JST、読取専用・local commit別承認)**: [レビューとcommit境界](NATIVE_BAR_ADMISSION_WORKER_METADATA_DECODER_BOOTSTRAP_EVIDENCE_DESIGN.md#independent-review-and-commit-boundary)。Aがdecoder/bootstrap証拠・artifact/承認境界、Bが現在文書identity/privacy・P01/P02参照・提案/既存台帳・cap・親/backlogを確認し、両名とも修正を要する指摘なし。Aはbdo26 command (Git5)、Bは30 (Git8)。各1回の文書表示省略は限定した文書再読で補完済み、source/cache読取・新規予約は0。既存disk3813717/retained545540/既知論理34874056/保守的予約48741056を維持し、将来1452176/50193232を今回の予約にしない。初回設計の未review/未commitと後のreview・local commit承認を区別。対象は新設計・親・backlogの3文書のみ、hook/署名/自動Git保守を無効にしたlocal commitを別承認。Dot停止・判定/通知条件・全上限/seal不変、追加source/依存/実parse/接続・実port/時計/timer/build/test/運用子process/native/fixture/署名/実データ/MCP登録/本番有効化/pushなし。M2a-2B1等の調査/実行は別承認。

**105-3 B4-C2c-B2-M2a-2B decoder/bootstrap証拠範囲設計 (2026-11-02 JST、既存文書のみ)**: `7cfefef`のprivacy修正を維持し[証拠・artifact・承認境界](NATIVE_BAR_ADMISSION_WORKER_METADATA_DECODER_BOOTSTRAP_EVIDENCE_DESIGN.md)を追加。現在の文書hash5件を束縛し、decoder8項目/bootstrap8項目とexact/未特定artifact6枠を分離。既存C03-C06等のrole拒否は維持、適合decoder/runtimeは選ばない。最初の次回提案M2a-2B1はR1に既出のF01/F02のみtext再確認、宣言locator最大5件/未発見可とし、installed入口やbinary/source treeを追わない。2 disk pass＋1 retained pass、probe込み論理1452176/将来保守的累計50193232は別承認の提案に限定。今回はsource/cached処理/追加予約0、既存disk3813717/retained545540/既知論理34874056/保守的予約48741056を保持。保存先の絶対rootは再掲しない。変更は設計・親・backlogの3文書のみ、Dot停止・判定/通知条件・全上限/seal不変。追加source読取/所在probe・依存取得/追加・実parse/接続・実port/時計/timer/build/test/運用子process/native/fixture/署名/実データ/MCP登録/本番有効化・独立review/commit/pushなし。

**105-3 B4-C2c-B2-M2a 文書のローカルpath除去 (2026-11-02 JST、文書のみ・local commit)**: `429ae7f`のM2a-2設計とM2a-2A報告の各17行目にあった絶対home pathを、pathを伏せた「承認済みの正規local checkout (別clone/worktree/copyは該当しない)」の記述に置換。[M2a-3判定の拘束入力](NATIVE_BAR_ADMISSION_WORKER_METADATA_STATIC_BUNDLE_DECISION.md#bound-control-inputs)の識別情報は`429ae7f`時点の値のまま、修正後のR2/D2の大きさとSHA-256を併記し、判定内の「不変」は同基準時点の記述と注記。R2/D2の他の記述とR1/Mは不変で、証跡・役割・不足群・上限・停止条件の変更なし。`429ae7f`/`b3ec77e`のtreeにはpathが残るが、同じpathは#87以前のlaunchd例で公開済みのため履歴は書き換えない。読取専用の独立review 2名 (privacy範囲/識別情報) のP3指摘7件を反映し、再確認で両名とも指摘なし。依存/取得/実parse/接続/build/test/MCP登録/pushなし。Dot PAUSED。

**105-3 B4-C2c-B2-M2a-3 既存文書のみの独立レビュー (2026-11-02 JST、読取専用・local commit別承認)**: [レビューとcommit境界](NATIVE_BAR_ADMISSION_WORKER_METADATA_STATIC_BUNDLE_DECISION.md#independent-review-and-local-commit-boundary)。Aが9役割/6不足群/根拠/未実行受入案/承認境界、Bが文書hash/overlap・union/来歴/台帳・cap/親・backlogを分担し、両名とも修正を要する指摘なし。Aはbdo28 command (Git5)、Bは20 (Git6、BACKLOG全体のcount-only 1回を含む) で、追加candidate読取/stat/hash・cached処理・source予約は全て0。disk3813717/retained545540/既知論理34874056/保守的予約48741056を維持。初回整理時の未review/未commitと今回のreview・local commit承認を区別して記録。対象は総合判定・親設計・backlogの文書3件のみ、hook/署名/自動Git保守を無効にしたlocal commitを別承認。STATIC_GAPS・Dot停止・判定/通知条件・全上限/seal不変。依存取得/追加・実parse/接続・実port/時計/timer/build/test/運用子process/native/fixture/署名/実データ/MCP登録/本番有効化/pushなし。

**105-3 B4-C2c-B2-M2a-3 静的総合判定・不足一覧 (2026-11-02 JST、既存文書のみ)**: `429ae7f`を基準に[総合判定と不足台帳](NATIVE_BAR_ADMISSION_WORKER_METADATA_STATIC_BUNDLE_DECISION.md)を追加。既存report2件と設計2件の文書identityを束縛し、source snapshotは過去の観測として保持 (追加source読取/stat/hashや再資格確認なし)。9役割はSTATIC_GAPS 4/UNAVAILABLE_SOURCE 4/REQUIRES_SEPARATE_APPROVAL 1で、実行bundleなし。E01解消・17site対応付け・独立review合格をhost/runtime/policy/decoder資格へ昇格しない。decoder、runtime/bootstrap/environment、address/DNS/peer、transport/TLS、clock、authorizationの6不足群と解消証拠・別承認停止、未実行の合成受入案8群を整理。最新台帳disk3813717/retained545540/既知論理34874056/保守的予約48741056を増分0で保持。次は既存文書のみでdecoder/bootstrap証拠scopeを設計するM2a-2Bを提案、追加調査/実装/試験/M2b/M2c/M3以後は別承認。変更は判定文書・親設計・backlogの3件のみ。Dot停止・判定/通知条件・既存上限/seal不変、依存/実parse/接続・実port/時計/timer/build/子process/native/fixture/署名/実データ/MCP登録/本番有効化・独立review/commit/pushなし。

**105-3 B4-C2c-B2-M2a-2A 独立レビュー (2026-11-02 JST、読取専用・local commit別承認)**: [レビューと台帳](NATIVE_BAR_ADMISSION_WORKER_METADATA_CLOSURE_PROFILE_REPORT.md#independent-review-and-commit-boundary)。Aが10件のsource根拠、Bが文書/9役割/来歴/予算を分担し、最終結果は両名とも指摘なし。Aは表示省略で一旦承認保留、追加memory passを別予約し、disk再読なしで2686行の全coverageを補完。省略2passも課金を保持し、Aはdisk109108 bytes＋retained327324、Bはsource0。親の最終10件snapshot/561件保護hash/Dot PAUSED・設定全文hash一致。レビュー追加known read425724/retained327324/論理6024384、累計disk3813717/retained545540/既知論理34874056、保守的予約48741056を保持 (旧枠/未使用sizeを流用しない)。対象は報告・設計2・backlogのMarkdown4件のみ、hook/署名/自動Git保守を無効にしたlocal commitを別承認。STATIC_GAPS・判定/通知条件・全上限/seal不変。依存取得/追加・実parse/接続・実port/時計/timer/build/test/運用子process/native/fixture/署名/実データ/MCP登録/本番有効化/pushなし。

**105-3 B4-C2c-B2-M2a-2A 限定静的closure・副作用調査 (2026-11-02 JST、source textと文書のみ)**: `27f052d`と承認済み未commit設計を基準に[調査報告](NATIVE_BAR_ADMISSION_WORKER_METADATA_CLOSURE_PROFILE_REPORT.md)。既読F07-F15は全identity/content一致、追加F22は3719 bytes/95行で参照先は既読F13だけ。10件109108 bytesを前後snapshot、17のliteral require site/16 caller-target組を明示し新pathへ拡張しない。module読込時のアドレスparse/構築、F22の定義と後のregex生成を分離し、host/helper/builtin/可変receiver・raw入力の費用/policy/decoderなど既存9役割の不足を残す (`STATIC_GAPS`、実行資格なし)。台帳は2 disk readと2 retained-text処理pass＋保護hash重複を計上し、累計read3387993 bytes/既知論理charge28849672、保守的予約42716512を保持。4 source-pass枠を割当済みとし追加review readは別予約。文書4件のみ、Dot PAUSED・設定全文hash/既存保護hash・判定/通知条件・既存上限/seal維持。依存取得/追加・実parse/接続/実port/時計/timer/build/test/子process/native/fixture/署名/実データ/MCP登録/本番有効化/commit/pushなし。独立レビュー未実施。

**105-3 B4-C2c-B2-M2a-2 静的closure・副作用profileの詳細設計 (2026-11-02 JST、文書のみ)**: `27f052d`を基準に[追加scope・承認境界](NATIVE_BAR_ADMISSION_WORKER_METADATA_CLOSURE_PROFILE_DESIGN.md)を追加。最初のM2a-2Aは既読F07-F15の9件再確認と、未probeの`ip-address/dist/v6/regular-expressions.js`候補F22の1件のみを提案 (存在/bytes/hashは未知、今回本文は開かない)。新たな参照先/動的load/identity差異では追跡せず停止。entry/initializer/getter/関数呼出/errorを分け、局所source subgraphとruntime/native closure・公開IP policy・実行資格を区別する。除外済みJSON候補の依存treeは再調査せず、decoder/runtime/bootstrap/DNS/TLS/clock/environment/authority不足を維持。既存台帳とreview予約を保持し、設計時の保護hash重複readも計上、次回は10path・4read/file・F22最大256KiBとgrowth probe込みの限定予約を別承認で提案。3文書のみ、追加source調査/依存/実parse/接続・実port/時計/timer/build/test/子process/native/fixture/署名/実データ/MCP登録/本番有効化/commit/pushなし。Dot PAUSED・判定/通知条件・既存上限/seal不変。

**105-3 B4-C2c-B2-M2a-1 独立レビュー (2026-11-02 JST、文書のみ・local commit別承認)**: [レビューと台帳](NATIVE_BAR_ADMISSION_WORKER_METADATA_TOOL_INVENTORY.md#independent-review-and-commit-boundary)。読取専用2名がsource根拠/initializerと関数呼出時の区別/未承認参照、および来歴/7候補/9役割/範囲/予算算術を分担し、両名とも修正を要する指摘なし。親の開始・終了21件snapshotと561件保護hash、Dot PAUSED/設定全文hashは一致。初回台帳を維持し、親の追加read714068 bytes、Aの313505 bytes、Bの候補read0を加算し、累計known2754761 bytes/論理charge22038088。両担当予約を全て残す保守的割当27635008も既存上限内。台帳の未知/余剰予算を実行権限へ昇格しない。初回inventoryとその後のreview/commit承認を文書上区別。commit対象は報告・設計・backlogの3ファイルのみ、hook/署名/自動Git保守なし。判定/通知条件と全seal/上限不変、Dot停止維持。依存取得/追加・実parse/接続・実port/時計/timer・build/test/子process/native-store/fixture/署名/実データ/MCP登録/本番有効化/pushなし。decoder未特定と追加scopeの承認停止は維持。

**105-3 B4-C2c-B2-M2a-1 限定ローカル調査・採否不足表 (2026-11-02 JST、source textのみ)**: `c3b5607`を基準に[21ファイルの識別情報・採否・9役割の不足表](NATIVE_BAR_ADMISSION_WORKER_METADATA_TOOL_INVENTORY.md)を追加。承認済み21件253280 bytesをread-only/no-followで読み、親component/通常file/link数・前後identity・SHA-256を照合。installed/lock宣言はip-address 10.7.4、ipaddr.js 1.9.1、body-parser 2.4.0、AJV 8.20.0で一致するが、上流・package全体・実行資格の証明に昇格しない。7候補roleのうちip-addressは構文/範囲処理の追加静的調査候補のみ。generic ipaddr gate、body-parser JSON、AJV JTD codegen、AST wrapper、canonical-record decode、汎用boundedResponseは要求roleとして採用せず。ip-addressの未承認regular-expressions参照、metadata decoder未特定、runtime/bootstrap/DNS/TLS/clock/environment/authorizationなどの不足を残し、closureを辿らず停止。残予算は追加path/読込/実行の権限ではない。変更は報告・設計・backlogのMarkdown3件のみ。依存/実parse/接続・実port/時計/timer/build/子process/native-store/fixture/署名/実データ/MCP登録/本番有効化/test/commit/pushなし。Dot PAUSED・判定/通知条件・既存上限不変。

**105-3 B4-C2c-B2-M2a commitレビュー訂正 (2026-11-02 JST、文書のみ)**: `9cdd834`を照合し、[訂正](NATIVE_BAR_ADMISSION_WORKER_METADATA_TOOL_QUALIFICATION_DESIGN.md#m2a-commit-review-correction)。Node `>=22`・直接依存zod・`ip-address`はoverride (`^10.7.1`)、lockとinstall済みmetadataは`ip-address 10.7.4`、install済みmetadataのみ`sideEffects: false`、lockに`ipaddr.js 1.9.1`、`ipv4.js`のmodule読込時の`Address4`構築と`isGlobal`の特殊用途表依存、body-parserのJSON.parse、AJV JTDのコード生成、seed 21ファイル253280バイトを確認 (引用したpackage fileは文面のみ、レビュー自身はimportしない)。リンク/空白/ASCII良好 (文書検査・編集は`/usr/bin/python3 -I -B`、レビュー担当の読取検査は`python3 -I -B`で`/usr/local/bin/python3`)、`git archive`複製で`build:package`成功・全unit 6373/6375 (Node 24/20、失敗0・cancelled 0・既存skip 2)。`9cdd834`自体はP1/P2なし。P3: 範囲段落の「commitなし」に対し、状態行と範囲段落に別途承認された`9cdd834`のcommitを明記し、末尾の検証文2つを設計段階の記述に限定、範囲段落・基準の注記・検証節から実行済み確認は訂正節を参照。訂正案へのレビュー2名のP3 (lockに`sideEffects`がない点、実行済み確認との矛盾、親docの1文、BACKLOGの記述、M1との比較、interpreter経路を含む実行内容の一覧) も訂正節に記録して反映。slice・21ファイル一覧・上限・証跡状態・停止条件は不変。依存/取得/実parse/接続/push・MCP登録なし。Dot PAUSED。

**105-3 B4-C2c-B2-M2a 信頼済みツール選定・静的資格確認の詳細設計 (2026-11-02 JST、文書のみ)**: `794aa94`を基準に[実施範囲・承認境界](NATIVE_BAR_ADMISSION_WORKER_METADATA_TOOL_QUALIFICATION_DESIGN.md)を追加。runtime/bootstrap・decoder・address/DNS/TLS・clock・environment/authorizationを分離し、存在/宣言一致/静的適合を実行資格へ昇格しない。Node core HTTP/1.1は候補family止まり、既存ip-address 10.7.4は構文/範囲処理の候補でinitializer内parse・policy表・mapped扱いの未確認を残す。JSON.parse/body-parser・AJV codegen・既存AST wrapperは要求decoderとして採用せず、限定調査で適合decoder未特定なら停止。最初のM2a-1は明示21ファイルのローカルtext inventoryと採否/不足表のみ。M2a-2 closure/副作用profile、M2a-3静的束の判定、追加path/binary・新tool取得・M2b接続・M2c parse/initializer・fresh process・M3以後は別承認。新しい静的監査用file/byte/report上限は提案に限定し、M1や既存runtime/判定/通知条件は変更しない。今回はMarkdown3ファイル、公開仕様文書とlocal sourceの読取・保護hash確認のみ。依存/実parse/接続・実port/時計/timer/build/子process/native/fixture/署名/実データ・MCP登録/本番有効化・test/suite・commit/pushなし。Dot PAUSED・設定全文hash維持。

**105-3 B4-C2c-B2-M1 commitレビュー訂正 (2026-11-02 JST、試験1ファイル・文書、helper不変・実操作なし)**: `a21fc29`をコードと照合し、[訂正](NATIVE_BAR_ADMISSION_WORKER_METADATA_ACQUISITION_DESIGN.md#m1-commit-review-correction)。helperの判定誤りはなく、`f81c6bb`のroot after対策も維持 (Node 20含む全条件で成功)。P2: 独立変異365件中behavior検出は164件だけで、前requestのclose前の開始、承認期限後の終了、JSON文法/mediaが不明な応答の採用、npmの404、presentなrefの404、応答kind不一致、再確認を欠く最終batchのFINAL到達、閉じていない最終graphのpreflight通過、64byteでない`sha512-AAAA`のpin提案、text buffer下限、親のないobject nodeの12件で不整合入力が通ることを確認。`absent_data`は未試験、strict object 22個中20個と固定値・enum・上下限に厳密invalid試験なし。memory試験を228→313件 (単一gate trial 25→71、厳密invalid 108件)、空planのblocker重複除去も確認。同じ365変異のbehavior検出は164→338、レビュー指摘用の追加10変異は全て検出、残る27件は同等 (うち2件は拒否済み入力の拒否コードのみ変化) または静的検出のみ。build:package後に関連35ファイル2848件をNode 24×3・linux/win32偽装・Node 20/26・isolation=none・CRLFで全成功、全unitは6373 of 6375 (Node 24/20、失敗0・cancelled 0・既存skip 2)。読み取り専用2名の初回P2 3件 (不完全な404、JSON byte数の不明、計画段階の曖昧commit) とP3群を再現・修正し、両名の最終確認で残る指摘なし。Dot PAUSED・上限・B2-A/B1・seal不変。依存/取得/実parse/接続/push・MCP登録なし。

**105-3 B4-C2c-B2-M1 独立レビュー修正 (2026-11-02 JST、再レビュー完了・local commit承認済み)**: [レビュー記録](NATIVE_BAR_ADMISSION_WORKER_METADATA_ACQUISITION_DESIGN.md#m1-independent-review)。読取専用2名のP2計5件をguard内のred試験で再現し修正。既知wireを総workへ結合し、body未知時のparsed bytesを下限へ保持、phaseをrequest経過内へ束縛。未列挙usageの取りこぼしと未知成分の重複計上は、種類別wire slackのbody専用/header専用/共有を区別した最小下限計算へ整理し、固定overhead流用・共有領域の二重利用・別kindへの借用を防止。25組の独立総当たり照合と制約別変異を追加。両名の最終確認で残る指摘なし。親の最終再実行は新規228+15と既存816の計1059件が成功 (失敗/cancel/skip 0、gate/constraint対照25)。保護対象558ファイルhashとDot PAUSED/設定全文hashは開始時と一致。対象はhelper1/試験2/設計・backlog3の6ファイルのみ、hook/署名/自動Git保守なしでlocal commit。依存/実parse/接続・実port/時計/timer/build/子process/native/fixture/署名/実データ/MCP登録/本番有効化/pushなし。判定/通知条件・既存上限不変。次のM2a資格確認と以後の実操作は別承認。

**105-3 B4-C2c-B2-M1 純粋契約・状態モデル・容量計算 (2026-11-02 JST、実装・合成試験、独立レビュー待ち)**: [実装結果](NATIVE_BAR_ADMISSION_WORKER_METADATA_ACQUISITION_DESIGN.md#m1-implementation-and-verification)。helper1/試験2を追加し、固定tuple・初期6URL・正確な親付きobject計画・最終再確認・計画/前証跡/承認要約の束縛・部分観測/停止状態・種類別max合算・未知値の下限・同時メモリ/費用をメモリ内で照合。後続URL提案は権限なし、全て架空要約で実資格・pin凍結・実データ証明へ昇格しない。親子順序、過去rootの背後の循環、完了不明時の既知JSON超過、未列挙tagと新規hopの共通上限をred試験後に補正。新規181+15、既存B2-A 400+15/B1 391+10の計1012件が成功 (失敗/cancel/skip 0)。単一gate試験17件、LF/CRLFの副作用/guard削除/遅延await対照あり。既存558ファイルhashとDot PAUSED/設定全文hashが開始時と一致。既存上限・判定/通知条件・runtime入口は不変。依存取得/追加・実parse・接続・実port/時計/timer・build/子process/native/fixture/署名/実データ・MCP登録/本番有効化・commit/pushなし。次はM1独立レビュー、M2資格と以後の実操作は別承認。

**105-3 B4-C2c-B2-M メタデータ取得の詳細設計 (2026-11-02 JST、文書のみ)**: `f81c6bb`を基準に[実施範囲・承認境界](NATIVE_BAR_ADMISSION_WORKER_METADATA_ACQUISITION_DESIGN.md)を追加。固定2versionのnpm metadataと固定2repoのbare/v tag ref計6URLだけを初期候補にし、応答由来のtag/commit URLは正確な一覧を提示して別承認で停止。探索をまたいでraw証拠や経過時間を引き継いだ扱いにせず、最終観測は全URL承認後の新しい1回で初期6・tag最大8・commit2・再確認6の最大22試行/16URL、body各512KiB/計8MiBを提案。送信先IP/再解決/TLS・最小bootstrap環境・実時計/参照timer・HTTP完了/中止・重複keyを拒むstrict metadata decoderは実行前の別資格/承認が必要とし、既存汎用fetch/JSON.parseやB2-Aのsynthetic印を実資格へ昇格しない。memory-only/保存なし、pin凍結・tarball/source取得・依存追加は分離。最初の推奨はM1の純粋な計画/来歴/状態/容量契約と架空要約試験のみ。今回はMarkdown3ファイルと公開仕様文書の閲覧・読取検証だけで、取得/依存/実parse/接続コード/実port/時計/timer/build/子process/native/fixture/署名/実データ/MCP登録/本番有効化・suite・commit/pushなし。Dot PAUSED・判定/通知条件・既存上限は不変。

**105-3 B4-C2c-B2-A commitレビュー訂正 (2026-11-02 JST、試験2ファイル・文書、helper不変・実操作なし)**: `85f7b75`をコードと照合し、[訂正](NATIVE_BAR_ADMISSION_WORKER_PARSER_DEPENDENCY_AUDIT_DESIGN.md#b2-a-commit-review-correction)。helperの判定誤りはなし (到達可能な全拒否コードを確認)。P1: 試験登録の後にtop-level awaitがあり、Node 20では既登録試験の完了時にroot `after`がguardを戻すため、必須sink/JSON parse確認2件が失敗し、後続のtrialもguardなしで実行された。root `after`の規則はNode 24/26も同じだが、初回importがevent loopへ戻らないため成功。CI(ubuntu)のNode 22で失敗するかはloader次第で未確認 (未導入)。実装時の`--test-isolation=none`では発現しない。import群を最初の試験の前へ移し、境界試験でtest登録以後のtop-level await (`for await`/`await using`含む) を拒否 (挿入control 5件、LF/CRLF)。P2: 到達可能な拒否11件と重複検査6件に試験がなく、独立変異397件中behaviorで検出は159件だけ。URL許可の別host/port/fragment/packument/別commit、隠れmemberを含む「完全」inventory、重複mappingで未対応fileを隠す、監査行の重複/欠落、entry pinとentry fileの非結合 (fixtureのdigestが全て同一)、承認集合外のmapping URL、不完全bodyでのarchive段階、重複で欠けたlock entry、URL集合/memory予算の計画非結合の16件で段階が進むことを確認。fixtureをpackage別entry digestにし、memory試験を208→400件 (単一gate trial 44→148、厳密invalid 103件) に増補。同じ397変異のbehavior検出は159→373、レビュー指摘用の追加17変異は全て検出、残る24件は到達不能・同一/別コードで後段拒否・定数・静的検出のみ。 関連33ファイル2520件はNode 24×3・linux/win32偽装・Node 20/26・isolation=none・CRLFで全成功、全unitは6045/6047 (Node 24/20、失敗0・cancelled 0・既存skip 2)。 読み取り専用2名の初回P2 4件 (fixture変更で無効化されたentry package検査、layout計画結合2件、path欠落source URL、Node 22失敗推定の根拠誤り) とP3群を再現・修正し、両名の最終確認で残る指摘なし。 Dot PAUSED・上限・B1・seal不変。依存/取得/実parse/接続/push・MCP登録なし。

**105-3 B4-C2c-B2-A 独立レビュー修正 (2026-11-02 JST、最終差分レビュー完了・commit承認済み)**: 読み取り専用2名で[初回6件・差分2件のP2を確認・修正](NATIVE_BAR_ADMISSION_WORKER_PARSER_DEPENDENCY_AUDIT_DESIGN.md#b2-a-independent-review)。両packageのmetadata根拠、取得URL集合に両tarballがあることを進行条件に追加。未列挙の既知regular件数をheader/decoded・source応答数・inspection下限へ保持し、logical件数との矛盾は拒否。応答側の圧縮量を同時メモリへmaxで結合し重複加算を防止。応答件数は種類別maxの合計で上限を照合。count不足だけを変えた試験で別のbyte不足による検出を分離。追加9件は修正前失敗/修正後成功、判定除去等7件も追加。親の隣接確認で列挙済directory+未列挙regularの下限を加算へ修正し、その新しい下限にも1024件の上限が必要との差分P2を修正 (768+256は受理、769+256は拒否)。さらに両packageのpin観測にstatic段階の来歴が必要との差分P2を修正し、通常の進行・前証跡からの再開の両方で確認。新行動208+境界15、既存B1 391+10の計624件を親が最終再実行して成功 (失敗/cancel/skip 0、判定変異44)。両担当とも最終差分に残る指摘なし。保護対象245ファイルの内容hash、Dot PAUSED/設定全文hashは開始時と一致。ローカルcommit対象はhelper1/試験2/文書2の5ファイルのみ、hook/署名/自動Git保守は実行しない。依存取得/追加・実parse/接続・実port/時計/timer・build/子process/native/fixture/署名/実データ・MCP登録/本番有効化/pushなし。判定/通知条件・既存上限は不変。

**105-3 B4-C2c-B2-A 純粋契約・メモリ内試験 (2026-11-02 JST、未commit・独立レビュー前)**: `c257abf`を基準に[実装結果と限界](NATIVE_BAR_ADMISSION_WORKER_PARSER_DEPENDENCY_AUDIT_DESIGN.md#b2-a-implementation)を追記。新helper 1・試験2・文書2のみ。固定tuple/URL、期待pinと観測の分離、基準/前証跡/段階/時計/道具/予算/差分へ結び付く計画、段階順・期限・再利用・停止後の再開拒否を架空要約で照合。ASCIIの限定member分類、全件source mapping・entry所属・監査10行・graph/初期化提案、6箇所だけのlock差分と別の配置要約、未知を残す容量/費用下限・重複加算回避を追加。statelessな供給データ照合であり、署名/本人承認/時計/実bytes/保存/依存追加/配置/実行権限は一切証明・発行しない。新183+境界15、既存B1 391+10の計599件成功(失敗/cancel/skip 0)、単一判定除去34・静的効果変異11・authority/定数6・guard削除9を含む。各試験をmain threadで個別実行、npm/full suite/buildなし。依存/metadata/archive/source取得・候補import/実record parse・接続・実port/時計/timer・子process/native/fixture/署名/実データ・MCP登録/本番有効化・commit/pushなし。Dot PAUSED・設定全文hash・既存上限・判定/通知条件は不変。次は独立レビュー、実取得等は各段階の別承認が必要。

**105-3 B4-C2c-B2 commitレビュー訂正 (2026-11-02 JST、文書のみ)**: `a637266`を照合。リポジトリ事実・B1 `7970b9b`との整合・上限算術・リンク/空白は正しく、`git archive`複製で`build:package`成功、全unit 5630/5632 (Node 24/20、失敗0・cancelled 0・既存skip 2)。文書検査・編集は標準入力またはscratchのscriptから`/usr/bin/python3 -I -B`で、Python挙動の確認はscratch内で`env -i`により実行 (tar/archive入力なし)。`a637266`自体はP1/P2なし (訂正案のレビューでP2 2件: 実行確認一覧の漏れ、`PYTHON*`以外の環境変数がstartupに届く点。いずれも訂正)。P3 3件を[B2設計](NATIVE_BAR_ADMISSION_WORKER_PARSER_DEPENDENCY_AUDIT_DESIGN.md#c2c-b2-commit-review-correction)で訂正: Python検査器は固定したinterpreterの実行pathから`-I -B`(と承認profileが名指すflagだけ)で起動し、素の`python3`によるPATH探索やlauncher shimは使わない (`-I`で`PYTHON*`とscript/current dirによる`tarfile`/`zlib`差し替え、user siteの`.pth`/`usercustomize`実行を防ぎ、`-B`で`__pycache__`書込みを防ぐ。`-I`が無視するのは`PYTHON*`だけなので最小環境とtar名のencodingを固定し、標準library・`lib-dynload`と連結library・既存bytecode・`site`が読むものは未資格の初期化closureに残す)、`prepack`の実targetは`npm run build:package`、範囲段落の「commitなし」を`a637266`の別承認commitに整合し、範囲段落と末尾の検証段落を設計段階の記述に限定して実行済み確認は訂正節を参照。parser設計のB2要約に1文追記。slice・承認行・上限・B2-A推奨・停止条件は不変。interpreterの資格付与・検査器の実行・外部network・依存取得・install/pack/publish・実parse・push・MCP登録なし。Dot PAUSED。

**105-3 B4-C2c-B2 依存取得・版固定・静的監査の詳細設計 (2026-11-02 JST、文書のみ)**: `7970b9b`を基準に[実施範囲・承認境界](NATIVE_BAR_ADMISSION_WORKER_PARSER_DEPENDENCY_AUDIT_DESIGN.md)を追加。固定評価tupleは不変。metadata観測→userが期待pinを固定→opaque archive取得→メモリ内静的監査→任意の証跡保存→root devDependency/lock宣言→配置を別承認に分離。取得に伴うHTTPS/DNS/TLS/時計・timeoutも暗黙許可せず、npm/Git取得CLI・script・子process・候補importは使わない。hash一致とpublisher真正性、tagとimmutable commit、lock宣言と実配置/loader証明を区別。解凍前のbyte cap、メモリ内tar検査・regular file限定・リンク/alias拒否、全inventory/source/graph/effect、限定lock diff、保存先/ACL/片付け、中止条件を具体化。trusted inspectorの実体/初期化/進捗・保存橋等は未資格として停止条件を残す。最初の推奨sliceはB2-Aの純粋計画/証跡/容量契約と架空要約試験だけ。今回は文書3ファイルのみ、依存/metadata/archive/source payloadの取得・追加・実parse/接続・実port/時計/timer/build/子process/native/fixture/署名/実データ・MCP登録/本番有効化・suite/commit/pushなし。Dot PAUSED・設定全文hash・判定/通知条件・既存上限不変。

**105-3 B4-C2c-B1 commitレビュー訂正 (2026-11-01 JST、helper 1規則・試験1ファイル・文書、実操作なし)**: `2d981f0`を[コードと照合](NATIVE_BAR_ADMISSION_WORKER_PARSER_ACCEPTANCE_DESIGN.md#c2c-b1-commit-review-correction)。関連31ファイル2012件(Node 24で3回、linux/win32偽装、Node 20.19.6/26.12.1、isolation=none、CRLF)と全unit 5539件(成功5537、失敗0、cancelled 0、既存skip 2)をNode 24/20で再現し、helperの算術に誤りなし(probeした判定はすべて意図した拒否コード/blocker、blocker最大55件でも診断はprobe例で3900〜4085/16384 bytes、work単位に上限がないので最大値は未証明)。P2(試験): 行動試験のない生きた判定11件(外す・緩めても行動試験はすべて通過、うち4件はtrialが検索文字列の消失かtrial自身のno-opでのみ失敗)。closureのstate(unavailable/refused)と`all_edges_enumerated: false`、SRIの正規表記(invalid一覧はintegrityだけを変えるため不一致拒否が先に出て、`/cc4(?:a|c2cb1)_/`がそのコードを受理)、source boundのbinding先(fixtureの2 packageが同じentry digestでstream-chain側との照合も通過)、256を超える個数でのstack/batch bytesとsteps下限、token work下限がstepsとbatch個数のどちらを使うかと断片の切り上げ(1/4194303 byteは受理の対照だけで下限未満の部分断片は未試験)。P3: memoryのphase数・files≥1・追加pass≤64・license固定値・SRIの正規表現を緩めても検出なし、record≥1はtrialの検索文字列消失でのみ検出(phase数が緩むとfeed phaseなしでsource下限が丸ごと消える)。P3(helper): stream-jsonとstream-chainが同じtarball integrity/commit/package tree digestを名乗れ、fixtureも全package欄が同じdigest(共有entry digestがbinding先の穴を隠しており、塞ぐのは新規則ではなくfixture変更)。P3(文書): Status行がuncommittedのまま。独立変異167件中140件のみ行動試験で検出(当初の142件はmap keyを改名した7件が完全対照を壊すだけで落ちた分を含み、削除変異に訂正)。訂正: helperに1規則。2 packageでintegrity/commit/files_sha256が供給値・期待値のいずれかで一致したら拒否(`package_identity_alias`、export map/entryは正当に一致しうるので比較せず受理の対照を追加、source boundはstream-jsonのentryに名前で結合)。試験298→391件: fixtureはpackageごとに別digest(stream-jsonのentryがsource boundのpin)、判定ごとの30件に試験とその判定だけを外す/緩めるtrial(closure state/edge、両packageのSRI正規表記を両側・期待値のみ・供給値のみ、binding先を名前で位置ではなく、scalar/canonical windowのmemory下限、既知側の床超過で未知側の超過を相殺しない0下限、個数下限3件、token下限の2入力と1/257 byteの切り上げ、alias 9件)、費用不明時のtoken work既知下限の切り上げにtrial1件、個数1000で整合する対照・257 byte record・共有export map/entry digest・package逆順の対照、invalid一覧は`cc4a_invalid_input`を照合しphase欠落/過剰・files 0/257・record 0・65 pass・BSD以外・SRIのpadding誤り・短縮commit・別builtin・別schema id・work modeの欠落/過剰・未知のphase/mode/group名・negative件数0/129・大文字digest・未試験だった入れ子strict object 9種への未知keyを追加、未提供のpackage/package state/closure/initializer/状態の試験は自分のblockerを照合、両packageが出すblockerは1回だけ。修正前のhelperでは新しいalias試験9件とそのtrial 9件だけが失敗。行動trial 31→62、静的24・guard削除対照9は不変、両helperに適用できる独立変異192件(上の167件とレビュー中の追加25件)の行動検出は140→185件(新規則の9件を含め201件中194件)、残る7件は同値3件・後段の判定が別コードで拒否する3件・静的試験で検出1件。関連31ファイル2105件が全条件(CRLF含む)で成功、全unit 5632件(成功5630、失敗0、cancelled 0、既存skip 2)をNode 24/20で確認。読み取り専用2名(試験/helper・文書で分担)のレビューで、試験側はP2 4件(位置でのbinding、scalar/canonical windowのmemory下限、closure builtin固定値、期待値不明時の供給側SRI表記)とP3 4件、helper・文書側はP1/P2なし(alias 48変種と残る同値3件を入力格子で確認)で文書表現のP3 6件。すべて再現して上記のとおり訂正。差分再レビューで試験側は8件の解消を確認し追加のP2 2件(0下限、work mode数)とP3 3件(nullable digestの形式、strict object 9種の未知key、blockerの重複除去)、helper・文書側は全件数を再現し表現のP3 2件、いずれも訂正。次の差分再レビューで両名が独立にphase/work mode/acceptance groupの名前enumの未試験(P2)を、試験側はnegative件数の範囲(P3)も指摘し、追加して同じ水準の残りなし。最終確認で両名とも残る指摘なし。診断2332/3273・架空2304/0は不変。上限・C2c-A・共有helper・worker・封印・判定/通知条件は不変、Dot PAUSED、push・依存/parser/接続・実port/時計/timer・子process/native/fixture/署名/実データ・MCP登録/本番有効化なし。

**105-3 B4-C2c-B1 commit承認 (2026-11-01 JST)**: 修正・独立再レビュー済みのhelper1/test2/文書3の6ファイルのみcommitを承認。[記録](NATIVE_BAR_ADMISSION_WORKER_PARSER_ACCEPTANCE_DESIGN.md)。直前に14ファイル1349件のメモリ内試験を再実行し成功。下の「未コミット」は承認前の記録。push・本番反映・禁止操作は対象外、Dot PAUSED・判定/通知条件不変。

**105-3 B4-C2c-B1 独立レビュー7件・再レビュー追加1件の訂正 (2026-11-01 JST、メモリ内のみ)**: [P2 6件/P3 2件の修正・試験記録](NATIVE_BAR_ADMISSION_WORKER_PARSER_ACCEPTANCE_DESIGN.md#c2c-b1-independent-review-corrections)。mode間の共通recordサイズを要求。null配置でもsource floorからretained/transientの必要下限を推定し、両方未知ならjoint floorを1回だけ計上、別domain上限から確実な最低量だけ導く。既知超過は拒否し、complete値はnullのまま、正のtransientのoverlap blockerを維持。未知cardinalityでも256の既知最低量を失わず、byte/work/容量の矛盾を拒否。JSON別表記はASTでnamespaceを拒否し、import前にparseのsafe sentinel/禁止guardを登録、負例probeはstubだけで実parseなし。record上限は両mode/費用が整合する対照でschema固有拒否を検証。mode別helper nullと全phase/domain/componentの54種nullを試験し、旧210件をすり抜けた3規則の変異も検出。再レビューで追加指摘されたnull費用時の既知work下限消失も、6件の失敗再現後に訂正。新298/10と既存12ファイル1041、計14ファイル1349件成功、fail/cancel/skip/TODO 0。行動変異31、静的24、guard削除対照9。診断サンプル2332/3273(16384以内)、架空standalone2304/0は実heap証明ではない。2名とも最終再レビューで残る指摘なし、未コミット。Dot PAUSED・既存worker/共有helper/依存/上限/設定/封印・判定/通知条件不変。parser取得/追加/import/実parse/接続、実port/時計/timer/build/子process/native/fixture/署名/実データ・MCP登録/本番有効化・commit/pushなし。下の1255件等は初期実装時点の記録。

**105-3 B4-C2c-B1 純粋pin・受入計画契約と結果追記 (2026-11-01 JST、メモリ内のみ)**: `c934aa2`基準の[実装・検証記録](NATIVE_BAR_ADMISSION_WORKER_PARSER_ACCEPTANCE_DESIGN.md#c2c-b1-implementation-and-memory-verification)。純粋helper1/test2、公開はplan/capacityの2関数。固定tuple/entry/options、SRIの正規表記・commit/file/export/entry/graph/lockの供給要約、初期化の効果/判断/readiness/decoder結果、12受入groupの状態/件数を区別。要約一致は実package検証や実parser試験成功ではなく、常にNOT_RUN・runtime unavailable・実行/proof/署名等false。初期化closureとpin graph、source boundとparser entryを直接照合し、未知の容量/費用はnull・blocker、既知超過は未知値並存でも拒否。C2a単一record hashと追加pass/subset/初期化を24 startsで区別し、standalone容量とC2a transient重複を分離、`transient_overlap_unproven`は解除しない。自己確認で直接bindingと非ゼロ処理量に矛盾する要約の7件を失敗再現後に訂正、対照付き行動変異20件・静的18件・guard削除対照7件。中断後の追記時にも再実行し、新210/4、既存12ファイル1041、計14ファイル1255件成功、fail/cancel/skip/TODO 0。サンプル診断2297/3238 bytes(16384上限)、架空standalone retained/transient 2304/0は実heap・最大値証明ではない。今回の追記では試験末尾の余分な空行1行だけ整形し、helper実装・試験動作/検証内容は不変。既存worker/共有helper/依存/上限/設定/封印・判定/通知条件も不変、Dot PAUSED・設定全文hash一致。parser取得/依存追加/import/実parse/接続、実port/時計/timer/build/子process/native/fixture/署名/実データ・MCP登録/本番有効化・commit/pushなし。全unit/実機/独立レビューは未実施。次はB1独立レビュー、B2取得固定・B3初期化/実parser・B4schema/canonical等は別承認。下の文書のみの項目は初期設計時点の記録。

**105-3 B4-C2c-B parser選定・依存固定・メモリ内受入の詳細設計 (2026-11-01 JST、文書のみ)**: `c934aa2`を基準に[選定案と承認境界・受入条件](NATIVE_BAR_ADMISSION_WORKER_PARSER_ACCEPTANCE_DESIGN.md)を追加。評価tupleはstream-json 3.8.0 / stream-chain 4.4.1、採用/資格済みではない。tagged一次sourceを読取り、raw tokenizerでも推移UTF-8 helperの非同期builtin importが初期化時に始まる点を確認。SRI・immutable commit・配布物とsourceの一致・全closureは未検証として保留し、初期化挙動も別承認。devDependenciesのexact版/lock/解決先の一致を将来の候補とし、caret範囲・重複chain・暗黙fallback・vendor改変は許可しない。既定decoderを避けfatal UTF-8、固定非pack/token設定、最大256byte内部fragmentの事前bound証明、batch/stack/一時文字列/比較lagのaccountingと全停止条件を設計。generic JSON、writer契約、canonical完全byte一致、raw/subset/direct pinを別試験とし、4MiB record/2MiB manifest等を縮小しない。C2a満杯のtransientと同時に残るprefixを加算、未証明overlapを解除せず、fake時計を同期parserのpreemptionや実時間資格と呼ばない。B1純粋pin/profile/受入計画、B2取得固定・静的監査、B3別承認の初期化/実parserを架空memory bytesで実行、B4schema/byte比較へ分割。次の推奨承認はB1のみ(依存取得/追加/import/parse/接続なし)。今回コード/依存/設定変更・実parse・build/子process/native/fixture/署名/実データ/実port時計timer・MCP登録/本番有効化・試験suite/commit/pushなし。Dot PAUSED・設定全文hash・判定/通知条件不変。

**105-3 B4-C2c-A commitレビュー訂正 (2026-11-01 JST、helper 2規則・試験1ファイル・文書、実操作なし)**: `e2730ad`を[コードと照合](NATIVE_BAR_ADMISSION_WORKER_RECORD_INITIALIZATION_DESIGN.md#c2c-a-commit-review-correction)。関連29ファイル1647件(Node 24で3回、linux/win32偽装、Node 20.19.6/26.12.1、isolation=none、CRLF)と全unit 5174件(成功5172、失敗0、既存skip 2)をNode 24/20で再現し、probeした経路のhelperの拒否・停止理由はすべて正しい。P2(試験): 状態試験が外来session/世代・外来時計・lifetime喪失を`stop` eventで与えており判定を外しても102件通過、予約(計画費用・段階順・実行中予約・action id再利用・1ms未満の期限)・begin前のresult・close(停止前・非所有)も未試験。record要約(record/行/page/manifestのC2a照合、page内の行/bytes、canonical大きさ、generation 0)とrole対応(input/artifact行)が単独で未試験、invalid一覧は拒否コードを見ず「record size」は費用下限で拒否・「duplicate step」は判定を外してもTypeErrorで通過。hostのnamespace/acl/launch/native_profile/loader、recordのidentity/membership、artifact部分集合digest、unsigned ownerのexport制限、helper/parser/hash費用不明のblocker/拒否が未試験。P3: 設計はC2aのtransient 4259840の横に追加は入らないとするのにplannerは上限いっぱいのC2c transientを完全として受理、固定roleで同じartifact digestを受理。独立変異130件中64件のみ行動試験で検出。訂正: helperに2規則。固定roleのartifact digestは1 moduleのみ(同一dependencyの重複は可・固定roleとの別名は不可、照合はartifactのみでsourceは相関、reader sourceはLAUNCH pinと照合)。C2bは受信handler内で起動処理を同期的に始めるためC2cのtransientがC2aの受信予約と共存しないことを示せず、0より大きいC2c transientはblocker `transient_overlap_unproven`(上限超えは従来どおり拒否、C2c-B/Cでhandler外へのyieldか上乗せ計上を示す)。試験102→159件: fixtureは固定roleごとに別digestでaddon/reader/reader sourceはLAUNCH pin、invalid一覧は拒否コードを照合し「record size」は大きさだけを変更、状態試験は停止以外のeventで最初の停止理由を確認、判定ごとの56件に試験とその判定だけを外すtrial、dependency重複の受理を対照に。行動trial 25→81、静的26は不変、同じ独立変異130件の行動検出は64→119件(新しい2規則を含め132件中121件)、残る11件は検索文字列でしか落ちない4件と先行判定に隠れる7件で多重防御としてdocに記録。関連29ファイル1704件が全条件(CRLF含む)で成功、全unit 5231件(成功5229、失敗0、cancelled 0、既存skip 2)をNode 24/20で確認。診断7546/16384(blocker上限48に対し最大45)・架空予約289792/0は不変。共有helper/model・worker・上限・封印・判定/通知条件は不変、Dot PAUSED、push・実port/時計/timer・子process/native/fixture/署名/実データ・MCP登録/本番有効化なし。

**105-3 B4-C2c-A 独立レビュー・訂正 (2026-11-01 JST、メモリ内のみ)**: [読み取り専用2名のレビューと再レビュー](NATIVE_BAR_ADMISSION_WORKER_RECORD_INITIALIZATION_DESIGN.md#c2c-a-independent-review-and-corrections)。重複を除くP2 7件と統合確認のP2 1件に対応: 無効checkpointで新規close開始、初期化等の費用を消費後へ移せる、C2aのpage上限未照合、対応するLAUNCH addon/reader pinと未結合、既知manifest総量のpass超過、lchmod/lchownとFileHandle経路の禁止漏れ、別条件に隠れたalias試験、未開始予約の停止後残留。元clock/参照が正常なら期限後の既存処置は維持し、開始済みclose結果と新規closeを区別。費用を消費前stageに要求し、直接pin/page/passを照合。async openは全拒否、link mutation全variantを禁止し独立inventoryと削除対照を追加。未開始予約だけ停止で終了し費用返却なし。12ケースを修正前に失敗再現、aliasは独立した正しい前提で正確な拒否コード/変異を確認。最終再レビューは両名ともコード/試験の残指摘なし、P3文書旧件数は初期記録と最終記録を明確に区別して解消。新102/4、関連12ファイル1000件成功、fail/cancel/skip 0、25行動/26静的変異。診断7546/16384、架空例289792/0は不変。既存worker/共有helper/model/依存/設定・上限・封印・判定/通知条件は不変、Dot PAUSED・設定全文hash一致。parser追加/実parse/接続・実port/時計/timer/build/子process/native/fixture/署名/実データ・MCP登録/本番有効化/pushなし、全unit/実機未実施。下の984件は初期実装記録。今回の条件付きcommit対象はC2cの7ファイルのみ、後続B/C/H/J等は別承認。

**105-3 B4-C2c-A 純粋契約・状態モデル・容量/費用計算 (2026-11-01 JST、メモリ内のみ)**: 承認済み[範囲を実装](NATIVE_BAR_ADMISSION_WORKER_RECORD_INITIALIZATION_DESIGN.md#c2c-a-implementation-and-memory-verification)。純粋helper1/test2、公開はplan/capacityの2関数。C2a binding、1ページのrecord要約、mode別module/effect、hostのsource/identity/domain、既知/未知費用とphase別buffer、上限付き架空eventを厳密照合。実recordやparserは扱わず、一致してもNOT_RUN・runtime利用不可・proof/実行権限false。予約前begin/期限同値/異domain・世代・参照喪失を拒否し、最初の停止を保持、未知取得の遅延結果は元資源の処置だけ、close再試行/外来cache上書き/費用返却なし。C2aのrecord単一passと追加hashを区別して24 startsへ計上。未知のC2a費用が既知step超過を隠す点とread pass上限漏れを失敗試験で再現し訂正。既知超過はnull並存でも拒否、未知合計はnull、phase重複peakを計算。4MiB要約/128行page/128eventと境界を確認(モデル入力上限であってrecord言語縮小ではない)。新86/4、関連12ファイル984件、失敗/cancel/skip 0、12行動/22静的変異を対照付き検知。最大plan診断7546/16384、小架空例retained289792/transient0は予約計算のみ、V8/native/全体wrapperは未資格。低レベル読取等の禁止は依存import前、独立sink一覧とsentinelあり。parser依存/実parse/接続・実port/時計/timer/build/子process/native/fixture/署名/実データ・MCP登録/本番有効化なし、共有helper/worker/設定/判定・通知条件不変、Dot PAUSED。全unit・実機・独立レビュー/commit/push未実施。次はAの独立レビュー、B/C/H/Jは別承認。

**105-3 B4-C2c record/parser・初期化副作用・host資格の詳細設計 (2026-11-01 JST、文書のみ)**: `76c618b`を基準に[未解決点・接続順序・受入条件](NATIVE_BAR_ADMISSION_WORKER_RECORD_INITIALIZATION_DESIGN.md)を整理。単一canonical v1 recordの4MiB・manifest 2MiB・既存buffer/work/時間上限を維持し、全recordのJSON.parseや自作tokenizerは採用しない。既存標準parser候補は一次資料だけ確認、依存追加/版固定/内部保持量の資格は未承認。同一元descriptorのpositioned再読と有界canonical比較は評価案であり、適合を主張しない。writerと資格modelのrole語彙差、raw/subset/artifact digest、追加pass費用とC2a record_bytesの意味、満杯のtransient予約を明記。FinalizationRegistry・module singleton・時計参照取得・env選択/TLA・N-API初期化を効果別に扱い、C0-only/unsigned ownerの関数保持と呼出しを分離。workerの子process禁止により既存ls検査は流用不可、候補addonの自己証明ではない信頼済みread-only bootstrapと実際のloader bytes結合は未解決・別承認。C2c-A純粋契約/状態/容量、B parser、C初期化/cache、H host橋、J封印接続へ分割。推奨次承認はAのメモリ内実装だけでparser依存/実parse/接続/実read/importなし。C2d/C3等は別。コード/設定/判定・通知条件は変更せず、Dot PAUSED。実port/時計/timer・build/子process/native/fixture/署名/実データ・MCP登録/本番有効化・試験suite/commit/pushなし。

**105-3 B4-C2b commitレビュー訂正 (2026-11-01 JST、worker停止規則1点・試験2ファイル、実操作なし)**: `4b69fc3`を[コードと照合](NATIVE_BAR_ADMISSION_WORKER_STARTUP_CONNECTION_DESIGN.md#c2b-commit-review-correction)。関連27ファイル1518件(Node 24で3回、linux/win32偽装、Node 20.19.6/26.12.1、isolation=none)と全unit 5045件(成功5043、失敗0、既存skip 2)をNode 24/20で再現し、CRLF checkoutで境界試験1件が失敗。P2: 境界の変異probeが改行を含む検索文字列を生のcheckoutに当てていた(Windows CIで失敗する`76cf5da`と同種)、LAUNCH後のstatus error/closeがFAILEDを止める判定が未試験(既存試験はLAUNCHなしでbinding不在が先に止め、各層をまとめて外しても71件通過)、write callbackのerrorとFAILEDのcompletedが未試験、`Reflect.apply(process.getBuiltinModule, …)`と`globalThis.process.getBuiltinModule(…)`が境界をすり抜け。P3: 停止が送信中のFAILEDを無関係な理由でもuncertainにする(FD3 closeがcallbackより先に届く場合)、独立変異150件中25件しか行動試験で検出されず受信時の再確認・timer callbackの異常・lifetime pairの予期しない事象・monotonic巻戻し・起動順序が未試験。訂正: 送信中READYは停止でuncertainのまま、FAILEDは自身のcallback/戻り値/時刻/参照とstatus streamの事実で決め、status streamのerror/close/end/逆方向dataは種類を問わず送信中writeを即uncertainに。connection試験71→94件(上記に加えstatus endの後はNodeと同じくwriteが差し替わり送信直前の同一性判定がFAILEDを保留する経路も試験し、status streamの3層は意図的な多重防御なので全層を外すtrialで検知)、境界試験は変異をLF上で適用、`process`・global object・`eval`/`Function`/`fetch`/`require`・通信/timer/messaging global・`crypto`/`performance`を値として使えず、機能binding(`setTimeout`/`clearTimeout`/`Socket`/`MessageChannel`)は呼出しかbuiltinの束縛のみ、`constructor`/`__proto__`/`prototype`/`unref`/`postMessage`/`destroy`/`transfer`は名前・文字列keyでも拒否、builtinは直接の非optional呼出しからのみ記録しconstructorとtimer呼出し箇所を構文で数え、起動関数の関数以外の文・try全体・catchを固定。denylistと数え上げであり実行時に作るkeyは静的検査の外。行動trial 21→39、静的変異21→47(旧境界試験は新しい26件をすべて通していた)。同じ独立変異150件の行動検出は25→44件、修正後の161件では51件が行動試験、6件が静的に検出、trialの検索文字列でしか落ちない12件と残り92件は呼出し側で防がれる一回性・重複checkpoint・実部品の形の検査などの多重防御としてdocに記録。C1との意図的な差(停止後のREADYはuncertainでFAILEDを保留、status closeで送信中writeをuncertain、status endは停止判定では見ないがNodeがwriteを差し替えるため送信直前の同一性判定でFAILEDを保留)もdocに明記、いずれも安全側。関連27ファイル1541件が全条件(workerを含むCRLF写しも)で成功、全unit 5068件(成功5066、失敗0、cancelled 0、既存skip 2)をNode 24/20で確認。診断3260/7645/16384、wire/予算/容量・C1既知課題・封印は不変。Dot PAUSED・判定/通知条件不変、push・実port/時計/timer・子process/native/fixture/署名/実データ・MCP登録/本番有効化なし。

**105-3 B4-C2b 独立レビュー・訂正 (2026-11-01 JST、実操作なし)**: [読み取り専用2名のレビューと再レビュー](NATIVE_BAR_ADMISSION_WORKER_STARTUP_CONNECTION_DESIGN.md#c2b-independent-review-and-corrections)。本体P2 4件を再現して訂正: early timerのclear後に古い時刻で再登録、FD3の戻り後の期限確認不足、clear中の停止で既知解除済み枠が残留、FD3取得前の期限/参照再確認不足。残時間を再採時し元期限不変、FD3前後のcheckpoint、解除済み枠の確定と停止進行(物理clear再試行なし)を追加。試験P2 5件も補強: 低レベルread/readv/readStream禁止と独立sink一覧/安全なsentinel、資格producer全文封印と拒否コード、4固定import直後の再確認、登録済み不正proof 6種、FD3/4の全option照合。各対照・変異を確認し、最終再レビューは両名とも残指摘なし。関連10ファイル871件(新71/4)、21行動/21静的変異を検知、失敗/cancel/skip 0。診断3260、合計7645/16384は不変。全unit/実機未実施、共有helper/C1既知課題・wire/予算/容量・封印は不変。Dot PAUSED・設定全文hash・判定/通知条件不変、実port/時計/timer・子process/build/native/fixture/署名/実データ・MCP登録/本番有効化/pushなし。C2c/dとrecord parser/host資格等の保留は継続。下の858件は初期実装時点の記録。

**105-3 B4-C2b 入口を閉じたworker私有接続とメモリ内検証 (2026-11-01 JST、実操作なし)**: `69e13f1`を基点に[承認範囲](NATIVE_BAR_ADMISSION_WORKER_STARTUP_CONNECTION_DESIGN.md#c2b-implementation-and-memory-verification)を実装。別worker source1・test2を追加。module評価/export入口と私有policyは必ず拒否、C2c費用/資格/処置・C3入口も利用不可。元FD3/4、時計、参照付きtimer 2枠、MessageChannel 1組、完了callback/真偽値戻り・停止後の未知結果保持を私有宣言の抽出と代替部品のみで確認。ordinalは計画でなくwrite開始時に消費し、未送信READY後のFAILEDは1(既知C1課題自体は据置き)。PREPAREは1件保持しC3まで進めず、setup資格不明ならFAILEDも保留。早いtimer再設定は元期限・世代を維持、クリア/取得/end/close不明は再試行なし、pair close 1回と両port closeを区別。write中の参照喪失後もREADYが完了していた例を失敗試験で再現し、完了時にも元参照/timer/期限を再確認するよう修正。既存境界2のworker不在条件のみ閉じた入口の確認へ置換。新58/4、関連10ファイル858件成功(全unit/実機は未実施)、7行動/10静的変異を対照付きで検知。診断最大形3260 bytes、C2a比較診断との合計7645/16384、既存buffer/native/work/wire上限と親wrapper未計算を維持。実port/時計/timer・build/試験runner子process/native/fixture/署名/実データ・MCP登録/本番有効化/commit/pushなし。Dot PAUSED・設定全文hash・判定/通知条件不変。独立レビューとC2c/dは未実施、record parser/host資格等の保留は解除しない。

**105-3 B4-C2a commitレビュー訂正 (2026-11-01 JST、試験用helper・試験のみ・実操作なし)**: `fba58d5`を[コードと照合](NATIVE_BAR_ADMISSION_WORKER_STARTUP_CONNECTION_DESIGN.md#c2a-commit-review-correction)。関連25ファイル1430件(Node 24で3回、linux/win32偽装、Node 20.19.6/26.12.1、isolation=none、CRLF)と全unit 4957件(成功4955、失敗0、既存skip 2)をNode 24/20で再現、共有定義は`0ca489a`と本文一致、容量は表どおり。P2: 1条件だけ外しても試験72件がすり抜ける判定(handoffのplan完全性、PREPAREの基底binding一致、LAUNCH/READY/subjectのnull setup)。P3: 32枚の上限判定がdecode後で33枚目のwire予約が計上される、withheldのREADYにpending PREPAREを付けられる、境界試験が空白なしの`export{…}`/`export*from`を見逃す。訂正: 上限判定を予約・decodeより前に移して計上なし(親の`appendLate()`と同じ順、親の通常acceptは不変)、withheld READY+pending PREPAREは`handoff_outcome`で拒否。読み取り専用2名(helperの意味、試験・変異)のレビューで追加のP2を採用: READY/FAILED/PREPAREに到達可能なframe数を要求(READYはworker 1枚目でspent≥1、PREPAREはparent 2枚目でspent≥2、FAILEDは1か2枚目でspent≥ordinal、setup付きFAILEDは2枚目でspent≥3)、互いに隠れていた順序判定・withheldの戻り/callback・manifest>record・準備終了のoverflowを単独の試験に、境界のimport/export一覧を構文から作成(`export/**/`と副作用importも拒否)、順序pinを関数内に限定、ループしていた変異試行を1件ずつに。P3として、envelope/expected/handoff/PREPARE payloadの未知キー拒否と、コスト1件だけ不明な場合の集計も単独の試験に。見送り: `pending`が計画済み/開始済みのREADYを区別しない点(started事実が要るためC2dで扱う)、`pending_prepare.bytes`の下限、isolation=noneで複数ファイルを同居させた場合の読込み阻害(既存の性質、CIはprocess分離)、frame数は下限のまま(null setupのFAILEDがspent 3でも通る点はframe履歴が要るためC2dで扱う)。再レビューでC1側の既存の問題を確認: 停止でwithheldになったREADYの後、C1 modelがFAILEDをworker ordinal 2と番号付けする(親は1を期待)。今回はC1を変更せず、別途承認で訂正する。startup 85件/境界5件、振る舞い変異41種(試行49)/静的28、試験外の独立変異29件をすべて専用試験で検知。関連25ファイル1443件が全条件で成功、全unit 4970件(成功4968、失敗0、既存skip 2)をNode 24/20で確認。公開関数・schema・wire payload・予算・容量(診断4371/16384、READY/FAILED 1912/3287)・親の振る舞いは不変。push・実port/時計/timer・native/fixture/署名/実データ・MCP登録/本番有効化なし、Dot PAUSED・判定/通知条件不変。

**105-3 B4-C2a 独立レビュー・試験補強 (2026-11-01 JST、実操作なし)**: [読み取り専用2名で確認](NATIVE_BAR_ADMISSION_WORKER_STARTUP_CONNECTION_DESIGN.md#c2a-independent-review-and-corrections)。契約本体に残すべき指摘なし、試験側P2 3件を採用: 禁止登録から自己生成していた確認対象を独立したrequired-sink一覧で照合(probeより先)、他条件が正常なdecisionだけpending/uncertainのhandoffを検証、setup付きprepare-phase FAILEDの受理とlaunch/stale/mismatch拒否を追加。Server/Socketの禁止・独立一覧を消す4静的変異、decision条件削除・launch-only判定の2行動変異を追加検知。試験担当の再レビューで3件とも解消・新規のmaskingや残指摘なし。修正は新試験2ファイルのみ、helper/契約・公開面・容量・制限・封印は不変。共有5schemaと外枠parserの定義本文を`0ca489a`と照合して一致。親がNode 24.18.0・1ファイルずつisolation=noneで関連8ファイル783件(新72/5、失敗/skip 0)、8行動/19静的変異を再確認。全unit/実機試験は未実施。src/native/build/package/job設定・実port/時計/timer・build/試験runner子process/native/fixture/署名/実データ・MCP登録/本番有効化/pushなし。Dot PAUSED・設定全文hash・判定/通知条件不変。従前の779件/69・4件は初期実装時点の記録。

**105-3 B4-C2a 純粋startup契約・共有wire検証・容量計算 (2026-11-01 JST、メモリ内のみ)**: 承認済み[設計のC2a](NATIVE_BAR_ADMISSION_WORKER_STARTUP_CONNECTION_DESIGN.md#c2a-implementation-and-memory-verification)を実装。純粋helper2・test2を追加し、既存親契約からartifact/setup/READY/FAILED schemaと外枠parserを共有(親の受付・状態遷移・公開関数・エラー条件は維持)。startup公開は3関数のみ、厳密binding・opaque template/C3保留・既知費用の下限/未知費用null・READY callbackと真偽値戻り・stream異常・最大viewを検証し実行権限は常にfalse。予約はsubject 262144 bytes/start、wire 524288 bytes/frameを24 starts・各32 shared framesに計上し、超過はsubject hash/decode前に拒否。拒否後もwire予約を返さない。既存controller境界試験を隔離parserへ移し、構文predicate/読取専用SyntaxKindだけを追加(実時計なし)。Node 24.18.0、1ファイルずつisolation=noneで関連8ファイル779件(新69/4)、6行動/15静的変異を確認。診断4371/16384、READY/FAILED 1912/3287、retained393216/2375680、transient4259840/4259840。単一record parser・実producer・親wrapper容量・C2b/c/dは未完、全unit/実機試験・独立レビュー/commit/pushは未実施。実port/時計/timer・build/子process/native/fixture/署名/実データ・MCP登録/本番有効化なし、Dot PAUSED・判定/通知条件不変。

**105-3 B4-C2 startup/READY接続の詳細設計 (2026-11-01 JST、文書のみ)**: `0ca489a`を基点に[実装範囲と受入条件](NATIVE_BAR_ADMISSION_WORKER_STARTUP_CONNECTION_DESIGN.md)を整理。C2aの純粋契約・既存wire検証抽出、C2bの封印したstream/時計/timer/lifetime/status接続、C2cの固定record/pin/import/cache接続、C2dのメモリ内結合へ分割。最初の推奨承認はC2aのみ。C1訂正の書込み前stream終端・混在close重複拒否・callbackと既知の真偽値の戻り両方を待つ規則を継承。最大4MiBの単一JSON build recordに対する有界parserが未確定のため、上限拡張や丸ごとのJSON.parseで補わず、初期化効果・host/ACL資格とともにC2c前の保留条件とする。compact LAUNCHからfixture ID/templateを捏造せず、addon facadeは将来の遅延reader参照まで保持。16受入群を提示。実装・試験実行・実port/時計/timer・build/子process/native/fixture/署名/実データ・MCP登録/本番有効化なし。Dot PAUSED・判定/通知条件不変、commitなし。

**105-3 B4-C1 commitレビュー訂正 (2026-11-01 JST、試験のみ・実操作なし)**: `bc38f13`を[コードと照合](NATIVE_BAR_ADMISSION_WORKER_PREPARATION_DESIGN.md#b4-c1-commit-review-correction)。関連23ファイル1337件(Node 24で3回、linux/win32偽装、Node 20.19.6/26.12.1、isolation=none、CRLF)と全unit 4864件(成功4862、失敗0、既存skip 2)をNode 24/20で再現、最大容量viewは実際のPREPARED/FAILED/bootstrap解放後のviewの全項目を覆う。P2: `status_close`/`status_error`が既存status書込みのaction tokenを必須としたため、READY計画前のstatus stream閉鎖・異常は一般の`stop`でしか記録できず、`status_closed`/`status_error`が立たないまま閉じたstreamへFAILEDの計画・開始・完了が進んだ(stream健全時だけFAILEDを許す規則と閉鎖の持続に反する)。P3: `status_error`が名指した書込みを無条件に`uncertain`とし、完了済みREADYや未開始でwithheldのREADYまで書き換えた。訂正(試験用helperと試験2のみ): `action: null`をstream単位の事実として受け付け(元sessionは必須、名指す場合は元のstatus書込みに限る)、streamの閉鎖は1回だけ(stream単位/書込み単位の2回目を拒否し、既存の書込みを名指す2回目のcloseで先のstream単位の閉鎖を付け替えない)。異常で`uncertain`になるのは開始済みでcallback/戻りを待つ書込みだけで、結果が分かった書込みの判定は保持、未開始は従来どおりstopでwithheld。一般の`stop`が理由`status_closed`を使える点は、model固有の理由コードの予約に一覧が要るため据置き(C2はstream単位の事実を使う)。新しい振る舞い試験11件中9件が修正前に失敗(残2件は元session/actionの確認と、自身の書込み中のエラーの対照)、新しい振る舞い変異3件と静的pin/変異3件、別途の変異3件(stream単位閉鎖の重複判定削除、action照合の省略、FAILEDのみuncertain)を検知。preparation 158件/境界5件(振る舞い変異21/静的23)、関連23ファイル1351件が全条件で成功、全unit 4878件(成功4876、失敗0、既存skip 2)をNode 24/20で確認。読み取り専用2名(helperの意味、試験・変異・pin)のレビューでP1なし、P3(閉鎖判定の対称化・コメント)と試験側のP2 2件(混在順の閉鎖、READY書込み中のエラー)を採用。view項目・容量(診断9713/16384、比較wrapper64513/65536)・schema・wire payload・runtime/src/build/package/job設定は不変。push/実port/時計/timer・native/fixture/署名/実データ・MCP登録/本番有効化なし、Dot PAUSED・判定/通知条件不変。

**105-3 B4-C1 独立レビュー・訂正 (2026-11-01 JST、実操作なし)**: `a6bb530`上の6差分ファイルを[読み取り専用2名で確認](NATIVE_BAR_ADMISSION_WORKER_PREPARATION_DESIGN.md#b4-c1-independent-review-and-corrections)。P2 6件を再現・訂正: callbackだけでlifetimeを完了せず既知の真偽値のwrite戻りも待つ、開始前pipe異常をwithheldとは独立した有界`status_error`で保持、時計不正のFAILED戻りをuncertainに保つ、PREPAREのrecipe/configuration hash前に予算確保して検証拒否でも消費を保持、元Server/Socketとlisten/bindの直接経路をhelper import前に禁止、不明なstartup結果のanchorを保持。新9失敗caseで再現し、P3のunknown-return保持不足は3種status×2順序の独立assertionと変異で補完(誤りを捏造せず対照として記録)。両担当の最終静的再レビューは残指摘なし、親が関連23ファイル1337件(新144/境界5)を成功確認、18行動/20静的変異を検知。診断は有界code分114 bytes増の9713、比較wrapper64513で既存上限内、frame/buffer/work上限・公開3関数・実行封印は不変。6ファイルのみlocal commit対象、push・実port/時計/timer・build/運用子process/native/fixture/署名/実データ・MCP登録/本番有効化なし。Dot PAUSED・設定全文hash・判定/通知条件不変。従前の9599/64399・122/4・1314件は初期実装時点の記録。

**105-3 B4-C1 純粋なworker準備契約・メモリ内検証 (2026-11-01 JST、実操作なし)**: 承認済み[詳細設計のC1](NATIVE_BAR_ADMISSION_WORKER_PREPARATION_DESIGN.md#b4-c1-implementation-and-memory-verification)に沿い、純粋helper1・test2を追加。3関数だけを公開し、正規化した22種の架空事実と元model参照で準備状態を照合。親受付台帳は保持せず、READY callbackと真偽値のwrite戻りが分かるまで先着PREPAREのbootstrapを開始しない。元status期限を他の入力より先に確認し、pipe閉鎖は取消不能。通常の停止とlifetime参照異常を分離し、正常な元参照/元期限が残る場合のFAILED候補だけを狭く許す。U4は正しいsetup/configuration検証後に別の供給inode/hashを導出。bootstrap取得を生存維持完了とせず、停止後の遅い取得・unknown closeは元参照を保持。24回分のstartupとwire予算、schema最大9599 bytes、比較用wrapper64399、retained513216/transient4259840は既存上限内。新memory122/境界4、関連23ファイル1314件成功、変異12行動/11静的を検知(準備失敗はkillに数えない)。実worker/native資格・保存・解放/cleanup成功は補完せず、実port/時計/timer・build/運用子process/native/fixture/署名/実データ・MCP登録/本番有効化なし。Dot PAUSED・判定/通知条件不変、独立レビュー/commit/pushとC2以降は未実施。

**105-3 前向き期間back-off試験の時間判定を回数判定へ (2026-11-01 JST、試験のみ・実操作なし)**: `2f2a9ab`のCI(run 41261518223)でwindows-latestだけ`forwardPeriodReporting.test.mjs`の「the back-off …(plan R1)」が1回失敗(別storeのback-off中recordを1秒未満とする判定。再実行で成功、過去30回で初)。back-offは注入した偽のmonotonic時計とjournal path単位のmodule mapで決まり、journal lockより前に返るため、2秒のlock待ちではない(失敗時の経過3978msは、check 2秒とjournal待ち2秒の計4秒に届かない)。超過はledgerのlock・読込み・fsync付き追記の遅れで、Windowsの全unitは146秒→172秒、同ファイルの他試験も5〜7倍遅かった。1秒の時間判定を、そのrecordの間だけ`ForwardPeriodJournal.prototype.withLock`の呼出しを数える判定(0回)に置換(`finally`で復元、直後の`lock_timeout_backoff`理由の確認は維持)。2秒未満の上限はledger処理だけで届き得るため、時間判定は残さない。fsyncごとに1.1秒遅らせるpreloadで、修正前はCIと同じ文言で失敗、修正後は成功。変異3件(back-offの早期return削除、store単位のback-off、lock試行後にback-off理由を返す)をすべて検知(最後は理由の確認だけでは見逃す)。対象ファイル10件が全条件(Node 24で3回、linux/win32偽装、Node 20.19.6/26.12.1、isolation=none、CRLF、遅いfsync)で成功、全unit 4715件(失敗0、既存skip 2)をNode 24で1回・Node 20で2回確認。win32偽装は`TEMP`未設定だと一時dirを作れず修正前後とも全件失敗するため、`TEMP`/`TMP`を渡して確認。読み取り専用2名(変更の正しさ、Windowsのlock経路と同種の時間判定の調査)のレビューでP1/P2なし、P3のコメント修正を採用し再確認で残指摘なし。`firstSeenLock.test.mjs`の短い予算の上限(1500ms、Windowsで最大0.39秒)などは上限自体が試験内容のため据置き。src/build/native/署名/fixture/実データ/MCP登録/本番有効化/pushなし。

**105-3 B4-C worker準備の詳細設計 (2026-11-01 JST、文書のみ)**: `2f2a9ab`を基点に[詳細設計](NATIVE_BAR_ADMISSION_WORKER_PREPARATION_DESIGN.md)を追加。C1の純粋契約/容量・C2の封印したstartup/READY接続・C3のPREPARE/bootstrap/BASELINED接続・C4のメモリ内結合に分割。最初のC1は正規化した架空の準備事実だけを扱い、実行権限を常にfalseとし、READY前fixture不在、元domain/nonce/configuration、元status callback、bootstrapの1回取得と停止後の元資源処置、既存lifetime/容量/24case反復work計算を16受入群で確認する案。READY送信開始後callback前のPREPAREは1個だけ保持し、既知callback前にbootstrapを始めない。親B2受付を複製せず、wire検証/実接続/GO/実証跡は後続に分離。実装・実port/時計/timer・build/子process/native/fixture/署名/実データ・MCP登録/本番有効化なし、Dot PAUSED・判定/通知条件不変。C1実装以降は別承認。

**105-3 B3-Ba host-fault worker期限の訂正 (2026-11-01 JST、試験のみ・実操作なし)**: push前の全unit確認で、変更のない[B3-Ba隔離host-source fault試験](NATIVE_BAR_ADMISSION_CHECKPOINT_PROBE_DESIGN.md#b3-ba-worker-hang-guard-correction)の`state_exhaustion`がNode 20.19.6で3回中1回、親側の5秒期限を超えて失敗(5.01秒)。`origin/main`(3387件)では1.7〜2.0秒、`2c2a484`(4715件)では3.3〜3.6秒、単体では1.7〜2.1秒で、追加したB4試験の並列負荷による余裕の減少(試験対象コードは不変)。worker内の時計・UUIDは差替え済みで結果は実時間に依存しないため、親timerを30秒の停止検出専用にし、結果を送らずにworkerが終了した場合は即失敗にした(Nodeはworkerのmessageを`exit`より先に配送、Node 20/24/26で各600回確認)。efficiency coreを埋めた負荷下で、5秒版は8回中6回失敗、30秒版は8回とも成功(最大10.1秒)、最終版のファイル全体3回も成功(11.5〜11.8秒)。変異: 結果なしの終了は1秒未満で失敗(listenerなしでは30秒)、停止したworkerは30秒で失敗、未捕捉例外は即失敗、workerの残留なし。対象ファイル49件が全条件(Node 24で3回、linux/win32偽装、Node 20.19.6/26.12.1、isolation=none、CRLF)で成功、全unit 4715件(失敗0、既存skip 2)をNode 24で1回・Node 20で3回確認。読み取り専用2名(変更・時計・CI挙動、全unitの実時間上限の調査)のレビューでP1/P2なし、P3 2件(`exit` listener、コメントの短縮)を採用し再レビューで残指摘なし。B3-Bc完了側の10秒期限(最大0.7秒)は据置き。redact試験の入力ごと2秒上限は同じ人工負荷で最遅入力が2.16秒となり失敗(単体0.13秒、今回のcommit群で試験・対象コードとも不変)、扱いは別判断。src/build/native/署名/fixture/実データ/MCP登録/本番有効化/pushなし。

**105-3 B4-B5/B4-B6 commitレビュー訂正 (2026-11-01 JST、試験のみ・実操作なし)**: `562a503`と`230cc63`を[コードと照合](NATIVE_BAR_ADMISSION_PARENT_CONNECTION_DESIGN.md#b4-b5-and-b4-b6-commit-review-correction)。`562a503`単体の19ファイル1099件、`230cc63`の21ファイル1172件(Node 24で3回、linux/win32偽装、Node 20.19.6/26.12.1、ファイル別isolation=none、CRLF)と全unit 4699件(失敗0、既存skip 2)は成功。B4-B6は試験・試験用parser補助・文書のみ。受理済みの通常CANCELは`cancelSpent`により停止時close-onlyとなり設計どおり。P2: 書込みの失敗(throw/真偽値以外の戻り/command pipe error)時、`failOriginalParentEvent`が時刻を返さない場合(停止済み、又は失敗時checkpoint自体がunreferenced timer/1ms未満の期限で停止)に、runtimeの記録だけを`uncertain`にしてB2へ伝えていなかった。B2は`started`を既知として扱うため、遅れたcallbackでpendingが空いた後の停止時計画が`CANCEL_THEN_CLOSE`となり、送信不明のGOの後にCANCELが実際に書かれた(GO書込み中のstdout `end`、失敗時checkpointのunreferenced timerで再現。停止時CANCELの失敗もB2で`started`のまま)。実Node streamでは起きにくい架空scheduleだが、送信不明の後に停止CANCELを書かない規則に反する。訂正: 時刻がない場合は既存の`sampleOriginalParentCompletion`で停止後の時刻を取り`uncertain`を1回だけB2へ伝える(sample自体が期限切れを伝えた場合は重複しない、既知の停止時刻は取り直さない、所有を再確認)。sampleが失敗すれば時計異常をlatchしclose-only、元の書込みエラーは保持。`planOriginalParentShutdown`は元の記録に`uncertain`があれば、phase選択・hash前払い・B2計画の前にclose-only。write試験は50→66件、新16件中15件が修正前に失敗(残1件は既存の停止時刻での中継を固定)。変異14件中13件を検知、残り1件(latch後の再同期削除)は毎回のdescribeが再同期するため等価。変異下のcomposition 1回のみの失敗はその後62回(負荷下30回)再現せず、log未保存。読み取り専用2名(runtime/B2意味論、試験・変異・主張)のレビューでP1/P2なし、P3の試験不足と追加schedule 3件を再現・追加し、両担当の再レビューで残指摘なし。21ファイル1188件が全条件で成功、全unit 4715件(失敗0、既存skip 2)。schema・terminal facts・容量・期限・producer/公開封印・判定/通知条件は不変。B4-B1〜B5の試験はNode TypeScriptをguard前に静的importしたまま(構文解析のみのため据置き)。push/実port/実時計/実timer/運用子process/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開なし。

**105-3 B4-B6 独立レビュー・訂正 (2026-10-31 JST、実機操作なし)**: `562a503`上の未commit差分を[読み取り専用2名で確認](NATIVE_BAR_ADMISSION_PARENT_CONNECTION_DESIGN.md#b4-b6-independent-review-and-corrections)。P2 3件を再現・訂正。Node-TypeScriptが禁止前に保持した時計/OS関数は、Node systemやhost参照を持たず定数時計のみのAST専用VMへ置換(Intl/Temporalも無効、既存Node module cacheは不使用)。変異の対象一意性・実変化・構文をassert.rejectsの外で先に検査し準備失敗を成功に数えない。CANCEL完了は接続側のcallback/配送判定/pending/timer退役も照合、架空B2 cleanup_precheckの受入れまで確認し、callback又はB2完了中継の欠落を検知。両担当最終静的再レビューは残指摘なし。親が関連21ファイル1172件(結合70/境界3、変異11行動+16静的)の成功を確認。変更はtest専用parser補助1・test2・文書5の8ファイルのみ、既存runtime/common model/上限/設定/producer封印は不変。hook/署名/自動maintenanceを無効にしてローカルcommit対象とし、push・実port/実時計/実timer/運用子process/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開なし。Dot PAUSED・判定/通知条件不変、実B5/B6証跡や実cleanupの成功は補完しない。以前の1168件/7ファイルは初期実装時点の記録。

**105-3 B4-B6 単一owner結合検証 (2026-10-31 JST、メモリ内試験のみ)**: レビュー済み`562a503`を基点に[検証記録](NATIVE_BAR_ADMISSION_PARENT_CONNECTION_DESIGN.md#b4-b6-single-owner-memory-connection-verification)を追加。実際の非公開親接続宣言をVMへ抽出し、架空child/pipe/時計/timerと元B2・decoder各1個でP3系スケジュールを再生。参照modelは接続に入れず、起動入力14件の記録後に別再生し、状態/共有frame・ordinal/hash/元期限/停止/遅延経路を照合。通常RELEASEDに追い越されたCANCEL、補助処理中のrelease、停止4箇所、freeze/refuseの違い、期限前後・callback順、未知時刻、normal→late同一batch、証跡6段階/C1保持、未知解除、実producer拒否/元参照/保持slot/容量を確認。新66メモリ+3境界、変異は9行動+7静的を検知し、関連21ファイル1168件成功。report/receipt/indexの入力は架空のmodel事実で、実B5/B6資格・読戻し・保存・cleanup成功ではない。実行code/common model/契約/上限/設定は無変更、未知work資格は埋めない。実port/実時計/実timer/ビルド/子process起動/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開なし、Dot PAUSED・判定/通知条件不変。独立レビュー/commit/push、B4-Bの最終exitレビューとB4-C/D/E/B5/B6実機受入れは未実施。

**105-3 B4-B5 独立レビュー・訂正 (2026-10-31 JST、実操作なし)**: `76cf5da`上の未commit 12ファイルを[読み取り専用2名で確認](NATIVE_BAR_ADMISSION_PARENT_CONNECTION_DESIGN.md#b4-b5-independent-review-and-corrections)。独立指摘P2 7件と親の補助検証P2 1件を再現・訂正。callback後のthrow/不正戻りでも停止、未閉鎖helper中は権限消費前にshutdown計画拒否、停止で解除済みの同じsettlement timerは作り直さずclose-only、CANCEL再利用は2観測点とも元予約の残り1ms以上(ちょうど1msは許可)、sync/stop/解除後の所有再確認、cached clock exportの禁止を最終同期、bracket/computed registry変異の検知、観測前のcallback一度claimを追加。タイマー解除中の再入で時刻が増えているのに巻戻り扱いになる例も修正。両担当の最終静的再レビューは残指摘なし。親がmain-thread別実行で19ファイル1099件(新write50/境界3、静的32変異)を成功確認、以前の1088件は初期実装時点。実機資格や実B5/B6証跡を補完しない。対象12ファイルのみローカルcommit対象、hook/署名/自動maintenance/pushなし。実port/実時計/実timer/ビルド/子process起動/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開なし。terminal/容量/buffer/work/時間/native上限、元台帳、producer/実行封印、Dot PAUSEDと判定・通知条件は不変。B4-B6単一owner結合受入れは別承認。

**105-3 B4-B5 command/write/callback/CANCEL/end接続 (2026-10-31 JST、未実行コードとメモリ内試験のみ)**: レビュー済み`76cf5da`を基点に[実装](NATIVE_BAR_ADMISSION_PARENT_CONNECTION_DESIGN.md#b4-b5-private-command-write-and-end-implementation)。非公開の元proof/child/pipe/token・busy所有を確認し、既存bounded encoderで固定予約の1行を用意してB2へ1回だけcommit。write-startでGOの元queryを開始し、false戻り/drainと元callbackの観測・有効配送を分離、送信不明/遅延/時計不能から復旧や再送を作らない。通常RELEASEDは元の未送信CANCELだけを同一予約でdrain、停止時は元B2の1回laneで既存CANCEL再利用又は適格な新規1回、元時計の期限とrefused状態に従いclose-onlyへ。終了は元pipeに1回だけ、戻り/finish/error/closeを別記録。エラー/閉鎖pipeでclose-onlyの決定自体を拒否した問題をredで再現し、元権限/所有確認後の限定的な終了見送り記録へ訂正。新39メモリ+3境界(静的22変異)と既存17ファイルを合わせ19ファイル1088件を検証対象にする。架空のB2 receiptによるphase進行は実B5資格/fixture操作ではない。terminal7654/wrapped54767・buffer2375680/4259840・work/時間/native上限・各producer/実行封印は維持。実port/実時計/実timer/ビルド/子process起動/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開なし、Dot PAUSED・判定/通知条件不変。独立レビュー/commit/pushとB4-B6単一owner結合受入れは未実施。

**105-3 B4-B4 commitレビュー訂正 (2026-10-31 JST、試験のみ・実操作なし)**: `9f95651`を[コードと照合](NATIVE_BAR_ADMISSION_PARENT_CONNECTION_DESIGN.md#b4-b4-commit-review-correction)。起動条件の確認、固定spawn設定、terminal→dataの順の同期listener登録、所有確認、出力観測の上限は設計どおり。先頭8192 bytesのcopyはpooled Buffer・sub-view・Uint8Arrayのoffsetでもbyte単位で一致。17ファイル1046件(Node 24で3回、linux/win32偽装、Node 20.19.6/26.12.1、ファイル別isolation=none)と全unit 4573件(失敗0、既存skip 2)は成功。P2: CRLFでのみ、launch境界の変異probeのうち改行を含む探索文字列1件が見つからず失敗(1045/1046)。`.gitattributes`がなくCIは`windows-latest`で`npm test`を実行し、CRLFでcheckoutされるため次のpushでWindows CIが失敗する状態だった。その1試験だけ探索前にsourceをLFへ正規化(通常のguardは生のcheckout本文のまま、全変異はLF/CRLFとも拒否)。runtime・他の試験は不変。17ファイル1046件がLF/CRLFとも成功。push/実port/実時計/実timer/運用子process/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/判定・通知条件変更なし。B4-B5以降は別承認。

**105-3 B4-B4 独立レビュー・訂正 (2026-10-31 JST、実操作なし)**: `f734704`上の差分を[読み取り専用2名で確認](NATIVE_BAR_ADMISSION_PARENT_CONNECTION_DESIGN.md#b4-b4-independent-review-and-corrections)。重複alias指摘を1件としてP2 5件(参照確認前の古いmanifest一覧、退役spawn戻りの元資源未束縛、alias再読の未保持参照、hasRef中の退役後spawn、失敗checkpoint中の退役後stop)とP3 2件(正常な片側の終了情報消失、data登録時の他stream error見落し)を再現して修正。元registryへのcapture-only束縛と現在世代の進行資格を分離、alias一度読取、全terminal先行/次にdata、終了値の個別保存、clock取得前とstop直前の所有再確認を追加。新launch9+監督1試験をred後greenで確認、45launch/3境界・関連17ファイル1046件成功、静的17変異を拒否。両担当再レビューで残指摘なし。元10ファイル+共通監督の回帰試験1をローカルcommit対象に限定。terminal/容量/buffer/work/時間/native/判定・通知条件、実行/producer封印、Dot PAUSED全体設定・既存436成果物は不変。実port/実時計/実timer/ビルド/子process起動/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/pushなし。実lifecycleとB4-B5以後は別承認。

**105-3 B4-B4 固定起動・元child/stdio handler接続 (2026-10-31 JST、未実行コードとメモリ内試験のみ)**: `f734704`基準、明示承認により[実装](NATIVE_BAR_ADMISSION_PARENT_CONNECTION_DESIGN.md#b4-b4-private-launch-and-handler-implementation)。元case/build/namespace/割当と同じmanifest行参照、B2束縛のhash/mode、新worker固定pathを再検証する非公開launch planを追加し、issuerなしの固定拒否を維持。await前に一度だけclaim/消費、元phase監督を経て固定Node/argv/env・detached・5stdioで起動する接続のみ追加。元childと返却済みpipeを逐次保持し固定error/exit/close/end/finish/data handlerを接続、部分返却/alias/遅延戻り/参照不明でも再試行・signal・slot解放なし。FD4は元decoder/B2のみ、FD3逆流とstdout/stderr非空出力は失敗、各8192byte prefixと固定飽和counterのみ保持し停止後prefix再取得/hashなし。未送信LAUNCHやwrite/CANCEL/end・release/証跡の成功は補完しない。新36メモリ+3境界(静的10変異を拒否)、関連17ファイル1036件成功、失敗/cancel/skip0。partial getter、mode差替、古いpipe error、退役await継続の失敗試験を先に再現して修正。terminal7654/wrapped54767・buffer2375680/4259840・work/時間/native/判定・通知条件は不変、Dot PAUSED。実port/実時計/実timer/ビルド/子process起動/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開なし、独立レビュー/commit/push未実施。B4-B5以後・実lifecycle・worker/host/work/B5/B6資格は未接続。

**105-3 B4-B3 commitレビュー訂正 (2026-10-31 JST、実操作なし)**: `bccbce8`(B4-B2)と`4a24593`(B4-B3)を[コードと照合](NATIVE_BAR_ADMISSION_PARENT_CONNECTION_DESIGN.md#b4-b3-commit-review-corrections)。archive複製でbuild:package、15ファイル984件(Node 24で3回、linux/win32偽装、Node 20.19.6/26.12.1、CRLF、ファイル別isolation=none)、B4-B2単体、全unit 4511件(失敗0、既存skip 2)は成功。B4-B2のB2時刻付き入力は全て同じ点で親の最終転送点を更新し期限先行規則を維持、1ms未満規則もB2のwindowと一致。P2: timer設定前の時刻確認が枠と記録の登録後だったため、呼出し元の確認との間に期限到達・時計故障が起きると、未設定timerの解除が「不明」と記録されて枠が残り、segment 0の記録でterminal検査が拒否し以後のdescribe・受信・terminal事実記録が全て失敗(phase選択の期限/時計故障、command操作timer、helper操作timerの初回で再現)。時刻確認を登録前へ移し、phase所有helperはleaseが存在した時点からその予約期限で区切る。helper期限の瞬間に`helper_deadline`で停止し、command借用helperはcommandの`write_deadline`のまま。P3: 受信batch途中の拒否後に捨てた行のbytesを加算。読み取り専用2名の独立レビューはP1/P2なし、P3を再現して修正: 停止後settlementのshutdown CANCEL予約が設定前に期限切れになると未設定timerが不明扱い→timerを解除済み既知で生成、親のcheckpointがB2へ渡す前に拒否した行も数える、decoder失敗・途中EOFで捨てたbytesを不完全として記録(飽和するため二重加算なし)、再レビューで残ったcapture終了後(DONE後の停止など)に途中行が数えられない件も全intake終了箇所で不完全として加算、試験は時計読取り回数を確認し閉じたhelperの遡及停止なし・非ASCII行のbyte数も固定。timer担当の再レビューは要修正なし、discard担当の最後の指摘は同担当の実lifecycle probeで解消を確認。修正前の失敗を確認し変異14件すべて検出。15ファイル997件(209/12/144/9/250/9/91/83/10/53/10/63/6/45/3)成功。schema・7654/54767容量・buffer/work/時間上限・公開runtimeの封印・producer拒否は不変。push/実port/実時計/実timer/運用子process/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/判定・通知条件変更なし。B4-B4以降は別承認。

**105-3 B4-B3 独立レビュー・訂正 (2026-10-31 JST、実操作なし)**: `bccbce8`上の差分を[読み取り専用2名でレビュー](NATIVE_BAR_ADMISSION_PARENT_CONNECTION_DESIGN.md#b4-b3-independent-review-and-corrections)。P2 2件(成功したearly clearの遅延戻りをunknownにして元settlementを塞ぐ点、clear再入で追跡外timerが残る点)とP3 1件(停止後の既知cohort期限を時計障害にする点)を3つの失敗試験で再現して修正。clearing/knownClearedを非公開保持し、再入callbackは無効、readyは停止、進行中clearは再試行せず、戻り後の元slot/segment再検証とknown disposalの解放を実施。次armの前にknown-clearを無効化し実unknownは保持、既知cohort期限では元stop/時計有効を保持。隣接3試験を追加し新38メモリ/3境界、関連15ファイル984件成功。両担当が再レビューし残指摘なし、各38/3件を独立実行。10対象ファイルのみをhook/署名/自動maintenanceなしのローカルcommit対象に限定。terminal/容量/buffer/work/時間/native上限、公開/producer封印、Dot PAUSED全体設定と既存436成果物は不変。実port/実時計/実timer/ビルド/子process起動/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/判定・通知条件変更/pushなし。実lifecycleとB4-B4以後は別承認。

**105-3 B4-B3 非公開phase/operation/helper監督接続 (2026-10-31 JST、未実行コードとメモリ内試験のみ)**: `bccbce8`基準、明示承認により[実装](NATIVE_BAR_ADMISSION_PARENT_CONNECTION_DESIGN.md#b4-b3-private-supervision-implementation)。単一B2 owner/元B3時計・cohort期限のまま、case用2timerをbuilder timerと分離し、元deadline・参照・世代・早期発火残時間・解除不明時の元枠保持・停止後stale callbackを検証。case metadata helperは元の共通slot/counter/固定spawn箇所へ接続、await前予約と65536byte ACL出力・hash事前消費、既知closeまで保持。未開始command下では同じoperation予約/timerを借りて期限更新なし、開始済みwriteとhelperは排他。供給phase view/合成pendingによるrelease分岐試験であり全正常lifecycleの証明ではない。新32メモリ+3境界、関連15ファイル978件成功、失敗/cancel/skip0。terminal7654・wrapped54767/65536・buffer2375680/4259840・作業/時間上限は不変、helper最大2*65536bytesは保守的な32親line枠のうち実5commandとの差分内で計上。公開入口/policy/host/native/実helper計画/実worker・B5/B6 producerは固定拒否、後続consumer寿命・launch/write/callback/end/full compositionは未接続。実port/実時計/実timer/ビルド/子process起動/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開なし、判定・通知条件不変。独立レビュー/commit/push未実施。

**105-3 B4-B2 独立レビュー・訂正 (2026-10-31 JST、実操作なし)**: `30fb7fc`上の差分を[読み取り専用2名で確認](NATIVE_BAR_ADMISSION_PARENT_CONNECTION_DESIGN.md#b4-b2-independent-review-and-corrections)。P2 4件(FD4の親command混入、元qualification停止の未伝達、正常終端EOFの失敗化、同batch終端後の端数見落し)とP3 2件(literal-element表記のeffect-call guard抜け、混在suffixの破棄量を完全に見せる点)を再現して修正。B2共通frame処理へ制限付き内部`worker_frame`、元case専用`noteOwnerStop`を追加し、親ordinal消費なし・時刻不明/null・clock invalid不変・猶予新設なし・保存済み証跡不変を直接試験。正常EOFはdecoder確定後に既存checkpointで扱い、追加bytes/partial/decoder障害を区別。元raw suffixを再decodeせず拒否し、不明破棄量を明記、dot/element呼出しの静的検査を統一。担当別再レビューで残指摘なし。関連13ファイル943件(209/12/144/9/250/9/91/83/10/53/10/57/6)成功、EOFの一部試験は同じB2 owner上の供給terminal viewによる分岐検証で全正常lifecycleの証明ではない。54767/65536・全buffer/work/時間/native上限と実行封印は不変。元11ファイルと関連B2 model/test/boundaryの計14ファイルを、hook/署名/自動maintenanceなしのローカルcommit対象に限定。Dot PAUSED全体設定と既存成果物を照合、実port/実時計/実timer/ビルド/運用子process/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/判定・通知条件変更/pushなし。B4-B3以降は別承認。

**105-3 B4-B2 非公開参照・単一受付・終端診断の接続 (2026-10-31 JST、未実行コードとメモリ内試験のみ)**: `30fb7fc`を基点に[実装記録](NATIVE_BAR_ADMISSION_PARENT_CONNECTION_DESIGN.md#b4-b2-private-reference-and-receive-implementation)を追加。既存policy先頭拒否の内側へ19非公開関数とowner/session WeakMapを追加し、元qualification/build/namespaceの参照・1回の予約・1つのB2 coordinator/decoderへ接続。実request/work/allocation/receipt/新worker資格は固定拒否、実際のowner作成経路や公開backend/issuerは開けない。FD4元参照の通常1回受付/停止後の時計なしlate受付、decoder失敗batchのprefix不採用、通常拒否のfreeze/no fallback、EOF後endedと追加bytesのrefused、固定飽和counterと子/4pipeの独立終端事実を確認。元pending期限DをD+500入力より先に中継、未知時計は捏造時刻なし停止、残り1ms未満は従来B2どおり観測時刻で停止してlateへ(帯/判定条件変更なし)。exit/closeから資源解放や成功を補完せず、実write/callback/end handlerは後続。表示wrapper26 bytesを追加計上し54767/65536、B1 terminal7654・既存buffer/work/時間上限不変。専用48/4件、関連13ファイル926件を各main-threadで成功(Node 24.18.0)。実port/実時計/実timer/ビルド/運用子process/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/判定・通知条件変更なし。独立レビュー/commit/pushとB4-B3以降は別承認。

**105-3 B4-B1 commitレビュー訂正 (2026-10-31 JST、実操作なし)**: `cda94a7`を[コードと照合](NATIVE_BAR_ADMISSION_PARENT_CONNECTION_DESIGN.md#b4-b1-commit-review-corrections)。archive複製でbuild:package、9ファイル803件(Node 24で3回、linux/win32偽装、Node 20.19.6/26.12.1、CRLF、ファイル別isolation=none)、全unit 4392件(失敗0、既存skip 2)は成功。P2 3件を再現して修正: callback未受信のcommandはpending世代だけに限り、pendingは最新世代に限る(後続commandとの併存とhelper重複検査のすり抜けを防ぐ)。uncertainとcallback受信後もstartedのcommandには初回停止を必須化。権限flag検査を強化。P3: 期限で既にuncertainのwriteへの遅れcallbackで、参照transportは`callback_at`に遅い時刻を残し親契約は`observation_point`だけに残す意図的な差を試験で固定(transport不変)。読み取り専用2名の独立レビューで、状態担当は参照transportの202状態で誤拒否なしを確認しP3 3件: phase helperは予約確定前に閉じる、shutdown writeは最新記録、を修正。phase残り1ms未満の瞬間の扱いはB4-B2の未決事項として試験で固定(時刻順序の再構成はvalidatorの範囲外)。境界担当は両試験を通る権限flag迂回(文字列要素の`defineProperty`、`__proto__` getter、`Object.create`+JSON、代表外の経路)を実証し、再レビューでもUnicode escape・計算class field/method・正規表現named group・未通過のcallback種別、3回目は関数値の欄・`replace` callback・zod enum mapによる迂回を実証。静的には解析後の名前で権限名をリテラル`false`の初期値を持つproperty keyとしてだけ許し、計算property名はリテラル限定、class/accessor・正規表現literalのnamed group・callee以外の`.enum`と`__proto__`/`JSON`/`create`/`fromEntries`/`groupBy`/`groups`/`RegExp`/`match`/`matchAll`/`replace`/`replaceAll`/`Enum`/`Values`を禁止。メモリでは全試験の返却値と引数を記録して関数値も含め再帰検査し、全export・全route・全時計lane・全callback種別とCANCEL両lane・全work状態の通過も確認する二層に再設計。静的層は最善努力で、試験が通らない入力組合せでの未列挙APIによる意図的なkey生成は残余として明記。状態担当の最終再レビューは要修正なし、境界担当の3回目の指摘は同担当の変異で解消を確認。修正前の受理を個別に確認し、変異は全検出(validator/注入11、guard 25、walk各節とcallback種別の二重変異、記録器除去)。迂回例は両試験で失敗。9ファイル812件(209/12/139/9/250/9/91/83/10)成功。schema/export/7654・54741容量/buffer/work/時間上限/実行封印は不変。push/実port/実時計/実timer/運用子process/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/判定・通知条件変更なし。B4-B2以降は別承認。

**105-3 B4-B1 独立レビュー・訂正 (2026-10-31 JST、実操作なし)**: `8c9bba1`上の未commit 12ファイルを[読み取り専用2名で確認](NATIVE_BAR_ADMISSION_PARENT_CONNECTION_DESIGN.md#b4-b1-independent-review-and-corrections)。P2計5件を再現して修正: 期限後も元callback待ちのpending uncertainを拒む、期限後callbackのdecision startedを許す、元command pipe不在でもend呼出し済みを許す、分割代入によるconstructor抽出を静的guardが見逃す、computed propertyの権限trueをfalse-only検査が見逃す。各修正前の失敗を確認し、停止ありの未受信callback保持・D/D+1の通常/停止後投影・pipe有無とnull/返却/不明結果・非実行の静的変異を追加。担当ごとの再レビューで追加要修正なし、境界担当は9件再実行、状態担当の再確認は静的のみ。親は9ファイル803件(209/12/139/9/247/9/91/78/9)を各main-threadで成功。schema/export/7654・54741容量/buffer/work/時間上限/実行封印は不変。構文/差分/文書link/保護ソース・既存成果物・Dot PAUSED全体設定hashをcommit前に再照合し、対象12ファイルのみhook/署名/自動maintenanceなしでローカルcommitする。push/実port/実時計/実timer/ビルド/運用子process/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/判定・通知条件変更なし。B4-B2以降は別承認。

**105-3 B4-B1 純粋契約・容量計算とメモリ内試験 (2026-10-31 JST、実操作なし)**: レビュー済み設計`8c9bba1`を基点に[実装記録](NATIVE_BAR_ADMISSION_PARENT_CONNECTION_DESIGN.md#b4-b1-pure-contract-implementation)を追加。元計画時の整数ms切捨て予約、B2入力より先に元期限で停止を中継するcheckpoint、callbackの観測結果と有効な配送判定の分離、最大5command/4pipe/2timer/1helperの固定terminal DTO、飽和counter・全24caseの供給work総量を純粋関数化。B2に元case参照を先に確認する停止/時計無効専用入口を追加し、通常の時刻付きAPI・protocol/windowの単一ownerは維持。単体/境界9ファイル795件(209/12/139/9/247/9/91/72/7)成功(Node 24.18.0、各main-thread実行)、元transportとの30比較・丸め84組・容量/予算の境界と禁止操作guardを含む。terminal上限7654 bytes、既存B2予約47087との合計54741で65536内、既存buffer/work/時間上限は不変。最大shapeは説明用上限で有効な状態や実行資格ではなく、未知work・通常CANCELの決定producer・新worker/host/実証跡producerは遮断要因のまま。変更は新純粋helper1・新test2・B2 model・既存関連test・文書5のみ。独立レビュー/commit/pushなし。実port/実時計/実timer/ビルド/運用子process/native読取/fixture/署名/実データ/MCP登録/本番有効化/Dot再開なし、判定・通知条件不変。B4-B2以降の接続は別承認。

**105-3 B4-B 設計レビュー訂正 (2026-10-31 JST、文書のみ)**: B4-B[詳細設計](NATIVE_BAR_ADMISSION_PARENT_CONNECTION_DESIGN.md#design-review-corrections)を`87846e9`のコードと照合。runtimeの封印・予算・容量・期限式・frozen/refused/ended振り分け・stdio/FD役割の記述は一致。P2 1件: 書込み期限はsidecarが持ちB2へ停止を中継する構成なのに、B2が別producer(B5のreceipt/observer等)から期限後の時刻を先に受け取る順序を禁じていなかった。現行B2で再現し、期限Dの後にD+500の入力が入ってからDで中継すると誤った`clock_order`(時計無効・settlementなし)、検出時刻D+900で中継するとsettlement起点がずれて猶予が延びる。全てのB2時刻付き入力を1つの親checkpointに通し、先にsidecarの期限を評価してその瞬間で停止を中継する規則と、B4-B1/受入れ項目を追加。P3 3件: 通常CANCELと停止時CANCELの条件を分け通常CANCELの決定producerは未定義の遮断要因と明記、command-pipe endは正常FINALIZE後も含め1回、phase/操作timerはB3-Cのbuilder用timer slotと別でcase中は未使用。文書を当てたarchive複製で全unit試験成功。コード/試験/上限は不変。実時計/実timer/port/ビルド/子process/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/pushなし。

**105-3 B4-B 未実行の親接続詳細設計 (2026-10-31 JST、文書のみ)**: `87846e9`のP3レビュー済み契約と現行private runtime/B2を照合し[設計案](NATIVE_BAR_ADMISSION_PARENT_CONNECTION_DESIGN.md)を追加。実接続のadmissionはB2の元protocol/window 1組だけとし、P3の比較用transport modelを二重接続しない。非公開sidecarは元pending write・最大5commandの予約/callback/close事実のみ、通常/停止時CANCELと遅延4件/共有32frameを同じ元台帳で処理。時計故障は通常APIへnull/古い時刻を渡さず、停止/時計無効だけを記録する狭い純粋入口を別承認案に。元計画時の固定期限と整数ms切捨てを明記し、古いwrite-start+10000msの文言を現行コードどおりに訂正(条件変更なし)。phase timer1・command/helper共用operation timer1・元helper slot、元child/4pipe/generation、実B5/B6 producer必須、実時計不能時の固定terminal欄と凍結証跡不変を整理。B4-B1(純粋契約/容量)、B2(非公開参照/受付)、B3(監督時計timer)、B4(固定launch)、B5(write/close)、B6(単一owner結合/独立レビュー)へ分割し各別承認、最初はB4-B1の純粋契約とメモリ内試験を推奨。新worker/実証跡producer/具体的startup・全体work planは未確定の停止要因として残し、容量/時間/権限を増やして通さない。コード/試験/設定/実行入口の変更、実port/実時計/実timer/ビルド/運用子process/native読取/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/commit/pushなし。判定・通知条件は不変。

**105-3 B4-P3 独立レビュー (2026-10-31 JST、実操作なし)**: `c9524b4`上の未commit 5ファイルを[読み取り専用2名で確認](NATIVE_BAR_ADMISSION_CANCEL_LATE_FRAME_DESIGN.md#b4-p3-independent-review)。状態/順序/期待値担当は元CANCEL・停止/期限/callback順序・供給事実の中継・証跡/生存保持の照合を確認し217件(新規P3 41件を含む)成功。境界/文書担当は静的確認のみで、import前の禁止操作guard・最後の握潰し検知・容量/権限/封印の不変・41ケースの記述範囲を確認。両者とも要修正指摘なし、レビューによるtest/model修正なし。実装側は関連7ファイル669件・構文/差分/追加文書link/bare-command検査と保護2568ファイル・既存436成果物・Dot PAUSED設定全体hash不変を再確認。確認したのは有限の供給データ再生と明示した作業決着の保持条件であり、実接続/元callback来歴/worker no-op/native適格性ではない。対象test1・文書4だけをローカルcommit対象とし、hook/署名/自動maintenance/ビルド/pushは実行しない。実port/実時計/実timer/運用子process/native読取/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/判定・通知条件変更なし。B4-B以降は別承認のまま。

**105-3 B4-P3 メモリ内結合検証 (2026-10-31 JST、実操作なし)**: `c9524b4`を基点に[41ケースを追加](NATIVE_BAR_ADMISSION_CANCEL_LATE_FRAME_DESIGN.md#b4-p3-memory-verification)。同じ架空scheduleをtransport/B2の独立modelへ再生し、binding/総frame/方向別ordinal/通常trace・baseline/state/遅延行・捕捉状態を操作後に比較(実台帳の二重接続・容量合算なし)。通常RELEASED後の元CANCEL、停止4段階、上限凍結/不正拒否と計画順、報告・索引の読戻し前後6段階、元query/release/status-writeの保持とclose通知順、時計3障害、元write期限の4境界、decoder失敗/終端後EOF、停止後callback3結果、元猶予/全体期限、既知C1の保持を確認。B2に元write期限の権限があるとは扱わず、transportが検出した停止/配送結果だけを供給事実として明示再生し、拒否した開始は渡さない。配送結果不明でも期限内の有効callback時刻は保持する既存契約に合わせ、試験の期待値1点のみ訂正、model本体は無変更。7ファイル669件(209/12/217/9/122/9/91)成功(Node 24.18.0)、全unit/他Node版/実接続の成功とはしない。変更は既存test1・文書4のみ、容量/schema/export/実行入口/設定不変、保護2568ファイル・既存436成果物・Dot PAUSEDと設定全体hash一致。独立レビュー・commit/pushは未実施。実port/実時計/実timer/ビルド/運用子process/native読取/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/判定・通知条件変更なし。P3独立レビュー後もB4-B以降は別承認。

**105-3 B4-P2 レビュー訂正・独立レビュー (2026-10-31 JST、実操作なし)**: 未commitのP2をコードと設計に照合し[訂正](NATIVE_BAR_ADMISSION_CANCEL_LATE_FRAME_DESIGN.md#b4-p2-review-corrections)。通常拒否(worker frame・親command計画・transport段の受信拒否・B2 frame拒否)まで捕捉を`refused`にして停止時CANCELをclose-onlyにしていた点を、受付凍結のみの`frozen`に分離(B4-Aで決めたCANCEL経路を復元)、late側だけOBSERVED後のTRACE_CHUNKを拒否していた点を通常規則に統一。続いて読み取り専用2名の[独立レビュー](NATIVE_BAR_ADMISSION_CANCEL_LATE_FRAME_DESIGN.md#b4-p2-independent-review)を実施し全指摘を再現して修正: 5件目/共有frame上限の受付停止も`frozen`(期限停止後のtrace流入で停止時CANCELが失われる回帰)、late FAILEDのphase判定を通常と同じ受理済みPREPARE基準に、正常caseへの時刻付きB2 late_frameは受付凍結、終端後の受信障害は`ended`のまま、時計障害後の時刻付きlate_frameは拒否(時刻なし入口のみ)。late側の各拒否ゲート17か所が単独変異で生き残っていたため否定試験を追加(拒否理由・`refused`・行/ordinal不変・close-only)し全変異を検出、空振りしていた順序pin3か所を修正、B2の解析前拒否をJSON.parse監視で確認。late RELEASEDのclose errors/resources/hashは保持入力があっても未検証と明記(本物の失敗報告を拒否しないため)。修正前に失敗する試験と各修正の単独戻しで確認。7ファイル628件(209/12/176/9/122/9/91)をNode 20.19.6/24.18.0/26.12.1・linux/win32偽装・CRLFで成功、全unit試験成功。容量/schema/export/wire/上限は不変。実port/実時計/実timer/ビルド/子process/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/pushなし。

**105-3 B4-P2 遅延検証・単一台帳・容量計算 (2026-10-31 JST、実操作なし)**: `a94a27d`を基点に[純粋modelとメモリ内合成試験を実装](NATIVE_BAR_ADMISSION_CANCEL_LATE_FRAME_DESIGN.md#b4-p2-memory-implementation)。通常/遅延でv2 envelope・payload schemaを共用し、停止後も元binding/worker方向・番号/元command開始/単発kind/trace順序を確認して、同じprotocolの総frame数・worker番号と最大4件のhash/sizeのみを1回進める。遅延RELEASED/FAILEDは診断専用・内容照合未検証・受信時刻不明で通常release/evidence/C1/PASSへ昇格せず、終端で捕捉終了。不正/重複/decoder・部分EOF失敗では捕捉拒否・以後close-only、通常semantic拒否・上限超過では受付凍結のみで停止時CANCEL経路は維持([レビュー訂正](NATIVE_BAR_ADMISSION_CANCEL_LATE_FRAME_DESIGN.md#b4-p2-review-corrections)後)、元callback/close/exit事実と最初の停止を保持。transportは停止済み/通常受理前の時計・期限故障を時刻なし診断へ1回だけ振り分け、B2は元の保持中停止caseだけの専用入口を追加(一般時刻規則不変、停止時刻不明はnull)。保存済みreport/index bytes・hash・FAIL行は更新しない。通常B2 summaryには件数/状態のみ、詳細は同一台帳の別viewとして容量を確保し、遅延保持759・transport/lifetime9274・B2診断/全体16161/47087 bytes、buffer2375680/4259840と既存上限は不変。初期実装時は7ファイル595件(191/12/170/9/113/9/91)成功、境界の静的変異と禁止操作tripwireも確認。実装時点では全unit/build/native/運用試験・独立レビュー・commit/push/P3結合/実接続は未実施。実port/実時計/実timer/子process/native読取/fixture/署名/実データ/MCP登録/本番有効化/Dot再開なし。Dot PAUSEDと判定・通知条件は不変。

**105-3 B4-P1追加確認 (2026-10-31 JST、実操作なし)**: commit済み`8be3a6d`をコードと照合し[P3 1件を修正](NATIVE_BAR_ADMISSION_CANCEL_LATE_FRAME_DESIGN.md#b4-p1-follow-up)。v2 protocolの診断用`retain`がRELEASED中は常にfalseで、元CANCELが計画中/callback待ちでcleanup/FINALIZEを拒否している間も「解放可」と表示していた点を、元CANCELの完了まではtrueに(不明なら停止で保持)。現在`retain`を読むゲートはなく、`retain`はcleanup許可ではないと明記。修正前に失敗する試験3件と静的検査の固定を追加。P1ゲートを1つずつ外す動作上の変異11通りは8通りを検出、残り3通り(停止時CANCEL条件、release値条件、cleanup_precheck以降のreceipt)は到達不能な等価変異。関連7ファイル・全unit試験成功。容量/export/wire/上限は不変。実port/実時計/実timer/ビルド/子process/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/pushなし。

**105-3 B4-P1独立レビュー (2026-10-31 JST、実操作なし)**: 13ファイルを[読み取り専用2名で確認](NATIVE_BAR_ADMISSION_CANCEL_LATE_FRAME_DESIGN.md#b4-p1-independent-review)。状態/順序側は元CANCELの狭い開始条件・元期限/参照・callback前cleanup/FINALIZE拒否・B2/C1保持を確認し411件、容量/境界/試験/文書側は529件を個別main-threadで再実行、両者とも対象範囲の要修正指摘なし。実装側も529件成功、構文/差分/文書link/bare-command検査と保護2568ファイル・既存436成果物・Dot PAUSED設定全体hash不変を確認。静的変異はsource shape確認であり変異実装の動的実行とは区別。真正worker no-op/callback来歴/live適格性/native/V8実測は未確認、P2/P3と実接続は未実装のまま。今回承認はローカルcommitまででpushなし、Git署名/hook/buildを実行せず、実port/実時計/実timer/子process/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/判定・通知条件変更なし。

**105-3 B4-P1 CANCEL契約・メモリ内合成試験 (2026-10-31 JST、実操作なし)**: 設計承認とP1の別承認に基づき[実装](NATIVE_BAR_ADMISSION_CANCEL_LATE_FRAME_DESIGN.md#b4-p1-memory-implementation)。通常RELEASEDの真正検証後、元の未開始・通常CANCELのみ同じordinal/token/hash/元期限で開始可能にし、過去の未完了write・停止/時計故障・新規CANCEL等は拒否。callback完了前のprotocol teardown/FINALIZE、transport teardown、B2のobserver/helper開始・cleanup/delete/absence receiptを拒否。CANCEL計画の取消し・番号巻戻し・送信済み偽装・追加frame/取消枠なし。最初の正常drain1件、transport早期cleanup2件、B2早期cleanup/資源開始4件が修正前に失敗。期限境界/不正release/不明callback/再送拒否/C1保持/既存receipt全行程等を確認。7ファイル529件(154/8/159/11/98/8/91)成功、静的変異はprotocol8・B2 3・transport1を検出。新しいhelper export/import/schema field/保存記録/容量枠なし、8516/16049/46216とbuffer2375680/4259840 bytes・既存上限は不変。workerの解放後no-opは要件と封印確認のみで実consumer未実装、B2は供給事実model・元write期限はtransport契約のまま、P2遅延経路/P3結合・独立レビュー・commit/push未実施。実port/実時計/実timer/ビルド/子process/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開なし。Dot PAUSEDと設定全体・判定/通知条件は不変。

**105-3 B4-B前のCANCEL/遅延frame設計案 (2026-10-31 JST、文書のみ)**: `88edb86`のコードと[設計案](NATIVE_BAR_ADMISSION_CANCEL_LATE_FRAME_DESIGN.md)を照合。未送信CANCELは計画時にordinal/frame/取消枠を消費済みのため、削除・番号巻戻し・FINALIZEへの差替えを不可とし、通常経路で真正RELEASED受理済みの場合だけ元CANCELを元期限内・同じ番号/bytes/tokenで1回送る案を推奨(workerでは解放後no-op、追加native取消/再解放/応答なし)。停止後RELEASEDはこの例外を開かず、構文/束縛/順序を検査した最大4件・総32frame以内のhash/size診断だけにし、真正release/cleanup/PASSへ昇格しない。時計故障時は元の停止caseに限定した時刻なし純粋入口を提案し、一般B2時刻規則・保存済み証跡・最初の停止/期限は不変。通常semantic拒否/decoder不整合では再同期せず捕捉を停止。B4-P1(CANCEL純粋契約)、P2(遅延検証/単一台帳/容量)、P3(メモリ結合/独立レビュー)に分割し各別承認、B4-B/C/D接続と実行は未承認。コード/試験/設定は変更せず、実port/実時計/実timer/ビルド/子process/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/commit/pushなし。判定・通知条件は不変。

**105-3 C-C1b-4-B4-A 生存保持model訂正と追加確認 (2026-10-31 JST、実操作なし)**: 別承認により`64624b4`で生存保持modelを[訂正](NATIVE_BAR_ADMISSION_WORKER_TRANSPORT_DESIGN.md#b4-a-lifetime-model-correction)(schema v2)。新portは参照なしで開始し、固定listener設置だけでは不十分で明示`ref()`+`hasRef()`の結果を必須化、作業開始ごとに両portの現参照観測を要求、listener除去/想定外eventは停止、close呼出しは対全体で1回のみ、両端の非同期close event 2件で初めて確認。割当時の元port識別を別保持し、参照喪失後も元close eventを記録。独立レビューP2 2件(元close事実の喪失、method曖昧な静的変異)も修正し、診断最大8516 bytes(上限16384不変)。commit後の[追加確認](NATIVE_BAR_ADMISSION_WORKER_TRANSPORT_DESIGN.md#b4-a-lifetime-correction-follow-up)でP3 2件を修正: close呼出し後で自端close event前の`message`/`messageerror`/listener除去が汎用`invalid_lifetime_event`で停止していた点を各自の停止理由に(close進行は維持、close後のlistener設置は拒否のまま)、割当時unknownの未識別端をclose時に`closing`表示していた点を割当状態のままに。追加8件中4件が修正前に失敗、各修正の単独戻しも検出。記憶131+境界7、関連6ファイル399件をNode 20.19.6/24.18.0/26.12.1・linux/win32偽装・CRLFで成功、全unit試験成功。容量/schema/export/import/上限は不変。実port/実時計/実timer/ビルド/子process/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/pushなし。

**105-3 C-C1b-4-B4-A 2回目独立レビュー対応 (2026-10-30 JST、実操作なし)**: commit済み`cefe39d`のB4-A契約を読み取り専用2名で確認し[修正](NATIVE_BAR_ADMISSION_WORKER_TRANSPORT_DESIGN.md#b4-a-second-review-corrections)。P2 3件: callback時刻の巻戻り/別領域で停止せず進行扱いになりFINALIZEがDONEへ届く点を、その時計拒否で即停止に。無関係な停止後のGO callbackが元期限を確かめず停止時CANCELを開く点を、時刻付きは元期限で判定(期限後はuncertainでclose-only)、時刻なしは時計無効の保持に。callback待ちの停止計画がprotocolにCANCEL frame/ordinalを確保してから`command_busy`で拒否し1回の計画も消費する点を、確保前の拒否(計画は未消費、callback確定か期限経過後に1回だけ計画)に。P3: 期限切れ/1ms未満の再利用CANCELを提示しない、1ms未満のwrite開始拒否のsettlement起点を観測時刻に、停止時CANCEL自身の時刻付きcallbackで決着、phase期限後の明示停止は`phase_deadline`、受信時の孤立サロゲートをdecode前に拒否。試験境界: 最終試験で握りつぶした禁止操作を検出(`--test-isolation=none`/直接実行でも失敗)、`AbortSignal.timeout`/Sign・Verify・DH・ECDH/`BroadcastChannel`/`process.report.writeReport`/`v8.writeHeapSnapshot`/`inspector/promises`/`node:sqlite`(named importはresolve hookで拒否)を遮断、静的検査に反射系禁止語と計算キー制限、全tripwireのimport前配置・エスケープkey・容量値(2375680/4259840/8207、READY 2214、B2 16049/46216)を固定。修正前失敗13件、各修正の単独戻しと担当Bの変異も検出。記憶81+境界6、controller/assembly含む4ファイル331件をNode 20.19.6/24.18.0/26.12.1で成功。RELEASED時の未開始CANCEL、停止後frameのlate記録、計画時固定の書込期限、非時計schema誤りの時計無効化、保持内訳、生存保持modelの差は記録のみ。上限/export/helper import/native/runtime接続は不変。実時計/実timer/port確保/ビルド/子process/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/pushなし。

**105-3 C-C1b-4-B4 設計レビュー訂正 (2026-10-29 JST、文書のみ)**: `cefe39d`の4-B4[詳細設計](NATIVE_BAR_ADMISSION_WORKER_TRANSPORT_DESIGN.md#b4-design-review-corrections)を`c1207aa`の現行コードと照合し、B4-B以降の本文を5点訂正。新phase timer/case中helperへ`c1207aa`の規則(取消し前の停止記録、期限とそれ以外の停止理由の区別、同期OS復帰ごとの時計確認、callback順序に依存しないlate判定)を継承。MessageChannelは既定でunref、最後の`message` listener除去で無通知unref、片方の`close()`で両port終了(2回目は無効)のため、明示`ref()`/`hasRef()`再確認/listener除去と`once`の禁止、close呼出し1回と`close` event 2件の確認へ修正(リポジトリ外の使い捨てscriptでNode 20.19.6/24.18.0確認、プロジェクトコード/worker/native非実行)。stdioはsocketpairのためFD3の逆方向byteを停止扱い(件数のみ保持)、失敗workerの非0終了は固定`process.exitCode`1か所(86と別)、コマンドpipeのphase timer/停止CANCEL/close管理はB4-B・observer/作成/証跡書込/削除側は4-B5と分担を明記。B4-A生存保持modelのport別独立closeと割当後の参照喪失を表せない点はmodelの未訂正の差として記録し、訂正は別承認。B4-Aコード/試験/上限は不変。文書を読むunit試験をarchive複製で再実行。文書3のみ変更し、実時計/実timer/port確保(プロジェクト)/ビルド/子process/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/pushなし。

**105-3 C-C1b-4-B4-A 独立レビュー対応 (2026-10-29 JST、実操作なし)**: 実装・レビュー基準`c1207aa`の11差分(設計原案の基準は`930267a`)を読み取り専用2名で[確認・修正](NATIVE_BAR_ADMISSION_WORKER_TRANSPORT_DESIGN.md#b4-a-independent-review-and-corrections)。P2 3件: 停止後uncertain callbackを元write台帳へ一度だけ反映してCANCELを拒否、検証エラー時も今回検証済み親時刻だけを保持して元settlementへ束縛(時計不明は不可)、JSON化前にエスケープ/UTF-8/LFの正確なbyte数を制限して超過canonical文字列の生成を防止。前2件の再現2本と後者の4例は修正前に失敗し修正後成功。後者は拒否hookで実際の超過文字列を生成せず、旧拡張量は静的推論と区別。private encoderの文字/境界照合、5command+37workの独立到達診断、builtin timers/promises/scheduler別名の拒否も追加。状態担当は61+境界5+既存244、容量担当は最終66+境界6を独立再確認し未解決指摘なし。最終関連15ファイル856件成功、失敗/skip0(初期848は履歴)。構文/参照/空白、portable-command走査、保護2568内容hash・旧436生成物hash/size/mode・Dot PAUSED/設定全体hash不変を確認。pure helper4・試験4・文書3だけを依頼されたlocal commit対象とし、実時計/実timer/port/ビルド/運用子process/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/判定・通知・保持条件変更/pushなし。

**105-3 C-C1b-4-B4-A 純粋通信・生存保持契約 (2026-10-29 JST、未commit)**: 推奨sliceを進める承認により[実装記録](NATIVE_BAR_ADMISSION_WORKER_TRANSPORT_DESIGN.md#b4-a-pure-contract-implementation)を追加。READYの必須worker時計領域とBASELINED/trace整合、B2の親領域との分離・容量再計算をv2純粋modelだけに反映。新helperは元protocol/windowを再利用し、1pending command・計画/start/callback・backpressure・元期限・不明GOはclose-only・同一CANCEL台帳と取消し計画一度限りをモデル化。生存保持は架空の1pair/2portと最大37元作業の保持/独立closeのみで実MessageChannelなし。診断metadata/5command/encoded retained2375680/transient4259840 bytesを別計算しnative/時間/frame/証跡上限は維持。新59メモリ+境界5、関連15ファイル848件成功、失敗/skip0。不正時刻のclock-invalid保持、close-only再計画、未開始予約の遅延検出は各再現失敗後に修正。元B2の実receipt/teardown権限・runtime/session/worker/実タイマー/署名/fixture/index/full24case接続は未実施。前回設計文書3も未commitのまま保持。実時計/実timer/port確保/ビルド/運用子process/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/判定・通知・保持条件変更、独立レビュー/commit/pushなし。

**105-3 C-C1b-4-B4 worker通信・終了接続の詳細設計 (2026-10-29 JST、文書のみ)**: `930267a`基準の[詳細設計](NATIVE_BAR_ADMISSION_WORKER_TRANSPORT_DESIGN.md)を追加。元cohort/case/child/pipe・共有ordinal/frame台帳、GO書込開始とcallbackの区別、配送不明時は再送/CANCELせず元pipeのcloseのみ、停止後の時刻不明な元終了結果、準備前の全helper importとC0-only選択・U0鍵なし、元query/release/closeとbounded projectionを具体化。現行READYにworker時計領域がない点はv2限定の必須field追加提案として分離。timer満了後の未確定queryを自然終了させない固定の生存保持参照として、worker内1組の非公開MessageChannel/2port(Worker/threadやメッセージ通信なし)を別の承認点として提案し、実確保は未承認。case開始後のmetadata helperも元phaseに制限する接続を明示。B4-A純粋契約/容量/メモリ試験、B4-B親側、B4-Cworker準備、B4-D元query/終了、B4-Eメモリ結合へ分割。まずB4-Aの個別承認を推奨し、4-B5のfixture/証跡/indexと4-B6全24ケース、host/署名/運用時間資格は未接続・未承認のまま。コード/判定・通知・保持条件/ジョブ設定変更、実時計/実timer/port確保、ビルド/運用子process/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開、独立レビュー/commit/pushなし。

**105-3 C-C1b-4-B3-C 第2回独立レビュー対応 (2026-10-29 JST、実操作なし)**: `930267a`を読み取り専用2名(時計/タイマー/tool寿命、束縛/試験/文書)で確認し、指摘はすべてarchive複製で再現してから[修正](NATIVE_BAR_ADMISSION_COHORT_QUALIFICATION_DESIGN.md#4-b3-c-second-independent-review-and-corrections)。時計/タイマーの中核(期限不延長・取消し1回・promise未決着なし、無作為8000通り)は問題なし。P2 1件(`712112c`由来): 境界試験の文字列`"child = spawn("`をリポジトリ全体のspawn検査が誤検出し全unit試験が全OSで失敗する点を同義の正規表現検索へ修正。P3: タイマー設定時と送信側の参照なし拒否で停止を取消しより先に記録し真の原因を保持、spawn直前の再確認は自身の原因(entry期限/1ms未満)で停止、満了理由を呼出し側へ渡し期限以外は`cc4b3b_tool_timer_stop`で区別、壁時計の調整可能性判定を4-B3-Aと同じ999999ns幅へ統一、同期OS呼出し(lstat/fstat/open/mkdir/opendir/read/write/fsync/fchmod/realpath)の直後に毎回時計を確認し遅延復帰では次の操作前に停止(新規資源とI/O量は先に記録、close/umask復元は後始末として継続)、期限後closeのlate判定をcallback順序に依存させない。試験: 期限直後の遅延復帰を全OS呼出し位置で試す網羅試験3本と静的確認、checkpoint期限、返却timingの同一binding、所有者確認の個別試験、時計source検査の拡張(暗黙`new Date()`/`process.hrtime()`/`uptime`/分割代入/`globalThis`/policy起点、旧検査は新13例中11例を見逃し)、VM内Dateとmain側Date/hrtimeの記録、tripwireのimport前設置確認、決着しないpromiseで止まらない待機。「cohort単位index確認」は所有者確認付き時刻入力のみと訂正し、index接続は4-B5の未実施作業。時計91・接続53・境界9件(旧69/48/6)、関連9ファイル504件を3回・linux/win32偽装・CRLFで成功、変更3ファイルはNode 20/24/26で成功、全unit試験3941件中3939件成功・失敗/cancelled 0(既存skip2)。変異54件中44件検出、残り10件は等価(壁時計後退項・停止後close・次の処理が自ら時計を確認する8か所)。runtime1・試験3・文書2のみ変更し、実時計/実timer/ビルド/子process/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/pushなし。

**105-3 C-C1b-4-B3-C 独立レビュー対応 (2026-10-29 JST、実操作なし)**: `712112c`上の7ファイルを読み取り専用2名で[確認・修正](NATIVE_BAR_ADMISSION_COHORT_QUALIFICATION_DESIGN.md#4-b3-c-independent-review-and-correction)。低1件: 早期callback後の再設定失敗で取消し済み元timerを二重取消しする点を、replacement handle取得成功後のclear-state更新へ修正。新しい再現試験は修正前clear2回で失敗し、修正後1回/偽の取消し不明なし/停止維持/stale callback無効を確認。ケース寿命の試験名も、実際に確認したcohort時刻入力の反復読取へ限定し、ケース生成/終了・実index連携は後続未検証として保持。束縛担当は初期68+48+境界6、時計担当は修正後69+境界6を独立確認し未解決の具体的指摘なし。最終関連754件成功、失敗/skip0。初期753件は履歴と区別。構文/参照/空白、保護2568内容hash・旧436生成物hash/size/mode・Dot PAUSED/設定全体hash不変を確認。runtime1・試験3・文書3だけを依頼されたlocal commit対象とし、実時計/実timer/ビルド/運用子process/native/fixture/署名/実データ/MCP登録/本番有効化/Dot再開/判定・通知・保持条件変更/pushなし。

**105-3 C-C1b-4-B3-C 時計・参照付きタイマーの未実行接続 (2026-10-29 JST、未commit)**: `712112c`基準、接続コードとメモリ内試験のみの承認で[実装記録](NATIVE_BAR_ADMISSION_COHORT_QUALIFICATION_DESIGN.md#4-b3-c-private-clock-and-timer-connections)。非公開の元起点/絶対期限・同一wall sampleのUTC/JSTと単調時計の採取区間・恒久拒否、参照付き元timerの世代/segment・早期/遅延/取消し済みcallback・一度限り取消しと不明参照保持を接続。補助toolは実際の開始点/chunk/closeで再確認し、遅延child終了は元の結果だけ保持。元build/namespace/記録closeとcohort所有者を確認するB2用時刻入力を追加し(index接続自体は4-B5で未実施、第2回レビューで訂正)、build経過時間を再付与しない。運用全体時間は新設せず、policy/host閉包/OS署名の3固定拒否・公開seal維持。新68メモリ+既存接続48+境界6を含め関連753件、失敗/skip0。実時計/実timerはtripwireで拒否し、VM内の架空時刻・手動callback・child emitterのみ使用。実GO/CANCEL/worker/書込/observer/full assemblyの後続接続と実OS資格は未実施。ビルド・運用子process/native/fixture/署名/実データ/MCP登録/本番有効化なし。Dot PAUSED・判定/通知/保持条件維持。独立レビュー/commit/pushは未実施。

**105-3 C-C1b-4-B3-B 独立レビュー対応 (2026-10-29 JST、実操作なし)**: `c1ade36`上の8ファイルを読み取り専用2名で[確認・修正](NATIVE_BAR_ADMISSION_COHORT_QUALIFICATION_DESIGN.md#4-b3-b-independent-review-and-corrections)。中4件: 読戻し後の非同期確認中に記録が変わる点を全identity再照合で拒否(保存先構築中の元記録変更も最終確認)、遅延した元child終了結果を消す点を上限付きdispositionの一度限り保持へ、TypeScript入力集合を一度しか取得しない点をsnapshot前後の元固定コマンド再照合へ、import待ち中の同時呼出しが2helperを起動する点を待ち後のslot再確認へ修正。低2件: addon権限変更のprimary errorをclose失敗で上書きする点と、mode/kind付加前の小さい行で容量確認する点を修正。各再現試験は修正前失敗/修正後成功。試験のimport置換もawaitを保持。追加の低優先フォローとしてsnapshot収集中変更を第2照合で拒否し、初回/before/after計3回を直接確認。guard除去変異の試行は保護機構に拒否され未実施、代替迂回や変異結果の主張なし。状態担当は47メモリ+境界5、入力/容量担当は最終48+境界5を独立再確認し未解決の指摘なし。関連684件成功、失敗/skip0。初期40/676件は履歴として区別。5つの固定拒否ゲート・上限・公開sealは不変。保護対象2568内容hash・旧436生成物hash/size/mode・Dot PAUSED/設定全体hash不変。runtime1・試験4・文書3だけを依頼されたlocal commit対象とし、ビルド/運用子process/native/fixture/署名/鍵/実データ/MCP登録/本番有効化/Dot再開/判定・通知・保持条件変更/pushなし。

**105-3 C-C1b-4-B3-B 非公開ビルド資格・証跡保存先の未実行接続 (2026-10-29 JST、未commit)**: `c1ade36`基準、接続コード追加とメモリ試験だけの承認で[実装記録](NATIVE_BAR_ADMISSION_COHORT_QUALIFICATION_DESIGN.md#4-b3-b-private-unexecuted-connections)。元runtimeの公開2入口を維持し、非公開root内だけに新規build/state/FD/weak参照、入力/依存集合・source AST固定、両mode生成・正確なJS集合/parity、元build記録write/fsync/byte読戻し/close、mask復元、新規reports namespaceの順序を接続。既存root/JSON/modelの流用、任意path/backend/時計/承認flag、再試行・修復・移動・削除なし。所有/ACL/flags/FD-path/リンク/offsetを照合し、不明close・部分作成・元childを単一の非公開scopeへ保持。補助toolは固定argv・参照付き監督・出力上限・signalなしの未実行transport。運用policy/時計/timer/host依存閉包/OS署名の5ゲートは固定拒否、compiler前のhost資格も未開放。preprocessor依存だけではlinker/framework閉包を証明できず、実OS/package条件/未対応CJS等は後続資格のblockerと明記。独立VMの架空FS/FD/child/timerと別registryで新メモリ40+境界5、関連676件成功、失敗/skip0。既存境界は指定private bodyだけ新しい厳格検査へ委譲、公開seal/pure model境界維持。ビルド・子process/worker・native読取・fixture操作・署名/鍵・実データ・MCP登録/本番有効化なし。常用build/旧生成物・Dot停止と判定/通知/保持条件は維持。実機資格・生きた参照発行・独立レビュー/commit/pushは未実施。

**105-3 C-C1b-4-B3-A 独立レビュー対応 (2026-10-29 JST、実操作なし)**: `63ff06b`上の6ファイルを読み取り専用2名で、状態/束縛/namespace/時計と容量/試験/境界/文書に分けて[確認・修正](NATIVE_BAR_ADMISSION_COHORT_QUALIFICATION_DESIGN.md#4-b3-a-independent-review-and-corrections)。P2二件: 拡張子置換で順序が変わる正常JS集合を誤拒否する点を、期待出力名のsortで修正。超過拒否後にもmanifest上限超の行を保持する点を、追加前のbyte確認とpage全体の検証後一括反映へ修正し、無効な末尾行による部分反映も防止。新しい正常系と保持量/原子性の試験は各修正前に失敗し修正後成功。P3: 累計4097行目・65page目の直接拒否試験を追加し、拒否後も4096行/64pageを維持。上限・資格flag・実行入口は不変。状態担当はsort修正とメモリ83件、容量担当は全修正とメモリ86+境界4件を独立再確認し未解決の具体的指摘なし。実装セッションで関連631件成功、失敗/skip0。構文/参照/空白と保護対象2568内容hash・旧436生成物hash/size/mode・Dot PAUSED/設定全体hashの不変を確認。承認済み文書3・新helper/試験3だけをユーザー依頼のローカルcommit対象とする。ビルド・運用子process/native/fixture/署名/鍵/実データ/MCP登録/本番有効化/Dot再開/判定・通知・保持条件変更/pushなし。

**105-3 C-C1b-4-B3-A 純粋契約・容量計算・メモリ試験 (2026-10-29 JST、未commit)**: `63ff06b`と承認された設計を基準に[実装記録](NATIVE_BAR_ADMISSION_COHORT_QUALIFICATION_DESIGN.md#4-b3-a-pure-contract-implementation)を追加。純粋helper1・試験2のみ新設し、元の設計差分を保持。4096行/64page・128行/64KiB per page・全manifest2MiB、file64MiB/pass256MiB、入力4回+全体4回のhash計2GiB、資格helper上限131072/最大予約65920と計算式、record全体4MiBを定義。後続writer操作の予約は含まないと明記。入力固定→両mode前後→正確なJS集合/出力固定→build記録readback/close→新規namespace→mode/final照合の順序、cohort所有indexの元モデル参照、ACL/FD-path/所有/未知metadataの拒否と不可逆停止、元期限・時計異常・純粋なUTC/JST照合を実装。合成説明はOS証跡ではなく、全資格/実行/保存はfalse・native NOT_RUN。追加試験で両mode共通の余分なJS通過と壁時計前進補正の不確実性漏れを再現・修正。新メモリ82+境界4を含む関連627件成功、失敗/skip0、ファイル単位のmain-thread実行のみ。実行入口/既存コード/スクリプトは未変更。ビルド・運用子process/worker・native読取・fixture・署名/鍵・証跡保存・実データ操作・MCP登録/本番有効化なし。Dot停止・判定/通知/保持条件は維持。独立レビュー/commit/push・後続接続は未実施。

**105-3 C-C1b-4-B3 ビルド資格・証跡保存先・時計の詳細設計 (2026-10-29 JST、設計のみ)**: レビュー済み4-B2 `63ff06b`を基準に[詳細設計](NATIVE_BAR_ADMISSION_COHORT_QUALIFICATION_DESIGN.md)を追加。同じ存続中supervisorの新規build/readback/closeだけから非公開資格を発行し、保存済み記録・旧436生成物・モデルtokenを昇格させない。runtime依存/Node/toolchain/完全入力集合、固定点hashと途中の同一性検査、資格専用の容量/作業会計、固定`reports/<run-id>`の新規所有・ACL/flags・FD/path束縛、caseではなくcohort所有の共有index、停止後の事実記録と保存禁止を具体化。元の単調時計の起点/総期限をbuildから引継ぎ、実write開始時の再確認、参照付きtimer、時計故障の永久停止、UTC/JST表示と経過時間の分離を定義。次は4-B3-A(純粋契約/容量とメモリ試験)、次いでB/C(未実行の資格接続/時計接続)を提案。新しいhash作業/helper件数上限とOS依存/flags出力の確認は未実施・実接続のblockerとして明記。文書3ファイルのみ、実装/試験/ビルド/子process/native/fixture/署名/証跡保存/実データ操作/MCP登録/本番有効化/commit/pushなし。Dot停止・判定/通知/保持条件は不変。

4-B2最終再確認: 両担当とも割り当て範囲で未解決の具体的指摘なし。各担当がメモリ90+境界7件を独立再実行し、状態管理担当は未確定index/NOT_RUN後の境界、試験担当は修正記録と容量上界も確認。関連640件・保護対象hash・Dot状態は実装セッションが照合。ユーザー承認のローカルcommit対象は新helper2/試験2/文書2のみ、push・実操作・後続sliceの有効化は含まない。

**105-3 C-C1b-4-B2 独立レビュー対応 (2026-10-29 JST、実操作なし)**: `b5eb7ea`上の未commit差分を読み取り専用2名で確認し、[P2六件・P3二件と隣接境界を修正](NATIVE_BAR_ADMISSION_UNSIGNED_CONTROLLER_DESIGN.md#4-b2-independent-review-corrections)。P2: CANCEL書込開始時に元の時間枠/時計/遅延した元write不明を再検証、停止をevidenceへ結び付けて確認済みstop_summary+FAILだけを新規確定可能にし候補固定/発行後は新規構築を凍結、不正時刻/未解析envelopeで時刻資格を永久失効、開始済み元writeの完了/不明callbackだけ停止後も元台帳へ反映、停止caseの確認済みindex行を元cohortへ一度だけ保存してから残りNOT_RUN、文字列constructor引数経由の反射を構文検査で拒否。P3: 明示stopの内外時刻を元期限へ統一、cohort期限後のindex closeは実際のclose結果を残しつつtimeout。隣接: 停止後の元absence/finalized readbackは事実のみ保存し通常進行しない、index読戻し保留中はNOT_RUN確定を保留、NOT_RUN後は新規receipt/report/index構築を禁止し元callback/closeのみ残す。最初の追加12試験と隣接4試験で修正前失敗/修正後成功、正の対照3件も追加。元13条件除去を継続検出、効果を持つソース変異26+入口3は実行せず構文で拒否。新メモリ90+境界7を含む関連640件成功、失敗/skip0。診断15976/16384byte、追加JSON投影46143/65536byte、既存上限不変・heap測定ではない。旧4-A/4-B1・実コード/ビルド入力/スクリプトは不変、対象6ファイルのみ。保護対象2568内容hash・旧436生成物hash/size/mode・Dot PAUSED/設定hash不変、判定/通知条件変更なし。ビルド・子process/worker・native読取・fixture・署名/鍵生成・実データ・MCP登録/本番有効化なし。最終再確認後に依頼されたローカルcommitを行い、push/後続sliceは行わない。

**105-3 C-C1b-4-B2 メモリ内親コントローラ組立 (2026-10-29 JST、実操作なし)**: `b5eb7ea`基準、ユーザーの4-B2限定承認で[実装](NATIVE_BAR_ADMISSION_UNSIGNED_CONTROLLER_DESIGN.md#4-b2-memory-composition-implementation)。既存4-Aのprotocol/window/evidence/cohortを新しい純粋helperに所有させ、元のモデル内case token、単一の不可逆stop、共通cohort期限/ケース間時計、source/mode pinsと一度限りexchange、同じ確認済みreadbackからのGO/終了条件導出を接続。GO受理と書込開始を分離、未知closeは枠を保持、正常に片付いたFAIL/BLOCKEDは続行、C1違反は最終FAIL行を残して後続停止。cohort所有indexのclose後も、保持中の元資源の遅延close/終了/診断だけは記録可とし、再進行/再保存/追加生成は不可。実行入口は引数を読む前に無条件拒否し、実資格発行/preparedRuns setter/IO/署名なし。純粋helper2・試験2と文書2だけ変更、旧4-A/4-B1・実コード/スクリプト不変。診断上界15909/16384byte、追加JSON投影上界46076/65536byte(既存モデルと別計上、V8 heap測定ではない)、native256MiB/owner予約/既存各上限/判定・通知・保持条件は不変。新メモリ71+境界7、関連計621件成功、失敗/skip0。13条件除去は実際の純粋な組立関数をメモリ抽出した振る舞い試験で検出し、原形でも同じ13probe成功を確認。実行効果を含むソース変異24と入口変異3は構文検査だけで拒否。tripwireのcall/new自己検査・範囲外realpath等の拒否も確認。個別ファイルのmain thread実行のみ、npm/pretest/ビルド・子process/worker・native読取・fixture・署名/鍵生成・実データ・MCP登録/本番有効化なし。保護対象2568ファイル内容hash・旧436生成物hash/size/mode・Dot PAUSED/設定hashは作業前後不変。独立レビュー/commit/push未実施、4-B3以降の接続と4-C/D/E実操作は別承認。

**105-3 C-C1b-4-B 残実装のスライス具体化 (2026-10-29 JST、設計のみ)**: 最新`b5eb7ea`の第2回4-B1レビュー修正を基準に[実装順・境界・受入条件](NATIVE_BAR_ADMISSION_UNSIGNED_CONTROLLER_DESIGN.md#remaining-4-b-slice-plan)を具体化。次は**4-B2: 既存4-Aのprotocol/時間枠/evidence/cohortモデルのメモリ内組立と、常に実行を拒む入口**を推奨。単一の不可逆stop、共通のcohort期限とケース間時計照合、GO書込開始での時間枠開始、同じ証跡からのbaseline/intent readback/cleanly_settled導出、モデル内参照・1ケース/fixture/worker/observer枠・cohort所有indexの管理、部分進行後の拒否で巻戻し/再試行しない規則を対象にする。実build資格の発行・preparedRuns setter・呼出側callback/FD/PID/任意path/backend/時計関数・モデルから実権限への昇格は対象外。helper2(組立モデル/実行不可入口)・試験2の提案ファイルと厳格イベント契約、24行・各上限/診断容量、全体成功例・停止/喪失/重複/境界変異の受入条件を記載。後続は4-B3 private builder/資格/時計接続、4-B4 sealed worker/transport/C0接続、4-B5 observer/作成/保存/削除/全体進行接続、4-B6組立全体のメモリ受入。各実装・実行は別承認で、4-C/D/Eの既存承認束は不変。今回は文書2ファイルだけ、実装/試験/ビルド/子process/native/fixture/署名/保存/実データ/MCP登録/本番有効化/commit/pushなし。Dot停止・判定/通知条件を維持。

**105-3 C-C1b-4-B1 第2回独立レビュー対応 (2026-10-29 JST、実操作なし)**: `b53a50b`を検証セッションと読み取り専用レビュー2名(署名入口の状態管理/registry束縛、試験/読込先/tripwire/文書)で確認し、P1/P2なし(C0署名は最大1回、C1・取消し・close・喪失・署名失敗後の署名なし、従来入口不変)。P3をユーザー承認で[修正](NATIVE_BAR_ADMISSION_UNSIGNED_CONTROLLER_DESIGN.md#4-b1-second-independent-review-and-corrections): 試行消費後・時計/署名前にregistryの有効性を確認(取消しをしないreaderでは775byteの署名が返っていた)、単一sign直後に秘密鍵参照を解放、readerは常に`b3ba_oracle_unavailable`を記録するためowner報告に`c0_refusal`/`signing_available`を追加しmodeを`null`に。tripwireの記録関数をconstructor可能にしaccessorは代入せずshadow、ChildProcess・process.execve/binding/getBuiltinModule等・Socket接続・HTTP/2・DNS・inspector・fs stream/glob/statfs/watch/openAsBlob等を追加し全記録関数を呼出し/構築で確認(4-A controller試験の同じ書き方も修正)。helperの静的検査は`export`参照全般、`process`は経路の環境変数読取のみ、非数値の添字禁止。helper/fixture/従来試験/C0試験の読込先と無効・競合modeの拒否を一括照合し環境変数の書込みを検出、従来入口は取消し後も次のqueryに署名できる試験を追加。文書の旧件数、「共通buildに純粋JSなし」(古いローカルbuildだけ)とstatus行を訂正。修正前helperで新/変更試験12件失敗、対象変異31件をすべて検出。C0限定18件・署名境界11件・従来28件・controller154+境界10件。関連355件×3・linux/win32 spoof・CRLF・Node 20/24/26・ファイル単位`--test-isolation=none`成功、全体3599/3601(既存skip2)。tripwireは第2の防御線で完全なsandboxではなく、ファイル単位の既定isolationが前提。`git archive`のaddonなし複製でのみ実行し、ネイティブ読取・build・子process/worker・fixture・署名ファイル・実データ・MCP登録・Dot変更なし。ユーザー承認によるローカルcommit、pushなし。残る4-B組立と4-C以降は別承認。

4-B1最終再確認: 両P2は解消済み、追加の具体的指摘なし。署名入口担当は修正後のhook/架空object検査も静的確認、試験担当はメモリ16・境界10件を直接確認し、文書の検証限界も再確認した。関連586+反復44件と状態hashの確認は実装セッションが担当。ローカルcommit後もpush・後続slice・実操作の承認にはならない。

**105-3 C-C1b-4-B1 独立レビュー対応 (2026-10-29 JST、実操作なし)**: `f0d3040`上の未commit差分を、読み取り専用の2名で署名入口の状態管理/束縛と試験/読込先/文書に分けて[確認・修正](NATIVE_BAR_ADMISSION_UNSIGNED_CONTROLLER_DESIGN.md#4-b1-independent-review-corrections)。署名入口に具体的指摘なし。試験側P2二件を修正: 新C0試験が通常実行でも無条件に隔離buildを選んでいた点を、環境変数を変更せず標準/明示BB・BC/明示CCの元経路へ統一。`KeyObject.prototype.export`だけでは具体的な秘密鍵型のexportを覆えなかった点を、固定テスト鍵の生成直後・返却前に具体prototypeへ拒否hookを設定する形へ修正。後者の自己検査はhook同一性を先に確認し、架空objectで拒否関数だけを呼ぶため、実際の鍵exportなし。どちらも修正前失敗/修正後成功。括弧形式exportの無害なソース変異も修正前に検出失敗・修正後検出、境界変異は計14種。関連586件(新C0 16・元28・境界10を含む)と他JS mode反復44件成功、失敗/skip0。通常build/全体CIは未実行で、標準経路はソース抽出のメモリ内検査まで。保護対象2568ファイル・旧436生成物・Dot PAUSED/設定全体hashは不変、判定/通知条件変更なし。ビルド・運用子process/worker・native読取・fixture操作・署名ファイル保存・実データ・MCP登録・本番有効化・Dot再開なし。ユーザー承認のローカルcommit対象は7ファイル、pushと残り4-B以降は対象外。

**105-3 C-C1b-4-B1 C0限定入口・メモリ内署名 (2026-10-29 JST、未commit)**: `f0d3040`基準、ユーザーの明示承認で[実装](NATIVE_BAR_ADMISSION_UNSIGNED_CONTROLLER_DESIGN.md#4-b1-c0-only-memory-signing)。既存helper内に2引数固定のC0限定exportを追加し、元mailbox消費・公開テスト鍵生成・署名箇所は各1つを共用。初期sequence=1/元tip/固定公開鍵を確認、C0試行を署名前に消費、C1/追加要求/取消し/署名失敗から再試行しない。新入口にadvance/setMode/遅延完了を公開せず、replay保持なし、予約65536byte維持。既存入口のcontrols/故障モード/応答形は不変。新メモリ15件・境界9件(追加5)、元署名28件成功。normal/UBSan各既存純粋JSで15+28、normal側関連584件、他modeの反復43件、失敗/skip0。13種の境界変異を拒否、phase/試行済みguard除去は抽出関数でも署名stubへ到達することを確認。実grantのC1拒否と、抽出モデルだけのC1-first試験を区別。共通buildの純粋JS不足に対してCC modeの明示参照だけを追加し、fallback/再buildなし。Node主スレッドのみ、子process/worker・native・fs変更・network・private exportをtripwireで拒否。実署名は承認された公開RFCテスト鍵のメモリ内のみ、署名ファイル保存なし。保護対象2568ファイル・旧436生成物・Dot PAUSED/設定hash `b72799629f5b8269efc7d5eb4ac85cebc91a7fb13e8ee98996e96add6dd488b1` は不変、判定/通知条件変更なし。ビルド・実機・fixture・移動/削除・実データ・MCP登録・本番有効化・Dot再開なし。独立レビュー/commit/pushなし。残る4-B組立と4-C以降は別承認。

**105-3 C-C1b-4-A 第2回独立レビュー対応 (2026-10-29 JST、実操作なし)**: `c29fc04`を検証セッション自身と読み取り専用レビュー2名で再確認し、中7件・低約20件をメモリ内で再現、ユーザー承認で[修正](NATIVE_BAR_ADMISSION_UNSIGNED_CONTROLLER_DESIGN.md#4-a-second-independent-review-and-corrections)。中: 計算済みFAILをcandidateでBLOCKEDへ格下げ可能だった点、RELEASEDの要求数(認証>送信を拒否、C1送信は違反として固定しFAIL・cohort停止)、U4の前後証明をworkerのOBSERVED内の真偽値からsupervisorのreceipt digest(go_intent/release_checked)と報告内の証明へ移動、U4のregistrationを封印済み設定の検証とdata inodeだけが異なる有効なregistrationに限定しreplayに期待setupを復活、receiptのbaseline hashを記録値から計算(v1同等)、完全なinventoryをrecipeの件数・role下限と照合、protocol/時間枠の未試験の拒否条件(変異50件中46件が生存)に試験を追加。低: RELEASED/FAILED後の停止時CANCEL禁止と未送信の通常CANCELの再利用、FAILEDの段階照合、正常経路のcommand close、`worker_configuration`理由、late frameの受信byte hash、期限超過後の停止理由と時刻、ケース開始時の900秒確保、GOなしteardown禁止、`clock_invalid`、不完全inventoryはBLOCKED、解放未確認の診断はFAIL、対象外ケースのusage/証明は矛盾、v1同様の記録可能な拒否でroot locatorを保持、report/indexからfixture名を除去、報告traceの時計/順序、壁時計/保存時刻とbaseline・結果・解放・teardown要約の復元、cohort行の判定・index hash・NOT_RUN、observer予算計算、構文検査と実行時tripwire(範囲外の読取/一覧/metadata・WebCrypto・network・process signal)の強化、teardown収容は10エントリまでと文書の過大記述を訂正。byte/frame/時間/receipt/報告/index上限は不変(比較データ上限16384のまま、最大14891byte)。receipt最大7782/16384、報告194365/262144、index行3529/5290。controller154件+境界10件、対象変異84件をすべて検出、unsigned/joint 782件×3・linux/win32 spoof・CRLF・Node 20/24/26・ファイル単位`--test-isolation=none`成功、全体3574/3576(既存skip2)。`git archive`のaddonなし複製でのみ実行し、子プロセス/ネイティブ読取/コンパイル/署名/fixture/移動/削除/実データ/MCP登録/Dot変更なし。ユーザー承認によるローカルcommit、pushなし。4-B以降は別承認。

**105-3 C-C1b-4-A 独立再レビュー・コミット (2026-10-28 JST、実操作なし)**: [最終確認](NATIVE_BAR_ADMISSION_UNSIGNED_CONTROLLER_DESIGN.md#4-a-final-pre-commit-review)。2名の読み取り専用再レビューで追加P2三件（不正な終了/失敗通知、精算猶予の遅延更新、不正なコホート完了通知）とP3一件（期限超過時刻の記録不整合）を再現・修正。Protocol/cohortの全変更経路に例外時の停止固定を共通化し、最初の停止時刻を既知のphase/cohort期限以内に保持して、後の精算呼出しから猶予を延長しない。追加5試験は修正前に失敗・修正後成功。両担当の再確認で残存する具体的指摘なし。controller125件+境界10件を含む関連507件成功、失敗0・skip0。容量上界7701/191957byteなど既存上限内、判定・通知条件は変更なし。保護対象2567ファイル、旧436生成物、Dot PAUSEDと設定hash `b72799629f5b8269efc7d5eb4ac85cebc91a7fb13e8ee98996e96add6dd488b1` は不変。ユーザー承認により純粋helper4・test2・文書2だけをローカルcommit対象とし、pushなし。ビルド/署名/ネイティブ読取/子worker/observer/fixture/移動/削除/実データ/MCP登録/本番有効化/Dot再開は未実施。4-B以降は別承認。

**105-3 C-C1b-4-A 独立レビュー対応 (2026-10-28 JST、実操作なし)**: 2名の読み取り専用レビューによる中3件・低2件をメモリ内で再現し、ユーザー承認で[修正](NATIVE_BAR_ADMISSION_UNSIGNED_CONTROLLER_DESIGN.md#4-a-independent-review-and-corrections)。不正な時計/書込通知の拒否で停止を固定、書込開始は元の順序・状態・worker存続/pipe開放を検証。開始済みCANCELの完了/不明通知は閉鎖・終了後も1回だけ記録し、新規送信は許可しない。元台帳の未送信ordinal・不明書込・worker終了を、呼出側の資格flagで上書きできないようCLOSE_ONLYへ制限。同種詳細の反復を許す既存schemaに合わせ、6枠すべてを最大variantで計算し、receipt上界7701/16384byte、報告191957/262144byteへ訂正。上限自体は変更なし。追加10試験中8件は修正前に失敗、2件は許可すべき遅延通知等の対照。新規controller 120件+境界10件を含む関連502件成功、失敗0・skip0。main threadで個別実行、npm/pretest/build・子プロセス/ネイティブ/署名/fixture/移動/削除/実データ/MCP登録/本番有効化なし。保護対象2567ファイル、既存436生成物とDot PAUSED・設定全体hash `b72799629f5b8269efc7d5eb4ac85cebc91a7fb13e8ee98996e96add6dd488b1` は不変。判定・通知条件は変更なし。修正後の独立再レビュー・commit・pushは未実施。

**105-3 C-C1b-4-A 純粋契約・容量計算 (2026-10-28 JST、メモリ内のみ)**: ユーザーの4-A限定承認により[実装記録](NATIVE_BAR_ADMISSION_UNSIGNED_CONTROLLER_DESIGN.md#4-a-pure-contract-implementation)を追加。既存v1を変えず、4つの純粋helperでLAUNCH/READY後の一度限りPREPARE束縛、GO書込開始と完了の分離、元CANCEL/EOFだけの停止後経路、独立した決着待ち/後片付け時間枠、観測不足のBLOCKEDと解放の分離、U1の既知レシピとのbyte比較、U3の全件集計/封印予算からの原因再計算、U4の実差分/前後独立証明、候補報告/terminal/close/index/限定再生と24ケース継続規則を実装。実行・承認・保存・所有・native解放・runtime資格は常にfalse。最大正規経路17frame、receipt最大4140/16384byte、PREPARE62102/65536、報告177713/262144、index3474/5290、共通予約131056/131072。13対象はreceipt超過で拒否、12対象はreceipt内でも最悪teardown時間超過を明示。新規120件を含む関連492件のメモリ/ソース試験は失敗0・skip0。各試験はmain threadで個別実行し、npm/pretest/buildは未実行。停止後候補書換え・保留の再試行・時計異常からの再進行・観測と比較双方の誤hash同一視・元診断との不一致・成立しない全件集計などを拒否する回帰試験を含む。保護対象2567ファイルの集約hash、旧436生成物、Dot PAUSEDと設定全体hash `b72799629f5b8269efc7d5eb4ac85cebc91a7fb13e8ee98996e96add6dd488b1` は作業前後不変。子プロセス/ビルド/native読取/署名/fixture/移動/削除/実データ/MCP登録/本番有効化なし。独立レビュー・commit・pushなし。次は4-Aのレビューであり、4-B以後の実装・実行は別承認。

**105-3 C-C1b-4 実行接続の詳細設計 (2026-10-28 JST、文書のみ、独立レビュー反映)**: [設計](NATIVE_BAR_ADMISSION_UNSIGNED_CONTROLLER_DESIGN.md)。最新`2fd35f8`基準で、元のfresh buildから同一supervisor寿命内だけのcapability、固定callback資格、worker起動/READY/BASELINED/readback/GO/解放/非再帰削除/報告順序を具体化。現v1を緩めず、提案v2でLAUNCH/READY・失敗通知・観測要約・停止後の元CANCELだけの経路と容量検査を分離。読み取り専用レビュー2件を反映: 実行はユーザー自身のターミナルのみ・子は別process group・signal handlerなし・残存子プロセス時の終了状態・cohort全体の時間上限、全停止でcommand pipeを1回閉じGO前停止のworkerも終了、方針は実行時flagでなくレビュー済み定数と段階別unseal commit・4-Eは承認一式が揃わなければ封印のまま、U4は同一コードで原因位置を持たないため問い合わせ前後の独立証明が必須(なければBLOCKED)、U3はreader source hashに結んだrole別合計で再導出、GO前計画にowner予約を算入、後片付け前確認のdigestから変動するancestor値を除外、C0限定は同一helper内の固定exportで鍵/署名箇所を1つに保ち4-Bで公開test vectorのメモリ内署名試験、後片付け済みFAIL/BLOCKEDは承認済み計画どおり次ケースへ継続、addon読込をfixture作成前へ移しfixtureなしの実OS probe(4-D)を追加、決着待ちと後片付けの時間枠を分離・参照付きtimerのみ、実行時module閉包/Node本体のpin・費用上限つきpin確認・signalなしの非同期ACL確認、UBSAN_OPTIONS/クラッシュレポート/`/tmp`自動削除を明記。観測値と期待値・直接観測とソース順序推論を区別し、取得不能な事実はBLOCKED。OS ad-hoc署名・C0メモリ署名・旧rootのユーザー手動退避・限定削除・子プロセス終了は別承認、旧生成物や保存記録からの採用/再開なし。12ケース×2mode/最大24新規fixture・既存byte/時間/保持/判定/通知条件は維持(後片付け時間枠120000msはharness側の追加)。提案順序は4-A純粋契約/メモリ試験→4-B未実行接続→4-C別承認build/署名確認→4-D別承認fixtureなしprobe→4-E別承認実機cohort、各段は自身の起動内でfresh buildと前段の確認を繰り返す。macOSの挙動(library validation・sanitizer終了・クラッシュレポート送信・`/tmp`掃除)は文書と推論のみで未実行。コード/試験/ビルド/署名/fixture/移動/削除/実データ操作・MCP登録/本番有効化・Dot再開なし。ユーザー承認によるローカルcommit、pushなし。次の推奨は4-Aのみ、実装承認は未取得。

**105-3 C-C1b-3 独立レビュー指摘の修正 (2026-10-28 JST、再ビルドなし)**: [記録](NATIVE_BAR_ADMISSION_UNSIGNED_EXECUTION_DESIGN.md#c-c1b-3-independent-review-and-corrections)。読み取り専用レビュー2件で`9c4c66c`を確認、高重大度の不具合なし。Windowsだけで落ちる`/scratch`前提の試験(CI)を修正し、抽出関数はPOSIX path・strict modeで実行。実行境界の試験をimport固定・spawnSync1箇所・command呼出しの完全許可リスト・fs変更の関数限定などの構造検査に変更(変異16件を検出)。parity経路を純粋関数に移して挙動で試験し、fallbackなし・他段階の隔離flag併用拒否を追加。成功経路のない模擬buildなど、失敗し得なかった試験を補強。build記録に作業ツリー差分、ACL listing(本文なし)、書込直前のACL再確認、残存出力の上限付き一覧、生byteのhash/byte数、`tsc --listFilesOnly`入力のhash、linker/SDK版、src対応の厳密なJS集合と両mode一致、NODE_*/DYLD_*拒否、close失敗でrefusalを隠さない処理を追加。設計書の記録内容・commit状況の記述を訂正。新試験15件は修正前に失敗し、変異30件をすべて検出。C-C1b-3試験25件を含む関連618件×3、linux/win32/CRLF、明示mode parity 102件×2、Node 20/26、全体3410/3412(失敗0、既存skip2)。修正後wrapperの実build・コンパイラ実行・ネイティブロード/observer実行/fixture/署名/後片付けなし、既存436生成物と記録は不変。arm64未署名の生成物はそのままでは実行できず、ad-hoc署名の可否はC-C1b-4前にユーザーが判断。pushなし。

**105-3 C-C1b-3 レビュー指摘の修正 (2026-10-28 JST、再ビルドなし)**: [記録](NATIVE_BAR_ADMISSION_UNSIGNED_EXECUTION_DESIGN.md#c-c1b-3-failure-path-corrections)。初期scratch/source失敗の記録漏れ、記録保存失敗による元buildエラーの上書き、TypeScript stdout診断の破棄をメモリ内で修正前に再現。記録を初期化して未取得provenanceはnull、安全性確認済みの新規rootだけに失敗記録を試行。build/保存・保存/closeの二重失敗は元のcauseと別エラーを保持し、保存/closeは各1回、成功表示なし。固定コンパイラの失敗だけstdout/stderr各16KiBまでUTF-8境界つきprefix・観測byte数/省略有無・既存hashを表示/記録し、成功時/他tool/ACL出力の本文は保存しない。追加7件で計12 build単体、関連込み481件+UBSan側契約照合102件成功(失敗/skipなし)。保存/コンパイラはメモリ内代替だけで実保存の失敗注入ではない。旧build記録と436生成物は変更せずhash再照合、常用build/既存src/native/Dot設定不変・PAUSED維持。判定/通知/保持条件変更、子プロセスによるbuild/ネイティブロード/fixture/署名/後片付け/実データ操作・MCP登録/本番有効化なし。commitは後に`9c4c66c`(ユーザー承認のローカルcommit)、pushなし。修正後wrapperの実buildは未実施、既存記録を修正後の実行証跡へ読み替えない。

**105-3 C-C1b-3 隔離ビルド (2026-10-28 JST)**: [記録](NATIVE_BAR_ADMISSION_UNSIGNED_EXECUTION_DESIGN.md#c-c1b-3-isolated-build)。最新`be8e174`基準、18:24:39〜18:24:52 JST。新規`build/b3cc-validation/`だけにnormal/UBSan各216 JS・addon・独立observer(計436ファイル)を生成。専用build-only入口・新規0700 scratch/cache/home・固定環境/ローカルtoolchain・既存出力拒否・no-follow/deny-only ACL確認・hash記録/readbackを追加。Apple clang 21/Node 24.18.0/arm64、既存hardeningとUBSan flags、リンカー自動コード署名も抑止。4 Mach-Oの型/CPU/署名なしをbyte検査、全436個の保存hash・modeを再読確認。常用buildに純粋C-A JSがなく旧参照の1件が失敗したため、既存固定modeを明示した試験だけ隔離JSへ向け、fallback/上書きなしで解消。関連474件+UBSan側parity suite 102件成功(失敗/skipなし)。ネイティブロード/observer実行/fixture/署名/後片付け/実データ操作・MCP登録/本番有効化なし。build記録は未署名のコンパイル記録で受入PASSや実行許可ではなく、arm64生成物の将来の実行・コード署名の扱いも別承認/検証。常用build・既存src/native・Dot設定hash不変、PAUSED/判定/通知/保持条件維持。隔離出力は保持し削除/再ビルド/上書きしない。記録時点では未commit、後に`9c4c66c`でユーザー承認のローカルcommit、pushなし。次はC-C1b-3レビュー、実コントローラー組立とC-C1b-4実機cohortは未承認。

**105-3 C-C1b-2独立レビュー・修正 (2026-10-28 JST)**: [記録](NATIVE_BAR_ADMISSION_UNSIGNED_EXECUTION_DESIGN.md#c-c1b-2-independent-review-and-corrections)。読取専用レビュアー2名が`9af3c6a`を確認し、公開の封印は保たれprepared-runを作る経路なしと確認。指摘は未到達のprivate adapter/observerソース/試験のみで全て拒否側。中=observerの拒否コード(ボリューム非対応=BLOCKEDと同一性変化=FAIL)を一律に捨てる点を、純粋な`classifyUnsignedObserverExit`で1行の`observer_<code>`を保持へ。後片付け/作成の副作用(unlink済みか・作成済みだが未証明か)を失う点を、削除の試行/結果・作成直後の所有記録・未記録root名の停止記録journal・errno名の保持へ。出所/資格の確認失敗が停止として保持されず再試行で通る点・GOの再試行を、run停止の保持・GOを確認前に消費へ。worker構成がC-Aの`object_bound`/`control_bound`より甘い点を、規則追加とコンパイル済みC-A計画関数との一致試験へ。低=observerの厳密な名前確認(ATTR_CMN_NAME)・anchor FDのfstatfsとボリュームrootでの能力取得・レシピdigestの出力と照合、応答検査のレシピ種別/経路/子一覧の照合、spawn直後の監視、主エラーの保持、protocol baselineの使用、cohort単位の1 observer/1 worker、コマンド書込期限、エラーコード保持、試験(全応答形・単独変更・C++禁止呼出し拡大・封印ガード)を修正。旧ソースは新規則試験18件で失敗。C-C1b-2 102+20件・C-C1b-1 158件・C-C1a 122件・C-C0 57件が3回とlinux/win32偽装で成功、adapter試験はNode 20/26でも成功、全unit 3,385/3,387件(失敗0、skip 2件は既存)。C++は未コンパイル、observer/worker/native読取・fixture・署名・後片付け・証跡保存なし。pushなし。

**105-3 C-C1b-2 ローカルレビュー・修正 (2026-10-28 JST)**: [記録](NATIVE_BAR_ADMISSION_UNSIGNED_EXECUTION_DESIGN.md#c-c1b-2-local-review)。未コミット12ファイルを設計/既存契約と照合。出力prefixのtyped-array species/getter呼出し、初回fstat失敗時の作成FD解放漏れ、observerの種別検証前blocking open、worker/observer pipe error未処理、最終不在モデル判定の無視、root close不確実時の再試行経路を修正。メモリ内1件とソース境界5件を追加し修正前の失敗を確認。C-C1b-2は70件、既存選択347件と計417件成功(失敗/skipなし)、8 JS構文・型検査成功。FD/pipe/非blocking/不在判定はソースガードの確認であり、実OS/ネイティブの動作確認ではない。実行封印・元run生成器なし・MCP/常用build未接続を維持。子プロセス/ネイティブbuild・読取/fixture/署名/後片付け/実データ操作は未実行、Dot PAUSEDと判定/通知/保持条件は不変。ユーザー承認によるローカルcommit対象、hook/署名/自動保守を無効化、push/本番反映なし。次は別承認のC-C1b-3隔離build、実コントローラー組立と実機cohortも別段階。

**105-3 C-C1b-2 未実行アダプター・メモリ内合成試験 (2026-10-28 JST)**: [記録](NATIVE_BAR_ADMISSION_UNSIGNED_EXECUTION_DESIGN.md#c-c1b-2-sealed-adapter-sources)。`367d5af`基準。独立read-only observerソース、限定byte受信/部分書込/readback/8KiB出力要約、固定selector/観測形式、exclusive元FDの証跡保存、元作成一覧とC-C1a所有権モデルによる非再帰後片付け、元bootstrap→baseline→GOとclose診断、require-cache局所のNAPI委譲観測、worker監督の非公開接続部を追加。ユーザー追加承認に基づきPREPAREへ厳格な登録/envelopeメタデータを渡し、固定ID/marker/profile/既存hashと照合。元入力の変更で束縛を壊す点は失敗試験からcapture済みrecipe参照へ修正。実行関数/worker入口は常に拒否、元run参照の生成器はなく、既存MCP/常用buildから未接続。実コントローラーのACL/元出力資格・worker dispatch/cohort組立は後続で別レビューが必要。新規64件・関連込み411件成功(skipなし)、8 JS構文・型検査成功。C++はソース検査のみでコンパイル/実機比較/容量資格は未確認。子プロセス起動・native build/読取・fixture作成・署名・後片付け実行・証跡ファイル保存・実データ操作・MCP登録/本番有効化・Dot/判定/通知/保持条件変更・commit/pushなし。次はC-C1b-2レビュー、ビルド/実行は引き続き別承認。

**105-3 C-C1b-1独立レビュー・修正 (2026-10-28 JST)**: [記録](NATIVE_BAR_ADMISSION_UNSIGNED_EXECUTION_DESIGN.md#c-c1b-1-independent-review-and-corrections)。読取専用レビュアー2名が`0bf7f3e`を確認(正準frame・入力copy・binding・hash連鎖・再生・容量計算は正しく、実行解禁の経路なし)。高=root作成結果を記録できないとき(allow ACL・observer時間切れ)返却名を残す手段がなく、探索禁止のため残置fixtureを特定できない点を、root intent後の停止記録で名前を保持(報告には出さない)へ修正。中=拒否された記録の後は停止記録/報告/索引も書けない点を、拒否記録は書かずに次の停止記録でその理由を名指しする記録可能な停止へ修正(読戻し不一致・未確認中の書込・報告段階の拒否は従来どおり終了)。想定外成功/コード違い/C1送信でもMODEL_CONSISTENT、実行後のNOT_RUNを許した点を、期待コード・要求数・C-C1a判定digest必須、go_intent後のNOT_RUN拒否、正常解放の誤結果は後片付け付きFAILへ修正。改変しても通る試験を、全拒否の単独変更試験・再生改ざんのコード固定で補強(旧試験が通す7種の改変を新試験は検出)。試験トリップワイヤーの`fs.promises`全面禁止・実パス未対応でNode 20/v22.0系とsymlinkの`node_modules`で読込失敗する点を修正(Node 20/24/26で成功)。低=確認前の値の公開、拒否RELEASEDのresult化、拒否trace chunkの部分追加、ACTIVE中retain=false、FINALIZE前の異常終了の取違え、1ms未満で無制限observer時間、device/所有者・後片付け前inventory未照合、supervisor/worker識別子と報告の後片付け欄なし、純粋性ガード/トリップワイヤーの穴を修正。C-C1b-1 158件・C-C1a 122件・C-C0 57件が3回とlinux/win32偽装で成功、全unit 3,263/3,265件(失敗0、skip 2件は既存)、`--preserve-symlinks`なし。試験専用helper/試験/文書のみ、native build/読取・fixture・署名・後片付け・証跡保存なし。pushなし。

**105-3 C-C1b-1 ローカルレビュー・修正 (2026-10-28 JST)**: [記録](NATIVE_BAR_ADMISSION_UNSIGNED_EXECUTION_DESIGN.md#c-c1b-1-local-review)。中=作成前receiptが返却名/観測後の登録・envelope hashを先取り要求していた点を、作成前allocation・確認済みroot作成結果・setup_sealedでの完全binding確定へ分離。過去の記録は書換えず、未到達の値はnull、初期intentは固定prefixだけを記録。低=SIGTERM/KILL以外の異常終了信号を残せない点を、上限付きの観測名として保持するよう修正(信号送信機能/権限は追加しない)。2点を修正前の失敗試験で再現、関連11件追加。新規104件・関連込み293件成功(skipなし)、3構文・型・文書/差分検査成功。52記録/既存予算・C-C1aの原因/所有権/後片付け束縛と実行拒否は維持。独立レビュー/実機受入は未実施。ユーザー承認に基づくローカルcommit対象、hook/署名/自動保守を無効化しpushなし。レビュー中の子プロセス起動・native build/読取・fixture作成・署名・後片付け実行・実データ操作・MCP登録/本番有効化・Dot/判定/通知/保持条件変更なし。

**105-3 C-C1b-1 純粋契約・容量計算・メモリ内合成試験 (2026-10-28 JST)**: [記録](NATIVE_BAR_ADMISSION_UNSIGNED_EXECUTION_DESIGN.md#c-c1b-1-implementation)。現在の`ca164ad`を基準に、固定recipeからのイベント/byte/observer作業/trace/index容量、元の時間枠だけの計算、完全bindingと元baseline/GO/解放/終了順序、停止保持、メモリ内receipt連鎖とreport/terminal/indexの非循環hash・入力文字列照合・再生を追加。現在最大9項目は52記録、13項目以上は64記録を超えるため事前拒否。observerの実アルゴリズム/容量資格は未検証と明記しnative予算へ合算しない。失敗時のprimary/close失敗をbounded summaryに残し、保存済み/実解放/削除権限/native PASSへ昇格しない。C-C1aの原因/所有権/子一覧/後片付け照合と拒否入口は不変。新規93件・関連込み282件成功(skipなし)、3構文・型検査成功。受信側callbackの混入、停止理由の欠字、不正JSONルートの非コード例外を再現・修正。初期のヘルプ確認で子プロセスを1回誤起動した点はチャット/文書に開示し、以後の試験は`--test-isolation=none`で各ファイルを直接実行。native build/読取・fixture/署名/後片付け・証跡ファイル保存・実データ操作・MCP登録/本番有効化・Dot/判定/通知/保持条件変更・commit/pushなし。次は本スライスのレビュー、C-C1b-2のadapter実装以降は別承認。

**105-3 C-C1b observer/実行/証跡の詳細設計 (2026-10-28 JST、文書のみ)**: [設計](NATIVE_BAR_ADMISSION_UNSIGNED_EXECUTION_DESIGN.md)。`1766c0a`を基準に、固定recipeだけを観測する独立read-only observer、原Supervisorだけが持つ作成一覧、元bootstrapから実測したbaselineとGOの順序、workerの限定JSON pipe protocol、元query診断/ネイティブAPI実測/ソース順序の根拠区別、非再帰削除と最終不在確認、write-ahead receipt・report/indexの非循環hash/保存/readbackを具体化。baseline未取得/元query未生成で失敗した場合は0やsettledを補わず残置停止。12ケース×2mode/最大24新規未署名fixture・既存native予算/64記録/保持条件は不変、イベント容量は4×作成項目数+16で事前拒否。子プロセスの限定終了は次回実行承認の追加選択とし、終了だけでは解放/削除を認めない。C-C1a拒否入口は維持。次はC-C1b-1の純粋契約/メモリ試験だけ、adapter追加・native build・実機cohortは別承認。コード/試験/build・native読取・fixture作成/署名/削除・実データ操作・MCP登録/本番有効化・Dot/判定/通知条件変更・commit/pushなし。

**105-3 C-C1a独立レビュー・修正 (2026-10-28 JST)**: [記録](NATIVE_BAR_ADMISSION_UNSIGNED_ACCEPTANCE_PLAN.md#c-c1a-independent-review-and-corrections)。読取専用レビュアー2名が12ケースの停止層・コード・順序・要求数・レシピbyteをC-B/C-A/B-2a/registry/nativeソースで独立に確認(実行解禁の経路なし)。`ca164ad`で修正。中=`work_envelope`/`native_refused`は汎用コードのため、祖先サイズ揺れやマーカー等の拒否でもu3-maintenance-bound/U4が一致になった点を、work-usage blockersが`maintenance_metadata`だけ・raw `admission_expected_binding`と登録差分`bindings.data.inode`だけの要求へ修正。後片付けが自己申告値だけで別ケース/停止中fixtureと組めた点を、fixture宣言と所有モデルの後片付け要約(停止なし・全削除・不在確認記録)への束縛へ修正。一致試験がモデルの導出規則を写していた点を固定表・判定理由/作成拒否ごとの単独変更試験へ修正。低=想定外成功/begin前コードの入力エラー化、空でない新規ディレクトリと子一覧なし(.DS_Storeが削除前に見えない)、作成時receipt書込結果なし、plan hashのmode/anchor/出力先漏れ、接続コードのenvelope枠未照合と`b3cc_`の秘匿、純粋性/封印/経路ガードとトリップワイヤーの穴、symlinkの`node_modules`で読込失敗を修正。各欠陥を`1766c0a`の旧入力形または旧ガードが通す改変で再現。C-C1a 122件・C-C0 57件が3回とlinux/win32偽装で成功、全unit 3,105/3,107件(失敗0、skip 2件は既存)。試験専用helper/試験/文書のみ、native build/読取・fixture・署名・後片付け実行なし。pushなし。

**105-3 C-C1aローカルレビュー・修正 (2026-10-28 JST)**: [記録](NATIVE_BAR_ADMISSION_UNSIGNED_ACCEPTANCE_PLAN.md#c-c1a-local-review)。中=開始時の資源基準を観測ごとのbefore/after同時変更で差し替えられる点を、モデル作成時の明示baseline保持・全観測照合へ修正。不在未確認から後の自己申告だけで完了へ戻れる点もhold保持へ修正。低=未接続コードのprimary整形がB-2/C-Aエラーを汎用化し、過大なコード文字列を通す点を、既知コード保持・96字制限へ修正。各再現試験は修正前に失敗。9件追加、新規C-C1a計65件・関連込み132件成功(skipなし)、7構文・型・参照/差分検査成功。実接続/署名/後片付けは実行せず、自己申告モデルの非権限性・実行拒否は維持。既存src/native/常用buildとDot設定hash不変、PAUSED維持。独立レビュー/実機受入は未実施。ユーザー承認に基づくlocal commit対象、push/本番反映なし。native build/読取・fixture作成・署名・実データ操作・MCP登録・判定/通知/保持条件変更なし。

**105-3 C-C1a非実行harness・契約・メモリ試験 (2026-10-28 JST)**: [記録](NATIVE_BAR_ADMISSION_UNSIGNED_ACCEPTANCE_PLAN.md#c-c1a-implementation)。固定12ケース×normal/UBSanの計画hash、ディスクに書かない未署名レシピ、所有/作成順/同一性/非再帰削除順・部分失敗を扱うメモリモデル、負例の到達段階とコードの照合、実行を無条件拒否する入口を追加。承認された接続コードはprivate関数で未接続・未実行。試験oracleの固定mode分岐は不正値/旧隔離との混在を拒み、署名処理は不変・未呼出し。解放/worker/receipt/所有権不明の停止は後の自己申告で解除しない。U0で未到達のcapture/markerを済みと申告できる点を再現・修正。新規56件、C-C0/既存境界を含む選択123件成功(skipなし)、7構文検査・型/差分検査成功。全て自己申告モデルでnative PASS/削除権限なし。独立observer・実作成/削除・worker監督・実機レポート保存/受入は保留。native build/読取・fixture作成/移動/削除・署名・実データ操作・MCP登録/本番有効化なし。Dot停止・判定/通知/保持条件は維持、commit/pushなし。

**105-3 C-C1実行範囲・未署名fixture/後片付けの具体化 (2026-10-28 JST、設計のみ)**: [計画](NATIVE_BAR_ADMISSION_UNSIGNED_ACCEPTANCE_PLAN.md)。最新`35d29b9`を基準にU0 2・U1 1・U2 3・U3 5・U4 1の12ケースをnormal/UBSan別に定義。`/private/tmp`だけ、逐次・同時1fixture/1worker・合計最大24の新規架空未署名fixture、正確な作成物一覧と独立観測、固定予算/祖先サイズ余裕、元操作の終了とFD/root/workspace解放確認を具体化。U4はdiskを変えず入力のroot inode期待値だけを変えてnative_refused、未署名で到達不能なfull_binding/record_bindingは使わない。後片付けは承認時選択の受領記録限定・直前の親/項目同一性照合つき非再帰Node削除を推奨し、同一UIDのパス差し替え競合は閉じないと明記。解放/所有権/記録不明なら残置して停止し、既存fixtureの探索/採用/削除や再帰force、製品の90日保持/隔離処理を流用しない。次段階はC-C1a(非実行harness/契約とメモリ試験)、C-C1bのnative実行/作成/後片付け・C0の公開テスト鍵によるメモリ署名は別承認。今回は文書のみ、試験/build/native読取・fixture作成/移動/削除・署名保存・実データ操作・MCP登録/本番有効化・Dot/判定/通知/保持条件変更・commit/pushなし。

**105-3 C-C0期待値の修正 (2026-10-28 JST)**: [記録](NATIVE_BAR_ADMISSION_JOINT_ACCEPTANCE_DESIGN.md#c-c0-expectation-corrections)。`a061bc7`のレビューで、受入表の期待コードを実装が実際に出すコードに合わせた。U4(C-C1)から到達不能な`binding: full_binding`を削除(C-Bは`full_binding`を出すC-A関数を使わず、未署名witnessでは`record_binding`の前に`record_refused`で止まる。native側のbinding不一致は`native_refused`)、F5のclose故障はC-Bの失敗コード`native_release_error`(未確定なら`release_unconfirmed`)とし状態とは分けて観測、G0の仮ラベル3つを本契約の実際の拒否コード(plan層5種・ledger層3種)へ置換し、実際の拒否から導いて照合する試験を追加、U0に`oracle_rejected`・F1に`oracle_changed`を追加。新規3件は旧表で失敗し修正後に成功、C-C0 57件(linux/win32偽装でも成功)、全unit 2,983/2,985件(失敗0、skip 2件は既存)。試験専用の契約・試験・文書のみで、runtime/native/build出力・native段階・fixture・署名は扱わない。pushなし。

**105-3 C-C0ローカルレビュー (2026-10-28 JST)**: [記録](NATIVE_BAR_ADMISSION_JOINT_ACCEPTANCE_DESIGN.md#c-c0-local-review)。5ファイルを確認し、新たな要修正事項なし。自己申告メモリ結果の権限非保有、計画/観測hash束縛、失敗履歴/上限、後続stage拒否、loader tripwireとruntime非接続を照合。54件再成功(skipなし)、3ファイルの構文検査・型/差分検査成功。既存src/native/常用buildとDot設定hashは不変、PAUSED維持。実機/他OS CI/独立レビューは未実施。ユーザー承認に基づくローカルcommit対象とし、push/本番反映なし。native読取・fixture作成/移動/削除・署名保存・実データ操作・MCP登録・判定/通知/保持条件変更なし。

**105-3 C-C0実装・メモリ内合成試験 (2026-10-28 JST)**: [記録](NATIVE_BAR_ADMISSION_JOINT_ACCEPTANCE_DESIGN.md#c-c0-implementation)。試験専用のmanifest記述・SHA-256束縛・固定出力区分/所有権/後片付け要件と、追記型メモリ結果台帳を追加。計画は許可証ではなく、後続C-C1/2/3は常に別承認、実行口なし。任意path/backend/clock/grant/許可token・未知項目・getter等を拒否。64ケース/128試行まで、層/コード不一致や境界assertion失敗はFAILとして保持し再試行PASSで消さない。将来のnativeケース・milestoneはNOT_RUN、時刻/所有権/資源/成果物は未検証、全qualificationはfalse。ソース境界検査とmain-thread loader tripwireを含む54件成功、構文/型検査成功。継承された層名で例外になる点を再現・修正。独立レビュー・実機受入は未実施。native読取/build・fixture作成/移動/削除・署名/署名ファイル保存・実データ操作・MCP登録/本番有効化なし。常用build・既存src/native・Dot設定は不変、PAUSED維持。判定/通知/保持条件変更・commit/pushなし。

**105-3 C-C実機比較・受入試験の詳細設計 (2026-10-28 JST、実装/実行は未承認)**: [設計](NATIVE_BAR_ADMISSION_JOINT_ACCEPTANCE_DESIGN.md)。`05e6fce`の独立レビュー修正を基準に、C-C0(実行しないmanifest/承認境界/所有権/結果契約とメモリ試験)→C-C1(別承認の新規未署名fixture・native拒否・後片付け)→C-C2(さらに別承認の公開テスト鍵による署名付き単一enrollment保存/実読取)→C-C3(別承認の故障/競合)に分離。未署名の拒否をV0/C1/V1成功に読み替えず、既存ACL予算で収まらない完全publicationは計画拒否として残す。固定binding/envelope、独立観測、同じsnapshotでの順序・FD/root/終了確認、所有fixtureだけのFD相当の安全な後片付け・解放不明時の削除停止、normal/UBSanとJS故障/実OS未検証の区別を定義。markerの0/読取不可などC-B修正も受入項目へ反映。レビュー反映: Nodeにはfd基準の`unlinkat`が無いため後片付けの手段を明記(推奨=受領記録の項目だけを深い順に、直前のlstat同一性照合つき非再帰で削除。代替=試験専用Cのfd基準削除。C-C1承認時に選択し、未承認ならfixtureを残して報告。既存B-2bの`rmSync`再帰・強制は採らない)、共有の一時ディレクトリでは祖先サイズの変動でC0後に`work_envelope`となり得るため余裕を明示しBLOCKED(環境)として扱う、C-C0のメモリ試験はCI全OSで動くためdarwin/addon非前提とtripwireを必須化、U3は拒否される層とコードを事前宣言、既存の残留fixture(`/private/tmp`に2、ユーザー一時に3)は読まず消さない。今回は文書のみでコード/試験/build・native読取・fixture作成・署名ファイル保存・実データ操作・MCP登録/本番有効化・Dot再開・判定/通知/保持条件変更・pushなし。最初の実装単位はC-C0だけとする提案。

**105-3 C-B独立レビュー・修正 (2026-10-28 JST)**: [記録](NATIVE_BAR_ADMISSION_NATIVE_JOINT_DESIGN.md#c-b-independent-review-and-corrections)。2名が`0205134`を読み取り専用で独立レビュー(native addonを含まない`git archive`複製のみ、native実行なし)。早すぎる解放・期限切れ後の成功・probe/joint許可の流用・tombstoneのすり抜けはなし。修正: 高=native実装は2つのmarkerを`raw_byte_limit:"0"`・読取不可で返すのにreaderが4096を期待し、実inventoryが必ずC0後に`native_entry`で拒否される点。中=native/oracleの拒否が`invalid_input`に潰れる点を種類別のコードに分離、darwin以外ではローダー前に拒否されworker試験が失敗する点(CIのubuntu/windowsで赤になる)、本体スレッド試験にaddon読込防止がない点。低=共有上限での`claim.acquire`の生コード、期限タイマーの早期発火(切り上げ+1ms)、`authority_reference`と同じrecord IDの受入れ、公開系拒否コードの分離、1バイトごとのキー列挙(C-A取込も、B-1と同方式に)。細目も修正。修正前に修正用の試験が失敗することを確認。本体試験の後退注入では元の試験ファイルが本体スレッドでnative requireを2回試み、新しいファイルはtripwireが止めて失敗を報告。B3関連656件・全unit 2,926/2,928件(失敗0、skip 2件は既存)。49c68b6以降に変更された23試験ファイルをlinux/win32偽装で実行し、win32の1件は`TEMP`未設定による偽装起因と確認。既存の上限・計画式・native実装は不変。実データ操作・fixture作成・署名保存・MCP登録・Dot変更・pushなし。

**105-3 C-Bローカルレビュー対応 (2026-10-27 JST)**: [記録](NATIVE_BAR_ADMISSION_NATIVE_JOINT_DESIGN.md#c-b-local-review-and-corrections)。中2件を再現・修正: 重複runの拒否側が元continuationの実行中フラグを解除する点を呼出し単位の所有権で防ぎ、観測済みrecord IDを後続のprobe/joint登録IDへ使い回せる点を保持済みtombstoneで拒否する。元ソースの開始前ガードだけを隔離したメモリ試験と、未署名の実メモリ搬送による登録試験で修正前の失敗を確認。偽のnative成功経路は作らない。C-B 24件、関連19系列645件(失敗/skipなし)、3隔離出力のコンパイル・型/差分検査成功。常用build・native実体・Dot設定hash不変、PAUSEDを確認。ユーザー承認のローカルコミット対象とし、独立レビュー/実機受入ではない。C-C/B3-D・B-2c未検証事項と既存ACL予算の実用範囲は保留。native読取・fixture作成・署名ファイル保存・実データ操作・MCP登録/本番有効化・判定/通知/保持条件変更・pushなし。

**C-B検証結果**: 既存621件＋C-B機能/拒否/搬送19件＋境界4件の合同644件(失敗/skipなし)、隔離コンパイル・型検査・追跡/新規ファイルの空白検査が成功。常用build・native実体・Dot設定hash不変、PAUSEDを確認。成功native経路の実行証明ではなく、レビュー・コミットは未実施。

**105-3 B3-C / C-B 専用joint controllerと接続コード (2026-10-27 JST、実装・メモリ内拒否/搬送試験)**: [記録](NATIVE_BAR_ADMISSION_NATIVE_JOINT_DESIGN.md#c-b-implemented-boundary)。`41a11b8`の修正を保持し、専用の元joint登録、固定binding/envelope、共有予算/ID tombstone、元期限、非公開B-2/B-1/C0→取得→V0→C1→同じsnapshotのV1→transcript→解放/公開を接続。実行可能な接続コードの追加だけを追加承認し、native実行は禁止のまま。owner世代は枠解放後も照合し、native開始失敗も元queryで解放を再試行できる。登録種別/コピー/置換/入力/予算の拒否、ID会計、owner喪失、取消し/終了確認、ローダー拒否と時計/RNG故障をメモリ内で検証し、成功native backendは捏造しない。保守の所在/削除解釈はE-Dへ保留、ACL予算は不変で完全publicationは取得前に拒否。診断の全資格とview/authority/history/実行等はfalse。native成功/実ハンドルの後半処理は未検証、C-C/B3-D・独立レビューは残る。native読取・fixture作成・署名ファイル保存・実データ操作・MCP登録/本番有効化・Dot再開・判定/通知/保持条件変更・コミット/pushなし。

**105-3 C-A独立レビュー・修正 (2026-10-27 JST)**: [記録](NATIVE_BAR_ADMISSION_NATIVE_JOINT_DESIGN.md#c-a-independent-review-and-corrections)。2名が`bc4a5f2`を読み取り専用で独立レビュー(会計とnativeの静的照合、契約・試験・境界)。過少計上・誤った成功・生の例外なし。低優先度を修正: native応答上限から外側の解釈レポートを除外、収まらない計画は`native_limits: null`、使用量カウンタは上限超でもblockerで報告、結果スキーマの矛盾(解放済みと解放未確認の同時、inventory前のindex、witness無しのbytes_bound)を拒否、joint境界試験を強化(動的import・createRequireの利用側、WeakSet・event/performance時計・Math・constructor、default export)。網羅試験も追加。修正前は修正用8件が失敗、境界の改変9種は旧試験が見逃し新試験が検出。C-A 99件・B3関連621件・全unit 2,891/2,893件(失敗0、skip 2件は既存)が成功。中程度の実用性指摘(ACL見積もりが重く、祖先3でwitness 3件か組1つ、祖先7で2件か組1つまで、公開1件は収まらない)は安全側のため変更せず実際の範囲を文書化し、C-B設計で判断する(第一候補はnativeが強制するACLテキスト上限、native変更のため別承認)。変更は本モジュール・試験・文書のみで、既存上限・native・常用buildは不変。native読取・fixture作成・署名保存・実データ操作・MCP登録・Dot変更・pushなし。

**105-3 C-Aレビュー・コミット前検証 (2026-10-27 JST)**: [記録](NATIVE_BAR_ADMISSION_NATIVE_JOINT_DESIGN.md#c-a-review-and-commit-verification)。純粋契約の範囲をローカルレビューし、修正が必要な問題なし。完全binding/入力分離・必須枠/ACL最大量・既存nativeソースとの静的照合・V1会計・物理/論理hash分離・全prefix・資格false・依存境界を確認し、実装/試験の追加修正なし。最新ソースから両隔離出力を再コンパイルし、16系列の合同534件(失敗/skipなし)、型/差分検査成功。常用build・native実体・Dot設定hash不変、PAUSEDを確認。ユーザー承認に従いC-Aと関連設計/バックログをローカルコミット対象とする。独立レビューや実機受入ではなく、C-B/C-CとB-2c未検証事項は継続保留。native読取・fixture作成・署名ファイル保存・実データ操作・MCP登録/本番有効化・Dot再開・判定/通知/保持条件変更・pushなし。

**105-3 B3-C / C-A 純粋なjoint契約・最悪時会計 (2026-10-27 JST、実装・メモリ内合成検証)**: [実装境界](NATIVE_BAR_ADMISSION_NATIVE_JOINT_DESIGN.md#c-a-implemented-boundary)。完全なfixture登録とdigest照合、必須work envelope、全witnessの数値順選択、元index/物理バイトhashとproducer mirrorの照合、各roleのバイト上限、申告counterの上限照合、全資格falseの結果契約を追加。各slotの既存role最大値・ACL最大文字列・必須decode/解釈枠を保守的に計上し、過小申告で必須作業を削らず拒否する。native枠はglobal上限だけでなく計画量にも制限し、V1を二重控除しない。モデルの適合・hash一致は実機取得/署名/順序/容量の証明ではなく、既存の数値上限は変更しない。新規77件と既存457件の合同534件(失敗/skipなし)、隔離コンパイル・型/差分検査成功。既存runtime・常用build・native実体・Dot設定hash不変、PAUSEDを確認。C-B接続・C-C実機試験と独立レビュー/コミットは未実施。native読取・fixture作成・署名ファイル保存・実データ操作・MCP登録/本番有効化・Dot再開・判定/通知/保持条件変更・コミット/pushなし。

**105-3 B3-C ネイティブjoint読取の詳細設計 (2026-10-27 JST、実装承認待ち)**: [設計](NATIVE_BAR_ADMISSION_NATIVE_JOINT_DESIGN.md)。`cf75726`を基準に、完了済みprobeの流用を禁止した専用joint登録、完全なfixture bindingと非公開の元ticket、取得前の不明な量を扱う固定work envelope、コンテキスト予約→C0→全取得/物理バイト照合→V0→C1→同じsnapshotのV1→完全transcript→解放→公開の順序を具体化。native SHA-256・B-1 encoded hash・logical tipを分離し、producer mirror/receiptの照合、状態喪失、取消しと解放不明時の枠保持も定義。既存予算上限/V1枠/90日超条件は不変、B-2c未検証事項により`view_verified`はfalse維持。C-A(純粋契約・選択・最悪時会計)→C-B(専用controller接続)→C-C(別承認の架空native試験)を提案。新しい数値既定値や署名付きdisk fixtureの承認は作らない。今回は文書のみで、コード/試験・native読取・fixture作成・実データ操作・MCP登録/本番有効化・Dot再開・判定/通知/保持条件変更・コミット/pushなし。

**105-3 B3-Bc独立レビュー・モード修正 (2026-10-27 JST)**: [記録](NATIVE_BAR_ADMISSION_CHECKPOINT_PROBE_DESIGN.md#b3-bc-independent-review-and-mode-correction)。2名が`a135a4b`を読み取り専用で独立レビューし、実行経路に新しい指摘なし、試験helperに未修正の低1件。`defer_pull`で初期化後に`setMode("normal")`が成功しても受取待機が始まらず、署名0件・期限切れになることをメモリ内で再現。初期専用モードへの出入りを`setMode`で拒否し、既存`completePending()`だけで明示再開するよう修正。回帰2件を追加し、修正前の失敗と修正後の成功を確認。完了試験49件・隔離合同457件、型検査・差分検査が成功。既知の読込先問題は`098b412`で修正済み。今回の通常ビルド読込は必要モジュール未反映で停止したため成功に数えず、常用ビルドは変更しない。`src/`・境界制約・予算・Dot設定・判定/通知/保持条件は不変。実データ操作・native読取・fixture作成・署名/鍵の永続化・MCP登録/本番有効化・pushなし。B3-C/Dと後続の履歴/実行連携は残る。

**105-3 B3-Bcの試験の読込先修正 (2026-10-27 JST)**: [記録](NATIVE_BAR_ADMISSION_CHECKPOINT_PROBE_DESIGN.md#b3-bc-review-correction)。`a135a4b`のコミット側確認で、完了処理のテストが隔離ビルド`build/b3bc-validation/`を常に読み込んでいたため、通常の`build:package`後の標準単体テスト(およびCI)が`ERR_MODULE_NOT_FOUND`で失敗することを確認した(3回とも失敗)。他のテストと同じく環境変数`NATIVE_BAR_B3BC_ISOLATED_TEST=1`のときだけ隔離ビルドを使うようにした。完了処理のテストは通常ビルドで3回とも47件、隔離モードで47件成功、標準の全単体2,790成功・既存skip2。テストの読込先のみの変更で、push/配布は行わない。

**105-3 B3-Bc C0/C1照会完了 (2026-10-26 JST、実装・メモリ内合成検証)**: [実装境界](NATIVE_BAR_ADMISSION_CHECKPOINT_PROBE_DESIGN.md#b3-bc-implemented-boundary)。元のC0/C1ハンドル、2照会のB-1検証とsequence/tip一致、所有世代・元期限の再検証、処理終了・タイマー解除・枠解放後の最終時刻までを接続。成功はcheckpoint照会4資格だけで、native/view・完全なtranscript・authority/history・実行等はfalse、診断も常に集約資格false。C1固定故障(保留・tip変更・署名破損・旧応答)と所有者の受取待機を追加。完了の重複操作が終了済み診断を書き換える点、前回レビューで保留した未配達要求の取消しを再現・修正。新規47件(固定時計/RNGの隔離worker14件)、既存分との合同455件成功(失敗/skipなし)。5予算のexact/one-less、同時取消し、実時計でのイベントループ停止、公開直前の期限/巻き戻しを確認。既存上限・必須枠・署名形式とE-A/B-1/B-2a/B3-Aの純粋コードは不変。独立レビューとB3-C/Dは残る。実データ操作・native読取・fixture作成・鍵/署名の永続化・MCP登録/本番有効化・Dot再開・判定/通知/保持条件変更・コミット/pushなし。

**105-3 B3-Bbの境界テスト修正 (2026-10-26 JST)**: [記録](NATIVE_BAR_ADMISSION_CHECKPOINT_PROBE_DESIGN.md#b3-bb-review-correction)。`6c9b332`のコミット側確認で、B3-Baの境界テストが名前まで照合するのは`node:*`のimportだけで、probeが登録台帳から所有者側の受け口(`claimFixedMemoryCheckpointOracleOwner`)を取り込んでも通ることを確認した(受け口を取り込むよう書き換えたprobeで旧テストは8件すべて成功)。B3-Bの3モジュールの全importを名前まで完全一致で照合し、probeが台帳から取れるのは`claimSyntheticCheckpointProbe`だけにした。書き換え検出の自己テストを追加し、`src`と他のテスト/補助ファイルが受け口を使わないことも確認する。書き換えたprobeは新しい境界テストで3件失敗する。待ち行列にあるまま取り消された要求をその場で片付ける件は、現在の補助プログラムでは到達しないため、B3-Bcの統合で再現テストとともに扱う。境界テスト8件、E/B単体473件、全単体2,743成功・既存skip2。テストのみの変更で、push/配布は行わない。

**105-3 B3-Bb 固定メモリoracle (2026-10-26 JST、実装・メモリ内合成検証)**: [実装境界](NATIVE_BAR_ADMISSION_CHECKPOINT_PROBE_DESIGN.md#b3-bb-implemented-boundary)。承認済みの公開RFC 8032テストベクトルだけからメモリ内KeyObjectを導出し、架空checkpointだけに署名する固定helperを追加。runtimeは署名helperを読み込まず、元のowner grantに結びつく内部mailboxで一度だけ応答する。任意の鍵/本文/時計/path/signerは不可。独立した架空sequence/tip・owner世代、状態進行時の実行中照会の停止、状態喪失の終端化、取消し/期限後の署名前停止と元ownerの終了確認、上限4KiBの旧応答再送と拒否、固定64KiBの共有会計を実装。B-1の有効署名検証は通るが、probeは`probe_completion_unavailable`で止まり、C0/C1成功資格はすべてfalseのまま。新規28機能試験・4境界試験、既存分との合同408件成功(失敗/skipなし)。B3-Bcの成功経路と独立レビューは未実施。実データ操作・filesystem fixture・鍵/署名の永続化・新規鍵生成・native読取・MCP登録/本番有効化・Dot再開・判定/通知/保持条件変更・コミット/pushなし。

**105-3 B3-Baのタイマー修正 (2026-10-26 JST)**: [記録](NATIVE_BAR_ADMISSION_CHECKPOINT_PROBE_DESIGN.md#b3-ba-review-correction)。`83c1b3c`のコミット側確認で、問い合わせごとの期限タイマーが参照されたままで、取消しも解放もされない試験が期限までプロセスを生かし続けることを実測した(期限4秒で4.09秒、最大600秒)。タイマーを`unref()`にし、同じ確認で0.15秒で終了する。期限の判定は毎回実際の時計で行うため安全性は変わらない。開始時に参照タイマーが増えないことと期限が引き続き効くことを確かめるテストを追加し、修正前に失敗。`describe`は時計を1回読み直すため既に過ぎた期限を記録し得る(検証済みの事実は加えない)と明記した。B3-Baの3ファイルは3回とも65件成功、E/B単体441件、全単体2,711成功・既存skip2(検証中のhash不変)。署名・native・fixture・実行経路は変更なし。push/配布は行わない。

**105-3 B3-Ba 登録・要求・時刻／取消し・予算基盤 (2026-10-26 JST、実装・未署名合成検証)**: [実装境界](NATIVE_BAR_ADMISSION_CHECKPOINT_PROBE_DESIGN.md#b3-ba-implemented-boundary)。2方向の一度限りgrant、完全binding/公開鍵照合、共有上限付き台帳と再利用拒否、ホストUUID/壁時計/単調時計・元期限、固定未署名ハーネス、応答消費・取消し・終了不明時の枠保持を実装。任意のcallback/応答/時計/署名鍵は受け付けず、requestStartは拒否系のみ、C0/C1成功とrequestEnd/finishの正経路はB3-Bb/Bcへ保留。全検証資格はfalse。ID予約の二重計上と解放残額、競合登録への低い上限の適用、拒否応答時の時計照合、時計API例外のコード化を失敗試験から修正。新規64件、既存純粋契約/境界との合同375件成功(失敗/skipなし)、型検査・差分検査成功。時計/RNG故障は隔離worker内だけ、OSの変更なし。署名・秘密鍵・fixture作成・native読取・実データ操作・MCP登録/本番有効化・Dot再開・判定/通知/保持条件変更・コミット/pushなし。独立レビューと署名用の別承認は残る。

**105-3 B3-B checkpoint照会・固定メモリoracleの詳細設計 (2026-10-26 JST、実装未承認)**: [設計書](NATIVE_BAR_ADMISSION_CHECKPOINT_PROBE_DESIGN.md)。`3b202f5`を基準に、対になる一度限りの登録grant、固定照会先と完全binding、ホスト生成challenge・実観測時刻・元の期限、取消し競合・応答の一度限り消費・終了確認までの再利用停止を具体化。最初はcheckpoint照会だけのprobeとし、結果/ハンドルをB3-Cのnative読取/V0/V1証跡へ昇格させない。公開テストベクトルからのメモリ内署名はB3-Bbで別承認とし、まずB3-Baの登録/要求/予算/時刻・取消し基盤と未署名の拒否系試験を提案する。既存上限・V1 native allowance・純粋モジュールの時計禁止・全体view/history/authority不成立を維持。今回は文書のみ。コード/試験・鍵/署名/oracle/fixture作成・native読取・実データ操作・MCP登録/本番有効化・Dot再開・判定/通知/保持条件変更・コミット/pushは行わない。

**105-3 B3-A独立レビュー対応 (2026-10-26 JST)**: [記録](NATIVE_BAR_ADMISSION_JOINT_READ_DESIGN.md#b3-a-independent-review-corrections)。`96756f9`を別担当が読み取り専用でレビューし、修正必須なし・中1・低8を修正した。
- 中: `finish`から`release`までの間の不正な操作(重複・古い応答、別モデルのハンドル、巻き戻し、`issue`等)が拒否されるだけで記録されず、`model_order_consistent: true`で終わっていた。解放中の片付け以外の操作を`b3a_release_only`として記録する。
- 低:
  - B-2aから引き継いだ一覧取得の1エントリあたりの見積もりを3,072→4,608バイトにした。空ディレクトリ400個でnative 6,893,876に対し見積もり5,519,796と不足していた。deny-onlyのACL文字列は申告。nativeの突き合わせテストにディレクトリ多数のfixtureを追加。
  - 応答量はnativeが読み込みごとに確保する役割上限×4(内容読込に任意の`cap_bytes`、既定1MiB)で見積もる。
  - B3-Aの境界テストで文字列の動的importを名前で記録。
  - 4つの純粋モジュールの境界テストで`Intl`・`Event`・`EventTarget`・`AbortSignal`・`setImmediate`を禁止した(時刻の抜け道)。
  - B-1の検証・E-A再生、nativeの報告3回分とデコード済みコピーの保持に、申告0でも下回らない最低値を設けた。
  - 古いテスト件数を修正前の値と明記。
  - 上限の引き上げ等は`b3a_`のエラーコードにし、閉じた後の`cancel`は`b3a_model_closed`にした。
- その他:
  - 片付けで`release_unconfirmed`を維持し、巻き戻った観測で比較点を下げないようにした。
  - Proxyは信頼された呼び出し側の範囲外と明記。
  - 結果オブジェクトをハンドルの代わりに受け取らないことをB3-B以降の条件として明記。

新規・修正したテストは修正前に失敗(nativeのディレクトリ多数の突き合わせを含む)。E-A/B-1/B-2/B3-Aの単体376件、B-2専用は通常/UBSanとも376件成功(UBSan runtime error 0)、全単体2,646成功・既存skip2(検証中のhash不変)。native C++は変更なし。B-2c(`a9188fb`)は別途375件を通常/UBSanで確認済み。架空fixtureは残さず、既存のものには触れていない。実データ操作・push/配布は行わない。

**105-3 B3-Aの予算修正 (2026-10-26 JST)**: [記録](NATIVE_BAR_ADMISSION_JOINT_READ_DESIGN.md#b3-a-review-corrections)。`bfa9cd0`のコミット側確認で、B-2へ渡す`native_allowance`がV1でnativeが実際に行う再確認分まで上限から差し引いていたことを確認した。ちょうど収まる計画(16KiB×40件)で、allowanceは14,687,348バイト(B-2の4回分のみ)、計画自身が数えるnative作業は18,780,670バイトで、実行時に`admission_read_limit`になっていた。差し引くのはnative以外の外部作業(通信枠・作業領域・B-1検証・プロバイダー作業・保持コピー・台帳)だけにし、`used`は変えていない。checkpointと接頭辞の記録番号はB-1と同じく1以上にした。追加2件と修正した式のテストは修正前に失敗。E-A/B-1/B-2/B3-Aの単体は372件、全単体は2,642成功・既存skip2。nativeコード・実行経路・MCP接続は変更せず、未コミットのB-2cの変更は含めない。実データ操作・push/配布は行わない。

**105-3 B3-A 純粋な要求・順序・予算契約 (2026-10-26 JST、実装・メモリ内合成検証)**: [実装境界](NATIVE_BAR_ADMISSION_JOINT_READ_DESIGN.md#b3-a-implemented-boundary)。固定registration全体のdigest、モデル専用query/request handle、C0→読取ラベル/V0→C1→V1→解放の状態管理を追加。応答を解析前に一度だけ消費し、不正/取消し/期限/逆行/解放不明では解放だけ許可。保持上限内の使用済みIDを追い出さず、モデルの時刻同値を許して実順序の資格とは分離。棚卸し6回・内容5回・checkpoint2回・copy/transcript/台帳費用を固定計上し、既存上限を下げる指定だけ許可。早すぎる解放要求後に通常処理へ戻れる問題をREDで再現して停止へ修正。新規79件、純粋契約/境界との合同305件が成功(失敗/skipなし)、型検査・差分検査成功。全実検証/権限フラグはfalseのまま。B-2c差分とOS/kernel未検証を保持。実時計/RNG、native読取、oracle問い合わせ、署名/鍵生成、fixture作成、実データ操作、MCP登録/本番有効化、Dot再開、判定/通知/保持条件変更、コミット/pushは行わない。B3-B/C/Dと独立レビューは残る。

**105-3 B-3 前後checkpointとjoint readの詳細設計 (2026-10-26 JST、実装提案)**: [設計書](NATIVE_BAR_ADMISSION_JOINT_READ_DESIGN.md)。B-1/B-2を結ぶ、固定fixture/oracle登録、単発challenge、C0→同一native contextの読取/V0→C1→V1→解放確認の順序、native全体hashとB-1 encoded hash・mirrorの一致、状態欠落/変化/取消し/解放不明時の停止を整理。B-2の4回inventory・最終rehash1回の予算を流用せず、B-3の6回inventory・各内容5回・両checkpoint・保持transcript等を有限scheduleで計上する。最初はB3-Aの純粋な要求/順序/予算契約とモデル専用要求台帳・メモリ内合成試験を提案し、実時計/RNG、native/oracle呼出し、署名保存、鍵/サービス作成は含めない。B-2c未コミット差分を保持し、OS/kernel未検証も解消扱いにしない。今回の変更は文書のみで、B-3実装・試験・fixture作成・実データ操作・MCP登録/本番有効化・Dot再開・判定/通知/保持条件変更・コミット/pushは行わない。

**105-3 B-2c 制約内の受入試験 (2026-10-26 JST)**: [実施範囲と未検証項目](NATIVE_BAR_ADMISSION_FIXTURE_READ_DESIGN.md#b-2c-constrained-acceptance-tests)。`cbce6d3`から追加25件を実施。共有native FDの48枠余裕の不足、処理前/途中の実時間期限切れ、addon欠落/旧版/異なるmode、ロード/初期化遅延、各操作前後のadapter時計逆行、close失敗時の再解放と全registryの失効を確認した。closeが失敗した後も同じsnapshotでverifyできた問題を修正前に再現し、解放要求後は作業を拒否・成功までclaimを保持して解放だけ再試行するよう修正。通常/UBSan各375件成功、失敗/skipなし、型検査・Clang静的解析・diff検査成功。時計/loader/close故障はテストプロセス内の注入であり、nativeの時計逆行・実マウント/別device・OSのFD枯渇・kernel close/EINTR失敗は未検証なのでB-2c全体の受入完了とはしない。新規の架空・未署名fixtureのみ使用。常用JS/native buildとDot PAUSED・設定hashは不変。実データ操作・署名/鍵保存・MCP登録/本番有効化・判定/通知/保持条件変更・コミット/push/配布なし。

**105-3 B-2b独立レビュー対応 (2026-10-26 JST)**: [記録](NATIVE_BAR_ADMISSION_FIXTURE_READ_DESIGN.md#b-2b-independent-review-corrections)。`9233b85`のnative読取を別担当が読み取り専用でレビューし、修正必須なし・中1・低7・参考1を修正した。名前の列挙をやめた後も、大文字小文字だけの改名・入替え・時刻を戻した書換え・inode差替え・ACL/flags変更はctimeかinodeの変化で検出できることも実測で確認された。
- 中: native側の旧版名の正規表現が`.`を使っており、改行を含む非公開名(`producer/<id>/2.json\n`など)を普通の付随ファイルとして通し、最終確認が成功していた。`[\s\S]`に変え、制御文字を含むパスはB-2a/nativeとも場所を問わず不適格にした。
- 低:
  - B-2aの読取量の最低値に、一覧取得ごとの固定分(連鎖1要素12KiB×開始+4回)を加えた。読み込みなしで162,228<233,956だった差を解消し、nativeの実測と突き合わせるテストを追加。
  - 一時ディレクトリ/fixtureの各要素を`fgetattrlist(ATTR_CMN_NAME)`で実際の表記と照合し、列挙なしで大文字小文字を厳密にした。
  - ユーザー用一時ディレクトリは、ディレクトリを作成し得るOS問い合わせや、symlinkをたどる正規化を使わず、`/private/var/folders/<x>/<y>/T`の形・no-followの順次open・本人所有0700で確認する。
  - `joint_generation`から祖先の変動項目を除いた。
  - 非通常ファイルが証跡名を持つ場合も不適格にした。
  - 正規表現をコンパイル済みのまま再利用し、深さ16・504件の一覧が13.1秒→1.23秒、最終確認が13.5秒→1.25秒になった。
  - テスト: mmapでmtime/ctimeを変えずに内容を変える専用helperで最終rehashの経路を検証。tag行列を正しい引数数でメッセージまで確認。両root合算の予算テスト。書込み系の禁止一覧拡張。README件数更新。
- 参考: 0755やallow ACLのディレクトリは一覧取得自体を中断する(安全側)と明記した。

制御文字・表記照合・世代hash・非通常ファイル・B-2aの制御文字・読み込みなしの最低値の各テストは修正前に失敗(rehash/tag行列/合算予算は検証の追加)。B-2専用は通常/UBSanとも350件成功(UBSan runtime error 0)、一般nativeは既存880件成功(skip59はB-2b専用の非隔離時)、全単体2,561成功・既存skip2(検証中のhash不変)。架空fixtureは新たに残さず、以前からのもの(`/private/tmp`に2件、ユーザー一時ディレクトリに3件)には触れていない。実データ操作・署名/鍵保存・MCP登録・本番有効化・判定/通知/保持条件変更・push/配布は行わない。

**105-3 B-2a独立レビューとB-2b読取予算の修正 (2026-10-26 JST)**: [記録](NATIVE_BAR_ADMISSION_FIXTURE_READ_DESIGN.md#b-2a-independent-review-and-b-2b-read-budget-corrections)。B-2a(`9ecd7a5`)の別担当レビュー(修正必須なし・中3・低4・参考3)と、B-2b(`ec717b6`)のコミット側確認2件を、修正前のビルドで再現したうえで修正した。
- B-2b読取: 名前の厳密確認のたびに親ディレクトリ全体(共有の一時ディレクトリ・証跡root)を列挙し、1名前を`sizeof(dirent)`=1,048バイトで数えていた。58バイトの記録1件あたり約2.1〜2.4MBを使い、120件で`admission_read_limit`になっていた。実際の記録長で数え、厳密名の列挙はcontrolの初回だけにし、以降は名前と実体の束縛と親・root・snapshotの完全なmetadata比較に任せる。修正後は記録1件あたり約104KBで、120件は13.1MB、480件は51.7MB(上限の約20%)で読取と最終確認を終える。512件を超える全体inventoryは、既存のエントリ上限で従来どおり拒否する。
- 共有の一時ディレクトリ: OSの祖先を512件上限・名前衝突判定つきで列挙していたため、ユーザー用一時ディレクトリ(この端末で34,336件)は開けなかった。共有祖先は列挙せず、固定した実体・アクセス束縛とno-followの名前照合だけにする。
- B-2a/native分類:
  - 名前検査は512件の一覧を受け付ける(上限は件数×1KiB)。
  - 親フォルダの大文字小文字違いも衝突として扱う。
  - 予算の入力上限は256KiBとし、単独で検証を通る登録は必ず収まる。
  - 読取量の最低値はnativeの必須作業(内容読取3回+最終rehash、各回の確認分、inventory4回、controlの再読取)から導出する。
  - `retention.json`・v5の`.stage`・R-Dの`.publication-…`を未知の非公開名として止める。
  - 古いテスト件数は修正前の値と明記した。
- 境界テスト(E-A/B-1/B-2a/reader): default/namespace importを禁止し、`Date`は`Date.parse`だけを許す(`(Date).now()`・`Reflect.construct(Date,[])`も検出)。B-2aにB-1の暗号系禁止名とすり抜け自己テストを追加。
- 明記した事項:
  - PID確認は防御のみ。
  - bootstrapは`fixture_name`を固定しない(B-3で束縛)。
  - データ側の証跡形の名前は通常の付随ファイルとして扱う。
  - 0644の`.DS_Store`など安全でないファイルは最終確認を止める。

追加の実行時テスト7件は修正前に失敗。B-2専用は通常/UBSanとも342件成功(UBSan runtime error 0)、一般nativeは既存880件成功(skip52はB-2b専用の非隔離時)、全単体2,560成功・既存skip2(検証中のhash不変)。新しいnativeテストは失敗時もcontextを閉じ、架空fixtureを残さない(修正前ビルドで一度残った1件はゴミ箱へ移動)。以前からの架空fixture(`/private/tmp`に2件、ユーザー一時ディレクトリに3件)には触れていない。実データ操作・署名/鍵保存・MCP登録・本番有効化・判定/通知/保持条件変更・push/配布は行わない。

**105-3 E-B/B-2bレビュー対応 (2026-10-25 JST)**: [レビュー記録](NATIVE_BAR_ADMISSION_FIXTURE_READ_DESIGN.md#b-2b-review-corrections)。4件を修正前に新規架空fixtureで再現した。(1) 応答の継承setterが返却Bufferを書き換えても元のhash/検証済み表示が残るため、専用応答をown data propertyで構築。(2) `read_bytes`が最後のguard分を含まず、報告値を上限にした同一queryが失敗するため、全照合後に確定。(3) OS祖先の単回観測だけsize/nlink/mtime/ctimeを比較し、別の新規空fixtureの作成/削除で誤停止したため、既存の安定束縛比較へ統一。所有者/権限/flags/birthtime/ACLと対象内の完全比較は維持。(4) native側が相対17要素のleafを許したため、既存の16要素上限に一致させた。native49+境界4+既存純粋281=334件が通常/UBSanで各成功、失敗/skipなし。型検査・Clang静的解析・diff検査成功。今回範囲の修正必須事項は残らないが、別担当の独立レビューとB-2cの広い互換/障害注入検証は未実施。常用JS/native build、Dot PAUSEDと設定全体/条件hashは不変。fixtureの作成/削除は新規の架空・未署名データだけ。関連17ファイルをローカルコミット対象とし、実データ操作・MCP登録/本番有効化・判定/通知/保持条件変更・push/配布は行わない。

**105-3 E-B/B-2b専用native読取・未署名fixture合成検証 (2026-10-25 JST)**: [実装境界と残る検証範囲](NATIVE_BAR_ADMISSION_FIXTURE_READ_DESIGN.md#b-2b-implemented-boundary)。protocol 6専用のcontext/pair/snapshot、登録ticketからだけ開始する未接続adapter、全体の二重inventory、role+joint index指定読取、marker/policy/読取済み集合の最終rehashを実装。開始前から共通期限・2root枠・全FD/byte予算を保持し、失敗後の再開や既存mutation handleへの変換はしない。B-2aへrelease-onlyの内部失効bridgeを追加し、close/取消し/GCで解放する。期待値はreaderと別APIの専用test helperで採取。上限超過の必須証跡が最終資格へ進む点、登録callbackが参照消失したadapterのFDを保持する点、観測終了時刻が応答組立て後の最終照合より早い点を失敗テストで再現・修正した。新規の架空・未署名fixtureだけを作成/片付け、通常/UBSan各329件(専用native44+境界4+既存純粋281)成功、no-emit型検査・Clang静的解析成功。一般native実行/worker/Bookmap試験、網羅的互換/障害注入、独立レビューは未実施でB-2cへ保留。通常MCP build/addonは置換せず、実データ操作・署名/鍵保存・MCP登録/本番有効化・Dot再開・判定/通知/保持条件変更・コミット/push/配布は行わない。

**105-3 E-B/B-2aレビュー対応 (2026-10-25 JST)**: [レビュー記録](NATIVE_BAR_ADMISSION_FIXTURE_READ_DESIGN.md#b-2a-review-corrections)。2点を修正前に合成で再現した。(1) `CAPTURES/notes.txt`等の末尾がside fileだと親の予約名の大文字別名を見逃し、`policy.json/child`等も通常名になった。全親prefixの予約名/ディレクトリ役割を確認する。(2) 予算の応答/保持量がinventory項目数に追従せず、500項目のメモリ内レポートより小さい応答上限でもmodelが通った。両領域/commonの全項目数から、16KiB header+項目ごとの2KiB固定proof等+512-byte pathの最大6倍escapeを導出し、応答へ必須加算。保持metadataへ3 frame+既存64KiB ACL scratchと追加保持分を計上する。実行/容量の資格ではなく保守的な契約計算で、既存上限は変えない。追加2件を含むB-2a 104件、E-A/B-1合同281件が成功し、隔離ビルド/no-emit型検査も成功。一般単体/Bookmap/native試験はfixtureを作るため未実行。公開test鍵以外の鍵準備や署名保存、native読取、fixture作成、実データ操作、MCP登録/本番有効化、Dot再開、判定/通知/保持条件変更は行わない。別担当の独立レビューやnative資格は主張しない。関連9ファイルだけをローカルコミット対象とし、push/配布は行わない。

**105-3 E-B/B-2a登録・分類・予算契約とメモリ内チケット (2026-10-25 JST、実装・合成検証)**: [実装境界](NATIVE_BAR_ADMISSION_FIXTURE_READ_DESIGN.md#b-2a-implemented-boundary)。独立module `nativeBarAdmissionReadContracts.ts`を追加。修正済みB-1の固定公開鍵検査と、期待pins/ancestor/private root/marker/volumeの厳密な入力契約、原tokenだけを受け付けるbootstrap/単発registry/fixture ticket、失効・反復closeを実装。公開の状態は供給された束縛hash/IDのみで、`beginRead`は常にnative未接続として拒否する。構造的なv6役割/上限/未確定名/通常side fileを分類するが、予約・ACL・Unicode名・実体の検証には昇格させない。共有予算は両root/common/登録・control overhead、反復/失敗等の追加read、Buffer応答、既存root/target/FDと2root/48FDの余裕をlosslessで計上。必須marker/policy読取と追加workの加算漏れ、通常sideディレクトリの非regular扱い、失効後の既知ticketのclose拒否を合成で再現して修正。既存E-A/B-1本体は不変で、境界テストのみ新しい限定依存をallowlist。B-2a合成99件+境界3件=102件、E-A/B-1合同279件が成功。隔離ビルド/no-emit型検査を確認。一般単体/Bookmap/native試験はfixture作成を含むため今回は実行しない。native load/read/build・fixture/署名/鍵の作成保存・実データ操作・MCP登録/本番有効化・Dot再開・判定/通知/保持条件変更・コミット/push/配布は行わない。

**105-3 E-B/B-2専用native読取・fixture登録の詳細設計 (2026-10-25 JST、提案・実装未承認)**: `6f285f9`のB-1独立レビュー修正を基準に、[専用設計書](NATIVE_BAR_ADMISSION_FIXTURE_READ_DESIGN.md)を追加。登録は独立test bootstrapの期待ID/公開鍵/両root・親・marker束縛をメモリへ固定するだけでIOせず、明示open時だけ専用protocol 6のdata/witness組を開く案。旧v2/v5入口を広げずnative tagを分離し、共通期限・残予算・2root枠・全FD会計を最初のopen前から適用。全scopeの二重inventory、index指定読取、marker/policyと読取済み集合の最終rehashを要求し、drift/欠落/失敗は片側成功や自動再試行にしない。B-2はnative byte/snapshot事実だけとし、署名・checkpoint・最新authority・view/受入/実行/履歴資格はfalseのままB-3以降へ分離。未知private名/未確定temporaryを保持・計上し、Finder等の通常side fileはJSONとして解釈しない。現行上限・保持/削除資格・判定/通知条件は不変。B-2aの純粋登録/分類/予算、B-2bの専用nativeと未署名架空fixture試験、B-2cの統合確認に分けて個別承認する。今回の変更は文書だけで、native load/compile/read、fixture/署名/鍵作成、実データ操作、MCP登録/本番有効化、Dot再開、コミット/push/配布は行わない。

**105-3 B-1独立レビュー対応 (2026-10-25 JST)**: `6d95d1b`を別担当が読み取り専用でレビューし、修正必須・中優先度なし、低優先度4件・参考3件、加えてコミット側確認の2件を修正した([設計書](NATIVE_BAR_ADMISSION_READ_DESIGN.md#b-1-independent-review-corrections))。
- 弱い鍵: 小さい位数の公開鍵(8種・符号両方)と非正規符号化(y≥p)を拒否。リポジトリ指定のNode 24.18.0/OpenSSL 3.5.7では単位元の鍵と固定署名が無関係な2メッセージを通しており(24.22.1/3.5.9では拒否)、実行環境依存だった。
- 共有メモリ: 別VMコンテキストの`SharedArrayBuffer`(伸長可も含む)を組込みgetterで判定して拒否。切り離されたviewも`b1_raw_input_bytes`。
- 境界テスト: 文字列指定の動的`import()`と、`globalThis`/`Function`/`performance`/`crypto`/`Date()`/`Date.now`参照の別名経由を検出。旧visitorはすり抜け9例すべてを見逃していた。E-Aの境界テストも同様に強化。
- 改変耐性: S+L(位数加算)のテストを追加。現行環境は既に拒否しており、検証の追加。
- その他:
  - `encoded_sha256`は元のバイト列から計算する。
  - 入力総量の拒否`b1_transcript_input_bytes`を実際に通すテストを追加。
  - 偽の鍵オブジェクトは`b1_public_ed25519_key_required`で拒否する。
  - テストはnativeBarEvidenceも選択したbuildから読む。
- バイト列ごとの`Reflect.ownKeys`列挙(16MiBで約1.8秒・+170MiB)を廃止し、view自身の属性は無視する。コピーは組込み関数だけで行うため、属性は参照されない。
- 生の`JSON.parse`/UTF-8エラーは、B-1とE-Aとも入力を引用しない独自コードにする。
- C0/C1の同時刻(幅0の区間)はB-3で順序を強制する前提と明記。

追加7件のうち5件は修正前に失敗(S+Lと総量はカバー追加)。E-A/B-1は177件成功、全単体2,447成功・失敗/cancel各0・既存skip2(検証中のhash不変)。nativeコード・実行経路・MCP接続は変更していない。実データ操作・署名済みfixture永続化・push/配布は行わない。

**105-3 E-B/B-1レビュー対応 (2026-10-25 JST)**: [レビュー記録](NATIVE_BAR_ADMISSION_READ_DESIGN.md#b-1-review-corrections)。最初のcheckpointより後の時刻を持つ台帳記録が、最後のcheckpoint時刻より前なら通る照合漏れ1件を再現。全記録の`body.at <= C0.observed_at`を必須とし、E-A本体や評価時刻は変えない。合成1件は修正前に期待した拒否が起きず失敗し、修正後は同時刻を許可・1ms後/後続の時刻を拒否する。B-1は合成61件+境界3件=64件、E-A合同170件が成功。固定鍵/domain/ID/配置/容量/入力隔離/台帳再生/権限falseの境界を確認し、追加の修正必須事項なし。別担当による独立レビュー・別Node/provider・native/本番trust資格の確認ではない。公開RFCテスト鍵のメモリ内署名だけを使い、署名や鍵の保存・native読取/試験/ビルド・実データ操作・MCP登録/本番有効化・Dot再開・判定/通知/保持条件の変更は行わない。B-1関連の7ファイルだけをコミット対象とし、push/配布は行わない。

修正後の固定候補で全単体2,440成功・失敗/cancel各0・既存skip2、隔離ビルド/no-emit型検査成功、Bookmap Java5クラス/Node2件成功。修正ソース/試験のhashは全体回帰中に不変。対象外の追跡525ファイルと共有ビルドはレビュー開始時hashと一致し、Dot PAUSED・automation全体/判定通知条件hash不変、本番保存先未作成を確認。実native/電源断/独立レビューの実績には数えない。

**105-3 E-B/B-1の入力形式・署名/checkpoint検証 (2026-10-25 JST、実装・合成検証)**: 承認された[B-1実装境界](NATIVE_BAR_ADMISSION_READ_DESIGN.md#b-1-implemented-boundary)に限定し、`nativeBarAdmissionVerification.ts`を追加。厳密な外側署名/checkpoint codec、固定した公開Ed25519 KeyObjectとSPKI fingerprint、論理record hash/外側bytes hashの分離、配置/ID/digest束縛、前後checkpointと数値順台帳を確認するメモリ内transcript検証を実装。実署名検証が成功してもnative/view/authority最新状態/実問い合わせ時刻/人間承認/実行/確定履歴/elapsed ageは未検証のまま。challenge生成・消費・取得通信はB-3へ保留し、同じ入力の再検証は純粋/idempotentとする。テスト署名は公開RFC鍵によるメモリ内準備だけで、鍵生成・鍵/署名/fixture保存・signer/authority作成はしない。生バイトへの追加属性で長さ検査を迂回できる再現と、公開鍵instanceのexport getterを差し込める再現をそれぞれREDにし、組み込み長取得/追加属性拒否/安全なsliceコピーと鍵instanceの装飾拒否へ修正。E-A本体は不変で、境界テストだけが承認された純粋B-1依存を厳密allowlistする。B-1は合成60件+境界3件=63件、E-A合同169件が成功。ネイティブ読取/実データ操作/MCP登録/本番有効化/Dot再開/判定通知条件変更/コミット/pushは行わない。

最終固定候補で全単体2,439成功・失敗/cancel各0・既存skip2。隔離ビルド/no-emit型検査成功、Bookmap Java5クラス/Node2件成功。ソース/試験hashは全体回帰中に不変で、対象外の追跡525ファイル(E-A本体やnativeソース等)と共有R-Dビルドも開始時hashと一致。Docリンク/新規未追跡ファイルを含む空白検査を確認し、Dot PAUSED・automation全体/判定通知条件hash不変、本番保存先未作成を再確認。既存のバックエンド不在/未対応platform境界試験はデータrootを開く前の拒否を確認するもので、native読取やnative検証の実績には数えない。実測環境はNode24.18.0で、他バージョン/暗号provider/独立レビュー/本番trust資格は未検証。未コミット、未配布。

**105-3 E-B読取専用native・署名/checkpoint検証の設計 (2026-10-25 JST、提案・実装未承認)**: `325ffc7`の修正済みE-A契約と現行v5 native読取を確認し、[専用設計書](NATIVE_BAR_ADMISSION_READ_DESIGN.md)を追加。既存v2/v5のprofile/namespaceを広げず、事前登録済みの架空fixtureのdata/witnessを専用read profileで読む案。E-Aの模擬署名・論理hashを変更せず、記録全体/配置をEd25519の外側署名で束縛し、物理file hashと分離。署名を追加ファイルへ分けず、外側全体も既存role上限内とする。両tree外の固定test公開鍵/authority/epoch/rootを信頼元とし、要求やdisk key/`valid`主張から登録しない。前後2つの異なるchallengeに対する署名付き最新checkpointと全native世代を照合し、drift・欠落・未知の信頼状態・期限/容量超過では無再試行で停止。署名成功を元受入・human承認・実行/履歴・elapsed ageへ昇格させず、保守の場所/完了/退避照合はE-Dへ保留する。全領域の既存上限、共有ボリューム計算、2対象の完全書込計画が551件で収まらない制約を維持。B-1の純粋codec/公開鍵検証、B-2のnative読取、B-3のjoint viewを個別承認とし、次は設計承認後のB-1のみを推奨。今回は文書のみで、鍵/fixture/authority作成・実データ操作・native/MCP実装や登録・本番有効化・Dot再開・判定/通知条件変更・コミット/pushは行わない。

**105-3 E-A独立レビュー対応 (2026-10-25 JST)**: `3b63a16`を別担当が読み取り専用でレビューし、修正必須なし・中優先度4件・低優先度6件、加えてコミット側確認の容量2件を指摘。全12件を修正前のビルドで再現したうえで修正した([設計書](NATIVE_BAR_DURABLE_ADMISSION_DESIGN.md#e-a-independent-review-corrections))。
- 再生:
  - 承認digestは記録・再検証・保守の元/復旧計画を通じて台帳全体で1回限り。
  - 復旧試行と再検証の窓は、前の窓より後かつ前の消費以降に開く。
  - 生成処理は書き込み排他どおり直列化し、別の生成処理が書き込み得る間は新しい生成記録も保守受入れも拒否する(対象自身の窓内の受入れも含む)。
  - receiptの記録時刻の逆行を拒否する。
  - 調整ファイルは自試行の消費後に生成され、過去の調整証跡と異なるincarnationを要する。
  - 元記録/manifestは受入れ記録より後に生成されている必要がある。
- 再起動判定:
  - 鮮度は`as_of`でなくcheckpoint観測時刻から測る。
  - 台帳に調整証跡があれば呼出し側の`clear`に関わらず停止する(E-Aに退避証跡の種類がないため)。
  - 診断時は次の試行番号を返さない。
- 容量:
  - R-Dの同じ記録に対する上限(32枠+1MiBの余裕、同額の保持予備領域)を下回らない。
  - 空き容量はrootごとでなく同じボリュームで合算し、予備領域1回分+他の新規確保の2倍とする。入力は`free_space`へ変更。
  - 読み込み量は申告値と導出下限(全metadata 1回+書込/移動対象の書込・読戻し)の大きい方。
  - 生成2回分は別日付を想定してディレクトリ9個。
  - 対象2件の計画は現在の上限では常に収まらない(空でも551エントリ)と明記。
- decode: 生入力のバイト列で入れ子/値数を先に数え、JSON.parseの過大な構築を防ぐ。16MiBの入れ子入力は1,400ms/+1,234MBから1.9ms/+17MB。
- その他: challengeをID重複検査に含める。設計書の権限フラグ記載を実装に合わせる。event枠の順序は範囲外(E-D)と明記。

追加16件は修正前に失敗し修正後に成功。E-A個別は合成103件+境界3件=106件成功、全単体2,376成功・失敗/cancel各0・既存skip2(検証中のhash不変)。nativeコード・実行経路・既存moduleは変更していないためnative/サニタイザー実行は主張しない。実データ操作・MCP登録・本番有効化・Dot再開・判定/通知条件変更・push/配布は行わない。

**105-3 E-Aレビュー対応 (2026-10-25 JST)**: コード・合成試験・設計を照合し、3点を修正。(1) 疎な配列の長さがnode上限へ算入されず、正規化前の巨大走査や継承`map`呼出し/配列追加属性の無視が可能だった。長さを列挙前に制限し、通常の密な配列と正確な要素キーだけを許可。(2) 保守の公開物/coordinationのproofが汎用1 MiBを許し、容量枠64 KiBと一致していなかった。保守metadataのproofへ64 KiB上限を適用し、同値受入れ/1 byte超拒否を確認。(3) 未解決の保守中に別の孤立payloadへの新しい保守受入れが可能だった。完了が検証されるまで第2の受入れも拒否する。修正前に5件のテストが失敗し、修正後は成功。UTC午前0時をまたぐpartition固定/後発のreceipt時刻を確かめる1件も追加し、E-A個別は合成87件+境界3件=90件成功。実署名/実native検証/履歴統合は未実装のまま。Dot停止、判定・通知・保持条件、実データ非操作、MCP非登録、本番無効の境界は変更しない。

固定したソース/試験で全単体2,360成功・失敗/cancel各0・既存skip2、隔離TypeScriptビルドとBookmap Java5クラス/Node2件が成功。ネイティブコードや接続を変更しておらず、今回のnative実行/サニタイザー/電源断/実署名/別担当による独立レビューの実績には数えない。既存コードと共有R-Dビルドは開始時のhashと一致し、E-Aソース/試験のhashも全体回帰中に不変。Dot PAUSEDとautomation全体/判定通知条件hash不変、本番保存先未作成を確認。残る実署名・読取・永続化・履歴連携・本番資格は別承認のままとし、E-A関連の6ファイルのみをコミット対象とする。push・配布は行わない。

**105-3 E-Aの純粋な証跡契約・再生・容量計算 (2026-10-25 JST、実装・合成検証)**: 承認された[実装境界](NATIVE_BAR_DURABLE_ADMISSION_DESIGN.md#e-a-implemented-boundary)に限定し、独立module `nativeBarAdmission.ts`を追加。v6合成profile、厳密な証跡/署名主張/最新checkpoint主張の入力契約、非循環digest、producer/元受入の再生、再起動時の残枠診断、両領域とauthorityの有限容量計算を実装。署名・最新性・実native証跡・承認の認証は行わず、全結果は入力モデル限定/実行不可。receiptなしpayloadやterminal witnessだけを確定履歴/完了へ昇格させない。元試行と2復旧枠、別の2回の事前宣言済みproducer再検証枠を保持し、旧承認/期限を復活させない。作成前予約、記録番号逆行、保守未解決中の新規記録、参照差替え、自己差分/公開順序を拒否。全領域512件等を変更せず、3回分のcoordination/保留一時ファイル/authority checkpointまで計上し、2対象でも必要枠が収まらなければ拒否。E-B以降の実署名/読取/保存/履歴統合は未実装。既存R-Dの未コミット差分を保持。実データ操作・MCP登録・本番有効化・Dot再開・判定/通知条件変更・コミット/pushは行わない。

E-Aの最終合成81件とソース境界3件、計84件が成功。全単体回帰はE-A初期82件を含む2,352成功・失敗0・既存skip2で、その後追加した容量の独立件数照合/期限同値拒否の2件も個別成功した。隔離先へのTypeScriptビルド成功、Bookmap Java5クラス/Node2件成功。初回の制限付き全単体実行は既存のプロセス情報/localhost待受け権限で失敗し、必要アクセスを許可した同一コードの再実行で成功したもので、閾値/タイムアウト/skipを変えていない。既存追跡523ファイル(バックログを除く)と共有R-Dビルドのhashは開始時と一致し、バックログも本E-A追記以外はバイト一致。Dot PAUSED・automation全体/判定通知条件hash不変、本番保存先未作成を再確認。未追跡の新規ファイルも含め空白検査を確認。実native/電源断/実署名/独立レビューは未実施、未コミット。

**105-3 スライスEの永続受入証跡・履歴連携設計 (2026-10-25 JST、提案・実装未承認)**: [専用設計書](NATIVE_BAR_DURABLE_ADMISSION_DESIGN.md)を追加。producer由来、保守の元受入、履歴の確定ペアを分離し、別台帳だけでは信用せず固定trust anchor/最新checkpoint/実native証跡の照合を必須とする。署名や原本hashから旧承認を復活させず、controller再起動後も消費済み試行と不確実性を保持し、新しい同一processの計画・承認を要求。信頼元・最新性・元受入を確認できなければ停止する。既存v1/v2/v4/v5を変更せず、新しい合成profileでE-A純粋契約、E-B読取検証、E-C架空producer永続化、E-D履歴adapter、E-E合成再起動handoffの順に個別承認する案。次はE-Aのみを推奨。既存のfirst-seen/A/B/A/as-of/保持下限を維持し、未確定payloadからreceiptを作らない。実運用の鍵・authority・checkpoint・保存先・enrollment/migration、MCP登録、本番有効化は別審査。隔離後90日超と経過時間不明時の削除保留も不変。今回は設計文書だけで、既存の未コミットR-D差分は保持し、実データ操作・Dot再開・判定/通知条件変更・コミット/pushは行わない。

**105-3 復旧R-Dのコミット後参考指摘対応 (2026-10-25 JST)**: `cf78e9d`の独立レビューは修正必須なし・参考3件。うち2件を修正した([設計書](NATIVE_BAR_QUARANTINE_RECOVERY_DESIGN.md#r-d-post-commit-info-fixes))。上限・schema・承認・試行回数・native stepは変えていない。(1) 親が受信chunkごとに未処理バッファ全体を連結しており、上限内8MiBの1フレームで複製量が二乗に増えていた。レビューの悪性workerでは拒否前に親RSSが515MiB増えた。chunkを溜めて完全な1フレームごとに1回だけ連結し、8MiB+ヘッダ上限は溜める前に検査する。親moduleだけを差し替えた同じ計測を交互に行い、`cf78e9d`の503-508MiBに対し8-9MiB。拒否理由`recovery_ipc_limit`・枠の解放・native session/FD残0は変わらない。(2) 失敗したstepがworkerと唯一のworker枠を呼出し側のcloseまで保持していた。prepare/beginと同じく失敗時に即closeし、再試行・再起動はしない。親が最初のrename gateでstepを拒否した後、呼出し側がcloseする前にworkerが終了し新しいprocessを開けることを確認するnativeテストを追加。`cf78e9d`ではworkerが終了せず、60秒でタイムアウトする。参考3件目のbegin中SIGKILL(親の調整証跡前)は退避走査の対象外という記載済みの制約のまま。修正後の通常native全880件(既存879件+追加1件)が元190点/復旧156点の実SIGKILL走査を含め成功し、失敗/cancel/skip各0、検証中のソースhash不変。全単体は2,270成功・既存skip2。nativeソースは変更していないため新たなsanitizer主張はしない。`cf78e9d`のUBSan再実行はR-D個別29件と元SIGKILL走査190点中160点を含む692件成功・runtime error 0で、全走査は途中で意図的に止めたためUBSan済みとは数えない。実データ操作・MCP登録・本番有効化・Dot再開・判定/通知条件変更・push/配布は行わない。

**105-3 復旧R-Dの独立レビュー対応 (2026-10-25 JST、検証・再レビュー完了)**: 通信/終了処理とnative証跡/元期限を2名が独立して読み取り専用レビューし、中優先度3件を指摘。遅れて起動した元workerが親の元単調10分期限後もstepできる経路、blockingな継承socket待機中に期限を再検査できない経路、期限後closeが1msで強制終了される経路を、いずれも合成で修正前に失敗させた。元試行だけ親の元windowを各engine check/native gate前後で確認し、復旧2/3には適用しない。固定fd4の接続済みAF_UNIX/SOCK_STREAMをnativeで検査し、flagsを保持してO_NONBLOCK化・再確認する。native不在時のblocking fallback、外部path/FD入力はない。closeだけ30秒上限の解放専用猶予を設け、実行期限・元承認・復旧回数は延長しない。

修正後の再レビューは2名とも追加の修正必須指摘なし。元期限/境界内の期限超過/復旧の独立window、無応答read/write、期限後の実native解放の6件を追加し、R-D個別29件と単体境界7件が成功。Clang静的解析は指摘0件。実時間30秒の無応答cleanup強制終了、不正fd4のnative拒否網羅、ASan、電源断/再マウント、本番資格までは確認していない。

最終の固定候補で通常native全879件が成功し、元190点/復旧156点の実SIGKILL走査を完了。別のUBSan実行は全走査だけを除く既存503件とR-D個別29件、計532件が成功し、finallyで通常backendへ復元した。両実行とも失敗/cancel/skip各0。全単体は2,270成功・既存skip2、Bookmap Java5クラス/Node2件成功。検証対象17ソース/テストのhash固定と関連21ファイルの空白検査を確認。Dot PAUSED・設定全体/判定通知条件hash不変、本番保存先未作成。実装とレビュー対応の関連21ファイルだけをコミット対象とし、実データ操作・MCP登録・本番有効化・Dot再開・判定/通知条件変更・push/配布は行わない。

**105-3 復旧R-Dの実worker接続 (2026-10-25 JST、合成検証済み・未コミット)**: `418bc71`を基準に、[R-Dの実装境界](NATIVE_BAR_QUARANTINE_RECOVERY_DESIGN.md#r-d-implemented-boundary)を追加。独立したscope/試行消費/公開証跡は存続controllerに残し、固定workerへprivate fork IPCと継承duplexによる同期gateを接続。パス・ディスクJSON・環境変数・コピーした承認から権限を作らず、明示的なprepare/単発承認/begin/1 native step/closeだけを提供し、自動再起動・自動復旧はしない。元試行1は封印済みの元10分期限へCの両時計を狭めるだけで延長せず、一度の開始もcontrollerに保持。元試行/復旧2・3で同じ有限native engineを使う。架空input/layout/reserve/元envelopeの初期配置は既存の専用fixture harnessであり、本番initializerにはしない。

worker終了時は、稼働中に親がnative own-deltaと実読取を照合した3つのclaim/ticket/lockだけを、別の新しい単発計画/承認・既存のincarnation付き生存判定・正確なdescriptor証跡で削除せず退避する。退避した正確な名前/内容/完全proofだけをcontrollerに残し、参照の元hashとの比較ではその実証跡だけを区別する。全項目は現在inventory世代/容量計上へ残し、`.writer*`の一括除外・未知の退避証跡の採用・親喪失時の権限再構築はしない。全公開結果の実行権限/host認証/経過時計資格はfalse、元ackは`not_proven`。v2/v4形式と判定/通知/保持条件は不変。最終flush前後にはv5専用の合成中断点だけを追加し、旧v4の中断scheduleは変えない。実データ操作・MCP登録・本番有効化・Dot再開・コミット/push/配布は行わない。

最小通信経路、claim/ticket退避、元試行接続、反復closeのRED→GREENを確認。自己点検から、同時worker上限/親子のnative資源会計、承認した完全proofへの退避直前束縛、通信の深さ制限も追加。未修正では同内容別inodeを退避できる再現と第2workerの起動が成功する再現が失敗し、修正後は拒否する。最初の全gate走査は元190/190と復旧51/156までの260成功・失敗0・cancel1で意図的に中断し、補強後にやり直すため成功完了扱いにはしない。負のname-patternが子テストへ一致して全走査まで開始した点も区別し、以降の個別確認にはskip-patternを使う。全gate走査と既存回帰の最終結果は別途記録する。独立レビュー、ASan、電源断/再マウント、本番資格は未実施。

補強後の固定候補で個別native23件と単体境界7件が成功。標準の全単体テストは時間検査を変えず`--test-concurrency=2`で2,270成功・失敗0・既存skip2、Bookmap Java5クラス・Node2件成功。ネイティブ変更のClang静的解析は指摘0件。通常の全native実行は元190点/復旧156点の実SIGKILL走査を含め終了コード0。別のUBSan実行はこの全走査だけをskip-patternで除き、既存503件とR-D個別23件の計526件成功・失敗/cancel/skip各0、finallyで通常backendへ復元した。全走査までUBSan済みとはしない。今回の資源brokerは同時R-D workerを1つに制限し、親に既存native leaseがあれば新forkを拒否。callback前後/応答時に親子のnative root/FDを合算し、既存8 roots/512 native FDs/追加48 FDの余裕を保つ。OS/Nodeの全descriptorを数える主張ではない。

検証対象16ソース/テストのhash固定、関連20ファイルの空白検査、HEAD `418bc71`・未ステージを確認。Dot PAUSED・設定全体/判定通知条件hash不変、本番保存先未作成。変更は未コミットで、実データの記録/移動/削除・MCP登録・本番有効化・配布は行っていない。次は独立レビュー。永続的な本番受入証跡(E)、経過時間を証明する削除資格とpurge(F)、本番initializerは未接続のまま。

**105-3 復旧R-Cの合成専用ネイティブ固定ステップ (2026-10-24 JST)**: `c973ca1`を基準に、[R-Cの実装境界](NATIVE_BAR_QUARANTINE_RECOVERY_DESIGN.md#r-c-implemented-boundary)を追加。存続中controllerの封印済み架空入力に対する専用owner capabilityと、同じCセッションの元10分期限・writer排他に束縛し、単発のnative承認/試行番号を待機前に消費する。現物記録/参照世代/全対象/親とroot/完全ACL・flags/元reserveを照合し、native側で残操作と公開先を再導出。`step()`はパス・phase・本文を受け取らず、新しいpending→残移動→実証跡とsync→verified→試行別marker→completionだけを有限実行する。v4とは内部の不変公開/sync helperだけを共有し、旧executorへのfallbackはない。旧pending/marker/中断temporary/予約容量/衝突を削除・再利用せず保持する。管理側喪失・期限切れ・変化・失敗時は追加操作を止め、正確に所有する調整ファイルだけを解放し、未確認の解放は成功としない。

ユーザーの明示承認により、未来の公開後時刻を自身の不変本文へ書く循環を解消。v5 marker本文は公開前の`verified_at`だけとし、実測した公開前後の時刻は後続`completion.marker.publication`へ保存する。古い未完了markerは自身のprefix/試行・native実体/内容/時刻と存続controller証跡で照合し、旧開発fixtureは移行/補修しない。ファイル枠数・最大2対象/復旧2回・保持条件・判定/通知条件は変更しない。合成試験で、移動後のflags変更の見落としと、JS側の停止検査が例外解放の外にあってwriterが残る経路を再現して修正。衝突試験は、上書き前に親変更を先に検出して拒否する実際の順序に期待値を合わせ、検査は緩和しない。

初期v5 layout/reserve/元記録の準備は専用fixture harnessのままで、初期writer・実workerのSIGKILLと復旧IPC/bootstrap・自動進行はR-Dに残す。全公開結果の実行権限/host承認/経過時計資格はfalse、元応答ackは`not_proven`。実データの記録/移動/削除・MCP登録・本番有効化・Dot再開・判定通知条件変更・コミット/push/配布は行わない。本番安全性・電源断耐性・独立レビューを主張しない。

最終の固定ソースでネイティブ全503件(R-C追加31件)が通常/UBSanとも成功し、通常backendへ復元。Clang静的解析は指摘0件。標準全単体テストは既存の時間検査を変えず`--test-concurrency=2`で2,263成功・失敗0・既存skip2、Bookmap Java5クラス・Node2件成功。承認済み非循環形式の純粋モデル1件とR-C境界2件も全単体試験に含む。最初の拡張171件の実行は衝突の拒否理由の期待値違いで170成功/1失敗だったため成功扱いせず、期待値修正後の全件で検証した。build/全変更の空白検査/検証対象13ソースのhash固定を確認。Dot PAUSED・設定全体/判定通知条件hash不変、本番保存先未作成。変更は未コミット。独立レビュー、R-Dの実worker中断/復旧、ASan、電源断/再マウント資格は未実施。

**105-3 復旧R-Bのコミット前レビュー (2026-10-24 JST)**: `8072066`のR-A F1/F2/F5修正を保持して自己レビュー。合成再現から、取引用9ディレクトリの同一性/完全ACL証跡の封印、元の参照監査hashと現在の全在庫参照世代hashの区別、実ファイルJSONの再帰比較前の深さ制限、祖先数に応じたネイティブ応答容量計上、完了済み分岐でも現在の元reserve証跡を省略しない照合、の5点を補強した。R-Aで残されていたF3/F4もv5開発用契約へ統合し、`layout_directories`/`directory_proof`/`current_reference_hash`を必須とする。既存v2/v4の形式やwriterは変更せず、足りないv5証跡の推測・補修・移行もしない。完了後に確保証跡が変わった場合は記録上の完了を保持しつつ今回の検証を保留とする。追加は純粋モデル6件・native13件で、既存の完了ケースにも実reserve変更の拒否を追加。

通常ネイティブ全472件が成功。その後の最後の完了分岐修正を含む固定ソースでR-A/R-B/境界193件と、読取部分のUBSan94件を再検証して成功し、通常backendへ復元。Clang静的解析は指摘0件。旧ネイティブ422件に対応するコードは最後の純粋な完了分岐修正では変更していない。標準全単体テストは既存の時間検査を緩めず`--test-concurrency=2`で2,260成功・失敗0・既存skip2、Bookmap Java5クラス・Node2件成功。build/diff/空白検査と検証済みソース10ファイルのhash不変を確認。今回のR-B範囲に残る修正必須指摘なし。Dot PAUSED・設定全体/判定通知条件hash不変、本番保存先未作成。実データ操作・MCP登録・本番有効化・Dot再開・判定/通知条件変更・push/配布なし。独立レビュー、ASan、実R-B workerの再起動復旧、電源断/再マウントの資格検証は今回の成功範囲ではない。関連14ファイルだけをコミット対象とする。

**105-3 復旧R-Bのfixture controller・読取専用ビュー (2026-10-24 JST、合成専用・復旧実行未接続)**: `49c68b6`を基準に、[R-Bの実装境界](NATIVE_BAR_QUARANTINE_RECOVERY_DESIGN.md#r-b-implemented-boundary)と専用読取protocol 5を実装。既存の印付き一時fixtureと正規v5 policyだけを読み、完全なACL hash・祖先/親/root同一性・実`st_blocks×512`・空き/読取/FD会計を取得。独立して渡された架空入力のバイト列を確認し、JSONの自己整合だけでは別の正常captureを選べないcontrollerを追加。元envelope/manifestの現物封印、発行元に束縛した非直列化ハンドル、保持される公開観測/消費済み試行番号、controller喪失・時計後退の拒否を実装。現在位置・保持reserve・旧marker/一時ファイル・正確な参照差分からR-Aの全対象計画へ接続するが、全結果は実行権限・host承認・経過時計資格なし。previewは作成/確保/記録/移動/削除/ロック退避を行わず、準備と架空journal/配置はテスト側の専用fixture setupだけで行う。R-CのC実行ハンドル/新承認、R-Dの実プロセス再起動と信頼できるIPC/bootstrap、Eの永続的な受入証跡、本番資格は未実装。旧v1/v4高水準writerと待機中呼出しのv5拒否も合成で確認。実データ操作・MCP登録・本番有効化・Dot再開・判定/通知条件変更・コミット/push/配布なし。

R-B追加はネイティブ合成37件と単体境界4件。固定ソースでネイティブ全459件は通常/UBSanとも終了コード0、終了後に通常backendへ復元。標準の全単体テストを既存の時間検査を緩めず`--test-concurrency=2`で実行し、2,252成功・失敗0・既存skip2。Bookmap Java5クラス・Node2件も成功。応答構築後の期限切れ/controller喪失、512件上限の引上げ、無効なcapture日付は失敗テストから拒否を追加。build/diff/追加ファイルの空白検査、検証対象ソースhashの固定を確認。Dot PAUSED・設定全体/判定通知条件hash不変、本番保存先未作成。独立レビュー、ASan、電源断/再マウント、本物のworker再起動やR-C実行は今回の成功範囲に含めず、変更は未コミット。

**105-3 復旧R-Aのコミット前レビュー (2026-10-24 JST)**: 関連6ファイルを自己レビューし、記録の時系列照合1点を修正。元の予約容量の確保確認より前にデータイベントがあるv5記録を受理するケースを合成2件で再現し、確保確認時刻以上のイベントだけを受理するようにした。実行権限の追加や判定/通知条件の変更ではない。遅い確保確認だけでデータイベントが無い正当な途中状態、既存v2のナノ秒精度境界、同じ本文でも実体が替わった公開ack、公開前に消費された試行番号も検証し、追加合成は6件。修正後のR-A専用131件・既存記録モデルと合わせた252件が成功。R-B以降・実復旧・実データ記録/移動/削除・MCP登録・本番有効化・Dot再開・独立レビュー・native/UBSan再実行・push/配布は未実施。

初回の標準`npm test`はNode 2,245成功・失敗3・既存skip2。未変更の`forwardPeriodReporting`/`pineAudit`/`redact`の壁時計所要時間検査が高負荷下で失敗したため、この回を成功扱いにしていない。閾値・検査コード・ジョブ設定を変えず、該当3ファイルの直列34件と、同じ全単体テストの`--test-concurrency=2`再実行を行い、全体Node 2,248成功・失敗0・既存skip2を確認。Bookmap Java5クラス・Node2件も成功。build/diff検査成功、検証後のソースhash不変を確認。現在の供給記録専用R-A範囲で残る修正必須指摘なし。既存の高負荷時の時間検査不安定さ、本番資格・実復旧の未接続は残る。Dot PAUSED、設定全体hash `b72799629f5b8269efc7d5eb4ac85cebc91a7fb13e8ee98996e96add6dd488b1` と判定通知条件hash `79c4caab07dd0649c38982223990d1c6b3689b1b085a8fa5fa17f1f2295d48c7` は開始時と一致、本番保存先未作成。関連6ファイルだけをコミット対象とする。

**105-3 復旧R-Aの記録・残操作・容量計算 (2026-10-24 JST、合成専用・実行未接続)**: v5新形式、最大2対象/元試行＋復旧2回、controller喪失時の停止の承認を受け、[R-Aの実装境界](NATIVE_BAR_QUARANTINE_RECOVERY_DESIGN.md#r-a-implemented-boundary)を追加。新しい純粋な`nativeBarRecovery.ts`だけで、original/scope/attempt/試行別marker/completionの厳密照合、未変更v2 prefix reducerによる残操作計画、P/T/Bと物理予約の別計上を実装。1・2対象の56状態組み合わせ、使われなかった/公開前に消費済みの試行、旧marker保持、欠落/改変/期限/参照/位置/容量の拒否を純メモリで検証。全結果は実行権限なしで、供給controller情報・OS証跡・時計・承認を認証済みとは扱わない。1対象でも矛盾すれば残操作を一部返さず全体を保留。テスト先行でID役割重複、親ACL証跡矛盾、未来の親出生時刻、0件在庫の非0占有、予約確保量の下限照合、一時ファイルのメタデータ計上、実体の役割重複、v5結果形式、lease開始時刻と観測proofの束縛を修正。既存の履歴・MCP・ネイティブ・v4隔離・ジョブには接続せず、実データ操作/本番有効化/Dot再開/判定通知条件変更なし。R-B以降・実復旧・独立レビュー・コミット/push/配布は未実施。

最終の固定ソースで標準`npm test`はNode 2,242成功・失敗0・既存skip2、Bookmap Java5クラス・Node2成功。build/diff検査成功。今回は純メモリのR-Aに限定し、ネイティブ合成実行/UBSan/実機データ比較は再実行していない。Dot PAUSED、設定全体hash `b72799629f5b8269efc7d5eb4ac85cebc91a7fb13e8ee98996e96add6dd488b1` と判定通知条件hash `79c4caab07dd0649c38982223990d1c6b3689b1b085a8fa5fa17f1f2295d48c7` は開始時と一致、本番保存先未作成。変更は未コミット。

**105-3 スライスDの復旧実行への接続設計 (2026-10-24 JST、提案・実装未承認)**: `15d9f36`を基準に[復旧接続案](NATIVE_BAR_QUARANTINE_RECOVERY_DESIGN.md)を追加。既存v4の単一試行/固定公開先を緩めず、新しいv5合成fixtureだけで元対象の独立した受入証跡と新しい単発承認を分離する。初版案は最大2対象・元試行＋復旧2回で、元intent/manifestの欠落や改ざん、参照/位置矛盾、対象外ファイル、容量不足は全体停止。古いpendingを新試行の`recovered_verified`で照合し、残りの移動だけを新しいpendingから再開する。旧timestamp/未確定temporary/予約ファイルを上書き・削除せず、試行別markerとv5 completionで新しい検証時刻を束縛。元の正当な対象選択を保持する合成controllerが失われた場合は、ディスクの自己整合だけで承認や適格性を復元せず停止する。有限の公開37/一時111枠・最大12.25 MiBのピーク計画、物理予約の別計上、元10分lease、実装4段階と中断/偽造/枯渇/互換試験を定義。新形式・初版上限・controller存続条件は実装前の承認事項。今回は設計文書だけを変更し、コード/合成fixture実行/実データ記録・移動・削除/MCP登録/本番有効化/コミット/push/配布は行わない。Dot PAUSED、判定・通知条件不変。レビューで4点を追記: fixture controllerは試験用の足場で本番の権限モデルではない(本番復旧はスライスEの永続的な受入証跡まで停止)、確保量は予約ファイルの`st_blocks×512`で観測し元intentに記録、v5でも取引名前空間の予定外項目を拒否、実装はまずR-Aのみ。

**105-3 スライスDのコミット前レビュー (2026-10-24 JST)**: 関連11ファイルを自己レビューし、再起動照会の2点を修正。完了記録が未公開だと既存timestampの形式・intent/最終event/対象proof・時刻・現在位置の照合を飛ばす経路を、完了の有無と独立した検証へ変更。JSONの`null`を持つintentを「欠落」とする経路は、値の真偽でなくファイルの存在で分岐し、破損として拒否する。合成回帰9件を追加し、修正前は破損8ケースが失敗、正常中断1ケースは成功。修正後は正常完了の既存ケースを含む対象10件が成功し、書換えや修復をしないことを確認した。最終native合成419件(D 288件、うち中断点237か所・実SIGKILL 8ケースを含む)は通常/UBSanとも全件成功。全体の標準`npm test`はNode 2,117成功・失敗0・既存skip2、Bookmap Java5クラス・Node2成功。UBSanの初回は既存の20 ms読取期限テストが初回inventory中に期限を超え418/419となったため成功とせず、単独切分けと条件を変えない全件再実行を行った。期限・速度の検査や本番条件は緩和していない。現在の合成専用範囲で残る修正必須指摘なし。独立レビュー・ASan・全kernel errno注入・電源断・本番資格は未実施で、復旧実行は未接続のまま。実データ記録/移動/削除・MCP登録・本番有効化・Dot再開・判定通知条件変更・push/配布なし。Dot PAUSED、設定全体/条件hashは開始時と一致、本番保存先未作成を再確認。関連11ファイルのみをコミット対象とする。

**105-3 スライスDの合成専用公開・隔離と再起動照会 (2026-10-24 JST、隔離部分の合成検証済)**: `7048324`を基準に、[Dの合成専用境界](NATIVE_BAR_EXECUTION_RECOVERY_DESIGN.md#slice-d-synthetic-quarantine-boundary)とprotocol 4を実装。Cの同一lease/既存writer/元の10分期限を共有し、発行元・hash・単発の合成承認に束縛。既存の専用一時fixtureと正規の合成profileだけを受け付け、最大16対象/初期128項目/記録64 KiBの有限計画を縮小・分割せず検証する。元の全計画を保持する厳密なv4 intent外枠に、未変更のA記録モデルを内包。宣言済み一時名と排他的な公開先、容量・read/FD上限、実F_PREALLOCATEの保持、F_FULLFSYNC/ディレクトリsync/実バイト列と読戻しを照合する。全対象を事前照合し、durableなpending前に移動せず、保持先を経る隔離だけを行う。未知ファイル・衝突・差替・中断temporary/予約ファイルは削除せず残す。再起動照会は読取専用で、正規UTF-8/重複キー/計画・連鎖・名前・marker・現在位置を検査し、記録段階と現在位置、論理完了と公開ackを分離。旧v1 readerは新fixture policyを拒否する。**復旧の実行は未接続**で、既存transactionがあれば新しい隔離も拒否する。実producer適格性・履歴/記録接続・host承認・経過時計・purge・本番資格は未提供。全公開結果は`execution_available:false`。中断点全走査・SIGKILL・複数対象・ACL・差替/衝突・破損/期限/再入/非対応backendの合成試験を追加。実データ記録/移動/削除・MCP登録・本番有効化・Dot再開・判定通知条件変更・コミット/push/配布は行っていない。独立レビュー・ASan・全kernel errno注入・電源断・本番の安全性確認は未実施。

最終検証はD 279件(中断点237か所・実SIGKILL 8ケースを含む)＋既存131件＝native 410件が通常/UBSanとも成功、Clang解析0指摘。全体の標準`npm test`はNode 2,117成功・失敗0・既存skip2、Bookmap Java5クラス・Node2成功。途中の並列検証では、更新中の親子ビルド混在による厳密schema拒否と、既存の短期限/速度テストの負荷干渉が発生したため、その回を成功とせずソース/ビルドを固定して再検証した。nativeのファイル単位を直列化し、閾値や既存の時間検査は緩和していない。計画返却中の再入closeによる参照残り、deny-only ACLの表示、公開前の実バイト一致も失敗テストから修正。新規の非接続/非対応backend単体3件を含めbuild/diff検査成功。Dot PAUSED・設定全体/条件hash不変、本番保存先未作成を確認。変更は未コミット。

**105-3 スライスCのコミット前レビュー (2026-10-24 JST)**: 関連11ファイルを自己レビューし、2点を修正。registryの下見複製/hash作成失敗でnative leaseがGC待ちになる経路を、元の例外を保持した即時closeへ変更。読取の再試行で検出済みのroot/祖先差替が元へ戻ると古い基準を再利用できる経路は、native guard失敗をlease内に保持して新しい下見を要求するよう変更(復元後の正確な自分の調整ファイルだけの解放は維持)。合成回帰3件を追加し、修正前は全件失敗、修正後は成功。最終native合成129件は通常/UBSanとも成功、Clang解析0指摘。全体Node 2,114成功・失敗0・既存skip2、Bookmap Java5クラス・Node2成功、build/diff検査成功。現在の合成専用・データ実行権限なしの範囲で残る修正必須指摘なし。独立レビュー・ASan・全syscall失敗matrix・電源断・本番資格検証は未実施。実データ記録/移動/削除・MCP登録・本番有効化・Dot再開・判定通知条件変更・push/配布なし。Dot PAUSED、設定全体/条件hashは開始時と一致、本番保存先未作成を再確認。関連11ファイルのみをコミット対象とする。

**105-3 スライスCの合成専用調整・単発計画管理 (2026-10-24 JST)**: `82b5da8`を基準に、[スライスC契約](NATIVE_BAR_EXECUTION_RECOVERY_DESIGN.md#slice-c-synthetic-coordination-boundary)を実装。既存のbakery待ち順序/所有者生存確認/死んだロックの退避をI/Oアダプターで共有し、ネイティブprotocol 3は専用一時fixtureの固定された調整ファイル名だけをdescriptor経由で読み書きする。データ本体やtransaction journalを指定する入口、pathnameへのfallback、MCP登録は追加しない。ネイティブが記憶した自分の調整ファイルの名前/実体/内容だけを差分から除外し、root/祖先の所有者・mode・出生時刻・flags・ACL内容は固定。APFSのrootリンク数は自分の現在の公開件数と厳密照合し、観測した他プロセスの出入りは相手が去っても計画を無効化する。退避後は必ず新しい下見を要求し、古い承認で続行しない。registryは元の両時計期限を延長せず、発行元に束縛した合成承認を待機前に消費し、対象indexを内部native証跡へ固定する。公開上限64、退避16、本文128/観測256 bytes、実読取256 MiB、root8/共有FD512を維持。期限後は既に所有している調整ファイルだけの明示的な片付けを許可し、解放失敗・衝突・未確定temporaryを成功にせず残す。GC/プロセス終了は参照解放のみ。容量不足で開く場合のGC待ち参照を追加テストで再現し、内部JS handleを作らない所有権移譲で即時解放へ修正。旧writerの一時的な二重リンクや通常のreleaseとの競合は観測を信用せず、同じ期限内で最大10回だけ再読取する。新規native合成31件を含む計126件が通常/UBSanで成功、Clang解析0指摘。新規単体7件を含め全体Node 2,114成功・失敗0・既存skip2、Bookmap Java5クラス・Node2成功。複数プロセスの旧/native相互排他、停止/終了/PID再利用/boot不一致、EPERMの合成拒否、差替/ACL変更、単発承認/期限/上限/失敗時解放を確認。結果は調整の照合までで`execution_available:false`、host承認・profile/適格性/正規transaction読取・経過時計・データ公開/移動/削除/永続復旧は未接続。独立レビュー/ASan/電源断/全syscall失敗matrix/本番適格性確認は未実施。実データ操作、MCP登録、本番有効化、Dot再開、判定/通知条件変更、コミット/push/配布なし。Dot PAUSED、設定全体hashと判定通知条件hashは開始時と一致、本番保存先未作成。

**105-3 スライスBのコミット前レビュー (2026-10-23 JST)**: 関連12ファイルを自己レビューし、低優先度2点を修正。閉じたsnapshotの`clear()`だけではJS handleを保持している間にvector確保領域が残るため、空vectorとのswapで即時解放する。内容/hash/返却値の構築後にも元leaseの期限・root束縛を照合し、返却中の同期JS処理で期限を越えた成功を拒否する。解放実装のソース境界テスト1件と、返却末尾のJS setterで期限超過を再現するネイティブ合成1件を追加し、修正前は両方失敗。最終のネイティブ合成93件は通常/UBSanで成功、Clang解析0指摘。全体はNode 2,106成功・失敗0・既存skip2、Bookmap Java5クラス・Node2成功、build/diff検査成功。現在の合成専用・本番未接続の範囲で残る修正必須事項なし。独立レビュー、ASan、未対応volume/remount/資格API失敗の実試験、電源断と本番適格性の確認は未実施。実データの読取/記録/移動/削除・MCP登録・本番有効化・Dot再開・判定通知条件変更・push/配布なし。Dot PAUSED、設定全体hash/判定通知条件hashは開始時と一致、本番保存先未作成。対象12ファイルのみをコミット対象とする。

**105-3 スライスBの合成専用ネイティブ読取・資格検証 (2026-10-23 JST)**: 別承認を受け、[read protocol 2](../native/native_bar_fs/README.md#read-protocol-2-slice-b)と`openSyntheticNativeBarReader`を追加。既存protocol 1の移動/削除入口とは異なる読取専用lease・opaque snapshotで、ローカルAPFS/所有者/ACL/対応capability/大文字小文字特性を確認し、出生時刻を含むdescriptor由来の棚卸し、選択済みindexだけの有界な内容/hash読取、最後の再照合を実装。2回のメタデータ棚卸しと再open時の親/名前/実体/ACLの検証で差替を拒否。未知ファイル・Finderファイル・リンク/FIFO・過大/安全性未確認ファイルは保持し、読取資格から除外。管理名前空間の不正名/表記違い/種類違いは資格不成立として見える。1 MiB/16 MiB/1 GiB/256 MiB/8 MiB/30,000件・深さ16・相対512 bytes・root8・共有FD512の上限を維持し、一時snapshotはleaseごとに1件、閉じても読取量と期限はリセットしない。開く/棚卸し/close/GC/失敗でpolicy/lock/probe/保存先を作らない。新規ネイティブ合成41件と既存51件の計92件が通常/UBSanで成功、Clang解析0指摘。未接続/未対応platform/任意backend欠落の単体3件追加。作業中に追加された既存`42c2e6a`の変更を保持した状態で全体Node 2,105成功・失敗0・既存skip2、Bookmap Java5クラス・Node2成功、build/diff検査成功。全結果`execution_available:false`、経過時計の資格はfalseのまま。現物は専用一時合成fixtureのみで、実ストア/実相場は読まない。classifierへの変換、正規JSON/参照/producer/profileの意味検証、経過時間の証明、writer/承認/永続復旧への接続、未対応volume/remount/資格API失敗の実試験・独立レビュー・ASan・電源断は未実施。実データ記録/移動/削除・MCP登録・本番有効化・Dot再開・判定通知条件変更・今回変更のコミット/push/配布なし。Dot PAUSED・設定全体/条件hash不変、本番保存先未作成を確認。

**105-3 スライスDの独立レビュー指摘の修正 (2026-10-24 JST)**: 78775d4の独立レビューでは、移動・公開がfixture外へ出る/上書きする/対象外を動かす経路は無く、562か所の中断点で照会が誤って完了を返すことも無かった(ASanでも0件)。指摘の低2・情報1件を修正。再起動照会は、取引の`maintenance/<id>.*`・`maintenance-hold/<id>/`・`quarantine/abandoned/<id>/`の全項目が計画済みの公開・配置ディレクトリ・対象位置であることを要求し、予定外の物があれば拒否(将来の削除が完了を信じて対象外を消さないため)。配置前に中断して残った容量確保ファイルは、確保ブロックがサイズ基準の上限に現れないため未完了の取引として扱い、新しい計画を拒否。完了記録の公開後にルートへ1回`F_FULLFSYNC`を追加。合成テスト3件追加。

**105-3 書き込み調整の独立レビュー指摘の修正 (2026-10-24 JST)**: f00b5a0の独立レビューでは、本番の書き込みロック(パス経由)は旧版と同じ動作(異常系12件の比較・既存再現・負荷試験で確認)、新規ネイティブ部にもメモリ安全性・排他・差分の問題は無く、低1・情報3件を修正。公開アダプタのロック退避は、同じ呼び出し内で読み直した内容に対し、注入された生死判定(登録簿は`nativeBarAccess.ts`の判定を渡す)が死亡を示した場合だけ実行し、判定が無ければ拒否。キュー解放の`absentOk`をネイティブ側にも渡してパス経由と結果をそろえ、他者に消された所有ファイルは受け入れてもセッションを不確実のまま残し最終解放を確認済みにしない。公開直後(検証前)に所有名を記録し、検証失敗でも追跡が切れないようにした。接続を開く処理が他の書き込み中に拒否されるのは設計どおりとし、混在試験の作業プロセスに短い再試行を入れた(UBSan下の既存の不安定さ: 修正前30回中2回→0回)。テスト2件追加。

**105-3 ネイティブ読み取りの独立レビュー指摘の修正 (2026-10-24 JST)**: d265990の独立レビューでは、メモリ安全性の欠陥(ASanでも0件)や別オブジェクトの事実を返す経路は無かったが、指摘3件(中1・低〜中1・低1)を修正。応答サイズ見積もりを固定項目512 byte＋パスの最悪JSON長に改め、約4,400件で止まっていた在庫が満杯ストア規模(約4,800件の試験)で通るようにした。証拠名をTypeScript側と同じ文法(小文字のRFC版1〜8・変種8〜b、またはnil/max)にそろえ、大文字小文字・Unicode折り畳みの変種は`namespace_qualified: false`、版が規格外の小文字名は不明ファイルとした。履歴読み取りも証拠名を小文字に限り、本体は正確な正規名の存在を要求(大文字小文字を区別しない参照で改名された変種を読まない)。ファイル単位のACL許可は在庫全体を止めずにそのファイルを読めない保持とし、ディレクトリ・ルートの許可は従来どおり拒否。読み取りのたびの祖先ディレクトリ再列挙の費用、親から取得する証跡、応答組み立て中のJSからの可視性をREADME/設計に記載。テスト5件追加・更新(修正前ビルドで全件失敗)。

**105-3 状態遷移の独立レビュー指摘の修正 (2026-10-23 JST)**: 96fd53fの独立レビューでは、通常の完了の偽装や削除記録喪失時の確実化は無かったが、指摘4件(中2・低2)を修正。削除用退避への移動を経過日数で制限し、削除意図の作成・stage/unlinkを含む各試行・各退避移動で削除直前と同じ判定を行う(若い/再起動後のセットは退避せずその場に残る)。記録された衝突は後の復旧・不在確認で消えず、完了もマーカー消化もしない(復旧で消せるのはdurability_unknownのみ)。試行hashと経過基準を1回だけ計算し、1,024件の削除の再生が約14.7秒から約0.4秒に。数値欄の不正文字列は検証エラーで拒否。退避後・削除前にOS再起動した場合は戻す操作が無く退避に残る点、隔離は経過時計なしでも壁時計期限のみで完了できる点、承認hashは監査用で照合しない点を設計に明記。合成テスト4件追加(修正前ビルドで全件失敗)。

**105-3 記録形式・状態遷移・容量計算のコミット前レビュー (2026-10-23 JST)**: 関連6ファイルを自己レビューし、中1・低2を修正。確認済みの削除/不確実性付き不在の末尾証跡が残っていても、完了記録前に承認期限が切れると新承認で終結できない点に、元の末尾event hashへ束縛した`terminal_absence_verified`を追加。現在の全位置の不在と新しいverify範囲・期限・prefixを照合するだけで、古い承認/削除を再実行せず、不確実性を成功へ昇格しない。正規の符号付き整数に見える`-0`の拒否、容量が非0なのに既存項目数0という矛盾の拒否も追加。合成9件を追加(修正前は正常復旧2件と境界2件の計4件が失敗)、正規の負mtimeと空の棚卸しは受け入れる対照も確認。専用117件成功。最終全体はNode 2,098成功・失敗0・既存skip2、Bookmap Java5クラス・Node2成功、build/diff検査成功。純粋な供給記録/容量見積もりの照合だけで、残る修正必須指摘なし。独立レビュー・ネイティブ/電源断/実機試験・本番の安全性検証は未実施。実データ記録/移動/削除・MCP登録・本番有効化・配布/pushなし。Dot PAUSED、設定全体hashと判定通知条件hashは作業開始時と一致、本番保存先は未作成。対象6ファイルのみをコミット対象とする。

**105-3 記録形式・状態遷移・容量計算の合成専用実装 (2026-10-23 JST)**: 接続設計と、経過時間が証明できない場合の削除保留への承認を受け、[slice Aの実装契約](NATIVE_BAR_EXECUTION_RECOVERY_DESIGN.md#slice-a-implementation-contract)を追加。`nativeBarTransactions.ts`に厳密なv2 intent/manifest/event/attempt/completionと供給隔離証跡のschema、純粋な状態replay、90日超の時計照合、最大容量の計算を実装。対象/役割/親/root/所有者/ACL/inode/内容hash/連鎖/新承認の範囲/10分の両時計期限を照合し、不正遷移・途中欠落・範囲拡大は拒否。古いpendingに新attemptの成功を後付けせず、unlink確認欠落は`absent_unconfirmed`と不確実性付き完了として保持し、markerの削除済み投影を発行しない。失敗1件で全対象の新規データ遷移を保留。容量は一時公開/coordination/復旧余裕を含むピークをBigIntで計算し、削除予定容量を控除せず、実際の空き容量予約とは区別。専用の純メモリ合成108件成功、全体Node 2,089成功・失敗0・既存skip2、Bookmap Java5クラス・Node2成功、build/diff検査成功。供給記録の整合確認に限り全結果`execution_available:false`。実OS証明/時計資格/承認bridge/実行用容量・公開計画との束縛/永続書込・復旧/ネイティブ接続は未実装で、実行可能な形式・権限とは主張しない。ネイティブ本体・MCP登録・本番有効化・実データの取得/記録/移動/削除は未実施。Dot PAUSED、設定全体hash `b72799629f5b8269efc7d5eb4ac85cebc91a7fb13e8ee98996e96add6dd488b1` と判定通知条件hash `79c4caab07dd0649c38982223990d1c6b3689b1b085a8fa5fa17f1f2295d48c7` は作業前と一致、本番保存先未作成。独立レビュー/ネイティブ試験の再実行/コミット/push/配布なし。次段階は別承認のネイティブ読取・資格検証から進める。

**105-3 実行・永続復旧への接続設計案 (2026-10-23 JST)**: 追加レビュー修正済みの`075ac5e`を基準に、[接続設計案](NATIVE_BAR_EXECUTION_RECOVERY_DESIGN.md)を追加。供給snapshot/照合専用計画を実行権限へ流用せず、ネイティブ棚卸し/birthtime/所有者・ACLと同一プロセスの新しい単発承認へ接続する案。既存の書き込みロック方式をdescriptor参照へ載せ、自分が作った正確な管理ファイルの差分だけを世代比較から区別する。上書きしないintent/manifest/event/attempt/completion、容量と読取/FD上限、中断箇所ごとの状態表、新承認による再開、unlink後の未確認を成功としない規則、完全なmarker一式のpurgeと削除済み投影を定義。marker自体は勝手に削除しない。旧版が新形式を無視する危険から、最初は旧版が拒否する新profileの合成fixtureのみ、既存v1の移行は別設計/承認とする。90経過日超の規則は維持し、起動を跨いで経過時間を証明できない場合にpurgeを保留する保守的な案を明記(未承認・未適用)。次は合意後に純粋なschema/状態reducer/容量計算の合成テストだけを進める段階案。今回は文書4件のみでコード/設定/依存/MCP登録/本番有効化/実データ取得・記録・移動・削除/コミット/pushなし。Dot停止・判定/通知条件不変を維持。

**105-3 分類・承認計画のコミット前レビュー (2026-10-23 JST)**: 対象8ファイルの自己レビューで、完了marker欠落の隔離が残っても無関係な計画を発行できる点と、処理中に証跡の10分期限を越えても発行/照合できる点を追加合成3件で再現し修正。隔離の復旧が必要な状態は全計画を保留し、最終時点でも証跡鮮度を再確認する。生存確認の線形探索内で所有者hashを毎回計算していたため、取得回ごとのhash索引へ変更。256所有者/1,280証跡の合成ケースを追加し、同じ分類と稼働所有者の除外を維持、単独観測では約1,173msから約10ms(本番の性能保証ではない)。専用合成70件成功。純粋な供給証跡の分類/メモリ内の照合までで、実行権限なしの境界を維持。最終全体テストはNode 1,972成功・失敗0・既存skip2、Bookmap Java5クラス・Node2成功、build/diff検査成功。Dot PAUSED・設定全体hash/判定通知条件hashは作業前と一致、本番保存先は未作成。現在の合成専用・本番未接続の範囲で修正必須の指摘なし。ネイティブ本体未変更、実データの記録/移動/削除、新規MCP登録、本番有効化、Dot再開、条件変更は未実施。独立レビュー・今回のネイティブ51件/UBSan再実行は未実施。対象8ファイルだけをコミット対象とし、push/常用反映は行わない。

**105-3 候補分類の独立レビュー指摘の修正 (2026-10-23 JST)**: 7777f2eの独立レビューでは、確定済み・参照中・現在のロック等が隔離/削除候補になる経路は無かったが、指摘7件(中1・低5・情報1)を修正。未登録stageは名前の記録IDで受領票・保守・生存予約と照合し、書き込みロック/takeover・現在トークン・生存/不明の所有者がある間は旧形式確認の候補にしない(記録IDを持たないstageは保持のみ)。大文字小文字違いの保存先名は全体ブロッカー。ticketがclaimと食い違えば破損として全体ブロック、lock/takeoverの本文が名指す所有者は現在扱い。候補以外の項目は証跡を省いた簡潔な形と分類別件数で返し、隔離マーカーは操作単位で索引化(4,000マーカーで約4.2秒→約0.3秒)。削除計画はマーカーの全対象を含む必要があり、世代はコード単位順で並べ、NFCで同名になるパスは拒否。照合には承認後に取り直したスナップショットを必須化。時刻の整合確認と `maintenance-hold/` の不正名は未対応として契約に記載。合成テスト9件追加、既存テストは承認後スナップショットに合わせて更新(新規・更新の11件は修正前ビルドで失敗)。

**105-3 候補分類・承認計画の合成専用実装 (2026-10-23 JST)**: [契約と未実装境界](NATIVE_BAR_CLEANUP_PLANNING.md)。`nativeBarMaintenance.ts`に受領票/参照保護、作成証跡と終了確認付きの未確定capture/stage、終了coordination、未登録legacy確認、隔離後90経過日超の候補分類を追加。選択ID・対象/親/保存先/方針/世代を固定した単発10分(wall/単調時計)のメモリ内previewと、移動/削除権限を発行しない照合を実装。全結果`execution_available:false`。live/不明/作成証跡不足、壊れた正規受領票、親証跡の矛盾、別プロセスの参照、未完了保守、予定外の隔離ファイル、実体の更新時刻が新しい偽古日時刻、期限/改変/再利用/範囲拡大を拒否。legacyは移動先なしの確認専用。既存v1 schemaのみ共用化し、保存/本番保守拒否・server/index・ネイティブ基盤は変更しない。純メモリの合成テスト66件成功。永続予約/intent/event/復旧、FD棚卸し/birthtime/clock資格検証、既存ロック/移動・削除への統合、実行用容量予約・旧版互換・MCP登録/配布は未実装。実データの記録/移動/削除、本番有効化、Dot再開、判定/通知条件変更なし。全体再実行でNode 1,968成功・失敗0・既存skip2、Bookmap Java5クラス・Node2成功、build/diff検査成功。既存mode検査の静的テストは、純粋な供給POSIX証跡の検査を実stat読取と誤認して1件失敗したため、当該モジュールだけ依存先allowlistとIO呼出しなしを検査する境界へ修正し、全体再実行を通した。ネイティブ本体は未変更・今回の51件/UBSan再実行なし。Dot PAUSED、設定全体hash `b72799629f5b8269efc7d5eb4ac85cebc91a7fb13e8ee98996e96add6dd488b1`、条件hash `79c4caab07dd0649c38982223990d1c6b3689b1b085a8fa5fa17f1f2295d48c7` は開始時と一致、本番保存先未作成。独立レビュー・コミット/push・常用反映なし。

**105-3 再確認後の追加修正 (2026-10-23 JST)**: 3c18cd2の差分を同じ2名が再確認し、前回指摘の修正を確認(新規はLow以下)。同一ユーザーが正しいストア世代を計算して仕込んだ時計先行隔離の意図が、別の正常な記録を隔離できる点(合成のみ)を修正: 隔離の意図に含まれない保持中の記録がすべて承認時刻+60秒以内であることを要求し、再開previewに承認時刻だけが根拠である旨(`resume_basis`)を表示。全件を含む偽装は正当な中断と区別できず、人によるpreview確認が残る防御である旨を設計に明記。`ps` の出力に無いPIDは `ESRCH` の場合だけ終了扱い、自プロセス識別の読取失敗は次回再取得、ロック解放失敗の文言を実態に合わせた。未配布の75f4667で中断した剪定は受領書消失後に再開できない行き止まりを記載(実ストア無し)。ネットワーク共有のホームは非対応と明記。合成テスト4件追加(正しい世代での偽装拒否、既存保守ありの複数件中断再開、剪定境界ちょうどの足、本番モードでの保留中previewに計画なし)。

**105-3 再レビュー指摘の修正 (2026-10-23 JST)**: 80f36e3への独立再レビュー2件(ファイル安全性・同意/意味論)の指摘を修正。書き込みキュー/ロックの所有者ファイルに起動セッションとプロセス開始時刻の短いダイジェストを加え、PID再利用や別起動の残骸で記録が無期限に止まらないようにした(旧形式 `{pid,token}` とmacOSで同一秒内の再利用は従来どおり安全側で待機)。残骸は削除せず、statusで件数だけ報告。キュー外の生存所有者はロック待ち時間いっぱいまで待ち、解放失敗は確定済みの記録結果を隠さず併記する。ACL検査をディレクトリ単位の一括列挙(最大256件)と識別子キーのキャッシュに変え、走査中のファイルは親確認済みの末端だけを検査。合成の4,096件満杯ストアでstatus/history/prune previewが約122/68/61秒から約6秒になった(初回の列挙43回、以降0回)。中断した時計先行隔離は承認時刻基準で再開可能にし、再開時は承認時のストア世代の再現を必須化。未来時刻の承認でも範囲は広がらない。最後の期限確認をpayload公開前に移し、期限切れによる孤立payloadを防止。旧形式の剪定が混在してもretention_coverageの既知境界を保ち、剪定境界以後に開いた足はinitialと出現番号を維持する。本番では実行できない保守計画を発行せず、実行は計画の消費前に拒否。時計先行時の拒否文は待機を案内し、保守previewから記録専用の項目を除いた。外部ボリュームの保存先は、所有者無視マウントを検出できるまで拒否。side fileだけのルートは初期化未完了として扱い、policyのない証跡は名前付きで拒否。合成テスト13件を追加(修正前ビルドでは12件失敗、ACL拒否維持の1件は修正前でも成功)。全Node 1,900件中1,898成功・失敗0・skip2、buildと差分検査成功。孤立payload/キュー残骸の片付け、パス差替に安全な保守、F_FULLFSYNCは未対応。実データ操作・本番保存先作成・pushは行っていない。

**105-3 ネイティブ基盤のコミット前レビュー (2026-10-23 JST)**: ネイティブ本体/任意loader/build/test runnerと、依存する未コミットのアクセス・保守拒否・履歴投影・既存server説明を含む9ソースを自己レビュー。現在の合成専用・本番拒否境界で報告対象のセキュリティ不具合なし。一般レビューでは、負の数値を渡したutimesがNodeによって現在時刻へ置換され、負の時刻を検査していなかったテスト不備を発見。実mtimeが `-500000000ns` かを先に確認するテストで失敗を再現し、負のDate値へ修正。deny-only ACLの受入れと2行目のallow拒否、全体FD上限到達後の参照回収、0 byte/1 MiB境界の4件を追加し、専用合成51件が通常/UBSanとも成功。Clang静的解析も診断0。最終全体再実行はNode 1,885成功・失敗0・skip2、Bookmap Java5クラス・Node2成功、buildと差分検査成功。ネイティブ本体の修正は不要だった。独立レビュアー・ASan・電源断/全syscall故障・本番資格検証は未実施。実データ操作・新規MCP登録・本番有効化・Dot再開・判定/通知条件変更は行わない。Dot PAUSED・設定全体/条件hash不変、本番保存先未作成を再確認。コミット対象は関連17ファイルに限定し、常用反映・pushは行わない。

**105-3 ネイティブ基盤の初版・合成検証 (2026-10-23 JST)**: 設計方針と「検証済み隔離時刻から90経過日超で削除候補化」の承認を受け、[合成専用Node-API基盤](../native/native_bar_fs/README.md)を実装。本番ルートを受け付けないネイティブ側ゲート、保存先/祖先/親の参照固定、FDからの所有者/mode/ACL/ローカルAPFS検査、1 MiB以内の内容hashと同一性証跡、上書きしない専用領域への移動・移動後照合、検証済み保持先だけのunlink、途中状態、wall/単調時計の期限、参照数上限と終了時の解放を追加。最終照合直後の別inode差替えでも移動済みconflictを残して削除せず、移動直前の期限切れも拒否する。専用合成47件が通常/UBSanとも成功。親/保持先のリンク差替え先にも同名の被害対象を置いて不変を確認し、明示/継承ACL、ハードリンク/FIFO/過大ファイル、宛先衝突、実プロセスkill、GC後のFD/セッション0と内容保持を検証。既存全Node 1,885成功・失敗0・skip2、Bookmap Java5クラス・Node2成功、build/diff検査成功。通常のbuild/配布にネイティブビルドを追加せず、バイナリは配布対象外。**未完了**: 候補分類/producer予約/承認計画/永続intent・event/復旧/90日判定/既存ロックとの統合と本番資格検証。片付け全体の完了とはしない。本番保守のIO前拒否を維持し、新規MCP登録・常用反映・実データ取得/記録/移動/削除・コミット/pushなし。Dot PAUSED、設定全体と判定/通知条件hash一致、本番保存先未作成を再確認。独立レビュー・ASan/全syscall故障/電源断試験・他環境資格検証は未実施。

**105-3 残課題2点の設計案 (2026-10-23 JST)**: [安全な保守・未確定ファイルの片付け設計](NATIVE_BAR_MAINTENANCE_DESIGN.md)を追加。既存ロックと同じMCPプロセス内の任意Node-API補助で保存先/親ディレクトリの参照を固定し、対象を上書きしない移動・移動後照合・限定unlinkを行う案。片付けは隔離と完全削除を別承認に分離し、隔離後90経過日超を削除候補とする提案は実装前に合意が必要。mtime/PID/名前/intentだけを根拠にせず、稼働中・所有者不明・Finder/任意ファイル・不正受領票は除外。v1由来の未検証ファイルは通常計画へ混ぜず個別のlegacy確認とする。既存の確定記録90日規則、時計先行条件、判定・通知条件は不変。同一UIDの悪意あるプロセスまで隔離できるとは主張しない。親差替え・クラッシュ・偽intent・複数プロセス・履歴照合の合成試験と、ネイティブ依存/登録/配布/本番有効化の別ゲートを明記。今回は文書のみ。実装・依存追加・MCP登録・本番拒否解除・実データ取得/記録/移動/削除・コミット/pushなし。Dot PAUSED、設定全体/条件hash一致、本番保存先未作成を確認。

**105-3 追加レビューへの修正 (2026-10-22、主要修正検証済・本番保守保留)**: 後続レビューの指摘により、下記19:48時点の「修正必須事項は残っていない」は撤回する。終了PIDだけのロック回収と回収処理の順序付け、通常のside fileを確定受領票と誤認しない読取、prune後の原版番号不明/保持境界、macOS明示・継承ACLの安全側拒否を修正。UTC日付またぎ、wall-clock期限、空の初期化中断、保守IDの状態誤認、時間足操作の下見/destructiveHint、保存先の許可リスト、保守再開時の実証跡/時刻再検証も修正。追加16回帰テスト(複数実プロセス32回の合成クリティカル区間、ACL付与/継承、実証跡を細工した再開、チャートロック待機中のwall-clock期限切れ等を含む)。最終全Node 1,885成功・失敗0・skip2、Bookmap Java5クラス・Node2成功、build/diff検査成功。全体実行で見つかった共有一時ディレクトリのctime更新をACL変更と誤認する問題も修正し、変更中のACL検査結果はキャッシュしない。実相場は読まず、合成ファイルだけで再現/回帰検証。Dot PAUSED・設定/判定/通知条件不変。**残課題**: 親ディレクトリ差替えに耐えるdescriptor-anchored保守基盤と、未確定payload/staging/終了ロック情報の個別承認付き片付け。前者が未実装のため、本番prune/時計隔離の実行はIO前に拒否し、preview/説明に明示する。単なる再lstatで解決済みとはしない。実記録/削除・常用MCP反映・コミット/pushは未実施。

**105-3 保存しない実機比較・自己レビュー (2026-10-22 19:48 JST)**: 最終buildを共有チャートロック下で実CDPへ接続し、表示済みPEPPERSTONE:MXNJPY/OANDA:XAUUSDの15/60分4系列を各40確定足、順逆2通りで比較。製品選択器を使わないメモリ内の独立走査でOHLCV・次足根拠・選択範囲/履歴不足が一致し、文脈hashと仮想受領票によるfirst-seen/as-of投影も照合。仮想受領票は保存済みの可用性証明とは扱わない。OHLC・投影・受領票はファイル/ログへ保存せず、実記録/削除/隔離APIも呼ばず、本番保存先は未作成。各処理後と通常MCPの再読で元240分/日足・全Study ID・銘柄・選択ペインの完全一致、Replay停止を確認。レビューで、読取上限を越える次の記録/保守intentを公開できる境界、同値再観測時の最新受領票と次足根拠の不一致、不正UTF-8の同一視、保存区分に未対応の拡張年受入れを合成テストで再現・修正。5回帰テストを追加。全Node 1,869成功・失敗0・skip2、Bookmap Java5クラス・Node2成功、build/diff検査成功。修正必須事項は残っていない。Dot PAUSED、設定全体hash `b72799629f5b8269efc7d5eb4ac85cebc91a7fb13e8ee98996e96add6dd488b1`、条件hash `79c4caab07dd0649c38982223990d1c6b3689b1b085a8fa5fa17f1f2295d48c7` は不変。対象11ファイルのみコミット対象。push・常用MCP再起動・実データ永続化・独立レビュアーによるレビューは未実施。

**105-3 承認付きMCP登録・合成検証 (2026-10-22)**: ユーザーの別承認を受け、記録preview/実行、status、履歴/as-of、prune preview/実行、時計先行回復preview/実行の9入口を登録。テスト用MCPは132ツールを公開。新規MCP合成テスト16件で、読取/preview無操作、厳密な入力schema、raw OHLC/パス/対象拡大/承認不足の拒否、単発/期限/hash/プロセス束縛、保存→チャートのロック順、完全復元後だけの公開、Replay/手動変更/空系列/復元失敗/ロック競合、応答喪失後の元ID照会、記録許可と削除/隔離許可の分離を確認。チャートロック待機中の期限切れが取得へ進む点を合成テストで再現し、実アクセス直前にも単調時計で再検証するよう修正。新入口だけcompact JSONを使い、既存応答形式を維持。最終全Node 1,864成功・失敗0・skip2、Bookmap Java5クラス・Node2成功。build/diff検査成功。偽チャートと専用一時フォルダー以外への記録・削除なし、本番保存先も未作成。Dot PAUSED、設定全体/条件hash不変、105-1/105-2とindex未変更。コミット・push・常用MCP再起動・実機比較・本番記録/保守・定期分析への接続は未実施。

**105-3 基盤検証 (2026-10-22)**: 新規合成テスト29件成功、Windows専用の保存拒否確認1件はPOSIX環境のためskip。全Node 1,848成功・失敗0・skip2(既存1とWindows専用1)、Bookmap Java5クラス・Node2成功、buildとdiff検査成功。偽CDPとテスト専用一時フォルダーだけを使用し、実チャート取得・本番保存先作成・実記録/削除・配信・研究ジャーナル変更・コミットは未実施。実記録/削除を呼べるMCP入口の登録は承認ゲートで保留し、server/indexと既存123ツールは変更なし。DotはPAUSED、設定全体hash `b72799629f5b8269efc7d5eb4ac85cebc91a7fb13e8ee98996e96add6dd488b1` と条件hash `79c4caab07dd0649c38982223990d1c6b3689b1b085a8fa5fa17f1f2295d48c7` は不変。登録有効化・実機比較・実記録・個別保守・Dot接続はそれぞれ別判断とする。

MXNJPY・XAUUSDの毎時分析で確認した運用課題。判定・通知条件の変更、閾値最適化、利益の評価は対象外。Dotは停止したまま開発する。

| ID | 優先度 | 状態 | 内容・受け入れ条件 |
|---|---|---|---|
| 105-1 | 高 | 実装・実機比較・差分レビュー済、未配布 | `get_closed_chart_snapshot`。表示済みの指定ペインだけを共通cutoffで取得し、元時間足と指定時間足の確定足サマリー・限定OHLC・別時刻の気配を返す。共有ロックを全体で保持し、全銘柄・時間足・Study ID・選択ペインの復元を再読検証。Replay・手動変更・復元失敗では証拠を採用せず停止。履歴追加・注文・指標・ジャーナル・配信への操作なし |
| 105-2 | 高 | 実装・実機比較・差分レビュー済、未配布 | `evaluate_fixed_scenario`。明示された固定close/帯条件を純関数で照合。帯内・境界同値・単発跨ぎ・連続確定足・時間足別ORを区別し、条件hash/版・元シナリオ・比較元と根拠足を保持。未指定条件・欠落・ライフサイクル優先順位を補わず、後から閾値を調整しない。取得・永続化・通知判断・Dotへの接続なし。[契約](FIXED_SCENARIO.md) |
| 105-3 | 中 | 分類/計画は合成専用、保守統合/本番保留、未配布 | ネイティブ足の実取得時刻・first-seen・観測訂正履歴。9入口登録済み、保存なし実機比較済み。終了ロック/side file/保持境界/ACL等を修正。descriptor-anchored基盤の合成51件・UBSan・Clang静的解析成功。[候補分類/メモリ内承認preview](NATIVE_BAR_CLEANUP_PLANNING.md)の合成70件成功、実行権限なし。永続予約/復旧/片付け統合は未完了。本番prune/隔離はIO前に拒否。新規片付けMCP登録・実データ永続化・Dot接続は未実施。[設計と実装境界](NATIVE_BAR_FIRST_SEEN_DESIGN.md) |
| 105-4 | 中 | 未着手 | 状態遷移・通知台帳。継続/追認と新規遷移を分け、イベントIDと配送結果を結合。成否不明は自動再送せず照合。Gmail配送は外側の連携が担当し、研究ジャーナルとは分離 |
| 105-5 | 中 | 未着手 | 品質契約の拡張。OHLC価格基準不明、lp_timeの意味、気配鮮度、履歴空白、復元結果を別項目化。異なる価格基準の小幅跨ぎを執行可能な突破としない。105-1では価格基準unknownと別取得時刻の明示まで実施 |

- **105-1 初版検証 (2026-10-21)**: 取得器11テストとMCP統合2テストを追加。2ペインの元時間足/指定時間足を共通cutoffで取得、確定OHLCの上限、未来/形成中足の除外、プレビュー無操作、厳密な配信元束縛、全ペインのStudy ID/銘柄/時間足/選択の手動変更拒否、読取失敗・復元失敗・readiness timeout・途中Replay・気配失敗/鮮度不足・気配取得中の構成変更を検証。MCPでは共有ロックが元時間足復元と気配取得まで保持されることを確認。ビルド成功、全Nodeテスト1,794成功・失敗0・既存スキップ1、Bookmap Java5クラス・Node2テスト成功。122ツール。実機比較・独立レビュー・常用MCPへの反映・コミット・公開は未実施。[契約](CLOSED_CHART_SNAPSHOT.md)。105-2以降と、定期分析/通知条件には未着手。

- **105-1 実機比較・差分レビュー (2026-10-21 23:16 JST)**: DotをPAUSEDのまま、一時メモリ内MCPから実CDPへ接続。PEPPERSTONE:MXNJPYの元240分と15/60分、OANDA:XAUUSDの元日足と15/60分の計6系列を共通cutoffで取得し、各299確定足のSMA20/50/200・RSI14・最終確定時刻と直近40本OHLCを、製品集約器を使わない独立計算で照合して一致。逆順の2ペイン・3本要求でも各2確定足を返し、履歴不足の指標をnull/partialとした。プレビューと誤配信元の拒否で無操作、気配の配信元・spread、両取得順で元の銘柄/時間足/Study ID/選択ペインへの完全復元を確認。証跡 `/private/tmp/closed-chart-snapshot-live-MhVFv3/report.json`。差分の自己レビューで、途中Replay取得例外がpartial扱いになる点と選択復元用の一時切替失敗で元時間足へ戻さない点を再現テストで確認し、例外時の証拠破棄とfinally復元を修正。初期Replay拒否を含む3テストを追加。同一銘柄の複数ペインでは気配symbolを重複排除する追加差分とMCP回帰テストも確認。最終版は取得器14・MCP統合3テスト、全Nodeテスト1,798成功・失敗0・既存スキップ1、Bookmap Java5クラス・Node2テスト成功。独立レビュー・常用MCP再起動・公開は行っていない。判定・通知条件を含むautomation.toml全体のSHA-256は作業前後で一致、状態PAUSEDを維持。

- **105-2 初版実装・検証 (2026-10-22)**: 純関数19・MCP統合2テストを追加。明示されたclose帯外条件だけを照合し、15/60分別OR、厳密な境界同値・帯内、単発/連続、比較元cutoff後だけの確定足、形成中/未来足除外、履歴欠落・休場未検証・窓不足、期限/否定条件の未指定、条件hashの順序安定性と変更拒否、以前の成立との分離、成立/否定の両方が観測された際の優先順位非推定を確認。5価格位置×上下方向×確認本数の3,750合成パターンを独立の有限列照合と比較して一致。自己レビューでUTC境界のcoverage確認と非整列バー受入れの不整合、および欠落区間を除外入力行数へ混ぜる問題を再現テストで確認・修正。初版はUTC整列15/60分の明示close帯条件に限定し、任意の文章・RSI・高安順序等を自動で条件化しない。非成立時にも最新のOHLC根拠を保持。一時STDIOの123ツール公開、合成入力の1時間足独立OR成立、hash固定後の条件変更拒否を、到達不能CDPを指定して確認。MCPテストは外部依存へのアクセス時にthrowし、チャート/ロック/気配/ジャーナルへアクセスしないことを検証。最終ビルド成功、全Node 1,819成功・失敗0・既存スキップ1、Bookmap Java5クラス・Node2成功。実相場のシナリオ評価・独立レビュー・コミット・push・常用MCP再起動は未実施。DotはPAUSEDで、判定・通知条件を含むautomation.toml全体のSHA-256は作業前後で一致。105-3/4のfirst-seen保存・状態/配信台帳や定期分析への接続は含めない。

- **105-2 実機比較・差分レビュー (2026-10-22 07:52 JST)**: 更新buildの一時STDIO MCPから実CDPへ接続し、表示済みPEPPERSTONE:MXNJPYとOANDA:XAUUSDの15/60分足4系列を各40確定足で取得。元時間足240分/日足も105-1が取得するが、105-2の照合には15/60分足だけを使った。事前の記述的観測帯8.541〜8.549/4,118〜4,123と確認本数(15分2本OR1時間1本)を固定し、検証用窓05:00〜07:52:47 JSTを照合。検証窓IDは過去の実分析IDとせず、結果を予測の成功や新規遷移・通知条件成立とは扱っていない。製品照合器をimportしない独立したスライディング窓計算で、10比較(両系列/片方だけ/末尾1本/30分前cutoffの各銘柄5ケース)の状態・位置別件数・連続数・最初/最後の根拠足・維持可否が一致。追加6ケースでhash不一致・復元未検証・価格基準不一致を評価不能として拒否した。XAUUSDの非標準間隔は補完せず、1時間足単独は評価不能、15分足の観測上の成立と窓全体の維持未確認を分離。MXNJPY気配はlp_timeが約416秒古くsnapshotはpartial/wait、XAUUSD気配はreadyだが、どちらの気配もclose帯照合に使っていない。全ペインの銘柄・時間足・Study ID・選択ペインの前後一致を一時MCPと常用MCPの再読で確認。証跡 `/private/tmp/fixed-scenario-live-PWO4o5/report.json` を0600で保存し読み戻し済。差分の自己レビューでは新たな修正必須の問題なし。独立レビュー・常用MCP再起動・通知・メール・ジャーナル記録は行わず、DotはPAUSEDかつautomation.toml全体のSHA-256一致を維持。

- **105-2 コミット前再検証 (2026-10-22)**: 最終buildで全Node 1,819成功・失敗0・既存スキップ1、Bookmap Java5クラス・Node2成功。git diff --check成功。実機比較後もDotのPAUSEDと設定ファイル全体のSHA-256一致を再確認。対象7ファイルだけをコミット対象とし、push・npm公開・常用MCP再起動・定期分析への接続は含めない。

- **105-3 保存・保持・承認の設計案 (2026-10-22)**: 既存COT/実質金利のfirst-seen保存とfsDurabilityを確認し、専用ローカルルート `~/.tradingview-mcp/native-bar-history/v1/`、初期対象2銘柄×15/60分×40本、90日を明示削除の候補とする方針、容量1 GiBで停止する案を作成。単発・期限付きplan/confirmとホスト側の人間承認を分離し、保存許可を削除/修復/継続記録へ流用しない。A→B→Aの観測版、内容hashと訂正の発生を区別し、retention後の証跡欠落・部分保存・再試行・as-ofの限界も記述。データ保存先の作成/実記録/削除・ツール実装・ジョブ/判定/通知条件の変更は行わない。設計への合意を、実記録開始の承認と解釈しない。
- **105-3 設計案への追記 (2026-10-22)**: 系列文脈idを実際に読む項目(銘柄情報・取引時間・刻み・チャート種類・調整・取得契約)に固定し、必須項目が欠けたら記録を拒む(未確認エポックを常態にしない、合成チャート種類は記録しない)。時計先行の回復(確認付きの隔離、再刻印なし)を初版に含める。計画は発行したMCPプロセスに束縛し、別プロセスでは `plan_not_found` で拒む。外部ボリューム(例: 0775の `/Volumes/<name>`)は祖先の権限で拒まれる旨を明記。MXNJPY・XAUUSDの銘柄・取引時間・刻みは実機で取得確認済み、チャート種類と調整の読取は既存ツールに無く実装で追加・確認が必要。

## #104 チャート分析の証拠と計算の統一 (2026-10-20)

MXNJPY 4時間足・XAUUSD 日足の実分析で確認。売買の優位性を追加する課題ではなく、観測時点と根拠を再現可能にする改善。

| ID | 優先度 | 状態 | 内容 |
|---|---|---|---|
| 104-1 | 高 | 実装・実機比較確認済、0.1.45 で配布 | `get_closed_mtf_summary`。各時間足のネイティブOHLCから指標を再計算し、共通の取得開始時点、最終確定足の始値時刻、次足による確認時刻、履歴件数、未確定・確認不能な末尾の除外を明示する。scannerの現在値は代用しない。時間足変更は確認後のみ、共有ロック・束縛検証・復元を既存処理で行う。日足・週足の確定に名目秒数は使わない |
| 104-2 | 高 | v1.2 休場識別・テスト・実機比較・独立レビュー済、0.1.45 で配布 | `get_ohlcv_key_levels`。OHLCから重要水準を固定ルールで抽出。スイング高安、接触・確認済み離反回数、最終接触時刻と参照窓を出所付きで返す。指標の水準がない場合にゼロ件で終わる問題を補う |
| 104-3 | 中 | v1実装・実機比較・独立レビュー済、0.1.45 で配布 | `get_moving_average_context`。実測済み10本SMAのStudy識別子・入力ID・Plot IDを対応付け、期間・方式・参照価格・表示状態・確定値・傾きを返す。任意の別Studyや内蔵EMA等は未対応として明示し、名前から推測しない |
| 104-4 | 中 | v1実装・テスト・MCP疎通・独立レビュー済、0.1.45 で配布 | `compute_cost_adjusted_risk_reward`。入力水準のbid/ask/mid/約定側価格基準を必須にし、spreadの二重計上を防止。入口/損切り/目標のslippage・往復feeを同一の明示価格単位で算出。負の純利益/RRも保持し、気配の鮮度・約定・優位性は主張しない |

- **104-4 再起動後の常用MCP確認 (2026-10-20 11:17 JST)**: 会話のMCPに新ツールが公開されていることを確認し、常用経路でlong/short×bid/ask/mid/executableの8合成ケースを照合した。entry=100、方向別stop=95/105、target=110/90、bid/ask=99.9/100.1、entry/stop/target slip=0.1/0.2/0.05、往復fee=0.04の条件で、各売買側価格とnet loss/profit/RRが期待値に一致。bid/ask/midは5.54/9.61/RR1.73465704、executableは5.34/9.81/RR1.83707865。追加5ケースでゼロ・負の純利益/RRの保持、executableで入力spreadを拡大しても結果不変、crossed quoteと方向不整合stopの拒否を確認。全件でcaller_supplied/鮮度未検証/candidateEligible falseを維持。合成入力だけの計算であり、実気配や実損益の評価ではない。チャート・気配・口座・研究ジャーナルを読まず、製品コード・設定変更なし。証跡 `/private/tmp/cost-adjusted-risk-reward-restarted-mcp-20261020.json`。コミット・公開は未実施。

104-4の初版契約: 入力したbid/ask・entry/stop/targetからの純粋な条件付きシナリオ計算。direction、価格基準(bid/ask/mid/既に売買側を反映したexecutable)、価格単位ラベル、入口/損切り/目標それぞれの不利slippage価格量と往復fee価格換算総額を必須にし、0も明示する。bid/ask/mid基準では全3水準を同じ参照側とし、一定と仮定したspreadを売買側へ変換して往復1回だけ計上。executableは入口/出口の各売買側価格が入力済みなのでspread追加0。損切り/目標は別シナリオで、それぞれ入口slipと該当出口slipと往復feeを1回負担する。net loss=gross risk+stop cost、net profit=gross reward-target cost、RR=net profit/net loss。ゼロ・負の純利益/RRを残し、損切り幅ゼロ、方向不整合、crossed quote、非正価格、負コスト、非有限値/計算overflowは拒否。未知のpip/lot/quantity/契約倍率/口座通貨換算は推測せず、価格単位だけを返す。caller quoteは時刻不明・鮮度未検証でstatus computedは計算完了のみ。実約定・broker注文/trigger規則・最大損失・期待収益・PF・優位性は意味しない。CDP/scanner/チャート/ロック/口座/注文/アラート/ジャーナルへアクセスせず、既存costModel/positionSize/tradePlanは変更しない。MCP121ツール。[シナリオ契約](COST_ADJUSTED_RISK_REWARD.md)。

- **104-4 実装・レビュー・検証 (2026-10-20)**: 純関数8・MCP統合2テストを追加。long/short×4基準の売買側価格、往復spread/feeの単一計上、executableでquoteを変えてもfill/RR不変、入口と該当出口だけのslippage帰属、コスト0とgross RRの一致、ゼロ/負の純利益とRR、未登録銘柄/非FXの価格単位計算、同一入力の決定性、ゼロ/負/非有限値・方向/基準/単位・crossed quote・非正fill/overflowの拒否を検証。schemaは価格基準/単位と全コストを必須にし、依存へのアクセス時にthrowするMCPテストでチャート/気配/ロック/ジャーナルを一度も読まないことを固定した。実装後の独立レビューは修正必須の指摘なし。レビュー側も独立のメモリ内変換で純関数8テストとMCPの正常8/拒否40ケースを確認。最終ビルド成功、全Nodeテスト1,781成功・失敗0・スキップ1、Java5クラスとNode2テスト成功。README121ツール・security review・専用契約文書を更新。
- **104-4 stdio MCP疎通 (2026-10-20 11:06 JST)**: 最新buildの一時stdio接続で121ツールを確認。CDP URLを利用不可のローカルポートへ向けた環境で、EURUSD long/bid、USDJPY short/ask、XAUUSD long/executableの3合成例を実行し、独立の期待net loss/profit/RRへ一致した。EURUSDは0.00536/0.00972/RR1.81343284、USDJPYは1.054/1.961/RR1.86053131、XAUUSDは20.8/39.7/RR1.90865385(すべてcaller指定の価格単位、実気配・通貨損益・実トレード結果ではない)。価格基準の省略も拒否。気配の鮮度は未検証・candidateEligible falseを維持し、チャート/口座/注文/研究ジャーナルへの操作なし。証跡 `/private/tmp/cost-adjusted-risk-reward-mcp-uBYtH3/report.json`。常用MCP再起動後の読込み・コミット・公開は未実施。

- **104-3 再起動後の常用MCP確認 (2026-10-20 10:40 JST)**: 会話のMCPに `get_moving_average_context` が公開されていることを確認し、一時stdio接続ではなく常用経路でMXNJPY 240分・XAUUSD日足を検証。全20本の期間/sourceを既存 `get_indicator_inputs` と照合し一致。MXNJPYのSMA #2は実設定10期間であることも確認。別取得のネイティブOHLCから、検算可能な7+6本の現在/前回値・傾き・次足による確認時刻を独立照合し一致した。500本要求に対する実ロード/確定数は394/393、300/299。長期線の未検算7本はpartial、3本指定では2確定足・全行partial、1,000本指定でも履歴は追加されず同じ値を返すことを両ペインで確認。誤時間足2件の拒否、前後の銘柄/時間足/active index/Study ID構成の完全一致を確認。チャート・設定・履歴・注文・アラート・研究ジャーナルへの変更なし。検証証跡 `/private/tmp/moving-average-context-restarted-mcp-20261020.json`。製品コード変更なし、コミット・公開は未実施。

104-3の初版契約: 現チャートのSimple Moving Averagesを実測し、公開Studyの完全meta IDと20入力・20plotの署名を固定する。各SMAの期間/参照価格を入力IDで、値をPlot IDとネイティブ足の厳密な始値時刻で対応付ける。方式はこのadapterのSMAのみで、同名の別Pineや未確認の内蔵SMA/EMA/WMAへ推測で広げない。全10本を表示状態と共に返し、最新の次足確認済み足とその直前足の値・差分・bps・経過秒を明示する。傾きは時間当たりの変化率ではなく、休場を含む隣接観測差分。両値をロード済みOHLCから検算し、不一致なら値/傾きをnull、長期線の履歴不足は観測値を残してpartial。外部指標source・不明/非ゼロoffset・Studyエラー・時刻欠落も代替値を作らない。取得前後の銘柄/時間足/Study集合/設定とReplayを共有ロック内で検証し、変化なら結果を破棄する。公開入力in_0〜in_19だけを許可し、未知IDの値はCDPへシリアライズする前に拒否する。チャート/履歴/指標/注文/アラート/ジャーナルは変更しない。MCP120ツール。履歴非改訂や任意のUI操作に対する原子的取得は保証せず、未知Studyはunmappedとして残す。[対応付け契約](MOVING_AVERAGE_CONTEXT.md)。

- **104-3 実装・レビュー・検証 (2026-10-20)**: 純関数/取得器9・低レベルVM2・MCP統合2テストを追加。同名別Study、署名/設定/ペイン/配信元/時間足の不一致、Replay、未知/非ゼロoffset、外部source、Studyエラー、厳密な時刻欠落、未来/未確定尾の不変性、7種類の参照価格、休場を跨ぐ傾きの経過秒、非有限値、履歴不足、空履歴、共有ロック、出力への生配列非混入を確認した。独立レビュー提案の20列(線/色)から10本への通し検証を追加し、逆順inputsと大きなcolorer値でも正しく対応することを固定。自己レビューで表示先がdata-windowのみでもpane可視と扱う点を修正前に再現し、Paneビット1とUInt32マスクで修正。文書を含む独立再レビューで既知内部IDの除外だけでは入力allowlistを保証しないと指摘され、未知入力値がCDPを跨ぐテストを修正前に落として、公開20入力だけを許可する実装へ補強した。最終再レビューは新規指摘なし。最終ビルド成功、全Nodeテスト1,771成功・失敗0・スキップ1、Java5クラスとNode2テスト成功。
- **104-3 読み取り専用の実機比較 (2026-10-20 10:08 JST)**: 最新buildへの一時stdio MCP接続で120ツールを確認。PEPPERSTONE:MXNJPY 4時間足394ロード/393確定足、OANDA:XAUUSD日足300ロード/299確定足で各10本の設定を取得。全20本の期間・参照価格を既存の別入力取得APIで照合し一致、履歴が足りるMXNJPY7本・XAUUSD6本は製品集約器をimportしない別計算で現在/前回SMA値・傾きを照合して一致した。MXNJPYの400/500/600、XAUUSDの300/400/500/600期間線は観測値を保持しつつ検算不可でpartial。誤時間足の拒否2件、取得前後のチャート構成完全一致を確認。チャート/指標/時間足変更・履歴追加・注文/アラート操作・研究ジャーナル書込みなし。証跡 `/private/tmp/moving-average-context-live-0Wq4Wm/report.json`。常用MCPの再起動・コミット・公開は別途。

104-1の境界: ロード済み履歴だけを使用し、不足はnull/partial。合成足・穴埋め・Pineへの依存・売買推奨・注文・ジャーナル記録は行わない。次足のない最新足は休場中でも保守的に除外する。計算値は履歴窓と初期化方法を固定して開示し、TradingView内蔵値との一致を主張しない。実装後に数式・因果性・復元失敗・MCP配線をテストし、独立レビューを実施する。

104-2の固定規則(v1.2): 対象は指定ペインのロード済みネイティブ足のみ、既定500本・上限1,000本。104-1と同じ次足による確定境界・足間隔検査を再利用する。左右3本すべてより厳密に高い/低い足をスイングとし、同値の高安は採用しない。右側3本目の次足が開いた時刻から既知とする。確認順で既存の最も近い基点へ5bps以内を統合し、同距離は古い基点を優先。価格は最初の基点から動かさず、統合の連鎖による拡大や過去の接触判定の書き換えを防ぐ。接触帯は基点±5bps(0.05%でありpipsではない)。基点の確認後に始まる確定足だけを集計し、連続接触は1回。接触前の終値が帯外で、接触終了後の非接触足が同じ側へ離れたときだけ確認済み離反に数える。反対側への通過・継続中接触・接近方向不明は分離する。

104-2の休場識別(v1.2): 対象の配信元付き完全銘柄・時間足・ペインに束縛した `symbolInfo` のsession/timezone/session_holidays/corrections/選択subsessionを、OHLC取得前後で検証する。宣言された取引時間から期待足を列挙し、両端の足がグリッドと一致し間に期待足がなければ予定休場。期待足が存在すれば期待取引足の欠落、メタデータ未提供・未対応構文・時刻境界不明なら判定不能とする。明示された日付指定休日・短縮/再開correctionを使い、汎用の国別祝日を当てはめない。日足・週足も既存足すべてに一致するセッション始値/UTC取引日刻印のいずれかを検証し、v1.1の無条件なカレンダー足ギャップ許可を除去。欠落・判定不能を跨ぐスイング窓は全時間足で除外しpartial。予定休場はスイング窓を残すが、全時間足で長い壁時計ギャップ時の接触リセットを維持し、休場越しの離反・流動性持続は推測しない。出所hash・tzdata・休日情報提供有無・分類件数と限定診断を返す。カレンダー展開は8,000日・20,000日付別セッション窓・50,000期待足、診断詳細は50区間。窓予算は境界時刻変換前に検査し、通常窓の診断も計上する。日付指定変更を先に適用し、使わない通常時刻のDST曖昧性では実際の営業時間を棄却しない。供給元に未記載の休日や無約定も「期待足の欠落」になり得るため、これをベンダー障害と断定しない。詳細は [セッションカレンダー契約](TRADING_SESSION_CALENDAR.md)。

104-2の境界: 参照価格は最終確定終値でありリアルタイムの気配ではない。水準ごとの元スイング・既知時刻・集計開始/終了・最終接触足始値/確認時刻、全候補/範囲内/上限後の件数を返す。順位は距離順で強さではない。`get_key_levels` の指標由来水準を置換・混在しない。チャート変更、履歴追加、描画、約定・優位性・注文の偏りの推論、ジャーナル書込みは行わず `candidateEligible:false`。Replayや前後の束縛不一致は拒否する。取引所カレンダーの被覆・改訂履歴・任意の手動UI操作に対する原子的な読取りは保証しない。

- **104-2 セッション根拠の休場識別(v1.2、2026-10-20)**: 配信元のsession/timezone/休日/corrections/選択subsessionを読む内部APIと、期待足カレンダーを追加。新規MCPツールは増やさず既存119ツールのまま。実セッション形式を使った4時間足週末回帰が修正前に `source_pivots:0` で落ちることを確認し修正。休日指定あり/なしで同一空白を予定休場/期待足欠落へ分け、週末に加えて再開後の足も消えた場合は拒否する。DST前後51/53時間の週末、夜間セッションの取引日帰属、昼休み・曜日別短縮、correctionの休日優先・休日再開、D/W刻印の厳密一致、異配信元拒否、取得中メタデータ変更、未提供/不正/未対応形式の保守的拒否、上限をテスト。分類器13・水準抽出/取得器24・MCP統合7・低レベル取得VM1テスト。独立レビューで(1)使わない通常時刻のDST曖昧性が有効な日付変更を棄却、(2)週足集約が細分セッション展開の予算を迂回、の2点が見つかり、両方の失敗を修正前に再現して修正。日付指定を先に解決し、任意診断の未使用通常時刻だけが不明なら日付一覧を開示、実際の営業時間の曖昧性・予算例外は握り潰さない。境界変換前に日付別窓予算を課し、診断の試行も計上する。独立再レビューは新規不具合なし。提案された診断経路の予算超過・有効override自体の曖昧性も追加アサーションで固定。最終ビルド成功、全Nodeテスト1,758成功・失敗0・スキップ1、Java5クラスとNode2テストも成功。

- **104-2 v1.2 実機比較(2026-10-20 09:44 JST)**: 最新ローカルビルドを一時stdio MCP接続から読み取り専用検証。PEPPERSTONE:MXNJPY 4時間足は392確定足、宣言された休場13区間・期待足欠落0、従来除外91窓をすべて残し、スイング75・統合49・±3%内16水準、complete。OANDA:XAUUSD日足は299確定足、予定休場60・期待足欠落3、18窓を除外、スイング50・統合47・±3%内16水準、partial。OANDAは休日一覧未提供でcorrectionsも今回窓より古いため、取引日2025-12-25/2026-01-01/2026-04-03に相当する期待始値の空白を、休日ともベンダー欠損とも断定せず保持する。正規/狭い範囲/上限1/要求1,000本の8ケース、延べ69出力行を、製品カレンダー・抽出器をimportしない別実装(実測した各配信元の形式に限定したUTC毎時列挙とNY時刻判定、厳密高安比較・接触run分割)から照合して一致。分類件数・欠落例・出所hash・上限/範囲分母も一致。誤銘柄・誤時間足・1,001本・範囲0の4拒否、前後のチャート構成完全一致を確認。チャート変更・履歴追加・指標/注文/アラート操作・研究ジャーナル書込みなし。証跡 `/private/tmp/ohlcv-key-levels-live-WXGcQa/report.json` の実行コードhashも最終buildと一致。配信元が未提供の休日履歴の別途取得、未対応session履歴構文、常用MCP再起動後の読込み、コミット・公開は別途。

- **104-2 実装・検証 (2026-10-20)**: 抽出器・取得器20テスト、MCP統合4テストを追加。スイング確認直前/直後、同値高安、未確定・未来足の不変性、固定基点と非連鎖統合、上下対称の接触/離反/通過、混合出所、統合・接触幅の境界、同距離の古い基点優先、ギャップ、空履歴、範囲・上限の分母、数値異常、Replay・取得途中の束縛ずれ、共有ロック、生OHLC非混入を確認した。既存MTFの確定足抽出だけを再利用可能にし、読み取り専用のチャート検証APIは必要な型依存だけに狭めた。独立レビューは修正必須の指摘なし。追加提案された境界・安値側のテストと、混合出所の個別価格アサーションを補強。再レビューで各境界を実際に通ることを確認した。ビルド成功、全Node単体テスト1,737成功・失敗0・スキップ1、Bookmap Java5クラスとリプレイ用Node2テスト成功。READMEは119ツールへ更新、security reviewにも境界を記載。MCP再起動後の実機確認・コミット・公開は未実施。

- **104-2 実機で判明した修正 (2026-10-20 09:12 JST)**: v1は日足の通常の週末休場も日中足同様に扱い、XAUUSD日足299確定足の293判定窓を全除外していた(生OHLCの厳密な高安比較では53スイング)。これは安全性ではなく機能を無内容にする欠陥。回帰テストが修正前に `0 !== 1` で失敗することを確認後、規則を `ohlcv_swing_levels_v1.1` へ更新。日足・週足のスイングだけ観測済みネイティブ足の本数を使い、ギャップを跨ぐ窓数とpartialを明示する。通常休場か真の欠測かは区別できず、カレンダー被覆を保証しない。日中足の窓除外、全時間足の接触状態リセット・ギャップ越し離反の拒否は維持。通常休場、週足の欠測、確認時刻だけがギャップを跨ぐ場合、接触中/非接触への移行時のリセットを固定し、跨ぎ窓数も厳密件数で検証。抽出器22・MCP統合5テスト。独立再レビューは修正必須の指摘なし、追加された境界提案もテストで補強。最終ビルド成功、全Nodeテスト1,740成功・失敗0・スキップ1、Bookmap Java5クラスとNode2テスト成功。

- **104-2 読み取り専用のMCP実機照合 (2026-10-20 09:14 JST)**: この会話の公開ツール一覧には新ツールが未反映だったため、最新ローカルビルドの `build/index.js` へ一時的なstdio MCP接続を作成し、119ツールと新ツール登録を確認。実チャートのPEPPERSTONE:MXNJPY 4時間足・OANDA:XAUUSD日足で、既定500本、±0.2%/上限3、±3%/上限1、要求1,000本/上限100の計8ケースを実行。履歴追加はせず実ロード済み393/300本から392/299確定足、各末尾1本を除外した。既定の最終確定終値は8.594/4140.81、スイング54/53、統合後候補38/50、±3%内13/16水準。MXNJPYは91判定窓をギャップで除外、XAUUSD日足は293判定窓のギャップ跨ぎを明示して両方partial。延べ62出力行(同一水準の複数ケースを含む)の価格・統合元・既知時刻・接触/離反/通過回数・最終接触時刻等を、製品抽出器をimportしない別実装(厳密近傍比較と接触列のrun分割)で元OHLCから照合して一致。誤銘柄・誤時間足・1,001本・範囲0の4拒否、絞り込み前後と上限除外の件数、生OHLC非混入も確認。前後の全チャートコンテキスト(銘柄・時間足・active index・既存スタディID)は一致。履歴追加・描画・指標変更・注文/アラート操作・研究ジャーナル書込みなし。ローカル検証レポートは `/private/tmp/ohlcv-key-levels-live-7XIKJH/report.json`、修正前は `/private/tmp/ohlcv-key-levels-live-ZtcuAP/report.json` に保持。常用接続での新ツール一覧反映、コミット・公開は別途。

- **実装・検証 (2026-10-20)**: 固定指標はSMA20/50/200、EMA20、RSI14、ATR14。最大6時間足・各1,000本、既定300本。既存の同銘柄・同時間足ペインを再利用し、不足時間足は確認後に対象ペインだけ一時切替する。純関数・取得器14テスト、MCP経由3テストを追加。確定前/未来の値の不変性、日足・週足のDST/休場、履歴不足、束縛、復元失敗、Replay、ロック、応答への生OHLC非混入を検証した。独立レビューでReplay検知後にも次の切替へ進む問題を修正し、数式テストを非線形EMA・混合RSI・ギャップを含むATRの種と2回の再帰更新へ補強。独立再レビューは新規指摘なし。ビルド成功、全Node単体テスト1,707成功・失敗0・スキップ1、Bookmap Javaの5テストクラスとリプレイ用Nodeテスト2件も成功。README(118ツール)とsecurity reviewを更新。MCP再起動後の実機確認・コミット・公開は未実施。

- **追加レビューへの対応 (2026-10-20)**: 時間足の表示名だけ変わり古い足が残る経路を修正。このツールに限り、`setResolution`/`setSymbol` のdata-readyタイムアウト注記を拒み、取得もしない。さらに取得開始時点までのネイティブ足の最小間隔を検査(日中足は要求間隔と一致、日足は24時間±1時間、週足は7日±25時間)。これは補助検査であり銘柄・時間足の束縛や準備確認の代わりにはしない。DST・休場は許容するが、短縮セッションや疎な証拠は保守的に拒む場合がある。省略形の銘柄名は選択中ペインだけを基準に正式名へ解決し、以後はその配信元に完全束縛する。`.gitignore` はルートの `/playbook`・`/fxdata` にしてシンボリックリンクも除外し、`git check-ignore` で確認した。修正前に新規4テストの失敗を再現。独立レビューで戻し側もタイムアウトしたとき外側のno-op復元が準備未確認を消す問題が見つかり、追加の回帰テストで失敗を確認して修正した(変更種別ごとに未確認状態を保持し、解消しなければ停止・統計破棄)。独立再レビューは新規指摘なし。最終の純関数・取得器19テスト、MCP経由4テスト、全Node単体テスト1,713成功・失敗0・スキップ1。実機の時間足切替と内蔵EMA/RSI/ATRとの突き合わせは未実施。

- **再接続後のMCP実機確認 (2026-10-20 08:38 JST)**: 変更なしでMXNJPY 4時間足とXAUUSD日足を取得し、双方complete・300本中299本が確定足、末尾1本を除外。省略形 `MXNJPY` が選択中の `PEPPERSTONE:MXNJPY` に解決されることと、4時間足以外の取得が確認なしでは `confirmation_required` になることを確認した。利用者の承認後、同銘柄の15分・1時間・4時間・日足を `confirm=true` で取得。共通cutoff `2026-10-19T23:38:20.720Z`、4時間足すべてcomplete、各299確定足、最小間隔は900/3600/14400/86400秒、quality issueなし、`chart_restored:true`。終了後のチャートコンテキスト全体(銘柄・時間足・active index・スタディID)が実行前と一致した。注文・アラートは変更していない。既存SMAの入力が20/200・closeであることを確認し、双方の最終確定足の同一時刻でツール値と照合した(4比較、最大絶対差1.82e-12、許容1e-10)。**内蔵EMA/RSI/ATRとの比較は指標が未配置のため未実施**。これは経路・計算値の検証であり、売買の優位性を検証したものではない。

- **内蔵EMA/RSI/ATRとの実機比較 (2026-10-20 08:44 JST)**: 利用者の依頼を受け、共有チャートロック下でMXNJPY 4時間足・XAUUSD 日足へTradingViewの内蔵指標を1本ずつ追加し、作成IDで入力・プロットを拘束して照合した。EMA20/close、RSI14/close、ATR14/RMAを実際の入力から確認し、同一時刻の最終確定足で比較。ロード済み履歴が4時間足391本・日足300本だったため、それぞれ表示範囲を変えない履歴取得で1,000本追加し、300/600/1,000本窓(確定足299/599/999本)を再計算した。事前許容値は通常窓 `max(1e-10, abs(native)*1e-8)`、1,000本窓は絶対差1e-10。6組×3窓の18比較は全て通常許容内で、1,000本窓は全6組が厳格許容内。300本窓の最大絶対差はEMA 1.37e-11、RSI 6.21e-9、ATR 8.56e-10。600/1,000本窓では全指標の最大絶対差1.43e-14となった。初期化・履歴窓の差があるため「常に内蔵値と同一」という契約には変えない。検証用指標は成功・失敗時とも作成したIDだけを削除し、最後に銘柄・時間足・active index・既存スタディIDの全体が実行前と一致することを再確認。追加ロードした履歴は保持している。注文・アラート・既存指標の設定は変更していない。測定値だけの比較であり、優位性・約定・全銘柄全時間足への一般化は検証していない。

## 完了済み(2026-07-08)

- ✅ **#1 ISO時刻 + 未確定バーフラグ** — `timeIso` 併記、最終バーの `forming` ヒューリスティック(分/S/D/W/M対応)
- ✅ **#2 マルチタイムフレーム** — `get_mtf_overview`(案A採用: スキャナーの `FIELD|TIMEFRAME` サフィックス。チャート非干渉、最大50カラム)
- ✅ **#3 チャート単位スクリーンショット** — `get_chart_screenshot` に `chart_index` 追加(`.chart-container` の矩形 + CDP `clip`、devicePixelRatio でRetina解像度)
- ✅ **#4 set_symbol 後のデータ有無検証** — 切替後にバー0本なら reject、結果に `bars` 数を含める(set_timeframe も同様)
- ✅ **#5 キーレベル集約** — `get_key_levels`(現在価格±N%のプロット値・水平ライン・ボックス端・ラベルを出所付きで統合。`is_price_study` でオシレーターを除外し RSI 値等の誤検出を防止)
- ✅ **#6 経済カレンダー** — `get_economic_events`(economic-calendar.tradingview.com、認証不要 GET。国・重要度・期間フィルタ、comment 等の冗長フィールドは除去)
- ✅ **#9 インジケーター内テーブルの読み取り** — `get_indicator_tables`(dwgtables/dwgtablecells からセルテキストを `grid[row][column]` で復元。tablecells はストアのネストが他と異なる点に対応)
- ✅ **#10 Pine ソース読み取り** — `list_pine_scripts`(saved 一覧+チャート上スタディとの pineId 突合 `usedBy`)/ `get_pine_source`(`USER;` ID 限定でソース原文)。PDCA の Plan 工程
- ✅ **#8 リプレイ/バックテスト連携** — `run_backtest`/`get_strategy_report`に加え、状態確認、confirm付き開始、有限ステップ、confirm付き終了を実装。Replay Tradingとautoplayは非公開。リプレイ中の`get_trade_decision_context`は過去チャートとリアルタイム執行証拠の混在を防いでfail closed
- ✅ **#11 Pine ソース保存+チャート反映** — `save_pine_script`(初の書き込み系。confirm なしはドライラン、新規 or 新バージョンのみの非破壊設計、旧バージョンは `get_pine_source(pine_id, version)` で復元可)/ `add_pine_to_chart`(追加のみ、削除はしない)。**PDCA の Act 工程 — ループ完成**
- ✅ **#15 分析結果のチャート反映** — `get_analysis_overlay_template`(固定・監査可能な汎用Pine)/`apply_analysis_overlay`(銘柄・時間足・専用入力契約を照合、confirm付き反映、入力+描画の読み戻し検証)。分析時刻・期限を固定し、期限切れは`EXPIRED`表示。注文・アラートとは非接続
- ✅ **#16 分析オーバーレイのライフサイクル管理** — `ensure_analysis_overlay`(現行版再利用/未配置追加/旧版の14入力移行→検証→旧版削除、失敗時ロールバック)/`remove_owned_study`(`USER;` Pine ID+hidden pineId+chart照合、confirm必須)。`list_pine_scripts.usedBy`へ配置版`version`を追加
- ✅ **#17 分析オーバーレイの状態確認** — `get_analysis_overlay_status`(配置・監査済みソース・14入力・期限・現在価格との位置関係・描画数を読み取り専用で検証)。現在値から過去の水準到達や到達順序は推定しない
- ✅ **#18 分析オーバーレイの事後評価** — `evaluate_analysis_overlay_outcome`(分析時刻後のロード済み確定OHLCだけを時系列評価。Entry→任意Confirmation後のTarget/Stop初回到達を判定し、同一足・ギャップ・履歴不足は`ambiguous`/`incomplete`)
- ✅ **#19 事後評価の評価用時間足分離** — `evaluation_timeframe`指定時に対象チャートだけを一時切替し、OHLC証拠のsymbol・resolution・バー有無を検証して元時間足へ復元。復元失敗は`chartState`へ明示し、競合するチャート操作を直列化
- ✅ **#20 分析ジャーナル** — apply確定時の分析定義と明示指定された事後評価を安全なローカルJSONLへ記録。ID/定義衝突と状態逆行を防ぎ、履歴参照・銘柄/bias別の確信度較正を提供
- ✅ **#21 分析オーバーレイの銘柄・時間足バインド** — 18入力版へ更新し、保存されたsymbol/timeframeと現在チャートの不一致をstatus・事後評価でfail-closedに検出
- ✅ **#22 トレード計画の事前検証** — `validate_trade_plan`で方向、水準、期限、証拠鮮度、イベント停止、コスト控除後RRを副作用なしで検証
- ✅ **#23 意思決定コンテキスト統合** — `get_trade_decision_context`でチャート、市場、マクロ、ポジショニング、執行証拠を同一snapshotへ拘束
- ✅ **#24 執行スナップショット** — `get_execution_snapshot`でbid/ask、spread、配信状態、価格更新を検証し、静止・遅延・crossed quoteをfail closed
- ✅ **#25 リスク基準ポジションサイズ** — `compute_position_size`でコスト・換算・数量刻みを含め、許容損失を超えないinstrument unitを切り下げ計算
- ✅ **#26 分析監視アラート** — `create_analysis_alerts`で監査済みオーバーレイから期限付き価格アラートをpreviewし、明示確認後に冪等作成・読み戻し検証・ジャーナル関連付け
- ✅ **#27 ジャーナル分析の一括事後評価** — `evaluate_due_analyses`で期限到来・非終端分析を選定し、指定チャートを分析ごとに切替・評価・記録・復元。個別失敗は継続し、復元失敗時だけ中止
- ✅ **#28 事後評価指標の拡張** — 評価時にentry midpoint基準の経路指標を保存し、`get_analysis_performance`で勝敗、gross/net R、MFE/MAE、到達時間を母集団・除外数付きで集計
- ✅ **#29 チャート指定操作の一般化** — `set_symbol`/`set_timeframe`へ`chart_index`を追加し、変更・読み戻し・ロールバックを共通トランザクションへ集約。#27の一時切替も同じ実装へ統一
- ✅ **#30 CI品質・依存脆弱性ゲート** — GitHub Actionsでサポート中のNode 22/24をテストし、high以上の`npm audit`検出を拒否。ActionsはコミットSHA固定、権限はcontents read限定

## 優先度: 高

### #1 OHLCV応答の可読性向上(ISO時刻 + 未確定バーのフラグ)✅ 完了

- **課題**: `get_ohlcv` / `get_indicator_values` の時刻が UNIX 秒のみで、AI が毎回変換を要する。また最終バーが形成途中(セッション開始直後で出来高極小など)でも確定足と区別できず、誤読リスクがある(実際に誤読しかけた)
- **案**: 各バーに `timeIso`(UTC ISO8601)を併記し、最終バーが未確定の場合 `forming: true` を付与。判定は「シンボルの取引セッション中かつ最新バー」または資産クラス別のバー間隔ヒューリスティック
- **規模**: 小(式の変更のみ)。既存テストの期待値更新が必要

### #2 マルチタイムフレーム分析(`get_mtf_overview`)✅ 完了

- **課題**: 「日足で環境認識 → 4H/1H でタイミング」という基本の型が実行できない。現状は `set_timeframe` でユーザーのチャートを実際に切り替えるしかなく、画面が動き、往復も遅い
- **案A(推奨・軽量)**: スキャナー API のカラム名は `RSI|240` / `EMA20|60` のように時間足サフィックスを受け付ける。これを使い、チャートに触れずに複数時間足の主要指標(RSI・MA・Recommend.All 等)を1回で返す `get_mtf_overview` を追加
- **案B(重量)**: 「時間足切替 → OHLCV取得 → 復元」を1ツールに固めた複合ツール。フル OHLCV が必要な場合のみ。ユーザーのチャートが一瞬動く副作用は残る
- **規模**: 案Aは中(scanner.ts 拡張+ツール1本)。案Bは中〜大(復元の堅牢性設計が必要)

### #3 チャート単位のスクリーンショット ✅ 完了

- **課題**: スクリーンショットが全ウィンドウ固定のため、マルチチャートレイアウトでは1チャートあたりの解像度が下がり、ウォッチリスト等の無関係な領域もトークンを消費する
- **案**: `get_chart_screenshot` に `chart_index` パラメータを追加。チャートペインの DOM 要素から `getBoundingClientRect` を取り、CDP `Page.captureScreenshot` の `clip` に渡す
- **規模**: 小〜中(ペイン矩形の特定がポイント)

### #4 `set_symbol` 後のデータ有無検証 ✅ 完了

- **課題**: 2026-07-08 の統合スモークで、存在しない想定の `ZZZINVALIDXYZ123` を `set_symbol` すると、`chart.symbol()` は `ZZZINVALIDXYZ123` へ変わり `changed: true` で返る一方、直後の `get_ohlcv(3)` は `count: 0` だった。現在の成功判定は「表示シンボル名が requested と一致するか」だけなので、データ未ロード/無効シンボル状態を成功扱いできる
- **案**: `set_symbol` の完了時に `mainSeries().bars()._items.length > 0` などを確認し、バーが 0 本なら reject または `{ changed: true, dataReady: false, bars: 0 }` を返す。`set_timeframe` も同様に切替後のバー有無を確認すると安全
- **規模**: 小〜中。TradingView 側が銘柄検索中/ロード中の一時状態を返す場合があるため、短いポーリングとエラー文言の調整が必要

## 優先度: 中

### #5 キーレベル集約(`get_key_levels`)✅ 完了

- **課題**: 実分析では SMC プロット値・BushidoScalp の S/R・描画ライン(3ツールの出力)を手動で統合してレベル表を作った。毎回同じ後処理になる
- **案**: 現在価格から ±N%(デフォルト 3% 程度)にある有効レベルを、出所(インジケーター名・プロット名/ラベルテキスト)付きで1つの表に統合して返す。`get_indicator_values` + `get_indicator_graphics` の内部合成
- **規模**: 中。「有効(未ブレイク)」判定の定義が論点

### #6 経済カレンダー(`get_economic_events`)✅ 完了

- **課題**: テクニカル分析の結論(例: サポート攻防)が直後の重要指標で無効化され得るが、ファンダメンタルズの文脈が一切見えない
- **案**: TradingView の経済カレンダー API(認証不要)から、通貨・重要度・期間でフィルタしたイベントを返す。scanner.ts と同様の Node 直叩き+スキーマ検証
- **規模**: 中。エンドポイントの仕様調査から

## 構想: Pine スクリプト改修 PDCA(2026-07-08 探索済み)

「AI がソースを読む → 改修する → 保存する → チャートに適用する → バックテストを流す → 結果を読んで再改修」のループ。実現可能性の探索結果:

- ✅ **ソース取得は可能と確認済み**: Pine Editor が使う `pine-facade.tradingview.com` REST(アプリのセッションで認証)。`/pine-facade/list/?filter=saved` で自作スクリプト一覧(study/strategy の別・バージョン付き)、`/pine-facade/get/<pineId>/last` で Pine ソース原文(`//@version=5 ...`)が取れる
- チャート上のスタディが持つ `pineId`(`USER;<hash>`)と saved 一覧を突合すれば「表示中インジケーターのソース」を特定できる
- ❌ チャート側の隠し入力 `text` はコンパイル済み IL(難読化)であり原文ではない。保護スクリプト対策のフィルタは現状のまま維持する

### #10 Pine ソース読み取り(`list_pine_scripts` / `get_pine_source`)✅ 完了

- **案**: 読み取り専用 GET のみ。対象は自作(saved)スクリプトに限定 — 他者の保護/招待制スクリプトのソースには触れない(現行のリーク防止方針を維持)
- **規模**: 小〜中。PDCA の起点であり単体でも「AI にインジケーターをレビューさせる」用途で有用
- **セキュリティ**: 読み取り専用だが、ソース全文が AI コンテキストに載る点を security-review に明記

### #11 Pine ソース保存・チャート反映(書き込み系・確認フロー前提)✅ 完了

- **案**: pine-facade の保存系エンドポイントを探索の上、**非破壊原則**を必須とする — 既存スクリプトの上書きではなく新バージョン/別名ドラフトとして保存し、元にいつでも戻せること。`confirm: true` + ドライラン(diff 表示)+ 保存後の検証、という #7 と同じ3点セット
- チャートへの適用方法(pineId 指定での study 追加 API)は要探索 → Phase 6 で解決済みの記述子ルートを流用
- **規模**: 中〜大+セキュリティレビュー必須(書き込み系の方針変更)→ [security-review.md](security-review.md) 追補に記載

## 優先度: 低(要設計)

### #7 アラート作成(書き込み系・確認フロー前提) ✅ #26で限定実装

- **課題**: 分析の自然な帰結が「このレベルにアラートを張る」だが、書き込み系は方針として非公開
- **実装**: #26 `create_analysis_alerts`として、監査済み分析オーバーレイ由来のConfirmation/Invalidation/Target 1だけを対象に、`confirm:true`、dry-run、作成後readback、所有名、冪等性を実装した。汎用アラート作成、変更、再開、削除、Webhookは引き続き非公開

### #8 リプレイ/バックテスト連携 ✅ 完了

- **課題**: 波動カウント等の分析を過去時点で検証する手段がない
- **実装(2026-07-08)**: `run_backtest` + `get_strategy_report`。`createStudy({type:'pine', pineId, version:'last'})` で一時適用し、`backtestingStrategyApi` のレポートを整形して返す(削除後の残留レポートを誤って返さないゲート付き)。詳細は [phase6-findings.md](phase6-findings.md)
- **リプレイ実装(2026-07-20)**: `get_replay_status`、`start_chart_replay`、`step_chart_replay`、`stop_chart_replay`を追加。開始は過去ISO日時、active chartの期待symbol/timeframe、利用可能状態、`confirm:true`を要求する。ステップはautoplay停止中だけ1〜100本を許可し、各ステップ後の時刻前進を検証する。終了もdry-run/confirmと停止後readbackを行う
- **失敗と競合**: 開始途中の`selectDate`失敗またはタイムアウトでは`stopReplay`を試み、元エラーとcleanupエラーを両方保持する。意思決定スナップショットはチャート証拠の取得前後でreplay状態を二重確認し、途中でreplayが始まった場合は取得済みOHLC/キーレベルを破棄する
- **公式仕様との整合**: [TradingView Bar Replay](https://www.tradingview.com/support/solutions/43000712747-bar-replay-how-and-why-to-test-a-strategy-in-the-past/)は過去バーの手動Forwardとリアルタイム復帰を提供する一方、server-side alerts、orders、trading panel/quote listはリプレイ中もリアルタイムと説明している。このため`get_trade_decision_context`はリプレイtoolbarまたはsession稼働中にチャートOHLC/キーレベルを取得せず、`chart_replay_active`でblockedにする
- **非公開境界**: 実機`replayApi`で`buy`/`sell`/`closePosition`、autoplay、random/first date、replay resolution変更も確認したが公開しない。Replay Tradingは[通常のPaper Tradingとは別の過去データ取引モード](https://www.tradingview.com/support/solutions/43000691889-learn-to-trade-on-historical-data/)であり、本MCPの分析支援・非注文境界から外す
- **検証**: 状態WatchedValue正規化、日時・文脈・ステップ境界、入力文字列のJSON化、注文系API非生成、dry-run、confirm、開始失敗cleanup、途中replay開始時の証拠破棄を固定した。全284テストとTypeScriptビルドが成功。実機read-only statusと開始/終了dry-runでは`OANDA:USDJPY/240`、replay非稼働、チャート無変更を確認した

### #9 インジケーター内テーブルの読み取り(`dwgtables`)✅ 完了

- **課題**: Smart Money の右上サマリーテーブル等が読めない(Phase 5 で意図的にスコープ外)
- **案**: `dwgtablecells` からセルテキストを行列で復元
- **規模**: 小〜中

## 構想: 実運用PDCA(2026-07-09、RSI2平均回帰の実戦検証で判明)

BushidoScalp・Smart Money・新規RSI2平均回帰の3ストラテジーで多銘柄・多時間足のA/Bチューニングを実践した結果、**同じボイラープレート(生CDPで `chart.getStudyById(id).setInputValues()` / `backtestingStrategyApi().setStrategyInput()` を直接叩く使い捨てNode.jsスクリプト)を6回書く**羽目になった。パラメータを1つ変えて再計測する、というツール不在が最大のボトルネックだった。

### #12 `set_indicator_input`(入力値の書き込みツール)✅ 完了

- **課題**: `get_indicator_inputs` は読み取り専用。パラメータチューニング(OFAT検証等)のたびに、ソースを保存し直すか生CDPを叩く必要があった
- **実装(2026-07-09)**: `set_indicator_input(study_id, inputs, chart_index?)`。内部は `chart.getStudyById(studyId).setInputValues([{id, value}, ...])` の単一実装で **strategy・plain indicator の両方に同一APIで動作する**ことを実機確認済み(当初は strategy 用に `backtestingStrategyApi().setStrategyInput` が別途必要と想定していたが、汎用の `setInputValues` だけで strategy のバックテストレポートも正しく再計算されることを検証し、分岐不要と判明)
- **安全性**: `save_pine_script` と異なり Pine ソース/ライブラリへの永続化はない。ただしチャート上のスタディインスタンスの入力値はライブ状態として残り、復元するまで変更されたまま(TradingView のレイアウト自動保存の対象にもなり得る)。`set_symbol`/`set_timeframe` と同じ「操作系・confirm不要」クラス。Pine内部入力(`text`/`pineId`等)は書き込み拒否
- **レポート再計算の検知**: strategyのレポートオブジェクト同一性 + `studyApi.isLoading()` の両方を監視するデバウンス方式(`run_backtest`の残留レポート対策と同じ設計思想)。plain indicatorはレポートが無いため`isLoading()`側のみで検知
- **規模**: 中。テスト: ユニット94件・統合28件(strategy/indicator双方の実機ラウンドトリップ含む)

### #13 スタディ削除ツール ✅ 完了(2026-07-15)

- **課題**: `add_pine_to_chart` は方針どおり追加専用。検証用に追加したスタディの後片付けに生CDPの `removeEntity` を直接叩く必要があった
- **実装**: `remove_owned_study(pine_id, study_id, expected_symbol, expected_timeframe, chart_index?, confirm?)`。`list_pine_scripts.usedBy`の対応とStudy内部のhidden `pineId`を二重照合し、confirm後に1インスタンスだけ削除。5秒以内の消滅を読み戻し確認
- **追加用途**: `ensure_analysis_overlay`のトランザクション内部でも利用。新バージョンの入力移行・settle・読み戻し・配置バージョン確認が完了するまで旧版を消さず、失敗時は新規側を削除して旧版を保持

### #17 分析オーバーレイ状態確認 ✅ 完了(2026-07-15)

- **課題**: 反映後の分析が有効期限内か、現在価格がエントリー帯や各水準に対してどこにあるか、Pine描画が欠落していないかを再確認するには複数ツールの手作業による突合が必要だった
- **実装**: `get_analysis_overlay_status(pine_id, expected_symbol, expected_timeframe, chart_index?)`。対象チャートと自作Pineの配置を照合し、配置版ソースが固定テンプレートと完全一致する場合だけ14入力を解析する。初期入力は`unconfigured`、手動編集等による契約違反は`blocked`として価格判定へ進めない。構成済み分析では`active`/`expired`/`future`、現在価格との位置関係、Risk/Reward、期待描画数との一致を返す
- **判定境界**: 現在価格には取得時点の最新バー終値を用い、形成中かどうかを明示する。現在値がTargetやStopを越えていても、過去の到達事実や到達順序を証明しない。履歴ベースの約定・勝敗判定は別機能とする

### #18 分析オーバーレイ事後評価 ✅ 完了(2026-07-15)

- **実装**: `evaluate_analysis_overlay_outcome(pine_id, expected_symbol, expected_timeframe, chart_index?, count?)`。配置版Pineソースと14入力を再検証し、現在ロード済みOHLCを最大5,000本取得する。分析時刻を含む足と形成中足を除外し、Entryの後、設定時は後続足のConfirmationを待つ。確認前のInvalidationはシナリオ取消、有効化後はTarget 1対Stopの初回到達証拠を評価する。Targetはbullish厳密昇順/bearish厳密降順、StopはInvalidationより外側を入力契約で保証する
- **保守的ラベル**: TargetとStop、EntryとConfirmation、または有効化とTerminalが同一足なら順序を決めず`ambiguous`。直前終値から始値でTerminalを飛び越えた場合も約定を仮定せず`gap_across_terminal`。分析開始を履歴が覆わない場合、または分析時刻から期限までが除外対象の同一足内に収まり評価可能な確定足が0本の場合は`incomplete`とし、`load_more_history`または短い評価時間足を案内する
- **責務境界**: `evaluation_timeframe`未指定時は読み取り専用。指定時は対象チャートの時間足だけを一時変更して復元する。注文・約定・スリッページ・損益を計算せず、評価ログにも追記しない。必要な場合は既存Evaluation Pipelineが返却結果を明示的に記録する
- **時間足**: TradingViewの数字省略形式`D`/`W`を1日/1週として受理する。暦月`M`は月長が可変で期限境界を固定ミリ秒へ安全に変換できないため、30日近似せず`not_evaluable`を返す

## 構想: 分析オーバーレイの実運用改善(2026-07-16、#18の実機検証で判明)

USDJPY 4H の実分析(analyzedAt 12:35Z・期限 14:00Z)を `evaluate_analysis_overlay_outcome` で事後評価した際、分析窓85分に確定4H足が1本も入らず `incomplete` になった。正しい保守的挙動だが、実際の評価には手動で15分足へ切替→OHLCV取得→4Hへ復元の3ステップが必要だった。また、分析は上書き式のため過去分析(確信度の変遷・各シナリオの結末)がチャット履歴にしか残らず、事後評価を蓄積した検証ができない。

### #19 事後評価の評価用時間足分離 ✅ 完了(2026-07-16)

- **課題**: `evaluate_analysis_overlay_outcome` はオーバーレイが載っているチャートの時間足に縛られる。イベントドリブンな分析(期限が数時間先)では、チャート時間足より分析窓が短くなり、確定足ゼロで毎回 `incomplete` になる
- **実装**: `evaluation_timeframe`を追加し、指定時のみ「対象`chart_index`の時間足を一時切替→OHLCV取得→元の時間足へ復元」を1ツール内で行う。`expected_timeframe`はオーバーレイ検証対象、`evaluationTimeframe`は証拠解像度としてレスポンス上も分離した
- **安全性**: 切替後にチャートのsymbol/timeframeを再検証し、取得OHLCVについてもsymbol・resolution一致と1本以上のバーを要求する。失敗時も復元を試み、復元不能なら評価結果を保持したまま`chartState.restored: false`、現在時間足、エラー、`qualityIssues`を返す。主要チャート読み取り、`set_symbol`、`set_timeframe`、`run_backtest`、Pine追加、入力変更、分析オーバーレイ管理は同じプロセス内キューで直列化する

### #20 分析ジャーナル ✅ 完了(2026-07-16)

- **課題**: `apply_analysis_overlay` は上書き式で、過去の分析(確信度64%→55%への変遷等)とその結末が永続化されない。#18で結果(例: `expired_without_confirmation`)を判定できても、蓄積がなければ「確信度55%と言ったとき実際に何%当たるか」という較正検証ができない
- **実装**: `apply_analysis_overlay(confirm:true)`の入力読み戻し一致後に分析定義を専用JSONLへ自動記録。`evaluate_analysis_overlay_outcome(record:true)`でのみ評価結果を追記し、`get_analysis_journal`で分析別履歴、`get_analysis_calibration`で銘柄・bias別のBrier scoreと確信度帯別実現率を取得する
- **識別と単調性**: 人間可読な`analysisId`と内部UUIDの`event_id`を分離し、固定順序JSONのSHA-256で定義を拘束する。同じID・同じ定義は冪等、同じID・異なる定義は専用エラーで拒否して新しい`analysis_id`での再適用を案内する。評価は`evidenceThrough`を保持し、`complete`を後発の`ongoing`で置換しない。異なる`complete`ラベルは自動上書きせず衝突として拒否する
- **較正ラベル**: `target_before_stop`だけを正、`stop_before_target`だけを負とする。`ambiguous`、`incomplete`、未発動、確認前無効化、期限終了、neutral等は分母へ混ぜず、理由別の除外数を返す
- **保存と失敗分離**: 既定`~/.tradingview-mcp/analysis-journal.jsonl`、環境変数`TRADINGVIEW_MCP_ANALYSIS_JOURNAL_PATH`で変更可。ディレクトリ0700・ファイル0600、`O_NOFOLLOW`、所有者/サイズ/連番検証、fsync、プロセス間ロックを使用。60秒超かつ所有PID不在のstale lockだけをinode再照合後に回収し、その他のタイムアウトはロックパスを明示する。ジャーナル失敗で成功済みチャート反映をロールバックせず、`journal.recorded:false`と再試行情報を返す
- **見送り**: 複数シナリオ同時掲示(複数配置=ambiguous拒否の安全設計と衝突。両にらみは note と confidence で表現)、期限アラート・自動再評価(リクエスト駆動のMCPではなくエージェント側スケジュールの役割)

## 構想: AIのトレード判断支援を実運用化(2026-07-20、USDJPY実分析で判明)

USDJPY 4Hを実分析した際、チャート自体は`OANDA:USDJPY`だった一方、配置中の分析オーバーレイには過去のEURUSD分析IDとEURUSD価格水準が残っていた。呼び出し側で`expected_symbol`と`expected_timeframe`を指定しても、オーバーレイ入力自身が分析対象の銘柄・時間足を保持していないため、ソースと14入力の契約だけではこの取り違えを検出できない。また、MTF、キーレベル、イベント、COT、実質金利、執行コストを個別に取得・突合する手順と、反映前の分析案を売買ルールとして検証する手順がAI側に残っている。

安全境界として、以下は分析・監視・評価・計算に限定する。注文API、口座識別子、認証情報を取得・保存せず、発注・変更・決済を行わない。ライブ観測、過去のバックテスト、事後評価は出所と時点を分離し、過去成績を現在相場の証拠として扱わない。

### #21 分析オーバーレイの銘柄・時間足バインド ✅ 完了(2026-07-20)

- **課題**: オーバーレイ入力に分析対象symbol/timeframeがないため、EURUSD分析をUSDJPYチャートへ残した状態でも、固定Pineソースと既存入力が妥当なら`ready`/`trusted:true`になり得る。価格水準の桁や範囲による推測は銘柄横断で安全ではない
- **実装**: Pine入力契約の末尾へ`analysisSymbol`、`analysisTimeframe`、`snapshotId`、`strategyVersion`を追加して論理テンプレート版を`2.0`へ更新。`apply_analysis_overlay`で実チャートのsymbol/timeframeを保存し、任意のsnapshot ID・strategy versionとともに全18入力を読み戻す。`get_analysis_overlay_status`と`evaluate_analysis_overlay_outcome`は保存文脈を現在チャートと再照合し、不一致を`status: "stale_context"`、`trusted:false`として市場読取り・時間足切替・評価・記録へ進めない
- **移行**: 旧`in_0`〜`in_13`のIDを維持したまま4入力を末尾追加。旧14入力版の`ensure_analysis_overlay`プレビューは`contextBindingRequired:true`と警告を返し、`confirm:true`後だけ旧分析を現在の検証済みsymbol/timeframeへ拘束する。追加・18入力移行・settle・読み戻し・配置版確認が成功してから旧Studyを削除し、失敗時は従来どおり新規側をロールバックする
- **検証**: EURUSDに拘束された分析をUSDJPYチャートでstatus確認・事後評価する公開MCPテストを追加し、いずれも市場データを読まずfail-closedになることを固定。`4H`と`240`は同一時間足として受理し、snapshot ID・strategy versionはジャーナルの定義hashへ含める
- **実機検証(2026-07-20)**: 監査済みテンプレートをTradingView Pine保存版`3.0`としてコンパイル警告なしで非破壊保存し、USDJPY 4Hへ新版Studyを追加。18入力の読み戻し、再計算settle、描画数、ジャーナル記録を確認してから旧`2.0` Studyだけを削除した。USDJPYでは`ready`/`trusted:true`、一時的にEURUSDへ切り替えるとstatusは`stale_context`/`trusted:false`、事後評価は`not_evaluable`となり、OHLC取得・評価時間足切替へ進まないことを確認後、USDJPY 4Hへ復元した

### #22 分析案の事前検証(`validate_trade_plan`) ✅ 完了(2026-07-20)

- **課題**: `apply_analysis_overlay`にも入力契約検証はあるが、重要イベント、データ鮮度、現在価格による水準通過、コスト控除後RRなど、反映可否に必要な判断が複数ツールとAI推論へ分散している
- **実装**: チャートを書き換えない純粋な検証ツールを追加。既存オーバーレイ契約を再利用してbiasとConfirmation/Invalidation/Stop/Targetsの方向整合、Target単調性、分析時刻・期限を検証し、契約違反もMCPエラーではなく構造化された`blocked`へ変換する
- **鮮度と水準**: 必須の`current_price`と`market_observed_at`を受け取り、既定60秒を超えた証拠、未来時刻、観測時点ですでにConfirmation/Invalidation/Stopへ到達済みの案を拒否する。Entry通過後かつConfirmation前は履歴上の通過を推測せず`warning`に留める
- **コストとイベント**: `estimated_round_trip_cost_price`を銘柄価格単位の往復コストとして、Target 1の純報酬から控除しStopリスクへ加算したnet RRを算出する。重要度閾値と前後の停止分数を指定できるイベント配列を検査し、該当時間内は`event_blackout_active`で拒否する
- **出力と安全境界**: `status: "valid" | "warning" | "blocked"`、個別コード・修正候補付き`issues`、gross/net RR、使用証拠と計算前提を返す。渡された証拠を現在値で補完せず、TradingView、Pine、アラート、注文、ジャーナルへアクセスも書き込みもしない
- **検証**: 公開MCP経路で正常案、bearishのStop方向違反、非単調Target、期限切れ、stale証拠、重要指標停止時間、Confirmation通過、コスト控除後RR不足、Entry通過warningを固定。ツール総数を41として完全一致テストへ追加した

### #23 トレード判断コンテキスト統合(`get_trade_decision_context`) ✅ 完了(2026-07-20)

- **課題**: 1回の分析に`get_market_snapshot`、`get_key_levels`、`get_positioning_context`、`get_real_yield_context`、執行コスト関連を個別呼び出しし、取得時刻と欠落状態をAI側で突合する必要がある
- **実装**: 既存`get_market_snapshot`の生成処理を再利用可能な`marketSnapshot.ts`へ抽出し、従来レスポンスを維持したまま統合ツールの基盤にした。対象チャートのsymbol/timeframeを拘束し、確定足と形成中足、キーレベル、元市場スナップショット、COT、米実質金利、bid/askを同じUUID `snapshot_id`へ束ねる
- **証拠契約**: 各証拠へ`required`、`status`、`source`、`observed_at`、`source_at`、`freshness`、元`data`を付与する。COTと実質金利は既定で取得するが任意証拠とし、`require_positioning`/`require_real_yield`指定時だけ取得失敗を`blocked`に昇格する。キーレベル失敗は推測で補わず`partial`とする
- **品質ゲート**: 全体完全性は`complete | partial | blocked`、判断ゲートは`trade_ready | wait | blocked`へ分離する。チャート不在・symbol/timeframe不一致・OHLC欠落・必須ソース失敗は`blocked`、設定した重要イベント停止時間と執行証拠不足は`wait`にする。`directional_recommendation`は常に`null`で、方向予測はAI側に残す
- **執行境界**: 初期実装ではscannerのbid/askが揃っても市場側timestampがないため`execution.status: partial`かつ`decision_status: wait`としていた。#24完了後は同一`snapshot_id`の執行スナップショットがリクエスト後のstreaming quote更新を確認した場合だけ`execution.status: available`となり、他の必須ゲートも満たす場合に`trade_ready`へ進める
- **検証**: 公開MCP経路で全証拠の統合と`snapshot_id`共有、チャート取り違え時のOHLC非取得、重要イベント停止、必須COT失敗、chart context失敗時の他証拠保持を固定。#24接続後はライブ更新確認による`trade_ready`も固定し、ツール総数を43として完全一致テストへ追加した

### #24 ライブ執行条件スナップショット(`get_execution_snapshot`) ✅ 完了(2026-07-20)

- **課題**: `compute_round_trip_cost`はbid/askを呼び出し側が渡すため、実際のspread、取得時刻、取引セッション、価格刻みが欠けたままでも計算できる
- **調査結果**: TradingView公式Charting Libraryの[quote契約](https://www.tradingview.com/charting-library-docs/latest/api/interfaces/Charting_Library.DatafeedQuoteValues/)は`bid`/`ask`/`spread`を定義する一方、通常quoteの更新時刻は定義せず、`rtc_time`はpre/post-market価格用である。[symbol契約](https://www.tradingview.com/charting-library-docs/latest/api/interfaces/Datafeed.LibrarySymbolInfo/)と[session仕様](https://www.tradingview.com/charting-library-docs/latest/connecting_data/Trading-Sessions/)では`data_status`/`delay`/`session`/`timezone`を別管理する。実際のscannerはOANDA FX/CFDで`bid`、`ask`、`update_mode=streaming`、価格刻みを返したが`lp_time`/`rtc_time`/`session`はnull、NASDAQ株では`delayed_streaming_900`かつbid/ask欠落だった。一方、開いているチャートのmain series quoteには`lp_time`、`current_session`、`hub_rt_loaded`、`trade_loaded`、session、bid/askが同居することを実機確認した
- **実装**: 開いているチャートのquoteを優先し、spread、mid、pip/tick、instrument、配信モードを正規化する`get_execution_snapshot`を追加。chart quoteは`lp_time`が既定5秒以内、streaming、active session、realtime loadedの全条件でのみ`ready`/`market_state: active`とする。チャート未配置銘柄はscannerへフォールバックし、リクエスト開始後のbid/ask変化を観測できた場合だけreadyとする。`ask < bid`は`blocked`、欠落・未知モード・delayed/end-of-day・stale・更新未観測は`wait`または`unavailable`とし、scanner受信時刻をsource timeへ昇格しない
- **統合**: `get_trade_decision_context`へ同じUUIDを使う執行スナップショットを接続。重要イベント、チャート拘束、必須ソースに問題がなく、執行スナップショットがreadyの場合だけ`decision_status: trade_ready`へ進む。チャート終値をbid/askへ代用せず、執行取得失敗も生エラーではなく構造化された品質問題へ畳む
- **制約**: chartの`lp_time`は同じquote snapshot内のlast-price時刻であり、bid/ask個別のexchange timestampではない。active session・realtime loaded・streamingとの複合ゲートで利用するが、exchange sequencing、流動性、約定を証明するものではない
- **検証**: ready、価格静止、900秒遅延、crossed quote、symbol欠落、公開MCP経路、統合コンテキストの`trade_ready`を固定。全245テストとTypeScriptビルドが成功し、ツール総数は43。実機ではUSDJPY/XAUUSDがsource時刻2秒以内・active・streaming・realtime loadedで`ready`、USDJPY 4H統合コンテキストが`trade_ready`となることを確認した

### #25 リスク数量計算(`compute_position_size`) ✅ 完了(2026-07-20)

- **課題**: 分析水準とRRは出せるが、許容損失から数量へ変換する標準計算がなく、銘柄ごとのpip価値・換算通貨・コストをAIが都度計算する必要がある
- **調査結果**: OANDAの[損益計算式](https://help.oanda.com/us/en/faqs/account-statement.htm)は価格差×position units×quote-to-home換算率を用い、[FXのunits仕様](https://help.oanda.com/uk/en/faqs/micro-lots.htm)は1 unitをbase currency 1単位とする。一方、[最小取引数量](https://help.oanda.com/ca/en/faqs/minimum-trade-size.htm)は商品・口座環境で異なり、v20 APIも[`tradeUnitsPrecision`と`minimumTradeSize`](https://developer.oanda.com/rest-live-v20/primitives-df/)をinstrument属性として持つ。このためlotや最小値をMCP内で普遍値として決めず、数量刻み・最小/最大数量・contract multiplierを呼び出し側の明示証拠とする
- **実装**: 呼び出し時だけ与えられる口座通貨、評価額、許容リスク率または金額、Entry、Stop、数量刻み、往復コストから、Stop値幅とコストを含む推定損失が許容額を超えないinstrument unit数量を必ず切り下げる。必要に応じて最大数量でcapし、Stop到達時損失、実効リスク率、未使用リスク予算を返す
- **換算契約**: quote通貨と口座通貨が異なる場合は、`quote_to_account_rate`を「quote通貨1単位あたりの口座通貨」と定義し、使用symbol・観測時刻・最大鮮度を必須にする。欠落、期限切れ、未来時刻、未知quote通貨では数量をnullにして`blocked`とする
- **安全性**: 口座番号、ブローカー認証情報、APIキーを受け取らず、入力値を永続化しない。計算結果は注文量の参考値であり、発注には接続しない
- **検証**: JPY建て口座のUSDJPY、EURUSD、XAUUSD、換算レート欠落/期限切れ/未来時刻、ゼロStop幅、最小数量未満、最大数量cap、公開MCP経路を固定。全252テストとTypeScriptビルドが成功し、ツール総数は44。ビルド済みMCPへのEURUSD呼び出しで19,237 units、コスト込み推定損失9,999.546496 JPYがリスク予算10,000 JPY以内となることを確認した

### #26 分析監視アラート(`create_analysis_alerts`) ✅ 完了

- **課題**: `list_alerts`は読み取り専用で、Confirmation、Invalidation、Target、期限の監視設定が手作業になる。分析後に画面を離れると、PDCAの観測開始が遅れる
- **調査**: TradingView公式ヘルプで価格アラートのcrossing up/down、Only once、Expiration timerの意味を確認した。ログイン済みアプリの現行bundleと実アラート応答を読み取り調査し、`POST /create_alert`のpayloadと`GET /list_alerts`のcondition表現を特定した。公開API契約ではないため、変更時は読み戻し失敗として停止する
- **実装**: 所有する固定Pine、単一配置、配置版ソース、18入力、`analysisId`、symbol/timeframe、期限、現在価格を照合する。Confirmation未到達時、Invalidation、Target 1を方向別crossingへ変換し、`confirm:true`の前はpreviewのみ、確認後は不足分だけ直列作成する。作成後はactive、所有名、symbol、timeframe、演算子、価格、期限を再取得して完全一致を必須とする
- **冪等性とジャーナル**: `analysisId`のSHA-256短縮値を含む所有名で既存アラートを照合する。同名で定義が違う、停止済み、重複している場合は上書き・再開せず`blocked`とする。ConfirmationだけがなくTerminal監視が既存の場合も、到達済み省略か手動削除かを推測せず停止する。検証済みalert ID集合は分析定義hashへ拘束してJSONLへ追記し、同一集合だけを冪等再利用する
- **安全性**: Webhook、email、SMS、ブローカー、注文、Pine strategyへ接続せず、既存アラートを変更・再開・削除しない。期限は分析期限へ固定する。通知本文へ元の`analysisId`を含めず、部分失敗時は作成済み候補を削除せず一覧化して手動確認を促す
- **制約**: 価格アラートは作成後のcrossingだけを監視し、作成前の接触順序を証明しない。現在価格がTerminal側なら作成を拒否し、Confirmation側ならConfirmationだけを省略する。期限そのものを独立した価格アラートにはせず、TradingViewのexpirationとして適用する
- **検証**: dry-run、方向変換、所有名、既存完全一致、定義衝突、到達済みConfirmation省略、作成エラー時のpartial報告、作成payload、Webhook等の無効化、読み戻し、ジャーナル冪等性、MCP公開経路をユニットテストで固定した。さらに`test/e2e/analysis-alerts.test.mjs`（E2E）および`test/smoke.mjs`（CDP統合スモークテスト）を追加し、実機環境での動作検証経路を確立した。全413テストとTypeScriptビルドが成功。コードレビュー（サブエージェント）により7基準での安全性・正確性を検証した。

### #27 ジャーナル分析の一括事後評価(`evaluate_due_analyses`) ✅ 完了

- **課題**: 現在の事後評価は配置中オーバーレイと対象チャートに依存し、過去・期限到来・ongoing分析を銘柄ごとに手動で再配置または切替する必要がある
- **対象選定**: 最大500件のジャーナル定義からneutralと終端`complete`を除外し、期限到来未評価と最新状態がongoing/incomplete/ambiguous等の非終端分析を期限順に選ぶ。未評価の有効分析は`include_active:true`時だけ含める。取得上限到達は`journalScanTruncated`へ明示する
- **dry-run**: `confirm:true`なしではジャーナルとチャート状態を読むだけで、対象、最新評価、分析時間足と証拠時間足、symbol/timeframe変更要否、永続的な履歴追加の有無をpreviewする
- **実行と復元**: 指定`chart_index`だけを分析symbolと共通指定または分析ごとの証拠時間足へ切り替え、OHLCVのsymbol/timeframe/バー有無を再検証して既存first-hit evaluatorへ渡す。各分析の後に元symbol/timeframeへ戻して完全一致を確認する。個別の切替・取得・評価・記録失敗は結果へ隔離して次へ進み、復元失敗時だけ残件を中止する
- **履歴と記録**: 既定ではロード済み最大1000本だけを使い、履歴不足を推測で補わない。`load_more_bars`を明示した場合だけ履歴を追加し、これはアンロードできない永続的データロードとしてpreviewへ表示する。評価は元のjournal definition hashへ直接拘束して追記し、同じstatus/outcome/timeframe/evidenceThroughは冪等になる
- **月足**: 証拠時間足が暦月`M`の場合は既存評価契約どおり30日近似せず`calendar_month_resolution_unsupported`を記録する。短い`evaluation_timeframe`を指定すれば分析時間足が月足でも別解像度で評価できる
- **検証**: 複数symbolの逐次切替・毎回復元、履歴不足、暦月、個別取得失敗後の継続、復元失敗時の中止、冪等再実行、dry-run、対象選定、非アクティブチャート用`setSymbol(chartIndex)`を固定した。全266テストとTypeScriptビルドが成功。実機dry-runでは4分析中、終端済み2件を除外し、USDJPYの非終端1件と期限到来未評価1件を15分足評価候補として抽出し、チャート無変更を確認した

### #28 事後評価指標の拡張(`get_analysis_performance`) ✅ 完了

- **課題**: 現在の較正はTarget 1先着を1、Stop先着を0とするBrier score中心で、分析中の最大有利変動(MFE)、最大不利変動(MAE)、到達時間、R倍数、コスト控除後成績が分からない
- **保存指標**: 単独評価と#27一括評価の双方で、Entry帯midpointを幾何学的な参照値、midpoint-to-Stopを1Rとして、MFE/MAE、gross realized R、分析→Entry、Entry→Confirmation、Activation→Terminal時間を評価結果へ保存する。OHLC原本はジャーナルへ複製しない。算出契約を`methodologyVersion: "1.0"`へ固定し、異なる版を同じ集計へ混在させない
- **足内順序への対処**: Entry/Confirmationが起きたactivation足とTerminal足のHigh/Lowは、その足内でイベント前後を分離できないためexcursionから除外する。Terminal価格だけを一点として追加し、その間に完全に挟まる確定足だけからMFE/MAEを計算する。これにより過大評価を抑えるが、activation/terminal足内の真のexcursionは計測しない
- **Rの意味**: `grossRealizedR`はTargetまたはStop水準とEntry midpointの幾何学的距離であり、約定、滑り、部分利確、ギャップ損失、口座収益率ではない。`netRealizedR`は呼び出し時に銘柄別`total_price_per_unit`が明示された場合だけ、gross Rからcost/structural riskを控除する。コスト欠落を0とみなさない
- **集計**: 最新の単調評価をsymbol、bias、timeframe、strategy versionまたはoverallで集計する。勝敗はTarget 1先着/Stop先着だけ、実現Rは経路指標付きterminalだけ、MFE/MAEはactivation済み経路だけ、各時間指標は時刻が存在する行だけを母集団にし、件数と除外理由を並記する
- **後方互換性**: #28以前の評価には経路指標がないため`path_metrics_unavailable`として除外する。過去OHLCを現在ロードして暗黙補完しない。明示再評価でstatus/outcome/timeframe/evidenceThroughが同一でも、旧イベントにpath metricsがなく新結果にある場合だけ一度の拡充追記を許し、以後は冪等にする
- **分離境界**: 対象はライブ分析ジャーナルだけで、Strategy Testerやwalk-forwardのバックテストを混在させない。価格Rを金額、lot、口座収益率へ変換しない。イベント近接度は過去定義に固定証拠がないため今回の集計軸から除外した
- **検証**: bullish経路のactivation/terminal足除外、Target点追加、gross R、MFE/MAE、到達時間、旧レコード欠落、同一証拠への一度限りのmetrics拡充、非二値除外、銘柄別net cost、strategy version分離、重複コスト拒否、MCPのチャート非アクセスを固定した。全272テストとTypeScriptビルドが成功。実機の既存4分析は評価あり3件・二値0件・path metrics付き0件として、欠落をゼロ埋めせず明示した

### #29 チャート指定操作の一般化 ✅ 完了

- **課題**: `set_symbol`と`set_timeframe`はアクティブチャート依存で、マルチチャートレイアウトでは意図しないペインを変更する可能性がある。事後評価だけが`chart_index`指定の一時切替・復元を独自実装している
- **実装**: 両ツールへ任意の`chart_index`を追加し、省略時だけアクティブチャートを選ぶ。共通`chartTransaction`が対象ペインのsymbol/timeframeを不変スナップショットとして保持し、symbol、timeframeの順で変更、各段階のchart context読み戻し、最終一致確認、失敗時ロールバックを行う。元エラーとロールバックエラーが重なった場合も両方を保持する
- **共通化**: #27 `evaluate_due_analyses`の分析ごとのsymbol/timeframe切替・復元を同じヘルパーへ移行した。各候補の開始前にバッチ開始時の状態を再照合するため、TradingView UIや別プロセスによる途中変更を新しい正常状態として採用しない
- **検証**: 非アクティブなペイン1だけの変更、ペイン0不変、部分変更失敗からの復元、一時処理失敗後の復元、復元失敗の構造化、負の`chart_index`拒否、公開MCPツールからのindex転送を固定した。全275テストとTypeScriptビルドが成功。実機ではペイン1の現在値`OANDA:XAUUSD/240`を両ツールへ明示指定し、`changed:false`、操作列空、ペイン0の`OANDA:USDJPY/240`を含む全状態不変を確認した

### #30 CI品質・依存脆弱性ゲート ✅ 完了

- **課題**: テストと`npm audit`がローカル手順だけで、Pull Requestやpush時に実行を強制できない。加えて`engines: >=20`は2026-03-24にEOLとなったNode 20を許容していた
- **実装**: `.github/workflows/ci.yml`を追加し、push/PRでNode 22・24の`npm ci --ignore-scripts`と`npm test`を実行する。依存監査はNode 24の独立ジョブで`npm audit --audit-level=high`を実行し、high/criticalをゲートする。Node要件を`>=22`へ更新し、ローカル`nodenv`用`.node-version`を検証済み24.18.0へ固定した
- **サプライチェーン境界**: workflow権限を`contents: read`だけにし、`actions/checkout`と`actions/setup-node`はv6タグの取得時コミットSHAへ固定する。依存インストールscriptはCIテストで無効化し、lockfileとnpm cache keyを利用する。auditはlockfileをregistry advisoryへ照合するためネットワーク障害時も成功扱いにしない
- **Node選定**: Node公式の2026-07-20時点の一覧で22/24がLTS、20がEOL、26がCurrentのため、最低サポートと最新LTSを22/24で固定した。Current 26は必須ゲートにせず、LTS化後に追加を再評価する
- **検証**: Node 24.18.0で`npm ci --ignore-scripts`と全284テストが成功し、`npm audit --audit-level=high`は0 vulnerabilities、workflow YAMLの構文検証も成功した。Node 22を含むGitHub Actions実runはworkflowのcommit/push後に確認する

## 構想: AIによる新手法研究基盤(2026-07-20)

現行MCPは、ライブ環境認識、仮説のチャート反映、監視、事後評価、単発バックテストまでを一連のPDCAとして実行できる。一方、新しい売買手法を発見するには、集計成績だけで候補を選ぶのではなく、全取引から効いた理由を診断し、同一条件で比較し、未使用期間・他銘柄・コスト悪化・パラメータ近傍で反証する研究基盤が必要になる。

### 設計原則

- **役割分離**: AIは仮説、特徴量候補、ルール案、結果の解釈を担当する。MCPはデータ取得、実験条件固定、決定論的計算、TradingView操作、証拠保存を担当し、ブラックボックスな「最適戦略」を返さない
- **事前固定**: 評価期間、主要評価指標、最低取引数、コスト、候補数、棄却条件を実験開始前に固定する。OOSを確認後に変更したルールは同じ実験の続きではなく、新しい仮説・実験として扱う
- **Point-in-time**: 確定足だけを使い、形成中足、リペイント、未来参照、後日改訂マクロ値を混入させない。symbol、timeframe、期間、タイムゾーン、データ源、取得時刻、Pine ID/版、入力、コスト、methodology versionを記録する
- **再現性**: 実験定義と結果をcanonical JSON化してhashを付ける。乱数を使う頑健性検証はseedを必須にし、同一入力は同一結果になるようにする
- **母集団分離**: Strategy Tester、Bar Replay、ライブ分析ジャーナルを別の証拠母集団として保持し、成績を暗黙に合算しない。既存`get_analysis_performance`はライブ分析専用のままとする
- **安全境界**: 注文、口座、認証情報へ接続しない。チャート変更を伴うバッチ処理はdry-run、明示確認、ジョブ上限、直列実行、各ジョブ後の復元検証を必須とし、復元失敗時は残件を停止する
- **採用基準**: in-sample最良値だけで採用しない。OOS/walk-forward、現実的な往復コスト、最低取引数、パラメータ近傍、複数銘柄または複数期間での安定性を確認する

### #31 Strategy Tester全取引台帳(`get_strategy_trade_ledger`) ✅ 実装・実機検証完了

- **課題**: 現在の`get_strategy_report`/`run_backtest`は直近最大500取引と集計値を返すため、古い取引を含む損失原因、時間帯依存、Exit理由、裾野リスクを完全には診断できない
- **案**: Strategy Testerから利用可能な全取引をページングまたはbounded chunkで取得し、Entry/Exit時刻・価格、方向、数量、gross/net損益、手数料、保有時間、Exit ID/理由、利用可能ならrun-up/drawdownを正規化する。取得不能な項目を推測やゼロで補完しない
- **契約**: report ID、symbol/timeframe、テスト期間、Pine ID/版、入力、通貨・数量単位、取得件数と総件数、truncated理由を返す。MAE/MFEがTradingView原値として存在しない場合は、別ツールでOHLCと約定時刻を拘束して算出する
- **完了条件**: 集計値と台帳再集計の照合、500件超の扱い、open trade、同時刻複数約定、部分決済、欠落値、stale report拒否を実機とテストで固定する
- **実装**: アクティブStrategy Testerの`report.trades`全件を正規化し、`offset`/`limit`で最大500件ずつ返す。全正規化取引、symbol/timeframe、Pine ID/版、公開入力、期間、通貨、初期資本からSHA-256 `ledgerId`を作り、2ページ目以降の`expected_ledger_id`不一致をfail closedにする。Entry/Exit、方向、数量、損益、累積損益、保有時間に加え、TradingView原値が存在する場合だけcommission/run-up/drawdownを返し、全件欠落は`unavailableFields`へ明示する
- **品質境界**: Strategy Testerの配列順を保持し、サマリー件数不一致と時刻逆行を`qualityIssues`へ載せる。アクティブストラテジーをチャート上の単一studyへ帰属できない場合はPine/入力を推測せず品質問題にする。ソース本文等のhidden入力は返さない。チャート、Pine、注文、口座、ジャーナルを変更しない
- **未決済行の正規化(2026-07-21)**: 実機のTurtleで、TradingViewがライブポジションを現在値の仮exit付き末尾行として`report.trades`へ含める一方、`performance.all.totalTrades`は決済済み件数だけを返すことを確認した。件数差がちょうど1、末尾exit IDが空、という実機形状に限って末尾を`status:open`、`exit:null`へ正規化し、サマリー件数はclosed行数と照合する。その他の件数差は従来どおり`report_trade_count_mismatch`でfail closedにする
- **互換性対応**: 2026-07-20時点のTradingViewでは従来の`TradingViewApi.backtestingStrategyApi()`が削除され、active chart modelの`activeStrategySource().value().reportData()`へ移行していた。旧APIを優先しつつ、現行chart modelを同じWatchedValue契約へ適応するfallbackを追加した。現行`trades[]`の短縮field(`e`/`x`/`q`/`tp`/`cp`/`rn`/`dd`/`cm`)と従来のverbose fieldを両方正規化する。存在しないtrade numberは配列位置と混同せず`number:null`、順序識別用にzero-based `reportIndex`を返す
- **検証状況**: 模擬レポートで旧・現行API、verbose・短縮取引形式、ページ境界、SHA-256、再計算ID拒否、方向、保有時間、Pine版・入力、欠落項目、stale active strategy拒否を固定した。実機の`Bushido Smart Money Strategy`(`OANDA:USDJPY` 4H、Pine v2.0)で72/72取引、summary件数一致、欠落field・品質問題なしを確認。20件ずつの後続ページと70件目からの最終2件を同じ`expected_ledger_id`で取得し、index 0〜71の連続性と`nextOffset:null`を確認した。2026-07-21にはXAUUSD 1H Turtleでsummary 196件、raw 197行、末尾mark-to-market行、`openPL`を実機確認し、open正規化の回帰テストを追加した。再起動後のregime matrixではopen 1件、closed 196件、join 195件、coverage 99.49%、台帳品質問題なし、評価`complete`、PF 1.552を確認した。500件超と部分決済は該当する実レポート入手時の継続確認事項とする

### #32 ベースライン対候補実験(`run_strategy_experiment`) ✅ 実装・実機検証完了

- **目的**: ベースラインと候補を同一symbol/timeframe/期間/コスト条件で連続実行し、成績差を再現可能な1実験として返す
- **案**: 実行前に両Pine版、入力、対象チャート、評価指標、最低取引数を固定し、各runのreport IDと取引台帳hashを保存する。純利益だけでなくPF、DD、Sortino、取引数、期待値、保有時間、MAE/MFEの差を返す
- **安全性**: dry-runで実験計画とチャート変更を提示し、`confirm:true`後だけ実行する。候補失敗時もベースライン結果を保持し、元チャートのsymbol/timeframe/studiesを復元・照合する
- **判定**: 単一の総合スコアへ早期集約せず、主要指標、guardrail、母集団不足、悪化項目を分ける。優劣の最終解釈はAIへ残す
- **実装(2026-07-20)**: baseline/candidateに自作strategy `pine_id`と最大20件の入力overrideを指定し、実行前の`list_pine_scripts`から`last`を具体的な保存版へ解決する。active chartの期待symbol/timeframeを拘束し、既定dry-runでexperiment SHA-256、具体的Pine版、入力、最低取引数、予定操作を返す。`confirm:true`後だけ各variantを直列に一時追加し、入力settle後のreportと全取引ledgerを500件ずつ同一`ledgerId`で収集してから所有確認付きで削除する
- **比較契約**: net profit/率、PF、最大DD/率、Sharpe、Sortino、取引数、1取引期待値、平均保有時間、平均run-up/drawdown、worst trade drawdownをbaseline/candidate/deltaで返す。TradingView原値や取引証拠がない指標はnullのままとし、総合スコアや採用判定を生成しない。commission、slippage、capital、currency、quantity、margin、fill設定、期間を条件証拠として比較し、差があれば`conditions_differ`、最低取引数不足なら`insufficient_sample`にする
- **失敗・復元**: baseline失敗時はcandidateを実行せず、candidate失敗時はbaselineのledger IDと集計を保持する。成功指定の`keepOnChart`でもレポート取得失敗時は一時Studyを削除するよう既存`run_backtest`を強化した。各variant後と実験終了後に元symbol/timeframe/study集合を照合し、cleanupまたは復元失敗を構造化して比較対象外にする
- **検証状況**: dry-run非書き込み、具体的Pine版照合、入力settle、全台帳集約、指標差、コスト条件差、最低取引数、候補失敗時のbaseline保持、両variant cleanup、最終chart復元、揮発するstudy IDをledger hashから除外する回帰を固定した
- **実機検証(2026-07-20)**: `Bushido Smart Money Strategy` v2.0、`OANDA:USDJPY` 4Hで、baseline=`Require Next-Bar Confirmation:false`、candidate=`true`、最低30取引のA/Bを実行。experiment IDは`sha256:54cc5480...e712c2`、両variantは期間・commission・slippage・資本・数量・fill条件が一致し、品質問題なし、比較適格となった。baselineは72取引、純利益8,286.61 JPY、PF 1.459、期待値115.09、最大DD 5,844.26。candidateは88取引、純損失5,137.97 JPY、PF 0.811、期待値-58.39、最大DD 6,098.77となり、この単独変更は棄却相当の明確な悪化を示した。両一時Study削除後、元3 Study、symbol/timeframe、既存Strategy Testerのbaseline ledger ID(`sha256:ef338863...b5b17`)と`in_20:false`まで復元確認した。全290テストとTypeScriptビルドが成功
- **ロジック追跡と再検証(2026-07-20)**: v2の「Next-Bar Confirmation」は`pre_buy[1]`/`pre_sell[1]`による1本遅延だけで、次足の方向確認をしていなかった。遅延によりTP/SL基準、反転、signal distanceの状態系列が変わり、フィルターONで取引数が増える別戦略になっていた。次足終値がsignal足high/lowを方向別に突破する明示確認へ修正したPine v3.0を非破壊保存し、コンパイル成功・読み戻し一致を確認。v3 A/BではOFFが72取引/PF1.459/期待値115.09/最大DD5,844.26、ONが37取引/PF1.021/期待値6.41/最大DD3,234.76となった。取引抑制とDD改善は意図どおりだが優位性をほぼ失うためON案は棄却し、既存チャートはv2/OFFへ完全復元した。v3は棄却仮説の再現証拠として保存版に残す

### #33 制限付き一括バックテスト(`run_backtest_matrix`) ✅ 実装・実機検証完了

- **目的**: 複数symbol、timeframe、Pine版、明示パラメータ集合を同じ実験契約で比較し、銘柄固有の偶然と再現する構造を分ける
- **制限**: 任意の無制限グリッドは受けず、ジョブ数、パラメータ数、履歴期間、総実行時間に上限を置く。dry-runで展開後ジョブ数と推定チャート変更を返し、明示確認後に直列実行する
- **結果**: 成功だけでなく、計算不能、取引不足、timeout、履歴不足、復元失敗を行単位で残す。上位結果だけを返さず全候補の結果と除外理由を保存する
- **過剰適合対策**: matrix順位は探索結果であって採用判定ではない。未使用期間を同じmatrixの選定に使わず、#34へ渡す候補数を事前固定する
- **実装(2026-07-20)**: 1〜24件の明示jobとしてsymbol、timeframe、自作strategy `pine_id`、最大20入力を受ける。実行前に保存済みstrategyと具体的Pine版へ解決し、正規化したjob定義とmatrix全体へSHA-256 IDを付ける。完全重複jobと同一job内の重複input IDを拒否し、文字列入力は256文字に制限する
- **実行境界**: 既定dry-runで全job、版、入力、件数、直列実行、soft deadlineを提示し、`confirm:true`後だけ対象chartを一時的にsymbol/timeframe切替する。各jobで一時Study追加、入力settle、reportと全ledger取得、所有確認付き削除、元chart復元を完結させる。最大実行予算は30〜1800秒で、進行中jobを危険に中断せず、期限後は新しいjobを開始しない
- **結果契約**: `complete`、`insufficient_sample`、`failed`、`cleanup_failed`、`restore_failed`、`skipped`を全job分、入力順のまま返す。成功行だけのランキングや総合スコアを作らず、ledger ID、期間、指標、品質問題、失敗理由を保持する。通常の計算失敗は次jobへ隔離し、chart復元失敗時だけ残件を中止する
- **検証状況**: dry-run非書き込み、3市場・時間足の直列実行、入力override、全ledger集約、途中計算失敗後の継続、毎回復元、復元失敗後の残件skip、24job上限、runtime上限、公開ツール完全一致をユニットテストで固定した
- **実機検証(2026-07-20)**: Smart Money Strategy v3.0をUSDJPY/EURUSD/XAUUSDの4Hへ3jobで実行し、7.4秒で全件完走した。各jobは30取引以上、ledger ID取得、cleanup成功、job後復元成功となり、終了時のUSDJPY 4Hと元3 StudyのID・名前は開始時と完全一致した。USDJPYは72取引/PF1.459/期待値115.09、EURUSDはreport 64件に対しledger 65件で`report_trade_count_mismatch`、PF0.823/期待値-50.59、XAUUSDは56取引/PF1.348/期待値285.12だった
- **実機後修正**: EURUSDの行内品質警告を検出できた一方、matrix最上位の`qualityIssues`が空だったため、`jobsWithQualityIssues`件数と`one_or_more_jobs_have_quality_issues`を集約して返すよう修正した。実行完了と証拠品質を別概念として維持し、64対65の原因はTradingView report/ledger不一致として継続観測する

### #34 Pine Strategy walk-forward(`run_strategy_walk_forward`) ✅ 実装・実機検証完了

- **課題**: 既存walk-forward CLIは評価ログの予測ラベルをfold別集計するもので、Pine Strategy Testerを期間分割して再実行する機能ではない
- **案**: 時系列順のtrain/test fold、anchored/rolling方式、embargo、最低取引数を事前指定し、選定はtrainだけ、最終指標はtestだけから算出する。fold別結果を保持し、全期間を再最適化した見かけの成績をOOSとして扱わない
- **境界**: TradingViewが任意日付範囲をStrategy Testerへ確実に適用できるかを先に実機調査する。Pine側の期間入力を使う場合は、監査済み入力契約と読み戻し検証を必須にする
- **完了条件**: 将来隣接データのembargo、期間境界、fold失敗、候補tie、選定不能、全fold OOS集計、再実行再現性を固定する
- **期間指定調査(2026-07-20)**: TradingView公式では、任意日付範囲を直接指定できるのは[Deep Backtesting](https://www.tradingview.com/support/solutions/43000666199-what-is-deep-backtesting/)で、通常Strategy Reportと結果が異なる。さらに[Premium以上](https://www.tradingview.com/support/solutions/43000666265-how-deep-backtesting-works/)で、選択期間でもintraday履歴や最大200万barの制約がある。Pine側の期間filterも[公式FAQ](https://www.tradingview.com/pine-script-docs/faq/strategies)で案内されるが、既存strategyすべてへ専用input追加を要求し、期間境界でのposition処理がstrategy実装依存になる
- **採用方式**: #31の完全ledgerを一候補につき一度だけ同一chart条件で取得し、closed tradeのentry/exit時刻がともに明示窓内の取引だけをtrain/testへ分割する`ledger_partition_v1`を採用した。期間をTradingViewやPineへ書き込まず、開始・終了境界を跨ぐtrade、open trade、時刻欠落tradeを除外件数として保持する。ledgerのdate rangeが全foldを覆わない場合は「取引なし」と推測せず評価不能にする
- **実装(2026-07-20)**: 2〜8候補、2〜12fold、anchored/rolling、1〜100bar embargo、train/test最低取引数、train選定metric(`expectancy`/`netProfit`/`profitFactor`)を事前固定する。候補は具体的Pine版・正規化入力・SHA-256 IDへ解決し、既定dry-run後の`confirm:true`でだけ直列収集する。候補収集失敗、cleanup/復元失敗、ledger品質問題、期間未coverage、コスト・資本・数量・fill・期間条件差が一つでもあれば候補集合を縮めず停止する
- **リーク防止**: 各foldはtrainだけで最大metric候補を選び、完全同点は`selection_tie`として選ばない。レスポンスは全候補のtrain証拠を返すが、testは選択候補1件だけを計算・公開し、非選択候補のOOS指標を返さない。test窓は非重複かつ時系列順を要求し、anchoredはtrain開始固定、rollingはtrain開始前進を検証する
- **OOS指標**: ledger原値から取引数、期待値、純損益、PF、勝率、平均保有時間、平均run-up/drawdown、closed-trade累積損益の最大DDを再計算する。TradingViewのbar内equity DD、Sharpe、Sortinoを期間按分して捏造せず、`maxClosedTradeEquityDrawdown`を別名で返す。最低test取引数と品質を満たしたfoldだけを全fold OOSへ集約する
- **検証状況**: train-only選定、非選択OOS非公開、anchored/rolling境界、embargo不足、test重複、候補tie、最低取引数、ledger品質・期間coverage、公開MCPのdry-run、候補直列収集、条件比較、cleanup、chart fingerprint復元をユニットテストで固定した
- **実機検証(2026-07-21)**: USDJPY 4HのSmart Money v3.0で`Next-Bar Confirmation` OFF/ONを2候補、anchored 2fold、1bar embargo、train期待値選定として実行した。Strategy Testerのreport期間は2020年開始でも実tradeは2025-03-19以降だったため、当初の2023/2024 testは正しく0件・選定不能となった。実trade範囲内の2025-Q4/2026-Q1 testへ事前契約を組み直した再実行では、両ledger完全・条件一致・品質問題なし・cleanup/復元成功となった
- **実機結果**: 両foldともOFF候補をtrainだけで選択した。OOSは2025-Q4が14取引/期待値270.13/PF2.722、2026-Q1が12取引/期待値207.96/PF2.220、非重複2fold集計が26取引/期待値241.44/PF2.480/勝率61.54%/closed-trade DD989.52だった。これは最低件数をtrain 5/test 3へ下げた機能検証であり、採用判定には#35と、より多いfold・取引数が必要
- **実機後修正**: foldごとの全`reportIndex`配列は大規模ledgerで応答を増幅するため、集計内部だけに保持し公開レスポンスから除外した。選定不能foldがある`partial`結果は最上位にも`one_or_more_folds_not_evaluable`を返す

### #35 研究プロトコル検証・頑健性試験(`validate_research_protocol` / `stress_test_strategy`) ✅ 完了(2026-07-21)

- **事前検証**: IS/OOS重複、未来時刻、形成中足、監査未済みPine、リペイント要因、少なすぎる取引数、未指定コスト、多すぎる候補、OOS閲覧後の同一実験変更をblockedまたはwarningへ分類する
- **ストレス**: spread/slippage/commission増加、Entryの1本遅延、Stop/Targetの微小変動、主要パラメータ近傍、期間開始点の移動、取引順序のseed付きbootstrap/Monte Carloを個別シナリオとして実行する
- **判定**: 最良値ではなく、シナリオ分布、worst case、中央値、破綻率、元候補からの劣化率を返す。パラメータ近傍の一点だけが突出する場合は`unstable`とする
- **注意**: OHLCだけでは足内約定順序や真の滑りを再現できない。モデル化したストレスと実約定証拠を区別する
- **事前ゲート実装(2026-07-21)**: `validate_research_protocol`は具体的な保存済みPine ID/版を読み取り、静的ソース監査を同時実行する。1〜24個のSHA-256候補ID、IS/OOS窓、最低/観測取引数、spread/slippage/commission仮定、確定足限定、restart差分確認、定義凍結・最終変更・OOS初回閲覧時刻を一つのprotocol定義へ固定し、決定論的protocol IDを返す。IS/OOS重複、OOS同士の重複、未来窓、形成中足、8候補超、コスト欠落、最低件数未達、凍結後またはOOS閲覧後の変更をblockedとし、30件未満、4候補超、全コスト0、restart未確認、Pineのrepaint候補構文をwarningとする
- **台帳ストレス実装(2026-07-21)**: `stress_test_strategy`はprotocol ID、具体的Pine版、入力、評価窓を既定dry-runで固定し、confirm後にStrategyを一度だけ一時適用して完全ledgerを取得・削除・chart復元する。`additional_cost_per_trade`(report通貨)、既存trade commissionの倍率、開始点1〜100barずらし、100〜10,000回のseed固定bootstrapを台帳へ適用し、baseline、全シナリオ、相対劣化、中央値/min/max、純損益0以下の破綻率、bootstrap p05/median/p95/worstを返す。ledger不完全、件数不一致、品質問題、期間非coverage、最低件数未達はfail-closedとする
- **Strategy再実行ストレス(2026-07-21)**: 任意の約定効果を台帳やOHLCから再構成せず、最大8件の`rerun_scenarios`でPine input IDと値を明示してStrategy Testerをbaseline後に直列再実行する。baseline入力へoverrideを決定論的にマージし、入力readback一致、再計算settle、Pine版・symbol/timeframe、完全ledger、最低件数を検証する。各回の所有確認付き削除とchart fingerprint復元を必須とし、復元不能時は後続を停止する。Entry遅延、Stop/Target変動、parameter近傍は対応入力を持つStrategyだけで評価でき、MCPが意味や値を推測しない
- **再実行実機検証(2026-07-21)**: USDJPY 4H、Smart Money Strategy v3.0、2025-03-19〜2026-07-21、最低30取引で`in_20`(Next-Bar Confirmation)をfalseからtrueへ変更した。baselineは72取引/期待値115.09/純利益8,286.61/PF1.459/closed-trade DD5,654.33、再実行は37取引/期待値6.41/純利益237.24/PF1.021/DD2,820.32となり、期待値94.4%、純利益97.1%、PF30.0%の劣化を計算した。両ledgerは完全・件数一致・品質問題なしで、各一時Strategy削除と元2 Studyを含むchart fingerprint復元に成功した
- **モデル境界**: spread/slippageをpipsからreport通貨へ一般変換せず、追加コストは明示的な`report currency / trade`として扱う。commission欠落時は該当シナリオだけ`not_evaluable`にする。bootstrapは取引結果の再標本化であり、市場経路、自己相関、約定順序を再現しない。再実行入力がStrategy内で何を意味するかはPine sourceの契約であり、同じ入力名でも異なるStrategy間で同一効果とみなさない
- **検証状況**: protocolのready/blocked/warning、ID決定性、未来・重複・OOS閲覧後変更、コスト/件数、Pine監査、台帳stressの決定性、コスト劣化、commission欠落、品質・coverage拒否、seed再現性、MCP dry-run/一時適用/cleanup/chart fingerprint復元をユニットテストで固定した

### #36 条件付きイベントスタディ(`run_market_event_study`) ✅ 完了 (v2複合条件DSL・否定・シーケンス・確定足レジームフィルタ全機能検証済み)

- **目的**: いきなり売買ストラテジーを作らず、「条件発生後に優位性があるか」を将来リターン、MFE、MAE、到達時間で調べる
- **入力**: point-in-timeで計算可能な条件、観測時刻、複数horizon、方向、セッション、コスト仮定、重複イベントの扱いを明示する。条件式は許可された特徴量DSLまたは構造化JSONとし、任意コードを実行しない
- **出力**: 発生数、欠落数、平均/中央値/分位点、勝率、信頼区間、時系列fold別結果を返す。複数条件探索時は試行数を記録し、多重比較を無視したp値だけで採用しない
- **初版実装(2026-07-21)**: `run_market_event_study`はアクティブchartのexact symbol/timeframeを拘束し、Bar Replay中を拒否して最大5,000本のロード済み確定OHLCだけを読む。`session_auction`条件はIANA timezone、同一local day内のrange start/endとauction end、range coverage、1〜4本のacceptance closes、0〜4本のfailure windowを構造化入力とする。各平日は最初の上下境界touchだけを対象に、両側sweepはambiguousとして除外し、外側終値の連続をaccepted、内側復帰をfailedへ排他的に分類する
- **結果契約**: signal確定足closeを約定価格ではなくevent referenceとし、1〜8個・最大96本のhorizonごとに方向調整return、positive rate、MFE、MAE、事前bps targetの到達率/本数を集計する。週末・休場等で連続barを欠くhorizonは利用不能にし、半開区間の非重複foldを最大12件集計する。イベント明細は最大200件、集計は全件を使用し、形成中足、range不足、無touch、両側sweep、未分類を別件数で返す
- **推論区間と試行追跡(2026-07-21)**: methodology v2で、全体branch×horizonの方向調整return平均へ90/95/99%正規近似区間、positive率・target到達率へ同水準のWilson score区間を追加した。2観測未満の平均区間は捏造せず`insufficient_sample`、比率は0観測だけ利用不能とする。`configuration_trials`で今回までに閲覧した関連設定数を任意申告でき、未申告を`not_declared`として返す。設定済み主要interval出力数、系列依存補正なし、多重比較補正なしを明示し、p値・有意判定・自動採用は生成しない。foldは件数、方向調整returnの平均/中央値、positive率、target到達率だけに圧縮し、区間・MFE/MAE・到達本数を重複展開せず最大fold×horizonでの応答増幅を抑える
- **v2実機検証(2026-07-21)**: EURUSD 15分足の確定5,000本(2026-05-08〜07-21)、UTC 00:00〜08:00 range、12:00 auction end、1/4/8/16本horizon、2fold、申告12 trialsで43イベントを取得した。形成中1本を除外し、52 eligible日のうちrange coverage不足1日を補完せず`partial`へ残した。全体branch×horizonの48主要区間を生成し、accepted-up 4本returnは8件、平均-0.0030%、95%区間-0.0440%〜+0.0381%でゼロを跨いだ。fold圧縮前後でイベント・全体推論値は不変のまま応答を約89KBから52KBへ41%削減した。検証後はUSDJPY 4H、元2 Study、active paneを復元した
- **CPI Aftershock用の長期15分履歴(2026-07-30)**: 月次CPIの最低10イベントを評価するには、5,000本(約2か月)では母数が不足する。`run_market_event_study`の明示ロード上限を30,000本へ拡張したが、実機のTradingViewは10,441本(2026-03-02以降)で履歴供給が打ち止めだった。CPI 5回の固定v1契約ではno breakout 1、boundary内close 3、検出1で最低10件に届かなかった。この容量拡張だけでは十分な母集団を得られないことが確定した。
- **次優先: 長期15分FX履歴の取得・出所保存(優先度: 高)**: TradingViewのロード済み履歴を唯一の研究母集団にしない。EURUSDを先行対象に、長期15分OHLCの取得器を追加し、`source`、一次URL/API識別子、取得時刻、対象時間帯、タイムゾーン、バー本数、raw content SHA-256、正規化後hash、欠損/重複/非連続区間、配信改訂の版を追記専用で保存する。取得元の利用条件を明示し、無許可のスクレイピングや出所不明の再配布データは使わない。研究ツールは保存済みの指定source/versionだけを明示入力で読み、TradingViewへ暗黙にfallbackせず、価格の出所混在・未来バー・欠損補完を拒否する。初回の受入条件は、少なくとも4年分のEURUSD 15分確定バー、UTC単調性、全週末ギャップと平日異常gapの区別、同一入力から同一正規化hash、既存`event_aftershock_retest`と同じclosed-bar/MFE/MAE契約での再実行可能性とする。
- **次段階: CPI/NFP/FOMC個別の60分検証(前提: 長期履歴sourceの保存・検証完了後)**: CPI、NFP、FOMCを一つのイベント集合へ混ぜない。各イベント型を別`hypothesis_id`で事前登録し、EURUSD 60分・canonical発表時刻・initial range/breakout/retestの固定パラメータ・分岐別最低件数・主horizon・target・fold境界・configuration trialを結果閲覧前に凍結する。まず各型のin-sample検出率と品質を測定し、最低件数・95%区間・fold方向一貫性を満たした型だけに未使用期間OOSを割り当てる。3型の結果を後から合算して採否を決めず、比較表は記述的な二次出力に留める。
- **公式イベント取得・60分足契約の実装開始(2026-08-01)**: `collect:macro-events`はCPI/NFPをBLS公式アーカイブ、FOMCを年別Fed公式履歴ページから取得し、原典URL・生HTML SHA-256・取得時刻をイベント成果物へ保存する。`study:macro-events-m60`は1成果物に1種類だけを許可し、3種類を混在させない。CPI/NFPの8:30 ETはUTC毎時バーへ完全一致しないため、発表を含む60分バーを使わず、**発表後に始まる最初の完全なUTC1時間バー**から初期レンジを作る。これにより発表前30分をOHLCレンジへ混入させないが、測る対象は「初動30分後のaftershock」であり、即時反応ではない。いずれも改訂済みの外部履歴を用いる探索であり、前向き/OOS/主採否根拠に昇格させない。
- **60分イベント契約の補正・coverage証跡(2026-08-01)**: FOMCの14:00 ETはUTC毎時境界に一致するため、同じ`at_or_after`アンカーでもCPI/NFPは+30分、FOMCは0分となる。揃っていると誤認させないため、各結果に`release_to_anchor_delay_minutes`のmin/max/distinctを出し、これは種類間で同一測定ではないと明記する。BLS成果物は要求年・年別件数・coverage issueを保存し、完了済み年のCPI/NFPが12件未満、FOMCが8件未満なら評価器が拒否する。FOMCは年別履歴を各要求年で試行し、現行calendarも併読してevent IDで重複排除するため、Fedの年移管境界を固定しない。14:00 ET契約の根拠が固定できる2013年以降だけを許可し、それ以前は拒否する。後半foldは固定2026-01-01で止めず、集約データの最終60分バー終端まで伸ばす。
- **BLS非公表の原典補完(2026-08-02)**: 2025年の予算失効により、BLSアーカイブが明示するCPI・Employment Situationの2025年10月reference periodは非公表だった。欠損イベント時刻を捏造せず、`non_publications`へreference month、理由、BLSアーカイブURL、生HTML SHA-256を保存する。年次coverageは実イベント数とこの明示的例外の合計で判定するが、studyへはeventを投入しない。原典から月を特定できない不足は従来どおりcoverage issueとして評価を停止する。改訂済み公式履歴の探索利用であり、前向き/OOS/主採否根拠に昇格させない。
- **NFP金曜短期aftershock契約(2026-08-02)**: 既存共通`us_macro_aftershock_m60_v1`では金曜NFPの遅いbreakout後に8本retest窓が週末休場を跨ぎ、連続足ガードが大半を正しく除外した。v1を変更せず、明示指定`nfp_short_friday_v2`だけが使う`us_nfp_short_friday_aftershock_m60_v2`を追加する。初期1本、breakout最大2本、retest最大3本、主horizon 1本へ縮め、通常の金曜セッション内で閉じた初動後反応だけを測る。休場を補完・跨越せず、不規則窓は引き続き除外する。v1結果を閲覧後に作った探索契約なので`configuration_trials:2`を固定し、改訂済み外部履歴による探索結果を前向き/OOS/主採否根拠にしない。
- **NFP金曜短期契約の10.5年探索(2026-08-02)**: 2016-01-03〜2026-06-30の保存済みM60履歴とBLS公式NFP 131件を用いた。週末跨ぎによる`irregular_retest_window`はEURUSD/USDJPYとも0件へ解消した。EURUSDはretest-up/down各8件で最低10件未達、1本後平均は-2.05bps (95% CI -4.54〜+0.44) / +1.89bps (-2.67〜+6.45)。USDJPYは11/15件で最低件数を満たすが、+0.58bps (-3.80〜+4.97) / -3.40bps (-7.61〜+0.81)と両区間がゼロを跨いだ。USDJPYには原集約でinitial range不足も残るため、いずれも`not_evaluable`・採用根拠なしとする。次に条件を緩めて再探索する前に、新たな仕様を別契約として事前登録する必要がある。
- **経済イベントM60セッション適合性プレフライト(2026-08-02)**: 読み取り専用`preflight:macro-events-m60`を追加した。価格条件・方向・将来リターンを使わず、指定契約のinitial/breakout/retest/最大horizonを連続した保存済みM60足だけで構成できるかを、anchor時刻・曜日・月別に集計する。最初の不連続境界も最大20件まで返し、実行前に実効母数と週末・休場の影響を確認できる。実測ではCPI共通v1は126件中106件が可能、19件は全て金曜から49時間の週末gap、1件はanchor足欠落だった。NFP共通v1は131件中5件だけ可能で、120件が金曜週末gap、6件がanchor欠落。NFP金曜短期v2は125件が可能、6件のanchor欠落だけとなった。従ってCPI/NFPの既知の大半は原データの平日欠損ではなく契約窓と金曜セッションの構造的な不適合であり、休場の補完や黙った窓短縮は行わない。
- **FOMC共通M60契約の10.5年探索(2026-08-02)**: Fed公式statement 91件に対し、共通v1のプレフライトはEURUSD/USDJPYとも87件を連続窓として観測可能と示し、CPI/NFPのような週末構造問題はない。固定契約でのretestはEURUSD up/down 8/9件、USDJPY 8/6件で、両市場とも最低10件/分岐および合計20件を満たさず`not_evaluable`。主要4時間方向調整平均はEURUSD +5.24bps (-5.15〜+15.63) / -6.84bps (-15.94〜+2.25)、USDJPY -1.66bps (-8.18〜+4.86) / +18.54bps (+4.40〜+32.68)だった。USDJPY downの正値は6件だけの探索結果であり、8時間も区間がゼロを跨ぐため採用根拠にしない。条件を後から緩めず、別契約の事前登録なしに追試しない。
- **regime時刻結合(2026-07-21)**: optional `regime`設定で既存の効率比/ATR方向・trailing volatility labelを同じ確定OHLCからpoint-in-time生成し、各eventを`regime bar start + nominal resolution <= signal bar start`を満たす最新labelだけへas-of joinする。signal足自身のregimeは同時確定でも意図的に除外し、最大age、join coverage、分類warmup欠落を別集計する。directional 4、volatility 3、combined 12の全19セルを返すが、最低event数未満はhorizonを計算せず`not_evaluable`とする。評価可能セルもreturn平均/区間、positive率/区間、target率/区間だけに制限し、MFE/MAEや自動ランキングを展開しない
- **regime結合実機検証(2026-07-21)**: 同じEURUSD 15分5,000本・43eventへ20本効率比、ATR14、volatility baseline 50、group最低3event、最大age 1本を適用し、43/43件(100%)を直前確定regimeへ結合した。全件age 0msは直前15分足の名目closeがsignal足startと一致することを示し、signal足自身は不使用。固定19セル中9セルが評価可能、108主要intervalを返した。4本後returnはrange-highが+0.0345%で最良に見えたが95%区間-0.0153%〜+0.0844%、transition-highは-0.0179%で区間-0.0491%〜+0.0134%となり、評価可能9セルすべてゼロを跨いだため採用根拠なし。応答はevent明細0で約106KB、生OHLC/label列なし。検証後は元chartを完全復元した
- **検証状況**: accepted-upとfailed-upの排他分類・方向反転、形成中足除外、両側sweep拒否、fold集計、London DST開始後もlocal 08:00をUTC 07:00として扱うこと、MCP chart binding/read-only履歴取得をユニットテストで固定した
- **Event Aftershock Retest初版(2026-07-22)**: `event_aftershock_retest`は1〜200件のcaller-supplied canonical UTC event時刻を受け、イベント時刻と正確に一致する確定足から初動レンジを形成する。レンジ外への最初の終値break後、最初の境界touchが外側で終値を維持した場合だけ継続方向eventとする。時刻を次の足へずらさず、形成中足、初動レンジ・breakout/retest窓の欠落や不規則timestamp、境界内終値を明示的に除外する。calendarの現在92日取得制約を歴史データへ暗黙補完せず、event sourceと時刻の妥当性はcaller側の研究契約に残す。これはsignal bar closeのevent studyであり、約定・PF・収益性を主張しない
- **重複窓ポリシー(2026-07-22)**: `overlap_policy: "exclude_later_event"`を既定かつ唯一の選択肢として追加した。canonical eventを時刻順に並べ、初動range + breakout window + retest window + 最大horizonの評価窓に入る後続eventを決定論的に除外する。返却する`eventContract`へ最大評価本数と最小分離時間を明示し、品質情報へポリシー適用後件数と除外件数を残す。同一UTC時刻の複数eventは、ID・経済的意味を推測して集約せず引き続き入力エラーとする
- **実機E2E(2026-07-22)**: EURUSD 15分足の確定5,000本(2026-05-11〜07-22)に、TradingView calendarの米国highイベントを適用した。2026-05-05〜07-22の74 raw eventから、同一UTC時刻はID昇順の先頭だけを残し、初動4本 + breakout/retest各16本 + 最大horizon 16本の評価窓(13時間)に近接する後続eventを呼び出し側で除外して30時刻を入力した。初期履歴外2件、breakoutなし7件、retestなし3件、境界内終値9件を除外し、retest-up 6件/retest-down 3件の計9 eventとなった。minimum 10に届かず`partial`であり、foldも少数かつ符号不安定のため採用根拠なし。実行後はEURUSD 60分足へ復元した。同時刻の集約だけはcaller側の意味論として残し、近接後続eventの除外は以後ツール契約として固定した
- **重複窓ポリシー実機E2E(2026-07-22)**: MCP再起動後、同じEURUSD 15分・確定5,000本へcalendarの62 raw eventを再取得した。同時刻をID昇順で代表化した37 canonical timestampを入力し、`exclude_later_event`が評価窓52本(13時間)内の後続7件を自動除外して30件へ縮約した。初回E2Eの手動近接除外後の件数と一致し、初期履歴外2件、breakoutなし7件、retestなし3件、境界内終値9件の内訳とretest-up 6/retest-down 3の検出件数も不変だった。9件でminimum 10未達、foldも7件/2件に偏るため、従来どおり採用根拠なし。検証後はactive第2ペインをXAUUSD 60分足へ復元し、既存StudyのID・名前を照合した
- **同時刻イベントポリシー(2026-07-24)**: 経済カレンダー等で同一UTC時刻に複数の重要イベントが重複して発生した場合に、`eventId` 昇順で決定論的に代表イベントを1件抽出し、後続を `duplicateTimestampEventsExcluded` カウントへ分類する `same_timestamp_policy: "represent_first"`(既定)および厳格エラー拒否する `"reject"` を追加した
- **多重比較補正(2026-07-24)**: `configuration_trials` 申告時に Bonferroni 補正後の調整済み有意水準 (`bonferroniAdjustedAlpha = (1 - confidenceLevel) / configurationTrials`) を推論契約へ自動付与し、過剰適合・Pハッキングの自己診断を支援する仕組みを追加した。実際の信頼区間自体は非調整のままであることを`inferenceWarnings`へ明示し、`bonferroniAdjustedAlpha`は参考値であって自動適用ではないことを contract 側でも区別する
- **Fair Value Gap Retestイベント(2026-07-25)**: `run_market_event_study` へ `fair_value_gap_retest` (`schemaVersion: "1.0"`, `methodologyVersion: "fvg_retest_event_study_v1"`) を追加した。3本足の価格ギャップ（強気: `bar[i-2].high < bar[i].low`、弱気: `bar[i-2].low > bar[i].high`）、最小幅 `minimum_gap_bps` (既定10bps)、モメンタム実体比率 `min_impulse_body_ratio` (既定0.5) を確定足のみで判定。形成後の指定窓 `retest_within_bars` (1〜96本) 内でゾーンへ進入した最初の足をシグナル参照足とし、`require_boundary_hold` でゾーン破断の有無を分離。方向調整 forward return, MFE, MAE, 信頼区間, 時系列 fold, および `register_event_study_hypothesis` 連携をサポート。単体テスト (`test/unit/fvgRetestStudy.test.mjs`) がパス。
- **FVG事前登録・市場横断OOS E2E(2026-07-26)**: 結果を見る前に60分仮説 `fvg-retest-cross-market-60m-20260726` (journal sequence 75) と15分仮説 `fvg-retest-cross-market-15m-20260726` (sequence 76) を別契約で登録した。共通条件は最小gap 3bps、impulse body比率0.60、far boundary保持、1 configuration、主要評価4時間、最低30 event、EURUSD/GBPUSD/XAUUSD横断。実時間を揃えるため、60分は12本以内retest・horizon 1/4/12、15分は48本以内retest・horizon 4/16/48とした。各5,000 closed barを固定3foldで評価し、証拠をsequence 77〜82へ`inconclusive`で自動記録した
- **FVG 60分結果(2026-07-26)**: event数はEURUSD 235、GBPUSD 296、XAUUSD 375で全市場が最低件数を満たした。主要4時間の方向調整平均は、EURUSD bullish +0.38bps / bearish +1.51bps、GBPUSD +0.75bps / -0.88bps、XAUUSD +4.28bps / +2.39bps。6分岐すべての95%区間がゼロを跨ぎ、fold符号も安定しなかった。特にXAUUSD bullishはfold +4.50/+10.86/-0.32bps、bearishは-6.24/-2.33/+14.30bpsで、全体平均だけを継続優位と解釈できない
- **FVG 15分結果(2026-07-26)**: event数はEURUSD 111、GBPUSD 157、XAUUSD 365で全市場が最低件数を満たした。主要16本(4時間)平均は、EURUSD bullish +0.18bps / bearish +2.52bps、GBPUSD -0.73bps / -2.12bps、XAUUSD -3.05bps / +6.55bps。ここでも6分岐すべての95%区間がゼロを跨いだ。EURUSD bearishはfold +2.90/+0.93/+5.32bpsと同符号だったが各13〜27件で区間は-1.53〜+6.57bps、GBPUSD bearishは全体で負、XAUUSD bearishもfold -2.93/+12.55/+9.04bpsと不安定だった。**固定FVG単独条件の市場横断・時間足横断優位は確認できず、Strategy化・PF/コスト評価へ進めない**。XAUUSD 15分bearishとEURUSD 15分bearishは結果閲覧後に見つかった探索候補にすぎず、追試する場合はsessionまたは事前regimeを1つだけ固定した新仮説として未使用期間を前向き収集する
- **FVG単一レジーム前向き仮説(登録済み・収集中、2026-07-26)**: 探索結果を閲覧した後の候補であることを明示し、`xauusd-15m-bearish-fvg-trend-down-forward-20260726`をevent-study journal sequence 83へ`2026-07-26T02:28:23.067Z`に登録した。対象はXAUUSD 15分のbearish FVGのみ、gap 3bps以上、impulse body比率0.60以上、48本以内のfirst retest、far boundary保持、シグナル開始前に閉じた最新レジームが`trend_down`、最大age 1本とする。volatilityとsessionは固定せず、後付けで追加しない。主要指標は16本後(4時間)のmean directional return、補助horizonは4/48本、target 10bps、最低50 event、configuration trial 1、population `live`。登録時刻以前のsignalは永久に不適格とし、15分境界へ切り上げた`signal_from: 2026-07-26T02:30:00.000Z`を固定する。主要horizonが確定したeventだけを前向き証拠として集計する
- **FVG前向き選択契約(2026-07-26)**: `fair_value_gap_retest`を`fvg_retest_event_study_v2`へ更新し、一次集計へ入る母集団を`signal_from` inclusive / `signal_to` exclusive、`direction` 1つ、`regime_filter.directional` 1つと任意の単一volatilityで固定できるようにした。レジームはシグナル足自身を使わず、シグナル開始前に名目close済みの最新分類だけをas-of結合する。期間外、反対方向、prior regimeなし、stale、regime不一致を別々に数え、`byBranch`と研究ジャーナルには選択済み分岐だけを渡す。これにより履歴を再取得しても登録前イベントが全体集計へ再混入しない。収集途中で閾値、方向、レジーム、主要horizonを変える場合は同じhypothesis IDを再利用せず、新仮説として登録する
- **FVGシグナル足の分岐別確保(2026-07-26)**: `usedSignals`が両分岐で共有された単一集合だったため、先に検出されたbullish FVGがbearish FVGのシグナル足を占有し、`direction`で凍結した一次母集団から他分岐由来の理由でeventが消えていた。しかもどちらが先に到達するかは読み込み窓の開始位置で変わり、`count`は`definitionHash`に入らないため同一定義ハッシュのまま標本が変わった。同一`signal_from`・`direction: bearish`で古いバーを3本減らすだけでbearish eventが1件から2件へ変わる再現を確認し、シグナル足の確保を分岐ごとに分離した。同一分岐内の競合は同じシグナル足を共有するため件数と測定値は履歴長に対して安定し、変わるのは由来FVGの表示だけになる。`quality.overlappingSignalsExcludedByBranch`で除外の帰属を分岐別に出す。sequence 83の前向き仮説はこの修正後の実装で収集する
- **FVG前向き初回実機確認(2026-07-26)**: XAUUSD 15分を一時選択し、上記の固定契約で初回read-only取得を実行後、60分へ復元した。TradingViewが返した300本の最新確定足は`2026-07-24T20:45:00.000Z`で、`signal_from`より前だった。検出済み22 FVG eventは全件`signalBeforeWindowExcluded`、選択母集団は0件、反対方向・regime不一致・stale結合は0件だった。週末のため期待どおり新規証拠はなく、journalには空の結果を追記しない。この確認は登録前履歴が前向き集計へ混入しないことだけを示す
- **日跨ぎセッション対応(2026-07-25)**: `session_auction` および `failed_breakout` 条件において、同一local day制限 (`on one local day`) を解除し、`range_start: "22:00"`, `range_end: "06:00"`, `auction_end: "12:00"` のような日付・日付境界を跨ぐセッションウィンドウ（Cross-Day Session Support）に対応した。相対分（`relativeMinute`）計算、24時間未満の厳格な合計スパン検証、およびアンカー日付（`anchorDate` / `anchorWeekday`）への決定論的マッピングを行う `localizeAnchor` (DST切り替え安全な24h減算 `barMs - 86_400_000` を使用) を導入し、Mapベースの $O(N)$ グルーピングを実装した。単体テスト (`sessionAuctionStudy.test.mjs`, `failedBreakoutStudy.test.mjs`) および MCP 統合テスト (`server.test.mjs`) がパス。
- **複合条件 DSL / 組み合わせ表現(2026-07-25)**: `run_market_event_study` へ `composite_condition` (`schemaVersion: "1.0"`, `methodologyVersion: "composite_condition_event_study_v1"`) を追加した。2〜4つの素条件（`session_auction`, `failed_breakout`, `fair_value_gap_retest`, `session_exhaustion_handoff`, `event_aftershock_retest`）を組み合わせる `intersection` (AND, 相互ペア近接 `pairwise_span`), `filter_gate` (Primary gated by secondary, `primary_anchored_lookback`), `union` (OR, 対立シグナル `ambiguousBothSides` 自動除外) 演算子を実装。アライメント時間窓 `max_alignment_bars` (0〜24本) と `require_same_direction` 方向整合制御を完全な確定足 Point-in-Time 保証のもとで評価。近接複合イベントの評価窓重複を防ぐ `overlap_policy: "exclude_later_event"` (既定, `quality.overlappingEventsExcluded` にカウント) と deduplication・時系列ソートを実施し、リサーチジャーナル連携およびサブエージェントレビュー（7基準パス）を完了。単体テスト (`compositeConditionStudy.test.mjs`: `overlap_policy` 除外テスト、3〜4条件 `pairwise_span` 境界テスト、`filter_gate` / `union` テスト) および MCP 統合テスト (`server.test.mjs`: `alignmentRule` / `overlapPolicy` 契約アサート) がパス (全441件パス)。
- **複合条件 DSL v2 否定・順序・レジームゲート拡張(2026-07-25)**: `run_market_event_study` へ複合条件 DSL v2 (`schemaVersion: "1.0"`, `methodologyVersion: "composite_condition_event_study_v2"`) を追加実装した。否定・排他条件 (`negation`, Primary条件発生時に近接時間窓 `[-lookback_bars, +lookahead_bars]` 内で Exclusion条件が非発生であることを要件化) および 時系列順序条件 (`sequence`, First条件発生後 `1`〜`sequence_window_bars` 以内に Second条件が発生した場合のみ後続シグナル化) 演算子を追加した。また、シグナル確定足直前までのPoint-in-Time判定に基づく確定足市場レジームフィルタ (`regime_gate`: `directional`, `volatility`) を複合条件節内に直接指定可能とした。旧 `v1` 仕様との完全な下位互換性を維持し、確定足依存性と過小評価/排除件数の決定論的集約を単体テスト (`compositeConditionStudyV2.test.mjs`) および MCP 統合テスト (`server.test.mjs`) で固定した (全448件テストパス)。
- **検証状況**: 代表化・除外カウント、同一時刻拒否、無効ポリシー値拒否、Bonferroni α計算(最大試行数10万件の精度含む)、FVG 検出・再テスト・境界保持判定、日跨ぎセッション評価、および複合条件 DSL (overlap_policy 除外、3〜4条件 pairwise_span 境界、filter_gate, union, MCP 配線) 評価を単体・MCP統合テストで固定した

### #37 市場レジーム分類(`compute_market_regimes`) 🟡 台帳・一括・session分解実装、他要因は継続

- **目的**: trend/range、低/高volatility、相関状態、session、重要イベント近接を決定論的に分類し、手法の適用環境と停止環境を発見する
- **契約**: 閾値、lookback、使用特徴量、版を明示し、各バーに当時利用可能だった証拠だけでlabelを付ける。未来全期間の分位点を過去labelへ遡及適用しない
- **評価**: Strategy Tester台帳と厳密時刻で結合し、regime別の取引数、期待値、PF、DD、MAE/MFEを返す。少数regimeを全体成績へ隠さない
- **初版実装(2026-07-21)**: `compute_market_regimes`はactive chartのexact symbol/timeframeを拘束し、Bar Replay中を拒否して最大5,000本のロード済み確定OHLCだけを読む。trend lookbackの効率比と現在ATR単位の方向移動から`trend_up`、`trend_down`、`range`、`transition`を分類し、現在ATR%をその時点までのtrailing ATR%中央値で割って`low`、`normal`、`high` volatilityを分類する。lookbackと全閾値は入力へ明示され、未来分位点や全期間fitを使用しない
- **結果契約**: current label、全分類barのdirectional/volatility/combined分布、combined label遷移回数、形成中足除外、非連続timestamp、minimum classified barsを返す。明細は直近最大500件に制限し、集計は全分類barを使用する。閾値探索、ランキング、予測、売買許可は返さない
- **検証状況**: trend/rangeの分離、trailing volatility expansion、将来bar追加前後で同一時刻labelが不変であること、形成中足除外、非連続timestamp報告、MCP chart binding/read-only履歴取得をユニットテストで固定した
- **台帳結合実装(2026-07-21)**: `run_strategy_regime_analysis`は既定dry-runでexact chart、保存済みPine ID/版、入力、regime閾値、coverage条件を固定する。confirm後に最大20,000本(既定20,000本)のロード済み確定OHLCから全regime labelを内部生成し、Strategyを一時追加、input settle、完全ledger収集、所有確認付き削除、元chart fingerprint照合を行う。各closed tradeはEntry時刻までに名目close済みの最新barだけへas-of joinし、Entry足の未確定OHLCを使わない。明示した最大regime ageを超える証拠とOHLC coverage外の取引は除外する
- **実機coverage修正(2026-07-21)**: USDJPY 4HのTurtle/RSI2完全台帳(2020年開始)に対し、当初の5,000本上限ではregime証拠が2023年以降に限られ、結合率が約49%となった。チャートに10,000本以上をロードしてもツール側が直近5,000本だけを読む問題だったため、専用上限と既定値を20,000本へ拡張した。通常の`compute_market_regimes`公開応答上限は5,000本のままとする
- **台帳結果契約**: joined coverageと除外理由を分母付きで返し、directional、volatility、combined regime別にTradingView台帳profitを用いたPF、期待値、勝率、closed-trade equity DD、run-up/drawdown coverage、commission coverageを集計する。raw ledger/OHLC、trade明細、regimeランキング、自動採用は返さない。完全ledgerでない、件数不一致、join 0件、cleanup/chart復元失敗はblockedとする
- **台帳結合検証**: 同一Entry足の終値を参照せず直前close済みlabelへ結合すること、regime別PF/期待値、古い証拠除外、不完全ledger拒否、dry-run境界、一時Strategy削除、chart fingerprint復元を単体・MCP統合テストで固定した
- **一括分析実装(2026-07-21)**: `run_strategy_regime_matrix`は最大12件の明示symbol/timeframe/Pine/input jobへ同一のregime・join契約を適用し、直列にOHLC取得、完全台帳収集、regime結合、Strategy削除、元chart復元を行う。900秒既定・最大1,800秒のsoft deadline後は新規jobを開始せず、個別計算失敗は行として継続し、復元失敗時だけ後続を停止する。各jobのledger ID、証拠品質、coverage、全体およびregime別指標を保持するが、異なるreport通貨を合算せず、ランキングや自動採用を返さない
- **一括履歴ロード(2026-07-21)**: 実機でsymbol/timeframe切替直後は要求20,000本に対して300本しかなく、2024年開始の台帳とのregime joinが0〜2.5%になったため、`load_more_bars`を追加した。job切替後・OHLC取得前に最大20,000本を下位API上限5,000本ずつ最大4回ロードし、要求数、試行数、実追加数、追加可否を各jobへ記録する。履歴ロードは対象jobのseries cacheを増やす操作としてdry-runへ明示し、途中で履歴終端なら追加0または`moreAvailable:false`で打ち切る。2026-07-21の実機再検証ではsymbol/timeframeを離れて戻ると300本へ戻る場合があり、別jobや後続呼び出しへのキャッシュ保持は保証しない。各job内でロード直後に取得・評価する契約とする
- **session分解(2026-07-21)**: 単体・一括regime分析へ任意の1〜8件のIANA timezone、開始・終了時刻を追加し、各closed tradeのEntry時刻を東京/London/New York等の窓へDST・日跨ぎ・session開始曜日込みで決定論的に分類する。既定の`all_matches_non_exclusive`は重複時間帯を全該当sessionへ含める。`first_match_exclusive`を明示した場合は入力配列順を優先順位として最初の一致だけへ割り当て、各取引を最大1sessionに固定する。非該当はどちらも`outside_defined_sessions`へ残す。policyと排他時のpriorityを定義・結果へ明示し、最良sessionの選択は行わない
- **重要event近接(2026-07-22)**: `run_strategy_regime_analysis`と`run_strategy_regime_matrix`へ任意の`event_proximity`を追加した。callerが1〜200件のcanonical UTC予定時刻、明示的なcalendar取得範囲`coverage_from`/`coverage_to`、前後0〜1,440分窓を渡し、各closed tradeのentry時刻を半開区間`[event_time - before, event_time + after)`で集計する。calendar範囲内は`near_scheduled_event`または`outside_scheduled_event_window`、範囲外は比較不能な`outside_event_calendar_coverage`として必ず分離する。初回XAUUSD実機で取得範囲外の1〜4月取引が窓外群へ混入したため、PFを採用せずこの契約へ是正した。同時刻、ID、非canonical時刻、範囲外eventは拒否し、calendarの実績値、将来のイベント、価格bar、過去の暦を暗黙取得・補完しない。定義hash、dry-run、結果契約へ件数・範囲・窓を残し、価格regime・session集計と別軸でPF等の記述統計を返す。回帰テスト後、MCP再起動済み実機で再検証する
- **実機E2E(2026-07-22、是正後)**: XAUUSD 60分足で3,000本(2026-01-19〜07-22)を使い、Session-Selective Turtle Router v1の完全台帳249 closed tradeのうち、同一時刻を代表化した米国high 38 scheduled timestamp(2026-05-01〜07-22)で検証した。前30分・後120分窓はnear 6件(PF 0.166)、同一calendar coverage内の窓外は10件(PF 1.086)、calendar coverage外は17件(PF 1.666)となり、初回の窓外29件が後2群へ正しく分離された。near対coverage内窓外は6対10と少なく、かつregime joinは33/249件で最低80%未達のため、event近接の有効性・PF差を採用根拠にしない。一時strategyを除去し、XAUUSD/60分足と既存3 Studyのfingerprint復元を確認した
- **相関状態初版(2026-07-23)**: 読み取り専用`compute_correlation_regimes`を追加した。primary/referenceの別ペインをsymbol・timeframeまで二重拘束し、各市場の形成中足を除外、exact UTC timestampで一致するclosed barだけを使う。対数close-to-close returnのrolling Pearson correlationを`strong_positive`/`positive`/`neutral`/`negative`/`strong_negative`へ分類し、期間window・閾値・alignment policy・coverageを明示する。欠損時刻はforward fillせず、相関が因果・安定関係・売買判断を意味しないことを契約へ残す。単体とMCP tool一覧を含む380テストで固定し、実機E2EはMCP再起動後に行う
- **相関状態実機E2E(2026-07-23)**: EURUSD/DXYを各60分足・直近300本へ一時配置し、primary 299/reference 299 closed barのうちexact UTC一致297本から20本rolling observation 277件を作成した。欠損2時刻は補完されず、quality issueなし。直近20本相関は-0.916で`strong_negative`となり、EURUSDとDXYの逆方向連動を記述的に確認した。第2ペインはXAUUSD 60分足と既存3 Studyへ復元し、全chart contextを照合した。この結果は因果・将来の持続・売買根拠を示さない
- **連続性品質修正(2026-07-23)**: exact timestampで整列した後にも、異なる市場の取引時間差で隣接returnの間隔が不揃いになり得る点を是正した。相関計算は観測値を暗黙に除外せず、名目時間足の1.5倍超の間隔を`irregularIntervals`として数え、`one_or_more_non_contiguous_bar_intervals`をquality issueへ残す。修正後の同一EURUSD/DXY 60分・300本E2Eでは、297 aligned bar/277 observationと直近-0.916は不変のまま、週末をまたぐ不連続2件を検出して`partial`を返した。第2ペインはXAUUSDと既存3 Studyへ復元済み
- **相関台帳as-of結合(2026-07-23)**: `run_strategy_regime_analysis`へ任意`correlation_regime`を追加した。参照chart index、symbol、同一timeframe、rolling window/threshold、最大証拠ageを明示し、参照chartと両OHLCを二重拘束して相関観測を生成する。各closed tradeはentry前に名目close済みの最新相関labelだけへ結合し、未取得・future・stale証拠は取引を落とさず`outside_correlation_evidence`へ分離する。相関結合率が既存minimum coverageを下回れば`partial`とし、相関計算の不連続品質も上位quality issueへ伝播する。単体、MCP一時Strategy追加・削除・chart復元を含む382テストで固定し、実機E2Eは再起動後に行う
- **相関台帳as-of実機E2E(2026-07-23)**: EURUSD 60分・Session-Selective RSI2 Router v1の97 closed tradeを、同じ60分のDXY 3,000本・20本rolling相関へ結合した。primary/reference各2,999 closed barから2,975 exact-aligned bar、2,955相関観測を生成し、regimeへ結合済みの16件のうち15件(93.75%)が`strong_negative`、1件が`outside_correlation_evidence`となった。strong-negativeのPF 1.295は、主regimeのOHLC coverageが16/97件(16.49%)で最低80%未達、かつ相関の不連続25件があるため、採用根拠にしない。一時Strategy削除とprimary fingerprint復元後、DXYをXAUUSDへ戻し、EURUSD/XAUUSDと全既存Study・active第2ペインを照合した
- **相関一括as-of結合(2026-07-23)**: `run_strategy_regime_matrix`にも同じ`correlation_regime`を追加した。参照ペインはjob実行中に変更せず、誤って異なる時計の観測を混在させないため、指定時は全jobのtimeframeが参照chartと一致しなければ開始前に拒否する。各jobは一時切替後の主chartと不変の参照chartを再拘束して相関を計算し、個別の`correlationEvidence`、as-of結合結果、連続性品質を返す。`load_more_bars`指定時は、参照ペインにも同じ本数をjob開始前に一度だけロードし、プレビュー・結果へ試行数と追加本数を残す。二画面・二jobの統合テストで、プレビュー契約、相関groupへの全取引結合、参照ペインの一回だけの履歴ロードと非変更、各job後と最終の主chart復元を固定した
- **相関一括as-of初回実機E2Eと是正(2026-07-23)**: EURUSD RSI2/XAUUSD Turtleの60分・各3,000本をDXY参照で実行した。主chartは3,000本ロードされた一方、旧実装では固定参照DXYが300本のままで、EURUSDは相関結合0/16件、XAUUSDは3/34件となった。両jobは`minimum_*_coverage_not_met`で`partial`となり、PFを誤って採用しなかった。これを受け、参照にも一回だけ同じ履歴ロードを行うよう是正した。是正後E2Eでは参照DXYへ3,000本を一回追加し、EURUSDは2,955相関観測・15/16件(93.75%)、XAUUSDは2,842観測・33/34件(97.06%)を結合した。EURUSDの`strong_negative`15件はPF 1.295、XAUUSDはnegative 19件PF 0.713/strong-negative 10件PF 0.990だったが、主regimeのOHLC coverageが各16/97件(16.49%)、34/250件(13.60%)で80%未達かつ不連続timestampも検出されたため、いずれも採用根拠にしない。一時Strategy削除、各job後の主chart fingerprint復元、最後のDXY→XAUUSD復元、EURUSD/XAUUSDの既存Studyとactive第2ペインを照合した
- **混在時間足の相関一括結合(2026-07-23)**: 既定の不変参照方式を維持したまま、`correlation_regime.allow_reference_timeframe_switch:true`を明示した場合だけ、参照ペインのsymbolを固定して各jobのtimeframeへ一時切替できるようにした。参照の履歴はjobごとにロードして相関捕捉後ただちに戻す。参照transaction失敗、主または参照fingerprint不一致は`restore_failed`として後続jobを停止し、最終応答にも両ペインの復元状態を残す。実装中の初回実機では、参照を4時間へ切り替えた後にStrategy Tester台帳を読む順序だったため、XAUUSD jobが参照DXYの台帳を読み `strategy ledger symbol changed` で失敗した。台帳収集を参照切替より先へ移し、この順序を統合テストで固定した。再起動後のE2EではEURUSD 60分 RSI2(97 trade)とXAUUSD 4時間 Turtle(154 trade)をDXY参照で完走し、各主/参照fingerprintと最終DXY 60分への復元を確認した。EURUSDの相関結合は15/16件(93.75%)、XAUUSDは18/46件(39.13%)だった。両jobとも主regime coverageが16.49%/30.07%で80%未達、XAUUSDは相関coverageも未達かつ非連続timestampを検出したため、PFを採用根拠にしない。終了後は利用レイアウトとして第2ペインをXAUUSD 60分へ戻し、既存Studyを照合した
- **実機E2E(2026-07-21)**: USDJPY 4H、2020-01-01〜2026-07-21の完全台帳でTurtle v4.0は182/183件(99.45%)を結合し、全体PF 1.253、transition PF 1.486(107件)、range PF 0.961(69件)。RSI2 v2.0は226/230件(98.26%)を結合し、全体PF 0.918、transition PF 1.156(99件)、range PF 0.769(126件)。両実行とも一時Strategy削除と元chart fingerprint復元を確認した。Forex週末等の非連続timestampは補間せず通知するため、評価本体はcompleteでもツール全体はpartialとなる
- **多重参照シンボル相関一括結合(2026-07-25)**: `run_strategy_regime_matrix`の各jobへ個別の`correlation_regime`オーバーライドを追加し、jobごとに異なる参照シンボル(例: EURUSDにはDXY、USDJPYにはUS10Yなど)を指定可能にした。参照シンボルが現在の参照チャートと異なる場合は`allow_reference_symbol_switch: true`を必須とし、各jobで一時的に参照チャートのシンボル/タイムフレームを安全に切り替えて相関証拠を収集後、確実に元のチャート状態へ復元する。マトリックス内に複数の参照シンボルが存在する場合は`definition`・`execution`へ`uniqueReferenceSymbols`と`referenceComparisonCount`を算出して記録し、多重比較の参考警告`multiple_reference_symbols_inspected_in_matrix`を`inferenceWarnings`へ付与する。全初期参照チャートの復元チェックとフェイルクローズな状態維持を単体テストで固定した
- **3ペイン以上の不変参照(2026-07-25)**: jobごとに異なる参照ペインを使う構成で、参照ペインの履歴が一度もロードされない欠陥を是正した。従来の一括事前ロードはmatrix直下の`correlation_regime`が指定された場合だけ動き、job個別の`correlation_regime`だけを使う構成では`onceBeforeJobs`が偽になり、かつ非切替経路が`loadMoreHistory`を呼ばないため、参照ペインは既定の約300本のまま相関計算に使われていた。是正後は、どのjobもsymbol/timeframeを切り替えないペインを不変参照と判定し、matrix開始前に各ペインへ一度だけ`load_more_bars`をロードする。切替を伴うペインは復元で追加本数が失われるため従来どおりjob内でロードする。`execution.invariantReferenceChartIndices`と結果の`invariantReferenceHistoryLoads`(ペインごとの試行数・追加本数・継続可否)を返す。3ペイン(EURUSD×DXY、XAUUSD×US10Y)の統合テストで、両参照ペインへの一度だけの履歴ロード、jobごとの相関証拠、全ペインの復元を固定した
- **残タスク**: より長いcalendar coverageと十分な取引数による重要event近接の再検証。3ペイン以上の実機E2E

### #38 特徴量と将来結果の関係(`compute_feature_outcome_relationships`、優先度: 中・規模: 中〜大)

- **目的**: RSI/MAだけでなく、ATR収縮率、実体・ヒゲ比率、連続性、ギャップ、相関変化、セッション位置などから次に検証すべき仮説候補を見つける
- **境界**: 売買判断や「最適閾値」を直接返さず、欠落率、分布、将来horizon別効果、fold安定性、多重試行数を返す。特徴量算出は確定足かつpoint-in-timeで決定論的に行う
- **リーク防止**: 正規化、閾値、特徴量選択を全期間でfitしない。trainで決めた変換をtestへ固定適用する
- **初版実装(2026-07-21)**: active chartのexact symbol/timeframeを拘束し、Bar Replay中を拒否して最大5,000本のロード済み確定OHLCだけを読む。`atr_compression`、`body_direction`、`wick_imbalance`、`directional_streak`、`range_position`、`gap_direction`を選択可能にし、ATR lookbackとそれ以前のATR中央値、直近range、直近close方向、当該確定足のOHLCだけでbucketを決める。全期間分位点、未来fit、forward fill、閾値探索、ランキングは使わない
- **結果契約**: signal足closeをevent referenceとして、後続の観測済み1〜250本のforward return、max upside、max downside、positive rateをfeature/bucket/horizon別に集計する。各barでの因果や売買方向を主張せず、intrabar ordering・fill・コスト・PFを扱わない。最大12件の非重複fold、最新最大500件のlabelled observation、形成中足・不規則timestamp・warmupを品質情報として返す
- **horizon時計(2026-07-21)**: horizonは`subsequent_observed_bars`であり、週末や休場をforward fillせず、その後に実際に観測されたN本を数える。calendar gapを跨いだreturnも市場再開時の価格変化として含め、`horizonClock: observed_market_bars`、`contiguousBarsRequired: false`、`calendarGapsIncluded: true`を返す。短期連続反応を測る#36の`contiguousBarsRequired: true`とは異なる母集団であり、無言で比較しない
- **研究ジャーナル連携(2026-07-24)**: `configuration_trials`と任意`journal`を追加し、既存のappend-onlyイベント研究ジャーナルへ`feature_outcome_relationships`証拠を直接記録できるようにした。feature/bucket/horizonごとの`meanForwardReturn`、`medianForwardReturn`、`positiveRate`、`meanMaxUpside`、`meanMaxDownside`を保存し、方向調整returnや約定結果へ変換しない。計算定義と取得範囲から`definitionHash`/`studyId`を決定論的に作り、試行構成数はevidence hashへ含める。旧イベント研究recordは省略フィールドのまま既存hashを維持し、記録失敗時も計算結果を保持して構造化エラーを返す
- **限定特徴量×レジーム条件(2026-07-24)**: `compute_feature_outcome_relationships`へ任意`regime` filterを追加した。呼出側はdirectional regimeと任意のvolatility regime、全レジーム閾値を事前固定し、一致する同じsignal足の確定レジームだけを残して特徴量結果を集計する。レジームは当該足までのOHLCだけで算出し、結果は後続観測足だけを用いるため未来情報をlabelへ混入させない。全組合せをランキングする機能は設けず、filter、除外数、未分類数、レジーム品質を定義・応答・研究証拠へ残す
- **前向き特徴量選択契約(2026-07-27)**: `feature_selection`は特徴量と有効bucketを1つに固定し、`features`との併用を拒否する。`signal_from` inclusive / `signal_to` exclusiveはsignal bar時刻にだけ適用し、登録前の特徴量イベントを再読み込み時に一次集計へ混入させない。窓前後・別bucketの除外数、固定selectionと窓を定義・journal evidenceへ残す。これにより特徴量×方向×レジームを、探索結果と分離した未使用期間で収集できる
- **XAUUSD日足のtransition特徴量探索(2026-07-27)**: 5,000本(2007-04-04〜2026-07-26)、ATR14/基準50、trend lookback20の`transition`だけを対象に、2010-15 / 2015-20 / 2020-26の3foldで5日後returnを閲覧した。ATR圧縮(試行9)は`compressed`が117件で全体+0.435%だったが、foldは+0.519% / +1.355% / -0.823%と反転した。連続3本(試行10)は`down_streak`が203件で全体+0.235%だが、foldは+0.118% / -0.079% / +0.543%で安定しない。`up_streak`も342件で全体+0.291%、全foldが正で、transition後の平均回帰という仮説に反した。金の長期上昇ドリフトと区別できず、どちらも前向き仮説へ登録しない
- **同一レジーム基準との差分(2026-07-27)**: `feature_selection`時は、同じsignal時刻窓・同じレジームを通過した全signal足を参照母集団として保持し、選択bucketのreturn/positive rateとの差分をhorizon・fold別に返す。選択母集団は参照母集団に含まれるため独立標本の検定ではなく、serial dependence・多重試行・コストも補正しない。この対照を必須にして、金の無条件上昇ドリフトを特徴量の情報と誤認しない
- **EURUSD 50分前向き候補の基準監査(2026-07-27)**: 前向き収集前の履歴だけを`signal_to`で固定し、`lower_wick_dominant × trend_down`を同一trend_down基準と比較した。選択12件の5本後平均は+2.01bp、基準51件は+4.85bpで差は**-2.83bp**、positive rate差も-5.88ptだった。fold差は初期+13.38bp / 中期-5.70bp / 直近-5.99bpで、選択条件の優位は再現しない。登録済み仮説は反証可能な前向き収集として残すが、採用候補へ昇格させない
- **EURUSD 50分の基準差分探索(2026-07-27)**: `upper_range × trend_up`(試行11)は選択67件に対して基準68件で、選択が基準のほぼ全体を占め差分+0.14bpも情報量がないため除外した。`bearish_body × transition`(試行12)は選択580件、基準2,421件で5本後差分-0.14bp、positive rate差+0.72ptだった。fold差は-1.19bp / +0.35bp / -0.11bpで実質ゼロかつ安定しない。単独の弱気実体は同一transition基準に追加情報を与えず、前向き仮説へ登録しない
- **合成シンボル対応とドリフト基準値(2026-07-27)**: `SYMBOL_SCHEMA`と研究ジャーナルの`SYMBOL_PATTERN`へ1つのスラッシュを許可し、`OANDA:XAUUSD/OANDA:XAGUSD`のようなTradingViewレシオスプレッドを既存の全研究ツールへ束縛できるようにした。各脚は従来どおり48文字までで、脚が空のものと2つ以上のスラッシュは拒否する。スプレッド専用の研究ツールは不要で、チャート側がスプレッドになるためfeature study・event study・regime分類がそのまま適用できることを実データで確認した(観測4,935、warmup 64、不規則timestamp 1,020を非補間)
- **無条件ドリフト実測(2026-07-27)**: 同一期間2007-04〜2026-07、同一設定、各4,930/4,914観測で5系列の無条件平均先行リターンを測った。5日先/21日先で、XAUUSD単体 +0.2152%/+0.8931%、XAU/XAG +0.0793%/+0.3252%、EUR/GBP +0.0305%/+0.1238%、AUD/NZD +0.0122%/+0.0474%、EURUSD単体 -0.0113%/-0.0443%。脚の性質が近いほどドリフトは相殺され、AUD/NZDは金単体の約18分の1まで落ちた。バケット別平均を件数で加重平均して復元した値であり、ペイロードを増やさずに厳密に出せる
- **スプレッド構成の結論(2026-07-27)**: **EURUSD単体のドリフトが既にAUD/NZDスプレッドと同水準**であり、FXにはそもそも金のような強い上昇ドリフトが存在しない。今セッションで全ての見かけの優位を偽装していたのは金のドリフトであって、スプレッド化はそれを避ける手段の1つにすぎず、優位そのものを生まない。FVG市場横断検証でEURUSD/GBPUSDが振るわなかったのも、ドリフトに助けられなかったためと整合する。XAU/XAGはレシオ自体が上昇トレンドを持ち金単体の3分の1までしか落ちないので中立ではない。**スプレッド構成へ移れば前進するという期待はこの測定では支持されない**。ただし5系列のドリフト基準値は、以後どの市場でも効果量がドリフトを超えているかを即座に判定する基準として残る
- **検証状況**: 上昇/下降系列でbucket化と将来分布、後続bar追加後も既存barのfeature labelが不変、形成中足除外、不規則timestamp非補間、公開MCPのchart拘束と応答上限を単体・統合テストで固定した。研究ジャーナル連携では新しい指標契約、冪等記録、試行数変更時のevidence hash差分、異種指標混入拒否、journal障害時の分析結果保持を単体・MCP統合テストで固定した。実機E2EはXAUUSD 4Hの300本で235観測、形成中1本除外、不規則timestamp 10件を非補間として確認した。これは探索用の短期窓であり、feature 6個×bucket×horizonを同時閲覧した結果を採用根拠にしない。十分な履歴を使う複数銘柄・fold検証と、事前登録した仮説によるout-of-sample証拠蓄積は次段

### #39 大口フロー代理証拠(`get_futures_flow_context`) ✅ 先物マッピング・ロール異常検出・Volume/OI比率拡張完了
- **目的**: 既存の週次COTに、利用可能ならCME/COMEX/CBOT/NYMEX通貨・金・銀・原油・株価指数先物の出来高、建玉、建玉変化、価格変化を加え、`price up + OI up`とshort covering等の候補を区別する
- **限界**: FX現物に集中取引所の完全な出来高や板は存在しない。先物出来高、TradingView tick volume、COTはいずれも大口動向の代理証拠であり、リアルタイム注文フローや主体別売買と断定しない
- **データ品質**: symbol mapping、取引所タイムゾーン、限月・ロール、公開遅延、改訂、first-seen時刻を保存し、将来公表されたOI/COTを過去判断へ混入させない
- **データ源調査(2026-07-21)**: CME公式のDaily Volume and Open Interest Reportは取引日終了時の速報で、確報は翌営業日のDaily Bulletinで公開される。無認証FTPには最新・日付別XLSXがあるが、速報/確報の版管理、公開時刻、schema安定性をAPI契約として保証しない。DataMine APIとリアルタイムmarket data APIは認証・entitlementを要求するため、資格情報なしのMCP初版で日次OIを推測取得しない
- **初版実装(2026-07-21)**: `OANDA:EURUSD→6E1!`、`USDJPY→6J1!`、`GBPJPY/GBPAUD→6B1!`、`XAUUSD→GC1!`の固定対応だけを受ける。TradingViewの配信契約に応じた`CME`/`CME_DL`、`COMEX`/`COMEX_DL` exchange aliasは同一rootに限って明示許可する。明示したchart indexのexact continuous futures symbolと日足をcontext/OHLCVで二重拘束し、最大5,000本のロード済み確定足を読む。Bar Replay中は現在COTとの時点混在を避けるため拒否し、chart、Pine、注文を変更しない
- **正規化**: 当日を含まない過去5〜250日volumeの平均・母標準偏差からZ-scoreと平均比を計算する。6JはUSDJPY方向へ符号反転し、6Bを使うcrossは`base_currency_single_leg`として保持する。elevated/subduedは参加活発度の記述であり、新規long/shortや主体を断定しない
- **日次OI・4象限拡張(2026-07-24)**: `schemaVersion: "1.1"` / `methodologyVersion: "futures_flow_context_v2"` へ更新。呼び出し元からの `open_interest_data` または対象チャート上にロードされた公式 Open Interest インジケーター (`Open Interest`, 厳格なタイトル/プロットID一致判定かつ arbitrary `plot_0` 誤判定防止策を適用) から日次OIを取得・自動結合。前日比建玉変化 (`openInterestChange`, `openInterestChangeRatio`) を計算し、先物変動 × 建玉変動の `long_build`, `short_build`, `long_unwinding`, `short_covering`, `neutral` 4象限分析を算出。対象銘柄方向の `targetOrientedQuadrant`（USDJPY / 6J1! の逆方向マルチプライヤー `-1` 対応）と原本 `futuresQuadrant` を両立出力し、標本期間全体の分布 (`distribution`) を算出。OI データ非供給/ミスマッチ時は従来どおり `status: "unavailable"` として完全な fail-closed 後方互換性を保持する。
- **マッピング拡張・ロール異常検出・Volume/OI比率(2026-07-25)**: 対象マッピングを FX 主要通貨ペア・クロス足（`AUDUSD→6A1!`, `USDCAD→6C1!`, `USDCHF→6S1!`, `NZDUSD→6N1!`, `EURJPY→6E1!`, `AUDJPY→6A1!`）、株価指数先物（`SPX500USD/US500→ES1!`, `NAS100USD/US100→NQ1!`, `US30USD/US30→YM1!`）、コモディティ先物（`XAGUSD→SI1!`, `WTICOUSD→CL1!`）へ拡張。連続繋ぎ足の限月乗り換えに伴う建玉の単日急変（`roll_anomaly_threshold` 既定20%）を自動検出し `quality.rollAnomalyBars` および `qualityIssues: ["contract_roll_anomaly_detected"]` へ記録。最新出来高と建玉の比率 `volumeOpenInterestRatio` を算出出力。単体テスト (`test/unit/futuresFlowContext.test.mjs`) および E2E テスト (`test/e2e/futures-flow-context.test.mjs`) がパス。
- **OI自動検出の不具合是正(2026-07-25)**: オンチャートOI自動検出が実装以来一度も機能していなかった。プロットはタイトルで一致判定される一方、値の取り出しが `bar.values[plot.id]` だったため、公式studyの `plot_0` / title `Open Interest` という実形では常に `undefined` となり、数値フィルタで全行が落ちて `unavailable` へ静かに縮退していた。既存テストはフィクスチャが `id: "open_interest"` を値キーにも使う実在しない形だったため素通りしていた。タイトル優先・idフォールバックへ修正し、実形(`plot_0` + タイトルキー)の回帰テストを追加。あわせて `limitations` が無条件に「日次OIは利用不可」と述べ、OI取得成功時に同一レスポンス内の象限ラベルと矛盾していた点を、実際の status に従う出力へ是正した
- **供給元の明示指定と深い履歴読み出し(2026-07-25)**: 集計OIインジケーターは公式名の厳格一致に該当せず、数百件のOI値を `open_interest_data` へ会話経由で渡すのも非現実的だったため、`open_interest_study_id` と任意の `open_interest_plot_title` を追加した。明示指定時は自動検出と異なり失敗を握り潰さず送出する(呼出側が選んだstudyなので沈黙は誤りを隠す)。あわせて `get_indicator_values` へ `plot_titles` を追加して上限を500→5,000本へ緩和し、500本超では `plot_titles` を必須化した(全プロット×数千本は利用不能な巨大応答になるため、深い読み出しは対象を明示させる)
- **期近OIは4象限に使用不可と判明(2026-07-25)**: `COMEX_DL:GC1!` 日足5,000本の実機検証で、期近単独OIの象限分布が `long_build` 23.1% / `short_build` 9.7% / `long_unwinding` 37.1% / `short_covering` 29.6% となり、**OI増加日32.8%に対し減少日66.7%**という約2:1の偏りを示した。20年間で建玉が3分の2の日に減り続けることは物理的にあり得ず、原因は期近が満期へ向かって建玉を減衰させるロール機構である(`rollAnomalyBars` 351件、観測の7.0%)。COT総建玉383,368に対し期近OIは193,009(約半分)で、総建玉ではないことも独立に裏付けられた。**期近OIによる象限ラベルは「手仕舞い」ではなくロールを測っている**
- **集計OIの入手と検証(2026-07-25)**: 全限月合算OIを返すコミュニティPine(QuantNomad系)を `open_interest_study_id` で読み、CFTC COT総建玉との独立照合で **383,317 対 383,368(差0.013%)** の一致を確認した。同窓でロール異常は**0件**(期近版351件)、日次増減は **48.8%/50.9%** と均衡し前後半でも安定。ただし**遡及可能な範囲は2022-12-12以降の906本(約3.6年)に限られる**。それ以前はゼロ2,094本や2015年の「1」など破綻値で、当該インジケーターが過去の限月構成を再構成できていない。SDF-Solutions系は330,714でCOT比−14%となり不採用
- **建玉4象限の優位性検証は不成立(2026-07-25)**: 事前登録 `gold-oi-quadrant-continuation-20260725`(sequence 61)。主要検定を「価格上昇日のうち `long_build` と `short_covering` の5日後リターン差、観測ラグ2営業日(CME確報基準)、デッドバンド `|ΔOI|/OI` 0.2%未満除外、最低100件、CIゼロ除外かつ3fold符号一貫」と凍結。結果は差 **+0.186%、95%CI[−0.331%, +0.704%]** でゼロを跨ぎ、fold符号も **+0.93%/−0.15%/−0.02%** と反転して**両基準とも不合格**。個別象限には信頼区間がゼロを除外するセルが多数現れたが、方向調整を戻した実リターンは4象限すべて **+0.35%〜+0.65%** で、同窓の**無条件5日ドリフト +0.486%(CI[0.312%, 0.660%])と区別できない**。金が1,798→4,070ドル(+126%)へ上昇した局面のドリフトを見ていたにすぎず、建玉方向は情報を持たなかった。同一価格方向のペアで差を取る設計が共通ドリフトを相殺して正体を露呈させた。単独セルだけを見ていれば優位性ありと誤認していた
- **建玉4象限の正式検証とジャーナル記録(2026-07-25)**: 手計算では証拠を記録できなかったため `run_external_label_study` を実装し、事前登録 `gold-oi-quadrant-continuation-20260725` に対して正式に流し直した(sequence 62、studyId `sha256:5f905489…`、evidence `sha256:0a1be356…`)。430観測すべてがバー時刻の完全一致で結合し、未一致・曖昧・重複はゼロ。観測ラグ2営業日、horizonは後続観測足(週末で窓が消えないこと)を実機で確認した。結果は主要比較 `long_build` h5 +0.537%(CI +0.236%〜+0.839%)対 `short_covering` h5 +0.351%(CI −0.070%〜+0.772%)、差 +0.186% でCIはゼロを跨ぐ。fold別の差は +0.924% / −0.212% / +0.037% と符号が安定しない。**事前登録の合格基準(CIゼロ除外かつ3fold符号一貫)を両方とも満たさず `inconclusive`**。なお `long_build` 単独のCIはゼロを除外するが、同窓の無条件5日ドリフト +0.486%(CI +0.312%〜+0.660%)と重なるため情報ではない。重複窓除外を適用すると430→82件(各32/17)となり事前登録の最低100件を満たせないため、重複を保持しCIが実効標本より狭いことを警告として明示した
- **日次建玉のfirst-seen蓄積(2026-07-25)**: 建玉は当該取引日の終了後に速報が出て確報へ改訂されるため、後からダウンロードした系列は当時見えていた値ではない。観測ラグで公表遅延は吸収できても改訂は補正できず、記録しておく以外に「その日に何が見えていたか」を復元する手段がない。実質金利で実証済みの追記専用ログ(所有者限定・0600・シンボリックリンク拒否・ロック所有権検証・連番連続性・**初回観測時刻の逆行拒否**)を `src/firstSeenStore.ts` へ抽出し、`realYieldHistory` を載せ替えた(既存7テストを安全網として維持、`acquireFileLock` を直接検証するテストのため委譲を残置)。その上に `src/futuresOpenInterestHistory.ts` を追加。**期近(`front_month`)と全限月合算(`all_months_aggregated`)を別系列として保持**する(同一銘柄でも別量であることが本調査で判明したため混同を構造的に防ぐ)。同一の銘柄・scope・日付について**値が変わった時だけ追記**し、無変更の再読み込みはログを太らせず速報→確報の改訂は残す。`getSeriesAsOf` は各日付について指定時点までに観測された最新値のみを返し、それ以降に初めて見た日付は埋めずに欠落させる。`coverage` で実際の蓄積状況(日数・改訂数・収集開始時刻)を返す。`get_futures_flow_context` が建玉を読むたびに自動記録し、**収集失敗はcontext取得を巻き込まない**(蓄積は副次的便益であり、失っても呼出側の結果を奪わない)
- **COTのfirst-seen蓄積(2026-07-26)**: `CotFirstSeenStore` を追加し、CFTC COTの銘柄・report date・正規化値ハッシュ・初回観測時刻を所有者限定の追記専用JSONLへ記録する。同一版は再読込しても追記せず、値が改訂された場合だけ新しい版を残す。`CotClient` は保存成功時にのみ`available_at`へローカルfirst-seenを返し、`point_in_time_status: observed_first_seen`を明示する。CFTCの公表時刻をreport dateから推測することはせず、収集開始前の履歴は引き続き過去検証に利用できない。保存障害はCOT取得自体を失敗させず、従来どおり`blocked`へ戻す。
- **COT公開スケジュールと観測証跡の分離(2026-07-30)**: `scheduled_available_at`はCFTC通常規則(火曜報告日に対応する金曜15:30 America/New_York)をDST対応で示す予定情報とし、祝日・公表延期・停止は将来、日付付きの公式CFTC通知を例外台帳へ保存してのみ補正する。これはローカルの`available_at`(first-seen)と別物であり、通常規則だけでは過去の公開事実を裏付けない。そのためpoint-in-time研究の適格性は引き続き`available_at`だけで判定し、収集開始前の履歴を遡及利用しない。
- **定期収集CLI・統合coverage(2026-07-26)**: `npm run collect:first-seen` は指定COT銘柄(既定EURUSD/XAUUSD、環境変数または反復`--cot-symbol`で明示)の直近52週と米10年実質金利を収集し、各first-seenログへ追記する。片方の外部取得が失敗しても他系列とcoverageを返し、終了状態を`partial`として監視側へ伝える。`npm run coverage:first-seen` はCOT・実質金利・先物OIを一つのJSONで集計し、日付数、改訂数、最初/最後の観測日を可視化する。OIはTradingViewチャートの明示したインジケーターだけから安全に取得できるため、CLIは蓄積済みOIのcoverage確認に限定する。初回実機ではCOT EURUSD/XAUUSD各250日、実質金利141日、GC合算OI249日で`complete`を確認した。
- **E2Eが収集の欠陥を検出(2026-07-25)**: 記録処理が `futures.observations` を読んでいたが、これは `observation_limit` で切り詰められた表示用配列だった。既定値では**直近20日しか永久に記録されず**、`observation_limit: 0` では**何も記録されないのに成功として報告**されていた。ユニットテストでは検出不能で(モックが返した件数だけ記録されれば通る)、実機E2Eで `observation_limit: 0` を渡して初めて `{recorded:0, unchanged:0, skipped:0}` の矛盾が表面化した。完全な観測列を収集側だけへ渡し応答へ混ぜる前に除去するよう是正。E2Eは収集先を一時ファイルへ切り替えて実運用ログを汚染せず、**建玉を取得できない設定は明示的に失敗**させる(静かにスキップする作りだったことが見逃しの原因だったため)。実機では `observation_limit: 0` でも230件記録、再実行で `unchanged: 230` かつ追記ゼロ、全件で `observation_date <= first_seen_at`・連番連続性・0600 を確認
- **蓄積の限界(明示)**: vintageは**前向きにしか貯まらず、収集開始前の日付は永久に復元できない**。また `get_futures_flow_context` を実行した日しか記録されないため系列に穴が空く。速報→確報の改訂を捉えるには同じ日付を複数回読む必要があり、1日1回の実行では確報しか見えない
- **速報→確報の観測窓(2026-07-31)**: 外部first-seen収集のlaunchd例を平日10:30/22:30 JSTの二回へ変更する。CMEの確報公開時刻を推測して保証するものではなく、同一取引日の値を少なくとも二つの時点で観測し、値が変われば既存の追記専用OIストアへ版として残すための運用上の対処である。heartbeat台帳も次回ジョブからrun間隔を記録する。
- **残タスク**: 認証済みCME日次統計provider (DataMine API / FTP Bulletin 自動取得。DataMineは認証が必要で、認証情報の投入と接続確認は利用者側の作業)、限月・expiry・roll calendar判定、先物現物スプレッド(Basis)追跡、CME確報Volumeとの独立検証、2022-12以前へ遡れる集計OI系列の入手、速報/確報を版として区別する取り込み(現在の記録は「観測した値」であって版の区別を持たない)、実機における複数銘柄（6E, 6J, 6B, 6A, 6C, 6S, 6N, ES, NQ, YM, GC, SI, CL）の継続実地検証。

### #40 セッションプロファイル(`compute_session_profile`) ✅ VWAP・PDH/PDL反動・品質拡張完了

- **目的**: 東京・ロンドン・NY別の高安、値幅、VWAP、出来高、前日高安からの反応を統一計算し、時間帯固有のEntry/Exit仮説を作る
- **契約**: DSTを含むIANA timezone、休日、session境界、volume種別を明示する。FXのtick volumeを取引所実出来高として表示しない
- **評価**: セッション開始からの経過時間、opening range、前sessionとの重なり、拡張率を#36/#37へ渡せる決定論的特徴量として返す
- **初版実装(2026-07-21)**: active chartのexact symbol/minute timeframeを拘束し、Bar Replay中を拒否して最大5,000本のロード済み確定OHLCを読む。1〜8件のIANA timezone sessionを受け、DSTと日跨ぎを現地時刻で処理する。曜日は各barの日付ではなくsession開始日で判定するため、金曜夜から土曜未明へ跨ぐsessionを分断しない
- **結果契約**: session-dayごとのOHLC、値幅、return、opening rangeと拡張率、高安到達分、coverage、volume coverageを集計する。直前sessionとのgapとrange overlapは、そのsessionが現在session開始前に確定済みの場合だけ結合する。形成中足は除外し、欠落足を補間せず、不完全日と不規則timestampを品質情報へ残す
- **volume境界**: `tickVolume`という項目名と`tradingview_bar_volume_unverified_tick_or_exchange_volume`種別を返し、symbolごとのTradingView volumeがFX tickか取引所出来高かを推測しない。全barにvolumeがあるsessionだけ合計し、部分欠落時はnullとcoverageを返す
- **拡張実装(2026-07-24)**: `schemaVersion: "1.1"` / `methodologyVersion: "session_profile_v2"` へ更新。セッション累計VWAP (`vwap`) と終値VWAP離脱率 (`vwapDistanceRatio`) を追加し、出来高欠落時は `null` 安全にフォールバック。前セッション高安 (`previousHigh`, `previousLow`, `previousClose`) と反動・テスト指標 (`testedPreviousHigh`, `testedPreviousLow`, `brokePreviousHigh`, `brokePreviousLow`, `failedPreviousHighBreak`, `failedPreviousLowBreak`) を各観察および `bySession` 出現率へ追加。網羅率低下 (`coverage < 0.5`) を `holidayOrEarlyCloseDetected` として検出・記録。全ユニットテストおよびMCP動作を固定済み

### #41 クロスアセット先行・遅行分析(`run_yield_price_nonconfirmation_study` / `compute_lead_lag_relationships`) ✅ Yield-Price event study・汎用lead/lag走査とも実装

- **目的**: FX、DXY、国債金利、実質金利、金、株価指数を厳密なUTC時刻で整列し、同時相関だけでなくlead/lag候補を検証する
- **安全性**: forward fillせず、休場・更新頻度・公表遅延が異なる系列を区別する。複数lag探索は試行数として記録し、全期間で最良lagを選んだ結果をOOS成績と呼ばない
- **出力**: overlap、欠落、lag別効果、fold安定性、符号反転、データ鮮度を返し、方向予測はAIが他証拠と統合する
- **Yield-Price初版(2026-07-21)**: 2つの明示`chart_index`をtarget/driverへ割り当て、両方のexact symbol/timeframeをchart contextと取得OHLCで二重拘束する読み取り専用event studyを実装した。driverのlookback変化が明示閾値を初めて超えたbarをimpulseとし、そのbarの名目close時刻より前に開始したtarget barを証拠へ使わない。targetとdriverの日足開始時刻が異なってもexact timestamp joinやforward fillを行わず、driver確定後に開始した最初のtarget barから評価する
- **非追随契約**: callerが`direct`/`inverse`関係、driver閾値(元系列のraw unit)、価格breakout lookback、非追随本数、逆方向close break条件、最大driver ageを事前指定する。期待方向のclose breakoutが非追随窓で成立した場合はeventを取消し、その後の限定窓で逆方向の構造close breakが成立した場合だけsignal eventとする。signal足closeは約定仮定ではなく参照価格であり、将来1〜250本の方向調整return/MFE/MAE/target到達を集計する
- **品質・境界**: 形成中足、prior不足、driver確定後のtarget欠落、stale driver、非追随窓不足、期待方向breakout、trigger不成立、重複signalを個別集計する。月足の可変期間は拒否し、Bar Replay中は実時間系列との混在を避けるため拒否する。最大5,000本/系列、event明細200件、fold 12件に制限し、生OHLCは応答しない。これはevent studyであり、コスト、fill、PF、収益性を証明しない
- **horizon時計(2026-07-21)**: 結果horizonは`subsequent_observed_target_bars`であり、calendar gap後の次のtarget足を次の1本として扱う。gapを補間も除外もせず、target/driver別の不規則timestamp件数と品質issueを返す。`horizonClock: observed_market_bars`、`contiguousBarsRequired: false`、`calendarGapsIncluded: true`、`forwardFill: false`を明示し、連続名目足を要求する#36と区別する
- **金利データ源の制約**: `get_real_yield_context`の米10年実質金利はローカルfirst-seenが2026-07-15以降しかなく、それ以前をpoint-in-time backfillできないため長期検証には使用しない。初回実機検証はTradingViewの日次`TVC:US10Y`を名目金利proxyとしてUSDJPYと組み合わせ、公式実質金利による検証とは別物として記録する
- **2ペインDXYゲート(2026-07-23)**: 3画面を作れない実運用環境向けに、固定Pine Study `Bushido DXY Context Gate v1`を追加した。`request.security("TVC:DXY", "D", ...)`内部で確定DXY closeの20日returnを計算し、`gaps_on`・`lookahead_off`で欠損を補完しない。`dxy_gate`は条件成立を`1`、不成立を`0`、未確定・データ不足を`na`として区別する。`run_yield_price_nonconfirmation_study`は任意`context_indicator`で対象USDJPYチャート上の正確なStudy名・plotを検証し、signal開始前に名目close済みの最新gateだけをas-of結合する。future、stale、棄却、利用不能を個別集計し、第3チャートOHLCの`context_regime`とは排他的に扱う。ゲート未指定時の既存2系列契約は維持する
- **2ペインDXYゲート実機E2E(2026-07-23)**: 固定Pineを新規保存・コンパイルし、USDJPY日足へ追加して`dxy_return_20`と`dxy_gate`の`1/0/na`を実値で確認した。USDJPY/US10Y日足2,000本、同一固定定義ではゲートなし111 eventに対し、ゲートあり48 eventとなり、DXY条件不成立66候補を`contextIndicatorRejected`へ分離した。ゲートありの金利上昇failure shortは16件で5本平均+0.073%、金利低下failure longは32件で5本平均-0.060%であり、サンプル・fold不足のため手法採用根拠にはしない。検証用Studyを削除し、EURUSD/XAUUSD 60分と既存5 Studyの復元を照合済み
- **DXY極性・3fold深掘り(2026-07-23)**: `context_indicator.accepted_gate_value`を追加し、既定`1`で互換性を保ちながらDXY 20日returnの上昇側`1`と低下側`0`を同じPine・as-of契約で対称評価できるようにした。固定3foldを2018-2020、2021-2023上期、2023下期-2026上期として比較した結果、唯一の継続候補は金利上昇failure shortの5本horizonだった。DXY上昇側16件は平均+0.073%、低下側24件は-0.305%、ゲートなし40件は-0.154%だったが、上昇側中央値は-0.181%、positive rateは31.3%に留まった。上昇側fold平均は+0.033% / -0.293% / +0.549%で符号不安定、20,000回bootstrapの上昇側平均95%区間は-0.359%〜+0.525%、上昇側−低下側の平均差+0.379%の95%区間も-0.237%〜+0.999%と0を跨いだ。long側も5本fold符号が負/正/負で、極性による安定化は確認できない。売買ルールとしては不採用とし、未使用期間で事前登録した前向き収集を行い、各方向・foldで十分な件数、コスト控除後の正期待、CI下限>0、パラメータ近傍安定性を満たした場合のみ再評価する
- **マルチラグLead/Lag拡張(2026-07-25)**: `schemaVersion: "1.1"` / `methodologyVersion: "yield_price_nonconfirmation_event_study_v2"` へ更新。ドライバーインパルス確定後のターゲット観察シフト幅 `driver_lag_bars` (0〜20) およびパラメーター・ラグ試行総数 `configuration_trials` を追加。点推定・信頼区間の無調整に対する警告 `inferenceWarnings` と、参照用Bonferroni補正アルファ `bonferroniAdjustedAlphaReference` (`0.05 / configuration_trials`) を決定論的に算出・出力。ドライバー鮮度 `driverAge` はラグシフト前の `baseTargetIndex` 起点で判定し、`driver_lag_bars` 増加による誤った `staleDriverEvidence` 棄却を排除。本機能は1回の呼び出しで1つのラグを指定する単一ラグ評価契約であり、複数ラグの横断探索は呼び出し側が `driver_lag_bars` を変えながら繰り返し実行し、その試行総数を `configuration_trials` に申告する運用を前提とする（自動クロス相関スキャンは対象外）。単体テスト（`test/unit/yieldPriceNonconfirmation.test.mjs`）およびMCPツール連携テスト（`test/unit/server.test.mjs`）がパス。
- **汎用lead/lag走査(2026-07-25)**: event studyとは別母集団の記述的分析として `compute_lead_lag_relationships` を追加した(`exact_timestamp_lead_lag_return_correlation_v1`)。2つの明示チャートの確定足close-to-close log returnを厳密なUTC時刻一致で結合し(forward fillなし、形成中足は除外)、`-max_lag_bars`〜`+max_lag_bars`の全ラグについて相関、Fisher z信頼区間、fold別相関と符号安定性(`foldStability.signStable`)を返す。ラグ符号の意味を契約として固定し、正のラグ(先行するreference returnと後続のprimary returnの対)だけを`tradableOnPrimary: true`とする。負のラグはprimary先行であり、primaryの売買には使えないことを明示する。**最良ラグの自動選択とランキングは実装しない**(`automaticLagSelection: false` / `ranking: false`)。走査したグリッドの極値を選んでその区間をOOS成績と呼ぶのは本契約が防ぐべき多重比較の誤りそのものであるため、全ラグを等しく返す。走査ラグ数×申告`configuration_trials`からBonferroni参考αを算出するが区間へは適用しない。完全共線のペアは`degenerate_correlation`として小標本と区別する。純関数テスト9件(planted lead検出、負ラグ非可用ラベル、全ラグ返却と最良ラグ非選択、Bonferroni参考α、exact join・非forward fill、形成中足除外、最小観測数、fold符号反転の検出、fold重複/範囲外拒否)とMCP統合テスト2件(束縛・生OHLC非返却、ペイン同一/銘柄不一致/Bar Replay拒否)で固定した
- **検証状況**: 日足開始時刻が22時間ずれたsynthetic系列でdirect yield-up failure、driver確定前target除外、期待方向breakout取消、inverse関係、MFE/MAEの0下限を純粋テストへ固定した。公開MCP経路でも2chart拘束、並列OHLC取得、as-of join、short eventを固定した。実機E2EはUSDJPY/US10Y日足を各約5,000本ロードし、固定定義で722 impulse、191 eventを取得した。金利上昇failureのshort 90件は1/5/10/20本の平均方向調整returnがすべて負で棄却。金利低下failureのlong 101件は全体5本平均+0.166%だったが、前半fold +0.056%に対して後半+0.362%、10/20本は前半負・後半正と不安定なため未採用とした。両ペインのsymbol/timeframe/Studyは元へ復元済み。

### #42 仮説・実験ジャーナル(`register_strategy_hypothesis` / `record_strategy_experiment` / `compare_strategy_experiments`) ✅ 実装・実機検証完了

- **目的**: 仮説、変更理由、ベースライン、事前評価契約、実験結果、採否、次の変更をappend-onlyで結び、同じデータを繰り返し見た研究者自由度を可視化する
- **識別**: hypothesis ID、experiment ID、親実験ID、definition hash、Pine版、dataset/evidence hash、methodology versionを保存する。同じIDへの異なる定義上書きやOOS結果の削除を拒否する
- **比較**: 同一契約の実験だけを自動比較し、IS、OOS、walk-forward、stress、liveを列として分離する。異なるコスト、期間、symbol/timeframe、methodologyを無言でランキングしない
- **保存境界**: 既存のライブ分析ジャーナルとは別のローカルJSONLを使い、OHLC原本、認証情報、口座情報を保存しない。ロック、stale lock回収、所有権、原子的追記は既存ジャーナル実装を流用する
- **実装(2026-07-20)**: `TRADINGVIEW_MCP_STRATEGY_RESEARCH_JOURNAL_PATH`または`~/.tradingview-mcp/strategy-research-journal.jsonl`へ、仮説登録と実験記録をsequence付きappend-only eventとして保存する。仮説は事前population、primary metric、最低取引数、対象symbol/timeframe、任意PF/DD guardrailを固定する。同一hypothesis IDの異定義上書きを拒否する
- **実験識別**: #32のdefinition hashである`experiment_id`と、両ledger ID、既知metrics、population、methodology、context、guardrailから計算する`evidence_hash`の組で一意化する。同じ定義を期間延長後に再実行した証拠は別eventとして残し、同じ証拠の異内容上書きを拒否する。親実験・親仮説は既に記録済みの場合だけ参照できる
- **比較**: 2〜20件の正確な`experiment_id + evidence_hash`参照だけを読み、同一hypothesis、population、symbol/timeframe、methodology、条件一致を比較契約とする。不一致をランキングせず`incompatibilities`へ返す。単一スコアを生成せず、保存したbaseline/candidate指標と採否をそのまま返す
- **保存安全性**: ディレクトリ0700、ファイル/lock 0600、owner・regular file・symlink拒否、64MiB/1行64KiB上限、fsync、プロセス内直列化、O_EXCL lock、60秒超かつowner PID不在時だけのstale回収を実装した。再読込時にevent ID、連番、親子順序、definition/evidence hashを再計算する。OHLC、Pine source、認証・口座情報、任意metric名は保存しない
- **検証状況**: 仮説の冪等登録と定義衝突、孤立実験拒否、同一実験の複数証拠、同一証拠の冪等性、未知metric拒否、symlink拒否、0600、比較互換性、3 MCPツールのチャート非アクセスを固定した
- **実機検証(2026-07-20)**: `next-bar-confirmation`仮説をsequence 1、方向確認になっていなかったSmart Money v2実験をsequence 2、シグナル足高安の外側で終値確定するよう直したv3実験を親子関係付きsequence 3として記録した。v2 evidenceは`sha256:82fcbd87e89914904150d2d7fc4adf51858608a294868ba1562446ed1823e943`、v3 evidenceは`sha256:4b78d80ae673ea122f3c20f1f6a8a310d1355081bbed233c069ed1ea36775b74`。正確な2参照による比較は`comparable: true`、不一致なしを返した
- **実機判断**: v3の確認ONは取引数を72から37へ減らし最大DDを約5844から約3235へ抑えたが、期待値は約115.09から約6.41、PFは約1.459から約1.021へ低下した。最低37取引は満たす一方、事前PF下限1.2を割ったため候補を`rejected`として保存した。APIのmetric名は保存契約どおり`totalTrades`、`averageDurationMilliseconds`、`averageRunUp`等のcamelCaseを使う
- **イベント研究ジャーナル(2026-07-23)**: Strategy Tester台帳のPF/expectancy契約へevent studyの方向調整returnを無理に格納せず、同じappend-only・owner-only JSONL内で種別を分離した。`register_event_study_hypothesis`は主指標(mean/median directional return、positive rate、target-hit rate)、horizon、最低event数、対象市場を凍結する。`run_market_event_study`の任意`journal`指定は、計算済みの条件定義hash、取得範囲、branch/horizon集計、品質問題、判断をサーバー側で自動追記する。`get_event_study_journal`は一覧または正確なstudy/evidence参照の比較を行い、仮説、population、市場、時間足、methodology、condition definitionが異なる記録を`comparable:false`として混在させない。GBPUSD 60分のSession Handoff Exhaustion実機で、19 event・minimum 20未達・`inconclusive`判断を定義hash/evidence hash付きで記録し、終了後はXAUUSD 60分へ復元した

### #43 セッション引き継ぎ失速イベント(`run_market_event_study` condition: `session_exhaustion_handoff`) ✅ 初版実装

- **目的**: 東京・Londonで出た方向性がNew York開始時に継続せず、失速・利食い・巻き戻しへ転じる候補を、売買Strategy化前のevent studyとして検証する。既存`session_auction`は単一session内のrange break/failed auction専用であり、先行sessionから後続sessionへの状態引き継ぎを直接表現できない
- **初版実装(2026-07-22)**: `run_market_event_study`へ`session_exhaustion_handoff`を追加。1〜4件の先行session、handoff session、先行方向判定(`session_return`、終値位置`close_location`、先頭先行session rangeを後続終値が抜く`range_break`)、初期窓1〜24本、順方向更新幅、range内回帰・逆方向bodyの要否、coverage、horizon、target bps、fold、configuration trialsを構造化JSONで受ける。任意コードや自由記述DSLは実行しない
- **point-in-time契約**: 先行session rangeと方向はhandoff session開始前に確定済みのclosed barsだけで計算する。設定したhandoff初期窓を最後まで観測して順方向更新なしを確定し、窓の最終確定足をevent referenceとする。約定fillとはみなさない。形成中足、coverage不足、順方向更新、同じ初期窓内の順方向更新+逆方向回帰は、明示的な品質理由として除外する。日跨ぎ先行sessionはhandoff日の前日開始としてDST対応IANA timezone上で結合する
- **出力**: `exhaustion_up`/`exhaustion_down`別・horizon別の反転方向調整return、MFE/MAE、positive rate、target到達率、fold別集計、coverage/除外理由、試行数、任意regime結合を返す。PF、ランキング、自動採用、売買推奨は返さない
- **実機E2E(2026-07-22)**: EURUSD 60分足へ5,000本(2025-10-01〜2026-07-22)を明示ロードし、`America/New_York`基準のTokyo 19:00〜00:00、London 03:00〜08:00、NY handoff 08:00〜11:00を固定した。両先行sessionのrange内終値位置75%以上を方向とし、handoff先頭3本でrange再進入かつ逆方向body、先行range方向の更新なしを反転条件にした。DST前のsignalはUTC 13:00、DST後はUTC 12:00となり、現地08:00の所有権を保った。EURUSDは20 event(先行down→long 15、先行up→short 5)を取得し、4時間後のdown→long平均は+0.0925%(95%区間+0.0036%〜+0.1813%)だったが、up→shortは区間がゼロを跨ぎ、分岐別標本も小さい。XAUUSDも60分足5,000本(2025-09-16〜2026-07-22)で同一契約を実行し32 event(先行up→short 20、先行down→long 12)を取得したが、4時間後の平均は各+0.0726%/+0.1499%、8時間後は各-0.1705%/+0.2307%で、全て95%区間がゼロを跨いだ。XAUUSDは16時間horizonが連続足契約を満たす観測0件となり、日中セッション不連続をまたぐ長いhorizonを暗黙評価しないことも確認した。両市場で先行/handoff coverage不足各1件を補間せず`partial`へ残した。設定探索、約定、PFの根拠にはしない
- **検証状況**: 先行closed-bar限定、反転方向、順方向更新+逆方向回帰のambiguous除外、日跨ぎ先行session、MCP chart binding、raw OHLC非返却を単体・MCP統合テストで固定した。EURUSD/XAUUSDでDST・不連続履歴を含む60分足E2Eを完了した
- **研究上の注意**: この条件はSession-Selective Dual Routerの排他session検証でNY単独の弱さを見た後に発案したため、discovery期間内の良好値を採用根拠にしない。仮説登録、configuration trials、OOS初回閲覧時刻を#42へ記録する
- **評価起点の訂正(2026-07-26)**: 初版v1は3本窓の全バーを見て順方向更新の有無を判定しながら、最初の反転バーをsignal時刻としてforward outcomeを測っていた。反転後のバーを除外条件に使うため短期結果へ未来情報が混入し得ることを実機の包含対照で検出した。v2はsignal時刻・参照価格を窓の最終確定足へ移し、`decisionTiming: "after_complete_handoff_window"`を返す。handoffを含む複合条件も旧結果と混在しないようmethodology v3へ分離した。研究系`studyId`にもmethodology version・symbol・timeframeを含め、新旧方法論や別市場が同一IDへ衝突しないようにした。旧v1のEURUSD/XAUUSD/GBPUSD/AUDUSD/NZDUSD結果は履歴として保持するが、採用・収益性・再現性の根拠には使用しない
- **訂正後の探索的再検証(2026-07-26)**: 将来情報を使わない1本窓を暫定対照としてEURUSD/NZDUSD 60分で再計算した。EURUSDの先行down→longは1時間後平均-0.37bps(n=22、95%区間-5.39〜+4.65bps)、NZDUSDは+2.70bps(n=18、95%区間-2.07〜+7.48bps)となり、いずれもゼロを跨いだ。NZDUSD最新foldは-2.34bps、EURUSD最新foldは-5.37bpsで、旧v1の短期優位は維持されなかった。追加探索であり採用判定には使わない
- **v2事前登録OOS・4市場実機検証(2026-07-26)**: `session-handoff-v2-cross-market-20260726`としてEURUSD/NZDUSD/GBPUSD/XAUUSDの60分足、各5,000本、Tokyo 19:00〜00:00 + London 03:00〜08:00、NY handoff 08:00〜11:00、3本窓、horizon 1/4/8、3つの時系列fold、10 trials、主要horizon 4本、最低20 eventを事前固定した。EURUSDは20 eventで、4本後平均は先行down→long -0.69bps(n=15)、先行up→short -1.29bps(n=5)となり、いずれも区間はゼロを跨いだ。NZDUSDは23 eventで、先行down→longが4本後 -14.11bps(n=13、95%区間 -23.34〜-4.87bps)、8本後 -19.59bps(n=11、-33.90〜-5.29bps)と仮説の反対方向へ偏り、4本foldも -2.51/-15.32/-27.53bpsだった。GBPUSDは19 eventで最低件数未達、4本後はdown→long -2.78bps(n=13)、up→short -4.95bps(n=6)で両区間がゼロを跨いだ。XAUUSDは30 eventで、up→short 4本後 +14.51bps(n=18、-9.09〜+38.11bps)、down→long -35.65bps(n=10、-106.92〜+35.62bps)と分岐が逆方向かつ不安定だった。4市場に共通する反転優位はなく、約定・コスト・PF評価へ進める採用根拠は形成されなかったため、全記録を`inconclusive`とした
- **研究ID訂正台帳(2026-07-26)**: append-only journalのsequence 68〜70は、当時の`studyId`がmethodology・symbol・timeframeを含まず、EURUSDとNZDUSDが同一IDへ衝突したため意思決定証拠から除外する。修正後に同一データ・同一定義を再実行したsequence 71〜74を権威レコードとする。対応する`studyId`はXAUUSD `sha256:1a9513e0…`、EURUSD `sha256:f1b18071…`、NZDUSD `sha256:8a415d58…`、GBPUSD `sha256:3ffb0aae…`で、全て銘柄別に分離された。旧レコードは監査履歴として削除しない

### #44 Price Action: Failed Breakoutイベント(`run_market_event_study` condition: `failed_breakout`) ✅ 初版実装

- **目的**: 主観的な「liquidity sweep」や「failed breakout」を、再現可能なclosed-barイベントとして反証可能にする。セッション範囲の外へ一度出た後に終値で範囲内へ戻る動きが、反対方向への短期継続を伴うかだけを測る。売買約定、SMCラベル、裁量判断は含めない
- **初版実装(2026-07-24)**: `run_market_event_study`へ`failed_breakout`を追加。IANA timezone、同一local dayの`range_start < range_end < failure_end`、range coverage、0〜4本の確認足、horizon、target bps、fold、configuration trials、任意regime splitを構造化入力で受ける。範囲完成後の最初の外側touchだけを評価し、上抜け後の内側終値はshort候補、下抜け後の内側終値はlong候補とする
- **point-in-time契約**: rangeはsignal前のclosed barsのみ。sweep足はrange外へtradeしたうえ同じ足の終値がrange内でなければならない。確認を有効にした場合、続く各closed barがsweepと反対方向に直前終値を更新した時だけ、その最後の確認足をsignal referenceにする。同じsweep足でrange上・下の両方を抜いた場合、一日内の二件目以降のsweep、coverage不足、形成中足は明示的に除外する
- **出力**: `failed_breakout_up`/`failed_breakout_down`別の方向調整forward return、MFE/MAE、target到達率、fold別集計、除外理由、任意のpoint-in-time regime結合を返す。signal bar closeは約定ではなくevent referenceであり、PF、最適化、採用判定、注文は返さない
- **検証状況**: 純関数テストで上抜け失敗→short、下抜け失敗→long、両側sweep除外、確認失敗除外、confirmation=0を固定。MCP統合テストでactive-chart bindingとraw OHLC非返却を確認。実機ではEURUSD/XAUUSDの十分な履歴を対象に、事前登録後の未使用foldで評価する
- **EURUSD実機初回(2026-07-24)**: `eurusd-ny-asia-failed-breakout-20260724`として、EURUSD 60分・`America/New_York`の00:00-05:00 range、05:00-12:00 sweep窓、確認1本、horizon 1/4/12を事前登録した。初回3,318本では38 eventで最低50未達。追加ロード後、直近5,000本(2025-10-03〜2026-07-24)では51 eventとなったが、4時間後は上抜け失敗→short 23件の平均+0.0197%(95%区間 -0.0724%〜+0.1118%)、下抜け失敗→long 28件の平均-0.0115%(-0.0528%〜+0.0298%)で、いずれもゼロをまたいだ。2026-03以降foldでも両分岐はマイナスであり、`inconclusive`としてappend-only journalへ記録した。コスト、約定、未使用OOS、銘柄横断の検証前に採用しない
- **XAUUSD横断検証(2026-07-24)**: 同じ凍結定義を`xauusd-ny-asia-failed-breakout-20260724`として別仮説に登録し、XAUUSD 60分・直近5,000本で実行した。59 event(上抜け失敗→short 29、下抜け失敗→long 30)を得たが、4時間後平均は順に+0.0288%(95%区間 -0.2866%〜+0.3443%)、-0.1125%(-0.5380%〜+0.3130%)で、ともにゼロをまたいだ。2025-11〜2026-03 foldでは両分岐がマイナス、直近foldは上抜け失敗のみ小幅プラスで一貫しない。range coverage不足1日を補間せず`partial`とし、ジャーナルへ`inconclusive`で記録。EURUSDと合わせても採用根拠なし
- **XAUUSD 30分初回(2026-07-24)**: 60分と区別した`xauusd-ny-asia-failed-breakout-30m-20260724`を事前登録し、同一時刻契約・確認1本で実行。5,000 closed-bar近傍(2026-02-12以降)では31 eventで最低50未達。4時間相当(8 bars)の上抜け失敗→shortは10件で平均+0.3132%(95%区間 -0.1005%〜+0.7269%)、下抜け失敗→longは20件で平均-0.1881%(-0.4644%〜+0.0881%)。後者は後半2 foldで連続マイナス、前者も標本不足。`configuration_trials: 2`を明示し、coverage不足1日を残したまま`inconclusive`で記録。検証後、チャートは60分へ復元した

### 新手法研究基盤の推奨実装順

1. **#31 全取引台帳**で集計値の内訳と失敗原因を観測可能にする
2. **#32 ベースライン対候補実験**で1回の改善を再現可能にする
3. **#42 仮説・実験ジャーナル**を早期に入れ、以後の探索回数と証拠を失わない
4. **#33 一括バックテスト**で複数市場・時間足へ反証範囲を広げる
5. **#34 walk-forward**と**#35 研究プロトコル・頑健性**を採用ゲートにする
6. **#36 イベントスタディ**、**#37 レジーム**、**#38 特徴量関係**で新しい仮説の探索力を増やす
7. **#39 大口フロー**、**#40 セッション**、**#41 クロスアセット**はデータ源とpoint-in-time品質を確認できたものから追加する

## 構想: 為替全体の環境認識(2026-07-09、実際の為替分析で判明)

「為替の動向を分析して」という広い依頼に対し、`get_mtf_overview` がシンボル単数のみ対応のため USDJPY・GBPAUD を別々に2回呼び、EURUSD/GBPUSD/AUDUSD のMTFは省略せざるを得なかった。`get_quotes` は既に複数シンボル対応なのに非対称。

### #14 `get_mtf_overview` の複数シンボル対応(優先度: 中〜高)✅ 完了

- **課題**: 上記のとおり。主要通貨ペアを横断してMTFで環境認識する、という自然な使い方が1コールで完結しない
- **実装(2026-07-09)**: `symbol: string` → `symbols: string[]`(`get_quotes` と同じ `TICKER_PATTERN`、上限20件 `MAX_MTF_SYMBOLS`)。スキャナーAPIの1リクエストで全シンボルの行を取得し `MtfOverview[]` を返す。**スキャナーAPIの行順はリクエスト順と一致する保証がない**ため、`symbol → row` のMapを作ってリクエスト順に並べ直す設計に(実機でも確認: 逆順応答でもリクエスト順を維持することをユニットテストで固定)。一部シンボルに該当行が無い場合は該当ティッカーを明示してエラー(部分的な無言欠落を許さない)
- **規模**: 小〜中。テスト: ユニット97件・統合28件(実機で4銘柄一括取得+無効ティッカーのエラーメッセージを確認)

### #15 `get_indicator_values` のOHLCミラープロット除外(優先度: 低〜中)✅ 完了

- **課題**: `plotcandle()` で色付きローソクを描くインジケーター(BushidoScalp等)は、内部的にOHLC値を複製したプロット(`plot_0`〜`plot_3`、type: `ohlc_open`/`ohlc_high`/`ohlc_low`/`ohlc_close`)を持つ。これは `get_ohlcv` と完全に同じ情報でありノイズにしかならないが、現行のノイズフィルタ(`colorer`/`alertcondition`/`textcolor` type のみ対象)は素通ししてしまう
- **実装(2026-07-09)**: `isNoisePlot` の対象に `/^ohlc_/` type を追加。`include_all_plots: true` で従来どおり全プロットを見られる点は維持(実機でBushidoScalpの `plot_0`〜`plot_3` がデフォルトで消え、`includeAllPlots:true` で復活することを確認)
- **規模**: 小。テスト: ユニット96件・統合28件

### #45 合成ヌルによる falsification audit(優先度: 最高)

- **課題**: 今セッションで判定した50件は inconclusive 43・rejected 7・adopted 0 だった。これが健全な除外の結果なのか、そもそも採用基準が緩すぎる/厳しすぎるのかを、実データだけでは判定できない。[Spurious Predictability in Financial Machine Learning (2026)](https://arxiv.org/html/2604.15531v1) は、予測可能性ゼロの白色ノイズに対して探索候補数Kを1〜1,000で振ると、K=100でin-sample t値2.79に対しwalk-forward 0.82、K=1,000で3.48に対し0.80、Backtest Inflation Factorが約3.3倍に達することを示した。**データリークが一切なくても選択バイアスだけで見かけの成績が2〜3倍に膨らむ**。この膨張が自分たちのパイプラインでどの程度起きるかを測っていない
- **設計**: 白色ノイズ、レジーム切替ボラティリティ、bid-askバウンス、ファクターヌルの4種で人工OHLCを生成し、既存の研究ツール(`run_market_event_study` 各条件、`compute_feature_outcome_relationships`、`compute_lead_lag_relationships`、`run_yield_price_nonconfirmation_study`)へ流す。**探索・fold分割・レジーム結合・信頼区間・多重度警告をすべて通した状態で**、無予測系列から「候補」が何件出るかを数える。名目αに対する実測の超過が、そのまま採用基準の校正値になる。合成データなのでチャートもTradingViewも不要で、`build/` へ直接流せる
- **判定**: 名目α通りの頻度に収まればツールチェーンは信用できる。超過するなら、超過分がどの段階(fold分割、レジーム結合、区間推定のいずれか)で生まれているかを切り分ける
- **規模**: 中。新規の合成データ生成モジュールとユニットテスト。実装コストは低く、以後すべての結論の土台になるため費用対効果が最も高い
- **実装(2026-07-27)**: `syntheticNullSeries.ts` に単一系列3模型とファクターペアを、`falsificationAudit.ts` に単一系列版・ペア版のランナーを実装した。判定規則は呼出側が渡す設計とした。監査対象は「区間」ではなく**探索・fold分割・レジーム結合・区間・符号規則を通した判定経路全体**だからである。観測率の区間はゼロ近傍で正規近似が崩れるため Wilson を用い、名目αが区間の下限を下回るときだけ超過と判定する。失敗した複製は「非候補」に数えず別途報告する(失敗は不在の証拠ではない)。生成条件は実効値で結果へ記録し、候補率が結果だけで再現できるようにした
- **ヌルの契約(2026-07-27)**: 監査対象の研究は `close_end / close_signal - 1` の**単純リターン**で結果を評価するため、ヌルも単純リターン基準で置き、**価格そのものをマルチンゲール**とした。当初これを対数リターン基準にしたところ、条件付き単純リターン平均が σ²/2 となり、レジーム切替下ではボラ状態が自己相関するため「過去の高ボラ」を検出する特徴量が正のリターンを予測できてしまった。実測で高ボラ五分位と低ボラ五分位の差が **+0.2492%**(5バー)に達し、これは実測XAUUSDの5日ドリフト +0.215% と同規模である。**ヌルの中に本物と同規模のedgeが入っていた**ため校正には使えず、伊藤補正を戻して解消した
- **実測: リード・ラグ(2026-07-27)**: ファクターヌル(ρ=0.33)5,000バー・400複製、maxLag 10・3fold・95%区間。判定規則ごとの候補発生率は、**区間のみ 40.3%**[35.6, 45.1]、**区間+fold符号一致 33.8%**[29.3, 38.5]、**Bonferroni参考α+fold符号一致 3.0%**[1.7, 5.2]。名目5%に対し **今日の判定規則は約6.8倍に膨張**する。21ラグ中ゼロを除外する本数は平均1.95本(名目5%なら期待1.05本)。銅/金でラグ6が事前基準3つを満たした際にノイズと判断したが、**同じ判定は無予測系列でも3回に1回発火する**ことが定量的に裏づけられた
- **実測: 特徴量研究(2026-07-27)**: レジーム切替ボラ4,000バー・200複製、3fold。`compute_feature_outcome_relationships` は信頼区間を返さないため「fold全てで符号一致」を判定に用いると、**特徴量1個で 63.0%**、**6個すべてで 97.0%**[93.6, 98.6]の候補率となる。効果量下限0.2%を課しても 93.5% にしか下がらない。6特徴量×約3バケット×2horizon=36通りを走査し、3fold符号一致の単発確率が約1/4であるため、ほぼ確実に当たる。**fold符号一致は単独では選別能力がほぼゼロ**である
- **処方(2026-07-27)**: (a) `compute_feature_outcome_relationships` に信頼区間を追加する。校正可能な判定規則を作る前提であり最優先。(b) スキャン系では Bonferroni 参考αを参考でなく**判定に用いる**。リード・ラグで 33.8% → 3.0% の実測がある。(c) **fold符号一致を単独の採用根拠にしない**。36通り走査時の発火率97%を基準として残す。なお (b) の実測は名目Bonferroniでちょうど名目α近傍へ着地しており、少なくともこの設定では #46 の K_eff による緩和は不要かごくわずかである
- **実装(2026-07-28)**: `compute_feature_outcome_relationships` は forward return の正規近似平均区間と陽性率の Wilson 区間を全体・bucket・選択コントラスト・foldへ返すようにした。`compute_lead_lag_relationships` は `全lag数 × configuration_trials` を Bonferroni family とし、Fisher z の両側 p 値から `passesBonferroni` を各lagへ返す。ジャーナルへ記録できるのは、正のlagかつこのゲートを通過したものだけとした。通過は前向き仮説化の統計的適格性に過ぎず、out-of-sample証拠や売買シグナルではない
- **実装(2026-07-28)**: FVG retest と session auction を `eventStudyFalsificationAudit.ts` で合成ヌルへ接続した。候補規約は対象branch・horizon・最小イベント数・fold数を記録し、**globalの平均信頼区間下限が0を上回ること**を主証拠、全foldの正符号を補強証拠とする。foldだけで採用しない。合成系列のfold境界は各複製の実バー時刻から等分して作るため、実データの特定日付を固定して監査を空振りさせない。現時点では純関数の監査アダプタであり、MCP公開や実行CLIは実測の標準設定を凍結してから追加する
- **実装(2026-07-28)**: 標準ランナーを `event_study_falsification_audit_standard_v1` として凍結し、既定を「3模型を別々に、各400複製・5,000本・名目α 5%・3fold」とした。`run_event_study_falsification_audit` はチャート非依存・読み取り専用で公開し、`npm run audit:event-studies -- --config FILE` は同じランナーをローカルJSON定義から実行する。模型は異なるヌル仮定なので候補率を合算しない。監査は研究定義と候補規約を記録するが、収益性・実運用優位・売買可否を判定しない
- **実装(2026-07-28)**: `event_aftershock_retest` を同じ監査へ接続した。実経済イベントの実日付を合成ヌルへ混ぜず、`firstBar`・`everyBars`・`maximumEvents`から各生成系列内の外生イベント時刻を決定する。この相対スケジュールも結果へ記録する。実イベント間隔の季節性、同時発表、ニュース内容はこのヌルが再現しないため、監査が校正するのは指定した検出・outcome・fold規約だけである
- **実装(2026-07-28)**: `failed_breakout`、`session_exhaustion_handoff`、`composite_condition` を同一系列3模型の監査へ接続した。Compositeは条件DSL全体を凍結定義として渡すため、監査後に条件・operator・alignmentを差し替えることはできない。`yield_price_nonconfirmation`はtarget/driverの同時相関だけを持ち、lagged predictabilityを含まないfactor pairで校正する。金利公表時刻・revision・carry・異なるtimeframeはこのpairが再現しないため、対象は検出/結合/outcome/fold判定経路に限定される。非追随のglobal directional returnにも他event studyと同じ平均CIを追加した
- **校正分母の訂正(2026-07-28)**: 合成系列の生成成功と、凍結した候補規約を評価できるだけのevent/品質が得られることは別である。従来はstudyが`partial`のdrawを候補falseへ畳み、候補率を過小評価していた。監査ランナーを`candidate`/`non_candidate`/`not_evaluable`の3値へ変更し、`notEvaluableSeeds`を明示、`evaluated`だけを候補率・Wilson区間の分母とした。生成例外は従来どおり`failed`であり、どちらも不正に棄却数へ数えない
- **Handoff監査の性能是正と校正(2026-07-28)**: `session_exhaustion_handoff`は各handoff日について全履歴を再走査しており、5,000本×400反復×3模型の監査を現実的に完走できなかった。local dateごとのMapを一度作り、handoff日と前日だけを候補集合にすることで日付走査をO(N)へ是正した。日跨ぎAsia・当日London・DSTの既存契約はテストで維持。EURUSD 60分の事前登録v2契約(Tokyo/London→NY、3本窓、主要horizon 4、minimum 20、3fold相当の研究定義)で400複製・5,000本を実行し、`exhaustion_down`候補率はwhite noise **1.75%** [0.85%, 3.57%]、regime-switching volatility **0.75%** [0.26%, 2.18%]、bid-ask bounce **0.75%** [0.26%, 2.18%]だった。全400 drawが評価可能・失敗0で、いずれも名目5%超過なし。これは規約の雑音耐性だけを示し、実データで優位性を示すものではない
- **Feature scanのBonferroni判定化(2026-07-28)**: `compute_feature_outcome_relationships`は、MCPで受けていたが純関数へ渡していなかった`configuration_trials`を定義・推論へ接続した。feature selectionなしでは固定bucket数×horizon×trial、selectionありでは1 bucket×horizon×trialをfamilyとし、各global forward returnに両側p値、調整p値、adjusted α、`passesBonferroni`を返す。foldと後付けselection contrastは独立検定ではないため通過判定を持たない。通過は前向き仮説化の統計的適格性に留まり、serial dependence、OOS、収益性を保証しない
- **Feature scanの系列相関対策・第1段階(2026-07-28)**: 各bucket/horizonへ、future-return窓が重ならない最古信号優先の系列を追加した。候補適格性はこの系列の`horizon=1`のみで、最小標本数とBonferroni通過を同時に満たす場合だけ`candidateEligible: true`とする。通常の全観測集計は探索証跡として残す。非重複化はoverlapping-returnを除くのみで、残余自己相関に頑健な標準誤差ではないため、Newey-West/HAC推論は別課題として残す
- **Feature scanの系列相関対策・第2段階(2026-07-28)**: 非重複系列にNewey-West/Bartlett HAC区間を追加し、ラグは探索入力にせず`floor(4(n/100)^(2/9))`を標本サイズから決定する。候補適格性は通常区間ではなく、このHAC推論の`horizon=1`で判定する。HACは有限標本・非定常性・レジーム変化を解決せず、OOS検証も別途必要
- **Feature scanのHAC合成ヌル監査(2026-07-28)**: `run_feature_outcome_falsification_audit`を追加した。凍結したfeature/bucket/horizon familyを白色雑音・レジーム転換ボラ・bid-ask bounceへ個別に適用し、`horizon=1`の非重複Newey-West+Bonferroni候補率を記録する。評価不能な複製は非候補扱いにせず分母から除外し、モデル別の率はpoolしない
- **Feature scan校正の実測(2026-07-28)**: 6特徴量・4,000バー・200複製・3foldで各段階を測った。**律速は多重度ではなく系列相関だった**。horizonを振って切り分けると、重複ありのBonferroni判定は horizon [1] 7.0%、[5] 61.5%、[21] 86.0%、[5,21] 87.5% と**horizonを伸ばすほど劣化**する。連続バーから測る21バー先リターンは20バーぶん重なり、独立を仮定した標準誤差を約√21≒4.6倍過小評価するためで、familyTests=36のBonferroniでは到底埋まらない。lead-lagで同じ補正が33.8%→3.0%と効いたのは1バーリターンで重複がなかったからであり、**同じ処方が同じように効くとは限らない**。非重複化+Newey-Westを入れると horizon [1] 14.0%、[5] 13.5%、[21] 12.0%、[5,21] 16.0% と**horizon依存が消える**。切り分けが正しかったことを示す
- **Feature scan採用ゲートの校正値(2026-07-28)**: 上記の12〜16%は`passesBonferroni`単体の率であり、実際の採用ゲート`candidateEligible`ではない。ゲートは非重複系列・Newey-West・Bonferroni通過に加えて`horizon=1`と最小標本数を要求する。horizons [1,5,21] を与えて`candidateEligible`を測ると、white noise **2.0%** [0.8, 5.0]、regime-switching volatility **1.5%** [0.5, 4.3]、bid-ask bounce **2.5%** [1.1, 5.7]。全600 drawが評価可能・失敗0で、**3模型とも名目5%を超えない**。当初の「fold符号一致のみ」97.0%から、同一の合成ヌル上で約40倍改善したことになる。これは規約の雑音耐性のみを示し、実データでの優位性・OOS・収益性は保証しない
- **Feature scan採用ゲートの再校正と保留化(2026-07-28)**: white noise 200複製・4,000バーの再計測では、`horizon=1`の非重複+Newey-Westが**14.0% [9.9, 19.5]**、`horizon=5/21`も12〜16%となり名目5%を上回った。異なるbar数・horizon family・decision rule間の数値は直接比較できず、先行する低率だけで一般的な校正済みとは言えない。このためHAC+Bonferroni通過は`exploratoryEligible`へ格下げし、`candidateEligible`は一致するempirical-null監査のレビューまで常にfalseとする。次段階は元バー時刻を保つblock bootstrapまたは対応する経験的ヌル分布を、凍結定義へ時点結合すること
- **Feature scan empirical-null block bootstrap(実装, 2026-07-29)**: `compute_feature_outcome_relationships`の明示的な`empirical_null_calibration: true`で、同じ確定OHLC・時刻窓・regime・feature定義に対する`feature_outcome_empirical_null_circular_moving_block_v2`を実行する。反復1,000、seed 20260729、block長`floor(cuberoot(reference eligible observations))`・最小2を固定し、呼出側の調整項目にしない。元バー時刻とfeature labelを固定したまま、horizon 1の将来returnを選択前の同一signal-window/regime母集団から循環moving blockで再標本化する。各反復では、最小標本数を満たし有限なstudentized meanを持つ観測済みbucketだけの最大絶対統計量を帰無分布とし、候補になれないbucketはfamily maximumから除外して件数を報告する。SE=0のbucketは無音の有限番兵へ置換せず`insufficient_sample`とする。`candidateEligible`は従来の非重複Newey-West・Bonferroni・最低件数に加え、このempirical p値が名目α以下の場合だけtrueとなる。OHLC内容hashと定義・固定校正契約から`calibrationId`を作るため、別期間・別閾値の校正を流用できない。単調な無条件ドリフトを候補化しない回帰テスト、特徴固有の強い関係を検出するテスト、選択前母集団を使うテスト、MCP配線を追加した。これは同じ標本内の校正であり、因果、収益性、執行可能性、未使用期間での再現を保証しない
- **Feature scan候補規則のfalsification audit再配線(2026-07-29)**: `run_feature_outcome_falsification_audit`をv2へ更新し、旧`exploratoryEligible`ではなく、各合成系列内で固定1,000反復のempirical-null校正まで実行した`candidateEligible`そのものを判定する。監査中の校正無効化は許さず、監査の名目alphaと候補規則の`1 - confidenceLevel`の不一致も拒否する。したがって旧v1で得た1.5〜2.5%は新規則の校正値として再利用せず、v2を3種の合成ヌルで再測定する。入れ子反復により計算量が大きいことはツール出力へ明示する
- **Feature scan候補規則v2の合成ヌル再校正(2026-07-29)**: 200複製・4,000バー・horizons `[1,5,21]`・6特徴で、empirical-nullまで通した`candidateEligible`そのものを判定した。white noiseは**0.0% (0/200), Wilson 95% [0.0, 1.9]**、regime-switching volatilityは**0.5% (1/200), [0.1, 2.8]**、bid-ask bounceは**1.0% (2/200), [0.3, 3.6]**。3模型とも区間上限が名目5%未満で、候補規則は測定した合成ヌルに対して保守的に校正された。これは雑音耐性の証拠であり、実データでの優位性や検出力を示さない。次は既知の特徴量効果を段階的に注入し、効果量別の検出率と見逃し率を測る
- **Feature scanの検出力監査基盤(実装, 2026-07-29)**: `run_feature_outcome_power_audit`を追加した。まずbody-directionの固定bucketだけを対象とし、一致するsignal barの次足以降へOHLC全体の累積倍率を掛けて符号付き効果を注入する。これによりsignal barのbody-direction形状を保持しつつ、次足returnへ既知効果を置く。検出は対象bucketの`candidateEligible`に加えて非重複平均の符号が注入方向と一致する場合だけとし、模型・効果量ごとに検出率、Wilson 95%区間、見逃し率、評価不能seedを分離して返す。経路依存の他feature labelは変わり得るため、現段階の結果はbody-direction検出力に限定する。各drawが1,000反復校正を含むため既定50複製、正式曲線は明示的な200複製で実行する
- **Feature scan候補規則v2の検出力曲線(2026-07-29)**: 200複製・4,000バー・`features=[body_direction]`の単一特徴family・horizons `[1,5,21]`で、`bullish_body`直後へ固定bps効果を注入して測定した。直前の6特徴スキャン偽陽性監査とはfamilyサイズが異なるため、数値を直接差し引かない。white noiseは2bps **1.5%** [0.5, 4.3]、5bps **10.5%** [7.0, 15.5]、10bps **68.5%** [61.8, 74.5]、15bps **98.5%** [95.7, 99.5]。bid-ask bounceは2bps **0.0%** [0.0, 1.9]、5bps **10.0%** [6.6, 14.9]、10bps **65.0%** [58.2, 71.3]、15bps **98.5%** [95.7, 99.5]。regime-switching volatilityは2bps **1.0%** [0.3, 3.6]、5bps **3.5%** [1.7, 7.0]、10bps **14.0%** [9.9, 19.5]、15bps **28.5%** [22.7, 35.1]、20bps **47.5%** [40.7, 54.4]、30bps **85.5%** [80.0, 89.7]、40bps **96.5%** [93.0, 98.3]。全runが評価可能・失敗0。80%検出力の目安は平坦ボラ系で10〜15bpsの間、クラスターボラでは約30bpsである。固定bps注入は高ボラ状態ほどsignal-to-noise比が下がるため、模型差は候補規則の不安定性だけを意味しない。2〜5bps級の短期効果をこの規則で不在と断定できず、10bpsでもクラスターボラ下の見逃しが多い
- **Feature scan運用構成の検出力曲線(2026-07-30)**: regime-switching volatility・200複製・4,000バー・6特徴の運用familyで再測定し、全点で評価不能0・失敗0・completeだった。20bps **23.5%** [18.2, 29.8]、30bps **52.0%** [45.1, 58.8]、40bps **78.5%** [72.3, 83.6]、45bps **84.0%** [78.3, 88.4]、50bps **88.0%** [82.8, 91.8]。単一特徴では30bpsで85.5%だったが、6特徴familyでは52.0%まで低下し、multiplicityの検出力コストが実測された。点推定で80%検出となる境界は40〜45bpsの間(線形補間の参考値約42bps)、Wilson 95%下限まで80%を超える保守的境界は45〜50bpsの間で、実測点としては50bpsで初めて満たす。したがって運用構成で候補が出ないことは、クラスターボラ下の40bps未満の次足効果を否定する証拠にはならない。限定仮説では事前登録した1特徴familyを使い、6特徴探索と検出力予算を混同しない
- **Feature scan運用構成の検出力曲線(平坦ボラ, 2026-07-30)**: white noise・200複製・4,000バー・6特徴の運用familyでも同様に測定し、全点で評価不能0・失敗0・completeだった。10bps **43.0%** [36.3, 49.9]、15bps **77.5%** [71.2, 82.7]、20bps **99.5%** [97.2, 99.9]。単一特徴では10bpsで68.5%、15bpsで98.5%だったため、**平坦ボラでもmultiplicityが検出力を同程度に削る**。点推定で80%検出となる境界は15〜20bpsの間で、1特徴エントリに記した「平坦ボラ系で10〜15bps」は運用構成には当てはまらない。クラスターボラ側の30bps→約42bpsとほぼ同じ後退倍率であり、特徴数の効果は模型に依らず一貫する。あわせて注入機構を独立検算し、10bps注入時の1足return差分は`bullish_body` n=681で平均10.001bps、`bearish_body`・`indecision`は0.000bpsで、全バーのbody-directionラベルが不変であることを確認した。累積倍率をOHLC全体へ一様に掛けるため`|close-open|/(high-low)`と`close>open`が保存される。`bid_ask_bounce`の6特徴曲線は未測定だが、1特徴曲線がwhite noiseとほぼ重なる(10bps 65.0%対68.5%、15bpsは両方98.5%)ため平坦ボラ側に近いと見込む
- **#45の戦略walk-forwardへの伝播(実装, 2026-07-30; v2規約)**: `run_strategy_walk_forward`へ任意の`falsification_audit`を追加した。Pineを合成OHLC上で再実行するのではなく、収集済みの完全な候補trade ledgerを入力に、候補ごとの損益平均を除去したうえで、**UTC calendar blockごとの共有符号反転**を行うledger-level empirical nullである。同一時刻ブロックの符号は候補間で共有するため、候補の取引時刻・件数・損益規模と同時ショックは保持しつつ、無条件edgeとtrain選択からOOS損益への結び付きを切る。各複製で既存と同じ train-only candidate selection、embargo、最低trade数、selected OOS集計を通す。候補には**全fold評価可能・aggregate net profit正・PF>1・選択後OOS純益の片側empirical p値が名目α以下**をすべて要求する。実データのp値は全ヌル複製、ヌル側の候補率は自己比較を避けたleave-one-out分布から算出する。partial/不十分な複製は`not_evaluable`、例外は`failed`として分母から除外し、Wilson区間で名目α超過を判定する。初回のTurtle 20/30/40監査で旧規約が49.0%発火したため、p値なしの旧v1を廃止した。これは候補選択の膨張を測る監査であり、Pine signal生成、チャート履歴、fill、cost、実運用優位を検証・採用するものではない
- **v2規約の実機確認(2026-07-30)**: USDJPY 60分 RSI2 v2、閾値候補`3/97`・`5/95`・`10/90`、2024-11〜2026-05のanchored 2 fold、各train/test最低10件、200複製・20日blockで実行した。`3/97`が両foldでtrain選択されたが、selected OOSは25 trade・net profit **328.01**・PF **1.174**、片側empirical p **0.3383**で候補外となった。null複製は評価可能200・失敗0で、leave-one-out候補数は**10/200 = 5.0%**、Wilson 95% **[2.74%, 8.96%]**、名目5%超過なしだった。履歴ロード制約による短期・事後的な実機パイプライン確認であり、戦略のOOS採否根拠ではない

### #49 Session routerのセッションゲートが日足で機能しない(優先度: 高、実装バグ)

- **課題**: `Bushido Session-Selective Turtle Router v1` と `RSI2 Router v1` のセッションゲートは、日足で「無効」か「全滅」の二択になり選択として成立しない。日足バーのタイムスタンプは `0000-0900 Asia/Tokyo` に入るため Tokyo は全通しになり、`0800-1700 Europe/London` と `0800-1700 America/New_York` には決して入らないため全遮断になる
- **実測(2026-07-30)**: ゲートON/OFFで PF が完全一致した。Turtle XAUUSD 1D 2.374/266トレード、Turtle USDJPY 1D 1.410/114、RSI2 XAUUSD 1D 1.349/305、RSI2 USDJPY 1D 1.313/145。いずれもON/OFFで同一値・同一トレード数。さらに RSI2 XAUUSD 1D を London のみ / NY のみにすると**どちらも0トレード**だった
- **対処**: 日足以上では時刻ベースのゲートを使わない。`timeframe.isintraday` で分岐してゲートを無効化するか、日足では `dayofweek` など別の切り口へ置き換える。現状の既定値は日足の記録済みチューニング結果(Turtle USDJPY 1D PF1.41 / XAUUSD 1D PF2.37)に影響していないが、ユーザーが日足で London/NY を選ぶと無音で0トレードになる
- **区分**: これは統計上の問題ではなく実装の欠陥であり、探索の多重度とは独立に修正できる
- **修正済み(2026-07-30, 両スクリプトv2.0)**: `sessionGateActive = useSessionGate and timeframe.isintraday` を挟み、ゲート判定をこれに差し替えた。両スクリプトともコンパイル通過・検証済み。回帰確認として11構成を再測定し、**日足のLondonのみ/NYのみが0トレードから既定と同値へ**変わった(RSI2 XAUUSD 1D は 0→305トレード/PF1.349、Turtle XAUUSD 1D の Londonのみは 266/PF2.374)。同時に**既存の全数値が完全一致**した — Turtle XAUUSD 1D 2.374/266、USDJPY 1D 1.410/114、XAUUSD 1H 既定 1.328/251、同ゲートOFF 1.464/277、RSI2 USDJPY 1D 1.313/145、USDJPY 1H 1.326/108、XAUUSD 1H 1.280/79。修正は無音の0トレードだけを除去し、記録済みの日足チューニング結果とwalk-forwardの結論に影響しない。`Restrict entry sessions` のツールチップにも日中足限定であることを明記した

### #50 Session router 2本のセッション次元 walk-forward 検証(2026-07-30)

- **経緯**: `Session-Selective` を名乗る2本のPineは、ヘッダのチューニング記録がすべてセッションルーター導入前(2026-07-10, OFAT, 日足)のものであり、セッション次元だけ検証記録が空だった。既定値(Turtle: Tokyo+London、RSI2: Tokyo のみ)は未検証のまま入っていた
- **段階1 通貨・時間足の再評価(18構成)**: ゲート有効下のPFは、Turtle XAUUSD 1H 1.328 / 4H 1.606 / 1D 2.374、USDJPY 1H 0.878 / 4H 1.323 / 1D 1.410、EURUSD 1D 1.066。**日足はヘッダ記録と完全一致、日中足は悪化**した。RSI2 は最良が XAUUSD 1D 1.349、USDJPY 1H 1.326、USDJPY 1D 1.313 で**どこもPF1.4に届かない**。XAUUSD 4H は 0.400(39トレード)で崩壊
- **段階2 セッションのアブレーション(21構成、同一銘柄・同一期間)**: 効果が2本で逆向きだった。**Turtle(ブレイクアウト)はゲートで悪化**する — XAUUSD 1H はゲートOFF 1.464 が Tokyo+London 1.328、Tokyo のみ 1.303、London のみ 1.280、NY のみ 1.146 のすべてを上回る。**RSI2(平均回帰)はゲートで大きく改善**する — XAUUSD 1H は 0.812→1.280、USDJPY 1H は 0.717→1.326。ソースが弱点として明記していた「強トレンドでの逆張り失敗」がセッション次元で実測された形で、London/NY はトレンドが出るセッションである
- **段階3 walk-forward(anchored、選択はtrain expectancyのみ、embargo 24〜30本)**: Turtle XAUUSD 1H(3 fold)OOS 129トレード PF **1.612**、Turtle XAUUSD 4H(5 fold)105トレード PF **1.838**、RSI2 XAUUSD 1H(3 fold)102トレード PF **0.983**、RSI2 USDJPY 1H(3 fold)64トレード PF **1.308**
- **~~唯一OOSで機構が再現した候補~~ → 順列検定で棄却(2026-07-31訂正)**: RSI2 × USDJPY × 1H × Tokyo のみは、3 fold すべてで Tokyo のみが選択され 3 fold すべてで test が黒字(1.276 / 1.107 / 2.036)、ゲートOFF の train expectancy は全fold負(−27.4 / −32.9 / −33.8)、Tokyo のみは全fold正(+19.3 / +24.3 / +20.4)だった。この符号の一貫性を根拠に当初「棄却されなかった唯一の候補」と記録したが、**これは誤りだった**。#45 の台帳レベル falsification 監査(500複製)で選択後 OOS 純益の片側経験的 p 値を測ると **p = 0.335**、判定は `non_candidate`。符号反転ヌルの3回に1回がこの純益(1,560.9)を上回る
- **誤読の内容(2026-07-31)**: 帰無モデルは**選択機構ごと保存する**。ゲートOFF側の台帳は178〜337トレード、Tokyo のみは41〜94トレードと大きく非対称で、この差はヌルでも変わらない。したがって「3 foldとも同じ候補が選択される」こと自体はヌルの下でも普通に起きる。**選択の安定性を収益性の証拠として扱っていた**のが誤りで、fold間の符号一致は事前に思っていたほどの情報量を持たない。3 fold一致を素朴に 1/8 = 12.5% と見積もったのも、foldが同一台帳のanchored分割で独立でないため妥当でなかった
- **今回のチューニングから生き残った候補はゼロ**: Turtle XAUUSD 1H/4H は判定不能、RSI2 XAUUSD 1H は棄却(OOS PF0.983)、RSI2 USDJPY 1H は順列検定で棄却(p=0.335)。39構成のin-sample探索・4本のwalk-forward・順列検定を通して採用可能なものは出なかった。通算50判定・採用0という記録とも、feature scanで測った検出力の乏しさとも整合する
- **Turtleは判定不能**: 1H は3 fold全てゲートOFFが選択されたが、4H では Tokyo+London が3/5で選択され、**ゲートOFFが選択された2 foldは両方OOS失敗**(PF 0.705 / 0.299)。4H の train expectancy 差は f4 で200.2対193.0(4%)、f5 で275.9対259.2(6%)と雑音の幅で候補が決まる。OOS PF1.838 は純益35,023のうち**24,712(71%)がf4の16トレードだけ**から出ており頑健でない
- **RSI2 XAUUSD 1H は棄却**: in-sample 1.280 が OOS 0.983 まで落ちた。f1 では Tokyo のみの train が26トレードで最低30に届かず、**train expectancy −45.8 のゲートOFFを「最良」として選ぶしかなくなり**、test も 0.737 で負けた。負けると分かっている候補を選択せざるを得ない状況が実際に発生する
- **多重度の実例**: 段階1〜2の39構成で最も魅力的だった Turtle XAUUSD 1H ゲートOFF(in-sample 1.464)は、4H で符号が反転した。#45 で測った膨張(K=100 で in-sample t 2.79 対 walk-forward 0.82)がそのまま現れている。**in-sample のPF差 1.464 対 1.328 は OOS で方向を保たない**
- **計測上の注意**: Strategy Tester の Sharpe/Sortino は `risk_free_rate=2` に対し1トレード10%資金の netProfitPercent を比較するため、PF2超の設定でも全件負値になり使用不可。判定はPFとexpectancyで行った。XAUUSD 日足の `reportDateRange` は 1833-01-06 開始という不正な値を返すため、同銘柄日足の集計は開始日を信用しない

### #51 戦略walk-forwardへの#45伝播と、その偽陽性率が恒等式になる件(2026-07-31)

- **実装**: `run_strategy_walk_forward` の任意 `falsification_audit` として、台帳レベルの経験的ヌルを追加した。各候補の確定トレード損益を中心化し、**UTC暦ブロック(既定5日)ごとの候補間共通ランダム符号**を掛けて、同じ候補選択とOOS判定を再実行する。タイムスタンプ・トレード数・損益の大きさ・候補間の同時性を保ったまま方向性だけを消す構成で、中心化により帰無の期待値は厳密にゼロになる。OHLCの再合成やPineの再実行はせず、収集後の選択インフレだけを校正する
- **v1の校正値(2026-07-30)**: 判定規則が「全fold評価可能 かつ 集計netProfit>0 かつ 集計PF>1」だったとき、RSI2 USDJPY 1Hの台帳に対し **260/500 = 52.0%** [47.6, 56.3]。符号反転ヌルでは集計損益の符号がコインフリップになるため理論値どおりで、**この規則は実質的に何も選別していない**ことが実測された
- **v2で片側経験的p値を条件に追加(2026-07-31)**: 選択後OOS純益の片側経験的p値が名目α以下であることを要求するようにした。observed側は `p = (1 + #{null >= observed}) / (N + 1)` で、片側順列p値の標準形かつゼロを返さない不偏形。**これは正しい構成で、今回いちばん価値のある出力**である
- **ただし偽陽性率の測定は恒等式になる**: null run側のp値は leave-one-out で `p = (1 + #{other >= self}) / N`。netProfit降順の順位を r とすると自分以上の他者は r−1 個なので **p = r/N** となり、pは {1/N, …, 1} を一様に取る。よって `p <= α` を満たすのは常に floor(αN) 本で、**候補率は構成上ぴったり α になる**。実測でも N=500・α=0.05 で `candidates: 25`、`observedRate: 0.05` ちょうど、区間 [3.4, 7.3] が α を跨ぎ `exceedsNominalAlpha: false` だった
- **解釈**: 順列p値は帰無仮説の下でサイズが厳密にαになる検定なので、同じ帰無分布に対して偽陽性率を測れば α が出るのは当然で円環である。監査の役割は**未校正の規則を校正すること**(v1の52%)にあり、規則を順列検定にした時点でその役割は果たされて不要になった。経験的にサイズを測るには入れ子ヌル(計算量 N²)が要るが、厳密性が証明できる以上やる価値は薄い
- **対応済み(2026-07-31)**: walk-forward falsification auditを`v3`へ上げ、`observedRate`・Wilson区間・`exceedsNominalAlpha`を出力から削除した。代わりに`leaveOneOutTailCalibration.status: not_measurable_structural_rank_uniformity`と、構成上の`nominalTailSlots`だけを返す。候補数自体は診断用に残すが、偽陽性率または校正の測定値として解釈しない。

### #52 #45の他系統への伝播と再校正(優先度: 高、2026-07-31)

- **問題**: feature scanの非重複+Newey-West+Bonferroniだけの候補規則は、white noiseで名目5%に対して14.0%を出した。経験的ヌルを追加したv2で初めて候補率が0.0〜1.0%へ収まった。このため、重複する将来リターン・複数horizon・複数lag・時系列依存を持つ他の探索結果を、CI/Fisher interval/Bonferroniだけで校正済みと扱えない。
- **対象A: event study群**: FVG、session auction、aftershock、failed breakout、session exhaustion handoff、composite、yield-priceには既存の合成ヌル監査がある。しかし候補規則のglobal mean CIはevent windowの重なりから生じる系列相関を補正しない。各採用候補について、branch・horizon・最小event数・fold・overlap policyを固定して、white noise / regime-switching volatility / bid-ask bounceの標準400複製へ再投入する。`partial`のイベント不足は非候補と合算せず別に報告する。候補率だけでなく、重複を除いた評価windowまたはevent-time block bootstrapのどちらを候補規則へ採るかを、結果を見る前に決める。
- **対象B: lead-lag**: 現行のFisher-z+Bonferroniは時系列自己相関と隣接lag間の依存を扱わない。primary/referenceの同時相関・exact timestamp欠損・各系列の自己相関を保存しつつ、片方をcircular block shiftして時差予測性だけを壊すpair empirical-null auditを追加する。候補は正lag、事前固定したlag family、fold符号、Bonferroniに加え、同一データ・同一lag gridから計算したfamily-maximum empirical p値が名目α以下の場合だけにする。既存のFisher値は説明用に残し、採用判定には使わない。
- **対象C: session handoff**: 対象Aのsession exhaustion handoff runとして扱い、直前session return・handoff窓・range re-entry・opposite body・forward update閾値を凍結する。London DSTとcross-midnight sessionを含むため、合成時刻列が実際のsession clockに適合することを事前テストし、UTC等間隔の合成系列を無条件に「同等の市場日」と主張しない。
- **段階(1)の入力証跡**: 監査CLIが受ける完全な条件JSONを、登録時の研究ジャーナルへcanonical JSONと定義hashの組として保存していない過去記録がある。`definitionHash`や自然言語thesisから入力を推測してはならない。したがって、既存の完全な実行入力がコード・E2E設定・監査ログに残る候補だけを段階(1)へ入れ、残りは「再実行不能な過去探索」と明示する。今後はevent hypothesis登録時に`audit_definition`を必須保存し、CLI入力と同じhashを検証する。これは7系統の候補率を比較する前提条件である。
- **既知の着手順**: `session_exhaustion_handoff`のEURUSD 60分v2契約は、既に3模型×400複製・5,000本で完走済み(候補率0.75〜1.75%、全draw評価可能)なので再実行しない。次は、完全なFVG 60分/15分契約を監査入力として固定し、続いてaftershock・failed breakout・session auction・composite・yield-priceの順に、完全入力の有無を確認してから実行する。aftershock CPI v1は現在5イベント・1検出で最低10イベントを満たさず、監査候補にはまだならない。
- **段階(1) 実測 2026-07-31 — FVG 15分 bearish**: 事前登録済みの `fvg-retest-cross-market-15m-20260726` から、bearish branch・16本(4時間)・最低30 event・3fold・gap 3bps・impulse body 0.60・48本以内first retest・far boundary hold・target 10bps・trial 1を再現した。標準3模型×400複製×5,000本はすべて評価可能・失敗0。候補率は white noise **4.75%** (19/400, 95% Wilson 3.06〜7.30%)、regime-switching volatility **7.25%** (29/400, 5.10〜10.22%)、bid-ask bounce **6.25%** (25/400, 4.27〜9.06%)。レジーム切替ボラは名目5%を上回るため、このbranch規約を校正済み候補として扱わない。模型率は合算しない。
- **段階(2) 実装・実測 2026-07-31 — 非重複FVG v3**: `fair_value_gap_retest`へ明示的`overlap_policy`を追加した。既存v2の既定は`allow_overlapping_windows`のまま保持し、`exclude_later_event`では採用済みシグナルの**最大**outcome horizonに重なる後続eventを除外する。この選択を`selectionContract`・quality counterへ出し、v3として識別する。同一FVG 15分 bearish規約へこのpolicyだけを追加して再校正した結果、white noise **2.50%** (10/400, 1.36〜4.54%)、regime-switching volatility **2.00%** (8/400, 1.02〜3.90%)、bid-ask bounce **1.75%** (7/400, 0.85〜3.57%)。全draw評価可能・失敗0で、いずれも名目5%を超えない。これは重複除外を含む新v3候補規約の校正値であり、実データ候補の再評価は段階(3)で行う。
- **段階(1) 残り5系統の棚卸し 2026-07-31**: 既存journal・コード・E2E設定を照合した。`session_auction`は候補branch/horizonを含む完全な監査入力が保存されていない過去探索であり、hashやthesisから再構成しない。`event_aftershock_retest`はCPI v1が5イベント・1検出で最低10検出を満たさず、合成側の外生event scheduleも未凍結である。`failed_breakout`は4記録のうちEURUSD 60分38件・XAUUSD 30分31件が最低50 event未達、EURUSD 60分51件・XAUUSD 60分59件は最低数を満たしたが全branchのCIが0を跨ぎ、いずれも`inconclusive`で候補なし。`composite_condition`も最低20/50 event未達またはCIが0を跨ぎ、候補なし。`yield_price_nonconfirmation`は前向き仮説が収集中で、候補branchの実測証跡がまだない。したがって、この5系統を後付けで監査入力へ変換して数値を作ることはしない。段階(1)の監査対象は、完全に復元できたFVG 15分 bearishと既済のsession handoffで完了とする。今後の新規候補は`audit_definition`付き登録後にのみ同じ監査へ進める。
- **対象B 監査入力の束縛と再測定 2026-07-31**: 上記の再現不能を受け、`runLeadLagFalsificationAudit`の戻り値へ`auditDefinition { runner, input, inputHash }`を追加した。`FalsificationAuditResult`は生成側(model・replications・firstSeed・bars・timeframeMinutes・実効volatility・実効rho)を既に固定していたが、**study側の契約、とりわけfold境界が呼び出し側にしか存在しなかった**。省略されたseedやrhoも監査自身の解決済み値からhashを作るため取りこぼさない。fold境界を1日動かすとhashが変わることを回帰テストで固定した。`canonicalDefinition.ts`をkey整列JSON+sha256の共通実装として新設したが、`strategyResearchJournal`のhashは追記済みjournalに永続化されており変更すると既存記録の検証が壊れるため移行しない。
- **対象B 再測定 2026-07-31(旧3.25%の検証ではなく別測定)**: 条件を先に固定して実行した。系列全期間の2分割fold(2006-01-02T00:00:00.000Z〜2006-04-16T04:00:00.000Z / 〜2006-07-29T07:00:00.000Z)、`firstSeed: 1`、`rho: 0.7`、5,000本・60分足・maxLag 10・最小30・信頼水準0.95・trial 1。400複製は**8/400 = 2.00%** [1.02, 3.90]、1,500複製は**22/1500 = 1.47%** Wilson 95% **[0.97, 2.21]**。いずれも失敗0・評価不能0・`status: complete`・`exceedsNominalAlpha: false`。**1,500複製で区間上限が2.21%となり名目5%を明確に下回った**。`inputHash: sha256:2b2bc61faa21521aa54fedfdc05f348318bc1a4c9f8faafe6640bc6228cc0c28`。旧400複製の3.25%とは出発点が異なるため、複製数を増やして締まったという読み方はできない。これはfactor-null(rho=0.7)1模型の結果であり、regime-switching volatility / bid-ask bounceを含むペアnullは未測定である
- **対象B MCPツール化と境界統一 2026-07-31**: `runLeadLagFalsificationAudit`は戻り値へ`auditDefinition`を持たせても、呼び出す手段が使い捨てスクリプトしかなく、条件が散文へ落ちる経路が残っていた。**束縛は入口を用意して初めて機能する**ため、`run_lead_lag_falsification_audit`を他2つの監査ツールと並べて露出した。`folds`は候補規則がfold符号安定を要求する以上評価不能になるので必須(2〜12)とした。あわせてMCPスキーマが純関数より緩かった箇所を揃えた — `max_lag_bars`は上限100→**50**(純関数は50超でthrow)、`minimum_observations`は下限2→**4**(純関数は4未満を拒否)。緩いスキーマは、実行不可能な設定を「試したが失敗した」記録として残しうるため、入口で弾く。MCP統合テストで`inputHash`形式・`study.folds`件数・`status: complete`を固定した。fold件数を検証対象に含めたのは、今回の再現不能の原因そのものが結果に載ることを保証するためである
- **対象B プロセス跨ぎの検証 2026-07-31**: 固定条件をMCP経由で再実行し、直接呼び出しと同一の`inputHash: sha256:2b2bc61faa21521aa54fedfdc05f348318bc1a4c9f8faafe6640bc6228cc0c28`、同一の**22/1500 = 1.47%** [0.97, 2.21]、失敗0・評価不能0・`complete`を得た。**独立した2経路が1つのhashへ到達したことが、この数値を引用可能にする根拠**である。以後この監査のrateは`inputHash`と対で記録する
- **対象B ペアnull拡張の事前決定・実装 2026-08-04**: 単系列3模型を独立な2脚へ載せるだけでは同時相関を持たず、旧`factor_null_pair`は同時相関を持つが定常白色雑音だけだった。両方を同時に満たす厳しいnullとして`factor_regime_switching_volatility_pair`と`factor_bid_ask_bounce_pair`を追加した。**結果を見る前の固定判断として、regime-switchingのボラティリティ状態は両脚で共有する**。独立状態は実際のクロスアセット系列より依存を弱め、監査を易しくするため採らない。bid-ask符号は相関mid pathの上で脚別に独立とする。全paired auditは`pairStructure { marginalModel, crossSeriesDependence, volatilityStateDependence }`を返し、lead-lagの`auditDefinition`とhashへ含める。旧v1 hashと新契約を混同しないためrunner/MCP methodologyはv2へ更新した。これは#52対象Bの合成null範囲を拡張したもので、実系列を片脚circular block shiftするpair empirical-nullの代替ではなく、対象B全体を完了扱いにしない
- **対象B ペアnull拡張の実測 2026-08-04**: 2026-07-31に固定した条件(firstSeed 1、5,000本・60分、maxLag 10、最低30、95%、trial 1、2fold)を変えず、新規5模型を各400複製で測定した。独立white noiseは**11/400=2.75%** [1.54,4.86] (`sha256:b24a92293977c1ae6e6f86931599a500c62454b8314a3d3103b37bf42c2ab8fa`)、独立regime-switchingは**16/400=4.00%** [2.48,6.40] (`sha256:24f73e53b9eb160c5ce1d368971bb126ea073844f58867f81489afb5b517e1b7`)、独立bid-askは**9/400=2.25%** [1.19,4.22] (`sha256:d4c763076b84472f9e883ccf6374e66fa15d84db95c494c19ded22a06b9ff0f1`)、共有regime-switching factor pairは**278/400=69.50%** [64.82,73.81] (`sha256:71039018658995f75b254acbd997befed22a320e43601d8974d15ea916458653`)、bid-ask factor pairは**10/400=2.50%** [1.36,4.54] (`sha256:197d42e0254993dc1ec304e77463ad0e9b44e0ff641bf262dedae4c2a764d553`)。全draw評価可能・失敗0。共有クラスタ模型の超過は、生成系列へ方向lagを植えた結果ではなく、現行のreference circular shiftが同時相関と共有ボラ状態を帰無反復から除去し、共通クラスタ下のFisher統計を校正できないためと診断した。従って現行lead-lag候補規約は**共有クラスタ・ボラを持つ相関ペアに対して未校正**であり、校正済み候補として使わない。次段階は、同時共分散と時変ボラを保ったまま時差方向だけを壊す帰無再標本化規則を結果を見る前に固定すること
- **yield-price 3模型配線 2026-08-04**: 標準event-study監査のyield-priceだけが無効な`model: white_noise`指定を内部で捨て、factor white 1模型に固定されていた。単系列modelを対応するfactor pairへ明示変換し、標準3模型をそれぞれ別runとして返すv2へ更新した。共有regime-switchingの設計判断も各runの`pairStructure`へ残る。現時点のyield-priceは候補branchの完全な前向き実測証跡がなく、後付け入力で率を作らないため、配線テストまでを完了とし実測校正は未着手のまま残す
- **対象B 処方(a)の事前固定・v3実装 2026-08-04**: 共有clustered factor pairで69.5%となった原因を、生成器ではなく同時相関と共有ボラ経路を破壊する循環シフト帰無の不整合と判断した。処方を比較した後、結果を見る前に(a)統計量段階の因果的ボラ標準化を選択した。各系列のlog returnを**現在returnを含まない直前20本のRMS**で割り、窓20・centeringなし・scale 0/非有限はfail-closedとして固定する。窓や推定法を入力で変更できない。旧raw-return経路は`returnStandardization: none`として再現専用に残し、MCPとfalsification auditの既定を`causal_prior_20_rms`へ変更、methodology/runner/hashをv3として分離した
- **対象B 処方(a)の6模型再校正 2026-08-04**: 同じ固定条件・各400複製でv3を測定した。独立white noise **12/400=3.00%** [1.72,5.17] (`sha256:a5f24ab285099171a815da80d753b297b62faa0f253591a31c3005637488352f`)、独立regime-switching **9/400=2.25%** [1.19,4.22] (`sha256:6909c5586588a3b17ee7e832f69e56874cc1c8a96dbbfc6643f396a52e42e367`)、独立bid-ask **9/400=2.25%** [1.19,4.22] (`sha256:6a78e5bc59472539ad7285cccdee5b5c6fa0c5c4983bec49fc175a1301e29d49`)、factor white **9/400=2.25%** [1.19,4.22] (`sha256:8a881ce1bf5c5ca84660f9128b30b997f6b584f8fed3db13669ff3d5cb836dba`)、共有regime-switching factor pair **30/400=7.50%** [5.30,10.50] (`sha256:ae4fd1d7eac65c22d4b95f6e48b496f74c5ffd6ef908cc8bf4d82cf9b42a8170`)、bid-ask factor pair **10/400=2.50%** [1.36,4.54] (`sha256:1fafc4c4e3e812926f19af8ff939b311ddc22331e5fd6579c8a7c4030c0daf7b`)。全draw評価可能・失敗0。処方(a)は問題模型を69.5%から7.5%へ大幅改善したが、Wilson下限5.30%で名目5%をなお上回る。事前固定した窓を結果後に調整せず、v3も**未校正**と判定する。統計ゲート通過は今後の監査用`statisticalGateEligible`へ残す一方、公開`candidateEligible`とjournal記録は`candidate_rule_not_calibrated_for_shared_clustered_volatility`でfail-closedとした。次の処方を新契約として事前固定・再校正するまで、実データ候補へ再適用しない
- **MCPスキーマと純関数の境界一致点検 2026-07-31(修正不要)**: lead-lagで見つかった「入口が実装より緩い」問題が他ツールにもあるかを全数点検した。`src/server.ts`のz.number境界と、`src/*.ts`側の検証throwを突き合わせ、疑わしい11件を実コードで確認した。**結果は全件一致で、修正すべきものはなかった**。自動抽出が挙げた11件はすべて偽陽性で、原因は(a)純関数が`!(x > 0 && x < 1)`の形で排他境界を書くため正規表現が下限と上限を反転して拾ったこと、(b)`minimum_observations`のように同一パラメタ名が5ツール・別々の純関数へ対応するのに1つへ紐付けたこと、の2点である。手で確認した対応: coverage系4件は純関数`> 0 && <= 1`に対しMCP`.gt(0).max(1)`、`directional_move_atr_threshold`は`> 0`に対し`.gt(0).max(100)`、`elevated_volume_z_score`は`> 0 && <= 10`に対し`.gt(0).max(10)`、`low_volatility_ratio`は`> 0 && < 1`に対し`.gt(0).lt(1)`、`high_volatility_ratio`は`> 1`に対し`.gt(1).max(100)`、`close_location_threshold`は`>= 0.5 && < 1`に対し`.min(0.5).lt(1)`。整数系も`max_lag_bars`以外の全件が一致していた。**つまり lead-lag の 100/50・2/4 が唯一の実例で、他所からの伝播ではなく既存ツールの数値を写し違えて作り込んだものだった**。逆向き(MCPが純関数より厳しい)は`configuration_trials`が1,000と100,000、`window`が250と500で併存するが、安全側であり実行時例外にはならない。意図的な使い分けか未確認のため、変更はしていない
- **段階(3) 実データ再評価 2026-07-31 — FVG v3**: 定期研究収集CLIを`fvg_retest_event_study_v3`へ切り替え、前向き登録済み`xauusd-15m-bearish-fvg-trend-down-forward-20260726`を再読した。5,000本(閉じた足4,999本、2026-05-15T14:15Z〜2026-07-31T09:15Z)を明示ロードし、登録後・bearish・prior `trend_down`・非重複windowまで適合したprimary 16本eventは**1件**で、最低50件に未達。従って候補・優位性・不採用のいずれも判定せず、前向き収集を継続する。同一runのEURUSD/US10Y非追随とEURUSD 50分lower-wickも最低event数未達であり、いずれも新しい候補を出さない。収集結果はchartを復元して終了し、既存最大値を上回らなかったためログ追記は0件だった。
- **対象B 実装(2026-07-31)**: `compute_lead_lag_relationships`へ任意の`empirical_null_calibration`を追加した。閉じたexact-timestamp joinで得たreturn列の一方を、走査した正lag familyの外側へ一様に循環シフトし、各系列の並び・自己相関・元の時刻欠損構造を保ったままreference-to-primaryの時差関係だけを切る。固定1,000反復・seed `20260731`・family maximum absolute Fisher-z statisticでlagごとの経験的p値を算出し、同じ証拠窓・同じlag gridに束縛した`calibrationId`を返す。既存のFisher/Bonferroni値は説明用に残すが、候補記録には使わない。候補には正lag、2つ以上の事前fold、fold符号安定、Bonferroni、経験的family-wise p値をすべて要求し、校正なし・不安定fold・負lagは`candidateBlockers`へ明示する。これは同一証拠窓の統計校正であり、因果・収益性・OOS再現を保証しない。
- **対象B factor-null監査(2026-07-31)**: `runLeadLagFalsificationAudit`を追加し、5,000本・60分足・正lag±10の正lag family・2 fold・最小30・400複製を実行した。各複製は固定1,000反復の循環シフト校正まで通し、400/400評価可能・失敗0。候補は**13/400 = 3.25%**、Wilson 95%区間は**[1.91%, 5.48%]**、`exceedsNominalAlpha: false`。**この数値は再現不能・未検証である(2026-07-31 追記)**: fold境界・`firstSeed`・`confidenceLevel`・`configurationTrials`が記録されておらず、fold境界・seed・rhoを8通り試した結果は0.75%/1.50%/2.00%/2.00%/2.00%/2.00%/2.25%/3.00%で、13/400に一致するものがなかった。fold境界だけで0.75%〜2.00%と3倍近く動くため、これらが未記録である限り引用できない。ただし`exceedsNominalAlpha: false`という結論の向きは試した8通りすべてで一貫していた。これは同時相関`rho=0.7`を含むfactor-null pairに対する結果であり、白色雑音・レジーム切替ボラ・bid-ask bounceの3単系列模型を測った結果ではない。Target Bの固定契約がこのnullに対して名目5%を明確に超過しないことを確認したが、実データの因果性・収益性・OOS再現は示さない。
- **実データ再測定 — USDJPY × THINKMARKETS:USDINDEX (2026-08-02)**: 比較チャートを従来の`TVC:DXY`から`THINKMARKETS:USDINDEX`へ差し替えた後、`OANDA:USDJPY`との60分足を同じ固定候補規約(`maxLag 10`、最低30、95%、trial 1、全期間二分fold、経験的ヌル1,000反復)で再測定した。TradingViewが返したのは各300本(2026-07-15T09:00Z〜2026-07-31T20:00Z)、exact一致264本・return 263本であり、週末等の不連続12本により`partial`となった。候補は**0件**。正lagで最大の`lag 5`は相関+0.110、Bonferroni p=1.000・経験的family-wise p=0.251で不通過。絶対値最大の`lag 8`は相関−0.160、通常p=0.011だがBonferroni p=0.221・経験的p=0.128で不通過し、さらにprimaryに対して非取引可能な符号である。供給元・指数定義が異なるため旧`TVC:DXY`結果との優劣比較はしない。これは短い表示履歴での**候補なし**という記述的結果であり、因果性・収益性・採用根拠を示さない。長期履歴が明示ロードできた場合に同一契約を再実行する。
- **異なるバー境界の安全な4時間結合(実装・実機, 2026-08-02)**: `OANDA:USDJPY`の既成4時間足は`21/01/05/... UTC`、`THINKMARKETS:USDINDEX`は`00/04/08/... UTC`に開始し、各バーは1時間しか重ならない。近い開始時刻を対応させると別の4時間returnを同一観測として扱うことになるため、`compute_lead_lag_relationships.alignment_mode: resample_closed_60m_to_utc_grid`を追加した。既定`exact_utc`は変えず、この明示モードだけが両チャートを一時的に60分足へ切り替え、閉じた60分足4本がすべて揃うUTC固定4時間バケットだけを再構成する。欠損・形成中・重複・格子外のsource barは補完せず拒否またはbucket除外し、応答には生OHLCを返さず件数だけを残す。内側reference→外側primaryの順で元状態へ復元し、復元不能なら結果を返さない。純関数の完全bucket/欠損bucket棄却とMCPの切替・復元・生バー非返却をテストで固定した。実機では60分足各1,204本からUSDJPY 290、USDINDEX 286の4時間gridを作り、exact一致247本・return 246本を得た(不連続49本で`partial`)。同期間二分fold、正lag 1〜10、95%、Bonferroni、経験的ヌル1,000反復で候補は**0件**。最大の正相関はlag 4の+0.148(通常p=0.021)だが補正p=0.449、経験的family-wise p=0.175、fold符号不安定で不通過。測定後に両チャートと既存Studyが`240`へ復元されたことを確認した。この4時間再集約契約は60分足・日足の既成バー結果と別の記述的仮説であり、因果性・収益性・採用根拠を示さない。
- **判定順序**: (1) 現行の固定候補契約を監査して数値を記録、(2) 偽陽性率が名目を超えるか、重複windowの推論不整合が確認された場合だけ経験的ヌル候補ゲートを実装、(3) 新ゲートを同一3模型で再校正、(4) 実データの候補を再評価する。候補規則と探索対象を同時に変えない。再校正完了までは各結果を`exploratory_only_not_calibrated`として扱う。

### #64 対象B完了 — リード・ラグ候補規則は現実的なヌルで名目水準を保てていなかった(2026-08-02)

- **経緯**: #52 対象B の「regime_switching_volatility / bid_ask_bounce を含むペアnullは未測定」を閉じるため、ペアnull生成器を6模型へ拡張した。**その拡張が候補規則の欠陥を露出させた。** 測定して初めて分かったことであり、模型を足さなければ永久に見えなかった
- **6模型の内訳**: `generateFactorNullPair`が3つの周辺分布を取れるようになり(同時相関あり)、`generateIndependentNullPair`が3つ(系列間依存なし)。因子ペアのクラスタボラは**状態を共有**する。独立な状態は「ボラティリティ・クラスタの最中にだけ依存を弱める」ため、実在する2資産より易しいヌルになるからである
- **設計判断を結果自身へ載せた**: #52 は「共有するか否かを事前に決めて記録する」と規定していたが、BACKLOGへ1行書くより強い形にした。`FalsificationAuditResult.pairStructure { marginalModel, crossSeriesDependence, volatilityStateDependence }`により、**率が必ず「周辺分布・系列間依存・ボラ状態の共有」と対で残る**
- **標準化なしの測定(400複製・rho 0.7・5,000本・60分足・maxLag 10・最小30・95%・trial 1・2分割fold)**:

  | ペアnull模型 | 系列間依存 | ボラ状態 | 候補率 |
  |---|---|---|---|
  | factor_null_pair | 同時相関 | 一定 | 8/400 = 2.00% |
  | **factor_regime_switching_volatility_pair** | **同時相関** | **共有** | **278/400 = 69.50%** |
  | factor_bid_ask_bounce_pair | 同時相関 | 一定 | 10/400 = 2.50% |
  | white_noise | 独立 | 一定 | 11/400 = 2.75% |
  | regime_switching_volatility | 独立 | 独立 | 16/400 = 4.00% |
  | bid_ask_bounce | 独立 | 一定 | 9/400 = 2.25% |

  全模型`complete`・失敗0。**6模型中5つは名目5%以下に収まり、「同時相関 かつ ボラ状態共有」という実在する2資産に最も近い1つだけが 69.50%** だった
- **同時相関は原因ではない**: rho を 0 / 0.3 / 0.7 と振ると共有ボラ模型は 75.50% / 73.00% / 69.50%。**rho=0(平均の相関ゼロ)でも 75.5%** で、むしろ rho が上がるとわずかに下がる。原因は**ボラティリティ状態の共有そのもの**である
- **機構 — 壊れていたのは生成器ではなく循環シフトのヌル**: 観測データでは σ_p(t) と σ_r(t−k) が同じ状態に駆動されるため積 r_p(t)·r_r(t−k) の分散が大きい。参照系列だけを循環シフトすると両者が独立になり分散が小さくなる。結果、観測統計量がヌル分位を過剰に超える。**このヌルは「同じデータ、時差関係なし」ではなく「同じデータ、時差関係なし かつ 同期ボラなし」という、より弱い帰無だった**。同じ周辺過程でも独立ペアなら 4.00% に収まることが、差が同期の有無だけであることを示す
- **候補規則は連言なので、69.5% が通ったことは経験的ヌルが7割方素通りさせていたことを意味する**。多重度補正としても機能していなかった
- **処方(a)を採用 — 統計量の段階で因果的に標準化**: `causalPriorRmsStandardizePair`。各系列の収益率を**直前20本のみ**のRMSで割ってから Fisher-z を取る(当該バーを含まないため先読みなし)。ウォームアップ20本は落とし`standardizationWarmupReturnsExcluded`で報告する。統計量の定義変更であるため方法論を分岐させた — study側 `lead_lag_relationships_v3_causal_prior_20_rms`、ヌル側 `lead_lag_empirical_null_circular_shift_causal_prior_20_rms_v2`。**どちらの統計量で出た数字かが結果自身から判別できる**
- **標準化後の測定(同条件・400複製)**: factor_null_pair 2.25%、**factor_regime_switching_volatility_pair 7.50%**、factor_bid_ask_bounce_pair 2.50%、white_noise 3.00%、regime_switching_volatility 2.25%、bid_ask_bounce 2.25%。**69.50% → 7.50% と9分の1**。他5模型は悪化せず、独立レジーム模型はむしろ 4.00% → 2.25% と改善した
- **残差の確定(1,500複製)**: **119/1500 = 7.93%** Wilson 95% **[6.67, 9.41]**、`complete`・失敗0。**区間下限 6.67% が名目5%を上回るため、超過は確立している**(ばらつきの範囲ではない)。`inputHash: sha256:dee9afe4ce56f82be2fd07feb5fe6d6f7ccde9330625d71ba5849099b2415b20`、`runner: lead_lag_falsification_audit_v3`
- **残差の理由**: 共有状態は対数分散に毎バー sd 0.15 の衝撃が入るため、20本RMSでは追随しきれない。残った同期ヘテロスケダスティシティがそのまま 7.93% に出ている
- **窓長を率に合わせて縮めてはならない**: 20本は測定前に決まった値であり、7.93% を見てから短くするのは #57(最小効果量)・#60(校正済み構成)で排除してきた研究者自由度そのものである。筋の通る道は3つ — **(i) 20本のまま 7.93% を校正値として記録する、(ii) 別の窓長を率とは独立な根拠で事前登録してから測り直す、(iii) 実現率が5%になるよう名目αを絞る(ただしこの特定のヌル模型への合わせ込みである旨を併記)**。現時点では **(i)** を採る
- **記録済み数値の再解釈**: `1.47%`(1,500複製)と `2.00%`(400複製)は **`factor_null_pair`、すなわちボラ状態を共有しないヌルの下でのみ成立する**。銅/金、EURUSD/US10Y をはじめ相関資産ペアはボラ・レジームを共有するため、これらを「リード・ラグ規則が名目を守る証拠」として引用してはならない。`8/400 = 2.00%` は今回のコードでも完全に再現し、white_noise ペアの生成出力が HEAD と一致することも確認済みで、**旧測定が誤っていたのではなく、ヌルが現実の一部を欠いていた**
- **ハッシュの取り扱い**: runner は v1 → v3(`pairStructure`と`returnStandardization`の definition 追加による)。旧 `inputHash: sha256:2b2bc61f...` は **v1 runner のもの**であり再現しない。同条件を v2 で回した際の値は `sha256:7b6e2483...`。「rateは`inputHash`と対で記録する」規則を守るには、**ハッシュがどの runner のものかを併記する**必要がある
- **運用への帰結**: リード・ラグを捨てる話ではない。**この経路から出た候補は、名目の約1.6倍という測定済みの偽陽性率と対で読む**。そしてその数字は今回初めて存在する
- **未了**: 処方(b)(ブロック符号反転。|r| を保存するのでボラ経路も同期も温存されるが、ラグ0の同時依存も壊すため factor null の設計意図と衝突する)は未実装・未測定。(a) との優劣は同じ6模型パネルで比較できる

### #53 1分足CSVからのM15集約と、その正しさの証明(実装, 2026-07-31)

- **動機**: feature scanの検出力は運用構成で平坦ボラ15〜20bps・クラスターボラ約42bpsの1足効果を要し、実市場にその大きさは無い。規則側は既に名目内へ校正済みで、**残る律速は標本数**である。手持ちのEURUSD 1分足CSV(2012-01-03〜2026-06-30、542万行、274MB)をM15へ集約すれば、現行4,000バーに対し65倍の標本になる
- **素材の欠陥1: タイムゾーン規約が2015年に切り替わっていた**: 曜日分布で検出した。2012-2014は土曜バーが年約19,200本・月曜00-06時が0本で、週が月07:00〜土06:49に走る**JST(UTC+9)**。2016年以降は土曜0本・月曜00-06時が年約21,300本で、月00:00〜金23:59の**NY+7時間**。2015年は両者が混在する移行年。一括変換すると前半3年が6〜7時間ずれるが、**ずれが時間単位なのでM15境界には乗り、見た目では壊れていることが分からない**
- **素材の欠陥2: 2025年4月と6月が丸ごと二重**: 重複61,561件、内容の矛盾は0件。ファイル結合時の事故であり元データの品質問題ではない。非隣接に現れるため隣接重複としてではなく順序異常として弾かれる
- **規約の確定は推測ではなく実測**: 金曜の最終バーがUS/EU夏時間の食い違う3月中旬〜下旬も含め**全年23:49固定**だった。EET(EU規則)なら該当週だけ22:49へ1時間早まるはずで、そうならないことがNY+7の証拠である
- **実装**: `fxCsvM1Aggregation.ts`(純関数)と`fxCsvM1AggregationCli.ts`。`start_from_broker_date`は既定値を持たず必須とし、規約切替を無言で跨がせない。バケットは絶対UTC境界なので週末は空バケットになり金曜と月曜が結合しない。同一内容の重複は除去、内容が異なる重複は`conflictingDuplicateTimestamps`として別計上。順序異常は件数と**範囲**を報告する
- **突き合わせによる証明(2026-07-31)**: TradingView OANDA:EURUSD 15分足と重複期間で照合し、**2,809件すべての時刻が一致**した。OHLC最大差は中央値0.20pips・90%点0.70pips。15分ずれや6〜7時間ずれがあれば一致0件になるため、**タイムゾーン規則・バー開始時刻規約・集約規則の3つが同時に実証された**。価格差はOANDAとCSVベンダーというデータ源の違いによる
- **実行結果**: 261,141本(2016-01-03T22:00Z〜2026-06-30T20:45Z)、不正行0、被覆率下限未達0。除外された順序異常61,559行の範囲は**2025-03-31〜2025-06-30**で、事前に特定した重複月と一致し、実データを取り違えて捨てていないことが範囲としても確認された。61,559 + 隣接重複2 = 61,561で事前カウントと完全一致
- **証拠階層と限界**: `official_revised_history`。前向き・OOS・主検定には使えない。volumeはtick数であり出来高ではない。**NYクローズ(21:00 UTC)のバーは他ソースとの乖離が最大**(5.7〜8.5pips)で、流動性が最も薄い時間帯に対応する。研究でこの時刻を扱う際は注意が要る
- **次段階**: この標本でfeature scanの検出力曲線を引き直す。標本65倍なら最小検出効果はおよそ1/8になり、平坦ボラで2〜3bps前後まで下がる見込みで、そこで初めて実市場にありうる効果量の範囲に入る

### #54 標本拡大による検出力曲線の実測(2026-08-01)

- **検証したかったこと**: 「候補規則は名目内に校正済みだが、規則が何かを見つけられるだけの標本がない」という診断と、「標本を増やす」という処方が正しいか。理論上は最小検出効果が1/√nで下がるが、feature scanの候補規則は非重複サンプリングをhorizonで割る構造を持つため、そこが律速なら標本を増やしても曲線は下がらない。**下がるかどうかは測らないと分からない**
- **測定**: 合成white noise・M15・6特徴の運用family・horizons [1,5,21]・`bullish_body`直後へ固定bps注入。20,000本と50,000本は60複製、全点で評価不能0・失敗0
- **結果 — 標本と80%点**: 4,000本で15〜20bps(既測)、20,000本は8bpsで**93.3%** [84.1, 97.4]、50,000本は5bpsで**98.3%** [91.1, 99.7]。50,000本での曲線は2.0bps **11.7%** [5.8, 22.2]、2.5bps **26.7%** [17.1, 39.0]、3.0bps **43.3%** [31.6, 55.9]、5.0bps 98.3%で、**80%点は3.5〜4bps**と読める
- **診断と処方の両方が実証された**: 標本12.5倍(4,000→50,000)で80%点が15〜20bpsから3.5〜4bpsへ**約5倍改善**し、理論値1/√12.5 = 1/3.5とよく一致する。1時間足4,000本でクラスターボラ42bps必要だった状態から、実市場にありうる効果量の範囲へ入った
- **実標本261,141本への外挿**: 50,000本からさらに1/√5.2 = 1/2.28で**1.5〜1.8bps**。ただし外挿であり実測ではない
- **検出可能になっても収益にはならない**: EURUSDのスプレッドは0.1〜0.5 pips(1〜5bps相当)で、**検出可能になった効果量が取引コストと同じ桁**である。統計的に検出できることと、執行後に残ることは別問題であり、この区別は従来どおり維持する
- **制約1: 合成ヌル生成器の上限**: `syntheticNullSeries.ts`の`MAX_BARS = 50000`により、実標本261,141本での検出力は**直接測れず外挿になる**。100,000本を指定すると全複製が例外になり`failed`へ入り、`evaluated = 0`・`detectionRateInterval = null`となる。上限引き上げは資源保護の設定変更であり未実施
- **制約2: 計算量**: 1複製あたり20,000本で4.6秒、50,000本で10.3秒、100,000本で約21秒。261,141本を60複製で測るなら1点1.5時間級になる
- **手順上の失敗(記録)**: 最初の段階測定スクリプトが`detectionRateInterval`のnullを想定しておらず、100,000本で全複製が失敗した際に例外で停止し、**先に完了していた2点は進捗ファイルに書き出していたため助かったが、書いていなければ約15分の測定を失っていた**。長時間の測定は点ごとに永続化し、集計値がnullになりうる分岐を必ず持つ

### #55 実データfeature scanで初の候補、ただし採用不能(2026-08-01)

- **結果**: EURUSD M15 261,141本(2016-01-03〜2026-06-30、`official_revised_history`)へ校正済みゲート付きでfeature scanを実行。18バケット中**5件が`candidateEligible`**となった。本プロジェクトで実データから候補が出たのは初めてである。`calibrationId: sha256:e9b48943...`、blockLength 63、family対象18・除外0、所要1.3分
- **候補5件**: `body_direction/bearish_body` n=60,535 mean **+0.173bps** empP=0.0010、`body_direction/bullish_body` n=61,242 **-0.167bps** empP=0.0010、`directional_streak/down_streak` n=28,472 **+0.196bps** empP=0.0010、`directional_streak/up_streak` n=28,993 **-0.125bps** empP=0.0010、`range_position/lower_range` n=88,031 **+0.080bps** empP=0.0010
- **採用不能の理由1 — 効果量が検出可能領域の一桁下**: 261,141本での80%検出力点は外挿で1.5〜1.8bpsだったが、検出された効果は0.08〜0.20bps。矛盾ではない。標本が巨大なら80%点より小さい効果もp値としては極端な値を出す。**`p=0`や`empP=0.0010`(1,000反復の下限)は効果の大きさではなく標本の大きさを示している**
- **採用不能の理由2 — 符号が完全対称で機構が既知**: bullish_body -0.167 / bearish_body +0.173、up_streak -0.125 / down_streak +0.196、upper_range -0.049 / lower_range +0.080。**すべて直前の動きと逆向き**で、1分足を15分足へ集約した系列に残る短期の負の自己相関、すなわちbid-ask bounceである。falsification auditの3模型の一つ`bid_ask_bounce`が想定していた構造がそのまま実データに現れた
- **採用不能の理由3 — スプレッドの20〜60分の1**: EURUSDのスプレッドは1〜5bps相当で、0.08〜0.20bpsは執行した瞬間に消える
- **ゲートは正常に動作した**: 18バケット中13件を落とした。`gap_direction/gap_down`はp=0.024で通常の基準なら有意だが、family-wise empirical p=0.2138で棄却された。**多重度補正が実データで効いた実例**である
- **判明した規則の欠落 — 最小効果量の事前登録がない**: 候補条件は非重複Newey-West・Bonferroni・最低件数・経験的ヌルp値で構成され、**効果量の下限を一切要求していない**。標本が十分大きければ0.08bpsでも候補になる。carry主検定には`minimum_annualized_effect: 0.027`があるが、feature scanには対応物がない。スプレッドを踏まえた下限(例: 10bps)を候補条件へ加えれば今回の5件はすべて落ちる。**「統計的有意性は効果の存在を示すが大きさを何も言わない」という限界が、候補が出て初めて可視化された**
- **次段階**: (1) 最小効果量を候補条件へ事前登録する、(2) USDJPY・EURGBP・GBPAUD・XAUUSDへ横展開する。横展開では**ブローカー時刻規約をファイルごとに検証する**こと。`fxCsvM1Aggregation.ts`の`brokerClockRule`は`new_york_wall_time_plus_seven_hours`固定であり、別ソースのファイルを無検証で通すと静かにずれる

### #56 M15採用の根拠欠如と、足の長さを跨いだ再評価(2026-08-01)

- **経緯の訂正**: M15は研究上の検討を経て選ばれたものではなく、**継承された**。OANDA収集器が`granularity: "M15"`をハードコードしており、標本拡大の処方をその語で書き、1分足CSVでもそのまま採用した。当時「30分足は全銘柄で崩壊、M15はそれより細かく実行足としては未検証領域」と自ら注記しながら、標本数の魅力だけで進めていた
- **理論的な誤り**: 「標本65倍」の内訳を分解していなかった。暦期間が約0.5年→10.5年で23倍(本物の改善)、残りは1時間足→15分足の細分化である。**一定の暦期間で足を細かくしても、時間比例の効果に対する検出力は上がらない** — バー数は1/Δt、1バーの効果量はΔt、雑音は√Δtなので、t統計量は μ√n/σ ∝ Δt^0 となり足の長さに依存しない。#54の検出力曲線は足を固定して暦期間を伸ばした測定であり、そちらは有効
- **同一素材から4足を作成して再評価**: 検証済みのタイムゾーン規則と集約規則をそのまま使い、`--bucket-minutes`のみ変えた。M15 261,141本、M60 65,293本、M120 33,010本、M240 16,884本。いずれも不正行0
- **候補数は足を長くするほど単調に減る**: M15 **5件**、M60 **1件**、M120 **0件**、M240 **0件**(各18バケット中)
- **効果量はバー数比例で増え、有意性は標本減少で相殺された**: `body_direction/bearish_body`は+0.173bps(empP 0.0010)→+0.296(0.0070)→+0.424(0.114)→+0.797(0.185)。16倍の足で効果量は約4.6倍、つまり**Δt比例(16倍)ではなく√Δt比例(4倍)に近い**。時間比例の効果ではなく**1バーごとに一定量の平均回帰が起きる**性質であり、単位時間あたりでは足を長くするほど薄まる
- **符号の反転パターンは全足で維持**: bullishが負、bearishが正、up_streakが負、down_streakが正。M240まで残るため、1〜2バーで減衰する純粋なbid-ask bounceだけでは説明できない。ただしM120以降は候補基準を通らない
- **結論 — 採用可能な手法は見つからなかった**: 4足すべてで候補基準を安定して通る構造はない。M15の5件は26万本の標本が生んだもので、M60では反対側の`bullish_body`がempP 0.2288で落ち対称性を欠く。**最大のM240 `bearish_body`でも0.797bpsで、EURUSDのスプレッド1〜5bpsの5分の1以下**。足を16倍にしてもコストを超えない
- **律速の再特定**: 足でも標本でもなく、**EURUSDの短期構造にスプレッドを超える大きさがない**こと。#54で標本を増やせば検出力が上がることは実証されたが、検出できる領域に採用可能なものが無かった。M15継承の指摘は正しかったが、「1時間足なら見つかる」という含みは外れた

### #57 最小効果量10bpsの事前登録(実装, 2026-08-01)

- **決定**: 全通貨共通で**10bps**を候補条件へ事前登録した。#55で判明した「候補規則が効果量の下限を一切要求していない」欠落への対処であり、EURUSDのスプレッド1〜5bpsを踏まえた値である
- **実装**: `FeatureOutcomeRelationshipsInput.minimumEffectBps`を**既定値なしの必須**とし、候補判定を`exploratoryEligible && empiricalPasses && meetsMinimumEffect`へ変更した。`meetsMinimumEffect`は`|mean| * 10000 >= minimumEffectBps`。不成立時は`candidateBlockers`へ`minimum_effect_size_not_met`を出し、`effectBps`は下限に関わらず常に報告する。`definition`へも含めたので**下限の違う結果は`definitionHash`が変わり、同じ契約として混同できない**
- **型だけでは足りなかった**: テストが`.mjs`のため、TypeScriptで必須にしても`undefined`が黙って通る。`validate()`へ実行時検証を入れたところ**22件のテストが落ち**、全呼び出し元が炙り出された。既存テストは下限なしの挙動を検証しているため`minimumEffectBps: 0`を明示させ意味を保存した。**沈黙が「下限なし」を意味しない**構造にした
- **配線時の事故**: 一括置換が`run_lead_lag_falsification_audit`と`carry_panel_preflight`にも`minimumEffectBps`を注入した。型エラーで検出・除去したが、**型検査がなければ静かに混入していた**
- **EURUSD 4足の再評価 — 全て候補ゼロ**: M15 261,141本 5件→**0件**、M60 65,293本 1件→**0件**、M120 33,010本 0件、M240 16,884本 0件。M15の5件(0.08〜0.20bps)とM60の1件(0.296bps)はいずれも10bpsに遠く及ばず落ちた。**統計的有意性だけで候補になっていたものが、効果量の要求で正しく排除された**
- **未了 — 校正値の再測定**: 下限は候補規則の変更であるため、#52の判定順序に従えば既存の校正値は無効である。合成ヌルでの偽陽性率(white noise 0.0% / regime-switching 0.5% / bid-ask bounce 1.0%)も、検出力曲線(50,000本で80%点3.5〜4bps)も、**下限のない規則に対する測定**だった。10bps下限では10bps未満の効果は構成上検出不能となり曲線の意味が変わる。**横展開の前に同一3模型で再校正する必要がある**
- **横展開への含意**: 下限がなければ、標本の大きい足で必ずbid-ask bounceが候補として出て「候補あり、ただし全部コスト以下」を4通貨×4足で繰り返すことになった。下限を先に決めたことで、**候補が出れば初めて意味を持つ**
- **指摘と修正 — 10bpsが固定されていなかった(2026-08-01)**: 初回実装は`minimum_effect_bps`を`.min(0)`の可変パラメタにしていたため、**呼び出し側が`0`を渡せば10bps未満の候補を再び記録できた**。事前登録ルールが呼び出しごとに緩められる状態は研究者自由度そのもので、#45/#52が排除しようとしてきたものである。凍結定数`FEATURE_OUTCOME_CANDIDATE_MINIMUM_EFFECT_BPS = 10`を導入し、純関数は等値でないものを全て拒否、MCPスキーマ3箇所は`z.literal`とした。マジックナンバーではなく名前付き定数から引くことで、将来v2で変える際に1箇所で済み変更が追跡できる
- **探索モードの分離は不要だった**: `exploratoryEligible`は元から下限を適用せず、`effectBps`は下限に関わらず常に報告される。**探索経路は既に候補記録から構造的に分離されている**ため、可変値を残す必要がない
- **迂回不能の実測**: `0` / `5` / `9.99` / `undefined` / `null` / 文字列`"10"`はすべて拒否され、数値`10`のみが通過する。回帰テストで`run(0)`と`run(5)`が例外になることを固定した

### #58 10bps下限での再校正(2026-08-01)

- **必要性**: 下限は候補規則の変更であり、#52の判定順序に従えば既存校正値は無効。偽陽性率(0.0/0.5/1.0%)も検出力曲線(50,000本で80%点3.5〜4bps)も下限のない規則に対する測定だった
- **偽陽性率 — 4,000本・200複製・6特徴(元の校正と同条件)**: white noise **0.00%** [0.00, 1.88]、regime-switching volatility **0.50%** [0.09, 2.78]、bid-ask bounce **0.50%** [0.09, 2.78]。全点で評価不能0・失敗0・`complete`。**下限なし(0.0/0.5/1.0%)からほぼ変わらない**。4,000本では下限なしの80%点が15〜20bpsであり10bps下限より高いため、**この標本では統計的検出力の方が先に効いていて下限がほとんど拘束していない**
- **検出力 — 50,000本・60複製・white noise**: 8bps **0.00%** [0.00, 6.02]、12bps **100.00%** [93.98, 100.00]、15bps **100.00%** [93.98, 100.00]。全点で評価不能0・失敗0
- **下限が機能している直接の証拠**: 8bpsは下限なしなら80%点3.5〜4bpsを大きく超えており統計的には確実に検出できるが、**0/60で全て落ちた**。構成上の拒否が実測された
- **規則はほぼ階段状になった**: 10bps未満は一切候補にならず、12bpsで既に完全検出。曖昧な中間帯がない。**50,000本以上の標本では、候補が出た時点でそれは10bps以上の効果である**
- **これは規則の性質であって市場の性質ではない**: EURUSDの実効果量は4足の最大でもM240の0.797bpsで、10bps下限の12分の1以下。今回の再校正が示すのは「もし12bpsの効果があれば確実に見つけられる」ことだけである
- **横展開の準備完了**: 候補規則は凍結され、迂回不能で、3模型に対する偽陽性率と下限を跨ぐ検出力の両方が測定済み。USDJPY・EURGBP・GBPAUD・XAUUSDへ進める状態になった

### #59 6通貨×4足の横展開 — 候補ゼロ、ただし規則の穴が一つ露出した(2026-08-01)

- **供給されたデータ**: 予告(ドル円・ユーロポンド・ポンドオージー・ゴールド)に対し実際は **AUDNZD・EURGBP・GBPUSD・USDJPY・XAUUSD** の5本。GBPAUDは無く、AUDNZDとGBPUSDが入っていた。全6本とも2012.01.03〜2026.06.30、約5.4M行・274MB
- **時刻規約はファイルごとに検証した(#55の指示どおり)。結果、FXとゴールドは別系統だった**:
  - FX5本: 2012〜2015は**固定UTC+9(東京、夏時間に追随しない)**、切替は**2015-06-27/28の週末**で5本とも同一、以降 NY+7。早期の週末クローズが冬06:49/夏05:49と季節で動くことが固定offsetの証拠
  - XAUUSD: 2012〜2018は**固定UTC+2**、切替は**2018年9月と10月の間**、以降 NY+7。日次休止(NY 17:00-18:00)が3〜10月はhour 23・11〜2月はhour 00と季節移動することが証拠
  - **同一ベンダーでも切替時期も早期規約も違った**。無検証で通していれば7時間ずれていた
- **後期regimeの検証**: post-2016のFX金曜2765本のうち時間単位で逸脱するものは**0本**(唯一の逸脱は2021-04-02 Good Fridayの10分早仕舞い)。固定UTC+2なら夏の金曜が22:49に出るはずで、出ていない
- **採用範囲**: FX 2016.01.01〜(M60で65,276本)、XAUUSD 2019.01.01〜(44,017本)。**ゴールドだけ暦期間が3年短く、検出力の条件が揃っていない**
- **結果 — 6通貨×4足=24走査すべて候補ゼロ**。432セル(24×18バケット)中の最大効果量は **+4.57bps**(EURUSD M240 gap_up, n=53, empP=0.3257で有意ですらない)。**10bps下限の半分にも届かない**
- **#55の教訓が別通貨で再現した**: AUDNZD M60 `gap_direction/gap_down` は empP=**0.0010** と極端な有意性を出しながら効果量は**+2.71bps**。標本の大きさがp値を作り、効果の大きさとは別物であることの再確認
- **一度は候補が出た — そしてそれは集約が作った人工物だった**: 被覆率下限なし(`minimum_minute_coverage: 1`)の初回走査で XAUUSD M15/M60 の `gap_direction/gap_down` が候補になった(+22.6bps / **+38.5bps**、empP=0.0010)。ゴールドのスプレッド約1bpsを大きく超え、一見採用可能に見えた
  - **診断**: gap_down 426件のうち **369件(87%)がUTC 21:00と22:00**、すなわち日次休止の時間帯に集中。**351件(82%)は信号バーか直前バーの被覆が半分未満**。その群は+46.8bps、両方が半分以上埋まった75件は**−3.6bpsと符号が逆**
  - **機構**: 休止中の散発的な数分の約定だけでバケットが1本作られ、それが「窓」を生み、通常取引の再開が「窓埋め」に見えていた
  - **感度測定で調整でないことを示した**: 被覆率下限を10%〜100%のどこに置いても平均は+37.9bps→−3〜−7bpsに変わる。**値の選び方が結論を左右しない**ため、これは閾値調整ではなく訂正である
  - **修正後**: 同バケットは M60 で **−2.50bps・empP=0.9970**、3条件すべてで棄却。符号ごと反転して有意性を失った
- **露出した規則の穴 — 候補規則にバーの被覆率に関する要求が一つもない**: この人工物は Newey-West・Bonferroni・経験的ヌル・10bps下限を**すべて通過した**。経験的ヌル(循環移動ブロックブートストラップ)は同じバーを再標本化するので、**人工物をそのまま保存する**。#57で最小効果量の欠落が候補が出て初めて可視化されたのと同じ構造で、**今回も候補が出て初めて可視化された**
- **今回は集約層で対処した**: 「バーはその区間の半分以上を占めていること」を全通貨・全足へ一律適用(M15→8分、M60→30分、M120→60分、M240→120分)。FXでの除去率は0.03%、ゴールドは2.47%。**FXに日次休止が無かったため今まで顕在化しなかっただけ**
- **規則側は検知できない、という結論**: 当初「候補条件へ被覆率を足す」を検討したが、**`OhlcvBar` は自分が何から作られたかを持たない**ため原理的に不可能。情報は集約マニフェストの `minimum_minute_coverage` にしかない。よって正しい境界は「規則へ条件を足す」ではなく**判定を出す側が渡された出自を検証する**ことであり、統計そのものは変わらないので**再校正は不要**

### #60 凍結規則が入口で緩む3箇所の封鎖(実装, 2026-08-01)

- **共通の型**: 10bpsの `.min(0)` 指摘と同じく、凍結したはずの規則が呼び出し口で緩む。#59で3箇所が同時に露出したためまとめて封鎖した
- **(1) 集約の被覆率が既定 `1`** → **必須引数化**。`--start-from-broker-date` と同じ扱いで、既定値を持たない。「バーが何から作られてよいか」は継承ではなく明示する
- **(2) 走査が出自を検証していなかった** → `assertAdmissibleAggregate` を追加。**バーはその区間の半分以上を占めていること**を要求し、満たさない集約は具体的な再集約コマンドを添えて拒否する。M15→8分、M60→30分、M120→60分、M240→120分と足に比例
- **(2の続き)最初の実装はラベルだけを見ていた**: 当初は `manifest.minimum_minute_coverage` のみを確認しており、**バー配列を一切見ていなかった**。マニフェストは「集約に何を要求したか」の記述であって、隣にあるバーがそれを守っている証拠ではない。両者は同じファイルに同居しており、部分編集や取り違えで容易に食い違う。**中身を信じてラベルを検証するのは、この検証が拒否するために存在するはずの種類の主張そのもの**だった。バー単位で `bar_count` 一致、時刻の狭義単調増加、バケット境界への整列、`minutesPresent` が下限以上かつ足以下、OHLCの有限性と蝋燭としての整合、`first_bar_at`/`last_bar_at` の一致を検査するよう修正
- **(2の続き2)構造検査だけでは同一性を保証できない**: 上記の検査は**すべて通る別系列**が存在する。件数・格子・被覆率・蝋燭の整合をすべて満たしたまま価格だけ差し替えれば素通りする。`manifest.normalized_sha256` を実バーから再計算して照合するよう追加した。**構造検査は「走査可能な系列の条件を満たすか」を、ダイジェストは「そもそもマニフェストが記述しているバーなのか」を答える別の問い**であり、前者は後者の代わりにならない。両方を残している。実測で16,208本中1本の終値を 1e-9 動かした改変を検出、本番24本は全て通過
- **(2の続き3)`bucket_minutes` の日次除算チェックが漏れていた**: 整数・範囲のみで `1440 % bucket_minutes === 0` を見ていなかった。絶対UTCスロットで刻む以上、日を割り切らない足はバケットとして意味を成さない。集約側と同じ条件を、**強制されたと仮定せず走査側でも明示的に再検査**するよう追加
- **(3) MCP既定閾値が校正済み構成と違った** → 既定を `FEATURE_OUTCOME_CALIBRATED_STUDY` へ向け、単一の凍結定数に統一。wick 0.2→0.6、ATR 0.75/1.5→0.8/1.2、gap 0.25→0.5、最低件数 100→30。**最低件数の差は特に危険で、大きくすると経験的ヌルの族が縮んで検定が緩む**方向に働いていた
- **設計上の誤りを一度作って直した — 純関数で拒否してはいけない**: 最初は `computeFeatureOutcomeRelationships` 内で未校正構成を例外にしたが、これは既存13テストを壊した。原因は表面的なテストの問題ではなく設計の誤りで、**反証監査・検出力監査の仕事は「与えられた任意の構成の誤り率を測る」こと**である。純関数がそこを塞ぐと**新しい構成を校正する手段そのものが失われる**
- **正しい境界**: 純関数は `inferenceContract.matchesCalibratedStudy` と `calibratedStudyDepartures` で**報告**するに留め、**実市場に対して判定を出す入口**(MCPツール `compute_feature_outcome_relationships` と `scan:fx-csv`)で**強制**する。監査は未校正構成を意図的に走らせられるまま
- **`configurationTrials` は敢えて拘束していない**: 試行数を多く申告するとBonferroni閾値が縮むだけで保守側に働く。少なくすることは下限1のため不可能
- **単一真実源**: 校正済み構成を `FEATURE_OUTCOME_CALIBRATED_STUDY` として定義し、MCPツール既定・CSV走査契約・境界検証がすべてこれを参照する。構成の書き換えはテストで検知される
- **(3の続き)最初は不一致の5個だけを定数化していた**: 一致していた `14, 50, 20, 3, 0.5, 0.33, 0.67, 0.95` は直書きのまま残しており、**導出されているように見えて実際は手で一致させているだけ**という中途半端な状態だった。定数が動けば既定値が黙って乖離し、今回のバグが再発する。feature scan系3ツール全ての既定値を定数から導出するよう修正
- **その修正で一度広げすぎた**: 一括置換が `run_market_event_study`・`compute_market_regimes`・`run_external_label_study`・`compute_lead_lag_relationships` など**無関係な9ツール**にも及び、それらを feature scan の校正定数へ結合させてしまった。`confidence_level ?? 0.95` や `atr_lookback ?? 14` は他系統でも使われる値であり、同じ数値であることと同じ意味であることは別。該当行を戻し、`compute_feature_outcome_relationships` / `run_feature_outcome_falsification_audit` / `run_feature_outcome_power_audit` の3ツールに限定した
- **走査の入口を作った**: `scan:fx-csv`(`fxCsvFeatureScanCli.ts`)。**校正済み閾値を定数として凍結しCLI引数にしていない** — 当て直せる走査は当たるまで当て直せるため。テストが構成の書き換えを検知する。EURUSD M15で#55の5件を n と効果量まで完全再現し、そのうえで候補0件・全件 `minimum_effect_size_not_met` で落ちることを確認した

### #46 実効多重度 K_eff の併記(実装, 2026-08-01)

- **実装**: `effectiveMultiplicity.ts`。経験的ヌルの反復から、族の依存構造と最小p値分布の両方を**同じ一組の反復**から導く。リード・ラグの経験的ヌルへ配線(隣接ラグ相関がこの課題の動機そのもの)。`configuration_trials` と Bonferroni は一切変更していない
- **設計判断の変更 — 主推定量を固有値系から測定型へ**: 記録済み設計は Li–Ji 等の固有値推定法から一つ選ぶ想定だったが、リード・ラグの族統計量は `|atanh(r)|·√(n−3)` で**折り返した**分布である。固有値系は符号付き統計量の相関行列を前提とするため、絶対値では依存を過小評価する。実測で確認: AR1 φ=0.9 の族で符号付き→絶対値にすると Li–Ji が 8.00→11.00、Galwey が 9.02→13.15 と動く。測定型は 9.58 で**両者で完全に同一**
- **事前登録した主推定量**: `empirical_null_minimum_p_value`。各検定を**自分自身のヌル列**に対する順位でp値化し、族の最小p値の α 分位から `K = ln(1−α)/ln(1−t_α)` を解く。分布形状に一切依存せず、完全依存なら1、独立なら名目数を返す
- **設計ミスを一つ作って直した — 最初の実装は標準正規を仮定していた**: 当初は族の最大統計量を標準正規の裾で逆算していた。合成データでは正しく動いたが、**実際のリード・ラグに通した瞬間に破綻**した。系列相関のある収益率では Fisher-z が標準正規から大きく外れるため、K_eff が 25検定の族で **2,375 / 23,779 / 1.75e11** と、名目数を原理的に超える値を返した。**測っていたのは族の多重度ではなく周辺分布の誤設定**であり、しかもそれが起きるのは系列相関のある場合、つまりこの課題の動機そのものの場面だった。順位ベースへ変更して解消。「名目数を超えない」ことを回帰テストで固定した
- **推定法どうしの一致(実測)**: リード・ラグ族で測定型 8.5 / 5.1 / 12.8 / 5.1 に対し Li–Ji 10.0 / 5.0 / 11.0 / 6.0、Galwey 10.0 / 5.6 / 13.4 / 5.3 とよく一致する。**Cheverud–Nyholt だけが外れ値**(帯状構造で 22.3 / 16.1)で、既知の不安定さがそのまま出た。推定法の選択が自由度になるという懸念に対し、**選ぶのではなく突き合わせる**形で答えている
- **点推定を裸で出さない**: 1,000反復(経験的ヌルの実運用値)では独立21検定の推定値が 17.4〜30.3 に散る。反復数由来の標本誤差だけを覆う95%区間を併記する。400,000反復まで上げると偏りは −0.01 に収束するので、これは偏りではなく分散
- **採用判定には一切使っていない**: `usage: "reported_only_never_used_in_any_eligibility_decision"` を結果に持たせ、テストで固定。**推定法の識別子のみ**を経験的ヌル契約へ入れて `calibrationId` に載せた(値そのものはデータ依存の出力なので契約に入れない)
- **定義域を外れる問題を後から塞いだ**: 経験的分位はp値の格子上にあるため、`[1, 族の大きさ]` を外れる。完全依存の4検定・100反復で **0.836**(R=20,000では0.999)、独立21検定・1,000反復では区間上限が **25.6** に達した。K_effは「独立検定何個分か」なので範囲外は推定ではなく数値ノイズであり、点推定・区間の両方を範囲内へ収めた。**ただし黙って丸めない** — 真の1と丸められた1が区別できなくなるため、`rawEffectiveTests` に生値を残し、丸めが効いた場合は `limitations` へ明示する。上限は `nominalTests` ではなく**測定した列数**とした。`nominalTests` は `configuration_trials` を含み得るが、ヌル反復はそれを知らないため、測定対象を束縛できるのは測定対象自身だけである
- **feature scan へも配線済み**: 18バケットは同一のバー列から切り出されており、リード・ラグの隣接ラグと同じ構図。既存のヌル反復からバケット別統計を保存して推定する(新しい乱数は引かない)
- **配線前後で判定が一切動かないことを実測で示した**: 配線**前**に固定シードの走査を実行して全バケットの `familyWisePValue` と候補数を記録し、配線後に再実行して差分を取った。変化したのは意図した2点のみ — `methodologyVersion`(v2→v3)と `calibrationId`(推定法識別子を契約へ入れたため)。**blockLength 10、familyEligibleBuckets 13、14バケットのp値すべて、候補数0が完全一致**。この記録済みの値をテストへ literal として固定した
- **バージョン方針**: 統計的な再校正は不要(判定が変わらないため #58 の偽陽性率・検出力はそのまま有効)だが、**出力契約が変わったため** `feature_outcome_empirical_null_circular_moving_block_v2` → `v3`
- **不変であることをテストで固定**: `familyTests` が 54(18バケット×3地平線×1試行)、`bonferroniAdjustedAlpha` が α/54 のまま、`inferenceContract` に `effectiveMultiplicity` も `effectiveTests` も**存在しない**ことを表明している
- **実データ測定で主推定量の解像度不足が判明した**: 6通貨×2足=12走査すべてで K_eff が **12.8 ちょうど**。偶然ではなく**量子化**である。1,000反復では最小p値が `k/1000` の格子にしか乗らないため、K の取り得る値は 51.3 / 25.6 / 17.1 / **12.8** / 10.2 / 8.5 ... と離散的で、**18検定の族が位置する 10〜18 の範囲には3つしか存在しない**
- **比較用推定量の方が解像していた**: 同じ12走査で Li–Ji は 14.0〜16.0、Galwey は 13.3〜16.2 と通貨ごとに変動し、両者はよく一致する(XAUUSD 14.0/13.3、EURUSD 16.0/16.1)。**通貨間に実際の差はあるのに、事前登録した主推定量がそれを分解できていない**
- **対処 — 反復数は上げず、粗さを明示した**: `EMPIRICAL_NULL_ITERATIONS` は校正契約の一部であり、上げれば family-wise p 値が変わって #58 の再校正が必要になる。**報告専用の診断量のために判定側の契約を動かすのは本末転倒**なので、`attainableNeighbours`(格子上の隣接値)を結果へ持たせ、`limitations` に量子化を明記した。実測例では K_eff=13.0 に対し隣接値が 10.3 と 17.4
- **読み方**: 現状 feature scan の K_eff は「12.8」という点ではなく「**10〜17のどこか、おそらく13〜16**」と読むべきで、Bonferroni が構成上 54 で割っていることに対し、バケット次元での過大評価はおよそ 1.1〜1.3 倍にとどまる。**基準を緩める根拠にはならない**
- **外部実装の評価 — 採用しない(2026-09-22、HKUDS/AI-Trader `research/`)**: FDR・ブートストラップCI・DiD・HTEを標準装備すると謳う研究パイプラインを読んだが、統計的中核が動作していない。`bootstrap_ci` は復元抽出ではなく添字の回転で、`gcd(7,n)=1` では全反復が元の平均に厳密一致するため **CI 幅が 0**(n=5/10/20/50/100 で実測確認)。`CONTROL_COLUMNS` の先頭が `max_drawdown` で同じ列が指標にもなるため回帰が自分自身を説明変数にして β=1、調整後は全行が総平均。DiD は `p_value=1.0` 固定のまま BH 族へ投入される。BH の step-up 実装自体は正しいが、同一データに4手法を回して1族にまとめるため名目 m が冗長で膨らむ — **#46 が測ろうとしている問題の実例であって解決策ではない**。副産物として一点確認できたのは、候補ゼロが続く現状で BH へ替えても判定は動かないこと: 全帰無下で BH は FWER を α で制御し、判定を決める最小p値の閾値は rank k=1 で `α/m` と Bonferroni に一致する(BY はさらに `H(m)`≈4.5倍厳しい)。FDR は真の発見が多数ある場面の道具であり、**FWER を選んでいる現状の設計が正しい**。

### #46 実効多重度 K_eff の併記(元の設計メモ)

- **課題**: `configuration_trials` は名目カウントで、Bonferroni参考αをそこから直接作っている。候補同士が相関している場合、名目Kは多重度を過大評価する。銅/金のラグスキャンは隣接ラグ同士が強く相関する典型で、21ラグを独立21試行として扱うのは保守的すぎる。逆に閾値を少しずつ変えた探索も同様
- **設計**: `configuration_trials`(名目K)は現状のまま残し、候補間相関を考慮した `effectiveTrials`(K_eff)を**参考値として併記**する。**自動採用の判定には一切使わない**。推定法の選択そのものが研究者自由度になるため、採用ロジックへ入れると新しい自由度を持ち込むことになる。どの推定法を使ったかを定義ハッシュへ含め、後から比較できるようにする
- **注意**: K_effが名目Kより小さく出ると基準が緩む方向に働く。緩める根拠として使えるのは、推定法を事前に固定した場合だけ
- **規模**: 小〜中。#45 の合成ヌル環境があれば、K_eff推定法自体の妥当性もそこで検証できるため、#45 の後に着手する

### #73 マクロイベント反応の母集団定義 — 事前登録(測定前に記録, 2026-08-05)

**本項は測定を実行する前に記録・コミットした。** #72 の「育成」で定めた順序(母集団定義 → 同一レジーム対照 → 経験的ヌル → 前向き/OOS)の**第1段階**であり、候補規約へは一切進めない。

**観測格子とアンカー**
- **M15**。この格子は内生的な価格特徴量ではなく、**公表時刻を漏れなく載せるための観測格子**として選ぶ
- **アンカー = 発表時刻ちょうどに始まるバー**。全343イベントで検証済み: 発表は例外なく15分境界に落ちる。CPI/NFP の252件は**一度も**60分境界に落ちない(12:30/13:30 UTC)ため、M60 では3種別すべてに正確なアンカーを置けない。M15 が唯一の格子である

**母集団は3つ、混ぜない**
- `us_cpi`(126件, 2016-01-20〜2026-07-14)、`us_nfp`(126件, 2016-01-08〜2026-07-02)、`fomc_statement`(91件, 2016-01-27〜2026-07-29)
- **プールしない**。CPI・NFP・FOMC それぞれに同じM15・同じ5点horizon・同じ手続きを適用する

**銘柄と、それぞれの役割**
- **USD直結3ペア**: EURUSD / USDJPY / GBPUSD
- **非USDクロス2ペア**: EURGBP / AUDNZD
- **XAUUSD**: 対照ではなく、米金利・実質金利に敏感な**独立した反応系列**
- **役割の訂正を明記する**: EURGBP と AUDNZD は「反応するはずがないゼロ対照」ではない。米国指標はリスクセンチメント、金利期待、各中央銀行の相対見通しを通じてクロスにも波及し得る。**USD直結3ペアより反応が弱いはずの比較対照**である。したがって事前固定する比較は `USD直結3ペア` 対 `非USDクロス2ペア` の**反応差**であって、有無ではない
- 期間: FX は 2016-01-03 から、XAUUSD は 2019-01-02 から(データ側の制約)
- `OANDA_EURUSD_M15` は7番目の構成銘柄ではなく、**別ブローカーによる EURUSD の再現確認用**に留める

**horizon**
- 全体は **`1 / 2 / 4 / 8 / 16` 本を固定して反応曲線として保存**する
- **主判定は4本後(60分)**。即時の板・約定処理だけに寄らず、FOMC なら会見開始も含む「政策発表パッケージ」への反応として読む
- `t+1, t+2` は初動の伝播確認。**候補選択には使わない**
- `t+8, t+16` は持続・反転・セッション移行の診断用。**候補化には使わない**
- 5点は上で凍結した。結果を見て主horizonを差し替えれば、それは事後選択である

**反応の測り方**
- コンセンサス(事前予想)を収集していないため**サプライズの符号が不明**であり、符号付き収益率には予測可能な向きが存在しない。したがって主指標は**大きさ**とする: `|log(close_{t+h} / close_t)|`(bps)
- 符号付き収益率も反応曲線に保存するが、**判定には使わない**
- **銘柄間の比較可能化**: 各銘柄・各horizonについて `反応比 = |収益率| / 同一時刻スロット非イベントバーの |収益率| 中央値` とする。ベースラインは当該イベントより**厳密に過去**の同一スロット観測 **52本**のみから作る(因果的)。52本に満たないイベントは除外する
- **非イベントバーの定義**: 3種別いずれのイベントからも前後16本以内にないバー
- **時刻の交絡は実在し、大きい**。EURUSD の CPI 発表バーの平均 |t+4 収益率| は 13.1bps だが、**同一時刻スロットの非イベント日**でも 10.3bps ある。全バー平均を分母に置けば比はもっと大きく出るが、その差の大半は「12:30 UTC は元々動く」でしかない。ベースラインを同一スロットに固定しない設計は誤りである

**欠損と重複の規則(実測に基づき事前固定)**
- **反応窓が他の発表に重なることは一度もない**。全343件で「あるイベントの t+16 終端」と「次のイベント開始」の最小ギャップは **90分**。CPI と FOMC の同日は7件あるが(2016-03-16 など)、CPI 12:30 の t+16 は 16:30 に終わり FOMC 18:00 に届かない。**除外は不要**とし、`same_day_other_event` フラグのみ記録して次段階の感度確認に使う
- **アンカー欠損**: FX5ペアすべてで `fomc_statement 2020-03-15T18:00Z` のアンカーが存在しない。**日曜の緊急利下げ**であり市場が開いていない。XAUUSD はさらに8件欠く(2020-04-10・2021-04-02・2023-04-07 の聖金曜日など、金の休場)
- **規則**: FX5ペアのいずれか1つでもアンカーを欠くイベントは、**5ペアすべてから除外**する(比較対照が同一イベント内の差である以上、パネルは均衡していなければならない)。XAUUSD は独立系列なので、**自身の欠損は自身だけを落とす**
- **有効アンカー数(データ終端まで)**: CPI 125 / NFP 125 / FOMC 89(FX5ペア)、CPI 86 / NFP 86 / FOMC 64(XAUUSD)。データ範囲内での欠損は上記の緊急FOMC1件のみであり、残りの差はすべてデータ終端(2026-06-30)による

**次段階へ進む入口条件(すべて満たすこと、3種別それぞれで)**
1. **反応が観測可能な大きさである**: USD直結3ペアの h=4 反応比の中央値が 1.0 を明確に超える
2. **対照が機能する**: USD直結3ペアの反応比が非USDクロス2ペアを上回る
3. **標本が足りる**: 有効イベント数が80件以上
- 満たさない種別は、その時点で打ち切る。3種別を平均して救済しない

**大きさは、それ自体では取引可能な優位性ではない**
- これは本項で最も誤りやすい点なので明記する。反応比が大きいことは**変動が大きい**ことしか意味せず、**向きを伴わない**。「13bps の反応は 1〜2bps のコストを超える」から利益が出る、という推論は**成立しない**
- 大きさが直接支える用途はボラティリティの見積りと**執行の回避**であり、方向性仮説の**代替ではなく前提**である。方向を測るにはコンセンサス系列(サプライズ)の収集が別途要る。#59 の律速(効果量がコストを超えない)は、この区別を飛ばした瞬間に別の形で戻ってくる

**凍結前に見てしまった数値の開示**
- 本項を書く前に、格子検証と交絡の大きさを確かめる過程で **EURUSD の h=4 反応**を見た: CPI 13.1bps 対 同一スロット非イベント 10.3bps(1.27倍)、NFP 15.5bps 対 10.3bps(1.51倍)。いずれも**全標本ベースライン**であり、上で凍結した因果的52本ベースラインとは別物である
- それでも露出は露出である。**USD直結側の1銘柄について、主horizonの反応がベースラインを上回ることを凍結前に見た**。非USDクロス2ペアと XAUUSD は見ていない。入口条件1は、この開示を前提に読むこと

**測定前に締めた点**: 入口条件1の「1.0 を明確に超える」には数値が入っていなかった。測定前に**区間下限で判定する**方式へ確定した(本プロジェクトの `exceedsNominalAlpha` と同じ)。緩める方向ではない。再標本の単位は**イベント**とする(同一イベント内の銘柄は相関するため、まずイベントごとに群値へ畳む)。

- **結果 — 入口条件の測定(2026-08-05)**

**プラセボが装置の欠陥を捕まえた**。非イベントバー(同一時刻スロット、全イベントから前後16本超)へ同じ手続きを掛けると、比は 1.0 に中心を持たなかった。切り分けると **per-symbol のプラセボは 0.98〜1.09 でベースライン自体は健全**であり、歪みは**群内集約**にあった。右に歪んだ比を USD直結3銘柄では中央値、非USDクロス2銘柄では実質平均で畳むため、**群サイズだけで系統差が出る**。差統計量の真のヌルは 0 ではなく **−0.120** である。

- **対処 — 推定量は変えず、誤っていた帰無点を置き換えた**。結果を見てから estimator を選び直せば、それは研究者自由度である。統計量は凍結どおり据え置き、参照分布のみ**イベントのスロット構成を一致させたプラセボ5000標本**へ差し替えた。#72 の「難所は経験的ヌルである」がそのまま当たった箇所であり、**プラセボがこの設計の経験的ヌルである**
- **ヌルの妥当性**: 水準統計量のヌル中央値は **0.999**(構成上の期待値 1.0)。装置が正しく較正されていることの確認になっている

| 種別 | 有効n | t+4 水準 (ヌル95%) | p | t+4 差 (ヌル95%) | p | 判定 |
|---|---|---|---|---|---|---|
| `us_cpi` | 122 | 1.287 (1.140) | 0.0018 | **0.004** (0.031) | **0.0804** | **打ち切り** |
| `us_nfp` | 122 | 1.669 (1.136) | 0.0002 | 0.147 (0.026) | 0.0018 | 次段階へ |
| `fomc_statement` | 87 | 4.843 (1.157) | 0.0002 | 3.001 (0.075) | 0.0002 | 次段階へ |

- **多重性**: 3種別 × 2条件 = 6検定。Bonferroni 参考 α = 0.0083 に対し、NFP の差 0.0018 と FOMC の両条件(5001分の1の下限)は通過する。CPI の差 0.0804 は補正前でも通らない
- **修正が NFP を有利にしたことを開示する**: 人工物は差を**下方**に偏らせていたため、ヌルを正すと NFP は「区間下限がかろうじて0を超える」から「明確に通過」へ動いた。CPI の判定は修正前後で変わらない。**装置の較正はプラセボだけで決めており結果は見ていない**が、動いた方向は記録しておく

**反応曲線 — 事前登録が実際に効いた箇所**

| 種別 | t+1 | t+2 | **t+4** | t+8 | t+16 |
|---|---|---|---|---|---|
| `us_cpi` 差 | **0.370** | 0.082 | **0.004** | -0.132 | -0.016 |
| `us_nfp` 差 | 0.313 | 0.341 | 0.147 | 0.168 | 0.009 |
| `fomc_statement` 差 | 0.643 | 2.092 | **3.001** | 2.761 | 1.511 |

- **CPI は t+1 でなら通っていた**。horizon が自由なら「CPI も通過」と書けた。#73 は主判定を t+4 に凍結しており、**この救済は禁じられている**。打ち切りが正しい。誘惑があったことをここに明記しておく
- **FOMC の曲線は事前登録の理由づけを裏づけた**。「即時の板・約定処理だけに寄らず、会見開始も含む政策発表パッケージへの反応として読む」ために t+4 を選んだが、実際の跳ねは **t+1 の 0.643 から t+2 の 2.092**、すなわち声明の30分後 = **記者会見の開始時刻**に起きている。理由が先にあり、曲線が後から一致した
  - ただし**2019年より前は会見が年8回中4回しかない**。これは検証可能な精緻化だが**事後の分割**であり、#71 の規定どおり**診断を継続の根拠にしない**。次段階の設計へ回す

- **大きさは依然として方向ではない**。FOMC の 4.8倍は「発表後60分の値動きが平常の約5倍」であって、**どちらへ動くかは何も言っていない**。次段階へ進むのは反応の測定であって、取引可能性ではない
- **次段階(同一レジーム対照)へ進むのは `us_nfp` と `fomc_statement` の2種別**。`us_cpi` は #73 の規定どおりここで打ち切る。3種別を平均しての救済はしない

- **手続きの実装と、そこで見つかった3つの欠陥(2026-08-06)**

上の測定はスクラッチパッドのスクリプトで実行しており、リポジトリから再現できなかった。凍結定義を `src/macroEventResponse.ts` として実装し、契約ハッシュ `sha256:c0502de8...` をテストへ固定した。**実装の過程で、上の数値を生んだ手続きに3つの欠陥が見つかった**。

1. **ガードが全3種別を確実に覆っていなかった**。ヌルの非イベント基準は「3種別いずれの発表からも前後16本超」と凍結してあるが、スクリプトは呼出側が渡した一覧を使うだけで、渡し忘れを検出できなかった。実装では**3つの公式artifactを受け取り、ガードを内部導出**する。ガードにしか使わない種別もカバレッジ証明を要求する
2. **欠損M15バーを跨いで horizon return を計算していた**。`position + horizon` は行数であって時間ではない。FX集約は週末と祝日を飛ばすため、`t+4` が60分ではなく週末を跨ぐ窓になり得た。実装では**両端がちょうど horizon 個分のバケット離れていること**を必須にする
3. **符号付き収益率を保存していなかった**。凍結文書は「符号付き収益率も反応曲線に保存するが、判定には使わない」と定めている。実装で保存するようにした

- **欠陥2は実測値を動かした**

| 種別 | 有効n | t+4 差 | p | 判定 |
|---|---|---|---|---|
| `us_cpi` | 122 → 122 | 0.004 → 0.004 | 0.0804 → 0.0756 | 打ち切り(不変) |
| `us_nfp` | 122 → 122 | 0.147 → 0.147 | 0.0018 → 0.0022 | 次段階へ(不変) |
| `fomc_statement` | 87 → **85** | 3.001 → **3.249** | 0.0002 (不変) | 次段階へ(不変) |

- FOMC は**2件が窓の不連続で除外**された。ベースライン側も FX 各通貨で約9,200〜9,400窓(全体の約3.6%)、XAUUSD で30,314窓(約17%、金は休場が多い)が除外対象だった。**いずれも週末やセッション境界を跨いで「t+4」と称していた窓**である
- **3種別とも判定は変わらない**。CPI は差がヌルを超えず打ち切り、NFP と FOMC は通過する

### #80 リスクオン/オフ・コモディティ因子 — 深追いの価値を先に測って打ち切り(2026-08-07)

**提案**: リスクオン/オフ因子(VIX・S&P500 対 クロス円)とコモディティ因子(WTI 対 CAD、金 対 AUD)の相関を掘る。

**着手前に、既存の障壁を2つ確認した**
- **リード・ラグの候補規約は封鎖されている**。[leadLagRelationships.ts:812](../src/leadLagRelationships.ts) で `candidateEligible` は `false` にハードコードされ、封鎖理由は `candidate_rule_not_calibrated_for_shared_clustered_volatility`。#64 が25,000複製で解除条件を測り、**4.924% [4.663, 5.199]** で上限が5%を超えて未達だった
- **封鎖理由がこの提案の急所である**。#64 を壊したのは2系列が共有するボラティリティ・クラスタリングであり、**VIX はボラティリティそのもの**なので緩和されない
- **同時相関は取引できない**。`compute_correlation_regimes` は移動窓の同時相関を出すが、因子の値を知った時点で為替は既に動いている。現象の実在と取引可能性は別である

**データが無いので、代理で決定的な問いを測った**
- AUDJPY / NZDJPY / USDCAD / AUDUSD / VIX / S&P500 / WTI はいずれも手元に無い
- 手元の **XAUUSD をリスク資産の代理**として使った。問うたのは「相関が実在するか」(実在する)ではなく、**同時相関だけなのか、先行成分があるのか**である
- ヌルは #64 が較正した**ブロック符号反転**(ブロック80本、2000複製)。ボラティリティ・クラスタリングを保存し、ラグ構造だけを壊す構成

**結果 — 相関は実在し、そして完全に同時である**

| 因子 → 対象 | 同時相関(lag 0) | 最強の先行(lag 1-8) | ヌル95%帯 | 判定 |
|---|---|---|---|---|
| XAUUSD → **USDJPY** | **-0.3106** | -0.0076 | ±0.0090 | 帯の内側 |
| XAUUSD → **EURUSD** | **+0.3385** | +0.0060 | ±0.0097 | 帯の内側 |
| XAUUSD → EURJPY | -0.0245 | -0.0067 | ±0.0087 | 帯の内側 |
| XAUUSD → GBPJPY | -0.0030 | -0.0068 | ±0.0089 | 帯の内側 |
| XAUUSD → AUDNZD | -0.0000 | -0.0026 | ±0.0087 | 帯の内側 |

- **現象は提案どおり実在する**。金高で USDJPY 安(円高)が -0.31、金高で EURUSD 高(ドル安)が +0.34。符号も大きさもリスクオン/オフの資金移動として整合する
- **先行成分は無い**。5ペア × 8ラグ = **40セルすべてがヌル帯の内側**。先行相関は 0.003〜0.008、帯は ±0.009
- **先行/同時の比は 2.4%(USDJPY) と 1.8%(EURUSD)**。関係はほぼ100%同時であり、金は次の15分〜2時間について何も語らない
- GBPJPY の 224%、AUDNZD の 10641% という比は**同時相関がほぼゼロの値で割った産物で意味を持たない**。AUDNZD が -0.0000 なのは豪ドルとNZドルが共に資源国通貨で金の影響が相殺されるためで、コモディティ因子の検証に AUDNZD は使えないことを示している

**VIX に差し替えても同じと考える理由**
- 金は USDJPY と -0.31 の強い同時結合を示しており、**リスクチャネルの代理として機能している**。その代理で先行成分がゼロなら、VIX に替えて現れる理由は乏しい
- 加えて VIX を使うことは、#64 が壊れた原因(共有ボラティリティ)にボラティリティ指数そのものを持ち込むことになる

**この測定が答えていないこと(留保)**
- 測ったのは**平均的な線形相関**である。「VIX急騰時だけ強い反応が出る」という**裾での効果は否定していない**。平均ゼロと裾での効果は両立する
- それを測るのは #73 のイベント枠組みだが、**引き金が内生的**(価格・変動から定義される)になる。#72 は外生時刻こそが育成3系統を良い賭けにしていると書いており、内生的引き金は price action で3構成・約30万イベントを費やして失敗した型である

**打ち切り**
- **相関/リード・ラグ経路は打ち切る**。同時相関は実在するが取引不能、先行成分は40セル全てヌル帯の内側、そして封鎖されたリード・ラグ機構の急所を突く構成である
- イベント枠組みは形式上は残るが、AUDJPY/NZDJPY と VIX・S&P500・WTI のデータ調達が前提であり、**内生的引き金という直近の失敗と同型の弱点を持つ**。着手するなら事前登録から

### #79 4本構造の時間足一般化 — 探索と宣言した掃引(測定前に記録, 2026-08-07)

**本項は測定を実行する前に記録・コミットした。** 見たのは**事象数のみ**で、収益率は1つも見ていない。

**#78 の恒久閉鎖を、利用者の明示的判断で一度だけ再開する**
- #78 は「構造の別、水準の別、**時間足の別を問わず**戻らない」と規定した。本項はその規定に**正面から反する**
- 再開は私の判断ではなく**利用者の明示的な許可による**。理由として述べられたのは「研究には厳格さも必要だが、水物的な要素も必要」である
- **この指摘自体は正しい**。探索は正当な営みであり、防ぐべきは探索そのものではなく、**探索を後から確認的検定として装うこと**である。したがって本項は**探索と宣言し、全セルを報告する**ことで両立させる

**探索であることの帰結を先に書く**
- 本項で仮に1セルが通っても、それは**仮説の生成**であって採用ではない。採用には別母集団での確認が要る
- **全24セルを必ず報告する**。通ったセルだけを示すことはしない

**掃引の範囲(測定前に全列挙、後から足さない)**
- 構造・方向・建玉・ヌル・コスト下限は **#78 のまま**。変えるのは時間足のみ
- 銘柄6(EURUSD/USDJPY/GBPUSD/EURGBP/AUDNZD/XAUUSD)、時間足4(M15/M60/M120/M240)、**計24セル**
- EURJPY/GBPJPY は M15 しか集約が無いため本項の対象外とする(後から足さない)

**判定対象は4セルに絞る**
- **主判定は時間足ごとの6銘柄プール、計4セル**。Bonferroni 参考 α = 0.05/4 = **0.0125**
- 24の銘柄別セルは**報告するが判定しない**。当初は24セルをα=0.0021で判定する案だったが、**銘柄別セルは100〜1,860件で大半が検出力不足**であり、統計的に何も言えないセルから通ったものを拾う面を作ることになる。αは緩むが摘み取れる面を消すほうが実質的に厳しい。**収益率を見る前の変更である**

**検出力を正直に書く(事象数は測定済み)**

| 時間足 | プール事象数 | 検出力 |
|---|---|---|
| M15 | 9,840 | 十分 |
| M60 | 2,453 | 要求2,000をわずかに超える |
| M120 | **1,343** | **不足** |
| M240 | **728** | **不足** |

- **M120 と M240 の失敗は「効果の不在」ではなく「判定不能」である**。この区別を結果の書き方で崩さない
- horizon は #78 のまま `1/2/4/8/16` **本**で固定する。したがって保有時間は時間足に比例し、M240 の t+16 は64時間になる。**規則を保つと時間が動く**という性質を明記しておく

**採用条件(#78 と同一)**
1. 平均がプラセボヌルの95%点を超える
2. 95%信頼区間の下限が 1.0bps を上回る
3. 有効イベント2,000件以上

**予測**
- **4セルとも通らないと予測する**。3構成・8銘柄・約29万イベントで効果が無かった直後であり、時間足を変えて現れる効果があるとは考えにくい

**凍結前に見たもの**
- **事象数のみ**(上表、および銘柄別100〜1,860件)。**収益率は1つも見ていない**

**失敗時**
- #78 の恒久閉鎖へ戻る。**本項が消費するのは「利用者の明示的判断による1回の再開」であり、次は無い**

- **結果 — 4セルとも通らず。ただし失敗の意味は一様ではない(2026-08-07)**

| 時間足 | n | t+4 | 95%区間 | ヌル95%点 | p | 判定の性質 |
|---|---|---|---|---|---|---|
| M15 | 9,269 | -0.119 | [-0.364, 0.126] | 0.224 | 0.8886 | **効果の不在** |
| M60 | **1,958** | -0.428 | [-1.376, 0.520] | 0.786 | 0.8354 | **判定不能** |
| M120 | 962 | 0.224 | [-2.002, 2.449] | 1.478 | 0.3067 | 判定不能 |
| M240 | 323 | -0.679 | [-5.455, 4.097] | 4.353 | 0.5619 | 判定不能 |

- **結論を出せたのは M15 だけである**。#79 は「M120 と M240 が判定不能」と書いたが、**M60 も判定不能だった**。事前登録時の見積もり2,453件に対し、窓が欠損バーを跨ぐ除外を掛けると1,958件となり、最低要件2,000をわずかに下回った
- **見積もりと実測が食い違った理由を記録する**: 検出力を測った段階では前向き窓の連続性検査を掛けていなかった。**事前登録の検出力表は、判定に使う手続きと同一の手続きで作るべきだった**。今回は結論を変えないが、境界付近では変え得る欠陥である
- 信頼区間は時間足とともに急速に広がる(M240 で ±4.8bps)。**規則を本数で固定すると、時間足を上げるほど事象が減り区間が広がる**という #79 で予告した性質がそのまま出た

**24の銘柄別セルは全て報告した(判定はしない)**
- 最大の正値は USDJPY の M120 で **+4.17 [-0.03, 8.38]、n=180**。区間の下限がかろうじてゼロを含む。**摘み取れば「発見」に見えるセル**であり、#79 が判定対象から外した理由がそのまま現れている
- 24セル中、区間がゼロを跨がないのは AUDNZD M15 の -0.53 [-0.87, -0.19] のみで、しかも負である

**予測は当たった。ただし当たったことに価値は無い**
- #79 に「4セルとも通らないと予測する」と書いたとおりになった。**外れるほうが情報量は大きかった**

**#78 の恒久閉鎖へ戻る**
- 利用者の明示的判断による1回の再開は消費された。**price action へは戻らない**
- 通算: 3構成(単一足・水準フィルタ・4本構造)、8銘柄、4時間足、延べ約30万イベント。**M15 では一貫して効果が無く、それ以外の時間足では判定できるだけの事象数が無い**
- **後者は「効果が無い」ではなく「この手法では測れない」である**。上位足で同じ規則を測りたければ、本数ではなく時間で horizon を定義し直し、標本を桁で増やす設計が要る。それは本項の延長ではなく別の研究になる

### #78 4本のトラップ構造(はらみ → 偽ブレイク → 逆包み足) — 事前登録(測定前に記録, 2026-08-07)

**本項は測定を実行する前に記録・コミットした。** 収益率は1つも見ていない。見たのは**発生頻度のみ**であり、それは検出力の設計事実である。

**#77 の打ち切り宣言との関係を先に定義する**
- #77 は「price action の系統をここで打ち切る。別のフィルタ変種、別の水準、別の horizon、別の時間足へは進まない」と規定した。**その規定はいま有効である**
- #77 が測ったのは**単一足の形を場所で絞る**という構成であり、打ち切りはその範囲に及ぶ。本項は**4本の連続構造**であり、条件付け変数を足すのではなく**事象そのものが別物**である
- **この区別を認めるのは1回だけとする**。本項が失敗した場合、price action は変種の別を問わず恒久に閉じる。「構造が違うから別」という論法を二度使えば、それは打ち切り規定を無効化する装置になる

**同時に、私の事前の見立ても記録する: 通らないと予想する**
- 同じ市場・同じ時間足で、8銘柄・約27万イベントにわたり効果が無かった直後である。**通れば説明を要する側**であり、失敗は驚きではない
- この予想を書き残すのは、結果を見てから「やはり思ったとおり」と言えないようにするためである

**機序の主張**
- 単なる形ではなく、**建玉が捕まった瞬間**を捉えるという主張である。はらみ足で溜めた後、その高値(安値)を一瞬抜いてブレイク参加者を誘い、即座に逆方向の包み足で引ける。損切り誘発と強制反対売買という具体的な機構がある
- **#77 で失敗した sweep の4本版ではない**。sweep は「20本高安を抜いて戻る」だけで、溜めも即時反転確認も持たない。本項は sweep の 165,647 件に対し 13,241 件、**8%まで絞られた別の事象**である

**構造の定義(すべて凍結、4本は連続し間に他の足を挟まない)**
1. **母足(Bar 1)**: 参照足。条件なし
2. **はらみ足(Bar 2)**: `high <= Bar1.high` かつ `low >= Bar1.low`(等号を含む)
3. **偽ブレイク(Bar 3)**: 上抜けは `high > Bar2.high` かつ `close < Bar2.high`、下抜けは `low < Bar2.low` かつ `close > Bar2.low`
   - **最小抜け幅は設けない(ゼロ)**。頻度を実測したのがこの定義であり、後から閾値を入れれば検証した頻度と別物になる
4. **逆方向の包み足(Bar 4)**: Bar 3 の**実体**を覆う(`bodyHigh >= Bar3.bodyHigh` かつ `bodyLow <= Bar3.bodyLow`)、かつ上抜け偽ブレイクには陰線、下抜けには陽線
   - **Bar 3 と Bar 4 は別の足**であり、Bar 4 は Bar 3 の直後でなければならない。遅延は認めない

**方向**: 上抜けの偽ブレイク → 売り、下抜け → 買い

**母集団と測定**
- M15、**8銘柄**(EURUSD/USDJPY/GBPUSD/EURGBP/AUDNZD/XAUUSD/EURJPY/GBPJPY)、既存集約の全期間
- 建玉は Bar 4 の終値で方向どおりに入り、h 本後の終値で出る。**逆指値も利食いも追加フィルタも置かない**
- horizon は `1/2/4/8/16` を曲線として保存し、**主判定は t+4**(#77 と同一にして比較可能にする)
- 窓が欠損バーを跨ぐ場合は除外する(両端が正確に h 本分離れていること)

**ヌル**
- **時刻(UTC)と曜日を一致させたプラセボ、5000複製、セルあたり最低52アンカー**。#75/#77 と同一
- プラセボ母集団は3パターン(pin/engulfing/sweep)および本構造のいずれも持たない普通のバーとする

**採用条件(すべて満たすこと)**
1. 平均がプラセボヌルの95%点を超える
2. 平均の95%信頼区間**下限が 1.0bps を上回る**(#77 と同一。EURUSD 片道1pip相当の**仮定**であり実測コストではない)
3. 有効イベント2,000件以上

**多重性**
- 主判定は **1セル**(1構造 × 1horizon × 8銘柄プール)。#77 の3セルより少ない。Bonferroni 参考 α = 0.05
- 銘柄別は報告するが判定に使わない

**検出力は測定済み**
- 8銘柄合計 **13,241件**(銘柄別 1,210〜1,860、年160回前後)。要求2,000件を大きく上回る
- したがって**失敗した場合、それは標本不足ではなく効果の不在**である

**禁止事項(後から動かさない)**
- 最小抜け幅を導入すること、はらみ足の等号条件を緩めること
- Bar 4 の遅延を認めること、Bar 3 と Bar 4 の同一化を認めること
- 曲線を見てから主horizonを差し替えること
- 銘柄別の良いセルを拾うこと、コスト下限を緩めること
- 母足に条件(実体比、方向、レンジ)を後付けすること

**実装上の注記**
- `compositeConditionStudy.ts` は `sequence` 演算子を持つが、プリミティブは `session_auction` などセッション系のみで、**はらみ足・偽ブレイクは実装されていない**。本項は合成ではなく新規プリミティブの実装を要する

**凍結前に見たものの開示**
- **発生頻度のみ**: 8銘柄13,241件、段階別(はらみ309,000 → 偽ブレイク141,660 → 逆包み足13,241)、年160回前後
- **収益率は1つも見ていない**
- 加えて #59/#76/#77 の全結果を知った上での設計である

**失敗時**
- **price action を恒久に閉じる**。構造の別、水準の別、時間足の別を問わず、この系統へは戻らない

- **結果 — 棄却(2026-08-07)**

| horizon | 平均 | 95%区間 |
|---|---|---|
| t+1 | -0.100 | [-0.205, 0.004] |
| t+2 | -0.123 | [-0.272, 0.026] |
| **t+4(主判定)** | **-0.103** | **[-0.313, 0.107]** |
| t+8 | -0.093 | [-0.386, 0.199] |
| t+16 | -0.106 | [-0.512, 0.301] |

- 主判定 t+4: 観測 -0.103bps、ヌル中央値 0.025、ヌル95%点 0.206、**p = 0.8702**。条件1・2を満たさず**棄却**
- **n = 12,547 で要求2,000を大きく超える。効果の不在である**
- 全horizonが -0.09〜-0.12bps に張り付き、区間はすべてゼロを跨ぐ。**溜め・偽ブレイク・即時反転という3段の絞り込みを掛けても、単一足のときと同じ場所に着地した**
- 銘柄別は AUDNZD が -0.530 [-0.874, -0.185] で区間全体が負、EURGBP +0.260 と GBPJPY +0.270 は正だがゼロを跨ぐ。#77 と同じく**「効かない」は安定し、順位は安定しない**

**事前の予想は当たった**
- #78 に「通らないと予想する」と書いたとおりになった。予想を先に書き残したので、これは後知恵ではない。**同時に、当たったこと自体は何の手柄でもない**。4系統・8銘柄で効果が無かった直後の予想であり、外れるほうが情報量が大きかった

**実装上の判断を1つ開示する**
- Bar 3 が**上下どちらも抜いて内側で引ける**場合(はらみ足309,000件中20,461件、約6.6%)、#78 の定義は方向を決めていない。実装は**上抜けを先に評価**して売り扱いとした
- これは頻度13,241件を検証したのと同一の分岐順序であり、母集団を後から変えてはいない。ただし**凍結文書に穴があった**ことは記録する
- 有効イベントが13,241件から12,547件へ減ったのは、窓が欠損バーを跨ぐ場合の除外による(頻度計測時は未適用)

**price action を恒久に閉じる(#78 の規定どおり)**
- 構造の別、水準の別、時間足の別を問わず、この系統へは戻らない。#78 が認めた「1回だけの例外」は消費された
- 通算: 単一足(#76 相当の無条件測定)、水準フィルタ(#77)、4本構造(#78)の3構成、8銘柄、延べ約29万イベントで一貫して効果が無い
- #59 の律速は、**場所を変えても、構造を複雑にしても回避できなかった**

**再現性監査(2026-08-08) — 元の数値は未検証、結論を再開の根拠にしない**
- #77/#78の結果コミットは本書への結果追記だけであり、当時の実行器、入力集約の内容ハッシュ、イベント台帳、プラセボ5,000本の分布をGitに残していなかった。従って元の `n=12,547`、`t+4=-0.103bps`、`p=0.8702` を**独立に再現・検証することはできない**
- `priceActionTrapReproduction.ts` とCLIを新設した。固定契約、8入力の正規化SHA-256、全イベント台帳、時刻・曜日一致の5,000本プラセボ分布、成果物ハッシュを単一JSONへ保存する。元の結果を上書きするものではない
- 現在残る8本のM15集約での独立再計算は、行隣接の4本構造・シグナル終値からの厳密な将来窓として `n=11,105`、t+4 `-0.161bps`、ヌル95%点 `+0.185bps`、`p=0.9068` となった。方向は元記録と同じ棄却側だが、イベント数が一致しないため**#78の再現確認とは呼ばない**
- 差の原因は、当時の入力データ版または未保存の検出実装に限られる。将来この系統を再評価する場合でも、元の結論を救済するための探索ではなく、この成果物契約を先に凍結した別研究として扱う

### #77 主要水準に接触した price action パターン — 事前登録(測定前に記録, 2026-08-07)

**本項は測定を実行する前に記録・コミットした。** 無条件のパターン測定(#76 の直後、`9f9f068`)は既に見ており、**組み合わせ探索はこの会話で3回失敗した道**であるため、収益率を1つも見ないうちに条件を凍結する。

**機序の主張を先に言葉にする**
- 「多くの参加者が見ている水準での反発は、どこで出た反発よりも情報量が多い」。この主張が正しいなら、**日足高安 > セッションPOC > 無条件**の順に効果が並ぶはずである。順序を予測として固定することで、単に最大値を拾う操作と区別する

**母集団**
- M15、6銘柄(EURUSD/USDJPY/GBPUSD/EURGBP/AUDNZD/XAUUSD)、既存集約の全期間
- イベント = `Bushido Price Action Context` の既定設定で発火した pin / engulfing / sweep(`sha256` 相当の凍結: wick 60%, body 40%, opposite 40%, engulf は逆方向前足必須・前足実体最小0, sweep は20本)
- **水準への接触**: そのバー自身の `[low, high]` が水準を含むこと
- **水準は2種類のみ**:
  1. **日足高安** — 直前に完了したブローカー営業日の高値・安値
  2. **セッションPOC** — 直前に完了した営業日の tick 加重プロファイル POC(行24、VA70%、#76 と同一構成)
- いずれも**完了した過去期間からのみ**作るので、構成上 point-in-time である

**4時間足高安は除外する**
- 除外は測定前の判断であり、理由は定義の重複である。sweep は「直前20本(=5時間)の高安を抜く」ものであり、**4時間ブロックの高安とほぼ同じ対象を見ている**。実測でも sweep の **52%**(165,647中85,619)が4H高安に接触し、絞り込みとして機能していない。日足高安は12%、POCは9%であり、こちらは本物の絞り込みである
- 一部のパターンにだけ4Hを残す扱いは非対称であり、選択の余地を作るので採らない

**主判定(1セルのみ)**
- **水準は日足高安**。最も広く見られ、引き金の定義と重複せず、絞り込みも最も強い
- **horizon は t+4(60分)**。反応の主張は近傍であり、#73 と同じ主horizonを使う。5点(`1/2/4/8/16`)は反応曲線として保存するが、**主判定に使えるのは t+4 だけ**
- **6銘柄をプールした1つの数字**を判定に使う。銘柄別も報告するが判定には使わない(銘柄別を判定に入れると36セルになる)
- 統計量は、パターンの方向どおりに入り h 本後に出た符号付き収益率の平均

**ヌル**
- **時刻(UTC)と曜日を一致させたプラセボ**。#75 で曜日一致が必要と分かっており、#73/#76 では時刻の交絡が見かけの効果を作った。パターンは曜日に偏らないと予想されるが、**予想を理由に条件を緩めない**
- セルあたり最低52アンカー(#73 と同じ理由: その曜日の1年分)

**採用条件(すべて満たすこと)**
1. **効果がヌルを超える**: 日足高安 × t+4 の平均が、プラセボヌルの95%点を超える
2. **効果がコストを超える**: 平均の95%信頼区間**下限が 1.0bps を上回る**
   - 1.0bps は EURUSD で片道1pip相当(1pip / 1.15 ≒ 0.87bps)の概算であり、**最も狭い主要通貨での下限**として置く。スプレッドの広い通貨で採用するには、その通貨の実コストで測り直すこと。この数値は仮定であって実測値ではない
3. **標本**: 各パターンで有効イベント2,000件以上(実測で18,000件以上残ることは確認済み)

**多重性**
- 主判定は 3パターン × 1水準 × 1horizon = **3セル**。Bonferroni 参考 α = 0.05/3 = 0.0167
- セッションPOC は順序予測の確認に使い、**採用判定には使わない**。使えば6セルになる

**順序予測の扱い**
- 日足高安 > セッションPOC > 無条件、の順序が成り立つかを記録する
- **順序が崩れても、条件1〜3を満たしたセルを棄却しない**。逆に、順序が成り立っても条件を満たさないセルを救済しない。順序は機序の主張に対する証拠であって、採用の門ではない

**禁止事項(後から動かさない)**
- 曲線を見てから主horizonを差し替えること(#73 の CPI で実際に誘惑があった)
- 水準種別を追加すること、4Hを復活させること
- 銘柄別の良いセルを拾うこと
- コスト下限を緩めること、あるいは「スプレッドの狭い口座なら」と条件を後付けすること

**凍結前に見たものの開示**
- **無条件の結果は見ている**: 6銘柄プールで pin が全horizonで −0.16〜−0.22bps、engulfing が −0.15〜−0.20bps、sweep がゼロを跨ぐ(`9f9f068`)。EURUSD 60分でも15セル全てが区間ゼロ跨ぎ(`2ee7617`)
- **フィルタ後の生存数は見ている**(上表)。**フィルタ後の収益率は1つも見ていない**
- したがって本項は「無条件では効かないことを知った上で、水準で絞れば効くか」を問う設計である。**無条件が負であった事実は、フィルタ後が正である見込みを高めない**

**失敗時**
- 条件を満たすパターンが1つも無ければ、**price action の系統をここで打ち切る**。別のフィルタ変種、別の水準、別の horizon へは進まない。#59 の律速がこの系統にも当てはまったと記録する

- **結果 — 3パターンとも棄却(2026-08-07)**

| パターン | n | t+4 平均 | 95%区間 | ヌル95%点 | p | 判定 |
|---|---|---|---|---|---|---|
| pin | 19,960 | **-0.147** | [-0.337, 0.042] | 0.164 | 0.9636 | 棄却 |
| engulfing | 17,461 | **-0.205** | [-0.426, 0.017] | 0.182 | 0.9866 | 棄却 |
| sweep | 18,872 | **-0.165** | [-0.368, 0.039] | 0.199 | 0.9792 | 棄却 |

- 条件1(ヌル95%点超え)と条件2(区間下限 > 1.0bps)を**3パターンとも満たさない**。条件3(n ≥ 2,000)は全て満たす
- **標本不足による失敗ではない**。事前に生存数を測ってから設計したとおり、有効イベントは17,000〜20,000件ある。**効果の不在である**
- **ヌルは正しく較正されている**。ヌル中央値は 0.011〜0.037 で、構成上の期待値ゼロに一致する。普通のバーに同じ向きの賭けを当てれば平均ゼロになる、という当たり前が出ている

**観測値はヌル中央値より下にある**
- p は 0.96〜0.99 であり、これは「ヌル抽選の96〜99%が観測値を上回った」という意味である。**日足高安に接触したパターンは、同じ時刻・曜日の普通のバーに同じ向きで賭けるより、わずかに悪い**
- ただし本項が事前登録したのは片側(効果が正である)の検定であり、「有意に悪い」と主張するには登録していない検定が要る。**記述として下側にあると記録するに留める**

**順序予測は成り立たなかった(機序の主張に証拠なし)**

| パターン | 日足高安 | セッションPOC | 無条件 | 順序 |
|---|---|---|---|---|
| pin | -0.147 | -0.252 | -0.180 | 不成立 |
| engulfing | -0.205 | -0.341 | -0.194 | 不成立 |
| sweep | -0.165 | -0.169 | +0.014 | 不成立 |

- 3パターンとも `日足高安 > POC > 無条件` にならない。POC は3つ中2つで最も悪い
- **「多くの参加者が見ている水準での反発は情報量が多い」という機序の主張は、この設計では支持されなかった**。順序を事前に固定していたので、後から「POCのほうが良かった」と読み替える余地はない

**打ち切り(#77 の規定どおり)**
- **price action の系統をここで終える**。別のフィルタ、別の水準、別の horizon、別の時間足へは進まない
- インジケーター `Bushido Price Action Context` と3つのMCPツールは**残す**。パターンを正しく標示し、正しく測る道具としては機能しており、**「単独でも水準併用でも優位性が無い」ことを再現できることに価値がある**
- #59 の律速(高流動性FXの短期価格構造にはコストを超える大きさがない)は、**条件付け変数を水準に変えても回避できなかった**。#72 が「条件付け変数を変えただけでは回避できない」と書いた予測が、4系統目で再び当たった

- **再現検証 — EURJPY / GBPJPY(2026-08-07)**

**救済ではなく再現として実施した**。3連続棄却の直後に銘柄を足すのは形として救済であり、#77 の禁止事項にも「銘柄別の良いセルを拾うこと」がある。したがって**測定前に予測を宣言した: JPYクロスでも効果なし**。通った場合こそ説明を要する側になる、という向きで実行している。手続き・条件・ヌルはすべて #77 のまま、変えたのは母集団だけである。

| パターン | n | t+4 | 95%区間 | ヌル95%点 | p | 判定 |
|---|---|---|---|---|---|---|
| pin | 7,263 | -0.238 | [-0.563, 0.087] | 0.275 | 0.9410 | 棄却 |
| engulfing | 6,376 | -0.288 | [-0.674, 0.098] | 0.292 | 0.9628 | 棄却 |
| sweep | 6,898 | **-0.597** | **[-0.942, -0.252]** | 0.276 | **1.0000** | 棄却 |

- **予測どおり3パターンとも棄却**。n は6,000〜7,300で最低要件2,000を上回るので、これも効果の不在である。順序予測も3つとも不成立
- **どのパターンが最もマシかは銘柄群を跨いで安定しない**。6銘柄では sweep だけがゼロ近傍(無条件 +0.014)だったが、JPYクロスでは sweep が最も悪く、区間全体がゼロより下にある(p = 1.0000 は5000複製すべてが観測値を上回ったという意味)。**「効かない」は安定し、「どれがマシか」は安定しない**。効果が実在しないことと整合する
- これで **8銘柄・約27万イベント**にわたり一貫して効果が無い

**ブローカー時計の検証で私が二度誤った経緯を記録する**
- EURJPY/GBPJPY の週境界(冬06:49・夏05:4x)と生CSVの活動ピーク(ブローカー23時)から **UTC+9 と二度断言し、二度とも誤っていた**
- 実際には**ファイルの途中で時計が変わっている**。測っていたのは2015年以前の旧時計であり、2016年以降のピークはブローカー17時 = UTC+2/+3 = NY+7 でラベルどおりである
- `start_from_broker_date: 2016.01.01` はまさにこの旧時計を除外するために設定されており、マニフェストの限定事項にも「this file ran on a different clock earlier in its history」と明記されていた。**私はそれを集約後に読んだ**
- **教訓**: 時系列の性質を1つの窓から推定するとき、その窓が系列全体を代表するかを先に確かめること。今回は既存の成果物が答えを持っていた

**データ品質(6銘柄と同等)**
- EURJPY 262,689本 / GBPJPY 262,664本、2016-01-03〜2026-07-31、不正行ゼロ、conflicting duplicate ゼロ
- `outOfOrderRows` は約61,600行だが、**6銘柄も同じ期間(2025-03-31〜2025-06-30)で約61,500行あり**、データ源の性質であって新ファイル固有ではない
- 集約の活動プロファイルは4銘柄とも UTC 14時ピーク・21時トラフで一致し、時計変換が効いたことを独立に確認できる

### #76 volume profile の効果量ゲート — 引き金がセッション境界に固定されている(2026-08-06)

#72 は育成3系統について「**育成の各段階で効果量がコストを超えるかを先に見る**」と定めた。macro event の次として volume profile と COT crowding のどちらを先にするかを決め、効果量ゲートを実行した。

**着手順の判断: volume profile が先**
- **COT の前向き証跡は実質1週間分しかない**。`cot-first-seen.jsonl` は753件あるが、初出日は 2026-07-26 に500件、07-30 に250件で、**収集開始時の一括バックフィル**である。観測日は2021-10-12〜2026-07-28 の251週分だが、真に前向きなのは08-02以降の3件だけ。台帳は「我々が最初に見た日」を正しく記録しており欠陥ではないが、**251週を前向き証跡と読んではならない**。値自体は保存されず CFTC への再取得を要する
- volume profile は手元の M15 集約(6銘柄・2016-2026、2721セッション)から**完全にオフラインで**構築できる。ネットワーク不要で標本も一桁大きい

**予備確認: FX の volume profile は時間帯価格プロファイルの言い換えではない**
- 集約が持つのは tick 数であって約定数量ではないため、重みがほぼ一定なら「出来高」は飾りになる。tick 加重と1バー1単位(時間加重)で同一セッションのプロファイルを作り比較した
- **一致しない**。POC の一致は51〜67%、VAH/VAL は30〜45%、3つ全部一致は6〜17%、POC の平均ずれは1.4〜3.0行(全24行)。**仮説は外れ**、tick 出来高は別物を作っている(その差が情報かノイズかは別問題)

**効果量ゲート: 前セッションの水準に触れた後の順方向収益率(bps、95%区間)**
- 最大は AUDNZD `val_rejection_long` の t+8 で **4.07 [3.54, 4.60]**、次が EURGBP の 2.13。他は概ね ±1bps 以内
- **ドリフトでは説明できない**。セッションごとに無作為の1バーから測ると AUDNZD の t+8 は +0.38 [-0.03, 0.79] にとどまる

**しかし4分岐すべてで価格が上昇していた**。方向を反転した short 側でも上昇する(AUDNZD: val_long +4.07 / poc_below_long +1.82 に対し vah_short -0.52 / poc_above_short -2.22 で、いずれも原系列は上昇)。水準効果ならこの対称性は出ない。共通項は「**セッション内で最初に水準へ到達したバー**」である。

- **引き金はセッション境界に固定されていた**。AUDNZD の `val_rejection_long` は **73.6% が 21〜22時 UTC** に発火する。ブローカー日は NY 17:00 に切り替わるので、これは**セッションの最初のバー**である。新セッションは前セッションの value area の近くで開くため、前日水準への最初の接触は**構成上ほぼ寄り付き**になる
- **その時刻は一日で最も薄い**。21時UTCの tick 出来高は AUDNZD 365 / EURGBP 363 / EURUSD 292 に対し、活動時間帯は 1026 / 1040 / 1057。分カバレッジも 14.33〜14.43/15 と不完全である
- **見かけの効果量の大半は水準ではなく時刻である**。発火時刻の構成で重み付けした**無条件**平均 t+8 は AUDNZD +2.36 / EURGBP +1.22(時刻一様なら +0.02 / +0.03)。測定値 4.07 / 2.13 の過半をこれが占める
- 残差は約1.7bps であり、**一日で最も薄く実効スプレッドが最も広い時間帯**でそれを取ることになる。#59 の律速はここでも解消していない

**測ったものの範囲を明示する**
- 本測定は**素の初回接触**であり、凍結済みの `VOLUME_PROFILE_REACTION_STUDY_V1`(`acceptanceCloses: 2` を要求する rejection/acceptance 分岐)ではない。**簡略版である**
- したがって「acceptance 型の引き金なら発火が遅れ、この固定を免れる」可能性は否定していない。**それは仮説であって結果ではない**

**この線を続けるなら、母集団定義の前に満たすべき2条件**
1. **引き金が寄り付きバーに機械的に固定されないこと**。セッション境界を除外して事後に測り直すのは #59/#70/#71 と同じ失敗であり、引き金の定義そのものを先に凍結してから測る
2. **ヌルを時刻一致にすること**。#73 で同じ交絡が出ており、時刻を揃えないプラセボはこの系統では機能しない

- **同型の失敗は3度目である**。feature scan の金候補 +38.5bps はセッション区切りのほぼ空のバケットだった。#73 では発表時刻の交絡が反応比の2割を占めた。**FXのセッション境界は、効果を作るのではなく効果に見えるものを作る**

### #75 同一レジーム対照 — 揃っていた軸と、揃っていなかった軸(2026-08-06)

#72 の育成順序の第2段階。#73 のプラセボヌルは**時刻を揃えているが、レジームは揃えていない**。反応比は直前52本のベースラインで割るため水準は構成上吸収されるが、「発表がボラティリティの上昇局面に偏って起きる」なら比は発表と無関係に上がる。2つの軸を測った。

**軸1 — スロットのボラティリティ趨勢: 揃っていた。対照は不要**
- 測度は**ベースライン窓の内側だけ**で作る: 同一スロット直近13本の中央値 ÷ その前39本の中央値。厳密に過去、幅は数週間あるので、**発表直前のポジション調整では動かせない**(直前バーで測ると、発表を織り込んだ静けさを条件付けることになり、悪い対照になる)
- 結果はイベント側とプラセボ側で四分位範囲がほぼ一致した。プラセボ中央値を超えた割合は CPI 52.5% / NFP 55.7% / FOMC 47.1%。n=122 なら二項の標準誤差は約4.5%であり、**いずれも誤差の範囲**。FOMC は逆向きですらある
- **必要のない対照は作らない**。この軸は記録して閉じる

**軸2 — 曜日: 揃っていなかった。ヌルの誤設定である**
- **発表種別は曜日に固定されている**。NFP は126件中120件が金曜、FOMC は91件中81件が水曜。一方プラセボは同一時刻の**全曜日**から引いていた
- プラセボの反応は曜日で平坦ではない。USD直結の水準比は **月曜 0.84 から木曜 1.12**まで動き、**この幅は入口条件が判定している差より大きい**。最多標本の月曜(n=1058)が最も静かなため、ヌルは下へ引かれ観測値を実際より極端に見せていた
- **修正**: ヌルの抽選単位を `(UTC時刻スロット, UTC曜日)` にした。統計量は凍結どおり据え置き、参照分布だけを直す — 群サイズの人工物のときと同じ扱いである
- **セルの最小本数は52**とした。その曜日の1年分であり、**季節がセルを支配しない**ことを担保する。満たないセルのイベントは判定せず除外する(実データでは除外ゼロ)

**結果 — 3種別とも判定は変わらない**

| 種別 | 差の p (時刻のみ → 時刻×曜日) | ヌル95%点 | 判定 |
|---|---|---|---|
| `us_cpi` | 0.0756 → **0.1100** | 0.025 → 0.042 | 打ち切り(不変) |
| `us_nfp` | 0.0022 → **0.0018** | 0.026 → 0.027 | 次段階へ(不変) |
| `fomc_statement` | 0.0002 → 0.0002 | 0.090 → **0.216** | 次段階へ(不変) |

- **FOMC の判定基準は2倍以上に厳しくなった**(水曜はプラセボでも荒い日である)。観測値 3.249 は依然その15倍上にある。CPI はさらに遠ざかった
- **動く向きは実行前に分かっていた**。曜日構成と曜日別プラセボを先に測っており、FOMC の基準が上がり CPI が不利になることは予測できた。**それでも適用した**。誤設定と分かったヌルを、結果に不利だからと据え置く理由はない
- **次段階は前向き/OOS**。ここまでは全て既存履歴の上での測定であり、point-in-time証跡ではない

### #74 免除された非公表と、暦の空き月の突き合わせ(2026-08-06、#73 の実装で判明)

- **症状**: `us_nfp` の成果物が `missing_official_monthly_release:2025-10` を報告し続けた。年次は `events_by_year 2025: 11` + 免除1 = 12 で合っており、`non_publications` にも `reference_month: 2025-10`(2025年の歳出失効)が記録されている
- **原因は M+1 という仮定だった**。免除は**データの月**を名乗り、公表は翌月に出るため、コードは参照月 M を公表月 M+1 に変換して突き合わせていた。**これは「公表が月境界を越えて遅延しない」ことを仮定しており、免除を生む歳出失効はまさにその遅延を起こす事象である**
- **同じ閉鎖が2つの系列に別々の形で現れた**(実データで確認):

  | | 暦の空き月 | 免除の参照月 | M+1 計算値 | 旧判定 |
  |---|---|---|---|---|
  | CPI | 2025-**11** | 2025-10 | 2025-11 | 一致し通過 |
  | NFP | 2025-**10** | 2025-10 | 2025-11 | 不一致で誤検出 |

  - CPI は遅延した公表が10月24日と月内に収まり11月が空いた。NFP は遅延が月境界を越え10月が空いた。**M+1 が当たったのは偶然である**
- **修正**: 免除は**参照月 M か翌月 M+1 のうち実際に空いている方**を1件だけ引き受ける。閉鎖は「M の統計が出ない」ことと「M に出るはずの公表がずれる」ことを同時に起こすため、どちらの現れ方も同じ免除で説明される。**離れた月の空きは引き受けない**し、免除が無ければ空きはそのまま残る(再発行が空き月を作る場合の検出は維持)
- **`computeOfficialMacroEventCoverage` を公開した**。保存済み成果物のカバレッジを、その成果物自身のイベントから再取得なしで検算できる

- **#73 は保存された coverage を信用しない**。`assertAdmissibleAggregate` がマニフェストを信じずバーを再ハッシュするのと同じ理由で、`runMacroEventResponseStudy` は**使うイベントそのものからカバレッジを再計算**する。保存ブロックは判断に使わず、食い違いを `coverage_recheck.stored_block_is_stale` として報告するだけにした。保存された結論は、その隣にあるイベントについての証拠ではなく、規則を直した瞬間に古くなる

### #72 研究ポートフォリオの4分割 — 規律ではなく対象を変える(2026-08-05)

- **判断の要旨**: 規律を緩めるのではなく、**規律が向く市場構造を変える**。#59 が「高流動性FXの短期価格構造にはコストを超える大きさがない」と結論し、#64/#70/#71 では欠陥が市場側ではなく**判定装置側**に3回連続で見つかった。装置は動いている。測る対象の選択が律速である

**維持** — carry と既存3仮説の前向き収集を継続する。**待機は失敗ではなく、point-in-time証跡を作る唯一の工程**である
- ただし**3つの仮説は等価ではない**(2026-08-05 実測):

  | 仮説 | 進捗 | 残り見込み |
  |---|---|---|
  | `xauusd-15m-bearish-fvg` | 1/50(収集10日) | 約490日 |
  | `eurusd-us10y-nonconfirmation` | 0/30(収集10日) | 速度不明 |
  | `eurusd-50m-lower-wick` | 0/50(収集9日) | **構造的に詰まっている** |

- **「約490日」の読み方を訂正する(2026-08-13)**: この数字は**1件の観測を線形外挿しただけ**であり、日程の見積もりとして読めるものではない。10日で1件から算出した点推定にすぎず、1件に対する厳密Poisson 95%区間(0.0253〜5.5716件/10日)を残り49件へ当てると、**88日から約19,400日**まで広がる。桁が2つ以上動くため、「約490日」と「速度不明」は実質的に同じ情報量しか持たない。収集を続ける判断自体は変わらないが、この表を進捗の予定表として引用しない

- 3つ目は `no_observations_match_regime` であり、**標本不足ではなくレジーム条件が何にも一致しない**。待っても埋まらない。**「維持」は無期限の同列保持ではなく、見直しの引き金を持つこと**とする。目安は収集90日時点で1件も出ない仮説を棚卸しする

**停止** — 高流動性FXの短期価格構造を、**同じ特徴量族の微調整で**掘り続ける探索
- 範囲を正確にする: 停止するのは**同一特徴量族の再チューニング**であって、短期FX全般ではない。異なる情報生成過程を持つ研究が短期足を使うことは妨げない

**育成** — volume profile / COT crowding / macro event を、候補規約へ進める前の**測定基盤**として完成させる。母集団定義 → 同一レジーム対照 → 経験的ヌル → 前向き/OOS の順
- **難所は経験的ヌルである**。#64 で、循環シフトのヌルが共有ボラを壊して偽陽性 69.5% を出した。3系統それぞれで「何を保存し何を壊すか」を設計しないと同じ穴に落ちる。**イベント時刻の入れ替えで済むと考えてはならない**
- **この3系統が良い賭けである理由は「別の情報生成過程」だけではない**。より具体的には**外生的な時刻**を持つ — COTは金曜15:30 ET公表、macro eventは公表時刻が固定、volume profileはセッション境界が固定。短期価格特徴量は**内生的**(信号が価格自身で定義される)であり、そこには選択の一群が入り込む。外生時刻はそれを構造的に排除し、**イベント時刻のヌルを正しく作ることを容易にする**
- **ただし3系統とも結果は価格反応で測る**。#59 の律速(効果量がコストを超えない)は条件付け変数を変えただけでは回避できない。macro event は数十bps規模の反応があり回避できる見込みが高いが、他2系統は自明ではない。**育成の各段階で効果量がコストを超えるかを先に見る**

**新規** — #71 を踏まえ、分類器を先に較正する独立研究を作る。入口条件はラベル占有率・順序性・安定性であり、予測性ではない
- **#71 は入口条件が必要だが十分でないことを示した**。分位点閾値でラベル占有率は解決したが(全通貨29-31/37-41/31-32%)、順序性は2通貨で崩れた。原因は閾値でも窓長でもなく**分類器の形** — `fast/slow` の比が水準を正規化で消し、ラベルの説明力は eta² 0.3〜3.6%、水準そのものは R² 15〜41%
- **したがって新規研究の核心は形の設計であり、その難所は比が解いていた問題**(水準の非定常性と通貨間比較不能性)**を別の方法で解くこと**である。これを避けて閾値だけ動かしても #70/#71 を繰り返す

### #71 M60レジーム分類器の因果的分位点閾値 — 事前登録(測定前に記録, 2026-08-05)

**本項は測定を実行する前に記録・コミットした。** #70 が「条件を通過したが識別力を測っていなかった」ため、比較の妥当性そのものを先に定義する。

- **#70 から持ち越す診断**: 固定比の閾値は窓長に対して移植できない。比の分散が窓長で変わるため、`14/50` 用の 0.75/1.5 を `120/480` へそのまま置くと tail ラベルが機械的に消える。既存分類器の M60 偏り(EURUSD 60% low、high 0〜7%)も、**閾値較正が一次問題**であることを支持する
- **交絡を断つ**: #70 は「窓長」と「閾値の妥当性」を同時に動かした。本項は**両方の分類器を同一の分位点方式にし、窓長だけを違える**。現行の固定閾値版は参考として並記するが、比較の主対象にしない
  - **A(短窓)**: fast 14 / slow 50
  - **B(長窓)**: fast 120 / slow 480
  - **参考**: 現行実装のまま(fast 14 / slow 50、固定閾値 0.75 / 1.5)
- **閾値の決め方(因果的分位点)**: 各アンカー `t` で、比 = fastRMS/slowRMS の**厳密に過去** `Q = 2000` 本ぶんの経験分位点を取り、`q30` 以下を low、`q70` 以上を high、間を normal とする。`t` 自身とそれ以降は一切使わない。分位点 0.30/0.70 は**tailを推定可能な大きさに保つために選んだ固定値**であり、市場ごとに調整しない
- **warm-up**: `slow + Q` 本。A と B で warm-up が異なると標本が揃わないため、**両者とも B の warm-up(480 + 2000 = 2480本)を使う**
- **外部指標**: 翌 `H = 24` 本の実現ボラティリティ(対数)。分類器の入力は厳密に過去のみなので、この量は構成上**外部**である
- **比較対象として有効になる条件(すべて満たすこと、6通貨すべてで)**:
  1. **ラベル利用**: 各ラベルが後方30%の未使用区間で **15%以上かつ100観測以上**
  2. **順序性**: 外部指標の群平均が **low < normal < high**
  - この2条件を満たさない分類器は、均質性や安定性の数値が良くても**比較に参加させない**。#70 の失敗を再現しないための門である
- **有効な分類器どうしで比較する2軸**: 群内均質性(外部指標の群内分散、小さいほど良い)と、ラベル安定性(隣接する非重複アンカー間のフリップ率)
- **判定**: B が A に対し群内均質性で **6通貨中5通貨以上**改善し、かつ安定性が悪化しないこと。**満たせば「長窓のほうが分類器として良い」までを認める**
- **採用しても移行は別の判断である**: #70 と同じく、`atrLookback` は feature scan の `regime`、carry preflight の `fixed_regime`、`VOLUME_PROFILE_SAME_REGIME_BASELINE_V1` が参照する。移行すれば #58 の偽陽性率と #60 の校正済み構成は測り直しになる。本項が認めるのは測定までである
- **後から市場別に調整しない**: 窓長・分位点・Q・warm-up・H はすべて上で凍結した。結果を見て通貨ごとに変えれば、#70 と同じ失敗を別の形で繰り返すことになる
- **失敗時**: A も B も有効条件を満たさない、または B が A を上回らない場合、既存分類を据え置き、包絡方向の研究を打ち切る

- **結果 — 比較は開かなかった(2026-08-05)**: 有効性の門は A が **4/6**、B が **4/6**。A は EURUSD が利用率(high 10% < 15%)、XAUUSD が順序で失格。B は GBPUSD と XAUUSD が順序で失格。**#71 の失敗時規定どおり、既存分類を据え置き、包絡方向の研究を打ち切る**
- **分位点方式そのものは機能した**: B のラベル利用は全通貨で 29-31 / 37-41 / 31-32% と設計どおり三分類が使われ、**#70 の「分類をやめる」抜け道は塞がった**。フリップ率も 24-29% で、現行実装の 34-52% より安定している。それでも順序が2通貨で崩れたのは、群平均の差が小さすぎるためである
- **診断 — 問題は窓長でも閾値でもなく、分類器の形だった**: ラベルが外部指標(翌24本の実現ボラティリティ)の変動をどれだけ説明するかを測ると、**A で 0.30〜0.68%、B で 0.37〜3.64%**(eta²)にすぎない。対照として、直近120〜240本の**水準そのもの**は同じ量を **R² 15〜41%** で説明する。**`fast / slow` の比は水準を正規化して消し去り、予測力を持っているのはその水準である**。窓長を変えても閾値を分位点にしても、消したものは戻らない。#70 と #71 が揃って失敗した理由はここにある
- **「水準を使えばよい」とは言えない**: 比の形が存在する理由も同時に見える。**水準は時間を通じて非定常で、通貨間でも比較できない**(EURUSD の log-vol −7.2 と XAUUSD の −6.2 を同じ閾値で切ることはできない)。比はその問題を解くために予測力を犠牲にしている。したがって水準ベースへの置換は自明な改善ではなく、非定常性と通貨間比較可能性の扱いを含めた**別の事前登録**を要する
- **診断は継続の根拠にしない**: #71 は失敗時に打ち切ると規定した。診断が有用であることは、事前登録した停止を回避する理由にならない。**将来の観測として記録するにとどめ、包絡方向はここで閉じる**

### #70 レジーム分類器の長窓変種 — 事前登録(測定前に記録, 2026-08-05)

**本項は測定を実行する前に記録・コミットした。**

- **きっかけ(探索、事前登録ではない)**: 音声特徴量の議論から、収益率のスペクトルは平坦(平坦比 0.90〜1.16)で構造は**ボラティリティ包絡**にしか無いことを実測した(絶対収益率の低域が EURUSD 2.74倍・XAUUSD 3.52倍)。続けて「翌24本の実現ボラティリティ」を対象に窓長を振ったところ、**既存分類が使う14本窓が試した中で最悪**だった:

  | 窓長(本) | EURUSD | XAUUSD |
  |---|---|---|
  | **14**(既存の `atrLookback`) | **0.0260** | **0.1528** |
  | 24 | 0.1101 | 0.2399 |
  | 48 | 0.1354 | 0.3558 |
  | 120 | 0.1513 | 0.4076 |
  | 240 | 0.1614 | 0.3990 |
  | 480 | 0.1598 | 0.3479 |
  | 6スケール併用 | 0.1982 | 0.4646 |

  単一の時系列7:3分割、交差検証なし、多重度補正なし。**余地の探りであって研究ではない**
- **一次の効きは窓長であって多重解像度ではない**: 最良単一スケールに対する6スケール併用の上積みは +23%(EURUSD)/ +14%(XAUUSD)にとどまる。14→120 の改善(5.8倍 / 2.7倍)のほうが遥かに大きい。**スペクトル特徴量一式を作る前に、窓長を直すのが先**である
- **凍結する変種**: 既存と同形(短窓ATRを長期ベースラインで割った比を低/通常/高へ分類)のまま、`atrLookback: 120`、`volatilityBaselineLookback: 480`。閾値 `highVolatilityRatio 1.5` / `lowVolatilityRatio 0.75` は既存のまま動かさない。ベースラインは分子の4倍とし、既存の 50/14 ≒ 3.6倍という比率設計を踏襲する
- **窓長120を選んだ経緯を明示する**: この値は上の探索から選んだ。**ただし選定の指標(将来ボラティリティのR²)と、本事前登録が判定する指標(群内均質性・ラベル安定性)は別物**である。同一指標で選び同一指標で判定すれば循環するが、そうしていない。それでも「探索を見て決めた値」であることは事実であり、隠さない
- **判定する2軸**(いずれも時系列後方30%の未使用区間、6通貨のM60集約):
  - **群内均質性**: 各ラベル内での「翌24本の実現ボラティリティ(対数)」の分散。分類器の仕事は、同一regime対照が like-for-like になるよう観測をまとめることなので、これが本来の目的量である。**小さいほど良い**
  - **ラベル安定性**: 隣接する非重複アンカー間でラベルが変わる割合。毎バー切り替わる分類器は、予測が良くても条件付けには使えない。**既存より悪化しないこと**
- **採用条件**: 群内均質性が**6通貨中5通貨以上**で改善し、かつラベル安定性が既存より悪化しないこと
- **採用しても移行は別の判断である**: `atrLookback` は feature scan の `regime`、carry preflight の `fixed_regime`、`VOLUME_PROFILE_SAME_REGIME_BASELINE_V1` が参照しており、変えれば **#58 の偽陽性率も #60 の校正済み構成も測り直し**になる。**本事前登録が認めるのは「変種のほうが分類器として良い」という測定までで、移行の是非はコストと併せて別に決める**
- **結果 — 条件は通過したが、比較として無効(2026-08-05)**: 群内均質性は6/6で改善(-0.8%〜-17.7%)、ラベル安定性も6/6で改善(既存のフリップ率18.7〜50.7%に対し変種1.0〜7.2%)。**事前登録した2軸は両方とも満たされた。しかし採用も棄却もしない**
- **無効と判断する理由**: 変種は5通貨で "low" へ **1〜6%** しか割り当てず(EURUSD l2%/n95%、GBPUSD l1%/n98%、EURGBP l1%/n97%、AUDNZD l2%/n97%)、外部指標(翌24本の実現ボラティリティ)に対する順序 low<normal<high が **1/6 通貨でしか成立しない**(既存は5/6)。**変種は「分類をやめること」で条件を通した**。均質性も安定性も、全部を一つのラベルへ入れれば改善する
- **事前登録の欠陥はこちらにある**: #70 の2軸は**ラベルが識別力を持つことを要求していなかった**。変種の性質ではなく、判定条件の設計不良である
- **技術的原因**: 閾値 1.5/0.75 を「既存のまま動かさない」ことを保守的な選択として凍結したが、これが逆だった。閾値は比に掛かるが、**比の分散は窓長に依存する**。120/480 の比は 14/50 より分散が小さく、同じ閾値ではtailラベルが機械的に消える。**窓長を変えるなら閾値も選び直さねばならず、片方だけ動かした比較は成立しない**
- **事後基準で失格にはしない**: 結果を見てから「順序性」を第3の基準に追加して変種を落とすのは、#69 で禁じたのと逆向きの同じ操作である。**「条件は通過したが、条件が測りたいものを測っていなかった無効な比較」**として記録し、行動の根拠にしない
- **副次的な観測(探索)**: 既存分類も M60 では較正が崩れている。EURUSD 60%・EURGBP 57% が "low"、"high" は 0〜7% しかなく、XAUUSD では順序も崩れる。**窓長より閾値較正が一次の問題である可能性を支持する**
- **失敗時**: 既存分類を据え置き、包絡方向の研究はここで打ち切る。多重解像度・ケプストラム等へ進む前に、まず窓長という一次の要因で改善しないなら、より複雑な記述で改善する見込みは薄い

### #69 事前登録の条件は満たされず、リード・ラグの封鎖を継続する(2026-08-05)

- **結果**: **1231/25000 = 4.924%**、Wilson 95% **[4.663, 5.199]**。上限が 5.199% で **条件(上限 < 5.000%)を満たさない**。#68 の事前登録どおり、`candidateEligible` は固定 false のまま、リード・ラグ候補規約は封鎖継続、別手法へ移る
- **実行方法**: 監査の `MAX_REPLICATIONS` は 2,000 であり、25,000 を単一呼出しでは回せない。**この上限は動かしていない** — 測定を通すために資源ガードを緩めるのは順序が逆で、しかも触らずに済む方法があった。各複製は `seed = firstSeed + index` で決まるため、種 1..25,000 を13バッチへタイル分割すれば単一実行と同じ複製集合になる。**被覆は隙間なく重複なく検証済み**(distinct 25,000、最小1、最大25,000)、13バッチすべて `complete`・失敗0
- **単一のハッシュは存在しない**: 単一実行ではないので、この率を1つの `inputHash` で引用することはできない。バッチ別ハッシュとタイル規則の両方が再現の条件である:
  - 種 1..2000: 88/2000, `sha256:b1e969e3d87887c955e91c33321223296eb414a6a91997c1360472b9d4647352`
  - 種 2001..4000: 110/2000, `sha256:0f474691936a938d68d03bba46501c9a4cb6a000601bcf1f21d45bbc099d1c82`
  - 種 4001..6000: 112/2000, `sha256:32985c3d8000d864c0e675664664f3bf713afa5ed3855a8cb8c763db17d19480`
  - 種 6001..8000: 97/2000, `sha256:6a4497f0f20ff346dccb9180261ad864adcd458f836cd6ef211a8accf5ea41e7`
  - 種 8001..10000: 114/2000, `sha256:786a9514a154b7ecd167fa83065636910809d220d2fc7d9a66b832b173e40b29`
  - 種 10001..12000: 93/2000, `sha256:1f6b14863ecd5d872468b3da6c5777d7a313b59e36439d82d86147330c4c2c09`
  - 種 12001..14000: 88/2000, `sha256:66d4e7103c867450165cd039a0072be101921d0f47bb166cadddcc1218c252e3`
  - 種 14001..16000: 110/2000, `sha256:e02a1dd23f7d1c5e2fd92b18649fed67d7153fb0c470172d565cbfcbd0b8a928`
  - 種 16001..18000: 98/2000, `sha256:81757a666dd10b2eab44b44a3216fddfbee23ada7f7ce16d830ac905199408c0`
  - 種 18001..20000: 93/2000, `sha256:878b607798027698c0a55ee53fbd125f93cd671abe7c8293c40a34a4ea2e2293`
  - 種 20001..22000: 81/2000, `sha256:e1fde802b2116843a7f07fde18fe906a27afcf35b4b4fcd137f17ba6ce89dcfd`
  - 種 22001..24000: 103/2000, `sha256:fa7ac8bce6002625d4fac01126cae865ed7e0e1a6a3e145687d382b89a81edc3`
  - 種 24001..25000: 44/1000, `sha256:7854ee8d313c18df00818c92e40c3cbbde2448ddaafbae6cd4a6c982cd606d8c`
- **点推定は名目を下回っている**: 4.924% は 5% 未満であり、条件を満たさないのは**区間が5%を跨ぐ**ためである。「率が名目を超えた」わけではない
- **先の1,500複製は低い側に振れていた**: 4.73% [3.77, 5.93] は種1..1500の値で、先頭2,000バッチでは 4.40%、25,000全体では 4.924% に落ち着いた。#68 で「4.73%は雑音を含む点推定」と記録したことの実例である
- **より大きな n の見通し(すべて「真の率が推定値どおりだと仮定した場合」)**: 4.924% は**推定値であって真値ではない**。その値を真と仮定したときの条件通過確率は n=25,000 で 7.6%、100,000 で 19.0%、300,000 で 48.0%、1,000,000 で **93.8%**。したがって #68 で n=100,000 を推した根拠(真の率 4.73% なら 97.7%)は、推定値 4.924% に対しては 19.0% にすぎない。**推奨自体は誤りではないが、それで決着したはずだという含みは誤りだった**
- **この失敗が意味すること**: 点推定が名目を下回りながら区間が5%を跨ぐ、という位置にある。**「偽陽性率が名目を超える」ことの証拠ではない。**ただし「どんな n でも判定不能」でもない — 真の率が推定値どおりなら100万複製で93.8%通る。真の率が5%に近ければどの n でも通らず、4.7%付近なら遥かに小さい n で通る。**区間 [4.663, 5.199] はその全域を許容する**ため、大標本の帰結は現時点で不明である。この但し書きなしに引用してはならない
- **より大きな n を今回さない理由はコストではない**: 実測 35.7ms/複製で、1,000,000 は単一スレッド9.9時間、4並列2.5時間。実行可能である。**理由は方法論**であり、事前登録した 25,000 が失敗した後に n を増やして再挑戦するのは、まさに事前登録が防ぐための逐次停止(optional stopping)にあたる。個々の検定が妥当でも、決定手続き全体の第一種の誤りが膨らむ。大標本で見るなら**別の事前登録**として、その理由を今回の率とは独立に述べてから凍結する必要がある
- **条件は緩めない**: 結果を見てから「上限 < 5.2%」などへ動かせば、事前登録の意味が消える。#57 の最小効果量、#60 の校正済み構成、#67 の窓長と同じ扱いとする
- **残る道(いずれも別の事前登録)**: (i) 判定量を上限ではなく点推定や下限に変える、(ii) 名目αを実測率へ合わせて絞る、(iii) 符号反転とは別の第3のヌルを設計する。いずれも**新しい研究者自由度**であり、実施するなら理由を率とは独立に述べてから凍結する必要がある
- **訂正(2026-08-05)**: 初版は「より大きな n でも結果は変わらなかった」「実行可能な n では満たせない」と書いていたが、**同じ項に載せた表が100万複製で93.8%と示しており内部矛盾していた**。実際 1,000,000 は4並列2.5時間で実行可能である。また 4.924% を真値のように扱っていた。大標本の帰結は真の率に依存し、その真の率は区間 [4.663, 5.199] の全域を許容するため不明である、が正しい記述である。封鎖継続という結論と、25,000での事前登録済み判定が失敗したという事実は変わらない
- **横並びの現状**: 循環シフト+標準化 7.93% [6.67, 9.41](超過確立)、符号反転+標準化 5.93% [4.85, 7.25]、**符号反転・生 4.924% [4.663, 5.199]**(25,000複製)。符号反転・生が最良であり、名目のすぐ下にあるが、事前登録した基準は満たさない

### #68 リード・ラグ封鎖解除の事前登録(測定前に記録, 2026-08-05)

**本項は測定を実行する前に記録・コミットした。** 後から書けば、結果を見て条件を書いたのと区別がつかない。

- **判断**: 現時点で `candidateEligible` は解除しない。#67 の最厳模型(共有ボラ因子ペア)で 95% 区間上限が 5.93% と 5% を超えているため
- **凍結する解除条件**:
  - **対象**: `factor_regime_switching_volatility_pair`(rho 0.7)**のみ**。最も厳しい1模型で決める
  - **手続き**: ブロック符号反転・**生収益率**。#67 で併用が単独より悪い(4.73% → 5.93%)ことが分かっているため、標準化は使わない
  - **反復数**: 合計 **25,000**、`firstSeed: 1`。既測の1,500複製が**先頭ブロックとして入れ子**になる純粋な延長であり、引き直しではない
  - **条件**: Wilson 95% **上限 < 5.00%**
  - **他5模型**: 現行1,500複製を保持し、**プールも平均化もしない**
  - **成功時**: `candidateEligible` の固定 false を解除し、実データへ再適用する
  - **失敗時**: リード・ラグ候補規約は封鎖継続、別手法へ移る
- **検出力を先に記録する(重要)**: n=25,000 は、観測率が 4.73% のままなら上限 4.998% と**5% をぎりぎり下回る点**である。しかし観測率自体が確率変数であり、**真の率が 4.73% のとき条件が通る確率は 49.4%** — ほぼコインフリップである。n=50,000 で 79.4%、n=100,000 で 97.7%。実行費用は 35.7ms/複製で、100,000 でも単一スレッド約60分と軽い
- **したがって失敗は「真の率が名目を超える」ことの証拠にならない**: 真の率が 4.5% なら 25,000 でも 95.9% で通り、4.73% なら半々、5.00% ならどの n でも 2.4%(第一種の誤りは名目のまま保たれ、n を増やしても判定は緩まない)。**失敗した場合、真の率が名目以下である可能性はおよそ半分残る**。この但し書きなしに失敗を引用してはならない
- **より大きな n を推したが採らなかった**: 失敗時の行動が恒久的(封鎖継続・別手法へ移行)である以上、誤って諦める代償が大きいため n=100,000 を推した。25,000 を採るのは記録された判断であり、上の但し書きはその判断と対で残る

### #67 処方(b)ブロック符号反転が、名目水準を保った唯一のヌルだった(2026-08-05)

- **経緯**: #64 で循環シフトのヌルが共有ボラのペアに対し 69.5% の偽陽性を出し、処方(a)因果的標準化で 7.93% [6.67, 9.41] まで下げたが**超過は確立したまま**だった。本項は残っていた処方(b)を実装し、同じ6模型パネルで (a) と突き合わせた測定である
- **実装**: 参照系列を固定長ブロックへ切り、各ブロックへ独立な乱数符号を掛ける。**`|r|` が一切動かない**ため、両系列のボラ経路と**その同期**が完全に保存され、69.5% を生んだ機構そのものが消える。ブロック長は `max(50, 10 × maxLagBars)` に凍結 — 走査ラグより十分長く取り、境界をまたぐ対だけが符号関係を失う
- **計算量の設計**: 符号はブロック定数なので、ラグ×ブロックの部分和を一度だけ前計算すれば、各反復は `Σ_b ε_b · C[k][b]` の O(ラグ×ブロック) で済む。二乗和は符号で不変なので一度きり。素朴な実装では監査(1,500複製×1,000反復)が回らない
- **1,500複製の確定値**(同一条件: 2分割fold、firstSeed 1、5,000本・60分足・maxLag 10・最小30・95%・trial 1、共有ボラ因子ペア rho 0.7):

  | 処方 | 率 | Wilson 95% | 名目5%の超過 |
  |---|---|---|---|
  | (a) 循環シフト + 標準化 | 7.93% | [6.67, 9.41] | **確立** |
  | (b) 符号反転 + 標準化 | 5.93% | [4.85, 7.25] | 未確立 |
  | **(b) 符号反転・生収益率** | **4.73%** | **[3.77, 5.93]** | **未確立** |

  すべて `complete`・失敗0。`inputHash` は (b)生 `sha256:fb336e7e...`、(b)+標準化 `sha256:d44e12c5...`
- **6模型パネル(400複製)では他5模型が3構成とも 2.00〜3.00%** で、どの処方も他模型を悪化させない
- **(a) と (b) は足し合わせるものではない**: 併用は (b) 単独より悪い(4.73% → 5.93%)。符号反転が既にボラ同期の問題を解いているため、標準化は情報を削るだけになり、20本窓の推定自体の雑音も乗る。**二つの処方は独立した改善ではなく、同じ病理への競合する処方だった**
- **事前に懸念した反保守性は出なかった**: 符号反転はラグ0の同時相関も壊すため、Bartlett の公式経由で逆向きに反保守的になる可能性を挙げていた。実測では `factor_null_pair` が (b)生 2.00% / (a) 2.25% とほぼ同一で、この設定では効いていない
- **識別子を4系統へ分けた**: 符号反転は循環シフトの設定違いではなく別のヌルなので、生・標準化それぞれに独自の方法論版を持たせた。あわせて **runner 版がヌル方式を符号化していなかった**問題を修正 — `v2`(シフト生)・`v3`(シフト標準化)・`v4`(符号反転生)・`v5`(符号反転標準化)。率を引用する読み手が最初に見るのは runner であり、2つの異なるヌルが同じ名前を共有する状態は、測定値が別の手続きへ帰属される経路そのものである。`nullPolicy` は `study` 内にあり `inputHash` も両者を区別する。**runner は hash 対象の外**にあるため、この改名で既存ハッシュは変わらない(上記の値は改名後も有効)
- **測っているのは統計ゲートであって候補ではない**: `candidateEligible` はリード・ラグでは現在 `false` 固定(fail-closed)であり、監査は下層の `statisticalGateEligible` を測る。この分離がないと、封鎖中は校正が構成上ゼロを報告し、**封鎖を解いてよいことを永久に示せなくなる**。本項の率はすべてこの統計ゲートのものである
- **未決 — 封鎖を解くかの判断**: (b)生で 4.73% [3.77, 5.93] と名目を跨ぐところまで来たが、区間上限は 5.93% で、名目ちょうどに載っているとは言えない。解除するなら (i) この水準を校正値として受け入れる、(ii) 反復数を上げて区間を締めてから判断する、(iii) 他5模型も (b)生で1,500複製へ揃えてからパネル全体で判断する、のいずれか。**#64 の残課題であった処方(b)の実装と比較は本項で完了**しており、残るのは解除の可否という研究判断のみ

### #66 横断次元は carry の律速ではなかった — #47 を待機へ降ろす(2026-08-05)

- **目的**: #65 で「2031年は報告開始であって予算どおりの検出力に届く日ではない」と分かったため、(b) 公式改訂履歴での探索と (c) 別事前登録の設計を進めた。(c) の想定した梃子は**短い horizon** と**拡張通貨パネル**の2つで、本項はその両方が効かないことの実測である
- **GBP公式取得器を追加(一次ソース)**: BoE Interactive Database の `IUDBEDR`(Bank Rate 日次)。**文書化された `/boeapps/iadb/` パスは302を返す**ため、収集器が設計上リダイレクトを追わない以上、転送先 `/boeapps/database/_iadb-FromShowColumns.asp` を正規URLとして固定した。両者の本文はSHA-256一致を確認済み。実応答は13,040行・1975-01-02〜2026-08-03、変更点259件、共通開始2009-04-21以降は25件。系列すり替え・不正日付・順序破れの拒否をテストで固定
- **NZDは見送り**: RBNZ は**ルートを含む全パスで403**を返し、プログラム的アクセスを一律遮断している。ボット検出の回避はしない。BIS の SDMX v2 `WS_CBPOL D.NZ` は取得でき `SOURCE_REF: Reserve Bank of New Zealand` を持つが、**二次編纂者**であり他6通貨(ECB/BoC/FRED/RBA/SNB/BoE)の一次ソースとは出自の質が違う。加えて `COMPILATION` が「1999-03-17以降=OCR、1985-01〜1999-03-16=翌日物現金金利」と**定義変更**を明記する。週末は `NaN` で埋まっており、素朴に変化点を取ると 1,321件の偽の変更が出る(NaN除去後の真の変更点は77件)。**推測パーサーを置かない規律が実際に効いた例**である
- **金利側の実測(2009-04-21〜2025-10-30、4,313営業日)**: ゼロ金利差は **USDCHF が870日(20.2%)**で、以前2011〜2014年に測った19.2%が全期間で追認された。#65 が「2031-04-01 は同値除外なしの下限」と書いたとおり、**実際の到達はさらに後ろへずれる**。符号反転は17年で EURUSD 1・USDJPY 0・AUDUSD 3・USDCHF 0 に対し **USDCAD 9・GBPUSD 10** と、金利差中央値が最小(ともに0.38pp)の2ペアで多い
- **horizon はアンカー数を買うが検出力を買わない**: 使用可アンカーは5営業日633本・10営業日317本・20営業日158本(使用可率はいずれも約73%で horizon に依らない)。しかし carry は金利差の**時間比例**の累積であり、1観測の効果 ∝ h、雑音 ∝ √h、観測数 ∝ 1/h で、総合の t 統計量は **h⁰**。#56 で足の長さについて確認したのと同一の論法であり、**horizon 短縮による改善はゼロ**である
- **拡張パネルの実測(同一シード `carry-panel-2026-08-05`、20営業日、3アンカーblock、2,000反復、探索用時変符号)**:

  | | 5ペア | 6ペア(GBPUSD追加) |
  |---|---|---|
  | 名目行 | 830 | 996(+20.0%) |
  | 平均ペア間相関 ρ̄ | 0.2858 | 0.2585 |
  | bootstrap design effect | 1.804 | **1.949** |
  | 実効行 | 460.1 | 511.1(+11.1%) |
  | 60アンカー時のMDE | 4.35%/年 | **4.13%/年** |

- **名目20%増が実効11%増にしかならない**: GBPUSD 自体は良い追加で、USDJPY と0.024・USDCAD と0.015 とほぼ無相関、ρ̄ はむしろ下がった。それでも design effect は上がる。**最小検出可能効果の改善は5.1%**にとどまる
- **拡張の上限**: 学術報告の下端2.4%/年に届くには実効547行が必要で、60アンカーのままなら**18ペア**、6ペアのままなら**178アンカー=14年**。G10に独立なcarryペアは18本存在しない。**横断次元は律速ではなく、律速は暦時間そのもの**である
- **判断 — #47 を待機へ降ろす**: (c) が想定した2つの梃子はどちらも効かないため、これ以上 carry へ投資しても得られるものが増えない。**収集は止めない**(止める理由がなく、判定は自動的に来る)。装置は完成しており、主検定・readiness・心臓部台帳・preflight・依存構造測定はすべて実装・検証済み。2031年に 4.13%/年 で報告が始まり、学術報告の上半分だけが射程に入る
- **降ろさなかった選択肢**: carry を**時間比例でない仮説**(政策変更前後の一過性リプライシング)として立て直せば horizon の梃子は復活する。ただし測る対象が carry そのものではなくなるため、名前・契約・母集団を分けた別研究になる。着手する場合は本項の測定を出発点にできる

### #65 carry主検定は「報告開始日」と「予算どおりの検出力に届く日」が別である(2026-08-05)

- **きっかけ**: 暦待ちの間に readiness を実測した。`first_eligible_anchor_date: 2026-08-25`、`estimated_earliest_complete_window_date: 2031-04-01`、`collection_continuity_status: collecting_within_gap_limit`、心拍遅延0営業日、6通貨すべて `first_usable_date: 2026-07-28`。**収集機構は健全に待機している**
- **見つけた不整合 — 最小効果量と停止規則が別々の標本サイズで作られている**: 事前登録の `minimum_annualized_effect: 0.027` は、時変符号パネルの実効456.4行を432行へ切下げた予算から導かれた。一方 `minimum_anchor_clusters: 60` は評価可能になる下限であり、**60アンカー × 5ペア = 名目300行、design effect 1.819 で実効164.9行**にしかならない
- **実測した対応表**(MDE は実効行数の平方根に反比例):

  | アンカー | 名目行 | 実効行 | 最小検出可能効果 | 収集年数 |
  |---|---|---|---|---|
  | **60**(評価可能になる点) | 300 | 164.9 | **4.37%/年** | 約4.8年 |
  | 100 | 500 | 274.9 | 3.38%/年 | 約7.9年 |
  | **157**(予算どおりの432行) | 785 | 431.6 | **2.70%/年** | 約12.5年 |
  | 249 | 1,245 | 684.4 | 2.15%/年 | 約19.8年 |

- **帰結**: 2031-04-01 は「主検定が最初に報告できる日」であって「予算どおりの検出力に届く日」ではない。後者は**約157アンカー、2038年前後**である。60アンカー時点では、契約が要求する2.7%と実際に検出できる4.37%の間に隙間があり、**3%程度の効果は採用条件を満たすのに4割ほどしか見つからない**
- **どちらの数字も誤りではない**: 60は循環移動blockが3アンカーであることから、20ブロック確保という**bootstrapの妥当性下限**として説明がつく。2.7%は**採用の床**であり、10bps下限(#57)と同じ役割である。両者は別の問いに答えており、それぞれ正しい。問題は**記録がその区別をしておらず、2031という日付が「問いに答えられる日」と読める**ことである
- **選択肢**: (i) 区別を明記して2031を「報告開始」と読み替える(最も安価で、契約を一切動かさない)、(ii) 最小効果量を60アンカー時点の4.4%へ引き上げる、(iii) 最小アンカー数を157へ引き上げる。**(i)を採る** — (ii)(iii)はいずれも凍結済み契約の変更であり、結果を見る前とはいえ動かす理由が「読みにくいから」では弱い
- **さらに悪化させる要因(既測)**: 2031-04-01 は readiness 自身が「金利差ゼロのアンカー除外がない」前提と明記する下限である。実測では2011〜2014年にUSD/CHFの同値で224アンカー中43本(19.2%)が失われた。同程度の同値が起きれば、60**使用可能**アンカーへ到達する暦日はさらに後ろへずれる
- **この期間にできること**: 主検定の暦は動かせない。動かせるのは、(a) 収集の連続性を切らさないこと(心拍台帳が5営業日規則で監視済み)、(b) 探索用の改訂履歴パスで機構を検証し続けること、(c) 検出力が足りる別の設計を**別の事前登録として**立てること。(c)は主検定へ合流させない

### #47 FX carry の研究基盤(優先度: 待機 — #66 で降格、収集は継続)

- **課題**: carry / momentum / value はFXの三大ファクターで、[200年超の検証](https://quantpedia.com/fx-carry-value-momentum-strategies-over-their-200-year-history/)があり、[2025年の研究](https://onlinelibrary.wiley.com/doi/10.1111/fire.70000)ではデータスヌーピング補正後も最適化ファクターが素朴なファクターを上回るとされる。このプロジェクトではmomentum系・FVG・特徴量を一通り検証して残らなかったが、**carryだけが本流のうち手つかず**で残っている
- **設計**: 既存の金利系列(`TVC:US10Y` 等)・レジーム分類・クロスアセット結合を流用し、金利差プロキシと通貨ペアの将来リターンをイベント研究として測る。**carryを短期シグナルへ直結させない**。まず中期の条件付きドリフトとして、金利差の水準・変化が将来リターンを分けるかを見る。前向き固定窓(`signal_from`)と同一レジーム基準差分(`selectionContrast`)を最初から適用し、探索段階から対照を持たせる
- **前提**: carryはクロスセクショナルな構成なので、2026-07-27に測った単体系列のドリフト問題とは性質が異なる。ただし金利差の高い通貨が構造的に減価する可能性(uncovered interest parity)は、それ自体がドリフトとして効くため、対照は同様に必須
- **規模**: 中。金利差プロキシの構成と point-in-time 性の担保が主な作業。金利系列の改訂・vintage は実質金利first-seenストアと同じ問題を持つため、そこの経験を流用できる
- **実装前のデータ契約(2026-07-28)**: イベント研究より先に、各金利観測へ`effective_at`(政策変更が効力を持つ時刻)、`available_at`(市場で利用可能と扱う時刻)、`observed_at`、source、vintage/first-seen状態を保存する。政策金利差をcarryの**主系列**とし、2年金利差は市場が織り込む政策経路の補助プロキシへ分離する。FRED通常値のように「今日わかる過去」は遡及研究専用として明示し、前向き/OOS判定にはfirst-seenまたは明示的なreal-time vintageだけを使う
- **標本予算(2026-07-28)**: 20年は平日概算5,217本であり、20営業日先リターンを非重複にすると日次・週次とも上限約260本、月次アンカーは約240本となる。したがって主検定は月次アンカー・20営業日先・単一の金利差定義とする。1つ固定したレジームへ絞ると概算60〜120本、さらに金利差方向で二分すると30〜60本へ落ちるため、主検定でレジーム以外の追加分割をしない。最後の5年を未使用OOSに取れば月次約60本なので、OOSは採否の確定ではなく前向き蓄積の起点として扱う
- **横断パネル設計(2026-07-28)**: 単一ペアの時系列だけではなく、各ペアをcarry方向へ正規化した通貨横断パネルを用いる。ただし`pairs × months`を独立観測数と数えない。同月の全ペアを一塊として再標本化する時間ブロック・クロスセクション・ブートストラップで、共通ドル要因と時系列依存を保持する。主モデルは`20営業日先リターン = ペア固定効果 + 金利差プロキシ + 固定済みレジーム条件`とし、通常のpair-clustered標準誤差だけで採否を決めない
- **可用性コホート**: `TVC:US02Y`(2005-03-15)、`TVC:AU02Y`(2006-01-03)、`TVC:JP02Y`(2006-07-20)を含む長期core panelは最遅開始日の2006-07-20以降で構成する。`TVC:NZ02Y`は2016-04-26以前へ遡れないため、NZを含むextended panelは2016-04-26以降の**再現確認**に限定し、core主検定と混ぜない。EUR・GBPを含める前に同じ開始日・vintage契約を満たす2年/政策金利系列を確認する
- **実装受入条件**: イベント研究を許可する前に、`carry_panel_preflight`が各コホートについて、共通利用可能開始日、月次アンカー数、20営業日非重複後の件数、pair別・固定レジーム別の件数、OOS期間に残る件数、欠損/改訂/vintage状態を返す。主セルの見込件数が事前最低値を満たさなければ`not_evaluable`とし、閾値・ペア集合・レジームを結果を見て差し替えない
- **TradingView政策金利系列の実機確認(2026-07-28)**: `ECONOMICS:USINTR`、`EUINTR`、`JPINTR`、`GBINTR`、`AUINTR`、`NZINTR`、`CAINTR`、`CHINTR`の8系列を日足で読み戻し、全て有効な値を返すことを確認した。直近300観測の最古日時は、US/CAが2003-10-01、EUが2003-03-06、JPが2002-06-28、GB/NZが2003-05-01、AUが2000-10-03、CHが2002-12-02であった。この範囲での8通貨共通開始候補は2003-10-01。ただしこれは読み込まれた300観測内の下限であり、最終的な開始日は各系列の追加履歴ロード後に固定する
- **政策金利の結合契約**: `ECONOMICS:*INTR`は毎営業日の連続値ではなく、政策変更日と月初・月末付近が混在するステップ観測として取得された。`policy_rate_asof`は、アンカー時刻以前の最新観測だけを採用する右連続(as-of)結合とし、最初の観測より前・観測間の未来値による後方補完・最も近い日付への丸めを禁止する。各採用値に`source_symbol`、`source_observed_at`、`source_value`、`age_days`を残し、最大許容ageを超えるものは`stale`として主検定から除外する
- **時刻とvintageの扱い**: `ECONOMICS:*INTR`のバー時刻は決定日の00:00 UTCであり、実際の公表時刻ではない。中銀ごとに公表時刻が1〜19時間程度異なり一律補正はできないため、`available_at`の既定は**決定日の翌UTC営業日00:00**(`next_utc_business_day_start`)とする。これは厳密なFXセッション始値を主張しない、会合時刻表なしで再現可能な保守的境界であり、当日リターンへのリークを防ぐ。TradingViewのバー時刻は`source_observed_at`としてだけ保存し、`effective_at`や真の`available_at`の証明には使わない。政策金利にも実質金利first-seenストアと同一の追記型ストアを設け、`source_symbol`、決定日、値、`first_seen_at`、revisionを保存する。前向き/OOS利用は`max(first_seen_at, available_at)`以後に限り、既存履歴を用いる遡及探索は`revised_history`と表示して同じ候補のOOS証拠と混在させない
- **実装開始(2026-07-28)**: `PolicyRateFirstSeenStore`、8通貨の`ECONOMICS:*INTR` mapping、翌UTC営業日境界、`collect:policy-rates` CLIを追加する。CLIは明示的な`--confirm-chart-switch`、既存のプロセス横断chart lock、通貨ごとの読み戻し検証・復元を必須とする。通常の`coverage:first-seen`にも政策金利ログの蓄積状況を表示する。次段階はMCPのas-of読出しとcarry panel preflightへの接続
- **as-of context・preflight実装(2026-07-28)**: `get_policy_rate_context`はfirst-seenかつ`available_at`到達済みの版だけを返し、現在値や履歴再取得値へフォールバックしない。`carry_panel_preflight`は固定pair・from/to・horizon・OOS境界から、各pairの`data_available_from`、完了済み非重複アンカー数、OOSアンカー数、rate difference、blockerを返す。収集開始直後は8通貨各1件でも長期標本は**0件・`not_evaluable`**であることを単体/MCP統合テストで固定した。次段階は、収集期間が育った後に同じpreflightへ価格・固定regimeの実測coverageを接続すること
- **価格・固定regime coverage接続(2026-07-28)**: `carry_panel_preflight`へ`price_evidence`と`fixed_regime`を追加する。各pairは既にロードされた**日足**chart index・symbolへ厳密に束縛し、確定OHLCだけから固定閾値のregimeを計算する。政策側の非重複アンカーを、実在する日足かつ指定directional/volatility regimeに一致した日だけへ縮小して`price_matched_anchors`と`fixed_regime_anchors`を返す。価格補完、形成中バー、Bar Replay、日足以外、pair不足、レジーム片指定は拒否する。これにより、政策金利の前向き蓄積が育っても、価格またはregime coverageの不足を件数へ偽装できない
- **OOS・コホート境界の確認(2026-07-28)**: `price_evidence`なしのpreflightで`oos_anchors`が全アンカーへ上書きされる不具合を、価格証拠あり・なしの両経路で分離するよう修正した。`from`/`oos_from`は1回のpreflightで共通であり、これは意図的なコホート境界である。NZを含まない2006年開始のcore panelと、NZを含む2016年開始のextended panelは**別のpreflight呼出し**として固定し、同じ結果表・同じ統計母集団へ混在させない
- **初期パネル**: 8通貨から、直接の主要FXペアを持つ USD/EUR/JPY/GBP/AUD/NZD/CAD/CHF を候補通貨集合とする。各ペアのリターンを「base policy rate - quote policy rate」が正となるcarry方向へ正規化する。主研究では政策金利差の水準を1定義に固定し、2年金利差は政策経路の補助説明変数として別の事前登録仮説に分離する
- **探索用の時変carry符号(実装, 2026-07-29)**: `measure_carry_panel_dependence`へ`use_exploratory_official_rate_signs`を追加する。各pairは`base_currency`/`quote_currency`を明示し、公式改訂履歴のアンカー日as-of値から `base - quote` の符号を再構成する。金利差ゼロ、片側履歴なし、BoJ等の`no_single_rate_target`状態は符号を作らず、非重複候補アンカーから除外数を返す。時変符号を使っても`evidence_tier: exploratory_revised_history`・`point_in_time_status: not_available`を返し、first-seenの`policy_rate_asof`、主検定、OOS採用根拠へ接続しない。目的は固定符号時のρ/design effect見積りを、過去の実際の金利差方向で再測定することだけである
- **時変符号の依存構造実測(2026-07-29)**: EURUSD/AUDUSD/USDJPY/USDCAD/USDCHFの5ペアを、公式改訂履歴からアンカー日ごとに再構成した `base policy rate - quote policy rate` の符号で正規化した。日足共通価格は2007-04-26〜2026-07-27の4,997本、20営業日horizon、3アンカー循環移動block、2,000反復。249本の非重複候補から、USDJPYの単一金利目標なし期間、USDCAD・USDCHF等の片側履歴不足、EURの不足により83本を除外し、**166アンカー・名目830行**となった。平均pairwise相関は **ρ̄=0.296**、等相関のcross-sectional design effectは**2.182**、同日5ペアを一塊にするbootstrap design effectは**1.819**、精度等価の実効標本は**456.4行**だった。20営業日平均のbootstrap 95%区間は -0.053%〜+0.382%でゼロを跨ぐが、これはcarry収益の採否ではなく依存構造の測定である。探索用公式履歴のため前向き/OOS根拠には使わない
- **検出力予算の更新(2026-07-29)**: 静的符号の実効1,245行・年率最小効果量約1.6%という予算は、時変符号の実効456.4行では同じボラティリティ・両側5%・80%検出力の前提で**約2.6%/年**へ悪化する。実装・データ更新による変動を吸収する主検定の保守的な事前登録値は、実効標本を**432行**へ切下げ、**約2.7%/年**とする。これは十分な効果しか識別できないという設計制約であり、結果を見てレジーム・ペア・horizonを選び直す理由にはしない
- **Carry主検定の固定契約と回帰基盤(実装, 2026-07-29)**: `run_carry_core_primary_test`は `carry_core_primary_v1` として、EURUSD/AUDUSD/USDJPY/USDCAD/USDCHF、開始日2026-07-28、20営業日先リターン、最低60アンカー日クラスタ、3アンカー循環移動block、2,000反復、年率2.7%/1 percentage point の最小効果を固定する。主モデルは `forward_pair_return = pair_fixed_effect + beta * policy_rate_differential + residual`、すなわち無条件の固定ペア・パネルをベースラインとし、レジーム分割はこの主検定へ加えない別の事前登録研究とする。各アンカーでは `available_at` と `first_seen_at` がアンカー日終値以前のfirst-seen版だけから金利差を右連続で再構成し、公式改訂履歴には接続しない。bootstrapは同一アンカー日の全ペアを一塊にして再標本化し、その都度pair固定効果を再推定する。first-seen履歴が60クラスタに届くまで、推定値を出さず `not_evaluable` を返す
- **主検定readiness表示・heartbeat結合(実装, 2026-07-29)**: `get_carry_core_primary_readiness`はチャートを触らず、core 6通貨のfirst-seen版とcomplete heartbeatを結合する。最初の両証拠利用可能日を、2026-07-28起点の固定20営業日アンカー格子へ切り上げ、その最初の有効アンカーから60×20営業日後を**最短**完了見込み日とする。最初のheartbeatが2026-07-30なら、7月28日の先頭アンカーは失われ、次は8月25日、最短完了日は2031-04-01となる。`collection_continuity_status`は `not_proven_no_collection_heartbeats`、`collecting_within_gap_limit`、`gap_exceeded` を実台帳から返す。これは将来のheartbeat・全pair確定日足が連続し、金利差ゼロ除外がない理想条件の下限であり、実際の評価可能性は引き続き主検定が判定する。heartbeat recordの実測最大サイズは1,043 bytesで、2,048-byte上限内に十分収まる
- **政策金利収集heartbeat(実装, 2026-07-29)**: 値が変わらない日の収集成功も証明するため、policy-rate value logとは別にowner-only追記型 `policy-rate-collection-heartbeats.jsonl` を追加した。8通貨の全取得、value logへの保存、各一時chart切替の復元がすべて成功したrunだけを、収集時刻・chart index・通貨別source/決定日/bar数とともに記録する。部分成功やvalue log保存失敗ではheartbeatを残さない。`coverage:first-seen`はheartbeatの件数・初回/最終時刻を統合表示する。次段階は主検定でこのrun列からアンカーまでの最大許容収集gapを固定し、gap超過アンカーを拒否すること
- **heartbeat coverageの連続性指標(実装, 2026-07-29)**: recordsは同日再実行で増えるため、`complete_currency_runs`というrecordsの言い換えは廃止した。coverageは`distinct_observation_dates`、`duplicate_run_dates`、連続する異なるrun日間の`maximum_business_day_age_between_runs`、主検定の5営業日上限を超えた`intervals_exceeding_primary_max_gap`、照会時点までの`latest_run_age_business_days`を返す。これによりlaunchd再試行と実際の収集停止を区別して監視できる
- **主検定のheartbeat gap拒否(実装, 2026-07-29)**: `carry_core_primary_v1`自身へliteral `max_heartbeat_gap_business_days: 5` を固定し、収集coverage側がこの凍結値を参照する。運用定数の変更で事前登録契約が黙って変わらない。各アンカー日終値以前の最新complete heartbeatが5営業日を超えて古い、または存在しない場合は、値のfirst-seen版があってもその日付クラスタ全体を `anchors_excluded_for_collection_gap` として除外する。heartbeatは後から追加したrunを過去アンカーへ使わず、`as_of`以下かつアンカー日終値以下だけを読む。健全な平日収集のageは通常1であり、固定値5は最大5営業日ぶん古い政策金利を使うこと、すなわち丸一週間程度の停止を許容する契約である。その間の変更は `first_seen_at > anchor` のため使われず、古い金利が残る。回帰・bootstrapはこのgate通過後のアンカーだけで実行する
- **パネル依存構造の実測(2026-07-29)**: `measure_carry_panel_dependence`でcore panelを実測した。EURUSD/AUDUSD/USDJPY/USDCAD/USDCHFの5ペア、2007-04-25〜2026-07-26、共通営業日4,997、20営業日の非重複アンカー249本。現在の政策金利(USD 3.75 / EUR 2.40 / JPY 1.00 / AUD 4.35 / CAD 2.25 / CHF 0.00)からcarry方向へ符号を固定した結果、**平均ペア間相関 ρ̄ = +0.049**、クロスセクション design effect 1.20、ブートストラップ design effect は raw 0.92 を上限で1へ丸め、名目1,245に対し実効1,245となった。GBPUSDは英米とも3.75%で符号が定まらないため除外した
- **想定との乖離と理由(2026-07-29)**: 事前に置いた ρ=0.6・design effect 3.75 という仮定は**大きく外れていた**。carry方向へ正規化するとドル要因がペアごとに逆向きに入り相殺されるためで、実測でも EURUSD-AUDUSD −0.62、AUDUSD-USDCAD −0.75 と強い負相関が残る。正規化前(全ペア return_sign=+1)では `XXXUSD` 群と `USDXXX` 群が ±0.6〜0.77 で二分し ρ̄ = −0.109 と打ち消し合う。**符号正規化を怠るとdesign effectが意味を失う**ことを実データで確認した
- **検出力の更新(2026-07-29)**: 実効1,245本での検出可能な最小効果量は年率約1.6%(80%検出力・両側5%・年率ボラ8%想定)。単一ペア249本の約3.5%から改善し、**学術報告のG10 carry(シャープ0.3〜0.6 = 年率2.4〜4.8%)が射程に入る**。ただし符号は現在の政策金利で固定した近似であり、実際のcarry符号は金利差の変動で反転する。時変符号のパネルでは相関構造が変わるため、この1,245は上限寄りの見積もりであり、政策金利履歴を揃えてから再測定する
- **定期収集開始(2026-07-28)**: `com.tradingview-mcp.policy-rate-collection`を平日10:45 JSTに登録した。画面を切り替えるCLIのため`RunAtLoad`は使わず、既存の外部first-seen収集(10:30)と分離する。chart-operation lockをMCPと共有し、衝突時は別プロセス間でも直列化する。パネル研究はfirst-seenの共通利用可能期間が育つまでpreflightの`not_evaluable`を正しい状態として保持する
- **ブートストラップ実効標本見積もり(2026-07-28)**: 主検定の前に、固定済みパネルの`anchor_date × pair_id × carry_return`を日付クラスタとして循環移動ブロックbootstrapする`estimate_carry_panel_effective_sample`を追加する。各ブロックでは同一日付の全ペアを必ず一緒に再標本化するため、共通ドル要因等のクロスセクション依存を壊さない。bootstrap平均との差分散を観測行IIDの平均との差分散で割ったdesign effectから、保守的に上限を名目行数へ切った`effective_observations`を返す。これは供給された**グランド平均**の精度等価件数であり、独立取引数、回帰の自由度、採用ルールではない。主検定のpair固定効果・時系列ブロックbootstrapとは別に、固定したペア集合・block length・seed・iterationsを事前登録して検出力予算を記録する
- **実測ρ preflight(2026-07-29)**: `measure_carry_panel_dependence`は、指定した日足FXペアを一時切替・復元して閉じた価格だけを読み、全ペアに共通する厳密な日付上でhorizon間隔の非重複リターンを構成する。明示した`return_sign`後の全pair組合せρ、平均ρ、等相関の参考design effect、同日全ペアを保持する循環移動ブロックbootstrapの実測design effectを返す。これは価格パネルの依存を主検定前に測るためだけのpreflightであり、政策金利のfirst-seen/vintage不足を補完せず、carry仮説の結果・採否・取引判断へ使わない
- **core価格パネルの実測(2026-07-29)**: EURUSD(-1)、AUDUSD(+1)、NZDUSD(-1)、USDJPY(+1)、USDCAD(+1)、USDCHF(+1)を、当日時点の政策金利差方向で固定して測定した。日足の共通日付は2018-11-13〜2026-07-26の1,996本、20営業日horizonの非重複アンカーは99本であった。平均pairwise ρは**0.188**、等相関の参考design effectは**1.940**、同日6ペアを一塊にする3アンカー循環移動block bootstrapのdesign effectは**1.515**で、名目594行は精度等価で**392.0行**となった。95% bootstrap平均区間は-0.161%〜+0.289%であり、これは価格依存の測定であってcarry収益の検定ではない。`return_sign`は時点固定の近似で過去の政策金利vintageを表さないため、主検定は政策金利first-seenの共通利用可能期間が育った後に、同じpair集合・horizon・block length・seedを固定して再測定する
- **公式履歴の探索専用隔離(2026-07-29)**: 公式配布元から後日ダウンロードする政策金利履歴は、前向きfirst-seenログとは別の`policy-rate-official-revised-history.jsonl`へ保存する。各行には`source_url`、`source_vintage_at`、`retrieved_at`、値と観測日を残すが、`evidence_tier: exploratory_revised_history`と`point_in_time_status: not_available`を固定する。`get_exploratory_policy_rate_history`はこのtierを明示して探索用途だけへ返し、`carry_panel_preflight`は`prospective_first_seen`以外のrate recordを拒否する。したがって公式履歴は仮説の方向・データ源比較・必要期間の見積りには使えても、前向き/OOS成績、採用根拠、主検定の金利符号には配線できない。公式ソースごとの取得器・生データの内容ハッシュ・会合時刻表の導入は次段階であり、そこでもこの隔離を解除しない
- **公式取得器と生データ版台帳(2026-07-29)**: 初期取得器はECB公式SDMXのDeposit Facility系列`FM.D.U2.EUR.4F.KR.DFR.LEV`、続いてBoC公式Valet APIの`V39079`(Target for the overnight rate)である。取得器は各ソース固有の列・series keyを検証し、日次のcarry-forwardを変更日だけへ縮約する。本文全体のSHA-256、URL、byte数、取得時刻は別のowner-only raw snapshot台帳へ追記し、日付別観測の**値改訂**とは分離する。これにより末尾の日付追加やCSVメタデータ変更を過去全行の改訂と誤記録しない。`npm run collect:official-policy-rates`は`--confirm-exploratory-import`を必要とし、チャート・first-seen・主研究ジャーナルへ触れない。Fed/BoE等は公式URLと系列定義を個別に固定・実CSV検証してから同じsource registryへ追加し、推測パーサーは置かない
- **raw本文アーカイブ(2026-07-29)**: hashだけでは後日に本文を再検証できないため、公式レスポンス本文を`policy-rate-official-raw/<digest>.raw`へcontent-addressed保存する。`O_EXCL|O_NOFOLLOW`、0600、fsync、親ディレクトリsync、owner/permission/regular-file検査を使い、既存digestは本文を再ハッシュして一致した場合だけ再利用する。digest不一致、symlink、短い書込み、過大な本文は失敗させ、snapshot台帳・観測行へ進まない。実機でEUR CSV 2,991,070 byteとCAD JSON 530,455 byteを保存し、既存の観測はそれぞれ63/33件ともunchangedであることを確認した
- **変化点とcoverageの分離(2026-07-29)**: 観測行は右連続as-of結合に必要な変更日だけへ縮約する一方、raw snapshotには`source_observation_count`、`source_first_observation_date`、`source_last_observation_date`を保存する。これで「値が据え置き」と「配信が欠けた」が同じ1本の変化点列へ潰れる問題を、元ソースの期間・密度として検出できる。旧snapshotは`unknown_legacy_snapshot`として安全に読取り、新しい同hash取得でcoverage付きsnapshotを追記する。実機coverageはECBが10,071行・1999-01-01〜2026-07-28、BoCが4,491行・2009-04-21〜2026-07-27である
- **ECBの応答vintage改訂誤認を修正(2026-07-29)**: ECBは同じ観測値でもレスポンス単位の`Last-Modified`が変わり得る。これを観測行の改訂条件に含めると、全63変更点が毎回`revisions`として追記される。`source_vintage_at`・raw hash・取得時刻はraw snapshotで保存し、観測改訂は値・政策状態・系列URLの差だけで判定する。既存の追記証跡は削除せず、coverageでは真の`revisions`と`metadata_only_versions`を分離する。修正後の実機再取得は63件すべて`unchanged`、改訂0件だった
- **USD政策目標取得器(2026-07-29)**: USDはFRED配布の旧単一目標`DFEDTAR`を2008-12-15まで、翌2008-12-16以降は`DFEDTARL`/`DFEDTARU`を必ず同一日付で対にした`(lower + upper) / 2`を、日付で排他的に接続する。`DFEDTAR`とレンジの同日併存、片側だけのレンジ、順序逆転、日付重複/逆行は失敗させる。既存のレンジ観測は従来のrange URLを保持し、旧期間だけを追記するため、接続によって既存観測を改訂扱いにしない。`DFF`(実効federal funds rate)は市場実現値であり政策目標とは違うため混在させない。これにより探索用のUSD系列は1982-09-27まで延長されるが、探索専用隔離・前向き/OOS不使用の契約は変わらない
- **JPY公式系列の制約(2026-07-29)**: BoJの公開時系列で直ちに取得できる無担保コールO/N物は実勢金利であり、政策誘導目標そのものではない。加えて2001-03〜2006-03は当座預金残高を操作目標とし、その後も量的・マイナス金利・レンジ目標を経たため、単一の数値系列へ推測で丸めない。公式の会合決定文書から誘導目標と有効日を構造化できる取得器を別途設計するまで、JPYの公式探索履歴は未導入とし、実勢コールレートを代用しない
- **JPY会合決定取得器(2026-07-29)**: BoJの実勢コールレートは使わず、レビュー済みの会合決定文書URL・決定日・政策状態を固定マニフェストとして取得する。PDFを含む原文は文字列化せずバイト列のままSHA-256・owner-only raw archiveへ保存する。全決定文書が取得・妥当性確認できてから派生履歴を書き、1件でも取得不能・Not Found・不正形式なら履歴を書かない。2006-03からの数値操作目標、2013-04の量的・質的緩和による**単一短期金利なし**、2016-01の-0.1%、2024年以降のO/N誘導目標を明示する。`value: null`の遮断レコードは古い0.05%等を右連続でcarryへ使う誤りを防ぐ。これはなお探索専用であり、前向き/OOSには接続しない
- **AUD Cash Rate Target取得器(2026-07-29)**: RBA公式F1の日次CSVで`FIRMMCRTD`が明示する`Cash Rate Target on date`だけを採用する。実勢の`FIRMMCRID`ではなく、日次値を変更日へ縮約する。F1のメタデータ行・series ID・日付順序を検証し、日次総行数と最初/最後の日付はraw snapshotへ保存する
- **AUD歴史F1接続(実装, 2026-07-29)**: 現行CSVは2011-01-04からだが、RBA公式の`f01dhist.xls`は1976年〜2010-12-31のF1で`FIRMMCRTD`を含む。RBA自身の注記に沿い、明示的Cash Rate Targetの実観測は`1990-08-02`からであることを実ファイルで確認した。既知の脆弱な汎用パーサーは追加せず、OLE/BIFF8のうち固定した`Data`シート・共有文字列の`FIRMMCRTD`列・NUMBER/RK/MULRKセルだけを読む限定読取器を追加した。`1990-08-02`開始、`2010-12-31`終了、日次5,000件以上、正確に1つのtarget列を必須とする。現行CSVとの境界は`2010-12-31 → 2011-01-04`に固定し、どちらかが変われば保存前に停止する。接続後も公式改訂済み探索データのままで、first-seen/OOSへ昇格させない
- **CHF公式系列取得器(2026-07-29)**: SNB公式`snboffzisa`キューブの`LZ`(2019-06以降のSNB policy rate)を採用し、それ以前は同じ公式表の`UG0`/`OG0`(3か月CHF Libor target range)の固定中央値を用いる。月次表なので観測日は月末へ保守的に置き、月内の決定日を推測しない。cube ID、列、3系列、レンジ両端、月順序を検証し、policy rateと旧レンジが同時にあるなら前者を優先する

### #48 order flow / 板情報は研究基盤の対象外(方針明文化)

- **判断**: 対象外を維持する。[限月板データによるクロス通貨予測](https://www.sciencedirect.com/science/article/pii/S0169207025001281)や order flow imbalance の研究は活発だが、予測可能性は**数分で減衰**し、取引コスト・約定レイテンシ・モデル不安定性に極めて脆いと報告されている。全体としては低い予測可能性で効率的市場仮説を支持する結果
- **理由**: TradingView経由では板情報もティックも約定品質も取得できない。取得できないものを研究対象として掲げると、検証不能な仮説が積み上がる。**範囲外であることを明文化するのが誠実**
- **再検討の条件**: 板・ティック・約定記録のいずれかに正規のデータ源が確保できた場合に限り再評価する。それまでは新規の探索を立てない

### #61 Volume Profile を活動密度コンテキストとして検証する(優先度: 高, 2026-08-02)

- **問いを分ける**: Volume Profile (VP) は、価格帯ごとの出来高から POC / VAH / VAL を作る価格水準コンテキストとしては検証価値がある。一方、これを「大口注文」「機関投資家の注文」「Bid/Ask の執行方向」の直接証拠とは呼ばない。TradingView の VP は下位足データから算出され、FX/CFD では取引所横断の約定量ではなく tick volume (価格更新回数) を用いるためである
- **最初の対象**: CME 通貨先物のセッション VP を基準にする。スポット FX へ結合する場合は `source_symbol`、取引所/配信元、volume 種別、profile session、timezone、value-area 比率、row 設定、下位足解像度を結果・definition hash に含め、銘柄横断の同一量とみなさない。スポット FX 単体の VP は provider-specific tick-volume context と明示する
- **MCP 機能 #61a**: `get_volume_profile_context` を追加する。前完結セッションの POC / VAH / VAL、profile の開始・終了、value-area 比率、volume source/type、計算版、利用可能性・品質問題を構造化して返す。未確定の developing POC / VA は研究シグナルに使わず、閉じた profile のみを返す。Native VP の数値を安定して読めない場合は、定義を固定した公開 Pine を保存して plot 契約を検証する
- **#61a 実装と実機コンパイル差戻し(2026-08-02)**: 最初の`Bushido Volume Profile Context v1.0`は`volume.profile_session`を使ったが、実機Pine compilerが当該namespaceを認識せず8行目でcompile errorとなった。保存済みの失敗版は採用しない。v2.0は、完結したexchange trading dayの各**chart bar**の出来高をその高安にまたがるrowへ均等配分する、定義が全文で監査可能な `chart_bar_volume_range_allocation_profile_proxy` へ変更した。したがってnative lower-timeframe VPとも注文フローとも同一視せず、#61bの採否根拠へ接続しない。prior POC / VAH / VAL、開始/終了/取引日、bar数、profile completeを明示plotし、容量超過・ゼロ幅・未完結profileは値を推測せず`unavailable`とする。`get_volume_profile_context_template` / `get_volume_profile_context` はsource全文、Pine ID、latest version、on-chart instance、symbol/timeframe、4入力契約を全て照合してから読む。`Volume Type`は利用者が `unknown` / `provider_tick_volume` / `exchange_reported_volume` を宣言し、unknownおよびtick volumeは品質問題として残す。v2の保存・コンパイル・チャート配置は追加承認後の実機確認待ち
- **#61a 実機確認完了(2026-08-02)**: 二重定義を除去した同一logical v2テンプレートをTradingView Pine version 3.0として保存し、compile warning/errorなしを確認した。`CME_DL:6E1!` 4時間足へstudy `6rw5Kh`を追加し、`Volume Type=exchange_reported_volume`のsettled/readbackを確認。直前完結profileは2026-07-29T22:00Z〜2026-07-30T22:00Z、6 chart bars、24 rows、VA 70%、POC 1.1546822917、VAH 1.15575、VAL 1.1501979167だった。MCPの厳格parserは`status: ready`、`qualityIssues: []`を返した。これは実機配線と不変条件の証拠であり、native lower-timeframe VPの再現性や価格反応の優位性を示さない
- **再接続後の配線バグ修正(2026-08-02)**: v2で`Profile Complete`と`Bars Included`をparserの必須契約へ追加した一方、server handlerの`plotTitles`が旧6本のままで、MCP経由だけ`no_completed_session_profile`になる不一致を実機で検出した。取得対象を単一の`VOLUME_PROFILE_CONTEXT_PLOTS`定数から導出し、統合テストで全plot指定を固定した。修正buildを新規stdio接続して再実行し、上記と同じprofileで`status: ready`、品質問題0を確認した
- **研究 #61b**: 事前登録する候補は、前セッションの POC / VAH / VAL への到達後に、(a) value area 内へ終値で再進入する rejection、(b) 境界の外で閉じて次の足でも維持する acceptance、(c) POC への回帰、のように価格だけで判定可能な分岐に限る。session、通貨、時間足、horizon、最小イベント数、コスト控除後の最小効果、同一レジームの無条件ベースラインを先に固定する
- **#61b 記述的反応研究の固定実装(2026-08-02)**: `run_volume_profile_reaction_study`を追加し、最初の対象を`CME_DL:6E1!`の4時間足、24 rows、VA 70%、exchange-reported volume宣言へ固定した。分岐は、前足終値がvalue area内にある状態からVAH/VALへ到達して終値で内側へ戻るrejection short/longと、VAH/VAL外で2本連続終値を維持するacceptance long/shortの4つ。水準が利用可能になる`Profile End`以降だけを使い、同じprofile・同じ分岐は最初の1件だけ、horizonは1/2/4/8本、targetは20bps、最低件数は各分岐30件、95%区間、非重複foldを固定した。OHLCと8 plotへ同じ要求件数を同時指定し、時刻一致する証拠だけを使い、Pine source/version/on-chart instance/input/symbol/timeframeを照合する。現段階ではPOC回帰、コスト控除、falsification audit、経験的ヌル、選択後OOSが未実装なので、`candidate_eligible`を常にfalseとし、記述統計を採用根拠へ昇格させない
- **#61b 実機記述結果(2026-08-02)**: TradingViewが返した`CME_DL:6E1!` 4時間足300本(2026-05-22〜07-31)とprofile plotを、期間前半/後半の2foldへ固定して評価した。実装と契約の照合時に、片側境界だけを見てvalue areaを反対側へ通過した足までrejectionに含める不一致を検出し、前足終値とsignal終値の両方へ`VAL <= close <= VAH`を要求して再測定した。修正後52イベントは各fold 26件。VAH rejection short 13件、VAL rejection long 21件、VAH acceptance long 6件、VAL acceptance short 12件で、全分岐が最低30件未達となり`partial`。4本後の平均方向調整return [95% CI] は順に +5.66bps [-7.68,+19.01]、-4.96bps [-17.48,+7.55]、+2.39bps [-21.07,+25.85]、-23.78bps [-41.46,-6.09]。最後の負値は固定したacceptance short方向と逆だが10観測しかなく、これを見て方向を反転・分岐を再定義しない。現契約は支持されず、proxy由来の短期記述結果に留める。長期履歴、同一regime対照、反証監査を事前登録どおり追加するまで候補判定は無効のまま
- **#61b 実機E2E(2026-08-02)**: `test/e2e/volume-profile-reaction-study.test.mjs`を追加し、再接続後のstdio MCPから実TradingViewへ接続して通過した。新ツールの露出、`CME_DL:6E1!`/240分/Pine ID/study IDの束縛、profile proxyの固定契約、4分岐、1/2/4/8本・20bps、候補判定無効、2fold ID、生OHLC非返却、実行前後のチャート状態不変を公開インターフェースだけで検証する。履歴ロード量で変わるイベント件数は合否へ固定せず診断へ出し、今回の実行では52件(13/21/6/12)を再現した
- **#61b 同一レジーム無条件対照(実装・実機, 2026-08-02)**: 同じOHLCから事前確定した20本効率比、ATR14、50本volatility baselineでdirectional×volatilityのcombined regimeを作り、signal足開始までに名目close済みの最新labelだけを使う。各分岐について全VP event signal足を除外した通常バーから同じcombined regimeの対照を取り、対照平均はイベントoutcomeのregime構成で重み付けする。差分は2,000回のregime層化bootstrap 95%区間を返すが、serial dependence・選択・多重性は未補正で候補判定には使わない。実機300本では52event中38件(73.1%)を結合し、初期warmup 12件・stale 2件を除外。4本後のイベント−対照差 [95% bootstrap CI] はVAH rejection short -5.92bps [-15.50,+4.63]、VAL rejection long -3.89bps [-17.21,+8.17]、VAH acceptance long +3.20bps [-2.07,+8.54]、VAL acceptance short -28.05bps [-37.61,-15.23]。最後は固定方向と逆だがevent outcome 9件で最低30件未達。全4分岐が`not_evaluable`、採用根拠なし。履歴を増やしてwarmup coverageとevent数を満たすまでは方向反転や条件変更をしない
- **#61b 60分長期証拠上限(実装, 2026-08-02)**: 60分専用の独立契約`chart_bar_volume_profile_reaction_event_study_1h_v1`だけは、明示ロード済みのOHLCと同一profile plotを最大15,000本まで同時取得できるようにする。4時間足v1の5,000本上限は維持し、両時間足の結果を同じ方法論・同じ標本として混在させない。15,000本を超える要求は入力段階で拒否し、4時間足へ15,000本を指定した場合もhandlerでfail-closedとする
- **#61b POC回帰の独立事前登録(実装, 2026-08-02)**: `run_volume_profile_poc_reversion_study`を追加する。対象は`CME_DL:6E1!`の60分足、24 rows、VA 70%、exchange-reported volume、最大15,000本。完結済みprior profileのPOCから20bps以上離れ、VAH上またはVAL下で閉じた最初の足だけをprofile・方向ごとに採用し、前者はPOCへshort、後者はPOCへlongとする。POCへ後続足が接触した率はイベント固有の記述値であり、優位性は全POC signal足を除いた同一prior directional×volatility regime通常足とのreturn差だけで測る。既存VAH/VAL reactionの4分岐とはmethodology ID・baseline ID・event populationを共有せず、POC接触を約定や注文フローの証拠と扱わない。経験的ヌル、コスト、選択後OOSが未実装のため候補判定は常に無効
- **#61b POC回帰の長期実測(2026-08-02)**: 60分足15,000本(2024-01-19〜2026-07-31)で603 event、同一regime結合568件(94.2%)、両分岐とも評価可能となった。POC到達率は上側short/下側longで、1/2/4/8時間後に各1.7/3.7/7.8/22.5%、2.0/5.8/11.5/23.5%だった。イベント−同一regime対照差は上側shortの全horizonでゼロを跨ぎ、下側longは2時間だけ+1.90bps [+0.26,+3.52]だが、1/4/8時間はゼロを跨ぐ。4時間後のfold平均は上側short -1.02/-3.87/+2.41bps、下側long -3.85/+6.00/+0.47bpsで不安定。固定契約を支持せず、選択的な2時間差分を候補化・反証監査へ進めない
- **検証規律**: 既存の event-study contract、fold、重複イベント除外、falsification audit、経験的ヌル候補ゲート、選択後 OOS を適用する。VP 水準を見てから session・閾値・horizon を選び直さない。採用は真の OFI の証明ではなく、固定した VP 文脈下の価格反応が再現することだけを根拠にする
- **Volume Delta / CVD は #61c の探索限定**: TradingView の Volume Delta は下位足の価格方向で volume を正負へ分類する推定値であり、成行買い/売りの約定データではない。CVD を使う場合も `intrabar_timeframe`、coverage、volume 種別、indicator version、閉じたバーのみを記録し、結果を "directional-volume proxy" と表記する。主研究の order-flow 根拠や大口動向の結論には使わない
- **コミュニティ指標の境界**: LuxAlgo 等の invite-only / 版固定不能な指標は研究へ接続しない。公開 Pine であってもソース、保存 hash、入力、plot の意味を監査できるものだけを検証対象にする。「liquidity pool」「institutional order block」は高安値・FVG 等から作られた価格行動仮説であり、注文や機関を観測した証拠ではない。既存 FVG / failed breakout の定義を同じ名前で重複実装しない
- **真の OFI との境界**: 板の全更新と aggressor-side 約定を持つ CME MBO / EBS 等の正規データ源、時刻同期、コスト・レイテンシを導入できた場合だけ #48 の再検討条件を満たす。その段階で VP/CVD の結果を流用せず、別データ契約・別の短期 horizon・別の反証監査として設計する

### #62 OANDA顧客注文・建玉偏りを探索用コンテキストとして収集する(優先度: 低, 保留, 2026-08-02)

- **意味論の固定**: OANDA Forex Labs の `orderbook_data` と `historical_position_ratios` は、OANDA顧客に限定されたpending order・open positionの**比率**である。市場全体の流動性、出来高、aggressor-side約定、真のorder-flow imbalance、大口投資家の行動を観測した証拠とは呼ばない。結果のevidence tierは `broker_retail_sentiment_history` とし、探索・文脈利用に限る
- **対象と履歴の限界**: 先行対象は `EUR_USD` と `USD_JPY`。公式仕様が許す最大過去1年は探索用に隔離し、長期検証用の母集団は今後の定期snapshot収集でのみ構築する。APIの短期取得では20分間隔snapshotを要求できるが、取得可能期間に応じて粒度が粗くなるため、返却されたtimestamp・件数・gapを信頼せず記録・検証する
- **最初に保存する証跡**: request URLからtokenを除いたsource識別子、instrument、requested period、HTTP response hash、取得時刻、provider timestamp、raw bytes、parser version、snapshot hashを追記専用で保存する。tokenはローカル環境変数だけから読み、ログ・成果物・MCP応答・definition hashへ含めない。リダイレクト先host、response size、content type、timestamp単調性、重複snapshot、価格帯の有限値をfail-closedで検証する
- **point-in-time契約(到達目標であり、現状ではない)**: 各snapshotは `provider_timestamp` と `first_seen_at` を分離し、価格研究では `first_seen_at <= signal_at` を満たす最後のsnapshotだけをas-of結合する。後からAPIが返す過去1年分を、当時利用可能だった情報としてバックテストへ混入させない。過去1年の一括取得は探索専用であり、前向き/OOS/採用根拠へ昇格させない
- **現状との差(2026-08-02)**: 上の `first_seen_at` は**まだ存在しない**。実装が持つのは `collectedAt` で、これは**その実行が取得した時刻**であり、追記専用台帳の初回観測記録ではない。両endpointは履歴を返すため、**同一provider snapshotを再取得すると毎回あとの時刻が刻まれる**(同一バイト列で2回収集し、生データはハッシュ一致で重複排除されながら `collectedAt` だけが動くことを実測で確認済み)。したがって `first_seen_at <= signal_at` のas-of結合は**現時点では実行できない**。当初この場は `firstSeenAt` という名だったが、`firstSeenStore` が保証する追記専用・単調性を提供しないまま名前だけがそれを約束していたため改名した。**as-of結合と前向き/OOS利用が可能になるのは段階(c)で first-seen 台帳を実装した後**であり、それまでこの系列は探索専用である
- **特徴量候補を先に限定**: (1) 現在値近傍のpending buy/sell imbalance、(2) long/short position imbalance、(3) 現在値の上側buy stop・下側sell stop集中、(4) 同一定義snapshot間の偏り変化だけを候補とする。価格帯を見てから距離・閾値・方向を選ばず、単位はprice-relative bps windowで明記する。個別price pointの生配列は研究応答へ返さない
- **段階**: (a) token設定の有無を返すreadinessとraw snapshot collector、(b) parser・coverage・as-of reader、(c) 一年探索データと前向きfirst-seenデータの厳格分離、(d) 同一regime無条件対照を持つ事前登録event study、(e) falsification/経験的ヌル/OOS。どの段階でも自動売買・注文送信は実装しない
- **段階(a)実装(2026-08-02)**: `collect:oanda-flow`は`EUR_USD`/`USD_JPY`だけを明示許可し、OANDA practice APIのorder-book(直近1時間要求)とposition-ratio(直近1日要求)をtoken非露出で取得する。レスポンスは8MiB上限、manual redirect・同一host照合、有限値/時刻/price point数検証を通してからSHA-256名のowner-only raw archiveへ保存する。`get_oanda_flow_collection_readiness`とCLI `--readiness`はtoken本体ではなく設定有無だけを返す。現環境ではtoken未設定のため`blocked`であり、実API収集・研究値の算出は未実行。時刻欄は `collectedAt` であって first-seen ではなく、`environment: "practice"` を成果物とreadinessへ載せる(練習環境の顧客層が本番と一致する必要はないため)。`limitations` は「collectedAtは取得時刻であり再収集で動く」「first-seen台帳が記録するまで探索専用」を明示する
- **完全性検査の追加(2026-08-02)**: order bookの `os`/`ol`/`ps`/`pl` は価格帯にまたがるシェアなので各系列は約100に合計されるはずだが、値ごとの0〜100検査だけでは**切り詰められた応答が素通り**していた。合計が100から大きく外れる応答を拒否する検査を足した。**帯は意図的に広く(±10)取っている** — この不変量はendpointの意味論から読んだものであり実応答に対して未検証で、狭くすると正当なデータで落ちる危険があるためである。実応答を確認した時点で締めるべき値である。副産物として、既存テストのフィクスチャが `os: 1, ol: 2, ps: 3, pl: 4` という**完全な応答からは出得ない値**だったことが判明し、修正した
- **優先度見直し(2026-08-02)**: 中期のポジショニング根拠はCFTC公式COTを主系列とする。OANDAは単一ブローカーのリテール顧客比率で、最大1年の返却履歴も後知恵混入を避けられないため、COTの代替・検証根拠・採用条件には使わない。#62はCOTで固定した仮説に対する短期文脈の補助比較が必要になった場合だけ再開する

### #63 COT Crowd-Unwind Proxy(前向き研究, 2026-08-02)

- **問い**: CFTC TFFのLeveraged Moneyが対象通貨方向で3年percentile 90以上のnet OI比率へ偏った後に、直前20確定日足の安値を終値で下抜けた局面は、ポジション解消を伴う下方向の継続を示すか。percentile 10以下と20日高値上抜けは対称なshort-unwind仮説とする。対象はまず`OANDA:EURUSD`と`OANDA:USDJPY`の日足のみ
- **非主張**: COTは週次・遅延した先物ポジショニングであり、pending buy/sell order、stop-lossの価格、注文執行、主体の個別行動を含まない。20日高安の抜けはstop集中の観測ではなく、片側集中の解消が起きうる価格構造proxyである。条件名も`crowded_*_unwind_proxy`とし、stop hunt・強制清算・機関注文とは表記しない
- **point-in-time**: `available_at`がlocal first-seenとして観測された最新COTだけをライブ文脈に使う。既存250週は2026年7月に一括first-seenされたため、過去時点の利用可能性を証明せず、歴史バックテスト・候補採用・OOS根拠には使わない。週次の前向き収集から新規signalを記録し、十分なsignal数が貯まるまで評価値を出さない
- **初期実装(2026-08-02)**: COT内部読み出し上限を250週へ拡張し、`get_cot_crowding_unwind_context`を追加した。active chartのexact `EURUSD`/`USDJPY`・`1D`を拘束し、3年percentileと20日support/resistance、終値breakを構造化して返す。candidateは常にfalseで、Bar Replayを拒否する。前向きhorizon、同一regime対照、empirical null、OOSは未実装であり、現段階のcontextを売買判断や成績主張へ昇格させない

### #99 外生情報・週次フローによる新規手法探索(優先度: 高, 2026-08-08、番号は2026-09-20に#79から訂正)

- **背景**: #77/#78を含む短期Price Action、追加のセッション条件、VP proxyの価格反応は、固定契約・同一regime対照・経験的ヌルの下で候補へ進める根拠を残していない。価格足だけから派生する条件を増やして再開せず、価格形成の外側にある、時刻が固定された情報と低頻度ポジショニングへ探索空間を移す
- **優先1: マクロ・サプライズ後の方向性ドリフト**: 既存のM15 macro event studyでNFP/FOMCは反応**量**の評価を次段階へ進めたが、方向シグナルはまだ存在しない。発表時点で利用可能だった市場予想値、actual、revision、release timestamp、取得時刻・raw hashをfirst-seen契約で保存し、`surprise = actual - consensus`の符号を事前固定して、CPI/NFP/FOMCを混合せず別母集団として検証する。USD直結のEURUSD/USDJPY/GBPUSD、金(XAUUSD)、非USD対照のEURGBP/AUDNZDを同じ発表時刻・同じ手続きで比較し、対照まで同方向へ反応するなら指標固有の根拠と扱わない。M15のアンカーは発表時刻ちょうどに開始する確定バー、horizonは15分/30分/60分/120分/240分を事前固定する。市場予想のpoint-in-time証跡が整うまでは、既存の反応量結果を方向性・売買候補へ昇格させない
- **優先2: COT crowding change × price nonconfirmation**: #63の単発のabsolute percentile breakout contextをそのまま逆張り候補にしない。TFF Leveraged Moneyの対象通貨方向net OI ratioが極値にあること、直近4週の偏り変化が同方向へ加速していること、spotが同方向の20日breakoutを終値で確認できない、または反対方向へ戻ることを、週次で1つの新規仮説として固定する。COTのreport dateではなくlocal first-seenで記録した`available_at`以後だけを使い、週次の前向きsignal台帳、固定horizon、無条件かつ同一regime対照、経験的ヌル、OOSを必要条件にする。COTは公開先物ポジショニングであって注文板・stop-loss・大口個別注文の観測ではないため、名称と解釈は`crowding_unwind_proxy`に留める
- **優先3: 金融政策乖離の転換イベント**: #47の静的carry主検定はfirst-seen収集を継続し、最初の報告可能時点まで待機する。これとは別契約で、政策金利差または短期金利差の**変化**と、政策決定の利用可能時点以後のFX反応を研究する。予想済みの利上げ・利下げを後知恵でシグナル化しないため、開始前に市場予想または短期金利の高頻度変化をsurprise proxyとして保存できるかを調査する。実現できなければ記述研究に留め、carry主検定と混ぜない
- **優先4: XAUUSD price × futures open-interest phase**: CME Daily Bulletinのfirst-seen OIを用い、価格上昇/下落とOI増加/減少の4局面を日足または4時間足で固定して研究する。これはFX短期形状の代替ではなく、金先物の参加増減を表す低頻度proxyである。限月ロール、速報/確報vintage、OI公表時刻、spotと先物のbasis差を出力へ残し、単独の説明的相関を候補化しない
- **明示的に優先しないもの**: 裸のM15/M60ローソク足形状、閾値やセッションの追加探索、未校正のlead-lag、VP/CVDを真のorder flowとみなす手法。#77/#78の再現性監査は研究の再開理由ではなく、既存結論の監査証跡として完結させる
- **着手順**: (1) macro consensus/surpriseの長期・point-in-timeデータ契約とcoverage preflight、(2) NFP/FOMCを別々に方向別・対照付きで事前登録、(3) COT週次変化×非追随の前向きsignal台帳と候補契約、(4) CME OI 4局面のデータ契約。この順序では、各段階で候補が出なくても次の閾値を探索して救済しない
- **macro surprise evidence契約の実装(2026-08-09)**: `macroSurpriseEvidence.ts`はCPI=all-items前年比、NFP=total nonfarm payroll change(千人)、FOMC=FF target range midpointという**各種別1指標**だけを受理する。consensusはrelease instantより厳密に前、actualはreleaseから15分以内に、ストア自身が刻むlocal `first_seen_at`で観測されなければならない。呼出側が過去の`observed_at`を渡せないため、後から得たconsensus履歴を前向き証拠へ偽装できない。値はsource ID/HTTPS URL/raw SHA-256と不可分で、raw bytesをowner-only archiveへ保存できた場合だけ正規化値を追記する。実績−予想は同一固定単位でだけ計算する。**予想ベンダー取得器・定期収集・coverage preflightは未実装**であり、保存済みの歴史的イベントや手入力値をこのストアへbackfillしない。次段階は利用規約を満たす予想sourceを選定し、発表前snapshotと公式release document parserをこの契約へ接続すること
- **Trading Economics consensus snapshot取得器(実装, 2026-08-09)**: `collect:macro-consensus`はTrading Economics calendarの`Forecast`だけを、公式artifactに保存された将来release時刻と、設定で固定した`CalendarId`・単位の三重一致で収集する。応答に`Actual`が既にある行、時刻不一致・重複・単位不一致は保存しない。keyは`TRADINGVIEW_MCP_TRADING_ECONOMICS_API_KEY`だけから読み、mapping JSONはkeyを持たず、成果物へはqueryを除いたcanonical source URLだけを保存する。**calendar IDは推測しない**ため、利用開始前にライセンス済みAPIでCPI/NFP/FOMC各ID・UTC時刻・単位を一度実測し、private mapping JSONへ固定する必要がある。現時点でactualの公式document parser、定期起動、coverage preflightは未実装であり、方向別studyはまだ開始しない
- **公式actual取得器(実装, 2026-08-09)**: `collect:macro-actual`は、3つの公式event artifact内で発表時刻から15分以内のeventだけを対象に、BLS/Fedのsource documentをmanual redirect・host照合・8MiB上限付きで取得する。CPIはall-items前年比、NFPはtotal nonfarm payroll changeを**千人へ換算**、FOMCは明示target rangeのmidpointだけを抽出する。本文が曖昧・単位不明・range逆転なら推測せず失敗する。成功時もsource document rawのowner-only archive保存後にだけactualを追記する。過去のofficial documentを後から取り込む経路はなく、定期起動とcoverage preflightまでは前向き方向studyを開始しない
- **actual source・ロック回復の境界強化(2026-08-09)**: actualはevent種別ごとに固定したsource IDとBLS/Fedの**完全な公式document URL**だけを受理し、artifactが別host/pathを指す場合は外部fetch前に拒否する。first-seen storeのlockは、所有者専用のregular fileであり、inode/mtime照合後も60秒超のものだけを回収する。クラッシュ後にactual capture windowが恒久停止することを避けつつ、別プロセスのlockを削除しない。任意source、偽artifact、stale lockをそれぞれ回帰テストで固定した
- **forward coverage・定期収集例(実装, 2026-08-09)**: `coverage:macro-surprise`は3種のofficial artifactとfirst-seen記録を照合し、収集開始前のreleaseを欠損と混同せず、開始後のconsensus/actual取り逃しだけをblockerとして数える。artifactが更新されずpastになった`scheduled_future_releases`も同じ母集団へ残すため、更新遅延がcapture欠損を隠さない。actualは15分windowのため5分間隔、consensusとcoverageは日次のlaunchd例を分離して示す。calendar mapping/API key/年次artifact集合を実測・設定するまでは、方向性studyを開始しない
- **凍結: Trading Economics consensus前提のforward macro surprise (2026-08-09)**: 利用可能時点を証明できるconsensus snapshotには有償APIが必要であり、現時点では費用を負担しない。`TRADINGVIEW_MCP_TRADING_ECONOMICS_API_KEY`、private mapping、macro consensus/actual/coverageのlaunchdジョブは設定しない。したがって本系統は`not_collecting_no_forward_evidence`のまま、方向性study・候補化・OOS根拠へ進めない。公式release artifact、first-seen契約、parser、coverage実装は保全する。将来コスト・ライセンス条件が変わる場合だけ、CalendarId・UTC時刻・単位を実測してから**新しい収集開始日以後だけ**再開する

### #81 4本足トラップの再現検証(結論: 再現せず, 2026-08-09)

`src/priceActionTrapReproduction.ts` に凍結契約として実装。M15・8銘柄(EURUSD, USDJPY, GBPUSD,
EURGBP, AUDNZD, XAUUSD, EURJPY, GBPJPY)、内包足→片側フェイクブレイク→即時包み足の4本構造。

**結果: 11,105イベント、観測 -0.161bps、経験的ヌル中央値 -0.004bps、p = 0.9068。再現しない。**
主horizon t+4 での符号付き平均がヌルのほぼ中央に乗っており、方向性の優位は検出されなかった。

限界として成果物に記録済み:

- iid正規区間は記述のみ。前向き窓は重複しており区間は実際より狭い
- プラセボセルは時刻スロットと曜日で一致させるが**銘柄では一致させない**。XAUUSD は最も静かな
  クロスの約2.4倍動く(8.91 対 3.67 bps)。ただし実測ではイベント構成比とバー構成比が全銘柄で
  1ポイント以内に一致しており、このパネルでは効いていない
- プールは pin/engulfing/sweep を全て除外するため、比較対象は「無形の足」であって「トラップを
  完成させない包み足」ではない。トラップの4本目は構造上つねに包み足なので、この帰無仮説は
  構造と包み足を分離できない(両者まとめて保守的に扱うのみ)

### #82 クロスアセット同時ショック分類器(構想: 事前登録前, 2026-08-09)

- **目的**: 単一FXペアのローソク足形状からの予測を再開せず、急変後にドル・金利・金がどこまで同時に再価格付けしているかを分類する。これは発火前の方向予測ではなく、観測済みショックの`continuation`/`failed_impulse`/`cross_asset_conflict`の識別器として始める
- **最小母集団**: EURUSD・USDJPY、DXY、米2年または10年金利、XAUUSD。M5またはM15で、各系列の確定バー・timestamp連続性・point-in-time sourceを固定する。急変の判定は同時刻・同曜日の分布に対する異常リターンで定義し、単純ATR閾値の後付け探索をしない
- **測定順**: (1) price/yield/DXY/XAUの同方向・逆方向・単独の状態ラベルを、値動きを見ずに固定、(2) 15/30/60/120分の持続率・MFE/MAEを状態別に記述、(3) 同一時刻・同一regimeの無条件対照、曜日・セッション一致プラセボ、経験的ヌル、未使用期間を通す。どれかが不足ならcandidate化しない
- **利用可能なflow proxyの境界**: Exocharts/Bookmapの表示は、接続した取引所・データフィードのDOM/MBO/約定情報としては有用になり得る。ただしFX spotはOTC分散市場であり、いずれも市場全体のspot order flow、pending stop、機関投資家の注文を観測しない。採用する場合はCME通貨先物(例: 6E/6J)またはCOMEX金先物の**単一集中市場proxy**として、spotとのbasis・時差・feed名・depth種別(MBO/価格帯depth)を証跡に残す。暗号資産中心のExochartsをFX spot proxyへ転用しない
- **着手条件**: 現在のTradingView基盤で確定バーを十分量・同時に取得できるかをpreflightする。Bookmap/Exochartsの有償feed・API/履歴exportの利用規約、timestamp精度、利用可能なdepth履歴を確認できない限り、画面の目視を研究証拠やMCP入力にしない
- **実機preflight (2026-08-09)**: EURUSD M15とDXY・US10Y・XAUUSDを、各1,000本の追加履歴ロード後に検査。各系列1,200本、厳密一致の確定バーは1,056本で最低500本を満たした。DXY 65本・US10Y 124本・XAUUSD 48本のFX時刻に未一致があり、共通列には12の非連続区間がある。これは補完しない。後続の状態別評価は、各イベントの必要ホライズンが同一の連続区間に収まる場合だけ測定する
- **状態分類契約 v1 (2026-08-09, 実データ適用前に凍結)**: 各確定M5/M15バーのリターンを、同じUTC曜日・同じ時刻スロットにおける直近12週の確定リターンRMSで割る。対象FXの絶対scoreが2.5以上のときだけ状態を付与する。EURUSDはDXY/US10Yを逆、XAUUSDを同方向、USDJPYはDXY/US10Yを同、XAUUSDを逆のproxyとして扱う。文脈側も絶対score 2.5以上で、矛盾が1つでもあれば`cross_asset_conflict`、矛盾なしで確認が2つ以上なら`cross_asset_confirmed`、1つなら`partial_confirmation`、0なら`target_only`。これは観測済みの状態であり、継続・反転など将来結果をラベルへ混入させない。欠損区間をまたぐリターン、基準不足、ゼロRMSは評価不能のままとする
- **実装 (2026-08-09)**: `classify_cross_asset_shocks` はpreflightと同じ厳密時刻結合・補助チャート復元を共用し、分類済み状態だけを返す。M15/M5の12週基準に必要な履歴は、TradingViewの1回5,000本制約に合わせて明示指定分を分割ロードする。実データで状態件数を見た後に初めて、別の凍結契約として15/30/60/120分の結果を測る
- **実機状態測定 (2026-08-09, EURUSD M15)**: 単一実行で各系列へ12,000本のロードを要求し、共通確定バー9,125本(2026-03-01〜08-07)、連続リターン8,976本を得た。12週基準不足5,000本を除いた後、状態は`cross_asset_confirmed` 35、`partial_confirmation` 61、`target_only` 18、`cross_asset_conflict` 3、非shock 3,859。これは頻度のみで優位性を意味しない。補助チャートの履歴は銘柄切替をまたいで蓄積しない実機挙動を確認したため、必要履歴は必ず同一の収集実行内で全量ロードする
- **結果契約 v1 (2026-08-09, 実データ適用前に凍結)**: 状態バー終値を参照価格とし、発生時のFXショック方向へ1/2/4/8本(15/30/60/120分)先の方向性リターン、MFE、MAEを測る。未来側も厳密一致した共通列の連続バーに限る。最大8本の評価窓内で後発した状態は除外する。状態ごとの最小イベント数は20。区間は記述的で、イベント依存・複数比較を調整しないためcandidate化や採用判断に使わない
- **実機結果測定 (2026-08-09, EURUSD M15)**: 117状態のうち、8本窓の後発36件を除外して81イベントを評価した。最小20件を満たすのは`cross_asset_confirmed` 22件と`partial_confirmation` 41件のみ。完全確認の方向別平均リターンは15/30/60/120分で-1.81/-2.91/+0.06/+3.49 bps、部分確認は+0.08/+0.10/-0.50/-0.39 bpsで、全ての95%記述区間がゼロを含む。`target_only` 16件、`cross_asset_conflict` 2件は最小件数未達であり、数値比較や候補化をしない。したがってv1は持続優位を示さず、次段階の同時刻・同一regime対照、曜日・セッション一致プラセボ、経験的ヌルには進まない

### #83 Bookmap flow-to-price 結合 preflight (契約 v1, 2026-08-10)

- **目的と境界**: Bookmap Collector の CME 通貨先物イベントを、EURUSD の spot 市場全体の order flow と呼ばず、`6E` の単一集中市場 proxy としてのみ扱う。最初の実装は候補・売買判断・将来リターンを一切出さず、価格との結合に必要な証跡・時計・coverage だけを確認する
- **時計**: Bookmap の `bookmap_time_ns` は `TimeListener` の直近値であり、イベント個別の exchange timestamp ではない。さらに旧 Collector v1.0 の JSON number は JavaScript で精度を検証できない。したがって結合時計は Collector が実際に受け取った canonical ISO `received_at` とする。v1.1 は 64bit Bookmap timestamp を decimal string として保存するが、結合には使わない
- **結合規則**: M1 は60秒、M5は300秒の UTC receipt interval `[T,T+Δ)` に depth/BBO/trade 更新数を集約する。特徴量は interval end で初めて利用可能とし、その end 時刻と**厳密一致**する確定EURUSDバーにのみ対応付ける。前方補完・近傍時刻への丸めはしない。将来の outcome 評価を行う場合も、この observation から最低1本遅らせる
- **初期特徴量**: depth更新数、BBO更新数、trade数だけを品質確認対象とする。aggressor が全件既知の場合だけ buy/sell size と trade delta を計算し、`unknown` を売買いずれにも補完しない。板残高/imbalance は `snapshot_end` が記録された session に限るが、v1では未実装
- **必要証跡**: Collector schema version、CME symbol/exchange、full-depth/MBO/crypto/OTC/delay metadata、sessionの開始/終了receipt時刻、event counts、snapshot完了を返す。crypto、full depth未確認、snapshot未完了、trade未取得、旧時刻精度、必要interval不足は `partial` とし、研究候補化を拒む

### #84 Bookmap display-only flow research (構想: 事前実装検証, 2026-08-11)

- **契約境界**: BookmapData realtime は市場データ、派生値、外部シグナルをアプリ外へ露出するcustom add-onを現時点で許可しない。JSONL Collectorは遅延BookmapData／Replay専用とする。realtime add-onはBookmapのチャートまたはindicator paneへの描画だけで完結し、ファイル、ネットワーク、MCP、外部通知、clipboardへの出力を一切行わない。BookmapのDeveloper Agreement、`@UnrestrictedData`、一意なJAR名、サーバー側承認を得た**別JAR**としてのみ作る
- **研究の往復**: 遅延／ReplayでCollectorの監査可能な観察から条件・閾値・除外規則を固定し、そのロジックだけをdisplay-only add-onへ移す。realtimeの表示結果は外へ回収せず、次の変更候補は再び遅延／Replayで検証する
- **実装と実測 (2026-08-15、[[#85]])**: `FlowSignalDisplay` として実装した。ファイル・ソケット・クリップボード・プロセスAPIへの参照が無いことを定数プールで検査し、JARにはCollectorもResearchも同梱しない。ただし**保護対象の銘柄では、この出力ゼロのモジュールも拒否された**。本項が前提していた「アプリ外へ出さなければrealtimeで動く」という想定は、そのままでは成立しない。`@UnrestrictedData` とサーバー側承認という本項の残りの条件が、実際には必須である可能性が高い
- **v1対象: trade-flow pressure / CVD**: known aggressor tradeだけを一定セッションで累積し、unknown aggressorが混じる区間は値を更新せず`unavailable`として描画する。aggressorのbuy/sell極性は、BookmapのReplayでbubble表示と突合してから固定する。これは成行約定方向の集計であり、spot FX全体の売買圧力ではない
- **v1対象: possible absorption**: price levelでknown aggressor tradeが短い**約定数窓**の間に閾値以上積み上がり、同価格近傍のaggregate depthが枯渇しない場合に表示する。depth/BBO callbackはこの窓を進めない。窓切れ、価格帯の消滅、または観測できる板の再補充で新しいepisodeとして再アームする。`absorption`や機関投資家の存在を断定せず、表示名は`possible_passive_absorption`とする。初期snapshot完了前、unknown aggressor、depth欠損では表示しない
- **v1対象: possible liquidity withdrawal**: BBOまたは近傍価格帯のaggregate depthが減少し、その後の短い**約定数窓**で同方向のknown tradeが続くときに表示する。depth/BBO callbackはこの窓を進めない。cancel/replenishは観測するが、意図・不正行為・spoofingを推定しない。表示名は`possible_liquidity_withdrawal`とする
- **v1対象: trade sweep**: 既知方向のtradeが短いcallback窓で連続し、複数price levelを単調に通過した場合に`trade_sweep`を表示する。これは約定の価格通過を表すだけで、stop-loss clusterや大口の意図は主張しない
- **v1対象外: iceberg / stop hunting / spoofing**: price-level aggregate depthだけでは注文ID単位のreplenishmentを識別できず、icebergの断定はしない。MBO listenerが利用可能でも、MBO callbackのReplay検証と別の固定契約なしには対象に加えない。stopの所在とspoofingの意図はデータから直接観測できない
- **実装順**: (1) delayed/Replay専用の純粋なsignal engineを作り、callback順・snapshot・unknown trade・session resetをunit testで固定、(2) Bookmap内indicator描画を付け、Replayで表示の意味を人手照合、(3) Bookmapのrealtime approvalを得た後だけ、同一ロジックを外部I/Oなしの一意JARへパッケージする。価格結果との統計評価はCollector側の遅延／Replay研究でのみ行う
- **チャートマーカー契約 v1 (2026-08-13、同日訂正)**: delayed/Replay研究JARで`FlowSignalEngine`が返したものと同じ単一シグナルを、Bookmap PRIMARY indicatorの時刻・価格座標へ表示する。初版は全種別の`direction`を価格含意と誤読して`FLOW BUY/SELL`へ写したため撤回した。訂正版は、sweepだけを観測された攻撃側として緑の`BUY SWEEP`／赤の`SELL SWEEP`とする。absorptionは攻撃側が受け止められた観測なので、中立色の`BUY ABSORBED`／`SELL ABSORBED`と`POSSIBLE ABSORPTION`を表示し、反対方向の予測へ変換しない。withdrawalは中立色の`ASK WITHDRAWAL`／`BID WITHDRAWAL`と`POSSIBLE`を表示する。いずれも売買推奨・注文・約定を意味しない。マーカー価格はBookmapの整数price levelを使い、Replay時計は既存どおり`TimeListener`値を使う。JSONL記録の成否は表示可否へ影響させず、表示の成否も研究証跡を書き換えない
- **表示の安全境界**: 設定はBookmapが許可する`Boolean`の`Show chart markers`とし、既定は有効。無効時はJSONL記録だけを継続する。マーカーは外部通知、clipboard、ネットワーク、MCP、注文APIを呼ばない。リアルタイム承認版へ移すときは同じ純粋engineと表示部だけを別の`@UnrestrictedData` JARへ含め、writer・出力ディレクトリ・Collectorクラスを含めない。Bookmapサーバー承認前にrealtimeへ導入しない
- **検証条件**: SDKなしCIでも、種別ごとの観測意味、表示文言、方向色を使う範囲、中立色、上下オフセットを純粋Java unit testで固定する。SDKありビルドではPRIMARY indicator登録とシグナル発火時の`addIcon`接続を確認し、最後にReplayで同一記録と同一時刻・価格へ1個だけ表示されることを目視確認する。アイコンは価格・時刻座標であり画面固定座標ではないため、ズームやスクロールで位置が変わることを許容する
- **実装 (2026-08-13)**: delayed/Replay研究JARへSDK-freeの`FlowSignalMarker`とPRIMARY indicator接続を追加した。初版v1.1の吸収表示は攻撃側を価格含意へ誤変換したため使用禁止とし、観測事実表示へ直したv1.2へ更新した。種別別の意味・文言・色・上下位置、同一callbackで1個だけの描画、設定OFF時の証跡継続、描画例外時の証跡継続をunit testで固定し、旧v1.0/v1.1 JARはビルド時に削除する。`npm test`とSDKありJava 4スイートは通過。残る作業はBookmap Replayでの実表示位置・可読性・JSONLとの1対1対応の目視確認であり、realtime display-only JARの作成・承認は未着手
- **表示レーン訂正 (2026-08-13)**: 方向中立のabsorptionとwithdrawalをともに上側へ置く方針は維持するが、初版はsell sweepを含む3種が同じ`-46px`で重なり得た。v1.2ではbuy sweepを`+8px`、sell sweepを`-46px`、absorptionを`-88px`、withdrawalを`-130px`の別レーンへ固定した。同種のシグナルがほぼ同時刻・同価格で再発した場合の重なりは残余の表示制約とし、観測を間引いて解消しない
- **実機E2E (2026-08-13)**: delayed BookmapDataのM6Eチャートでv1.2を確認し、中立色の`BID WITHDRAWAL`／`ASK WITHDRAWAL`、`POSSIBLE`副表示、上側withdrawalレーンへの描画が契約どおり動作した。同時に、同種withdrawalが近い時刻・価格で連続すると同一レーン上で重なる残余制約も再現した。研究JSONLは間引かず、将来の表示改善を行う場合は証跡と独立した表示専用cooldown／集約として別契約にする

### #86 重複する前向き窓へiid区間を当てている件(留保として記録, 2026-08-13、番号は2026-08-15に#84から訂正)

- **内容**: price action 系(#77〜#80)および event study 群が報告する方向調整returnの95%区間は、iid正規近似である。しかしイベント間隔はhorizonより短くなり得るため、**前向き窓は重なる**。重なった観測は独立ではないので、報告している区間は**本来より狭い**
- **結論への影響はない**: これまでの判定はすべて「区間がゼロを跨ぐ→採用しない」である。区間を正しく広げても**跨いだままになる**ため、既存の結論は一つも覆らない。#81(4本足トラップ, p=0.9068)のように経験的ヌルで判定したものは、そもそもiid仮定に依存していない
- **効くのは正の結果が出たときだけである**: 区間がゼロを外れる候補が現れた時点で、この補正なしに採用してはならない。系列依存を扱う手段は既にこのリポジトリにある(`sessionAuctionStudy` の層別ブートストラップ、`featureOutcomeRelationships` の循環移動ブロック・ヌルとNewey-West、`macroEventResponse` のプラセボ抽選)。新規実装ではなく既存手段の適用で足りる
- **いま直さない理由**: 直しても現在の結論は変わらず、変えるのは将来の候補の採否だけである。候補が出るまで留保として置き、出た時点で該当契約に補正を組み込む。#81 は既に `iid_normal_intervals_are_descriptive_only` を成果物の limitations に記録済みである。#83 は coverage と証跡だけを返し**収益率を一つも計算しない**ため、そもそも該当しない

### #85 Bookmap API保護の境界を切り分けた(結論: モジュール自体が境界, 2026-08-14)

- **事象**: 銘柄を Trading モードにした時点で、`FlowCollector` と `FlowSignalResearch` の両方が "Most of the API modules are not allowed for this instrument" で拒否された。Bookmap の javadoc に機序が明記されている — `InstrumentInfo.isApiProtected` は「遅延データ銘柄に制限を適用するため」のフラグで、`UnrestrictedData` は「データ制限を解除する例外」である
- **切り分け**: 既存2モジュールはどちらも JSONL を書くため、「出力するモジュールが止まる」のか「サードパーティのモジュールが一律止まる」のかを区別できなかった。そこで**何も保存しないモジュール**(`FlowSignalDisplay`、ファイル・ソケット・クリップボード・プロセスAPIへの参照が無いことを定数プールで検査)を作り、同じ銘柄に付けた
- **結論**: **同じく拒否された。境界はモジュール自体であり、出力ではない。** アドオン側で何を我慢しても保護対象の銘柄では動かない
- **否定された仮説3つ**: JAR ファイル名の変更(v1_0→v1_2)、Indicator API の使用、外部出力の有無。いずれも原因ではなかった
- **残る道**: `@UnrestrictedData` と Bookmap の承認を得るか、保護対象の銘柄でアドオンを使わないか。前者は Developer Agreement を要し、承認なしに自分で注釈を付けるのは例外の目的から外れる
- **実務上の影響は限定的**: Trading を有効にしていない遅延銘柄では3モジュールとも動く。閾値決定と episode の作業はそのまま継続できる
- **未解決**: ライセンスされたフィードをディスクに記録してよいかは購読条件の問題であり、この切り分けでは答えが出ない

### #87 リポジトリ全体の脆弱性チェック(結論: 3件修正+依存更新, 2026-09-05)

- **範囲**: 差分ではなくツリー全体。依存関係、CDP トランスポート、`Runtime.evaluate` の全27呼び出し、外向き fetch の全13経路、ファイル境界、秘密情報の取り扱い
- **A. デバッガソケットの宛先が未検証だった(Medium, 修正済み)**: security-review #3 は**ページ URL** の検証を固めたが、その直後に開くソケットは別のアドレスであり、誰も見ていなかった。`/json` が本物の `https://www.tradingview.com/chart/...` を返しつつ `webSocketDebuggerUrl` を任意のホストへ向けると、`connect()` はそこへ繋いだ。**PoC で実証済み** — クライアントは攻撃者が指定したリスナーへ接続した。Pine ソースやアラートのペイロードを含む送信内容がマシン外へ出るため、#1 で受容した「ローカルプロセスは既にセッションを掌握している」モデルには収まらない。むしろ運用ルール「使う時だけデバッグポートを開く」を突く — **ポートが閉じている時間帯こそ、他プロセスが先に掴める**。`assertDebuggerWebSocketUrl` で接続前に `ws:`/`wss:` と host:port 一致を要求(loopback 3表記のみ相互許容)
- **B. パースできない CDP フレームでプロセスが死んだ(Medium, 修正済み)**: `ws` の message ハンドラは同期なので、内部の `JSON.parse` の throw は未処理リスナー例外になり、`uncaughtException` ハンドラはリポジトリ内に一つも無い。ピアからの不正フレーム1つでサーバーが終了した。`src/` の `JSON.parse` 30箇所のうち、try でも await 経路でもなかったのはここだけである
- **C. `redactSecrets` が二次オーダーだった(Medium, 修正済み)**: `://` 前の `[\w+.-]*` が、スキームでなかった文字ごとに残り全体を走査していた。**実測 40 KB=2.9秒、80 KB=11.7秒、200 KB=72秒**。この関数は**全ツールエラー**(`errorResult`)と全ページ例外を通るため、長いメッセージ一つで Node の単一スレッドが凍る。ページが自分の例外文字列を選べる時点で成立し、A があれば不正ピアから直接届く。`{0,64}` で走査を打ち切り(**200 KB が 112ms**)、出力も 4096 字で切る。**redact してから切る**順序 — 先に切ると秘密が切断点をまたいだとき接頭辞が残る
- **D. 依存(修正済み)**: `fast-uri` 3.1.5(high, SSRF・host confusion)と `qs` 6.15.3(moderate)。`npm audit fix` で 3.1.7 / 6.16.0 へ。`package.json` は無変更
- **変異検証**: 5つの欠陥を `build/` へ戻し、全てテストが落ちることを確認した(`npm test` は `pretest` で再ビルドして変異を消すため `node --test` を直接使用)。C の時間テストは**修正後112ms / 欠陥時71,981ms** と650倍の余裕がある
- **既存レビューの穴として学んだこと**: #3 は「ページ URL の検証」で止まり、その先の接続を見ていなかった。#5 はページ由来文字列をプロンプトインジェクションの面だけで Low と評価し、**同じ入力の DoS の面**を見ていなかった。#4 の「`npm audit`: zero」は表に残ったまま陳腐化し、今回まで誰も突き合わせていない
- **健全だった箇所**: `Runtime.evaluate` の27箇所は全て `JSON.stringify` または整数検証後の数値のみを埋め込む。`eval`・`new Function`・子プロセス呼び出しは `src/` に一つも無い。外向き fetch はホスト固定・`redirect: "manual"`・`assertExpectedResponseHost`・バイト上限。MCP ツール入力に URL やパスを取るものは無い。ディレクトリ `0o700` / ファイル `0o600`、入力由来のパス結合1箇所は basename 許可リスト+`lstat` シンボリックリンク拒否+サイズ上限で守られている
- **残: Fed 声明パーサーの二次バックトラック**(`officialMacroActualSources.ts:65`、64 KB で4.0秒、上限8 MB)。federalreserve.gov の TLS 応答が前提で、影響も収集 CLI 止まりのため受容とした。同じ `{0,n}` 化で潰せるが、対象パターンが5本あり回帰リスクの方が大きい
- **解消: `docs/launchd/*.example` の実パス ✅ (2026-10-02)**: ユーザー名・nodenv のバージョン・ディレクトリ構成を、`/ABSOLUTE/PATH/TO/node`・`/ABSOLUTE/PATH/TO/node_modules`・`/ABSOLUTE/PATH/TO/TradingView-MCP`・`YOUR_USERNAME` のプレースホルダーに置き換え、各ファイルと README に埋め方を書いた(launchd は `~` も環境変数も展開しない)。テストで実パスの再混入を防ぐ。古いパスは git 履歴に残る。インストール済みの LaunchAgents に `Documents/GitHub/...` を参照するものはもう無く(2026-10-02 時点、現在のチェックアウトかグローバルモジュールを参照)、以前の「コレクター停止の原因」という記述は当てはまらなくなった
- **hono の床固定(2026-09-11、0.1.12 で配布)**: GHSA-gqvv-2mrq-wpjv / GHSA-g6gw-c38x-mqfc / GHSA-crvj-82cr-hjcx(いずれも `< 4.13.5` が対象)。0.1.11 では lockfile を 4.13.7 へ上げただけで、SDK の範囲 `^4.11.4` を再解決すれば床を割れた。`overrides` に `hono ^4.13.5` と `@hono/node-server ^2.0.11` を置き、`test/unit/dependencyPolicy.test.mjs` が override の床を読んで lockfile の解決版がそれを下回れば落ちる。hono は streamable HTTP トランスポート経由でしか読み込まれず本サーバーは使っていないが、監査が拒否する lockfile を配布しないための措置。Dependabot の3件は push 後24分で fixed になった。
- **fast-uri・ip-address の床固定(2026-10-04、0.1.25 で配布)**: Dependabot の5件(いずれも medium、MCP SDK 経由の推移依存)。fast-uri `< 3.1.8`(ajv 経由、範囲 `^3.0.1`)は百分率符号化されたホスト名の大小文字の正規化が一貫しない(GHSA-hrr3-gc8f-f4qj)。ip-address `<= 10.7.0`(express-rate-limit 経由、範囲 `^10.2.0`)はサブネット判定で異なるアドレス族を同じ空間として比較する、入力長に比例する診断文字列を上限なく作る、リンクローカルと NAT64 の範囲を誤分類する(GHSA-j6r3-76f7-8jcv・GHSA-h3mg-xc3c-68pw・GHSA-rpw4-54j3-4h4q・GHSA-2vr4-cq9g-pvrc)。hono と同じく `overrides` に `fast-uri ^3.1.8`・`ip-address ^10.7.1` を置き、lockfile は 3.1.8 と 10.7.3 になった(変わったのはこの2つだけ、`npm audit` は0件)。`test/unit/dependencyPolicy.test.mjs` が床を確かめる。express-rate-limit は SDK の HTTP の認証経路でしか読み込まれず、本サーバー(stdio)のコードはどちらも直接使わない。npm の配布物に lockfile は入らないため、新しく入れる利用者は今でも修正版に解決される。既存の導入は再インストールか更新で上がる。
- **MCP SDK・proxy-addr の床固定(2026-10-07、0.1.28 で配布)**: 0.1.28 のリリースのコミットで CI の `npm audit --audit-level=high` が失敗した(テストは全プラットフォームで通過)。前日に公開された勧告2件: `@modelcontextprotocol/sdk` 1.12.0〜1.30.1(high、OAuth クライアントが MCP サーバーの選んだ認可サーバーへ資格情報を送りうる、GHSA-6qxp-vccf-f47h)と、SDK の express 経由の `proxy-addr` 1.1.0〜2.0.7(critical、IPv4 にマップされた IPv6 の信頼サブネット判定による IP 偽装、GHSA-jqcg-44mw-7w3h)。SDK の下限を `^1.32.1` に上げ(1.29.0→1.32.1)、`overrides` に `proxy-addr ^2.0.8` を加えた。`test/unit/dependencyPolicy.test.mjs` が SDK の下限(1.30.2 以上、lockfile も)と proxy-addr の override の床を確かめる。サーバーは stdio だけを使い、SDK の OAuth クライアントも express も実行時に読み込まないが、公開パッケージを監査する人には勧告が届く。`npm audit` は0件、全テストが通る。
- **@hono/node-server の床固定(2026-11-07、リリース不要)**: CI の `npm audit --audit-level=high` は moderate では落ちないため通り続けていたが、run 42125644170(11-05)と 42334174427(11-07)が1件報告していた。GHSA-rmxm-3fg6-px4f(CVE-2026-118663、CVSS 5.3、2026-10-28 公開、Dependabot #25)。`>= 1.19.10, < 2.1.3` の `serveStatic` は、Hono がルーティング用にデコードしたパスをもう一度デコードするため、細工したリクエストで静的ディレクトリの一部に掛けたミドルウェアを飛ばせる(配信ルートの外へは出ない)。最初の修正版は 2.1.3 で、1.x に修正版は無い。SDK 1.32.1 の範囲 `^1.19.9 || ^2.0.5` は未修正版も修正版も含むので、hono と同じく `overrides` を `^2.0.11` から `^2.1.3` へ上げ、lockfile は 2.0.11 から 2.1.6 になった(変わったのはこの1つだけ。peer `hono ^4 || ^5.0.0-0`・engines `>=20` も現行の範囲に収まる)。`npm audit` は0件、単体テストと `build:package` も通る。`test/unit/dependencyPolicy.test.mjs` が床を確かめ、床を 2.0.11・2.1.2 へ戻す、override を消す、lockfile を戻す変異はいずれも落ちる。SDK が使うのは `server/streamableHttp.js` の `getRequestListener` だけで `serveStatic` は呼ばない。2.1.6 でこの経路に `initialize` を送ると 200 を返した。本サーバーが読み込む `server/mcp.js`・`server/stdio.js` の経路では hono 系のモジュールは1つも解決されない(同じ計測で HTTP 経路は3つ)。公開パッケージの依存ツリーに影響は無い: `overrides` は依存先として入れた利用者には効かず lockfile も配布物に入らないが、公開中の 0.1.45 を新規に解決すると SDK の範囲から 2.1.6 が選ばれ、`npm audit` は0件だった。今回の変更で利用者の解決結果は変わらないのでリリースは不要で、次の通常リリースに含まれれば足りる。2.1.3 の公開(2026-09-29)より前に解決した導入には未修正版が残りうるが、stdio の起動経路では読み込まれない。
- **hono・fast-xml-parser の床固定(2026-11-14、リリース不要)**: OSV と `npm audit` が6件を報告(high 以上は0件で、CI の `--audit-level=high` は通過)。hono 4.13.13(MCP SDK 経由)の5件は、`csrf()` が hyperlink auditing(`text/ping`)の要求を検査しない(GHSA-46wx-v44x-9hh2)、`validator('form')` が余分な引数付きの `multipart/form-data` を検証しない(GHSA-4h7h-rv7c-7m2v)、`mount()` がマウント内に掛けたミドルウェアを飛ばすパスを渡す(GHSA-4m76-xfj5-7975)、RegExpRouter が一部のルート構成と符号化した改行を含むパスでワイルドカードのミドルウェアを飛ばす(GHSA-h7mg-cq63-vhpq)、以上 medium と、`css` ヘルパーが分割された閉じタグを逃がさず HTML を注入できる(GHSA-3gg2-335m-rxc6、low)。最初の修正版は 4.13.16。fast-xml-parser 5.10.1(直接依存)は閉じていない stop-node タグの走査が二次オーダーになる(GHSA-474x-hrwr-fgx4、low)で、最初の修正版は 5.12.0。`overrides` の hono を `^4.13.16` へ、依存の fast-xml-parser を `^5.12.0` へ上げた。最新版は公開から日が浅い(fast-xml-parser 5.12.1・fast-xml-builder 1.3.2 は前日、hono 4.13.18 は3日前)ため、lockfile は `npm install --package-lock-only --before=2026-11-04` で最初の修正版に解決した: hono 4.13.16、fast-xml-parser 5.12.0 と、その要求による fast-xml-builder 1.3.1・@nodable/entities 3.1.0・is-unsafe 2.0.3・strnum 2.5.1(ほかの3件は license 欄の追加だけ)。`test/unit/dependencyPolicy.test.mjs` が両方の床と lockfile の版を確かめ、床を 4.13.15・5.11.2 へ戻す変異と lockfile を 4.13.13・5.10.1 へ戻す変異はいずれも落ちる。本サーバーは stdio だけで hono を読み込まず、`src/realYield.ts` の XMLParser は stopNodes を設定しないため、どちらも実行経路には無い。公開中の 0.1.45 の範囲(`fast-xml-parser ^5.10.0`、SDK の `hono ^4.11.4`)も新規の解決では修正版を選ぶのでリリースは不要。手元の node_modules は 11-07 の lockfile 更新が反映されず @hono/node-server 2.0.11 のままだったため、`npm ci --ignore-scripts` で lockfile どおりに入れ直した。更新後の OSV と `npm audit` は0件、`npm audit signatures` は109件すべての署名を確認した。

### #88 ML学習曲線と限定パラメータ探索 (着手, 2026-09-07)

- 最初は学習期間だけを1/3/5年で比較する。M15・既存6銘柄、共通評価期間2024〜2026年上期、年次再学習、既存特徴量・4時間保有・次足始値・コスト2bpsを維持する。学習ラベルの決済時刻は評価開始より厳密に前とし、学習用標本は4時間間隔。バー本数を独立標本数と呼ばない。
- 方向予測とメタラベリングを別々に測る。学習内/評価側のBrier score、定数確率対照、件数、コスト後PF・期待値・年別結果を併記する。既に閲覧した期間なので探索であり、独立OOSや採用根拠とは呼ばない。
- 次段階は時系列の内側検証による限定探索。学習率・葉数・最小葉標本数・正則化・反復数の探索予算を結果を見る前に固定し、外側の同一期間へ適用する。内側の選択を含む監査は未実装。固定台帳の選択監査は再学習を監査していない。
- 研究コード・設定・測定結果はGit対象外の `playbook/` 配下に保存し、公開リポジトリには汎用基盤と本課題のみを残す。凍結済み金M15前向き契約・モデル・期間は変更しない。
- 初段の学習曲線ランナーを実装。サブエージェントの独立レビューでBrier評価母集団の説明不足と終了時のみのコードハッシュを指摘され、4時間アンカー限定の明記・開始時ハッシュと終了時一致検査へ修正した。36テスト通過。期間比較の結果・台帳は非公開研究領域に保存し、限定パラメータ探索とDC変種は未着手。
- 限定パラメータ探索へ着手: 元の3年学習を維持し、方向ML6設定・メタ正則化3設定を、各評価年の直前1年の半年2foldで選ぶ(各内側fitも過去3年)。選択基準は同一4時間アンカーの件数加重Brier、同点は宣言順。外側損益による選択・閾値探索・設定失敗の黙示除外は禁止。既に閲覧済みの履歴なので独立OOSとは呼ばず、固定設定と一次モデル単独も別途評価する。詳細契約・コードは非公開研究領域に保存する。
- 限定探索の実装・測定・照合完了 (2026-09-07): 内側324fit、36選択、外側90レコード。サブエージェントレビューで入力束縛・境界テスト・独立照合の不足を測定前に修正。45テスト、全43,295取引の元価格・費用・標本照合、固定設定15,327取引の前回再現を確認した。結果は非公開 `NESTED_PARAMETERS_REPORT.md` に記録。選択手続きを含むヌル校正と未使用期間は未実施であり、候補ゲートは閉じたまま。凍結済み前向き成果物は不変。

### #89 メタラベリング改善 (構想, 2026-09-07)

- #88の学習期間比較を先行する。その後、一次モデル単独との同一機会集合対照、採用率・除外取引の損益、確率較正、LogisticRegressionの正則化を限定比較する。閾値だけの最適化とモデルの改善を区別する。
- ラベルは一次方向のコスト控除後利益の有無。一次モデル自体を学習型に変更する場合は、メタ学習用の一次予測を時系列out-of-foldで生成し、学習内予測を使わない。特徴量・ラベル・出口変更は別契約とする。
- 内側検証で選択し、探索全体の多重度・選択バイアスと未使用期間を検証するまで候補化しない。凍結済み金M15追試へ合流させない。
- 初段の学習期間比較と正則化3設定の内側選択、一次モデル単独の対照実行は#88で測定済み。占有時間が変わるため対照との差を同一取引の因果効果とは呼ばない。同一機会集合の採用/除外比較、確率較正・追加特徴量は未実装。
- 同一機会集合の比較へ着手 (2026-09-07): 一次モデルの4時間占有を採用/除外/欠測に関係なく固定し、元の3年学習・C=.1・閾値.55だけを適用する。後続シグナルで穴埋めしない別政策として、採用/除外の損益、全完了機会あたり損益、確率の記述的較正を照合する。前回の一次モデル台帳の完全再現を要求し、欠測をゼロ利益へ置換しない。既存のフィルター戦略とは占有が異なるため改善の因果推定とは呼ばず、詳細契約と結果は非公開研究領域に保存する。
- 同一機会比較の実装・測定・独立照合完了 (2026-09-07): 23,266試行機会を照合し、完了17,923取引は一次モデルの前回台帳と完全一致。全体/採用/除外の費用別損益合計、欠測、同一機会母集団のBrier・固定確率binを記録した。独立レビューの証跡・因果性テストの不足を測定前に補正し、63テスト通過。詳細結果はGit対象外の `META_OPPORTUNITY_REPORT.md` へ保存。採用側は少数で、欠測の影響も残るため候補化しない。追加特徴量、確率の再較正、学習選択を含むヌル監査、未使用期間での再現は別の残課題。凍結済み前向き契約は不変。

- 同一機会パラメータ探索へ着手 (2026-09-07): 正則化3値と閾値3値の9設定に限定し、各評価年の直前1年・半年2foldで選択する。各内側fold30件以上の採用と全完了機会あたりnet2bps損益が正であることを要求し、満たさなければ年単位で見送る。内側108fit、外側最大36fit。閾値の引下げを含む新しい探索であり、前回の固定契約を上書きせず未使用OOSとも呼ばない。実装/独立レビュー/テスト後に測定し、詳細はGit対象外。
- 限定チューニングの測定・照合完了 (2026-09-07): 70テスト、内側83,931行/外側46,532行の照合、18選択の別計算、前回固定23,266機会の再現を確認。実行環境版と件数不足/非正損益による見送り理由をレビュー後に追記してから測定した。結果は非公開 `META_TUNING_REPORT.md` へ保存。今回の限定探索から明確な選別改善は認めず、候補ゲートは閉じたまま。期間・閾値を結果後に拡張せず、既存前向き追試は変更しない。

### #90 Directional Change改善 (構想, 2026-09-07)

- DCは現状では学習モデルでなく固定反転閾値のルールであり、学習反復を増やしても変わらない。固定bps対照と、過去データのみで推定してイベント開始時に固定するボラ正規化閾値を別契約で比較する。
- イベント時計のduration/overshoot特徴量はシグナル時点までに確定した値だけを使う。完成後の極値を過去シグナルへ遡及付与しない。ギャップで状態リセット、確認後の次足約定、重複保有排除を維持する。
- 閾値尺度の比較を先行し、保有期間・出口・方向モデルの同時探索を避ける。対照、時間分割、費用、最低件数、探索予算を凍結してから実装・測定する。現時点は未測定。
- 閾値比較v1へ着手 (2026-09-07): 既存20bps再現、共通品質条件の固定20bps/10bps、過去ボラに基づく区間開始時固定閾値の4政策を、既存M15・6銘柄・2024〜2026年上期で比較する。品質/リセット変更と閾値効果を分け、係数や出口は掃引しない。詳細契約・実装は非公開研究領域。テストと独立レビュー後に測定し、前向き契約は変更しない。
- 閾値比較v1の実装・測定・独立照合完了 (2026-09-07): 原本実バイト再検証と必須証跡ハッシュ集合の指摘を測定前に修正し、56テスト通過。別のモーメント計算・first-hit状態再構成で65,206イベントと28,798取引を照合、旧20bpsの6,243取引は前回と完全一致。72年別レコード・24銘柄政策集計を確認した。結果は非公開 `DC_THRESHOLD_REPORT.md` に保存し、候補化しない。係数/出口の追加掃引は行わず、前向き契約は不変。DCのduration/overshoot特徴量の学習利用は未実装で、本比較の完了とは区別する。

### #91 保存済み取引台帳の絞り込み・再集計 (着手, 2026-09-07)

- 登録済み成果物IDから銘柄の包含/除外、売買方向、期間、銘柄/年/月別の再集計を行う。PFは銘柄別PFの平均でなく取引の利益合計/損失合計から再計算する。件数、欠測、費用、単位、時間基準、出自ハッシュを返す。
- 初版は明示的なローカルCLIインポートによる不変台帳と読み取り専用MCP。入力はgross return bps契約に限定し、通貨建てPnLや費用控除済み損益を暗黙変換しない。MCPはパス・コードを受け付けず、チャート・注文に触れない。期間/年/月は決済時刻UTCを基準とし、欠測をゼロ利益にしない。
- 上限、重複ID、非有限値、時刻不整合、ハッシュ不一致、symlinkを拒否する。元の研究コード/台帳は非公開のまま、公開対象は汎用機能のみ。単体・MCP統合テストとサブエージェントレビュー後に利用する。
- 初版実装・検証完了 (2026-09-07): `summarize_backtest_ledger`、不変ハッシュ台帳、確認必須インポートCLI、単位/欠測を保つ集計を追加した。9単体テストとMCP実ストア統合テストを追加し、最終全体944 Nodeテスト・Java各スイートが通過。サブエージェントが指摘したFIFO置換時の停止とnpm bin symlink経由の無実行を修正し、後者は修正前の失敗も確認した。非公開研究台帳で既存集計との一致をMCPインメモリ接続経由で確認済み。README/セキュリティレビュー/入力契約を更新。稼働中MCPへの反映には再起動が必要。cash PnLの変換や任意の研究形式の自動認識は初版に含めない。

- npm 0.1.5配布前検証 (2026-09-07): 全944 Nodeテスト・Java各スイート・raw-to-Javaテスト通過、実行時依存のnpm auditは0件。配布物145ファイルに研究データ/設定/ソースマップがないことを確認。一時環境へのtgzインストール後、bin経由のインポートとstdio MCP集計を検証し、サーバー版0.1.5・102ツール・合成台帳の期待値一致を確認した。デスクトップ側の再接続確認とは別の検証。

### #92 同一取引機会でのフィルター比較 (構想, 2026-09-07)

- primary opportunity IDで採用/除外/見送り/欠測を突合する。占有時間を固定した政策と再エントリー可能な政策を混同せず、全完了機会あたりの損益を併記する。

### #93 実験結果の差分説明 (構想, 2026-09-07)

- 成績変化と取引数・銘柄構成・期間・費用・占有時間の違いを表示する。構成差と同一取引の差を分離し、集計上の関連を因果効果と呼ばない。

### #94 限定チューニングの実行管理 (構想, 2026-09-07)

- 既存walk-forward/一括バックテストを拡張し、探索範囲、内側fold、選択基準、試行数、見送り理由、チェックポイントを固定保存する。失敗した設定を黙って除外せず、外側成績で選択しない。

### #95 検証証跡の一括チェック (構想, 2026-09-07)

- データ/コード/契約/実行環境版の一致と前回台帳の再現を確認する。内容の整合性と情報源の真正性を区別し、ハッシュ一致だけで統計的妥当性や採用可否を認定しない。

### #96 Sweep後の板回復と同一機会対照 (研究着手, 2026-09-07)

- 既存の6E Sweep検出器を共用し、確認後の同じ気配・占有時間で無条件/条件適合/除外を比較する開発研究に着手。条件確認前の価格への遡及エントリー、欠測depthのゼロ扱い、フィルターで空いた枠への置換エントリーを禁止する。
- 新手法の条件・コード・結果はGit対象外の `playbook/6e-refill-study/` に隔離する。公開対象は必要になった汎用MCP機能のみ。既存JAR・凍結済み研究・候補ゲートは変更しない。
- 巨大/追記中の生データは既存リプレイ上限を緩めず、上限付きの固定prefix証跡として明示する。部分標本・最新listener時計・遅延配信・連続性未証明を報告し、料金未設定なら純利益を主張しない。合成回帰テストと独立レビュー後に開発用coverageを確認する。

- #96実装・検証 (2026-09-07): 非公開の同一機会比較器と上限付きprefixランナーを追加。研究用13件・既存Bookmap関連14件・Java各スイートとraw-to-Javaテストが通過。独立レビューで条件欠測/決済欠測の分離、検出器バイナリの実行前後ハッシュ、古い気配拒否テストの独立性を修正した。実データ実行は外部ボリュームの読み取り待ちで中断し、最終レポート未生成。0件評価や収益性の結果とは扱わない。読み取り応答・停止プロセスを確認後に別runで再実行する。

- #96再開保護の検証 (2026-09-07): 非公開ランナーへ処理単位の期限、プロセス群停止確認、固定入力チェックポイント、原本/保存コピー/検出器のハッシュ照合を追加。研究用27件・既存Bookmap関連14件が通過し、独立再レビューで3指摘の解消を確認。実データ再実行は最初の原本読み取りが期限超過し、後続を未試行として保存した。終了待ちのプロセス群は後で消滅を確認済み。研究結果は未取得であり、条件変更やゼロ件評価とは扱わない。外部ボリュームの読み取り安定性の確認が残る。

- #96内蔵コピー経由の部分検証 (2026-09-07): 3原本を内蔵ディスクへコピーし、原本/コピーのSHA-256一致を確認して既存検出器を再実行した。残る1原本は全体コピー・限定prefix読み取りとも期限超過のため未評価。コピー台帳と研究結果を結合したcoverageへ未取得原本も明示し、4原本全体の評価完了とはしない。非公開の条件・結果は引き続きGit対象外。

- #96研究保留 (2026-09-07): ユーザー判断でCME・Sweep研究はいったん中断。既存の原本、内蔵コピー、未評価状態、研究証跡を保持し、収集ジョブ自体は変更しない。

### #97 CME非依存の東京仲値前モメンタム (研究着手, 2026-09-07)

- スポットFXの既存M1履歴を利用し、制度時刻に基づく固定条件と同一日付・同一保有時間の無条件対照を比較する。時刻変換、日本の休日、欠損窓、仮定費用、対応付き日次ブロック区間を明示する。
- 過去に探索済みの改訂履歴であり、未使用OOSや実約定の証拠とは扱わない。候補ゲートは閉じたまま、結果を見て条件を調整しない。
- 条件・コード・生データ参照・結果はGit対象外の `playbook/tokyo-fix-study/` に隔離。純関数・時刻/取込/集計テストと独立レビューの後で測定する。汎用機能が必要になった場合のみMCP側へ追加する。
- #97初版の実装・探索測定完了 (2026-09-07): 22テストが通過。少数標本ブートストラップの退化を修正し、独立再レビュー済み。原本ハッシュ・既存取込件数の一致と実行前後の不変性を確認し、保存台帳から平均/PFを独立再計算した。仮定費用下で採用根拠は得られず、候補ゲートは閉じたまま。無条件対照への損失削減と予測力を区別して非公開レポートに記録。結果に合わせた時刻/閾値の変更は行わない。

### #98 研究探索の来歴・対照・採用判断を支える機能 (構想, 2026-09-08)

- 背景: 不変台帳の内容ハッシュは改変検知であり、結果を見てから好成績のスライスを選んでいない証明ではない。#91の `ledger_records` と `selected_fraction` による分母表示を土台とし、以下の優先順で整備する。今回はバックログ記載のみで、候補契約や実行中の前向き研究は変更しない。

1. **スライス探索台帳 (最優先)**: 既存研究ジャーナルを拡張し、研究ID・元台帳ID・正規化した包含/除外銘柄、方向、期間、group_by、費用条件を記録する。総呼び出し回数と異なる条件数を分け、同一条件の再実行を新しい探索条件として数えない。group_byで一度に提示された比較対象も記録する。記録開始前・ツール外の探索は把握できないことを明示し、観測した試行数を探索全体の保証や自動的な多重度補正に使わない。正規化、再実行、グループ展開、記録失敗時の扱いを実装前に定義・テストする。
2. **同一台帳の対照比較 (高、#92・#93の拡張)**: 全体・選択群・除外群を一度に返す。件数、欠測、費用、PF、平均損益に加え、共通機会あたりの損益を区別し、選別改善と取引削減による損失/費用回避を混同しない。群の排他性、全体への件数・損益の再構成を検証する。PFを群別PFの平均で再構成しない。
3. **未使用期間の利用管理 (高)**: 研究ID、データ系列・版、参照期間、参照日時、探索/検証目的を記録し、探索済み期間のOOS再利用を検知する。台帳に記録が無いことだけで「未使用」を認定せず、過去の手動参照・別研究・ツール外利用の申告と不明状態を持つ。期間の部分重複をテストする。
4. **損益分岐コストの集計 (中、#91の拡張)**: PFとともに何bpsの往復費用まで平均純損益が非負かを表示する。初版は既存の一律往復費用契約に限定し、欠測除外、総費用の単位、負のgross平均、ゼロ損益を明示する。実スプレッド・スリッページや実約定可能性の保証とは扱わない。
5. **実行環境・契約の差分確認 (中、#95の拡張)**: 前回と今回のデータハッシュ、コード/runner版、候補規則、パラメータ、実行環境を比較し、変更点と再検証の必要性を表示する。入力不変性と統計的校正は別に判定し、情報不足なら互換性を断定しない。ハッシュ不変でも判定コードが変わるケースを回帰テストに含める。

- 共通方針: 汎用MCP機能のみを公開し、手法・パラメータ・研究結果は引き続きGit対象外。実装後は回帰テストと独立レビューを行い、探索来歴の可視化だけで `candidateEligible` を有効化しない。

- スライス探索台帳v1の実装契約 (2026-09-08): `summarize_backtest_ledger` の任意 `research_id` 指定をローカル記録への明示的オプトインとする。省略時は `exploration.status: untracked`、指定時は保存完了後だけ成績を返し、保存失敗を未追跡成功へ落とさない。IDは探索用名前空間であって仮説の事前登録ではない。既存の凍結研究ジャーナルは変更せず、共用first-seenストアのロック・耐久化を使う別ストリームへ保存する。
- 計数範囲は研究IDと台帳artifact IDの組。銘柄集合は順序/重複を正規化し、期間・方向・group_by・費用を条件ハッシュへ含める。呼出回数は再実行でも増え、異なる条件数は同一条件の再実行では増やさない。空の選択も記録し、成績非公開の不正入力は数えない。通信断直前に保存された呼び出しは受信未確認でも数え得る。グループキーと累計提示セル数は記録するが独立検定数とは扱わない。過去/外部/未追跡呼び出し・別IDの探索を把握できるとは主張しない。
- スライス探索台帳v1実装・検証完了 (2026-09-08): `backtestSliceJournal` とMCP接続を追加。条件ハッシュ、分母、選択件数/割合、提示グループを保存し、呼出回数・異なる条件数・記録開始日時を返す。32MiBファイル上限、破損/書きかけJSONL、時計逆行、所有権/シンボリックリンクを拒否。ビルドと台帳/サーバー207テスト通過後、ファイル上限の回帰1件を追加して保存層12テスト再通過。独立レビューで構文・ID制約の不一致を修正し、実ストア統合テストで空集合の検証不整合を修正、最終再レビューは追加不具合なし。README・保存契約・security review更新済み。ライブMCPの再接続後確認は未実施。優先項目2〜5は未着手。

- 同一台帳対照比較v1実装・検証完了 (2026-09-09、#92・#93): `summarize_backtest_ledger` に固定 `comparison` を追加。全フィルター前の台帳全体/選択群/厳密な除外補集合を同一費用で再集計する。日付フィルターも選択条件であってbaselineを狭めない。各群の平均と、全体の結果既知件数を共通分母にした政策損益を分離し、net差をgross差と回避費用へ分解。全体の欠測は比較をpartialにし、全欠測では平均をnull、既知機会をすべて見送った政策のみゼロとする。代替取引・再投資・因果効果・有意性・候補認定は主張しない。
- 比較表示の `comparison_contract` を探索台帳へ任意フィールドとして記録し、旧記録は表示済みと遡及認定しない。固定表示の追加は条件ハッシュを変えず、grouped-cellは既存group_by提示だけを数える。ビルド、台帳/探索記録/MCPサーバー212テスト、独立レビューと追加差分再レビューが完了。README・保存契約・security review更新。ライブMCPでの新比較応答は再接続後の確認待ち。優先項目3〜5は未着手。

- 期間利用管理v1へ着手 (2026-09-09): 明示的な `record_research_period_usage` と `check_research_period_usage` を追加する。記録はconfirm:true必須、実際の参照日時・研究ID・安定系列ID・版ハッシュ・UTC半開区間・探索/検証目的を保存する。同じaccess_idの同一定義再送は冪等、矛盾は拒否。別研究・別版でも同じ系列の部分重複を検出し、隣接のみは重複としない。検証目的の参照も既知の利用として扱う。
- 記録は利用者報告であり独立観測ではない。記録なし/未使用申告のみではunused_provenを有効化しない。シリーズ別名・派生系列・過去の外部参照は自動照合できず、lookback/将来結果を含む実際に見た範囲を報告する。初版は明示報告と確認のみで、既存研究ツールの自動計測・OOS実行拒否・期間予約を実装したとはしない。読み込み失敗を空台帳に落とさず、原本台帳や凍結仮説は変更しない。

- 期間利用管理v1実装・検証完了 (2026-09-09): 2つのMCPツール、ローカル追記台帳、部分重複/別研究/別版照合、冪等再送を追加。保存層16件を含む台帳比較・探索記録・MCP統合230テストとビルドが通過した。独立レビューで、保存時のfsync失敗後に再送が耐久化未確認のまま成功し得る点を修正。ファイル/ディレクトリ同期の障害注入テストを追加し、再レビューで解消を確認した。README・利用契約・security review更新済み。記録なしは未使用の証明ではなく、自動追跡・OOS実行拒否・予約は未実装。クラッシュ後の残留ロック回復は手動、Windowsではディレクトリfsyncは非対応。ライブMCPでの新ツール確認は再接続後に実施する。優先項目4・5は未着手。

- 期間利用管理v1ライブ確認 (2026-09-09): 実MCPから合成専用series/research IDで空台帳確認、新規報告、同一access_idの冪等再送、別版の重複検出、隣接区間の非重複を確認。再送後もsequence=1、unused_proven/candidateEligibleはfalse。合成報告1件はローカル台帳に保持し、実研究の利用履歴とは区別する。チャート・注文は操作していない。
- 損益分岐コストv1実装・検証完了 (2026-09-09): `summarize_backtest_ledger` の全体/選択/除外/各グループに `break_even_cost` を追加。結果既知取引のgross平均を非負の一律往復費用の上限とし、負のgross平均は上限null・negative_gross_mean、全欠測/空集合は算出不能、ゼロは有効な上限0とする。要求費用との差は符号付きheadroomとして表示。欠測をゼロにせず、標本平均を信頼限界や実約定可能性と呼ばない。既存条件ハッシュ・比較契約・候補ゲートは不変。新規テストの修正前失敗を確認し、レビュー指摘の注意事項リストと複数群アサーションを補正後、ビルド・関連231テスト・独立再レビューが完了。README/台帳契約更新済み。新集計のライブ反映はMCP再接続後。優先項目5の実行環境・契約差分確認は未着手。

- 実行環境・契約差分確認v1 (2026-09-09): `compare_research_evidence` を追加。前回/今回のデータ・コード・runner・候補規則・パラメータ・実行環境の6種SHA-256宣言を比較し、一致/変更/不明と再検証チェックリストを返す。データ一致でもコード変更を検出し、両側欠落を一致にしない。変更と不足の併存はincompleteかつrevalidation required。ハッシュ対象の構築・実ファイル認証・環境自動採取・結果再現は初版に含めず、互換性/校正/OOS/候補資格を認定しない。公開するのは汎用比較機能だけで、研究内容は非公開のまま。
- ビルドと関連238テストが通過。独立レビューでMCPのshape登録による最上位余分引数の黙示除去を検出し、完全strictスキーマに変更してMCP拒否テストを追加。6項目の欠落左右対称性、項目別再検証リスト、重複除去、データ同一・コード変更を固定した。READMEは105ツールへ更新し、専用契約とsecurity reviewを追記。ライブMCP確認は再接続後。#98の5項目は初版実装済みだが、利用履歴の自動追跡、OOS実行拒否、原本/環境の自動証跡抽出、再検証の自動実行は別の残課題。

- OOS実行前チェックv1 (2026-09-09): `preflight_research_oos` を追加。評価区間の既知利用を研究ID・版・探索/検証目的をまたいで照合し、重複はblocked、記録なしは未使用申告があってもreview_required。execution_allowed/unused_proven/candidateEligibleはfalse固定。既存バックテストの自動停止・期間予約・実行許可トークンは実装せず、読み取り専用の判断支援として提供する。台帳の厳密検証と共有ロックを利用し、読み込みエラーを空履歴へ落とさない。変更後ビルド・期間管理/MCP219テスト・独立レビューが通過。契約/limitationsと100件省略後も総数に基づく拒否を追加固定。README106ツール・利用契約・security review更新。ライブ確認は再接続後。実行器との原子的接続、全参照元の利用coverage確立は別の残課題。

- 研究利用履歴の自動記録v1 (2026-09-09): 最初の対象を `summarize_backtest_ledger` に限定。research_id指定時に、全台帳の最早entry〜最終exit+1msとartifact版をtool_observedとして記録してから探索記録・成績返却へ進む。source_id由来の安定系列IDで改訂を照合し、フィルターや空集合でbaseline参照を隠さない。入力lookbackは台帳に無いためledger_trade_envelope_onlyと明示し、別source ID/外部/他ツール参照は自動照合しない。research_id省略は未追跡。任意usage_access_idで期間記録の同一要求再送を冪等化し、要求変更・手動/自動のID衝突・自動出自偽装を拒否。既存探索呼出回数は再送でも増加する。
- 保存失敗時は成績を返さないが、2台帳は非トランザクションなので後段失敗時の利用試行記録は保守的に残る。ビルド、関連241テスト、全体Node1001件・Java各スイート・raw-to-Javaが通過。独立レビュー後、自動ID/改訂系列/両実ストア再送の統合ケースを追加検証した。公開文書更新済み。実機確認はMCP再接続後。自動記録の他ツール拡張、入力価格履歴の完全な出自接続、OOS実行前拒否は未実装。

- 共有履歴ロック競合の本番修正 (2026-09-09): Windows高負荷時に4プロセスの検証/追記/fsyncが旧2秒予算を超える指摘を受け、2.3秒保持テストで旧実装の失敗を再現。`AppendOnlyFirstSeenLog` を既定30秒・`TV_MCP_HISTORY_LOCK_WAIT_MS` (100〜120000ms) に変更し、単調時計、ジッター付き有限再試行、期限超過のロックパス/診断コードを追加。排他・所有者確認・検証・fsyncは維持し、ロック奪取を行わない。4プロセス×8書込みの本数/整合性検査は維持し、子プロセス全体の監視期限のみ90秒へ変更。関連42テスト、全体Node992件・Java各スイート・raw-to-Javaが通過。独立レビューに重大指摘なし。追加の既定値/壁時計ジャンプ検証も実施。実行環境はmacOSであり、Windowsランナーの再実行は未確認。高負荷の根本的I/O削減、公平性、stale lock回復は別問題として残る。

- 証跡自動生成CLI v1 (2026-09-10): `generate:research-evidence` / `tradingview-mcp-generate-evidence` を追加。明示したdata/code/runner/candidate_rule/parametersファイルと任意lockfileから、既存比較ツール互換の6軸manifestを生成する。未指定軸はnull、環境は今回のCLIプロセスのNode/OS/依存lockfileに限定し、過去・別プロセスの実行証明にしない。論理ID順と生バイトSHA-256のレシピを固定し、パス・環境変数値・生内容を出力しない。
- 各軸20ファイル、1ファイル128MiB、各読取パス合計512MiBで制限。ストリーム読取と2回の照合で変更を検出し、非通常ファイル/末端symlinkを拒否する。複数ファイルの原子的snapshotや親ディレクトリの同一ユーザー競合防止は保証しない。出力は既存上書き禁止・所有者権限・fsync。任意MCPファイル読取は追加せず、明示確認付きローカルCLIのみ。
- 検証: build、全Node 1,022件、Java各スイートとraw-to-Java replayが通過。独立レビューのstdoutパス露出を修正、再レビューで追加指摘なし。実fixture/code/runner/lockfileから生成し、0600・パス非出力・未指定2軸を比較側がincompleteに保つことを確認した。公開ドキュメントは `docs/RESEARCH_EVIDENCE_GENERATION.md`。自動依存列挙、実行と証跡の原子的束縛、過去ランの環境再構成は未対応。Windows実行は今回未確認。

- 証跡CLI診断改善 (2026-09-10): 生成器の既知失敗を専用エラー型と6つの固定コードへ分類。不存在/アクセス拒否/非通常ファイル/変更検出/単一容量/合計容量をパスなしで表示する。任意error.codeやmessageは信用せず、JSON/Zod/未分類エラーは伏せる。設定ファイル・出力ファイルの詳細診断は未対応。ビルドと関連23テスト通過、独立レビューに追加指摘なし。今回の小修正では全体テストは再実行していない。

- 再現検証の自動実行v1 (2026-09-10): `reproduce:research` CLIで保存台帳の固定再集計を実行し、明示された期待結果SHA-256と照合する。任意コマンド/戦略バックテスト/TradingView操作は含めない。元artifact IDを維持し、消費した入力バイトと前後の証跡を照合。不一致はレポート保存後exit 2、失敗exit 1、一致exit 0。非公開stagingへの同期後に排他的hard linkで公開する。ビルドと関連29テスト通過、固定期待ハッシュ・費用差異・ID不整合・保存失敗後再試行・CLI実行を確認。独立レビューの部分書込み指摘を反映。全体テスト/Windows実機は今回未実施。戦略再実行・完全依存/ロード済みコード証明・利用台帳への自動記録・OOS許可は残課題。契約は `docs/RESEARCH_REPRODUCTION.md`。

- 戦略再バックテスト接続の実証 (2026-09-10): 非公開の既存5系統について、凍結実装を別ディレクトリへ複製し、価格入力の検証→学習→シグナル→取引生成→独立約定会計検証→旧台帳/集計/学習情報/前後証跡照合を自動実行した。元結果は非上書き、設定変更なし。売買生成4系統と無標本による停止1系統の旧状態を再現した。戦略9テスト・比較器2テスト通過。環境のPython ABI/CPU不整合を検出し、既存ライブラリと互換の実行環境を明示選択。実装・銘柄別成績・成果物はGit対象外。汎用MCPへの外部戦略runner登録、安全な子プロセス契約、全依存の環境固定、他のチューニング版の接続は未実装であり、今回のローカル専用ランナーを公開機能完了とはしない。

### #100 HMM 研究系列(研究実施, 2026-09-12〜09-24、結論: 打ち切り)

- **範囲**: 8日間で `playbook/hmm-*` に89ディレクトリ(報告書付き21本、残りは設計・計画・子実行)。全てGit対象外。全研究で `candidateEligible=false`、評価期間は探索済みで未使用OOSではない。採用・発注に進んだものはない
- **第1段 直接予測 (09-12)**: M60/M15/M30 モメンタム+HMM高ボラ拒否(regime-v1 は完全24時間足の前提が崩れて中断→v2、timeframes)、4本モメンタム(short)、M1特徴量アブレーション(m1-features)。**2bpsで全セルPF<1**(regime-v2 はHMM側 0.64〜0.93)。次足予測の診断(predictive)は予測/実現相関 ±0.0085、ゼロ予測比MSE 0.9999〜1.0003 で実用的な誤差削減なし。Christensen型(paper-frequency)のD1は翌日物金利の欠落でブロック
- **FX日足 (hmm-d1-price-v1)**: 150セル中125完了、金の25セルは共通訓練行400未満でブロック。2bpsで銘柄×特徴量25プール中 **PF>1 は5、同一約定の always-long を上回ったのは3**(USDJPY shape、AUDNZD baseline・shape)。weekend_hold の過大計上(10,620→5,300)は `ERRATA.md` で訂正済み、PFには影響なし
- **先物 (09-13)**: 日足(futures-d1、150/150完了)は株価指数の上昇で **30プール中15がPF>1、ただし always-long 超えは3**。H1/H4/D1一致(futures-mtf)は18中2がPF>1(WTI 1.120、Brent 1.067)だが、上位5勝ち除外で WTI +2001→+93bps、Brent +906→−223、10bpsでは全18がPF<1。予測対象(i+1 の r1)と約定区間(i+2→i+3)のずれは REPORT.md に明記済み。SMA20追加(mtf-ma)、LPC/ケプストラム4・12次と差分、5/15/30分足(spectral 系5本)は一貫した改善なし。5/15分足は元データのスパン不足で主期間がブロックされ、2026-09の9営業日パイロットのみ
- **写像とゲート (09-14〜15)**: 状態→収益の写像を約定区間に揃える(execution-aligned)、符号付き r1/r5/r20 追加(signed-features)、訓練中央値による棄権(abstention: 主期間2bpsで54/54が機会あたり改善、ただし**35/54はコスト前で改善なし=取引削減の効果**)、スペクトル窓の名目時間合わせ(duration-matched、主期間は同一性対照のみ)、訓練6/12か月・係数4/8/12次(training-dimension: 改善/悪化が拮抗し採用なし)。これら後続研究の2bps PF>1 は各研究のセルの0〜19%(パイロットを含み、セル同士は同一市場・同一アームで重複する)
- **既存シグナルのゲート化 (09-15〜17)**: 基準を元の M15 VWAP+EMA9/20 に固定し(signal-baseline/stream)、HMMを「取引を通すか」のゲートに転換(signal-gate: 6銘柄×42か月=252スロット)。実行中に一時ライブラリの hmmlearn メタデータが消失して中断 → Python 3.12 の封印ランタイム(`hmm-runtime-py312-v1`、7,142ファイルをハッシュ固定)と、スロット単位の永続claim・再試行禁止の継続実行器(v1〜v3、isolated)を整備。250スロット記録、2スロット不明(GBPUSD 2023-09、USDJPY 2024-07、再試行なし)
- **支持不足の診断 (09-17〜18)**: ゲートの写像は方向ごとに各状態の質量20・100エピソードを要求したが、元特徴量では502写像中4しか満たさなかった。方向不変の特徴量(environment-support)で108/500に改善したが386が質量不足。切り分け: 状態全体では足りている(entry_conditioned_deficit 382)、UTC時刻を揃えても(379)、方向機会を揃えても(379)変わらず、**エントリーの99.5%は方向条件の発生直後、参照バーの90.8%は継続中**(onset)。エントリー時点の状態分布がシグナルの構造上偏っていることが原因
- **エントリー信頼度ヘッド (09-18)**: 市場状態(事後確率q)とエントリー信頼度を分離し、qへのリッジ回帰ヘッドを**合成データのみ**で検証(局所支持、履歴量200/400/800、古い履歴での関係反転、半減期50日の減衰、構造変化後の適応、成熟ラベルの逐次到着)。実データのエントリー支持の事前確認(real-support)と、XAUUSD の事後確率欠損 2,473/6,032件の出所監査(missing-q: 全件が連続性条件、うち1,940件は NY 16:45〜18:00 の日次休場)を完了
- **長期校正の準備 (09-18〜19)**: 日次休場を跨ぐ特徴量の連続性規則(scheduled-closure、合成のみ・14テスト凍結)と、9か月学習/12か月校正/1か月評価の長期校正(fx-long)の境界検証・実ライブラリでの合成実証・2021-04以降のM15入力準備(5通貨)
- **長期校正の実データ実行 (09-23)**: 実行器 `hmm-fx-long-historical-v1` を実装前の計画書から作成し、独立レビューを4回経て実行。1回目は BLOCK(`--worker` を直接呼ぶと承認も claim もなしで学習でき、失われたスロットを再実行できた。1スロット300秒の上限が負荷下でスロットを失わせる)。worker 側で承認・claim の内容・開始記録・親PID・`failure.json` 不在を確認してから一度きりの出力ディレクトリを学習前に作る形に改め、上限を1800秒に広げたうえで本番規模の canary と時間チェックを置き、どの停止も claim の前に起きるようにした。31テスト、変異29件+7件を全件検出。main と reviewer の承認を4ファイルのハッシュに束縛して1回だけ実行: **208/208 学習成功、失われたスロットなし、29分**。入力だけで決まる数(3か月strict200の完全窓360/416、無効q 2,653、窓不足3,985、評価インテント33,176)は過去の段階と完全一致
- **支持の結果(33,176インテント中、支持率80%以上の方向数/420)**: 3か月 strict200 は 21,453(64.66%、77)、3か月 strict800 は窓が埋まらず0。12か月 strict200 は 24,731(74.54%、93)、**12か月 strict800 は 27,195(81.97%、完全窓401/416、335)**、12か月 strict800減衰は 25,541(76.99%、207)。12か月と3か月の strict200 比較は機械的に決まる: 3か月の窓が200件を満たせば直近200件は同一なので支持も同一で、12か月だけの3,278件は全て3か月の窓が埋まらなかった56方向から来る。**履歴を延ばす実質的な効果は12か月でしか埋まらない800窓に表れる**。無効な事後確率(8.0%)は窓に関係なく上限を下げ、AUDNZD と USDJPY は支持率76〜77%と低い。支持は予測力・収益性ではなく、同一モデル内の比較で、期間は全て探索済み
- **実行後の独立検証 (09-23)**: 実装にもレビューにも関わっていない検証者が、集計・組み立て・ダイジェストを再実装し、凍結済みの参照実装だけを呼んで照合。**VERIFIED_WITH_NOTES、不一致0件**: 成果物424件のハッシュ、208件の claim・入力ダイジェスト・モデル、保存パラメータからの再フィルタ(再学習なし)による事後確率、組み立てた入力と支持の行、`summary.json` の全キーが一致
- **性能実験の設計 (09-23)**: 探索済み履歴に限定した探索実験として設計(前向き検証の期間は予約しない。元の M1 データは第三者の改訂済み履歴で、manifest 自身が前向き・OOS 証拠を否定しており、2026-07 以降は他の研究がすでに参照していた)。元シグナルはコスト後に全通貨で負けるため、ゲートなしに対する改善は取引を減らすだけで得られる(棄権研究と同じ罠)。そこで主要対照を同じ行で学習した定数ヘッドとし、日付単位でラベルをずらして学習し直すスキルなし対照(1,000回)、平均損益のゆっくりした流れを拾う時間だけの対照、0bps での再計算、取引数・集中度の条件を加えた7条件を全て必須として事前に固定した。独立設計レビューは v1 BLOCK(ランダム拒否の対照が日付共通ノイズ下で偶然18〜21%通過し、シードも負値で落ちる。ラベルを見た後に決められる選択肢が残る。少数取引で通過できる。予約の方法が成立しない)から v2.2 で通過
- **性能実験の実行 (09-23)**: 独立コードレビューは1回目 BLOCK(マスクをラベル読み込み前に確定していない。ゲート3のテストが欠落・無効)。ラベルを使わない事前確定を名前空間を開く前に行い、そのハッシュを claim に記録する形に直して2回目で通過。期間利用を記録してから、2段階(学習ラベルだけで208スロットの判断を確定 → 評価結果を結合)で1回だけ実行、16分
- **性能実験の結果: 選別条件は不合格(7条件中、条件5のみ通過)**。主要比較 S(2) は −0.069 bps/機会(S(0) −0.037)で、スキルなし対照1,000回のうち977回がこれ以上。ヘッドが選んだ766件は平均 −2.58 bps で、照合した取引全体の平均よりわずかに悪い。通貨別・年別にプラスはなく、時間だけの対照にも負けた。ゲートなしに対する +2.40 bps は、選んだ取引の寄与 −0.07 と負けているベースラインを避けた寄与 +2.47 に分解され、取引削減の効果にすぎない。独立検証は VERIFIED(不一致0件、ビット単位で一致)。記帳の誤りを意図的に入れても符号は変わらなかった。**契約に従いこの系統は打ち切り、同じ履歴で条件を変えた再測定はしない**
- **日次休場の統合 (09-24)**: missing-q で見つかった金の欠損(NY 16:45〜18:00 の日次休場で特徴量がリセットされ、再開後の最初の判断が23:30になる)を scheduled-closure 規則で埋めた場合に、旧来の42区切り・3か月校正で学習窓が埋まるかを、ラベルを開かず学習もせずに数えた。対象は XAUUSD のみ(FX は打ち切った系統の再測定になるため除外)。FXTF の過去カレンダーの証拠がないため、月〜木の NY 17:00〜18:00 を休場と**仮定**する層を別に設け(`known_at` なし、規則ファイルのハッシュに束縛、採用候補の根拠にしない)、中止条件「84方向中42方向以上で200件の窓が埋まらなければ打ち切り」を事前に固定した。計画レビューは1回目 BLOCK(数える区切りが未指定で中止条件が空振りしうる、凍結版は実データで動かない)、コードレビューは1回目 BLOCK(承認前に実データで照合だけを試す `--rehearse` が、不一致を見てから直して承認を得る抜け道になる → 削除)。承認後に1回だけ実行、6秒
- **日次休場の統合の結果: 中止条件で打ち切り**。旧規則は保存済みの事後確率の有無・方向ごとの件数・集計(0/84、61/126.5/152)を全件再現した。仮定した休場では **200件の窓が埋まった方向は25/84**(基準42)、800件は0、方向あたりの件数は 85/189/232。校正窓内の特徴量利用可能な延べ件数を5,396件回復し、失われた延べ件数は0。**校正の件数は重複する3か月窓をfoldごとに数えた延べ件数であり、異なるエントリー数や独立標本数ではない**。日次休場による欠損は校正の延べ5,657件から0へ減少し、評価でも0になったが、週末リセット(校正の延べ1,315件)と3か月の校正期間のため多くの方向が200件に届かない。休場時間帯に足がある43日は機械的に除外(2022-11〜2023-01と2023年夏に集中)。独立検証は VERIFIED(107/107、不一致0件)。境界 198〜202 のどれでも21〜28方向で、結論は変わらない。**カレンダーの証拠に依存しない結果なので、FXTF への問い合わせはこの系統には不要**
- **共分散予測の本番 (09-24〜09-27)**: 2状態HMM(HMM2)の1日先共分散予測が RiskMetrics EWMA(λ0.94) と定数共分散(HMM1) を QLIKE(15分実現共分散の代理) で上回るかを、EURUSD/USDJPY/GBPUSD/AUDNZD で事前登録の選別条件により1回だけ検証した(設計・契約凍結、合成データの検出力ゲート通過、独立検証器で19項目一致)。**結果は不合格**(90か月・1,914日、失敗月0): HMM1 には全条件で勝ったが、EWMA に対する優位(DM p=0.016)は最悪1%を除くと +0.005 に反転し、r·r' 代理でも +0.19 と逆転して条件4・5を落とした。副次の1% VaR 的中率は HMM2 0.94%・EWMA 2.09% だが判定には使えない。**契約に従い打ち切り、同じ履歴で再測定しない**
- **結論**: 日中足では、HMM状態を直接の売買方向にしても既存シグナルのゲートにしても、2bps後に一貫してPF 1を超える構成はなかった。日足では上昇相場でPF 1を超えるものがあったが、同じ約定での always-long を上回ったのは FX 3/25、先物 3/30 にとどまる。長期校正では、12か月の履歴で800件の窓が埋まり、エントリー信頼度ヘッドの局所支持が64.66%から81.97%に上がった(支持のみ、損益は未測定)。ただし、判断材料が揃うことと判断が当たることは別で、12か月・800件で学習したエントリー信頼度ヘッドは取引を選ぶスキルを示さなかった(性能実験、不合格)。金では日次休場を跨いで特徴量をつないでも、3か月校正で200件の窓が埋まったのは25/84方向にとどまった(件数のみ、損益は未測定)
- **残**: 性能実験は不合格で打ち切り(副次の strict200 系は 0〜2bps でわずかにプラスだったが、契約上、副次の結果で前向き検証に進むことはできない)。scheduled-closure 規則の統合も中止条件で打ち切り。hmm-d1-price-v1 の weekend 判定を時刻述語に置き換える v2 は PF に影響しないため保留

### #101 研究総括から出た追加機能の候補 (構想, 2026-09-28)

#100 の全研究(共分散予測まで)で、playbook 側に手作りした処理のうち、汎用で再利用できるものを候補にした。優先度順。いずれも `candidateEligible: false` と限界の明示を維持する。

1. **期間利用記録の一括化と要約応答** ✅ 完了(2026-09-28、0.1.13 で配布。`record_research_period_usage_batch` と `summary_only`、ツール数107): 複数系列を共通の `accessed_at` で1回に記録する(今回は4系列×2回を個別に呼んだ)。重なる記録の全件列挙を省く `summary_only` を付ける。一括は全件の検証・衝突確認・容量確認(1件ごとの上限とファイル上限)を書き込みの前に済ませ、1件でも不正なら何も書かない。途中の I/O 失敗は、完全な行まで保存されていれば同じ内容の再送で再開できるが、途中までの行が残った場合は安全側に停止する(レビュー指摘2件を反映、障害注入テスト付き)
2. **予測損失の比較 `compare_forecast_losses`** ✅ 完了(2026-09-29、0.1.14 で配布。ツール数108): 2つの予測系列と実現値の代理から QLIKE/MSE の損失差、HAC(Newey–West)の DM 検定を返す。副期間、1%トリム平均、別の代理、定常ブートストラップの頑健性一式を標準で返し、「平均では勝つが頑健性で負ける」を道具の側で見せる。設計メモ(4回のレビュー)と実装計画(2回のレビュー)を経て7段階で実装した。入力は取り込み CLI `tradingview-mcp-import-forecast-set` で登録した集合か、2,000日までのスカラーのインライン集合。自分側の欠損は最悪値で補って決定的トリムと k* に入れ、ceil(T/100) を超えると `blocked_by_dropped_days`。副代理の区別は代理に依存する部分の Spearman ρ で測る。`research_id` を付けると期間利用(系列ごと+集合の出所)と専用の探索ジャーナルに記録し、同じ research_id の回数と、データが重なる全 research_id の回数を返す。HAC・DM・損失は statsmodels/scipy/numpy の参照値と照合済み。変異テストは設計の対象リストと各修正分で99件、うち97件を検出(残り2件は到達しない予備チェックの等価変異)。コードレビュー(APPROVE WITH FINDINGS、MEDIUM 2件・LOW 9件)を反映: 損失のオーバーフローは安全側に停止、主代理を数日だけ変えた副代理は「共通の倍率(相対 0.1% 以内)が過半数の日で成り立つ」なら区別なし(再レビューと差分確認で 1e-12・5% から変更: printf の %g や固定小数で書き出したコピーの見逃しと、刻みの粗い正当な代理の誤検出を解消)、k* とトリムの判定を同じ計算に統一、ジャーナルの source_hash を期間記録と結合できる形に修正(永続形式のためリリース前に修正)、未知の引数はエラー。外部レビュー(3回)の指摘も反映: neither 時のブートストラップの向きを修正(設計の N8 自体の誤り)、HAC の値域の端で安全側に停止、保存ファイルは生バイトでハッシュ検証、差 d のすべての統計量を2のべき乗で尺度合わせ(極小の差での偽の反転と、HAC のアンダーフローによる誤合格を解消。MSE 入力を 1e-150〜1e77 倍しても判定は同一で、それを外れると安全側に停止)。実装中に見つけた点: 集合の保存形式で副代理やラベルがない場合の読み戻し不具合(修正済み)。rank-one の代理を要素ごとに丸めて保存すると PSD 許容幅を超えて全日が `proxy_invalid` になるため、倍精度のまま保存する(契約ドキュメントに明記)。契約は docs/FORECAST_LOSS_COMPARISON.md
   - **尺度の指数 `d_unit_log2` の出力 ✅ (2026-10-03、0.1.20 で配布)**: 2026-09-29 の差分確認で出た情報レベルの指摘。極小スケールでも判定は正確だが、表示される d̄・S・部分期間の平均などは 0 に丸まり得るため、尺度合わせに使った 2 の指数を `d_unit_log2`(`loss` の直後)と `secondary.d_unit_log2` で返す。2^e ≤ max|d| < 2^(e+1)、d がすべて 0 なら 0、d が有限でないか使える日が無ければ null。入力を正確に 2^-500 倍すると指数がちょうど 1000 下がり、DM はビット単位で一致し、表示の S は 0 になることをテストで確認。log2 の丸めで指数が1つずれる場合を両方向に補正した(通常の範囲の結果は不変。差分確認で 15,652 通りを照合)。設計メモ rev 4.3。差分確認は APPROVE WITH FINDINGS(LOW 4・NIT 2、すべて反映)、対象を絞った変異テストは等価な1件を除きすべて検出。
3. **リスク予測のバックテスト `backtest_risk_forecast`** ✅ 完了(2026-10-02、0.1.17 で配布。ツール数112): proxy セットに結合した予測集合の A・B について、重みベクトル1本のポートフォリオで VaR(1%・5% 固定、正規分位点・平均0)の Kupiec・Christoffersen 独立性・条件付き被覆の検定と、ボラティリティ目標運用の事後指標を返す。符号付きの日次リターンは予測集合に無い(外積 r·rᵀ では符号が消える)ので、proxy セットの元のバー系列から再計算し、保存済みの proxy セットと JSON 形式で一致したときだけ使う(呼び出し側はリターンを渡せない)。検定はモンテカルロ(9,999回、シード固定)で判定し、独立性は的中数を保った並べ替え、被覆は的中率 α の独立試行を帰無にする(独立性を α で模すと、的中率が高いだけで「固まっている」と誤判定することを設計レビューで確認)。自分の予測の null は「的中」「非的中」の両方で評価し、割れたら `indeterminate_due_to_own_nulls`(null で的中を消す道と足す道の両方を塞ぐ)。null が ⌈T/100⌉ を超えた予測は止める。リターン欠損は10%まで、リターンのある日は250日以上。αT<10 の棄却なしは `not_rejected_underpowered`、Kupiec の棄却されない的中数の範囲も出す。ボラ目標は上限なしのレバレッジ、日次リターンと日中 proxy の2通りの実現ボラ対目標、複利ドローダウンと破産、前日までの直近5日/60日の実現分散比による3群(同日の実現分散で分けると完璧な予測でも遅れに見えるため)、損失上位10日のレバレッジ百分位。`research_id` 付きなら期間利用を読んだバーの範囲で記録し、探索ジャーナルは毎回書いて、重みや予測の試行回数と過去の「棄却なし」回数を数える。設計メモ(BLOCK・狭い BLOCK・差分確認の3回)と実装計画(2回)を経て7段階で実装。統計量は Python 標準ライブラリの60桁 decimal による独立な参照値と照合し、モンテカルロのサイズは手動の重い検証で確認(被覆 2.05〜4.90%、独立性は 2α でも 4.80% 以下)。8系列×4,000日(両予測に null 31日、乱数10系列すべて)で再導出約1.8秒、評価約1.5秒、全体約3.8秒。変異テストは段階ごとと最後の全体で実施(全体124件、生き残りは等価の9件のみ)。コードレビュー(APPROVE WITH FINDINGS、MEDIUM 1・LOW 3・NIT 3)を反映し、再レビューと差分確認(APPROVE)を経た。主な指摘: 自分の予測の null の両方向で棄却されない場合まで、向きが逆だと条件付き被覆を判定不能にしていた(設計 rev 2.4 で、両方とも棄却するときだけに修正)、書き込みの後の読み取りが失敗すると書き込み済みの記録を名指ししない、ベンチマークが最悪ケース(乱数10系列)を測っていない、被覆の乱数シードがテストで固定されていない(正確な p 値と抽選列の SHA-256 で固定)。遷移の数え方を同じ結果のまま速くし、評価は約3.3秒から約1.5秒になった。契約は docs/RISK_FORECAST_BACKTEST.md
   - **数値計算の修正 ✅ (2026-10-02、0.1.18 で配布)**: 0.1.17 の公開後に指摘された中3件(ボラ目標運用)を修正。(1) 累積資産額がオーバーフローすると、その後に破産しても最大DDが前の小さな値のまま(本来は1)で、その後の損失も消えていた → 資産を直近ピークに対する比率で持つ(各日の前は1以下なのでオーバーフローしない)。破産日は常に trough。(2) 正しい PSD の代理でも、同じ値動きの2系列をヘッジした重みでは w'RC w が丸めで微小な負値になり、日中の実現ボラ比が null → 日ごとに0で下限クリップ。(3) 極端な有限の目標ボラ値(1e300・1e-300)で、目標に依存しないはずの比率が null や 0 → 単位レバレッジ 1/σ̂ だけで計算し(数学的に同値。二乗がオーバーフローしないよう最大値で尺度を合わせる)、どの目標値でもビット単位で同じ値に。差分確認3回(いずれも APPROVE WITH FINDINGS、HIGH・MEDIUM なし)を経て、極小の目標値で σ* が非正規化数になる問題、有効な予測がない日の巨大リターン(0·∞)、丸めで1になったDDの後の破産、±∞ で同順位になるワーストデイも併せて修正。レバレッジと損益は目標値を最後に掛ける順序にし、ワーストデイは目標に依存しないキー u·S で並べる。通常の入力では結果は最終桁しか変わらない(ランダム約1,500本で日付・件数・真偽値の変化なし)。残る限界は2つ(破産せずに資産がピークの 2⁻¹⁰⁷⁴ 未満まで落ちた後の回復は追跡しない、1日で e^709.78 倍を超える上昇は保証の対象外)で、契約と設計メモ rev 2.5 に明記。対象を絞った変異テスト29件はすべて検出。契約のバージョン・リクエストハッシュ・ジャーナル・期間利用の記録は変更なし。
   - **損益の中間計算のアンダーフローの修正 ✅ (2026-10-02、0.1.19 で配布)**: 0.1.18 の公開後に指摘された中1件。損益 R_t = 目標値·((1/σ̂)/√P)·S_t の中間の積 ((1/σ̂)/√P)·S_t が、極小の重み・巨大な予測分散・巨大な目標値の組み合わせで0に丸まり、有限なので代替計算に進まず R_t が0、DD も消えていた(例: 重み [2e-167, 1]、予測分散 diag(1, 8e307)、目標 1.7e308。本来の R_t は約 −9.4e−17)。中間の積が非正規化数になる場合も精度を失っていた。3通りの掛け順のうち、中間の積が正規化数になる最初のものを使うように修正(R_t が正規化数なら必ずどれかが該当する。差分確認で 140 万組の厳密な積と照合)。最初の掛け順は 0.1.18 と同じなので、通常の入力の結果はビット単位で不変。S_t が ±∞ のときもレバレッジのアンダーフローで NaN にならず ±∞ になる。設計メモ rev 2.5 に限界 (c) を追加(S_t 自体が倍精度のため、正規化後の重みが 2⁻⁹¹⁶ ≈ 2e−276 未満のときだけ正規化数の範囲を下回り得る)。差分確認は APPROVE WITH FINDINGS(NIT のみ)、対象を絞った変異テスト36件はすべて検出。CI の初回で firstSeenLock の serializeWithin のテストが時間依存で1回失敗(再実行で成功、今回の変更とは無関係)。
4. **実現共分散の計算 `compute_realized_covariance`** ✅ 完了(2026-09-29、0.1.15 で配布。ツール数109): 取り込んだバー系列(新 CLI `tradingview-mcp-import-bar-series`、1〜8本)から日次の実現共分散と日次リターンの外積を作る。日の境界(IANA タイムゾーンと現地の終了時刻)、曜日、欠損スロットの上限、最初の区間(前日の終点から/日内)、リターンの単位を既定値なしの明示的な規則にし、規則は正規化してハッシュする。欠損バーは区間を広げるだけで埋めない。結果は内容アドレスの proxy セットに保存し(書き出しは `tradingview-mcp-export-proxy-set`)、応答は件数と診断(曜日ごとの最頻の最初・最後のバー時刻、スロット外のバー、不正な終値、終値が完全に一致する系列の組)だけ。呼び出しは `research_id` の有無にかかわらず計算ジャーナルに必ず記録し、同じデータで試した規則の種類数とバー系列の版数を数える。`research_id` 付きなら期間利用(proxy セットと各バー系列、読んだ範囲全体)も記録する。予測との結合は `tradingview-mcp-import-forecast-set --proxy-set` だけが行え、`compare_forecast_losses` は結合済みの集合を記録の前に proxy セットと突き合わせ(日付の連続性・窓・主代理・副代理)、規則の種類数とバー版数を search に出す。proxy セットは読むたびに規則から日付・窓・スロット数を再導出して検証し、tzdata の更新で境界が動いた場合は安全側に停止する。設計メモ(3回のレビュー)と実装計画(2回のレビュー)を経て8段階で実装した。境界の時刻は手計算の19点を zoneinfo で照合し、計算は numpy の独立な参照実装と照合済み。変異テストは段階ごとに実施。コードレビュー(APPROVE WITH FINDINGS、MEDIUM 2件・LOW 2件・NIT 3件)と再レビュー・差分確認(いずれも APPROVE)を反映: 9999-12-31 のような日付でサーバーが止まる不具合(日付を 1970〜2099 年に限定)、Windows の CI が 0.1.14 から赤だった件(POSIX 権限のテストを Windows で省く)、系列の全期間に比例したメモリ確保(読む範囲の有効な終値だけを二分探索で引く形に変更)など。実装中に見つけた点: 祝日があると前日終点方式では翌日も落ちて約7%の日が除外され、比較ツールの5%規則を超える(日内方式なら連鎖しない)。n=8 の結合は予測集合の 24 MiB 上限のため約4,000日まで。V8 の Math.log は arm64 と x64 で最後の1ビットが異なり(EURUSD 付近の終値の約3%)、同じバーと規則でも Mac と Linux/Windows で proxy セットの ID が変わっていた(レビュー後の最初の CI で検出)。fdlibm の log を JS に移植して、どの機種でも同じビット(x64 と同じ)になるようにした。契約は docs/REALIZED_COVARIANCE.md
   - **通常MCPの一貫実機確認 (2026-09-29)**: 実履歴2系列のバー取り込み → `compute_realized_covariance` → 公式CLIの `--proxy-set` 予測結合 → `compare_forecast_losses` を通常ストア・通常接続で各1回実行。proxy 152日、予測初期化22日、比較130日で除外0。現在・未来のproxy変更に対する当日予測の不変性を130起点で確認し、予測配列の長さ不一致は結合時に拒否。QLIKE・HAC・DM・副代理・4副期間を別計算で照合、期間利用6件と比較ジャーナル1件も確認した。全体平均と副期間の符号不一致が `conflicts_found` として返り、`candidateEligible: false` を維持。これは接続・証跡・数式の検証であり、戦略採用や既存の打ち切り研究の再開ではない。研究入力・具体的結果はGit対象外のplaybookに保存
5. **前向き期間の宣言 `declare_forward_period`** ✅ 完了(2026-09-30、0.1.16 で配布。ツール数111): 研究IDが将来の期間 [from, to)(24時間〜366日)を、プロトコルのハッシュで指定した1件の評価にだけ使う意図を、ローカルのサーバー時計で開始の24時間以上前に記録する(1〜20系列、任意で登録済み仮説に紐付け)。宣言は期間利用の台帳とは別のジャーナル(`TRADINGVIEW_MCP_FORWARD_PERIOD_JOURNAL_PATH`)に置き、アクセスとしては数えない。拒否するのは重なる宣言と、利用記録が既にある期間の宣言だけで、アクセスの記録もツールの実行も止めない。`shorten_forward_period` は24時間以上先の末尾だけを宣言から外せ、開始の24時間前までなら全体を取り下げられる。開始前24時間を切ってからの短縮は `shortened_after_start` になり、宣言した研究は事前チェックの review 回答を失う(良い所で打ち切る経路を塞ぐ)。確認・事前チェック・全ての記録応答・観測ツールの要約に、宣言とそれに重なるアクセスの件数(研究別、記録時期、目的、出所、別々の分析の数)を出す。記録応答は自分の記録時点の状態を再現するので、同一の再試行は同じ内容を返す。OOS 事前チェックは契約 v2: `research_id` を受け取り、宣言があって研究IDなし・他研究の宣言・宣言期間と不一致・未終了・開始後の短縮はすべて blocked。宣言した研究が宣言期間ちょうどを終了後に確認しても review_required 止まりで、宣言は未使用の証明にならないことを理由に明記する。他研究の事前チェックは終了後も永久に blocked。宣言ジャーナルが読めないとき、記録経路はアクセスを追加したうえで各欄を `unavailable`(理由付き、0件とは書かない)にし、確認・事前チェック・宣言・短縮は失敗側に閉じる。宣言側のロック待ちは2秒で、タイムアウト後30秒は記録経路が読みを飛ばす(古いロックが台帳のロックを30秒握らないように)。宣言行に書き込み時の台帳件数と、その位置の記録の指紋(access_id と記録時刻)を持たせ、台帳が切り詰め・差し替えられたら、記録が増え直しても正しい台帳を戻すまで検出し続ける(途中の記録の書き換えと、最後の宣言行より後に記録されたアクセスの消去は検出できないと明記)。時計の逆行も検出する。確認ツールの入力は strict にした(`research_id` を黙って捨てていたのを拒否)。設計メモ(3回のレビューと差分確認)と実装計画(レビューと差分確認)を経て6段階で実装。台帳1万件・宣言200件で、確認と事前チェックが約65 ms、宣言が約73 ms、記録の追加コストが約5 ms。変異テストは段階ごとと最後の全体で実施(最終169件、生き残りは等価の4件のみ)。コードレビュー(APPROVE WITH FINDINGS、MEDIUM 1・LOW 4・NIT 7)を反映し、再レビューと差分確認を経た。主な指摘: 件数だけの巻き戻り検出は、記録経路が追記を続けるため台帳が件数を取り戻すと消えていた(設計を rev 3.5 に改訂し指紋を追加)、大文字小文字だけ違うパスの同一判定漏れ、観測ツールの応答についての文書の誤り。自分でも、キューのタイマーを unref していたため Node 20 ではタイムアウトが発火しない問題を見つけて直した(CI は Node 22 も回す)。契約は docs/FORWARD_PERIOD.md

見送り: 承認・claim・監督の仕組みの MCP 化(研究ごとの個別性が高く、汎用化すると穴が出やすい。研究テンプレートで扱う)。予測・シグナル系ツールの追加(探索の経路を増やすだけになる)。

### #102 全ソースレビューで確認した不具合の修正 (着手, 2026-10-02〜)

- **レビュー対象**: `6c110326602ff92d6a2a1910e81d6f89c6aa6996` (0.1.19)。MCP/CDP・保存/収集・研究統計・Bookmap/配布を5担当と主担当で分担し、静的確認とローカル反例によって以下を確認した。関連する複数経路を同一課題へまとめ、P1 6件・P2 18件・P3 2件の計26項目とする。全項目は未修正・未着手。
- **検証の位置づけ**: レビュー時の `npm test` は単体1,289件、Java4クラス、Replayテストがすべて通過したが、以下の反例は既存テストで検出できていない。全行/全分岐の網羅、実機E2E、Windowsネイティブ実行、既存保存データの汚染有無の確認は未実施。レビューで本番データの破損や資格情報の実漏洩を確認したとはしない。
- **範囲**: 汎用MCP・収集・保存・アドオン・配布の品質改善のみ。新手法や非公開の研究結果を公開対象へ移さない。今回のバックログ追記自体ではコード・ジョブ・チャート・保存台帳を変更しない。
- **進捗**: 102-36 ✅ (2026-10-15、0.1.43 で配布)。`appendUnlocked` を呼ぶストアを洗い出した。`AppendOnlyFirstSeenLog` の上のものは19(17ファイル。`oandaHistoricalFx.ts` と `policyRateOfficialHistory.ts` は2つずつ持ち、前向き期間の宣言は期間の利用の記録から書く)。ほかに自前のログが3つあり、分析のジャーナルと戦略研究のジャーナルは読み込みで時刻の順を見ず、マクロの驚きの証拠は追記の前に自分で確かめる。読み込みが拒む記録(最後の記録より前の時刻、続かない sequence、初見の日より後の観測日)を、書く前に拒まずに書けたのは6つ。3つの heartbeat(first-seen の収集・政策金利の収集・研究の収集)は何も確かめていなかった。そのため時計が戻ったとき、また時刻を採ってからロックを待つ間に後の時刻の実行が先に書いたときに、前の時刻の heartbeat を書き、以後の読み込みが生存確認も含めてすべて失敗した。COT・政策金利(TradingView)・実質金利のストアは、追記する版をログの最後とだけ比べていた(102-29・102-41)ので、一括の中で後の版が前の版より前の時刻だと書いた。COT は、観測日が初見の日より後の版も書いた(ほかのストアは記録の検査で拒む)。6つとも、ロックの中で追記の直前に `assertAppendableUnlocked` を通し(heartbeat は1件、ほかは追記する版の一括)、通らなければ何も書かずに拒む。変更のない版は従来どおり数えるだけで書かないので、102-29・102-41 の扱いは変わらない。拒まれた heartbeat の実行は失敗で終わり、後の時刻の heartbeat が残る(時刻を詰めて書くと実行の時刻を偽るので、そうはしない)。一括の容量も書く前に確かめるようになり、上限を超える一括が途中まで書かれることもなくなった。残りの13(FX の収集の3つ、先物の建玉、公式の政策金利とその生の取得、スライスの集計・予測損失・リスク予測のバックテスト・実現共分散のジャーナル、期間の利用の記録、前向き期間の宣言、研究の試行)は、すでにロックの中で追記の前に `assertAppendableUnlocked` か同等の確認をしていた。テストは、直した6つで、最後の記録より前の時刻の追記(一括の中の逆順と、COT の初見の日より後の観測日を含む)が拒まれ、ファイルがバイト単位で変わらず、ログが読めることを確かめる(`clockBackwardsStores.test.mjs`。6件とも修正前のコードで失敗した)。確認はあったがテストのなかった4つ(予測損失・リスク予測のバックテスト・実現共分散のジャーナルと公式の政策金利の生の取得)にも同じテストを足した。レビューを受けて3つを直した。時計が進んでから戻ったときの未来の時刻の heartbeat は、時計がその時刻に追いつくまで後の heartbeat をすべて拒ませるのに、生存確認では新しく見えて健全のままだった(first-seen は予定の実行に間に合ったとし、政策金利は営業日の経過が0、研究は経過が負で確認そのものが失敗した)。3つの heartbeat の coverage は、最後の heartbeat が基準の時刻より後で、ログを読んだ時刻より1分を超えて後なら `latest_in_future` とし、生存確認はそれを `policy_rate_clock_ahead`・`research_clock_ahead`・`first_seen_clock_ahead`(FX の日次の収集は最後の日次の取得で `fx_history_clock_ahead`)として古いと判定し、通知する(経過は時間で、負の値。0.01時間単位で0から遠い方へ丸め、0とは出さない)。確認がログを待つ間に書かれた heartbeat と、1分以内の進みは知らせない。研究の負の経過で確認が失敗することもなくなった。研究と政策金利の収集は、heartbeat が拒まれても、すでに書いた行や値の結果を `heartbeat: null` で出力してから、そのエラーで終了コード1にする(first-seen の収集と同じ)。一括が丸ごと拒まれることを、COT のファイルの上限を超える一括のテストで固定した(102-36 の前のコードでは失敗する)。

#### 優先度P1: 配布・資格情報・証跡・判定の重大問題

| ID | 場所 (レビュー時の行) | 再現条件と影響 | 修正方針・固定する回帰テスト |
|---|---|---|---|
| 102-01 ✅ | `src/collectionCli.ts:83`, `src/collectionHealthCli.ts:144` | npmのシンボリックリンク経由では `import.meta.url` と `argv[1]` が一致せず、収集も監視も処理なしで終了0。直接実行で拒否される不正引数もリンク経由では無出力で成功する。 | 他の公開CLIと同じ実パスを使う入口判定へ統一。直接実行・npm形式のリンク・モジュールimportを分け、リンク経由の引数拒否と実処理の呼び出しをテストする。 |
| 102-02 ✅ | `src/redact.ts:27` | `Authorization: Bearer TOKEN` が `Authorization: *** TOKEN` となり、資格情報が残る。Basicも同型。ページ例外からstderr/MCPエラー応答へ伝わる経路がある。 | 認証方式と資格情報を一緒に伏せる。Bearer/Basic、再度のredaction、複数行、CDP例外から応答/ログまでの統合テストを追加する。 |
| 102-03 ✅ | `src/cmeDailyBulletin.ts:65` | TOTAL行の最大値をOIとするため、出来高500,000・OI376,079の行からOI500,000を返し、公式first-seen系列へ保存できる。 | 最大値ヒューリスティックを廃止し、列の意味・PDF配置に基づいて抽出する。出来高がOIより大きい行、空列、項目の並び、曖昧な抽出の拒否をテストする。 |
| 102-04 ✅ | `src/analysisOutcome.ts:271`, `src/dueAnalyses.ts:40` | 期限経過だけで履歴不足の分析を `complete/no_terminal_event` にする。10:15までの履歴で完了、10:30の足追加で損切り到達へ変わる。完了記録は自動再評価から外れる。 | 期限までの評価証拠・欠損を確認し、証拠不足を完了にしない。短い履歴、途中欠損、期限境界、追加履歴での再評価とdue選出をテストする。 |
| 102-05 ✅ | `src/futuresOpenInterestHistory.ts:192`, `src/firstSeenStore.ts:187` | OIが同値で速報から確報へ変わる場合、取得時刻の逆行が追記前検査を通る。追記成功後の全読み込みは `first_seen_at moved backwards` で失敗する。 | 数値またはpublication statusを変更して追記する全候補へ時刻不変条件を適用。状態だけの改訂、時刻逆行拒否、拒否後も既存台帳が読めることを実ストアでテストする。 |
| 102-06 ✅ | `src/marketSnapshot.ts:185`, `src/calendar.ts:132`, `src/tradeDecisionContext.ts:410` | カレンダー取得が現在以降なので、5分前の重要指標が発表後の禁止時間(既定15分)の判定へ入らず `trade_ready` になる。 | 設定された発表後禁止窓を含む取得期間を明示し、取得件数上限による欠落も考慮する。発表前/後と境界、ソース呼び出しのfrom、最終 `wait` 判定を統合テストする。 |

#### 優先度P2: 保存・取得・研究契約・チャート操作の整合性

| ID | 場所 (レビュー時の行) | 再現条件と影響 | 修正方針・固定する回帰テスト |
|---|---|---|---|
| 102-07 ✅ | `src/firstSeenCollection.ts:78,87`, `src/collectionCli.ts:69` | COT/実質金利の取得がresolveすれば、保存失敗・availabilityなしでも収集を成功扱いし、正常heartbeatを記録する。既存coverageが読めるだけでは新規追記失敗が見えない。 | 取得成功と証跡保存成功を分離。providerの保存結果を確認し、失敗をpartial/非0終了・異常heartbeatへ伝える。保存だけ失敗する実ストア/通知経路をテストする。 |
| 102-08 ✅ | `src/firstSeenStore.ts:169,240`, `src/analysisJournal.ts:427`, `src/strategyResearchJournal.ts:460`, `src/evaluationLog.ts:92` | 完全なJSONでも末尾改行がない行を読み取り時に受理し、次の追記で `}{` に連結して台帳を壊す。追記は成功を返すが次回読み込みが失敗する。 | 追記前にJSONL framingを検証し、不完全な末尾を拒否する。無改行の最終行がある全該当ストアで、追記拒否と原本不変をテストする。 |
| 102-09 ✅ | `src/officialPolicyRateSources.ts:273`, `src/policyRateOfficialHistory.ts:146` | 再取得時に変化点が消えると、古い変化点が更新されない。原典が4→5から4→4へ改訂されても `getRevisedSeries/getLatest` は5を残す。 | ダウンロード単位のsnapshot所属と消えた変化点を扱い、最新改訂系列を一貫して再構成する。変化点消失・再出現・取得範囲短縮を区別し、原本/旧vintageを保持するテストを追加する。 |
| 102-10 ✅ | `src/officialPolicyRateSources.ts:240,268` | ECB CSV/BoC JSONの空欄を `Number("")` で0へ変換し、真のゼロ金利決定と同じ形で保存・coverage算入する。 | 空/空白を数値化前に拒否または明示的欠測へ分類。空欄、空白、実際の `0`、不正数値を分けるテストを追加する。 |
| 102-11 ✅ | `src/futuresOpenInterestCmeCleanupMigration.ts:45`, `src/futuresOpenInterestMigration.ts:43` | 移行で `report_status` を渡さない。同値の速報/確報2版が状態nullの1件へ潰れ、publication vintageを失う。 | 状態を移送・重複判定へ含め、旧レコードの状態不明と既知状態を区別。両移行について同値2版の保持、再実行、意図した除去以外の記録不変をテストする。 |
| 102-12 ✅ | `src/oandaHistoricalFx.ts:78,194,202` | 未確定足を除外したページを完了checkpointにする。同一範囲を後で再実行しても保存ページを再利用し、後に確定した足を取得しない。 | 未確定末尾を持つページを再取得対象として扱う契約を定め、確定済みのcheckpoint/raw証跡を保持。未確定→確定の再実行で末尾を回収し、他ページを重複取得しないことをテストする。 |
| 102-13 ✅ | `src/macroSurpriseCoverage.ts:63,64` | `asOf=12:30` に対し12:31取得のactualを適格件数へ算入する。storeの `getEligible` とcoverage/readinessのPIT結果が不一致になる。 | `asOf` 時点で既知の記録だけで取得開始・適格・待機を評価する。境界と未来のconsensus/actual、storeとの一致をテストする。 |
| 102-14 ✅ | `src/carryPanelPrimaryTest.ts:207,217` | 共通価格日の配列位置で20日を数え、欠損日を詰めるため固定営業日グリッドと窓が変わる。40営業日のリターンを20日として年率化する反例がある。 | 事前登録した `2026-07-28` 起点のグリッドと20営業日のendpointを守り、必要価格がなければ除外/不足を報告。欠損追加で他アンカーが動かないテストを追加。common-date方式を明記した依存診断を同じ不具合とは扱わない。 |
| 102-15 ✅ | `src/eventStudyFalsificationAudit.ts:344`, `src/leadLagFalsificationAudit.ts:83` | Yield/priceとlead/lagの監査が評価不能な複製をfalseの棄却として数える。最小件数を満たせない3複製でもcomplete・evaluated=3・候補率0を返し、分母を水増しする。 | evaluabilityを候補判定と分離し、評価不能seed・失敗・評価済み分母を返す。全件不足/一部不足/真の棄却を区別する。修正後の校正値は旧率と別証跡で測定する。 |
| 102-16 ✅ | `src/macroEvent60mStudy.ts:93`, `src/macroEvent60mPreflight.ts:38` | 保存済みcoverage要約を信頼し再計算しない。12か月の正常要約を残したままイベントを1件へ減らしても両経路が受理する。 | M15側と同様に実イベント/非公表免除からcoverageを再導出。要約と内容の不一致をstudy・preflight・CLI経由で拒否するテストを追加する。 |
| 102-17 ✅ | `src/sessionHandoffStudy.ts:162` | candidateBarsが前日/当日だけのため、23:00〜02:00のhandoffで翌日の有効足が欠落する。同じ価格/時計を12時間ずらすとイベントが出る。 | prior/handoffの相対窓が必要とする日付を全て取得。日跨ぎhandoff、日跨ぎprior、複数priorの組み合わせと時刻平行移動をテストする。 |
| 102-18 ✅ | `src/strategyRegimeEvaluation.ts:57`, `src/strategyStress.ts:61` | 閉じた取引のequity DDを決済順でなくentry/台帳順で計算。重複保有の反例で実際60に対し120を返す。 | 実現損益をexit時刻で順序化し、同時刻のtie規則を固定。重複保有、台帳の並べ替え、通常の非重複取引を両評価経路でテストする。 |
| 102-19 ✅ | `src/pineAudit.ts:4`, `src/researchProtocol.ts:78` | 文字列内の `https://` をコメントとして削除し、その後の文字列除去が実コードまで飲み込む。後続の `request.security` 等が警告なしになる。 | 文字列/コメントを区別した走査へ変更。URL、quote/escape、行/ブロックコメント、複数危険構文、protocol側の警告伝播をテストする。 |
| 102-20 ✅ | `src/cdp.ts:115,224,253`, `src/server.ts:317` | 指定timeoutがHTTP discovery/WS接続待ちには効かず、接続が停滞すると共有チャート操作キュー・ロックを保持する。 | 接続段階にも有限の期限・失敗後の再接続を設ける。HTTP/WS停滞、タイムアウト後のキュー回復とロック解放をローカルfakeでテストする。 |
| 102-21 ✅ | `src/chartTransaction.ts:57`, `src/server.ts` の `set_symbol` | `EURUSD` が `OANDA:EURUSD` へ正常解決しても厳密な入力文字列比較で失敗し、元のチャートへ復元する。ツールはexchange prefix省略を許している。 | 変更要求の解決済みcanonical symbolと研究証拠の厳密束縛を区別する。prefix省略の正常切替、別銘柄への誤解決拒否、rollbackをテストし、研究束縛を緩めない。 |
| 102-22 ✅ | `src/tradingview.ts:2472` の `runBacktest` | 一時strategy追加後のレポート取得/整形が例外になると削除処理へ到達しない。create成功・report getter例外でstudyが残る。上位実験処理もstudy IDを受け取れずcleanupできない。 | 成功時のkeep指定以外は例外でもcleanupするfinallyへ整理。取得/整形例外、timeout、削除自体の失敗と元原因保持をin-page fakeでテストする。 |
| 102-23 ✅ | `bookmap-addon/src/main/java/jp/bushido/bookmap/{FlowSweepReplay.java:29,FlowSignalResearch.java:153,FlowSignalDisplay.java:128}` | 不正価格の正サイズ約定を飛ばす際、そのSELL/UNKNOWNによるSweep状態リセットも飛ばす。BUY100、BUY101、UNKNOWN/SELL101.5、BUY102で連続3約定Sweepを出せる。 | データ拒否をシーケンス継続と混同せず、正サイズの拒否約定で連続性を無効化する。Replay/表示/研究の各adapterで反対/不明方向と拒否価格をテストする。 |
| 102-24 ✅ | `FlowCollector.java:45`, `src/platformSupport.ts:27,29` | macOS/WindowsでCollectorの `~/.tradingview-mcp/bookmap-data` とreader既定の `/Volumes/HD/bookmap_data` /LOCALAPPDATA側が一致せず、既定設定同士では保存セッションを発見できない。設定による明示整合は可能。 | 既定の場所を統一するか、初期設定で一致確認を必須にする。各OSの既定・環境変数override・実際の保存先からの発見と文書を対称に検証する。 |
| 102-27 ✅ | `src/redact.ts` | 102-02 の差分確認で見つかった、元からある伏せ漏れ。`access_token`・`refresh_token`・`accessToken` など snake_case/camelCase のキー、URL フラグメントの `#access_token=`、`HTTP_AUTHORIZATION`・`authorizationHeader`(`\b` の境界)、`client_secret`・`password`・`Cookie`/`Set-Cookie`・`session` には規則がない。汎用規則の値は `%`・`:`・`,` で止まる。URL エンコードされたヘッダー、userinfo のパスワード中の `@`、二重にエスケープされたJSON、値が名前より先の HAR、行をまたいだ資格情報、方式名のない名前と値の組(102-02 で過剰な伏せを避けるため意図的に除外)も残る。 2026-10-04 の追加レビューでは、util.inspect が JSON 文字列を包んだ形(バックスラッシュは二重、引用符はエスケープなし)、三重にエスケープされた JSON、内側の引用符を一重にしかエスケープしていない壊れた形も残ると分かった(いずれも以前から)。 | キーの境界を `(?<![a-z0-9])` 系に改め、キーの一覧を広げる。値の文字種を広げ、フラグメントとエンコード形を扱う。102-02 と同じく、既存の各形と通常の診断文が残ることを表で固定し、変異テストと敵対的入力の時間を確かめる。 |
| 102-29 ✅ | `src/cotFirstSeenHistory.ts:65-66`, `src/cot.ts` getHistory | 102-07 の差分確認で判明。COT ストアの「時計の逆行」検査が変更のない候補にもかかるため、MCP サーバーが同じ COT ログへ、収集の `observedAt`(ロック取得前に採る)より後の時刻で先に書き込むと、収集の全行が保存済みでも `available_at` が null になり、収集が誤って partial になって通知される。窓は狭く次回で回復する。 | 実質金利のストアと同じく、追記する候補だけを検査する(またはロック内で時刻を採る)。同時書き込みの再現テストで固定する。 |
| 102-32 ✅ | `src/analysisJournal.ts`(recordOutcome・重複判定・compareRank)、`src/dueAnalyses.ts` | 102-04 の差分確認で判明。0.1.21 以前は期限の経過だけで到達なしの結果を完了にしたため、履歴が期限まで届かない完了記録が残っている。追記のみのジャーナルでは置き換えられない(後から到達が見つかると「終端の食い違い」で拒否、同じ結果は重複扱い、incomplete は complete より下位)。due 選出は今は `legacy_complete_without_coverage` として示すだけ。期限まで届いていても窓の途中に欠測のある旧記録(102-04 の追加修正前)は、記録に足の並びがないため見分けられない。欠測より後の足で決まった旧版の到達(target_before_stop・stop_before_target)も同様で、校正には勝ち負けとして入っている。 | 証拠が期限まで届かない到達なしの完了を、届く評価や到達ありの評価が置き換えられるよう、食い違いの規則・重複の鍵・順位を設計し直す(研究契約や成績への影響を記録)。置き換えまでの間は件数を報告し、拾い直しが繰り返されず期限の来た分析を締め出さないことをテストで固定する。 |
| 102-33 | `src/analysisOutcome.ts`(欠測の判定)、`src/tradingview.ts`(銘柄情報) | 102-04 の追加修正で判明。足だけでは欠測と休場を区別できないため、窓の中の空白は休場でも `gap_in_evaluation_window` になり、週末・日々の休止(CME の1時間など)・取引のない足をまたぐ分析は自動では完了しない。 | TradingView の銘柄情報の取引時間(session)・祝日・タイムゾーンを読み、取引時間外の空白だけを休場と認める。祝日データの形式を実機で確かめ、載っていない空白は欠測のまま。夏時間の切り替え、祝日、半日取引、日々の休止、取引のない足をテストする。 |
| 102-34 ✅ | `src/dueAnalyses.ts`、`src/analysisJournal.ts`、`src/server.ts` の `evaluate_due_analyses` | 102-04 の追加修正の差分確認で判明。同じ結果の再評価はジャーナルに何も残さず、評価に失敗した分析も何も残さないため、due 選出には最後に見た時刻がない。未決の分析は今の結果を最初に記録した順に並び、解決しない古いものが残りの枠を取り続ける。証拠を記録しない旧版の曖昧や期限のない曖昧・欠測の結果は、毎回同じ結果で拾い直される(後ろの組なので締め出しはしない)。評価に失敗し続ける分析は前の組に残る(以前から)。また、最新の記録は `evidenceThrough` の新しさで選ばれるため、期限前の `ongoing` の後に `evidenceThrough` が null や古い記録(履歴が分析時点まで届かない、短い時間足での評価の後)が付いても `ongoing` が最新のまま残り、前の組で枠を取り続ける(以前から)。 | 再評価の時刻と失敗を記録し(ジャーナルの軽い追記か別ファイル。追記のみの重複規則と件数の増え方を設計)、未決・失敗の分析を最後に見た時刻の古い順に巡回する。due 選出の組分けは最も新しく記録された結果で行う(`journal.list` に記録順の最新も載せる)。失敗が続く分析を締め出さず、期限の来た分析も締め出されないことをテストする。 |
| 102-35 | `src/officialPolicyRateSources.ts` (SNB), `src/policyRateOfficialHistory.ts` | 102-09 の差分確認で判明した、元からある問題。SNB の観測日は月末なので、当月の行が変化点だと月末の日付が取得日より後になり、`observation_date is after retrieved_at` でその回の取り込み全体が拒否される。 | 当月の行を未確定として扱う(読み飛ばすか、月末ではなく取得日までに限る)かを決め、当月に変化がある export で取り込みが止まらないことを確かめるテストを追加する。 |
| 102-36 ✅ | `src/oandaHistoricalFx.ts`(FX history の manifest・page checkpoint のストア)、`AppendOnlyFirstSeenLog.appendUnlocked` を直接呼ぶ他のストア | 102-12 の差分確認で判明した、元からある問題。FX history の manifest と page checkpoint のストアは、追記の前に初見時刻の逆行を確かめないため、時計が戻った追記をそのまま書き、以後の読み込みがすべて `first_seen_at moved backwards` で失敗する。他の多くのストアは自前で確かめているが、heartbeat なども含めて漏れがないかは未確認。 | 追記の前に `assertAppendableUnlocked`(または同等の確認)を通し、時計が戻った追記を何も書かずに拒否する。`appendUnlocked` を直接呼ぶストアを洗い出し、確認のないものを同じ形にそろえ、時計が戻ったときに書かないことをテストする。 103-5 で FX の収集のマニフェスト・ページのチェックポイント・取得の記録はそろえた(時計が戻った追記を何も書かずに拒み、テストで固定)。残りのストアも洗い出し、確認のなかった6つ(3つの heartbeat と、COT・政策金利・実質金利の一括の中の順序、COT の観測日)をそろえた。レビューを受けて、未来の時刻の heartbeat を生存確認が `<collector>_clock_ahead` として知らせ、heartbeat を拒まれた研究・政策金利の収集も結果を出力する。 |
| 102-37 | `src/carryPanelPrimaryTest.ts`(`from` の曜日検査)、`src/carryPanelPreflight.ts:58-59`、`src/server.ts` の `run_carry_core_primary_test` | 102-14 の差分確認で判明した、確かめていない前提と元からある問題。日足の日付は足の始まりの時刻から作るため、OANDA の日足がニューヨーク 17:00 のセッション開始で刻まれていれば日付は日〜木になる(CME の日足は前日 UTC 22/23 時と確認済み、依存度診断の実測の最終日 2026-07-26 は日曜)。凍結契約の格子は常に火曜で、火曜の日付の足があるので影響はないが、金曜を `from` にすると起点がすべて価格なしになり、`from` の月〜金の検査は実在する日曜の日付を拒否する。`carryPanelPreflight` も月〜金の位置で数えており、金曜の起点が常に価格不一致になりうる。過去の `as_of` で主検定を実行すると、`to` の日の足が `as_of` より後に確定していてもその終値を使う(新旧とも)。 | 実データ(TradingView の OANDA 日足、利用者の操作で取得)で日付の付き方を確かめる。日〜木なら、格子と `from` の検査、`carryPanelPreflight` の数え方を、足の日付の付き方に合わせて見直す。過去の `as_of` では、その時点で確定していた足だけを使う。 |
| 102-38 | `src/eventStudyFalsificationAudit.ts`、`src/leadLagFalsificationAudit.ts`(校正の実行) | 102-15 で、評価できない複製を分母から外すよう監査の版を改めた(イベント研究の標準 v3・v4、先行・遅行の実行器 v6〜v9)。旧版で記録した校正値(先行・遅行 v3 の共有クラスター型ボラティリティの率、イベント研究 v1・v2 の率など)はその版の証跡として残るが、新版の校正値はまだ測っていない。評価できない複製が1件もない設定では数値は旧版と同じになる。先行・遅行は定義のハッシュが変わるため旧版の inputHash では照合できないが、イベント研究は入力のハッシュが変わらず、同じハッシュが旧版(v1・v2)と新版(v3・v4)の別の分母を指すので、記録には版の名前を必ず添える。範囲外: 先行・遅行の符号反転の方式は、短い系列ではラグごとの帰無分布が使えず関門が原理的に通らない(`leadLagRelationships.ts` が符号反転でも循環シフトの数を求める設計による。102-15 で評価不能として扱うようになった)。 | 研究で使っている設定ごとに、新版で校正を測り直し(計算量が大きい)、評価済みの件数と評価不能の seed を含めて、旧版の率とは別の証跡として記録する。結論(名目水準を超えるか)が旧版と変わるかを確かめる。 |
| 102-39 ✅ | `src/firstSeenStore.ts` の `acquireFileLock`、`src/chartOperationLock.ts` の `acquire` | 0.1.31 のリリースの CI(Windows)で判明した、元からある問題。ロックの取得は、排他作成の失敗のうち `EEXIST` だけを「他のプロセスが持っている」とみなして待つ。Windows では、他のプロセスが削除している途中のロックファイル(解放の処理が読み取りのハンドルを開いた後に削除する)を開くと `EPERM` が返ることがあり、待たずに「unable to acquire ... history lock」で失敗する。`backtestSliceJournal.test.mjs` の「independent processes use the existing durable file lock」が1回失敗し、再実行では通った(直近40回の CI で初めて)。Windows で同じ記録へ複数のプロセスが同時に追記すると、まれに追記が待たずに失敗する。チャート操作のロックも同じ作り。 | Windows では、ロックの作成で返る `EPERM` を、ロックのパスがある(または削除中の)ときに限って競合とみなし、期限内で待つ。期限を過ぎたら従来どおり時間切れにする。チャート操作のロックにも同じ扱いを入れる。競合の扱いは `EPERM` を注入する単体テストで固定し(macOS では再現しない)、Windows の CI で通ることを確かめる。 |

#### 優先度P3: 成果物保全・旧ビルド経路

| ID | 場所 (レビュー時の行) | 再現条件と影響 | 修正方針・固定する回帰テスト |
|---|---|---|---|
| 102-25 ✅ | `src/priceActionTrapReproductionCli.ts:30,39` | 既定出力名を再利用する `writeFile` が既存の再現証跡を無確認で上書きする。途中停止で以前の成果物を失う可能性もある。 | 成果物の不変性/再生成方針を明示し、他の証跡CLIに倣った排他的・耐久的publicationを検討。既存ファイル、同一定義再送、競合、書き込み失敗での旧証跡保持をテストする。 |
| 102-26 ✅ | `bookmap-addon/build.sh:52`, `bookmap-addon/src/test/java/jp/bushido/bookmap/FlowSignalEngineTest.java:38` | SDKなしの旧shell buildはengine/markerだけをcompileするが、テストは `FlowSweepReplay` を参照するためコンパイル失敗。Node版buildは同クラスを含む。 | 旧shell経路をNode版へ委譲または同じsource集合に統一。SDKなしの旧wrapper実行を固定し、サポートしないなら廃止/文書化する。 |
| 102-28 ✅ | `src/migrateFuturesOiDatesCli.ts`, `src/migrateFuturesOiCmeCleanupCli.ts` | 102-01 の差分確認で判明。2つの移行スクリプトには入口判定がなく、モジュールとして import するだけで移行が走る。現在は `npm run migrate:*` からしか起動されず、ほかのモジュールからの import もない。 | 他の CLI と同じく `if (isCliEntrypoint(import.meta.url))` で囲み、静的チェックの例外一覧から外す。import しても移行が走らないことと、直接起動で従来どおり動くことをテストで固定する。 |
| 102-30 ✅ | `src/cot.ts` getHistory、`src/realYield.ts` loadLatest | 102-07 の差分確認で判明。クライアントが保存エラーを握りつぶすため、収集のログと通知には失敗の原因(ENOTDIR、8 MiB の上限、ロックの待ち時間切れなど)が出ない。 | COT は保存エラーの欄、実質金利は品質フラグの詳細など、原因を結果で運べるようにし、収集のエラー文へ含める。 |
| 102-31 ✅ | `src/realYield.ts` loadLatest | 102-07 の差分確認で判明。1月に前年分の改訂スキャン(`previous_year_revision_scan_failed`)が失敗しても収集は完了扱いになる。102-07 と同じ種類の隠れた partial。 | 収集では前年スキャンの失敗もそのソースのエラーとして扱うかを決め、テストで固定する。 |
| 102-40 | `src/fxCsvM1AggregationCli.ts`, `src/fxCsvFeatureScanCli.ts`, `src/macroSurpriseCoverageCli.ts`, `src/macroEvent60mCli.ts`, `src/macroEvent60mPreflightCli.ts`, `src/macroEventResponseCli.ts`; `src/barSeries.ts`, `src/backtestLedger.ts`(リンク先が既にあるとき) | 102-25 の作業と差分確認で判明。6つの CLI は既定の出力名(銘柄・入力名・契約から決まり、実行ごとに同じ)に `writeFile` で書くので、102-25 と同じく既存の成果物を確かめずに上書きし、書き込みが途中で止まると以前の成果物を切り詰めたまま失いえ、出力先のシンボリックリンクの先を上書きする。集計(`aggregated_at`)・特徴スキャン(`scanned_at`)・マクロの驚きの coverage(`asOf` に実行時刻)は実行時刻を含むので、同じ入力でも同じバイト列にならず、102-25 の「同じなら成功」はそのままでは使えない。また `barSeries.ts` と `backtestLedger.ts` の内容名の成果物は、リンク先の名前が既にあると(EEXIST)既存のファイルを同期せずに成功とする(102-25 の追加修正で直した、同期0回の「同一」と同じ形)。 | CLI ごとに成果物の性格(不変の証跡か、作り直してよい作業ファイルか)を決め、不変なら `publishImmutableFile` に、作り直してよいなら一時ファイルに書いて同期してからの rename(途中で止まっても以前のものを失わない)に移す。実行時刻を含むものは、比較から除くか、出力名に含めるかを決める。`barSeries`・`backtestLedger` は名前が既にあるときもファイルとディレクトリを同期する。既存ファイル・再実行・競合・書き込みの失敗・シンボリックリンクをテストする。 |
| 102-41 ✅ | `src/policyRateHistory.ts` observeMany、`src/policyRateOfficialHistory.ts` observeMany | 102-29 の作業で判明。どちらも「時計の逆行」の検査を変更のない候補にもかける。MCP サーバー(`src/index.ts`)と収集の CLI が同じログへ書くので、収集が観測時刻を採ってからロックを待つ間にサーバーがより後の時刻で書くと、収集の全ての版が保存済みでも一括が失敗する(102-29 の COT と同じ形)。 | 102-29 と同じく、追記する候補だけをログの最後の時刻と比べ、追記の前に検査する。別の書き手が後の時刻で書いた後の再取得を再現するテストで固定する。 |
| 102-42 | `src/analysisJournal.ts`(`readAllUnlocked`、ほかの読み込み) | 102-34 の差分確認で判明した、元からある問題。ジャーナル本体の読み込みは、symlink でないことを確かめた後に開いてから、通常ファイルかを検査する。ジャーナルのパスが FIFO に差し替えられると、読み込みの open が書き手を待ち続け、ジャーナルを使うツール(`evaluate_due_analyses`・`get_analysis_journal`・記録)が止まる。試行ログは 102-34 で直した。 | 試行ログと同じく、開く前に種類を検査し、待たない open(Windows 以外は O_NONBLOCK)で開いて、開いた後の検査も残す。ほかの追記のみのストアの読み込みに同じ形がないか確かめる。FIFO を置いても待たずに拒むテストで固定する。 |
| 102-43 ✅ | `src/researchPeriodUsage.ts`(readUnlocked)、`src/forwardPeriod.ts`(readUnlocked)、`src/forecastLossJournal.ts`、`src/riskBacktestJournal.ts`、`src/backtestSliceJournal.ts`、`src/realizedCovarianceJournal.ts`、`src/backtestLedger.ts`(readBacktestLedgerFile) | 103-4 の差分確認で判明した、元からある問題。これらのジャーナルは改行の厳密な検査のために `readBacktestLedgerFile` で読み、これは0バイトのファイルを `ledger input size exceeds limit or is empty` で拒む。最初の追記がファイルを作った後、書く前に失敗すると(ディスクが一杯など)0バイトのファイルが残り、以後は手で消すまで、期間の利用の記録(`record_research_period_usage`・`record_research_period_usage_batch`・`check_research_period_usage`・`preflight_research_oos`)と、`compare_forecast_losses`・`backtest_risk_forecast`・`summarize_backtest_ledger`・`compute_realized_covariance` が、台帳(ledger)を名指すエラーで失敗し続ける(実現共分散のジャーナルは proxy セットの照合と検索でも読まれる)。前向き期間の宣言のジャーナルは空のファイルを空として読んでいたが、読み込みが失敗した後に種類と大きさだけを見ていたので、他人が読める権限や他人の所有の空のファイルも受け入れていた。 | 研究の試行の台帳(103-4)と同じく、空の通常ファイルだけを空のジャーナルとして読み、それ以外の検査はすべて残す。FIFO も大きさ0を返すので、大きさだけで判定しない。空のファイルが記録なしとして読まれ次の記録が sequence 1 になることと、FIFO・空のファイルへのシンボリックリンク・ディレクトリ・他人が読める空のファイルを読み書きの両方で待たずに拒むことを、ジャーナルごとのテストで固定する。 |

#### 対応順序と完了条件

- **最初の修正群**: 102-01/02/07 (実行・redaction・収集成功の整合) を先に回帰テストで固定し、続いて102-03〜06 (OI・分析完了・発表後blackout) と102-08/11 (台帳保全・移行) を扱う。コード修正と既存データ修復は別作業とする。
- **保存データの影響確認**: 原本/旧artifactを読み取り専用で退避・ハッシュ保存したうえで、CME rawとのOI照合、状態改訂/逆行/JSONL framing、誤完了分析、公式政策金利のsnapshot整合を確認する。疑いのある範囲と確認済み範囲を区別し、自動的に旧台帳を修復・再取得・上書きしない。実際の漏洩が判明した資格情報だけは失効/交換を別途扱う。
- **研究契約の扱い**: 窓・母集団・DD・evaluabilityを直す場合は、凍結済み契約/結果/runnerを黙って置換せず、変更点と影響範囲を記録する。必要な再評価/再校正は別版・別証跡とし、旧校正を修正後規則の保証に使わない。候補封鎖や研究打ち切りを今回の修正だけで解除しない。
- **完了条件**: 各反例が修正前に失敗し修正後に通る回帰テスト、隣接経路・MCP/CLI/Java統合の検証、全体テスト、独立レビューを実施する。配布binはリンク経由、Windows差異はネイティブCI、チャートの復元/cleanupは必要な実機で確認し、未確認範囲を残す。項目ごとに状態を更新してから公開版・必要な再接続/ジョブ更新を扱う。

### #103 研究の基盤となる汎用の機能 (着手, 2026-10-10〜)

- **位置づけ**: 非公開の研究の作業領域から出た、リポジトリに入れる汎用の機能だけを扱う。研究の設計・結果・判断は作業領域で扱い、ここには書かない。
- **進捗**: 103-11 ✅ (2026-10-18、0.1.44 で配布)。0.1.43 の独立したセキュリティレビューの指摘(中1・低4・情報1)を直した。中(M1): `--split` の書き出しと `publishImmutableFile` は、一時ディレクトリを mkdtemp で作った後は名前で使い、最後に(信号のときも)同一性を確かめずに名前で消していた。グループか他人が書けてスティッキービットのない出力先では、他のユーザーが一時ディレクトリを脇に移してシンボリックリンクを置くと、実行はリンク先の番号の名前のファイルを消し、リンク先の `<dir>/<番号>` を部分として共有のディレクトリにハードリンクし(0700 のディレクトリだけが守っていた 0644 のファイルが共有の利用者に読めるようになる)、リンク先にファイルを作った。POSIX では、realpath した出力先のディレクトリ(すべての部分のディレクトリ)が、スティッキービットなしにグループか他人が書けるとき、または本人でも root でもない所有者のとき、両方の関数とも何も書かずに拒む(`; nothing was written`)。一時ディレクトリの同一性(bigint の lstat、本人の 0700)を作った直後に記録し、一時ファイルを作る前と後、リンクの前に確かめ、リンクの前は一時ファイル自身の同一性も確かめる。実行が終わるとき(信号のときも)消すのは、この実行が作った一時ファイル(dev/ino が一致するもの)と、それで空になった一時ディレクトリだけ(殺された実行の一時ディレクトリの片付けは番号のファイルの規則のまま)。`publishImmutableFile` も一時ディレクトリを名前で再帰的に消さず、同じ方法で消す。検査するのは出力先のディレクトリ自身で、親は見ない。制限は `docs/FX_HISTORY_EXPORT.md` に書いた。あわせて、`tradingview-mcp-export-fx-history` は `--output` の親を lstat していたので、macOS の `--output /tmp/x.json` を拒んでいた(/tmp はシンボリックリンク)。親を realpath してからディレクトリか確かめ、書き出しと同じ出力先の検査を生の応答を読む前に行う。`--output` 自身がシンボリックリンクなら(`--split` なしで)生の応答を読む前に拒む。低(L1): ロックの名前のファイルを大きさの制限なく丸ごと読み、所有者は読んだ後に確かめていた(引き継ぎの印と墓石は所有者を確かめず、読み込みの例外も捕まえない)。他人の 600 MiB の疎なファイル1つで、そのディレクトリの `--split` の書き出しがどれも 1.3〜1.4 GiB のメモリを使って失敗した。fstat で所有者と大きさを先に見て、ロックは `<uuid> <pid>\n` なので128バイトまでしか読まず、それより大きいもの・他人のもの・開けないものは読まずに自分のものではないとして残す。それがセットのロックか引き継ぎの印の場所にあれば実行を拒む(他人のロックを拒むのは従来どおりで、読む前に拒む)。低(L2): 未来の時刻の記録は、時計を直しても、時計がその時刻に届くまで初見の記録(3つの heartbeat、COT・政策金利・実質金利、FX の取得の記録)の追記を止め続ける。新しい CLI `tradingview-mcp-repair-first-seen`(`npm run repair:first-seen`)は、`--store`(research-heartbeat・policy-rate-heartbeat・first-seen-heartbeat・cot・policy-rate・real-yield、`--instrument` を付けた fx-history)のログを、ストアと同じパスで、ストア自身のロックの下でストアと同じ検査で読み、今の時計より60秒を超えて先の時刻の末尾を示す(既定は何も変えない)。`--apply` では、その末尾をそのままのバイトで新しい `<ログ>.ahead-<時刻>.jsonl`(排他作成、0600、同期)に移し、残りを同じディレクトリの一時ファイル(ログと同じ権限、同期)に書いてストアの検査で読み直してから、ログに rename してディレクトリを同期する。ログがない、何も先でない、ログが読めない、ストアの書き方と違う(空行、最後の改行がないなど)ときは拒み、rename の前の失敗は書いたものを消して何も変えない。`fx-history` は取得の記録・マニフェスト・ページのチェックポイントを3つのロックの下で一緒に、取得の記録から直す(未来の時刻の取得は3つすべてに書くので、取得の記録だけを直すと次の取得がチェックポイントで止まる)。残る取得がマニフェストから消える内容を指すとき、残る記録がチェックポイントを失うときは、`--force` でも拒む。次の記録は移した最初の通し番号を再び使うので、このパッケージがその通し番号を、この CLI が見つけられないファイルに書く場合(`evaluate` の評価のログの実質金利の `history_sequence`、書き出し済みの FX の書き出しの通し番号と件数)は `--apply` に `--force` が要る。ほかのストアの通し番号は、コマンドやツールの出力にしか出ない(出力の `references` に書く)。生存確認の通知は、時計を直しても止まったままであることと、直すコマンドを名指す(README にも書いた)。低(L3): `AppendOnlyFirstSeenLog` はログを O_NONBLOCK なしで開いてから通常のファイルか確かめていたので、ログの場所の FIFO で、生存確認と収集がロックを持ったまま止まった。O_NONBLOCK を加え(Windows を除く)、通常のファイルの検査はそのまま。同じ形の読み込み(初見のログのロックの解放、評価のログ、分析と戦略研究のジャーナル、マクロのサプライズの証拠のロック、FX と公式の政策金利の生のアーカイブ、チャートの操作のロック)もそろえ、ソースを走査するテストで固定した。低(L4): COT の取得は、すべての行の報告日を初見の記録に渡すので、記録の時刻の日付より後の日付の CFTC の行が1つあると一括全体が拒まれ、その銘柄のすべての週の `available_at` が null になった。先物の建玉と同じく、記録の時刻の日付より後の行は記録に渡さず、`first_seen_skipped` に報告日と理由を返す(行そのものは取得したまま返す)。収集の誤りにも理由を入れる。情報(I1): `fxDailyCoverage` は毎日の取得だけで `clock_ahead` を判定していたが、取得の記録はどちらの起動の種類でも、最後の取得より前に始まる取得を拒む。どちらの種類でも最後の記録で判定し、`latest_recorded_run_at`・`latest_recorded_trigger` と問題の `trigger` で種類を示し、毎日の取得がない・遅れているより先に報告する(`docs/FX_HISTORY_DAILY.md`)。新しいテストは修正前のコードで失敗した(root でだけ走る1件を除く)。レビューの再現スクリプトは、修正後はどれも害を起こさない(M1 は出力先を拒み、スティッキーな共有で試しても一時ディレクトリの確認で止まって被害者のディレクトリは変わらない。L1 は 50 MiB のまま書き出すか拒む。L3 は生存確認がすぐ失敗を返してロックを残さない。L4 は実在の週を記録する)。2つの独立したレビューを受けて改めた。書き出し: 確かめるだけで何も書かない実行(すべてのファイルがすでに同じ内容)は、拒む出力先でも拒まない。`publishImmutableFile` は既存のファイルと比べてから出力先を検査し、`--split` は拒まれれば同じ内容であることを確かめるだけにする。`tradingview-mcp-export-fx-history` は、出力か部分のどれかがなく書く必要があるときだけ、生の応答を読む前に拒む。グループが書ける 0775 の出力先は引き続き拒むが、誤りにディレクトリ・権限・グループを書き、`chmod g-w,o-w '<dir>'` を案内する(umask 002 とユーザーごとのグループの Linux の説明を書いた)。一時ディレクトリをやめ、検査した出力先そのものに `.<名前>-<タグ>-<プロセス番号>-<乱数>.<番号>.stage`(O_CREAT|O_EXCL|O_NOFOLLOW、0600)を作る。一時ファイルの同一性は書き込みと同期の後に取り、リンクの前に確かめ、リンクの後に出力の名前を lstat して、一時ファイルと別のファイルなら(一時ファイルと同じ inode のときだけ消して)止まる。一時ファイルも同一性を確かめ直してから消す。古いものの片付けは新しい名前の一時ファイルと 0.1.43 の一時ディレクトリの両方を扱い、信号と消し戻しの保証は変わらない。出力先から `/` までの上のディレクトリをすべて検査する。ハードリンクを使えないか拒むボリューム(exFAT・FAT など、ENOTSUP・EOPNOTSUPP・EPERM・EXDEV)では別の出力先を案内し、何も書かなかったと言う。ACL と所有者を無視するボリュームでは検査が当てにならないこと、Windows では `%USERPROFILE%` の下を勧めること、他人の引き継ぎの印は始めは飛ばして引き継ぐときだけ拒むことを書き、「拒み、たどらない」の言い過ぎを直した(`docs/FX_HISTORY_EXPORT.md`)。修復: CME のゴールドの建玉(`futures-open-interest`)、公式の政策金利(`official-policy-rate`、履歴と生の snapshot の2つのログ)、マクロのサプライズの証拠(`macro-surprise`)を加えた(通し番号がほかで引かれないので `--force` は要らない)。時刻の逆行を拒む研究のジャーナル(試行・期間の利用・前向きの期間の宣言・予測の損失・リスクのバックテスト・バックテストの区間・実現共分散)は、記録が研究の判断でほかから通し番号で引かれるので直さず、時計が届くのを待つか手で直す手順を README に書いた。生存確認の通知は、その収集が同じ時計で書くすべてのストア(初見の収集は heartbeat・`cot`・`real-yield`・`futures-open-interest`、政策金利の収集は heartbeat・`policy-rate`)を名指し、`real-yield` と `fx-history` には `--apply --force` と書く。既定の実行はロックを取らない。`--apply` はロックを待たずに1回ずつ試し、1つでも取れなければ取ったものをすべて放してから待ち直す(1つを持ったまま別のものを待たない)。時刻はすべてのロックを取ってから取る。SIGINT・SIGTERM・SIGHUP では、待っている間はすぐにすべてのロックを放し、書いている間は次の区切りで止まる(2度目の信号ですぐ放す)。SIGKILL や停電で殺された実行の残り(サイドカー・一時ファイル・ロック)は次の既定の実行が報告し、`--apply` は古いロックを名指しして拒み、それを手で消した後は、移す末尾とバイトが同じサイドカーを使い直して2つ目を書かず、一時ファイルを消す。ログは生のバイトで記録に分けて書き戻す(UTF-8 でないバイトも保つ)。FX の修復が取得の記録かマニフェストを書き換えた後で止まると、書き換えたログとそのサイドカーを名指してもう一度の実行を促し(それで残りを終える)、ストアの失敗は「<ログ> は何も変えていない」と言う。残る収集が移す記録を要るかは、書き出しと同じく収集のキー・ページの範囲・生のハッシュで照合し、要れば名指して拒み、`--recollect` で移したうえで取り直す範囲を示す。FX の書き出しの時点の読み方は、件数に加えて最後の記録も比べる(修復で減ったログが新しい記録で同じ件数に戻りうる)。記録の時刻の日付より後の COT の行は、履歴・最新の報告・建玉の特徴量から除き、`future_dated_observations` として理由とともに別に返す(`first_seen_skipped` を置き換えた)。L3 の走査を、O_RDONLY のどんな書き方と、利用者の入力のファイル以外の `readFile`・`createReadStream` などに広げ、評価のログ・OANDA の流れ・マクロのサプライズの証拠・公式のマクロの出典などの読み込みを、リンクをたどらず FIFO で待たない `readRegularFile` にそろえた。直した振る舞いを確かめる新しいテストは修正前のコードで失敗した。2つのレビューの再現スクリプトは、修正後はどれも指摘の害を起こさない。2つのレビューの最終確認を受けて改めた。書き出し: macOS の link(2) は元に与えたシンボリックリンクをたどるので、一時ファイルの確認とリンクの間に一時ファイルの名前がシンボリックリンクに替わると、出力先がリンク先のファイルのもう1つの名前になったまま残った。リンクの後の出力先が、一時ファイルの名前にあるもの、その名前がたどる先のファイル、ほかにも名前があるファイル(この実行のリンクが作った名前なので、消してもファイルは失われない)のどれかなら、消す直前に同一性を確かめ直して消し、実行は失敗する。外付けのボリュームの根がグループか全員の書ける権限だと、上のディレクトリの検査でその中のすべての出力先が拒まれること(内部のディスクに書き出してから写すか、根の権限を締める)、一時ファイルの名前の `<index>` は0から数える部分の位置であること、Linux の POSIX ACL の書き込みの許可はグループのビット(ACL のマスク)に現れるので拒まれること、1つのファイルの書き出しが殺されたときの `.stage` は後の実行が消さないこと(0.1.43 と同じ)を書いた。修復: プロセスを名乗らないロック(マクロのサプライズの証拠のロック)を殺された実行のものと言わない。ストア自身が引き継ぐ年齢(60秒)より新しければ、持ち主が動いているか分からないので、何かが動く間は消さないよう言って待ち、古ければ既定の実行は残りとして報告し、`--apply` はストアの書き手と同じく引き継ぐ。`--recollect` は、移す記録を要る残る収集と取得を、そのログでその後に続く記録とともに移し、取り直す範囲を `collect_again` に示す。取り直すとその収集の内容が新しく記録され、その取得が書くチェックポイントに縛られるので、OANDA が同じ足を違うバイトで返しても書き出しが戻る(取り直すまでも、残った記録はそのまま書き出せる)。信号は次に止まれる区切りで効き(作っている途中のロックは、作り終えてから放す)、すべてのロックを放して、標準出力に要約、標準エラーに止まった理由を書いてから同じ信号で終わる(2度目の信号ではすぐ終わる)。ロックを取り直す間隔の上限を短くし(ジッターを含めて約0.2秒まで)、取れなかったロックから試すので、読み手が絶えず取るロックでも待ちの時間内に取れる。既定の実行は、ログがまだ持つ記録だけのサイドカーを中断した修復の残りとし、前の修復のサイドカーは別に示す。FX の取得の通知は、未来の時刻なのは取得の記録だと言う。シンボリックリンクをたどらない読み込みで、研究の収集の出力と評価のログのパスがシンボリックリンクだと生の ELOOP で失敗したので、パスとリンク先を名指して拒み、リンク先のパスを使うよう言う。研究の収集の出力の追記も O_NOFOLLOW で開き、ソースの走査はフラグの文字列で開く open も拒む(README に書いた)。直した振る舞いを確かめる新しいテストは修正前のコードで失敗した。103-10 ✅ (2026-10-15、0.1.43 で配布)。`tradingview-mcp-export-fx-history` に `--split` を足した。`--all` と `--format collections` のときだけ使え、マニフェストと取得の記録を1回(同じ時点で)読み、全体の書き出しを、それぞれ100万本までの部分に分けて `<出力から .json を除いた名前>.part01.json`、`.part02.json`…(2桁、足りなければ桁を増やす)に書く。収集はマニフェストの順に丸ごと1つの部分に入れ(次の収集で100万本を超えるときに次の部分に移る)、100万本を超える1つの収集は拒む。取得は、その内容の収集がある部分に入れる。全体は2000万本までで、部分の割り振りとともに生の応答を読む前に確かめる。どの部分も、同じ頭(`manifest_records`・`run_records` を含む)に `"part": { "index": i, "of": n }` を加えた、それだけで完結した書き出し。部分はすべて書くか、何も書かないか。出力先のディレクトリやシンボリックリンクは生の応答を読む前に拒む。部分は1つずつ1回だけ作り(一度に持つのは1つの部分の足だけ)、すでにファイルがある部分はそれと比べ、ほかは出力の隣の一時ファイルに書いて同期する。作れない部分(生の応答がない・ハッシュが合わない・チェックポイントが範囲を縛らない)や、違う内容のファイルがあれば、一時ファイルを消して何も書かない。すべての部分がそろってから、一時ファイルをまとめて置き(`created`・`identical`)、ディレクトリを同期する。置く途中で違うファイルが現れたときは、それまでにこの実行が作った部分だけを名指しして止まる(同じ内容だった部分は含めない)。書き出しはどれも、マニフェスト・取得の記録・ページのチェックポイントを同じ時点で読み(チェックポイントは1回だけ読んで範囲ごとに分ける)、同じ内容を2度持つマニフェストを拒む。100万本を超える `--all` の書き出しは `--split` を案内する。2度目のレビューを受けて、一時ファイルのディレクトリを `.publish-<出力名>-<プロセス番号>-XXXXXX` とし、次の同じ出力名の書き出しが、プロセスがもうないか1日より古いものを消す(動いている書き出しや別の名前のものは消さない)。SIGINT・SIGTERM では、置いた部分と一時ファイルを消してから終わる。部分は part01 を最後に置き(ほかを置いて同期し、同じ内容だった部分がそのままかを確かめてから)、置く途中の失敗では、この実行が置いた部分を(一時ファイルと同じファイルか確かめて)消す。クラッシュや停電では part01 のない部分が残りうるので、読み手は part01 から始め、その `part.of` 個をそろえる。そうした残りがあると次の書き出しは拒むが、その部分を、途中で止まった書き出しの残りとして消すよう名指す。部分を作れなかったときも何も書かなかったと言い、収集の URL のホストは生の応答を読む前に確かめる。3度目のレビューを受けて、書き出しは出力の隣の `.publish-<出力名>.lock` を始めから終わりまで持ち、同じ出力名の書き出しが同時に走れば後のものを何も書かずに拒む(プロセスがもうないか1日より古いロックは引き継ぐ)。これで同時の書き出しでも、part01 があれば組全体が書かれている。置いた部分を消し戻すときは part01 を先に消してディレクトリを同期し、残りを置いた順の逆に消す。この実行が置いたのではない part01 があれば何も消さない。誤りには、消した部分・もうなかった部分・別のファイルに替わっていた部分(残す)・消せなかった部分を分けて書く。信号を受けたとき、ほかのリスナーがあって終わらない場合は、中断したという誤りで終わる。古い一時ファイルのディレクトリは、本人のもの(所有者・0700)だけを、番号の名前の通常ファイルだけ消してから空なら消し、再帰的には消さない。4度目のレビューを受けて、ロックは part01 の名前そのもの(`.<part01 の名前>.publish-lock`、長すぎればハッシュ)で作り、ファイルシステムの名前の同一視(大文字小文字・Unicode の正規化)がロックにもそのまま効くようにした。ロックは一時ファイルに書いて同期してから置くので空や途中のものはできず、古いロック(プロセスがもうない、プロセスを名乗らず1分たった、1日たった)は別名に移してから、それが判定したそのロックのままか確かめて消す(2つの実行が同時に引き継げない)。置く前と消す前にロックがまだ自分のものか確かめ、取られていれば止まる。書けないディレクトリでは、すべての部分が同じ内容であることだけを確かめる。part01 を消せないか、消したあとディレクトリを同期できなければ、消し戻しをそこで止める(組はそのまま残る)。信号では一時ファイルを先に消すので、途中のリンクは失敗する(part01 だけが残らない)。SIGHUP も同じに扱い、リスナーは先頭に置く。古い一時ファイルのディレクトリは別名に移してから同じディレクトリか確かめて中を消し、Windows ではプロセスがないと分かったものだけを消す。5度目のレビューを受けて、ロックの引き継ぎは `<ロック>.takeover` の印を持つ1つの実行だけが行い(読み直し・判定・墓石への移動・消去・自分のロックを置くまで)、印が持たれていればロックを読み直すので、生きているロックをほかの実行が動かすことはない(印はプロセスがないか30秒たてば引き継ぐ)。ロックが一時的に墓石に移されていても、自分のトークンを持つ墓石があれば少し待って確かめ直し、終わるときは墓石を消して解放したロックが戻されないようにする。一時ロックの書き込みや同期に失敗すれば消して何も書かなかったと言い、1日たった本人の一時ロックと墓石は後の実行が消す。長すぎる名前はハッシュにせず拒む(短い `--output` を選ぶよう言う)。一時ファイルのディレクトリ名に part01 の名前のハッシュを入れ、同じロックの範囲の実行のものだけを片付け、番号のファイル以外を持つものには触れない。Windows の削除待ちの EPERM は、ロックがあるのと同じに少し待って読み直す。出力には各部分のパス・結果・SHA-256・収集と取得の数・本数を出す。読み手は、`part.of` 個のファイルがそろい、どれも頭と件数が同じで、収集が1〜`manifest_records`、取得が1〜`run_records` のちょうど1回ずつであることを確かめて合わせる(`docs/FX_HISTORY_EXPORT.md`)。`--split` なしは変わらず、100万本の上限を生の応答を読む前に確かめる。103-9 ✅ (2026-10-15、0.1.43 で配布)。103-6 の書き出しの頭に、読んだときのマニフェストの件数 `manifest_records` と取得の記録の件数 `run_records` を入れた。`collections` がマニフェストの件数、`runs` が取得の記録の件数と同じときだけ、書き出しは全体で、時点の読み方のようにすべての収集と取得が要る読み手は両方を確かめる(通し番号では、末尾が欠けた書き出しが分からない)。実行の時刻は入れないので、同じマニフェスト・取得の記録・ページのチェックポイントからは同じバイトになる(同じ範囲の後の取得がチェックポイントを足すと、件数は同じまま `range_checkpointed` が true に変わりうる)。ただし件数は記録全体のものなので、収集か取得が1件増えると、全体の書き出し(`--all`、これまでどおり)だけでなく、一部の書き出し(`--sequence`)も、その収集と取得が変わらなくてもバイトが変わる。書き出しは上書きしないので、新しい名前で書き出し直す。レビューを受けて、取得の記録をマニフェストの前と後で読み、件数が同じになるまで(5回まで)読み直すので、2つの件数は同じ時点のものになった。書き出しの `schema_version` は `1.1` にした(0.1.42 の `1.0` には件数がない)。CLI の出力にも `manifest_records`・`run_records` と書き出した取得の数を入れた。103-5 ✅ (2026-10-13、0.1.42 で配布)。OANDA の M15 の毎日の収集と、取得ごとの記録を作った。`collect:fx-history` と新しい CLI `tradingview-mcp-collect-fx-daily`(`npm run collect:fx-daily`)の成功した取得は、銘柄のマニフェストの隣の `<manifest>.runs` に1件ずつ記録する(起動の種類 `daily`・`manual`、始めた時刻と終わった時刻、要求の範囲、環境、ページごとの生のハッシュ、正規化したハッシュ、本数、最初と最後の足、再開したページと未確定のページの数、マニフェストに新しく書いたか)。同じ内容の再取得でも記録する(マニフェストは内容ごとに1件、記録は取得ごとに1件)。追記だけの本人だけが読める JSONL で、知らない項目のある記録や、生のハッシュの数・足が要求の範囲に合わない記録は拒む。取得は何かを取りに行く前に記録を読み、最後の記録より前の時計で始まる取得を拒む。マニフェスト・ページのチェックポイント・取得の記録は、最後の記録より前の時刻の追記を何も書かずに拒む(102-36 のうち FX の収集の分。時計が戻った場合と、同じ銘柄の同時の取得で後の時刻が先に書いた場合)。拒まれたり失敗したりした取得は記録を書かないが、それまでに書いた生の応答・チェックポイント・マニフェストの記録は残る。毎日の CLI は、名前を挙げた銘柄を順に、1つの範囲で取る。範囲の終わりは1分以上前に閉じた最後の足の始まり(OANDA の範囲は終わりを含むので、その足も返る。15分の境目ちょうどに始まった取得でも、どのページも確定している)、始まりは、その足の終わりが属する取引日(ニューヨーク 17:00 で区切る、夏時間に従う)の `--lookback-weekdays` 平日前(1〜20、既定10、祝日は飛ばさず週末だけ飛ばす)の区間の始まり。区間は、始まりから最後の足(終わりの15分前に始まる)までを含めば丸ごと含むとする。1つの銘柄の失敗は他を止めず、終了コードを1にする。生存確認は `tradingview-mcp-health --scope fx-history --instrument …` で、前向きの研究と同じ読み方をする。確認の時点より前の最後の締め切り(月〜金のニューヨーク 08:00)までに終わった最後の毎日の取得(手動の取得は数えない)が、前日のニューヨーク 17:15 より後に終わり、締め切りの日の前の平日の区間を丸ごと要求し、未確定のページがないことを、銘柄ごとに見る(毎日の取得がなければ `fx_history_collection_missing`、満たさなければ `fx_history_collection_stale`)。`--scope all` には入れない(銘柄の指定が要る)。launchd の例は、収集が月〜金の 08:30 と 13:00 JST(どちらも日〜木の夜のニューヨーク 17:15〜08:00 に入る)、確認が月〜金の 22:30 JST。資格情報は plist に書かず、ログインのキーチェーンから読む小さなスクリプトの例を説明に載せた。103-6 の書き出しは、書き出した収集の内容の取得の記録も `runs` として書く。取得の記録をマニフェストより先に読み、マニフェストにない内容を指す記録や、本数が内容と違う記録があれば拒む。マニフェスト・チェックポイント・取得の記録は必ず一緒に読む。説明は `docs/FX_HISTORY_DAILY.md`。103-6 ✅ (2026-10-13、0.1.42 で配布)。OANDA の M15 の収集を、記録どおりに組み立て直してから書き出す CLI `tradingview-mcp-export-fx-history`(`npm run export:fx-history`)を作った。何も取得しない。収集の記録(マニフェスト)の要求の範囲からページを収集と同じ規則で作り(4,000本ずつ、ページの終わりは次のページの始まりで、その足は2回読まれる)、ページごとの生の応答をアーカイブから読んでハッシュを確かめ、収集と同じコードで解析と積み上げをして(完了した足だけ、ページの中で時刻順、2回読んだ足は1つにし、値が違えば拒む)、正規化したハッシュ・本数・最初と最後の足・除いた重複・平日の不規則な間隔がすべて記録と一致したときだけ書き出す。そのため、ページの範囲・ページの解析・足の積み上げは、収集と書き出しで共通の関数にした。生の応答は答えた範囲を持たない(ページの数が同じで各足がそのページに入る範囲なら、始まりや終わりをずらしても同じ足になる)ので、範囲はマニフェストの隣のページのチェックポイントで確かめる。チェックポイントは環境(記録の URL のホストから)・銘柄・範囲そのものの鍵で記録され、どの版の収集も、読んだときに確定していたページを記録する。形成中の足がなく、記録の6時間と15分より前に終わったページは確定していたので、そうしたページはどれも、記録の鍵の下に、そのページの範囲と生のハッシュのチェックポイントがなければならず、なければ拒む(1つのページが一致するだけでは足りない。同じ始まりの別の範囲の収集が同じ1ページ目を持ちうる)。`range_checkpointed` は、すべてのページにチェックポイントがあるか。形成中でありえたページ(形成中の足がある、収集の直前に終わる。毎日の取得の1ページなど)にはないことがあり、そのときは false で書き出し、範囲はページの数と足がページに入ることでしか確かめていない。マニフェストとチェックポイントは必ず一緒に読み、マニフェストの基のパスがディレクトリなら収集と同じく拒む。`--list` はマニフェストのパスと、足を除いた記録の一覧(環境を含む)、`--sequence`(複数可)か `--all` で選び、マニフェストの順に書く。1回に100万本まで(生の応答を読む前に確かめる)。引数はすべて(`--output` も)生の応答を読む前に確かめる。出力には証拠の層(改訂された公式の履歴)・粒度・価格の種類・記録の URL の雛形・環境も入れる。出力は新しい不変のファイルで、同じ内容なら `identical`、違う内容があれば拒んで残す。形式は、記録の項目と足を収めた JSON(実行の時刻を含まないので、同じ記録からは同じバイト)と、1つの `--sequence` の収集を `tradingview-mcp-import-bar-series` の入力にする `bar-series`(60万本まで、系列 ID と証拠の層は呼び出し側が指定し、予約された接頭辞は拒む、取り込めることを確かめてから書く。`prospective` は宣言した前向きの期間の毎日の収集にだけ使い、さかのぼった平日の足は除いてから使う)。重なる収集をつなぐことはしない。説明は `docs/FX_HISTORY_EXPORT.md`。103-4 ✅ (2026-10-12、0.1.41 で配布)。研究をまたぐ試行の台帳を作った。新しいツールは2つ(ツール数117)。`record_research_trials` は、1つの研究が、どの系列・データの版・UTC の期間 [from, to) で、捨てたものも含めていくつの設定を試したかを、1回に1〜20件、`confirm: true` で追記だけの記録に書く。数え方(列挙・計算・下限)、結果を見たか(損益・予測の損失だけ・見ていない)、前に試した設定を計算し直した分(`reuses`)も書く。記録するのは数だけで、成績・リターン・閾値・ファイルのパスの項目はない(自由記述の `note` は検査できないので、そこにも書かない)。1件でも不正なら何も書かず、同じ ID と入力の再送は冪等、食い違いは失敗。系列と `reuses` は並べ替えて保存する。`reuses` は、その設定を最初に評価した、前に記録した組を指す(系列を共有し、試した時刻が後でない組で、その組が最初に評価した数を超えない)。`check_research_trials` は読むだけで、系列を共有し期間が重なる記録を、すべての研究 ID とデータの版にわたって数える。報告された数と、差し引きの数(一致した組が最初に評価した数に、一致しない組から取り込んだ数の最大を組ごとに足したもの。範囲を広げても減らない)を、数え方・結果を見たか・研究 ID ごとに返す。合計はつねに下限(記録されていない研究は入らない)で、独立な試行の数でもない。形は期間の利用の記録と同じで、記録ごとに通し番号と保存した時刻を持ち、時計が戻れば拒む。再送のときに記録のファイルとディレクトリを同期し直す処理は、期間の利用の記録と共通の関数にした。契約は `docs/RESEARCH_TRIALS.md`。103-8 ✅ (2026-10-12、0.1.40 で配布)。データスヌーピングの監査の3つ目の基盤として、White の Reality Check(2000)と Hansen の SPA 検定(2005)を作った。新しいツール `compute_reality_check`(ツール数115)は、試したすべての設定の、時点をそろえた期ごとのリターンと、任意の基準のリターン(省けば0で、最良の設定の平均が正かを検定する)から、探索を勘定に入れても最良の設定が基準を上回るかを、定常ブートストラップ(Politis・Romano 1994)で検定する。成績は基準に対する平均の差(リスク調整なし)。何も読まず何も書かない純粋な計算。各設定の標準誤差 ω̂ は、定常ブートストラップの平均の分散を閉じた式(Politis・Romano の補題1、Hansen の κ(n, i) の式と同じ和)で求める。循環した自己共分散の和に書き直して後ろ向きの漸化式で O(n) で計算するので、乱数に依存せず、観測した統計量は種によらない。平均ブロック長1なら母分散になる。各設定を差の最大の大きさで割ってから計算するので、比例する入力はどの有限のスケールでも同じ統計量と p 値になる。Reality Check は V = max √n·d̄(標準化も再中心化もしない)。SPA は T = max(max t, 0)(t = √n·d̄/ω̂)で、Hansen の再中心化による下限(min(t, 0))・一致(t < −√(2 ln ln n) のときだけ t)・上限(0、標準化した Reality Check)の3つの p 値を返す(一致を推奨)。ブートストラップは mulberry32 の1つの乱数列で、すべての設定に同じ時点の並びを使う。連の始点は一様、長さは平均ブロック長の幾何分布(各期間で確率 1/平均ブロック長 で新しい連を始めるのと同じ分布で、乱数は連ごとに2つ、平均ブロック長1なら1つ)、最後の連は n で切る。連の和は中心化した差の累積和から読む。p 値は (1 + 帰無の統計量が観測値以上の回数)/(1 + 回数) で、0にならない。最良の設定(t が最大)の、探索を無視した名目の p 値も同じ規則で返し、一致の p 値との差が探索の代償になる。ほかに、平均の差が最大の設定(Reality Check の最良)、最良の設定の平均の差・標準誤差・t、上位10の設定、再中心化した設定の数、平均が正の設定の数、モンテカルロ誤差を返す。最良の選択は丸めた値(t は小数点以下12桁、平均の差は有効数字12桁)で比べるので、丸めの差で分かれた同点は入力の順で先の設定になる。価格の比から計算したリターンの丸めは、リターンではなく比の約1e-16(大きさ1e-5のリターンの約1e-11)なので、設定の最大のリターンの1e-9以下の差を丸めとみなす。差がすべてそれ以下の設定は基準と同一として0で寄与し(Reality Check の最大に0で入り、SPA では T の0との最大が代わる)、差の幅がリターンと差の大きいほうの1e-9以下なら一定(標準誤差が0)として名指しして評価不能、すべてが同一なら評価不能。幅が1e-6以下の設定は評価するが「ほぼ一定」として名指しして警告する(t が丸めや手数料の刻みを映す)。平均は2回のパスで求め、1回目の丸めの残りを除く。警告は短い標本(100期間未満)、少ない回数(1,000回未満)、長いブロック(期間の1/10超)、基準と同一の設定、ほぼ一定の差。限界(試したすべての設定を時点をそろえて渡すこと、リスク調整もコストもない平均の差であること、定常性と弱い依存・ブロック長への依存、最良が基準を上回るかだけでほかのどれか・優位の大きさは言わないこと、丸めとみなす幅、Reality Check の保守性とモンテカルロ誤差)を毎回返す。入力は設定1〜1,000、ID は1〜80文字で重複なし、リターンは同じ長さ10〜100,000期間で大きさ1e300まで、合計50万件まで、基準も同じ長さ、平均ブロック長1〜期間の半分(既定は n の3乗根を丸めた値)、回数100〜10,000(既定2,000)、種0〜2³²−1(既定 20261011)。ブートストラップの仕事量(回数 ×(期間 ÷ 平均ブロック長)×(20 + 設定数))は2e9まで(上限で約1〜3.6秒)。数値型と有限性を範囲と併せて検査し、疎な配列の穴も拒み、MCP では未知のフィールドを拒む。件数の上限は値を読む前に検査する。返す数値はすべて有限で、最後に検査する。契約は docs/REALITY_CHECK.md。テストは、乱数を移植し(リポジトリの固定値と一致)、ブートストラップの平均を再標本の添字で直接足し、ω̂² を Hansen の非循環の自己共分散と κ で O(n²) で計算する Python 標準ライブラリだけの独立の実装と、4つの場合(1つだけ優位のある8設定、基準つきで基準をはるかに下回る設定を含む6設定と小数の平均ブロック長、技能のない30設定と i.i.d.、連が端で折り返す長いブロック)で統計量・最良の設定・t・標準誤差・5つの p 値・再中心化の数・上位を照合する(p 値は完全一致、ほかは 1e-12)。技能のない30設定では、最良の設定の名目の p 値は0.003だが、一致の p 値は0.086、Reality Check は0.103になる。ほかに、漸化式が Hansen の式と一致すること(n = 2〜301、1e-13)と平均ブロック長1で母分散になること、スケール(1e-300〜1e299)、基準と同一・丸めの程度で同一・取引のない設定、平均がちょうど0の設定、重複した設定の同点、差が一定の設定と全部が同一の場合の評価不能、入力の検査と既定値と境界(ちょうど50万件、ちょうど仕事量の上限)、警告の境界、同じ種で同じ結果になること、サーバーのツールの応答と誤って綴ったフィールドを拒むことを確かめる。変異テストは52件(サーバーのスキーマの1件を含む)で51件を検出し、残る1件は届かない防御(変化する設定のブートストラップの分散は γ̂₀(1 − ρ)/(1 + ρ) 以上)で等価。作る途中で、位置ごとに乱数を引く方式では上限の入力に約9秒かかったので、連の長さを幾何分布から直接引く方式に改め、仕事量の式もそれに合わせた。また、基準と同一の判定に基準の大きさを入れても結果が変わらない(差が極小なら設定と基準の最大の大きさは一致する)ので外した。新しいテストは修正前のコードで失敗した(新しいモジュールがない)。サブエージェントの差分確認(中2・低3)を受けて改めた: 中: 一定の判定を差自身の最大の大きさと比べていたため、基準に小さな一定の値を足しただけの設定(差の丸めは基準の大きさに比例する)が評価され、t が約1e13 になり、負の一定の差の設定が加わると別の設定の SPA の上限の p 値が 0.003 から1になった(1回のパスの平均の丸めの残りが偏りとして乗る)。リターンと差の大きいほうと比べ、平均を2回のパスで求める。同じ戦略のリターンを2つの式(差÷前の価格、比−1)で計算しただけの設定が、大きさ1e-5のリターンでは同一と判定されず、t 6.12・SPA の p 0.001 と見かけの有意を出した(式を入れ替えると t は −6.12)。丸めとみなす幅を1e-12から1e-9に広げ、1e-6以下の幅を「ほぼ一定」として警告する。低: 数学的に同点の設定(系列とその逆順、平均ブロック長1)が丸めで後ろの設定に決まった(200件中82件。丸めた値で比べる)。テストの穴(丸めの幅・既定のブロック長の丸め・すべてが基準を下回るときの Reality Check の最大の初期値・2つのモンテカルロ誤差の取り違え・ID の上限・1e300 ちょうど・評価不能の基準の欄の変異が生き残り、「52件で51件を検出」はテストの強さを実際より強く見せていた)。説明文と契約の細部(仕事量の重みの説明、T の0との最大の説明、名目の p 値はその設定だけの Reality Check の p 値で t ≤ 0 では床がないこと、「運で上回る」の言い回し、SPA の最良は t、Reality Check の最良は平均で選ぶこと)。件数の上限を値を読む前に検査する。差分確認後のテストは、2つの参照(すべての設定が基準を下回り Reality Check の p 値が0.990になる、設定1つで t > 0 なら5つの p 値が一致する)を加え、基準に ±1e-6 を足した設定が評価不能になること、2つの式で計算した同じ戦略が同一になること、丸めの幅の境界(比例する差の5e-10は同一・2e-9はほぼ一定、一定の値に加えた変動の約4.5e-10は一定・4.5e-9と4.5e-7はほぼ一定・4.5e-6は警告なし)、系列と逆順の30組で先の設定が選ばれること、2つのモンテカルロ誤差、81文字の ID、1e300 ちょうど、既定のブロック長(n = 20 で3)、件数の上限が値より先に検査されること、評価不能の基準の欄を確かめる。変異テストはやり直して73件(以前の51件のうち今も当てはまるものと、丸めの幅・同点の丸め・警告・検査の順序などの新しい変異)で71件を検出し、残る2件のうち届かない防御は等価、平均の2回目のパスを外す変異はこのとき等価と判断した(後の確認で誤りとわかった。下を参照)。参照の Python の実装は乱数の消費順と連の長さの式を実装と共有するので、標本化の仕様の誤りは検出できない。この点は、差分確認でブートストラップの分散が ω̂² と一致すること(6件で比0.994〜1.004)と、位置ごとに連を切る定義どおりの方式とも一致することを確かめた。新しいテストは修正前のコードで失敗した。さらに利用者のレビュー(中1・低1)を受けて改めた: 中: p 値の超過の判定で、数学的に等しい統計量が丸めで分かれた(20期中1期だけ利益、平均ブロック長1、1,000回、種11で、利益を1から0.001に比例して変えると、統計量は同じなのに SPA の p 値が 0.0949 から 0.1608 に変わった。整数の出現回数で数えた正しい値は 0.2687)。帰無の統計量が観測値から1e-9以内なら達したと数える(幅は SPA と名目の p 値では max(1, |T|)、Reality Check では |V| と最大のブートストラップの広がり max ω̂ の大きいほうに対する比)。低: 1期だけ −5e-324 で残りが0の設定は、標準誤差を元の単位に戻すと0になり、0/0 で統計量が NaN になって、SPA の統計量は0なのに p 値が 0.017 になった(本来は1)。標準化は各設定の正規化した単位のまま行い、Reality Check は設定のうち最大のスケールの単位で比べる。テストは、1期だけの利益(1・0.001・1e-300・5e-324)で5つの p 値がすべて整数で数えた 270/1001 になること、利益 x と x/2 の2つの設定(1・1e-300・1e-322)で Reality Check・SPA・名目の p 値が整数で数えた値になること、−5e-324 の損失で SPA の p 値が1、Reality Check が整数で数えた 928/1001 になること、10進では平均がちょうど0の設定(0.3, −0.1, −0.2 の繰り返し、計算では約 −5e-17)が Reality Check の最良のとき、分数で厳密に数えた 789/1001 と 526/1001 になること(Reality Check の幅がブートストラップの広がりに従うことを確かめる)を確かめる。作業用の一時領域が消えたので、Python の参照の実装を作り直し、テストのすべての参照値を再現することを確かめた。変異テストは作り直して80件(以前の変異のうち今も当てはまるものと、正規化した標準化・共通の単位・同値の幅の変異)で77件を検出し、残る3件は検出しない(届かない防御は等価、平均の2回目のパスは等価と判断した(下を参照)。SPA の幅の下限1を外す変異は、T が1より小さいときだけ幅が変わるが、幅は丸めの誤差より十分大きいままで、実用上区別できる入力がない)。新しいテストは修正前のコードで失敗した。さらに利用者のレビュー(1件)を受けて改めた: Reality Check の最良の選択と平均が正の設定の数が、まだ元の単位の平均を使っていた。20期中1期だけ ±5e-324 の2つの設定では両方の平均が0に丸められ、入力の順を変えるだけで Reality Check の p 値が 1 と 0.62837 の間で変わり、平均が正の設定の数も0になった。平均は設定のうち最大のスケールの単位で比べ、自分の最大の差の1e-12未満の平均は丸めの程度として0とみなす(比較と正の数の両方)。テストは、+x と −x の2つの設定(別の期と同じ期、x = 5e-324・1e-300・1、両方の入力の順)で、最良と Reality Check の p 値が整数で数えた 548/1001 と 629/1001 になり、正の数が1になること、スケールの違う設定で最良が元の単位の平均で選ばれること(最大のリターンに対する比では順位が逆になる)、最大の差の約1e-7の小さいが本物の平均が正に数えられること、10進では平均が0の鏡像の2つの設定(計算では ±1e-17)が同点になり正に数えられないことを確かめる。変異テストは86件で83件を検出し、残る3件は前と同じ。新しいテストは修正前のコードで失敗した。さらに利用者のレビュー(文書の低1件)を受けて改めた: 契約とソースの注釈の「丸めの程度とみなす平均の t は高々約 √n × 3e-12」は一般には成り立たない(t は分母の ω̂ にもより、負の系列相関で ω̂ が小さいと約70倍になった)。平均だけの判定であり t の上限にはならないと書き直した。同じ理由で、平均の2回目のパスを外す変異を等価とした判断(偏りは t で高々0.02程度)も誤りだった。0から遠いほぼ一定の設定で ω̂ が小さいと、1回目の残りが大きく増幅される。20,000期で −1e-3 のまわりを1e-12で交互に動く設定と平均ブロック長1,000では、1回のパスだと studentized のブートストラップ値に約13標準誤差の偏りが乗り、SPA の上限の p 値が 0.259 から 0.133 に下がった。2回のパスの値は、「good」のブートストラップの平均を math.fsum で足し ω̂ を Hansen の O(n²) の式で求め、「neg」は選んだ偶数の期の数から厳密に求める Python の独立の計算と一致する。この場合をテストに加え、契約にも書いた。変異テストは86件で84件を検出し、検出しないのは届かない防御(等価)と SPA の幅の下限1を外す変異(実用上区別できる入力がない)の2件。103-3 ✅ (2026-10-11、0.1.40 で配布)。データスヌーピングの監査の2つ目の基盤として PBO を作った。新しいツール `compute_backtest_overfitting`(ツール数114)は、試したすべての設定の、時点をそろえた期ごとのリターンから、組合せ対称な交差検証(Bailey・Borwein・López de Prado・Zhu 2017)でバックテストの過剰適合の確率を返す。期間を偶数 S 個(2〜16、既定16)の連続したブロックに分け(大きさの差は1以内、余りは先頭のブロックから)、S/2 個のブロックの選び方すべて(C(S, S/2)、既定で12,870通り、辞書順)を学習期間、残りを検証期間とする。各期間の成績は期ごとのシャープ比(平均÷標準偏差(n−1)、無リスク金利なし)で、ブロックごとの件数・平均・中心化した平方和を Chan・Golub・LeVeque の式で合成するので、分割ごとの計算は O(N·S)(既定の16ブロック・20設定・640期間で約0.04秒、上限の1,000設定・500期間・16ブロックで約2秒)。ブロックごとの統計量はそのブロックの最大の大きさを単位として持ち、期間ではその期間の最大の大きさの単位に換算してから合成するので、比例する入力は極小の非正規化数も含めて同じ結果になり、系列のほかの部分よりはるかに小さいブロックも精度を失わない。すべて0の期間のシャープ比は0とする(建玉がなければ成績もない)。選択・順位・損失の符号は、シャープ比を小数点以下12桁に丸めてから判定する(丸めの差で同点や0が分かれないように)。学習期間で最良の設定(同点は入力の順で先)の、検証期間での順位(昇順、同点は平均順位)を N+1 で割ったものが ω̄、そのロジットが λ。中央値より下の分割の数に、ちょうど中央値の分割の数の半分を足し、分割数で割ったものが PBO(技能がなければ N によらず約0.5。中央値の判定は 2×順位と N+1 の整数の比較)。論文どおり λ ≤ 0 の割合(中央値も過剰適合と数える)を `pbo_inclusive` として、中央値の分割の数とともに返す。ロジットの平均と分位点、ω̄ の平均、選ばれた設定の学習・検証のシャープ比の平均と中央値、標本外で損失になる確率、劣化の直線(検証を学習に回帰した傾き・切片・R²。学習が変わらなければ3つとも null と理由、検証が変わらなければ R² だけ null と理由。技能がなくても傾きは負になる)、選ばれた回数の上位10を返す。学習または検証の期間で0以外の値で一定(または丸めの程度にしか変わらない)設定があれば、その期間のシャープ比は定まらないので評価不能とし、最初にそうなる分割について、該当するすべての設定と期間の種類、分割の番号、学習・検証のブロックの番号と期の範囲を返す。一定の判定は期間の生の最小・最大だけで行い、計算した分散には頼らない(値の幅が期間の最大の大きさの1e-12倍以下なら一定。それより広い幅は標準偏差を0から離すので、それでも標準偏差が0と計算されれば防御として例外を投げる)。警告は短いブロック(20期間未満)、少ない設定(10未満)、少ない分割(8ブロック未満)、半数を超える分割で同じ設定が選ばれる、期ごとのシャープ比の大きさが10を超える、すべて0の期間がある。限界(試したすべての設定を時点をそろえて渡すこと、成績はシャープ比でリターンに入ったコスト以外は含まないこと、すべて0の期間と丸め、中央値の数え方と基準0.5と劣化の傾き、ブロックの境界と学習・検証の交互、p 値ではないこと、粗い推定)を毎回返す。説明文には、T ≥ 2×ブロック数、1ブロック20期間以上を勧めること、短い履歴ではブロックを減らすこと、評価不能の状態も書いた。入力は設定2〜1,000、ID は1〜80文字で重複なし、リターンは同じ長さで大きさ1e300まで、合計50万件まで、数値型と有限性を範囲と併せて検査し、疎な配列の穴も拒む。MCP では未知のフィールドを拒む。返す数値はすべて有限で、最後に検査する。契約は docs/BACKTEST_OVERFITTING.md。テストは、ブロックを合成せずに学習・検証の期間をつないで直接シャープ比を計算する Python 標準ライブラリだけの独立の実装と、4・8・6・16ブロック(余りのある203期間を含む)で PBO・ロジットの分位点・順位・選ばれた設定の統計・劣化・選ばれた回数・ブロックの大きさを照合し(1e-12、劣化は1e-10)、同点の扱い(先の設定、平均順位、中央値の順位を PBO に半分数える)、支配する設定で PBO が0、スケール(1e-300〜1e298、非正規化数)、評価不能、入力の検査、警告の境界、サーバーのツールの応答を確かめる。最初の版の変異テストは23件のうち20件を検出し、残る3件を等価としたが、そのうち「標本外のシャープ比がちょうど0になることは事実上ない」とした損失の符号の1件は誤りだった(差分確認で、検証のシャープ比がちょうど0になる例が示された。ほかの2件は、`Number.isInteger` が数値型でなければ偽を返すので型の検査が重複する1件と、範囲の検査があるため届かない最後の検査1件)。新しいテストは修正前のコードで失敗した(新しいモジュールがない)。サブエージェントの差分確認(中2・低5)を受けて改めた: 中: 0以外の一定の値の期間では、正規化した平均が値と一致せず中心化した平方和が丸めの残差になり、学習のシャープ比が約1.5e15のまま評価していた(生の最小・最大と相対の標準偏差で一定を判定し、極端なシャープ比を警告する)。一部のブロックでだけ取引する設定は、取引のない期間の標準偏差が0で評価不能になり、理由も1つの設定しか名指ししなかった(すべて0の期間のシャープ比を0とし、評価不能は0以外の一定の値に限り、該当するすべての設定と分割のブロックを返す)。低: 数学的に等しいシャープ比(同じリターンの並べ替え)や0(平均がちょうど0)が丸めの差で分かれ、選択や損失の判定を変えた(小数点以下12桁に丸めて判定する)。中央値の分割を過剰適合と数えると、技能がなくても基準が (N+1)/(2N)(N=3で2/3)になった(半分と数え、論文どおりの値も返す)。疎な配列の穴を `some`・`forEach` が飛ばしていた(添字のループで拒む。103-2 の関数も同じく直した)。誤って綴ったフィールド(`block` など)を MCP が黙って無視し、既定の16ブロックで計算した(拒む)。テストの抜けと、説明文・契約・BACKLOG の記述(上の誤った等価の判断を含む)。差分確認後のテストは、Python の独立の実装(すべて0の期間を0、12桁に丸めて比較、中央値を半分)と、同点の双子(中央値の分割1つ、PBO 0.5833 と 0.6667)と一部のブロックだけで取引する設定で照合し、0以外の一定の値(表せない値の繰り返し、16ブロックで前半だけ一定、最後の1ビットだけ違う値、その極小のスケール)が評価不能になること、評価不能の分割の順序(辞書順で2つ目の分割の検証期間)・ブロックの期の範囲・すべての設定の名指し、並べ替えた同じリターンの同点で先の設定が選ばれること、平均がちょうど0の検証期間が損失に数えられないこと、中央値の分割が PBO に半分・`pbo_inclusive` に1つ数えられること、R² だけ・3つとも定まらない劣化の理由、極端なシャープ比とすべて0の期間の警告、ちょうど50万件を受け付けること、ブロック数0・数値の ID・配列でないリターン・疎な配列の穴を拒むこと(103-2 の関数も)、MCP が誤って綴ったフィールドを拒むことを確かめる。差分確認後の変異テストは50件(以前の23件のうち今も当てはまるものを含む)で48件を検出し、残る2件は等価(生の最小・最大の一致の判定を外す1件は、相対の標準偏差の判定が一定の値の丸めの残差(約1e-16)ごと拾うので重複。選んだ設定の検証のシャープ比を丸めた値で集計する1件は、差が5e-13未満で出力の精度を下回る)。新しいテストは修正前のコードで失敗した。さらに利用者のレビュー(1件)を受けて改めた: 系列全体の最大の大きさで正規化していたため、ブロックの間で大きさが極端に違うと分散がアンダーフローした(2ブロックで [1e-200, 2e-200, 1, 2] の前半は変動しているのに偏差の2乗が約1e-401で0になり、一定と判定されて評価不能になった)。ブロックごとにその最大の大きさを単位として統計量を持ち、期間ではその期間の最大の大きさの単位に換算してから合成する。あわせて、一定の判定を計算した分散から切り離し、生の値の幅だけで行うようにした(数値の範囲の不足を一定と取り違えない)。合成はオブジェクトを作らずに書き直し、上限の入力で約2.8秒になったのを約2秒に戻した。テストは、その系列が評価されシャープ比が 3/√2 になること、隣のブロックが一定ならそのブロックだけが名指しされること、極小のブロックと通常のブロックが混ざる期間を、期間ごとに最大の大きさで割る Python の独立の実装(既存の参照値は離散的な出力が変わらず、連続値の差は1.8e-15以下)と照合すること、極小のブロックが期間の先頭に来る並びを含めて直接の計算と一致すること、値の幅が最大の大きさの3e-12倍なら評価され(極端なシャープ比の警告つき)5e-13倍なら一定になることを確かめる。変異テストは、この修正の15件(ブロックの単位の換算・幅の判定・合成の式など)と以前の変異のうち今も当てはまる43件の計58件で57件を検出し、残る1件は届かない防御(等価)。以前に等価とした、選んだ設定の検証のシャープ比を丸めた値で集計する変異も、今回の 1e-15 の照合で検出するようになった。新しいテストは修正前のコードで失敗した。103-2 ✅ (2026-10-11、0.1.40 で配布)。データスヌーピングの監査の基盤として DSR を作った。新しいツール `compute_deflated_sharpe`(ツール数113)は、選んだ設定の期ごとのリターンと、試したすべての設定の期ごとのシャープ比(または試行数とその分散)から、確率的シャープ比、技能のない N 回の試行で期待される最大のシャープ比(SR₀)、デフレートしたシャープ比(Bailey・López de Prado 2014)、最小バックテスト長(Bailey ほか 2014)を返す。何も読まず何も書かない純粋な計算。標本の歪度・尖度は m_k の比(尖度は正規で3)、標準偏差は T−1、試行のシャープ比の分散は N−1。リターンをまず最大の大きさで割り、偏差もさらにその最大で割ってからモーメントを作る(すべて1に近い数で計算する)ので、比例する入力は極小の非正規化数も含めて同じ統計量になる。上側の分位点は −Φ⁻¹(1/N) として計算し、1−1/N を先に丸めない。正規分布の分位点は Wichura の AS241(公表値の係数、CPython の statistics と一致)を `numerics.ts` に足した。単位の規則(期ごと、平均÷標準偏差(T−1)、無リスク金利なし、全試行で同じ標本と長さ、年率のシャープ比は√期数で、分散は期数で割る、TradingView の sharpeRatio は無リスク金利2%なので使えない)を、クライアントに見えるツールの説明とスキーマに書いた。相関・重複した試行は推定する分散を縮め、DSR を甘くも厳しくもしうる(方向は保証されない)ので、似た設定はまとめて、まとめた単位の試行数と分散を渡すか、`effective_trial_count` を渡す。警告は、短い標本、要約からの試行数、分散0、試行の分散が標本誤差の分散の0.25倍未満・4倍超(試行の重複・相関や、年率・単位の混在の兆し、比を `variance_to_sampling_variance` として返す)、バックテストが最小バックテスト長より短い、選んだシャープ比が試行にない・試行の最大より低い(一致は標準誤差の1/100以内。8桁程度の丸めでも一致する。母標準偏差で計算した試行は、差 SR·(√(T/(T−1))−1) が許容誤差より小さい長い標本と穏当なシャープ比に限って一致する。一番近い試行と距離も返す)、試行の値の重複、試行が年率に見える。限界(単位の規則、試行の独立と相関の影響、捨てた試行も数えること、自己相関、コスト後の利益の証拠ではないこと)を毎回返す。契約は docs/DEFLATED_SHARPE.md。テストは、分位点を Python の `statistics.NormalDist.inv_cdf` と照合し(AS241 の領域の境界とその前後、各領域の内側の点を 1e-15)、DSR・PSR・SR₀・最小バックテスト長などを Python 標準ライブラリだけの独立の実装と 1e-12 で照合する。論文の例(試行7回で目標シャープ比1なら約1.92年)、試行が多く分散が大きいと DSR が0.5を下回ること、10億試行の期待最大値、極端な大きさ(1e-300〜1e308)のリターンで統計量が変わらないこと、重複・相関・有効な試行数・分散0・年率の試行の警告、一致の許容誤差、入力の検査(上限、0・無限大・NaN)、10万件の試行、サーバーのツールの応答を確かめる。サブエージェントの差分確認(高0・中2・低6)を受けて改めた: 相関した試行が基準を厳しくするだけと書いていた限界の記述、重複・分散0を黙って扱っていたこと、単位の規則がクライアントに見えなかったこと、一致の許容誤差がきつすぎたこと、上側の分位点の丸め、極端な大きさでの桁あふれ、テストの抜け、AS241 の係数1つの転記の誤り(影響は相対 5.5e-16 以下)、BACKLOG の記述。利用者のレビュー(3件)を受けて改めた: 平均を元の単位に戻してから中心化していたため、極小の値でスケール不変性が崩れた([1,2] の DSR 0.9763 が [5e-324,1e-323] では 0.8015。正規化した単位で計算するように直した)。目標シャープ比1e-160や年の期数1e308で年数が無限大になり、応答で null になった(結果が必ず有限になる範囲に入力を絞り、返すすべての数値を最後に検査する。リターンの大きさは1e300まで、試行のシャープ比は1e6まで、その分散は1e12まで、年の期数は1e8まで、目標シャープ比は1e-4〜1e4)。母標準偏差でも一致するという説明は一般には成り立たない(説明を限定し、30件の交互の系列で一致しないことを固定した)。さらに利用者のレビュー(1件)を受けて改めた: 範囲の比較だけでは、関数を直接呼んだときに null・"0"・false などが数値に変換されて通り、trial_sharpe_variance: null で評価され、分散0の警告も出なかった(MCP のスキーマでは拒まれるので直接呼び出しに限る)。数値型・有限性の検査を範囲の検査と併用し、省略した目標シャープ比だけを既定値にした。変異テストは最初の版で23件、差分確認後に27件、利用者のレビュー後に6件と4件(最後の検査を外す1件は、範囲の検査があるため届かない防御で等価)。検出しなかったのは等価なもの(係数を倍精度でほぼ同じ値に丸めた2件、範囲外の検査を外しても log が NaN を返す1件、係数の転記の誤りに戻す1件(影響がテストの許容誤差より小さい)、届かない丸めの防御を外す1件)。新しいテストは修正前のコードで失敗した。103-1 ✅ (2026-10-10、0.1.39 で配布)。OANDA の M15 の収集(`collect:fx-history`)は EUR_USD に固定されていた(URL、収集のキー、マニフェストの検証、出典の URL の雛形)。`--instrument` で、EUR_USD(既定)・USD_JPY・GBP_USD・AUD_USD・NZD_USD・USD_CAD・USD_CHF・AUD_NZD・XAU_USD のうち1つを読むようにした(主要通貨の対ドル、AUD/NZD、ゴールド)。マニフェストとチェックポイントは銘柄ごとに分け、EUR_USD は従来のパスと収集のキーをそのまま使う(キーはもともと銘柄名を含んでいたので、既存のチェックポイントからそのまま再開できる)。ほかの銘柄は `fx-history-m15-manifest.<銘柄>.jsonl` とその `.checkpoints`。マニフェストは1つの銘柄だけを持ち、別の銘柄の行を拒む。生の応答のアーカイブは内容のハッシュで共有する。以前の版は EUR_USD のファイルしか読まないので、ほかの銘柄を集めても影響を受けない。関数は `collectOandaM15History` とし、`collectOandaEurUsdM15History` は EUR_USD の呼び出しとして残した。README も改めた(XAU_USD では日次の取引の休止も曜日の不連続に数えられることを明記)。テストは、別の銘柄が自分のマニフェストとチェックポイントに入り、EUR_USD のマニフェストとチェックポイントに触れないこと、EUR_USD の収集のキーが従来の式と一致し、銘柄ごとにキーが異なること、マニフェストが別の銘柄を拒むこと、一覧にない銘柄(`BTC_USD`・`EUR/USD`・小文字・空・null)を取得の前に拒むこと、パスの導き方、CLI の既定と検査を確かめる。新しいテストは修正前のコードで失敗した(新しい関数を読み込めない)。サブエージェントの差分確認(中1・低6)を受けて改めた: 中: パスを省いて銘柄だけを渡したマニフェストの保存先は EUR_USD のファイルを使い、そこへ別の銘柄の行を書くと、以前の版も新しい版も EUR_USD のマニフェストを読めなくなった(CLI はこの呼び方をしないので潜在、2つの版で再現)。マニフェストとチェックポイントの保存先を銘柄に結びつけ、パスを省けばその銘柄のファイルを使う。低: 別の銘柄の保存先を渡すと全ページの取得の後まで拒まれず、チェックポイントでは黙って受け付けた(最初の取得の前に拒む)。CLI が銘柄を収集に渡すことがテストされていなかった(CLI の処理を `runFxHistoryCollection` に切り出してテスト)。片方だけの検証やゴールドの休止の数え方などの変異が残り、BACKLOG の記述も言い過ぎだった(テストを足して直した)。設定したパスがディレクトリや区切り文字で終わると EUR_USD 以外は隣や隠しファイルに書いた(取得の前に拒む。`.jsonl` は大文字小文字を区別しない)。一覧の検査のテストが既定のパスに触れえた(差し替えの保存先を渡す)。null が EUR_USD になった、応答の銘柄を照合していなかった(応答が別の銘柄・別の時間足を名乗れば拒む)、README の記述、公開されるコメントに研究の名前があった(削除)。差分確認後のテストは、保存先の既定が銘柄に従うこと、マニフェストの行の銘柄と記号の片方だけが違っても拒むこと、EUR_USD の呼び出しを別の銘柄にできないこと、別の銘柄の保存先を取得の前に拒むこと、応答の銘柄と時間足の照合、ゴールドの夏の1週間で日次の休止を4回数えること、ディレクトリのパスを取得の前に拒むこと、CLI が指定した銘柄を集めることを確かめる。変異テストは最初の版で12件、差分確認後に15件(と前の12件の再実行)を全て検出。

| ID | 場所 | 内容 | 方針 |
|---|---|---|---|
| 103-1 ✅ | `src/oandaHistoricalFx.ts`、`src/fxHistoryCollectionCli.ts` | OANDA の M15 の収集が EUR_USD に固定されている | `--instrument` で9銘柄から1つを選ぶ。銘柄ごとのマニフェストとチェックポイント、EUR_USD は従来のまま |
| 103-2 ✅ | `src/deflatedSharpe.ts`、`src/numerics.ts`(分位点)、`src/server.ts` | デフレートしたシャープ比(DSR)と最小バックテスト長がない | `compute_deflated_sharpe` |
| 103-3 ✅ | `src/backtestOverfitting.ts`、`src/server.ts` | バックテストの過剰適合確率(PBO)がない | `compute_backtest_overfitting` |
| 103-4 ✅ | `src/researchTrials.ts`、`src/server.ts` | 研究をまたぐ試行の台帳がない | `record_research_trials`、`check_research_trials` |
| 103-5 ✅ | `src/fxHistoryRunLog.ts`、`src/fxHistoryDailyCli.ts`、`src/collectionHealth.ts`、`docs/launchd/` | 前向きの期間の日次の収集の手順がない | 取得ごとの記録、`tradingview-mcp-collect-fx-daily`、`--scope fx-history`、launchd の例 |
| 103-6 ✅ | `src/fxHistoryExport.ts`、`src/fxHistoryExportCli.ts`、`src/oandaHistoricalFx.ts` | アーカイブのバーを研究のランナーや `tradingview-mcp-import-bar-series` に渡す書き出しがない | `tradingview-mcp-export-fx-history`(記録と照合してから書き出す) |
| 103-7 | 新規(収集) | 米国の実質金利の過去の年の取得がない | 研究の計画の変更で取りやめ(必要になれば改めて立てる) |
| 103-8 ✅ | `src/realityCheck.ts`、`src/server.ts` | 多数の設定の最良が基準を上回るかの検定(White の Reality Check、Hansen の SPA)がない | `compute_reality_check` |
| 103-9 ✅ | `src/fxHistoryExport.ts`、`src/fxHistoryExportCli.ts` | 書き出しが全体か一部かを、読み手が確かめられない(末尾が欠けた書き出しは通し番号でも分からない) | 書き出しの頭に、同じ時点で読んだマニフェストと取得の記録の件数(`manifest_records`・`run_records`、`schema_version` `1.1`)。件数が増えると一部の書き出しも変わる |
| 103-10 ✅ | `src/fxHistoryExport.ts`、`src/fxHistoryExportCli.ts` | 全体の書き出しが100万本を超えると書き出せない(10平日の振り返りで1晩2回の日次の収集では、1つの銘柄のマニフェストが2年ほどで100万本を超え(1年に約520回、約50.8万本)、すべての収集と取得が要る読み手が全体を受け取れない) | `--all --split`(1回の読み込みから、100万本までの部分に分けて書き、部分を合わせると全体に戻る。全体は2000万本まで) |
| 103-11 ✅ | `src/fsDurability.ts`、`src/fxHistoryExportCli.ts`、`src/fxHistoryExport.ts`、`src/firstSeenStore.ts`、`src/stampedAheadRepair.ts`、`src/firstSeenRepairCli.ts`、`src/collectionHealth.ts`、`src/fxHistoryRunLog.ts`、`src/cot.ts`、`src/futuresOpenInterestHistory.ts`、`src/policyRateOfficialHistory.ts`、`src/macroSurpriseEvidence.ts` | 0.1.43 の独立したセキュリティレビューの指摘(中1・低4・情報1): 他人が書ける出力先で書き出しの一時ディレクトリをすり替えられる、ロックの名前のファイルを所有者と大きさを見ずに丸ごと読む、未来の時刻の記録が時計を直しても初見の記録の追記を止め続ける、ストアの場所の FIFO で生存確認と収集が止まる、未来の日付の CFTC の行1つで COT の初見の記録が止まる、手動の取得の未来の時刻を生存確認が見ない | 出力先のディレクトリの検査と一時ディレクトリ・一時ファイルの同一性の確認、ロックは所有者と大きさを先に見て128バイトまで読む、`tradingview-mcp-repair-first-seen`、O_NONBLOCK、記録の日付より後の行を除いて記録、どちらの起動の種類でも `fx_history_clock_ahead`。`--output` の親の realpath。レビュー後: 一時ファイルは検査した出力先の中、`/` までの上のディレクトリも検査、確かめるだけの実行は拒まない、修復は10のストアでロックはすべてかなしか・信号で解放・殺された実行の残りを報告して使い直す・生のバイトのまま、通知はすべてのストアを名指す。最終確認後: リンクの後の検査がたどる先も見る、名乗らないロックはストアの規則で判定、`--recollect` は要る記録も移す、信号は区切りで効き要約を書いてから終わる |

## ストラテジーのアラート検証

1. **発火履歴の差分取得（`get_alert_events`）**　指定したアラートの発火を古い順に返す。発火IDを使い、同じ5分間のエントリーと決済、再取得、履歴欠落、未発火を区別する。
2. **約定通知とテスター明細の照合（`reconcile_strategy_fill_alert`）**　対象の戦略・固定版・設定を揃え、注文ID・約定価格・時刻で突合する。同一足の複数約定や部分決済では候補が一意の場合だけ一致とする。
3. **検証用アラート2件の作成・期限管理（`create_strategy_alert_pair`・`manage_strategy_alert_pair`）**　注文約定専用と `alert()` 専用を対で記録し、外部通知の設定を読み戻す。照合完了または期限到達時には、作成時または明示登録時に記録した2件のIDだけを終了する。外部で作成したアラートも登録対象となる。作成途中のペアは `cancel_creation` で取り消し、別ペアの登録済みIDを保護しながら本人確認できたIDだけを停止する。
4. **元版と診断版の設定差分（`get_strategy_settings_snapshot`・`compare_strategy_settings`）**　Pine固定版、銘柄、時間足、Inputs、Propertiesを記録する。「ティックごとに再計算」など検証で許可した差を明示し、予定外の差があれば照合を保留する。

## 運用メモ

- **MCP サーバーはビルド更新後に再接続が必要**: サーバープロセスは起動時の `build/` を使い続けるため、新ツールはセッション再接続まで見えない(実分析時に `get_indicator_graphics` が未露出で直接実行により回避)。README に記載する
- **ストラテジーテスターAPI移行**(2026-07-20訂正): 当初はアプリ再起動直後の`TradingViewApi.backtestingStrategyApi`不在を遅延初期化と判断していたが、Strategy Tester表示後も復活せず、現行版ではactive chart modelのstrategy sourceへ移行したことを実機確認した。旧APIがあれば優先し、現行APIをWatchedValue相当へ適応する互換層を追加。`set_indicator_input`のsettle、`get_strategy_report`、`get_strategy_trade_ledger`、`run_backtest`を両経路へ統一した
