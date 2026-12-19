## Feature or fix

**Problem:**

**Change:**

Related issue: #

### Screenshots

<!-- Required for visible UI changes; include light and dark themes when relevant. -->

### Checklist

- [ ] One focused change; no unrelated benchmark data or index files.
- [ ] No backend, LLM or external API calls at runtime (giscus is the only allowed third-party script).
- [ ] The optimizer stays deterministic; score selection and normalization changes are documented in `docs/BENCHMARK_DATA_RULES.md`.
- [ ] `python3 scripts/benchmark_cards.py && python3 scripts/build_preview.py` succeeds.
- [ ] `python3 -m unittest discover -s tests -p 'test_*.py'` passes.
- [ ] `npm test` and `npm run test:custom-index` pass, plus any tests for the area changed.
