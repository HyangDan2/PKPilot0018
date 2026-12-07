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
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
