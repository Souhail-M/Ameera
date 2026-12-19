# AMEERA

Base de connaissance personnelle, auto-hébergée, mono-utilisateur.

Tu captures des liens, PDF, images, notes et repos GitHub. AMEERA les lit (OCR si besoin), en extrait des **claims sourcés**, les compare selon **tes critères**, et te laisse les interroger dans un **chat qui cite ses sources**. Rien de privé ne part chez un fournisseur d'IA.

> Statut : **S1–S7** livrés — auth, capture (web, PDF, images, repos GitHub), OCR, extraction routée (résumé, entités, claims, thèmes, propositions de catégories), embeddings, santé, backups, revue (accepter/rejeter sources, entités, claims et catégories, fusion réversible), signalement des quasi-doublons, Library (fiches entités et thèmes), Réglages → Critères (éditeur YAML/Markdown, révisions immuables). Recherche hybride (vecteur + mots-clés + noms d'entités, fusion RRF) dans Library, chat cité avec sessions routé par sensibilité (public → Gemini, privé → local, `secret` → jamais envoyé à un modèle), projets manuels. Évaluations déterministes par profil (contraintes dures, normalisation min-max, pénalité `unknown`, poids), explication LLM routée (YAML prime, contradictions signalées), `stale` + relance, ré-extraction ciblée des nouveaux attributs. Décisions : [`docs/adr.md`](docs/adr.md).

## Comment ça marche

```
capture (URL · PDF · image · note)
   → worker : fetch anti-SSRF → snapshot → texte (PDF / OCR)
   → job embed  : chunks ~400 tokens → vecteurs 768 d (local, texte seul)
   → job enrich : résumé + entités + claims (LLM routé par sensibilité, JSON re-validé)
   → revue → recherche hybride (FTS + vecteurs) → chat cité · fiches · évaluations
   → skills + export dist/ [suite]
```

Chaque contenu porte une **sensibilité** (`public`, `private`, `secret`) qui décide quel modèle le voit :

| Sensibilité | LLM | Pourquoi |
|---|---|---|
| `public` | Gemini (`gemini-3.5-flash-lite`, repli `3.8-flash`) | Gratuit et rapide ; le free tier sert à entraîner Google, donc public seulement |
| `private` (défaut) | LFM3-1.7B local via Ollama | Ne quitte jamais la machine |
| `secret` | aucun | Indexé localement, jamais envoyé à un LLM |

Un claim n'est gardé que si son entité a été extraite **et** si sa citation figure mot pour mot dans le texte envoyé au modèle. La comparaison ignore le rendu Markdown (`**`, backticks, liens) et les variantes Unicode (tirets, guillemets, espaces insécables) : c'est le texte visible qui doit correspondre. Les claims du modèle local sont plafonnés à `medium` (un petit modèle se croit toujours sûr de lui). Entités `proposed` et claims restent à valider en revue.

Le chat suit la sensibilité **max** des passages récupérés : un seul passage privé → LLM local.

## Modèles locaux

| Rôle | Modèle | RAM | Note |
|---|---|---|---|
| Chat + extraction privés | `hf.co/LiquidAI/LFM3-1.7B-GGUF:QAD-Q4_0` (Ollama) | ~1 Go de poids | **Mesuré sur la VM (2 cœurs ARM) : ~12-13 tok/s en génération, 50-130 tok/s en prefill** ; extraction complète en 51 s (doc FR) à 116 s (doc EN). `qwen3:4b` faisait ~2,6-3,4 tok/s (231-404 s). Entrée tronquée à 6000 caractères (`LOCAL_MAX_CHARS`), sortie plafonnée à 1600 tokens (`LOCAL_NUM_PREDICT`). Licence LFM Open v1.0 (gratuite usage perso). Un job lourd à la fois, les captures passent avant |
| Embeddings (recherche, RAG, doublons) | `google/embeddinggemma-2`, 768 dims, **fp32**, **texte seul** | ~2,6 Go de pic | `config_kwargs={vision_config: None, audio_config: None}` : 4,5 → 2,6 Go. ~150 tokens/s. Jamais fp16 (NaN) |
| OCR | PP-OCRv6, repli `rapidocr` | ~1 Go | `OCR_ENGINE=rapidocr` si Paddle échoue sur ARM |

Un seul job lourd à la fois, Ollama décharge le modèle après 5 min. Budget cible : < 10,5 Go sur 12.

## Stack

```
apps/web/            Next.js 16 (App Router) · Tailwind v4 · shadcn/ui · motion — UI, auth, capture, API
services/worker/     Python 3.12 — file de jobs Postgres, fetch anti-SSRF, PDF, OCR, embeddings
packages/db/         migrations SQL (appliquées par le worker au démarrage)
infra/oracle/        setup.sh — bootstrap de la VM (swap, dossiers, clé de backup, cron)
infra/drills/        drills : OCR, embeddings, RAM, extraction (`extract_drill.py [gemini|local]`)
infra/backup/        backup chiffré age → repo GitHub privé, + restore drill
docs/adr.md          ADR-001..021
```

Services Compose : `web`, `worker`, `postgres` (pgvector pg17), `ollama`. Chacun a un `mem_limit`.

## Héberger

Cible : Oracle Cloud Always Free `VM.Standard.A1.Flex` (2 OCPU Ampere, 12 Go, Ubuntu 24.04 aarch64) avec **Coolify** déjà installé.

### 1. Secrets (sur ton PC)

```bash
openssl rand -base64 32                                          # AUTH_SECRET
openssl rand -hex 24                                             # POSTGRES_PASSWORD
node apps/web/scripts/hash-password.mjs 'ton-mot-de-passe-long'  # AUTH_PASSWORD_HASH (Node >= 24)
age-keygen -o ameera-backup.key                                  # AGE_RECIPIENT = ligne "public key: age1..."
```

Garde `ameera-backup.key` **hors du serveur**. Sans elle, les backups sont illisibles, y compris pour toi.

Il te faut aussi : une clé Gemini ([aistudio.google.com/apikey](https://aistudio.google.com/apikey)), un repo GitHub **privé vide** pour les backups, et un domaine (ou celui que Coolify génère).

### 2. Préparer la VM

```bash
sudo git clone https://github.com/Souhail-M/Ameera.git /opt/ameera
sudo bash /opt/ameera/infra/oracle/setup.sh host   # paquets, swap 4 Go, dossiers /data, clé SSH de backup, cron
```

Ajoute la clé publique affichée en **Deploy key avec écriture** sur le repo de backup, puis remplis `/opt/ameera/.env` (`POSTGRES_*`, `AGE_RECIPIENT`, `BACKUP_GIT_REPO`) pour les scripts hôte.

### 3. Déployer dans Coolify

1. *New Resource* → *Public Repository* → ce repo, branche `main`, build pack **Docker Compose**.
2. *Environment Variables* : toutes les clés de [`.env.example`](.env.example) avec tes valeurs.
3. Service `web` → *Domains* : `https://ton-domaine` (port 3000). TLS automatique.
4. *Deploy*. Le premier build du worker est long (torch CPU + Paddle, 15–30 min sur ARM).

### 4. Modèles et drills

```bash
sudo bash /opt/ameera/infra/oracle/setup.sh models   # pull LFM3-1.7B, EmbeddingGemma, test OCR, /api/health
sudo bash /opt/ameera/infra/oracle/setup.sh drills   # drill RAM + premier backup chiffré
# restore drill : copie TEMPORAIREMENT ta clé privée, puis :
sudo AGE_IDENTITY_FILE=/root/age.key bash /opt/ameera/infra/backup/restore_drill.sh && sudo shred -u /root/age.key
```

## Definition of done — Lot 1

- [ ] Connexion sur `https://ton-domaine`.
- [ ] Une URL et un PDF déposés dans Inbox passent `capturée → en cours → à revoir` sans recharger.
- [ ] `/api/health` répond `{"db":"ok","worker":"ok","ollama":"ok"}`.
- [ ] Backup chiffré poussé, restore drill `RESTORE OK`.
- [ ] Un redeploy Coolify repart à l'identique.

## Développement local

```bash
cd apps/web && pnpm install && pnpm dev    # http://localhost:3000
```

`apps/web/.env.local` (non versionné) : `DATABASE_URL` vers un Postgres 17 + pgvector, `AUTH_SECRET`, `AUTH_PASSWORD_HASH`, `DATA_DIR`, `OLLAMA_BASE_URL`.

```bash
cd services/worker && uv venv && uv pip install -r pyproject.toml && python ssrf.py   # auto-test anti-SSRF
```

## Sécurité

- Mot de passe vérifié en argon2id côté serveur ; session = cookie signé HMAC.
- Fetch d'URL protégé contre le SSRF (IP privées, redirections, DNS rebinding).
- Tout ce qui sort de la machine (backups, export) est chiffré avec `age`.
- Aucun contenu brut ni secret dans les logs.

## Lists

Paste a post, a Markdown list or a bookmarks export in the Inbox ("Liste", or straight into the link field). Each link is
picked up with its name, description and section, editable before capture (200 links at most). Links already in the base are
linked, not duplicated. Lists live in Library > Listes; deleting one, or removing an item, never deletes the sources.

## Agent API and Claude Code hook

Set `AGENT_API_TOKEN` (32+ characters) to enable `POST /api/agent/search` (rules in `docs/adr.md`, ADR-022).

To have Claude Code consult AMEERA on each prompt:

1. Copy `tools/claude-hook/ameera-hook.mjs` to `~/.ameera/`.
2. Create `~/.ameera/config.json`: `{"url": "https://your-ameera", "token": "..."}`.
3. Add a `UserPromptSubmit` hook in `~/.claude/settings.json` running `node ~/.ameera/ameera-hook.mjs`.
4. In each folder that should use it, add `.ameera.json`: `{"project": "optional name", "mode": "A"}`.

## Session audits

`tools/session-audit` reviews coding-agent sessions with the local model and shows them in the **Audits** panel.

1. On your machine: `python digest.py out.json --projects katabai,halaqat --per-project 10`. It reads OpenCode sessions read-only, redacts secrets, and prints counts only.
2. Copy `out.json` and `analyse.py` into the worker container, then run `python analyse.py out.json "label"`.

Problems and their "À faire" come from measurements, causes first (context filled by MCP tools, compaction loops). Advice from
the base is kept only when its AMEERA source really contains what it names. Audit data is never searched, chatted over or returned by the agent API.
