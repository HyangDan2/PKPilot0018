/* ─────────────────────────────────────────────────────────────────────────
   MODIFIED for WO-STATELIA-MCP-01 Phase C (PO-approved, D1–D6).
   Baseline: HyangDan2/PKPilot0018 @ de67c1c32ecb0b4ad66848fcd841bb609872e291.
   Branch (created separately by the coordinator): feat/shared-analysis-api.

   This file is now the THIN GUI ADAPTER ONLY:

     run()  =  shared execution (src/lib/shared-execution.ts `executeRaw`)
               + format(raw)   (the `format*` functions in this file).

   Every registry entry's `run` calls `guiRun(id, ctx)` below, which
   normalizes parameters, executes the single shared core, and formats the
   raw result into `Block[]`. No statistic is computed here any more; the
   engine functions are called exactly once, in shared-execution, for both
   the GUI and the API. The local `run*` compute bodies are gone; what
   remains of each is its formatting code, now a `format*` function that
   takes the raw payload as input.

   The `saveModelSettings` write is removed from the calculation path:
   `runModelSelection` is now pure and returns `settingsChange` as a
   value; `guiRun` (the GUI layer) performs the save, preserving the
   existing save/restore behaviour. `shared-api.ts` never saves.

   D4 (DEFERRED): duplicated t-CDF / incomplete-beta / logGamma helpers
   (`tCdfLocal`, `betaLocal`, `cfLocal`, `logGammaLocal`, `normalInvLocal`,
   `normalCdfLocal`, `tQuantileLocal`) are NOT consolidated and NO stats
   formula or numeric result is changed. The ANOVA group-mean t-critical
   value is still computed here with the local helper, as before.
   ───────────────────────────────────────────────────────────────────────── */

/* ─────────────────────────────────────────────────────────────────────────
   Statelia — analysis registry
   Each entry declares its dialog slots (Minitab style) and a pure run
   function that turns worksheet columns into output blocks.
   ───────────────────────────────────────────────────────────────────────── */

import type { Block, ChartSpec, Column, Lang, Worksheet } from '../types';
import type { StoredModelDraft } from './modelStore';
import { capability } from './capability';
import { histogramBins } from './charts';
import { fCdf, normalInv, normalPdf, tInv } from './dist';
import { fmt, fmtInt, fmtP } from './format';
import type { GrrRow } from './gagerr';
import { cellMeans, type GlmResult, type ModelFactor } from './glm';
import { t } from './i18n';
import { XBAR_CONSTANTS, type SpcIssue } from './spc';
import { adNormality, clean, mean, normalScores, stdev, type Alt } from './stats';

import type { PoolingResult, SaturatedReport } from './errorPooling';
import type { ModelComparison } from './modelComparison';
import type { HierarchyMode, HierarchyResult, TermCatalog } from './modelTerms';
import { saveModelSettings, type ModelSettings } from './modelSettings';
import {
  analysisTermCatalog as analysisTermCatalogShared,
  executeRaw,
  normalizeParams,
  resolveModelSelectionPure,
  SharedExecutionError,
  type AnovaRaw,
  type BoxplotRaw,
  type CalculatorRaw,
  type CapabilityRaw,
  type CapNonnormalRaw,
  type CChartRaw,
  type DescriptiveRaw,
  type DoeAnalyzeRaw,
  type DoeCreateRaw,
  type GageRRRaw,
  type GlmRaw,
  type HistogramRaw,
  type ImrRaw,
  type ModelSelectionResult,
  type NormalityRaw,
  type NpChartRaw,
  type PairedRaw,
  type ParetoRaw,
  type PChartRaw,
  type PolyregRaw,
  type PowerRaw,
  type RandomRaw,
  type RawAnalysisResult,
  type RecodeRaw,
  type RegressionRaw,
  type RsmAnalyzeRaw,
  type RsmCreateRaw,
  type ScatterRaw,
  type SixpackRaw,
  type SortRaw,
  type StandardizeRaw,
  type T1Raw,
  type T2Raw,
  type TimeseriesRaw,
  type UChartRaw,
  type WeibullRaw,
  type XbarRRaw,
  type XbarSRaw,
} from './shared-execution';

export type SlotKind = 'vars' | 'col' | 'num' | 'text' | 'select' | 'check' | 'model';
export type SlotGroup = 'main' | 'options' | 'graphs';

export interface SlotDef {
  key: string;
  label: string;
  kind: SlotKind;
  group?: SlotGroup;
  required?: boolean;
  options?: { value: string; label: string }[];
  defaultValue?: string | number | boolean | string[] | null;
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number;
}

export interface RunContext {
  lang: Lang;
  sheet: Worksheet;
  values: Record<string, unknown>;
}

export interface RunResult {
  blocks: Block[];
  /** A fitted model this analysis can store for later use (WO-02). */
  modelDraft?: StoredModelDraft;
  /** Model-settings change the run resolved to — a value, never a write.
   *  The GUI layer (`guiRun` below) persists it; the API never does. */
  settingsChange?: { analysisId: string; settings: ModelSettings };
  /** The pre-reduction fit, storable alongside the reduced model (WO-3F-05). */
  modelOriginal?: StoredModelDraft;
  subtitle?: string;
  titleText?: string;
  sheetPatch?: Worksheet;
  newSheet?: Worksheet;
  toastKey?: string;
  toastVars?: Record<string, string | number>;
}

export interface AnalysisDef {
  id: string;
  titleKey: string;
  slots: SlotDef[];
  dialogKind?: 'power';
  run: (ctx: RunContext) => RunResult;
}

/* ── shared-execution bridge (Phase C) ────────────────────────────────── */

/** Pass the non-visual parts of a raw result into the GUI RunResult. */
function carryOver(res: RawAnalysisResult): Pick<RunResult, 'modelDraft' | 'modelOriginal' | 'settingsChange' | 'sheetPatch' | 'newSheet'> {
  return {
    ...(res.modelDraft ? { modelDraft: res.modelDraft } : {}),
    ...(res.modelOriginal ? { modelOriginal: res.modelOriginal } : {}),
    ...(res.settingsChange ? { settingsChange: res.settingsChange } : {}),
    ...(res.sheetPatch ? { sheetPatch: res.sheetPatch } : {}),
    ...(res.newSheet ? { newSheet: res.newSheet } : {}),
  };
}

/**
 * The GUI entry point for every analysis: normalize parameters with the
 * registry slots, run the SINGLE shared execution core, persist the
 * model-settings change the run resolved to (GUI layer only — this is the
 * one remaining `saveModelSettings` call, preserving the old save/restore
 * behaviour), then format the raw result into `Block[]`.
 *
 * A structured shared-execution error is translated back to the legacy
 * string code the GUI's `errorText` parses, so no dialog, toast, or
 * reproduce path changes its error handling.
 */
function guiRun(id: string, ctx: RunContext): RunResult {
  const def = findAnalysis(id);
  if (!def) throw new Error('analysis.unknown');
  const values = normalizeParams(def.slots, ctx.values);
  let res: RawAnalysisResult;
  try {
    res = executeRaw(id, ctx.sheet, values);
  } catch (error) {
    if (error instanceof SharedExecutionError) {
      if (error.code === 'spc.invalid') {
        throw new Error(spcIssueText(ctx.lang, (error.details?.issues as import('./spc').SpcIssue[]) ?? []));
      }
      throw new Error(legacyErrorCode(error));
    }
    throw error;
  }
  // GUI-layer persistence only: the calculation never writes storage.
  if (res.settingsChange) saveModelSettings(res.settingsChange.analysisId, res.settingsChange.settings);
  return formatRaw(id, ctx, res);
}

/** Format a raw result. The switch is exhaustive over the 41 ids; the
 *  `default` arm is unreachable for a registry id. */
function formatRaw(id: string, ctx: RunContext, res: RawAnalysisResult): RunResult {
  switch (id) {
    case 'desc': return formatDescriptive(ctx, res);
    case 'normality': return formatNormality(ctx, res);
    case 't1': return formatT1(ctx, res);
    case 't2': return formatT2(ctx, res);
    case 'paired': return formatPaired(ctx, res);
    case 'anova': return formatAnova(ctx, res);
    case 'regression': return formatRegression(ctx, res);
    case 'polyreg': return formatPolyreg(ctx, res);
    case 'imr': return formatImr(ctx, res);
    case 'xbarr': return formatXbarR(ctx, res);
    case 'pchart': return formatPChart(ctx, res);
    case 'capability': return formatCapability(ctx, res);
    case 'pareto': return formatPareto(ctx, res);
    case 'histogram': return formatHistogram(ctx, res);
    case 'boxplot': return formatBoxplot(ctx, res);
    case 'scatter': return formatScatter(ctx, res);
    case 'timeseries': return formatTimeseries(ctx, res);
    case 'calculator': return formatCalculator(ctx, res);
    case 'random': return formatRandom(ctx, res);
    case 'sort': return formatSort(ctx, res);
    case 'standardize': return formatStandardize(ctx, res);
    case 'recode': return formatRecode(ctx, res);
    case 'gagerr': return formatGageRR(ctx, res);
    case 'sixpack': return formatSixpack(ctx, res);
    case 'capnonnormal': return formatNonnormal(ctx, res);
    case 'xbars': return formatXbarS(ctx, res);
    case 'npchart': return formatNpChart(ctx, res);
    case 'cchart': return formatCChart(ctx, res);
    case 'uchart': return formatUChart(ctx, res);
    case 'weibull': return formatWeibull(ctx, res);
    case 'glm': return formatGlm(ctx, res);
    case 'doecreate': return formatDoeCreate(ctx, res);
    case 'doeanalyze': return formatDoeAnalyze(ctx, res);
    case 'rsmcreate': return formatRsmCreate(ctx, res);
    case 'rsmanalyze': return formatRsmAnalyze(ctx, res);
    case 'power1t': case 'power2t': case 'powerpaired':
    case 'poweranova': case 'powerprop1': case 'powerprop2':
      return formatPower(ctx, res);
    default: throw new Error('analysis.unknown');
  }
}

/* ── helpers ──────────────────────────────────────────────────────────── */

export function findColumn(sheet: Worksheet, ref: unknown): Column | undefined {
  if (typeof ref !== 'string') return undefined;
  return sheet.columns.find((c) => c.id.toLowerCase() === ref.toLowerCase());
}

function num(value: unknown, fallback: number): number {
  const v = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : NaN;
  return isFinite(v) ? v : fallback;
}

function bool(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function conf(value: unknown): number {
  const v = num(value, 95);
  return Math.min(0.9999, Math.max(0.5, v > 1 ? v / 100 : v));
}


function altSymbol(a: Alt): string {
  return a === 'less' ? '<' : a === 'greater' ? '>' : '≠';
}

function tableTitle(key: string): string {
  return `@${key}`;
}

/* ── descriptive statistics ───────────────────────────────────────────── */

function formatDescriptive(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as DescriptiveRaw;
  const headers = [
    '@th.variable',
    ...raw.byColumns.map((c) => c.name || c.id),
    '@th.n', '@th.nstar', '@th.mean', '@th.seMean', '@th.stdev', '@th.variance', '@th.coefVar',
    '@th.min', '@th.q1', '@th.median', '@th.q3', '@th.max', '@th.iqr', '@th.skew', '@th.kurt',
  ];
  const rows: (string | number)[][] = [];
  raw.variables.forEach((variable) => {
    variable.groups.forEach((group) => {
      const s = group.summary;
      rows.push([
        variable.name,
        ...group.keys,
        fmtInt(s.n),
        fmtInt(s.nStar),
        fmt(s.mean),
        fmt(s.seMean),
        fmt(s.stdev),
        fmt(s.variance),
        fmt(s.coefVar),
        fmt(s.min),
        fmt(s.q1),
        fmt(s.median),
        fmt(s.q3),
        fmt(s.max),
        fmt(s.iqr),
        fmt(s.skewness),
        fmt(s.kurtosis),
      ]);
    });
  });
  const vars = raw.variables.map((variable) => variable.name).join(', ');
  const by = raw.byColumns.map((c) => c.name || c.id).join(', ');
  return {
    subtitle: by ? t(lang, 'res.descriptiveBy', { vars, by }) : t(lang, 'res.descriptive', { vars }),
    blocks: [{ type: 'table', headers, rows, align: ['l', ...raw.byColumns.map(() => 'l' as const), ...Array(15).fill('r')] }],
    ...carryOver(res),
  };
}


/* ── normality ────────────────────────────────────────────────────────── */

function formatNormality(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as NormalityRaw;
  const ad = raw.ad;
  const chart: ChartSpec = {
    kind: 'normalprob',
    points: raw.plot.points,
    fit: raw.plot.fit,
    ci: raw.plot.ci,
    xLabel: raw.column.name,
    ad: ad.adAdj,
    p: ad.p,
  };
  const rows: (string | number)[][] = [
    [fmtInt(ad.n), fmt(ad.mean), fmt(ad.sd), fmt(ad.ad), fmt(ad.adAdj), fmtP(ad.p)],
  ];
  return {
    subtitle: raw.column.name,
    blocks: [
      { type: 'table', title: tableTitle('res.adTitle'), headers: ['@th.n', '@th.mean', '@th.stdev', '@th.ad', 'AD*', '@th.p'], rows, align: ['r', 'r', 'r', 'r', 'r', 'r'] },
      { type: 'chart', chart, caption: '@chart.normalprob' },
      { type: 'text', lines: [ad.p >= 0.05 ? t(lang, 'res.normal') : t(lang, 'res.notNormal')] },
    ],
    ...carryOver(res),
  };
}


/* ── t tests ──────────────────────────────────────────────────────────── */

function formatT1(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang, values } = ctx;
  const raw = res.values as unknown as T1Raw;
  const result = raw.result;
  const col = raw.column;
  const c = raw.conf;
  const a = raw.alt;
  const mu = raw.mu0;
  const level = `${(c * 100).toFixed(1)}%`;
  const rows: (string | number)[][] = [[
    fmtInt(result.n), fmt(result.mean), fmt(result.stdev), fmt(result.se),
    `${fmt(result.ci[0])}  ${fmt(result.ci[1])}`, fmt(result.difference), fmt(result.t), fmtP(result.p),
  ]];
  const blocks: Block[] = [
    {
      type: 'text',
      lines: [
        `${t(lang, 'res.methodOne', { a: col?.name ?? 'X' })}`,
        `${t(lang, 'res.hypOne', { d: fmt(mu), alt: altSymbol(a) })}`,
        `${t(lang, 'res.method')}: μ = ${fmt(mu)}, ${level} confidence`,
      ],
    },
    {
      type: 'table',
      headers: ['@th.n', '@th.mean', '@th.stdev', '@th.seMean', `@th.ci ${level}`, '@th.diff', '@th.t', '@th.p'],
      rows,
      align: ['r', 'r', 'r', 'r', 'r', 'r', 'r', 'r'],
    },
    { type: 'text', lines: [result.p < 1 - c ? t(lang, 'res.reject') : t(lang, 'res.fail')] },
  ];
  if (bool(values.chart, true)) {
    blocks.push({
      type: 'chart',
      chart: { kind: 'histogram', values: raw.histogram.values, rows: raw.histogram.rows, normal: true, xLabel: col?.name ?? 'Data', title: col?.name, source: { sheetId: ctx.sheet.id, sheetName: ctx.sheet.name, xColumnId: col?.id } },
    });
  }
  return { subtitle: col?.name ?? '', blocks, ...carryOver(res) };
}


function formatT2(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang, values } = ctx;
  const raw = res.values as unknown as T2Raw;
  const result = raw.result;
  const colA = raw.columnA;
  const colB = raw.columnB;
  const c = raw.conf;
  const alpha = raw.alt;
  const welch = raw.welch;
  const level = `${(c * 100).toFixed(1)}%`;
  const sampleRows: (string | number)[][] = [
    [colA?.name ?? 'A', fmtInt(result.n), fmt(result.mean), fmt(result.stdev), fmt(result.stdev ? result.stdev / Math.sqrt(result.n) : NaN)],
    [colB?.name ?? 'B', fmtInt(result.nB ?? 0), fmt(result.meanB), fmt(result.stdevB), fmt(result.stdevB ? result.stdevB / Math.sqrt(result.nB ?? 1) : NaN)],
  ];
  const diffRow: (string | number)[][] = [[
    fmt(result.difference), fmt(result.se), `${fmt(result.ci[0])}  ${fmt(result.ci[1])}`, fmt(result.df), fmt(result.t), fmtP(result.p),
  ]];
  const blocks: Block[] = [
    {
      type: 'text',
      lines: [
        t(lang, 'res.methodTwo', { a: colA?.name ?? 'A', b: colB?.name ?? 'B' }),
        t(lang, 'res.hypTwo', { d: '0', alt: altSymbol(alpha) }),
        `${t(lang, 'res.method')}: ${welch ? t(lang, 'opt.welch') : t(lang, 'opt.eqVar')}, ${level} confidence`,
      ],
    },
    { type: 'table', headers: ['@th.variable', '@th.n', '@th.mean', '@th.stdev', '@th.seMean'], rows: sampleRows, align: ['l', 'r', 'r', 'r', 'r'] },
    { type: 'table', headers: ['@th.diff', '@th.seCoef', `@th.ci ${level}`, '@th.df', '@th.t', '@th.p'], rows: diffRow, align: ['r', 'r', 'r', 'r', 'r', 'r'] },
  ];
  if (result.varianceTest) {
    blocks.push({
      type: 'table',
      title: tableTitle('res.equalVarTest'),
      headers: ['@th.ratio', '@th.df', '@th.p'],
      rows: [[fmt(result.varianceTest.f), `${result.varianceTest.df1}, ${result.varianceTest.df2}`, fmtP(result.varianceTest.p)]],
      align: ['r', 'r', 'r'],
    });
  }
  blocks.push({ type: 'text', lines: [result.p < 1 - c ? t(lang, 'res.reject') : t(lang, 'res.fail')] });
  if (bool(values.chart, true)) {
    blocks.push({
      type: 'chart',
      chart: {
        kind: 'boxplot',
        groups: [
          { label: colA?.name ?? 'A', values: raw.boxA.values, rows: raw.boxA.rows },
          { label: colB?.name ?? 'B', values: raw.boxB.values, rows: raw.boxB.rows },
        ],
        yLabel: colA?.name ?? 'Value',
      },
    });
  }
  return { subtitle: `${colA?.name ?? ''} vs ${colB?.name ?? ''}`, blocks, ...carryOver(res) };
}


function formatPaired(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang, values } = ctx;
  const raw = res.values as unknown as PairedRaw;
  const result = raw.result;
  const colA = raw.columnA;
  const colB = raw.columnB;
  const c = raw.conf;
  const alpha = raw.alt;
  const testDiff = raw.testDiff;
  const level = `${(c * 100).toFixed(1)}%`;
  const diffs = raw.diffs;
  const blocks: Block[] = [
    {
      type: 'text',
      lines: [
        `${t(lang, 'res.meanDifference')}: ${colA?.name ?? 'A'} − ${colB?.name ?? 'B'} = ${fmt(result.difference)}`,
        `${t(lang, 'res.testOfMu')}: μ_d = ${fmt(testDiff)} · ${t(lang, 'res.pairedMethod', { d: fmt(testDiff), alt: altSymbol(alpha) })}`,
        ...(!Number.isFinite(result.se) || result.se === 0 ? [t(lang, 'res.constantTest')] : []),
      ],
    },
    {
      type: 'table',
      headers: ['@th.variable', '@th.n', '@th.mean', '@th.stdev'],
      rows: [
        [colA?.name ?? 'A', fmtInt(result.n), fmt(result.mean), fmt(raw.pairedStdevA)],
        [colB?.name ?? 'B', fmtInt(result.n), fmt(result.meanB ?? NaN), fmt(raw.pairedStdevB)],
      ],
      align: ['l', 'r', 'r', 'r'],
      caption: '@res.pairedNote',
    },
    {
      type: 'table',
      headers: ['@th.n', `@th.meanDiff`, '@th.stdev', '@th.seMean', `@th.ci ${level}`, '@th.t', '@th.p'],
      rows: [[fmtInt(result.n), fmt(result.difference), fmt(result.stdev), fmt(result.se), `${fmt(result.ci[0])}  ${fmt(result.ci[1])}`, fmt(result.t), fmtP(result.p)]],
      align: ['r', 'r', 'r', 'r', 'r', 'r', 'r'],
      caption: t(lang, 'res.pairedCiNote', { d: fmt(testDiff) }),
    },
    { type: 'text', lines: [result.p < 1 - c ? t(lang, 'res.reject') : t(lang, 'res.fail')] },
  ];
  if (bool(values.chart, true) && diffs.length) {
    blocks.push({ type: 'chart', chart: { kind: 'histogram', values: diffs, normal: true, xLabel: `${colA?.name ?? 'A'} − ${colB?.name ?? 'B'}` } });
  }
  return { subtitle: `${colA?.name ?? ''} − ${colB?.name ?? ''}`, blocks, ...carryOver(res) };
}


/* ── ANOVA + Tukey ────────────────────────────────────────────────────── */

function formatAnova(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as AnovaRaw;
  const response = raw.response;
  const factor = raw.factor;
  const groups = raw.groups;
  const table = raw.table;
  const tukey = raw.tukey;
  const c = raw.conf;
  const level = `${(c * 100).toFixed(1)}%`;
  const tCrit = tQuantileLocal(1 - (1 - c) / 2, table.dfWithin);
  const meansRows: (string | number)[][] = groups
    .slice()
    .sort((x, y) => mean(y.values) - mean(x.values))
    .map((g) => {
      const m = mean(g.values);
      const half = tCrit * Math.sqrt(table.msWithin / g.values.length);
      return [g.label, fmtInt(g.values.length), fmt(m), fmt(stdev(g.values)), `${fmt(m - half)}  ${fmt(m + half)}`] as (string | number)[];
    });
  const anovaRows: (string | number)[][] = [];
  anovaRows.push(['@th.variable', fmtInt(table.dfBetween), fmt(table.ssBetween), fmt(table.msBetween), fmt(table.f), fmtP(table.p)]);
  anovaRows.push(['@th.error', fmtInt(table.dfWithin), fmt(table.ssWithin), fmt(table.msWithin), '', '']);
  anovaRows.push(['@th.total', fmtInt(table.dfBetween + table.dfWithin), fmt(table.ssBetween + table.ssWithin), '', '', '']);
  const pairRows: (string | number)[][] = tukey.pairs.map((p) => [
    `${p.a} - ${p.b}`,
    fmt(p.diff),
    fmt(p.se),
    `${fmt(p.ciLow)}  ${fmt(p.ciHigh)}`,
    fmtP(p.p),
    p.significant ? t(lang, 'yes') : t(lang, 'no'),
  ]);  const letterRows: (string | number)[][] = tukey.letters.map((l) => [l.label, fmtInt(groups.find((g) => g.label === l.label)?.values.length ?? 0), fmt(l.mean), l.letter]);
  const blocks: Block[] = [
    {
      type: 'table',
      title: tableTitle('res.anovaTable'),
      headers: ['@th.source', '@th.df', '@th.ss', '@th.ms', '@th.f', '@th.p'],
      rows: anovaRows,
      align: ['l', 'r', 'r', 'r', 'r', 'r'],
    },
    {
      type: 'table',
      title: tableTitle('res.modelSummary'),
      headers: ['@th.variable', '@th.n', '@th.mean', '@th.stdev', `@th.ci ${level}`],
      rows: meansRows,
      align: ['l', 'r', 'r', 'r', 'r'],
    },
    {
      type: 'table',
      title: t(lang, 'res.tukeyTitleLevel', { level }),
      headers: ['@th.group', '@th.diff', '@th.seCoef', `@th.ci ${level}`, '@th.p', '@th.value'],
      rows: pairRows,
      align: ['l', 'r', 'r', 'r', 'r', 'c'],
    },
    {
      type: 'table',
      title: t(lang, 'res.groupingLevel', { level }),
      headers: ['@th.level', '@th.n', '@th.mean', '@th.group'],
      rows: letterRows,
      align: ['l', 'r', 'r', 'c'],
      caption: t(lang, 'res.tukeyNoteLevel', { level }),
    },
    { type: 'text', lines: [table.p < 1 - c ? t(lang, 'res.anovaSig', { p: fmtP(table.p) }) : t(lang, 'res.anovaNotSig', { p: fmtP(table.p) })] },
    {
      type: 'chartgrid',
      charts: [
        {
          title: '@chart.interval',
          chart: {
            kind: 'interval',
            groups: groups.map((g) => {
              const m = mean(g.values);
              const half = tCrit * Math.sqrt(table.msWithin / g.values.length);
              return { label: g.label, mean: m, lo: m - half, hi: m + half, n: g.values.length };
            }),
            yLabel: response.name || response.id,
          },
        },
        { title: '@chart.boxplot', chart: { kind: 'boxplot', groups, yLabel: response.name || response.id } },
      ],
    },
  ];
  return { subtitle: `${response.name} vs ${factor.name}`, blocks, ...carryOver(res) };
}


function tQuantileLocal(p: number, df: number): number {
  let lo = -40;
  let hi = 40;
  for (let i = 0; i < 120; i += 1) {
    const mid = (lo + hi) / 2;
    if (tCdfLocal(mid, df) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function tCdfLocal(tValue: number, df: number): number {
  const x = df / (df + tValue * tValue);
  const p = 0.5 * betaLocal(df / 2, 0.5, x);
  return tValue >= 0 ? 1 - p : p;
}

function betaLocal(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const lbeta = logGammaLocal(a + b) - logGammaLocal(a) - logGammaLocal(b);
  const front = Math.exp(lbeta + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return (front * cfLocal(a, b, x)) / a;
  return 1 - (front * cfLocal(b, a, 1 - x)) / b;
}

function cfLocal(a: number, b: number, x: number): number {
  let c = 1;
  let d = 1 - ((a + b) * x) / (a + 1);
  if (Math.abs(d) < 1e-30) d = 1e-30;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 200; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((a - 1 + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + 1 + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-13) break;
  }
  return h;
}

function logGammaLocal(x: number): number {
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGammaLocal(1 - x);
  const z = x - 1;
  let a = c[0];
  const tValue = z + 7.5;
  for (let i = 1; i < 9; i += 1) a += c[i] / (z + i);
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(tValue) - tValue + Math.log(a);
}

/* ── regression ───────────────────────────────────────────────────────── */

function formatRegression(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang, values } = ctx;
  const raw = res.values as unknown as RegressionRaw;
  const result = raw.result;
  const response = raw.response;
  const predictors = raw.predictors;
  const modelRows: (string | number)[][] = [
    ['S', fmt(result.s)],
    ['R²', `${(result.r2 * 100).toFixed(2)}%`],
    ['R²(adj)', `${(result.r2adj * 100).toFixed(2)}%`],
    ['R²(pred)', `${(result.r2pred * 100).toFixed(2)}%`],
    ['N', fmtInt(result.n)],
  ];
  const coefRows = result.coefficients.map((c) => [c.term, fmt(c.coef), fmt(c.se), fmt(c.t), fmtP(c.p), Number.isFinite(c.vif) ? fmt(c.vif, 2) : '—']);
  const anovaRows: (string | number)[][] = [
    ['@th.regression', fmtInt(result.anova.dfReg), fmt(result.anova.ssReg), fmt(result.anova.msReg), fmt(result.anova.f), fmtP(result.anova.p)],
    ['@th.error', fmtInt(result.anova.dfErr), fmt(result.anova.ssErr), fmt(result.anova.msErr), '', ''],
    ['@th.total', fmtInt(result.anova.dfReg + result.anova.dfErr), fmt(result.anova.ssTotal), '', '', ''],
  ];
  const equation = `${response.name || response.id} = ${fmt(result.coefficients[0].coef)}${result.coefficients
    .slice(1)
    .map((c) => ` ${c.coef >= 0 ? '+' : '−'} ${fmt(Math.abs(c.coef))} ${c.term}`)
    .join('')}`;
  const nRes = result.residuals.length;
  const sortedRes = [...result.residuals].sort((a, b) => a - b);
  const zs = sortedRes.map((_, i) => normalScores(nRes)[i]);
  const residMean = mean(result.residuals);
  const residSd = stdev(result.residuals) || 1;
  const blocks: Block[] = [
    { type: 'text', lines: [`${t(lang, 'res.equation')}: ${equation}`] },
    { type: 'table', title: tableTitle('res.modelSummary'), headers: ['@th.statistic', '@th.value'], rows: modelRows, align: ['l', 'r'] },
    { type: 'table', title: tableTitle('res.coefficients'), headers: ['@th.term', '@th.coef', '@th.seCoef', '@th.t', '@th.p', '@th.vif'], rows: coefRows, align: ['l', 'r', 'r', 'r', 'r', 'r'] },
    { type: 'table', title: tableTitle('res.anovaTable'), headers: ['@th.source', '@th.df', '@th.ss', '@th.ms', '@th.f', '@th.p'], rows: anovaRows, align: ['l', 'r', 'r', 'r', 'r', 'r'] },
  ];
  if (bool(values.fourInOne, true)) {
    blocks.push({
      type: 'chartgrid',
      charts: [
        {
          title: '@chart.normalprob',
          chart: {
            kind: 'normalprob',
            points: sortedRes.map((x, i) => ({ x, y: zs[i] })),
            fit: { intercept: -residMean / residSd, slope: 1 / residSd },
            xLabel: 'Residual',
          },
        },
        {
          title: '@chart.versusFits',
          chart: { kind: 'scatter', points: result.fits.map((f, i) => ({ x: f, y: result.residuals[i] })), xLabel: 'Fitted value', yLabel: 'Residual' },
        },
        { title: '@chart.residHist', chart: { kind: 'histogram', values: result.residuals, normal: true, xLabel: 'Residual' } },
        {
          title: '@chart.versusOrder',
          chart: { kind: 'timeseries', values: result.residuals, yLabel: 'Residual', xLabel: 'Observation order' },
        },
      ],
    });
  }
  return { subtitle: `${response.name} ← ${predictors.map((p) => p.name).join(' + ')}`, blocks, ...carryOver(res) };
}

/* ── polynomial regression ────────────────────────────────────────────── */

/**
 * Fit y on x, x² (and x³) per predictor — Minitab's "quadratic/cubic terms"
 * without the interaction columns. The squares are derived factors, so the
 * stored model keeps one input per variable while its terms still carry A².
 */
function formatPolyreg(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang, values } = ctx;
  const raw = res.values as unknown as PolyregRaw;
  const glm = raw.glm;
  const degree = raw.degree;
  const response = raw.response;
  const base = raw.base;
  const equation = glm.labels
    .slice(1)
    .reduce((text, label, index) => {
      const coef = glm.beta[index + 1];
      const sign = coef >= 0 ? '+' : '−';
      return `${text} ${sign} ${fmt(Math.abs(coef))} ${label}`;
    }, `${response.name || response.id} = ${fmt(glm.beta[0])}`);
  const coefRows = glm.labels.map((label, index) => [
    label,
    fmt(glm.beta[index], 5),
    Number.isFinite(glm.se[index]) ? fmt(glm.se[index], 5) : '—',
    Number.isFinite(glm.t[index]) ? fmt(glm.t[index], 3) : '—',
    Number.isFinite(glm.p[index]) ? fmtP(glm.p[index]) : '—',
  ]);
  const anovaRows = glm.terms.map((term) => [
    term.name,
    fmtInt(term.df),
    fmt(term.ssSeq),
    fmt(term.ssAdj),
    Number.isFinite(term.msAdj) ? fmt(term.msAdj) : '—',
    Number.isFinite(term.f) ? fmt(term.f) : '—',
    Number.isFinite(term.p) ? fmtP(term.p) : '—',
  ]);
  anovaRows.push([t(lang, '@th.error'), fmtInt(glm.dfe), fmt(glm.sse), fmt(glm.sse), fmt(glm.mse), '—', '—']);
  anovaRows.push([t(lang, '@th.total'), fmtInt(glm.dfe + glm.rank - 1), fmt(glm.ssTotal), '—', '—', '—', '—']);
  const residuals = glm.residuals;
  const sorts = [...residuals].sort((a, b) => a - b);
  const zs = sorts.map((_, index) => normalScores(residuals.length)[index]);
  const residMean = mean(residuals);
  const residSd = stdev(residuals) || 1;
  const blocks: Block[] = [
    { type: 'text', lines: [`${t(lang, 'res.equation')}: ${equation}`, t(lang, 'res.polyNote', { degree: fmtInt(degree) })] },
    {
      type: 'table',
      title: tableTitle('res.modelSummary'),
      headers: ['@th.statistic', '@th.value'],
      rows: [['S', fmt(glm.s)], ['R²', `${(glm.r2 * 100).toFixed(2)}%`], ['R²(adj)', `${(glm.r2adj * 100).toFixed(2)}%`], ['N', fmtInt(glm.n)]],
      align: ['l', 'r'],
    },
    { type: 'table', title: tableTitle('res.coefficients'), headers: ['@th.term', '@th.coef', '@th.seCoef', '@th.t', '@th.p'], rows: coefRows, align: ['l', 'r', 'r', 'r', 'r'] },
    { type: 'table', title: tableTitle('res.anovaTable'), headers: ['@th.source', '@th.df', '@th.ssTypeI', '@th.ssTypeIII', '@th.ms', '@th.f', '@th.p'], rows: anovaRows, align: ['l', 'r', 'r', 'r', 'r', 'r', 'r'] },
  ];
  if (bool(values.fourInOne, true)) {
    blocks.push({
      type: 'chartgrid',
      charts: [
        {
          title: '@chart.normalprob',
          chart: { kind: 'normalprob', points: sorts.map((x, i) => ({ x, y: zs[i] })), fit: { intercept: -residMean / residSd, slope: 1 / residSd }, xLabel: 'Residual' },
        },
        { title: '@chart.versusFits', chart: { kind: 'scatter', points: glm.fitted.map((f, i) => ({ x: f, y: residuals[i] })), xLabel: 'Fitted value', yLabel: 'Residual' } },
        { title: '@chart.residHist', chart: { kind: 'histogram', values: residuals, normal: true, xLabel: 'Residual' } },
        { title: '@chart.versusOrder', chart: { kind: 'timeseries', values: residuals, yLabel: 'Residual', xLabel: 'Observation order' } },
      ],
    });
  }
  return {
    subtitle: `${response.name} ← ${base.map((factor) => factor.name).join(', ')} · ${t(lang, 'res.degree', { n: fmtInt(degree) })}`,
    blocks,
    ...carryOver(res),
  };
}

/* ── control charts ───────────────────────────────────────────────────── */

function chartRows(panels: { titleKey: string; center: number; ucl: number | number[]; lcl: number | number[]; sigma: number | number[]; violations: { index: number; rules: number[] }[]; points: number[] }[]): (string | number)[][] {
  return panels.map((p) => [
    `@${p.titleKey.replace('@chart.', 'chart.')}`,
    fmt(p.center),
    Array.isArray(p.ucl) ? `${fmt(Math.min(...p.ucl))} – ${fmt(Math.max(...p.ucl))}` : fmt(p.ucl),
    Array.isArray(p.lcl) ? `${fmt(Math.min(...p.lcl))} – ${fmt(Math.max(...p.lcl))}` : fmt(p.lcl),
    Array.isArray(p.sigma) ? fmt(Math.max(...p.sigma)) : fmt(p.sigma),
    fmtInt(p.violations.length),
  ]);
}

function violationRows(panels: { titleKey: string; points: number[]; violations: { index: number; rules: number[] }[] }[]): (string | number)[][] {
  const rows: (string | number)[][] = [];
  panels.forEach((p) => {
    p.violations.forEach((v) => {
      rows.push([`@${p.titleKey.replace('@chart.', 'chart.')}`, fmtInt(v.index + 1), fmt(p.points[v.index]), v.rules.join(', ')]);
    });
  });
  return rows;
}

function formatImr(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as ImrRaw;
  const result = raw.result;
  const col = raw.column;
  const vRows = violationRows(result.panels);
  const blocks: Block[] = [
    { type: 'table', headers: ['@th.level', 'Center', 'UCL', 'LCL', 'Sigma', 'Signals'], rows: chartRows(result.panels), align: ['l', 'r', 'r', 'r', 'r', 'r'] },
    { type: 'chart', chart: { kind: 'control', panel: result.panels[0], yLabel: col?.name, xLabel: 'Observation' } },
    { type: 'chart', chart: { kind: 'control', panel: result.panels[1], yLabel: 'Moving range', xLabel: 'Observation' } },
  ];
  if (vRows.length) {
    blocks.splice(1, 0, { type: 'table', headers: ['@th.level', 'Point', 'Value', 'Rules'], rows: vRows, align: ['l', 'r', 'r', 'l'] });
  }
  blocks.push({
    type: 'text',
    lines: [
      result.rulesHit.length ? t(lang, 'res.rulesHit', { rules: result.rulesHit.join(', ') }) : t(lang, 'res.rulesNone'),
      t(lang, 'res.ooc', { n: result.outOfControl }),
      t(lang, 'res.controlNote'),
    ],
  });
  return { subtitle: col?.name ?? '', blocks, ...carryOver(res) };
}


function formatXbarR(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as XbarRRaw;
  const result = raw.result;
  const col = raw.column;
  const subgroup = raw.subgroup;
  const vRows = violationRows(result.panels);
  const blocks: Block[] = [
    { type: 'table', headers: ['@th.level', 'Center', 'UCL', 'LCL', 'Sigma', 'Signals'], rows: chartRows(result.panels), align: ['l', 'r', 'r', 'r', 'r', 'r'] },
  ];
  if (vRows.length) blocks.push({ type: 'table', headers: ['@th.level', 'Point', 'Value', 'Rules'], rows: vRows, align: ['l', 'r', 'r', 'l'] });
  blocks.push(
    { type: 'chart', chart: { kind: 'control', panel: result.panels[0], yLabel: col?.name, xLabel: 'Subgroup' } },
    { type: 'chart', chart: { kind: 'control', panel: result.panels[1], yLabel: 'Range', xLabel: 'Subgroup' } },
    { type: 'text', lines: [result.rulesHit.length ? t(lang, 'res.rulesHit', { rules: result.rulesHit.join(', ') }) : t(lang, 'res.rulesNone')] },
  );
  const summary = result.subgroupSummary;
  if (summary) {
    blocks.push({
      type: 'text',
      lines: [
        t(lang, 'res.subgroupRule', {
          n: summary.size,
          total: summary.total,
          used: summary.used,
          skipped: summary.skipped,
          left: summary.leftoverRows,
        }),
        ...(summary.missingSubgroups && summary.missingSubgroups > 0
          ? [t(lang, 'res.subgroupMissing', { n: summary.missingSubgroups })]
          : []),
        ...(summary.varying ? [t(lang, 'res.subgroupVarying')] : []),
      ],
    });
  }
  return { subtitle: `${col?.name ?? ''} · n=${subgroup}`, blocks, ...carryOver(res) };
}


/** Readable text for a validated control-chart input problem. */
function spcIssueText(lang: Lang, issues: SpcIssue[]): string {
  const parts = issues.slice(0, 3).map((issue) => {
    const i = (issue.index ?? 0) + 1;
    switch (issue.code) {
      case 'empty': return t(lang, 'err.pEmpty');
      case 'length': return t(lang, 'err.pLength');
      case 'nonFinite': return t(lang, 'err.pNonFinite', { i });
      case 'nonInteger': return t(lang, 'err.pNonInteger', { i, d: fmt(issue.defect ?? NaN) });
      case 'negative': return t(lang, 'err.pNegative', { i, d: fmt(issue.defect ?? NaN) });
      case 'exceeds': return t(lang, 'err.pExceeds', { i, d: fmt(issue.defect ?? NaN), s: fmt(issue.size ?? NaN) });
      case 'size': return t(lang, 'err.pSize', { i, s: fmt(issue.size ?? NaN) });
      case 'sizeNonInteger': return t(lang, 'err.pSizeInteger', { i, s: fmt(issue.size ?? NaN) });
      case 'noGroups': return t(lang, 'err.xbarNoGroups');
      default: return t(lang, 'err.spcInvalid');
    }
  });
  if (issues.length > 3) parts.push(t(lang, 'err.moreIssues', { n: issues.length - 3 }));
  return parts.join(' ');
}

function formatPChart(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as PChartRaw;
  const result = raw.result;
  const col = raw.column;
  const vRows = violationRows(result.panels);
  const blocks: Block[] = [
    { type: 'table', headers: ['@th.level', 'Center', 'UCL', 'LCL', 'Sigma', 'Signals'], rows: chartRows(result.panels), align: ['l', 'r', 'r', 'r', 'r', 'r'] },
  ];
  if (vRows.length) blocks.push({ type: 'table', headers: ['@th.level', 'Point', 'Value', 'Rules'], rows: vRows, align: ['l', 'r', 'r', 'l'] });
  blocks.push(
    { type: 'chart', chart: { kind: 'control', panel: result.panels[0], yLabel: 'Proportion', xLabel: 'Sample' } },
    { type: 'text', lines: [result.rulesHit.length ? t(lang, 'res.rulesHit', { rules: result.rulesHit.join(', ') }) : t(lang, 'res.rulesNone'), t(lang, 'res.pchartNote')] },
  );
  return { subtitle: col?.name ?? '', blocks, ...carryOver(res) };
}


/* ── capability ───────────────────────────────────────────────────────── */

function formatCapability(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as CapabilityRaw;
  const result = raw.result;
  const col = raw.column;
  const dash = (v: number): string => (Number.isFinite(v) ? fmt(v) : '—');
  const sigmaLabel = result.sigmaMethod === 'cpk_shift'
    ? t(lang, 'res.sigmaLevelCpk')
    : result.sigmaMethod === 'z_bench'
      ? t(lang, 'res.sigmaLevelZ')
      : t(lang, 'res.sigmaLevelZShift');
  const statsRows: (string | number)[][] = [
    ['Mean', fmt(result.mean)],
    ['StDev (within)', fmt(result.sdWithin)],
    ['StDev (overall)', fmt(result.sdOverall)],
    ['Cp', dash(result.cp)],
    ['Cpk', dash(result.cpk)],
    ['Pp', dash(result.pp)],
    ['Ppk', dash(result.ppk)],
    ['CPL / CPU', `${dash(result.cpl)} / ${dash(result.cpu)}`],
    ['PPL / PPU', `${dash(result.ppl)} / ${dash(result.ppu)}`],
    ['Cpm', dash(result.cpm)],
    [sigmaLabel, dash(result.sigmaLevel)],
  ];
  const specRows: (string | number)[][] = [
    ['LSL', result.lsl === null ? '—' : fmt(result.lsl)],
    ['USL', result.usl === null ? '—' : fmt(result.usl)],
    ['Target', result.target === null ? '—' : fmt(result.target)],
    ['N', fmtInt(result.n)],
  ];
  // Continuous measurements have no defect opportunities, so no DPMO row:
  // only the expected (within/overall) and observed PPM belong here.
  const ppmRows: (string | number)[][] = [
    ['Expected PPM (within)', fmtInt(result.ppmWithin)],
    ['Expected PPM (overall)', fmtInt(result.ppmOverall)],
    ['Observed PPM', fmtInt(result.ppmObserved)],
    ['Observed below / above', `${fmtInt(result.observedBelow)} / ${fmtInt(result.observedAbove)}`],
  ];
  const notes: string[] = [t(lang, 'res.capabilityNote')];
  if (!Number.isFinite(result.cpm)) notes.push(t(lang, 'res.cpmTargetRequired'));
  if (result.lsl === null || result.usl === null) notes.push(t(lang, 'res.oneSidedNote'));
  return {
    subtitle: col?.name ?? '',
    blocks: [
      { type: 'table', title: tableTitle('res.specs'), headers: ['@th.variable', 'Value'], rows: specRows, align: ['l', 'r'] },
      { type: 'chart', chart: { kind: 'capability', result, xLabel: col?.name ?? 'Measurement' } },
      { type: 'table', title: tableTitle('res.capabilityStats'), headers: ['@th.statistic', 'Value'], rows: statsRows, align: ['l', 'r'] },
      { type: 'table', title: tableTitle('res.capabilityPpm'), headers: ['@th.statistic', 'Value'], rows: ppmRows, align: ['l', 'r'] },
      { type: 'text', lines: notes },
    ],
    ...carryOver(res),
  };
}


/* ── pareto ───────────────────────────────────────────────────────────── */

function formatPareto(_ctx: RunContext, res: RawAnalysisResult): RunResult {
  const raw = res.values as unknown as ParetoRaw;
  const items = raw.items;
  const total = raw.total;
  let cumulative = 0;
  const rows = items.map((item) => {
    cumulative += item.count;
    return [item.label, fmtInt(item.count), `${((item.count / total) * 100).toFixed(1)}%`, `${((cumulative / total) * 100).toFixed(1)}%`] as (string | number)[];
  });
  return {
    subtitle: raw.column.name || raw.column.id,
    blocks: [
      { type: 'chart', chart: { kind: 'pareto', items } },
      { type: 'table', headers: ['@th.defect', '@th.count', '@th.percent', '@th.cumulative'], rows, align: ['l', 'r', 'r', 'r'] },
    ],
    ...carryOver(res),
  };
}


/* ── graphs ───────────────────────────────────────────────────────────── */

function formatHistogram(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { values } = ctx;
  const raw = res.values as unknown as HistogramRaw;
  const col = raw.column;
  const s = raw.summary;
  const bins = Math.round(num(values.bins, 0));
  return {
    subtitle: col?.name ?? '',
    blocks: [
      {
        type: 'chart',
        chart: {
          kind: 'histogram',
          values: raw.values,
          bins: bins > 0 ? bins : undefined,
          normal: bool(values.normal, true),
          lsl: raw.lsl,
          usl: raw.usl,
          target: raw.target,
          xLabel: col?.name ?? 'Data',
        },
      },
      {
        type: 'table',
        headers: ['@th.n', '@th.mean', '@th.stdev', '@th.min', '@th.median', '@th.max'],
        rows: [[fmtInt(s.n), fmt(s.mean), fmt(s.stdev), fmt(s.min), fmt(s.median), fmt(s.max)]],
        align: ['r', 'r', 'r', 'r', 'r', 'r'],
      },
    ],
    ...carryOver(res),
  };
}


function formatBoxplot(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const raw = res.values as unknown as BoxplotRaw;
  const valid = raw.groups;
  const rows = valid.map((g, i) => {
    const s = raw.summaries[i];
    return [g.label, fmtInt(s.n), fmt(s.min), fmt(s.q1), fmt(s.median), fmt(s.q3), fmt(s.max), fmt(s.iqr)] as (string | number)[];
  });
  return {
    subtitle: valid.map((g) => g.label).join(', '),
    blocks: [
      { type: 'chart', chart: { kind: 'boxplot', groups: valid, yLabel: 'Value', source: { sheetId: ctx.sheet.id, sheetName: ctx.sheet.name, yColumnId: raw.firstRef } } },
      { type: 'table', headers: ['@th.variable', '@th.n', '@th.min', '@th.q1', '@th.median', '@th.q3', '@th.max', '@th.iqr'], rows, align: ['l', 'r', 'r', 'r', 'r', 'r', 'r', 'r'] },
    ],
    ...carryOver(res),
  };
}


/**
 * Column references held by one slot. A dialog list slot is normally an array;
 * analyses saved before a slot became multi-valued kept a bare string, and a
 * project saved with a single X-Y scatterplot must still reopen and re-run.
 */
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

/** Padded [min, max] range over finite values, for a shared scatterplot scale. */
function paddedDomain(values: number[], frac: number): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  values.forEach((v) => {
    if (!isFinite(v)) return;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  });
  if (lo === Infinity) return [0, 1];
  if (lo === hi) {
    lo -= 0.5;
    hi += 0.5;
  }
  const span = hi - lo || 1;
  return [lo - span * frac, hi + span * frac];
}

interface ScatterPoint { x: number; y: number; g?: string; row?: number }

interface ScatterCombo {
  yName: string;
  xName: string;
  yId: string;
  xId: string;
  label: string;
  points: ScatterPoint[];
  groups?: string[];
  fit: { intercept: number; slope: number };
  r: number;
  r2: number;
  p: number;
  skipped: number;
}

function equationOf(fit: { intercept: number; slope: number }): string {
  return `${fmt(fit.slope)} x ${fit.intercept >= 0 ? '+' : '−'} ${fmt(Math.abs(fit.intercept))}`;
}

function formatScatter(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang, sheet, values } = ctx;
  const raw = res.values as unknown as ScatterRaw;
  const results = raw.combos;
  const issues = raw.issues;
  const layout = raw.layout;
  const wantFit = raw.wantFit;
  const showStats = raw.showStats;
  const byCols = refList(values, 'by').map((ref) => findColumn(sheet, ref)).filter((col): col is Column => Boolean(col));
  const byNames = byCols.map((col) => col.name || col.id);

  const allPoints = results.flatMap((combo) => combo.points);
  const shareX = layout === 'overlay' || bool(values.commonX, false);
  const shareY = layout === 'overlay' || bool(values.commonY, false);
  const xDomain: [number, number] | undefined = shareX ? paddedDomain(allPoints.map((p) => p.x), 0.05) : undefined;
  const yDomain: [number, number] | undefined = shareY ? paddedDomain(allPoints.map((p) => p.y), 0.08) : undefined;

  const notesFor = (combo: ScatterCombo): string[] => [
    `Pearson r = ${fmt(combo.r, 3)}`,
    `R² = ${(combo.r2 * 100).toFixed(1)}%`,
    `y = ${equationOf(combo.fit)}`,
  ];

  const chartSource = (combo: ScatterCombo) => ({
    sheetId: sheet.id,
    sheetName: sheet.name,
    xColumnId: combo.xId,
    yColumnId: combo.yId,
  });

  const chartFor = (combo: ScatterCombo): ChartSpec => ({
    kind: 'scatter',
    points: combo.points,
    fit: wantFit ? combo.fit : null,
    groups: combo.groups,
    legend: Boolean(combo.groups && combo.groups.length > 1),
    xLabel: combo.xName,
    yLabel: combo.yName,
    notes: showStats ? notesFor(combo) : undefined,
    xDomain,
    yDomain,
    source: chartSource(combo),
  });

  const statRow = (combo: ScatterCombo): (string | number)[] => [
    combo.yName,
    combo.xName,
    fmtInt(combo.points.length),
    fmt(combo.r),
    `${(combo.r2 * 100).toFixed(1)}%`,
    equationOf(combo.fit),
    fmtP(combo.p),
  ];

  const blocks: Block[] = [];
  const summaryTable: Block = {
    type: 'table',
    headers: ['@th.y', '@th.x', '@th.n', '@th.r', '@th.r2', '@th.equation', '@th.p'],
    rows: results.map(statRow),
    align: ['l', 'l', 'r', 'r', 'r', 'l', 'r'],
  };

  if (layout === 'overlay') {
    const xNames = [...new Set(results.map((combo) => combo.xName))];
    const yNames = [...new Set(results.map((combo) => combo.yName))];
    blocks.push({
      type: 'chart',
      chart: {
        kind: 'scatter',
        points: [],
        series: results.map((combo) => ({ label: combo.label, points: combo.points, fit: wantFit ? combo.fit : null, rows: combo.points.map((point) => point.row ?? null) })),
        legend: true,
        xLabel: xNames.length === 1 ? xNames[0] : 'X',
        yLabel: yNames.length === 1 ? yNames[0] : 'Y',
        xDomain,
        yDomain,
        // An overlay of different X-Y pairs has no single source, so it does
        // not take part in linked selection.
        ...(results.every((combo) => combo.xId === results[0].xId && combo.yId === results[0].yId) ? { source: chartSource(results[0]) } : {}),
      },
    });
    if (byCols.length) blocks.push({ type: 'text', lines: [t(lang, 'res.scatterOverlayBy', { by: byNames.join(', ') })] });
    if (showStats) blocks.push(summaryTable);
  } else if (layout === 'panel') {
    blocks.push({ type: 'chartgrid', charts: results.map((combo) => ({ chart: chartFor(combo), title: combo.label })) });
    if (showStats) blocks.push(summaryTable);
  } else {
    results.forEach((combo) => {
      blocks.push({ type: 'chart', chart: chartFor(combo), caption: results.length > 1 ? combo.label : undefined });
      if (showStats) {
        blocks.push({
          type: 'table',
          title: results.length > 1 ? combo.label : undefined,
          headers: ['R²', 'Pearson r', '@th.coef', '@th.p'],
          rows: [[`${(combo.r2 * 100).toFixed(1)}%`, fmt(combo.r), equationOf(combo.fit), fmtP(combo.p)]],
          align: ['r', 'r', 'l', 'r'],
        });
      }
      blocks.push({
        type: 'text',
        lines: [combo.skipped
          ? t(lang, 'res.scatterNskipped', { n: combo.points.length, miss: combo.skipped })
          : t(lang, 'res.scatterN', { n: combo.points.length })],
      });
    });
  }

  if (issues.length) {
    blocks.push({
      type: 'text',
      lines: issues.map((issue) => `· ${issue.label} — ${t(lang, issue.key)}`),
    });
  }

  const yNames = [...new Set(results.map((combo) => combo.yName))];
  const xNames = [...new Set(results.map((combo) => combo.xName))];
  const subtitle = results.length === 1
    ? results[0].label
    : `${yNames.join(', ')} vs ${xNames.join(', ')}`;
  return { subtitle, blocks, ...carryOver(res) };
}

function formatTimeseries(_ctx: RunContext, res: RawAnalysisResult): RunResult {
  const raw = res.values as unknown as TimeseriesRaw;
  const col = raw.column;
  const s = raw.summary;
  return {
    subtitle: col?.name ?? '',
    blocks: [
      {
        type: 'chart',
        chart: {
          kind: 'timeseries',
          values: raw.data,
          yLabel: col?.name ?? 'Value',
          lsl: raw.lsl,
          usl: raw.usl,
          target: raw.target,
        },
      },
      { type: 'table', headers: ['@th.n', '@th.mean', '@th.stdev', '@th.min', '@th.max'], rows: [[fmtInt(s.n), fmt(s.mean), fmt(s.stdev), fmt(s.min), fmt(s.max)]], align: ['r', 'r', 'r', 'r', 'r'] },
    ],
    ...carryOver(res),
  };
}


/* ── worksheet transforms ─────────────────────────────────────────────── */

function formatCalculator(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as CalculatorRaw;
  const outcome = raw.outcome;
  const name = raw.name;
  const formula = raw.formula;
  const preview = outcome.values.slice(0, 8).map((v) => (v === null ? '*' : fmt(v))).join(', ');
  return {
    subtitle: `${name} = ${formula}`,
    blocks: [
      { type: 'text', lines: [outcome.constant ? t(lang, 'res.constant', { value: fmt(outcome.values[0] ?? NaN), n: outcome.rows }) : t(lang, 'res.calcStored', { col: name, errors: outcome.errors })] },
      { type: 'table', headers: ['@th.column', 'Rows', 'Preview'], rows: [[name, fmtInt(outcome.rows), preview]], align: ['l', 'r', 'l'] },
    ],
    ...carryOver(res),
  };
}


function formatRandom(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as RandomRaw;
  const generated = raw.values;
  const name = raw.name;
  const count = raw.count;
  const kind = raw.kind;
  return {
    subtitle: name,
    blocks: [
      { type: 'text', lines: [t(lang, 'res.generated', { n: count, col: name, dist: kind })] },
      { type: 'table', headers: ['@th.column', 'N', '@th.mean', '@th.stdev', '@th.min', '@th.max'], rows: [[name, fmtInt(count), fmt(mean(generated)), fmt(stdev(generated)), fmt(Math.min(...generated)), fmt(Math.max(...generated))]], align: ['l', 'r', 'r', 'r', 'r', 'r'] },
    ],
    ...carryOver(res),
  };
}


function formatSort(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as SortRaw;
  return {
    subtitle: raw.keyColumn.name || raw.keyColumn.id,
    blocks: [{ type: 'text', lines: [t(lang, 'res.sorted', { n: raw.rows, col: raw.keyColumn.name || raw.keyColumn.id })] }],
    ...carryOver(res),
  };
}


function formatStandardize(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as StandardizeRaw;
  const name = raw.name;
  return {
    subtitle: name,
    blocks: [
      { type: 'text', lines: [t(lang, 'res.standardized', { n: raw.n, col: name })] },
      { type: 'table', headers: ['@th.column', '@th.mean', '@th.stdev'], rows: [[name, fmt(raw.mean), fmt(raw.stdev)]], align: ['l', 'r', 'r'] },
    ],
    ...carryOver(res),
  };
}


function formatRecode(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as RecodeRaw;
  const name = raw.name;
  return {
    subtitle: name,
    blocks: [
      { type: 'text', lines: [t(lang, 'res.recode', { n: raw.n, col: name })] },
      { type: 'table', headers: ['@th.value', 'New value'], rows: raw.mapping.map(([from, to]) => [fmt(from), fmt(to)]), align: ['r', 'r'] },
    ],
    ...carryOver(res),
  };
}


/* ── P2: Gage R&R ─────────────────────────────────────────────────────── */

interface CellStat { mean: number; range: number; n: number }

function cellStats(rows: GrrRow[]): Map<string, CellStat> {
  const map = new Map<string, number[]>();
  rows.forEach((row) => {
    const key = `${row.part}\u0001${row.operator}`;
    const list = map.get(key) ?? [];
    list.push(row.measurement);
    map.set(key, list);
  });
  const out = new Map<string, CellStat>();
  map.forEach((values, key) => {
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    out.set(key, { mean, range: Math.max(...values) - Math.min(...values), n: values.length });
  });
  return out;
}

function formatGageRR(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang, values } = ctx;
  const raw = res.values as unknown as GageRRRaw;
  const result = raw.result;
  const rows = raw.rows;
  const type = raw.type;
  const toleranceRaw = raw.tolerance === null ? '' : String(raw.tolerance);
  const tolerance = raw.tolerance ?? NaN;
  const studyVar = raw.studyVar;
  const level = `${(conf(values.confidence) * 100).toFixed(0)}%`;
  const anovaRows: (string | number)[][] = result.anova.map((row) => [
    `@grr.${row.source}`,
    fmtInt(row.df),
    fmt(row.ss),
    Number.isFinite(row.ms) ? fmt(row.ms) : '—',
    Number.isFinite(row.f) ? fmt(row.f) : '—',
    Number.isFinite(row.p) ? fmtP(row.p) : '—',
  ]);
  const compRows: (string | number)[][] = result.components.map((c) => [
    `@grr.${c.name}`,
    fmt(c.variance, 5),
    `${c.contribution.toFixed(2)}%`,
    fmt(c.stdev, 5),
    fmt(c.studyVar * c.stdev / 100, 5),
    `${c.studyVar.toFixed(2)}%`,
    Number.isFinite(c.tolerance) ? `${c.tolerance.toFixed(2)}%` : '—',
  ]);
  const grrPct = result.components.find((c) => c.name === 'grr')?.studyVar ?? NaN;
  const verdict = grrPct < 10 ? 'res.grrAcceptable' : grrPct < 30 ? 'res.grrMarginal' : 'res.grrUnacceptable';
  const cells = cellStats(rows);
  const parts = [...new Set(rows.map((r) => r.part))];
  const operators = [...new Set(rows.map((r) => r.operator))];
  const n = Number.isFinite(result.replicates) ? result.replicates : 1;
  const constants = XBAR_CONSTANTS[Math.max(2, Math.min(10, n))];
  const allRanges = [...cells.values()].map((c) => c.range);
  const rBar = mean(allRanges);
  const grand = mean([...cells.values()].map((c) => c.mean));
  const rSeries = operators.map((op, i) => ({
    label: op,
    color: i,
    points: parts.map((part, pi) => ({ x: pi, y: cells.get(`${part}\u0001${op}`)?.range ?? NaN })).filter((p) => isFinite(p.y)),
  }));
  const xbarSeries = operators.map((op, i) => ({
    label: op,
    color: i,
    points: parts.map((part, pi) => ({ x: pi, y: cells.get(`${part}\u0001${op}`)?.mean ?? NaN })).filter((p) => isFinite(p.y)),
  }));
  const interactionSeries = operators.map((op, i) => ({
    label: op,
    color: i,
    points: parts.map((part, pi) => ({ x: pi, y: cells.get(`${part}\u0001${op}`)?.mean ?? NaN })).filter((p) => isFinite(p.y)),
  }));
  const partGroups = parts.map((part) => ({
    label: part,
    values: rows.filter((r) => r.part === part).map((r) => r.measurement),
  }));
  const opGroups = operators.map((op) => ({
    label: op,
    values: rows.filter((r) => r.operator === op).map((r) => r.measurement),
  }));
  const compItems = [
    { label: t(lang, '@grr.repeat'), value: result.components.find((c) => c.name === 'repeat')?.contribution ?? 0, color: 0 },
    { label: t(lang, '@grr.reproducibility'), value: result.components.find((c) => c.name === 'reproducibility')?.contribution ?? 0, color: 1 },
    { label: t(lang, '@grr.partToPart'), value: result.components.find((c) => c.name === 'partToPart')?.contribution ?? 0, color: 2 },
    { label: t(lang, '@grr.grr'), value: result.components.find((c) => c.name === 'grr')?.contribution ?? 0, color: 3 },
  ];
  const blocks: Block[] = [
    {
      type: 'text',
      lines: [
        `${t(lang, 'res.grrInfo', { type: t(lang, type === 'nested' ? '@grr.nested' : '@grr.crossed'), parts: result.parts, operators: result.operators, reps: result.replicates || '—', rows: rows.length })}`,
        `${t(lang, 'res.grrVerdict', { pct: grrPct.toFixed(1), verdict: t(lang, verdict) })}`,
        `${t(lang, 'res.grrNdc', { ndc: result.ndc })}`,
        toleranceRaw === '' ? t(lang, 'res.grrNoTolerance') : t(lang, 'res.grrTolerance', { tol: fmt(tolerance) }),
        result.note === 'interactionPooled' ? t(lang, 'res.grrPooled') : '',
        result.negativeComponents.length ? t(lang, 'res.grrNegative', { names: result.negativeComponents.join(', ') }) : '',
      ].filter(Boolean),
    },
    {
      type: 'table',
      title: tableTitle('res.grrAnova'),
      headers: ['@th.source', '@th.df', '@th.ss', '@th.ms', '@th.f', '@th.p'],
      rows: anovaRows,
      align: ['l', 'r', 'r', 'r', 'r', 'r'],
    },
    {
      type: 'table',
      title: t(lang, 'res.grrComponentsLevel', { level }),
      headers: ['@th.source', '@th.varComp', '@th.contribution', '@th.stdev', '@th.studyVar', '@th.pctStudyVar', '@th.pctTolerance'],
      rows: compRows,
      align: ['l', 'r', 'r', 'r', 'r', 'r', 'r'],
      caption: t(lang, 'res.grrComponentNote', { mult: fmt(studyVar) }),
    },
    {
      type: 'chartgrid',
      charts: [
        { title: '@chart.components', chart: { kind: 'bar', items: compItems, yLabel: '% Contribution', decimals: 1, height: 220 } },
        {
          title: '@chart.rbyop',
          chart: {
            kind: 'line',
            series: rSeries,
            xLabels: parts.map((_, i) => `P${i + 1}`),
            yLabel: 'Range',
            refLines: Number.isFinite(rBar)
              ? [{ y: constants.D4 * rBar, label: `UCL ${fmt(constants.D4 * rBar, 3)}` }, { y: rBar, label: `R̄ ${fmt(rBar, 3)}` }, { y: constants.D3 * rBar, label: `LCL ${fmt(constants.D3 * rBar, 3)}` }]
              : undefined,
            height: 220,
          },
        },
        {
          title: '@chart.xbarbyop',
          chart: {
            kind: 'line',
            series: xbarSeries,
            xLabels: parts.map((_, i) => `P${i + 1}`),
            yLabel: 'Mean',
            refLines: Number.isFinite(rBar)
              ? [{ y: grand + constants.A2 * rBar, label: `UCL ${fmt(grand + constants.A2 * rBar, 3)}` }, { y: grand, label: `X̄ ${fmt(grand, 3)}` }, { y: grand - constants.A2 * rBar, label: `LCL ${fmt(grand - constants.A2 * rBar, 3)}` }]
              : undefined,
            height: 220,
          },
        },
        { title: '@chart.bypart', chart: { kind: 'boxplot', groups: partGroups, yLabel: 'Measurement', height: 220 } },
        { title: '@chart.byoperator', chart: { kind: 'boxplot', groups: opGroups, yLabel: 'Measurement', height: 220 } },
        { title: '@chart.interaction', chart: { kind: 'line', series: interactionSeries, xLabels: parts.map((_, i) => `P${i + 1}`), yLabel: 'Mean', height: 220 } },
      ],
    },
  ];
  return {
    subtitle: `${raw.measurement.name} · ${type}`,
    blocks,
    ...carryOver(res),
  };
}

/* ── P2: Capability Sixpack ───────────────────────────────────────────── */

function capabilitySummaryRows(result: ReturnType<typeof capability>): (string | number)[][] {
  const dash = (value: number): string => (Number.isFinite(value) ? fmt(value) : '—');
  return [
    ['Mean', fmt(result.mean)],
    ['StDev (within)', fmt(result.sdWithin)],
    ['StDev (overall)', fmt(result.sdOverall)],
    ['Cp', dash(result.cp)],
    ['Cpk', dash(result.cpk)],
    ['Pp', dash(result.pp)],
    ['Ppk', dash(result.ppk)],
    ['Cpm', dash(result.cpm)],
    ['Expected PPM (overall)', Number.isFinite(result.ppmOverall) ? fmtInt(result.ppmOverall) : '—'],
    ['Sigma level', dash(result.sigmaLevel)],
  ];
}

function normalProbChart(data: number[], xLabel: string, height = 220): ChartSpec {
  const ad = adNormality(data);
  const zs = ad.sorted.map((_, i) => normalScores(ad.n)[i]);
  const step = (Math.max(...ad.sorted) - Math.min(...ad.sorted)) / 40 || 1;
  const ci: { x: number; lo: number; hi: number }[] = [];
  for (let i = 0; i <= 40; i += 1) {
    const x = Math.min(...ad.sorted) - step + i * step;
    const z = (x - ad.mean) / ad.sd;
    const margin = 1.96 * Math.sqrt(1 / ad.n + (z * z) / (2 * (ad.n - 1)));
    ci.push({ x, lo: z - margin, hi: z + margin });
  }
  return {
    kind: 'normalprob',
    points: ad.sorted.map((x, i) => ({ x, y: zs[i] })),
    fit: { intercept: -ad.mean / ad.sd, slope: 1 / ad.sd },
    ci,
    xLabel,
    ad: ad.adAdj,
    p: ad.p,
    height,
  };
}

function formatSixpack(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as SixpackRaw;
  const result = raw.result;
  const col = raw.column;
  const subgroup = raw.subgroup;
  const lslValue = result.capability.lsl;
  const uslValue = result.capability.usl;
  const targetValue = result.capability.target;
  const values2 = result.values;
  let lo = Math.min(...values2);
  let hi = Math.max(...values2);
  [lslValue, uslValue, targetValue].forEach((v) => {
    if (v !== null && isFinite(v)) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
  });
  const bins = histogramBins(values2);
  const binWidth = bins.length ? bins[0].hi - bins[0].lo : 1;
  const curve = (m: number, s: number, color: number, label: string): { label: string; points: { x: number; y: number }[]; color: number; dash?: string } => {
    const points: { x: number; y: number }[] = [];
    for (let i = 0; i <= 90; i += 1) {
      const x = lo + ((hi - lo) * i) / 90;
      points.push({ x, y: normalPdf(x, m, s) * values2.length * binWidth });
    }
    return { label, points, color, dash: undefined };
  };
  const statsRows = capabilitySummaryRows(result.capability);
  const cap = result.capability;
  const chartLabel = result.chart === 'imr' ? t(lang, '@chart.ichart') : result.chart === 'xbar-r' ? t(lang, '@chart.xbarchart') : t(lang, '@chart.xbarschart');
  const indexItems = [
    { label: 'Cp', value: cap.cp, color: 0 },
    { label: 'Cpk', value: cap.cpk, color: 1 },
    { label: 'Pp', value: cap.pp, color: 2 },
    { label: 'Ppk', value: cap.ppk, color: 3 },
    { label: 'Cpm', value: cap.cpm, color: 4 },
  ].filter((item) => isFinite(item.value));
  const adResult = result.ad;
  // Subgroups 11+ keep their Xbar-S explanation; every size also says out loud
  // that the limits and the indices share the same chart estimate.
  const sigmaLine = t(lang, 'res.sixpackSigmaBasis', { method: result.withinMethodLabel });
  const blocks: Block[] = [
    {
      type: 'text',
      lines: [
        t(lang, 'res.sixpackInfo', {
          chart: chartLabel,
          n: subgroup,
          rows: values2.length,
        }),
        subgroup > 10 ? t(lang, 'res.sixpackXbarS') : '',
        sigmaLine,
        result.missingSubgroups > 0 ? t(lang, 'res.sixpackMissing', { n: result.missingSubgroups }) : '',
        Number.isFinite(adResult.p)
          ? t(lang, adResult.p >= 0.05 ? 'res.normal' : 'res.notNormal')
          : t(lang, 'res.insufficient'),
      ].filter(Boolean),
    },
    {
      type: 'table',
      title: tableTitle('res.specs'),
      headers: ['@th.statistic', 'Value'],
      rows: [
        ['LSL', cap.lsl === null ? '—' : fmt(cap.lsl)],
        ['USL', cap.usl === null ? '—' : fmt(cap.usl)],
        ['Target', cap.target === null ? '—' : fmt(cap.target)],
        ['N', fmtInt(cap.n)],
        ['Subgroup size', fmtInt(subgroup)],
      ],
      align: ['l', 'r'],
    },
    {
      type: 'table',
      title: tableTitle('res.capabilityStats'),
      headers: ['@th.statistic', 'Value'],
      rows: statsRows,
      align: ['l', 'r'],
    },
    {
      // The three variability estimates and where each one comes from: the chart
      // limits and Cp/Cpk share one chart-based within sigma, Pp/Ppk use s (n−1).
      type: 'table',
      title: tableTitle('res.sigmaEstimate'),
      headers: ['@th.estimate', '@th.value', '@th.basis'],
      rows: [
        [t(lang, 'res.chartWithinSigma'), fmt(result.sigmaWithin, 6), result.withinMethodLabel],
        [t(lang, 'res.capabilityWithinSigma'), fmt(cap.sdWithin, 6), result.withinMethodLabel],
        [t(lang, 'res.overallSigma'), fmt(cap.sdOverall, 6), t(lang, 'res.overallSigmaBasis')],
      ],
      align: ['l', 'r', 'l'],
      caption: t(lang, 'res.sixpackSigmaNote', { method: result.withinMethodLabel }),
    },
    {
      type: 'chartgrid',
      charts: [
        { title: '@chart.location', chart: { kind: 'control', panel: result.primary, yLabel: col?.name ?? 'Value', xLabel: subgroup > 1 ? 'Subgroup' : 'Observation', height: 210 } },
        { title: '@chart.dispersion', chart: { kind: 'control', panel: result.secondary, yLabel: subgroup > 1 ? (result.chart === 'xbar-s' ? 'StDev' : 'Range') : 'Moving range', xLabel: subgroup > 1 ? 'Subgroup' : 'Observation', height: 210 } },
        { title: '@chart.last25', chart: { kind: 'control', panel: result.last, yLabel: col?.name ?? 'Value', xLabel: t(lang, 'res.lastRuns'), height: 210 } },
        {
          title: '@chart.caphist',
          chart: {
            kind: 'histogram',
            values: values2,
            lsl: cap.lsl,
            usl: cap.usl,
            target: cap.target,
            xLabel: col?.name ?? 'Measurement',
            height: 230,
            curves: [
              curve(cap.mean, cap.sdWithin, 1, t(lang, 'res.withinCurve')),
              curve(cap.mean, cap.sdOverall, 2, t(lang, 'res.overallCurve')),
            ],
          },
        },
        { title: '@chart.capprob', chart: normalProbChart(values2, col?.name ?? 'Measurement', 230) },
        { title: '@chart.capindices', chart: { kind: 'bar', items: indexItems, yLabel: 'Index', refLine: { y: 1.33, label: '1.33' }, decimals: 2, height: 230 } },
      ],
    },
    { type: 'text', lines: [t(lang, 'res.sixpackNote')] },
  ];
  return { subtitle: col?.name ?? '', blocks, ...carryOver(res) };
}

/* ── P2: Nonnormal capability ─────────────────────────────────────────── */

function logTicks(min: number, max: number): { v: number; label: string }[] {
  const out: { v: number; label: string }[] = [];
  const start = Math.floor(Math.log10(Math.max(1e-12, min)));
  const end = Math.ceil(Math.log10(Math.max(1e-11, max)));
  for (let e = start; e <= end; e += 1) {
    [1, 2, 5].forEach((m) => {
      const value = m * 10 ** e;
      if (value >= min && value <= max) {
        out.push({ v: Math.log(value), label: value >= 1000 ? `${value / 1000}k` : String(value) });
      }
    });
  }
  return out.slice(0, 9);
}

function formatNonnormal(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as CapNonnormalRaw;
  const result = {
    lsl: raw.lsl,
    usl: raw.usl,
    target: raw.target,
    pp: raw.pp,
    ppk: raw.ppk,
    ppu: raw.ppu,
    ppl: raw.ppl,
    ppm: raw.ppm,
    observedPpm: raw.observedPpm,
    median: raw.median,
    p00135: raw.p00135,
    p99865: raw.p99865,
    excluded: raw.excluded,
  };
  const fit = raw.fit;
  const dist = raw.dist;
  const col = raw.column;
  const sorted = raw.sorted;
  const n = sorted.length;
  const points = raw.probplot.points;
  const curve = raw.probplot.curve;
  const pdfPoints = raw.pdfPoints;
  const shapeLabel = dist === 'lognormal' ? 'σ (ln)' : 'Shape';
  const scaleLabel = dist === 'lognormal' ? 'μ (ln)' : 'Scale';
  const bandText = {
    above10: t(lang, 'res.adAbove10'),
    between05and10: t(lang, 'res.ad0510'),
    between01and05: t(lang, 'res.ad0105'),
    below01: t(lang, 'res.adBelow01'),
  }[fit.band];
  const fitRows: (string | number)[][] = [
    [shapeLabel, fmt(fit.params.shape, 5)],
    [scaleLabel, fmt(fit.params.scale, 5)],
    ['N', fmtInt(fit.n)],
    ...(result.excluded > 0 ? [[t(lang, 'res.excludedCount'), fmtInt(result.excluded)] as (string | number)[]] : []),
    ['Log-likelihood', fmt(fit.params.logLik, 3)],
    ['AD', fmt(fit.ad, 4)],
    ['AD*', fmt(fit.adAdjusted, 4)],
    [t(lang, 'res.adCritical'), fit.critical.map((v) => fmt(v, 3)).join(' / ')],
    [t(lang, 'res.adConclusion'), bandText],
  ];
  const capRows: (string | number)[][] = [
    ['LSL', result.lsl === null ? '—' : fmt(result.lsl)],
    ['USL', result.usl === null ? '—' : fmt(result.usl)],
    ['P0.135', fmt(result.p00135, 4)],
    ['P50', fmt(result.median, 4)],
    ['P99.865', fmt(result.p99865, 4)],
    ['Pp', Number.isFinite(result.pp) ? fmt(result.pp) : '—'],
    ['Ppk', Number.isFinite(result.ppk) ? fmt(result.ppk) : '—'],
    ['PPL / PPU', `${Number.isFinite(result.ppl) ? fmt(result.ppl) : '—'} / ${Number.isFinite(result.ppu) ? fmt(result.ppu) : '—'}`],
    ['Expected PPM', fmtInt(result.ppm)],
    ['Observed PPM', fmtInt(result.observedPpm)],
  ];
  const blocks: Block[] = [
    {
      type: 'text',
      lines: [
        t(lang, 'res.nonnormalInfo', { dist: t(lang, `dist.${dist}`), n }),
        t(lang, 'res.nonnormalMethod'),
        ...(result.excluded > 0 ? [t(lang, 'res.excludedWarning', { n: result.excluded })] : []),
      ],
    },
    { type: 'table', title: tableTitle('res.distributionFit'), headers: ['@th.parameter', '@th.estimate'], rows: fitRows, align: ['l', 'r'] },
    { type: 'table', title: tableTitle('res.capabilityStats'), headers: ['@th.statistic', 'Value'], rows: capRows, align: ['l', 'r'] },
    {
      type: 'chartgrid',
      charts: [
        {
          title: '@chart.distpdf',
          chart: {
            kind: 'histogram',
            values: sorted,
            lsl: result.lsl,
            usl: result.usl,
            target: result.target,
            xLabel: col?.name ?? 'Measurement',
            curves: [{ label: t(lang, `dist.${dist}`), points: pdfPoints, color: 1 }],
            height: 240,
          },
        },
        {
          title: '@chart.probplot',
          chart: {
            kind: 'probplot',
            points,
            fit: { intercept: 0, slope: 0 },
            curve,
            xLabel: dist === 'gamma' ? (col?.name ?? 'Measurement') : `ln(${col?.name ?? 'Measurement'})`,
            yLabel: t(lang, 'res.percent'),
            xTicks: dist === 'gamma' ? undefined : logTicks(sorted[0], sorted[n - 1]),
            note: `AD* ${fmt(fit.adAdjusted, 3)}`,
            height: 240,
          },
        },
      ],
    },
    { type: 'text', lines: [t(lang, 'res.nonnormalNote')] },
  ];
  return { subtitle: `${col?.name ?? ''} · ${t(lang, `dist.${dist}`)}`, blocks, ...carryOver(res) };
}

/* ── P2: Xbar-S, NP, C, U charts ──────────────────────────────────────── */

function formatXbarS(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as XbarSRaw;
  const result = raw.result;
  const col = raw.column;
  const vRows = violationRows(result.panels);
  const blocks: Block[] = [
    { type: 'table', headers: ['@th.level', 'Center', 'UCL', 'LCL', 'Sigma', 'Signals'], rows: chartRows(result.panels), align: ['l', 'r', 'r', 'r', 'r', 'r'] },
  ];
  if (vRows.length) blocks.push({ type: 'table', headers: ['@th.level', 'Point', 'Value', 'Rules'], rows: vRows, align: ['l', 'r', 'r', 'l'] });
  blocks.push(
    { type: 'chart', chart: { kind: 'control', panel: result.panels[0], yLabel: col?.name, xLabel: 'Subgroup' } },
    { type: 'chart', chart: { kind: 'control', panel: result.panels[1], yLabel: 'StdDev', xLabel: 'Subgroup' } },
    { type: 'text', lines: [result.rulesHit.length ? t(lang, 'res.rulesHit', { rules: result.rulesHit.join(', ') }) : t(lang, 'res.rulesNone')] },
  );
  const summary = result.subgroupSummary;
  if (summary) {
    blocks.push({
      type: 'text',
      lines: [t(lang, 'res.subgroupRule', { n: summary.size, total: summary.total, used: summary.used, skipped: summary.skipped, left: summary.leftoverRows })],
    });
  }
  return { subtitle: `${col?.name ?? ''} · n=${raw.groupMode ? 'varying' : raw.size}`, blocks, ...carryOver(res) };
}


function formatNpChart(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as NpChartRaw;
  const result = raw.result;
  const col = raw.column;
  const size = raw.size;
  const vRows = violationRows(result.panels);
  const blocks: Block[] = [
    { type: 'table', headers: ['@th.level', 'Center', 'UCL', 'LCL', 'Sigma', 'Signals'], rows: chartRows(result.panels), align: ['l', 'r', 'r', 'r', 'r', 'r'] },
  ];
  if (vRows.length) blocks.push({ type: 'table', headers: ['@th.level', 'Point', 'Value', 'Rules'], rows: vRows, align: ['l', 'r', 'r', 'l'] });
  blocks.push(
    { type: 'chart', chart: { kind: 'control', panel: result.panels[0], yLabel: 'Defectives', xLabel: 'Sample' } },
    { type: 'text', lines: [result.rulesHit.length ? t(lang, 'res.rulesHit', { rules: result.rulesHit.join(', ') }) : t(lang, 'res.rulesNone'), t(lang, 'res.attrNote')] },
  );
  return { subtitle: `${col.name || col.id} · n=${size}`, blocks, ...carryOver(res) };
}


function formatCChart(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as CChartRaw;
  const result = raw.result;
  const col = raw.column;
  const vRows = violationRows(result.panels);
  const blocks: Block[] = [
    { type: 'table', headers: ['@th.level', 'Center', 'UCL', 'LCL', 'Sigma', 'Signals'], rows: chartRows(result.panels), align: ['l', 'r', 'r', 'r', 'r', 'r'] },
  ];
  if (vRows.length) blocks.push({ type: 'table', headers: ['@th.level', 'Point', 'Value', 'Rules'], rows: vRows, align: ['l', 'r', 'r', 'l'] });
  blocks.push(
    { type: 'chart', chart: { kind: 'control', panel: result.panels[0], yLabel: 'Defects', xLabel: 'Sample' } },
    { type: 'text', lines: [result.rulesHit.length ? t(lang, 'res.rulesHit', { rules: result.rulesHit.join(', ') }) : t(lang, 'res.rulesNone'), t(lang, 'res.attrNote')] },
  );
  return { subtitle: col.name || col.id, blocks, ...carryOver(res) };
}


function formatUChart(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as UChartRaw;
  const result = raw.result;
  const col = raw.column;
  const vRows = violationRows(result.panels);
  const blocks: Block[] = [
    { type: 'table', headers: ['@th.level', 'Center', 'UCL', 'LCL', 'Sigma', 'Signals'], rows: chartRows(result.panels), align: ['l', 'r', 'r', 'r', 'r', 'r'] },
  ];
  if (vRows.length) blocks.push({ type: 'table', headers: ['@th.level', 'Point', 'Value', 'Rules'], rows: vRows, align: ['l', 'r', 'r', 'l'] });
  blocks.push(
    { type: 'chart', chart: { kind: 'control', panel: result.panels[0], yLabel: 'Defects per unit', xLabel: 'Sample' } },
    { type: 'text', lines: [result.rulesHit.length ? t(lang, 'res.rulesHit', { rules: result.rulesHit.join(', ') }) : t(lang, 'res.rulesNone'), t(lang, 'res.attrNote')] },
  );
  return { subtitle: col.name || col.id, blocks, ...carryOver(res) };
}


/* ── P2: Weibull reliability ──────────────────────────────────────────── */

function formatWeibull(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang, values } = ctx;
  const raw = res.values as unknown as WeibullRaw;
  const result = raw.result;
  const lognormal = raw.lognormal;
  const timeCol = raw.column;
  const z = normalInv((1 + conf(values.confidence)) / 2);
  const bandText = {
    above10: t(lang, 'res.adAbove10'),
    between05and10: t(lang, 'res.ad0510'),
    between01and05: t(lang, 'res.ad0105'),
    below01: t(lang, 'res.adBelow01'),
  }[result.band];
  const estimateRows: (string | number)[][] = [
    [t(lang, 'res.shape'), fmt(result.shape, 5), fmt(result.seShape, 5), `${fmt(result.ciShape[0], 4)}  ${fmt(result.ciShape[1], 4)}`],
    [t(lang, 'res.scale'), fmt(result.scale, 5), fmt(result.seScale, 5), `${fmt(result.ciScale[0], 4)}  ${fmt(result.ciScale[1], 4)}`],
    ['MTTF', fmt(result.mttf, 5), Number.isFinite(result.mttfCi[0]) ? fmt((result.mttfCi[1] - result.mttfCi[0]) / 2, 5) : '—', `${fmt(result.mttfCi[0], 4)}  ${fmt(result.mttfCi[1], 4)}`],
    ['B50 (median)', fmt(result.median, 5), '—', '—'],
    ['B10', fmt(result.b10, 5), '—', '—'],
    ['B5', fmt(result.b5, 5), '—', '—'],
    ['B90', fmt(result.b90, 5), '—', '—'],
  ];
  const xLo = Math.min(...result.points.map((p) => p.x));
  const xHi = Math.max(...result.points.map((p) => p.x));
  const ticks = logTicks(Math.exp(xLo), Math.exp(xHi));
  const bandLevel = conf(values.confidence);
  const ciPoints = raw.ciBandPoints;
  const survivalPoints = raw.survivalPoints;
  const hazardPoints = raw.hazardPoints;
  const blocks: Block[] = [
    {
      type: 'text',
      lines: [
        t(lang, 'res.weibullInfo', { n: result.n, failures: result.failures, censored: result.censored }),
        t(lang, 'res.weibullMethod'),
      ],
    },
    {
      type: 'table',
      title: t(lang, 'res.distributionFitLevel', { level: `${(conf(values.confidence) * 100).toFixed(0)}%` }),
      headers: ['@th.parameter', '@th.estimate', '@th.seCoef', `@th.ci`],
      rows: estimateRows,
      align: ['l', 'r', 'r', 'r'],
    },
    {
      // Complete data: the tabulated AD* critical values apply, so the band and
      // its p-range are reported. Right-censored data: A²/A* are computed on the
      // failure times only and the complete-data critical values are NOT valid
      // there, so they and the p-range verdict are withheld; the p-value comes
      // from the censoring-aware parametric bootstrap and the KM deviation.
      type: 'table',
      title: tableTitle('res.adTest'),
      headers: ['@th.statistic', '@th.value'],
      rows: result.adBasis === 'complete'
        ? [
          ['AD', fmt(result.ad, 4)],
          ['AD*', fmt(result.adAdjusted, 4)],
          [t(lang, 'res.adCritical'), '0.637 / 0.757 / 1.038'],
          [t(lang, 'res.adConclusion'), bandText],
          [t(lang, 'res.adBasis'), t(lang, 'res.adBasisComplete')],
          ['Log-likelihood', fmt(result.logLik, 3)],
        ]
        : [
          [t(lang, 'res.adFailuresRef'), fmt(result.ad, 4)],
          [t(lang, 'res.adStarFailuresRef'), fmt(result.adAdjusted, 4)],
          [t(lang, 'res.adBootstrapP', { reps: fmtInt(result.adBootstrapReps) }), fmt(result.adBootstrapP, 4)],
          [t(lang, 'res.kmDev'), `${fmt(result.kmDev, 4)}  (${t(lang, 'res.kmCritical')} ${fmt(result.kmCritical05, 4)})`],
          [t(lang, 'res.adBasis'), t(lang, 'res.adBasisFailures')],
          ['Log-likelihood', fmt(result.logLik, 3)],
        ],
      align: ['l', 'r'],
      caption: result.adBasis === 'failures' ? t(lang, 'res.adCensoredNote') : undefined,
    },
    {
      type: 'chart',
      chart: {
        kind: 'probplot',
        points: result.points.map((p) => ({ x: p.x, y: p.y })),
        fit: { intercept: -result.shape * Math.log(result.scale), slope: result.shape },
        ci: ciPoints,
        xLabel: `ln(${timeCol.name || timeCol.id})`,
        yLabel: t(lang, 'res.percent'),
        xTicks: ticks,
        note: `β = ${fmt(result.shape, 3)}   η = ${fmt(result.scale, 3)}   ${(bandLevel * 100).toFixed(0)}% band`,
        height: 300,
      },
    },
    ...(lognormal
      ? [{
        type: 'table' as const,
        title: tableTitle('res.lognormalFit'),
        headers: ['@th.parameter', '@th.estimate'],
        rows: [
          ['μ (ln)', fmt(lognormal.mu, 5)],
          ['σ (ln)', fmt(lognormal.sigma, 5)],
          [t(lang, 'res.medianLife'), fmt(lognormal.median, 5)],
          ['MTTF', fmt(lognormal.mttf, 5)],
          [t(lang, 'res.failuresCount'), fmtInt(lognormal.failures)],
          [t(lang, 'res.censoredCount'), `${fmtInt(lognormal.censored)}  (${fmt(lognormal.censoredPct, 1)}%)`],
          ['Log-likelihood', fmt(lognormal.logLik, 3)],
        ],
        caption: t(lang, 'res.lognormalFitNote'),
      }]
      : []),
    {
      type: 'chartgrid',
      charts: [
        {
          title: '@chart.survival',
          chart: {
            kind: 'line',
            series: [{ label: 'R(t)', points: survivalPoints }],
            xLabel: timeCol.name || 'Time',
            yLabel: 'Survival',
            height: 230,
          },
        },
        {
          title: '@chart.hazard',
          chart: { kind: 'line', series: [{ label: 'h(t)', points: hazardPoints }], xLabel: timeCol.name || 'Time', yLabel: 'Hazard', height: 230 },
        },
      ],
    },
    { type: 'text', lines: [t(lang, 'res.weibullNote', { z: fmt(z, 3) })] },
  ];
  return { subtitle: timeCol.name || timeCol.id, blocks, ...carryOver(res) };
}

/* ── P2: general linear model (multi-factor ANOVA) ────────────────────── */

function levelsOf(factor: ModelFactor, levels: Record<string, string[]>): string[] {
  if (factor.kind === 'categorical') return levels[factor.name] ?? [];
  const unique = [...new Set(factor.values.filter((v): v is number => typeof v === 'number' && isFinite(v)))].sort((a, b) => a - b);
  return unique.map((v) => String(v));
}

/**
 * The term catalog a run can build from the dialog's current factors. The
 * editor and the run functions share it, so the terms offered in the UI are
 * exactly the terms the engine can fit.
 */
export function analysisTermCatalog(id: string, sheet: Worksheet, values: Record<string, unknown>): TermCatalog | null {
  // The catalog is built by the shared core so the dialog offers exactly
  // the terms the engine can fit. This wrapper keeps the export stable
  // for AnalysisDialog; it performs no I/O.
  return analysisTermCatalogShared(id, sheet, values);
}


/**
 * The selection a run executes: hierarchy applied, strict violations
 * refused. PURE since Phase C: the old `saveModelSettings` write is gone.
 * The resolved settings are returned as `settingsChange`; the GUI layer
 * (`guiRun`) persists them, the API never does.
 */
export function runModelSelection(id: string, sheet: Worksheet, values: Record<string, unknown>): ModelSelectionResult {
  try {
    return resolveModelSelectionPure(id, sheet, values);
  } catch (error) {
    // GUI callers (App errorText) expect the legacy string code.
    if (error instanceof SharedExecutionError) throw new Error(legacyErrorCode(error));
    throw error;
  }
}

/** A structured shared-execution error back to the legacy string code the
 *  GUI's `errorText` parses (`code` or `code|k=v`). SPC issues are rendered
 *  to readable text by the caller (see `guiRun`). */
export function legacyErrorCode(error: SharedExecutionError): string {
  if (error.code === 'model.hierarchyViolation') {
    const terms = (error.details?.terms as string[] | undefined) ?? [];
    return `model.hierarchyViolation|terms=${terms.join(', ')}`;
  }
  if (error.code === 'res.numericOnly') {
    return `res.numericOnly|col=${String(error.details?.col ?? '')}`;
  }
  if (error.code === 'res.scatterTooMany') {
    return `res.scatterTooMany|max=${String(error.details?.max ?? 36)}`;
  }
  return error.code;
}

/* ── original vs reduced model comparison (WO-3F-05) ──────────────────── */

const RATE_METRICS = new Set(['r2', 'r2adj', 'r2pred']);
const INT_METRICS = new Set(['n', 'modelDf', 'errorDf']);

function showMetric(key: string, value: number | null): string {
  if (value == null) return '—';
  if (RATE_METRICS.has(key)) return `${(value * 100).toFixed(2)}%`;
  if (INT_METRICS.has(key)) return fmtInt(value);
  return fmt(value, 4);
}

function showDifference(key: string, value: number | null): string {
  if (value == null) return '—';
  if (RATE_METRICS.has(key)) return `${value >= 0 ? '+' : ''}${(value * 100).toFixed(2)} pp`;
  if (INT_METRICS.has(key)) return `${value >= 0 ? '+' : ''}${fmtInt(value)}`;
  return `${value >= 0 ? '+' : ''}${fmt(value, 4)}`;
}

function comparisonBlocks(lang: Lang, comparison: ModelComparison, formula: string): Block[] {
  const blocks: Block[] = [];
  const notes = [...new Set(comparison.metrics.filter((metric) => metric.reason).map((metric) => t(lang, metric.reason!)))];
  blocks.push({ type: 'text', lines: [t(lang, 'res.modelFormula', { formula })] });
  blocks.push({
    type: 'table',
    title: tableTitle('res.modelComparison'),
    headers: ['@th.metric', '@th.original', '@th.reduced', '@th.difference'],
    rows: comparison.metrics.map((metric) => [
      t(lang, `model.cmp.${metric.key}`),
      showMetric(metric.key, metric.original),
      showMetric(metric.key, metric.reduced),
      showDifference(metric.key, metric.difference),
    ]),
    align: ['l', 'r', 'r', 'r'],
    caption: notes.length ? `${t(lang, 'res.comparisonUnavailable')} ${notes.join(' · ')}` : t(lang, 'res.comparisonCaption'),
  });
  blocks.push({
    type: 'text',
    lines: [
      t(lang, 'res.retainedTerms', { terms: comparison.retained.length ? comparison.retained.join(', ') : t(lang, 'res.none') }),
      t(lang, 'res.removedTerms', { terms: comparison.removed.length ? comparison.removed.join(', ') : t(lang, 'res.none') }),
    ],
  });
  if (comparison.partial) {
    blocks.push({
      type: 'table',
      title: tableTitle('res.partialF'),
      headers: ['@th.statistic', '@th.value'],
      rows: [
        [t(lang, 'res.partialFdf'), `${fmtInt(comparison.partial.df1)} / ${fmtInt(comparison.partial.df2)}`],
        ['F', fmt(comparison.partial.f, 4)],
        ['P', fmtP(comparison.partial.p)],
      ],
      align: ['l', 'r'],
      caption: t(lang, 'res.partialFNote'),
    });
  } else if (comparison.partialReason) {
    blocks.push({ type: 'text', lines: [t(lang, 'res.partialFUnavailable', { reason: t(lang, `res.partialReason.${comparison.partialReason}`) })] });
  }
  blocks.push({
    type: 'table',
    title: tableTitle('res.coefficientComparison'),
    headers: ['@th.term', '@th.original', '@th.reduced', '@th.difference'],
    rows: comparison.coefficients.map((entry) => [
      entry.label,
      entry.original != null ? fmt(entry.original, 5) : '—',
      entry.reduced != null ? fmt(entry.reduced, 5) : '—',
      entry.original != null && entry.reduced != null ? showDifference('coef', entry.reduced - entry.original) : '—',
    ]),
    align: ['l', 'r', 'r', 'r'],
  });
  blocks.push({
    type: 'table',
    title: tableTitle('res.anovaComparison'),
    headers: ['@th.source', '@th.ssTypeIII', '@th.reduced', '@th.status'],
    rows: comparison.anova.map((entry) => [
      entry.term,
      entry.originalSs != null ? fmt(entry.originalSs) : '—',
      entry.reducedSs != null ? fmt(entry.reducedSs) : '—',
      t(lang, entry.state === 'removed' ? 'res.termRemoved' : 'res.termRetained'),
    ]),
    align: ['l', 'r', 'r', 'l'],
  });
  const fittedAll = [...comparison.original.fitted, ...comparison.reduced.fitted].filter((value) => Number.isFinite(value));
  const residualAll = [...comparison.original.residuals, ...comparison.reduced.residuals].filter((value) => Number.isFinite(value));
  const xDomain: [number, number] | undefined = fittedAll.length ? [Math.min(...fittedAll), Math.max(...fittedAll)] : undefined;
  const yDomain: [number, number] | undefined = residualAll.length ? [Math.min(...residualAll), Math.max(...residualAll)] : undefined;
  const residualChart = (fit: GlmResult, label: string) => ({
    title: label,
    chart: {
      kind: 'scatter' as const,
      points: fit.fitted.map((value, index) => ({ x: value, y: fit.residuals[index] })).filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y)),
      fit: { intercept: 0, slope: 0 },
      xLabel: t(lang, 'res.fittedValue'),
      yLabel: t(lang, 'res.residual'),
      ...(xDomain ? { xDomain } : {}),
      ...(yDomain ? { yDomain } : {}),
      height: 220,
    },
  });
  blocks.push({
    type: 'chartgrid',
    charts: [residualChart(comparison.original, '@chart.residualsOriginal'), residualChart(comparison.reduced, '@chart.residualsReduced')],
    caption: t(lang, 'chart.residualNote'),
  });
  return blocks;
}

/**
 * The un-reduced model a comparison starts from: every term the dialog can
 * offer, fitted with the same rows. Null when even that fit cannot run.
 */
/** Output blocks shared by every model-controlled analysis. */
function modelControlBlocks(
  lang: Lang,
  model: { pooling?: PoolingResult; saturated?: SaturatedReport; incompleteQuadratic?: boolean; comparison?: ModelComparison; formula?: string },
  hierarchy: HierarchyResult,
  mode: HierarchyMode,
  catalog: TermCatalog,
): Block[] {
  const blocks: Block[] = [];
  const lines: string[] = [];
  if (hierarchy.added.length) {
    const names = hierarchy.added.map((id) => catalog.terms.find((term) => term.id === id)?.name ?? id);
    lines.push(t(lang, 'res.modelAdded', { terms: names.join(', '), mode: t(lang, `model.hierarchy.${mode}`) }));
  }
  if (model.saturated && !model.saturated.inferable) lines.push(t(lang, 'res.saturated'));
  if (model.saturated?.aliased.length) lines.push(t(lang, 'res.saturatedAliased'));
  if (model.incompleteQuadratic) lines.push(t(lang, 'res.incompleteQuadratic'));
  if (lines.length) blocks.push({ type: 'text', lines });
  if (model.pooling) {
    const pooling = model.pooling;
    blocks.push({
      type: 'table',
      title: tableTitle('res.errorPooling'),
      headers: ['@th.term', '@th.df', '@th.ssTypeIII', '@th.status'],
      rows: pooling.pooled.map((term) => [
        term.name,
        fmtInt(term.df),
        fmt(term.ss),
        t(lang, term.estimable ? 'res.pooledEstimable' : 'res.pooledAliased'),
      ]),
      align: ['l', 'r', 'r', 'l'],
    });
    blocks.push({
      type: 'table',
      title: tableTitle('res.poolingChecks'),
      headers: ['@th.statistic', '@th.value'],
      rows: [
        ['DFE expected / actual', `${fmtInt(pooling.checks.expectedDfe)} / ${fmtInt(pooling.checks.actualDfe)}`],
        ['SSE expected / actual', `${fmt(pooling.checks.expectedSs)} / ${fmt(pooling.checks.actualSs)}`],
        ['Additive', pooling.checks.additive ? '✓' : '—'],
      ],
      align: ['l', 'r'],
    });
    blocks.push({
      type: 'text',
      lines: [t(lang, pooling.checks.additive ? 'res.poolingAdditive' : 'res.poolingNotAdditive')],
    });
  }
  if (model.comparison) blocks.push(...comparisonBlocks(lang, model.comparison, model.formula ?? ''));
  if (model.saturated?.lenth.available && model.saturated.lenth.result) {
    const lenth = model.saturated.lenth.result;
    blocks.push({
      type: 'table',
      title: tableTitle('res.lenth'),
      headers: ['@th.term', '@th.effect', '@th.absEffect', '@th.status'],
      rows: lenth.effects.map((entry) => [
        entry.term,
        fmt(entry.effect, 4),
        fmt(Math.abs(entry.effect), 4),
        t(lang, entry.active ? 'res.lenthActive' : 'res.lenthInactive'),
      ]),
      align: ['l', 'r', 'r', 'l'],
    });
    blocks.push({
      type: 'text',
      lines: [
        t(lang, 'res.lenthStats', { pse: fmt(lenth.pse, 4), me: fmt(lenth.me, 4), sme: fmt(lenth.sme, 4), df: fmtInt(lenth.pseudoDf) }),
        t(lang, 'res.lenthNote'),
      ],
    });
  } else if (model.saturated?.lenth.reason && model.saturated.reason === 'no-error-df') {
    blocks.push({
      type: 'text',
      lines: [t(lang, 'res.lenthUnavailable', { reason: t(lang, `res.lenthReason.${model.saturated.lenth.reason}`) })],
    });
  }
  return blocks;
}

interface EffectChartModel {
  /** Model-fitted response per worksheet row, aligned with `y`. */
  fitted: number[];
  mse: number;
  dfe: number;
  /** Draw pooled-error 95% CI lines when the fit has an error mean square. */
  showCi?: boolean;
}

function mainEffectChart(
  factor: ModelFactor,
  y: (number | null)[],
  levels: Record<string, string[]>,
  grand: number,
  title: string,
  lang: Lang,
  model?: EffectChartModel,
): { title: string; chart: ChartSpec } {
  const lv = levelsOf(factor, levels);
  const cells = cellMeans(y, [factor]);
  const points = lv.map((level, index) => {
    const cell = cells.find((c) => c.keys[0] === level);
    return { x: index, y: cell ? cell.mean : NaN };
  }).filter((p) => isFinite(p.y));
  const series: Extract<ChartSpec, { kind: 'line' }>['series'] = [{ label: factor.name, points }];
  if (model) {
    const fitted = lv.map((level, index) => {
      const cell = cells.find((c) => c.keys[0] === level);
      const values = (cell?.rows ?? []).map((row) => model.fitted[row]).filter((value) => Number.isFinite(value));
      const fittedMean = values.length ? values.reduce((a, v) => a + v, 0) / values.length : NaN;
      return { x: index, y: fittedMean };
    }).filter((p) => isFinite(p.y));
    if (fitted.length) series.push({ label: t(lang, 'chart.fittedMean'), points: fitted, color: 1, dash: '6 3' });
    if (model.showCi && model.dfe > 0 && Number.isFinite(model.mse) && model.mse > 0) {
      const tCrit = tInv(0.975, model.dfe);
      const lo: { x: number; y: number }[] = [];
      const hi: { x: number; y: number }[] = [];
      points.forEach((point) => {
        const cell = cells.find((c) => c.keys[0] === lv[point.x]);
        const n = cell?.n ?? 0;
        if (n <= 0) return;
        const half = tCrit * Math.sqrt(model.mse / n);
        lo.push({ x: point.x, y: point.y - half });
        hi.push({ x: point.x, y: point.y + half });
      });
      if (lo.length) {
        series.push({ label: t(lang, 'chart.ciLow'), points: lo, color: 2, dash: '2 3', showMarkers: false });
        series.push({ label: t(lang, 'chart.ciHigh'), points: hi, color: 2, dash: '2 3', showMarkers: false });
      }
    }
  }
  return {
    title,
    chart: {
      kind: 'line',
      series,
      xLabels: lv,
      yLabel: t(lang, 'res.mean'),
      refLines: isFinite(grand) ? [{ y: grand }] : undefined,
      height: 220,
    },
  };
}

/** Pareto, normal and half-normal plots of the fitted effects (WO-3F-07). */
function effectCharts(
  effects: { term: string; effect: number; t: number }[],
  options: { dfe: number; lenthMe?: number; titles?: { pareto?: string; normal?: string; half?: string } },
  lang: Lang,
): { title: string; chart: ChartSpec }[] {
  const usable = effects.filter((entry) => Number.isFinite(entry.effect));
  if (!usable.length) return [];
  const tCrit = options.dfe > 0 ? tInv(0.975, options.dfe) : NaN;
  const lenthAxis = !Number.isFinite(tCrit) && options.lenthMe != null && Number.isFinite(options.lenthMe);
  const paretoItems = (lenthAxis
    ? usable.map((entry) => ({ label: entry.term, value: Math.abs(entry.effect) }))
    : effects.filter((entry) => Number.isFinite(entry.t)).map((entry) => ({ label: entry.term, value: Math.abs(entry.t) })))
    .sort((a, b) => b.value - a.value);
  const reference = lenthAxis
    ? { y: options.lenthMe!, label: `Lenth ME ${fmt(options.lenthMe!, 2)}` }
    : Number.isFinite(tCrit) ? { y: tCrit, label: `t ${fmt(tCrit, 2)}` } : undefined;
  const m = usable.length;
  const positions = usable
    .map((entry) => entry.effect)
    .sort((a, b) => a - b)
    .map((value, index) => ({ x: value, y: normalInv(0.5 + 0.5 * ((index + 1 - 0.375) / (m + 0.25))) }));
  const meanX = mean(positions.map((point) => point.x));
  const meanY = mean(positions.map((point) => point.y));
  const sxx = positions.reduce((sum, point) => sum + (point.x - meanX) ** 2, 0);
  const sxy = positions.reduce((sum, point) => sum + (point.x - meanX) * (point.y - meanY), 0);
  const slope = sxx > 0 ? sxy / sxx : 0;
  const intercept = meanY - slope * meanX;
  const halfNormal = usable.map((entry) => Math.abs(entry.effect)).sort((a, b) => a - b);
  return [
    {
      title: options.titles?.pareto ?? '@chart.paretoEffects',
      chart: {
        kind: 'bar',
        items: paretoItems,
        yLabel: lenthAxis ? '|Effect|' : '|t|',
        refLine: reference,
        decimals: 2,
        height: 240,
        ...(lenthAxis ? { subtitle: t(lang, 'chart.lenthParetoNote') } : {}),
      },
    },
    {
      title: options.titles?.normal ?? '@chart.normalEffects',
      chart: {
        kind: 'probplot',
        points: positions,
        fit: { intercept, slope },
        xLabel: t(lang, 'res.effect'),
        yLabel: t(lang, 'res.percent'),
        yTicks: [10, 30, 50, 70, 90].map((p) => ({ v: normalInv(0.5 + 0.5 * p / 100), label: String(p) })),
        height: 240,
      },
    },
    {
      title: options.titles?.half ?? '@chart.halfNormal',
      chart: {
        kind: 'probplot',
        points: halfNormal.map((value, index) => ({ x: value, y: normalInv(0.5 + 0.5 * ((index + 1 - 0.375) / (halfNormal.length + 0.25))) })),
        fit: { intercept: 0, slope: 0 },
        xLabel: '|Effect|',
        yLabel: t(lang, 'res.percent'),
        yTicks: [10, 30, 50, 70, 90].map((p) => ({ v: normalInv(0.5 + 0.5 * p / 100), label: String(p) })),
        height: 240,
      },
    },
  ];
}

function interactionChart(a: ModelFactor, b: ModelFactor, y: (number | null)[], levels: Record<string, string[]>, lang: Lang): { title: string; chart: ChartSpec } {  const aLevels = levelsOf(a, levels);
  const bLevels = levelsOf(b, levels);
  const cells = cellMeans(y, [a, b]);
  const series = bLevels.map((bLevel, index) => ({
    label: bLevel,
    color: index,
    points: aLevels.map((aLevel, ai) => {
      const cell = cells.find((c) => c.keys[0] === aLevel && c.keys[1] === bLevel);
      return { x: ai, y: cell ? cell.mean : NaN };
    }).filter((p) => isFinite(p.y)),
  })).filter((s) => s.points.length);
  return {
    title: `${a.name} × ${b.name}`,
    chart: { kind: 'line', series, xLabels: aLevels, xLabel: a.name, yLabel: t(lang, 'res.mean'), height: 220 },
  };
}

function formatGlm(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang, values } = ctx;
  const raw = res.values as unknown as GlmRaw;
  const glm = raw.glm;
  const pooling = raw.pooling;
  const saturated = raw.saturated;
  const comparison = raw.comparison;
  const formula = raw.formula;
  const response = raw.response;
  const factors = raw.factors;
  const yValues = raw.yValues;
  const model = raw.selection;
  const anovaRows: (string | number)[][] = glm.terms.map((term) => [
    term.name,
    fmtInt(term.df),
    fmt(term.ssSeq),
    fmt(term.ssAdj),
    Number.isFinite(term.msAdj) ? fmt(term.msAdj) : '—',
    Number.isFinite(term.f) ? fmt(term.f) : '—',
    Number.isFinite(term.p) ? fmtP(term.p) : '—',
  ]);
  anovaRows.push([t(lang, '@th.error'), fmtInt(glm.dfe), fmt(glm.sse), fmt(glm.sse), fmt(glm.mse), '—', '—']);
  anovaRows.push([t(lang, '@th.total'), fmtInt(glm.dfe + glm.rank - 1), fmt(glm.ssTotal), '—', '—', '—', '—']);
  const coefRows = glm.labels.map((label, i) => [
    label,
    fmt(glm.beta[i], 5),
    Number.isFinite(glm.se[i]) ? fmt(glm.se[i], 5) : '—',
    Number.isFinite(glm.t[i]) ? fmt(glm.t[i], 3) : '—',
    Number.isFinite(glm.p[i]) ? fmtP(glm.p[i]) : '—',
  ]);
  const grand = mean(clean(yValues));
  const charts: { title: string; chart: ChartSpec }[] = factors.map((factor) => mainEffectChart(factor, yValues, glm.design.levels, grand, factor.name, lang));
  if (bool(values.interactions, true)) {
    for (let i = 0; i < factors.length; i += 1) {
      for (let j = i + 1; j < factors.length; j += 1) charts.push(interactionChart(factors[i], factors[j], yValues, glm.design.levels, lang));
    }
  }
  const blocks: Block[] = [
    {
      type: 'text',
      lines: [
        t(lang, 'res.glmInfo', { response: response.name || response.id, factors: factors.map((f) => f.name).join(', '), n: glm.n }),
        t(lang, 'res.glmTypeNote'),
        glm.aliased.length ? t(lang, 'res.glmAliased', { terms: glm.aliased.join(', ') }) : '',
        glm.aliased.length ? t(lang, 'res.glmAliasedNote') : '',
      ].filter(Boolean),
    },
    {
      type: 'table',
      title: tableTitle('res.anovaTable'),
      headers: ['@th.source', '@th.df', '@th.ssTypeI', '@th.ssTypeIII', '@th.ms', '@th.f', '@th.p'],
      rows: anovaRows,
      align: ['l', 'r', 'r', 'r', 'r', 'r', 'r'],
    },
    {
      type: 'table',
      title: tableTitle('res.modelSummary'),
      headers: ['@th.statistic', '@th.value'],
      rows: [
        ['S', fmt(glm.s)],
        ['R²', `${(glm.r2 * 100).toFixed(2)}%`],
        ['R²(adj)', `${(glm.r2adj * 100).toFixed(2)}%`],
        ['N', fmtInt(glm.n)],
      ],
      align: ['l', 'r'],
    },
    {
      type: 'table',
      title: tableTitle('res.coefficients'),
      headers: ['@th.term', '@th.coef', '@th.seCoef', '@th.t', '@th.p'],
      rows: coefRows,
      align: ['l', 'r', 'r', 'r', 'r'],
      caption: t(lang, 'res.glmCodingNote'),
    },
    ...modelControlBlocks(lang, {
      pooling: model.pooledNames.length ? pooling : undefined,
      saturated,
      ...(comparison ? { comparison: comparison.comparison, formula } : {}),
    }, model.hierarchy, model.mode, model.catalog),
    { type: 'chartgrid', charts },
  ];
  return { subtitle: `${response.name} · ${factors.map((f) => f.name).join(' × ')}`, blocks, ...carryOver(res) };
}

/* ── P2: DOE ──────────────────────────────────────────────────────────── */

function designTable(runs: { std: number; run: number; ptType: string; levels: number[] }[], names: string[]): Block {
  // Shown in RUN order, matching the worksheet the design was written to.
  const ordered = [...runs].sort((a, b) => a.run - b.run);
  return {
    type: 'table',
    title: tableTitle('res.designMatrix'),
    headers: ['StdOrder', 'RunOrder', 'PtType', ...names],
    rows: ordered.map((run) => [fmtInt(run.std), fmtInt(run.run), run.ptType, ...run.levels.map((v) => fmt(v, 2))]),
    align: ['r', 'r', 'l', ...names.map(() => ('r' as const))],
  };
}

function formatDoeCreate(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as DoeCreateRaw;
  const runs = raw.runs;
  const names = raw.names;
  const k = raw.k;
  const centers = raw.centers;
  const replicates = raw.replicates;
  const randomize = raw.randomize;
  return {
    subtitle: t(lang, 'res.doeTitle', { k: fmtInt(k), runs: fmtInt(runs.length) }),
    blocks: [
      {
        type: 'text',
        lines: [
          t(lang, 'res.doeInfo', { k: fmtInt(k), runs: fmtInt(runs.length), centers: fmtInt(centers), rep: fmtInt(replicates) }),
          t(lang, 'res.randomize', { v: randomize ? t(lang, 'yes') : t(lang, 'no') }),
        ],
      },
      designTable(runs, names),
    ],
    ...carryOver(res),
  };
}


function formatDoeAnalyze(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as DoeAnalyzeRaw;
  const analysis = raw.analysis;
  const glm = analysis.glm;
  const response = raw.response;
  const factors = raw.factors;
  const yValues = raw.yValues;
  const model = raw.selection;
  const order = raw.order;
  const comparison = raw.comparison;
  const formula = raw.formula;
  const effectRows = analysis.effects.map((e) => [
    e.term,
    Number.isFinite(e.effect) ? fmt(e.effect, 4) : '—',
    fmt(e.coef, 4),
    Number.isFinite(e.se) ? fmt(e.se, 4) : '—',
    Number.isFinite(e.t) ? fmt(e.t, 3) : '—',
    Number.isFinite(e.p) ? fmtP(e.p) : '—',
  ]);
  const anovaRows: (string | number)[][] = glm.terms.map((term) => [
    term.name,
    fmtInt(term.df),
    fmt(term.ssSeq),
    fmt(term.ssAdj),
    Number.isFinite(term.msAdj) ? fmt(term.msAdj) : '—',
    Number.isFinite(term.f) ? fmt(term.f) : '—',
    Number.isFinite(term.p) ? fmtP(term.p) : '—',
  ]);
  anovaRows.push([t(lang, '@th.error'), fmtInt(glm.dfe), fmt(glm.sse), fmt(glm.sse), fmt(glm.mse), '—', '—']);
  anovaRows.push([t(lang, '@th.total'), fmtInt(glm.dfe + glm.rank - 1), fmt(glm.ssTotal), '—', '—', '—', '—']);
  const lenthMe = analysis.saturated?.lenth.available ? analysis.saturated.lenth.result?.me : undefined;
  const grand = mean(clean(yValues));
  const effectModel: EffectChartModel = { fitted: glm.fitted, mse: glm.mse, dfe: glm.dfe, showCi: raw.showCi };
  const charts: { title: string; chart: ChartSpec }[] = [
    ...effectCharts(analysis.effects, { dfe: glm.dfe, lenthMe }, lang),
    ...factors.map((factor) => mainEffectChart(factor, yValues, glm.design.levels, grand, factor.name, lang, effectModel)),
  ];
  for (let i = 0; i < factors.length; i += 1) {
    for (let j = i + 1; j < factors.length; j += 1) charts.push(interactionChart(factors[i], factors[j], yValues, glm.design.levels, lang));
  }
  // Effects before pooling, drawn the same way, so the reader can see what the
  // reduced model changed instead of having to imagine the original fit.
  let beforePooling: { title: string; chart: ChartSpec }[] = [];
  if (raw.beforePooling) {
    const full = raw.beforePooling;
    const fullLenth = full.saturated?.lenth.available ? full.saturated.lenth.result?.me : undefined;
    beforePooling = effectCharts(full.effects, {
      dfe: full.glm.dfe,
      lenthMe: fullLenth,
      titles: { pareto: '@chart.paretoBeforePooling', normal: '@chart.normalBeforePooling', half: '@chart.halfNormalBeforePooling' },
    }, lang);
  }
  return {
    subtitle: `${response.name} · 2^${factors.length}`,
    ...carryOver(res),
    blocks: [
      { type: 'text', lines: [t(lang, 'res.doeAnalysisInfo', { response: response.name || response.id, order, n: glm.n }), t(lang, 'res.effectNote')] },
      { type: 'table', title: tableTitle('res.effectsTable'), headers: ['@th.term', '@th.effect', '@th.coef', '@th.seCoef', '@th.t', '@th.p'], rows: effectRows, align: ['l', 'r', 'r', 'r', 'r', 'r'] },
      { type: 'table', title: tableTitle('res.anovaTable'), headers: ['@th.source', '@th.df', '@th.ssTypeI', '@th.ssTypeIII', '@th.ms', '@th.f', '@th.p'], rows: anovaRows, align: ['l', 'r', 'r', 'r', 'r', 'r', 'r'] },
      {
        type: 'table',
        title: tableTitle('res.modelSummary'),
        headers: ['@th.statistic', '@th.value'],
        rows: [['S', fmt(glm.s)], ['R²', `${(glm.r2 * 100).toFixed(2)}%`], ['R²(adj)', `${(glm.r2adj * 100).toFixed(2)}%`], ['N', fmtInt(glm.n)]],
        align: ['l', 'r'],
      },
      ...modelControlBlocks(lang, {
        ...analysis,
        ...(comparison ? { comparison: comparison.comparison, formula } : {}),
      }, model.hierarchy, model.mode, model.catalog),
      ...(beforePooling.length ? [{ type: 'chartgrid' as const, charts: beforePooling, caption: t(lang, 'res.chartsBeforePooling') }] : []),
      { type: 'chartgrid', charts },
    ],
  };
}

function formatRsmCreate(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as RsmCreateRaw;
  const kind = raw.kind;
  const centers = raw.centers;
  const randomize = raw.randomize;
  const runs = raw.runs;
  const names = raw.names;
  return {
    subtitle: t(lang, 'res.rsmTitle', { kind, runs: fmtInt(runs.length) }),
    blocks: [
      {
        type: 'text',
        lines: [
          t(lang, 'res.rsmInfo', { kind, runs: fmtInt(runs.length), centers: fmtInt(centers) }),
          t(lang, 'res.randomize', { v: randomize ? t(lang, 'yes') : t(lang, 'no') }),
        ],
      },
      designTable(runs, names),
    ],
    ...carryOver(res),
  };
}


function formatRsmAnalyze(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as RsmAnalyzeRaw;
  const analysis = raw.analysis;
  const glm = analysis.glm;
  const response = raw.response;
  const factors = raw.factors;
  const selection = raw.selection;
  const comparison = raw.comparison;
  const formula = raw.formula;
  const modelF = isFinite(glm.mse) && glm.mse > 0 ? (glm.ssModel / Math.max(1, glm.dfModel)) / glm.mse : NaN;
  const modelP = isFinite(modelF) ? fmtP(1 - fCdf(modelF, glm.dfModel, glm.dfe)) : '—';
  const anovaRows: (string | number)[][] = [
    [t(lang, 'res.model'), fmtInt(glm.dfModel), fmt(glm.ssModel), fmt(glm.ssModel), fmt(glm.ssModel / Math.max(1, glm.dfModel)), isFinite(modelF) ? fmt(modelF) : '—', modelP],
    [t(lang, 'res.linear'), fmtInt(analysis.linear.df), fmt(analysis.linear.ss), fmt(analysis.linear.ss), '—', '—', '—'],
    [t(lang, 'res.square'), fmtInt(analysis.square.df), fmt(analysis.square.ss), fmt(analysis.square.ss), '—', '—', '—'],
    [t(lang, 'res.interactionTerm'), fmtInt(analysis.interaction.df), fmt(analysis.interaction.ss), fmt(analysis.interaction.ss), '—', '—', '—'],
    [t(lang, '@th.error'), fmtInt(glm.dfe), fmt(glm.sse), fmt(glm.sse), fmt(glm.mse), '—', '—'],
    [t(lang, 'res.total'), fmtInt(glm.dfe + glm.rank - 1), fmt(glm.ssTotal), '—', '—', '—', '—'],
  ];
  if (analysis.pureError) {
    anovaRows.splice(5, 0, [
      t(lang, 'res.lackOfFit'),
      fmtInt(analysis.lackOfFit?.df ?? 0),
      fmt(analysis.lackOfFit?.ss ?? 0),
      fmt(analysis.lackOfFit?.ss ?? 0),
      fmt(analysis.lackOfFit?.ms ?? 0),
      Number.isFinite(analysis.lackOfFit?.f ?? NaN) ? fmt(analysis.lackOfFit?.f ?? 0) : '—',
      Number.isFinite(analysis.lackOfFit?.p ?? NaN) ? fmtP(analysis.lackOfFit?.p ?? 0) : '—',
    ]);
    anovaRows.splice(6, 0, [t(lang, 'res.pureError'), fmtInt(analysis.pureError.df), fmt(analysis.pureError.ss), fmt(analysis.pureError.ss), fmt(analysis.pureError.ms), '—', '—']);
  }
  const coefRows = glm.labels.map((label, i) => [
    label,
    fmt(glm.beta[i], 5),
    Number.isFinite(glm.se[i]) ? fmt(glm.se[i], 5) : t(lang, 'res.aliased'),
    Number.isFinite(glm.t[i]) ? fmt(glm.t[i], 3) : '—',
    Number.isFinite(glm.p[i]) ? fmtP(glm.p[i]) : '—',
  ]);
  // The contour view carries the fitted model so the Phase 2 drawer can change
  // the factor pair, holdings and units without refitting, and it starts at the
  // measured default resolution (101 × 101) with filled bands plus iso-lines.
  const model = raw.model;
  const surface = raw.surface;
  const blocks: Block[] = [
    {
      type: 'text',
      lines: [
        t(lang, 'res.rsmInfo', { response: response.name || response.id, factors: factors.map((f) => f.name).join(', '), n: glm.n }),
        t(lang, 'res.rsmModelNote'),
        ...(glm.aliased.length ? [t(lang, 'res.aliasNote', { terms: glm.aliased.join(', ') })] : []),
      ],
    },
    { type: 'table', title: tableTitle('res.anovaTable'), headers: ['@th.source', '@th.df', '@th.ssTypeI', '@th.ssTypeIII', '@th.ms', '@th.f', '@th.p'], rows: anovaRows, align: ['l', 'r', 'r', 'r', 'r', 'r', 'r'] },
    {
      type: 'table',
      title: tableTitle('res.modelSummary'),
      headers: ['@th.statistic', '@th.value'],
      rows: [['S', fmt(glm.s)], ['R²', `${(glm.r2 * 100).toFixed(2)}%`], ['R²(adj)', `${(glm.r2adj * 100).toFixed(2)}%`], ['N', fmtInt(glm.n)]],
      align: ['l', 'r'],
    },
    { type: 'table', title: tableTitle('res.coefficients'), headers: ['@th.term', '@th.coef', '@th.seCoef', '@th.t', '@th.p'], rows: coefRows, align: ['l', 'r', 'r', 'r', 'r'] },
    {
      type: 'table',
      title: tableTitle('res.stationary'),
      headers: ['@th.parameter', '@th.value'],
      rows: analysis.stationary
        ? ([
          ...analysis.stationary.point.map((v, i) => [factors[i].name, fmt(v, 4)] as (string | number)[]),
          [t(lang, 'res.predictedResponse'), fmt(analysis.stationary.response, 4)],
          [t(lang, 'res.stationaryKind'), t(lang, `res.stationary_${analysis.stationary.kind}`)],
          [t(lang, 'res.eigenvalues'), analysis.stationary.eigenvalues.map((v) => fmt(v, 4)).join(', ')],
          ...(analysis.stationary.outsideRegion
            ? [[t(lang, 'res.stationaryOutside'), t(lang, 'res.stationaryOutsideValue', { x: fmt(analysis.stationary.maxAbs, 3) })] as (string | number)[]]
            : []),
        ] as (string | number)[][])
        : [[t(lang, 'res.stationaryKind'), t(lang, 'res.stationaryNone')]],
      align: ['l', 'r'],
      caption: analysis.stationary?.outsideRegion ? t(lang, 'res.stationaryOutsideWarn') : t(lang, 'res.stationaryNote'),
    },
    ...modelControlBlocks(lang, {
      ...analysis,
      ...(comparison ? { comparison: comparison.comparison, formula } : {}),
    }, selection.hierarchy, selection.mode, selection.catalog),
    {
      type: 'chart',
      chart: {
        kind: 'contour',
        xs: surface.grid.xs,
        ys: surface.grid.ys,
        z: surface.grid.z,
        xLabel: factors[0].name,
        yLabel: factors[1].name,
        points: surface.points,
        xRange: surface.xRange,
        yRange: surface.yRange,
        rsmModel: model,
        config: {
          contour: {
            resolution: 'standard',
            renderMode: 'filled-lines',
            colormap: 'sigrun-classic',
            levelCount: 10,
            showPoints: true,
            colorbarMode: 'discrete',
            colorbarPosition: 'right',
          },
        },
        height: 300,
      },
      caption: t(lang, 'res.contourNote'),
    },
  ];
  return {
    subtitle: `${response.name} · RSM`,
    blocks,
    ...carryOver(res),
  };
}

/* ── P2: power and sample size ────────────────────────────────────────── */

function formatPower(ctx: RunContext, res: RawAnalysisResult): RunResult {
  const { lang } = ctx;
  const raw = res.values as unknown as PowerRaw;
  const method = raw.method;
  const spec = raw.spec;
  const solution = raw.solution;
  const curve = raw.curve;
  const targetPower = raw.targetPower;
  const alpha = spec.alpha;
  const isProp = method === 'oneProp' || method === 'twoProp';
  const p1 = raw.p1;
  const difference = solution.difference;
  const rows: (string | number)[][] = [
    [fmtInt(solution.n), `${(solution.power * 100).toFixed(2)}%`, fmt(difference, 4), `${Number((solution.alpha * 100).toFixed(5))}%`],
  ];
  const notes: string[] = [t(lang, 'res.powerMethod', { method: t(lang, `power.${method}`) })];
  if (isProp) {
    notes.push(t(lang, 'res.powerPropApprox'));
    const comparison = p1 + difference;
    notes.push(t(lang, 'res.powerProportions', { p1: fmt(p1, 3), p2: fmt(comparison, 3) }));
  }
  if (solution.power < alpha + 1e-12 && spec.solveFor === 'power') notes.push(t(lang, 'res.powerBelowAlpha'));
  if (solution.oppositeDifference !== undefined && spec.solveFor === 'difference') {
    // p₀ away from 0.5 leaves the two directions of a two-sided test unequal:
    // the table shows the smaller |d|, and the other direction's threshold is here.
    const opposite = p1 + solution.oppositeDifference;
    notes.push(t(lang, 'res.powerOppositeDifference', {
      difference: `${solution.oppositeDifference > 0 ? '+' : ''}${fmt(solution.oppositeDifference, 4)}`,
      p: fmt(opposite, 3),
      power: `${(solution.power * 100).toFixed(1)}%`,
    }));
  }
  if (method === 'anova') notes.push(t(lang, 'res.powerAnovaAssumption', { groups: spec.groups ?? 2 }));
  if (method === 'twoT') notes.push(t(lang, 'res.powerTwoSampleNote'));
  if (method === 'paired') notes.push(t(lang, 'res.powerPairedNote'));
  if (spec.solveFor === 'n') notes.push(t(lang, 'res.powerSolvedN'));
  if (spec.solveFor === 'power') notes.push(t(lang, 'res.powerSolvedPower'));
  if (spec.solveFor === 'difference') notes.push(t(lang, 'res.powerSolvedDifference'));
  return {
    subtitle: t(lang, `power.${method}`),
    blocks: [
      { type: 'text', lines: notes },
      {
        type: 'table',
        title: tableTitle('res.powerTable'),
        headers: ['@th.n', '@th.power', '@th.difference', '@th.alpha'],
        rows,
        align: ['r', 'r', 'r', 'r'],
      },
      {
        type: 'chart',
        chart: {
          kind: 'line',
          series: [{ label: t(lang, '@th.power'), points: curve.map((p) => ({ x: p.n, y: p.power })) }],
          xLabel: t(lang, 'res.sampleSizeAxis'),
          yLabel: t(lang, '@th.power'),
          refLines: [{ y: targetPower, label: `${(targetPower * 100).toFixed(0)}%` }],
          markers: spec.solveFor === 'n' ? [{ x: solution.n, y: solution.power, label: `n ${solution.n}` }] : undefined,
          height: 250,
        },
      },
    ],
    ...carryOver(res),
  };
}


/* ── registry ─────────────────────────────────────────────────────────── */

const confidenceSlot: SlotDef = { key: 'confidence', label: 'slot.confidence', kind: 'num', group: 'options', defaultValue: 95, min: 50, max: 99.99, step: 0.1 };
const altSlot: SlotDef = {
  key: 'alternative',
  label: 'slot.alternative',
  kind: 'select',
  group: 'options',
  defaultValue: 'two-sided',
  options: [
    { value: 'two-sided', label: 'alt.two-sided' },
    { value: 'less', label: 'alt.less' },
    { value: 'greater', label: 'alt.greater' },
  ],
};

export const ANALYSES: AnalysisDef[] = [
  {
    id: 'desc',
    titleKey: 'an.desc',
    slots: [
      { key: 'variables', label: 'slot.variables', kind: 'vars', required: true },
      { key: 'by', label: 'slot.by', kind: 'vars' },
    ],
    run: (ctx) => guiRun('desc', ctx),
  },
  {
    id: 'normality',
    titleKey: 'an.normality',
    slots: [{ key: 'variable', label: 'slot.variable', kind: 'col', required: true }],
    run: (ctx) => guiRun('normality', ctx),
  },
  {
    id: 't1',
    titleKey: 'an.t1',
    slots: [
      { key: 'variable', label: 'slot.variable', kind: 'col', required: true },
      { key: 'hypMean', label: 'slot.hypMean', kind: 'num', defaultValue: 0 },
      confidenceSlot,
      altSlot,
      { key: 'chart', label: 'opt.normalCurve', kind: 'check', group: 'graphs', defaultValue: true },
    ],
    run: (ctx) => guiRun('t1', ctx),
  },
  {
    id: 't2',
    titleKey: 'an.t2',
    slots: [
      { key: 'sample1', label: 'slot.variable', kind: 'col', required: true },
      { key: 'sample2', label: 'slot.column2', kind: 'col', required: true },
      confidenceSlot,
      altSlot,
      { key: 'welch', label: 'opt.welch', kind: 'check', group: 'options', defaultValue: true },
      { key: 'chart', label: 'opt.boxplot', kind: 'check', group: 'graphs', defaultValue: true },
    ],
    run: (ctx) => guiRun('t2', ctx),
  },
  {
    id: 'paired',
    titleKey: 'an.paired',
    slots: [
      { key: 'first', label: 'slot.variable', kind: 'col', required: true },
      { key: 'second', label: 'slot.column2', kind: 'col', required: true },
      { key: 'testDiff', label: 'slot.testDiff', kind: 'num', group: 'options', defaultValue: 0 },
      confidenceSlot,
      altSlot,
      { key: 'chart', label: 'opt.normalCurve', kind: 'check', group: 'graphs', defaultValue: true },
    ],
    run: (ctx) => guiRun('paired', ctx),
  },
  {
    id: 'anova',
    titleKey: 'an.anova',
    slots: [
      { key: 'response', label: 'slot.response', kind: 'col', required: true },
      { key: 'factor', label: 'slot.variable', kind: 'col', required: true },
      confidenceSlot,
    ],
    run: (ctx) => guiRun('anova', ctx),
  },
  {
    id: 'regression',
    titleKey: 'an.regression',
    slots: [
      { key: 'response', label: 'slot.response', kind: 'col', required: true },
      { key: 'predictors', label: 'slot.predictors', kind: 'vars', required: true },
      { key: 'fourInOne', label: 'opt.fourInOne', kind: 'check', group: 'graphs', defaultValue: true },
    ],
    run: (ctx) => guiRun('regression', ctx),
  },
  {
    id: 'polyreg',
    titleKey: 'an.polyreg',
    slots: [
      { key: 'response', label: 'slot.response', kind: 'col', required: true },
      { key: 'predictors', label: 'slot.predictors', kind: 'vars', required: true },
      { key: 'degree', label: 'slot.degree', kind: 'num', group: 'options', defaultValue: 2, min: 2, max: 3, step: 1 },
      { key: 'fourInOne', label: 'opt.fourInOne', kind: 'check', group: 'graphs', defaultValue: true },
    ],
    run: (ctx) => guiRun('polyreg', ctx),
  },
  {
    id: 'imr',
    titleKey: 'an.imr',
    slots: [{ key: 'variable', label: 'slot.variable', kind: 'col', required: true }],
    run: (ctx) => guiRun('imr', ctx),
  },
  {
    id: 'xbarr',
    titleKey: 'an.xbarr',
    slots: [
      { key: 'variable', label: 'slot.variable', kind: 'col', required: true },
      { key: 'subgroup', label: 'slot.subgroup', kind: 'num', group: 'options', defaultValue: 5, min: 2, max: 10, step: 1 },
    ],
    run: (ctx) => guiRun('xbarr', ctx),
  },
  {
    id: 'pchart',
    titleKey: 'an.pchart',
    slots: [
      { key: 'defects', label: 'slot.defects', kind: 'col', required: true },
      { key: 'sizes', label: 'slot.sampleSize', kind: 'col' },
      { key: 'sampleSize', label: 'slot.subgroup', kind: 'num', group: 'options', defaultValue: 100, min: 1, step: 1 },
    ],
    run: (ctx) => guiRun('pchart', ctx),
  },
  {
    id: 'capability',
    titleKey: 'an.capability',
    slots: [
      { key: 'variable', label: 'slot.variable', kind: 'col', required: true },
      { key: 'lsl', label: 'slot.lsl', kind: 'text', group: 'options', defaultValue: '' },
      { key: 'usl', label: 'slot.usl', kind: 'text', group: 'options', defaultValue: '' },
      { key: 'target', label: 'slot.target', kind: 'text', group: 'options', defaultValue: '' },
      {
        key: 'sigmaMethod',
        label: 'slot.sigmaMethod',
        kind: 'select',
        group: 'options',
        defaultValue: 'z_bench_shift',
        options: [
          { value: 'z_bench_shift', label: 'sigma.zBenchShift' },
          { value: 'z_bench', label: 'sigma.zBench' },
          { value: 'cpk_shift', label: 'sigma.cpkShift' },
        ],
      },
      { key: 'subgroup', label: 'slot.subgroup', kind: 'num', group: 'options', defaultValue: 1, min: 1, max: 10, step: 1 },
    ],
    run: (ctx) => guiRun('capability', ctx),
  },
  {
    id: 'pareto',
    titleKey: 'an.pareto',
    slots: [{ key: 'category', label: 'slot.variable', kind: 'col', required: true }],
    run: (ctx) => guiRun('pareto', ctx),
  },
  {
    id: 'histogram',
    titleKey: 'an.histogram',
    slots: [
      { key: 'variable', label: 'slot.variable', kind: 'col', required: true },
      { key: 'bins', label: 'slot.bins', kind: 'num', group: 'options', defaultValue: 0, min: 0, max: 50, step: 1 },
      { key: 'lsl', label: 'slot.lsl', kind: 'text', group: 'options', defaultValue: '' },
      { key: 'usl', label: 'slot.usl', kind: 'text', group: 'options', defaultValue: '' },
      { key: 'target', label: 'slot.target', kind: 'text', group: 'options', defaultValue: '' },
      { key: 'normal', label: 'opt.normalCurve', kind: 'check', group: 'graphs', defaultValue: true },
    ],
    run: (ctx) => guiRun('histogram', ctx),
  },
  {
    id: 'boxplot',
    titleKey: 'an.boxplot',
    slots: [
      { key: 'variables', label: 'slot.variables', kind: 'vars', required: true },
      { key: 'by', label: 'slot.by', kind: 'vars' },
    ],
    run: (ctx) => guiRun('boxplot', ctx),
  },
  {
    id: 'scatter',
    titleKey: 'an.scatter',
    slots: [
      { key: 'y', label: 'slot.yVars', kind: 'vars', required: true },
      { key: 'x', label: 'slot.xVars', kind: 'vars', required: true },
      {
        key: 'mode',
        label: 'slot.scatterMode',
        kind: 'select',
        options: [
          { value: 'each', label: 'opt.scatterEach' },
          { value: 'pairs', label: 'opt.scatterPairs' },
        ],
        defaultValue: 'each',
      },
      { key: 'by', label: 'slot.by', kind: 'vars' },
      {
        key: 'layout',
        label: 'slot.scatterLayout',
        kind: 'select',
        group: 'graphs',
        options: [
          { value: 'individual', label: 'opt.scatterIndividual' },
          { value: 'panel', label: 'opt.scatterPanel' },
          { value: 'overlay', label: 'opt.scatterOverlay' },
        ],
        defaultValue: 'individual',
      },
      { key: 'commonX', label: 'opt.commonX', kind: 'check', group: 'graphs', defaultValue: false },
      { key: 'commonY', label: 'opt.commonY', kind: 'check', group: 'graphs', defaultValue: false },
      { key: 'fit', label: 'opt.fitLine', kind: 'check', group: 'graphs', defaultValue: true },
      { key: 'stats', label: 'opt.scatterStats', kind: 'check', group: 'graphs', defaultValue: true },
    ],
    run: (ctx) => guiRun('scatter', ctx),
  },
  {
    id: 'timeseries',
    titleKey: 'an.timeseries',
    slots: [
      { key: 'variable', label: 'slot.variable', kind: 'col', required: true },
      { key: 'lsl', label: 'slot.lsl', kind: 'text', group: 'options', defaultValue: '' },
      { key: 'usl', label: 'slot.usl', kind: 'text', group: 'options', defaultValue: '' },
      { key: 'target', label: 'slot.target', kind: 'text', group: 'options', defaultValue: '' },
    ],
    run: (ctx) => guiRun('timeseries', ctx),
  },
  {
    id: 'calculator',
    titleKey: 'an.calculator',
    slots: [
      { key: 'formula', label: 'slot.formula', kind: 'text', required: true, defaultValue: 'C1 * 2 + 1' },
      { key: 'storeIn', label: 'slot.storeIn', kind: 'text', defaultValue: 'Result' },
    ],
    run: (ctx) => guiRun('calculator', ctx),
  },
  {
    id: 'random',
    titleKey: 'an.random',
    slots: [
      {
        key: 'distribution',
        label: 'slot.distribution',
        kind: 'select',
        defaultValue: 'normal',
        options: [
          { value: 'normal', label: 'rand.normal' },
          { value: 'uniform', label: 'rand.uniform' },
          { value: 'integer', label: 'rand.integer' },
        ],
      },
      { key: 'count', label: 'slot.count', kind: 'num', defaultValue: 30, min: 1, max: 5000, step: 1 },
      { key: 'mean', label: 'slot.mean', kind: 'num', group: 'options', defaultValue: 0 },
      { key: 'sd', label: 'slot.sd', kind: 'num', group: 'options', defaultValue: 1, min: 0 },
      { key: 'min', label: 'slot.min', kind: 'num', group: 'options', defaultValue: 0 },
      { key: 'max', label: 'slot.max', kind: 'num', group: 'options', defaultValue: 10 },
      { key: 'seed', label: 'slot.seed', kind: 'num', group: 'options', defaultValue: 20261121 },
      { key: 'storeIn', label: 'slot.storeIn', kind: 'text', group: 'options', defaultValue: 'Random data' },
    ],
    run: (ctx) => guiRun('random', ctx),
  },
  {
    id: 'sort',
    titleKey: 'an.sort',
    slots: [
      { key: 'column', label: 'slot.sortBy', kind: 'col', required: true },
      { key: 'descending', label: 'opt.descending', kind: 'check', group: 'options', defaultValue: false },
    ],
    run: (ctx) => guiRun('sort', ctx),
  },
  {
    id: 'standardize',
    titleKey: 'an.standardize',
    slots: [
      { key: 'column', label: 'slot.column', kind: 'col', required: true },
      { key: 'storeIn', label: 'slot.storeIn', kind: 'text', group: 'options', defaultValue: '' },
    ],
    run: (ctx) => guiRun('standardize', ctx),
  },
  {
    id: 'recode',
    titleKey: 'an.recode',
    slots: [
      { key: 'column', label: 'slot.column', kind: 'col', required: true },
      { key: 'mapping', label: 'slot.mapping', kind: 'text', defaultValue: '1=10, 2=20' },
      { key: 'fallback', label: 'slot.fallback', kind: 'text', group: 'options', defaultValue: '' },
      { key: 'storeIn', label: 'slot.storeIn', kind: 'text', group: 'options', defaultValue: '' },
    ],
    run: (ctx) => guiRun('recode', ctx),
  },

  /* ── P2 analyses ──────────────────────────────────────────────────── */
  {
    id: 'gagerr',
    titleKey: 'an.gagerr',
    slots: [
      { key: 'part', label: 'slot.part', kind: 'col', required: true },
      { key: 'operator', label: 'slot.operator', kind: 'col', required: true },
      { key: 'measurement', label: 'slot.measurement', kind: 'col', required: true },
      {
        key: 'type',
        label: 'slot.grrType',
        kind: 'select',
        group: 'options',
        defaultValue: 'crossed',
        options: [
          { value: 'crossed', label: 'grr.crossed' },
          { value: 'nested', label: 'grr.nested' },
        ],
      },
      { key: 'tolerance', label: 'slot.tolerance', kind: 'text', group: 'options', defaultValue: '' },
      { key: 'studyVar', label: 'slot.studyVar', kind: 'num', group: 'options', defaultValue: 6, min: 1, max: 12, step: 0.5 },
      { key: 'poolInteraction', label: 'opt.poolInteraction', kind: 'check', group: 'options', defaultValue: false },
      confidenceSlot,
    ],
    run: (ctx) => guiRun('gagerr', ctx),
  },
  {
    id: 'sixpack',
    titleKey: 'an.sixpack',
    slots: [
      { key: 'variable', label: 'slot.variable', kind: 'col', required: true },
      // Above 10 the Sixpack switches to Xbar-S (exact c₄ constants), so the
      // input is no longer capped at the Xbar-R table's range.
      { key: 'subgroup', label: 'slot.subgroup', kind: 'num', group: 'options', defaultValue: 1, min: 1, max: 25, step: 1 },
      { key: 'lsl', label: 'slot.lsl', kind: 'text', group: 'options', defaultValue: '' },
      { key: 'usl', label: 'slot.usl', kind: 'text', group: 'options', defaultValue: '' },
      { key: 'target', label: 'slot.target', kind: 'text', group: 'options', defaultValue: '' },
      {
        key: 'sigmaMethod',
        label: 'slot.sigmaMethod',
        kind: 'select',
        group: 'options',
        defaultValue: 'z_bench_shift',
        options: [
          { value: 'z_bench_shift', label: 'sigma.zBenchShift' },
          { value: 'z_bench', label: 'sigma.zBench' },
          { value: 'cpk_shift', label: 'sigma.cpkShift' },
        ],
      },
    ],
    run: (ctx) => guiRun('sixpack', ctx),
  },
  {
    id: 'capnonnormal',
    titleKey: 'an.capnonnormal',
    slots: [
      { key: 'variable', label: 'slot.variable', kind: 'col', required: true },
      {
        key: 'distribution',
        label: 'slot.distribution',
        kind: 'select',
        defaultValue: 'weibull',
        options: [
          { value: 'weibull', label: 'dist.weibull' },
          { value: 'lognormal', label: 'dist.lognormal' },
          { value: 'gamma', label: 'dist.gamma' },
        ],
      },
      { key: 'lsl', label: 'slot.lsl', kind: 'text', group: 'options', defaultValue: '' },
      { key: 'usl', label: 'slot.usl', kind: 'text', group: 'options', defaultValue: '' },
      { key: 'target', label: 'slot.target', kind: 'text', group: 'options', defaultValue: '' },
    ],
    run: (ctx) => guiRun('capnonnormal', ctx),
  },
  {
    id: 'xbars',
    titleKey: 'an.xbars',
    slots: [
      { key: 'variable', label: 'slot.variable', kind: 'col', required: true },
      { key: 'subgroup', label: 'slot.subgroup', kind: 'num', group: 'options', defaultValue: 5, min: 2, max: 25, step: 1 },
      { key: 'groups', label: 'slot.subgroupId', kind: 'col', group: 'options' },
    ],
    run: (ctx) => guiRun('xbars', ctx),
  },
  {
    id: 'npchart',
    titleKey: 'an.npchart',
    slots: [
      { key: 'defectives', label: 'slot.defectives', kind: 'col', required: true },
      { key: 'sampleSize', label: 'slot.subgroup', kind: 'num', defaultValue: 100, min: 1, step: 1 },
    ],
    run: (ctx) => guiRun('npchart', ctx),
  },
  {
    id: 'cchart',
    titleKey: 'an.cchart',
    slots: [{ key: 'defects', label: 'slot.defectCounts', kind: 'col', required: true }],
    run: (ctx) => guiRun('cchart', ctx),
  },
  {
    id: 'uchart',
    titleKey: 'an.uchart',
    slots: [
      { key: 'defects', label: 'slot.defectCounts', kind: 'col', required: true },
      { key: 'unitSizes', label: 'slot.unitSizes', kind: 'col' },
      { key: 'unitSize', label: 'slot.unitSize', kind: 'num', group: 'options', defaultValue: 1, min: 1, step: 1 },
    ],
    run: (ctx) => guiRun('uchart', ctx),
  },
  {
    id: 'glm',
    titleKey: 'an.glm',
    slots: [
      { key: 'response', label: 'slot.response', kind: 'col', required: true },
      { key: 'factors', label: 'slot.factors', kind: 'vars', required: true },
      { key: 'model', label: 'model.termsTitle', kind: 'model' },
      { key: 'interactions', label: 'opt.interactions', kind: 'check', group: 'options', defaultValue: true },
      confidenceSlot,
    ],
    run: (ctx) => guiRun('glm', ctx),
  },
  {
    id: 'doecreate',
    titleKey: 'an.doecreate',
    slots: [
      { key: 'factors', label: 'slot.factorCount', kind: 'num', defaultValue: 3, min: 2, max: 6, step: 1 },
      { key: 'replicates', label: 'slot.replicates', kind: 'num', defaultValue: 1, min: 1, max: 5, step: 1 },
      { key: 'centers', label: 'slot.centers', kind: 'num', group: 'options', defaultValue: 0, min: 0, max: 20, step: 1 },
      { key: 'randomize', label: 'opt.randomize', kind: 'check', group: 'options', defaultValue: true },
      { key: 'seed', label: 'slot.seed', kind: 'num', group: 'options', defaultValue: 20261122 },
    ],
    run: (ctx) => guiRun('doecreate', ctx),
  },
  {
    id: 'doeanalyze',
    titleKey: 'an.doeanalyze',
    slots: [
      { key: 'response', label: 'slot.response', kind: 'col', required: true },
      { key: 'factors', label: 'slot.factors', kind: 'vars', required: true },
      { key: 'model', label: 'model.termsTitle', kind: 'model' },
      {
        key: 'order',
        label: 'slot.modelOrder',
        kind: 'select',
        group: 'options',
        defaultValue: '2',
        options: [
          { value: '1', label: 'doe.order1' },
          { value: '2', label: 'doe.order2' },
          { value: '3', label: 'doe.order3' },
        ],
      },
      { key: 'ci', label: 'doe.mainEffectCi', kind: 'check', group: 'options', defaultValue: true },
    ],
    run: (ctx) => guiRun('doeanalyze', ctx),
  },
  {
    id: 'rsmcreate',
    titleKey: 'an.rsmcreate',
    slots: [
      {
        key: 'design',
        label: 'slot.rsmDesign',
        kind: 'select',
        defaultValue: 'ccd',
        options: [
          { value: 'ccd', label: 'doe.ccd' },
          { value: 'bbd', label: 'doe.bbd' },
        ],
      },
      { key: 'factors', label: 'slot.factorCount', kind: 'num', group: 'options', defaultValue: 2, min: 2, max: 5, step: 1 },
      { key: 'centers', label: 'slot.centers', kind: 'num', group: 'options', defaultValue: 5, min: 1, max: 20, step: 1 },
      { key: 'randomize', label: 'opt.randomize', kind: 'check', group: 'options', defaultValue: true },
      { key: 'seed', label: 'slot.seed', kind: 'num', group: 'options', defaultValue: 20261122 },
    ],
    run: (ctx) => guiRun('rsmcreate', ctx),
  },
  {
    id: 'rsmanalyze',
    titleKey: 'an.rsmanalyze',
    slots: [
      { key: 'response', label: 'slot.response', kind: 'col', required: true },
      { key: 'factors', label: 'slot.factors', kind: 'vars', required: true },
      { key: 'model', label: 'model.termsTitle', kind: 'model' },
    ],
    run: (ctx) => guiRun('rsmanalyze', ctx),
  },
  {
    id: 'weibull',
    titleKey: 'an.weibull',
    slots: [
      { key: 'time', label: 'slot.failureTime', kind: 'col', required: true },
      { key: 'censor', label: 'slot.censoring', kind: 'col' },
      {
        key: 'censorCode',
        label: 'slot.censorCode',
        kind: 'select',
        group: 'options',
        defaultValue: '1=censored',
        options: [
          { value: '1=censored', label: 'opt.censor1' },
          { value: '0=censored', label: 'opt.censor0' },
        ],
      },
      confidenceSlot,
    ],
    run: (ctx) => guiRun('weibull', ctx),
  },

  {
    id: 'power1t',
    dialogKind: 'power',
    titleKey: 'an.power1t',
    slots: [
      { key: 'solveFor', label: 'slot.solveFor', kind: 'select', defaultValue: 'n', options: [{ value: 'n', label: 'power.solveN' }, { value: 'power', label: 'power.solvePower' }, { value: 'difference', label: 'power.solveDifference' }] },
      { key: 'difference', label: 'slot.difference', kind: 'text', defaultValue: '' },
      { key: 'sd', label: 'slot.stdev', kind: 'num', defaultValue: 1, min: 0.0001, step: 0.1 },
      { key: 'n', label: 'slot.n', kind: 'text', group: 'options', defaultValue: '' },
      { key: 'power', label: 'slot.power', kind: 'text', group: 'options', defaultValue: '90' },
      { key: 'alpha', label: 'slot.alpha', kind: 'num', group: 'options', defaultValue: 5, min: 0.001, max: 50, step: 0.001 },
      altSlot,
    ],
    run: (ctx) => guiRun('power1t', ctx),
  },
  {
    id: 'power2t',
    dialogKind: 'power',
    titleKey: 'an.power2t',
    slots: [
      { key: 'solveFor', label: 'slot.solveFor', kind: 'select', defaultValue: 'n', options: [{ value: 'n', label: 'power.solveN' }, { value: 'power', label: 'power.solvePower' }, { value: 'difference', label: 'power.solveDifference' }] },
      { key: 'difference', label: 'slot.difference', kind: 'text', defaultValue: '' },
      { key: 'sd', label: 'slot.stdev', kind: 'num', defaultValue: 1, min: 0.0001, step: 0.1 },
      { key: 'n', label: 'slot.n', kind: 'text', group: 'options', defaultValue: '' },
      { key: 'power', label: 'slot.power', kind: 'text', group: 'options', defaultValue: '90' },
      { key: 'alpha', label: 'slot.alpha', kind: 'num', group: 'options', defaultValue: 5, min: 0.001, max: 50, step: 0.001 },
      altSlot,
    ],
    run: (ctx) => guiRun('power2t', ctx),
  },
  {
    id: 'powerpaired',
    dialogKind: 'power',
    titleKey: 'an.powerpaired',
    slots: [
      { key: 'solveFor', label: 'slot.solveFor', kind: 'select', defaultValue: 'n', options: [{ value: 'n', label: 'power.solveN' }, { value: 'power', label: 'power.solvePower' }, { value: 'difference', label: 'power.solveDifference' }] },
      { key: 'difference', label: 'slot.difference', kind: 'text', defaultValue: '' },
      { key: 'sd', label: 'slot.stdevDiff', kind: 'num', defaultValue: 1, min: 0.0001, step: 0.1 },
      { key: 'n', label: 'slot.n', kind: 'text', group: 'options', defaultValue: '' },
      { key: 'power', label: 'slot.power', kind: 'text', group: 'options', defaultValue: '90' },
      { key: 'alpha', label: 'slot.alpha', kind: 'num', group: 'options', defaultValue: 5, min: 0.001, max: 50, step: 0.001 },
      altSlot,
    ],
    run: (ctx) => guiRun('powerpaired', ctx),
  },
  {
    id: 'poweranova',
    dialogKind: 'power',
    titleKey: 'an.poweranova',
    slots: [
      { key: 'solveFor', label: 'slot.solveFor', kind: 'select', defaultValue: 'n', options: [{ value: 'n', label: 'power.solveN' }, { value: 'power', label: 'power.solvePower' }, { value: 'difference', label: 'power.solveDifference' }] },
      { key: 'difference', label: 'slot.maxMeanDifference', kind: 'text', defaultValue: '' },
      { key: 'sd', label: 'slot.stdev', kind: 'num', defaultValue: 1, min: 0.0001, step: 0.1 },
      { key: 'groups', label: 'slot.groups', kind: 'num', defaultValue: 3, min: 2, max: 20, step: 1 },
      { key: 'n', label: 'slot.nPerGroup', kind: 'text', group: 'options', defaultValue: '' },
      { key: 'power', label: 'slot.power', kind: 'text', group: 'options', defaultValue: '90' },
      { key: 'alpha', label: 'slot.alpha', kind: 'num', group: 'options', defaultValue: 5, min: 0.001, max: 50, step: 0.001 },
    ],
    run: (ctx) => guiRun('poweranova', ctx),
  },
  {
    id: 'powerprop1',
    dialogKind: 'power',
    titleKey: 'an.powerprop1',
    slots: [
      { key: 'solveFor', label: 'slot.solveFor', kind: 'select', defaultValue: 'n', options: [{ value: 'n', label: 'power.solveN' }, { value: 'power', label: 'power.solvePower' }, { value: 'difference', label: 'power.solveDifference' }] },
      { key: 'p1', label: 'slot.p1', kind: 'num', defaultValue: 0.5, min: 0.0001, max: 0.9999, step: 0.01 },
      { key: 'p2', label: 'slot.p2', kind: 'num', defaultValue: 0.6, min: 0.0001, max: 0.9999, step: 0.01 },
      { key: 'n', label: 'slot.n', kind: 'text', group: 'options', defaultValue: '' },
      { key: 'power', label: 'slot.power', kind: 'text', group: 'options', defaultValue: '90' },
      { key: 'alpha', label: 'slot.alpha', kind: 'num', group: 'options', defaultValue: 5, min: 0.001, max: 50, step: 0.001 },
      altSlot,
    ],
    run: (ctx) => guiRun('powerprop1', ctx),
  },
  {
    id: 'powerprop2',
    dialogKind: 'power',
    titleKey: 'an.powerprop2',
    slots: [
      { key: 'solveFor', label: 'slot.solveFor', kind: 'select', defaultValue: 'n', options: [{ value: 'n', label: 'power.solveN' }, { value: 'power', label: 'power.solvePower' }, { value: 'difference', label: 'power.solveDifference' }] },
      { key: 'p1', label: 'slot.p1', kind: 'num', defaultValue: 0.4, min: 0.0001, max: 0.9999, step: 0.01 },
      { key: 'p2', label: 'slot.p2', kind: 'num', defaultValue: 0.6, min: 0.0001, max: 0.9999, step: 0.01 },
      { key: 'n', label: 'slot.n', kind: 'text', group: 'options', defaultValue: '' },
      { key: 'power', label: 'slot.power', kind: 'text', group: 'options', defaultValue: '90' },
      { key: 'alpha', label: 'slot.alpha', kind: 'num', group: 'options', defaultValue: 5, min: 0.001, max: 50, step: 0.001 },
      altSlot,
    ],
    run: (ctx) => guiRun('powerprop2', ctx),
  },
];

export function findAnalysis(id: string): AnalysisDef | undefined {
  return ANALYSES.find((a) => a.id === id);
}

export function defaultValues(def: AnalysisDef): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  def.slots.forEach((slot) => {
    if (slot.kind === 'vars') out[slot.key] = slot.defaultValue ?? [];
    else if (slot.kind === 'check') out[slot.key] = slot.defaultValue ?? false;
    else if (slot.kind === 'model') out[slot.key] = null;
    else out[slot.key] = slot.defaultValue ?? (slot.kind === 'num' ? 0 : '');
  });
  return out;
}

