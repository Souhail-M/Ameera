"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth";
import { UUID } from "@/lib/chat";
import { db } from "@/lib/db";
import { insertProject } from "@/lib/projects";
import { parseSensitivity } from "@/lib/sources";

export type ActionResult = { ok: true } | { ok: false; message: string };
export type Hit = { id: string; title: string; kind: string };
const fail = (message: string): ActionResult => ({ ok: false, message });
const valid = (...ids: unknown[]) => ids.every((v) => typeof v === "string" && UUID.test(v));

function cleanFields(name: unknown, description: unknown) {
  const n = typeof name === "string" ? name.trim() : "";
  const d = typeof description === "string" ? description.trim().slice(0, 2000) : "";
  return n && n.length <= 120 ? { name: n, description: d || null } : null;
}

const refresh = () => {
  revalidatePath("/library", "layout");
  revalidatePath("/inbox", "layout");
};

export async function createProject(input: { name: string; description?: string; sensitivity?: string }): Promise<ActionResult & { id?: string }> {
  await requireSession();
  const f = cleanFields(input?.name, input?.description);
  if (!f) return fail("Nom invalide (1 à 120 caractères).");
  const id = await insertProject(f.name, f.description, parseSensitivity(input.sensitivity));
  refresh();
  return { ok: true, id };
}

export async function updateProject(input: { id: string; name: string; description?: string; sensitivity?: string }): Promise<ActionResult> {
  await requireSession();
  const f = cleanFields(input?.name, input?.description);
  if (!valid(input?.id)) return fail("Identifiant invalide.");
  if (!f) return fail("Nom invalide (1 à 120 caractères).");
  const res = await db.query(
    "UPDATE projects SET name = $2, description = $3, sensitivity = $4::sensitivity, updated_at = now() WHERE id = $1",
    [input.id, f.name, f.description, parseSensitivity(input.sensitivity)],
  );
  if (!res.rowCount) return fail("Projet introuvable.");
  refresh();
  return { ok: true };
}

export async function archiveProject(id: string): Promise<ActionResult> {
  await requireSession();
  if (!valid(id)) return fail("Identifiant invalide.");
  const res = await db.query("UPDATE projects SET status = 'archived', updated_at = now() WHERE id = $1", [id]);
  if (!res.rowCount) return fail("Projet introuvable.");
  refresh();
  return { ok: true };
}

async function link(table: "project_sources" | "project_entities", col: "source_id" | "entity_id", add: boolean, projectId: string, targetId: string): Promise<ActionResult> {
  await requireSession();
  if (!valid(projectId, targetId)) return fail("Identifiant invalide.");
  try {
    await db.query(
      add
        ? `INSERT INTO ${table} (project_id, ${col}) VALUES ($1, $2) ON CONFLICT DO NOTHING`
        : `DELETE FROM ${table} WHERE project_id = $1 AND ${col} = $2`,
      [projectId, targetId],
    );
  } catch (e) {
    if ((e as { code?: string }).code === "23503") return fail("Projet ou élément introuvable.");
    throw e;
  }
  refresh();
  return { ok: true };
}

export async function addSourceToProject(projectId: string, sourceId: string) { return link("project_sources", "source_id", true, projectId, sourceId); }
export async function removeSourceFromProject(projectId: string, sourceId: string) { return link("project_sources", "source_id", false, projectId, sourceId); }
export async function addEntityToProject(projectId: string, entityId: string) { return link("project_entities", "entity_id", true, projectId, entityId); }
export async function removeEntityFromProject(projectId: string, entityId: string) { return link("project_entities", "entity_id", false, projectId, entityId); }

const like = (q: string) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;

/** Picker backends: ILIKE on the title/name, 10 results, already-linked ones left out. */
export async function searchSources(q: string, projectId: string): Promise<Hit[]> {
  await requireSession();
  if (typeof q !== "string" || !q.trim() || !valid(projectId)) return [];
  const { rows } = await db.query<Hit>(
    `SELECT s.id, coalesce(s.title, s.url, 'Sans titre') AS title, s.kind FROM sources s
      WHERE coalesce(s.title, s.url, '') ILIKE $1 AND s.status <> 'rejected'
        AND NOT EXISTS (SELECT 1 FROM project_sources ps WHERE ps.project_id = $2 AND ps.source_id = s.id)
      ORDER BY s.created_at DESC LIMIT 10`,
    [like(q.trim().slice(0, 100)), projectId],
  );
  return rows;
}

export async function searchEntities(q: string, projectId: string): Promise<Hit[]> {
  await requireSession();
  if (typeof q !== "string" || !q.trim() || !valid(projectId)) return [];
  const { rows } = await db.query<Hit>(
    `SELECT e.id, e.canonical_name AS title, e.kind FROM entities e
      WHERE e.canonical_name ILIKE $1 AND e.status IN ('proposed', 'accepted')
        AND NOT EXISTS (SELECT 1 FROM project_entities pe WHERE pe.project_id = $2 AND pe.entity_id = e.id)
      ORDER BY e.canonical_name LIMIT 10`,
    [like(q.trim().slice(0, 100)), projectId],
  );
  return rows;
}
