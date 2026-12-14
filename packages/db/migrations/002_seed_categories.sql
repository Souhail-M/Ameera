-- Q31: 3 seeded categories with an example criteria document (editable in Réglages → Critères).
INSERT INTO categories (name, slug, description) VALUES
  ('OCR', 'ocr', 'Reconnaissance de texte dans PDF et images'),
  ('Embeddings', 'embeddings', 'Modèles d''embedding pour la recherche sémantique'),
  ('LLM local', 'llm-local', 'Modèles de langage exécutables sur la machine');

INSERT INTO criteria_revisions (category_id, body_md)
SELECT id, $doc$---
category: ocr
unknown_penalty: 0.25
hard_constraints:
  - { attribute: license, rule: "in [apache-2.0, mit, bsd]" }
  - { attribute: self_hostable, rule: "== true" }
dimensions:
  capability: { weight: 50, attributes: [ { name: cer_fr, direction: lower }, { name: languages, direction: higher } ] }
  cost:       { weight: 25, attributes: [ { name: price_per_1k_pages_eur, direction: lower } ] }
  ops:        { weight: 15, attributes: [ { name: ram_gb, direction: lower } ] }
  fit:        { weight: 10, attributes: [ { name: arm64, direction: higher } ] }
profiles:
  best_capability: { capability: 70, cost: 10, ops: 10, fit: 10 }
  cheapest:        { capability: 20, cost: 60, ops: 10, fit: 10 }
---
## Ce qui compte pour moi
Documents FR imprimés surtout ; le manuscrit est secondaire.
Doit tourner sur ARM sans GPU.
$doc$ FROM categories WHERE slug = 'ocr';

INSERT INTO criteria_revisions (category_id, body_md)
SELECT id, $doc$---
category: embeddings
unknown_penalty: 0.25
hard_constraints:
  - { attribute: self_hostable, rule: "== true" }
dimensions:
  capability: { weight: 50, attributes: [ { name: mteb_multilingual, direction: higher }, { name: context_tokens, direction: higher } ] }
  cost:       { weight: 25, attributes: [ { name: price_per_1m_tokens_eur, direction: lower } ] }
  ops:        { weight: 15, attributes: [ { name: ram_gb, direction: lower }, { name: params_m, direction: lower } ] }
  fit:        { weight: 10, attributes: [ { name: dims, direction: higher } ] }
profiles:
  best_capability: { capability: 70, cost: 10, ops: 10, fit: 10 }
  self_hosted:     { capability: 40, cost: 10, ops: 40, fit: 10 }
---
## Ce qui compte pour moi
Contenu FR + EN. Doit tenir en RAM à côté d'un LLM 4B sur 12 Go.
$doc$ FROM categories WHERE slug = 'embeddings';

INSERT INTO criteria_revisions (category_id, body_md)
SELECT id, $doc$---
category: llm-local
unknown_penalty: 0.25
hard_constraints:
  - { attribute: self_hostable, rule: "== true" }
  - { attribute: ram_gb, rule: "<= 5" }
dimensions:
  capability: { weight: 50, attributes: [ { name: json_schema_adherence, direction: higher }, { name: french_quality, direction: higher } ] }
  cost:       { weight: 25, attributes: [ { name: price_eur, direction: lower } ] }
  ops:        { weight: 15, attributes: [ { name: tokens_per_s_cpu, direction: higher }, { name: ram_gb, direction: lower } ] }
  fit:        { weight: 10, attributes: [ { name: context_tokens, direction: higher } ] }
profiles:
  best_capability: { capability: 70, cost: 10, ops: 10, fit: 10 }
  cheapest:        { capability: 30, cost: 40, ops: 20, fit: 10 }
---
## Ce qui compte pour moi
Extraction JSON fiable en français, en batch, sur 2 cœurs ARM.
$doc$ FROM categories WHERE slug = 'llm-local';
