"""Enforce the source policy on every benchmark card (run in CI).

- No source may come from a host listed as 'excluded' in data/excluded-sources.json.
- Cards citing a 'quote_only' host may contain only the default models' figures, one per model.
- Every source needs license, attribution and source_sha256, and no copy of the page is stored.
"""
import json
import sys
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from published_settings import release_key  # noqa: E402


def host(url):
    return (urlsplit(url).hostname or "").removeprefix("www.")


def matches(h, entries):
    return next((e for e in entries if h == e["host"] or h.endswith("." + e["host"])), None)


def main():
    policy = json.loads((ROOT / "data/excluded-sources.json").read_text())
    catalog_path = ROOT / "data/catalog.json"
    defaults = set()
    if catalog_path.exists():
        catalog = json.loads(catalog_path.read_text())
        models = {m["id"]: m for m in catalog["models"]}
        defaults = {release_key(models[i]) for i in catalog["default_model_ids"]}
    errors = []
    for path in sorted((ROOT / "data/benchmarks").glob("*.json")):
        card = json.loads(path.read_text())
        quote_only = False
        for source in card["sources"]:
            h = host(source["url"])
            if matches(h, policy["excluded"]):
                errors.append(f"{path.name}: source {source['url']} is on the excluded list")
            if matches(h, policy["quote_only"]):
                quote_only = True
            for key in ("license", "attribution", "source_sha256"):
                if not source.get(key):
                    errors.append(f"{path.name}: source {source['id']} needs '{key}'")
            if "raw_snapshot_path" in source:
                errors.append(f"{path.name}: source {source['id']} must not reference a stored page copy")
        if quote_only and defaults:
            keys = [release_key(score["model"]) for score in card["scores"]]
            if any(k not in defaults for k in keys) or len(keys) != len(set(keys)):
                errors.append(f"{path.name}: quote-only source; keep one figure per default model and nothing else")
    for error in errors:
        print(error)
    print(f"Checked source policy: {len(errors)} problem(s).")
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
