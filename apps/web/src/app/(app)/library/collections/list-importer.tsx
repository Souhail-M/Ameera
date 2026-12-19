"use client";

import { ListPlus, LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { bySection, LIMITS, LIST_MAX, parseList, type ListItem } from "@/lib/list";
import { saveList } from "./actions";

type Row = ListItem & { keep: boolean };
const parse = (text: string) => {
  const { items, dropped } = parseList(text);
  return { text, dropped, rows: items.map((i): Row => ({ ...i, keep: true })) };
};
const defaultName = () => `Liste du ${new Date().toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}`;
const s = (n: number) => (n > 1 ? "s" : "");

/** Paste a raw list, check what was understood, save. With `collectionId` the links join that list. */
export function ListImporter({ sensitivity, collectionId, initialText = "", onSaved }: {
  sensitivity: string;
  collectionId?: string;
  initialText?: string;
  onSaved?: () => void;
}) {
  const router = useRouter();
  const [{ text, rows, dropped }, setParsed] = useState(() => parse(initialText));
  const [name, setName] = useState(defaultName);
  const [pending, start] = useTransition();
  const kept = rows.filter((r) => r.keep);
  const groups = bySection(rows);
  const sections = groups.filter(([g]) => g).length;

  const edit = (url: string, patch: Partial<Row>) =>
    setParsed((p) => ({ ...p, rows: p.rows.map((r) => (r.url === url ? { ...r, ...patch } : r)) }));

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const items = kept.map(({ url, title, note, section }) => ({ url, title, note, section }));
          const res = await saveList({ collectionId, name, sensitivity, raw: text.slice(0, LIMITS.raw), items }).catch(() => null);
          if (!res?.ok) {
            toast.error(res?.message ?? "Enregistrement impossible.");
            return;
          }
          toast.success(res.message);
          if (collectionId) onSaved?.();
          else router.push(`/library/collections/${res.id}`);
        });
      }}
    >
      <Textarea
        value={text}
        onChange={(e) => setParsed(parse(e.target.value))}
        rows={rows.length ? 3 : 6}
        aria-label="Texte à découper"
        autoFocus
        className={rows.length ? "max-h-32 rounded-xl text-sm" : "max-h-60 rounded-xl text-sm"}
        placeholder="Colle un post, une liste, du Markdown ou un export de favoris. Chaque lien est repris avec son nom, sa description et sa section."
      />

      {text.trim() && !rows.length && <p className="text-sm text-muted-foreground">Aucun lien trouvé dans ce texte.</p>}

      {rows.length > 0 && (
        <>
          <p className="tabular text-sm text-muted-foreground" role="status">
            {kept.length} lien{s(kept.length)} à capturer
            {sections > 0 && ` · ${sections} section${s(sections)}`}
            {dropped > 0 && ` · ${dropped} ignoré${s(dropped)} (${LIST_MAX} maximum)`}
          </p>
          <div className="max-h-[28rem] space-y-4 overflow-y-auto rounded-2xl bg-background p-3">
            {groups.map(([section, items]) => (
              <section key={section} aria-label={section || "Sans section"} className="space-y-1">
                <h3 className="px-1 text-sm font-semibold">{section || "Sans section"}</h3>
                <ul className="space-y-1">
                  {items.map((r) => (
                    <li key={r.url} className={r.keep ? "flex gap-2.5 px-1 py-1" : "flex gap-2.5 px-1 py-1 opacity-50"}>
                      <input
                        type="checkbox"
                        checked={r.keep}
                        onChange={(e) => edit(r.url, { keep: e.target.checked })}
                        aria-label={`Garder ${r.title}`}
                        className="mt-2 size-4 shrink-0 accent-brand"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-col gap-1 sm:flex-row">
                          <Input
                            value={r.title}
                            maxLength={LIMITS.title}
                            disabled={!r.keep}
                            onChange={(e) => edit(r.url, { title: e.target.value })}
                            aria-label="Nom"
                            className="h-8 bg-card font-medium sm:w-48 sm:shrink-0"
                          />
                          <Input
                            value={r.note}
                            maxLength={LIMITS.note}
                            disabled={!r.keep}
                            onChange={(e) => edit(r.url, { note: e.target.value })}
                            aria-label={`Description de ${r.title}`}
                            placeholder="Description"
                            className="h-8 bg-card"
                          />
                        </div>
                        <p className="truncate px-1 text-xs text-muted-foreground">{r.url}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            {!collectionId && (
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={LIMITS.name}
                required
                aria-label="Nom de la liste"
                placeholder="Nom de la liste"
                className="h-11 rounded-xl sm:flex-1"
              />
            )}
            <Button type="submit" disabled={pending || !kept.length} className="h-11 px-4">
              {pending ? <LoaderCircle className="animate-spin" /> : <ListPlus />}
              {pending ? "Capture…" : `Capturer ${kept.length} lien${s(kept.length)}`}
            </Button>
          </div>
        </>
      )}
    </form>
  );
}
