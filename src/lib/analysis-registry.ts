/* ────────────────────────────────────────────────────────────────────────────
   Target repo path: src/lib/analysis-registry.ts  (NEW file)
   Baseline: HyangDan2/PKPilot0018 @ de67c1c32ecb0b4ad66848fcd841bb609872e291
   Work order: WO-STATELIA-MCP-01-HF01 (FIX-04, Registry split / Issue 3).
   Branch: feat/shared-analysis-api

   THE single analysis registry — data only. One entry per analysis
   (all 41): id, title key, parameter slots (schema + defaults), and
   dialog kind. Execution linkage is the entry's own `id`: the single
   shared core (`shared-execution.ts` `executeRaw`) dispatches on that
   id, so no separate executor table is kept here and no second list
   of supported ids exists anywhere — `SUPPORTED_ANALYSIS_IDS`
   (shared-execution.ts) and `listAnalyses` (shared-api.ts) are both
   derived from this module.

   This module imports NOTHING: no i18n, no React, no DOM, no
   `analyses.ts`, no `App.tsx`, no config. Both the GUI adapter
   (`analyses.ts`, which adds `run: guiRun`) and the API
   (`shared-api.ts`, discovery + schema) import this SAME module, so
   discovery and execution can never drift apart. The slot literals
   are copied verbatim from the Phase C registry in `analyses.ts`;
   only the `run` functions (GUI formatting) were removed.
   ──────────────────────────────────────────────────────────────────────────── */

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

/** One registry entry: data only. `run` lives in the GUI adapter. */
export interface AnalysisRegistryEntry {
  id: string;
  titleKey: string;
  slots: SlotDef[];
  dialogKind?: 'power';
}

export const CONFIDENCE_SLOT: SlotDef = { key: 'confidence', label: 'slot.confidence', kind: 'num', group: 'options', defaultValue: 95, min: 50, max: 99.99, step: 0.1 };
export const ALT_SLOT: SlotDef = {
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

export const ANALYSIS_REGISTRY: AnalysisRegistryEntry[] = [
  {
    id: 'desc',
    titleKey: 'an.desc',
    slots: [
      { key: 'variables', label: 'slot.variables', kind: 'vars', required: true },
      { key: 'by', label: 'slot.by', kind: 'vars' },
    ],
  },
  {
    id: 'normality',
    titleKey: 'an.normality',
    slots: [{ key: 'variable', label: 'slot.variable', kind: 'col', required: true }],
  },
  {
    id: 't1',
    titleKey: 'an.t1',
    slots: [
      { key: 'variable', label: 'slot.variable', kind: 'col', required: true },
      { key: 'hypMean', label: 'slot.hypMean', kind: 'num', defaultValue: 0 },
      CONFIDENCE_SLOT,
      ALT_SLOT,
      { key: 'chart', label: 'opt.normalCurve', kind: 'check', group: 'graphs', defaultValue: true },
    ],
  },
  {
    id: 't2',
    titleKey: 'an.t2',
    slots: [
      { key: 'sample1', label: 'slot.variable', kind: 'col', required: true },
      { key: 'sample2', label: 'slot.column2', kind: 'col', required: true },
      CONFIDENCE_SLOT,
      ALT_SLOT,
      { key: 'welch', label: 'opt.welch', kind: 'check', group: 'options', defaultValue: true },
      { key: 'chart', label: 'opt.boxplot', kind: 'check', group: 'graphs', defaultValue: true },
    ],
  },
  {
    id: 'paired',
    titleKey: 'an.paired',
    slots: [
      { key: 'first', label: 'slot.variable', kind: 'col', required: true },
      { key: 'second', label: 'slot.column2', kind: 'col', required: true },
      { key: 'testDiff', label: 'slot.testDiff', kind: 'num', group: 'options', defaultValue: 0 },
      CONFIDENCE_SLOT,
      ALT_SLOT,
      { key: 'chart', label: 'opt.normalCurve', kind: 'check', group: 'graphs', defaultValue: true },
    ],
  },
  {
    id: 'anova',
    titleKey: 'an.anova',
    slots: [
      { key: 'response', label: 'slot.response', kind: 'col', required: true },
      { key: 'factor', label: 'slot.variable', kind: 'col', required: true },
      CONFIDENCE_SLOT,
    ],
  },
  {
    id: 'regression',
    titleKey: 'an.regression',
    slots: [
      { key: 'response', label: 'slot.response', kind: 'col', required: true },
      { key: 'predictors', label: 'slot.predictors', kind: 'vars', required: true },
      { key: 'fourInOne', label: 'opt.fourInOne', kind: 'check', group: 'graphs', defaultValue: true },
    ],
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
  },
  {
    id: 'imr',
    titleKey: 'an.imr',
    slots: [{ key: 'variable', label: 'slot.variable', kind: 'col', required: true }],
  },
  {
    id: 'xbarr',
    titleKey: 'an.xbarr',
    slots: [
      { key: 'variable', label: 'slot.variable', kind: 'col', required: true },
      { key: 'subgroup', label: 'slot.subgroup', kind: 'num', group: 'options', defaultValue: 5, min: 2, max: 10, step: 1 },
    ],
  },
  {
    id: 'pchart',
    titleKey: 'an.pchart',
    slots: [
      { key: 'defects', label: 'slot.defects', kind: 'col', required: true },
      { key: 'sizes', label: 'slot.sampleSize', kind: 'col' },
      { key: 'sampleSize', label: 'slot.subgroup', kind: 'num', group: 'options', defaultValue: 100, min: 1, step: 1 },
    ],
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
  },
  {
    id: 'pareto',
    titleKey: 'an.pareto',
    slots: [{ key: 'category', label: 'slot.variable', kind: 'col', required: true }],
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
  },
  {
    id: 'boxplot',
    titleKey: 'an.boxplot',
    slots: [
      { key: 'variables', label: 'slot.variables', kind: 'vars', required: true },
      { key: 'by', label: 'slot.by', kind: 'vars' },
    ],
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
  },
  {
    id: 'calculator',
    titleKey: 'an.calculator',
    slots: [
      { key: 'formula', label: 'slot.formula', kind: 'text', required: true, defaultValue: 'C1 * 2 + 1' },
      { key: 'storeIn', label: 'slot.storeIn', kind: 'text', defaultValue: 'Result' },
    ],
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
  },
  {
    id: 'sort',
    titleKey: 'an.sort',
    slots: [
      { key: 'column', label: 'slot.sortBy', kind: 'col', required: true },
      { key: 'descending', label: 'opt.descending', kind: 'check', group: 'options', defaultValue: false },
    ],
  },
  {
    id: 'standardize',
    titleKey: 'an.standardize',
    slots: [
      { key: 'column', label: 'slot.column', kind: 'col', required: true },
      { key: 'storeIn', label: 'slot.storeIn', kind: 'text', group: 'options', defaultValue: '' },
    ],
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
      CONFIDENCE_SLOT,
    ],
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
  },
  {
    id: 'xbars',
    titleKey: 'an.xbars',
    slots: [
      { key: 'variable', label: 'slot.variable', kind: 'col', required: true },
      { key: 'subgroup', label: 'slot.subgroup', kind: 'num', group: 'options', defaultValue: 5, min: 2, max: 25, step: 1 },
      { key: 'groups', label: 'slot.subgroupId', kind: 'col', group: 'options' },
    ],
  },
  {
    id: 'npchart',
    titleKey: 'an.npchart',
    slots: [
      { key: 'defectives', label: 'slot.defectives', kind: 'col', required: true },
      { key: 'sampleSize', label: 'slot.subgroup', kind: 'num', defaultValue: 100, min: 1, step: 1 },
    ],
  },
  {
    id: 'cchart',
    titleKey: 'an.cchart',
    slots: [{ key: 'defects', label: 'slot.defectCounts', kind: 'col', required: true }],
  },
  {
    id: 'uchart',
    titleKey: 'an.uchart',
    slots: [
      { key: 'defects', label: 'slot.defectCounts', kind: 'col', required: true },
      { key: 'unitSizes', label: 'slot.unitSizes', kind: 'col' },
      { key: 'unitSize', label: 'slot.unitSize', kind: 'num', group: 'options', defaultValue: 1, min: 1, step: 1 },
    ],
  },
  {
    id: 'glm',
    titleKey: 'an.glm',
    slots: [
      { key: 'response', label: 'slot.response', kind: 'col', required: true },
      { key: 'factors', label: 'slot.factors', kind: 'vars', required: true },
      { key: 'model', label: 'model.termsTitle', kind: 'model' },
      { key: 'interactions', label: 'opt.interactions', kind: 'check', group: 'options', defaultValue: true },
      CONFIDENCE_SLOT,
    ],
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
  },
  {
    id: 'rsmanalyze',
    titleKey: 'an.rsmanalyze',
    slots: [
      { key: 'response', label: 'slot.response', kind: 'col', required: true },
      { key: 'factors', label: 'slot.factors', kind: 'vars', required: true },
      { key: 'model', label: 'model.termsTitle', kind: 'model' },
    ],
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
      CONFIDENCE_SLOT,
    ],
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
      ALT_SLOT,
    ],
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
      ALT_SLOT,
    ],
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
      ALT_SLOT,
    ],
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
      ALT_SLOT,
    ],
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
      ALT_SLOT,
    ],
  },
];


export function findRegistryEntry(id: string): AnalysisRegistryEntry | undefined {
  return ANALYSIS_REGISTRY.find((entry) => entry.id === id);
}

/** All 41 analysis ids, derived from the registry (single source). */
export const REGISTRY_ANALYSIS_IDS: readonly string[] = ANALYSIS_REGISTRY.map((entry) => entry.id);

export function registryDefaultValues(def: AnalysisRegistryEntry): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  def.slots.forEach((slot) => {
    if (slot.kind === 'vars') out[slot.key] = slot.defaultValue ?? [];
    else if (slot.kind === 'check') out[slot.key] = slot.defaultValue ?? false;
    else if (slot.kind === 'model') out[slot.key] = null;
    else out[slot.key] = slot.defaultValue ?? (slot.kind === 'num' ? 0 : '');
  });
  return out;
}
