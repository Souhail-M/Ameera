"""LLM routing (ADR 004/013): the source's sensitivity decides where its text may go.

  public  -> Gemini (free tier trains on inputs, so public only), fallback model, then local if Gemini is unusable
  private -> local Ollama only
  secret  -> nowhere (route() returns None)
"""
import json
import os
import time

import httpx

GEMINI_KEY = os.environ.get("GEMINI_API_KEY", "")
GEMINI_MODELS = [m for m in (os.environ.get("GEMINI_MODEL", "gemini-3.5-flash-lite"), os.environ.get("GEMINI_FALLBACK_MODEL", "gemini-3.8-flash")) if m]
OLLAMA_URL = os.environ.get("OLLAMA_BASE_URL", "http://ollama:11434")
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "hf.co/LiquidAI/LFM3-1.7B-GGUF:QAD-Q4_0")
# Bench on 2 ARM cores: LFM3-1.7B ~50-130 tok/s prefill, ~12-13 tok/s decode (qwen3:4b was ~3 tok/s decode).
# 1600 tokens covers the schema-constrained JSON (EN doc used 1151); keep the HTTP timeout under the 15-min lease.
LOCAL_MAX_CHARS = int(os.environ.get("LOCAL_MAX_CHARS", "6000"))
LOCAL_NUM_PREDICT = int(os.environ.get("LOCAL_NUM_PREDICT", "1600"))
LOCAL_TIMEOUT = 840
GEMINI_MAX_CHARS = 60000


def route(sensitivity: str) -> str | None:
    if sensitivity == "secret":
        return None
    if sensitivity == "public" and GEMINI_KEY:
        return "gemini"
    return "local"  # private, unknown, or public without a key: fail closed to the local model


def max_chars(provider: str) -> int:
    return GEMINI_MAX_CHARS if provider == "gemini" else LOCAL_MAX_CHARS


def _gemini(model: str, system: str, prompt: str, schema: dict | None, max_out: int = 8192) -> tuple[str, dict]:
    cfg = {"temperature": 0, "maxOutputTokens": max_out}
    if schema is not None:
        cfg |= {"responseMimeType": "application/json", "responseJsonSchema": schema}
    r = httpx.post(
        f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
        headers={"x-goog-api-key": GEMINI_KEY},
        json={
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": cfg,
        },
        timeout=240,  # free tier is slow and spiky (100 s observed under load)
    )
    r.raise_for_status()
    d = r.json()
    parts = (d.get("candidates") or [{}])[0].get("content", {}).get("parts") or []
    text = "".join(p.get("text", "") for p in parts if not p.get("thought"))
    u = d.get("usageMetadata", {})
    return text, {"tokens_in": u.get("promptTokenCount"), "tokens_out": u.get("candidatesTokenCount")}


def _ollama(system: str, prompt: str, schema: dict | None, num_predict: int | None = None, num_ctx: int = 4096) -> tuple[str, dict]:
    body = {
        "model": OLLAMA_MODEL, "stream": False, "think": False, "keep_alive": "10m",
        "options": {"num_ctx": num_ctx, "temperature": 0, "num_predict": num_predict or LOCAL_NUM_PREDICT},
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}],
    }
    if schema is not None:
        body["format"] = schema
    r = httpx.post(f"{OLLAMA_URL}/api/chat", json=body, timeout=LOCAL_TIMEOUT)
    r.raise_for_status()
    d = r.json()
    if d.get("done_reason") == "length":
        raise ValueError("Sortie locale tronquée (num_predict atteint)")
    return d["message"]["content"], {"tokens_in": d.get("prompt_eval_count"), "tokens_out": d.get("eval_count")}


def generate_json(provider: str, system: str, prompt: str, schema: dict) -> tuple[dict, str, str, dict]:
    """Returns (parsed JSON, provider, model, usage). Gemini tries the primary then the fallback model."""
    if provider == "gemini":
        last: Exception | None = None
        for model in GEMINI_MODELS:
            t0 = time.monotonic()
            try:
                text, usage = _gemini(model, system, prompt, schema)
                usage["latency_ms"] = int((time.monotonic() - t0) * 1000)
                return json.loads(text), "gemini", model, usage
            except (httpx.HTTPError, ValueError) as e:  # 429/5xx/invalid JSON -> next model
                last = e
        raise RuntimeError(f"Gemini indisponible : {type(last).__name__}") from last
    t0 = time.monotonic()
    text, usage = _ollama(system, prompt, schema)
    usage["latency_ms"] = int((time.monotonic() - t0) * 1000)
    return json.loads(text), "ollama", OLLAMA_MODEL, usage


def generate_text(provider: str, system: str, prompt: str, max_out: int = 700) -> tuple[str, str, str, dict]:
    """Free-text answer (chat). Returns (text, provider, model, usage). Same model order as generate_json.
    Gemini failure falls back to the local model: only public text was sent, local is the stricter side."""
    if provider == "gemini":
        for model in GEMINI_MODELS:
            t0 = time.monotonic()
            try:
                text, usage = _gemini(model, system, prompt, None, max_out)
                usage["latency_ms"] = int((time.monotonic() - t0) * 1000)
                if text.strip():
                    return text.strip(), "gemini", model, usage
            except (httpx.HTTPError, ValueError):
                continue
    t0 = time.monotonic()
    text, usage = _ollama(system, prompt, None, max_out, num_ctx=6144)
    usage["latency_ms"] = int((time.monotonic() - t0) * 1000)
    return text.strip(), "local", OLLAMA_MODEL, usage
