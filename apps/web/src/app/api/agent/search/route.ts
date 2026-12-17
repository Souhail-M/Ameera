import { levelsFor, shapeResults, tokenOk, type AgentMode, type Hit } from "@/lib/agent";
import { db } from "@/lib/db";
import { callWorker } from "@/lib/worker";

// Read-only search for external agents, authenticated by a dedicated bearer token (not the session).
// Disabled while AGENT_API_TOKEN is unset. No LLM is called; what leaves depends on `mode` (lib/agent.ts).

let windowStart = 0;
let used = 0;
function allow(): boolean {
  // ponytail: one global in-memory window, per-token limits if there is ever more than one client
  if (Date.now() - windowStart > 60_000) [windowStart, used] = [Date.now(), 0];
  return ++used <= 60;
}

const fail = (error: string, status: number) => Response.json({ error }, { status });

export async function POST(req: Request) {
  const expected = process.env.AGENT_API_TOKEN;
  if (!expected) return fail("API désactivée", 404);
  if (!tokenOk(req.headers.get("authorization"), expected)) return fail("Jeton invalide", 401);
  if (!allow()) return fail("Trop de requêtes", 429);
  if (Number(req.headers.get("content-length") ?? 0) > 16_384) return fail("Requête trop grosse", 413);

  const body = (await req.json().catch(() => null)) as { query?: unknown; project?: unknown; mode?: unknown } | null;
  const query = typeof body?.query === "string" ? body.query.trim().slice(0, 1000) : "";
  if (!body || !query) return fail("Requête vide", 400);
  const mode: AgentMode = body.mode === "B" ? "B" : "A";

  let projectId: string | null = null;
  const project = typeof body.project === "string" ? body.project.trim() : "";
  if (project) {
    const { rows } = await db.query<{ id: string; sensitivity: string }>(
      `SELECT id, sensitivity::text AS sensitivity FROM projects
        WHERE status = 'active' AND (id::text = $1 OR lower(name) = lower($1)) LIMIT 1`,
      [project],
    );
    if (!rows[0]) return fail("Projet introuvable", 404);
    if (rows[0].sensitivity === "secret") return Response.json({ results: [] });
    projectId = rows[0].id;
  }

  const res = await callWorker("/search", { query, project_id: projectId, limit: 30, levels: levelsFor(mode) }, 10_000);
  if (!res?.ok) return fail("Recherche indisponible", 502);
  const data = (await res.json().catch(() => null)) as { results?: Hit[] } | null;
  if (!data?.results) return fail("Recherche indisponible", 502);
  return Response.json({ results: shapeResults(data.results, mode) });
}
