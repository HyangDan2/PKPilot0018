// check:node — clean-Node import + public-API smoke test (HF01 canonical package,
// RQ01 §5 contract: unstamped builds report engineSourceRevision 'unstamped').
// Runs with NO DOM globals defined. Exits non-zero on any failure.
// Env: STATELIA_EXPECTED_REVISION — when set, engineSourceRevision must equal
// it exactly (stamped build); when unset, it must be exactly 'unstamped'
// (RQ01 §5 supersedes the HF01 rule that an unstamped build fell back to the
// baseline commit). Run: `npm run check:node` (after `npm run build`).
import assert from 'node:assert/strict';

// Node 24 itself ships `navigator` and `fetch` as platform globals; they
// are NOT DOM globals and the package never calls them. The browser-only
// globals must be absent.
for (const g of ['window', 'document', 'localStorage', 'indexedDB']) {
  assert.equal(typeof globalThis[g], 'undefined', `DOM global ${g} must not exist in clean Node`);
}
console.log('clean-Node preconditions: window/document/localStorage/indexedDB undefined;',
  'navigator/fetch are Node 24 platform globals (unused by the package)');

const pkg = await import('../dist/index.js');

// 1. Engine info — HF01 version identity (FIX-03)
const info = pkg.getEngineInfo();
assert.equal(info.engine, 'sigrdrifa');
assert.equal(info.engineVersion, '1.0.0', 'engine must be 1.0.0 (HF01 FIX-03)');
assert.equal(info.packageVersion, '0.1.0', 'package must be 0.1.0');
assert.equal(info.apiContractVersion, 1);
assert.equal(info.schemaVersion, 1);
assert.equal(info.analysesCount, 41);
assert.equal(info.supportedCount, 41);
assert.equal(info.baselineCommit, 'de67c1c32ecb0b4ad66848fcd841bb609872e291');
assert.ok(!info.engineSourceRevision.includes(':'), 'engineSourceRevision must be a bare SHA, never "sha:branch"');
const expected = process.env.STATELIA_EXPECTED_REVISION;
if (expected) {
  assert.match(info.engineSourceRevision, /^[0-9a-f]{40}$/, 'engineSourceRevision must be a full SHA');
  assert.equal(info.engineSourceRevision, expected, 'stamped revision must equal the build-tree HEAD SHA');
  assert.notEqual(info.engineSourceRevision, info.baselineCommit, 'stamped build must differ from baseline');
  assert.equal(info.sourceRevisionStamped, true, 'stamped build must report sourceRevisionStamped true');
} else {
  assert.equal(info.engineSourceRevision, 'unstamped', 'unstamped build must report engineSourceRevision \'unstamped\' (RQ01 §5, supersedes the HF01 baseline fallback)');
  assert.equal(info.sourceRevisionStamped, false, 'unstamped build must report sourceRevisionStamped false');
}
console.log('getEngineInfo:', JSON.stringify(info));

// 2. Registry / schema
const all = pkg.listAnalyses();
assert.equal(all.length, 41);
assert.ok(all.every((a) => a.supported === true), 'all 41 must report supported after D1');
const t1 = pkg.getAnalysisSchema('t1');
assert.equal(t1.id, 't1');
assert.ok(t1.slots.some((s) => s.key === 'variable'));
console.log('listAnalyses: 41 entries, all supported; getAnalysisSchema(t1) slots:', t1.slots.map((s) => s.key).join(','));

// 3. Worksheet + descriptive analysis through the public API only
const { worksheet } = pkg.createWorksheet('check', [
  { id: 'C1', name: 'x', type: 'numeric', values: [2, 4, 4, 4, 5, 5, 7, 9] },
]);
assert.equal(worksheet.columns[0].id, 'C1'); // D5: ids preserved, not renumbered
const desc = pkg.runAnalysis('desc', worksheet, { variables: ['C1'] });
assert.equal(desc.analysisId, 'desc');
assert.equal(desc.errors.length, 0);
assert.equal(JSON.stringify(desc).includes('NaN'), false, 'no bare NaN in JSON');
console.log('runAnalysis(desc): errors=0, result keys:', Object.keys(desc.result ?? {}).join(','));

// 4. Unknown id -> structured error envelope, never a throw
const unknown = pkg.runAnalysis('no-such-analysis', worksheet, {});
assert.equal(unknown.errors.length, 1);
assert.equal(unknown.errors[0].code, 'analysis.unknown');
console.log('runAnalysis(unknown):', unknown.errors[0].code);

// 5. One-sample t-test: raw numbers, D6 envelope fields present
const t1res = pkg.runAnalysis('t1', worksheet, { variable: 'C1', hypMean: 0 });
assert.equal(t1res.errors.length, 0);
assert.equal(t1res.apiContractVersion, 1);
assert.equal(typeof t1res.engineVersion, 'string');
assert.equal(t1res.engineVersion, '1.0.0');
assert.ok(Array.isArray(t1res.warnings));
assert.ok(t1res.numericalValidity && typeof t1res.numericalValidity === 'object');
console.log('runAnalysis(t1): errors=0, numericalValidity present');

// 6. No non-finite JSON numbers anywhere in a serialised envelope
for (const env of [desc, t1res]) {
  const s = JSON.stringify(env);
  assert.ok(!/:\s*(NaN|Infinity|-Infinity)/.test(s), 'envelope must not contain NaN/Infinity literals');
}

// 7. Model lifecycle through the public API (one model path)
const sheet2 = pkg.createWorksheet('reg', [
  { id: 'C1', name: 'x', type: 'numeric', values: [1, 2, 3, 4, 5, 6, 7, 8] },
  { id: 'C2', name: 'y', type: 'numeric', values: [2.1, 4.0, 6.2, 7.9, 10.1, 12.0, 14.2, 15.8] },
]).worksheet;
const reg = pkg.runAnalysis('regression', sheet2, { response: 'C2', predictors: ['C1'] });
assert.equal(reg.errors.length, 0, 'regression must succeed: ' + JSON.stringify(reg.errors));
assert.ok(reg.model, 'regression must return a model draft');
const model = pkg.createModel(reg.model, 'check-model');
assert.equal(model.response.name, 'y'); // StoredModel.response is a ModelVariable { id, name, kind }
const pred = pkg.predict(model, { x: 5 });
assert.ok(Number.isFinite(pred.value), 'predict must return a finite value');
const val = pkg.validateModel(model, sheet2);
assert.equal(val.staleness.state, 'fresh', 'fresh sheet must report state fresh');
console.log('model lifecycle: regression r2=', reg.result.result.r2, 'predict(x=5)=', pred.value, 'staleness=', val.staleness.state);

// 8. Optimizer path through the public API (same model, single response).
// Factor/response settings are built with the package's own builders
// (imported from the built module, as the QA E2E harness does) — the
// public entry keeps the Phase B surface; the builders are module API.
const { defaultFactorSettings, defaultResponseSettings, sharedFactorNames } =
  await import('../dist/lib/optimizer-api.js');
const factors = sharedFactorNames([model]).map((n) => defaultFactorSettings([model], n));
const responses = [{ ...defaultResponseSettings(model), goal: 'maximize', lower: 0, upper: 20 }];
const opt = pkg.optimizeResponses([model], responses, factors, { seed: 20261124, timeLimitMs: 4000 });
assert.ok(Array.isArray(opt.solutions) && opt.solutions.length > 0, 'optimizer must return solutions');
assert.equal(typeof opt.cancelled, 'boolean', 'HF01 F7: OptimizeResult must carry cancelled flag');
assert.equal(opt.cancelled, false);
const ev = pkg.evaluateCondition([model], responses, factors, { x: 5 });
assert.ok(ev && Number.isFinite(ev.composite), 'evaluateCondition must score the point');
assert.equal(ev.clamped, false, 'in-domain point must not be flagged clamped (HF01 F3)');
console.log('optimizer: status=', opt.status, 'solutions=', opt.solutions.length, 'cancelled=', opt.cancelled,
  'evaluateCondition composite=', ev.composite, 'clamped=', ev.clamped);

console.log('check:node PASS — clean-Node import + public API smoke test OK (incl. model + optimizer paths)');
