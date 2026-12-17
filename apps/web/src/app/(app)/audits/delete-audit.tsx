"use client";

import { Trash2 } from "lucide-react";
import { useTransition } from "react";
import { deleteAudit } from "./actions";

export function DeleteAudit({ id }: { id: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        if (window.confirm("Supprimer cet audit et toutes ses sessions ? C'est définitif.")) start(() => deleteAudit(id));
      }}
      className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-sm text-muted-foreground transition-colors hover:bg-card hover:text-foreground disabled:opacity-50"
    >
      <Trash2 className="size-3.5" aria-hidden /> {pending ? "Suppression…" : "Supprimer"}
    </button>
  );
}
