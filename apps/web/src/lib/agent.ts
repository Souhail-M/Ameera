/** Agent API: what an external coding agent is allowed to see (ADR-022). Pure, no app imports. */
import { createHash, timingSafeEqual } from "node:crypto";

/** A: public sources only. B: also private ones, as title + link (never their text). Secret: never. */
export type AgentMode = "A" | "B";
export type Hit = { source_id: string; title: string; url: string | null; kind: string; sensitivity: string; text: string };
export type AgentItem = { title: string; url: string | null; kind: string; sensitivity: "public" | "private"; snippet?: string };

export const levelsFor = (mode: AgentMode) => (mode === "B" ? ["public", "private"] : ["public"]);

const oneLine = (s: string, max: number) => s.replace(/\s+/g, " ").trim().slice(0, max);

/** http(s) only, without credentials; private links also lose query and fragment (they may carry tokens). */
function safeUrl(raw: string | null, strip: boolean): string | null {
  try {
    const url = new URL(raw ?? "");
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.username = "";
    url.password = "";
    if (strip) {
      url.search = "";
      url.hash = "";
    }
    return url.href;
  } catch {
    return null;
  }
}

export function shapeResults(hits: Hit[], mode: AgentMode, max = 5): AgentItem[] {
  const seen = new Set<string>();
  const out: AgentItem[] = [];
  for (const h of hits) {
    if (out.length >= max) break;
    if (seen.has(h.source_id)) continue;
    const base = { title: oneLine(h.title, 120), kind: h.kind };
    if (h.sensitivity === "public") {
      out.push({ ...base, url: safeUrl(h.url, false), sensitivity: "public", snippet: oneLine(h.text, 200) });
    } else if (h.sensitivity === "private" && mode === "B") {
      const url = safeUrl(h.url, true);
      if (!url) continue; // notes and files: their title is content
      out.push({ ...base, url, sensitivity: "private" });
    } else continue;
    seen.add(h.source_id);
  }
  return out;
}

export function tokenOk(header: string | null, expected: string | undefined): boolean {
  if (!expected || expected.length < 32 || !header?.startsWith("Bearer ")) return false;
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(header.slice(7)), digest(expected));
}
