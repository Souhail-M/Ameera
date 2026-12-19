import { ArrowRight, BookOpen, Boxes, ClipboardList, FileText, FolderKanban, Layers, ListChecks, Shield, Tag } from "lucide-react";
import Link from "next/link";
import { EmptyState, Stagger, StaggerItem } from "@/components/motion";
import { parseCriteriaDocument } from "@/lib/criteria";
import { db } from "@/lib/db";
import { cn } from "@/lib/utils";
import { NewProject } from "./projects/new-project";
import { SearchBox } from "./search-box";

export const dynamic = "force-dynamic";

type ThemeCard = {
  id: string;
  name: string;
  slug: string;
  summary: string | null;
  source_count: number;
  entity_count: number;
};

type ListCard = { id: string; name: string; item_count: number; sections: string[] };

type ProjectCard = {
  id: string;
  name: string;
  description: string | null;
  sensitivity: string;
  source_count: number;
  entity_count: number;
};

type CategoryCardRow = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  sensitivity: string;
  latest_body_md: string | null;
  candidate_count: number;
};

type CategoryCard = CategoryCardRow & { profile_count: number };

type EntityCategory = { id: string; name: string; slug: string; status: string };

type EntityCard = {
  id: string;
  name: string;
  slug: string;
  kind: string;
  status: string;
  description: string | null;
  claim_count: number;
  categories: EntityCategory[];
};

const ENTITY_STATUS: Record<string, { label: string; cls: string }> = {
  proposed: { label: "proposée", cls: "bg-amber-100 text-amber-950" },
  accepted: { label: "acceptée", cls: "bg-brand-soft text-accent-foreground" },
  merged: { label: "fusionnée", cls: "bg-secondary text-muted-foreground" },
  rejected: { label: "rejetée", cls: "bg-secondary text-muted-foreground" },
};

export default async function LibraryPage() {
  const [themes, entities, projects, categories, lists] = await Promise.all([
    db.query<ThemeCard>(
      `SELECT t.id, t.name, t.slug, t.summary,
              (SELECT count(*)::int FROM theme_sources ts WHERE ts.theme_id = t.id) AS source_count,
              (SELECT count(*)::int FROM theme_entities te JOIN entities e ON e.id = te.entity_id
                WHERE te.theme_id = t.id AND e.status <> 'rejected') AS entity_count
         FROM themes t
        WHERE EXISTS (SELECT 1 FROM theme_sources ts WHERE ts.theme_id = t.id)
        ORDER BY t.name`,
    ),
    db.query<EntityCard>(
      `WITH RECURSIVE members AS (
         SELECT id AS root_id, id AS member_id, 0 AS depth, ARRAY[id] AS path
           FROM entities
          WHERE status IN ('proposed', 'accepted')
         UNION ALL
         SELECT m.root_id, e.id, m.depth + 1, m.path || e.id
           FROM members m
           JOIN entities e ON e.merged_into_id = m.member_id
          WHERE m.depth < 20 AND NOT (e.id = ANY(m.path))
       ), claim_counts AS (
         SELECT m.root_id, count(c.id)::int AS claim_count
           FROM members m
           LEFT JOIN claims c ON c.entity_id = m.member_id AND c.status <> 'rejected'
          GROUP BY m.root_id
       )
       SELECT e.id, e.canonical_name AS name, e.slug, e.kind, e.status, e.description,
              coalesce(cc.claim_count, 0) AS claim_count,
              COALESCE((
                SELECT json_agg(json_build_object('id', c.id, 'name', c.name, 'slug', c.slug, 'status', ce.status)
                                ORDER BY CASE ce.status WHEN 'accepted' THEN 0 ELSE 1 END, c.name)
                  FROM category_entities ce
                  JOIN categories c ON c.id = ce.category_id
                 WHERE ce.entity_id = e.id AND ce.status <> 'rejected'
              ), '[]'::json) AS categories
         FROM entities e
         LEFT JOIN claim_counts cc ON cc.root_id = e.id
        WHERE e.status IN ('proposed', 'accepted')
        ORDER BY CASE e.status WHEN 'accepted' THEN 0 ELSE 1 END, e.canonical_name`,
    ),
    db.query<ProjectCard>(
      `SELECT p.id, p.name, p.description, p.sensitivity::text AS sensitivity,
              (SELECT count(*)::int FROM project_sources ps WHERE ps.project_id = p.id) AS source_count,
              (SELECT count(*)::int FROM project_entities pe WHERE pe.project_id = p.id) AS entity_count
         FROM projects p
        WHERE p.status = 'active'
        ORDER BY p.name`,
    ),
    db.query<CategoryCardRow>(
      `SELECT c.id, c.name, c.slug, c.description,
              c.criteria_sensitivity::text AS sensitivity,
              r.body_md AS latest_body_md,
              COALESCE((
                SELECT count(DISTINCT coalesce(e.merged_into_id, e.id))::int
                  FROM category_entities ce
                  JOIN entities e ON e.id = ce.entity_id
                 WHERE ce.category_id = c.id
                   AND ce.status = 'accepted'
                   AND e.status <> 'rejected'
              ), 0) AS candidate_count
         FROM categories c
         LEFT JOIN LATERAL (
           SELECT body_md
             FROM criteria_revisions
            WHERE category_id = c.id
            ORDER BY created_at DESC, id DESC
            LIMIT 1
         ) r ON true
        ORDER BY c.name`,
    ),
    db.query<ListCard>(
      `SELECT c.id, c.name, count(ci.source_id)::int AS item_count,
              coalesce(array_agg(DISTINCT ci.section) FILTER (WHERE ci.section <> ''), '{}') AS sections
         FROM collections c LEFT JOIN collection_items ci ON ci.collection_id = c.id
        GROUP BY c.id ORDER BY c.updated_at DESC`,
    ),
  ]);

  const themeRows = themes.rows;
  const entityRows = entities.rows;
  const projectRows = projects.rows;
  const categoryRows: CategoryCard[] = categories.rows.map((c) => {
    let profileCount = 0;
    if (c.latest_body_md) {
      const parsed = parseCriteriaDocument(c.latest_body_md);
      if (parsed.ok) profileCount = Object.keys(parsed.parsed.profiles).length;
    }
    return { ...c, profile_count: profileCount };
  });
  const totalClaims = entityRows.reduce((sum, e) => sum + e.claim_count, 0);

  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">Library</h1>
          <p className="mt-1 max-w-2xl text-pretty text-muted-foreground">
            Fiches entités et thèmes construits à partir de tes sources acceptées. Valide les catégories proposées par le modèle.
          </p>
        </div>
        <dl className="grid w-full shrink-0 grid-cols-3 gap-2 sm:w-auto sm:min-w-80">
          <div className="rounded-2xl bg-card px-4 py-3">
            <dt className="text-xs text-muted-foreground">Thèmes</dt>
            <dd className="tabular mt-0.5 text-xl font-semibold">{themeRows.length}</dd>
          </div>
          <div className="rounded-2xl bg-card px-4 py-3">
            <dt className="text-xs text-muted-foreground">Entités</dt>
            <dd className="tabular mt-0.5 text-xl font-semibold">{entityRows.length}</dd>
          </div>
          <div className="rounded-2xl bg-card px-4 py-3">
            <dt className="text-xs text-muted-foreground">Affirmations</dt>
            <dd className="tabular mt-0.5 text-xl font-semibold">{totalClaims}</dd>
          </div>
        </dl>
      </header>

      <SearchBox />

      <nav aria-label="Sections de la Library" className="flex flex-wrap gap-2 text-sm">
        <a
          href="#listes"
          className="inline-flex h-8 items-center gap-1.5 rounded-full bg-card px-3 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <ListChecks className="size-3.5" aria-hidden /> Listes <span className="tabular text-xs">{lists.rows.length}</span>
        </a>
        <a
          href="#themes"
          className="inline-flex h-8 items-center gap-1.5 rounded-full bg-card px-3 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <Layers className="size-3.5" aria-hidden /> Thèmes <span className="tabular text-xs">{themeRows.length}</span>
        </a>
        <a
          href="#categories"
          className="inline-flex h-8 items-center gap-1.5 rounded-full bg-card px-3 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <ClipboardList className="size-3.5" aria-hidden /> Catégories <span className="tabular text-xs">{categoryRows.length}</span>
        </a>
        <a
          href="#entites"
          className="inline-flex h-8 items-center gap-1.5 rounded-full bg-card px-3 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <Boxes className="size-3.5" aria-hidden /> Entités <span className="tabular text-xs">{entityRows.length}</span>
        </a>
        <a
          href="#projets"
          className="inline-flex h-8 items-center gap-1.5 rounded-full bg-card px-3 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <FolderKanban className="size-3.5" aria-hidden /> Projets <span className="tabular text-xs">{projectRows.length}</span>
        </a>
      </nav>

      <section id="listes" aria-labelledby="lists-title" className="scroll-mt-20 space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="lists-title" className="text-lg font-semibold tracking-tight">Listes</h2>
          <span className="tabular text-sm text-muted-foreground">
            {lists.rows.length} liste{lists.rows.length > 1 ? "s" : ""}
          </span>
        </div>
        {lists.rows.length === 0 ? (
          <EmptyState
            icon={<ListChecks className="size-6" />}
            title="Aucune liste pour l'instant"
            hint="Colle un post ou une liste de liens dans l'Inbox : chaque ressource est rangée par section."
          />
        ) : (
          <Stagger className="grid gap-3 sm:grid-cols-2">
            {lists.rows.map((l) => (
              <StaggerItem key={l.id}>
                <Link
                  href={`/library/collections/${l.id}`}
                  className="group flex h-full flex-col gap-2 rounded-3xl bg-card p-5 transition-colors hover:bg-accent/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="min-w-0 text-base font-semibold tracking-tight text-pretty">{l.name}</h3>
                    <ArrowRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
                  </div>
                  {l.sections.length > 0 && <p className="line-clamp-2 text-sm text-muted-foreground">{l.sections.join(" · ")}</p>}
                  <span className="tabular mt-auto inline-flex items-center gap-1.5 pt-2 text-xs text-muted-foreground">
                    <FileText className="size-3.5" aria-hidden /> {l.item_count} ressource{l.item_count > 1 ? "s" : ""}
                  </span>
                </Link>
              </StaggerItem>
            ))}
          </Stagger>
        )}
      </section>

      <section id="themes" aria-labelledby="themes-title" className="scroll-mt-20 space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="themes-title" className="text-lg font-semibold tracking-tight">Thèmes</h2>
          <span className="tabular text-sm text-muted-foreground">
            {themeRows.length} thème{themeRows.length > 1 ? "s" : ""}
          </span>
        </div>
        {themeRows.length === 0 ? (
          <EmptyState
            icon={<Layers className="size-6" />}
            title="Aucun thème pour l'instant"
            hint="Les thèmes se remplissent à partir des sources acceptées : sujets récurrents, résumé et entités liées."
          />
        ) : (
          <Stagger className="grid gap-3 sm:grid-cols-2">
            {themeRows.map((t) => (
              <StaggerItem key={t.id}>
                <Link
                  href={`/library/themes/${t.id}`}
                  className="group flex h-full flex-col gap-2 rounded-3xl bg-card p-5 transition-colors hover:bg-accent/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="min-w-0 text-base font-semibold tracking-tight text-pretty">{t.name}</h3>
                    <ArrowRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
                  </div>
                  {t.summary ? (
                    <p className="line-clamp-3 text-sm text-muted-foreground">{t.summary}</p>
                  ) : (
                    <p className="text-sm text-muted-foreground italic">Pas de résumé.</p>
                  )}
                  <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 pt-2 text-xs text-muted-foreground">
                    <span className="tabular inline-flex items-center gap-1.5">
                      <FileText className="size-3.5" aria-hidden /> {t.source_count} source{t.source_count > 1 ? "s" : ""}
                    </span>
                    <span className="tabular inline-flex items-center gap-1.5">
                      <Boxes className="size-3.5" aria-hidden /> {t.entity_count} entité{t.entity_count > 1 ? "s" : ""}
                    </span>
                  </div>
                </Link>
              </StaggerItem>
            ))}
          </Stagger>
        )}
      </section>

      <section id="categories" aria-labelledby="categories-title" className="scroll-mt-20 space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="categories-title" className="text-lg font-semibold tracking-tight">Catégories</h2>
          <span className="tabular text-sm text-muted-foreground">
            {categoryRows.length} catégorie{categoryRows.length > 1 ? "s" : ""}
          </span>
        </div>
        {categoryRows.length === 0 ? (
          <EmptyState
            icon={<ClipboardList className="size-6" />}
            title="Aucune catégorie pour l'instant"
            hint="Les catégories de critères et leurs profils se configurent dans Réglages → Critères."
          />
        ) : (
          <Stagger className="grid gap-3 sm:grid-cols-2">
            {categoryRows.map((c) => (
              <StaggerItem key={c.id}>
                <Link
                  href={`/library/categories/${c.slug}`}
                  className="group flex h-full flex-col gap-2 rounded-3xl bg-card p-5 transition-colors hover:bg-accent/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="min-w-0 text-base font-semibold tracking-tight text-pretty">{c.name}</h3>
                    <ArrowRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
                  </div>
                  {c.description ? (
                    <p className="line-clamp-3 text-sm text-muted-foreground">{c.description}</p>
                  ) : (
                    <p className="text-sm text-muted-foreground italic">Pas de description.</p>
                  )}
                  <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 pt-2 text-xs text-muted-foreground">
                    <span className="tabular inline-flex items-center gap-1.5">
                      <Tag className="size-3.5" aria-hidden /> {c.candidate_count} candidat{c.candidate_count > 1 ? "s" : ""} accepté{c.candidate_count > 1 ? "s" : ""}
                    </span>
                    <span className="tabular inline-flex items-center gap-1.5">
                      <Layers className="size-3.5" aria-hidden /> {c.profile_count} profil{c.profile_count > 1 ? "s" : ""}
                    </span>
                  </div>
                </Link>
              </StaggerItem>
            ))}
          </Stagger>
        )}
      </section>

      <section id="entites" aria-labelledby="entities-title" className="scroll-mt-20 space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="entities-title" className="text-lg font-semibold tracking-tight">Entités</h2>
          <span className="tabular text-sm text-muted-foreground">
            {entityRows.length} entité{entityRows.length > 1 ? "s" : ""}
          </span>
        </div>
        {entityRows.length === 0 ? (
          <EmptyState
            icon={<Boxes className="size-6" />}
            title="Aucune entité pour l'instant"
            hint="Les entités et leurs affirmations apparaissent après l'analyse et l'acceptation des sources."
          />
        ) : (
          <Stagger className="grid gap-3 sm:grid-cols-2">
            {entityRows.map((e) => {
              const st = ENTITY_STATUS[e.status];
              const cats = Array.isArray(e.categories) ? e.categories : [];
              return (
                <StaggerItem key={e.id}>
                  <Link
                    href={`/library/entities/${e.id}`}
                    className="group flex h-full flex-col gap-2 rounded-3xl bg-card p-5 transition-colors hover:bg-accent/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <h3 className="truncate text-base font-semibold tracking-tight">{e.name}</h3>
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
                      <ArrowRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
                    </div>
                    {e.description ? (
                      <p className="line-clamp-2 text-sm text-muted-foreground">{e.description}</p>
                    ) : (
                      <p className="line-clamp-2 text-sm text-muted-foreground italic">Pas de description.</p>
                    )}
                    {cats.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {cats.map((c) => (
                          <span
                            key={c.id}
                            className={cn(
                              "inline-flex h-6 items-center gap-1 rounded-full px-2 text-xs",
                              c.status === "accepted"
                                ? "bg-brand-soft text-accent-foreground"
                                : "bg-secondary text-secondary-foreground",
                            )}
                          >
                            {c.status === "proposed" && <span className="size-1.5 rounded-full bg-amber-500" aria-hidden />}
                            {c.name}
                            <span className="sr-only">{c.status === "accepted" ? " (acceptée)" : " (proposée)"}</span>
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="mt-auto flex items-center gap-1.5 pt-2 text-xs text-muted-foreground">
                      <BookOpen className="size-3.5" aria-hidden />
                      <span className="tabular">
                        {e.claim_count} affirmation{e.claim_count > 1 ? "s" : ""}
                      </span>
                    </div>
                  </Link>
                </StaggerItem>
              );
            })}
          </Stagger>
        )}
      </section>

      <section id="projets" aria-labelledby="projects-title" className="scroll-mt-20 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="projects-title" className="text-lg font-semibold tracking-tight">Projets</h2>
          <NewProject />
        </div>
        {projectRows.length === 0 ? (
          <EmptyState
            icon={<FolderKanban className="size-6" />}
            title="Aucun projet pour l'instant"
            hint="Un projet regroupe des sources et des entités pour discuter d'un sujet précis dans le chat."
          />
        ) : (
          <Stagger className="grid gap-3 sm:grid-cols-2">
            {projectRows.map((p) => (
              <StaggerItem key={p.id}>
                <Link
                  href={`/library/projects/${p.id}`}
                  className="group flex h-full flex-col gap-2 rounded-3xl bg-card p-5 transition-colors hover:bg-accent/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="min-w-0 text-base font-semibold tracking-tight text-pretty">{p.name}</h3>
                    <ArrowRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
                  </div>
                  {p.description ? (
                    <p className="line-clamp-2 text-sm text-muted-foreground">{p.description}</p>
                  ) : (
                    <p className="text-sm text-muted-foreground italic">Pas de description.</p>
                  )}
                  <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 pt-2 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5"><Shield className="size-3.5" aria-hidden /> {p.sensitivity}</span>
                    <span className="tabular inline-flex items-center gap-1.5">
                      <FileText className="size-3.5" aria-hidden /> {p.source_count} source{p.source_count > 1 ? "s" : ""}
                    </span>
                    <span className="tabular inline-flex items-center gap-1.5">
                      <Boxes className="size-3.5" aria-hidden /> {p.entity_count} entité{p.entity_count > 1 ? "s" : ""}
                    </span>
                  </div>
                </Link>
              </StaggerItem>
            ))}
          </Stagger>
        )}
      </section>
    </div>
  );
}
