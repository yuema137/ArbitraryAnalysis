"""Shared rendering for the self-contained builder page and the community gallery.

Both pages use the same header partial, stylesheet and brand artwork, so shared parts
look identical across views. Used by build_preview.py and build_site.py.
"""

from html import escape as html_escape
import base64
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"

NAV = {
    "app": [
        '<a href="#lab" class="active">Index builder</a>',
        '<a href="community/" id="community-link">Popular Indices</a>',
        '<a href="#result-section">Results</a>',
        '<button type="button" id="sources-button">Methodology & sources <span aria-hidden="true">↗</span></button>',
    ],
    "community": [
        '<a href="../#lab">Index builder</a>',
        '<a href="./" class="active" aria-current="page">Popular Indices</a>',
        '<a href="../#result-section">Results</a>',
        '<a href="../#sources">Methodology & sources <span aria-hidden="true">↗</span></a>',
    ],
}


def script_json(value):
    """JSON that is safe inside a <script> element."""
    return json.dumps(value, separators=(",", ":")).replace("<", "\\u003c")


def read(path):
    return (ROOT / path).read_text()


def site_config():
    return json.loads(read("web/site-config.json"))


def aa_mark():
    return "data:image/svg+xml;base64," + base64.b64encode((WEB / "assets/aa/mark.svg").read_bytes()).decode()


def brand_assets():
    brands = json.loads(read("web/assets/brands/manifest.json"))
    for brand in brands.values():
        artwork = (ROOT / brand["path"]).read_bytes()
        if hashlib.sha256(artwork).hexdigest() != brand["sha256"]:
            raise ValueError(f"Brand artwork differs from its recorded snapshot: {brand['path']}")
        brand["data_uri"] = "data:" + brand["mime_type"] + ";base64," + base64.b64encode(artwork).decode()
    return brands


PREVIEW_STATUS = "LOCAL PREVIEW"


def site_header(page, status=PREVIEW_STATUS):
    """status: the small label at the header's right edge ("LOCAL PREVIEW" locally, the data date when deployed)."""
    home = "#" if page == "app" else "../"
    html = read("web/partials/site-header.html").strip().replace("{{HOME}}", home).replace("{{NAV}}", "".join(NAV[page]))
    return html.replace("{{STATUS}}", html_escape(status))


def fill(html, replacements):
    for placeholder, content in replacements.items():
        if html.count(placeholder) != 1:
            raise ValueError(f"Expected one placeholder: {placeholder}")
        html = html.replace(placeholder, content)
    return html


def render_app(dataset, status=PREVIEW_STATUS):
    """The offline builder: one HTML file with data, styles, solver and scripts inlined."""
    scripts = ["brands.js", "partial-ranking.js", "effort-labels.js", "chart.js", "custom-index.js", "publish-index.js", "app.js"]
    return fill(read("web/index.template.html"), {
        "<!-- SITE HEADER -->": site_header("app", status),
        "/* STYLES */": read("web/style.css"),
        "/* DATA */": script_json(dataset),
        "/* SITE CONFIG */": script_json(site_config()),
        "/* AA MARK */": aa_mark(),
        "/* BRAND DATA */": script_json(brand_assets()),
        "/* SOLVER */": base64.b64encode((WEB / "vendor/solver-1.2.0.js").read_bytes()).decode(),
        "/* APP */": "\n".join(read(f"web/{name}") for name in scripts),
    })


def render_community(status=PREVIEW_STATUS):
    """The gallery shell. Index data is fetched at runtime from data/*.json next to it."""
    return fill(read("web/community.template.html"), {
        "<!-- SITE HEADER -->": site_header("community", status),
        "/* STYLES */": read("web/style.css") + "\n" + read("web/community.css"),
        "/* SITE CONFIG */": script_json(site_config()),
        "/* AA MARK */": aa_mark(),
        "/* BRAND DATA */": script_json(brand_assets()),
        "/* APP */": "\n".join(read(f"web/{name}") for name in ("brands.js", "effort-labels.js", "chart.js", "community.js")),
    })
