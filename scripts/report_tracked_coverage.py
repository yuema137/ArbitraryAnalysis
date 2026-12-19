"""Measure native published-score coverage of the 28 tracked AA model releases."""
import json
from pathlib import Path
from published_settings import release_key

ROOT = Path(__file__).resolve().parents[1]


def write_report(root=ROOT):
    catalog = json.loads((root / 'data/catalog.json').read_text())
    cohort = json.loads((root / 'data/cohorts/tracked-models.json').read_text())
    views = {release_key(model): model for model in catalog['models']
             if model.get('effort') == 'source-reported'}
    tracked = []
    for reference in cohort['models']:
        model = views.get(release_key(reference))
        if model is None:
            raise ValueError(f"Missing published-settings view for {reference['name']}")
        tables = [table for table in catalog['benchmarks'] if model['id'] in table['scores']]
        tracked.append({'name': model['foundation_name'], 'provider': model['provider'],
                        'model_id': model['id'], 'aa_reference_id': reference['id'],
                        'benchmark_families': len({table['family_id'] for table in tables}),
                        'source_tables': len(tables),
                        'is_default': model['id'] in catalog['default_model_ids']})
    tables = []
    for table in catalog['benchmarks']:
        present = [model for model in tracked if model['model_id'] in table['scores']]
        tables.append({'card_id': table['id'], 'family_id': table['family_id'],
                       'tracked_model_count': len(present),
                       'present': [{'name': model['name'],
                                    'effort': table['score_provenance'][model['model_id']]['effort']}
                                   for model in present],
                       'missing': [model['name'] for model in tracked if model['model_id'] not in table['scores']],
                       'source_urls': table['source_urls']})
    complete = [table for table in tables if table['tracked_model_count'] == len(tracked)]
    report = {'catalog_id': catalog['id'], 'catalog_sha256': catalog['source_sha256'],
              'reference_cohort': 'data/cohorts/tracked-models.json',
              'reference_source': cohort.get('source_url'),
              'policy': 'Track all 28 exact AA cohort releases wherever published measurements exist. Preserve source-specific effort, protocols and missing cells. All-28 coverage is optional; the completion target remains 100 families covering the original eight. Source tables and benchmark variants count once per underlying family.',
              'tracked_model_count': len(tracked), 'default_model_count': len(catalog['default_model_ids']),
              'models': tracked, 'all_28_complete_families': len({table['family_id'] for table in complete}),
              'all_28_compatible_tables': len(complete), 'benchmarks': tables}
    (root / 'data/reports').mkdir(parents=True, exist_ok=True)
    (root / 'data/reports/tracked-model-coverage.json').write_text(json.dumps(report, indent=2) + '\n')
    print(f"Tracked {len(tracked)} exact AA releases; {report['all_28_complete_families']} families cover all 28.")
    return report


if __name__ == '__main__':
    write_report()
