"""Check whether a candidate benchmark or source is already collected, or is a source we can't use.

Usage: python3 scripts/discovery_preflight.py "Benchmark name" "https://benchmark.example"

Searches card IDs, family IDs, names, homepages and source URLs in data/benchmarks/, reports how
many of the eight default models each matching family covers (from data/catalog.json; run
scripts/benchmark_cards.py first), and flags hosts listed in data/excluded-sources.json.
"""
import argparse
import json
import re
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]


def normalized(text):
    return re.sub(r'[^a-z0-9]', '', str(text).lower())


def host_of(url):
    return (urlsplit(url).hostname or '').removeprefix('www.') if '://' in url else ''


def lookup(queries, root=ROOT):
    needles = [(query, normalized(query)) for query in queries if normalized(query)]
    catalog_path = root / 'data/catalog.json'
    coverage = {}
    if catalog_path.exists():
        catalog = json.loads(catalog_path.read_text())
        defaults = catalog['default_model_ids']
        for card in catalog['benchmarks']:
            covered = sum(model_id in card['scores'] for model_id in defaults)
            coverage[card['family_id']] = max(coverage.get(card['family_id'], 0), covered)
    cards = []
    for path in sorted((root / 'data/benchmarks').glob('*.json')):
        card = json.loads(path.read_text())
        fields = {key: card.get(key, '') for key in ('id', 'family_id', 'name', 'homepage')}
        fields.update({f'source_url:{i}': source.get('url', '') for i, source in enumerate(card.get('sources', []))})
        hits = [{'query': query, 'fields': [key for key, value in fields.items() if needle in normalized(value)]}
                for query, needle in needles]
        hits = [hit for hit in hits if hit['fields']]
        if hits:
            cards.append({'card_id': card['id'], 'family_id': card['family_id'], 'name': card['name'],
                          'family_default_coverage': coverage.get(card['family_id']), 'path': str(path.relative_to(root)), 'matches': hits})
    policy_path = root / 'data/excluded-sources.json'
    policy = json.loads(policy_path.read_text()) if policy_path.exists() else {'excluded': [], 'quote_only': []}
    hosts = {host_of(query) for query in queries} - {''}
    flagged = [dict(entry, status=status) for status in ('excluded', 'quote_only') for entry in policy.get(status, [])
               if any(host == entry['host'] or host.endswith('.' + entry['host']) for host in hosts)]
    return {'queries': queries, 'matching_cards': cards,
            'matching_families': sorted({card['family_id'] for card in cards}),
            'source_policy': flagged,
            'note': 'Coverage counts the eight default models in the current catalog. No match does not prove a source is usable: always check its terms first (see CONTRIBUTING.md).'}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('queries', nargs='+', help='Benchmark names, family IDs, arXiv IDs or source URLs.')
    print(json.dumps(lookup(parser.parse_args().queries), indent=2))
