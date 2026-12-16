"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth";
import { db, tx } from "@/lib/db";
import {
  ELIGIBLE_SOURCES_SQL,
  collectAttributeNames,
  parseRevision,
} from "./criteria-helpers";

export type ActionResult = { ok: true } | { ok: false; message: string };
export type StartEvaluationResult = ActionResult & { evaluationId?: string };
export type QueueReextractResult = ActionResult & { queued?: number };

/** Expected refusals: surfaced to the user as a message instead of a thrown (and masked) server error. */
class Refuse extends Error {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RevisionRow = { id: string; body_md: string; parsed: unknown };

export async function startEvaluation(
  categoryId: string,
  profile: string,
): Promise<StartEvaluationResult> {
  await requireSession();
  try {
    if (typeof categoryId !== "string" || !UUID.test(categoryId)) {
      throw new Refuse("Identifiant de catégorie invalide.");
    }
    if (typeof profile !== "string" || profile.trim() === "" || profile.length > 100) {
      throw new Refuse("Profil invalide.");
    }

    const evaluationId = await tx(async (c) => {
      // Lock the category row so concurrent launches cannot both pass the in-flight check.
      const cat = await c.query<{ id: string }>(
        "SELECT id FROM categories WHERE id = $1 FOR UPDATE",
        [categoryId],
      );
      if (!cat.rows[0]) throw new Refuse("Catégorie introuvable.");

      const rev = await c.query<RevisionRow>(
        `SELECT id, body_md, parsed
           FROM criteria_revisions
          WHERE category_id = $1
          ORDER BY created_at DESC, id DESC
          LIMIT 1`,
        [categoryId],
      );
      const latest = rev.rows[0];
      if (!latest) throw new Refuse("Aucun critère pour cette catégorie.");
      const parsed = parseRevision(latest);
      if (!parsed.ok) {
        throw new Refuse(`Critères invalides : ${parsed.errors.join(" ; ")}`);
      }
      if (!Object.prototype.hasOwnProperty.call(parsed.parsed.profiles, profile)) {
        throw new Refuse("Profil inconnu.");
      }

      const inFlight = await c.query<{ id: string }>(
        `SELECT id
           FROM evaluations
          WHERE category_id = $1 AND profile = $2 AND run_state IN ('queued', 'running')
          LIMIT 1`,
        [categoryId, profile],
      );
      if (inFlight.rows[0]) throw new Refuse("Une évaluation est déjà en cours pour ce profil.");

      const inserted = await c.query<{ id: string }>(
        `INSERT INTO evaluations
           (category_id, criteria_revision_id, profile, candidate_entity_ids, verdict, status, verified_by_eval, run_state)
         VALUES ($1, $2, $3, '{}'::uuid[], 'insufficient_data', 'draft', false, 'queued')
         RETURNING id`,
        [categoryId, latest.id, profile],
      );
      const id = inserted.rows[0].id;

      await c.query(
        `INSERT INTO jobs (type, payload, dedup_key)
         VALUES ('evaluate', $1::jsonb, $2)
         ON CONFLICT (dedup_key) DO NOTHING`,
        [JSON.stringify({ evaluation_id: id }), `eval:${id}`],
      );

      return id;
    });

    revalidatePath("/library", "layout");
    revalidatePath("/library/categories");
    return { ok: true, evaluationId };
  } catch (e) {
    if (e instanceof Refuse) return { ok: false, message: e.message };
    throw e;
  }
}

export async function publishEvaluation(evaluationId: string): Promise<ActionResult> {
  await requireSession();
  try {
    if (typeof evaluationId !== "string" || !UUID.test(evaluationId)) {
      throw new Refuse("Identifiant d'évaluation invalide.");
    }

    const res = await db.query<{ id: string }>(
      `UPDATE evaluations
          SET status = 'published', updated_at = now()
        WHERE id = $1 AND run_state = 'done' AND status = 'draft'
        RETURNING id`,
      [evaluationId],
    );
    if (!res.rowCount) throw new Refuse("Évaluation introuvable ou non publiable.");

    revalidatePath("/library", "layout");
    revalidatePath("/library/categories");
    return { ok: true };
  } catch (e) {
    if (e instanceof Refuse) return { ok: false, message: e.message };
    throw e;
  }
}

export async function queueReextract(categoryId: string): Promise<QueueReextractResult> {
  await requireSession();
  try {
    if (typeof categoryId !== "string" || !UUID.test(categoryId)) {
      throw new Refuse("Identifiant de catégorie invalide.");
    }

    const queued = await tx(async (c) => {
      const rev = await c.query<RevisionRow>(
        `SELECT id, body_md, parsed
           FROM criteria_revisions
          WHERE category_id = $1
          ORDER BY created_at DESC, id DESC
          LIMIT 2`,
        [categoryId],
      );
      const latest = rev.rows[0];
      if (!latest) throw new Refuse("Aucun critère.");

      const latestParsed = parseRevision(latest);
      if (!latestParsed.ok) {
        throw new Refuse(`Critères invalides : ${latestParsed.errors.join(" ; ")}`);
      }

      const previous = rev.rows[1];
      let previousAttrs: string[] = [];
      if (previous) {
        const previousParsed = parseRevision(previous);
        if (previousParsed.ok) previousAttrs = collectAttributeNames(previousParsed.parsed);
      }
      const previousKeys = new Set(previousAttrs.map((a) => a.toLowerCase()));
      const newAttrs = collectAttributeNames(latestParsed.parsed).filter(
        (a) => !previousKeys.has(a.toLowerCase()),
      );
      if (newAttrs.length === 0) throw new Refuse("Aucun nouvel attribut à ré-extraire.");

      const eligible = await c.query<{ id: string }>(ELIGIBLE_SOURCES_SQL, [categoryId]);
      if (eligible.rows.length === 0) {
        throw new Refuse("Aucune source éligible pour la ré-extraite.");
      }

      let inserted = 0;
      for (const source of eligible.rows) {
        const res = await c.query<{ id: string }>(
          `INSERT INTO jobs (type, payload, dedup_key)
           VALUES ('reextract', $1::jsonb, $2)
           ON CONFLICT (dedup_key) DO NOTHING
           RETURNING id`,
          [
            JSON.stringify({
              source_id: source.id,
              attributes: newAttrs,
              revision_id: latest.id,
            }),
            `${source.id}:reextract:${latest.id}`,
          ],
        );
        if (res.rowCount) inserted += 1;
      }
      return inserted;
    });

    revalidatePath("/library", "layout");
    revalidatePath("/library/categories");
    return { ok: true, queued };
  } catch (e) {
    if (e instanceof Refuse) return { ok: false, message: e.message };
    throw e;
  }
}
