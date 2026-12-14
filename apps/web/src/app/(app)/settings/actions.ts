"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth";
import { MAX_CRITERIA_BODY_LENGTH, parseCriteriaDocument } from "@/lib/criteria";
import { tx } from "@/lib/db";

export type ActionResult =
  | { ok: true; revisionId: string; createdAt: string }
  | { ok: false; message: string };

/** Expected refusals: surfaced to the user as a message instead of a thrown (and masked) server error. */
class Refuse extends Error {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function saveCriteriaRevision(categoryId: string, body: string): Promise<ActionResult> {
  await requireSession();
  try {
    if (typeof categoryId !== "string" || !UUID.test(categoryId)) {
      throw new Refuse("Identifiant de catégorie invalide.");
    }
    if (typeof body !== "string" || body.trim() === "") {
      throw new Refuse("Le document de critères est vide.");
    }
    if (body.length > MAX_CRITERIA_BODY_LENGTH) {
      throw new Refuse(`Le document dépasse la limite de 50 000 caractères (${body.length} caractères).`);
    }

    const result = parseCriteriaDocument(body);
    if (!result.ok) {
      throw new Refuse(`Document invalide : ${result.errors.join(" ; ")}`);
    }
    const { parsed } = result;

    const created = await tx(async (c) => {
      const { rows } = await c.query<{ slug: string }>(
        "SELECT slug FROM categories WHERE id = $1 FOR UPDATE",
        [categoryId],
      );
      const category = rows[0];
      if (!category) throw new Refuse("Catégorie introuvable.");
      if (parsed.category !== category.slug) {
        throw new Refuse(
          `Le champ category (« ${parsed.category} ») doit correspondre à la catégorie « ${category.slug} ».`,
        );
      }

      // Revisions are immutable: always insert a new row, never update an existing one.
      const inserted = await c.query<{ id: string; created_at: Date | string }>(
        `INSERT INTO criteria_revisions (category_id, body_md, parsed)
         VALUES ($1, $2, $3::jsonb)
         RETURNING id, created_at`,
        [categoryId, body, JSON.stringify(parsed)],
      );

      // Any existing evaluation based on older criteria must be re-run.
      await c.query(
        "UPDATE evaluations SET status = 'stale' WHERE category_id = $1 AND status <> 'stale'",
        [categoryId],
      );

      return inserted.rows[0];
    });

    revalidatePath("/settings");
    return {
      ok: true,
      revisionId: created.id,
      createdAt: new Date(created.created_at).toISOString(),
    };
  } catch (e) {
    if (e instanceof Refuse) return { ok: false, message: e.message };
    throw e;
  }
}
