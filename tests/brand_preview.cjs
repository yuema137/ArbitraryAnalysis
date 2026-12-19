/* Verify AA recognition and compact geometry. INJECT_SOURCE=1 tests unbuilt source. */
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

(async () => {
  const root = path.resolve(__dirname, '..');
  const output = process.env.BRAND_SCREENSHOT_DIR || require('node:path').join(require('node:os').tmpdir(), 'aa-brand-preview');
  fs.mkdirSync(output, {recursive: true});
  const browser = await chromium.launch({headless: true});
  const findings = [];
  try {
    for (const viewport of [{width:1366,height:768}, {width:1440,height:900}, {width:390,height:844}]) {
      const page = await browser.newPage({viewport});
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(process.env.PREVIEW_URL || 'file://' + path.join(root, 'preview/index.html'));
      await page.locator('.model-row').first().waitFor();
      if (process.env.INJECT_SOURCE === '1') {
        await page.addStyleTag({content:fs.readFileSync(path.join(root, 'web/style.css'), 'utf8')});
        await page.addScriptTag({content:fs.readFileSync(path.join(root, 'web/chart.js'), 'utf8')});
      }
      const geometry = await page.evaluate(() => {
        const box = selector => {
          const element = document.querySelector(selector), rect = element.getBoundingClientRect();
          return {left:rect.left,top:rect.top,right:rect.right,bottom:rect.bottom,width:rect.width,height:rect.height,font:parseFloat(getComputedStyle(element).fontSize)};
        };
        return {brand:box('.brand'),mark:box('.site-header .aa-mark'),wordmark:box('.brand-copy strong'),generate:box('#generate-button'),row:box('.model-row'),pageWidth:document.documentElement.scrollWidth};
      });
      assert.equal(await page.locator('#page-title').textContent(), '100% Customized analysis of AI');
      assert.equal(await page.locator('.brand-copy strong').textContent(), 'Arbitrary Analysis');
      assert.equal(await page.locator('.brand-copy small').count(), 0, 'no subtitle under the wordmark');
      assert.ok(geometry.pageWidth <= viewport.width + 1, 'Branding must not create horizontal page overflow');
      assert.ok(geometry.brand.left >= 0 && geometry.brand.right <= viewport.width, 'Full wordmark must remain visible');
      if (viewport.width > 800) assert.ok(geometry.row.height <= 41, 'Branding must preserve compact desktop model rows');
      assert.ok(geometry.mark.width >= (viewport.width > 800 ? 72 : 54), 'Rheostat mark should be visually prominent');
      assert.ok(geometry.wordmark.font >= (viewport.width > 800 ? 30 : 25), 'Full project name should be prominent');
      if (viewport.width > 800) assert.ok(geometry.generate.bottom <= viewport.height, 'Generate must remain in the first desktop viewport');
      await page.screenshot({path:path.join(output, `header-${viewport.width}.png`)});

      await page.locator('#generate-button').click();
      await page.locator('#chart-preview > svg').waitFor({timeout:65000});
      // Background refinement can still reflow the result text; measure the settled layout.
      await page.locator('#result-section:not([data-refining="true"])').waitFor({timeout:65000});
      // The app smooth-scrolls to the result after generating; let that finish before positioning the studio.
      await page.waitForFunction(() => new Promise(resolve => { const y = scrollY; setTimeout(() => resolve(Math.abs(scrollY - y) < 1), 400); }), null, {timeout: 10000});
      await page.locator('#chart-section').evaluate(element => element.scrollIntoView({behavior:'instant',block:'start'}));
      const report = page.locator('#chart-preview > svg');
      assert.equal(await report.getAttribute('viewBox'), '0 0 1440 840');
      const masthead = report.locator('#aa-report-brand');
      await masthead.waitFor();
      assert.equal(await masthead.locator('image').getAttribute('width'), '64');
      assert.equal(await masthead.locator('text').first().textContent(), 'Arbitrary Analysis');
      assert.equal(await masthead.locator('text').first().getAttribute('font-size'), '36');
      const metadata = JSON.parse(await report.locator('metadata').textContent());
      assert.equal(metadata.project, 'Arbitrary Analysis');
      assert.equal(metadata.presentation.brandMasthead, 'original-rheostat-seal-and-editorial-wordmark');
      const fit = await page.locator('#chart-section').evaluate(element => {
        const card = element.getBoundingClientRect(), svg = element.querySelector('svg').getBoundingClientRect();
        return {top:card.top,bottom:card.bottom,height:card.height,svgTop:svg.top,svgBottom:svg.bottom,scrollHeight:element.scrollHeight,clientHeight:element.clientHeight};
      });
      if (viewport.width > 800) {
        assert.ok(fit.top >= -1 && fit.bottom <= viewport.height + 1, 'The entire export studio must fit one desktop viewport');
        assert.ok(fit.svgTop >= fit.top && fit.svgBottom <= fit.bottom, 'The report must be contained');
        assert.ok(fit.scrollHeight <= fit.clientHeight + 1, 'The export studio must not clip its content');
      }
      await page.screenshot({path:path.join(output, `studio-${viewport.width}.png`)});
      if (viewport.width === 1366) {
        for (const theme of ['editorial', 'midnight']) {
          await page.locator('#chart-theme').selectOption(theme);
          await page.locator('#chart-theme').dispatchEvent('input');
          await report.screenshot({path:path.join(output, `report-${theme}.png`)});
        }
        const download = page.waitForEvent('download');
        await page.locator('#download-png').click();
        const bytes = fs.readFileSync(await (await download).path());
        assert.equal(bytes.readUInt32BE(16), 2880);
        assert.equal(bytes.readUInt32BE(20), 1680);
      }
      assert.deepEqual(errors, [], 'Branding must not introduce browser errors');
      findings.push({viewport,geometry,studio:fit});
      await page.close();
    }
    fs.writeFileSync(path.join(output, 'geometry.json'), JSON.stringify(findings,null,2) + '\n');
    console.log('AA branding verified at 1366×768, 1440×900 and 390×844; both themes and 2880×1680 PNG verified.');
  } finally { await browser.close(); }
})().catch(error => {console.error(error);process.exitCode=1;});
