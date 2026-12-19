'use strict';
// Negative and positive cases for scripts/validate_indices.cjs against the real catalog.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const {exampleIndex, writeIndices} = require('./fixtures/example-index.cjs');
const base = exampleIndex();
const run = (index, name = `${index.slug}.json`, strict = true) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-indices-'));
  fs.writeFileSync(path.join(dir, name), JSON.stringify(index));
  try { execFileSync('node', [path.join(ROOT, 'scripts/validate_indices.cjs'), '--dir', dir, ...(strict ? ['--strict', path.basename(name, '.json')] : [])], {stdio: 'pipe'}); return ''; }
  catch (error) { return String(error.stderr); }
};
const clone = changes => ({...structuredClone(base), ...changes});

assert.equal(run(base), '', 'the reference example passes strict validation');
assert.match(run(clone({ranking: [...base.ranking].reverse()})), /does not match the recomputed ranking/);
assert.equal(run(clone({ranking: [...base.ranking].reverse()}), undefined, false), '', 'drift in an untouched index is reported, not failed');
assert.equal(run(clone({catalog_sha256: '0'.repeat(64)})), '', 'an older catalog is accepted when the ranking still reproduces');
assert.match(run(base, 'renamed.json'), /Filename must be indices\/fixture-mix.json/);
assert.match(run(clone({weights: base.weights.map((w, i) => i ? w : {...w, weight_percent: w.weight_percent + 1})})), /total exactly 100/);
assert.match(run(clone({weights: [{benchmark_id: 'no-such-card', weight_percent: 100}]})), /must exist in the repository/);
assert.match(run(clone({extra: true})), /Unknown field "extra"/);
assert.match(run(clone({author: '@someone'})), /GitHub username/);
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/catalog.json'), 'utf8'));
const sparse = catalog.benchmarks.find(card => base.models.some(id => !Number.isFinite(card.scores[id])));
assert.match(run(clone({weights: [{benchmark_id: sparse.id, weight_percent: 100}]})), /Incomplete:/);
console.log('PASS: index submissions validate structure, coverage, filenames, weights, older catalogs and ranking drift.');
