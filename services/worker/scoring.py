"""S7 deterministic criteria scoring (pure stdlib, no DB/network, never calls an LLM).

Given validated criteria frontmatter, a profile name and candidate entities with claims:
hard-constraint violations eliminate candidates, known numeric values are min-max normalised per attribute among
eligible candidates, unknown attributes score `unknown_penalty`, dimensions average their attributes and the total
is the profile-weighted average (0..100). Same inputs -> same JSON-ready output. Inputs are never mutated.
"""
import copy
import math
import re
from datetime import date, datetime, timezone

CONFIDENCE_RANK = {"high": 0, "medium": 1, "low": 2}
DEFAULT_UNKNOWN_PENALTY = 0.25
DEFAULT_DIRECTION = "higher"

_NUM_RE = re.compile(r"^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:[eE][+-]?\d+)?$")
_OP_RE = re.compile(r"^(==|!=|<=|>=|<|>)\s*(.+)$", re.S)
_IN_RE = re.compile(r"^(not\s+in|in)\s*\[(.*)\]\s*$", re.I | re.S)


# ----------------------------------------------------------------- helpers

def parse_number(value):
    """Finite float from a number or a basically-numeric string ('2.6', '2,6', '32768'), else None."""
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        f = float(value)
        return f if math.isfinite(f) else None
    if isinstance(value, str):
        s = value.strip()
        if not s or not _NUM_RE.match(s):
            return None
        try:
            f = float(s.replace(",", "."))
        except ValueError:
            return None
        return f if math.isfinite(f) else None
    return None


def _r(value):
    if value is None:
        return None
    v = round(float(value), 4)
    return 0.0 if v == 0 else v


def _jsonable(obj):
    if obj is None or isinstance(obj, (str, bool)):
        return obj
    if isinstance(obj, int):
        return obj
    if isinstance(obj, float):
        return obj if math.isfinite(obj) else None
    if isinstance(obj, dict):
        return {str(k): _jsonable(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple, set)):
        return [_jsonable(v) for v in obj]
    if isinstance(obj, (datetime, date)):
        return obj.isoformat()
    return str(obj)


def _ts(value):
    """Epoch seconds from datetime/date/ISO string, or None. Naive timestamps are treated as UTC."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value) if math.isfinite(float(value)) else None
    if isinstance(value, datetime):
        d = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
        return d.timestamp()
    if isinstance(value, date):
        return datetime(value.year, value.month, value.day, tzinfo=timezone.utc).timestamp()
    if isinstance(value, str):
        s = value.strip()
        if not s:
            return None
        try:
            d = datetime.fromisoformat(s.replace("Z", "+00:00"))
        except ValueError:
            return None
        if d.tzinfo is None:
            d = d.replace(tzinfo=timezone.utc)
        return d.timestamp()
    return None


# ----------------------------------------------------------------- claims

def _claim_available(claim) -> bool:
    if not isinstance(claim, dict):
        return False
    status = claim.get("status")
    if isinstance(status, str) and status.strip().lower() in ("rejected", "superseded"):
        return False
    return True


def _claim_valid(claim, now_ts: float) -> bool:
    vf = _ts(claim.get("valid_from"))
    vt = _ts(claim.get("valid_to"))
    if vf is not None and vf > now_ts:
        return False
    if vt is not None and vt < now_ts:
        return False
    return True


def _claim_sort_key(claim: dict, now_ts: float):
    conf = claim.get("confidence")
    ckey = CONFIDENCE_RANK.get(conf.strip().lower() if isinstance(conf, str) else "", 3)
    vf = _ts(claim.get("valid_from"))
    rec = _ts(claim.get("recorded_at"))
    eff = vf if vf is not None else rec
    eff_key = float("inf") if eff is None else -eff
    rec_key = float("inf") if rec is None else -rec
    return (0 if _claim_valid(claim, now_ts) else 1, ckey, eff_key, rec_key, str(claim.get("id") or ""))


def _best_claims(claims: list, now_ts: float) -> dict:
    """Best active/disputed claim per attribute (case-insensitive key), deterministically."""
    best: dict[str, dict] = {}
    best_keys: dict[str, tuple] = {}
    for claim in claims:
        if not _claim_available(claim):
            continue
        attr = claim.get("attribute")
        if not isinstance(attr, str) or not attr.strip():
            continue
        key = attr.strip().lower()
        sk = _claim_sort_key(claim, now_ts)
        if key not in best or sk < best_keys[key]:
            best[key] = claim
            best_keys[key] = sk
    return best


def _claim_number(claim):
    """Numeric value of a claim for dimensions: value_num if finite, else numeric value_text only."""
    if not isinstance(claim, dict):
        return None
    n = parse_number(claim.get("value_num"))
    if n is not None:
        return n
    return parse_number(claim.get("value_text"))


def _claim_scalar(claim):
    """Typed scalar ('num'|'bool'|'str', value) for hard constraints, or None when absent/unparseable."""
    if not isinstance(claim, dict):
        return None
    n = parse_number(claim.get("value_num"))
    if n is not None:
        return ("num", n)
    raw = claim.get("value_text")
    if isinstance(raw, str):
        s = raw.strip()
        if not s:
            return None
        low = s.lower()
        if low == "true":
            return ("bool", True)
        if low == "false":
            return ("bool", False)
        num = parse_number(s)
        if num is not None:
            return ("num", num)
        return ("str", s)
    return None


def _display_claim_value(claim):
    if not isinstance(claim, dict):
        return None
    n = parse_number(claim.get("value_num"))
    if n is not None:
        return n
    raw = claim.get("value_text")
    return raw if isinstance(raw, str) and raw.strip() else None


# ----------------------------------------------------------------- rules

def _split_list(inner: str) -> list[str]:
    if not inner.strip():
        return []
    items: list[str] = []
    buf: list[str] = []
    quote = None
    for ch in inner:
        if quote:
            buf.append(ch)
            if ch == quote:
                quote = None
        elif ch in ("'", '"'):
            quote = ch
            buf.append(ch)
        elif ch == ",":
            items.append("".join(buf).strip())
            buf = []
        else:
            buf.append(ch)
    items.append("".join(buf).strip())
    return [x for x in items if x != ""]


def _parse_scalar(token: str):
    token = token.strip()
    if len(token) >= 2 and token[0] == token[-1] and token[0] in ("'", '"'):
        return ("str", token[1:-1])
    low = token.lower()
    if low == "true":
        return ("bool", True)
    if low == "false":
        return ("bool", False)
    num = parse_number(token)
    if num is not None:
        return ("num", num)
    return ("str", token)


def parse_rule(rule):
    """Parse a hard-constraint rule: `in [...]`, `not in [...]`, or a comparison operator + scalar. None if invalid."""
    if not isinstance(rule, str):
        return None
    s = rule.strip()
    if not s:
        return None
    m = _IN_RE.match(s)
    if m:
        op = "not_in" if m.group(1).strip().lower().startswith("not") else "in"
        return {"op": op, "values": [_parse_scalar(tok) for tok in _split_list(m.group(2))]}
    m = _OP_RE.match(s)
    if m:
        return {"op": m.group(1), "value": _parse_scalar(m.group(2))}
    return None


def _canon(scalar) -> str:
    kind, value = scalar
    if kind == "bool":
        return "true" if value else "false"
    if kind == "num":
        f = float(value)
        if f.is_integer():
            return str(int(f))
        return format(f, ".15g")
    return str(value).strip().casefold()


def _equal(a, b) -> bool:
    if a[0] == b[0]:
        if a[0] == "num":
            return a[1] == b[1]
        if a[0] == "bool":
            return a[1] == b[1]
        return str(a[1]).strip().casefold() == str(b[1]).strip().casefold()
    return _canon(a) == _canon(b)


def _evaluate_rule(parsed: dict, claim_scalar) -> bool:
    op = parsed["op"]
    if op in ("in", "not_in"):
        found = any(_equal(claim_scalar, v) for v in parsed["values"])
        return found if op == "in" else not found
    rhs = parsed["value"]
    if op == "==":
        return _equal(claim_scalar, rhs)
    if op == "!=":
        return not _equal(claim_scalar, rhs)
    if claim_scalar[0] != "num" or rhs[0] != "num":
        raise ValueError("comparaison non numérique")
    left, right = claim_scalar[1], rhs[1]
    if op == "<":
        return left < right
    if op == "<=":
        return left <= right
    if op == ">":
        return left > right
    if op == ">=":
        return left >= right
    raise ValueError("opérateur inconnu")


# ----------------------------------------------------------------- criteria

def _normalize_criteria(criteria):
    doc = criteria if isinstance(criteria, dict) else {}
    penalty = parse_number(doc.get("unknown_penalty"))
    if penalty is None:
        penalty = DEFAULT_UNKNOWN_PENALTY
    penalty = min(1.0, max(0.0, penalty))

    hard = []
    raw_hard = doc.get("hard_constraints")
    if isinstance(raw_hard, list):
        for item in raw_hard:
            if not isinstance(item, dict):
                continue
            attr = item.get("attribute")
            if not isinstance(attr, str) or not attr.strip():
                continue
            rule = item.get("rule")
            hard.append({"attribute": attr.strip(), "rule": rule if isinstance(rule, str) else ""})

    dims: dict[str, dict] = {}
    raw_dims = doc.get("dimensions")
    if isinstance(raw_dims, dict):
        for dim_name, raw_dim in raw_dims.items():
            if not isinstance(dim_name, str) or not dim_name.strip() or not isinstance(raw_dim, dict):
                continue
            weight = parse_number(raw_dim.get("weight"))
            weight = max(0.0, weight) if weight is not None else 0.0
            attrs = []
            seen: set[str] = set()
            raw_attrs = raw_dim.get("attributes")
            if isinstance(raw_attrs, list):
                for a in raw_attrs:
                    if not isinstance(a, dict):
                        continue
                    name = a.get("name")
                    if not isinstance(name, str) or not name.strip():
                        continue
                    name = name.strip()
                    key = name.lower()
                    if key in seen:
                        continue
                    seen.add(key)
                    direction = a.get("direction")
                    direction = direction.strip().lower() if isinstance(direction, str) else ""
                    if direction not in ("lower", "higher"):
                        direction = DEFAULT_DIRECTION
                    attrs.append({"name": name, "direction": direction})
            dims[dim_name.strip()] = {"weight": weight, "attributes": attrs}
    return doc, penalty, hard, dims


def _profile_weights(doc: dict, dims: dict, profile_name) -> dict[str, float]:
    profiles = doc.get("profiles") if isinstance(doc.get("profiles"), dict) else {}
    raw = profiles.get(profile_name) if isinstance(profile_name, str) else None
    weights: dict[str, float] = {}
    if isinstance(raw, dict):
        for dim_name in dims:
            if dim_name in raw:
                w = parse_number(raw.get(dim_name))
                if w is not None and w >= 0:
                    weights[dim_name] = float(w)
    if not weights:  # unknown/missing profile: fall back to criteria dimension weights
        for dim_name, d in dims.items():
            if d["weight"] > 0:
                weights[dim_name] = float(d["weight"])
    if not weights:
        for dim_name in dims:
            weights[dim_name] = 1.0
    return weights


# ----------------------------------------------------------------- main

def evaluate_profile(criteria, profile_name, candidates, previous_winner_id=None, *, now=None) -> dict:
    """Score candidates against criteria for one profile. Pure and deterministic."""
    doc, unknown_penalty, hard_defs, dims = _normalize_criteria(criteria)
    profile_weights = _profile_weights(doc, dims, profile_name)
    now_ts = _ts(now) if now is not None else datetime.now(timezone.utc).timestamp()

    if not isinstance(candidates, list):
        candidates = []

    # Stable criteria attribute order for chosen_claims: hard constraints then dimension attributes.
    attr_spelling: dict[str, str] = {}
    ordered_attr_keys: list[str] = []
    for h in hard_defs:
        key = h["attribute"].lower()
        if key not in attr_spelling:
            attr_spelling[key] = h["attribute"]
            ordered_attr_keys.append(key)
    dim_attr_keys: dict[str, list[str]] = {}
    for dim_name, d in dims.items():
        keys = []
        for a in d["attributes"]:
            key = a["name"].lower()
            if key not in attr_spelling:
                attr_spelling[key] = a["name"]
                ordered_attr_keys.append(key)
            keys.append(key)
        dim_attr_keys[dim_name] = keys

    # Pass 1: per-candidate claims, hard constraints, raw numeric values.
    work = []
    for cand in candidates:
        if not isinstance(cand, dict):
            continue
        cid = cand.get("id")
        cid_s = "" if cid is None else str(cid)
        raw_claims = cand.get("claims")
        claims = [cl for cl in raw_claims if isinstance(cl, dict)] if isinstance(raw_claims, list) else []
        best = _best_claims(claims, now_ts)

        warnings: list[str] = []
        constraints_out = []
        eliminated_by = None
        for h in hard_defs:
            attr, rule = h["attribute"], h["rule"]
            chosen = best.get(attr.lower())
            display = _display_claim_value(chosen)
            scalar = _claim_scalar(chosen)
            parsed = parse_rule(rule)
            status = "unknown"
            if parsed is None:
                warnings.append(f"Contrainte {attr} ignorée : règle invalide.")
            elif scalar is None:
                warnings.append(f"Contrainte {attr} indéterminée : valeur absente ou illisible.")
            else:
                try:
                    ok = _evaluate_rule(parsed, scalar)
                except ValueError as e:
                    warnings.append(f"Contrainte {attr} indéterminée : {e}.")
                else:
                    status = "ok" if ok else "violated"
                    if not ok and eliminated_by is None:
                        eliminated_by = {"attribute": attr, "rule": rule, "value": display}
            constraints_out.append({"attribute": attr, "rule": rule, "value": display, "status": status})

        chosen_claims: dict[str, dict] = {}
        for key in ordered_attr_keys:
            if key in best:
                chosen_claims[attr_spelling[key]] = _jsonable(copy.deepcopy(best[key]))

        raw_values: dict[str, float | None] = {}
        for key in ordered_attr_keys:
            raw_values[key] = _claim_number(best.get(key))

        work.append({
            "id": cid_s,
            "name": cand.get("name") if isinstance(cand.get("name"), str) else ("" if cand.get("name") is None else str(cand.get("name"))),
            "slug": cand.get("slug"),
            "kind": cand.get("kind"),
            "eligible": eliminated_by is None,
            "eliminated_by": _jsonable(eliminated_by),
            "claims": _jsonable(copy.deepcopy(raw_claims)) if isinstance(raw_claims, list) else [],
            "chosen_claims": chosen_claims,
            "hard_constraints": _jsonable(constraints_out),
            "warnings": warnings,
            "raw_values": raw_values,
        })

    # Pass 2: min/max per attribute among eligible candidates with known values.
    bounds: dict[str, tuple[float, float]] = {}
    for key in ordered_attr_keys:
        vals = [w["raw_values"][key] for w in work if w["eligible"] and w["raw_values"].get(key) is not None]
        if vals:
            bounds[key] = (min(vals), max(vals))

    # Pass 3: dimensions, coverage, total, ranking.
    for w in work:
        dims_out = {}
        missing: list[str] = []
        missing_seen: set[str] = set()
        known_weight = 0.0
        total_attr_weight = 0.0
        for dim_name, d in dims.items():
            attrs_cfg = d["attributes"]
            n_attrs = len(attrs_cfg)
            dim_weight = d["weight"]
            if n_attrs:
                total_attr_weight += dim_weight
            attrs_out = {}
            vals = []
            for a in attrs_cfg:
                aname = a["name"]
                key = aname.lower()
                raw = w["raw_values"].get(key)
                bound = bounds.get(key)
                if raw is not None and bound is not None:
                    lo, hi = bound
                    if hi == lo:
                        norm = 1.0
                    elif a["direction"] == "lower":
                        norm = (hi - raw) / (hi - lo)
                    else:
                        norm = (raw - lo) / (hi - lo)
                    norm = min(1.0, max(0.0, norm))
                    norm_r = _r(norm)
                    attrs_out[aname] = {"direction": a["direction"], "raw": _r(raw), "normalized": norm_r, "unknown": False}
                    vals.append(norm_r)
                    if n_attrs:
                        known_weight += dim_weight * (1.0 / n_attrs)
                else:
                    attrs_out[aname] = {"direction": a["direction"], "raw": None, "normalized": None, "unknown": True}
                    vals.append(unknown_penalty)
                    if aname not in missing_seen:
                        missing_seen.add(aname)
                        missing.append(aname)
            dim_score = _r(sum(vals) / len(vals)) if vals else None
            dims_out[dim_name] = {"weight": _r(dim_weight), "score": dim_score, "attributes": attrs_out}

        coverage = 0.0
        if total_attr_weight > 0:
            coverage = min(1.0, max(0.0, known_weight / total_attr_weight))
        coverage = _r(coverage)

        total = None
        if w["eligible"]:
            num = 0.0
            den = 0.0
            for dim_name, pw in profile_weights.items():
                info = dims_out.get(dim_name)
                ds = info.get("score") if isinstance(info, dict) else None
                if ds is not None and pw > 0:
                    num += pw * ds
                    den += pw
            total = _r(num / den * 100) if den > 0 else 0.0

        w["total"] = total
        w["coverage"] = coverage
        w["missing"] = missing
        w["dimensions"] = dims_out

    # Pass 4: verdict.
    survivors = [w for w in work if w["eligible"]]
    survivors.sort(key=lambda w: (-w["total"], w["name"].casefold(), w["name"], w["id"]))
    ranking = [w["id"] for w in survivors]

    if not survivors:
        verdict, winner, confidence = "insufficient_data", None, "low"
        reason = "Aucun candidat ne satisfait les contraintes dures." if work else "Aucun candidat à évaluer."
    elif survivors[0]["coverage"] <= 0:
        verdict, winner, confidence = "insufficient_data", None, "low"
        reason = "Données insuffisantes : aucun attribut chiffré connu pour le meilleur candidat."
    else:
        top = survivors[0]
        second = survivors[1] if len(survivors) > 1 else None
        margin = _r(top["total"] - second["total"]) if second is not None else top["total"]
        winner = top["id"]
        if margin < 10 or top["coverage"] < 0.5:
            verdict = "test"
        elif previous_winner_id and str(previous_winner_id) != str(winner):
            verdict = "switch"
        else:
            verdict = "keep"
        if verdict in ("keep", "switch") and top["coverage"] >= 0.75 and margin >= 15:
            confidence = "high"
        elif top["coverage"] >= 0.5:
            confidence = "medium"
        else:
            confidence = "low"
        winner_name = top["name"] or top["id"]
        reason = f"{winner_name} en tête (score {top['total']}, marge {margin}, couverture {top['coverage']})."
        if verdict == "test":
            if top["coverage"] < 0.5:
                reason += " Couverture insuffisante : à tester."
            else:
                reason += " Écart trop faible entre les candidats : à tester."
        elif verdict == "switch":
            reason += " Remplace le choix précédent."
        else:
            reason += " Choix précédent conservé." if previous_winner_id else " Meilleur candidat retenu."

    candidates_out = []
    for w in work:
        candidates_out.append({
            "entity_id": w["id"],
            "name": w["name"],
            "slug": w["slug"],
            "kind": w["kind"],
            "eligible": w["eligible"],
            "eliminated_by": None if w["eligible"] else w["eliminated_by"],
            "total": w["total"],
            "coverage": w["coverage"],
            "missing": w["missing"],
            "dimensions": w["dimensions"],
            "hard_constraints": w["hard_constraints"],
            "chosen_claims": w["chosen_claims"],
            "claims": w["claims"],
            "warnings": w["warnings"],
        })

    return {
        "profile": profile_name if isinstance(profile_name, str) else str(profile_name),
        "verdict": verdict,
        "winner": winner,
        "confidence": confidence,
        "unknown_penalty": _r(unknown_penalty),
        "profile_weights": {k: _r(v) for k, v in profile_weights.items()},
        "ranking": ranking,
        "candidate_ids": [w["id"] for w in work],
        "candidates": candidates_out,
        "reason": reason,
    }


if __name__ == "__main__":  # self-check, no DB/network: python scoring.py
    crit = {
        "category": "llm-local", "unknown_penalty": 0.25,
        "hard_constraints": [{"attribute": "self_hostable", "rule": "== true"},
                             {"attribute": "ram_gb", "rule": "<= 5"}],
        "dimensions": {
            "capability": {"weight": 50, "attributes": [{"name": "french_quality", "direction": "higher"}]},
            "cost": {"weight": 25, "attributes": [{"name": "price_eur", "direction": "lower"}]},
            "ops": {"weight": 15, "attributes": [{"name": "ram_gb", "direction": "lower"}]},
        },
        "profiles": {"best_capability": {"capability": 70, "cost": 10, "ops": 20},
                     "cheapest": {"capability": 20, "cost": 60, "ops": 20}},
    }
    cands = [
        {"id": "a", "name": "Alpha", "slug": "alpha", "kind": "model", "claims": [
            {"id": "c1", "attribute": "self_hostable", "value_text": "true", "value_num": None, "confidence": "high"},
            {"id": "c2", "attribute": "french_quality", "value_num": 8, "value_text": None, "confidence": "high"},
            {"id": "c3", "attribute": "price_eur", "value_num": 10, "value_text": None, "confidence": "high"},
            {"id": "c4", "attribute": "ram_gb", "value_num": 4, "value_text": None, "confidence": "high"}]},
        {"id": "b", "name": "Beta", "slug": "beta", "kind": "model", "claims": [
            {"id": "c5", "attribute": "self_hostable", "value_text": "true", "value_num": None, "confidence": "high"},
            {"id": "c6", "attribute": "french_quality", "value_num": 5, "value_text": None, "confidence": "high"},
            {"id": "c7", "attribute": "price_eur", "value_num": 0, "value_text": None, "confidence": "high"},
            {"id": "c8", "attribute": "ram_gb", "value_num": 2, "value_text": None, "confidence": "high"}]},
    ]
    out = evaluate_profile(crit, "best_capability", cands)
    assert out["winner"] == "a" and out["verdict"] == "keep", out
    out2 = evaluate_profile(crit, "cheapest", cands)
    assert out2["winner"] == "b" and out2["verdict"] == "keep", out2
    print("scoring ok")
