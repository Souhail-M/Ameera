# Shared by infra scripts. Source it: . "$(dirname "$0")/../lib.sh"
# Coolify renames containers, and runs its own "postgres" service, so we find ours by label.
svc() {
  local id
  id=$(docker ps -q --filter "label=ameera.service=$1" | head -1)
  [ -n "$id" ] || { echo "conteneur ameera '$1' introuvable (stack démarrée ?)" >&2; exit 1; }
  echo "$id"
}

# Host-side settings for scripts (backup key, repo...). Lives next to the repo clone, never in git.
load_env() {
  local f="${AMEERA_ENV:-/opt/ameera/.env}"
  [ -f "$f" ] || { echo "$f manquant (voir .env.example)" >&2; exit 1; }
  set -a; . "$f"; set +a
  POSTGRES_USER="${POSTGRES_USER:-ameera}"; POSTGRES_DB="${POSTGRES_DB:-ameera}"
}
