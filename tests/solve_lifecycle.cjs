/* Hold only secondary optimization to verify real-worker cancellation and usable primary results. */
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({headless: true});
  try {
    const page = await browser.newPage({acceptDownloads: true});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      const NativeWorker = window.Worker;
      window.heldSecondaryStages = 0; window.terminatedSolveWorkers = 0;
      window.Worker = class {
        constructor(...args) { this.native = new NativeWorker(...args); }
        set onmessage(value) { this.native.onmessage = value; }
        get onmessage() { return this.native.onmessage; }
        set onerror(value) { this.native.onerror = value; }
        get onerror() { return this.native.onerror; }
        postMessage(model) {
          if (['pairwiseSlopeObjective', 'averagePairwiseGap'].includes(model.optimize)) { window.heldSecondaryStages++; return; }
          this.native.postMessage(model);
        }
        terminate() { window.terminatedSolveWorkers++; this.native.terminate(); }
      };
    });
    await page.goto(process.env.PREVIEW_URL || 'http://127.0.0.1:8765');
    const ready = async count => {
      await page.waitForFunction(n => window.heldSecondaryStages >= n, count);
      await page.locator('#stop-improving').waitFor();
      assert.equal(await page.locator('#generate-button').isEnabled(), true);
      assert.equal(await page.locator('.actual-rank').count(), 8);
      assert.match(await page.locator('.generation-note').textContent(), /Improving separation/);
    };
    await page.locator('#generate-button').click();
    await ready(1);
    await page.locator('#stop-improving').click();
    await page.waitForFunction(() => window.terminatedSolveWorkers > 0);
    assert.equal(await page.locator('.actual-rank').count(), 8);
    assert.equal(await page.locator('#generate-button').isEnabled(), true);
    assert.equal(await page.locator('#stop-improving').count(), 0);
    // Load the exact user screenshot order, retaining only DeepSeek's first slot.
    await page.evaluate(() => {
      const data = window.ArbitraryAnalysis.data;
      const order = ['deepseek', 'astra', 'fable', 'neon', 'carbon', 'sol', 'opus', 'kimi'].map(part => data.default_model_ids.find(id => data.models.find(model => model.id === id).foundation_name.toLowerCase().includes(part)));
      localStorage.setItem('arbitrary-analysis-preview-v7-source-settings', JSON.stringify({selected: order, freeModelIds: order.slice(1)}));
    });
    await page.reload();
    await page.locator('#generate-button').click();
    await ready(1);
    const before = await page.evaluate(() => window.terminatedSolveWorkers);
    // A new request immediately terminates the held old worker and preserves the new result.
    await page.locator('#generate-button').click();
    await ready(2);
    assert.ok(await page.evaluate(n => window.terminatedSolveWorkers > n, before));
    const download = page.waitForEvent('download');
    await page.locator('#export-button').click();
    const fs = require('node:fs');
    const config = JSON.parse(fs.readFileSync(await (await download).path(), 'utf8'));
    assert.equal(config.result.secondaryOptimizationStatus, 'running');
    assert.equal(config.result.actual.length, 8);
    assert.equal(config.settings.maxWeight, .25);
    assert.equal(config.targetPositions.length, 1);
    assert.ok(config.result.weights.every(row => Number.isInteger(row.weightPercent) && row.weightPercent >= 5 && row.weightPercent <= 25));
    await page.locator('.visibility-toggle').first().click();
    await page.waitForFunction(() => window.terminatedSolveWorkers >= 2);
    assert.equal(await page.locator('#generate-button').isEnabled(), true);
    assert.equal(await page.locator('.actual-rank').count(), 0);
    assert.equal(await page.locator('#stop-improving').count(), 0);
    assert.deepEqual(errors, []);
    console.log('PASS: primary shown immediately; Generate stays usable; Stop, restart and ranking changes terminate real workers; stale requests cannot clear new results.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
