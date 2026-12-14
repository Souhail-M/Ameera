import { db } from "@/lib/db";
import { Stagger, StaggerItem } from "@/components/motion";

export const dynamic = "force-dynamic";

// Lot 1: read-only view of the seeded criteria (Q31). Editor, validation and revisions land in S5 (Q20/Q24).
export default async function SettingsPage() {
  const { rows } = await db.query<{ slug: string; name: string; criteria_sensitivity: string; body_md: string }>(
    `SELECT c.slug, c.name, c.criteria_sensitivity, r.body_md
       FROM categories c
       JOIN LATERAL (SELECT body_md FROM criteria_revisions WHERE category_id = c.id ORDER BY created_at DESC LIMIT 1) r ON true
      ORDER BY c.name`,
  );
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Réglages · Critères</h1>
        <p className="mt-1 max-w-2xl text-pretty text-muted-foreground">
          Un document par catégorie : le YAML calcule le score, la prose guide le modèle. Édition en S5.
        </p>
      </div>
      <Stagger className="space-y-4">
        {rows.map((r) => (
          <StaggerItem key={r.slug} className="rounded-3xl bg-card p-5">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold tracking-tight">{r.name}</h2>
              <span className="text-sm text-muted-foreground">
                {r.criteria_sensitivity === "public" ? "public · peut être envoyé à Gemini" : r.criteria_sensitivity}
              </span>
            </div>
            <pre className="max-h-[28rem] overflow-y-auto whitespace-pre-wrap break-words rounded-2xl bg-background p-4 font-mono text-[13px] leading-relaxed text-foreground/90">{r.body_md}</pre>
          </StaggerItem>
        ))}
      </Stagger>
    </div>
  );
}
