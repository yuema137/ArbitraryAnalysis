'use strict';
// Site submission -> rendered GitHub issue form -> indices/<slug>.json, with ownership and validation errors.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {evaluate} = require('../web/custom-index.js');
const publish = require('../web/publish-index.js');
const issue = require('../scripts/index_from_issue.cjs');

const ROOT = path.resolve(__dirname, '..');
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/catalog.json'), 'utf8'));
const {exampleIndex, writeIndices} = require('./fixtures/example-index.cjs');
const example = exampleIndex();
const weights = example.weights.map(entry => ({benchmarkId: entry.benchmark_id, weightPercent: entry.weight_percent}));

// Rendered body of .github/ISSUE_TEMPLATE/publish-index.yml as GitHub stores it.
const body = (json, boxes = ['X', 'X']) => [
  '### Index JSON', '', '```json', json, '```', '', '### Notes for reviewers', '', '_No response_', '',
  '### Confirmation', '', `- [${boxes[0]}] I built this index on the Arbitrary Analysis site and the JSON is unmodified, so its ranking comes from the published benchmark scores.`,
  `- [${boxes[1]}] I agree that the index is published under the repository license and that my GitHub username is shown as its author.`, '',
].join('\n');
const tmpIndices = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-issue-'));

// publish-index.js: slugs and field validation match the validator's rules.
assert.equal(publish.slugify('Café Ünïcode — My Index!'), 'cafe-unicode-my-index');
assert.equal(publish.slugify('AI'), 'ai-index');
assert.equal(publish.slugify('  '), 'my-index');
assert.equal(publish.slugify('x'.repeat(100)).length, 64);
assert.deepEqual(publish.fieldErrors({title: 'Good title', author: '@octocat', description: ''}), {});
assert.deepEqual(Object.keys(publish.fieldErrors({title: 'ab', author: 'bad--user-', description: 'x'.repeat(281)})).sort(), ['author', 'description', 'title']);

// Ranking-mode result: the lineup is the target ranking plus inserted models, ranked by evaluate().
const lineup = catalog.default_model_ids;
const rankingResult = {rankingMode: 'full', weights: weights.map(w => ({...w, weight: w.weightPercent / 100})), targetRanking: [...lineup].reverse(), addedModelIds: [],
  actual: evaluate(catalog, weights, lineup).actual};
const fromRanking = publish.buildSubmission(catalog, rankingResult, {title: 'Reverse Target', author: 'octocat', description: ''}, evaluate).submission;
assert.equal(fromRanking.built_with, 'ranking');
assert.deepEqual(fromRanking.models, [...lineup].reverse());
assert.deepEqual(new Set(fromRanking.ranking), new Set(lineup));
assert.ok(!('description' in fromRanking), 'empty description is omitted');
// Weight-mode result: all covered configurations, published as the top 30.
const manual = evaluate(catalog, weights);
const fromWeights = publish.buildSubmission(catalog, {...manual, rankingMode: 'benchmarks'}, {title: 'Five Benchmark Mix', author: 'octocat', description: 'Short.'}, evaluate);
assert.equal(fromWeights.submission.built_with, 'weight');
assert.equal(fromWeights.submission.models.length, Math.min(30, manual.actual.length));
assert.deepEqual(fromWeights.submission.ranking, manual.actual.slice(0, 30).map(row => row.id));
assert.equal(fromWeights.truncatedFrom, manual.actual.length > 30 ? manual.actual.length : 0);
assert.deepEqual(Object.keys(fromWeights.submission), ['schema_version', 'slug', 'title', 'author', 'description', 'built_with', 'catalog_sha256', 'models', 'weights', 'ranking']);
const many = catalog.models.slice(0, 31).map(m => m.id);
assert.throws(() => publish.buildSubmission(catalog, {...rankingResult, targetRanking: many, actual: many.map(id => ({id}))}, {title: 'Too many'}, evaluate), /at most 30 models/);
// The issue URL carries the template, title and the compact JSON in the textarea id.
const url = new URL(publish.issueUrl('owner/repo', fromWeights.submission));
assert.equal(url.origin + url.pathname, 'https://github.com/owner/repo/issues/new');
assert.equal(url.searchParams.get('template'), 'publish-index.yml');
assert.equal(url.searchParams.get('title'), '[Index] Five Benchmark Mix');
assert.deepEqual(JSON.parse(url.searchParams.get('index-json')), fromWeights.submission);

// Section parsing and JSON extraction.
assert.equal(issue.section(body('{}'), 'Notes for reviewers').trim(), '_No response_');
assert.deepEqual(issue.extractIndexJson('### Index JSON\r\n\r\n```json\r\n{"a": 1}\r\n```\r\n'), {a: 1});
assert.deepEqual(issue.extractIndexJson('pasted without a fence {"a": [1]} thanks'), {a: [1]});
assert.throws(() => issue.extractIndexJson(body('not json')), /No JSON object/);
assert.throws(() => issue.extractIndexJson(body('{"a": }')), /not valid JSON/);
assert.deepEqual(issue.confirmationErrors(body('{}')), []);
assert.match(issue.confirmationErrors(body('{}', ['X', ' ']))[0], /tick every confirmation/);
assert.match(issue.confirmationErrors('### Index JSON\n\n{}')[0], /checkboxes are missing/);

// End to end: the site's submission passes, the author is forced to the issue author, the file is canonical.
for (const submission of [fromRanking, fromWeights.submission]) {
  const dir = tmpIndices();
  const result = issue.processIssue({body: body(JSON.stringify(submission)), author: 'RealUser', indicesDir: dir});
  assert.deepEqual(result.errors, [], `${submission.built_with} submission must validate`);
  assert.equal(result.ok, true);
  const written = fs.readFileSync(path.join(dir, `${submission.slug}.json`), 'utf8');
  assert.equal(written, issue.formatIndex({...submission, author: 'RealUser'}));
  assert.equal(JSON.parse(written).author, 'RealUser');
  assert.match(result.notes.join(' '), /set to @RealUser/);
  assert.equal(result.live_ranking[0].id, submission.ranking[0]);
}

// Ownership: an existing index (on main or on a pending branch) can only be updated by its author.
{
  const dir = tmpIndices();
  fs.writeFileSync(path.join(dir, 'five-benchmark-mix.json'), JSON.stringify({...fromWeights.submission, author: 'someone-else'}));
  const taken = issue.processIssue({body: body(JSON.stringify(fromWeights.submission)), author: 'RealUser', indicesDir: dir});
  assert.equal(taken.ok, false);
  assert.match(taken.errors.join(' '), /already used by @someone-else in main/);
  const update = issue.processIssue({body: body(JSON.stringify(fromWeights.submission)), author: 'Someone-Else', indicesDir: dir});
  assert.equal(update.ok, true, 'the existing author (case-insensitive) may update');
  assert.match(update.notes.join(' '), /updates the existing index/);
  const pending = issue.processIssue({body: body(JSON.stringify(fromWeights.submission)), author: 'RealUser', indicesDir: tmpIndices(), pending: () => ({author: 'early-bird'})});
  assert.match(pending.errors.join(' '), /already used by @early-bird in a pending submission/);
}

// Validation errors are reported, and nothing is written.
{
  const dir = tmpIndices();
  const tampered = {...fromWeights.submission, ranking: [...fromWeights.submission.ranking].reverse()};
  const result = issue.processIssue({body: body(JSON.stringify(tampered)), author: 'RealUser', indicesDir: dir});
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /does not match the recomputed ranking/);
  assert.deepEqual(fs.readdirSync(dir), []);
  const unchecked = issue.processIssue({body: body(JSON.stringify(fromWeights.submission), [' ', 'X']), author: 'RealUser', indicesDir: dir});
  assert.equal(unchecked.ok, false);
  const badSlug = issue.processIssue({body: body(JSON.stringify({...fromWeights.submission, slug: '../../etc'})), author: 'RealUser', indicesDir: dir});
  assert.match(badSlug.errors.join(' '), /slug must be/);
  const extra = issue.processIssue({body: body(JSON.stringify({...fromWeights.submission, score: 100})), author: 'RealUser', indicesDir: dir});
  assert.match(extra.errors.join(' '), /Unknown field "score"/);
  const badAuthor = issue.processIssue({body: body(JSON.stringify(fromWeights.submission)), author: 'bad user', indicesDir: dir});
  assert.match(badAuthor.errors.join(' '), /not a valid GitHub username/);
  assert.deepEqual(fs.readdirSync(dir), []);
}

console.log('PASS: publish JSON and issue URL, issue-form parsing, forced author, slug ownership, isolated strict validation and canonical index files.');
