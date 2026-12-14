"""S1 drill (plan Q15): EmbeddingGemma 2 loads on CPU in fp32, returns 768-dim finite vectors.

Run inside the worker container:  docker exec $(docker ps -q --filter label=ameera.service=worker) python drills/embed_drill.py
"""
import resource
import time

import numpy as np
import torch
from sentence_transformers import SentenceTransformer

MODEL = "google/embeddinggemma-2"

t0 = time.time()
# fp32 on purpose: fp16 returns NaN for this model; Ampere A1 has no native bf16.
m = SentenceTransformer(MODEL, device="cpu", model_kwargs={"torch_dtype": torch.float32})
load_s = time.time() - t0

texts = ["bonjour, ceci est un test d'AMEERA", "hello, this is an AMEERA test", "PP-OCRv6 tourne sur ARM"]
t0 = time.time()
emb = m.encode(texts, normalize_embeddings=True)
enc_s = time.time() - t0

assert emb.shape == (3, 768), f"dims inattendues: {emb.shape}"
assert np.isfinite(emb).all(), "NaN/inf dans les embeddings (dtype ?)"
sim_fr_en = float(emb[0] @ emb[1])
assert sim_fr_en > float(emb[0] @ emb[2]), "FR/EN équivalents moins proches qu'un texte sans rapport"

peak_mb = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024
print(f"embed ok: load {load_s:.1f}s, encode 3 textes {enc_s:.2f}s, sim fr/en {sim_fr_en:.3f}, pic RSS {peak_mb:.0f} Mo")
# ponytail: loads the full 740M (text+vision+audio). Text-tower-only loading (Q15, ~270M) is wired in S3
# once the model card's encoder-disable option is confirmed; this drill's RSS tells you how urgent that is.
