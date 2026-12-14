"""Near-duplicate detection (S4): 64-bit SimHash over word 3-shingles. Stdlib only.

Only ever flags: the worker stores the hit in sources.metadata.near_duplicate_of for the human review queue.
"""
import hashlib
import re
import unicodedata

NEAR_DUP_MAX_DISTANCE = 10  # eval/dedup_pairs.jsonl: recall 9/10, 0 false positives (3 gave 2/10); 11 starts flagging release-note siblings
MIN_WORDS = 20  # below this a simhash is noise (two different short notes would collide)
_MASK = (1 << 64) - 1


def _words(text: str) -> list[str]:
    s = unicodedata.normalize("NFKD", text.lower())
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"[^\w\s]|_", " ", s).split()


def simhash64(text: str) -> int | None:
    """Signed 64-bit SimHash (fits Postgres bigint), or None when the text is too short."""
    w = _words(text or "")
    if len(w) < MIN_WORDS:
        return None
    v = [0] * 64
    for i in range(len(w) - 2):
        h = int.from_bytes(hashlib.blake2b(" ".join(w[i:i + 3]).encode(), digest_size=8).digest(), "big")
        for b in range(64):
            v[b] += 1 if h >> b & 1 else -1
    out = sum(1 << b for b in range(64) if v[b] > 0)
    return out - (1 << 64) if out >> 63 else out


def hamming(a: int, b: int) -> int:
    return bin((a ^ b) & _MASK).count("1")  # masking makes signed and unsigned inputs equivalent


def find_near_duplicate(conn, sid, sh: int) -> dict | None:
    """Closest other live source within NEAR_DUP_MAX_DISTANCE. conn uses dict_row."""
    # ponytail: full scan in Python, fine below ~10k sources; move to SQL bit_count or banded LSH beyond.
    rows = conn.execute(
        "SELECT id, title, simhash FROM sources WHERE id<>%s AND simhash IS NOT NULL AND status NOT IN ('rejected','failed')",
        (sid,),
    ).fetchall()
    best = None
    for r in rows:
        d = hamming(sh, r["simhash"])
        if d <= NEAR_DUP_MAX_DISTANCE and (best is None or d < best["distance"]):
            best = {"id": str(r["id"]), "distance": d, "title": r["title"]}
    return best
