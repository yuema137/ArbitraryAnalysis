## Benchmark data

<!-- One benchmark family per PR is easiest to review. Rules: docs/BENCHMARK_DATA_RULES.md -->

**Change:** new benchmark / new scores for an existing card / correction

**Cards:** `data/benchmarks/...`

### Sources

<!-- A primary source for every number: paper, official site or leaderboard, author repository, or evaluator's own results. -->

| What | Link | Retrieved |
| --- | --- | --- |
| Scores | | |
| Protocol / metric definition | | |
| Results license or terms (quote the decisive line) | | |

### Coverage and settings

- Default models covered (exact releases): _/8
- Effort levels and harnesses as published:
- Missing models and why:
- For corrections: old value → new value, and why the old one was wrong:

### Checklist

- [ ] I read each source's terms: they don't forbid scraping, compiling or republishing the data (quote the licence or say "no terms found" above).
- [ ] Each source in the card has `license`, `attribution` (the credit the source asks for, or `Source: <site>`), `source_sha256` and `retrieved_bytes`; no page copies are committed.
- [ ] Every score traces to a primary source linked above.
- [ ] Exact model releases only; no earlier checkpoints or undated versions filling in for newer ones.
- [ ] Missing scores are left missing, not estimated or zero-filled.
- [ ] Unbounded metrics (Elo, ratings) use a documented fixed normalization, not one fitted to the observed scores.
- [ ] New families have tags in `data/benchmark-tags.json`.
- [ ] `python3 scripts/benchmark_cards.py` passes.
- [ ] `python3 -m unittest discover -s tests -p 'test_*.py'` passes.
- [ ] No generated files (`data/catalog.json`, CSVs, `preview/`) are committed.
