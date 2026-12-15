"use client";

import { FolderKanban, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { addSourceToProject, removeSourceFromProject } from "@/app/(app)/library/projects/actions";

type P = { id: string; name: string };

export function ProjectControl({ sourceId, projects, memberOf }: { sourceId: string; projects: P[]; memberOf: string[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const current = projects.filter((p) => memberOf.includes(p.id));
  const available = projects.filter((p) => !memberOf.includes(p.id));

  const run = async (fn: typeof addSourceToProject, projectId: string) => {
    setBusy(true);
    try {
      const res = await fn(projectId, sourceId);
      if (!res.ok) toast.error(res.message);
      else router.refresh();
    } catch {
      toast.error("Action impossible.");
    } finally {
      setBusy(false);
    }
  };

  if (projects.length === 0 && current.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <FolderKanban className="size-4 text-muted-foreground" aria-hidden />
      <span className="text-muted-foreground">Projet</span>
      {current.map((p) => (
        <span key={p.id} className="inline-flex h-6 items-center gap-1 rounded-full bg-brand-soft pr-1 pl-2.5 text-xs text-accent-foreground">
          <Link href={`/library/projects/${p.id}`} className="underline-offset-4 hover:underline">{p.name}</Link>
          <button type="button" disabled={busy} aria-label={`Retirer du projet ${p.name}`} onClick={() => void run(removeSourceFromProject, p.id)} className="grid size-4 place-items-center rounded-full hover:bg-black/10">
            <X className="size-3" />
          </button>
        </span>
      ))}
      {available.length > 0 && (
        <select
          value=""
          disabled={busy}
          aria-label="Ajouter à un projet"
          onChange={(e) => e.target.value && void run(addSourceToProject, e.target.value)}
          className="h-7 rounded-full border border-border bg-background px-2.5 text-xs focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <option value="">{current.length ? "Ajouter…" : "Aucun"}</option>
          {available.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      )}
    </div>
  );
}
