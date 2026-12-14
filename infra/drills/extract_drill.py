"""S3 drill: both extraction routes return schema-valid JSON whose claims survive verbatim-quote validation.

Run in the worker container:  docker exec $(docker ps -q --filter label=ameera.service=worker) python drills/extract_drill.py [gemini|local]
(local = LFM3-1.7B on CPU, about 1 min for this tiny document.)
"""
import sys
import time

sys.path.insert(0, "/app")
import enrich  # noqa: E402
import llm  # noqa: E402

DOC = ("Qwen3 4B est un modèle de langage publié par Alibaba sous licence Apache-2.0. "
       "Quantifié en Q4, il occupe environ 2,6 Go de RAM et supporte un contexte de 32 768 tokens. "
       "Selon l'éditeur, il égale Qwen2.5 7B sur plusieurs benchmarks de raisonnement.")

for provider in sys.argv[1:] or ["gemini", "local"]:
    if provider == "gemini" and not llm.GEMINI_KEY:
        print("gemini: ignoré (GEMINI_API_KEY vide)")
        continue
    system = enrich.SYSTEM.format(n_ent=5, n_cl=6, categories="Catégories disponibles : aucune.")
    t0 = time.time()
    raw, prov, model, usage = llm.generate_json("gemini" if provider == "gemini" else "local", system,
                                                f"Titre : Qwen3\n\n<document>\n{DOC}\n</document>", enrich.SCHEMA)
    data = enrich.validate(raw, DOC)
    assert data["entities"], "aucune entité"
    print(f"{provider}: {prov}:{model} {time.time() - t0:.1f}s, {len(data['entities'])} entités, "
          f"{len(data['claims'])}/{len(raw.get('claims') or [])} claims valides, tokens {usage}")
    print("  résumé:", data["summary"][:160])
    for c in data["claims"]:
        print(f"  - {c['entity']}.{c['attribute']} = {c['value_num'] or c['value_text']} {c['unit'] or ''} [{c['evidence_kind']}/{c['confidence']}]")
print("extract drill ok")
