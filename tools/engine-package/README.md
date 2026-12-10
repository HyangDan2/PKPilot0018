# Engine package build — preserved config + scripts

**Work order:** WO-STATELIA-MCP-01-RQ01-RESUME (preservation change).
**Preserved from:** `HyangDan2/PKPilot0018`, branch
`feat/shared-analysis-api`, base commit
`24544791e219f5512368391c2d774a752832a2f8` (RQ01 release candidate).
**Package:** `@hd2lab/statelia-engine` 0.1.0 (private; no public npm
release, no production release).

This directory is the canonical preserved copy of the engine-package
build configuration and scripts. Before this change, the stamp +
verify scripts and the package config existed only in work-order
workspaces — a release build from the pushed commit could not be
reproduced from the repo. Nothing outside this directory was changed
by the preservation: no `src/` file, no app `package.json`, no GUI
behaviour.

## Contents and provenance

| File | Provenance |
|---|---|
| `package.json` | HF01 package config, with `scripts.build` updated for RQ01 (see below) and the description updated to this preservation. Name, version, `private`, `type`, `main`, `types`, `exports`, `files`, `devDependencies` unchanged. |
| `tsconfig.json` | HF01 package config, verbatim. |
| `package-lock.json` | HF01 package lockfile, verbatim (required by `check:deps`; pins `typescript` + `@types/node`). |
| `scripts/stamp-revision.mjs` | RQ01 §5 script, with header + one adaptation (see below). |
| `scripts/verify-source-revision.mjs` | RQ01 §5 script, header only changed; body unchanged. |
| `scripts/fix-extensions.mjs` | HF01 build step, verbatim. |
| `scripts/check-node.mjs` | HF01 smoke test, updated to the RQ01 §5 contract (see below). |
| `scripts/check-deps.mjs` | HF01 zero-runtime-deps gate, verbatim. |
| `scripts/depgraph.mjs` | HF01 dependency-boundary proof, verbatim. |

### Adaptations (deliberate, minimal — everything else is verbatim)

1. **`stamp-revision.mjs` — git-directory check.** The RQ01 script
   assumed the package project is a checkout root (`.git` next to the
   script). This directory lives *inside* a checkout of the pushed
   branch, so `.git` is at the enclosing checkout root. The check is
   now `git rev-parse --git-dir` (run with cwd = this directory).
   At a checkout root it succeeds exactly when `.git` exists there,
   so standalone-project behaviour is unchanged. All other stamp
   semantics are byte-identical to the RQ01 script: SHA from
   `git rev-parse HEAD` only (no `STATELIA_STAMP_SHA` override),
   `--release` required, pushed-HEAD check via `git ls-remote`,
   whole-tree dirty check, baseline-SHA refusal, `dist/` manifest.
2. **`check-node.mjs` — RQ01 §5 unstamped contract.** The HF01
   version asserted an unstamped build falls back to the baseline
   commit and that `engineSourceRevision` is always a 40-hex SHA.
   RQ01 §5 supersedes both: an unstamped build reports
   `engineSourceRevision: 'unstamped'` and
   `sourceRevisionStamped: false`. The stamped branch now also
   asserts `sourceRevisionStamped === true`.
3. **`package.json` scripts — RQ01 wiring.** `build` is now
   `tsc -p tsconfig.json && node scripts/fix-extensions.mjs &&
   node scripts/stamp-revision.mjs --release &&
   node scripts/verify-source-revision.mjs dist`. `build:unstamped`
   is unchanged (no stamp, no verify — reports `'unstamped'`).
   New `verify` script runs the verifier on `dist/`.

## The §5 contract (what a release build must satisfy)

- A release build stamps the **actual build-source commit SHA** —
  the HEAD of the pushed branch `feat/shared-analysis-api`, verified
  against the remote with `git ls-remote`. A local-only SHA (the
  HF01 staging SHA `3074c633e981f75672b6a9358817c36b1aa8dfc4` is the
  known example) can never be a release stamp; the build FAILS
  instead.
- Without a valid SHA there is no release: `stamp-revision.mjs`
  refuses to run without `--release`, and
  `assertStampedSourceRevision()` in `src/lib/version.ts` throws
  `release.sourceRevision.unstamped` on an unstamped build.
- Unstamped builds report `engineSourceRevision: 'unstamped'`
  (never the baseline commit).
- A dirty-tree release is forbidden: any tracked modification, or
  any untracked file under the package project's `src/`,
  `scripts/`, `package.json`, `tsconfig.json`, fails the build.
- `verify-source-revision.mjs` checks that EngineInfo, the Package
  Manifest (`dist/source-revision.json`) and the Release Manifest
  agree on `engineSourceRevision`, `baselineCommit`,
  `packageVersion`, `engineVersion`, `apiContractVersion`, and
  refuses the HF01 staging SHA in any of them.

## Consumption contract — how the package build uses this directory

The package build runs in a **clean checkout of the pushed branch**
at the release-candidate SHA (the stamp script verifies HEAD ==
pushed branch HEAD and a clean tree; the whole checkout must be
clean, because `git status` resolves against the enclosing repo).
From that checkout:

1. **Stage the package sources OUTSIDE this directory's `src/`.**
   The stamp script forbids untracked files under the package
   project's `src/` (relative to this directory), so the staged
   `src/` must live elsewhere in the checkout (e.g. a staging dir
   at the checkout root) or outside the checkout entirely. Build
   with a `tsconfig.json` that extends the preserved one
   (`"extends": "./tools/engine-package/tsconfig.json"`) with the
   staged `include` and `"outDir": "<this-dir>/dist"`, so the
   emitted `dist/lib/version.js` is the file the stamp script
   stamps and `dist/source-revision.json` is the manifest the
   verifier reads.
2. **Stage the package `src/` as follows.** The engine lib files
   are the HF01 package copies, EXCEPT `version.ts`,
   `shared-api.ts` and `shared-execution.ts`, which MUST come from
   the pushed RC commit (they carry the RQ01 §5 fix + F6
   fitted-rows check). `src/index.ts`, `src/types.ts` and the
   type-only shims (`lib/modelSettings.ts`, `lib/chartStyleTypes.ts`,
   and the `lib/datasets.ts` re-export shim) come from the HF01
   workspace — they are **not yet preserved in this repo** (known
   gap, see below). When staging the RC `shared-execution.ts` /
   `shared-api.ts`, apply the three package-tree repoints from
   HF01 `SOURCES.md` §4 (verified required: without them `tsc`
   fails with `TS2307: Cannot find module './charts'`):
   `shared-execution.ts:118` `from './charts'` →
   `from './histogram'`; `shared-execution.ts:177` provenance
   string `'./charts'` → `'./histogram'`;
   `shared-api.ts` provenance string
   `'charts.histogramBins + charts.histogramCurve'` →
   `'histogram.histogramBins + histogram.histogramCurve'`.
   No formula or behaviour changes — the repoints only redirect
   the histogram import at its verbatim-moved home.
3. **Caveat — `histogram.ts`.** The repo now carries its own
   `src/lib/histogram.ts` (R1 adopted as the single canonical
   home), but that copy imports the `extent` helper from
   `charts.ts`, which would drag the SVG renderer graph into the
   package (Phase D Issue 7). The HF01 package copy carries its
   own local `extent` and is self-contained; behaviour was proven
   identical (HF01: 308 direct calls + parity 41/41). Stage the
   HF01 package copy, and re-verify parity on the rebuild.
4. **Install:** `npm ci` (or `npm install`) in this directory —
   dev-only deps (`typescript`, `@types/node`), zero runtime deps.
5. **Release build:** `npm run build` (tsc + fix-extensions +
   stamp `--release` + verify). Dev/CI: `npm run build:unstamped`.
6. **Checks:** `STATELIA_EXPECTED_REVISION=<HEAD SHA> npm run
   check:node`, `npm run check:deps`, `npm run check:boundary`,
   then `npm pack`. The consumer guide (`ENGINE_PACKAGE_GUIDE.md`)
   and `SOURCES.md` are regenerated for the actual build (they
   carry per-build SHAs) and staged at pack time — do NOT copy the
   HF01 workspace versions verbatim: they cite the staging SHA
   `3074c633…` and the HF01 commit.

## Known gaps (not preserved here — follow-up, not this change)

- `src/index.ts`, `src/types.ts`, the `modelSettings.ts` /
  `chartStyleTypes.ts` type shims and the `datasets.ts` re-export
  shim are not in the repo yet (RQ01 §6 also lists them missing).
  They live in the HF01 workspace
  (`WO-STATELIA-MCP-01-HF01/work/package/src/`) and are staged from
  there until a follow-up preservation adds them.
- `ENGINE_PACKAGE_GUIDE.md` / `SOURCES.md` are per-build docs,
  regenerated at pack time (see step 6 above).
- The HF01 staging tarball (stamped `3074c633…`) must NOT be
  shipped; the release tarball is rebuilt/restamped from the pushed
  RC commit by the package-rebuild step.
