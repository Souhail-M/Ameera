"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth";
import { canonicalUrl, captureText, captureUrl, parseSensitivity, retrySource } from "@/lib/sources";

export type CaptureResult = { ok: boolean; message: string } | null;

export async function capture(_: CaptureResult, form: FormData): Promise<CaptureResult> {
  await requireSession();
  const mode = String(form.get("mode"));
  const sensitivity = parseSensitivity(form.get("sensitivity"));
  const value = String(form.get("value") ?? "").trim();
  if (!value) return { ok: false, message: "Rien à capturer." };

  let created: boolean;
  if (mode === "url") {
    const url = canonicalUrl(value);
    if (!url) return { ok: false, message: "Lien invalide." };
    created = (await captureUrl(url, sensitivity)).created;
  } else created = (await captureText(value, String(form.get("title") ?? "") || null, sensitivity)).created > 0;

  revalidatePath("/inbox");
  return { ok: created, message: created ? "1 ajoutée" : "Déjà présente" };
}

export async function retry(id: string) {
  await requireSession();
  await retrySource(id);
  revalidatePath("/inbox");
}
