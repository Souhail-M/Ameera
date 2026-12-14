"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth";
import { db } from "@/lib/db";

export type ActionResult = { ok: true } | { ok: false; message: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES = new Set(["proposed", "accepted", "rejected"] as const);

/** Validates an existing category proposal link; never creates new category_entities rows. */
export async function setCategoryEntityStatus(
  entityId: string,
  categoryId: string,
  status: "proposed" | "accepted" | "rejected",
): Promise<ActionResult> {
  await requireSession();
  if (
    typeof entityId !== "string" || !UUID.test(entityId) ||
    typeof categoryId !== "string" || !UUID.test(categoryId)
  ) {
    return { ok: false, message: "Identifiant invalide." };
  }
  if (typeof status !== "string" || !STATUSES.has(status)) {
    return { ok: false, message: "Statut invalide." };
  }

  const res = await db.query(
    `UPDATE category_entities SET status = $3::text WHERE category_id = $1 AND entity_id = $2`,
    [categoryId, entityId, status],
  );
  if (!res.rowCount) return { ok: false, message: "Proposition introuvable." };

  revalidatePath("/inbox", "layout");
  revalidatePath("/library", "layout");
  return { ok: true };
}
