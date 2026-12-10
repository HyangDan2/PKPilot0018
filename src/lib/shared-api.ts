/* ─────────────────────────────────────────────────────────────────────────
   Target repo path: src/lib/shared-api.ts  (NEW file)
   Baseline: HyangDan2/PKPilot0018 @ de67c1c32ecb0b4ad66848fcd841bb609872e291
   Work order: WO-STATELIA-MCP-01, Phase C (PO-approved, D1–D6).
   Branch (created separately by the coordinator): feat/shared-analysis-api

   The Shared Analysis API: the public, language-neutral, DOM-free surface
   over the Sigrdrifa engine. It adds only thin, pure adapters (parameter
   validation, Worksheet↔value-array translation, the D6 raw-result
   envelope). It does NOT re-implement any statistic, never formats a
   number into a string, and never touches storage.

   Execution always goes through `shared-execution.ts` (`executeRaw`) — the
   same core the GUI `run()` uses. This module never calls `def.run()`.

   D1 AUDIT UPDATE (Worker 1, 2026-12-10): all 41 analyses audited —
   SUPPORTED 16, SWC 25, CONDITIONAL 0. Every registry entry is supported.

   Discovery (`listAnalyses` / `getAnalysisSchema`) is derived from the
   data-only `analysis-registry.ts` (HF01 FIX-04) — no duplicated list, no
   manual hardcoding of ids, and no import of the GUI adapter
   `analyses.ts`. (The registry carries no `category` field, so the
   category shown in `listAnalyses` is display metadata taken from the
   Phase A coverage matrix (05); it is not a second registry and never
   gates execution.)

   Node/DOM-free: no window/document/localStorage/IndexedDB/navigator/fetch,
   no new runtime dependencies, no MCP imports. The registry comes from
   the data-only `analysis-registry.ts` (HF01 FIX-04, Issue 3 closed):
   this module no longer imports `analyses.ts`, so the engine package
   import graph does not carry the GUI adapter or its formatter. The
   GUI adapter (`analyses.ts`) imports the same registry module.
   ───────────────────────────────────────────────────────────────────────── */

import type { Column, Worksheet } from '../types';
import { ANALYSIS_REGISTRY, findRegistryEntry, registryDefaultValues, type AnalysisRegistryEntry, type SlotDef } from './analysis-registry';
import {
  API_CONTRACT_VERSION,
  ENGINE_BASELINE_COMMIT,
  ENGINE_NAME,
  ENGINE_PACKAGE_VERSION,
  ENGINE_SOURCE_REVISION,
  ENGINE_VERSION,
  SOURCE_REVISION_STAMPED,
  isValidSourceRevision,
} from './version';
export {
  API_CONTRACT_VERSION, ENGINE_BASELINE_COMMIT, ENGINE_NAME, ENGINE_PACKAGE_VERSION,
  ENGINE_SOURCE_REVISION, ENGINE_VERSION, SOURCE_REVISION_STAMPED,
  assertStampedSourceRevision, isValidSourceRevision,
} from './version';
import {
  AUDITED_15_ENGINES,
  SUPPORTED_ANALYSIS_IDS,
  executeRaw,
  normalizeParams,
  validateParams,
  toSharedError,
  SharedExecutionError,
  type RawAnalysisResult,
} from './shared-execution';
import {
  createWorksheet as createWorksheetIdentity,
  validateWorksheetIdentity,
  type ColumnInput,
  type IdentityMapping,
} from './worksheet-identity';

/* ── versions (HF01 FIX-03) ───────────────────────────────────────────────
 *  All versions come from the single management point `version.ts`:
 *  Application 1.0.1, Sigrdrifa Engine 1.0.0, Engine Package 0.1.0,
 *  API Contract 1. This module declares NO version literal of its own
 *  (the Phase C Issue 1 discrepancy — API '1.0.1' vs App.tsx
 *  'sigrun-1.2' — is closed by FIX-03; see
 *  VERSION_IDENTITY_CONTRACT.md). `ENGINE_SOURCE_REVISION` is the
 *  build-stamped source SHA, or `'unstamped'` when the build carries
 *  no valid stamp (RQ01 §5: it is NEVER the baseline commit any more
 *  — baseline and build SHA are separate fields).
 *
 *  SHA CONSISTENCY (RQ01 §5): the same revision must appear in three
 *  places, and `checkEngineInfoConsistency` below verifies it:
 *  · `getEngineInfo().engineSourceRevision` (and its alias
 *    `engineBuild`, which must always equal it),
 *  · the Package Manifest `dist/source-revision.json`
 *    field `engineSourceRevision`,
 *  · the Release Manifest field `engineSourceRevision`.
 *  All three must be the identical string: either the same valid
 *  40-hex SHA (stamped release build) or `'unstamped'` (never a
 *  release). `baselineCommit` must equal `ENGINE_BASELINE_COMMIT`
 *  in all three and must never equal `engineSourceRevision` on a
 *  stamped build. A release build additionally requires
 *  `sourceRevisionStamped === true`; see
 *  `assertStampedSourceRevision` in `version.ts`.
 *
 *  UNITS (HF01 Issue 16, docs only — no numeric change):
 *  `confidence` is PERCENT (registry slot 50–99.99, default 95) on
 *  both the GUI and API paths; `confOf` tolerates a 0–1 fraction as
 *  legacy input but percent is canonical. Power alpha/power are the
 *  exception: the API takes them as 0–1 FRACTIONS, the GUI dialogs
 *  as PERCENT (converted in `buildPowerSpec`). */

export interface EngineInfo {
  engine: typeof ENGINE_NAME;
  engineVersion: string;
  apiContractVersion: number;
  schemaVersion: number;
  packageVersion: string;
  baselineCommit: string;
  engineBuild: string;
  engineSourceRevision: string;
  /** True exactly when `engineSourceRevision` is a valid stamped SHA.
   *  False means the build is unstamped (`engineSourceRevision ===
   *  'unstamped'`) and must never be shipped as a release. */
  sourceRevisionStamped: boolean;
  analysesCount: number;
  supportedCount: number;
}

export function getEngineInfo(): EngineInfo {
  return {
    engine: ENGINE_NAME,
    engineVersion: ENGINE_VERSION,
    apiContractVersion: API_CONTRACT_VERSION,
    schemaVersion: API_CONTRACT_VERSION,
    packageVersion: ENGINE_PACKAGE_VERSION,
    baselineCommit: ENGINE_BASELINE_COMMIT,
    engineBuild: ENGINE_SOURCE_REVISION,
    engineSourceRevision: ENGINE_SOURCE_REVISION,
    sourceRevisionStamped: SOURCE_REVISION_STAMPED,
    analysesCount: ANALYSIS_REGISTRY.length,
    supportedCount: SUPPORTED_ANALYSIS_IDS.length,
  };
}

/**
 * SHA consistency check (RQ01 §5). Verifies the revision fields of
 * one `EngineInfo` against each other and against the decided version
 * scheme, and verifies a Package Manifest / Release Manifest revision
 * record when one is supplied (the record's `engineSourceRevision`,
 * `baselineCommit`, `packageVersion`, `engineVersion` and
 * `apiContractVersion` must all match this `EngineInfo` exactly).
 * Returns the list of mismatches; an empty list means consistent.
 * This is the check the release manifest verifier
 * (`scripts/verify-source-revision.mjs`) runs over the built
 * artifact, the Package Manifest (`dist/source-revision.json`) and
 * the Release Manifest — the three must agree field for field.
 */
export function checkEngineInfoConsistency(
  info: EngineInfo,
  manifest?: {
    engineSourceRevision?: unknown;
    baselineCommit?: unknown;
    packageVersion?: unknown;
    engineVersion?: unknown;
    apiContractVersion?: unknown;
  },
): string[] {
  const problems: string[] = [];
  if (info.engineBuild !== info.engineSourceRevision) {
    problems.push(`engineBuild (${info.engineBuild}) !== engineSourceRevision (${info.engineSourceRevision})`);
  }
  if (info.engineVersion !== ENGINE_VERSION) problems.push(`engineVersion (${info.engineVersion}) !== ${ENGINE_VERSION}`);
  if (info.packageVersion !== ENGINE_PACKAGE_VERSION) problems.push(`packageVersion (${info.packageVersion}) !== ${ENGINE_PACKAGE_VERSION}`);
  if (info.apiContractVersion !== API_CONTRACT_VERSION) problems.push(`apiContractVersion (${info.apiContractVersion}) !== ${API_CONTRACT_VERSION}`);
  if (info.schemaVersion !== API_CONTRACT_VERSION) problems.push(`schemaVersion (${info.schemaVersion}) !== ${API_CONTRACT_VERSION}`);
  if (info.baselineCommit !== ENGINE_BASELINE_COMMIT) problems.push(`baselineCommit (${info.baselineCommit}) !== ${ENGINE_BASELINE_COMMIT}`);
  if (!isValidSourceRevision(info.baselineCommit)) problems.push(`baselineCommit (${info.baselineCommit}) is not a valid 40-hex SHA`);
  if (info.sourceRevisionStamped !== isValidSourceRevision(info.engineSourceRevision)) {
    problems.push(`sourceRevisionStamped (${info.sourceRevisionStamped}) disagrees with engineSourceRevision (${info.engineSourceRevision})`);
  }
  if (info.sourceRevisionStamped) {
    if (info.engineSourceRevision === info.baselineCommit) {
      problems.push('stamped engineSourceRevision equals baselineCommit (baseline and build SHA must differ)');
    }
    if (info.engineSourceRevision.includes(':')) problems.push('engineSourceRevision contains \':\' (never a "sha:branch" pair)');
  } else if (info.engineSourceRevision !== 'unstamped') {
    problems.push(`unstamped engineSourceRevision must be 'unstamped', got (${info.engineSourceRevision})`);
  }
  if (manifest) {
    const fields = ['engineSourceRevision', 'baselineCommit', 'packageVersion', 'engineVersion', 'apiContractVersion'] as const;
    fields.forEach((field) => {
      if (manifest[field] !== undefined && manifest[field] !== info[field]) {
        problems.push(`manifest ${field} (${String(manifest[field])}) !== EngineInfo ${field} (${String(info[field])})`);
      }
    });
  }
  return problems;
}

/** Throwing form of `checkEngineInfoConsistency` for release gates. */
export function assertEngineInfoConsistent(
  info: EngineInfo,
  manifest?: Parameters<typeof checkEngineInfoConsistency>[1],
): void {
  const problems = checkEngineInfoConsistency(info, manifest);
  if (problems.length) {
    throw new Error(`release.sourceRevision.mismatch: EngineInfo / manifest SHA consistency failed: ${problems.join('; ')}`);
  }
}

/* ── discovery ────────────────────────────────────────────────────────── */

/** Display categories from the Phase A coverage matrix (05). Metadata only;
 *  execution never consults this table. */
const CATEGORY_BY_ID: Readonly<Record<string, string>> = {
  desc: 'Descriptive', normality: 'Inference', t1: 'Inference', t2: 'Inference',
  paired: 'Inference', anova: 'Inference', regression: 'Regression', polyreg: 'Regression',
  imr: 'SPC', xbarr: 'SPC', xbars: 'SPC', pchart: 'SPC', npchart: 'SPC',
  cchart: 'SPC', uchart: 'SPC', capability: 'Capability', sixpack: 'Capability',
  capnonnormal: 'Capability', gagerr: 'Measurement systems', weibull: 'Reliability',
  pareto: 'Charts', histogram: 'Charts', boxplot: 'Charts', scatter: 'Charts',
  timeseries: 'Charts', calculator: 'Data manipulation', random: 'Data manipulation',
  sort: 'Data manipulation', standardize: 'Data manipulation', recode: 'Data manipulation',
  glm: 'Regression', doecreate: 'DOE', doeanalyze: 'DOE', rsmcreate: 'RSM', rsmanalyze: 'RSM',
  power1t: 'Power', power2t: 'Power', powerpaired: 'Power', poweranova: 'Power',
  powerprop1: 'Power', powerprop2: 'Power',
};

/** Engine function(s) behind each audited analysis (the direct call the
 *  API makes — never `def.run()`). Conditional ids name the engine that
 *  must still be audited. */
const ENGINE_FUNCTION_BY_ID: Readonly<Record<string, string>> = {
  desc: 'stats.summarize', normality: 'stats.adNormality', t1: 'stats.tTest1',
  t2: 'stats.tTest2', paired: 'stats.pairedT', anova: 'stats.anovaOneWay + stats.tukeyHSD',
  regression: 'stats.regress', polyreg: 'glm.fitGlm', scatter: 'stats.regress',
  timeseries: 'stats.summarize', boxplot: 'stats.summarize',
  pareto: 'shared-execution (pure counting)', sort: 'shared-execution (pure transform)',
  standardize: 'stats.mean/stats.stdev', recode: 'shared-execution (pure transform)',
  glm: 'glm.fitGlm + errorPooling.fitWithPooling',
  doecreate: 'doe.factorialDesign + doe.designWorksheet',
  doeanalyze: 'doe.analyzeFactorial', rsmcreate: 'doe.ccdDesign / doe.boxBehnkenDesign',
  rsmanalyze: 'doe.analyzeRsm + doe.buildRsmModel',
  power1t: 'power.solvePower + power.powerCurve', power2t: 'power.solvePower + power.powerCurve',
  powerpaired: 'power.solvePower + power.powerCurve', poweranova: 'power.solvePower + power.powerCurve',
  powerprop1: 'power.solvePower + power.powerCurve', powerprop2: 'power.solvePower + power.powerCurve',
  imr: 'spc.imrChart', xbarr: 'spc.xbarRCharts', xbars: 'spc.xbarSCharts',
  pchart: 'spc.pChart', npchart: 'spc.npChart', cchart: 'spc.cChart', uchart: 'spc.uChart',
  capability: 'capability.capability', histogram: 'charts.histogramBins + charts.histogramCurve',
  gagerr: 'gagerr.gageRR', sixpack: 'sixpack.capabilitySixpack',
  capnonnormal: 'nonnormal.nonnormalCapability', weibull: 'reliability.fitWeibull (+ fitLognormalReliability)',
  calculator: 'calc.evaluateFormula', random: 'random.generateRandom',
};

export interface AnalysisInfo {
  id: string;
  titleKey: string;
  category: string;
  supported: boolean;
  /** Why an analysis is not supported (conditional / unaudited engine). */
  reason?: string;
  slots: string[];
  dialogKind?: 'power';
}

export function listAnalyses(): AnalysisInfo[] {
  // D1 audit complete (Worker 1, 2026-12-10): all 41 engines audited,
  // SUPPORTED 16 + SWC 25, CONDITIONAL 0. Every registry entry is supported.
  return ANALYSIS_REGISTRY.map((def) => ({
    id: def.id,
    titleKey: def.titleKey,
    category: CATEGORY_BY_ID[def.id] ?? 'Unknown',
    supported: (SUPPORTED_ANALYSIS_IDS as readonly string[]).includes(def.id),
    slots: def.slots.map((slot) => slot.key),
    ...(def.dialogKind ? { dialogKind: def.dialogKind } : {}),
  }));
}

export interface AnalysisSchema {
  id: string;
  titleKey: string;
  category: string;
  supported: boolean;
  reason?: string;
  engineFunction: string;
  slots: SlotDef[];
  defaults: Record<string, unknown>;
  notes: string[];
}

export function getAnalysisSchema(id: string): AnalysisSchema {
  const def = findRegistryEntry(id);
  if (!def) {
    throw new SharedExecutionError('analysis.unknown', `Unknown analysis '${id}'.`, { field: 'analysisId', details: { analysisId: id } });
  }
  const supported = (SUPPORTED_ANALYSIS_IDS as readonly string[]).includes(id);
  const audited15 = AUDITED_15_ENGINES[id];
  const notes: string[] = [];
  if (id === 'powerprop1' || id === 'powerprop2') notes.push('power.propApprox: proportion power uses the normal approximation, not an exact method.');
  if (id === 'normality') notes.push('normality.serializable: the ADResult cdf closure is replaced by sorted values + fitted mean/sd.');
  if (id === 'standardize') notes.push('standardize.zeroVariance: a constant column is an explicit error, not NaN z-scores.');
  if (id === 'scatter') notes.push('scatter.maxCombos: at most 36 X-Y combinations per run.');
  if (id === 'imr') notes.push('imr.minN: the API enforces n >= 5 (registry parity; the engine has no minimum-n throw).');
  if (id === 'xbarr' || id === 'xbars') notes.push('spc.subgroupSummary: the result surfaces skipped/leftover/missing rows; subgroup boundaries follow original row order.');
  if (id === 'histogram') notes.push('histogram.cleanFirst: values are cleaned to finite numbers before binning (NaN input throws TypeError in histogramBins).');
  if (id === 'sixpack') notes.push('sixpack.serializable: the ADResult cdf closure is stripped; scalar AD fields are exposed.');
  if (id === 'capnonnormal') notes.push('capnonnormal.serializable: fit.cdf/pdf/quantile and percentile closures are stripped; params/AD/percentiles are scalars plus sampled grids.');
  if (id === 'weibull') notes.push('weibull.serializable: the 5 closures (percentile/survival/hazard/ciBand/band95) are stripped; sampled grids are returned. percentile(p>=1) returns Infinity and is never evaluated. Censored fits run a 300-replicate deterministic bootstrap (latency note).');
  if (id === 'calculator') notes.push('calculator.worksheet: Worksheet-in / Worksheet-out transform; the result is returned as a JSON sheet mutation, not a statistics payload.');
  if (id === 'random') notes.push('random.explicitSeed: an explicit seed is required on the API path (the engine default is Date.now()); the GUI keeps its slot default 20261121. Count is clamped to [1, 5000].');
  if (id === 'glm') notes.push('glm.singleLevelFactor: a factor with a single level in the fitted model is refused with a structured error (r2 = 0 is no longer returned for it).');
  if (id.startsWith('power')) notes.push('power.units: API alpha/power are 0-1 fractions; GUI dialogs use percent. Confidence is percent (50-99.99) on both paths.');
  if (def.slots.some((slot) => slot.key === 'confidence')) notes.push('confidence.units: PERCENT, 50-99.99 (default 95). A 0-1 fraction is tolerated as legacy input; percent is canonical.');
  if (audited15) notes.push(`D1 audit: ${audited15.verdict} — ${audited15.precondition}`);
  return {
    id: def.id,
    titleKey: def.titleKey,
    category: CATEGORY_BY_ID[def.id] ?? 'Unknown',
    supported,
    engineFunction: ENGINE_FUNCTION_BY_ID[id] ?? 'unknown',
    slots: def.slots.map((slot) => ({ ...slot })),
    defaults: registryDefaultValues(def),
    notes,
  };
}

/* ── D6 envelope: non-finite encoding, null causes, error contract ───── */

/** Why a number is not a number. The four D6 cases, kept distinct. */
export type NonFiniteReason =
  | 'empty-input' // no usable values at all (e.g. Summary of an empty sample)
  | 'undefined-statistic' // the statistic does not exist for this data (constant-sample t)
  | 'numerical-failure' // the computation itself failed (singular fit, leverage 1)
  | 'infinite-result'; // a genuine ±Infinity (one-sided CI bound, F with msWithin 0)

export interface NonFiniteEntry {
  path: string;
  reason: NonFiniteReason;
  sign?: 1 | -1;
  /** The raw value that was encoded, for diagnostics (`"NaN"` / `"Infinity"`). */
  raw: string;
}

/** A null in the payload is never implicit: every null leaf is listed here
 *  with its field path and a cause code. */
export interface NullEntry {
  path: string;
  cause: string;
}

export interface ApiError {
  code: string;
  message: string;
  field?: string;
  details?: Record<string, unknown>;
  retryable: boolean;
}

export interface NumericalValidity {
  /** Every non-finite number found, with its path and reason. */
  nonFinite: NonFiniteEntry[];
  /** Every null leaf found, with its path and cause. */
  nulls: NullEntry[];
}

export interface RawResultEnvelope {
  apiContractVersion: number;
  engineVersion: string;
  engineBuild: string;
  engineSourceRevision: string;
  analysisId: string;
  /** The raw result payload: unrounded original numbers. Non-finite numbers
   *  are tagged objects, never bare NaN/±Infinity, never strings. */
  result: Record<string, unknown> | null;
  model?: Record<string, unknown> | null;
  modelOriginal?: Record<string, unknown> | null;
  worksheetMutation?: { sheetPatch?: Worksheet; newSheet?: Worksheet };
  warnings: string[];
  numericalValidity: NumericalValidity;
  errors: ApiError[];
}

/** A tagged non-finite number. `value` is always null so a consumer can
 *  tell "no number here" from any real number; `reason` says why. */
export type EncodedNonFinite = { value: null; reason: NonFiniteReason; path: string; sign?: 1 | -1 };

type NullCauseMap = Record<string, string>;

/** Classify a NaN by its field path. Callers pass the causes they know
 *  (e.g. a t-statistic NaN is `undefined-statistic`); anything unclassified
 *  is `undefined-statistic` and is still listed explicitly. */
function nanReason(path: string, causes: NullCauseMap): NonFiniteReason {
  const leaf = path.split('.').pop() ?? '';
  if (/^(n|nStar)$/.test(leaf)) return 'empty-input';
  if (leaf === 't' || leaf === 'p' || leaf === 'f') return 'undefined-statistic';
  if (leaf === 'r2pred' || leaf === 'press') return 'numerical-failure';
  return (causes[path] as NonFiniteReason | undefined) ?? 'undefined-statistic';
}

export interface EncodeContext {
  nonFinite: NonFiniteEntry[];
  nulls: NullEntry[];
  /** Known null causes, keyed by field path (e.g. `lsl` → `not-set`). */
  nullCauses?: NullCauseMap;
  /** Known NaN reasons, keyed by field path. */
  nanReasons?: NullCauseMap;
}

/** Recursively encode a raw payload into JSON-safe form. Throws
 *  `encoding.nonSerializable` on a function (or other non-JSON value) —
 *  a function must never cross the boundary (see the normality `cdf`). */
export function encodeValue(value: unknown, path: string, ctx: EncodeContext): unknown {
  if (typeof value === 'number') {
    if (Number.isFinite(value)) return value;
    if (Number.isNaN(value)) {
      const reason = nanReason(path, ctx.nanReasons ?? {});
      ctx.nonFinite.push({ path, reason, raw: 'NaN' });
      return { value: null, reason, path } satisfies EncodedNonFinite;
    }
    const sign = value > 0 ? 1 : -1;
    ctx.nonFinite.push({ path, reason: 'infinite-result', sign, raw: value > 0 ? 'Infinity' : '-Infinity' });
    return { value: null, reason: 'infinite-result', path, sign } satisfies EncodedNonFinite;
  }
  if (value === null) {
    ctx.nulls.push({ path, cause: ctx.nullCauses?.[path] ?? 'unspecified-null' });
    return null;
  }
  if (value === undefined) return undefined; // absent field: omitted, never null
  if (typeof value === 'function') {
    throw new SharedExecutionError('encoding.nonSerializable', `Value at '${path}' is a function and cannot cross the API boundary.`, { field: path });
  }
  if (Array.isArray(value)) {
    return value.map((item, i) => encodeValue(item, `${path}[${i}]`, ctx));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    Object.entries(value as Record<string, unknown>).forEach(([key, item]) => {
      const encoded = encodeValue(item, path ? `${path}.${key}` : key, ctx);
      if (encoded !== undefined) out[key] = encoded;
    });
    return out;
  }
  return value;
}

function errorEnvelope(analysisId: string, error: ApiError): RawResultEnvelope {
  return {
    apiContractVersion: API_CONTRACT_VERSION,
    engineVersion: ENGINE_VERSION,
    engineBuild: ENGINE_SOURCE_REVISION,
    engineSourceRevision: ENGINE_SOURCE_REVISION,
    analysisId,
    result: null,
    warnings: [],
    numericalValidity: { nonFinite: [], nulls: [] },
    errors: [error],
  };
}

function toApiError(error: unknown, analysisId: string): ApiError {
  const shared = toSharedError(error, analysisId);
  return {
    code: shared.code,
    message: shared.message,
    ...(shared.field ? { field: shared.field } : {}),
    ...(shared.details ? { details: shared.details } : {}),
    retryable: shared.retryable,
  };
}

/* ── worksheet interface (D5 identity rules live in worksheet-identity) ─ */

export { createWorksheetIdentity as createWorksheet };
export type { ColumnInput, IdentityMapping };

/**
 * Import a rectangular dataset into a worksheet. Rows are arrays aligned
 * with the worksheet's columns (or with `options.columns` when creating
 * fresh columns). Missing cells are null; a non-numeric value in a numeric
 * column is a validation error, never a silent coercion. Column ids are
 * preserved from the worksheet (D5); new columns are created through the
 * identity module so ids are never reused.
 */
export function importDataset(
  worksheet: Worksheet,
  rows: unknown[][],
  options: { columns?: ColumnInput[]; strictTypes?: boolean } = {},
): { worksheet: Worksheet; mapping: IdentityMapping | null; errors: ApiError[] } {
  const errors: ApiError[] = [];
  let sheet = worksheet;
  let mapping: IdentityMapping | null = null;
  if (options.columns) {
    const created = createWorksheetIdentity(worksheet.name, options.columns, { preserveIds: true });
    mapping = created.mapping;
    sheet = { ...created.worksheet, id: worksheet.id, name: worksheet.name };
  }
  const identity = validateWorksheetIdentity(sheet);
  if (!identity.valid) {
    identity.errors.forEach((e) => errors.push({ code: e.code, message: e.message, field: e.field, retryable: false }));
    return { worksheet: sheet, mapping, errors };
  }
  const columns: Column[] = sheet.columns.map((col, ci) => {
    const values: (number | string | null)[] = rows.map((row, ri) => {
      const raw = row[ci];
      if (raw === undefined || raw === null || raw === '') return null;
      if (col.type === 'numeric') {
        if (typeof raw === 'number') return raw;
        const n = typeof raw === 'string' ? Number(raw) : NaN;
        if (Number.isFinite(n)) return n;
        errors.push({ code: 'validation.type', message: `Row ${ri + 1}, column '${col.name || col.id}': '${String(raw)}' is not a number.`, field: col.id, retryable: false });
        return null;
      }
      return typeof raw === 'string' ? raw : String(raw);
    });
    return { ...col, values };
  });
  return { worksheet: { ...sheet, columns }, mapping, errors };
}

export interface ColumnSpec {
  ref: string;
  type?: 'numeric' | 'text' | 'date';
  minRows?: number;
  required?: boolean;
}

export interface ValidationResult {
  valid: boolean;
  errors: ApiError[];
}

/**
 * Validate columns against a spec. Never throws for bad input — it returns
 * `{ valid, errors }`. It throws only for programmer errors (never here:
 * an unknown column is a validation error, not an exception).
 */
export function validateColumns(worksheet: Worksheet, spec: ColumnSpec[]): ValidationResult {
  const errors: ApiError[] = [];
  spec.forEach((item) => {
    const col = worksheet.columns.find((c) => c.id === item.ref) ?? worksheet.columns.find((c) => c.name === item.ref);
    if (!col) {
      if (item.required !== false) errors.push({ code: 'validation.missingColumn', message: `Column '${item.ref}' does not exist.`, field: item.ref, retryable: false });
      return;
    }
    if (item.type && col.type !== item.type) {
      errors.push({ code: 'validation.type', message: `Column '${col.name || col.id}' is ${col.type}, expected ${item.type}.`, field: col.id, retryable: false });
    }
    const nonEmpty = col.values.filter((v) => v !== null && v !== undefined && v !== '').length;
    if (item.minRows !== undefined && nonEmpty < item.minRows) {
      errors.push({ code: 'validation.insufficient', message: `Column '${col.name || col.id}' has ${nonEmpty} non-empty values, needs ${item.minRows}.`, field: col.id, retryable: false });
    }
    if (nonEmpty === 0) errors.push({ code: 'validation.empty', message: `Column '${col.name || col.id}' is empty.`, field: col.id, retryable: false });
  });
  return { valid: errors.length === 0, errors };
}

/** Column by id, else by name (the same fallback as `refitStoredModel`). */
export function getColumn(worksheet: Worksheet, ref: string): Column | null {
  return worksheet.columns.find((c) => c.id === ref)
    ?? worksheet.columns.find((c) => c.name === ref)
    ?? null;
}

/* ── analysis execution ───────────────────────────────────────────────── */

/**
 * Run one analysis and return the D6 envelope. Parameters are the registry
 * `SlotDef` values, validated before execution; the API takes power
 * alpha/power as fractions (0–1) — the GUI adapter converts its dialog
 * percentages before calling the shared core. Conditional (unaudited)
 * analyses return `analysis.notSupportedInV1`, never a partial result.
 */
export function runAnalysis(
  id: string,
  worksheet: Worksheet,
  params: Record<string, unknown>,
): RawResultEnvelope {
  const def: AnalysisRegistryEntry | undefined = findRegistryEntry(id);
  if (!def) {
    return errorEnvelope(id, {
      code: 'analysis.unknown', message: `Unknown analysis '${id}'.`, field: 'analysisId', retryable: false,
    });
  }
  // D1 audit complete: no analysis is conditional any more; all 41 execute.
  // F2 (HF01): a missing `random` seed must be rejected BEFORE
  // `normalizeParams` fills the slot default (20261121) — otherwise
  // the API's explicit-seed rule is unreachable through `runAnalysis`.
  // The GUI path is unaffected: it calls `executeRaw` directly, where
  // the default still applies. A seed of 0 is a real seed, not missing.
  if (id === 'random' && (params.seed === undefined || params.seed === null || params.seed === '')) {
    return errorEnvelope(id, {
      code: 'random.seedRequired',
      message: 'An explicit seed is required for the random analysis on the API path.',
      field: 'seed',
      retryable: false,
    });
  }
  const normalized = normalizeParams(def.slots, params);
  const issues = validateParams(def.slots, normalized);
  if (issues.length) {
    // F1 (HF01): the D6 contract requires a top-level `field`. It is the
    // FIRST issue's field (issues are in deterministic slot order); the
    // full list stays in `details.issues` for multi-error cases.
    return errorEnvelope(id, {
      code: 'validation.failed',
      message: `Invalid parameters for analysis '${id}'.`,
      field: issues[0].field,
      details: { issues: issues.map((i) => ({ code: i.code, field: i.field, message: i.message })) },
      retryable: false,
    });
  }
  let rawResult: RawAnalysisResult;
  try {
    rawResult = executeRaw(id, worksheet, normalized, { powerUnits: 'fraction', requireExplicitSeed: true });
  } catch (error) {
    return errorEnvelope(id, toApiError(error, id));
  }
  const ctx: EncodeContext = { nonFinite: [], nulls: [] };
  let encoded: Record<string, unknown>;
  try {
    encoded = encodeValue(rawResult.values, '', ctx) as Record<string, unknown>;
  } catch (error) {
    return errorEnvelope(id, toApiError(error, id));
  }
  const envelope: RawResultEnvelope = {
    apiContractVersion: API_CONTRACT_VERSION,
    engineVersion: ENGINE_VERSION,
    engineBuild: ENGINE_SOURCE_REVISION,
    engineSourceRevision: ENGINE_SOURCE_REVISION,
    analysisId: id,
    result: encoded,
    warnings: [...rawResult.warnings],
    numericalValidity: { nonFinite: ctx.nonFinite, nulls: ctx.nulls },
    errors: [],
  };
  if (rawResult.modelDraft) {
    const modelCtx: EncodeContext = { nonFinite: [], nulls: [] };
    envelope.model = encodeValue(rawResult.modelDraft, 'model', modelCtx) as Record<string, unknown>;
    envelope.numericalValidity.nonFinite.push(...modelCtx.nonFinite);
    envelope.numericalValidity.nulls.push(...modelCtx.nulls);
  }
  if (rawResult.modelOriginal) {
    const origCtx: EncodeContext = { nonFinite: [], nulls: [] };
    envelope.modelOriginal = encodeValue(rawResult.modelOriginal, 'modelOriginal', origCtx) as Record<string, unknown>;
    envelope.numericalValidity.nonFinite.push(...origCtx.nonFinite);
    envelope.numericalValidity.nulls.push(...origCtx.nulls);
  }
  if (rawResult.sheetPatch || rawResult.newSheet) {
    // F4 (HF01): the mutation goes through the D6 encoder too, so its
    // nulls appear in `numericalValidity.nulls` under
    // `worksheetMutation.*` and a non-finite number inside a patch can
    // never be emitted raw. (Before HF01 the patch passed through
    // unencoded: doecreate 24, rsmcreate 13 and random 30 nulls were
    // unlisted, and the path was unguarded.)
    const mutCtx: EncodeContext = { nonFinite: [], nulls: [] };
    const encodedMutation = encodeValue(
      {
        ...(rawResult.sheetPatch ? { sheetPatch: rawResult.sheetPatch } : {}),
        ...(rawResult.newSheet ? { newSheet: rawResult.newSheet } : {}),
      },
      'worksheetMutation',
      mutCtx,
    ) as { sheetPatch?: Worksheet; newSheet?: Worksheet };
    envelope.worksheetMutation = encodedMutation;
    envelope.numericalValidity.nonFinite.push(...mutCtx.nonFinite);
    envelope.numericalValidity.nulls.push(...mutCtx.nulls);
  }
  if (rawResult.settingsChange) {
    envelope.warnings.push(`model.settingsChange:${rawResult.settingsChange.analysisId}`);
  }
  return envelope;
}
