"use client";

import { Lock, RotateCw, Shield, TriangleAlert } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { Magnetic, Orb, springs } from "@/components/motion";
import { Button } from "@/components/ui/button";
import type { ChatMessageView, Citation } from "@/lib/chat";

const PROVIDER: Record<string, string> = { gemini: "Gemini", local: "Modèle local", none: "Aucun modèle (source secrète)" };
const chip = "inline-flex h-6 items-center gap-1 rounded-full bg-secondary px-2.5 text-xs text-secondary-foreground";

/** Turns [n] markers into citation chips linking to the source; unknown markers stay as text. */
function Answer({ content, citations }: { content: string; citations: Citation[] }) {
  const byN = new Map(citations.map((c) => [c.n, c]));
  return (
    <p className="text-[15px] leading-relaxed whitespace-pre-wrap text-pretty">
      {content.split(/(\[\d{1,3}\])/g).map((part, i) => {
        const m = /^\[(\d{1,3})\]$/.exec(part);
        const c = m && byN.get(Number(m[1]));
        if (!c) return part;
        return (
          <Magnetic key={i} strength={0.35} className="mx-0.5 align-baseline">
            <Link
              href={`/inbox/${c.source_id}`}
              title={c.title}
              aria-label={`Source ${c.n} : ${c.title}`}
              className="tabular inline-grid h-5 min-w-5 place-items-center rounded-full bg-brand-soft px-1.5 text-[11px] font-semibold text-brand transition-colors hover:bg-brand hover:text-primary-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              {c.n}
            </Link>
          </Magnetic>
        );
      })}
    </p>
  );
}

export function MessageView({ m, stale, onRetry }: { m: ChatMessageView; stale: boolean; onRetry: (id: string) => void }) {
  const still = useReducedMotion();
  const enter = still ? undefined : { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, transition: springs.soft };

  if (m.role === "user") {
    return (
      <motion.div {...enter} className="flex justify-end">
        <p className="max-w-[85%] rounded-3xl bg-secondary px-4 py-2.5 text-[15px] whitespace-pre-wrap text-pretty">{m.content}</p>
      </motion.div>
    );
  }

  if (m.status === "pending" && !stale) {
    return (
      <motion.div {...enter} className="flex items-center gap-3 text-sm text-muted-foreground" role="status">
        <Orb size={28} thinking />
        <span>
          Réflexion…{" "}
          {m.provider === "gemini" ? null : m.provider === "none" ? "aucun modèle (source secrète)" : "modèle local, ~1–3 min"}
        </span>
      </motion.div>
    );
  }

  if (m.status === "error" || stale) {
    return (
      <motion.div {...enter} className="flex flex-wrap items-center gap-3 rounded-2xl bg-card p-4 text-sm" role="alert">
        <TriangleAlert className="size-4 shrink-0 text-destructive" aria-hidden />
        <span className="min-w-0 flex-1 text-pretty text-destructive">
          {stale ? "La réponse a pris trop de temps." : (m.error ?? "La réponse a échoué.")}
        </span>
        <Button variant="secondary" size="sm" onClick={() => onRetry(m.id)}>
          <RotateCw aria-hidden /> Réessayer
        </Button>
      </motion.div>
    );
  }

  const citations = Array.isArray(m.meta.citations) ? m.meta.citations : [];
  const secrets = Array.isArray(m.meta.secret_links) ? m.meta.secret_links : [];
  const provider = m.provider ? (PROVIDER[m.provider] ?? m.provider) : null;
  return (
    <motion.div {...enter} className="space-y-3">
      <Answer content={m.content} citations={citations} />
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {provider && <span className={chip}>{provider}</span>}
        {m.meta.model && m.provider !== "none" && <span>{m.meta.model}</span>}
        {typeof m.meta.elapsed_s === "number" && <span className="tabular">{Math.round(m.meta.elapsed_s)} s</span>}
      </div>
      {(citations.length > 0 || secrets.length > 0) && (
        <section aria-label="Sources" className="space-y-2 rounded-2xl bg-card p-4">
          <h3 className="text-xs font-medium text-muted-foreground">Sources</h3>
          <ol className="space-y-2">
            {citations.map((c) => (
              <li key={`${c.n}-${c.chunk_id}`} className="flex gap-2.5 text-sm">
                <span className="tabular mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-brand-soft text-[11px] font-semibold text-brand">{c.n}</span>
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <Link href={`/inbox/${c.source_id}`} className="rounded-sm font-medium underline-offset-4 hover:text-brand hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
                      {c.title}
                    </Link>
                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <Shield className="size-3" aria-hidden /> {c.sensitivity}
                    </span>
                  </div>
                  {c.snippet && c.sensitivity !== "secret" && <p className="line-clamp-2 text-xs text-pretty text-muted-foreground">{c.snippet}</p>}
                </div>
              </li>
            ))}
            {secrets.map((s) => (
              <li key={s.source_id} className="flex items-center gap-2.5 text-sm">
                <span className="grid size-5 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground"><Lock className="size-3" aria-hidden /></span>
                <Link href={`/inbox/${s.source_id}`} className="min-w-0 truncate rounded-sm underline-offset-4 hover:text-brand hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
                  <span className="text-muted-foreground">source secrète</span> · {s.title}
                </Link>
              </li>
            ))}
          </ol>
        </section>
      )}
    </motion.div>
  );
}
