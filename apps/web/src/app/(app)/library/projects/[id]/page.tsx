import { ArrowLeft, MessageCircle, Shield } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { db } from "@/lib/db";
import { UUID } from "@/lib/chat";
import { cn } from "@/lib/utils";
import { EntitiesList, ProjectForm, SourcesList } from "./project-editor";

export const dynamic = "force-dynamic";

type Row = { id: string; title: string; kind: string };

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  const [proj, sources, entities] = await Promise.all([
    db.query<{ id: string; name: string; description: string | null; sensitivity: string; status: string }>(
      "SELECT id, name, description, sensitivity, status FROM projects WHERE id = $1",
      [id],
    ),
    db.query<Row>(
      `SELECT s.id, coalesce(s.title, s.url, 'Sans titre') AS title, s.kind
         FROM project_sources ps JOIN sources s ON s.id = ps.source_id WHERE ps.project_id = $1 ORDER BY s.created_at DESC`,
      [id],
    ),
    db.query<Row>(
      `SELECT e.id, e.canonical_name AS title, e.kind
         FROM project_entities pe JOIN entities e ON e.id = pe.entity_id WHERE pe.project_id = $1 ORDER BY e.canonical_name`,
      [id],
    ),
  ]);
  const p = proj.rows[0];
  if (!p) notFound();
  const archived = p.status !== "active";

  return (
    <div className="space-y-6">
      <Link href="/library#projets" className="inline-flex items-center gap-1.5 rounded-full text-sm text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
        <ArrowLeft className="size-4" /> Library
      </Link>

      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-6 items-center gap-1 rounded-full bg-secondary px-2.5 text-xs text-secondary-foreground">
              <Shield className="size-3" aria-hidden /> {p.sensitivity}
            </span>
            {archived && <span className="inline-flex h-6 items-center rounded-full bg-secondary px-2.5 text-xs text-muted-foreground">archivé</span>}
          </div>
          <h1 className="text-balance text-2xl font-semibold tracking-tight">{p.name}</h1>
        </div>
        {!archived && (
          <Link href={`/chat?project=${p.id}`} className={cn(buttonVariants({ size: "lg" }), "shrink-0")}>
            <MessageCircle aria-hidden /> Discuter de ce projet
          </Link>
        )}
      </header>

      <ProjectForm id={p.id} name={p.name} description={p.description ?? ""} sensitivity={p.sensitivity} archived={archived} />

      <div className="grid gap-6 md:grid-cols-2 md:items-start">
        <SourcesList projectId={p.id} items={sources.rows} />
        <EntitiesList projectId={p.id} items={entities.rows} />
      </div>
    </div>
  );
}
