#!/usr/bin/env bash
# Restore drill (plan Q8): decrypt the latest backup into a throwaway Postgres and compare row counts
# with the live DB. Never touches the live stack.
# Usage: AGE_IDENTITY_FILE=/path/to/key.txt bash infra/backup/restore_drill.sh
#   (copy the private key to the box only for the drill, then delete it: `shred -u key.txt`)
set -euo pipefail
. "$(dirname "$0")/../lib.sh"
load_env
: "${AGE_IDENTITY_FILE:?AGE_IDENTITY_FILE requis (clé privée age, gardée hors machine)}"

REPO=/backups/repo
git -C "$REPO" pull -q origin main  # backup.sh pushes HEAD:main; the local branch may have no upstream
LATEST=$(ls -1t "$REPO"/daily/*.age | head -1)
TMP=$(mktemp -d)
trap 'docker rm -f ameera-restore >/dev/null 2>&1 || true; rm -rf "$TMP"' EXIT

age -d -i "$AGE_IDENTITY_FILE" "$LATEST" | tar -C "$TMP" -xf -
mkdir -p "$TMP/data" && tar -C "$TMP/data" -xzf "$TMP/data.tgz"

docker run -d --name ameera-restore -e POSTGRES_PASSWORD=drill -v "$TMP:/restore:ro" pgvector/pgvector:pg17 >/dev/null
until docker exec ameera-restore pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done
sleep 2
docker exec ameera-restore createdb -U postgres ameera
docker exec ameera-restore pg_restore -U postgres -d ameera --no-owner /restore/db.dump

q='SELECT (SELECT count(*) FROM sources)||'"'"'/'"'"'||(SELECT count(*) FROM jobs)'
restored=$(docker exec ameera-restore psql -U postgres -d ameera -tAc "$q")
live=$(docker exec -i "$(svc postgres)" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "$q")
files=$(find "$TMP/data" -type f | wc -l)

echo "backup:   $(basename "$LATEST")"
echo "restauré: sources/jobs = $restored, fichiers = $files"
echo "live:     sources/jobs = $live"
[ "$restored" = "$live" ] && echo "RESTORE OK" || echo "ÉCART (normal si des sources ont été ajoutées depuis le backup)"
