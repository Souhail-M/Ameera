# eval/

Jeux d'évaluation d'AMEERA, exécutables sans dépendance (stdlib Python).

1. `dedup_pairs.jsonl` : 20 paires (10 vrais quasi-doublons, 10 faux dont 9 négatifs difficiles) pour mesurer `services/worker/dedup.py` (SimHash 64 bits).
2. Critère d'acceptation : au moins 90 % des vrais doublons détectés et 0 fausse fusion au seuil `NEAR_DUP_MAX_DISTANCE`.
3. Lancer : `python eval/run_dedup_eval.py` (code de sortie 1 si le critère n'est pas tenu).
4. La sortie donne la distance de Hamming par paire, le rappel, les faux positifs et un balayage du seuil 0..16 pour choisir le seuil.
5. Ajouter une paire : une ligne JSON `{"id","a","b","dup","kind","note"}` dans `dedup_pairs.jsonl` (UTF-8, LF, textes de 700 à 1600 caractères).
6. Garder un bon équilibre : toute nouvelle paire `dup=false` doit être un cas difficile (versions consécutives, même sujet, même gabarit).
7. Une traduction FR/EN est `dup=false` : SimHash ne détecte pas les doublons inter-langues, c'est le rôle des embeddings.
8. Ne jamais mettre de données personnelles réelles dans les textes.
9. Le jeu de 20 requêtes de recherche (rappel de la recherche hybride) arrivera avec le sprint recherche (S6) : `eval/search_queries.jsonl`, à définir.
10. Le seuil retenu doit être reporté dans `dedup.py` après chaque modification du jeu.
