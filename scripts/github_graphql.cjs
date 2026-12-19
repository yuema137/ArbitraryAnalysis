/*
 * Minimal GitHub GraphQL client for the community workflows (Node built-ins only).
 * Reads GITHUB_TOKEN and GITHUB_REPOSITORY (owner/name; falls back to web/site-config.json).
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const ENDPOINT = 'https://api.github.com/graphql';
const INDEX_TERM = /^aa-index:([a-z0-9][a-z0-9-]{2,62}[a-z0-9])(?=\s|$)/;

function siteConfig() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'web/site-config.json'), 'utf8'));
}

function repository(env = process.env) {
  const full = env.GITHUB_REPOSITORY || siteConfig().repository;
  const [owner, name] = String(full).split('/');
  if (!owner || !name) throw new Error(`Invalid repository "${full}".`);
  return {owner, name};
}

function client({token = process.env.GITHUB_TOKEN, fetchImpl = globalThis.fetch} = {}) {
  if (!token) throw new Error('GITHUB_TOKEN is required.');
  return async function graphql(query, variables = {}) {
    const response = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: {authorization: `bearer ${token}`, 'content-type': 'application/json', 'user-agent': 'arbitrary-analysis-community'},
      body: JSON.stringify({query, variables}),
    });
    const payload = await response.json();
    if (!response.ok || payload.errors) throw new Error(`GraphQL request failed: ${JSON.stringify(payload.errors || payload)}`);
    return payload.data;
  };
}

/* The discussion category used for index discussions, with the repository node ID. */
async function findCategory(graphql, {owner, name}, categoryName) {
  const data = await graphql(`query($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) { id hasDiscussionsEnabled discussionCategories(first: 100) { nodes { id name } } }
  }`, {owner, name});
  const repo = data.repository;
  if (!repo.hasDiscussionsEnabled) throw new Error('Discussions are disabled for this repository. Enable them in Settings > Features.');
  const category = repo.discussionCategories.nodes.find(node => node.name.toLowerCase() === categoryName.toLowerCase());
  if (!category) throw new Error(`Discussion category "${categoryName}" does not exist. Create it in the repository Discussions settings.`);
  return {repositoryId: repo.id, categoryId: category.id};
}

/* Every discussion in the category, each with all THUMBS_UP reactions (both levels paginated). */
async function fetchIndexDiscussions(graphql, {owner, name}, categoryId, {reactions = true} = {}) {
  const reactionFields = reactions ? 'reactions(content: THUMBS_UP, first: 100) { pageInfo { hasNextPage endCursor } nodes { createdAt user { login createdAt } } }' : '';
  const discussions = [];
  let cursor = null;
  do {
    const data = await graphql(`query($owner: String!, $name: String!, $category: ID!, $cursor: String) {
      repository(owner: $owner, name: $name) { discussions(first: 50, after: $cursor, categoryId: $category) {
        pageInfo { hasNextPage endCursor } nodes { id number title url createdAt ${reactionFields} } } }
    }`, {owner, name, category: categoryId, cursor});
    const page = data.repository.discussions;
    for (const node of page.nodes) {
      const discussion = {id: node.id, number: node.number, title: node.title, url: node.url, createdAt: node.createdAt, reactions: []};
      if (reactions) {
        discussion.reactions.push(...node.reactions.nodes);
        let info = node.reactions.pageInfo;
        while (info.hasNextPage) {
          const more = await graphql(`query($id: ID!, $cursor: String) { node(id: $id) { ... on Discussion {
            reactions(content: THUMBS_UP, first: 100, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { createdAt user { login createdAt } } } } } }`,
          {id: node.id, cursor: info.endCursor});
          discussion.reactions.push(...more.node.reactions.nodes);
          info = more.node.reactions.pageInfo;
        }
      }
      discussions.push(discussion);
    }
    cursor = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (cursor);
  return discussions;
}

/* "aa-index:<slug> · Title" (or giscus' bare "aa-index:<slug>") -> slug, else null. */
function slugFromTitle(title) {
  const match = String(title || '').match(INDEX_TERM);
  return match ? match[1] : null;
}

module.exports = {ROOT, siteConfig, repository, client, findCategory, fetchIndexDiscussions, slugFromTitle};
