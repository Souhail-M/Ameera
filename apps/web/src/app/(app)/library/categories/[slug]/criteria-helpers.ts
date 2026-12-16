import { parseCriteriaDocument, type CriteriaParseResult, type ParsedCriteria } from "@/lib/criteria";

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/i;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Structural check for parsed jsonb fallback (only used when body_md no longer parses). */
function isParsedCriteria(value: unknown): value is ParsedCriteria {
  if (!isRecord(value)) return false;
  if (typeof value.category !== "string") return false;
  if (typeof value.unknown_penalty !== "number" || !Number.isFinite(value.unknown_penalty)) return false;
  if (
    !Array.isArray(value.hard_constraints) ||
    !value.hard_constraints.every(
      (h) => isRecord(h) && typeof h.attribute === "string" && typeof h.rule === "string",
    )
  ) {
    return false;
  }
  if (!isRecord(value.dimensions) || Object.keys(value.dimensions).length === 0) return false;
  for (const dim of Object.values(value.dimensions)) {
    if (!isRecord(dim) || typeof dim.weight !== "number" || !Array.isArray(dim.attributes)) return false;
    for (const attr of dim.attributes) {
      if (
        !isRecord(attr) ||
        typeof attr.name !== "string" ||
        (attr.direction !== "lower" && attr.direction !== "higher")
      ) {
        return false;
      }
    }
  }
  if (!isRecord(value.profiles) || Object.keys(value.profiles).length === 0) return false;
  for (const weights of Object.values(value.profiles)) {
    if (!isRecord(weights)) return false;
    for (const weight of Object.values(weights)) {
      if (typeof weight !== "number" || !Number.isFinite(weight)) return false;
    }
  }
  return true;
}

/**
 * Parse the criteria body_md first (seeded revisions have parsed = null); only if the body
 * cannot be parsed, fall back to the validated `parsed` jsonb stored on the revision.
 */
export function parseRevision(revision: { body_md: string | null; parsed: unknown }): CriteriaParseResult {
  if (typeof revision.body_md === "string") {
    const fromBody = parseCriteriaDocument(revision.body_md);
    if (fromBody.ok) return fromBody;
  }

  let parsed = revision.parsed;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed) as unknown;
    } catch {
      parsed = null;
    }
  }
  if (isParsedCriteria(parsed)) {
    return { ok: true, parsed, prose: "" };
  }

  if (typeof revision.body_md === "string") return parseCriteriaDocument(revision.body_md);
  return { ok: false, errors: ["Le document de critères est absent ou invalide."] };
}

/**
 * Ordered unique attribute names: hard_constraints[].attribute then dimensions.<dim>.attributes[].name.
 * Mirrors the worker helper (case-insensitive dedupe, original spelling preserved).
 */
export function collectAttributeNames(parsed: ParsedCriteria): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(trimmed);
  };

  for (const hc of parsed.hard_constraints) add(hc.attribute);
  for (const dim of Object.values(parsed.dimensions)) {
    for (const attr of dim.attributes) add(attr.name);
  }
  return out;
}

/** Sources linked to accepted candidates of a category that are eligible for targeted re-extraction. */
export const ELIGIBLE_SOURCES_SQL = `
WITH RECURSIVE accepted AS (
  SELECT ce.entity_id AS id
    FROM category_entities ce
    JOIN entities e ON e.id = ce.entity_id
   WHERE ce.category_id = $1
     AND ce.status = 'accepted'
     AND e.status <> 'rejected'
), members AS (
  SELECT id FROM accepted
  UNION
  SELECT e.id
    FROM entities e
    JOIN members m ON e.merged_into_id = m.id
   WHERE e.status <> 'rejected'
), linked_sources AS (
  SELECT se.source_id AS id
    FROM source_entities se
    JOIN members m ON m.id = se.entity_id
  UNION
  SELECT c.source_id AS id
    FROM claims c
    JOIN members m ON m.id = c.entity_id
   WHERE c.status = 'active' AND c.source_id IS NOT NULL
)
SELECT s.id, s.title, s.url, s.created_at
  FROM sources s
  JOIN linked_sources ls ON ls.id = s.id
 WHERE s.status IN ('accepted', 'needs_review')
   AND s.sensitivity <> 'secret'
   AND length(coalesce(s.content_text, '')) >= 50
 ORDER BY s.created_at, s.id
`;
