"""AMEERA worker: migrations at boot, then a Postgres job loop (FOR UPDATE SKIP LOCKED + 15-min lease).

Lot 1 handlers: fetch (URL), file (uploaded PDF/image), note (text). Extraction/embeddings land in S3.
"""
import hashlib
import json
import logging
import os
import socket
import time
import traceback
from pathlib import Path

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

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


def pdf_text(data: bytes) -> str:
    import pymupdf

    with pymupdf.open(stream=data, filetype="pdf") as doc:
        return "\n\n".join(page.get_text() for page in doc)


def ocr_image(path: Path) -> str:
    # S2 drill decides PP-OCRv6 vs rapidocr (plan Q16). Lot 1: use whichever is installed.
    try:
        from paddleocr import PaddleOCR

        res = PaddleOCR(lang=os.environ.get("OCR_LANG", "fr")).predict(str(path))
        return "\n".join(t for r in res for t in r["rec_texts"])
    except ImportError:
        pass
    try:
        from rapidocr import RapidOCR

        out = RapidOCR()(str(path))
        return "\n".join(out.txts or [])
    except ImportError:
        raise RuntimeError("Aucun moteur OCR installé (paddleocr ou rapidocr) — voir infra/drills/ocr_drill.py")


def handle_fetch(conn, source: dict) -> dict:
    import trafilatura

    final_url, ctype, body = safe_get(source["url"])
    if "pdf" in ctype or final_url.lower().endswith(".pdf"):
        h, rel = store_snapshot(body, "pdf")
        return {"kind": "pdf", "content_hash": h, "snapshot_path": rel, "content_text": pdf_text(body), "canonical_url": final_url}
    h, rel = store_snapshot(body, "html")
    html = body.decode("utf-8", errors="replace")
    doc = trafilatura.bare_extraction(html, url=final_url, with_metadata=True, include_formatting=True)
    if not doc or not doc.text:
        raise RuntimeError("Texte introuvable dans la page (page vide, JS-only ou paywall)")
    return {
        "content_hash": h, "snapshot_path": rel, "content_text": doc.text, "canonical_url": final_url,
        "title": doc.title, "author": doc.author, "language": getattr(doc, "language", None),
    }


def handle_file(conn, source: dict) -> dict:
    p = DATA_DIR / source["snapshot_path"]
    data = p.read_bytes()
    if source["kind"] == "pdf":
        text = pdf_text(data)
        if len(text.strip()) < 50:  # scanned PDF -> OCR in S2
            raise RuntimeError("PDF sans couche texte : OCR des PDF scannés arrive en S2")
        return {"content_text": text}
    return {"content_text": ocr_image(p)}


def handle_note(conn, source: dict) -> dict:
    return {}


HANDLERS = {"fetch": handle_fetch, "file": handle_file, "note": handle_note}


def claim_job(conn):
    return conn.execute(
        """
        UPDATE jobs SET status='running', locked_by=%s, locked_at=now(), attempts=attempts+1, updated_at=now()
        WHERE id = (
          SELECT id FROM jobs
          WHERE (status='queued' AND run_after <= now())
             OR (status='running' AND locked_at < now() - interval '15 minutes')
          ORDER BY run_after
          FOR UPDATE SKIP LOCKED LIMIT 1)
        RETURNING *""",
        (WORKER_ID,),
    ).fetchone()


def run_job(conn, job: dict) -> None:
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
        if dup:
            fields["metadata"] = Jsonb({**source["metadata"], "duplicate_of": str(dup["id"])})
        sets = ", ".join(f"{k}=%s" for k in fields)
        conn.execute(f"UPDATE sources SET {sets}, updated_at=now() WHERE id=%s", (*fields.values(), sid))
        conn.execute("UPDATE jobs SET status='done', locked_by=NULL, updated_at=now() WHERE id=%s", (job["id"],))
        conn.commit()
        log("job done", job=str(job["id"]), type=job["type"], status=fields["status"])
    except Exception as e:  # noqa: BLE001 — every failure must surface in Inbox
        conn.rollback()
        permanent = isinstance(e, Blocked) or job["attempts"] >= MAX_ATTEMPTS
        msg = f"{type(e).__name__}: {e}"[:500]
        conn.execute(
            """UPDATE jobs SET status=%s, error=%s, locked_by=NULL,
               run_after = now() + (interval '1 minute' * power(2, attempts)), updated_at=now() WHERE id=%s""",
            ("dead" if permanent else "queued", msg, job["id"]),
        )
        conn.execute(
            "UPDATE sources SET status=%s, error=%s, updated_at=now() WHERE id=%s",
            ("failed" if permanent else "captured", msg, sid),
        )
        conn.commit()
        log("job failed", job=str(job["id"]), error=msg, permanent=permanent, trace=traceback.format_exc()[-800:])


def heartbeat(conn) -> None:
    conn.execute(
        """INSERT INTO settings (key, value) VALUES ('worker_heartbeat', to_jsonb(now()))
           ON CONFLICT (key) DO UPDATE SET value=to_jsonb(now()), updated_at=now()"""
    )
    conn.commit()


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with psycopg.connect(DATABASE_URL, autocommit=True) as conn:
        migrate(conn)
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        log("worker up", id=WORKER_ID)
        last_beat = 0.0
        while True:
            if time.monotonic() - last_beat > 15:
                heartbeat(conn)
                last_beat = time.monotonic()
            job = claim_job(conn)
            conn.commit()
            if job:
                run_job(conn, job)
            else:
                time.sleep(2)


if __name__ == "__main__":
    main()
