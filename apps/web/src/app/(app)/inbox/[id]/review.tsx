"use client";

import { Check, GitMerge, Sparkles, Undo2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { CategoryChips } from "@/components/category-chips";
import { EmptyState } from "@/components/motion";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { acceptSource, mergeEntity, rejectSource, unmergeEntity, type ActionResult } from "./actions";

export type EntityRow = {
  id: string;
  name: string;
  kind: string;
  status: string; // proposed | accepted | merged | rejected
  suggestion: { id?: string; name?: string; score?: number } | null;
  target_id: string | null; // set when merged: end of the chain
  target_name: string | null;
  categories: { id: string; name: string; slug: string; status: string }[];
};
export type ClaimRow = {
  id: string;
  entity_id: string;
  attribute: string;
  value_text: string | null;
  value_num: number | null;
  unit: string | null;
  source_span: string | null;
  evidence_kind: string;
  confidence: string;
  status: string; // active | superseded | disputed | rejected
};
type Source = { id: string; status: string; sensitivity: string; summary: string | null; enrich: string | null };

const EVIDENCE: Record<string, string> = {
  vendor_claim: "Déclaration éditeur",
  docs: "Documentation",
  independent_benchmark: "Benchmark indépendant",
  user_eval: "Évaluation perso",
  inference: "Inférence",
};
const CONFIDENCE: Record<string, { label: string; cls: string }> = {
  high: { label: "Confiance élevée", cls: "bg-brand-soft text-accent-foreground" },
  medium: { label: "Confiance moyenne", cls: "bg-secondary text-secondary-foreground" },
  low: { label: "Confiance faible", cls: "bg-amber-100 text-amber-950" },
};
const CLAIM_STATUS: Record<string, string> = { superseded: "Remplacée", disputed: "Contestée", rejected: "Rejetée" };
const num = new Intl.NumberFormat("fr-FR", { maximumSignificantDigits: 8 });

const Chip = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <span className={cn("inline-flex h-6 items-center rounded-full bg-secondary px-2.5 text-xs text-secondary-foreground", className)}>{children}</span>
);
const Kbd = ({ children }: { children: string }) => (
  <kbd className="ml-1 hidden rounded bg-current/15 px-1.5 font-mono text-[0.7rem] sm:inline" aria-hidden>{children}</kbd>
);

const value = (c: ClaimRow) =>
  c.value_num !== null ? `${num.format(c.value_num)}${c.unit ? ` ${c.unit}` : ""}` : `${c.value_text ?? "—"}${c.unit ? ` ${c.unit}` : ""}`;

export function Review({ source, entities, claims, nextId, remaining }: { source: Source; entities: EntityRow[]; claims: ClaimRow[]; nextId: string | null; remaining: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [dropped, setDropped] = useState<Set<string>>(new Set()); // unchecked entities
  const [rejected, setRejected] = useState<Set<string>>(new Set()); // claims toggled to reject
  const reviewable = source.status === "needs_review";
  const analysing = source.enrich === "pending";

  // The worker may still be extracting: refresh until it is done. ponytail: same 3 s polling as the list.
  useEffect(() => {
    if (!analysing) return;
    const t = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(t);
  }, [analysing, router]);

  const toggle = (set: Set<string>, id: string) => {
    const n = new Set(set);
    if (!n.delete(id)) n.add(id);
    return n;
  };

  const done = (res: ActionResult, ok: string) => {
    if (!res.ok) {
      toast.error(res.message);
      return;
    }
    toast.success(ok);
    router.push(nextId ? `/inbox/${nextId}` : "/inbox");
  };
  const accept = () => start(async () => done(await acceptSource(source.id, { rejectedEntityIds: [...dropped], rejectedClaimIds: [...rejected] }), "Source acceptée."));
  const reject = () => start(async () => done(await rejectSource(source.id), "Source rejetée."));
  const edit = (fn: () => Promise<ActionResult>, ok: string) =>
    start(async () => {
      const res = await fn();
      if (res.ok) toast.success(ok);
      else toast.error(res.message);
      router.refresh();
    });

  // A accepts (R was dropped: rejecting is irreversible, so no shortcut; not while typing in a field, not with a modifier).
  useEffect(() => {
    if (!reviewable) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || pending || el.isContentEditable || /^(TEXTAREA|SELECT)$/.test(el.tagName)) return;
      if (el.tagName === "INPUT" && (el as HTMLInputElement).type !== "checkbox") return;
      if (e.key === "a") accept();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const byEntity = new Map<string, ClaimRow[]>();
  for (const c of claims) byEntity.set(c.entity_id, [...(byEntity.get(c.entity_id) ?? []), c]);

  return (
    <div className="space-y-6">
      <section aria-label="Résumé" className="rounded-3xl bg-card p-5">
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">Résumé</h2>
        {source.summary ? (
          <p className="text-pretty">{source.summary}</p>
        ) : (
          <p className="text-muted-foreground">
            {analysing ? "Analyse en cours (résumé, entités)…"
              : source.enrich === "skipped" && source.sensitivity === "secret" ? "Secret : aucun modèle n'a lu ce contenu, rien n'a été extrait."
              : source.enrich?.startsWith("error") ? source.enrich
              : "Pas de résumé pour cette source."}
          </p>
        )}
      </section>

      <section aria-label="Entités et affirmations" className="space-y-3">
        <h2 className="text-sm font-medium text-muted-foreground tabular">
          {entities.length} entité{entities.length > 1 ? "s" : ""} · {claims.length} affirmation{claims.length > 1 ? "s" : ""}
        </h2>
        {entities.length === 0 ? (
          <EmptyState icon={<Sparkles className="size-6" />} title="Rien n'a été extrait" hint="Aucune entité ni affirmation pour cette source. Tu peux quand même l'accepter ou la rejeter." />
        ) : (
          <ul className="space-y-3">
            {entities.map((e) => {
              const merged = e.status === "merged";
              const off = dropped.has(e.id);
              const cs = byEntity.get(e.id) ?? [];
              const sug = e.status === "proposed" && e.suggestion?.id && e.suggestion.id !== e.id ? e.suggestion : null;
              return (
                <li key={e.id} className="rounded-3xl bg-card p-4 sm:p-5">
                  <div className="flex items-start gap-3">
                    <input
                      id={`e-${e.id}`}
                      type="checkbox"
                      className="mt-1 size-5 shrink-0 accent-brand"
                      checked={!off && e.status !== "rejected"}
                      disabled={!reviewable || merged || e.status !== "proposed"}
                      onChange={() => setDropped(toggle(dropped, e.id))}
                    />
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <label htmlFor={`e-${e.id}`} className={cn("font-medium", (off || merged) && "text-muted-foreground line-through")}>{e.name}</label>
                        <Chip>{e.kind}</Chip>
                        {e.status !== "proposed" && !merged && <Chip>{e.status === "accepted" ? "déjà acceptée" : "rejetée"}</Chip>}
                        {off && <Chip className="bg-amber-100 text-amber-950">sera rejetée</Chip>}
                      </div>

                      {e.categories.length > 0 && <CategoryChips entityId={e.id} items={e.categories} />}

                      {merged && (
                        <p className="flex flex-wrap items-center gap-2 text-sm">
                          <GitMerge className="size-4 text-muted-foreground" aria-hidden />
                          <span>fusionné dans <strong className="font-medium">{e.target_name}</strong></span>
                          <Button size="sm" variant="outline" disabled={pending} onClick={() => edit(() => unmergeEntity(e.id), "Fusion annulée.")}>
                            <Undo2 /> Annuler la fusion
                          </Button>
                        </p>
                      )}
                      {sug && (
                        <p className="flex flex-wrap items-center gap-2 text-sm">
                          <GitMerge className="size-4 text-muted-foreground" aria-hidden />
                          <span>
                            Ressemble à « <strong className="font-medium">{sug.name ?? "?"}</strong> » — fusionner ?
                            {typeof sug.score === "number" && sug.score <= 1 && <span className="text-muted-foreground"> ({Math.round(sug.score * 100)} %)</span>}
                          </span>
                          <Button size="sm" variant="outline" disabled={pending} onClick={() => edit(() => mergeEntity(e.id, sug.id!), "Entités fusionnées.")}>
                            Fusionner
                          </Button>
                        </p>
                      )}

                      {cs.length === 0 ? (
                        <p className="text-sm text-muted-foreground">Aucune affirmation pour cette entité.</p>
                      ) : (
                        <ul className="divide-y divide-border">
                          {cs.map((c) => {
                            const out = rejected.has(c.id) || c.status === "rejected";
                            const conf = CONFIDENCE[c.confidence];
                            return (
                              <li key={c.id} className="space-y-1.5 py-3 first:pt-1 last:pb-0">
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                                  <span className="text-sm text-muted-foreground">{c.attribute}</span>
                                  <span className={cn("tabular font-medium", out && "text-muted-foreground line-through")}>{value(c)}</span>
                                  {conf && <Chip className={conf.cls}>{conf.label}</Chip>}
                                  <Chip>{EVIDENCE[c.evidence_kind] ?? c.evidence_kind}</Chip>
                                  {CLAIM_STATUS[c.status] && <Chip>{CLAIM_STATUS[c.status]}</Chip>}
                                  {rejected.has(c.id) && <Chip className="bg-amber-100 text-amber-950">sera rejetée</Chip>}
                                  {reviewable && c.status === "active" && (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="ml-auto"
                                      aria-pressed={rejected.has(c.id)}
                                      onClick={() => setRejected(toggle(rejected, c.id))}
                                    >
                                      {rejected.has(c.id) ? <><Undo2 /> Rétablir</> : <><X /> Rejeter</>}
                                      <span className="sr-only"> l&apos;affirmation {c.attribute}</span>
                                    </Button>
                                  )}
                                </div>
                                {c.source_span && (
                                  <blockquote className="border-l-2 border-border pl-3 text-sm text-pretty text-muted-foreground">{c.source_span}</blockquote>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {reviewable ? (
        <div className="sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-3xl bg-card p-3 shadow-lg ring-1 ring-border">
          <p className="px-2 text-sm text-muted-foreground tabular" aria-live="polite">
            {remaining > 0 ? `${remaining} autre${remaining > 1 ? "s" : ""} à revoir` : "Dernière source à revoir"}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" size="lg" disabled={pending} onClick={reject}>
              <X /> Rejeter la source
            </Button>
            <Button size="lg" disabled={pending} onClick={accept} aria-keyshortcuts="a">
              <Check /> Accepter<Kbd>A</Kbd>
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Cette source n&apos;est pas en attente de revue.</p>
      )}
    </div>
  );
}
