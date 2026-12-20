"""Build the deployable static site into dist/ (relative URLs only; works under any subpath).

    python3 scripts/build_site.py [--out dist]

dist/index.html                      self-contained index builder (same as preview/index.html)
dist/community/index.html            community gallery
dist/community/data/indices.json     published indices with live rankings (validate_indices.cjs --summary)
dist/community/data/likes.json       community/likes.json, or an empty placeholder
dist/community/data/leaderboards.json + leaderboards/{weekly,monthly}/*.json  archived winners
dist/.nojekyll
"""

import argparse
import urllib.request
import re
import os
import contextlib
import io
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from benchmark_cards import build_catalog
from site_build import ROOT, render_app, render_community

CATALOG_TAGS = []
EMPTY_LIKES = {"schema_version": 1, "generated_at": None, "windows": {}, "indices": {}, "top": {"week": [], "month": [], "all_time": []}}


def git_dates(path):
    """(created, updated) ISO dates of a tracked file, or (None, None) outside git history."""
    try:
        out = subprocess.run(["git", "log", "--follow", "--format=%aI", "--", str(path.relative_to(ROOT))],
                             cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
    except (subprocess.CalledProcessError, FileNotFoundError, ValueError):  # ValueError: outside the repository (tests)
        return None, None
    return (out[-1], out[0]) if out else (None, None)


def benchmark_info(entry, card):
    """What a visitor needs to understand one ingredient: tags, source, licence and coverage."""
    tags = {tag["id"]: tag for tag in CATALOG_TAGS}
    source, homepage = {}, ""
    card_path = ROOT / (card.get("card_path") or f"data/benchmarks/{card['id']}.json")
    if card_path.is_file():
        card_file = json.loads(card_path.read_text())
        sources = card_file.get("sources", [])
        source, homepage = (sources[0] if sources else {}), card_file.get("homepage") or ""
    # Visitors get the paper and the benchmark's site; raw data URLs are not passed to the page.
    return {**entry, "name": card["name"], "public_url": card.get("public_url") or homepage, "paper_url": card.get("paper_url"),
            "homepage": card.get("homepage") or homepage, "license": source.get("license") or "unknown",
            "models_scored": len(card.get("scores", {})),
            "attributions": sorted({s["attribution"] for s in card.get("sources", []) if s.get("attribution")}),
            "tags": [{"id": tag_id, "label": tags[tag_id]["label"], "dimension": tags[tag_id]["dimension"]}
                     for tag_id in card.get("tags", []) if tag_id in tags]}


def report_data(catalog, benchmarks, models, index):
    """The small slice of the catalog that web/chart.js needs to draw this index exactly like the builder's report."""
    ids = [row["id"] for row in index["live_ranking"]]
    keep = ("id", "name", "provider", "effort", "foundation_name", "configuration_variant")
    return {key: catalog.get(key) for key in ("id", "source_url", "source_sha256", "retrieved_at", "normalization")} | {
        "models": [{key: models[mid].get(key) for key in keep if key in models[mid]} for mid in ids if mid in models],
        "benchmarks": [{"id": card["id"], "name": card["name"], "source_urls": card.get("source_urls", []),
                        "scores": {mid: card["scores"][mid] for mid in ids if mid in card["scores"]},
                        "score_provenance": {mid: card.get("score_provenance", {}).get(mid) for mid in ids if mid in card.get("score_provenance", {})}}
                       for card in (benchmarks[entry["benchmark_id"]] for entry in index["weights"])]}


# Same rule as slugFromTitle in scripts/github_graphql.cjs, so links and like counts agree on which discussions count.
INDEX_TERM = re.compile(r"aa-index:([a-z0-9][a-z0-9-]{2,62}[a-z0-9])(?=\s|$)")


def map_discussions(nodes):
    """slug -> discussion URL for titles that start with the term "aa-index:<slug>".

    A slug with two or more matching discussions is ambiguous: it gets no direct link, so the site falls
    back to a discussion search that lists all of them (giscus and the like counter both still handle it).
    """
    found = {}
    for node in nodes:
        match = INDEX_TERM.match(str(node.get("title") or ""))
        url = node.get("url") or ""
        if match and url.startswith("https://github.com/"):
            found.setdefault(match.group(1), set()).add(url)
    for slug, urls in sorted(found.items()):
        if len(urls) > 1:
            print(f"WARNING: {len(urls)} discussions are titled aa-index:{slug}; linking to a search instead", file=sys.stderr)
    return {slug: next(iter(urls)) for slug, urls in found.items() if len(urls) == 1}


def discussion_urls(fetch=None):
    """slug -> URL of its "aa-index:<slug>" discussion in the giscus category, via the GitHub API.

    Needs GITHUB_TOKEN. Without one (local builds), or when the API fails, this returns {} and every index
    links to a discussion search instead, so a build never depends on the API.
    """
    token = os.environ.get("GITHUB_TOKEN")
    if not token and fetch is None:
        return {}
    config = json.loads((ROOT / "web/site-config.json").read_text())
    owner, name = config["repository"].split("/")
    category = config.get("giscus", {}).get("category_id", "")
    if not category or category.startswith("TODO"):
        return {}
    query = """query($owner: String!, $name: String!, $category: ID!, $cursor: String) { repository(owner: $owner, name: $name) {
      discussions(first: 100, after: $cursor, categoryId: $category) { pageInfo { hasNextPage endCursor } nodes { title url } } } }"""

    def fetch_page(variables):
        request = urllib.request.Request("https://api.github.com/graphql", method="POST",
                                         data=json.dumps({"query": query, "variables": variables}).encode(),
                                         headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.load(response)

    fetch = fetch or fetch_page
    nodes, cursor = [], None
    try:
        for _ in range(100):  # 10,000 discussions is far beyond any real use; stop rather than loop forever
            payload = fetch({"owner": owner, "name": name, "category": category, "cursor": cursor})
            page = payload["data"]["repository"]["discussions"]
            nodes += page["nodes"]
            if not page["pageInfo"]["hasNextPage"]:
                break
            cursor = page["pageInfo"]["endCursor"]
    except Exception as error:  # incomplete pages could hide a duplicate, so use none of them
        print(f"WARNING: could not list discussions ({error}); linking every index to a search", file=sys.stderr)
        return {}
    return map_discussions(nodes)


def index_summary(catalog, indices_dir=None):
    """Run the repository validator and enrich its summary with display names for the gallery."""
    with tempfile.TemporaryDirectory() as tmp:
        summary_file = Path(tmp) / "summary.json"
        extra = ["--dir", str(indices_dir)] if indices_dir else []
        run = subprocess.run(["node", str(ROOT / "scripts/validate_indices.cjs"), "--summary", str(summary_file), *extra],
                             cwd=ROOT, capture_output=True, text=True)
        if run.returncode:
            print("WARNING: some indices failed validation and are left out of the gallery:\n" + run.stderr, file=sys.stderr)
        summary = json.loads(summary_file.read_text())
    global CATALOG_TAGS
    CATALOG_TAGS = catalog.get("benchmark_tags", [])
    benchmarks = {card["id"]: card for card in catalog["benchmarks"]}
    models = {model["id"]: model for model in catalog["models"]}

    def model_info(model_id):
        model = models.get(model_id, {})
        return {"name": model.get("name", model_id), "provider": model.get("provider", ""),
                "foundation_name": model.get("foundation_name", ""), "effort": model.get("effort", "")}

    for index in summary["indices"]:
        index["weights"] = [benchmark_info(entry, benchmarks[entry["benchmark_id"]]) for entry in index["weights"]]
        index["report_data"] = report_data(catalog, benchmarks, models, index)
        index["live_ranking"] = [{**row, **{key: value for key, value in model_info(row["id"]).items() if key != "name"}}
                                 for row in index["live_ranking"]]
        index["models"] = {model_id: model_info(model_id) for model_id in index["submitted_ranking"]}
        index["created_at"], index["updated_at"] = git_dates(Path(indices_dir or ROOT / "indices") / f"{index['slug']}.json")
    summary["indices"].sort(key=lambda index: index["slug"])
    summary["as_of_date"] = catalog.get("as_of_date")
    links = discussion_urls()
    for index in summary["indices"]:
        if index["slug"] in links:
            index["discussion_url"] = links[index["slug"]]
    return summary


def leaderboards(out_dir):
    """Copy archived leaderboards and return {weekly: [...], monthly: [...]}, newest first."""
    boards = {"weekly": [], "monthly": []}
    for kind in boards:
        source = ROOT / "community/leaderboards" / kind
        for path in sorted(source.glob("*.json"), reverse=True) if source.is_dir() else []:
            archive = json.loads(path.read_text())
            boards[kind].append(archive)
            target = out_dir / "leaderboards" / kind / path.name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, target)
    return boards


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, separators=(",", ":"), ensure_ascii=False) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", default=str(ROOT / "dist"), help="Output directory (default: dist/). It is replaced.")
    parser.add_argument("--indices", default=None, help="Directory of published indices (default: indices/). Used by tests.")
    args = parser.parse_args()
    out = Path(args.out).resolve()
    if out in (ROOT, ROOT.parent, Path.home()) or ROOT.is_relative_to(out):
        raise SystemExit(f"Refusing to replace {out}")

    with contextlib.redirect_stdout(io.StringIO()):  # build_catalog prints a long coverage report.
        catalog = build_catalog()  # Also writes data/catalog.json, which the validator reads.
    if out.exists():
        shutil.rmtree(out)
    (out / "community/data").mkdir(parents=True)
    status = f"DATA {catalog['as_of_date']}"  # deployed pages show the data date, not "LOCAL PREVIEW"
    (out / "index.html").write_text(render_app(catalog, status))
    (out / "community/index.html").write_text(render_community(status))
    data = out / "community/data"
    write_json(data / "indices.json", index_summary(catalog, args.indices))
    likes = ROOT / "community/likes.json"
    write_json(data / "likes.json", json.loads(likes.read_text()) if likes.exists() else EMPTY_LIKES)
    write_json(data / "leaderboards.json", leaderboards(data))
    (out / ".nojekyll").write_text("")

    files = sorted(path for path in out.rglob("*") if path.is_file())
    total = sum(path.stat().st_size for path in files)
    print(f"\nBuilt {out}")
    for path in files:
        print(f"  {path.relative_to(out)}  {path.stat().st_size:,} bytes")
    print(f"{len(files)} files, {total:,} bytes total")


if __name__ == "__main__":
    main()
