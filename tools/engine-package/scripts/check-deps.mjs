// check:deps — zero runtime dependencies gate (07 §7.4).
// Reads package.json: fails if `dependencies` is non-empty, and fails if
// no lockfile is present next to it. The engine has no runtime deps by
// design (hand-rolled stats; React is the GUI's, not the engine's).
import { readFileSync, existsSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const deps = pkg.dependencies ?? {};
const names = Object.keys(deps);
if (names.length > 0) {
  console.error(`check:deps FAIL — runtime dependencies present: ${names.join(', ')}`);
  process.exit(1);
}
if (!existsSync(new URL('../package-lock.json', import.meta.url))) {
  console.error('check:deps FAIL — no package-lock.json (exact lock required by 07 §7.1)');
  process.exit(1);
}
console.log('check:deps PASS — zero runtime dependencies; package-lock.json present');
