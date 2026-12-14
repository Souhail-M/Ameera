"""GitHub repos via the public REST API, no token (plan Q28: 60 req/h, README + releases).

Each capture costs 3 requests. Code of the repo is out of scope for v1.
"""
import json
import re

from ssrf import safe_get

API = "https://api.github.com"
# github.com/<owner>/<repo> roots only; deeper paths (issues, blob, …) are captured as normal pages.
_REPO = re.compile(r"^https?://(?:www\.)?github\.com/([A-Za-z0-9-]{1,39})/([A-Za-z0-9._-]{1,100}?)(?:\.git)?/?$")
_RESERVED = {"orgs", "settings", "topics", "features", "marketplace", "sponsors", "apps", "collections",
             "explore", "about", "pricing", "login", "join", "enterprise", "search", "notifications", "trending"}
MAX_RELEASES = 5


class RateLimited(Exception):
    """Transient: the job is re-queued with backoff."""


def parse_repo(url: str) -> tuple[str, str] | None:
    m = _REPO.match(re.split(r"[?#]", url, 1)[0])
    if not m or m.group(1).lower() in _RESERVED or m.group(2) in (".", ".."):
        return None
    return m.group(1), m.group(2)


def _get(path: str, accept: str = "application/vnd.github+json"):
    try:
        return safe_get(f"{API}{path}", headers={"Accept": accept, "X-GitHub-Api-Version": "2022-11-28"})[2]
    except Exception as e:  # httpx.HTTPStatusError carries the response
        status = getattr(getattr(e, "response", None), "status_code", None)
        if status in (403, 429):
            raise RateLimited("Limite de l'API GitHub atteinte (60 req/h sans token), nouvel essai plus tard") from e
        if status == 404:
            return None
        raise


def fetch_repo(owner: str, name: str) -> tuple[bytes, dict]:
    """Returns (snapshot JSON bytes, sources fields)."""
    raw = _get(f"/repos/{owner}/{name}")
    if raw is None:
        raise RuntimeError("Repo GitHub introuvable ou privé")
    repo = json.loads(raw)
    readme = _get(f"/repos/{owner}/{name}/readme", accept="application/vnd.github.raw+json")
    readme = readme.decode("utf-8", errors="replace") if readme else ""
    rel_raw = _get(f"/repos/{owner}/{name}/releases?per_page={MAX_RELEASES}")
    releases = json.loads(rel_raw) if rel_raw else []

    lic = (repo.get("license") or {}).get("spdx_id")
    head = [f"# {repo['full_name']}", repo.get("description") or ""]
    facts = {"Langage": repo.get("language"), "Licence": lic, "Étoiles": repo.get("stargazers_count"),
             "Topics": ", ".join(repo.get("topics") or []), "Site": repo.get("homepage"),
             "Dernier push": repo.get("pushed_at"), "Archivé": "oui" if repo.get("archived") else None}
    head += [f"- {k} : {v}" for k, v in facts.items() if v not in (None, "")]
    parts = ["\n".join(head)]
    if readme:
        parts.append(f"## README\n\n{readme}")
    if releases:
        parts.append("## Releases\n\n" + "\n\n".join(
            f"### {r.get('name') or r['tag_name']} ({(r.get('published_at') or '')[:10]})\n{r.get('body') or ''}".strip()
            for r in releases))

    snapshot = json.dumps({"repo": repo, "readme": readme, "releases": releases}, ensure_ascii=False).encode()
    fields = {
        "kind": "repo",
        "title": repo["full_name"],
        "author": (repo.get("owner") or {}).get("login"),
        "content_text": "\n\n".join(parts),
        "canonical_url": repo.get("html_url"),
        "metadata": {"github": {"stars": repo.get("stargazers_count"), "language": repo.get("language"),
                                "license": lic, "topics": repo.get("topics") or [], "archived": repo.get("archived"),
                                "pushed_at": repo.get("pushed_at"), "releases": len(releases)}},
    }
    return snapshot, fields


if __name__ == "__main__":  # self-check: python github.py
    assert parse_repo("https://github.com/vercel/next.js") == ("vercel", "next.js")
    assert parse_repo("https://github.com/astral-sh/uv/") == ("astral-sh", "uv")
    assert parse_repo("https://github.com/psf/requests.git") == ("psf", "requests")
    assert parse_repo("https://www.github.com/a/b?tab=readme") == ("a", "b")
    for no in ["https://github.com/vercel", "https://github.com/vercel/next.js/issues/1",
               "https://github.com/features/actions", "https://gitlab.com/a/b", "https://github.com/orgs/x"]:
        assert parse_repo(no) is None, no
    print("github ok")
