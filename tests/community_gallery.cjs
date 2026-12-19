/* Popular Indices gallery on a real site build served under a subpath (/arbitraryanalysis/).
 * Builds the site with scripts/build_site.py into a temp dir, then overrides only the likes,
 * leaderboards and extra fixture indices (copies of the example with different metadata).
 * PLAYWRIGHT_MODULE=/path/to/playwright node tests/community_gallery.cjs */
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const root = path.resolve(__dirname, '..');
const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aa-site-')), 'arbitraryanalysis');
const {exampleIndex, writeIndices} = require('./fixtures/example-index.cjs');
execFileSync('python3', [path.join(root, 'scripts/benchmark_cards.py')], {cwd: root, stdio: 'pipe'});
const indicesDir = writeIndices(fs.mkdtempSync(path.join(os.tmpdir(), 'aa-indices-')), [exampleIndex()]);
execFileSync('python3', [path.join(root, 'scripts/build_site.py'), '--out', out, '--indices', indicesDir], {cwd: root, stdio: 'pipe'});
for (const file of ['index.html', '.nojekyll', 'community/index.html', 'community/data/indices.json', 'community/data/likes.json', 'community/data/leaderboards.json']) {
  assert.ok(fs.existsSync(path.join(out, file)), `build_site.py must produce ${file}`);
}
const built = JSON.parse(fs.readFileSync(path.join(out, 'community/data/indices.json'), 'utf8'));
const example = built.indices.find(index => index.slug === 'fixture-mix');
assert.ok(example && example.live_ranking.length === example.submitted_ranking.length, 'the example index is built with its live ranking');
assert.ok(example.weights.every(entry => entry.name), 'weights carry benchmark names');
for (const html of ['index.html', 'community/index.html']) {
  const text = fs.readFileSync(path.join(out, html), 'utf8');
  assert.ok(!/(?:src|href)="\/(?!\/)/.test(text), `${html} uses relative URLs only`);
}

const indices = [
  {...example, created_at: '2026-12-01T10:00:00Z'},
  {...structuredClone(example), slug: 'beta-mix', title: 'Beta mix', author: 'beta-author', drifted: true, created_at: '2026-12-10T10:00:00Z',
    submitted_ranking: [...example.submitted_ranking].reverse()},
  {...structuredClone(example), slug: 'gamma-mix', title: 'Gamma mix', author: 'gamma-author', description: '', created_at: '2026-12-15T10:00:00Z'},
];
const likes = {schema_version: 1, generated_at: '2026-12-19T00:17:00.000Z',
  windows: {week: {key: '2026-W51'}, month: {key: '2026-12'}},
  indices: {
    'fixture-mix': {all_time: 5, week: 1, month: 5, discussion_url: 'https://github.com/o/r/discussions/1'},
    'beta-mix': {all_time: 5, week: 3, month: 3},
    'gamma-mix': {all_time: 9, week: 0, month: 4},
  }, top: {all_time: [{rank: 1, slug: 'gamma-mix', likes: 9}, {rank: 2, slug: 'beta-mix', likes: 5}, {rank: 3, slug: 'fixture-mix', likes: 5}]}};
const boards = {weekly: [{kind: 'weekly', period: '2026-W50', top: [{rank: 1, slug: 'beta-mix', title: 'Beta mix', author: 'beta-author', likes: 3},
  ...[2, 3, 4, 5, 6].map(rank => ({rank, slug: `archived-${rank}`, title: `Archived ${rank}`, author: 'someone', likes: 7 - rank}))]}],
  monthly: [{kind: 'monthly', period: '2026-11', top: [{rank: 1, slug: 'gamma-mix', title: 'Gamma mix', author: 'gamma-author', likes: 4}]}]};
const configured = {...JSON.parse(fs.readFileSync(path.join(root, 'web/site-config.json'), 'utf8')), giscus: {repo_id: 'R_test', category: 'Indices', category_id: 'DIC_test'}};
const configPattern = /(<script id="site-config" type="application\/json">)([\s\S]*?)(<\/script>)/;

async function serve(page, {giscus = true} = {}) {
  const giscusRequests = [];
  await page.route('https://giscus.app/**', route => { giscusRequests.push(route.request().url()); route.fulfill({contentType: 'text/javascript', body: 'window.__giscusStub = true;'}); });
  await page.route('https://aa.test/**', route => {
    const url = new URL(route.request().url());
    const relative = url.pathname.replace(/^\/arbitraryanalysis\//, '');
    if (!url.pathname.startsWith('/arbitraryanalysis/')) return route.fulfill({status: 404, body: 'outside the subpath'});
    const overrides = {'community/data/indices.json': {...built, indices}, 'community/data/likes.json': likes, 'community/data/leaderboards.json': boards};
    if (overrides[relative]) return route.fulfill({contentType: 'application/json', body: JSON.stringify(overrides[relative])});
    const file = path.join(out, relative.endsWith('/') || !relative ? `${relative}index.html` : relative);
    if (!fs.existsSync(file)) return route.fulfill({status: 404, body: 'missing'});
    let body = fs.readFileSync(file);
    if (relative === 'community/' && giscus) body = body.toString().replace(configPattern, (_, start, old, end) => start + JSON.stringify(configured) + end);
    return route.fulfill({contentType: file.endsWith('.json') ? 'application/json' : 'text/html', body});
  });
  return giscusRequests;
}
const order = page => page.locator('.index-card').evaluateAll(cards => cards.map(card => card.dataset.slug));
async function headerGeometry(page) {
  return page.evaluate(() => {
    const box = element => { const r = element.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(value => Math.round(value * 10) / 10); };
    const header = document.querySelector('.site-header');
    const items = [...header.querySelectorAll('nav > *')];
    return {header: box(header), brand: box(header.querySelector('.brand')), mark: box(header.querySelector('.aa-mark')), title: box(header.querySelector('.brand-copy strong')),
      items: items.map(box), labels: items.map(item => item.textContent.replace(/\s*↗$/, '').trim()),
      underline: items.map(item => getComputedStyle(item).borderBottomColor), colors: items.map(item => getComputedStyle(item).color),
      active: items.findIndex(item => item.classList.contains('active')), font: getComputedStyle(header.querySelector('nav')).font};
  });
}

(async () => {
  const browser = await chromium.launch({headless: true});
  const page = await browser.newPage({viewport: {width: 1440, height: 900}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const giscusRequests = await serve(page);
  await page.goto('https://aa.test/arbitraryanalysis/community/');
  await page.waitForSelector('body[data-ready="true"]');

  // List: example renders with author, built_with, top-3 names from the live ranking, weights and likes.
  assert.equal(await page.locator('.index-card').count(), 3);
  const card = page.locator('.index-card[data-slug="fixture-mix"]');
  assert.match(await card.textContent(), /Fixture mix/);
  assert.match(await card.locator('.index-meta').textContent(), /@yuema137 · 3 benchmarks/);
  // The card body is a bar-chart thumbnail: one provider-colored bar per ranked model, tallest first.
  const bars = await card.locator('.spark-col').evaluateAll(cols => cols.map(col => ({score: col.querySelector('.spark-score').textContent, height: parseFloat(col.querySelector('i').style.height)})));
  assert.deepEqual(bars.map(bar => bar.score), example.live_ranking.slice(0, 10).map(row => row.score.toFixed(0)));
  assert.ok(bars.every((bar, i) => i === 0 || bar.height <= bars[i - 1].height), 'bars follow the ranking');
  assert.match(await card.locator('.index-leader').textContent(), /#1/);
  assert.equal(await page.locator('.index-card[data-slug="beta-mix"] .index-badge.drift').count(), 1, 'drifted index shows the badge');
  assert.equal(await card.locator('.index-badge.drift').count(), example.drifted ? 1 : 0);
  assert.match(await page.locator('#data-summary').textContent(), /3 published indices/);
  assert.equal(await page.locator('#gallery-title').textContent(), 'Popular Indices');
  assert.equal(await page.title(), 'Arbitrary Analysis — Popular Indices');

  // Tabs choose the like window; inside each, equal likes show the most recently published first.
  // Fixture likes: deepseek (all 5, week 1, month 5, oldest), beta (5, 3, 3), gamma (9, 0, 4, newest).
  assert.deepEqual(await order(page), ['beta-mix', 'fixture-mix', 'gamma-mix']);
  assert.match(await card.locator('.like-split-count').textContent(), /1/);
  await page.locator('[data-sort="month"]').click();
  assert.deepEqual(await order(page), ['fixture-mix', 'gamma-mix', 'beta-mix']);
  await page.locator('[data-sort="all"]').click();
  assert.deepEqual(await order(page), ['gamma-mix', 'beta-mix', 'fixture-mix'], 'all-time tie at 5: newer beta before deepseek');
  await page.locator('[data-sort="newest"]').click();
  assert.deepEqual(await order(page), ['gamma-mix', 'beta-mix', 'fixture-mix']);
  assert.equal(await page.locator('[data-sort="newest"]').getAttribute('aria-pressed'), 'true');

  // Hall of fame lists archived winners.
  assert.match(await page.locator('#hall-content [data-period="2026-W50"]').textContent(), /Beta mix.*@beta-author.*3/);
  assert.deepEqual(await page.locator('#hall-content [data-period="2026-W50"] li').evaluateAll(items => items.map(item => item.querySelector('a, span').textContent)),
    ['Beta mix', 'Archived 2', 'Archived 3', 'Archived 4', 'Archived 5'], 'each period lists its top five');
  assert.match(await page.locator('#hall-content [data-period="2026-11"]').textContent(), /Gamma mix/);
  // All-time column lists the live top five by total likes (fixture: gamma 9, deepseek 5, beta 5).
  assert.match(await page.locator('#hall-content [data-period="all-time"]').textContent(), /Gamma mix/);

  // No giscus on the list. Opening a detail loads exactly one widget for that index.
  assert.equal(giscusRequests.length, 0, 'the gallery list must not load giscus');
  assert.equal(await page.locator('script[src*="giscus"]').count(), 0);
  // Clicking anywhere on the card body (here the bar thumbnail) opens the detail.
  await card.locator('.index-spark').click();
  await page.locator('#index-detail .detail-report svg').waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#index=fixture-mix');
  assert.equal(await page.locator('#gallery').isVisible(), false);
  // The ranking is the builder's own report (web/chart.js): same layout id, one bar per ranked model, every weight listed.
  const report = page.locator('#index-detail .detail-report svg');
  assert.equal(JSON.parse(await report.locator('metadata').textContent()).presentation.layout, 'vertical-bars-with-benchmark-sidebar');
  assert.deepEqual(JSON.parse(await report.locator('metadata').textContent()).actualRanking.map(row => row.id), example.live_ranking.map(row => row.id));
  assert.match(await report.locator('title').textContent(), /Fixture mix/);
  // The recipe: one row per weighted benchmark with tags and a source link, plus domain and ability breakdowns that sum to 100%.
  assert.equal(await page.locator('#index-detail .ingredient-table tbody tr').count(), example.weights.length);
  assert.ok(await page.locator('#index-detail .ingredient-source a').count() >= example.weights.length);
  for (const bar of await page.locator('#index-detail .share-bar').all()) {
    const total = await bar.locator('i').evaluateAll(parts => parts.reduce((sum, part) => sum + parseFloat(part.style.width), 0));
    assert.ok(Math.abs(total - 100) < 0.01, `composition bar sums to 100% (${total})`);
  }
  assert.match(await page.locator('#index-detail').textContent(), /Recalculated automatically/);
  assert.match(await page.locator('#index-detail .like-split.large').textContent(), /Like\s*5/, 'detail page shows a prominent like button with the all-time count');
  await page.waitForFunction(() => window.__giscusStub === true);
  assert.equal(giscusRequests.length, 1);
  const widget = await page.locator('#giscus-frame script').evaluate(script => Object.fromEntries([...script.attributes].map(attribute => [attribute.name, attribute.value])));
  assert.equal(widget['data-term'], 'aa-index:fixture-mix');
  assert.equal(widget['data-mapping'], 'specific');
  assert.equal(widget['data-strict'], '1');
  assert.equal(widget['data-reactions-enabled'], '1');
  assert.equal(widget['data-repo'], configured.repository);
  assert.equal(widget['data-category-id'], 'DIC_test');
  assert.equal(await page.locator('.discussion-heading a').getAttribute('href'), 'https://github.com/o/r/discussions/1');
  // Back to the list, then a drifted index explains the update.
  await page.locator('[data-back]').click();
  assert.equal(await page.locator('#gallery').isVisible(), true);
  await page.locator('.index-card[data-slug="beta-mix"] [data-open-index]').click();
  assert.match(await page.locator('.drift-note').textContent(), /updated after this index was published/);
  assert.equal(giscusRequests.length, 2, 'each opened detail loads its own discussion');

  // Open in builder: the weights load into Build Index by Weight on the main page (relative ../ link).
  await page.goto('https://aa.test/arbitraryanalysis/community/#index=fixture-mix');
  await page.locator('#open-in-builder').waitFor();
  assert.match(await page.locator('#open-in-builder').getAttribute('href'), /^\.\.\/#weights=/);
  await page.locator('#open-in-builder').click();
  await page.waitForURL(/\/arbitraryanalysis\/(#.*)?$/);
  await page.locator('#manual-outcome-rows .actual-rank').first().waitFor({timeout: 30000});
  assert.equal(await page.locator('#manual-mode-button').getAttribute('aria-selected'), 'true');
  const loaded = await page.locator('[data-manual-weight]').evaluateAll(inputs => inputs.map(input => ({benchmark_id: input.dataset.manualWeight, weight_percent: Number(input.value)})));
  assert.deepEqual(loaded, example.weights.map(({benchmark_id, weight_percent}) => ({benchmark_id, weight_percent})));
  assert.equal(await page.locator('#chart-title').inputValue(), example.title.slice(0, 72));
  const ranked = await page.locator('#manual-outcome-rows .actual-rank .configuration-name').allTextContents();
  assert.deepEqual(ranked.filter(name => example.live_ranking.some(row => row.name === name)), example.live_ranking.map(row => row.name), 'builder ranks the lineup in the same order as the gallery');
  await page.locator('#publish-button').click();
  await page.locator('#publish-author').fill('round-trip');
  assert.deepEqual(JSON.parse(await page.locator('#publish-json').inputValue()).weights, example.weights.map(({benchmark_id, weight_percent}) => ({benchmark_id, weight_percent})), 'round trip keeps the weights');
  await page.locator('#publish-dialog .close-dialog').click();

  // Header links from the gallery open the builder's dialogs.
  await page.goto('https://aa.test/arbitraryanalysis/community/');
  await page.locator('.site-header nav a', {hasText: 'Methodology'}).click();
  await page.waitForFunction(() => document.getElementById('sources-dialog')?.open === true);
  await page.goto('https://aa.test/arbitraryanalysis/');
  await page.locator('.site-header nav a', {hasText: 'Popular Indices'}).click();
  await page.waitForURL('https://aa.test/arbitraryanalysis/community/');

  // Shared header: identical geometry on both pages at desktop and phone sizes; only the active tab differs.
  for (const viewport of [{width: 1440, height: 900}, {width: 390, height: 844}]) {
    await page.setViewportSize(viewport);
    await page.goto('https://aa.test/arbitraryanalysis/');
    await page.locator('.model-row').first().waitFor();
    const builder = await headerGeometry(page);
    await page.goto('https://aa.test/arbitraryanalysis/community/');
    await page.waitForSelector('body[data-ready="true"]');
    const gallery = await headerGeometry(page);
    assert.deepEqual(builder.labels, ['Index builder', 'Popular Indices', 'Results', 'Methodology & sources']);
    assert.deepEqual(gallery.labels, builder.labels);
    for (const key of ['header', 'brand', 'mark', 'title', 'items', 'font']) assert.deepEqual(gallery[key], builder[key], `${key} geometry must match at ${viewport.width}px`);
    assert.equal(builder.active, 0); assert.equal(gallery.active, 1);
    const swap = (list, a, b) => { const copy = [...list]; [copy[a], copy[b]] = [copy[b], copy[a]]; return copy; };
    assert.deepEqual(gallery.underline, swap(builder.underline, 0, 1), 'the active underline moves to Popular Indices, nothing else changes');
    assert.deepEqual(gallery.colors, swap(builder.colors, 0, 1));
    assert.notEqual(builder.underline[0], builder.underline[1]);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= viewport.width, `gallery fits ${viewport.width}px`);
  }

  // Without configured giscus IDs, the detail explains and nothing is loaded from giscus.app.
  const plain = await browser.newPage({viewport: {width: 1440, height: 900}});
  const plainRequests = await serve(plain, {giscus: false});
  await plain.goto('https://aa.test/arbitraryanalysis/community/#index=fixture-mix');
  await plain.locator('#giscus-frame').waitFor();
  assert.match(await plain.locator('#giscus-frame').textContent(), /once GitHub Discussions are connected/);
  assert.equal(plainRequests.length, 0);
  // Unknown slugs fall back to the list.
  await plain.goto('https://aa.test/arbitraryanalysis/community/#index=no-such-index');
  await plain.waitForSelector('body[data-ready="true"]');
  assert.equal(await plain.locator('#gallery').isVisible(), true);

  assert.deepEqual(errors, []);
  await browser.close();
  fs.rmSync(path.dirname(out), {recursive: true, force: true});
  console.log('PASS: Popular Indices gallery renders built indices under a subpath, sorts each tab (week/month/all-time/newest) by likes with newest-first ties, lists each period’s top five, lazy-loads giscus per detail, round-trips Open in builder, and shares an identical header with the builder.');
})().catch(error => { console.error(error); process.exit(1); });
