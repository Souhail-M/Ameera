import json

import pytest

import evaluate
import llm
import scoring
from criteria import parse_frontmatter, resolve_criteria, split_criteria_document
from evaluate import (
    EXPLANATION_SYSTEM,
    build_explanation_prompt,
    evidence_source_ids,
    extract_contradictions,
    load_candidates,
    run_evaluation,
    sensitivity_level,
    evaluation_sensitivity,
)

BODY = """---
category: llm-local
unknown_penalty: 0.25
hard_constraints:
  - { attribute: license, rule: "in [apache-2.0, mit]" }
dimensions:
  capability: { weight: 100, attributes: [ { name: french_quality, direction: higher } ] }
profiles:
  best: { capability: 100 }
---
## Ce qui compte
La qualité française prime.
"""

EVAL = {
    "id": "e1", "category_id": "cat1", "criteria_revision_id": "rev1", "profile": "best",
    "run_state": "queued", "parsed": None, "body_md": BODY, "status": "draft", "scores": {},
}


def claim_row(cid, entity_id, attr, value_text=None, value_num=None, **kw):
    base = {
        "id": cid, "entity_id": entity_id, "attribute": attr, "value_text": value_text, "value_num": value_num,
        "unit": None, "source_id": "src-1", "evidence_kind": "docs", "confidence": "high",
        "valid_from": None, "valid_to": None, "recorded_at": "2026-01-01T00:00:00Z", "status": "active",
        "source_title": "Doc 1", "source_url": "https://example.test/1", "source_sensitivity": "public",
    }
    base.update(kw)
    return base


class FakeConn:
    def __init__(self, evaluation=None, criteria_sensitivity="public", entities=(), accepted=(),
                 claims=(), previous=None):
        self.evaluation = evaluation
        self.criteria_sensitivity = criteria_sensitivity
        self.entities = list(entities)
        self.accepted = list(accepted)
        self.claims = list(claims)
        self.previous = previous
        self.calls = []
        self.commits = 0
        self.rollbacks = 0
        self._sql = ""
        self._params = ()

    def execute(self, sql, params=()):
        self._sql = " ".join(sql.split())
        self._params = params
        self.calls.append((self._sql, params))
        return self

    def fetchone(self):
        s = self._sql
        if s.startswith("SELECT e.*, c.criteria_sensitivity"):
            if self.evaluation is None:
                return None
            return {**self.evaluation, "criteria_sensitivity": self.criteria_sensitivity}
        if s.startswith("SELECT id FROM evaluations WHERE id="):
            return {"id": self.evaluation["id"]} if self.evaluation else None
        if s.startswith("SELECT scores->>'winner'"):
            return {"winner": self.previous} if self.previous is not None else None
        return None

    def fetchall(self):
        s = self._sql
        if s.startswith("SELECT id, canonical_name, slug, kind, status, merged_into_id FROM entities"):
            return list(self.entities)
        if s.startswith("SELECT e.id FROM category_entities"):
            return list(self.accepted)
        if s.startswith("SELECT cl.id, cl.entity_id"):
            return [c for c in self.claims if c.get("status", "active") == "active"]
        return []

    def commit(self):
        self.commits += 1

    def rollback(self):
        self.rollbacks += 1

    def calls_starting(self, prefix):
        return [(s, p) for s, p in self.calls if s.startswith(prefix)]


def default_entities():
    return [
        {"id": "root-1", "canonical_name": "Alpha", "slug": "alpha", "kind": "model",
         "status": "accepted", "merged_into_id": None},
        {"id": "merged-1", "canonical_name": "Alpha Old", "slug": "alpha-old", "kind": "model",
         "status": "merged", "merged_into_id": "root-1"},
        {"id": "child-1", "canonical_name": "Alpha Alias", "slug": "alpha-alias", "kind": "model",
         "status": "merged", "merged_into_id": "merged-1"},
        {"id": "root-2", "canonical_name": "Beta", "slug": "beta", "kind": "model",
         "status": "accepted", "merged_into_id": None},
        {"id": "rej-1", "canonical_name": "Rejected", "slug": "rej", "kind": "model",
         "status": "rejected", "merged_into_id": None},
        {"id": "cyc-a", "canonical_name": "Cycle A", "slug": "cycle-a", "kind": "model",
         "status": "merged", "merged_into_id": "cyc-b"},
        {"id": "cyc-b", "canonical_name": "Cycle B", "slug": "cycle-b", "kind": "model",
         "status": "merged", "merged_into_id": "cyc-a"},
    ]


def default_accepted():
    return [{"id": "root-1"}, {"id": "root-2"}, {"id": "rej-1"}, {"id": "cyc-a"}]


def default_claims():
    return [
        claim_row("cl-1", "root-1", "license", "mit"),
        claim_row("cl-2", "root-1", "french_quality", value_num=8, valid_from="2026-01-01T00:00:00Z"),
        claim_row("cl-3", "merged-1", "french_quality", value_num=9.5, valid_from="2026-02-01T00:00:00Z"),
        claim_row("cl-4", "child-1", "license", "gpl", confidence="low"),
        claim_row("cl-5", "root-2", "license", "mit", source_id="src-2", source_title="Doc 2"),
        claim_row("cl-6", "root-2", "french_quality", value_num=5, source_id="src-2", source_title="Doc 2"),
        claim_row("cl-7", "rej-1", "french_quality", value_num=100),
        claim_row("cl-8", "root-2", "french_quality", value_num=1, status="superseded", valid_from="2026-03-01T00:00:00Z"),
    ]


def make_conn(**kw):
    kwargs = {
        "evaluation": dict(EVAL), "entities": default_entities(), "accepted": default_accepted(),
        "claims": default_claims(),
    }
    kwargs.update(kw)
    return FakeConn(**kwargs)


def final_update(calls):
    found = calls.calls_starting("UPDATE evaluations SET candidate_entity_ids")
    assert len(found) == 1, found
    return found[0]


# ----------------------------------------------------------------- criteria parsing

def test_split_criteria_document_frontmatter_and_prose():
    fm, prose = split_criteria_document(BODY)
    assert fm["category"] == "llm-local" and fm["unknown_penalty"] == 0.25
    assert prose == "## Ce qui compte\nLa qualité française prime."
    assert parse_frontmatter(BODY) == fm


def test_split_criteria_document_tolerates_malformed():
    assert split_criteria_document(None) == ({}, "")
    assert split_criteria_document(123) == ({}, "")
    assert split_criteria_document("just prose") == ({}, "just prose")
    assert split_criteria_document("---\ncategory: [bad\n---\nprose") == ({}, "prose")
    assert split_criteria_document("---\n- a\n- b\n---\nprose") == ({}, "prose")
    assert split_criteria_document("---\ncategory: x\nno closing") == ({}, "")
    assert split_criteria_document("\n\n---\ncategory: x\n---\nbody\n---\nmore") == (
        {"category": "x"}, "body\n---\nmore")


def test_resolve_criteria_prefers_valid_parsed_else_parses_body():
    parsed = {"dimensions": {"cap": {"weight": 100, "attributes": [{"name": "x", "direction": "higher"}]}},
              "profiles": {"p": {"cap": 100}}}
    other_body = BODY.replace("french_quality", "other_attr")
    crit, prose = resolve_criteria(parsed, other_body)
    assert crit is parsed and prose.startswith("## Ce qui compte")
    # parsed as JSON string works
    crit2, _ = resolve_criteria(json.dumps(parsed), other_body)
    assert crit2 == parsed
    # missing required keys -> fallback to body frontmatter
    crit3, _ = resolve_criteria({"dimensions": parsed["dimensions"]}, other_body)
    assert "profiles" in crit3 and "french_quality" not in json.dumps(crit3)
    assert crit3["dimensions"]["capability"]["attributes"][0]["name"] == "other_attr"
    # malformed parsed -> fallback
    crit4, _ = resolve_criteria("{not json", BODY)
    assert crit4["dimensions"]["capability"]["attributes"][0]["name"] == "french_quality"
    crit5, _ = resolve_criteria(["x"], BODY)
    assert crit5["category"] == "llm-local"


# ----------------------------------------------------------------- contradictions

def test_extract_contradictions_strip_markdown_and_dedupe():
    text = "\n".join([
        "Intro sans contradiction.",
        "Une phrase qui mentionne Contradiction mais pas en début.",
        "Contradiction : la prose dit 50 % mais le YAML dit 70 %.",
        "- **Contradiction :** la prose baisse le coût.",
        "* Contradiction: autre style de puce",
        "### Contradiction : titre markdown",
        "> Contradiction : citation",
        "  `contradiction : en minuscules`",
        "- **Contradiction :** la prose baisse le coût.",  # duplicate
    ])
    out = extract_contradictions(text)
    assert out == [
        "Contradiction : la prose dit 50 % mais le YAML dit 70 %.",
        "Contradiction : la prose baisse le coût.",
        "Contradiction: autre style de puce",
        "Contradiction : titre markdown",
        "Contradiction : citation",
        "contradiction : en minuscules",
    ]
    assert extract_contradictions(None) == []
    assert extract_contradictions("rien") == []


def test_extract_contradictions_capped_at_10():
    text = "\n".join(f"Contradiction : cas {i}" for i in range(15))
    assert len(extract_contradictions(text)) == 10


# ----------------------------------------------------------------- sensitivity / sources

def test_sensitivity_max_and_evidence_ids():
    assert sensitivity_level("public") == 0 and sensitivity_level("private") == 1
    assert sensitivity_level("secret") == 2 and sensitivity_level("weird") == 1
    assert sensitivity_level(None) == 1
    result = {
        "candidates": [
            {"chosen_claims": {
                "a": {"source_id": "s2", "source_sensitivity": "public"},
                "b": {"source_id": "s1", "source_sensitivity": "private"},
                "c": {"source_id": None, "source_sensitivity": None},
            }},
            {"chosen_claims": {"d": {"source_id": "s2", "source_sensitivity": "public"}}},
            {"chosen_claims": {"e": {"source_id": "s3", "source_sensitivity": None}}},
        ]
    }
    assert evidence_source_ids(result) == ["s1", "s2", "s3"]
    assert evaluation_sensitivity("public", result) == "private"
    assert evaluation_sensitivity("private", result) == "private"
    assert evaluation_sensitivity("public", {"candidates": []}) == "public"
    secret = {"candidates": [{"chosen_claims": {"a": {"source_id": "s1", "source_sensitivity": "secret"}}}]}
    assert evaluation_sensitivity("public", secret) == "secret"
    no_source = {"candidates": [{"chosen_claims": {"a": {"source_id": None, "source_sensitivity": None}}}]}
    assert evaluation_sensitivity("public", no_source) == "public"


# ----------------------------------------------------------------- prompt building

def synthetic_result(n_cands=1, n_claims=15, title_len=20):
    cands = []
    for i in range(n_cands):
        chosen = {}
        for j in range(n_claims):
            chosen[f"attr_{j}"] = {
                "attribute": f"attr_{j}", "value_num": j if j % 2 == 0 else None,
                "value_text": None if j % 2 == 0 else f"text{j}", "unit": "ms" if j % 2 == 0 else None,
                "confidence": "high", "evidence_kind": "docs", "source_id": f"s{j}",
                "source_title": "T" * title_len, "source_sensitivity": "public",
            }
        cands.append({
            "entity_id": f"id-{i}", "name": f"Cand {i}", "slug": f"cand-{i}", "kind": "model",
            "eligible": i != 1, "eliminated_by": {"attribute": "license", "rule": "in [mit]", "value": "gpl"}
            if i == 1 else None,
            "total": 90.0 if i == 0 else None, "coverage": 0.8, "missing": ["ram_gb", "price_eur"],
            "dimensions": {"capability": {"weight": 100.0, "score": 0.9, "attributes": {}}},
            "hard_constraints": [], "chosen_claims": chosen, "claims": [], "warnings": [],
        })
    return {
        "profile": "best", "verdict": "keep", "winner": "id-0", "confidence": "high",
        "unknown_penalty": 0.25, "profile_weights": {"capability": 70.0, "cost": 30.0},
        "ranking": [f"id-{i}" for i in range(n_cands) if i != 1],
        "candidate_ids": [f"id-{i}" for i in range(n_cands)], "candidates": cands,
        "reason": "Cand 0 en tête.",
    }


def test_explanation_system_prompt_is_anti_injection_and_yaml_wins():
    assert "DONNÉE" in EXPLANATION_SYSTEM
    assert "YAML" in EXPLANATION_SYSTEM and "Contradiction" in EXPLANATION_SYSTEM
    assert "ne le modifie jamais" in EXPLANATION_SYSTEM


def test_build_prompt_contents_and_caps():
    result = synthetic_result()
    prose = "P" * 2500
    prompt = build_explanation_prompt(result, {"hard_constraints": [{"attribute": "license", "rule": "in [mit]"}]}, prose)
    assert "P" * 2000 in prompt and "P" * 2001 not in prompt
    assert "unknown_penalty : 0.25" in prompt
    assert "capability=70.0" in prompt and "cost=30.0" in prompt
    assert "score 90.0/100" in prompt and "couverture 0.8" in prompt
    assert "ram_gb, price_eur" in prompt
    assert "license in [mit]" in prompt
    assert "attr_0 = 0 ms" in prompt and "confiance=high" in prompt
    assert "preuve=docs" in prompt and "source=" in prompt
    assert "DONNÉE" in prompt and "<prose>" in prompt and "<claims>" in prompt
    # 15 chosen claims but only 10 per candidate
    assert prompt.count("  - attr_") == 10


def test_build_prompt_eliminated_and_missing_and_claims_total_cap():
    result = synthetic_result(n_cands=6, n_claims=10, title_len=150)
    prompt = build_explanation_prompt(result, {}, "")
    assert "ÉLIMINÉ" in prompt and "license in [mit]" in prompt and "valeur gpl" in prompt
    assert "manquants: ram_gb, price_eur" in prompt
    start = prompt.index("<claims>") + len("<claims>\n")
    end = prompt.index("\n</claims>")
    block = prompt[start:end]
    assert len(block) <= 6000
    # prose absent when empty
    assert "<prose>" not in prompt


def test_build_prompt_works_with_scoring_output():
    crit = {"unknown_penalty": 0.25, "hard_constraints": [{"attribute": "license", "rule": "in [mit]"}],
            "dimensions": {"cap": {"weight": 100, "attributes": [{"name": "q", "direction": "higher"}]}},
            "profiles": {"p": {"cap": 100}}}
    cands = [{"id": "a", "name": "Alpha", "slug": "a", "kind": "model", "claims": [
        {"id": "c1", "attribute": "license", "value_text": "mit", "confidence": "high"},
        {"id": "c2", "attribute": "q", "value_num": 8, "confidence": "high", "source_title": "Doc"},
    ]}]
    result = scoring.evaluate_profile(crit, "p", cands)
    prompt = build_explanation_prompt(result, crit, "Prose libre.")
    assert "Alpha" in prompt and "q = 8" in prompt and "Prose libre." in prompt


# ----------------------------------------------------------------- candidate loading

def test_load_candidates_resolves_merged_chain_and_skips_rejected_and_cycles():
    conn = FakeConn(entities=default_entities(), accepted=default_accepted(), claims=default_claims())
    candidates = load_candidates(conn, "cat1")
    assert [c["id"] for c in candidates] == ["root-1", "root-2"]  # sorted by name; rejected/cycles skipped
    alpha = candidates[0]
    assert alpha["name"] == "Alpha" and alpha["slug"] == "alpha"
    # claims of root-1 + merged-1 + child-1, not rejected entity or superseded claim
    assert {c["id"] for c in alpha["claims"]} == {"cl-1", "cl-2", "cl-3", "cl-4"}
    assert {c["id"] for c in candidates[1]["claims"]} == {"cl-5", "cl-6"}
    # last query used all effective members and active status filter
    claims_sql, claims_params = conn.calls_starting("SELECT cl.id")[0]
    assert "cl.status = 'active'" in claims_sql
    assert set(claims_params[0]) == {"root-1", "merged-1", "child-1", "root-2"}


def test_load_candidates_empty_when_no_entities_or_accepted():
    assert load_candidates(FakeConn(), "cat1") == []
    conn = FakeConn(entities=default_entities(), accepted=[])
    assert load_candidates(conn, "cat1") == []


# ----------------------------------------------------------------- orchestration

def _patch_llm(monkeypatch, *, route="local", text="Explication.", provider="local", model="LFM3", usage=None,
               raise_exc=None):
    captured = {}

    def fake_route(sensitivity):
        captured["route_arg"] = sensitivity
        return None if route is None else route

    def fake_generate(prov, system, prompt, max_out=700):
        captured.update(provider=prov, system=system, prompt=prompt, max_out=max_out)
        if raise_exc is not None:
            raise raise_exc
        return text, provider if provider else prov, model, usage if usage is not None else {
            "tokens_in": 11, "tokens_out": 22, "latency_ms": 33}

    monkeypatch.setattr(llm, "route", fake_route)
    monkeypatch.setattr(llm, "generate_text", fake_generate)
    return captured


def test_run_evaluation_success_persists_scores_and_explanation(monkeypatch):
    captured = _patch_llm(monkeypatch, route="local", text=(
        "Alpha gagne grâce à sa qualité.\n"
        "- **Contradiction :** la prose préfère Beta mais le YAML donne 100 à la capacité."
    ), provider="local", model="LFM3", usage={"tokens_in": 11, "tokens_out": 22, "latency_ms": 33})
    conn = make_conn()
    assert run_evaluation(conn, "e1") is True
    assert conn.commits >= 2

    updates = conn.calls_starting("UPDATE evaluations SET run_state='running'")
    assert len(updates) == 1
    assert expected_first_commit_before_final(conn)

    final_sql, params = final_update(conn)
    candidate_ids, scores_json, verdict, confidence, source_ids, contradictions_json, rationale, exp_provider, model, eid = params
    assert candidate_ids == ["root-1", "root-2"]
    scores = scores_json.obj
    assert scores["winner"] == "root-1" and scores["verdict"] == "keep"
    assert scores["confidence"] == "high" and scores["profile"] == "best"
    assert scores["profile_weights"] == {"capability": 100.0}
    assert scores["candidate_ids"] == ["root-1", "root-2"]
    alpha = scores["candidates"][0]
    assert alpha["entity_id"] == "root-1"
    # merged member's claim is chosen (french_quality 9.5), rejected/superseded excluded
    assert alpha["chosen_claims"]["french_quality"]["id"] == "cl-3"
    assert alpha["chosen_claims"]["license"]["id"] == "cl-1"
    assert {c["id"] for c in alpha["claims"]} == {"cl-1", "cl-2", "cl-3", "cl-4"}
    assert scores["ranking"] == ["root-1", "root-2"]
    assert verdict == "keep" and confidence == "high"
    assert source_ids == ["src-1", "src-2"]
    assert contradictions_json.obj == [
        "Contradiction : la prose préfère Beta mais le YAML donne 100 à la capacité."
    ]
    assert "Alpha gagne" in rationale
    assert exp_provider == "local" and model == "LFM3" and eid == "e1"
    assert "verified_by_eval=false" in final_sql and "run_state='done'" in final_sql

    assert captured["route_arg"] == "public"  # criteria public + all claims public
    assert "La qualité française prime." in captured["prompt"]
    assert "Alpha" in captured["prompt"]
    assert captured["max_out"] == 700
    runs = conn.calls_starting("INSERT INTO runs")
    assert len(runs) == 1
    assert runs[0][1] == ("local", "LFM3", 11, 22, 33)
    assert "'ok'" in runs[0][0]


def expected_first_commit_before_final(conn) -> bool:
    # early UPDATE running happens before the final update in the same call log order
    run_idx = next(i for i, (s, _) in enumerate(conn.calls) if s.startswith("UPDATE evaluations SET run_state='running'"))
    final_idx = next(i for i, (s, _) in enumerate(conn.calls) if s.startswith("UPDATE evaluations SET candidate_entity_ids"))
    return run_idx < final_idx


def test_run_evaluation_secret_skips_llm(monkeypatch):
    captured = _patch_llm(monkeypatch, route=None)
    claims = default_claims()
    claims[0]["source_sensitivity"] = "secret"  # chosen license claim is secret
    conn = make_conn(claims=claims)
    assert run_evaluation(conn, "e1") is True
    assert captured["route_arg"] == "secret"
    assert "prompt" not in captured  # generate_text never called
    final_sql, params = final_update(conn)
    rationale, exp_provider, model, contradictions = params[6], params[7], params[8], params[5]
    assert rationale.endswith("Explication LLM indisponible (source secrète).")
    assert exp_provider == "none" and model is None and contradictions.obj == []
    assert not conn.calls_starting("INSERT INTO runs")
    assert "run_state='done'" in final_sql


def test_run_evaluation_llm_failure_still_completes(monkeypatch):
    captured = _patch_llm(monkeypatch, route="local", raise_exc=RuntimeError("panne locale"))
    conn = make_conn()
    assert run_evaluation(conn, "e1") is True
    assert captured["route_arg"] == "public"
    final_sql, params = final_update(conn)
    rationale, exp_provider, model, contradictions = params[6], params[7], params[8], params[5]
    assert "(explication LLM indisponible)" in rationale
    assert rationale != "panne locale" and "panne" not in rationale
    assert exp_provider == "none" and model is None and contradictions.obj == []
    assert "run_state='done'" in final_sql and "verified_by_eval=false" in final_sql
    runs = conn.calls_starting("INSERT INTO runs")
    assert len(runs) == 1
    assert runs[0][1][0] == "local" and runs[0][1][1] == llm.OLLAMA_MODEL
    assert "'error'" in runs[0][0]


def test_run_evaluation_provider_from_claim_sensitivity_private(monkeypatch):
    captured = _patch_llm(monkeypatch, route="local", text="OK.")
    claims = default_claims()
    claims[4]["source_sensitivity"] = "private"  # root-2 license claim
    conn = make_conn(claims=claims)
    assert run_evaluation(conn, "e1") is True
    assert captured["route_arg"] == "private"


def test_run_evaluation_uses_previous_winner_for_switch(monkeypatch):
    _patch_llm(monkeypatch, route="local", text="OK.")
    conn = make_conn(previous="root-2")
    assert run_evaluation(conn, "e1") is True
    _, params = final_update(conn)
    scores = params[1].obj
    assert scores["winner"] == "root-1" and scores["verdict"] == "switch"
    prev_call = conn.calls_starting("SELECT scores->>'winner'")
    assert len(prev_call) == 1
    assert "run_state = 'done'" in prev_call[0][0] and "id <> %s" in prev_call[0][0]


def test_run_evaluation_parsed_criteria_preferred_and_uses_prose(monkeypatch):
    captured = _patch_llm(monkeypatch, route="local", text="OK.")
    parsed = {
        "unknown_penalty": 0.5,
        "hard_constraints": [],
        "dimensions": {"cap": {"weight": 100, "attributes": [{"name": "french_quality", "direction": "higher"}]}},
        "profiles": {"best": {"cap": 100}},
    }
    conn = make_conn()
    conn.evaluation = {**EVAL, "parsed": parsed}
    assert run_evaluation(conn, "e1") is True
    _, params = final_update(conn)
    scores = params[1].obj
    assert scores["unknown_penalty"] == 0.5
    assert "La qualité française prime." in captured["prompt"]


def test_run_evaluation_running_state_allowed_and_missing_or_done_skipped(monkeypatch):
    monkeypatch.setattr(llm, "route", lambda s: "local")
    monkeypatch.setattr(llm, "generate_text", lambda *a, **k: ("ok", "local", "m", {}))
    # missing row
    conn = FakeConn(evaluation=None)
    assert run_evaluation(conn, "e1") is False and conn.commits == 0
    # done row -> skipped safely
    conn = make_conn()
    conn.evaluation = {**EVAL, "run_state": "done"}
    assert run_evaluation(conn, "e1") is False and conn.commits == 0
    # error row -> skipped
    conn = make_conn()
    conn.evaluation = {**EVAL, "run_state": "error"}
    assert run_evaluation(conn, "e1") is False and conn.commits == 0
    # running row (leased retry) is allowed
    conn = make_conn()
    conn.evaluation = {**EVAL, "run_state": "running"}
    assert run_evaluation(conn, "e1") is True


def test_run_evaluation_candidate_ids_persist_all_effective_candidates_even_eliminated(monkeypatch):
    _patch_llm(monkeypatch, route="local", text="OK.")
    claims = default_claims()
    claims[4]["value_text"] = "gpl"  # Beta license gpl -> eliminated, still candidate_entity_ids includes it
    conn = make_conn(claims=claims)
    assert run_evaluation(conn, "e1") is True
    sql, params = final_update(conn)
    assert params[0] == ["root-1", "root-2"]
    scores = params[1].obj
    beta = scores["candidates"][1]
    assert beta["entity_id"] == "root-2" and beta["eligible"] is False and beta["total"] is None
    assert params[2] == "keep"
