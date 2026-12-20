import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from benchmark_cards import build_catalog, paper_url, public_url, validate_card
from model_configurations import compile_configurations


class CardValidationTests(unittest.TestCase):
    def setUp(self):
        self.card = json.loads((ROOT / "data/benchmarks/backofficebench-v1-0-1-working-day-pass.json").read_text())

    def test_real_source_card(self):
        self.assertGreaterEqual(len(validate_card(self.card)["scores"]), 8)

    def test_missing_unknown_and_invalid_scores_are_rejected(self):
        for value in [None, True, float("nan"), float("inf"), -0.1, 1.1]:
            with self.subTest(value=value):
                card = copy.deepcopy(self.card)
                card["scores"][0]["value"] = value
                with self.assertRaises(ValueError):
                    validate_card(card)

    def test_untraceable_source_is_rejected(self):
        self.card["scores"][0]["source_id"] = "unrecorded-source"
        with self.assertRaises(ValueError):
            validate_card(self.card)

    def test_homepage_must_be_a_readable_page(self):
        for url in ["https://raw.githubusercontent.com/o/r/main/results.json", "https://site.test/data/board.csv",
                    "https://site.test/assets/leaderboard-data.js?v=2", "https://site.test/api/v1/leaderboard",
                    "https://site.test/_next/static/chunks/page.js", "https://huggingface.co/datasets/o/d/resolve/main/x.json"]:
            with self.subTest(url=url):
                card = copy.deepcopy(self.card)
                card["homepage"] = url
                with self.assertRaisesRegex(ValueError, "page people can read"):
                    validate_card(card)
        for url in ["https://site.test/", "https://github.com/o/r", "https://huggingface.co/datasets/o/d", "https://epoch.ai/benchmarks/x"]:
            card = copy.deepcopy(self.card)
            card["homepage"] = url
            validate_card(card)

    def test_public_link_prefers_the_paper(self):
        card = copy.deepcopy(self.card)
        card["homepage"] = "https://bench.test/"
        card["sources"] = [{"url": "https://raw.githubusercontent.com/o/r/main/x.json"}]
        self.assertIsNone(paper_url(card))
        self.assertEqual(public_url(card), "https://bench.test/", "no paper: the benchmark's site")
        card["sources"].append({"url": "https://arxiv.org/html/2612.27214v1"})
        self.assertEqual(public_url(card), "https://arxiv.org/abs/2612.27214v1", "an arXiv source links its abstract page")
        card["paper"] = "https://openreview.net/forum?id=abc"
        self.assertEqual(public_url(card), "https://openreview.net/forum?id=abc", "an explicit paper wins")
        card["paper"] = "https://bench.test/paper.pdf"
        with self.assertRaisesRegex(ValueError, "paper must be"):
            validate_card({**self.card, "paper": card["paper"]})

    def test_every_collected_card_links_a_readable_page(self):
        import re
        raw = re.compile(r"raw\.githubusercontent|\.(json|jsonl|csv|js)(\?|#|$)|/api/|/_next/static/|/resolve/")
        catalog = json.loads((ROOT / "data/catalog.json").read_text()) if (ROOT / "data/catalog.json").exists() else None
        if catalog is None:
            self.skipTest("catalog not built")
        for benchmark in catalog["benchmarks"]:
            self.assertTrue(benchmark["public_url"].startswith("https://") or benchmark["public_url"].startswith("http://"), benchmark["id"])
            self.assertIsNone(raw.search(benchmark["public_url"]), f'{benchmark["id"]}: {benchmark["public_url"]}')

    def test_duplicate_configuration_is_rejected(self):
        self.card["scores"].append(copy.deepcopy(self.card["scores"][0]))
        with self.assertRaises(ValueError):
            validate_card(self.card)

    def test_card_is_discovered_and_lower_is_better_is_normalized(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for child in ("benchmarks", "cohorts", "reports"):
                (root / "data" / child).mkdir(parents=True)
            cohort = json.loads((ROOT / "data/cohorts/tracked-models.json").read_text())
            (root / "data/cohorts/tracked-models.json").write_text(json.dumps(cohort))
            card = copy.deepcopy(self.card)
            card["id"] = "test-cost"; card["family_id"] = "test-cost"
            card["metric"].update({"name": "cost", "unit": "USD", "min": 0, "max": 10, "higher_is_better": False})
            card["scores"] = card["scores"][:1]
            card["scores"][0]["value"] = 2
            (root / "data/benchmarks/test-cost.json").write_text(json.dumps(card))
            fixture_families = {json.loads(path.read_text())["family_id"] for path in (root / "data/benchmarks").glob("*.json")}
            (root / "data/benchmark-tags.json").write_text(json.dumps({"schema_version": 1,
                "tags": [{"id": "test", "label": "Test", "description": "Synthetic fixture", "dimension": "content"}],
                "families": {family: ["test"] for family in fixture_families}}))
            result = build_catalog(root)
            self.assertEqual(result["benchmarks"][0]["tags"], ["test"])
            self.assertEqual(result["benchmark_tags"], [{"id": "test", "label": "Test", "description": "Synthetic fixture", "dimension": "content"}])
            self.assertEqual(len(result["benchmarks"]), 1)
            self.assertEqual(len(result["benchmarks"][0]["scores"]), 2)
            self.assertAlmostEqual(next(iter(result["benchmarks"][0]["scores"].values())), .8)
            self.assertEqual(result["observation_count"], 1)
            # An ambiguous alias must not silently merge with the base cohort.
            card["scores"][0]["model"].update({"id": cohort["models"][0]["id"], "name": cohort["models"][0]["name"], "provider": cohort["models"][0]["provider"], "reasoning_effort": "different-effort"})
            (root / "data/benchmarks/test-cost.json").write_text(json.dumps(card))
            with self.assertRaises(ValueError):
                build_catalog(root)

    def test_admission_counts_exact_releases_and_retains_only_four_or_more(self):
        from published_settings import release_key
        catalog = json.loads((ROOT / "data/catalog.json").read_text())
        by_id = {model["id"]: model for model in catalog["models"]}
        wanted = [release_key(by_id[mid]) for mid in catalog["default_model_ids"]]
        scores = [next(copy.deepcopy(score) for score in self.card["scores"] if release_key(score["model"]) == key) for key in wanted]
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for child in ("benchmarks", "cohorts", "reports"):
                (root / "data" / child).mkdir(parents=True)
            (root / "data/cohorts/tracked-models.json").write_text((ROOT / "data/cohorts/tracked-models.json").read_text())
            (root / "data/collection-policy.json").write_text(json.dumps({"minimum_default_model_coverage": 4}))
            for count in (3, 4, 8):
                card = copy.deepcopy(self.card)
                card["id"] = card["family_id"] = "coverage-" + str(count)
                card["scores"] = scores[:count]
                (root / "data/benchmarks" / (card["id"] + ".json")).write_text(json.dumps(card))
            fixture_families = {json.loads(path.read_text())["family_id"] for path in (root / "data/benchmarks").glob("*.json")}
            (root / "data/benchmark-tags.json").write_text(json.dumps({"schema_version": 1,
                "tags": [{"id": "test", "label": "Test", "description": "Synthetic fixture", "dimension": "content"}],
                "families": {family: ["test"] for family in fixture_families}}))
            result = build_catalog(root)
            self.assertEqual({card["id"] for card in result["benchmarks"]}, {"coverage-4", "coverage-8"})
            self.assertEqual(result["observation_count"], 12)
            self.assertEqual(sorted(sum(mid in card["scores"] for mid in result["default_model_ids"]) for card in result["benchmarks"]), [4, 8])
            admission = json.loads((root / "data/reports/admission.json").read_text())
            self.assertEqual(admission["excluded_cards"], 1)
            self.assertEqual(admission["excluded"][0]["exact_default_model_coverage"], 3)
            # Filtering is a catalog operation; published source cards are not rewritten.
            self.assertEqual(json.loads((root / "data/benchmarks/coverage-3.json").read_text())["scores"], scores[:3])

    def test_published_defaults_and_exact_identity_conflicts(self):
        cohort = json.loads((ROOT / "data/cohorts/tracked-models.json").read_text())["models"]
        source = {model["id"]: dict(model) for model in cohort}
        first = cohort[0]
        source["reviewed-alias"] = {**first, "id": "reviewed-alias"}
        benchmarks = [{"id": "conflict", "scores": {first["id"]: .7, "reviewed-alias": .8}, "protocol": "Test"},
                      {"id": "agreement", "scores": {first["id"]: .7, "reviewed-alias": .7}, "protocol": "Test"}]
        models, aliases, groups, defaults, conflicts, medium = compile_configurations(source, benchmarks, cohort)
        self.assertEqual(aliases[first["id"]], aliases["reviewed-alias"])
        self.assertEqual(benchmarks[0]["scores"], {})
        self.assertEqual(len(benchmarks[1]["scores"]), 2)
        self.assertEqual(len(conflicts), 1)
        self.assertEqual(len(defaults), 8)
        self.assertEqual(len(medium), 11)
        self.assertTrue(all(models[mid]["effort"] == "medium" for mid in medium))

        # Check the published repository preset, including requested checkpoints.
        catalog = json.loads((ROOT / "data/catalog.json").read_text())
        recorded = {model["id"]: model for model in catalog["models"]}
        self.assertTrue(all(recorded[mid]["effort"] == "source-reported" for mid in catalog["default_model_ids"]))
        chosen = {recorded[mid]["foundation_name"]: recorded[mid]["effort"] for mid in catalog["fixed_effort_comparison_model_ids"]}
        self.assertEqual(chosen["DeepSeek V4.1 Flash 1214"], "max")
        self.assertEqual(chosen["Kimi K3.1 Pro"], "max")
        self.assertNotIn("Qwen4 Max", chosen)
        self.assertNotIn("Claude Sonnet 5.5", chosen)
        self.assertNotIn("Gemini 4 Hydrogen", chosen)
        from collections import Counter
        self.assertTrue(all(count <= 2 for count in Counter(recorded[mid]["provider"] for mid in catalog["default_model_ids"]).values()))
        self.assertTrue(any(all(mid in card["scores"] for mid in catalog["default_model_ids"]) for card in catalog["benchmarks"]))

if __name__ == "__main__":
    unittest.main()
