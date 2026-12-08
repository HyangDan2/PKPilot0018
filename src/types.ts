/* Statelia — shared types */

import type { SpcPanel } from './lib/spc';
import type { CapabilityResult } from './lib/capability';
import type { ChartConfig } from './lib/chartConfig';
import type { RsmModelPayload } from './lib/doe';
import type { MarkerShape } from './lib/chartConfig';
import type { CustomChartStyle } from './lib/chartStyles';
import type { StoredModelDraft, StoredModel } from './lib/modelStore';

export type ColType = 'numeric' | 'text' | 'date';

/** One fitted response on an overlaid contour: its surface and its own spec. */
export interface OverlaidResponseData {
  name: string;
  lsl: number | null;
  usl: number | null;
  target: number | null;
  color: string;
  /** SVG dash pattern for this response's limit lines. */
  dash: string;
  /** z[j][i] on the shared grid. */
  z: number[][];
  /** 1 where this response alone satisfies its spec (same basis as the chart). */
  mask: number[][];
  areaRatio: number;
  nodeRatio: number;
  zMin: number;
  zMax: number;
  /** The model could not be evaluated at every node (aliased terms). */
  nonEstimable?: string[];
}

export interface Column {
  id: string;
  name: string;
  type: ColType;
  /** Empty, newly created columns infer their type on first input. */
  inferType?: boolean;
  values: (number | string | null)[];
  /** Optional note shown on the column header (Minitab's column description). */
  description?: string;
}

export interface Worksheet {
  id: string;
  name: string;
  columns: Column[];
  /** Highest C-number ever handed out on this sheet; keeps ids from being reused. */
  columnSeq?: number;
}

export interface ChartMargins { top?: number; right?: number; bottom?: number; left?: number }

/** A fitted mean-CI / prediction band, one point per x. */
export interface ChartBand {
  x: number;
  lo: number;
  hi: number;
}

interface ChartBase {
  height?: number;
  title?: string;
  subtitle?: string;
  /** Optional professional appearance / options; absent means legacy defaults. */
  config?: ChartConfig;
  /**
   * Where the plotted values came from (Stage 3D, WO-09). Two charts are
   * linked-selection compatible when they point at the same sheet and the same
   * x/y column pair; a chart without a source never links.
   */
  source?: ChartSource;
}

/** Worksheet provenance of a chart, used by row highlighting and linked selection. */
export interface ChartSource {
  sheetId?: string;
  sheetName?: string;
  xColumnId?: string;
  yColumnId?: string;
  /** The plotted elements aggregate several worksheet rows. */
  aggregate?: boolean;
}

export type ChartSpec =
  | (ChartBase & {
      kind: 'histogram';
      values: number[];
      /** Worksheet row behind each value (same length and order as `values`). */
      rows?: (number | null)[];
      bins?: number;
      /** Optional explicit bin origin and width (histogram options). */
      binStart?: number;
      binWidth?: number;
      normal?: boolean;
      lsl?: number | null;
      usl?: number | null;
      target?: number | null;
      xLabel?: string;
      yLabel?: string;
      /** fitted density curves, already scaled to the frequency axis */
      curves?: { label?: string; points: { x: number; y: number }[]; color?: number; dash?: string }[];
    })
  | (ChartBase & {
      kind: 'line';
      series: { label: string; points: { x: number; y: number; row?: number; replicates?: number[] }[]; color?: number; dash?: string; markerShape?: MarkerShape; axis?: 'primary' | 'secondary'; showMarkers?: boolean; showLine?: boolean; rows?: (number | null)[] }[];
      xLabels?: string[];
      xLabel?: string;
      yLabel?: string;
      /** Secondary Y-axis title for series marked `axis: 'secondary'`. */
      y2Label?: string;
      refLines?: { y: number; label?: string }[];
      markers?: { x: number; y: number; label?: string }[];
    })
  | (ChartBase & {
      kind: 'bar';
      items: { label: string; value: number; color?: number; group?: string; rows?: number[] }[];
      yLabel?: string;
      xLabel?: string;
      refLine?: { y: number; label?: string };
      decimals?: number;
      /** Grouped series: each group draws its own bar inside every category. */
      groups?: { label: string; values: number[]; color?: number }[];
      /** Secondary Y-axis series (line overlay on a bar chart). */
      lines?: { label: string; points: { x: number; y: number }[]; color?: number }[];
      y2Label?: string;
    })
  | (ChartBase & {
      kind: 'contour';
      xs: number[];
      ys: number[];
      z: number[][];
      xLabel?: string;
      yLabel?: string;
      points?: { x: number; y: number; z?: number; label?: string; kind?: 'design' | 'stationary' | 'optimal' }[];
      levels?: number;
      /** Fitted RSM model carried with the plot so the UI can re-slice it. */
      rsmModel?: RsmModelPayload;
      /** Display range actually used, for the axis and the extrapolation badge. */
      xRange?: [number, number];
      yRange?: [number, number];
    })
  | (ChartBase & {
      kind: 'probplot';
      points: { x: number; y: number }[];
      fit: { intercept: number; slope: number };
      /** fitted curve when the distribution has no linearising scale (gamma) */
      curve?: { x: number; y: number }[];
      xLabel?: string;
      yLabel?: string;
      xTicks?: { v: number; label: string }[];
      yTicks?: { v: number; label: string }[];
      ci?: { x: number; lo: number; hi: number }[];
      note?: string;
    })
  | (ChartBase & {
      kind: 'boxplot';
      groups: { label: string; values: number[]; color?: number; rows?: number[] }[];
      yLabel?: string;
      xLabel?: string;
    })
  | (ChartBase & {
      kind: 'scatter';
      points: { x: number; y: number; g?: string; row?: number; replicates?: number[] }[];
      fit?: { intercept: number; slope: number } | null;
      groups?: string[];
      xLabel?: string;
      yLabel?: string;
      /** Right-hand scale title for series marked `axis: 'secondary'`. */
      y2Label?: string;
      /** Several X-Y combinations drawn in one frame (overlaid layout). */
      series?: {
        label: string;
        points: { x: number; y: number; row?: number; replicates?: number[] }[];
        fit?: { intercept: number; slope: number } | null;
        markerShape?: MarkerShape;
        labels?: string[];
        /** Worksheet row behind each point, when the analysis knows it. */
        rows?: (number | null)[];
        /** Plot this series against the right-hand scale. */
        axis?: 'primary' | 'secondary';
      }[];
      /** Fixed axis range so every panel of a grid can share one scale. */
      xDomain?: [number, number];
      yDomain?: [number, number];
      /** Statistics written inside the plot (Pearson r, R², regression equation). */
      notes?: string[];
      /** Draw a legend for the series or the By groups. */
      legend?: boolean;
      /** Mean confidence and individual prediction bands for the fitted line. */
      bands?: { mean?: ChartBand[]; individual?: ChartBand[] };
      /** Labels printed beside each point when the option is on. */
      pointLabels?: string[];
    })
  | (ChartBase & {
      kind: 'timeseries';
      values: number[];
      lsl?: number | null;
      usl?: number | null;
      target?: number | null;
      yLabel?: string;
      xLabel?: string;
    })
  | (ChartBase & {
      kind: 'normalprob';
      points: { x: number; y: number }[];
      fit: { intercept: number; slope: number };
      ci?: { x: number; lo: number; hi: number }[];
      xLabel?: string;
      yLabel?: string;
      ad?: number;
      p?: number;
    })
  | (ChartBase & {
      kind: 'control';
      panel: SpcPanel;
      yLabel?: string;
      xLabel?: string;
      /** Specification limits overlaid on a control chart when the option is on. */
      specLines?: { value: number; label?: string }[];
    })
  | (ChartBase & { kind: 'pareto'; items: { label: string; count: number }[]; threshold?: number })
  | (ChartBase & { kind: 'capability'; result: CapabilityResult; xLabel?: string })
  | (ChartBase & {
      kind: 'surface3d';
      xs: number[];
      ys: number[];
      z: number[][];
      xLabel?: string;
      yLabel?: string;
      zLabel?: string;
      xRange?: [number, number];
      yRange?: [number, number];
      /** Experiment runs and the stationary / optimal marker in factor units. */
      points?: { x: number; y: number; z?: number; label?: string; kind?: 'design' | 'stationary' | 'optimal' }[];
      /** The stored model the surface was computed from, so it can be re-sliced. */
      model?: StoredModel;
      /** The view reaches beyond the fitted region. */
      extrapolated?: boolean;
      /** Every prediction on the grid is non-estimable (aliased columns). */
      nonEstimable?: string[];
    })
  | (ChartBase & {
      kind: 'overlaid';
      xs: number[];
      ys: number[];
      /** One fitted response per entry, all evaluated on the same factor grid. */
      responses: OverlaidResponseData[];
      xLabel?: string;
      yLabel?: string;
      xRange?: [number, number];
      yRange?: [number, number];
      points?: { x: number; y: number; z?: number; label?: string; kind?: 'design' | 'stationary' | 'optimal' }[];
      /** The models this overlay was built from (for re-slicing and spec edits). */
      models?: StoredModel[];
      feasible?: {
        /** 1 = every response satisfies its spec at this node, 0 = not. */
        mask: number[][];
        areaRatio: number;
        nodeRatio: number;
        feasibleNodes: number;
        totalNodes: number;
        basis: string;
        /** Node-ratio difference against the neighbour grid (kept for callers). */
        convergenceDelta: number;
        /** Same measure, with the pair of grids that produced it stated. */
        nodeConvergenceDelta?: number;
        /** Area-ratio difference between the same two grids (0/1 mask geometry). */
        areaConvergenceDelta?: number;
        convergenceNeighborCount?: number;
        convergenceDirection?: 'refined' | 'coarsened';
        perResponse: { name: string; areaRatio: number; nodeRatio: number }[];
        /** Models that cannot answer a confidence interval at all. */
        intervalBlocked: string[];
        /** Why each blocked model is blocked. */
        intervalBlockReasons?: { model: string; reasons: string[] }[];
        /** A structured refusal: the card shows it and carries no region. */
        error?: { code: string; blocked?: { model: string; reasons: string[] }[] };
        /** The models' run ranges do not overlap; the drawn range is the first model's. */
        rangeWarning?: string;
      };
      extrapolated?: boolean;
      /** Which model × factor reaches outside that model's runs, and by how far. */
      extrapolationDetails?: {
        model: string;
        factor: string;
        kind: 'axis' | 'holding';
        from?: number;
        to?: number;
        value?: number;
        bound: { min: number; max: number };
      }[];
    })
  | (ChartBase & {
      kind: 'interval';
      groups: { label: string; mean: number; lo: number; hi: number; n?: number }[];
      yLabel?: string;
    });

export type TableAlign = ('l' | 'r' | 'c')[];

export type Block =
  | {
      type: 'table';
      title?: string;
      headers: string[];
      rows: (string | number)[][];
      align?: TableAlign;
      caption?: string;
      groupRow?: number[];
      alarmRow?: number[];
    }
  | { type: 'chart'; chart: ChartSpec; caption?: string }
  | { type: 'chartgrid'; charts: { chart: ChartSpec; title: string }[]; caption?: string }
  | { type: 'text'; lines: string[] };

export interface DialogSnapshot {
  analysisId: string;
  values: Record<string, unknown>;
}

/**
 * Everything needed to reproduce an analysis after the worksheet has changed:
 * the options, the referenced column data at run time, the sheet identity and
 * the engine version.
 */
export interface AnalysisMeta {
  engine: string;
  analysisId: string;
  values: Record<string, unknown>;
  sheetId: string;
  sheetName: string;
  ranAt: number;
  rowCount: number;
  columns: ColumnPayload[];
}

export interface OutputDoc {
  id: string;
  titleKey: string;
  titleText?: string;
  subtitle?: string;
  createdAt: number;
  collapsed: boolean;
  blocks: Block[];
  dialog?: DialogSnapshot;
  sheetId?: string;
  meta?: AnalysisMeta;
  /** A fitted model this card can hand to the model store (WO-02). */
  model?: StoredModelDraft;
  /** The pre-reduction fit, storable alongside the reduced model (WO-3F-05). */
  modelOriginal?: StoredModelDraft;
}

export type Theme = 'light' | 'dark';
export type Lang = 'en' | 'ko';

export interface Settings {
  theme: Theme;
  lang: Lang;
}

export interface ProjectFile {
  format: 'sigrun-project';
  /** Schema version; see CURRENT_PROJECT_VERSION in lib/project.ts. */
  version: number;
  savedAt: string;
  app: string;
  worksheets: Worksheet[];
  activeSheetId: string;
  settings: Settings;
  outputs: OutputDoc[];
  /** User chart styles travel with the project when one was saved. */
  customChartStyles?: CustomChartStyle[];
  /** Stored fitted models travel with the project (WO-02). */
  models?: StoredModelFileEntry[];
  /** Figure layouts saved with the project (Stage 3D, WO-07). */
  figures?: Record<string, unknown>[];
}

/** A stored model as written into a project file (no runtime import needed). */
export type StoredModelFileEntry = Record<string, unknown>;

export interface ColumnPayload {
  id: string;
  name: string;
  type: ColType;
  values: (number | string | null)[];
}
