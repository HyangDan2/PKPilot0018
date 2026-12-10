/* ─────────────────────────────────────────────────────────────────────────
   Statelia — histogram binning (engine module, single canonical home).
   Work order: WO-STATELIA-MCP-01-HF01 (Worker E, residual R1 from FIX-05).

   VERBATIM MOVE from `src/lib/charts.ts` (HyangDan2/PKPilot0018 branch
   feat/shared-analysis-api @ b1f81601): the exported functions
   `histogramBins` / `histogramCurve` and the `HistogramCurvePoint` type
   are copied here character-for-character (bodies byte-identical; see
   HISTOGRAM_REHOME_NOTES.md §2 for the extraction proof). NO formula,
   constant, or branch changed: this is a move, not a rewrite.

   `extent` is NOT moved: it is shared by other chart functions in
   charts.ts (11 call sites, only 2 inside the histogram functions), so
   it stays in charts.ts and is imported from there. This is the only
   difference from the engine-package copy of this file
   (work/package/src/lib/histogram.ts), which carries its own local
   `extent` because the package must not depend on the renderer graph;
   see HISTOGRAM_REHOME_NOTES.md §3 for the line-by-line diff.
   ───────────────────────────────────────────────────────────────────────── */

import { normalPdf } from './dist';
import { mean, stdev } from './stats';
import { extent } from './charts';

export interface HistogramCurvePoint {
  x: number;
  y: number;
}

export function histogramCurve(
  values: number[],
  bins?: number,
  steps = 120,
): { mean: number; sd: number; binWidth: number; points: HistogramCurvePoint[] } {
  const finite = values.filter((v) => isFinite(v));
  const [min, max] = extent(finite);
  const rule = histogramBins(finite, bins);
  const binWidth = (max - min) / rule.length || 1;
  const m = mean(finite);
  const s = stdev(finite);
  const points: HistogramCurvePoint[] = [];
  if (!isFinite(m) || !isFinite(s) || !(s > 0)) return { mean: m, sd: s, binWidth, points };
  for (let i = 0; i <= steps; i += 1) {
    const x = min + ((max - min) * i) / steps;
    points.push({ x, y: normalPdf(x, m, s) * finite.length * binWidth });
  }
  return { mean: m, sd: s, binWidth, points };
}

export function histogramBins(values: number[], binCount?: number): { lo: number; hi: number; count: number }[] {
  const [min, max] = extent(values);
  const n = values.length || 1;
  const bins = binCount && binCount > 0 ? Math.round(binCount) : Math.max(5, Math.min(20, Math.ceil(1 + Math.log2(n))));
  const width = (max - min) / bins || 1;
  const out = Array.from({ length: bins }, (_, i) => ({ lo: min + i * width, hi: min + (i + 1) * width, count: 0 }));
  values.forEach((v) => {
    const idx = Math.min(bins - 1, Math.max(0, Math.floor((v - min) / width)));
    out[idx].count += 1;
  });
  return out;
}
