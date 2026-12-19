#!/usr/bin/env node
/*
 * Classify a pull request by the paths it changes and enforce the contribution rules in
 * CONTRIBUTING.md. Reads `git diff --name-status` output (BASE...HEAD) from stdin.
 *
 *   git diff --name-status origin/main...HEAD | node scripts/classify_pr.cjs --author <login>
 *
 * Prints `kind=<data|index|code|mixed>` and `index_slugs=<space-separated>` lines suitable for
 * $GITHUB_OUTPUT, and exits non-zero when an index PR breaks the rules:
 *   - index PRs may only add or modify indices/<slug>.json files;
 *   - a human-authored PR may only add or edit indices whose "author" is the PR author;
 *   - deleting or renaming a published index is maintainer-only (done by hand, not via PR checks).
 * Mixed PRs (for example data + code) are allowed through with a warning, because maintainers
 * sometimes need them; contributors are asked to split.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const BOT_AUTHORS = new Set(['github-actions[bot]', 'app/github-actions']);
const DATA_PATHS = [/^data\/benchmarks\//, /^data\/benchmark-tags\.json$/, /^data\/cohorts\//, /^data\/collection-policy\.json$/, /^data\/reports\//];
const INDEX_PATH = /^indices\/([^/]+)\.json$/;

function classify(lines, author, readIndex) {
  const changes = lines.map(line => line.trim()).filter(Boolean).map(line => {
    const [status, ...paths] = line.split('\t');
    return {status: status[0], paths};
  });
  const kinds = new Set();
  const errors = [];
  const slugs = [];
  for (const change of changes) {
    for (const file of change.paths) {
      if (INDEX_PATH.test(file)) kinds.add('index');
      else if (DATA_PATHS.some(pattern => pattern.test(file))) kinds.add('data');
      else kinds.add('code');
    }
    const indexPaths = change.paths.filter(file => INDEX_PATH.test(file));
    if (!indexPaths.length) continue;
    if (!['A', 'M'].includes(change.status)) { errors.push(`${indexPaths.join(' -> ')}: published indices can't be deleted or renamed in a PR; ask a maintainer.`); continue; }
    const file = indexPaths[0];
    const slug = file.match(INDEX_PATH)[1];
    slugs.push(slug);
    if (BOT_AUTHORS.has(author)) continue;
    let index;
    try { index = readIndex(file); }
    catch (error) { errors.push(`${file}: could not read JSON (${error.message}).`); continue; }
    if (!index || String(index.author).toLowerCase() !== String(author).toLowerCase()) errors.push(`${file}: "author" is "${index && index.author}", but this PR is from ${author}. You can only publish or edit your own index.`);
  }
  const kind = kinds.size === 0 ? 'code' : kinds.size === 1 ? [...kinds][0] : 'mixed';
  if (kinds.has('index') && kinds.size > 1) errors.push('Index PRs may only change files in indices/. Move other changes to a separate PR.');
  return {kind, slugs, errors, warnings: kind === 'mixed' && !errors.length ? ['This PR mixes kinds of change (' + [...kinds].sort().join(', ') + '). Please split it unless a maintainer asked for it.'] : []};
}

if (require.main === module) {
  const authorIndex = process.argv.indexOf('--author');
  const author = authorIndex > 0 ? process.argv[authorIndex + 1] : '';
  const input = fs.readFileSync(0, 'utf8').split('\n');
  const result = classify(input, author, file => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8')));
  console.log(`kind=${result.kind}`);
  console.log(`index_slugs=${result.slugs.join(' ')}`);
  for (const warning of result.warnings) console.error(`::warning::${warning}`);
  for (const error of result.errors) console.error(`::error::${error}`);
  process.exitCode = result.errors.length ? 1 : 0;
}
module.exports = {classify};
