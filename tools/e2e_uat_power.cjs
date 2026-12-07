/* Load the production build in preview: npm run build && npm run preview.
   Set STATELIA_URL if the preview uses a different base path or port. */
const { strict: assert } = require('node:assert');
const { launchBrowser } = require('./e2e_browser.cjs');

(async () => {
  const { browser } = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(process.env.STATELIA_URL || 'http://localhost:4178/PKPilot0018/');
    await page.getByTestId('menu-stat').click();
    await page.getByRole('menuitem', { name: /Power and Sample Size|검정력과 표본 크기/ }).hover();
    await page.getByTestId('menu-item-poweranova').click();
    const dialog = page.getByTestId('analysis-dialog');
    assert.equal(await dialog.getByTestId('variable-list').count(), 0);
    assert.equal(await dialog.getByTestId('field-n').count(), 0);
    await dialog.getByTestId('field-solveFor').selectOption('power');
    assert.equal(await dialog.getByTestId('field-power').count(), 0);
    await dialog.getByTestId('field-n').fill('20');
    await dialog.getByTestId('field-difference').fill('40');
    await dialog.getByTestId('field-sd').fill('30');
    await dialog.getByTestId('field-alpha').fill('0.5');
    await dialog.getByTestId('dialog-ok').click();
    await page.getByTestId('out-card').getByText('0.5%', { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS · One-way ANOVA menu → parameter-only dialog → Alpha (%) 0.5% → result');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
