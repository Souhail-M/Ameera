"use client";

import { Plus, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  addEntityToProject, addSourceToProject, archiveProject, removeEntityFromProject, removeSourceFromProject,
  searchEntities, searchSources, updateProject, type ActionResult, type Hit,
} from "../actions";
import { SENSITIVITY_HINT, SensitivitySelect } from "../sensitivity-select";

type Item = { id: string; title: string; kind: string };
const chip = "inline-flex h-5 items-center rounded-full bg-secondary px-2 text-[11px] text-secondary-foreground";

export function ProjectForm({ id, name: n0, description: d0, sensitivity: s0, archived }: { id: string; name: string; description: string; sensitivity: string; archived: boolean }) {
  const router = useRouter();
  const [name, setName] = useState(n0);
  const [description, setDescription] = useState(d0);
  const [sensitivity, setSensitivity] = useState(s0);
  const [pending, start] = useTransition();
  const dirty = name !== n0 || description !== d0 || sensitivity !== s0;

  return (
    <form
      className="space-y-3 rounded-3xl bg-card p-5"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await updateProject({ id, name, description, sensitivity }).catch(() => null);
          if (!res?.ok) { toast.error(res && !res.ok ? res.message : "Enregistrement impossible."); return; }
          toast.success("Projet enregistré.");
          router.refresh();
        });
      }}
    >
      <Input value={name} onChange={(e) => setName(e.target.value)} aria-label="Nom du projet" maxLength={120} required />
      <Textarea value={description} onChange={(e) => setDescription(e.target.value)} aria-label="Description" placeholder="Description" maxLength={2000} />
      <div className="flex flex-wrap items-center gap-3">
        <SensitivitySelect value={sensitivity} onChange={setSensitivity} />
        <p className="text-xs text-muted-foreground">{SENSITIVITY_HINT}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending || !dirty || !name.trim()}>Enregistrer</Button>
        {!archived && (
          <Button
            type="button"
            variant="destructive"
            disabled={pending}
            onClick={() => {
              if (!window.confirm("Archiver ce projet ? Il disparaît de la liste et du chat.")) return;
              start(async () => {
                const res = await archiveProject(id).catch(() => null);
                if (!res?.ok) { toast.error(res && !res.ok ? res.message : "Archivage impossible."); return; }
                toast.success("Projet archivé.");
                router.push("/library");
              });
            }}
          >
            Archiver
          </Button>
        )}
      </div>
    </form>
  );
}

function LinkedList({
  projectId, title, items, hrefBase, remove, search, add, emptyText, addLabel,
}: {
  projectId: string;
  title: string;
  items: Item[];
  hrefBase: string;
  remove: (projectId: string, id: string) => Promise<ActionResult>;
  search: (q: string, projectId: string) => Promise<Hit[]>;
  add: (projectId: string, id: string) => Promise<ActionResult>;
  emptyText: string;
  addLabel: string;
}) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  // Debounced picker search. Results are cleared by the same timer, so no synchronous setState here.
  useEffect(() => {
    let live = true;
    const t = setTimeout(async () => {
      const found = q.trim() ? await search(q, projectId).catch(() => []) : [];
      if (live) setHits(found);
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q, projectId, search, items.length]);

  const act = async (id: string, fn: typeof add) => {
    setBusy(id);
    try {
      const res = await fn(projectId, id);
      if (!res.ok) toast.error(res.message);
      else router.refresh();
    } catch {
      toast.error("Action impossible.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="space-y-3 rounded-3xl bg-card p-5" aria-label={title}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-muted-foreground">{title}</h2>
        <span className="tabular text-xs text-muted-foreground">{items.length}</span>
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <ul className="space-y-1.5">
          {items.map((it) => (
            <li key={it.id} className="flex items-center gap-2 rounded-2xl border border-border/70 bg-background/60 py-1.5 pr-1.5 pl-3">
              <Link href={`${hrefBase}/${it.id}`} className="min-w-0 flex-1 truncate rounded-sm text-sm underline-offset-4 hover:text-brand hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
                {it.title}
              </Link>
              <span className={chip}>{it.kind}</span>
              <Button variant="ghost" size="icon-sm" disabled={busy === it.id} aria-label={`Retirer ${it.title}`} onClick={() => void act(it.id, remove)}>
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="space-y-1.5">
        <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={addLabel} aria-label={addLabel} />
        {q.trim() && (
          <ul className="space-y-1">
            {hits.length === 0 && <li className="px-1 text-xs text-muted-foreground">Aucun résultat.</li>}
            {hits.map((h) => (
              <li key={h.id} className="flex items-center gap-2 rounded-xl px-1 py-1 text-sm">
                <span className="min-w-0 flex-1 truncate">{h.title}</span>
                <span className={chip}>{h.kind}</span>
                <Button variant="secondary" size="sm" disabled={busy === h.id} onClick={() => void act(h.id, add)}>
                  <Plus aria-hidden /> Ajouter
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

export function SourcesList({ projectId, items }: { projectId: string; items: Item[] }) {
  return (
    <LinkedList
      projectId={projectId} title="Sources" items={items} hrefBase="/inbox"
      remove={removeSourceFromProject} search={searchSources} add={addSourceToProject}
      emptyText="Aucune source liée." addLabel="Ajouter une source (titre)…"
    />
  );
}

export function EntitiesList({ projectId, items }: { projectId: string; items: Item[] }) {
  return (
    <LinkedList
      projectId={projectId} title="Entités" items={items} hrefBase="/library/entities"
      remove={removeEntityFromProject} search={searchEntities} add={addEntityToProject}
      emptyText="Aucune entité liée." addLabel="Ajouter une entité (nom)…"
    />
  );
}
