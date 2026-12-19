from analyse import clean, diagnose, grounded, kind, paraphrase, sentences, supports
import json
import sqlite3

from digest import clip, digest, redact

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


PROBLEMS = [{"code": "edit_rate"}, {"code": "boucle"}]


def test_advice_must_point_at_a_problem_and_a_sentence_of_its_source():
    sources = [{"id": "s1", "title": "A", "url": None, "sentences": ["Use container queries for layouts.", "Install the dialog-ui skill."]}]
    ok = {"probleme": 1, "source": 1, "phrase": 2, "type": "skill", "quoi": "Installe la skill dialog-ui dans ton agent.",
          "pourquoi": "Elle impose une relecture avant chaque modification.", "gain": "Moins de modifications ratées."}
    bad = [{**ok, "source": 2}, {**ok, "phrase": 3}, {**ok, "phrase": 0}, {**ok, "phrase": "2"}, {**ok, "probleme": 3},
           {**ok, "probleme": True}, {**ok, "quoi": "  "}, {**ok, "pourquoi": ""}, "x", None]
    out = grounded([*bad, ok, ok], sources, PROBLEMS)
    assert [(c["problem"], c["type"], c["what"], c["quote"], c["source_id"]) for c in out] == [
        ("edit_rate", "skill", ok["quoi"], "Install the dialog-ui skill.", "s1")]
    assert grounded([{**ok, "type": "bogus"}], sources, PROBLEMS)[0]["type"] == "pratique"
    assert len(grounded([ok, {**ok, "probleme": 2}], sources, PROBLEMS)) == 2
    assert grounded("nope", sources, PROBLEMS) == []


def test_paraphrase_of_the_source_is_rejected():
    quote = "Prefer native dialogs over custom modal libraries for accessibility."
    assert paraphrase("Prefer native dialogs over modal libraries", quote)
    assert not paraphrase("Relis le fichier avant de le modifier : le texte avait changé.", quote)
    sources = [{"id": "s1", "title": "A", "url": None, "sentences": [quote]}]
    c = {"probleme": 1, "source": 1, "phrase": 1, "type": "outil", "quoi": "Prefer native dialogs, custom modal libraries",
         "pourquoi": "x", "gain": ""}
    assert grounded([c], sources, PROBLEMS) == []


def _digest(**m):
    return {"metrics": {"appels_outils": 0, "erreurs_outils": 0, **m}}


def test_diagnose_only_reports_what_the_numbers_prove():
    assert diagnose(_digest(appels_outils=40, erreurs_outils=1)) == []
    d = _digest(appels_outils=400, erreurs_outils=10, sous_agents=0, messages_de_correction=3,
                exemples_de_correction=["non pas comme ça"], appels_identiques_repetes=12,
                erreurs_par_type={"edit_introuvable": 4, "fichier_non_lu": 1, "build_ou_tests": 2})
    found = diagnose(d)
    assert [p["code"] for p in found] == ["corrections", "boucle", "edit_rate"]  # severity order, top 3
    assert "« non pas comme ça »" in found[0]["preuve"] and "5 modifications" in found[2]["preuve"]
    assert all(p["origine"] == "mesure" and p["pourquoi"] and p["action"] and p["requete"] for p in found)
    assert [p["code"] for p in diagnose(_digest(appels_outils=50, erreurs_outils=9, erreurs_par_type={"delai": 9}))] == ["outils_en_echec"]
    assert [p["code"] for p in diagnose(_digest(fichier_le_plus_retouche="page.tsx (7 fois)"))] == ["fichier_chaud"]


def test_sentences_split_markdown_and_respect_budget():
    text = "# Titre court\n- **Licence** : [MIT](https://x) pour tout le projet. Deuxième phrase assez longue ici !\n| ok |"
    assert sentences(text) == ["Licence : MIT pour tout le projet.", "Deuxième phrase assez longue ici !"]
    assert len(sentences("Une phrase de plus de vingt-cinq caractères. " * 40)) == 6
    assert sum(map(len, sentences("x" * 30 + ". " + "y" * 690 + "."))) <= 600


def test_clean_removes_prompt_pointers():
    assert clean("Utiliser repomix (source n=3, [4] Bash(git push)) pour lire") == "Utiliser repomix pour lire"
    assert clean("Utiliser un agent dédié (source n=3, [4] Bash(git push --force) / [2] Bash(x) ;") == "Utiliser un agent dédié"
    assert clean("Réduit les corrections (P1) en fixant [2] le résultat.") == "Réduit les corrections en fixant le résultat."
    assert clean("Source n=5 VoltAgent liste les agents.") == "VoltAgent liste les agents."


LOOP = {"id": "loop", "title": 'akari on X: "Harness, Loop and Graph"', "url": "https://x.com/a/status/1",
        "sentences": ["L0 AGENT LOOP: tool -> result -> model, in seconds.", "Climb only when the level below is solid."]}
MARKITDOWN = {"id": "md", "title": "microsoft/markitdown", "url": "https://github.com/microsoft/markitdown",
              "sentences": ["MarkItDown converts office documents to Markdown."]}


def _advice(what, source=1, **kw):
    return {"probleme": 1, "source": source, "phrase": 1, "type": "skill", "quoi": what, "pourquoi": "Parce que.", "gain": "", **kw}


def test_advice_goes_to_the_source_that_contains_what_it_names():
    real = _advice("Utiliser le skill 'L0 AGENT LOOP' pour structurer les appels d'outils.")  # pilot v2 cited markitdown for this
    out = grounded([real], [MARKITDOWN, LOOP], PROBLEMS)
    assert [(c["source_id"], c["quote"], c["type"]) for c in out] == [("loop", LOOP["sentences"][0], "pratique")]
    assert grounded([real], [MARKITDOWN], PROBLEMS) == []
    assert grounded([_advice("Utiliser un agent pour mieux organiser le code.", 2)], [MARKITDOWN, LOOP], PROBLEMS) == []


def test_repository_is_recognised_by_its_name():
    assert supports("Installer markitdown pour lire les PDF.", MARKITDOWN) == ["markitdown"]
    assert grounded([_advice("Installer markitdown pour lire les PDF.", type="outil")], [MARKITDOWN], PROBLEMS)[0]["type"] == "outil"
    assert kind("outil", "x", LOOP) == "pratique" and kind("agent", LOOP["sentences"][0], LOOP) == "agent"


def test_changelog_lines_are_never_quoted():
    assert sentences("fix(outlook): read .msg string properties by @gdols in https://github.com/microsoft/markitdown/pull/2295") == []
    assert sentences("* feat: add a new converter for the notebooks") == []


def test_causes_come_before_symptoms():
    d = _digest(appels_outils=292, contexte_fixe=350245, compactions=114, lecture_la_plus_repetee="FunnelBar.tsx (97 fois)",
                appels_identiques_repetes=178, fichier_le_plus_retouche="Dashboard.tsx (11 fois)")
    found = diagnose(d)
    assert [p["code"] for p in found] == ["contexte_fixe", "compactions", "fichier_chaud"]  # no separate "boucle"
    assert "350 245 tokens" in found[0]["preuve"] and "FunnelBar.tsx" in found[1]["preuve"]
    assert diagnose(_digest(contexte_fixe=60000, compactions=1)) == []


def test_digest_counts_useless_repeats_only():
    con = sqlite3.connect(":memory:")
    con.executescript("CREATE TABLE message(id, time_created, data); CREATE TABLE part(id, message_id, session_id, time_created, data);")
    con.execute("INSERT INTO message VALUES ('m', 1, ?)", (json.dumps({"role": "assistant"}),))

    def tool(name, **args):
        return {"type": "tool", "tool": name, "state": {"status": "completed", "input": args}}

    read, check = tool("read", filePath="/x/A.tsx"), tool("bash", command="pnpm typecheck")
    parts = [{"type": "step-finish", "tokens": {"input": 1000, "cache": {"read": 300000, "write": 45}}},
             read, read, read, tool("edit", filePath="/x/A.tsx"), read, check, check, check,
             {"type": "compaction", "auto": True}, {"type": "compaction", "auto": False},
             {"type": "step-finish", "tokens": {"input": 5}}]
    late = [{"type": "step-finish", "tokens": {"input": 58000}}, {"type": "compaction", "auto": True},
            {"type": "step-finish", "tokens": {"input": 306000}}]  # a heavy MCP server connected after the start
    con.executemany("INSERT INTO part VALUES (?, 'm', 'late', 1, ?)", [(f"z{i}", json.dumps(p)) for i, p in enumerate(late)])
    assert digest(con, "late", "t")["metrics"]["contexte_fixe"] == 306000
    con.executemany("INSERT INTO part VALUES (?, 'm', 's', 1, ?)", [(f"{i:03}", json.dumps(p)) for i, p in enumerate(parts)])
    m = digest(con, "s", "t")["metrics"]
    assert (m["appels_identiques_repetes"], m["lecture_la_plus_repetee"]) == (2, "A.tsx (2 fois)")  # rereading after an edit is fine
    assert (m["compactions"], m["contexte_fixe"]) == (1, 301045)
