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
    const toolbar = page.getByTestId('toolbar');
    const tip = page.getByRole('tooltip');
    await page.getByTestId('quick-desc').hover();
    await tip.waitFor();
    assert.equal(await tip.innerText(), await page.getByTestId('quick-desc').getAttribute('aria-label'));
    await page.mouse.move(600, 240);
    await tip.waitFor({ state: 'hidden' });
    await page.getByTestId('quick-desc').focus();
    await page.keyboard.press('Tab');
    await tip.waitFor();
    assert.equal(await tip.innerText(), await page.getByTestId('quick-imr').getAttribute('aria-label'));
    await page.keyboard.press('Escape');
    await tip.waitFor({ state: 'hidden' });
    console.log('PASS · localized icon tooltip works on hover and keyboard focus, and Escape dismisses it');
    for (const width of [1440, 1280, 1200, 1100, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 820 });
      await page.waitForFunction(w => innerWidth === w, width);
      const bars = await toolbar.evaluate(toolbar => {
        const buttons = [...toolbar.querySelectorAll('button')].filter(el => el.getClientRects().length);
        const visible = buttons.filter(el => {
          const box = el.getBoundingClientRect();
          const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
          return hit && el.contains(hit);
        });
        return {
          client: toolbar.clientWidth, scroll: toolbar.scrollWidth,
          lines: new Set(buttons.map(el => Math.round(el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2))).size,
          unlabelled: buttons.filter(el => !el.getAttribute('aria-label') || !!el.textContent?.trim()).length,
          visible: visible.length, buttons: buttons.length,
        };
      });
      assert(bars.scroll <= bars.client + 1 && bars.lines === 1 && !bars.unlabelled, `${width}: ${JSON.stringify(bars)}`);
      if (width >= 768) assert.equal(bars.visible, bars.buttons);
      console.log(`PASS · ${width}px Korean toolbar: aligned single icon row, no page overflow`);
    }
    const next = page.getByTestId('toolbar-scroll-next');
    const prev = page.getByTestId('toolbar-scroll-prev');
    await next.click();
    await page.waitForFunction(() => document.querySelector('[data-testid=toolbar-scroll-prev]')?.getAttribute('aria-disabled') !== 'true' && document.querySelector('[data-testid=toolbar-icon-strip]')?.scrollLeft > 1);
    assert(await prev.isEnabled());
    const fullyVisible = async id => page.getByTestId(id).evaluate(el => {
      const a = el.getBoundingClientRect();
      const b = el.closest('.tb-scroll').getBoundingClientRect();
      return a.left >= b.left - 1 && a.right <= b.right + 1;
    });
    assert(await fullyVisible('quick-newsheet'));
    assert(await fullyVisible('quick-export'));
    assert.equal(await page.getByTestId('ws-switch').isVisible(), false);
    const download = page.waitForEvent('download');
    await page.getByTestId('quick-export').click();
    assert.match((await download).suggestedFilename(), /\.csv$/i);
    const count = await page.locator('.ws-tab').count();
    await page.getByTestId('quick-newsheet').click();
    assert.equal(await page.locator('.ws-tab').count(), count + 1);
    await prev.click();
    await page.waitForFunction(() => document.querySelector('[data-testid=toolbar-icon-strip]')?.scrollLeft < 1);
    await page.getByTestId('sample-button').click();
    await page.getByTestId('sample-menu').waitFor();
    await page.keyboard.press('Escape');
    await page.getByTestId('sample-menu').waitFor({ state: 'hidden' });
    console.log('PASS · 320px scrolling reveals the rightmost icons and CSV/new sheet work; sample menu still opens');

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
    const barBox = await toolbar.boundingBox();
    assert(dock && barBox && dock.y >= barBox.y + barBox.height - 1);
    assert.deepEqual(errors, []);
    console.log('PASS · open tutorial dock begins below the one-row toolbar');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
