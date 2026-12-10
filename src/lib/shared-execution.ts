/* ─────────────────────────────────────────────────────────────────────────
   Target repo path: src/lib/shared-execution.ts  (NEW file)
   Baseline: HyangDan2/PKPilot0018 @ de67c1c32ecb0b4ad66848fcd841bb609872e291
   Work order: WO-STATELIA-MCP-01, Phase C (PO-approved, D1–D6).
   Branch (created separately by the coordinator): feat/shared-analysis-api

   THE single shared execution core (PO directive, mandatory).

   D1 AUDIT UPDATE (Worker 1, 2026-12-10, work/audit15/AUDIT15.md): the 15
   formerly-CONDITIONAL analyses are now audited — final 41 = SUPPORTED 16,
   SWC 25, CONDITIONAL 0, UNSUPPORTED 0. All 41 are executed here.

   GUI Input Adapter → Shared Analysis Execution → Sigrdrifa Engine → GUI Formatter
   External API      → Shared Analysis Execution → Sigrdrifa Engine → Raw Result

   This module owns, for BOTH the GUI (`analyses.ts` `run()`) and the Shared
   API (`shared-api.ts` `runAnalysis()`):
     · parameter normalization (defaults, type coercion),
     · missing-value handling (non-numbers → null; finite filtering inside
       the engine's `clean()` — never here),
     · column selection (id first, name fallback — see D5 notes below),
     · model term resolution (catalog + hierarchy + pooling, pure),
     · statistical execution (direct engine calls, never `def.run()` output),
     · numerical result generation (raw engine objects, unrounded).

   GUI/API differences are limited to I/O representation and application
   state: the GUI formats the raw payload into `Block[]` (in `analyses.ts`);
   the API wraps it in the D6 envelope (in `shared-api.ts`). Neither path
   re-implements, re-validates, or re-executes a statistic.

   Node/DOM-free: no window/document/localStorage/IndexedDB/navigator/fetch,
   no `Math.random` (seeded generators only, via the engines), no new runtime
   dependencies, no MCP imports. This module never imports `analyses.ts`
   (that would be a cycle: `analyses.ts` imports this module); the registry
   `SlotDef[]` it needs is passed in as a value by the caller.

   D4 (DEFERRED): duplicated t-CDF / incomplete-beta / logGamma helpers in
   `glm.ts` / `doe.ts` / `analyses.ts` are NOT consolidated here and NO stats
   formula or numeric result is changed. Where the GUI previously used a
   local helper for a presentation-side quantity (e.g. the ANOVA group-mean
   t-critical value), that computation stays in the GUI formatter in
   `analyses.ts`; this module returns the engine objects only.

   D5 (Compatibility First): column resolution here is id-first, then name
   (the same fallback `refitStoredModel` uses). The GUI's `findColumn` is
   id-only; the API rule is a deliberate, documented superset — it never
   renumbers a column and never invents an id. Worksheet mutation payloads
   (`sheetPatch` / `newSheet`) preserve every incoming column id and only
   allocate a fresh `C<n>` id for a newly created column, picking the lowest
   unused number (the legacy `withColumn` rule, kept verbatim).
   ───────────────────────────────────────────────────────────────────────── */

import type { Column, Worksheet } from '../types';
import type { SlotDef } from './analysis-registry';
import { ANALYSIS_REGISTRY } from './analysis-registry';
import type { ModelSettings } from './modelSettings';
import {
  adNormality,
  anovaOneWay,
  clean,
  mean,
  pairedT,
  regress,
  stdev,
  summarize,
  tTest1,
  tTest2,
  tukeyHSD,
  type ADResult,
  type Alt,
  type AnovaTable,
  type Group,
  type RegressionResult,
  type Summary,
  type TTestResult,
  type TukeyResult,
} from './stats';
import { normalInv } from './dist';
import {
  analyzeFactorial,
  analyzeRsm,
  boxBehnkenDesign,
  buildRsmModel,
  ccdDesign,
  designWorksheet,
  factorialDesign,
  rsmPredictSurface,
  type FactorialAnalysis,
  type RsmAnalysis,
  type RsmModelPayload,
  type RsmSurface,
} from './doe';
import { cellMeans, fitGlm, type GlmResult, type ModelFactor, type ModelTerm } from './glm';
import {
  cChart,
  imrChart,
  npChart,
  pChart,
  uChart,
  xbarRCharts,
  xbarSCharts,
  SpcValidationError,
  type SpcResult,
} from './spc';
import { capability, type CapabilityResult, type SigmaMethod } from './capability';
import { capabilitySixpack, type SixpackResult } from './sixpack';
import { nonnormalCapability, type NonnormalDist, type NonnormalFit } from './nonnormal';
import {
  fitLognormalReliability,
  fitWeibull,
  type LognormalReliability,
  type WeibullInput,
  type WeibullResult,
} from './reliability';
import { evaluateFormula } from './calc';
import { generateRandom, type RandomKind } from './random';
import { gageRR, type GrrResult, type GrrRow } from './gagerr';
import { histogramBins, histogramCurve } from './charts';
import { powerCurve, solvePower, type PowerMethod, type PowerSolution, type PowerSpec } from './power';
import {
  draftFromGlm,
  draftFromRegression,
  draftFromRsmPayload,
  termsFromDesign,
  type StoredModelDraft,
} from './modelStore';
import {
  buildRsmCatalog,
  buildTermCatalog,
  formulaPreview,
  resolveModelSelection,
  termId,
  type HierarchyMode,
  type HierarchyResult,
  type TermCatalog,
} from './modelTerms';
import { fitWithPooling, saturatedReport, type PoolingResult, type SaturatedReport } from './errorPooling';
import { compareFits, type ModelComparison } from './modelComparison';

/* ── structured errors ────────────────────────────────────────────────── */

/** Stable, machine-readable error codes. The `code` is the contract; the
 *  `message` is a human-readable English rendering of the same fact (the GUI
 *  localises by code, the API returns both). No error is ever a bare string. */
export class SharedExecutionError extends Error {
  readonly code: string;
  /** Slot key / parameter path the error is about, when it has one. */
  readonly field?: string;
  /** Extra structured detail (e.g. `{ terms: [...] }`, `{ max: 36 }`). */
  readonly details?: Record<string, unknown>;
  /** Input errors are deterministic: retrying the same call cannot succeed. */
  readonly retryable: boolean;
  constructor(code: string, message: string, opts: { field?: string; details?: Record<string, unknown>; retryable?: boolean } = {}) {
    super(message);
    this.name = 'SharedExecutionError';
    this.code = code;
    this.field = opts.field;
    this.details = opts.details;
    this.retryable = opts.retryable ?? false;
  }
}

/** The 15 analyses audited in Phase C (Worker 1, D1 audit 2026-12-10):
 *  10 SUPPORTED + 5 SWC, 0 CONDITIONAL remain. This table records the
 *  audited engine behind each one and the API precondition the audit
 *  attached to it. There is no longer any analysis whose engine is
 *  unaudited; `executeRaw` therefore has no not-supported branch. */
export const AUDITED_15_ENGINES: Readonly<Record<string, { engine: string; entry: string; verdict: 'SUPPORTED' | 'SWC'; precondition: string }>> = {
  imr: { engine: './spc', entry: 'imrChart', verdict: 'SUPPORTED', precondition: 'API enforces n >= 5 (registry parity; engine has no minimum-n throw)' },
  xbarr: { engine: './spc', entry: 'xbarRCharts', verdict: 'SUPPORTED', precondition: 'surface subgroupSummary (skipped/leftover/missing rows)' },
  xbars: { engine: './spc', entry: 'xbarSCharts', verdict: 'SUPPORTED', precondition: 'surface subgroupSummary; group-id mode gives varying n_i' },
  pchart: { engine: './spc', entry: 'pChart', verdict: 'SUPPORTED', precondition: 'map SpcValidationError issues to structured errors' },
  npchart: { engine: './spc', entry: 'npChart', verdict: 'SUPPORTED', precondition: 'map SpcValidationError issues to structured errors' },
  cchart: { engine: './spc', entry: 'cChart', verdict: 'SUPPORTED', precondition: 'map SpcValidationError issues to structured errors' },
  uchart: { engine: './spc', entry: 'uChart', verdict: 'SUPPORTED', precondition: 'map SpcValidationError issues to structured errors' },
  capability: { engine: './capability', entry: 'capability', verdict: 'SUPPORTED', precondition: 'documented NaN conventions (one-sided specs, no target) map to null per D6' },
  histogram: { engine: './charts', entry: 'histogramBins', verdict: 'SUPPORTED', precondition: 'clean() to finite values before histogramBins (NaN input throws TypeError)' },
  gagerr: { engine: './gagerr', entry: 'gageRR', verdict: 'SUPPORTED', precondition: 'ANOVA f/p NaN by design for repeat/total rows map to null per D6' },
  sixpack: { engine: './sixpack', entry: 'capabilitySixpack', verdict: 'SWC', precondition: 'strip ad.cdf closure; expose scalar AD fields' },
  capnonnormal: { engine: './nonnormal', entry: 'nonnormalCapability', verdict: 'SWC', precondition: 'strip fit.cdf/pdf/quantile + percentile closures; expose params/AD/percentiles as scalars' },
  weibull: { engine: './reliability', entry: 'fitWeibull', verdict: 'SWC', precondition: 'strip 5 closures; percentile(p>=1) returns Infinity and must never be emitted; censored fits run a 300-rep deterministic bootstrap' },
  calculator: { engine: './calc', entry: 'evaluateFormula', verdict: 'SWC', precondition: 'Worksheet-in/out transform; JSON sheet representation per D5' },
  random: { engine: './random', entry: 'generateRandom', verdict: 'SWC', precondition: 'require an explicit seed (engine default is Date.now())' },
};

/** Kept as an empty record for API compatibility: no analysis is
 *  conditional any more. (Previously: CONDITIONAL_ANALYSES.) */
export const CONDITIONAL_ANALYSES: Readonly<Record<string, { engine: string; entry: string; reason: string }>> = {};

/** All 41 analysis ids the shared execution core supports (D1 final audit:
 *  16 SUPPORTED + 25 SWC, 0 CONDITIONAL, 0 UNSUPPORTED). */
/** All 41 analysis ids the shared execution core supports (D1 final audit:
 *  16 SUPPORTED + 25 SWC, 0 CONDITIONAL, 0 UNSUPPORTED). Derived from the
 *  single registry (HF01 FIX-04) — there is no second, manually
 *  maintained id list; adding an entry to `analysis-registry.ts` is what
 *  makes an analysis supported. */
export const SUPPORTED_ANALYSIS_IDS: readonly string[] = ANALYSIS_REGISTRY.map((entry) => entry.id);

export const POWER_METHOD_BY_ID: Readonly<Record<string, PowerMethod>> = {
  power1t: 'oneT',
  power2t: 'twoT',
  powerpaired: 'paired',
  poweranova: 'anova',
  powerprop1: 'oneProp',
  powerprop2: 'twoProp',
};

/** Parse an engine string-code (`code` or `code|k=v|k=v`) into parts. */
function parseEngineCode(message: string): { code: string; params: Record<string, string> } {
  const [code, ...rest] = message.split('|');
  const params: Record<string, string> = {};
  rest.forEach((part) => {
    const at = part.indexOf('=');
    if (at > 0) params[part.slice(0, at)] = part.slice(at + 1);
  });
  return { code, params };
}

/** Map a thrown engine / validation error to a structured error. Engine
 *  string codes are preserved verbatim as `code` for traceability. */
export function toSharedError(error: unknown, analysisId: string): SharedExecutionError {
  if (error instanceof SharedExecutionError) return error;
  if (error instanceof SpcValidationError) {
    return new SharedExecutionError('spc.invalid', 'The control-chart input failed validation.', {
      details: { analysisId, issues: error.issues },
    });
  }
  if (error instanceof Error) {
    const { code, params } = parseEngineCode(error.message);
    // Engine codes that are really "this number does not exist".
    const numericalFailure: Record<string, string> = {
      'res.constantPredictor': 'A predictor never changes, so the design is singular.',
      'singular-matrix': 'The design matrix is singular.',
      'not-enough-data': 'Not enough complete rows for the requested fit.',
      'glm.noDf': 'No residual degrees of freedom left to test against.',
      'glm.noData': 'No usable rows for the fit.',
      'glm.noTerms': 'The model has no terms left to fit.',
      'power.unreachable': 'The requested power cannot be reached for this design.',
      'power.needDifference': 'A difference to solve for is required.',
    };
    const message = numericalFailure[code]
      ?? (code.startsWith('res.') || code.startsWith('model.') || code.startsWith('glm.') || code.startsWith('power.')
        ? `Engine refused the run: ${code}`
        : error.message);
    return new SharedExecutionError(code, message, {
      details: { analysisId, ...(Object.keys(params).length ? { params } : {}) },
    });
  }
  return new SharedExecutionError('execution.failed', 'The analysis failed for an unknown reason.', {
    details: { analysisId },
  });
}

/* ── parameter normalization & validation (shared by GUI and API) ────── */

export interface ValidationIssue {
  code: string;
  field: string;
  message: string;
}

/**
 * Fill slot defaults and coerce JSON-ish dialog values to the slot's kind.
 * This is the ONE place defaults are applied: the GUI dialog and the API
 * both go through it, so a missing slot means the same thing on both paths.
 * Values the dialog already holds (e.g. a stored `values` record) pass
 * through unchanged apart from default-filling and coercion.
 */
export function normalizeParams(slots: SlotDef[], values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...values };
  slots.forEach((slot) => {
    const raw = out[slot.key];
    if (raw === undefined || raw === null) {
      if (slot.defaultValue !== undefined) out[slot.key] = slot.defaultValue;
      else if (slot.kind === 'vars') out[slot.key] = [];
      else if (slot.kind === 'check') out[slot.key] = false;
      else if (slot.kind === 'model') out[slot.key] = null;
      else out[slot.key] = slot.kind === 'num' ? 0 : '';
      return;
    }
    if (slot.kind === 'num' && typeof raw === 'string') {
      const n = Number(raw);
      out[slot.key] = Number.isFinite(n) ? n : raw;
    }
    if (slot.kind === 'check' && typeof raw !== 'boolean') {
      out[slot.key] = raw === 'true' || raw === 1;
    }
    if (slot.kind === 'vars' && typeof raw === 'string') out[slot.key] = raw ? [raw] : [];
  });
  return out;
}

/**
 * Slot-level validation, shared by both paths. The API treats every issue
 * as a rejection (D6); the GUI keeps its historical behaviour — it clamps
 * out-of-range numbers and missing columns are still refused by the engine
 * with the same codes — so this function reports issues without throwing,
 * and each caller decides what a rejection means. It never invents a value.
 */
export function validateParams(slots: SlotDef[], values: Record<string, unknown>): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  slots.forEach((slot) => {
    const v = values[slot.key];
    if (slot.required) {
      const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
      if (empty) issues.push({ code: 'validation.required', field: slot.key, message: `Slot '${slot.key}' is required.` });
    }
    if (slot.kind === 'num' && typeof v === 'number' && Number.isFinite(v)) {
      if (slot.min !== undefined && v < slot.min) issues.push({ code: 'validation.range', field: slot.key, message: `Slot '${slot.key}' is below its minimum ${slot.min}.` });
      if (slot.max !== undefined && v > slot.max) issues.push({ code: 'validation.range', field: slot.key, message: `Slot '${slot.key}' is above its maximum ${slot.max}.` });
    }
    if (slot.kind === 'select' && slot.options && typeof v === 'string' && v !== '') {
      if (!slot.options.some((o) => o.value === v)) issues.push({ code: 'validation.option', field: slot.key, message: `Slot '${slot.key}' has an unknown option '${v}'.` });
    }
  });
  return issues;
}

/* ── column selection & missing-value handling (shared by GUI and API) ── */

/** Id lookup, case-insensitive, exactly as the GUI registry does it. */
export function findColumnById(sheet: Worksheet, ref: unknown): Column | undefined {
  if (typeof ref !== 'string') return undefined;
  return sheet.columns.find((c) => c.id.toLowerCase() === ref.toLowerCase());
}

/**
 * D5 column resolution: column id first, column name as fallback (the same
 * fallback `refitStoredModel` uses). A name match is only used when no id
 * matches, and it is reported in the result's `warnings` by the caller when
 * it matters (model paths). No id is ever invented or renumbered here.
 */
export function resolveColumn(sheet: Worksheet, ref: unknown): { column: Column | undefined; matchedBy: 'id' | 'name' | 'none' } {
  const byId = findColumnById(sheet, ref);
  if (byId) return { column: byId, matchedBy: 'id' };
  if (typeof ref === 'string' && ref) {
    const byName = sheet.columns.find((c) => c.name === ref);
    if (byName) return { column: byName, matchedBy: 'name' };
  }
  return { column: undefined, matchedBy: 'none' };
}

/** Column references held by one slot. A bare string is one reference;
 *  duplicates (case-insensitive) are dropped — the registry's `refList`
 *  rule, shared verbatim so saved single-value projects still re-run. */
export function refList(values: Record<string, unknown>, key: string): string[] {
  const raw = values[key];
  const list: unknown[] = typeof raw === 'string' ? [raw] : Array.isArray(raw) ? raw : [];
  const out: string[] = [];
  list.forEach((item) => {
    if (typeof item !== 'string' || !item) return;
    if (out.some((ref) => ref.toLowerCase() === item.toLowerCase())) return;
    out.push(item);
  });
  return out;
}

/** Numeric view of a column: numbers stay (including non-finite ones — the
 *  engine's `clean()` decides what counts), everything else is missing. */
export function numericValues(sheet: Worksheet, ref: unknown): (number | null)[] {
  const col = findColumnById(sheet, ref);
  return col ? col.values.map((v) => (typeof v === 'number' ? v : null)) : [];
}

/** A column that has to hold numbers. A missing column or a text/date
 *  column is refused by name — the same rule the GUI registry enforces. */
export function numericColumn(sheet: Worksheet, ref: unknown): Column {
  const col = findColumnById(sheet, ref);
  if (!col) throw new SharedExecutionError('req.input', 'A required column was not given.', { field: typeof ref === 'string' ? ref : undefined });
  if (col.type !== 'numeric') {
    throw new SharedExecutionError('res.numericOnly', `Column '${col.name || col.id}' is not numeric.`, {
      field: col.id, details: { col: col.name || col.id },
    });
  }
  return col;
}

export function numericColumns(sheet: Worksheet, refs: string[]): Column[] {
  if (!refs.length) throw new SharedExecutionError('req.input', 'At least one column is required.');
  return refs.map((ref) => numericColumn(sheet, ref));
}

export function optionalNumericColumn(sheet: Worksheet, ref: unknown): Column | undefined {
  const col = findColumnById(sheet, ref);
  if (!col) return undefined;
  if (col.type !== 'numeric') {
    throw new SharedExecutionError('res.numericOnly', `Column '${col.name || col.id}' is not numeric.`, {
      field: col.id, details: { col: col.name || col.id },
    });
  }
  return col;
}

/** Count values for attribute charts: blank cells are skipped, numeric
 *  strings are coerced, anything else becomes NaN and is then rejected by
 *  the engine's strict validation. */
export function countRows(col: Column | undefined): number[] {
  if (!col) return [];
  const out: number[] = [];
  col.values.forEach((v) => {
    if (v === null || v === undefined || v === '') return;
    const n = typeof v === 'number' ? v : Number(v);
    out.push(Number.isFinite(n) ? n : NaN);
  });
  return out;
}

export function rowCount(sheet: Worksheet): number {
  return Math.max(0, ...sheet.columns.map((c) => c.values.length));
}

export function textOf(col: Column, row: number): string {
  const v = col.values[row];
  return v === null || v === undefined || v === '' ? '(empty)' : String(v);
}

interface GroupRow { keys: string[]; rows: number[] }

export function buildGroups(sheet: Worksheet, byRefs: string[] | string | undefined): GroupRow[] {
  const rows = rowCount(sheet);
  const refs = refList({ by: byRefs }, 'by');
  const byCols = refs.map((ref) => findColumnById(sheet, ref)).filter((c): c is Column => Boolean(c));
  if (!byCols.length) return [{ keys: [], rows: Array.from({ length: rows }, (_, i) => i) }];
  const map = new Map<string, GroupRow>();
  for (let r = 0; r < rows; r += 1) {
    const keys = byCols.map((c) => textOf(c, r));
    const key = keys.join('\u0001');
    const existing = map.get(key);
    if (existing) existing.rows.push(r);
    else map.set(key, { keys, rows: [r] });
  }
  return [...map.values()];
}

/** Finite values with the worksheet row each one came from, so a dropped
 *  missing value never shifts the row of the point that follows it. */
export function cleanWithRows(values: (number | string | null)[]): { values: number[]; rows: number[] } {
  const out = { values: [] as number[], rows: [] as number[] };
  values.forEach((value, index) => {
    if (typeof value === 'number' && Number.isFinite(value)) {
      out.values.push(value);
      out.rows.push(index);
    }
  });
  return out;
}

export function valuesAt(col: Column | undefined, rows: number[]): (number | null)[] {
  if (!col) return [];
  return rows.map((r) => (typeof col.values[r] === 'number' ? (col.values[r] as number) : null));
}

/** Pearson correlation on two equal-length finite series (local helper the
 *  GUI scatter path used; moved here so both paths share the one formula). */
export function correlation(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  const mx = mean(xs.slice(0, n));
  const my = mean(ys.slice(0, n));
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i += 1) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  return sxy / Math.sqrt(sxx * syy);
}

/* Scalar coercions — the GUI registry's `num` / `str` / `bool` / `alt` /
 * `conf` rules, shared verbatim so a dialog value means the same thing on
 * both paths.
 *
 * UNITS (HF01 Issue 16, docs only — no numeric change): `confidence`
 * is PERCENT on both paths (registry slot: 50–99.99, default 95).
 * `confOf` tolerates a 0–1 fraction as a legacy input (a value <= 1 is
 * read as a fraction) but the canonical unit is percent; callers must
 * pass percent. Power alpha/power are the exception: percent on the GUI
 * path, 0–1 fractions on the API path (see `buildPowerSpec`). */
export function num(value: unknown, fallback: number): number {
  const v = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : NaN;
  return Number.isFinite(v) ? v : fallback;
}

export function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function bool(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export function altOf(value: unknown): Alt {
  return value === 'less' || value === 'greater' ? value : 'two-sided';
}

export function confOf(value: unknown): number {
  const v = num(value, 95);
  return Math.min(0.9999, Math.max(0.5, v > 1 ? v / 100 : v));
}

export function labelOf(sheet: Worksheet, ref: unknown): string {
  const col = findColumnById(sheet, ref);
  return col ? col.name || col.id : '—';
}

/* ── Issue 17 (HF01): x/y length validation ─────────────────────────────
 * Columns paired by row (response vs predictor/factor, paired samples,
 * scatter X vs Y) must have the same `values.length`. Before HF01 a
 * shorter column was silently truncated/padded by the engine and the
 * failure surfaced later as a misleading `res.singular` (regression /
 * polyreg with a short predictor) or `res.groupTooSmall` (GLM / ANOVA).
 * This check runs BEFORE the engine call and returns the structured
 * `res.lengthMismatch` error with the mismatched column's slot field
 * and both lengths in `details`. Independent samples (t2) are NOT
 * checked: different group sizes are legitimate there. Columns that
 * are merely grouped by (desc/by) are not row-paired and are not
 * checked. Valid inputs are unaffected: in a real worksheet every
 * column has the same length. */
export function assertColumnLengths(primary: Column, others: Column[], field: string): void {
  others.forEach((col) => {
    if (col.values.length !== primary.values.length) {
      throw new SharedExecutionError('res.lengthMismatch',
        `Column '${col.name || col.id}' has ${col.values.length} values but '${primary.name || primary.id}' has ${primary.values.length}; paired columns must have the same length.`,
        { field, details: { column: col.id, columnName: col.name || col.id, expected: primary.values.length, actual: col.values.length } });
    }
  });
}

/* ── worksheet transforms (pure; identity rules in worksheet-identity.ts) ─ */

/**
 * The display name for a new column: an explicit `storeIn` wins, otherwise
 * the fallback with a numeric suffix while the name is taken. The name is a
 * label, never an id: the id is allocated by `withColumn`.
 */
export function targetName(sheet: Worksheet, values: Record<string, unknown>, fallback: string): string {
  const raw = str(values.storeIn).trim();
  if (raw) return raw;
  let i = 1;
  let name = fallback;
  while (sheet.columns.some((c) => c.name === name)) {
    i += 1;
    name = `${fallback} ${i}`;
  }
  return name;
}

/**
 * A worksheet with one appended column. Existing columns keep their ids
 * and their values (padded with null to the new row count); the new column
 * takes the lowest unused `C<n>` id. This is the legacy rule, kept verbatim
 * (D5: the API never renumbers an existing column).
 */
export function withColumn(sheet: Worksheet, name: string, values: (number | string | null)[]): Worksheet {
  const rows = Math.max(rowCount(sheet), values.length);
  const used = new Set(sheet.columns.map((c) => c.id));
  let index = 1;
  while (used.has(`C${index}`)) index += 1;
  return {
    ...sheet,
    columns: [
      ...sheet.columns.map((c) => ({ ...c, values: Array.from({ length: rows }, (_, i) => c.values[i] ?? null) })),
      { id: `C${index}`, name, type: 'numeric', values: Array.from({ length: rows }, (_, i) => values[i] ?? null) },
    ],
  };
}

export function factorFromColumn(col: Column): ModelFactor {
  return {
    name: col.name || col.id,
    kind: col.type === 'numeric' ? 'numeric' : 'categorical',
    values: col.values,
  };
}

/* ── model term resolution (pure; the localStorage write is NOT here) ─── */

/** What a model-controlled run resolves to, plus the settings change the
 *  GUI layer may persist. The calculation NEVER writes storage: the caller
 *  receives `settingsChange` as a value and decides (GUI: `saveModelSettings`;
 *  API: returned in the envelope, never stored). */
export interface ModelSelectionResult {
  catalog: TermCatalog;
  terms: ModelTerm[];
  pooled: ModelTerm[];
  pooledNames: string[];
  hierarchy: HierarchyResult;
  mode: HierarchyMode;
  settingsChange: { analysisId: string; settings: ModelSettings };
}

export function analysisTermCatalog(id: string, sheet: Worksheet, values: Record<string, unknown>): TermCatalog | null {
  if (id !== 'glm' && id !== 'doeanalyze' && id !== 'rsmanalyze') return null;
  const columns = refList(values, 'factors').map((ref) => findColumnById(sheet, ref)).filter((col): col is Column => Boolean(col));
  if (!columns.length) return null;
  const factors = columns.map(factorFromColumn);
  if (id === 'rsmanalyze') return buildRsmCatalog(factors);
  const order = id === 'doeanalyze' ? Math.max(1, Math.min(3, Math.round(num(values.order, 2)))) : 2;
  return buildTermCatalog(factors, order);
}

/**
 * Pure replacement for `runModelSelection` (analyses.ts:2435). Same catalog,
 * same hierarchy rule (strict violations refused), same resolved terms —
 * but the `saveModelSettings` write is replaced by a returned value.
 */
export function resolveModelSelectionPure(id: string, sheet: Worksheet, values: Record<string, unknown>): ModelSelectionResult {
  const catalog = analysisTermCatalog(id, sheet, values);
  if (!catalog) throw new SharedExecutionError('res.needFactors', 'At least one factor column is required to build a model.', { field: 'factors' });
  const resolved = resolveModelSelection(catalog, values.terms, values.pooled, values.hierarchy, bool(values.interactions, true));
  if (resolved.mode === 'strict' && resolved.hierarchy.violations.length) {
    const missing = [...new Set(resolved.hierarchy.violations.flatMap((violation) => violation.missing))];
    throw new SharedExecutionError('model.hierarchyViolation', `Hierarchy violation: missing lower-order terms ${missing.join(', ')}.`, {
      details: { terms: missing },
    });
  }
  const settingsChange = {
    analysisId: id,
    settings: {
      terms: resolved.terms.map((term) => termId(term.factors)),
      pooled: resolved.pooled.map((term) => termId(term.factors)),
      hierarchy: resolved.mode,
      order: id === 'doeanalyze' ? Math.max(1, Math.min(3, Math.round(num(values.order, 2)))) : 2,
    } satisfies ModelSettings,
  };
  return { catalog, ...resolved, pooledNames: resolved.pooled.map((term) => term.name), settingsChange };
}

/* Model-comparison helpers (pure statistics; moved out of analyses.ts so
 * the GUI formatter and the API share the one computation). */
export function catalogModelTerms(catalog: TermCatalog): ModelTerm[] {
  return catalog.terms.map((term) => ({ name: term.name, factors: [...term.factors] }));
}

export function excludedTermNames(catalog: TermCatalog, terms: ModelTerm[]): string[] {
  const kept = new Set(terms.map((term) => term.name));
  return catalog.terms.filter((term) => !kept.has(term.name)).map((term) => term.name);
}

export function modelFormulaOf(catalog: TermCatalog, terms: ModelTerm[], response: string): string {
  return formulaPreview(catalog, terms.map((term) => termId(term.factors)), response);
}

export function retainedModelTerms(terms: ModelTerm[], pooled: { name: string }[] = []): ModelTerm[] {
  const removed = new Set(pooled.map((entry) => entry.name));
  return terms.filter((term) => !removed.has(term.name));
}

/** The un-reduced model a comparison starts from: every term the dialog
 *  can offer, fitted with the same rows. Null when even that fit cannot run. */
export function baselineFit(y: (number | null)[], factors: ModelFactor[], catalog: TermCatalog): GlmResult | null {
  try {
    return fitGlm(y, factors, catalogModelTerms(catalog), { allowZeroDf: true });
  } catch {
    return null;
  }
}

export function comparisonFor(
  fit: GlmResult,
  full: GlmResult | undefined,
  fullTerms: ModelTerm[],
  pooledNames: string[],
  excluded: string[],
  factors: ModelFactor[],
  y: (number | null)[],
  catalog: TermCatalog,
  baseline?: GlmResult | null,
): { comparison: ModelComparison; originalFit: GlmResult; originalTerms: ModelTerm[] } | null {
  if (excluded.length) {
    const original = baseline ?? baselineFit(y, factors, catalog);
    if (!original) return null;
    return { comparison: compareFits(original, fit, excluded), originalFit: original, originalTerms: catalogModelTerms(catalog) };
  }
  if (full && pooledNames.length) {
    return { comparison: compareFits(full, fit, pooledNames), originalFit: full, originalTerms: fullTerms.map((term) => ({ ...term, factors: [...term.factors] })) };
  }
  return null;
}

/* ── raw results ──────────────────────────────────────────────────────── */

/** Serializable normality result: the `ADResult.cdf` closure is replaced by
 *  the sorted values plus the fitted mean/sd, from which any caller can
 *  reconstruct the probability plot (`normalCdf(x, mean, sd)`). */
export interface SerializableAD {
  n: number;
  mean: number;
  sd: number;
  ad: number;
  adAdj: number;
  p: number;
  sorted: number[];
}

export function serializableAD(ad: ADResult): SerializableAD {
  return { n: ad.n, mean: ad.mean, sd: ad.sd, ad: ad.ad, adAdj: ad.adAdj, p: ad.p, sorted: [...ad.sorted] };
}

/** One analysis's raw payload. `values` holds the engine objects (raw
 *  numbers, unrounded — NaN/±Infinity may occur here and are encoded only
 *  at the envelope boundary in `shared-api.ts`, never by rounding or by
 *  dropping a field). `charts` holds serialisable numeric chart data;
 *  `modelDraft` / `modelOriginal` are the stored-model drafts, if any. */
export interface RawAnalysisResult {
  analysisId: string;
  values: Record<string, unknown>;
  /** Serialisable numeric chart data (points, grids, panels). No functions. */
  charts?: Record<string, unknown>;
  modelDraft?: StoredModelDraft;
  modelOriginal?: StoredModelDraft;
  /** The worksheet with a transform applied (sort/standardize/recode/...). */
  sheetPatch?: Worksheet;
  /** A newly created worksheet (doecreate/rsmcreate). */
  newSheet?: Worksheet;
  /** Model-settings change the run resolved to — a value, never a write. */
  settingsChange?: ModelSelectionResult['settingsChange'];
  /** i18n-free warning codes, e.g. `power.propApprox`. */
  warnings: string[];
}

/** Per-analysis raw payloads (the `values` of `RawAnalysisResult`). */
export interface DescriptiveRaw {
  variables: { ref: string; name: string; by: string[]; groups: { keys: string[]; summary: Summary }[] }[];
  byColumns: { id: string; name: string }[];
}
export interface NormalityRaw {
  column: { id: string; name: string };
  ad: SerializableAD;
  plot: { points: { x: number; y: number }[]; fit: { intercept: number; slope: number }; ci: { x: number; lo: number; hi: number }[] };
}
export interface T1Raw { column: { id: string; name: string }; result: TTestResult; conf: number; alt: Alt; mu0: number; histogram: { values: number[]; rows: number[] } }
export interface T2Raw {
  columnA: { id: string; name: string }; columnB: { id: string; name: string };
  result: TTestResult; conf: number; alt: Alt; welch: boolean;
  boxA: { values: number[]; rows: number[] }; boxB: { values: number[]; rows: number[] };
}
export interface PairedRaw {
  columnA: { id: string; name: string }; columnB: { id: string; name: string };
  result: TTestResult; conf: number; alt: Alt; testDiff: number;
  diffs: number[]; pairedStdevA: number; pairedStdevB: number;
}
export interface AnovaRaw {
  response: { id: string; name: string }; factor: { id: string; name: string };
  groups: Group[]; table: AnovaTable; tukey: TukeyResult; conf: number;
}
export interface RegressionRaw {
  response: { id: string; name: string };
  predictors: { name: string; columnId: string }[];
  result: RegressionResult; fourInOne: boolean;
}
export interface PolyregRaw {
  response: { id: string; name: string };
  base: ModelFactor[]; factors: ModelFactor[]; terms: ModelTerm[];
  degree: number; glm: GlmResult;
}
export interface ParetoRaw { column: { id: string; name: string }; items: { label: string; count: number }[]; total: number }
export interface BoxplotRaw { groups: { label: string; values: number[]; rows: number[] }[]; summaries: Summary[]; firstRef: string }
export interface ScatterComboRaw {
  yName: string; xName: string; yId: string; xId: string; label: string;
  points: { x: number; y: number; g?: string; row?: number }[];
  groups?: string[]; fit: { intercept: number; slope: number }; r: number; r2: number; p: number; skipped: number;
}
export interface ScatterRaw {
  combos: ScatterComboRaw[]; issues: { label: string; key: string }[];
  layout: 'individual' | 'panel' | 'overlay'; wantFit: boolean; showStats: boolean;
}
export interface TimeseriesRaw { column: { id: string; name: string }; data: number[]; summary: Summary; lsl: number | null; usl: number | null; target: number | null }
export interface SortRaw { keyColumn: { id: string; name: string }; rows: number }
export interface StandardizeRaw { column: { id: string; name: string }; name: string; mean: number; stdev: number; n: number; z: (number | null)[] }
export interface RecodeRaw { column: { id: string; name: string }; name: string; mapping: [number, number][]; fallback: number | null; recoded: (number | null)[]; n: number }
export interface GlmRaw {
  response: { id: string; name: string }; factors: ModelFactor[]; yValues: (number | null)[];
  selection: ModelSelectionResult; pooling: PoolingResult; glm: GlmResult; saturated: SaturatedReport;
  excluded: string[]; formula: string; comparison: ReturnType<typeof comparisonFor>;
}
export interface DoeCreateRaw { k: number; centers: number; replicates: number; randomize: boolean; seed: number; runs: { std: number; run: number; ptType: string; levels: number[] }[]; names: string[] }
export interface DoeAnalyzeRaw {
  response: { id: string; name: string }; factors: ModelFactor[]; order: number;
  /** Response values as the engine saw them (null = missing row). */
  yValues: (number | null)[];
  selection: ModelSelectionResult; analysis: FactorialAnalysis; glm: GlmResult;
  excluded: string[]; formula: string; comparison: ReturnType<typeof comparisonFor>;
  beforePooling: FactorialAnalysis | null; showCi: boolean;
}
export interface RsmCreateRaw { kind: 'ccd' | 'bbd'; centers: number; randomize: boolean; seed: number; runs: { std: number; run: number; ptType: string; levels: number[] }[]; names: string[] }
export interface RsmAnalyzeRaw {
  response: { id: string; name: string }; factors: ModelFactor[]; selection: ModelSelectionResult;
  analysis: RsmAnalysis; glm: GlmResult; model: RsmModelPayload; surface: RsmSurface;
  excluded: string[]; formula: string; comparison: ReturnType<typeof comparisonFor>;
}
export interface PowerRaw {
  method: PowerMethod; spec: PowerSpec; solution: PowerSolution;
  curve: { n: number; power: number }[]; targetPower: number; p1: number; p2: number;
}

type RawValues =
  | DescriptiveRaw | NormalityRaw | T1Raw | T2Raw | PairedRaw | AnovaRaw
  | RegressionRaw | PolyregRaw | ParetoRaw | BoxplotRaw | ScatterRaw | TimeseriesRaw
  | SortRaw | StandardizeRaw | RecodeRaw | GlmRaw | DoeCreateRaw | DoeAnalyzeRaw
  | RsmCreateRaw | RsmAnalyzeRaw | PowerRaw
  | ImrRaw | XbarRRaw | XbarSRaw | PChartRaw | NpChartRaw | CChartRaw | UChartRaw
  | CapabilityRaw | HistogramRaw | GageRRRaw | SixpackRaw | CapNonnormalRaw
  | WeibullRaw | CalculatorRaw | RandomRaw;

/* ── per-analysis execution (direct engine calls) ─────────────────────── */

function colRef(col: Column): { id: string; name: string } {
  return { id: col.id, name: col.name || col.id };
}

function raw(analysisId: string, values: RawValues, extra: Partial<RawAnalysisResult> = {}): RawAnalysisResult {
  return { analysisId, values: values as unknown as Record<string, unknown>, warnings: [], ...extra };
}

function execDesc(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const variableRefs = refList(values, 'variables');
  const byRefs = refList(values, 'by');
  if (!variableRefs.length) throw new SharedExecutionError('req.input', 'At least one variable column is required.', { field: 'variables' });
  const cols = numericColumns(sheet, variableRefs);
  const byCols = byRefs.map((ref) => findColumnById(sheet, ref)).filter((c): c is Column => Boolean(c));
  const groups = buildGroups(sheet, byRefs);
  const variables: DescriptiveRaw['variables'] = variableRefs.map((ref, i) => ({
    ref,
    name: cols[i].name || cols[i].id,
    by: byCols.map((c) => c.name || c.id),
    groups: groups.map((group) => ({ keys: group.keys, summary: summarize(valuesAt(cols[i], group.rows)) })),
  }));
  return raw('desc', { variables, byColumns: byCols.map(colRef) });
}

function execNormality(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const col = numericColumn(sheet, values.variable);
  const data = numericValues(sheet, values.variable);
  const ad = adNormality(data);
  if (ad.n < 7) throw new SharedExecutionError('res.insufficient', 'A normality test needs at least 7 values.', { field: 'variable' });
  if (!(ad.sd > 0) || !Number.isFinite(ad.sd)) throw new SharedExecutionError('res.zeroVariance', 'The sample has no variation, so normality cannot be tested.', { field: 'variable' });
  const zs = ad.sorted.map((_, i) => normalInv((i + 1 - 0.375) / (ad.n + 0.25)));
  const step = (Math.max(...ad.sorted) - Math.min(...ad.sorted)) / 40 || 1;
  const ci: { x: number; lo: number; hi: number }[] = [];
  const tCrit = 1.96;
  for (let i = 0; i <= 40; i += 1) {
    const x = Math.min(...ad.sorted) - step + i * step;
    const z = (x - ad.mean) / ad.sd;
    const margin = tCrit * Math.sqrt(1 / ad.n + (z * z) / (2 * (ad.n - 1)));
    ci.push({ x, lo: z - margin, hi: z + margin });
  }
  return raw('normality', {
    column: colRef(col),
    ad: serializableAD(ad),
    plot: {
      points: ad.sorted.map((x, i) => ({ x, y: zs[i] })),
      fit: { intercept: -ad.mean / ad.sd, slope: 1 / ad.sd },
      ci,
    },
  });
}

function execT1(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const col = numericColumn(sheet, values.variable);
  const data = numericValues(sheet, values.variable);
  if (clean(data).length < 2) throw new SharedExecutionError('res.insufficient', 'A one-sample t test needs at least 2 values.', { field: 'variable' });
  if (!(stdev(clean(data)) > 0)) throw new SharedExecutionError('res.zeroVariance', 'The sample has no variation.', { field: 'variable' });
  const mu0 = num(values.hypMean, 0);
  const c = confOf(values.confidence);
  const a = altOf(values.alternative);
  const result = tTest1(data, mu0, c, a);
  return raw('t1', { column: colRef(col), result, conf: c, alt: a, mu0, histogram: cleanWithRows(data) });
}

function execT2(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const colA = numericColumn(sheet, values.sample1);
  const colB = numericColumn(sheet, values.sample2);
  const a = numericValues(sheet, values.sample1);
  const b = numericValues(sheet, values.sample2);
  if (clean(a).length < 2 || clean(b).length < 2) throw new SharedExecutionError('res.insufficient', 'Each sample needs at least 2 values.', { field: 'sample1' });
  if (!(stdev(clean(a)) > 0) || !(stdev(clean(b)) > 0)) throw new SharedExecutionError('res.zeroVariance', 'A sample has no variation.', { field: 'sample1' });
  const c = confOf(values.confidence);
  const alpha = altOf(values.alternative);
  const welch = bool(values.welch, true);
  const result = tTest2(a, b, { welch, conf: c, alt: alpha });
  return raw('t2', { columnA: colRef(colA), columnB: colRef(colB), result, conf: c, alt: alpha, welch, boxA: cleanWithRows(a), boxB: cleanWithRows(b) });
}

function execPaired(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const colA = numericColumn(sheet, values.first);
  const colB = numericColumn(sheet, values.second);
  assertColumnLengths(colA, [colB], 'second'); // Issue 17: paired rows are index-aligned
  const a = numericValues(sheet, values.first);
  const b = numericValues(sheet, values.second);
  if (clean(a).length < 2) throw new SharedExecutionError('res.insufficient', 'A paired t test needs at least 2 values.', { field: 'first' });
  const c = confOf(values.confidence);
  const alpha = altOf(values.alternative);
  const testDiff = num(values.testDiff, 0);
  const result = pairedT(a, b, testDiff, c, alpha);
  if (result.n < 2) throw new SharedExecutionError('res.insufficientPairs', 'Fewer than 2 complete pairs were found.', { field: 'first' });
  const pairedA: number[] = [];
  const pairedB: number[] = [];
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    const x = a[i];
    const y = b[i];
    if (typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)) {
      pairedA.push(x);
      pairedB.push(y);
    }
  }
  const diffs = pairedA.map((x, i) => x - pairedB[i]);
  return raw('paired', {
    columnA: colRef(colA), columnB: colRef(colB), result, conf: c, alt: alpha, testDiff, diffs,
    pairedStdevA: stdev(pairedA), pairedStdevB: stdev(pairedB),
  });
}

function execAnova(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const response = numericColumn(sheet, values.response);
  const factor = findColumnById(sheet, values.factor);
  if (!factor) throw new SharedExecutionError('req.input', 'A factor column is required.', { field: 'factor' });
  assertColumnLengths(response, [factor], 'factor'); // Issue 17
  const groupsMap = new Map<string, number[]>();
  const rows = rowCount(sheet);
  for (let r = 0; r < rows; r += 1) {
    const v = response.values[r];
    if (typeof v !== 'number') continue;
    const key = textOf(factor, r);
    const list = groupsMap.get(key) ?? [];
    list.push(v);
    groupsMap.set(key, list);
  }
  const groups = [...groupsMap.entries()].map(([label, vals]) => ({ label, values: vals })).filter((g) => g.values.length > 0);
  if (groups.length < 2) throw new SharedExecutionError('res.insufficient', 'At least 2 factor levels are required.', { field: 'factor' });
  if (groups.some((g) => g.values.length < 2)) throw new SharedExecutionError('res.groupTooSmall', 'Every group needs at least 2 values.', { field: 'factor' });
  const table = anovaOneWay(groups);
  if (!(table.dfWithin >= 1) || !Number.isFinite(table.msWithin)) throw new SharedExecutionError('res.groupTooSmall', 'No within-group degrees of freedom remain.', { field: 'factor' });
  const c = confOf(values.confidence);
  const tukey = tukeyHSD(table, c);
  return raw('anova', { response: colRef(response), factor: colRef(factor), groups, table, tukey, conf: c });
}

function execRegression(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const response = numericColumn(sheet, values.response);
  const predictorRefs = refList(values, 'predictors');
  if (!predictorRefs.length) throw new SharedExecutionError('req.input', 'At least one predictor column is required.', { field: 'predictors' });
  const predictorColumns = numericColumns(sheet, predictorRefs);
  assertColumnLengths(response, predictorColumns, 'predictors'); // Issue 17
  const predictors = predictorColumns.map((c) => ({ name: c.name || c.id, values: c.values.map((v) => (typeof v === 'number' ? v : null)) }));
  let result: RegressionResult;
  try {
    result = regress(response.values.map((v) => (typeof v === 'number' ? v : null)), predictors, response.name || response.id);
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'res.constantPredictor' || code === 'singular-matrix' || code === 'not-enough-data') {
      throw new SharedExecutionError('res.singular', 'The regression cannot be fitted: a predictor is constant or the design is singular.', { field: 'predictors' });
    }
    throw error;
  }
  const modelDraft = draftFromRegression({
    result,
    predictors: predictors.map((predictor, index) => ({ column: predictorColumns[index], name: predictor.name, values: predictor.values })),
    response: { id: response.id, name: response.name || response.id },
    sheet,
    analysisId: 'regression',
  });
  return raw('regression', {
    response: colRef(response),
    predictors: predictorColumns.map((c) => ({ name: c.name || c.id, columnId: c.id })),
    result, fourInOne: bool(values.fourInOne, true),
  }, { modelDraft });
}

function execPolyreg(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const response = numericColumn(sheet, values.response);
  const refs = refList(values, 'predictors');
  const columns = numericColumns(sheet, refs);
  if (!columns.length) throw new SharedExecutionError('req.input', 'At least one predictor column is required.', { field: 'predictors' });
  assertColumnLengths(response, columns, 'predictors'); // Issue 17
  const degree = Math.max(2, Math.min(3, Math.round(num(values.degree, 2))));
  const base: ModelFactor[] = columns.map((column) => ({
    name: column.name || column.id,
    kind: 'numeric',
    values: column.values.map((value) => (typeof value === 'number' ? value : null)),
  }));
  const derived: ModelFactor[] = [];
  base.forEach((factor) => {
    if (degree >= 2) derived.push({ name: `${factor.name}²`, kind: 'numeric', values: factor.values.map((v) => (typeof v === 'number' ? v * v : null)) });
    if (degree >= 3) derived.push({ name: `${factor.name}³`, kind: 'numeric', values: factor.values.map((v) => (typeof v === 'number' ? v ** 3 : null)) });
  });
  const factors = [...base, ...derived];
  const terms: ModelTerm[] = factors.map((factor) => ({ name: factor.name, factors: [factor.name] }));
  const yValues = response.values.map((value) => (typeof value === 'number' ? value : null));
  let glm: GlmResult;
  try {
    glm = fitGlm(yValues, factors, terms);
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'glm.noDf' || code === 'glm.noData') throw new SharedExecutionError('res.singular', 'The polynomial fit cannot be computed.', { field: 'predictors' });
    throw error;
  }
  const modelDraft = draftFromGlm({
    glm, factors, terms,
    response: { id: response.id, name: response.name || response.id, values: response.values },
    kind: 'polynomial', sheet, analysisId: 'polyreg',
  });
  return raw('polyreg', { response: colRef(response), base, factors, terms, degree, glm }, { modelDraft });
}

function execPareto(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const col = findColumnById(sheet, values.category);
  if (!col) throw new SharedExecutionError('req.input', 'A category column is required.', { field: 'category' });
  const counts = new Map<string, number>();
  col.values.forEach((v) => {
    if (v === null || v === undefined || v === '') return;
    const key = String(v);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  });
  const items = [...counts.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
  if (!items.length) throw new SharedExecutionError('res.insufficient', 'The category column has no non-empty values.', { field: 'category' });
  const total = items.reduce((a, b) => a + b.count, 0);
  return raw('pareto', { column: colRef(col), items, total });
}

function execBoxplot(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const refs = refList(values, 'variables');
  const byRefs = refList(values, 'by');
  numericColumns(sheet, refs);
  const groups: { label: string; values: number[]; rows: number[] }[] = [];
  if (byRefs.length) {
    const response = findColumnById(sheet, refs[0]);
    const groupsRaw = buildGroups(sheet, byRefs);
    groupsRaw.forEach((g) => {
      const cleaned = cleanWithRows(valuesAt(response, g.rows));
      groups.push({ label: g.keys.join(' / '), values: cleaned.values, rows: cleaned.rows.map((index) => g.rows[index]) });
    });
  } else {
    refs.forEach((ref) => {
      const col = findColumnById(sheet, ref);
      if (col) {
        const cleaned = cleanWithRows(numericValues(sheet, ref));
        groups.push({ label: col.name || col.id, values: cleaned.values, rows: cleaned.rows });
      }
    });
  }
  const valid = groups.filter((g) => g.values.length);
  if (!valid.length) throw new SharedExecutionError('res.insufficient', 'No group has any numeric values.', { field: 'variables' });
  return raw('boxplot', { groups: valid, summaries: valid.map((g) => summarize(g.values)), firstRef: refs[0] });
}

function execScatter(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const yRefs = refList(values, 'y');
  const xRefs = refList(values, 'x');
  if (!yRefs.length || !xRefs.length) throw new SharedExecutionError('req.input', 'At least one Y and one X column are required.', { field: 'y' });
  const yCols = yRefs.map((ref) => findColumnById(sheet, ref));
  const xCols = xRefs.map((ref) => findColumnById(sheet, ref));
  if (yCols.some((c) => !c) || xCols.some((c) => !c)) throw new SharedExecutionError('req.input', 'A referenced column does not exist.', { field: 'y' });
  const ys = yCols as Column[];
  const xs = xCols as Column[];
  numericColumns(sheet, [...yRefs, ...xRefs]);
  ys.forEach((y) => xs.forEach((x) => assertColumnLengths(y, [x], 'x'))); // Issue 17
  const mode = str(values.mode) === 'pairs' ? 'pairs' : 'each';
  const layoutRaw = str(values.layout);
  const layout: ScatterRaw['layout'] = layoutRaw === 'panel' || layoutRaw === 'overlay' ? layoutRaw : 'individual';
  const wantFit = values.fit === undefined ? true : bool(values.fit, true);
  const showStats = values.stats === undefined ? true : bool(values.stats, true);
  const pairs: { y: Column; x: Column }[] = [];
  if (mode === 'pairs') {
    if (ys.length !== xs.length) throw new SharedExecutionError('res.scatterPairsCount', 'XY Pairs mode needs the same number of Y and X columns.', { field: 'x' });
    ys.forEach((y, i) => pairs.push({ y, x: xs[i] }));
  } else {
    ys.forEach((y) => xs.forEach((x) => pairs.push({ y, x })));
  }
  const byCols = refList(values, 'by').map((ref) => findColumnById(sheet, ref)).filter((col): col is Column => Boolean(col));
  const MAX_COMBOS = 36;
  if (pairs.length > MAX_COMBOS) throw new SharedExecutionError('res.scatterTooMany', `At most ${MAX_COMBOS} X-Y combinations can be plotted in one run.`, { details: { max: MAX_COMBOS } });
  const combos: ScatterComboRaw[] = [];
  const issues: { label: string; key: string }[] = [];
  pairs.forEach(({ y, x }) => {
    const yName = y.name || y.id;
    const xName = x.name || x.id;
    const label = `${yName} vs ${xName}`;
    const points: ScatterComboRaw['points'] = [];
    let skipped = 0;
    const span = Math.max(x.values.length, y.values.length);
    for (let r = 0; r < span; r += 1) {
      const xv = x.values[r];
      const yv = y.values[r];
      const blank = (xv === null || xv === undefined || xv === '') && (yv === null || yv === undefined || yv === '');
      if (blank) continue;
      if (typeof xv !== 'number' || typeof yv !== 'number' || !Number.isFinite(xv) || !Number.isFinite(yv)) { skipped += 1; continue; }
      points.push(byCols.length ? { x: xv, y: yv, row: r, g: byCols.map((col) => textOf(col, r)).join(' / ') } : { x: xv, y: yv, row: r });
    }
    if (points.length < 2) { issues.push({ label, key: 'res.insufficient' }); return; }
    if (!(stdev(points.map((p) => p.x)) > 0)) { issues.push({ label, key: 'res.constantPredictor' }); return; }
    if (!(stdev(points.map((p) => p.y)) > 0)) { issues.push({ label, key: 'res.zeroVariance' }); return; }
    let reg: RegressionResult;
    try {
      reg = regress(points.map((p) => p.y), [{ name: xName, values: points.map((p) => p.x) }]);
    } catch {
      issues.push({ label, key: 'res.singular' });
      return;
    }
    combos.push({
      yName, xName, yId: y.id, xId: x.id, label, points,
      groups: byCols.length ? [...new Set(points.map((p) => p.g ?? ''))] : undefined,
      fit: { intercept: reg.coefficients[0].coef, slope: reg.coefficients[1].coef },
      r: correlation(points.map((p) => p.x), points.map((p) => p.y)),
      r2: reg.r2, p: reg.coefficients[1].p, skipped,
    });
  });
  if (!combos.length) {
    const key = issues[0]?.key ?? 'res.insufficient';
    throw new SharedExecutionError(key, 'No X-Y combination could be plotted.', { details: { issues } });
  }
  return raw('scatter', { combos, issues, layout, wantFit, showStats });
}

function execTimeseries(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const col = numericColumn(sheet, values.variable);
  const data = numericValues(sheet, values.variable).map((v) => (typeof v === 'number' ? v : NaN));
  if (!clean(data).length) throw new SharedExecutionError('res.insufficient', 'The column has no numeric values.', { field: 'variable' });
  const s = summarize(data);
  const opt = (key: string): number | null => (str(values[key]).trim() === '' ? null : num(values[key], NaN));
  return raw('timeseries', { column: colRef(col), data, summary: s, lsl: opt('lsl'), usl: opt('usl'), target: opt('target') });
}

function execSort(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const keyCol = findColumnById(sheet, values.column);
  if (!keyCol) throw new SharedExecutionError('req.input', 'A sort column is required.', { field: 'column' });
  const rows = rowCount(sheet);
  const order = Array.from({ length: rows }, (_, i) => i).sort((a, b) => {
    const av = keyCol.values[a];
    const bv = keyCol.values[b];
    if (av === null && bv === null) return 0;
    if (av === null) return 1;
    if (bv === null) return -1;
    if (typeof av === 'number' && typeof bv === 'number') return bool(values.descending) ? bv - av : av - bv;
    return String(av).localeCompare(String(bv));
  });
  const columns = sheet.columns.map((c) => ({ ...c, values: order.map((i) => c.values[i] ?? null) }));
  const sortedSheet: Worksheet = { ...sheet, columns };
  return raw('sort', { keyColumn: colRef(keyCol), rows }, { sheetPatch: sortedSheet });
}

function execStandardize(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const column = numericColumn(sheet, values.column);
  const data = numericValues(sheet, values.column);
  const cleaned = clean(data);
  if (cleaned.length < 2) throw new SharedExecutionError('res.insufficient', 'Standardizing needs at least 2 values.', { field: 'column' });
  const m = mean(cleaned);
  const s = stdev(cleaned);
  // D6 guard (new, explicit): the old code divided by s with no guard, so a
  // constant column produced NaN z-scores silently. The formula is unchanged;
  // a zero standard deviation is now a structured error instead of NaN data.
  if (!(s > 0) || !Number.isFinite(s)) {
    throw new SharedExecutionError('standardize.zeroVariance', 'The column has no variation, so z-scores are undefined.', {
      field: 'column', details: { mean: m, stdev: s },
    });
  }
  const z = data.map((v) => (typeof v === 'number' ? (v - m) / s : null));
  const name = targetName(sheet, values, `Std ${column.name || column.id}`);
  const patch = withColumn(sheet, name, z);
  return raw('standardize', { column: colRef(column), name, mean: m, stdev: s, n: cleaned.length, z }, { sheetPatch: patch });
}

function execRecode(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const column = numericColumn(sheet, values.column);
  const data = numericValues(sheet, values.column);
  const mapping = str(values.mapping)
    .split(',')
    .map((part) => part.split('='))
    .map(([from, to]) => [Number(from), Number(to)] as [number, number])
    .filter(([from, to]) => Number.isFinite(from) && Number.isFinite(to));
  if (!mapping.length) throw new SharedExecutionError('res.recodeNoMapping', 'No usable from=to mapping was given.', { field: 'mapping' });
  const fallbackRaw = str(values.fallback).trim();
  const fallback = fallbackRaw === '' ? NaN : Number(fallbackRaw);
  const name = targetName(sheet, values, `Recode ${column.name || column.id}`);
  const recoded = data.map((v) => {
    if (typeof v !== 'number') return null;
    const hit = mapping.find(([from]) => Math.abs(from - v) < 1e-9);
    if (hit) return hit[1];
    return Number.isFinite(fallback) ? fallback : v;
  });
  const patch = withColumn(sheet, name, recoded);
  return raw('recode', {
    column: colRef(column), name, mapping,
    fallback: Number.isFinite(fallback) ? fallback : null,
    recoded, n: clean(data).length,
  }, { sheetPatch: patch });
}

function execGlm(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const response = numericColumn(sheet, values.response);
  const refs = refList(values, 'factors');
  const columns = refs.map((ref) => findColumnById(sheet, ref)).filter((c): c is Column => Boolean(c));
  if (!columns.length) throw new SharedExecutionError('res.needFactors', 'At least one factor column is required.', { field: 'factors' });
  const factors = columns.map(factorFromColumn);
  assertColumnLengths(response, columns, 'factors'); // Issue 17
  const yValues = response.values.map((v) => (typeof v === 'number' ? v : null));
  const selection = resolveModelSelectionPure('glm', sheet, values);
  // F6 (HF01): a single-level factor used in the fitted model is a
  // degenerate input, not a fit. See the closure matrix for the grep
  // evidence (no repo test or GUI code depends on the old r2 = 0
  // result). Checked against the factors the selected terms actually
  // use, so a constant column excluded from the model is not refused.
  {
    const usedFactorNames = new Set(selection.terms.flatMap((term) => term.factors));
    factors.filter((factor) => usedFactorNames.has(factor.name)).forEach((factor) => {
      const levels = [...new Set(factor.values.filter((v) => v !== null && v !== undefined && v !== '').map((v) => String(v)))];
      if (levels.length <= 1) {
        throw new SharedExecutionError('glm.singleLevelFactor',
          `Factor '${factor.name}' has only ${levels.length === 0 ? 'no' : 'one'} level, so it cannot explain any variation.`,
          { field: 'factors', details: { factor: factor.name, levels } });
      }
    });
  }
  // F6 (RQ01 §4, fitted-rows check): the check above counts levels
  // over the whole column, so a factor that is multi-level overall
  // but single-level on the rows actually fitted slips through —
  // e.g. every row where the factor takes its second level has a
  // missing response, so `fitGlm` (via `buildDesign` in glm.ts,
  // which drops any row with a missing response or a missing used
  // factor value) fits the factor as a constant and can return a
  // plausible-looking r2. The engine already computes categorical
  // levels from complete-case rows only; mirror that row set here:
  // a row is fitted when the response is a finite number and every
  // USED factor has a usable value on that row. Only when at least
  // two rows are fitted is the check meaningful — with fewer, the
  // existing path throws `glm.noData` → `res.groupTooSmall`, and
  // that code is preserved. Same error code / field / details shape
  // as the whole-column check; `levels` here are the fitted-row
  // levels. No formula or fit changes: this only refuses an input
  // the fit cannot use.
  {
    const usedFactorNames = new Set(selection.terms.flatMap((term) => term.factors));
    const usedFactors = factors.filter((factor) => usedFactorNames.has(factor.name));
    const fittedRows: number[] = [];
    for (let r = 0; r < yValues.length; r += 1) {
      const y = yValues[r];
      if (typeof y !== 'number' || !Number.isFinite(y)) continue;
      let ok = true;
      usedFactors.forEach((factor) => {
        const v = factor.values[r];
        if (factor.kind === 'numeric') {
          if (typeof v === 'number' ? !Number.isFinite(v) : !(typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)))) ok = false;
        } else if (v === null || v === undefined || v === '') ok = false;
      });
      if (ok) fittedRows.push(r);
    }
    if (fittedRows.length >= 2) {
      usedFactors.forEach((factor) => {
        const levels = [...new Set(fittedRows.map((r) => factor.values[r]).filter((v) => v !== null && v !== undefined && v !== '').map((v) => String(v)))];
        if (levels.length <= 1) {
          throw new SharedExecutionError('glm.singleLevelFactor',
            `Factor '${factor.name}' has only ${levels.length === 0 ? 'no' : 'one'} level on the fitted rows, so it cannot explain any variation.`,
            { field: 'factors', details: { factor: factor.name, levels } });
        }
      });
    }
  }
  let pooling: PoolingResult;
  let glm: GlmResult;
  try {
    pooling = fitWithPooling(yValues, factors, selection.terms, selection.pooledNames, { allowZeroDf: true });
    glm = pooling.fit;
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'glm.noDf' || code === 'glm.noData') throw new SharedExecutionError('res.groupTooSmall', 'The GLM cannot be fitted with the given data.', { field: 'response' });
    throw error;
  }
  const saturated = saturatedReport(glm);
  const excluded = excludedTermNames(selection.catalog, selection.terms);
  const baseline = excluded.length ? baselineFit(yValues, factors, selection.catalog) : null;
  const comparison = comparisonFor(glm, pooling.full, selection.terms, selection.pooledNames, excluded, factors, yValues, selection.catalog, baseline);
  const formula = modelFormulaOf(selection.catalog, retainedModelTerms(selection.terms, pooling.pooled), response.name || response.id);
  const control = {
    hierarchy: selection.mode,
    excluded,
    pooling: selection.pooledNames.length
      ? pooling.pooled.map((term) => ({ term: term.name, df: term.df, ss: term.ss, estimable: term.estimable }))
      : [],
    fitMethod: 'glm' as const,
    formula,
  };
  const modelDraft = draftFromGlm({
    glm, factors, terms: selection.terms,
    response: { id: response.id, name: response.name || response.id, values: response.values },
    kind: 'glm', sheet, analysisId: 'glm', control,
  });
  const modelOriginal = comparison
    ? draftFromGlm({
      glm: comparison.originalFit, factors, terms: comparison.originalTerms,
      response: { id: response.id, name: response.name || response.id, values: response.values },
      kind: 'glm', sheet, analysisId: 'glm',
      control: { hierarchy: selection.mode, excluded: [], pooling: [], fitMethod: 'glm', formula: modelFormulaOf(selection.catalog, comparison.originalTerms, response.name || response.id) },
    })
    : undefined;
  return raw('glm', {
    response: colRef(response), factors, yValues, selection, pooling, glm, saturated, excluded, formula, comparison,
  }, { modelDraft, ...(modelOriginal ? { modelOriginal } : {}), settingsChange: selection.settingsChange });
}

function execDoeCreate(_sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const k = Math.round(num(values.factors, 3));
  const centers = Math.max(0, Math.round(num(values.centers, 0)));
  const replicates = Math.max(1, Math.round(num(values.replicates, 1)));
  const randomize = bool(values.randomize, true);
  const seed = Math.round(num(values.seed, 20261122));
  const runs = factorialDesign(k, centers, replicates, randomize, seed);
  const names = ['A', 'B', 'C', 'D', 'E', 'F'].slice(0, k);
  const sheet = designWorksheet(runs, names, `2^${k} Design`);
  return raw('doecreate', { k, centers, replicates, randomize, seed, runs, names }, { newSheet: sheet });
}

function execDoeAnalyze(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const response = numericColumn(sheet, values.response);
  const refs = refList(values, 'factors');
  const columns = refs.map((ref) => findColumnById(sheet, ref)).filter((c): c is Column => Boolean(c));
  if (columns.length < 2) throw new SharedExecutionError('res.needFactors', 'At least two factor columns are required.', { field: 'factors' });
  const order = Math.max(1, Math.min(3, Math.round(num(values.order, 2))));
  const factors = columns.map(factorFromColumn);
  assertColumnLengths(response, columns, 'factors'); // Issue 17
  const yValues = response.values.map((v) => (typeof v === 'number' ? v : null));
  const selection = resolveModelSelectionPure('doeanalyze', sheet, values);
  let analysis: FactorialAnalysis;
  try {
    analysis = analyzeFactorial(yValues, factors, order, { terms: selection.terms, pooled: selection.pooledNames, allowZeroDf: true });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'glm.noDf' || code === 'glm.noData') throw new SharedExecutionError('res.doeNoDf', 'The factorial design has no residual degrees of freedom.', { field: 'response' });
    throw error;
  }
  const glm = analysis.glm;
  const excluded = excludedTermNames(selection.catalog, selection.terms);
  const baseline = excluded.length ? baselineFit(yValues, analysis.codedFactors, selection.catalog) : null;
  const comparison = comparisonFor(glm, analysis.pooling?.full, selection.terms, analysis.pooling?.pooled.map((term) => term.name) ?? [], excluded, analysis.codedFactors, yValues, selection.catalog, baseline);
  const formula = modelFormulaOf(selection.catalog, retainedModelTerms(selection.terms, analysis.pooling?.pooled), response.name || response.id);
  let beforePooling: FactorialAnalysis | null = null;
  if (analysis.pooling) {
    try {
      beforePooling = analyzeFactorial(yValues, factors, order, { terms: selection.terms, allowZeroDf: true });
    } catch {
      beforePooling = null;
    }
  }
  const control = {
    hierarchy: selection.mode,
    excluded,
    pooling: analysis.pooling
      ? analysis.pooling.pooled.map((term) => ({ term: term.name, df: term.df, ss: term.ss, estimable: term.estimable }))
      : [],
    fitMethod: 'glm' as const,
    formula,
  };
  const modelDraft = draftFromGlm({
    glm, factors, terms: termsFromDesign(glm),
    response: { id: response.id, name: response.name || response.id, values: response.values },
    kind: 'doe', codingMode: 'coded', sheet, analysisId: 'doeanalyze', control,
  });
  const modelOriginal = comparison
    ? draftFromGlm({
      glm: comparison.originalFit, factors, terms: comparison.originalTerms,
      response: { id: response.id, name: response.name || response.id, values: response.values },
      kind: 'doe', codingMode: 'coded', sheet, analysisId: 'doeanalyze',
      control: { hierarchy: selection.mode, excluded: [], pooling: [], fitMethod: 'glm', formula: modelFormulaOf(selection.catalog, comparison.originalTerms, response.name || response.id) },
    })
    : undefined;
  return raw('doeanalyze', {
    response: colRef(response), factors, order, yValues, selection, analysis, glm, excluded, formula, comparison,
    beforePooling, showCi: bool(values.ci, true),
  }, { modelDraft, ...(modelOriginal ? { modelOriginal } : {}), settingsChange: selection.settingsChange });
}

function execRsmCreate(_sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const kind = str(values.design) === 'bbd' ? 'bbd' : 'ccd';
  const centers = Math.max(1, Math.round(num(values.centers, 5)));
  const randomize = bool(values.randomize, true);
  const seed = Math.round(num(values.seed, 20261122));
  const runs = kind === 'bbd'
    ? boxBehnkenDesign(centers, randomize, seed)
    : ccdDesign(Math.max(2, Math.min(5, Math.round(num(values.factors, 2)))), centers, randomize, seed);
  const k = runs[0]?.levels.length ?? 2;
  const names = ['A', 'B', 'C', 'D', 'E'].slice(0, k);
  const sheet = designWorksheet(runs, names, kind === 'bbd' ? 'Box-Behnken' : 'CCD');
  return raw('rsmcreate', { kind, centers, randomize, seed, runs, names }, { newSheet: sheet });
}

function execRsmAnalyze(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const response = numericColumn(sheet, values.response);
  const refs = refList(values, 'factors');
  const columns = refs.map((ref) => findColumnById(sheet, ref)).filter((c): c is Column => Boolean(c));
  if (columns.length < 2) throw new SharedExecutionError('res.needFactors', 'At least two factor columns are required.', { field: 'factors' });
  const factors = columns.map(factorFromColumn);
  assertColumnLengths(response, columns, 'factors'); // Issue 17
  const yValues = response.values.map((v) => (typeof v === 'number' ? v : null));
  const selection = resolveModelSelectionPure('rsmanalyze', sheet, values);
  let analysis: RsmAnalysis;
  try {
    analysis = analyzeRsm(yValues, factors, { terms: selection.terms, pooled: selection.pooledNames, allowZeroDf: true });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'glm.noDf' || code === 'glm.noData') throw new SharedExecutionError('res.doeNoDf', 'The response surface has no residual degrees of freedom.', { field: 'response' });
    throw error;
  }
  const glm = analysis.glm;
  const excluded = excludedTermNames(selection.catalog, selection.terms);
  const squares: ModelFactor[] = factors.map((factor) => ({
    name: `${factor.name}²`,
    kind: 'numeric',
    values: factor.values.map((value) => (typeof value === 'number' ? value * value : null)),
  }));
  const fitFactors = [...factors, ...squares];
  const baseline = excluded.length ? baselineFit(yValues, fitFactors, selection.catalog) : null;
  const comparison = comparisonFor(glm, analysis.pooling?.full, selection.terms, selection.pooledNames, excluded, fitFactors, yValues, selection.catalog, baseline);
  const formula = modelFormulaOf(selection.catalog, retainedModelTerms(selection.terms, analysis.pooling?.pooled), response.name || response.id);
  const model = buildRsmModel(glm, factors, analysis.stationary);
  const surface = rsmPredictSurface(model, { resolution: 101, unitMode: 'coded', includeDesignPoints: true });
  const modelDraft = draftFromRsmPayload(model, {
    response: { id: response.id, name: response.name || response.id },
    sheet, analysisId: 'rsmanalyze',
    control: {
      hierarchy: selection.mode, excluded,
      pooling: analysis.pooling
        ? analysis.pooling.pooled.map((term) => ({ term: term.name, df: term.df, ss: term.ss, estimable: term.estimable }))
        : [],
      fitMethod: 'rsm', formula,
    },
  });
  const modelOriginal = comparison
    ? draftFromGlm({
      glm: comparison.originalFit, factors: fitFactors, terms: comparison.originalTerms,
      response: { id: response.id, name: response.name || response.id, values: response.values },
      kind: 'rsm', codingMode: 'coded', sheet, analysisId: 'rsmanalyze',
      control: { hierarchy: selection.mode, excluded: [], pooling: [], fitMethod: 'rsm', formula: modelFormulaOf(selection.catalog, comparison.originalTerms, response.name || response.id) },
    })
    : undefined;
  return raw('rsmanalyze', {
    response: colRef(response), factors, selection, analysis, glm, model, surface, excluded, formula, comparison,
  }, { modelDraft, ...(modelOriginal ? { modelOriginal } : {}), settingsChange: selection.settingsChange });
}

/**
 * Power-spec construction — the ONE place the dialog's percent convention
 * is converted. Dialogs enter alpha/power as percentages (÷100); the API
 * takes fractions (0–1) and the GUI adapter does the conversion, exactly
 * as the GUI registry did. `powerprop1/2` use the normal approximation,
 * not an exact method — surfaced as the `power.propApprox` warning, never
 * silently.
 */
export type PowerUnits = 'percent' | 'fraction';

/**
 * Power-spec construction — the ONE place the dialog's percent convention
 * is converted. `units: 'percent'` is the GUI dialog contract (alpha/power
 * entered as percentages, ÷100); `units: 'fraction'` is the API contract
 * (alpha/power as 0–1 fractions, used as-is). Both produce the identical
 * internal `PowerSpec`, so the engine can never see a mixed convention.
 */
export function buildPowerSpec(method: PowerMethod, values: Record<string, unknown>, units: PowerUnits = 'percent'): { spec: PowerSpec; targetPower: number; p1: number; p2: number } {
  const solveRaw = str(values.solveFor);
  const solveFor: PowerSpec['solveFor'] = solveRaw === 'power' ? 'power' : solveRaw === 'difference' ? 'difference' : 'n';
  let alpha: number;
  let targetPower: number;
  if (units === 'fraction') {
    const alphaRaw = typeof values.alpha === 'number' ? values.alpha : Number(str(values.alpha).trim());
    alpha = Number.isFinite(alphaRaw) ? alphaRaw : 0.05;
    if (!(alpha > 0) || alpha > 0.5) {
      throw new SharedExecutionError('res.powerInvalidAlpha', 'Alpha must be a fraction between 0 and 0.5.', { field: 'alpha' });
    }
    const powerRaw = typeof values.power === 'number' ? values.power : Number(str(values.power).trim());
    targetPower = Number.isFinite(powerRaw) ? powerRaw : 0.9;
    if (!(targetPower >= 0.01) || targetPower > 0.9999) {
      throw new SharedExecutionError('validation.range', 'Target power must be a fraction between 0.01 and 0.9999.', { field: 'power' });
    }
  } else {
    // Dialog contract: percentages, including entries below 1%.
    const alphaText = typeof values.alpha === 'number' ? String(values.alpha) : str(values.alpha).trim();
    const alphaPercent = alphaText === '' ? 5 : Number(alphaText);
    if (!Number.isFinite(alphaPercent) || alphaPercent < 0.001 || alphaPercent > 50) {
      throw new SharedExecutionError('res.powerInvalidAlpha', 'Alpha must be between 0.001% and 50%.', { field: 'alpha' });
    }
    alpha = alphaPercent / 100;
    const powerText = str(values.power).trim();
    targetPower = powerText === '' ? 0.9 : Math.min(0.9999, Math.max(0.01, Number(powerText) / 100));
  }
  const isProp = method === 'oneProp' || method === 'twoProp';
  const p1 = Math.min(0.9999, Math.max(0.0001, num(values.p1, 0.5)));
  const p2 = Math.min(0.9999, Math.max(0.0001, num(values.p2, 0.6)));
  const spec: PowerSpec = {
    method,
    solveFor,
    alpha,
    alternative: altOf(values.alternative),
    sd: Math.max(1e-9, num(values.sd, 1)),
    groups: Math.max(2, Math.round(num(values.groups, 3))),
    p1,
    p2,
  };
  const nText = str(values.n).trim();
  if (nText !== '') spec.n = Math.max(2, Math.round(Number(nText)));
  spec.power = targetPower;
  const diffText = str(values.difference).trim();
  const baseDifference = isProp ? p2 - p1 : num(values.difference, 1);
  if (solveFor !== 'difference') {
    // The SIGN is evidence about the alternative: a negative δ under
    // 'greater' must not be silently mirrored into the high-power case.
    if (diffText !== '') spec.difference = Number(diffText);
    else if (isProp) spec.difference = baseDifference;
    else if (diffText === '') throw new SharedExecutionError('res.powerNeedDifference', 'A difference is required to solve for n or power.', { field: 'difference' });
  }
  if (solveFor === 'n' && spec.difference === undefined) throw new SharedExecutionError('res.powerNeedDifference', 'A difference is required to solve for n.', { field: 'difference' });
  if (solveFor === 'power' && spec.n === undefined) throw new SharedExecutionError('res.powerNeedN', 'A sample size is required to solve for power.', { field: 'n' });
  if (solveFor === 'difference' && spec.n === undefined) throw new SharedExecutionError('res.powerNeedN', 'A sample size is required to solve for the difference.', { field: 'n' });
  return { spec, targetPower, p1, p2 };
}

function execPower(analysisId: string, _sheet: Worksheet, values: Record<string, unknown>, options: ExecuteOptions = {}): RawAnalysisResult {
  const method = POWER_METHOD_BY_ID[analysisId];
  if (!method) throw new SharedExecutionError('analysis.unknown', `Unknown power analysis '${analysisId}'.`, { field: 'analysisId' });
  const { spec, targetPower, p1, p2 } = buildPowerSpec(method, values, options.powerUnits ?? 'percent');
  let solution: PowerSolution;
  try {
    solution = solvePower(spec);
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    if (code === 'power.unreachable') throw new SharedExecutionError('res.powerUnreachable', 'The requested power cannot be reached for this design.', { field: 'power' });
    throw new SharedExecutionError('res.powerFailed', 'The power calculation failed.', { details: { engineCode: code } });
  }
  const difference = solution.difference;
  const curve = powerCurve({ ...spec, n: solution.n, power: targetPower }, difference, 30);
  const warnings: string[] = [];
  const isProp = method === 'oneProp' || method === 'twoProp';
  if (isProp) warnings.push('power.propApprox');
  if (solution.power < spec.alpha + 1e-12 && spec.solveFor === 'power') warnings.push('power.belowAlpha');
  if (method === 'anova') warnings.push('power.anovaAssumption');
  if (method === 'twoT') warnings.push('power.twoSampleNote');
  if (method === 'paired') warnings.push('power.pairedNote');
  return raw(analysisId, { method, spec, solution, curve, targetPower, p1, p2 }, { warnings });
}

/* ── the single dispatch ──────────────────────────────────────────────── */

const EXECUTORS: Readonly<Record<string, (sheet: Worksheet, values: Record<string, unknown>, options?: ExecuteOptions) => RawAnalysisResult>> = {
  desc: execDesc,
  normality: execNormality,
  t1: execT1,
  t2: execT2,
  paired: execPaired,
  anova: execAnova,
  regression: execRegression,
  polyreg: execPolyreg,
  pareto: execPareto,
  boxplot: execBoxplot,
  scatter: execScatter,
  timeseries: execTimeseries,
  sort: execSort,
  standardize: execStandardize,
  recode: execRecode,
  glm: execGlm,
  doecreate: execDoeCreate,
  doeanalyze: execDoeAnalyze,
  rsmcreate: execRsmCreate,
  rsmanalyze: execRsmAnalyze,
  power1t: (s, v, o) => execPower('power1t', s, v, o),
  power2t: (s, v, o) => execPower('power2t', s, v, o),
  powerpaired: (s, v, o) => execPower('powerpaired', s, v, o),
  poweranova: (s, v, o) => execPower('poweranova', s, v, o),
  powerprop1: (s, v, o) => execPower('powerprop1', s, v, o),
  powerprop2: (s, v, o) => execPower('powerprop2', s, v, o),
  imr: execImr,
  xbarr: execXbarR,
  xbars: execXbarS,
  pchart: execPChart,
  npchart: execNpChart,
  cchart: execCChart,
  uchart: execUChart,
  capability: execCapability,
  histogram: execHistogram,
  gagerr: execGageRR,
  sixpack: execSixpack,
  capnonnormal: execCapNonnormal,
  weibull: execWeibull,
  calculator: execCalculator,
  random: execRandom,
};

export interface ExecuteOptions {
  /** Power alpha/power units: GUI dialogs use 'percent', the API uses
   *  'fraction'. Defaults to 'percent' (the legacy dialog contract). */
  powerUnits?: PowerUnits;
  /** Random-data generation: the API must require an explicit seed (the
   *  engine default is `Date.now()`); the GUI keeps its slot default
   *  20261121. Defaults to false. */
  requireExplicitSeed?: boolean;
}

/**
 * The single shared execution entry point. The GUI (`analyses.ts` `run()`)
 * and the API (`shared-api.ts` `runAnalysis()`) both call this — there is
 * no second execution path. Unknown ids throw a structured error; every
 * registry id (all 41, D1 audit complete) is executed.
 */
export function executeRaw(id: string, sheet: Worksheet, params: Record<string, unknown>, options: ExecuteOptions = {}): RawAnalysisResult {
  const executor = EXECUTORS[id];
  if (!executor) {
    throw new SharedExecutionError('analysis.unknown', `Unknown analysis '${id}'.`, { field: 'analysisId', details: { analysisId: id } });
  }
  try {
    return executor(sheet, params, options);
  } catch (error) {
    throw toSharedError(error, id);
  }
}

/** Re-exported for the GUI formatter: the cell-means table is a
 *  presentation input, computed from a fitted GLM (glm.ts:391). */
export { cellMeans };

/* ── the 15 D1-audited analyses (Worker 1, 2026-12-10) ───────────────────
 *  All engine bodies read firsthand (AUDIT15.md). Every executor below
 *  mirrors its registry wrapper's input handling exactly (same guards,
 *  same row-building, same defaults) and returns the raw engine result
 *  with closures stripped at this boundary. Nothing here formats.
 *  ───────────────────────────────────────────────────────────────────── */

/** A SpcValidationError becomes a structured error carrying the issue list. */
function runSpc<T>(fn: () => T, analysisId: string): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof SpcValidationError) {
      throw new SharedExecutionError('spc.invalid', 'The control-chart input failed validation.', {
        details: { analysisId, issues: error.issues },
      });
    }
    throw error;
  }
}

function sigmaMethodOf(values: Record<string, unknown>): SigmaMethod {
  const raw = str(values.sigmaMethod);
  return raw === 'z_bench' || raw === 'cpk_shift' ? raw : 'z_bench_shift';
}

function specLimit(values: Record<string, unknown>, key: string): number | null {
  return str(values[key]).trim() === '' ? null : num(values[key], NaN);
}

export interface ImrRaw { column: { id: string; name: string }; result: SpcResult }
export interface XbarRRaw { column: { id: string; name: string }; subgroup: number; result: SpcResult }
export interface XbarSRaw { column: { id: string; name: string }; size: number; groupMode: boolean; result: SpcResult }
export interface PChartRaw { column: { id: string; name: string }; defects: number[]; sizes: number[]; result: SpcResult }
export interface NpChartRaw { column: { id: string; name: string }; counts: number[]; size: number; result: SpcResult }
export interface CChartRaw { column: { id: string; name: string }; counts: number[]; result: SpcResult }
export interface UChartRaw { column: { id: string; name: string }; counts: number[]; sizes: number[]; result: SpcResult }
export interface CapabilityRaw {
  column: { id: string; name: string };
  result: CapabilityResult; sigmaMethod: SigmaMethod; subgroup: number;
}
export interface HistogramRaw {
  column: { id: string; name: string };
  values: number[]; summary: Summary;
  bins: { lo: number; hi: number; count: number }[];
  curve: { mean: number; sd: number; binWidth: number; points: { x: number; y: number }[] };
  lsl: number | null; usl: number | null; target: number | null;
}
export interface GageRRRaw {
  measurement: { id: string; name: string };
  rows: GrrRow[]; type: 'crossed' | 'nested'; tolerance: number | null; studyVar: number;
  result: GrrResult; conf: number;
}
export interface SixpackRaw {
  column: { id: string; name: string };
  result: Omit<SixpackResult, 'ad'> & { ad: SerializableAD };
  subgroup: number; sigmaMethod: SigmaMethod;
}
export interface CapNonnormalRaw {
  column: { id: string; name: string };
  dist: NonnormalDist;
  /** The fitted distribution, without its closures (fit.cdf/pdf/quantile
   *  are sampled into probplot/pdfPoints before stripping). `band` keeps
   *  the exact AD verdict union so the formatter's lookup is total. */
  fit: Omit<NonnormalFit, 'cdf' | 'pdf' | 'quantile'>;
  /** Positive values, sorted — the histogram / probplot x-values. */
  sorted: number[];
  pp: number; ppk: number; ppu: number; ppl: number; ppm: number; observedPpm: number;
  median: number; p00135: number; p99865: number;
  n: number; excluded: number; lsl: number | null; usl: number | null; target: number | null;
  probplot: { points: { x: number; y: number }[]; curve: { x: number; y: number }[] };
  pdfPoints: { x: number; y: number }[];
}
export interface WeibullRaw {
  column: { id: string; name: string };
  result: Omit<WeibullResult, 'percentile' | 'survival' | 'hazard' | 'ciBand' | 'band95'>;
  lognormal: LognormalReliability | null;
  conf: number;
  /** Sampled equivalents of the stripped closures (registry grid sizes). */
  ciBandPoints: { x: number; lo: number; hi: number }[];
  survivalPoints: { x: number; y: number }[];
  hazardPoints: { x: number; y: number }[];
  /** Percentiles evaluated inside the boundary, all p in (0,1) — the
   *  engine's percentile(p>=1) returns Infinity and is never called. */
  percentiles: { p: number; value: number }[];
}
export interface CalculatorRaw {
  formula: string; name: string;
  outcome: { values: (number | null)[]; constant: boolean; errors: number; rows: number };
}
export interface RandomRaw {
  kind: RandomKind; count: number; mean: number; sd: number; min: number; max: number;
  seed: number; name: string; values: number[];
}

function execImr(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const col = numericColumn(sheet, values.variable);
  const data = clean(numericValues(sheet, values.variable));
  // D1 precondition (registry parity): the engine has no minimum-n throw
  // (n=0 gives a NaN centre), so the API enforces n >= 5 itself.
  if (data.length < 5) throw new SharedExecutionError('res.insufficient', 'An I-MR chart needs at least 5 values.', { field: 'variable' });
  const result = imrChart(data);
  return raw('imr', { column: colRef(col), result });
}

function execXbarR(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const col = numericColumn(sheet, values.variable);
  const subgroup = Math.round(num(values.subgroup, 5));
  const data = numericValues(sheet, values.variable);
  if (clean(data).length < (subgroup < 2 ? 5 : subgroup * 3)) throw new SharedExecutionError('res.insufficient', 'Not enough values for the requested subgroup size.', { field: 'variable' });
  const result = runSpc(() => xbarRCharts(data, subgroup), 'xbarr');
  return raw('xbarr', { column: colRef(col), subgroup, result });
}

function execXbarS(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const col = numericColumn(sheet, values.variable);
  const groupCol = findColumnById(sheet, values.groups);
  const data = numericValues(sheet, values.variable);
  const size = Math.max(2, Math.round(num(values.subgroup, 5)));
  if (clean(data).length < size * 2) throw new SharedExecutionError('res.insufficient', 'Not enough values for the requested subgroup size.', { field: 'variable' });
  const result = runSpc(
    () => (groupCol
      ? xbarSCharts(data, { groupIds: groupCol.values.map((v) => (v === null || v === undefined || v === '' ? null : String(v))) })
      : xbarSCharts(data, { size })),
    'xbars',
  );
  return raw('xbars', { column: colRef(col), size, groupMode: Boolean(groupCol), result });
}

function execPChart(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const defectsCol = numericColumn(sheet, values.defects);
  const sizesCol = optionalNumericColumn(sheet, values.sizes);
  const defects: number[] = [];
  const sizes: number[] = [];
  const rows = rowCount(sheet);
  const constant = num(values.sampleSize, 0);
  for (let r = 0; r < rows; r += 1) {
    const dv = defectsCol.values[r];
    const sv = sizesCol ? sizesCol.values[r] : constant;
    const dEmpty = dv === null || dv === undefined || dv === '';
    const sEmpty = sizesCol ? sv === null || sv === undefined || sv === '' : false;
    // A row left completely blank is a skipped row; anything else is checked.
    if (dEmpty && sEmpty) continue;
    defects.push(dEmpty ? NaN : Number(dv));
    sizes.push(sEmpty ? NaN : Number(sv));
  }
  if (defects.length < 3) throw new SharedExecutionError('res.insufficient', 'A P chart needs at least 3 samples.', { field: 'defects' });
  const result = runSpc(() => pChart(defects, sizes), 'pchart');
  return raw('pchart', { column: colRef(defectsCol), defects, sizes, result });
}

function execNpChart(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const col = numericColumn(sheet, values.defectives);
  const counts = countRows(col);
  const size = Math.round(num(values.sampleSize, 100));
  const result = runSpc(() => npChart(counts, size), 'npchart');
  return raw('npchart', { column: colRef(col), counts, size, result });
}

function execCChart(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const col = numericColumn(sheet, values.defects);
  const counts = countRows(col);
  const result = runSpc(() => cChart(counts), 'cchart');
  return raw('cchart', { column: colRef(col), counts, result });
}

function execUChart(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const col = numericColumn(sheet, values.defects);
  const sizeCol = optionalNumericColumn(sheet, values.unitSizes);
  const counts = countRows(col);
  const constSize = Math.round(num(values.unitSize, 1));
  const sizes = sizeCol ? countRows(sizeCol) : counts.map(() => constSize);
  const result = runSpc(() => uChart(counts, sizes), 'uchart');
  return raw('uchart', { column: colRef(col), counts, sizes, result });
}

function execCapability(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const col = numericColumn(sheet, values.variable);
  const data = numericValues(sheet, values.variable);
  if (clean(data).length < 5) throw new SharedExecutionError('res.insufficient', 'Capability analysis needs at least 5 values.', { field: 'variable' });
  const lslValue = specLimit(values, 'lsl');
  const uslValue = specLimit(values, 'usl');
  const targetValue = specLimit(values, 'target');
  if (lslValue === null && uslValue === null) throw new SharedExecutionError('res.needSpec', 'At least one specification limit (LSL or USL) is required.', { field: 'lsl' });
  const sigmaMethod = sigmaMethodOf(values);
  const subgroup = Math.round(num(values.subgroup, 1));
  const result = capability(data, { lsl: lslValue, usl: uslValue, target: targetValue, subgroup, sigmaMethod });
  return raw('capability', { column: colRef(col), result, sigmaMethod, subgroup });
}

function execHistogram(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const col = numericColumn(sheet, values.variable);
  // D1 precondition: histogramBins does NOT filter its input — a NaN value
  // makes the counting loop throw TypeError. clean() to finite values first.
  const cleaned = clean(numericValues(sheet, values.variable));
  if (!cleaned.length) throw new SharedExecutionError('res.insufficient', 'The column has no numeric values.', { field: 'variable' });
  const bins = Math.round(num(values.bins, 0));
  const s = summarize(cleaned);
  const binCount = bins > 0 ? bins : undefined;
  const binsOut = histogramBins(cleaned, binCount);
  const curve = histogramCurve(cleaned, binCount);
  const opt = (key: string): number | null => (str(values[key]).trim() === '' ? null : num(values[key], NaN));
  return raw('histogram', {
    column: colRef(col), values: cleaned, summary: s, bins: binsOut, curve,
    lsl: opt('lsl'), usl: opt('usl'), target: opt('target'),
  });
}

function execGageRR(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const partCol = findColumnById(sheet, values.part);
  const opCol = findColumnById(sheet, values.operator);
  const measCol = numericColumn(sheet, values.measurement);
  if (!partCol || !opCol) throw new SharedExecutionError('req.input', 'Part and operator columns are required.', { field: 'part' });
  const rows: GrrRow[] = [];
  const count = rowCount(sheet);
  for (let r = 0; r < count; r += 1) {
    const measurement = measCol.values[r];
    if (typeof measurement !== 'number' || !Number.isFinite(measurement)) continue;
    rows.push({ part: textOf(partCol, r), operator: textOf(opCol, r), measurement });
  }
  if (rows.length < 6) throw new SharedExecutionError('res.insufficient', 'Gage R&R needs at least 6 measurements.', { field: 'measurement' });
  const type = str(values.type) === 'nested' ? 'nested' : 'crossed';
  const toleranceRaw = str(values.tolerance).trim();
  const tolerance = toleranceRaw === '' ? NaN : Math.abs(num(toleranceRaw, NaN));
  const studyVar = num(values.studyVar, 6);
  const conf = confOf(values.confidence);
  const result = gageRR(rows, type, {
    tolerance: Number.isFinite(tolerance) ? tolerance : undefined,
    studyVar,
    poolInteraction: bool(values.poolInteraction, false),
  });
  return raw('gagerr', {
    measurement: colRef(measCol), rows, type,
    tolerance: Number.isFinite(tolerance) ? tolerance : null,
    studyVar, result, conf,
  });
}

function execSixpack(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const col = numericColumn(sheet, values.variable);
  const data = numericValues(sheet, values.variable);
  if (clean(data).length < 5) throw new SharedExecutionError('res.insufficient', 'A capability sixpack needs at least 5 values.', { field: 'variable' });
  const lslValue = specLimit(values, 'lsl');
  const uslValue = specLimit(values, 'usl');
  const targetValue = specLimit(values, 'target');
  if (lslValue === null && uslValue === null) throw new SharedExecutionError('res.needSpec', 'At least one specification limit (LSL or USL) is required.', { field: 'lsl' });
  const sigmaMethod = sigmaMethodOf(values);
  const subgroup = Math.max(1, Math.round(num(values.subgroup, 1)));
  const six = capabilitySixpack(data, { subgroup, lsl: lslValue, usl: uslValue, target: targetValue, sigmaMethod });
  // Strip the non-serialisable ADResult.cdf closure; expose scalar AD fields.
  const { cdf: _cdf, ...adRest } = six.ad as unknown as Record<string, unknown>;
  void _cdf;
  const result: SixpackRaw['result'] = { ...six, ad: serializableAD(six.ad) };
  void adRest;
  return raw('sixpack', { column: colRef(col), result, subgroup, sigmaMethod });
}

function execCapNonnormal(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const col = numericColumn(sheet, values.variable);
  const data = numericValues(sheet, values.variable);
  const validCount = clean(data).filter((v) => v > 0).length;
  // Weibull / lognormal / gamma live on (0, ∞): a zero or negative value
  // cannot be fitted, so it is excluded AND counted, never dropped silently.
  if (!validCount) throw new SharedExecutionError('nonnormal.invalidData', 'No positive values to fit: the distribution lives on (0, ∞).', { field: 'variable' });
  if (validCount < 5) throw new SharedExecutionError('res.insufficient', 'Non-normal capability needs at least 5 positive values.', { field: 'variable' });
  const rawDist = str(values.distribution);
  const dist: NonnormalDist = rawDist === 'lognormal' || rawDist === 'gamma' ? rawDist : 'weibull';
  const lslValue = specLimit(values, 'lsl');
  const uslValue = specLimit(values, 'usl');
  const targetValue = specLimit(values, 'target');
  const result = nonnormalCapability(data, dist, { lsl: lslValue, usl: uslValue, target: targetValue });
  const fit = result.fit;
  // Strip the four closures (fit.cdf/pdf/quantile, percentile) AFTER using
  // them to sample the probplot curve and the fitted PDF — the same grids
  // the GUI registry builds from them.
  const sorted = clean(data).filter((v) => v > 0).sort((a, b) => a - b);
  const n = sorted.length;
  const points = sorted.map((t, i) => {
    const f = Math.min(1 - 1e-9, Math.max(1e-9, (i + 1 - 0.3) / (n + 0.4)));
    const y = normalInv(f);
    return { x: dist === 'gamma' ? t : Math.log(t), y };
  });
  const curve: { x: number; y: number }[] = [];
  const xLo = dist === 'gamma' ? sorted[0] : Math.log(sorted[0]);
  const xHi = dist === 'gamma' ? sorted[n - 1] : Math.log(sorted[n - 1]);
  for (let i = 0; i <= 80; i += 1) {
    const x = xLo + ((xHi - xLo) * i) / 80;
    const time = dist === 'gamma' ? x : Math.exp(x);
    const f = Math.min(1 - 1e-9, Math.max(1e-9, fit.cdf(time)));
    curve.push({ x, y: normalInv(f) });
  }
  const binWidth = histogramBins(sorted).length ? histogramBins(sorted)[0].hi - histogramBins(sorted)[0].lo : 1;
  const pdfPoints: { x: number; y: number }[] = [];
  const lo = Math.min(sorted[0], result.lsl ?? sorted[0]);
  const hi = Math.max(sorted[n - 1], result.usl ?? sorted[n - 1]);
  for (let i = 0; i <= 100; i += 1) {
    const x = lo + ((hi - lo) * i) / 100;
    pdfPoints.push({ x, y: fit.pdf(x) * n * binWidth });
  }
  return raw('capnonnormal', {
    column: colRef(col), dist,
    fit: { dist: fit.dist, params: fit.params, n: fit.n, excluded: fit.excluded, ad: fit.ad, adAdjusted: fit.adAdjusted, critical: fit.critical, band: fit.band },
    pp: result.pp, ppk: result.ppk, ppu: result.ppu, ppl: result.ppl,
    ppm: result.ppm, observedPpm: result.observedPpm,
    median: result.median, p00135: result.p00135, p99865: result.p99865,
    n: result.n, excluded: result.excluded, lsl: result.lsl, usl: result.usl, target: result.target,
    probplot: { points, curve }, pdfPoints, sorted,
  });
}

function execWeibull(sheet: Worksheet, values: Record<string, unknown>): RawAnalysisResult {
  const timeCol = numericColumn(sheet, values.time);
  const censorCol = optionalNumericColumn(sheet, values.censor);
  const censoredIsOne = str(values.censorCode) !== '0=censored';
  const rows: WeibullInput[] = [];
  const total = rowCount(sheet);
  for (let r = 0; r < total; r += 1) {
    const time = timeCol.values[r];
    if (typeof time !== 'number' || !Number.isFinite(time) || time <= 0) continue;
    let censored = false;
    if (censorCol) {
      const rawVal = censorCol.values[r];
      if (rawVal === null || rawVal === undefined || rawVal === '') continue;
      const code = typeof rawVal === 'number' ? rawVal : Number(rawVal);
      if (!Number.isFinite(code)) continue;
      censored = censoredIsOne ? code === 1 : code === 0;
    }
    rows.push({ time, censored });
  }
  const conf = confOf(values.confidence);
  const fitted = fitWeibull(rows, conf);
  // Lognormal alternative on the same right-censored sample; failure is
  // swallowed (lognormal = null) exactly as in the registry.
  let lognormal: LognormalReliability | null = null;
  try {
    lognormal = fitLognormalReliability(rows);
  } catch {
    lognormal = null;
  }
  // Strip the five closures AFTER sampling the grids the registry draws:
  // CI band at 31 x-points, survival/hazard at 61 points.
  const xLo = Math.min(...fitted.points.map((p) => p.x));
  const xHi = Math.max(...fitted.points.map((p) => p.x));
  const ciBandPoints: { x: number; lo: number; hi: number }[] = [];
  for (let i = 0; i <= 30; i += 1) {
    const x = xLo + ((xHi - xLo) * i) / 30;
    const band = fitted.ciBand(x, conf);
    ciBandPoints.push({ x, lo: band[0], hi: band[1] });
  }
  const maxTime = Math.max(...rows.map((r) => r.time));
  const survivalPoints: { x: number; y: number }[] = [];
  const hazardPoints: { x: number; y: number }[] = [];
  for (let i = 0; i <= 60; i += 1) {
    const t = (maxTime * 2.2 * i) / 60;
    survivalPoints.push({ x: t, y: fitted.survival(t) });
    hazardPoints.push({ x: t, y: fitted.hazard(t) });
  }
  // Percentiles only at p in (0,1): the engine's percentile(p>=1) returns
  // Infinity (D6: never emit it as a JSON number), so it is never called.
  const percentiles = [0.01, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95, 0.99].map((p) => ({ p, value: fitted.percentile(p) }));
  const { percentile: _p, survival: _s, hazard: _h, ciBand: _c, band95: _b, ...scalar } = fitted as unknown as Record<string, unknown>;
  void _p; void _s; void _h; void _c; void _b;
  const result = scalar as unknown as WeibullRaw['result'];
  const warnings = fitted.censored > 0
    ? ['weibull.bootstrap300: censored data runs a 300-replicate deterministic parametric bootstrap for the AD p-value; allow extra wall time.']
    : [];
  return raw('weibull', { column: colRef(timeCol), result, lognormal, conf, ciBandPoints, survivalPoints, hazardPoints, percentiles }, { warnings });
}

function execCalculator(sheet: Worksheet, values: Record<string, unknown>, _options?: ExecuteOptions): RawAnalysisResult {
  const formula = str(values.formula).trim();
  if (!formula) throw new SharedExecutionError('calc.emptyFormula', 'A formula is required.', { field: 'formula' });
  const outcome = evaluateFormula(formula, sheet);
  const name = targetName(sheet, values, 'Result');
  const patch = withColumn(sheet, name, outcome.values);
  return raw('calculator', { formula, name, outcome }, { sheetPatch: patch });
}

function execRandom(sheet: Worksheet, values: Record<string, unknown>, options: ExecuteOptions = {}): RawAnalysisResult {
  const count = Math.max(1, Math.min(5000, Math.round(num(values.count, 30))));
  const kind = (str(values.distribution) || 'normal') as RandomKind;
  const mean = num(values.mean, 0);
  const sd = num(values.sd, 1);
  const min = num(values.min, 0);
  const max = num(values.max, 10);
  // The API must validate finiteness: the engine propagates non-finite
  // mean/sd/min/max into NaN output with no guard of its own.
  for (const [key, v] of [['mean', mean], ['sd', sd], ['min', min], ['max', max]] as const) {
    if (!Number.isFinite(v)) throw new SharedExecutionError('validation.range', `Random parameter '${key}' must be finite.`, { field: key });
  }
  let seed: number;
  if (values.seed === undefined || values.seed === null || values.seed === '') {
    // D1 precondition: the engine default seed is Date.now() (non-deterministic).
    // The API requires an explicit seed; the GUI keeps its slot default 20261121.
    if (options.requireExplicitSeed) {
      throw new SharedExecutionError('random.seedRequired', 'An explicit seed is required for reproducible random data.', { field: 'seed' });
    }
    seed = 20261121;
  } else {
    seed = Math.round(num(values.seed, 20261121));
  }
  const generated = generateRandom({ kind, count, mean, sd, min, max, seed });
  const name = targetName(sheet, values, `${kind === 'normal' ? 'Normal' : kind === 'uniform' ? 'Uniform' : 'Integer'} data`);
  const patch = withColumn(sheet, name, generated);
  return raw('random', { kind, count, mean, sd, min, max, seed, name, values: generated }, { sheetPatch: patch });
}
