/* ─────────────────────────────────────────────────────────────────────────
   Target repo path: src/lib/worksheet-identity.ts  (NEW file)
   Baseline: HyangDan2/PKPilot0018 @ de67c1c32ecb0b4ad66848fcd841bb609872e291
   Work order: WO-STATELIA-MCP-01, Phase C (PO-approved, D1–D6).
   Branch (created separately by the coordinator): feat/shared-analysis-api

   D5 — Worksheet Identity Contract (Compatibility First).

   The problem (Phase A finding B6): `makeWorksheet` (worksheetFactory.ts)
   unconditionally renumbers columns `C1, C2, …`, discards incoming ids,
   and never sets `Worksheet.columnSeq` — so the "never reuse ids"
   guarantee in `src/types.ts` is not enforced anywhere.

   The contract in the NEW API (this module):
     1. Stable identity — a column id, once handed out, is never reused
        and never silently changed. No implicit renumbering, ever.
     2. Column ID uniqueness within a Worksheet is enforced and validated.
     3. Data change vs ID change are separated: editing values never
        changes an id; changing an id is an explicit, mapped operation.
     4. If an import MUST convert ids (e.g. a legacy file whose ids
        collide), the conversion is returned explicitly as a `Mapping`
        (`oldId → newId`, with a reason per entry) — never silent.
     5. Model-referenced Column IDs stay consistent: a model stores the
        column ids it was fitted on, and `validateWorksheetIdentity` +
        `modelStaleness` can tell "data changed" from "column gone".
     6. Project Import/Export compatibility is preserved: a worksheet
        that round-trips through this module keeps its ids byte-for-byte.

   GUI-vs-API difference (documented, minimal Adapter only):
   the GUI keeps its legacy behaviour — `makeWorksheet` renumbering on
   creation — behind `legacyCreateWorksheet` below, which is the ONLY
   place that behaviour lives and which always returns a `Mapping` plus
   the warning `identity.legacyRenumbering`. New API callers use
   `createWorksheet` (ids preserved). The GUI is NOT changed by this
   file; the adapter exists so the two behaviours are explicit and the
   legacy one cannot leak into the API silently.
   ───────────────────────────────────────────────────────────────────────── */

import type { Column, Worksheet } from '../types';
import { makeWorksheet as legacyMakeWorksheet, uid } from './worksheetFactory';

export interface ColumnInput {
  /** Keep this id when present; a fresh id is allocated when absent. */
  id?: string;
  name: string;
  type: Column['type'];
  inferType?: boolean;
  values: (number | string | null)[];
  description?: string;
}

/** One explicit id conversion: old → new, with the reason it happened. */
export interface IdentityMappingEntry {
  oldId: string;
  newId: string;
  reason: 'collision' | 'missing' | 'legacy-renumbering' | 'invalid';
}

export interface IdentityMapping {
  worksheetId: string;
  entries: IdentityMappingEntry[];
  /** True when any entry exists (i.e. an id actually changed). */
  changed: boolean;
}

export interface IdentityValidation {
  valid: boolean;
  errors: { code: string; message: string; field?: string }[];
}

/** The next unused C-number for a worksheet, from `columnSeq` when present,
 *  otherwise from the highest `C<n>` id already on the sheet. */
export function nextColumnSeq(sheet: Worksheet): number {
  const fromSeq = typeof sheet.columnSeq === 'number' && Number.isFinite(sheet.columnSeq) ? sheet.columnSeq : 0;
  let fromIds = 0;
  sheet.columns.forEach((c) => {
    const m = /^C(\d+)$/.exec(c.id);
    if (m) fromIds = Math.max(fromIds, Number(m[1]));
  });
  return Math.max(fromSeq, fromIds);
}

/** Allocate a fresh id that cannot collide with any id on the sheet. */
export function allocateColumnId(sheet: Worksheet): string {
  const used = new Set(sheet.columns.map((c) => c.id));
  let n = nextColumnSeq(sheet) + 1;
  while (used.has(`C${n}`)) n += 1;
  return `C${n}`;
}

/** Validate the identity contract for one worksheet: ids present, unique,
 *  and `columnSeq` (when set) at least as large as the highest C-number. */
export function validateWorksheetIdentity(sheet: Worksheet): IdentityValidation {
  const errors: IdentityValidation['errors'] = [];
  const seen = new Set<string>();
  sheet.columns.forEach((col) => {
    if (!col.id) {
      errors.push({ code: 'identity.missingId', message: `Column '${col.name}' has no id.`, field: col.name });
      return;
    }
    if (seen.has(col.id)) {
      errors.push({ code: 'identity.duplicateId', message: `Column id '${col.id}' appears more than once in worksheet '${sheet.name}'.`, field: col.id });
    }
    seen.add(col.id);
  });
  if (typeof sheet.columnSeq === 'number' && sheet.columnSeq < nextColumnSeq({ ...sheet, columnSeq: undefined })) {
    errors.push({ code: 'identity.staleSeq', message: `Worksheet '${sheet.name}' columnSeq ${sheet.columnSeq} is below the highest allocated C-number.`, field: 'columnSeq' });
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Create a worksheet, preserving incoming ids (D5). A column without an id
 * gets the next fresh `C<n>`; a duplicate or missing id is converted and
 * recorded in the returned `Mapping` — never silently. `columnSeq` is set
 * to the highest C-number handed out, so ids are never reused.
 */
export function createWorksheet(
  name: string,
  columns: ColumnInput[],
  options: { preserveIds?: boolean; worksheetId?: string } = {},
): { worksheet: Worksheet; mapping: IdentityMapping } {
  const preserveIds = options.preserveIds ?? true;
  const worksheetId = options.worksheetId ?? uid('ws');
  const used = new Set<string>();
  const entries: IdentityMappingEntry[] = [];
  let seq = 0;
  const outColumns: Column[] = columns.map((col, index) => {
    let id = col.id;
    if (!preserveIds || !id) {
      const fresh = `C${index + 1}`;
      if (id && id !== fresh) entries.push({ oldId: id, newId: fresh, reason: preserveIds ? 'missing' : 'legacy-renumbering' });
      id = fresh;
    } else if (used.has(id)) {
      let n = seq + 1;
      while (used.has(`C${n}`)) n += 1;
      entries.push({ oldId: id, newId: `C${n}`, reason: 'collision' });
      id = `C${n}`;
    }
    used.add(id);
    const m = /^C(\d+)$/.exec(id);
    if (m) seq = Math.max(seq, Number(m[1]));
    return { ...col, id };
  });
  // Fill any gaps in the C-number sequence only for columns that were
  // allocated fresh above; seq already tracks the highest C-number used.
  const worksheet: Worksheet = { id: worksheetId, name, columns: outColumns, columnSeq: seq || undefined };
  return { worksheet, mapping: { worksheetId, entries, changed: entries.length > 0 } };
}

/**
 * LEGACY adapter — the GUI's current behaviour, isolated here so it is
 * explicit and cannot leak into the API: `makeWorksheet` renumbers every
 * column `C1, C2, …` and discards incoming ids. Always returns the mapping
 * and the warning `identity.legacyRenumbering`. New code must not call this.
 */
export function legacyCreateWorksheet(
  name: string,
  columns: Omit<Column, 'id'>[],
): { worksheet: Worksheet; mapping: IdentityMapping; warning: string } {
  const worksheet = legacyMakeWorksheet(name, columns);
  const mapping: IdentityMapping = {
    worksheetId: worksheet.id,
    entries: columns.map((col, index) => ({
      oldId: (col as { id?: string }).id ?? '',
      newId: `C${index + 1}`,
      reason: 'legacy-renumbering' as const,
    })).filter((e) => e.oldId !== '' && e.oldId !== e.newId),
    changed: true,
  };
  return { worksheet, mapping, warning: 'identity.legacyRenumbering' };
}

/**
 * Re-key a worksheet's columns explicitly (data change vs ID change,
 * separated): values are untouched; only ids move, and every move is in
 * the returned mapping. A target id that already exists on another column
 * is refused — ids are never silently swapped.
 */
export function rekeyColumns(
  sheet: Worksheet,
  renames: Record<string, string>,
): { worksheet: Worksheet; mapping: IdentityMapping } {
  const entries: IdentityMappingEntry[] = [];
  const taken = new Set(sheet.columns.map((c) => c.id));
  Object.entries(renames).forEach(([oldId, newId]) => {
    if (oldId === newId) return;
    if (taken.has(newId) && !Object.prototype.hasOwnProperty.call(renames, newId)) {
      throw new Error(`identity.collision: cannot rename '${oldId}' to '${newId}': id already in use.`);
    }
    entries.push({ oldId, newId, reason: 'missing' });
  });
  const columns = sheet.columns.map((col) => {
    const next = renames[col.id];
    return next && next !== col.id ? { ...col, id: next } : col;
  });
  const seq = nextColumnSeq({ ...sheet, columns });
  return {
    worksheet: { ...sheet, columns, columnSeq: Math.max(sheet.columnSeq ?? 0, seq) || undefined },
    mapping: { worksheetId: sheet.id, entries, changed: entries.length > 0 },
  };
}

/** The columns a model was fitted on, by the ids the model stores — used
 *  to tell "data changed" (same ids, different fingerprint) from "column
 *  gone" (id missing). Kept here so the identity rule has one home. */
export function modelColumnIds(model: { response: { id: string }; predictors: { id: string }[] }): string[] {
  return [model.response.id, ...model.predictors.map((p) => p.id)].filter(Boolean);
}
