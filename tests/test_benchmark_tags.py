"""Curated tags must cover families without altering empirical source records."""
import copy
import hashlib
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from benchmark_cards import benchmark_tags_for_card, load_benchmark_tags, load_cards, validate_benchmark_tags
try:
    import jsonschema
except ImportError:
    jsonschema = None


class BenchmarkTagTests(unittest.TestCase):
    def setUp(self):
        self.cards = load_cards(ROOT)
        self.spec = load_benchmark_tags(ROOT, self.cards)
        self.families = {card["family_id"] for card in self.cards}
        self.card_ids = {card["id"] for card in self.cards}

    def test_every_retained_family_has_explicit_known_tags(self):
        self.assertEqual(set(self.spec["families"]), self.families)
        self.assertLessEqual(len(self.spec["tags"]), 25)
        self.assertGreater(sum(len(tags) > 1 for tags in self.spec["families"].values()), 1)
        self.assertEqual(self.spec["families"]["frontierphysics"], ["science", "research"])
        self.assertNotIn("office-work", self.spec["families"]["humanitys-last-exam"])
        self.assertNotIn("tool-use", {tag["id"] for tag in self.spec["tags"]})
        self.assertNotIn("agents", {tag["id"] for tag in self.spec["tags"]})

    def test_invalid_assignments_fail_instead_of_silently_disappearing(self):
        family = next(iter(self.families))
        for assigned in ([], ["unknown-tag"], ["coding", "coding"], "coding", [None]):
            with self.subTest(assigned=assigned), self.assertRaises(ValueError):
                spec = copy.deepcopy(self.spec)
                spec["families"][family] = assigned
                validate_benchmark_tags(spec, self.families, self.card_ids)
        spec = copy.deepcopy(self.spec)
        del spec["families"][family]
        with self.assertRaisesRegex(ValueError, "Every benchmark family"):
            validate_benchmark_tags(spec, self.families, self.card_ids)

    def test_invalid_or_duplicate_descriptors_fail(self):
        for field, value in (("id", "Invalid ID"), ("label", " "), ("description", ""),
                             ("dimension", "unknown"), ("dimension", None)):
            spec = copy.deepcopy(self.spec)
            spec["tags"][0][field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                validate_benchmark_tags(spec, self.families, self.card_ids)
        spec = copy.deepcopy(self.spec)
        spec["tags"].append(spec["tags"][0])
        with self.assertRaisesRegex(ValueError, "Duplicate tag id"):
            validate_benchmark_tags(spec, self.families, self.card_ids)

    def test_dimensions_group_content_and_methods_without_reassigning_families(self):
        dimensions = {tag["id"]: tag["dimension"] for tag in self.spec["tags"]}
        self.assertEqual(set(dimensions.values()), {"content", "method"})
        self.assertEqual(dimensions["coding"], "content")
        self.assertEqual(dimensions["finance"], "content")
        self.assertEqual(dimensions["reasoning"], "method")
        self.assertEqual(dimensions["computer-use"], "method")
        self.assertEqual(dimensions["human-preference"], "method")
        for tags in self.spec["families"].values():
            self.assertTrue(all(tag in dimensions for tag in tags))

    def test_protocol_and_domain_overrides_do_not_leak_between_cards(self):
        tags = {card["id"]: benchmark_tags_for_card(card, self.spec) for card in self.cards}
        # A family's cards can differ: only the browser card of LiveBench 2 uses a computer.
        self.assertIn("computer-use", tags["livebench-2-browser-20261216"])
        self.assertNotIn("computer-use", tags["livebench-2-coding-20261216"])
        self.assertNotIn("office-work", tags["livebench-2-browser-20261216"])
        self.assertEqual(tags["round8-almanac-dayjob-finance-native"], ["finance", "office-work"])
        for card in self.cards:
            if card["family_id"] == "dayjob":
                self.assertIn("finance", tags[card["id"]])
                self.assertNotIn("legal", tags[card["id"]])
        self.assertEqual(tags["livebench-2-reasoning-20261216"], ["reasoning"])
        self.assertEqual(tags["livebench-2-data-analysis-20261216"], ["data-analysis"])
        self.assertEqual(tags["livebench-2-coding-20261216"], ["coding", "software-engineering"])
        self.assertNotIn("coding", tags["livebench-2-research-20261216"])
        self.assertNotIn("research", tags["livebench-2-coding-20261216"])

    def test_all_multicard_families_have_explicit_reviewed_card_assignments(self):
        from collections import Counter
        counts = Counter(card["family_id"] for card in self.cards)
        for card in self.cards:
            if counts[card["family_id"]] > 1:
                self.assertIn(card["id"], self.spec["cards"])

    def test_unknown_or_invalid_card_overrides_fail(self):
        spec = copy.deepcopy(self.spec)
        spec["cards"]["nonexistent-card"] = ["coding"]
        with self.assertRaisesRegex(ValueError, "Unknown tag override card ids"):
            validate_benchmark_tags(spec, self.families, self.card_ids)
        identity = next(iter(self.spec["cards"]))
        for assigned in ([], ["unknown-tag"], ["coding", "coding"], "coding", [None]):
            with self.subTest(assigned=assigned), self.assertRaises(ValueError):
                spec = copy.deepcopy(self.spec)
                spec["cards"][identity] = assigned
                validate_benchmark_tags(spec, self.families, self.card_ids)

    def test_card_without_override_uses_family_defaults(self):
        card = next(card for card in self.cards if card["id"] not in self.spec["cards"])
        self.assertEqual(benchmark_tags_for_card(card, self.spec), self.spec["families"][card["family_id"]])
        resolved = benchmark_tags_for_card(card, self.spec)
        resolved.append("test-mutation")
        self.assertNotIn("test-mutation", self.spec["families"][card["family_id"]])

    def test_tag_loading_preserves_source_cards_and_hash(self):
        before = json.dumps(self.cards, sort_keys=True)
        before_hash = hashlib.sha256(before.encode()).hexdigest()
        load_benchmark_tags(ROOT, self.cards)
        after = json.dumps(self.cards, sort_keys=True)
        self.assertEqual(before, after)
        self.assertEqual(before_hash, hashlib.sha256(after.encode()).hexdigest())

    @unittest.skipIf(jsonschema is None, "jsonschema is optional")
    def test_registry_matches_its_json_schema(self):
        schema = json.loads((ROOT / "schemas/benchmark-tags.schema.json").read_text())
        jsonschema.validate(self.spec, schema)


if __name__ == "__main__":
    unittest.main()
