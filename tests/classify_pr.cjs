'use strict';
const assert = require('node:assert/strict');
const {classify} = require('../scripts/classify_pr.cjs');

const indices = {'indices/mine.json': {author: 'Alice'}, 'indices/theirs.json': {author: 'bob'}};
const read = file => { if (!indices[file]) throw new Error('missing'); return indices[file]; };
const run = (lines, author = 'alice') => classify(lines, author, read);

assert.deepEqual(run(['A\tindices/mine.json']), {kind: 'index', slugs: ['mine'], errors: [], warnings: []}, 'authors match case-insensitively');
assert.match(run(['M\tindices/theirs.json']).errors[0], /only publish or edit your own index/);
assert.deepEqual(run(['A\tindices/theirs.json'], 'github-actions[bot]').errors, [], 'issue-form bot PRs are validated in their own workflow');
assert.match(run(['D\tindices/mine.json']).errors[0], /can't be deleted or renamed/);
assert.match(run(['R100\tindices/mine.json\tindices/new.json']).errors[0], /can't be deleted or renamed/);
assert.match(run(['A\tindices/mine.json', 'M\tweb/app.js']).errors.at(-1), /only change files in indices/);
assert.equal(run(['M\tdata/benchmarks/x.json', 'A\tdata/benchmark-tags.json']).kind, 'data');
assert.equal(run(['M\tweb/app.js', 'M\tREADME.md']).kind, 'code');
const mixed = run(['M\tdata/benchmarks/x.json', 'M\tweb/app.js']);
assert.equal(mixed.kind, 'mixed'); assert.equal(mixed.errors.length, 0); assert.match(mixed.warnings[0], /split/);
assert.equal(run([]).kind, 'code');
console.log('PASS: PR classification enforces index ownership, index-only PRs, and flags mixed PRs.');
