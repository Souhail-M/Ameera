import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

// Plan §13: DB, worker heartbeat (< 60 s), Ollama. Public on purpose (Coolify healthcheck); no data leaks.
export async function GET() {
  const checks: Record<string, string> = {};
  try {
    const { rows } = await db.query(
      "SELECT extract(epoch FROM now() - (value #>> '{}')::timestamptz) AS age FROM settings WHERE key='worker_heartbeat'",
    );
    checks.db = "ok";
    const age = rows[0] ? Number(rows[0].age) : Infinity;
    checks.worker = age < 60 ? "ok" : rows[0] ? `silencieux depuis ${Math.round(age)}s` : "jamais vu";
  } catch {
    checks.db = "down";
    checks.worker = "inconnu";
  }
  try {
    const r = await fetch(`${process.env.OLLAMA_BASE_URL ?? "http://ollama:11434"}/api/tags`, { signal: AbortSignal.timeout(2000) });
    checks.ollama = r.ok ? "ok" : `http ${r.status}`;
  } catch {
    checks.ollama = "down";
  }
  // Only the DB gates the container healthcheck; worker/Ollama are reported, not fatal.
  return Response.json(checks, { status: checks.db === "ok" ? 200 : 503 });
}
