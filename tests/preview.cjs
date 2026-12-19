/* Run with Playwright installed, or set PLAYWRIGHT_MODULE to an installed copy. */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

(async () => {
  const browser = await chromium.launch({headless: true});
  const page = await browser.newPage({viewport: {width: 1440, height: 900}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(process.env.PREVIEW_URL || 'file://' + path.resolve(__dirname, '../preview/index.html'));
  // Restored exact configurations must never masquerade as Published in the UI.
  await page.evaluate(() => {
    const ids = [...window.ArbitraryAnalysis.data.default_model_ids];
    const savedKimi = 'config-8b8dbb2ad47cc17d4e80';
    if (!window.ArbitraryAnalysis.data.models.some(model => model.id === savedKimi)) throw new Error('Missing saved Kimi fixture');
    ids[6] = savedKimi;
    localStorage.setItem('arbitrary-analysis-preview-v7-source-settings', JSON.stringify({selected: ids}));
  });
  await page.reload();
  const restored = page.locator('.model-row').nth(6);
  assert.equal(await restored.locator('.effort-select').inputValue(), await restored.getAttribute('data-id'));
  assert.match(await restored.locator('.effort-select option:checked').textContent(), /max/);
  await page.locator('#reset-button').click();
  assert.equal(await page.locator('#min-benchmarks').inputValue(), '6');
  assert.equal(await page.locator('#max-benchmarks').inputValue(), '12');
  assert.equal(await page.locator('#min-weight').inputValue(), '5');
  assert.equal(await page.locator('#max-weight').inputValue(), '25');
  const defaultCount = await page.evaluate(() => window.ArbitraryAnalysis.data.default_model_ids.length);
  const generationBox = await page.locator('#generate-button').boundingBox();
  assert.ok(generationBox.y + generationBox.height <= 900);
  assert.equal(await page.locator('.effort-select').count(), defaultCount);
  await page.locator('.model-row .provider-logo img').last().waitFor();
  const brandCheck = await page.locator('.model-row').evaluateAll(async rows => {
    const logos = rows.map(row => row.querySelector('.provider-logo img'));
    await Promise.all(logos.map(img => img?.decode()));
    return {allLoaded: logos.every(img => img && img.naturalWidth > 0 && img.src.startsWith('data:image/')),
      colors: new Set(rows.map(row => getComputedStyle(row).borderLeftColor)).size};
  });
  assert.ok(brandCheck.allLoaded, 'Every default model should have a loaded official logo offline');
  assert.equal(brandCheck.colors, 5);
  const rowLayout = await page.locator('.model-row').first().evaluate(row => {
    const elements = ['.provider-logo', '.model-name', '.effort-select'].map(selector => row.querySelector(selector).getBoundingClientRect());
    return {height: row.getBoundingClientRect().height, centers: elements.map(box => box.y + box.height / 2)};
  });
  assert.ok(rowLayout.height <= 42);
  assert.ok(Math.max(...rowLayout.centers) - Math.min(...rowLayout.centers) < 3);
  assert.equal(await page.locator('#chart-studio-title').textContent(), 'Publish Your Awesome Index');
  const firstEffort = page.locator('.effort-select').first();
  const originalEffortId = await firstEffort.inputValue();
  await firstEffort.selectOption({label: 'medium'});
  assert.notEqual(await page.locator('.effort-select').first().inputValue(), originalEffortId);
  await page.locator('.effort-select').first().selectOption(originalEffortId);
  assert.equal(await page.locator('.model-row').count(), defaultCount);
  await page.locator('#add-model-button').click();
  await page.locator('#model-search').fill('Kimi');
  await page.locator('[data-add]:not([disabled])').first().click();
  assert.equal(await page.locator('.model-row').count(), defaultCount + 1);
  await page.getByRole('button', {name: 'Close model library'}).click();
  const added = await page.locator('.model-row').last().getAttribute('data-id');
  await page.locator('.model-row').last().locator('[data-action="up"]').click();
  assert.equal(await page.locator('.model-row').nth(defaultCount - 1).getAttribute('data-id'), added);
  await page.locator('.model-row').nth(defaultCount - 1).locator('[data-action="remove"]').click();
  assert.equal(await page.locator('.model-row').count(), defaultCount);
  const first = await page.locator('.model-row').first().getAttribute('data-id');
  await page.locator('.model-row').first().dragTo(page.locator('.model-row').nth(2));
  assert.notEqual(await page.locator('.model-row').first().getAttribute('data-id'), first);
  await page.locator('#reset-button').click();
  const initialOrder = await page.locator('.model-row').evaluateAll(rows => rows.map(row => row.dataset.id));
  // Actual native drags must reach the padding outside both end rows.
  let listBox = await page.locator('#ranking-list').boundingBox();
  await page.locator('.model-row').first().dragTo(page.locator('#ranking-list'), {
    targetPosition: {x: listBox.width / 2, y: listBox.height - 2},
  });
  assert.equal(await page.locator('.model-row').last().getAttribute('data-id'), initialOrder[0]);
  listBox = await page.locator('#ranking-list').boundingBox();
  await page.locator('.model-row').last().dragTo(page.locator('#ranking-list'), {
    targetPosition: {x: listBox.width / 2, y: 2},
  });
  assert.deepEqual(await page.locator('.model-row').evaluateAll(rows => rows.map(row => row.dataset.id)), initialOrder);
  // Check the live marker while over an actual gap, then drop at that same slot.
  const gapDrag = await page.evaluate(() => {
    const list = document.getElementById('ranking-list');
    const rows = [...list.querySelectorAll('.model-row')];
    const transfer = new DataTransfer();
    rows[0].dispatchEvent(new DragEvent('dragstart', {bubbles: true, dataTransfer: transfer}));
    const above = rows[3].getBoundingClientRect(), below = rows[4].getBoundingClientRect();
    const y = (above.bottom + below.top) / 2;
    list.dispatchEvent(new DragEvent('dragover', {bubbles: true, cancelable: true, clientY: y, dataTransfer: transfer}));
    const marker = rows[4].classList.contains('drop-before');
    const indicator = getComputedStyle(rows[4], '::before');
    const visible = indicator.content !== 'none' && parseFloat(indicator.height) >= 3;
    list.dispatchEvent(new DragEvent('drop', {bubbles: true, cancelable: true, clientY: y, dataTransfer: transfer}));
    return {marker, visible};
  });
  assert.ok(gapDrag.marker && gapDrag.visible, 'The hovered gap must show a visible insertion marker');
  assert.equal(await page.locator('.model-row').nth(3).getAttribute('data-id'), initialOrder[0]);
  assert.equal(await page.locator('.drop-before,.drop-after,.dragging').count(), 0);
  await page.locator('#reset-button').click();
  await page.locator('#generate-button').click();
  await page.locator('.result-summary').waitFor();
  assert.equal(await page.locator('.actual-rank').count(), defaultCount);
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#export-button').click();
  const download = await downloadPromise;
  const exported = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  assert.equal(exported.status, 'solved');
  await page.locator('#benchmark-constraints-button').click();
  await page.locator('#benchmark-search').fill('Physics');
  assert.ok(await page.locator('.benchmark-card:visible').count() > 0);
  await page.locator('#benchmark-search').fill('');
  await page.getByRole('button', {name: 'Close benchmark constraints', exact: true}).click();
  assert.ok(exported.dataset.models.length >= 28);
  assert.ok(exported.dataset.benchmarks.length >= 100);
  assert.ok(exported.result.weights.every(entry => Number.isInteger(entry.weightPercent)));
  assert.ok(Math.abs(exported.result.weights.reduce((sum, entry) => sum + entry.weight, 0) - 1) < 1e-8);
  assert.ok(exported.result.engine.includes('mixed-integer'));
  assert.equal(await page.locator('input[type="range"]').count(), 0);
  assert.equal(await page.locator('#chart-preview svg').count(), 1);
  await page.locator('#chart-title').fill('Arbitrary Analysis: a deliberately chosen ruler');
  const svgDownloadPromise = page.waitForEvent('download');
  await page.locator('#download-svg').click();
  const svgDownload = await svgDownloadPromise;
  const svg = fs.readFileSync(await svgDownload.path(), 'utf8');
  assert.match(svg, /WEIGHTS SELECTED BY THE PROGRAM/);
  assert.match(svg, /<metadata>/);
  // The fallback note is required whenever a selected measurement used a source's default fallback configuration.
  if (/default-fallback/.test(svg)) assert.match(svg, /Default fallback/); else assert.doesNotMatch(svg, />Default fallback/);
  assert.match(svg, /modelConfigurations/);
  assert.match(svg, /vertical-bars-with-benchmark-sidebar/);
  assert.match(svg, /THE BENCHMARK MIX/);
  assert.match(svg, /id="aa-report-brand"/);
  assert.match(svg, />Arbitrary Analysis<\/text>/);
  assert.doesNotMatch(svg, /RANKING2INDEX/);
  assert.doesNotMatch(svg, /<text[^>]*>Published<\/text>/);
  assert.equal(exported.project, 'Arbitrary Analysis');
  assert.equal(exported.subtitle, undefined);
  assert.match(svg, /Arbitrary Analysis: a deliberately chosen ruler/);
  assert.match(svg, /TARGET ORDER (?:NOT )?REALIZED/);
  await svgDownload.saveAs(require('node:path').join(require('node:os').tmpdir(), 'arbitrary-analysis-report.svg'));
  await page.locator('#chart-theme').selectOption('midnight');
  const pngDownloadPromise = page.waitForEvent('download');
  await page.locator('#download-png').click();
  const pngDownload = await pngDownloadPromise;
  const png = fs.readFileSync(await pngDownload.path());
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), 2880);
  assert.ok(png.readUInt32BE(20) > 1000);
  await pngDownload.saveAs(require('node:path').join(require('node:os').tmpdir(), 'arbitrary-analysis-report.png'));
  await page.locator('#chart-section').evaluate(el => window.scrollTo({top: window.scrollY + el.getBoundingClientRect().top - 16, behavior: 'instant'}));
  const reportCard = await page.locator('#chart-section').boundingBox();
  assert.ok(reportCard.height <= 900 && reportCard.y >= -1 && reportCard.y + reportCard.height <= 901);
  await page.locator('#chart-preview').screenshot({path: require('node:path').join(require('node:os').tmpdir(), 'arbitrary-analysis-chart-preview.png')});
  await page.locator('#chart-theme').selectOption('editorial');
  // Per-card constraints are limits, not user-selected final weights.
  const eligibleFour = await page.evaluate(() => {
    const data = window.ArbitraryAnalysis.data;
    const ids = [...document.querySelectorAll('.model-row')].map(row => row.dataset.id);
    const used = new Set();
    return data.benchmarks.filter(b => ids.every(id => Number.isFinite(b.scores[id])) && !used.has(b.family_id) && used.add(b.family_id)).slice(0, 4).map(b => ({id: b.id, name: b.name}));
  });
  assert.equal(eligibleFour.length, 4);
  await page.locator('[name="benchmark"]').evaluateAll((inputs, allowed) => inputs.forEach(input => { input.checked = allowed.includes(input.value); input.dispatchEvent(new Event('input', {bubbles: true})); }), eligibleFour.map(b => b.id));
  await page.locator('#benchmark-constraints-button').click();
  const firstCard = page.locator(`.benchmark-card[data-benchmark-id="${eligibleFour[0].id}"]`);
  await page.locator('#benchmark-search').fill(eligibleFour[0].name);
  await firstCard.locator('.measurement-details > summary').click();
  assert.equal(await firstCard.locator('.measurement-row').count(), defaultCount);
  assert.ok(await firstCard.locator('.measurement-row a[href^="https://"]').count() > 0);
  await firstCard.locator('.benchmark-constraints > summary').click();
  await firstCard.locator('[data-bound="min"]').fill('20');
  await firstCard.locator('[data-bound="max"]').fill('40');
  await page.getByRole('button', {name: 'Close benchmark constraints', exact: true}).click();
  await page.locator('#min-benchmarks').fill('4');
  await page.locator('#max-benchmarks').fill('4');
  await page.locator('#generate-button').click();
  await page.locator('.result-summary').waitFor();
  const constrainedExportPromise = page.waitForEvent('download');
  await page.locator('#export-button').click();
  const constrainedDownload = await constrainedExportPromise;
  const constrained = JSON.parse(fs.readFileSync(await constrainedDownload.path(), 'utf8'));
  const cardId = await firstCard.getAttribute('data-benchmark-id');
  const constrainedWeight = constrained.result.weights.find(entry => entry.benchmarkId === cardId).weight;
  assert.ok(constrainedWeight >= .2 - 1e-6 && constrainedWeight <= .4 + 1e-6);
  await page.locator('#min-benchmarks').fill('5');
  await page.locator('#max-benchmarks').fill('6');
  await page.locator('#generate-button').click();
  assert.match(await page.locator('#form-error').textContent(), /No index satisfies/);
  assert.equal(await page.locator('.result-summary').count(), 0);
  await page.locator('#min-benchmarks').fill('1');
  await page.locator('#max-benchmarks').fill('3');
  await page.reload();
  assert.equal(await page.locator('.model-row').count(), defaultCount);
  assert.equal(await page.locator('#chart-title').inputValue(), 'Arbitrary Analysis: a deliberately chosen ruler');

  // An independent small enumerator cross-checks the MILP engine's objective.
  const repositoryChecks = await page.evaluate(async () => {
    const {optimize, optimizeRepository} = window.ArbitraryAnalysis;
    const settings = {minBenchmarks: 3, maxBenchmarks: 4, minWeight: .01, maxWeight: .6};
    const pool = Array.from({length: 8}, (_, i) => ({id: 'test-' + i, name: 'Test ' + i, scores: {a: 1 - i / 100, b: 0}}));
    const larger = await optimizeRepository(pool, ['a', 'b'], settings);
    const grouped = await optimizeRepository(pool.map(card => ({...card, family_id: 'same-family'})), ['a', 'b'], settings);
    const cards = pool.slice(0, 3);
    const perCard = {...settings, minBenchmarks: 3, maxBenchmarks: 3, benchmarkBounds: {'test-0': {min: .2, max: .3}}};
    const exact = optimize(cards, ['a', 'b'], perCard);
    const milp = await optimizeRepository(cards, ['a', 'b'], perCard);
    return {larger, grouped, exact, milp};
  });
  assert.ok(Math.abs(repositoryChecks.larger.margin - 99.59) < 1e-5);
  assert.equal(repositoryChecks.grouped, null);
  assert.ok(Math.abs(repositoryChecks.exact.margin - repositoryChecks.milp.margin) < 1e-5);

  // Independent analytic examples establish the direction and scale of the LP.
  const solverChecks = await page.evaluate(() => {
    const {optimize} = window.ArbitraryAnalysis;
    const settings = {minBenchmarks: 1, maxBenchmarks: 2, minWeight: 0.01, maxWeight: 1};
    const symmetric = [{id: 'x', name: 'X', scores: {a: 1, b: 0}}, {id: 'y', name: 'Y', scores: {a: 0, b: 1}}];
    const win = optimize(symmetric, ['a', 'b'], settings);
    const tie = optimize(symmetric, ['a', 'b'], {...settings, minBenchmarks: 2, minWeight: 0.5, maxWeight: 0.5});
    const dominated = optimize([{id: 'x', name: 'X', scores: {a: 0, b: 1}}], ['a', 'b'], settings);
    const impossible = optimize(symmetric, ['a', 'b'], {...settings, minBenchmarks: 2, maxWeight: 0.4});
    const reversed = optimize(symmetric, ['b', 'a'], settings);
    const identity = ['a', 'b', 'c'].map((id, index) => ({id, name: id, scores: {a: index === 0 ? 1 : 0, b: index === 1 ? 1 : 0, c: index === 2 ? 1 : 0}}));
    const threeWay = optimize(identity, ['a', 'b', 'c'], {...settings, minBenchmarks: 3, maxBenchmarks: 3});
    const capped = optimize(identity, ['a', 'b', 'c'], {...settings, minBenchmarks: 3, maxBenchmarks: 3, maxWeight: 0.5});
    return {win, tie, dominated, impossible, reversed, threeWay, capped};
  });
  assert.ok(solverChecks.win.realized);
  assert.ok(Math.abs(solverChecks.win.margin - 100) < 1e-7);
  assert.ok(!solverChecks.tie.realized && Math.abs(solverChecks.tie.margin) < 1e-7);
  assert.ok(!solverChecks.dominated.realized && Math.abs(solverChecks.dominated.margin + 100) < 1e-7);
  assert.equal(solverChecks.impossible, null);
  assert.ok(solverChecks.reversed.realized);
  assert.ok(Math.abs(solverChecks.threeWay.margin - 100 * (1 / 3 - 0.01)) < 1e-6);
  assert.ok(Math.abs(solverChecks.capped.margin - 100 / 6) < 1e-6);

  // Equal minimum gaps must prefer wider separation without trading away the primary objective.
  const separationChecks = await page.evaluate(async () => {
    const {optimize, optimizeRepository} = window.ArbitraryAnalysis;
    const settings = {minBenchmarks: 1, maxBenchmarks: 1, minWeight: .01, maxWeight: 1};
    const cards = [
      {id: 'tight', name: 'Tight', family_id: 'tight-family', scores: {a: .4, b: .2, c: 0}},
      {id: 'wide', name: 'Wide', family_id: 'wide-family', scores: {a: 1, b: .8, c: 0}},
    ];
    const exact = optimize(cards, ['a', 'b', 'c'], settings);
    const milp = await optimizeRepository(cards, ['a', 'b', 'c'], settings);
    const protectedCards = [{id: 'primary', name: 'Primary', scores: {a: .42, b: .21, c: 0}}, cards[1]];
    const primaryProtection = await optimizeRepository(protectedCards, ['a', 'b', 'c'], settings);
    const unreachable = await optimizeRepository([
      {id: 'reverse', name: 'Reverse', scores: {a: 0, b: .5, c: 1}},
    ], ['a', 'b', 'c'], settings);
    const NativeWorker = window.Worker;
    let timeoutFallback;
    let invalidFallback;
    try {
      window.Worker = class extends NativeWorker {
        postMessage(model) {
          if (model.optimize === 'averagePairwiseGap') {
            queueMicrotask(() => this.onmessage({data: {error: 'SOLVE_TIMEOUT'}}));
          } else super.postMessage(model);
        }
      };
      timeoutFallback = await optimizeRepository(cards, ['a', 'b', 'c'], settings);
      window.Worker = class extends NativeWorker {
        postMessage(model) {
          if (model.optimize === 'averagePairwiseGap') {
            queueMicrotask(() => this.onmessage({data: {answer: {feasible: true, bounded: true, w1: 100, z1: 1}}}));
          } else super.postMessage(model);
        }
      };
      invalidFallback = await optimizeRepository(protectedCards, ['a', 'b', 'c'], settings);
    } finally { window.Worker = NativeWorker; }
    return {exact, milp, primaryProtection, unreachable, timeoutFallback, invalidFallback};
  });
  for (const answer of [separationChecks.exact, separationChecks.milp]) {
    assert.equal(answer.weights[0].benchmarkId, 'wide');
    assert.ok(Math.abs(answer.minimumGap - 20) < 1e-7);
    assert.ok(Math.abs(answer.averagePairwiseGap - 200 / 3) < 1e-7);
    assert.ok(answer.minimumGap >= answer.primaryMinimumGap - answer.optimizationTolerance);
    assert.equal(answer.margin, answer.minimumGap);
    assert.equal(answer.secondaryOptimizationStatus, 'optimal');
    assert.ok(answer.optimizationTolerance <= 1e-8);
    assert.match(answer.optimizationPolicy, /Lexicographic/);
  }
  assert.equal(separationChecks.milp.weights[0].weightPercent, 100);
  assert.equal(separationChecks.primaryProtection.weights[0].benchmarkId, 'primary');
  assert.ok(Math.abs(separationChecks.primaryProtection.minimumGap - 21) < 1e-7);
  assert.equal(separationChecks.unreachable.realized, false);
  assert.equal(separationChecks.unreachable.secondaryOptimizationStatus, 'skipped_unrealized_target');
  assert.ok(Math.abs(separationChecks.unreachable.minimumGap + 50) < 1e-7);
  assert.equal(separationChecks.timeoutFallback.secondaryOptimizationStatus, 'timeout');
  assert.equal(separationChecks.invalidFallback.secondaryOptimizationStatus, 'invalid_solution');
  for (const answer of [separationChecks.timeoutFallback, separationChecks.invalidFallback]) {
    assert.equal(answer.weights.reduce((sum, entry) => sum + entry.weightPercent, 0), 100);
    assert.ok(Math.abs(answer.minimumGap - answer.primaryMinimumGap) < 1e-12);
  }
  assert.ok(Math.abs(separationChecks.timeoutFallback.minimumGap - 20) < 1e-7);
  assert.equal(separationChecks.invalidFallback.weights[0].benchmarkId, 'primary');
  assert.ok(Math.abs(separationChecks.invalidFallback.minimumGap - 21) < 1e-7);

  await page.setViewportSize({width: 1366, height: 768});
  await page.evaluate(() => window.scrollTo(0, 0));
  const compactBox = await page.locator('#generate-button').boundingBox();
  assert.ok(compactBox.y + compactBox.height <= 768);
  await page.screenshot({path: require('node:path').join(require('node:os').tmpdir(), 'aa-preview-desktop.png'), fullPage: true});
  await page.setViewportSize({width: 390, height: 844});
  await page.screenshot({path: require('node:path').join(require('node:os').tmpdir(), 'aa-preview-mobile.png'), fullPage: true});
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  // A fresh user can generate and download directly from the chart action.
  await page.reload();
  const oneClick = page.waitForEvent('download');
  await page.locator('#download-png').click();
  const oneClickDownload = await oneClick;
  assert.match(oneClickDownload.suggestedFilename(), /\.png$/);
  assert.equal(await page.locator('.result-summary').count(), 1);
  await browser.close();
  console.log('PASS: offline startup, add/search/remove, reorder/drag, generation/export, invalidation, invalid constraints, analytic solver cases, and mobile overflow.');
})().catch(error => { console.error(error); process.exit(1); });
