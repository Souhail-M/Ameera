"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth";
import type { PoolClient } from "pg";
import { tx } from "@/lib/db";

export type ActionResult = { ok: true } | { ok: false; message: string };

/** Expected refusals: surfaced to the user as a message instead of a thrown (and masked) server error. */
class Refuse extends Error {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v: unknown): string => {
  if (typeof v !== "string" || !UUID.test(v)) throw new Refuse("Identifiant invalide.");
  return v;
};
const uuids = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.map(uuid))] : []);

async function run(fn: () => Promise<void>): Promise<ActionResult> {
  await requireSession();
  try {
    await fn();
  } catch (e) {
    if (e instanceof Refuse) return { ok: false, message: e.message };
    throw e;
  }
  revalidatePath("/inbox", "layout");
  return { ok: true };
}

// Entities this source is about: linked through source_entities or carrying one of its claims.
const SOURCE_ENTITIES = `(SELECT entity_id FROM source_entities WHERE source_id = $1
                          UNION SELECT entity_id FROM claims WHERE source_id = $1)`;

async function needsReview(c: PoolClient, id: string) {
  const { rows } = await c.query("SELECT status FROM sources WHERE id = $1 FOR UPDATE", [id]);
  if (!rows[0]) throw new Refuse("Source introuvable.");
  if (rows[0].status !== "needs_review") throw new Refuse("Cette source n'est plus à revoir.");
}

export async function acceptSource(
  id: string,
  { rejectedEntityIds, rejectedClaimIds }: { rejectedEntityIds: string[]; rejectedClaimIds: string[] },
): Promise<ActionResult> {
  return run(async () => {
    const sid = uuid(id), badEntities = uuids(rejectedEntityIds), badClaims = uuids(rejectedClaimIds);
    await tx(async (c) => {
      await needsReview(c, sid);
      await c.query("UPDATE sources SET status = 'accepted', updated_at = now() WHERE id = $1", [sid]);
      // Unchecked entities: rejected (only if still proposed), together with this source's claims about them.
      const dropped = await c.query<{ id: string }>(
        `UPDATE entities SET status = 'rejected', updated_at = now()
          WHERE id = ANY($2::uuid[]) AND status = 'proposed' AND id IN ${SOURCE_ENTITIES} RETURNING id`,
        [sid, badEntities],
      );
      await c.query(
        `UPDATE claims SET status = 'rejected'
          WHERE source_id = $1 AND status = 'active' AND (id = ANY($3::uuid[]) OR entity_id = ANY($2::uuid[]))`,
        [sid, dropped.rows.map((r) => r.id), badClaims],
      );
      await c.query(
        `UPDATE entities SET status = 'accepted', updated_at = now()
          WHERE status = 'proposed' AND id IN ${SOURCE_ENTITIES}`,
        [sid],
      );
    });
  });
}

export async function rejectSource(id: string): Promise<ActionResult> {
  return run(async () => {
    const sid = uuid(id);
    await tx(async (c) => {
      await needsReview(c, sid);
      await c.query("UPDATE sources SET status = 'rejected', updated_at = now() WHERE id = $1", [sid]);
      await c.query("UPDATE claims SET status = 'rejected' WHERE source_id = $1 AND status = 'active'", [sid]);
      // Proposed entities that only this source vouches for (no other source link, no claim from elsewhere).
      await c.query(
        `UPDATE entities e SET status = 'rejected', updated_at = now()
          WHERE e.status = 'proposed' AND e.id IN ${SOURCE_ENTITIES}
            AND NOT EXISTS (SELECT 1 FROM source_entities x WHERE x.entity_id = e.id AND x.source_id <> $1)
            AND NOT EXISTS (SELECT 1 FROM claims k WHERE k.entity_id = e.id AND k.source_id IS DISTINCT FROM $1 AND k.status <> 'rejected')`,
        [sid],
      );
    });
  });
}

/** ADR-003: a merge is only a pointer on the entity; claims and source_entities are never rewritten. */
export async function mergeEntity(fromId: string, intoId: string): Promise<ActionResult> {
  return run(async () => {
    const from = uuid(fromId), into = uuid(intoId);
    if (from === into) throw new Refuse("Impossible de fusionner une entité avec elle-même.");
    await tx(async (c) => {
      await c.query("SELECT id FROM entities WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE", [[from, into]]);
      const f = await c.query("SELECT status FROM entities WHERE id = $1", [from]);
      if (!f.rows[0]) throw new Refuse("Entité introuvable.");
      if (f.rows[0].status === "merged") throw new Refuse("Cette entité est déjà fusionnée.");
      // Follow `into` to the end of its merge chain (depth-capped, so a corrupt cycle cannot loop).
      const t = await c.query(
        `WITH RECURSIVE chain AS (
           SELECT id, merged_into_id, status, 0 AS depth FROM entities WHERE id = $1
           UNION ALL
           SELECT e.id, e.merged_into_id, e.status, c.depth + 1 FROM entities e JOIN chain c ON e.id = c.merged_into_id WHERE c.depth < 20
         ) SELECT id, status FROM chain ORDER BY depth DESC LIMIT 1`,
        [into],
      );
      const target = t.rows[0];
      if (!target) throw new Refuse("Entité cible introuvable.");
      if (target.id === from) throw new Refuse("Fusion refusée : elle créerait un cycle.");
      if (target.status === "merged" || target.status === "rejected") throw new Refuse("L'entité cible ne peut pas recevoir de fusion.");
      await c.query("UPDATE entities SET status = 'merged', merged_into_id = $2, updated_at = now() WHERE id = $1", [from, target.id]);
    });
  });
}

export async function unmergeEntity(id: string): Promise<ActionResult> {
  return run(async () => {
    const eid = uuid(id);
    const n = await tx((c) =>
      c.query(
        "UPDATE entities SET status = 'proposed', merged_into_id = NULL, updated_at = now() WHERE id = $1 AND status = 'merged'",
        [eid],
      ),
    );
    if (!n.rowCount) throw new Refuse("Cette entité n'est pas fusionnée.");
  });
}
