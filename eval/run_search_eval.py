"""Search recall eval (S6). Runs INSIDE the worker container (needs the embedding model and Postgres):

    docker cp eval <worker>:/tmp/eval && docker exec -w /app <worker> python /tmp/eval/run_search_eval.py

Seeds search_corpus.jsonl as public/accepted sources tagged metadata.eval, runs search_queries.jsonl through
hybrid_search, prints hit@1/hit@3 and the misses, then deletes what it seeded. Exit 1 if hit@3 < 0.85.
"""
import json
import os
import pathlib
import sys

sys.path.insert(0, "/app")
import psycopg  # noqa: E402
from psycopg.rows import dict_row  # noqa: E402
from psycopg.types.json import Jsonb  # noqa: E402

from embed import embed_source  # noqa: E402
from search import hybrid_search  # noqa: E402

HERE = pathlib.Path(__file__).parent
rows = lambda f: [json.loads(l) for l in (HERE / f).read_text(encoding="utf-8").splitlines() if l.strip()]  # noqa: E731


def cleanup(conn):
    ids = [r["id"] for r in conn.execute("SELECT id FROM sources WHERE metadata->>'eval'='true'")]
    conn.execute("DELETE FROM source_chunks WHERE source_id = ANY(%s)", (ids,))
    conn.execute("DELETE FROM sources WHERE id = ANY(%s)", (ids,))
    conn.commit()


def main() -> int:
    with psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row) as conn:
        cleanup(conn)
        try:
            for d in rows("search_corpus.jsonl"):
                s = conn.execute(
                    """INSERT INTO sources (kind,title,content_text,status,sensitivity,metadata)
                       VALUES ('note',%s,%s,'accepted','public',%s) RETURNING *""",
                    (d["title"], d["text"], Jsonb({"eval": "true", "eval_id": d["id"]}))).fetchone()
                embed_source(conn, s)
            conn.commit()
            qs = rows("search_queries.jsonl")
            h1 = h3 = 0
            for q in qs:
                res = hybrid_search(conn, q["q"], None, 10)
                got = [conn.execute("SELECT metadata->>'eval_id' AS e FROM sources WHERE id=%s", (r["source_id"],)).fetchone()["e"]
                       for r in res]
                h1 += got[:1] == [q["expect"]]
                ok = q["expect"] in got[:3]
                h3 += ok
                if not ok:
                    print(f"MISS  {q['q']!r}  expected {q['expect']}  got {got[:3]}")
            n = len(qs)
            print(f"hit@1 {h1}/{n} ({h1/n:.0%})   hit@3 {h3}/{n} ({h3/n:.0%})")
            return 0 if h3 / n >= 0.85 else 1
        finally:
            cleanup(conn)


if __name__ == "__main__":
    sys.exit(main())
