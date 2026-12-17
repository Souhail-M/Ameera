"""Internal HTTP API for the web app (docker network only, port not published): /search, /chat.

Runs in its own thread so search stays responsive while the job loop is busy with a 3-minute LLM extraction.
Query embedding shares the torch model through embed._LOCK.
"""
import json
import logging
import os
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import psycopg
from psycopg.rows import dict_row

import chat
from search import hybrid_search

DATABASE_URL = os.environ["DATABASE_URL"]
PORT = int(os.environ.get("API_PORT", "8001"))
UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
_chats = threading.Semaphore(3)  # Ollama serialises anyway; more waiting threads only hold DB connections


def _run_chat(message_id: str) -> None:
    try:
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
            chat.answer(conn, message_id)
    finally:
        _chats.release()


def fail_stale_pending() -> None:
    """A restart kills in-flight answers: show them as failed instead of an eternal spinner."""
    with psycopg.connect(DATABASE_URL, autocommit=True) as c:
        c.execute("UPDATE chat_messages SET status='error', error='Interrompu par un redémarrage' WHERE status='pending'")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):  # no request lines: queries are private
        pass

    def _send(self, code: int, body: dict) -> None:
        data = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self._send(200 if self.path == "/healthz" else 404, {"ok": self.path == "/healthz"})

    def do_POST(self):
        try:
            n = int(self.headers.get("Content-Length") or 0)
            if n > 16_384:
                return self._send(413, {"error": "trop gros"})
            body = json.loads(self.rfile.read(n) or b"{}")
            if not isinstance(body, dict):
                raise ValueError
        except (ValueError, json.JSONDecodeError):
            return self._send(400, {"error": "JSON invalide"})
        try:
            if self.path == "/search":
                return self._search(body)
            if self.path == "/chat":
                return self._chat(body)
        except Exception as e:  # noqa: BLE001 — never leak internals to the web tier
            logging.error('{"m":"api error","path":"%s","err":"%s"}', self.path, type(e).__name__)
            return self._send(500, {"error": "erreur interne"})
        self._send(404, {"error": "inconnu"})

    def _search(self, b: dict) -> None:
        q, pid = b.get("query"), b.get("project_id")
        if not isinstance(q, str) or not q.strip() or (pid is not None and not (isinstance(pid, str) and UUID.match(pid))):
            return self._send(400, {"error": "paramètres invalides"})
        levels = b.get("levels")
        if levels is not None and not (isinstance(levels, list) and levels and all(x in ("public", "private") for x in levels)):
            return self._send(400, {"error": "paramètres invalides"})
        limit = b.get("limit", 10)
        limit = limit if isinstance(limit, int) and 1 <= limit <= 30 else 10
        t0 = time.monotonic()
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
            results = hybrid_search(conn, q, pid, limit, levels)
        self._send(200, {"results": results, "took_ms": int((time.monotonic() - t0) * 1000)})

    def _chat(self, b: dict) -> None:
        mid = b.get("message_id")
        if not (isinstance(mid, str) and UUID.match(mid)):
            return self._send(400, {"error": "message_id invalide"})
        if not _chats.acquire(blocking=False):
            return self._send(429, {"error": "trop de réponses en cours"})
        threading.Thread(target=_run_chat, args=(mid,), daemon=True).start()
        self._send(202, {"ok": True})


def serve() -> None:
    fail_stale_pending()
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
