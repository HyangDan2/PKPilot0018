// verify-source-revision.mjs — SHA consistency check across EngineInfo,
// Package Manifest and Release Manifest (RQ01 §5). Preserved in the repo at
// `tools/engine-package/scripts/verify-source-revision.mjs`
// (WO-STATELIA-MCP-01-RQ01-RESUME) as the canonical copy for the
// engine-package build; the package build runs it from this location (see
// `tools/engine-package/README.md` for the consumption contract).
// Body: the RQ01 script, unchanged (it takes the dist dir as an argument
// and is location-independent).
//
// What it checks (all must hold, or it exits 1 listing every mismatch):
//  1. The built package's getEngineInfo(): engineBuild ===
//     engineSourceRevision; sourceRevisionStamped agrees with the value;
//     versions are exactly Application —/Engine 1.0.0 / Package 0.1.0 /
//     Contract 1; baselineCommit is the decided baseline SHA and differs
//     from a stamped engineSourceRevision. (This is
//     `checkEngineInfoConsistency` in shared-api.ts, run here against the
//     real built artifact.)
//  2. The Package Manifest (dist/source-revision.json): its
//     engineSourceRevision, baselineCommit, packageVersion, engineVersion
//     and apiContractVersion equal the EngineInfo fields exactly.
//  3. A Release Manifest, when given: the same five fields equal the
//     EngineInfo fields exactly. A release additionally requires
//     sourceRevisionStamped === true and engineSourceRevision to be a
//     valid 40-hex SHA (never 'unstamped', never the HF01 staging SHA
//     3074c633e981f75672b6a9358817c36b1aa8dfc4).
//
// Usage:
//   node verify-source-revision.mjs <package-dist-dir> [release-manifest.json]
//     [--allow-unstamped]
//   <package-dist-dir> is the built package output dir (contains
//   lib/shared-api.js and source-revision.json). Without
//   --allow-unstamped the check is the release gate: an unstamped build
//   FAILS. With --allow-unstamped it only checks that the three records
//   agree (all 'unstamped'), for dev/CI use.
// Exit 0 = all records agree; exit 1 = any mismatch (listed on stderr).
import { readFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const STAGING_SHA = '3074c633e981f75672b6a9358817c36b1aa8dfc4';
const problems = [];
const fail = (m) => problems.push(m);

const args = process.argv.slice(2).filter((a) => a !== '--allow-unstamped');
const allowUnstamped = process.argv.includes('--allow-unstamped');
const distDir = args[0];
const releaseManifestPath = args[1];
if (!distDir) {
  console.error('usage: node verify-source-revision.mjs <package-dist-dir> [release-manifest.json] [--allow-unstamped]');
  process.exit(2);
}
const sharedApiPath = `${distDir.replace(/\/$/, '')}/lib/shared-api.js`;
const packageManifestPath = `${distDir.replace(/\/$/, '')}/source-revision.json`;
if (!existsSync(sharedApiPath)) fail(`built shared-api not found: ${sharedApiPath}`);
if (!existsSync(packageManifestPath)) fail(`package manifest not found: ${packageManifestPath}`);

let info = null;
let pkgManifest = null;
let releaseManifest = null;
let sharedApiMod = null;
if (existsSync(sharedApiPath)) {
  try {
    sharedApiMod = await import(pathToFileURL(sharedApiPath).href);
  } catch (e) {
    fail(`cannot import built shared-api (${sharedApiPath}): ${(e.message || String(e)).split('\n')[0]}`);
  }
  if (sharedApiMod) {
    if (typeof sharedApiMod.getEngineInfo !== 'function') fail('built package exports no getEngineInfo()');
    else {
      try { info = sharedApiMod.getEngineInfo(); }
      catch (e) { fail(`getEngineInfo() threw: ${(e.message || String(e)).split('\n')[0]}`); }
    }
  }
}
if (existsSync(packageManifestPath)) {
  try { pkgManifest = JSON.parse(readFileSync(packageManifestPath, 'utf8')); }
  catch { fail(`package manifest is not valid JSON: ${packageManifestPath}`); }
}
if (releaseManifestPath) {
  if (!existsSync(releaseManifestPath)) fail(`release manifest not found: ${releaseManifestPath}`);
  else {
    try { releaseManifest = JSON.parse(readFileSync(releaseManifestPath, 'utf8')); }
    catch { fail(`release manifest is not valid JSON: ${releaseManifestPath}`); }
  }
}

if (info) {
  // 1. EngineInfo internal consistency (shared-api.ts check, run on the artifact).
  if (sharedApiMod && typeof sharedApiMod.checkEngineInfoConsistency === 'function') {
    sharedApiMod.checkEngineInfoConsistency(info, pkgManifest ?? undefined).forEach((p) => fail(`EngineInfo/package-manifest: ${p}`));
    if (releaseManifest) {
      const rel = releaseManifest.engineSourceRevision !== undefined
        ? releaseManifest
        : releaseManifest.enginePackage ?? releaseManifest;
      sharedApiMod.checkEngineInfoConsistency(info, rel ?? undefined).forEach((p) => fail(`EngineInfo/release-manifest: ${p}`));
    }
  } else {
    fail('built package exports no checkEngineInfoConsistency() (old build?)');
  }
  // Release gate: stamped, valid SHA, never the HF01 staging SHA.
  if (!allowUnstamped) {
    if (info.sourceRevisionStamped !== true) fail(`release gate: sourceRevisionStamped is not true (engineSourceRevision='${info.engineSourceRevision}'); an unstamped build is not a release`);
    if (!/^[0-9a-f]{40}$/.test(info.engineSourceRevision ?? '')) fail(`release gate: engineSourceRevision is not a valid 40-hex SHA: '${info.engineSourceRevision}'`);
  }
  if (info.engineSourceRevision === STAGING_SHA) {
    fail('release gate: engineSourceRevision is the HF01 staging SHA 3074c633… (local staging repo, never pushed); rebuild/restamp from the pushed commit');
  }
  if (pkgManifest && pkgManifest.engineSourceRevision === STAGING_SHA) fail('package manifest engineSourceRevision is the HF01 staging SHA 3074c633…');
  if (releaseManifest) {
    const relRev = releaseManifest.engineSourceRevision ?? releaseManifest.enginePackage?.sourceRevision;
    if (relRev === STAGING_SHA) fail('release manifest engineSourceRevision is the HF01 staging SHA 3074c633…');
  }
  console.log(`EngineInfo: engine=${info.engine} engineVersion=${info.engineVersion} packageVersion=${info.packageVersion} `
    + `apiContractVersion=${info.apiContractVersion} baselineCommit=${info.baselineCommit} `
    + `engineSourceRevision=${info.engineSourceRevision} stamped=${info.sourceRevisionStamped}`);
}
if (pkgManifest) console.log(`Package manifest: engineSourceRevision=${pkgManifest.engineSourceRevision} stamped=${pkgManifest.stamped} pushed=${pkgManifest.pushed} dirty=${pkgManifest.dirty}`);

if (problems.length) {
  console.error(`verify-source-revision FAIL — ${problems.length} mismatch(es):`);
  problems.forEach((p) => console.error(`  - ${p}`));
  process.exit(1);
}
console.log('verify-source-revision: PASS — EngineInfo, Package Manifest and Release Manifest agree.');
