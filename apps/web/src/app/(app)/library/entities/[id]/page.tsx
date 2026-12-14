import { ArrowLeft, CalendarDays, GitMerge, Link2, Shield, Sparkles, Tag } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CategoryChips, type CategoryChipItem } from "@/components/category-chips";
import { EmptyState, StatusPill } from "@/components/motion";
import { db } from "@/lib/db";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type EntityInfo = {
  id: string;
  canonical_name: string;
  slug: string;
  kind: string;
  description: string | null;
  aliases: string[];
  status: string;
};

type EntityClaim = {
  id: string;
  entity_id: string;
  entity_name: string;
  attribute: string;
  value_text: string | null;
  value_num: number | null;
  unit: string | null;
  source_id: string | null;
  source_span: string | null;
  evidence_kind: string;
  confidence: string;
  status: string;
  valid_from: Date | string | null;
  valid_to: Date | string | null;
  recorded_at: Date | string;
  source_title: string | null;
  source_status: string | null;
};

type CategoryRow = { id: string; name: string; slug: string; status: string; entity_id: string };
type EntitySource = { id: string; title: string; status: string; kind: string; url: string | null; sensitivity: string };

const ENTITY_STATUS: Record<string, { label: string; cls: string }> = {
  proposed: { label: "proposée", cls: "bg-amber-100 text-amber-950" },
  accepted: { label: "acceptée", cls: "bg-brand-soft text-accent-foreground" },
  merged: { label: "fusionnée", cls: "bg-secondary text-muted-foreground" },
  rejected: { label: "rejetée", cls: "bg-secondary text-muted-foreground line-through" },
};

const EVIDENCE: Record<string, string> = {
  vendor_claim: "Déclaration éditeur",
  docs: "Documentation",
  independent_benchmark: "Benchmark indépendant",
  user_eval: "Évaluation perso",
  inference: "Inférence",
};

const CONFIDENCE: Record<string, { label: string; cls: string }> = {
  high: { label: "Confiance élevée", cls: "bg-brand-soft text-accent-foreground" },
  medium: { label: "Confiance moyenne", cls: "bg-secondary text-secondary-foreground" },
  low: { label: "Confiance faible", cls: "bg-amber-100 text-amber-950" },
};

const CLAIM_STATUS: Record<string, string> = { superseded: "Remplacée", disputed: "Contestée" };
const CATEGORY_ORDER: Record<string, number> = { proposed: 0, accepted: 1, rejected: 2 };

const num = new Intl.NumberFormat("fr-FR", { maximumSignificantDigits: 8 });
const df = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric" });

const toDate = (v: Date | string | null) => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const fmtDate = (v: Date | string | null) => {
  const d = toDate(v);
  return d ? df.format(d) : null;
};
const isoDate = (v: Date | string | null) => toDate(v)?.toISOString();

const formatValue = (c: EntityClaim) =>
  c.value_num !== null
    ? `${num.format(c.value_num)}${c.unit ? ` ${c.unit}` : ""}`
    : `${c.value_text ?? "—"}${c.unit ? ` ${c.unit}` : ""}`;

// ADR-003: merged entities keep their claims; the fiche reads them through the pointer.
const MEMBERS = `WITH RECURSIVE members AS (
  SELECT id, 0 AS depth, ARRAY[id] AS path FROM entities WHERE id = $1
  UNION ALL
  SELECT e.id, m.depth + 1, m.path || e.id
    FROM entities e JOIN members m ON e.merged_into_id = m.id
   WHERE m.depth < 20 AND NOT (e.id = ANY(m.path))
)`;

export default async function EntityPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  // Follow merged_into_id to the end of the chain (cycle-guarded, depth-capped).
  const resolved = await db.query<{ id: string; status: string }>(
    `WITH RECURSIVE chain AS (
       SELECT id, merged_into_id, status, 0 AS depth, ARRAY[id] AS path FROM entities WHERE id = $1
       UNION ALL
       SELECT e.id, e.merged_into_id, e.status, c.depth + 1, c.path || e.id
         FROM entities e JOIN chain c ON e.id = c.merged_into_id
        WHERE c.depth < 20 AND NOT (e.id = ANY(c.path))
     )
     SELECT id, status FROM chain ORDER BY depth DESC LIMIT 1`,
    [id],
  );
  const target = resolved.rows[0];
  if (!target) notFound();
  if (target.id !== id) redirect(`/library/entities/${target.id}`);
  if (target.status === "merged") notFound();

  const [ent, claims, cats, srcs] = await Promise.all([
    db.query<EntityInfo>(
      `SELECT id, canonical_name, slug, kind, description, aliases, status FROM entities WHERE id = $1`,
      [id],
    ),
    db.query<EntityClaim>(
      `${MEMBERS}
       SELECT c.id, c.entity_id, e.canonical_name AS entity_name,
              c.attribute, c.value_text, c.value_num, c.unit,
              c.source_id, c.source_span, c.evidence_kind, c.confidence, c.status,
              c.valid_from, c.valid_to, c.recorded_at,
              coalesce(s.title, s.url, 'Sans titre') AS source_title,
              s.status AS source_status
         FROM claims c
         JOIN members m ON m.id = c.entity_id
         JOIN entities e ON e.id = c.entity_id
         LEFT JOIN sources s ON s.id = c.source_id
        WHERE c.status <> 'rejected'
        ORDER BY c.valid_from DESC NULLS LAST, c.recorded_at DESC, c.id`,
      [id],
    ),
    db.query<CategoryRow>(
      `${MEMBERS}
       SELECT DISTINCT ON (ce.category_id)
              ce.category_id AS id, c.name, c.slug, ce.status, ce.entity_id AS entity_id
         FROM category_entities ce
         JOIN categories c ON c.id = ce.category_id
         JOIN members m ON m.id = ce.entity_id
        ORDER BY ce.category_id,
                 CASE ce.status WHEN 'accepted' THEN 0 WHEN 'proposed' THEN 1 ELSE 2 END,
                 c.name`,
      [id],
    ),
    db.query<EntitySource>(
      `${MEMBERS}
       SELECT s.id, coalesce(s.title, s.url, 'Sans titre') AS title, s.status, s.kind, s.url, s.sensitivity
         FROM sources s
        WHERE s.id IN (
          SELECT se.source_id FROM source_entities se JOIN members m ON m.id = se.entity_id
          UNION
          SELECT c.source_id FROM claims c JOIN members m ON m.id = c.entity_id
           WHERE c.source_id IS NOT NULL AND c.status <> 'rejected'
        )
        ORDER BY s.created_at DESC`,
      [id],
    ),
  ]);

  const entity = ent.rows[0];
  if (!entity) notFound();

  const claimRows = claims.rows;
  const aliases = Array.isArray(entity.aliases) ? entity.aliases : [];
  const categoryItems: CategoryChipItem[] = cats.rows
    .map((c) => ({ id: c.id, name: c.name, slug: c.slug, status: c.status, entityId: c.entity_id }))
    .sort((a, b) => (CATEGORY_ORDER[a.status] ?? 3) - (CATEGORY_ORDER[b.status] ?? 3) || a.name.localeCompare(b.name, "fr"));
  const sourceRows = srcs.rows;
  const st = ENTITY_STATUS[entity.status];

  return (
    <div className="space-y-6">
      <Link
        href="/library"
        className="inline-flex items-center gap-1.5 rounded-full text-sm text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <ArrowLeft className="size-4" /> Library
      </Link>

      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex h-6 items-center rounded-full bg-secondary px-2.5 text-xs text-secondary-foreground">
            {entity.kind}
          </span>
          {st && (
            <span className={cn("inline-flex h-6 items-center rounded-full px-2.5 text-xs", st.cls)}>{st.label}</span>
          )}
          <span className="truncate text-xs text-muted-foreground">{entity.slug}</span>
        </div>
        <h1 className="text-balance text-2xl font-semibold tracking-tight sm:text-3xl">{entity.canonical_name}</h1>
        {entity.description && <p className="max-w-3xl text-pretty text-muted-foreground">{entity.description}</p>}
        {aliases.length > 0 && (
          <p className="text-sm text-pretty text-muted-foreground">
            <span className="font-medium text-foreground/80">Alias :</span> {aliases.join(", ")}
          </p>
        )}
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_17rem] lg:items-start">
        <div className="min-w-0 space-y-6">
          <section aria-labelledby="categories-title" className="space-y-3 rounded-3xl bg-card p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 id="categories-title" className="text-sm font-medium text-muted-foreground">Catégories</h2>
              <span className="tabular text-xs text-muted-foreground">{categoryItems.length}</span>
            </div>
            {categoryItems.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Tag className="size-4 shrink-0" aria-hidden /> Aucune catégorie proposée par le modèle.
              </p>
            ) : (
              <CategoryChips entityId={entity.id} items={categoryItems} />
            )}
          </section>

          <section aria-labelledby="claims-title" className="space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <h2 id="claims-title" className="text-lg font-semibold tracking-tight">Affirmations</h2>
              <span className="tabular text-sm text-muted-foreground">
                {claimRows.length} affirmation{claimRows.length > 1 ? "s" : ""}
              </span>
            </div>
            {claimRows.length === 0 ? (
              <EmptyState
                icon={<Sparkles className="size-6" />}
                title="Aucune affirmation"
                hint="Les affirmations extraites des sources acceptées apparaîtront ici, triées par date de validité."
              />
            ) : (
              <ol className="space-y-4">
                {claimRows.map((c) => {
                  const when = fmtDate(c.valid_from ?? c.recorded_at);
                  const iso = isoDate(c.valid_from ?? c.recorded_at);
                  const validTo = fmtDate(c.valid_to);
                  const conf = CONFIDENCE[c.confidence];
                  return (
                    <li key={c.id} className="grid gap-2 sm:grid-cols-[7.5rem_minmax(0,1fr)] sm:gap-4">
                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground sm:flex-col sm:items-end sm:gap-0.5 sm:pt-5 sm:text-right">
                        <CalendarDays className="size-3.5 sm:hidden" aria-hidden />
                        {when && iso ? <time dateTime={iso} className="tabular">{when}</time> : <span>Date inconnue</span>}
                        {validTo && <span className="tabular sm:text-[11px]">→ {validTo}</span>}
                      </div>
                      <article className="min-w-0 space-y-2 rounded-3xl bg-card p-4 sm:p-5">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                          <span className="text-sm text-muted-foreground">{c.attribute}</span>
                          <span className="tabular font-medium">{formatValue(c)}</span>
                          {conf && (
                            <span className={cn("inline-flex h-6 items-center rounded-full px-2.5 text-xs", conf.cls)}>
                              {conf.label}
                            </span>
                          )}
                          <span className="inline-flex h-6 items-center rounded-full bg-secondary px-2.5 text-xs text-secondary-foreground">
                            {EVIDENCE[c.evidence_kind] ?? c.evidence_kind}
                          </span>
                          {CLAIM_STATUS[c.status] && (
                            <span className="inline-flex h-6 items-center rounded-full bg-secondary px-2.5 text-xs text-secondary-foreground">
                              {CLAIM_STATUS[c.status]}
                            </span>
                          )}
                          {c.entity_id !== entity.id && (
                            <span className="inline-flex h-6 items-center gap-1 rounded-full bg-secondary px-2.5 text-xs text-muted-foreground">
                              <GitMerge className="size-3" aria-hidden /> {c.entity_name}
                            </span>
                          )}
                        </div>
                        {c.source_span && (
                          <blockquote className="border-l-2 border-border pl-3 text-sm text-pretty text-muted-foreground">
                            {c.source_span}
                          </blockquote>
                        )}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-sm">
                          {c.source_id ? (
                            <Link
                              href={`/inbox/${c.source_id}`}
                              className="inline-flex min-w-0 items-center gap-1.5 rounded-sm text-brand underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                            >
                              <Link2 className="size-3.5 shrink-0" aria-hidden />
                              <span className="truncate">{c.source_title ?? "Source"}</span>
                            </Link>
                          ) : (
                            <span className="text-muted-foreground">Sans source</span>
                          )}
                        </div>
                      </article>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </div>

        <aside className="lg:sticky lg:top-20">
          <section aria-labelledby="sources-title" className="space-y-3 rounded-3xl bg-card p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 id="sources-title" className="text-sm font-medium text-muted-foreground">Sources liées</h2>
              <span className="tabular text-xs text-muted-foreground">{sourceRows.length}</span>
            </div>
            {sourceRows.length === 0 ? (
              <p className="text-sm text-muted-foreground">Aucune source liée pour l&apos;instant.</p>
            ) : (
              <ul className="space-y-2">
                {sourceRows.map((s) => (
                  <li key={s.id} className="rounded-2xl border border-border/70 bg-background/60 p-3">
                    <Link
                      href={`/inbox/${s.id}`}
                      className="line-clamp-2 rounded-sm text-sm font-medium underline-offset-4 hover:text-brand hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                    >
                      {s.title}
                    </Link>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <StatusPill status={s.status} />
                      <span className="inline-flex h-6 items-center rounded-full bg-secondary px-2 text-[11px] text-secondary-foreground">
                        {s.kind}
                      </span>
                      {s.sensitivity !== "private" && (
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <Shield className="size-3" aria-hidden /> {s.sensitivity}
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
