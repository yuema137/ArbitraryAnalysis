/* Publish dialog on the real preview: JSON validity against scripts/validate_indices.cjs and GitHub URL prefill.
 * PLAYWRIGHT_MODULE=/path/to/playwright node tests/publish_preview.cjs   (run python3 scripts/build_preview.py first) */
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const root = path.resolve(__dirname, '..');
const preview = fs.readFileSync(path.join(root, 'preview/index.html'), 'utf8');
const site = JSON.parse(fs.readFileSync(path.join(root, 'web/site-config.json'), 'utf8'));
const {exampleIndex, writeIndices} = require('./fixtures/example-index.cjs');
const example = exampleIndex();

function validateStrict(submission) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-publish-'));
  fs.writeFileSync(path.join(dir, `${submission.slug}.json`), JSON.stringify(submission, null, 2));
  try { execFileSync('node', [path.join(root, 'scripts/validate_indices.cjs'), '--dir', dir, '--strict', submission.slug], {stdio: 'pipe'}); return ''; }
  catch (error) { return String(error.stderr); }
}
async function dialogState(page) {
  return {
    json: JSON.parse(await page.locator('#publish-json').inputValue()),
    href: await page.locator('#publish-github').getAttribute('href'),
    disabled: await page.locator('#publish-github').getAttribute('aria-disabled'),
  };
}
function checkUrl(href, submission) {
  const url = new URL(href);
  assert.equal(url.origin + url.pathname, `https://github.com/${site.repository}/issues/new`);
  assert.equal(url.searchParams.get('template'), 'publish-index.yml');
  assert.equal(url.searchParams.get('title'), `[Index] ${submission.title}`);
  assert.deepEqual(JSON.parse(url.searchParams.get('index-json')), submission, 'the issue form textarea receives exactly the submission');
  assert.ok(!href.includes(' ') && !href.includes('"') && !href.includes('{'), 'the URL is fully percent-encoded');
}

(async () => {
  const browser = await chromium.launch({headless: true});
  const context = await browser.newContext({viewport: {width: 1440, height: 900}});
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], {origin: 'https://publish.test'});
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('https://publish.test/**', route => route.fulfill({contentType: 'text/html', body: preview}));
  await page.goto('https://publish.test/');
  await page.locator('.model-row').first().waitFor();

  // Header: "Popular Indices" is the second global tab and links to the gallery.
  assert.deepEqual((await page.locator('.site-header nav > *').allTextContents()).map(text => text.replace(/\s*↗$/, '').trim()), ['Index builder', 'Popular Indices', 'Results', 'Methodology & sources']);
  assert.equal(await page.locator('#community-link').getAttribute('href'), 'community/');

  // No result yet: publishing is unavailable.
  assert.equal(await page.locator('#publish-button').isDisabled(), true);

  // Build Index by Ranking with the default lineup.
  await page.locator('#generate-button').click();
  await page.locator('.result-status').waitFor({timeout: 60000});
  await page.waitForFunction(() => !document.querySelector('#stop-improving'), null, {timeout: 60000});
  assert.equal(await page.locator('#publish-button').isDisabled(), false);
  await page.locator('#chart-title').fill('Café Frontier Order');
  await page.locator('#publish-button').click();
  assert.equal(await page.locator('#publish-dialog').getAttribute('open'), '');
  assert.equal(await page.locator('#publish-name').inputValue(), 'Café Frontier Order', 'title starts from the chart name');
  assert.match(await page.locator('#publish-slug').textContent(), /cafe-frontier-order/);
  assert.equal((await dialogState(page)).disabled, 'true', 'username is required');

  // Invalid username is reported after typing and blocks the GitHub link.
  await page.locator('#publish-author').fill('bad--name-');
  assert.equal(await page.locator('#publish-error').isVisible(), true);
  assert.match(await page.locator('#publish-error').textContent(), /GitHub username/);
  assert.equal((await dialogState(page)).disabled, 'true');
  assert.equal(await page.locator('#publish-copy-prompt').isDisabled(), true, 'no agent prompt without a valid username');
  assert.equal(await page.locator('#publish-agent-prompt').inputValue(), '');
  await page.locator('#publish-author').fill('@octocat');
  await page.locator('#publish-description').fill('Rewards frontier coding agents.');
  assert.equal(await page.locator('#publish-description-count').textContent(), '31/280');
  assert.equal(await page.locator('#publish-error').isVisible(), false);
  const ranking = await dialogState(page);
  assert.equal(ranking.disabled, 'false');
  const defaults = await page.evaluate(() => window.ArbitraryAnalysis.data.default_model_ids);
  const catalogSha = await page.evaluate(() => window.ArbitraryAnalysis.data.source_sha256);
  assert.equal(ranking.json.slug, 'cafe-frontier-order');
  assert.equal(ranking.json.author, 'octocat', 'a leading @ is removed');
  assert.equal(ranking.json.built_with, 'ranking');
  assert.equal(ranking.json.catalog_sha256, catalogSha);
  assert.deepEqual(ranking.json.models, defaults);
  assert.equal(ranking.json.weights.reduce((sum, entry) => sum + entry.weight_percent, 0), 100);
  const shown = await page.locator('.actual-rank .configuration-name').allTextContents();
  const names = await page.evaluate(ids => ids.map(id => window.ArbitraryAnalysis.data.models.find(model => model.id === id).name), ranking.json.ranking);
  assert.deepEqual(names, shown, 'published ranking equals the ranking on screen');
  assert.equal(validateStrict(ranking.json), '', 'ranking-mode JSON passes strict validation');
  checkUrl(ranking.href, ranking.json);
  await page.locator('#publish-copy').click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await page.locator('#publish-json').inputValue());
  // Agent prompt: the author's coding agent opens the index pull request (the CONTRIBUTING "By pull request" route).
  await page.locator('#publish-copy-prompt').click();
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(prompt, await page.locator('#publish-agent-prompt').inputValue());
  const promptJson = JSON.parse(prompt.match(/```json\n([\s\S]*?)\n```/)[1]);
  assert.deepEqual(promptJson, ranking.json, 'the prompt carries exactly the submission');
  assert.equal(validateStrict(promptJson), '', 'the file the agent writes passes strict validation');
  for (const expected of [`https://github.com/${site.repository}`, '@octocat', 'gh repo fork', 'index/cafe-frontier-order', 'indices/cafe-frontier-order.json',
    'node scripts/validate_indices.cjs --strict cafe-frontier-order', 'Never edit the weights, models or ranking', '[Index] Café Frontier Order', 'publish-index', 'Reply with the pull request link']) {
    assert.ok(prompt.includes(expected), `prompt mentions ${expected}`);
  }
  assert.match(await page.locator('#toast').textContent(), /Agent prompt copied/);
  await page.locator('#publish-dialog .close-dialog').click();

  // Invalidating the result disables publishing again.
  await page.locator('#reset-button').click();
  assert.equal(await page.locator('#publish-button').isDisabled(), true);

  // Build Index by Weight, loaded through the gallery's "Open in builder" link format.
  const hash = new URLSearchParams({weights: example.weights.map(entry => `${entry.benchmark_id}:${entry.weight_percent}`).join(','), title: example.title});
  await page.goto(`https://publish.test/#${hash}`);
  await page.locator('#manual-outcome-rows .actual-rank').first().waitFor();
  assert.equal(await page.locator('#manual-mode-button').getAttribute('aria-selected'), 'true');
  assert.equal(await page.evaluate(() => location.hash), '', 'the hash is consumed');
  await page.locator('#publish-button').click();
  await page.locator('#publish-name').fill('Five Benchmark Mix, Republished');
  await page.locator('#publish-author').fill('octocat');
  const weight = await dialogState(page);
  assert.equal(weight.json.built_with, 'weight');
  assert.deepEqual(weight.json.weights, example.weights);
  const rankedCount = Number((await page.locator('#manual-outcome-count').textContent()).match(/^(\d+) ranked/)[1]);
  assert.equal(weight.json.models.length, Math.min(30, rankedCount), 'weight-built indices publish the ranked configurations (top 30 at most)');
  assert.deepEqual(weight.json.ranking, weight.json.models, 'models are listed in ranked order');
  if (rankedCount > 30) assert.match(await page.locator('#publish-summary').textContent(), /top 30 of \d+ ranked/);
  assert.equal(weight.json.slug, 'five-benchmark-mix-republished');
  assert.equal(validateStrict(weight.json), '', 'weight-mode JSON passes strict validation');
  checkUrl(weight.href, weight.json);
  assert.ok(weight.href.length < 8000, 'prefill URL stays within GitHub limits');

  // Mobile: dialog fits without horizontal overflow.
  await page.setViewportSize({width: 390, height: 844});
  const box = await page.locator('#publish-dialog').boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 390);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 390);
  assert.deepEqual(errors, []);
  await browser.close();
  console.log('PASS: publish dialog builds strict-valid JSON in both modes, prefills the GitHub issue form URL, validates fields, copies JSON, and loads gallery weight links.');
})().catch(error => { console.error(error); process.exit(1); });
