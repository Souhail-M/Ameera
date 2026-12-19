"""Build redacted digests of OpenCode sessions, on the user's machine. Prints counts only, never content.

python digest.py OUT.json [--per-project 10] [--projects halaqat,katabai] [--db PATH]
"""
import argparse
import collections
import json
import os
import re
import sqlite3
import statistics

SECRET_PATTERNS = [
    (re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----.*?(-----END [A-Z ]*PRIVATE KEY-----|\Z)", re.S), "<secret>"),
    (re.compile(r"\b(?:sk|rk|pk)-[A-Za-z0-9_-]{16,}|\bAIza[0-9A-Za-z_-]{20,}|\bgh[pousr]_[A-Za-z0-9]{20,}"
                r"|\bgithub_pat_\w{20,}|\bxox[abprs]-[\w-]{10,}|\bAKIA[0-9A-Z]{16}"
                r"|\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}|\bAGE-SECRET-KEY-\w+"), "<secret>"),
    (re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._~+/|=-]{12,}"), "Bearer <secret>"),
    (re.compile(r"(\b[a-z][a-z0-9+.-]*://)[^/\s:@]*:[^/\s@]+@"), r"\1<secret>@"),
    (re.compile(r"(?i)([\w.-]*(?:api[_-]?key|token|secret|password|passwd|pwd|mot de passe|mdp)[\w.-]*"
                r"[\"']?\s*(?:[:=]|\best\b|\bis\b)\s*[\"']?)(?!<secret>)[^\s\"',;]{4,}"), r"\1<secret>"),
    (re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+"), "<email>"),
    # any long mixed letters+digits run: hashes and unknown key formats (over-redacting is fine)
    (re.compile(r"(?<![\w+-])(?=[\w+-]*\d)(?=[\w+-]*[A-Za-z])[\w+-]{32,}={0,2}"), "<secret>"),
]
CORRECTION = re.compile(r"(?i)\b(non\b|pas ça|pas ca\b|toujours pas|marche pas|fonctionne pas|erreur|bug|corrige|refais|"
                        r"encore|wrong|still|not working|doesn'?t work|fix|broken|cass[ée])")


# Error families, counted on every failed tool call (not only the 6 kept as examples).
ERROR_KINDS = [
    ("edit_introuvable", re.compile(r"(?i)old_?string|not found in (the )?(file|content)|no match|could not find .*to replace|must match exactly|found \d+ matches")),
    ("fichier_non_lu", re.compile(r"(?i)read (the )?file (first|before)|has been modified since|must read")),
    ("fichier_absent", re.compile(r"(?i)enoent|no such file|file not found|does not exist|cannot find (module|path)")),
    ("build_ou_tests", re.compile(r"(?i)exit code [1-9]|npm err|error ts\d+|failed to compile|tests? failed|failing|traceback|syntaxerror|typeerror")),
    ("permission", re.compile(r"(?i)permission|denied|not allowed|rejected|eacces")),
    ("delai", re.compile(r"(?i)timed? ?out|timeout|deadline")),
    ("reseau", re.compile(r"(?i)fetch failed|econn|enotfound|status code [45]\d\d|\b(403|404|429|5\d\d)\b")),
]


# Running these again and again is good practice, not a loop.
CHECKS = re.compile(r"(?i)\b(typecheck|tsc|eslint|lint|tests?|vitest|jest|pytest|playwright|build|git (status|diff|log|show))\b")
CHANGES_FILES = {"edit", "write", "patch", "apply_patch", "multiedit"}


def context_size(tokens: dict) -> int:
    cache = tokens.get("cache") or {}
    return (tokens.get("input") or 0) + (cache.get("read") or 0) + (cache.get("write") or 0)


def error_kind(message: str) -> str:
    return next((name for name, rx in ERROR_KINDS if rx.search(message)), "autre")


def redact(text: str) -> str:
    for pattern, repl in SECRET_PATTERNS:
        text = pattern.sub(repl, text)
    return text


def clip(text: str, n: int) -> str:
    """Redact BEFORE cutting, so a secret cannot survive as a truncated fragment."""
    return " ".join(redact(text).split())[:n]


def digest(con, session_id: str, title: str) -> dict:
    users, assistant, errors = [], [], []
    failing, repeats, files, kinds, reads = (collections.Counter() for _ in range(5))
    times, n_tools, compactions, start, edits = [], 0, 0, 0, 0
    after: list[int] = []  # context of the first real call after each automatic compaction
    waiting = False
    last_seen: dict[tuple, int] = {}  # call -> number of file changes when it last ran
    for role, agent, created, data in con.execute(
            """SELECT json_extract(m.data,'$.role'), json_extract(m.data,'$.agent'), p.time_created, p.data FROM part p
               JOIN message m ON m.id = p.message_id WHERE p.session_id = ? ORDER BY m.time_created, p.id""", (session_id,)):
        part = json.loads(data)
        times.append(created)
        kind = part.get("type")
        if kind == "text" and not part.get("synthetic"):
            text = (part.get("text") or "").strip()
            if text:
                (users if role == "user" else assistant).append(text)
        elif kind == "compaction":
            compactions += bool(part.get("auto"))
            waiting = True
        elif kind == "step-finish" and agent != "compaction":
            size = context_size(part.get("tokens") or {})
            start = start or size
            if waiting and size:
                after.append(size)
                waiting = False
        elif kind == "tool":
            state = part.get("state") or {}
            n_tools += 1
            tool, args = part.get("tool"), state.get("input") or {}
            call = (tool, json.dumps(args, sort_keys=True, default=str))
            if last_seen.get(call) == edits and not CHECKS.search(str(args.get("command") or "")):
                repeats[call] += 1
                if tool == "read":
                    reads[os.path.basename(str(args.get("filePath") or ""))] += 1
            last_seen[call] = edits
            edits += tool in CHANGES_FILES and state.get("status") == "completed"
            if state.get("status") == "error":
                failing[part.get("tool")] += 1
                first = str(state.get("error") or "").strip().splitlines()
                kinds[error_kind(first[0] if first else "")] += 1
                if first and len(errors) < 6:
                    errors.append(f"{part.get('tool')}: {clip(first[0], 150)}")
        elif kind == "patch":
            files.update(part.get("files") or [])
    picked = users[1:] if len(users) <= 13 else users[1:6] + users[-8:]
    top_file, top_edits = (files.most_common(1) or [("", 0)])[0]
    top_read, n_read = (reads.most_common(1) or [("", 0)])[0]
    return {
        "title": clip(title or "(sans titre)", 120),
        "first_request": clip(users[0], 900) if users else "",
        "followups": [clip(u, 180) for u in picked],
        "last_answer": clip(assistant[-1], 700) if assistant else "",
        "errors": errors,
        "metrics": {
            "minutes": round((max(times) - min(times)) / 60000) if times else 0,
            "messages_utilisateur": len(users),
            "messages_de_correction": sum(1 for u in users[1:] if CORRECTION.search(u[:300])),
            "exemples_de_correction": [clip(u, 160) for u in users[1:] if CORRECTION.search(u[:300])][:2],
            "appels_outils": n_tools,
            "erreurs_outils": sum(failing.values()),
            "outils_en_echec": dict(failing.most_common(3)),
            "erreurs_par_type": dict(kinds),
            "appels_identiques_repetes": sum(repeats.values()),
            "lecture_la_plus_repetee": f"{redact(top_read)} ({n_read} fois)" if n_read > 1 else "",
            "compactions": compactions,
            # what never leaves the context: tool definitions and instructions (an MCP server may connect mid-session)
            "contexte_fixe": max(start, round(statistics.median(after))) if after else start,
            "fichiers_modifies": len(files),
            "fichier_le_plus_retouche": f"{redact(os.path.basename(top_file))} ({top_edits} fois)" if top_edits > 1 else "",
        },
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--per-project", type=int, default=10)
    ap.add_argument("--projects", default="katabai,halaqat")
    ap.add_argument("--db", default=os.path.join(os.path.expanduser("~"), ".local", "share", "opencode", "opencode.db"))
    a = ap.parse_args()
    con = sqlite3.connect(f"file:{a.db}?mode=ro", uri=True)
    out = []
    for project in a.projects.split(","):
        picked = 0
        rows = con.execute(
            "SELECT id, title, time_created FROM session WHERE parent_id IS NULL AND lower(directory) LIKE ? "
            "ORDER BY time_created DESC", (f"%{project.lower()}%",)).fetchall()
        for sid, title, created in rows:
            if picked >= a.per_project:
                break
            d = digest(con, sid, title)
            if d["metrics"]["messages_utilisateur"] < 4:  # nothing to learn from a one-shot
                continue
            d["metrics"]["sous_agents"] = con.execute("SELECT count(*) FROM session WHERE parent_id = ?", (sid,)).fetchone()[0]
            d.update(project=project, date=str(__import__("datetime").date.fromtimestamp(created / 1000)))
            out.append(d)
            picked += 1
        print(f"{project}: {picked} sessions retenues sur {len(rows)} principales")
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False)
    print(f"{len(out)} résumés, {os.path.getsize(a.out) // 1024} Ko")


if __name__ == "__main__":
    main()
