import Link from "next/link";
import { db } from "@/lib/db";
import { CaptureForm } from "./capture-form";
import { SourceList, type SourceRow } from "./source-list";

export const dynamic = "force-dynamic";

export default async function InboxPage() {
  const { rows } = await db.query<SourceRow>(
    `SELECT id, kind, coalesce(title, url, 'Sans titre') AS title, url, status, sensitivity, error,
            created_at, metadata->>'duplicate_of' AS duplicate_of, summary, metadata->>'enrich' AS enrich,
            ARRAY(SELECT e.canonical_name FROM source_entities se JOIN entities e ON e.id = se.entity_id
                   WHERE se.source_id = sources.id ORDER BY e.canonical_name LIMIT 5) AS entities
       FROM sources ORDER BY created_at DESC LIMIT 100`,
  );
  const first = rows.findLast((r) => r.status === "needs_review"); // oldest first = FIFO review
  const toReview = rows.filter((r) => r.status === "needs_review").length;
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Inbox</h1>
        <p className="mt-1 text-muted-foreground">Capture une source. AMEERA la range, l&apos;extrait et te la soumet en revue.</p>
        {first && (
          <Link href={`/inbox/${first.id}`} className="mt-3 inline-flex h-8 items-center gap-2 rounded-full bg-brand-soft px-3 text-sm font-medium text-accent-foreground hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
            <span className="tabular">{toReview}</span> à revoir · commencer la revue
          </Link>
        )}
      </div>
      <CaptureForm />
      <SourceList rows={rows.map((r) => ({ ...r, created_at: new Date(r.created_at).toISOString() }))} />
    </div>
  );
}
