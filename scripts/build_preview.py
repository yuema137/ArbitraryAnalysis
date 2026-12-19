"""Build an offline-capable, self-contained HTML preview from versioned source files."""

from benchmark_cards import build_catalog
from site_build import ROOT, render_app

html = render_app(build_catalog())
output = ROOT / "preview/index.html"
output.parent.mkdir(exist_ok=True)
output.write_text(html)
print(f"Built {output} ({len(html.encode()):,} bytes)")
