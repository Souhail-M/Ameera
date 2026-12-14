import pytest

from criteria import category_context, extract_attributes, parse_frontmatter

OCR_BODY = """---
category: ocr
unknown_penalty: 0.25
hard_constraints:
  - { attribute: license, rule: "in [apache-2.0, mit, bsd]" }
  - { attribute: self_hostable, rule: "== true" }
dimensions:
  capability: { weight: 50, attributes: [ { name: cer_fr, direction: lower }, { name: languages, direction: higher } ] }
  cost:       { weight: 25, attributes: [ { name: price_per_1k_pages_eur, direction: lower } ] }
  ops:        { weight: 15, attributes: [ { name: ram_gb, direction: lower } ] }
  fit:        { weight: 10, attributes: [ { name: arm64, direction: higher } ] }
profiles:
  best_capability: { capability: 70, cost: 10, ops: 10, fit: 10 }
---
## Ce qui compte pour moi
Documents FR imprimés surtout.
"""

OCR_ATTRS = ["license", "self_hostable", "cer_fr", "languages", "price_per_1k_pages_eur", "ram_gb", "arm64"]


# ------------------------------------------------------------ parse_frontmatter

def test_parse_frontmatter_reads_yaml_only():
    parsed = parse_frontmatter(OCR_BODY)
    assert parsed["category"] == "ocr" and parsed["unknown_penalty"] == 0.25
    assert [h["attribute"] for h in parsed["hard_constraints"]] == ["license", "self_hostable"]
    assert parsed["dimensions"]["capability"]["attributes"][0]["name"] == "cer_fr"
    assert "## Ce qui compte" not in parsed


@pytest.mark.parametrize("body", [
    "no frontmatter at all",
    "",
    None,
    123,
    "---\ncategory: ocr\nno closing fence",
    "---\ncategory: [unclosed\n---\nbody",
    "---\n- a\n- b\n---\nbody",     # YAML is valid but not a mapping
    "---\n---\nbody",               # empty frontmatter -> None
])
def test_parse_frontmatter_invalid_returns_empty_dict(body):
    assert parse_frontmatter(body) == {}


def test_parse_frontmatter_tolerates_leading_blank_lines_and_body_fences():
    body = "\n\n---\ncategory: x\n---\n## Body\n---\nmore"
    assert parse_frontmatter(body) == {"category": "x"}


# --------------------------------------------------------- extract_attributes

def test_extract_attributes_ordered_unique_from_parsed():
    doc = {
        "hard_constraints": [{"attribute": "license"}, {"attribute": " license "}, None, {"attribute": 5},
                             {"attribute": "self_hostable"}],
        "dimensions": {
            "capability": {"attributes": [{"name": "cer_fr", "direction": "lower"}, None, "junk",
                                          {"name": "license"}, {"name": "languages"}]},
            "bad": None,
            "weird": {"attributes": "not-a-list"},
        },
    }
    assert extract_attributes(doc) == ["license", "self_hostable", "cer_fr", "languages"]


@pytest.mark.parametrize("doc", [None, "str", [], {}, {"hard_constraints": "x", "dimensions": []},
                                 {"hard_constraints": [None, {"attribute": ""}], "dimensions": {"a": {"attributes": [{}]}}}])
def test_extract_attributes_malformed_tolerated(doc):
    assert extract_attributes(doc) == []


def test_extract_attributes_capped_at_20():
    dims = {f"d{i}": {"attributes": [{"name": f"attr_{i}"} for i in range(25)]} for i in range(1)}
    attrs = extract_attributes({"dimensions": dims})
    assert len(attrs) == 20 and attrs[0] == "attr_0" and attrs[-1] == "attr_19"


# ----------------------------------------------------------- category_context

class FakeConn:
    def __init__(self, rows):
        self.rows = rows
        self.sql = None

    def execute(self, sql):
        self.sql = " ".join(sql.split())
        return self

    def fetchall(self):
        return self.rows


def test_category_context_parses_body_when_parsed_is_null():
    conn = FakeConn([{"id": "cat-1", "slug": "ocr", "name": "OCR", "description": "desc",
                      "body_md": OCR_BODY, "parsed": None}])
    ctx = category_context(conn)
    assert ctx == [{"id": "cat-1", "slug": "ocr", "name": "OCR", "description": "desc", "attributes": OCR_ATTRS}]
    assert "FROM categories c" in conn.sql and "LEFT JOIN LATERAL" in conn.sql
    assert "ORDER BY created_at DESC, id DESC" in conn.sql and "LIMIT 1" in conn.sql


def test_category_context_prefers_parsed_json_over_body():
    parsed = {
        "hard_constraints": [{"attribute": "self_hostable"}],
        "dimensions": {"capability": {"attributes": [{"name": "mteb_multilingual"}, {"name": "context_tokens"}]}},
    }
    conn = FakeConn([{"id": "cat-2", "slug": "embeddings", "name": "Embeddings", "description": None,
                      "body_md": OCR_BODY, "parsed": parsed}])
    assert category_context(conn)[0]["attributes"] == ["self_hostable", "mteb_multilingual", "context_tokens"]


def test_category_context_malformed_rows_tolerated():
    rows = [
        {"id": "cat-3", "slug": "llm-local", "name": "LLM local", "description": None,
         "body_md": "no frontmatter", "parsed": None},
        {"id": "cat-4", "slug": "bad", "name": None, "description": None,
         "body_md": None, "parsed": {"hard_constraints": "oops", "dimensions": ["nope"]}},
        {"id": "cat-5", "slug": "bad-json", "name": "Bad", "description": None,
         "body_md": OCR_BODY, "parsed": "{not valid json"},
        {"id": "cat-6", "slug": None, "name": "No slug", "description": None, "body_md": "", "parsed": None},
        None,
        ("cat-7", "ocr-tuple", "OCR tuple", None, OCR_BODY, None),  # tuple rows tolerated
    ]
    ctx = category_context(FakeConn(rows))
    assert [c["slug"] for c in ctx] == ["llm-local", "bad", "bad-json", "ocr-tuple"]
    assert ctx[0]["attributes"] == [] and ctx[1]["attributes"] == []
    assert ctx[2]["attributes"] == OCR_ATTRS  # unparsable parsed falls back to body
    assert ctx[3]["id"] == "cat-7" and ctx[3]["attributes"] == OCR_ATTRS


def test_category_context_empty_result():
    assert category_context(FakeConn([])) == []
