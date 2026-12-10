// depgraph.mjs — dependency-boundary proof for the canonical package.
// Computes the REAL import closure of dist/index.js (ESM) by parsing the
// emitted files, and enforces the FIX-05 boundary gates. Also writes the
// machine-readable graph consumed by CANONICAL_AUDIT.md / the manifest.
//
// Gates (all must hold):
//   - analyses.js (GUI adapter) NOT in the closure
//   - charts.js / chartStyles / chartGuards / chartStage3b / contour /
//     axisAdvanced / feasible / surface3d / seriesStats (renderer graph)
//     NOT in the closure. chartConfig.js is the ONE exception, and only as
//     a file: it is the verbatim branch module for the ChartConfig /
//     MarkerShape TYPES that src/types.ts imports type-only, so it must
//     exist in dist/ but must NOT be in the runtime closure (see the
//     typeOnlyNotInClosure gate).
//   - i18n.js, format.js NOT in the closure
//   - config/* NOT in the closure (no import.meta.env, no browser product config)
//   - samples/registry (sample library) NOT in the closure
//   - react / React NOT in the closure (zero runtime deps; grep gate below)
//   - histogram.js IS in the closure (the verbatim histogram move)
//   - analysis-registry.js IS in the closure and imports NOTHING
//   - version.js IS in the closure
//   - modelSettings.js NOT in the runtime closure (type-only shim; the file
//     may exist in dist/ as an empty module, but nothing imports it)
//   - dist/ contains no runtime `localStorage` / `window.` / `document.` /
//     `import.meta.env` references at all (Issue 8/10: no guards needed,
//     the code is simply absent)
//
// Usage: node scripts/depgraph.mjs  (run from the package root)
// Writes: graphs/depgraph-package.json, graphs/depgraph-package.log
import fs from 'node:fs';
import path from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const dist = path.join(root, 'dist');
const graphsDir = path.join(root, 'graphs');
fs.mkdirSync(graphsDir, { recursive: true });

function listJs(dir, base = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listJs(p, rel));
    else if (e.name.endsWith('.js')) out.push(rel);
  }
  return out.sort();
}

function importsOf(rel) {
  const src = fs.readFileSync(path.join(dist, rel), 'utf8');
  const out = new Set();
  for (const m of src.matchAll(/(?:import|export)[^'"]*?from\s*['"]([^'"]+)['"]/g)) out.add(m[1]);
  for (const m of src.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)) out.add(m[1]);
  return [...out];
}

function resolve(fromRel, spec) {
  if (!spec.startsWith('.')) return null; // external / bare specifier
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), spec));
  const cand = base.endsWith('.js') ? base : `${base}.js`;
  return fs.existsSync(path.join(dist, cand)) ? cand : null;
}

function closure(entry) {
  const seen = new Set();
  const queue = [entry];
  while (queue.length) {
    const f = queue.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    for (const dep of importsOf(f)) {
      const r = resolve(f, dep);
      if (r) queue.push(r);
    }
  }
  return [...seen].sort();
}

const allJs = listJs(dist);
const indexClosure = closure('index.js');
const apiClosure = closure('lib/shared-api.js');
const execClosure = closure('lib/shared-execution.js');

const forbidden = [
  'lib/analyses.js', 'lib/charts.js', 'lib/chartStyles.js', 'lib/chartStyleTypes.js',
  'lib/chartGuards.js', 'lib/chartStage3b.js', 'lib/contour.js', 'lib/axisAdvanced.js',
  'lib/feasible.js', 'lib/surface3d.js', 'lib/seriesStats.js', 'lib/i18n.js',
  'lib/format.js', 'lib/modelSettings.js',
];
const forbiddenPresent = indexClosure.filter((f) => forbidden.includes(f) || f.startsWith('config/') || f.includes('samples/'));
const required = ['lib/histogram.js', 'lib/analysis-registry.js', 'lib/version.js', 'lib/shared-api.js', 'lib/shared-execution.js'];
const requiredMissing = required.filter((f) => !indexClosure.includes(f));
const registryImports = importsOf('lib/analysis-registry.js');
const versionImports = importsOf('lib/version.js');

// Runtime DOM / env grep gate over the whole dist/ tree. Comments are
// stripped first: header comments legitimately name the globals they
// document as absent ("no window/document/..."), which is not a reference.
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
}
const domHits = [];
for (const f of allJs) {
  const src = stripComments(fs.readFileSync(path.join(dist, f), 'utf8'));
  for (const pat of ['localStorage', 'import.meta.env', 'window.', 'document.', 'indexedDB', 'navigator.']) {
    if (src.includes(pat)) domHits.push(`${f}: ${pat}`);
  }
  if (/from\s*['"]react['"]/.test(src) || src.includes('require("react")')) domHits.push(`${f}: react import`);
}
const inDistNotInClosure = allJs.filter((f) => !indexClosure.includes(f));

const gates = {
  noForbiddenInClosure: forbiddenPresent.length === 0,
  requiredPresent: requiredMissing.length === 0,
  registryImportsNothing: registryImports.length === 0,
  versionImportsNothing: versionImports.length === 0,
  noDomOrEnvStrings: domHits.length === 0,
  noAnalysesInApiClosure: !apiClosure.includes('lib/analyses.js'),
  noAnalysesInExecClosure: !execClosure.includes('lib/analyses.js'),
  histogramInExecClosure: execClosure.includes('lib/histogram.js'),
  noChartsInExecClosure: !execClosure.some((f) => f.startsWith('lib/chart') || f === 'lib/contour.js'),
  chartConfigNotInClosure: !indexClosure.includes('lib/chartConfig.js'),
  chartStyleTypesNotInClosure: !indexClosure.includes('lib/chartStyleTypes.js'),
};
const pass = Object.values(gates).every(Boolean);

const lines = [];
lines.push(`index.js closure (${indexClosure.length} of ${allJs.length} dist .js files):`);
lines.push(indexClosure.join('\n'));
lines.push('');
lines.push(`shared-api.js closure (${apiClosure.length}):`);
lines.push(apiClosure.join('\n'));
lines.push('');
lines.push(`shared-execution.js closure (${execClosure.length}):`);
lines.push(execClosure.join('\n'));
lines.push('');
lines.push(`dist .js files NOT in the index closure (${inDistNotInClosure.length}): ${inDistNotInClosure.join(', ') || 'none'}`);
lines.push(`analysis-registry.js imports: ${JSON.stringify(registryImports)}`);
lines.push(`version.js imports: ${JSON.stringify(versionImports)}`);
lines.push(`forbidden modules in closure: ${JSON.stringify(forbiddenPresent)}`);
lines.push(`required modules missing: ${JSON.stringify(requiredMissing)}`);
lines.push(`DOM/env/react string hits in dist: ${JSON.stringify(domHits)}`);
lines.push('');
for (const [k, v] of Object.entries(gates)) lines.push(`${v ? 'PASS' : 'FAIL'} ${k}`);
lines.push('');
lines.push(`DEPGRAPH: ${pass ? 'PASS' : 'FAIL'}`);
const log = lines.join('\n') + '\n';
console.log(log);
fs.writeFileSync(path.join(graphsDir, 'depgraph-package.log'), log);
fs.writeFileSync(path.join(graphsDir, 'depgraph-package.json'), JSON.stringify({
  generated: new Date().toISOString(),
  distJsFiles: allJs,
  indexClosure,
  apiClosure,
  execClosure,
  inDistNotInClosure,
  registryImports,
  versionImports,
  forbiddenPresent,
  requiredMissing,
  domHits,
  gates,
  pass,
}, null, 2));
if (!pass) process.exit(1);
