/* Build a community index submission (schemas/index-submission.schema.json) from a computed result.
 * The ranking is always recomputed with AACustomIndex.evaluate, exactly as CI does. */
(function (root) {
  'use strict';
  const SLUG = /^[a-z0-9][a-z0-9-]{2,62}[a-z0-9]$/;
  const AUTHOR = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
  const MAX_MODELS = 30;
  const MAX_URL_LENGTH = 8000;

  function slugify(title) {
    let slug = String(title || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/, '');
    if (slug.length < 4) slug = slug ? `${slug}-index` : 'my-index';
    return slug;
  }

  function fieldErrors({title, author, description}) {
    const errors = {};
    const cleanTitle = String(title || '').trim();
    if (cleanTitle.length < 3 || cleanTitle.length > 80) errors.title = 'Use a title of 3–80 characters.';
    else if (!SLUG.test(slugify(cleanTitle))) errors.title = 'Use a title with letters or digits.';
    if (!AUTHOR.test(String(author || '').trim().replace(/^@/, ''))) errors.author = 'Enter your GitHub username (letters, digits and single hyphens).';
    if (String(description || '').length > 280) errors.description = 'Keep the description to 280 characters.';
    return errors;
  }

  // The published lineup: the ranked target lineup (plus inserted models), or for a
  // weight-built index the top configurations of the full ranking (format limit: 30).
  function lineup(result) {
    if (result.rankingMode === 'benchmarks') {
      const ranked = result.actual.map(row => row.id);
      return {ids: ranked.slice(0, MAX_MODELS), truncatedFrom: ranked.length > MAX_MODELS ? ranked.length : 0};
    }
    const included = new Set(result.actual.map(row => row.id));
    const ids = [...(result.targetRanking || []), ...(result.addedModelIds || [])].filter((id, index, all) => included.has(id) && all.indexOf(id) === index);
    if (ids.length > MAX_MODELS) throw new Error(`Published indices list at most ${MAX_MODELS} models. Remove ${ids.length - MAX_MODELS} from this result first.`);
    return {ids, truncatedFrom: 0};
  }

  function buildSubmission(data, result, fields, evaluate) {
    if (!result || !Array.isArray(result.weights) || !result.weights.length) throw new Error('Build an index before publishing it.');
    const weights = result.weights.map(entry => ({benchmark_id: entry.benchmarkId, weight_percent: entry.weightPercent ?? Math.round(entry.weight * 100)}));
    const {ids, truncatedFrom} = lineup(result);
    if (ids.length < 2) throw new Error('A published index needs at least two fully covered models.');
    const live = evaluate(data, weights.map(entry => ({benchmarkId: entry.benchmark_id, weightPercent: entry.weight_percent})), ids);
    if (live.incomplete.length) throw new Error('Every published model needs a score on every weighted benchmark.');
    const title = String(fields.title || '').trim();
    const description = String(fields.description || '').trim();
    const submission = {schema_version: 1, slug: slugify(title), title, author: String(fields.author || '').trim().replace(/^@/, '')};
    if (description) submission.description = description;
    Object.assign(submission, {built_with: result.rankingMode === 'benchmarks' ? 'weight' : 'ranking', catalog_sha256: data.source_sha256,
      models: ids, weights, ranking: live.actual.map(row => row.id)});
    return {submission, truncatedFrom, live};
  }

  function issueUrl(repository, submission, template = 'publish-index.yml') {
    const query = [['template', template], ['title', `[Index] ${submission.title}`], ['index-json', JSON.stringify(submission)]]
      .map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
    return `https://github.com/${repository}/issues/new?${query}`;
  }

  // A prompt the author can paste into their own coding agent, which then opens the index pull request
  // from the author's account (the "By pull request" route in CONTRIBUTING.md). CI enforces the same rules.
  function agentPrompt(repository, submission) {
    const json = JSON.stringify(submission, null, 2);
    const file = `indices/${submission.slug}.json`;
    return [
      `Please publish my index to Arbitrary Analysis (https://github.com/${repository}) by opening a pull request from my GitHub account, @${submission.author}.`,
      '',
      `1. Fork and clone the repository (for example: gh repo fork ${repository} --clone), then create a branch named index/${submission.slug}.`,
      `2. Create ${file} with exactly this content. Do not change any value:`,
      '',
      '```json',
      json,
      '```',
      '',
      '3. Validate it. This needs only Python 3.9+ and Node.js 18+; do not install anything:',
      '',
      '```sh',
      'python3 scripts/benchmark_cards.py > /dev/null',
      `node scripts/validate_indices.cjs --strict ${submission.slug}`,
      '```',
      '',
      '   If validation fails, stop and show me the error. Never edit the weights, models or ranking to make it pass; if the benchmark data changed since I built this index, I will rebuild it on the site.',
      `4. Commit only ${file} with the message "Publish index: ${submission.title}", push the branch to my fork, and open a pull request to ${repository} (base: main) titled "[Index] ${submission.title}" using the publish-index template (for example: gh pr create --template publish-index.md).`,
      '5. Reply with the pull request link.',
      '',
      `Rules (checked by CI): the pull request adds only this one file, and its "author" field (${submission.author}) must be the GitHub account that opens the pull request. Details: CONTRIBUTING.md, section "Published index".`,
    ].join('\n');
  }

  const api = Object.freeze({slugify, fieldErrors, buildSubmission, issueUrl, agentPrompt, MAX_MODELS, MAX_URL_LENGTH});
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.AAPublish = api;
})(typeof window === 'object' ? window : null);
