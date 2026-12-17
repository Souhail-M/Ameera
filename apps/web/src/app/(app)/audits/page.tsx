import { ArrowRight, ClipboardCheck } from "lucide-react";
import Link from "next/link";
import { EmptyState, Stagger, StaggerItem } from "@/components/motion";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

type Run = {
  id: string;
  label: string;
  model: string;
  status: string;
  created_at: Date;
  sessions: number;
  advice: number;
  projects: string[];
};

const STATUS: Record<string, string> = { running: "en cours", done: "terminé", error: "interrompu" };

export default async function AuditsPage() {
  const { rows } = await db.query<Run>(
    `SELECT r.id, r.label, r.model, r.status, r.created_at,
            count(s.id)::int AS sessions,
            coalesce(sum(jsonb_array_length(s.advice)), 0)::int AS advice,
            coalesce(array_agg(DISTINCT s.project) FILTER (WHERE s.project IS NOT NULL), '{}') AS projects
       FROM audit_runs r LEFT JOIN audit_sessions s ON s.run_id = r.id
      GROUP BY r.id ORDER BY r.created_at DESC`,
  );

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Audits</h1>
        <p className="mt-1 max-w-2xl text-pretty text-muted-foreground">
          Tes sessions d&apos;agents de code relues par le modèle local, avec des conseils tirés uniquement de ta base. Ces données
          restent privées : ni recherche, ni chat, ni API agent.
        </p>
      </header>
      {rows.length === 0 ? (
        <EmptyState
          icon={<ClipboardCheck className="size-6" />}
          title="Aucun audit pour l'instant"
          hint="Lance tools/session-audit (digest.py sur ton PC, puis analyse.py dans le worker) : les résultats apparaissent ici."
        />
      ) : (
        <Stagger className="grid gap-3 sm:grid-cols-2">
          {rows.map((r) => (
            <StaggerItem key={r.id}>
              <Link
                href={`/audits/${r.id}`}
                className="group flex h-full flex-col gap-2 rounded-3xl bg-card p-5 transition-colors hover:bg-accent/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <div className="flex items-start justify-between gap-3">
                  <h2 className="min-w-0 text-base font-semibold tracking-tight text-pretty">{r.label}</h2>
                  <ArrowRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
                </div>
                <p className="text-sm text-muted-foreground">
                  {r.created_at.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })} · {STATUS[r.status] ?? r.status}
                </p>
                <p className="tabular mt-auto pt-2 text-xs text-muted-foreground">
                  {r.sessions} session{r.sessions > 1 ? "s" : ""} · {r.advice} conseil{r.advice > 1 ? "s" : ""} · {r.projects.join(", ")}
                </p>
              </Link>
            </StaggerItem>
          ))}
        </Stagger>
      )}
    </div>
  );
}
