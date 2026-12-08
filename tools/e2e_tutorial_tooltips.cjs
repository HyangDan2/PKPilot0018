/* Open the actual offline artifact to verify the tutorial coachmark end to end.
 * Run: PORTABLE=dist-portable/statelia-portable.html node tools/e2e_tutorial_tooltips.cjs */
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { launchBrowser } = require('./e2e_browser.cjs');

const file = path.resolve(process.env.PORTABLE || 'dist-portable/statelia-portable.html');
const tip = 'tut-action-tooltip';
const click = (page, id) => page.getByTestId(id).click();
const hidden = (page) => page.getByTestId(tip).waitFor({ state: 'hidden' });
async function guided(page, id) {
  const target = page.getByTestId(id);
  await page.locator(`[data-testid="${tip}"][data-target="${id}"]`).waitFor({ state: 'visible' });
  assert.equal(await target.getAttribute('aria-describedby'), 'tutorial-action-tooltip');
  const box = await page.getByTestId(tip).boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= page.viewportSize().width + 1, 'tooltip remains in viewport');
  await target.click({ trial: true });
}

async function guidePoolStep(browser, name) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const page = await ctx.newPage();
    page.setDefaultTimeout(7500);
    await page.goto(pathToFileURL(file).href);
    await click(page, 'learn-sigrun');
    await click(page, 'tut-start-tutorial-doe-reduction-001');
    await click(page, 'tutorial-start-isolated');
    await click(page, 'tut-action-load-sample');
    await click(page, 'tut-action-open-help');
    await click(page, 'help-center-close');
    await click(page, 'tut-action-open-analysis');
    await click(page, 'dialog-ok');
    await page.locator('[data-testid="tutorial-step"][data-step-id="pool"]').waitFor();
    await click(page, 'tut-action-open-analysis');
    await guided(page, 'model-edit');
    await click(page, 'model-edit');
    await guided(page, 'mt-hierarchy');
    await page.getByTestId('mt-hierarchy').selectOption('unrestricted');
    await guided(page, 'mt-pool-B|C');
    await click(page, 'mt-pool-B|C');
    await guided(page, 'mt-approve');
    await page.getByTestId('mt-approve').check();
    await guided(page, 'mt-save');
    await click(page, 'mt-save');
    await guided(page, 'dialog-ok');
    await click(page, 'dialog-ok');
    assert.equal(await page.getByTestId('model-terms-dialog').count(), 0);
    console.log(`PASS · ${name} DOE pooling: editor → hierarchy → B×C → approval → apply → run`);
  } finally { await ctx.close(); }
}

async function main() {
  const { browser, name } = await launchBrowser();
  try {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const ctx = await browser.newContext({ viewport, isMobile: viewport.width < 700, hasTouch: viewport.width < 700 });
      try {
        const page = await ctx.newPage();
        page.setDefaultTimeout(7500);
        const errors = [];
        const requests = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        page.on('request', (r) => { if (/^https?:/.test(r.url())) requests.push(r.url()); });
        page.on('dialog', (d) => void d.accept());
        await page.goto(pathToFileURL(file).href);
        assert.equal(await page.getByTestId(tip).count(), 0, 'no coachmark outside practice');
        await click(page, 'learn-sigrun');
        await click(page, 'tut-start-tutorial-start-001');
        await click(page, 'tutorial-start-isolated');
        await guided(page, 'tut-action-load-sample');
        if (viewport.width >= 700) {
          await click(page, 'tut-pause');
          await hidden(page);
          assert.equal(await page.getByTestId('tut-action-load-sample').getAttribute('aria-describedby'), null);
          await click(page, 'tut-pause');
          await guided(page, 'tut-action-load-sample');
        }
        await click(page, 'tut-collapse');
        await hidden(page);
        await click(page, 'tut-expand');
        await guided(page, 'tut-action-load-sample');
        await click(page, 'tut-action-load-sample');
        await guided(page, 'tut-action-open-analysis');
        await click(page, 'tut-action-open-analysis');
        await guided(page, 'dialog-ok');
        await click(page, 'dialog-ok');
        await guided(page, 'tut-action-open-help');
        await click(page, 'tut-action-open-help');
        const help = page.getByTestId('help-center-close');
        await help.waitFor();
        await click(page, 'help-center-close');
        await guided(page, 'tut-manual-complete');
        await click(page, 'tut-manual-complete');
        await hidden(page);
        assert.deepEqual(errors, []);
        assert.deepEqual(requests, []);
        console.log(`PASS · ${name} ${viewport.width}px offline: active target, dialog handoff, collapse and easy click-through`);
      } finally { await ctx.close(); }
    }
    await guidePoolStep(browser, name);
  } finally { await browser.close(); }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
