/* ─────────────────────────────────────────────────────────────────────────
   Target repo path: src/lib/model-api.ts  (NEW file)
   Baseline: HyangDan2/PKPilot0018 @ de67c1c32ecb0b4ad66848fcd841bb609872e291
   Work order: WO-STATELIA-MCP-01, Phase C (PO-approved, D1–D6).
   Branch (created separately by the coordinator): feat/shared-analysis-api

   The model lifecycle API: stateless wrappers over `modelStore.ts` and
   `predictionAdapter.ts` / `modelPredictor.ts`. No autosave, no
   localStorage, no mutation of the caller's models: every function takes
   values in and returns values out. The caller stores what it wants
   (the GUI autosaves via `upsertAutoStoredModel`; the API never does).

   Models are treated as immutable: the prediction adapter caches by
   object identity (WeakMap) and does not detect in-place mutation, so
   callers must not mutate a model after passing it in — `refitModel`
   returns a new object instead.

   Node/DOM-free: no window/document/localStorage/IndexedDB/navigator/fetch,
   no new runtime dependencies, no MCP imports.
   ───────────────────────────────────────────────────────────────────────── */

import type { Worksheet } from '../types';
import {
  createStoredModel,
  modelStaleness,
  refitStoredModel,
  ModelRefitError,
  type StoredModel,
  type StoredModelDraft,
  type StalenessReport,
} from './modelStore';
import { checkCompatibility, predictStoredModel, type PredictionResult } from './modelPredictor';
import { createPredictionAdapter, crossCheck, type AdapterEvaluation, type CrossCheck } from './predictionAdapter';
import { SharedExecutionError } from './shared-execution';

export type { StoredModel, StoredModelDraft, PredictionResult, AdapterEvaluation, CrossCheck, StalenessReport };

/**
 * Create a stored model from a draft. Pure: id `mdl-<base36>-<seq>`, name
 * falls back to `defaultModelName`. NO autosave, NO storage write — the
 * caller stores the returned value.
 */
export function createModel(draft: StoredModelDraft, name?: string): StoredModel {
  if (!draft || typeof draft !== 'object' || draft.format !== 'sigrun-model') {
    throw new SharedExecutionError('model.invalidDraft', 'The model draft is not a sigrun-model draft.', { field: 'draft' });
  }
  return createStoredModel(draft, name ?? '');
}

/**
 * Validate a model against a worksheet: is the data behind it still
 * exactly the data it was fitted on? Returns the staleness report
 * (`fresh` / `stale` / `missing-data` / `untracked`) plus the
 * compatibility report (missing columns, wrong types, missing levels).
 * Never throws for a stale model — staleness is data, not an exception.
 */
export function validateModel(
  model: StoredModel,
  worksheet: Worksheet,
): { staleness: StalenessReport; compatibility: ReturnType<typeof checkCompatibility> } {
  const staleness = modelStaleness(model, [worksheet]);
  const compatibility = checkCompatibility(model, worksheet.columns);
  return { staleness, compatibility };
}

/**
 * Predict at one point (actual units by default). Returns raw numbers or
 * null — never formatted strings. CI needs covariance + residual df; PI
 * additionally needs mse; non-finite interval half-widths are reported as
 * issues (`model.interval.nonFinite`), not numbers.
 */
export function predict(
  model: StoredModel,
  point: Record<string, number | string>,
  options: { alpha?: number; mode?: 'actual' | 'coded' } = {},
): PredictionResult {
  return predictStoredModel(model, point, { alpha: options.alpha ?? 0.05, mode: options.mode ?? 'actual' });
}

/** The adapter view of the same prediction (cached per model object). */
export function predictWithAdapter(
  model: StoredModel,
  point: Record<string, number | string>,
  options: { alpha?: number } = {},
): AdapterEvaluation {
  return createPredictionAdapter(model).evaluate(point, options.alpha ?? 0.05);
}

/**
 * Guard that the adapter path and the Model Manager path agree at one
 * point (value, se, CI half-width, PI, issues, non-estimable — 1e-12
 * relative tolerance). A mismatch here is a claim about the two paths
 * disagreeing, not about either path being right.
 */
export function checkPredictionConsistency(
  model: StoredModel,
  point: Record<string, number | string>,
  alpha = 0.05,
): CrossCheck {
  return crossCheck(model, point, alpha);
}

/**
 * Re-fit a stored model against a worksheet. The terms and the response
 * are the model's own; values are read from the sheet by column id
 * (name fallback). Throws a structured `model.track.*` / `model.structure`
 * error instead of fitting something else. Preserves r2pred/f/p from the
 * old model (see `refitStoredModel`).
 */
export function refitModel(model: StoredModel, worksheet: Worksheet, analysisId?: string): StoredModel {
  try {
    return refitStoredModel(model, worksheet, analysisId);
  } catch (error) {
    if (error instanceof ModelRefitError) {
      throw new SharedExecutionError(error.code, error.message, {
        details: { modelId: model.id, ...(error.detail ?? {}) },
      });
    }
    throw new SharedExecutionError('model.refitFailed', 'The model could not be re-fitted.', {
      details: { modelId: model.id },
    });
  }
}

/**
 * Input problems for a point, without evaluating (empty when usable).
 * Lets a caller validate a profiler point before spending a prediction.
 */
export function validatePoint(model: StoredModel, point: Record<string, number | string>): string[] {
  return createPredictionAdapter(model).validate(point);
}

/** The actual-unit range the model was fitted on, when it is known. */
export function fittedRange(model: StoredModel, name: string): [number, number] | null {
  return createPredictionAdapter(model).fittedRange(name);
}
