/* Exercise the clipboard UI against the offline portable build with synthetic
   Excel clipboard MIME data. Run after: npm run build:portable */
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { launchBrowser } = require('./e2e_browser.cjs');

const artifact = path.resolve(process.env.PORTABLE || 'dist-portable/statelia-portable.html');

async function paste(target, text, html = '') {
  await target.evaluate((element, { text, html }) => {
    const data = new DataTransfer();
    if (text) data.setData('text/plain', text);
    if (html) data.setData('text/html', html);
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, { text, html });
}

(async () => {
  const { browser } = await launchBrowser();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, offline: true });
    await ctx.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: { readText: () => Promise.reject(new Error('test: clipboard denied')) },
    }));
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(pathToFileURL(artifact).href);
    const get = id => page.getByTestId(id);
    const cell = (row, col) => get('worksheet-grid').locator(`td[data-row="${row}"][data-col="${col}"]`);
    const name = (col) => get('worksheet-grid').locator(`th.ws-namehead[data-col="${col}"] input`);
    const expectCell = async (row, col, expected) => {
      await cell(row, col).waitFor({ state: 'visible' });
      assert.equal(await cell(row, col).getAttribute('title'), expected);
    };
    await cell(0, 0).click();
    await cell(0, 0).evaluate(el => el.closest('[data-testid="worksheet-grid"]').blur());
    await paste(page.locator('body'), 'Force\tTemperature\r\n1,200\t25.5\r\n2,350\t26');
    assert.equal(await name(0).inputValue(), 'Force');
    assert.equal(await name(1).inputValue(), 'Temperature');
    await expectCell(0, 0, '1200');
    await expectCell(1, 1, '26');
    console.log('PASS · unfocused worksheet accepts TSV, groups thousands and assigns headers');

    await paste(name(1), '', '<table><tr><td>Batch</td></tr><tr><td>17</td></tr><tr><td>18</td></tr></table>');
    assert.equal(await name(1).inputValue(), 'Batch');
    await expectCell(0, 1, '17');
    await expectCell(1, 1, '18');
    console.log('PASS · Name row accepts Excel HTML even without text/plain');

    await cell(2, 0).dblclick();
    await paste(get('cell-editor'), '42\t11\n43\t12');
    assert.equal(await get('cell-editor').count(), 0);
    await expectCell(2, 0, '42');
    await expectCell(3, 1, '12');
    console.log('PASS · active editor accepts rectangular paste without reverting the edited cell');

    await cell(4, 0).click();
    await get('menu-edit').click();
    await get('menu-item-paste').click();
    const fallback = get('quick-paste-dialog');
    await fallback.waitFor();
    await paste(get('quick-paste-textarea'), '1,024\n2,048');
    await fallback.waitFor({ state: 'detached' });
    await expectCell(4, 0, '1024');
    await expectCell(5, 0, '2048');
    await expectCell(4, 1, '');
    assert.deepEqual(errors, []);
    console.log('PASS · file:// denied Clipboard API falls back to capture dialog; single-column values stay in one column');

    await get('add-sheet-tab').click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.mobile-tabs [role=tab]').nth(1).click();
    await cell(0, 0).click();
    await paste(get('worksheet-grid'), 'Date\tLot\tMeasurement\n2026. 12. 8.\t00021\t1,200\n2026/12/9\t00344\t2,350.5');
    await expectCell(0, 0, '2026-12-08');
    await expectCell(0, 1, '00021');
    await expectCell(1, 2, '2350.5');
    assert.match(await get('ws-colhead-C1').innerText(), /-D/);
    assert.match(await get('ws-colhead-C2').innerText(), /-T/);
    assert.doesNotMatch(await get('ws-colhead-C3').innerText(), /-[DT]/);

    const label = 'A deliberately long column label for the small worksheet view';
    const value = 'This is the first line of the cell.\nHere is the rest of the original content.';
    await name(1).fill(label);
    await name(1).press('Enter');
    await cell(2, 1).click();
    await cell(2, 1).evaluate((el, value) => {
      const grid = el.closest('[data-testid="worksheet-grid"]');
      if (!grid) throw new Error('grid missing');
      const data = new DataTransfer();
      // A cell containing an embedded line break must survive Excel quoting.
      data.setData('text/plain', '"' + value + '"');
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, value);
    await expectCell(2, 1, value);
    assert.equal(await name(1).inputValue(), label);
    const content = cell(2, 1).locator('.ws-cell-content');
    const style = await content.evaluate((el) => ({
      wrap: getComputedStyle(el).whiteSpace, ellipsis: getComputedStyle(el).textOverflow,
      width: el.clientWidth, scroll: el.scrollWidth,
    }));
    assert.deepEqual([style.wrap, style.ellipsis], ['nowrap', 'ellipsis']);
    assert.ok(style.scroll > style.width);
    const long = await cell(2, 1).boundingBox();
    const normal = await cell(1, 1).boundingBox();
    assert.ok(long && normal && Math.abs(long.height - normal.height) < 1);
    assert.deepEqual(errors, []);
    console.log('PASS · narrow worksheet infers dates, text IDs and numeric columns; long text stays one visual line with original intact');

  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
