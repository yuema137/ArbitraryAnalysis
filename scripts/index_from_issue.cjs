#!/usr/bin/env node
/*
 * Turn a "Publish an index" issue (.github/ISSUE_TEMPLATE/publish-index.yml) into indices/<slug>.json.
 *
 * Usage (see .github/workflows/index-from-issue.yml):
 *   node scripts/index_from_issue.cjs --body-file body.md --author <login> --result result.json [--pending-remote origin]
 *
 * Steps: extract the JSON block from the issue body, force "author" to the issue author's
 * login, refuse slugs owned by someone else (on main or in a pending index/<slug> branch),
 * write indices/<slug>.json, then run scripts/validate_indices.cjs --strict on that file alone.
 * The result file is always written; ok=false carries user-facing errors for the issue comment.
 * The issue body is untrusted: nothing from it is executed or used in a path before validation.
 */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const SLUG = /^[a-z0-9][a-z0-9-]{2,62}[a-z0-9]$/;
const AUTHOR = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
// Key order of published files; matches schemas/index-submission.schema.json.
const ORDER = ['schema_version', 'slug', 'title', 'author', 'description', 'built_with', 'catalog_sha256', 'models', 'weights', 'ranking'];

/* Return the markdown of one "### Heading" section of a rendered issue form, or null. */
function section(body, heading) {
  const lines = String(body || '').replace(/\r\n?/g, '\n').split('\n');
  const start = lines.findIndex(line => line.trim().toLowerCase() === `### ${heading}`.toLowerCase());
  if (start < 0) return null;
  const end = lines.findIndex((line, index) => index > start && /^###\s/.test(line));
  return lines.slice(start + 1, end < 0 ? undefined : end).join('\n');
}

/* The JSON object from the "Index JSON" field (rendered as a ```json fence), or from the first fence. */
function extractIndexJson(body) {
  const text = section(body, 'Index JSON') ?? String(body || '');
  const fence = text.match(/```(?:json)?[ \t]*\n([\s\S]*?)\n?```/);
  const candidate = (fence ? fence[1] : text).trim();
  const start = candidate.indexOf('{'), end = candidate.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('No JSON object found in the "Index JSON" field. Use "Publish index" on the site to fill it in.');
  try { return JSON.parse(candidate.slice(start, end + 1)); }
  catch (error) { throw new Error(`The "Index JSON" field is not valid JSON (${error.message}).`); }
}

/* Every confirmation checkbox must be ticked (issue forms render "- [X] label"). */
function confirmationErrors(body) {
  const text = section(body, 'Confirmation');
  if (text === null) return ['The confirmation checkboxes are missing. Please use the "Publish an index" issue form.'];
  const boxes = text.match(/^\s*[-*] \[[ xX]\]/gm) || [];
  if (!boxes.length || boxes.some(box => /\[ \]/.test(box))) return ['Please tick every confirmation checkbox in the issue.'];
  return [];
}

/* Normalize a parsed submission and check ownership. Returns {index, errors}. */
function prepareSubmission(raw, author, {existing = null, pending = null} = {}) {
  const errors = [];
  if (!AUTHOR.test(String(author || ''))) return {index: null, errors: ['The issue author login is not a valid GitHub username.']};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {index: null, errors: ['The index JSON must be an object.']};
  if (typeof raw.slug !== 'string' || !SLUG.test(raw.slug)) return {index: null, errors: ['slug must be 4-64 lowercase letters, digits or hyphens. Rebuild the JSON with "Publish index".']};
  const index = {...raw, author};
  if (raw.author !== undefined && raw.author !== author) index.author_replaced = raw.author;
  for (const [label, other] of [['main', existing], ['a pending submission', pending]]) {
    if (other && other.author && String(other.author).toLowerCase() !== author.toLowerCase()) {
      errors.push(`The ID "${raw.slug}" is already used by @${other.author} in ${label}. Choose a different title so the ID changes.`);
    }
  }
  return {index, errors};
}

/* Stable, readable file content in schema key order (unknown keys last, so the validator reports them). */
function formatIndex(index) {
  const ordered = {};
  for (const key of ORDER) if (key in index) ordered[key] = index[key];
  for (const key of Object.keys(index)) if (!(key in ordered) && key !== 'author_replaced') ordered[key] = index[key];
  return JSON.stringify(ordered, null, 2) + '\n';
}

/* Run the repository validator in strict mode on this one file, isolated from other indices. */
function validateAlone(slug, content, {catalog} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-issue-index-'));
  const summaryFile = path.join(dir, 'summary.json');
  const indexDir = path.join(dir, 'indices');
  fs.mkdirSync(indexDir);
  fs.writeFileSync(path.join(indexDir, `${slug}.json`), content);
  const args = [path.join(ROOT, 'scripts/validate_indices.cjs'), '--dir', indexDir, '--strict', slug, '--summary', summaryFile, ...(catalog ? ['--catalog', catalog] : [])];
  try {
    execFileSync(process.execPath, args, {stdio: 'pipe'});
    const summary = JSON.parse(fs.readFileSync(summaryFile, 'utf8'));
    return {errors: [], summary: summary.indices.find(entry => entry.slug === slug) || null};
  } catch (error) {
    const lines = String(error.stderr || error.message).split('\n').map(line => line.replace(/^FAIL [^:]+: /, '').trim()).filter(Boolean);
    return {errors: lines.length ? lines : ['Validation failed.'], summary: null};
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
}

function processIssue({body, author, indicesDir = path.join(ROOT, 'indices'), pending = null, catalog = null, write = true}) {
  const result = {ok: false, slug: null, title: null, author, file: null, errors: [], notes: [], live_ranking: null};
  let raw;
  try { raw = extractIndexJson(body); } catch (error) { result.errors.push(error.message); return result; }
  result.errors.push(...confirmationErrors(body));
  const slug = typeof raw?.slug === 'string' && SLUG.test(raw.slug) ? raw.slug : null;
  const existingFile = slug ? path.join(indicesDir, `${slug}.json`) : null;
  const existing = existingFile && fs.existsSync(existingFile) ? readJson(existingFile) : null;
  const pendingIndex = typeof pending === 'function' ? (slug ? pending(slug) : null) : pending;
  const prepared = prepareSubmission(raw, author, {existing, pending: pendingIndex});
  result.errors.push(...prepared.errors);
  if (!prepared.index) return result;
  const {index} = prepared;
  result.slug = index.slug;
  result.title = typeof index.title === 'string' ? index.title.trim().slice(0, 80) : null;
  if (index.author_replaced) result.notes.push(`"author" was set to @${author}, the issue author (the JSON said "${String(index.author_replaced).slice(0, 40)}").`);
  if (existing) result.notes.push(`This updates the existing index "${index.slug}".`);
  const content = formatIndex(index);
  const validation = validateAlone(index.slug, content, {catalog});
  result.errors.push(...validation.errors);
  if (result.errors.length) return result;
  if (write) {
    fs.mkdirSync(indicesDir, {recursive: true});
    fs.writeFileSync(existingFile, content);
  }
  result.ok = true;
  result.file = path.relative(ROOT, existingFile);
  result.live_ranking = validation.summary?.live_ranking || null;
  return result;
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i].replace(/^--/, '');
    if (!['body-file', 'author', 'result', 'pending-remote', 'indices', 'catalog'].includes(key)) throw new Error(`Unknown argument: ${argv[i]}`);
    args[key] = argv[++i];
  }
  for (const key of ['body-file', 'author', 'result']) if (!args[key]) throw new Error(`Missing --${key}.`);
  return args;
}

/* The index file on an open submission branch index/<slug>, if that branch exists on the remote. */
function pendingFromBranch(remote) {
  return slug => {
    try {
      execFileSync('git', ['fetch', '--quiet', '--depth=1', remote, `refs/heads/index/${slug}`], {cwd: ROOT, stdio: 'pipe'});
      return JSON.parse(execFileSync('git', ['show', `FETCH_HEAD:indices/${slug}.json`], {cwd: ROOT, stdio: 'pipe'}).toString());
    } catch (_) { return null; }
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const result = processIssue({
    body: fs.readFileSync(args['body-file'], 'utf8'), author: args.author,
    indicesDir: args.indices ? path.resolve(args.indices) : undefined,
    pending: args['pending-remote'] ? pendingFromBranch(args['pending-remote']) : null,
    catalog: args.catalog ? path.resolve(args.catalog) : null,
  });
  fs.writeFileSync(args.result, JSON.stringify(result, null, 2) + '\n');
  console.log(result.ok ? `PASS ${result.file}` : `FAIL ${result.errors.join(' | ')}`);
}

if (require.main === module) main();
module.exports = {section, extractIndexJson, confirmationErrors, prepareSubmission, formatIndex, validateAlone, processIssue};
