"use client";

import { ArrowUp, Check, History, Lock, MessageSquarePlus, Pencil, Trash2, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { FontShuffle } from "@/components/font-shuffle";
import { KineticField, Magnetic, springs } from "@/components/motion";
import { Button } from "@/components/ui/button";
import type { ChatMessageView, SessionSummary } from "@/lib/chat";
import type { ProjectSummary } from "@/lib/projects";
import { cn } from "@/lib/utils";
import { deleteSession, getSession, listSessions, renameSession, retryMessage, sendMessage } from "./actions";
import { MessageView } from "./message";

const SUGGESTIONS = [
  "Quel OCR tourne le mieux sur ARM sans GPU ?",
  "Résume ce que je sais sur EmbeddingGemma 2",
  "Compare qwen3:4b et qwen3.5:4b pour l'extraction JSON",
  "Quelles sources parlent de pgvector ?",
];
const GREETING = "Bonjour. Que veux-tu savoir ?";
const STALE_MS = 10 * 60 * 1000;
const POLL_MS = 2000;

export function ChatClient({
  initialSessions,
  projects,
  initialProjectId,
}: {
  initialSessions: SessionSummary[];
  projects: ProjectSummary[];
  initialProjectId: string | null;
}) {
  const [sessions, setSessions] = useState(initialSessions);
  const [active, setActive] = useState<SessionSummary | null>(null);
  const [messages, setMessages] = useState<ChatMessageView[]>([]);
  const [projectId, setProjectId] = useState(initialProjectId ?? "");
  const [value, setValue] = useState("");
  const [focused, setFocused] = useState(false);
  const [sending, setSending] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const activeId = useRef<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  const hasPending = messages.some((m) => m.role === "assistant" && m.status === "pending");
  const empty = messages.length === 0;
  const project = projects.find((p) => p.id === (active ? active.projectId : projectId));

  const refreshSessions = useCallback(async () => {
    try { setSessions(await listSessions()); } catch { /* list is cosmetic */ }
  }, []);

  const open = useCallback(async (id: string) => {
    activeId.current = id;
    const res = await getSession(id).catch(() => null);
    if (activeId.current !== id) return;
    if (!res?.ok) { toast.error(res?.message ?? "Impossible de charger la conversation."); return; }
    setActive(res.session);
    setMessages(res.messages);
    setNow(Date.now());
  }, []);

  // Poll while an answer is pending; stops when it lands or on unmount.
  useEffect(() => {
    if (!hasPending || !active) return;
    const id = active.id;
    const t = setInterval(async () => {
      const res = await getSession(id).catch(() => null);
      if (res?.ok && activeId.current === id) { setMessages(res.messages); setNow(Date.now()); }
    }, POLL_MS);
    return () => clearInterval(t);
  }, [hasPending, active]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "end" });
  }, [messages.length, hasPending]);

  const send = async () => {
    const text = value.trim();
    if (!text || sending || hasPending) return;
    setSending(true);
    setValue("");
    const tmp: ChatMessageView = { id: `tmp-${Date.now()}`, role: "user", content: text, status: "done", error: null, provider: null, meta: {}, createdAt: new Date().toISOString() };
    setMessages((m) => [...m, tmp]);
    try {
      const res = await sendMessage({ sessionId: active?.id ?? null, projectId: projectId || null, text });
      if (!res.ok) {
        toast.error(res.message);
        setMessages((m) => m.filter((x) => x.id !== tmp.id));
        setValue(text);
        return;
      }
      await open(res.sessionId);
      void refreshSessions();
    } catch {
      toast.error("Envoi impossible.");
      setMessages((m) => m.filter((x) => x.id !== tmp.id));
      setValue(text);
    } finally {
      setSending(false);
    }
  };

  const retry = async (id: string) => {
    const res = await retryMessage(id).catch(() => null);
    if (!res?.ok) { toast.error(res?.message ?? "Impossible de relancer."); return; }
    if (active) await open(active.id);
  };

  const fresh = () => {
    activeId.current = null;
    setActive(null);
    setMessages([]);
    setListOpen(false);
  };

  const composer = (
    <div className={cn("w-full max-w-2xl space-y-2", !empty && "sticky bottom-4 z-10")}>
      {!active && projects.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 text-xs text-muted-foreground">
          <label className="inline-flex items-center gap-2">
            Projet
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="h-7 max-w-52 rounded-full border border-border bg-background px-2.5 text-xs text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <option value="">Aucun</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          {project && project.sensitivity !== "public" && <span>Un projet privé ne parle qu&apos;au modèle local.</span>}
        </div>
      )}
      <motion.form
        onSubmit={(e) => { e.preventDefault(); void send(); }}
        animate={{ boxShadow: focused ? "0 0 0 2px var(--brand-soft)" : "0 0 0 0px var(--brand-soft)" }}
        transition={{ duration: 0.2 }}
        className="w-full rounded-3xl bg-card p-3"
      >
        <textarea
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}
          rows={Math.min(8, Math.max(2, value.split("\n").length))}
          maxLength={4000}
          placeholder="Pose une question à ta base…"
          aria-label="Question"
          className="w-full resize-none bg-transparent px-2 pt-1 text-base outline-none placeholder:text-muted-foreground focus-visible:outline-none"
        />
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 px-2 text-xs text-muted-foreground">
            <Lock className="size-3.5" /> Les sources privées restent sur le modèle local
          </span>
          <Magnetic strength={0.3}>
            <motion.button
              type="submit"
              aria-label="Envoyer"
              disabled={!value.trim() || sending || hasPending}
              whileTap={{ scale: 0.85 }}
              animate={{ backgroundColor: value.trim() && !hasPending ? "var(--brand)" : "var(--muted)" }}
              transition={springs.bouncy}
              className="grid size-9 place-items-center rounded-full text-primary-foreground disabled:text-muted-foreground"
            >
              <ArrowUp className="size-4" />
            </motion.button>
          </Magnetic>
        </div>
      </motion.form>
    </div>
  );

  return (
    <div className="grid gap-6 md:grid-cols-[14rem_minmax(0,1fr)]">
      {(sessions.length > 0 || active) && (
        <aside className="space-y-2 md:sticky md:top-20 md:self-start">
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" className="md:hidden" onClick={() => setListOpen((o) => !o)} aria-expanded={listOpen}>
              <History aria-hidden /> Conversations <span className="tabular">{sessions.length}</span>
            </Button>
            <Button variant="ghost" size="sm" className="ml-auto md:ml-0" onClick={fresh}>
              <MessageSquarePlus aria-hidden /> Nouvelle
            </Button>
          </div>
          <ul className={cn("max-h-[60dvh] space-y-0.5 overflow-y-auto", listOpen ? "block" : "hidden md:block")}>
            {sessions.map((s) => (
              <SessionRow
                key={s.id}
                s={s}
                current={active?.id === s.id}
                onOpen={() => { setListOpen(false); void open(s.id); }}
                onChanged={refreshSessions}
                onDeleted={() => { if (active?.id === s.id) fresh(); void refreshSessions(); }}
              />
            ))}
          </ul>
        </aside>
      )}

      {empty ? (
        <div className="relative flex min-h-[calc(100dvh-10rem)] min-w-0 flex-col items-center justify-center gap-10 md:col-start-2 md:row-start-1">
          <div className="relative flex flex-col items-center gap-3">
            {/* Knowledge drifting above the name: its own bounded box, balls never leave it, so no fade mask. */}
            <div className="absolute bottom-[calc(100%+0.75rem)] left-1/2 h-28 w-[min(52rem,100vw)] -translate-x-1/2 opacity-50 sm:h-44">
              <KineticField count={10} />
            </div>
            <FontShuffle text="AMEERA" className="flex h-[1.15em] select-none items-center justify-center text-[4.5rem] leading-none text-foreground sm:text-[6rem]" />
            <motion.p
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1], delay: 0.2 }}
              className="text-center text-lg text-muted-foreground"
            >
              {GREETING}
            </motion.p>
          </div>
          {composer}
          <AnimatePresence>
            {!value && (
              <motion.div className="flex w-full max-w-2xl flex-wrap justify-center gap-2" exit={{ opacity: 0, y: 8 }}>
                {SUGGESTIONS.map((s, i) => (
                  <motion.button
                    key={s}
                    type="button"
                    onClick={() => setValue(s)}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1], delay: 0.35 + i * 0.06 }}
                    whileTap={{ scale: 0.97 }}
                    className="rounded-full bg-secondary px-3.5 py-2 text-sm text-secondary-foreground transition-colors hover:bg-card"
                  >
                    {s}
                  </motion.button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      ) : (
        <div className="flex min-h-[calc(100dvh-10rem)] min-w-0 flex-col items-center gap-6 md:col-start-2 md:row-start-1">
          <div className="w-full max-w-2xl space-y-1">
            <h1 className="truncate text-lg font-semibold tracking-tight">{active?.title ?? "Nouvelle conversation"}</h1>
            {active?.projectName && (
              <span className="inline-flex h-6 items-center rounded-full bg-brand-soft px-2.5 text-xs text-accent-foreground">{active.projectName}</span>
            )}
          </div>
          <div className="w-full max-w-2xl flex-1 space-y-6">
            {messages.map((m) => (
              <MessageView key={m.id} m={m} stale={m.status === "pending" && now - new Date(m.createdAt).getTime() > STALE_MS} onRetry={retry} />
            ))}
            <div ref={bottom} />
          </div>
          {composer}
        </div>
      )}
    </div>
  );
}

function SessionRow({
  s, current, onOpen, onChanged, onDeleted,
}: { s: SessionSummary; current: boolean; onOpen: () => void; onChanged: () => void; onDeleted: () => void }) {
  const [mode, setMode] = useState<"view" | "edit" | "confirm">("view");
  const [title, setTitle] = useState(s.title);

  const save = async () => {
    const t = title.trim();
    setMode("view");
    if (!t || t === s.title) return;
    const res = await renameSession(s.id, t).catch(() => null);
    if (!res?.ok) toast.error(res?.message ?? "Impossible de renommer.");
    onChanged();
  };
  const remove = async () => {
    const res = await deleteSession(s.id).catch(() => null);
    if (!res?.ok) { toast.error(res?.message ?? "Impossible de supprimer."); setMode("view"); return; }
    onDeleted();
  };

  if (mode === "edit") {
    return (
      <li className="flex items-center gap-1">
        <input
          autoFocus
          value={title}
          maxLength={120}
          aria-label="Titre de la conversation"
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void save(); if (e.key === "Escape") setMode("view"); }}
          className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        />
        <Button variant="ghost" size="icon-sm" aria-label="Enregistrer" onClick={() => void save()}><Check /></Button>
      </li>
    );
  }
  if (mode === "confirm") {
    return (
      <li className="flex items-center gap-1 rounded-xl bg-card px-2 py-1.5 text-sm">
        <span className="min-w-0 flex-1 truncate">Supprimer ?</span>
        <Button variant="destructive" size="xs" onClick={() => void remove()}>Oui</Button>
        <Button variant="ghost" size="icon-xs" aria-label="Annuler" onClick={() => setMode("view")}><X /></Button>
      </li>
    );
  }
  return (
    <li className={cn("group flex items-center gap-1 rounded-xl pr-1 transition-colors", current ? "bg-card" : "hover:bg-card/60")}>
      <button
        type="button"
        onClick={onOpen}
        aria-current={current ? "true" : undefined}
        className="min-w-0 flex-1 rounded-xl px-2.5 py-1.5 text-left text-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <span className="block truncate">{s.title}</span>
        {s.projectName && <span className="mt-0.5 inline-flex max-w-full truncate rounded-full bg-brand-soft px-1.5 text-[10px] text-accent-foreground">{s.projectName}</span>}
      </button>
      <span className="flex opacity-100 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
        <Button variant="ghost" size="icon-xs" aria-label="Renommer" onClick={() => { setTitle(s.title); setMode("edit"); }}><Pencil /></Button>
        <Button variant="ghost" size="icon-xs" aria-label="Supprimer" onClick={() => setMode("confirm")}><Trash2 /></Button>
      </span>
    </li>
  );
}
