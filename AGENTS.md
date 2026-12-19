# Agent guide

Instructions for coding agents working in this repository. Humans should start with [README.md](README.md) and [CONTRIBUTING.md](CONTRIBUTING.md); this file holds the exact contract those pages summarize. If they disagree, the code and schemas win. Fix the docs in the same PR.

## What the project is

A static site that builds composite AI-model "indices" from published benchmark scores. In **Build Index by Ranking** the user fixes a target order and a deterministic optimizer in the browser chooses benchmarks and whole-percent weights; in **Build Index by Weight** the user chooses the weights. There is no backend. Community features (publishing, likes, weekly/monthly rankings) run on GitHub issues, Discussions and Actions. Production URL: `https://yuema137.github.io/arbitraryanalysis/` (a subpath, so all site URLs must be relative).

## Repository map

| Path | Role | Edited by |
| --- | --- | --- |
| `data/benchmarks/*.json` | Source of truth: one card per benchmark version + metric + protocol | data PRs |
| `data/benchmark-tags.json` | Domain and ability/method tags per family | data PRs |
| `data/cohorts/`, `data/collection-policy.json` | Default model lineup, tracked cohort, admission threshold | maintainers |
| `indices/*.json` | Published indices (shown under Popular Indices) ([schema](schemas/index-submission.schema.json)) | index PRs / issue bot |
| `web/` | Site source: `app.js` (UI), `custom-index.js` (scoring, shared with CI), `partial-ranking.js` + `vendor/solver-*.js` (optimizer), `chart.js` (exports) | code PRs |
| `scripts/` | Build, validation and collection tooling (Python 3.9+, Node built-ins only) | code PRs |
| `tests/` | `test_*.py` (unittest) and `*.cjs` (Node; browser tests use Playwright) | code PRs |
| `docs/` | Detailed specs: [data rules](docs/BENCHMARK_DATA_RULES.md), [data spec](docs/DATA_SPEC.md), [optimizer and exports](docs/PREVIEW.md) | any |

Generated and git-ignored: `data/catalog.json`, `data/{benchmarks,models,scores}.csv`, `data/reports/` (all reports are generated), `preview/`, `dist/`. Never commit them; regenerate instead.

## Commands

```sh
python3 scripts/benchmark_cards.py --check        # validate cards and tags only (fast, writes nothing)
python3 scripts/benchmark_cards.py                # validate + write catalog, CSVs, admission/coverage reports
python3 scripts/build_preview.py                  # self-contained preview/index.html (needs the catalog)
python3 scripts/build_site.py                     # deployable dist/: builder + community/ (Popular Indices); builds the catalog first
python3 -m http.server 8765 --bind 127.0.0.1 --directory preview
python3 -m unittest discover -s tests -p 'test_*.py'
node scripts/validate_indices.cjs [--strict <slug>...]
node tests/<name>.cjs                             # browser tests need the server above and Playwright
```

Browser tests resolve Playwright from `PLAYWRIGHT_MODULE` or `node_modules`.

## Invariants

- **No invented data.** Never add, estimate, impute or zero-fill a score. Missing stays missing. Every observation keeps its source URL, settings and provenance. A score from an earlier or undated checkpoint never fills a specific release.
- **Tracked models.** Cards keep scores only for the ~30 releases in `data/cohorts/tracked-models.json` (all published efforts).
- **Admission.** A card is admitted only when it covers at least the policy minimum (currently six) of the eight default models with exact releases (`data/collection-policy.json`). The optimizer uses at most one card per `family_id`.
- **Determinism.** The optimizer and scoring are pure numerical code. Measurement selection is fixed before optimization and never depends on score values or the target order. No LLM, agent or network call at runtime; giscus (lazy-loaded) is the only third-party script.
- **Normalization** uses documented bounds or fixed declared transforms, never parameters fitted to observed scores. See [data rules](docs/BENCHMARK_DATA_RULES.md#normalization-and-optimization).
- **Published indices** contain no scores. `scripts/validate_indices.cjs` recomputes them with `web/custom-index.js`; a new or edited index must reproduce its `ranking` exactly (`--strict`). An older `catalog_sha256` is acceptable when the ranking still reproduces. Slugs are permanent.
- **One kind of change per PR** (data, index, or code), enforced by `scripts/classify_pr.cjs` in CI. Index PRs may only add or modify the author's own `indices/*.json`.
- **Identity.** Product name "Arbitrary Analysis (AA)", tagline "100% Customized analysis of AI". Keep the AA rheostat mark and the shared page header identical across tabs and pages.
- All code, UI text, docs, commits and PR text are in English.

## Definition of done

1. `python3 scripts/benchmark_cards.py` and the unit tests pass.
2. `node scripts/validate_indices.cjs` passes (and `--strict` for any index you touched).
3. For UI or optimizer changes: rebuild the preview and run the browser tests that CI runs (see `.github/workflows/ci.yml`), and check light and dark themes at desktop and 390 px mobile widths.
4. Docs that describe changed behaviour are updated in the same change.
