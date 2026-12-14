import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { db } from "@/lib/db";

export type Sensitivity = "public" | "private" | "secret";

/** Q1: fail closed — anything unrecognised is private. */
export function parseSensitivity(v: unknown): Sensitivity {
  return v === "public" || v === "secret" ? v : "private";
}

/** Drops #fragment and tracking params so the same article dedups (plan §5.4 exact dedup). */
export function canonicalUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(u.protocol) || raw.length > 2048) return null;
  u.hash = "";
  for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid|mc_)/.test(k)) u.searchParams.delete(k);
  return u.toString();
}

export function extractUrls(text: string): string[] {
  const found = text.match(/https?:\/\/[^\s"'<>()\]]+/g) ?? [];
  return [...new Set(found.map((u) => u.replace(/[.,;:!?]+$/, "")))].slice(0, 200);
}

async function enqueue(sourceId: string, type: string) {
  // Q10: fetch-stage key = source_id + type (content hash isn't known yet).
  await db.query(
    "INSERT INTO jobs (type, payload, dedup_key) VALUES ($1, $2, $3) ON CONFLICT (dedup_key) DO NOTHING",
    [type, { source_id: sourceId }, `${sourceId}:${type}`],
  );
}

export async function captureUrls(urls: string[], sensitivity: Sensitivity) {
  let created = 0, skipped = 0, invalid = 0;
  for (const raw of urls) {
    const url = canonicalUrl(raw);
    if (!url) { invalid++; continue; }
    const dup = await db.query(
      "SELECT 1 FROM sources WHERE (canonical_url = $1 OR url = $1) AND status NOT IN ('failed','rejected') LIMIT 1",
      [url],
    );
    if (dup.rowCount) { skipped++; continue; }
    const { rows } = await db.query(
      "INSERT INTO sources (kind, url, canonical_url, sensitivity, channel) VALUES ('url', $1, $1, $2, 'web') RETURNING id",
      [url, sensitivity],
    );
    await enqueue(rows[0].id, "fetch");
    created++;
  }
  return { created, skipped, invalid };
}

const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

export async function captureText(text: string, title: string | null, sensitivity: Sensitivity) {
  const hash = sha256(text);
  const dup = await db.query("SELECT 1 FROM sources WHERE content_hash = $1 LIMIT 1", [hash]);
  if (dup.rowCount) return { created: 0, skipped: 1 };
  const { rows } = await db.query(
    `INSERT INTO sources (kind, title, content_text, content_hash, sensitivity, channel)
     VALUES ('note', $1, $2, $3, $4, 'web') RETURNING id`,
    [title || text.slice(0, 80), text, hash, sensitivity],
  );
  await enqueue(rows[0].id, "note");
  return { created: 1, skipped: 0 };
}

/** Sniff real type from magic bytes; the browser's MIME type is not trusted (plan §12). */
export function sniff(buf: Buffer): { kind: "pdf" | "image"; ext: string } | null {
  if (buf.subarray(0, 5).toString() === "%PDF-") return { kind: "pdf", ext: "pdf" };
  if (buf[0] === 0x89 && buf.subarray(1, 4).toString() === "PNG") return { kind: "image", ext: "png" };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { kind: "image", ext: "jpg" };
  if (buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP") return { kind: "image", ext: "webp" };
  return null;
}

export async function captureFile(buf: Buffer, filename: string, sensitivity: Sensitivity) {
  const type = sniff(buf);
  if (!type) return { error: "Type non supporté (PDF, PNG, JPEG ou WebP)." };
  const hash = sha256(buf);
  const dup = await db.query("SELECT 1 FROM sources WHERE content_hash = $1 LIMIT 1", [hash]);
  if (dup.rowCount) return { skipped: 1 };
  const rel = `snapshots/${hash.slice(0, 2)}/${hash}.${type.ext}`;
  const abs = path.join(process.env.DATA_DIR ?? "/data", rel);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, buf);
  const { rows } = await db.query(
    `INSERT INTO sources (kind, title, content_hash, snapshot_path, sensitivity, channel)
     VALUES ($1, $2, $3, $4, $5, 'upload') RETURNING id`,
    [type.kind, filename.slice(0, 200), hash, rel, sensitivity],
  );
  await enqueue(rows[0].id, "file");
  return { created: 1 };
}

export async function retrySource(id: string) {
  await db.query("UPDATE sources SET status='captured', error=NULL, updated_at=now() WHERE id=$1 AND status='failed'", [id]);
  await db.query(
    "UPDATE sources SET metadata = jsonb_set(metadata, '{enrich}', '\"pending\"') WHERE id=$1 AND metadata->>'enrich' LIKE 'error%'",
    [id],
  );
  await db.query(
    "UPDATE jobs SET status='queued', attempts=0, run_after=now(), error=NULL, updated_at=now() WHERE payload->>'source_id' = $1 AND status IN ('dead','failed')",
    [id],
  );
}
