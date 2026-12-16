"use client";

import {
  ChevronDown,
  Link2,
  LoaderCircle,
  Play,
  RotateCw,
  Send,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { publishEvaluation, queueReextract, startEvaluation } from "./actions";
import type { EvaluationDTO } from "./types";

const dateFmt = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" });
const scoreFmt = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
const numFmt = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 4 });
const rawFmt = new Intl.NumberFormat("fr-FR", { maximumSignificantDigits: 6 });

const formatDateTime = (iso: string | null | undefined): string | null => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : dateFmt.format(d);
};

const VERDICT: Record<string, { label: string; cls: string }> = {
  keep: { label: "Garder", cls: "bg-brand-soft text-accent-foreground" },
  switch: { label: "Changer", cls: "bg-sky-100 text-sky-950 dark:bg-sky-950/60 dark:text-sky-200" },
  test: { label: "À tester", cls: "bg-amber-100 text-amber-950 dark:bg-amber-950/60 dark:text-amber-200" },
  insufficient_data: { label: "Données insuffisantes", cls: "bg-secondary text-secondary-foreground" },
};

const STATUS: Record<string, { label: string; cls: string }> = {
  draft: { label: "brouillon", cls: "bg-secondary text-secondary-foreground" },
  published: { label: "publiée", cls: "bg-brand-soft text-accent-foreground" },
  stale: { label: "à revoir", cls: "bg-amber-100 text-amber-950 dark:bg-amber-950/60 dark:text-amber-200" },
};

const CONFIDENCE: Record<string, { label: string; cls: string }> = {
  high: { label: "Confiance élevée", cls: "bg-brand-soft text-accent-foreground" },
  medium: { label: "Confiance moyenne", cls: "bg-secondary text-secondary-foreground" },
  low: { label: "Confiance faible", cls: "bg-amber-100 text-amber-950 dark:bg-amber-950/60 dark:text-amber-200" },
};

const EVIDENCE: Record<string, string> = {
  vendor_claim: "Déclaration éditeur",
  docs: "Documentation",
  independent_benchmark: "Benchmark indépendant",
  user_eval: "Évaluation perso",
  inference: "Inférence",
};

type JsonObject = Record<string, unknown>;

const asObj = (value: unknown): JsonObject =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as JsonObject) : {};

const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const asString = (value: unknown): string | null => (typeof value === "string" ? value : null);

const asNumber = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return null;
};

type AttributeView = {
  direction: string | null;
  raw: number | null;
  normalized: number | null;
  unknown: boolean;
};

type DimensionView = {
  weight: number | null;
  score: number | null;
  attributes: { name: string; data: AttributeView }[];
};

type HardConstraintView = { attribute: string; rule: string; status: string };

type CandidateView = {
  key: string;
  entityId: string;
  name: string;
  kind: string | null;
  eliminated: boolean;
  eliminatedBy: { attribute: string | null; rule: string | null; value: unknown } | null;
  total: number | null;
  coverage: number | null;
  missing: string[];
  dimensions: { name: string; data: DimensionView }[];
  hardConstraints: HardConstraintView[];
  chosenClaims: { name: string; data: JsonObject }[];
  warnings: string[];
};

type ScoresView = {
  winner: string | null;
  reason: string | null;
  candidates: CandidateView[];
  ranking: string[];
};

const formatContradiction = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const o = value as JsonObject;
    for (const key of ["message", "description", "detail", "text", "reason", "summary"]) {
      const s = asString(o[key]);
      if (s && s.trim() !== "") return s;
    }
    const attribute = asString(o.attribute) ?? asString(o.field);
    if (attribute) {
      const parts = [
        asString(o.claim_a),
        asString(o.claim_b),
        asString(o.value_a),
        asString(o.value_b),
        asString(o.source_a),
        asString(o.source_b),
      ].filter((x): x is string => Boolean(x));
      if (parts.length > 0) return `${attribute} : ${parts.join(" / ")}`;
      return attribute;
    }
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
};

const contradictionList = (raw: unknown): string[] => {
  if (Array.isArray(raw)) {
    return raw.map(formatContradiction).filter((s) => s.trim() !== "");
  }
  if (typeof raw === "string") return raw.trim() === "" ? [] : [raw];
  if (raw !== null && typeof raw === "object") {
    const obj = raw as JsonObject;
    if (Array.isArray(obj.items)) {
      return obj.items.map(formatContradiction).filter((s) => s.trim() !== "");
    }
    const text = formatContradiction(raw);
    return text.trim() === "" ? [] : [text];
  }
  return [];
};

const normalizeScores = (raw: unknown): ScoresView => {
  const obj = asObj(raw);
  const ranking = asArray(obj.ranking).filter((x): x is string => typeof x === "string");

  const candidates = asArray(obj.candidates).map((row, index): CandidateView => {
    const c = asObj(row);
    const entityId = asString(c.entity_id) ?? "";
    const eliminatedRaw = c.eliminated_by;
    const eb = asObj(eliminatedRaw);
    const eliminatedBy =
      eliminatedRaw !== null && typeof eliminatedRaw === "object" && !Array.isArray(eliminatedRaw)
        ? { attribute: asString(eb.attribute), rule: asString(eb.rule), value: eb.value }
        : null;
    const eliminated = c.eligible === false || eliminatedBy !== null;

    const dimensions = Object.entries(asObj(c.dimensions)).map(([name, dimRaw]) => {
      const dim = asObj(dimRaw);
      const attributes = Object.entries(asObj(dim.attributes)).map(([attrName, attrRaw]) => {
        const attr = asObj(attrRaw);
        const rawVal = asNumber(attr.raw);
        const normalizedVal = asNumber(attr.normalized);
        const unknown =
          attr.unknown === true ||
          (attr.unknown !== false && rawVal === null && normalizedVal === null);
        return {
          name: attrName,
          data: {
            direction: asString(attr.direction),
            raw: rawVal,
            normalized: normalizedVal,
            unknown,
          },
        };
      });
      return {
        name,
        data: {
          weight: asNumber(dim.weight),
          score: asNumber(dim.score),
          attributes,
        },
      };
    });

    const hardConstraints = asArray(c.hard_constraints).map((hRaw) => {
      const h = asObj(hRaw);
      return {
        attribute: asString(h.attribute) ?? "—",
        rule: asString(h.rule) ?? "",
        status: asString(h.status) ?? "unknown",
      };
    });

    const chosenClaims = Object.entries(asObj(c.chosen_claims)).map(([name, claimRaw]) => ({
      name,
      data: asObj(claimRaw),
    }));

    const missing = asArray(c.missing).filter((x): x is string => typeof x === "string");
    const warnings = asArray(c.warnings)
      .map((w) => (typeof w === "string" ? w : formatContradiction(w)))
      .filter((w) => w.trim() !== "");

    const name = asString(c.name)?.trim() || entityId || "Candidat";
    return {
      key: entityId || `candidate-${index}`,
      entityId,
      name,
      kind: asString(c.kind),
      eliminated,
      eliminatedBy,
      total: asNumber(c.total),
      coverage: asNumber(c.coverage),
      missing,
      dimensions,
      hardConstraints,
      chosenClaims,
      warnings,
    };
  });

  return { winner: asString(obj.winner), reason: asString(obj.reason), candidates, ranking };
};

const rankEligible = (view: ScoresView): CandidateView[] => {
  const indexed = view.candidates.map((candidate, index) => ({
    candidate,
    index,
    rankIndex: view.ranking.indexOf(candidate.entityId),
  }));
  return indexed
    .filter(({ candidate }) => !candidate.eliminated)
    .sort((a, b) => {
      const at = a.candidate.total;
      const bt = b.candidate.total;
      if (at !== null && bt !== null && bt !== at) return bt - at;
      if (at !== null && bt === null) return -1;
      if (at === null && bt !== null) return 1;
      if (a.rankIndex !== b.rankIndex) {
        const ar = a.rankIndex === -1 ? Number.MAX_SAFE_INTEGER : a.rankIndex;
        const br = b.rankIndex === -1 ? Number.MAX_SAFE_INTEGER : b.rankIndex;
        if (ar !== br) return ar - br;
      }
      return a.index - b.index;
    })
    .map(({ candidate }) => candidate);
};

const formatCoverage = (value: number): string => {
  const pct = value >= 0 && value <= 1 ? value * 100 : value;
  return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(pct)} %`;
};

const formatUnknownValue = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (typeof value === "number") return Number.isFinite(value) ? rawFmt.format(value) : String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (Array.isArray(value)) return value.map(formatUnknownValue).join(", ");
  if (value !== null && typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
};

const formatClaimValue = (claim: JsonObject): string => {
  const num = asNumber(claim.value_num);
  const unit = asString(claim.unit);
  const text = asString(claim.value_text);
  const base = num !== null ? rawFmt.format(num) : text ?? "—";
  return unit ? `${base} ${unit}` : base;
};

const eliminationReason = (candidate: CandidateView): string => {
  const eb = candidate.eliminatedBy;
  if (eb) {
    const parts = [eb.attribute, eb.rule].filter((x): x is string => Boolean(x));
    const base = parts.length > 0 ? parts.join(" ") : "contrainte dure";
    const value =
      eb.value !== undefined && eb.value !== null && eb.value !== ""
        ? formatUnknownValue(eb.value)
        : null;
    return `Éliminé par ${base}${value ? ` (valeur : ${value})` : ""}`;
  }
  const violated = candidate.hardConstraints.find((h) => h.status === "violated");
  if (violated) {
    return `Éliminé par ${violated.attribute}${violated.rule ? ` ${violated.rule}` : ""}`;
  }
  return "Éliminé par contrainte dure";
};

export function CategoryEvaluations({
  categoryId,
  profiles,
  evaluations,
  hasCriteria,
  hasPreviousRevision,
  newAttrs,
  eligibleReextractCount,
  activeReextractCount,
}: {
  categoryId: string;
  profiles: string[];
  evaluations: Record<string, EvaluationDTO>;
  hasCriteria: boolean;
  hasPreviousRevision: boolean;
  newAttrs: string[];
  eligibleReextractCount: number;
  activeReextractCount: number;
}) {
  const router = useRouter();

  const anyPending = profiles.some((profile) => {
    const evaluation = evaluations[profile];
    return evaluation?.run_state === "queued" || evaluation?.run_state === "running";
  });
  const shouldPoll = anyPending || activeReextractCount > 0;

  useEffect(() => {
    if (!shouldPoll) return;
    const timer = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(timer);
  }, [shouldPoll, router]);

  return (
    <div className="space-y-6">
      {hasCriteria && (
        <ReextractPanel
          categoryId={categoryId}
          newAttrs={newAttrs}
          hasPreviousRevision={hasPreviousRevision}
          eligibleCount={eligibleReextractCount}
          activeCount={activeReextractCount}
        />
      )}

      <section aria-labelledby="evaluations-title" className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="evaluations-title" className="text-lg font-semibold tracking-tight">
            Évaluations par profil
          </h2>
          <span className="tabular text-sm text-muted-foreground">
            {profiles.length} profil{profiles.length > 1 ? "s" : ""}
          </span>
        </div>

        {profiles.length === 0 ? (
          <p className="rounded-3xl bg-card p-5 text-sm text-muted-foreground">
            Aucun profil défini dans les critères de cette catégorie.
          </p>
        ) : (
          <div className="space-y-4">
            {profiles.map((profile) => (
              <ProfileCard
                key={profile}
                categoryId={categoryId}
                profile={profile}
                evaluation={evaluations[profile]}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function ReextractPanel({
  categoryId,
  newAttrs,
  hasPreviousRevision,
  eligibleCount,
  activeCount,
}: {
  categoryId: string;
  newAttrs: string[];
  hasPreviousRevision: boolean;
  eligibleCount: number;
  activeCount: number;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const run = () => {
    if (pending || eligibleCount === 0 || newAttrs.length === 0) return;
    startTransition(async () => {
      try {
        const res = await queueReextract(categoryId);
        if (!res.ok) {
          toast.error(res.message);
        } else if ((res.queued ?? 0) === 0) {
          toast.success("Ces sources sont déjà en file de ré-extraction.");
        } else {
          const n = res.queued ?? 0;
          toast.success(
            `${n} source${n > 1 ? "s" : ""} mise${n > 1 ? "s" : ""} en file de ré-extraction.`,
          );
        }
      } catch {
        toast.error("Impossible de mettre en file la ré-extraction.");
      } finally {
        router.refresh();
      }
    });
  };

  return (
    <section aria-labelledby="reextract-title" className="space-y-3 rounded-3xl bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="reextract-title" className="flex items-center gap-2 text-lg font-semibold tracking-tight">
          <Sparkles className="size-4 text-brand" aria-hidden />
          Nouveaux attributs
        </h2>
        {newAttrs.length > 0 && (
          <span className="tabular text-xs text-muted-foreground">
            {newAttrs.length} nouvel{newAttrs.length > 1 ? "aux" : ""} attribut
            {newAttrs.length > 1 ? "s" : ""}
          </span>
        )}
      </div>

      {newAttrs.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {hasPreviousRevision
            ? "Aucun nouvel attribut par rapport à la révision précédente."
            : "Aucun attribut défini dans les critères."}
        </p>
      ) : (
        <>
          <p className="max-w-3xl text-pretty text-sm text-muted-foreground">
            {hasPreviousRevision
              ? "Cette révision ajoute des attributs absents de la révision précédente. La ré-extraite cible uniquement ces nouveaux attributs sur les sources liées aux candidats acceptés, sans relire le reste."
              : "Aucune révision précédente : tous les attributs de cette révision sont considérés comme nouveaux. La ré-extraite cible uniquement ces attributs sur les sources liées aux candidats acceptés."}
          </p>
          <ul className="flex flex-wrap gap-1.5">
            {newAttrs.map((attr) => (
              <li
                key={attr}
                className="inline-flex items-center rounded-full bg-secondary px-2 py-0.5 font-mono text-[11px] text-secondary-foreground"
              >
                {attr}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-1">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={run}
              disabled={pending || eligibleCount === 0}
            >
              {pending ? (
                <LoaderCircle className="animate-spin" aria-hidden />
              ) : (
                <RotateCw aria-hidden />
              )}
              {pending
                ? "Mise en file…"
                : `Ré-extraire ${eligibleCount} source${eligibleCount > 1 ? "s" : ""}`}
            </Button>
            {eligibleCount === 0 && (
              <p className="text-xs text-muted-foreground">
                Aucune source éligible (acceptée ou à revoir, non secrète, au moins 50 caractères).
              </p>
            )}
            {activeCount > 0 && (
              <p
                role="status"
                aria-live="polite"
                className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
              >
                <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
                {activeCount} ré-extraction{activeCount > 1 ? "s" : ""} en cours…
              </p>
            )}
          </div>
        </>
      )}

      {newAttrs.length === 0 && activeCount > 0 && (
        <p
          role="status"
          aria-live="polite"
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
        >
          <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
          {activeCount} ré-extraction{activeCount > 1 ? "s" : ""} en cours…
        </p>
      )}
    </section>
  );
}

function ProfileCard({
  categoryId,
  profile,
  evaluation,
}: {
  categoryId: string;
  profile: string;
  evaluation: EvaluationDTO | undefined;
}) {
  const router = useRouter();
  const titleId = useId();
  const [starting, startTransition] = useTransition();
  const [publishing, startPublish] = useTransition();

  const isPending =
    evaluation !== undefined &&
    (evaluation.run_state === "queued" || evaluation.run_state === "running");
  const isError = evaluation !== undefined && evaluation.run_state === "error";
  const isDone = evaluation !== undefined && !isPending && !isError;
  const busy = starting || publishing;

  const launch = () => {
    if (starting || publishing) return;
    startTransition(async () => {
      try {
        const res = await startEvaluation(categoryId, profile);
        if (!res.ok) toast.error(res.message);
        else toast.success("Évaluation mise en file.");
      } catch {
        toast.error("Impossible de lancer l'évaluation.");
      } finally {
        router.refresh();
      }
    });
  };

  const publish = () => {
    if (!evaluation || starting || publishing) return;
    startPublish(async () => {
      try {
        const res = await publishEvaluation(evaluation.id);
        if (!res.ok) {
          toast.error(res.message);
          return;
        }
        toast.success("Évaluation publiée.");
        router.refresh();
      } catch {
        toast.error("Impossible de publier l'évaluation.");
      }
    });
  };

  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      {isDone && evaluation && evaluation.status === "draft" && (
        <Button
          type="button"
          size="sm"
          onClick={publish}
          disabled={busy}
          aria-label={`Publier l'évaluation du profil ${profile}`}
        >
          {publishing ? (
            <LoaderCircle className="animate-spin" aria-hidden />
          ) : (
            <Send aria-hidden />
          )}
          {publishing ? "Publication…" : "Publier"}
        </Button>
      )}
      {!isPending && (
        <Button
          type="button"
          size="sm"
          variant={evaluation ? "outline" : "default"}
          onClick={launch}
          disabled={busy}
          aria-label={`${evaluation ? "Relancer" : "Lancer"} l'évaluation du profil ${profile}`}
        >
          {starting ? (
            <LoaderCircle className="animate-spin" aria-hidden />
          ) : evaluation ? (
            <RotateCw aria-hidden />
          ) : (
            <Play aria-hidden />
          )}
          {starting ? "Lancement…" : evaluation ? "Relancer" : "Lancer l'évaluation"}
        </Button>
      )}
    </div>
  );

  if (!evaluation) {
    return (
      <article aria-labelledby={titleId} className="rounded-3xl bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h3 id={titleId} className="font-mono text-base font-semibold tracking-tight break-all">
            {profile}
          </h3>
          {actions}
        </div>
        <p className="mt-3 text-sm text-muted-foreground">Aucune évaluation pour ce profil.</p>
      </article>
    );
  }

  if (isPending) {
    return (
      <article aria-labelledby={titleId} aria-busy="true" className="rounded-3xl bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h3 id={titleId} className="font-mono text-base font-semibold tracking-tight break-all">
            {profile}
          </h3>
        </div>
        <div
          role="status"
          aria-live="polite"
          className="mt-4 flex items-center gap-2.5 rounded-2xl bg-background p-4 text-sm"
        >
          <LoaderCircle className="size-4 animate-spin text-brand" aria-hidden />
          <span>Évaluation en cours…</span>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Calcul déterministe et rédaction de l&apos;explication. La page se met à jour
          automatiquement.
        </p>
      </article>
    );
  }

  if (isError) {
    return (
      <article aria-labelledby={titleId} aria-busy={busy} className="rounded-3xl bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h3 id={titleId} className="font-mono text-base font-semibold tracking-tight break-all">
            {profile}
          </h3>
          {actions}
        </div>
        <div
          role="alert"
          className="mt-3 rounded-2xl border border-destructive/25 bg-destructive/10 p-4 text-sm text-destructive"
        >
          <div className="flex items-start gap-2">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div className="min-w-0">
              <p className="font-medium">L&apos;évaluation a échoué.</p>
              <p className="mt-1 break-words">{evaluation.error || "Erreur inconnue."}</p>
            </div>
          </div>
        </div>
      </article>
    );
  }

  const verdict = VERDICT[evaluation.verdict] ?? {
    label: evaluation.verdict,
    cls: "bg-secondary text-secondary-foreground",
  };
  const status = STATUS[evaluation.status] ?? {
    label: evaluation.status,
    cls: "bg-secondary text-secondary-foreground",
  };
  const confidence = evaluation.confidence ? CONFIDENCE[evaluation.confidence] : null;
  const createdLabel = formatDateTime(evaluation.created_at);
  const rationale =
    evaluation.rationale ??
    (asString(asObj(evaluation.scores).reason) || null);
  const contradictions = contradictionList(evaluation.contradictions);

  return (
    <article aria-labelledby={titleId} aria-busy={busy} className="rounded-3xl bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-2">
          <h3 id={titleId} className="font-mono text-base font-semibold tracking-tight break-all">
            {profile}
          </h3>
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={cn(
                "inline-flex min-h-6 items-center rounded-full px-2.5 py-0.5 text-xs font-medium",
                verdict.cls,
              )}
            >
              {verdict.label}
            </span>
            {confidence && (
              <span className={cn("inline-flex min-h-6 items-center rounded-full px-2.5 py-0.5 text-xs", confidence.cls)}>
                {confidence.label}
              </span>
            )}
            <span className={cn("inline-flex min-h-6 items-center rounded-full px-2.5 py-0.5 text-xs", status.cls)}>
              {status.label}
            </span>
            {createdLabel && (
              <time dateTime={evaluation.created_at} className="text-xs text-muted-foreground tabular">
                {createdLabel}
              </time>
            )}
          </div>
        </div>
        {actions}
      </div>

      {evaluation.stale && (
        <div
          role="status"
          className="mt-3 flex items-start gap-2 rounded-2xl border border-amber-300/70 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p className="min-w-0 text-pretty">
            Critères modifiés depuis cette évaluation — verdict à revoir.
          </p>
        </div>
      )}

      <p className="mt-2 text-xs text-muted-foreground">
        Explication :{" "}
        <span className="font-mono text-foreground/80">{evaluation.explanation_provider ?? "—"}</span>
        {" / "}
        <span className="font-mono text-foreground/80">{evaluation.model ?? "—"}</span>
      </p>

      {!evaluation.verified_by_eval ? (
        <p
          role="note"
          className="mt-3 rounded-2xl bg-background px-3 py-2 text-xs text-muted-foreground"
        >
          Verdict documentaire — non vérifié par évaluation réelle
        </p>
      ) : (
        <p
          role="note"
          className="mt-3 rounded-2xl bg-brand-soft px-3 py-2 text-xs text-accent-foreground"
        >
          Vérifié par évaluation réelle
        </p>
      )}

      {rationale && rationale.trim() !== "" && (
        <div className="mt-3 rounded-2xl bg-background p-4">
          <h4 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Explication
          </h4>
          <p className="mt-2 whitespace-pre-wrap text-sm text-pretty">{rationale}</p>
        </div>
      )}

      {contradictions.length > 0 && (
        <div
          role="note"
          className="mt-3 rounded-2xl border border-amber-300/70 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <h4 className="flex items-center gap-1.5 font-medium">
            <TriangleAlert className="size-4 shrink-0" aria-hidden />
            Contradictions
          </h4>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {contradictions.map((contradiction, i) => (
              <li key={`${i}-${contradiction}`} className="break-words text-pretty">
                {contradiction}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-4">
        <EvaluationResults evaluation={evaluation} />
      </div>
    </article>
  );
}

function EvaluationResults({ evaluation }: { evaluation: EvaluationDTO }) {
  const view = useMemo(() => normalizeScores(evaluation.scores), [evaluation.scores]);
  const eligible = useMemo(() => rankEligible(view), [view]);
  const eliminated = view.candidates.filter((candidate) => candidate.eliminated);

  if (view.candidates.length === 0) {
    return (
      <p className="rounded-2xl bg-background p-4 text-sm text-muted-foreground">
        Aucun détail de score disponible pour cette évaluation.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <section aria-label="Classement des candidats" className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h4 className="text-sm font-medium">Classement</h4>
          <span className="tabular text-xs text-muted-foreground">
            {eligible.length} candidat{eligible.length > 1 ? "s" : ""} éligible
            {eligible.length > 1 ? "s" : ""}
          </span>
        </div>
        {eligible.length === 0 ? (
          <p className="rounded-2xl bg-background p-4 text-sm text-muted-foreground">
            Aucun candidat éligible.
          </p>
        ) : (
          <ol className="space-y-3">
            {eligible.map((candidate, index) => (
              <CandidateCard
                key={candidate.key}
                candidate={candidate}
                rank={index + 1}
                winnerId={view.winner}
              />
            ))}
          </ol>
        )}
      </section>

      {eliminated.length > 0 && (
        <section aria-label="Candidats éliminés" className="space-y-2">
          <h4 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Candidats éliminés ({eliminated.length})
          </h4>
          <ul className="space-y-2">
            {eliminated.map((candidate) => (
              <li key={candidate.key} className="rounded-2xl bg-background p-3 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    {candidate.entityId ? (
                      <Link
                        href={`/library/entities/${candidate.entityId}`}
                        className="min-w-0 rounded-sm font-medium break-words underline-offset-4 hover:text-brand hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                      >
                        {candidate.name}
                      </Link>
                    ) : (
                      <span className="min-w-0 font-medium break-words">{candidate.name}</span>
                    )}
                    {candidate.kind && (
                      <span className="inline-flex h-5 items-center rounded-full bg-secondary px-2 text-[11px] text-secondary-foreground">
                        {candidate.kind}
                      </span>
                    )}
                  </div>
                  <p className="text-xs break-words text-amber-800 dark:text-amber-300">
                    {eliminationReason(candidate)}
                  </p>
                </div>
                {candidate.missing.length > 0 && (
                  <p className="mt-1.5 text-xs break-words text-muted-foreground">
                    Attributs manquants : {candidate.missing.join(", ")}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function CandidateCard({
  candidate,
  rank,
  winnerId,
}: {
  candidate: CandidateView;
  rank: number;
  winnerId: string | null;
}) {
  const isWinner = winnerId !== null && candidate.entityId === winnerId;

  return (
    <li
      className={cn(
        "rounded-2xl bg-background p-4",
        isWinner && "ring-1 ring-brand/30",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="tabular text-xs text-muted-foreground">#{rank}</span>
            {candidate.entityId ? (
              <Link
                href={`/library/entities/${candidate.entityId}`}
                className="min-w-0 rounded-sm text-sm font-semibold break-words underline-offset-4 hover:text-brand hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                {candidate.name}
              </Link>
            ) : (
              <span className="min-w-0 text-sm font-semibold break-words">{candidate.name}</span>
            )}
            {candidate.kind && (
              <span className="inline-flex h-5 items-center rounded-full bg-secondary px-2 text-[11px] text-secondary-foreground">
                {candidate.kind}
              </span>
            )}
            {isWinner && (
              <span className="inline-flex h-5 items-center rounded-full bg-brand-soft px-2 text-[11px] font-medium text-accent-foreground">
                Recommandé
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {candidate.coverage !== null && (
              <span className="tabular">Couverture : {formatCoverage(candidate.coverage)}</span>
            )}
            {candidate.missing.length > 0 && (
              <span className="break-words text-amber-800 dark:text-amber-300">
                Attributs manquants : {candidate.missing.join(", ")}
              </span>
            )}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <p className="tabular text-base font-semibold">
            {candidate.total !== null ? `${scoreFmt.format(candidate.total)} / 100` : "— / 100"}
          </p>
        </div>
      </div>

      {candidate.hardConstraints.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Contraintes dures">
          {candidate.hardConstraints.map((hc, i) => {
            const cls =
              hc.status === "ok"
                ? "bg-brand-soft text-accent-foreground"
                : hc.status === "violated"
                  ? "bg-destructive/10 text-destructive"
                  : "bg-amber-100 text-amber-950 dark:bg-amber-950/60 dark:text-amber-200";
            const label =
              hc.status === "ok"
                ? "ok"
                : hc.status === "violated"
                  ? "violé"
                  : hc.status === "unknown"
                    ? "inconnu"
                    : hc.status;
            return (
              <li
                key={`${hc.attribute}-${i}`}
                className={cn("inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-[11px]", cls)}
              >
                <span className="font-mono break-all">{hc.attribute}</span>
                {hc.rule && <span className="font-mono break-all opacity-80">{hc.rule}</span>}
                <span className="font-medium">· {label}</span>
              </li>
            );
          })}
        </ul>
      )}

      {candidate.dimensions.length > 0 && (
        <div className="mt-3 grid gap-x-5 gap-y-3 sm:grid-cols-2">
          {candidate.dimensions.map(({ name, data }) => {
            const width =
              data.score === null
                ? 0
                : Math.max(0, Math.min(100, data.score >= 0 && data.score <= 1 ? data.score * 100 : data.score));
            return (
              <div key={name} className="min-w-0">
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs">
                  <span className="font-mono font-medium break-all">{name}</span>
                  <span className="tabular text-muted-foreground">
                    {data.score !== null ? `${scoreFmt.format(width)} / 100` : "—"}
                    {data.weight !== null ? ` · poids ${numFmt.format(data.weight)}` : ""}
                  </span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-secondary" aria-hidden>
                  <div className="h-full rounded-full bg-brand" style={{ width: `${width}%` }} />
                </div>
                {data.attributes.length > 0 && (
                  <ul className="mt-1.5 space-y-1 text-[11px]">
                    {data.attributes.map(({ name: attrName, data: attr }) => (
                      <li key={attrName} className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                        <span className="font-mono break-all text-foreground/80">{attrName}</span>
                        {attr.raw !== null && (
                          <span className="tabular text-foreground">{rawFmt.format(attr.raw)}</span>
                        )}
                        {attr.normalized !== null && (
                          <span className="tabular text-muted-foreground">
                            → {numFmt.format(attr.normalized)}
                          </span>
                        )}
                        {attr.unknown && (
                          <span className="inline-flex items-center rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-950 dark:bg-amber-950/60 dark:text-amber-200">
                            inconnu
                          </span>
                        )}
                        {!attr.unknown && attr.raw === null && attr.normalized === null && (
                          <span className="tabular text-muted-foreground">—</span>
                        )}
                        {attr.direction && (
                          <span className="text-muted-foreground">
                            {attr.direction === "lower"
                              ? "↓ lower"
                              : attr.direction === "higher"
                                ? "↑ higher"
                                : attr.direction}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}

      {(candidate.chosenClaims.length > 0 || candidate.warnings.length > 0) && (
        <details className="group mt-3 rounded-2xl bg-card p-3">
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl text-xs font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
            <ChevronDown
              className="size-3.5 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none"
              aria-hidden
            />
            <span>
              Détails par attribut ({candidate.chosenClaims.length})
              {candidate.warnings.length > 0
                ? ` · ${candidate.warnings.length} avertissement${candidate.warnings.length > 1 ? "s" : ""}`
                : ""}
            </span>
          </summary>

          {candidate.warnings.length > 0 && (
            <ul className="mt-3 space-y-1 rounded-xl bg-amber-50 p-3 text-xs text-amber-950 dark:bg-amber-950/40 dark:text-amber-200">
              {candidate.warnings.map((warning, i) => (
                <li key={`${i}-${warning}`} className="flex items-start gap-1.5">
                  <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  <span className="break-words">{warning}</span>
                </li>
              ))}
            </ul>
          )}

          {candidate.chosenClaims.length > 0 && (
            <ul className="mt-3 space-y-3">
              {candidate.chosenClaims.map(({ name, data }) => {
                const attribute = asString(data.attribute) ?? name;
                const sourceId = asString(data.source_id);
                const sourceTitle = asString(data.source_title) ?? "Source";
                const confidenceRaw = asString(data.confidence);
                const confidenceLabel = confidenceRaw
                  ? CONFIDENCE[confidenceRaw]?.label ?? confidenceRaw
                  : null;
                const evidenceRaw = asString(data.evidence_kind);
                const evidenceLabel = evidenceRaw ? EVIDENCE[evidenceRaw] ?? evidenceRaw : null;
                const sensitivity = asString(data.source_sensitivity);
                const validFromRaw = asString(data.valid_from);
                const validFromLabel = formatDateTime(validFromRaw);
                const quote = asString(data.source_span) ?? asString(data.quote);

                return (
                  <li key={name} className="rounded-xl bg-background p-3 text-xs">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                      <span className="font-mono break-all text-foreground/80">{attribute}</span>
                      <span className="tabular font-medium text-foreground">
                        {formatClaimValue(data)}
                      </span>
                      {confidenceLabel && (
                        <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] text-secondary-foreground">
                          {confidenceLabel}
                        </span>
                      )}
                      {evidenceLabel && (
                        <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] text-secondary-foreground">
                          {evidenceLabel}
                        </span>
                      )}
                    </div>
                    {quote && quote.trim() !== "" && (
                      <blockquote className="mt-2 border-l-2 border-border pl-2 text-pretty text-muted-foreground">
                        {quote}
                      </blockquote>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
                      {sourceId ? (
                        <Link
                          href={`/inbox/${sourceId}`}
                          className="inline-flex min-w-0 items-center gap-1 rounded-sm text-brand underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                        >
                          <Link2 className="size-3 shrink-0" aria-hidden />
                          <span className="truncate">{sourceTitle}</span>
                        </Link>
                      ) : (
                        <span className="break-words">
                          {sourceTitle !== "Source" ? sourceTitle : "Sans source"}
                        </span>
                      )}
                      {sensitivity && <span>Sensibilité : {sensitivity}</span>}
                      {validFromLabel && (
                        <span>
                          Valide depuis le{" "}
                          <time dateTime={validFromRaw ?? undefined}>{validFromLabel}</time>
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </details>
      )}
    </li>
  );
}
