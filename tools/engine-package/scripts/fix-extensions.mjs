// Build step: make tsc's extensionless relative imports Node-ESM-safe.
// The branch sources import './x' (bundler resolution, as in the app's
// tsconfig). tsc preserves those specifiers verbatim in dist. Node ESM
// requires an explicit extension, so after `tsc` this script rewrites
// relative imports in dist/**/*.js and dist/**/*.d.ts to './x.js'.
// It only touches specifiers that resolve to a file in dist; type-only
// and package imports are left alone. Run as part of `npm run build`.
import { readdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';

const dist = new URL('../dist', import.meta.url).pathname;
let changed = 0;

function walk(dir) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p);
    else if (p.endsWith('.js') || p.endsWith('.d.ts')) { fix(p); fixMetaEnv(p); }
  }
}

function fix(file) {
  const text = readFileSync(file, 'utf8');
  const out = text.replace(
    /((?:import|export)\s[^'"]*?from\s*['"])(\.[^'"]+)(['"])/g,
    (m, pre, spec, post) => {
      if (spec.endsWith('.js') || spec.endsWith('.json')) return m;
      const base = join(dirname(file), spec);
      if (existsSync(base + '.js') || existsSync(base + '.d.ts') || existsSync(join(base, 'index.js'))) {
        changed += 1;
        return pre + spec + '.js' + post;
      }
      return m;
    },
  );
  // Dynamic import('...') forms, if any.
  const out2 = out.replace(
    /(import\(\s*['"])(\.[^'"]+)(['"]\s*\))/g,
    (m, pre, spec, post) => {
      if (spec.endsWith('.js')) return m;
      const base = join(dirname(file), spec);
      if (existsSync(base + '.js')) {
        changed += 1;
        return pre + spec + '.js' + post;
      }
      return m;
    },
  );
  if (out2 !== text) writeFileSync(file, out2);
}

// `import.meta.env` (Vite build-time env) is `undefined` in plain Node ESM,
// so `import.meta.env.VITE_EDITION` in config/product.js would throw at
// import time. The branch source is Vite-built and never runs raw in Node.
// Rewrite the emitted JS only (sources untouched) to a null-safe read:
// `(import.meta.env ?? {})`. In a Vite consumer build the env object is
// still honoured; in plain Node every access falls back to the defaults.
function fixMetaEnv(file) {
  if (!file.endsWith('.js')) return;
  const text = readFileSync(file, 'utf8');
  if (!text.includes('import.meta.env')) return;
  const out = text.replaceAll('import.meta.env', '(import.meta.env ?? {})');
  if (out !== text) {
    writeFileSync(file, out);
    metaEnvFixed += 1;
  }
}

let metaEnvFixed = 0;

walk(dist);
console.log(`fix-extensions: rewrote ${changed} relative import specifier(s) in dist/; null-guarded import.meta.env in ${metaEnvFixed} file(s)`);
