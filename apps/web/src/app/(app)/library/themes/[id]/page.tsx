import { ArrowLeft, ArrowRight, Boxes, FileText, Layers } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EmptyState, Stagger, StaggerItem, StatusPill } from "@/components/motion";
import { db } from "@/lib/db";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ThemeInfo = { id: string; name: string; slug: string; summary: string | null };
type ThemeSource = {
  id: string;
  title: string;
  url: string | null;
  kind: string;
  status: string;
  summary: string | null;
};
type ThemeEntity = {
  id: string;
  name: string;
  slug: string;
  kind: string;
  status: string;
};

const ENTITY_STATUS: Record<string, { label: string; cls: string }> = {
  proposed: { label: "proposée", cls: "bg-amber-100 text-amber-950" },
  accepted: { label: "acceptée", cls: "bg-brand-soft text-accent-foreground" },
  merged: { label: "fusionnée", cls: "bg-secondary text-muted-foreground" },
  rejected: { label: "rejetée", cls: "bg-secondary text-muted-foreground" },
};

export default async function ThemePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  const [themeRes, sourcesRes, entitiesRes] = await Promise.all([
    db.query<ThemeInfo>("SELECT id, name, slug, summary FROM themes WHERE id = $1", [id]),
    db.query<ThemeSource>(
      `SELECT s.id, coalesce(s.title, s.url, 'Sans titre') AS title, s.url, s.kind, s.status, s.summary
         FROM theme_sources ts
         JOIN sources s ON s.id = ts.source_id
        WHERE ts.theme_id = $1
        ORDER BY s.created_at DESC`,
      [id],
    ),
    // Resolve merged entities to their canonical target so links never land on a redirect.
    db.query<ThemeEntity>(
      `WITH RECURSIVE chain AS (
         SELECT te.entity_id AS root, e.id, e.merged_into_id, e.status, 0 AS depth, ARRAY[e.id] AS path
           FROM theme_entities te
           JOIN entities e ON e.id = te.entity_id
          WHERE te.theme_id = $1
         UNION ALL
         SELECT c.root, e.id, e.merged_into_id, e.status, c.depth + 1, c.path || e.id
           FROM chain c
           JOIN entities e ON e.id = c.merged_into_id
          WHERE c.depth < 20 AND NOT (e.id = ANY(c.path))
       ), resolved AS (
         SELECT DISTINCT ON (root) root, id, status FROM chain ORDER BY root, depth DESC
       )
       SELECT DISTINCT e.id, e.canonical_name AS name, e.slug, e.kind, e.status
         FROM resolved r
         JOIN entities e ON e.id = r.id
        WHERE e.status <> 'rejected'
        ORDER BY e.canonical_name`,
      [id],
    ),
  ]);

  const theme = themeRes.rows[0];
  if (!theme) notFound();

  const sources = sourcesRes.rows;
  const entities = entitiesRes.rows;

  return (
    <div className="space-y-6">
      <Link
        href="/library"
        className="inline-flex items-center gap-1.5 rounded-full text-sm text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <ArrowLeft className="size-4" /> Library
      </Link>

      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Layers className="size-4" aria-hidden />
          <span className="tabular">
            {sources.length} source{sources.length > 1 ? "s" : ""} · {entities.length} entité{entities.length > 1 ? "s" : ""}
          </span>
          <span aria-hidden>·</span>
          <span className="truncate">{theme.slug}</span>
        </div>
        <h1 className="text-balance text-2xl font-semibold tracking-tight sm:text-3xl">{theme.name}</h1>
      </header>

      <section aria-label="Résumé" className="rounded-3xl bg-card p-5">
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">Résumé</h2>
        {theme.summary ? (
          <p className="text-pretty">{theme.summary}</p>
        ) : (
          <p className="text-muted-foreground">Pas de résumé pour ce thème.</p>
        )}
      </section>

      <section aria-labelledby="theme-sources-title" className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="theme-sources-title" className="text-lg font-semibold tracking-tight">Sources</h2>
          <span className="tabular text-sm text-muted-foreground">
            {sources.length} source{sources.length > 1 ? "s" : ""}
          </span>
        </div>
        {sources.length === 0 ? (
          <EmptyState
            icon={<FileText className="size-6" />}
            title="Aucune source liée"
            hint="Ce thème n'est relié à aucune source pour l'instant. Il se remplira à partir des sources acceptées."
          />
        ) : (
          <Stagger className="grid gap-3 sm:grid-cols-2">
            {sources.map((s) => (
              <StaggerItem key={s.id}>
                <Link
                  href={`/inbox/${s.id}`}
                  className="group flex h-full flex-col gap-2 rounded-3xl bg-card p-5 transition-colors hover:bg-accent/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="min-w-0 flex-1 text-base font-semibold tracking-tight text-pretty">{s.title}</h3>
                    <StatusPill status={s.status} />
                  </div>
                  <p className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                    <span className="inline-flex h-5 shrink-0 items-center rounded-full bg-secondary px-2 text-[11px] text-secondary-foreground">
                      {s.kind}
                    </span>
                    {s.url && <span className="truncate">{s.url}</span>}
                  </p>
                  {s.summary && <p className="line-clamp-3 text-sm text-muted-foreground">{s.summary}</p>}
                </Link>
              </StaggerItem>
            ))}
          </Stagger>
        )}
      </section>

      <section aria-labelledby="theme-entities-title" className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="theme-entities-title" className="text-lg font-semibold tracking-tight">Entités</h2>
          <span className="tabular text-sm text-muted-foreground">
            {entities.length} entité{entities.length > 1 ? "s" : ""}
          </span>
        </div>
        {entities.length === 0 ? (
          <EmptyState
            icon={<Boxes className="size-6" />}
            title="Aucune entité liée"
            hint="Les entités citées par ce thème apparaîtront ici avec un lien vers leur fiche."
          />
        ) : (
          <Stagger className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {entities.map((e) => {
              const st = ENTITY_STATUS[e.status];
              return (
                <StaggerItem key={e.id}>
                  <Link
                    href={`/library/entities/${e.id}`}
                    className="group flex h-full items-center justify-between gap-3 rounded-3xl bg-card p-4 transition-colors hover:bg-accent/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                  >
                    <div className="min-w-0 space-y-1">
                      <h3 className="truncate text-sm font-semibold tracking-tight">{e.name}</h3>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex h-5 items-center rounded-full bg-secondary px-2 text-[11px] text-secondary-foreground">
                          {e.kind}
                        </span>
                        {st && (
                          <span className={cn("inline-flex h-5 items-center rounded-full px-2 text-[11px]", st.cls)}>
                            {st.label}
                          </span>
                        )}
                      </div>
                    </div>
                    <ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
                  </Link>
                </StaggerItem>
              );
            })}
          </Stagger>
        )}
      </section>
    </div>
  );
}
