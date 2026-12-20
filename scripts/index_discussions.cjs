#!/usr/bin/env node
/*
 * Ensure every published index has a GitHub Discussion titled "aa-index:<slug> · <title>"
 * in the site-config giscus category. A 👍 reaction on that discussion is a like.
 *
 * Usage: GITHUB_TOKEN=... node scripts/index_discussions.cjs [--dry-run]
 *
 * Idempotent: existing discussions are matched by the "aa-index:<slug>" title prefix,
 * including bare "aa-index:<slug>" discussions that giscus may have created itself.
 * The body carries giscus' strict-mode marker (sha1 of the term), so the embedded widget
 * (data-strict="1") finds exactly this discussion and never a similarly named one.
 */
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const gh = require('./github_graphql.cjs');

const TERM_PREFIX = 'aa-index:';

function term(slug) { return `${TERM_PREFIX}${slug}`; }

function discussionTitle(index) {
  return `${term(index.slug)} · ${index.title}`.slice(0, 250);
}

function discussionBody(index, siteUrl) {
  const hash = crypto.createHash('sha1').update(term(index.slug)).digest('hex');
  return [
    `**${index.title}** by @${index.author}`,
    '',
    index.description ? `> ${index.description.replace(/\n+/g, ' ')}\n` : '',
    `Open the index with its live ranking: ${siteUrl}community/#index=${index.slug}`,
    '',
    '**To like this index, add a 👍 reaction to this post:** click the smiley button below this post and choose 👍. The ▲ upvote arrow on the left is not counted. Likes feed the weekly, monthly and all-time Popular Indices rankings.',
    '',
    `<!-- sha1: ${hash} -->`,
  ].filter((line, i, all) => line !== '' || all[i - 1] !== '').join('\n');
}

/* Indices without a discussion, given the titles that already exist. */
function missingDiscussions(indices, existingTitles) {
  const covered = new Set(existingTitles.map(gh.slugFromTitle).filter(Boolean));
  return indices.filter(index => !covered.has(index.slug)).sort((a, b) => a.slug.localeCompare(b.slug));
}

function readIndices(dir = path.join(gh.ROOT, 'indices')) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(name => name.endsWith('.json')).sort().map(name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')));
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const config = gh.siteConfig();
  const repo = gh.repository();
  const graphql = gh.client();
  const {repositoryId, categoryId} = await gh.findCategory(graphql, repo, config.giscus.category);
  const existing = await gh.fetchIndexDiscussions(graphql, repo, categoryId, {reactions: false});
  const missing = missingDiscussions(readIndices(), existing.map(discussion => discussion.title));
  for (const index of missing) {
    if (dryRun) { console.log(`would create: ${discussionTitle(index)}`); continue; }
    const data = await graphql(`mutation($repo: ID!, $category: ID!, $title: String!, $body: String!) {
      createDiscussion(input: {repositoryId: $repo, categoryId: $category, title: $title, body: $body}) { discussion { url } } }`,
    {repo: repositoryId, category: categoryId, title: discussionTitle(index), body: discussionBody(index, config.site_url)});
    console.log(`created: ${data.createDiscussion.discussion.url}`);
  }
  console.log(`${existing.length} existing discussion(s), ${missing.length} ${dryRun ? 'missing' : 'created'}.`);
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = {term, discussionTitle, discussionBody, missingDiscussions, readIndices};
