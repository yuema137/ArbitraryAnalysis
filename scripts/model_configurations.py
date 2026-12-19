"""Unify exact published model identities and expose effort-editable model groups."""

import hashlib
import re
from collections import defaultdict
from published_settings import add_published_settings


PROVIDER_ALIASES = {"googledeepmind": "google", "moonshotai": "kimi", "moonshot": "kimi", "qwen": "alibaba", "spacexai": "xai", "metaai": "meta"}
EFFORTS = ("minimal", "low", "medium", "high", "xhigh", "max", "undisclosed")
MEDIUM_MAPPINGS = {
    "deepseekv41flash1214": "https://api-docs.deepseek.com/guides/thinking_mode/",
    "kimik31pro": "https://www.kimi.com/en/help/kimi-code/models",
    "qwen4max": "https://www.alibabacloud.com/help/en/model-studio/qwen-api-via-openai-chat-completions/",
}


def normalized(value):
    return re.sub(r"[^a-z0-9]", "", value.lower())


def identity(model):
    effort = model["effort"].lower()
    name = model["name"].strip()
    fallback = "fallback" in name.lower()
    default_fallback = bool(re.search(r"default[ _-]*fallback", name, re.I))
    # Strip only an explicitly labelled effort suffix, retaining checkpoint names.
    name = re.sub(r"\s*\((?:minimal|low|medium|high|xhigh|max|none)(?:\s*,\s*default fallback)?\)\s*$", "", name, flags=re.I)
    if effort != "undisclosed":
        name = re.sub(r"[ _-]+" + re.escape(effort) + r"$", "", name, flags=re.I)
    provider = normalized(model["provider"])
    provider = PROVIDER_ALIASES.get(provider, provider)
    group = (provider, normalized(name), "default-fallback" if default_fallback else "fallback-undisclosed" if fallback else "standard")
    return group, effort, name


def compile_configurations(source_models, benchmarks, base_models):
    canonical, aliases, key_to_id, groups = {}, {}, {}, {}
    base_ids = {m["id"] for m in base_models}
    for source_id, model in source_models.items():
        group_key, effort, name = identity(model)
        key = (*group_key, effort)
        if key not in key_to_id:
            config_id = source_id if source_id in base_ids else "config-" + hashlib.sha256("|".join(key).encode()).hexdigest()[:20]
            key_to_id[key] = config_id
            group_id = "model-" + hashlib.sha256("|".join(group_key).encode()).hexdigest()[:20]
            canonical[config_id] = {**model, "id": config_id, "foundation_id": group_id, "foundation_name": name,
                                    "configuration_variant": group_key[2], "source_configuration_ids": []}
            groups.setdefault(group_id, {"id": group_id, "name": name, "provider": model["provider"],
                                         "variant": group_key[2], "configurations": {}})["configurations"][effort] = config_id
        config_id = key_to_id[key]
        aliases[source_id] = config_id
        canonical[config_id]["source_configuration_ids"].append(source_id)
    conflicts = []
    for benchmark in benchmarks:
        values = defaultdict(list)
        measurement_records = defaultdict(list)
        for source_id, value in benchmark["scores"].items():
            values[aliases[source_id]].append((source_id, value))
            if source_id in benchmark.get("_source_records", {}):
                measurement_records[aliases[source_id]].append(benchmark["_source_records"][source_id])
        scores = {}
        for config_id, records in values.items():
            if any(abs(value - records[0][1]) > 1e-12 for _, value in records):
                conflicts.append({"benchmark_id": benchmark["id"], "configuration_id": config_id,
                                  "records": [{"source_id": source_id, "score": value} for source_id, value in records]})
            else:
                scores[config_id] = records[0][1]
        benchmark["scores"] = scores
        benchmark["_measurement_records"] = dict(measurement_records)
        benchmark.pop("_source_records", None)
    # Default lineup contains the eight starting releases plus the three requested labs.
    original_ids = [m["id"] for m in base_models[:8]] + ["kimi-k3-1-pro", "deepseek-v4-1-flash", "qwen4-max"]
    defaults = []
    for base_id in original_ids:
        base_model = canonical[aliases[base_id]]
        group = groups[base_model["foundation_id"]]
        if "medium" not in group["configurations"]:
            group_key, _, _ = identity(base_model)
            config_id = "config-" + hashlib.sha256("|".join((*group_key, "medium")).encode()).hexdigest()[:20]
            canonical[config_id] = {"id": config_id, "name": group["name"] + " (medium)", "provider": group["provider"],
                                    "effort": "medium", "foundation_id": group["id"], "foundation_name": group["name"],
                                    "configuration_variant": group["variant"], "source_configuration_ids": [],
                                    "requested_configuration": True}
            group["configurations"]["medium"] = config_id
        # A requested API label may be a documented alias of the native setting.
        # Retain requested/effective labels and link to the measured configuration.
        medium_id = group["configurations"]["medium"]
        mapping_source = MEDIUM_MAPPINGS.get(normalized(group["name"]))
        if mapping_source and "high" in group["configurations"] and canonical[medium_id].get("requested_configuration"):
            measured_id = group["configurations"]["high"]
            canonical[medium_id].update({"effective_effort": "high", "measurement_configuration_id": measured_id,
                                         "effort_mapping_source": mapping_source,
                                         "effort_mapping_scope": "Provider-documented medium-to-high compatibility mapping"})
            for benchmark in benchmarks:
                if measured_id not in benchmark["scores"]:
                    continue
                if normalized(group["name"]) == "kimik31pro" and "kimi" not in benchmark["protocol"].lower():
                    continue
                benchmark["scores"][medium_id] = benchmark["scores"][measured_id]
        defaults.append(group["configurations"]["medium"])
    for group in groups.values():
        group["configurations"] = dict(sorted(group["configurations"].items(), key=lambda pair: EFFORTS.index(pair[0]) if pair[0] in EFFORTS else 99))
    medium_comparison = defaults
    common_defaults = []
    # Keep at most the two commonly measured flagship releases from each lab.
    excluded_defaults = {"claude-sonnet-5-5", "gemini-4-hydrogen", "qwen4-max"}
    for base_id in original_ids:
        if base_id in excluded_defaults:
            continue
        base_model = canonical[aliases[base_id]]
        source_group = groups[base_model["foundation_id"]]
        wanted_effort = {"kimi-k3-1-pro": "max", "qwen4-max": "xhigh"}.get(base_id, base_model["effort"])
        candidates = [group for group in groups.values() if normalized(group["name"]) == normalized(source_group["name"])
                      and normalized(group["provider"]) == normalized(source_group["provider"]) and wanted_effort in group["configurations"]]
        # Use the documented published Anthropic protocol consistently across the
        # lineup rather than mix plain and Default Fallback result columns.
        if normalized(base_model["provider"]) == "anthropic":
            candidates.sort(key=lambda group: group["variant"] == "default-fallback", reverse=True)
        else:
            candidates.sort(key=lambda group: group["variant"] == "standard", reverse=True)
        common_defaults.append(candidates[0]["configurations"][wanted_effort] if candidates else base_model["id"])
    model_groups = list(groups.values())
    # Additional tracked releases support source-published comparisons in the
    # model picker without changing the eight-model default coverage target.
    additional_ids = [aliases[model["id"]] for model in base_models if model["id"] in aliases]
    published_defaults = add_published_settings(canonical, model_groups, benchmarks, common_defaults, additional_ids)
    return canonical, aliases, model_groups, published_defaults, conflicts, medium_comparison
