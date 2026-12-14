import json

import httpx
import pytest

import github
from github import RateLimited, fetch_repo, parse_repo


@pytest.mark.parametrize("url,expected", [
    ("https://github.com/vercel/next.js", ("vercel", "next.js")),
    ("https://github.com/astral-sh/uv/", ("astral-sh", "uv")),
    ("https://github.com/psf/requests.git", ("psf", "requests")),
    ("https://github.com/psf/requests.git/", ("psf", "requests")),
    ("https://www.github.com/a/b?tab=readme", ("a", "b")),
    ("http://github.com/a/b", ("a", "b")),
    ("https://github.com/a-b/c_d.e-f", ("a-b", "c_d.e-f")),
    ("https://github.com/" + "o" * 39 + "/r", ("o" * 39, "r")),
])
def test_parse_repo_accepts(url, expected):
    assert parse_repo(url) == expected


@pytest.mark.parametrize("url", [
    "https://github.com/vercel",
    "https://github.com/",
    "https://github.com/vercel/next.js/issues/1",
    "https://github.com/vercel/next.js/tree/main",
    "https://github.com/features/actions",
    "https://github.com/orgs/x",
    "https://github.com/Sponsors/x",  # reserved owners are case-insensitive
    "https://gitlab.com/a/b",
    "https://github.com.evil.com/a/b",
    "https://evil.com/github.com/a/b",
    "ftp://github.com/a/b",
    "https://github.com/a b/c",
    "https://github.com/a_b/c",  # underscore not valid in owner
    "https://github.com/" + "o" * 40 + "/r",
    "https://github.com/a/" + "r" * 101,
    "https://github.com/a/b c",
    "https://github.com/a/b%2Fc",
    "https://github.com/a/b;rm",
    "",
])
def test_parse_repo_rejects(url):
    assert parse_repo(url) is None


def test_parse_repo_fragment():
    assert parse_repo("https://github.com/a/b#readme") == ("a", "b")


@pytest.mark.parametrize("url", ["https://github.com/a/..", "https://github.com/a/."])
def test_parse_repo_dot_names(url):
    assert parse_repo(url) is None


# ---------------------------------------------------------------- fetch_repo

REPO = {
    "full_name": "acme/widget", "description": "A widget", "language": "Python", "license": {"spdx_id": "MIT"},
    "stargazers_count": 42, "topics": ["ai", "tools"], "homepage": "https://widget.dev", "pushed_at": "2026-01-02T03:04:05Z",
    "archived": True, "owner": {"login": "acme"}, "html_url": "https://github.com/acme/widget",
}
RELEASES = [{"name": "v1", "tag_name": "v1", "published_at": "2026-01-01T00:00:00Z", "body": "first"},
            {"name": None, "tag_name": "v0.9", "published_at": None, "body": None}]


def _status_error(code: int) -> httpx.HTTPStatusError:
    req = httpx.Request("GET", "https://api.github.com/x")
    return httpx.HTTPStatusError("boom", request=req, response=httpx.Response(code, request=req))


@pytest.fixture
def api(monkeypatch):
    """routes: path-suffix -> bytes | int (HTTP error status) | Exception. Records (url, headers)."""
    routes: dict[str, object] = {}
    calls: list[tuple[str, dict]] = []

    def fake(url, headers=None):
        calls.append((url, headers or {}))
        for suffix, val in routes.items():
            if url.endswith(suffix):
                if isinstance(val, int):
                    raise _status_error(val)
                if isinstance(val, Exception):
                    raise val
                return url, "application/json", val
        raise AssertionError(f"unexpected url {url}")

    monkeypatch.setattr(github, "safe_get", fake)
    fake.routes, fake.calls = routes, calls
    return fake


def _full(api):
    api.routes.update({
        "/repos/acme/widget": json.dumps(REPO).encode(),
        "/readme": "# Widget\nhello é".encode(),
        "per_page=5": json.dumps(RELEASES).encode(),
    })


def test_fetch_repo_shapes_fields(api):
    _full(api)
    snapshot, f = fetch_repo("acme", "widget")
    assert f["kind"] == "repo" and f["title"] == "acme/widget" and f["author"] == "acme"
    assert f["canonical_url"] == "https://github.com/acme/widget"
    text = f["content_text"]
    assert text.startswith("# acme/widget\nA widget")
    for frag in ["- Langage : Python", "- Licence : MIT", "- Étoiles : 42", "- Topics : ai, tools",
                 "- Site : https://widget.dev", "- Archivé : oui", "## README\n\n# Widget\nhello é",
                 "## Releases", "### v1 (2026-01-01)\nfirst", "### v0.9 ()"]:
        assert frag in text, frag
    assert f["metadata"] == {"github": {"stars": 42, "language": "Python", "license": "MIT", "topics": ["ai", "tools"],
                                        "archived": True, "pushed_at": "2026-01-02T03:04:05Z", "releases": 2}}
    snap = json.loads(snapshot)
    assert snap["repo"]["full_name"] == "acme/widget" and snap["readme"].startswith("# Widget") and len(snap["releases"]) == 2


def test_fetch_repo_requests_expected_endpoints_and_accepts(api):
    _full(api)
    fetch_repo("acme", "widget")
    urls = [u for u, _ in api.calls]
    assert urls == ["https://api.github.com/repos/acme/widget", "https://api.github.com/repos/acme/widget/readme",
                    "https://api.github.com/repos/acme/widget/releases?per_page=5"]
    assert api.calls[1][1]["Accept"] == "application/vnd.github.raw+json"


def test_fetch_repo_minimal_repo_omits_empty_facts(api):
    api.routes.update({"/repos/a/b": json.dumps({"full_name": "a/b", "license": None, "topics": None}).encode(),
                       "/readme": 404, "per_page=5": 404})
    _, f = fetch_repo("a", "b")
    assert f["content_text"].strip() == "# a/b"
    assert "Archivé" not in f["content_text"] and "README" not in f["content_text"] and "Releases" not in f["content_text"]
    assert f["author"] is None and f["metadata"]["github"]["topics"] == [] and f["metadata"]["github"]["releases"] == 0


def test_fetch_repo_404_main_raises_runtime_error(api):
    api.routes["/repos/a/b"] = 404
    with pytest.raises(RuntimeError, match="introuvable"):
        fetch_repo("a", "b")


@pytest.mark.parametrize("code", [403, 429])
def test_fetch_repo_rate_limited(api, code):
    api.routes["/repos/a/b"] = code
    with pytest.raises(RateLimited):
        fetch_repo("a", "b")


def test_rate_limit_on_later_request_also_raises(api):
    api.routes.update({"/repos/a/b": json.dumps({"full_name": "a/b"}).encode(), "/readme": 429})
    with pytest.raises(RateLimited):
        fetch_repo("a", "b")


def test_other_http_errors_and_network_errors_propagate(api):
    api.routes["/repos/a/b"] = 500
    with pytest.raises(httpx.HTTPStatusError):
        fetch_repo("a", "b")
    api.routes["/repos/a/b"] = httpx.ConnectError("down")
    with pytest.raises(httpx.ConnectError):
        fetch_repo("a", "b")
