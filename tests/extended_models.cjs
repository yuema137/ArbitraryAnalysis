/* Verify optional source-published releases without changing the default cohort. */
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1366,height:768}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(process.env.PREVIEW_URL || 'http://127.0.0.1:8765');
    await page.locator('.model-row').first().waitFor();
    assert.equal(await page.locator('.model-row').count(), 8);
    assert.equal(await page.evaluate(() => {
      const data = JSON.parse(document.getElementById('dataset').textContent);
      return data.models.filter(model => model.effort === 'source-reported').length;
    }), require('../data/cohorts/tracked-models.json').models.length, 'Every tracked release needs an optional published-settings comparison');
    const additions = await page.evaluate(() => {
      const data = JSON.parse(document.getElementById('dataset').textContent);
      return ['Grok 4.7', 'GLM-5.4'].map(name => {
        const model = data.models.find(model => model.foundation_name === name && model.effort === 'source-reported');
        if (!model) throw new Error(`Missing published-settings model: ${name}`);
        const tables = data.benchmarks.filter(table => Number.isFinite(table.scores[model.id]));
        return {name, id:model.id, isDefault:data.default_model_ids.includes(model.id), tables:tables.length};
      });
    });
    for (const model of additions) {
      assert.equal(model.isDefault, false);
      assert.ok(model.tables > 0);
      await page.locator('#add-model-button').click();
      await page.locator('#model-search').fill(model.name);
      await page.locator(`[data-add="${model.id}"]`).click();
      const row = page.locator(`.model-row[data-id="${model.id}"]`);
      assert.equal(await row.count(),1);
      assert.ok((await row.locator('.effort-select').inputValue()) === model.id);
      assert.ok((await row.locator('.effort-select option:checked').textContent()).trim().length > 0);
      await page.locator('#model-dialog').evaluate(dialog => dialog.close());
    }
    assert.equal(await page.locator('.model-row').count(),10);
    await page.reload();
    await page.locator('.model-row').first().waitFor();
    assert.equal(await page.locator('.model-row').count(),10);
    assert.deepEqual(errors,[]);
    console.log('PASS: Grok and GLM published-settings views are addable, display effort, persist, and leave the original eight defaults unchanged.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
