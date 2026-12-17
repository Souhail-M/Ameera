from analyse import grounded
from digest import clip, redact

SECRETS = [
    "sk-ant-api03-AbCdEf0123456789xyzXYZ", "AIzaSyD4abcdefghijklmnopqrstu12345", "ghp_abcdefghij0123456789ABCDEF",
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N",
    "Authorization: Bearer 12|abcdEFGHijklMNOP", "postgres://ameera:s3cr3tPass@db:5432/x", 'PASSWORD="hunter2pass"',
    "OPENAI_API_KEY=abcd1234efgh", "le mot de passe est Tr0ub4dor", "jean.dupont@example.com",
    "9f8e7d6c5b4a39281706f5e4d3c2b1a0ffeeddcc",
    "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaA\n-----END OPENSSH PRIVATE KEY-----",
]
LEAKS = ["AbCdEf0123456789", "AIzaSyD4", "ghp_abc", "dozjgNry", "abcdEFGH", "s3cr3tPass", "hunter2", "abcd1234", "Tr0ub4dor",
         "dupont@", "9f8e7d6c5b", "b3BlbnNzaA"]


def test_secrets_are_removed():
    for text, leak in zip(SECRETS, LEAKS):
        assert leak not in redact(f"avant {text} après"), text


def test_redaction_happens_before_truncation_and_keeps_prose():
    assert "sk-ant" not in clip("x " * 5 + SECRETS[0], 20)
    prose = "Corrige le composant src/app/library/page.tsx : le bouton ne marche pas."
    assert redact(prose) == prose


def test_advice_must_quote_its_source():
    sources = [{"id": "s1", "title": "A", "url": None, "excerpt": "Use **container queries** for responsive component layouts."}]
    ok = {"source": 1, "type": "skill", "citation": "Use container queries for responsive component layouts", "conseil": "Utilise-les."}
    bad = [{**ok, "source": 2}, {**ok, "citation": "Always rewrite everything in Rust today"}, {**ok, "citation": "Use"},
           {**ok, "conseil": "  "}, "x", None]
    out = grounded([*bad, ok, ok], sources)
    assert [(c["advice"], c["type"], c["source_id"]) for c in out] == [("Utilise-les.", "skill", "s1")]
    assert grounded([{**ok, "type": "bogus"}], sources)[0]["type"] == "pratique"
    assert grounded("nope", sources) == []
