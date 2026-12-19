# Preview, Solver, and Chart Exports

**Arbitrary Analysis (AA)** · **100% Customized analysis of AI**

**One global index fits no one. / Let the community define what is “good”.**

## Build and serve

```sh
python3 scripts/build_preview.py
python3 -m http.server 8765 --bind 127.0.0.1 --directory preview
```

Open <http://localhost:8765>, or open `preview/index.html` directly. The generated HTML embeds the validated admitted catalog, local assets, presentation code, and pinned solver. Runtime does not fetch new scores or call an LLM, agent, model API, or external solver service. Rebuild after card changes.

## Interaction and settings

The compact workspace keeps draggable model rows, constraints, and Generate together. Each row combines a drag grip, local logo, model name, and settings dropdown; arrow controls offer another ordering method. Add or remove releases through the library. Search, categories, benchmark eligibility, and individual bounds live in the benchmark modal rather than pushing Generate below the desktop viewport.

The eight-release preset is Claude Fable 5.2, GPT-6.3 Astra, Gemini 4 Neon, Claude Opus 5.5, Gemini 4 Carbon, GPT-6.2 Sol, Kimi K3.1 Pro, and DeepSeek V4.1 Flash 1214, with at most two models per provider.

### Fix only the positions you want

Each row has an independent **Hide / Show** control. Hide fades the row and frees its **absolute target position**; it does not remove the model. Visible rows remain fixed at their current numbered ranks. Hidden models fill the remaining slots, still receive scores, and still appear in the chart. Every selected model requires compatible benchmark coverage, including hidden ones.

Move Kimi to #1, leave it visible, and hide the other seven to request Kimi first with the rest in any order. If another visible row stays at #4, it must finish exactly fourth, not merely below Kimi. Free-to-free ties are allowed; boundaries touching fixed positions must separate strictly for success. Hide every row to let scores choose the whole order without requesting any target position.

Hidden choices are stored as `freeModelIds` alongside exact selected configuration IDs. Reset clears those choices and restores the fixed preset.

The default Published comparison uses each benchmark's actual source-reported settings. A source-declared primary record takes precedence; otherwise a fixed effort priority and stable tie-breaking select a record before optimization. Neither score magnitude nor target order influences that choice. Users can select a specific recorded effort for stricter matching, which can reduce eligible coverage.

Saved selections restore exact configuration IDs. The dropdown must include the active configuration, even if it differs from a current representative. Reset restores the current preset. Exact checkpoints remain required: older or undated releases cannot fill a newer revision, and missing measurements remain missing.

Details and exported provenance retain the actual source, configuration, harness, and settings. Concrete effort tiers appear when known. Unknown effort remains undisclosed in raw data but has no chart or detail placeholder. Non-tier settings likewise produce no empty label in the ranking rows. The chart omits the internal Published label and ordinal model prefixes.

## Two ways to customize an index

**Build Index by Ranking** is the default terracotta tab on every page load and keeps the existing solver workflow. Once a result exists, **Add models to this index** lists repository configurations with their coverage of the selected cards. Adding a fully covered model scores it with the exact existing weights and inserts it into the outcome. It does not rerun optimization or change the original target lineup. Adding the first model freezes any in-progress separation refinement, so the ruler stays fixed. Remove an added model to narrow the displayed lineup again.

**Build Index by Weight** is the sage tab and starts from the evidence instead. Browse the benchmark store and click Add to allocate a positive whole percentage. The cart starts with a 100% budget, shows the remaining balance, and supports editing or removing allocations. Build index becomes available when allocations total exactly 100%, then ranks every fully covered repository configuration. Only one source card per benchmark family is allowed. You can also copy a generated index into this editor, change its mix, and recalculate directly without a solver.

The coverage dropdown includes incomplete configurations, such as **7/8 covered**, for discovery. They receive no composite score or rank: missing measurements are never filled, and weights are never redistributed over available measurements. Zero is a valid published score. Exact configurations and each card's source settings remain attached to measurements; fallback settings are not silently promoted to an explicit effort tier.

Both paths use the same normalized card scores. JSON exports retain the complete ranked outcome, source provenance, weight origin, and original target context. Charts show at most the top 12 models for legibility and explicitly label that cutoff when more models qualify. The complete ranking remains available in the page and exported JSON/SVG metadata. Manual weights are labeled as user-selected in the chart. If more than 12 benchmark cards are selected, the sidebar labels its 12-card excerpt and retains the complete mix in JSON and SVG metadata.

Tags are grouped as **Domain** and **Ability / Method**. Within each group, selecting several tags includes any of them; when both groups have selections, a card must match both groups. An empty group imposes no restriction, and clearing both restores **All**. There are no logic controls. The two groups use independent collapsible multi-select dropdowns beside search. They overlay the library and close with Done, Escape, or an outside click. Tag selections and resets are drafts until **Apply filtering** is pressed; changing the draft does not alter the current card list or solver pool. In Ranking, applied tags restrict the solver's candidate pool while preserving individual card checkboxes. In Weight, applied tags filter the library without removing cards from an existing mix. Weight cards show their title, tags, Source, and an Add or allocation control. Desktop uses a two-column library and a narrow cart sidebar; mobile keeps benchmark selection near the top. The current 22-tag vocabulary remains a draft for user review.

## Admission and solve eligibility

The [collection policy](../data/collection-policy.json) targets **100 distinct complete eight-release families** and admits source tables covering at least **four of the eight preset releases**. Admission is a repository filter, not a promise that a partial table can serve a particular solve. A card is eligible for a solve only when every selected model has a valid measurement under the chosen settings and protocol.

Tables covering three or fewer preset releases are excluded. Run `python3 scripts/benchmark_cards.py` and `python3 scripts/report_default_coverage.py` to generate current counts in `data/reports/` (admission, coverage and default-model coverage).


## Numerical optimization

Users choose the target order, benchmark-count range, global weight limits, and optional per-card limits. The program chooses final weights. Defaults are **6–12 distinct families**, **5%–25% per selected benchmark**, and **integer 1% weights totaling exactly 100%**.

For eligible card `j`, the mixed-integer program uses selection variable `z_j` and integer percentage `p_j`:

- `ceil(100 * min_j) * z_j <= p_j <= floor(100 * max_j) * z_j`.
- Selected cards have at least 1% weight; excluded cards have zero.
- `sum(p_j) = 100` exactly.
- The selected count respects the user bounds.
- At most one card is selected per benchmark family.
- For a full target, every adjacent pair has a gap of at least `delta`; partial targets constrain only the fixed-slot boundaries described below.

For a **full target**, first maximize `delta`, the tightest adjacent gap, then preserve it while maximizing mean signed pairwise separation. The full-order engine is unchanged.

A **partial target** uses `web/partial-ranking.js`, a local pairwise-orientation MILP. Visible models are assigned to their numbered absolute slots, while hidden models may occupy only the remaining slots. Scores are sorted descending. The primary objective maximizes the minimum adjacent gap only at boundaries where either slot is fixed; free-to-free ties are allowed. The secondary objective maximizes the magnitude of the ordinary least-squares slope of actual sorted score against rank, without reducing the primary optimum beyond `1e-8`. Standard deviation and variance describe the outcome but are not independently maximized.

When every row is hidden, there is no target-boundary objective. Optimize sorted-score slope alone, set target margin and primary optimum to null, and mark the primary stage not applicable. This is an unconstrained ordering, not evidence that a requested ranking was reproduced.

For a realized full order of `n` models, `meanPairwiseGap = (n+1)/3 * absSlope`. Thus the existing full-order secondary objective and slope magnitude are equivalent for fixed `n`. Independent validation preserves the applicable primary optimum and verifies pair orientations, independently recomputed scores, and fixed slots. Secondary failure, timeout, or invalidity retains the validated primary result and an explicit status.

A local Web Worker runs `javascript-lp-solver` 1.2.0. Returned solutions are independently checked for integer weights, exact total, bounds, cardinality, family uniqueness, recomputed scores, and actual order. When fixed positions exist, strict realization requires a recomputed applicable target gap greater than `1e-6`. A completed nonpositive target-gap optimum cannot establish strict realization under the selected data and constraints. All-free results have no target-gap claim. A 30-second timeout means incomplete computation, not proof of infeasibility. Changes invalidate stale results.

Normalization uses documented bounds or predeclared fixed transforms, never observed-range fitting. For normalized fraction `s_j`, a model's index is `sum(p_j * s_j)`. Elo transforms describe reference expectations on the source scale; fixed logistic transforms are declared utilities. Raw values, constants, direction, and caveats remain available. See [DATA_SPEC.md](DATA_SPEC.md).

## Report and exports

**Publish Your Awesome Index** provides a persistent **Name your index** field, theme controls, preview, and downloads. The default name is **My Awesome Index**. The desktop studio keeps the complete report and export controls within one viewport.

The **1440 × 840** report pairs provider-colored vertical score bars with an aligned benchmark-weight panel. Its large original sliding-rheostat AA wordmark preserves the ivory, terracotta, and sage identity. Chart labels have no ordinal prefixes or Published label; concrete tiers and measured source-level mixtures remain visible. Undisclosed levels say `Not reported`; only a source with no effort parameter is blank.

| Export | Contents |
| --- | --- |
| PNG | 2880 × 1680 raster report |
| SVG | 1440 × 840 editable vector report with embedded measurement metadata |
| JSON | Catalog identity, selected exact releases/configurations, measurements, constraints, weights, scores, and solver status |

The report metadata retains the applicable minimum gap, average pairwise gap, regression slope and magnitude, population variance, standard deviation, primary optimum, objective policy, tolerance, and secondary status. JSON also preserves one-based `targetPositions`, `freeModelIds`, and `rankingMode` (`full`, `partial`, or `free`). Hidden models remain in all model/measurement metadata and charts; unknown settings are not invented. In free mode the target margin is null. Export solves the current configuration first if needed; stale results are not exported. Local provider assets have recorded provenance in [`web/assets/brands/manifest.json`](../web/assets/brands/manifest.json); the AA rheostat is original artwork.

## Reachability and checks

A fixed complete-order test constrains every adjacent target pair. A partial first-place request leaves just the leader fixed at #1 and frees the other positions. Failure of the full target does not prove that a partial request is unreachable. Every hidden model remains part of scoring and coverage.

```sh
python3 scripts/benchmark_cards.py --check
python3 -m unittest discover -s tests -p 'test_*.py'
npm install
npx playwright install chromium
npm test
node tests/partial_solver.cjs
node tests/partial_preview.cjs
```

The Python regression suite covers the four-of-eight admission threshold, exact checkpoint identity, and numerical normalization. Partial solver checks include eleven real-worker analytic cases; partial UI checks cover independent hiding, persistence, resets, continued model coverage, and exports. The integrated run remains the authority for pass status. The current full-order regression realizes the original 15 targets plus 100 additional random orders; this finite sample does not prove all 40,320 eight-model permutations attainable.

## Interactive solve progress

Hidden row order has no mathematical meaning. The app canonicalizes only free slots before solving, preserving every fixed position. This prevents irrelevant hidden-row rearrangements from changing the branch-and-bound path.

A validated primary result is displayed immediately while exact secondary separation optimization continues. Its metadata says `running`; only a completed secondary solve is labeled `optimal`. A secondary timeout retains the independently verified primary weights and reports incomplete secondary optimization. It does not become an infeasibility claim.

## Effort labels

A harness that supports effort controls must not look unsupported merely because the source comparison combines settings. Explicit selections show their tier; source-published comparisons show measured tiers such as `high / max` (the tooltip lists every level and any undisclosed records). Before generation this describes compatible candidate sources; after generation it describes the selected measurements. `Not reported` means the evaluator omitted the level, not that the harness has no effort control. Only explicitly unsupported parameters are left blank. Labels never change measurement selection or published scores.
