import { db } from "@/lib/db";

export type ProjectSummary = { id: string; name: string; sensitivity: string };

export const listActiveProjects = async (): Promise<ProjectSummary[]> =>
  (await db.query<ProjectSummary>("SELECT id, name, sensitivity FROM projects WHERE status = 'active' ORDER BY name")).rows;

export const slugify = (name: string): string =>
  name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "projet";

/** Slug is unique: on collision retry with -2, -3… (then a random suffix). */
export async function insertProject(name: string, description: string | null, sensitivity: string): Promise<string> {
  const base = slugify(name);
  for (let i = 1; i <= 20; i++) {
    const slug = i === 1 ? base : i < 20 ? `${base}-${i}` : `${base}-${Math.random().toString(36).slice(2, 7)}`;
    try {
      const { rows } = await db.query<{ id: string }>(
        "INSERT INTO projects (name, slug, description, sensitivity) VALUES ($1, $2, $3, $4::sensitivity) RETURNING id",
        [name, slug, description, sensitivity],
      );
      return rows[0].id;
    } catch (e) {
      if ((e as { code?: string }).code !== "23505") throw e;
    }
  }
  throw new Error("Slug indisponible");
}
