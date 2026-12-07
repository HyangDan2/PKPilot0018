/* Run against a combined Pages output at the real URL shape. With no
   override, verifies the public Pages deployment in a clean browser. */
const { strict: assert } = require('node:assert');
const { launchBrowser } = require('./e2e_browser.cjs');
const base = process.env.STATELIA_SITE || 'https://hyangdan2.github.io/PKPilot0018/';
const settings = 'sigrun.settings.v1';
const marker = JSON.stringify({ lang: 'en', theme: 'dark' });

(async () => {
  const { browser } = await launchBrowser();
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const ok = await page.goto(base);
    assert.equal(ok?.status(), 200);
    await page.getByTestId('menubar').waitFor();
    assert.doesNotMatch(await page.title(), /Statelia Beta/);
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), [settings, marker]);
    const beta = new URL('beta/', base);
    const resources = [];
    page.on('response', response => {
      const type = response.request().resourceType();
      if (type === 'script' || type === 'stylesheet') resources.push([response.url(), response.status()]);
    });
    const preview = await page.goto(beta.href);
    assert.equal(preview?.status(), 200);
    await page.getByTestId('menubar').waitFor();
    assert.match(await page.title(), /Statelia Beta/);
    assert(resources.some(([url]) => url.includes('/beta/assets/')));
    assert(resources.every(([url, code]) => url.startsWith(beta.href) && code === 200), JSON.stringify(resources));
    await page.waitForFunction(async () => (await indexedDB.databases()).some(db => db.name === 'statelia.beta.sigrun-workspace'));
    const state = await page.evaluate(async (key) => ({
      marker: localStorage.getItem(key),
      previewSettings: localStorage.getItem('statelia.beta.' + key),
      dbs: (await indexedDB.databases()).map(db => db.name),
    }), settings);
    assert.equal(state.marker, marker);
    assert(state.previewSettings, 'Beta settings were not written to the isolated key');
    assert(state.dbs.includes('sigrun-workspace') && state.dbs.includes('statelia.beta.sigrun-workspace'));
    assert.deepEqual(errors, []);
    console.log('PASS · root and beta: HTTP/assets, title, localStorage, IndexedDB isolation');
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
