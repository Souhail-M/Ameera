"use client";

import { Copy, ExternalLink, Pencil, Plus, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { StatusPill } from "@/components/motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { bySection, LIMITS, toMarkdown } from "@/lib/list";
import { SensitivitySelect } from "../../projects/sensitivity-select";
import { deleteList, removeItem, renameList, renameSection, updateItem, type ActionResult } from "../actions";
import { ListImporter } from "../list-importer";

export type CollectionItem = { source_id: string; section: string; title: string; note: string; url: string; status: string };

export function CollectionEditor({ id, name, items }: { id: string; name: string; items: CollectionItem[] }) {
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState<string | null>(null); // "name", "section:<name>" or a source id
  const [adding, setAdding] = useState(false);
  const [sensitivity, setSensitivity] = useState("private");
  const groups = bySection(items);
  const stop = () => setEditing(null);

  const run = (action: () => Promise<ActionResult>) =>
    start(async () => {
      const res = await action().catch(() => null);
      if (res?.ok) stop();
      else toast.error(res?.message ?? "Modification impossible.");
    });

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          {editing === "name" ? (
            <RenameForm label="Nom de la liste" value={name} max={LIMITS.name} required pending={pending} onCancel={stop} onSave={(v) => run(() => renameList(id, v))} />
          ) : (
            <div className="flex items-center gap-1">
              <h1 className="min-w-0 text-2xl font-semibold tracking-tight text-balance">{name}</h1>
              <IconButton label="Renommer la liste" onClick={() => setEditing("name")}><Pencil /></IconButton>
            </div>
          )}
          <p className="tabular mt-1 text-sm text-muted-foreground">{items.length} ressource{items.length > 1 ? "s" : ""}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
            {adding ? <X aria-hidden /> : <Plus aria-hidden />} {adding ? "Fermer" : "Ajouter"}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={!items.length}
            onClick={() =>
              navigator.clipboard.writeText(toMarkdown(name, items)).then(
                () => toast.success("Liste copiée en Markdown."),
                () => toast.error("Copie impossible."),
              )
            }
          >
            <Copy aria-hidden /> Copier en Markdown
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() => {
              if (window.confirm("Supprimer cette liste ? Les ressources restent dans ta base.")) start(() => deleteList(id));
            }}
          >
            <Trash2 aria-hidden /> Supprimer
          </Button>
        </div>
      </header>

      {adding && (
        <section aria-label="Ajouter à la liste" className="space-y-3 rounded-3xl bg-card p-5">
          <SensitivitySelect value={sensitivity} onChange={setSensitivity} />
          <ListImporter collectionId={id} sensitivity={sensitivity} onSaved={() => setAdding(false)} />
        </section>
      )}

      {items.length === 0 && <p className="text-sm text-muted-foreground">Liste vide. Ajoute des liens pour la remplir.</p>}

      <datalist id="sections">
        {groups.filter(([g]) => g).map(([g]) => <option key={g} value={g} />)}
      </datalist>

      {groups.map(([section, list]) => (
        <section key={section} aria-label={section || "Sans section"} className="space-y-2">
          {editing === `section:${section}` ? (
            <RenameForm label="Nom de la section" value={section} max={LIMITS.section} pending={pending} onCancel={stop} onSave={(v) => run(() => renameSection(id, section, v))} />
          ) : (
            <div className="flex items-center gap-1">
              <h2 className="text-lg font-semibold tracking-tight">{section || "Sans section"}</h2>
              <IconButton label={`Renommer la section ${section || "sans nom"}`} onClick={() => setEditing(`section:${section}`)}><Pencil /></IconButton>
            </div>
          )}
          <ul className="space-y-0.5 rounded-3xl bg-card p-2">
            {list.map((i) => (
              <li key={i.source_id} className="rounded-2xl px-3 py-3">
                {editing === i.source_id ? (
                  <ItemForm item={i} pending={pending} onCancel={stop} onSave={(v) => run(() => updateItem(id, i.source_id, v))} />
                ) : (
                  <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
                    <div className="min-w-0 flex-1 basis-60">
                      <Link href={`/inbox/${i.source_id}`} className="font-medium hover:underline">{i.title}</Link>
                      {i.note && <p className="text-sm text-pretty">{i.note}</p>}
                      {i.url && (
                        <a href={i.url} target="_blank" rel="noreferrer" className="mt-0.5 flex max-w-full items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
                          <span className="truncate">{i.url.replace(/^https?:\/\//, "")}</span>
                          <ExternalLink className="size-3 shrink-0" aria-hidden />
                        </a>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <StatusPill status={i.status} />
                      <IconButton label={`Modifier ${i.title}`} onClick={() => setEditing(i.source_id)}><Pencil /></IconButton>
                      <IconButton label={`Retirer ${i.title} de la liste`} disabled={pending} onClick={() => run(() => removeItem(id, i.source_id))}><X /></IconButton>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function IconButton({ label, children, ...props }: { label: string; children: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <Button type="button" variant="ghost" size="icon-sm" aria-label={label} title={label} {...props}>
      {children}
    </Button>
  );
}

function FormButtons({ pending, onCancel }: { pending: boolean; onCancel: () => void }) {
  return (
    <div className="flex gap-2">
      <Button type="submit" size="sm" disabled={pending}>Enregistrer</Button>
      <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Annuler</Button>
    </div>
  );
}

function RenameForm({ label, value, max, required, pending, onSave, onCancel }: {
  label: string;
  value: string;
  max: number;
  required?: boolean;
  pending: boolean;
  onSave: (v: string) => void;
  onCancel: () => void;
}) {
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(String(new FormData(e.currentTarget).get("value")));
      }}
    >
      <Input name="value" defaultValue={value} maxLength={max} required={required} aria-label={label} placeholder={label} autoFocus className="max-w-md bg-card" />
      <FormButtons pending={pending} onCancel={onCancel} />
    </form>
  );
}

function ItemForm({ item, pending, onSave, onCancel }: {
  item: CollectionItem;
  pending: boolean;
  onSave: (v: { title: string; note: string; section: string }) => void;
  onCancel: () => void;
}) {
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        onSave({ title: String(f.get("title")), note: String(f.get("note")), section: String(f.get("section")) });
      }}
    >
      <div className="grid gap-2 sm:grid-cols-2">
        <Input name="title" defaultValue={item.title} maxLength={LIMITS.title} required aria-label="Nom" placeholder="Nom" autoFocus />
        <Input name="section" defaultValue={item.section} maxLength={LIMITS.section} list="sections" aria-label="Section" placeholder="Section" />
      </div>
      <Input name="note" defaultValue={item.note} maxLength={LIMITS.note} aria-label="Description" placeholder="Description" />
      <FormButtons pending={pending} onCancel={onCancel} />
    </form>
  );
}
