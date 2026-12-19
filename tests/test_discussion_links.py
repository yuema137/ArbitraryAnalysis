"""Build-time mapping from published indices to their GitHub discussions (scripts/build_site.py)."""
import contextlib
import io
import os
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from build_site import discussion_urls, map_discussions

URL = "https://github.com/o/r/discussions/"


def page(nodes, next_cursor=None):
    return {"data": {"repository": {"discussions": {
        "pageInfo": {"hasNextPage": next_cursor is not None, "endCursor": next_cursor}, "nodes": nodes}}}}


def quiet(fn, *args, **kwargs):
    err = io.StringIO()
    with contextlib.redirect_stderr(err):
        return fn(*args, **kwargs), err.getvalue()


class MapDiscussionsTests(unittest.TestCase):
    def test_giscus_and_workflow_titles_map(self):
        links = map_discussions([
            {"title": "aa-index:deepseek-cooks", "url": URL + "2"},          # created by giscus
            {"title": "aa-index:fable-first · Fable first", "url": URL + "3"},  # created by the workflow
        ])
        self.assertEqual(links, {"deepseek-cooks": URL + "2", "fable-first": URL + "3"})

    def test_unrelated_and_near_miss_titles_are_ignored(self):
        links = map_discussions([
            {"title": "General question", "url": URL + "1"},
            {"title": "Re: aa-index:deepseek-cooks", "url": URL + "4"},   # term not at the start
            {"title": "aa-index:deepseek-cooksXYZ", "url": URL + "5"},    # uppercase is not a slug character
            {"title": "aa-index:ab", "url": URL + "6"},                   # too short to be a slug
            {"title": "aa-index:deepseek-cooks-", "url": URL + "7"},      # slugs cannot end with a hyphen
            {"title": "aa-index:mixed", "url": "https://evil.example/discussions/8"},
        ])
        self.assertEqual(links, {})

    def test_duplicate_titles_get_no_direct_link(self):
        links, warning = quiet(map_discussions, [
            {"title": "aa-index:twice", "url": URL + "10"},
            {"title": "aa-index:twice · Twice", "url": URL + "11"},
            {"title": "aa-index:once", "url": URL + "12"},
        ])
        self.assertEqual(links, {"once": URL + "12"})
        self.assertIn("2 discussions are titled aa-index:twice", warning)

    def test_the_same_discussion_listed_twice_is_not_a_duplicate(self):
        self.assertEqual(map_discussions([{"title": "aa-index:once", "url": URL + "12"}] * 2), {"once": URL + "12"})


class DiscussionUrlsTests(unittest.TestCase):
    def test_without_a_token_nothing_is_fetched(self):
        with mock.patch.dict(os.environ, {}, clear=True), mock.patch("urllib.request.urlopen") as urlopen:
            self.assertEqual(discussion_urls(), {})
            urlopen.assert_not_called()

    def test_pages_are_followed_inside_the_giscus_category(self):
        calls = []
        pages = [page([{"title": "aa-index:first", "url": URL + "1"}], "c1"), page([{"title": "aa-index:second", "url": URL + "2"}])]

        def fetch(variables):
            calls.append(variables)
            return pages[len(calls) - 1]

        self.assertEqual(discussion_urls(fetch), {"first": URL + "1", "second": URL + "2"})
        self.assertEqual([call["cursor"] for call in calls], [None, "c1"])
        self.assertTrue(all(call["category"] and not call["category"].startswith("TODO") for call in calls))

    def test_api_failure_falls_back_to_search_links_for_every_index(self):
        def fetch(variables):
            if variables["cursor"]:
                raise OSError("HTTP Error 502")
            return page([{"title": "aa-index:first", "url": URL + "1"}], "c1")

        links, warning = quiet(discussion_urls, fetch)
        self.assertEqual(links, {})  # a partial list could hide a duplicate on a later page
        self.assertIn("could not list discussions", warning)

    def test_graphql_errors_and_malformed_payloads_fall_back(self):
        for payload in ({"errors": [{"message": "Bad credentials"}]}, {"data": {"repository": None}}, {}):
            links, warning = quiet(discussion_urls, lambda variables, payload=payload: payload)
            self.assertEqual(links, {})
            self.assertIn("could not list discussions", warning)


if __name__ == "__main__":
    unittest.main()
