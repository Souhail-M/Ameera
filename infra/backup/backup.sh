#!/usr/bin/env bash
# Encrypted off-box backup (plan Q3, §14): pg_dump + /data -> age -> private git repo.
# Cron (setup.sh installs it): 30 3 * * * bash /opt/ameera/infra/backup/backup.sh >> /var/log/ameera-backup.log 2>&1
set -euo pipefail
. "$(dirname "$0")/../lib.sh"
load_env

: "${AGE_RECIPIENT:?AGE_RECIPIENT manquant dans .env (clé publique age1...)}"
: "${BACKUP_GIT_REPO:?BACKUP_GIT_REPO manquant dans .env}"
HOST_DATA_DIR="${HOST_DATA_DIR:-/data/ameera}"
WORK=/backups/work
REPO=/backups/repo
TS=$(date -u +%Y%m%dT%H%M%SZ)

rm -rf "$WORK" && mkdir -p "$WORK"
docker exec -i "$(svc postgres)" pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB" > "$WORK/db.dump"
tar -C "$HOST_DATA_DIR" -czf "$WORK/data.tgz" .
tar -C "$WORK" -cf - db.dump data.tgz | age -r "$AGE_RECIPIENT" -o "$WORK/ameera-$TS.tar.age"

[ -d "$REPO/.git" ] || git clone "$BACKUP_GIT_REPO" "$REPO"
mkdir -p "$REPO/daily" "$REPO/weekly"
cp "$WORK/ameera-$TS.tar.age" "$REPO/daily/"
if [ "$(date -u +%u)" = "7" ]; then cp "$WORK/ameera-$TS.tar.age" "$REPO/weekly/"; fi
# Retention 7 daily / 4 weekly (plan §14).
# `|| true`: with pipefail, ls on an empty dir (first runs) would abort the script.
ls -1t "$REPO/daily"/*.age 2>/dev/null | tail -n +8 | xargs -r rm -- || true
ls -1t "$REPO/weekly"/*.age 2>/dev/null | tail -n +5 | xargs -r rm -- || true

cd "$REPO"
git add -A
git -c user.name=ameera-backup -c user.email=backup@localhost commit -qm "backup $TS"
git push -q origin HEAD:main  # explicit: a fresh clone of an empty repo has no upstream
# ponytail: deleted files stay in git history, so the repo only grows. Switch to `git push --force` on an
# orphan branch (or rclone to Object Storage) when the repo nears GitHub's size soft limit.
rm -rf "$WORK"
echo "backup ok: ameera-$TS.tar.age"
