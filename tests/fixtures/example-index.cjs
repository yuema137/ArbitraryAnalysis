'use strict';
// Builds a valid published index from the current catalog, so tests never depend on real example files.
// Requires data/catalog.json (run `python3 scripts/benchmark_cards.py` first).
const fs = require('node:fs');
const path = require('node:path');
const {evaluate} = require('../../web/custom-index.js');

const ROOT = path.resolve(__dirname, '../..');

function exampleIndex({slug = 'fixture-mix', title = 'Fixture mix', author = 'yuema137', weights = [40, 35, 25]} = {}) {
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/catalog.json'), 'utf8'));
  const models = catalog.default_model_ids;
  const families = new Set();
  const cards = catalog.benchmarks
    .filter(card => models.every(id => Number.isFinite(card.scores[id])))
    .sort((a, b) => a.id.localeCompare(b.id))
    .filter(card => !families.has(card.family_id || card.id) && families.add(card.family_id || card.id))
    .slice(0, weights.length);
  if (cards.length < weights.length) throw new Error('The catalog needs more fully covered benchmarks for the test fixture.');
  const entries = cards.map((card, i) => ({benchmark_id: card.id, weight_percent: weights[i]}));
  const result = evaluate(catalog, entries.map(e => ({benchmarkId: e.benchmark_id, weightPercent: e.weight_percent})), models);
  return {schema_version: 1, slug, title, author, description: 'Test fixture generated from the current catalog.', built_with: 'weight',
    catalog_sha256: catalog.source_sha256, models, weights: entries, ranking: result.actual.map(row => row.id)};
}

function writeIndices(dir, indices) {
  fs.mkdirSync(dir, {recursive: true});
  for (const index of indices) fs.writeFileSync(path.join(dir, `${index.slug}.json`), JSON.stringify(index, null, 2) + '\n');
  return dir;
}

module.exports = {exampleIndex, writeIndices};
