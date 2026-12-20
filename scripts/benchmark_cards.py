"""Validate repository benchmark cards and build the browser catalog and CSV exports."""

import argparse
import csv
import calendar
import hashlib
import json
import math
import re
from datetime import date, datetime, timezone
from pathlib import Path
from urllib.parse import urlparse
from model_configurations import compile_configurations

ROOT = Path(__file__).resolve().parents[1]


def require(condition, message):
    if not condition:
        raise ValueError(message)


def valid_url(value):
    return isinstance(value, str) and urlparse(value).scheme in {"https", "http"} and bool(urlparse(value).netloc)


def finite_number(value):
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return False
    try:
        return math.isfinite(value)
    except OverflowError:
        return False


def validate_metric(metric):
    require(isinstance(metric, dict), "Metric must be an object")
    require(isinstance(metric.get("name"), str) and metric["name"], "Missing metric name")
    require(isinstance(metric.get("unit"), str) and metric["unit"], "Missing score unit")
    require(isinstance(metric.get("higher_is_better"), bool), "Missing score direction")
    require("min" in metric and "max" in metric, "Record metric min and max, using null only with an explicit normalization")
    lo, hi = metric["min"], metric["max"]
    if "normalization" not in metric:
        require(finite_number(lo) and finite_number(hi) and hi > lo,
                "Metric needs finite documented min < max or an explicit fixed normalization")
        return
    spec = metric["normalization"]
    require(isinstance(spec, dict), "Normalization must be an explicit object")
    parameters = {"elo_reference_probability": ("reference_rating", "rating_scale"),
                  "fixed_logistic": ("center", "scale")}
    kind = spec.get("kind")
    require(isinstance(kind, str) and kind in parameters, "Unknown explicit normalization kind")
    center_key, scale_key = parameters[kind]
    require(set(spec) == {"kind", center_key, scale_key},
            "Normalization must declare only its fixed numeric parameters before optimization; fitted or observed-range parameters are not supported")
    require(finite_number(spec.get(center_key)), f"Normalization {center_key} must be finite")
    require(finite_number(spec.get(scale_key)) and spec[scale_key] > 0,
            f"Normalization {scale_key} must be finite and positive")
    require(all(bound is None or finite_number(bound) for bound in (lo, hi)),
            "Metric bounds must be finite or null with explicit normalization")
    require(lo is None or hi is None or hi > lo, "Documented metric min must be less than max")


def normalize_score(value, metric):
    """Apply predeclared card constants, never parameters fitted to observed scores."""
    validate_metric(metric)
    require(finite_number(value), "Raw score must be finite")
    lo, hi = metric["min"], metric["max"]
    require((lo is None or value >= lo) and (hi is None or value <= hi), "Score outside documented bounds")
    spec = metric.get("normalization")
    if spec is None:
        fraction = (value - lo) / (hi - lo)
    else:
        if spec["kind"] == "elo_reference_probability":
            scaled = ((float(value) - float(spec["reference_rating"])) / float(spec["rating_scale"])) * math.log(10)
        else:
            scaled = (float(value) - float(spec["center"])) / float(spec["scale"])
        # Stable expit: extreme finite scores may saturate, but never overflow exp.
        if scaled >= 0:
            fraction = 1 / (1 + math.exp(-scaled))
        else:
            exponential = math.exp(scaled)
            fraction = exponential / (1 + exponential)
    return fraction if metric["higher_is_better"] else 1 - fraction


def normalization_metadata(metric):
    """Describe the transform without relabeling a declared utility as a probability."""
    spec = dict(metric.get("normalization", {"kind": "bounded_minmax"}))
    spec["parameter_policy"] = "fixed_card_parameters_before_optimization; never fitted to observed ranges"
    spec["inverted_for_lower_is_better"] = not metric["higher_is_better"]
    spec["interpretation"] = {
        "bounded_minmax": "fraction of the documented bounded score range",
        "elo_reference_probability": "source-implied probability against the fixed reference rating; not an empirical win rate",
        "fixed_logistic": "declared utility; not a probability",
    }[spec["kind"]]
    return spec


# Links shown to visitors must be pages people can read: a benchmark's site, leaderboard or paper.
# Raw data files and API endpoints stay in each source's `url` for provenance and are never linked on the site.
RAW_DATA_URL = re.compile(r"raw\.githubusercontent\.com|\.(json|jsonl|csv|tsv|js|parquet)(\?|#|$)|/api/|/_next/static/|/resolve/", re.I)
PAPER_URL = re.compile(r"^https://(arxiv\.org/(abs|html|pdf)/|openreview\.net/|aclanthology\.org/|doi\.org/)", re.I)


def paper_url(card):
    """The card's paper: an explicit `paper`, else the first source that is a paper (arXiv links point to the abstract page)."""
    for url in [card.get("paper")] + [s.get("url") for s in card.get("sources", [])]:
        if url and PAPER_URL.match(url):
            match = re.match(r"https://arxiv\.org/(?:abs|html|pdf)/([0-9]{4}\.[0-9]{4,5}(?:v[0-9]+)?)", url, re.I)
            return f"https://arxiv.org/abs/{match.group(1)}" if match else url
    return None


def public_url(card):
    """Where a visitor should go to see a benchmark's published results: its paper if it has one, else its site."""
    return paper_url(card) or card["homepage"]


def validate_card(card):
    require(card.get("schema_version") == 1, "schema_version must be 1")
    for key in ("id", "family_id"):
        require(isinstance(card.get(key), str) and re.fullmatch(r"[a-z0-9][a-z0-9-]*", card[key]), f"Invalid {key}")
    for key in ("name", "version", "category", "description"):
        require(isinstance(card.get(key), str) and card[key].strip(), f"Missing {key}")
    require(valid_url(card.get("homepage")), "Invalid homepage")
    require(not RAW_DATA_URL.search(card["homepage"]), "homepage must be a page people can read (site, leaderboard or repository), not a data file")
    if card.get("paper") is not None:
        require(valid_url(card["paper"]) and PAPER_URL.match(card["paper"]), "paper must be an arXiv, OpenReview, ACL Anthology or DOI link")
    require(card.get("status") in {"candidate", "collected", "blocked"}, "Invalid status")
    metric = card.get("metric", {})
    validate_metric(metric)
    lo, hi = metric.get("min"), metric.get("max")
    activity = card.get("activity", {})
    if activity.get("date"):
        date.fromisoformat(activity["date"])
        require(valid_url(activity.get("evidence_url")), "Dated activity needs an evidence URL")
    sources = card.get("sources", [])
    require(isinstance(sources, list), "Sources must be a list")
    source_ids = set()
    for source in sources:
        require(source.get("id") and source["id"] not in source_ids, "Missing or duplicate source id")
        source_ids.add(source["id"])
        require(valid_url(source.get("url")), "Invalid source URL")
        require(isinstance(source.get("license"), str) and source["license"], "Record source license or unknown")
        timestamp = datetime.fromisoformat(source.get("retrieved_at", "").replace("Z", "+00:00"))
        require(timestamp.tzinfo is not None, "Retrieval timestamps need a timezone")
    scores = card.get("scores", [])
    require(isinstance(scores, list), "Scores must be a list")
    if card["status"] == "collected":
        require(scores and sources, "Collected cards need scores and sources")
    configurations = set()
    for score in scores:
        model = score.get("model", {})
        require(isinstance(model.get("id"), str) and re.fullmatch(r"[a-z0-9][a-z0-9-]*", model["id"]), "Invalid model config id")
        for key in ("name", "provider", "reasoning_effort"):
            require(isinstance(model.get(key), str) and model[key], f"Missing model {key}")
        require(model["id"] not in configurations, "Duplicate model configuration: create a separate card for a different evaluation protocol")
        configurations.add(model["id"])
        value = score.get("value")
        require(finite_number(value) and (lo is None or lo <= value) and (hi is None or value <= hi),
                "Score must be finite and within any documented bounds")
        require(score.get("source_id") in source_ids, "Score references an unknown source")
        protocol = score.get("protocol", {})
        require(isinstance(protocol.get("harness"), str) and protocol["harness"], "Record harness or undisclosed")
        if score.get("evaluation_date"):
            date.fromisoformat(score["evaluation_date"])
    return card


def load_cards(root=ROOT):
    cards = []
    for path in sorted((root / "data/benchmarks").glob("*.json")):
        try:
            card = validate_card(json.loads(path.read_text()))
            require(path.stem == card["id"], "Filename must match card id")
            cards.append(card)
        except (ValueError, TypeError, KeyError) as error:
            raise ValueError(f"{path.name}: {error}") from error
    require(len({card["id"] for card in cards}) == len(cards), "Duplicate card id")
    return cards


def write_csv(path, fields, rows):
    with path.open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def validate_benchmark_tags(spec, family_ids, card_ids=()):
    """Validate editorial metadata independently of empirical source cards."""
    require(isinstance(spec, dict) and spec.get("schema_version") == 1, "Tag schema_version must be 1")
    tags = spec.get("tags")
    require(isinstance(tags, list) and 1 <= len(tags) <= 25, "Declare between 1 and 25 representative tags")
    known, labels = set(), set()
    for tag in tags:
        require(isinstance(tag, dict), "Tag descriptor must be an object")
        slug = tag.get("id")
        require(isinstance(slug, str) and re.fullmatch(r"[a-z0-9][a-z0-9-]*", slug), "Invalid tag id")
        require(slug not in known, "Duplicate tag id")
        known.add(slug)
        for key in ("label", "description"):
            require(isinstance(tag.get(key), str) and tag[key].strip(), f"Missing tag {key}")
        require(tag.get("dimension") in {"content", "method"}, "Tag dimension must be content or method")
        require(tag["label"].casefold() not in labels, "Duplicate tag label")
        labels.add(tag["label"].casefold())
    families = spec.get("families")
    require(isinstance(families, dict), "Tag families must be an object")
    require(set(family_ids) <= set(families), "Every benchmark family needs curated tags: " + ", ".join(sorted(set(family_ids) - set(families))))
    overrides = spec.get("cards", {})
    require(isinstance(overrides, dict), "Tag card overrides must be an object")
    require(set(overrides) <= set(card_ids), "Unknown tag override card ids: " + ", ".join(sorted(set(overrides) - set(card_ids))))
    for scope, assignments in (("family", families), ("card", overrides)):
        for identity, assigned in assignments.items():
            require(isinstance(identity, str) and re.fullmatch(r"[a-z0-9][a-z0-9-]*", identity), f"Invalid tagged {scope} id")
            require(isinstance(assigned, list) and assigned, f"Tagged {scope} {identity} needs at least one tag")
            require(all(isinstance(tag, str) and tag in known for tag in assigned), f"Unknown tag for {scope} {identity}")
            require(len(set(assigned)) == len(assigned), f"Duplicate tag for {scope} {identity}")
    return spec


def benchmark_tags_for_card(card, spec):
    """Overrides replace rather than extend defaults; interfaces must not leak."""
    return list(spec.get("cards", {}).get(card["id"], spec["families"][card["family_id"]]))


def load_benchmark_tags(root=ROOT, cards=None):
    cards = load_cards(root) if cards is None else cards
    return validate_benchmark_tags(json.loads((root / "data/benchmark-tags.json").read_text()),
                                   {card["family_id"] for card in cards}, {card["id"] for card in cards})


def build_catalog(root=ROOT, _admitted_ids=None, _admission=None):
    all_cards = load_cards(root)
    tag_spec = load_benchmark_tags(root, all_cards)
    policy_path = root / "data/collection-policy.json"
    policy = json.loads(policy_path.read_text()) if policy_path.exists() else {}
    cards = all_cards if _admitted_ids is None else [card for card in all_cards if card["id"] in _admitted_ids]
    cohort = json.loads((root / "data/cohorts/tracked-models.json").read_text())
    (root / "data/reports").mkdir(parents=True, exist_ok=True)  # generated reports; not committed
    models = {m["id"]: dict(m) for m in cohort["models"]}
    benchmarks, observations, registry = [], [], []
    timestamps = [cohort["retrieved_at"]]
    as_of = datetime.now(timezone.utc).date()
    months = as_of.year * 12 + as_of.month - 1 - 6
    year, month = divmod(months, 12)
    cutoff = date(year, month + 1, min(as_of.day, calendar.monthrange(year, month + 1)[1]))
    for card in cards:
        sources = {s["id"]: s for s in card["sources"]}
        timestamps.extend(s["retrieved_at"] for s in card["sources"])
        activity = card["activity"]
        registry.append({"benchmark_id": card["id"], "family_id": card["family_id"], "name": card["name"],
                         "category": card["category"], "version": card["version"], "metric_id": card["metric"]["name"],
                         "official_url": card["homepage"], "score_source_url": "; ".join(s["url"] for s in card["sources"]),
                         "activity_evidence_url": activity.get("evidence_url", ""), "last_activity_date": activity.get("date", ""),
                         "activity_checked_at": max([s["retrieved_at"] for s in card["sources"]], default=""),
                         "collection_status": card["status"], "license_or_terms_url": "; ".join(s["license"] for s in card["sources"]),
                         "notes": f"Card: data/benchmarks/{card['id']}.json"})
        if card["status"] != "collected":
            continue
        benchmark = {"id": card["id"], "family_id": card["family_id"], "name": card["name"], "version": card["version"],
                     "tags": benchmark_tags_for_card(card, tag_spec),
                     "category": card["category"], "protocol": card["description"], "source_url": next(iter(sources.values()))["url"],
                     "homepage": card["homepage"], "paper_url": paper_url(card), "public_url": public_url(card),
                     "card_path": f"data/benchmarks/{card['id']}.json", "metric": card["metric"]["name"],
                     "score_unit": "normalized fraction", "higher_is_better": True, "scores": {},
                     "metric_normalization": normalization_metadata(card["metric"]),
                     "metric_bounds": {"min": card["metric"]["min"], "max": card["metric"]["max"]},
                     "raw_higher_is_better": card["metric"]["higher_is_better"], "raw_score_unit": card["metric"]["unit"],
                     "source_urls": sorted({s["url"] for s in card["sources"]}),
                     "sources": [{key: s[key] for key in ("url", "license", "attribution") if s.get(key)} for s in card["sources"]],
                     "release_date": card.get("reviewed_release_date") or card.get("release_date"),
                     "maintenance_status": card.get("maintenance_status", "not_reviewed"),
                     "activity_date": activity.get("date"),
                     "recent_activity": bool(activity.get("date") and cutoff <= date.fromisoformat(activity["date"]) <= as_of and card.get("maintenance_status") != "archived")}
        for score in card["scores"]:
            model = score["model"]
            mapped = {"id": model["id"], "name": model["name"], "provider": model["provider"], "effort": model["reasoning_effort"]}
            if model["id"] in models:
                require(all(models[model["id"]][key] == mapped[key] for key in ("name", "provider", "effort")), f"Conflicting model identity: {model['id']}")
            else:
                models[model["id"]] = mapped
            benchmark["scores"][model["id"]] = normalize_score(score["value"], card["metric"])
            source = sources[score["source_id"]]
            protocol = score["protocol"]
            benchmark.setdefault("_source_records", {})[model["id"]] = {
                "source_model_config_id": model["id"], "source_model_name": score.get("source_model_name") or model.get("source_display_name") or score.get("source_display_name") or model["name"], "source_url": source["url"],
                "raw_value": score["value"], "raw_unit": card["metric"]["unit"],
                "metric_normalization": benchmark["metric_normalization"], "metric_bounds": benchmark["metric_bounds"],
                "raw_higher_is_better": card["metric"]["higher_is_better"],
                "source_sha256": source.get("source_sha256", ""), "retrieved_bytes": source.get("retrieved_bytes", ""),
                "evaluation_date": score.get("evaluation_date"), "protocol": protocol,
                "source_preferred": bool(score.get("source_preferred") or score.get("lineage", {}).get("source_chart_default_selected")),
            }
            observations.append({"observation_id": card["id"] + ":" + model["id"], "benchmark_id": card["id"],
                                 "benchmark_version": card["version"], "metric_id": card["metric"]["name"], "model_config_id": model["id"],
                                 "source_model_name": score.get("source_model_name") or model.get("source_display_name") or score.get("source_display_name") or model["name"], "score_raw": score["value"], "score_unit": card["metric"]["unit"],
                                 "higher_is_better": card["metric"]["higher_is_better"], "split": protocol.get("split", "undisclosed"),
                                 "harness": protocol["harness"], "tool_access": protocol.get("tool_access", "undisclosed"),
                                 "evaluation_budget": protocol.get("budget", "undisclosed"), "evaluation_date": score.get("evaluation_date") or "undisclosed",
                                 "source_url": source["url"], "retrieved_at": source["retrieved_at"],
                                 "source_sha256": source.get("source_sha256", ""),
                                 "metric_normalization": json.dumps(benchmark["metric_normalization"], sort_keys=True),
                                 "metric_bounds": json.dumps(benchmark["metric_bounds"], sort_keys=True),
                                 "retrieved_bytes": source.get("retrieved_bytes", ""), "notes": card["description"]})
        benchmarks.append(benchmark)
    models, aliases, model_groups, default_ids, identity_conflicts, medium_ids = compile_configurations(models, benchmarks, cohort["models"])
    minimum_coverage = policy.get("minimum_default_model_coverage", 0)
    if _admitted_ids is None and minimum_coverage:
        coverage_by_id = {b["id"]: sum(mid in b["scores"] for mid in default_ids) for b in benchmarks}
        admitted_ids = {bid for bid, count in coverage_by_id.items() if count >= minimum_coverage}
        excluded = [{"card_id": card["id"], "family_id": card["family_id"], "card_path": f"data/benchmarks/{card['id']}.json",
                     "exact_default_model_coverage": coverage_by_id.get(card["id"], 0),
                     "status": card["status"], "source_urls": sorted({source["url"] for source in card["sources"]})}
                    for card in all_cards if card["id"] not in admitted_ids]
        admission = {"minimum_default_model_coverage": minimum_coverage, "default_model_count": len(default_ids),
                     "inventory_cards_checked": len(all_cards), "admitted_cards": len(admitted_ids),
                     "excluded_cards": len(excluded), "excluded": excluded,
                     "policy": "Coverage is measured after exact-release projection and identity-conflict quarantine, before ranking or weight optimization."}
        if excluded:
            return build_catalog(root, _admitted_ids=admitted_ids, _admission=admission)
        _admission = admission
    if _admission is not None:
        (root / "data/reports/admission.json").write_text(json.dumps(_admission, indent=2) + "\n")
    for observation in observations:
        observation["source_model_config_id"] = observation["model_config_id"]
        observation["model_config_id"] = aliases[observation["model_config_id"]]
    source_cards_digest = hashlib.sha256(json.dumps(cards, sort_keys=True).encode()).hexdigest()
    digest = hashlib.sha256(json.dumps({"cards": cards, "model_policy": "source-published-settings-v4", "default_ids": default_ids, "collection_policy": policy, "benchmark_tags": tag_spec}, sort_keys=True).encode()).hexdigest()
    benchmarks.sort(key=lambda b: (b["maintenance_status"] != "archived", b["recent_activity"], b["activity_date"] or "", len(b["scores"])), reverse=True)
    catalog = {"id": "repository-cards-" + digest[:12], "source_url": "https://github.com/yuema137/ArbitraryAnalysis/tree/main/data/benchmarks",
               "source_cards_sha256": source_cards_digest, "model_policy_version": "source-published-settings-v4",
               "collection_policy": policy, "benchmark_tags": tag_spec["tags"],
               "source_release_date": cohort["source_release_date"], "retrieved_at": max(timestamps), "source_sha256": digest,
               "notice": "Built only from collected repository cards. Missing scores stay missing. Index weights may be program-selected or user-defined.",
               "models": list(models.values()), "model_groups": model_groups, "default_model_ids": default_ids,
               "medium_comparison_model_ids": medium_ids,
               "fixed_effort_comparison_model_ids": [models[mid]["reference_configuration_id"] for mid in default_ids],
               "default_policy": "Exact model releases with source-published settings, including varying effort and evaluator protocols. Measurement selection is fixed and score-independent; every selected measurement retains provenance.",
               "benchmarks": benchmarks, "observation_count": len(observations),
               "family_count": len({b["family_id"] for b in benchmarks}), "as_of_date": as_of.isoformat(),
               "recent_activity_family_count": len({b["family_id"] for b in benchmarks if b["recent_activity"]}),
               "normalization": "Per card: documented bounded minmax, source-implied Elo probability against a fixed reference (not empirical win rate), or fixed logistic declared utility (not probability). Explicit parameters are fixed before optimization, never fitted to observed ranges. Invert for lower-is-better. Raw scores and transform provenance are retained. Composite = 100*sum(weight*normalized_fraction)."}
    (root / "data/catalog.json").write_text(json.dumps(catalog, indent=2) + "\n")
    write_csv(root / "data/benchmarks.csv", list(registry[0]) if registry else ["benchmark_id"], registry)
    write_csv(root / "data/scores.csv", list(observations[0]) if observations else ["observation_id"], observations)
    model_rows = [{"model_config_id": m["id"], "provider": m["provider"], "model_name": m["name"], "reasoning_effort": m["effort"],
                   "effective_reasoning_effort": m.get("effective_effort", m["effort"]),
                   "measurement_configuration_id": m.get("measurement_configuration_id", ""),
                   "effort_mapping_source": m.get("effort_mapping_source", ""),
                   "source_configuration_ids": "|".join(m["source_configuration_ids"]),
                   "mapping_status": ("source_settings_view" if m.get("effort") == "source-reported" else "documented_effort_alias" if m.get("measurement_configuration_id") else
                                      "requested_unmeasured" if m.get("requested_configuration") else "exact_card_identity")} for m in models.values()]
    write_csv(root / "data/models.csv", list(model_rows[0]), model_rows)
    report = {"cards": len(cards), "collected_cards": len(benchmarks), "benchmark_families": catalog["family_count"],
              "model_configurations": len(models), "observations": len(observations),
              "complete_base_cohort_cards": sum(all(aliases[m["id"]] in b["scores"] for m in cohort["models"]) for b in benchmarks),
              "default_model_count": len(default_ids),
              "complete_default_benchmark_families": len({b["family_id"] for b in benchmarks if all(mid in b["scores"] for mid in default_ids)}),
              "published_setting_score_cells": sum(mid in b["scores"] for b in benchmarks for mid in default_ids),
              "complete_default_cards": sum(all(mid in b["scores"] for mid in default_ids) for b in benchmarks),
              "complete_medium_comparison_cards": sum(all(mid in b["scores"] for mid in medium_ids) for b in benchmarks),
              "usable_normalized_score_cells": sum(len(b["scores"]) for b in benchmarks),
              "within_card_identity_conflicts": len(identity_conflicts),
              "missing_scores_imputed": 0, "catalog_sha256": digest}
    report.update({"minimum_default_model_coverage": minimum_coverage,
                   "partial_default_benchmark_families": len({b["family_id"] for b in benchmarks if 5 <= sum(mid in b["scores"] for mid in default_ids) < len(default_ids)} - {b["family_id"] for b in benchmarks if all(mid in b["scores"] for mid in default_ids)}),
                   "as_of_date": as_of.isoformat(), "activity_cutoff": cutoff.isoformat(),
                   "families_with_recent_dated_activity": catalog["recent_activity_family_count"],
                   "archived_cards": sum(b["maintenance_status"] == "archived" for b in benchmarks),
                   "activity_note": "Recent explicit evaluation/publication evidence only; collection time and model-release fallback dates are not activity evidence.",
                   "categories": {category: sum(b["category"] == category for b in benchmarks) for category in sorted({b["category"] for b in benchmarks})}})
    (root / "data/reports/coverage.json").write_text(json.dumps(report, indent=2) + "\n")
    (root / "data/reports/model-identity-conflicts.json").write_text(json.dumps(identity_conflicts, indent=2) + "\n")
    print(json.dumps(report))
    return catalog


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Validate cards without rewriting derived files.")
    args = parser.parse_args()
    if args.check:
        cards = load_cards()
        load_benchmark_tags(ROOT, cards)
        print(f"Validated {len(cards)} benchmark cards.")
    else:
        build_catalog()
