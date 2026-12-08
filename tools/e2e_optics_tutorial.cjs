/* Exercise the real offline tutorial picker and Display Optics coachmarks.
 * PORTABLE=/path/to/built.html node tools/e2e_optics_tutorial.cjs */
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { launchBrowser } = require('./e2e_browser.cjs');

const file = path.resolve(process.env.PORTABLE || 'dist-portable/statelia-portable.html');
const click = (page, id) => page.getByTestId(id).click();
const step = (page, id) => page.locator(`[data-testid="tutorial-step"][data-step-id="${id}"]`);
const desc = 'tut-action-open-analysis';
const scatter = 'tut-preset-preset-scatter-luminance-current';

async function guidance(page, id, pattern) {
  const tip = page.locator(`[data-testid="tut-action-tooltip"][data-target="${id}"]`);
  await tip.waitFor();
  if (pattern) assert.match(await tip.innerText(), pattern);
  const action = page.getByTestId(id);
  assert.equal(await action.getAttribute('aria-describedby'), 'tutorial-action-tooltip');
  await action.click({ trial: true });
}

async function checkPicker(page, mobile) {
  const modal = page.getByTestId('tutorial-library');
  const metrics = await modal.evaluate((node) => {
    const body = node.querySelector('.tutorial-body');
    const list = node.querySelector('.tut-list');
    const bounds = body.getBoundingClientRect();
    const cards = Array.from(list.querySelectorAll('.tut-card'));
    const boxes = cards.map((card) => card.getBoundingClientRect());
    return {
      cardCount: cards.length,
      columns: new Set(boxes.map((box) => Math.round(box.left))).size,
      noHorizontalOverflow: body.scrollWidth <= body.clientWidth + 1 && list.scrollWidth <= list.clientWidth + 1,
      cardsWithinBody: boxes.every((box) => box.left >= bounds.left - 1 && box.right <= bounds.right + 1),
      eachCardHasStart: cards.every((card) => {
        const button = card.querySelector('button[data-testid^="tut-start-"]');
        return button && button.getBoundingClientRect().height >= 30;
      }),
    };
  });
  assert.ok(metrics.cardCount >= 13);
  assert.ok(metrics.noHorizontalOverflow && metrics.cardsWithinBody, JSON.stringify(metrics));
  assert.ok(metrics.eachCardHasStart);
  assert.ok(mobile ? metrics.columns === 1 : metrics.columns >= 2, JSON.stringify(metrics));
  const last = modal.locator('.tut-card').last();
  await last.locator('button[data-testid^="tut-start-"]').click({ trial: true });
  await modal.locator('.tutorial-body').evaluate((el) => { el.scrollTop = 0; });
}

async function run(browser, viewport) {
  const mobile = viewport.width < 700;
  const ctx = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile });
  try {
    const page = await ctx.newPage();
    page.setDefaultTimeout(7500);
    const errors = [];
    const external = [];
    page.on('pageerror', (err) => errors.push(String(err)));
    page.on('request', (req) => { if (/^https?:/.test(req.url())) external.push(req.url()); });
    await page.goto(pathToFileURL(file).href);
    await click(page, 'learn-sigrun');
    if (!process.env.SKIP_PICKER) await checkPicker(page, mobile);
    await click(page, 'tut-start-tutorial-rsm-001');
    await click(page, 'tutorial-start-isolated');
    await click(page, 'tut-action-load-sample');

    await step(page, 'explore').waitFor();
    await guidance(page, desc);
    await click(page, desc);
    await click(page, 'dialog-ok');
    await step(page, 'explore').waitFor();
    await guidance(page, scatter, /Luminance|휘도/i);
    assert.equal(await page.getByTestId('tut-paired-actions').locator('button').first().getAttribute('data-testid'), scatter);
    assert.equal(await page.getByTestId(desc).getAttribute('aria-describedby'), null);
    await click(page, scatter);
    await guidance(page, 'dialog-ok');
    await click(page, 'dialog-ok');

    await step(page, 'fit-models').waitFor();
    await guidance(page, desc, /Luminance|휘도/i);
    assert.equal(await page.getByTestId(desc).getAttribute('data-preset-id'), 'preset-rsm-luminance');
    await click(page, desc);
    await guidance(page, 'dialog-ok');
    assert.match(await page.getByTestId('slot-response').innerText(), /Luminance|휘도/i);
    await click(page, 'dialog-ok');
    await guidance(page, desc, /Power Consumption|소비전력/i);
    assert.equal(await page.getByTestId(desc).getAttribute('data-preset-id'), 'preset-rsm-power');
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    console.log(`PASS · ${viewport.width}px offline: responsive picker, Descriptives → Luminance scatter → Luminance fit → Power fit`);
  } finally { await ctx.close(); }
}

async function main() {
  const { browser } = await launchBrowser();
  try {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) await run(browser, viewport);
  } finally { await browser.close(); }
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
