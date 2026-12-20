# Contributing to Arbitrary Analysis

Thanks for helping. There are three kinds of contribution, and each has its own pull request template and review path. Pick the one that matches your change, and keep each PR to one kind; a PR that mixes data, an index and code is hard to review and will be asked to split.

| I want to… | Kind | Where it changes | Template |
| --- | --- | --- | --- |
| Add a benchmark, add missing scores, or fix a wrong number | **Benchmark data** | `data/benchmarks/`, `data/benchmark-tags.json` | [`benchmark-data`](.github/PULL_REQUEST_TEMPLATE/benchmark-data.md) |
| Share an index I built | **Published index** | `indices/<slug>.json` only | [`publish-index`](.github/PULL_REQUEST_TEMPLATE/publish-index.md) |
| Add a feature, fix a bug, improve docs or tooling | **Feature or fix** | `web/`, `scripts/`, `tests/`, `docs/`, `.github/` | [`feature-or-fix`](.github/PULL_REQUEST_TEMPLATE/feature-or-fix.md) |

To use a template, open the PR with `?template=<name>.md` appended to the compare URL, or paste the template into the description. Not sure? [Open an issue](../../issues/new/choose) first.

All text in the repository (code, docs, commit messages, PRs) is in English.

The repository stores only the scores we use, never copies of source pages. Each card records where every number came from: the URL, when it was retrieved, and the SHA-256 and size of the document as retrieved, so anyone can check it against the original.

## 1. Benchmark data

Every score on the site comes from a **benchmark card**: one JSON file per benchmark version, metric and evaluation protocol, under `data/benchmarks/`. A card lists the published scores for specific model releases and links each one to its primary source.

**What we accept**

- Scores from a primary source: the benchmark's paper (for example on arXiv), its official website or leaderboard, the authors' repository, or an evaluator's own published results. Aggregator sites are fine for finding scores but not as the only evidence.
- Scores for the roughly thirty commonly used model releases listed in [`data/cohorts/tracked-models.json`](data/cohorts/tracked-models.json), at each effort level the source published. Other models are not collected. To propose adding a model to the list, open an issue explaining why it is widely used.
- Exact model releases. A score for an earlier checkpoint or an undated "latest" version does not stand in for a specific newer release.
- The effort level and harness the source actually used, recorded as published. If the source doesn't say, record it as undisclosed rather than guessing.
- New benchmarks need scores for **at least four of the eight default models** to be admitted. Tables below that threshold are not added.

**What we never accept**: invented or estimated scores, missing values filled with zero, scores copied between versions, or numbers you computed yourself from a source's raw data unless the card documents that transform.

**Check the source's terms first** (before you download anything)

Scores are facts, but the websites that publish them set rules for how their content may be used, and we follow them. Before collecting from a source:

1. Read its Terms of Use (usually linked in the footer), any license for the results (for example CC BY on the page or a `LICENSE` file in the repository or Hugging Face dataset), and its `robots.txt`.
2. **Don't use the source** if its terms forbid scraping or automated access, compiling its content into a database, or copying, republishing or redistributing its data. Some well-known leaderboards fall into this category; when in doubt, open an issue and ask before you collect.
3. Prefer sources with an explicit open license (CC BY, CC0, MIT, Apache-2.0) or an official dataset released under one. A source with no terms at all is acceptable, with credit.
4. Record what you found in the card: the `license` (or `unknown; no terms found`) and an `attribution` line. Use the exact credit wording the source asks for (for example `Pydantic (CC BY 4.0)`); otherwise `Source: <site or repository>`. The site shows this credit wherever the scores appear.
5. Respect non-commercial or share-alike conditions and say so in `license`; this project is non-commercial.
6. Fetch politely: a handful of requests, never crawling a whole site.
7. Store only the scores you use. Do not commit copies of source pages; record the document's `source_sha256` and `retrieved_bytes` instead, so others can check it against the original.

If you represent a benchmark or leaderboard and want a correction, different credit or removal, please open an issue; we act on these promptly.

**How to submit**

1. Check that the benchmark isn't already collected:
   ```sh
   python3 scripts/discovery_preflight.py "Benchmark name" "https://benchmark.example"
   ```
2. Copy [the card template](templates/benchmark-card.json) to `data/benchmarks/<card-id>.json` (the filename must match its `id`) and fill it in. For a correction, edit the existing card and update its source link and retrieval date.
3. Give a new benchmark family one or more existing tags in [`data/benchmark-tags.json`](data/benchmark-tags.json).
4. Run the checks:
   ```sh
   python3 scripts/benchmark_cards.py
   python3 -m unittest discover -s tests -p 'test_*.py'
   ```
5. Open a PR with the [`benchmark-data`](.github/PULL_REQUEST_TEMPLATE/benchmark-data.md) template, linking the source for every number.

Don't commit generated files such as `data/catalog.json` or the CSVs; CI rebuilds them. The full rules (version families, compatible cross-source joins, normalization of unbounded metrics like Elo) are in [Benchmark data rules](docs/BENCHMARK_DATA_RULES.md), with the card format in [DATA_SPEC.md](docs/DATA_SPEC.md) and [the JSON schema](schemas/benchmark-card.schema.json).

## 2. Published index

A published index is a small JSON file in `indices/` recording a lineup of models, whole-percent benchmark weights and the resulting ranking. It never contains scores: CI recomputes the ranking from the benchmark cards with the same code the site uses, so a published index can't misreport its result.

**The easy way (no git)**

1. Build an index on [the site](https://yuema137.github.io/arbitraryanalysis/) using either tab.
2. Click **Publish index**, give it a title and a one-line description, and choose **Open GitHub publish form**.
3. Submit the prefilled issue. A bot validates the index and opens a PR for you, or comments with what needs fixing.

**By pull request**

Using a coding agent (for example Claude Code or Codex)? Click **Publish index → Copy agent prompt** and paste it into the agent: it runs the steps below from your GitHub account and replies with the PR link.

1. Use **Publish index → Copy JSON** on the site and save it as `indices/<slug>.json` (the `slug` field must match the filename). [`indices/deepseek-cooks.json`](indices/deepseek-cooks.json) shows the format, and [the schema](schemas/index-submission.schema.json) defines it.
2. Check it:
   ```sh
   python3 scripts/benchmark_cards.py
   node scripts/validate_indices.cjs --strict <slug>
   ```
3. Open a PR with the [`publish-index`](.github/PULL_REQUEST_TEMPLATE/publish-index.md) template. It may change only your own file in `indices/`.

**Review and after merge**

- Maintainers check that the title and description are civil and that the index isn't a duplicate. Satire is welcome; harassment and spam are not. The ranking itself is never judged.
- Once merged, the index appears under **Popular Indices** on the site, with its own GitHub Discussion. To like an index, open its discussion from **👍 Like on GitHub** and add a 👍 reaction to the first post with the smiley button under it (a GitHub account is required). The ▲ upvote arrow is not counted: GitHub does not say who upvoted, so upvotes cannot be checked against the rules below. Likes are recounted every hour: one per account; an author's like on their own index and likes from deleted accounts never count; a like from an account younger than 30 days starts counting on the day the account turns 30 days old. The index page also shows GitHub's raw 👍 total, which can be higher. Popular Indices ranks indices by likes this week, this month or all time (equal likes: newest first), or simply by newest, and its hall of fame archives the top five of each week and each month. Weeks run Monday to Sunday and months are calendar months, both in California time (Pacific Time).
- Slugs are permanent. To change your index later, edit your file in a new PR; only its author may do so.
- If benchmark data is corrected after you publish, Popular Indices shows the updated ranking and marks that it changed since submission.

### Like review and moderation (maintainers)

- The hourly stats job writes `community/review.json` and a job summary that flag sudden bursts of likes for a person to look at. A flag never changes counts or rankings. Thresholds live in `scripts/community_policy.json`: an index is flagged when, within 24 hours (by when the 👍 were given), it receives at least 10 likes and more than 5× its usual rate over the previous 28 days; with under 7 days of history it is flagged as a cold start, and below 10 likes it is reported as "below floor" rather than checked.
- To take an index out of rankings, add an entry to `community/moderation.json` in a PR, after explaining the decision in a public issue or discussion: `{"slug", "action": "remove_from_rankings", "reason", "by", "at", "record"}` (reason of 10–500 characters, your GitHub login, a UTC timestamp, the link to the public record). The index stays listed with its likes and is marked "Removed from rankings"; it is left out of rankings, the hall of fame and archives written from then on. Undo it by appending a `"restore"` entry. Never edit or delete earlier entries; finished archives are not rewritten. An invalid log makes the stats job fail without writing anything.

## 3. Features and fixes

Bug reports and ideas are welcome as issues. For code changes:

- Discuss larger changes (new pages, solver changes, new dependencies) in an issue first.
- The site is static and has no backend. Community features run on GitHub (issues, Discussions, Actions), and runtime code must not call LLMs or external APIs, apart from the lazily loaded giscus comment widget.
- Keep the optimizer deterministic. Don't change how scores are selected or normalized without updating [the data rules](docs/BENCHMARK_DATA_RULES.md) and the tests.
- Run the checks before opening the PR:
  ```sh
  python3 scripts/benchmark_cards.py && python3 scripts/build_preview.py
  python3 -m unittest discover -s tests -p 'test_*.py'
  npm ci && npx playwright install chromium   # browser tests only
  npm test && npm run test:custom-index && npm run test:community
  ```
- Include a screenshot for visible UI changes, in both light and dark themes when relevant.

Open the PR with the [`feature-or-fix`](.github/PULL_REQUEST_TEMPLATE/feature-or-fix.md) template.

## Project identity

**Arbitrary Analysis (AA)** is the name; please keep it, along with the AA rheostat logo. The tone is satirical, but the data handling is strict: the joke only works if every number is real.
