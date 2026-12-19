#!/usr/bin/env node
/*
 * Community like counts and leaderboards from 👍 (THUMBS_UP) reactions on index discussions.
 *
 * Usage: GITHUB_TOKEN=... node scripts/community_stats.cjs [--now 2026-12-21T03:00:00Z] [--fixture discussions.json]
 *
 * Writes community/likes.json (only when counts change) and archives the just-finished
 * ISO week (UTC, Monday start) to community/leaderboards/weekly/<YYYY>-W<ww>.json and the
 * just-finished calendar month to community/leaderboards/monthly/<YYYY-MM>.json. An archive
 * is written once, when its file is missing and the period had likes; reactions cannot be
 * backdated, so a late run (missed cron) produces the same archive.
 *
 * Everything except fetchDiscussions/main is pure and covered by tests/community_stats.cjs.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const gh = require('./github_graphql.cjs');

const DAY = 86400000;
const pad = (value, size = 2) => String(value).padStart(size, '0');

/* ISO 8601 week containing `date` (UTC). end is exclusive. */
function isoWeek(date) {
  const time = new Date(date).getTime();
  const day = new Date(time);
  const midnight = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate());
  const weekday = (new Date(midnight).getUTCDay() + 6) % 7; // Monday = 0
  const start = midnight - weekday * DAY;
  const thursday = new Date(start + 3 * DAY);
  const year = thursday.getUTCFullYear();
  const week = Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / (7 * DAY)) + 1;
  return {kind: 'weekly', key: `${year}-W${pad(week)}`, start: new Date(start).toISOString(), end: new Date(start + 7 * DAY).toISOString()};
}

/* Calendar month containing `date` (UTC). end is exclusive. */
function calendarMonth(date) {
  const day = new Date(date);
  const year = day.getUTCFullYear(), month = day.getUTCMonth();
  return {kind: 'monthly', key: `${year}-${pad(month + 1)}`, start: new Date(Date.UTC(year, month, 1)).toISOString(), end: new Date(Date.UTC(year, month + 1, 1)).toISOString()};
}

const previousWeek = now => isoWeek(new Date(isoWeek(now).start).getTime() - 1);
const previousMonth = now => calendarMonth(new Date(calendarMonth(now).start).getTime() - 1);

/*
 * slug -> likes [{user, at}] sorted by time. One like per user per index, even if an index
 * has two discussions (for example one created by giscus and one by the workflow).
 * With `known`, discussions for indices that no longer exist are ignored.
 */
function collectLikes(discussions, {known = null} = {}) {
  const bySlug = new Map();
  for (const discussion of discussions || []) {
    const slug = gh.slugFromTitle(discussion.title);
    if (!slug || (known && !known.has(slug))) continue;
    if (!bySlug.has(slug)) bySlug.set(slug, {urls: [], users: new Map()});
    const entry = bySlug.get(slug);
    if (discussion.url) entry.urls.push(discussion.url);
    for (const reaction of discussion.reactions || []) {
      const at = Date.parse(reaction.createdAt);
      if (!Number.isFinite(at)) continue;
      const user = reaction.user?.login ? reaction.user.login.toLowerCase() : `ghost:${reaction.createdAt}`;
      const previous = entry.users.get(user);
      if (previous === undefined || at < previous) entry.users.set(user, at);
    }
  }
  const likes = new Map();
  for (const [slug, entry] of bySlug) {
    likes.set(slug, {url: entry.urls.sort()[0] || null, likes: [...entry.users].map(([user, at]) => ({user, at})).sort((a, b) => a.at - b.at || a.user.localeCompare(b.user))});
  }
  return likes;
}

/* Like counts per slug inside [start, end) (or all time), omitting zero counts. */
function tally(likes, window = null) {
  const start = window ? Date.parse(window.start) : -Infinity, end = window ? Date.parse(window.end) : Infinity;
  const rows = [];
  for (const [slug, entry] of likes) {
    const inside = entry.likes.filter(like => like.at >= start && like.at < end);
    if (inside.length) rows.push({slug, likes: inside.length, first_like_at: new Date(inside[0].at).toISOString()});
  }
  return rows;
}

/* More likes first, then the earlier first like (in the window), then slug. */
function rank(rows, limit = 10) {
  return [...rows].sort((a, b) => b.likes - a.likes || a.first_like_at.localeCompare(b.first_like_at) || a.slug.localeCompare(b.slug))
    .slice(0, limit).map((row, index) => ({rank: index + 1, ...row}));
}

function buildLikes(discussions, now, {top = 10, known = null} = {}) {
  const likes = collectLikes(discussions, {known});
  const week = isoWeek(now), month = calendarMonth(now);
  const counts = {all_time: tally(likes), week: tally(likes, week), month: tally(likes, month)};
  const lookup = Object.fromEntries(Object.entries(counts).map(([key, rows]) => [key, new Map(rows.map(row => [row.slug, row]))]));
  const indices = {};
  for (const slug of [...likes.keys()].sort()) {
    indices[slug] = {all_time: lookup.all_time.get(slug)?.likes || 0, week: lookup.week.get(slug)?.likes || 0, month: lookup.month.get(slug)?.likes || 0,
      first_like_at: lookup.all_time.get(slug)?.first_like_at || null, discussion_url: likes.get(slug).url};
  }
  return {schema_version: 1, generated_at: new Date(now).toISOString(),
    windows: {week: {key: week.key, start: week.start, end: week.end}, month: {key: month.key, start: month.start, end: month.end}},
    indices, top: {week: rank(counts.week, top), month: rank(counts.month, top), all_time: rank(counts.all_time, top)}};
}

function buildArchive(discussions, window, {top = 10, known = null, titles = {}} = {}) {
  const rows = rank(tally(collectLikes(discussions, {known}), window), top);
  return {schema_version: 1, kind: window.kind, period: window.key, start: window.start, end: window.end,
    top: rows.map(row => ({...row, title: titles[row.slug]?.title || null, author: titles[row.slug]?.author || null}))};
}

/* Archives that may be due at `now`: the previous ISO week and the previous calendar month. */
function dueArchives(now) {
  return [previousWeek(now), previousMonth(now)];
}

function archivePath(dir, window) {
  return path.join(dir, 'leaderboards', window.kind, `${window.key}.json`);
}

/* Compare likes files without the timestamp, so unchanged counts do not create commits. */
function sameLikes(a, b) {
  const strip = value => value && JSON.stringify({...value, generated_at: null});
  return Boolean(a && b) && strip(a) === strip(b);
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
}

/* Apply results to the community/ directory. Returns the list of written files. */
function writeStats(dir, discussions, now, {top = 10, indices = []} = {}) {
  const known = new Set(indices.map(index => index.slug));
  const titles = Object.fromEntries(indices.map(index => [index.slug, {title: index.title, author: index.author}]));
  const written = [];
  const write = (file, value) => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n'); written.push(file); };
  const likes = buildLikes(discussions, now, {top, known});
  const likesFile = path.join(dir, 'likes.json');
  if (!sameLikes(readJson(likesFile), likes)) write(likesFile, likes);
  for (const window of dueArchives(now)) {
    const file = archivePath(dir, window);
    if (fs.existsSync(file)) continue;
    const archive = buildArchive(discussions, window, {top, known, titles});
    if (archive.top.length) write(file, archive);
  }
  return written;
}

async function fetchDiscussions() {
  const config = gh.siteConfig();
  const repo = gh.repository();
  const graphql = gh.client();
  const {categoryId} = await gh.findCategory(graphql, repo, config.giscus.category);
  return gh.fetchIndexDiscussions(graphql, repo, categoryId);
}

async function main() {
  const argv = process.argv.slice(2);
  const option = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
  const now = option('--now') ? new Date(option('--now')) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error('Invalid --now date.');
  const discussions = option('--fixture') ? JSON.parse(fs.readFileSync(option('--fixture'), 'utf8')) : await fetchDiscussions();
  const {readIndices} = require('./index_discussions.cjs');
  const written = writeStats(path.join(gh.ROOT, 'community'), discussions, now, {indices: readIndices()});
  console.log(written.length ? written.map(file => `wrote ${path.relative(gh.ROOT, file)}`).join('\n') : 'No changes.');
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = {isoWeek, calendarMonth, previousWeek, previousMonth, collectLikes, tally, rank, buildLikes, buildArchive, dueArchives, archivePath, sameLikes, writeStats};
