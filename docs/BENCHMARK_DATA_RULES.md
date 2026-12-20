# Benchmark data rules

The exact rules for adding or correcting benchmark cards under `data/benchmarks/`. The [contribution guide](../CONTRIBUTING.md) explains the workflow; this page is the authority on what a valid card contains. Reviewers apply these rules to every data PR, and `python3 scripts/benchmark_cards.py` enforces the mechanical parts.

## Scope and admission

The [collection policy](../data/collection-policy.json) targets **100 distinct benchmark families with compatible scores for all eight preset releases**. Contributions need primary evidence from an arXiv paper, author repository, formal benchmark website, or evaluator leaderboard. Aggregators may supply discovery leads but cannot alone substantiate accepted numbers.

Retained tables must cover at least **four of the eight exact preset releases**. Four-to-seven remains partial; only complete eight-of-eight compatible coverage satisfies the complete-family target. Tables covering three or fewer are excluded. Cleanup has moved excluded cards and exclusively referenced raw files outside the checkout while preserving historical audit metadata. Do not submit empty placeholders or old checkpoint substitutions to cross the threshold.

The preset is Claude Fable 5.2, GPT-6.3 Astra, Gemini 4 Neon, Claude Opus 5.5, Gemini 4 Carbon, GPT-6.2 Sol, Kimi K3.1 Pro, and DeepSeek V4.1 Flash 1214. Flash 1017 and undated Flash scores do not fill 1214. Earlier Astra, Sol, and Kimi releases stay separate.

When collecting a table, also preserve available eligible scores for all tracked releases (about thirty) in `data/cohorts/tracked-models.json`, with actual source effort and protocol. Full coverage of 28 is optional; the default eight and the complete-family target remain unchanged. Keep missing cells missing.


## One card per measurement protocol

Before fetching or importing a candidate, check its name, author URL and paper ID against the collected cards and the list of sources we cannot use (`data/excluded-sources.json`):

```sh
python3 scripts/discovery_preflight.py "Candidate benchmark name" "https://author.example/benchmark"
```

A known family can still gain a better table, for example one covering more default models. An alternate source, metric or renamed page of the same benchmark does not add a new family. If the source is on the excluded list, do not collect from it; if it is quote-only, cite at most one figure per default model, with credit.

Copy [the template](../templates/benchmark-card.json) into `data/benchmarks/`; the filename must match its `id`. Follow [the schema](../schemas/benchmark-card.schema.json). A card records one benchmark version, metric, and evaluation protocol:

- Stable card and family IDs, name, version, category, description, and official homepage: a page people can read (the benchmark's site, leaderboard or repository), never a data file or API endpoint. Optionally `paper`: the benchmark's paper (arXiv, OpenReview, ACL Anthology or DOI). The site's Source link goes to the paper when there is one, otherwise to the homepage; each source's `url` (often a raw data file) is kept for provenance and is not linked on the site.
- Metric units, direction, and documented hard bounds or supported fixed normalization.
- Dated substantive activity evidence when available; unknown dates remain unknown.
- Primary source URLs, retrieval timestamps, the SHA-256 and byte size of each document as retrieved (`source_sha256`, `retrieved_bytes`), and results licenses or explicit `unknown` terms. Do not commit copies of source pages; record only the scores the card uses.
- Raw numeric observations with exact model identities, providers, actual source settings, source reference, and protocol.

Use `family_id` to group the same benchmark across versions, sources, protocols, subsets, and subtasks. The optimizer selects at most one card per family. A second source or suite column is not a new independent benchmark. Distinct authored task sets require evidence and disclosure of dependence.

Assign each new family one or more existing semantic tags in
[`data/benchmark-tags.json`](../data/benchmark-tags.json). Use the benchmark's
documented tasks and protocols; do not infer a domain from a score or invent a
capability claim. The registry supplies stable IDs and English labels separately
from source cards. Keep the vocabulary compact and prefer existing representative
tags. Each descriptor has a `content` or `method` dimension: subject matter versus
skills, modalities, interaction and evaluation methods. Filtering matches any
selected tag within each dimension (OR), then requires both dimension results
(AND). An unselected dimension is unrestricted; both unselected matches all.
There are no AND/OR controls. Family tags are defaults. Add an exact card ID under
the optional `cards` mapping when a domain panel, subset or protocol needs
different tags. A card override fully replaces its family defaults: include only
that card's documented domains and abilities. Never inherit another panel's
domain or another protocol's graphical interface. Keep the same family ID and
empirical source record. See
[`schemas/benchmark-tags.schema.json`](../schemas/benchmark-tags.schema.json) and the
[tag contract](DATA_SPEC.md#derived-artifacts).

Collected records require sourced scores and admission coverage. Candidate or blocked research does not create solver columns or excuse the minimum coverage rule. Keep low-coverage historical material in the external archive rather than expanding the working checkout.

## Scores, settings, and compatible joins

Never fabricate a score, fill missing data with zero, infer effort, or merge different checkpoints. Preserve actual source-published efforts and harnesses even when they vary across benchmarks. Store unavailable effort as `undisclosed`; visible charts and details show a concrete effort only when known, with `Not reported` for undisclosed levels and a blank only for explicitly unsupported effort controls.

A card has at most one observation per exact configuration. Shared IDs must agree on name, provider, and effort. Keep materially different splits, harnesses, tool budgets, or metrics in separate cards. Provider-verified aliases need evidence; route-specific mappings cannot silently change a checkpoint or fallback variant.

The default Published comparison chooses a source-declared primary record first, then a fixed effort priority with stable tie-breaking. It never chooses the highest score or uses the target ranking. Mark a measurement source-primary only when the primary source supports it. Preserve all observation-level evidence and actual selected configurations in exports.

Compatible cross-source observations may extend a table only when version, task set, metric, split, and evaluation meaning align. Incompatible protocol rows do not establish a complete eight-release table merely because their combined names cover eight models. Missing results remain missing.

## Normalization and optimization

Use documented finite limits for bounded metrics. Unbounded ratings or grades need an explicit supported transform with fixed parameters under `metric.normalization`. Elo reference transforms describe source-implied reference expectations, not empirical win rates. Fixed logistic transforms are declared utilities, not probabilities. Retain raw values and the interpretation; never select bounds or parameters from observed extrema or a desired order. See [DATA_SPEC.md](DATA_SPEC.md).

The solver defaults to **6–12 distinct families**, **5%–25% per selected benchmark**, and **integer 1% weights totaling 100%**. Users set constraints; the program assigns weights. It maximizes minimum adjacent target separation first, then mean pairwise separation while preserving the primary optimum within `1e-8`. Secondary failure retains the validated primary result. Contributed metrics must preserve their actual meaning.
