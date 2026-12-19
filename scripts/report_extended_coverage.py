"""Audit Grok and GLM coverage separately from the original eight-model target."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def write_report(root=ROOT):
    catalog = json.loads((root / 'data/catalog.json').read_text())
    defaults = catalog['default_model_ids']
    additions = []
    for name in ('Grok 4.7', 'GLM-5.4'):
        matches = [model for model in catalog['models']
                   if model.get('foundation_name') == name and model.get('effort') == 'source-reported']
        if len(matches) != 1:
            raise ValueError(f'Expected one exact source-published comparison for {name}')
        model = matches[0]
        tables = [benchmark for benchmark in catalog['benchmarks'] if model['id'] in benchmark['scores']]
        additions.append({
            'name': name, 'model_id': model['id'],
            'benchmark_families': len({table['family_id'] for table in tables}),
            'source_tables': len(tables),
            'families_also_covering_original_eight': len({table['family_id'] for table in tables
                                                        if all(mid in table['scores'] for mid in defaults)}),
            'benchmarks': [{'family_id': table['family_id'], 'card_id': table['id'],
                            'effort': table['score_provenance'][model['id']]['effort'],
                            'source_urls': table['source_urls']} for table in tables],
        })
    extended_ids = defaults + [model['model_id'] for model in additions]
    complete = [benchmark for benchmark in catalog['benchmarks']
                if all(mid in benchmark['scores'] for mid in extended_ids)]
    report = {
        'catalog_id': catalog['id'], 'catalog_sha256': catalog['source_sha256'],
        'policy': 'Additional exact releases are available in the model picker. The 100-family completion target remains the original eight. Counts use published scores, source-specific effort and one count per family; no missing-score imputation.',
        'original_default_model_count': len(defaults),
        'additional_models': additions,
        'all_ten_complete_families': len({table['family_id'] for table in complete}),
        'all_ten_compatible_tables': len(complete),
        'all_ten_benchmarks': [{'family_id': table['family_id'], 'card_id': table['id'],
                               'source_urls': table['source_urls']} for table in complete],
    }
    (root / 'data/reports').mkdir(parents=True, exist_ok=True)
    (root / 'data/reports/extended-model-coverage.json').write_text(json.dumps(report, indent=2) + '\n')
    print('; '.join(f"{model['name']}: {model['benchmark_families']} families" for model in additions)
          + f"; all ten: {report['all_ten_complete_families']} families")
    return report


if __name__ == '__main__':
    write_report()
