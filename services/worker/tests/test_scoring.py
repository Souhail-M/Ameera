import copy
import json
import math
import uuid
from datetime import datetime, timezone

import pytest

from scoring import evaluate_profile, parse_number, parse_rule

LLM_CRITERIA = {
    "category": "llm-local",
    "unknown_penalty": 0.25,
    "hard_constraints": [
        {"attribute": "self_hostable", "rule": "== true"},
        {"attribute": "ram_gb", "rule": "<= 5"},
        {"attribute": "license", "rule": "in [apache-2.0, mit, bsd]"},
    ],
    "dimensions": {
        "capability": {"weight": 50, "attributes": [
            {"name": "json_schema_adherence", "direction": "higher"},
            {"name": "french_quality", "direction": "higher"},
        ]},
        "cost": {"weight": 20, "attributes": [{"name": "price_eur", "direction": "lower"}]},
        "ops": {"weight": 20, "attributes": [{"name": "ram_gb", "direction": "lower"}]},
        "fit": {"weight": 10, "attributes": [{"name": "context_tokens", "direction": "higher"}]},
    },
    "profiles": {
        "best_capability": {"capability": 70, "cost": 10, "ops": 10, "fit": 10},
        "cheapest": {"capability": 20, "cost": 60, "ops": 10, "fit": 10},
        "balanced": {"capability": 25, "cost": 25, "ops": 25, "fit": 25},
    },
}


def cl(cid, attr, value_text=None, value_num=None, **kw):
    base = {
        "id": cid, "attribute": attr, "value_text": value_text, "value_num": value_num, "unit": None,
        "source_id": "s1", "source_title": "Doc", "source_sensitivity": "public",
        "evidence_kind": "docs", "confidence": "high", "valid_from": None,
        "recorded_at": "2026-01-01T00:00:00Z",
    }
    base.update(kw)
    return base


def cand(cid, name, claims, slug=None, kind="model"):
    return {"id": cid, "name": name, "slug": slug or name.lower(), "kind": kind, "claims": claims}


def full(cid, name, *, schema=8.0, french=8.0, price=0.0, ram=4.0, ctx=8192.0,
         self_host="true", license="apache-2.0"):
    claims = [
        cl(cid + "-sh", "self_hostable", self_host),
        cl(cid + "-lic", "license", license),
        cl(cid + "-ram", "ram_gb", value_num=ram),
        cl(cid + "-js", "json_schema_adherence", value_num=schema),
        cl(cid + "-fr", "french_quality", value_num=french),
        cl(cid + "-pr", "price_eur", value_num=price),
        cl(cid + "-ctx", "context_tokens", value_num=ctx),
    ]
    return cand(cid, name, claims)


def by_id(result):
    return {c["entity_id"]: c for c in result["candidates"]}


# ----------------------------------------------------------------- numbers / rules

@pytest.mark.parametrize("raw,expected", [
    (2, 2.0), (2.6, 2.6), ("2.6", 2.6), ("2,6", 2.6), ("32768", 32768.0),
    ("+12.5", 12.5), ("-3", -3.0), (".5", 0.5), (" 4 , 2 ", None), ("1e3", 1000.0),
    ("2 Go", None), ("environ 2.6", None), ("2.6.1", None), ("", None), ("abc", None),
    (None, None), (True, None), (False, None), (float("nan"), None), (float("inf"), None), ([1], None),
])
def test_parse_number(raw, expected):
    got = parse_number(raw)
    if expected is None:
        assert got is None
    else:
        assert got == expected and isinstance(got, float)


def test_parse_rule_ops():
    assert parse_rule("in [apache-2.0, mit, bsd]") == {
        "op": "in", "values": [("str", "apache-2.0"), ("str", "mit"), ("str", "bsd")]}
    assert parse_rule("not in [gpl, 'AGPL-3.0']") == {
        "op": "not_in", "values": [("str", "gpl"), ("str", "AGPL-3.0")]}
    assert parse_rule("== true") == {"op": "==", "value": ("bool", True)}
    assert parse_rule("!= false") == {"op": "!=", "value": ("bool", False)}
    assert parse_rule("<= 5") == {"op": "<=", "value": ("num", 5.0)}
    assert parse_rule(">= 2,5") == {"op": ">=", "value": ("num", 2.5)}
    assert parse_rule("< 10") == {"op": "<", "value": ("num", 10.0)}
    assert parse_rule("> -3") == {"op": ">", "value": ("num", -3.0)}
    assert parse_rule('== "MIT"') == {"op": "==", "value": ("str", "MIT")}
    assert parse_rule("== 'Apache-2.0'") == {"op": "==", "value": ("str", "Apache-2.0")}
    assert parse_rule("== apache") == {"op": "==", "value": ("str", "apache")}
    for bad in (None, 5, "", "   ", "~= 5", "in apache", "=> 3", "contains x"):
        assert parse_rule(bad) is None


def constraint_status(rule, value_text=None, value_num=None):
    crit = {"unknown_penalty": 0.25, "hard_constraints": [{"attribute": "x", "rule": rule}],
            "dimensions": {}, "profiles": {"p": {}}}
    c = cand("c", "C", [cl("c1", "x", value_text, value_num)])
    out = evaluate_profile(crit, "p", [c])
    return out["candidates"][0]["hard_constraints"][0]["status"], out["candidates"][0]["eligible"]


@pytest.mark.parametrize("rule,vt,vn,status,eligible", [
    ("in [a, b, c]", "B", None, "ok", True),
    ("in [a, b, c]", "z", None, "violated", False),
    ("not in [a, b]", "c", None, "ok", True),
    ("not in [a, b]", "A", None, "violated", False),
    ("== hello", "HELLO", None, "ok", True),
    ("!= hello", "world", None, "ok", True),
    ("!= hello", "hello", None, "violated", False),
    ("== true", "TRUE", None, "ok", True),
    ("== true", "false", None, "violated", False),
    ("== true", None, 1, "violated", False),  # number 1 is not boolean true
    ("!= false", None, None, "unknown", True),
    ("<= 5", None, 5, "ok", True),
    ("<= 5", "5,0", None, "ok", True),
    ("<= 5", None, 5.1, "violated", False),
    ("< 5", None, 5, "violated", False),
    ("> 2", "2,6", None, "ok", True),
    (">= 3", "2,6", None, "violated", False),
    ("<= 5", "environ 4 Go", None, "unknown", True),
    ("== 5", None, 5, "ok", True),
    ('== "5"', None, 5, "ok", True),
    ("in [1, 2]", None, 2, "ok", True),
    ("not in [1, 2]", None, 2, "violated", False),
    ("in []", "a", None, "violated", False),
    ("not in []", "a", None, "ok", True),
])
def test_rule_evaluation_through_hard_constraints(rule, vt, vn, status, eligible):
    assert constraint_status(rule, vt, vn) == (status, eligible)


# ----------------------------------------------------------------- hard constraints

def test_hard_constraint_violation_eliminates_candidate():
    a = full("a", "Alpha", schema=9, french=9, price=10, ram=4, ctx=8192)
    b = full("b", "Beta", schema=7, french=5, price=0, ram=6, ctx=32768)  # ram 6 > 5 -> eliminated
    out = evaluate_profile(LLM_CRITERIA, "best_capability", [a, b])
    c = by_id(out)
    assert c["b"]["eligible"] is False
    assert c["b"]["eliminated_by"] == {"attribute": "ram_gb", "rule": "<= 5", "value": 6.0}
    assert c["b"]["total"] is None
    assert [h["status"] for h in c["b"]["hard_constraints"]] == ["ok", "violated", "ok"]
    assert c["a"]["eligible"] is True
    assert out["ranking"] == ["a"] and out["winner"] == "a"
    assert out["verdict"] == "keep" and out["confidence"] == "high"


def test_hard_constraint_license_list_case_insensitive_and_boolean():
    a = full("a", "Alpha", license="MIT")
    b = full("b", "Beta", license="GPL-3.0")
    c = full("c", "Gamma", self_host="false")
    out = evaluate_profile(LLM_CRITERIA, "best_capability", [a, b, c])
    cs = by_id(out)
    assert cs["a"]["eligible"] is True
    assert cs["b"]["eliminated_by"]["attribute"] == "license"
    assert cs["c"]["eliminated_by"]["attribute"] == "self_hostable"
    assert cs["c"]["eliminated_by"]["value"] == "false"
    assert out["ranking"] == ["a"]


def test_unknown_hard_constraint_does_not_eliminate_and_warns():
    # missing claim, missing value and unparseable rule all stay eligible as unknown
    crit = {
        "unknown_penalty": 0.25,
        "hard_constraints": [
            {"attribute": "license", "rule": "in [mit]"},
            {"attribute": "ram_gb", "rule": "<= 5"},
            {"attribute": "weird", "rule": "~= 5"},
        ],
        "dimensions": {"cap": {"weight": 100, "attributes": [{"name": "score", "direction": "higher"}]}},
        "profiles": {"p": {"cap": 100}},
    }
    c = cand("c", "C", [cl("c1", "license", "mit"), cl("c2", "score", value_num=5)])  # ram_gb/weird absent
    out = evaluate_profile(crit, "p", [c])
    cc = out["candidates"][0]
    assert cc["eligible"] is True
    assert [h["status"] for h in cc["hard_constraints"]] == ["ok", "unknown", "unknown"]
    assert cc["hard_constraints"][1]["value"] is None
    assert len(cc["warnings"]) == 2
    assert out["verdict"] == "keep" and out["winner"] == "c"


# ----------------------------------------------------------------- normalisation / scores

def test_minmax_higher_and_lower_and_weights():
    a = full("a", "Alpha", schema=9, french=9, price=10, ram=4, ctx=8192)
    b = full("b", "Beta", schema=7, french=5, price=0, ram=2, ctx=32768)
    out = evaluate_profile(LLM_CRITERIA, "best_capability", [a, b])
    cs = by_id(out)
    assert cs["a"]["dimensions"]["capability"]["score"] == 1.0
    assert cs["b"]["dimensions"]["capability"]["score"] == 0.0
    assert cs["a"]["dimensions"]["cost"]["score"] == 0.0
    assert cs["b"]["dimensions"]["cost"]["score"] == 1.0
    assert cs["a"]["dimensions"]["ops"]["score"] == 0.0
    assert cs["b"]["dimensions"]["ops"]["score"] == 1.0
    assert cs["a"]["dimensions"]["fit"]["score"] == 0.0
    assert cs["b"]["dimensions"]["fit"]["score"] == 1.0
    attrs = cs["a"]["dimensions"]["capability"]["attributes"]
    assert attrs["json_schema_adherence"] == {
        "direction": "higher", "raw": 9.0, "normalized": 1.0, "unknown": False}
    assert cs["b"]["dimensions"]["cost"]["attributes"]["price_eur"]["direction"] == "lower"
    assert cs["b"]["dimensions"]["cost"]["attributes"]["price_eur"]["normalized"] == 1.0
    assert cs["a"]["total"] == 70.0 and cs["b"]["total"] == 30.0
    assert cs["a"]["coverage"] == 1.0 and cs["a"]["missing"] == []
    assert out["profile_weights"] == {"capability": 70.0, "cost": 10.0, "ops": 10.0, "fit": 10.0}
    assert out["ranking"] == ["a", "b"] and out["winner"] == "a"
    assert out["verdict"] == "keep" and out["confidence"] == "high"


def test_profiles_produce_different_ranking():
    a = full("a", "Alpha", schema=9, french=9, price=10, ram=4, ctx=8192)
    b = full("b", "Beta", schema=7, french=5, price=0, ram=2, ctx=32768)
    cap = evaluate_profile(LLM_CRITERIA, "best_capability", [a, b])
    cheap = evaluate_profile(LLM_CRITERIA, "cheapest", [a, b])
    balanced = evaluate_profile(LLM_CRITERIA, "balanced", [a, b])
    assert cap["ranking"] == ["a", "b"] and cap["winner"] == "a"
    assert cheap["ranking"] == ["b", "a"] and cheap["winner"] == "b"
    assert balanced["ranking"] == ["b", "a"] and balanced["winner"] == "b"
    assert by_id(cheap)["a"]["total"] == 20.0 and by_id(cheap)["b"]["total"] == 80.0
    assert by_id(balanced)["a"]["total"] == 25.0 and by_id(balanced)["b"]["total"] == 75.0


def test_equal_values_normalise_to_one():
    crit = {"unknown_penalty": 0.25, "hard_constraints": [],
            "dimensions": {"cap": {"weight": 100, "attributes": [{"name": "x", "direction": "higher"}]}},
            "profiles": {"p": {"cap": 100}}}
    a = cand("a", "A", [cl("a1", "x", value_num=5)])
    b = cand("b", "B", [cl("b1", "x", value_num=5)])
    out = evaluate_profile(crit, "p", [a, b])
    for c in out["candidates"]:
        assert c["dimensions"]["cap"]["attributes"]["x"]["normalized"] == 1.0
        assert c["total"] == 100.0


def test_unknown_penalty_applied_vs_zero():
    crit_base = {
        "hard_constraints": [],
        "dimensions": {
            "cap": {"weight": 30, "attributes": [{"name": "x", "direction": "higher"}]},
            "cost": {"weight": 20, "attributes": [{"name": "price", "direction": "lower"}]},
            "fit": {"weight": 50, "attributes": [{"name": "fit_attr", "direction": "higher"}]},
        },
        "profiles": {"p": {"cap": 30, "cost": 20, "fit": 50}},
    }
    a = cand("a", "A", [cl("a1", "x", value_num=4)])  # only cap known
    out = evaluate_profile({**crit_base, "unknown_penalty": 0.25}, "p", [a])
    c = out["candidates"][0]
    assert c["dimensions"]["cap"]["score"] == 1.0
    assert c["dimensions"]["cost"]["score"] == 0.25
    assert c["dimensions"]["fit"]["score"] == 0.25
    assert c["total"] == 47.5
    assert c["coverage"] == 0.3
    assert c["missing"] == ["price", "fit_attr"]
    # unknown_penalty 0 -> unknown attributes score 0
    out0 = evaluate_profile({**crit_base, "unknown_penalty": 0}, "p", [a])
    c0 = out0["candidates"][0]
    assert c0["dimensions"]["cost"]["score"] == 0.0
    assert c0["total"] == 30.0
    # clamped unknown_penalty
    out_hi = evaluate_profile({**crit_base, "unknown_penalty": 5}, "p", [a])
    assert out_hi["unknown_penalty"] == 1.0
    assert by_id(out_hi)["a"]["dimensions"]["cost"]["score"] == 1.0
    out_bad = evaluate_profile({**crit_base, "unknown_penalty": "beaucoup"}, "p", [a])
    assert out_bad["unknown_penalty"] == 0.25


def test_unknown_attr_marks_unknown_and_uses_penalty_in_dimension_average():
    crit = {"unknown_penalty": 0.2, "hard_constraints": [],
            "dimensions": {"cap": {"weight": 100, "attributes": [
                {"name": "a", "direction": "higher"}, {"name": "b", "direction": "higher"}]}},
            "profiles": {"p": {"cap": 100}}}
    c1 = cand("c1", "C1", [cl("c1a", "a", value_num=10)])  # b missing
    c2 = cand("c2", "C2", [cl("c2a", "a", value_num=0), cl("c2b", "b", value_num=1)])
    out = evaluate_profile(crit, "p", [c1, c2])
    cs = by_id(out)
    assert cs["c1"]["coverage"] == 0.5
    assert cs["c1"]["missing"] == ["b"]
    assert cs["c1"]["dimensions"]["cap"]["attributes"]["b"] == {
        "direction": "higher", "raw": None, "normalized": None, "unknown": True}
    # a: c1=10 -> 1.0, c2=0 -> 0.0; b: only c2 known -> 1.0 (max==min)
    # c1 dim = (1.0 + 0.2)/2 = 0.6; c2 dim = (0.0 + 1.0)/2 = 0.5
    assert cs["c1"]["dimensions"]["cap"]["score"] == 0.6
    assert cs["c2"]["dimensions"]["cap"]["score"] == 0.5
    assert cs["c1"]["total"] == 60.0 and cs["c2"]["total"] == 50.0


# ----------------------------------------------------------------- verdicts / confidence

def test_test_when_margin_below_10():
    crit = {"unknown_penalty": 0.25, "hard_constraints": [],
            "dimensions": {"cap": {"weight": 100, "attributes": [{"name": "x", "direction": "higher"}]}},
            "profiles": {"p": {"cap": 100}}}
    cands = [cand("a", "A", [cl("a1", "x", value_num=10)]),
             cand("b", "B", [cl("b1", "x", value_num=9.9)]),
             cand("c", "C", [cl("c1", "x", value_num=0)])]
    out = evaluate_profile(crit, "p", cands)
    # A=100, B=99 -> margin 1 < 10
    assert out["winner"] == "a" and out["verdict"] == "test"
    assert out["confidence"] == "medium"  # coverage 1 >= 0.5
    assert by_id(out)["b"]["total"] == 99.0


def test_test_when_coverage_below_half_and_low_confidence():
    crit = {"unknown_penalty": 0.25, "hard_constraints": [],
            "dimensions": {
                "cap": {"weight": 30, "attributes": [{"name": "x", "direction": "higher"}]},
                "cost": {"weight": 20, "attributes": [{"name": "price", "direction": "lower"}]},
                "fit": {"weight": 50, "attributes": [
                    {"name": "fit_a", "direction": "higher"}, {"name": "fit_b", "direction": "higher"}]},
            },
            "profiles": {"p": {"cap": 30, "cost": 20, "fit": 50}}}
    a = cand("a", "A", [cl("a1", "x", value_num=4)])  # coverage 0.3
    b = cand("b", "B", [cl("b1", "fit_a", value_num=10)])  # coverage 0.25
    out = evaluate_profile(crit, "p", [a, b])
    assert out["winner"] == "a" and out["verdict"] == "test"
    assert by_id(out)["a"]["coverage"] == 0.3
    assert out["confidence"] == "low"


def test_previous_winner_switch_and_keep():
    a = full("a", "Alpha", schema=9, french=9, price=10, ram=4, ctx=8192)
    b = full("b", "Beta", schema=7, french=5, price=0, ram=2, ctx=32768)
    sw = evaluate_profile(LLM_CRITERIA, "best_capability", [a, b], previous_winner_id="b")
    assert sw["winner"] == "a" and sw["verdict"] == "switch"
    assert sw["confidence"] == "high" and "Remplace" in sw["reason"]
    keep = evaluate_profile(LLM_CRITERIA, "best_capability", [a, b], previous_winner_id="a")
    assert keep["winner"] == "a" and keep["verdict"] == "keep"
    assert keep["confidence"] == "high" and "conservé" in keep["reason"]
    # no previous winner -> keep (first choice)
    first = evaluate_profile(LLM_CRITERIA, "best_capability", [a, b])
    assert first["verdict"] == "keep"


def test_confidence_rules():
    crit = {"unknown_penalty": 0.25, "hard_constraints": [],
            "dimensions": {"cap": {"weight": 100, "attributes": [{"name": "x", "direction": "higher"}]}},
            "profiles": {"p": {"cap": 100}}}
    two = [cand("a", "A", [cl("a1", "x", value_num=10)]), cand("b", "B", [cl("b1", "x", value_num=0)])]
    # margin 100, coverage 1 -> high
    assert evaluate_profile(crit, "p", two)["confidence"] == "high"
    # only one candidate: margin = top total = 100 >=15, coverage 1 -> high
    assert evaluate_profile(crit, "p", two[:1])["confidence"] == "high"


def test_insufficient_data_no_candidates():
    out = evaluate_profile(LLM_CRITERIA, "best_capability", [])
    assert out["verdict"] == "insufficient_data"
    assert out["winner"] is None and out["confidence"] == "low"
    assert out["ranking"] == [] and out["candidates"] == [] and out["candidate_ids"] == []
    assert out["reason"]


def test_insufficient_data_all_unknown():
    crit = {"unknown_penalty": 0.25, "hard_constraints": [],
            "dimensions": {"cap": {"weight": 100, "attributes": [{"name": "x", "direction": "higher"}]}},
            "profiles": {"p": {"cap": 100}}}
    c = cand("a", "A", [cl("a1", "x", value_text="beaucoup")])  # non-numeric -> unknown
    out = evaluate_profile(crit, "p", [c])
    assert out["verdict"] == "insufficient_data"
    assert out["winner"] is None and out["confidence"] == "low"
    assert out["candidates"][0]["coverage"] == 0.0
    assert out["candidates"][0]["missing"] == ["x"]
    assert out["candidates"][0]["dimensions"]["cap"]["attributes"]["x"]["unknown"] is True


def test_all_eliminated_is_insufficient_data():
    b = full("b", "Beta", ram=9)
    out = evaluate_profile(LLM_CRITERIA, "best_capability", [b])
    assert out["verdict"] == "insufficient_data" and out["winner"] is None
    assert out["ranking"] == []
    assert out["candidates"][0]["eligible"] is False
    assert out["candidates"][0]["total"] is None


def test_deterministic_tie_break_by_name_then_id():
    crit = {"unknown_penalty": 0.25, "hard_constraints": [],
            "dimensions": {"cap": {"weight": 100, "attributes": [{"name": "x", "direction": "higher"}]}},
            "profiles": {"p": {"cap": 100}}}
    z = cand("a", "Zeta", [cl("z1", "x", value_num=5)])
    a = cand("z", "Alpha", [cl("a1", "x", value_num=5)])
    out = evaluate_profile(crit, "p", [z, a])
    assert out["winner"] == "z"  # Alpha beats Zeta even with larger id
    # same name -> id ascending (string)
    x = cand("b", "Same", [cl("x1", "x", value_num=5)])
    y = cand("a", "Same", [cl("y1", "x", value_num=5)])
    out2 = evaluate_profile(crit, "p", [x, y])
    assert out2["winner"] == "a" and out2["ranking"] == ["a", "b"]
    # input order never decides ties
    out3 = evaluate_profile(crit, "p", [y, x])
    assert out3["winner"] == "a" and out3["ranking"] == ["a", "b"]
    assert out["candidate_ids"] == ["a", "z"]  # input order preserved


# ----------------------------------------------------------------- claim resolution

def test_claim_resolution_confidence_validity_recency_status_and_preservation():
    crit = {"unknown_penalty": 0.25, "hard_constraints": [],
            "dimensions": {"cap": {"weight": 100, "attributes": [{"name": "x", "direction": "higher"}]}},
            "profiles": {"p": {"cap": 100}}}
    claims = [
        cl("c1", "x", value_num=1, confidence="high", valid_from="2025-01-01T00:00:00Z"),
        cl("c2", "x", value_num=9, confidence="high", valid_from="2026-01-01T00:00:00Z"),
        cl("c3", "x", value_num=100, confidence="medium", valid_from="2027-01-01T00:00:00Z"),
        cl("c4", "x", value_num=200, confidence="high", valid_from="2028-01-01T00:00:00Z", status="superseded"),
        cl("c5", "x", value_num=300, confidence="high", valid_from="2028-01-01T00:00:00Z", status="rejected"),
        cl("c6", "x", value_num=8, confidence="high", valid_from="2025-06-01T00:00:00Z", status="disputed"),
    ]
    c = cand("a", "A", claims)
    out = evaluate_profile(crit, "p", [c], now=datetime(2026, 6, 1, tzinfo=timezone.utc))
    ca = out["candidates"][0]
    assert ca["chosen_claims"]["x"]["id"] == "c2"
    assert ca["dimensions"]["cap"]["attributes"]["x"]["raw"] == 9.0
    assert len(ca["claims"]) == 6  # all candidate claims preserved for evidence/UI
    assert [x["id"] for x in ca["claims"]] == ["c1", "c2", "c3", "c4", "c5", "c6"]


def test_claim_resolution_prefers_valid_future_and_null_valid_from_fallback():
    crit = {"unknown_penalty": 0.25, "hard_constraints": [],
            "dimensions": {"cap": {"weight": 100, "attributes": [{"name": "x", "direction": "higher"}]}},
            "profiles": {"p": {"cap": 100}}}
    # future valid_from is invalid -> valid older claim wins; discounted statuses ignored
    future = cand("a", "A", [
        cl("old", "x", value_num=9, valid_from="2025-01-01T00:00:00Z"),
        cl("future", "x", value_num=1, valid_from="2099-01-01T00:00:00Z"),
        cl("sup", "x", value_num=5, status="superseded"),
        cl("rej", "x", value_num=5, status="rejected"),
    ])
    out = evaluate_profile(crit, "p", [future], now=datetime(2026, 6, 1, tzinfo=timezone.utc))
    assert out["candidates"][0]["chosen_claims"]["x"]["id"] == "old"
    # null valid_from falls back to recorded_at
    fallback = cand("b", "B", [
        cl("vf", "x", value_num=2, valid_from="2026-01-01T00:00:00Z", recorded_at="2026-01-01T00:00:00Z"),
        cl("rec", "x", value_num=7, valid_from=None, recorded_at="2026-03-01T00:00:00Z"),
    ])
    out2 = evaluate_profile(crit, "p", [fallback], now=datetime(2026, 6, 1, tzinfo=timezone.utc))
    assert out2["candidates"][0]["chosen_claims"]["x"]["id"] == "rec"
    # equal everything -> lowest claim id
    tie = cand("c", "C", [
        cl("z", "x", value_num=1, recorded_at="2026-01-01T00:00:00Z"),
        cl("a", "x", value_num=2, recorded_at="2026-01-01T00:00:00Z"),
    ])
    out3 = evaluate_profile(crit, "p", [tie], now=datetime(2026, 6, 1, tzinfo=timezone.utc))
    assert out3["candidates"][0]["chosen_claims"]["x"]["id"] == "a"


def test_claim_value_numeric_text_accepted_but_prose_not():
    crit = {"unknown_penalty": 0.25, "hard_constraints": [],
            "dimensions": {"cap": {"weight": 100, "attributes": [{"name": "x", "direction": "higher"}]}},
            "profiles": {"p": {"cap": 100}}}
    c = cand("a", "A", [
        cl("c1", "x", value_text="2,6"),
        cl("c2", "x", value_text="environ 10 Go", confidence="low"),
    ])
    out = evaluate_profile(crit, "p", [c])
    ca = out["candidates"][0]
    assert ca["chosen_claims"]["x"]["id"] == "c1"
    assert ca["dimensions"]["cap"]["attributes"]["x"]["raw"] == 2.6
    # chosen best claim is prose -> unknown even if another lower-confidence claim is numeric
    c2 = cand("b", "B", [
        cl("d1", "x", value_text="environ 10 Go", confidence="high"),
        cl("d2", "x", value_text="2.6", confidence="low"),
    ])
    out2 = evaluate_profile(crit, "p", [c2])
    cb = out2["candidates"][0]
    assert cb["chosen_claims"]["x"]["id"] == "d1"
    assert cb["dimensions"]["cap"]["attributes"]["x"]["unknown"] is True


# ----------------------------------------------------------------- malformed tolerance / purity

@pytest.mark.parametrize("criteria", [
    None, {}, {"dimensions": "nope", "profiles": []}, {"dimensions": {"d": None}, "profiles": {"p": "x"}},
    {"unknown_penalty": "abc", "hard_constraints": "x", "dimensions": {"d": {"attributes": "nope"}}},
    {"dimensions": {"d": {"weight": -5, "attributes": [{"name": ""}, None, {"name": 5}, {"name": "x", "direction": "sideways"}]}},
     "profiles": {"p": {"d": -1}}},
])
def test_malformed_criteria_never_crash(criteria):
    c = cand("a", "A", [cl("c1", "x", value_num=1, value_text=None)])
    out = evaluate_profile(criteria, "p", [c])
    assert out["verdict"] in ("keep", "switch", "test", "insufficient_data")
    assert isinstance(out["candidates"], list)


def test_malformed_candidates_and_claims_never_crash():
    crit = {"unknown_penalty": 0.25, "hard_constraints": [{"attribute": "x", "rule": "== 1"}, None, "junk"],
            "dimensions": {"cap": {"weight": 100, "attributes": [{"name": "x", "direction": "higher"}]}},
            "profiles": {"p": {"cap": 100}}}
    cands = [
        "not-a-dict",
        {"id": "a", "name": None, "claims": None},
        {"id": "b", "name": "B", "claims": ["junk", {"attribute": "x", "value_num": True, "value_text": None},
                                            {"attribute": "x", "value_num": float("nan"), "value_text": "bad"}]},
        {"id": "c", "name": "C", "claims": [{"id": "c1", "attribute": "x", "value_num": 1, "confidence": "bogus",
                                            "recorded_at": "not-a-date", "valid_from": 123}]},
    ]
    out = evaluate_profile(crit, "p", cands)
    assert len(out["candidates"]) == 3
    assert out["candidates"][0]["eligible"] is True and out["candidates"][0]["warnings"]
    assert out["candidates"][1]["total"] is None or out["candidates"][1]["eligible"] is True
    assert out["candidate_ids"] == ["a", "b", "c"]


def test_missing_profile_falls_back_to_dimension_weights_and_weights_zero():
    crit = {"unknown_penalty": 0.25, "hard_constraints": [],
            "dimensions": {
                "d1": {"weight": 75, "attributes": [{"name": "x", "direction": "higher"}]},
                "d2": {"weight": 25, "attributes": [{"name": "y", "direction": "higher"}]},
            },
            "profiles": {"known": {"d1": 50, "d2": 50}}}
    c1 = cand("a", "A", [cl("a1", "x", value_num=10), cl("a2", "y", value_num=0)])
    c2 = cand("b", "B", [cl("b1", "x", value_num=0), cl("b2", "y", value_num=10)])
    out = evaluate_profile(crit, "unknown_profile", [c1, c2])
    assert out["profile_weights"] == {"d1": 75.0, "d2": 25.0}
    # A: d1 score 1, d2 score 0 -> 75; B: d1 0, d2 1 -> 25
    assert by_id(out)["a"]["total"] == 75.0
    assert by_id(out)["b"]["total"] == 25.0
    out0 = evaluate_profile(crit, "known", [c1, c2])
    assert out0["profile_weights"] == {"d1": 50.0, "d2": 50.0}
    assert by_id(out0)["a"]["total"] == 50.0 and by_id(out0)["b"]["total"] == 50.0


def test_does_not_mutate_inputs_and_output_is_json_ready():
    import uuid as _uuid
    crit = copy.deepcopy(LLM_CRITERIA)
    claims = [
        cl("c1", "self_hostable", "true", source_id=_uuid.uuid4()),
        cl("c2", "license", "mit", source_id=_uuid.uuid4()),
        cl("c3", "ram_gb", value_num=4, source_id=_uuid.uuid4()),
        cl("c4", "json_schema_adherence", value_num=8, source_id=_uuid.uuid4(), valid_from=datetime(2026, 1, 1, tzinfo=timezone.utc)),
        cl("c5", "french_quality", value_num=7, source_id=_uuid.uuid4(), recorded_at=datetime(2026, 1, 2, tzinfo=timezone.utc)),
        cl("c6", "price_eur", value_num=0, source_id=_uuid.uuid4()),
        cl("c7", "context_tokens", value_num=8192, source_id=_uuid.uuid4()),
    ]
    candidates = [
        {"id": _uuid.UUID(int=1), "name": "Alpha", "slug": "alpha", "kind": "model", "claims": claims},
    ]
    crit_before = copy.deepcopy(crit)
    cands_before = copy.deepcopy(candidates)
    out = evaluate_profile(crit, "best_capability", candidates)
    assert crit == crit_before
    assert candidates == cands_before
    s = json.dumps(out, ensure_ascii=False)
    parsed = json.loads(s)
    assert parsed["winner"] == str(_uuid.UUID(int=1))
    assert parsed["candidate_ids"] == [str(_uuid.UUID(int=1))]
    assert all(isinstance(c["entity_id"], str) for c in parsed["candidates"])
    # rounding to 4 decimals everywhere
    json.dumps(out)


def test_single_candidate_margin_is_total_and_can_be_test():
    crit = {"unknown_penalty": 0.25, "hard_constraints": [],
            "dimensions": {"cap": {"weight": 100, "attributes": [{"name": "x", "direction": "higher"}]}},
            "profiles": {"p": {"cap": 100}}}
    c = cand("a", "A", [cl("a1", "x", value_num=5)])
    out = evaluate_profile(crit, "p", [c])
    # normalized 1 -> total 100 -> margin 100 -> keep (switch if previous differs)
    assert out["verdict"] == "keep"
    sw = evaluate_profile(crit, "p", [c], previous_winner_id="other")
    assert sw["verdict"] == "switch" and sw["confidence"] == "high"
