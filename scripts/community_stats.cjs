#!/usr/bin/env node
/*
 * Community like counts and leaderboards from 👍 (THUMBS_UP) reactions on index discussions.
 *
 * Usage: GITHUB_TOKEN=... node scripts/community_stats.cjs [--now 2026-12-21T03:00:00Z] [--fixture discussions.json]
 *
 * Writes community/likes.json (only when counts change) and archives the just-finished
 * week (Monday to Sunday, California time) to community/leaderboards/weekly/<YYYY>-W<ww>.json and the
 * just-finished calendar month (California time) to community/leaderboards/monthly/<YYYY-MM>.json. An archive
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

/*
 * Weeks (Monday to Sunday) and months follow California time (America/Los_Angeles, including daylight saving),
 * so a period starts at local midnight: 08:00 UTC in winter, 07:00 UTC in summer. Week keys use ISO 8601
 * numbering of the local dates. Times are stored and compared in UTC; only the boundaries are local.
 */
const TIME_ZONE = 'America/Los_Angeles';
const localParts = new Intl.DateTimeFormat('en-US', {timeZone: TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric'});
function localDate(time) {
  const parts = Object.fromEntries(localParts.formatToParts(new Date(time)).filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]));
  return parts;
}
/* UTC time of local midnight on a calendar date (month 0-based; overflowing days/months roll over). */
function localMidnight(year, month, day) {
  const target = Date.UTC(year, month, day);
  let guess = target + 8 * 3600000;
  for (let i = 0; i < 3; i++) {
    const p = localDate(guess);
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    guess += target - shown;
  }
  return guess;
}

/* Week (Monday to Sunday, California time) containing `date`. end is exclusive. */
function isoWeek(date) {
  const p = localDate(new Date(date).getTime());
  const day = Date.UTC(p.year, p.month - 1, p.day);
  const weekday = (new Date(day).getUTCDay() + 6) % 7; // Monday = 0
  const monday = new Date(day - weekday * DAY);
  const thursday = new Date(monday.getTime() + 3 * DAY);
  const year = thursday.getUTCFullYear();
  const week = Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / (7 * DAY)) + 1;
  const start = localMidnight(monday.getUTCFullYear(), monday.getUTCMonth(), monday.getUTCDate());
  const end = localMidnight(monday.getUTCFullYear(), monday.getUTCMonth(), monday.getUTCDate() + 7);
  return {kind: 'weekly', key: `${year}-W${pad(week)}`, start: new Date(start).toISOString(), end: new Date(end).toISOString()};
}

/* Calendar month (California time) containing `date`. end is exclusive. */
function calendarMonth(date) {
  const p = localDate(new Date(date).getTime());
  return {kind: 'monthly', key: `${p.year}-${pad(p.month)}`, start: new Date(localMidnight(p.year, p.month - 1, 1)).toISOString(), end: new Date(localMidnight(p.year, p.month, 1)).toISOString()};
}

const previousWeek = now => isoWeek(new Date(isoWeek(now).start).getTime() - 1);
const previousMonth = now => calendarMonth(new Date(calendarMonth(now).start).getTime() - 1);

const POLICY = JSON.parse(fs.readFileSync(path.join(__dirname, 'community_policy.json'), 'utf8'));

/*
 * Counting rules (a GitHub account and one 👍 per account per discussion are enforced by GitHub):
 * - an index author's own 👍 on their index never counts (the author is the index file's "author",
 *   i.e. who submitted it, not whoever or whatever created the discussion);
 * - a 👍 from an account younger than MIN_ACCOUNT_AGE_DAYS starts counting on the day the account reaches
 *   that age, and from then on it sits in that day's week and month (never backdated);
 * - deleted accounts ("ghost") and reactions with missing user data cannot be checked and never count.
 */
const MIN_ACCOUNT_AGE_DAYS = POLICY.min_account_age_days;

/* The time (ms) from which a 👍 counts, or null when it never counts. */
function countsFrom(reaction, author, minDays = MIN_ACCOUNT_AGE_DAYS) {
  const login = reaction?.user?.login;
  if (!login) return null;
  if (author && login.toLowerCase() === String(author).toLowerCase()) return null;
  const at = Date.parse(reaction.createdAt), created = Date.parse(reaction.user.createdAt);
  if (!Number.isFinite(at) || !Number.isFinite(created)) return null;
  return Math.max(at, created + minDays * DAY);
}

/* Whether a 👍 counts at `now` (by default, at the moment it was given). */
function countable(reaction, author, now = reaction?.createdAt) {
  const from = countsFrom(reaction, author);
  return from !== null && from <= Date.parse(now);
}

/*
 * slug -> {url, created, likes: [{user, at}], pending, uncounted: [ms]} with `at` the time the like counts from.
 * One like per user per index, even if an index has two discussions (for example one created by giscus and
 * one by the workflow). With `known`, discussions for indices that no longer exist are ignored. Likes that
 * will count later (young accounts) are only tallied in `pending`.
 */
function collectLikes(discussions, {known = null, authors = {}, now = Infinity} = {}) {
  const limit = typeof now === 'number' ? now : Date.parse(now);
  const bySlug = new Map();
  for (const discussion of discussions || []) {
    const slug = gh.slugFromTitle(discussion.title);
    if (!slug || (known && !known.has(slug))) continue;
    if (!bySlug.has(slug)) bySlug.set(slug, {urls: [], created: null, users: new Map(), waiting: new Map(), reacted: new Map(), uncounted: []});
    const entry = bySlug.get(slug);
    if (discussion.url) entry.urls.push(discussion.url);
    const created = Date.parse(discussion.createdAt);
    if (Number.isFinite(created) && (entry.created === null || created < entry.created)) entry.created = created;
    for (const reaction of discussion.reactions || []) {
      const from = countsFrom(reaction, authors[slug]);
      if (from === null) { const at = Date.parse(reaction?.createdAt); if (Number.isFinite(at)) entry.uncounted.push(at); continue; }
      const user = reaction.user.login.toLowerCase();
      const reactedAt = Date.parse(reaction.createdAt);
      const seen = entry.reacted.get(user);
      if (!seen || reactedAt < seen.at) entry.reacted.set(user, {at: reactedAt, young: from > reactedAt});
      // Only a delayed start (young account) can lie after `now`; a like at its own time always counts.
      const target = from <= limit || from === Date.parse(reaction.createdAt) ? entry.users : entry.waiting;
      const previous = target.get(user);
      if (previous === undefined || from < previous) target.set(user, from);
    }
  }
  const likes = new Map();
  for (const [slug, entry] of bySlug) {
    const pending = [...entry.waiting.keys()].filter(user => !entry.users.has(user)).length;
    const reactions = [...entry.reacted.values()].sort((a, b) => a.at - b.at);
    likes.set(slug, {url: entry.urls.sort()[0] || null, created: entry.created, pending, uncounted: entry.uncounted.sort((a, b) => a - b), reactions,
      likes: [...entry.users].map(([user, at]) => ({user, at})).sort((a, b) => a.at - b.at || a.user.localeCompare(b.user))});
  }
  return likes;
}

/*
 * Moderation log (community/moderation.json): an append-only list of maintainer actions. The latest action per
 * index decides: "remove_from_rankings" keeps the index and its likes visible but leaves it out of rankings,
 * the hall of fame and archives written from then on; "restore" undoes it. Nothing is ever deleted from the log.
 */
const MODERATION_ACTIONS = new Set(['remove_from_rankings', 'restore']);
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const RECORD = /^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/(issues|discussions|pull)\/\d+(#[\w-]+)?$/;

function validateModeration(log, {known = null} = {}) {
  const errors = [], warnings = [];
  if (!log || log.schema_version !== 1 || !Array.isArray(log.actions)) return {errors: ['moderation.json must be {"schema_version": 1, "actions": [...]}.'], warnings};
  const state = new Map();
  let previous = -Infinity;
  log.actions.forEach((action, i) => {
    const where = `actions[${i}]`;
    if (!action || typeof action !== 'object') { errors.push(`${where}: not an object.`); return; }
    if (!gh.slugFromTitle(`aa-index:${action.slug}`) || gh.slugFromTitle(`aa-index:${action.slug}`) !== action.slug) errors.push(`${where}: invalid slug "${action.slug}".`);
    else if (known && !known.has(action.slug)) warnings.push(`${where}: "${action.slug}" is not a published index (kept in the log, no effect).`);
    if (!MODERATION_ACTIONS.has(action.action)) errors.push(`${where}: action must be "remove_from_rankings" or "restore".`);
    if (typeof action.reason !== 'string' || action.reason.trim().length < 10 || action.reason.length > 500) errors.push(`${where}: reason must explain the decision in 10–500 characters.`);
    if (!LOGIN.test(String(action.by || ''))) errors.push(`${where}: "by" must be the maintainer's GitHub login.`);
    const at = Date.parse(action.at);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/.test(String(action.at || '')) || !Number.isFinite(at)) errors.push(`${where}: "at" must be a UTC timestamp like 2026-12-20T15:00:00Z.`);
    else if (at < previous) errors.push(`${where}: actions must be in time order.`);
    else previous = at;
    if (!RECORD.test(String(action.record || ''))) errors.push(`${where}: "record" must link the public GitHub issue, discussion or PR where the decision is explained.`);
    const current = state.get(action.slug);
    if (action.action === 'restore' && current !== 'remove_from_rankings') errors.push(`${where}: "${action.slug}" is not removed, so it cannot be restored.`);
    if (action.action === 'remove_from_rankings' && current === 'remove_from_rankings') errors.push(`${where}: "${action.slug}" is already removed.`);
    state.set(action.slug, action.action);
  });
  return {errors, warnings};
}

/* slug -> the remove action in force at `now` (actions dated later are not in force yet). */
function activeRemovals(log, now = Infinity) {
  const limit = typeof now === 'number' ? now : Date.parse(now);
  const removed = new Map();
  for (const action of log?.actions || []) {
    if (Date.parse(action.at) > limit) continue;
    if (action.action === 'remove_from_rankings') removed.set(action.slug, action);
    else removed.delete(action.slug);
  }
  return removed;
}

/*
 * Burst review: flags for a human to look at, never an automatic penalty. It uses the time each 👍 was given
 * (not the time it starts counting), over every 👍 that counts now or will count later (young accounts), so
 * old likes that start counting together when their accounts turn 30 days old are not mistaken for a burst,
 * and a wave of new accounts is visible before their likes count. A window of window_hours starting at each
 * such 👍 is compared with the index's usual rate over the previous baseline_days (from the earlier of its
 * discussion's creation and its first 👍). Statuses: "below_floor" (fewer than min_likes in every window: too
 * little data to call anything a burst), "clear", or "flagged" with each flagged window and why.
 */
function reviewBursts(likes, {policy = POLICY.burst_review, slugs = null} = {}) {
  const W = policy.window_hours * 3600000, B = policy.baseline_days * DAY;
  const result = {};
  for (const slug of [...new Set([...(slugs || []), ...likes.keys()])].sort()) {
    const entry = likes.get(slug) || {reactions: [], uncounted: [], created: null};
    const reactions = entry.reactions || [];
    const times = reactions.map(reaction => reaction.at);
    const historyStart = Math.min(entry.created ?? Infinity, times[0] ?? Infinity);
    let peak = 0;
    const windows = [];
    for (let i = 0, j = 0; i < times.length; i++) {
      while (j < times.length && times[j] < times[i] + W) j++;
      const n = j - i;
      peak = Math.max(peak, n);
      if (n < policy.min_likes) continue;
      const start = times[i], end = start + W;
      if (windows.length && start < Date.parse(windows[windows.length - 1].end)) continue;  // already inside a flagged window
      const historyDays = Math.min(policy.baseline_days, Math.max(0, (start - historyStart) / DAY));
      const before = times.filter(t => t >= start - B && t < start).length;
      const uncounted = (entry.uncounted || []).filter(t => t >= start && t < end).length;
      const young = reactions.slice(i, j).filter(reaction => reaction.young).length;
      const base = {start: new Date(start).toISOString(), end: new Date(end).toISOString(), likes: n, from_young_accounts: young, uncounted_reactions: uncounted};
      if (historyDays < policy.min_baseline_days) {
        windows.push({...base, baseline: null, reason: `${n} likes given in ${policy.window_hours} h with only ${historyDays.toFixed(1)} days of history (cold start: no usual rate yet)`});
        continue;
      }
      const usual = before / historyDays * (W / DAY);
      if (n > policy.multiplier * usual) {
        windows.push({...base, baseline: {days: Number(historyDays.toFixed(1)), likes: before, usual_per_window: Number(usual.toFixed(2))},
          reason: `${n} likes given in ${policy.window_hours} h, more than ${policy.multiplier}× the usual ${usual.toFixed(2)} per ${policy.window_hours} h over the previous ${historyDays.toFixed(1)} days`});
      }
    }
    result[slug] = windows.length ? {status: 'flagged', peak_likes_in_window: peak, windows}
      : {status: peak < policy.min_likes ? 'below_floor' : 'clear', peak_likes_in_window: peak};
  }
  return result;
}

function buildReview(discussions, now, {known = null, authors = {}, policy = POLICY.burst_review} = {}) {
  const likes = collectLikes(discussions, {known, authors, now});
  return {schema_version: 1, generated_at: new Date(now).toISOString(),
    note: 'Flags for human review only. A flag never changes counts or rankings; maintainers decide and record any action in moderation.json.',
    policy, indices: reviewBursts(likes, {policy, slugs: known ? [...known] : null})};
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

function buildLikes(discussions, now, {top = 10, known = null, authors = {}, moderation = null} = {}) {
  const likes = collectLikes(discussions, {known, authors, now});
  const removed = activeRemovals(moderation, now);
  const week = isoWeek(now), month = calendarMonth(now);
  const counts = {all_time: tally(likes), week: tally(likes, week), month: tally(likes, month)};
  const lookup = Object.fromEntries(Object.entries(counts).map(([key, rows]) => [key, new Map(rows.map(row => [row.slug, row]))]));
  const ranked = rows => rows.filter(row => !removed.has(row.slug));
  const indices = {};
  for (const slug of [...new Set([...likes.keys(), ...[...removed.keys()].filter(slug => !known || known.has(slug))])].sort()) {
    const entry = likes.get(slug);
    indices[slug] = {all_time: lookup.all_time.get(slug)?.likes || 0, week: lookup.week.get(slug)?.likes || 0, month: lookup.month.get(slug)?.likes || 0,
      first_like_at: lookup.all_time.get(slug)?.first_like_at || null, discussion_url: entry?.url || null, pending: entry?.pending || 0};
    const action = removed.get(slug);
    if (action) indices[slug].removed_from_rankings = {at: action.at, by: action.by, reason: action.reason, record: action.record};
  }
  return {schema_version: 1, generated_at: new Date(now).toISOString(),
    rules: {min_account_age_days: MIN_ACCOUNT_AGE_DAYS, young_accounts: 'count from the day the account reaches the minimum age'},
    windows: {week: {key: week.key, start: week.start, end: week.end}, month: {key: month.key, start: month.start, end: month.end}},
    indices, top: {week: rank(ranked(counts.week), top), month: rank(ranked(counts.month), top), all_time: rank(ranked(counts.all_time), top)}};
}

function buildArchive(discussions, window, {top = 10, known = null, titles = {}, authors = {}, moderation = null, now = window.end} = {}) {
  const removed = activeRemovals(moderation, now);
  const rows = rank(tally(collectLikes(discussions, {known, authors, now: window.end}), window).filter(row => !removed.has(row.slug)), top);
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

function readModeration(dir) {
  const file = path.join(dir, 'moderation.json');
  if (!fs.existsSync(file)) return {schema_version: 1, actions: []};  // no log yet: nothing is removed
  return JSON.parse(fs.readFileSync(file, 'utf8'));                  // a broken log fails the run instead of being ignored
}

/* Apply results to the community/ directory. Returns the list of written files. Throws (writing nothing) on an invalid moderation log. */
function writeStats(dir, discussions, now, {top = 10, indices = [], log = () => {}} = {}) {
  const known = new Set(indices.map(index => index.slug));
  const titles = Object.fromEntries(indices.map(index => [index.slug, {title: index.title, author: index.author}]));
  const authors = Object.fromEntries(indices.map(index => [index.slug, index.author]));
  const moderation = readModeration(dir);
  const checked = validateModeration(moderation, {known});
  if (checked.errors.length) throw new Error(`community/moderation.json is invalid:\n- ${checked.errors.join('\n- ')}`);
  for (const warning of checked.warnings) log(`warning: ${warning}`);
  const written = [];
  const write = (file, value) => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n'); written.push(file); };
  const likes = buildLikes(discussions, now, {top, known, authors, moderation});
  const likesFile = path.join(dir, 'likes.json');
  if (!sameLikes(readJson(likesFile), likes)) write(likesFile, likes);
  const review = buildReview(discussions, now, {known, authors});
  const reviewFile = path.join(dir, 'review.json');
  if (!sameLikes(readJson(reviewFile), review)) write(reviewFile, review);
  for (const window of dueArchives(now)) {
    const file = archivePath(dir, window);
    if (fs.existsSync(file)) continue;
    const archive = buildArchive(discussions, window, {top, known, titles, authors, moderation, now});
    if (archive.top.length) write(file, archive);
  }
  return {written, review, removed: [...activeRemovals(moderation, now).keys()]};
}

/* Markdown for the workflow summary: what a maintainer should look at. */
function reviewSummary(review, removed = []) {
  const flagged = Object.entries(review.indices).filter(([, entry]) => entry.status === 'flagged');
  const counts = Object.values(review.indices).reduce((acc, entry) => ({...acc, [entry.status]: (acc[entry.status] || 0) + 1}), {});
  const lines = ['### Like review', '', `Checked ${Object.keys(review.indices).length} indices at ${review.generated_at}: ${['flagged', 'clear', 'below_floor'].map(key => `${counts[key] || 0} ${key.replace('_', ' ')}`).join(', ')}.`,
    'Flags are for human review only; nothing is changed automatically.', ''];
  for (const [slug, entry] of flagged) for (const window of entry.windows) {
    const notes = [window.from_young_accounts && `${window.from_young_accounts} from accounts under ${MIN_ACCOUNT_AGE_DAYS} days old`, window.uncounted_reactions && `${window.uncounted_reactions} never-counted 👍 (author, deleted or incomplete accounts)`].filter(Boolean);
    lines.push(`- **${slug}** ${window.start} → ${window.end}: ${window.reason}${notes.length ? ` (${notes.join('; ')})` : ''}`);
  }
  if (removed.length) lines.push('', `Removed from rankings by maintainers: ${removed.join(', ')}.`);
  return lines.join('\n') + '\n';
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
  const {written, review, removed} = writeStats(path.join(gh.ROOT, 'community'), discussions, now, {indices: readIndices(), log: console.log});
  console.log(written.length ? written.map(file => `wrote ${path.relative(gh.ROOT, file)}`).join('\n') : 'No changes.');
  const summary = reviewSummary(review, removed);
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = {TIME_ZONE, localMidnight, POLICY, MIN_ACCOUNT_AGE_DAYS, countsFrom, countable, validateModeration, activeRemovals, reviewBursts, buildReview, reviewSummary, isoWeek, calendarMonth, previousWeek, previousMonth, collectLikes, tally, rank, buildLikes, buildArchive, dueArchives, archivePath, sameLikes, writeStats};
