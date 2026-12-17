"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { UUID } from "@/lib/chat";
import { db } from "@/lib/db";

export async function deleteAudit(id: string) {
  await requireSession();
  if (typeof id !== "string" || !UUID.test(id)) return;
  await db.query("DELETE FROM audit_runs WHERE id = $1", [id]); // sessions cascade
  revalidatePath("/audits");
  redirect("/audits");
}
