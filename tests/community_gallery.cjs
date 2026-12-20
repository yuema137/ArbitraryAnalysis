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
  // Periods follow California time, as written by scripts/community_stats.cjs.
  windows: {week: {key: '2026-W51', start: '2026-12-14T08:00:00.000Z', end: '2026-12-21T08:00:00.000Z'}, month: {key: '2026-12', start: '2026-12-01T08:00:00.000Z', end: '2027-01-01T08:00:00.000Z'}},
  indices: {
    'fixture-mix': {all_time: 5, week: 1, month: 5, pending: 2, discussion_url: 'https://github.com/o/r/discussions/1'},
    'beta-mix': {all_time: 5, week: 3, month: 3},
    'gamma-mix': {all_time: 9, week: 0, month: 4},
  }, top: {all_time: [{rank: 1, slug: 'gamma-mix', likes: 9}, {rank: 2, slug: 'beta-mix', likes: 5}, {rank: 3, slug: 'fixture-mix', likes: 5}]}};
const boards = {weekly: [{kind: 'weekly', period: '2026-W50', top: [{rank: 1, slug: 'beta-mix', title: 'Beta mix', author: 'beta-author', likes: 3},
  ...[2, 3, 4, 5, 6].map(rank => ({rank, slug: `archived-${rank}`, title: `Archived ${rank}`, author: 'someone', likes: 7 - rank}))]}],
  monthly: [{kind: 'monthly', period: '2026-11', top: [{rank: 1, slug: 'gamma-mix', title: 'Gamma mix', author: 'gamma-author', likes: 4}]}]};
const configured = {...JSON.parse(fs.readFileSync(path.join(root, 'web/site-config.json'), 'utf8')), giscus: {repo_id: 'R_test', category: 'Indices', category_id: 'DIC_test'}};
const configPattern = /(<script id="site-config" type="application\/json">)([\s\S]*?)(<\/script>)/;
const unconfigured = {...configured, giscus: {repo_id: 'TODO_GISCUS_REPO_ID', category: 'Indices', category_id: 'TODO_GISCUS_CATEGORY_ID'}};

const NOW = '2026-12-19T12:00:00Z';  // Saturday morning in California, inside week 2026-W51 and December
async function serve(page, {giscus = true, likesBody = likes, indexList = indices, now = NOW} = {}) {
  if (now) await page.clock.setFixedTime(new Date(now));
  const giscusRequests = [];
  // client.js stub: like the real one, it puts the comment iframe in a .giscus div after its script tag.
  const clientStub = "(() => { const box = document.createElement('div'); box.className = 'giscus'; const frame = document.createElement('iframe'); frame.className = 'giscus-frame'; box.append(frame); document.currentScript.after(box); window.__giscusStub = true; })();";
  await page.route('https://giscus.app/**', route => {
    const url = route.request().url();
    giscusRequests.push(url);
    if (url.includes('/client.js')) return route.fulfill({contentType: 'text/javascript', body: clientStub});
    return route.fulfill({contentType: 'text/html', body: '<!doctype html><title>giscus widget stub</title>'});
  });
  await page.route('https://aa.test/**', route => {
    const url = new URL(route.request().url());
    const relative = url.pathname.replace(/^\/arbitraryanalysis\//, '');
    if (!url.pathname.startsWith('/arbitraryanalysis/')) return route.fulfill({status: 404, body: 'outside the subpath'});
    if (relative === 'community/data/likes.json' && likesBody === null) return route.fulfill({status: 404, body: 'missing'});
    const overrides = {'community/data/indices.json': {...built, indices: indexList}, 'community/data/likes.json': likesBody, 'community/data/leaderboards.json': boards};
    if (overrides[relative]) return route.fulfill({contentType: 'application/json', body: JSON.stringify(overrides[relative])});
    const file = path.join(out, relative.endsWith('/') || !relative ? `${relative}index.html` : relative);
    if (!fs.existsSync(file)) return route.fulfill({status: 404, body: 'missing'});
    let body = fs.readFileSync(file);
    if (relative === 'community/') body = body.toString().replace(configPattern, (_, start, old, end) => start + JSON.stringify(giscus ? configured : unconfigured) + end);
    return route.fulfill({contentType: file.endsWith('.json') ? 'application/json' : 'text/html', body});
  });
  return giscusRequests;
}
const commentLoads = requests => requests.filter(url => url.includes('/client.js')).length;
const counterLoads = requests => requests.filter(url => url.includes('/widget?')).length;
// Iframe requests reach the route handler asynchronously; wait briefly for an expected count.
async function loads(count, requests, expected, message) {
  for (let i = 0; i < 40 && count(requests) < expected; i++) await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(count(requests), expected, message);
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
  assert.equal(await card.locator('.like-split-count').textContent(), '1counted', 'cards show the counted (hourly, filtered) number and say so');
  assert.match(await card.locator('.like-split-count').getAttribute('title'), /^1 counted 👍 this week \(counted Dec 18, 4:17 PM PST; one per GitHub account; an author’s own like never counts; a like from an account under 30 days old counts once the account is 30 days old\)\. 2 more likes will count when their accounts turn 30 days old\.$/);
  assert.match(await page.locator('#sort-note').textContent(), /^Likes this week · Week 2026-W51 \(Dec 14–20\), California time, most liked first; ties show the newest first · counted Dec 18, 4:17 PM PST \(.*\); the index page also shows GitHub’s raw total$/);
  // An index with no known discussion links to a discussion search instead of a guessed URL.
  assert.equal(await page.locator('.index-card[data-slug="gamma-mix"] .like-split-action').getAttribute('href'),
    `https://github.com/${configured.repository}/discussions?discussions_q=${encodeURIComponent('"aa-index:gamma-mix"')}`);
  assert.equal(await card.locator('.like-split-action').getAttribute('href'), 'https://github.com/o/r/discussions/1', 'card Like opens the discussion');
  assert.equal(await card.locator('.like-split-action').getAttribute('target'), '_blank');
  await page.locator('[data-sort="month"]').click();
  assert.match(await page.locator('#sort-note').textContent(), /^Likes this month · December 2026, California time, most liked first/);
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
  const recipeLinks = await page.locator('#index-detail .ingredient-source a').evaluateAll(links => links.map(link => link.href));
  assert.ok(recipeLinks.length >= example.weights.length);
  assert.deepEqual(recipeLinks.filter(href => /raw\.githubusercontent|\.(json|jsonl|csv|js)(\?|#|$)|\/api\/|\/_next\/static\/|\/resolve\//.test(href)), [], 'no raw data links in the recipe');
  // Detail: the live GitHub total starts as "loading" (never the counted 5 or a 0), and the counted number has its own line.
  const liveCount = page.locator('#index-detail .like-split.large .like-split-count');
  const liveLine = page.locator('#index-detail [data-live-line]');
  assert.equal(await liveCount.getAttribute('data-state'), 'loading');
  assert.equal(await liveCount.textContent(), '…live');
  assert.equal(await liveCount.getAttribute('aria-busy'), 'true');
  assert.match(await liveLine.textContent(), /Loading the raw 👍 total from GitHub/);
  assert.match(await page.locator('#index-detail [data-counted-line]').textContent(), /Counted for rankings: 5 · counted Dec 18, 4:17 PM PST · one per GitHub account.* · 2 more likes will count when their accounts turn 30 days old$/);
  assert.equal(await page.locator('#index-detail [data-like-howto]').textContent(), 'On GitHub, click the smiley button under the first post and choose 👍. The ▲ upvote arrow is not counted.');
  const detailLike = page.locator('#index-detail .like-split.large .like-split-action');
  assert.equal(await detailLike.getAttribute('href'), 'https://github.com/o/r/discussions/1', 'Like opens the index discussion');
  assert.equal(await detailLike.getAttribute('target'), '_blank');
  // giscus metadata (even with reactions hidden) sets the live 👍 count; other origins and malformed data are not trusted.
  const metadata = count => ({giscus: {discussion: {url: 'https://github.com/o/r/discussions/1', reactions: {THUMBS_UP: {count, viewerHasReacted: false}}}}});
  // Messages count only when they come from the current hidden counter iframe (by window identity), so the tests
  // send them as that iframe; messages from other origins, the comment iframe or a replaced counter are ignored.
  await page.locator('#like-counter iframe').waitFor({state: 'attached'});
  await page.waitForFunction(() => window.__giscusStub === true);
  const post = (data, {origin = 'https://giscus.app', from = 'counter'} = {}) => page.evaluate(([data, origin, from]) => {
    const source = from === 'counter' ? document.querySelector('#like-counter iframe').contentWindow
      : from === 'comments' ? document.querySelector('#giscus-frame iframe').contentWindow : window[from];
    window.dispatchEvent(new MessageEvent('message', {origin, data, source}));
  }, [data, origin, from]);
  await post(metadata(99), {origin: 'https://evil.example'});
  assert.equal(await liveCount.getAttribute('data-state'), 'loading', 'messages from other origins are ignored');
  await post(metadata(98), {from: 'comments'});
  assert.equal(await liveCount.getAttribute('data-state'), 'loading', 'the comment iframe does not set the count');
  await post({giscus: {resizeHeight: 300}});
  assert.equal(await liveCount.getAttribute('data-state'), 'loading', 'size messages carry no count');
  await post(metadata(7));
  assert.equal(await liveCount.textContent(), '7live', 'live count from giscus metadata');
  assert.equal(await liveCount.getAttribute('data-state'), 'live');
  assert.match(await liveLine.textContent(), /Raw 👍 total on GitHub, read live at \d.*\(not filtered\)/);
  // Counter messages are consumed before client.js (registered later) can see them, so they never resize or reset comments.
  await page.evaluate(() => { window.__later = []; addEventListener('message', event => window.__later.push(event.data)); });
  await post({giscus: {resizeHeight: 999}});
  await post({giscus: {resizeHeight: 280}}, {from: 'comments'});
  assert.deepEqual(await page.evaluate(() => window.__later), [{giscus: {resizeHeight: 280}}], 'only comment-iframe messages reach later listeners');

  // The comment widget is loaded once; every count refresh below replaces only the hidden counter iframe.
  await page.evaluate(() => { document.querySelector('#giscus-frame iframe').dataset.draft = 'unsent comment'; });
  await loads(counterLoads, giscusRequests, 1);
  const comments0 = commentLoads(giscusRequests), counters0 = counterLoads(giscusRequests);
  assert.equal(comments0, 1); assert.equal(counters0, 1);
  // Manual refresh: the old value is shown only as "last seen" until new metadata arrives.
  await page.evaluate(() => { window.__oldCounter = document.querySelector('#like-counter iframe').contentWindow; });
  await page.locator('[data-live-refresh]').click();
  assert.equal(await liveCount.getAttribute('data-state'), 'refreshing');
  assert.equal(await liveCount.textContent(), '…live');
  assert.match(await liveLine.textContent(), /Refreshing the raw 👍 total from GitHub… Last seen: 7 at \d/);
  await loads(counterLoads, giscusRequests, counters0 + 1);
  // A late answer from the replaced counter (an older request) cannot overwrite the refresh.
  await post(metadata(1), {from: '__oldCounter'});
  assert.equal(await liveCount.getAttribute('data-state'), 'refreshing', 'messages from a replaced counter are dropped');
  await post(metadata(8));
  assert.equal(await liveCount.textContent(), '8live');

  // Leaving and coming back. Headless Chromium always reports visible+focused, so presence is simulated here;
  // real tab and window switches are covered by a raw-CDP check (see the PR notes).
  await page.context().route('https://github.com/**', route => route.fulfill({contentType: 'text/html', body: '<title>GitHub stub</title>'}));
  const popupPromise = page.waitForEvent('popup');
  await detailLike.click();
  const popup = await popupPromise;
  assert.equal(popup.url(), 'https://github.com/o/r/discussions/1');
  await popup.close();
  const presence = (hidden, focused) => page.evaluate(([hidden, focused]) => {
    Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => hidden ? 'hidden' : 'visible'});
    document.hasFocus = () => focused;
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event(focused ? 'focus' : 'blur'));
  }, [hidden, focused]);
  const counters1 = counterLoads(giscusRequests);
  await presence(true, false);                      // another tab
  await page.waitForTimeout(1200);
  await presence(false, true);
  assert.equal(await liveCount.getAttribute('data-state'), 'refreshing', 'coming back shows refreshing at once');
  assert.match(await liveLine.textContent(), /Last seen: 8/);
  await loads(counterLoads, giscusRequests, counters1 + 1, 'coming back reloads the counter once');
  await page.waitForTimeout(700);
  assert.equal(counterLoads(giscusRequests), counters1 + 1, 'staying on the page does not reload again');
  // Away again while that refresh is still running: coming back starts a new one and the older answer is ignored.
  await page.evaluate(() => { window.__oldCounter = document.querySelector('#like-counter iframe').contentWindow; });
  await presence(false, false);                     // another window; this page stays visible
  await page.waitForTimeout(1200);
  await presence(false, true);
  await loads(counterLoads, giscusRequests, counters1 + 2, 'a window switch also refreshes');
  await post(metadata(1), {from: '__oldCounter'});
  assert.equal(await liveCount.getAttribute('data-state'), 'refreshing');
  await post(metadata(9));
  assert.equal(await liveCount.textContent(), '9live');
  // A blip shorter than a second does not reload.
  await presence(true, false); await page.waitForTimeout(200); await presence(false, true);
  assert.equal(counterLoads(giscusRequests), counters1 + 2);
  // None of this touched the comment widget (an unsent draft would survive).
  assert.equal(commentLoads(giscusRequests), comments0, 'the comment widget is never reloaded by count refreshes');
  assert.equal(await page.evaluate(() => document.querySelector('#giscus-frame iframe').dataset.draft), 'unsent comment');
  await page.evaluate(() => { delete document.visibilityState; delete document.hasFocus; });

  // Malformed metadata and giscus errors leave the count unknown; "Discussion not found" is a definite 0.
  await post({giscus: {discussion: {url: 'https://github.com/o/r/discussions/1', reactions: {}}}});
  assert.equal(await liveCount.getAttribute('data-state'), 'failed');
  assert.equal(await liveCount.textContent(), '?live');
  assert.match(await liveLine.textContent(), /Couldn’t load the raw 👍 total from GitHub\. Last seen: 9/);
  assert.equal(await page.locator('[data-live-refresh]').textContent(), 'Retry');
  await post({giscus: {error: 'API rate limit exceeded'}});
  assert.equal(await liveCount.getAttribute('data-state'), 'failed');
  await post({giscus: {error: 'Discussion not found'}});
  assert.equal(await liveCount.getAttribute('data-state'), 'missing');
  assert.equal(await liveCount.textContent(), '0live');
  assert.match(await liveLine.textContent(), /No discussion yet/);
  await post(metadata(5));
  assert.equal(await page.locator('#index-detail .like-split.large .like-split-action').getAttribute('href'), 'https://github.com/o/r/discussions/1');
  await post({giscus: {discussion: {url: 'javascript:alert(1)', reactions: {THUMBS_UP: {count: 5}}}}});
  assert.equal(await page.locator('#index-detail .like-split.large .like-split-action').getAttribute('href'), 'https://github.com/o/r/discussions/1', 'non-GitHub URLs from messages are ignored');
  const widget = await page.locator('#giscus-frame script').evaluate(script => Object.fromEntries([...script.attributes].map(attribute => [attribute.name, attribute.value])));
  assert.equal(widget['data-term'], 'aa-index:fixture-mix');
  assert.equal(widget['data-mapping'], 'specific');
  assert.equal(widget['data-strict'], '1');
  assert.equal(widget['data-reactions-enabled'], '0', 'giscus is used for comments; likes happen on GitHub');
  assert.equal(widget['data-emit-metadata'], '0', 'the comment widget does not report counts; the counter does');
  assert.equal(widget['data-repo'], configured.repository);
  assert.equal(widget['data-category-id'], 'DIC_test');
  const counter = new URL(await page.locator('#like-counter iframe').getAttribute('src'));
  assert.equal(counter.origin + counter.pathname, 'https://giscus.app/en/widget');
  assert.deepEqual(Object.fromEntries(['term', 'strict', 'emitMetadata', 'reactionsEnabled', 'repo', 'repoId', 'categoryId', 'session'].map(key => [key, counter.searchParams.get(key)])),
    {term: 'aa-index:fixture-mix', strict: '1', emitMetadata: '1', reactionsEnabled: '0', repo: configured.repository, repoId: 'R_test', categoryId: 'DIC_test', session: ''}, 'the counter is a signed-out widget for the same discussion');
  assert.equal(await page.locator('#like-counter').getAttribute('aria-hidden'), 'true');
  assert.equal(await page.locator('.discussion-heading a').getAttribute('href'), 'https://github.com/o/r/discussions/1');
  // Back to the list, then a drifted index explains the update.
  await page.locator('[data-back]').click();
  assert.equal(await page.locator('#gallery').isVisible(), true);
  await page.locator('.index-card[data-slug="beta-mix"] [data-open-index]').click();
  assert.match(await page.locator('.drift-note').textContent(), /updated after this index was published/);
  await loads(commentLoads, giscusRequests, comments0 + 1, 'each opened detail loads its own comment widget');
  assert.equal(await page.locator('#like-counter iframe').count(), 1);
  assert.match(await page.locator('#like-counter iframe').getAttribute('src'), /term=aa-index%3Abeta-mix/);
  await page.locator('[data-back]').click();
  assert.equal(await page.locator('#like-counter iframe').count(), 0, 'leaving the detail removes the counter');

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
  // Source links go to readable pages (paper or benchmark site); raw data files and API endpoints are never linked.
  const RAW = /raw\.githubusercontent|\.(json|jsonl|csv|js)(\?|#|$)|\/api\/|\/_next\/static\/|\/resolve\//;
  const builderLinks = await page.locator('.manual-card-source, #source-list a, .measurement-row a').evaluateAll(links => links.map(link => link.href));
  assert.ok(builderLinks.length >= 10, 'builder shows source links');
  assert.deepEqual(builderLinks.filter(href => RAW.test(href)), [], 'no raw data links in the builder');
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
    // Both pages link the notice (licenses, credits, privacy) in the footer.
    for (const url of ['https://aa.test/arbitraryanalysis/', 'https://aa.test/arbitraryanalysis/community/']) {
      if (page.url() !== url) { await page.goto(url); await page.locator('footer').waitFor(); }
      assert.equal(await page.locator('footer a', {hasText: 'Notice & privacy'}).getAttribute('href'), `https://github.com/${configured.repository}/blob/main/NOTICE.md`);
    }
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

  // No metadata within 15 s: the live count turns into an explicit failure instead of staying "loading".
  const slow = await browser.newPage({viewport: {width: 1440, height: 900}});
  await slow.clock.install({time: new Date(NOW)});
  await serve(slow, {now: null});
  await slow.goto('https://aa.test/arbitraryanalysis/community/#index=fixture-mix');
  await slow.locator('#index-detail .like-split-count.live[data-state="loading"]').waitFor();
  await slow.clock.fastForward(14000);
  assert.equal(await slow.locator('#index-detail .like-split-count.live').getAttribute('data-state'), 'loading');
  await slow.clock.fastForward(2000);
  assert.equal(await slow.locator('#index-detail .like-split-count.live').getAttribute('data-state'), 'failed');
  assert.match(await slow.locator('#index-detail [data-live-line]').textContent(), /Couldn’t load the raw 👍 total from GitHub\./);
  assert.doesNotMatch(await slow.locator('#index-detail [data-live-line]').textContent(), /Last seen/, 'no earlier value to show');

  // Narrow phones: every sort tab and like control is whole inside the panel (nothing clipped or hidden).
  for (const width of [320, 400]) {
    const narrow = await browser.newPage({viewport: {width, height: 774}});
    await serve(narrow);
    for (const hash of ['', '#index=fixture-mix']) {
      await narrow.goto(`https://aa.test/arbitraryanalysis/community/${hash}`);
      await narrow.waitForSelector('body[data-ready="true"]');
      const clipped = await narrow.evaluate(() => {
        const bad = [];
        for (const element of document.querySelectorAll('.sort-tabs button, .like-split, .like-split-count, .like-split-action, .like-status, #open-in-builder')) {
          if (!element.getClientRects().length) continue;
          const box = element.getBoundingClientRect();
          for (let parent = element.parentElement; parent; parent = parent.parentElement) {
            const style = getComputedStyle(parent);
            if (style.overflowX === 'visible' && style.overflow === 'visible') continue;
            const limit = parent.getBoundingClientRect();
            if (box.right > limit.right + 0.5 || box.left < limit.left - 0.5) bad.push(`${element.className || element.id} "${element.textContent.trim().slice(0, 16)}"`);
          }
          if (box.right > innerWidth + 0.5) bad.push(`${element.className} past the viewport`);
        }
        return {bad: [...new Set(bad)], scroll: document.documentElement.scrollWidth};
      });
      assert.deepEqual(clipped.bad, [], `nothing clipped at ${width}px ${hash || 'gallery'}`);
      assert.ok(clipped.scroll <= width, `no horizontal scroll at ${width}px ${hash || 'gallery'}`);
    }
    await narrow.close();
  }

  // The hourly count is late after a week ends (Monday 00:00 in California): last week's numbers are not shown as this week's.
  const lateWeek = await browser.newPage({viewport: {width: 1440, height: 900}});
  await serve(lateWeek, {now: '2026-12-21T09:30:00Z'});  // Monday 01:30 PST; likes.json is from Friday
  await lateWeek.goto('https://aa.test/arbitraryanalysis/community/');
  await lateWeek.waitForSelector('body[data-ready="true"]');
  assert.deepEqual(await lateWeek.locator('.index-card .like-split-count').allTextContents(), ['—counted', '—counted', '—counted']);
  assert.match(await lateWeek.locator('.index-card .like-split-count').first().getAttribute('title'), /^Week 2026-W51 \(Dec 14–20\) ended Dec 21, 12:00 AM PST; this week’s counts appear after the next hourly count \(last count Dec 18, 4:17 PM PST\)\.$/);
  assert.match(await lateWeek.locator('#sort-note').textContent(), /^Week 2026-W51 \(Dec 14–20\) ended Dec 21, 12:00 AM PST and this week has not been counted yet \(last count Dec 18, 4:17 PM PST\), so the newest are shown first$/);
  assert.deepEqual(await order(lateWeek), ['gamma-mix', 'beta-mix', 'fixture-mix'], 'unknown counts do not decide the order');
  await lateWeek.locator('[data-sort="month"]').click();
  assert.deepEqual(await lateWeek.locator('.index-card .like-split-count').allTextContents(), ['5counted', '4counted', '3counted'], 'December is still running, so its counts stand');
  await lateWeek.locator('[data-sort="all"]').click();
  assert.deepEqual(await lateWeek.locator('.index-card .like-split-count').allTextContents(), ['9counted', '5counted', '5counted'], 'all-time counts stand, with their count time');
  // Sunday 23:59 PST is still week 51.
  const sunday = await browser.newPage({viewport: {width: 1440, height: 900}});
  await serve(sunday, {now: '2026-12-21T07:59:00Z'});
  await sunday.goto('https://aa.test/arbitraryanalysis/community/');
  await sunday.waitForSelector('body[data-ready="true"]');
  assert.equal(await sunday.locator('.index-card[data-slug="fixture-mix"] .like-split-count').textContent(), '1counted');
  // Same after a month ends (Jan 1 00:00 PST): December's numbers are not shown as January's.
  const lateMonth = await browser.newPage({viewport: {width: 1440, height: 900}});
  await serve(lateMonth, {now: '2027-01-01T09:00:00Z'});
  await lateMonth.goto('https://aa.test/arbitraryanalysis/community/');
  await lateMonth.waitForSelector('body[data-ready="true"]');
  await lateMonth.locator('[data-sort="month"]').click();
  assert.deepEqual(await lateMonth.locator('.index-card .like-split-count').allTextContents(), ['—counted', '—counted', '—counted']);
  assert.match(await lateMonth.locator('#sort-note').textContent(), /^December 2026 ended Jan 1, 12:00 AM PST and this month has not been counted yet/);

  // Removed from rankings by a maintainer: still listed with its likes, marked, explained, and placed last in like tabs.
  const moderated = await browser.newPage({viewport: {width: 1440, height: 900}});
  const removal = {at: '2026-12-16T08:00:00Z', by: 'maintainer', reason: 'Coordinated likes from new accounts, see the report', record: 'https://github.com/o/r/issues/12'};
  await serve(moderated, {likesBody: {...likes, indices: {...likes.indices, 'beta-mix': {...likes.indices['beta-mix'], removed_from_rankings: removal}}}});
  await moderated.goto('https://aa.test/arbitraryanalysis/community/');
  await moderated.waitForSelector('body[data-ready="true"]');
  assert.deepEqual(await order(moderated), ['fixture-mix', 'gamma-mix', 'beta-mix'], 'beta (3 this week) is listed after the ranked indices');
  const betaCard = moderated.locator('.index-card[data-slug="beta-mix"]');
  assert.equal(await betaCard.locator('.like-split-count').textContent(), '3counted', 'its likes are still shown');
  assert.equal(await betaCard.locator('.index-badge.removed').textContent(), 'Removed from rankings');
  assert.match(await betaCard.locator('.index-badge.removed').getAttribute('title'), /by @maintainer on Dec 16, 2026: Coordinated likes/);
  assert.equal(await moderated.locator('.index-card .index-badge.removed').count(), 1, 'nothing else is marked');
  await moderated.locator('[data-sort="newest"]').click();
  assert.deepEqual(await order(moderated), ['gamma-mix', 'beta-mix', 'fixture-mix'], 'Newest ignores removals');
  await moderated.goto('https://aa.test/arbitraryanalysis/community/#index=beta-mix');
  await moderated.locator('.removed-note').waitFor();
  assert.match(await moderated.locator('.removed-note').textContent(), /^Removed from rankings and the hall of fame by @maintainer on December 16, 2026: Coordinated likes from new accounts, see the report\. Its likes are still counted and shown\. Decision record ↗$/);
  assert.equal(await moderated.locator('.removed-note a').getAttribute('href'), removal.record);
  assert.match(await page.locator('#hall-content .hall-note').textContent(), /Monday to Sunday and months are calendar months, both in California time/);

  // likes.json missing: counted numbers are unknown ("—"), never 0, and the page says so.
  const noLikes = await browser.newPage({viewport: {width: 390, height: 844}});
  noLikes.on('pageerror', error => errors.push(error.message));
  await serve(noLikes, {likesBody: null});
  await noLikes.goto('https://aa.test/arbitraryanalysis/community/');
  await noLikes.waitForSelector('body[data-ready="true"]');
  assert.deepEqual(await noLikes.locator('.index-card .like-split-count').allTextContents(), ['—counted', '—counted', '—counted']);
  assert.match(await noLikes.locator('#sort-note').textContent(), /counted likes could not be loaded/);
  assert.ok(await noLikes.evaluate(() => document.documentElement.scrollWidth) <= 390, 'cards with counts fit a phone');
  await noLikes.goto('https://aa.test/arbitraryanalysis/community/#index=fixture-mix');
  await noLikes.locator('#index-detail [data-counted-line]').waitFor();
  assert.match(await noLikes.locator('#index-detail [data-counted-line]').textContent(), /Counted for rankings: — · Counted likes could not be loaded\./);
  assert.ok(await noLikes.evaluate(() => document.documentElement.scrollWidth) <= 390, 'detail like panel fits a phone');

  // An index published after the last hourly run is "not counted yet", not 0.
  const fresh = await browser.newPage({viewport: {width: 1440, height: 900}});
  const stale = {...likes, generated_at: '2026-12-12T00:00:00.000Z', indices: {'fixture-mix': likes.indices['fixture-mix'], 'beta-mix': likes.indices['beta-mix']}};
  // created_at comes from git with a local offset: 20:00 -08:00 on Dec 11 is after midnight UTC on Dec 12.
  await serve(fresh, {likesBody: stale, indexList: indices.map(index => index.slug === 'gamma-mix' ? {...index, created_at: '2026-12-11T20:00:00-08:00'} : index)});
  await fresh.goto('https://aa.test/arbitraryanalysis/community/');
  await fresh.waitForSelector('body[data-ready="true"]');
  const gammaCount = fresh.locator('.index-card[data-slug="gamma-mix"] .like-split-count');
  assert.equal(await gammaCount.textContent(), '—counted');
  assert.match(await gammaCount.getAttribute('title'), /Published after the last hourly count/);
  assert.equal(await fresh.locator('.index-card[data-slug="beta-mix"] .like-split-count').textContent(), '3counted');

  // A likes file that was never filled by a stats run (no generated_at) is not evidence of zero likes.
  const pending = await browser.newPage({viewport: {width: 1440, height: 900}});
  await serve(pending, {likesBody: {schema_version: 1, indices: {}, windows: {}, top: {}}});
  await pending.goto('https://aa.test/arbitraryanalysis/community/');
  await pending.waitForSelector('body[data-ready="true"]');
  assert.deepEqual(await pending.locator('.index-card .like-split-count').allTextContents(), ['—counted', '—counted', '—counted']);
  assert.match(await pending.locator('#sort-note').textContent(), /likes have not been counted yet/);

  assert.deepEqual(errors, []);
  await browser.close();
  fs.rmSync(path.dirname(out), {recursive: true, force: true});
  console.log('PASS: Popular Indices gallery renders built indices under a subpath, sorts each tab (week/month/all-time/newest) by likes with newest-first ties, lists each period’s top five, lazy-loads giscus per detail, round-trips Open in builder, and shares an identical header with the builder.');
})().catch(error => { console.error(error); process.exit(1); });
