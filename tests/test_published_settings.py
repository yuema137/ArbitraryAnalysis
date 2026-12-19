import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from published_settings import add_published_settings, release_key


class PublishedSettingsTests(unittest.TestCase):
    def model(self, model_id, name, effort, variant='standard'):
        return {'id': model_id, 'name': name, 'foundation_name': name, 'provider': 'Test', 'effort': effort,
                'configuration_variant': variant, 'source_configuration_ids': [model_id]}

    def test_choice_is_fixed_by_settings_not_favorable_score(self):
        models = {m['id']: m for m in [self.model('max', 'Model 1214', 'max'), self.model('low', 'Model 1214', 'low')]}
        card = {'scores': {'max': .2, 'low': .9}, '_measurement_records': {'max': [{'source_url': 'https://example.org/max'}]}}
        default = add_published_settings(models, [], [card], ['max'])[0]
        self.assertEqual(card['scores'][default], .2)
        self.assertEqual(card['score_provenance'][default]['measurement_configuration_id'], 'max')
        self.assertEqual(card['score_provenance'][default]['source_url'], 'https://example.org/max')

    def test_additional_release_uses_source_settings_without_becoming_default(self):
        models = {m['id']: m for m in [self.model('base', 'Base', 'max'),
                  self.model('extra-high', 'Extra', 'high'), self.model('extra-low', 'Extra', 'low')]}
        cards = [{'scores': {'base': .5, 'extra-high': .2, 'extra-low': .9}},
                 {'scores': {'base': .4, 'extra-low': .3}}]
        groups = []
        defaults = add_published_settings(models, groups, cards, ['base'], ['extra-high'])
        self.assertEqual(len(defaults), 1)
        extra = next(model['id'] for model in models.values()
                     if model.get('effort') == 'source-reported' and model['foundation_name'] == 'Extra')
        self.assertNotIn(extra, defaults)
        self.assertEqual(cards[0]['scores'][extra], .2)
        self.assertEqual(cards[1]['scores'][extra], .3)
        self.assertEqual(cards[1]['score_provenance'][extra]['effort'], 'low')

    def test_explicit_source_primary_has_priority_over_effort(self):
        models = {m['id']: m for m in [self.model('max', 'Model 1214', 'max'), self.model('high', 'Model 1214', 'high')]}
        card = {'scores': {'max': .9, 'high': .1}, '_measurement_records': {'high': [{'source_preferred': True, 'protocol': {'harness': 'Source protocol'}}]}}
        default = add_published_settings(models, [], [card], ['max'])[0]
        self.assertEqual(card['scores'][default], .1)
        self.assertEqual(card['score_provenance'][default]['effort'], 'high')

    def test_old_checkpoint_never_fills_missing_release(self):
        models = {m['id']: m for m in [self.model('new', 'Model 1214', 'max'), self.model('old', 'Model 1017', 'max')]}
        card = {'scores': {'old': .8}}
        default = add_published_settings(models, [], [card], ['new'])[0]
        self.assertNotIn(default, card['scores'])

    def test_undisclosed_setting_remains_explicit_and_no_score_is_invented(self):
        models = {m['id']: m for m in [self.model('max', 'Model 1214', 'max'), self.model('reported', 'Model 1214', 'undisclosed', 'default-fallback')]}
        card = {'scores': {'reported': .7}}
        default = add_published_settings(models, [], [card], ['max'])[0]
        self.assertEqual(card['scores'][default], .7)
        self.assertEqual(card['score_provenance'][default]['effort'], 'undisclosed')
        self.assertEqual(card['score_provenance'][default]['configuration_variant'], 'default-fallback')


class SourceNamespaceTests(unittest.TestCase):
    def test_verified_vendor_ids_match_display_names(self):
        pairs = [
            (("Claude Fable 5.2", "Anthropic"), ("anthropic/claude-fable-5-2 (compute_effort=high)", "Anthropic")),
            (("Kimi K3.1 Pro", "Kimi"), ("kimi/kimi-k3.1-pro (reasoning_effort=max)", "Moonshot AI")),
            (("GPT-6.2 Sol", "OpenAI"), ("openai/gpt-6.2-sol (reasoning_effort=max)", "OpenAI")),
            (("Gemini 4 Neon", "Google"), ("google/gemini-4-neon (reasoning_effort=high)", "Google DeepMind")),
            (("DeepSeek V4.1 Flash 1214", "DeepSeek"), ("deepseek/deepseek-v4.1-flash-1214 (reasoning_effort=max)", "DeepSeek")),
            (("GLM-5.4", "Z.ai"), ("z-ai/glm-5.4", "Zhipu AI")),
            (("Mistral 5 Flash", "Mistral"), ("mistralai/mistral-5-flash", "Mistral AI")),
        ]
        for left, right in pairs:
            with self.subTest(source=right[0]):
                self.assertEqual(release_key({"name": left[0], "provider": left[1]}), release_key({"name": right[0], "provider": right[1]}))

    def test_namespaces_do_not_erase_versions_or_unexplained_variants(self):
        base = release_key({"name": "DeepSeek V4.1 Flash 1214", "provider": "DeepSeek"})
        for name in ["deepseek/deepseek-v4.1-flash-1017", "deepseek/deepseek-v4.1-flash", "DeepSeek V4.1 Flash 1214 (INT4)"]:
            self.assertNotEqual(base, release_key({"name": name, "provider": "DeepSeek"}))

    def test_provider_branding_does_not_merge_other_glm_releases_or_variants(self):
        base = release_key({"name": "GLM-5.4", "provider": "Z.ai"})
        for name in ["GLM 5.3", "GLM 5.4 (TEE)", "GLM 5.4 Flash"]:
            self.assertNotEqual(base, release_key({"name": name, "provider": "Zhipu AI"}))
        self.assertNotEqual(base, release_key({"name": "GLM 5.4", "provider": "Unverified"}))
