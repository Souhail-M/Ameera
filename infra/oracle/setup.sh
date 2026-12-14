#!/usr/bin/env bash
# AMEERA — Oracle A1 bootstrap (Ubuntu 24.04 aarch64). Idempotent: safe to re-run.
#
#   Phase "host"   (before Coolify deploy):  sudo bash infra/oracle/setup.sh host
#   Phase "models" (after the stack is up):  sudo bash infra/oracle/setup.sh models
#   Phase "drills" (S1 acceptance):          sudo bash infra/oracle/setup.sh drills
#
# What it does NOT do: create the VM, open OCI Security List ports (console), set Coolify env vars (UI).
set -euo pipefail
REPO_DIR=/opt/ameera
DATA_DIR=/data/ameera
MODELS_DIR=/data/ameera-models
PHASE="${1:-host}"

say() { printf '\n\033[1;32m== %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m!! %s\033[0m\n' "$*"; }
[ "$(id -u)" = 0 ] || { echo "lance avec sudo"; exit 1; }

host() {
  say "1/9 Vérifications machine"
  echo "arch=$(uname -m) cpus=$(nproc) ram=$(free -h | awk '/Mem:/{print $2}') disque=$(df -h / | awk 'NR==2{print $4}') libres"
  [ "$(uname -m)" = aarch64 ] || warn "attendu aarch64 (Ampere A1)"
  [ "$(nproc)" -ge 2 ] || warn "moins de 2 OCPU"

  say "2/9 Paquets système"
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq git ca-certificates curl jq netfilter-persistent iptables-persistent
  # age from upstream: Ubuntu's 1.1.1 can't encrypt to post-quantum recipients (age1pq1…, age >= 1.3).
  AGE_VERSION=v1.4.0
  if [ "$(age --version 2>/dev/null)" != "$AGE_VERSION" ]; then
    apt-get remove -y -qq age >/dev/null 2>&1 || true  # cron's PATH is /usr/bin:/bin — no stale copy there
    arch=$(dpkg --print-architecture)  # arm64 | amd64
    curl -fsSL "https://github.com/FiloSottile/age/releases/download/$AGE_VERSION/age-$AGE_VERSION-linux-$arch.tar.gz" \
      | tar -xz -C /usr/local/bin --strip-components=1 age/age age/age-keygen
    hash -r
  fi
  age --version

  say "3/9 Pare-feu Ubuntu d'Oracle (bloque 80/443 par défaut, même si la Security List est ouverte)"
  for port in 80 443; do
    iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null \
      || iptables -I INPUT 5 -p tcp -m state --state NEW --dport "$port" -j ACCEPT
  done
  netfilter-persistent save >/dev/null
  warn "Ouvre aussi 80/443 (et 8000 le temps de configurer Coolify) dans OCI > VCN > Security List."

  say "4/9 Swap 4 Go (filet anti-OOM, pas de la RAM en plus)"
  if ! swapon --show | grep -q /swapfile; then
    fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
    grep -q /swapfile /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
    sysctl -w vm.swappiness=10 >/dev/null && echo 'vm.swappiness=10' > /etc/sysctl.d/99-ameera.conf
  fi

  say "5/9 Docker"
  if ! command -v docker >/dev/null; then curl -fsSL https://get.docker.com | sh; fi
  docker --version
  SUDO_USER_NAME="${SUDO_USER:-ubuntu}"
  usermod -aG docker "$SUDO_USER_NAME" || true

  say "6/9 Coolify"
  if docker ps --format '{{.Names}}' | grep -q '^coolify$'; then
    echo "Coolify déjà installé."
  else
    warn "Coolify absent. Installe-le : curl -fsSL https://cdn.coollabs.io/coolify/install.sh | sudo bash"
    warn "puis ouvre http://<IP>:8000, crée le compte admin, et relance ce script."
  fi

  say "7/9 Dossiers (uid 1000 = utilisateur des conteneurs web et worker)"
  mkdir -p "$DATA_DIR" "$MODELS_DIR/home" /backups
  chown -R 1000:1000 "$DATA_DIR" "$MODELS_DIR"

  say "8/9 Dépôt + .env hôte (pour backups/drills ; l'app lit ses variables depuis Coolify)"
  if [ ! -d "$REPO_DIR/.git" ]; then
    warn "Clone le dépôt dans $REPO_DIR : git clone <url-du-repo> $REPO_DIR"
  fi
  if [ -d "$REPO_DIR" ] && [ ! -f "$REPO_DIR/.env" ]; then
    cp "$REPO_DIR/.env.example" "$REPO_DIR/.env" && chmod 600 "$REPO_DIR/.env"
    warn "Édite $REPO_DIR/.env : POSTGRES_*, AGE_RECIPIENT, BACKUP_GIT_REPO (mêmes valeurs que dans Coolify)."
  fi

  say "9/9 Clé SSH de backup + cron"
  if [ ! -f /root/.ssh/ameera_backup ]; then
    mkdir -p /root/.ssh
    ssh-keygen -q -t ed25519 -N '' -C ameera-backup -f /root/.ssh/ameera_backup
    printf 'Host github.com\n  IdentityFile /root/.ssh/ameera_backup\n  IdentitiesOnly yes\n' >> /root/.ssh/config
  fi
  # Default keyscan exits 1 on some key types; under set -e that silently aborted the cron step.
  grep -q '^github.com ' /root/.ssh/known_hosts 2>/dev/null \
    || ssh-keyscan -T 10 -t ed25519,rsa,ecdsa github.com >> /root/.ssh/known_hosts 2>/dev/null || true
  warn "Ajoute cette clé en Deploy key AVEC écriture sur le repo de backup privé :"
  cat /root/.ssh/ameera_backup.pub
  echo "30 3 * * * root bash $REPO_DIR/infra/backup/backup.sh >> /var/log/ameera-backup.log 2>&1" > /etc/cron.d/ameera-backup

  say "Phase host terminée. Suite : déploie dans Coolify (README §3), puis : sudo bash $0 models"
}

models() {
  . "$REPO_DIR/infra/lib.sh"
  say "LLM local (plan Q17, ADR-019)"
  model=$(grep -E '^OLLAMA_MODEL=' "$REPO_DIR/.env" 2>/dev/null | cut -d= -f2); model="${model:-hf.co/LiquidAI/LFM3-1.7B-GGUF:QAD-Q4_0}"
  docker exec "$(svc ollama)" ollama pull "$model"
  docker exec "$(svc ollama)" ollama run "$model" "Réponds uniquement: OK"

  say "EmbeddingGemma 2 (téléchargé dans $MODELS_DIR/hf, fp32)"
  docker exec "$(svc worker)" python drills/embed_drill.py

  say "OCR (PP-OCRv6 ou rapidocr — télécharge les poids au premier appel)"
  docker exec "$(svc worker)" python drills/ocr_drill.py

  say "Santé"
  docker exec "$(svc web)" node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>r.text()).then(console.log)"
}

drills() {
  say "Drill RAM (Q19)"
  bash "$REPO_DIR/infra/drills/ram_drill.sh"
  say "Backup chiffré (Q3)"
  bash "$REPO_DIR/infra/backup/backup.sh"
  warn "Restore drill : copie TEMPORAIREMENT ta clé privée age puis :"
  echo "  AGE_IDENTITY_FILE=/root/age.key bash $REPO_DIR/infra/backup/restore_drill.sh && shred -u /root/age.key"
}

case "$PHASE" in
  host) host ;;
  models) models ;;
  drills) drills ;;
  *) echo "usage: $0 host|models|drills"; exit 1 ;;
esac
