"""Report complete and near-complete exact-release coverage without counting source tables twice."""
import json
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def write_report(root=ROOT):
    catalog = json.loads((root / 'data/catalog.json').read_text())
    models = {model['id']: model for model in catalog['models']}
    ids = catalog['default_model_ids']
    complete, near, partial = defaultdict(list), [], defaultdict(list)
    for benchmark in catalog['benchmarks']:
        missing = [models[mid]['foundation_name'] for mid in ids if mid not in benchmark['scores']]
        if not missing:
            complete[benchmark['family_id']].append({
                'id': benchmark['id'], 'name': benchmark['name'], 'category': benchmark['category'],
                'source_urls': benchmark['source_urls'], 'normalization': benchmark['metric_normalization'],
                'card_path': benchmark['card_path'],
            })
        elif len(missing) <= 3:
            partial[benchmark['family_id']].append({'card_id': benchmark['id'], 'name': benchmark['name'], 'covered_models': len(ids) - len(missing), 'missing_models': missing, 'source_urls': benchmark['source_urls']})
            if len(missing) > 2:
                continue
            near.append({'family_id': benchmark['family_id'], 'card_id': benchmark['id'],
                         'name': benchmark['name'], 'missing_models': missing,
                         'source_urls': benchmark['source_urls']})
    # A family already covered by another table is not a missing-family candidate.
    near = [entry for entry in near if entry['family_id'] not in complete]
    near.sort(key=lambda entry: (len(entry['missing_models']), entry['family_id'], entry['card_id']))
    report = {
        'catalog_id': catalog['id'], 'catalog_sha256': catalog['source_sha256'],
        'policy': 'Exact model releases with source-published settings, including varying effort and evaluator protocols. Measurement selection is fixed and score-independent; every selected measurement retains provenance.',
        'default_models': [{'name': models[mid]['foundation_name'], 'model_id': mid, 'setting': 'source-published'} for mid in ids],
        'complete_benchmark_families': len(complete),
        'compatible_tables': sum(map(len, complete.values())),
        'benchmarks': [{'family_id': family, 'source_tables': sorted(tables, key=lambda table: table['id'])} for family, tables in sorted(complete.items())],
        'near_complete_candidates': near,
        'partial_family_backlog': [{'family_id': family, **sorted(tables, key=lambda table: (-table['covered_models'], table['card_id']))[0]} for family, tables in sorted(partial.items()) if family not in complete],
    }
    (root / 'data/reports').mkdir(parents=True, exist_ok=True)
    (root / 'data/reports/default-model-coverage.json').write_text(json.dumps(report, indent=2) + '\n')
    print(f"{len(complete)} complete benchmark families / {report['compatible_tables']} compatible tables")
    return report


if __name__ == '__main__':
    write_report()
