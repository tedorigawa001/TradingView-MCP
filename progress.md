# TradingView MCP — Structure / Trade-Plan Progress

## Goal (from user request)
Make the MCP tell the user **entry, stop loss, and take profit** (analysis only, no execution), and **draw the analysis on the chart** (structure / levels) without disturbing the user's own drawings or indicators. Reuse the existing free `bushido-tradingview-mcp` (TradingView Desktop over CDP) + `yahoo-finance`; do not rebuild from scratch.

## What was implemented

### 1) Market-structure analysis (closed-bar, no look-ahead)
- `src/marketStructure/pivots.ts` — shared confirmed-pivot core (extracted from the existing key-levels logic). A pivot is emitted only once the bar after its last right flank exists (`confirmed_index` = successor). Strict extrema only (equal highs/lows are not pivots). Chronological clustering that never moves a seed price.
- `src/marketStructure/indicators.ts` — Wilder ATR / SMA helpers (null until a full window exists).
- `src/marketStructure/swings.ts` — alternating swing sequence labelled `HH/HL/LH/LL`; same-kind pivots keep the more extreme one; opposite pivots below `min_swing_change_atr * ATR` are filtered as noise; structure state `bullish|bearish|range` with basis string.
- `src/marketStructure/levels.ts` — horizontal S/R from pivot clusters. Fixed zone (seed price ± half-width bps). Touch episodes (consecutive touching bars = one), confirmed rejections (depart on the same side as approach), crossings counted. Side is decided by current close, so a flipped level is reported as `role_flip` instead of silently changing meaning. Evidence score is descriptive (rank), not a probability.
- `src/marketStructure/breaks.ts` — BOS/CHoCH on **closed-bar close** strictly beyond the nearest unbroken confirmed swing; one event per swing; a break against the prevailing sequence is `choch`, with-trend is `bos`, range break is `range_breakout`. Reports the pending (unbroken) swing above/below.
- `src/marketStructure/index.ts` — deterministic `analyzeMarketStructure()` over closed bars only (refuses forming bars). Returns swings/levels/breaks + `signature` (sha1 of symbol/timeframe/last bar/state/swings/levels/breaks) and quality issues.
- `src/marketStructure/plan.ts` — `buildTradePlan()` (the product the user asked for): derives **entry, stop, targets** from structure.
  - Direction from swing sequence; a very fresh break can supply direction out of a range. Refuses on fresh opposing break, counter higher-timeframe bias (unless `allowCounterBias`), no structural reference, invalidated structure, stop inside noise (< 1 ATR or < 3 spreads), or first target below min R:R after costs.
  - Entries: **market-on-confirmation** (after break) and **limit-at-retest / breakout-limit** (when applicable), returned separately with their own stop/target math basis.
  - Stop: beyond the invalidating swing ± buffer (max of 0.25*ATR, spread) — never a fixed pip number.
  - Targets: nearest opposing confirmed levels (score-filtered), else measured-move fallback; tp1/tp2 with gross R and **cost-adjusted R** (reuses `computeCostAdjustedRiskReward`), profitability-after-costs, breakeven win rate (tp1, cost-adjusted). 50/50 allocation labels.
  - Sizing: optional; reuses `computePositionSize` when `account_equity` (+ qty step/min, currency, quote currency) is supplied (default risk 0.5%). Omitted otherwise.
  - Refusal is a first-class result (`status:"no_plan"` + reason) — not an invented entry.
  - Every price carries a `basis`; plan includes `data_use` (analysis_assist_only / not_supported / not_permitted), confidence (evidence completeness, not win probability), warnings, evidence ids.
- `src/marketStructure/service.ts` — chart-bound orchestration for the MCP: resolves chart/symbol, verifies inactive Replay and chart binding, reads closed bars via `selectClosedNativeBars`, refuses temporary timeframe switches unless `confirm:true`, performs verified temporary switches (restores + checks) and never leaves the chart changed, computes 1h/4h bias from structure (not indicators), reads live quote for cost model, returns `buildChartStructure()` / `buildTradePlanForChart()`.

### 2) Chart drawing (safe, owned, verifiable)
- `src/chartAnnotations.ts` — pure spec/reconciliation layer. Builds horizontal-line specs for entry/stop/tp1/tp2 (labelled with price + basis/R). `reconcileAnnotations()` decides `create|replace|unchanged|clear|nothing_to_do` using **only registry-owned ids that are still present on the chart**. A refusal produces no specs.
- `src/chartAnnotationRegistry.ts` — atomic JSON registry at `~/.tradingview-mcp/chart-annotations.json` (override `TRADINGVIEW_MCP_CHART_ANNOTATIONS_PATH`). One overlay per chart key (`chartIndex|SYMBOL|timeframe`). Corrupt JSON is refused (never overwritten). Records shape ids observed on-chart after write.
- `src/chartAnnotationService.ts` — `applyPlanAnnotations` / `readPlanAnnotations` / `clearPlanAnnotations`. Preview by default (`confirm:false` reports what would be removed/drawn). On apply: remove only owned-live ids, create shapes, verify count, record observed ids; on partial create failure removes partial shapes and throws (registry not advanced). Clear removes only recorded ids.
- `src/tradingview.ts` — new CDP helpers:
  - `listChartShapes(chartIndex?)` → `[{id,name}]` (the only ownership input).
  - `createChartShapes(specs, chartIndex?)` — diffs before/after inside one page evaluation to return *actually added* ids; retries a shape without overrides if overrides fail.
  - `removeChartShapes(ids, chartIndex?)` — removes only given ids, re-reads to confirm, reports missing/failed.
  - All run through existing chart/session model; no `removeAllShapes`.

### 3) MCP tools registered (`src/server.ts`)
- `get_market_structure` — read-only structure (swings/levels/breaks/signature). `confirm:true` required only if a temporary timeframe switch is needed.
- `get_trade_plan` — entry/stop/targets + basis + cost-adjusted R + sizing + refusal reason. Defaults: 15m, higher TFs `[60,240]`, risk 0.5%.
- `draw_trade_plan_on_chart` — builds plan then draws/preview-replaces owned overlay. `confirm:true` required for drawing or temp TF switch.
- `get_chart_annotations` — reports owned overlay presence/missing ids for a chart.
- `clear_chart_annotations` — removes only owned ids; `confirm:true` required.

### 4) Wiring / docs / packaging
- `src/ohlcvKeyLevels.ts` — refactored to use shared `findConfirmedPivots` / `clusterPivots` (no duplicated pivot logic).
- `package.json` — added new build outputs to `files` (fixes package-startup packaging test).
- `README.md` — documented the 5 structure/plan/annotation tools and the registry/confirm/refusal behaviour.

## Tests run (after changes)
| Check | Result |
|---|---|
| `npm run build` | PASS |
| `test/e2e/chart-annotations.test.mjs` (live, `confirm:true`) | PASS in 13.3s over MCP stdio - preview, live create, idempotent rerun, clear, unrelated shape preserved; chart left with the same 9 shapes on 1m |
| Full unit suite (`node --test test/unit/*.test.mjs`) | **7493 tests, 7382 pass, 0 fail** (111 skipped) after the display-only wait guard |
| `node --test test/unit/marketStructure.test.mjs test/unit/ohlcvKeyLevels.test.mjs` | PASS (39/39) |
| `node --test test/unit/chartAnnotations.test.mjs` | PASS (15/15) |
| `node --test test/unit/packageStartup.test.mjs` | PASS (after package.json files fix) |
| Full `npm test` (unit suite) | 7460 tests, **7348 pass, 1 fail, 111 skipped**. The only failure was `packageStartup` caused by missing new build files in `package.json`; fixed and re-verified passing. No other regressions from this change. |
| `npm run test:integration` (live TV Desktop, CDP `127.0.0.1:9222`, EURUSD 1m open) | Read-side smoke passed (context/OHLCV/indicator values+inputs+graphics+tables/pine list+source/scanner quotes+MTF+scan/key levels/calendar/screenshots incl. clipped). Chart-mutation smoke (`set_symbol`/`set_timeframe` + restore) failed with `native series generation or bar store is unavailable` from the TradingView desktop session state — environment/app-state issue, not caused by this diff. New annotation tools are not covered by smoke.mjs. |

Live manual probes done earlier in session (CDP, real chart): `getAllShapes`/`getShapeById().getPoints()/getProperties()`/`createMultipointShape`/`createShape`/`removeEntity` verified; `trend_line,horizontal_line,rectangle,text,arrow` accepted; shape ids can be reassigned after creation (observed for `text`/`arrow`) so verification uses chart-state diff, not returned id. Probe shape cleaned up.

## What is left / next

### Must-do before trusting drawing live
- [ ] **Live end-to-end check of the new tools on a healthy chart session** (TV native series store healthy): `get_trade_plan` (confirm=false path + normal) then `draw_trade_plan_on_chart(confirm=false)` then `confirm=true`, verify lines appear, re-run to confirm idempotent no-op, then change inputs / force a different plan and confirm replace-only-owned-ids, then `clear_chart_annotations(confirm=true)` and confirm user drawings remain.
- [x] Added an **opt-in e2e test** for annotations. It skips unless `TRADINGVIEW_CHART_ANNOTATIONS_E2E_CONFIG` is set and covers preview, live create, idempotent rerun, clear, and preservation of an unrelated user shape.

### Product/quality improvements (next slices)
- [ ] **Trendlines** (swing-to-swing projection) drawn as `trend_line` with two confirmed pivot points + extension; keep ownership/registry model.
- [ ] **Supply/demand zones / FVG zones** as rectangles (reuse `fvgRetestStudy.ts` gap definition; require displacement/momentum filter to avoid noise).
- [ ] **Liquidity sweep / equal-highs-lows** detection (only after levels are stable).
- [ ] **Multi-timeframe structure summary** in one response (e.g. 15m setup + 1h/4h bias + D context) with explicit precedence rules.
- [ ] **Quote freshness gate** in plan service (currently warns; consider refusing market entry when quote is stale, since live tool already reports stale quote). 
- [ ] **Cost-model inputs**: expose fee/slippage assumptions as tool args (currently conservative defaults / spread-based).
- [ ] **Session/news blackout** hook (calendar-aware “no trade” window) — plan currently has no news filter.
- [ ] **Gold/XAUUSD & symbol-aware pip/tick defaults** audit (metadata registry is small/static).
- [ ] **`build_structural_trade_plan` alias/name** if you want the exact tool name (functionality is `get_trade_plan`).

### Cleanup / repo hygiene
- [ ] Commit on a feature branch (work is currently uncommitted on `main` in the desktop clone).
- [ ] Consider moving the repo out of OneDrive-synced Desktop (node_modules sync/lock pain) or keep the junction approach.
- [ ] Push needs GitHub auth (`gh` not installed); set up credential/`gh` before PR.

## Safety / invariants (kept)
- Analysis only; **no order execution / no automation**.
- No `removeAllShapes`; deletions only by registry-owned ids ∩ live chart ids.
- User drawings/indicator drawings are never targeted.
- Drawing and temp timeframe switches require `confirm:true`; preview is default.
- Closed-bar/no-look-ahead for pivots/swings/breaks/levels (forming bars refused by structure analyzer).
- Chart is restored after temporary timeframe reads (verified). Inactive Replay required. Symbol/chart binding asserted.
- Plan refuses instead of guessing when structure/edge/cost criteria are not met.

## Continuation progress (2026-12-12)
- Added chart-annotation service unit coverage for preview, create, idempotent rerun, replace, clear, unrelated-shape preservation, and partial-create rollback.
- Added the opt-in MCP E2E test `test/e2e/chart-annotations.test.mjs`; it safely skips unless `TRADINGVIEW_CHART_ANNOTATIONS_E2E_CONFIG` is set.
- Routed the chart-annotation registry reader through `readRegularFile` so registry reads use the repository's FIFO/link-safe file rules.
- Updated the npm distribution allowlist to 247 build paths and kept the allowlist hash, package manifest, package startup, and package-distribution tests consistent.
- Focused verification passed:
  - Market structure / key-level / annotation suite: 56/56.
  - Package distribution and startup suite: 31/31.
  - Safe file and registry checks: 3/3.
  - MCP tool exposure checks: 2/2.
  - Isolated checkpoint suite: 49/49.
  - Isolated native connection mutation suite: 2/2.
  - Isolated extracted-package startup test: 1/1.
- The live integration smoke test could not start because TradingView Desktop was not reachable at CDP `127.0.0.1:9222` / `localhost:9222`. Live annotation verification remains blocked until the app is launched with `--remote-debugging-port=9222`.

## Latest status (2026-12-12)
- Reconciled the exact-MCP-tool allowlist with the five new structure/trade-plan/annotation tools:
  - `get_market_structure`
  - `get_trade_plan`
  - `draw_trade_plan_on_chart`
  - `get_chart_annotations`
  - `clear_chart_annotations`
- Updated the annotation registry to use the shared `readRegularFile` safe-read path.
- Updated and verified the npm 0.1.53 distribution manifest at 247 build paths.
- Focused reruns after the full-suite pass were:
  - native checkpoint suite: 49/49
  - native connection mutation suite: 2/2
  - extracted npm package startup: 1/1
  - MCP exposure checks: 2/2
  - safe file and registry checks: 3/3
- Live CDP integration remains unavailable in the current environment: `localhost:9222` returned “unable to connect,” and the live smoke test terminated before chart operations.
---

## Live verification (13 Dec 2026) — what broke, what was fixed

The MCP was tested against the running TradingView Desktop (CDP `127.0.0.1:9222`, `OANDA:EURUSD`).
The debug port was closed because the app had been launched normally; it was relaunched with
`--remote-debugging-port=9222` (the `start-tradingview-debug.ps1` script fails on this machine because
`C:\Program Files\WindowsApps` cannot be listed — launch the `TradingView.exe` path from the running
process instead).

### Verified live
| Check | Result |
|---|---|
| `get_chart_context` | PASS — `OANDA:EURUSD` 1m, Volume study, 1 chart |
| `get_market_structure` without `confirm` | PASS — `confirmation_required` + `confirm_required_for_temporary_timeframe_switch` |
| `get_market_structure` with `confirm:true` | PASS — 44 pivots → 36 swings (8 HH / 8 HL / 9 LH / 9 LL), 16 levels, 8 BOS/CHoCH events, chart restored to 1m |
| `get_trade_plan` with bias filter | PASS — refused: `no_plan` / `counter_higher_timeframe_bias` (15m bearish, 1h bullish) |
| `get_trade_plan` with `allow_counter_bias` | PASS — conditional short: limit 1.07812, stop 1.07881, tp1 1.07674 (1.63R after costs), tp2 1.07600 (2.57R) |
| `draw_trade_plan_on_chart` | PASS — 4 lines drawn, label text visible on chart (screenshot checked) |
| Re-draw same plan | PASS — `unchanged`, 0 created, 0 removed |
| Changed plan (different bar count) | PASS — `replace`, removed only its own 4 ids |
| Refusal after a drawing | PASS — `clear`, removed its own 4 ids, 9 user shapes untouched |
| `clear_chart_annotations` | PASS — preview then clear, `unowned_shapes_left_alone: 9`, registry emptied |
| User drawings after every step | 9 shapes, identical ids (`BeHbwu`, `AdkxIA`, …) before and after |

### Bugs found live and fixed
1. **`createChartShapes` reported 0 additions for a successful write.** Shape creation lands on the
   chart model's next tick, so reading `getAllShapes()` in the same synchronous evaluation saw
   nothing; `applyPlanAnnotations` then treated the write as partial and "undid" it, leaving 4 orphan
   lines on the chart and recording nothing. Fixed by making the page evaluation async and polling
   until `expected` shapes appear (4s cap). `removeChartShapes` got the same settle-poll.
   - Before: `chart accepted 0 of 4 shapes; the partial write was removed`, chart left with 4 orphans.
   - After: 4 shapes created and recorded, chart at 9 → 13 → 9 with a clean registry.
2. **Registry key mismatch between drawing and reading.** Drawing keys the overlay on the *analysis*
   timeframe (`0|OANDA:EURUSD|15`) while `get_chart_annotations` / `clear_chart_annotations` defaulted
   to the *chart's current* resolution (`0|OANDA:EURUSD|1`), so a real overlay read back as `entry:
   null` and could not be cleared. Fixed twice over: the tools now default to the analysis timeframe
   (`15`), and the service falls back to the most recently updated entry for the same chart + symbol,
   reporting `matched_by: "exact" | "chart_symbol" | "none"` and `other_timeframe_entries`.
3. **Limit-entry label read `needs close 15 close below 1.07812`.** Trigger wording is now
   `needs 15 close below 1.07812`.

### Tests after the fixes
| Check | Result |
|---|---|
| `npm run build` | PASS |
| `node --test test/unit/chartAnnotations.test.mjs` | 17/17 PASS (+3 new: cross-timeframe read, cross-timeframe clear leaves the user's shape, no entry for an unrelated symbol) |
| `node --test test/unit/marketStructure.test.mjs` | PASS |
| Full unit suite (`node --test test/unit/*.test.mjs`) | 7480 tests, **7369 pass, 0 fail, 111 skipped** |
| New build over MCP stdio (`node build/index.js`, 169 tools) | PASS — all 5 new tools present; draw/read/clear/preview verified through the protocol |
| `test/e2e/chart-annotations.test.mjs` with live config | opt-in e2e; preview no longer assumes `drawing` exists when the plan needs a temporary timeframe switch |

### Notes
- The weekend snapshot is correctly flagged: `quote_stale: true`, `age_ms ≈ 156,000,000` (~43h), and
  the plan carries a `quote_stale` warning. Nothing silently pretends the quote is fresh.
- Position sizing returned `quote_to_account_conversion_not_available` for `account_equity: 10000`
  with EURUSD because the caller did not pass `quote_currency`. Fixed: the plan now falls back to the
  instrument registry's quote currency (`OANDA:EURUSD` → USD), so an USD account sizes normally, while
  a genuinely mismatched quote currency (for example JPY against a USD account) still reports
  `quote_to_account_conversion_not_available` rather than inventing an FX rate. Covered by a new unit
  test ("sizing falls back to the instrument's quote currency when the caller omits it").
- The opencode `tradingview` MCP process keeps the build it started with; a restart of the session is
  required before the agent's own tool calls use these fixes (verified by spawning `build/index.js`
  directly, which does).

### Still open
- [x] Position sizing falls back to the registry quote currency; cross-currency conversion (for example JPY quote vs USD account) still refuses by design.
- [ ] Confirm the MCP processes in the user's client are restarted so the agent path runs the fixed build.
- [ ] Trendlines, zones/FVG, liquidity sweeps (unchanged from the earlier list).
- [ ] Commit on a feature branch (work is still uncommitted on `main`).

---

## Layer completion + live verification (13 Dec 2026)

### Drawing layers
- `chartAnnotations.ts` now builds five layers: `plan` (horizontal lines), `swings` (text
  HH/HL/LH/LL above/below the swing by 0.4 ATR), `levels` (rectangle zones, top N by score,
  transparency 87), `breaks` (text `BOS UP …` / `CHoCH DOWN …` offset 0.8 ATR) and `trendlines`
  (`trend_line` through the last two confirmed highs and the last two confirmed lows).
- Aliases `structure` (everything but the plan) and `all` are expanded by
  `resolveAnnotationLayers`, both in the tool and in the core, so any caller gets the same set.
  Default stays `["plan"]`.
- Caps: `maxSwings` 12 (max 24), `maxLevels` 4 (max 8), `maxBreaks` 4 (max 8), 40 specs.

### Chart drawing budget (found live)
The chart silently refuses new shapes past **27 total drawings** (9 user shapes + 18 new), returning
no error and no exception — the first live all-layer draw failed with
`chart accepted 18 of 20 shapes in one batch`.
- `applyPlanAnnotations` now computes `available = max_chart_shapes - (live - reclaimable)` before
  building, and `buildPlanAnnotations` trims by layer priority (plan → levels → swings → breaks →
  trendlines), naming every dropped key in `skipped`.
- A short batch with no error is treated as capacity, not failure: the shapes that landed are kept,
  recorded, and reported via `capacity.reached` + `capacity_skipped:<key>` instead of rolling back.
- New tool arg `max_chart_shapes` (default 27, env `TV_MAX_CHART_SHAPES`); the result carries a
  `capacity` block (`chart_limit`, `chart_shapes`, `reclaimable`, `available`, `requested`,
  `drawn`, `reached`).
- `reconcileAnnotations` no longer reports `unchanged` for an overlay that is shorter than the plan,
  so freeing space and redrawing fills it in.

### Out-of-range shapes
A shape whose time is outside the loaded bars is dropped by the chart, silently. Confirmed writes now
run inside `withChartOnAnalysisTimeframe` (switch to the analysis timeframe, wait, draw, restore,
verify), which is why swing labels, zones and trendlines all land instead of 18 of 22.

### Transient pane reloads
`setResolution` threw `native series generation or bar store is unavailable` whenever the pane was
mid-reload (the series briefly detaches from its bar store). The strict readiness check now waits up
to 4s for the native generation instead of failing immediately.

### Live verification (real chart, CDP 9222, OANDA:EURUSD, 9 user shapes)
| Check | Result |
|---|---|
| Plan (15m, allow_counter_bias) | conditional short: entry 1.07812, stop 1.07881, tp1 1.07674 (1.63R after costs), tp2 1.07600 (2.57R) |
| `layers:["all"]` confirmed | 26 specs → 18 planned for the budget → 18 created, chart 9 → 27, `capacity.reached:false`, plan+4 zones+10 swing labels |
| Screenshot | plan lines, S/R zones, swing labels, BOS texts and both trendlines all render (checked on 15m) |
| Re-draw identical | `unchanged`, 0 created, 0 removed |
| `layers:["breaks","trendlines"]` | 10 created (8 BOS/CHoCH + 2 trendlines), all visible |
| `layers:["swings","levels"]` | 16 created (12 swings + 4 zones), all visible |
| Clear | 18 removed, 9 user shapes with identical ids left, chart restored to 1m |
| Idempotence of the registry | recorded ids matched the shapes observed on the chart every time |

### Tests
| Check | Result |
|---|---|
| `node --test test/unit/chartAnnotations.test.mjs` | 29/29 PASS (4 new: capacity trim, budget-aware apply, silent-drop tolerance, short-overlay redraw) |
| `node --test test/unit/chartAnnotations.test.mjs test/unit/marketStructure.test.mjs test/unit/server.test.mjs` | 398 tests, 382 pass, 0 fail |
| `npm run build` | PASS |

### Still open
- A full `all` overlay cannot include breaks and trendlines next to the plan on a 27-shape chart
  (plan 4 + 4 zones + 12 swings already uses 20). Ask for the layers you need, or raise
  `max_chart_shapes` if the account allows more drawings.
- Level text sits at the zone's left edge and can overlap a swing label at the same price.
- Commit on a feature branch (still uncommitted on `main`).
