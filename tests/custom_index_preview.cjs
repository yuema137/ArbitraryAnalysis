/* Integration checks: use a real generated preview; replace only its catalog for deterministic cases.
 * PLAYWRIGHT_MODULE=/path/to/playwright node tests/custom_index_preview.cjs
 * Reads preview/index.html and serves it through route interception. No build or server is started here. */
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const preview = fs.readFileSync(path.join(root, 'preview/index.html'), 'utf8');
const datasetPattern = /(<script id="dataset" type="application\/json">)([\s\S]*?)(<\/script>)/;
const native = JSON.parse(preview.match(datasetPattern)[2]);
function fixture() {
  const data = structuredClone(native);
  data.models = Array.from({length:17}, (_, i) => ({...data.models[i % data.models.length],
    id:`fixture-model-${i}`, name:`Fixture model ${i}`, foundation_name:`Fixture model ${i}`,
    foundation_id:`fixture-foundation-${i}`, source_settings_group_id:`fixture-group-${i}`, effort:'high'}));
  data.model_groups = [];
  data.benchmark_tags = [{id:'coding',label:'Coding',dimension:'content'},{id:'finance',label:'Finance',dimension:'content'},
    {id:'computer-use',label:'Computer Use',dimension:'method'},{id:'web-browsing',label:'Web Browsing',dimension:'method'}];
  data.default_model_ids = [0,2,3,4,5,6,7,8].map(i => data.models[i].id);
  data.benchmarks = Array.from({length:9}, (_, i) => {
    const card = {...native.benchmarks[0], id:`fixture-card-${i}`, family_id:`fixture-family-${i === 8 ? 0 : i}`,
      name:`Fixture benchmark ${i}`, category:'Fixture', maintenance_status:'active', scores:{}, score_provenance:{},
      tags:[['coding','computer-use'],['finance','web-browsing'],['coding','web-browsing'],['finance','computer-use'],['coding','finance','computer-use'],['computer-use'],['coding'],['finance'],[]][i]};
    data.models.forEach((model, j) => {
      if (j === 16 && i === 7) return;
      const score = j === 15 ? 0 : j === 1 ? .9 : (90 - j * 4) / 100;
      card.scores[model.id] = score;
      card.score_provenance[model.id] = {source_url:'https://example.com/fixture', effort:'high', protocol:'Deterministic integration fixture'};
    });
    return card;
  });
  return data;
}
const data = fixture();
async function open(browser, viewport, synthetic = true) {
  const page = await browser.newPage({viewport, acceptDownloads:true});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('https://custom-index.test/', route => route.fulfill({contentType:'text/html', body:synthetic
    ? preview.replace(datasetPattern, (_, start, old, end) => start + JSON.stringify(data).replace(/</g,'\\u003c') + end) : preview}));
  await page.goto('https://custom-index.test/');
  await page.locator('.model-row').first().waitFor();
  return {page, errors};
}
async function exported(page) {
  const event = page.waitForEvent('download');
  await page.locator('#export-button').click();
  return JSON.parse(fs.readFileSync(await (await event).path(), 'utf8'));
}
async function svgMetadata(page) {
  return page.locator('#chart-preview svg metadata').evaluate(node => JSON.parse(node.textContent));
}
async function noOverflow(page, width) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= width, `page must fit ${width}px viewport`);
}
async function cartAdd(page, id, percent) {
  await page.locator(`[data-cart-add="${id}"]`).click();
  await page.locator('#allocation-percent').fill(String(percent));
  await page.locator('#allocation-confirm').click();
  await page.locator('#allocation-dialog').waitFor({state:'hidden'});
}
async function manualChecks(browser, viewport) {
  const {page, errors} = await open(browser, viewport);
  if (viewport.width > 800) {
    const generate = await page.locator('#generate-button').boundingBox();
    assert.ok(generate.y + generate.height <= viewport.height,'primary generate action must fit the initial desktop viewport');
  }
  const rankingColor = await page.locator('#target-mode-button').evaluate(node => getComputedStyle(node).backgroundColor);
  await page.locator('#manual-mode-button').click();
  await page.waitForTimeout(250);
  const weightColor = await page.locator('#manual-mode-button').evaluate(node => getComputedStyle(node).backgroundColor);
  assert.notEqual(weightColor,rankingColor,'active modes must use distinct highlight colors');
  assert.equal(await page.locator('#manual-mode-button').getAttribute('aria-selected'),'true');
  assert.match(await page.locator('#manual-mode-button').textContent(),/Build Index by Weight/);
  assert.equal(await page.locator('#lab').isVisible(),false);
  await cartAdd(page,'fixture-card-0',100);
  assert.equal(await page.locator('[data-cart-add="fixture-card-8"]').isDisabled(),true,'alternate card in same family must be blocked');
  const first = page.locator('[data-manual-weight="fixture-card-0"]');
  for (const bad of ['99','0','-1','100.5','']) {
    await first.fill(bad);
    assert.equal(await page.locator('#manual-rank').isDisabled(),true,`invalid percentage ${bad} must block evaluation`);
  }
  await first.fill('100');
  assert.equal(await page.locator('#manual-rank').isDisabled(),false);
  await first.fill('13');
  for (let i=1;i<8;i++) await cartAdd(page,`fixture-card-${i}`,i < 4 ? 13 : 12);
  assert.match(await page.locator('#manual-total').textContent(),/Total 100%/);
  await page.locator('#manual-rank').click();
  assert.equal(await page.locator('.actual-rank:not(.incomplete-result)').count(),16);
  const incomplete = page.locator('.incomplete-result');
  assert.equal(await incomplete.count(),0,'unranked models stay collapsed until searched');
  assert.match(await page.locator('#manual-outcome-rows .incomplete-heading').textContent(),/1 other models are missing/);
  const ranks = await page.locator('.actual-rank:not(.incomplete-result) .actual-position').allTextContents();
  assert.deepEqual(ranks.slice(0,3),['1','1','3'],'ties must share competition rank');
  assert.equal(await page.locator('.actual-rank:not(.incomplete-result)').last().locator('.actual-score').textContent(),'0.00','recorded zero remains a ranked score');
  await page.locator('#manual-outcome-search').fill('Fixture model 16');
  assert.equal(await page.locator('.actual-rank:not(.incomplete-result)').count(),0);
  assert.equal(await incomplete.count(),1);
  assert.match(await incomplete.textContent(),/Fixture model 16[\s\S]*7\/8 coverage/);
  assert.equal(await incomplete.locator('.actual-score').textContent(),'—');
  assert.equal(await incomplete.locator('.actual-position').textContent(),'—');
  await page.locator('#manual-outcome-search').fill('');
  const config = await exported(page);
  assert.equal(config.rankingMode,'benchmarks');
  assert.equal(config.weightSource,'manual');
  assert.deepEqual(config.targetRanking,[]);
  assert.deepEqual(config.targetPositions,[]);
  assert.equal(config.result.actual.length,16);
  assert.equal(config.result.incomplete[0].score,null);
  assert.equal(config.result.incomplete[0].rank,null);
  assert.equal(config.result.incomplete[0].coverage,'7/8');
  assert.equal(config.result.weights.reduce((n,row) => n + row.weightPercent,0),100);
  const metadata = await svgMetadata(page);
  assert.equal(metadata.weightSource,'manual');
  assert.equal(metadata.rankingMode,'benchmarks');
  assert.equal(metadata.presentation.displayedModelIds.length,12);
  assert.equal(metadata.actualRanking.length,16);
  const longMix = await page.evaluate(() => {
    const original = window.ArbitraryAnalysis.data;
    const catalog = {...original, benchmarks:Array.from({length:13}, (_,i) => ({...original.benchmarks[0], id:`long-${i}`, family_id:`long-family-${i}`}))};
    const evaluated = window.AACustomIndex.evaluate(catalog,catalog.benchmarks.map((row,i) => ({benchmarkId:row.id,weightPercent:i<9?8:7})));
    const report = window.AAChart.createReport({...evaluated,rankingMode:'benchmarks',weightSource:'manual'},catalog);
    const doc = new DOMParser().parseFromString(report.svg,'image/svg+xml');
    return {metadata:JSON.parse(doc.querySelector('metadata').textContent),visible:doc.documentElement.textContent};
  });
  assert.equal(longMix.metadata.weights.length,13);
  assert.equal(longMix.metadata.presentation.displayedBenchmarkIds.length,12);
  assert.match(longMix.visible,/BENCHMARK MIX \/ 12 OF 13/);
  assert.match(longMix.visible,/FULL BENCHMARK MIX IN JSON \/ METADATA/);
  const chart = await page.locator('#chart-preview svg').textContent();
  assert.match(chart,/WEIGHTS SELECTED BY YOU/);
  assert.match(chart,/Top 12 of 16/);
  assert.doesNotMatch(chart,/TARGET ORDER (?:NOT )?REALIZED|WEIGHTS SELECTED BY THE PROGRAM/);
  await page.locator('#target-mode-button').click();
  assert.equal(await page.locator('#manual-builder').isVisible(),false);
  assert.deepEqual((await exported(page)).result, config.result,'switching tabs must retain result context');
  await page.locator('#manual-mode-button').click();
  assert.equal(await first.inputValue(),'13');
  assert.deepEqual((await exported(page)).result, config.result);
  await noOverflow(page, viewport.width);
  assert.deepEqual(errors,[]);
  await page.close();
}
async function openTagAxis(filter, dimension) {
  const trigger = filter.locator(`[data-tag-toggle="${dimension}"]`);
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
  await filter.locator(`[data-tag-popover="${dimension}"]`).waitFor({state:'visible'});
}
async function draftTag(filter, selector, dimension) {
  if (dimension) await openTagAxis(filter,dimension);
  await filter.locator(selector).click();
  if (dimension) {
    assert.equal(await filter.locator(`[data-tag-toggle="${dimension}"]`).getAttribute('aria-expanded'),'true','multi-select stays open while choosing tags');
    await filter.locator(`[data-tag-popover="${dimension}"] [data-tag-done]`).click();
    assert.equal(await filter.locator(`[data-tag-popover="${dimension}"]`).isVisible(),false,'Done closes the tag picker');
  }
}
async function tagChecks(browser) {
  const {page,errors} = await open(browser,{width:1366,height:900});
  const ranking = page.locator('#ranking-tag-filter'), manual = page.locator('#manual-tag-filter');
  const eligible = () => page.locator('#eligible-count').textContent();
  const manualCount = () => page.locator('.manual-card').count();
  async function sideBySide(filter) {
    const content = await filter.locator('[data-tag-toggle="content"]').boundingBox();
    const method = await filter.locator('[data-tag-toggle="method"]').boundingBox();
    assert.ok(method.x >= content.x + content.width - 2 && Math.abs(method.y-content.y)<3,'collapsed tag axes must share one desktop toolbar row');
  }
  async function applyRanking(tag, expected) {
    const before = await eligible();
    await draftTag(ranking,`[data-benchmark-tag="${tag}"]`,data.benchmark_tags.find(item => item.id === tag).dimension);
    assert.equal(await eligible(),before,'ranking draft must not change actual eligible pool');
    assert.equal(await page.locator('#ranking-apply-tags').isDisabled(),false);
    assert.match(await page.locator('#ranking-tag-pending').textContent(),/pending/i);
    await page.locator('#ranking-apply-tags').click();
    assert.match(await eligible(),new RegExp(`^${expected} benchmarks`));
    assert.equal(await page.locator('#ranking-apply-tags').isDisabled(),true);
    assert.match(await page.locator('#ranking-tag-pending').textContent(),/applied/i);
  }
  async function applyManual(selector, expected, dimension) {
    const before = await manualCount();
    await draftTag(manual,selector,dimension);
    assert.equal(await manualCount(),before,'manual draft must not change visible source cards');
    assert.equal(await page.locator('#manual-apply-tags').isDisabled(),false);
    assert.match(await page.locator('#manual-tag-pending').textContent(),/pending/i);
    await page.locator('#manual-apply-tags').click();
    assert.equal(await manualCount(),expected);
    assert.equal(await page.locator('#manual-apply-tags').isDisabled(),true);
    assert.match(await page.locator('#manual-tag-pending').textContent(),/applied/i);
  }
  assert.equal(await ranking.locator('[data-tag-axis-all][aria-pressed="true"]').count(),2);
  assert.equal(await page.locator('[data-tag-match]').count(),0,'no AND/OR controls should be exposed');
  await page.locator('#benchmark-constraints-button').click();
  await sideBySide(ranking);
  assert.equal(await page.locator('#ranking-apply-tags').isDisabled(),true);
  await applyRanking('coding',4);
  await applyRanking('finance',7); // Union inside Domain.
  await applyRanking('computer-use',3); // Intersection between axes.
  await applyRanking('web-browsing',5); // Union inside Ability / Method.
  await page.getByRole('button',{name:'Close benchmark constraints',exact:true}).click();
  await page.locator('#generate-button').click();
  assert.equal(await page.locator('#form-error').isVisible(),true,'applied filtered pool must constrain solver eligibility');
  assert.equal(await page.locator('[name="benchmark"]:checked').count(),9,'tag filtering must preserve checked source cards');
  const draft = await exported(page);
  assert.deepEqual(draft.settings.benchmarkTags,['coding','finance','computer-use','web-browsing']);
  await page.locator('#manual-mode-button').click();
  assert.equal(await manual.locator('[data-tag-axis-all][aria-pressed="true"]').count(),2,'both manual axes independently default to All');
  assert.equal(await page.locator('#manual-apply-tags').isDisabled(),true);
  await sideBySide(manual);
  const rowGeometry = await page.locator('#manual-toolbar').evaluate(node => {
    const elements = [node.querySelector('#manual-search'),node.querySelector('[data-tag-toggle="content"]'),node.querySelector('[data-tag-toggle="method"]'),node.querySelector('#manual-apply-tags')];
    return elements.map(element => {const box=element.getBoundingClientRect();return box.y+box.height/2;});
  });
  assert.ok(Math.max(...rowGeometry)-Math.min(...rowGeometry)<5,'search, axis dropdowns, and Apply share one desktop toolbar row');
  const gridTop = (await page.locator('#manual-cards').boundingBox()).y;
  await openTagAxis(manual,'content');
  assert.ok(Math.abs((await page.locator('#manual-cards').boundingBox()).y-gridTop)<1,'open dropdown overlays cards without shifting their grid');
  await page.keyboard.press('Escape');
  assert.equal(await manual.locator('[data-tag-popover="content"]').isVisible(),false,'Escape closes the dropdown');
  await openTagAxis(manual,'method');
  await page.locator('#manual-title').click();
  assert.equal(await manual.locator('[data-tag-popover="method"]').isVisible(),false,'outside click closes the dropdown');
  assert.equal(await manualCount(),9);
  assert.equal(await page.locator('.manual-card p').count(),0,'manual cards must not show long protocol paragraphs');
  const card = page.locator('.manual-card').first();
  assert.match(await card.textContent(),/Fixture benchmark 0/);
  assert.match(await card.textContent(),/Coding/);
  assert.match(await card.textContent(),/Computer Use/);
  assert.match(await card.locator('a').textContent(),/^Source/);
  assert.ok(!(await card.textContent()).includes(data.benchmarks[0].protocol));
  await cartAdd(page,'fixture-card-6',100);
  await applyManual('[data-benchmark-tag="computer-use"]',4,'method');
  assert.equal(await page.locator('[data-manual-weight="fixture-card-6"]').inputValue(),'100');
  assert.match(await page.locator('#manual-tag-note').textContent(),/1 selected card is outside/);
  await applyManual('[data-benchmark-tag="web-browsing"]',6,'method');
  await applyManual('[data-benchmark-tag="coding"]',3,'content');
  await applyManual('[data-benchmark-tag="finance"]',5,'content');
  await applyManual('[data-tag-axis-all="content"]',6,'content');
  await applyManual('[data-tag-axis-all="method"]',9,'method');
  await applyManual('[data-benchmark-tag="coding"]',4,'content');
  await applyManual('[data-tag-all]',9);
  assert.equal(await page.locator('[data-cart-edit="fixture-card-6"]').count(),1);
  assert.equal(await page.locator('[data-manual-weight="fixture-card-6"]').inputValue(),'100');
  assert.deepEqual(errors,[]);
  await page.close();
}
async function budgetChecks(browser) {
  const {page,errors} = await open(browser,{width:1360,height:900});
  await page.locator('#manual-mode-button').click();
  const budget = () => page.locator('#manual-budget').textContent();
  assert.match(await budget(),/100%/);
  assert.equal(await page.locator('[data-manual-weight]').count(),0,'the cart starts empty with no automatic 100% allocation');
  assert.equal(await page.locator('#manual-rank').isDisabled(),true);
  await cartAdd(page,'fixture-card-0',30);
  assert.match(await budget(),/70%/);
  await cartAdd(page,'fixture-card-1',45);
  assert.match(await budget(),/25%/);
  assert.equal(await page.locator('#manual-budget-progress').evaluate(node => node.style.width),'75%');
  await page.locator('[data-cart-add="fixture-card-2"]').click();
  assert.equal(Number(await page.locator('#allocation-percent').getAttribute('max')),25);
  await page.locator('#allocation-percent').fill('26');
  if (!await page.locator('#allocation-confirm').isDisabled()) await page.locator('#allocation-confirm').click();
  assert.equal(await page.locator('#allocation-dialog').isVisible(),true,'over-budget allocation must not commit');
  assert.equal(await page.locator('[data-manual-weight="fixture-card-2"]').count(),0);
  assert.match(await budget(),/25%/);
  await page.keyboard.press('Escape');
  await page.locator('[data-manual-weight="fixture-card-0"]').fill('20');
  assert.match(await budget(),/35%/,'editing a cart percentage returns budget');
  await page.locator('[data-manual-remove="fixture-card-1"]').click();
  assert.match(await budget(),/80%/,'removing an item returns its allocation');
  await cartAdd(page,'fixture-card-1',45);
  assert.match(await budget(),/35%/);
  await cartAdd(page,'fixture-card-2',35);
  assert.match(await budget(),/0%/);
  assert.equal(await page.locator('#manual-budget-progress').evaluate(node => node.style.width),'100%');
  assert.match(await page.locator('#manual-total').textContent(),/100%/);
  assert.equal(await page.locator('#manual-rank').isDisabled(),false,'exactly 100% enables building the index');
  assert.ok(await page.locator('[data-manual-weight]').first().evaluate(node => parseFloat(getComputedStyle(node).fontSize)) >= 16,'cart percentage inputs remain readable');
  assert.deepEqual(errors,[]);
  await page.close();
}
async function nativeWeightLayout(page) {
  const geometry = await page.evaluate(() => {
    const cards = document.querySelector('#manual-cards');
    const rows = [...cards.querySelectorAll('.manual-card')].slice(0,2);
    const rect = node => {const r=node.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom};};
    const card = rows[0];
    return {scrollY:window.scrollY,list:rect(cards),sidebar:rect(document.querySelector('.manual-selection')),cards:rows.map(rect),
      titleFont:parseFloat(getComputedStyle(card.querySelector('strong')).fontSize),
      tagFont:parseFloat(getComputedStyle(card.querySelector('.benchmark-tag-chip')).fontSize)};
  });
  assert.ok(geometry.list.height >= 390,'native benchmark list keeps roughly 400px or more usable height at 900px');
  assert.ok(geometry.sidebar.width >= 280 && geometry.sidebar.width <= 330,'cart sidebar stays close to 300px');
  assert.ok(geometry.cards[1].x > geometry.cards[0].x && Math.abs(geometry.cards[1].y-geometry.cards[0].y)<2,'native cards form two columns');
  assert.ok(geometry.cards[0].bottom <= 900 && geometry.scrollY <= 1,'first cards are visible without scrolling the page');
  assert.ok(geometry.titleFont >= 16,'benchmark titles use at least 16px text');
  assert.ok(geometry.tagFont >= 12,'benchmark tag text uses at least 12px text');
  console.log('Native weight layout:',JSON.stringify(geometry));
}
async function pendingSolveChecks(browser) {
  const {page,errors} = await open(browser,{width:1366,height:900});
  await page.evaluate(() => {
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      postMessage(value,...args) { this.pending = setTimeout(() => super.postMessage(value,...args),5000); }
      terminate() { clearTimeout(this.pending); return super.terminate(); }
    };
  });
  await page.locator('#generate-button').click();
  await page.locator('#manual-mode-button').click();
  await cartAdd(page,'fixture-card-0',100);
  await page.locator('#manual-rank').click();
  const manual = await exported(page);
  assert.equal(manual.rankingMode,'benchmarks','manual evaluation must cancel a pending first solve without needing an existing result');
  await page.waitForTimeout(1200);
  assert.deepEqual((await exported(page)).result,manual.result);
  assert.deepEqual(errors,[]);
  await page.close();
}
async function insertionChecks(browser) {
  const {page, errors} = await open(browser, {width:1366,height:900});
  // Hold secondary stage until insertion aborts it; primary optimization and the UI remain real.
  await page.evaluate(() => {
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      postMessage(value, ...args) {
        this.calls = (this.calls || 0) + 1;
        if (this.calls === 2) this.pending = setTimeout(() => super.postMessage(value,...args),5000);
        else super.postMessage(value,...args);
      }
      terminate() { clearTimeout(this.pending); return super.terminate(); }
    };
  });
  await page.locator('#min-benchmarks').fill('8');
  await page.locator('#max-benchmarks').fill('8');
  await page.locator('#generate-button').click();
  await page.locator('#add-result-model').waitFor();
  const original = await exported(page);
  assert.equal(original.result.secondaryOptimizationStatus,'running');
  await page.locator('#add-result-model').click();
  assert.equal(await page.locator('[data-insert-result="fixture-model-16"]').isDisabled(),true);
  assert.match(await page.locator('[data-insert-result="fixture-model-16"]').locator('..').textContent(),/7\/8/);
  await page.locator('[data-insert-result="fixture-model-1"]').click();
  await page.getByRole('button',{name:'Close result model library'}).click();
  let expanded = await exported(page);
  assert.deepEqual(expanded.result.weights,original.result.weights);
  assert.deepEqual(expanded.targetRanking,original.targetRanking);
  assert.deepEqual(expanded.targetPositions,original.targetPositions);
  assert.deepEqual(expanded.result.originalTargetActual,original.result.actual);
  assert.deepEqual(expanded.result.addedModelIds,['fixture-model-1']);
  assert.equal(expanded.result.actual.length,9);
  assert.equal(expanded.result.secondaryOptimizationStatus,'cancelled');
  const metadata = await svgMetadata(page);
  assert.equal(metadata.actualRanking.length,9);
  assert.deepEqual(metadata.addedModelIds,['fixture-model-1']);
  assert.deepEqual(metadata.originalTargetActual,original.result.actual);
  await page.waitForTimeout(5200);
  assert.deepEqual((await exported(page)).result,expanded.result,'secondary completion cannot overwrite fixed insertion');
  await page.locator('[data-remove-result="fixture-model-1"]').click();
  const removed = await exported(page);
  assert.deepEqual(removed.result.weights,original.result.weights);
  assert.equal(removed.result.actual.length,8);
  await page.locator('#load-manual-weights').click();
  assert.match(await page.locator('#manual-budget').textContent(),/^0% remaining/);
  assert.equal(await page.locator('#manual-budget-progress').evaluate(node => node.style.width),'100%');
  assert.equal(await page.locator('#manual-mode-button').getAttribute('aria-selected'),'true');
  for (const row of original.result.weights) assert.equal(Number(await page.locator(`[data-manual-weight="${row.benchmarkId}"]`).inputValue()),Math.round(row.weight*100));
  assert.equal((await exported(page)).rankingMode,original.rankingMode,'loading weights must not relabel the existing target result');
  await page.locator('#manual-rank').click();
  assert.equal((await exported(page)).rankingMode,'benchmarks');
  assert.deepEqual(errors,[]);
  await page.close();
}
(async () => {
  const browser = await chromium.launch({headless:true});
  try {
    for (const viewport of [{width:1366,height:900},{width:390,height:844}]) await manualChecks(browser,viewport);
    await tagChecks(browser);
    await budgetChecks(browser);
    await pendingSolveChecks(browser);
    await insertionChecks(browser);
    const output = require('node:path').join(require('node:os').tmpdir(), 'aa-custom-index-preview');
    fs.mkdirSync(output,{recursive:true});
    const desktop = await open(browser,{width:1360,height:900},false);
    const geometry = await desktop.page.locator('#generate-button').boundingBox();
    assert.ok(geometry.y + geometry.height <= 900,'native primary action must fit the desktop viewport');
    console.log('Native 1360x900 generate geometry:',JSON.stringify(geometry));
    await desktop.page.screenshot({path:path.join(output,'latest-ranking.png')});
    await desktop.page.setViewportSize({width:1360,height:768});
    const shortGenerate = await desktop.page.locator('#generate-button').boundingBox();
    assert.ok(shortGenerate.y+shortGenerate.height <= 768,'native generate action fits the 768px desktop viewport');
    await desktop.page.screenshot({path:path.join(output,'latest-ranking-768.png')});
    await desktop.page.setViewportSize({width:1360,height:900});
    await desktop.page.locator('#manual-mode-button').click();
    await desktop.page.waitForTimeout(250);
    await nativeWeightLayout(desktop.page);
    await desktop.page.screenshot({path:path.join(output,'latest-weight.png')});
    await draftTag(desktop.page.locator('#manual-tag-filter'),'[data-benchmark-tag="science"]','content');
    await draftTag(desktop.page.locator('#manual-tag-filter'),'[data-benchmark-tag="research"]','method');
    await desktop.page.screenshot({path:path.join(output,'latest-tags-draft.png')});
    await desktop.page.locator('#manual-apply-tags').click();
    await desktop.page.screenshot({path:path.join(output,'latest-tags-applied.png')});
    console.log('Native applied sample Science + Research cards:',await desktop.page.locator('.manual-card').count());
    const nativeCartIds = await desktop.page.locator('[data-cart-add]').evaluateAll(nodes => nodes.slice(0,2).map(node => node.dataset.cartAdd));
    await cartAdd(desktop.page,nativeCartIds[0],30);
    await cartAdd(desktop.page,nativeCartIds[1],45);
    await desktop.page.waitForTimeout(200);
    const budgetRatio = await desktop.page.locator('#manual-budget-progress').evaluate(node => node.getBoundingClientRect().width / node.parentElement.getBoundingClientRect().width);
    assert.ok(Math.abs(budgetRatio-.75)<.01,'allocated budget bar reflects 75 percent after transition');
    await desktop.page.screenshot({path:path.join(output,'latest-cart-75.png')});
    assert.deepEqual(desktop.errors,[]);
    await desktop.page.close();
    const {page,errors} = await open(browser,{width:390,height:844},false);
    await page.locator('#manual-mode-button').click();
    await page.waitForTimeout(250);
    const mobileFirstCard = await page.locator('.manual-card').first().boundingBox();
    assert.ok(await page.locator('.compact-hero').isVisible(),'Weight mode keeps the shared page header on mobile');
    assert.ok(mobileFirstCard.y<844*1.25,'mobile benchmark selection starts just below the shared header');
    await page.screenshot({path:path.join(output,'latest-weight-mobile.png')});
    await openTagAxis(page.locator('#manual-tag-filter'),'content');
    await noOverflow(page,390);
    await page.keyboard.press('Escape');
    const firstCardId = await page.locator('[data-cart-add]').first().getAttribute('data-cart-add');
    await cartAdd(page,firstCardId,100);
    await page.locator('#manual-rank').click();
    await page.locator('#manual-outcome-rows .actual-rank').first().waitFor();
    const nativeExport = await exported(page);
    assert.ok(nativeExport.dataset.models.length > 100);
    assert.ok(nativeExport.result.actual.length > 0);
    await noOverflow(page,390);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('Custom index UI passed: desktop/mobile exact manual mix, validation, coverage, tie/zero, honest capped chart, exports, frozen insertion/removal, solver mix loading, mode context, native catalog smoke.');
  } finally { await browser.close(); }
})().catch(error => {console.error(error);process.exitCode=1;});
