import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { indicatorTableStudySchema, runIndicatorTableStudy } from "./indicatorTableStudy.js";
import { withIndicatorTableHashes, withPineSourceHash, withPineSaveHashes } from "./pineHashes.js";
import { createHash, randomUUID } from "node:crypto";
import { TradingViewNotAvailableError, type CdpClient } from "./cdp.js";
import type { OhlcvBar, StrategyPineIdentity, StrategyReport, StrategyTradeLedger, TradingView } from "./tradingview.js";
import { assertStrategyInputSweepOptions } from "./tradingview.js";
import { TradePathStore, tradePathsSchema, barrierOrderSchema, analyzeTradePaths, analyzeBarrierOrder,
  tradeFeaturesSchema, analyzeTradeFeatures,
  BacktestLedgerStore, backtestLedgerSummarySchema, summarizeBacktestLedger } from "./backtestLedger.js";
import { BacktestSliceJournalStore, backtestSliceResearchIdSchema } from "./backtestSliceJournal.js";
import { PROXY_SET_SOURCE_PREFIX, ForecastSetStore, forecastSetComponentHashes, forecastSetInputSchema, forecastSetSourceDigest, normalizeInlineForecastSet } from "./forecastSet.js";
import { RISK_BACKTEST_CONTRACT, RISK_BACKTEST_LIMITATIONS, RiskBacktestError, WITHIN_DAY_LIMITATION, backtestRiskForecast, normalizeWeights } from "./riskForecastBacktest.js";
import { RiskBacktestJournalStore } from "./riskBacktestJournal.js";
import { proxyRunOf, rederiveReturns } from "./riskReturnRederivation.js";
import { FORECAST_LOSS_CONTRACT, compareForecastLosses } from "./forecastLossComparison.js";
import { ForecastLossJournalStore, forecastSetEnvelope, summarizePriorOverlap } from "./forecastLossJournal.js";
import { declareForwardPeriodInputSchema, shortenForwardPeriodInputSchema } from "./forwardPeriod.js";
import { ForwardTestLedger, forwardStartSchema, forwardStatusSchema, forwardWriteSchema } from "./forwardTestLedger.js";
import { diagnosticSchema, getStrategyDiagnostics } from "./strategyDiagnostics.js";
import { reconciliationSchema, reconcileStrategyLedgers } from "./strategyReconciliation.js";
import { runStrategyMonteCarlo, strategyMonteCarloSchema } from "./strategyMonteCarlo.js";
import { analyzeStrategyTradeDependence, tradeDependenceSchema, StrategyOutcomeStore,
  strategyDeltaSchema, explainStrategyDelta, analyzeParameterStability, parameterStabilitySchema } from "./strategyTradeDependence.js";
import { analyzeStrategyContribution, strategyContributionSchema } from "./strategyContribution.js";
import { stressStrategyCosts, strategyCostStressSchema } from "./strategyCostStress.js";
import { checkReplayScenario, replayScenarioSchema } from "./replayScenario.js";
import { ResearchPeriodUsageStore, researchPeriodUsageRecordInputSchema, researchPeriodUsageCheckSchema, researchPeriodUsageBatchInputSchema,
  researchPeriodUsagePreflightSchema,
  RESEARCH_PERIOD_USAGE_BATCH_MAX, summarizeAssessment } from "./researchPeriodUsage.js";
import { compareResearchEvidence, researchEvidenceComparisonSchema } from "./researchEvidenceComparison.js";
import { RESEARCH_TRIALS_BATCH_MAX, ResearchTrialStore, researchTrialsBatchSchema, researchTrialsCheckSchema,
  summarizeTrialsAssessment } from "./researchTrials.js";
import { ResearchSeriesRelationStore, seriesRelationBatchSchema } from "./researchSeriesRelations.js";
import { checkRelatedResearchHistory, relatedHistoryQuerySchema } from "./researchRelatedHistory.js";
import { assertRelationJournalDistinct } from "./researchRelationSnapshot.js";
import { BarSeriesStore, type BarSeries } from "./barSeries.js";
import { ProxySetStore, normalizeProxySet, verifyForecastSetAgainstProxySet } from "./proxySet.js";
import { REALIZED_COVARIANCE_SEARCH_LIMITATIONS, RealizedCovarianceJournalStore } from "./realizedCovarianceJournal.js";
import { computeRealizedCovariance } from "./realizedCovariance.js";
import { RealizedCovarianceError, canonicalizeRules, realizedCovarianceRulesSchema } from "./realizedCovarianceRules.js";
import type { ZoneResolver } from "./zonedTime.js";
import {
  MAX_MTF_SYMBOLS,
  MTF_TIMEFRAMES,
  SCAN_OPERATIONS,
  type Scanner,
} from "./scanner.js";
import { IMPORTANCE_LEVELS, type EconomicCalendar } from "./calendar.js";
import { calendarDigest, calendarUpdateSchema, preparePineCalendarUpdate, savePineCalendarUpdate } from "./pineCalendarUpdate.js";
import { cotFreshness, type CotClient } from "./cot.js";
import { computeCotCrowdingUnwindContext } from "./cotCrowdingUnwind.js";
import {
  COT_CROWDING_UNWIND_OVERLAY_INPUTS,
  COT_CROWDING_UNWIND_OVERLAY_NAME,
  COT_CROWDING_UNWIND_OVERLAY_SOURCE,
  COT_CROWDING_UNWIND_OVERLAY_VERSION,
} from "./cotCrowdingUnwindOverlay.js";
import type { CmeDailyBulletinClient } from "./cmeDailyBulletin.js";
import type { TreasuryRealYieldClient } from "./realYield.js";
import { compareIndicatorObservations } from "./indicatorAudit.js";
import { computeRoundTripCost } from "./costModel.js";
import { computeCostAdjustedRiskReward } from "./costAdjustedRiskReward.js";
import { computePositionSize } from "./positionSize.js";
import { auditPineSource } from "./pineAudit.js";
import { validateResearchProtocol } from "./researchProtocol.js";
import { auditTarget, compareAlertSettingsSchema, compareAlertSettings, pinAuditSnapshot, reconcileFillSchema, reconcileStrategyFill, pairSchema, manageAuditPair, createPairSchema, createAuditPair, buildAnalysisAlertPlans, matchExistingAnalysisAlerts } from "./analysisAlerts.js";
import { validateTradePlan } from "./tradePlan.js";
import { buildMarketSnapshot } from "./marketSnapshot.js";
import { buildTradeDecisionContext } from "./tradeDecisionContext.js";
import { buildClosedMtfSummary, CLOSED_MTF_TIMEFRAMES } from "./closedMtfSummary.js";
import { buildClosedChartSnapshot } from "./closedChartSnapshot.js";
import { evaluateFixedScenario, fixedScenarioInputSchema } from "./fixedScenario.js";
import { NativeBarHistory } from "./nativeBarHistory.js";
import { captureNativeBarEvidence } from "./nativeBarCapture.js";
import { nativeBarTargetsSchema, nativeBarId, nativeBarHash, nativeBarTimestamp, NATIVE_BAR_SYMBOLS } from "./nativeBarEvidence.js";
import { buildOhlcvKeyLevels } from "./ohlcvKeyLevels.js";
import { buildChartStructure, buildTradePlanForChart, withChartOnAnalysisTimeframe } from "./marketStructure/service.js";
import { TRADE_PLAN_RULE_SPECS } from "./marketStructure/plan.js";
import type { TradePlanRules } from "./marketStructure/plan.js";
import { applyPlanAnnotations, clearPlanAnnotations, readPlanAnnotations } from "./chartAnnotationService.js";
import { resolveAnnotationLayers } from "./chartAnnotations.js";
import { buildMovingAverageContext } from "./movingAverageContext.js";
import { buildExecutionSnapshot } from "./executionSnapshot.js";
import { checkReplayAdoptionCandidate } from "./replayAdoptionCandidate.js";
import { createReplayAdoptionReader, type ReplayPublisherReader } from "./replayAdoptionReader.js";
import { selectDueAnalyses, type JournalAnalysisRecord } from "./dueAnalyses.js";
import { buildAnalysisPerformance } from "./analysisPerformance.js";
import {
  compareStrategyConditions,
  compareStrategyMetrics,
  compareStrategyInputOverrides,
  diagnoseStrategyTradeOverlap,
  strategyOverlapSchema,
  summarizeStrategyEvidence, researchExperimentSchema, researchExperiment,
} from "./strategyExperiment.js";
import { resolveStrategyResearchJournalPath, resolveMeasurementResearchJournalPath, StrategyResearchJournalStore, type EventStudyRecord } from "./strategyResearchJournal.js";
import {
  evaluateStrategyWalkForward,
  validateStrategyWalkForwardFolds, localWalkForwardSchema, localWalkForward,
  type StrategyWalkForwardFold,
} from "./strategyWalkForward.js";
import { runStrategyWalkForwardFalsificationAudit } from "./strategyWalkForwardFalsificationAudit.js";
import {
  simulateExitPolicies, exitPoliciesSchema, replayStrategyLedger, replayLedgerSchema,
  evaluateStrategyRerunStress,
  evaluateStrategyStress,
  type StrategyStressScenario,
} from "./strategyStress.js";
import { runSessionAuctionStudy } from "./sessionAuctionStudy.js";
import { runSessionExhaustionHandoffStudy } from "./sessionHandoffStudy.js";
import { runEventAftershockRetestStudy } from "./eventAftershockRetestStudy.js";
import { runFailedBreakoutStudy } from "./failedBreakoutStudy.js";
import { runFvgRetestStudy } from "./fvgRetestStudy.js";
import { runStandardEventStudyFalsificationAudit } from "./eventStudyFalsificationAudit.js";
import { runExternalLabelStudy } from "./externalLabelStudy.js";
import { runCompositeConditionStudy } from "./compositeConditionStudy.js";
import { runYieldPriceNonconfirmationStudy } from "./yieldPriceNonconfirmation.js";
import { DXY_CONTEXT_GATE_NAME, DXY_CONTEXT_GATE_PLOT, DXY_CONTEXT_GATE_RETURN_PLOT, DXY_CONTEXT_GATE_SOURCE, DXY_CONTEXT_GATE_VERSION } from "./dxyContextGate.js";
import { FEATURE_OUTCOME_CALIBRATED_STUDY, FEATURE_OUTCOME_CANDIDATE_MINIMUM_EFFECT_BPS, assertCalibratedStudy, computeFeatureOutcomeRelationships } from "./featureOutcomeRelationships.js";
import { runFeatureOutcomeFalsificationAudit } from "./featureOutcomeFalsificationAudit.js";
import { runLeadLagFalsificationAudit } from "./leadLagFalsificationAudit.js";
import { runFeatureOutcomePowerAudit } from "./featureOutcomePowerAudit.js";
import { computeFuturesFlowContext, futuresFlowMapping } from "./futuresFlowContext.js";
import { computeSessionProfile, validateSessionClockDefinitions } from "./sessionProfile.js";
import { computeMarketRegimes, marketRegimeResolutionMilliseconds, MAX_MARKET_REGIME_OBSERVATIONS } from "./marketRegimes.js";
import { computeCorrelationRegimes } from "./correlationRegimes.js";
import { computeCrossAssetShockPreflight, type CrossAssetShockRole } from "./crossAssetShockPreflight.js";
import { computeCrossAssetShockStates } from "./crossAssetShockState.js";
import { evaluateCrossAssetShockOutcomes } from "./crossAssetShockOutcome.js";
import { computeLeadLagRelationships, resampleClosedBarsToUtcGrid } from "./leadLagRelationships.js";
import { futuresSessionObservationDate, type FuturesOpenInterestFirstSeenStore } from "./futuresOpenInterestHistory.js";
import { getPolicyRateContext } from "./policyRateContext.js";
import { getOfficialPolicyRateHistoryContext } from "./policyRateOfficialHistoryContext.js";
import { carryPanelPreflight } from "./carryPanelPreflight.js";
import { estimateCarryPanelEffectiveSample } from "./carryPanelBootstrap.js";
import { measureCarryPanelDependence } from "./carryPanelDependence.js";
import { buildExploratoryCarrySigns } from "./exploratoryCarrySigns.js";
import { CARRY_CORE_PRIMARY_PAIRS, CARRY_CORE_PRIMARY_TEST_V1, runCarryPanelPrimaryTest } from "./carryPanelPrimaryTest.js";
import { getCarryCorePrimaryReadiness } from "./carryPanelPrimaryReadiness.js";
import type { PolicyRateCurrency, PolicyRateFirstSeenStore } from "./policyRateHistory.js";
import type { PolicyRateCollectionHeartbeatStore } from "./policyRateCollectionHeartbeat.js";
import type { OfficialPolicyRateHistoryStore } from "./policyRateOfficialHistory.js";
import { reconcileGoldOpenInterest } from "./openInterestReconciliation.js";
import { evaluateStrategyByRegime } from "./strategyRegimeEvaluation.js";
import { assertBacktestSandboxClear, assertChartState, beginBacktestSandbox, changeChartState, paneBindingLost, restoreChartSelection, selectedChartIndex, withTemporaryChartState } from "./chartTransaction.js";
import { redactSecrets } from "./redact.js";
import { describeErrorChain } from "./errorChain.js";
import { computeDeflatedSharpe } from "./deflatedSharpe.js";
import { computeBacktestOverfitting } from "./backtestOverfitting.js";
import { computeRealityCheck } from "./realityCheck.js";
import { ChartOperationLock, resolveChartOperationLockPath, SerialOperationQueue } from "./chartOperationLock.js";
import {
  ANALYSIS_OVERLAY_INPUTS,
  ANALYSIS_OVERLAY_LEGACY_INPUTS,
  ANALYSIS_OVERLAY_DEFAULT_ANALYSIS_ID,
  ANALYSIS_OVERLAY_DEFAULT_ANALYZED_AT,
  ANALYSIS_OVERLAY_NAME,
  ANALYSIS_OVERLAY_SOURCE,
  ANALYSIS_OVERLAY_VERSION,
  assertAnalysisOverlayStudy,
  assertLegacyAnalysisOverlayStudy,
  buildAnalysisOverlayInputs,
  compareAnalysisOverlayBinding,
  computeAnalysisOverlayPriceStatus,
  parseAnalysisOverlayState,
  normalizeResolution,
  resolveAnalysisChart,
  validateAnalysisPayload,
} from "./analysisOverlay.js";
import { computeAnalysisPathMetrics, evaluateAnalysisOverlayOutcome } from "./analysisOutcome.js";
import { loadAdditionalHistory, loadRequiredHistory, MAX_HISTORY_LOAD_ATTEMPTS,
  summarizeHistoryLoad, type AdditionalHistoryLoad } from "./chartHistory.js";
import {
  VOLUME_PROFILE_CONTEXT_INPUTS,
  VOLUME_PROFILE_CONTEXT_NAME,
  VOLUME_PROFILE_CONTEXT_PLOTS,
  VOLUME_PROFILE_CONTEXT_SOURCE,
  VOLUME_PROFILE_CONTEXT_VERSION,
  assertVolumeProfileContextStudy,
  parseVolumeProfileContext,
} from "./volumeProfileContext.js";
import {
  PRICE_ACTION_CONTEXT_ALERTS,
  PRICE_ACTION_CONTEXT_INPUTS,
  PRICE_ACTION_CONTEXT_NAME,
  PRICE_ACTION_CONTEXT_PLOTS,
  PRICE_ACTION_CONTEXT_SOURCE,
  PRICE_ACTION_CONTEXT_VERSION,
  PRICE_ACTION_PATTERN_STUDY_V1,
  assertPriceActionContextStudy,
  parsePriceActionContext,
  runPriceActionPatternStudy,
} from "./priceActionContext.js";
import {
  runVolumeProfilePocReversionStudy1h,
  runVolumeProfileReactionStudy,
  runVolumeProfileReactionStudy1h,
} from "./volumeProfileReactionStudy.js";
import { OANDA_FLOW_INSTRUMENTS, oandaFlowTokenConfigured } from "./oandaFlow.js";
import {
  aggregateBookmapFlowByReceiptInterval,
  locateBookmapFlowSessions,
  preflightBookmapFlowPriceJoin,
  readBookmapFlowSession,
} from "./bookmapFlow.js";
import {
  AnalysisDefinitionConflictError,
  analysisDefinitionHash,
  type AnalysisJournalDefinition,
  type AnalysisJournalStore,
} from "./analysisJournal.js";

/** Injectable dependencies so the server can be tested without a live app. */
export interface ServerDeps {
  cdp: Pick<CdpClient, "screenshot">;
  tv: Pick<
    TradingView,
    | "getChartContext"
    | "getReplayStatus"
    | "startReplay"
    | "stepReplay"
    | "stopReplay"
    | "getExecutionQuotes"
    | "getTradingSessionMetadata"
    | "getMovingAverageStudies"
    | "getOhlcv"
    | "getIndicatorValues"
    | "getIndicatorInputs"
    | "setIndicatorInput"
    | "getIndicatorGraphics"
    | "getIndicatorTables"
    | "getPineStudyStatus"
    | "loadMoreHistory"
    | "listPineScripts"
    | "getPineSource"
    | "getFixedPineSourceHashes"
    | "savePineScript"
    | "addPineToChart"
    | "removePineFromChart"
    | "manageOwnedPineStudy"
    | "getStrategyReport"
    | "getStrategyTradeLedger"
    | "diagnoseReplayStrategyBar"
    | "runBacktest"
    | "sweepStrategyInputs"
    | "getAuditAccount"
    | "getAuditStudy"
    | "getAuditAlerts"
    | "changeAuditAlerts"
    | "getAlertEvents"
    | "listAlerts"
    | "createPriceAlert"
    | "getWatchlists"
    | "getChartRect"
    | "getKeyLevels"
    | "setSymbol"
    | "setResolution"
    | "listChartShapes"
    | "setActiveChart"
    | "createChartShapes"
    | "removeChartShapes"
  > & Partial<Pick<TradingView, "getNativeBarSeriesContext" | "captureBacktestSandbox">>;
  nativeBarHistory?: NativeBarHistory;
  scanner: Pick<Scanner, "getQuotes" | "scanMarket" | "getMtfOverview">;
  calendar: Pick<EconomicCalendar, "getEvents">;
  cot: Pick<CotClient, "getLatest" | "getHistory">;
  realYield: Pick<TreasuryRealYieldClient, "getLatest" | "getAsOf">;
  journal: Pick<AnalysisJournalStore, "recordAnalysis" | "recordOutcome" | "recordAlertSet" | "list" | "calibration" | "recordAttempt" | "lastAttempts">;
  researchJournal: Pick<StrategyResearchJournalStore, "registerHypothesis" | "recordExperiment" | "compare" | "registerEventHypothesis" | "recordEventStudy" | "listEventStudies" | "compareEventStudies" | "findHypothesis">;
  measurementJournal?: Pick<StrategyResearchJournalStore, "registerMeasurementHypothesis" | "getMeasurementHypothesis">;
  futuresOpenInterestHistory?: Pick<FuturesOpenInterestFirstSeenStore, "observeMany" | "getSeriesAsOf" | "coverage">;
  policyRateHistory?: Pick<PolicyRateFirstSeenStore, "getAsOf" | "getVersionsAsOf">;
  policyRateHeartbeats?: Pick<PolicyRateCollectionHeartbeatStore, "getRunsAsOf">;
  policyRateOfficialHistory?: Pick<OfficialPolicyRateHistoryStore, "getLatest" | "getRevisedSeries" | "coverage">;
  cmeGoldOpenInterest?: Pick<CmeDailyBulletinClient, "getLatestGoldOpenInterest">;
  /** Local-only Bookmap Collector directory. It is read-only evidence, never a trading feed. */
  bookmapFlowDirectory?: string;
  tradePaths?: Pick<TradePathStore, "get">;
  researchExperimentDirectory?: string;
  strategyOutcomes?: Pick<StrategyOutcomeStore, "get">;
  backtestLedgers?: Pick<BacktestLedgerStore, "get">;
  backtestSliceJournal?: Pick<BacktestSliceJournalStore, "recordSummary">;
  researchPeriodUsage?: Pick<ResearchPeriodUsageStore, "record" | "recordBatch" | "check" | "recordToolAccess" | "recordToolAccessBatch" | "preflightOos" | "declareForwardPeriod" | "shortenForwardPeriod"> & Partial<Pick<ResearchPeriodUsageStore, "withRelationSnapshot" | "relationJournalPath" | "relationDeclarationPath">>;
  forecastSets?: Pick<ForecastSetStore, "get">;
  forecastLossJournal?: Pick<ForecastLossJournalStore, "record">;
  barSeries?: Pick<BarSeriesStore, "get">;
  proxySets?: Pick<ProxySetStore, "get" | "register">;
  realizedCovarianceJournal?: Pick<RealizedCovarianceJournalStore, "record" | "findByProxySetId" | "search">;
  riskBacktestJournal?: Pick<RiskBacktestJournalStore, "record">;
  researchTrials?: Pick<ResearchTrialStore, "recordBatch" | "check"> & Partial<Pick<ResearchTrialStore, "withRelationSnapshot" | "relationJournalPath">>;
  researchSeriesRelations?: Pick<ResearchSeriesRelationStore, "recordBatch" | "withSnapshot" | "filePath">;
  /** Test seam for tzdata drift (design H6); production uses the runtime's Intl data. */
  zoneResolver?: ZoneResolver;
  /**
   * Verified Replay publisher for check_replay_adoption_candidate. The CDP
   * adapter has none, so production leaves it unset and the check holds.
   */
  replayPublisher?: ReplayPublisherReader;
  forwardTests?: ForwardTestLedger;
  /** Test seam; production uses the process-wide file lock by default. */
  chartOperationLock?: Pick<ChartOperationLock, "acquire">;
  backtestSandboxPath?: string;
  alertPairDirectory?: string;
}

const FIELD_SCHEMA = z.string().regex(/^[\w.|]{1,64}$/);
// The slash admits a TradingView ratio spread such as OANDA:XAUUSD/OANDA:XAGUSD. A spread chart is
// the only way to measure a relative-strength outcome with the existing study tools, and it matters
// because a drift shared by both legs cancels in the ratio. Binding is unaffected: every tool still
// requires the loaded chart symbol to equal this string exactly, so a wrong spread fails closed.
const SYMBOL_SCHEMA = z.string().regex(/^[\w!.:&-]{1,48}(?:\/[\w!.:&-]{1,48})?$/);
const PROTECTED_BACKTEST_STUDIES = z.array(z.string().regex(/^[\w$]{1,64}$/)).max(64)
  .refine(ids => new Set(ids).size === ids.length, "protected study IDs must be unique");
const STRATEGY_SESSION_SCHEMA = z.object({
  session_id: z.string().regex(/^[\w.:-]{1,80}$/),
  timezone: z.string().min(1).max(64),
  start: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  end: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
});
const SESSION_MATCH_POLICY_SCHEMA = z.enum(["all_matches_non_exclusive", "first_match_exclusive"]);
const CANONICAL_ISO_TIMESTAMP_SCHEMA = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine((value) => {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
  }, "must be a canonical ISO timestamp");
const STRATEGY_EVENT_PROXIMITY_SCHEMA = z.object({
  events: z.array(z.object({
    event_id: z.string().regex(/^[A-Za-z0-9_.:-]{1,120}$/),
    occurred_at: CANONICAL_ISO_TIMESTAMP_SCHEMA,
  })).min(1).max(200),
  coverage_from: CANONICAL_ISO_TIMESTAMP_SCHEMA,
  coverage_to: CANONICAL_ISO_TIMESTAMP_SCHEMA,
  before_minutes: z.number().int().min(0).max(1440),
  after_minutes: z.number().int().min(0).max(1440),
}).refine((value) => value.before_minutes + value.after_minutes > 0,
  "event proximity requires a non-zero before or after window")
  .refine((value) => value.coverage_from < value.coverage_to,
    "event proximity coverage_from must be before coverage_to");
const STRATEGY_CORRELATION_REGIME_SCHEMA = z.object({
  reference_chart_index: z.number().int().min(0),
  expected_reference_symbol: SYMBOL_SCHEMA,
  count: z.number().int().min(20).max(5_000).optional(),
  window: z.number().int().min(2).max(500).optional(),
  strong_threshold: z.number().finite().gt(0).max(1).optional(),
  neutral_threshold: z.number().finite().min(0).lt(1).optional(),
  max_age_bars: z.number().int().min(0).max(100).optional(),
});
const STRATEGY_MATRIX_CORRELATION_REGIME_SCHEMA = STRATEGY_CORRELATION_REGIME_SCHEMA.extend({
  allow_reference_timeframe_switch: z.boolean().optional(),
  allow_reference_symbol_switch: z.boolean().optional(),
});
const RESEARCH_POPULATION_SCHEMA = z.enum(["in_sample", "out_of_sample", "walk_forward", "stress", "live"]);
const RESEARCH_METRICS_SCHEMA = z.record(z.string().min(1).max(64), z.number().nullable());
const REAL_YIELD_OUTPUT_SCHEMA = {
  schema_version: z.literal("1.1"),
  status: z.enum(["partial", "unavailable"]),
  series: z.literal("US_TREASURY_PAR_REAL_CMT_10Y"),
  observation_date: z.string().nullable(),
  value: z.number().nullable(),
  value_status: z.enum(["valid", "missing", "invalid", "out_of_range", "future_date", "unavailable"]),
  unit: z.literal("percent_per_annum_bond_equivalent"),
  source: z.literal("us_treasury"),
  source_url: z.string(),
  observed_at: z.string().nullable(),
  source_at: z.null(),
  available_at: z.string().nullable(),
  available_at_basis: z.enum(["local_first_seen", "unavailable"]),
  first_seen_at: z.string().nullable(),
  source_updated_at_raw: z.string().nullable(),
  latency_class: z.literal("end_of_day"),
  revision_status: z.enum(["unknown", "first_seen_tracked"]),
  freshness_weekdays: z.number().int().nonnegative().nullable(),
  freshness_status: z.enum(["fresh", "stale", "unavailable"]),
  point_in_time_status: z.enum(["blocked", "observed_first_seen"]),
  as_of: z.string().nullable(),
  quality_issues: z.array(z.string()),
  cache_status: z.enum(["hit", "miss", "not_applicable"]),
  source_error: z.string().nullable(),
  // Why a quality issue was raised, by issue, where an error said so (BACKLOG 102-30).
  quality_issue_details: z.record(z.string(), z.string()).optional(),
};

type SnapshotStatus = "ok" | "partial" | "blocked";

function journalDefinition(
  analysis: ReturnType<typeof parseAnalysisOverlayState>,
  placement: {
    symbol: string;
    timeframe: string;
    chartIndex: number;
    studyId: string;
    pineId?: string | null;
    pineVersion?: string | null;
  },
): AnalysisJournalDefinition {
  return {
    ...analysis,
    symbol: placement.symbol.toUpperCase(),
    timeframe: normalizeResolution(placement.timeframe),
    chartIndex: placement.chartIndex,
    studyId: placement.studyId,
    pineId: placement.pineId ?? null,
    pineVersion: placement.pineVersion ?? null,
  };
}
type AlignedHistoryIssue = {
  code: string;
  severity: "warning" | "error";
  message: string;
  chart_indexes?: number[];
};

type ToolResult = {
  content: Array<
    | { type: "text"; text: string }
    | { type: "image"; data: string; mimeType: string }
  >;
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
};

function jsonResult(value: unknown, compact = false): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value, null, compact ? undefined : 2) }] };
}

function structuredJsonResult(value: Record<string, unknown>): ToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
    structuredContent: value,
  };
}

function errorResult(err: unknown): ToolResult {
  const raw = err instanceof Error ? err.message : String(err);
  // Last line of defense: whatever the layers below let through, no
  // credential/query/token material may reach the MCP client. Details go
  // to the local log (stderr) instead, also redacted.
  const message = redactSecrets(raw);
  if (message !== raw) {
    const detail = err instanceof Error ? err.stack ?? raw : raw;
    console.error(`[tradingview-mcp] tool error (redacted for client): ${redactSecrets(detail)}`);
  }
  return {
    content: [{ type: "text", text: `Error: ${message}` }],
    isError: true,
  };
}

function alignedHistoryStatus(issues: AlignedHistoryIssue[]): SnapshotStatus {
  if (issues.some((issue) => issue.severity === "error")) return "blocked";
  if (issues.length > 0) return "partial";
  return "ok";
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function sampleStdDev(values: number[]): number | null {
  if (values.length < 2) return null;
  const average = mean(values);
  return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1));
}

function correlation(left: number[], right: number[]): number | null {
  if (left.length !== right.length || left.length < 2) return null;
  const leftMean = mean(left);
  const rightMean = mean(right);
  let numerator = 0;
  let leftSum = 0;
  let rightSum = 0;
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i] - leftMean;
    const b = right[i] - rightMean;
    numerator += a * b;
    leftSum += a * a;
    rightSum += b * b;
  }
  const denominator = Math.sqrt(leftSum * rightSum);
  return denominator === 0 ? null : numerator / denominator;
}

/**
 * The version clients are told, read from the manifest that ships with the
 * build rather than written out here. Hardcoding it meant 0.1.1 packed and
 * installed while every handshake still announced 0.1.0.
 */
const SERVER_VERSION: string = (() => {
  try {
    const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version?: unknown };
    return typeof manifest.version === "string" && manifest.version.length > 0 ? manifest.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
})();

export function createServer({ cdp, tv, scanner, calendar, cot, realYield, journal, researchJournal, measurementJournal = new StrategyResearchJournalStore(resolveMeasurementResearchJournalPath()), nativeBarHistory = new NativeBarHistory(), futuresOpenInterestHistory, policyRateHistory, policyRateHeartbeats, policyRateOfficialHistory, cmeGoldOpenInterest, bookmapFlowDirectory, chartOperationLock, backtestSandboxPath, alertPairDirectory, tradePaths = new TradePathStore(), strategyOutcomes = new StrategyOutcomeStore(), researchExperimentDirectory, backtestLedgers = new BacktestLedgerStore(), backtestSliceJournal = new BacktestSliceJournalStore(), researchPeriodUsage = new ResearchPeriodUsageStore(undefined, undefined, { researchJournalPath: resolveStrategyResearchJournalPath() }), forecastSets = new ForecastSetStore(), forecastLossJournal = new ForecastLossJournalStore(), barSeries = new BarSeriesStore(), proxySets = new ProxySetStore(), realizedCovarianceJournal = new RealizedCovarianceJournalStore(), riskBacktestJournal = new RiskBacktestJournalStore(), researchTrials = new ResearchTrialStore(), researchSeriesRelations, zoneResolver, replayPublisher, forwardTests = new ForwardTestLedger() }: ServerDeps): McpServer {
  const chartOperations = new SerialOperationQueue(chartOperationLock ?? new ChartOperationLock());
  const sandboxPath = backtestSandboxPath ?? (chartOperationLock ? undefined : `${resolveChartOperationLockPath()}.backtest-pending.json`);
  const backtestOperation = (operation: () => Promise<ToolResult>) => chartOperations.run(async () => {
    try {
      await assertBacktestSandboxClear(sandboxPath);
      return await operation();
    } catch (err) { return errorResult(err); }
  });
  async function runInBacktestSandbox(plan: Parameters<TradingView["sweepStrategyInputs"]>[0], protectedStudyIds: string[]) {
    if (sandboxPath === undefined || !tv.captureBacktestSandbox) throw new Error("backtest sandbox is unavailable");
    const target = { chartIndex: plan.chartIndex, protectedStudyIds };
    const preflight = await tv.captureBacktestSandbox(target);
    const pane = JSON.parse(preflight.state).panes[plan.chartIndex] as { symbol: string; resolution: string };
    if (pane.symbol.toUpperCase() !== plan.symbol.toUpperCase() ||
        normalizeResolution(pane.resolution) !== normalizeResolution(plan.resolution)) {
      throw new Error("backtest sandbox pane does not match the expected symbol and timeframe");
    }
    assertStrategyInputSweepOptions({ ...plan, sandbox: preflight });
    const record = await beginBacktestSandbox(sandboxPath, preflight, { pineId: plan.pineId, pineVersion: plan.pineVersion });
    let execution: Awaited<ReturnType<TradingView["sweepStrategyInputs"]>> | null = null;
    let executionError: string | null = null;
    let verificationError: string | null = null;
    let cleared = false;
    try { execution = await tv.sweepStrategyInputs({ ...plan, sandbox: preflight }); }
    catch (err) { executionError = redactSecrets(err instanceof Error ? err.message : String(err)); }
    if (execution?.started === false) {
      // The page returned before requesting its temporary strategy, so this run changed nothing that needs recovery.
      try {
        await record.clear();
        cleared = true;
      } catch (err) { verificationError = redactSecrets(err instanceof Error ? err.message : String(err)); }
    } else if (execution?.chartRestored === true) {
      try {
        const after = await tv.captureBacktestSandbox(target);
        if (after.state !== preflight.state) throw new Error("backtest sandbox final readback differs from the original state");
        await record.clear();
        cleared = true;
      } catch (err) { verificationError = redactSecrets(err instanceof Error ? err.message : String(err)); }
    }
    return {
      status: cleared && execution?.status === "complete" ? "complete" as const : "held" as const,
      chartRestored: cleared,
      studyId: execution?.studyId ?? null,
      error: executionError ?? execution?.error ?? null,
      cleanupError: execution?.cleanupError ?? (execution === null ? "page execution did not return cleanup evidence" : null),
      recovery: { runId: record.runId, pending: !cleared, verificationError, ...(cleared ? {} : { path: record.recordPath }) },
      resolvedInputs: execution?.resolvedInputs ?? [],
      results: cleared && execution ? execution.results : plan.cases.map(({ label }) => ({ label, status: "held", report: null })),
    };
  }
  let fixedPineEvidence: StrategyPineIdentity | undefined;
  let pineIdentityReadInFlight = false;
  async function readStrategyCorrelationRegime(
    input: z.infer<typeof STRATEGY_CORRELATION_REGIME_SCHEMA>,
    primaryChart: { index: number; symbol: string; timeframe: string },
  ) {
    if (input.reference_chart_index === primaryChart.index) {
      throw new Error("correlation reference chart index must differ from the strategy chart index");
    }
    const context = await tv.getChartContext();
    const referenceChart = context.charts.find((chart) => chart.index === input.reference_chart_index);
    if (!referenceChart || referenceChart.symbol.toUpperCase() !== input.expected_reference_symbol.toUpperCase() ||
        normalizeResolution(referenceChart.resolution) !== normalizeResolution(primaryChart.timeframe)) {
      throw new Error("correlation reference chart does not match the requested symbol and timeframe");
    }
    const definition = {
      referenceChartIndex: input.reference_chart_index,
      referenceSymbol: input.expected_reference_symbol.toUpperCase(),
      count: input.count ?? 1_000,
      window: input.window ?? 20,
      strongThreshold: input.strong_threshold ?? 0.7,
      neutralThreshold: input.neutral_threshold ?? 0.2,
      maximumAgeBars: input.max_age_bars ?? 3,
    };
    const [primary, reference] = await Promise.all([
      tv.getOhlcv(definition.count, primaryChart.index), tv.getOhlcv(definition.count, input.reference_chart_index),
    ]);
    if (primary.symbol.toUpperCase() !== primaryChart.symbol.toUpperCase() ||
        reference.symbol.toUpperCase() !== definition.referenceSymbol ||
        normalizeResolution(primary.resolution) !== normalizeResolution(primaryChart.timeframe) ||
        normalizeResolution(reference.resolution) !== normalizeResolution(primaryChart.timeframe)) {
      throw new Error("correlation OHLC evidence does not match the bound strategy and reference charts");
    }
    const correlation = computeCorrelationRegimes({ primaryBars: primary.bars, referenceBars: reference.bars,
      timeframe: primary.resolution, window: definition.window, strongThreshold: definition.strongThreshold,
      neutralThreshold: definition.neutralThreshold });
    return { definition, correlation };
  }
  const server = new McpServer({
    name: "tradingview-mcp",
    version: SERVER_VERSION,
  });

  type ExperimentVariant = {
    pineId: string;
    inputs: Array<{ id: string; value: string | number | boolean }>;
  };

  const chartFingerprintAt = (context: Awaited<ReturnType<typeof tv.getChartContext>>, index: number) => {
    const chart = context.charts.find((item) => item.index === index);
    if (!chart) throw new Error(`chart ${index} is missing from chart context`);
    return {
      index: chart.index,
      symbol: chart.symbol,
      timeframe: chart.resolution,
      studies: [...chart.studies]
        .map((study) => ({ id: study.id, name: study.name }))
        .sort((left, right) => left.id.localeCompare(right.id)),
    };
  };
  const chartFingerprint = (context: Awaited<ReturnType<typeof tv.getChartContext>>) => {
    if (context.activeChartIndex === null) throw new Error("active chart is missing from chart context");
    return chartFingerprintAt(context, context.activeChartIndex);
  };

  const collectExperimentVariant = async (
    variant: ExperimentVariant,
    expectedVersion: string,
    expectedChart?: { symbol: string; timeframe: string },
    strict?: { chartIndex: number; from: string; to: string; symbol: string; resolution: string },
  ): Promise<{
    evidence: { report: StrategyReport; ledger: StrategyTradeLedger } | null;
    error: string | null;
    cleanupError: string | null;
  }> => {
    let studyId: string | null = null;
    let evidence: { report: StrategyReport; ledger: StrategyTradeLedger } | null = null;
    let error: string | null = null;
    let cleanupError: string | null = null;
    try {
      const started = await tv.runBacktest({
        pineId: variant.pineId,
        tradesLimit: 1,
        keepOnChart: true,
        ...(strict ? {
          pineVersion: expectedVersion, chartIndex: strict.chartIndex,
          expectedChart: { symbol: strict.symbol, resolution: strict.resolution },
        } : {}),
      });
      studyId = started.studyId;
      if (!studyId) throw new Error("temporary strategy did not return its study id");
      if (variant.inputs.length > 0) {
        const applied = await tv.setIndicatorInput(studyId, variant.inputs, strict ? { chartIndex: strict.chartIndex } : undefined);
        if (applied.settled === false) {
          throw new Error(applied.warning ?? "strategy input recalculation did not settle");
        }
        const appliedById = new Map(applied.applied.map((input) => [input.id, input.value]));
        for (const requested of variant.inputs) {
          if (!appliedById.has(requested.id) || !Object.is(appliedById.get(requested.id), requested.value)) {
            throw new Error(`strategy input ${requested.id} did not match its requested value after apply`);
          }
        }
      }
      const binding = strict ? { chartIndex: strict.chartIndex, expectedStudyId: studyId } : {};
      const report = await tv.getStrategyReport({ tradesLimit: 1, ...binding });
      const first = await tv.getStrategyTradeLedger({ offset: 0, limit: 500, ...binding });
      const trades = [...first.trades];
      let nextOffset = first.nextOffset;
      while (nextOffset !== null) {
        const page = await tv.getStrategyTradeLedger({
          offset: nextOffset,
          limit: 500,
          expectedLedgerId: first.ledgerId,
          ...binding,
        });
        if (strict && (page.offset !== nextOffset || page.trades.length === 0 ||
            (page.nextOffset !== null && (page.nextOffset !== nextOffset + page.trades.length ||
              page.nextOffset >= first.availableTrades)))) {
          throw new Error("strategy trade ledger pagination did not advance");
        }
        trades.push(...page.trades);
        nextOffset = page.nextOffset;
      }
      const ledger: StrategyTradeLedger = {
        ...first,
        offset: 0,
        limit: trades.length,
        returned: trades.length,
        nextOffset: null,
        complete: true,
        trades,
      };
      if (ledger.pineId !== variant.pineId) {
        throw new Error(`active strategy attribution changed: expected ${variant.pineId}, found ${ledger.pineId}`);
      }
      if (ledger.pineVersion !== expectedVersion) {
        throw new Error(
          `strategy version changed during experiment: expected ${expectedVersion}, found ${ledger.pineVersion}`,
        );
      }
      if (expectedChart && !ledger.symbol) {
        throw new Error(`strategy ledger symbol is unavailable; expected ${expectedChart.symbol}`);
      }
      if (expectedChart && ledger.symbol!.toUpperCase() !== expectedChart.symbol.toUpperCase()) {
        throw new Error(
          `strategy ledger symbol changed: expected ${expectedChart.symbol}, found ${ledger.symbol}`,
        );
      }
      if (expectedChart && !ledger.timeframe) {
        throw new Error(`strategy ledger timeframe is unavailable; expected ${expectedChart.timeframe}`);
      }
      if (expectedChart &&
        normalizeResolution(ledger.timeframe!) !== normalizeResolution(expectedChart.timeframe)) {
        throw new Error(
          `strategy ledger timeframe changed: expected ${expectedChart.timeframe}, found ${ledger.timeframe}`,
        );
      }
      if (strict) {
        const expectedRange = { from: strict.from, to: strict.to };
        if (JSON.stringify(report.dateRange) !== JSON.stringify(expectedRange) ||
            JSON.stringify(ledger.dateRange) !== JSON.stringify(expectedRange)) {
          throw new Error("effective report period does not match the fixed period");
        }
        if (ledger.studyId !== studyId || ledger.countMatchesSummary !== true ||
            trades.length !== ledger.availableTrades || ledger.qualityIssues.length > 0 ||
            report.totalTrades !== ledger.totalTrades || report.currency !== ledger.currency ||
            report.initialCapital !== ledger.initialCapital ||
            Object.entries(ledger.summary).some(([key, value]) => !Object.is(report.summary[key], value))) {
          throw new Error("strategy report or complete ledger identity could not be verified");
        }
        if (new Set(ledger.inputs.map(input => input.id)).size !== ledger.inputs.length ||
            variant.inputs.some(requested =>
              !ledger.inputs.some(input => input.id === requested.id && Object.is(input.value, requested.value)))) {
          throw new Error("fixed-period ledger inputs do not match the applied inputs");
        }
        await tv.getStrategyTradeLedger({ limit: 1, expectedLedgerId: ledger.ledgerId, ...binding });
        if (JSON.stringify(await tv.getStrategyReport({ tradesLimit: 1, ...binding })) !== JSON.stringify(report)) {
          throw new Error("strategy report changed during ledger collection");
        }
      }
      evidence = { report, ledger };
    } catch (err) {
      error = redactSecrets(err instanceof Error ? err.message : String(err));
    } finally {
      if (studyId) {
        try {
          await tv.removePineFromChart(variant.pineId, studyId, strict?.chartIndex);
        } catch (err) {
          cleanupError = redactSecrets(err instanceof Error ? err.message : String(err));
        }
      }
    }
    return { evidence, error, cleanupError };
  };

  server.registerTool(
    "get_chart_screenshot",
    {
      description:
        "Capture a screenshot of the TradingView desktop app for visual analysis. By " +
        "default the whole window (all charts, drawings, watchlist); pass chart_index to " +
        "capture just one chart of a multi-chart layout at full resolution.",
      inputSchema: {
        format: z
          .enum(["png", "jpeg"])
          .optional()
          .describe("Image format. jpeg is smaller; png is sharper. Default: jpeg"),
        chart_index: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Capture only this chart (index from get_chart_context). Default: whole window"),
      },
    },
    async ({ format, chart_index }) =>
      chartOperations.run(async () => {
        try {
        const fmt = format ?? "jpeg";
        let clip;
        if (chart_index !== undefined) {
          const r = await tv.getChartRect(chart_index);
          clip = {
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
            scale: r.devicePixelRatio,
          };
        }
        const data = await cdp.screenshot(fmt, undefined, clip);
        return {
          content: [{ type: "image" as const, data, mimeType: `image/${fmt}` }],
        };
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "get_chart_context",
    {
      description:
        "Get the current TradingView layout state: every chart's symbol, timeframe and " +
        "active indicators as {id, name} (the id is what get_indicator_* tools accept as " +
        "study_id), plus which chart is active. Call this first to know what the user is " +
        "looking at.",
      inputSchema: {},
    },
    async () =>
      chartOperations.run(async () => {
        try {
          return jsonResult(await tv.getChartContext());
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "get_replay_status",
    {
      description:
        "Read the current TradingView Bar Replay state, active chart binding, historical " +
        "cursor time, and replay resolution. This is read-only and never starts, advances, " +
        "or stops replay trading.",
      inputSchema: {},
    },
    async () => chartOperations.run(async () => {
      try {
        return jsonResult(await tv.getReplayStatus());
      } catch (err) {
        return errorResult(err);
      }
    }),
  );

  server.registerTool(
    "start_chart_replay",
    {
      description:
        "Preview or start TradingView Bar Replay on the active chart at one historical " +
        "instant. expected_symbol and expected_timeframe are checked immediately before " +
        "the write. confirm=true is required. Replay Trading orders and autoplay are never used.",
      inputSchema: {
        chart_index: z.number().int().nonnegative().optional(),
        start_at: z.string().datetime({ offset: true }),
        expected_symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.string().regex(/^[A-Za-z0-9]{1,8}$/),
        confirm: z.boolean().optional().describe("Must be true to enter Bar Replay. Default: false"),
      },
    },
    async ({ start_at, expected_symbol, expected_timeframe, chart_index, confirm }) =>
      chartOperations.run(async () => {
        try {
          const startMs = Date.parse(start_at);
          if (startMs >= Date.now()) throw new Error("start_at must be in the past");
          const [status, context] = await Promise.all([tv.getReplayStatus(), tv.getChartContext()]);
          const activeIndex = context.activeChartIndex;
          const activeChart = activeIndex === null
            ? undefined
            : context.charts.find((chart) => chart.index === activeIndex);
          if (!activeChart) throw new Error("no active chart is available for Bar Replay");
          if (chart_index !== undefined && activeChart.index !== chart_index) {
            throw new Error("requested Replay chart is not active");
          }
          if (activeChart.symbol.toUpperCase() !== expected_symbol.toUpperCase()) {
            throw new Error(`active chart symbol ${activeChart.symbol} does not match expected_symbol ${expected_symbol}`);
          }
          if (normalizeResolution(activeChart.resolution) !== normalizeResolution(expected_timeframe)) {
            throw new Error(
              `active chart timeframe ${activeChart.resolution} does not match expected_timeframe ${expected_timeframe}`,
            );
          }
          if (!status.available) throw new Error("Bar Replay is unavailable for the active chart");
          if (status.started || status.toolbarVisible) {
            throw new Error("Bar Replay is already active; stop it before starting another session");
          }
          const preview = {
            action: "start_chart_replay",
            startAt: new Date(startMs).toISOString(),
            activeChart: { index: activeIndex, symbol: activeChart.symbol, resolution: activeChart.resolution },
            effects: [
              "The chart display moves to historical data and remains there until replay is stopped.",
              "Server-side alerts, trading orders, and quote lists remain tied to real-time data.",
            ],
            excludedCapabilities: ["autoplay", "buy", "sell", "close_position", "replay_trading"],
          };
          if (confirm !== true) return jsonResult({ dryRun: true, preview });
          return jsonResult({
            dryRun: false,
            preview,
            result: await tv.startReplay({
              startAt: start_at,
              expectedSymbol: expected_symbol,
              expectedResolution: expected_timeframe,
              chartIndex: activeChart.index,
            }),
          });
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "step_chart_replay",
    {
      description:
        "Advance an already started, paused TradingView Bar Replay by 1-100 bars. Each " +
        "step is read back and must advance the replay cursor. Autoplay and Replay Trading " +
        "orders are not supported.",
      inputSchema: {
        steps: z.number().int().min(1).max(100).optional().describe("Bars to advance. Default: 1"),
      },
    },
    async ({ steps }) => chartOperations.run(async () => {
      try {
        return jsonResult(await tv.stepReplay(steps ?? 1));
      } catch (err) {
        return errorResult(err);
      }
    }),
  );

  server.registerTool(
    "stop_chart_replay",
    {
      description:
        "Preview or stop TradingView Bar Replay and return the chart to real-time mode. " +
        "confirm=true is required when replay or its toolbar is active.",
      inputSchema: {
        confirm: z.boolean().optional().describe("Must be true to leave Bar Replay. Default: false"),
      },
    },
    async ({ confirm }) => chartOperations.run(async () => {
      try {
        const status = await tv.getReplayStatus();
        const preview = {
          action: "stop_chart_replay",
          active: status.started || status.toolbarVisible,
          currentTime: status.currentTimeIso,
          activeChart: status.activeChart,
        };
        if (confirm !== true) return jsonResult({ dryRun: true, preview });
        return jsonResult({ dryRun: false, preview, result: await tv.stopReplay() });
      } catch (err) {
        return errorResult(err);
      }
    }),
  );

  server.registerTool(
    "get_ohlcv",
    {
      description:
        "Get OHLCV candle data (time, open, high, low, close, volume) currently loaded in a " +
        "TradingView chart. Time is a unix timestamp in seconds.",
      inputSchema: {
        count: z
          .number()
          .int()
          .min(1)
          .max(5000)
          .optional()
          .describe("Number of most recent bars to return. Default: 100"),
        chart_index: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Chart index in a multi-chart layout. Default: the active chart"),
      },
    },
    async ({ count, chart_index }) =>
      chartOperations.run(async () => {
        try {
          return jsonResult(await tv.getOhlcv(count ?? 100, chart_index));
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  const PRIMITIVE_EVENT_CONDITION_SCHEMA = z.discriminatedUnion("type", [
    z.object({
      type: z.literal("session_auction"),
      timezone: z.string().min(1).max(64),
      range_start: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
      range_end: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
      auction_end: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
      acceptance_closes: z.number().int().min(1).max(4).optional(),
      failure_within_bars: z.number().int().min(0).max(4).optional(),
      minimum_range_coverage: z.number().finite().gt(0).max(1).optional(),
    }),
    z.object({
      type: z.literal("session_exhaustion_handoff"),
      timezone: z.string().min(1).max(64),
      prior_sessions: z.array(z.object({
        session_id: z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/),
        start: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
        end: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
      })).min(1).max(4),
      handoff_start: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
      handoff_end: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
      prior_direction: z.enum(["range_break", "session_return", "close_location"]),
      direction_minimum_return_bps: z.number().finite().min(0).max(10_000).optional(),
      close_location_threshold: z.number().finite().min(0.5).lt(1).optional(),
      handoff_window_bars: z.number().int().min(1).max(24).optional(),
      signal_timing: z.enum(["window_close", "first_reversal"]).optional()
        .describe("Reference timing after a no-extension handoff window: window_close (default) or first_reversal"),
      forward_update_threshold_bps: z.number().finite().min(0).max(10_000).optional(),
      require_range_reentry: z.boolean().optional(),
      require_opposite_body: z.boolean().optional(),
      minimum_prior_coverage: z.number().finite().gt(0).max(1).optional(),
    }),
    z.object({
      type: z.literal("event_aftershock_retest"),
      events: z.array(z.object({
        event_id: z.string().regex(/^[A-Za-z0-9_.:-]{1,120}$/),
        occurred_at: CANONICAL_ISO_TIMESTAMP_SCHEMA,
      })).min(1).max(200),
      initial_range_bars: z.number().int().min(1).max(24).optional(),
      breakout_within_bars: z.number().int().min(1).max(96).optional(),
      retest_within_bars: z.number().int().min(1).max(96).optional(),
      same_timestamp_policy: z.enum(["represent_first", "reject"]).optional()
        .describe("Policy when multiple event timestamps are identical. Default: represent_first"),
      overlap_policy: z.literal("exclude_later_event").optional()
        .describe("Exclude later event timestamps whose maximum evaluation window overlaps an earlier event. Default: exclude_later_event"),
      require_retest_close_outside: z.boolean().optional(),
      minimum_initial_range_coverage: z.number().finite().gt(0).max(1).optional(),
    }),
    z.object({
      type: z.literal("failed_breakout"),
      timezone: z.string().min(1).max(64),
      range_start: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
      range_end: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
      failure_end: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
      confirmation_bars: z.number().int().min(0).max(4).optional(),
      minimum_range_coverage: z.number().finite().gt(0).max(1).optional(),
    }),
    z.object({
      type: z.literal("fair_value_gap_retest"),
      minimum_gap_bps: z.number().finite().gt(0).max(1000).optional(),
      retest_within_bars: z.number().int().min(1).max(96).optional(),
      min_impulse_body_ratio: z.number().finite().min(0).max(1).optional(),
      require_boundary_hold: z.boolean().optional(),
      overlap_policy: z.enum(["exclude_later_event", "allow_overlapping_windows"]).optional()
        .describe("Whether later FVG signals whose maximum outcome window overlaps an earlier selected signal are excluded. Default: allow_overlapping_windows"),
      direction: z.enum(["bullish", "bearish"]).optional()
        .describe("Optional single FVG direction included in primary aggregates"),
      signal_from: CANONICAL_ISO_TIMESTAMP_SCHEMA.optional()
        .describe("Inclusive signal timestamp for prospective evidence"),
      signal_to: CANONICAL_ISO_TIMESTAMP_SCHEMA.optional()
        .describe("Exclusive signal timestamp for a frozen evaluation window"),
      regime_filter: z.object({
        directional: z.enum(["trend_up", "trend_down", "range", "transition"]),
        volatility: z.enum(["low", "normal", "high"]).optional(),
      }).optional()
        .describe("Optional single point-in-time regime included in primary aggregates; requires top-level regime"),
    }),
  ]);

  server.registerTool(
    "run_event_study_falsification_audit",
    {
      description:
        "Calibrate one frozen FVG-retest, session-auction or event-aftershock event-study decision rule against deterministic, " +
        "predictability-free synthetic OHLC. It runs each selected null model separately and returns the " +
        "candidate rate over the evaluated replications, Wilson interval, seed range, failures, and the seeds left out as not " +
        "evaluable (a study that is not complete, or too few events at the candidate branch and horizon or in a fold); with " +
        "none evaluated the rate is null. A candidate requires a global mean " +
        "confidence interval wholly above zero plus positive evidence in every synthetic fold. It does not " +
        "read or change TradingView, record a journal entry, rank variants, or establish profitability.",
      inputSchema: {
        study: z.discriminatedUnion("type", [
          z.object({
            type: z.literal("fvg_retest"),
            timeframe: z.string().regex(/^[1-9]\d*$/),
            minimum_gap_bps: z.number().finite().gt(0).max(1000),
            retest_within_bars: z.number().int().min(1).max(96),
            min_impulse_body_ratio: z.number().finite().min(0).max(1),
            require_boundary_hold: z.boolean(),
            overlap_policy: z.enum(["exclude_later_event", "allow_overlapping_windows"]).optional(),
            direction: z.enum(["bullish", "bearish"]),
            horizons: z.array(z.number().int().min(1).max(96)).min(1).max(8),
            candidate_horizon: z.number().int().min(1).max(96),
            target_return_bps: z.number().finite().gt(0).max(1000),
            minimum_events: z.number().int().min(2).max(5000),
            minimum_fold_events: z.number().int().min(1).max(5000).optional(),
            folds: z.number().int().min(2).max(12).optional(),
            confidence_level: z.union([z.literal(0.9), z.literal(0.95), z.literal(0.99)]).optional(),
            configuration_trials: z.number().int().min(1).max(100_000),
          }),
          z.object({
            type: z.literal("session_auction"),
            timeframe: z.string().regex(/^[1-9]\d*$/),
            timezone: z.string().min(1).max(100),
            range_start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
            range_end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
            auction_end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
            acceptance_closes: z.number().int().min(1).max(4),
            failure_within_bars: z.number().int().min(0).max(4),
            minimum_range_coverage: z.number().finite().gt(0).max(1),
            candidate_branch: z.enum(["accepted_up", "accepted_down", "failed_up", "failed_down"]),
            horizons: z.array(z.number().int().min(1).max(96)).min(1).max(8),
            candidate_horizon: z.number().int().min(1).max(96),
            target_return_bps: z.number().finite().gt(0).max(1000),
            minimum_events: z.number().int().min(2).max(5000),
            minimum_fold_events: z.number().int().min(1).max(5000).optional(),
            folds: z.number().int().min(2).max(12).optional(),
            confidence_level: z.union([z.literal(0.9), z.literal(0.95), z.literal(0.99)]).optional(),
            configuration_trials: z.number().int().min(1).max(100_000),
          }),
          z.object({
            type: z.literal("event_aftershock_retest"),
            timeframe: z.string().regex(/^[1-9]\d*$/),
            initial_range_bars: z.number().int().min(1).max(24),
            breakout_within_bars: z.number().int().min(1).max(96),
            retest_within_bars: z.number().int().min(1).max(96),
            require_retest_close_outside: z.boolean(),
            minimum_initial_range_coverage: z.number().finite().gt(0).max(1),
            candidate_branch: z.enum(["retest_up", "retest_down"]),
            horizons: z.array(z.number().int().min(1).max(96)).min(1).max(8),
            candidate_horizon: z.number().int().min(1).max(96),
            target_return_bps: z.number().finite().gt(0).max(1000),
            minimum_events: z.number().int().min(2).max(5000),
            minimum_fold_events: z.number().int().min(1).max(5000).optional(),
            folds: z.number().int().min(2).max(12).optional(),
            event_first_bar: z.number().int().min(0).max(50_000),
            event_every_bars: z.number().int().min(1).max(50_000),
            maximum_synthetic_events: z.number().int().min(1).max(200),
            confidence_level: z.union([z.literal(0.9), z.literal(0.95), z.literal(0.99)]).optional(),
            configuration_trials: z.number().int().min(1).max(100_000),
          }),
        ]),
        models: z.array(z.enum(["white_noise", "regime_switching_volatility", "bid_ask_bounce"])).min(1).max(3).optional()
          .describe("Separate null-model runs. Default: all three; model rates are never pooled"),
        replications: z.number().int().min(1).max(2000).optional().describe("Per-model independent replicas. Default: 400"),
        first_seed: z.number().int().min(0).max(0xffffffff).optional(),
        bars: z.number().int().min(100).max(50_000).optional().describe("Synthetic closed bars per replica. Default: 5000"),
        volatility: z.number().finite().gt(0).max(0.5).optional(),
        nominal_alpha: z.number().finite().gt(0).lt(1).optional().describe("Reference candidate rate. Default: 0.05"),
      },
    },
    async ({ study, models, replications, first_seed, bars, volatility, nominal_alpha }) => {
      try {
        const common = {
          models,
          replications,
          firstSeed: first_seed,
          bars,
          volatility,
          nominalAlpha: nominal_alpha,
        };
        const result = study.type === "fvg_retest"
          ? runStandardEventStudyFalsificationAudit({
            ...common,
            study: { type: "fvg_retest", definition: {
              symbol: "SYNTH:FVG_RETEST", timeframe: study.timeframe,
              minimumGapBps: study.minimum_gap_bps, retestWithinBars: study.retest_within_bars,
              minImpulseBodyRatio: study.min_impulse_body_ratio, requireBoundaryHold: study.require_boundary_hold,
              overlapPolicy: study.overlap_policy ?? "allow_overlapping_windows",
              horizons: study.horizons, targetReturnBps: study.target_return_bps,
              minimumEvents: study.minimum_events, eventLimit: 0,
              confidenceLevel: study.confidence_level ?? 0.95, configurationTrials: study.configuration_trials,
              regime: null, branchFilter: study.direction,
            } },
            candidate: {
              branch: `fvg_retest_${study.direction}`, horizon: study.candidate_horizon,
              minimumEvents: study.minimum_events, minimumFoldEvents: study.minimum_fold_events ?? 1, folds: study.folds,
            },
          })
          : study.type === "session_auction"
          ? runStandardEventStudyFalsificationAudit({
            ...common,
            study: { type: "session_auction", definition: {
              symbol: "SYNTH:SESSION_AUCTION", timeframe: study.timeframe, timezone: study.timezone,
              rangeStart: study.range_start, rangeEnd: study.range_end, auctionEnd: study.auction_end,
              acceptanceCloses: study.acceptance_closes, failureWithinBars: study.failure_within_bars,
              minimumRangeCoverage: study.minimum_range_coverage, horizons: study.horizons,
              targetReturnBps: study.target_return_bps, minimumEvents: study.minimum_events,
              eventLimit: 0, confidenceLevel: study.confidence_level ?? 0.95,
              configurationTrials: study.configuration_trials, regime: null,
            } },
            candidate: {
              branch: study.candidate_branch, horizon: study.candidate_horizon,
              minimumEvents: study.minimum_events, minimumFoldEvents: study.minimum_fold_events ?? 1, folds: study.folds,
            },
          })
          : runStandardEventStudyFalsificationAudit({
            ...common,
            study: { type: "event_aftershock_retest", definition: {
              symbol: "SYNTH:EVENT_AFTERSHOCK", timeframe: study.timeframe,
              initialRangeBars: study.initial_range_bars, breakoutWithinBars: study.breakout_within_bars,
              retestWithinBars: study.retest_within_bars, overlapPolicy: "exclude_later_event",
              requireRetestCloseOutside: study.require_retest_close_outside,
              minimumInitialRangeCoverage: study.minimum_initial_range_coverage,
              horizons: study.horizons, targetReturnBps: study.target_return_bps,
              minimumEvents: study.minimum_events, eventLimit: 0,
              confidenceLevel: study.confidence_level ?? 0.95, configurationTrials: study.configuration_trials,
              regime: null, sameTimestampPolicy: "represent_first",
            }, eventSchedule: {
              firstBar: study.event_first_bar, everyBars: study.event_every_bars,
              maximumEvents: study.maximum_synthetic_events,
            } },
            candidate: {
              branch: study.candidate_branch, horizon: study.candidate_horizon,
              minimumEvents: study.minimum_events, minimumFoldEvents: study.minimum_fold_events ?? 1, folds: study.folds,
            },
          });
        return jsonResult(result);
      } catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "run_market_event_study",
    {
      description:
        "Run a bounded, read-only market event study on closed OHLC bars from the active chart. " +
        "Condition session_auction classifies the first break of a prior local-session range as accepted " +
        "outside closes or a failed return inside. Condition session_exhaustion_handoff tests whether a " +
        "closed-bar prior-session direction fails to extend in an early handoff session and reverses; " +
        "its outcomes begin only after the configured handoff window has fully closed. " +
        "Condition event_aftershock_retest evaluates caller-supplied, canonical economic-event timestamps " +
        "through a post-event initial range, close breakout, and first boundary retest. " +
        "Condition failed_breakout evaluates a first sweep beyond a completed local-session range that closes " +
        "back inside it, with optional opposite-direction confirmation closes. " +
        "It returns directional forward returns, MFE, MAE, target timing, explicit exclusions, and " +
        "optional non-overlapping time folds with bounded mean and rate confidence intervals. The caller " +
        "can declare the number of configurations inspected; serial dependence and multiple testing are " +
        "not silently adjusted. An optional regime split joins each event only to a price/volatility label " +
        "whose bar closed before the signal bar began, and keeps sparse cells not evaluable. Signal-bar " +
        "close is an event reference, not an assumed fill. " +
        "It never ranks parameters, changes the chart, or places orders.",
      inputSchema: {
        expected_symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.string().regex(/^[1-9]\d*$/),
        count: z.number().int().min(100).max(30_000).optional()
          .describe("Most recent loaded bars to inspect. Default: 5000; up to 30,000 after explicit history loading"),
        condition: z.discriminatedUnion("type", [
          ...PRIMITIVE_EVENT_CONDITION_SCHEMA.options,
          z.object({
            type: z.literal("composite_condition"),
            operator: z.enum(["intersection", "filter_gate", "union", "negation", "sequence"]),
            conditions: z.array(PRIMITIVE_EVENT_CONDITION_SCHEMA).min(2).max(4),
            max_alignment_bars: z.number().int().min(0).max(24).optional(),
            sequence_window_bars: z.number().int().min(1).max(24).optional(),
            lookback_bars: z.number().int().min(0).max(48).optional(),
            lookahead_bars: z.number().int().min(0).max(48).optional(),
            require_same_direction: z.boolean().optional(),
            overlap_policy: z.literal("exclude_later_event").optional()
              .describe("Exclude later composite event timestamps whose evaluation window overlaps an earlier event. Default: exclude_later_event"),
            regime_gate: z.object({
              directional: z.array(z.enum(["trend_up", "trend_down", "range", "transition"])).optional(),
              volatility: z.array(z.enum(["low", "normal", "high"])).optional(),
            }).optional(),
          }),
        ]),
        horizons: z.array(z.number().int().min(1).max(96)).min(1).max(8),
        target_return_bps: z.number().finite().gt(0).max(1000),
        minimum_events: z.number().int().min(1).max(5000),
        confidence_level: z.union([z.literal(0.9), z.literal(0.95), z.literal(0.99)]).optional()
          .describe("Confidence level for normal-approximation mean and Wilson rate intervals. Default: 0.95"),
        configuration_trials: z.number().int().min(1).max(100_000).optional()
          .describe("Total related parameter/configuration trials inspected so far, including this one"),
        regime: z.object({
          trend_lookback: z.number().int().min(2).max(500).optional(),
          atr_lookback: z.number().int().min(2).max(250).optional(),
          volatility_baseline_lookback: z.number().int().min(5).max(1000).optional(),
          trend_efficiency_threshold: z.number().finite().min(0).max(1).optional(),
          range_efficiency_threshold: z.number().finite().min(0).max(1).optional(),
          directional_move_atr_threshold: z.number().finite().gt(0).max(100).optional(),
          high_volatility_ratio: z.number().finite().gt(1).max(100).optional(),
          low_volatility_ratio: z.number().finite().gt(0).lt(1).optional(),
          minimum_classified_bars: z.number().int().min(1).max(5000).optional(),
          minimum_group_events: z.number().int().min(1).max(5000).optional(),
          minimum_coverage_ratio: z.number().finite().gt(0).max(1).optional(),
          max_regime_age_bars: z.number().int().min(0).max(100).optional(),
        }).nullable().optional()
          .describe("Optional point-in-time price/volatility regime split using only bars closed before each signal bar"),
        folds: z.array(z.object({
          fold_id: z.string().regex(/^[\w.:-]{1,80}$/),
          from: CANONICAL_ISO_TIMESTAMP_SCHEMA,
          to: CANONICAL_ISO_TIMESTAMP_SCHEMA,
        })).max(12).optional(),
        journal: z.object({
          hypothesis_id: z.string().regex(/^[\w.:-]{1,80}$/),
          population: RESEARCH_POPULATION_SCHEMA,
          decision: z.enum(["adopted", "rejected", "inconclusive"]),
          note: z.string().max(500).optional(),
        }).optional(),
        event_limit: z.number().int().min(0).max(200).optional()
          .describe("Maximum per-event rows to return. Aggregate metrics always use all events. Default: 50"),
      },
    },
    async ({ expected_symbol, expected_timeframe, count, condition, horizons, target_return_bps,
      minimum_events, confidence_level, configuration_trials, regime, folds, journal, event_limit }) =>
      chartOperations.run(async () => {
      try {
        if (condition.type === "fair_value_gap_retest" && condition.regime_filter !== undefined &&
            (regime === null || regime === undefined)) {
          throw new Error("fair_value_gap_retest regime_filter requires top-level regime configuration");
        }
        const context = await tv.getChartContext();
        const activeIndex = context.activeChartIndex ?? 0;
        const chart = context.charts.find((item) => item.index === activeIndex);
        if (!chart) throw new Error(`active chart ${activeIndex} not found`);
        if (chart.symbol.toUpperCase() !== expected_symbol.toUpperCase()) {
          throw new Error(`active chart symbol changed: expected ${expected_symbol}, found ${chart.symbol}`);
        }
        if (normalizeResolution(chart.resolution) !== normalizeResolution(expected_timeframe)) {
          throw new Error(`active chart timeframe changed: expected ${expected_timeframe}, found ${chart.resolution}`);
        }
        const replay = await tv.getReplayStatus();
        if (replay.started || replay.toolbarVisible) throw new Error("market event study is blocked while Bar Replay is active");
        const history = await tv.getOhlcv(count ?? 5000, activeIndex);
        if (history.symbol.toUpperCase() !== expected_symbol.toUpperCase() ||
            normalizeResolution(history.resolution) !== normalizeResolution(expected_timeframe)) {
          throw new Error("OHLC evidence does not match the bound chart");
        }
        const common = {
          bars: history.bars,
          symbol: history.symbol,
          timeframe: history.resolution,
          horizons,
          targetReturnBps: target_return_bps,
          minimumEvents: minimum_events,
          confidenceLevel: confidence_level ?? 0.95,
          configurationTrials: configuration_trials ?? null,
          regime: regime === null || regime === undefined ? null : {
            trendLookback: regime.trend_lookback ?? 20,
            atrLookback: regime.atr_lookback ?? 14,
            volatilityBaselineLookback: regime.volatility_baseline_lookback ?? 50,
            trendEfficiencyThreshold: regime.trend_efficiency_threshold ?? 0.6,
            rangeEfficiencyThreshold: regime.range_efficiency_threshold ?? 0.25,
            directionalMoveAtrThreshold: regime.directional_move_atr_threshold ?? 2,
            highVolatilityRatio: regime.high_volatility_ratio ?? 1.5,
            lowVolatilityRatio: regime.low_volatility_ratio ?? 0.75,
            minimumClassifiedBars: regime.minimum_classified_bars ?? 100,
            minimumGroupEvents: regime.minimum_group_events ?? 10,
            minimumCoverageRatio: regime.minimum_coverage_ratio ?? 0.8,
            maxRegimeAgeBars: regime.max_regime_age_bars ?? 3,
          },
          folds: (folds ?? []).map((fold) => ({ foldId: fold.fold_id, from: fold.from, to: fold.to })),
          eventLimit: event_limit ?? 50,
        };
        const result = condition.type === "session_auction"
          ? runSessionAuctionStudy({
            ...common, timezone: condition.timezone, rangeStart: condition.range_start, rangeEnd: condition.range_end,
            auctionEnd: condition.auction_end, acceptanceCloses: condition.acceptance_closes ?? 2,
            failureWithinBars: condition.failure_within_bars ?? 2, minimumRangeCoverage: condition.minimum_range_coverage ?? 0.8,
          })
          : condition.type === "session_exhaustion_handoff"
          ? runSessionExhaustionHandoffStudy({
            ...common, timezone: condition.timezone,
            priorSessions: condition.prior_sessions.map((session) => ({ sessionId: session.session_id, start: session.start, end: session.end })),
            handoffStart: condition.handoff_start, handoffEnd: condition.handoff_end, priorDirection: condition.prior_direction,
            directionMinimumReturnBps: condition.direction_minimum_return_bps ?? 0,
            closeLocationThreshold: condition.close_location_threshold ?? 0.75,
            handoffWindowBars: condition.handoff_window_bars ?? 3,
            signalTiming: condition.signal_timing ?? "window_close",
            forwardUpdateThresholdBps: condition.forward_update_threshold_bps ?? 0,
            requireRangeReentry: condition.require_range_reentry ?? true,
            requireOppositeBody: condition.require_opposite_body ?? true,
            minimumPriorCoverage: condition.minimum_prior_coverage ?? 0.8,
          })
          : condition.type === "failed_breakout"
          ? runFailedBreakoutStudy({
            ...common, timezone: condition.timezone, rangeStart: condition.range_start, rangeEnd: condition.range_end,
            failureEnd: condition.failure_end, confirmationBars: condition.confirmation_bars ?? 1,
            minimumRangeCoverage: condition.minimum_range_coverage ?? 0.8,
          })
          : condition.type === "fair_value_gap_retest"
          ? runFvgRetestStudy({
            ...common,
            minimumGapBps: condition.minimum_gap_bps ?? 10,
            retestWithinBars: condition.retest_within_bars ?? 24,
            minImpulseBodyRatio: condition.min_impulse_body_ratio ?? 0.5,
            requireBoundaryHold: condition.require_boundary_hold ?? true,
            overlapPolicy: condition.overlap_policy ?? "allow_overlapping_windows",
            signalFrom: condition.signal_from ?? null,
            signalTo: condition.signal_to ?? null,
            branchFilter: condition.direction ?? null,
            regimeFilter: condition.regime_filter ?? null,
          })
          : condition.type === "composite_condition"
          ? runCompositeConditionStudy({
            ...common,
            operator: condition.operator,
            conditions: condition.conditions,
            maxAlignmentBars: condition.max_alignment_bars ?? 0,
            sequenceWindowBars: condition.sequence_window_bars,
            lookbackBars: condition.lookback_bars,
            lookaheadBars: condition.lookahead_bars,
            requireSameDirection: condition.require_same_direction ?? true,
            overlapPolicy: condition.overlap_policy ?? "exclude_later_event",
            regimeGate: condition.regime_gate ?? null,
          })
          : runEventAftershockRetestStudy({
            ...common,
            events: condition.events.map((event) => ({ eventId: event.event_id, occurredAt: event.occurred_at })),
            sameTimestampPolicy: condition.same_timestamp_policy ?? "represent_first",
            initialRangeBars: condition.initial_range_bars ?? 4,
            breakoutWithinBars: condition.breakout_within_bars ?? 16,
            retestWithinBars: condition.retest_within_bars ?? 16,
            overlapPolicy: condition.overlap_policy ?? "exclude_later_event",
            requireRetestCloseOutside: condition.require_retest_close_outside ?? true,
            minimumInitialRangeCoverage: condition.minimum_initial_range_coverage ?? 1,
          });
        const source = {
          chartIndex: activeIndex,
          requestedBars: count ?? 5000,
          returnedBars: history.bars.length,
          from: history.bars[0]?.timeIso ?? null,
          to: history.bars.at(-1)?.timeIso ?? null,
        };
        const definition = { condition, horizons, targetReturnBps: target_return_bps, minimumEvents: minimum_events,
          confidenceLevel: confidence_level ?? 0.95, configurationTrials: configuration_trials ?? null, regime: regime ?? null, folds: folds ?? [] };
        const definitionHash = `sha256:${createHash("sha256").update(JSON.stringify(definition), "utf8").digest("hex")}`;
        const studyId = `sha256:${createHash("sha256").update(JSON.stringify({
          methodologyVersion: result.methodologyVersion, symbol: result.symbol,
          timeframe: result.timeframe, definitionHash, source,
        }), "utf8").digest("hex")}`;
        const branchSummaries = Object.entries(result.byBranch as Record<string, { events: number; horizons: Record<string, { availableEvents: number; directionalReturn: { mean: number | null; median: number | null }; positiveRate: number | null; targetHitRate: number | null }> }>).flatMap(([branch, summary]) =>
          Object.entries(summary.horizons).map(([horizon, outcome]) => ({ branch, horizonBars: Number(horizon), events: outcome.availableEvents,
            meanDirectionalReturn: outcome.directionalReturn.mean, medianDirectionalReturn: outcome.directionalReturn.median,
            positiveRate: outcome.positiveRate, targetHitRate: outcome.targetHitRate })));
        let journalResult: unknown = null;
        if (journal) {
          try {
            const record: EventStudyRecord = { studyId, hypothesisId: journal.hypothesis_id, population: journal.population,
              methodologyVersion: result.methodologyVersion, symbol: result.symbol, timeframe: result.timeframe, conditionType: condition.type,
              definitionHash, source, sampleEvents: result.sample.events, minimumEvents: result.sample.minimumEvents,
              configurationTrials: configuration_trials ?? null, outcomes: branchSummaries,
              qualityIssues: result.qualityIssues, minimumEventsMet: result.sample.events >= result.sample.minimumEvents,
              decision: journal.decision, note: journal.note ?? "" };
            journalResult = await researchJournal.recordEventStudy(record);
          } catch (err) { journalResult = { recorded: false, error: err instanceof Error ? err.message : String(err) }; }
        }
        return jsonResult({
          ...result,
          conditionType: condition.type,
          studyId,
          definitionHash,
          source,
          ...(journal ? { journal: journalResult } : {}),
          limitations: [
            "This is an event study, not a fill, execution, or profitability simulation.",
            "Loaded chart history can be shorter than the requested count and differs by TradingView plan.",
            "MFE and MAE use bar extremes; intrabar ordering is unknown.",
            "Confidence intervals use asymptotic formulas and do not adjust for serial dependence or multiple testing.",
          ],
        });
      } catch (err) {
        return errorResult(err);
      }
    }),
  );

  server.registerTool(
    "get_dxy_context_gate_template",
    {
      description: "Return the fixed Pine Study template that reads confirmed DXY daily data with lookahead_off and exposes dxy_return_20 and dxy_gate plots. Read-only.",
      inputSchema: {},
    },
    async () => jsonResult({ name: DXY_CONTEXT_GATE_NAME, version: DXY_CONTEXT_GATE_VERSION, plots: { return20: DXY_CONTEXT_GATE_RETURN_PLOT, gate: DXY_CONTEXT_GATE_PLOT }, source: DXY_CONTEXT_GATE_SOURCE }),
  );

  server.registerTool(
    "run_yield_price_nonconfirmation_study",
    {
      description:
        "Run a bounded, read-only cross-asset event study over two exact TradingView charts, " +
        "with an optional third-chart OHLC regime or fixed DXY Pine gate on the target chart. " +
        "A driver impulse becomes usable only after its nominal bar close; the study then tests whether " +
        "the target fails to break in the expected direction and confirms an opposite structural close. " +
        "It uses an as-of join without forward-fill and returns forward return, MFE, MAE, target timing, " +
        "fold results, and explicit exclusions. Signal-bar close is an event reference, not an assumed fill. " +
        "It never changes charts, ranks parameters, or places orders.",
      inputSchema: {
        target_chart_index: z.number().int().min(0),
        driver_chart_index: z.number().int().min(0),
        context_regime: z.object({ chart_index: z.number().int().min(0), expected_symbol: SYMBOL_SCHEMA, expected_timeframe: z.string().regex(/^(?:[1-9]\d*|[1-9]\d*[SDW]|[SDW])$/i), lookback: z.number().int().min(1).max(250), minimum_return: z.number().finite(), max_age_bars: z.number().int().min(0).max(20) }).optional(),
        context_indicator: z.object({ study_id: z.string().regex(/^[\w$]{1,64}$/), gate_plot_id: z.string().min(1).max(80), max_age_bars: z.number().int().min(0).max(20), accepted_gate_value: z.union([z.literal(0), z.literal(1)]).optional().describe("Gate polarity to retain. Default: 1") }).optional(),
        expected_target_symbol: SYMBOL_SCHEMA,
        expected_driver_symbol: SYMBOL_SCHEMA,
        expected_target_timeframe: z.string().regex(/^(?:[1-9]\d*|[1-9]\d*[SDW]|[SDW])$/i),
        expected_driver_timeframe: z.string().regex(/^(?:[1-9]\d*|[1-9]\d*[SDW]|[SDW])$/i),
        count: z.number().int().min(100).max(5000).optional()
          .describe("Most recent loaded bars to inspect on each chart. Default: 5000"),
        relationship: z.enum(["direct", "inverse"]),
        driver_lookback: z.number().int().min(1).max(250),
        driver_change_threshold: z.number().finite().gt(0),
        price_breakout_lookback: z.number().int().min(2).max(500),
        nonconfirmation_bars: z.number().int().min(1).max(20),
        trigger_lookback: z.number().int().min(1).max(100),
        trigger_within_bars: z.number().int().min(1).max(20),
        max_driver_age_bars: z.number().int().min(0).max(20),
        horizons: z.array(z.number().int().min(1).max(250)).min(1).max(8)
          .describe("Observed-bar return horizons. Only horizon 1 can be statistically candidate-eligible."),
        target_return_bps: z.number().finite().gt(0).max(10_000),
        minimum_events: z.number().int().min(1).max(5000),
        signal_from: CANONICAL_ISO_TIMESTAMP_SCHEMA.optional()
          .describe("Inclusive signal-bar timestamp for a fixed forward collection window"),
        folds: z.array(z.object({
          fold_id: z.string().regex(/^[\w.:-]{1,80}$/),
          from: CANONICAL_ISO_TIMESTAMP_SCHEMA,
          to: CANONICAL_ISO_TIMESTAMP_SCHEMA,
        })).max(12).optional(),
        event_limit: z.number().int().min(0).max(200).optional()
          .describe("Maximum per-event rows to return. Aggregate metrics always use all events. Default: 50"),
        driver_lag_bars: z.number().int().min(0).max(20).optional()
          .describe("Lag offset in target bars after driver impulse close (default: 0)"),
        configuration_trials: z.number().int().min(1).max(1000).optional()
          .describe("Number of evaluated lead/lag and parameter trials for multiple testing reference (default: 1)"),
      },
    },
    async ({ target_chart_index, driver_chart_index, context_regime, context_indicator, expected_target_symbol, expected_driver_symbol,
      expected_target_timeframe, expected_driver_timeframe, count, relationship, driver_lookback,
      driver_change_threshold, price_breakout_lookback, nonconfirmation_bars, trigger_lookback,
      trigger_within_bars, max_driver_age_bars, horizons, target_return_bps, minimum_events, folds,
      event_limit, driver_lag_bars, configuration_trials, signal_from }) => chartOperations.run(async () => {
      try {
        if (context_regime && context_indicator) throw new Error("context_regime and context_indicator are mutually exclusive");
        if (target_chart_index === driver_chart_index || (context_regime && [target_chart_index, driver_chart_index].includes(context_regime.chart_index))) {
          throw new Error("target and driver must use different chart indexes");
        }
        const context = await tv.getChartContext();
        const targetChart = context.charts.find((chart) => chart.index === target_chart_index);
        const driverChart = context.charts.find((chart) => chart.index === driver_chart_index);
        const contextChart = context_regime ? context.charts.find((chart) => chart.index === context_regime.chart_index) : null;
        if (!targetChart) throw new Error(`target chart ${target_chart_index} not found`);
        if (!driverChart) throw new Error(`driver chart ${driver_chart_index} not found`);
        if (context_regime && !contextChart) throw new Error(`context chart ${context_regime.chart_index} not found`);
        if (targetChart.symbol.toUpperCase() !== expected_target_symbol.toUpperCase() ||
            normalizeResolution(targetChart.resolution) !== normalizeResolution(expected_target_timeframe)) {
          throw new Error("target chart does not match the expected symbol and timeframe");
        }
        if (driverChart.symbol.toUpperCase() !== expected_driver_symbol.toUpperCase() ||
            normalizeResolution(driverChart.resolution) !== normalizeResolution(expected_driver_timeframe)) {
          throw new Error("driver chart does not match the expected symbol and timeframe");
        }
        if (context_regime && (contextChart!.symbol.toUpperCase() !== context_regime.expected_symbol.toUpperCase() || normalizeResolution(contextChart!.resolution) !== normalizeResolution(context_regime.expected_timeframe))) throw new Error("context chart does not match the expected symbol and timeframe");
        const replay = await tv.getReplayStatus();
        if (replay.started || replay.toolbarVisible) {
          throw new Error("yield-price nonconfirmation study is blocked while Bar Replay is active");
        }
        const requestedBars = count ?? 5000;
        const [targetHistory, driverHistory, contextHistory, contextIndicatorValues] = await Promise.all([
          tv.getOhlcv(requestedBars, target_chart_index),
          tv.getOhlcv(requestedBars, driver_chart_index),
          context_regime ? tv.getOhlcv(requestedBars, context_regime.chart_index) : Promise.resolve(null),
          context_indicator ? tv.getIndicatorValues({ studyId: context_indicator.study_id,
            count: requestedBars, chartIndex: target_chart_index, includeAllPlots: true }) : Promise.resolve(null),
        ]);
        if (targetHistory.symbol.toUpperCase() !== expected_target_symbol.toUpperCase() ||
            normalizeResolution(targetHistory.resolution) !== normalizeResolution(expected_target_timeframe)) {
          throw new Error("target OHLC evidence does not match the bound chart");
        }
        if (driverHistory.symbol.toUpperCase() !== expected_driver_symbol.toUpperCase() ||
            normalizeResolution(driverHistory.resolution) !== normalizeResolution(expected_driver_timeframe)) {
          throw new Error("driver OHLC evidence does not match the bound chart");
        }
        if (context_regime && (!contextHistory || contextHistory.symbol.toUpperCase() !== context_regime.expected_symbol.toUpperCase() || normalizeResolution(contextHistory.resolution) !== normalizeResolution(context_regime.expected_timeframe))) throw new Error("context OHLC evidence does not match the bound chart");
        let normalizedContextIndicator: null | {
          observations: Array<{ time: number; timeIso: string; gate: 0 | 1 | null }>;
          studyId: string; plotId: string; timeframe: string; maxAgeBars: number; acceptedGateValue: 0 | 1;
        } = null;
        if (context_indicator) {
          const study = contextIndicatorValues?.find((item) => item.id === context_indicator.study_id);
          if (!study || study.name !== DXY_CONTEXT_GATE_NAME || study.hasError === true) {
            throw new Error("context indicator does not match the fixed DXY gate template");
          }
          const gatePlot = study.plots.find((plot) =>
            (plot.id === context_indicator.gate_plot_id || plot.title === context_indicator.gate_plot_id) &&
            plot.title === DXY_CONTEXT_GATE_PLOT);
          if (!gatePlot) throw new Error("context indicator dxy_gate plot not found");
          const observations = study.bars.map((bar) => {
            const raw = bar.values[gatePlot.id] ?? bar.values[gatePlot.title] ?? null;
            if (raw !== null && raw !== 0 && raw !== 1) throw new Error("context indicator dxy_gate must be 0, 1, or null");
            return { time: bar.time, timeIso: bar.timeIso, gate: raw as 0 | 1 | null };
          });
          normalizedContextIndicator = { observations, studyId: study.id, plotId: gatePlot.id,
            timeframe: targetHistory.resolution, maxAgeBars: context_indicator.max_age_bars,
            acceptedGateValue: context_indicator.accepted_gate_value ?? 1 };
        }
        const result = runYieldPriceNonconfirmationStudy({
          targetBars: targetHistory.bars,
          driverBars: driverHistory.bars,
          targetSymbol: targetHistory.symbol,
          driverSymbol: driverHistory.symbol,
          targetTimeframe: targetHistory.resolution,
          driverTimeframe: driverHistory.resolution,
          relationship,
          driverLookback: driver_lookback,
          driverLagBars: driver_lag_bars,
          configurationTrials: configuration_trials,
          driverChangeThreshold: driver_change_threshold,
          priceBreakoutLookback: price_breakout_lookback,
          nonconfirmationBars: nonconfirmation_bars,
          triggerLookback: trigger_lookback,
          triggerWithinBars: trigger_within_bars,
          maxDriverAgeBars: max_driver_age_bars,
          horizons,
          targetReturnBps: target_return_bps,
          minimumEvents: minimum_events,
          signalFrom: signal_from ?? null,
          folds: (folds ?? []).map((fold) => ({ foldId: fold.fold_id, from: fold.from, to: fold.to })),
          eventLimit: event_limit ?? 50,
          contextRegime: context_regime === undefined ? null : { bars: contextHistory!.bars, symbol: contextHistory!.symbol, timeframe: contextHistory!.resolution, lookback: context_regime.lookback, minimumReturn: context_regime.minimum_return, maxAgeBars: context_regime.max_age_bars },
          contextIndicator: normalizedContextIndicator,
        });
        return jsonResult({
          ...result,
          source: {
            requestedBars,
            target: {
              chartIndex: target_chart_index,
              returnedBars: targetHistory.bars.length,
              from: targetHistory.bars[0]?.timeIso ?? null,
              to: targetHistory.bars.at(-1)?.timeIso ?? null,
            },
            driver: {
              chartIndex: driver_chart_index,
              returnedBars: driverHistory.bars.length,
              from: driverHistory.bars[0]?.timeIso ?? null,
              to: driverHistory.bars.at(-1)?.timeIso ?? null,
            },
            ...(context_regime ? { context: { chartIndex: context_regime.chart_index, returnedBars: contextHistory!.bars.length, from: contextHistory!.bars[0]?.timeIso ?? null, to: contextHistory!.bars.at(-1)?.timeIso ?? null } } : {}),
            ...(context_indicator && normalizedContextIndicator ? { contextIndicator: { chartIndex: target_chart_index, studyId: normalizedContextIndicator.studyId, plotId: normalizedContextIndicator.plotId, returnedObservations: normalizedContextIndicator.observations.length, from: normalizedContextIndicator.observations[0]?.timeIso ?? null, to: normalizedContextIndicator.observations.at(-1)?.timeIso ?? null } } : {}),
          },
          limitations: [
            "This is an event study, not a fill, execution, or profitability simulation.",
            "The relationship and thresholds are caller-specified and are not optimized by this tool.",
            "Bar availability uses nominal timeframe duration, not exchange publication metadata.",
            "Loaded chart history can be shorter than requested and differs by TradingView plan.",
            "MFE and MAE use bar extremes; intrabar ordering is unknown.",
          ],
        });
      } catch (err) {
        return errorResult(err);
      }
    }),
  );

  server.registerTool(
    "run_feature_outcome_falsification_audit",
    {
      description:
        "Calibrate the frozen feature-outcome candidate gate against deterministic synthetic null OHLC. " +
        "A candidate must pass the horizon-one, non-overlapping Newey-West, Bonferroni, and fixed 1,000-replication empirical-null rule. " +
        "It does not read or change TradingView, record a journal entry, rank variants, or establish profitability.",
      inputSchema: {
        timeframe: z.string().regex(/^[1-9]\d*$/),
        features: z.array(z.enum([
          "atr_compression", "body_direction", "wick_imbalance", "directional_streak", "range_position", "gap_direction",
        ])).min(1).max(6),
        horizons: z.array(z.number().int().min(1).max(250)).min(1).max(8)
          .refine((values) => values.includes(1), "horizons must include 1 for the candidate rule"),
        minimum_observations: z.number().int().min(2).max(5000),
        minimum_effect_bps: z.literal(FEATURE_OUTCOME_CANDIDATE_MINIMUM_EFFECT_BPS),
        configuration_trials: z.number().int().min(1).max(100_000),
        confidence_level: z.union([z.literal(0.9), z.literal(0.95), z.literal(0.99)]).optional(),
        atr_lookback: z.number().int().min(2).max(250).optional(),
        atr_baseline_lookback: z.number().int().min(5).max(1000).optional(),
        range_lookback: z.number().int().min(2).max(500).optional(),
        streak_minimum_bars: z.number().int().min(1).max(100).optional(),
        body_ratio_threshold: z.number().finite().min(0).lt(1).optional(),
        wick_imbalance_threshold: z.number().finite().min(0).max(1).optional(),
        atr_compression_low_ratio: z.number().finite().gt(0).lt(1).optional(),
        atr_compression_high_ratio: z.number().finite().gt(1).optional(),
        range_position_lower: z.number().finite().gt(0).lt(0.5).optional(),
        range_position_upper: z.number().finite().gt(0.5).lt(1).optional(),
        gap_atr_threshold: z.number().finite().min(0).optional(),
        models: z.array(z.enum(["white_noise", "regime_switching_volatility", "bid_ask_bounce"])).min(1).max(3).optional(),
        replications: z.number().int().min(1).max(2000).optional(),
        first_seed: z.number().int().min(0).max(0xffffffff).optional(),
        bars: z.number().int().min(100).max(50_000).optional(),
        volatility: z.number().finite().gt(0).max(0.5).optional(),
        nominal_alpha: z.number().finite().gt(0).lt(1).optional(),
      },
    },
    async ({ timeframe, features, horizons, minimum_observations, minimum_effect_bps, configuration_trials, confidence_level,
      atr_lookback, atr_baseline_lookback, range_lookback, streak_minimum_bars, body_ratio_threshold,
      wick_imbalance_threshold, atr_compression_low_ratio, atr_compression_high_ratio, range_position_lower,
      range_position_upper, gap_atr_threshold, models, replications, first_seed, bars, volatility, nominal_alpha }) => {
      try {
        const common = {
          replications: replications ?? 400,
          firstSeed: first_seed,
          bars: bars ?? 5_000,
          timeframeMinutes: Number(timeframe),
          volatility,
          nominalAlpha: nominal_alpha ?? 0.05,
        };
        const study = {
          timeframe,
          features,
          selection: null,
          signalFrom: null,
          signalTo: null,
          atrLookback: atr_lookback ?? FEATURE_OUTCOME_CALIBRATED_STUDY.atrLookback,
          atrBaselineLookback: atr_baseline_lookback ?? FEATURE_OUTCOME_CALIBRATED_STUDY.atrBaselineLookback,
          rangeLookback: range_lookback ?? FEATURE_OUTCOME_CALIBRATED_STUDY.rangeLookback,
          streakMinimumBars: streak_minimum_bars ?? FEATURE_OUTCOME_CALIBRATED_STUDY.streakMinimumBars,
          bodyRatioThreshold: body_ratio_threshold ?? FEATURE_OUTCOME_CALIBRATED_STUDY.bodyRatioThreshold,
          wickImbalanceThreshold: wick_imbalance_threshold ?? FEATURE_OUTCOME_CALIBRATED_STUDY.wickImbalanceThreshold,
          atrCompressionLowRatio: atr_compression_low_ratio ?? FEATURE_OUTCOME_CALIBRATED_STUDY.atrCompressionLowRatio,
          atrCompressionHighRatio: atr_compression_high_ratio ?? FEATURE_OUTCOME_CALIBRATED_STUDY.atrCompressionHighRatio,
          rangePositionLower: range_position_lower ?? FEATURE_OUTCOME_CALIBRATED_STUDY.rangePositionLower,
          rangePositionUpper: range_position_upper ?? FEATURE_OUTCOME_CALIBRATED_STUDY.rangePositionUpper,
          gapAtrThreshold: gap_atr_threshold ?? FEATURE_OUTCOME_CALIBRATED_STUDY.gapAtrThreshold,
          horizons,
          minimumObservations: minimum_observations,
          minimumEffectBps: minimum_effect_bps,
          confidenceLevel: confidence_level ?? FEATURE_OUTCOME_CALIBRATED_STUDY.confidenceLevel,
          configurationTrials: configuration_trials,
          folds: [],
          regime: null,
          observationLimit: 0,
        };
        const selectedModels = models ?? ["white_noise", "regime_switching_volatility", "bid_ask_bounce"] as const;
        const runs = selectedModels.map((model) => runFeatureOutcomeFalsificationAudit({
          audit: { ...common, model },
          study,
        }));
        return jsonResult({
          schemaVersion: "1.0",
          methodologyVersion: "feature_outcome_falsification_audit_standard_v2",
          candidateRule: runs[0].candidateRule,
          runs,
          limitations: [
            "Rates are separate by null model and are never pooled.",
            "The audit calibrates the frozen candidate rule, not an unrecorded search outside configuration_trials.",
            "Each synthetic replication runs the candidate rule's fixed 1,000-replication empirical-null calibration; large audit runs are intentionally compute-intensive.",
          ],
        });
      } catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "run_lead_lag_falsification_audit",
    {
      description:
        "Calibrate the frozen lead-lag candidate rule against paired nulls. Factor variants carry contemporaneous " +
        "dependence but no lagged predictability; independent variants isolate marginal path effects. Every replication runs the rule's own circular-shift empirical " +
        "null after the default contract's fixed causal prior-20-return RMS scaling (runner v7; a draw too sparse to judge is left out of the rate). The result carries its fully resolved configuration and a hash of it, so a quoted rate can be " +
        "reproduced. It does not read or change TradingView and does not establish profitability.",
      inputSchema: {
        timeframe: z.string().regex(/^[1-9]\d*$/),
        max_lag_bars: z.number().int().min(1).max(50),
        minimum_observations: z.number().int().min(4).max(5000),
        configuration_trials: z.number().int().min(1).max(100_000),
        // The candidate rule requires stable fold signs, so it cannot be evaluated without folds.
        folds: z.array(z.object({
          fold_id: z.string().regex(/^[\w.:-]{1,80}$/),
          from: CANONICAL_ISO_TIMESTAMP_SCHEMA,
          to: CANONICAL_ISO_TIMESTAMP_SCHEMA,
        })).min(2).max(12),
        confidence_level: z.union([z.literal(0.9), z.literal(0.95), z.literal(0.99)]).optional(),
        replications: z.number().int().min(1).max(2000).optional(),
        first_seed: z.number().int().min(0).max(0xffffffff).optional(),
        bars: z.number().int().min(100).max(50_000).optional(),
        model: z.enum([
          "white_noise", "regime_switching_volatility", "bid_ask_bounce", "factor_null_pair",
          "factor_regime_switching_volatility_pair", "factor_bid_ask_bounce_pair",
        ]).optional(),
        return_standardization: z.enum(["causal_prior_20_rms", "none"]).optional()
          .describe("Default causal_prior_20_rms is the v7 runner (the v3 contract, with draws too sparse to evaluate left out of the rate). none is the invalidated legacy contract (v6, formerly v2) for reproduction only."),
        rho: z.number().finite().gt(-1).lt(1).optional(),
        nominal_alpha: z.number().finite().gt(0).lt(1).optional(),
      },
    },
    async ({ timeframe, max_lag_bars, minimum_observations, configuration_trials, folds, confidence_level,
      replications, first_seed, bars, model, return_standardization, rho, nominal_alpha }) => {
      try {
        const audit = runLeadLagFalsificationAudit({
          replications: replications ?? 400,
          firstSeed: first_seed,
          bars: bars ?? 5_000,
          model,
          returnStandardization: return_standardization,
          timeframeMinutes: Number(timeframe),
          nominalAlpha: nominal_alpha ?? 0.05,
          maxLagBars: max_lag_bars,
          minimumObservations: minimum_observations,
          confidenceLevel: confidence_level ?? 0.95,
          configurationTrials: configuration_trials,
          rho,
          folds: folds.map((fold) => ({ foldId: fold.fold_id, from: fold.from, to: fold.to })),
        });
        return jsonResult({
          schemaVersion: "1.0",
          // The standard name follows the runner, so every runner keeps its own name.
          methodologyVersion: audit.auditDefinition.runner.replace("lead_lag_falsification_audit_", "lead_lag_falsification_audit_standard_"),
          audit,
          limitations: [
            "This response reports one explicitly named paired null model; rates from different models must not be pooled.",
            "Factor variants preserve contemporaneous correlation; the clustered variant also shares the volatility state across legs.",
            "The statistical gate remains uncalibrated because its shared clustered-volatility rate, measured under runner v3, exceeds nominal alpha; public candidate eligibility stays disabled.",
            "Quote a rate only together with auditDefinition.inputHash; fold boundaries alone move an otherwise identical run.",
            "Each replication runs the candidate rule's own fixed circular-shift calibration, so large audits are intentionally compute-intensive.",
          ],
        });
      } catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "run_feature_outcome_power_audit",
    {
      description:
        "Measure how often the frozen feature-outcome candidate gate detects a predeclared signed next-bar " +
        "effect injected after one body-direction bucket. It is synthetic sensitivity evidence, not market alpha.",
      inputSchema: {
        timeframe: z.string().regex(/^[1-9]\d*$/),
        features: z.array(z.enum([
          "atr_compression", "body_direction", "wick_imbalance", "directional_streak", "range_position", "gap_direction",
        ])).min(1).max(6).refine((values) => values.includes("body_direction"),
          "features must include body_direction"),
        target_bucket: z.enum(["bullish_body", "bearish_body", "indecision"]),
        effect_bps: z.array(z.number().finite().min(-500).max(500).refine((value) => value !== 0,
          "effect bps must be non-zero")).min(1).max(6),
        horizons: z.array(z.number().int().min(1).max(250)).min(1).max(8)
          .refine((values) => values.includes(1), "horizons must include 1 for the candidate rule"),
        minimum_observations: z.number().int().min(2).max(5000),
        minimum_effect_bps: z.literal(FEATURE_OUTCOME_CANDIDATE_MINIMUM_EFFECT_BPS),
        configuration_trials: z.number().int().min(1).max(100_000),
        confidence_level: z.union([z.literal(0.9), z.literal(0.95), z.literal(0.99)]).optional(),
        atr_lookback: z.number().int().min(2).max(250).optional(),
        atr_baseline_lookback: z.number().int().min(5).max(1000).optional(),
        range_lookback: z.number().int().min(2).max(500).optional(),
        streak_minimum_bars: z.number().int().min(1).max(100).optional(),
        body_ratio_threshold: z.number().finite().min(0).lt(1).optional(),
        wick_imbalance_threshold: z.number().finite().min(0).max(1).optional(),
        atr_compression_low_ratio: z.number().finite().gt(0).lt(1).optional(),
        atr_compression_high_ratio: z.number().finite().gt(1).optional(),
        range_position_lower: z.number().finite().gt(0).lt(0.5).optional(),
        range_position_upper: z.number().finite().gt(0.5).lt(1).optional(),
        gap_atr_threshold: z.number().finite().min(0).optional(),
        models: z.array(z.enum(["white_noise", "regime_switching_volatility", "bid_ask_bounce"])).min(1).max(3).optional(),
        replications: z.number().int().min(1).max(2000).optional(),
        first_seed: z.number().int().min(0).max(0xffffffff).optional(),
        bars: z.number().int().min(100).max(50_000).optional(),
        volatility: z.number().finite().gt(0).max(0.5).optional(),
        nominal_alpha: z.number().finite().gt(0).lt(1).optional(),
      },
    },
    async ({ timeframe, features, target_bucket, effect_bps, horizons, minimum_observations,
      minimum_effect_bps, configuration_trials, confidence_level, atr_lookback, atr_baseline_lookback, range_lookback,
      streak_minimum_bars, body_ratio_threshold, wick_imbalance_threshold, atr_compression_low_ratio,
      atr_compression_high_ratio, range_position_lower, range_position_upper, gap_atr_threshold,
      models, replications, first_seed, bars, volatility, nominal_alpha }) => {
      try {
        const common = {
          replications: replications ?? 50,
          firstSeed: first_seed,
          bars: bars ?? 4_000,
          timeframeMinutes: Number(timeframe),
          volatility,
          nominalAlpha: nominal_alpha ?? 0.05,
        };
        const study = {
          timeframe,
          features,
          selection: null,
          signalFrom: null,
          signalTo: null,
          atrLookback: atr_lookback ?? FEATURE_OUTCOME_CALIBRATED_STUDY.atrLookback,
          atrBaselineLookback: atr_baseline_lookback ?? FEATURE_OUTCOME_CALIBRATED_STUDY.atrBaselineLookback,
          rangeLookback: range_lookback ?? FEATURE_OUTCOME_CALIBRATED_STUDY.rangeLookback,
          streakMinimumBars: streak_minimum_bars ?? FEATURE_OUTCOME_CALIBRATED_STUDY.streakMinimumBars,
          bodyRatioThreshold: body_ratio_threshold ?? FEATURE_OUTCOME_CALIBRATED_STUDY.bodyRatioThreshold,
          wickImbalanceThreshold: wick_imbalance_threshold ?? FEATURE_OUTCOME_CALIBRATED_STUDY.wickImbalanceThreshold,
          atrCompressionLowRatio: atr_compression_low_ratio ?? FEATURE_OUTCOME_CALIBRATED_STUDY.atrCompressionLowRatio,
          atrCompressionHighRatio: atr_compression_high_ratio ?? FEATURE_OUTCOME_CALIBRATED_STUDY.atrCompressionHighRatio,
          rangePositionLower: range_position_lower ?? FEATURE_OUTCOME_CALIBRATED_STUDY.rangePositionLower,
          rangePositionUpper: range_position_upper ?? FEATURE_OUTCOME_CALIBRATED_STUDY.rangePositionUpper,
          gapAtrThreshold: gap_atr_threshold ?? FEATURE_OUTCOME_CALIBRATED_STUDY.gapAtrThreshold,
          horizons,
          minimumObservations: minimum_observations,
          minimumEffectBps: minimum_effect_bps,
          confidenceLevel: confidence_level ?? FEATURE_OUTCOME_CALIBRATED_STUDY.confidenceLevel,
          configurationTrials: configuration_trials,
          folds: [],
          regime: null,
          observationLimit: 0,
        };
        const selectedModels = models ?? ["white_noise", "regime_switching_volatility", "bid_ask_bounce"] as const;
        const runs = selectedModels.flatMap((model) => effect_bps.map((effectBps) =>
          runFeatureOutcomePowerAudit({
            audit: { ...common, model },
            study,
            injection: { feature: "body_direction", bucket: target_bucket, effectBps },
          })));
        return jsonResult({
          schemaVersion: "1.0",
          methodologyVersion: "feature_outcome_power_audit_standard_v1",
          target: { feature: "body_direction", bucket: target_bucket },
          effectBps: effect_bps,
          models: selectedModels,
          runs,
          limitations: [
            "Detection rates and Wilson intervals remain separate by null model and injected effect size.",
            "The default is 50 replications because every draw runs a fixed 1,000-replication empirical-null calibration; use 200 explicitly for a final curve.",
            "This measures synthetic sensitivity for a frozen target, not real-market alpha or profitability.",
          ],
        });
      } catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "compute_feature_outcome_relationships",
    {
      description:
        "Measure point-in-time relationships between selected closed-bar price features and later observed " +
        "returns on one exact TradingView chart. It classifies ATR compression, candle body direction, wick " +
        "imbalance, directional streaks, range position, and opening gaps using only the signal bar and prior " +
        "OHLC. It returns bucketed forward-return, upside, downside, and fold distributions without optimizing " +
        "thresholds, changing the chart, or making a trade recommendation.",
      inputSchema: {
        expected_symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.string().regex(/^(?:[1-9]\d*|[1-9]\d*[SDW]|[SDW])$/i),
        count: z.number().int().min(100).max(5000).optional()
          .describe("Most recent loaded bars to inspect. Default: 5000"),
        features: z.array(z.enum([
          "atr_compression", "body_direction", "wick_imbalance", "directional_streak", "range_position", "gap_direction",
        ])).min(1).max(6).optional()
          .describe("Point-in-time features to classify. Default: all six"),
        feature_selection: z.object({
          feature: z.enum([
            "atr_compression", "body_direction", "wick_imbalance", "directional_streak", "range_position", "gap_direction",
          ]),
          bucket: z.string().regex(/^[a-z_]{1,80}$/),
        }).optional().describe("One preregistered feature bucket. Cannot be combined with features."),
        signal_from: CANONICAL_ISO_TIMESTAMP_SCHEMA.optional()
          .describe("Inclusive signal-bar timestamp for a fixed forward collection window"),
        signal_to: CANONICAL_ISO_TIMESTAMP_SCHEMA.optional()
          .describe("Exclusive signal-bar timestamp for a fixed forward collection window"),
        atr_lookback: z.number().int().min(2).max(250).optional(),
        atr_baseline_lookback: z.number().int().min(5).max(1000).optional(),
        range_lookback: z.number().int().min(2).max(500).optional(),
        streak_minimum_bars: z.number().int().min(1).max(100).optional(),
        body_ratio_threshold: z.number().finite().min(0).lt(1).optional(),
        wick_imbalance_threshold: z.number().finite().min(0).max(1).optional(),
        atr_compression_low_ratio: z.number().finite().gt(0).lt(1).optional(),
        atr_compression_high_ratio: z.number().finite().gt(1).optional(),
        range_position_lower: z.number().finite().gt(0).lt(0.5).optional(),
        range_position_upper: z.number().finite().gt(0.5).lt(1).optional(),
        gap_atr_threshold: z.number().finite().min(0).optional(),
        horizons: z.array(z.number().int().min(1).max(250)).min(1).max(8),
        minimum_observations: z.number().int().min(1).max(5000).optional(),
        confidence_level: z.union([z.literal(0.9), z.literal(0.95), z.literal(0.99)]).optional()
          .describe("Confidence level for normal-approximation mean and Wilson rate intervals. Default: 0.95"),
        folds: z.array(z.object({
          fold_id: z.string().regex(/^[\w.:-]{1,80}$/),
          from: CANONICAL_ISO_TIMESTAMP_SCHEMA,
          to: CANONICAL_ISO_TIMESTAMP_SCHEMA,
        })).max(12).optional(),
        regime: z.object({
          directional_regime: z.enum(["trend_up", "trend_down", "range", "transition"]),
          volatility_regime: z.enum(["low", "normal", "high"]).optional(),
          trend_lookback: z.number().int().min(2).max(500).optional(),
          atr_lookback: z.number().int().min(2).max(250).optional(),
          volatility_baseline_lookback: z.number().int().min(5).max(1000).optional(),
          trend_efficiency_threshold: z.number().finite().min(0).max(1).optional(),
          range_efficiency_threshold: z.number().finite().min(0).max(1).optional(),
          directional_move_atr_threshold: z.number().finite().gt(0).max(100).optional(),
          high_volatility_ratio: z.number().finite().gt(1).max(100).optional(),
          low_volatility_ratio: z.number().finite().gt(0).lt(1).optional(),
        }).optional().describe("Optional predeclared point-in-time market-regime filter for a limited feature hypothesis"),
        configuration_trials: z.number().int().min(1).max(100_000).optional()
          .describe("Total related feature/threshold configurations inspected so far, including this one"),
        minimum_effect_bps: z.literal(FEATURE_OUTCOME_CANDIDATE_MINIMUM_EFFECT_BPS)
          .describe("Frozen pre-registered candidacy floor in basis points. It must be stated and cannot be relaxed; significance alone reports existence, not size."),
        empirical_null_calibration: z.boolean().optional()
          .describe("Run the fixed 1,000-replication circular moving-block empirical-null calibration on the same closed bars. Default: false"),
        journal: z.object({
          hypothesis_id: z.string().regex(/^[\w.:-]{1,80}$/),
          population: RESEARCH_POPULATION_SCHEMA,
          decision: z.enum(["adopted", "rejected", "inconclusive"]),
          note: z.string().max(500).optional(),
        }).optional(),
        observation_limit: z.number().int().min(0).max(500).optional()
          .describe("Maximum labelled observations to return. Aggregates always use all rows. Default: 100"),
      },
    },
    async ({ expected_symbol, expected_timeframe, count, features, feature_selection, signal_from, signal_to, atr_lookback, atr_baseline_lookback,
      range_lookback, streak_minimum_bars, body_ratio_threshold, wick_imbalance_threshold,
      atr_compression_low_ratio, atr_compression_high_ratio, range_position_lower, range_position_upper,
      gap_atr_threshold, horizons, minimum_observations, minimum_effect_bps, confidence_level, folds, regime, configuration_trials,
      empirical_null_calibration, journal, observation_limit }) => chartOperations.run(async () => {
      try {
        if (feature_selection && features !== undefined) {
          throw new Error("feature_selection cannot be combined with features");
        }
        const context = await tv.getChartContext();
        const activeIndex = context.activeChartIndex ?? 0;
        const chart = context.charts.find((item) => item.index === activeIndex);
        if (!chart) throw new Error(`active chart ${activeIndex} not found`);
        if (chart.symbol.toUpperCase() !== expected_symbol.toUpperCase() ||
            normalizeResolution(chart.resolution) !== normalizeResolution(expected_timeframe)) {
          throw new Error("active chart does not match the expected symbol and timeframe");
        }
        const replay = await tv.getReplayStatus();
        if (replay.started || replay.toolbarVisible) {
          throw new Error("feature-outcome relationships are blocked while Bar Replay is active");
        }
        const requestedBars = count ?? 5000;
        const history = await tv.getOhlcv(requestedBars, activeIndex);
        if (history.symbol.toUpperCase() !== expected_symbol.toUpperCase() ||
            normalizeResolution(history.resolution) !== normalizeResolution(expected_timeframe)) {
          throw new Error("OHLC evidence does not match the bound chart");
        }
        const study = {
          bars: history.bars,
          symbol: history.symbol,
          timeframe: history.resolution,
          minimumEffectBps: minimum_effect_bps,
          features: feature_selection ? [feature_selection.feature] : features ?? [
            ...FEATURE_OUTCOME_CALIBRATED_STUDY.features,
          ],
          selection: feature_selection ?? null,
          signalFrom: signal_from ?? null,
          signalTo: signal_to ?? null,
          atrLookback: atr_lookback ?? FEATURE_OUTCOME_CALIBRATED_STUDY.atrLookback,
          atrBaselineLookback: atr_baseline_lookback ?? FEATURE_OUTCOME_CALIBRATED_STUDY.atrBaselineLookback,
          rangeLookback: range_lookback ?? FEATURE_OUTCOME_CALIBRATED_STUDY.rangeLookback,
          streakMinimumBars: streak_minimum_bars ?? FEATURE_OUTCOME_CALIBRATED_STUDY.streakMinimumBars,
          bodyRatioThreshold: body_ratio_threshold ?? FEATURE_OUTCOME_CALIBRATED_STUDY.bodyRatioThreshold,
          wickImbalanceThreshold: wick_imbalance_threshold ?? FEATURE_OUTCOME_CALIBRATED_STUDY.wickImbalanceThreshold,
          atrCompressionLowRatio: atr_compression_low_ratio ?? FEATURE_OUTCOME_CALIBRATED_STUDY.atrCompressionLowRatio,
          atrCompressionHighRatio: atr_compression_high_ratio ?? FEATURE_OUTCOME_CALIBRATED_STUDY.atrCompressionHighRatio,
          rangePositionLower: range_position_lower ?? FEATURE_OUTCOME_CALIBRATED_STUDY.rangePositionLower,
          rangePositionUpper: range_position_upper ?? FEATURE_OUTCOME_CALIBRATED_STUDY.rangePositionUpper,
          gapAtrThreshold: gap_atr_threshold ?? FEATURE_OUTCOME_CALIBRATED_STUDY.gapAtrThreshold,
          horizons,
          minimumObservations: minimum_observations ?? FEATURE_OUTCOME_CALIBRATED_STUDY.minimumObservations,
          confidenceLevel: confidence_level ?? FEATURE_OUTCOME_CALIBRATED_STUDY.confidenceLevel,
          configurationTrials: configuration_trials ?? 1,
          empiricalNullCalibration: empirical_null_calibration ?? false,
          folds: (folds ?? []).map((fold) => ({ foldId: fold.fold_id, from: fold.from, to: fold.to })),
          regime: regime === undefined ? null : {
            directionalRegime: regime.directional_regime,
            volatilityRegime: regime.volatility_regime ?? null,
            trendLookback: regime.trend_lookback ?? 20,
            atrLookback: regime.atr_lookback ?? 14,
            volatilityBaselineLookback: regime.volatility_baseline_lookback ?? 50,
            trendEfficiencyThreshold: regime.trend_efficiency_threshold ?? 0.6,
            rangeEfficiencyThreshold: regime.range_efficiency_threshold ?? 0.25,
            directionalMoveAtrThreshold: regime.directional_move_atr_threshold ?? 2,
            highVolatilityRatio: regime.high_volatility_ratio ?? 1.5,
            lowVolatilityRatio: regime.low_volatility_ratio ?? 0.75,
          },
          observationLimit: observation_limit ?? 100,
        };
        // This tool judges a real market, so a candidate verdict it issues has to rest on a measured
        // error rate. The audits deliberately run uncalibrated studies - that is how a new one gets
        // calibrated - which is why the refusal lives here and not in the shared computation.
        if (empirical_null_calibration === true) assertCalibratedStudy(study);
        const result = computeFeatureOutcomeRelationships(study);
        const source = {
          chartIndex: activeIndex,
          requestedBars,
          returnedBars: history.bars.length,
          from: history.bars[0]?.timeIso ?? null,
          to: history.bars.at(-1)?.timeIso ?? null,
        };
        const definition = {
          features: result.features,
          classification: result.definition,
          outcomeContract: result.outcomeContract,
          minimumObservations: result.sample.minimumObservations,
          folds: (folds ?? []).map((fold) => ({ foldId: fold.fold_id, from: fold.from, to: fold.to })),
          empiricalNullContract: result.empiricalNullCalibration === undefined ? null : {
            methodologyVersion: result.empiricalNullCalibration.methodologyVersion,
            iterations: result.empiricalNullCalibration.iterations,
            seed: result.empiricalNullCalibration.seed,
            blockLengthRule: result.empiricalNullCalibration.blockLengthRule,
            familyStatistic: result.empiricalNullCalibration.familyStatistic,
          },
        };
        const definitionHash = `sha256:${createHash("sha256").update(JSON.stringify(definition), "utf8").digest("hex")}`;
        const studyId = `sha256:${createHash("sha256").update(JSON.stringify({
          methodologyVersion: result.methodologyVersion, symbol: result.symbol,
          timeframe: result.timeframe, definitionHash, source,
          empiricalNullCalibrationId: result.empiricalNullCalibration?.calibrationId ?? null,
        }), "utf8").digest("hex")}`;
        const outcomes: EventStudyRecord["outcomes"] = Object.entries(result.byFeature).flatMap(([feature, buckets]) =>
          Object.entries(buckets).flatMap(([bucket, summary]) =>
            Object.entries(summary.horizons).map(([horizon, outcome]) => ({
              branch: `${feature}:${bucket}`,
              horizonBars: Number(horizon),
              events: outcome.availableObservations,
              meanForwardReturn: outcome.forwardReturn.mean,
              medianForwardReturn: outcome.forwardReturn.median,
              positiveRate: outcome.positiveRate,
              meanMaxUpside: outcome.maxUpside.mean,
              meanMaxDownside: outcome.maxDownside.mean,
            }))));
        let journalResult: unknown = null;
        if (journal) {
          try {
            const record: EventStudyRecord = {
              studyId,
              hypothesisId: journal.hypothesis_id,
              population: journal.population,
              methodologyVersion: result.methodologyVersion,
              symbol: result.symbol,
              timeframe: result.timeframe,
              conditionType: "feature_outcome_relationships",
              definitionHash,
              source,
              sampleEvents: result.sample.observations,
              minimumEvents: result.sample.minimumObservations,
              configurationTrials: configuration_trials ?? null,
              outcomes,
              qualityIssues: result.qualityIssues,
              minimumEventsMet: result.sample.observations >= result.sample.minimumObservations,
              decision: journal.decision,
              note: journal.note ?? "",
            };
            journalResult = await researchJournal.recordEventStudy(record);
          } catch (err) {
            journalResult = { recorded: false, error: err instanceof Error ? err.message : String(err) };
          }
        }
        return jsonResult({
          ...result,
          conditionType: "feature_outcome_relationships",
          studyId,
          definitionHash,
          configurationTrials: configuration_trials ?? null,
          source,
          ...(journal ? { journal: journalResult } : {}),
          limitations: [
            "This is an observational event study, not a fill, execution, or profitability simulation.",
            "Feature thresholds are caller-specified constants and are not optimized or ranked by this tool.",
            "Associations do not establish causality or imply a trade direction.",
            "Loaded chart history can be shorter than requested and differs by TradingView plan.",
            "Upside and downside use bar extremes; intrabar ordering is unknown.",
            "Newey-West and Bonferroni can mark an exploratory result only. Candidate eligibility additionally requires the same-call empirical-null family-wise threshold; prospective out-of-sample evidence remains separate.",
          ],
        });
      } catch (err) {
        return errorResult(err);
      }
    }),
  );

  server.registerTool(
    "compute_session_profile",
    {
      description:
        "Summarize deterministic session-day profiles from closed minute bars on one exact TradingView chart. " +
        "Sessions use caller-specified IANA timezones and support daylight-saving and cross-midnight boundaries. " +
        "The tool returns coverage, OHLC range, return, opening-range extension, high/low timing, VWAP, prior closed-session " +
        "overlap and high/low reaction tests (PDH/PDL/PDC), and TradingView bar volume clearly labelled as unverified " +
        "tick-or-exchange volume. It does not change the chart, optimize session definitions, or make a trade recommendation.",
      inputSchema: {
        expected_symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.string().regex(/^[1-9]\d*$/)
          .describe("Exact active minute timeframe, such as 5, 15, or 60"),
        count: z.number().int().min(100).max(5000).optional()
          .describe("Most recent loaded bars to inspect. Default: 5000"),
        sessions: z.array(z.object({
          session_id: z.string().regex(/^[\w.:-]{1,80}$/),
          timezone: z.string().min(1).max(64),
          start: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
          end: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
          minimum_coverage: z.number().finite().gt(0).max(1).optional(),
        })).min(1).max(8),
        opening_range_bars: z.number().int().min(1).max(100).optional()
          .describe("Bars from session start used for the opening range. Default: 3"),
        minimum_session_days: z.number().int().min(1).max(5000).optional()
          .describe("Minimum complete days required for each session. Default: 20"),
        observation_limit: z.number().int().min(0).max(500).optional()
          .describe("Maximum recent session observations returned. Aggregates use all rows. Default: 100"),
      },
    },
    async ({ expected_symbol, expected_timeframe, count, sessions, opening_range_bars,
      minimum_session_days, observation_limit }) => chartOperations.run(async () => {
      try {
        const context = await tv.getChartContext();
        const activeIndex = context.activeChartIndex ?? 0;
        const chart = context.charts.find((item) => item.index === activeIndex);
        if (!chart) throw new Error(`active chart ${activeIndex} not found`);
        if (chart.symbol.toUpperCase() !== expected_symbol.toUpperCase() ||
            normalizeResolution(chart.resolution) !== normalizeResolution(expected_timeframe)) {
          throw new Error("active chart does not match the expected symbol and timeframe");
        }
        const replay = await tv.getReplayStatus();
        if (replay.started || replay.toolbarVisible) {
          throw new Error("session profile is blocked while Bar Replay is active");
        }
        const requestedBars = count ?? 5000;
        const history = await tv.getOhlcv(requestedBars, activeIndex);
        if (history.symbol.toUpperCase() !== expected_symbol.toUpperCase() ||
            normalizeResolution(history.resolution) !== normalizeResolution(expected_timeframe)) {
          throw new Error("OHLC evidence does not match the bound chart");
        }
        const result = computeSessionProfile({
          bars: history.bars,
          symbol: history.symbol,
          timeframe: history.resolution,
          sessions: sessions.map((session) => ({
            sessionId: session.session_id,
            timezone: session.timezone,
            start: session.start,
            end: session.end,
            minimumCoverage: session.minimum_coverage ?? 0.8,
          })),
          openingRangeBars: opening_range_bars ?? 3,
          minimumSessionDays: minimum_session_days ?? 20,
          observationLimit: observation_limit ?? 100,
        });
        return jsonResult({
          ...result,
          source: {
            chartIndex: activeIndex,
            requestedBars,
            returnedBars: history.bars.length,
            from: history.bars[0]?.timeIso ?? null,
            to: history.bars.at(-1)?.timeIso ?? null,
          },
          limitations: [
            "This is a retrospective session description, not a forecast, fill, execution, or profitability simulation.",
            "TradingView bar volume can be tick volume or exchange volume depending on the symbol and is not independently verified.",
            "Sessions, coverage thresholds, and opening-range length are caller-specified and are not optimized by this tool.",
            "Weekday filtering uses the local session start date; exchange holidays are reported through incomplete coverage, not inferred.",
            "Loaded chart history can be shorter than requested and differs by TradingView plan.",
          ],
        });
      } catch (err) {
        return errorResult(err);
      }
    }),
  );

  server.registerTool(
    "compute_market_regimes",
    {
      description:
        "Classify deterministic directional and volatility regimes from closed OHLC bars already loaded " +
        "on the active chart. Every label uses only that bar and earlier evidence: efficiency ratio and " +
        "ATR-normalized directional movement classify trend/range/transition, while current ATR relative " +
        "to a trailing ATR median classifies low/normal/high volatility. Thresholds are explicit and no " +
        "future-fitted quantiles, ranking, chart changes, or trade recommendations are used.",
      inputSchema: {
        expected_symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.string().min(1).max(16),
        count: z.number().int().min(100).max(5000).optional()
          .describe("Most recent loaded bars to inspect. Default: 1000"),
        trend_lookback: z.number().int().min(2).max(500).optional()
          .describe("Bars used for direction and efficiency ratio. Default: 20"),
        atr_lookback: z.number().int().min(2).max(250).optional()
          .describe("Bars used for point-in-time ATR. Default: 14"),
        volatility_baseline_lookback: z.number().int().min(5).max(1000).optional()
          .describe("Trailing ATR-percent observations used for the baseline median. Default: 50"),
        trend_efficiency_threshold: z.number().finite().min(0).max(1).optional()
          .describe("Minimum efficiency ratio for a trend candidate. Default: 0.6"),
        range_efficiency_threshold: z.number().finite().min(0).max(1).optional()
          .describe("Maximum efficiency ratio for a range candidate. Default: 0.25"),
        directional_move_atr_threshold: z.number().finite().gt(0).max(100).optional()
          .describe("Minimum absolute lookback move in current ATR units for trend. Default: 2"),
        high_volatility_ratio: z.number().finite().gt(1).max(100).optional()
          .describe("Current ATR-percent / trailing median ratio for high volatility. Default: 1.5"),
        low_volatility_ratio: z.number().finite().gt(0).lt(1).optional()
          .describe("Current ATR-percent / trailing median ratio for low volatility. Default: 0.75"),
        minimum_classified_bars: z.number().int().min(1).max(5000).optional()
          .describe("Classified observations required for complete status. Default: 100"),
        observation_limit: z.number().int().min(0).max(500).optional()
          .describe("Maximum recent classified rows returned; aggregates use all rows. Default: 100"),
      },
    },
    async ({ expected_symbol, expected_timeframe, count, trend_lookback, atr_lookback,
      volatility_baseline_lookback, trend_efficiency_threshold, range_efficiency_threshold,
      directional_move_atr_threshold, high_volatility_ratio, low_volatility_ratio,
      minimum_classified_bars, observation_limit }) => chartOperations.run(async () => {
      try {
        const context = await tv.getChartContext();
        const activeIndex = context.activeChartIndex ?? 0;
        const chart = context.charts.find((item) => item.index === activeIndex);
        if (!chart) throw new Error(`active chart ${activeIndex} not found`);
        if (chart.symbol.toUpperCase() !== expected_symbol.toUpperCase()) {
          throw new Error(`active chart symbol changed: expected ${expected_symbol}, found ${chart.symbol}`);
        }
        if (normalizeResolution(chart.resolution) !== normalizeResolution(expected_timeframe)) {
          throw new Error(`active chart timeframe changed: expected ${expected_timeframe}, found ${chart.resolution}`);
        }
        const replay = await tv.getReplayStatus();
        if (replay.started || replay.toolbarVisible) throw new Error("market regime classification is blocked while Bar Replay is active");
        const requestedBars = count ?? 1000;
        const history = await tv.getOhlcv(requestedBars, activeIndex);
        if (history.symbol.toUpperCase() !== expected_symbol.toUpperCase() ||
            normalizeResolution(history.resolution) !== normalizeResolution(expected_timeframe)) {
          throw new Error("OHLC evidence does not match the bound chart");
        }
        const result = computeMarketRegimes({
          bars: history.bars,
          symbol: history.symbol,
          timeframe: history.resolution,
          trendLookback: trend_lookback ?? 20,
          atrLookback: atr_lookback ?? 14,
          volatilityBaselineLookback: volatility_baseline_lookback ?? 50,
          trendEfficiencyThreshold: trend_efficiency_threshold ?? 0.6,
          rangeEfficiencyThreshold: range_efficiency_threshold ?? 0.25,
          directionalMoveAtrThreshold: directional_move_atr_threshold ?? 2,
          highVolatilityRatio: high_volatility_ratio ?? 1.5,
          lowVolatilityRatio: low_volatility_ratio ?? 0.75,
          minimumClassifiedBars: minimum_classified_bars ?? 100,
          observationLimit: observation_limit ?? 100,
        });
        return jsonResult({
          ...result,
          source: {
            chartIndex: activeIndex,
            requestedBars,
            returnedBars: history.bars.length,
            from: history.bars[0]?.timeIso ?? null,
            to: history.bars.at(-1)?.timeIso ?? null,
          },
          limitations: [
            "Regime labels describe past price behavior and are not trade signals or forecasts.",
            "Thresholds are caller-specified constants; this tool does not optimize or rank them.",
            "Loaded chart history can be shorter than requested and differs by TradingView plan.",
            "Irregular timestamps are reported and never forward-filled.",
          ],
        });
      } catch (err) {
        return errorResult(err);
      }
    }),
  );

  server.registerTool(
    "run_strategy_regime_analysis",
    {
      description:
        "Run one exact saved Pine Strategy temporarily, collect its complete immutable trade ledger, " +
        "and join each closed trade to the latest market-regime bar whose nominal close was available " +
        "by entry time. Returns PF, expectancy, win rate, closed-trade drawdown, run-up/drawdown, and " +
        "coverage by directional, volatility, and combined regime. Dry-run by default; confirm=true " +
        "is required. The strategy is removed and the original chart fingerprint is verified. It never " +
        "ranks regimes, changes the saved Pine source, or places orders.",
      inputSchema: {
        expected_symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.string().regex(/^(?:[1-9]\d*|[1-9]\d*[SDWM]|[SDWM])$/i),
        pine_id: z.string().regex(/^USER;[\w]{8,64}$/),
        pine_version: z.string().min(1).max(64),
        inputs: z.array(z.object({
          id: z.string().regex(/^[\w$]{1,64}$/),
          value: z.union([z.number(), z.string().max(256), z.boolean()]),
        })).max(20).optional(),
        count: z.number().int().min(100).max(MAX_MARKET_REGIME_OBSERVATIONS).optional()
          .describe("Most recent loaded bars used for regime evidence. Default: 20000"),
        trend_lookback: z.number().int().min(2).max(500).optional(),
        atr_lookback: z.number().int().min(2).max(250).optional(),
        volatility_baseline_lookback: z.number().int().min(5).max(1000).optional(),
        trend_efficiency_threshold: z.number().finite().min(0).max(1).optional(),
        range_efficiency_threshold: z.number().finite().min(0).max(1).optional(),
        directional_move_atr_threshold: z.number().finite().gt(0).max(100).optional(),
        high_volatility_ratio: z.number().finite().gt(1).max(100).optional(),
        low_volatility_ratio: z.number().finite().gt(0).lt(1).optional(),
        minimum_classified_bars: z.number().int().min(1).max(MAX_MARKET_REGIME_OBSERVATIONS).optional()
          .describe("Regime observations required before evaluation is complete. Default: 100"),
        minimum_group_trades: z.number().int().min(1).max(100_000).optional()
          .describe("Joined trades required for an individual regime group. Default: 30"),
        minimum_coverage_ratio: z.number().finite().gt(0).max(1).optional()
          .describe("Eligible closed trades that must join to a regime. Default: 0.8"),
        max_regime_age_bars: z.number().int().min(0).max(100).optional()
          .describe("Maximum age of the prior closed regime evidence. Default: 3 bars"),
        sessions: z.array(STRATEGY_SESSION_SCHEMA).min(1).max(8).optional()
          .describe("Optional DST-aware session windows used for entry-time grouping"),
        session_match_policy: SESSION_MATCH_POLICY_SCHEMA.optional()
          .describe("Session overlap handling. Default: all_matches_non_exclusive; exclusive uses input order"),
        event_proximity: STRATEGY_EVENT_PROXIMITY_SCHEMA.optional()
          .describe("Optional scheduled-event entry-time groups; caller supplies canonical UTC timestamps"),
        correlation_regime: STRATEGY_CORRELATION_REGIME_SCHEMA.optional()
          .describe("Optional rolling correlation groups from a second bound chart with the same timeframe"),
        confirm: z.boolean().optional()
          .describe("Must be true to add the strategy temporarily and run the analysis. Default: false"),
      },
    },
    async ({ expected_symbol, expected_timeframe, pine_id, pine_version, inputs, count,
      trend_lookback, atr_lookback, volatility_baseline_lookback, trend_efficiency_threshold,
      range_efficiency_threshold, directional_move_atr_threshold, high_volatility_ratio,
      low_volatility_ratio, minimum_classified_bars, minimum_group_trades, minimum_coverage_ratio,
      max_regime_age_bars, sessions, session_match_policy, event_proximity, correlation_regime, confirm }) => backtestOperation(async () => {
      try {
        const initialChart = chartFingerprint(await tv.getChartContext());
        if (initialChart.symbol.toUpperCase() !== expected_symbol.toUpperCase()) {
          throw new Error(`active chart symbol changed: expected ${expected_symbol}, found ${initialChart.symbol}`);
        }
        if (normalizeResolution(initialChart.timeframe) !== normalizeResolution(expected_timeframe)) {
          throw new Error(
            `active chart timeframe changed: expected ${expected_timeframe}, found ${initialChart.timeframe}`,
          );
        }
        const replay = await tv.getReplayStatus();
        if (replay.started || replay.toolbarVisible) {
          throw new Error("strategy regime analysis is blocked while Bar Replay is active");
        }
        const script = (await tv.listPineScripts()).find((item) => item.pineId === pine_id);
        if (!script) throw new Error(`strategy not found: ${pine_id}`);
        if (script.kind !== "strategy") throw new Error(`${pine_id} is not a saved strategy`);
        if (script.version !== pine_version) {
          throw new Error(`strategy version changed: expected ${pine_version}, found ${script.version ?? "unavailable"}`);
        }
        const requestedInputs = [...(inputs ?? [])].sort((left, right) => left.id.localeCompare(right.id));
        if (new Set(requestedInputs.map((input) => input.id)).size !== requestedInputs.length) {
          throw new Error("duplicate strategy input id");
        }
        const regimeDefinition = {
          count: count ?? MAX_MARKET_REGIME_OBSERVATIONS,
          trendLookback: trend_lookback ?? 20,
          atrLookback: atr_lookback ?? 14,
          volatilityBaselineLookback: volatility_baseline_lookback ?? 50,
          trendEfficiencyThreshold: trend_efficiency_threshold ?? 0.6,
          rangeEfficiencyThreshold: range_efficiency_threshold ?? 0.25,
          directionalMoveAtrThreshold: directional_move_atr_threshold ?? 2,
          highVolatilityRatio: high_volatility_ratio ?? 1.5,
          lowVolatilityRatio: low_volatility_ratio ?? 0.75,
          minimumClassifiedBars: minimum_classified_bars ?? 100,
        };
        if (sessions === undefined && session_match_policy !== undefined) {
          throw new Error("session_match_policy requires sessions");
        }
        const joinDefinition = {
          minimumGroupTrades: minimum_group_trades ?? 30,
          minimumCoverageRatio: minimum_coverage_ratio ?? 0.8,
          maxRegimeAgeBars: max_regime_age_bars ?? 3,
          sessionMatchPolicy: sessions === undefined
            ? undefined
            : session_match_policy ?? "all_matches_non_exclusive" as const,
          sessions: sessions?.map((session) => ({
            sessionId: session.session_id,
            timezone: session.timezone,
            start: session.start,
            end: session.end,
          })),
          eventProximity: event_proximity === undefined ? undefined : {
            events: event_proximity.events.map((event) => ({ eventId: event.event_id, occurredAt: event.occurred_at })),
            coverageFrom: event_proximity.coverage_from,
            coverageTo: event_proximity.coverage_to,
            beforeMinutes: event_proximity.before_minutes,
            afterMinutes: event_proximity.after_minutes,
          },
          correlationRegime: correlation_regime === undefined ? undefined : {
            referenceSymbol: correlation_regime.expected_reference_symbol.toUpperCase(),
            window: correlation_regime.window ?? 20,
            strongThreshold: correlation_regime.strong_threshold ?? 0.7,
            neutralThreshold: correlation_regime.neutral_threshold ?? 0.2,
            maximumAgeBars: correlation_regime.max_age_bars ?? 3,
            referenceChartIndex: correlation_regime.reference_chart_index,
            count: correlation_regime.count ?? 1_000,
          },
        };
        if (joinDefinition.sessions !== undefined) validateSessionClockDefinitions(joinDefinition.sessions);
        const definition = {
          methodologyVersion: "strategy_regime_analysis_v2",
          symbol: initialChart.symbol,
          timeframe: initialChart.timeframe,
          strategy: { pineId: pine_id, pineVersion: pine_version, name: script.name, inputs: requestedInputs },
          regime: regimeDefinition,
          join: joinDefinition,
        };
        const analysisId = "sha256:" + createHash("sha256")
          .update(JSON.stringify(definition), "utf8").digest("hex");
        const preview = {
          schemaVersion: "1.0",
          analysisId,
          definition,
          chartState: initialChart,
          operations: [
            "read_loaded_closed_ohlc",
            "compute_point_in_time_regime_labels",
            ...(correlation_regime === undefined ? [] : ["compute_point_in_time_correlation_labels"]),
            "temporarily_add_exact_strategy",
            "apply_strategy_inputs",
            "collect_complete_strategy_ledger",
            "remove_temporary_strategy",
            "verify_original_chart_fingerprint",
            "join_entry_to_prior_closed_regime",
          ],
        };
        if (confirm !== true) return jsonResult({ dryRun: true, status: "preview", ...preview });

        const history = await tv.getOhlcv(regimeDefinition.count, initialChart.index);
        if (history.symbol.toUpperCase() !== expected_symbol.toUpperCase() ||
            normalizeResolution(history.resolution) !== normalizeResolution(expected_timeframe)) {
          throw new Error("OHLC evidence does not match the bound chart");
        }
        const regimes = computeMarketRegimes({
          bars: history.bars,
          symbol: history.symbol,
          timeframe: history.resolution,
          ...regimeDefinition,
          observationLimit: MAX_MARKET_REGIME_OBSERVATIONS,
        });
        const correlationEvidence = correlation_regime === undefined ? null : await readStrategyCorrelationRegime(
          correlation_regime, initialChart,
        );
        const run = await collectExperimentVariant(
          { pineId: pine_id, inputs: requestedInputs },
          pine_version,
          { symbol: initialChart.symbol, timeframe: initialChart.timeframe },
        );
        const finalChart = chartFingerprint(await tv.getChartContext());
        const chartRestored = JSON.stringify(finalChart) === JSON.stringify(initialChart);
        const evaluation = run.evidence ? evaluateStrategyByRegime({
          ledger: run.evidence.ledger,
          observations: regimes.observations,
          timeframe: history.resolution,
          ...joinDefinition,
          correlationRegime: correlationEvidence === null ? undefined : {
            referenceSymbol: correlationEvidence.definition.referenceSymbol,
            observations: correlationEvidence.correlation.observations,
            maximumAgeBars: correlationEvidence.definition.maximumAgeBars,
            window: correlationEvidence.definition.window,
            strongThreshold: correlationEvidence.definition.strongThreshold,
            neutralThreshold: correlationEvidence.definition.neutralThreshold,
          },
        }) : null;
        const qualityIssues = [...new Set([
          ...(regimes.qualityIssues ?? []),
          ...(correlationEvidence?.correlation.qualityIssues ?? []),
          ...(evaluation?.qualityIssues ?? []),
          ...(run.error ? ["strategy_evidence_unavailable"] : []),
          ...(run.cleanupError ? ["strategy_cleanup_failed"] : []),
          ...(chartRestored ? [] : ["chart_state_restore_failed"]),
        ])];
        const operationallyComplete = Boolean(run.evidence && !run.error && !run.cleanupError && chartRestored);
        const status = !operationallyComplete || evaluation?.status === "blocked"
          ? "blocked" : qualityIssues.length === 0 && evaluation?.status === "complete" ? "complete" : "partial";
        return jsonResult({
          dryRun: false,
          status,
          ...preview,
          strategyEvidence: {
            ledgerId: run.evidence?.ledger.ledgerId ?? null,
            reportDateRange: run.evidence?.ledger.dateRange ?? null,
            currency: run.evidence?.ledger.currency ?? null,
            ledgerTrades: run.evidence?.ledger.trades.length ?? null,
            error: run.error,
            cleanupError: run.cleanupError,
          },
          regimeEvidence: {
            methodologyVersion: regimes.methodologyVersion,
            status: regimes.status,
            current: regimes.current,
            sample: regimes.sample,
            quality: regimes.quality,
            qualityIssues: regimes.qualityIssues,
            distribution: regimes.distribution,
            source: {
              chartIndex: initialChart.index,
              requestedBars: regimeDefinition.count,
              returnedBars: history.bars.length,
              from: history.bars[0]?.timeIso ?? null,
              to: history.bars.at(-1)?.timeIso ?? null,
            },
          },
          correlationEvidence: correlationEvidence === null ? null : {
            methodologyVersion: correlationEvidence.correlation.methodologyVersion,
            alignmentPolicy: correlationEvidence.correlation.alignmentPolicy,
            referenceChartIndex: correlationEvidence.definition.referenceChartIndex,
            referenceSymbol: correlationEvidence.definition.referenceSymbol,
            sample: correlationEvidence.correlation.sample,
            quality: correlationEvidence.correlation.quality,
            qualityIssues: correlationEvidence.correlation.qualityIssues,
          },
          evaluation,
          qualityIssues,
          chartStateAfter: { fingerprint: finalChart, restored: chartRestored },
          limitations: [
            "Regime attribution uses the latest nominally closed regime bar available by trade entry time.",
            "Only trades covered by loaded OHLC and the explicit regime-age limit are aggregated.",
            "Profit and commission fields use TradingView Strategy Tester ledger values without reconstruction.",
            "Regime groups are descriptive evidence and are not ranked or adopted automatically.",
          ],
        });
      } catch (err) {
        return errorResult(err);
      }
    }),
  );

  server.registerTool(
    "run_strategy_regime_matrix",
    {
      description:
        "Run a bounded serial matrix of exact saved Pine Strategies across explicit symbols and timeframes, " +
        "then join each complete trade ledger to point-in-time market regimes. Each job reads loaded closed " +
        "OHLC, temporarily adds one strategy, removes it, and verifies restoration of the original chart. " +
        "Returns coverage and descriptive performance by regime without ranking or automatic adoption. " +
        "Dry-run by default; confirm=true is required. It never changes saved Pine source or places orders.",
      inputSchema: {
        expected_symbol: SYMBOL_SCHEMA.describe("Exact active-chart symbol before and after the matrix"),
        expected_timeframe: z.string().regex(/^(?:[1-9]\d*|[1-9]\d*[SDWM]|[SDWM])$/i)
          .describe("Exact active-chart timeframe before and after the matrix"),
        jobs: z.array(z.object({
          symbol: SYMBOL_SCHEMA,
          timeframe: z.string().regex(/^(?:[1-9]\d*|[1-9]\d*[SDWM]|[SDWM])$/i),
          pine_id: z.string().regex(/^USER;[\w]{8,64}$/),
          inputs: z.array(z.object({
            id: z.string().regex(/^[\w$]{1,64}$/),
            value: z.union([z.number(), z.string().max(256), z.boolean()]),
          })).max(20).optional(),
          correlation_regime: STRATEGY_MATRIX_CORRELATION_REGIME_SCHEMA.optional()
            .describe("Optional job-specific correlation regime override (reference symbol, window, etc.)"),
        })).min(1).max(12),
        count: z.number().int().min(100).max(MAX_MARKET_REGIME_OBSERVATIONS).optional(),
        load_more_bars: z.number().int().min(0).max(MAX_MARKET_REGIME_OBSERVATIONS).optional()
          .describe("History load per job before OHLC capture, split into 5000-bar requests. Default: 0"),
        trend_lookback: z.number().int().min(2).max(500).optional(),
        atr_lookback: z.number().int().min(2).max(250).optional(),
        volatility_baseline_lookback: z.number().int().min(5).max(1000).optional(),
        trend_efficiency_threshold: z.number().finite().min(0).max(1).optional(),
        range_efficiency_threshold: z.number().finite().min(0).max(1).optional(),
        directional_move_atr_threshold: z.number().finite().gt(0).max(100).optional(),
        high_volatility_ratio: z.number().finite().gt(1).max(100).optional(),
        low_volatility_ratio: z.number().finite().gt(0).lt(1).optional(),
        minimum_classified_bars: z.number().int().min(1).max(MAX_MARKET_REGIME_OBSERVATIONS).optional(),
        minimum_group_trades: z.number().int().min(1).max(100_000).optional(),
        minimum_coverage_ratio: z.number().finite().gt(0).max(1).optional(),
        max_regime_age_bars: z.number().int().min(0).max(100).optional(),
        sessions: z.array(STRATEGY_SESSION_SCHEMA).min(1).max(8).optional()
          .describe("Optional DST-aware session windows used for entry-time grouping"),
        session_match_policy: SESSION_MATCH_POLICY_SCHEMA.optional()
          .describe("Session overlap handling. Default: all_matches_non_exclusive; exclusive uses input order"),
        event_proximity: STRATEGY_EVENT_PROXIMITY_SCHEMA.optional()
          .describe("Optional scheduled-event entry-time groups; caller supplies canonical UTC timestamps"),
        correlation_regime: STRATEGY_MATRIX_CORRELATION_REGIME_SCHEMA.optional()
          .describe("Optional matrix-default rolling correlation groups from one reference chart"),
        max_runtime_seconds: z.number().int().min(30).max(1800).optional()
          .describe("Do not start another job after this soft deadline. Default: 900"),
        confirm: z.boolean().optional(),
      },
    },
    async ({ expected_symbol, expected_timeframe, jobs, count, load_more_bars, trend_lookback, atr_lookback,
      volatility_baseline_lookback, trend_efficiency_threshold, range_efficiency_threshold,
      directional_move_atr_threshold, high_volatility_ratio, low_volatility_ratio,
      minimum_classified_bars, minimum_group_trades, minimum_coverage_ratio,
      max_regime_age_bars, sessions, session_match_policy, event_proximity, correlation_regime,
      max_runtime_seconds, confirm }) => backtestOperation(async () => {
      try {
        const initialChart = chartFingerprint(await tv.getChartContext());
        if (initialChart.symbol.toUpperCase() !== expected_symbol.toUpperCase()) {
          throw new Error(`active chart symbol changed: expected ${expected_symbol}, found ${initialChart.symbol}`);
        }
        if (normalizeResolution(initialChart.timeframe) !== normalizeResolution(expected_timeframe)) {
          throw new Error(
            `active chart timeframe changed: expected ${expected_timeframe}, found ${initialChart.timeframe}`,
          );
        }
        const replay = await tv.getReplayStatus();
        if (replay.started || replay.toolbarVisible) {
          throw new Error("strategy regime matrix is blocked while Bar Replay is active");
        }
        const scripts = await tv.listPineScripts();
        const resolvedJobs = jobs.map((job) => {
          const script = scripts.find((item) => item.pineId === job.pine_id);
          if (!script) throw new Error(`strategy not found: ${job.pine_id}`);
          if (script.kind !== "strategy") throw new Error(`${job.pine_id} is not a saved strategy`);
          if (typeof script.version !== "string" || script.version.length === 0) {
            throw new Error(`saved strategy version is unavailable: ${job.pine_id}`);
          }
          const requestedInputs = [...(job.inputs ?? [])].sort((left, right) => left.id.localeCompare(right.id));
          if (new Set(requestedInputs.map((input) => input.id)).size !== requestedInputs.length) {
            throw new Error(`duplicate input id in regime matrix job for ${job.pine_id}`);
          }
          const effectiveCorr = job.correlation_regime ?? correlation_regime;
          const definition = {
            symbol: job.symbol.toUpperCase(),
            timeframe: normalizeResolution(job.timeframe),
            pineId: job.pine_id,
            pineVersion: script.version,
            name: script.name,
            inputs: requestedInputs,
            correlationRegime: effectiveCorr === undefined ? undefined : {
              referenceChartIndex: effectiveCorr.reference_chart_index,
              referenceSymbol: effectiveCorr.expected_reference_symbol.toUpperCase(),
              count: effectiveCorr.count ?? 1_000,
              window: effectiveCorr.window ?? 20,
              strongThreshold: effectiveCorr.strong_threshold ?? 0.7,
              neutralThreshold: effectiveCorr.neutral_threshold ?? 0.2,
              maximumAgeBars: effectiveCorr.max_age_bars ?? 3,
              allowReferenceTimeframeSwitch: effectiveCorr.allow_reference_timeframe_switch === true,
              allowReferenceSymbolSwitch: effectiveCorr.allow_reference_symbol_switch === true,
            },
          };
          const jobId = "sha256:" + createHash("sha256")
            .update(JSON.stringify(definition), "utf8").digest("hex");
          return { jobId, ...definition };
        });
        if (new Set(resolvedJobs.map((job) => job.jobId)).size !== resolvedJobs.length) {
          throw new Error("regime matrix contains duplicate resolved jobs");
        }

        const uniqueReferenceSymbols = [...new Set(resolvedJobs
          .map((job) => job.correlationRegime?.referenceSymbol)
          .filter((sym): sym is string => typeof sym === "string" && sym.length > 0))];
        const referenceComparisonCount = resolvedJobs.filter((job) => job.correlationRegime !== undefined).length;

        const initialReferenceCharts = new Map<number, ReturnType<typeof chartFingerprintAt>>();
        const context = await tv.getChartContext();

        for (const job of resolvedJobs) {
          if (job.correlationRegime !== undefined) {
            const refCorr = job.correlationRegime;
            if (refCorr.referenceChartIndex === initialChart.index) {
              throw new Error("correlation reference chart index must differ from the strategy chart index");
            }
            const refChart = context.charts.find((chart) => chart.index === refCorr.referenceChartIndex);
            if (!refChart) {
              throw new Error(`correlation reference chart pane ${refCorr.referenceChartIndex} not found`);
            }
            if (refCorr.allowReferenceSymbolSwitch !== true &&
                refChart.symbol.toUpperCase() !== refCorr.referenceSymbol) {
              throw new Error(`correlation reference chart pane ${refCorr.referenceChartIndex} symbol (${refChart.symbol}) does not match expected (${refCorr.referenceSymbol}); allow_reference_symbol_switch=true is required to switch`);
            }
            if (!initialReferenceCharts.has(refCorr.referenceChartIndex)) {
              initialReferenceCharts.set(refCorr.referenceChartIndex, chartFingerprintAt(context, refCorr.referenceChartIndex));
            }
            if (refCorr.allowReferenceTimeframeSwitch !== true &&
                normalizeResolution(refChart.resolution) !== job.timeframe) {
              throw new Error("matrix correlation requires every job timeframe to match the reference chart timeframe or allow_reference_timeframe_switch=true");
            }
          }
        }

        // A reference pane is invariant when no job temporarily switches its symbol or timeframe.
        // Those panes keep whatever bars are loaded before the matrix starts, so their history is
        // extended once up front instead of being reloaded inside every job transaction. Panes that
        // a job does switch are reloaded inside that job, because the restore discards the extra bars.
        const invariantReferenceChartIndices = [...initialReferenceCharts.keys()].filter((refIdx) => {
          const refChart = context.charts.find((chart) => chart.index === refIdx);
          if (!refChart) return false;
          return resolvedJobs.every((job) => {
            const corr = job.correlationRegime;
            if (corr === undefined || corr.referenceChartIndex !== refIdx) return true;
            const switchesSymbol = corr.allowReferenceSymbolSwitch &&
              refChart.symbol.toUpperCase() !== corr.referenceSymbol;
            const switchesTimeframe = corr.allowReferenceTimeframeSwitch &&
              normalizeResolution(refChart.resolution) !== job.timeframe;
            return !switchesSymbol && !switchesTimeframe;
          });
        });

        const regimeDefinition = {
          count: count ?? MAX_MARKET_REGIME_OBSERVATIONS,
          trendLookback: trend_lookback ?? 20,
          atrLookback: atr_lookback ?? 14,
          volatilityBaselineLookback: volatility_baseline_lookback ?? 50,
          trendEfficiencyThreshold: trend_efficiency_threshold ?? 0.6,
          rangeEfficiencyThreshold: range_efficiency_threshold ?? 0.25,
          directionalMoveAtrThreshold: directional_move_atr_threshold ?? 2,
          highVolatilityRatio: high_volatility_ratio ?? 1.5,
          lowVolatilityRatio: low_volatility_ratio ?? 0.75,
          minimumClassifiedBars: minimum_classified_bars ?? 100,
        };
        if (sessions === undefined && session_match_policy !== undefined) {
          throw new Error("session_match_policy requires sessions");
        }
        const joinDefinition = {
          minimumGroupTrades: minimum_group_trades ?? 30,
          minimumCoverageRatio: minimum_coverage_ratio ?? 0.8,
          maxRegimeAgeBars: max_regime_age_bars ?? 3,
          sessionMatchPolicy: sessions === undefined
            ? undefined
            : session_match_policy ?? "all_matches_non_exclusive" as const,
          sessions: sessions?.map((session) => ({
            sessionId: session.session_id,
            timezone: session.timezone,
            start: session.start,
            end: session.end,
          })),
          eventProximity: event_proximity === undefined ? undefined : {
            events: event_proximity.events.map((event) => ({ eventId: event.event_id, occurredAt: event.occurred_at })),
            coverageFrom: event_proximity.coverage_from,
            coverageTo: event_proximity.coverage_to,
            beforeMinutes: event_proximity.before_minutes,
            afterMinutes: event_proximity.after_minutes,
          },
          correlationRegime: correlation_regime === undefined ? undefined : {
            referenceChartIndex: correlation_regime.reference_chart_index,
            referenceSymbol: correlation_regime.expected_reference_symbol.toUpperCase(),
            count: correlation_regime.count ?? 1_000,
            window: correlation_regime.window ?? 20,
            strongThreshold: correlation_regime.strong_threshold ?? 0.7,
            neutralThreshold: correlation_regime.neutral_threshold ?? 0.2,
            maximumAgeBars: correlation_regime.max_age_bars ?? 3,
            allowReferenceTimeframeSwitch: correlation_regime.allow_reference_timeframe_switch === true,
            allowReferenceSymbolSwitch: correlation_regime.allow_reference_symbol_switch === true,
          },
        };
        if (joinDefinition.sessions !== undefined) validateSessionClockDefinitions(joinDefinition.sessions);
        const maxRuntimeSeconds = max_runtime_seconds ?? 900;
        const loadMoreBars = load_more_bars ?? 0;
        const inferenceWarnings = [
          ...(uniqueReferenceSymbols.length > 1 ? ["multiple_reference_symbols_inspected_in_matrix"] : []),
        ];
        const definition = {
          methodologyVersion: "strategy_regime_matrix_v2",
          regime: regimeDefinition,
          join: joinDefinition,
          loadMoreBars,
          maxRuntimeSeconds,
          uniqueReferenceSymbols,
          referenceComparisonCount,
          inferenceWarnings,
          jobs: resolvedJobs,
        };
        const matrixId = "sha256:" + createHash("sha256")
          .update(JSON.stringify(definition), "utf8").digest("hex");

        const onceBeforeJobs = correlation_regime !== undefined &&
          invariantReferenceChartIndices.includes(correlation_regime.reference_chart_index);
        // Only panes a job switches are reloaded inside that job; invariant panes were already
        // loaded once before the matrix, so reporting a per-job load for them would be false.
        const perJobBeforeCapture = [...initialReferenceCharts.keys()]
          .some((refIdx) => !invariantReferenceChartIndices.includes(refIdx));

        const correlationReferenceHistoryLoad = initialReferenceCharts.size === 0 ? null : {
          ...(correlation_regime !== undefined ? { chartIndex: correlation_regime.reference_chart_index } : { referenceChartIndices: [...initialReferenceCharts.keys()] }),
          requestedBars: loadMoreBars,
          onceBeforeJobs,
          perJobBeforeCapture,
        };

        const preview = {
          schemaVersion: "1.0",
          matrixId,
          definition,
          jobCount: resolvedJobs.length,
          execution: {
            mode: "serial",
            maxJobs: 12,
            softRuntimeDeadlineSeconds: maxRuntimeSeconds,
            restoreAfterEveryJob: true,
            stopRemainingJobsOnRestoreFailure: true,
            historyLoadPerJob: loadMoreBars,
            uniqueReferenceSymbols,
            referenceComparisonCount,
            inferenceWarnings,
            correlationReferenceHistoryLoad,
            invariantReferenceChartIndices,
            ranking: false,
          },
          chartState: initialChart,
        };
        if (confirm !== true) return jsonResult({ dryRun: true, status: "preview", ...preview });

        const startedAt = Date.now();
        const deadline = startedAt + maxRuntimeSeconds * 1000;
        let abortReason: string | null = null;
        const results: Array<Record<string, unknown>> = [];
        const invariantReferenceHistoryLoadsByChart = new Map<number, AdditionalHistoryLoad>();
        for (const refIdx of invariantReferenceChartIndices) {
          const historyLoad = await loadAdditionalHistory(tv, loadMoreBars, refIdx);
          invariantReferenceHistoryLoadsByChart.set(refIdx, historyLoad);
        }

        for (const job of resolvedJobs) {
          if (abortReason || Date.now() >= deadline) {
            results.push({
              jobId: job.jobId,
              symbol: job.symbol,
              timeframe: job.timeframe,
              pineId: job.pineId,
              pineVersion: job.pineVersion,
              name: job.name,
              requestedInputs: job.inputs,
              status: "skipped",
              qualityIssues: [abortReason ? "prior_chart_restore_failed" : "matrix_runtime_deadline_reached"],
              error: abortReason ?? "matrix soft runtime deadline reached before this job started",
              chartRestored: abortReason === null,
              referenceChartRestored: initialReferenceCharts.size === 0 || abortReason === null,
              strategyEvidence: null,
              regimeEvidence: null,
              correlationEvidence: null,
              evaluation: null,
            });
            continue;
          }

          const transaction = await withTemporaryChartState(
            tv,
            initialChart.index,
            { symbol: job.symbol, resolution: job.timeframe },
            async () => {
              const historyLoad = await loadAdditionalHistory(tv, loadMoreBars, initialChart.index);
              const history = await tv.getOhlcv(regimeDefinition.count, initialChart.index);
              if (history.symbol.toUpperCase() !== job.symbol ||
                  normalizeResolution(history.resolution) !== job.timeframe) {
                throw new Error(`OHLC evidence does not match regime matrix job ${job.jobId}`);
              }
              const regimes = computeMarketRegimes({
                bars: history.bars,
                symbol: history.symbol,
                timeframe: history.resolution,
                ...regimeDefinition,
                observationLimit: MAX_MARKET_REGIME_OBSERVATIONS,
              });
              const run = await collectExperimentVariant(
                { pineId: job.pineId, inputs: job.inputs },
                job.pineVersion,
                { symbol: job.symbol, timeframe: job.timeframe },
              );
              let correlationCapture: {
                evidence: Awaited<ReturnType<typeof readStrategyCorrelationRegime>>;
                historyLoad: AdditionalHistoryLoad | null;
                referenceTimeframeSwitched: boolean;
                referenceSymbolSwitched: boolean;
              } | null = null;
              if (job.correlationRegime !== undefined) {
                const corr = job.correlationRegime;
                const primaryBinding = { index: initialChart.index, symbol: job.symbol, timeframe: job.timeframe };
                const currentContext = await tv.getChartContext();
                const refChart = currentContext.charts.find((c) => c.index === corr.referenceChartIndex);
                if (!refChart) {
                  throw new Error(`correlation reference chart pane ${corr.referenceChartIndex} not found`);
                }
                const needsTimeframeSwitch = corr.allowReferenceTimeframeSwitch === true &&
                  normalizeResolution(refChart.resolution) !== job.timeframe;
                const needsSymbolSwitch = corr.allowReferenceSymbolSwitch === true &&
                  refChart.symbol.toUpperCase() !== corr.referenceSymbol;

                if (needsTimeframeSwitch || needsSymbolSwitch) {
                  const targetRefSymbol = corr.referenceSymbol;
                  const targetRefResolution = needsTimeframeSwitch ? job.timeframe : refChart.resolution;
                  const referenceTransaction = await withTemporaryChartState(
                    tv,
                    corr.referenceChartIndex,
                    { symbol: targetRefSymbol, resolution: targetRefResolution },
                    async () => {
                      const historyLoad = await loadAdditionalHistory(tv, loadMoreBars, corr.referenceChartIndex);
                      const evidence = await readStrategyCorrelationRegime(
                        {
                          reference_chart_index: corr.referenceChartIndex,
                          expected_reference_symbol: corr.referenceSymbol,
                          count: corr.count,
                          window: corr.window,
                          strong_threshold: corr.strongThreshold,
                          neutral_threshold: corr.neutralThreshold,
                          max_age_bars: corr.maximumAgeBars,
                        },
                        primaryBinding,
                      );
                      return { evidence, historyLoad };
                    },
                  );
                  if (referenceTransaction.operationError || !referenceTransaction.restored || !referenceTransaction.value) {
                    const operationMessage = referenceTransaction.operationError instanceof Error
                      ? referenceTransaction.operationError.message
                      : referenceTransaction.operationError ? String(referenceTransaction.operationError) : null;
                    const restoreMessage = referenceTransaction.restoreError instanceof Error
                      ? referenceTransaction.restoreError.message
                      : referenceTransaction.restoreError ? String(referenceTransaction.restoreError) : null;
                    throw new Error(`correlation reference transaction failed${operationMessage ? ` (${operationMessage})` : ""}${restoreMessage ? `; restore failed (${restoreMessage})` : ""}`);
                  }
                  const initialRefFp = initialReferenceCharts.get(corr.referenceChartIndex);
                  const referenceAfterCapture = chartFingerprintAt(
                    await tv.getChartContext(), corr.referenceChartIndex,
                  );
                  if (initialRefFp && JSON.stringify(referenceAfterCapture) !== JSON.stringify(initialRefFp)) {
                    throw new Error("correlation reference chart fingerprint differs after temporary capture");
                  }
                  correlationCapture = {
                    evidence: referenceTransaction.value.evidence,
                    historyLoad: referenceTransaction.value.historyLoad,
                    referenceTimeframeSwitched: needsTimeframeSwitch,
                    referenceSymbolSwitched: needsSymbolSwitch,
                  };
                } else {
                  if (refChart.symbol.toUpperCase() !== corr.referenceSymbol) {
                    throw new Error(`correlation reference chart symbol (${refChart.symbol}) does not match expected (${corr.referenceSymbol}); allow_reference_symbol_switch=true is required to switch`);
                  }
                  correlationCapture = {
                    evidence: await readStrategyCorrelationRegime(
                      {
                        reference_chart_index: corr.referenceChartIndex,
                        expected_reference_symbol: corr.referenceSymbol,
                        count: corr.count,
                        window: corr.window,
                        strong_threshold: corr.strongThreshold,
                        neutral_threshold: corr.neutralThreshold,
                        max_age_bars: corr.maximumAgeBars,
                      },
                      primaryBinding,
                    ),
                    historyLoad: null,
                    referenceTimeframeSwitched: false,
                    referenceSymbolSwitched: false,
                  };
                }
              }
              const evaluation = run.evidence ? evaluateStrategyByRegime({
                ledger: run.evidence.ledger,
                observations: regimes.observations,
                timeframe: history.resolution,
                ...joinDefinition,
                correlationRegime: correlationCapture === null ? undefined : {
                  referenceSymbol: correlationCapture.evidence.definition.referenceSymbol,
                  observations: correlationCapture.evidence.correlation.observations,
                  maximumAgeBars: correlationCapture.evidence.definition.maximumAgeBars,
                  window: correlationCapture.evidence.definition.window,
                  strongThreshold: correlationCapture.evidence.definition.strongThreshold,
                  neutralThreshold: correlationCapture.evidence.definition.neutralThreshold,
                },
              }) : null;
              return { historyLoad, history, regimes, correlationCapture, run, evaluation };
            },
          );
          let afterJob: ReturnType<typeof chartFingerprint> | null = null;
          let allReferenceChartsRestored = true;
          let fingerprintError: string | null = null;
          try {
            const currentContext = await tv.getChartContext();
            afterJob = chartFingerprintAt(currentContext, initialChart.index);
            for (const [refIdx, initialRefFp] of initialReferenceCharts) {
              const currentRefFp = chartFingerprintAt(currentContext, refIdx);
              if (JSON.stringify(currentRefFp) !== JSON.stringify(initialRefFp)) {
                allReferenceChartsRestored = false;
                break;
              }
            }
          } catch (err) {
            fingerprintError = redactSecrets(err instanceof Error ? err.message : String(err));
          }
          const referenceChartRestored = allReferenceChartsRestored;
          const chartRestored = transaction.restored && afterJob !== null && referenceChartRestored &&
            JSON.stringify(afterJob) === JSON.stringify(initialChart);
          if (!chartRestored) {
            const restoreMessage = transaction.restoreError instanceof Error
              ? transaction.restoreError.message
              : transaction.restoreError
                ? String(transaction.restoreError)
                : fingerprintError ?? "chart fingerprint differs from its pre-matrix state";
            abortReason = `chart restore failed after ${job.jobId}: ${redactSecrets(restoreMessage)}`;
          }
          const operationError = transaction.operationError
            ? redactSecrets(transaction.operationError instanceof Error
              ? transaction.operationError.message
              : String(transaction.operationError))
            : null;
          const value = transaction.value;
          const referenceHistoryLoad = value?.correlationCapture
            ? value.correlationCapture.historyLoad ?? invariantReferenceHistoryLoadsByChart.get(
              value.correlationCapture.evidence.definition.referenceChartIndex)
            : undefined;
          const qualityIssues = [...new Set([
            ...(value?.regimes.qualityIssues ?? []),
            ...(value?.correlationCapture?.evidence.correlation.qualityIssues ?? []),
            ...(value?.evaluation?.qualityIssues ?? []),
            ...(value && !value.historyLoad.requestedCountReached ? ["job_history_request_unmet"] : []),
            ...(referenceHistoryLoad && !referenceHistoryLoad.requestedCountReached ? ["reference_history_request_unmet"] : []),
            ...(value?.correlationCapture && loadMoreBars > 0 && !referenceHistoryLoad ? ["reference_history_not_loaded"] : []),
            ...(operationError || value?.run.error || !value?.run.evidence ? ["strategy_or_regime_evidence_unavailable"] : []),
            ...(value?.run.cleanupError ? ["strategy_cleanup_failed"] : []),
            ...(chartRestored ? [] : ["chart_state_restore_failed"]),
          ])];
          const status = !chartRestored
            ? "restore_failed"
            : operationError || !value
              ? "failed"
              : value.run.cleanupError
                ? "cleanup_failed"
                : value.run.error || !value.run.evidence || value.evaluation?.status === "blocked"
                  ? "blocked"
                  : qualityIssues.length === 0 && value.evaluation?.status === "complete"
                    ? "complete"
                    : "partial";
          results.push({
            jobId: job.jobId,
            symbol: job.symbol,
            timeframe: job.timeframe,
            pineId: job.pineId,
            pineVersion: job.pineVersion,
            name: job.name,
            requestedInputs: job.inputs,
            status,
            qualityIssues,
            error: operationError ?? value?.run.error ?? (chartRestored ? null : abortReason),
            chartRestored,
            referenceChartRestored,
            strategyEvidence: value ? {
              ledgerId: value.run.evidence?.ledger.ledgerId ?? null,
              reportDateRange: value.run.evidence?.ledger.dateRange ?? null,
              currency: value.run.evidence?.ledger.currency ?? null,
              ledgerTrades: value.run.evidence?.ledger.trades.length ?? null,
              cleanupError: value.run.cleanupError,
            } : null,
            regimeEvidence: value ? {
              methodologyVersion: value.regimes.methodologyVersion,
              status: value.regimes.status,
              sample: value.regimes.sample,
              quality: value.regimes.quality,
              qualityIssues: value.regimes.qualityIssues,
              distribution: value.regimes.distribution,
              source: {
                requestedBars: regimeDefinition.count,
                historyLoad: summarizeHistoryLoad(value.historyLoad),
                returnedBars: value.history.bars.length,
                from: value.history.bars[0]?.timeIso ?? null,
                to: value.history.bars.at(-1)?.timeIso ?? null,
              },
            } : null,
            correlationEvidence: value?.correlationCapture === null || value?.correlationCapture === undefined ? null : {
              methodologyVersion: value.correlationCapture.evidence.correlation.methodologyVersion,
              alignmentPolicy: value.correlationCapture.evidence.correlation.alignmentPolicy,
              referenceChartIndex: value.correlationCapture.evidence.definition.referenceChartIndex,
              referenceSymbol: value.correlationCapture.evidence.definition.referenceSymbol,
              sample: value.correlationCapture.evidence.correlation.sample,
              quality: value.correlationCapture.evidence.correlation.quality,
              qualityIssues: value.correlationCapture.evidence.correlation.qualityIssues,
              referenceTimeframeSwitched: value.correlationCapture.referenceTimeframeSwitched,
              source: {
                historyLoad: summarizeHistoryLoad(value.correlationCapture.historyLoad),
                invariantHistoryLoad: invariantReferenceHistoryLoadsByChart.has(
                  value.correlationCapture.evidence.definition.referenceChartIndex)
                  ? summarizeHistoryLoad(invariantReferenceHistoryLoadsByChart.get(
                    value.correlationCapture.evidence.definition.referenceChartIndex)) : null,
              },
            },
            evaluation: value?.evaluation ?? null,
          });
        }

        let finalChart: ReturnType<typeof chartFingerprint> | null = null;
        let allFinalReferenceChartsRestored = true;
        try {
          const currentContext = await tv.getChartContext();
          finalChart = chartFingerprintAt(currentContext, initialChart.index);
          for (const [refIdx, initialRefFp] of initialReferenceCharts) {
            const currentRefFp = chartFingerprintAt(currentContext, refIdx);
            if (JSON.stringify(currentRefFp) !== JSON.stringify(initialRefFp)) {
              allFinalReferenceChartsRestored = false;
              break;
            }
          }
        } catch {
          // A per-job failure carries the actionable redacted error.
        }
        const referenceChartRestored = allFinalReferenceChartsRestored;
        const chartRestored = finalChart !== null && referenceChartRestored &&
          JSON.stringify(finalChart) === JSON.stringify(initialChart);
        const counts = results.reduce<Record<string, number>>((acc, result) => {
          const key = String(result.status);
          acc[key] = (acc[key] ?? 0) + 1;
          return acc;
        }, {});
        const jobsWithQualityIssues = results.filter((result) =>
          Array.isArray(result.qualityIssues) && result.qualityIssues.length > 0).length;
        const allEvaluated = results.every((result) => result.status === "complete" || result.status === "partial");
        const allComplete = results.every((result) => result.status === "complete");
        return jsonResult({
          dryRun: false,
          status: !chartRestored || counts.restore_failed ? "blocked" : allComplete ? "complete" : "partial",
          ...preview,
          results,
          counts,
          jobsWithQualityIssues,
          qualityIssues: [
            ...(jobsWithQualityIssues > 0 ? ["one_or_more_jobs_have_quality_issues"] : []),
            ...(allEvaluated ? [] : ["one_or_more_jobs_not_evaluated"]),
            ...(counts.cleanup_failed ? ["one_or_more_job_cleanups_failed"] : []),
            ...(counts.restore_failed || !chartRestored ? ["chart_state_restore_failed"] : []),
            ...(counts.skipped ? ["one_or_more_jobs_were_skipped"] : []),
          ],
          elapsedMilliseconds: Date.now() - startedAt,
          correlationReferenceHistoryLoad: initialReferenceCharts.size === 0 ? null : {
            ...(correlation_regime !== undefined ? { chartIndex: correlation_regime.reference_chart_index } : { referenceChartIndices: [...initialReferenceCharts.keys()] }),
            requestedBars: loadMoreBars,
            ...(onceBeforeJobs ? {
              ...summarizeHistoryLoad(invariantReferenceHistoryLoadsByChart.get(
                correlation_regime!.reference_chart_index)),
            } : {
              perJobBeforeCapture,
            }),
          },
          invariantReferenceHistoryLoads: invariantReferenceChartIndices.map((chartIndex) => {
            return {
              chartIndex,
              ...summarizeHistoryLoad(invariantReferenceHistoryLoadsByChart.get(chartIndex)),
            };
          }),
          chartStateAfter: {
            fingerprint: finalChart,
            restored: chartRestored,
            referenceRestored: referenceChartRestored,
          },
          limitations: [
            "Every job uses the same explicit regime and join thresholds; no threshold is optimized per market.",
            "Results retain their native Strategy Tester currencies and are not aggregated into a portfolio metric.",
            "Regime groups are descriptive evidence and are never ranked or adopted automatically.",
            "Correlation evidence is collected serially per job; invariant reference panes keep their pre-matrix symbol and timeframe, and any pane a job switches is restored before the next job starts.",
          ],
        });
      } catch (err) {
        return errorResult(err);
      }
    }),
  );

  server.registerTool(
    "get_indicator_values",
    {
      description:
        "Get recent plot values of indicators (studies) on a TradingView chart — e.g. " +
        "signal levels, bands, oscillator readings. Plot names come from the indicator's " +
        "own style titles. Cosmetic plots (colors, alert flags) are excluded by default. " +
        "Use get_chart_context first to see which indicators exist. Narrow to specific plots " +
        "with plot_titles, which is required above 500 bars so a long history stays readable.",
      inputSchema: {
        study_id: z
          .string()
          .regex(/^[\w$]{1,64}$/)
          .optional()
          .describe("Indicator id from get_chart_context. Default: all indicators"),
        count: z
          .number()
          .int()
          .min(1)
          .max(5000)
          .optional()
          .describe("Number of most recent bars to return per indicator. Above 500 requires plot_titles. Default: 10"),
        plot_titles: z
          .array(z.string().min(1).max(120))
          .min(1)
          .max(20)
          .optional()
          .describe("Only return these plots, matched case-insensitively on plot title or plot id"),
        chart_index: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Chart index in a multi-chart layout. Default: the active chart"),
        include_all_plots: z
          .boolean()
          .optional()
          .describe("Include cosmetic plots (colorers, alert conditions). Default: false"),
      },
    },
    async ({ study_id, count, chart_index, include_all_plots, plot_titles }) =>
      chartOperations.run(async () => {
        try {
        // Every plot over thousands of bars is large enough to be unusable, so a deep read has
        // to say which plots it wants rather than silently returning an unreadable payload.
        if ((count ?? 10) > 500 && plot_titles === undefined) {
          throw new Error("count above 500 requires plot_titles to narrow the returned plots");
        }
        return jsonResult(
          await tv.getIndicatorValues({
            studyId: study_id,
            count: count ?? 10,
            chartIndex: chart_index,
            includeAllPlots: include_all_plots ?? false,
            plotTitles: plot_titles,
          }),
        );
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "get_indicator_inputs",
    {
      description:
        "Get the input parameters (settings) of indicators on a TradingView chart, with " +
        "names, current values, defaults and tooltips — e.g. 'Pivot Length: 5'.",
      inputSchema: {
        study_id: z
          .string()
          .regex(/^[\w$]{1,64}$/)
          .optional()
          .describe("Indicator id from get_chart_context. Default: all indicators"),
        chart_index: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Chart index in a multi-chart layout. Default: the active chart"),
      },
    },
    async ({ study_id, chart_index }) =>
      chartOperations.run(async () => {
        try {
        return jsonResult(
          await tv.getIndicatorInputs({ studyId: study_id, chartIndex: chart_index }),
        );
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "set_indicator_input",
    {
      description:
        "Change input values of an indicator or strategy already on a chart — the write " +
        "counterpart to get_indicator_inputs. The Pine source is untouched, but the " +
        "study's input values on the chart remain changed until set back (this is a live " +
        "chart edit, like opening the study's Settings dialog, and may be captured by " +
        "TradingView's own layout autosave). Works for both plain indicators and " +
        "strategies (for a strategy, follow up with get_strategy_report to read the " +
        "recalculated backtest). Use this to A/B-test parameters without re-saving the " +
        "script each time, and restore the original values when done.",
      inputSchema: {
        study_id: z
          .string()
          .regex(/^[\w$]{1,64}$/)
          .describe("Indicator/strategy id from get_chart_context or add_pine_to_chart/run_backtest(keep_on_chart:true)"),
        inputs: z
          .array(
            z.object({
              id: z.string().regex(/^[\w$]{1,64}$/).describe("Input id from get_indicator_inputs"),
              value: z.union([z.number(), z.string(), z.boolean()]),
            }),
          )
          .min(1)
          .max(20)
          .describe("Inputs to change, e.g. [{id:'in_0', value:14}]. Get ids/current values from get_indicator_inputs"),
        chart_index: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Chart index in a multi-chart layout. Default: the active chart"),
      },
    },
    async ({ study_id, inputs, chart_index }) =>
      chartOperations.run(async () => {
        try {
          return jsonResult(
            await tv.setIndicatorInput(study_id, inputs, { chartIndex: chart_index }),
          );
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "get_indicator_graphics",
    {
      description:
        "Get drawing primitives (labels with text+price, trend lines, boxes/zones) that a " +
        "Pine indicator has drawn on a TradingView chart. This is how to read drawing-only " +
        "indicators (e.g. Elliott Wave labels, support/resistance lines, order blocks) that " +
        "have no numeric plots. Most recent primitives first. Times beyond the last bar are " +
        "extrapolated and flagged timeEstimated.",
      inputSchema: {
        study_id: z
          .string()
          .regex(/^[\w$]{1,64}$/)
          .optional()
          .describe("Indicator id from get_chart_context. Default: all indicators"),
        chart_index: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Chart index in a multi-chart layout. Default: the active chart"),
        limit_per_kind: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe("Max labels/lines/boxes each, most recent first. Default: 50"),
      },
    },
    async ({ study_id, chart_index, limit_per_kind }) =>
      chartOperations.run(async () => {
        try {
        return jsonResult(
          await tv.getIndicatorGraphics({
            studyId: study_id,
            chartIndex: chart_index,
            limitPerKind: limit_per_kind ?? 50,
          }),
        );
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "get_indicator_tables",
    {
      description:
        "Read tables drawn by Pine indicators on a TradingView chart (e.g. a " +
        "multi-timeframe trend dashboard in the corner) as text grids: grid[row][column] " +
        "plus the table's on-chart position. This is the only way to read table-only " +
        "summaries that have no plots or drawings.",
      inputSchema: {
        study_id: z
          .string()
          .regex(/^[\w$]{1,64}$/)
          .optional()
          .describe("Indicator id from get_chart_context. Default: all indicators"),
        chart_index: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Chart index in a multi-chart layout. Default: the active chart"),
      },
    },
    async ({ study_id, chart_index }) =>
      chartOperations.run(async () => {
        try {
        return jsonResult(
          withIndicatorTableHashes(await tv.getIndicatorTables({ studyId: study_id, chartIndex: chart_index })),
        );
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "run_indicator_table_study",
    {
      description: "Preview or run a bounded serial table measurement using one exact own saved Pine indicator version on an explicit chart. " +
        "Pages history until two consecutive empty observations (maximum 24 calls per symbol), waits for readiness, reads tables once, " +
        "returns table SHA-256 and explicit marker-cell comparisons, removes only its added study, and verifies symbol/timeframe/study-list restoration. " +
        "Dry-run by default; confirm=true is required. No Strategy Tester, orders, alerts, saved-source writes, or automatic adoption.",
      inputSchema: indicatorTableStudySchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (input, extra) => chartOperations.run(async () => {
      try { return jsonResult(await runIndicatorTableStudy(tv, input, { signal: extra.signal })); }
      catch (error) { return errorResult(error); }
    }),
  );

  server.registerTool(
    "load_more_history",
    {
      description:
        "Load more historical bars into a TradingView chart (like scrolling left), so that " +
        "get_ohlcv and get_indicator_values can see further back. The visible chart view is " +
        "not changed. By default makes one request. until_exhausted=true continues until two consecutive " +
        "requests add no bars, bounded by max_attempts. Returns aggregate growth, each load and stopReason " +
        "(consecutive_empty, attempt_limit, requested_count_reached); exhaustion is local to these attempts.",
      inputSchema: {
        count: z
          .number()
          .int()
          .min(1)
          .max(5000)
          .optional()
          .describe("How many additional bars to request. Default: 300"),
        chart_index: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Chart index in a multi-chart layout. Default: the active chart"),
        until_exhausted: z.boolean().optional()
          .describe("Repeat count-sized requests until two consecutive loads add no bars. Default: false"),
        max_attempts: z.number().int().min(1).max(MAX_HISTORY_LOAD_ATTEMPTS).optional()
          .describe("Default: 24 with until_exhausted, otherwise 1. With until_exhausted=false, repeat only until count bars have been added"),
      },
    },
    async ({ count, chart_index, until_exhausted, max_attempts }) =>
      chartOperations.run(async () => {
        try {
        const requested = count ?? 300;
        const history = await loadAdditionalHistory(tv, requested, chart_index, {
          untilExhausted: until_exhausted,
          maxAttempts: max_attempts ?? (until_exhausted ? MAX_HISTORY_LOAD_ATTEMPTS : 1),
        });
        return jsonResult({
          ...history.loads.at(-1)!,
          requested,
          barsBefore: history.loads[0].barsBefore,
          added: history.addedBars,
          attempts: history.loads.length,
          stopReason: history.stopReason,
          requestedCountReached: history.requestedCountReached,
          historyLoads: history.loads,
        });
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "list_pine_scripts",
    {
      description:
        "List the user's own saved Pine scripts (indicators and strategies) with their " +
        "pine_id, kind and version, cross-referenced with the charts: usedBy shows which " +
        "on-chart indicators are rendered from each script. Use this to find the pine_id " +
        "for get_pine_source. Read-only.",
      inputSchema: {},
    },
    async () =>
      chartOperations.run(async () => {
        try {
          return jsonResult(await tv.listPineScripts());
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "get_pine_source",
    {
      description:
        "Get the full Pine source code of one of the user's OWN saved scripts, for " +
        "review or improvement suggestions. Only 'USER;...' ids from list_pine_scripts " +
        "are accepted; published/protected third-party scripts are refused. Includes the returned " +
        "version, update metadata when available, and the LF-normalized source SHA-256. Read-only — " +
        "editing or saving scripts is not supported. With bounded_hash_ledger_id and " +
        "bounded_hash_report_state_sha256 from a get_strategy_trade_ledger identity read, it " +
        "returns only byte counts and SHA-256 hashes of that fixed version (no source text, " +
        "128 KiB response cap), once per identity read.",
      inputSchema: {
        pine_id: z
          .string()
          .regex(/^USER;[\w]{8,64}$/)
          .describe("Script id from list_pine_scripts, e.g. 'USER;adc40b1dfee344f19412f1ae9af74f3f'"),
        version: z
          .string()
          .regex(/^(last|[0-9]{1,6}(\.[0-9]{1,3})?)$/)
          .optional()
          .describe("Version to fetch, e.g. '3'. Default: 'last'. Older versions are how you revert a bad save"),
        bounded_hash_ledger_id: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional()
          .describe("Verify only hashes of the fixed version associated with a prior identity-only ledger read; 128 KiB response cap"),
        bounded_hash_report_state_sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional()
          .describe("The report-state hash returned by the same identity-only ledger read"),
      },
    },
    async ({ pine_id, version, bounded_hash_ledger_id, bounded_hash_report_state_sha256 }) => {
      try {
        if (bounded_hash_ledger_id !== undefined || bounded_hash_report_state_sha256 !== undefined) {
          const evidence = fixedPineEvidence;
          if (!evidence || !version || version === "last" || evidence.ledgerId !== bounded_hash_ledger_id ||
              evidence.reportStateSha256 !== bounded_hash_report_state_sha256 ||
              evidence.pineId !== pine_id || evidence.pineVersion !== version) {
            throw new Error("bounded Pine hashing requires matching identity evidence and a fixed version");
          }
          fixedPineEvidence = undefined;
          return jsonResult(await tv.getFixedPineSourceHashes(pine_id, version), true);
        }
        return jsonResult(withPineSourceHash(await tv.getPineSource(pine_id, version ?? "last")));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "get_analysis_overlay_template",
    {
      description:
        "Get the audited generic Pine overlay used to render a structured market analysis " +
        "(entry zone, confirmation, invalidation, stop, targets, confidence and expiry). " +
        "Read-only: pass the returned source to save_pine_script, then add_pine_to_chart once; " +
        "subsequent analyses should update that study with apply_analysis_overlay.",
      inputSchema: {},
    },
    async () =>
      jsonResult({
        name: ANALYSIS_OVERLAY_NAME,
        version: ANALYSIS_OVERLAY_VERSION,
        source: ANALYSIS_OVERLAY_SOURCE,
        inputContract: ANALYSIS_OVERLAY_INPUTS,
        setup: [
          "Save this source with save_pine_script (dry-run, then confirm).",
          "Add the resulting pine_id once with add_pine_to_chart.",
          "Use the returned study_id with apply_analysis_overlay.",
        ],
      }),
  );

  server.registerTool(
    "get_volume_profile_context_template",
    {
      description:
        "Get the audited Pine template that exposes only a completed exchange-trading-day " +
        "chart-bar volume-allocation profile's prior POC, VAH and VAL as readable plots. It does not claim " +
        "Bid/Ask order flow or institutional activity. Save it with save_pine_script, add it " +
        "once with add_pine_to_chart, then use get_volume_profile_context.",
      inputSchema: {},
    },
    async () =>
      jsonResult({
        name: VOLUME_PROFILE_CONTEXT_NAME,
        version: VOLUME_PROFILE_CONTEXT_VERSION,
        source: VOLUME_PROFILE_CONTEXT_SOURCE,
        inputContract: VOLUME_PROFILE_CONTEXT_INPUTS,
        setup: [
          "Save this source with save_pine_script (dry-run, then confirm).",
          "Add the resulting pine_id once with add_pine_to_chart.",
          "Declare Volume Type from the actual symbol/data provider before using a result.",
          "Use get_volume_profile_context with the returned study_id; it accepts completed profiles only.",
        ],
      }),
  );

  server.registerTool(
    "get_volume_profile_context",
    {
      description:
        "Read a completed prior-session POC, VAH and VAL only from the exact audited Bushido " +
        "Volume Profile Context Pine template. The saved source, study placement, symbol and " +
        "timeframe are verified fail-closed. Results describe a volume-derived price-level " +
        "context, not direct large-order, Bid/Ask, or order-flow evidence.",
      inputSchema: {
        pine_id: z.string().regex(/^USER;[\w]{8,64}$/).describe("Saved audited template id"),
        study_id: z.string().regex(/^[\w$]{1,64}$/).describe("On-chart instance id"),
        expected_symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.string().regex(/^[A-Za-z0-9]{1,8}$/),
        chart_index: z.number().int().min(0).optional(),
      },
    },
    async ({ pine_id, study_id, expected_symbol, expected_timeframe, chart_index }) =>
      chartOperations.run(async () => {
        try {
          const context = await tv.getChartContext();
          const chart = resolveAnalysisChart(context, chart_index, expected_symbol, expected_timeframe);
          const scripts = await tv.listPineScripts();
          const script = scripts.find((candidate) => candidate.pineId === pine_id);
          if (!script || script.name !== VOLUME_PROFILE_CONTEXT_NAME || script.kind !== "study") {
            throw new Error(`${pine_id} is not the ${VOLUME_PROFILE_CONTEXT_NAME} study`);
          }
          const usage = script.usedBy.find(
            (candidate) => candidate.chartIndex === chart.index && candidate.studyId === study_id,
          );
          if (!usage) {
            throw new Error(`study ${study_id} is not an on-chart instance of ${pine_id} on chart ${chart.index}`);
          }
          if (!script.version || usage.version !== script.version) {
            throw new Error(`study ${study_id} is not the latest saved ${VOLUME_PROFILE_CONTEXT_NAME} version`);
          }
          const source = await tv.getPineSource(pine_id, "last");
          if (source.source.replace(/\r\n/g, "\n") !== VOLUME_PROFILE_CONTEXT_SOURCE.replace(/\r\n/g, "\n")) {
            throw new Error(`${pine_id} latest source does not match the audited volume-profile template`);
          }
          const inputs = assertVolumeProfileContextStudy(
            await tv.getIndicatorInputs({ studyId: study_id, chartIndex: chart.index }),
            study_id,
          );
          const values = await tv.getIndicatorValues({
            studyId: study_id,
            chartIndex: chart.index,
            count: 2,
            plotTitles: [...VOLUME_PROFILE_CONTEXT_PLOTS],
          });
          const parsed = parseVolumeProfileContext(inputs, values);
          return jsonResult({
            ...parsed,
            templateVersion: VOLUME_PROFILE_CONTEXT_VERSION,
            pineId: pine_id,
            pineVersion: script.version,
            studyId: study_id,
            chartIndex: chart.index,
            symbol: chart.symbol,
            timeframe: chart.resolution,
            semantics: "completed_chart_bar_volume_range_allocation_profile_proxy",
          });
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "get_price_action_context_template",
    {
      description:
        "Get the audited Pine template that marks pin bars, engulfing bars and 20-bar sweeps, and " +
        "exposes each as a readable plot. Marks and alerts are gated on bar close, so nothing " +
        "appears intrabar and then disappears. Save it with save_pine_script, add it once with " +
        "add_pine_to_chart, then use get_price_action_context.",
      inputSchema: {},
    },
    async () =>
      jsonResult({
        name: PRICE_ACTION_CONTEXT_NAME,
        version: PRICE_ACTION_CONTEXT_VERSION,
        source: PRICE_ACTION_CONTEXT_SOURCE,
        inputContract: PRICE_ACTION_CONTEXT_INPUTS,
        alertConditions: PRICE_ACTION_CONTEXT_ALERTS,
        setup: [
          "Save this source with save_pine_script (dry-run, then confirm).",
          "Add the resulting pine_id once with add_pine_to_chart.",
          "Use get_price_action_context with the returned study_id to read the latest bar.",
          "Alerts are created in the TradingView alert dialog, not by this server: pick one of the " +
            "six named conditions, or Any alert() function call to catch all three patterns at once.",
        ],
        limitations: [
          "These are chart patterns, not evidence about order flow or intent.",
          "Measured over six symbols and ten years of M15 bars, pin bars and engulfing bars both " +
            "return about -0.2bps at every horizon as naked entries and sweeps straddle zero, " +
            "before costs. Use run_price_action_pattern_study to reproduce that on any series.",
        ],
      }),
  );

  server.registerTool(
    "get_price_action_context",
    {
      description:
        "Read the latest bar's pin-bar, engulfing and sweep readings only from the exact audited " +
        "Bushido Price Action Context Pine template. The saved source, study placement, symbol and " +
        "timeframe are verified fail-closed, and so are the study inputs: a study with Confirm On " +
        "Bar Close switched off is refused, because its signals can change after being read. Any " +
        "other departure from the audited defaults is reported in settings and flagged in " +
        "qualityIssues. A signal of 0 on an unconfirmed bar means the bar has not closed yet, not " +
        "that the pattern is absent.",
      inputSchema: {
        pine_id: z.string().regex(/^USER;[\w]{8,64}$/).describe("Saved audited template id"),
        study_id: z.string().regex(/^[\w$]{1,64}$/).describe("On-chart instance id"),
        expected_symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.string().regex(/^[A-Za-z0-9]{1,8}$/),
        chart_index: z.number().int().min(0).optional(),
      },
    },
    async ({ pine_id, study_id, expected_symbol, expected_timeframe, chart_index }) =>
      chartOperations.run(async () => {
        try {
          const context = await tv.getChartContext();
          const chart = resolveAnalysisChart(context, chart_index, expected_symbol, expected_timeframe);
          const scripts = await tv.listPineScripts();
          const script = scripts.find((candidate) => candidate.pineId === pine_id);
          if (!script || script.name !== PRICE_ACTION_CONTEXT_NAME || script.kind !== "study") {
            throw new Error(`${pine_id} is not the ${PRICE_ACTION_CONTEXT_NAME} study`);
          }
          const usage = script.usedBy.find(
            (candidate) => candidate.chartIndex === chart.index && candidate.studyId === study_id,
          );
          if (!usage) {
            throw new Error(`study ${study_id} is not an on-chart instance of ${pine_id} on chart ${chart.index}`);
          }
          if (!script.version || usage.version !== script.version) {
            throw new Error(`study ${study_id} is not the latest saved ${PRICE_ACTION_CONTEXT_NAME} version`);
          }
          const source = await tv.getPineSource(pine_id, "last");
          if (source.source.replace(/\r\n/g, "\n") !== PRICE_ACTION_CONTEXT_SOURCE.replace(/\r\n/g, "\n")) {
            throw new Error(`${pine_id} latest source does not match the audited price-action template`);
          }
          const inputs = assertPriceActionContextStudy(
            await tv.getIndicatorInputs({ studyId: study_id, chartIndex: chart.index }),
            study_id,
          );
          const values = await tv.getIndicatorValues({
            studyId: study_id,
            chartIndex: chart.index,
            count: 2,
            plotTitles: [...PRICE_ACTION_CONTEXT_PLOTS],
          });
          const parsed = parsePriceActionContext(inputs, values);
          return jsonResult({
            ...parsed,
            templateVersion: PRICE_ACTION_CONTEXT_VERSION,
            pineId: pine_id,
            pineVersion: script.version,
            studyId: study_id,
            chartIndex: chart.index,
            symbol: chart.symbol,
            timeframe: chart.resolution,
            semantics: "single_bar_shape_patterns_with_a_twenty_bar_sweep_reference",
          });
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "run_price_action_pattern_study",
    {
      description:
        "Measure what the three price-action patterns are worth as naked entries on the chart's own " +
        "bars: enter at the signal bar's close in the direction the pattern reads, exit h bars " +
        "later, with no stop, target or filter. Uses the same rules as the Pine template at its " +
        "default settings. Reports each pattern's forward return with an IID normal-approximation " +
        "interval for description only alongside the " +
        "clock hours it fires in and what any bar in those hours does anyway, because a pattern " +
        "that only fires at a session boundary will otherwise report that boundary as an effect.",
      inputSchema: {
        expected_symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.string().regex(/^[A-Za-z0-9]{1,8}$/),
        count: z.number().int().min(200).max(5000).default(5000)
          .describe("Bars to read. More bars is a longer sample, never a different rule."),
        chart_index: z.number().int().min(0).optional(),
      },
    },
    async ({ expected_symbol, expected_timeframe, count, chart_index }) =>
      chartOperations.run(async () => {
        try {
          const context = await tv.getChartContext();
          const chart = resolveAnalysisChart(context, chart_index, expected_symbol, expected_timeframe);
          // A chart holds a few hundred bars until it is paged back, so reading it once would answer
          // a five-thousand-bar request with a fortnight of history and no sign that it had.
          const { history, coverage } = await loadRequiredHistory(tv, chart.index, count);
          const study = runPriceActionPatternStudy({
            bars: history.bars,
            symbol: history.symbol,
            timeframe: history.resolution,
          });
          return jsonResult({
            ...study,
            qualityIssues: coverage.sufficient
              ? study.qualityIssues
              : [...study.qualityIssues, `requested_history_not_loaded:${coverage.finalBars}_of_${count}`],
            coverage,
            requestedBars: count,
            returnedBars: history.bars.length,
            chartIndex: chart.index,
            interpretation:
              "The reported interval assumes independent returns, while pattern events and their " +
              "forward windows overlap. It is descriptive only and cannot establish an edge or a " +
              "candidate; use a separately frozen non-overlapping, autocorrelation-robust study " +
              "before considering adoption. hourMatchedAbsoluteMoveBps is a scale, not " +
              "a threshold: it is how far any bar in the same hours travels over the same horizon, " +
              "so it says whether the mean is large next to the movement already there. It is an " +
              "absolute move against a signed mean, so nothing can ever exceed it and no result " +
              "should be judged by trying.",
          });
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "run_volume_profile_reaction_study",
    {
      description:
        "Run one frozen descriptive #61b reaction-study variant on CME exchange-volume chart bars and the exact " +
        "audited Bushido Volume Profile Context proxy. The 240-minute v1 and 60-minute v1 variants are separate " +
        "methodologies and their evidence must not be combined. Both fix " +
        "24 rows, 70% value area, four rejection/acceptance branches, horizons 1/2/4/8 and a 20 bps " +
        "descriptive target. It also compares each branch with non-event bars in the same prior-closed " +
        "directional-plus-volatility regime, standardized to the event regime mix. It verifies source, " +
        "placement, inputs, symbol and timeframe and never ranks or adopts a branch. Native VP, order " +
        "flow and assumed fills are explicitly out of scope.",
      inputSchema: {
        pine_id: z.string().regex(/^USER;[\w]{8,64}$/),
        study_id: z.string().regex(/^[\w$]{1,64}$/),
        expected_symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.enum(["240", "60"]),
        chart_index: z.number().int().min(0).optional(),
        count: z.number().int().min(100).max(15_000).optional()
          .describe("Most recent closed chart/profile rows. Default: 5000; the 60-minute variant supports up to 15,000 after explicit history loading"),
        signal_from: CANONICAL_ISO_TIMESTAMP_SCHEMA.optional(),
        signal_to: CANONICAL_ISO_TIMESTAMP_SCHEMA.optional(),
        folds: z.array(z.object({
          fold_id: z.string().regex(/^[\w.:-]{1,80}$/),
          from: CANONICAL_ISO_TIMESTAMP_SCHEMA,
          to: CANONICAL_ISO_TIMESTAMP_SCHEMA,
        })).max(12).optional(),
        event_limit: z.number().int().min(0).max(500).optional(),
      },
    },
    async ({ pine_id, study_id, expected_symbol, expected_timeframe, chart_index, count,
      signal_from, signal_to, folds, event_limit }) => chartOperations.run(async () => {
      try {
        if (expected_timeframe === "240" && (count ?? 5000) > 5000) {
          throw new Error("the 240-minute #61b v1 contract allows at most 5000 bars; use the separate 60-minute variant for up to 15000");
        }
        const context = await tv.getChartContext();
        const chart = resolveAnalysisChart(context, chart_index, expected_symbol, expected_timeframe);
        const replay = await tv.getReplayStatus();
        if (replay.started || replay.toolbarVisible) {
          throw new Error("volume-profile reaction study is blocked while Bar Replay is active");
        }
        const scripts = await tv.listPineScripts();
        const script = scripts.find((candidate) => candidate.pineId === pine_id);
        if (!script || script.name !== VOLUME_PROFILE_CONTEXT_NAME || script.kind !== "study") {
          throw new Error(`${pine_id} is not the ${VOLUME_PROFILE_CONTEXT_NAME} study`);
        }
        const usage = script.usedBy.find(
          (candidate) => candidate.chartIndex === chart.index && candidate.studyId === study_id,
        );
        if (!usage || !script.version || usage.version !== script.version) {
          throw new Error(`study ${study_id} is not the latest ${VOLUME_PROFILE_CONTEXT_NAME} instance on chart ${chart.index}`);
        }
        const source = await tv.getPineSource(pine_id, "last");
        if (source.source.replace(/\r\n/g, "\n") !== VOLUME_PROFILE_CONTEXT_SOURCE.replace(/\r\n/g, "\n")) {
          throw new Error(`${pine_id} latest source does not match the audited volume-profile template`);
        }
        const inputRows = assertVolumeProfileContextStudy(
          await tv.getIndicatorInputs({ studyId: study_id, chartIndex: chart.index }),
          study_id,
        );
        const input = new Map(inputRows.inputs.map((item) => [item.id, item.value]));
        if (input.get("in_0") !== 24 || input.get("in_1") !== 70 ||
            input.get("in_2") !== "exchange_reported_volume") {
            throw new Error("#61b requires Rows=24, Value Area %=70 and exchange_reported_volume");
        }
        const requested = count ?? 5000;
        const [history, values] = await Promise.all([
          tv.getOhlcv(requested, chart.index),
          tv.getIndicatorValues({
            studyId: study_id,
            chartIndex: chart.index,
            count: requested,
            plotTitles: [...VOLUME_PROFILE_CONTEXT_PLOTS],
          }),
        ]);
        if (history.symbol.toUpperCase() !== expected_symbol.toUpperCase() ||
            normalizeResolution(history.resolution) !== normalizeResolution(expected_timeframe)) {
          throw new Error("OHLC evidence does not match the bound #61b chart variant");
        }
        const studyInput = {
          bars: history.bars,
          indicatorValues: values,
          studyId: study_id,
          symbol: history.symbol,
          timeframe: history.resolution,
          signalFrom: signal_from ?? null,
          signalTo: signal_to ?? null,
          folds: (folds ?? []).map((fold) => ({ foldId: fold.fold_id, from: fold.from, to: fold.to })),
          eventLimit: event_limit ?? 50,
        };
        const result = expected_timeframe === "60"
          ? runVolumeProfileReactionStudy1h(studyInput)
          : runVolumeProfileReactionStudy(studyInput);
        return jsonResult({
          ...result,
          source: {
            chartIndex: chart.index,
            requestedBars: requested,
            returnedBars: history.bars.length,
            returnedProfileRows: values[0]?.bars.length ?? 0,
            from: history.bars[0]?.timeIso ?? null,
            to: history.bars.at(-1)?.timeIso ?? null,
            pineId: pine_id,
            pineVersion: script.version,
            studyId: study_id,
            studyVariant: expected_timeframe === "60" ? "1h_v1" : "4h_v1",
          },
        });
      } catch (err) {
        return errorResult(err);
      }
    }),
  );

  server.registerTool(
    "run_volume_profile_poc_reversion_study",
    {
      description:
        "Run the separately frozen descriptive #61b 60-minute POC-reversion study on CME exchange-volume " +
        "chart bars and the exact audited Bushido Volume Profile Context proxy. A signal is the first completed " +
        "close outside VAH or VAL and at least 20 bps from the completed prior POC; it measures return toward " +
        "that POC, POC-touch frequency, and a same-prior-regime non-event baseline. This is not the VAH/VAL " +
        "reaction study and its evidence must not be combined with that population. It is descriptive only and " +
        "never ranks or adopts a branch.",
      inputSchema: {
        pine_id: z.string().regex(/^USER;[\w]{8,64}$/),
        study_id: z.string().regex(/^[\w$]{1,64}$/),
        expected_symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.literal("60"),
        chart_index: z.number().int().min(0).optional(),
        count: z.number().int().min(100).max(15_000).optional()
          .describe("Most recent closed chart/profile rows. Default: 5000; up to 15000 after explicit history loading"),
        signal_from: CANONICAL_ISO_TIMESTAMP_SCHEMA.optional(),
        signal_to: CANONICAL_ISO_TIMESTAMP_SCHEMA.optional(),
        folds: z.array(z.object({
          fold_id: z.string().regex(/^[\w.:-]{1,80}$/),
          from: CANONICAL_ISO_TIMESTAMP_SCHEMA,
          to: CANONICAL_ISO_TIMESTAMP_SCHEMA,
        })).max(12).optional(),
        event_limit: z.number().int().min(0).max(500).optional(),
      },
    },
    async ({ pine_id, study_id, expected_symbol, expected_timeframe, chart_index, count,
      signal_from, signal_to, folds, event_limit }) => chartOperations.run(async () => {
      try {
        const context = await tv.getChartContext();
        const chart = resolveAnalysisChart(context, chart_index, expected_symbol, expected_timeframe);
        const replay = await tv.getReplayStatus();
        if (replay.started || replay.toolbarVisible) throw new Error("volume-profile POC reversion study is blocked while Bar Replay is active");
        const scripts = await tv.listPineScripts();
        const script = scripts.find((candidate) => candidate.pineId === pine_id);
        if (!script || script.name !== VOLUME_PROFILE_CONTEXT_NAME || script.kind !== "study") {
          throw new Error(`${pine_id} is not the ${VOLUME_PROFILE_CONTEXT_NAME} study`);
        }
        const usage = script.usedBy.find((candidate) => candidate.chartIndex === chart.index && candidate.studyId === study_id);
        if (!usage || !script.version || usage.version !== script.version) {
          throw new Error(`study ${study_id} is not the latest ${VOLUME_PROFILE_CONTEXT_NAME} instance on chart ${chart.index}`);
        }
        const source = await tv.getPineSource(pine_id, "last");
        if (source.source.replace(/\r\n/g, "\n") !== VOLUME_PROFILE_CONTEXT_SOURCE.replace(/\r\n/g, "\n")) {
          throw new Error(`${pine_id} latest source does not match the audited volume-profile template`);
        }
        const inputRows = assertVolumeProfileContextStudy(
          await tv.getIndicatorInputs({ studyId: study_id, chartIndex: chart.index }), study_id);
        const input = new Map(inputRows.inputs.map((item) => [item.id, item.value]));
        if (input.get("in_0") !== 24 || input.get("in_1") !== 70 || input.get("in_2") !== "exchange_reported_volume") {
          throw new Error("#61b POC reversion requires Rows=24, Value Area %=70 and exchange_reported_volume");
        }
        const requested = count ?? 5000;
        const [history, values] = await Promise.all([
          tv.getOhlcv(requested, chart.index),
          tv.getIndicatorValues({ studyId: study_id, chartIndex: chart.index, count: requested,
            plotTitles: [...VOLUME_PROFILE_CONTEXT_PLOTS] }),
        ]);
        if (history.symbol.toUpperCase() !== expected_symbol.toUpperCase() || normalizeResolution(history.resolution) !== "60") {
          throw new Error("OHLC evidence does not match the bound #61b POC-reversion chart");
        }
        const result = runVolumeProfilePocReversionStudy1h({
          bars: history.bars, indicatorValues: values, studyId: study_id, symbol: history.symbol, timeframe: history.resolution,
          signalFrom: signal_from ?? null, signalTo: signal_to ?? null,
          folds: (folds ?? []).map((fold) => ({ foldId: fold.fold_id, from: fold.from, to: fold.to })), eventLimit: event_limit ?? 50,
        });
        return jsonResult({
          ...result,
          source: { chartIndex: chart.index, requestedBars: requested, returnedBars: history.bars.length,
            returnedProfileRows: values[0]?.bars.length ?? 0, from: history.bars[0]?.timeIso ?? null,
            to: history.bars.at(-1)?.timeIso ?? null, pineId: pine_id, pineVersion: script.version, studyId: study_id },
        });
      } catch (err) {
        return errorResult(err);
      }
    }),
  );

  server.registerTool(
    "save_pine_script",
    {
      description:
        "Save Pine source to the user's script library with a " +
        "confirm flow: without confirm=true nothing is written and a dry-run preview is " +
        "returned; show it to the user and get their approval before calling again with " +
        "confirm=true. Non-destructive by design: creates a new script (name, no pine_id) " +
        "or a new version of an existing one (pine_id), and every older version stays " +
        "retrievable via get_pine_source(pine_id, version). Compile errors are returned " +
        "with line numbers; note the version is stored even if compilation fails (see " +
        "revertHint). Typical PDCA loop: get_pine_source -> edit -> save_pine_script -> " +
        "run_backtest.",
      inputSchema: {
        source: z
          .string()
          .min(1)
          .max(200_000)
          .describe("Full Pine source, e.g. starting with //@version=5"),
        pine_id: z
          .string()
          .regex(/^USER;[\w]{8,64}$/)
          .optional()
          .describe("Existing script to save a NEW VERSION of. Omit to create a new script"),
        name: z
          .string()
          .min(1)
          .max(100)
          .optional()
          .describe("Script name — required when creating a new script, optional rename otherwise"),
        confirm: z
          .boolean()
          .optional()
          .describe("Must be true to actually write. Default: false = dry run only"),
      },
    },
    async ({ source, pine_id, name, confirm }) => {
      try {
        return jsonResult(
          withPineSaveHashes(await tv.savePineScript({ source, pineId: pine_id, name, confirm: confirm ?? false }), source),
        );
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "add_pine_to_chart",
    {
      description:
        "Add one of the user's OWN saved Pine scripts (latest version) to a TradingView " +
        "chart as a study — e.g. to show an improved indicator after save_pine_script. " +
        "Additive only: never removes or replaces existing studies (the user can remove " +
        "it from the chart UI). For strategies prefer run_backtest, which cleans up " +
        "after itself.",
      inputSchema: {
        pine_id: z
          .string()
          .regex(/^USER;[\w]{8,64}$/)
          .describe("Script id from list_pine_scripts"),
        chart_index: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Chart index in a multi-chart layout. Default: the active chart"),
      },
    },
    async ({ pine_id, chart_index }) =>
      chartOperations.run(async () => {
        try {
          return jsonResult(await tv.addPineToChart(pine_id, chart_index));
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "remove_owned_study",
    {
      description:
        "Preview or remove one on-chart instance of the user's OWN saved Pine script. " +
        "The tool verifies the USER pine_id against both list_pine_scripts and the " +
        "study's hidden Pine id before removal. It also fails closed if the chart symbol " +
        "or timeframe changed. Without confirm=true nothing is removed.",
      inputSchema: {
        pine_id: z.string().regex(/^USER;[\w]{8,64}$/),
        study_id: z.string().regex(/^[\w$]{1,64}$/),
        chart_index: z.number().int().min(0).optional(),
        expected_symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.string().regex(/^[A-Za-z0-9]{1,8}$/),
        confirm: z.boolean().optional(),
      },
    },
    async ({ pine_id, study_id, chart_index, expected_symbol, expected_timeframe, confirm }) =>
      chartOperations.run(async () => {
        try {
        const context = await tv.getChartContext();
        const chart = resolveAnalysisChart(
          context,
          chart_index,
          expected_symbol,
          expected_timeframe,
        );
        const scripts = await tv.listPineScripts();
        const script = scripts.find((candidate) => candidate.pineId === pine_id);
        if (!script) throw new Error(`${pine_id} is not one of the user's saved Pine scripts`);
        const usage = script.usedBy.find(
          (candidate) => candidate.chartIndex === chart.index && candidate.studyId === study_id,
        );
        if (!usage) {
          throw new Error(
            `study ${study_id} is not mapped to ${pine_id} on chart ${chart.index}; nothing was removed`,
          );
        }
        const preview = {
          pineId: pine_id,
          pineVersion: usage.version,
          studyId: study_id,
          name: usage.name,
          chartIndex: chart.index,
          symbol: chart.symbol,
          timeframe: chart.resolution,
        };
        if (confirm !== true) {
          return jsonResult({
            dryRun: true,
            action: "remove_owned_study",
            preview,
            confirmRequired: true,
          });
        }
        const removed = await tv.removePineFromChart(pine_id, study_id, chart.index);
        return jsonResult({
          dryRun: false,
          action: "remove_owned_study",
          removed: true,
          preview,
          operation: removed,
        });
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  const ownedStudyManagementSchema = z.object({
    study_id: z.string().regex(/^[\w$]{1,64}$/),
    chart_index: z.number().int().nonnegative(),
    expected_symbol: SYMBOL_SCHEMA,
    expected_timeframe: z.string().regex(/^[A-Za-z0-9]{1,8}$/),
    confirm: z.boolean().optional(),
    plan_sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional(),
  }).strict();
  const fixedStudyVersion = /^[0-9]{1,6}(?:\.[0-9]{1,3})?$/;
  for (const [name, replace] of [["remove_study_by_id", false], ["upgrade_study", true]] as const) {
    server.registerTool(name, {
      description: (replace
        ? "Replace one owned Pine instance with the latest numbered version of the same script, after checking migrated inputs. "
        : "Remove one owned Pine instance resolved from its study id and explicit chart. ") +
        "Preview first. A write requires confirm=true and the unchanged plan_sha256. Replay must be off.",
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
      inputSchema: ownedStudyManagementSchema,
    }, async ({ study_id, chart_index, expected_symbol, expected_timeframe, confirm, plan_sha256 }) =>
      chartOperations.run(async () => {
        try {
          if ((confirm === true) !== (plan_sha256 !== undefined)) {
            throw new Error("study management requires a preview hash together with confirm=true");
          }
          const chart = resolveAnalysisChart(await tv.getChartContext(), chart_index, expected_symbol, expected_timeframe);
          if (chart.studies.filter((study) => study.id === study_id).length !== 1) {
            throw new Error("study id is missing or ambiguous on the selected chart");
          }
          const owners = (await tv.listPineScripts()).flatMap((script) => script.usedBy
            .filter((use) => use.chartIndex === chart_index && use.studyId === study_id)
            .map((use) => ({ script, use })));
          if (owners.length !== 1) throw new Error("study does not map uniquely to one owned saved Pine script");
          const { script, use } = owners[0];
          if (!/^USER;[\w]{8,64}$/.test(script.pineId) ||
              (script.kind !== "study" && script.kind !== "strategy") || !use.version || !fixedStudyVersion.test(use.version)) {
            throw new Error("study ownership, kind or numbered Pine version is unavailable");
          }
          const replacementVersion = replace ? script.version : null;
          if (replace && (!replacementVersion || !fixedStudyVersion.test(replacementVersion))) {
            throw new Error("latest saved Pine version is unavailable");
          }
          if (replacementVersion === use.version) return jsonResult({ status: "already_current", studyId: study_id });
          const result = await tv.manageOwnedPineStudy({
            chartIndex: chart_index, symbol: chart.symbol, resolution: chart.resolution, studyId: study_id,
            pineId: script.pineId, pineVersion: use.version, kind: script.kind,
            ...(replacementVersion ? { replacementVersion } : {}),
            ...(plan_sha256 ? { planSha256: plan_sha256 } : {}),
          });
          return jsonResult(result.status === "held" ? {
            ...result,
            error: result.error === null ? null : redactSecrets(result.error),
            cleanupError: result.cleanupError === null ? null : redactSecrets(result.cleanupError),
          } : result);
        } catch (err) {
          return errorResult(err);
        }
      }));
  }

  server.registerTool(
    "ensure_analysis_overlay",
    {
      description:
        "Idempotently ensure that the audited Bushido Analysis Overlay is present once " +
        "on a target chart at the latest saved Pine version. It reuses a current instance, " +
        "adds a missing one, or transactionally adds the latest version, migrates the " +
        "analysis inputs, verifies them, then removes the old instance. Source, symbol, " +
        "timeframe, pine_id, version and input contract are checked fail-closed. Without " +
        "confirm=true, any chart-changing action is preview-only.",
      inputSchema: {
        pine_id: z
          .string()
          .regex(/^USER;[\w]{8,64}$/)
          .describe("Saved Bushido Analysis Overlay id from list_pine_scripts"),
        chart_index: z.number().int().min(0).optional(),
        expected_symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.string().regex(/^[A-Za-z0-9]{1,8}$/),
        confirm: z.boolean().optional(),
      },
    },
    async ({ pine_id, chart_index, expected_symbol, expected_timeframe, confirm }) =>
      chartOperations.run(async () => {
        try {
        const context = await tv.getChartContext();
        const chart = resolveAnalysisChart(
          context,
          chart_index,
          expected_symbol,
          expected_timeframe,
        );
        const scripts = await tv.listPineScripts();
        const script = scripts.find((candidate) => candidate.pineId === pine_id);
        if (!script) throw new Error(`${pine_id} is not one of the user's saved Pine scripts`);
        if (script.name !== ANALYSIS_OVERLAY_NAME || script.kind !== "study") {
          throw new Error(`${pine_id} is not the ${ANALYSIS_OVERLAY_NAME} study`);
        }
        if (!script.version) throw new Error(`${pine_id} has no readable latest version`);
        const latestSource = await tv.getPineSource(pine_id, "last");
        const normalizeSource = (source: string) => source.replace(/\r\n/g, "\n");
        if (normalizeSource(latestSource.source) !== normalizeSource(ANALYSIS_OVERLAY_SOURCE)) {
          throw new Error(
            `${pine_id} latest source does not match the audited analysis overlay template; save the template first`,
          );
        }

        const usages = script.usedBy.filter((usage) => usage.chartIndex === chart.index);
        if (usages.length > 2) {
          throw new Error(
            `chart ${chart.index} has ${usages.length} instances of ${pine_id}; refusing ambiguous automatic cleanup`,
          );
        }
        const inspected = [];
        for (const usage of usages) {
          const studies = await tv.getIndicatorInputs({
            studyId: usage.studyId,
            chartIndex: chart.index,
          });
          let study;
          if (usage.version === script.version) {
            study = assertAnalysisOverlayStudy(studies, usage.studyId);
          } else {
            try {
              study = assertAnalysisOverlayStudy(studies, usage.studyId);
            } catch {
              study = assertLegacyAnalysisOverlayStudy(studies, usage.studyId);
            }
          }
          inspected.push({ usage, study });
        }
        const latest = inspected.filter(({ usage }) => usage.version === script.version);
        const outdated = inspected.filter(({ usage }) => usage.version !== script.version);
        if (latest.length > 1) {
          throw new Error(
            `chart ${chart.index} has multiple latest overlay instances; refusing to choose one automatically`,
          );
        }

        if (latest.length === 1) {
          const active = latest[0].usage;
          if (outdated.length === 0) {
            return jsonResult({
              action: "reuse_analysis_overlay",
              changed: false,
              status: "ready",
              pineId: pine_id,
              pineVersion: active.version,
              studyId: active.studyId,
              chartIndex: chart.index,
              symbol: chart.symbol,
              timeframe: chart.resolution,
            });
          }
          const stale = outdated[0].usage;
          if (confirm !== true) {
            return jsonResult({
              dryRun: true,
              action: "cleanup_outdated_analysis_overlay",
              keepStudyId: active.studyId,
              removeStudyId: stale.studyId,
              warnings: [
                "The outdated overlay will be removed without migrating its inputs because " +
                  "the latest overlay instance is retained.",
              ],
              confirmRequired: true,
            });
          }
          const removed = await tv.removePineFromChart(pine_id, stale.studyId, chart.index);
          return jsonResult({
            dryRun: false,
            action: "cleanup_outdated_analysis_overlay",
            changed: true,
            status: "ready",
            pineId: pine_id,
            pineVersion: active.version,
            studyId: active.studyId,
            removed,
          });
        }

        if (outdated.length > 1) {
          throw new Error(
            `chart ${chart.index} has multiple outdated overlay instances; refusing ambiguous migration`,
          );
        }
        const old = outdated[0] ?? null;
        const plannedAction = old ? "upgrade_analysis_overlay" : "add_analysis_overlay";
        const contextBindingRequired = old !== null && ANALYSIS_OVERLAY_INPUTS.some(
          (expected) => !old.study.inputs.some((candidate) => candidate.id === expected.id),
        );
        if (confirm !== true) {
          return jsonResult({
            dryRun: true,
            action: plannedAction,
            pineId: pine_id,
            fromVersion: old?.usage.version ?? null,
            toVersion: script.version,
            migrateStudyId: old?.usage.studyId ?? null,
            chartIndex: chart.index,
            symbol: chart.symbol,
            timeframe: chart.resolution,
            contextBindingRequired,
            warnings: contextBindingRequired
              ? [
                  "The legacy overlay does not contain a trusted symbol/timeframe binding. " +
                    "Confirming this upgrade will bind its migrated analysis to the currently verified chart context.",
                ]
              : [],
            confirmRequired: true,
          });
        }

        let newStudyId: string | null = null;
        try {
          const added = await tv.addPineToChart(pine_id, chart.index);
          newStudyId = added.studyId;
          const newInputs = await tv.getIndicatorInputs({
            studyId: newStudyId,
            chartIndex: chart.index,
          });
          const newStudy = assertAnalysisOverlayStudy(newInputs, newStudyId);

          let migrated = false;
          if (old) {
            const migrationInputs = ANALYSIS_OVERLAY_INPUTS.map((expected) => {
              const input = old.study.inputs.find((candidate) => candidate.id === expected.id);
              if (input) return { id: expected.id, value: input.value };
              if (!ANALYSIS_OVERLAY_LEGACY_INPUTS.every((legacy) =>
                old.study.inputs.some((candidate) => candidate.id === legacy.id))) {
                throw new Error(`old overlay is missing input ${expected.id}`);
              }
              if (expected.id === "in_14") return { id: expected.id, value: chart.symbol };
              if (expected.id === "in_15") {
                return { id: expected.id, value: normalizeResolution(chart.resolution) };
              }
              if (expected.id === "in_16" || expected.id === "in_17") {
                return { id: expected.id, value: "" };
              }
              throw new Error(`old overlay is missing input ${expected.id}`);
            });
            const operation = await tv.setIndicatorInput(newStudyId, migrationInputs, {
              chartIndex: chart.index,
            });
            if (operation.settled === false) {
              throw new Error("new overlay input migration did not settle; retaining the old overlay");
            }
            const after = assertAnalysisOverlayStudy(
              await tv.getIndicatorInputs({ studyId: newStudyId, chartIndex: chart.index }),
              newStudyId,
            );
            const observed = new Map(after.inputs.map((input) => [input.id, input.value]));
            if (migrationInputs.some((input) => observed.get(input.id) !== input.value)) {
              throw new Error("new overlay input migration could not be verified; retaining the old overlay");
            }
            migrated = true;
          } else {
            assertAnalysisOverlayStudy([newStudy], newStudyId);
          }

          const refreshed = await tv.listPineScripts();
          const refreshedScript = refreshed.find((candidate) => candidate.pineId === pine_id);
          const refreshedUsage = refreshedScript?.usedBy.find(
            (usage) => usage.chartIndex === chart.index && usage.studyId === newStudyId,
          );
          if (!refreshedUsage || refreshedUsage.version !== script.version) {
            throw new Error("new overlay did not load the latest Pine version");
          }

          let removed = null;
          if (old) {
            removed = await tv.removePineFromChart(pine_id, old.usage.studyId, chart.index);
          }
          return jsonResult({
            dryRun: false,
            action: plannedAction,
            changed: true,
            status: "ready",
            pineId: pine_id,
            pineVersion: refreshedUsage.version,
            studyId: newStudyId,
            migrated,
            removed,
          });
        } catch (err) {
          if (newStudyId) {
            try {
              await tv.removePineFromChart(pine_id, newStudyId, chart.index);
            } catch (rollbackErr) {
              const originalMessage = err instanceof Error ? err.message : String(err);
              const rollbackMessage =
                rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr);
              throw new Error(
                `analysis overlay ensure failed (${originalMessage}) and rollback also failed ` +
                  `for new study ${newStudyId} (${rollbackMessage})`,
              );
            }
          }
          throw err;
        }
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "get_analysis_overlay_status",
    {
      description:
        "Read the current Bushido Analysis Overlay state without changing the chart. " +
        "It resolves the study by USER pine_id, verifies the exact on-chart Pine version " +
        "source and context-bound input contract, then returns analysis metadata, expiry, current-price " +
        "relations, risk/reward references and drawing integrity. Level states describe only " +
        "the current price, not historical touch order; use a future outcome tool for that.",
      inputSchema: {
        pine_id: z
          .string()
          .regex(/^USER;[\w]{8,64}$/)
          .describe("Saved Bushido Analysis Overlay id from list_pine_scripts"),
        chart_index: z.number().int().min(0).optional(),
        expected_symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.string().regex(/^[A-Za-z0-9]{1,8}$/),
      },
    },
    async ({ pine_id, chart_index, expected_symbol, expected_timeframe }) =>
      chartOperations.run(async () => {
        try {
        const context = await tv.getChartContext();
        const chart = resolveAnalysisChart(
          context,
          chart_index,
          expected_symbol,
          expected_timeframe,
        );
        const scripts = await tv.listPineScripts();
        const script = scripts.find((candidate) => candidate.pineId === pine_id);
        if (!script) throw new Error(`${pine_id} is not one of the user's saved Pine scripts`);
        if (script.name !== ANALYSIS_OVERLAY_NAME || script.kind !== "study") {
          throw new Error(`${pine_id} is not the ${ANALYSIS_OVERLAY_NAME} study`);
        }
        const usages = script.usedBy.filter((usage) => usage.chartIndex === chart.index);
        if (usages.length === 0) {
          return jsonResult({
            status: "not_installed",
            trusted: false,
            pineId: pine_id,
            latestPineVersion: script.version,
            chartIndex: chart.index,
            symbol: chart.symbol,
            timeframe: chart.resolution,
            remediation: "call ensure_analysis_overlay",
          });
        }
        if (usages.length > 1) {
          return jsonResult({
            status: "ambiguous",
            trusted: false,
            pineId: pine_id,
            latestPineVersion: script.version,
            chartIndex: chart.index,
            symbol: chart.symbol,
            timeframe: chart.resolution,
            usages,
            remediation: "call ensure_analysis_overlay or remove_owned_study",
          });
        }
        const usage = usages[0];
        if (!usage.version) {
          return jsonResult({
            status: "blocked",
            trusted: false,
            reason: "on_chart_pine_version_unavailable",
            pineId: pine_id,
            studyId: usage.studyId,
          });
        }
        const placedSource = await tv.getPineSource(pine_id, usage.version);
        const normalizeSource = (source: string) => source.replace(/\r\n/g, "\n");
        if (normalizeSource(placedSource.source) !== normalizeSource(ANALYSIS_OVERLAY_SOURCE)) {
          return jsonResult({
            status: "blocked",
            trusted: false,
            reason: "on_chart_source_does_not_match_audited_template",
            pineId: pine_id,
            pineVersion: usage.version,
            studyId: usage.studyId,
            remediation: "save the template and call ensure_analysis_overlay",
          });
        }
        const inputResult = await tv.getIndicatorInputs({
          studyId: usage.studyId,
          chartIndex: chart.index,
        });
        let analysis: ReturnType<typeof parseAnalysisOverlayState>;
        try {
          const study = assertAnalysisOverlayStudy(inputResult, usage.studyId);
          analysis = parseAnalysisOverlayState(study);
        } catch (err) {
          return jsonResult({
            status: "blocked",
            trusted: false,
            reason: "inputs_violate_contract",
            detail: err instanceof Error ? err.message : "overlay inputs are invalid",
            pineId: pine_id,
            pineVersion: usage.version,
            studyId: usage.studyId,
            chartIndex: chart.index,
            symbol: chart.symbol,
            timeframe: chart.resolution,
            remediation: "call apply_analysis_overlay with a valid analysis",
          });
        }
        if (
          analysis.analysisId.trim().toLowerCase() === ANALYSIS_OVERLAY_DEFAULT_ANALYSIS_ID ||
          analysis.analyzedAt === ANALYSIS_OVERLAY_DEFAULT_ANALYZED_AT
        ) {
          return jsonResult({
            status: "unconfigured",
            trusted: false,
            reason: "default_analysis_inputs",
            pineId: pine_id,
            pineVersion: usage.version,
            studyId: usage.studyId,
            chartIndex: chart.index,
            symbol: chart.symbol,
            timeframe: chart.resolution,
            analysis,
            remediation: "call apply_analysis_overlay with a real analysis",
          });
        }
        const binding = compareAnalysisOverlayBinding(
          analysis,
          chart.symbol,
          chart.resolution,
        );
        if (!binding.matches) {
          return jsonResult({
            status: "stale_context",
            trusted: false,
            reason: "analysis_context_mismatch",
            pineId: pine_id,
            pineVersion: usage.version,
            studyId: usage.studyId,
            chartIndex: chart.index,
            symbol: chart.symbol,
            timeframe: chart.resolution,
            analysis,
            mismatches: binding.mismatches,
            remediation: "apply a new analysis for the current symbol and timeframe",
          });
        }
        const ohlcv = await tv.getOhlcv(1, chart.index);
        const latestBar = ohlcv.bars.at(-1);
        if (!latestBar || !Number.isFinite(latestBar.close) || latestBar.close <= 0) {
          throw new Error("current chart price is unavailable");
        }
        const priceStatus = computeAnalysisOverlayPriceStatus(analysis, latestBar.close);

        const expectedGraphics = {
          labels: 1,
          lines: 2 + analysis.targets.length + (analysis.confirmation === null ? 0 : 1),
          boxes: 1,
        };
        let graphics: unknown = null;
        let renderVerified = false;
        const qualityIssues: string[] = [];
        try {
          const graphicsResult = await tv.getIndicatorGraphics({
            studyId: usage.studyId,
            chartIndex: chart.index,
            limitPerKind: 20,
          });
          graphics = graphicsResult[0]?.totals ?? null;
          const totals = graphicsResult[0]?.totals;
          renderVerified =
            totals?.labels === expectedGraphics.labels &&
            totals.lines === expectedGraphics.lines &&
            totals.boxes === expectedGraphics.boxes;
          if (!renderVerified) qualityIssues.push("drawing_totals_do_not_match_analysis_inputs");
        } catch {
          qualityIssues.push("drawing_verification_unavailable");
        }

        return jsonResult({
          status: "ready",
          trusted: true,
          pineId: pine_id,
          pineVersion: usage.version,
          latestPineVersion: script.version,
          versionStatus: usage.version === script.version ? "current" : "outdated",
          studyId: usage.studyId,
          chartIndex: chart.index,
          symbol: chart.symbol,
          timeframe: chart.resolution,
          analysis,
          marketObservation: {
            source: "active_chart_last_loaded_bar",
            barTime: latestBar.timeIso,
            forming: latestBar.forming ?? null,
            ...priceStatus,
          },
          render: {
            verified: renderVerified,
            expected: expectedGraphics,
            observed: graphics,
          },
          qualityIssues,
        });
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "evaluate_analysis_overlay_outcome",
    {
      description:
        "Evaluate the first confirmed Target-versus-Stop outcome of an audited Bushido " +
        "Analysis Overlay using only loaded, closed OHLCV bars after the analysis time. " +
        "The analysis-containing bar and forming bars are excluded. Entry must precede an " +
        "optional confirmation; invalidation reached before confirmation cancels the setup. " +
        "Same-bar ordering, gaps and incomplete history are reported as ambiguous or incomplete " +
        "rather than guessed. Calendar-month charts are not evaluable because their duration " +
        "varies. By default it is read-only. When evaluation_timeframe is specified, it " +
        "temporarily changes only the selected chart's timeframe, captures evidence, and " +
        "restores the original timeframe; restoration failures are returned explicitly.",
      inputSchema: {
        pine_id: z
          .string()
          .regex(/^USER;[\w]{8,64}$/)
          .describe("Saved Bushido Analysis Overlay id from list_pine_scripts"),
        chart_index: z.number().int().min(0).optional(),
        expected_symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.string().regex(/^[A-Za-z0-9]{1,8}$/),
        evaluation_timeframe: z
          .string()
          .max(8)
          .regex(/^(?:[1-9]\d*|[1-9]\d*[SHDWM]|[SDWM])$/i)
          .optional()
          .describe(
            "Optional evidence timeframe, e.g. 15 or 1H. The overlay remains verified " +
              "against expected_timeframe and the chart is restored afterward",
          ),
        count: z
          .number()
          .int()
          .min(1)
          .max(5000)
          .optional()
          .describe("Most recent loaded bars to inspect. Default: 1000"),
        record: z
          .boolean()
          .optional()
          .describe("Explicitly append this evaluation to the local analysis journal. Default: false"),
      },
    },
    async ({
      pine_id,
      chart_index,
      expected_symbol,
      expected_timeframe,
      evaluation_timeframe,
      count,
      record,
    }) =>
      chartOperations.run(async () => {
        try {
        const context = await tv.getChartContext();
        const chart = resolveAnalysisChart(
          context,
          chart_index,
          expected_symbol,
          expected_timeframe,
        );
        const scripts = await tv.listPineScripts();
        const script = scripts.find((candidate) => candidate.pineId === pine_id);
        if (!script) throw new Error(`${pine_id} is not one of the user's saved Pine scripts`);
        if (script.name !== ANALYSIS_OVERLAY_NAME || script.kind !== "study") {
          throw new Error(`${pine_id} is not the ${ANALYSIS_OVERLAY_NAME} study`);
        }
        const usages = script.usedBy.filter((usage) => usage.chartIndex === chart.index);
        if (usages.length === 0) {
          return jsonResult({
            status: "not_installed",
            outcome: "not_evaluable",
            trusted: false,
            pineId: pine_id,
            chartIndex: chart.index,
            remediation: "call ensure_analysis_overlay",
          });
        }
        if (usages.length > 1) {
          return jsonResult({
            status: "ambiguous",
            outcome: "not_evaluable",
            trusted: false,
            reason: "multiple_overlay_instances",
            pineId: pine_id,
            chartIndex: chart.index,
            usages,
            remediation: "call ensure_analysis_overlay or remove_owned_study",
          });
        }
        const usage = usages[0];
        if (!usage.version) {
          return jsonResult({
            status: "blocked",
            outcome: "not_evaluable",
            trusted: false,
            reason: "on_chart_pine_version_unavailable",
            pineId: pine_id,
            studyId: usage.studyId,
          });
        }
        const placedSource = await tv.getPineSource(pine_id, usage.version);
        const normalizeSource = (source: string) => source.replace(/\r\n/g, "\n");
        if (normalizeSource(placedSource.source) !== normalizeSource(ANALYSIS_OVERLAY_SOURCE)) {
          return jsonResult({
            status: "blocked",
            outcome: "not_evaluable",
            trusted: false,
            reason: "on_chart_source_does_not_match_audited_template",
            pineId: pine_id,
            pineVersion: usage.version,
            studyId: usage.studyId,
            remediation: "save the template and call ensure_analysis_overlay",
          });
        }
        const inputResult = await tv.getIndicatorInputs({
          studyId: usage.studyId,
          chartIndex: chart.index,
        });
        let analysis: ReturnType<typeof parseAnalysisOverlayState>;
        try {
          const study = assertAnalysisOverlayStudy(inputResult, usage.studyId);
          analysis = parseAnalysisOverlayState(study);
        } catch (err) {
          return jsonResult({
            status: "blocked",
            outcome: "not_evaluable",
            trusted: false,
            reason: "inputs_violate_contract",
            detail: err instanceof Error ? err.message : "overlay inputs are invalid",
            pineId: pine_id,
            pineVersion: usage.version,
            studyId: usage.studyId,
          });
        }
        if (
          analysis.analysisId.trim().toLowerCase() === ANALYSIS_OVERLAY_DEFAULT_ANALYSIS_ID ||
          analysis.analyzedAt === ANALYSIS_OVERLAY_DEFAULT_ANALYZED_AT
        ) {
          return jsonResult({
            status: "unconfigured",
            outcome: "not_evaluable",
            trusted: false,
            reason: "default_analysis_inputs",
            pineId: pine_id,
            studyId: usage.studyId,
            remediation: "call apply_analysis_overlay with a real analysis",
          });
        }
        const binding = compareAnalysisOverlayBinding(
          analysis,
          chart.symbol,
          chart.resolution,
        );
        if (!binding.matches) {
          return jsonResult({
            status: "stale_context",
            outcome: "not_evaluable",
            trusted: false,
            reason: "analysis_context_mismatch",
            pineId: pine_id,
            pineVersion: usage.version,
            studyId: usage.studyId,
            chartIndex: chart.index,
            symbol: chart.symbol,
            timeframe: chart.resolution,
            analysis,
            mismatches: binding.mismatches,
            remediation: "apply a new analysis for the current symbol and timeframe",
          });
        }

        const requestedBars = count ?? 1000;
        const originalTimeframe = chart.resolution;
        const evidenceTimeframe = normalizeResolution(
          evaluation_timeframe ?? originalTimeframe,
        );
        const timeframeChangeRequired =
          normalizeResolution(originalTimeframe) !== evidenceTimeframe;

        const collectEvidence = async () => {
          let history: Awaited<ReturnType<typeof tv.getOhlcv>> | null = null;
          let operationError: string | null = null;
          let restoreError: string | null = null;
          let restored = true;
          let currentTimeframe = originalTimeframe;
          let switchResult: Awaited<ReturnType<typeof tv.setResolution>> | null = null;
          let restoreResult: Awaited<ReturnType<typeof tv.setResolution>> | null = null;
          let selectionError: string | null = null;
          let bindingLost = false;

          const contextBefore = await tv.getChartContext();
          resolveAnalysisChart(contextBefore, chart.index, expected_symbol, expected_timeframe);
          const selectedBefore = selectedChartIndex(contextBefore);

          try {
            if (timeframeChangeRequired) {
              switchResult = await tv.setResolution(evidenceTimeframe, chart.index);
              resolveAnalysisChart(
                await tv.getChartContext(),
                chart.index,
                expected_symbol,
                evidenceTimeframe,
              );
            }
            history = await tv.getOhlcv(requestedBars, chart.index);
            if (history.symbol !== chart.symbol) {
              throw new Error(
                `OHLCV symbol ${history.symbol} does not match expected ${chart.symbol}`,
              );
            }
            if (normalizeResolution(history.resolution) !== evidenceTimeframe) {
              throw new Error(
                `OHLCV resolution ${history.resolution} does not match evaluation timeframe ${evidenceTimeframe}`,
              );
            }
            if (history.bars.length === 0) {
              throw new Error(`no OHLCV bars loaded for evaluation timeframe ${evidenceTimeframe}`);
            }
          } catch (err) {
            bindingLost = paneBindingLost(err);
            operationError = redactSecrets(err instanceof Error ? err.message : String(err));
          } finally {
            if (timeframeChangeRequired) {
              try {
                restoreResult = await tv.setResolution(originalTimeframe, chart.index);
                const restoredChart = resolveAnalysisChart(
                  await tv.getChartContext(),
                  chart.index,
                  expected_symbol,
                  expected_timeframe,
                );
                currentTimeframe = restoredChart.resolution;
              } catch (err) {
                restored = false;
                bindingLost ||= paneBindingLost(err);
                restoreError = redactSecrets(err instanceof Error ? err.message : String(err));
                try {
                  const current = (await tv.getChartContext()).charts.find(
                    (candidate) => candidate.index === chart.index,
                  );
                  currentTimeframe = current?.resolution ?? "unknown";
                } catch {
                  currentTimeframe = "unknown";
                }
              }
              const selection = bindingLost ? null : await restoreChartSelection(tv, selectedBefore);
              if (selection !== null) selectionError = redactSecrets(selection.message);
            }
          }

          return {
            history,
            operationError,
            chartState: {
              changed: timeframeChangeRequired,
              originalTimeframe,
              evaluationTimeframe: evidenceTimeframe,
              restored,
              currentTimeframe,
              switchResult,
              restoreResult,
              restoreError,
              ...(selectionError === null ? {} : { selectionError }),
            },
          };
        };

        const evidence = await collectEvidence();
        if (evidence.operationError || evidence.history === null) {
          return jsonResult({
            status: "blocked",
            outcome: "not_evaluable",
            trusted: false,
            reason: "evaluation_evidence_unavailable",
            detail: evidence.operationError ?? "OHLCV evidence was not returned",
            pineId: pine_id,
            pineVersion: usage.version,
            studyId: usage.studyId,
            chartIndex: chart.index,
            symbol: chart.symbol,
            timeframe: originalTimeframe,
            evaluationTimeframe: evidenceTimeframe,
            chartState: evidence.chartState,
          });
        }
        const history = evidence.history;
        const result = evaluateAnalysisOverlayOutcome(
          analysis,
          history.bars,
          history.resolution,
        );
        const performance = computeAnalysisPathMetrics(analysis, history.bars, result);
        const response = {
          ...result,
          performance,
          trusted: true,
          pineId: pine_id,
          pineVersion: usage.version,
          studyId: usage.studyId,
          chartIndex: chart.index,
          symbol: chart.symbol,
          timeframe: originalTimeframe,
          evaluationTimeframe: evidenceTimeframe,
          chartState: evidence.chartState,
          qualityIssues: [
            ...result.qualityIssues,
            ...(evidence.chartState.restored ? [] : ["chart_timeframe_restore_failed"]),
            ...(evidence.chartState.selectionError === undefined ? [] : ["chart_selection_restore_failed"]),
          ],
          source: {
            kind: timeframeChangeRequired
              ? "temporary_evaluation_timeframe_closed_ohlcv"
              : "active_chart_loaded_closed_ohlcv",
            requestedBars,
            returnedBars: history.bars.length,
            formingBarsExcluded: history.bars.filter((bar) => bar.forming === true).length,
          },
          ...(result.status === "incomplete"
            ? {
                remediation:
                  result.outcome === "no_closed_bars_in_evaluation_window"
                    ? "set evaluation_timeframe to a shorter interval with closed bars inside the analysis window"
                    : result.outcome === "history_ends_before_expiry"
                      ? "evaluate again once the chart has closed bars through the expiry; evaluate_due_analyses rechecks it"
                      : result.outcome === "gap_in_evaluation_window"
                        ? "closed bars are missing inside the window (evidence.gaps) and bars alone cannot show a market closure, so the result stays open; a longer evaluation_timeframe may cover bars a thin symbol skipped without trades"
                        : "call load_more_history, then evaluate again",
              }
            : {}),
          ...(result.outcome === "calendar_month_resolution_unsupported"
            ? { remediation: "use an intraday, daily, or weekly chart timeframe" }
            : {}),
        };
        if (record !== true) return jsonResult({ ...response, journal: { requested: false } });

        try {
          const definition = journalDefinition(analysis, {
            symbol: chart.symbol,
            timeframe: originalTimeframe,
            chartIndex: chart.index,
            studyId: usage.studyId,
            pineId: pine_id,
            pineVersion: usage.version,
          });
          const journalResult = await journal.recordOutcome(
            analysis.analysisId,
            analysisDefinitionHash(definition),
            {
              status: result.status,
              outcome: result.outcome,
              evaluatedAt: new Date().toISOString(),
              evidenceTimeframe,
              evidenceThrough: result.evidence.evidenceThrough,
              result: response as Record<string, unknown>,
            },
          );
          return jsonResult({
            ...response,
            journal: {
              requested: true,
              recorded: journalResult.recorded,
              idempotent: journalResult.idempotent,
              eventId: journalResult.entry.event_id,
            },
          });
        } catch (err) {
          const definitionConflict = err instanceof AnalysisDefinitionConflictError;
          return jsonResult({
            ...response,
            qualityIssues: [...response.qualityIssues, "analysis_journal_write_failed"],
            journal: {
              requested: true,
              recorded: false,
              reason: definitionConflict ? err.code : "journal_write_failed",
              error: redactSecrets(err instanceof Error ? err.message : String(err)),
              remediation: definitionConflict
                ? "assign a new analysis_id, re-apply the overlay with confirm=true, then evaluate it again with record=true"
                : "verify the journal path and re-run with record=true",
            },
          });
        }
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "evaluate_due_analyses",
    {
      description:
        "Preview or evaluate due analyses directly from the local analysis journal. " +
        "Without confirm=true it only lists candidates and estimated chart changes. With " +
        "confirmation it temporarily changes one selected chart's symbol and evidence " +
        "timeframe for each analysis, evaluates closed OHLCV, records the result, and " +
        "restores the original chart after every item. Individual failures do not stop the " +
        "batch; a chart restoration failure stops all remaining work. An evaluation that " +
        "finds the result already recorded, or fails, is noted in an attempt log beside the " +
        "journal, so analyses that do not resolve take turns, looked at longest ago first.",
      inputSchema: {
        chart_index: z.number().int().min(0).optional(),
        evaluation_timeframe: z
          .string()
          .max(8)
          .regex(/^(?:[1-9]\d*|[1-9]\d*[SHDWM]|[SDWM])$/i)
          .optional()
          .describe("Optional evidence timeframe for every candidate; defaults to each analysis timeframe"),
        count: z.number().int().min(1).max(5000).optional()
          .describe("Loaded OHLCV bars inspected per analysis. More bars than a history_incomplete record requested recheck it. Default: 1000"),
        load_more_bars: z.number().int().min(0).max(5000).optional()
          .describe("Explicit history load before evaluation. A larger load than a history_incomplete record's rechecks it. Default: 0 (no persistent history load)"),
        limit: z.number().int().min(1).max(50).optional()
          .describe("Maximum analyses to evaluate. Default: 20"),
        include_active: z.boolean().optional()
          .describe("Include active analyses with no prior evaluation. Default: false"),
        include_fixed: z.boolean().optional()
          .describe("Also recheck results skipped as fixed for the request: ambiguous or gapped results whose history reached the expiry on the same timeframe, and history_incomplete results on the same timeframe without more bars or a larger load than they recorded; they come out the same unless the chart's bars changed (session or adjustment settings, a backfill). Default: false"),
        confirm: z.boolean().optional()
          .describe("Must be true to change the chart and append outcomes. Default: false"),
      },
    },
    async ({
      chart_index,
      evaluation_timeframe,
      count,
      load_more_bars,
      limit,
      include_active,
      include_fixed,
      confirm,
    }) => chartOperations.run(async () => {
      try {
        const initialContext = await tv.getChartContext();
        const selectedIndex = chart_index ?? initialContext.activeChartIndex;
        if (selectedIndex === null) {
          return jsonResult({
            status: "blocked",
            reason: "evaluation_chart_not_selected",
            trusted: false,
            remediation: "provide chart_index explicitly",
          });
        }
        const originalChart = initialContext.charts.find((chart) => chart.index === selectedIndex);
        if (!originalChart) {
          return jsonResult({
            status: "blocked",
            reason: "evaluation_chart_not_found",
            trusted: false,
            chartIndex: selectedIndex,
          });
        }
        const journalView = await journal.list({ limit: 500 });
        // The attempt log only orders the analyses (BACKLOG 102-34): what cannot be read of it is left out, and the
        // preview says what.
        let lastAttempts: Awaited<ReturnType<typeof journal.lastAttempts>>["attempts"] = new Map();
        let attemptLog: Record<string, unknown> = { status: "read" };
        try {
          const read = await journal.lastAttempts();
          lastAttempts = read.attempts;
          if (read.unreadable.length > 0) {
            attemptLog = {
              status: "partial",
              unreadable: read.unreadable.map(({ path, error }) => ({ path: redactSecrets(path), error: redactSecrets(describeErrorChain(error)) })),
            };
          }
        } catch (err) {
          attemptLog = { status: "unavailable", error: redactSecrets(describeErrorChain(err)) };
        }
        const selection = selectDueAnalyses(
          journalView.analyses as JournalAnalysisRecord[],
          {
            lastAttempts,
            includeActive: include_active ?? false,
            limit: limit ?? 20,
            evaluationTimeframe: evaluation_timeframe,
            includeFixed: include_fixed ?? false,
            loadMoreBars: load_more_bars ?? 0,
            requestedBars: count ?? 1000,
          },
        );
        const requestedBars = count ?? 1000;
        const historyLoad = load_more_bars ?? 0;
        const previewItems = selection.candidates.map((candidate) => {
          const evidenceTimeframe = normalizeResolution(
            evaluation_timeframe ?? candidate.definition.timeframe,
          );
          return {
            analysisId: candidate.analysisId,
            reason: candidate.reason,
            symbol: candidate.definition.symbol,
            analysisTimeframe: candidate.definition.timeframe,
            evaluationTimeframe: evidenceTimeframe,
            expiresAt: candidate.definition.expiresAt,
            latestOutcome: candidate.latestOutcome === null ? null : {
              status: candidate.latestOutcome.status,
              outcome: candidate.latestOutcome.outcome,
              evidenceThrough: candidate.latestOutcome.evidenceThrough,
            },
            // The order: its group, from the outcome recorded last, and when it was last looked at (BACKLOG 102-34).
            orderGroup: candidate.orderGroup,
            recentOutcome: candidate.recentOutcome === null ? null : {
              status: candidate.recentOutcome.status,
              outcome: candidate.recentOutcome.outcome,
              evidenceThrough: candidate.recentOutcome.evidenceThrough,
              evaluatedAt: candidate.recentOutcome.evaluatedAt,
            },
            lastSeenAt: candidate.lastSeenAt,
            lastAttempt: candidate.lastAttempt,
            estimatedChanges: {
              symbol: originalChart.symbol.toUpperCase() !== candidate.definition.symbol.toUpperCase(),
              timeframe: normalizeResolution(originalChart.resolution) !== evidenceTimeframe,
              persistentHistoryLoad: historyLoad > 0,
            },
          };
        });
        const preview = {
          chartIndex: selectedIndex,
          originalChart: { symbol: originalChart.symbol, timeframe: originalChart.resolution },
          requestedBars,
          loadMoreBars: historyLoad,
          includeActive: include_active ?? false,
          includeFixed: include_fixed ?? false,
          journalPopulation: journalView.total,
          journalScanned: journalView.returned,
          journalScanTruncated: journalView.total > journalView.returned,
          eligible: selection.eligible,
          selected: previewItems.length,
          truncated: selection.truncated,
          // Completes an earlier version closed without evidence through the expiry, rechecked to be replaced (102-32).
          legacyCompleteWithoutCoverage: selection.legacyCompleteWithoutCoverage,
          attemptLog,
          candidates: previewItems,
          skipped: selection.skipped,
        };
        if (confirm !== true) {
          return jsonResult({
            status: "preview",
            dryRun: true,
            changed: false,
            confirmRequired: previewItems.length > 0,
            preview,
          });
        }

        const results: Array<Record<string, unknown>> = [];
        let aborted = false;

        for (const candidate of selection.candidates) {
          const evidenceTimeframe = normalizeResolution(
            evaluation_timeframe ?? candidate.definition.timeframe,
          );
          await assertChartState(tv, selectedIndex, {
            symbol: originalChart.symbol,
            resolution: originalChart.resolution,
          });
          const transaction = await withTemporaryChartState(
            tv,
            selectedIndex,
            { symbol: candidate.definition.symbol, resolution: evidenceTimeframe },
            async () => {
              const operationChanges: Array<Record<string, unknown>> = [];
              const historyLoadResult = historyLoad > 0
                ? await loadAdditionalHistory(tv, historyLoad, selectedIndex) : null;
              if (historyLoadResult !== null) {
                operationChanges.push({ kind: "history_load", result: {
                  ...historyLoadResult.loads.at(-1),
                  requested: historyLoadResult.requestedBars,
                  barsBefore: historyLoadResult.loads[0]?.barsBefore ?? null,
                  added: historyLoadResult.addedBars,
                  ...summarizeHistoryLoad(historyLoadResult),
                  calls: historyLoadResult.loads,
                } });
              }
              const history = await tv.getOhlcv(requestedBars, selectedIndex);
            if (history.symbol.toUpperCase() !== candidate.definition.symbol.toUpperCase()) {
              throw new Error(`OHLCV symbol ${history.symbol} does not match ${candidate.definition.symbol}`);
            }
            if (normalizeResolution(history.resolution) !== evidenceTimeframe) {
              throw new Error(`OHLCV timeframe ${history.resolution} does not match ${evidenceTimeframe}`);
            }
            if (history.bars.length === 0) throw new Error("no OHLCV bars were returned");
              const evaluation = evaluateAnalysisOverlayOutcome(
              candidate.definition,
              history.bars,
              history.resolution,
            );
              return { history, evaluation, operationChanges, historyLoadResult };
            },
          );
          const operationError = transaction.operationError === null
            ? null
            : redactSecrets(transaction.operationError instanceof Error
              ? transaction.operationError.message
              : String(transaction.operationError));
          const restoreError = transaction.restoreError === null
            ? null
            : redactSecrets(transaction.restoreError instanceof Error
              ? transaction.restoreError.message
              : String(transaction.restoreError));
          const history = transaction.value?.history ?? null;
          const evaluation = transaction.value?.evaluation ?? null;
          const changes: Array<Record<string, unknown>> = [
            ...(transaction.change?.operations ?? []),
            ...(transaction.value?.operationChanges ?? []),
          ];

          if (operationError !== null || evaluation === null || history === null) {
            results.push({
              analysisId: candidate.analysisId,
              status: "failed",
              reason: "evaluation_failed",
              error: operationError ?? "evaluation did not produce a result",
              changes,
              chartRestored: restoreError === null,
              restoreError,
            });
          } else {
            const performance = computeAnalysisPathMetrics(
              candidate.definition,
              history.bars,
              evaluation,
            );
            const response = {
              ...evaluation,
              performance,
              trusted: true,
              symbol: candidate.definition.symbol,
              analysisTimeframe: candidate.definition.timeframe,
              evaluationTimeframe: evidenceTimeframe,
              source: {
                kind: "temporary_batch_evaluation_closed_ohlcv",
                requestedBars,
                returnedBars: history.bars.length,
                loadMoreBars: historyLoad,
                historyLoad: transaction.value?.historyLoadResult
                  ? summarizeHistoryLoad(transaction.value.historyLoadResult) : null,
              },
              chartState: {
                chartIndex: selectedIndex,
                restored: restoreError === null,
                restoreError,
                changes,
              },
              qualityIssues: [
                ...evaluation.qualityIssues,
                ...(transaction.value?.historyLoadResult?.requestedCountReached === false ? ["history_request_unmet"] : []),
                ...(restoreError === null ? [] : ["chart_state_restore_failed"]),
              ],
            };
            try {
              const journalResult = await journal.recordOutcome(
                candidate.analysisId,
                candidate.definitionHash,
                {
                  status: evaluation.status,
                  outcome: evaluation.outcome,
                  evaluatedAt: new Date().toISOString(),
                  evidenceTimeframe,
                  evidenceThrough: evaluation.evidence.evidenceThrough,
                  result: response,
                },
              );
              results.push({
                analysisId: candidate.analysisId,
                status: "evaluated",
                result: response,
                journal: {
                  recorded: journalResult.recorded,
                  idempotent: journalResult.idempotent,
                  eventId: journalResult.entry.event_id,
                },
              });
            } catch (err) {
              results.push({
                analysisId: candidate.analysisId,
                status: "evaluated",
                result: response,
                journal: {
                  recorded: false,
                  error: redactSecrets(err instanceof Error ? err.message : String(err)),
                },
              });
            }
          }
          // An evaluation that recorded no outcome (it failed, or found the result already recorded) is noted, so the
          // next selection knows when it was looked at (BACKLOG 102-34). Failing to note it changes nothing else.
          const last = results[results.length - 1];
          const lastJournal = last.journal as { idempotent?: boolean; error?: string } | undefined;
          const attempt = last.status === "failed" || lastJournal?.error !== undefined ? "failed" as const
            : lastJournal?.idempotent === true ? "unchanged" as const : null;
          if (attempt !== null) {
            try {
              await journal.recordAttempt(candidate.analysisId, candidate.definitionHash, attempt);
              last.attemptLog = { result: attempt, recorded: true };
            } catch (err) {
              last.attemptLog = { result: attempt, recorded: false, error: redactSecrets(describeErrorChain(err)) };
            }
          }
          if (restoreError !== null) {
            aborted = true;
            break;
          }
        }

        return jsonResult({
          status: aborted
            ? "aborted"
            : results.some((result) => result.status === "failed" ||
                (result.result as { qualityIssues?: string[] } | undefined)?.qualityIssues?.includes("history_request_unmet") ||
                (result.journal as { error?: string } | undefined)?.error !== undefined)
              ? "partial"
              : "complete",
          dryRun: false,
          changed: results.length > 0,
          chartIndex: selectedIndex,
          processed: results.length,
          remaining: selection.candidates.length - results.length,
          aborted,
          preview,
          results,
        });
      } catch (err) {
        return errorResult(err);
      }
    }),
  );

  server.registerTool(
    "apply_analysis_overlay",
    {
      description:
        "Preview or apply a structured market analysis to an existing Bushido Analysis " +
        "Overlay study. The tool fails closed when the chart symbol, timeframe or overlay " +
        "input contract does not match. Without confirm=true it is read-only and returns a " +
        "preview. With confirm=true it changes only that overlay's inputs, then reads them " +
        "and its drawing totals back for verification. It never places orders or alerts.",
      inputSchema: {
        study_id: z
          .string()
          .regex(/^[\w$]{1,64}$/)
          .describe("Overlay study id returned by add_pine_to_chart or get_chart_context"),
        chart_index: z.number().int().min(0).optional(),
        expected_symbol: SYMBOL_SCHEMA.describe(
          "Exact symbol expected on the target chart, e.g. OANDA:USDJPY",
        ),
        expected_timeframe: z
          .string()
          .regex(/^[A-Za-z0-9]{1,8}$/)
          .describe("Expected chart resolution, e.g. 15, 240, 4H or 1D"),
        analysis_id: z.string().regex(/^[\w.:-]{1,80}$/),
        analyzed_at: z.string().datetime({ offset: true }),
        expires_at: z.string().datetime({ offset: true }).optional(),
        bias: z.enum(["bullish", "bearish", "neutral"]),
        entry_low: z.number().positive(),
        entry_high: z.number().positive(),
        confirmation: z.number().positive().optional(),
        invalidation: z.number().positive(),
        stop: z.number().positive(),
        targets: z.array(z.number().positive()).min(1).max(3),
        confidence: z.number().min(0).max(1),
        note: z.string().max(160).optional(),
        snapshot_id: z.string().uuid().optional().describe(
          "Optional get_market_snapshot snapshot_id binding this analysis to its evidence",
        ),
        strategy_version: z.string().min(1).max(80).optional().describe(
          "Optional strategy or decision-policy version used for this analysis",
        ),
        confirm: z
          .boolean()
          .optional()
          .describe("Must be true to edit the live chart. Default: false = dry run"),
      },
    },
    async ({
      study_id,
      chart_index,
      expected_symbol,
      expected_timeframe,
      analysis_id,
      analyzed_at,
      expires_at,
      bias,
      entry_low,
      entry_high,
      confirmation,
      invalidation,
      stop,
      targets,
      confidence,
      note,
      snapshot_id,
      strategy_version,
      confirm,
    }) =>
      chartOperations.run(async () => {
        try {
        const analysis = {
          analysisId: analysis_id,
          analyzedAt: analyzed_at,
          expiresAt: expires_at,
          bias,
          entryLow: entry_low,
          entryHigh: entry_high,
          confirmation,
          invalidation,
          stop,
          targets,
          confidence,
          note,
        };
        const quality = validateAnalysisPayload(analysis);
        const context = await tv.getChartContext();
        const chart = resolveAnalysisChart(
          context,
          chart_index,
          expected_symbol,
          expected_timeframe,
        );
        const resolvedChartIndex = chart.index;
        const before = await tv.getIndicatorInputs({
          studyId: study_id,
          chartIndex: resolvedChartIndex,
        });
        assertAnalysisOverlayStudy(before, study_id);
        const inputs = buildAnalysisOverlayInputs(analysis, {
          symbol: chart.symbol,
          timeframe: chart.resolution,
          snapshotId: snapshot_id,
          strategyVersion: strategy_version,
        });
        const preview = {
          analysisId: analysis_id,
          symbol: chart.symbol,
          timeframe: chart.resolution,
          studyId: study_id,
          analyzedAt: analyzed_at,
          expiresAt: expires_at ?? null,
          stale: quality.stale,
          bias,
          entryZone: [entry_low, entry_high],
          confirmation: confirmation ?? null,
          invalidation,
          stop,
          targets,
          confidence,
          note: note ?? "",
          snapshotId: snapshot_id ?? null,
          strategyVersion: strategy_version ?? null,
          warnings: quality.warnings,
        };
        if (confirm !== true) {
          return jsonResult({
            dryRun: true,
            action: "apply_analysis_overlay",
            preview,
            confirmRequired: true,
          });
        }

        const applied = await tv.setIndicatorInput(study_id, inputs, {
          chartIndex: resolvedChartIndex,
        });
        const after = await tv.getIndicatorInputs({
          studyId: study_id,
          chartIndex: resolvedChartIndex,
        });
        const verifiedStudy = assertAnalysisOverlayStudy(after, study_id);
        const observed = new Map(verifiedStudy.inputs.map((input) => [input.id, input.value]));
        const inputVerification = inputs.map((input) => ({
          id: input.id,
          expected: input.value,
          observed: observed.get(input.id) ?? null,
          matches: observed.get(input.id) === input.value,
        }));
        const inputsVerified = inputVerification.every((item) => item.matches);
        const observedAnalysis = parseAnalysisOverlayState(verifiedStudy);
        const recalculationSettled = applied.settled !== false;
        if (!recalculationSettled) {
          quality.warnings.push(
            "overlay inputs were applied, but recalculation did not settle within the 20s " +
              "deadline; drawing verification was skipped and dependent reads may be stale",
          );
        }

        let graphicsVerification: unknown = null;
        if (recalculationSettled) {
          try {
            const graphics = await tv.getIndicatorGraphics({
              studyId: study_id,
              chartIndex: resolvedChartIndex,
              limitPerKind: 20,
            });
            graphicsVerification = graphics[0]?.totals ?? null;
          } catch {
            quality.warnings.push("overlay inputs were applied, but drawing verification was unavailable");
          }
        }

        let journalStatus: Record<string, unknown>;
        if (!inputsVerified) {
          journalStatus = {
            recorded: false,
            reason: "overlay_inputs_not_verified",
            remediation: "fix the chart input mismatch, then apply again with confirm=true",
          };
        } else {
          try {
            const scripts = await tv.listPineScripts();
            const owner = scripts.find((script) =>
              script.name === ANALYSIS_OVERLAY_NAME &&
              script.usedBy.some((usage) =>
                usage.chartIndex === resolvedChartIndex && usage.studyId === study_id));
            const usage = owner?.usedBy.find((candidate) =>
              candidate.chartIndex === resolvedChartIndex && candidate.studyId === study_id);
            const journalResult = await journal.recordAnalysis(journalDefinition(observedAnalysis, {
              symbol: chart.symbol,
              timeframe: chart.resolution,
              chartIndex: resolvedChartIndex,
              studyId: study_id,
              pineId: owner?.pineId ?? null,
              pineVersion: usage?.version ?? null,
            }));
            journalStatus = {
              recorded: journalResult.recorded,
              idempotent: journalResult.idempotent,
              eventId: journalResult.entry.event_id,
            };
          } catch (err) {
            const definitionConflict = err instanceof AnalysisDefinitionConflictError;
            quality.warnings.push(
              "overlay inputs were applied and verified, but the local analysis journal write failed",
            );
            journalStatus = {
              recorded: false,
              reason: definitionConflict ? err.code : "journal_write_failed",
              error: redactSecrets(err instanceof Error ? err.message : String(err)),
              remediation: definitionConflict
                ? "assign a new analysis_id and re-apply this chart definition with confirm=true"
                : "verify the journal path, then apply the same analysis again to retry idempotently",
            };
          }
        }

        return jsonResult({
          dryRun: false,
          action: "apply_analysis_overlay",
          applied: true,
          verified: inputsVerified && recalculationSettled,
          inputsVerified,
          recalculationSettled,
          preview,
          inputVerification,
          graphicsVerification,
          operation: applied,
          journal: journalStatus,
          warnings: quality.warnings,
        });
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "get_analysis_journal",
    {
      description:
        "Read locally journaled analysis definitions and their monotonic latest evaluations, " +
        "with the evaluation recorded last beside them when it is not the latest (recentOutcome). " +
        "A completed evaluation is never displaced by a later stale ongoing read. This tool " +
        "does not access or change the TradingView chart.",
      inputSchema: {
        analysis_id: z.string().regex(/^[\w.:-]{1,80}$/).optional(),
        symbol: SYMBOL_SCHEMA.optional(),
        limit: z.number().int().min(1).max(500).optional(),
      },
    },
    async ({ analysis_id, symbol, limit }) => {
      try {
        return jsonResult(await journal.list({
          analysisId: analysis_id,
          symbol,
          limit: limit ?? 50,
        }));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "get_analysis_performance",
    {
      description:
        "Aggregate live analysis-journal outcomes into explicit populations for binary " +
        "win rate, gross/net R, MFE/MAE and timing. Missing historical path metrics, " +
        "non-binary outcomes and absent cost assumptions are excluded with counts rather " +
        "than filled with zero. This read-only tool never mixes Strategy Tester backtests " +
        "into the live-analysis population.",
      inputSchema: {
        symbol: SYMBOL_SCHEMA.optional(),
        bias: z.enum(["bullish", "bearish", "neutral"]).optional(),
        timeframe: z.string().regex(/^[A-Za-z0-9]{1,8}$/).optional(),
        strategy_version: z.string().min(1).max(80).optional(),
        group_by: z.enum(["overall", "symbol", "bias", "timeframe", "strategy_version"]).optional(),
        cost_assumptions: z.array(z.object({
          symbol: SYMBOL_SCHEMA,
          total_price_per_unit: z.number().finite().nonnegative(),
        })).max(20).optional().describe(
          "Optional symbol-specific round-trip costs in instrument price units per unit",
        ),
      },
    },
    async ({ symbol, bias, timeframe, strategy_version, group_by, cost_assumptions }) => {
      try {
        const journalView = await journal.list({ limit: 500 });
        const report = buildAnalysisPerformance(
          journalView.analyses as JournalAnalysisRecord[],
          {
            symbol,
            bias,
            timeframe,
            strategyVersion: strategy_version,
            groupBy: group_by,
            costs: cost_assumptions?.map((cost) => ({
              symbol: cost.symbol,
              totalPricePerUnit: cost.total_price_per_unit,
            })),
          },
        );
        return jsonResult({
          ...report,
          journalPopulation: journalView.total,
          journalScanned: journalView.returned,
          journalScanTruncated: journalView.total > journalView.returned,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "get_analysis_calibration",
    {
      description:
        "Calculate confidence calibration from the local analysis journal. Only " +
        "target_before_stop is labelled positive and stop_before_target negative; ambiguous, " +
        "incomplete, cancelled, neutral, and unevaluated analyses are reported as exclusions.",
      inputSchema: {
        symbol: SYMBOL_SCHEMA.optional(),
        bias: z.enum(["bullish", "bearish", "neutral"]).optional(),
        bins: z.number().int().min(2).max(50).optional(),
      },
    },
    async ({ symbol, bias, bins }) => {
      try {
        return jsonResult(await journal.calibration({ symbol, bias, bins: bins ?? 10 }));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "get_strategy_report",
    {
      description:
        "Read the active Strategy Tester report, or specify chart_index and study_id to read " +
        "a specific strategy without activating its pane. Returns net profit, win rate, profit factor, drawdown, Sharpe/" +
        "Sortino, and the most recent trades with entry/exit details. A live position is " +
        "the last trade with status 'open' and no exit. Percent-style " +
        "fields are fractions (0.33 = 33%). Fails if no strategy is on the chart — use " +
        "run_backtest to test a saved strategy without leaving it on the chart.",
      inputSchema: {
        chart_index: z.number().int().nonnegative().optional()
          .describe("Pane to read with study_id. Without study_id, requires this pane to be active"),
        study_id: z.string().regex(/^[\w.-]{1,128}$/).optional()
          .describe("Read this study directly outside Replay. Requires chart_index and excludes expected_study_id and require_replay_alignment"),
        expected_study_id: z.string().regex(/^[\w.-]{1,128}$/).optional()
          .describe("Require the active Strategy Tester report to belong to this study"),
        require_replay_alignment: z.literal(true).optional()
          .describe("Requires chart_index and expected_study_id. Returns results only when paused Replay selection, cursor and report end agree"),
        trades_limit: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe("Max most-recent trades to include. Default: 20"),
      },
    },
    async ({ trades_limit, chart_index, study_id, expected_study_id, require_replay_alignment }) =>
      chartOperations.run(async () => {
        try {
          if (study_id !== undefined) {
            if (chart_index === undefined) throw new Error("study_id requires chart_index");
            if (expected_study_id !== undefined || require_replay_alignment) {
              throw new Error("study_id cannot be combined with expected_study_id or require_replay_alignment");
            }
          }
          return jsonResult(await tv.getStrategyReport({
            tradesLimit: trades_limit ?? 20,
            ...(chart_index === undefined ? {} : { chartIndex: chart_index }),
            ...(study_id === undefined ? {} : { studyId: study_id }),
            ...(expected_study_id === undefined ? {} : { expectedStudyId: expected_study_id }),
            ...(require_replay_alignment ? { requireReplayAlignment: true } : {}),
          }));
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  const summaryOnlySchema = z.boolean().default(false)
    .describe("Return counts and distinct research IDs instead of every overlapping record.");

  server.registerTool(
    "record_research_period_usage",
    {
      description: "Record a user-reported research data access in a local append-only journal. Requires confirm:true. " +
        "Use a stable series_id across revisions and research projects; data_version is a content hash. " +
        "Records the full inspected UTC interval [from,to), purpose and actual accessed_at. Retries with the same access_id are idempotent; conflicts fail. " +
        "No chart access, orders or file paths. Reporting use is not preregistration or proof of an unused OOS period. " +
        "summary_only:true replaces the listed overlapping records with counts and distinct research IDs.",
      inputSchema: z.strictObject({...researchPeriodUsageRecordInputSchema.shape, confirm: z.literal(true), summary_only: summaryOnlySchema}),
    },
    async (request) => {
      try {
        const {confirm, summary_only, ...input} = request;
        // Parsed without the future-accessed_at refine: the store checks that against its own clock
        // (docs/FORWARD_PERIOD_PLAN.md, P-Q1). `from < to` and the formats are still checked here.
        const result = await researchPeriodUsage.record(researchPeriodUsageRecordInputSchema.parse(input));
        return jsonResult(summary_only ? {...result, prior_overlap: summarizeAssessment(result.prior_overlap)} : result);
      } catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "record_research_period_usage_batch",
    {
      description: `Record 1-${RESEARCH_PERIOD_USAGE_BATCH_MAX} user-reported research data accesses in one call, same fields and rules as record_research_period_usage. ` +
        "Requires confirm:true and unique access_ids. Every record is validated, conflict-checked and capacity-checked before any write, so a rejected batch writes nothing. " +
        "If an I/O failure stops the append after complete lines, an identical retry completes it; a torn partial line fails closed until the file is repaired. " +
        "Records are appended in order, so a later record's prior_overlap includes earlier ones. " +
        "summary_only:true replaces listed overlapping records with counts and distinct research IDs. Reporting use is not preregistration or proof of an unused OOS period.",
      inputSchema: {records: researchPeriodUsageBatchInputSchema, confirm: z.literal(true), summary_only: summaryOnlySchema},
    },
    async ({records, summary_only}) => {
      try {
        const results = await researchPeriodUsage.recordBatch(records);
        const counts = {recorded: results.filter((result) => !result.idempotent).length,
          idempotent: results.filter((result) => result.idempotent).length};
        if (summary_only) return jsonResult({...counts, results: results.map((result) => ({...result, prior_overlap: summarizeAssessment(result.prior_overlap)}))});
        const {byId, reshaped} = shareDeclarationFields(results);
        return jsonResult({...counts, forward_period_declarations_by_id: byId, results: reshaped});
      } catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "preflight_research_oos",
    {
      description: "Read-only pre-execution OOS usage check for an evaluation interval [from,to). " +
        "Any recorded exploration or validation across research IDs and versions of the exact series blocks it. " +
        "No overlap, including declared-unused input, requires external review and never authorizes execution. " +
        "This is a snapshot, not a reservation or execution token; existing backtest tools are not intercepted. No data/chart access or journal append. " +
        "Forward period declarations (declare_forward_period) overlapping the interval block it unless research_id is the declaring study's and the interval is exactly its ended declared period [from, effective_to), not shortened after the start; even then it only requires review. Run it once per series. " +
        "summary_only:true replaces the listed overlapping records with counts and distinct research IDs.",
      inputSchema: z.object({...researchPeriodUsagePreflightSchema.shape, summary_only: summaryOnlySchema}).strict(),
    },
    async (request) => {
      try {
        const {summary_only, ...query} = request;
        const result = await researchPeriodUsage.preflightOos(query);
        return jsonResult(summary_only ? {...result, usage: summarizeAssessment(result.usage)} : result);
      } catch (err) { return errorResult(err); }
    },
  );

  const forwardCall = async (operation: () => Promise<unknown>): Promise<ToolResult> => {
    try { return jsonResult(await operation()); }
    catch (e) {
      const message = e instanceof Error ? e.message : "";
      const sqlite = e instanceof Error && "errcode" in e && typeof e.errcode === "number" ? e.errcode & 255 : 0;
      let code = "forward_unavailable";
      if (/^(forward|diagnostics)_[a-z_]+$/.test(message)) code = message;
      else if (message.includes("ambiguous requested plot title")) code = "forward_ambiguous_plots";
      else if (message.includes("chart operation lock")) code = "forward_chart_lock_unavailable";
      else if (e instanceof TradingViewNotAvailableError || message === "CDP connection closed") code = "forward_tradingview_unavailable";
      else if (sqlite === 11 || sqlite === 26) code = "forward_store_corrupt";
      else if (sqlite === 5 || sqlite === 6) code = "forward_store_busy";
      else if (sqlite) code = "forward_store_unavailable";
      return errorResult(new Error(code));
    }
  };
  server.registerTool("get_strategy_diagnostics", {
    description: "Read the last closed bar of an exact MCP1 Pine study twice. Requires Realtime or Validation mode, " +
      "mode input ID, declared currency and exact minute, 1D or 1W chart. Returns position, wait, decision, " +
      "calendar and ledger evidence. A reported entry decision never authorizes execution. No ledger or chart changes.",
    inputSchema: diagnosticSchema,
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, args => forwardCall(() => chartOperations.run(() => getStrategyDiagnostics(tv, args))));
  server.registerTool("start_forward_test", {
    description: "Preview a local forward ledger on an exact own Pine study in Realtime mode. Use a minute resolution, " +
      "its mode input ID and four exact plot titles (confirmed close UTC milliseconds, balance, signed units, wait minutes). " +
      "For restart recovery, supply all nine recovery_plots from the same ledger. Repeat with confirm:true and the preview " +
      "binding_sha256 to open it. No scheduling, chart changes or orders.",
    inputSchema: forwardStartSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, args => forwardCall(() => chartOperations.run(() => forwardTests.start(tv, args))));
  server.registerTool("record_forward_test", {
    description: "Read the bound chart twice and append confirmed Pine snapshots once to the local ledger. " +
      "Requires confirm:true and binding_sha256. Gaps, changed settings and conflicting rows reject the entire batch. No orders.",
    inputSchema: forwardWriteSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, args => forwardCall(() => chartOperations.run(() => forwardTests.record(tv, args))));
  server.registerTool("audit_forward_continuity", {
    description: "Check the local forward ledger for gaps and count elapsed intervals since the last observation. " +
      "No chart access. Unobserved intervals can include market closures. This never authorizes a restart or orders.",
    inputSchema: forwardStatusSchema.pick({ test_id: true }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, args => forwardCall(() => forwardTests.audit(args)));
  server.registerTool("recover_forward_test", {
    description: "With confirm:true and binding_sha256, verify a saved recovery checkpoint against the same chart, " +
      "append contiguous closed snapshots and return the restored local state. Requires recovery_plots and a prior row. " +
      "No order submission, Pine or chart changes.",
    inputSchema: forwardWriteSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }, args => forwardCall(() => chartOperations.run(() => forwardTests.record(tv, args, true))));
  server.registerTool("get_forward_test_status", {
    description: "Read the local forward ledger binding, state, count and last 1-100 observations (default 1). " +
      "Open means accepting records, not proof of current monitoring. No chart access.",
    inputSchema: forwardStatusSchema,
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, args => forwardCall(() => forwardTests.status(args)));
  server.registerTool("stop_forward_test", {
    description: "Permanently close this local ledger ID with confirm:true and binding_sha256. Preserve history. " +
      "Does not change charts, collectors, alerts or positions.",
    inputSchema: forwardWriteSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, args => forwardCall(() => forwardTests.stop(args)));

  server.registerTool(
    "declare_forward_period",
    {
      description: "Record, with confirm:true, that one research_id intends to use a future period [from,to) on 1-20 exact series only for the one evaluation " +
        "whose frozen protocol protocol_sha256 names. The server clock must be at least 24 h before from; the period lasts 24 h to 366 days and may not " +
        "overlap another active declaration on the same series. Optional hypothesis {kind: strategy|event, id} must be registered in the research journal. " +
        "This is evidence of intent recorded by the local clock, never proof of unused data, a reservation or an approval: no access is refused, and " +
        "check_research_period_usage and preflight_research_oos report declarations and the accesses that overlap them. Identical retries are idempotent. " +
        "No chart access, orders or file paths.",
      inputSchema: z.object({...declareForwardPeriodInputSchema.shape, confirm: z.literal(true)}).strict(),
    },
    async ({confirm, ...input}) => {
      try {
        return jsonResult(await researchPeriodUsage.declareForwardPeriod(input, {findHypothesis: (kind, id) => researchJournal.findHypothesis(kind, id)}));
      } catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "shorten_forward_period",
    {
      description: "With confirm:true, stop declaring the part of a forward period declaration from new_end on. new_end must be at least 24 h after now, " +
        "below the current end, and either the declared from (a full withdrawal) or at least 24 h after it. research_id must match the declaration. " +
        "A shortening recorded within 24 h of the start or after it marks the declaration shortened_after_start, and preflight_research_oos then never " +
        "reaches its review answer for it. The part no longer declared may be declared by other studies. Identical retries are idempotent. " +
        "No chart access, orders or file paths.",
      inputSchema: z.object({...shortenForwardPeriodInputSchema.shape, confirm: z.literal(true)}).strict(),
    },
    async ({confirm, ...input}) => {
      try { return jsonResult(await researchPeriodUsage.shortenForwardPeriod(input)); }
      catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "compare_research_evidence",
    {
      description: "Compare caller-supplied SHA-256 manifests for previous/current research data, code, runner, candidate rule, parameters and environment. " +
        "Reports changed and unknown axes plus required revalidation checks. Missing values never match. " +
        "Does not read files, authenticate hashes, execute code, persist records or certify compatibility, calibration, unused OOS or candidate eligibility.",
      inputSchema: researchEvidenceComparisonSchema,
    },
    async (request) => {
      try { return jsonResult(compareResearchEvidence(request)); }
      catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "check_research_period_usage",
    {
      description: "Check recorded research data usage for a UTC interval [from,to). " +
        "Finds overlapping use of the same stable series_id across ALL research IDs and data versions. " +
        "No recorded overlap means unknown outside this journal, never unused or approved OOS. " +
        "A declared-unused assertion is user supplied and cannot prove unused status. Does not record an access or reserve a period. " +
        "Also lists forward period declarations (declare_forward_period) on the interval and the accesses overlapping them; fails closed when the declarations journal cannot be read. " +
        "Unknown fields, including research_id, are rejected; pass research_id to preflight_research_oos instead. " +
        "summary_only:true replaces the listed overlapping records with counts and distinct research IDs.",
      // Strict: research_id belongs to preflight_research_oos, and a check given one would silently ignore it
      // (docs/FORWARD_PERIOD_DESIGN.md, F9g).
      inputSchema: z.object({...researchPeriodUsageCheckSchema.shape, summary_only: summaryOnlySchema}).strict(),
    },
    async (request) => {
      try {
        const {summary_only, ...query} = request;
        const result = await researchPeriodUsage.check(researchPeriodUsageCheckSchema.parse(query));
        return jsonResult(summary_only ? summarizeAssessment(result) : result);
      } catch (err) { return errorResult(err); }
    },
  );

  // Lazy: existing tools, including their retries, never construct or read the registry.
  let seriesRelationStore = researchSeriesRelations;
  const getSeriesRelationStore = () => {
    const protectedPaths = [researchPeriodUsage.relationJournalPath, researchPeriodUsage.relationDeclarationPath,
      researchTrials.relationJournalPath].filter((p): p is string => p !== undefined);
    seriesRelationStore ??= new ResearchSeriesRelationStore(undefined, { protectedPaths });
    for (const path of protectedPaths) assertRelationJournalDistinct(seriesRelationStore.filePath, path);
    return seriesRelationStore;
  };
  server.registerTool(
    "record_research_series_relations",
    {
      description: "Append caller-declared version-specific series definitions, aliases, declared parent support windows, related pairs or revocations to a separate local registry. Requires explicit confirmation. No market data, chart operation or computation. Evidence hashes are integrity references, not authenticated provenance. See docs/RESEARCH_SERIES_RELATIONS.md.",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: z.object({ records: seriesRelationBatchSchema, confirm: z.literal(true) }).strict(),
    },
    async ({ records }) => {
      try { return jsonResult(await getSeriesRelationStore().recordBatch(records)); }
      catch (err) { return errorResult(err); }
    },
  );
  server.registerTool(
    "check_research_series_history",
    {
      description: "Explicit diagnostic over usage or trial history: exact IDs, version-bound aliases or shared declared source support. Captures target then registry under their locks; supports pinned prefix snapshots. Does not change old records/retries/reuses or resolve forward declarations; never grants execution or unused-data proof. Local locks may create directories and temporary lock files.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: relatedHistoryQuerySchema,
    },
    async (input) => {
      try {
        const relations = input.mode === "exact" ? { filePath: "", withSnapshot: async () => { throw new Error("exact mode must not read registry"); } }
          : getSeriesRelationStore();
        return jsonResult(await checkRelatedResearchHistory(input, {
          relations,
          usage: researchPeriodUsage.withRelationSnapshot ? { withRelationSnapshot: researchPeriodUsage.withRelationSnapshot.bind(researchPeriodUsage) } : undefined,
          trials: researchTrials.withRelationSnapshot ? { withRelationSnapshot: researchTrials.withRelationSnapshot.bind(researchTrials) } : undefined,
        }));
      } catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "save_research_experiment",
    {
      description: "Preview a deterministic local ledger experiment, then save with confirm:true and the preview's expectedExperimentId. " +
        "Read, report or rerun by experimentId, or compare with otherExperimentId. Supports walkForward and pairedMonteCarlo. Never trades or connects to a chart.",
      inputSchema: researchExperimentSchema,
      annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (input, extra) => {
      try {
        return jsonResult(await researchExperiment(input, strategyOutcomes, researchTrials,
          researchExperimentDirectory, extra.signal), true);
      } catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "record_research_trials",
    {
      description: `Record 1-${RESEARCH_TRIALS_BATCH_MAX} trial sets in a local append-only journal: how many configurations one study evaluated, ` +
        "discarded ones included, on which stable series_ids, data_version and UTC interval [from,to). Requires confirm:true. " +
        "count_basis is enumerated, inferred or lower_bound; outcome_seen is pnl, forecast_only or none. " +
        "reuses names the earlier trial sets (on a shared series, tried no later) where the configurations evaluated again were first evaluated, so checks count them once; record trial sets in the order tried. " +
        "Stores counts, never metrics, returns or file paths; note is free text the tool cannot check, so keep results and paths out of it. " +
        "Every record is validated and conflict-checked before any write, so a rejected call writes nothing; series_ids and reuses are stored sorted; " +
        "retries with the same trial_set_id and input are idempotent, conflicts fail. Each result carries prior_trials, the counts recorded before it on its series and interval. " +
        "Not a preregistration, and counts are not independent trials.",
      // Strict, so a misspelt or unsupported top-level field is refused rather than ignored before a write.
      inputSchema: z.object({records: researchTrialsBatchSchema, confirm: z.literal(true)}).strict(),
    },
    async ({records}) => {
      try {
        const results = await researchTrials.recordBatch(records);
        return jsonResult({recorded: results.filter((result) => !result.idempotent).length,
          idempotent: results.filter((result) => result.idempotent).length, results});
      } catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "check_research_trials",
    {
      description: "Count the recorded trial sets that share a series_id with the query and overlap the UTC interval [from,to), across all research IDs and data versions. " +
        "Returns the configurations reported; the net count, each match's first-evaluated configurations plus the largest reuse of each trial set outside the matches; " +
        "and the split by count_basis, outcome_seen and research ID. " +
        "Every total is a lower bound: unrecorded studies are missing, counts are caller reported, and configurations are not independent trials. " +
        "Read-only; never reads data. summary_only:true omits the matching records.",
      inputSchema: z.object({...researchTrialsCheckSchema.shape, summary_only: z.boolean().default(false)
        .describe("Return the counts and research IDs without the matching records.")}).strict(),
    },
    async (request) => {
      try {
        const {summary_only, ...query} = request;
        const result = await researchTrials.check(researchTrialsCheckSchema.parse(query));
        return jsonResult(summary_only ? summarizeTrialsAssessment(result) : result);
      } catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "analyze_trade_features",
    {
      description: "Attach as-of entry features from immutable local bars, including hourly volatility, candle shape, " +
        "confirmed structure, EMA slopes, session and previously released events. No chart access.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: tradeFeaturesSchema,
    },
    async input => {
      try { return jsonResult(analyzeTradeFeatures(await tradePaths.get(input.artifactId), input), true); }
      catch (error) { return errorResult(error); }
    },
  );

  server.registerTool(
    "analyze_trade_paths",
    {
      description: "Measure directional excursions, recovery and simple R target hits on registered closed M1 candles. " +
        "Use the artifactId from the local ledger importer with --trade-paths. No chart access or orders.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: tradePathsSchema,
    },
    async input => {
      try { return jsonResult(analyzeTradePaths(await tradePaths.get(input.artifactId), input), true); }
      catch (error) { return errorResult(error); }
    },
  );

  server.registerTool(
    "analyze_barrier_order",
    {
      description: "Compare take-profit and stop first touches in initial risk units on registered closed M1 candles. " +
        "Report ambiguous intrabar order and incomplete coverage separately. No chart access or orders.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: barrierOrderSchema,
    },
    async input => {
      try { return jsonResult(analyzeBarrierOrder(await tradePaths.get(input.artifactId), input), true); }
      catch (error) { return errorResult(error); }
    },
  );

  server.registerTool(
    "summarize_backtest_ledger",
    {
      description: "Summarize a locally registered immutable backtest ledger by SHA-256 artifact ID. " +
        "Filter exact symbols, direction, and exit timestamps (UTC, from inclusive/to exclusive); group by symbol, year, month, " +
        "UTC week (Monday start), or exact entry comment. An optional fixed is_oos_split_at between from and to " +
        "splits contained trades and reports boundary-crossing trades separately, without selecting parameters. " +
        "Requires explicit flat round-trip cost in bps. Recomputes PF from trade-level net wins/losses, never averages PFs. " +
        "Reports sample break-even flat round-trip cost and signed cost headroom for each population; not an execution guarantee or confidence bound. " +
        "Returns the entire-ledger baseline, selected subset and excluded complement at the same cost, with complete-case common-opportunity deltas. " +
        "All filters including dates define selection, not the baseline. Missing outcomes remain missing. No chart access, orders, imports, or arbitrary file paths. " +
        "Register normalized direction-adjusted gross-bps evidence with the local import CLI first. " +
        "Optional research_id explicitly enables a local append-only slice exploration journal write before returning metrics; " +
        "it also records automatic period usage for the entire ledger trade envelope, not underlying price lookbacks. " +
        "Optional usage_access_id with research_id makes period-record retries idempotent; slice call counts still increment. " +
        "omitting it is explicitly untracked. Recording failure returns an error without metrics. " +
        "Counts cover recorded calls for this research ID and artifact only, not all searches or independent trials.",
      inputSchema: {
        ...backtestLedgerSummarySchema.shape,
        research_id: backtestSliceResearchIdSchema.optional(),
        usage_access_id: backtestSliceResearchIdSchema.optional(),
      },
    },
    async (request) => {
      try {
        const { research_id, usage_access_id, ...filters } = request;
        if (usage_access_id !== undefined && research_id === undefined) throw new Error("usage_access_id requires research_id");
        const ledger = await backtestLedgers.get(request.artifact_id);
        const summary = summarizeBacktestLedger(ledger, filters);
        let period_usage: unknown = { status: "untracked", limitations: ["research_id_required_for_automatic_period_usage"] };
        if (research_id !== undefined) {
          const from = ledger.trades.reduce((min, row) => row.entry_at < min ? row.entry_at : min, ledger.trades[0].entry_at);
          const last = ledger.trades.reduce((max, row) => row.exit_at > max ? row.exit_at : max, ledger.trades[0].exit_at);
          // Include the last observed exit in the half-open interval, even for zero-duration trades.
          const to = new Date(Date.parse(last) + 1).toISOString();
          const hash = (value: string) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
          const access_id = usage_access_id ?? `ledger-access:${randomUUID()}`;
          const recorded = await researchPeriodUsage.recordToolAccess({
            access_id, research_id, series_id: `ledger-source:${hash(ledger.source_id).slice(7)}`,
            data_version: request.artifact_id, from, to, purpose: "exploration",
            request_sha256: hash(JSON.stringify({contract: "ledger_period_usage_v1", filters: summary.filters})),
          });
          period_usage = { status: "tracked", access_id, record: recorded,
            limitations: ["ledger_trade_envelope_not_underlying_price_history", "source_id_is_importer_supplied",
              "different_source_ids_and_external_access_are_not_reconciled", "recorded_attempt_is_not_proof_of_result_delivery"] };
        }
        const exploration = research_id === undefined
          ? { status: "untracked", limitations: ["slice_search_count_is_not_tracked"] }
          : await backtestSliceJournal.recordSummary(research_id, summary);
        const limitations = research_id === undefined ? summary.limitations
          : summary.limitations.filter((item) => item !== "slice_search_count_is_not_tracked");
        return jsonResult({ ...summary, limitations, exploration, period_usage });
      }
      catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "compare_forecast_losses",
    {
      description: "Compare two variance or covariance forecasts, A and B, on one horizon-1 forecast evaluation set under QLIKE or MSE " +
        "(d = loss(A) - loss(B), lower is better). Returns the Diebold-Mariano test with Newey-West HAC and a fixed robustness battery: " +
        "four fixed sub-periods, the trim of the 1% of days most favourable to the favoured side with its own missing days imputed worst case, " +
        "the breakdown count k*, a secondary proxy and a centred stationary bootstrap. " +
        "battery_outcome no_listed_conflict means only that the listed sign checks did not flip; it is never evidence of superiority. " +
        "Pass exactly one of artifact_id (registered with tradingview-mcp-import-forecast-set) or inline_set (scalar, at most 2,000 dates, same schema). " +
        "A set whose source_id is proxy-set:<hex> (written only by the import CLI's --proxy-set join) is first verified against its stored, " +
        "journaled proxy set, and fails without statistics on any difference; its search adds proxy_rule_variants and proxy_bar_series_versions, " +
        "the realized covariance rule variants and bar-series versions on overlapping data. " +
        "Optional research_id writes period usage for each underlying series and the set source, then an exploration journal entry, before returning; " +
        "search then counts calls under this research_id and calls under any research_id on overlapping data. " +
        "Without research_id the outcome is at most no_listed_conflict_untracked and nothing is written. " +
        "Optional usage_access_id (1-100 characters) with research_id makes period-record retries idempotent; journal call counts still increment. " +
        "A recording failure returns an error without statistics. No chart access, orders or arbitrary file paths.",
      // Strict: a misspelled research_id must fail, not run silently untracked (code review L9).
      inputSchema: z.object({
        artifact_id: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional(),
        inline_set: forecastSetInputSchema.optional(),
        loss: z.enum(["qlike", "mse"]),
        research_id: backtestSliceResearchIdSchema.optional(),
        usage_access_id: z.string().regex(/^[A-Za-z0-9_.:-]{1,100}$/).optional(),
      }).strict(),
    },
    async ({ artifact_id, inline_set, loss, research_id, usage_access_id }) => {
      try {
        if ((artifact_id === undefined) === (inline_set === undefined)) throw new Error("pass exactly one of artifact_id and inline_set");
        if (usage_access_id !== undefined && research_id === undefined) throw new Error("usage_access_id requires research_id");
        const inline = inline_set !== undefined;
        const loaded = artifact_id !== undefined
          ? { set: await forecastSets.get(artifact_id), artifact_id }
          : normalizeInlineForecastSet(inline_set);
        // A proxy-set source is verified against its proxy set before anything else (realized covariance design F2,
        // G6), and its search counts the rule variants and bar versions behind the proxies (G8). These are read-only
        // counts, so they are reported untracked too. Other sources never touch the proxy-set store or the journal.
        let proxyCounts: { proxy_rule_variants: number; proxy_bar_series_versions: number } | undefined;
        if (loaded.set.source_id.startsWith(PROXY_SET_SOURCE_PREFIX)) {
          await verifyForecastSetAgainstProxySet(loaded.set, { proxySets, journal: realizedCovarianceJournal, resolver: zoneResolver });
          const counts = await realizedCovarianceJournal.search(loaded.set.underlying_series_ids, forecastSetEnvelope(loaded.set));
          proxyCounts = { proxy_rule_variants: counts.distinct_rules, proxy_bar_series_versions: counts.distinct_bar_series_versions };
        }
        const result = compareForecastLosses(loaded.set, { loss, tracked: research_id !== undefined });
        let period_usage: unknown = { status: "untracked", limitations: ["research_id_required_for_automatic_period_usage"] };
        let search: unknown = { status: "untracked", ...proxyCounts, limitations: ["search_count_is_not_tracked"] };
        if (research_id !== undefined) {
          const hash = (value: string) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
          const base = usage_access_id ?? `forecast-access:${randomUUID()}`;
          const { from, to } = forecastSetEnvelope(loaded.set);
          const request_sha256 = hash(JSON.stringify({ artifact: loaded.artifact_id, contract: FORECAST_LOSS_CONTRACT, loss }));
          // Index 0 is the set's source; the underlying series follow in artifact order, so a retry maps to the same IDs.
          const series = [`forecast-set-source:${forecastSetSourceDigest(loaded.set.source_id).slice(7)}`, ...loaded.set.underlying_series_ids];
          const recorded = await researchPeriodUsage.recordToolAccessBatch("compare_forecast_losses", series.map((series_id, index) => ({
            access_id: `${base}:${index}`, research_id, series_id, data_version: loaded.artifact_id, from, to,
            purpose: "exploration", request_sha256,
          })));
          period_usage = { status: "tracked", access_id_base: base,
            records: recorded.map((record) => ({ access_id: record.access_id, series_id: record.series_id, idempotent: record.idempotent,
              overlapped_forward_period_declarations: record.overlapped_forward_period_declarations })),
            limitations: ["forecast_evaluation_window_not_estimation_history", "source_id_and_series_ids_are_importer_supplied",
              "different_source_ids_and_external_access_are_not_reconciled", "recorded_attempt_is_not_proof_of_result_delivery"] };
          let journal;
          try {
            journal = await forecastLossJournal.record({ research_id, artifact_id: loaded.artifact_id, set: loaded.set, loss,
              battery_outcome: result.battery_outcome });
          } catch (error) {
            throw new Error(`forecast loss journal write failed after period usage was recorded as ${base}:0-${series.length - 1}; ` +
              `no statistics returned: ${error instanceof Error ? error.message : String(error)}`);
          }
          search = { ...journal, ...proxyCounts, period_usage_prior_overlap: summarizePriorOverlap(recorded) };
        }
        const { contract, status, battery_outcome, robustness_conflicts, non_decisive_disagreements, withheld_reasons,
          withheld_reasons_scope, candidateEligible, statistical_calibration, limitations, ...statistics } = result;
        return jsonResult({ contract, status, battery_outcome, robustness_conflicts, non_decisive_disagreements,
          withheld_reasons, withheld_reasons_scope, search, period_usage,
          input: inline ? "inline" : "artifact", artifact_id: loaded.artifact_id, ...statistics,
          candidateEligible, statistical_calibration,
          limitations: inline ? [...limitations, "inline_input_not_stored_hash_not_reverifiable"] : limitations });
      }
      catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "compute_realized_covariance",
    {
      description: "Compute a daily realized covariance proxy from 1-8 imported bar series (tradingview-mcp-import-bar-series) under " +
        "caller-chosen rules: bar interval, IANA time zone, local day end, weekdays, a missing-slot limit, the first interval " +
        "(from the previous day's endpoint or within the day) and log or log-percent returns. " +
        "Each produced day gets the realized covariance and the daily return outer product, or a drop cause; missing bars widen " +
        "intervals and are never filled. The per-day values are stored as a proxy set (export with tradingview-mcp-export-proxy-set); " +
        "the response returns only its proxy_set_id, day counts, the missing-slot distribution, diagnostics (modal first and last bar " +
        "times per weekday, non-slot bars, invalid closes, identical-close pairs) and search counts. " +
        "Every call is appended to a local computation journal, with or without research_id, and search counts calls, rule variants " +
        "and bar-series versions on overlapping data. Optional research_id first writes period usage for the proxy-set source and " +
        "each bar series over the bars read; usage_access_id (1-100 characters) makes those records idempotent on retry. " +
        "Any failure returns an error without a summary. A noisy proxy, not the true covariance, and not a trading or risk result. " +
        "No chart access, orders or arbitrary file paths.",
      // Strict: a misspelled research_id must fail, not run silently untracked.
      inputSchema: z.object({
        series: z.array(z.string().regex(/^sha256:[a-f0-9]{64}$/)).min(1).max(8),
        rules: realizedCovarianceRulesSchema,
        from_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        to_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        research_id: backtestSliceResearchIdSchema.optional(),
        usage_access_id: z.string().regex(/^[A-Za-z0-9_.:-]{1,100}$/).optional(),
      }).strict(),
    },
    async ({ series, rules: requestedRules, from_date, to_date, research_id, usage_access_id }) => {
      try {
        if (usage_access_id !== undefined && research_id === undefined) throw new Error("usage_access_id requires research_id");
        // 1. Validate and compute (docs/REALIZED_COVARIANCE_DESIGN.md, "MCP tool"). The proxy-set ID is known
        // before anything is written.
        const { rules, rules_sha256 } = canonicalizeRules(requestedRules);
        const loaded: { artifact_id: string; bars: BarSeries }[] = [];
        for (const artifact_id of series) {
          const bars = await barSeries.get(artifact_id).catch((error: NodeJS.ErrnoException): never => {
            if (error?.code === "ENOENT") throw new RealizedCovarianceError("bar_series_not_found", artifact_id);
            throw error;
          });
          loaded.push({ artifact_id, bars });
        }
        const computed = computeRealizedCovariance({ rules, rules_sha256, from_date, to_date, series: loaded, resolver: zoneResolver });
        const { set, artifact_id: proxy_set_id } = normalizeProxySet(computed.proxy);
        const underlying = set.underlying_series_ids;
        const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
        // Names what was already written, for an error after a write (design G6).
        const written: string[] = [];
        // 2. Period usage, with research_id: index 0 is the proxy-set source, then each bar series in axis order,
        // all over the span the call reads.
        let period_usage: unknown = { status: "untracked", limitations: ["research_id_required_for_automatic_period_usage",
          "period_usage_checks_do_not_read_the_computation_journal"] };
        let prior_overlap: ReturnType<typeof summarizePriorOverlap> | undefined;
        if (research_id !== undefined) {
          const base = usage_access_id ?? `rc-access:${randomUUID()}`;
          const request_sha256 = `sha256:${createHash("sha256").update(JSON.stringify({ contract: set.algorithm_version,
            bar_series: series, rules_sha256, from_date, to_date })).digest("hex")}`;
          const records = [{ series_id: `proxy-set-source:${proxy_set_id.slice(7)}`, data_version: proxy_set_id },
            ...loaded.map((s) => ({ series_id: s.bars.series_id, data_version: s.artifact_id }))];
          const recorded = await researchPeriodUsage.recordToolAccessBatch("compute_realized_covariance", records.map((record, index) => ({
            access_id: `${base}:${index}`, research_id, ...record, from: computed.envelope.from, to: computed.envelope.to,
            purpose: "exploration", request_sha256,
          })));
          written.push(`period usage was recorded as ${base}:0-${records.length - 1}`);
          prior_overlap = summarizePriorOverlap(recorded);
          period_usage = { status: "tracked", access_id_base: base,
            records: recorded.map((record) => ({ access_id: record.access_id, series_id: record.series_id, idempotent: record.idempotent,
              overlapped_forward_period_declarations: record.overlapped_forward_period_declarations })),
            limitations: ["bar_window_read_not_later_forecast_use", "series_ids_are_importer_supplied",
              "different_source_ids_and_external_access_are_not_reconciled", "recorded_attempt_is_not_proof_of_result_delivery"] };
        }
        // 3. The computation journal, always: the proxy-set verification requires this record (D12).
        const { summary } = computed;
        let journal;
        try {
          journal = await realizedCovarianceJournal.record({ rules, rules_sha256, bar_series: series, underlying_series_ids: underlying,
            from_date, to_date, proxy_set_id, research_id: research_id ?? null, tzdata: computed.tzdata,
            kept_days: summary.kept_days, dropped_days: summary.produced_days - summary.kept_days, envelope: computed.envelope });
        } catch (error) {
          throw new Error(`realized covariance journal write failed${written.length ? ` after ${written.join(" and ")}` : ""}; ` +
            `no summary returned: ${message(error)}`);
        }
        written.push(`computation journal record ${journal.sequence} was appended`);
        // 4. The proxy set, idempotent: retrying the same call stores it.
        try {
          await proxySets.register(set);
        } catch (error) {
          throw new Error(`proxy set store write failed after ${written.join(" and ")}; no summary returned: ${message(error)}`);
        }
        return jsonResult({
          proxy_set_id, algorithm_version: set.algorithm_version, rules_sha256, rules, tzdata: computed.tzdata,
          from_date, to_date, envelope: computed.envelope,
          ...summary,
          diagnostics: { series: computed.diagnostics, identical_close_pairs: set.identical_close_pairs },
          search: { ...journal.search, ...(prior_overlap ? { period_usage_prior_overlap: prior_overlap } : {}),
            limitations: [...REALIZED_COVARIANCE_SEARCH_LIMITATIONS] },
          period_usage,
          limitations: computed.limitations,
        });
      }
      catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "backtest_risk_forecast",
    {
      description: "Backtest the VaR and volatility-targeting behaviour of forecasts A and B in a forecast set joined to a realized-covariance proxy set " +
        "(source proxy-set:<hex>, from tradingview-mcp-import-forecast-set --proxy-set), for one portfolio weight vector. " +
        "The signed daily returns are re-derived from the proxy set's own bar series and used only if the recomputation equals the stored proxy set; " +
        "nothing the caller supplies enters them. VaR at fixed 1% and 5% levels from the forecast variance under a normal quantile with zero mean: " +
        "Kupiec, Christoffersen independence and conditional coverage tests with Monte Carlo results (9,999 draws; a permutation null for independence) " +
        "and asymptotic p-values beside them. Own forecast nulls are evaluated both as hits and as non-hits; a split is indeterminate_due_to_own_nulls, " +
        "and more than ceil(T/100) blocks that forecast. A non-rejection is not evidence of a correct risk model. " +
        "Ex-post volatility targeting at target_annual_vol (its unit must equal the proxy set's return_unit): realized-to-target ratios from daily returns " +
        "and from the intraday proxy, compounded drawdown with ruin, uncapped leverage, groups by the 5/60-date realized-variance ratio known before each day, " +
        "and the leverage carried into the 10 worst days. No costs or execution. Every call is journaled, with or without research_id; " +
        "optional research_id first writes period usage for the set source and each bar series over the bars read. " +
        "candidateEligible is always false. No chart access, orders or arbitrary file paths.",
      // Strict: a misspelled research_id must fail, not run silently untracked.
      inputSchema: z.object({
        artifact_id: z.string().regex(/^sha256:[a-f0-9]{64}$/),
        weights: z.array(z.number()).min(1).max(8),
        target_annual_vol: z.object({ value: z.number().positive(), unit: z.enum(["log", "log_percent"]) }).strict(),
        research_id: backtestSliceResearchIdSchema.optional(),
        usage_access_id: z.string().regex(/^[A-Za-z0-9_.:-]{1,100}$/).optional(),
      }).strict(),
    },
    async ({ artifact_id, weights, target_annual_vol, research_id, usage_access_id }) => {
      try {
        if (usage_access_id !== undefined && research_id === undefined) throw new Error("usage_access_id requires research_id");
        // The order fixes which error wins (docs/RISK_FORECAST_BACKTEST_PLAN.md, step 6).
        const set = await forecastSets.get(artifact_id);
        if (!set.source_id.startsWith(PROXY_SET_SOURCE_PREFIX)) {
          throw new RiskBacktestError("risk_backtest_requires_proxy_set_source", `${artifact_id} has source ${set.source_id}`);
        }
        const normalized = normalizeWeights(weights, set.n);
        const proxySet = await verifyForecastSetAgainstProxySet(set, { proxySets, journal: realizedCovarianceJournal, resolver: zoneResolver });
        if (target_annual_vol.unit !== proxySet.rules.return_unit) {
          throw new RiskBacktestError("target_unit_mismatch", `the proxy set's return unit is ${proxySet.rules.return_unit}`);
        }
        const { returns, span } = await rederiveReturns({ set, proxySet, barSeries, resolver: zoneResolver });
        // Read before any write, so a failure here leaves nothing behind (code review C2).
        const proxyCounts = await realizedCovarianceJournal.search(set.underlying_series_ids, span);
        const result = backtestRiskForecast({ dates: set.dates, dropCause: proxyRunOf(proxySet, set).drop_cause, returns, rc: set.primary,
          forecasts: [set.a, set.b], weights: normalized, targetValue: target_annual_vol.value, returnUnit: proxySet.rules.return_unit,
          weekdays: proxySet.rules.day_weekdays.length });
        const target = { value: target_annual_vol.value, unit: target_annual_vol.unit };
        const proxy_set_id = set.source_sha256;

        let period_usage: unknown = { status: "untracked", limitations: ["research_id_required_for_automatic_period_usage"] };
        let prior_overlap: ReturnType<typeof summarizePriorOverlap> | undefined;
        const written: string[] = [];
        if (research_id !== undefined) {
          const hash = (value: string) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
          const base = usage_access_id ?? `risk-access:${randomUUID()}`;
          const request_sha256 = hash(JSON.stringify({ artifact: artifact_id, contract: RISK_BACKTEST_CONTRACT, weights: normalized, target }));
          // Index 0 is the set's source with the set's ID; the underlying series follow with the bar series actually read.
          const records = [{ series_id: `forecast-set-source:${forecastSetSourceDigest(set.source_id).slice(7)}`, data_version: artifact_id },
            ...set.underlying_series_ids.map((series_id, i) => ({ series_id, data_version: proxySet.bar_series[i] }))];
          const recorded = await researchPeriodUsage.recordToolAccessBatch("backtest_risk_forecast", records.map((record, index) => ({
            access_id: `${base}:${index}`, research_id, ...record, from: span.from, to: span.to, purpose: "exploration", request_sha256,
          })));
          written.push(`period usage was recorded as ${base}:0-${records.length - 1}`);
          prior_overlap = summarizePriorOverlap(recorded);
          period_usage = { status: "tracked", access_id_base: base,
            records: recorded.map((record) => ({ access_id: record.access_id, series_id: record.series_id, idempotent: record.idempotent,
              overlapped_forward_period_declarations: record.overlapped_forward_period_declarations })),
            limitations: ["bar_window_read_not_forecast_estimation_history", "series_ids_are_importer_supplied",
              "different_source_ids_and_external_access_are_not_reconciled", "recorded_attempt_is_not_proof_of_result_delivery"] };
        }
        const journalForecast = (forecast: NonNullable<typeof result.forecasts>["a"]) => (forecast.status === "evaluated"
          ? { status: "evaluated" as const, own_nulls: forecast.own_nulls, levels: forecast.var.map((entry) => ({ level: entry.level,
            x: entry.hits.without_own_nulls, T: entry.T, results: { kupiec: entry.kupiec.result, independence: entry.independence.result,
              conditional_coverage: entry.conditional_coverage.result } })) }
          : { status: "blocked" as const, own_nulls: forecast.own_nulls });
        let journal;
        try {
          const hashes = forecastSetComponentHashes(set);
          journal = await riskBacktestJournal.record({ research_id: research_id ?? null, forecast_set_id: artifact_id, proxy_set_id,
            rules_sha256: proxySet.rules_sha256, bar_series: proxySet.bar_series, underlying_series_ids: set.underlying_series_ids,
            run: { from_date: set.dates[0], to_date: set.dates[set.dates.length - 1] }, span, a_sha256: hashes.a, b_sha256: hashes.b,
            weights: normalized, target,
            forecasts: result.forecasts === null ? null : { a: journalForecast(result.forecasts.a), b: journalForecast(result.forecasts.b) },
            outcome: result.days.outcome });
        } catch (error) {
          throw new Error(`risk backtest journal write failed${written.length ? ` after ${written.join(" and ")}` : ""}; no statistics returned: ` +
            (error instanceof Error ? error.message : String(error)));
        }
        return jsonResult({
          contract: RISK_BACKTEST_CONTRACT,
          candidateEligible: false,
          unused_proven: false,
          input: { artifact_id, evidence_tier: set.evidence_tier, source_id: set.source_id, proxy_set_id, series_ids: set.underlying_series_ids,
            run: { from_date: set.dates[0], to_date: set.dates[set.dates.length - 1] }, weights: normalized, target,
            periods_per_year: 52 * proxySet.rules.day_weekdays.length },
          days: result.days,
          scale_check: result.scale_check,
          forecasts: result.forecasts,
          tests_reported: result.tests_reported,
          search: { this_research_id: journal.search.this_research_id, overlapping_data: journal.search.overlapping_data,
            proxy_rule_variants: proxyCounts.distinct_rules, proxy_bar_series_versions: proxyCounts.distinct_bar_series_versions,
            ...(prior_overlap ? { period_usage_prior_overlap: prior_overlap } : {}), limitations: journal.search.limitations },
          period_usage,
          limitations: [...RISK_BACKTEST_LIMITATIONS, ...(proxySet.rules.first_interval === "within_day" ? [WITHIN_DAY_LIMITATION] : [])],
        });
      }
      catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "get_strategy_trade_ledger",
    {
      description:
        "Read a stable, paginated ledger of every trade available in the active Strategy " +
        "Tester report. Returns entry/exit, direction, profit, quantity, duration, and " +
        "run-up/drawdown/commission when TradingView exposes them. Start with offset 0; " +
        "pass the returned ledgerId as expected_ledger_id on later pages to fail closed if " +
        "the strategy recalculates. Read-only and requires an active strategy. To bind a " +
        "fixed Pine version without paging: capture_report_state=true returns ledgerId, " +
        "studyId and reportStateSha256 (8 KiB cap); a later call with identity_study_id, " +
        "expected_ledger_id and expected_report_state_sha256 confirms the same report and " +
        "returns only the Pine identity, which get_pine_source can then hash once.",
      inputSchema: {
        chart_index: z.number().int().nonnegative().optional().describe("Require this chart index to be active"),
        expected_study_id: z.string().regex(/^[\w.-]{1,128}$/).optional(),
        require_replay_alignment: z.literal(true).optional()
          .describe("Requires chart_index and expected_study_id. Returns results only when paused Replay selection, cursor and report end agree"),
        offset: z
          .number()
          .int()
          .min(0)
          .max(10_000_000)
          .optional()
          .describe("Zero-based trade offset. Default: 0"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe("Trades to return in this page. Default: 200, maximum: 500"),
        expected_ledger_id: z
          .string()
          .regex(/^sha256:[a-f0-9]{64}$/)
          .optional()
          .describe("ledgerId from page 1; rejects mixed pages after recalculation"),
        identity_study_id: z.string().regex(/^[\w.-]{1,128}$/).optional()
          .describe("Return only the bounded Pine identity of this exact active study; requires both captured hashes"),
        expected_report_state_sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional()
          .describe("Previously captured pine_report_state_v1 SHA-256 for this ledger and study"),
        capture_report_state: z.literal(true).optional()
          .describe("Return only the pine_report_state_v1 capture of the active strategy: ledgerId, studyId, " +
            "fixed Pine id and version, reportStateSha256 and the hashed state (8 KiB cap). Optional expected_ledger_id; " +
            "no pagination or identity arguments"),
      },
    },
    async ({ offset, limit, expected_ledger_id, identity_study_id, expected_report_state_sha256, capture_report_state,
      chart_index, expected_study_id, require_replay_alignment }) => {
      const binding = {
        ...(chart_index === undefined ? {} : { chartIndex: chart_index }),
        ...(expected_study_id === undefined ? {} : { expectedStudyId: expected_study_id }),
        ...(require_replay_alignment ? { requireReplayAlignment: true as const } : {}),
      };
      if (capture_report_state !== undefined) {
        if (identity_study_id !== undefined || expected_report_state_sha256 !== undefined ||
            offset !== undefined || limit !== undefined) {
          return errorResult("report state capture takes only an optional expected_ledger_id, " +
            "without pagination or identity arguments");
        }
        return chartOperations.run(async () => {
          try {
            const capture = await tv.getStrategyTradeLedger({
              captureReportState: true,
              ...binding,
              ...(expected_ledger_id === undefined ? {} : { expectedLedgerId: expected_ledger_id }),
            });
            const result = jsonResult(capture, true);
            if (Buffer.byteLength(JSON.stringify(result), "utf8") > 8 * 1024) {
              throw new Error("report state capture exceeds the byte limit");
            }
            return result;
          } catch (err) {
            return errorResult(err);
          }
        });
      }
      if (identity_study_id !== undefined || expected_report_state_sha256 !== undefined) {
        if (pineIdentityReadInFlight) return errorResult("Pine identity read already in progress");
        fixedPineEvidence = undefined;
        pineIdentityReadInFlight = true;
        try {
          if (!identity_study_id || !expected_ledger_id || !expected_report_state_sha256 ||
              offset !== undefined || limit !== undefined) {
            throw new Error("Pine identity requires a captured ledger id, study id and report state hash, without pagination");
          }
          // Like the capture and ordinary pages, read under the chart operation
          // lock so no queued or cross-process chart change interleaves. The
          // in-flight guard and the revocation above stay outside the wait.
          return await chartOperations.run(async () => {
            const evidence = await tv.getStrategyTradeLedger({
              expectedLedgerId: expected_ledger_id,
              identityStudyId: identity_study_id,
                ...binding,
              expectedReportStateSha256: expected_report_state_sha256,
            });
            const result = jsonResult(evidence, true);
            if (Buffer.byteLength(JSON.stringify(result), "utf8") > 8 * 1024) {
              throw new Error("Pine identity exceeds the byte limit");
            }
            fixedPineEvidence = evidence;
            return result;
          });
        } catch (err) {
          return errorResult(err);
        } finally {
          pineIdentityReadInFlight = false;
        }
      }
      return chartOperations.run(async () => {
        try {
          return jsonResult(await tv.getStrategyTradeLedger({ ...binding,
            offset: offset ?? 0,
            limit: limit ?? 200,
            expectedLedgerId: expected_ledger_id,
          }));
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  server.registerTool(
    "diagnose_replay_strategy_bar",
    {
      description: "Read-only diagnosis for a bound paused Replay and a standard 5-minute candlestick chart. " +
        "Compares the selected time, cursor and native report-end bar using verified session boundaries. " +
        "Returns evidence only and never authorizes adoption or returns performance or trades.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: {
        chart_index: z.number().int().nonnegative(),
        expected_study_id: z.string().regex(/^[\w.-]{1,128}$/),
      },
    },
    async ({ chart_index, expected_study_id }) => chartOperations.run(async () => {
      try {
        return jsonResult(await tv.diagnoseReplayStrategyBar({ chartIndex: chart_index, expectedStudyId: expected_study_id }));
      } catch (err) {
        return errorResult(err);
      }
    }),
  );

  server.registerTool(
    "check_replay_adoption_candidate",
    {
      description: "Read-only check of a paused 5-minute Replay strategy report against a caller-bound target, " +
        "using evidence from a verified Replay publisher only. No publisher is configured for the CDP adapter, " +
        "so it returns held (publisher_unavailable) without reading the chart. " +
        "It never returns performance, trades or adoption authority.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: {
        chart_index: z.number().int().nonnegative(),
        expected_study_id: z.string().regex(/^[\w.-]{1,128}$/),
        expected_pine_id: z.string().regex(/^USER;\w{8,64}$/),
        expected_pine_version: z.string().regex(/^[0-9]{1,6}(?:\.[0-9]{1,3})?$/),
        expected_symbol: z.string().regex(/^[\w.:-]{1,110}$/),
      },
    },
    async ({ chart_index, expected_study_id, expected_pine_id, expected_pine_version, expected_symbol }) => {
      const target = {
        chartIndex: chart_index, studyId: expected_study_id, pineId: expected_pine_id,
        pineVersion: expected_pine_version, symbol: expected_symbol,
        seriesId: `candles:regular:${expected_symbol}:5`, timeframe: "5" as const,
      };
      const publisher = replayPublisher;
      if (!publisher) {
        return jsonResult({ status: "held", reason: "publisher_unavailable", adoptionAuthorized: false, target });
      }
      return chartOperations.run(async () => {
        try {
          // Evidence comes from the publisher only; the reader must not fall back to page reads.
          const refuse = async (): Promise<never> => { throw new Error("Replay adoption evidence comes only from the publisher"); };
          const reader = createReplayAdoptionReader({ evaluate: refuse, diagnose: refuse, publisher });
          return jsonResult({ ...(await checkReplayAdoptionCandidate(target, reader)), target });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  server.registerTool(
    "diagnose_strategy_trade_overlap",
    {
      description: "Compare two supplied complete Strategy Tester ledgers for the same Pine version and inputs. " +
        "Reports the first observed trade difference and boundary state supported by those ledgers. " +
        "Does not read or change charts or produce a combined backtest.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: strategyOverlapSchema,
    },
    async (input) => {
      try { return jsonResult(diagnoseStrategyTradeOverlap(input)); }
      catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "replay_strategy_ledger",
    {
      description: "Recalculate a local strategy ledger in entry order with fixed lots, risk-based sizing or a complete " +
        "signal replay. Includes lot steps, loss history, initial equity, margin and exit-policy changes. Offline only.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: replayLedgerSchema,
    },
    async input => {
      try { return jsonResult(replayStrategyLedger(await tradePaths.get(input.artifactId), input), true); }
      catch (error) { return errorResult(error); }
    },
  );

  server.registerTool(
    "simulate_exit_policies",
    {
      description: "Compare recorded exits and declarative policies on the same registered M1 entries and lot counts. " +
        "Time limits count from entry, including the entry minute. Unresolved candle order or missing prices hold the policy.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: exitPoliciesSchema,
    },
    async input => {
      try { return jsonResult(simulateExitPolicies(await tradePaths.get(input.artifactId), input), true); }
      catch (error) { return errorResult(error); }
    },
  );

  server.registerTool(
    "stress_test_execution_costs",
    {
      description: "Compare supplied fills with offline execution-cost scenarios using session and event spreads, decay, " +
        "delayed mid prices, slippage, additional gaps, commissions and lot rounding. Returns net P&L, drawdown and break-even cost.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: strategyCostStressSchema,
    },
    async input => {
      try { return jsonResult(stressStrategyCosts(input), true); }
      catch (error) { return errorResult(error); }
    },
  );

  server.registerTool(
    "analyze_strategy_contribution",
    {
      description: "Attribute booked net profit, MFE, MAE and profit capture by engine, exact vote set and signal-time regime. Measures avoided loss and missed profit on matched skipped opportunities from a comparison ledger.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: strategyContributionSchema,
    },
    async input => {
      try { return jsonResult(analyzeStrategyContribution(input), true); }
      catch (error) { return errorResult(error); }
    },
  );

  server.registerTool(
    "analyze_parameter_stability",
    {
      description: "Freeze a parameter grid and criteria with action plan, then analyze immutable outcome ledgers. " +
        "Reports net profit, drawdown, neighbors, jumps and robustness across periods and booked exclusions.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: parameterStabilitySchema,
    },
    async input => {
      try { return jsonResult(await analyzeParameterStability(input, strategyOutcomes), true); }
      catch (error) { return errorResult(error); }
    },
  );

  server.registerTool(
    "explain_strategy_delta",
    {
      description: "Reconcile paired opportunity P&L changes by unit gross, size, costs and added or removed trades. " +
        "Compare top 1/3/5 exclusions. Only reads local immutable ledgers.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: strategyDeltaSchema,
    },
    async input => {
      try { return jsonResult(await explainStrategyDelta(input, strategyOutcomes, tradePaths), true); }
      catch (error) { return errorResult(error); }
    },
  );

  server.registerTool(
    "analyze_strategy_trade_dependence",
    {
      description: "Compare paired baseline and candidate ledgers using booked net P&L. Exclude the top " +
        "1/3/5 improvements or winners, or selected signal days, events and opportunities. Includes replacements and UTC periods.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: tradeDependenceSchema,
    },
    async input => {
      try { return jsonResult(analyzeStrategyTradeDependence(input), true); }
      catch (error) { return errorResult(error); }
    },
  );

  server.registerTool(
    "run_strategy_monte_carlo",
    {
      description: "Run 10,000 seeded circular block-bootstrap paths over supplied closed trades. " +
        "Supply sample for compound risk sizing or comparison for shared UTC trading days and cost shocks across 2-6 local outcome ledgers.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: strategyMonteCarloSchema,
    },
    async (input, extra) => {
      try { return jsonResult(await runStrategyMonteCarlo(input, extra.signal, strategyOutcomes)); }
      catch (error) { return errorResult(error); }
    },
  );

  server.registerTool(
    "check_replay_scenario",
    {
      description: "Pin an offline Replay scenario, then compare two supplied observations to its digest and expectations. " +
        "Diagnostic only. Does not operate Replay, modify a chart, or authorize adoption.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: replayScenarioSchema,
    },
    async input => jsonResult(checkReplayScenario(input)),
  );

  server.registerTool(
    "reconcile_strategy_ledgers",
    {
      description: "Compare supplied internal, Strategy Tester and Python execution ledgers offline. " +
        "Require a complete tester page, matching settings, integer units and net profits after commission. " +
        "Returns the first observed mismatch and realized drawdown at exit timestamps. No chart access or execution.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: reconciliationSchema,
    },
    async input => jsonResult(reconcileStrategyLedgers(input)),
  );

  server.registerTool(
    "run_strategy_experiment",
    {
      description:
        "Run one bounded baseline-versus-candidate Strategy Tester experiment on the " +
        "active chart. Both variants are resolved to exact saved Pine versions, applied " +
        "serially with optional input overrides, bound to full-ledger SHA-256 ids, and " +
        "removed after collection. Returns metric deltas without a synthetic score. " +
        "Without confirm=true it only previews the experiment. It never places orders.",
      inputSchema: {
        chart_index: z.number().int().nonnegative().optional().describe("Require this chart index to be active"),
        fixed_period: z.object({
          from: z.string().datetime(),
          to: z.string().datetime(),
          mode: z.enum(["chart", "deep"]).default("chart"),
        }).optional().describe("Exact UTC report bar timestamps, including the last bar timestamp"),
        allowed_input_differences: z.array(z.string().regex(/^[\w$.-]{1,64}$/)).max(20).optional(),
        expected_experiment_id: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional()
          .describe("Required on confirmation of a fixed-period preview"),
        expected_symbol: SYMBOL_SCHEMA.describe("Exact active-chart symbol, e.g. OANDA:USDJPY"),
        expected_timeframe: z.string().min(1).max(16).describe("Exact active-chart timeframe, e.g. 240 or 1D"),
        baseline: z.object({
          pine_id: z.string().regex(/^USER;[\w]{8,64}$/),
          pine_version: z.string().regex(/^[0-9]{1,6}(\.[0-9]{1,3})?$/).optional(),
          source_sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional(),
          inputs: z.array(z.object({
            id: z.string().regex(/^[\w$]{1,64}$/),
            value: z.union([z.number(), z.string().max(256), z.boolean()]),
          })).max(20).optional(),
        }),
        candidate: z.object({
          pine_id: z.string().regex(/^USER;[\w]{8,64}$/),
          pine_version: z.string().regex(/^[0-9]{1,6}(\.[0-9]{1,3})?$/).optional(),
          source_sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional(),
          inputs: z.array(z.object({
            id: z.string().regex(/^[\w$]{1,64}$/),
            value: z.union([z.number(), z.string().max(256), z.boolean()]),
          })).max(20).optional(),
        }),
        minimum_trades: z.number().int().min(1).max(100_000).optional()
          .describe("Closed trades required per variant. Default: 30"),
        confirm: z.boolean().optional()
          .describe("Must be true to temporarily add strategies and run the experiment. Default: false"),
      },
    },
    async ({ expected_symbol, expected_timeframe, baseline, candidate, minimum_trades, confirm,
      chart_index, fixed_period, allowed_input_differences, expected_experiment_id }) =>
      backtestOperation(async () => {
        try {
          const minimumTrades = minimum_trades ?? 30;
          const initialContext = await tv.getChartContext();
          const initialChart = chartFingerprint(initialContext);
          if (chart_index !== undefined && initialChart.index !== chart_index) {
            throw new Error("requested experiment chart is not active");
          }
          if (!fixed_period && (allowed_input_differences !== undefined ||
              baseline.pine_version || baseline.source_sha256 || candidate.pine_version || candidate.source_sha256)) {
            throw new Error("fixed versions, source hashes and input differences require fixed_period");
          }
          const fixed = fixed_period && {
            from: new Date(fixed_period.from).toISOString(),
            to: new Date(fixed_period.to).toISOString(),
            mode: fixed_period.mode,
            chartIndex: initialChart.index,
            symbol: initialChart.symbol,
            resolution: initialChart.timeframe,
          };
          if (fixed && (fixed.from >= fixed.to || !baseline.pine_version || !baseline.source_sha256 ||
              !candidate.pine_version || !candidate.source_sha256)) {
            throw new Error("fixed_period requires an increasing range and a numbered Pine version and source hash for each variant");
          }
          const allowed = [...(allowed_input_differences ?? [])].sort();
          if (new Set(allowed).size !== allowed.length) throw new Error("duplicate allowed input difference");
          if (fixed?.mode === "deep") {
            return jsonResult({ status: "blocked", reason: "deep_backtesting_not_available_via_mcp",
              fixedPeriod: fixed, chartState: initialChart });
          }
          if (initialChart.symbol.toUpperCase() !== expected_symbol.toUpperCase()) {
            throw new Error(`active chart symbol changed: expected ${expected_symbol}, found ${initialChart.symbol}`);
          }
          if (normalizeResolution(initialChart.timeframe) !== normalizeResolution(expected_timeframe)) {
            throw new Error(
              `active chart timeframe changed: expected ${expected_timeframe}, found ${initialChart.timeframe}`,
            );
          }
          const scripts = await tv.listPineScripts();
          const resolveVariant = (variant: typeof baseline) => {
            const script = scripts.find((item) => item.pineId === variant.pine_id);
            if (!script) throw new Error(`strategy not found: ${variant.pine_id}`);
            if (script.kind !== "strategy") throw new Error(`${variant.pine_id} is not a saved strategy`);
            const version = variant.pine_version ?? script.version;
            if (typeof version !== "string" || version.length === 0) {
              throw new Error(`saved strategy version is unavailable: ${variant.pine_id}`);
            }
            return {
              pineId: variant.pine_id,
              pineVersion: version,
              ...(variant.source_sha256 ? { sourceSha256: variant.source_sha256 } : {}),
              name: script.name,
              inputs: [...(variant.inputs ?? [])].sort((left, right) => left.id.localeCompare(right.id)),
            };
          };
          const resolvedBaseline = resolveVariant(baseline);
          const resolvedCandidate = resolveVariant(candidate);
          const definition = {
            methodologyVersion: "1.0",
            symbol: initialChart.symbol,
            timeframe: initialChart.timeframe,
            minimumTrades,
            baseline: resolvedBaseline,
            candidate: resolvedCandidate,
            ...(fixed ? { fixedPeriod: fixed, allowedInputDifferences: allowed } : {}),
          };
          const experimentId = "sha256:" + createHash("sha256")
            .update(JSON.stringify(definition), "utf8")
            .digest("hex");
          const preview = {
            schemaVersion: "1.0",
            experimentId,
            definition,
            operations: [
              "temporarily_add_baseline",
              "apply_baseline_inputs",
              "collect_baseline_report_and_full_ledger",
              "remove_baseline",
              "temporarily_add_candidate",
              "apply_candidate_inputs",
              "collect_candidate_report_and_full_ledger",
              "remove_candidate",
              "verify_original_chart_state",
            ],
            chartState: initialChart,
          };
          if ((fixed && confirm === true && expected_experiment_id !== experimentId) ||
              (expected_experiment_id !== undefined && expected_experiment_id !== experimentId)) {
            throw new Error("experiment confirmation does not match the current preview");
          }
          if (fixed) {
            const observed = await tv.getStrategyReport({ tradesLimit: 1, chartIndex: fixed.chartIndex });
            if (observed.dateRange?.from !== fixed.from || observed.dateRange?.to !== fixed.to) {
              return jsonResult({ status: "blocked", reason: "fixed_period_not_loaded",
                observedPeriod: observed.dateRange, ...preview });
            }
            const checked = new Map<string, string>();
            for (const variant of [resolvedBaseline, resolvedCandidate]) {
              const key = `${variant.pineId}/${variant.pineVersion}`;
              let digest = checked.get(key);
              if (!digest) {
                const evidence = await tv.getFixedPineSourceHashes(variant.pineId, variant.pineVersion);
                if (evidence.pineId !== variant.pineId || evidence.version !== variant.pineVersion) {
                  throw new Error("fixed Pine source response identity does not match");
                }
                digest = evidence.sourceSha256;
                checked.set(key, digest);
              }
              if (digest !== variant.sourceSha256) throw new Error("fixed Pine source hash does not match");
            }
            if (JSON.stringify(chartFingerprint(await tv.getChartContext())) !== JSON.stringify(initialChart)) {
              throw new Error("chart state changed during fixed-period preflight");
            }
          }
          if (confirm !== true) return jsonResult({ dryRun: true, status: "preview", ...preview });

          const expectedChart = { symbol: initialChart.symbol, timeframe: initialChart.timeframe };
          const baselineRun = await collectExperimentVariant(
            resolvedBaseline,
            resolvedBaseline.pineVersion,
            expectedChart,
            fixed,
          );
          let candidateRun: Awaited<ReturnType<typeof collectExperimentVariant>> | null = null;
          if (baselineRun.evidence && !baselineRun.cleanupError) {
            const afterBaseline = chartFingerprint(await tv.getChartContext());
            if (JSON.stringify(afterBaseline) === JSON.stringify(initialChart)) {
              candidateRun = await collectExperimentVariant(
                resolvedCandidate,
                resolvedCandidate.pineVersion,
                expectedChart,
                fixed,
              );
            } else {
              candidateRun = {
                evidence: null,
                error: "chart state did not restore after baseline; candidate was not run",
                cleanupError: null,
              };
            }
          } else {
            candidateRun = {
              evidence: null,
              error: baselineRun.cleanupError
                ? "baseline cleanup failed; candidate was not run"
                : "baseline evidence was unavailable; candidate was not run",
              cleanupError: null,
            };
          }

          const finalChart = chartFingerprint(await tv.getChartContext());
          const chartRestored = JSON.stringify(finalChart) === JSON.stringify(initialChart);
          const baselineSummary = baselineRun.evidence
            ? summarizeStrategyEvidence(baselineRun.evidence, minimumTrades)
            : null;
          const candidateSummary = candidateRun?.evidence
            ? summarizeStrategyEvidence(candidateRun.evidence, minimumTrades)
            : null;
          const conditions = baselineRun.evidence && candidateRun?.evidence
            ? compareStrategyConditions(baselineRun.evidence.ledger, candidateRun.evidence.ledger)
            : null;
          const inputDifferences = fixed && baselineRun.evidence && candidateRun?.evidence
            ? compareStrategyInputOverrides(baselineRun.evidence.ledger, candidateRun.evidence.ledger, allowed)
            : null;
          const conditionsVerified = conditions?.matched && (!fixed ||
            (conditions.qualityIssues.length === 0 && inputDifferences?.length === 0));
          const complete = Boolean(baselineRun.evidence && candidateRun?.evidence && chartRestored &&
            !baselineRun.cleanupError && !candidateRun?.cleanupError);
          const comparison = (!fixed || (complete && conditionsVerified)) && baselineSummary && candidateSummary
            ? compareStrategyMetrics(baselineSummary.metrics, candidateSummary.metrics)
            : null;
          const qualityIssues = [...new Set([
            ...(baselineSummary?.qualityIssues ?? []),
            ...(candidateSummary?.qualityIssues ?? []),
            ...(conditions?.qualityIssues ?? []),
            ...(inputDifferences?.length ? ["undeclared_input_differences"] : []),
            ...(baselineRun.cleanupError ? ["baseline_cleanup_failed"] : []),
            ...(candidateRun?.cleanupError ? ["candidate_cleanup_failed"] : []),
            ...(chartRestored ? [] : ["chart_state_restore_failed"]),
          ])];
          const comparisonEligible = Boolean(
            complete && conditionsVerified && baselineSummary?.minimumTradesMet && candidateSummary?.minimumTradesMet,
          );
          const variantResult = (
            resolved: typeof resolvedBaseline,
            run: Awaited<ReturnType<typeof collectExperimentVariant>> | null,
            summary: typeof baselineSummary,
          ) => ({
            pineId: resolved.pineId,
            pineVersion: resolved.pineVersion,
            name: resolved.name,
            requestedInputs: resolved.inputs,
            ledgerId: run?.evidence?.ledger.ledgerId ?? null,
            reportDateRange: run?.evidence?.ledger.dateRange ?? null,
            summary,
            error: run?.error ?? null,
            cleanupError: run?.cleanupError ?? null,
          });
          return jsonResult({
            dryRun: false,
            status: complete ? "complete" : "partial",
            comparisonStatus: comparisonEligible
              ? "eligible"
              : !complete
                ? "incomplete"
                : !conditionsVerified
                  ? "conditions_differ"
                  : "insufficient_sample",
            ...preview,
            baseline: variantResult(resolvedBaseline, baselineRun, baselineSummary),
            candidate: variantResult(resolvedCandidate, candidateRun, candidateSummary),
            conditions,
            ...(fixed ? { unexpectedInputDifferences: inputDifferences } : {}),
            comparison,
            qualityIssues,
            chartState: { before: initialChart, after: finalChart, restored: chartRestored },
          });
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "sweep_strategy_inputs",
    {
      description:
        "Compare up to 24 sets of Pine input values by exact display label on one explicitly bound pane. " +
        "Uses one temporary instance of a fixed saved strategy, waits for that instance to recalculate, " +
        "and verifies cleanup. An omitted input uses the newly added strategy's original value. " +
        "By default returns a preview without touching the chart. Confirmed runs require Replay to be off.",
      inputSchema: {
        chart_index: z.number().int().nonnegative(),
        expected_symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.string().regex(/^(?:[1-9]\d*|[1-9]\d*[SDWM]|[SDWM])$/i),
        pine_id: z.string().regex(/^USER;[\w]{8,64}$/),
        pine_version: z.string().regex(/^[0-9]{1,6}(?:\.[0-9]{1,3})?$/),
        cases: z.array(z.object({
          label: z.string().trim().min(1).max(128),
          inputs: z.preprocess((raw, ctx) => {
            if (raw !== null && typeof raw === "object" && Object.hasOwn(raw, "__proto__")) {
              ctx.addIssue({ code: "custom", message: "reserved strategy input label" });
            }
            return raw;
          }, z.record(z.string().min(1).max(128), z.union([z.number(), z.string().max(256), z.boolean()]))),
        })).min(1).max(24),
        minimum_trades: z.number().int().min(1).max(100_000).optional().describe("Closed trades required. Default: 30"),
        max_runtime_seconds: z.number().int().min(15).max(600).optional()
          .describe("Scoring deadline in seconds. Default: 120. Verified cleanup may continue after it."),
        sandbox: z.object({ protected_study_ids: PROTECTED_BACKTEST_STUDIES }).strict().optional()
          .describe("Capture the layout and protected studies and keep a recovery record until verified cleanup"),
        confirm: z.boolean().optional().describe("Must be true to run; the default is a read-only preview"),
      },
    },
    async ({ chart_index, expected_symbol, expected_timeframe, pine_id, pine_version, cases, minimum_trades,
      max_runtime_seconds, sandbox, confirm }) => {
      try {
        if (new Set(cases.map(({ label }) => label)).size !== cases.length) throw new Error("duplicate sweep case label");
        if (new Set(cases.flatMap(({ inputs }) => Object.keys(inputs))).size > 20) {
          throw new Error("a sweep can vary at most 20 different inputs");
        }
        const plan = {
          chartIndex: chart_index, symbol: expected_symbol, resolution: expected_timeframe,
          pineId: pine_id, pineVersion: pine_version, cases,
          minimumTrades: minimum_trades ?? 30, maxRuntimeSeconds: max_runtime_seconds ?? 120,
        };
        if (confirm !== true) return jsonResult({ dryRun: true, status: "preview", plan, ...(sandbox ? { sandbox } : {}) });
        return await backtestOperation(async () => {
          try {
            const execution = sandbox ? await runInBacktestSandbox(plan, sandbox.protected_study_ids) : await tv.sweepStrategyInputs(plan);
            return jsonResult({
              dryRun: false, plan, ...execution,
              error: execution.error === null || execution.error === undefined ? null : redactSecrets(execution.error),
              cleanupError: execution.cleanupError === null || execution.cleanupError === undefined
                ? null : redactSecrets(execution.cleanupError),
            });
          } catch (err) {
            return jsonResult({
              dryRun: false, plan, status: "held", chartRestored: false,
              error: redactSecrets(err instanceof Error ? err.message : String(err)),
              cleanupError: "execution did not return cleanup evidence; inspect the pane before another sweep",
              results: cases.map(({ label }) => ({ label, status: "held", report: null })),
            });
          }
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "run_backtest_matrix",
    {
      description:
        "Run a bounded, serial matrix of saved Pine strategies across explicit symbol, " +
        "timeframe, and input combinations. The matrix is limited to 24 jobs and a soft " +
        "runtime budget. Each strategy is temporarily added, bound to a full-ledger SHA-256 " +
        "id, removed, and the original chart state is restored after every job. Failures and " +
        "insufficient samples remain as rows; results are never ranked. Without confirm=true " +
        "this only returns the resolved execution plan. It never places orders.",
      inputSchema: {
        expected_symbol: SYMBOL_SCHEMA.describe("Exact active-chart symbol before and after the matrix"),
        expected_timeframe: z.string().regex(/^(?:[1-9]\d*|[1-9]\d*[SDWM]|[SDWM])$/i)
          .describe("Exact active-chart timeframe before and after the matrix"),
        jobs: z.array(z.object({
          symbol: SYMBOL_SCHEMA,
          timeframe: z.string().regex(/^(?:[1-9]\d*|[1-9]\d*[SDWM]|[SDWM])$/i),
          pine_id: z.string().regex(/^USER;[\w]{8,64}$/),
          inputs: z.array(z.object({
            id: z.string().regex(/^[\w$]{1,64}$/),
            value: z.union([z.number(), z.string().max(256), z.boolean()]),
          })).max(20).optional(),
        })).min(1).max(24),
        minimum_trades: z.number().int().min(1).max(100_000).optional()
          .describe("Closed trades required per job. Default: 30"),
        max_runtime_seconds: z.number().int().min(30).max(1800).optional()
          .describe("Do not start another job after this soft deadline. Default: 600, maximum: 1800"),
        confirm: z.boolean().optional()
          .describe("Must be true to change the chart and run the matrix. Default: false"),
      },
    },
    async ({ expected_symbol, expected_timeframe, jobs, minimum_trades, max_runtime_seconds, confirm }) =>
      backtestOperation(async () => {
        try {
          const minimumTrades = minimum_trades ?? 30;
          const maxRuntimeSeconds = max_runtime_seconds ?? 600;
          const initialChart = chartFingerprint(await tv.getChartContext());
          if (initialChart.symbol.toUpperCase() !== expected_symbol.toUpperCase()) {
            throw new Error(`active chart symbol changed: expected ${expected_symbol}, found ${initialChart.symbol}`);
          }
          if (normalizeResolution(initialChart.timeframe) !== normalizeResolution(expected_timeframe)) {
            throw new Error(
              `active chart timeframe changed: expected ${expected_timeframe}, found ${initialChart.timeframe}`,
            );
          }

          const scripts = await tv.listPineScripts();
          const resolvedJobs = jobs.map((job) => {
            const script = scripts.find((item) => item.pineId === job.pine_id);
            if (!script) throw new Error(`strategy not found: ${job.pine_id}`);
            if (script.kind !== "strategy") throw new Error(`${job.pine_id} is not a saved strategy`);
            if (typeof script.version !== "string" || script.version.length === 0) {
              throw new Error(`saved strategy version is unavailable: ${job.pine_id}`);
            }
            const inputs = [...(job.inputs ?? [])].sort((left, right) => left.id.localeCompare(right.id));
            if (new Set(inputs.map((input) => input.id)).size !== inputs.length) {
              throw new Error(`duplicate input id in matrix job for ${job.pine_id}`);
            }
            const definition = {
              symbol: job.symbol.toUpperCase(),
              timeframe: normalizeResolution(job.timeframe),
              pineId: job.pine_id,
              pineVersion: script.version,
              name: script.name,
              inputs,
            };
            const jobId = "sha256:" + createHash("sha256")
              .update(JSON.stringify(definition), "utf8")
              .digest("hex");
            return { jobId, ...definition };
          });
          if (new Set(resolvedJobs.map((job) => job.jobId)).size !== resolvedJobs.length) {
            throw new Error("matrix contains duplicate resolved jobs");
          }
          const definition = {
            methodologyVersion: "1.0",
            minimumTrades,
            maxRuntimeSeconds,
            jobs: resolvedJobs,
          };
          const matrixId = "sha256:" + createHash("sha256")
            .update(JSON.stringify(definition), "utf8")
            .digest("hex");
          const preview = {
            schemaVersion: "1.0",
            matrixId,
            definition,
            jobCount: resolvedJobs.length,
            execution: {
              mode: "serial",
              maxJobs: 24,
              softRuntimeDeadlineSeconds: maxRuntimeSeconds,
              stopRemainingJobsOnRestoreFailure: true,
              ranking: false,
            },
            chartState: initialChart,
          };
          if (confirm !== true) return jsonResult({ dryRun: true, status: "preview", ...preview });

          const startedAt = Date.now();
          const deadline = startedAt + maxRuntimeSeconds * 1000;
          let abortReason: string | null = null;
          const results: Array<Record<string, unknown>> = [];
          for (const job of resolvedJobs) {
            if (abortReason || Date.now() >= deadline) {
              const reason = abortReason ?? "matrix soft runtime deadline reached before this job started";
              results.push({
                jobId: job.jobId,
                symbol: job.symbol,
                timeframe: job.timeframe,
                pineId: job.pineId,
                pineVersion: job.pineVersion,
                requestedInputs: job.inputs,
                status: "skipped",
                ledgerId: null,
                reportDateRange: null,
                summary: null,
                error: reason,
                cleanupError: null,
                chartRestored: abortReason === null,
              });
              continue;
            }

            const transaction = await withTemporaryChartState(
              tv,
              initialChart.index,
              { symbol: job.symbol, resolution: job.timeframe },
              () => collectExperimentVariant(
                { pineId: job.pineId, inputs: job.inputs },
                job.pineVersion,
                { symbol: job.symbol, timeframe: job.timeframe },
              ),
            );
            const run = transaction.value;
            let afterJob: ReturnType<typeof chartFingerprint> | null = null;
            let fingerprintError: string | null = null;
            try {
              afterJob = chartFingerprint(await tv.getChartContext());
            } catch (err) {
              fingerprintError = redactSecrets(err instanceof Error ? err.message : String(err));
            }
            const chartRestored = transaction.restored && afterJob !== null &&
              JSON.stringify(afterJob) === JSON.stringify(initialChart);
            if (!chartRestored) {
              const restoreMessage = transaction.restoreError instanceof Error
                ? transaction.restoreError.message
                : transaction.restoreError
                  ? String(transaction.restoreError)
                  : fingerprintError ?? "chart fingerprint differs from its pre-matrix state";
              abortReason = `chart restore failed after ${job.jobId}: ${redactSecrets(restoreMessage)}`;
            }
            const operationError = transaction.operationError
              ? redactSecrets(transaction.operationError instanceof Error
                ? transaction.operationError.message
                : String(transaction.operationError))
              : null;
            const summary = run?.evidence ? summarizeStrategyEvidence(run.evidence, minimumTrades) : null;
            const status = !chartRestored
              ? "restore_failed"
              : operationError || !run?.evidence
                ? "failed"
                : run.cleanupError
                  ? "cleanup_failed"
                  : summary?.minimumTradesMet
                    ? "complete"
                    : "insufficient_sample";
            results.push({
              jobId: job.jobId,
              symbol: job.symbol,
              timeframe: job.timeframe,
              pineId: job.pineId,
              pineVersion: job.pineVersion,
              name: job.name,
              requestedInputs: job.inputs,
              status,
              ledgerId: run?.evidence?.ledger.ledgerId ?? null,
              reportDateRange: run?.evidence?.ledger.dateRange ?? null,
              summary,
              error: operationError ?? run?.error ?? (chartRestored ? null : abortReason),
              cleanupError: run?.cleanupError ?? null,
              chartRestored,
            });
          }

          let finalChart: ReturnType<typeof chartFingerprint> | null = null;
          try {
            finalChart = chartFingerprint(await tv.getChartContext());
          } catch {
            // A per-job restore failure already carries the actionable error.
          }
          const chartRestored = finalChart !== null && JSON.stringify(finalChart) === JSON.stringify(initialChart);
          const counts = results.reduce<Record<string, number>>((acc, result) => {
            const key = String(result.status);
            acc[key] = (acc[key] ?? 0) + 1;
            return acc;
          }, {});
          const jobsWithQualityIssues = results.filter((result) => {
            const summary = result.summary;
            return summary !== null && typeof summary === "object" &&
              Array.isArray((summary as { qualityIssues?: unknown }).qualityIssues) &&
              ((summary as { qualityIssues: unknown[] }).qualityIssues.length > 0);
          }).length;
          const completedAllJobs = results.every((result) =>
            result.status === "complete" || result.status === "insufficient_sample");
          return jsonResult({
            dryRun: false,
            status: completedAllJobs && chartRestored ? "complete" : "partial",
            ...preview,
            results,
            counts,
            jobsWithQualityIssues,
            qualityIssues: [
              ...(jobsWithQualityIssues > 0 ? ["one_or_more_jobs_have_quality_issues"] : []),
              ...(counts.insufficient_sample ? ["one_or_more_jobs_have_insufficient_samples"] : []),
              ...(counts.failed ? ["one_or_more_jobs_failed"] : []),
              ...(counts.cleanup_failed ? ["one_or_more_job_cleanups_failed"] : []),
              ...(counts.restore_failed ? ["chart_state_restore_failed"] : []),
              ...(counts.skipped ? ["one_or_more_jobs_were_skipped"] : []),
            ],
            elapsedMilliseconds: Date.now() - startedAt,
            chartState: { before: initialChart, after: finalChart, restored: chartRestored },
          });
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  const chartWalkInput = z.strictObject({
    expected_symbol: SYMBOL_SCHEMA,
    expected_timeframe: z.string().regex(/^(?:[1-9]\d*|[1-9]\d*[SHDW]|[SHDW])$/i),
    candidates: z.array(z.object({
      pine_id: z.string().regex(/^USER;[\w]{8,64}$/),
      inputs: z.array(z.object({
        id: z.string().regex(/^[\w$]{1,64}$/),
        value: z.union([z.number(), z.string().max(256), z.boolean()]),
      })).max(20).optional(),
    })).min(2).max(8),
    folds: z.array(z.object({
      fold_id: z.string().regex(/^[\w.:-]{1,80}$/),
      train_from: z.string().datetime({ offset: true }),
      train_to: z.string().datetime({ offset: true }),
      test_from: z.string().datetime({ offset: true }),
      test_to: z.string().datetime({ offset: true }),
    })).min(2).max(12),
    mode: z.enum(["anchored", "rolling"]),
    embargo_bars: z.number().int().min(1).max(100).optional()
      .describe("Closed bars between train and test. Default: 1"),
    minimum_train_trades: z.number().int().min(1).max(100_000).optional()
      .describe("Trades required to select a candidate in each train fold. Default: 30"),
    minimum_test_trades: z.number().int().min(1).max(100_000).optional()
      .describe("Trades required for each selected OOS fold. Default: 10"),
    selection_metric: z.enum(["expectancy", "netProfit", "profitFactor"]).optional()
      .describe("Train-only metric to maximize. Default: expectancy"),
    falsification_audit: z.object({
      replications: z.number().int().min(1).max(2_000),
      first_seed: z.number().int().min(0).max(2_147_483_647).optional(),
      block_length_calendar_days: z.number().int().min(1).max(60).optional()
        .describe("Shared UTC calendar block length for the empirical null. Default: 5"),
      nominal_alpha: z.number().gt(0).lt(1),
    }).optional().describe(
      "Optional #45 ledger-level falsification audit. It replays the same candidate selection and OOS " +
      "rule over centered, shared-calendar-block sign-flipped trade profits after full ledgers are collected. " +
      "Candidate status requires a one-sided empirical post-selection OOS net-profit p-value at nominal alpha.",
    ),
    max_runtime_seconds: z.number().int().min(30).max(1800).optional()
      .describe("Do not start another candidate after this soft deadline. Default: 600"),
    confirm: z.boolean().optional(),
  });
  server.registerTool(
    "run_strategy_walk_forward",
    {
      description:
        "Use local.action plan/evaluate for offline monthly validation of outcome ledgers and fixed vs switching returns. " +
        "For chart mode, run a bounded Pine Strategy walk-forward evaluation from full, immutable trade " +
        "ledgers. Two to eight exact saved strategy/input candidates are collected serially " +
        "on the bound chart, then partitioned into two to twelve explicit train, embargo, " +
        "and test windows by closed-trade entry/exit time. Selection uses train metrics only; " +
        "only the selected candidate's test metrics are exposed. Candidate failure, ledger " +
        "quality issues, cost-condition differences, ties, and insufficient samples are not " +
        "silently ignored. Without confirm=true this only previews the plan. Never places orders.",
      inputSchema: chartWalkInput.partial().extend({ local: localWalkForwardSchema.optional() })
        .superRefine((q, ctx) => {
          const chart = q.local ? undefined : chartWalkInput.safeParse(q);
          if (chart ? chart.success : Object.keys(q).length === 1) return;
          ctx.addIssue({ code: "custom", message: "supply local alone or a complete chart walk-forward request" });
          // Every field is optional in the listed schema, so name the ones a chart request still lacks.
          for (const issue of chart?.error?.issues ?? [])
            ctx.addIssue({ code: "custom", path: issue.path, message: issue.message });
        }),
    },
    async (input, extra) => {
      if (input.local) {
        try { return jsonResult(await localWalkForward(input.local, strategyOutcomes, extra.signal), true); }
        catch (err) { return errorResult(err); }
      }
      const { expected_symbol, expected_timeframe, candidates, folds, mode, embargo_bars,
        minimum_train_trades, minimum_test_trades, selection_metric, falsification_audit, max_runtime_seconds, confirm } = chartWalkInput.parse(input);
      return backtestOperation(async () => {
        try {
          const embargoBars = embargo_bars ?? 1;
          const minimumTrainTrades = minimum_train_trades ?? 30;
          const minimumTestTrades = minimum_test_trades ?? 10;
          const selectionMetric = selection_metric ?? "expectancy";
          const maxRuntimeSeconds = max_runtime_seconds ?? 600;
          const initialChart = chartFingerprint(await tv.getChartContext());
          if (initialChart.symbol.toUpperCase() !== expected_symbol.toUpperCase()) {
            throw new Error(`active chart symbol changed: expected ${expected_symbol}, found ${initialChart.symbol}`);
          }
          if (normalizeResolution(initialChart.timeframe) !== normalizeResolution(expected_timeframe)) {
            throw new Error(
              `active chart timeframe changed: expected ${expected_timeframe}, found ${initialChart.timeframe}`,
            );
          }
          const scripts = await tv.listPineScripts();
          const resolvedCandidates = candidates.map((candidate) => {
            const script = scripts.find((item) => item.pineId === candidate.pine_id);
            if (!script) throw new Error(`strategy not found: ${candidate.pine_id}`);
            if (script.kind !== "strategy") throw new Error(`${candidate.pine_id} is not a saved strategy`);
            if (typeof script.version !== "string" || script.version.length === 0) {
              throw new Error(`saved strategy version is unavailable: ${candidate.pine_id}`);
            }
            const inputs = [...(candidate.inputs ?? [])].sort((left, right) => left.id.localeCompare(right.id));
            if (new Set(inputs.map((input) => input.id)).size !== inputs.length) {
              throw new Error(`duplicate input id in walk-forward candidate ${candidate.pine_id}`);
            }
            const candidateDefinition = {
              pineId: candidate.pine_id,
              pineVersion: script.version,
              name: script.name,
              inputs,
            };
            const candidateId = "sha256:" + createHash("sha256")
              .update(JSON.stringify(candidateDefinition), "utf8")
              .digest("hex");
            return { candidateId, ...candidateDefinition };
          });
          if (new Set(resolvedCandidates.map((candidate) => candidate.candidateId)).size !==
            resolvedCandidates.length) {
            throw new Error("walk-forward contains duplicate resolved candidates");
          }
          const resolvedFolds: StrategyWalkForwardFold[] = folds.map((fold) => ({
            foldId: fold.fold_id,
            trainFrom: fold.train_from,
            trainTo: fold.train_to,
            testFrom: fold.test_from,
            testTo: fold.test_to,
          }));
          validateStrategyWalkForwardFolds(
            resolvedFolds,
            mode,
            initialChart.timeframe,
            embargoBars,
          );
          const definition = {
            methodologyVersion: "ledger_partition_v2",
            symbol: initialChart.symbol,
            timeframe: initialChart.timeframe,
            mode,
            embargoBars,
            minimumTrainTrades,
            minimumTestTrades,
            selectionMetric,
            ...(falsification_audit === undefined ? {} : { falsificationAudit: {
              replications: falsification_audit.replications,
              firstSeed: falsification_audit.first_seed ?? 1,
              blockLengthCalendarDays: falsification_audit.block_length_calendar_days ?? 5,
              nominalAlpha: falsification_audit.nominal_alpha,
            } }),
            maxRuntimeSeconds,
            candidates: resolvedCandidates,
            folds: resolvedFolds,
          };
          const walkForwardId = "sha256:" + createHash("sha256")
            .update(JSON.stringify(definition), "utf8")
            .digest("hex");
          const preview = {
            schemaVersion: "1.0",
            walkForwardId,
            definition,
            execution: {
              mode: "serial_candidate_collection_then_ledger_partition",
              candidateCount: resolvedCandidates.length,
              foldCount: resolvedFolds.length,
              maxCandidates: 8,
              maxFolds: 12,
              nonSelectedOosMetricsExposed: false,
              stopOnRestoreFailure: true,
              ranking: false,
            },
            chartState: initialChart,
          };
          if (confirm !== true) return jsonResult({ dryRun: true, status: "preview", ...preview });

          const startedAt = Date.now();
          const deadline = startedAt + maxRuntimeSeconds * 1000;
          let abortReason: string | null = null;
          const runs: Array<{
            candidate: typeof resolvedCandidates[number];
            evidence: { report: StrategyReport; ledger: StrategyTradeLedger } | null;
            error: string | null;
            cleanupError: string | null;
            chartRestored: boolean;
          }> = [];
          for (const candidate of resolvedCandidates) {
            if (abortReason || Date.now() >= deadline) {
              runs.push({
                candidate,
                evidence: null,
                error: abortReason ?? "walk-forward soft runtime deadline reached before candidate started",
                cleanupError: null,
                chartRestored: abortReason === null,
              });
              continue;
            }
            const run = await collectExperimentVariant(
              { pineId: candidate.pineId, inputs: candidate.inputs },
              candidate.pineVersion,
              { symbol: initialChart.symbol, timeframe: initialChart.timeframe },
            );
            let afterCandidate: ReturnType<typeof chartFingerprint> | null = null;
            try {
              afterCandidate = chartFingerprint(await tv.getChartContext());
            } catch {
              // The failed fingerprint is represented as a restore failure below.
            }
            const chartRestored = afterCandidate !== null &&
              JSON.stringify(afterCandidate) === JSON.stringify(initialChart);
            if (!chartRestored) {
              abortReason = `chart restore failed after candidate ${candidate.candidateId}`;
            }
            runs.push({ candidate, ...run, chartRestored });
          }

          const allEvidenceAvailable = runs.every((run) =>
            run.evidence !== null && run.error === null && run.cleanupError === null && run.chartRestored);
          let conditionChecks: Array<ReturnType<typeof compareStrategyConditions>> = [];
          if (allEvidenceAvailable) {
            const reference = runs[0].evidence!.ledger;
            conditionChecks = runs.slice(1).map((run) =>
              compareStrategyConditions(reference, run.evidence!.ledger));
          }
          const conditionsMatched = allEvidenceAvailable && conditionChecks.every((check) => check.matched);
          const evaluation = !allEvidenceAvailable
            ? null
            : !conditionsMatched
              ? {
                status: "not_evaluable" as const,
                methodologyVersion: "ledger_partition_v2",
                blockers: ["candidate_conditions_differ"],
                folds: [],
                oosAggregate: null,
              }
              : evaluateStrategyWalkForward({
                candidates: runs.map((run) => ({
                  candidateId: run.candidate.candidateId,
                  ledger: run.evidence!.ledger,
                })),
                folds: resolvedFolds,
                mode,
                timeframe: initialChart.timeframe,
                embargoBars,
                minimumTrainTrades,
                minimumTestTrades,
                selectionMetric,
              });
          const falsificationAudit = falsification_audit === undefined || !allEvidenceAvailable || !conditionsMatched
            ? null
            : runStrategyWalkForwardFalsificationAudit({
              candidates: runs.map((run) => ({
                candidateId: run.candidate.candidateId,
                ledger: run.evidence!.ledger,
              })),
              folds: resolvedFolds,
              mode,
              timeframe: initialChart.timeframe,
              embargoBars,
              minimumTrainTrades,
              minimumTestTrades,
              selectionMetric,
              replications: falsification_audit.replications,
              firstSeed: falsification_audit.first_seed,
              blockLengthCalendarDays: falsification_audit.block_length_calendar_days,
              nominalAlpha: falsification_audit.nominal_alpha,
            });
          let finalChart: ReturnType<typeof chartFingerprint> | null = null;
          try {
            finalChart = chartFingerprint(await tv.getChartContext());
          } catch {
            // Candidate results retain the restore failure.
          }
          const chartRestored = finalChart !== null && JSON.stringify(finalChart) === JSON.stringify(initialChart);
          const candidateResults = runs.map((run) => ({
            candidateId: run.candidate.candidateId,
            pineId: run.candidate.pineId,
            pineVersion: run.candidate.pineVersion,
            name: run.candidate.name,
            requestedInputs: run.candidate.inputs,
            status: run.evidence && !run.error && !run.cleanupError && run.chartRestored ? "collected" : "failed",
            ledgerId: run.evidence?.ledger.ledgerId ?? null,
            reportDateRange: run.evidence?.ledger.dateRange ?? null,
            ledgerQualityIssues: run.evidence?.ledger.qualityIssues ?? [],
            countMatchesSummary: run.evidence?.ledger.countMatchesSummary ?? null,
            error: run.error,
            cleanupError: run.cleanupError,
            chartRestored: run.chartRestored,
          }));
          return jsonResult({
            dryRun: false,
            status: evaluation?.status ?? "partial",
            ...preview,
            candidates: candidateResults,
            conditions: {
              matched: conditionsMatched,
              comparisons: conditionChecks,
            },
            evaluation,
            falsificationAudit,
            qualityIssues: [
              ...(!allEvidenceAvailable ? ["candidate_collection_incomplete"] : []),
              ...(allEvidenceAvailable && !conditionsMatched ? ["candidate_conditions_differ"] : []),
              ...(!chartRestored ? ["chart_state_restore_failed"] : []),
              ...((evaluation?.blockers.length ?? 0) > 0 ? ["walk_forward_not_evaluable"] : []),
              ...(evaluation?.status === "partial" ? ["one_or_more_folds_not_evaluable"] : []),
              ...(falsification_audit !== undefined && falsificationAudit === null
                ? ["walk_forward_falsification_not_evaluable"] : []),
              ...(falsificationAudit?.status === "incomplete" ? ["walk_forward_falsification_incomplete"] : []),
            ],
            elapsedMilliseconds: Date.now() - startedAt,
            chartState: { before: initialChart, after: finalChart, restored: chartRestored },
          });
        } catch (err) {
          return errorResult(err);
        }
      });
    },
  );

  server.registerTool(
    "stress_test_strategy",
    {
      description:
        "Run bounded robustness tests for one exact saved Pine strategy. After a dry-run preview, " +
        "confirm=true collects a baseline full ledger, applies modeled cost, commission, period-start, " +
        "and seeded bootstrap scenarios, and can serially rerun up to eight explicit Pine input-override " +
        "scenarios for Entry-delay, Stop/Target, or parameter-neighbor effects. Every temporary Strategy " +
        "is removed and the chart fingerprint is checked before continuing. Results include failures, " +
        "distributions, worst cases, and degradation without ranking, adoption, fabricated fills, or orders.",
      inputSchema: {
        protocol_id: z.string().regex(/^sha256:[a-f0-9]{64}$/),
        expected_symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.string().regex(/^(?:[1-9]\d*|[1-9]\d*[SHDW]|[SHDW])$/i),
        pine_id: z.string().regex(/^USER;[\w]{8,64}$/),
        pine_version: z.string().regex(/^\d+(?:\.\d+)*$/),
        inputs: z.array(z.object({
          id: z.string().regex(/^[\w$]{1,64}$/),
          value: z.union([z.number(), z.string().max(256), z.boolean()]),
        })).max(20).optional(),
        evaluation_from: z.string().datetime({ offset: true }),
        evaluation_to: z.string().datetime({ offset: true }),
        minimum_trades: z.number().int().min(1).max(100_000),
        scenarios: z.array(z.discriminatedUnion("kind", [
          z.object({ scenario_id: z.string().regex(/^[\w.:-]{1,80}$/), kind: z.literal("additional_cost_per_trade"), value: z.number().finite().min(0) }),
          z.object({ scenario_id: z.string().regex(/^[\w.:-]{1,80}$/), kind: z.literal("commission_multiplier"), value: z.number().finite().min(1).max(100) }),
          z.object({ scenario_id: z.string().regex(/^[\w.:-]{1,80}$/), kind: z.literal("start_shift_bars"), value: z.number().int().min(1).max(100) }),
        ])).min(1).max(20),
        rerun_scenarios: z.array(z.object({
          scenario_id: z.string().regex(/^[\w.:-]{1,80}$/),
          input_overrides: z.array(z.object({
            id: z.string().regex(/^[\w$]{1,64}$/),
            value: z.union([z.number(), z.string().max(256), z.boolean()]),
          })).min(1).max(20),
        })).max(8).optional(),
        bootstrap: z.object({
          seed: z.string().min(1).max(128),
          iterations: z.number().int().min(100).max(10_000),
          failure_net_profit: z.number().finite().optional(),
        }).nullable().optional(),
        confirm: z.boolean().optional(),
      },
    },
    async ({ protocol_id, expected_symbol, expected_timeframe, pine_id, pine_version, inputs,
      evaluation_from, evaluation_to, minimum_trades, scenarios, rerun_scenarios, bootstrap, confirm }) =>
      backtestOperation(async () => {
        try {
          const initialChart = chartFingerprint(await tv.getChartContext());
          if (initialChart.symbol.toUpperCase() !== expected_symbol.toUpperCase()) {
            throw new Error(`active chart symbol changed: expected ${expected_symbol}, found ${initialChart.symbol}`);
          }
          if (normalizeResolution(initialChart.timeframe) !== normalizeResolution(expected_timeframe)) {
            throw new Error(`active chart timeframe changed: expected ${expected_timeframe}, found ${initialChart.timeframe}`);
          }
          const script = (await tv.listPineScripts()).find((item) => item.pineId === pine_id);
          if (!script) throw new Error(`strategy not found: ${pine_id}`);
          if (script.kind !== "strategy") throw new Error(`${pine_id} is not a saved strategy`);
          if (script.version !== pine_version) {
            throw new Error(`saved strategy version changed: expected ${pine_version}, found ${script.version ?? "unavailable"}`);
          }
          const resolvedInputs = [...(inputs ?? [])].sort((left, right) => left.id.localeCompare(right.id));
          if (new Set(resolvedInputs.map((input) => input.id)).size !== resolvedInputs.length) {
            throw new Error("stress test contains duplicate input ids");
          }
          const resolvedScenarios: StrategyStressScenario[] = scenarios.map((scenario) => ({
            scenarioId: scenario.scenario_id,
            kind: scenario.kind,
            value: scenario.value,
          }));
          if (new Set(resolvedScenarios.map((scenario) => scenario.scenarioId)).size !== resolvedScenarios.length) {
            throw new Error("stress test scenario ids must be unique");
          }
          const resolvedRerunScenarios = (rerun_scenarios ?? []).map((scenario) => {
            const inputOverrides = [...scenario.input_overrides]
              .sort((left, right) => left.id.localeCompare(right.id));
            if (new Set(inputOverrides.map((input) => input.id)).size !== inputOverrides.length) {
              throw new Error(`rerun scenario ${scenario.scenario_id} contains duplicate input ids`);
            }
            return { scenarioId: scenario.scenario_id, inputOverrides };
          });
          const allScenarioIds = [
            ...resolvedScenarios.map((scenario) => scenario.scenarioId),
            ...resolvedRerunScenarios.map((scenario) => scenario.scenarioId),
          ];
          if (new Set(allScenarioIds).size !== allScenarioIds.length) {
            throw new Error("modeled and rerun stress scenario ids must be unique");
          }
          const hasReruns = resolvedRerunScenarios.length > 0;
          const definition = {
            methodologyVersion: hasReruns ? "strategy_stress_v3" : "ledger_stress_v2",
            protocolId: protocol_id,
            symbol: initialChart.symbol,
            timeframe: initialChart.timeframe,
            pineId: pine_id,
            pineVersion: pine_version,
            inputs: resolvedInputs,
            evaluationFrom: evaluation_from,
            evaluationTo: evaluation_to,
            minimumTrades: minimum_trades,
            scenarios: resolvedScenarios,
            ...(hasReruns ? { rerunScenarios: resolvedRerunScenarios } : {}),
            bootstrap: bootstrap === null || bootstrap === undefined ? null : {
              seed: bootstrap.seed,
              iterations: bootstrap.iterations,
              failureNetProfit: bootstrap.failure_net_profit ?? 0,
            },
          };
          const stressTestId = "sha256:" + createHash("sha256")
            .update(JSON.stringify(definition), "utf8").digest("hex");
          const preview = {
            schemaVersion: "1.0",
            stressTestId,
            definition,
            execution: {
              mode: hasReruns
                ? "baseline_ledger_plus_serial_strategy_reruns_then_modeled_stress"
                : "single_ledger_collection_then_modeled_stress",
              chartWrites: "temporary_strategy_add_input_apply_remove",
              automaticRanking: false,
              automaticAdoption: false,
              ...(hasReruns ? {
                rerunEffects: "caller_defined_pine_input_overrides_executed_by_strategy_tester",
                maximumReruns: 8,
              } : {
                unsupportedModeledEffects: ["entry_delay", "stop_target_perturbation", "parameter_neighbors"],
              }),
            },
            chartState: initialChart,
          };
          if (confirm !== true) return jsonResult({ dryRun: true, status: "preview", ...preview });

          const run = await collectExperimentVariant(
            { pineId: pine_id, inputs: resolvedInputs },
            pine_version,
            { symbol: initialChart.symbol, timeframe: initialChart.timeframe },
          );
          let afterBaseline: ReturnType<typeof chartFingerprint> | null = null;
          try { afterBaseline = chartFingerprint(await tv.getChartContext()); } catch { /* represented below */ }
          const baselineRestored = afterBaseline !== null &&
            JSON.stringify(afterBaseline) === JSON.stringify(initialChart);
          const baselineCollectionComplete = run.evidence !== null && run.error === null &&
            run.cleanupError === null && baselineRestored;
          const rerunCollections: Array<{
            scenarioId: string;
            inputOverrides: typeof resolvedInputs;
            appliedInputs: typeof resolvedInputs;
            status: "complete" | "failed" | "skipped";
            ledgerId: string | null;
            reportDateRange: StrategyTradeLedger["dateRange"] | null;
            ledgerQualityIssues: string[];
            countMatchesSummary: boolean | null;
            error: string | null;
            cleanupError: string | null;
            chartRestored: boolean;
            ledger: StrategyTradeLedger | null;
          }> = [];
          let stopReruns = !baselineCollectionComplete;
          for (const scenario of resolvedRerunScenarios) {
            const merged = new Map(resolvedInputs.map((input) => [input.id, input]));
            for (const override of scenario.inputOverrides) merged.set(override.id, override);
            const appliedInputs = [...merged.values()].sort((left, right) => left.id.localeCompare(right.id));
            if (stopReruns) {
              rerunCollections.push({
                scenarioId: scenario.scenarioId,
                inputOverrides: scenario.inputOverrides,
                appliedInputs,
                status: "skipped",
                ledgerId: null,
                reportDateRange: null,
                ledgerQualityIssues: [],
                countMatchesSummary: null,
                error: baselineCollectionComplete
                  ? "prior_rerun_did_not_restore_chart"
                  : "baseline_collection_incomplete",
                cleanupError: null,
                chartRestored: false,
                ledger: null,
              });
              continue;
            }
            const rerun = await collectExperimentVariant(
              { pineId: pine_id, inputs: appliedInputs },
              pine_version,
              { symbol: initialChart.symbol, timeframe: initialChart.timeframe },
            );
            let afterRerun: ReturnType<typeof chartFingerprint> | null = null;
            try { afterRerun = chartFingerprint(await tv.getChartContext()); } catch { /* represented below */ }
            const rerunRestored = afterRerun !== null &&
              JSON.stringify(afterRerun) === JSON.stringify(initialChart);
            const complete = rerun.evidence !== null && rerun.error === null &&
              rerun.cleanupError === null && rerunRestored;
            rerunCollections.push({
              scenarioId: scenario.scenarioId,
              inputOverrides: scenario.inputOverrides,
              appliedInputs,
              status: complete ? "complete" : "failed",
              ledgerId: rerun.evidence?.ledger.ledgerId ?? null,
              reportDateRange: rerun.evidence?.ledger.dateRange ?? null,
              ledgerQualityIssues: rerun.evidence?.ledger.qualityIssues ?? [],
              countMatchesSummary: rerun.evidence?.ledger.countMatchesSummary ?? null,
              error: rerun.error,
              cleanupError: rerun.cleanupError,
              chartRestored: rerunRestored,
              ledger: complete ? rerun.evidence!.ledger : null,
            });
            if (!rerunRestored) stopReruns = true;
          }
          let finalChart: ReturnType<typeof chartFingerprint> | null = null;
          try { finalChart = chartFingerprint(await tv.getChartContext()); } catch { /* represented below */ }
          const chartRestored = finalChart !== null && JSON.stringify(finalChart) === JSON.stringify(initialChart);
          const collectionComplete = baselineCollectionComplete && chartRestored;
          const evaluation = collectionComplete ? evaluateStrategyStress({
            ledger: run.evidence!.ledger,
            evaluationFrom: evaluation_from,
            evaluationTo: evaluation_to,
            timeframe: initialChart.timeframe,
            minimumTrades: minimum_trades,
            scenarios: resolvedScenarios,
            bootstrap: definition.bootstrap,
          }) : null;
          const rerunEvaluation = collectionComplete && hasReruns ? evaluateStrategyRerunStress({
            baselineLedger: run.evidence!.ledger,
            evaluationFrom: evaluation_from,
            evaluationTo: evaluation_to,
            timeframe: initialChart.timeframe,
            minimumTrades: minimum_trades,
            scenarios: rerunCollections.map((item) => ({
              scenarioId: item.scenarioId,
              ledger: item.ledger,
              collectionIssue: item.error ?? item.cleanupError ??
                (item.chartRestored ? null : "chart_state_restore_failed"),
            })),
          }) : null;
          const combinedStatus = evaluation === null
            ? "partial"
            : evaluation.status !== "complete" || (hasReruns && rerunEvaluation?.status !== "complete")
              ? "partial"
              : "complete";
          return jsonResult({
            dryRun: false,
            status: combinedStatus,
            ...preview,
            collection: {
              status: collectionComplete ? "complete" : "failed",
              ledgerId: run.evidence?.ledger.ledgerId ?? null,
              reportDateRange: run.evidence?.ledger.dateRange ?? null,
              ledgerQualityIssues: run.evidence?.ledger.qualityIssues ?? [],
              countMatchesSummary: run.evidence?.ledger.countMatchesSummary ?? null,
              error: run.error,
              cleanupError: run.cleanupError,
            },
            ...(hasReruns ? {
              rerunCollections: rerunCollections.map(({ ledger: _ledger, ...item }) => item),
            } : {}),
            evaluation,
            ...(hasReruns ? { rerunEvaluation } : {}),
            qualityIssues: [
              ...(!collectionComplete ? ["ledger_collection_incomplete"] : []),
              ...(!chartRestored ? ["chart_state_restore_failed"] : []),
              ...(evaluation?.status === "not_evaluable" ? ["stress_not_evaluable"] : []),
              ...(evaluation?.status === "partial" ? ["one_or_more_scenarios_not_evaluable"] : []),
              ...(hasReruns && rerunCollections.some((item) => item.status !== "complete")
                ? ["one_or_more_rerun_collections_incomplete"] : []),
              ...(hasReruns && rerunEvaluation?.status === "not_evaluable"
                ? ["rerun_stress_not_evaluable"] : []),
              ...(hasReruns && rerunEvaluation?.status === "partial"
                ? ["one_or_more_rerun_scenarios_not_evaluable"] : []),
            ],
            chartState: { before: initialChart, after: finalChart, restored: chartRestored },
          });
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  const measurementText = (maximum: number) => z.string().min(1).max(maximum)
    .refine((value) => value.trim().length > 0, "must not be blank");

  server.registerTool(
    "register_measurement_hypothesis",
    {
      description:
        "Register an immutable measurement-only hypothesis (t_statistic) with its observation unit, test family and decision rule. " +
        "Uses a separate local append-only measurement journal; no trading rules, chart access, computation or adoption. " +
        "Same ID and definition is idempotent; a different definition requires a new ID. See docs/MEASUREMENT_RESEARCH.md for hash and storage contracts.",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: z.object({
        hypothesis_id: z.string().regex(/^[\w.:-]{1,80}$/),
        title: measurementText(120),
        thesis: measurementText(2000),
        evaluation_contract: z.object({
          population: RESEARCH_POPULATION_SCHEMA,
          primary_metric: z.literal("t_statistic"),
          minimum_observations: z.number().int().min(1).max(100_000),
          observation_unit: measurementText(500).describe("Sampling unit, aggregation and overlap treatment; not a trade count."),
          family_definition: measurementText(2000).describe("Exact predeclared family of tests, hypotheses, variants and multiplicity treatment."),
          decision_rule: measurementText(2000).describe("Thresholds, directionality and treatment of insufficient or unevaluable observations."),
          symbols: z.array(SYMBOL_SCHEMA).min(1).max(20),
          timeframes: z.array(z.string().regex(/^(?:[1-9]\d*|[1-9]\d*[SDWM]|[SDWM])$/i)).min(1).max(20),
        }).strict(),
      }).strict(),
    },
    async ({ hypothesis_id, title, thesis, evaluation_contract }) => {
      try {
        return jsonResult(await measurementJournal.registerMeasurementHypothesis({
          definitionSchema: "measurement_hypothesis_v1", hypothesisId: hypothesis_id, title, thesis,
          evaluationContract: {
            population: evaluation_contract.population, primaryMetric: evaluation_contract.primary_metric,
            minimumObservations: evaluation_contract.minimum_observations,
            observationUnit: evaluation_contract.observation_unit,
            familyDefinition: evaluation_contract.family_definition, decisionRule: evaluation_contract.decision_rule,
            symbols: evaluation_contract.symbols, timeframes: evaluation_contract.timeframes,
          },
        }));
      } catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "get_measurement_hypothesis",
    {
      description: "Read one measurement hypothesis including its immutable definition hash; returns null for an unknown ID. No chart or network access. The local journal reader uses the existing file lock.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: z.object({ hypothesis_id: z.string().regex(/^[\w.:-]{1,80}$/) }).strict(),
    },
    async ({ hypothesis_id }) => {
      try { return jsonResult(await measurementJournal.getMeasurementHypothesis(hypothesis_id)); }
      catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "register_strategy_hypothesis",
    {
      description:
        "Register one immutable strategy-research hypothesis and its evaluation contract " +
        "in a local append-only journal. This does not access TradingView or run a test. " +
        "Reusing a hypothesis_id with a different definition is rejected.",
      inputSchema: {
        hypothesis_id: z.string().regex(/^[\w.:-]{1,80}$/),
        title: z.string().min(1).max(120),
        thesis: z.string().min(1).max(2000),
        parent_experiment_id: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional(),
        evaluation_contract: z.object({
          population: RESEARCH_POPULATION_SCHEMA,
          primary_metric: z.string().min(1).max(64),
          minimum_trades: z.number().int().min(1).max(100_000),
          symbols: z.array(SYMBOL_SCHEMA).min(1).max(20),
          timeframes: z.array(z.string().regex(/^(?:[1-9]\d*|[1-9]\d*[SDWM]|[SDWM])$/i)).min(1).max(20),
          minimum_profit_factor: z.number().min(0).nullable().optional(),
          maximum_drawdown_percent: z.number().min(0).nullable().optional(),
        }),
      },
    },
    async ({ hypothesis_id, title, thesis, parent_experiment_id, evaluation_contract }) => {
      try {
        return jsonResult(await researchJournal.registerHypothesis({
          hypothesisId: hypothesis_id,
          title,
          thesis,
          parentExperimentId: parent_experiment_id ?? null,
          evaluationContract: {
            population: evaluation_contract.population,
            primaryMetric: evaluation_contract.primary_metric,
            minimumTrades: evaluation_contract.minimum_trades,
            symbols: evaluation_contract.symbols,
            timeframes: evaluation_contract.timeframes,
            minimumProfitFactor: evaluation_contract.minimum_profit_factor ?? null,
            maximumDrawdownPercent: evaluation_contract.maximum_drawdown_percent ?? null,
          },
        }));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "register_event_study_hypothesis",
    {
      description:
        "Register one immutable event-study or observational feature-study hypothesis and its outcome contract in the local append-only research journal. " +
        "Use the optional journal field of run_market_event_study or compute_feature_outcome_relationships to record evidence without copying results by hand.",
      inputSchema: {
        hypothesis_id: z.string().regex(/^[\w.:-]{1,80}$/),
        title: z.string().min(1).max(120),
        thesis: z.string().min(1).max(2000),
        audit_definition: z.object({
          runner: z.literal("event_study_falsification_audit_standard_v1")
            .describe("Names the standard audit CLI input contract, not the methodology a run reports: the same input now runs as standard v3 (v4 for yield-price)."),
          input: z.record(z.string(), z.unknown()).refine((value) => Object.keys(value).length > 0, "audit_definition.input must not be empty"),
        }).describe("Exact standard falsification-audit CLI input. It is canonicalized and hash-bound in the immutable journal entry."),
        evaluation_contract: z.object({
          population: RESEARCH_POPULATION_SCHEMA,
          primary_metric: z.enum([
            "meanDirectionalReturn", "medianDirectionalReturn", "positiveRate", "targetHitRate",
            "meanForwardReturn", "medianForwardReturn", "meanMaxUpside", "meanMaxDownside",
            "correlation",
          ]),
          primary_horizon_bars: z.number().int().min(1).max(250),
          minimum_events: z.number().int().min(1).max(100_000),
          symbols: z.array(SYMBOL_SCHEMA).min(1).max(20),
          timeframes: z.array(z.string().regex(/^(?:[1-9]\d*|[1-9]\d*[SDWM]|[SDWM])$/i)).min(1).max(20),
        }),
      },
    },
    async ({ hypothesis_id, title, thesis, audit_definition, evaluation_contract }) => {
      try {
        return jsonResult(await researchJournal.registerEventHypothesis({
          hypothesisId: hypothesis_id, title, thesis,
          auditDefinition: {
            runner: audit_definition.runner,
            input: audit_definition.input,
          },
          evaluationContract: { population: evaluation_contract.population, primaryMetric: evaluation_contract.primary_metric,
            primaryHorizonBars: evaluation_contract.primary_horizon_bars, minimumEvents: evaluation_contract.minimum_events,
            symbols: evaluation_contract.symbols, timeframes: evaluation_contract.timeframes },
        }));
      } catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "get_event_study_journal",
    {
      description: "List append-only market-event and observational feature-study evidence records, or compare exact selected records when both study_ids and evidence_hashes are supplied. It never accesses a chart.",
      inputSchema: { hypothesis_id: z.string().regex(/^[\w.:-]{1,80}$/).optional(), study_ids: z.array(z.string().regex(/^sha256:[a-f0-9]{64}$/)).min(2).max(20).optional(), evidence_hashes: z.array(z.string().regex(/^sha256:[a-f0-9]{64}$/)).min(2).max(20).optional() },
    },
    async ({ hypothesis_id, study_ids, evidence_hashes }) => {
      try {
        if (study_ids || evidence_hashes) {
          if (!study_ids || !evidence_hashes || study_ids.length !== evidence_hashes.length) throw new Error("study_ids and evidence_hashes must both be supplied with the same length");
          return jsonResult(await researchJournal.compareEventStudies(study_ids.map((studyId, index) => ({ studyId, evidenceHash: evidence_hashes[index] }))));
        }
        return jsonResult(await researchJournal.listEventStudies(hypothesis_id));
      }
      catch (err) { return errorResult(err); }
    },
  );

  const researchVariantSchema = z.object({
    pine_id: z.string().regex(/^USER;[\w]{8,64}$/),
    pine_version: z.string().min(1).max(32),
    ledger_id: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    metrics: RESEARCH_METRICS_SCHEMA,
  });

  server.registerTool(
    "record_strategy_experiment",
    {
      description:
        "Append one exact strategy experiment result to the research journal. The record " +
        "binds the hypothesis, population, Pine versions, full-ledger ids, known metrics, " +
        "guardrails, and decision. It stores no OHLC or source code and never touches a chart.",
      inputSchema: {
        experiment_id: z.string().regex(/^sha256:[a-f0-9]{64}$/),
        hypothesis_id: z.string().regex(/^[\w.:-]{1,80}$/),
        parent_experiment_id: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional(),
        population: RESEARCH_POPULATION_SCHEMA,
        methodology_version: z.string().min(1).max(40),
        symbol: SYMBOL_SCHEMA,
        timeframe: z.string().regex(/^(?:[1-9]\d*|[1-9]\d*[SDWM]|[SDWM])$/i),
        baseline: researchVariantSchema,
        candidate: researchVariantSchema,
        conditions_matched: z.boolean(),
        minimum_trades_met: z.boolean(),
        decision: z.enum(["adopted", "rejected", "inconclusive"]),
        note: z.string().max(500).optional(),
      },
    },
    async ({ experiment_id, hypothesis_id, parent_experiment_id, population, methodology_version,
      symbol, timeframe, baseline, candidate, conditions_matched, minimum_trades_met, decision, note }) => {
      try {
        return jsonResult(await researchJournal.recordExperiment({
          experimentId: experiment_id,
          hypothesisId: hypothesis_id,
          parentExperimentId: parent_experiment_id ?? null,
          population,
          methodologyVersion: methodology_version,
          symbol,
          timeframe,
          baseline: {
            pineId: baseline.pine_id,
            pineVersion: baseline.pine_version,
            ledgerId: baseline.ledger_id,
            metrics: baseline.metrics,
          },
          candidate: {
            pineId: candidate.pine_id,
            pineVersion: candidate.pine_version,
            ledgerId: candidate.ledger_id,
            metrics: candidate.metrics,
          },
          conditionsMatched: conditions_matched,
          minimumTradesMet: minimum_trades_met,
          decision,
          note: note ?? "",
        }));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "compare_strategy_experiments",
    {
      description:
        "Compare two to twenty exact saved experiment-evidence records without ranking or " +
        "combining incompatible populations. References must include both experiment_id " +
        "and evidence_hash. Read-only and does not access TradingView.",
      inputSchema: {
        references: z.array(z.object({
          experiment_id: z.string().regex(/^sha256:[a-f0-9]{64}$/),
          evidence_hash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
        })).min(2).max(20),
      },
    },
    async ({ references }) => {
      try {
        return jsonResult(await researchJournal.compare(references.map((reference) => ({
          experimentId: reference.experiment_id,
          evidenceHash: reference.evidence_hash,
        }))));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "run_backtest",
    {
      description:
        "Backtest one of the user's OWN saved strategies on the active chart's current " +
        "symbol and timeframe: temporarily applies the strategy, waits for the Strategy " +
        "Tester report, returns it (same shape as get_strategy_report) and removes the " +
        "strategy again so the chart is left unchanged (set keep_on_chart to keep it). " +
        "Get strategy pine_ids (kind 'strategy') from list_pine_scripts. Combine with " +
        "set_symbol/set_timeframe to test other markets.",
      inputSchema: {
        chart_index: z.number().int().nonnegative().optional().describe("Require this chart index to be active"),
        pine_version: z.string().regex(/^[0-9]{1,6}(\.[0-9]{1,3})?$/).optional()
          .describe("Exact numbered saved Pine version"),
        pine_id: z
          .string()
          .regex(/^USER;[\w]{8,64}$/)
          .describe("Strategy script id from list_pine_scripts, e.g. 'USER;71f1e4e6807c4bb48bd55edb886908a0'"),
        trades_limit: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe("Max most-recent trades to include. Default: 20"),
        keep_on_chart: z
          .boolean()
          .optional()
          .describe("Leave the strategy on the chart after the test. Default: false (auto-remove)"),
        sandbox: z.object({
          expected_symbol: SYMBOL_SCHEMA,
          expected_timeframe: z.string().regex(/^(?:[1-9]\d*|[1-9]\d*[SDWM]|[SDWM])$/i),
          protected_study_ids: PROTECTED_BACKTEST_STUDIES,
        }).strict().optional().describe("Use a fixed sandbox pane with verified removal and a durable recovery record"),
      },
    },
    async ({ pine_id, trades_limit, keep_on_chart, chart_index, pine_version, sandbox }) =>
      backtestOperation(async () => {
        try {
          if (sandbox) {
            if (chart_index === undefined || pine_version === undefined || keep_on_chart === true) {
              throw new Error("a backtest sandbox requires chart_index, pine_version and automatic removal");
            }
            const { results, ...execution } = await runInBacktestSandbox({
              chartIndex: chart_index, pineId: pine_id, pineVersion: pine_version,
              symbol: sandbox.expected_symbol, resolution: sandbox.expected_timeframe,
              tradesLimit: trades_limit ?? 20, cases: [{ label: "backtest", inputs: {} }],
              minimumTrades: 1, maxRuntimeSeconds: 120,
            }, sandbox.protected_study_ids);
            const report = execution.status === "complete" ? results[0].report : null;
            return jsonResult({ ...report, ...execution, pineId: pine_id, keptOnChart: false,
              studyId: execution.chartRestored ? null : execution.studyId,
              removedFromChart: execution.chartRestored && execution.studyId !== null });
          }
          return jsonResult(
            await tv.runBacktest({
              pineId: pine_id,
              tradesLimit: trades_limit ?? 20,
              keepOnChart: keep_on_chart ?? false,
              ...(chart_index === undefined ? {} : { chartIndex: chart_index }),
              ...(pine_version === undefined ? {} : { pineVersion: pine_version }),
            }),
          );
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  const pairDirectory = alertPairDirectory ?? resolveChartOperationLockPath() + ".alert-pairs";
  const readAudit = { readOnlyHint: true, destructiveHint: false, openWorldHint: true };
  server.registerTool("get_strategy_settings_snapshot", {
    description: "Capture settings and Properties for one fixed Pine strategy on a named pane, with a settings digest.",
    inputSchema: auditTarget, annotations: readAudit,
  }, async args => {
    try { return jsonResult(await chartOperations.run(async () => pinAuditSnapshot((await tv.getAuditStudy(args)).snapshot))); } catch (e) { return errorResult(e); }
  });
  server.registerTool("compare_strategy_settings", {
    description: "Compare two captured fixed-version settings snapshots. Only explicitly allowed value transitions pass.",
    inputSchema: compareAlertSettingsSchema, annotations: { ...readAudit, openWorldHint: false },
  }, async args => {
    try { return jsonResult(compareAlertSettings(args)); } catch (e) { return errorResult(e); }
  });
  server.registerTool("reconcile_strategy_fill_alert", {
    description: "Match one retained order-fill event to a unique tester exit fill and trade on the same fixed strategy. Report bar-time precision separately.",
    inputSchema: reconcileFillSchema, annotations: readAudit,
  }, async args => {
    try { return jsonResult(await chartOperations.run(() => reconcileStrategyFill(tv, args))); } catch (e) { return errorResult(e); }
  });
  server.registerTool("create_strategy_alert_pair", {
    description: "Preview or explicitly create two log-only strategy alerts from an existing strategy alert snapshot with a server expiration. Keep the same UUID for safe retries. Recovery can stop verified alerts after an uncertain send or cancellation.",
    inputSchema: createPairSchema, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  }, async args => {
    try { return jsonResult(await chartOperations.run(() => createAuditPair(tv, pairDirectory, args))); } catch (e) { return errorResult(e); }
  });
  server.registerTool("manage_strategy_alert_pair", {
    description: "Register two exact alert IDs, check deadlines, stop acknowledged alerts from a partial creation (cancel_creation), or confirm cleanup after expiry or a matched protective exit. Reads back the owned identities before stop/delete.",
    inputSchema: pairSchema, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  }, async args => {
    try { return jsonResult(await chartOperations.run(() => manageAuditPair(tv, pairDirectory, args))); } catch (e) { return errorResult(e); }
  });

  server.registerTool(
    "get_alert_events",
    {
      description: "Read retained TradingView fire events for one alert in firing order. Pass the last successful cursor to read subsequent events. A history gap leaves the cursor unchanged.",
      inputSchema: z.object({
        alert_id: z.number().int().positive().safe(),
        cursor: z.object({
          alert_id: z.number().int().positive().safe(),
          fire_id: z.number().int().positive().safe(),
        }).strict().optional(),
      }).strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    },
    async ({ alert_id, cursor }) => {
      try {
        if (cursor && cursor.alert_id !== alert_id) throw new Error("cursor belongs to another alert");
        return jsonResult(await tv.getAlertEvents(alert_id, cursor));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "list_alerts",
    {
      description:
        "List the user's TradingView price alerts (read-only): symbol, condition, active " +
        "state, last fire time. This tool does not create, modify, restart, or delete alerts.",
      inputSchema: {},
    },
    async () => {
      try {
        return jsonResult(await tv.listAlerts());
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "create_analysis_alerts",
    {
      description:
        "Preview or create bounded, one-shot TradingView price alerts for Confirmation, " +
        "Invalidation, and Target 1 from one audited Bushido Analysis Overlay. It verifies " +
        "the exact Pine source, chart binding, analysis_id, current price, existing owned " +
        "alerts, and post-create readback. Without confirm=true it is read-only. It never " +
        "uses webhooks, email, SMS, broker APIs, or orders.",
      inputSchema: {
        pine_id: z.string().regex(/^USER;[\w]{8,64}$/),
        chart_index: z.number().int().min(0).optional(),
        expected_symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.string().regex(/^[A-Za-z0-9]{1,8}$/),
        analysis_id: z.string().regex(/^[\w.:-]{1,80}$/),
        mobile_push: z.boolean().optional().describe("Notify in the TradingView app. Default: true"),
        popup: z.boolean().optional().describe("Show a TradingView popup. Default: true"),
        play_sound: z.boolean().optional().describe("Play TradingView's calling sound. Default: false"),
        confirm: z.boolean().optional().describe("Must be true to create alerts. Default: false"),
      },
    },
    async ({
      pine_id,
      chart_index,
      expected_symbol,
      expected_timeframe,
      analysis_id,
      mobile_push,
      popup,
      play_sound,
      confirm,
    }) => chartOperations.run(async () => {
      try {
        const context = await tv.getChartContext();
        const chart = resolveAnalysisChart(context, chart_index, expected_symbol, expected_timeframe);
        const scripts = await tv.listPineScripts();
        const script = scripts.find((candidate) => candidate.pineId === pine_id);
        if (!script || script.name !== ANALYSIS_OVERLAY_NAME || script.kind !== "study") {
          return jsonResult({ status: "blocked", reason: "analysis_overlay_not_owned", trusted: false });
        }
        const usages = script.usedBy.filter((usage) => usage.chartIndex === chart.index);
        if (usages.length !== 1) {
          return jsonResult({
            status: "blocked",
            reason: usages.length === 0 ? "analysis_overlay_not_installed" : "multiple_overlay_instances",
            trusted: false,
            usages,
          });
        }
        const usage = usages[0];
        if (!usage.version) {
          return jsonResult({ status: "blocked", reason: "on_chart_pine_version_unavailable", trusted: false });
        }
        const placedSource = await tv.getPineSource(pine_id, usage.version);
        if (placedSource.source.replace(/\r\n/g, "\n") !== ANALYSIS_OVERLAY_SOURCE.replace(/\r\n/g, "\n")) {
          return jsonResult({
            status: "blocked",
            reason: "on_chart_source_does_not_match_audited_template",
            trusted: false,
          });
        }
        const inputResult = await tv.getIndicatorInputs({ studyId: usage.studyId, chartIndex: chart.index });
        let analysis: ReturnType<typeof parseAnalysisOverlayState>;
        try {
          analysis = parseAnalysisOverlayState(assertAnalysisOverlayStudy(inputResult, usage.studyId));
        } catch (err) {
          return jsonResult({
            status: "blocked",
            reason: "inputs_violate_contract",
            trusted: false,
            detail: err instanceof Error ? err.message : "overlay inputs are invalid",
          });
        }
        if (
          analysis.analysisId.trim().toLowerCase() === ANALYSIS_OVERLAY_DEFAULT_ANALYSIS_ID
          || analysis.analyzedAt === ANALYSIS_OVERLAY_DEFAULT_ANALYZED_AT
        ) {
          return jsonResult({ status: "blocked", reason: "default_analysis_inputs", trusted: false });
        }
        if (analysis.analysisId !== analysis_id) {
          return jsonResult({
            status: "blocked",
            reason: "analysis_id_mismatch",
            trusted: false,
            expectedAnalysisId: analysis_id,
            observedAnalysisId: analysis.analysisId,
          });
        }
        const binding = compareAnalysisOverlayBinding(analysis, chart.symbol, chart.resolution);
        if (!binding.matches) {
          return jsonResult({
            status: "blocked",
            reason: "analysis_context_mismatch",
            trusted: false,
            mismatches: binding.mismatches,
          });
        }

        let plans;
        try {
          plans = buildAnalysisAlertPlans(analysis, chart.symbol, chart.resolution);
        } catch (err) {
          return jsonResult({
            status: "blocked",
            reason: "analysis_not_alertable",
            trusted: true,
            detail: err instanceof Error ? err.message : "analysis cannot be monitored with price alerts",
          });
        }
        const ohlcv = await tv.getOhlcv(1, chart.index);
        const latestBar = ohlcv.bars.at(-1);
        if (!latestBar || ohlcv.symbol.toUpperCase() !== chart.symbol.toUpperCase()
            || normalizeResolution(ohlcv.resolution) !== normalizeResolution(chart.resolution)
            || !Number.isFinite(latestBar.close) || latestBar.close <= 0) {
          return jsonResult({ status: "blocked", reason: "current_price_unavailable", trusted: false });
        }
        const currentPrice = latestBar.close;
        const bullish = analysis.bias === "bullish";
        const terminalReached = bullish
          ? currentPrice <= analysis.invalidation || currentPrice >= analysis.targets[0]
          : currentPrice >= analysis.invalidation || currentPrice <= analysis.targets[0];
        if (terminalReached) {
          return jsonResult({
            status: "blocked",
            reason: "terminal_level_currently_reached",
            trusted: true,
            currentPrice,
            invalidation: analysis.invalidation,
            target1: analysis.targets[0],
            limitation: "Current price does not prove historical touch order.",
          });
        }
        const confirmationCurrentlyReached = analysis.confirmation !== null && (bullish
          ? currentPrice >= analysis.confirmation
          : currentPrice <= analysis.confirmation);
        const omitted = confirmationCurrentlyReached
          ? [{ kind: "confirmation", reason: "confirmation_currently_reached" }]
          : [];
        if (confirmationCurrentlyReached) plans = plans.filter((plan) => plan.kind !== "confirmation");

        const beforeAlerts = await tv.listAlerts();
        const beforeMatches = matchExistingAnalysisAlerts(plans, beforeAlerts);
        const conflicts = beforeMatches.filter((match) => match.status === "conflict");
        if (conflicts.length > 0) {
          return jsonResult({
            status: "blocked",
            reason: "owned_alert_definition_conflict",
            trusted: true,
            conflicts: conflicts.map((match) => ({
              kind: match.plan.kind,
              ownershipName: match.plan.ownershipName,
              alertId: match.alert?.id ?? null,
              mismatches: match.mismatches,
            })),
            remediation: "Resolve the conflicting owned alerts in TradingView before retrying; MCP never overwrites them.",
          });
        }
        const existing = beforeMatches.filter((match) => match.status === "exact");
        const missing = beforeMatches.filter((match) => match.status === "missing");
        const missingConfirmation = missing.some((match) => match.plan.kind === "confirmation");
        const existingTerminalMonitor = existing.some((match) =>
          match.plan.kind === "invalidation" || match.plan.kind === "target_1");
        if (!confirmationCurrentlyReached && missingConfirmation && existingTerminalMonitor) {
          return jsonResult({
            status: "blocked",
            reason: "ambiguous_missing_confirmation_alert",
            trusted: true,
            existing: existing.map((match) => ({ kind: match.plan.kind, alertId: match.alert?.id ?? null })),
            remediation:
              "Do not add Confirmation retroactively. Inspect the analysis journal and TradingView alert history; use a new analysis_id for a new monitoring lifecycle.",
          });
        }
        const notification = {
          mobilePush: mobile_push ?? true,
          popup: popup ?? true,
          playSound: play_sound ?? false,
          email: false,
          smsOverEmail: false,
          webhook: false,
        };
        const preview = {
          analysisId: analysis.analysisId,
          symbol: chart.symbol,
          timeframe: chart.resolution,
          currentPrice,
          expiresAt: analysis.expiresAt,
          notification,
          existing: existing.map((match) => ({ kind: match.plan.kind, alertId: match.alert?.id ?? null })),
          create: missing.map((match) => match.plan),
          omitted,
          limitation: "Alerts monitor crossings from creation time; they do not prove earlier level touches.",
        };
        if (confirm !== true) {
          return jsonResult({
            status: "preview",
            dryRun: true,
            changed: false,
            trusted: true,
            confirmRequired: missing.length > 0,
            preview,
          });
        }

        const created: unknown[] = [];
        const failures: Array<{ kind: string; error: string; state: "not_verified" }> = [];
        for (const match of missing) {
          try {
            created.push(await tv.createPriceAlert({
              symbol: match.plan.symbol,
              resolution: match.plan.resolution,
              operator: match.plan.operator,
              level: match.plan.level,
              expiration: match.plan.expiration,
              name: match.plan.ownershipName,
              message: match.plan.message,
              mobilePush: notification.mobilePush,
              popup: notification.popup,
              playSound: notification.playSound,
            }));
          } catch (err) {
            failures.push({
              kind: match.plan.kind,
              error: redactSecrets(err instanceof Error ? err.message : String(err)),
              state: "not_verified",
            });
            break;
          }
        }
        const finalAlerts = await tv.listAlerts();
        const finalMatches = matchExistingAnalysisAlerts(plans, finalAlerts);
        const verified = finalMatches.filter((match) => match.status === "exact");
        const unresolved = finalMatches.filter((match) => match.status !== "exact");
        const complete = failures.length === 0 && unresolved.length === 0;
        let journalStatus: Record<string, unknown> = { requested: complete, recorded: false };
        if (complete) {
          try {
            const definition = journalDefinition(analysis, {
              symbol: chart.symbol,
              timeframe: chart.resolution,
              chartIndex: chart.index,
              studyId: usage.studyId,
              pineId: pine_id,
              pineVersion: usage.version,
            });
            const journalResult = await journal.recordAlertSet(
              analysis.analysisId,
              analysisDefinitionHash(definition),
              verified.map((match) => ({
                kind: match.plan.kind,
                alertId: match.alert!.id,
                ownershipName: match.plan.ownershipName,
                operator: match.plan.operator,
                level: match.plan.level,
                expiration: match.plan.expiration,
              })),
            );
            journalStatus = {
              requested: true,
              recorded: journalResult.recorded,
              idempotent: journalResult.idempotent,
              eventId: journalResult.entry.event_id,
            };
          } catch (err) {
            journalStatus = {
              requested: true,
              recorded: false,
              reason: err instanceof AnalysisDefinitionConflictError
                ? err.code
                : "journal_write_failed",
              error: redactSecrets(err instanceof Error ? err.message : String(err)),
              remediation: err instanceof AnalysisDefinitionConflictError
                ? "Do not recreate alerts; assign a new analysis_id and apply a new analysis before monitoring it."
                : "The TradingView alerts remain active; repair the journal path, then call this tool again to link the verified existing alerts.",
            };
          }
        }
        return jsonResult({
          status: complete ? "complete" : "partial",
          dryRun: false,
          changed: created.length > 0,
          trusted: complete,
          analysisId: analysis.analysisId,
          created,
          verified: verified.map((match) => ({ kind: match.plan.kind, alertId: match.alert?.id ?? null })),
          omitted,
          failures,
          unresolved: unresolved.map((match) => ({
            kind: match.plan.kind,
            status: match.status,
            mismatches: match.mismatches,
          })),
          journal: journalStatus,
          remediation: complete
            ? null
            : "Call list_alerts and inspect owned alert names before retrying; a timed-out create may still have reached TradingView.",
        });
      } catch (err) {
        return errorResult(err);
      }
    }),
  );

  server.registerTool(
    "get_watchlist",
    {
      description:
        "Get the user's TradingView watchlists: list names and their symbols, grouped by " +
        "the user's section headers. Uses the app's logged-in session.",
      inputSchema: {},
    },
    async () => {
      try {
        return jsonResult(await tv.getWatchlists());
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "get_quotes",
    {
      description:
        "Get current quotes and technical data for specific symbols via TradingView's " +
        "scanner API (no chart interaction). Default columns include close, change, " +
        "volume, RSI and 'Recommend.All' — the overall technical rating in [-1, 1] " +
        "(-1 strong sell, +1 strong buy). Other fields (e.g. 'MACD.macd', 'EMA50', " +
        "'price_earnings_ttm') can be requested via columns.",
      inputSchema: {
        symbols: z
          .array(z.string().regex(/^[\w!.:&-]{1,48}$/))
          .min(1)
          .max(100)
          .describe("Symbols in EXCHANGE:SYMBOL form, e.g. ['OANDA:EURUSD', 'NASDAQ:AAPL']"),
        columns: z
          .array(FIELD_SCHEMA)
          .min(1)
          .max(50)
          .optional()
          .describe("Data fields to return. Default: description/close/change/volume/RSI/Recommend.All"),
      },
    },
    async ({ symbols, columns }) => {
      try {
        return jsonResult(await scanner.getQuotes(symbols, columns));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "get_market_snapshot",
    {
      description:
        "Build a read-only, point-in-time market data snapshot for environment analysis. " +
        "It fetches quotes and a shared multi-timeframe overview for target and optional " +
        "auxiliary symbols, with optional economic events. The result explicitly reports " +
        "missing data, request-time timestamps, and quality status; it does not produce " +
        "a trade instruction. TradingView scanner values do not expose a common source " +
        "timestamp, so intraday timing must be treated as partial-quality evidence.",
      inputSchema: {
        symbols: z
          .array(SYMBOL_SCHEMA)
          .min(1)
          .max(MAX_MTF_SYMBOLS)
          .describe("Required analysis symbols in EXCHANGE:SYMBOL form, e.g. ['OANDA:EURUSD']"),
        auxiliary_symbols: z
          .array(SYMBOL_SCHEMA)
          .max(MAX_MTF_SYMBOLS)
          .optional()
          .describe("Optional context symbols such as TVC:DXY or TVC:US10Y; total symbols may not exceed 20"),
        timeframes: z
          .array(z.enum(MTF_TIMEFRAMES))
          .min(1)
          .max(6)
          .optional()
          .describe("Shared timeframes for the overview. Default: ['15','60','240','1D']"),
        fields: z
          .array(z.string().regex(/^[\w.]{1,64}$/))
          .min(1)
          .max(8)
          .optional()
          .describe("Shared overview fields without timeframe suffix. Default: common trend/momentum set"),
        required_quote_fields: z
          .array(FIELD_SCHEMA)
          .min(1)
          .max(10)
          .optional()
          .describe("Numeric quote fields that every required symbol must contain. Default: ['close']"),
        include_events: z
          .boolean()
          .optional()
          .describe("Include economic calendar data. Default: false"),
        countries: z
          .array(z.string().regex(/^[A-Za-z]{2}$/))
          .min(1)
          .max(30)
          .optional()
          .describe("Economic-event countries when include_events is true"),
        min_importance: z
          .enum(IMPORTANCE_LEVELS)
          .optional()
          .describe("Minimum event importance when include_events is true. Default: medium"),
      },
    },
    async ({ symbols, auxiliary_symbols, timeframes, fields, required_quote_fields, include_events, countries, min_importance }) => {
      try {
        return jsonResult(await buildMarketSnapshot(
          { scanner, calendar },
          {
            symbols,
            auxiliarySymbols: auxiliary_symbols,
            timeframes,
            fields,
            requiredQuoteFields: required_quote_fields,
            includeEvents: include_events,
            countries,
            minImportance: min_importance,
          },
        ));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "get_execution_snapshot",
    {
      description:
        "Observe read-only TradingView scanner bid/ask conditions for one or more symbols. " +
        "It normalizes spread and tick/pip units, rejects crossed quotes and delayed data, and " +
        "reports ready only when a streaming bid/ask change is observed after the request. " +
        "It does not access accounts or create, modify, or execute orders.",
      inputSchema: {
        symbols: z.array(SYMBOL_SCHEMA).min(1).max(MAX_MTF_SYMBOLS),
        wait_for_update_ms: z.number().int().min(0).max(5_000).optional()
          .describe("How long to poll for a post-request bid/ask change. Default: 1200"),
        sample_interval_ms: z.number().int().min(100).max(1_000).optional()
          .describe("Polling interval while waiting for an update. Default: 300"),
        max_quote_age_ms: z.number().int().min(100).max(10_000).optional()
          .describe("Maximum age of chart lp_time or a locally observed scanner update. Default: 5000"),
      },
    },
    async ({ symbols, wait_for_update_ms, sample_interval_ms, max_quote_age_ms }) => {
      try {
        return jsonResult(await buildExecutionSnapshot(
          { scanner, tv },
          {
            symbols,
            waitForUpdateMs: wait_for_update_ms ?? 1_200,
            sampleIntervalMs: sample_interval_ms ?? 300,
            maxQuoteAgeMs: max_quote_age_ms ?? 5_000,
          },
        ));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "get_closed_mtf_summary",
    {
      description: "Summarize SMA20/50/200, EMA20, RSI14 and ATR14 from successor-confirmed native OHLC at one cutoff. " +
        "Never uses scanner values or guesses daily/weekly close times. Reuses matching layout charts; missing timeframes " +
        "require confirm=true for temporary switching and verified restoration. Loaded history only; no trade signals or journal writes.",
      inputSchema: {
        symbol: SYMBOL_SCHEMA,
        chart_index: z.number().int().nonnegative().optional(),
        expected_timeframe: z.string().regex(/^[A-Za-z0-9]{1,8}$/),
        timeframes: z.array(z.enum(CLOSED_MTF_TIMEFRAMES)).min(1).max(6).optional(),
        count: z.number().int().min(2).max(1000).optional(),
        confirm: z.boolean().optional(),
      },
    },
    async ({ symbol, chart_index, expected_timeframe, timeframes, count, confirm }) => chartOperations.run(async () => {
      try {
        return jsonResult(await buildClosedMtfSummary(tv, { symbol, chartIndex: chart_index, expectedTimeframe: expected_timeframe,
          timeframes, count, confirm }));
      } catch (err) { return errorResult(err); }
    }),
  );

  server.registerTool(
    "get_closed_chart_snapshot",
    {
      description: "Capture original and requested successor-confirmed native bars and indicators for up to four displayed panes at one cutoff, " +
        "plus separately timestamped execution quotes. Exact exchange-qualified bindings are required. Temporary timeframe changes need confirm=true. " +
        "Holds the shared lock through whole-layout Study ID/timeframe/selection restoration checks. Manual drift, Replay or restoration failures block evidence. " +
        "No symbol/study changes, history loading, orders, scenario rules, delivery or journal writes. The selected pane must be among targets when switching.",
      inputSchema: {
        targets: z.array(z.object({ chart_index: z.number().int().nonnegative(), symbol: SYMBOL_SCHEMA,
          expected_timeframe: z.enum(CLOSED_MTF_TIMEFRAMES) })).min(1).max(4),
        timeframes: z.array(z.enum(CLOSED_MTF_TIMEFRAMES)).min(1).max(6).optional(),
        count: z.number().int().min(2).max(1000).optional(),
        recent_count: z.number().int().min(1).max(100).optional(),
        confirm: z.boolean().optional(),
      },
    },
    async ({ targets, timeframes, count, recent_count, confirm }) => chartOperations.run(async () => {
      try {
        // Two panes may show one symbol at different timeframes; the execution snapshot refuses duplicate symbols.
        return jsonResult(await buildClosedChartSnapshot(tv, () => buildExecutionSnapshot({ scanner, tv }, {
          symbols: [...new Set(targets.map((t) => t.symbol))], waitForUpdateMs: 1200, sampleIntervalMs: 300, maxQuoteAgeMs: 5000,
        }), { targets: targets.map((t) => ({ chartIndex: t.chart_index, symbol: t.symbol, expectedTimeframe: t.expected_timeframe })),
          timeframes, count, recentCount: recent_count, confirm }));
      } catch (err) { return errorResult(err); }
    }),
  );

  const nativePlanInput = z.strictObject({ plan_id: nativeBarId, plan_hash: nativeBarHash, confirm: z.literal(true) });
  const nativeQueryInput = { symbol: z.enum(NATIVE_BAR_SYMBOLS), timeframe: z.enum(["15", "60"]),
    limit: z.number().int().min(1).max(100).optional() };
  server.registerTool("prepare_native_bar_recording", {
    description: "Preview a process-local, single-use 10-minute recording plan. No chart access, lock or file/directory creation. " +
      "Only displayed PEPPERSTONE:MXNJPY/OANDA:XAUUSD, native 15/60, at most 40 confirmed bars each. " +
      "Explicit per-invocation human approval is separate from confirm/hash; policy is not consent. No automatic collection or deletion.",
    inputSchema: z.strictObject({ targets: nativeBarTargetsSchema }), annotations: { readOnlyHint: true },
  }, async ({ targets }) => {
    try { return jsonResult(await nativeBarHistory.prepareRecording(targets), true); } catch (e) { return errorResult(e); }
  });
  server.registerTool("record_native_bar_snapshot", {
    description: "Only after separate explicit human approval, consume this process's live recording plan and capture fresh native bars. " +
      "Store lock precedes shared chart lock; complete layout/Study ID/timeframe/selection restoration precedes immutable persistence. " +
      "No caller OHLC, imports, backdating, quotes, orders, journals, notification decisions or automation changes. " +
      "A first attempt may initialize metadata even if capture fails. Temporary 15/60 pane changes are fully restored. " +
      "On uncertain outcome query the original recording id; never blindly recapture. Production maintenance remains disabled pending anchored filesystem operations.",
    inputSchema: nativePlanInput, annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  }, async ({ plan_id, plan_hash, confirm }) => {
    try {
      return jsonResult(await nativeBarHistory.record(plan_id, plan_hash, confirm, (targets, assertPlanActive) => chartOperations.run(async () => {
        // Chart-queue/lock waits must not extend a plan's monotonic lifetime.
        assertPlanActive();
        if (!tv.getNativeBarSeriesContext) throw new Error("native context adapter unavailable");
        return captureNativeBarEvidence({ getChartContext: () => tv.getChartContext(), getReplayStatus: () => tv.getReplayStatus(),
          setResolution: (tf, index) => tv.setResolution(tf, index), getOhlcv: (n, index) => tv.getOhlcv(n, index),
          getNativeBarSeriesContext: (index) => tv.getNativeBarSeriesContext!(index) }, targets);
      })), true);
    } catch (e) { return errorResult(e); }
  });
  server.registerTool("get_native_bar_recording_status", {
    description: "Read-only original recording-id lookup: committed, pending, pruned, quarantined, maintenance_incomplete or not_found. " +
      "Never recaptures, initializes storage, acquires a chart lock or changes timestamps.",
    inputSchema: z.strictObject({ recording_id: nativeBarId }), annotations: { readOnlyHint: true },
  }, async ({ recording_id }) => {
    try { return jsonResult(await nativeBarHistory.status(recording_id), true); } catch (e) { return errorResult(e); }
  });
  server.registerTool("get_native_bar_history", {
    description: "Read bounded committed local native-bar first-seen and observed revision occurrences. No CDP, locks, writes or carry-forward market truth. " +
      "Context epochs remain separate; retention and omitted older occurrences are explicit. Not a scenario or notification decision.",
    inputSchema: z.strictObject(nativeQueryInput), annotations: { readOnlyHint: true },
  }, async (input) => {
    try { return jsonResult(await nativeBarHistory.history(input), true); } catch (e) { return errorResult(e); }
  });
  server.registerTool("get_native_bar_history_as_of", {
    description: "Read last locally observed occurrences with both observed_at AND logical recorded_at at/before as_of. " +
      "Exact historical query visibility is not proven. No later revision backfill, chart access, writes or inferred availability.",
    inputSchema: z.strictObject({ ...nativeQueryInput, as_of: nativeBarTimestamp }), annotations: { readOnlyHint: true },
  }, async (input) => {
    try { return jsonResult(await nativeBarHistory.history(input), true); } catch (e) { return errorResult(e); }
  });
  for (const [prepareName, executeName, kind] of [
    ["prepare_native_bar_history_prune", "prune_native_bar_history", "prune"],
    ["prepare_native_bar_clock_recovery", "recover_native_bar_clock_ahead", "clock_recovery"],
  ] as const) {
    server.registerTool(prepareName, {
      description: (kind === "prune" ? "Read-only exact expired batch preview (older than 90 elapsed days); separate deletion approval required. No automatic cleanup or chart access."
        : "Read-only exact >1-minute clock-ahead batch preview; separate approval required for byte-preserving quarantine, never restamping or deleting. No chart access.")
        + " Production execution is disabled pending anchored filesystem operations; the preview lists the exact scope and blocker but issues no plan.",
      inputSchema: z.strictObject({}), annotations: { readOnlyHint: true },
    }, async () => {
      try { return jsonResult(await nativeBarHistory.prepareMaintenance(kind), true); } catch (e) { return errorResult(e); }
    });
    server.registerTool(executeName, {
      description: "Production execution currently refuses without filesystem changes: anchored filesystem operations are not yet available. " +
        "Synthetic-only implementation: only after separate human approval, consume this process's exact live maintenance plan. Revalidate under writer lock, publish durable intent, " +
        (kind === "prune" ? "delete only listed owned expired receipt/payload pairs. " : "quarantine only listed owned clock-ahead pairs without overwriting or restamping. ") +
        "Interrupted maintenance blocks history until a separately previewed and approved recovery. Never changes charts, scenario/notification rules or Dot; recording consent does not authorize maintenance.",
      inputSchema: nativePlanInput, annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    }, async ({ plan_id, plan_hash, confirm }) => {
      try { return jsonResult(await nativeBarHistory.maintain(plan_id, plan_hash, confirm, kind), true); } catch (e) { return errorResult(e); }
    });
  }

  server.registerTool(
    "evaluate_fixed_scenario",
    {
      description: "Compare caller-supplied fixed close-band conditions with bounded native confirmed bars. " +
        "Explicit timeframe branches are OR; strict band crossings, boundary equality, streaks, gaps and incomplete evidence remain distinct. " +
        "Returns definition version/hash, original scenario text, comparison window and exact supporting bars. " +
        "Unspecified rules are never invented; both activation/invalidation matches have no implicit lifecycle precedence. " +
        "Stateless arithmetic only: no chart, lock, quotes, automation, notification decisions, orders, persistence or journal access. " +
        "A match is not a new state transition, trading signal or proof of historical availability.",
      inputSchema: fixedScenarioInputSchema,
    },
    async (input) => {
      try { return jsonResult(evaluateFixedScenario(input)); }
      catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "get_trade_decision_context",
    {
      description:
        "Build one read-only evidence bundle for trade analysis from a symbol-bound TradingView " +
        "chart, OHLCV, key levels, scanner MTF/quotes, events, COT, U.S. real yield, and bid/ask " +
        "execution evidence. decision_status reports only data and gate readiness; it never " +
        "produces a directional recommendation or changes charts, Pine, alerts, orders, or journals.",
      inputSchema: {
        symbol: SYMBOL_SCHEMA,
        chart_index: z.number().int().min(0).optional(),
        expected_timeframe: z.string().regex(/^[A-Za-z0-9]{1,8}$/),
        auxiliary_symbols: z.array(SYMBOL_SCHEMA).max(MAX_MTF_SYMBOLS - 1).optional(),
        timeframes: z.array(z.enum(MTF_TIMEFRAMES)).min(1).max(6).optional(),
        fields: z.array(z.string().regex(/^[\w.]{1,64}$/)).min(1).max(8).optional(),
        countries: z.array(z.string().regex(/^[A-Za-z]{2}$/)).min(1).max(30).optional(),
        min_importance: z.enum(IMPORTANCE_LEVELS).optional(),
        ohlcv_count: z.number().int().min(10).max(500).optional(),
        key_level_range_percent: z.number().positive().max(50).optional(),
        key_level_limit: z.number().int().min(1).max(200).optional(),
        include_positioning: z.boolean().optional(),
        require_positioning: z.boolean().optional(),
        include_real_yield: z.boolean().optional(),
        require_real_yield: z.boolean().optional(),
        event_blackout_before_minutes: z.number().int().nonnegative().max(1440).optional(),
        event_blackout_after_minutes: z.number().int().nonnegative().max(1440).optional(),
        minimum_event_importance: z.enum(["medium", "high"]).optional(),
        execution_wait_for_update_ms: z.number().int().min(0).max(5_000).optional(),
        execution_sample_interval_ms: z.number().int().min(100).max(1_000).optional(),
        execution_max_quote_age_ms: z.number().int().min(100).max(10_000).optional(),
      },
    },
    async ({
      symbol,
      chart_index,
      expected_timeframe,
      auxiliary_symbols,
      timeframes,
      fields,
      countries,
      min_importance,
      ohlcv_count,
      key_level_range_percent,
      key_level_limit,
      include_positioning,
      require_positioning,
      include_real_yield,
      require_real_yield,
      event_blackout_before_minutes,
      event_blackout_after_minutes,
      minimum_event_importance,
      execution_wait_for_update_ms,
      execution_sample_interval_ms,
      execution_max_quote_age_ms,
    }) => chartOperations.run(async () => {
      try {
        const positioningIncluded = include_positioning ?? true;
        const realYieldIncluded = include_real_yield ?? true;
        if ((require_positioning ?? false) && !positioningIncluded) {
          return errorResult(new Error("require_positioning cannot be true when include_positioning is false"));
        }
        if ((require_real_yield ?? false) && !realYieldIncluded) {
          return errorResult(new Error("require_real_yield cannot be true when include_real_yield is false"));
        }
        return jsonResult(await buildTradeDecisionContext(
          { tv, scanner, calendar, cot, realYield },
          {
            symbol,
            chartIndex: chart_index,
            expectedTimeframe: expected_timeframe,
            auxiliarySymbols: auxiliary_symbols,
            timeframes,
            fields,
            countries,
            minImportance: min_importance,
            ohlcvCount: ohlcv_count ?? 100,
            keyLevelRangePercent: key_level_range_percent ?? 3,
            keyLevelLimit: key_level_limit ?? 30,
            includePositioning: positioningIncluded,
            requirePositioning: require_positioning ?? false,
            includeRealYield: realYieldIncluded,
            requireRealYield: require_real_yield ?? false,
            eventBlackoutBeforeMinutes: event_blackout_before_minutes ?? 30,
            eventBlackoutAfterMinutes: event_blackout_after_minutes ?? 15,
            minimumEventImportance: minimum_event_importance ?? "high",
            executionWaitForUpdateMs: execution_wait_for_update_ms ?? 1_200,
            executionSampleIntervalMs: execution_sample_interval_ms ?? 300,
            executionMaxQuoteAgeMs: execution_max_quote_age_ms ?? 5_000,
          },
        ));
      } catch (err) {
        return errorResult(err);
      }
    }),
  );

  server.registerTool(
    "get_real_yield_context",
    {
      description:
        "Get the latest official U.S. Treasury 10-year par real yield. This is end-of-day macro context, " +
        "not an intraday trigger. Pass as_of to read only locally persisted versions first seen by that time.",
      inputSchema: {
        as_of: z.string().datetime({ offset: true }).optional()
          .describe("Point-in-time cutoff as an ISO-8601 timestamp. Omit for the latest official feed."),
      },
      outputSchema: REAL_YIELD_OUTPUT_SCHEMA,
    },
    async ({ as_of }) => {
      try {
        return structuredJsonResult(
          as_of === undefined ? await realYield.getLatest() : await realYield.getAsOf(new Date(as_of)),
        );
      } catch (err) {
        return structuredJsonResult({
          schema_version: "1.1",
          status: "unavailable",
          series: "US_TREASURY_PAR_REAL_CMT_10Y",
          observation_date: null,
          value: null,
          value_status: "unavailable",
          unit: "percent_per_annum_bond_equivalent",
          source: "us_treasury",
          source_url: "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/",
          observed_at: new Date().toISOString(),
          source_at: null,
          available_at: null,
          available_at_basis: "unavailable",
          first_seen_at: null,
          source_updated_at_raw: null,
          latency_class: "end_of_day",
          revision_status: "unknown",
          freshness_weekdays: null,
          freshness_status: "unavailable",
          point_in_time_status: "blocked",
          as_of: as_of ?? null,
          quality_issues: [as_of === undefined ? "source_request_failed" : "history_query_failed"],
          cache_status: as_of === undefined ? "miss" : "not_applicable",
          source_error: redactSecrets(err instanceof Error ? err.message : String(err)),
          quality_issue_details: {},
        });
      }
    },
  );

  server.registerTool(
    "get_policy_rate_context",
    {
      description:
        "Read only locally first-seen policy-rate versions that were available by the requested time. " +
        "TradingView decision-date bars are never treated as intraday publication timestamps; this is macro context, not a trading trigger.",
      inputSchema: {
        currencies: z.array(z.enum(["USD", "EUR", "JPY", "GBP", "AUD", "NZD", "CAD", "CHF"]).optional()).min(1).max(8).optional(),
        as_of: CANONICAL_ISO_TIMESTAMP_SCHEMA.optional().describe("Point-in-time cutoff. Omit for the current time."),
      },
    },
    async ({ currencies, as_of }) => {
      try {
        if (!policyRateHistory) throw new Error("policy-rate first-seen history is not configured");
        return jsonResult(await getPolicyRateContext({
          provider: policyRateHistory,
          currencies: (currencies ?? ["USD", "EUR", "JPY", "GBP", "AUD", "NZD", "CAD", "CHF"]) as PolicyRateCurrency[],
          asOf: as_of === undefined ? new Date() : new Date(as_of),
        }));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "get_exploratory_policy_rate_history",
    {
      description:
        "Read separately stored official revised policy-rate history for exploratory research only. " +
        "It never asserts historical availability and must not be used as prospective or out-of-sample carry evidence.",
      inputSchema: {
        currencies: z.array(z.enum(["USD", "EUR", "JPY", "GBP", "AUD", "NZD", "CAD", "CHF"]).optional()).min(1).max(8).optional(),
      },
    },
    async ({ currencies }) => {
      try {
        if (!policyRateOfficialHistory) throw new Error("official policy-rate revised history is not configured");
        return jsonResult(await getOfficialPolicyRateHistoryContext({
          provider: policyRateOfficialHistory,
          currencies: (currencies ?? ["USD", "EUR", "JPY", "GBP", "AUD", "NZD", "CAD", "CHF"]) as PolicyRateCurrency[],
          sourceCoverage: await policyRateOfficialHistory.coverage(),
        }));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "carry_panel_preflight",
    {
      description:
        "Check whether locally first-seen policy-rate evidence can support a fixed carry panel before any return study runs. " +
        "It uses only first-seen, available-at policy rates, counts non-overlapping business-day anchors, and returns not_evaluable instead of inventing history.",
      inputSchema: {
        pairs: z.array(z.object({
          pair_id: z.string().regex(/^[A-Z0-9:_./-]{3,48}$/),
          base_currency: z.enum(["USD", "EUR", "JPY", "GBP", "AUD", "NZD", "CAD", "CHF"]),
          quote_currency: z.enum(["USD", "EUR", "JPY", "GBP", "AUD", "NZD", "CAD", "CHF"]),
        })).min(1).max(28),
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        horizon_business_days: z.number().int().min(1).max(260).default(20),
        oos_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        minimum_observations: z.number().int().min(1).max(10_000).default(60),
        as_of: CANONICAL_ISO_TIMESTAMP_SCHEMA.optional(),
        price_evidence: z.array(z.object({
          pair_id: z.string().regex(/^[A-Z0-9:_./-]{3,48}$/),
          chart_index: z.number().int().min(0),
          expected_symbol: SYMBOL_SCHEMA,
          count: z.number().int().min(100).max(5_000).default(1_000),
        })).min(1).max(28).optional(),
        fixed_regime: z.object({
          directional: z.enum(["trend_up", "trend_down", "range", "transition"]),
          volatility: z.enum(["low", "normal", "high"]).nullable().default(null),
          trend_lookback: z.number().int().min(2).max(500).default(20),
          atr_lookback: z.number().int().min(2).max(250).default(14),
          volatility_baseline_lookback: z.number().int().min(5).max(1000).default(50),
          trend_efficiency_threshold: z.number().min(0).max(1).default(0.6),
          range_efficiency_threshold: z.number().min(0).max(1).default(0.25),
          directional_move_atr_threshold: z.number().gt(0).max(100).default(2),
          high_volatility_ratio: z.number().gt(1).max(100).default(1.5),
          low_volatility_ratio: z.number().gt(0).lt(1).default(0.75),
        }).optional(),
      },
    },
    async ({ pairs, from, to, horizon_business_days, oos_from, minimum_observations, as_of, price_evidence, fixed_regime }) => chartOperations.run(async () => {
      try {
        if (!policyRateHistory) throw new Error("policy-rate first-seen history is not configured");
        const cutoff = as_of === undefined ? new Date() : new Date(as_of);
        const currencies = [...new Set(pairs.flatMap((pair) => [pair.base_currency, pair.quote_currency]))] as PolicyRateCurrency[];
        const context = await getPolicyRateContext({ provider: policyRateHistory, currencies, asOf: cutoff });
        if (to > cutoff.toISOString().slice(0, 10)) throw new Error("to must not be after as_of");
        if ((price_evidence === undefined) !== (fixed_regime === undefined)) throw new Error("price_evidence and fixed_regime must be supplied together");
        let priceEvidence;
        if (price_evidence !== undefined && fixed_regime !== undefined) {
          if (new Set(price_evidence.map((item) => item.pair_id)).size !== price_evidence.length) throw new Error("price_evidence pair_id values must be unique");
          if (price_evidence.length !== pairs.length || price_evidence.some((item) => !pairs.some((pair) => pair.pair_id === item.pair_id))) throw new Error("price_evidence must bind every requested pair exactly once");
          const replay = await tv.getReplayStatus();
          if (replay.started || replay.toolbarVisible) throw new Error("carry preflight is blocked while Bar Replay is active");
          const charts = await tv.getChartContext();
          priceEvidence = await Promise.all(price_evidence.map(async (item) => {
            const chart = charts.charts.find((candidate) => candidate.index === item.chart_index);
            if (!chart || chart.symbol.toUpperCase() !== item.expected_symbol.toUpperCase() || normalizeResolution(chart.resolution) !== "1D") throw new Error(`price evidence chart ${item.chart_index} must be bound to ${item.expected_symbol} on 1D`);
            const history = await tv.getOhlcv(item.count, item.chart_index);
            if (history.symbol.toUpperCase() !== item.expected_symbol.toUpperCase() || normalizeResolution(history.resolution) !== "1D") throw new Error(`price OHLC evidence does not match ${item.pair_id}`);
            const regimes = computeMarketRegimes({ bars: history.bars, symbol: history.symbol, timeframe: history.resolution,
              trendLookback: fixed_regime.trend_lookback, atrLookback: fixed_regime.atr_lookback, volatilityBaselineLookback: fixed_regime.volatility_baseline_lookback,
              trendEfficiencyThreshold: fixed_regime.trend_efficiency_threshold, rangeEfficiencyThreshold: fixed_regime.range_efficiency_threshold,
              directionalMoveAtrThreshold: fixed_regime.directional_move_atr_threshold, highVolatilityRatio: fixed_regime.high_volatility_ratio, lowVolatilityRatio: fixed_regime.low_volatility_ratio,
              minimumClassifiedBars: 1, observationLimit: MAX_MARKET_REGIME_OBSERVATIONS });
            return { pair_id: item.pair_id, symbol: history.symbol, timeframe: history.resolution, closed_bars: history.bars.filter((bar) => bar.forming !== true).length, classified_bars: regimes.sample.classifiedBars, from: history.bars.find((bar) => bar.forming !== true)?.timeIso.slice(0, 10) ?? null, to: [...history.bars].reverse().find((bar) => bar.forming !== true)?.timeIso.slice(0, 10) ?? null, regime_dates: regimes.observations.map((row) => ({ date: row.timeIso.slice(0, 10), directional: row.directionalRegime, volatility: row.volatilityRegime })) };
          }));
        }
        return jsonResult(carryPanelPreflight({
          asOf: context.as_of,
          rates: context.rates,
          pairs,
          from,
          to,
          horizonBusinessDays: horizon_business_days,
          oosFrom: oos_from ?? null,
          minimumObservations: minimum_observations,
          priceEvidence,
          regime: fixed_regime === undefined ? undefined : { directional: fixed_regime.directional, volatility: fixed_regime.volatility },
        }));
      } catch (err) {
        return errorResult(err);
      }
    }),
  );

  server.registerTool(
    "measure_carry_panel_dependence",
    {
      description:
        "Measure actual pairwise return correlation and block-bootstrap design effect for a fixed daily FX panel before a carry primary test. " +
        "It temporarily switches the requested chart for each pair, loads only the requested history, and restores it after every pair. " +
        "This measures price-panel dependence only; it does not invent policy-rate vintages or run a carry-return study.",
      inputSchema: {
        pairs: z.array(z.object({
          pair_id: z.string().regex(/^[A-Z0-9:_./-]{3,48}$/),
          chart_index: z.number().int().min(0),
          expected_symbol: SYMBOL_SCHEMA,
          return_sign: z.union([z.literal(1), z.literal(-1)]).default(1),
          base_currency: z.enum(["USD", "EUR", "JPY", "GBP", "AUD", "NZD", "CAD", "CHF"]).optional(),
          quote_currency: z.enum(["USD", "EUR", "JPY", "GBP", "AUD", "NZD", "CAD", "CHF"]).optional(),
        })).min(2).max(28),
        count: z.number().int().min(200).max(5_000).default(2_000),
        horizon_business_days: z.number().int().min(1).max(260).default(20),
        block_length_anchors: z.number().int().min(1).max(52).default(3),
        iterations: z.number().int().min(100).max(10_000).default(2_000),
        seed: z.string().min(1).max(128),
        use_exploratory_official_rate_signs: z.boolean().default(false),
        confirm: z.boolean().default(false),
      },
    },
    async ({ pairs, count, horizon_business_days, block_length_anchors, iterations, seed, use_exploratory_official_rate_signs, confirm }) => chartOperations.run(async () => {
      try {
        if (new Set(pairs.map((pair) => pair.pair_id)).size !== pairs.length) throw new Error("pair_id values must be unique");
        if (use_exploratory_official_rate_signs && pairs.some((pair) => pair.base_currency === undefined || pair.quote_currency === undefined || pair.base_currency === pair.quote_currency)) throw new Error("exploratory official rate signs require distinct base_currency and quote_currency for every pair");
        if (!confirm) return jsonResult({ dry_run: true, changed: false, required_timeframe: "1D", sign_source: use_exploratory_official_rate_signs ? "exploratory_official_revised_history" : "fixed_input", requested_pairs: pairs.map((pair) => ({ pair_id: pair.pair_id, chart_index: pair.chart_index, expected_symbol: pair.expected_symbol, return_sign: pair.return_sign, base_currency: pair.base_currency ?? null, quote_currency: pair.quote_currency ?? null })), count, horizon_business_days, block_length_anchors, iterations });
        const replay = await tv.getReplayStatus();
        if (replay.started || replay.toolbarVisible) throw new Error("carry panel dependence is blocked while Bar Replay is active");
        const series = [] as Array<{ pair_id: string; return_sign: 1 | -1; return_sign_by_date?: Record<string, 1 | -1>; bars: Array<{ timeIso: string; close: number; forming?: boolean }> }>;
        const historyLoads: Array<{ pair_id: string } & Omit<Awaited<ReturnType<typeof loadRequiredHistory>>, "history">> = [];
        for (const pair of pairs) {
          const transaction = await withTemporaryChartState(tv, pair.chart_index, { symbol: pair.expected_symbol, resolution: "1D" }, async () => {
            const loaded = await loadRequiredHistory(tv, pair.chart_index, count);
            const { history } = loaded;
            if (history.symbol.toUpperCase() !== pair.expected_symbol.toUpperCase() || normalizeResolution(history.resolution) !== "1D") throw new Error(`price history does not match ${pair.pair_id}`);
            return loaded;
          });
          if (!transaction.restored) throw new Error(`chart ${pair.chart_index} could not be restored after ${pair.pair_id}: ${transaction.restoreError instanceof Error ? transaction.restoreError.message : String(transaction.restoreError)}`);
          if (transaction.operationError !== null) throw transaction.operationError;
          if (transaction.value === null) throw new Error(`price history collection returned no value for ${pair.pair_id}`);
          series.push({ pair_id: pair.pair_id, return_sign: pair.return_sign, bars: transaction.value.history.bars });
          historyLoads.push({ pair_id: pair.pair_id, coverage: transaction.value.coverage, historyLoad: transaction.value.historyLoad });
        }
        let exploratorySigns: ReturnType<typeof buildExploratoryCarrySigns> | null = null;
        if (use_exploratory_official_rate_signs) {
          if (!policyRateOfficialHistory) throw new Error("official policy-rate revised history is not configured");
          const pairsWithCurrencies = pairs.map((pair) => ({ pair_id: pair.pair_id, base_currency: pair.base_currency!, quote_currency: pair.quote_currency! }));
          const currencies = [...new Set(pairsWithCurrencies.flatMap((pair) => [pair.base_currency, pair.quote_currency]))] as PolicyRateCurrency[];
          const histories = Object.fromEntries(await Promise.all(currencies.map(async (currency) => [currency, await policyRateOfficialHistory.getRevisedSeries(currency)]))) as Record<PolicyRateCurrency, Awaited<ReturnType<OfficialPolicyRateHistoryStore["getRevisedSeries"]>>>;
          const dates = [...new Set(
            series.flatMap((item) => item.bars.filter((bar) => bar.forming !== true).map((bar) => bar.timeIso.slice(0, 10))),
          )].sort();
          exploratorySigns = buildExploratoryCarrySigns({ pairs: pairsWithCurrencies, dates, histories });
          for (const item of series) item.return_sign_by_date = exploratorySigns.signs[item.pair_id];
        }
        const qualityIssues = historyLoads.some((load) => !load.coverage.sufficient) ? ["price_history_request_unmet"] : [];
        let result: ReturnType<typeof measureCarryPanelDependence> | null = null;
        let calculationError: string | null = null;
        try {
          result = measureCarryPanelDependence({ series, horizonBusinessDays: horizon_business_days, blockLengthAnchors: block_length_anchors, iterations, seed });
        } catch (err) {
          // Collection and restoration succeeded; keep their evidence even if statistics cannot be computed.
          calculationError = redactSecrets(err instanceof Error ? err.message : String(err));
          qualityIssues.push("carry_dependence_not_evaluable");
        }
        return jsonResult({ dry_run: false, changed: true, status: qualityIssues.length > 0 ? "partial" : "complete",
          history_loads: historyLoads, quality_issues: qualityIssues,
          ...(calculationError === null ? {} : { calculation_error: calculationError }),
          sign_source: exploratorySigns === null ? "fixed_input" : exploratorySigns.evidence_tier, exploratory_signs: exploratorySigns === null ? null : { point_in_time_status: exploratorySigns.point_in_time_status, unavailable_dates_by_pair: exploratorySigns.unavailable_dates_by_pair }, result });
      } catch (err) {
        return errorResult(err);
      }
    }),
  );

  server.registerTool(
    "get_oanda_flow_collection_readiness",
    {
      description:
        "Read whether the local OANDA retail-flow collector is configured, without making a network request or exposing credentials. " +
        "The source is limited to OANDA-client order and position percentages, not market-wide order flow.",
      inputSchema: {},
    },
    async () => jsonResult({
      status: oandaFlowTokenConfigured() ? "ready" : "blocked",
      token_configured: oandaFlowTokenConfigured(),
      supported_instruments: OANDA_FLOW_INSTRUMENTS,
      evidence_tier: "broker_retail_sentiment_history",
      history_policy: "returned_history_exploratory_only_until_observed_first_seen",
      limitations: ["OANDA-client percentage distributions, not market-wide order-book depth or aggressor-side flow."],
    }),
  );

  server.registerTool(
    "get_carry_core_primary_readiness",
    {
      description:
        "Read the frozen carry_core_primary_v1 collection readiness without switching a chart. " +
        "It combines first-seen policy rates with complete collection heartbeats, rounds the evidence start onto the frozen 20-business-day anchor grid, and reports current heartbeat-gap status.",
      inputSchema: { as_of: CANONICAL_ISO_TIMESTAMP_SCHEMA.optional() },
    },
    async ({ as_of }) => {
      try {
        if (!policyRateHistory || !policyRateHeartbeats) throw new Error("policy-rate first-seen history or collection heartbeats are not configured");
        const cutoff = as_of === undefined ? new Date() : new Date(as_of);
        const currencies = [...new Set(CARRY_CORE_PRIMARY_PAIRS.flatMap((pair) => [pair.base_currency, pair.quote_currency]))] as PolicyRateCurrency[];
        const policyRateVersions = Object.fromEntries(await Promise.all(currencies.map(async (currency) => [currency, await policyRateHistory.getVersionsAsOf(currency, cutoff)]))) as Partial<Record<PolicyRateCurrency, Awaited<ReturnType<PolicyRateFirstSeenStore["getVersionsAsOf"]>>>>;
        return jsonResult(getCarryCorePrimaryReadiness({
          asOf: cutoff.toISOString(),
          policyRateVersions,
          collectionHeartbeats: await policyRateHeartbeats.getRunsAsOf(cutoff),
        }));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "run_carry_core_primary_test",
    {
      description:
        "Run the frozen carry_core_primary_v1 specification on the five-pair core FX panel. " +
        "It uses only locally first-seen policy-rate versions that were available by each anchor-date close, fits pair fixed effects, and refits the regression in anchor-date moving-block bootstrap samples. " +
        "It returns not_evaluable until the pre-registered first-seen history has at least 60 complete anchor-date clusters.",
      inputSchema: {
        chart_index: z.number().int().min(0),
        count: z.number().int().min(500).max(5_000).default(5_000),
        as_of: CANONICAL_ISO_TIMESTAMP_SCHEMA.optional(),
        confirm: z.boolean().default(false),
      },
    },
    async ({ chart_index, count, as_of, confirm }) => chartOperations.run(async () => {
      try {
        if (!policyRateHistory) throw new Error("policy-rate first-seen history is not configured");
        const cutoff = as_of === undefined ? new Date() : new Date(as_of);
        if (!confirm) return jsonResult({
          dry_run: true,
          changed: false,
          contract: CARRY_CORE_PRIMARY_TEST_V1,
          chart_index,
          count,
          pairs: CARRY_CORE_PRIMARY_PAIRS,
          required_timeframe: "1D",
        });
        if (!policyRateHeartbeats) throw new Error("policy-rate collection heartbeats are not configured");
        const replay = await tv.getReplayStatus();
        if (replay.started || replay.toolbarVisible) throw new Error("carry primary test is blocked while Bar Replay is active");
        const pairs = [] as Array<{ pair_id: string; base_currency: PolicyRateCurrency; quote_currency: PolicyRateCurrency; bars: Array<{ timeIso: string; close: number; forming?: boolean }> }>;
        const historyLoads: Array<{ pair_id: string } & Omit<Awaited<ReturnType<typeof loadRequiredHistory>>, "history">> = [];
        for (const definition of CARRY_CORE_PRIMARY_PAIRS) {
          const transaction = await withTemporaryChartState(tv, chart_index, { symbol: definition.expected_symbol, resolution: "1D" }, async () => {
            const loaded = await loadRequiredHistory(tv, chart_index, count);
            const { history } = loaded;
            if (history.symbol.toUpperCase() !== definition.expected_symbol || normalizeResolution(history.resolution) !== "1D") throw new Error(`price history does not match ${definition.pair_id}`);
            return loaded;
          });
          if (!transaction.restored) throw new Error(`chart ${chart_index} could not be restored after ${definition.pair_id}: ${transaction.restoreError instanceof Error ? transaction.restoreError.message : String(transaction.restoreError)}`);
          if (transaction.operationError !== null) throw transaction.operationError;
          if (transaction.value === null) throw new Error(`price history collection returned no value for ${definition.pair_id}`);
          pairs.push({ pair_id: definition.pair_id, base_currency: definition.base_currency, quote_currency: definition.quote_currency, bars: transaction.value.history.bars });
          historyLoads.push({ pair_id: definition.pair_id, coverage: transaction.value.coverage, historyLoad: transaction.value.historyLoad });
        }
        const currencies = [...new Set(CARRY_CORE_PRIMARY_PAIRS.flatMap((pair) => [pair.base_currency, pair.quote_currency]))] as PolicyRateCurrency[];
        const policyRateVersions = Object.fromEntries(await Promise.all(currencies.map(async (currency) => [currency, await policyRateHistory.getVersionsAsOf(currency, cutoff)]))) as Partial<Record<PolicyRateCurrency, Awaited<ReturnType<PolicyRateFirstSeenStore["getVersionsAsOf"]>>>>;
        const result = runCarryPanelPrimaryTest({
          pairs,
          policyRateVersions,
          collectionHeartbeats: await policyRateHeartbeats.getRunsAsOf(cutoff),
          from: CARRY_CORE_PRIMARY_TEST_V1.sample_start,
          to: cutoff.toISOString().slice(0, 10),
          seed: `${CARRY_CORE_PRIMARY_TEST_V1.id}:${cutoff.toISOString()}`,
        });
        const historyIssues = historyLoads.some((load) => !load.coverage.sufficient) ? ["price_history_request_unmet"] : [];
        return jsonResult({ ...result, history_loads: historyLoads,
          ...(historyIssues.length > 0 ? { status: "not_evaluable", model: null, bootstrap: null } : {}),
          quality_issues: [...result.quality_issues, ...historyIssues],
        });
      } catch (err) {
        return errorResult(err);
      }
    }),
  );

  server.registerTool(
    "estimate_carry_panel_effective_sample",
    {
      description:
        "Estimate the precision-equivalent sample size of an already fixed carry panel before its primary test. " +
        "It resamples whole anchor-date cross-sections in circular moving blocks, preserving same-date pair dependence and serial dependence. " +
        "It is a planning diagnostic only, never an adoption rule or a return-study runner.",
      inputSchema: {
        observations: z.array(z.object({
          anchor_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          pair_id: z.string().regex(/^[A-Z0-9:_./-]{3,48}$/),
          carry_return: z.number().finite(),
        })).min(12).max(10_000),
        block_length_anchors: z.number().int().min(1).max(52).default(3),
        iterations: z.number().int().min(100).max(10_000).default(2_000),
        seed: z.string().min(1).max(128),
      },
    },
    async ({ observations, block_length_anchors, iterations, seed }) => {
      try {
        return jsonResult(estimateCarryPanelEffectiveSample({
          observations,
          blockLengthAnchors: block_length_anchors,
          iterations,
          seed,
        }));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "get_cme_gold_open_interest",
    {
      description:
        "Get CME's Daily Bulletin aggregate open interest for COMEX Gold futures (TOTAL GC FUT). " +
        "This is an exchange-wide all-listed-month total, independent from TradingView chart indicators. " +
        "The observation is appended to the local first-seen history so a later analysis can distinguish " +
        "what was initially published from a final revision. It never changes a chart, Pine script, alert, or order.",
      inputSchema: {},
    },
    async () => {
      try {
        if (!cmeGoldOpenInterest) throw new Error("CME Daily Bulletin provider is not configured");
        const latest = await cmeGoldOpenInterest.getLatestGoldOpenInterest();
        let firstSeen: unknown = null;
        if (futuresOpenInterestHistory) {
          const result = await futuresOpenInterestHistory.observeMany([{
            futures_symbol: "COMEX_DL:GC1!",
            scope: "all_months_aggregated",
            observation_date: latest.observation_date,
            open_interest: latest.open_interest,
            source: latest.source,
            source_detail: latest.source_detail,
            report_status: latest.report_status,
            observed_at: latest.observed_at,
          }]);
          firstSeen = { recorded: result.recorded.length, unchanged: result.unchanged, revisions: result.revisions };
        }
        return jsonResult({ ...latest, first_seen: firstSeen });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "get_futures_flow_context",
    {
      description:
        "Combine one exact TradingView CME/COMEX/CBOT/NYMEX continuous-futures daily chart with delayed CFTC COT " +
        "positioning, trailing volume z-scores, daily Open Interest (OI) 4-quadrant analysis, " +
        "and contract roll anomaly detection. This is a market-participation proxy, " +
        "not realtime institutional order flow, and it never changes the chart.",
      inputSchema: {
        target_symbol: SYMBOL_SCHEMA.describe("Supported spot target mapped to 6E, 6J, 6B, 6A, 6C, 6S, 6N, ES, NQ, YM, GC, SI, CL"),
        futures_chart_index: z.number().int().min(0),
        expected_futures_symbol: SYMBOL_SCHEMA.describe("Exact continuous futures symbol required by the fixed mapping"),
        count: z.number().int().min(100).max(5000).optional()
          .describe("Most recent loaded daily futures bars to inspect. Default: 1000"),
        volume_lookback: z.number().int().min(5).max(250).optional()
          .describe("Prior bars used for volume mean and z-score. Current bar is excluded. Default: 20"),
        elevated_volume_z_score: z.number().finite().gt(0).max(10).optional()
          .describe("Absolute z-score threshold for elevated/subdued participation. Default: 1.5"),
        minimum_observations: z.number().int().min(1).max(5000).optional()
          .describe("Minimum normalized daily observations. Default: 20"),
        observation_limit: z.number().int().min(0).max(500).optional()
          .describe("Maximum recent normalized observations returned. Default: 20"),
        cot_weeks: z.number().int().min(1).max(52).optional()
          .describe("Recent delayed CFTC observations to include. Default: 2"),
        roll_anomaly_threshold: z.number().finite().gt(0).max(1.0).optional()
          .describe("Daily Open Interest change ratio threshold for contract roll anomaly detection. Default: 0.20 (20%)"),
        open_interest_data: z.array(z.object({
          time: z.union([z.string(), z.number()]),
          openInterest: z.number().finite().min(0),
        })).optional().describe("Caller-supplied daily Open Interest observations (time ISO/epoch, openInterest value)"),
        open_interest_scope: z.enum(["front_month", "all_months_aggregated"]).optional()
          .describe("Required with caller-supplied OI or an explicitly named OI study, and rejected without either; keeps front-month and all-months data separate"),
        open_interest_study_id: z.string().regex(/^[\w$]{1,64}$/).optional()
          .describe("Read daily OI from this on-chart study instead of the official Open Interest study, e.g. an aggregated all-months OI indicator"),
        open_interest_plot_title: z.string().min(1).max(120).optional()
          .describe("Plot title or id carrying open interest on open_interest_study_id"),
        open_interest_provider: z.enum(["chart", "cme_daily_bulletin"]).optional()
          .describe("Daily OI source. Default chart reads a bound TradingView study; cme_daily_bulletin uses only locally first-seen official GC totals and is supported for XAUUSD."),
        as_of: CANONICAL_ISO_TIMESTAMP_SCHEMA.optional()
          .describe("Point-in-time cutoff for locally first-seen CME Daily Bulletin OI. Supported only with open_interest_provider: cme_daily_bulletin; omit for the latest locally observed CME version."),
      },
    },
    async ({ target_symbol, futures_chart_index, expected_futures_symbol, count, volume_lookback,
      elevated_volume_z_score, minimum_observations, observation_limit, cot_weeks, roll_anomaly_threshold,
      open_interest_data, open_interest_scope, open_interest_study_id, open_interest_plot_title, open_interest_provider, as_of }) => chartOperations.run(async () => {
      try {
        const openInterestProvider = open_interest_provider ?? "chart";
        if (as_of !== undefined && openInterestProvider !== "cme_daily_bulletin") {
          throw new Error("as_of is supported only with open_interest_provider cme_daily_bulletin");
        }
        if (open_interest_plot_title !== undefined && open_interest_study_id === undefined) {
          throw new Error("open_interest_plot_title requires open_interest_study_id");
        }
        if (openInterestProvider === "cme_daily_bulletin" &&
            (open_interest_data !== undefined || open_interest_study_id !== undefined || open_interest_scope !== undefined)) {
          throw new Error("cme_daily_bulletin OI provider cannot be combined with caller or chart OI inputs");
        }
        if ((open_interest_data !== undefined || open_interest_study_id !== undefined) && open_interest_scope === undefined) {
          throw new Error("open_interest_scope is required with caller-supplied OI or an explicitly named OI study");
        }
        // Automatic detection only ever matches the official Open Interest study, which is front
        // month. Honouring a caller-declared scope here would let front-month values be filed as
        // aggregated, the very mixing the required scope above exists to prevent. A study that is
        // aggregated despite carrying the official name must be named explicitly instead.
        if (open_interest_data === undefined && open_interest_study_id === undefined && open_interest_scope !== undefined) {
          throw new Error("open_interest_scope must not be set without open_interest_data or open_interest_study_id: " +
            "automatic detection reads the official front-month Open Interest study");
        }
        const mapping = futuresFlowMapping(target_symbol);
        if (!mapping) throw new Error(`futures flow mapping is unavailable for ${JSON.stringify(target_symbol)}`);
        if (!mapping.allowedFuturesSymbols.includes(expected_futures_symbol.toUpperCase())) {
          throw new Error(`expected one of ${mapping.allowedFuturesSymbols.join(", ")} for ${mapping.targetSymbol}`);
        }
        const context = await tv.getChartContext();
        const chart = context.charts.find((item) => item.index === futures_chart_index);
        if (!chart) throw new Error(`futures chart ${futures_chart_index} not found`);
        if (chart.symbol.toUpperCase() !== expected_futures_symbol.toUpperCase() ||
            normalizeResolution(chart.resolution) !== "1D") {
          throw new Error("futures chart does not match the expected symbol and daily timeframe");
        }
        const replay = await tv.getReplayStatus();
        if (replay.started || replay.toolbarVisible) {
          throw new Error("futures flow context is blocked while Bar Replay is active");
        }
        const requestedBars = count ?? 1000;
        const history = await tv.getOhlcv(requestedBars, futures_chart_index);
        if (history.symbol.toUpperCase() !== expected_futures_symbol.toUpperCase() ||
            normalizeResolution(history.resolution) !== "1D") {
          throw new Error("futures OHLCV evidence does not match the bound chart");
        }

        // The official total must be selected explicitly. It is sparse until first-seen collection has
        // run for multiple sessions, and silently falling back to a front-month chart indicator would
        // turn an all-month exchange aggregate into a different measurement without telling the caller.
        let autoOiData: Array<{ time: string | number; openInterest: number }> | undefined = open_interest_data;
        let openInterestSource: "tradingview_chart_indicator" | "caller_supplied_open_interest_data" | "cme_daily_bulletin" | undefined =
          open_interest_data ? "caller_supplied_open_interest_data" : undefined;
        let resolvedOpenInterestScope = open_interest_scope ?? "front_month";
        if (openInterestProvider === "cme_daily_bulletin") {
          if (mapping.targetSymbol !== "OANDA:XAUUSD") {
            throw new Error("cme_daily_bulletin OI provider is currently supported only for OANDA:XAUUSD");
          }
          if (!futuresOpenInterestHistory) throw new Error("futures open interest first-seen history is not configured");
          const dates = history.bars.map((bar) => futuresSessionObservationDate(bar.timeIso));
          const official = await futuresOpenInterestHistory.getSeriesAsOf({
            futuresSymbol: "COMEX_DL:GC1!",
            scope: "all_months_aggregated",
            source: "cme_daily_bulletin",
            sourceDetail: "GC_FUT",
            asOf: as_of === undefined ? new Date() : new Date(as_of),
            from: dates.reduce((a, b) => a < b ? a : b),
            to: dates.reduce((a, b) => a > b ? a : b),
          });
          const officialByDate = new Map(official.map((item) => [item.observation_date, item.open_interest]));
          autoOiData = history.bars.flatMap((bar) => {
            const openInterest = officialByDate.get(futuresSessionObservationDate(bar.timeIso));
            return openInterest === undefined ? [] : [{ time: bar.timeIso, openInterest }];
          });
          openInterestSource = "cme_daily_bulletin";
          resolvedOpenInterestScope = "all_months_aggregated";
        }

        // An explicitly named study bypasses the strict official-name match, so an aggregated
        // all-months OI indicator can be used. Failures surface instead of degrading to
        // unavailable: the caller named this study, so silence would hide their mistake.
        if (!autoOiData && open_interest_study_id !== undefined) {
          const vals = await tv.getIndicatorValues({
            studyId: open_interest_study_id,
            count: requestedBars,
            chartIndex: futures_chart_index,
            plotTitles: open_interest_plot_title === undefined ? undefined : [open_interest_plot_title],
          });
          const studyVal = vals[0];
          if (!studyVal) throw new Error(`open interest study ${open_interest_study_id} returned no data`);
          const plot = open_interest_plot_title === undefined
            ? studyVal.plots.find((p) =>
              /^open\s*interest$/i.test(p.title?.trim() ?? "") ||
              /^(open_interest|openinterest|oi)$/i.test(p.id.trim()))
            : studyVal.plots[0];
          if (!plot) {
            throw new Error(
              `no open interest plot found on study ${open_interest_study_id}; ` +
              `pass open_interest_plot_title (available: ${studyVal.plots.map((p) => p.title).join(", ")})`,
            );
          }
          const titleKey = plot.title?.trim();
          const extracted = studyVal.bars.map((bar) => {
            const byTitle = titleKey === undefined || titleKey === "" ? undefined : bar.values[titleKey];
            return {
              time: bar.timeIso,
              openInterest: (byTitle === undefined ? bar.values[plot.id] : byTitle) as number,
            };
          }).filter((item) => typeof item.openInterest === "number" &&
            Number.isFinite(item.openInterest) && item.openInterest > 0);
          if (extracted.length === 0) {
            throw new Error(`open interest study ${open_interest_study_id} produced no positive values`);
          }
          autoOiData = extracted;
          openInterestSource = "tradingview_chart_indicator";
        }

        if (openInterestProvider === "chart" && !autoOiData && chart.studies?.length > 0) {
          // Strictly match official TradingView Open Interest study names
          const oiStudy = chart.studies.find((s) => /^open\s*interest(\s*\(oi\))?$/i.test(s.name.trim()));
          if (oiStudy) {
            try {
              const vals = await tv.getIndicatorValues({ studyId: oiStudy.id, count: requestedBars, chartIndex: futures_chart_index });
              const studyVal = vals[0];
              if (studyVal) {
                // Strictly match plot title or plot id for open interest (no fallback to arbitrary plot_0)
                const oiPlots = studyVal.plots.filter((p) =>
                  /^open\s*interest$/i.test(p.title?.trim() ?? "") ||
                  /^(open_interest|openinterest|oi)$/i.test(p.id.trim())
                );
                if (oiPlots.length > 0) {
                  const targetPlot = oiPlots[0];
                  // Bar values are keyed by the plot title when the study names its plot, and only
                  // fall back to the plot id for untitled plots. Reading the id alone yields
                  // undefined for the official Open Interest study and silently drops every row.
                  const titleKey = targetPlot.title?.trim();
                  const extracted = studyVal.bars.map((bar) => {
                    const byTitle = titleKey === undefined || titleKey === ""
                      ? undefined
                      : bar.values[titleKey];
                    return {
                      time: bar.timeIso,
                      openInterest: (byTitle === undefined ? bar.values[targetPlot.id] : byTitle) as number,
                    };
                  }).filter((item) => typeof item.openInterest === "number" && Number.isFinite(item.openInterest) && item.openInterest >= 0);

                  if (extracted.length > 0) {
                    autoOiData = extracted;
                    openInterestSource = "tradingview_chart_indicator";
                  }
                }
              }
            } catch {
              // Silently ignore indicator read failures and fall back to unavailable
            }
          }
        }

        const futures = computeFuturesFlowContext({
          bars: history.bars,
          targetSymbol: mapping.targetSymbol,
          futuresSymbol: expected_futures_symbol,
          timeframe: history.resolution,
          volumeLookback: volume_lookback ?? 20,
          elevatedVolumeZScore: elevated_volume_z_score ?? 1.5,
          minimumObservations: minimum_observations ?? 20,
          observationLimit: observation_limit ?? 20,
          openInterestData: autoOiData,
          openInterestSource,
          rollAnomalyThreshold: roll_anomaly_threshold,
        });
        // Full OI points feed collection only; they never reach the response.
        const { allOpenInterestObservations, ...futuresResponse } = futures;
        const observedAt = new Date().toISOString();
        // Open interest for a session is published after it closes and revised once, so a series
        // downloaded later is not what was visible at the time. Recording what we just read, and
        // when, is the only way a future study can ask what was known on a past date. Collection
        // can only ever run forward, and a read that fails must not fail the whole context call.
        let openInterestFirstSeen: unknown = null;
        if (openInterestSource === "cme_daily_bulletin") {
          openInterestFirstSeen = { recorded: 0, unchanged: 0, revisions: 0, skipped: 0, source: "already_first_seen_official_cme_series" };
        } else if (futuresOpenInterestHistory && futures.openInterest.status !== "unavailable") {
          try {
            const observations = allOpenInterestObservations.map((item) => ({
                  futures_symbol: expected_futures_symbol.toUpperCase(),
                  scope: resolvedOpenInterestScope,
                  observation_date: futuresSessionObservationDate(item.time),
                  open_interest: item.openInterest,
                  source: openInterestSource ?? "tradingview_chart_indicator",
                  source_detail: open_interest_study_id ?? null,
                  observed_at: observedAt,
                }));
            // Only bars already closed before now can have been observed.
            const usable = observations.filter((item) => item.observation_date <= observedAt.slice(0, 10));
            openInterestFirstSeen = usable.length === 0
              ? { recorded: 0, unchanged: 0, revisions: 0, skipped: observations.length }
              : await (async () => {
                const result = await futuresOpenInterestHistory.observeMany(usable.slice(-5000));
                return { recorded: result.recorded.length, unchanged: result.unchanged,
                  revisions: result.revisions, skipped: observations.length - usable.length };
              })();
          } catch (err) {
            openInterestFirstSeen = { recorded: 0, error: redactSecrets(err instanceof Error ? err.message : String(err)) };
          }
        }
        let cotEvidence;
        try {
          const data = await cot.getHistory(mapping.targetSymbol, cot_weeks ?? 2);
          const latest = data.observations[0];
          cotEvidence = {
            status: "partial" as const,
            source: "cftc_cot" as const,
            asOf: latest?.report_date ?? null,
            freshness: cotFreshness(latest?.report_date ?? null),
            pointInTimeStatus: data.positioning_features?.point_in_time_status ?? "blocked",
            data,
          };
        } catch (err) {
          cotEvidence = {
            status: "unavailable" as const,
            source: "cftc_cot" as const,
            asOf: null,
            freshness: null,
            pointInTimeStatus: "blocked" as const,
            error: redactSecrets(err instanceof Error ? err.message : String(err)),
          };
        }
        const qualityIssues = [...new Set([
          ...futures.qualityIssues,
          ...(futures.openInterest.status === "unavailable"
            ? ["daily_open_interest_provider_not_configured"]
            : []),
          ...(cotEvidence.status === "unavailable" ? ["cot_unavailable"] : []),
          ...(cotEvidence.status === "partial" ? ["cot_point_in_time_incomplete"] : []),
        ])];
        return jsonResult({
          ...futuresResponse,
          status: qualityIssues.length === 0 ? "complete" : "partial",
          observedAt,
          openInterestAsOf: openInterestProvider === "cme_daily_bulletin"
            ? { asOf: as_of ?? null, selection: as_of === undefined ? "latest_local_first_seen" : "local_first_seen_as_of" }
            : null,
          openInterestFirstSeen,
          cot: cotEvidence,
          source: {
            chartIndex: futures_chart_index,
            requestedBars,
            returnedBars: history.bars.length,
            from: history.bars[0]?.timeIso ?? null,
            to: history.bars.at(-1)?.timeIso ?? null,
          },
          qualityIssues,
          limitations: [
            "Continuous futures price and volume are participation proxies and can be affected by contract rolls.",
            "TradingView volume is not independently verified against the final CME Daily Bulletin.",
            // Stating that open interest is unavailable while returning quadrant labels from it
            // would contradict the same payload, so the wording follows the actual status.
            ...(futures.openInterest.status === "unavailable"
              ? ["Daily open interest is unavailable; price/OI quadrant labels are not inferred from COT weekly open interest."]
              : openInterestSource === "cme_daily_bulletin"
                ? [
                  "Daily open interest is the locally first-seen official CME Daily Bulletin GC aggregate; missing collection dates are not filled from chart data.",
                  ...(as_of === undefined
                    ? []
                    : ["as_of limits only CME Daily Bulletin OI vintage; COT remains the latest delayed response and must not be treated as the same point-in-time cutoff."]),
                ]
              : [
                "Daily open interest is read as-is from the bound source and is not independently verified against the final CME Daily Bulletin.",
                "Continuous-contract open interest declines as the front month approaches expiry, so unwinding and covering labels absorb roll mechanics that are not position liquidation.",
              ]),
            "COT is weekly delayed positioning with unavailable publication timestamps, not an intraday trigger.",
            "No result identifies institutions, aggressive buyers or sellers, order-book flow, fills, or profitability.",
          ],
        });
      } catch (err) {
        return errorResult(err);
      }
    }),
  );

  server.registerTool(
    "get_cot_crowding_unwind_overlay_template",
    {
      description:
        "Get the audited Pine overlay that renders a supplied COT crowding context and the chart's prior daily structure range. " +
        "COT values are explicit MCP inputs; the overlay does not fetch or infer CFTC data, orders, stops, or execution flow.",
      inputSchema: {},
    },
    async () => jsonResult({
      name: COT_CROWDING_UNWIND_OVERLAY_NAME,
      version: COT_CROWDING_UNWIND_OVERLAY_VERSION,
      source: COT_CROWDING_UNWIND_OVERLAY_SOURCE,
      inputContract: COT_CROWDING_UNWIND_OVERLAY_INPUTS,
      semantics: "crowded_position_unwind_proxy_not_observed_orders_or_stops",
      setup: [
        "Save this source with save_pine_script (dry-run, then confirm).",
        "Add the resulting pine_id once with add_pine_to_chart on a daily EURUSD or USDJPY chart.",
        "Set the COT inputs only from get_cot_crowding_unwind_context output, including report and local first-seen times.",
      ],
    }),
  );

  server.registerTool(
    "get_cot_crowding_unwind_context",
    {
      description:
        "Describe an exploratory COT crowded-position unwind proxy on a bound daily FX chart. " +
        "It combines leveraged-money three-year positioning percentiles with a prior-20-day price break; it never claims to observe orders, stops, institutions, or execution flow.",
      inputSchema: {
        chart_index: z.number().int().min(0).default(0),
        expected_symbol: z.enum(["OANDA:EURUSD", "OANDA:USDJPY"]),
        expected_timeframe: z.literal("1D"),
        count: z.number().int().min(21).max(500).default(100),
      },
    },
    async ({ chart_index, expected_symbol, expected_timeframe, count }) => chartOperations.run(async () => {
      try {
        const replay = await tv.getReplayStatus();
        if (replay.started || replay.toolbarVisible) throw new Error("COT crowding-unwind context is blocked while Bar Replay is active");
        const context = await tv.getChartContext();
        const chart = context.charts.find((candidate) => candidate.index === chart_index);
        if (!chart || chart.symbol.toUpperCase() !== expected_symbol || normalizeResolution(chart.resolution) !== expected_timeframe) {
          throw new Error("chart does not match the requested COT crowding-unwind binding");
        }
        const history = await tv.getOhlcv(count, chart_index);
        if (history.symbol.toUpperCase() !== expected_symbol || normalizeResolution(history.resolution) !== expected_timeframe) {
          throw new Error("COT crowding-unwind OHLC does not match the requested chart binding");
        }
        const cotHistory = await cot.getHistory(expected_symbol, 250);
        return jsonResult(computeCotCrowdingUnwindContext({ symbol: expected_symbol, timeframe: expected_timeframe, bars: history.bars, observations: cotHistory.observations }));
      } catch (err) {
        return errorResult(err);
      }
    }),
  );

  server.registerTool(
    "get_positioning_context",
    {
      description: "Get the latest or recent public CFTC COT positioning proxy for a supported FX or gold symbol. COT is weekly, delayed futures data, not a realtime order-flow signal.",
      inputSchema: {
        symbol: SYMBOL_SCHEMA.describe("Supported: OANDA:EURUSD, USDJPY, GBPJPY, GBPAUD, XAUUSD"),
        weeks: z.number().int().min(1).max(52).optional().describe("Number of weekly observations. Default: 1"),
      },
    },
    async ({ symbol, weeks }) => {
      try {
        const cotData = weeks !== undefined
          ? await cot.getHistory(symbol, weeks)
          : await cot.getLatest(symbol);
        const latest = "observations" in cotData ? cotData.observations[0] : cotData;
        const freshness = cotFreshness(latest.report_date);
        return jsonResult({
          schema_version: "1.1",
          status: "partial",
          as_of: latest.report_date,
          cot: cotData,
          freshness,
          limitations: [
            "COT is a weekly futures positioning report and is not realtime institutional flow.",
            typeof latest.available_at === "string"
              ? "available_at is the local first-seen timestamp, not an inferred CFTC publication time; coverage starts when collection begins."
              : "available_at is unavailable from this API response and must not be inferred from report_date.",
            latest.scheduled_available_at_basis === "cftc_standard_friday_1530_et_unverified"
              ? "scheduled_available_at is normal CFTC calendar metadata, not evidence that a historical report was public then; only available_at can support point-in-time research."
              : "scheduled_available_at is unavailable or based on a preserved official CFTC exception; it does not replace local first-seen evidence.",
          ],
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "reconcile_gold_open_interest",
    {
      description:
        "Reconcile CFTC Gold COT open interest with locally first-seen official CME Daily Bulletin TOTAL GC FUT open interest. " +
        "Only identical report/observation calendar dates are compared; missing dates are returned as quality evidence and are never nearest-date matched or filled.",
      inputSchema: {
        weeks: z.number().int().min(1).max(52).optional().describe("COT report weeks to inspect. Default: 12"),
        as_of: CANONICAL_ISO_TIMESTAMP_SCHEMA.optional()
          .describe("Point-in-time cutoff for the local CME first-seen history. Omit for the latest locally observed official values."),
      },
    },
    async ({ weeks, as_of }) => {
      try {
        if (!futuresOpenInterestHistory) throw new Error("futures open interest first-seen history is not configured");
        const cotHistory = await cot.getHistory("OANDA:XAUUSD", weeks ?? 12);
        const cotDates = cotHistory.observations
          .map((observation) => observation.report_date?.slice(0, 10))
          .filter((date): date is string => date !== undefined && date !== null);
        const official = await futuresOpenInterestHistory.getSeriesAsOf({
          futuresSymbol: "COMEX_DL:GC1!",
          scope: "all_months_aggregated",
          source: "cme_daily_bulletin",
          sourceDetail: "GC_FUT",
          asOf: as_of === undefined ? new Date() : new Date(as_of),
          ...(cotDates.length > 0 ? { from: cotDates.reduce((a, b) => a < b ? a : b), to: cotDates.reduce((a, b) => a > b ? a : b) } : {}),
        });
        const result = reconcileGoldOpenInterest(cotHistory.observations, official);
        return jsonResult({
          schema_version: "1.0",
          symbol: "OANDA:XAUUSD",
          cot_requested_weeks: weeks ?? 12,
          cme_series: { futures_symbol: "COMEX_DL:GC1!", scope: "all_months_aggregated", source: "cme_daily_bulletin", source_detail: "GC_FUT" },
          as_of: as_of ?? null,
          ...result,
          limitations: [
            "COT is a delayed weekly futures report; CME Daily Bulletin OI is a daily exchange total.",
            "Only exact same-date observations are compared. Missing dates are not forward-filled, backfilled, or nearest-date matched.",
            "CME values are local first-seen records and may be preliminary or later revised after collection.",
          ],
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "compute_correlation_regimes",
    {
      description: "Classify rolling return correlation between two explicitly bound layout charts. Closed bars must share an exact UTC timestamp; missing bars are never forward-filled. This is descriptive evidence, not a trading signal.",
      inputSchema: {
        primary_chart_index: z.number().int().min(0),
        reference_chart_index: z.number().int().min(0),
        expected_primary_symbol: SYMBOL_SCHEMA,
        expected_reference_symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.string().regex(/^(?:[1-9]\d*|[1-9]\d*[SDWM]|[SDWM])$/i),
        count: z.number().int().min(20).max(5000).optional(),
        window: z.number().int().min(2).max(500).optional(),
        strong_threshold: z.number().finite().gt(0).max(1).optional(),
        neutral_threshold: z.number().finite().min(0).lt(1).optional(),
      },
    },
    async ({ primary_chart_index, reference_chart_index, expected_primary_symbol, expected_reference_symbol,
      expected_timeframe, count, window, strong_threshold, neutral_threshold }) => chartOperations.run(async () => {
      try {
        if (primary_chart_index === reference_chart_index) throw new Error("primary and reference chart indexes must differ");
        const context = await tv.getChartContext();
        const primaryChart = context.charts.find((chart) => chart.index === primary_chart_index);
        const referenceChart = context.charts.find((chart) => chart.index === reference_chart_index);
        if (!primaryChart || !referenceChart) throw new Error("requested correlation charts are not present in the layout");
        if (primaryChart.symbol.toUpperCase() !== expected_primary_symbol.toUpperCase() ||
            referenceChart.symbol.toUpperCase() !== expected_reference_symbol.toUpperCase() ||
            normalizeResolution(primaryChart.resolution) !== normalizeResolution(expected_timeframe) ||
            normalizeResolution(referenceChart.resolution) !== normalizeResolution(expected_timeframe)) {
          throw new Error("correlation chart binding does not match the requested symbols and timeframe");
        }
        const [primary, reference] = await Promise.all([
          tv.getOhlcv(count ?? 1000, primary_chart_index), tv.getOhlcv(count ?? 1000, reference_chart_index),
        ]);
        if (primary.symbol.toUpperCase() !== expected_primary_symbol.toUpperCase() ||
            reference.symbol.toUpperCase() !== expected_reference_symbol.toUpperCase() ||
            normalizeResolution(primary.resolution) !== normalizeResolution(expected_timeframe) ||
            normalizeResolution(reference.resolution) !== normalizeResolution(expected_timeframe)) {
          throw new Error("correlation OHLC evidence does not match the bound charts");
        }
        const result = computeCorrelationRegimes({ primaryBars: primary.bars, referenceBars: reference.bars, timeframe: primary.resolution,
          window: window ?? 20, strongThreshold: strong_threshold ?? 0.7, neutralThreshold: neutral_threshold ?? 0.2 });
        return jsonResult({ schemaVersion: "1.0", status: result.qualityIssues.length === 0 ? "complete" : "partial",
          primary: { chartIndex: primary_chart_index, symbol: primary.symbol }, reference: { chartIndex: reference_chart_index, symbol: reference.symbol },
          timeframe: primary.resolution, window: window ?? 20, strongThreshold: strong_threshold ?? 0.7,
          neutralThreshold: neutral_threshold ?? 0.2, ...result,
          limitations: ["Correlation is calculated only from exact-time-aligned closed-bar returns.", "It is descriptive and does not imply a causal or stable relationship."], });
      } catch (err) { return errorResult(err); }
    }),
  );

  const readCrossAssetShockEvidence = async (input: {
    targetChartIndex: number;
    auxiliaryChartIndex: number;
    expectedTargetSymbol: "OANDA:EURUSD" | "OANDA:USDJPY";
    expectedTimeframe: "5" | "15";
    count: number;
    loadMoreBars: number;
  }) => {
    if (input.targetChartIndex === input.auxiliaryChartIndex) throw new Error("cross-asset shock target and auxiliary chart indexes must differ");
    const replay = await tv.getReplayStatus();
    if (replay.started || replay.toolbarVisible) throw new Error("cross-asset shock evidence collection is blocked while Bar Replay is active");
    const context = await tv.getChartContext();
    const targetChart = context.charts.find((chart) => chart.index === input.targetChartIndex);
    const auxiliaryChart = context.charts.find((chart) => chart.index === input.auxiliaryChartIndex);
    if (!targetChart || !auxiliaryChart) throw new Error("cross-asset shock requested chart is not present in the layout");
    if (targetChart.symbol.toUpperCase() !== input.expectedTargetSymbol || normalizeResolution(targetChart.resolution) !== input.expectedTimeframe) {
      throw new Error("cross-asset shock target chart does not match the requested binding");
    }
    const loadHistory = async (chartIndex: number) => {
      const loaded = await loadAdditionalHistory(tv, input.loadMoreBars, chartIndex);
      const calls = loaded.loads;
      return {
        requested_additional_bars: input.loadMoreBars,
        calls,
        added: loaded.addedBars,
        bars_before: calls[0]?.barsBefore ?? null,
        bars_after: calls.at(-1)?.barsAfter ?? null,
        more_available: calls.at(-1)?.moreAvailable ?? null,
        attempts: calls.length,
        stop_reason: loaded.stopReason,
        requested_count_reached: loaded.requestedCountReached,
      };
    };
    const historyLoadResults: Partial<Record<CrossAssetShockRole, Awaited<ReturnType<typeof loadHistory>>>> = {};
    if (input.loadMoreBars > 0) {
      historyLoadResults.target_fx = await loadHistory(input.targetChartIndex);
    }
    const target = await tv.getOhlcv(input.count, input.targetChartIndex);
    if (target.symbol.toUpperCase() !== input.expectedTargetSymbol || normalizeResolution(target.resolution) !== input.expectedTimeframe) {
      throw new Error("cross-asset shock target OHLC does not match the requested chart binding");
    }
    const contextSymbols = [
      { role: "dxy" as const, symbol: "TVC:DXY" },
      { role: "us_yield" as const, symbol: "TVC:US10Y" },
      { role: "xauusd" as const, symbol: "OANDA:XAUUSD" },
    ];
    const temporaryReads: Array<{ role: Exclude<CrossAssetShockRole, "target_fx">; symbol: string; bars: OhlcvBar[] }> = [];
    for (const item of contextSymbols) {
      const transaction = await withTemporaryChartState(tv, input.auxiliaryChartIndex, { symbol: item.symbol, resolution: input.expectedTimeframe }, async () => {
        await assertChartState(tv, input.auxiliaryChartIndex, { symbol: item.symbol, resolution: input.expectedTimeframe });
        if (input.loadMoreBars > 0) {
          historyLoadResults[item.role] = await loadHistory(input.auxiliaryChartIndex);
        }
        const history = await tv.getOhlcv(input.count, input.auxiliaryChartIndex);
        if (history.symbol.toUpperCase() !== item.symbol || normalizeResolution(history.resolution) !== input.expectedTimeframe) {
          throw new Error(`cross-asset shock ${item.role} OHLC does not match the temporary chart binding`);
        }
        return history.bars;
      }, { resolutionFirst: true });
      if (!transaction.restored) {
        const operationMessage = transaction.operationError instanceof Error
          ? transaction.operationError.message : String(transaction.operationError ?? "no operation error");
        const restoreMessage = transaction.restoreError instanceof Error
          ? transaction.restoreError.message : String(transaction.restoreError ?? "unknown restore error");
        throw new Error(`cross-asset shock ${item.role} read failed (${operationMessage}) and auxiliary chart restore also failed (${restoreMessage})`);
      }
      if (transaction.operationError !== null || transaction.value === null) throw transaction.operationError ?? new Error(`cross-asset shock ${item.role} read returned no bars`);
      temporaryReads.push({ role: item.role, symbol: item.symbol, bars: transaction.value });
    }
    const historyRequestMet = Object.values(historyLoadResults).every((load) => load.requested_count_reached);
    return {
      target,
      temporaryReads,
      historyQualityIssues: historyRequestMet ? [] : ["history_request_unmet"],
      execution: {
        target_chart_index: input.targetChartIndex,
        auxiliary_chart_index: input.auxiliaryChartIndex,
        requested_count: input.count,
        history_load: input.loadMoreBars === 0 ? null : {
          requested_additional_bars_per_series: input.loadMoreBars,
          requested_count_reached: historyRequestMet,
          results: historyLoadResults,
        },
        auxiliary_original: { symbol: auxiliaryChart.symbol, timeframe: normalizeResolution(auxiliaryChart.resolution) },
        auxiliary_restored_after_each_context_read: true,
      },
    };
  };

  const alignCrossAssetShockEvidence = (timeframe: "5" | "15", evidence: Awaited<ReturnType<typeof readCrossAssetShockEvidence>>) => {
    const series = [{ role: "target_fx" as const, symbol: evidence.target.symbol, bars: evidence.target.bars }, ...evidence.temporaryReads];
    const preflight = computeCrossAssetShockPreflight({ timeframe, minimumAlignedBars: 2, series });
    const byRole = Object.fromEntries(series.map((item) => [item.role, new Map(item.bars.filter((bar) => bar.forming !== true).map((bar) => [bar.time, bar]))])) as Record<CrossAssetShockRole, Map<number, OhlcvBar>>;
    const bars = [...byRole.target_fx.values()].filter((bar) => ["dxy", "us_yield", "xauusd"].every((role) => byRole[role as Exclude<CrossAssetShockRole, "target_fx">].has(bar.time))).sort((left, right) => left.time - right.time);
    return { preflight, bars, observations: bars.map((bar) => ({ time: bar.time, timeIso: bar.timeIso, target_fx: bar.close, dxy: byRole.dxy.get(bar.time)!.close, us_yield: byRole.us_yield.get(bar.time)!.close, xauusd: byRole.xauusd.get(bar.time)!.close })) };
  };

  server.registerTool(
    "preflight_cross_asset_shock",
    {
      description:
        "Coverage preflight for the cross-asset shock study. It binds an EURUSD or USDJPY " +
        "target chart, then temporarily reuses one auxiliary chart for DXY, US10Y, and XAUUSD at the " +
        "same 5 or 15 minute timeframe, restoring that auxiliary chart after each read. An optional " +
        "explicit history load can add older bars but never changes symbols or timeframes persistently. " +
        "Only exact UTC closed-bar intersections are counted; no shock threshold, direction, outcome, " +
        "order-flow claim, or trading instruction is produced.",
      inputSchema: {
        target_chart_index: z.number().int().min(0),
        auxiliary_chart_index: z.number().int().min(0),
        expected_target_symbol: z.enum(["OANDA:EURUSD", "OANDA:USDJPY"]),
        expected_timeframe: z.enum(["5", "15"]),
        count: z.number().int().min(100).max(5000).optional(),
        minimum_aligned_bars: z.number().int().min(100).max(5000).optional(),
        load_more_bars: z.number().int().min(0).max(5000).optional()
          .describe("Additional history to request for the target and each temporary context before reading. Default: 0"),
      },
    },
    async ({ target_chart_index, auxiliary_chart_index, expected_target_symbol, expected_timeframe, count, minimum_aligned_bars, load_more_bars }) => chartOperations.run(async () => {
      try {
        const requestedCount = count ?? 1000;
        const minimumAlignedBars = minimum_aligned_bars ?? 500;
        const historyLoadBars = load_more_bars ?? 0;
        if (minimumAlignedBars > requestedCount) throw new Error("minimum_aligned_bars cannot exceed count");
        const evidence = await readCrossAssetShockEvidence({
          targetChartIndex: target_chart_index, auxiliaryChartIndex: auxiliary_chart_index,
          expectedTargetSymbol: expected_target_symbol, expectedTimeframe: expected_timeframe,
          count: requestedCount, loadMoreBars: historyLoadBars,
        });
        const result = computeCrossAssetShockPreflight({
          timeframe: expected_timeframe,
          minimumAlignedBars,
          series: [
            { role: "target_fx", symbol: evidence.target.symbol, bars: evidence.target.bars },
            ...evidence.temporaryReads,
          ],
        });
        return jsonResult({
          ...result,
          status: evidence.historyQualityIssues.length > 0 ? "partial" : result.status,
          quality_issues: [...result.quality_issues, ...evidence.historyQualityIssues],
          execution: evidence.execution,
        });
      } catch (err) { return errorResult(err); }
    }),
  );

  server.registerTool(
    "classify_cross_asset_shocks",
    {
      description:
        "Classify observed EURUSD or USDJPY shocks after exact-time cross-asset collection. It temporarily " +
        "uses one auxiliary chart for DXY, US10Y, and XAUUSD, restores it after each read, and applies the " +
        "frozen same-UTC-slot baseline contract. It reports observed state only, never a forward outcome, " +
        "candidate, order-flow claim, or trading instruction.",
      inputSchema: {
        target_chart_index: z.number().int().min(0),
        auxiliary_chart_index: z.number().int().min(0),
        expected_target_symbol: z.enum(["OANDA:EURUSD", "OANDA:USDJPY"]),
        expected_timeframe: z.enum(["5", "15"]),
        count: z.number().int().min(100).max(20000).optional(),
        load_more_bars: z.number().int().min(0).max(20000).optional()
          .describe("Additional history to request for the target and each temporary context before reading. Default: 0"),
        minimum_classified_states: z.number().int().min(1).max(500).optional(),
        state_limit: z.number().int().min(1).max(500).optional()
          .describe("Maximum latest classified state rows to return. Aggregate counts use every eligible row. Default: 200"),
      },
    },
    async ({ target_chart_index, auxiliary_chart_index, expected_target_symbol, expected_timeframe,
      count, load_more_bars, minimum_classified_states, state_limit }) => chartOperations.run(async () => {
      try {
        const evidence = await readCrossAssetShockEvidence({
          targetChartIndex: target_chart_index, auxiliaryChartIndex: auxiliary_chart_index,
          expectedTargetSymbol: expected_target_symbol, expectedTimeframe: expected_timeframe,
          count: count ?? 10_000, loadMoreBars: load_more_bars ?? 0,
        });
        const series = [
          { role: "target_fx" as const, symbol: evidence.target.symbol, bars: evidence.target.bars },
          ...evidence.temporaryReads,
        ];
        const preflight = computeCrossAssetShockPreflight({ timeframe: expected_timeframe, minimumAlignedBars: 2, series });
        const byRole = Object.fromEntries(series.map((item) => {
          const closedBars = item.bars.filter((bar) => bar.forming !== true);
          return [item.role, new Map(closedBars.map((bar) => [bar.time, bar]))];
        })) as Record<CrossAssetShockRole, Map<number, OhlcvBar>>;
        const observations = [...byRole.target_fx.values()]
          .filter((targetBar) => ["dxy", "us_yield", "xauusd"].every((role) => byRole[role as Exclude<CrossAssetShockRole, "target_fx">].has(targetBar.time)))
          .sort((left, right) => left.time - right.time)
          .map((targetBar) => ({
            time: targetBar.time, timeIso: targetBar.timeIso,
            target_fx: targetBar.close, dxy: byRole.dxy.get(targetBar.time)!.close,
            us_yield: byRole.us_yield.get(targetBar.time)!.close, xauusd: byRole.xauusd.get(targetBar.time)!.close,
          }));
        const result = computeCrossAssetShockStates({
          timeframe: expected_timeframe, targetSymbol: expected_target_symbol, observations,
        });
        const classifiedStates = result.states.filter((state) => [
          "cross_asset_confirmed", "partial_confirmation", "target_only", "cross_asset_conflict",
        ].includes(state.state));
        const requiredStates = minimum_classified_states ?? 20;
        const qualityIssues = [
          ...evidence.historyQualityIssues,
          ...(classifiedStates.length < requiredStates ? ["minimum_classified_states_not_met"] : []),
          ...(result.quality.non_contiguous_input_intervals > 0 ? ["non_contiguous_common_intervals_excluded_from_returns"] : []),
        ];
        return jsonResult({
          ...result,
          status: classifiedStates.length >= requiredStates && evidence.historyQualityIssues.length === 0 ? "complete" : "partial",
          evidence: {
            sources: preflight.sources, alignment: preflight.alignment,
            forming_bars_excluded: preflight.quality.forming_bars_excluded,
          },
          classified_states: classifiedStates.length,
          minimum_classified_states: requiredStates,
          quality_issues: qualityIssues,
          states: classifiedStates.slice(-(state_limit ?? 200)),
          execution: evidence.execution,
        });
      } catch (err) { return errorResult(err); }
    }),
  );

  server.registerTool(
    "evaluate_cross_asset_shock_outcomes",
    {
      description: "Measure descriptive 15/30/60/120-minute outcomes for frozen observed cross-asset shock states. It uses exact-time common bars, excludes overlapping state windows, and never produces a candidate or trade instruction.",
      inputSchema: {
        target_chart_index: z.number().int().min(0), auxiliary_chart_index: z.number().int().min(0),
        expected_target_symbol: z.enum(["OANDA:EURUSD", "OANDA:USDJPY"]), expected_timeframe: z.enum(["5", "15"]),
        count: z.number().int().min(100).max(20000).optional(), load_more_bars: z.number().int().min(0).max(20000).optional(),
        minimum_events_per_state: z.number().int().min(1).max(500).optional(), event_limit: z.number().int().min(1).max(500).optional(),
      },
    },
    async ({ target_chart_index, auxiliary_chart_index, expected_target_symbol, expected_timeframe, count, load_more_bars, minimum_events_per_state, event_limit }) => chartOperations.run(async () => {
      try {
        const evidence = await readCrossAssetShockEvidence({ targetChartIndex: target_chart_index, auxiliaryChartIndex: auxiliary_chart_index, expectedTargetSymbol: expected_target_symbol, expectedTimeframe: expected_timeframe, count: count ?? 12000, loadMoreBars: load_more_bars ?? 0 });
        const aligned = alignCrossAssetShockEvidence(expected_timeframe, evidence);
        const classified = computeCrossAssetShockStates({ timeframe: expected_timeframe, targetSymbol: expected_target_symbol, observations: aligned.observations });
        const states = classified.states.filter((state) => ["cross_asset_confirmed", "partial_confirmation", "target_only", "cross_asset_conflict"].includes(state.state)).map((state) => ({
          time: state.time, target_return_bps: state.target_return_bps,
          state: state.state as "cross_asset_confirmed" | "partial_confirmation" | "target_only" | "cross_asset_conflict",
        }));
        const result = evaluateCrossAssetShockOutcomes({ timeframe: expected_timeframe, targetSymbol: expected_target_symbol, bars: aligned.bars, states, minimumEventsPerState: minimum_events_per_state ?? 20, eventLimit: event_limit ?? 200 });
        return jsonResult({ ...result,
          status: evidence.historyQualityIssues.length > 0 ? "partial" : result.status,
          quality_issues: [...result.quality_issues, ...evidence.historyQualityIssues],
          classification: { state_counts: classified.state_counts, quality: classified.quality }, evidence: { sources: aligned.preflight.sources, alignment: aligned.preflight.alignment }, execution: evidence.execution });
      } catch (err) { return errorResult(err); }
    }),
  );

  server.registerTool(
    "preflight_bookmap_flow_price_join",
    {
      description: "Read a local Bookmap Collector session and verify its conservative, receipt-time-only join coverage to the active EURUSD M1 or M5 chart. Bookmap CME flow is retained as a single-venue futures proxy, never presented as spot-FX-wide flow. This preflight creates no candidate, outcome study, chart change, or order.",
      inputSchema: {
        expected_symbol: z.literal("OANDA:EURUSD"),
        expected_timeframe: z.enum(["1", "5"]),
        count: z.number().int().min(100).max(15_000).optional(),
        session_file: z.string().regex(/^bookmap-flow-[A-Za-z0-9._-]+\.jsonl$/).optional()
          .describe("Collector JSONL basename. Default: latest lexicographic session in the configured local directory"),
        interval_seconds: z.union([z.literal(60), z.literal(300)]).optional(),
        minimum_intervals: z.number().int().min(1).max(10_000).optional(),
      },
    },
    async ({ expected_symbol, expected_timeframe, count, session_file, interval_seconds, minimum_intervals }) => chartOperations.run(async () => {
      try {
        const expectedInterval = expected_timeframe === "1" ? 60 : 300;
        if (interval_seconds !== undefined && interval_seconds !== expectedInterval) {
          throw new Error(`interval_seconds must be ${expectedInterval} for ${expected_timeframe}-minute EURUSD evidence`);
        }
        const context = await tv.getChartContext();
        const activeIndex = context.activeChartIndex ?? 0;
        const chart = context.charts.find((item) => item.index === activeIndex);
        if (!chart || chart.symbol.toUpperCase() !== expected_symbol || normalizeResolution(chart.resolution) !== expected_timeframe) {
          throw new Error(`active chart binding does not match: expected ${expected_symbol} ${expected_timeframe}`);
        }
        const replay = await tv.getReplayStatus();
        if (replay.started || replay.toolbarVisible) throw new Error("Bookmap flow preflight is blocked while Bar Replay is active");
        const history = await tv.getOhlcv(count ?? 5_000, activeIndex);
        if (history.symbol.toUpperCase() !== expected_symbol || normalizeResolution(history.resolution) !== expected_timeframe) {
          throw new Error("OHLC evidence does not match the bound chart");
        }
        const { directory, sessions } = await locateBookmapFlowSessions(
          bookmapFlowDirectory ?? process.env.TRADINGVIEW_MCP_BOOKMAP_FLOW_DIRECTORY,
        );
        const fileName = session_file ?? sessions.at(-1);
        if (!fileName) throw new Error("no Bookmap Collector JSONL sessions found in the configured directory");
        const session = await readBookmapFlowSession(directory, fileName);
        const intervals = aggregateBookmapFlowByReceiptInterval(session, expectedInterval);
        return jsonResult(preflightBookmapFlowPriceJoin({
          session, intervals, targetBars: history.bars, expectedTimeframe: expected_timeframe,
          minimumIntervals: minimum_intervals ?? 100,
        }));
      } catch (err) { return errorResult(err); }
    }),
  );

  server.registerTool(
    "run_external_label_study",
    {
      description:
        "Measure forward outcomes for caller-supplied point-in-time labels on the active chart, so an " +
        "external series such as daily open interest, settlement statistics or survey data can be tested " +
        "with the same outcome, fold, interval and journal machinery as the built-in conditions. Each label " +
        "is attached to a bar at least one bar after the one it carries, because an external label is rarely " +
        "public when its own bar closes; a zero lag is refused rather than trusted. Horizons count subsequent " +
        "observed bars, so a daily series is not voided by weekends. Unlike run_market_event_study this accepts " +
        "daily and weekly timeframes. Label correctness and revisions belong to whoever supplied them; only the " +
        "join is point-in-time here. Signal-bar close is an event reference, not an assumed fill. It never ranks " +
        "labels, changes the chart, or places orders.",
      inputSchema: {
        expected_symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.string().regex(/^(?:[1-9]\d*|[1-9]\d*[SDWM]|[SDWM])$/i),
        count: z.number().int().min(20).max(5000).optional()
          .describe("Most recent loaded bars to inspect. Default: 1000"),
        observations: z.array(z.object({
          time: CANONICAL_ISO_TIMESTAMP_SCHEMA,
          label: z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/),
        })).min(1).max(5000)
          .describe("Point-in-time labels. time must identify a loaded bar, exactly or by a UTC date only one bar carries"),
        accepted_labels: z.array(z.object({
          label: z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/),
          direction: z.enum(["long", "short"]),
        })).min(1).max(8)
          .describe("Labels to evaluate and the direction each one implies. Other labels are counted and dropped"),
        observation_lag_bars: z.number().int().min(1).max(20)
          .describe("Closed bars between the observation bar and the signal bar. Minimum 1"),
        overlap_policy: z.enum(["exclude_later_event", "allow_overlapping_windows"]).optional()
          .describe("Exclude later events whose window overlaps an earlier one, or keep them for a dense daily label series and accept intervals narrower than the effective sample. Default: exclude_later_event"),
        horizons: z.array(z.number().int().min(1).max(96)).min(1).max(8),
        target_return_bps: z.number().finite().gt(0).max(1000),
        minimum_events: z.number().int().min(1).max(5000),
        confidence_level: z.union([z.literal(0.9), z.literal(0.95), z.literal(0.99)]).optional(),
        configuration_trials: z.number().int().min(1).max(100000).optional(),
        folds: z.array(z.object({
          fold_id: z.string().regex(/^[\w.:-]{1,80}$/),
          from: CANONICAL_ISO_TIMESTAMP_SCHEMA,
          to: CANONICAL_ISO_TIMESTAMP_SCHEMA,
        })).max(12).optional(),
        journal: z.object({
          hypothesis_id: z.string().regex(/^[\w.:-]{1,80}$/),
          population: RESEARCH_POPULATION_SCHEMA,
          decision: z.enum(["adopted", "rejected", "inconclusive"]),
          note: z.string().max(500).optional(),
        }).optional(),
        event_limit: z.number().int().min(0).max(200).optional()
          .describe("Maximum per-event rows to return. Aggregate metrics always use all events. Default: 50"),
      },
    },
    async ({ expected_symbol, expected_timeframe, count, observations, accepted_labels, observation_lag_bars,
      overlap_policy, horizons, target_return_bps, minimum_events, confidence_level, configuration_trials,
      folds, journal, event_limit }) => chartOperations.run(async () => {
      try {
        const context = await tv.getChartContext();
        const activeIndex = context.activeChartIndex ?? 0;
        const chart = context.charts.find((item) => item.index === activeIndex);
        if (!chart) throw new Error(`active chart ${activeIndex} not found`);
        if (chart.symbol.toUpperCase() !== expected_symbol.toUpperCase() ||
            normalizeResolution(chart.resolution) !== normalizeResolution(expected_timeframe)) {
          throw new Error(`active chart binding does not match: found ${chart.symbol} ${chart.resolution}`);
        }
        const replay = await tv.getReplayStatus();
        if (replay.started || replay.toolbarVisible) {
          throw new Error("external label study is blocked while Bar Replay is active");
        }
        const history = await tv.getOhlcv(count ?? 1000, activeIndex);
        if (history.symbol.toUpperCase() !== expected_symbol.toUpperCase() ||
            normalizeResolution(history.resolution) !== normalizeResolution(expected_timeframe)) {
          throw new Error("OHLC evidence does not match the bound chart");
        }
        const result = runExternalLabelStudy({
          bars: history.bars,
          symbol: history.symbol,
          timeframe: history.resolution,
          observations,
          acceptedLabels: accepted_labels,
          observationLagBars: observation_lag_bars,
          overlapPolicy: overlap_policy ?? "exclude_later_event",
          horizons,
          targetReturnBps: target_return_bps,
          minimumEvents: minimum_events,
          folds: (folds ?? []).map((fold) => ({ foldId: fold.fold_id, from: fold.from, to: fold.to })),
          eventLimit: event_limit ?? 50,
          confidenceLevel: confidence_level ?? 0.95,
          configurationTrials: configuration_trials ?? null,
          regime: null,
        });
        const source = {
          chartIndex: activeIndex,
          requestedBars: count ?? 1000,
          returnedBars: history.bars.length,
          from: history.bars[0]?.timeIso ?? null,
          to: history.bars.at(-1)?.timeIso ?? null,
        };
        // The label series is part of the definition: the same window with different labels is a
        // different study, so its hash must move with them.
        const definition = { observations, acceptedLabels: accepted_labels, observationLagBars: observation_lag_bars,
          overlapPolicy: overlap_policy ?? "exclude_later_event", horizons, targetReturnBps: target_return_bps,
          minimumEvents: minimum_events, confidenceLevel: confidence_level ?? 0.95,
          configurationTrials: configuration_trials ?? null, folds: folds ?? [] };
        const definitionHash = `sha256:${createHash("sha256").update(JSON.stringify(definition), "utf8").digest("hex")}`;
        const studyId = `sha256:${createHash("sha256").update(JSON.stringify({
          methodologyVersion: result.methodologyVersion, symbol: result.symbol,
          timeframe: result.timeframe, definitionHash, source,
        }), "utf8").digest("hex")}`;
        const branchSummaries = Object.entries(result.byBranch as Record<string, { events: number; horizons: Record<string, { availableEvents: number; directionalReturn: { mean: number | null; median: number | null }; positiveRate: number | null; targetHitRate: number | null }> }>).flatMap(([branch, summary]) =>
          Object.entries(summary.horizons).map(([horizon, outcome]) => ({ branch, horizonBars: Number(horizon), events: outcome.availableEvents,
            meanDirectionalReturn: outcome.directionalReturn.mean, medianDirectionalReturn: outcome.directionalReturn.median,
            positiveRate: outcome.positiveRate, targetHitRate: outcome.targetHitRate })));
        let journalResult: unknown = null;
        if (journal) {
          try {
            const record: EventStudyRecord = { studyId, hypothesisId: journal.hypothesis_id, population: journal.population,
              methodologyVersion: result.methodologyVersion, symbol: result.symbol, timeframe: result.timeframe,
              conditionType: "external_label_event", definitionHash, source, sampleEvents: result.sample.events,
              minimumEvents: result.sample.minimumEvents, configurationTrials: configuration_trials ?? null,
              outcomes: branchSummaries, qualityIssues: result.qualityIssues,
              minimumEventsMet: result.sample.events >= result.sample.minimumEvents,
              decision: journal.decision, note: journal.note ?? "" };
            journalResult = await researchJournal.recordEventStudy(record);
          } catch (err) { journalResult = { recorded: false, error: err instanceof Error ? err.message : String(err) }; }
        }
        return jsonResult({
          ...result,
          conditionType: "external_label_event",
          studyId,
          definitionHash,
          source,
          ...(journal ? { journal: journalResult } : {}),
        });
      } catch (err) { return errorResult(err); }
    }),
  );

  server.registerTool(
    "compute_lead_lag_relationships",
    {
      description: "Scan return correlation between two explicitly bound layout charts across a symmetric range of lags, so a caller can see whether a reference market leads the primary. Closed bars must share an exact UTC timestamp; missing bars are never forward-filled. The v3 default scales each return by its own series' prior-20-return RMS without using the current return. Every scanned lag is returned with its own interval and per-fold stability, and no best lag is selected. Shared clustered-volatility calibration still exceeds nominal alpha, so candidate eligibility and journal promotion remain disabled. Descriptive evidence only, never a trading signal.",
      inputSchema: {
        primary_chart_index: z.number().int().min(0),
        reference_chart_index: z.number().int().min(0),
        expected_primary_symbol: SYMBOL_SCHEMA,
        expected_reference_symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.string().regex(/^(?:[1-9]\d*|[1-9]\d*[SDWM]|[SDWM])$/i),
        count: z.number().int().min(20).max(5000).optional(),
        max_lag_bars: z.number().int().min(1).max(50).optional()
          .describe("Scan every lag from -max_lag_bars to +max_lag_bars. Default: 10"),
        minimum_observations: z.number().int().min(4).max(5000).optional()
          .describe("Lags with fewer paired returns are reported as insufficient. Default: 30"),
        confidence_level: z.union([z.literal(0.9), z.literal(0.95), z.literal(0.99)]).optional(),
        configuration_trials: z.number().int().min(1).max(100000).optional()
          .describe("Total related scans inspected so far, including this one. Applied with all scanned lags as the Bonferroni family. Default: 1"),
        empirical_null_calibration: z.boolean().optional()
          .describe("Run the fixed 1,000-replication circular-shift empirical-null calibration on this exact pair. Required for the statistical gate; public candidate eligibility remains disabled pending shared-volatility calibration. Default: false"),
        return_standardization: z.enum(["causal_prior_20_rms", "none"]).optional()
          .describe("Default causal_prior_20_rms uses only each return's prior 20 returns for scale. none reproduces the invalidated raw-return v2 contract."),
        alignment_mode: z.enum(["exact_utc", "resample_closed_60m_to_utc_grid"]).optional()
          .describe("Default exact_utc joins only identical bar timestamps. The resampling mode temporarily reads both charts at closed 60-minute bars and rebuilds a common UTC grid at expected_timeframe; use it only when vendor-anchored higher-timeframe bars cannot align exactly."),
        folds: z.array(z.object({
          fold_id: z.string().regex(/^[\w.:-]{1,80}$/),
          from: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
          to: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
        })).max(12).optional(),
        journal: z.object({
          hypothesis_id: z.string().regex(/^[\w.:-]{1,80}$/),
          population: RESEARCH_POPULATION_SCHEMA,
          decision: z.enum(["adopted", "rejected", "inconclusive"]),
          note: z.string().max(500).optional(),
        }).optional()
          .describe("Record this scan as evidence. Only tradable positive lags are stored; a scan can never be adopted, so decision must be rejected or inconclusive."),
      },
    },
    async ({ primary_chart_index, reference_chart_index, expected_primary_symbol, expected_reference_symbol,
      expected_timeframe, count, max_lag_bars, minimum_observations, confidence_level, configuration_trials,
      empirical_null_calibration, return_standardization, alignment_mode, folds, journal }) => chartOperations.run(async () => {
      try {
        if (primary_chart_index === reference_chart_index) throw new Error("primary and reference chart indexes must differ");
        const replay = await tv.getReplayStatus();
        if (replay.started || replay.toolbarVisible) {
          throw new Error("lead/lag analysis is blocked while Bar Replay is active");
        }
        const context = await tv.getChartContext();
        const primaryChart = context.charts.find((chart) => chart.index === primary_chart_index);
        const referenceChart = context.charts.find((chart) => chart.index === reference_chart_index);
        if (!primaryChart || !referenceChart) throw new Error("requested lead/lag charts are not present in the layout");
        if (primaryChart.symbol.toUpperCase() !== expected_primary_symbol.toUpperCase() ||
            referenceChart.symbol.toUpperCase() !== expected_reference_symbol.toUpperCase() ||
            normalizeResolution(primaryChart.resolution) !== normalizeResolution(expected_timeframe) ||
            normalizeResolution(referenceChart.resolution) !== normalizeResolution(expected_timeframe)) {
          throw new Error("lead/lag chart binding does not match the requested symbols and timeframe");
        }
        const resampleToUtcGrid = alignment_mode === "resample_closed_60m_to_utc_grid";
        const requestedBars = count ?? 1000;
        let primary: Awaited<ReturnType<typeof tv.getOhlcv>>;
        let reference: Awaited<ReturnType<typeof tv.getOhlcv>>;
        let resampling: Record<string, unknown> | null = null;
        const historyIssues: string[] = [];
        if (!resampleToUtcGrid) {
          [primary, reference] = await Promise.all([
            tv.getOhlcv(requestedBars, primary_chart_index), tv.getOhlcv(requestedBars, reference_chart_index),
          ]);
        } else {
          const targetMs = marketRegimeResolutionMilliseconds(expected_timeframe);
          const sourceMs = marketRegimeResolutionMilliseconds("60");
          if (targetMs === null || sourceMs === null || targetMs <= sourceMs || targetMs % sourceMs !== 0) {
            throw new Error("resample_closed_60m_to_utc_grid requires expected_timeframe to be a whole-number multiple above 60 minutes");
          }
          const intervalsPerBucket = targetMs / sourceMs;
          const sourceRequestedBars = Math.min(5_000, requestedBars * intervalsPerBucket + intervalsPerBucket);
          const collectSourceHistory = async (chartIndex: number, expectedSymbol: string) => {
            const loaded = await loadRequiredHistory(tv, chartIndex, sourceRequestedBars);
            const { history } = loaded;
            if (history.symbol.toUpperCase() !== expectedSymbol.toUpperCase() || normalizeResolution(history.resolution) !== "60") {
              throw new Error(`60-minute source history does not match ${expectedSymbol}`);
            }
            return loaded;
          };
          const primaryTransaction = await withTemporaryChartState(tv, primary_chart_index, { resolution: "60" }, async () => {
            const referenceTransaction = await withTemporaryChartState(tv, reference_chart_index, { resolution: "60" }, async () => ({
              primary: await collectSourceHistory(primary_chart_index, expected_primary_symbol),
              reference: await collectSourceHistory(reference_chart_index, expected_reference_symbol),
            }));
            if (!referenceTransaction.restored) {
              throw new Error(`reference chart ${reference_chart_index} could not be restored after UTC-grid collection: ${referenceTransaction.restoreError instanceof Error ? referenceTransaction.restoreError.message : String(referenceTransaction.restoreError)}`);
            }
            if (referenceTransaction.operationError !== null) throw referenceTransaction.operationError;
            if (referenceTransaction.value === null) throw new Error("UTC-grid reference collection returned no history");
            return referenceTransaction.value;
          });
          if (!primaryTransaction.restored) {
            throw new Error(`primary chart ${primary_chart_index} could not be restored after UTC-grid collection: ${primaryTransaction.restoreError instanceof Error ? primaryTransaction.restoreError.message : String(primaryTransaction.restoreError)}`);
          }
          if (primaryTransaction.operationError !== null) throw primaryTransaction.operationError;
          if (primaryTransaction.value === null) throw new Error("UTC-grid primary collection returned no history");
          const primaryGrid = resampleClosedBarsToUtcGrid({
            bars: primaryTransaction.value.primary.history.bars, sourceTimeframe: "60", targetTimeframe: expected_timeframe,
          });
          const referenceGrid = resampleClosedBarsToUtcGrid({
            bars: primaryTransaction.value.reference.history.bars, sourceTimeframe: "60", targetTimeframe: expected_timeframe,
          });
          primary = { ...primaryTransaction.value.primary.history, resolution: expected_timeframe, count: primaryGrid.bars.length, bars: primaryGrid.bars };
          reference = { ...primaryTransaction.value.reference.history, resolution: expected_timeframe, count: referenceGrid.bars.length, bars: referenceGrid.bars };
          if (!primaryTransaction.value.primary.coverage.sufficient || !primaryTransaction.value.reference.coverage.sufficient) {
            historyIssues.push("price_history_request_unmet");
          }
          resampling = {
            mode: "resample_closed_60m_to_utc_grid",
            sourceTimeframe: "60",
            targetTimeframe: expected_timeframe,
            sourceRequestedBars,
            primary: {
              coverage: primaryTransaction.value.primary.coverage,
              historyLoad: primaryTransaction.value.primary.historyLoad,
              sourceClosedBars: primaryGrid.sourceClosedBars,
              sourceFormingBarsExcluded: primaryGrid.sourceFormingBarsExcluded,
              outputBars: primaryGrid.bars.length,
              intervalsPerBucket: primaryGrid.intervalsPerBucket,
              incompleteBucketsExcluded: primaryGrid.incompleteBucketsExcluded,
            },
            reference: {
              coverage: primaryTransaction.value.reference.coverage,
              historyLoad: primaryTransaction.value.reference.historyLoad,
              sourceClosedBars: referenceGrid.sourceClosedBars,
              sourceFormingBarsExcluded: referenceGrid.sourceFormingBarsExcluded,
              outputBars: referenceGrid.bars.length,
              intervalsPerBucket: referenceGrid.intervalsPerBucket,
              incompleteBucketsExcluded: referenceGrid.incompleteBucketsExcluded,
            },
          };
        }
        if (primary.symbol.toUpperCase() !== expected_primary_symbol.toUpperCase() ||
            reference.symbol.toUpperCase() !== expected_reference_symbol.toUpperCase() ||
            normalizeResolution(primary.resolution) !== normalizeResolution(expected_timeframe) ||
            normalizeResolution(reference.resolution) !== normalizeResolution(expected_timeframe)) {
          throw new Error("lead/lag OHLC evidence does not match the bound charts");
        }
        const result = computeLeadLagRelationships({
          primaryBars: primary.bars,
          referenceBars: reference.bars,
          primarySymbol: primary.symbol,
          referenceSymbol: reference.symbol,
          timeframe: primary.resolution,
          maxLagBars: max_lag_bars ?? 10,
          minimumObservations: minimum_observations ?? 30,
          confidenceLevel: confidence_level ?? 0.95,
          configurationTrials: configuration_trials ?? 1,
          empiricalNullCalibration: empirical_null_calibration ?? false,
          returnStandardization: return_standardization ?? "causal_prior_20_rms",
          alignmentPolicy: resampleToUtcGrid
            ? "utc_grid_resampled_from_closed_60m_bars"
            : "exact_utc_timestamp_no_forward_fill",
          folds: (folds ?? []).map((fold) => ({ foldId: fold.fold_id, from: fold.from, to: fold.to })),
        });
        const qualityIssues = [...result.qualityIssues, ...historyIssues];
        const closedPrimary = primary.bars.filter((bar) => bar.forming !== true);
        const source = {
          chartIndex: primary_chart_index,
          requestedBars: count ?? 1000,
          returnedBars: primary.bars.length,
          from: closedPrimary[0]?.timeIso ?? null,
          to: closedPrimary.at(-1)?.timeIso ?? null,
        };
        const definition = {
          primarySymbol: result.primarySymbol, referenceSymbol: result.referenceSymbol,
          timeframe: result.timeframe, ...result.definition,
          confidenceLevel: result.inferenceContract.confidenceLevel,
          configurationTrials: configuration_trials ?? 1,
          folds: (folds ?? []).map((fold) => ({ foldId: fold.fold_id, from: fold.from, to: fold.to })),
        };
        const definitionHash = `sha256:${createHash("sha256").update(JSON.stringify(definition), "utf8").digest("hex")}`;
        const studyId = `sha256:${createHash("sha256").update(JSON.stringify({
          methodologyVersion: result.methodologyVersion, symbol: result.primarySymbol,
          timeframe: result.timeframe, definitionHash, source,
        }), "utf8").digest("hex")}`;
        let journalResult: unknown = null;
        if (journal) {
          try {
            // Only a positive lag describes the reference leading the primary, so only those can be
            // evidence about something actionable. Storing the contemporaneous and negative lags
            // would put numbers nobody can act on next to ones they can.
            const tradable = result.byLag.filter((lag) =>
              lag.tradableOnPrimary && lag.status === "evaluable" && lag.correlation !== null && lag.inference.candidateEligible);
            if (tradable.length === 0) throw new Error("no tradable lag passes the empirical-null candidate eligibility gate to record");
            if (journal.decision === "adopted") {
              throw new Error("a lag scan cannot be adopted: re-register the chosen lag as a forward hypothesis and collect it out of sample");
            }
            const record: EventStudyRecord = {
              studyId,
              hypothesisId: journal.hypothesis_id,
              population: journal.population,
              methodologyVersion: result.methodologyVersion,
              symbol: result.primarySymbol,
              timeframe: result.timeframe,
              conditionType: "lead_lag_return_correlation",
              definitionHash,
              source,
              sampleEvents: result.sample.returnObservations,
              minimumEvents: minimum_observations ?? 30,
              configurationTrials: configuration_trials ?? 1,
              outcomes: tradable.map((lag) => ({
                branch: "reference_leads_primary",
                horizonBars: lag.lagBars,
                events: lag.observations,
                correlation: lag.correlation,
                correlationIntervalLower: lag.confidenceInterval.status === "available" ? lag.confidenceInterval.lower : null,
                correlationIntervalUpper: lag.confidenceInterval.status === "available" ? lag.confidenceInterval.upper : null,
              })),
              qualityIssues,
              minimumEventsMet: result.sample.returnObservations >= (minimum_observations ?? 30),
              decision: journal.decision,
              note: journal.note ?? "",
            };
            journalResult = await researchJournal.recordEventStudy(record);
          } catch (err) {
            journalResult = { recorded: false, error: err instanceof Error ? err.message : String(err) };
          }
        }
        return jsonResult({
          primary: { chartIndex: primary_chart_index, symbol: primary.symbol },
          reference: { chartIndex: reference_chart_index, symbol: reference.symbol },
          source,
          resampling,
          conditionType: "lead_lag_return_correlation",
          studyId,
          definitionHash,
          ...result,
          status: historyIssues.length > 0 && result.status === "complete" ? "partial" : result.status,
          qualityIssues,
          ...(journal ? { journal: journalResult } : {}),
        });
      } catch (err) { return errorResult(err); }
    }),
  );

  server.registerTool(
    "get_aligned_history",
    {
      description:
        "Align closed OHLCV bars already loaded in two or more TradingView layout charts " +
        "on their exact UTC timestamps. It never changes charts and never forward-fills; " +
        "forming bars, different resolutions, missing bars, and retrieval failures are " +
        "reported as quality conditions. Use a layout where each required market is already open.",
      inputSchema: {
        chart_indexes: z
          .array(z.number().int().min(0))
          .min(2)
          .max(8)
          .optional()
          .describe("Charts to align. Default: every chart in the current layout; at least two are required"),
        count: z
          .number()
          .int()
          .min(10)
          .max(500)
          .optional()
          .describe("Closed bars to inspect per chart before alignment. Default: 200"),
        max_missing_ratio: z
          .number()
          .min(0)
          .max(0.5)
          .optional()
          .describe("Block when the worst chart's timestamp-missing ratio exceeds this value. Default: 0.05"),
      },
    },
    async ({ chart_indexes, count, max_missing_ratio }) =>
      chartOperations.run(async () => {
        try {
        const context = await tv.getChartContext();
        const indexes = chart_indexes ?? context.charts.map((chart) => chart.index);
        if (indexes.length < 2) {
          return errorResult(new Error("get_aligned_history requires at least two layout charts"));
        }
        if (new Set(indexes).size !== indexes.length) {
          return errorResult(new Error("chart_indexes must not contain duplicates"));
        }
        const knownIndexes = new Set(context.charts.map((chart) => chart.index));
        const unknown = indexes.filter((index) => !knownIndexes.has(index));
        if (unknown.length > 0) {
          return errorResult(new Error(`chart indexes not present in the current layout: ${unknown.join(", ")}`));
        }

        const requestedCount = count ?? 200;
        const maximumMissingRatio = max_missing_ratio ?? 0.05;
        const results = await Promise.allSettled(indexes.map((index) => tv.getOhlcv(requestedCount, index)));
        const issues: AlignedHistoryIssue[] = [];
        const histories = results.flatMap((result, position) => {
          if (result.status === "fulfilled") return [{ chartIndex: indexes[position], history: result.value }];
          issues.push({
            code: "history_unavailable",
            severity: "error",
            message: "OHLCV retrieval failed for a required chart.",
            chart_indexes: [indexes[position]],
          });
          return [];
        });
        const resolutions = [...new Set(histories.map(({ history }) => history.resolution))];
        if (resolutions.length > 1) {
          issues.push({
            code: "resolution_mismatch",
            severity: "error",
            message: `All charts must use the same timeframe; found: ${resolutions.join(", ")}.`,
            chart_indexes: histories.map(({ chartIndex }) => chartIndex),
          });
        }

        const closed = histories.map(({ chartIndex, history }) => {
          const formingBars = history.bars.filter((bar) => bar.forming).length;
          return {
            chartIndex,
            symbol: history.symbol,
            bars: history.bars.filter((bar) => !bar.forming),
            formingBars,
          };
        });
        const allTimes = new Set(closed.flatMap(({ bars }) => bars.map((bar) => bar.time)));
        const commonTimes = closed.length === indexes.length
          ? closed[0].bars.map((bar) => bar.time).filter((time) => closed.every(({ bars }) => bars.some((bar) => bar.time === time)))
          : [];
        if (commonTimes.length === 0) {
          issues.push({
            code: "no_common_closed_bars",
            severity: "error",
            message: "No closed bars share an exact UTC timestamp across all required charts.",
            chart_indexes: indexes,
          });
        }
        const missingRatioByChart = Object.fromEntries(
          closed.map(({ chartIndex, bars }) => [
            String(chartIndex),
            allTimes.size === 0 ? 1 : 1 - bars.filter((bar) => commonTimes.includes(bar.time)).length / allTimes.size,
          ]),
        );
        const worstMissingRatio = Math.max(1, ...Object.values(missingRatioByChart)) === 1 && allTimes.size === 0
          ? 1
          : Math.max(0, ...Object.values(missingRatioByChart));
        if (worstMissingRatio > maximumMissingRatio) {
          issues.push({
            code: "missing_ratio_exceeded",
            severity: "error",
            message: `Timestamp-missing ratio ${worstMissingRatio.toFixed(4)} exceeds the limit ${maximumMissingRatio.toFixed(4)}.`,
            chart_indexes: indexes,
          });
        }

        const byTime = closed.map(({ bars }) => new Map(bars.map((bar) => [bar.time, bar])));
        const observations = commonTimes.map((time) => {
          const reference = byTime[0].get(time)!;
          return {
            time,
            time_iso: reference.timeIso,
            bars: closed.map(({ chartIndex, symbol }, position) => ({
              chart_index: chartIndex,
              symbol,
              ...byTime[position].get(time)!,
            })),
          };
        });
        const windowStart = observations[0]?.time_iso ?? null;
        const windowEnd = observations.at(-1)?.time_iso ?? null;
        return jsonResult({
          schema_version: "1.0",
          status: alignedHistoryStatus(issues),
          alignment_policy: "exact_utc_timestamp_no_forward_fill",
          timeframe: resolutions.length === 1 ? resolutions[0] : null,
          chart_indexes: indexes,
          window_start: windowStart,
          window_end: windowEnd,
          observations,
          missing_ratio: worstMissingRatio,
          missing_ratio_by_chart: missingRatioByChart,
          max_source_skew_ms: null,
          forming_bars_excluded: Object.fromEntries(closed.map(({ chartIndex, formingBars }) => [String(chartIndex), formingBars])),
          contract_rolls: null,
          basis_adjustment: null,
          quality_issues: issues,
        });
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "validate_research_protocol",
    {
      description:
        "Validate a frozen strategy-research protocol before adoption decisions. Resolves and " +
        "statically audits one exact saved Pine strategy version, then checks IS/OOS overlap, " +
        "future windows, forming-bar use, candidate multiplicity, minimum trades, explicit costs, " +
        "restart-difference evidence, and definition changes after OOS access. This is read-only " +
        "and does not run a backtest, inspect the chart, or prove non-repainting.",
      inputSchema: {
        pine_id: z.string().regex(/^USER;[a-zA-Z0-9]{16,64}$/),
        pine_version: z.string().regex(/^\d+(?:\.\d+)*$/),
        candidate_ids: z.array(z.string().regex(/^sha256:[a-f0-9]{64}$/)).min(1).max(24),
        windows: z.array(z.object({
          window_id: z.string().regex(/^[\w.:-]{1,80}$/),
          population: z.enum(["in_sample", "out_of_sample"]),
          from: z.string().datetime({ offset: true }),
          to: z.string().datetime({ offset: true }),
        })).min(2).max(24),
        minimum_trades: z.number().int().min(1).max(100_000),
        observed_trades: z.number().int().min(0).max(1_000_000).nullable().optional(),
        costs: z.object({
          spread_pips: z.number().finite().min(0).nullable(),
          slippage_pips_per_side: z.number().finite().min(0).nullable(),
          commission_per_round_trip: z.number().finite().min(0).nullable(),
        }),
        closed_bars_only: z.boolean(),
        restart_diff_checked: z.boolean(),
        definition_frozen_at: z.string().datetime({ offset: true }),
        definition_last_changed_at: z.string().datetime({ offset: true }),
        oos_first_viewed_at: z.string().datetime({ offset: true }).nullable().optional(),
      },
    },
    async ({ pine_id, pine_version, candidate_ids, windows, minimum_trades, observed_trades,
      costs, closed_bars_only, restart_diff_checked, definition_frozen_at,
      definition_last_changed_at, oos_first_viewed_at }) => {
      try {
        const pine = await tv.getPineSource(pine_id, pine_version);
        if (pine.pineId !== pine_id || pine.version !== pine_version) {
          throw new Error(`resolved Pine identity changed: expected ${pine_id} v${pine_version}`);
        }
        return jsonResult(validateResearchProtocol({
          pineId: pine_id,
          pineVersion: pine_version,
          pineKind: pine.kind,
          candidateIds: candidate_ids,
          windows: windows.map((window) => ({
            windowId: window.window_id,
            population: window.population,
            from: window.from,
            to: window.to,
          })),
          minimumTrades: minimum_trades,
          observedTrades: observed_trades ?? null,
          costs: {
            spreadPips: costs.spread_pips,
            slippagePipsPerSide: costs.slippage_pips_per_side,
            commissionPerRoundTrip: costs.commission_per_round_trip,
          },
          closedBarsOnly: closed_bars_only,
          restartDiffChecked: restart_diff_checked,
          definitionFrozenAt: definition_frozen_at,
          definitionLastChangedAt: definition_last_changed_at,
          oosFirstViewedAt: oos_first_viewed_at ?? null,
        }, auditPineSource(pine.source)));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "audit_pine_indicator",
    {
      description:
        "Statically audit one of the user's Pine scripts for constructs that can repaint or " +
        "make realtime values differ from historical values. This is a source-level screen, " +
        "not proof of non-repainting; every result remains restricted until restart-difference " +
        "validation is recorded by the evaluation pipeline.",
      inputSchema: {
        pine_id: z
          .string()
          .regex(/^USER;[a-zA-Z0-9]{16,64}$/)
          .describe("Your Pine script id from list_pine_scripts"),
        version: z
          .string()
          .regex(/^(last|\d+(?:\.\d+)*)$/)
          .optional()
          .describe("Pine version to inspect. Default: last"),
      },
    },
    async ({ pine_id, version }) => {
      try {
        const pine = await tv.getPineSource(pine_id, version);
        const audit = auditPineSource(pine.source);
        return jsonResult({
          schema_version: "1.0",
          pine_id: pine.pineId,
          version: pine.version,
          audited_at: new Date().toISOString(),
          source_length: pine.sourceLength,
          uses_request_security: audit.usesRequestSecurity,
          uses_pivots: audit.usesPivots,
          uses_varip: audit.usesVarip,
          uses_timenow: audit.usesTimenow,
          calc_on_every_tick: audit.calcOnEveryTick,
          uses_barstate_isrealtime: audit.usesRealtimeState,
          restart_diff_checked: false,
          status: "restricted",
          findings: audit.findings,
          limitations: [
            "Static inspection cannot prove that an indicator does not repaint.",
            "Restart-difference validation and closed-bar comparison are required before policy scoring.",
          ],
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "compare_indicator_observations",
    {
      description: "Compare two closed-bar captures of the same indicator after a chart reload/restart. Returns changed plot values; it does not persist either capture.",
      inputSchema: {
        before: z.object({ study_id: z.string().min(1), symbol: z.string().min(1), resolution: z.string().min(1), bars: z.array(z.object({ time: z.number().finite(), values: z.record(z.string(), z.union([z.number().finite(), z.string(), z.null()])) })).min(1).max(500) }),
        after: z.object({ study_id: z.string().min(1), symbol: z.string().min(1), resolution: z.string().min(1), bars: z.array(z.object({ time: z.number().finite(), values: z.record(z.string(), z.union([z.number().finite(), z.string(), z.null()])) })).min(1).max(500) }),
        epsilon: z.number().finite().min(0).max(1).optional(),
      },
    },
    async ({ before, after, epsilon }) => jsonResult(compareIndicatorObservations(before, after, epsilon)),
  );

  server.registerTool(
    "compute_market_features",
    {
      description:
        "Compute deterministic, non-directional features from exact-time-aligned closed OHLCV " +
        "observations, typically returned by get_aligned_history: close-to-close return, " +
        "realized volatility, ATR, and return correlations. It does not fetch data, fill " +
        "gaps, or produce a trade recommendation.",
      inputSchema: {
        primary_symbol: z.string().min(1).max(80).describe("Symbol whose return, volatility, and ATR to compute"),
        window: z.number().int().min(2).max(250).optional().describe("Number of latest observations. Default: 20"),
        observations: z
          .array(
            z.object({
              time: z.number().finite(),
              bars: z
                .array(
                  z.object({
                    symbol: z.string().min(1).max(80),
                    open: z.number().finite(),
                    high: z.number().finite(),
                    low: z.number().finite(),
                    close: z.number().finite(),
                  }),
                )
                .min(2)
                .max(8),
            }),
          )
          .min(3)
          .max(500)
          .describe("Exact-time-aligned, closed-bar observations from get_aligned_history"),
      },
    },
    async ({ primary_symbol, window, observations }) => {
      const chosenWindow = window ?? 20;
      if (observations.length < chosenWindow + 1) {
        return errorResult(new Error(`at least ${chosenWindow + 1} observations are required for a ${chosenWindow}-bar feature window`));
      }
      const latest = observations.slice(-(chosenWindow + 1));
      const symbols = [...new Set(latest.flatMap((observation) => observation.bars.map((bar) => bar.symbol)))];
      if (!symbols.includes(primary_symbol)) {
        return errorResult(new Error(`primary_symbol ${JSON.stringify(primary_symbol)} is absent from the observations`));
      }
      const closesBySymbol = new Map<string, number[]>();
      const primaryBars = [] as Array<{ high: number; low: number; close: number }>;
      for (const observation of latest) {
        const perSymbol = new Map(observation.bars.map((bar) => [bar.symbol, bar]));
        const missing = symbols.filter((symbol) => !perSymbol.has(symbol));
        if (missing.length > 0) {
          return errorResult(new Error(`observations must contain every aligned symbol; missing: ${missing.join(", ")}`));
        }
        for (const symbol of symbols) {
          const series = closesBySymbol.get(symbol) ?? [];
          series.push(perSymbol.get(symbol)!.close);
          closesBySymbol.set(symbol, series);
        }
        const primary = perSymbol.get(primary_symbol)!;
        primaryBars.push(primary);
      }
      const returnsBySymbol = new Map(
        [...closesBySymbol.entries()].map(([symbol, closes]) => [
          symbol,
          closes.slice(1).map((close, index) => Math.log(close / closes[index])),
        ]),
      );
      const primaryReturns = returnsBySymbol.get(primary_symbol)!;
      const trueRanges = primaryBars.slice(1).map((bar, index) => {
        const previousClose = primaryBars[index].close;
        return Math.max(bar.high - bar.low, Math.abs(bar.high - previousClose), Math.abs(bar.low - previousClose));
      });
      const correlations = Object.fromEntries(
        [...returnsBySymbol.entries()]
          .filter(([symbol]) => symbol !== primary_symbol)
          .map(([symbol, returns]) => [symbol, correlation(primaryReturns, returns)]),
      );
      return jsonResult({
        schema_version: "1.0",
        status: "ok",
        primary_symbol,
        window: chosenWindow,
        observations_used: latest.length,
        return_log: primaryReturns.reduce((sum, value) => sum + value, 0),
        realized_volatility: sampleStdDev(primaryReturns),
        atr: mean(trueRanges),
        correlations,
        assumptions: [
          "All observations are closed bars on an exact shared UTC time axis.",
          "Returns are natural-log close-to-close returns; no costs, carry, or directional policy are applied.",
        ],
      });
    },
  );

  server.registerTool(
    "compute_cost_adjusted_risk_reward",
    {
      description:
        "Compute conditional gross and cost-adjusted reward/risk from caller-supplied entry, stop, target and bid/ask. " +
        "Declare one common bid/ask/mid basis for all levels, or executable basis when entry and exits already use their respective execution sides. " +
        "Applies the supplied constant spread once per round trip, never again for executable basis. " +
        "Entry/stop/target adverse slippage and a total round-trip fee are required, all in the declared native price unit; explicit zero is allowed. " +
        "Reports modeled buy-at-ask/sell-at-bid scenarios, separate stop/target costs and signed net profit/ratio. " +
        "Pure arithmetic only: no quote acquisition, freshness verification, pip inference, quantity, money conversion, chart, account, order or journal access. " +
        "Computed is not execution readiness, guaranteed fills, broker trigger semantics or evidence of an edge.",
      inputSchema: {
        symbol: SYMBOL_SCHEMA,
        direction: z.enum(["long", "short"]),
        price_basis: z.enum(["bid", "ask", "mid", "executable"])
          .describe("Basis of all levels. Executable: entry already uses entry-side quote, exits use opposite-side quote, before fees/slippage."),
        price_unit: z.string().min(1).max(80).regex(/^[^\x00-\x1f\x7f]+$/)
          .refine((value) => value.trim().length > 0)
          .describe("Caller-declared common price unit, e.g. JPY per MXN or USD per troy ounce. Not independently verified."),
        entry_price: z.number().finite().positive(),
        stop_price: z.number().finite().positive(),
        target_price: z.number().finite().positive(),
        bid: z.number().finite().positive().describe("Caller-supplied quote; used for spread only, not as proof of freshness."),
        ask: z.number().finite().positive(),
        entry_slippage_price: z.number().finite().min(0).describe("Adverse entry price movement, in price_unit; zero must be explicit."),
        stop_slippage_price: z.number().finite().min(0).describe("Adverse exit movement in the stop scenario, in price_unit."),
        target_slippage_price: z.number().finite().min(0).describe("Adverse exit movement in the target scenario, in price_unit; not a limit-order fill guarantee."),
        round_trip_fee_price: z.number().finite().min(0).describe("Total fee for entry plus one exit, already converted to price_unit; charged once per scenario, not per side."),
      },
    },
    async (input) => {
      try {
        return jsonResult(computeCostAdjustedRiskReward(input));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "compute_round_trip_cost",
    {
      description: "Compute explicit round-trip spread, slippage, and commission cost for a supported instrument. This is an assumption model, not broker execution data.",
      inputSchema: {
        symbol: SYMBOL_SCHEMA,
        bid: z.number().finite().positive(),
        ask: z.number().finite().positive(),
        quantity: z.number().finite().positive(),
        commission_per_unit: z.number().finite().min(0).optional(),
        slippage_pips_per_side: z.number().finite().min(0).optional(),
      },
    },
    async ({ symbol, bid, ask, quantity, commission_per_unit, slippage_pips_per_side }) => {
      try {
        return jsonResult(computeRoundTripCost({ symbol, bid, ask, quantity, commission_per_unit, slippage_pips_per_side }));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "compute_backtest_overfitting",
    {
      description:
        "Estimate the probability of backtest overfitting (PBO) of choosing the best of several configurations, by " +
        "combinatorially symmetric cross-validation (Bailey, Borwein, Lopez de Prado and Zhu 2017). Give every " +
        "configuration tried, discarded ones included, as per-period returns aligned in time (row t is the same period " +
        "for every configuration). The periods are split into an even number of contiguous blocks (default 16, giving " +
        "12,870 splits); on each split the configuration with the best training Sharpe ratio (mean / sd with n - 1, no " +
        "risk-free rate; a set of all-zero returns counts as 0) is ranked among all configurations on the testing half. " +
        "Sharpe ratios are compared after rounding to 12 decimal places. PBO is the share of splits where it lands below " +
        "the median, a split exactly at the median counting half: about 0.5 with no skill, for any number of " +
        "configurations; pbo_inclusive counts the median as overfit, as the paper does. The degradation slope is negative " +
        "even with no skill. Needs T >= 2 x blocks periods; at least 20 periods per block are recommended, so choose " +
        "fewer blocks for a short history. The status is not_evaluable, naming the configurations, the split and its " +
        "blocks, when a configuration is constant at a nonzero value on a training or testing set. Also returns the logit " +
        "distribution, the selected configurations' training and testing Sharpe ratios, the probability of an " +
        "out-of-sample loss and the degradation line. PBO is not a p-value. A pure computation: it reads and writes nothing.",
      inputSchema: z.object({
        configurations: z.array(z.object({
          id: z.string().min(1).max(80),
          returns: z.array(z.number().finite().gte(-1e300).lte(1e300)).min(4).max(250_000),
        }).strict()).min(2).max(1_000)
          .describe("Every configuration tried, each with a unique id and the same number T of aligned per-period returns; at most 500,000 returns in total"),
        blocks: z.number().int().min(2).max(16).optional()
          .describe("An even number of contiguous blocks, 2 to 16, with T >= 2 x blocks. Default: 16 (12,870 splits); at least 20 periods per block are recommended"),
      }).strict(),
    },
    async (input) => {
      try {
        return jsonResult(computeBacktestOverfitting(input));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "compute_deflated_sharpe",
    {
      description:
        "Deflate a selected configuration's Sharpe ratio for the number of configurations tried: the probabilistic " +
        "Sharpe ratio, the expected maximum Sharpe ratio of N unskilled trials, the deflated Sharpe ratio (Bailey and " +
        "Lopez de Prado 2014) and the minimum backtest length (Bailey et al. 2014). Units decide whether the answer means " +
        "anything: every Sharpe ratio is PER PERIOD of the returns, computed as mean / standard deviation (T - 1) with no " +
        "risk-free rate, over the same sample and length for every trial. Divide an annualized Sharpe ratio by " +
        "sqrt(periods per year) and an annualized variance by the periods per year. TradingView's sharpeRatio (2% " +
        "risk-free rate) is not compatible. N must count discarded trials too; group near-duplicate configurations and " +
        "pass the group-level count, because correlated or duplicated trials can bias the result in either direction. " +
        "A pure computation: it reads and writes nothing.",
      inputSchema: {
        returns: z.array(z.number().finite().gte(-1e300).lte(1e300)).min(2).max(100_000)
          .describe("The selected configuration's per-period returns, in one unit, magnitude at most 1e300"),
        trial_sharpes: z.array(z.number().finite().gte(-1e6).lte(1e6)).min(2).max(100_000).optional()
          .describe("Per-period Sharpe ratios (mean / sd with T - 1, no risk-free rate) of every configuration tried, the selected and discarded ones included, over the same sample and length"),
        effective_trial_count: z.number().int().min(2).max(1_000_000_000).optional()
          .describe("With trial_sharpes: the effective number of independent trials, when trials are correlated or grouped"),
        trial_count: z.number().int().min(2).max(1_000_000_000).optional()
          .describe("Instead of trial_sharpes: the number of (effectively independent) configurations tried"),
        trial_sharpe_variance: z.number().finite().nonnegative().max(1e12).optional()
          .describe("With trial_count: the variance of the trials' per-period Sharpe ratios (divide an annualized variance by the periods per year)"),
        periods_per_year: z.number().finite().positive().max(1e8).optional()
          .describe("Annualizes the Sharpe ratio for display, gives the minimum backtest length in periods, and enables the unit checks"),
        target_annual_sharpe: z.number().finite().min(1e-4).max(1e4).optional()
          .describe("The annualized Sharpe ratio the minimum backtest length guards against, from 1e-4 to 1e4. Default: 1"),
      },
    },
    async (input) => {
      try {
        return jsonResult(computeDeflatedSharpe(input));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "compute_reality_check",
    {
      description:
        "Test whether the best of several configurations beats a benchmark once the search over them is accounted for: " +
        "White's Reality Check (2000) and Hansen's test for superior predictive ability (SPA, 2005) by the stationary " +
        "bootstrap. Give every configuration tried, discarded ones included, as per-period returns aligned in time, and " +
        "optionally the benchmark's returns over the same periods (default: zero, testing for a positive mean). " +
        "Performance is the mean return in excess of the benchmark, not risk-adjusted. Returns the Reality Check p-value " +
        "(its best is the configuration with the highest mean difference), SPA's lower, consistent and upper p-values " +
        "(consistent is recommended), the SPA best (highest t) with its mean difference, standard error, t and nominal " +
        "p-value (the p-value had it been the only configuration tried, ignoring the search), and the top configurations " +
        "by t. The mean block length (default round(n^(1/3))) should cover the returns' serial dependence; the p-values " +
        "depend on it and on the draws (default 2,000, Monte Carlo error reported) and seed (fixed default, " +
        "reproducible). Differences, or variation in them, of at most 1e-9 of a configuration's largest return are " +
        "rounding: a configuration identical to the benchmark contributes 0, and one that differs by a constant makes the " +
        "result not evaluable; variation of at most 1e-6 is flagged as nearly constant. A low p-value says the best " +
        "configuration's edge over the benchmark is unlikely to be luck from the search among these configurations, not " +
        "that it is profitable after costs. A pure computation: it reads and writes nothing.",
      inputSchema: z.object({
        configurations: z.array(z.object({
          id: z.string().min(1).max(80),
          returns: z.array(z.number().finite().gte(-1e300).lte(1e300)).min(10).max(100_000),
        }).strict()).min(1).max(1_000)
          .describe("Every configuration tried, each with a unique id and the same number n of aligned per-period returns (10 to 100,000); at most 500,000 returns in total"),
        benchmark: z.array(z.number().finite().gte(-1e300).lte(1e300)).min(10).max(100_000).optional()
          .describe("The benchmark's per-period returns over the same n periods. Default: zero"),
        mean_block: z.number().finite().min(1).optional()
          .describe("The stationary bootstrap's mean block length in periods, from 1 (i.i.d.) to n/2; fractional values are allowed. Default: round(n^(1/3))"),
        draws: z.number().int().min(100).max(10_000).optional()
          .describe("Bootstrap draws, 100 to 10,000. Default: 2,000"),
        seed: z.number().int().min(0).max(4_294_967_295).optional()
          .describe("Seed of the bootstrap's generator. Default: 20261011"),
      }).strict(),
    },
    async (input) => {
      try {
        return jsonResult(computeRealityCheck(input));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "compute_position_size",
    {
      description:
        "Compute a risk-budgeted instrument quantity from entry, stop, explicit execution cost, " +
        "quantity constraints, and fresh quote-to-account currency evidence. The quantity is always " +
        "rounded down and the tool fails closed when conversion evidence or minimum-size capacity is " +
        "missing. It does not access an account or place an order.",
      inputSchema: {
        symbol: SYMBOL_SCHEMA,
        account_currency: z.string().regex(/^[A-Za-z]{3}$/),
        account_equity: z.number().finite().positive(),
        risk_percent: z.number().finite().positive().max(100).optional(),
        risk_amount: z.number().finite().positive().optional(),
        entry_price: z.number().finite().positive(),
        stop_price: z.number().finite().positive(),
        round_trip_cost_price_per_unit: z.number().finite().nonnegative().optional(),
        contract_multiplier: z.number().finite().positive().optional(),
        quantity_step: z.number().finite().positive(),
        minimum_quantity: z.number().finite().positive(),
        maximum_quantity: z.number().finite().positive().optional(),
        quote_to_account_rate: z.number().finite().positive().optional()
          .describe("Account-currency units per one quote-currency unit"),
        conversion_symbol: SYMBOL_SCHEMA.optional(),
        conversion_observed_at: z.string().datetime({ offset: true }).optional(),
        max_conversion_age_seconds: z.number().finite().positive().max(86_400).optional(),
      },
    },
    async (input) => {
      try {
        return jsonResult(computePositionSize(input));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "validate_trade_plan",
    {
      description:
        "Validate a proposed trade plan without changing TradingView, Pine, alerts, orders, " +
        "or journals. Returns structured quality issues and cost-adjusted Target 1 risk/reward.",
      inputSchema: {
        symbol: SYMBOL_SCHEMA,
        timeframe: z.string().regex(/^[A-Za-z0-9]{1,8}$/),
        analysis_id: z.string().regex(/^[\w.:-]{1,80}$/),
        analyzed_at: z.string().datetime({ offset: true }),
        expires_at: z.string().datetime({ offset: true }).optional(),
        bias: z.enum(["bullish", "bearish", "neutral"]),
        entry_low: z.number().positive(),
        entry_high: z.number().positive(),
        confirmation: z.number().positive().optional(),
        invalidation: z.number().positive(),
        stop: z.number().positive(),
        targets: z.array(z.number().positive()).min(1).max(3),
        confidence: z.number().min(0).max(1),
        note: z.string().max(160).optional(),
        current_price: z.number().positive(),
        market_observed_at: z.string().datetime({ offset: true }),
        estimated_round_trip_cost_price: z.number().nonnegative().optional(),
        minimum_risk_reward: z.number().positive().max(10).optional(),
        max_market_age_seconds: z.number().int().positive().max(86_400).optional(),
        events: z.array(z.object({
          name: z.string().min(1).max(160),
          event_at: z.string().datetime({ offset: true }),
          importance: z.enum(["low", "medium", "high"]),
          country: z.string().regex(/^[A-Za-z]{2}$/).optional(),
        })).max(100).optional(),
        event_blackout_before_minutes: z.number().int().nonnegative().max(1440).optional(),
        event_blackout_after_minutes: z.number().int().nonnegative().max(1440).optional(),
        minimum_event_importance: z.enum(["medium", "high"]).optional(),
      },
    },
    async ({
      symbol,
      timeframe,
      analysis_id,
      analyzed_at,
      expires_at,
      bias,
      entry_low,
      entry_high,
      confirmation,
      invalidation,
      stop,
      targets,
      confidence,
      note,
      current_price,
      market_observed_at,
      estimated_round_trip_cost_price,
      minimum_risk_reward,
      max_market_age_seconds,
      events,
      event_blackout_before_minutes,
      event_blackout_after_minutes,
      minimum_event_importance,
    }) => {
      try {
        return jsonResult(validateTradePlan({
          symbol,
          timeframe,
          analysisId: analysis_id,
          analyzedAt: analyzed_at,
          expiresAt: expires_at,
          bias,
          entryLow: entry_low,
          entryHigh: entry_high,
          confirmation,
          invalidation,
          stop,
          targets,
          confidence,
          note,
          currentPrice: current_price,
          marketObservedAt: market_observed_at,
          estimatedRoundTripCostPrice: estimated_round_trip_cost_price ?? 0,
          minimumRiskReward: minimum_risk_reward ?? 1.5,
          maxMarketAgeSeconds: max_market_age_seconds ?? 60,
          events: (events ?? []).map((event) => ({
            name: event.name,
            eventAt: event.event_at,
            importance: event.importance,
            country: event.country,
          })),
          eventBlackoutBeforeMinutes: event_blackout_before_minutes ?? 30,
          eventBlackoutAfterMinutes: event_blackout_after_minutes ?? 15,
          minimumEventImportance: minimum_event_importance ?? "high",
        }));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "get_mtf_overview",
    {
      description:
        "Multi-timeframe overview of one or more symbols WITHOUT touching the user's " +
        "chart: the same indicator fields (default: close, RSI, ADX, ATR, EMA20, SMA50, " +
        "SMA200 and Recommend.* ratings) across several timeframes in a single call — " +
        "pass several symbols to compare majors side by side in one call. Use this for " +
        "top-down analysis (e.g. 1D trend, 240/60 timing) before or instead of " +
        "set_timeframe.",
      inputSchema: {
        symbols: z
          .array(z.string().regex(/^[\w!.:&-]{1,48}$/))
          .min(1)
          .max(MAX_MTF_SYMBOLS)
          .describe("Symbols in EXCHANGE:SYMBOL form, e.g. ['OANDA:EURUSD', 'OANDA:USDJPY']"),
        timeframes: z
          .array(z.enum(MTF_TIMEFRAMES))
          .min(1)
          .max(6)
          .optional()
          .describe("Timeframes (minutes or 1D/1W/1M). Default: ['15','60','240','1D']"),
        fields: z
          .array(z.string().regex(/^[\w.]{1,64}$/))
          .min(1)
          .max(15)
          .optional()
          .describe("Indicator fields without timeframe suffix. Default: common trend/momentum set"),
      },
    },
    async ({ symbols, timeframes, fields }) => {
      try {
        return jsonResult(await scanner.getMtfOverview(symbols, timeframes, fields));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "scan_market",
    {
      description:
        "Screen a market for symbols matching field filters via TradingView's scanner " +
        "API, e.g. RSI < 30 sorted by volume. Markets: 'america', 'japan', 'crypto', " +
        "'forex', 'global', etc. Filter fields use scanner names like 'RSI', 'close', " +
        "'volume', 'change', 'market_cap_basic', 'Recommend.All'.",
      inputSchema: {
        market: z
          .string()
          .regex(/^[a-z]{2,24}$/)
          .describe("Market to screen, e.g. 'japan', 'america', 'crypto', 'forex'"),
        filters: z
          .array(
            z.object({
              field: FIELD_SCHEMA,
              operation: z.enum(SCAN_OPERATIONS),
              value: z
                .union([
                  z.number(),
                  z.string().max(100),
                  z.boolean(),
                  z.array(z.union([z.number(), z.string().max(100)])).max(2),
                ])
                .optional(),
            }),
          )
          .max(20)
          .optional()
          .describe("Conditions, e.g. [{field:'RSI', operation:'less', value:30}]"),
        columns: z
          .array(FIELD_SCHEMA)
          .min(1)
          .max(50)
          .optional()
          .describe("Data fields to return per match"),
        sort_by: FIELD_SCHEMA.optional().describe("Field to sort by, e.g. 'volume'"),
        sort_order: z.enum(["asc", "desc"]).optional().describe("Default: desc"),
        limit: z.number().int().min(1).max(100).optional().describe("Max results. Default: 20"),
      },
    },
    async ({ market, filters, columns, sort_by, sort_order, limit }) => {
      try {
        return jsonResult(
          await scanner.scanMarket({
            market,
            filters,
            columns,
            sortBy: sort_by,
            sortOrder: sort_order,
            limit,
          }),
        );
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "get_moving_average_context",
    {
      description: "Map moving-average settings to native plot values by an explicit study identity and input/plot IDs, not a similar display name. " +
        "V1 supports the observed ten-line Simple Moving Averages study only; other studies remain unmapped. Reports period, SMA method, price source, " +
        "visibility, exact successor-confirmed bar times and the difference between adjacent confirmed values, with elapsed seconds. " +
        "Checks both values against loaded native OHLC when enough history exists. Unknown offsets/sources, study errors, absent exact plot times or " +
        "numeric mismatches never produce a substituted value. Read-only under the chart lock; no chart changes, history loading, scanner fallback, orders or journal writes.",
      inputSchema: {
        symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.enum(CLOSED_MTF_TIMEFRAMES),
        chart_index: z.number().int().nonnegative().optional(),
        count: z.number().int().min(3).max(1000).optional().describe("Loaded native and study rows including the unconfirmed tail. Default: 500"),
      },
    },
    async ({ symbol, expected_timeframe, chart_index, count }) =>
      chartOperations.run(async () => {
        try {
          return jsonResult(await buildMovingAverageContext(tv, {
            symbol,
            expectedTimeframe: expected_timeframe,
            chartIndex: chart_index,
            count
          }));
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "get_ohlcv_key_levels",
    {
      description: "Extract descriptive swing levels directly from successor-confirmed native OHLC, without indicators or scanner fallback. " +
        "Fixed strict 3-left/3-right pivots; earliest seed prices stay fixed when merging within 5 bps. Reports post-confirmation " +
        "touch episodes, confirmed same-side rejections, last-touch times, provenance and filter denominators. " +
        "Uses provider-bound session/timezone/holiday/correction metadata to retain declared closures and exclude missing or unclassified intervals; never assumes generic holidays. " +
        "Read-only on the bound chart; no timeframe changes, history loading, drawings, trading signals or journal writes.",
      inputSchema: {
        symbol: SYMBOL_SCHEMA,
        expected_timeframe: z.enum(CLOSED_MTF_TIMEFRAMES),
        chart_index: z.number().int().nonnegative().optional(),
        count: z.number().int().min(8).max(1000).optional().describe("Loaded native bars including the unconfirmed tail. Default: 500"),
        range_percent: z.number().positive().max(50).optional().describe("Seed levels within this percent of the last confirmed close. Default: 3"),
        limit: z.number().int().min(1).max(100).optional().describe("Nearest levels to return; pre-filter counts remain visible. Default: 30"),
      },
    },
    async ({ symbol, expected_timeframe, chart_index, count, range_percent, limit }) => chartOperations.run(async () => {
      try {
        return jsonResult(await buildOhlcvKeyLevels(tv, { symbol, expectedTimeframe: expected_timeframe,
          chartIndex: chart_index, count, rangePercent: range_percent, limit }));
      } catch (err) { return errorResult(err); }
    }),
  );

  server.registerTool(
    "get_key_levels",
    {
      description:
        "Aggregate key price levels near the current price from ALL price-scale " +
        "indicators on a TradingView chart: plot values whose titles name a level " +
        "(S/R, pivot, VWAP, bands, BOS/CHoCH...), horizontal lines, box/zone edges and " +
        "label prices, each tagged with its source indicator. Oscillator panes (RSI " +
        "etc.) and generic value plots (open/high/low/close mirrors) are excluded. " +
        "Sorted by distance from the current price. Use this instead of manually " +
        "combining get_indicator_values and get_indicator_graphics when you need a " +
        "support/resistance table.",
      inputSchema: {
        range_percent: z
          .number()
          .gt(0)
          .max(50)
          .optional()
          .describe("Only levels within ±this % of the current price. Default: 3"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe("Max levels to return, nearest first. Default: 30"),
        chart_index: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Chart index in a multi-chart layout. Default: the active chart"),
        include_all_plots: z
          .boolean()
          .optional()
          .describe(
            "Include every numeric plot as a level, not just level-named ones. " +
            "Use when an indicator names its S/R plots unusually. Default: false",
          ),
      },
    },
    async ({ range_percent, limit, chart_index, include_all_plots }) =>
      chartOperations.run(async () => {
        try {
        return jsonResult(
          await tv.getKeyLevels({
            rangePercent: range_percent ?? 3,
            limit: limit ?? 30,
            chartIndex: chart_index,
            includeAllPlots: include_all_plots ?? false,
          }),
        );
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "prepare_pine_calendar_update",
    {
      description: "Read a pinned user Pine version with an MCP_CALENDAR_V1 schedule and compare its releases with the economic calendar. Returns expiry, differences, hold reasons and the exact proposed new source for review.",
      annotations: { readOnlyHint: true },
      inputSchema: calendarUpdateSchema,
    },
    async input => {
      try { return jsonResult(await preparePineCalendarUpdate(input, tv, calendar), true); }
      catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "save_pine_calendar_update",
    {
      description: "After the user approves the exact preview hash, recheck the fixed source and calendar, then save a new private copy. Check the returned compilation and readback details. No chart operation.",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      inputSchema: calendarUpdateSchema.extend({ approved_proposal_sha256: calendarDigest, confirm: z.literal(true) }),
    },
    async ({ approved_proposal_sha256, confirm, ...input }) => {
      try {
        if (!confirm) throw new Error("explicit approval is required");
        return jsonResult(await savePineCalendarUpdate(input, approved_proposal_sha256, tv, calendar), true);
      } catch (err) { return errorResult(err); }
    },
  );

  server.registerTool(
    "get_economic_events",
    {
      description:
        "Get economic calendar events (CPI, NFP, central bank decisions, PMIs...) from " +
        "TradingView's public calendar: scheduled time, country/currency, importance, " +
        "forecast/previous/actual values. Use this to check whether upcoming news could " +
        "invalidate a technical setup. Defaults: next 7 days, medium+ importance, " +
        "US/EU/JP/GB.",
      inputSchema: {
        countries: z
          .array(z.string().regex(/^[A-Za-z]{2}$/))
          .min(1)
          .max(30)
          .optional()
          .describe("2-letter country codes, e.g. ['US','JP','EU','GB','DE','CN','AU']. Default: US, EU, JP, GB"),
        from: z
          .string()
          .max(40)
          .optional()
          .describe("Range start, ISO 8601 (e.g. '2026-07-08T00:00:00Z'). Default: now"),
        to: z
          .string()
          .max(40)
          .optional()
          .describe("Range end, ISO 8601. Default: from + 7 days"),
        min_importance: z
          .enum(IMPORTANCE_LEVELS)
          .optional()
          .describe("Minimum importance to include. Default: medium"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe("Max events to return, earliest first. Default: 50"),
      },
    },
    async ({ countries, from, to, min_importance, limit }) => {
      try {
        return jsonResult(
          await calendar.getEvents({
            countries,
            from,
            to,
            minImportance: min_importance,
            limit,
          }),
        );
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    "set_symbol",
    {
      description:
        "Change one TradingView chart to a different symbol, e.g. 'BTCUSD', " +
        "'OANDA:EURUSD', 'NASDAQ:AAPL'. A symbol without an exchange prefix takes the exchange TradingView " +
        "resolves it to, and the result reports that resolved symbol. chart_index selects a pane in multi-chart " +
        "layouts; the active chart is used by default. Waits for the target main series to load before returning.",
      inputSchema: {
        symbol: z
          .string()
          .min(1)
          .describe("Symbol to display, optionally exchange-prefixed; with a prefix it must resolve exactly"),
        chart_index: z.number().int().min(0).optional()
          .describe("Chart index in a multi-chart layout. Default: active chart"),
        wait_for_data: z.boolean().optional()
          .describe("Wait for verified native main-series data. Default: true. False verifies display only."),
      },
    },
    async ({ symbol, chart_index, wait_for_data }) =>
      chartOperations.run(async () => {
        try {
          const context = await tv.getChartContext();
          const selectedIndex = chart_index ?? context.activeChartIndex;
          if (selectedIndex === null) throw new Error("no active chart; provide chart_index explicitly");
          // A change the user asks for, not a research binding: an unprefixed symbol may resolve to any exchange.
          const result = await changeChartState(tv, selectedIndex, { symbol }, {
            exchangeOptional: true, verifyCurrent: true, waitForData: wait_for_data,
          });
          return jsonResult({ ...result.current, changed: result.changed, bars: result.bars,
            dataReady: result.dataReady, transaction: result });
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "set_timeframe",
    {
      description:
        "Change one TradingView chart's timeframe. Examples: '1', '5', '15', '60', " +
        "'240' (minutes), '1D', '1W', '1M'. chart_index selects a pane in multi-chart " +
        "layouts; waits for the target main series to load before returning.",
      inputSchema: {
        resolution: z.string().min(1).describe("Timeframe/resolution string"),
        chart_index: z.number().int().min(0).optional()
          .describe("Chart index in a multi-chart layout. Default: active chart"),
        wait_for_data: z.boolean().optional()
          .describe("Wait for verified native main-series data. Default: true. False verifies display only."),
      },
    },
    async ({ resolution, chart_index, wait_for_data }) =>
      chartOperations.run(async () => {
        try {
          const context = await tv.getChartContext();
          const selectedIndex = chart_index ?? context.activeChartIndex;
          if (selectedIndex === null) throw new Error("no active chart; provide chart_index explicitly");
          const result = await changeChartState(tv, selectedIndex, { resolution }, {
            verifyCurrent: true, waitForData: wait_for_data,
          });
          return jsonResult({ ...result.current, changed: result.changed, bars: result.bars,
            dataReady: result.dataReady, transaction: result });
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  // One optional, bounded number per rule, generated from the rule table so the two cannot drift.
  const tradePlanRulesSchema = z.object(
    Object.fromEntries(
      Object.entries(TRADE_PLAN_RULE_SPECS).map(([name, spec]) => [
        name,
        (spec.integer ? z.number().int() : z.number()).min(spec.min).max(spec.max).optional()
          .describe(`${spec.description} Default: ${spec.default}`),
      ]),
    ),
  ).strict().optional()
    .describe(
      "Overrides of the thresholds the plan is built with. A rule that is left out keeps its default. " +
      "The result lists every applied value in plan.rules.applied and the changed names in plan.rules.overridden.",
    );

  const tradePlanAccountSchema = {
    account_equity: z.number().positive().optional()
      .describe("Account equity in account_currency. Without it the plan is returned unsized."),
    account_currency: z.string().regex(/^[A-Z]{3}$/).optional()
      .describe("Account currency for sizing. Default: USD"),
    quantity_step: z.number().positive().optional()
      .describe("Broker quantity step (e.g. 1000 units). Default: 1"),
    minimum_quantity: z.number().positive().optional()
      .describe("Broker minimum quantity. Default: 1"),
    quote_currency: z.string().regex(/^[A-Z]{3}$/).nullable().optional()
      .describe("Instrument quote currency, if known. Sizing is refused when it cannot be converted to account_currency."),
  };

  server.registerTool(
    "get_market_structure",
    {
      description:
        "Read confirmed market structure from closed native OHLCV: alternating swing highs/lows " +
        "labelled HH/HL/LH/LL, horizontal support/resistance levels with touch and rejection counts, " +
        "BOS/CHoCH events and the last confirmed swing in each direction while it is unbroken. A pivot is reported only " +
        "once the bar after its right flank exists, so nothing here looks ahead. It writes nothing; " +
        "a timeframe that is not displayed needs confirm=true for a temporary switch. " +
        "Analysis only — not a signal and not an order.",
      inputSchema: z.object({
        symbol: SYMBOL_SCHEMA,
        timeframe: z.string().regex(/^[A-Za-z0-9]{1,8}$/).optional()
          .describe("Analysis timeframe, e.g. 15, 60, 240, 1D. Default: 15"),
        chart_index: z.number().int().nonnegative().optional()
          .describe("Chart index from get_chart_context. Default: active chart"),
        count: z.number().int().min(30).max(1000).optional()
          .describe("Closed bars to analyse. Default: 300"),
        confirm: z.boolean().optional()
          .describe("Required when the requested timeframe is not already displayed: it permits a temporary resolution switch that is restored before returning. Default: false"),
      }).strict(),
    },
    async ({ symbol, timeframe, chart_index, count, confirm }) =>
      chartOperations.run(async () => {
        try {
          return jsonResult(await buildChartStructure(tv, { symbol, timeframe, chartIndex: chart_index, count, confirm }));
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "get_trade_plan",
    {
      description:
        "Derive an entry, stop and targets from confirmed structure on the requested timeframe, " +
        "filtered by 1h/4h structural bias, and refuse with a stated reason when the setup is not " +
        "there (no directional structure, stop inside one ATR, first target below the reward/risk " +
        "floor after spread, counter-bias, invalidated structure). Every price carries its basis. " +
        "Returns both a market-on-confirmation and a limit-at-retest entry when either applies; a retest " +
        "limit whose stop is inside the noise is left out, and a second target at or below zero is too, " +
        "each with a warning. " +
        "Analysis only: no order is placed, nothing is automated.",
      inputSchema: z.object({
        symbol: SYMBOL_SCHEMA,
        timeframe: z.string().regex(/^[A-Za-z0-9]{1,8}$/).optional()
          .describe("Analysis timeframe. Default: 15"),
        higher_timeframes: z.array(z.string().regex(/^[A-Za-z0-9]{1,8}$/)).min(0).max(3).optional()
          .describe("Bias timeframes. Default: [\"60\", \"240\"]. Pass [] to skip the bias filter"),
        chart_index: z.number().int().nonnegative().optional(),
        count: z.number().int().min(30).max(1000).optional()
          .describe("Closed bars to analyse. Default: 300"),
        risk_percent: z.number().positive().max(10).optional()
          .describe("Risk per trade as a percentage of equity, used only for sizing. Default: 0.5"),
        min_reward_risk: z.number().min(0).max(20).optional()
          .describe("Reject the plan when cost-adjusted tp1 is below this R multiple. Default: 1"),
        allow_counter_bias: z.boolean().optional()
          .describe("Plan against a contrary 1h/4h bias instead of refusing. Default: false"),
        max_quote_age_ms: z.number().int().positive().optional()
          .describe("Age after which the quote is flagged stale. Default: 60000"),
        rules: tradePlanRulesSchema,
        ...tradePlanAccountSchema,
        confirm: z.boolean().optional()
          .describe("Required when a requested timeframe is not displayed: permits a temporary, verified resolution switch. Default: false"),
      }).strict(),
    },
    async (args) =>
      chartOperations.run(async () => {
        try {
          const account = args.account_equity === undefined
            ? undefined
            : {
                equity: args.account_equity,
                currency: args.account_currency ?? "USD",
                quantity_step: args.quantity_step ?? 1,
                minimum_quantity: args.minimum_quantity ?? 1,
                quote_currency: args.quote_currency ?? null,
              };
          return jsonResult(await buildTradePlanForChart(tv, {
            symbol: args.symbol,
            timeframe: args.timeframe,
            higherTimeframes: args.higher_timeframes,
            chartIndex: args.chart_index,
            count: args.count,
            riskPercent: args.risk_percent,
            minRewardRisk: args.min_reward_risk,
            allowCounterBias: args.allow_counter_bias,
            maxQuoteAgeMs: args.max_quote_age_ms,
            rules: args.rules as Partial<TradePlanRules> | undefined,
            account,
            confirm: args.confirm,
          }));
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "draw_trade_plan_on_chart",
    {
      description:
        "Draw the plan and/or the structure it came from on the chart, then verify the drawing " +
        "appeared: plan entry/stop/target lines, swing labels (HH/HL/LH/LL), scored support and " +
        "resistance zones, BOS/CHoCH markers and trendlines through the last two confirmed swings. " +
        "Layers are opt-in via layers (default: plan only; structure or all for everything). " +
        "Re-drawing the same plan replaces only the overlay this tool created; the user's own drawings " +
        "are never touched. Without confirm=true it only reports what it would draw and remove. " +
        "confirm_chart_switch separately permits a temporary timeframe switch; it does not authorize " +
        "drawing, so previews remain useful without drawing permission. " +
        "A refusal draws no plan layer but still draws any requested structure layer. Structure shapes " +
        "name bars: each is placed on its bar, with the chart's own time conversion on daily and weekly " +
        "charts, and created[].bar_anchor says whether the chart confirmed that bar. A shape on another " +
        "bar fails the drawing and is removed. The overlay is " +
        "capped only when max_chart_shapes or TV_MAX_CHART_SHAPES is configured, keeping the plan first " +
        "and dropping the least important layers; capacity in the result says what fitted.",
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
      inputSchema: z.object({
        symbol: SYMBOL_SCHEMA,
        timeframe: z.string().regex(/^[A-Za-z0-9]{1,8}$/).optional()
          .describe("Analysis timeframe. Default: 15"),
        higher_timeframes: z.array(z.string().regex(/^[A-Za-z0-9]{1,8}$/)).min(0).max(3).optional(),
        chart_index: z.number().int().nonnegative().optional(),
        count: z.number().int().min(30).max(1000).optional(),
        risk_percent: z.number().positive().max(10).optional(),
        min_reward_risk: z.number().min(0).max(20).optional(),
        allow_counter_bias: z.boolean().optional(),
        layers: z.array(z.enum(["plan", "swings", "levels", "breaks", "trendlines", "structure", "all"])).min(1).max(7).optional()
          .describe("What to draw. Default: plan only. structure = swings+levels+breaks+trendlines, all = everything"),
        max_swings: z.number().int().min(1).max(24).optional()
          .describe("Swing labels to draw, most recent first. Default: 12"),
        max_levels: z.number().int().min(1).max(8).optional()
          .describe("Scored support/resistance zones to draw, strongest first. Default: 4"),
        max_breaks: z.number().int().min(1).max(8).optional()
          .describe("Most recent BOS/CHoCH markers to draw. Default: 4"),
        max_chart_shapes: z.number().int().min(3).max(500).optional()
          .describe("Optional total drawing limit, including the user's own. If omitted, no chart-wide cap is applied."),
        confirm_chart_switch: z.boolean().optional()
          .describe("Must be true to permit a temporary timeframe switch. Does not authorize drawing. Default: false"),
        max_quote_age_ms: z.number().int().positive().optional(),
        rules: tradePlanRulesSchema,
        ...tradePlanAccountSchema,
        confirm: z.boolean().optional()
          .describe("Must be true to create or replace drawings. Without it, the tool only previews. Default: false"),
      }).strict(),
    },
    async (args) =>
      chartOperations.run(async () => {
        try {
          const account = args.account_equity === undefined
            ? undefined
            : {
                equity: args.account_equity,
                currency: args.account_currency ?? "USD",
                quantity_step: args.quantity_step ?? 1,
                minimum_quantity: args.minimum_quantity ?? 1,
                quote_currency: args.quote_currency ?? null,
              };
          const result = await buildTradePlanForChart(tv, {
            symbol: args.symbol,
            timeframe: args.timeframe,
            higherTimeframes: args.higher_timeframes,
            chartIndex: args.chart_index,
            count: args.count,
            riskPercent: args.risk_percent,
            minRewardRisk: args.min_reward_risk,
            allowCounterBias: args.allow_counter_bias,
            maxQuoteAgeMs: args.max_quote_age_ms,
            rules: args.rules as Partial<TradePlanRules> | undefined,
            account,
            confirm: args.confirm_chart_switch,
          });
          if (result.status === "confirmation_required" || result.plan === null) return jsonResult(result);
          const plan = result.plan;
          const lastBarAt = plan.snapshot.last_bar_at;
          const anchor = lastBarAt === null ? null : Math.floor(Date.parse(lastBarAt) / 1000);
          const runDraw = () => applyPlanAnnotations(tv, {
            plan,
            symbol: result.symbol,
            timeframe: result.timeframe,
            chartIndex: result.chart_index,
            anchorTime: Number.isFinite(anchor) ? anchor : null,
            analysis: result.structure_analysis,
            layers: resolveAnnotationLayers(args.layers),
            maxSwings: args.max_swings,
            maxLevels: args.max_levels,
            maxBreaks: args.max_breaks,
            maxChartShapes: args.max_chart_shapes,
            confirm: args.confirm === true,
          });
          // Confirmed writes happen with the chart on the analysis timeframe: shape times outside
          // the loaded bars are silently dropped, which would strand swing labels and trendlines.
          const drawing = args.confirm === true
            ? (await withChartOnAnalysisTimeframe(tv, {
                symbol: result.symbol,
                timeframe: result.timeframe,
                chartIndex: result.chart_index,
                confirm: args.confirm_chart_switch === true,
              }, runDraw)).value
            : await runDraw();
          return jsonResult({
            plan,
            drawing,
            structure: result.structure_analysis === null ? null : {
              state: result.structure_analysis.swings.state,
              atr: result.structure_analysis.atr,
              swings: result.structure_analysis.swings.swings.length,
              levels: result.structure_analysis.levels.levels.length,
              breaks: result.structure_analysis.breaks.events.length,
              signature: result.structure_analysis.signature,
            },
            chart_restored: result.chart_restored,
          });
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "get_chart_annotations",
    {
      description:
        "Report which analysis drawing this server owns on one chart, how much of it is still " +
        "present, and how many other shapes (the user's own lines, indicator drawings) exist or have " +
        "been recorded for other charts. Read-only.",
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        symbol: SYMBOL_SCHEMA.optional()
          .describe("Symbol the drawing was made for. Default: the chart's current symbol"),
        timeframe: z.string().regex(/^[A-Za-z0-9]{1,8}$/).optional()
          .describe("Analysis timeframe the drawing was made for. Default: 15, the same analysis timeframe the drawing tools use"),
        chart_index: z.number().int().nonnegative().optional(),
      }).strict(),
    },
    async ({ symbol, timeframe, chart_index }) =>
      chartOperations.run(async () => {
        try {
          const context = await tv.getChartContext();
          const index = chart_index ?? context.activeChartIndex;
          if (index === null) throw new Error("no active chart; provide chart_index explicitly");
          const chart = context.charts.find((item) => item.index === index);
          if (chart === undefined) throw new Error(`chart index ${index} is not in the layout`);
          return jsonResult(await readPlanAnnotations(tv, {
            symbol: symbol ?? chart.symbol,
            timeframe: timeframe ?? "15",
            chartIndex: index,
          }));
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  server.registerTool(
    "clear_chart_annotations",
    {
      description:
        "Remove the analysis drawing this server created on one chart. Only shape ids recorded in " +
        "its own registry are removed, so the user's drawings and indicator output stay untouched. " +
        "Without confirm=true it reports how many shapes it would remove.",
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
      inputSchema: z.object({
        symbol: SYMBOL_SCHEMA.optional()
          .describe("Symbol the drawing was made for. Default: the chart's current symbol"),
        timeframe: z.string().regex(/^[A-Za-z0-9]{1,8}$/).optional()
          .describe("Analysis timeframe the drawing was made for. Default: 15, the same analysis timeframe the drawing tools use"),
        chart_index: z.number().int().nonnegative().optional(),
        confirm: z.boolean().optional().describe("Must be true to remove anything. Default: false"),
      }).strict(),
    },
    async ({ symbol, timeframe, chart_index, confirm }) =>
      chartOperations.run(async () => {
        try {
          const context = await tv.getChartContext();
          const index = chart_index ?? context.activeChartIndex;
          if (index === null) throw new Error("no active chart; provide chart_index explicitly");
          const chart = context.charts.find((item) => item.index === index);
          if (chart === undefined) throw new Error(`chart index ${index} is not in the layout`);
          return jsonResult(await clearPlanAnnotations(tv, {
            symbol: symbol ?? chart.symbol,
            timeframe: timeframe ?? "15",
            chartIndex: index,
            confirm: confirm === true,
          }));
        } catch (err) {
          return errorResult(err);
        }
      }),
  );

  return server;
}

/**
 * A batch response carries each declaration's static fields once, keyed by ID (docs/FORWARD_PERIOD_DESIGN.md, I1).
 * Everything that depends on the point of view stays with each result, which replays as of its own record (H4).
 */
const DECLARATION_STATIC_FIELDS = ["research_id", "series_ids", "from", "to", "protocol_sha256", "hypothesis", "recorded_at", "lead_seconds"] as const;
function shareDeclarationFields<T extends { prior_overlap: { forward_period_declarations?: unknown } }>(results: T[]) {
  const byId: Record<string, Record<string, unknown>> = {};
  const reshaped = results.map((result) => {
    const field = result.prior_overlap.forward_period_declarations as { status: string; listed?: Record<string, unknown>[] } | undefined;
    if (!field || field.status !== "available" || !field.listed) return result;
    const listed = field.listed.map((entry) => {
      const id = entry.declaration_id as string;
      byId[id] ??= { declaration_id: id, ...Object.fromEntries(DECLARATION_STATIC_FIELDS.map((key) => [key, entry[key]])) };
      return Object.fromEntries(Object.entries(entry).filter(([key]) => !(DECLARATION_STATIC_FIELDS as readonly string[]).includes(key)));
    });
    return { ...result, prior_overlap: { ...result.prior_overlap, forward_period_declarations: { ...field, listed } } };
  });
  return { byId, reshaped };
}
