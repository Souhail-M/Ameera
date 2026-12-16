"""AMEERA worker: migrations at boot, then a Postgres job loop (FOR UPDATE SKIP LOCKED + 15-min lease).

Capture handlers: fetch (web page, PDF, image or GitHub repo by URL), file (uploaded PDF/image), note (text).
Scanned PDFs and images go through OCR. A successful capture queues two stage jobs (S3): embed (chunks + vectors)
and enrich (summary/entities/claims, routed by sensitivity). Stage failures never fail the source itself.
S6: api.py serves /search and /chat on an internal port from a side thread.
"""
import hashlib
import json
import logging
import os
import socket
import threading
import time
import traceback
from pathlib import Path

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

import api
from dedup import find_near_duplicate, simhash64
from embed import embed_source
from enrich import enrich
from evaluate import run_evaluation
from extract import image_ext, ocr_image, pdf_extract
from github import RateLimited, fetch_repo, parse_repo
from reextract import reextract_source
from ssrf import Blocked, safe_get

DATABASE_URL = os.environ["DATABASE_URL"]
DATA_DIR = Path(os.environ.get("DATA_DIR", "/data"))
MIGRATIONS = Path(os.environ.get("MIGRATIONS_DIR", "/app/migrations"))
WORKER_ID = f"{socket.gethostname()}:{os.getpid()}"
MAX_ATTEMPTS = 3

logging.basicConfig(level=logging.INFO, format='{"t":"%(asctime)s","lvl":"%(levelname)s","msg":%(message)s}')
logging.getLogger("httpx").setLevel(logging.WARNING)  # no URLs/content in logs (plan §11)
log = lambda msg, **kw: logging.info(json.dumps({"m": msg, **kw}, ensure_ascii=False))  # noqa: E731


def migrate(conn) -> None:
    conn.execute("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())")
    done = {r[0] for r in conn.execute("SELECT name FROM schema_migrations")}
    for f in sorted(MIGRATIONS.glob("*.sql")):
        if f.name in done:
            continue
        with conn.transaction():
            conn.execute(f.read_text(encoding="utf-8"))
            conn.execute("INSERT INTO schema_migrations (name) VALUES (%s)", (f.name,))
        log("migrated", file=f.name)


def store_snapshot(data: bytes, ext: str) -> tuple[str, str]:
    """Content-addressed: /data/snapshots/ab/<sha256>.<ext>. Returns (sha256, relative path)."""
    h = hashlib.sha256(data).hexdigest()
    rel = f"snapshots/{h[:2]}/{h}.{ext}"
    p = DATA_DIR / rel
    if not p.exists():
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data)
    return h, rel


def handle_fetch(conn, source: dict) -> dict:
    repo = parse_repo(source["url"])
    if repo:
        snap, fields = fetch_repo(*repo)
        h, rel = store_snapshot(snap, "json")
        return {**fields, "content_hash": h, "snapshot_path": rel}

    final_url, ctype, body = safe_get(source["url"])
    if body[:5] == b"%PDF-":
        h, rel = store_snapshot(body, "pdf")
        return {"kind": "pdf", "content_hash": h, "snapshot_path": rel, "canonical_url": final_url, **pdf_extract(body)}
    ext = image_ext(body)
    if ext:
        h, rel = store_snapshot(body, ext)
        return {"kind": "image", "content_hash": h, "snapshot_path": rel, "canonical_url": final_url,
                "content_text": ocr_image(DATA_DIR / rel)}
    if "html" not in ctype and "text" not in ctype and "xml" not in ctype:
        raise Blocked(f"Type de contenu non pris en charge : {ctype.split(';')[0] or 'inconnu'}")

    import trafilatura

    h, rel = store_snapshot(body, "html")
    html = body.decode("utf-8", errors="replace")
    doc = trafilatura.bare_extraction(html, url=final_url, with_metadata=True, include_formatting=True)
    if not doc or not doc.text:
        raise RuntimeError("Texte introuvable dans la page (page vide, JS-only ou paywall)")
    return {
        "content_hash": h, "snapshot_path": rel, "content_text": doc.text, "canonical_url": final_url,
        "title": doc.title, "author": doc.author, "language": getattr(doc, "language", None),
        "published_at": doc.date or None,
    }


def handle_file(conn, source: dict) -> dict:
    p = DATA_DIR / source["snapshot_path"]
    if source["kind"] == "pdf":
        fields = pdf_extract(p.read_bytes())
        fields.pop("title", None)  # keep the uploaded filename as title
        return fields
    return {"content_text": ocr_image(p)}


def handle_note(conn, source: dict) -> dict:
    return {}


HANDLERS = {"fetch": handle_fetch, "file": handle_file, "note": handle_note}
STAGES = {"embed": embed_source, "enrich": enrich}  # run after a capture; write their own results
STAGE_TYPES = set(STAGES) | {"evaluate", "reextract"}  # stage-like: failures never fail the source


def enqueue_stages(conn, sid) -> None:
    for t in STAGES:
        conn.execute(
            "INSERT INTO jobs (type, payload, dedup_key) VALUES (%s,%s,%s) ON CONFLICT (dedup_key) DO NOTHING",
            (t, Jsonb({"source_id": str(sid)}), f"{sid}:{t}"),
        )


def claim_job(conn):
    return conn.execute(
        """
        UPDATE jobs SET status='running', locked_by=%s, locked_at=now(), attempts=attempts+1, updated_at=now()
        WHERE id = (
          SELECT id FROM jobs
          WHERE (status='queued' AND run_after <= now())
             OR (status='running' AND locked_at < now() - interval '15 minutes')
          ORDER BY (type IN ('embed','enrich','evaluate','reextract')), run_after  -- captures first: a slow LLM job must not starve them
          FOR UPDATE SKIP LOCKED LIMIT 1)
        RETURNING *""",
        (WORKER_ID,),
    ).fetchone()


def run_stage(conn, job: dict) -> None:
    sid = job["payload"]["source_id"]
    source = conn.execute("SELECT * FROM sources WHERE id=%s", (sid,)).fetchone()
    try:
        if source and source["status"] != "superseded":
            STAGES[job["type"]](conn, source)
        conn.execute("UPDATE jobs SET status='done', locked_by=NULL, updated_at=now() WHERE id=%s", (job["id"],))
        conn.commit()
        log("job done", job=str(job["id"]), type=job["type"])
    except Exception as e:  # noqa: BLE001
        conn.rollback()
        fail_job(conn, job, e, sid)


def run_evaluate_job(conn, job: dict) -> None:
    payload = job.get("payload") or {}
    eid = payload.get("evaluation_id")
    try:
        if eid:
            row = conn.execute("SELECT id FROM evaluations WHERE id=%s", (eid,)).fetchone()
            if row:
                run_evaluation(conn, eid)
        conn.execute("UPDATE jobs SET status='done', locked_by=NULL, updated_at=now() WHERE id=%s", (job["id"],))
        conn.commit()
        log("job done", job=str(job["id"]), type=job["type"])
    except Exception as e:  # noqa: BLE001
        conn.rollback()
        fail_job(conn, job, e, None)


def run_reextract_job(conn, job: dict) -> None:
    payload = job.get("payload") or {}
    sid = payload.get("source_id")
    attrs = payload.get("attributes")
    try:
        source = conn.execute("SELECT * FROM sources WHERE id=%s", (sid,)).fetchone()
        if source and source["status"] != "superseded":
            reextract_source(conn, source, attrs)
        conn.execute("UPDATE jobs SET status='done', locked_by=NULL, updated_at=now() WHERE id=%s", (job["id"],))
        conn.commit()
        log("job done", job=str(job["id"]), type=job["type"])
    except Exception as e:  # noqa: BLE001 — stage-like: never fail the source
        conn.rollback()
        fail_job(conn, job, e, sid)


def run_job(conn, job: dict) -> None:
    if job["type"] == "evaluate":
        return run_evaluate_job(conn, job)
    if job["type"] == "reextract":
        return run_reextract_job(conn, job)
    if job["type"] in STAGES:
        return run_stage(conn, job)
    sid = job["payload"]["source_id"]
    source = conn.execute("SELECT * FROM sources WHERE id=%s", (sid,)).fetchone()
    conn.execute("UPDATE sources SET status='processing', error=NULL, updated_at=now() WHERE id=%s", (sid,))
    conn.commit()
    try:
        fields = HANDLERS[job["type"]](conn, source)
        dup = None
        if fields.get("content_hash"):
            dup = conn.execute(
                "SELECT id FROM sources WHERE content_hash=%s AND id<>%s AND status NOT IN ('rejected','failed') LIMIT 1",
                (fields["content_hash"], sid),
            ).fetchone()
        fields["status"] = "superseded" if dup else "needs_review"
        meta = {**source["metadata"], **fields.pop("metadata", {})}
        text = fields.get("content_text") or source["content_text"] or ""
        stages = not dup and len(text.strip()) >= 50
        if dup:
            meta["duplicate_of"] = str(dup["id"])
        else:  # near-duplicate: flag only, the human decides (status stays needs_review)
            sh = simhash64(text)
            if sh is not None:
                fields["simhash"] = sh
                near = find_near_duplicate(conn, sid, sh)
                if near:
                    meta["near_duplicate_of"] = near
        if stages:
            meta["enrich"] = "pending"
        fields["metadata"] = Jsonb(meta)
        sets = ", ".join(f"{k}=%s" for k in fields)
        conn.execute(f"UPDATE sources SET {sets}, updated_at=now() WHERE id=%s", (*fields.values(), sid))
        if stages:
            enqueue_stages(conn, sid)
        conn.execute("UPDATE jobs SET status='done', locked_by=NULL, updated_at=now() WHERE id=%s", (job["id"],))
        conn.commit()
        log("job done", job=str(job["id"]), type=job["type"], status=fields["status"])
    except Exception as e:  # noqa: BLE001 — every failure must surface in Inbox
        conn.rollback()
        fail_job(conn, job, e, sid)


def fail_job(conn, job: dict, e: Exception, sid) -> None:
    stage = job["type"] in STAGE_TYPES
    limited = isinstance(e, RateLimited)  # not the source's fault: wait out the hourly window, keep attempts
    status = getattr(getattr(e, "response", None), "status_code", 0)
    client_error = 400 <= status < 500 and status not in (408, 429)  # 404/403/400 won't fix themselves
    permanent = not limited and (isinstance(e, Blocked) or client_error or job["attempts"] >= MAX_ATTEMPTS)
    msg = f"{type(e).__name__}: {e}"[:500]
    conn.execute(
        """UPDATE jobs SET status=%s, error=%s, locked_by=NULL,
           attempts = attempts - %s::int,
           run_after = now() + CASE WHEN %s THEN interval '30 minutes'
                                    ELSE interval '1 minute' * power(2, attempts) END,
           updated_at=now() WHERE id=%s""",
        ("dead" if permanent else "queued", msg, int(limited), limited, job["id"]),
    )
    if not stage:
        conn.execute(
            "UPDATE sources SET status=%s, error=%s, updated_at=now() WHERE id=%s",
            ("failed" if permanent else "captured", msg, sid),
        )
    elif job["type"] == "evaluate":
        eid = (job.get("payload") or {}).get("evaluation_id")
        if eid:
            if permanent:
                conn.execute(
                    "UPDATE evaluations SET run_state='error', error=%s, updated_at=now() WHERE id=%s",
                    (msg, eid),
                )
            else:
                conn.execute(
                    "UPDATE evaluations SET run_state='queued', error=NULL, updated_at=now() WHERE id=%s",
                    (eid,),
                )
    elif job["type"] == "reextract":
        pass  # source stays untouched (stage-like, no enrich state)
    elif permanent:  # the source stays usable (needs_review); the Inbox shows what is missing
        conn.execute(
            "UPDATE sources SET metadata = metadata || %s, updated_at=now() WHERE id=%s",
            (Jsonb({"enrich": f"error: {job['type']} — {msg}"[:300]}), sid),
        )
    conn.commit()
    log("job failed", job=str(job["id"]), error=msg, permanent=permanent, trace=traceback.format_exc()[-800:])


def heartbeat_loop() -> None:
    """Own thread + connection: a 10-minute LLM job must not make /api/health report a dead worker."""
    while True:
        try:
            with psycopg.connect(DATABASE_URL, autocommit=True) as c:
                c.execute(
                    """INSERT INTO settings (key, value) VALUES ('worker_heartbeat', to_jsonb(now()))
                       ON CONFLICT (key) DO UPDATE SET value=to_jsonb(now()), updated_at=now()"""
                )
        except Exception:  # noqa: BLE001 — a missed beat is visible in /api/health, never fatal
            pass
        time.sleep(15)


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with psycopg.connect(DATABASE_URL, autocommit=True) as conn:
        migrate(conn)
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        log("worker up", id=WORKER_ID)
        threading.Thread(target=heartbeat_loop, daemon=True).start()
        threading.Thread(target=api.serve, daemon=True).start()
        while True:
            job = claim_job(conn)
            conn.commit()
            if job:
                run_job(conn, job)
            else:
                time.sleep(2)


if __name__ == "__main__":
    main()
