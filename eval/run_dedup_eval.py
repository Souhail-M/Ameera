"""Near-duplicate eval: 20 labelled pairs vs services/worker/dedup.py (SimHash64). Stdlib only.

Exit 1 if recall < 0.9 or any false positive at dedup.NEAR_DUP_MAX_DISTANCE.
"""
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
WORKER = HERE.parent / "services" / "worker"
PAIRS = HERE / "dedup_pairs.jsonl"
WAIT_S, POLL_S = 600, 30

# dedup.py is being written by another agent: poll for it (up to ~10 min).
deadline = time.time() + WAIT_S
while not (WORKER / "dedup.py").exists() and time.time() < deadline:
    print("waiting for services/worker/dedup.py ...", file=sys.stderr)
    time.sleep(POLL_S)
if not (WORKER / "dedup.py").exists():
    sys.exit("dedup.py not found, giving up")

sys.path.insert(0, str(WORKER))
import dedup  # noqa: E402

pairs = [json.loads(l) for l in PAIRS.read_text(encoding="utf-8").splitlines() if l.strip()]
thr = dedup.NEAR_DUP_MAX_DISTANCE
rows = []
for p in pairs:
    ha, hb = dedup.simhash64(p["a"]), dedup.simhash64(p["b"])
    d = None if ha is None or hb is None else dedup.hamming(ha, hb)  # None: text too short to hash
    rows.append((p, d))

print(f"{'id':<5}{'kind':<44}{'dup':<7}{'dist':>5}  predicted@{thr}")
for p, d in rows:
    pred = d is not None and d <= thr
    flag = "" if pred == p["dup"] else "   <-- WRONG"
    print(f"{p['id']:<5}{p['kind']:<44}{str(p['dup']):<7}{'-' if d is None else d:>5}  {pred}{flag}")


def score(t):
    tp = sum(1 for p, d in rows if p["dup"] and d is not None and d <= t)
    fp = sum(1 for p, d in rows if not p["dup"] and d is not None and d <= t)
    return tp, fp


n_true = sum(p["dup"] for p, _ in rows)
n_false = len(rows) - n_true
tp, fp = score(thr)
recall = tp / n_true
print(f"\nthreshold={thr}: recall {tp}/{n_true} = {recall:.0%}, false positives {fp}/{n_false}")
print("\nthreshold sweep (recall on true pairs / false positives on false pairs)")
for t in range(17):
    tp_t, fp_t = score(t)
    print(f"  <= {t:>2}: recall {tp_t}/{n_true} ({tp_t / n_true:.0%})  FP {fp_t}/{n_false}{'  <-- module' if t == thr else ''}")

sys.exit(1 if recall < 0.9 or fp > 0 else 0)
