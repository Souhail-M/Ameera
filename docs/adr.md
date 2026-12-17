# ADRs — AMEERA

Une ligne de décision + la raison. Détail et historique : plan `cerith-v2.md` (questions Q1–Q33).

| ADR | Décision | Pourquoi |
|---|---|---|
| 001 | Postgres 17 + pgvector, store unique | Un seul système à sauvegarder et opérer sur 12 Go |
| 002 | Une base, `scope` en colonne | Pas cinq mémoires à synchroniser |
| 003 | Tables noyau ; claims bitemporelles jamais supprimées ; `Entity` absorbe Resource/Concept | Historique et réversibilité |
| 004 | Gemini (`gemini-3.5-flash-lite`, fallback `3.8-flash`) pour le public, `qwen3:4b` local pour le privé (remplacé par LFM3-1.7B, ADR-019) | Gratuit ; le free tier Gemini sert à entraîner Google, donc public seulement |
| 005 | PP-OCRv6 (index Paddle ARM), fallback `rapidocr` ; PP-StructureV3 en v1.1 | Pas de wheel Paddle aarch64 sur PyPI ; RAM |
| 006 | `google/embeddinggemma-2`, 768 dims, fp32, texte seul en v1 | fp16 = NaN ; espace partagé : la vision s'ajoute sans réindexer |
| 007 | Pas de MinIO : disque local content-addressed + backup externe | Simplicité |
| 008 | Skills en export seul, pas de script d'install | Tu gardes la main sur ce qui entre dans tes agents |
| 009 | 4 espaces UI + Réglages ; projets manuels ; veille/Telegram/audio en v2 | Périmètre |
| 010 | Agents/subagents = catégories d'entités | Pas de génération d'agents en v1 |
| 011 | Score déterministe en code ; le LLM extrait et explique seulement | Mêmes entrées → mêmes scores |
| 012 | Single-user | Pas de multi-tenant |
| 013 | Routing par sensibilité max des chunks ; défaut `private` ; `secret` = aucun LLM | Fail-closed ; aucune fuite par le chat |
| 014 | Critères = un document Markdown+YAML par catégorie, révisions immuables, édité dans l'app | Le code lit le YAML, le modèle lit la prose, tu édites les deux |
| 015 | Tout ce qui quitte la machine est chiffré `age` | GitHub est un tiers ; `secret` ne doit jamais en sortir en clair |
| 016 | Extraction : un claim n'existe que si sa citation est mot pour mot dans le texte envoyé ; confiance locale plafonnée à `medium` ; échec d'un job `embed`/`enrich` ne fait jamais échouer la source | Un LLM (surtout 4B) invente ; la capture doit rester utilisable même sans analyse |
| 017 | Quasi-doublons : SimHash 64 bits sur 3-shingles, seuil 10, seulement signalés (`metadata.near_duplicate_of`), jamais fusionnés automatiquement ; suggestions de fusion d'entités par similarité trigram/alias (seuil 0,55), décision humaine et fusion réversible | L'éval `eval/dedup_pairs.jsonl` donne rappel 9/10 et 0 faux positif au seuil 10 (seuil 3 : 2/10) ; un faux positif coûte un simple bandeau en revue |
| 018 | Critères = un document Markdown+YAML validé par catégorie, révisions immuables (nouvelle ligne à chaque sauvegarde, `evaluations` passées `stale`) ; extraction : thèmes proposés (max 4) et `category_entities` `proposed` à partir des attributs des derniers critères, jamais écrasés par une ré-extraction ; fiche entité = claims triées par `valid_from`, lues à travers `merged_into_id` ; prose des critères marquée `public` avec avertissement Gemini | Q20-Q25, Q27, Q29 : le code garde le calcul déterministe, l'humain valide les propositions du modèle et tout reste réversible |
| 019 | LLM local par défaut : `hf.co/LiquidAI/LFM3-1.7B-GGUF:QAD-Q4_0`, `LOCAL_NUM_PREDICT=1600` ; comparaison des citations normalisée sur le texte rendu (Markdown/Unicode) | Bench des 6 modèles sur la VM (2 cœurs ARM) : LFM3 ~12-13 tok/s en génération, JSON valide en 51 s (FR) et 116 s (EN) contre 231-404 s pour `qwen3:4b` ; Qwen3.5-2B tronque, Nanbeige boucle, granite invente ses citations, Bolt charge lentement. Après normalisation : 5 claims gardés sur le doc EN au lieu de 0 |
| 020 | Recherche et chat (S6) : trois classements au niveau chunk (vecteur HNSW cosinus, FTS `simple`+`unaccent` en OU sur mots-clés, noms d'entités par trigram) fusionnés par RRF k=60, max 3 chunks par source ; le chat est généré par le worker (API interne `:8001`, non publiée) sur une ligne `pending` que le web interroge ; le routage ne compte que les chunks réellement envoyés (public seul → Gemini, un privé ou un projet privé → local, `secret` jamais envoyé, liens seulement) ; l'historique envoyé à Gemini exclut les tours répondus en local ; un échec Gemini retombe sur le local ; marqueurs `[n]` invalides supprimés | La requête doit être embeddée côté worker (modèle déjà chargé) ; un thread HTTP garde la recherche réactive pendant une extraction de 3 min ; l'historique est un canal de fuite privé→Gemini s'il n'est pas filtré ; le LLM local cite mal, donc on valide chaque citation |
| 021 | Évaluations (S7) : scoring pur et déterministe dans le worker (contraintes dures éliminatoires, `unknown` non éliminatoire, min-max par attribut sur les candidats éligibles, `unknown` = `unknown_penalty` × max de dimension (1), moyenne par dimension, somme pondérée du profil ramenée sur 100 ; `insufficient_data` sans éligible ou sans valeur connue, `test` si marge < 10 ou couverture < 0,5, `switch` si le vainqueur change, sinon `keep`) ; le LLM ne rédige que l'explication (routé par sensibilité max critères+claims, jamais pour `secret`), ne modifie jamais score/verdict, échec LLM non bloquant, lignes « Contradiction : » extraites ; jobs `evaluate`/`reextract` asynchrones, `reextract` cible uniquement les nouveaux attributs et ne remplace que ces claims ; évaluation `stale` à chaque nouvelle révision de critères, relance en 1 clic | Q22-Q24/Q30 : les chiffres restent reproductibles et auditables (YAML prime sur la prose), l'explication est un confort, et l'ajout d'attributs ne nécessite pas de ré-ingérer les sources |

## ADR-022 — Agent API: read-only search for external coding agents

`POST /api/agent/search` `{query, project?, mode?}` with `Authorization: Bearer $AGENT_API_TOKEN` (empty = disabled,
change it to revoke). No LLM is called. This is a deliberate, opt-in exception to "private never leaves the box",
chosen per folder by the client: mode A returns public sources only (title, link, short snippet); mode B also returns
private sources that have a link, as title and link without query or fragment, never their text. `secret` sources and
`secret` projects are never returned. `tools/claude-hook/ameera-hook.mjs` injects the results into each Claude Code prompt.
