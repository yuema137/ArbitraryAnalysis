# Data Collection Specification

## Source records and admission

The collection cohort is the roughly thirty tracked releases in `data/cohorts/tracked-models.json`. Preserve every available eligible observation for these releases, including source-specific effort and protocol; full 28-model coverage is optional. The preset remains eight models and the completion target remains 100 full-eight families. `tracked-model-coverage.json` reports the wider cohort separately.

One JSON card under `data/benchmarks/` describes one benchmark version, metric, and evaluation protocol. See [the schema](../schemas/benchmark-card.schema.json) and [contribution guide](../CONTRIBUTING.md). Each observation preserves an exact source model configuration, raw numeric value, source reference, evaluation date when available, and protocol. Missing observations are omitted, never assigned zero.

[collection-policy.json](../data/collection-policy.json) targets **100 distinct families with compatible coverage of all eight preset releases**. Tables require at least **four of those exact releases** for admission. Four-to-seven coverage is partial; tables with three or fewer are excluded. A primary paper on arXiv, author repository, formal benchmark website, or evaluator leaderboard must substantiate the scores. Discovery aggregators alone are insufficient. Activity evidence is tracked separately from this coverage rule.

Admission evaluates source-published exact-release measurements before generating the browser catalog. It does not change solve eligibility: every model selected for a particular solve still needs a compatible measurement. Cleanup has moved excluded cards and exclusively referenced raw files outside the checkout, with a historical audit record. Evidence shared with retained cards remains available.


## Derived artifacts

`data/benchmark-tags.json` is the curated semantic tag registry, validated against
`schemas/benchmark-tags.schema.json` and runtime cross-reference checks. It defines
stable English tag IDs, display labels and descriptions, and explicitly assigns one
or more tags to every retained `family_id`. Keep the vocabulary compact (at most 25
representative tags). Assignments come from retained card metadata and source
descriptions, never automatic keyword matching or scores. The public Benchs Last
Exam capability taxonomy is a design reference; this collection uses its own
smaller vocabulary for selecting models and benchmarks.

Catalog entries expose `tags` as an array of tag IDs; top-level `benchmark_tags`
provides `{id, label, description, dimension}` descriptors. `dimension` is
`content` for task subject matter or `method` for skills, modalities, interaction
and evaluation methods. This follows the distinction between benchmark content
and capability labels in Benchs Last Exam; methods include reasoning and
perception, rather than grading alone. Tag filtering uses fixed faceted logic:
selected content tags match with OR, selected method tags match with OR, and
the two dimension results combine with AND. An unselected dimension imposes no
restriction; selecting neither dimension matches all benchmarks. There are no
AND/OR controls. Family assignments provide defaults; an optional `cards` object
maps exact card IDs to full replacement tag arrays. Use a card override whenever
a domain panel, subset or protocol differs from the defaults. Overrides replace
rather than extend family tags, so a Law panel cannot inherit Finance from its
suite and a tool-only protocol cannot inherit Computer Use from another interface.
Every retained multi-card family has been reviewed with explicit card assignments.
For example, selecting Finance and Law under Domain,
and Research and Web Browsing under Ability / Method, matches
`(Finance OR Law) AND (Research OR Web Browsing)`. Tags and the
legacy `category` do not alter admission, family counts, score normalization,
measurement identity or solver constraints.

Tags are editorial metadata stored outside empirical cards. Updating them changes
the catalog content hash while preserving `source_cards_sha256` and each source
record. A new family without an explicit valid assignment fails validation, as
does an override naming an unknown card or tag. Overrides never create families.

| Path | Contents |
| --- | --- |
| `data/catalog.json` | Admitted cards, model identities, normalized columns, and default preset |
| `data/benchmarks.csv` | Retained benchmark registry |
| `data/models.csv` | Model configurations, reviewed aliases, and comparison views |
| `data/scores.csv` | Retained raw observations and provenance |
| `data/reports/admission.json` | Minimum-coverage filter and excluded-card audit |
| `data/reports/default-model-coverage.json` | Exact preset coverage, compatible tables, and complete families |
| `data/reports/coverage.json` | Retained inventory and activity counts |
| `data/reports/model-identity-conflicts.json` | Conflicting measurements excluded from affected solver columns |
| `preview/index.html` | Standalone application built from the admitted catalog |

Run `python3 scripts/build_preview.py` after card changes. It validates records and identities and regenerates derived artifacts. Do not edit generated scores manually. The launch cohort in `data/cohorts/tracked-models.json` is a reference; its legacy embedded score table is not the application builder's input.

## Metric meaning and normalization

Preserve family, version, task set, split, metric, harness, effort, tool access, and budget. Separate materially different measurements into different cards in the same family. Compatible primary records can extend coverage only when version, metric, split, and evaluation meaning align. Never join incompatible task sets merely to fill eight model names.

A publisher's single native comparison can establish within-table comparability when its benchmark identity, metric and common evaluation framework are supported. Record undisclosed dataset revisions, sample identities, actual counts, judges and repetition settings as unknown; a framework version is not a dataset revision. Edition-based benchmark refresh does not itself establish per-model sampling. Review the author's release semantics and publisher framework/version history. Affirmative evidence of mixed editions, per-evaluation resampling or changed measurement meaning requires additional compatible-edition evidence before admission. Never infer a particular private sample from an unchanged public repository alone.

This native-table rule does not authorize cross-source joins: those still require positive task/version/split and metric compatibility. Source eligibility gates apply even when unpublished seed values exist in public data.

For bounded scores use documented limits: `(raw-min)/(max-min)`. Unbounded metrics require an explicit supported transform nested in `metric.normalization`:

| Kind | Fixed parameters | Interpretation |
| --- | --- | --- |
| `elo_reference_probability` | `reference_rating`, `rating_scale`; conventional Elo cards commonly use 1000/400 | `1 / (1 + 10^((reference_rating-raw)/rating_scale))`; source-implied reference expectation, not empirical win rate |
| `fixed_logistic` | `center`, `scale`; for example Bito 50/25 or fractional-rubric utility 0.5/0.25 | `1 / (1 + exp(-(raw-center)/scale))`; declared utility, not a probability |

Declare constants before optimization, retain source-supported unit or reference anchors and a defensible interpretation, and never fit them to observed extrema or a desired ranking. Set undocumented raw bounds to `null` only with an explicit transform; do not invent a zero floor for penalized grades. Any retained finite hard bound is still enforced. Invert the normalized value for a lower-is-better metric.

The composite is `100 * sum(weight * normalized_fraction)`. Cards, catalog, and export metadata retain raw values, transform kind, constants, score direction, and interpretation. Derived composite source indexes are excluded as independent benchmark features.

## Exact configurations and source-published settings

The preset contains Claude Fable 5.2, GPT-6.3 Astra, Gemini 4 Neon, Claude Opus 5.5, Gemini 4 Carbon, GPT-6.2 Sol, Kimi K3.1 Pro, and DeepSeek V4.1 Flash 1214. At most two releases per provider are preselected.

`scripts/model_configurations.py` unifies source identities only when release, provider, effort, and explicit fallback variant agree. Provider-verified namespace or branding aliases require retained evidence. Original source IDs remain attached. Shared configuration IDs must agree on name, provider, and effort. Within-card conflicting canonical measurements are quarantined from the affected solver column, while raw observations remain auditable.

Source provider labels `Zhipu AI`/`Zhipu` and `Z.ai`, or `Mistral AI` and `Mistral`, share a provider identity. This branding normalization preserves exact release names, settings and variant suffixes; it does not merge older checkpoints, TEE routes or fine-tunes. See the.

The default Published view, implemented in `scripts/published_settings.py`, accepts each benchmark's actual published effort and harness for the exact release. A recorded source-primary flag takes precedence; otherwise fixed effort priority and stable identity tie-breaking choose a measurement. Selection occurs before optimization and never reads score magnitude or requested order. This view is not a new empirical observation or a claim of uniform conditions.

Store unknown effort as `undisclosed`. Retain actual configuration, protocol, selection rule, aliases, and evidence in provenance. Visible chart and detail labels show concrete effort tiers only when known; they use `Not reported` for undisclosed levels and omit the internal Published label. Specific recorded efforts remain selectable and can reduce eligible coverage. Saved selections preserve exact configuration IDs, not just effort text. Only explicitly unsupported effort parameters have an empty label; source metadata still records all eight models and any undisclosed settings.

Flash 1017 and undated Flash results are not Flash 1214. Older Astra, Sol, Kimi, and other releases cannot fill current checkpoints. A provider-documented effort alias must retain requested label, effective setting, measurement identity, and route-specific evidence; it is a compatibility view, not an invented score.

## Family counts and solver constraints

Count one underlying evaluation across sources, mirrors, versions, protocols, subsets, and subtasks. A distinct authored task set needs primary evidence for a separate family; disclose statistical dependence. Complete-family count requires a compatible table or justified join covering every preset release. Multiple complete tables in one family contribute one family, and the solver selects at most one of them. Partial families do not satisfy the target of 100 complete families.

Defaults are **6–12 distinct families**, **5%–25% per selected benchmark**, and **positive integer 1% weights summing to exactly 100%**. Users may change count and per-card bounds; the program computes weights.

### Full and partial targets

The selected lineup always defines the scoring and coverage cohort. Each row's Hide / Show control changes its target constraint, not cohort membership. Visible rows stay fixed at their one-based **absolute positions**; hidden rows are faded and free to fill the other slots. All selected models remain scored and charted, and every eligible card must cover all of them. `freeModelIds` persists with exact selected IDs; Reset clears it.

JSON exports retain `targetPositions` as `{id, position}` records for fixed slots, `freeModelIds` for unconstrained models, and `rankingMode` as `full`, `partial`, or `free`. For example, only Kimi fixed at position 1 and seven free models requests Kimi first while leaving all other positions open. A second fixed model at position 4 must finish fourth. Metadata retains every selected model and actual measurement, including unknown source settings without fabricating a concrete effort.

For **full** targets, the existing engine first maximizes the minimum adjacent target score gap. After strict realization it preserves that optimum and maximizes the mean signed gap across target-ordered pairs: `sum(score_i-score_k for i<k) / (n*(n-1)/2)`.

For **partial** targets, `web/partial-ranking.js` uses pairwise order binaries and above-count constraints to fix absolute ranks without enumerating free permutations. Recomputed scores verify every fixed slot. A single fixed endpoint uses its gap to all other models directly. The primary minimum gap includes only adjacent boundaries touching at least one fixed slot. Free-to-free ties are allowed. Once the fixed positions are strictly realized, the secondary objective maximizes the magnitude of actual sorted score-versus-rank ordinary least-squares slope. Independent validation allows at most `1e-8` primary-gap loss and verifies fixed slots, pair orientations, and independently recomputed distances. Secondary failure retains the validated primary result.

For actual sorted scores `s_r` at ranks `r=1..n`, with `rbar=(n+1)/2`, the magnitude is `absSlope = sum((rbar-r)*s_r) / (n*(n*n-1)/12)`. Its units are index points per rank. When a full target is realized, `meanPairwiseGap = (n+1)/3 * absSlope`, so the unchanged full-order secondary objective and slope magnitude are equivalent for fixed `n`.

If **all positions are free**, the primary target-gap objective is not applicable: maximize slope alone and export a null margin and primary optimum. No requested order is asserted or proved. Population variance `sum((s_r-mean)^2)/n` and its square root, standard deviation, are diagnostics in all modes; they are never independently maximized.

Exports retain the applicable gap, pairwise separation, regression slope and magnitude, variance, standard deviation, primary applicability/status, optimization policy, tolerance, and secondary status. The integer 1% weights, count limits, and one-card-per-family rule apply unchanged in every mode.

## Evidence, activity, and licensing

Keep benchmark publication, model release, evaluation date, and retrieval timestamp distinct. Record dated substantive benchmark releases, score updates, or maintenance when available. Recent evidence is not a claim of continuous maintenance; an unknown date stays unknown.

Record score redistribution licensing or terms explicitly; a code license alone is insufficient. Use `unknown` where rights are not established. Record each source document's SHA-256 and size; never commit copies of source pages. Sources whose terms do not allow reuse are listed in `data/excluded-sources.json`; `scripts/check_sources.py` enforces that list in CI. The generated `data/reports/admission.json` lists cards excluded for low coverage.
