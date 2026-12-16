"""Category criteria context for enrichment (stdlib + pyyaml; no DB driver import).

A criteria document is Markdown with a YAML frontmatter delimited by `---` lines. The app stores the
validated frontmatter in criteria_revisions.parsed on save, but seeded revisions may only have body_md,
so we parse the frontmatter as a fallback. Everything here tolerates malformed documents.
"""
import json

import yaml

MAX_ATTRIBUTES = 20

CATEGORY_CONTEXT_SQL = """
SELECT c.id, c.slug, c.name, c.description, r.body_md, r.parsed
FROM categories c
LEFT JOIN LATERAL (
  SELECT body_md, parsed
  FROM criteria_revisions
  WHERE category_id = c.id
  ORDER BY created_at DESC, id DESC
  LIMIT 1
) r ON true
ORDER BY c.name, c.id
"""


def parse_frontmatter(body_md) -> dict:
    """YAML frontmatter between the first two `---` lines. Returns {} on anything invalid."""
    if not isinstance(body_md, str):
        return {}
    lines = body_md.lstrip("\ufeff").splitlines()
    i = 0
    while i < len(lines) and not lines[i].strip():
        i += 1
    if i >= len(lines) or lines[i].strip() != "---":
        return {}
    start = i + 1
    for j in range(start, len(lines)):
        if lines[j].strip() == "---":
            try:
                data = yaml.safe_load("\n".join(lines[start:j]))
            except Exception:  # noqa: BLE001 — malformed YAML must never break enrichment
                return {}
            return data if isinstance(data, dict) else {}
    return {}


REQUIRED_CRITERIA_KEYS = ("dimensions", "profiles")


def split_criteria_document(body_md) -> tuple[dict, str]:
    """Return (YAML frontmatter mapping, Markdown prose after the closing `---`). Tolerates malformed input."""
    if not isinstance(body_md, str):
        return {}, ""
    lines = body_md.lstrip("\ufeff").splitlines()
    i = 0
    while i < len(lines) and not lines[i].strip():
        i += 1
    if i >= len(lines) or lines[i].strip() != "---":
        return {}, body_md.strip()
    start = i + 1
    for j in range(start, len(lines)):
        if lines[j].strip() == "---":
            try:
                data = yaml.safe_load("\n".join(lines[start:j]))
            except Exception:  # noqa: BLE001 — malformed YAML must never break evaluation
                data = {}
            if not isinstance(data, dict):
                data = {}
            return data, "\n".join(lines[j + 1:]).strip()
    return {}, ""


def resolve_criteria(parsed, body_md) -> tuple[dict, str]:
    """Prefer the stored parsed frontmatter when it has the required keys, else parse body_md."""
    frontmatter, prose = split_criteria_document(body_md)
    if isinstance(parsed, str):
        try:
            parsed = json.loads(parsed)
        except (TypeError, ValueError):
            parsed = None
    if isinstance(parsed, dict) and all(k in parsed for k in REQUIRED_CRITERIA_KEYS):
        return parsed, prose
    return frontmatter, prose


def extract_attributes(doc) -> list[str]:
    """Ordered unique attribute names: hard_constraints[].attribute then dimensions.<dim>.attributes[].name."""
    if not isinstance(doc, dict):
        return []
    out: list[str] = []
    seen: set[str] = set()

    def add(value) -> None:
        if not isinstance(value, str):
            return
        name = value.strip()
        if not name:
            return
        key = name.casefold()
        if key in seen:
            return
        seen.add(key)
        out.append(name)

    hard = doc.get("hard_constraints")
    if isinstance(hard, list):
        for item in hard:
            if isinstance(item, dict):
                add(item.get("attribute"))

    dims = doc.get("dimensions")
    if isinstance(dims, dict):
        for dim in dims.values():
            if not isinstance(dim, dict):
                continue
            attrs = dim.get("attributes")
            if not isinstance(attrs, list):
                continue
            for a in attrs:
                if isinstance(a, dict):
                    add(a.get("name"))
    return out[:MAX_ATTRIBUTES]


def _field(row, key: str, idx: int):
    if isinstance(row, dict):
        return row.get(key)
    try:
        return row[idx]
    except (IndexError, TypeError, KeyError):
        return None


def _attrs_from(parsed, body_md) -> list[str]:
    if isinstance(parsed, str):
        try:
            parsed = json.loads(parsed)
        except (TypeError, ValueError):
            parsed = None
    attrs = extract_attributes(parsed) if isinstance(parsed, dict) else []
    if not attrs:
        attrs = extract_attributes(parse_frontmatter(body_md))
    return attrs[:MAX_ATTRIBUTES]


def category_context(conn) -> list[dict]:
    """Categories with their latest criteria revision's attribute names. Tolerates malformed rows."""
    rows = conn.execute(CATEGORY_CONTEXT_SQL).fetchall() or []
    out: list[dict] = []
    for row in rows:
        if not isinstance(row, dict):
            try:
                row = tuple(row)
            except TypeError:
                continue
        slug = _field(row, "slug", 1)
        if not isinstance(slug, str) or not slug.strip():
            continue
        name = _field(row, "name", 2)
        out.append({
            "id": _field(row, "id", 0),
            "slug": slug.strip(),
            "name": name.strip() if isinstance(name, str) and name.strip() else slug.strip(),
            "description": _field(row, "description", 3),
            "attributes": _attrs_from(_field(row, "parsed", 5), _field(row, "body_md", 4)),
        })
    return out
