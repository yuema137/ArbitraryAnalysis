#!/usr/bin/env node
/*
 * Validate community indices under indices/*.json against data/catalog.json.
 *
 * Usage:
 *   node scripts/validate_indices.cjs                 # check every index
 *   node scripts/validate_indices.cjs --strict a b    # also require exact recomputation for these slugs/paths
 *   node scripts/validate_indices.cjs --summary out.json
 *
 * Every index must pass structural checks and still resolve against the current catalog.
 * "Strict" indices (new or edited in a PR) must also reproduce their submitted ranking
 * exactly with the current catalog; an older catalog_sha256 is only a note. Older indices may drift after data corrections; drift
 * is reported, not failed, and the gallery shows it.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {evaluate} = require('../web/custom-index.js');

const ROOT = path.resolve(__dirname, '..');
const INDEX_DIR = path.join(ROOT, 'indices');
const SLUG = /^[a-z0-9][a-z0-9-]{2,62}[a-z0-9]$/;
const AUTHOR = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const SHA = /^[0-9a-f]{64}$/;
const KEYS = new Set(['schema_version', 'slug', 'title', 'author', 'description', 'built_with', 'catalog_sha256', 'models', 'weights', 'ranking']);
const REQUIRED = [...KEYS].filter(key => key !== 'description');

function parseArgs(argv) {
  const args = {strict: new Set(), summary: null, files: null};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--strict') { while (argv[i + 1] && !argv[i + 1].startsWith('--')) args.strict.add(path.basename(argv[++i]).replace(/\.json$/, '')); }
    else if (argv[i] === '--summary') args.summary = argv[++i];
    else if (argv[i] === '--dir') args.dir = path.resolve(argv[++i]);
    else if (argv[i] === '--catalog') args.catalog = path.resolve(argv[++i]);
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  return args;
}

function structuralErrors(index, file) {
  const errors = [];
  if (!index || typeof index !== 'object' || Array.isArray(index)) return ['Top level must be a JSON object.'];
  for (const key of Object.keys(index)) if (!KEYS.has(key)) errors.push(`Unknown field "${key}".`);
  for (const key of REQUIRED) if (!(key in index)) errors.push(`Missing required field "${key}".`);
  if (index.schema_version !== 1) errors.push('schema_version must be 1.');
  if (typeof index.slug !== 'string' || !SLUG.test(index.slug)) errors.push('slug must be 4-64 lowercase letters, digits or hyphens.');
  else if (path.basename(file, '.json') !== index.slug) errors.push(`Filename must be indices/${index.slug}.json.`);
  if (typeof index.title !== 'string' || index.title.trim().length < 3 || index.title.length > 80) errors.push('title must be 3-80 characters.');
  if (typeof index.author !== 'string' || !AUTHOR.test(index.author)) errors.push('author must be a GitHub username without @.');
  if ('description' in index && (typeof index.description !== 'string' || index.description.length > 280)) errors.push('description must be at most 280 characters.');
  if (!['ranking', 'weight'].includes(index.built_with)) errors.push('built_with must be "ranking" or "weight".');
  if (typeof index.catalog_sha256 !== 'string' || !SHA.test(index.catalog_sha256)) errors.push('catalog_sha256 must be a 64-character lowercase hex digest.');
  const list = (key, min, max) => {
    const value = index[key];
    if (!Array.isArray(value) || value.length < min || value.length > max) { errors.push(`${key} must list ${min}-${max} entries.`); return false; }
    return true;
  };
  if (list('models', 2, 30)) {
    if (index.models.some(id => typeof id !== 'string' || !id)) errors.push('models must contain configuration ID strings.');
    if (new Set(index.models).size !== index.models.length) errors.push('models must not repeat.');
  }
  if (list('weights', 1, 30)) {
    for (const entry of index.weights) {
      if (!entry || typeof entry !== 'object' || Object.keys(entry).some(key => !['benchmark_id', 'weight_percent'].includes(key))) errors.push('Each weight needs only benchmark_id and weight_percent.');
      else if (typeof entry.benchmark_id !== 'string' || !Number.isInteger(entry.weight_percent)) errors.push('Each weight needs a benchmark_id string and an integer weight_percent.');
    }
  }
  if (list('ranking', 2, 30)) {
    const models = new Set(Array.isArray(index.models) ? index.models : []);
    if (index.ranking.length !== models.size || index.ranking.some(id => !models.has(id)) || new Set(index.ranking).size !== index.ranking.length) errors.push('ranking must order exactly the IDs in models.');
  }
  return errors;
}

function recompute(catalog, index) {
  const result = evaluate(catalog, index.weights.map(entry => ({benchmarkId: entry.benchmark_id, weightPercent: entry.weight_percent})), index.models);
  if (result.incomplete.length) {
    const missing = result.incomplete.map(row => `${row.id} (${row.coverage})`).join(', ');
    throw new Error(`Every model needs a score on every weighted benchmark. Incomplete: ${missing}.`);
  }
  return result.actual.map(row => ({id: row.id, name: row.name, rank: row.rank, score: Math.round(row.score * 1000) / 1000}));
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const dir = args.dir || INDEX_DIR;
  const catalog = JSON.parse(fs.readFileSync(args.catalog || path.join(ROOT, 'data/catalog.json'), 'utf8'));
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(name => name.endsWith('.json')).sort() : [];
  const unknownStrict = [...args.strict].filter(slug => !files.includes(`${slug}.json`));
  let failures = 0;
  const summary = [];
  for (const slug of unknownStrict) { console.error(`FAIL ${slug}: listed for strict validation but indices/${slug}.json does not exist.`); failures += 1; }
  for (const name of files) {
    const file = path.join(dir, name);
    let index;
    try { index = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (error) { console.error(`FAIL ${name}: invalid JSON (${error.message})`); failures += 1; continue; }
    const errors = structuralErrors(index, file);
    let live = null;
    if (!errors.length) {
      try { live = recompute(catalog, index); }
      catch (error) { errors.push(error.message); }
    }
    const strict = args.strict.has(path.basename(name, '.json'));
    const liveOrder = live ? live.map(row => row.id) : null;
    const drifted = Boolean(live) && JSON.stringify(liveOrder) !== JSON.stringify(index.ranking);
    if (strict && drifted) errors.push(`Submitted ranking does not match the recomputed ranking: ${liveOrder.join(' > ')}.`);
    // A newer catalog is fine as long as the submitted ranking still reproduces exactly.
    const staleCatalog = index.catalog_sha256 !== catalog.source_sha256;
    if (errors.length) { failures += 1; for (const error of errors) console.error(`FAIL ${name}: ${error}`); continue; }
    const notes = [drifted && 'live ranking differs from submission after data updates', strict && staleCatalog && 'built on an older catalog; ranking still reproduces'].filter(Boolean);
    console.log(`${strict ? 'PASS' : 'ok  '} ${name}${notes.length ? ` (${notes.join('; ')})` : ''}`);
    summary.push({slug: index.slug, title: index.title, author: index.author, description: index.description || '', built_with: index.built_with,
      catalog_sha256: index.catalog_sha256, current_catalog: index.catalog_sha256 === catalog.source_sha256, weights: index.weights,
      submitted_ranking: index.ranking, live_ranking: live, drifted});
  }
  if (args.summary) fs.writeFileSync(args.summary, JSON.stringify({catalog_sha256: catalog.source_sha256, indices: summary}, null, 2) + '\n');
  console.log(`${files.length} index file(s), ${failures} failure(s).`);
  process.exitCode = failures ? 1 : 0;
}

if (require.main === module) main();
module.exports = {structuralErrors, recompute};
