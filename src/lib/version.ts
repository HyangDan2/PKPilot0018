/* ─────────────────────────────────────────────────────────────────────────
   Target repo path: src/lib/version.ts  (MODIFIED by RQ01 Worker B)
   Baseline: HyangDan2/PKPilot0018 @ de67c1c32ecb0b4ad66848fcd841bb609872e291
   Work order: WO-STATELIA-MCP-01-RQ01 (§5 Source Revision Correction).
   Branch: feat/shared-analysis-api — base commit for this change:
   caf3274c78097f481c411566fad34e4a728bb838 (HF01 push).

   THE single management point for every version string in Statelia.
   No other file may declare a version literal: `App.tsx` imports
   `LEGACY_ENGINE_IDENTIFIER` from here, `shared-api.ts` imports the
   engine / package / contract versions from here, and the engine
   package build stamps the source revision through the mechanism in
   `ENGINE_SOURCE_REVISION` below. See VERSION_IDENTITY_CONTRACT.md
   (HF01 work/impl/) as amended by SOURCE_REVISION_FIX_NOTES.md
   (RQ01 work/impl/).

   PO-decided values (HF01, 2026-12-10 — UNCHANGED by RQ01):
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

/** The commit the shared engine was taken from (Phase C baseline).
 *  This is provenance of the engine's origin, NOT the commit the
 *  current build was made from. The two facts live in different
 *  fields and must never be conflated (see below). */
export const ENGINE_BASELINE_COMMIT = 'de67c1c32ecb0b4ad66848fcd841bb609872e291';

/**
 * The value an unstamped build reports as its source revision.
 *
 * RQ01 §5 — this replaces the HF01 fallback. HF01 fell back to
 * `ENGINE_BASELINE_COMMIT` when the build-time global was absent,
 * which made every development / GUI / unstamped build claim to be
 * built from de67c1c… whether it was or not, and let a release
 * tarball stamped with a local staging SHA
 * (3074c633e981f75672b6a9358817c36b1aa8dfc4 — the HEAD of a local
 * staging repository, never a pushed commit) pass as a release
 * artifact. An unstamped build now says so, in plain text:
 * `unstamped`. Consumers must treat `unstamped` as "provenance
 * unknown — not a release build", never as a SHA and never as the
 * baseline commit.
 */
export const SOURCE_REVISION_UNSTAMPED = 'unstamped' as const;

/** A source revision is valid only as a bare 40-hex commit SHA.
 *  Anything else — a `"sha:branch"` pair, a short SHA, an empty
 *  string, the baseline, a staging SHA — is not a valid revision. */
export function isValidSourceRevision(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
}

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
 * development, the GUI, and any unstamped build — the value is
 * `SOURCE_REVISION_UNSTAMPED` (`'unstamped'`), NOT the baseline
 * commit: the baseline (`ENGINE_BASELINE_COMMIT`) and the build SHA
 * are different facts and live in different fields
 * (`baselineCommit` vs `engineSourceRevision`). When the define is
 * present but is not a valid bare 40-hex SHA (e.g. a `"sha:branch"`
 * pair smuggled in by a bad stamp), it is likewise treated as
 * unstamped — an invalid stamp must never be reported as a SHA.
 * The `typeof` guard is deliberate: reading an undeclared global
 * with `typeof` never throws, so an unstamped build behaves
 * deterministically. Never hardcode a guessed future SHA here, and
 * never paste a staging SHA here: the build supplies the value
 * through the define only, and the release stamp script
 * (`scripts/stamp-revision.mjs`, RQ01) refuses to stamp a SHA that
 * is not the pushed HEAD of `feat/shared-analysis-api` from a clean
 * tree.
 */
export const ENGINE_SOURCE_REVISION: string = typeof __STATELIA_BUILD_SOURCE_REVISION__ !== 'undefined'
  && isValidSourceRevision(__STATELIA_BUILD_SOURCE_REVISION__)
  ? __STATELIA_BUILD_SOURCE_REVISION__
  : SOURCE_REVISION_UNSTAMPED;

/** True exactly when this build carries a valid stamped SHA. */
export const SOURCE_REVISION_STAMPED: boolean = isValidSourceRevision(ENGINE_SOURCE_REVISION);

/**
 * The two revision facts, kept separate by construction:
 * `baselineCommit` is where the engine was taken from;
 * `sourceRevision` is what this build was actually built from
 * (a valid SHA, or `'unstamped'`).
 */
export function sourceRevisionStatus(): {
  baselineCommit: string;
  sourceRevision: string;
  stamped: boolean;
} {
  return {
    baselineCommit: ENGINE_BASELINE_COMMIT,
    sourceRevision: ENGINE_SOURCE_REVISION,
    stamped: SOURCE_REVISION_STAMPED,
  };
}

/**
 * Release gate (RQ01 §5): a release build FAILS — hard error, not a
 * warning — when there is no valid Actual Commit SHA. Call this from
 * the release packaging step (the stamp script calls the equivalent
 * check before stamping; the manifest verifier calls it on the built
 * artifact's `getEngineInfo()`). Development / GUI / unstamped builds
 * must NOT call this: they are legitimately unstamped and report
 * `'unstamped'` instead. Returns the stamped SHA when the build is
 * stamped.
 *
 * @throws Error with code `release.sourceRevision.unstamped` when
 *   this build has no valid stamped SHA.
 */
export function assertStampedSourceRevision(): string {
  if (!SOURCE_REVISION_STAMPED) {
    throw new Error(
      'release.sourceRevision.unstamped: this build has no valid stamped source revision '
      + `(engineSourceRevision is '${ENGINE_SOURCE_REVISION}'); a release build requires a valid `
      + '40-hex commit SHA stamped from the pushed HEAD of feat/shared-analysis-api. '
      + 'Rebuild from a clean, pushed checkout (see scripts/stamp-revision.mjs --release).',
    );
  }
  return ENGINE_SOURCE_REVISION;
}
