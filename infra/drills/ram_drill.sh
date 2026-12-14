#!/usr/bin/env bash
# S1 drill (plan Q19): peak RAM with every heavy piece loaded at once must stay < 10.5 GB.
# Run on the Oracle box with the stack up:  bash /opt/ameera/infra/drills/ram_drill.sh
set -euo pipefail
. "$(dirname "$0")/../lib.sh"
LIMIT_MB=10752

sample() { free -m | awk '/^Mem:/ {print $3}'; }
peak=$(sample)
watch_peak() { while true; do u=$(sample); [ "$u" -gt "$peak" ] && peak=$u && echo "$peak" > /tmp/ameera_peak; sleep 1; done; }
echo "$peak" > /tmp/ameera_peak
watch_peak & WATCH=$!
trap 'kill $WATCH 2>/dev/null || true' EXIT

echo "== base: $(sample) Mo utilisés"
echo "== Qwen (charge le modèle et le garde 5 min)"
docker exec "$(svc ollama)" ollama run "${OLLAMA_MODEL:-hf.co/LiquidAI/LFM3-1.7B-GGUF:QAD-Q4_0}" "Réponds uniquement: OK" >/dev/null
echo "== embedder + OCR en parallèle de Qwen chargé"
docker exec "$(svc worker)" python drills/embed_drill.py
docker exec "$(svc worker)" python drills/ocr_drill.py || true
sleep 2

peak=$(cat /tmp/ameera_peak)
echo "== pic: ${peak} Mo (limite ${LIMIT_MB} Mo)"
docker stats --no-stream --format 'table {{.Name}}\t{{.MemUsage}}'
if [ "$peak" -gt "$LIMIT_MB" ]; then
  echo "ÉCHEC: dépasse 10,5 Go -> plan Q19 option B (charger/décharger l'embedder par batch) ou Q15 texte seul"
  exit 1
fi
echo "OK"
