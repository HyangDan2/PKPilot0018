/* Run the production build in preview; STATELIA_SITE can target Pages. */
const { strict: assert } = require('node:assert');
const { launchBrowser } = require('./e2e_browser.cjs');

(async () => {
  const { browser } = await launchBrowser();
  try {
    const base = process.env.STATELIA_SITE || 'http://127.0.0.1:4178/PKPilot0018/';
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 820 }, acceptDownloads: true });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    assert.equal((await page.goto(base))?.status(), 200);
    await page.getByTestId('lang-ko').click();
    await page.getByTestId('sample-button').click();
    await page.getByTestId('sample-regression').click();
    for (const width of [1440, 1280, 1200, 1100, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 820 });
      await page.waitForFunction(w => innerWidth === w, width);
      const bars = await page.getByTestId('toolbar').evaluate(toolbar => {
        const interactive = [...toolbar.querySelectorAll('button, .sheet-pill')].filter(el => el.getClientRects().length);
        return {
          client: toolbar.clientWidth, scroll: toolbar.scrollWidth,
          bad: interactive.filter(el => {
            const box = el.getBoundingClientRect();
            if (box.left < -1 || box.right > innerWidth + 1) return true;
            const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
            return !hit || !el.contains(hit);
          }).map(el => el.getAttribute('data-testid') || 'worksheet name'),
        };
      });
      assert(bars.scroll <= bars.client + 1 && !bars.bad.length, `${width}: ${JSON.stringify(bars)}`);
      console.log(`PASS · ${width}px Korean toolbar fits; all visible controls hit-test`);
    }
    const download = page.waitForEvent('download');
    await page.getByTestId('quick-export').click();
    assert.match((await download).suggestedFilename(), /\.csv$/i);
    const count = await page.locator('.ws-tab').count();
    await page.getByTestId('quick-newsheet').click();
    assert.equal(await page.locator('.ws-tab').count(), count + 1);
    console.log('PASS · 320px right-hand CSV and new sheet work without scrolling');

    await page.setViewportSize({ width: 1280, height: 700 });
    await page.getByTestId('ws-layout-tri').click();
    assert.equal(await page.locator('.workspace').getAttribute('data-layout'), 'tri');
    await page.setViewportSize({ width: 1100, height: 700 });
    await page.waitForFunction(() => document.querySelector('.workspace')?.getAttribute('data-layout') === 'classic');
    assert(await page.getByTestId('ws-layout-tri').isDisabled());
    assert.equal(await page.getByTestId('ws-layout-classic').getAttribute('aria-pressed'), 'true');
    await page.getByTestId('ws-layout-focus').click();
    assert.equal(await page.locator('.workspace').getAttribute('data-layout'), 'focus');
    await page.getByTestId('menu-button').click();
    assert(await page.getByTestId('kebab-ws-tri').isDisabled());
    await page.keyboard.press('Escape');
    console.log('PASS · toolbar reflects rendered layout and explains narrow-width fallback');

    await page.getByTestId('learn-sigrun').click();
    await page.getByTestId('tut-start-tutorial-rsm-001').click();
    await page.getByTestId('tutorial-start-isolated').click();
    await page.getByTestId('tutorial-dock').waitFor();
    const dock = await page.getByTestId('tutorial-dock').boundingBox();
    const toolbar = await page.getByTestId('toolbar').boundingBox();
    assert(dock && toolbar && dock.y >= toolbar.y + toolbar.height - 1);
    assert.deepEqual(errors, []);
    console.log('PASS · open tutorial dock begins below the wrapped toolbar');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
