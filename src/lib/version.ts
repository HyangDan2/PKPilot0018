/* ─────────────────────────────────────────────────────────────────────────
   Target repo path: src/lib/version.ts  (NEW file)
   Baseline: HyangDan2/PKPilot0018 @ de67c1c32ecb0b4ad66848fcd841bb609872e291
   Work order: WO-STATELIA-MCP-01-HF01 (FIX-03, Version Identity).
   Branch: feat/shared-analysis-api

   THE single management point for every version string in Statelia.
   No other file may declare a version literal: `App.tsx` imports
   `LEGACY_ENGINE_IDENTIFIER` from here, `shared-api.ts` imports the
   engine / package / contract versions from here, and the engine
   package build stamps the source revision through the mechanism in
   `ENGINE_SOURCE_REVISION` below. See VERSION_IDENTITY_CONTRACT.md
   (work/impl/) for the full contract.

   PO-decided values (HF01, 2026-12-10):
     Application          1.0.1   (package.json version; unchanged)
     Sigrdrifa Engine     1.0.0   (was reported as 1.0.1 by the API and
                                   as 'sigrun-1.2' by App.tsx — both
                                   superseded by this value)
     Engine Package       0.1.0   (the @hd2lab/statelia-engine package)
     API Contract         1
   Legacy identifier 'sigrun-1.2' is kept ONLY for compatibility with
   existing projects (AnalysisMeta.engine); it is not a version.
   ──────────────────────────────────────────────────────────────────────────────────── */

export const APPLICATION_VERSION = '1.0.1';
export const ENGINE_VERSION = '1.0.0';
export const ENGINE_PACKAGE_VERSION = '0.1.0';
export const API_CONTRACT_VERSION = 1;
export const ENGINE_NAME = 'sigrdrifa' as const;

/** Legacy engine identifier kept for existing projects only
 *  (`AnalysisMeta.engine` in App.tsx). It is an identifier, not a
 *  version: never report it as an engine version, and never invent a
 *  second copy of the literal — import this constant. */
export const LEGACY_ENGINE_IDENTIFIER = 'sigrun-1.2';

/** GUI display string for the engine. Unchanged from before HF01. */
export const GUI_DISPLAY_ENGINE = 'Sigrdrifa Engine v1.0';

/** The commit the shared engine was taken from (Phase C baseline). */
export const ENGINE_BASELINE_COMMIT = 'de67c1c32ecb0b4ad66848fcd841bb609872e291';

declare const __STATELIA_BUILD_SOURCE_REVISION__: string | undefined;

/**
 * Engine Source Revision: the ACTUAL commit SHA the engine package was
 * built from — a single SHA, never a "sha:branch" pair and never the
 * baseline mixed with a build SHA.
 *
 * Mechanism (for the package worker): the package build defines the
 * global `__STATELIA_BUILD_SOURCE_REVISION__` to the HEAD SHA of the
 * source tree it packages (e.g. Vite `define`, or a bundler replace of
 * the identifier with a quoted SHA). When the define is absent —
 * development, the GUI, and any unstamped build — the value falls
 * back to `ENGINE_BASELINE_COMMIT`, which is the honest statement that
 * the code in hand is the baseline. The `typeof` guard is deliberate:
 * reading an undeclared global with `typeof` never throws, so an
 * unstamped build behaves exactly like the baseline. Never hardcode a
 * guessed future SHA here.
 */
export const ENGINE_SOURCE_REVISION: string = typeof __STATELIA_BUILD_SOURCE_REVISION__ !== 'undefined'
  && __STATELIA_BUILD_SOURCE_REVISION__
  ? __STATELIA_BUILD_SOURCE_REVISION__
  : ENGINE_BASELINE_COMMIT;
