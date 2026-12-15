import { cookies } from "next/headers";
import { COOKIE, isValidToken } from "@/lib/auth";
import { UUID } from "@/lib/chat";
import { callWorker } from "@/lib/worker";

// Route Handler: /api is not covered by proxy.ts, so the session is checked here.
export async function GET(req: Request) {
  if (!isValidToken((await cookies()).get(COOKIE)?.value)) return Response.json({ error: "Non authentifié" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const q = (searchParams.get("q") ?? "").trim();
  const project = searchParams.get("project");
  if (!q) return Response.json({ error: "Requête vide" }, { status: 400 });
  if (q.length > 500) return Response.json({ error: "Requête trop longue" }, { status: 400 });
  if (project && !UUID.test(project)) return Response.json({ error: "Projet invalide" }, { status: 400 });

  const res = await callWorker("/search", { query: q, project_id: project || null, limit: 20 }, 20_000);
  if (!res?.ok) return Response.json({ error: "Recherche indisponible" }, { status: 502 });
  try {
    return Response.json(await res.json());
  } catch {
    return Response.json({ error: "Recherche indisponible" }, { status: 502 });
  }
}
