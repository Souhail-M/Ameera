import type { ParsedCriteria } from "@/lib/criteria";
import { db } from "@/lib/db";
import { CriteriaEditor, type CriteriaCategory, type CriteriaRevision } from "./criteria-editor";

export const dynamic = "force-dynamic";

type LatestRow = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  criteria_sensitivity: string;
  revision_id: string;
  body_md: string;
  parsed: ParsedCriteria | null;
  revision_created_at: Date | string;
};

type RevisionRow = {
  id: string;
  category_id: string;
  body_md: string;
  created_at: Date | string;
};

const iso = (value: Date | string) => new Date(value).toISOString();

export default async function SettingsPage() {
  const [{ rows: latestRows }, { rows: revisionRows }] = await Promise.all([
    db.query<LatestRow>(
      `SELECT c.id, c.slug, c.name, c.description, c.criteria_sensitivity,
              r.id AS revision_id, r.body_md, r.parsed, r.created_at AS revision_created_at
         FROM categories c
         JOIN LATERAL (
           SELECT id, body_md, parsed, created_at
             FROM criteria_revisions
            WHERE category_id = c.id
            ORDER BY created_at DESC, id DESC
            LIMIT 1
         ) r ON true
        ORDER BY c.name`,
    ),
    db.query<RevisionRow>(
      `SELECT id, category_id, body_md, created_at
         FROM criteria_revisions
        ORDER BY category_id, created_at DESC, id DESC`,
    ),
  ]);

  const revisionsByCategory = new Map<string, { id: string; body: string; createdAt: string }[]>();
  for (const r of revisionRows) {
    const list = revisionsByCategory.get(r.category_id) ?? [];
    list.push({ id: r.id, body: r.body_md, createdAt: iso(r.created_at) });
    revisionsByCategory.set(r.category_id, list);
  }

  const categories: CriteriaCategory[] = latestRows.map((r) => {
    const rawRevisions = revisionsByCategory.get(r.id) ?? [
      { id: r.revision_id, body: r.body_md, createdAt: iso(r.revision_created_at) },
    ];
    const total = rawRevisions.length;
    const revisions: CriteriaRevision[] = rawRevisions.map((rev, index) => ({
      ...rev,
      number: total - index,
    }));
    const latest: CriteriaRevision = revisions[0] ?? {
      id: r.revision_id,
      body: r.body_md,
      createdAt: iso(r.revision_created_at),
      number: 1,
    };
    return {
      id: r.id,
      slug: r.slug,
      name: r.name,
      description: r.description,
      sensitivity: r.criteria_sensitivity,
      parsed: r.parsed,
      latest,
      revisions,
    };
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Réglages · Critères</h1>
        <p className="mt-1 max-w-2xl text-pretty text-muted-foreground">
          Un document par catégorie : le YAML calcule le score, la prose guide le modèle. Chaque
          enregistrement crée une révision immuable et marque les évaluations existantes comme à revoir.
        </p>
      </div>
      <CriteriaEditor categories={categories} />
    </div>
  );
}
