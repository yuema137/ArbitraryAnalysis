/* Partial-position UI checks; source injection avoids rebuilding the shared preview. */
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
(async () => {
  const root = path.resolve(__dirname, '..');
  const output = require('node:path').join(require('node:os').tmpdir(), 'aa-partial-preview');
  fs.mkdirSync(output, {recursive:true});
  const browser = await chromium.launch({headless:true});
  try {
    for (const viewport of [{width:1366,height:768},{width:390,height:844}]) {
      const page = await browser.newPage({viewport, acceptDownloads:true});
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      if (process.env.INJECT_SOURCE === '1') await page.route('**/*', async route => {
        if (route.request().resourceType() !== 'document') return route.continue();
        const response = await route.fetch();
        let html = await response.text();
        const start = html.indexOf('/* Standalone browser app.');
        assert.ok(start > 0);
        const end = html.indexOf('</script>', start);
        html = html.slice(0,start) + fs.readFileSync(path.join(root,'web/app.js'),'utf8') + '\n' + html.slice(end);
        html = html.replace('</style>', fs.readFileSync(path.join(root,'web/style.css'),'utf8') + '</style>');
        await route.fulfill({response, body:html});
      });
      const url = process.env.PREVIEW_URL || 'http://127.0.0.1:8765';
      await page.goto(url);
      await page.locator('.model-row').first().waitFor();
      const ids = await page.locator('.model-row').evaluateAll(rows => rows.map(row => row.dataset.id));
      const kimi = await page.locator('.model-row[data-brand="kimi"]').getAttribute('data-id');
      assert.equal(ids.length,8);
      assert.equal(await page.locator('.effort-select').evaluateAll(controls => controls.some(control => /Published|Undisclosed|Default/.test(control.selectedOptions[0].textContent))), false);
      assert.ok(await page.locator('.effort-select').evaluateAll(controls => controls.every(control => control.selectedOptions[0].textContent.trim().length > 0)), 'Measured levels must remain visible for supported default models');
      assert.equal(await page.locator('.visibility-toggle').count(),8);
      for (const id of ids.filter(id => id !== kimi)) await page.locator(`[data-id="${id}"] .visibility-toggle`).click();
      assert.equal(await page.locator('.is-free').count(),7);
      assert.equal(await page.locator('.visibility-toggle[aria-pressed="true"]').count(),7);
      const initialPosition = ids.indexOf(kimi) + 1;
      assert.equal(await page.locator(`[data-id="${kimi}"] .target-slot`).textContent(),String(initialPosition));
      if (viewport.width > 800) {
        for (let i=1;i<initialPosition;i++) await page.locator(`[data-id="${kimi}"] [data-action="up"]`).click();
      } else {
        // Keep the list away from the viewport edges: Chromium auto-scrolls a drag near an edge, which moved the
        // drop point when wider fonts (Linux CI) put the first row at the top of the screen. Dropping in the upper
        // quarter of the first row still means "insert first" (showDropPosition compares with each row's middle).
        // The page uses smooth scrolling, so scroll instantly and wait until nothing moves before dragging;
        // otherwise a scroll still animating from the clicks above shifts the drop point.
        await page.locator('#ranking-list').evaluate(async list => {
          list.scrollIntoView({block:'center', behavior:'instant'});
          let last = null, still = 0;
          while (still < 3) {
            await new Promise(requestAnimationFrame);
            const now = `${scrollY}:${list.getBoundingClientRect().top}`;
            still = now === last ? still + 1 : 0;
            last = now;
          }
        });
        const firstRow = await page.locator('.model-row').first().boundingBox();
        await page.locator(`[data-id="${kimi}"] .drag-handle`).dragTo(page.locator('.model-row').first(),{targetPosition:{x:8,y:Math.round(firstRow.height/4)}});
      }
      assert.equal(await page.locator('.model-row').first().getAttribute('data-id'),kimi);
      assert.equal(await page.locator('.model-row').first().locator('.target-slot').textContent(),'1');
      await page.reload();
      await page.locator('.is-free').first().waitFor();
      assert.equal(await page.locator('.is-free').count(),7);
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('arbitrary-analysis-preview-v7-source-settings')));
      assert.equal(saved.freeModelIds.length,7);
      assert.equal(saved.selected[0],kimi);
      assert.ok(!saved.freeModelIds.includes(kimi));
      const geometry = await page.evaluate(() => ({width:document.documentElement.scrollWidth, row:document.querySelector('.model-row').getBoundingClientRect().height, generate:document.getElementById('generate-button').getBoundingClientRect().bottom}));
      assert.ok(geometry.width <= viewport.width);
      assert.ok(geometry.generate <= viewport.height);
      assert.equal(geometry.row,viewport.width > 800 ? 40 : 42);
      await page.screenshot({path:path.join(output,`partial-${viewport.width}.png`)});
      const download = page.waitForEvent('download');
      await page.locator('#export-button').click();
      const config = JSON.parse(fs.readFileSync(await (await download).path(),'utf8'));
      assert.equal(config.rankingMode,'partial');
      assert.deepEqual(config.targetPositions,[{id:kimi,position:1}]);
      assert.equal(config.settings.freeModelIds.length,7);
      assert.equal(config.targetRanking.length,8);
      const freeRow = page.locator('.model-row.is-free').first();
      const oldId = await freeRow.getAttribute('data-id');
      const configurations = await freeRow.locator('option').evaluateAll(options => options.map(option => option.value));
      const replacement = configurations.find(id => id !== oldId && !saved.selected.includes(id));
      if (replacement) {
        await freeRow.locator('select').selectOption(replacement);
        assert.equal(await page.locator(`[data-id="${replacement}"].is-free`).count(),1);
        const changed = await page.evaluate(() => JSON.parse(localStorage.getItem('arbitrary-analysis-preview-v7-source-settings')));
        assert.ok(changed.freeModelIds.includes(replacement));
        assert.ok(!changed.freeModelIds.includes(oldId));
      }
      await page.locator('.model-row.is-free .visibility-toggle').first().click();
      assert.equal(await page.locator('.is-free').count(),6);
      await page.locator('#reset-button').click();
      assert.equal(await page.locator('.is-free').count(),0);
      const reset = await page.evaluate(() => JSON.parse(localStorage.getItem('arbitrary-analysis-preview-v7-source-settings')));
      assert.deepEqual(reset.freeModelIds,[]);
      assert.deepEqual(errors,[]);
      await page.close();
    }
    console.log('Partial UI passed desktop/mobile: absolute slots, Hide/Show, persistence, effort swap, JSON metadata, reset, geometry, recorded effort levels.');
  } finally { await browser.close(); }
})().catch(error => {console.error(error);process.exitCode=1;});
