import {
  ArrowLeft,
  ClipboardList,
  Lock,
  Settings2,
  ShieldAlert,
  Tag,
  TriangleAlert,
} from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { db } from "@/lib/db";
import { CategoryEvaluations } from "./evaluations-client";
import {
  ELIGIBLE_SOURCES_SQL,
  SLUG_RE,
  collectAttributeNames,
  parseRevision,
} from "./criteria-helpers";
import type { AcceptedCandidate, EvaluationDTO } from "./types";

export const dynamic = "force-dynamic";

type CategoryRow = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  sensitivity: string;
};

type RevisionRow = {
  id: string;
  body_md: string;
  parsed: unknown;
  created_at: Date | string;
};

type EvaluationRow = {
  id: string;
  profile: string;
  criteria_revision_id: string;
  status: string;
  run_state: string | null;
  error: string | null;
  verdict: string;
  confidence: string | null;
  rationale: string | null;
  scores: unknown;
  contradictions: unknown;
  explanation_provider: string | null;
  model: string | null;
  candidate_entity_ids: string[] | null;
  verified_by_eval: boolean;
  created_at: Date | string;
  updated_at: Date | string | null;
};

const dateFmt = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" });
const numFmt = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 4 });

const iso = (value: Date | string | null | undefined, fallback = new Date(0).toISOString()): string => {
  if (!value) return fallback;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? fallback : d.toISOString();
};

const formatDate = (isoValue: string | null): string | null => {
  if (!isoValue) return null;
  const d = new Date(isoValue);
  return Number.isNaN(d.getTime()) ? null : dateFmt.format(d);
};

const plainJson = (value: unknown, fallback: unknown): unknown => {
  if (value === null || value === undefined) return fallback;
  try {
    return JSON.parse(JSON.stringify(value)) as unknown;
  } catch {
    return fallback;
  }
};

export default async function CategoryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (typeof slug !== "string" || !SLUG_RE.test(slug)) notFound();

  const catRes = await db.query<CategoryRow>(
    `SELECT id, name, slug, description, criteria_sensitivity::text AS sensitivity
       FROM categories
      WHERE slug = $1`,
    [slug],
  );
  const category = catRes.rows[0];
  if (!category) notFound();

  const [revRes, candidateRes, evalRes, eligibleRes, activeJobsRes] = await Promise.all([
    db.query<RevisionRow>(
      `SELECT id, body_md, parsed, created_at
         FROM criteria_revisions
        WHERE category_id = $1
        ORDER BY created_at DESC, id DESC
        LIMIT 2`,
      [category.id],
    ),
    db.query<AcceptedCandidate>(
      `WITH RECURSIVE chain AS (
         SELECT ce.entity_id AS root_id, e.id, e.merged_into_id, 0 AS depth, ARRAY[e.id] AS path
           FROM category_entities ce
           JOIN entities e ON e.id = ce.entity_id
          WHERE ce.category_id = $1
            AND ce.status = 'accepted'
            AND e.status <> 'rejected'
         UNION ALL
         SELECT ch.root_id, e.id, e.merged_into_id, ch.depth + 1, ch.path || e.id
           FROM chain ch
           JOIN entities e ON e.id = ch.merged_into_id
          WHERE ch.depth < 20
            AND NOT (e.id = ANY(ch.path))
       ), effective AS (
         SELECT DISTINCT ON (root_id) root_id, id AS entity_id
           FROM chain
          ORDER BY root_id, depth DESC
       )
       SELECT DISTINCT e.id, e.canonical_name AS name, e.slug, e.kind
         FROM effective eff
         JOIN entities e ON e.id = eff.entity_id
        WHERE e.status <> 'rejected' AND e.status <> 'merged'
        ORDER BY e.canonical_name`,
      [category.id],
    ),
    db.query<EvaluationRow>(
      `SELECT id, profile, criteria_revision_id, status, run_state, error, verdict, confidence, rationale,
              scores, contradictions, explanation_provider, model, candidate_entity_ids, verified_by_eval,
              created_at, updated_at
         FROM evaluations
        WHERE category_id = $1
        ORDER BY created_at DESC, id DESC`,
      [category.id],
    ),
    db.query<{ id: string }>(ELIGIBLE_SOURCES_SQL, [category.id]),
    db.query<{ count: number }>(
      `SELECT count(*)::int AS count
         FROM jobs
        WHERE type = 'reextract'
          AND status IN ('queued', 'running')
          AND payload->>'revision_id' = (
            SELECT id::text
              FROM criteria_revisions
             WHERE category_id = $1
             ORDER BY created_at DESC, id DESC
             LIMIT 1
          )`,
      [category.id],
    ),
  ]);

  const revisions = revRes.rows;
  const latestRow = revisions[0] ?? null;
  const previousRow = revisions[1] ?? null;

  const latestParse = latestRow ? parseRevision(latestRow) : null;
  const criteria = latestParse?.ok ? latestParse.parsed : null;
  const prose = latestParse?.ok ? latestParse.prose : "";
  const parseErrors = latestParse && !latestParse.ok ? latestParse.errors : [];
  const profiles = criteria ? Object.keys(criteria.profiles) : [];

  const latestAttrs = criteria ? collectAttributeNames(criteria) : [];
  const previousParse = previousRow ? parseRevision(previousRow) : null;
  const previousKeys = new Set(
    previousParse?.ok
      ? collectAttributeNames(previousParse.parsed).map((a) => a.toLowerCase())
      : [],
  );
  const newAttrs = latestAttrs.filter((a) => !previousKeys.has(a.toLowerCase()));

  const candidates = candidateRes.rows;
  const eligibleReextractCount = eligibleRes.rows.length;
  const activeReextractCount = Number(activeJobsRes.rows[0]?.count ?? 0);

  const latestEvaluationByProfile = new Map<string, EvaluationDTO>();
  for (const row of evalRes.rows) {
    if (latestEvaluationByProfile.has(row.profile)) continue;
    const runState = typeof row.run_state === "string" && row.run_state ? row.run_state : "done";
    const rawContradictions = plainJson(row.contradictions, []);
    latestEvaluationByProfile.set(row.profile, {
      id: row.id,
      profile: row.profile,
      criteria_revision_id: row.criteria_revision_id,
      status: row.status,
      run_state: runState,
      error: row.error ?? null,
      verdict: row.verdict,
      confidence: row.confidence ?? null,
      rationale: row.rationale ?? null,
      scores: plainJson(row.scores, {}),
      contradictions: rawContradictions ?? [],
      explanation_provider: row.explanation_provider ?? null,
      model: row.model ?? null,
      candidate_entity_ids: Array.isArray(row.candidate_entity_ids)
        ? row.candidate_entity_ids.filter((id): id is string => typeof id === "string")
        : [],
      verified_by_eval: Boolean(row.verified_by_eval),
      created_at: iso(row.created_at),
      updated_at: row.updated_at ? iso(row.updated_at) : null,
      stale:
        !latestRow ||
        row.criteria_revision_id !== latestRow.id ||
        row.status === "stale",
    });
  }
  const evaluations = Object.fromEntries(latestEvaluationByProfile) as Record<string, EvaluationDTO>;

  return (
    <div className="space-y-6">
      <Link
        href="/library"
        className="inline-flex items-center gap-1.5 rounded-full text-sm text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <ArrowLeft className="size-4" aria-hidden /> Library
      </Link>

      <header className="space-y-3">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {category.sensitivity === "public" ? (
                <span
                  role="note"
                  className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-950 dark:bg-amber-950/60 dark:text-amber-200"
                >
                  <ShieldAlert className="size-3.5 shrink-0" aria-hidden />
                  <span>public — peut être envoyé à Gemini</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-2.5 py-1 text-xs text-secondary-foreground">
                  <Lock className="size-3.5 shrink-0" aria-hidden />
                  <span>{category.sensitivity}</span>
                </span>
              )}
              <span className="truncate text-xs text-muted-foreground">{category.slug}</span>
            </div>
            <h1 className="text-balance text-2xl font-semibold tracking-tight sm:text-3xl">
              {category.name}
            </h1>
            {category.description && (
              <p className="max-w-3xl text-pretty text-muted-foreground">{category.description}</p>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button asChild variant="outline">
              <Link href="/settings">
                <Settings2 aria-hidden /> Modifier les critères
              </Link>
            </Button>
          </div>
        </div>
      </header>

      <section aria-labelledby="criteria-title" className="space-y-4 rounded-3xl bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 id="criteria-title" className="text-lg font-semibold tracking-tight">
            Critères
          </h2>
          {latestRow && (
            <span className="text-xs text-muted-foreground">
              Révision du{" "}
              <time dateTime={iso(latestRow.created_at)} className="tabular">
                {formatDate(iso(latestRow.created_at))}
              </time>
            </span>
          )}
        </div>

        {parseErrors.length > 0 && (
          <div
            role="alert"
            className="rounded-2xl border border-destructive/25 bg-destructive/10 p-4 text-sm text-destructive"
          >
            <div className="flex items-start gap-2">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              <div className="min-w-0">
                <p className="font-medium">Document de critères illisible</p>
                <ul className="mt-1.5 list-disc space-y-1 pl-5">
                  {parseErrors.map((err, i) => (
                    <li key={`${i}-${err}`} className="break-words">
                      {err}
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-destructive/90">
                  Corrige le document dans Réglages → Critères pour relancer les évaluations.
                </p>
              </div>
            </div>
          </div>
        )}

        {!latestRow && (
          <p className="rounded-2xl bg-background p-4 text-sm text-muted-foreground">
            Aucun document de critères pour cette catégorie pour l&apos;instant.
          </p>
        )}

        {criteria && (
          <>
            <p className="text-sm text-muted-foreground">
              Pénalité si valeur inconnue :{" "}
              <span className="font-medium text-foreground tabular">
                {numFmt.format(criteria.unknown_penalty)}
              </span>
            </p>

            <div className="grid gap-5 md:grid-cols-2">
              <section aria-label="Dimensions et attributs attendus">
                <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  Dimensions &amp; attributs
                </h3>
                <ul className="mt-2 space-y-2.5">
                  {Object.entries(criteria.dimensions).map(([name, dim]) => (
                    <li key={name}>
                      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                        <span className="font-mono text-[13px] font-medium break-all">{name}</span>
                        <span className="text-xs text-muted-foreground tabular">
                          poids {numFmt.format(dim.weight)}
                        </span>
                      </div>
                      <ul className="mt-1 flex flex-wrap gap-1">
                        {dim.attributes.map((attr) => (
                          <li
                            key={attr.name}
                            className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 font-mono text-[11px] text-secondary-foreground"
                          >
                            {attr.name}
                            <span className="font-sans text-muted-foreground">
                              {attr.direction === "lower" ? "↓ lower" : "↑ higher"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              </section>

              <section aria-label="Profils et contraintes">
                <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  Profils
                </h3>
                <ul className="mt-2 space-y-2">
                  {Object.entries(criteria.profiles).map(([name, weights]) => (
                    <li key={name}>
                      <span className="font-mono text-[13px] font-medium break-all">{name}</span>
                      <p className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                        {Object.entries(weights).map(([dim, weight]) => (
                          <span key={dim} className="tabular">
                            <span className="font-mono text-foreground/80">{dim}</span>{" "}
                            {numFmt.format(weight)}
                          </span>
                        ))}
                      </p>
                    </li>
                  ))}
                </ul>

                {criteria.hard_constraints.length > 0 && (
                  <div className="mt-4">
                    <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                      Contraintes dures
                    </h3>
                    <ul className="mt-1.5 space-y-1 text-xs">
                      {criteria.hard_constraints.map((hc, i) => (
                        <li key={`${hc.attribute}-${i}`} className="flex flex-wrap gap-x-1.5">
                          <span className="font-mono text-foreground/80">{hc.attribute}</span>
                          <span className="font-mono text-muted-foreground break-words">{hc.rule}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            </div>

            {prose.trim() !== "" && (
              <div className="rounded-2xl bg-background p-4">
                <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  Guide (prose)
                </h3>
                <p className="mt-2 whitespace-pre-wrap text-sm text-pretty text-muted-foreground">
                  {prose}
                </p>
              </div>
            )}
          </>
        )}

        <div className="border-t border-border/70 pt-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              Candidats acceptés
            </h3>
            <span className="tabular text-xs text-muted-foreground">{candidates.length}</span>
          </div>
          {candidates.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">
              Aucun candidat accepté pour cette catégorie.
            </p>
          ) : (
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {candidates.map((candidate) => (
                <li key={candidate.id}>
                  <Link
                    href={`/library/entities/${candidate.id}`}
                    className="inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-full bg-background px-2.5 py-1 text-xs font-medium transition-colors hover:bg-accent/60 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                  >
                    <Tag className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate">{candidate.name}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <CategoryEvaluations
        categoryId={category.id}
        profiles={profiles}
        evaluations={evaluations}
        hasCriteria={criteria !== null}
        hasPreviousRevision={previousRow !== null}
        newAttrs={newAttrs}
        eligibleReextractCount={eligibleReextractCount}
        activeReextractCount={activeReextractCount}
      />

      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <ClipboardList className="size-3.5 shrink-0" aria-hidden />
        Les scores sont déterministes ; l&apos;explication et les contradictions sont rédigées par le modèle.
      </p>
    </div>
  );
}
