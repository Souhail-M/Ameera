"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { createProject } from "./actions";
import { SENSITIVITY_HINT, SensitivitySelect } from "./sensitivity-select";

export function NewProject() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [sensitivity, setSensitivity] = useState("private");
  const [pending, start] = useTransition();

  if (!open) {
    return <Button variant="secondary" size="sm" onClick={() => setOpen(true)}><Plus aria-hidden /> Nouveau projet</Button>;
  }
  return (
    <form
      className="w-full space-y-3 rounded-3xl bg-card p-5"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await createProject({ name, description, sensitivity }).catch(() => null);
          if (!res?.ok) { toast.error(res && !res.ok ? res.message : "Création impossible."); return; }
          toast.success("Projet créé.");
          router.push(`/library/projects/${res.id}`);
        });
      }}
    >
      <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom du projet" aria-label="Nom du projet" maxLength={120} required autoFocus />
      <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Description (optionnel)" aria-label="Description" maxLength={2000} />
      <div className="flex flex-wrap items-center gap-3">
        <SensitivitySelect value={sensitivity} onChange={setSensitivity} />
        <p className="text-xs text-muted-foreground">{SENSITIVITY_HINT}</p>
      </div>
      <div className="flex gap-2">
        <Button type="submit" disabled={pending || !name.trim()}>Créer</Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Annuler</Button>
      </div>
    </form>
  );
}
