"""S3 embeddings: chunk a source's text and store 768-d EmbeddingGemma 2 vectors in source_chunks.

Text tower only (README: vision_config/audio_config = None -> 270M, ~2.6 GB peak RSS instead of 4.5 GB), fp32
(fp16 gives NaN, no native bf16 on Ampere A1). Runs in the worker process; the model loads on first use.
"""
import functools
import os
import re
import threading
import time

MODEL = os.environ.get("EMBEDDING_MODEL", "google/embeddinggemma-2")
DIM = int(os.environ.get("EMBEDDING_DIM", "768"))
VERSION = "v1-text-fp32"
CHUNK_CHARS, OVERLAP, MAX_CHUNKS = 1600, 200, 150  # ~400 tokens; 150 chunks ~ 8 min on 2 cores < 15 min lease


def chunk(text: str) -> list[str]:
    """Greedy paragraph packing up to CHUNK_CHARS, carrying the last OVERLAP chars into the next chunk."""
    pieces: list[str] = []
    for para in re.split(r"\n\s*\n", text.strip()):
        para = para.strip()
        while len(para) > CHUNK_CHARS:  # oversized paragraph: cut on a sentence end, else hard cut
            cut = max(para.rfind(". ", 0, CHUNK_CHARS), para.rfind("\n", 0, CHUNK_CHARS))
            cut = cut + 1 if cut > CHUNK_CHARS // 2 else CHUNK_CHARS
            pieces.append(para[:cut].strip())
            para = para[cut:].strip()
        if para:
            pieces.append(para)
    out: list[str] = []
    cur = ""
    for p in pieces:
        if cur and len(cur) + len(p) + 2 > CHUNK_CHARS:
            out.append(cur)
            cur = cur[-OVERLAP:].split(" ", 1)[-1] + "\n\n" + p  # start the overlap on a word boundary
        else:
            cur = f"{cur}\n\n{p}" if cur else p
    if cur:
        out.append(cur)
    return out[:MAX_CHUNKS]


@functools.cache
def _model():
    import torch
    from sentence_transformers import SentenceTransformer

    m = SentenceTransformer(MODEL, device="cpu", model_kwargs={"torch_dtype": torch.float32},
                            config_kwargs={"vision_config": None, "audio_config": None})
    m.max_seq_length = 512  # chunks are ~400 tokens; bounds memory and time
    return m


_LOCK = threading.Lock()  # the job loop and the HTTP thread (query embedding) share one torch model


def embed_texts(texts: list[str], prompt_name: str = "document") -> list[list[float]]:
    out: list[list[float]] = []
    for i in range(0, len(texts), 4):
        with _LOCK:  # per batch: a search must not wait for a whole 200-chunk document
            vecs = _model().encode(texts[i:i + 4], prompt_name=prompt_name, normalize_embeddings=True, batch_size=4)
        if vecs.shape[1] != DIM or not bool((vecs == vecs).all()):  # NaN guard (dtype regressions)
            raise RuntimeError(f"Embeddings invalides : dims={vecs.shape[1]}, NaN={not bool((vecs == vecs).all())}")
        out.extend(vecs.tolist())
        time.sleep(0.01)  # CPython locks are not fair: give a waiting query its turn
    return out


def embed_query(text: str) -> list[float]:
    return embed_texts([text[:2000]], prompt_name="query")[0]


def embed_source(conn, source: dict) -> None:
    sid = source["id"]
    chunks = chunk(source["content_text"] or "")
    conn.execute("DELETE FROM source_chunks WHERE source_id=%s", (sid,))  # re-embedding replaces
    if not chunks:
        return
    vecs = embed_texts(chunks)
    for i, (t, v) in enumerate(zip(chunks, vecs)):
        conn.execute(
            """INSERT INTO source_chunks (source_id, ord, text, token_count, embedding, embedding_model, embedding_dim, embedding_version)
               VALUES (%s,%s,%s,%s,%s::vector,%s,%s,%s)""",
            (sid, i, t, len(t) // 4, str(v), MODEL, DIM, VERSION),  # token_count ≈ chars/4
        )


if __name__ == "__main__":  # self-check, no model: python embed.py
    long = "\n\n".join(f"Paragraphe {i}. " + "mot " * 150 for i in range(12))
    cs = chunk(long)
    assert 3 <= len(cs) <= 12 and all(len(c) <= CHUNK_CHARS + OVERLAP + 4 for c in cs), [len(c) for c in cs]
    assert chunk("   ") == [] and chunk("court") == ["court"]
    assert len(chunk("x" * 5000)) == 4  # no whitespace: hard cuts
    print("embed ok")
