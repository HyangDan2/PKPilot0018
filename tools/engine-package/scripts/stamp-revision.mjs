// stamp-revision.mjs — stamp ENGINE_SOURCE_REVISION into the built package.
// RQ01 §5, replacing the HF01 version. Preserved in the repo at
// `tools/engine-package/scripts/stamp-revision.mjs`
// (WO-STATELIA-MCP-01-RQ01-RESUME) as the canonical copy for the
// engine-package build; the package build runs it from this location (see
// `tools/engine-package/README.md` for the consumption contract).
// Body: the RQ01 script, except the `.git` existence check below, which is
// now a `git rev-parse --git-dir` check — the script lives inside a checkout
// of the pushed branch, so `.git` is at the enclosing checkout root, not
// next to the script. Behaviour at a checkout root is unchanged.
//
// What changed vs HF01, and why (the defect this fixes):
//  1. The STATELIA_STAMP_SHA override is GONE. Any SHA could be injected
//     through the environment, so a stamp no longer proves anything about
//     the tree that was built. The SHA now comes only from `git rev-parse
//     HEAD` of the build checkout.
//  2. The stamp is refused unless the HEAD SHA is the PUSHED HEAD of
//     `feat/shared-analysis-api` on the remote (checked with
//     `git ls-remote`). HF01 stamped 3074c633…, the HEAD of a LOCAL
//     staging repository that was never pushed to GitHub, and the tarball
//     then passed as a release artifact. A local-only SHA can never be a
//     release stamp again: if the remote cannot be reached, or the remote
//     branch HEAD differs, the build FAILS (hard error, exit 1).
//  3. The dirty check covers the WHOLE tracked tree, not just
//     src/scripts/package.json/tsconfig.json (HF01's subset). Any tracked
//     modification fails the build; any untracked file under src/,
//     scripts/, package.json or tsconfig.json also fails it. Build
//     outputs (dist/, logs/, graphs/, the tarball) are untracked and
//     remain allowed.
//  4. Stamping is release-only and explicit: run with `--release`.
//     Without it the script refuses to stamp (exit 1) instead of
//     silently producing an unstamped build that used to report the
//     baseline SHA. Unstamped builds are produced by `build:unstamped`
//     and report `engineSourceRevision: 'unstamped'` (RQ01 version.ts).
//  5. The baseline SHA is refused as a stamp, and the stamped value is
//     verified after the replace (identifier gone, quoted SHA present,
//     source-revision.json written and consistent).
//
// Usage (release build, from the package project root — see README.md for
// how the package build stages its sources so this root is valid):
//   node scripts/stamp-revision.mjs --release [--remote origin]
//     [--branch feat/shared-analysis-api]
// The stamped revision is written to dist/source-revision.json so a
// consumer can verify provenance without importing the package. The
// release verifier (verify-source-revision.mjs) then checks that the
// built EngineInfo, this manifest and the Release Manifest all agree.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const root = new URL('..', import.meta.url).pathname;
const versionJs = `${root}dist/lib/version.js`;

const BASELINE_COMMIT = 'de67c1c32ecb0b4ad66848fcd841bb609872e291';

function fail(message) {
  console.error(`stamp-revision FAIL — ${message}`);
  process.exit(1);
}

function sh(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { cwd: root, encoding: 'utf8', ...opts }).trim();
}

const argv = process.argv.slice(2);
if (!argv.includes('--release')) {
  fail('refusing to stamp without --release (release builds only). '
    + 'Unstamped builds use `build:unstamped` and report engineSourceRevision \'unstamped\'.');
}
const remoteIdx = argv.indexOf('--remote');
const remote = remoteIdx >= 0 ? argv[remoteIdx + 1] : 'origin';
if (!remote) fail('--remote needs a value (default: origin).');
const branchIdx = argv.indexOf('--branch');
const branch = branchIdx >= 0 ? argv[branchIdx + 1] : 'feat/shared-analysis-api';
if (!branch) fail('--branch needs a value (default: feat/shared-analysis-api).');

// RQ01-RESUME adaptation: the package project lives inside a checkout of
// the pushed branch, so `.git` is at the enclosing checkout root, not at
// the package root. Resolve the git directory through git itself; at a
// checkout root this succeeds exactly when `.git` exists there, so the
// standalone-project behaviour is unchanged. All git commands below run
// with cwd = the package root and resolve against the enclosing checkout:
// HEAD must be the pushed branch HEAD and the whole checkout tree must be
// clean (see README.md).
try {
  sh('git', ['rev-parse', '--git-dir']);
} catch {
  fail('no git repository found for the package root; cannot determine build-tree HEAD SHA');
}
if (!existsSync(versionJs)) {
  fail(`built file not found: ${versionJs} (run tsc + fix-extensions first)`);
}

// 1. HEAD SHA of the build tree — the ONLY source of the stamp.
let sha;
try {
  sha = sh('git', ['rev-parse', 'HEAD']);
} catch {
  fail('git rev-parse HEAD failed');
}
if (!/^[0-9a-f]{40}$/.test(sha)) fail(`not a full SHA: ${sha}`);
if (sha === BASELINE_COMMIT) {
  fail('refusing to stamp the baseline commit as the build SHA (baseline and build SHA must differ)');
}

// 2. Dirty-tree check — the whole tracked tree, plus untracked source files.
//    A release artifact must never come from a dirty working tree.
const trackedDirty = sh('git', ['status', '--porcelain', '--untracked-files=no']);
if (trackedDirty) fail(`working tree has tracked modifications; commit first:\n${trackedDirty}`);
const untrackedSource = sh('git', ['status', '--porcelain', '--untracked-files=normal', '--', 'src', 'scripts', 'package.json', 'tsconfig.json']);
if (untrackedSource) fail(`untracked source files present; commit or remove first:\n${untrackedSource}`);

// 3. Pushed check — the HEAD SHA must be the pushed HEAD of the branch.
//    This is the check HF01 lacked: a local staging SHA (3074c633…) passed.
//    If the remote cannot be reached, the build FAILS rather than stamping
//    an unverifiable SHA.
let lsRemote;
try {
  lsRemote = sh('git', ['ls-remote', remote, `refs/heads/${branch}`]);
} catch (e) {
  fail(`cannot verify pushed HEAD on remote '${remote}' (git ls-remote failed: ${(e.message || '').split('\n')[0]}); `
    + 'release builds require remote verification — push first, then rebuild.');
}
const remoteSha = lsRemote.split(/\s+/)[0] || '';
if (!/^[0-9a-f]{40}$/.test(remoteSha)) {
  fail(`remote '${remote}' has no branch '${branch}' (ls-remote returned nothing usable); push the branch first.`);
}
if (remoteSha !== sha) {
  fail(`HEAD ${sha} is not the pushed HEAD of ${remote}/${branch} (remote HEAD is ${remoteSha}); push first, then rebuild.`);
}

// 4. Stamp the emitted file only (sources are never edited).
const text = readFileSync(versionJs, 'utf8');
const occurrences = text.split('__STATELIA_BUILD_SOURCE_REVISION__').length - 1;
if (occurrences < 1) fail('identifier not found in dist/lib/version.js (build changed?)');
const stamped = text.replaceAll('__STATELIA_BUILD_SOURCE_REVISION__', JSON.stringify(sha));
if (stamped.includes('__STATELIA_BUILD_SOURCE_REVISION__')) fail('identifier remains after replace');
if (sha === '3074c633e981f75672b6a9358817c36b1aa8dfc4') {
  fail('refusing to stamp the HF01 staging SHA 3074c633… (local staging repo, never a pushed commit)');
}
writeFileSync(versionJs, stamped);

// 5. Package Manifest: the fields the release verifier compares.
//    engineSourceRevision here must equal getEngineInfo().engineSourceRevision
//    and the Release Manifest's engineSourceRevision, field for field.
const manifest = {
  engineSourceRevision: sha,
  baselineCommit: BASELINE_COMMIT,
  engineVersion: '1.0.0',
  packageVersion: '0.1.0',
  apiContractVersion: 1,
  stamped: true,
  dirty: false,
  pushed: true,
  remote,
  branch,
  headSha: sha,
  builtAt: new Date().toISOString(),
  note: 'Release stamp: HEAD SHA of the pushed branch, from a clean tree. '
    + 'This SHA is a pushed GitHub commit; verify with git ls-remote before trusting it.',
};
writeFileSync(`${root}dist/source-revision.json`, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`stamp-revision: stamped ${occurrences} occurrence(s) in dist/lib/version.js with ${sha} (pushed HEAD of ${remote}/${branch}, clean tree)`);
