'use strict';
// Pure like counting, ISO week / month windows, tie-breaks, archives and discussion planning.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const stats = require('../scripts/community_stats.cjs');
const discussions = require('../scripts/index_discussions.cjs');
const {slugFromTitle} = require('../scripts/github_graphql.cjs');

// Fixture accounts are old enough to count unless an account creation time is given.
const like = (user, createdAt, accountCreatedAt = '2020-01-01T00:00:00Z') => ({createdAt, user: user ? {login: user, createdAt: accountCreatedAt} : null});
const discussion = (title, reactions, url = `https://github.com/o/r/discussions/${title.length}`) => ({title, url, reactions});

// Weeks: Monday to Sunday in California time (America/Los_Angeles); keys use ISO numbering of the local dates.
assert.equal(stats.TIME_ZONE, 'America/Los_Angeles');
assert.deepEqual(stats.isoWeek('2026-12-21T08:00:00Z'), {kind: 'weekly', key: '2026-W52', start: '2026-12-21T08:00:00.000Z', end: '2026-12-28T08:00:00.000Z'}, 'Monday 00:00 PST = 08:00 UTC');
assert.equal(stats.isoWeek('2026-12-21T07:59:59.999Z').key, '2026-W51', 'Sunday 23:59 in California is still the previous week');
assert.equal(stats.isoWeek('2026-12-21T00:00:00Z').key, '2026-W51', 'Monday 00:00 UTC is Sunday afternoon in California');
assert.equal(stats.isoWeek('2026-12-21T05:00:00+09:00').key, '2026-W51', 'input offsets do not matter, only the California date');
assert.equal(stats.isoWeek('2027-01-01T12:00:00Z').key, '2026-W53', '2026 has 53 ISO weeks; Jan 1 2027 (Friday) is in 2026-W53');
assert.equal(stats.isoWeek('2027-01-04T08:00:00Z').key, '2027-W01');
assert.equal(stats.isoWeek('2025-12-29T08:00:00Z').key, '2026-W01', 'Monday Dec 29 2025 starts 2026-W01');
// Daylight saving: summer weeks start at 07:00 UTC; the change weeks are 167 and 169 hours long.
assert.deepEqual(stats.isoWeek('2026-07-06T07:00:00Z'), {kind: 'weekly', key: '2026-W28', start: '2026-07-06T07:00:00.000Z', end: '2026-07-13T07:00:00.000Z'});
assert.equal(stats.isoWeek('2026-07-06T06:59:59Z').key, '2026-W27');
assert.deepEqual([stats.isoWeek('2026-03-08T12:00:00Z').start, stats.isoWeek('2026-03-08T12:00:00Z').end], ['2026-03-02T08:00:00.000Z', '2026-03-09T07:00:00.000Z'], 'spring forward');
assert.deepEqual([stats.isoWeek('2026-11-01T12:00:00Z').start, stats.isoWeek('2026-11-01T12:00:00Z').end], ['2026-10-26T07:00:00.000Z', '2026-11-02T08:00:00.000Z'], 'fall back');
assert.equal(stats.previousWeek('2026-12-21T08:17:00Z').key, '2026-W51');
assert.equal(stats.previousWeek('2026-12-21T07:17:00Z').key, '2026-W50', 'before California midnight the finished week is W50');
assert.equal(stats.previousWeek('2027-01-04T08:17:00Z').key, '2026-W53');
// Months: calendar months in California time.
assert.deepEqual(stats.calendarMonth('2027-01-01T07:59:59Z'), {kind: 'monthly', key: '2026-12', start: '2026-12-01T08:00:00.000Z', end: '2027-01-01T08:00:00.000Z'}, 'Dec 31 23:59 PST is still December');
assert.equal(stats.calendarMonth('2027-01-01T08:00:00Z').key, '2027-01');
assert.deepEqual([stats.calendarMonth('2026-07-15T00:00:00Z').start, stats.calendarMonth('2026-07-15T00:00:00Z').end], ['2026-07-01T07:00:00.000Z', '2026-08-01T07:00:00.000Z'], 'summer months start at 07:00 UTC');
assert.deepEqual([stats.calendarMonth('2026-11-15T00:00:00Z').start, stats.calendarMonth('2026-11-15T00:00:00Z').end], ['2026-11-01T07:00:00.000Z', '2026-12-01T08:00:00.000Z']);
assert.equal(stats.previousMonth('2027-01-01T08:17:00Z').key, '2026-12');
assert.equal(stats.previousMonth('2027-01-01T07:17:00Z').key, '2026-11', 'January has not started in California yet');
assert.equal(stats.previousMonth('2026-03-01T08:00:00Z').key, '2026-02');
assert.deepEqual(stats.dueArchives('2027-01-04T08:17:00Z').map(w => w.key), ['2026-W53', '2026-12']);
assert.equal(stats.localMidnight(2026, 2, 8), Date.parse('2026-03-08T08:00:00Z'), 'the day clocks spring forward still starts at PST midnight');
assert.equal(stats.localMidnight(2026, 10, 1), Date.parse('2026-11-01T07:00:00Z'), 'the day clocks fall back still starts at PDT midnight');
// PDT week fully inside summer, month ends of 30/31 days, and leap years.
assert.deepEqual(stats.isoWeek('2026-08-16T06:59:59Z'), {kind: 'weekly', key: '2026-W33', start: '2026-08-10T07:00:00.000Z', end: '2026-08-17T07:00:00.000Z'}, 'Sunday 23:59 PDT');
assert.deepEqual(stats.calendarMonth('2028-02-29T12:00:00Z'), {kind: 'monthly', key: '2028-02', start: '2028-02-01T08:00:00.000Z', end: '2028-03-01T08:00:00.000Z'}, 'leap February has 29 days');
assert.equal(stats.calendarMonth('2028-03-01T07:59:59Z').key, '2028-02', 'Feb 29 23:59 PST');
assert.equal(stats.calendarMonth('2027-03-01T07:59:59Z').key, '2027-02', 'non-leap Feb 28 23:59 PST');
assert.equal(stats.calendarMonth('2026-05-01T06:59:59Z').key, '2026-04', 'Apr 30 23:59 PDT (30-day month)');
assert.equal(stats.calendarMonth('2026-05-01T07:00:00Z').key, '2026-05');
assert.equal(stats.isoWeek('2028-02-29T12:00:00Z').key, '2028-W09');
assert.equal(stats.previousMonth('2028-03-01T08:17:00Z').key, '2028-02');

// Titles: workflow titles and giscus' bare term both map to the slug; lookalikes do not.
assert.equal(slugFromTitle('aa-index:my-index · My Index'), 'my-index');
assert.equal(slugFromTitle('aa-index:my-index'), 'my-index');
assert.equal(slugFromTitle('aa-index:my-index-2 · Two'), 'my-index-2');
assert.equal(slugFromTitle('Re: aa-index:my-index'), null);
assert.equal(slugFromTitle('aa-index:BAD'), null);

// Empty input.
const empty = stats.buildLikes([], '2026-12-19T08:17:00Z');
assert.deepEqual(empty.indices, {});
assert.deepEqual(empty.top, {week: [], month: [], all_time: []});
assert.equal(empty.windows.week.key, '2026-W51');
assert.equal(stats.buildArchive([], stats.previousWeek('2026-12-21T08:17:00Z')).top.length, 0);

const fixture = [
  // alpha: 3 likes, two in week 51 (Dec 14-20), one in week 52.
  discussion('aa-index:alpha · Alpha', [like('ann', '2026-12-14T08:00:00Z'), like('bob', '2026-12-21T07:59:59Z'), like('cat', '2026-12-21T08:00:00Z')]),
  // beta: 2 likes in week 51, first like later than alpha's -> ties lose to alpha in week 51 only if counts tie.
  discussion('aa-index:beta · Beta', [like('ann', '2026-12-15T18:00:00Z'), like('dan', '2026-12-16T18:00:00Z')]),
  // gamma: 2 likes in week 51 with the same first-like time as beta -> slug breaks the tie.
  discussion('aa-index:gamma · Gamma', [like('eve', '2026-12-15T18:00:00Z'), like('fay', '2026-12-17T18:00:00Z')]),
  // gamma also has a giscus-created duplicate discussion; ann's like counts once per user and index.
  discussion('aa-index:gamma', [like('eve', '2026-12-18T18:00:00Z'), like('ann', '2026-12-01T07:00:00Z')], 'https://github.com/o/r/discussions/99'),
  // A deleted account cannot be verified, so its reaction is not counted.
  discussion('aa-index:delta · Delta', [like(null, '2026-11-02T08:00:00Z')]),
  // Unrelated and removed-index discussions are ignored when `known` is given.
  discussion('General chat', [like('zed', '2026-12-15T08:00:00Z')]),
  discussion('aa-index:removed · Gone', [like('zed', '2026-12-15T08:00:00Z')]),
];
const known = new Set(['alpha', 'beta', 'gamma', 'delta']);

const likes = stats.buildLikes(fixture, '2026-12-20T20:00:00Z', {known});
assert.deepEqual(Object.keys(likes.indices), ['alpha', 'beta', 'delta', 'gamma']);
assert.deepEqual(likes.indices.gamma, {all_time: 3, week: 2, month: 2, first_like_at: '2026-12-01T07:00:00.000Z', discussion_url: 'https://github.com/o/r/discussions/22', pending: 0});
assert.equal(likes.indices.alpha.week, 2, 'a like at 00:00 Monday belongs to the next week');
assert.equal(likes.indices.alpha.all_time, 3);
assert.equal(likes.indices.delta.month, 0, 'November like is outside December');
// Week 51: alpha 2 (first Dec 14), beta 2 (Dec 15 10:00), gamma 2 (Dec 15 10:00) -> alpha, beta, gamma.
assert.deepEqual(likes.top.week.map(row => [row.rank, row.slug, row.likes]), [[1, 'alpha', 2], [2, 'beta', 2], [3, 'gamma', 2]]);
// All time: alpha 3 (first Dec 14) vs gamma 3 (first Nov 30) -> gamma first by earlier first like.
assert.deepEqual(likes.top.all_time.map(row => row.slug), ['gamma', 'alpha', 'beta']);
assert.equal(likes.indices.delta.all_time, 0, 'deleted accounts are not counted');

// Counting rules: the author's own 👍 never counts; a young account's 👍 counts from the day the account is 30 days old.
const abuse = [discussion('aa-index:own-index · Own', [
  like('Author1', '2026-12-10T08:00:00Z'),                          // the index author: ignored
  like('fresh', '2026-12-10T08:00:00Z', '2026-12-01T08:00:00Z'),    // 9-day-old account: counts from Dec 31
  like('seasoned', '2026-12-10T08:00:00Z', '2026-11-10T08:00:00Z'), // exactly 30 days: counted
  like('veteran', '2026-12-11T08:00:00Z')])];                      // old account: counted
const guarded = stats.buildLikes(abuse, '2026-12-20T20:00:00Z', {known: new Set(['own-index']), authors: {'own-index': 'author1'}});
assert.equal(guarded.indices['own-index'].all_time, 2, 'author self-likes never count; the young account is not counted yet');
assert.equal(guarded.indices['own-index'].pending, 1, 'the young account\'s like is pending');
assert.equal(stats.MIN_ACCOUNT_AGE_DAYS, 30);
assert.deepEqual(stats.rank(stats.tally(stats.collectLikes(fixture, {known})), 2).map(row => row.slug), ['gamma', 'alpha'], 'top-N limit');
assert.ok(!('removed' in stats.buildLikes(fixture, '2026-12-20T20:00:00Z', {known}).indices));
assert.ok('removed' in stats.buildLikes(fixture, '2026-12-20T20:00:00Z').indices, 'without known indices every aa-index discussion counts');

// Month boundary: Dec 1 00:00 UTC starts December; Nov 30 23:00 is November.
const november = stats.buildArchive(fixture, stats.previousMonth('2026-12-01T08:17:00Z'), {known, titles: {gamma: {title: 'Gamma', author: 'g'}}});
assert.equal(november.period, '2026-11');
assert.deepEqual(november.top.map(row => [row.slug, row.likes, row.title]), [['gamma', 1, 'Gamma']], 'the deleted account in November is not counted');

// writeStats: archives once per period, skips empty periods, and does not rewrite unchanged counts.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-community-'));
const indices = [...known].map(slug => ({slug, title: slug.toUpperCase(), author: 'someone'}));
let written = stats.writeStats(dir, fixture, '2026-12-21T08:17:00Z', {indices}).written;
assert.deepEqual(written.map(file => path.relative(dir, file)).sort(), ['leaderboards/monthly/2026-11.json', 'leaderboards/weekly/2026-W51.json', 'likes.json', 'review.json']);
const week51 = JSON.parse(fs.readFileSync(path.join(dir, 'leaderboards/weekly/2026-W51.json'), 'utf8'));
assert.deepEqual(week51.top.map(row => [row.rank, row.slug, row.likes, row.title]), [[1, 'alpha', 2, 'ALPHA'], [2, 'beta', 2, 'BETA'], [3, 'gamma', 2, 'GAMMA']]);
written = stats.writeStats(dir, fixture, '2026-12-21T17:00:00Z', {indices}).written;
assert.deepEqual(written, [], 'same counts later the same day: nothing to commit');
written = stats.writeStats(dir, [...fixture, discussion('aa-index:beta', [like('gus', '2026-12-21T16:00:00Z')])], '2026-12-21T18:00:00Z', {indices}).written;
assert.deepEqual(written.map(file => path.basename(file)), ['likes.json'], 'new like updates likes.json but never rewrites an archive');
assert.deepEqual(stats.writeStats(fs.mkdtempSync(path.join(os.tmpdir(), 'aa-community-')), [], '2026-12-21T08:17:00Z').written.map(file => path.basename(file)).sort(), ['likes.json', 'review.json'], 'empty periods are not archived');

// Discussions: titles, giscus strict-mode hash, and idempotent planning.
const {exampleIndex, writeIndices} = require('./fixtures/example-index.cjs');
const example = exampleIndex();
assert.equal(discussions.discussionTitle(example), 'aa-index:fixture-mix · Fixture mix');
assert.match(discussions.discussionBody(example, 'https://site.test/aa/'), /<!-- sha1: [0-9a-f]{40} -->/);
assert.ok(discussions.discussionBody(example, 'https://site.test/aa/').includes('https://site.test/aa/community/#index=fixture-mix'));
const hash = require('node:crypto').createHash('sha1').update('aa-index:fixture-mix').digest('hex');
assert.ok(discussions.discussionBody(example, 'x/').includes(`<!-- sha1: ${hash} -->`));
assert.match(discussions.discussionBody(example, 'x/'), /add a 👍 reaction to this post.*smiley button.*The ▲ upvote arrow on the left is not counted/, 'the body says how to like (and that upvotes do not count)');
const planned = [{slug: 'alpha'}, {slug: 'beta'}, {slug: 'alpha-two'}];
assert.deepEqual(discussions.missingDiscussions(planned, ['aa-index:alpha · Alpha', 'aa-index:beta']).map(i => i.slug), ['alpha-two']);
assert.deepEqual(discussions.missingDiscussions(planned, []).map(i => i.slug), ['alpha', 'alpha-two', 'beta']);

// Account-age boundary and incomplete user data: only a verifiable, old-enough account counts.
const DAY_MS = 86400000;
const at = '2026-12-10T08:00:00Z';
const ageAt = ms => new Date(Date.parse(at) - ms).toISOString();
assert.equal(stats.countable(like('edge', at, ageAt(30 * DAY_MS))), true, 'exactly 30 days old at the 👍: counted');
assert.equal(stats.countable(like('edge', at, ageAt(30 * DAY_MS - 1000))), false, 'one second short of 30 days: not counted');
assert.equal(stats.countable(like('edge', at, ageAt(30 * DAY_MS)), 'EDGE'), false, 'author match ignores case');
assert.equal(stats.countable(like('edge', at, ageAt(30 * DAY_MS)), 'edge-other'), true, 'a different author does not exclude');
assert.equal(stats.countable({createdAt: at, user: {login: 'noage'}}), false, 'account creation date missing: not counted');
assert.equal(stats.countable({createdAt: at, user: {login: 'badage', createdAt: 'not a date'}}), false, 'unparseable account date: not counted');
assert.equal(stats.countable({createdAt: at, user: {createdAt: '2020-01-01T08:00:00Z'}}), false, 'no login: not counted');
assert.equal(stats.countable({createdAt: at, user: null}), false, 'deleted account: not counted');
// A young account's 👍 starts counting on the day the account turns 30 days old, and lands in that day's week and month.
const young = [discussion('aa-index:own-index', [like('fresh', at, '2026-12-01T08:00:00Z')])];
assert.equal(stats.countsFrom(young[0].reactions[0]), Date.parse('2026-12-31T08:00:00Z'));
const waiting = stats.buildLikes(young, '2026-12-31T07:59:59Z', {known: new Set(['own-index'])});
assert.deepEqual([waiting.indices['own-index'].all_time, waiting.indices['own-index'].pending], [0, 1], 'not counted yet, shown as pending');
const counting = stats.buildLikes(young, '2026-12-31T08:00:00Z', {known: new Set(['own-index'])});
assert.deepEqual([counting.indices['own-index'].all_time, counting.indices['own-index'].pending, counting.indices['own-index'].month], [1, 0, 1], 'counts from Dec 31 (December, not backdated)');
assert.equal(counting.indices['own-index'].first_like_at, '2026-12-31T08:00:00.000Z');
const later = stats.buildLikes(young, '2027-01-05T08:00:00Z', {known: new Set(['own-index'])});
assert.deepEqual([later.indices['own-index'].all_time, later.indices['own-index'].month], [1, 0], 'January: still counted all time, not in January');
const decArchive = stats.buildArchive(young, stats.previousMonth('2027-01-01T08:17:00Z'), {known: new Set(['own-index'])});
assert.deepEqual(decArchive.top.map(row => [row.slug, row.likes]), [['own-index', 1]], 'the December archive includes it once it counted in December');
const novArchive = stats.buildArchive(young, stats.previousMonth('2026-12-01T08:17:00Z'), {known: new Set(['own-index'])});
assert.equal(novArchive.top.length, 0);
// The same user liking twice (giscus and workflow discussions) still counts once, from the earliest eligible time.
assert.equal(stats.buildLikes([...young, discussion('aa-index:own-index · Own', [like('FRESH', '2027-01-02T08:00:00Z', '2026-12-01T08:00:00Z')])], '2027-01-05T08:00:00Z', {known: new Set(['own-index'])}).indices['own-index'].all_time, 1);
// Self-likes use the index file's author, not the discussion's creator (a bot or giscus).
const botMade = [{...discussion('aa-index:own-index · Own', [like('github-actions', at), like('author1', at), like('reader', at)]), author: {login: 'github-actions'}}];
assert.equal(stats.buildLikes(botMade, '2026-12-20T08:00:00Z', {known: new Set(['own-index']), authors: {'own-index': 'Author1'}}).indices['own-index'].all_time, 2,
  'the bot that created the discussion is an ordinary account; only the index author is excluded');
// writeStats takes authors from the published indices, so self-likes are excluded from archives too.
const selfDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-community-'));
stats.writeStats(selfDir, [discussion('aa-index:own-index', [like('Author1', '2026-12-15T08:00:00Z'), like('veteran', '2026-12-15T08:00:00Z')])], '2026-12-21T08:17:00Z',
  {indices: [{slug: 'own-index', title: 'Own', author: 'author1'}]});
assert.equal(JSON.parse(fs.readFileSync(path.join(selfDir, 'likes.json'), 'utf8')).indices['own-index'].all_time, 1);
assert.deepEqual(JSON.parse(fs.readFileSync(path.join(selfDir, 'leaderboards/weekly/2026-W51.json'), 'utf8')).top.map(row => row.likes), [1]);

// Burst review: flags for people, never penalties. Fixture helpers: n likes from distinct old accounts.
const HOUR = 3600000;
const likesAt = (prefix, times) => times.map((time, i) => like(`${prefix}${i}`, new Date(time).toISOString()));
const spread = (start, count, stepMs) => Array.from({length: count}, (_, i) => Date.parse(start) + i * stepMs);
const policy = stats.POLICY.burst_review;
assert.deepEqual(policy, {_comment: policy._comment, window_hours: 24, min_likes: 10, multiplier: 5, baseline_days: 28, min_baseline_days: 7});
const reviewOf = (reactions, {created = '2026-10-01T08:00:00Z', options = {}} = {}) =>
  stats.reviewBursts(stats.collectLikes([{...discussion('aa-index:burst-test', reactions), createdAt: created}]), {policy: {...policy, ...options}})['burst-test'];
// Low volume: 9 likes in an hour is below the floor of 10, so it is not called a burst at all.
assert.deepEqual(reviewOf(likesAt('u', spread('2026-12-10T08:00:00Z', 9, 60000))), {status: 'below_floor', peak_likes_in_window: 9});
// Cold start: a new discussion (under 7 days of history) reaching 10 in a day is flagged and says it has no baseline.
const cold = reviewOf(likesAt('u', spread('2026-12-10T08:00:00Z', 10, HOUR)), {created: '2026-12-09T08:00:00Z'});
assert.equal(cold.status, 'flagged');
assert.equal(cold.windows[0].baseline, null);
assert.match(cold.windows[0].reason, /10 likes given in 24 h with only 1\.0 days of history \(cold start: no usual rate yet\)/);
// Steady popularity is not a burst: 3 a day for 28 days, then 12 in a day (< 5 × 3 = 15) is clear.
const steadyTimes = [...Array.from({length: 28}, (_, d) => spread(`2026-11-0${1}T08:00:00Z`, 3, HOUR).map(t => t + d * DAY_MS)).flat(), ...spread('2026-11-29T08:00:00Z', 12, HOUR)];
assert.equal(reviewOf(likesAt('s', steadyTimes)).status, 'clear');
// The same 12 after a quiet month (1 like in 28 days) is flagged with its baseline shown.
const quiet = reviewOf(likesAt('q', [Date.parse('2026-11-20T08:00:00Z'), ...spread('2026-12-10T08:00:00Z', 12, HOUR)]));
assert.equal(quiet.status, 'flagged');
assert.equal(quiet.windows.length, 1, 'overlapping windows are reported once');
assert.deepEqual(quiet.windows[0].baseline, {days: 28, likes: 1, usual_per_window: 0.04});
assert.equal(quiet.windows[0].likes, 12);
// Thresholds are adjustable: a higher floor turns the same data into below_floor.
assert.equal(reviewOf(likesAt('q', [Date.parse('2026-11-20T08:00:00Z'), ...spread('2026-12-10T08:00:00Z', 12, HOUR)]), {options: {min_likes: 20}}).status, 'below_floor');
// Windows are [start, start + 24 h): 10 likes spanning exactly 24 h are not one window.
assert.equal(reviewOf(likesAt('e', [...spread('2026-12-10T08:00:00Z', 9, HOUR), Date.parse('2026-12-11T08:00:00Z')])).peak_likes_in_window, 9);
// Review uses the time a 👍 was given. Young accounts' likes (pending) are included and called out, so a wave of
// new accounts is visible before it counts; author/deleted-account 👍 never count and are only context.
const mixed = reviewOf([...likesAt('m', spread('2026-12-10T08:00:00Z', 8, HOUR)),
  ...spread('2026-12-10T09:00:00Z', 4, HOUR).map((t, i) => like(`new${i}`, new Date(t).toISOString(), '2026-12-09T08:00:00Z')),
  like(null, '2026-12-10T10:00:00Z')], {created: '2026-12-09T08:00:00Z'});
assert.deepEqual([mixed.status, mixed.windows[0].likes, mixed.windows[0].from_young_accounts, mixed.windows[0].uncounted_reactions], ['flagged', 12, 4, 1]);
const wave = reviewOf(likesAt('y', spread('2026-12-10T08:00:00Z', 30, 60000)).map(r => ({...r, user: {...r.user, createdAt: '2026-12-09T08:00:00Z'}})));
assert.deepEqual([wave.status, wave.windows[0].likes, wave.windows[0].from_young_accounts], ['flagged', 30, 30], 'a wave of brand-new accounts is flagged when it happens, a month before it would count');
// Accounts that liked over two weeks and all turn 30 days old on the same day start counting together;
// by the time the likes were given there was no burst, so nothing is flagged.
const sameBirthday = spread('2026-12-01T08:00:00Z', 28, 12 * HOUR).map((t, i) => like(`b${i}`, new Date(t).toISOString(), '2026-11-30T08:00:00Z'));
const delayed = stats.collectLikes([{...discussion('aa-index:burst-test', sameBirthday), createdAt: '2026-10-01T08:00:00Z'}], {now: '2027-01-01T08:00:00Z'}).get('burst-test');
assert.equal(new Set(delayed.likes.map(row => row.at)).size, 1, 'all 28 start counting at the same moment (Dec 30)');
assert.equal(reviewOf(sameBirthday).status, 'below_floor', 'activation day is not treated as a burst of new likes');
// buildReview covers every published index, including ones with no likes yet, and names its policy.
const reviewed = stats.buildReview([], '2026-12-20T08:00:00Z', {known: new Set(['quiet-index'])});
assert.deepEqual(reviewed.indices, {'quiet-index': {status: 'below_floor', peak_likes_in_window: 0}});
assert.equal(reviewed.policy.min_likes, 10);
assert.match(stats.reviewSummary(stats.buildReview([{...discussion('aa-index:burst-test', likesAt('u', spread('2026-12-10T08:00:00Z', 10, HOUR))), createdAt: '2026-12-09T08:00:00Z'}], '2026-12-20T08:00:00Z', {known: new Set(['burst-test', 'other-one'])})),
  /Checked 2 indices .*: 1 flagged, 0 clear, 1 below floor\.[\s\S]*\*\*burst-test\*\* .*cold start/);
assert.match(stats.reviewSummary(stats.buildReview([{...discussion('aa-index:burst-test', likesAt('y', spread('2026-12-10T08:00:00Z', 12, 60000)).map(r => ({...r, user: {...r.user, createdAt: '2026-12-09T08:00:00Z'}}))), createdAt: '2026-12-09T08:00:00Z'}], '2026-12-20T08:00:00Z', {known: new Set(['burst-test'])})),
  /12 from accounts under 30 days old/);

// Moderation log: empty by default, append-only, reversible, and validated.
const mod = (actions) => ({schema_version: 1, actions});
const removeAction = {slug: 'alpha', action: 'remove_from_rankings', reason: 'Coordinated likes from one organisation, see the report.', by: 'yuema137', at: '2026-12-16T08:00:00Z', record: 'https://github.com/o/r/issues/12'};
const restoreAction = {slug: 'alpha', action: 'restore', reason: 'Appeal accepted after review of the accounts.', by: 'yuema137', at: '2026-12-18T08:00:00Z', record: 'https://github.com/o/r/issues/12#issuecomment-1'};
assert.deepEqual(stats.validateModeration(mod([]), {known}), {errors: [], warnings: []});
assert.deepEqual(stats.validateModeration(mod([removeAction, restoreAction]), {known}).errors, []);
assert.equal(stats.activeRemovals(mod([removeAction]), '2026-12-16T07:59:59Z').size, 0, 'not in force before its time');
assert.equal(stats.activeRemovals(mod([removeAction]), '2026-12-17T00:00:00Z').get('alpha').reason, removeAction.reason);
assert.equal(stats.activeRemovals(mod([removeAction, restoreAction]), '2026-12-19T00:00:00Z').size, 0, 'restored');
const removedLikes = stats.buildLikes(fixture, '2026-12-17T08:00:00Z', {known, moderation: mod([removeAction])});
assert.deepEqual(removedLikes.top.week.map(row => row.slug), ['beta', 'gamma'], 'removed from rankings');
assert.equal(removedLikes.indices.alpha.week, 2, 'its likes are still counted and shown');
assert.deepEqual(removedLikes.indices.alpha.removed_from_rankings, {at: removeAction.at, by: 'yuema137', reason: removeAction.reason, record: removeAction.record});
assert.deepEqual(stats.buildLikes(fixture, '2026-12-19T08:00:00Z', {known, moderation: mod([removeAction, restoreAction])}).top.week.map(row => row.slug), ['alpha', 'beta', 'gamma'], 'restoring puts it back');
assert.deepEqual(stats.buildArchive(fixture, stats.previousWeek('2026-12-21T08:17:00Z'), {known, moderation: mod([removeAction]), now: '2026-12-21T08:17:00Z'}).top.map(row => row.slug), ['beta', 'gamma'], 'archives written while removed leave it out');
const bad = stats.validateModeration(mod([
  {...removeAction, reason: 'spam'}, {...removeAction, slug: 'Bad Slug'}, {...removeAction, action: 'delete'}, {...removeAction, by: 'not a login'},
  {...removeAction, at: '2026-12-16'}, {...removeAction, record: 'https://example.com/x'}, {...restoreAction, slug: 'beta'}, {...removeAction, slug: 'ghost-index', at: '2026-12-01T08:00:00Z'},
]), {known});
for (const pattern of [/reason must explain/, /invalid slug/, /action must be/, /"by" must be/, /"at" must be a UTC timestamp/, /"record" must link/, /"beta" is not removed/, /time order/]) assert.ok(bad.errors.some(error => pattern.test(error)), `rejects: ${pattern}`);
assert.match(stats.validateModeration(mod([{...removeAction, slug: 'ghost-index'}]), {known}).warnings[0], /not a published index/);
assert.match(stats.validateModeration(mod([removeAction, removeAction]), {known}).errors.join(), /already removed/);
// writeStats: no moderation.json means nothing is removed; an invalid one fails the run and writes nothing.
const modDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-community-'));
assert.equal(stats.writeStats(modDir, fixture, '2026-12-17T08:00:00Z', {indices}).removed.length, 0);
fs.writeFileSync(path.join(modDir, 'moderation.json'), JSON.stringify(mod([{...removeAction, reason: 'x'}])));
const beforeInvalid = fs.readFileSync(path.join(modDir, 'likes.json'), 'utf8');
assert.throws(() => stats.writeStats(modDir, [...fixture, discussion('aa-index:beta', [like('newcomer', '2026-12-16T08:00:00Z')])], '2026-12-17T09:00:00Z', {indices}), /moderation\.json is invalid/);
assert.equal(fs.readFileSync(path.join(modDir, 'likes.json'), 'utf8'), beforeInvalid);
fs.writeFileSync(path.join(modDir, 'moderation.json'), '{not json');
assert.throws(() => stats.writeStats(modDir, fixture, '2026-12-17T09:00:00Z', {indices}), SyntaxError);
fs.writeFileSync(path.join(modDir, 'moderation.json'), JSON.stringify(mod([removeAction])));
assert.deepEqual(stats.writeStats(modDir, fixture, '2026-12-17T09:00:00Z', {indices}).removed, ['alpha']);

// API failures: the job fails without writing anything, so a partial or empty read can never replace the counts.
const gh = require('../scripts/github_graphql.cjs');
(async () => {
  const failing = gh.client({token: 't', fetchImpl: async () => ({ok: false, json: async () => ({message: 'Server Error'})})});
  await assert.rejects(failing('query {}'), /GraphQL request failed/);
  const errors = gh.client({token: 't', fetchImpl: async () => ({ok: true, json: async () => ({errors: [{message: 'rate limited'}]})})});
  await assert.rejects(errors('query {}'), /rate limited/);
  assert.throws(() => gh.client({token: ''}), /GITHUB_TOKEN is required/);
  let calls = 0;
  const flaky = async () => {
    calls += 1;
    if (calls > 1) throw new Error('second page failed');
    return {repository: {discussions: {pageInfo: {hasNextPage: true, endCursor: 'c1'}, nodes: [{id: 'D1', title: 'aa-index:alpha', url: 'u', reactions: {pageInfo: {hasNextPage: false}, nodes: []}}]}}};
  };
  await assert.rejects(gh.fetchIndexDiscussions(flaky, {owner: 'o', name: 'r'}, 'C'), /second page failed/, 'a failed page rejects instead of returning a partial list');
  // End to end: the CLI with a failing API exits non-zero and leaves community/ untouched.
  const stub = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aa-stub-')), 'fail-fetch.cjs');
  fs.writeFileSync(stub, "globalThis.fetch = async () => ({ok: false, status: 502, json: async () => ({message: 'Bad gateway'})});\n");
  const communityDir = path.join(__dirname, '..', 'community');
  const snapshot = () => fs.existsSync(communityDir) ? require('node:child_process').execSync(`find . -type f -exec shasum {} +`, {cwd: communityDir}).toString() : '';
  const before = snapshot();
  const run = require('node:child_process').spawnSync(process.execPath, ['--require', stub, path.join(__dirname, '..', 'scripts/community_stats.cjs')],
    {env: {...process.env, GITHUB_TOKEN: 'fake'}, encoding: 'utf8'});
  assert.notEqual(run.status, 0, 'API failure fails the job');
  assert.match(run.stderr, /GraphQL request failed/);
  assert.equal(snapshot(), before, 'nothing under community/ was written');
  console.log('PASS: community likes, ISO week/month windows, tie-breaks, per-user dedupe, counting rules (author, 30-day start, missing user data), burst review, moderation log, API failures, archives, and discussion planning.');
})().catch(error => { console.error(error); process.exitCode = 1; });
