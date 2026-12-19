'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {evaluate, validateWeights} = require('../web/custom-index.js');

const provenance = {effort: 'high', raw_value: 80, raw_unit: '%', source_url: 'https://example.org/published', configuration_variant: 'exact'};
const data = {
  models: [
    {id: 'a', name: 'Alpha', effort: 'source-reported'},
    {id: 'b', name: 'Beta'}, {id: 'zero', name: 'Zero'},
    {id: 'partial', name: 'Partial'}, {id: 'missing', name: 'Missing'},
    {id: 'a-medium', name: 'Alpha medium', effort: 'medium'},
  ],
  benchmarks: [
    {id: 'x', name: 'X', family_id: 'family-x', scores: {a: .8, b: .5, zero: 0, partial: 1, 'a-medium': .2}, score_provenance: {a: provenance}},
    {id: 'y', name: 'Y', scores: {a: .4, b: .7, zero: 0, 'a-medium': .2}},
    {id: 'x-other-version', name: 'X alternative', family_id: 'family-x', scores: {a: .9}},
  ],
};
const weights = [{benchmarkId: 'x', weightPercent: 60}, {benchmarkId: 'y', weightPercent: 40}];
const before = JSON.stringify(data);
const answer = evaluate(data, weights);
assert.deepEqual(answer.actual.map(row => row.id), ['a', 'b', 'a-medium', 'zero']);
assert.equal(answer.actual[0].score, 64);
assert.equal(answer.actual[1].score, 58);
assert.equal(answer.models.find(row => row.id === 'zero').score, 0);
assert.equal(answer.models.find(row => row.id === 'zero').coverage, '2/2');
assert.deepEqual(answer.incomplete.map(row => [row.id, row.coverage, row.score, row.rank]), [
  ['partial', '1/2', null, null], ['missing', '0/2', null, null],
]);
assert.equal(answer.actual[0].measurements[0].provenance, provenance);
assert.equal(answer.actual[0].measurements[0].provenance.effort, 'high');
assert.equal(answer.benchmarks[0], data.benchmarks[0]);
assert.equal(JSON.stringify(data), before, 'Scoring must not mutate source cards or model settings.');
assert.deepEqual(weights, [{benchmarkId: 'x', weightPercent: 60}, {benchmarkId: 'y', weightPercent: 40}]);
assert.deepEqual(evaluate(data, [{benchmarkId: 'x', weight: .6}, {benchmarkId: 'y', weight: .4}]).actual, answer.actual);
assert.deepEqual(evaluate(data, weights, ['b', 'a']).actual.map(row => row.id), ['a', 'b']);
assert.deepEqual(evaluate(data, weights, []).actual, []);

// Eight distinct cards: seven observations must never become a seven-card average.
const eight = {models: data.models.slice(0, 2), benchmarks: Array.from({length: 8}, (_, i) => ({id: `card-${i}`, scores: i === 7 ? {a: .5} : {a: .5, b: 1}}))};
const eightWeights = eight.benchmarks.map((card, i) => ({benchmarkId: card.id, weightPercent: i === 7 ? 16 : 12}));
const coverage = evaluate(eight, eightWeights);
assert.deepEqual(coverage.actual.map(row => [row.id, row.score]), [['a', 50]]);
assert.deepEqual(coverage.incomplete.map(row => [row.id, row.coverage, row.rank, row.score]), [['b', '7/8', null, null]]);

const ties = {models: [{id: 'z', name: 'Z'}, {id: 'a', name: 'A'}, {id: 'low', name: 'Low'}], benchmarks: [{id: 'one', name: 'One', scores: {z: .5, a: .5, low: .1}}]};
const one = [{benchmarkId: 'one', weightPercent: 100}];
assert.deepEqual(evaluate(ties, one).actual.map(row => [row.id, row.rank]), [['z', 1], ['a', 1], ['low', 3]]);
assert.deepEqual(evaluate(ties, one, ['a', 'z', 'low']).actual.map(row => [row.id, row.rank]), [['a', 1], ['z', 1], ['low', 3]]);
const invalid = {models: [{id: 'n'}, {id: 'i'}, {id: 'u'}, {id: 'bool'}], benchmarks: [{id: 'one', scores: {n: NaN, i: Infinity, u: null, bool: false}}]};
assert.equal(evaluate(invalid, one).actual.length, 0);
assert.ok(evaluate(invalid, one).incomplete.every(row => row.covered === 0 && row.score === null));

for (const entries of [[], [{benchmarkId: 'unknown', weightPercent: 100}], [{benchmarkId: 'x', weightPercent: 99}],
  [{benchmarkId: 'x', weightPercent: 50}, {benchmarkId: 'x', weightPercent: 50}],
  [{benchmarkId: 'x', weightPercent: 50}, {benchmarkId: 'x-other-version', weightPercent: 50}],
  [{benchmarkId: 'x', weightPercent: 50.5}, {benchmarkId: 'y', weightPercent: 49.5}],
  [{benchmarkId: 'x', weightPercent: 0}, {benchmarkId: 'y', weightPercent: 100}],
  [{benchmarkId: 'x', weightPercent: '100'}], [{benchmarkId: 'x', weight: .999}],
  [{benchmarkId: 'x', weightPercent: 100, weight: .9}], [{benchmarkId: 'x', weightPercent: NaN}],
  [{benchmarkId: 'x', weightPercent: Infinity}], [{benchmarkId: 'x', weightPercent: -1}, {benchmarkId: 'y', weightPercent: 101}],
]) assert.throws(() => validateWeights(data, entries), Error);
assert.throws(() => evaluate(data, weights, ['a', 'a']), /distinct/);
assert.throws(() => evaluate(data, weights, ['not-in-library']), /repository/);
assert.throws(() => evaluate(data, weights, 'a'), /distinct/);

// Exercise the offline browser export without CommonJS or a real DOM.
const browser = {window: {}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../web/custom-index.js'), 'utf8'), browser);
assert.equal(typeof browser.window.AACustomIndex.evaluate, 'function');
assert.equal(browser.window.AACustomIndex.evaluate(data, weights).actual[0].score, 64);
console.log('Custom index scoring: validation, complete-only ranking, coverage, exact provenance, stable ties, and browser export passed.');
