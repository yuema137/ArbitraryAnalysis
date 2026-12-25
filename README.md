# Arbitrary Analysis (AA)

**100% Customized analysis of AI**

**[Open the index builder →](https://yuema137.github.io/arbitraryanalysis/)**

Leaderboards like to publish one "intelligence index" and call it *the* ranking of AI models. But every composite index rests on choices: which benchmarks to include and how much each one counts. Change those choices and the same published scores produce a different winner.

Arbitrary Analysis makes those choices visible by running the process backwards. You say which model should win, and the program searches real, published benchmark scores for a defensible-looking set of benchmarks and weights that produces your ranking. If it finds one, you get a finished index chart to share. If it can't, it says so.

One global index fits no one. Let the community define what is “good”.

## How it works

Every score comes from a **benchmark card**, a structured JSON record of one benchmark's published results with links to its primary source (paper, official leaderboard or author repository). Missing scores stay missing; the program never invents or fills them.

There are two ways to build an index:

- **Build Index by Ranking.** Drag models into the order you want, or hide positions you don't care about. Set a few rules, for example "use 6–12 benchmarks, each weighted 5–25%". A deterministic optimizer (plain numerical optimization in your browser, no AI model involved) then picks the benchmarks and whole-percent weights that reproduce your order with the widest possible score gaps.
- **Build Index by Weight.** Fill a "cart" with benchmarks you care about and spend a 100% budget across them. The page ranks every model that has a score on all of them.

### Example

Suppose you want Kimi K3.1 Pro to come first among eight frontier models and don't mind how the rest finish. Move Kimi to #1 and hide the other seven positions. The optimizer looks for a mix of benchmarks where Kimi's weighted score beats everyone else's. You get back a ranking chart, the exact benchmarks and weights it used, and a link to every underlying score. Whether such a mix exists depends on the published data. That is the point: a model can "win" under a reasonable-sounding weighting even when it loses most head-to-head comparisons.

## Take part

You can contribute in three ways (details in [CONTRIBUTING.md](CONTRIBUTING.md)):

1. **Improve the benchmark data.** Add a benchmark, add missing scores, or correct an error. Every number needs a primary source.
2. **Publish your index.** Build an index on the site, click **Publish index**, and submit the prefilled GitHub form. No git needed. Published indices appear under **Popular Indices**, sorted by likes; the top five each week and each month enter a hall of fame.
3. **Build features or fix bugs** in the site, the optimizer or the tooling.

## Run it locally

```sh
python3 scripts/benchmark_cards.py   # validate cards and build data/catalog.json
python3 scripts/build_preview.py     # build a self-contained preview/index.html
python3 -m http.server 8765 --bind 127.0.0.1 --directory preview
```

Then open <http://localhost:8765>. Building needs only Python 3.9+; the browser tests also need Node.js and Playwright.

## Learn more

- [Contribution guide](CONTRIBUTING.md): how each kind of contribution is reviewed
- [Benchmark data rules](docs/BENCHMARK_DATA_RULES.md): what makes a score admissible, and how versions, effort levels and normalization are handled
- [Data specification](docs/DATA_SPEC.md): card format and generated files
- [Optimizer and exports](docs/PREVIEW.md): how the solver works and what each export contains

## License and credits

Arbitrary Analysis is a non-profit, friendly parody, and an invitation: progress needs many perspectives, so build your own index and help improve the data.

Code is released under the [MITNC-1.0 License](LICENSE). Benchmark scores are **not** covered by it: they belong to their original publishers and remain under each source's terms. Every card records its source, license and required credit line, and the site shows those credits wherever the scores are used. See [NOTICE](NOTICE.md) for details, including trademarks.
