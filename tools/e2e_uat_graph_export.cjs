/* Run this against the network-disconnected portable build.
   npm run build:portable && node tools/e2e_uat_graph_export.cjs
   Optional PORTABLE (artifact path), SHOTS (screenshot directory), CHROME_PATH. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { launchBrowser } = require('./e2e_browser.cjs');

const artifact = path.resolve(process.env.PORTABLE || 'dist-portable/statelia-portable.html');
const shots = process.env.SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

function pngMetric(bytes) {
  assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
  for (let offset = 8; offset + 12 < bytes.length;) {
    const count = bytes.readUInt32BE(offset);
    const type = bytes.subarray(offset + 4, offset + 8).toString();
    if (type === 'pHYs') return {
      dpi: Math.round(bytes.readUInt32BE(offset + 8) * 0.0254),
      width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20),
    };
    offset += count + 12;
  }
  throw new Error('PNG has no DPI metadata');
}

(async () => {
  assert.ok(fs.existsSync(artifact), artifact);
  const { browser } = await launchBrowser();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, offline: true, acceptDownloads: true });
    const requests = [], errors = [];
    await ctx.route(/^https?:\/\//, (route) => { requests.push(route.request().url()); return route.abort(); });
    // Deterministic denial test: copying must fall back to the same requested PNG.
    await ctx.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: { write: () => Promise.reject(new Error('test: clipboard denied')) },
    }));
    const page = await ctx.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(pathToFileURL(artifact).href);
    const get = id => page.getByTestId(id);
    const click = id => get(id).click({ timeout: 10000 });
    const dialog = get('graph-export-dialog');
    const download = async (id) => {
      const [event] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), click(id)]);
      return { name: event.suggestedFilename(), data: fs.readFileSync(await event.path()) };
    };
    await click('lang-ko');
    await click('sample-button');
    await click('sample-process');
    await click('quick-hist');
    await click('slot-variable');
    await click('var-C1');
    await click('add-selected');
    await click('dialog-ok');
    await get('chart-frame').first().hover();
    assert.equal(await get('chart-copy').count(), 0);
    await get('chart-export').first().click();
    await dialog.waitFor();
    assert.match(await dialog.innerText(), /그래프 내보내기/);
    assert.equal(await get('ge-dpi').inputValue(), '300');
    assert.equal(await get('ge-advanced').getAttribute('open'), null);
    await get('ge-format').selectOption('svg');
    const chartSvg = await download('ge-download');
    assert.match(chartSvg.name, /\.svg$/);
    assert.match(chartSvg.data.toString(), /class="chart-svg chart-export"/);
    await get('ge-format').selectOption('png');
    await get('ge-dpi').selectOption('600');
    assert.deepEqual(pngMetric((await download('ge-download')).data), { dpi: 600, width: 3780, height: 2362 });
    await get('ge-dpi').selectOption('300');
    assert.deepEqual(pngMetric((await download('ge-copy')).data), { dpi: 300, width: 1890, height: 1181 });
    if (shots) await dialog.screenshot({ path: path.join(shots, 'statelia-graph-export.png') });
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    console.log('PASS · Single chart SVG, 600 DPI PNG, 300 DPI copy fallback; one export control');

    await click('menu-graph');
    await click('menu-item-graphLayout');
    await get('graph-layout').waitFor();
    await get('gl-library-select').selectOption('0');
    await click('gl-place-chart');
    assert.equal(await get('gl-add-text').isVisible(), false);
    await click('gl-add-figure-label');
    const label = page.locator('[data-kind=figure-label]');
    assert.equal(await label.innerText(), '(a)');
    const origin = await label.boundingBox();
    assert.ok(origin && origin.width > 0);
    assert.equal(await label.evaluate(node => getComputedStyle(node).userSelect), 'none');
    await page.mouse.move(origin.x + 10, origin.y + 10);
    await page.mouse.down();
    await page.mouse.move(origin.x + 40, origin.y + 25, { steps: 6 });
    assert.equal(await page.evaluate(() => window.getSelection()?.toString() ?? ''), '');
    await page.mouse.up();
    const moved = await label.boundingBox();
    assert.ok(moved && Math.abs(moved.x - origin.x) > 4, 'the label must still move on pointer drag');

    await page.keyboard.press('Delete');
    assert.equal(await label.count(), 0);
    await click('gl-undo');
    assert.equal(await label.count(), 1);
    await label.click();
    await click('gl-properties-open');
    const input = get('gl-inspector').locator('input:not([type=number]):not([type=checkbox])').first();
    await input.fill('A');
    assert.notEqual(await input.evaluate(node => getComputedStyle(node).userSelect), 'none');

    await input.press('End');
    await input.press('Backspace');
    assert.equal(await input.inputValue(), '');
    assert.equal(await label.count(), 1);
    await click('gl-delete');
    assert.equal(await label.count(), 0);
    await click('gl-undo');
    assert.equal(await label.count(), 1);
    await click('gl-tools-open');
    await get('gl-tool-group').selectOption('style');
    const chart = page.locator('[data-kind=chart] .chart-svg');
    const before = await chart.locator('[data-chart-role=chart-bg]').evaluateAll(nodes => nodes[0]?.getAttribute('fill'));
    await get('gl-style-preset').selectOption('dark');
    assert.equal(await chart.getAttribute('data-chart-style'), 'dark');
    assert.notEqual(before, '#0f172a');
    assert.equal(await chart.locator('[data-chart-role=chart-bg]').getAttribute('fill'), '#0f172a');
    await get('gl-tool-group').selectOption('page');
    await get('gl-page-preset').selectOption('a4-portrait');
    await click('gl-tools-open');
    if (shots) await get('graph-layout').screenshot({ path: path.join(shots, 'statelia-layout-editor-desktop.png') });
    await click('gl-export-open');
    await dialog.waitFor();
    assert.equal(await get('ge-format').inputValue(), 'png');
    assert.equal(await get('ge-dpi').inputValue(), '300');
    const layoutPng = await download('ge-download');
    assert.match(layoutPng.name, /300dpi\.png$/);
    assert.deepEqual(pngMetric(layoutPng.data), { dpi: 300, width: 2480, height: 3508 });
    await get('ge-format').selectOption('svg');
    const layoutSvg = await download('ge-download');
    assert.match(layoutSvg.data.toString(), /class="sigrun-figure" width="210mm" height="297mm"/);
    assert.match(layoutSvg.data.toString(), /data-chart-role="chart-bg"[^>]+fill="#0f172a"/);
    await get('ge-advanced').locator('summary').click();
    await get('ge-physical-width').fill('185');
    const resized = await download('ge-download');
    assert.match(resized.data.toString(), /width="185mm" height="297mm" viewBox="0 0 210 297"/);
    assert.match(await get('gl-page-label').innerText(), /210×297/);
    await get('ge-dpi').selectOption('150');
    assert.deepEqual(pngMetric((await download('ge-copy')).data), { dpi: 150, width: 1093, height: 1754 });
    await page.setViewportSize({ width: 390, height: 844 });
    const box = await dialog.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 390);
    if (shots) await dialog.screenshot({ path: path.join(shots, 'statelia-layout-export-mobile.png') });
    await click('ge-close');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await get('graph-layout').count(), 1);
    const toolbar = await get('gl-library-select').boundingBox();
    assert.ok(toolbar && toolbar.x >= 0 && toolbar.x + toolbar.width <= 390);
    assert.equal(await get('gl-add-figure-label').isVisible(), true);
    assert.equal(await get('gl-add-text').isVisible(), false);
    if (shots) await get('graph-layout').screenshot({ path: path.join(shots, 'statelia-layout-editor-mobile.png') });
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, []);
    console.log('PASS · Collapsed controls, one-click label, Delete key/button and undo, text editing, visible/exported style, SVG/PNG and mobile fit');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
