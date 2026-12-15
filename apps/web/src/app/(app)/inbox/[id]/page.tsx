import { ArrowLeft, ExternalLink, Shield, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { StatusPill } from "@/components/motion";
import { db } from "@/lib/db";
import { listActiveProjects } from "@/lib/projects";
import { ProjectControl } from "./project-control";
import { Review, type ClaimRow, type EntityRow } from "./review";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Dup = { id?: string; distance?: number; title?: string } | null;

export default async function SourcePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  const [src, ents, claims, next, cats, projects, member] = await Promise.all([
    db.query<{
      id: string; title: string; url: string | null; kind: string; status: string; sensitivity: string;
      summary: string | null; error: string | null; enrich: string | null; dup: Dup;
    }>(
      `SELECT id, coalesce(title, url, 'Sans titre') AS title, url, kind, status, sensitivity, summary, error,
              metadata->>'enrich' AS enrich, metadata->'near_duplicate_of' AS dup
         FROM sources WHERE id = $1`,
      [id],
    ),
    // Entities of this source, each with the end of its merge chain (ADR-003: follow the pointer, never rewrite).
    db.query<EntityRow>(
      `WITH RECURSIVE ids AS (
         SELECT entity_id FROM source_entities WHERE source_id = $1
         UNION SELECT entity_id FROM claims WHERE source_id = $1
       ), chain AS (
         SELECT e.id AS root, e.id, e.merged_into_id, 0 AS depth FROM entities e JOIN ids ON ids.entity_id = e.id
         UNION ALL
         SELECT c.root, e.id, e.merged_into_id, c.depth + 1 FROM chain c JOIN entities e ON e.id = c.merged_into_id WHERE c.depth < 20
       ), eff AS (SELECT DISTINCT ON (root) root, id FROM chain ORDER BY root, depth DESC)
       SELECT e.id, e.canonical_name AS name, e.kind, e.status, e.metadata->'merge_suggestion' AS suggestion,
              CASE WHEN e.status = 'merged' THEN t.id END AS target_id,
              CASE WHEN e.status = 'merged' THEN t.canonical_name END AS target_name
         FROM entities e JOIN eff ON eff.root = e.id JOIN entities t ON t.id = eff.id
        ORDER BY e.canonical_name`,
      [id],
    ),
    db.query<ClaimRow>(
      `SELECT id, entity_id, attribute, value_text, value_num, unit, source_span, evidence_kind, confidence, status
         FROM claims WHERE source_id = $1 ORDER BY attribute, recorded_at`,
      [id],
    ),
    db.query<{ id: string; remaining: number }>(
      `SELECT (SELECT id FROM sources WHERE status = 'needs_review' AND id <> $1 ORDER BY created_at LIMIT 1) AS id,
              (SELECT count(*)::int FROM sources WHERE status = 'needs_review' AND id <> $1) AS remaining`,
      [id],
    ),
    // Category proposals for the entities this source is about (accepted/proposed first, rejected last for undo).
    db.query<{ entity_id: string; id: string; name: string; slug: string; status: string }>(
      `WITH ents AS (
         SELECT entity_id FROM source_entities WHERE source_id = $1
         UNION SELECT entity_id FROM claims WHERE source_id = $1
       )
       SELECT ce.entity_id, c.id, c.name, c.slug, ce.status
         FROM ents
         JOIN category_entities ce ON ce.entity_id = ents.entity_id
         JOIN categories c ON c.id = ce.category_id
        ORDER BY ce.entity_id, CASE ce.status WHEN 'proposed' THEN 0 WHEN 'accepted' THEN 1 ELSE 2 END, c.name`,
      [id],
    ),
    listActiveProjects(),
    db.query<{ project_id: string }>("SELECT project_id FROM project_sources WHERE source_id = $1", [id]),
  ]);
  const s = src.rows[0];
  if (!s) notFound();
  const dup = s.dup && typeof s.dup === "object" && s.dup.id ? s.dup : null;
  const catsByEntity = new Map<string, EntityRow["categories"]>();
  for (const row of cats.rows) {
    const list = catsByEntity.get(row.entity_id) ?? [];
    list.push({ id: row.id, name: row.name, slug: row.slug, status: row.status });
    catsByEntity.set(row.entity_id, list);
  }
  const entities: EntityRow[] = ents.rows.map((e) => ({ ...e, categories: catsByEntity.get(e.id) ?? [] }));

  return (
    <div className="space-y-6">
      <Link href="/inbox" className="inline-flex items-center gap-1.5 rounded-full text-sm text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
        <ArrowLeft className="size-4" /> Inbox
      </Link>

      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill status={s.status} />
          <span className="inline-flex h-6 items-center gap-1 rounded-full bg-secondary px-2.5 text-xs text-secondary-foreground">
            <Shield className="size-3" /> {s.sensitivity}
          </span>
        </div>
        <h1 className="text-balance text-2xl font-semibold tracking-tight">{s.title}</h1>
        {s.url && (
          <a href={s.url} target="_blank" rel="noreferrer noopener" className="inline-flex max-w-full items-center gap-1.5 text-sm text-brand underline-offset-4 hover:underline">
            <span className="truncate">{s.url}</span> <ExternalLink className="size-3.5 shrink-0" aria-hidden />
            <span className="sr-only">(nouvel onglet)</span>
          </a>
        )}
      </header>

      <ProjectControl sourceId={s.id} projects={projects} memberOf={member.rows.map((r) => r.project_id)} />

      {dup && (
        <div role="note" className="flex items-start gap-3 rounded-2xl bg-amber-100 p-4 text-sm text-amber-950">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            Probable doublon de{" "}
            <Link href={`/inbox/${dup.id}`} className="font-medium underline underline-offset-4">
              {dup.title ? `« ${dup.title} »` : "une autre source"}
            </Link>
            {typeof dup.distance === "number" && <>, distance {Math.round(dup.distance * 100) / 100}</>}.
          </p>
        </div>
      )}

      {s.error && <p className="rounded-2xl bg-card p-4 text-sm text-destructive">{s.error}</p>}

      <Review
        source={{ id: s.id, status: s.status, sensitivity: s.sensitivity, summary: s.summary, enrich: s.enrich }}
        entities={entities}
        claims={claims.rows}
        nextId={next.rows[0].id}
        remaining={next.rows[0].remaining}
      />
    </div>
  );
}
