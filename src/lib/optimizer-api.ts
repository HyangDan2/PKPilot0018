/* ─────────────────────────────────────────────────────────────────────────
   Target repo path: src/lib/optimizer-api.ts  (NEW file)
   Baseline: HyangDan2/PKPilot0018 @ de67c1c32ecb0b4ad66848fcd841bb609872e291
   Work order: WO-STATELIA-MCP-01, Phase C (PO-approved, D1–D6).
   Branch (created separately by the coordinator): feat/shared-analysis-api

   The multi-response optimization API: thin, deterministic wrappers over
   `optimizer.ts`. The API exposes the synchronous `optimize()` and lets
   the caller choose async wrapping; `optimizeAsync`'s `setTimeout(0)`
   yield is a scheduling aid for the GUI, not part of the computation.

   Determinism: a fixed seed reproduces the same answer (`mulberry32`;
   default seed 20261124). `AbortSignal` and `timeLimitMs` are exposed on
   every call; `reachedLimit` reports `budget | time | cancel` via the
   result's `search.stoppedBy`. Fitted models only; rank-deficient models
   are refused (non-estimable coefficient → `opt.issue.nonEstimable`).
   A non-compliant point is never `recommended`.

   Node/DOM-free: no window/document/localStorage/IndexedDB/navigator/fetch,
   no new runtime dependencies, no MCP imports. (`optimizer.ts` itself uses
   `Date.now()` for elapsed time and `setTimeout(0)` only in `optimizeAsync`;
   the synchronous path used here takes no wall-clock dependency for its
   result — only for its reported `elapsedMs`.)
   ───────────────────────────────────────────────────────────────────────── */

import type { StoredModel } from './modelStore';
import {
  evaluateCondition as engineEvaluateCondition,
  optimize as engineOptimize,
  responseProblems,
  suggestResponseLimits,
  defaultFactorSettings,
  defaultResponseSettings,
  sharedFactorNames,
  type Problem,
} from './optimizer';
import {
  DEFAULT_OPTIMIZER_SETTINGS,
  type FactorSettings,
  type OptimizerResult,
  type OptimizerSettings,
  type ResponseSettings,
  type Solution,
} from './optimizationTypes';
import { SharedExecutionError } from './shared-execution';

export type { FactorSettings, OptimizerResult, OptimizerSettings, ResponseSettings, Solution };
export { DEFAULT_OPTIMIZER_SETTINGS, defaultFactorSettings, defaultResponseSettings, sharedFactorNames };

export interface OptimizeOptions extends Partial<OptimizerSettings> {
  /** Cooperative cancellation; honoured at chunk boundaries. */
  signal?: AbortSignal;
}

/**
 * Optimize several fitted responses together. Returns the raw
 * `OptimizerResult` (solutions, search report, warnings, issues) — the
 * GUI formats it into cards; the API returns it as-is. Throws a
 * structured error when no models are given; a malformed problem is
 * reported in the result itself (`status: 'invalid'` + `issues`), not
 * thrown, because "nothing satisfies the spec" is an answer, not a crash.
 */
export function optimizeResponses(
  models: StoredModel[],
  responses: ResponseSettings[],
  factors: FactorSettings[],
  options: OptimizeOptions = {},
): OptimizerResult {
  if (!models.length) {
    throw new SharedExecutionError('opt.noModels', 'At least one fitted model is required to optimize.', { field: 'models' });
  }
  if (!responses.length) {
    throw new SharedExecutionError('opt.noResponses', 'At least one response setting is required to optimize.', { field: 'responses' });
  }
  const settings: Partial<OptimizerSettings> = {
    ...options,
    // Deterministic default: the engine default seed 20261124. A caller
    // that passes no seed gets a reproducible answer, not a random one.
    seed: options.seed ?? DEFAULT_OPTIMIZER_SETTINGS.seed,
  };
  return engineOptimize(models, responses, factors, settings);
}

/**
 * Score one condition (the profiler's live point) with the same scoring
 * as the search. Defaults: `requireAllFactors: false`,
 * `allowExtrapolation: true`, `checkCompatibility: false` — it displays
 * any condition the reader can type, flags the extrapolated ones, and
 * blocks a response whose model needs a factor that is not on screen.
 * Returns null when no model can evaluate the point at all.
 */
export function evaluateCondition(
  models: StoredModel[],
  responses: ResponseSettings[],
  factors: FactorSettings[],
  point: Record<string, number | string>,
  options: { alpha?: number; requireAllFactors?: boolean; allowExtrapolation?: boolean } = {},
): Solution | null {
  if (!models.length) {
    throw new SharedExecutionError('opt.noModels', 'At least one fitted model is required to evaluate a condition.', { field: 'models' });
  }
  return engineEvaluateCondition(models, responses, factors, point, {
    alpha: options.alpha ?? 0.05,
    requireAllFactors: options.requireAllFactors ?? false,
    allowExtrapolation: options.allowExtrapolation ?? true,
  });
}

/**
 * Why a response definition cannot take part, by model id (i18n keys,
 * empty when it can). Use before `optimizeResponses` to fail fast with a
 * readable cause instead of an `invalid` result.
 */
export function checkResponseDefinitions(responses: ResponseSettings[]): Record<string, string[]> {
  return responseProblems(responses);
}

/** Suggested spec limits for a response, from the model's fitted range. */
/**
 * Suggested spec limits for each response, from the models' fitted ranges.
 * The engine needs the full context (models + responses + factors) to
 * propose limits, so the wrapper takes the same three arguments.
 */
export function suggestLimits(
  models: StoredModel[],
  responses: ResponseSettings[],
  factors: FactorSettings[],
): ResponseSettings[] {
  return suggestResponseLimits(models, responses, factors);
}

export type { Problem };
