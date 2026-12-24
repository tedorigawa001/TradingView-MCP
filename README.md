# TradingView-MCP

**Let an AI inspect your TradingView Desktop app and help analyze your charts.**

**100+ MCP tools** for chart inspection and control, indicators, Pine Script, backtesting, market research, falsification audits, point-in-time evidence, and cross-market analysis.

Register this server with an AI agent such as Claude Code, Codex, or Antigravity, and the agent can read the chart you are currently viewing. Your signed-in account, saved layouts, and purchased custom indicators remain available in the Desktop app.

## What You Can Do

Example requests:

- "**Analyze the current chart.**" -> combine the chart image, candles, and indicator values.
- "**Read this indicator's signals.**" -> retrieve BUY/SELL labels and support/resistance values.
- "**Assess the market on both the daily and four-hour timeframes.**" -> retrieve multiple-timeframe evidence without moving the chart.
- "**Find Japanese stocks with RSI below 30.**" -> search the market scanner.
- "**Check every symbol in my watchlist.**" -> retrieve quotes for the complete list.

## How It Works

TradingView Desktop is an Electron application. When launched with its debugging endpoint enabled, an external program can inspect the chart. This MCP server provides that bridge.

```
AI agent <-> tradingview-mcp <-> TradingView Desktop (your chart)
                              <-> TradingView public APIs (quotes and scanner)
```

## Requirements

- macOS or Windows 10/11 and [TradingView Desktop](https://www.tradingview.com/desktop/) (the free plan is sufficient)
- [Node.js](https://nodejs.org/) 22 or later (check with `node --version`; Node 20 is EOL)
- An AI agent such as [Claude Code](https://claude.com/claude-code), [Codex](https://developers.openai.com/codex), or [Antigravity](https://antigravity.google/)

Publishing from source additionally requires a JDK because `prepublishOnly`
runs the complete Node.js and Bookmap add-on test suites before npm accepts a
release. npm users do not need Java.

## Setup in Three Steps

### Step 1: Install the Server

In a terminal:

```bash
npm install --global bushido-tradingview-mcp
```

The installed command is `tradingview-mcp`. You normally do not run it by
itself; the AI agent starts it as an MCP stdio server. Node.js is the only
requirement; the Java add-on in this repository is not part of the package.

### Step 2: Launch TradingView in Debug Mode

**Important:** The AI cannot inspect TradingView when it is launched normally from the app icon. Quit the running app first, then use the command for your operating system.

macOS:

```bash
open -a TradingView --args --remote-debugging-port=9222
```

To avoid typing the full command each time, add an alias and launch it with `tv`:

```bash
echo 'alias tv="open -a TradingView --args --remote-debugging-port=9222"' >> ~/.zshrc
source ~/.zshrc
```

Windows PowerShell, when the app execution alias is available:

```powershell
$tv = (Get-Command TradingView.exe).Source
Start-Process -FilePath $tv -ArgumentList "--remote-debugging-port=9222"
```

The source checkout also provides `scripts\windows\start-tradingview.ps1`. If
the alias is not on `PATH`, pass the script
`-TradingViewExecutable "C:\path\to\TradingView.exe"`. See the [Windows support
guide](docs/WINDOWS.md) for Bookmap, CI, filesystem, and scheduled-collection
details. In Windows MCP configuration files, use `npx.cmd` instead of `npx`
when the client does not resolve npm command shims.

### Step 3: Register the MCP Server

Choose the instructions for your agent. The examples use `npx`, so a global
installation is optional and the agent can launch the published package
directly.

<details>
<summary><b>Claude Code</b></summary>

Run one command:

```bash
claude mcp add tradingview -- npx -y bushido-tradingview-mcp
```

Verify by running `/mcp` in Claude Code and confirming that `tradingview` appears.

</details>

<details>
<summary><b>Codex (OpenAI)</b></summary>

Option 1 - add it with the CLI:

```bash
codex mcp add tradingview -- npx -y bushido-tradingview-mcp
```

Option 2 - add it directly to `~/.codex/config.toml`:

```toml
[mcp_servers.tradingview]
command = "npx"
args = ["-y", "bushido-tradingview-mcp"]
```

Verify by running `/mcp` in Codex and confirming that `tradingview` appears.

</details>

<details>
<summary><b>Antigravity (Google)</b></summary>

Create or update `~/.gemini/config/mcp_config.json`:

```json
{
  "mcpServers": {
    "tradingview": {
      "command": "npx",
      "args": ["-y", "bushido-tradingview-mcp"]
    }
  }
}
```

From the IDE, open the same file from `...` -> `MCP Servers` -> `Manage MCP Servers` -> `View raw config` in the upper-right corner of the agent panel. Saving reloads it automatically.

</details>

## Try It

With TradingView running in debug mode, ask your AI agent:

> Analyze the current chart.

The agent can combine tools such as `get_chart_context` (what is displayed), `get_chart_screenshot` (visual evidence), and `get_ohlcv` (numeric evidence).

## Tools (176 Total)

The AI selects the appropriate tools automatically; you do not need to memorize them.

**Structure and trade plan**

These five tools exist to answer one question — what is the entry, the stop and the targets, and why — from the chart you are looking at. Everything is descriptive: nothing places, modifies or automates an order.

| Tool | Description |
|---|---|
| `get_market_structure` | Confirmed pivots, alternating swings labelled HH/HL/LH/LL, support/resistance levels with touch and rejection counts, BOS/CHoCH events, and the last confirmed swing in each direction while it is unbroken |
| `get_trade_plan` | Entry (market-on-confirmation and limit-at-retest, priced separately), stop beyond the invalidating swing, two targets at the nearest opposing levels, cost-adjusted R, breakeven win rate, optional position size — or a refusal with the reason |
| `draw_trade_plan_on_chart` | Draws that plan and/or the structure behind it — entry/stop/target lines, HH/HL/LH/LL swing labels, scored support/resistance zones, BOS/CHoCH markers, swing trendlines — and verifies the shapes appeared; `confirm_chart_switch:true` permits timeframe switching and `confirm:true` separately permits drawing |
| `get_chart_annotations` | Which analysis drawing this server owns on a chart, how much of it is still there, and which ids went missing |
| `clear_chart_annotations` | Removes only the shapes it recorded itself; requires `confirm:true` |

A plan binds to a 15m analysis (configurable) filtered by 1h/4h structure, and returns `status:"no_plan"` with a reason instead of an invented entry when there is no directional structure, the stop would sit inside one ATR, the first target is below the reward/risk floor after spread, or the idea is against the higher-timeframe bias. Read-only structure/plan tools use `confirm:true` for a temporary resolution switch. The drawing tool separates this permission into `confirm_chart_switch:true`; its `confirm:true` only authorizes the drawing, allowing a preview after the temporary switch is approved.

The thresholds behind a plan are defaults that `rules` can override per call on `get_trade_plan` and `draw_trade_plan_on_chart`. A rule that is left out keeps its default. An unknown name or a value outside its range is refused before the chart is read. Every plan and every refusal lists the values it used in `plan.rules.applied` and the changed names in `plan.rules.overridden`, and changed rules are part of `plan_id`. The level score and the confidence score keep their fixed weights. Rules fitted to past bars make a plan look better than it is, so compare plans only under the same rules.

All five tools in this section reject unknown top-level keys before chart access. Use `rules` for threshold overrides. Both plan generation and drawing previews accept `max_quote_age_ms`. The first target must meet `min_reward_risk` before rounding for display.

Every evaluated plan, including `no_plan`, returns `plan.settings` and `plan.settings_sha256`. To reproduce the digest, apply `canonicalDefinitionHash` to the settings object (SHA-256 of compact UTF-8 JSON with recursively sorted keys, prefixed with `sha256:`). This covers the symbol, analysis timeframe, requested bar count, ordered higher timeframes and their weights, pip size, sizing and account inputs, risk and reward thresholds, bias policy, quote age limit, round-trip fee and all effective rules. Market data, chart selection, drawing options and confirmation flags are excluded. Compare the data snapshot separately. `plan_id` keeps its existing meaning.

The registry assigns a pip size of 0.01 and quote currency JPY to `OANDA:GBPJPY`, `FX_IDC:GBPJPY` and `FXTF:GBPJPY`. Each feed keeps its own symbol in the settings digest. The registry leaves the tick size unset for FX_IDC and FXTF. It never infers a contract from a ticker suffix.

Check `plan.warnings` even on refusals. With `pip_size_unavailable`, pip distances are null and the one-ATR target warning still uses price distances. When sizing is requested, `quote_currency_unavailable` means the registry lacks the currency and `quote_currency_mismatch` means the supplied currency conflicts with it. Both leave sizing unavailable. This tool only sizes positions when the verified quote currency matches the account currency. `retest_limit_omitted_stop_inside_noise` means the retest entry was left out because its stop would be closer than `min_stop_atr` or `min_stop_spreads` allow; the market entry stands. `second_target_omitted_not_above_zero` means the second measured move would end at or below zero, so tp1 carries the whole allocation; a first target or a stop there refuses the plan.

| Rule | Default | Range | Meaning |
|---|---|---|---|
| `range_break_inherit_bars` | 10 | 0 to 200 | In a range, take the direction from a break that is at most this many bars old. |
| `opposing_break_block_bars` | 3 | 0 to 50 | Refuse the plan when a break against its direction is at most this many bars old. |
| `fresh_break_bars` | 60 | 1 to 500 | A break in the plan's direction at most this many bars old counts as fresh in the confidence score. |
| `stop_buffer_atr` | 0.25 | 0 to 5 | Distance of the stop beyond the invalidating swing, in ATR. The spread stays the floor. |
| `min_stop_atr` | 1 | 0 to 10 | Refuse the plan when the stop is closer to the entry than this many ATR. A retest limit that close is left out. |
| `min_stop_spreads` | 3 | 0 to 50 | Refuse the plan when the stop is closer to the entry than this many spreads. A retest limit that close is left out. |
| `max_stop_atr` | 6 | 0.1 to 50 | Warn when the stop is wider than this many ATR. |
| `chase_atr` | 1.5 | 0 to 20 | Flag a market entry as chasing when price is more than this many ATR beyond the break level. |
| `target_min_distance_atr` | 0.25 | 0 to 10 | A level qualifies as a target only when it is more than this many ATR beyond the entry. |
| `target_min_level_score` | 25 | 0 to 100 | Lowest level score that qualifies as a target. |
| `target_min_separation_atr` | 0.2 | 0 to 10 | Smallest distance between the two targets, in ATR. |
| `fallback_target_r` | 2 | 0.1 to 20 | R multiple of the first target when no level qualifies. |
| `entry_slippage_spreads` | 0.25 | 0 to 5 | Assumed slippage of a market entry, in spreads. |
| `stop_slippage_spreads` | 0.5 | 0 to 5 | Assumed slippage at the stop, in spreads. |
| `target_slippage_spreads` | 0.25 | 0 to 5 | Assumed slippage at a target, in spreads. |

`get_chart_annotations` looks up the analysis timeframe (default `15`). It may report the most recent overlay on the same chart and symbol with `matched_by: "chart_symbol"`. Both preview and confirmed `clear_chart_annotations` require an exact chart index, symbol and analysis timeframe match. Pass the recorded timeframe explicitly when it differs from the default.

The registry lives at `~/.tradingview-mcp/chart-annotations.json` (override with `TRADINGVIEW_MCP_CHART_ANNOTATIONS_PATH`). A shape must have a unique new ID returned by a successful creation call. Readback must confirm that ID, type, text, point count and prices. TradingView can adjust point times. Missing, ambiguous or reassigned IDs stay unowned. Legacy records without ID verification remain visible with `ownership_verified: false`. Review them manually. Automatic replacement and clearing stop while any of their IDs remain live.

Drawing is opt-in per layer: `layers: ["plan"]` (default) for the trade levels, `["structure"]` for swings, levels, breaks and trendlines without the plan, `["all"]` for everything, or any subset by name. Counts per layer are capped by `max_swings`, `max_levels` and `max_breaks`. The structure layers name bars by their open time and are drawn on every supported timeframe. Each point is placed on the loaded bar at or before its time. On `1D` and `1W` the chart keeps a drawing's time as the trading day, and a bar-open time passed as it is lands one bar early. There the bar's time is first converted with the chart's own conversion, which must lead back to the same bar. After the write the bar of each structure shape is read back from the chart, and `created[].bar_anchor` says `verified` or `unverified`. A shape on another bar fails the drawing on every timeframe. A bar the chart did not confirm fails it on `1D` and `1W` and is only reported on intraday timeframes. A failed drawing is removed, and a request that cannot be placed (no loaded bar, or no conversion in this TradingView build) draws nothing. The plan lines are horizontal, name no bar and carry no `bar_anchor`.

The chart itself silently refuses new drawings past its own object limit and reports no error. An overlay is capped only when `max_chart_shapes` or `TV_MAX_CHART_SHAPES` is configured; the plan is kept first, then levels, swings, breaks and trendlines last. If the configured budget is zero, an existing overlay is left intact. The `capacity` block in the result says what fitted (`available`, `requested`, `drawn`, `reached`) and every dropped or refused shape is named in `skipped`. If an unverified shape leaves a write incomplete, the tool attempts to remove only verified additions. A failed or unconfirmed rollback reports the affected IDs alongside the original error. This cleanup cannot recreate an earlier overlay removed during replacement.

Shape times outside the bars the chart has loaded are dropped by the chart without an error, so a confirmed write temporarily switches the chart to the analysis timeframe, draws, and restores the previous resolution (verified). Set `confirm_chart_switch:true` to permit that temporary switch; `confirm:true` separately permits creating or replacing drawings, so a preview can be generated without drawing permission. Temporary switches require a known active pane. The tools restore and verify the previous selection and report restoration failures alongside any operation error. A target line's label states the gross R multiple only: the cost-adjusted one moves with every quote and stays in the plan result.

**Read charts**

| Tool | Description |
|---|---|
| `get_chart_context` | Lists the symbol, timeframe, and indicators for every visible chart |
| `get_chart_screenshot` | Captures the chart; `chart_index` can crop one chart at high resolution |
| `get_ohlcv` | Candle data with ISO timestamps and a `forming` flag for the live bar |
| `get_indicator_values` | Indicator plot values such as signals and bands |
| `get_indicator_inputs` | Indicator input names, current values, and defaults |
| `get_indicator_graphics` | Indicator labels, lines, and boxes, including Elliott Wave counts |
| `get_indicator_tables` | Indicator tables reconstructed as cell matrices, with per-table canonical SHA-256; incomplete snapshots retain their details with a null hash. [Hash contract](docs/PINE_HASHES.md) |
| `run_indicator_table_study` | Dry-run by default: serial table capture for up to 12 symbols on one explicit chart using an exact own Pine indicator version. Pages history with 106-1 bounds, reads tables once per job, returns SHA-256 and marker-cell checks, removes its own study and verifies restoration. [Contract and example](docs/INDICATOR_TABLE_STUDY.md) |
| `get_key_levels` | Aggregates sourced support and resistance within +/-N% of price |
| `load_more_history` | Loads additional historical candles without moving the viewport |

`load_more_history` makes one request by default. Set `until_exhausted:true` to continue
until two consecutive requests add no bars; `count` is then the per-request size (1–5,000).
`max_attempts` bounds the loop to 1–24 requests (default: 24 in that mode, otherwise 1).
With `until_exhausted:false` and a larger attempt budget, `count` is the total additional
bar target, and partial additions reduce the remaining request. The response retains the
bar fields and adds `attempts`, `historyLoads`, and `stopReason`: `consecutive_empty`,
`attempt_limit`, or `requested_count_reached`. An unavailable flag or one empty response
does not prove exhaustion; the two-empty stop describes this observation window only.
Growth is measured from observed bar counts, including bars arriving between requests;
aggregate `added` (or a matrix summary's `addedBars`) can therefore exceed the sum of
the per-request `added` fields. Shrinking or inconsistent counts fail instead of being accumulated. `requestedCountReached`
reports the total-count target's outcome, or `null` in exhaustion mode. Loader errors are
returned without retry. `run_strategy_regime_matrix` uses the same two-empty rule at all
three history-loading sites, with at most 24 requests per site. Each history summary
retains the stop reason and target outcome; an unmet job or reference request prevents a
`complete` verdict (`partial` unless another failure blocks it). Shared reference loads
are reported in `invariantHistoryLoad`
separately from a reference's per-job `historyLoad`, so reusing a reference is not counted
as another load. A null stop reason means no local load was performed, not exhaustion.

The same bounded paging applies to the shared cross-asset shock collector (preflight,
classification, and outcomes) and `evaluate_due_analyses` when `load_more_bars` is positive.
That option requests **additional** bars per series/analysis; its default of zero performs
no load. Unmet requests add `history_request_unmet` and prevent an overall `complete`
result; due-analysis outcome classifications themselves still describe the returned evidence.
Cross-asset details use `execution.history_load` (snake-case fields); due analyses expose
`source.historyLoad` and retain individual calls in `chartState.changes`.

`measure_carry_panel_dependence`, `run_carry_core_primary_test`, and the 60-minute source
collector in lead/lag's `resample_closed_60m_to_utc_grid` mode instead page toward a
**total** bar target. They make no load when it is already met, use chunks of at most
1,000, and stop at the target, two consecutive reads without bar-count growth, or 24
requests per series. `history_loads` (carry) and `resampling.primary/reference` (lead/lag)
retain `coverage` plus `historyLoad`: target kind, requested total, attempts, observed
window growth, stop reason, and target outcome. Growth describes the returned OHLC window,
not all bars held by the chart. An unmet target adds `price_history_request_unmet` and
prevents `complete`; the carry primary test reports `not_evaluable` with no model or
bootstrap. Lead/lag's default exact-UTC mode does not load history. The existing chart
restoration and statistical definitions remain in place; errors are not retried.
If carry dependence statistics cannot be computed after collection and restoration succeed,
the tool still returns `history_loads`, including stop reasons and target outcomes, with
`status:"partial"`, `result:null`, `carry_dependence_not_evaluable`, and a redacted
`calculation_error`. A history shortfall remains a separate `price_history_request_unmet`
issue. Collection or restoration failures continue to fail as errors.

**Operate charts**

| Tool | Description |
|---|---|
| `set_symbol` | Changes the selected pane's symbol and waits for its native main series. Defaults to the active pane. An unprefixed symbol uses the exchange TradingView resolves. |
| `set_timeframe` | Changes the selected pane's timeframe and waits for its native main series. |
| `set_indicator_input` | Temporarily changes indicator or strategy inputs without saving them |
| `get_replay_status` | Reads Bar Replay availability, state, and historical cursor time |
| `start_chart_replay` | Verifies symbol/timeframe and starts Replay after dry-run and confirmation |
| `step_chart_replay` | Advances a paused Replay by 1-100 bars and verifies time advancement |
| `stop_chart_replay` | Stops Replay after dry-run and confirmation and returns to real time |

Chart switches return `dataReady: true` after the requested pane and native series agree on the symbol and timeframe, the previous data has been cleared for the new series generation, and the completion notification for that generation arrives with a positive bar count. The final pane readback must still match the resolved exchange listing and timeframe. An already-selected target verifies the current series without writing. A switch selects its pane, as TradingView does by default. If readiness cannot be verified within eight seconds, the operation fails and attempts to restore the previous setting on the same pane, including its data. A step that fails before writing leaves the earlier steps of the same request restorable. When a write may still be pending, nothing more is written and the error says restoration was not verified. `wait_for_data: false` explicitly opts into display-only switching and returns `dataReady: false` with `bars: null`.

TradingView can select a pane when that pane is switched, and tools that name no chart act on the selected one. A tool that switches a chart temporarily therefore selects the earlier chart again once every pane is restored. If that fails, the tool reports a failed chart restoration; `evaluate_analysis_overlay_outcome` keeps its result and adds `chart_selection_restore_failed`. A selection that was unknown before the switch is left as it is. `set_symbol` and `set_timeframe` are lasting changes and do not select the earlier chart again.

**Data outside the chart**

| Tool | Description |
|---|---|
| `get_quotes` | Quotes and technicals such as RSI and aggregate ratings |
| `get_mtf_overview` | Batch scanner snapshots for multiple symbols and timeframes without chart interference; these may include forming-bar values. Use `get_closed_mtf_summary` when confirmed native bars are required |
| `get_closed_mtf_summary` | SMA20/50/200, EMA20, RSI14 and ATR14 recomputed from successor-confirmed native OHLC at one common cutoff. Resolves an unqualified ticker only against the selected pane, then binds to its full listing. Reuses matching panes; other timeframes require `confirm=true` for temporary changes and restoration. Rejects data-ready timeout notes and mismatched native cadence. No scanner substitution; insufficient history returns null/partial |
| `get_closed_chart_snapshot` | Batch original/requested native timeframes for up to four displayed, exchange-qualified panes at one OHLC cutoff. Includes bounded confirmed OHLC, indicators, separately timed execution quotes and whole-layout restoration evidence. Shared lock covers all panes and quotes; temporary changes require `confirm=true`. Refuses observed manual drift, Replay and failed restoration. No scenario evaluation or persistence. [Contract](docs/CLOSED_CHART_SNAPSHOT.md) |
| `evaluate_fixed_scenario` | Stateless comparison of explicit, version/hash-pinned close-band conditions and supplied confirmed native bars. Keeps boundaries, streaks, timeframe OR, gaps, original scenario text and exact evidence separate. No inferred rules, chart access, persistence, notification decisions or automation changes. [Contract](docs/FIXED_SCENARIO.md) |
| `prepare_native_bar_recording` | Read-only destination/scope/10-minute single-use plan, including temporary 15/60 pane changes and restoration. No chart access, lock or initialization. Only displayed MXNJPY/XAUUSD, at most 40 confirmed bars each. Separate human approval required; a plan/hash is not authentication. The store root is fixed at `~/.tradingview-mcp/native-bar-history/v1`; other roots, including external volumes, are refused. [Storage contract and release blockers](docs/NATIVE_BAR_FIRST_SEEN_DESIGN.md) |
| `record_native_bar_snapshot` | After explicit per-invocation approval, consume that same server's plan/hash with `confirm=true` and freshly capture native evidence. Store lock precedes chart lock; full restoration precedes immutable payload/receipt publication. No supplied OHLC, backdating, quotes, alerts, journals or Dot integration. A failed first attempt may leave initialized metadata |
| `get_native_bar_recording_status` | Read-only original-id lookup after success, timeout or lost acknowledgement. Distinguishes pending, committed, pruned, quarantined and incomplete maintenance, and counts preserved side files; never recaptures or initializes storage |
| `get_native_bar_history` | Bounded local first-seen and observed revision occurrences, including A/B/A and volume-only changes. Context epochs stay separate; missing windows are not deletions. After pruning, original occurrence numbers are unknown, not renumbered initial versions; retention evidence boundaries are explicit. No chart access or writes |
| `get_native_bar_history_as_of` | Select locally observed occurrences only when both observation and logical receipt times are at/before the requested UTC cutoff. No later revision backfill; exact historical storage visibility is not proven |
| `prepare_native_bar_history_prune` | Read-only exact expired-pair preview based on more than 90 elapsed days of observation/storage age. Separate deletion approval required; no automatic pruning. While production execution is disabled the preview lists the exact scope and blocker but issues no plan |
| `prune_native_bar_history` | Production execution currently disabled pending production-qualified descriptor-anchored integration. [Synthetic native primitives](native/native_bar_fs/README.md) are disconnected from MCP execution. Recording permission never grants deletion permission |
| `prepare_native_bar_clock_recovery` | Read-only preview of exact committed pairs stamped more than one minute ahead, affected observations and byte counts. No restamping, quarantine or deletion during preview; while production execution is disabled it issues no plan |
| `recover_native_bar_clock_ahead` | Production execution currently disabled pending production-qualified descriptor-anchored integration. Synthetic-only tests exercise separately approved byte-preserving quarantine and interrupted recovery. No restamping, chart or automation changes |
| `get_ohlcv_key_levels` | Read-only OHLC-derived levels: strict 3-left/3-right swings, fixed 5-bps seed merging, post-confirmation contacts/rejections and source timestamps. Uses the bound provider's session/timezone/holiday/correction metadata to distinguish declared closures from missing expected bars; unknown gaps stay conservative. Visits reset at long gaps, including declared closures. Returns filter denominators and calendar provenance; no chart changes, history loading, strength ranking or trade signals. [Calendar contract](docs/TRADING_SESSION_CALENDAR.md) |
| `get_moving_average_context` | Map the explicitly identified ten-line Simple Moving Averages study's input IDs to plot IDs: period, SMA method, source price, visibility, confirmed value and adjacent-bar slope with elapsed seconds. Uses exact native timestamps and verifies both SMA values against loaded OHLC when possible; insufficient verification stays partial. Other studies are listed as unmapped, not guessed from names. No chart changes, history loading or scanner fallback. [Mapping contract](docs/MOVING_AVERAGE_CONTEXT.md) |
| `scan_market` | Market screening, for example Japanese stocks with RSI below 30 sorted by volume |
| `get_economic_events` | Economic calendar filtered by country and importance |
| `prepare_pine_calendar_update` | Compare a fixed Pine schedule with economic releases, report changes and expiry, and preview a new private copy. [Calendar format and example](docs/PINE_CALENDAR_UPDATE.md) |
| `save_pine_calendar_update` | Recheck an approved calendar proposal and save a new private script when the proposal hash still matches. |
| `get_watchlist` | Your TradingView watchlist |
| `list_alerts` | Read-only list of your price alerts |
| `get_alert_events` | Read retained alert firings in chronological order for one `alert_id`. Pass the previous `next_cursor` as `cursor` on the next read. |
| `get_strategy_settings_snapshot` / `compare_strategy_settings` | Pin a pane, study, Pine ID and fixed version. Compare two captured snapshots, including strategy Properties. Match unique labels across Pine input renumbering. An allowance pins the diagnostic input ID (original ID for removal), label and exact before/after values. |
| `reconcile_strategy_fill_alert` | Match an order-fill alert ID and fire ID to one closed tester trade. Identical fills, partial quantities without a unique match, a changing report or incomplete evidence return `held`. |
| `create_strategy_alert_pair` / `manage_strategy_alert_pair` | Preview, create or explicitly register a log-only order-fill and function-call pair. Check its deadline, close registered IDs or use `cancel_creation` to stop verified IDs from an unfinished pair. |
| `create_analysis_alerts` | Previews and idempotently creates expiring Confirmation, Invalidation, and Target 1 alerts after explicit confirmation |

For incremental checks, store each event by `(alert_id, fire_id)` and commit it with the cursor. Retrying a cursor can return the same IDs. Events are in firing order even within one second. `fire_time` timestamps the notification and `bar_time` identifies its bar when available. Messages over 4,096 UTF-16 code units are flagged and truncated at a code point boundary.

An initial read covers the retained log. Pagination requires an empty continuation to prove the end, including after a short page. Incremental reads may instead stop at the exact cursor. Reads return up to 200 events in at most five requests of up to 50 rows; an empty boundary probe permits exactly 200. A saved cursor still works on larger logs if it is within reach. Missing cursors, scan limits, oversized pages, unstable order, changed metadata (`alert_changed`), or disagreement with the latest firing return `history_gap` without advancing. `never_fired` requires an active, healthy alert, a null last-fire time and an empty log; inactive or errored empty logs are inconclusive (`alert_state_unconfirmed`). Invalid IDs, invalid timestamps and transport errors raise errors. If metadata or a history page contains invalid JSON, the read fails without returning response fragments, partial events or an updated cursor. The service does not certify that earlier records were never removed.

Capture each loaded fixed version with `get_strategy_settings_snapshot`. Compare both snapshots, including strategy Properties, with `compare_strategy_settings`. Match unique labels across input renumbering and allow exact before/after values only (`null` denotes absence). For separate Pine IDs, explicitly pass `pine_pair: { original, diagnostic }` naming both IDs. Digests check internal consistency. Caller-supplied snapshots and labels do not authenticate the source, data or equivalence of strategy code.

For `reconcile_strategy_fill_alert`, supply the order alert's `alert_id`, its `fire_id`, and the tester target (`chart_index`, `study_id`, `pine_id`, `version`). Supply the pinned `comparison` when comparing separate versions. The template’s pipe-separated order ID, price, side, quantity, bar and fired time must identify one closed exit. A supplied comment must also agree. The result distinguishes tester bar time from fire-second precision and includes any remapped setting IDs.

**Creating and registering pairs.** Preview `create_strategy_alert_pair` with a fresh UUID, an active strategy template and an absolute expiry within the next 30 days. Confirm to create two log-only alerts with external channels disabled. The saved plan allows retries after the template changes. Alternatively, `manage_strategy_alert_pair` with `action: "register"` and confirmation authorizes later cleanup of two existing IDs, including alerts created outside MCP. The pair must have identical settings and the required order-fill and function-call modes. UUIDs are case-insensitive; an alert may belong to only one registered pair on the same account.

**Interrupted creation.** Keep the pair UUID, template ID and expiration together. MCP validates existing registrations before sending either request. An unreadable registration blocks creation. MCP records each request before sending it and saves each acknowledged ID. A confirmed create can stop verified alerts during recovery, including when resuming a cancelled plan. Both pair tools carry `destructiveHint: true`. Previewing never sends a change.

- **Safe retry.** A confirmed CDP discovery or handshake failure before dispatch, or a browser session check that prevents sending, permits retry once MCP removes the claim. Restore the original session and retry the same plan. If removal succeeded but the directory sync failed, retry is safe while the claim remains absent. A claim that reappears after a crash blocks resending. The template and expiry are fixed. To change either, cancel and resolve the old plan before using a new UUID.
- **Name collision.** A collision before the first request requires `manual_review`. Check the existing alert in TradingView. A collision before the second request offers `cancel_creation` to stop the verified first ID. Cancellation never stops an unknown alert by name.
- **Pending readback.** If a saved `alert_id` returns no rows, `created_alert_readback_pending` gives `next_action: "retry_same_plan"`. Wait briefly and repeat `create_strategy_alert_pair` with the same UUID, template ID and expiry. Confirmation rechecks the saved ID without recreating it. Once verified, any remaining unsent request can proceed. If the ID stays missing, inspect it in TradingView before deciding whether to cancel. A returned row that conflicts with the plan remains `created_alert_readback_mismatch`.
- **Metadata readback.** If the response body cannot be read as JSON, `alert_metadata_unavailable` lists `read_failed_ids` and recommends `retry_same_plan`. A parsed response with invalid metadata returns `invalid_alert_metadata` with `identity_errors` and requires `manual_review`. During cancellation, repeat `cancel_creation` for temporary read failures.
- **HTTP and API errors during individual readback.** After MCP saves an issued ID, an HTTP error such as 503 or a response such as `{"s":"error"}` raises a tool error. The message identifies the pair, mode and issued ID. Once access recovers, retry the same plan to recheck that ID. MCP only sends a remaining request if it has not already been sent. If abandoning the plan, use `cancel_creation`. If the create request itself has an unknown outcome, follow the uncertain send procedure below.
- **Final registration.** After both individual readbacks, a hold includes `phase: "registration"`, the pair UUID, `order_id` and `calls_id`. The field `both_active_at_readback` describes the last individual checks. Both alerts may still be active. If either row is missing, retry the same plan to recheck both saved IDs. If registration throws, inspect the registration and both IDs identified in the error before taking further action.
- **Uncertain send.** A timeout or disconnect after dispatch leaves the outcome unknown. An apparent quota, expiration or condition error cannot prove that TradingView created nothing. MCP keeps the claim and attempts to stop verified sibling IDs. A second-request error identifies the mode and the first ID’s last observed active state. Holds for a name collision or readback mismatch include `mode`, `previous_alert_id` and `previous_active_at_readback` when the first ID was verified. Use `cancel_creation` if abandoning the plan. Only `stopped_ids` confirms a successful stop and readback in that operation. Otherwise the first alert may remain active and occupy a slot. Inspect it promptly.
- **Blocked retry.** A failed claim release can leave a claim even after a proven pre-send failure. A failed ID write can leave an active alert without a stored ID. Preserve the error, including any returned ID. On `creation_uncertain_do_not_resend`, do not resend, delete the claim or reuse the UUID for another plan. Follow the cancellation procedure below.
- **Missing evidence.** A missing or legacy plan may make cancellation impossible. On `creation_ownership_unconfirmed`, `next_action: "manual_review"` or an unreadable record, preserve the files and inspect the original account, names, IDs and creation times in TradingView. Manually stop or remove only alerts you can identify and verify are outside any other registered pair. Never register a same-name replacement as a recovery shortcut.

**Cancelling a partial creation.** Use `manage_strategy_alert_pair` with the same UUID and `action: "cancel_creation"`. Preview with `confirm: false`, then confirm with `true`. After ownership checks pass, confirmation records the cancellation and attempts to stop verified alerts while preserving logs. An interrupted cancellation can be repeated. Follow `next_action` when present. For `manual_review`, inspect the accounts and IDs before taking any further action.

| Result | Follow-up |
|---|---|
| `creation_cancelled` | Done. Any `protected_ids` remain under another registered pair's control. Leave them alone. |
| `creation_ownership_unconfirmed` | The plan remains unchanged. No cancellation or stop is recorded by this attempt. Verify the original account and records manually. |
| `partial_creation_read_failed` | Inspect `read_failed_ids` and retry cancellation after access recovers. MCP rechecks identities and active state before stopping. |
| `partial_stop_unconfirmed` | Inspect `ids`, the targets of the stop request. An alert may still be active even when `read_failed_ids` is empty. Retry cancellation only if directed. Invalid rows require manual review. |
| `partial_creation_needs_review` | Check `unresolved` names and `identity_errors` for the requested IDs and validation reasons. After automatic recovery, follow `next_action` to cancel the unfinished plan or review it manually. |

**Deadline and cleanup.** A scheduler must call `action: "check"`. The local clock only makes an expiry check due. Both alerts must also be inactive on TradingView before expiry cleanup. An earlier verified STOP/LIMIT exit can authorize stopping both. Confirmed cleanup checks the account and identities, archives the retained logs in the private `.alert-pairs` directory beside the chart lock, and verifies deletion. Archives accept up to 2,000 events per alert (41 requests) and 16 MiB total. An inactive healthy alert with an empty log and null last-fire time can be archived as inconclusive. Truncation, provider errors, incomplete history, history changed after archiving, or a missing alert before archiving can require manual review indefinitely. Preserve the records, export or inspect the available history in TradingView, and manually clean up identified alerts if evidence cannot be recovered. A partial deletion after a verified archive can resume. Historical malformed receipts require manual recovery; do not erase a create claim to retry a request.

**Market context and evaluation**

| Tool | Description |
|---|---|
| `get_market_snapshot` | Combines multiple markets, timeframes, and events in one acquisition window with explicit quality status |
| `get_execution_snapshot` | Normalizes bid/ask, spread, pip/tick, and feed mode; reports ready only after observing a post-request price update |
| `get_trade_decision_context` | Binds chart, OHLC, levels, MTF, events, COT, real yield, and bid/ask to one `snapshot_id`; blocks live execution evidence during Replay; the event gate reads the calendar around the request (releases from the after-release minutes before it to the before-release minutes after it completes, shown in `event_gate.window`) and waits when the calendar cannot be read (`unavailable`) or may lack an event in the window (`incomplete`) |
| `get_aligned_history` | Strictly aligns closed bars from multiple charts by UTC timestamp without forward filling |
| `compute_market_features` | Deterministically computes returns, ATR, volatility, and correlation from aligned history |
| `compute_market_regimes` | Classifies closed OHLC as trend/range/transition and low/normal/high volatility using only prior evidence and explicit thresholds; it does not optimize or recommend trades |
| `compute_correlation_regimes` | Classifies rolling return correlation between two exact chart bindings; uses closed bars matched by UTC timestamp without forward filling |
| `run_strategy_regime_analysis` | Runs an exact saved strategy temporarily, joins its full ledger to labels closed before entry, and reports PF, expectancy, win rate, drawdown, and coverage by directional, volatility, combined, and optional DST-aware session regimes; verifies cleanup and chart restoration |
| `run_strategy_regime_matrix` | Serially evaluates up to 12 symbol/timeframe/strategy jobs under one regime/session contract, optionally loading up to 20,000 bars per job; isolates failures, restores after every job, stops after restoration failure, and does not rank or pool currencies |
| `run_market_event_study` | Runs closed-OHLC event studies with exclusive branches, decision-time-correct session handoffs, same-timestamp policy, Bonferroni reference, returns, MFE/MAE, folds, confidence intervals, declared trials, and optional prior price/volatility regimes; FVG populations can be frozen by time window, direction, and regime |
| `run_event_study_falsification_audit` | Calibrates frozen FVG retest, session auction, and event-aftershock candidate rules against white-noise, regime-switching-volatility, and bid-ask-bounce synthetic OHLC; a draw that cannot evaluate the rule (a study that is not complete, whether for too few events or a quality issue such as a session with an incomplete range, or too few events at the candidate branch and horizon or in a predeclared fold) is reported in `notEvaluableSeeds` and left out of the rate, which is null when none is evaluated (standard v3; rates measured under v1 stay their own evidence; the CLI exits non-zero for a run with no rate); it does not access charts, networks, or journals or pool rates across models |
| `register_event_study_hypothesis` | Registers an immutable event-study or feature-study hypothesis and outcome contract in the local append-only research journal |
| `get_event_study_journal` | Lists hash-bound event-study evidence or compares exact selected records without accessing a chart |
| `get_dxy_context_gate_template` | Returns the fixed Pine template that reads confirmed DXY daily data with `lookahead_off` and exposes its return and gate plots |
| `run_yield_price_nonconfirmation_study` | Uses two exact charts to detect a target that fails to follow a confirmed driver and then breaks structure in the opposite direction; returns multi-horizon and fold-level return/MFE/MAE without exact-time matching or forward fill |
| `run_external_label_study` | Measures outcomes after caller-supplied point labels such as daily OI; requires at least one-bar lag, rejects zero lag, supports daily/weekly data, and guarantees point-in-time behavior only for the join, not the supplied labels |
| `compute_lead_lag_relationships` | Joins closed returns by exact UTC time and reports every lag from -N to +N, Fisher-z intervals, and fold sign stability. Default v3 causally standardizes each series by the preceding 20-return RMS. It reports Bonferroni and empirical family-wise p-values without selecting a best lag. Because the shared clustered-volatility null still exceeded nominal 5%, `candidateEligible` and journal recording remain fail-closed pending recalibration. `return_standardization: none` exists only to reproduce raw-return v2. |
| `run_lead_lag_falsification_audit` | Runs the frozen lead-lag gate against paired synthetic nulls and returns a fully resolved, hash-bound calibration configuration without reading TradingView; a draw on which no positive lag has the data the gate needs is reported in `notEvaluableSeeds` and left out of the rate (runner v7, or v6 for the legacy contract; rates from earlier runners stay their own evidence) |
| `run_feature_outcome_falsification_audit` | Runs the actual `candidateEligible` rule against three deterministic synthetic nulls, including fixed 1,000-repetition empirical-null calibration, and reports per-model candidate rates, Wilson intervals, and unevaluable seeds |
| `run_feature_outcome_power_audit` | Injects a signed next-bar effect after a frozen body-direction bucket and reports detection, Wilson interval, and miss rate by effect and model; it preserves signal-bar shape but does not establish market alpha or profitability |
| `compute_feature_outcome_relationships` | Classifies ATR compression, body direction, wick imbalance, streak, range position, and gaps using only contemporaneously available evidence, with outcomes and fold distributions by bucket. Optional selection compares against all bars in the same time/regime population. Empirical calibration uses a fixed 1,000-repetition circular moving-block null and requires Newey-West, Bonferroni, and family-wise empirical tests at horizon 1; it does not optimize thresholds or recommend trades |
| `compute_session_profile` | Computes DST-aware, cross-midnight session ranges, returns, opening-range extension, high/low times, VWAP behavior, prior-session level tests, holiday/short-session quality, gaps/overlaps, and volume coverage; TradingView volume is explicitly unverified tick/exchange volume |
| `get_price_action_context_template` | Returns the audited close-confirmed Pine template for pin bars, engulfing bars, and 20-bar sweeps |
| `get_price_action_context` | Reads the latest price-action plots only after verifying the exact saved template, on-chart instance, inputs, symbol, and timeframe |
| `run_price_action_pattern_study` | Descriptively measures naked-entry outcomes for the three frozen price-action patterns and reports same-clock-hour baselines |
| `get_volume_profile_context_template` | Returns the audited Pine proxy for completed prior-session POC, VAH, and VAL derived from chart-bar volume allocation |
| `get_volume_profile_context` | Reads completed profile levels only after exact source, version, placement, input, symbol, and timeframe verification |
| `run_volume_profile_reaction_study` | Runs the frozen 60- or 240-minute VAH/VAL reaction study with same-prior-regime controls; it does not claim order-flow evidence |
| `run_volume_profile_poc_reversion_study` | Runs the separately frozen 60-minute POC-reversion study and keeps its population separate from VAH/VAL reactions |
| `compute_round_trip_cost` | Computes round-trip spread, slippage, and commission under explicit assumptions |
| `compute_cost_adjusted_risk_reward` | Pure caller-supplied entry/stop/target scenario arithmetic with an explicit bid/ask/mid or already-executable price basis. Applies spread once, separate adverse entry/stop/target slippage, and one total round-trip fee in the declared price unit. Reports gross/net reward-to-risk and signed target profit; no quote acquisition, freshness claim, quantity, account access or order placement. [Scenario contract](docs/COST_ADJUSTED_RISK_REWARD.md) |
| `compute_position_size` | Floors position size from loss limit, Entry/Stop, costs, quantity constraints, and fresh FX conversion evidence |
| `evaluate_due_analyses` | Previews due nonterminal journal analyses, then after confirmation temporarily switches the selected chart, evaluates, records, and restores it |
| `get_analysis_performance` | Aggregates the live journal into outcomes, gross/net R, MFE/MAE, and time-to-hit with explicit populations and exclusions |
| `validate_trade_plan` | Validates direction, expiry, current price, evidence freshness, event blackout, and net reward/risk without touching the chart |
| `get_cme_gold_open_interest` | Reads `TOTAL GC FUT` all-contract OI from the CME Daily Bulletin (the row rebuilt in column order from where its text sits on the shown page; each figure is placed in the Globex volume, PNT volume or open interest column the contract-month rows mark out, and the open interest is the figure in its column, a blank change meaning it did not change; the bulletin's page headers must agree on its number and date, and a row of any other shape is refused rather than guessed) and records first-seen preliminary/final state without mixing chart contract baskets |
| `reconcile_gold_open_interest` | Reconciles COT gold OI with locally first-seen CME `TOTAL GC FUT` on exact dates only, with no nearest-date interpolation |
| `get_positioning_context` | Returns CFTC COT history, OI normalization, weekly change, and three-year percentile; when first-seen storage exists, `available_at` is the observed time rather than an estimate |
| `get_futures_flow_context` | Combines directed CME/COMEX daily futures price/volume Z-score with weekly COT. Chart OI is the default; `cme_daily_bulletin` is XAUUSD-only, keeps preliminary/final and contract baskets separate, records prospective first-seen revisions, never fills missing CME dates from chart data, and supports `as_of` vintages |
| `get_real_yield_context` | U.S. Treasury 10-year par real CMT, restricted to locally first-seen versions when `as_of` is supplied |
| `get_policy_rate_context` | Returns first-seen policy rates for eight currencies as of a requested time, requiring both conservative `available_at` and observed `first_seen_at` |
| `get_exploratory_policy_rate_history` | Returns isolated official revised policy-rate history for exploration only; it makes no historical-availability claim and cannot support prospective/OOS evidence |
| `carry_panel_preflight` | Checks common policy-rate start, non-overlapping anchors, OOS remainder, and gaps for a frozen pair/period/horizon; it never backfills uncollected history and reports `not_evaluable` below the requirement |
| `estimate_carry_panel_effective_sample` | Estimates correlation-adjusted effective sample size from frozen carry returns using date-level circular moving-block bootstrap; it does not select or optimize |
| `measure_carry_panel_dependence` | Temporarily acquires a daily FX panel and reports observed pairwise rho and block-bootstrap design effect on exact non-overlapping dates; dynamic official-rate signs remain exploratory and non-point-in-time |
| `get_carry_core_primary_readiness` | Reads the frozen carry primary-test readiness from first-seen rates and complete collection heartbeats without switching a chart |
| `run_carry_core_primary_test` | Runs the frozen five-pair carry panel with first-seen rates, pair fixed effects, and anchor-date block bootstrap on the fixed 20-business-day anchor grid from 2026-07-28 (an anchor whose anchor or endpoint close is missing for any pair, including a window ending on a still-forming bar on the run date, is excluded, never moved); remains `not_evaluable` below 60 complete clusters |
| `get_oanda_flow_collection_readiness` | Reports whether the local OANDA retail-flow collector is configured without making a request or exposing its token |
| `get_cot_crowding_unwind_overlay_template` | Returns the audited Pine overlay for supplied COT crowding context and prior daily structure; it does not fetch or infer orders or stops |
| `get_cot_crowding_unwind_context` | Describes a daily EURUSD/USDJPY leveraged-money crowding and price-break proxy without claiming observed execution flow |
| `preflight_cross_asset_shock` | Verifies exact closed-bar coverage for an EURUSD/USDJPY, DXY, US10Y, and XAUUSD shock study while restoring the temporary auxiliary chart |
| `preflight_research_oos` | Checks recorded usage and forward period declarations before OOS evaluation. Overlap blocks, and so does a declaration unless `research_id` is the declaring study's and the interval is exactly its ended period; absent records require review, never automatic approval. No reservation or backtest interception. See [OOS preflight](docs/RESEARCH_PERIOD_USAGE.md#oos-preflight) |
| `classify_cross_asset_shocks` | Classifies frozen same-UTC cross-asset shock states without producing outcomes, candidates, or trade instructions |
| `evaluate_cross_asset_shock_outcomes` | Measures descriptive 15/30/60/120-minute outcomes for non-overlapping frozen shock states without producing a candidate |
| `preflight_bookmap_flow_price_join` | Reads one bounded local Bookmap Collector JSONL and verifies conservative receipt-time coverage against active EURUSD M1/M5; CME flow remains a single-venue futures proxy |
| `audit_pine_indicator` | Statically audits a user-owned Pine indicator for repainting risks, ignoring only what is inside comments and string literals (a URL in a string no longer hides the code after it) |
| `compare_indicator_observations` | Detects changes in the same-bar values before and after reload |

### First-seen collection CLI

`npm run collect:first-seen -- --cot-symbol OANDA:EURUSD --cot-symbol OANDA:XAUUSD` collects COT, the U.S. 10-year real yield, and all-contract GC open interest from the CME Daily Bulletin into append-only first-seen logs. `npm run coverage:first-seen` reports collection days, revisions, and first/last observation dates for COT, real yield, futures OI, and policy rates as JSON. Set scheduled COT symbols with `TRADINGVIEW_MCP_COLLECTION_COT_SYMBOLS=OANDA:EURUSD,OANDA:USDJPY,OANDA:XAUUSD`, or pass `--cot-symbol` per symbol as the launchd example does. Naming them matters: with neither, the CLI collects only its two-symbol default, and a symbol added once by hand stops being collected without any error. A source that was fetched but not recorded in its first-seen log (a write that failed, or a latest real-yield value that is missing, invalid or future-dated) counts as an error: the run is `partial`, exits non-zero, and records a partial heartbeat, which the health check reports.

`npm run collect:research-hypotheses` appends a run record to `~/.tradingview-mcp/research-collection-heartbeats.jsonl` whether or not a hypothesis fired, because the evidence file only grows on a closed event and the frozen hypotheses produce roughly one every ten days. Without it a quiet week and a dead collector are the same record, and the second cannot be filled in afterwards. Override the path with `TRADINGVIEW_MCP_RESEARCH_COLLECTION_HEARTBEAT_PATH`. Coverage reports run count, maximum gap in hours, latest-run age, chart-restoration failures, and per-hypothesis attempts against events.

`npm run collect:policy-rates` reads `ECONOMICS:*INTR` for USD/EUR/JPY/GBP/AUD/NZD/CAD/CHF in sequence and appends changes to `~/.tradingview-mcp/policy-rate-first-seen.jsonl`. Every run that successfully acquires all eight currencies, persists values, and restores the chart is also recorded in `~/.tradingview-mcp/policy-rate-collection-heartbeats.jsonl`, whether or not a value changed. This lets the primary test verify first-seen values and collection continuity separately. Override the heartbeat path with `TRADINGVIEW_MCP_POLICY_RATE_COLLECTION_HEARTBEAT_PATH`. Coverage reports distinct run days, same-day reruns, maximum business-day age between runs, intervals beyond the frozen five-day limit, and latest-run age. The script uses the same cross-process chart lock as the MCP server, passes the approved `--confirm-chart-switch`, and verifies restoration after every currency. Because TradingView's 00:00 UTC bar is not a release timestamp, `available_at` is conservatively set to 00:00 UTC on the next business day. This reproducible boundary prevents meeting-day lookahead but is not the actual publication time.

`npm run health:collections` checks the scheduled-collection heartbeat logs without opening TradingView. Policy-rate collection is stale when it did not complete on the current business day; hourly research collection is stale after two hours. First-seen collection is checked against its latest expected weekday 10:30 or 22:30 JST run, and a completed but partial source run is unhealthy. A latest heartbeat stamped more than a minute after the check read its log, by a clock that ran ahead and was then set back, reads as fresh while its log refuses every later heartbeat until the clock reaches it: each collector's coverage reports it as `latest_in_future`, and the check reports `policy_rate_clock_ahead`, `research_clock_ahead` or `first_seen_clock_ahead` (its age in hours, negative, rounded away from zero to 0.01 hour), is stale, and its notification asks to check the system clock. Setting the clock right does not clear such a block: the log keeps refusing every record stamped before its latest until the clock reaches that stamp, and the collector stamped its data logs with the same clock, so the notification names the repair of every store the collector writes (the first-seen collection: `first-seen-heartbeat`, `cot`, `real-yield`, `futures-open-interest`; the policy-rate collection: `policy-rate-heartbeat`, `policy-rate`). Once the clock is right, `tradingview-mcp-repair-first-seen --store <store>` (`npm run repair:first-seen -- --store ...` from a checkout) reads the store's log as the store reads it, taking no lock, and prints which tail of records is stamped more than a minute after the clock now, and anything an interrupted repair left (a temporary file, a sidecar whose records the log still holds, a lock whose process is gone); it lists earlier repairs' sidecars apart, changes nothing, and a store with nothing ahead says so. With `--apply` it takes every lock of the store, never waiting on one while holding another (between tries it waits under a quarter of a second, close to how often collectors poll a lock, and tries the busy lock first, within the store's lock wait), moves exactly that tail, byte for byte, to a new owner-only sidecar `<log>.ahead-<time>.jsonl` and rewrites the log without it, so the next record is recorded (at the first moved sequence). It refuses when nothing is stamped ahead, when the log does not read (a dry run says to run again, as a collector may have been appending), or when anything else is odd. The stores it repairs are the three heartbeats, `cot`, `policy-rate`, `real-yield`, `futures-open-interest` (CME gold open interest), `official-policy-rate` (its history and raw snapshot logs), `macro-surprise`, and one instrument's FX history run log, manifest and page checkpoints together (`fx-history --instrument ...`). The real-yield log's sequences are cited by evaluation logs and the FX history's by exports already written, which the command cannot find, so there `--apply` also needs `--force`; for the FX history, a kept collection or run that needs a record being moved is refused unless `--recollect` is given, which moves it too, with the records after it in its log, and lists in `collect_again` the ranges to collect again, so that each is recorded anew. A lock that names no process (the macro-surprise store's) is never reported as a killed run's: while it is younger than the minute after which the store's own writer takes it over, `--apply` waits for it and says its holder cannot be told, so it must not be removed while anything may run; once older, `--apply` takes it over as that writer would. SIGINT, SIGTERM or SIGHUP stops `--apply` at its next step that can stop (a lock being taken is taken and then released), releases every lock, prints what was done, the summary on stdout and why it stopped on stderr, and ends by that signal; a second signal ends it at once. A repair killed outright (SIGKILL, power loss) can leave a sidecar, a `.<log>.repair-<id>.tmp` file and the store's lock: the next dry run reports them, the lock must then be removed by hand once no collector, server or repair is running (its process is gone), and the next `--apply` uses the sidecar instead of writing a second one and removes the temporary file. A repair of several logs that stops part-way says which logs it rewrote; running it again finishes it. The research journals that refuse a record stamped before their latest (research trials, research period usage, forward period declarations, forecast losses, risk backtests, backtest slices, realized covariance) are not repaired: their records are research decisions, cited by sequence elsewhere, and moving them would rewrite that history. If the clock was ahead when one was written, wait until the clock passes the stamp; if it is far ahead, stop the MCP server, keep a copy of the journal, check that no other record cites the sequences of the lines stamped ahead (they are always its last lines), remove those lines, keeping each remaining line ending in a newline, and note in your research record why. A heartbeat recorded while the check waited for its log, or less than a minute ahead, is not reported. Missing or malformed evidence fails closed. Use `--scope research`, `--scope policy-rate`, or `--scope first-seen` to read and assess only one collector. The command emits one JSON result, exits nonzero when stale, and stays notification-free by default. On macOS, `--notify` sends a local notification only for stale, partial, or failed checks; it never includes market data.

For a repository-location-independent launchd setup, install the package globally (`npm install -g bushido-tradingview-mcp`) and replace the placeholders in the examples: `/ABSOLUTE/PATH/TO/node` with the output of `command -v node`, `/ABSOLUTE/PATH/TO/node_modules` with `npm root -g`, `/ABSOLUTE/PATH/TO/TradingView-MCP` with a built checkout (for the examples that still run from one), and `YOUR_USERNAME` with your macOS user. launchd expands neither `~` nor environment variables. The [research health agent](docs/launchd/com.tradingview-mcp.collection-health-research.plist.example) runs hourly on all seven days, so a Friday-night outage is detected within the two-hour threshold. The [first-seen health agent](docs/launchd/com.tradingview-mcp.collection-health-first-seen.plist.example) runs 45 minutes after each collection window. The separate [policy-rate health agent](docs/launchd/com.tradingview-mcp.collection-health-policy-rate.plist.example) runs at 11:15 JST on weekdays, after the 10:45 collector. These agents and the first-seen collector do not use `WorkingDirectory`; moving the source repository does not break the installed jobs.

`npm run collect:official-policy-rates` writes to a separate exploration-only official-history store. Sources include the ECB Deposit Facility SDMX CSV; BoC Valet `V39079`; the exclusive date splice of FRED `DFEDTAR` with the midpoint of `DFEDTARL`/`DFEDTARU` from 2008-12-16; RBA F1 `FIRMMCRTD`, joining the official legacy XLS (1990-08-02 through 2010-12-31) to the current daily CSV from 2011-01-04; the SNB policy rate and legacy Libor target-range midpoint; Bank of England Bank Rate `IUDBEDR`; and a frozen BoJ meeting-decision manifest. BoJ periods without a single short-rate target are stored as `value: null` so an obsolete rate is not carried forward. Effective market rates are not substituted for policy targets. Unchanged observations are reduced to change points, while raw snapshots retain original row count and first/last dates to distinguish missing data from unchanged values. Each collector also hands the store every date its files give a valid rate for. When a later download shows no change on a date it observed where a change point is stored, the store appends a `withdrawn` record naming the file, so the revised series and the latest value drop the change while the earlier version stays in the log. A date a download leaves out or blank is not judged, nor is any date outside it or after the retrieval day: what is stored there is kept, and the store rebuilds the series from the observed rates and those kept change points, so a change across a missing row or a row that only repeats the rate held before it is told correctly. The frozen BoJ manifest withdraws nothing. A store holding withdrawn records cannot be read by 0.1.26 or earlier, which refuse the unknown status, so do not collect into a store that an older installation still reads. Raw bodies retain `raw_sha256`, retrieval time, and Last-Modified vintage and are stored owner-only at `~/.tradingview-mcp/policy-rate-official-raw/<sha256>.raw`; reused hashes are revalidated. This is revised history and must not support prospective/OOS evidence, the primary test, or adoption decisions.

`npm run collect:fx-history -- --from 2022-01-01T00:00:00.000Z --to 2026-01-01T00:00:00.000Z` reads `OANDA_FX_HISTORY_ACCOUNT_ID` and `OANDA_FX_HISTORY_ACCESS_TOKEN` only from the environment and retrieves confirmed OANDA v20 midpoint M15 candles of one instrument: `--instrument` takes `EUR_USD` (the default), `USD_JPY`, `GBP_USD`, `AUD_USD`, `NZD_USD`, `USD_CAD`, `USD_CHF`, `AUD_NZD` or `XAU_USD`. EUR_USD keeps its manifest, `~/.tradingview-mcp/fx-history-m15-manifest.jsonl` (or `TRADINGVIEW_MCP_FX_HISTORY_MANIFEST_PATH`), and its checkpoints; every other instrument has its own beside them, named by inserting the instrument before a `.jsonl` suffix (`fx-history-m15-manifest.USD_JPY.jsonl`) or appending it to a path without one, each with its own `.checkpoints`. So the EUR_USD files, and earlier versions that read only them, are unchanged. A configured path must name a file, not a directory. All instruments share the content-addressed raw archive, and a response that names another instrument or granularity is refused. Choose `practice` (default) or `live`; credentials and account IDs are never written to stdout, manifests, or raw evidence. Requests are paged at no more than 4,000 bars and timeouts, 429s, and 5xx responses are retried up to three times per page. Successful pages are archived before checkpoints are appended to the instrument's checkpoints (`~/.tradingview-mcp/fx-history-m15-manifest.jsonl.checkpoints` for EUR_USD), so rerunning the same range revalidates archived raw data and fetches only the pages without a final checkpoint. A page is checkpointed only once it is final, meaning every candle it returned is complete and it was read at least one candle (15 minutes) after its end. A page with a candle still forming, or with time still to come, is archived but fetched again by the next run of the same range, and `unfinished_pages` counts such pages. A page that 0.1.27 or earlier checkpointed before it was final (judged by when the checkpoint was written) is fetched again, and the new checkpoint names the earlier one it replaces (`supersedes_sequence`); the earlier checkpoint and its raw response are kept. Raw responses are stored owner-only by content hash under `~/.tradingview-mcp/fx-history-raw/<sha256>.raw`. The manifest records range, retrieval time, raw and normalized hashes, counts, first/last bars, boundary duplicates, and weekday discontinuities (for `XAU_USD` these include its daily trading break). Equal duplicates are removed; conflicting duplicates stop the run. This revised official history is not a first-seen series and currently supports exploratory long-run CPI/NFP/FOMC research only, not existing OOS adoption gates. `tradingview-mcp-export-fx-history` (`npm run export:fx-history`) writes recorded collections, rebuilt from the archived raw responses and verified against their manifest records, to a new file of bars or a `tradingview-mcp-import-bar-series` input, and with `--all --split` writes a whole record over 1,000,000 bars in parts; see [FX history export](docs/FX_HISTORY_EXPORT.md). Every collection run is also recorded in the instrument's run log beside its manifest, identical content included. `tradingview-mcp-collect-fx-daily` (`npm run collect:fx-daily -- --instrument EUR_USD ...`) collects the instruments it names each night over the sessions of the last ten weekdays (`--lookback-weekdays`) up to the last candle closed a minute ago, and `tradingview-mcp-health --scope fx-history --instrument ...` checks that the last daily run before the latest weekday 08:00 New York deadline finished after 17:15 the evening before and covered the previous weekday's session; see [daily FX history collection](docs/FX_HISTORY_DAILY.md) and its launchd examples.

On Windows, `scripts\windows\register-collection-tasks.ps1` registers the research, first-seen and policy-rate jobs as Scheduled Tasks for the interactive user; see the [Windows support guide](docs/WINDOWS.md). Its time parameters are local Windows wall-clock times and default to this project's JST schedule; pass the documented local equivalents on machines in another time zone. The Windows first-seen task explicitly collects EURUSD, USDJPY, and XAUUSD. On macOS, register `com.tradingview-mcp.policy-rate-collection` for weekdays at 10:45 JST without `RunAtLoad`, so login and MCP restart do not immediately move the chart. External first-seen collection runs at 10:30 and 22:30 JST on weekdays to create two observation windows for preliminary-to-final CME OI revisions; this schedule does not guarantee the final publication. Both jobs share the chart-operation lock, so they wait or fail during MCP use rather than restoring another process's temporary symbol.

### Macro surprise forward collection

`npm run coverage:macro-surprise -- --events CPI_ARTIFACT --events NFP_ARTIFACT --events FOMC_ARTIFACT --confirm-local-import` reconciles official release artifacts with local first-seen evidence and separately reports pre-collection events, missed forward consensus/actual values, releases still inside the 15-minute actual-capture window, and evaluable surprises. The report is a view as of its run time: only evidence first seen by then counts, as in the store's eligibility check, so a value seen later neither fills an event nor starts collection. Revised official history does not prove that historical consensus was known, so `events_before_collection` is not a gap. A nonzero `missing_forward_consensus` or `missing_forward_actual` blocks the directional study.

macOS examples are provided for [daily consensus collection](docs/launchd/com.tradingview-mcp.macro-consensus-collection.plist.example), [five-minute actual collection](docs/launchd/com.tradingview-mcp.macro-actual-collection.plist.example), and [daily coverage checks](docs/launchd/com.tradingview-mcp.macro-surprise-coverage.plist.example). Actual collection fetches official documents only within 15 minutes of release. Set `TRADINGVIEW_MCP_TRADING_ECONOMICS_API_KEY` in the launchd environment before loading the consensus job. The examples reference real 2016-2026 artifacts; update all three paths to the same artifact set each year. Keep the mapping JSON private and outside Git. These three macro-surprise jobs have no Windows registration script yet - `register-collection-tasks.ps1` covers research, first-seen and policy rates only - so on Windows they must be scheduled by hand or run manually.

### Event-study falsification audit CLI

`npm run audit:event-studies -- --config fvg-audit.json` calibrates a frozen event-study definition against synthetic nulls. Defaults are 400 replications per model, 5,000 bars, nominal alpha 5%, and three folds; white noise, regime-switching volatility, and bid-ask bounce are reported **separately**. The audit never accesses TradingView, the network, or local journals. For a quick smoke test, override with `--model white_noise --replications 20 --bars 1200`.

The configuration contains only the study definition and candidate rule. For example:

```json
{
  "study": {
    "type": "fvg_retest",
    "definition": {
      "symbol": "SYNTH:FVG_RETEST",
      "timeframe": "15",
      "minimumGapBps": 10,
      "retestWithinBars": 24,
      "minImpulseBodyRatio": 0.5,
      "requireBoundaryHold": true,
      "horizons": [1, 4, 8],
      "targetReturnBps": 20,
      "minimumEvents": 30,
      "eventLimit": 0,
      "confidenceLevel": 0.95,
      "configurationTrials": 1,
      "regime": null,
      "branchFilter": "bearish"
    }
  },
  "candidate": {
    "branch": "fvg_retest_bearish",
    "horizon": 4,
    "minimumEvents": 30,
    "minimumFoldEvents": 5,
    "folds": 3
  }
}
```

Each model's Wilson interval is used to assess whether its candidate rate exceeds nominal alpha. This does not prove profitability or future edge; it audits how often the adoption rule fires on a series with no signal.

For an event-aftershock-retest audit, provide `eventSchedule` instead of real economic-event times. `firstBar`, `everyBars`, and `maximumEvents` define a relative exogenous schedule within each synthetic series; they do not predict, substitute for, or reproduce real events.

### Periodic research-hypothesis collection

`npm run collect:research-hypotheses` serially collects three prospective hypotheses: XAUUSD M15 bearish FVG x `trend_down`, daily EURUSD/U.S. 10-year nonconfirmation, and EURUSD M50 lower-wick x `trend_down`. It refuses to run during Bar Replay, temporarily switches the two existing panes, and restores their original symbols and timeframes after success or failure. It does not modify orders, alerts, Pine scripts, or studies.

Only aggregates are stored in `~/.tradingview-mcp/research-collection.jsonl`, and a record is appended only when the primary horizon has at least one closed event. Startup verifies that all three hypothesis IDs are preregistered in the research journal. The MCP server and CLI share one owner-only chart-operation lock. In stdout, `collection_status` describes execution and `research_status` describes evidence sufficiency; either being `partial` makes the top-level status partial. On Windows, run `scripts\windows\register-collection-tasks.ps1 -TaskKind research`. For scheduled macOS operation, copy and load the launchd examples for [research hypotheses](docs/launchd/com.tradingview-mcp.research-hypotheses.plist.example), [external first-seen collection](docs/launchd/com.tradingview-mcp.first-seen-collection.plist.example), and [policy rates](docs/launchd/com.tradingview-mcp.policy-rate-collection.plist.example). TradingView must be running with CDP enabled. The research example runs hourly to reduce visible chart interference.

Required history is frozen per job: 5,000 bars for FVG, 1,000 per series for the daily rate nonconfirmation, and 500 for the M50 feature study. Missing bars are loaded on the same temporary chart, and `coverage` records initial, added, and final counts, provider capacity, and sufficiency. If the requirement cannot be met, `insufficient_loaded_history` stops analysis and evidence recording; short history is never presented as complete evidence.

`get_execution_snapshot` first reads `bid`, `ask`, `lp_time`, session state, real-time load state, and price increment from open TradingView charts. `lp_time` is the last-price time in the same quote snapshot, not an exchange timestamp for each bid/ask. A chart quote is `ready` only when it is no more than five seconds old by default and is streaming, in an active session, and real-time loaded. If the symbol is not open, the tool falls back to the scanner. The scanner has no market-side bid/ask timestamp or session calendar, so receipt time is never substituted for market time; the fallback is ready only after observing a bid/ask change within the default 1.2-second window. No movement returns `wait`. This does not guarantee fillability or liquidity and does not change accounts, orders, or charts.

`compute_position_size` returns instrument units, not broker-specific lots. Supply `quantity_step`, `minimum_quantity`, and where needed `maximum_quantity` and `contract_multiplier` according to the execution venue. Loss includes Entry-to-Stop distance plus explicit round-trip cost such as `compute_round_trip_cost.total_price_per_unit`, converted to account currency. When quote and account currencies differ, size is returned only with a fresh account-currency/quote-currency rate, symbol, and observation time. The tool does not connect to an account, read balances, place orders, or persist positions.

Real-yield first-seen history is appended to `~/.tradingview-mcp/real-yield-first-seen.jsonl` by default; override it with `TRADINGVIEW_MCP_REAL_YIELD_HISTORY_PATH`. Historical rows fetched on first startup are not backdated to past publication times and become eligible for backtests only after the time they were actually stored.

Futures-OI first-seen history is appended to `~/.tradingview-mcp/futures-open-interest-first-seen-v3.jsonl` by default; override it with `TRADINGVIEW_MCP_FUTURES_OI_HISTORY_PATH`. Chart-derived OI is recorded when read by `get_futures_flow_context`, and official CME all-contract GC OI is recorded by `get_cme_gold_open_interest` and the collection CLI. Chart proxies and official CME values remain separate. Pre-collection vintages cannot be reconstructed: historical values downloaded today are revised values, not necessarily what was visible at the time.

If a process crashes while writing history and leaves a `.lock`, history access stops rather than deleting it automatically. Confirm that no other TradingView-MCP process is running before deleting only the adjacent `.lock` file.

History stores and their outputs are opened without following symbolic links (0.1.44): every history log, the research collection output (`--output-path` or `TRADINGVIEW_MCP_RESEARCH_COLLECTION_PATH`) and the evaluation log (`--log`) must name the file itself. A symbolic link there is refused with a message that names the file it leads to; give that path instead.

The evaluation CLI uses the snapshot's `request_completed_at` as evaluation time and binds `evaluation_context.real_yield_10y` only to a version first seen by that time. It never falls back to the current value or a later revision.

```bash
npm run evaluate -- --log evaluation.jsonl --snapshot snapshot.json
```

Use `--real-yield-history PATH` for an isolated store. If the snapshot has no completion time, supply canonical UTC with `--as-of 2026-07-01T12:00:00.000Z`. An `--as-of` later than `request_completed_at` is rejected as lookahead. Missing history is not imputed and records `point_in_time_status=blocked`; corrupt history or lock failure prevents the snapshot itself from being appended.

**Pine scripts (user-owned only)**

| Tool | Description |
|---|---|
| `list_pine_scripts` | Lists saved user-owned Pine scripts and the chart indicators that use them |
| `get_pine_source` | Retrieves an owned script's full source, saved version, update metadata when available, and LF-normalized source SHA-256. A numbered request checks the returned version. After a ledger identity read, can return only byte counts and hashes, once. [Local comparison](docs/PINE_HASHES.md#クラウド保存版とローカル本文の照合) |
| `save_pine_script` | **Dry-run without confirmation**; creates only a new script or version. Returns separate submitted-source and verified-readback hashes; unverified saved-source hashes are null. [Hash contract](docs/PINE_HASHES.md) |
| `add_pine_to_chart` | Adds a user-owned script to the chart; removal is separate |
| `remove_owned_study` | Verifies `USER;` Pine ID, chart, and internal study ID before removing one instance; **dry-run without confirmation** |
| `remove_study_by_id` | Resolves an owned Pine instance from its study ID and explicit pane. Requires an unchanged preview hash for removal. |
| `upgrade_study` | Adds the latest numbered version of the same owned Pine script, verifies settings, and then removes only the selected old instance. Requires an unchanged preview hash. |
| `evaluate_analysis_overlay_outcome` | Evaluates an audited analysis on later closed bars, optionally using a temporary evidence timeframe; appends to the journal only with `record:true` |
| `get_analysis_journal` | Reads definitions and latest evaluations without allowing a later stale `ongoing` record to reverse a completed result, with the evaluation recorded last beside them when it is not the latest (`recentOutcome`) |
| `get_analysis_calibration` | Reports Brier score and realized rates by confidence band, using Target-first as positive and Stop-first as negative with explicit exclusions |
| `get_analysis_overlay_status` | Validates expiry, current-price geometry, and drawing count; returns `unconfigured` or `blocked` without changing the chart |
| `get_analysis_overlay_template` | Returns the fixed Pine template for Entry, Invalidation, Stop, Targets, and analysis time |
| `ensure_analysis_overlay` | Idempotently reuses, installs, or after confirmation migrates a legacy 14-input overlay to the context-bound 18-input version; **dry-run without confirmation** |
| `apply_analysis_overlay` | Applies structured analysis with symbol/timeframe and optional snapshot/strategy version, verifies fail-closed readback, and journals after success; **dry-run without confirmation** |

For `remove_study_by_id` or `upgrade_study`, first pass `study_id`, `chart_index`, `expected_symbol`, and `expected_timeframe`. Inspect the preview's pane, saved Pine ID, numbered version and inputs. Repeat the same call with `confirm: true` and the returned `planSha256` as `plan_sha256`. A changed preview requires a fresh review. Confirmed operations require Replay off and run under the shared chart lock.

An upgrade preserves observable input values when the old ID, name and type all match. Newly introduced inputs retain the replacement's defaults. Settings outside the Pine input API, such as style and alerts, are outside the migration. Before dispatching old-study removal, the tool checks the replacement version, readiness and readback. If verification fails before removal, cleanup requires the same previously verified new study on the verified pane. If old-study removal was dispatched and its outcome cannot be verified within five seconds, the tool retains the replacement and reports `held` with the observed presence of both instances.

To overlay analysis on the chart, save the template once with `save_pine_script`, then use `ensure_analysis_overlay` to place, update, and obtain its `study_id`. An existing current version is reused without writing, so each analysis does not create another script or study. If a legacy migration preview returns `contextBindingRequired:true`, confirmation binds that analysis to the currently verified symbol/timeframe. Expired analyses remain visible as `EXPIRED`. Template defaults are not treated as analysis and return `unconfigured`. After application, status rechecks inputs, current-price geometry, and drawings; a chart that differs from the stored context returns `stale_context` and `trusted:false`.

Current-price geometry does not establish historical hit order. `evaluate_analysis_overlay_outcome` evaluates closed OHLC after the analysis, excluding both the analysis-time bar and the forming bar. After Entry, an optional Confirmation must occur on a later bar; Invalidation before confirmation cancels the setup. Once active, Target 1 versus Stop is evaluated first-hit. This does not prove fills or P&L: touching opposing levels in one bar or opening across a terminal returns `ambiguous`. Without a terminal, a result is final (`no_terminal_event`, `not_activated` or `expired_without_confirmation`) only once the closed bars reach the expiry, or a forming bar runs past it (`evidence.expiryCoveredBy` names which); before that it is `incomplete` (`history_ends_before_expiry`) and `evaluate_due_analyses` rechecks it, so a symbol that stops trading before the expiry stays incomplete. Bars alone cannot show that a missing bar was a market closure, so time without bars inside the window makes a result `incomplete` (`gap_in_evaluation_window`) when it has no terminal or would be decided after the gap; a result decided before the first gap stands, and a gap found while the history is still short is reported as a gap. Between two bars, or before a next bar that starts by the expiry, a gap is half a bar or more for bars of up to two hours, and a bar less an hour for longer bars, which daylight saving can move by an hour; with no bar by the expiry, it is room for a window bar before it (a whole one for bars of up to two hours). The gaps are in `evidence.gaps` (the first 10; `evidence.gapCount` counts all). A gap result, or an `ongoing` one flagged `gap_in_evaluation_window`, reports only an entry or confirmation before the first gap, and a result without a terminal over a gap has no excursion metrics. A window across a weekend, a daily or lunch break, or a thin symbol's bars without trades therefore does not complete automatically. `evaluate_due_analyses` takes evaluated results that stayed open (ambiguous or incomplete), and analyses whose last evaluation failed since their last recorded outcome, after the analyses that just became due and the ongoing ones, so they do not crowd them out; it groups each analysis by the outcome recorded last, so an ongoing result that stays the latest on its evidence does not hold a front place. Within each group the analysis looked at longest ago goes first, except that in the front group an analysis whose window has closed comes before an active one: an evaluation that finds the result already recorded, or fails, records no outcome but is noted in an attempt log beside the journal (`<journal>.attempts.jsonl`, with the previous segment in `<journal>.attempts.1.jsonl`, 4 MiB each), so results that do not resolve take turns. Each group with candidates gets at least one slot while the limit allows, so the front group filling every run does not keep the others waiting. The preview shows each candidate's `orderGroup`, `recentOutcome`, `lastSeenAt` and `lastAttempt`, and `attemptLog` says whether the log could be read (`partial` names a segment it could not read); what cannot be read is left out of the order. An ambiguous or gapped result whose history reached the expiry comes out the same on every recheck with the same bars, so it is listed as skipped (`open_result_fixed_for_timeframe`) unless the run evaluates on another timeframe than its record (`evaluation_timeframe`, or else the analysis timeframe) or sets `include_fixed` (for bars changed by the chart's session or adjustment settings, or a backfill). A result whose history does not reach back to the analysis (`history_incomplete`) only falls further behind with time, so it is listed as skipped (`history_short_fixed_for_request`) unless the run loads more history (`load_more_bars`) or inspects more bars (`count`) than the run that recorded it, evaluates on another timeframe than its record or sets `include_fixed`. A recheck with more history or on another timeframe is recorded even when it repeats an earlier result, so the next run with the same request skips it again. A result without a terminal that an earlier version (0.1.21 or before) recorded `complete` without evidence through its expiry gives way to what is recorded after it: `evaluate_due_analyses` rechecks it (`legacy_complete_recheck`), after the analyses that just became due and the other open results, and the best ranked of the evaluations recorded after it becomes the latest, a terminal found later included; evaluations recorded before it stay below it, and another earlier-version `complete` of a different label still conflicts with it. Until replaced, such records are counted (`legacyCompleteWithoutCoverage` in the `evaluate_due_analyses` preview, and `legacy.completeWithoutCoverage` in calibration and in each performance group), as are target or stop results from before the gap check (`legacy.includedWithoutGapCheck`), which are included as they are. If history does not reach back to the analysis, load more, or request a longer `evaluation_timeframe` (the same number of bars reaches further back) whose bars still fit inside the analysis window. The latter keeps the `expected_timeframe` overlay contract, temporarily switches only the selected chart, verifies symbol/resolution/bar evidence, and restores it. If `chartState.restored` is false, inspect `currentTimeframe` and restore manually. Daily and weekly aliases are supported; calendar-month `M` is `not_evaluable` because its duration varies.

The analysis journal defaults to `~/.tradingview-mcp/analysis-journal.jsonl`; override it with `TRADINGVIEW_MCP_ANALYSIS_JOURNAL_PATH`. `apply_analysis_overlay(confirm:true)` records the definition after verified readback, while outcome evaluation appends only with explicit `record:true`. The same ID and definition are idempotent; reusing an ID for a different definition or assigning conflicting completed labels is rejected, except that a completed label from this version recorded after such an earlier-version `complete` replaces it. A definition conflict requires a new `analysis_id`, not a retry. If only journal writing fails, the application/evaluation result remains available with `journal.recorded:false` and a warning. Calibration uses only `target_before_stop=1` and `stop_before_target=0`; all other outcomes are counted by exclusion reason.

The journal reclaims a `.lock` only when it is older than 60 seconds and its recorded owner PID no longer exists. A live, unverifiable, or recent lock is never stolen, and the timeout names its path. Before manually deleting that lock, confirm that no TradingView-MCP process is using it.

This enables a read -> modify -> save -> backtest improvement loop:

> Read the BushidoScalp source, implement a change that reduces false signals, save it, backtest it on USDJPY 4H, and compare it with the original.

**Backtesting**

| Tool | Description |
|---|---|
| `run_backtest` | Temporarily applies a user-owned strategy, retrieves results, and removes it, leaving the chart unchanged |
| `get_strategy_diagnostics` | Read the last confirmed [MCP1 Pine diagnostics](docs/STRATEGY_DIAGNOSTICS.md) on a specific pane, study and fixed version. Includes mode, state, decision, calendar and ledger checks. Never sends orders or updates the forward ledger. |
| `get_strategy_report` | Reads net profit, win rate, PF, drawdown, and recent trades for the active strategy or a specific study and pane. A live position is the last trade, marked open with no exit. |
| `reconcile_strategy_ledgers` | [Compare supplied internal, Strategy Tester and Python ledgers](docs/STRATEGY_RECONCILIATION.md) offline. Checks split fills, fees, realized balance and drawdown, and reports the first difference. |
| `check_replay_scenario` | [Pin a Replay scenario and compare saved before/after observations](docs/REPLAY_SCENARIOS.md). Returns differences or missing evidence without moving Replay or authorizing adoption. |
| `run_strategy_monte_carlo` | [Run 10,000 seeded simulations](docs/STRATEGY_MONTE_CARLO.md) for one sample with risk sizing and margin checks, or compare 2–6 local ledgers with common trading-day blocks and cost shocks. Reports paired differences, sole and tied leads, and drawdown improvements. |
| `analyze_strategy_contribution` | [Attribute net profit, MFE, MAE and profit capture](docs/STRATEGY_CONTRIBUTION.md) by engine, vote set and signal-time regime. Reports the impact of matched skipped trades. |
| `analyze_strategy_trade_dependence` | [Measure dependence on individual trades](docs/STRATEGY_TRADE_DEPENDENCE.md) by removing top improvements, winners, signal dates or events from paired ledgers. Reports replacement trades, drawdown and annual or half-year contributions. |
| `analyze_parameter_stability` | [Find stable parameter ranges](docs/PARAMETER_STABILITY.md) in a fixed one- or two-axis grid of local outcome ledgers. Reports profit and drawdown heatmaps, missing neighbors, sharp changes and robustness by period and exclusion group. |
| `explain_strategy_delta` | [Explain the net P&L difference by opportunity](docs/STRATEGY_DELTA.md) using booked ledgers or offline replay. Separate avoided losses, missed profits, size, gross results and costs. Compare top 1/3/5 exclusions with and without recalculating later trades. |
| `stress_test_execution_costs` | [Stress-test trading costs on saved executions](docs/STRATEGY_COST_STRESS.md). Models entry and exit spreads by UTC session, pre-release widening and post-release decay, delay, slippage and gaps. Reports supplied-fill coverage, modeled P&L, drawdown and break-even cost. |
| `get_strategy_trade_ledger` | Pages the full Strategy Tester ledger in batches of up to 500, binds it to a SHA-256 ID, rejects cross-page recomputation, exposes available costs/run-up/drawdown/inputs/Pine version, and separates the trailing mark-to-market open row. Small capture and identity modes bind a fixed Pine version to the report state without paging. [Fixed-version check](docs/PINE_HASHES.md#固定版の照合-pine_report_state_v1) |
| `simulate_exit_policies` | [Compare exits on fixed entries and quantities](docs/LEDGER_REPLAY.md) with stop and target orders, partial profits, next-minute protection, trailing stops, time exits and execution costs. |
| `replay_strategy_ledger` | [Recalculate later position sizes](docs/LEDGER_REPLAY.md) on a registered ledger, including equity, risk, lot steps and margin. Full mode requires evidence of all signals, initial state and cooldown. Offline only. |
| `analyze_trade_features` | [Calculate entry-time features](docs/TRADE_FEATURES.md) on local trade paths. Returns H1 volatility, range and candle ratios, confirmed swing structure, H1/H4 EMA20, session hour and the last known release, with timestamps and coverage. |
| `analyze_trade_paths` | [Measure MFE, MAE, pullbacks, recovery and target reach](docs/TRADE_PATHS.md) during a trade or after exit or first touch. Uses an immutable local trade and M1 OHLC artifact. |
| `analyze_barrier_order` | [Determine which barrier was touched first](docs/TRADE_PATHS.md) with activation delays, opening gaps, ambiguous candles and incomplete coverage reported separately. |
| `summarize_backtest_ledger` | Recomputes PF and net bps from a saved ledger, groups by entry comment or UTC week, and supports a fixed IS/OOS split with separate boundary-crossing counts. Optional `research_id` records exploration and full-ledger period usage. No chart access. See [ledger import and summary](docs/BACKTEST_LEDGERS.md) |
| `compare_forecast_losses` | Compares two variance/covariance forecasts under QLIKE or MSE with the Diebold-Mariano test (Newey-West HAC) and a fixed robustness battery: fixed sub-periods, a 1% trim with worst-case own nulls, breakdown count, a distinct secondary proxy and a bootstrap. `no_listed_conflict` is never superiority. Input is an imported set or an inline scalar set. Sets joined to a realized-covariance proxy set are verified against it first and report its rule variants. Optional `research_id` records period usage and search counts. See [forecast loss contract](docs/FORECAST_LOSS_COMPARISON.md) |
| `compute_realized_covariance` | Builds daily realized covariance and daily-return outer products from 1-8 imported bar series (`tradingview-mcp-import-bar-series`) under explicit rules: interval, IANA time zone, local day end, weekdays, a missing-slot limit, first interval and return unit. Missing bars widen intervals, never filled. Stores a content-addressed proxy set (export with `tradingview-mcp-export-proxy-set`, join with `tradingview-mcp-import-forecast-set --proxy-set`) and returns counts and diagnostics only. Every call is journaled so rule variants stay countable; optional `research_id` records period usage. A noisy proxy, not the true covariance. See [realized covariance contract](docs/REALIZED_COVARIANCE.md) |
| `backtest_risk_forecast` | Backtests the 1% and 5% VaR of forecasts A and B in a set joined to a realized-covariance proxy set, for one portfolio weight vector: Kupiec, Christoffersen independence and conditional coverage with Monte Carlo results (a permutation null for independence), and ex-post volatility targeting (realized volatility against `target_annual_vol` from daily returns and from the intraday proxy, compounded drawdown with ruin, uncapped leverage, groups by a realized-variance ratio known before each day, leverage carried into the worst days). The signed returns are re-derived from the proxy set's own bars and checked against it. Own forecast nulls are evaluated both as hits and as non-hits; a split is indeterminate. Every call is journaled (`TRADINGVIEW_MCP_RISK_BACKTEST_JOURNAL_PATH`, default `~/.tradingview-mcp/risk-backtest-journal.jsonl`); optional `research_id` records period usage over the bars read. No costs or execution; a non-rejection is not evidence of a correct risk model. See [risk backtest contract](docs/RISK_FORECAST_BACKTEST.md) |
| `compute_deflated_sharpe` | Deflates a selected configuration's Sharpe ratio for the number of configurations tried: the probabilistic Sharpe ratio, the expected maximum Sharpe ratio of N unskilled trials, the deflated Sharpe ratio and the minimum backtest length, from the selected per-period returns and every trial's Sharpe ratio (or N and their variance). A pure computation that reads and writes nothing. See [contract](docs/DEFLATED_SHARPE.md) |
| `compute_backtest_overfitting` | Estimates the probability of backtest overfitting (PBO) of choosing the best of several configurations by combinatorially symmetric cross-validation: every configuration tried, as aligned per-period returns, is split into contiguous blocks (default 16, 12,870 splits), and the best training Sharpe ratio is ranked out of sample (an all-zero set counts as a Sharpe ratio of 0). Returns PBO (a split at the median counts half, so about 0.5 with no skill) beside the paper's inclusive PBO, the logit distribution, the selections' training and testing Sharpe ratios, the probability of an out-of-sample loss and the degradation line; not evaluable, naming the configurations and the split, when one is constant at a nonzero value on a set. A pure computation that reads and writes nothing. See [contract](docs/BACKTEST_OVERFITTING.md) |
| `compute_reality_check` | Tests whether the best of several configurations beats a benchmark (default zero) once the search is accounted for: White's Reality Check and Hansen's SPA (lower, consistent, upper p-values) by a seeded stationary bootstrap of the mean excess returns, with the best configuration's t and nominal p-value beside them. Not evaluable when a configuration differs from the benchmark by a constant. A pure computation that reads and writes nothing. See [contract](docs/REALITY_CHECK.md) |
| `record_research_period_usage` | Records reported data access intervals with explicit confirmation; retries are idempotent, conflicting access IDs fail. See [period usage contract](docs/RESEARCH_PERIOD_USAGE.md) |
| `record_research_period_usage_batch` | Records 1-20 access reports in one call; the whole batch is validated and capacity-checked before any write; a retry resumes after complete lines, while a torn line fails closed. `summary_only` returns counts instead of every overlap. See [batch](docs/RESEARCH_PERIOD_USAGE.md#batch) |
| `check_research_period_usage` | Finds prior interval use across research IDs and revisions of the same series, and the forward period declarations on it; absence of records never proves unused OOS. See [period usage contract](docs/RESEARCH_PERIOD_USAGE.md) |
| `save_research_experiment` | [Preview, save, rerun, compare and report](docs/RESEARCH_EXPERIMENTS.md) immutable local walk-forward or paired Monte Carlo experiments. Saving requires the preview ID and explicit confirmation. |
| `record_research_trials` | Records 1-20 trial sets with explicit confirmation: how many configurations one study evaluated, discarded ones included, on which series, data version and UTC interval, with how the count was made (enumerated, inferred or a lower bound), whether outcomes were seen, and which earlier trial sets first evaluated the configurations it evaluated again. Counts only, never results (the free-text note cannot be checked, so keep results and paths out of it); a rejected call writes nothing and retries are idempotent. Journal: `TRADINGVIEW_MCP_RESEARCH_TRIALS_PATH`, default `~/.tradingview-mcp/research-trials.jsonl`. See [research trials contract](docs/RESEARCH_TRIALS.md) |
| `check_research_trials` | Counts the recorded trial sets sharing a series and overlapping an interval, across research IDs and data versions: configurations reported and net (each configuration once where reuses are declared), by count basis, outcome seen and research ID. Every total is a lower bound and not a number of independent trials. See [research trials contract](docs/RESEARCH_TRIALS.md) |
| `record_research_series_relations` | With confirmation, appends version-specific series definitions, aliases, declared dependency windows, related pairs or revocations to a separate registry; preserves old journals and retry contracts. See [series relations](docs/RESEARCH_SERIES_RELATIONS.md) |
| `check_research_series_history` | Explicit exact/alias/shared-source diagnostic over usage or trials, with fixed target/registry prefix snapshots and recomputed trial counts; unresolved mappings never mean unused data and never permit execution |
| `start_forward_test` | Preview a [local forward ledger](docs/FORWARD_TEST_LEDGER.md) for a Realtime Pine study on fixed minute bars. Confirm the binding hash to open it. Requires Node with built-in SQLite. No scheduling or orders. |
| `record_forward_test` | With confirmation, read up to 500 bars twice and append matching closed observations of balance, signed position and wait time. Reject gaps and conflicting duplicates. |
| `audit_forward_continuity` | Inspect the stored time grid and count elapsed, unobserved intervals locally. No chart access or market-closure assumptions. |
| `recover_forward_test` | Verify a saved checkpoint against overlapping chart history, append continuous observations and return the local position, risk, wait and pending order state. Requires [recovery plots](docs/FORWARD_TEST_LEDGER.md#復元用のプロット) at registration. Never writes to Pine or replays orders. |
| `get_forward_test_status` | Read ledger identity, state, total count and up to 100 recent observations locally. Open does not imply active collection. |
| `stop_forward_test` | With confirmation, close the selected test ID permanently while retaining its history. Leaves the chart and external collectors alone. |
| `declare_forward_period` | Records, with confirmation and at least 24 h ahead by the local clock, that one research ID intends to use a future period (24 h to 366 days) on 1-20 series only for the evaluation its protocol hash names. It refuses only overlapping declarations and periods with recorded usage; the check, the preflight and every usage record report it. Intent, not proof of unused data, a reservation or an approval. Stored in `TRADINGVIEW_MCP_FORWARD_PERIOD_JOURNAL_PATH` (default `~/.tradingview-mcp/forward-period-declarations.jsonl`), which every MCP process must share. See [forward period contract](docs/FORWARD_PERIOD.md) |
| `shorten_forward_period` | Stops declaring a tail that starts at least 24 h away and at least 24 h after the declared start, or withdraws a declaration until 24 h before it starts. A shortening recorded within 24 h of the start or later marks the declaration, and the preflight never reaches its review answer for it. See [shortening](docs/FORWARD_PERIOD.md#shortening) |
| `compare_research_evidence` | Compares declared data/code/runner/rule/parameter/environment hashes; identifies missing evidence and revalidation checks without certifying compatibility. See [comparison contract](docs/RESEARCH_EVIDENCE_COMPARISON.md) |
| `run_strategy_experiment` | Serially compares baseline and candidate on one chart; dry-run by default, then after confirmation reports exact Pine versions, ledger IDs, inputs, minimum trades, condition match, and metric deltas before removing both |
| `diagnose_strategy_trade_overlap` | Compares two complete caller-supplied ledgers for the same minute-based timeframe, Pine version and inputs. Reports trade differences and boundary evidence without reading or changing a chart |
| `run_backtest_matrix` | Runs up to 24 explicit symbol/timeframe/input combinations with a 30-minute soft deadline, per-row full-ledger IDs, insufficiency/failure reasons, and verified restoration; it does not rank results |
| `sweep_strategy_inputs` | Compares up to 24 labeled input sets on one fixed pane and Pine version, using one temporary strategy and verifying each recalculation before returning its metrics |
| `run_strategy_walk_forward` | [Offline local ledgers](docs/LOCAL_WALK_FORWARD.md) support 2–24 monthly folds, fixed vs switching portfolios and cost scenarios. Chart mode splits full ledgers for 2-8 candidates into 2-12 explicit train/embargo/test windows, selects on train only, and returns OOS only for the selected candidate with anchored/rolling, tie, minimum-trade, quality, and coverage checks |
| `validate_research_protocol` | Validates an exact Pine version and frozen protocol, classifying IS/OOS overlap, future windows, forming bars, trial count, minimum trades, missing costs, static Pine risks, and post-OOS changes as blocked or warning |
| `stress_test_strategy` | Binds to a frozen protocol and stress-tests full ledgers under cost/time/bootstrap models plus up to eight explicit Pine input reruns, evaluating delays, Stop/Target, and nearby parameters through the strategy itself with cleanup, restoration, failures, and degradation rates |
| `register_strategy_hypothesis` | Registers a hypothesis and prospective evaluation contract in a local append-only research journal separate from live analysis |
| `register_measurement_hypothesis` | Registers an immutable measurement-only `t_statistic` hypothesis with observation unit, test family and decision rule; uses a separate local journal and requires no trading metrics. See [measurement registration](docs/MEASUREMENT_RESEARCH.md) |
| `get_measurement_hypothesis` | Reads one measurement definition and its hash by ID, or null if absent; no chart access or computation |
| `record_strategy_experiment` | Binds experiment ID, Pine version, ledger ID, known metrics, guardrails, and decision to the hypothesis |
| `compare_strategy_experiments` | Compares exact experiment IDs and evidence hashes and rejects population, symbol, timeframe, or methodology mismatches |

### Fixed-period strategy experiments

For `run_strategy_experiment`, set `fixed_period` with the exact UTC timestamps of the first and last report bars, and pass a numbered `pine_version` and the `source_sha256` from the fixed-source hash read for each variant. Declare any intended input overrides in `allowed_input_differences`. Preview first, then pass the returned `experimentId` as `expected_experiment_id` with `confirm: true`. The fixed chart mode requires a report with the requested range already loaded, and checks the range again for each temporary study. Deep Backtesting returns a blocked result.

Use `chart_index` and `expected_study_id` on report and ledger reads to require the intended active pane and study. Replay start checks that the selected time and replay cursor agree before returning. Compare that settled time with the requested timestamp if the experiment needs a particular bar.

Outside Replay, pass `chart_index` and `study_id` together to `get_strategy_report` to read a specific strategy without activating its pane or selecting it in the Strategy Tester. The response includes `target` with the pane, study, symbol, and resolution. The read requires an unambiguous source and holds the report for one second, failing if the report, its pane or its study changes or the study starts loading. Wait for independent recalculation evidence before using the report to score a recent input or chart change. Without `study_id`, `chart_index` and `expected_study_id` still check the active Strategy Tester report.

For a parameter sweep, supply `chart_index`, `expected_symbol`, `expected_timeframe`, an owned `pine_id` with a numbered `pine_version`, and `cases` such as `[{"label":"fast","inputs":{"Length":7}},{"label":"default","inputs":{}}]`. Input keys use exact display labels. Each case starts from the temporary instance's original settings and applies its overrides. The preview performs no chart access. A confirmed run resolves labels and rejects ambiguous, hidden or duplicate effective inputs before the first input write.

The sweep requires Replay off and keeps the selected symbol and timeframe. It checks the visible history window, report dates, currency and initial capital. For changed settings it requires a loading signal and a new report first observed with all requested inputs present, followed by stable output for one second, plus 0.75 seconds for each additional changed input, up to 3.5 seconds. The report must still be unchanged before the next case and once more after the last; a replaced report withdraws every case scored from it. A report observed during partial input application stays ineligible when the remaining values arrive. A held case skips later cases. The default threshold is 30 closed trades and the default scoring budget is 120 seconds. Each changed case has at most 20 seconds from the start of its input write to the final report check. The scoring clock starts inside the chart page, and cleanup may continue past the scoring deadline. Unconfirmed cleanup withholds the metrics. Use a separate fixed-history workflow when immutable OHLC or independently verified calculation IDs are required.

### Backtest sandbox and recovery

Use a dedicated pane with the target symbol and timeframe already loaded. For `sweep_strategy_inputs`, pass `sandbox: {"protected_study_ids":["monitoringStudyId"]}` and `confirm: true` to run. For `run_backtest`, also include `expected_symbol` and `expected_timeframe` inside `sandbox`, pass the top-level `chart_index` and numbered `pine_version`, and leave `keep_on_chart` off. Use an empty list when there are no additional studies to protect. A protected ID can be on another pane and must resolve uniquely across the layout. Both tools verify the layout and pane identities, symbol and timeframe on every pane, study lists, input values for the target pane and protected studies, focus, and inactive Replay flags. They remove only the strategy added by that run. Matching state is checked again under the same lock before returning metrics.

Before adding the temporary strategy, the server writes a recovery record beside the shared chart lock (`~/.tradingview-mcp/chart-operation.lock.backtest-pending.json` by default). It contains the run ID, Pine version, original pane and study IDs, and a baseline hash. Only the hash covers the raw study settings. An interrupted run, an uncertain result from creating the temporary strategy, or unverified restoration leaves the record in place and blocks later backtests, including matrix jobs. The operation may still take effect after a rejected creation call or lost connection. A run that stops before requesting its temporary strategy changed nothing and clears its record. Recovery of an abandoned chart lock does not clear this record. The chart lock of an exited process is reclaimed only once its last refresh is 11 minutes old, because a page evaluation that process started can keep running in TradingView. To resume after an interruption, verify that the old operation has stopped in TradingView itself, inspect the recorded layout and panes, and restore their original state. Remove a remaining study only if its ownership is confirmed. After verifying the state, archive the record away from its active path before starting another backtest. Retain the record when the state or a remaining study's ownership is unresolved. Use a fixed pane with Replay off throughout the run.

### Replay alignment and adoption

For Replay results, set `require_replay_alignment: true` on `get_strategy_report` and on every `get_strategy_trade_ledger` read. Both calls require an explicit `chart_index` and `expected_study_id`. Omit `study_id` in this mode. The result includes `replayAlignment` only when paused Replay's selected time, actual cursor and the Strategy Tester report's native end timestamp agree in UTC at both the initial and final checks. A missing timestamp or even a one-second difference blocks the read. Use the same alignment evidence on all readings, with `expected_ledger_id` on subsequent ledger pages.

`diagnose_replay_strategy_bar` takes `chart_index` and `expected_study_id`. It compares the paused Replay selection and cursor against the report's last native 5-minute candlestick and that bar's session-aware start and exclusive end. It requires a settled strategy report and two contiguous candles with OHLC on a series whose gap filling is disabled. Short bars, missing boundary evidence, and changes between the two snapshots prevent a positive diagnosis. A diagnostic match returns timestamps and evidence hashes with `adoptionAuthorized: false`. Keep using the strict report and ledger reads for adoption.

`check_replay_adoption_candidate` takes `chart_index`, `expected_study_id`, `expected_pine_id`, `expected_pine_version` and `expected_symbol`. It binds that target to a 5-minute chart whose series is `candles:regular:<symbol>:5`, and accepts evidence only from a verified Replay publisher: checkpoints, complete event-stream manifests and a calculation bound to every ledger page. The CDP connection provides no such publisher, and page observations do not count. So it returns `held` with `publisher_unavailable` without reading the chart. Every result has `adoptionAuthorized: false`, and none includes performance or trades.

Overlap diagnosis reports realized equity based on the closed trades and the positions evidenced by the supplied rows. Indicator state and outstanding orders stay unconfirmed, so the diagnostic never authorizes stitching the intervals into one result.

## Troubleshooting

### Concurrent history writers

Shared first-seen/heartbeat/research journals wait up to 30 seconds for a
cross-process lock by default. Set `TV_MCP_HISTORY_LOCK_WAIT_MS` to an integer
from 100 to 120000 in each MCP/collector process environment to override it;
restart processes after changing it. Invalid values fail at store construction.
This setting applies to `AppendOnlyFirstSeenLog`, not every lock in the project.
Timeouts include the lock path and `HISTORY_LOCK_TIMEOUT` error code internally.
They do not discard evidence, skip fsync or steal another writer's lock.
Reduce overlapping jobs or investigate storage latency if timeouts continue.
Stale-lock recovery remains manual after confirming no writer is active.
The budget bounds contention retries, not an unresponsive filesystem syscall,
whole collection run or time queued inside the same process. A longer wait does
not guarantee fairness or cure sustained overload.

One exception: the forward period declarations journal waits at most 2 seconds,
in-process queue included, whatever this setting says. The period usage check,
preflight and record paths take it while holding the ledger's lock, and a stale
declarations lock must not hold the ledger for 30 seconds. A timeout there fails the check and
the preflight, but a record is still appended. See
[failures and recovery](docs/FORWARD_PERIOD.md#failures-and-recovery).

| Symptom | Cause and resolution |
|---|---|
| `TradingView desktop app is not reachable` | TradingView is not in debug mode. Quit it and relaunch it with the Step 2 command |
| Tools do not appear in the AI | Reconnect or restart the agent and confirm that `npm run build` has been run |
| Behavior does not change after rebuilding | The MCP process keeps the startup build; reconnect the agent session |
| `no tradingview.com/chart page found` | Open a chart tab in TradingView |

## Security

To report a vulnerability, see [SECURITY.md](SECURITY.md) (GitHub private vulnerability reporting). See [docs/security-review.md](docs/security-review.md) for the full review. At minimum:

- While the debug port is open, any program on the same machine can control the signed-in TradingView session. Launch in debug mode **only while using the AI**, use normal mode otherwise, and do not use this setup on a shared machine.
- The server is **read-oriented**. Writes are limited to non-destructive user-owned Pine versioning, adding/changing/removing verified owned studies, creating expiring analysis alerts, creating log-only strategy pairs from user-selected templates, stopping verified partial creations, stopping and deleting explicitly registered pairs, and starting/stepping/stopping Bar Replay. Confirmation gates protect the relevant tools. Orders, Replay Trading, Replay autoplay, general editing or resuming of existing alerts, webhooks, watchlist changes, and Pine-library deletion are intentionally absent.
- `get_chart_screenshot` sends everything visible on screen, including watchlists, to the AI provider.

## Development

Generate comparison-ready local evidence with `npm run generate:research-evidence -- --input /absolute/config.json --confirm-local-read`.
This hashes explicit files and records the current Node environment without executing research code.
See [evidence generation](docs/RESEARCH_EVIDENCE_GENERATION.md) for scope, limits and optional private output.

Rerun a fixed saved-ledger summary with `npm run reproduce:research -- --input /absolute/config.json --output /absolute/new-report.json --confirm-local-read`.
The installed npm command is `tradingview-mcp-reproduce` with the same arguments.
See [local reproduction](docs/RESEARCH_REPRODUCTION.md); this does not rerun a strategy or authorize OOS use.

### From Source

The published package provides the MCP server only. Every `npm run` command in
this document - the collectors, the coverage reports, the studies and the audits
- is a script in this repository and needs a clone:

```bash
git clone https://github.com/tedorigawa001/TradingView-MCP.git
cd TradingView-MCP
npm install
npm run build
```

Opening Claude Code in the clone registers the server from the bundled
`.mcp.json`, which runs `build/index.js` from the repository rather than the
published package. That is what you want while developing: it picks up your
build, not the last release.

### Testing

```bash
npm test                   # Node unit tests + Bookmap Java tests
npm run test:integration   # Integration tests (requires the app in debug mode)
npm run test:e2e           # Real-app E2E over MCP stdio (configuration below)
```

`npm test` does not require TradingView. With the complete Bookmap SDK installed locally, it also runs the Collector, signal-engine, and Bookmap-adapter Java tests. With no or partial SDK, it builds and tests only the SDK-free `FlowSignalEngine` for Java 17 and explicitly skips adapter tests.

On pull requests and pushes, GitHub Actions runs `npm test` on Node.js 22 and 24, including the SDK-free signal engine. A separate `npm audit` job rejects high or critical vulnerabilities.

### Publishing

`prepublishOnly` runs `npm test`, which includes the Bookmap Java tests, so
**publishing requires a JDK that supports `--release 17`** even though the
published package contains no Java. That is deliberate: a release should not go
out on a suite that was skipped. The Bookmap SDK itself is not needed - without
it the Java step builds and tests the SDK-free engine and marker and skips the
adapters.

`prepack` runs `build:package` (`tsc --sourceMap false`) rather than `build`, and
`files` is limited to `build/**/*.js`. Source maps would otherwise be about half
the package while pointing at `src/` files it does not ship.

Integration tests temporarily change symbols and timeframes and restore them afterward.

For walk-forward E2E, set `TRADINGVIEW_WALK_FORWARD_E2E_CONFIG` to JSON matching the current chart and saved strategy. Do not include `confirm`; the test owns confirmation.

```bash
TRADINGVIEW_WALK_FORWARD_E2E_CONFIG='{"expected_symbol":"OANDA:USDJPY","expected_timeframe":"240","candidates":[{"pine_id":"USER;YOUR_PINE_ID","inputs":[{"id":"in_20","value":false}]},{"pine_id":"USER;YOUR_PINE_ID","inputs":[{"id":"in_20","value":true}]}],"folds":[{"fold_id":"f1","train_from":"2025-03-01T00:00:00.000Z","train_to":"2025-09-01T00:00:00.000Z","test_from":"2025-09-02T00:00:00.000Z","test_to":"2025-12-01T00:00:00.000Z"},{"fold_id":"f2","train_from":"2025-03-01T00:00:00.000Z","train_to":"2025-12-01T00:00:00.000Z","test_from":"2025-12-02T00:00:00.000Z","test_to":"2026-03-01T00:00:00.000Z"}],"mode":"anchored","embargo_bars":1,"minimum_train_trades":5,"minimum_test_trades":3,"selection_metric":"expectancy","max_runtime_seconds":180}' npm run test:e2e
```

For analysis-alert E2E, set `TRADINGVIEW_ANALYSIS_ALERTS_E2E_CONFIG` to match the installed analysis overlay.

```bash
TRADINGVIEW_ANALYSIS_ALERTS_E2E_CONFIG='{"pine_id":"USER;YOUR_PINE_ID","expected_symbol":"OANDA:USDJPY","expected_timeframe":"4H","analysis_id":"USDJPY-20260724-001","confirm":false}' npm run test:e2e
```

For Fair Value Gap Retest event-study E2E, set `TRADINGVIEW_FVG_RETEST_E2E_CONFIG` to match the chart.

```bash
TRADINGVIEW_FVG_RETEST_E2E_CONFIG='{"expected_symbol":"OANDA:EURUSD","expected_timeframe":"60","count":5000,"condition":{"type":"fair_value_gap_retest","minimum_gap_bps":10,"retest_within_bars":24,"min_impulse_body_ratio":0.5,"require_boundary_hold":true},"horizons":[1,2,4,8],"target_return_bps":20,"minimum_events":1,"event_limit":50,"confidence_level":0.95,"configuration_trials":1}' npm run test:e2e
```

Futures-flow E2E requires `open_interest_study_id`, `open_interest_plot_title`, and an `open_interest_scope` that freezes the value's meaning in `TRADINGVIEW_FUTURES_FLOW_E2E_CONFIG`. Scope must be paired with explicit OI data or study selection and cannot accompany pure autodetection, which reads only TradingView's official front-month Open Interest study. Otherwise a front-month value could be mislabeled as an aggregate. Missing OI fails explicitly so a broken first-seen collector cannot pass silently. The test redirects collection to a temporary file and does not contaminate production logs.

```bash
TRADINGVIEW_FUTURES_FLOW_E2E_CONFIG='{"target_symbol":"OANDA:XAUUSD","futures_chart_index":1,"expected_futures_symbol":"COMEX_DL:GC1!","count":250,"observation_limit":0,"minimum_observations":100,"cot_weeks":1,"open_interest_study_id":"YOUR_STUDY_ID","open_interest_plot_title":"Total OI","open_interest_scope":"all_months_aggregated"}' npm run test:e2e
```

E2E verifies rejection of incorrect chart binding, deterministic dry-runs, train-only selection, suppression of unselected candidates' OOS results, protocol validation, ledger stress, seeded bootstrap, real alert creation and ownership naming, bounded responses, and complete chart restoration. Missing configuration causes a skip.

### Repository Layout

- `src/` - TypeScript source
  - `cdp.ts` - CDP connection, evaluation, and screenshots
  - `tradingview.ts` - in-page TradingView API layer
  - `scanner.ts` - public scanner API client
  - `server.ts` - dependency-injected MCP tool definitions
  - `index.ts` - stdio entry point
- `test/unit/` - unit tests with mock CDP and scanner
- `test/e2e/` - configuration-driven E2E from MCP stdio to the real app
- `test/smoke.mjs` - integration smoke test against the real app
- `build/` - ignored TypeScript output
- `bookmap-addon/` - Java Bookmap add-on. `FlowSignalEngine` and `FlowSignalMarker` import nothing from the Bookmap SDK and are built and tested everywhere, including CI; `FlowCollector` and `FlowSignalResearch` need the locally installed SDK and are skipped without it. `dist/` is ignored
- `docs/` - design and research documentation

### Documentation

- [docs/STRATEGY.md](docs/STRATEGY.md) - overall strategy and progress
- [docs/phase0-findings.md](docs/phase0-findings.md) / [phase3](docs/phase3-findings.md) / [phase4](docs/phase4-findings.md) / [phase5](docs/phase5-findings.md) - internal API research
- [SECURITY.md](SECURITY.md) - security policy and how to report a vulnerability
- [docs/security-review.md](docs/security-review.md) - security review
- [docs/BACKLOG.md](docs/BACKLOG.md) - future improvements
