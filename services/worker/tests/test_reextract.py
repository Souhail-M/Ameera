import pytest

import enrich
import llm
import reextract
from reextract import REEXTRACT_SCHEMA, reextract_source, sanitize_attributes

DOC = (
    "Outil X est publié sous licence MIT. Il coûte 12 EUR par mois et demande 4 Go de RAM. "
    "Une version historique était sous licence Apache-2.0. Il traite 32 000 tokens."
)
SRC = {
    "id": "s1", "sensitivity": "public", "title": "Fiche Outil X", "content_text": DOC,
    "summary": "Résumé existant.", "metadata": {"enrich": "done"},
}
ENT = {"name": "Outil X", "kind": "tool"}


def raw_claim(**kw):
    base = {
        "entity": "Outil X", "attribute": "license", "value_text": "MIT", "evidence_kind": "docs",
        "confidence": "high", "quote": "sous licence MIT",
    }
    base.update(kw)
    return base


def raw(claims=(), entities=(ENT,)):
    return {"entities": list(entities), "claims": list(claims)}


class FakeConn:
    def __init__(self, entity_ids=None, created=False):
        self.calls = []
        self._sql = ""
        self._params = ()
        self.entity_ids = entity_ids or {}
        self.created = created

    def execute(self, sql, params=()):
        self._sql = " ".join(sql.split())
        self._params = params
        self.calls.append((self._sql, params))
        return self

    def fetchone(self):
        s = self._sql
        if s.startswith("INSERT INTO entities"):
            slug = self._params[1]
            return {"id": self.entity_ids.get(slug, f"id-{slug}"), "created": self.created}
        if s.startswith("SELECT id, canonical_name, score FROM"):
            return None
        return None

    def calls_starting(self, prefix):
        return [(s, p) for s, p in self.calls if s.startswith(prefix)]


def _patch(monkeypatch, raw_out=None, usage=None, provider="ollama", model="LFM3-1.7B", route=None, raise_exc=None):
    captured = {}

    def fake_route(sens):
        captured["sens"] = sens
        if route is not None:
            return route(sens)
        return None if sens == "secret" else "local"

    def fake_generate_json(prov, system, prompt, schema):
        captured.update(prov=prov, system=system, prompt=prompt, schema=schema)
        if raise_exc is not None:
            raise raise_exc
        return raw_out, provider, model, usage if usage is not None else {
            "tokens_in": 5, "tokens_out": 6, "latency_ms": 7}

    monkeypatch.setattr(llm, "route", fake_route)
    monkeypatch.setattr(llm, "generate_json", fake_generate_json)
    return captured


def test_sanitize_attributes():
    assert sanitize_attributes(["license", "Price EUR", "license", "price_eur", 5, None, ""]) == [
        "license", "price_eur"]
    assert sanitize_attributes([" Context Tokens (max) "]) == ["context_tokens_max"]
    assert sanitize_attributes("license") == []
    assert sanitize_attributes(None) == []
    assert sanitize_attributes([f"a{i}" for i in range(30)]) == [f"a{i}" for i in range(20)]
    assert sanitize_attributes(["x" * 200])[0] == "x" * 80


def test_only_target_attrs_inserted_old_target_superseded_others_untouched(monkeypatch):
    out = raw([
        raw_claim(attribute="license", value_text="MIT", quote="sous licence MIT"),
        raw_claim(attribute="price_eur", value_text=None, value_num=12, unit="EUR", quote="coûte 12 EUR"),
        raw_claim(attribute="ram_gb", value_text=None, value_num=4, unit="Go", quote="demande 4 Go de RAM"),
    ])
    captured = _patch(monkeypatch, out)
    conn = FakeConn(entity_ids={"outil-x": "e-x"})
    reextract_source(conn, SRC, ["license", "Price EUR"])

    # prompt explicitly lists target attributes only; schema reuses enrich constants
    assert captured["sens"] == "public"
    assert captured["prov"] == "local"
    assert captured["schema"] == REEXTRACT_SCHEMA
    assert set(captured["schema"]["properties"]) == {"entities", "claims"}
    assert captured["schema"]["properties"]["entities"] == enrich.SCHEMA["properties"]["entities"]
    assert captured["schema"]["properties"]["claims"] == enrich.SCHEMA["properties"]["claims"]
    assert "license, price_eur" in captured["system"]
    assert "UNIQUEMENT" in captured["system"] and "COPIÉ MOT POUR MOT" in captured["system"]
    assert "Attributs à extraire : license, price_eur" in captured["prompt"]
    assert "<document>" in captured["prompt"] and "Outil X" in captured["prompt"]

    # entity upsert + source_entities link
    ent_calls = conn.calls_starting("INSERT INTO entities")
    assert len(ent_calls) == 1
    assert ent_calls[0][1] == ("Outil X", "outil-x", "tool", None)
    assert "ON CONFLICT (slug)" in ent_calls[0][0]
    assert [p for s, p in conn.calls_starting("INSERT INTO source_entities")] == [("s1", "e-x")]

    # supersede only target attributes for this source + new claims only for target attributes
    updates = conn.calls_starting("UPDATE claims SET status='superseded'")
    assert [p for _, p in updates] == [("s1", "e-x", "license"), ("s1", "e-x", "price_eur")]
    assert all("status='active'" in s for s, _ in updates)
    inserts = conn.calls_starting("INSERT INTO claims")
    assert len(inserts) == 2
    inserted = {(p[0], p[1], p[2], p[3], p[4], p[6], p[7], p[8]) for _, p in inserts}
    assert inserted == {
        ("e-x", "license", "MIT", None, None, "sous licence MIT", "docs", "high"),
        ("e-x", "price_eur", None, 12.0, "EUR", "coûte 12 EUR", "docs", "high"),
    }
    assert all(p[5] == "s1" for _, p in inserts)
    # non-target ram_gb was filtered out before any claim SQL
    assert all("ram_gb" not in str(p) for _, p in updates + inserts)

    # runs audit row and source metadata (merge, no enrich state, no status change)
    runs = conn.calls_starting("INSERT INTO runs")
    assert len(runs) == 1 and "'ok'" in runs[0][0]
    assert runs[0][1] == ("ollama", "LFM3-1.7B", 5, 6, 7)
    meta_calls = conn.calls_starting("UPDATE sources SET metadata = metadata || %s")
    assert len(meta_calls) == 1
    meta = meta_calls[0][1][0].obj
    assert meta == {"reextract": "done", "reextract_attributes": ["license", "price_eur"], "reextract_added": 2}
    assert "enrich" not in meta
    assert meta_calls[0][1][1] == "s1"
    assert not conn.calls_starting("UPDATE sources SET status")
    assert not conn.calls_starting("INSERT INTO themes")
    assert not conn.calls_starting("INSERT INTO category_entities")
    assert not conn.calls_starting("UPDATE claims SET status='superseded' WHERE source_id=%s AND status='active'")


def test_hallucinated_quote_dropped_by_enrich_validation(monkeypatch):
    out = raw([
        raw_claim(attribute="license", value_text="MIT", quote="licence inventée absente du texte"),
        raw_claim(attribute="ram_gb", value_num=4, quote="demande 4 Go de RAM"),  # valid quote but non-target attr
    ])
    _patch(monkeypatch, out)
    conn = FakeConn()
    reextract_source(conn, SRC, ["license"])
    assert not conn.calls_starting("UPDATE claims")
    assert not conn.calls_starting("INSERT INTO claims")
    meta = conn.calls_starting("UPDATE sources SET metadata = metadata || %s")[0][1][0].obj
    assert meta == {"reextract": "done", "reextract_attributes": ["license"], "reextract_added": 0}
    assert len(conn.calls_starting("INSERT INTO runs")) == 1


@pytest.mark.parametrize("attrs", [[], None, ["!!!"], [5]])
def test_no_valid_attributes_skips_llm(monkeypatch, attrs):
    _patch(monkeypatch, raise_exc=AssertionError("LLM must not be called"))
    conn = FakeConn()
    reextract_source(conn, SRC, attrs)
    assert len(conn.calls) == 1
    sql, params = conn.calls[0]
    assert sql.startswith("UPDATE sources SET metadata = metadata || %s")
    assert params[0].obj == {"reextract": "skipped"} and params[1] == "s1"


def test_secret_source_skips_llm(monkeypatch):
    _patch(monkeypatch, raise_exc=AssertionError("LLM must not be called"))
    conn = FakeConn()
    reextract_source(conn, {**SRC, "sensitivity": "secret"}, ["license"])
    assert len(conn.calls) == 1
    assert conn.calls[0][1][0].obj == {"reextract": "skipped"}


def test_short_text_skips_llm(monkeypatch):
    _patch(monkeypatch, raise_exc=AssertionError("LLM must not be called"))
    conn = FakeConn()
    reextract_source(conn, {**SRC, "content_text": "  trop court  "}, ["license"])
    assert len(conn.calls) == 1
    assert conn.calls[0][1][0].obj == {"reextract": "skipped"}


def test_llm_exception_propagates_without_source_update(monkeypatch):
    _patch(monkeypatch, raise_exc=RuntimeError("panne locale"))
    conn = FakeConn()
    with pytest.raises(RuntimeError, match="panne locale"):
        reextract_source(conn, SRC, ["license"])
    assert conn.calls == []


def test_duplicate_target_claims_supersede_once_then_insert_both(monkeypatch):
    out = raw([
        raw_claim(attribute="license", value_text="MIT", quote="sous licence MIT"),
        raw_claim(attribute="license", value_text="Apache-2.0", quote="sous licence Apache-2.0"),
    ])
    _patch(monkeypatch, out)
    conn = FakeConn(entity_ids={"outil-x": "e-x"})
    reextract_source(conn, SRC, ["license"])
    updates = conn.calls_starting("UPDATE claims SET status='superseded'")
    assert [p for _, p in updates] == [("s1", "e-x", "license")]
    inserts = conn.calls_starting("INSERT INTO claims")
    assert len(inserts) == 2
    assert {p[2] for _, p in inserts} == {"MIT", "Apache-2.0"}
    meta = conn.calls_starting("UPDATE sources SET metadata = metadata || %s")[0][1][0].obj
    assert meta["reextract_added"] == 2


def test_new_entity_triggers_merge_suggestion_and_uses_merged_effective_id(monkeypatch):
    out = raw(
        [raw_claim(attribute="license", value_text="MIT", quote="sous licence MIT")],
        entities=[ENT, {"name": "Vieux Nom", "kind": "model"}],
    )
    _patch(monkeypatch, out)
    conn = FakeConn(entity_ids={"outil-x": "merged-target", "vieux-nom": "e2"}, created=True)
    reextract_source(conn, SRC, ["license"])
    # two entities inserted, source_entities linked to effective ids
    assert [p for s, p in conn.calls_starting("INSERT INTO source_entities")] == [
        ("s1", "merged-target"), ("s1", "e2")]
    # suggest_merge lookups happen for created entities and tolerate no match
    merge_queries = conn.calls_starting("SELECT id, canonical_name, score FROM")
    assert len(merge_queries) == 2
    # claims use coalesced effective id
    inserts = conn.calls_starting("INSERT INTO claims")
    assert len(inserts) == 1 and inserts[0][1][0] == "merged-target"


def test_reextract_uses_local_provider_for_private_and_gemini_for_public(monkeypatch):
    calls = {}

    def route(s):
        calls["sens"] = s
        return "gemini" if s == "public" else "local"

    _patch(monkeypatch, raw([raw_claim()]), provider="gemini", model="gemini-x", route=route)
    conn = FakeConn()
    reextract_source(conn, {**SRC, "sensitivity": "private"}, ["license"])
    assert calls["sens"] == "private"
    runs = conn.calls_starting("INSERT INTO runs")
    assert runs[0][1][:2] == ("gemini", "gemini-x")  # provider/model returned by llm.generate_json are recorded
