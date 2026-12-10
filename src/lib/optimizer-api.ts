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

   HF01 (F3/F5/F7) — read the per-function notes below; the engine
   (`optimizer.ts`) itself is unchanged, so no search behaviour changes:
   · F3 `evaluateCondition`: out-of-domain points are still clamped to
     the factor bounds, but the result now says so (`clamped: true`,
     `clampedFactors`, `requestedSettings`, `extrapolated: true`).
   · F5 `optimizeResponses`: the engine's 50 ms time floor
     (`deadline = start + max(50, timeLimitMs)`) is surfaced
     (`timeFloorApplied`, `effectiveTimeLimitMs`, warning
     `optimizer.timeFloor50ms`) instead of silently applied.
   · F7 `optimizeResponses`: a cancelled search is flagged top-level
     (`cancelled: true`). The engine still reports
     `status: 'invalid'` with `search.stoppedBy: 'cancel'` for a
     pre-aborted search (changing `status` would need a new
     `OptimizerStatus`, new i18n keys, and the ResponseOptimizer dialog,
     which are outside this worker's scope) — so STATUS ALONE IS
     INSUFFICIENT: consumers must read `cancelled` (or
     `search.stoppedBy === 'cancel'`).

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
/**
 * The optimizer result as this API returns it. It is the engine's
 * `OptimizerResult` plus three HF01 flags that the engine type does not
 * carry (the engine file is unchanged):
 * · `cancelled` (F7): true exactly when `search.stoppedBy === 'cancel'`.
 *   A cancelled search keeps the engine's `status` ('invalid' when
 *   nothing was evaluated, 'limit' when it stopped mid-search), so
 *   check this flag, never `status`, to tell "cancelled" from "invalid".
 * · `effectiveTimeLimitMs` / `timeFloorApplied` (F5): the deadline the
 *   engine actually used. `timeFloorApplied` is true when the caller
 *   asked for less than the 50 ms floor; the warning
 *   `optimizer.timeFloor50ms` is appended to `warnings` in that case.
 */
export interface OptimizeResult extends OptimizerResult {
  cancelled: boolean;
  effectiveTimeLimitMs: number;
  timeFloorApplied: boolean;
}

export function optimizeResponses(
  models: StoredModel[],
  responses: ResponseSettings[],
  factors: FactorSettings[],
  options: OptimizeOptions = {},
): OptimizeResult {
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
  const result = engineOptimize(models, responses, factors, settings);
  // F5: the engine clamps the deadline to max(50, timeLimitMs) with no
  // signal; surface it. F7: flag cancellation top-level (see the
  // `OptimizeResult` doc — `status` alone cannot distinguish it).
  const requestedMs = options.timeLimitMs ?? DEFAULT_OPTIMIZER_SETTINGS.timeLimitMs;
  const timeFloorApplied = requestedMs < 50;
  return {
    ...result,
    cancelled: result.search.stoppedBy === 'cancel',
    effectiveTimeLimitMs: Math.max(50, requestedMs),
    timeFloorApplied,
    warnings: timeFloorApplied ? [...result.warnings, 'optimizer.timeFloor50ms'] : result.warnings,
  };
}

/**
 * The profiler point as this API returns it: the engine's `Solution`
 * plus the HF01 clamp-and-flag fields (F3). The engine still clamps
 * an out-of-domain point to the factor bounds (it never evaluates
 * outside the domain); what changes is that the clamping is now
 * VISIBLE instead of silent:
 * · `clamped: true` and `clampedFactors: string[]` name the factors
 *   whose requested value lay outside [lower, upper] (fixed and
 *   categorical factors are never "clamped" this way);
 * · `requestedSettings` is the point as the caller typed it, while
 *   `settings` is the point actually evaluated (the clamped one);
 * · `extrapolated` is forced to true when anything was clamped —
 *   the engine reports false there because the evaluated (clamped)
 *   point sits inside the fitted range, which hid the extrapolation.
 * A point inside the domain is returned exactly as the engine scored
 * it (no extra fields set, `clamped: false`, `clampedFactors: []`).
 * In-domain snapping to a discrete step is NOT clamping and is not
 * flagged here (that is the engine's documented `resolvePoint` rule).
 */
export interface EvaluatedCondition extends Solution {
  clamped: boolean;
  clampedFactors: string[];
  requestedSettings: Record<string, number | string>;
}

export function evaluateCondition(
  models: StoredModel[],
  responses: ResponseSettings[],
  factors: FactorSettings[],
  point: Record<string, number | string>,
  options: { alpha?: number; requireAllFactors?: boolean; allowExtrapolation?: boolean } = {},
): EvaluatedCondition | null {
  if (!models.length) {
    throw new SharedExecutionError('opt.noModels', 'At least one fitted model is required to evaluate a condition.', { field: 'models' });
  }
  const solution = engineEvaluateCondition(models, responses, factors, point, {
    alpha: options.alpha ?? 0.05,
    requireAllFactors: options.requireAllFactors ?? false,
    allowExtrapolation: options.allowExtrapolation ?? true,
  });
  if (!solution) return null;
  // F3: detect clamping against the factor bounds. `resolvePoint` in
  // the engine clamps a numeric value to [lower, upper]; compare the
  // requested value with the bounds (not with the result) so a point
  // that lands exactly on a bound by request is not misreported.
  const clampedFactors = factors
    .filter((factor) => !factor.fixed && factor.kind !== 'categorical')
    .filter((factor) => {
      const requested = point[factor.name];
      return typeof requested === 'number' && Number.isFinite(requested)
        && (requested < factor.lower || requested > factor.upper);
    })
    .map((factor) => factor.name);
  return {
    ...solution,
    clamped: clampedFactors.length > 0,
    clampedFactors,
    requestedSettings: { ...point },
    ...(clampedFactors.length > 0 ? { extrapolated: true } : {}),
  };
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
