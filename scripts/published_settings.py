"""Project published measurements onto exact releases with source-specific settings.

Selection never sees the requested ranking or optimizes over measurement records.
"""
import hashlib
import re

EFFORT_PRIORITY = {"max": 7, "xhigh": 6, "high": 5, "medium": 4, "low": 3, "minimal": 2, "undisclosed": 0}
PROVIDER_ALIASES = {"deepseekai": "deepseek", "moonshotai": "kimi", "moonshot": "kimi", "googledeepmind": "google", "deepmind": "google", "qwen": "alibaba", "metaai": "meta", "spacexai": "xai", "zhipuai": "zai", "zhipu": "zai", "mistralai": "mistral"}


def normalized(value):
    return re.sub(r"[^a-z0-9]", "", value.lower())


def release_key(model):
    name = model.get("foundation_name", model["name"])
    provider = normalized(model["provider"])
    provider = PROVIDER_ALIASES.get(provider, provider)
    # Strip only an explicit vendor namespace belonging to this provider.
    namespace, separator, remainder = name.partition("/")
    namespace_provider = PROVIDER_ALIASES.get(normalized(namespace), normalized(namespace))
    if separator and (namespace_provider == provider or (provider == "google" and normalized(namespace) == "models")):
        name = remainder
    # Source setting annotations are not releases. A bare date such as (1214)
    # or an unexplained fine-tune/quantization suffix stays part of the identity.
    match = re.search(r"\s*\(([^)]*)\)\s*$", name)
    if match and re.search(r"max|xhigh|high|medium|low|minimal|fallback|effort|thinking|reasoning|compute|context|budget|tokens|adaptive|pass@", match[1], re.I):
        name = name[:match.start()]
    key = normalized(name)
    prefixes = {
        "anthropic": ("anthropic", "claude"), "openai": ("openai", "gpt"),
        "google": ("googledeepmind", "google"), "kimi": ("moonshotai", "moonshot", "kimi"),
        "deepseek": ("deepseekai", "deepseek"),
    }
    for prefix in prefixes.get(provider, ()):
        if key.startswith(prefix):
            key = key[len(prefix):]
    return provider, key


def add_published_settings(models, groups, benchmarks, fixed_ids, additional_ids=()):
    original_models = list(models.values())
    defaults = []
    seen_releases = set()
    for reference_id in list(fixed_ids) + list(additional_ids):
        reference = models[reference_id]
        key = release_key(reference)
        if key in seen_releases:
            continue
        seen_releases.add(key)
        members = [model for model in original_models if release_key(model) == key]
        digest = hashlib.sha256("|".join((key[0], normalized(reference["foundation_name"]))).encode()).hexdigest()[:20]
        view_id, group_id = "published-" + digest, "published-group-" + digest
        models[view_id] = {
            "id": view_id, "name": reference["foundation_name"] + " (source-published settings)",
            "foundation_name": reference["foundation_name"], "provider": reference["provider"],
            "foundation_id": group_id, "effort": "source-reported", "configuration_variant": "source-reported",
            "reference_configuration_id": reference_id, "source_configuration_ids": [],
            "measurement_policy": "Source-declared primary setting where recorded; otherwise fixed published-effort priority, never highest score. Exact release required; settings and protocols retained per benchmark.",
        }
        configurations = {"source-reported": view_id}
        for member in sorted(members, key=lambda model: (EFFORT_PRIORITY.get(model["effort"], 1), model["configuration_variant"], model["id"])):
            member["source_settings_group_id"] = group_id
            configurations[member["effort"] + ":" + member["configuration_variant"]] = member["id"]
        groups.append({"id": group_id, "name": reference["foundation_name"], "provider": reference["provider"],
                       "variant": "source-reported", "configurations": configurations})
        member_ids = {model["id"] for model in members if not model.get("requested_configuration")}
        observed_ids = set()
        for benchmark in benchmarks:
            records = benchmark.get("_measurement_records", {})
            candidates = [models[mid] for mid in member_ids if mid in benchmark["scores"]]
            if not candidates:
                continue
            # Flags and setting priorities are fixed before any ranking request.
            # The numeric score deliberately does not appear in this sort key.
            candidates.sort(key=lambda model: (
                -int(any(record.get("source_preferred", False) for record in records.get(model["id"], []))),
                -EFFORT_PRIORITY.get(model["effort"], 1),
                model["configuration_variant"] != "standard", model["id"],
            ))
            selected = candidates[0]
            details = records.get(selected["id"], [])
            record = next((record for record in details if record.get("source_preferred")), details[0] if details else {})
            benchmark["scores"][view_id] = benchmark["scores"][selected["id"]]
            benchmark.setdefault("score_provenance", {})[view_id] = {
                **record, "measurement_configuration_id": selected["id"],
                "model_name": selected["name"], "effort": selected["effort"],
                "configuration_variant": selected["configuration_variant"],
                "selection_rule": "source primary flag, then fixed published effort preference; score-independent",
            }
            observed_ids.update(selected["source_configuration_ids"])
        models[view_id]["source_configuration_ids"] = sorted(observed_ids)
        if reference_id in fixed_ids:
            defaults.append(view_id)
    for benchmark in benchmarks:
        benchmark.pop("_measurement_records", None)
    return defaults
