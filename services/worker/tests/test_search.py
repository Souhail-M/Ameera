import pytest

from search import _scope, rrf, tokens


def test_tokens_fold_accents_drop_stopwords_and_dupes():
    assert tokens("Quelle est la RAM de Qwen3 ? Qwen3 et pgvector") == ["ram", "qwen3", "pgvector"]
    assert tokens("Résumé des fonctionnalités") == ["resume", "fonctionnalites"]


def test_tokens_are_tsquery_safe():
    # only \w survives: nothing here can inject tsquery operators
    assert all(t.isidentifier() or t.isalnum() for t in tokens("a & b | !c <-> 'd'); drop table--"))
    assert len(tokens(" ".join(f"mot{i}" for i in range(40)))) == 12


def test_tokens_empty():
    assert tokens("") == [] and tokens("le la les de") == []


def test_rrf_sums_rankers_and_reports_hits():
    out = rrf({"vec": ["a", "b", "c"], "fts": ["b", "a"], "entity": ["c"]})
    ids = [i for i, _, _ in out]
    assert ids[:2] == ["b", "a"] or ids[:2] == ["a", "b"]  # both appear in two rankers
    scores = {i: s for i, s, _ in out}
    assert scores["a"] == pytest.approx(1 / 61 + 1 / 62)
    assert dict((i, h) for i, _, h in out)["c"] == ["vec", "entity"]


def test_rrf_empty_and_single():
    assert rrf({}) == [] and rrf({"vec": []}) == []
    assert [i for i, _, _ in rrf({"fts": ["x", "y"]})] == ["x", "y"]


def test_rrf_agreement_beats_single_top_rank():
    out = rrf({"vec": ["solo", "both"], "fts": ["both"]})
    assert out[0][0] == "both"


def test_scope_levels_filter_is_appended_after_project():
    sql, args = _scope("p1", ["public"])
    assert args == ["p1", "p1", ["public"]] and sql.endswith("s.sensitivity::text = ANY(%s)")
    assert _scope(None) == ("", [])
    assert _scope(None, ["public", "private"])[1] == [["public", "private"]]
