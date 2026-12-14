import { cookies } from "next/headers";
import { COOKIE, isValidToken } from "@/lib/auth";
import { captureFile, parseSensitivity } from "@/lib/sources";

// Route Handler (not a Server Action): Server Actions cap bodies at 1 MB, PDFs need up to MAX_UPLOAD_MB.
export async function POST(req: Request) {
  if (!isValidToken((await cookies()).get(COOKIE)?.value)) return Response.json({ error: "Non authentifié" }, { status: 401 });

  const max = Number(process.env.MAX_UPLOAD_MB ?? 25) * 1024 * 1024;
  if (Number(req.headers.get("content-length") ?? 0) > max + 64 * 1024) {
    return Response.json({ error: `Fichier > ${process.env.MAX_UPLOAD_MB ?? 25} Mo` }, { status: 413 });
  }
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return Response.json({ error: "Aucun fichier" }, { status: 400 });
  if (file.size > max) return Response.json({ error: `Fichier > ${process.env.MAX_UPLOAD_MB ?? 25} Mo` }, { status: 413 });

  const res = await captureFile(Buffer.from(await file.arrayBuffer()), file.name, parseSensitivity(form.get("sensitivity")));
  if ("error" in res) return Response.json(res, { status: 415 });
  return Response.json(res);
}
