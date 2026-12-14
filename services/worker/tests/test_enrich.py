import importlib
import json

import httpx
import pytest

import enrich
import llm
from enrich import slugify, validate

DOC = "Qwen3 4B est publié sous licence Apache-2.0. Il demande 2,6 Go de RAM.\nContexte : 32768 tokens."
ENT = {"name": "Qwen3 4B", "kind": "model"}


def claim(**kw):
    base = {"entity": "Qwen3 4B", "attribute": "license", "value_text": "Apache-2.0", "evidence_kind": "docs",
            "confidence": "high", "quote": "sous licence Apache-2.0"}
    return {**base, **kw}


def raw(claims=(), entities=(ENT,), summary="Fiche."):
    return {"summary": summary, "entities": list(entities), "claims": list(claims)}


# ------------------------------------------------------------------ slugify

@pytest.mark.parametrize("name,slug", [
    ("Qwen3 4B", "qwen3-4b"),
    ("Café Résumé", "cafe-resume"),
    ("  --GPT_4o (mini)--  ", "gpt-4o-mini"),
    ("naïve Über Straße", "naive-uber-strae"),
    ("C++", "c"),
    ("!!!", ""),
    ("日本語", ""),
    ("", ""),
])
def test_slugify(name, slug):
    assert slugify(name) == slug


def test_slugify_max_80():
    assert len(slugify("a" * 200)) == 80


# ----------------------------------------------------------------- validate

def test_validate_happy_path():
    out = validate(raw([claim()]), DOC)
    assert out["summary"] == "Fiche."
    assert out["entities"] == [("qwen3-4b", {"name": "Qwen3 4B", "kind": "model", "description": None})]
    assert out["claims"] == [{"entity": "qwen3-4b", "attribute": "license", "value_text": "Apache-2.0", "value_num": None,
                              "unit": None, "quote": "sous licence Apache-2.0", "evidence_kind": "docs", "confidence": "high"}]


def test_unknown_entity_kinds_dropped():
    out = validate(raw(entities=[ENT, {"name": "X", "kind": "bogus"}, {"name": "Y"}, {"name": "Z", "kind": None}]), DOC)
    assert [s for s, _ in out["entities"]] == ["qwen3-4b"]


def test_entities_with_empty_name_or_slug_dropped_and_deduped_by_slug():
    ents = [{"name": " ", "kind": "tool"}, {"name": "!!!", "kind": "tool"}, {"name": "GPT-4", "kind": "model"},
            {"name": "gpt 4", "kind": "tool"}, {"kind": "tool"}]
    out = validate(raw(entities=ents), DOC)
    assert out["entities"] == [("gpt-4", {"name": "GPT-4", "kind": "model", "description": None})]


def test_claim_quote_must_be_verbatim_modulo_case_and_whitespace():
    cs = [claim(quote="sous licence  APACHE-2.0"),                 # kept: whitespace/case normalised
          claim(quote="sous licence MIT"),                         # dropped: not in text
          claim(quote="Il demande 2,6 Go\nde RAM", attribute="ram"),  # kept: newline == space
          claim(quote="", attribute="a"), claim(quote="   ", attribute="b"), claim(quote=None, attribute="c"),
          claim(quote=123, attribute="d")]
    out = validate(raw(cs), DOC)
    assert [c["attribute"] for c in out["claims"]] == ["license", "ram"]


def test_claim_unknown_or_missing_entity_dropped():
    cs = [claim(entity="Inconnu"), claim(entity=None), claim(entity=""), claim(entity="qwen3 4b")]
    out = validate(raw(cs), DOC)
    assert len(out["claims"]) == 1 and out["claims"][0]["entity"] == "qwen3-4b"


def test_claim_without_attribute_dropped():
    out = validate(raw([claim(attribute=None), claim(attribute="  "), claim(attribute=5)]), DOC)
    assert out["claims"] == []


def test_claim_with_symbol_only_attribute_dropped():
    assert validate(raw([claim(attribute="!!!")]), DOC)["claims"] == []


def test_attribute_normalised_snake_case():
    out = validate(raw([claim(attribute=" Context Tokens (max) ")]), DOC)
    assert out["claims"][0]["attribute"] == "context_tokens_max"


def test_lengths_clamped():
    text = "Z" * 400
    long_ent = {"name": "n" * 300, "kind": "tool", "description": "d" * 900}
    c = claim(entity="n" * 120, attribute="a" * 200, value_text="v" * 900, unit="u" * 90, quote="Z" * 350)
    out = validate({"summary": "s" * 5000, "entities": [long_ent], "claims": [c]}, text)
    assert len(out["summary"]) == 1200
    (slug, e), = out["entities"]
    assert len(e["name"]) == 120 and len(e["description"]) == 400 and len(slug) <= 80
    cl = out["claims"][0]
    assert len(cl["attribute"]) == 80 and len(cl["value_text"]) == 300 and len(cl["unit"]) == 30 and len(cl["quote"]) == 300


def test_claims_capped_at_30():
    out = validate(raw([claim(attribute=f"a{i}") for i in range(45)]), DOC)
    assert len(out["claims"]) == 30


def test_bad_enums_fall_back():
    out = validate(raw([claim(evidence_kind="rumour", confidence="certain"), claim(evidence_kind=None, confidence=None, attribute="b")]), DOC)
    assert [(c["evidence_kind"], c["confidence"]) for c in out["claims"]] == [("inference", "low")] * 2


def test_valid_enums_kept():
    out = validate(raw([claim(evidence_kind="independent_benchmark", confidence="medium")]), DOC)
    assert (out["claims"][0]["evidence_kind"], out["claims"][0]["confidence"]) == ("independent_benchmark", "medium")


@pytest.mark.parametrize("val,expected", [(True, None), (False, None), (9, 9.0), (2.6, 2.6), ("9", None), (None, None), ([1], None)])
def test_value_num(val, expected):
    out = validate(raw([claim(value_num=val)]), DOC)
    got = out["claims"][0]["value_num"]
    assert got == expected and (got is None or isinstance(got, float))


@pytest.mark.parametrize("summary", [None, "", "   \n", 123, ["x"]])
def test_empty_summary_raises(summary):
    with pytest.raises(ValueError):
        validate({"summary": summary, "entities": [ENT], "claims": []}, DOC)


def test_missing_summary_raises():
    with pytest.raises(ValueError):
        validate({}, DOC)


def test_null_entities_and_claims_tolerated():
    out = validate({"summary": "ok", "entities": None, "claims": None}, DOC)
    assert out["entities"] == [] and out["claims"] == []


def test_non_dict_items_are_dropped_not_crashing():
    out = validate({"summary": "ok", "entities": ["Qwen", ENT], "claims": ["x", claim()]}, DOC)
    assert len(out["entities"]) == 1 and len(out["claims"]) == 1


# ----------------------------------------------------------------- llm.route

@pytest.fixture
def reload_llm(monkeypatch):
    def _load(**env):
        for k in ("GEMINI_API_KEY", "GEMINI_MODEL", "GEMINI_FALLBACK_MODEL"):
            monkeypatch.delenv(k, raising=False)
        for k, v in env.items():
            monkeypatch.setenv(k, v)
        return importlib.reload(llm)
    yield _load
    monkeypatch.undo()
    importlib.reload(llm)  # restore module state for other tests


def test_route_secret_never_leaves(reload_llm):
    m = reload_llm(GEMINI_API_KEY="k")
    assert m.route("secret") is None


@pytest.mark.parametrize("sens", ["private", "unknown", "", "PUBLIC"])
def test_route_non_public_is_local_even_with_key(reload_llm, sens):
    assert reload_llm(GEMINI_API_KEY="k").route(sens) == "local"


def test_route_public_without_key_is_local(reload_llm):
    assert reload_llm().route("public") == "local"


def test_route_public_with_key_is_gemini(reload_llm):
    assert reload_llm(GEMINI_API_KEY="k").route("public") == "gemini"


def test_gemini_models_from_env(reload_llm):
    m = reload_llm(GEMINI_MODEL="p", GEMINI_FALLBACK_MODEL="f")
    assert m.GEMINI_MODELS == ["p", "f"]
    assert reload_llm(GEMINI_FALLBACK_MODEL="").GEMINI_MODELS == ["gemini-3.5-flash-lite"]


def test_max_chars():
    assert llm.max_chars("gemini") == llm.GEMINI_MAX_CHARS > llm.max_chars("local") == llm.LOCAL_MAX_CHARS


# ------------------------------------------------------- llm.generate_json

KEY = "AIza-SECRET-KEY-123"


@pytest.fixture
def gem(monkeypatch):
    """Patch llm._gemini; set gem.script = {model: result|Exception}. Records calls."""
    monkeypatch.setattr(llm, "GEMINI_KEY", KEY)
    monkeypatch.setattr(llm, "GEMINI_MODELS", ["primary", "fallback"])
    calls: list[str] = []

    class G:
        script: dict = {}

    def fake(model, system, prompt, schema):
        calls.append(model)
        r = G.script[model]
        if isinstance(r, Exception):
            raise r
        return r, {"tokens_in": 1, "tokens_out": 2}

    monkeypatch.setattr(llm, "_gemini", fake)
    G.calls = calls
    return G


def _http_err(code):
    url = f"https://generativelanguage.googleapis.com/v1beta/models/primary:generateContent?key={KEY}"
    req = httpx.Request("POST", url)
    return httpx.HTTPStatusError(f"Server error '{code}' for url '{url}'", request=req, response=httpx.Response(code, request=req))


def test_gemini_primary_success_no_fallback(gem):
    gem.script = {"primary": '{"a": 1}'}
    data, prov, model, usage = llm.generate_json("gemini", "s", "p", {})
    assert (data, prov, model) == ({"a": 1}, "gemini", "primary")
    assert gem.calls == ["primary"] and usage["tokens_out"] == 2 and "latency_ms" in usage


@pytest.mark.parametrize("err", [_http_err(503), _http_err(429), httpx.ReadTimeout("slow"), httpx.ConnectError("down"), ValueError("bad"), "not json{"])
def test_gemini_primary_fails_uses_fallback(gem, err):
    gem.script = {"primary": err, "fallback": '{"ok": true}'}
    data, prov, model, _ = llm.generate_json("gemini", "s", "p", {})
    assert (data, prov, model) == ({"ok": True}, "gemini", "fallback")
    assert gem.calls == ["primary", "fallback"]


def test_gemini_both_fail_raises_runtimeerror_without_leaking(gem):
    gem.script = {"primary": _http_err(503), "fallback": _http_err(429)}
    with pytest.raises(RuntimeError) as ei:
        llm.generate_json("gemini", "s", "p", {})
    msg = str(ei.value)
    assert "HTTPStatusError" in msg
    assert KEY not in msg and "googleapis" not in msg and "http" not in msg.lower().replace("httpstatuserror", "")
    assert gem.calls == ["primary", "fallback"]


def test_gemini_both_return_invalid_json(gem):
    gem.script = {"primary": "nope", "fallback": ""}
    with pytest.raises(RuntimeError, match="JSONDecodeError"):
        llm.generate_json("gemini", "s", "p", {})


def test_gemini_http_call_keeps_key_out_of_url_and_drops_thoughts(monkeypatch):
    monkeypatch.setattr(llm, "GEMINI_KEY", KEY)
    seen = {}

    def fake_post(url, headers=None, json=None, timeout=None):
        seen.update(url=url, headers=headers, json=json)
        body = {"candidates": [{"content": {"parts": [{"text": "pensée", "thought": True}, {"text": '{"x":'}, {"text": "1}"}]}}],
                "usageMetadata": {"promptTokenCount": 7, "candidatesTokenCount": 3}}
        return httpx.Response(200, json=body, request=httpx.Request("POST", url))

    monkeypatch.setattr(llm.httpx, "post", fake_post)
    text, usage = llm._gemini("m1", "sys", "prompt", {"type": "object"})
    assert text == '{"x":1}' and usage == {"tokens_in": 7, "tokens_out": 3}
    assert KEY not in seen["url"] and seen["url"].endswith("/models/m1:generateContent")
    assert seen["headers"] == {"x-goog-api-key": KEY}
    assert seen["json"]["generationConfig"]["responseJsonSchema"] == {"type": "object"}


def test_gemini_http_empty_candidates_gives_empty_text(monkeypatch):
    monkeypatch.setattr(llm.httpx, "post", lambda url, **k: httpx.Response(200, json={}, request=httpx.Request("POST", url)))
    assert llm._gemini("m", "s", "p", {})[0] == ""


def _ollama_post(monkeypatch, payload, status=200):
    monkeypatch.setattr(llm.httpx, "post", lambda url, **k: httpx.Response(status, json=payload, request=httpx.Request("POST", url)))


def test_local_success(monkeypatch):
    _ollama_post(monkeypatch, {"message": {"content": '{"a": 2}'}, "done_reason": "stop", "prompt_eval_count": 5, "eval_count": 6})
    data, prov, model, usage = llm.generate_json("local", "s", "p", {})
    assert (data, prov, model) == ({"a": 2}, "ollama", llm.OLLAMA_MODEL)
    assert usage["tokens_in"] == 5 and usage["tokens_out"] == 6 and "latency_ms" in usage


def test_local_truncated_output_raises(monkeypatch):
    _ollama_post(monkeypatch, {"message": {"content": '{"a":'}, "done_reason": "length"})
    with pytest.raises(ValueError, match="tronquée"):
        llm.generate_json("local", "s", "p", {})


def test_local_http_error_propagates(monkeypatch):
    _ollama_post(monkeypatch, {}, status=500)
    with pytest.raises(httpx.HTTPStatusError):
        llm.generate_json("local", "s", "p", {})


# ------------------------------------------------- enrich() orchestration

class FakeConn:
    def __init__(self):
        self.calls: list[tuple[str, tuple]] = []

    def execute(self, sql, params=()):
        self.calls.append((" ".join(sql.split()), params))
        return self

    def fetchone(self):
        return {"id": "ent-1", "created": False}  # created=False: no merge-suggestion query


SRC = {"id": "s1", "sensitivity": "public", "title": "T", "content_text": DOC + " " + "x" * 60}


def _no_llm(*a, **k):
    raise AssertionError("LLM must not be called")


def test_enrich_secret_skips_llm(monkeypatch):
    monkeypatch.setattr(llm, "generate_json", _no_llm)
    conn = FakeConn()
    enrich.enrich(conn, {**SRC, "sensitivity": "secret"})
    assert len(conn.calls) == 1 and "skipped" in conn.calls[0][0]


def test_enrich_short_text_skips_llm(monkeypatch):
    monkeypatch.setattr(llm, "generate_json", _no_llm)
    conn = FakeConn()
    enrich.enrich(conn, {**SRC, "content_text": "trop court"})
    assert len(conn.calls) == 1 and "skipped" in conn.calls[0][0]


def test_enrich_local_caps_high_confidence_to_medium(monkeypatch):
    monkeypatch.setattr(llm, "GEMINI_KEY", "")
    out = {"summary": "Fiche.", "entities": [ENT],
           "claims": [claim(confidence="high"), claim(confidence="low", attribute="b", quote="2,6 Go de RAM")]}
    monkeypatch.setattr(llm, "generate_json", lambda *a, **k: (out, "ollama", "qwen3:4b", {}))
    conn = FakeConn()
    enrich.enrich(conn, SRC)
    confs = [p[-1] for sql, p in conn.calls if sql.startswith("INSERT INTO claims")]
    assert confs == ["medium", "low"]


def test_enrich_gemini_keeps_high_confidence(monkeypatch):
    monkeypatch.setattr(llm, "GEMINI_KEY", "k")
    out = {"summary": "Fiche.", "entities": [ENT], "claims": [claim(confidence="high")]}
    monkeypatch.setattr(llm, "generate_json", lambda *a, **k: (out, "gemini", "m", {}))
    conn = FakeConn()
    enrich.enrich(conn, SRC)
    assert [p[-1] for sql, p in conn.calls if sql.startswith("INSERT INTO claims")] == ["high"]
