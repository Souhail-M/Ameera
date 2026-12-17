"""S6 hybrid retrieval: chunk-level FTS + vector + entity-name trigram, fused with RRF (k=60, plan §7).

Rejected/failed/superseded sources never surface. `secret` chunks are returned (the user may see their own
text) but chat.py never sends them to a model.
"""
import re
import unicodedata

import embed

RRF_K = 60
POOL = 30  # candidates per ranker before fusion
PER_SOURCE = 3  # diversity: one long document must not fill the answer
LIVE = "s.status IN ('needs_review','accepted')"
_STOP = set("""a au aux avec ce ces dans de des du elle en et il ils je la le les leur lui ma mais me meme mes moi mon ne nos
notre nous on ou par pas pour qu que qui sa se ses son sur ta te tes toi ton tu un une vos votre vous est sont quel quelle
quels quelles comment quoi ca cet cette the of and or to in is are was be for on with that this it as at by an from what
which who how do does i you me my""".split())


def _fold(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", s.lower()) if unicodedata.category(c) != "Mn")


def tokens(query: str) -> list[str]:
    """Distinct content words (accent-folded, stopwords dropped) for the OR-style FTS query."""
    out: list[str] = []
    for w in re.findall(r"\w+", _fold(query)):
        if len(w) >= 2 and w not in _STOP and w not in out:
            out.append(w)
    return out[:12]


def rrf(rankings: dict[str, list[str]], k: int = RRF_K) -> list[tuple[str, float, list[str]]]:
    """rankings: {ranker name: [id, ...] best first}. Returns [(id, score, rankers that hit it)] best first."""
    score: dict[str, float] = {}
    hit: dict[str, list[str]] = {}
    for name, ids in rankings.items():
        for rank, i in enumerate(ids, 1):
            score[i] = score.get(i, 0.0) + 1.0 / (k + rank)
            hit.setdefault(i, []).append(name)
    return sorted(((i, s, hit[i]) for i, s in score.items()), key=lambda t: -t[1])


def _scope(project_id: str | None, levels: list[str] | None = None) -> tuple[str, list]:
    sql, args = "", []
    if project_id:
        sql += " AND (s.project_id = %s OR s.id IN (SELECT source_id FROM project_sources WHERE project_id = %s))"
        args += [project_id, project_id]
    if levels:  # agent API: filter before ranking, so private sources cannot crowd out public ones
        sql += " AND s.sensitivity::text = ANY(%s)"
        args.append(levels)
    return sql, args


def hybrid_search(conn, query: str, project_id: str | None = None, limit: int = 10,
                  levels: list[str] | None = None) -> list[dict]:
    query = query.strip()[:1000]
    if not query:
        return []
    scope, sargs = _scope(project_id, levels)
    rankings: dict[str, list[str]] = {}

    qvec = None
    try:
        qvec = str(embed.embed_query(query))
    except Exception:  # noqa: BLE001 — no model (or NaN guard): degrade to FTS + entities, never fail the search
        pass
    if qvec:
        rankings["vec"] = [str(r["id"]) for r in conn.execute(
            f"""SELECT c.id FROM source_chunks c JOIN sources s ON s.id = c.source_id
                WHERE {LIVE} AND c.embedding IS NOT NULL{scope}
                ORDER BY c.embedding <=> %s::vector LIMIT {POOL}""",  # ponytail: HNSW post-filter, raise ef_search if recall drops
            (*sargs, qvec)).fetchall()]

    toks = tokens(query)
    if toks:
        rankings["fts"] = _fts(conn, toks, scope, sargs)

    ent = _entity_chunks(conn, query, qvec, scope, sargs)
    if ent:
        rankings["entity"] = ent

    fused = rrf(rankings)[: limit * 2]
    if not fused:
        return []
    ids = [i for i, _, _ in fused]
    rows = {str(r["id"]): r for r in conn.execute(
        """SELECT c.id, c.text, c.ord, s.id AS source_id, s.title, s.url, s.kind, s.status, s.sensitivity
           FROM source_chunks c JOIN sources s ON s.id = c.source_id WHERE c.id = ANY(%s::uuid[])""", (ids,)).fetchall()}
    out: list[dict] = []
    per: dict[str, int] = {}
    for cid, sc, matched in fused:
        r = rows.get(cid)
        if not r:
            continue
        sid = str(r["source_id"])
        if per.get(sid, 0) >= PER_SOURCE:
            continue
        per[sid] = per.get(sid, 0) + 1
        out.append({
            "chunk_id": cid, "source_id": sid, "title": r["title"] or r["url"] or "Sans titre", "url": r["url"],
            "kind": r["kind"], "status": r["status"], "sensitivity": r["sensitivity"],
            "text": "" if r["sensitivity"] == "secret" else r["text"],
            "score": round(sc, 5), "matched": matched,
        })
        if len(out) >= limit:
            break
    return out


def _fts(conn, toks: list[str], scope: str, sargs: list) -> list[str]:
    rows = conn.execute(
        f"""SELECT c.id FROM source_chunks c JOIN sources s ON s.id = c.source_id,
                 to_tsquery('simple', immutable_unaccent(%s)) q
            WHERE {LIVE} AND c.fts @@ q{scope}
            ORDER BY ts_rank_cd(c.fts, q) DESC LIMIT {POOL}""",
        (" | ".join(toks), *sargs)).fetchall()
    return [str(r["id"]) for r in rows]


def _entity_chunks(conn, query: str, qvec: str | None, scope: str, sargs: list) -> list[str]:
    """Sources linked to an entity whose name appears in the query -> their 2 best chunks (by vector, else first)."""
    order = "c.embedding <=> %s::vector" if qvec else "c.ord"
    vec_args = [qvec, qvec] if qvec else []  # `order` appears twice in the SQL below
    rows = conn.execute(
        f"""WITH hit AS (
              SELECT DISTINCT se.source_id FROM entities e JOIN source_entities se ON se.entity_id = e.id
              WHERE e.merged_into_id IS NULL AND e.status <> 'rejected' AND length(e.canonical_name) >= 4
                AND word_similarity(immutable_unaccent(e.canonical_name), immutable_unaccent(%s)) >= 0.7),
            r AS (
              SELECT c.id, row_number() OVER (PARTITION BY c.source_id ORDER BY {order}) AS rn, {order} AS d
              FROM source_chunks c JOIN hit ON hit.source_id = c.source_id JOIN sources s ON s.id = c.source_id
              WHERE {LIVE}{scope})
            SELECT id FROM r WHERE rn <= 2 ORDER BY d LIMIT 20""",
        (query, *vec_args, *sargs),
    ).fetchall()
    return [str(r["id"]) for r in rows]
