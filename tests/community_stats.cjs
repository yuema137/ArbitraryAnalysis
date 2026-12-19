'use strict';
// Pure like counting, ISO week / month windows, tie-breaks, archives and discussion planning.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const stats = require('../scripts/community_stats.cjs');
const discussions = require('../scripts/index_discussions.cjs');
const {slugFromTitle} = require('../scripts/github_graphql.cjs');

const like = (user, createdAt) => ({createdAt, user: user ? {login: user} : null});
const discussion = (title, reactions, url = `https://github.com/o/r/discussions/${title.length}`) => ({title, url, reactions});

// ISO weeks: Monday start, UTC, year boundaries follow the Thursday rule.
assert.deepEqual(stats.isoWeek('2026-12-21T00:00:00Z'), {kind: 'weekly', key: '2026-W52', start: '2026-12-21T00:00:00.000Z', end: '2026-12-28T00:00:00.000Z'});
assert.equal(stats.isoWeek('2026-12-20T23:59:59.999Z').key, '2026-W51', 'Sunday belongs to the previous ISO week');
assert.equal(stats.isoWeek('2027-01-01T12:00:00Z').key, '2026-W53', '2026 has 53 ISO weeks; Jan 1 2027 (Friday) is in 2026-W53');
assert.equal(stats.isoWeek('2027-01-04T00:00:00Z').key, '2027-W01');
assert.equal(stats.isoWeek('2025-12-29T00:00:00Z').key, '2026-W01', 'Monday Dec 29 2025 starts 2026-W01');
assert.equal(stats.isoWeek('2026-12-21T05:00:00+09:00').key, '2026-W51', 'windows use UTC, not local time');
assert.equal(stats.previousWeek('2026-12-21T00:17:00Z').key, '2026-W51');
assert.equal(stats.previousWeek('2027-01-04T00:17:00Z').key, '2026-W53');
// Months.
assert.deepEqual(stats.calendarMonth('2026-12-31T23:59:59Z'), {kind: 'monthly', key: '2026-12', start: '2026-12-01T00:00:00.000Z', end: '2027-01-01T00:00:00.000Z'});
assert.equal(stats.previousMonth('2027-01-01T00:17:00Z').key, '2026-12');
assert.equal(stats.previousMonth('2026-03-01T00:00:00Z').key, '2026-02');
assert.deepEqual(stats.dueArchives('2027-01-04T00:17:00Z').map(w => w.key), ['2026-W53', '2026-12']);

// Titles: workflow titles and giscus' bare term both map to the slug; lookalikes do not.
assert.equal(slugFromTitle('aa-index:my-index · My Index'), 'my-index');
assert.equal(slugFromTitle('aa-index:my-index'), 'my-index');
assert.equal(slugFromTitle('aa-index:my-index-2 · Two'), 'my-index-2');
assert.equal(slugFromTitle('Re: aa-index:my-index'), null);
assert.equal(slugFromTitle('aa-index:BAD'), null);

// Empty input.
const empty = stats.buildLikes([], '2026-12-19T00:17:00Z');
assert.deepEqual(empty.indices, {});
assert.deepEqual(empty.top, {week: [], month: [], all_time: []});
assert.equal(empty.windows.week.key, '2026-W51');
assert.equal(stats.buildArchive([], stats.previousWeek('2026-12-21T00:17:00Z')).top.length, 0);

const fixture = [
  // alpha: 3 likes, two in week 51 (Dec 14-20), one in week 52.
  discussion('aa-index:alpha · Alpha', [like('ann', '2026-12-14T00:00:00Z'), like('bob', '2026-12-20T23:59:59Z'), like('cat', '2026-12-21T00:00:00Z')]),
  // beta: 2 likes in week 51, first like later than alpha's -> ties lose to alpha in week 51 only if counts tie.
  discussion('aa-index:beta · Beta', [like('ann', '2026-12-15T10:00:00Z'), like('dan', '2026-12-16T10:00:00Z')]),
  // gamma: 2 likes in week 51 with the same first-like time as beta -> slug breaks the tie.
  discussion('aa-index:gamma · Gamma', [like('eve', '2026-12-15T10:00:00Z'), like('fay', '2026-12-17T10:00:00Z')]),
  // gamma also has a giscus-created duplicate discussion; ann's like counts once per user and index.
  discussion('aa-index:gamma', [like('eve', '2026-12-18T10:00:00Z'), like('ann', '2026-11-30T23:00:00Z')], 'https://github.com/o/r/discussions/99'),
  // A deleted account still counts once per reaction.
  discussion('aa-index:delta · Delta', [like(null, '2026-11-02T00:00:00Z')]),
  // Unrelated and removed-index discussions are ignored when `known` is given.
  discussion('General chat', [like('zed', '2026-12-15T00:00:00Z')]),
  discussion('aa-index:removed · Gone', [like('zed', '2026-12-15T00:00:00Z')]),
];
const known = new Set(['alpha', 'beta', 'gamma', 'delta']);

const likes = stats.buildLikes(fixture, '2026-12-20T12:00:00Z', {known});
assert.deepEqual(Object.keys(likes.indices), ['alpha', 'beta', 'delta', 'gamma']);
assert.deepEqual(likes.indices.gamma, {all_time: 3, week: 2, month: 2, first_like_at: '2026-11-30T23:00:00.000Z', discussion_url: 'https://github.com/o/r/discussions/22'});
assert.equal(likes.indices.alpha.week, 2, 'a like at 00:00 Monday belongs to the next week');
assert.equal(likes.indices.alpha.all_time, 3);
assert.equal(likes.indices.delta.month, 0, 'November like is outside December');
// Week 51: alpha 2 (first Dec 14), beta 2 (Dec 15 10:00), gamma 2 (Dec 15 10:00) -> alpha, beta, gamma.
assert.deepEqual(likes.top.week.map(row => [row.rank, row.slug, row.likes]), [[1, 'alpha', 2], [2, 'beta', 2], [3, 'gamma', 2]]);
// All time: alpha 3 (first Dec 14) vs gamma 3 (first Nov 30) -> gamma first by earlier first like.
assert.deepEqual(likes.top.all_time.map(row => row.slug), ['gamma', 'alpha', 'beta', 'delta']);
assert.deepEqual(stats.rank(stats.tally(stats.collectLikes(fixture, {known})), 2).map(row => row.slug), ['gamma', 'alpha'], 'top-N limit');
assert.ok(!('removed' in stats.buildLikes(fixture, '2026-12-20T12:00:00Z', {known}).indices));
assert.ok('removed' in stats.buildLikes(fixture, '2026-12-20T12:00:00Z').indices, 'without known indices every aa-index discussion counts');

// Month boundary: Dec 1 00:00 UTC starts December; Nov 30 23:00 is November.
const november = stats.buildArchive(fixture, stats.previousMonth('2026-12-01T00:17:00Z'), {known, titles: {gamma: {title: 'Gamma', author: 'g'}}});
assert.equal(november.period, '2026-11');
assert.deepEqual(november.top.map(row => [row.slug, row.likes, row.title]), [['delta', 1, null], ['gamma', 1, 'Gamma']]);

// writeStats: archives once per period, skips empty periods, and does not rewrite unchanged counts.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-community-'));
const indices = [...known].map(slug => ({slug, title: slug.toUpperCase(), author: 'someone'}));
let written = stats.writeStats(dir, fixture, '2026-12-21T00:17:00Z', {indices});
assert.deepEqual(written.map(file => path.relative(dir, file)).sort(), ['leaderboards/monthly/2026-11.json', 'leaderboards/weekly/2026-W51.json', 'likes.json']);
const week51 = JSON.parse(fs.readFileSync(path.join(dir, 'leaderboards/weekly/2026-W51.json'), 'utf8'));
assert.deepEqual(week51.top.map(row => [row.rank, row.slug, row.likes, row.title]), [[1, 'alpha', 2, 'ALPHA'], [2, 'beta', 2, 'BETA'], [3, 'gamma', 2, 'GAMMA']]);
written = stats.writeStats(dir, fixture, '2026-12-21T09:00:00Z', {indices});
assert.deepEqual(written, [], 'same counts later the same day: nothing to commit');
written = stats.writeStats(dir, [...fixture, discussion('aa-index:beta', [like('gus', '2026-12-21T08:00:00Z')])], '2026-12-21T10:00:00Z', {indices});
assert.deepEqual(written.map(file => path.basename(file)), ['likes.json'], 'new like updates likes.json but never rewrites an archive');
assert.equal(stats.writeStats(fs.mkdtempSync(path.join(os.tmpdir(), 'aa-community-')), [], '2026-12-21T00:17:00Z').length, 1, 'empty periods are not archived');

// Discussions: titles, giscus strict-mode hash, and idempotent planning.
const {exampleIndex, writeIndices} = require('./fixtures/example-index.cjs');
const example = exampleIndex();
assert.equal(discussions.discussionTitle(example), 'aa-index:fixture-mix · Fixture mix');
assert.match(discussions.discussionBody(example, 'https://site.test/aa/'), /<!-- sha1: [0-9a-f]{40} -->/);
assert.ok(discussions.discussionBody(example, 'https://site.test/aa/').includes('https://site.test/aa/community/#index=fixture-mix'));
const hash = require('node:crypto').createHash('sha1').update('aa-index:fixture-mix').digest('hex');
assert.ok(discussions.discussionBody(example, 'x/').includes(`<!-- sha1: ${hash} -->`));
const planned = [{slug: 'alpha'}, {slug: 'beta'}, {slug: 'alpha-two'}];
assert.deepEqual(discussions.missingDiscussions(planned, ['aa-index:alpha · Alpha', 'aa-index:beta']).map(i => i.slug), ['alpha-two']);
assert.deepEqual(discussions.missingDiscussions(planned, []).map(i => i.slug), ['alpha', 'alpha-two', 'beta']);

console.log('PASS: community likes, ISO week/month windows, tie-breaks, per-user dedupe, archives, and discussion planning.');
