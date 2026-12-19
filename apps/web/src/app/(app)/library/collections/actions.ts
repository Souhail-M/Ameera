"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { UUID } from "@/lib/chat";
import { db, tx } from "@/lib/db";
import { LIMITS, LIST_MAX, type ListItem } from "@/lib/list";
import { canonicalUrl, captureUrl, parseSensitivity } from "@/lib/sources";

export type ActionResult = { ok: true } | { ok: false; message: string };
const fail = (message: string) => ({ ok: false as const, message });
const valid = (...ids: unknown[]) => ids.every((v) => typeof v === "string" && UUID.test(v));
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

const refresh = () => {
  revalidatePath("/library", "layout");
  revalidatePath("/inbox", "layout");
};

type SaveInput = { collectionId?: string; name?: string; sensitivity: string; raw: string; items: ListItem[] };

/** Creates a list, or adds to one. All or nothing: a half-saved list would be painful to finish by hand. */
export async function saveList(input: SaveInput): Promise<{ ok: true; id: string; message: string } | { ok: false; message: string }> {
  await requireSession();
  const name = text(input?.name, LIMITS.name);
  const target = input?.collectionId;
  if (target !== undefined && !valid(target)) return fail("Identifiant invalide.");
  if (!target && !name) return fail("Donne un nom à la liste.");
  if (!Array.isArray(input.items) || !input.items.length) return fail("Aucun lien à capturer.");
  if (input.items.length > LIST_MAX) return fail(`${LIST_MAX} liens au maximum par liste.`);
  const sensitivity = parseSensitivity(input.sensitivity);

  const res = await tx(async (c) => {
    let id = target;
    if (id) {
      // FOR UPDATE: two pastes into the same list must not compute the same positions.
      if (!(await c.query("SELECT 1 FROM collections WHERE id = $1 FOR UPDATE", [id])).rowCount) return null;
      await c.query("UPDATE collections SET updated_at = now() WHERE id = $1", [id]);
    } else {
      const { rows } = await c.query<{ id: string }>(
        "INSERT INTO collections (name, raw_text) VALUES ($1, $2) RETURNING id",
        [name, text(input.raw, LIMITS.raw) || null],
      );
      id = rows[0].id;
    }
    const { rows } = await c.query<{ next: number }>(
      "SELECT coalesce(max(ord) + 1, 0)::int AS next FROM collection_items WHERE collection_id = $1",
      [id],
    );
    let ord = rows[0].next;
    let created = 0, linked = 0, already = 0, invalid = 0;
    for (const item of input.items) {
      const url = typeof item?.url === "string" ? canonicalUrl(item.url) : null;
      if (!url) { invalid++; continue; }
      const title = text(item.title, LIMITS.title) || new URL(url).hostname;
      const source = await captureUrl(url, sensitivity, title, c);
      const added = await c.query(
        `INSERT INTO collection_items (collection_id, source_id, section, title, note, ord)
         VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
        [id, source.id, text(item.section, LIMITS.section), title, text(item.note, LIMITS.note), ord++],
      );
      if (!added.rowCount) already++;
      else if (source.created) created++;
      else linked++;
    }
    return { id, created, linked, already, invalid };
  });
  if (!res) return fail("Liste introuvable.");
  refresh();
  const s = (n: number) => (n > 1 ? "s" : "");
  const parts = [`${res.created} ajoutée${s(res.created)}`];
  if (res.linked) parts.push(`${res.linked} déjà dans ta base, reliée${s(res.linked)}`);
  if (res.already) parts.push(`${res.already} déjà dans la liste`);
  if (res.invalid) parts.push(`${res.invalid} invalide${s(res.invalid)}`);
  return { ok: true, id: res.id, message: parts.join(" · ") };
}

async function run(sql: string, params: unknown[], missing: string): Promise<ActionResult> {
  const res = await db.query(sql, params);
  if (!res.rowCount) return fail(missing);
  refresh();
  return { ok: true };
}

export async function renameList(id: string, name: string): Promise<ActionResult> {
  await requireSession();
  const n = text(name, LIMITS.name);
  if (!valid(id) || !n) return fail("Nom invalide.");
  return run("UPDATE collections SET name = $2, updated_at = now() WHERE id = $1", [id, n], "Liste introuvable.");
}

/** Renaming to a section that already exists merges the two. */
export async function renameSection(id: string, from: string, to: string): Promise<ActionResult> {
  await requireSession();
  if (!valid(id) || typeof from !== "string") return fail("Section invalide.");
  return run(
    "UPDATE collection_items SET section = $3 WHERE collection_id = $1 AND section = $2",
    [id, from, text(to, LIMITS.section)],
    "Section introuvable.",
  );
}

export async function updateItem(id: string, sourceId: string, item: Pick<ListItem, "title" | "note" | "section">): Promise<ActionResult> {
  await requireSession();
  const title = text(item?.title, LIMITS.title);
  if (!valid(id, sourceId) || !title) return fail("Titre invalide.");
  return run(
    "UPDATE collection_items SET title = $3, note = $4, section = $5 WHERE collection_id = $1 AND source_id = $2",
    [id, sourceId, title, text(item.note, LIMITS.note), text(item.section, LIMITS.section)],
    "Élément introuvable.",
  );
}

/** Only leaves the list: the source stays in the base. */
export async function removeItem(id: string, sourceId: string): Promise<ActionResult> {
  await requireSession();
  if (!valid(id, sourceId)) return fail("Identifiant invalide.");
  return run("DELETE FROM collection_items WHERE collection_id = $1 AND source_id = $2", [id, sourceId], "Élément introuvable.");
}

export async function deleteList(id: string) {
  await requireSession();
  if (!valid(id)) return;
  await db.query("DELETE FROM collections WHERE id = $1", [id]); // items cascade, sources stay
  refresh();
  redirect("/library#listes");
}
