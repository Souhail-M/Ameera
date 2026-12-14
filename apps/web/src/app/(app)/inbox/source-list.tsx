"use client";

import { FileText, FolderGit2, Globe, Image as ImageIcon, Inbox, NotebookPen, RotateCw, Shield } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
import { EmptyState, Stagger, StaggerItem, StatusPill } from "@/components/motion";
import { Button } from "@/components/ui/button";
import { retry } from "./actions";

export type SourceRow = {
  id: string;
  kind: string;
  title: string;
  url: string | null;
  status: string;
  sensitivity: string;
  error: string | null;
  created_at: string;
  duplicate_of: string | null;
  summary: string | null;
  enrich: string | null; // pending | done | skipped | "error: …"
  entities: string[];
};

const ICONS: Record<string, typeof Globe> = { url: Globe, pdf: FileText, image: ImageIcon, note: NotebookPen, text: NotebookPen, repo: FolderGit2 };
const IN_FLIGHT = new Set(["captured", "processing"]);
const retryable = (r: SourceRow) => r.status === "failed" || !!r.enrich?.startsWith("error");
const rtf = new Intl.RelativeTimeFormat("fr", { numeric: "auto" });

function ago(iso: string) {
  const s = (new Date(iso).getTime() - Date.now()) / 1000;
  if (s > -60) return "à l'instant";
  if (s > -3600) return rtf.format(Math.round(s / 60), "minute");
  if (s > -86400) return rtf.format(Math.round(s / 3600), "hour");
  return rtf.format(Math.round(s / 86400), "day");
}

export function SourceList({ rows }: { rows: SourceRow[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const live = rows.some((r) => IN_FLIGHT.has(r.status) || r.enrich === "pending");

  // Poll only while something is in flight. ponytail: 3 s polling, switch to SSE/LISTEN if it ever matters.
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(t);
  }, [live, router]);

  if (!rows.length) {
    return (
      <EmptyState icon={<Inbox className="size-6" />} title="Rien pour l'instant" hint="Colle un lien, une note ou dépose un PDF : tout ce que tu captures atterrit ici avec son statut." />
    );
  }

  return (
    <section aria-label="Sources">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="tabular text-sm font-medium text-muted-foreground">{rows.length} sources</h2>
        {live && (
          <motion.span initial={{ opacity: 0 }} animate={{ opacity: [0.4, 1, 0.4] }} transition={{ repeat: Infinity, duration: 1.6 }} className="text-xs text-muted-foreground">
            traitement en cours…
          </motion.span>
        )}
      </div>
      <Stagger className="space-y-0.5 rounded-3xl bg-card p-2">
        {rows.map((r) => {
          const Icon = ICONS[r.kind] ?? Globe;
          return (
            <StaggerItem key={r.id} className="relative flex items-start gap-3 rounded-2xl px-3 py-3 transition-colors hover:bg-background focus-within:bg-background">
              <div className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl bg-secondary text-muted-foreground">
                <Icon className="size-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">
                  {/* stretched link: the whole row opens the review; the retry button sits above it (z-10) */}
                  <Link href={`/inbox/${r.id}`} className="rounded-sm outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-3 focus-visible:after:ring-ring/50">
                    {r.title}
                  </Link>
                </p>
                <p className="mt-0.5 truncate text-sm text-muted-foreground">
                  {r.url ?? r.kind} · {ago(r.created_at)}
                  {r.sensitivity !== "private" && (
                    <span className="ml-2 inline-flex items-center gap-1">
                      <Shield className="size-3" /> {r.sensitivity}
                    </span>
                  )}
                </p>
                {r.summary && <p className="mt-1.5 line-clamp-3 text-sm">{r.summary}</p>}
                {r.entities.length > 0 && (
                  <p className="mt-1.5 flex flex-wrap gap-1">
                    {r.entities.map((n) => (
                      <span key={n} className="rounded-full bg-secondary px-2 py-0.5 text-xs text-muted-foreground">{n}</span>
                    ))}
                  </p>
                )}
                {r.enrich === "pending" && r.status === "needs_review" && (
                  <p className="mt-1 text-xs text-muted-foreground">Analyse en cours (résumé, entités)…</p>
                )}
                {r.enrich === "skipped" && r.sensitivity === "secret" && (
                  <p className="mt-1 text-xs text-muted-foreground">Secret : aucun modèle n&apos;a lu ce contenu.</p>
                )}
                {r.enrich?.startsWith("error") && <p className="mt-1 text-sm text-destructive">{r.enrich}</p>}
                {r.error && <p className="mt-1 text-sm text-destructive">{r.error}</p>}
                {r.duplicate_of && <p className="mt-1 text-sm text-muted-foreground">Doublon exact d&apos;une source existante, non retraitée.</p>}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {retryable(r) && (
                  <Button size="sm" variant="ghost" className="relative z-10" disabled={pending} onClick={() => start(() => retry(r.id))} aria-label="Relancer">
                    <RotateCw className={pending ? "size-3.5 animate-spin" : "size-3.5"} />
                  </Button>
                )}
                <StatusPill status={r.status} />
              </div>
            </StaggerItem>
          );
        })}
      </Stagger>
    </section>
  );
}
