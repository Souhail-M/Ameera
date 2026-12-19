"use client";

import { CornerDownLeft, FileUp, Link2, ListPlus, LoaderCircle, Lock, LockOpen, ShieldAlert, Type } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { springs } from "@/components/motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { parseList } from "@/lib/list";
import { cn } from "@/lib/utils";
import { ListImporter } from "../library/collections/list-importer";
import { capture } from "./actions";

const MODES = [
  { id: "url", label: "Lien", icon: Link2 },
  { id: "text", label: "Texte", icon: Type },
  { id: "file", label: "Fichier", icon: FileUp },
  { id: "import", label: "Liste", icon: ListPlus },
] as const;

const LEVELS = [
  { id: "public", label: "Public", icon: LockOpen, hint: "Peut être lu par Gemini" },
  { id: "private", label: "Privé", icon: Lock, hint: "Modèle local uniquement" },
  { id: "secret", label: "Secret", icon: ShieldAlert, hint: "Aucun modèle ne le lit" },
] as const;

type Mode = (typeof MODES)[number]["id"];

export function CaptureForm() {
  const [mode, setMode] = useState<Mode>("url");
  const [sensitivity, setSensitivity] = useState("private"); // Q1: default private
  const [state, action, pending] = useActionState(capture, null);
  const formRef = useRef<HTMLFormElement>(null);
  const [pasted, setPasted] = useState("");

  // Several links pasted in the single-link field: that is a list.
  const catchList = (e: React.ClipboardEvent) => {
    const text = e.clipboardData.getData("text/plain");
    if (parseList(text).items.length < 2) return;
    e.preventDefault();
    setPasted(text);
    setMode("import");
  };

  useEffect(() => {
    if (!state) return;
    if (state.ok) {
      toast.success(state.message);
      formRef.current?.reset();
    } else {
      toast(state.message);
    }
  }, [state]);

  return (
    <motion.section
      layout
      transition={springs.soft}
      className="rounded-3xl bg-card p-4 sm:p-5"
      aria-label="Capturer une source"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented items={MODES} value={mode} onChange={(v) => { setPasted(""); setMode(v as Mode); }} layoutId="mode-pill" />
        <Segmented items={LEVELS} value={sensitivity} onChange={setSensitivity} layoutId="level-pill" small />
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={mode}
          initial={{ opacity: 0, y: 6, filter: "blur(4px)" }}
          animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
          exit={{ opacity: 0, y: -6, filter: "blur(4px)", transition: { duration: 0.12 } }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        >
          {mode === "file" ? (
            <FileDrop sensitivity={sensitivity} />
          ) : mode === "import" ? (
            <ListImporter sensitivity={sensitivity} initialText={pasted} />
          ) : (
            <form ref={formRef} action={action} className="flex flex-col gap-3 sm:flex-row sm:items-start">
              <input type="hidden" name="mode" value={mode} />
              <input type="hidden" name="sensitivity" value={sensitivity} />
              {mode === "url" && (
                <Input name="value" type="url" required placeholder="https://… colle un lien, ou une liste entière" onPaste={catchList} className="h-11 flex-1 rounded-xl" autoFocus />
              )}
              {mode === "text" && (
                <div className="flex flex-1 flex-col gap-2">
                  <Input name="title" placeholder="Titre (optionnel)" className="h-11 rounded-xl" />
                  <Textarea name="value" required rows={4} placeholder="Une note, un extrait, une idée…" className="rounded-xl" />
                </div>
              )}
              <Button type="submit" disabled={pending} className="h-11 min-w-32 px-4">
                {pending ? <LoaderCircle className="animate-spin" /> : <CornerDownLeft />}
                {pending ? "Capture…" : "Capturer"}
              </Button>
            </form>
          )}
        </motion.div>
      </AnimatePresence>
      <p className="mt-3 text-sm text-muted-foreground">
        {LEVELS.find((l) => l.id === sensitivity)?.hint}
      </p>
    </motion.section>
  );
}

function Segmented<T extends { id: string; label: string; icon: React.ComponentType<{ className?: string }> }>({
  items, value, onChange, layoutId, small,
}: { items: readonly T[]; value: string; onChange: (v: string) => void; layoutId: string; small?: boolean }) {
  return (
    <div role="radiogroup" className="inline-flex rounded-full bg-secondary p-1">
      {items.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={value === id}
          onClick={() => onChange(id)}
          className={cn(
            "relative flex items-center gap-1.5 rounded-full px-3 text-sm transition-colors",
            small ? "h-7 text-xs" : "h-8",
            value === id ? "text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {value === id && (
            <motion.span layoutId={layoutId} className="absolute inset-0 rounded-full bg-card" transition={springs.bouncy} />
          )}
          <Icon className="relative size-3.5" />
          <span className="relative">{label}</span>
        </button>
      ))}
    </div>
  );
}

function FileDrop({ sensitivity }: { sensitivity: string }) {
  const router = useRouter();
  const [over, setOver] = useState(false);
  const [busy, startTransition] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);

  const upload = (files: FileList | null) => {
    if (!files?.length) return;
    startTransition(async () => {
      for (const file of Array.from(files)) {
        const body = new FormData();
        body.set("file", file);
        body.set("sensitivity", sensitivity);
        const res = await fetch("/api/upload", { method: "POST", body });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) toast.error(`${file.name} : ${json.error ?? res.statusText}`);
        else if (json.skipped) toast(`${file.name} : déjà présent`);
        else toast.success(`${file.name} capturé`);
      }
      router.refresh();
    });
  };

  return (
    <motion.label
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); upload(e.dataTransfer.files); }}
      animate={{ borderColor: over ? "var(--brand)" : "var(--input)", backgroundColor: over ? "var(--accent)" : "var(--background)" }}
      transition={{ duration: 0.18 }}
      className="flex h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed text-sm text-muted-foreground focus-within:outline-2 focus-within:outline-ring"
    >
      <motion.span animate={busy ? { y: [0, -5, 0] } : over ? { y: -5 } : { y: 0 }} transition={busy ? { repeat: Infinity, duration: 0.9, ease: "easeInOut" } : springs.bouncy}>
        <FileUp className="size-6 text-brand" />
      </motion.span>
      {busy ? "Envoi…" : "Dépose des PDF ou images, ou clique pour choisir"}
      <input ref={inputRef} type="file" accept="application/pdf,image/png,image/jpeg,image/webp" multiple className="sr-only" onChange={(e) => upload(e.target.files)} />
    </motion.label>
  );
}
