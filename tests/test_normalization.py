"""Check declared transforms, raw-score preservation, and independently auditable exports."""
import contextlib
import copy
import csv
import hashlib
import io
import json
import math
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from benchmark_cards import build_catalog, normalize_score, validate_card
try:
    import jsonschema
except ImportError:
    jsonschema = None


class NormalizationTests(unittest.TestCase):
    def card(self, normalization=None, values=(50,), bounds=(None, None), higher=True):
        cohort = json.loads((ROOT / "data/cohorts/tracked-models.json").read_text())["models"]
        metric = {"name": "Published score", "unit": "raw points", "higher_is_better": higher,
                  "min": bounds[0], "max": bounds[1]}
        if normalization is not None:
            metric["normalization"] = copy.deepcopy(normalization)
        return {"schema_version": 1, "id": "normalization-test", "family_id": "normalization-test",
                "name": "Normalization test", "version": "fixed-test-version", "category": "Test",
                "description": "Synthetic published-score fixture with fixed transform parameters.",
                "homepage": "https://example.org/benchmark", "status": "collected", "metric": metric,
                "activity": {"date": None},
                "sources": [{"id": "original-source", "url": "https://example.org/published-scores",
                             "retrieved_at": "2026-12-19T00:00:00+00:00", "license": "unknown",
                             "source_sha256": "a" * 64, "retrieved_bytes": 123}],
                "scores": [{"model": {"id": "normalization-record-" + str(i), "name": cohort[i]["name"],
                                      "provider": cohort[i]["provider"], "reasoning_effort": cohort[i]["effort"]},
                            "value": value, "source_id": "original-source", "evaluation_date": None,
                            "protocol": {"harness": "Published harness", "budget": "Published budget"}}
                           for i, value in enumerate(values)]}

    def elo(self):
        return {"kind": "elo_reference_probability", "reference_rating": 1000, "rating_scale": 400}

    def logistic(self):
        return {"kind": "fixed_logistic", "center": 50, "scale": 25}

    def test_null_or_missing_bounds_need_valid_explicit_transform(self):
        for bounds in [(None, None), (None, 100), (0, None)]:
            with self.subTest(bounds=bounds), self.assertRaises(ValueError):
                validate_card(self.card(bounds=bounds))
        for missing in ["min", "max"]:
            card = self.card(self.logistic())
            del card["metric"][missing]
            with self.subTest(missing=missing), self.assertRaises(ValueError):
                validate_card(card)
        for invalid in [None, {}, [], True, {"kind": "observed_minmax"}]:
            card = self.card()
            card["metric"]["normalization"] = invalid
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                validate_card(card)

    def test_transform_parameters_must_be_finite_and_scales_positive(self):
        for spec, keys in [(self.elo(), ("reference_rating", "rating_scale")),
                           (self.logistic(), ("center", "scale"))]:
            for key in keys:
                for value in [None, True, "50", float("nan"), float("inf"), -float("inf"), 10 ** 1000]:
                    changed = {**spec, key: value}
                    with self.subTest(kind=spec["kind"], key=key, value=str(value)[:30]), self.assertRaises(ValueError):
                        validate_card(self.card(changed))
            for scale in [0, -1]:
                with self.subTest(kind=spec["kind"], scale=scale), self.assertRaises(ValueError):
                    validate_card(self.card({**spec, keys[1]: scale}))
            for key in keys:
                changed = dict(spec)
                del changed[key]
                with self.subTest(missing=key), self.assertRaises(ValueError):
                    validate_card(self.card(changed))

    def test_parameters_cannot_request_observed_range_fitting(self):
        for extra in [{"fit": "observed_scores"}, {"observed_min": -10}, {"observed_max": 100}]:
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                validate_card(self.card({**self.logistic(), **extra}))

    def test_known_elo_reference_probabilities(self):
        metric = self.card(self.elo())["metric"]
        for rating, expected in [(1000, .5), (1400, 10 / 11), (600, 1 / 11)]:
            with self.subTest(rating=rating):
                self.assertAlmostEqual(normalize_score(rating, metric), expected, places=14)

    def test_fixed_logistic_is_a_declared_utility(self):
        metric = self.card(self.logistic())["metric"]
        self.assertEqual(normalize_score(50, metric), .5)
        self.assertAlmostEqual(normalize_score(75, metric), 1 / (1 + math.exp(-1)))
        self.assertAlmostEqual(normalize_score(-10, metric), 1 / (1 + math.exp(2.4)))
        original = copy.deepcopy(metric)
        first = normalize_score(75, metric)
        normalize_score(-1e308, metric)
        normalize_score(1e308, metric)
        self.assertEqual(normalize_score(75, metric), first)
        self.assertEqual(metric, original, "New observed extremes must never refit card constants")

    def test_extremes_are_symmetric_and_overflow_safe(self):
        for spec, center in [(self.elo(), 1000), (self.logistic(), 50)]:
            metric = self.card(spec)["metric"]
            for offset in [1, 400, 100000, 1e308]:
                positive = normalize_score(center + offset, metric)
                negative = normalize_score(center - offset, metric)
                self.assertTrue(math.isfinite(positive) and math.isfinite(negative))
                self.assertTrue(0 <= positive <= 1 and 0 <= negative <= 1)
                self.assertAlmostEqual(positive + negative, 1, places=14)
            center_key = "reference_rating" if spec["kind"] == "elo_reference_probability" else "center"
            scale_key = "rating_scale" if spec["kind"] == "elo_reference_probability" else "scale"
            extreme = self.card({**spec, center_key: -1e308, scale_key: 1e-308})["metric"]
            self.assertEqual(normalize_score(1e308, extreme), 1)

    def test_negative_grades_require_no_false_lower_bound(self):
        validate_card(self.card(self.logistic(), values=(-1000, 0, 100), bounds=(None, 100)))
        for spec, bounds in [(None, (0, 100)), (self.logistic(), (0, 100))]:
            with self.subTest(spec=spec), self.assertRaises(ValueError):
                validate_card(self.card(spec, values=(-10,), bounds=bounds))
        for raw in [True, None, float("nan"), float("inf"), -float("inf")]:
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                validate_card(self.card(self.logistic(), values=(raw,)))
        with self.assertRaises(ValueError):
            validate_card(self.card(self.logistic(), values=(101,), bounds=(None, 100)))

    def test_lower_is_better_inverts_each_transform(self):
        for spec, bounds, value in [(None, (0, 100), 20), (self.elo(), (None, None), 1400),
                                    (self.logistic(), (None, 100), -10)]:
            higher = self.card(spec, bounds=bounds)["metric"]
            lower = {**higher, "higher_is_better": False}
            with self.subTest(spec=spec):
                self.assertAlmostEqual(normalize_score(value, lower), 1 - normalize_score(value, higher))

    def test_ordinary_bounded_cards_keep_strict_validation(self):
        card = self.card(values=(20,), bounds=(0, 100))
        validate_card(card)
        self.assertEqual(normalize_score(20, card["metric"]), .2)
        for bounds in [(0, 0), (100, 0), (True, 100), (0, float("inf")), (float("nan"), 100)]:
            with self.subTest(bounds=bounds), self.assertRaises(ValueError):
                validate_card(self.card(values=(20,), bounds=bounds))
        for bounds in [(0, 0), (0, float("inf")), (False, None)]:
            with self.subTest(explicit_bounds=bounds), self.assertRaises(ValueError):
                validate_card(self.card(self.logistic(), bounds=bounds))
        with self.assertRaises(ValueError):
            validate_card(self.card(values=(101,), bounds=(0, 100)))

    def test_catalog_csv_and_source_views_preserve_raw_grade_and_transform(self):
        card = self.card(self.logistic(), values=(-10,), bounds=(None, 100), higher=False)
        original = copy.deepcopy(card)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for child in ["benchmarks", "cohorts", "reports"]:
                (root / "data" / child).mkdir(parents=True)
            (root / "data/cohorts/tracked-models.json").write_text((ROOT / "data/cohorts/tracked-models.json").read_text())
            (root / "data/benchmarks/normalization-test.json").write_text(json.dumps(card))
            fixture_families = {json.loads(path.read_text())["family_id"] for path in (root / "data/benchmarks").glob("*.json")}
            (root / "data/benchmark-tags.json").write_text(json.dumps({"schema_version": 1,
                "tags": [{"id": "test", "label": "Test", "description": "Synthetic fixture", "dimension": "content"}],
                "families": {family: ["test"] for family in fixture_families}}))
            with contextlib.redirect_stdout(io.StringIO()):
                result = build_catalog(root)
            benchmark = result["benchmarks"][0]
            expected = 1 - 1 / (1 + math.exp(2.4))
            self.assertTrue(all(abs(value - expected) < 1e-14 for value in benchmark["scores"].values()))
            self.assertEqual(benchmark["metric_bounds"], {"min": None, "max": 100})
            self.assertEqual(benchmark["metric_normalization"]["center"], 50)
            self.assertFalse(benchmark["raw_higher_is_better"])
            self.assertIn("declared utility", benchmark["metric_normalization"]["interpretation"])
            source = next(iter(benchmark["score_provenance"].values()))
            self.assertEqual(source["raw_value"], -10)
            self.assertEqual(source["raw_unit"], "raw points")
            self.assertEqual(source["source_sha256"], "a" * 64)
            self.assertEqual(source["retrieved_bytes"], 123)
            self.assertEqual(source["metric_normalization"], benchmark["metric_normalization"])
            with (root / "data/scores.csv").open(newline="") as handle:
                row = next(csv.DictReader(handle))
            self.assertEqual(float(row["score_raw"]), -10)
            self.assertEqual(row["source_sha256"], "a" * 64)
            self.assertEqual(json.loads(row["metric_bounds"]), benchmark["metric_bounds"])
            self.assertEqual(json.loads(row["metric_normalization"]), benchmark["metric_normalization"])
            self.assertEqual(result["model_policy_version"], "source-published-settings-v4")
            self.assertEqual(result["source_cards_sha256"], hashlib.sha256(json.dumps([card], sort_keys=True).encode()).hexdigest())
            self.assertIn("not empirical win rate", result["normalization"])
            self.assertIn("not probability", result["normalization"])
        self.assertEqual(card, original)

    @unittest.skipIf(jsonschema is None, "jsonschema is optional; runtime validation is always tested")
    def test_schema_requires_explicit_transform_for_nullable_bounds(self):
        schema = json.loads((ROOT / "schemas/benchmark-card.schema.json").read_text())
        for card in [self.card(self.logistic(), values=(-10,)), self.card(self.elo(), values=(1400,)),
                     self.card(values=(50,), bounds=(0, 100))]:
            jsonschema.Draft202012Validator(schema).validate(card)
        invalid = [self.card(), self.card({"kind": "fixed_logistic", "center": 50, "scale": 0}),
                   self.card({"kind": "fixed_logistic", "center": 50}),
                   self.card({**self.elo(), "fit": "observed_scores"})]
        for card in invalid:
            with self.subTest(metric=card["metric"]), self.assertRaises(jsonschema.ValidationError):
                jsonschema.Draft202012Validator(schema).validate(card)


if __name__ == "__main__":
    unittest.main()
