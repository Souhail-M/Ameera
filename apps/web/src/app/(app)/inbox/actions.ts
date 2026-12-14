"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth";
import { captureText, captureUrls, extractUrls, parseSensitivity, retrySource } from "@/lib/sources";

export type CaptureResult = { ok: boolean; message: string } | null;

function summary(r: { created: number; skipped: number; invalid?: number }): CaptureResult {
  const parts = [`${r.created} ajoutée${r.created > 1 ? "s" : ""}`];
  if (r.skipped) parts.push(`${r.skipped} déjà présente${r.skipped > 1 ? "s" : ""}`);
  if (r.invalid) parts.push(`${r.invalid} invalide${r.invalid > 1 ? "s" : ""}`);
  return { ok: r.created > 0, message: parts.join(" · ") };
}

export async function capture(_: CaptureResult, form: FormData): Promise<CaptureResult> {
  await requireSession();
  const mode = String(form.get("mode"));
  const sensitivity = parseSensitivity(form.get("sensitivity"));
  const value = String(form.get("value") ?? "").trim();
  if (!value) return { ok: false, message: "Rien à capturer." };

  let res;
  if (mode === "url") res = await captureUrls([value], sensitivity);
  else if (mode === "import") {
    const urls = extractUrls(value);
    if (!urls.length) return { ok: false, message: "Aucune URL trouvée (liste, bookmarks HTML ou Markdown)." };
    res = await captureUrls(urls, sensitivity);
  } else res = await captureText(value, String(form.get("title") ?? "") || null, sensitivity);

  revalidatePath("/inbox");
  return summary(res);
}

export async function retry(id: string) {
  await requireSession();
  await retrySource(id);
  revalidatePath("/inbox");
}
