"use client";

import {
  Check,
  ChevronDown,
  History,
  LoaderCircle,
  Lock,
  RotateCcw,
  Save,
  ShieldAlert,
  TriangleAlert,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { Stagger, StaggerItem } from "@/components/motion";
import { Button } from "@/components/ui/button";
import { MAX_CRITERIA_BODY_LENGTH, parseCriteriaDocument, type ParsedCriteria } from "@/lib/criteria";
import { saveCriteriaRevision } from "./actions";

export type CriteriaRevision = {
  id: string;
  body: string;
  createdAt: string; // ISO
  number: number;
};

export type CriteriaCategory = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  sensitivity: string; // public | private | secret
  parsed: ParsedCriteria | null;
  latest: CriteriaRevision;
  revisions: CriteriaRevision[]; // newest first, includes latest
};

const dateFmt = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" });
const numFmt = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 6 });

const formatDate = (iso: string) => dateFmt.format(new Date(iso));
const formatNum = (n: number) => numFmt.format(n);

export function CriteriaEditor({ categories }: { categories: CriteriaCategory[] }) {
  if (categories.length === 0) {
    return (
      <p className="rounded-3xl bg-card p-5 text-sm text-muted-foreground">
        Aucune catégorie de critères pour l&apos;instant.
      </p>
    );
  }

  return (
    <Stagger className="space-y-5">
      {categories.map((category) => (
        <StaggerItem key={category.id}>
          <CriteriaCard category={category} />
        </StaggerItem>
      ))}
    </Stagger>
  );
}

function CriteriaCard({ category }: { category: CriteriaCategory }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const latest = category.latest;

  // The draft belongs to its baseline revision: when a new revision becomes the latest
  // (after refresh), the stale draft is ignored and the new latest body is shown.
  const [draftState, setDraftState] = useState<{ revisionId: string; body: string } | null>(null);
  const draft = draftState?.revisionId === latest.id ? draftState.body : latest.body;
  const setDraft = (body: string) => setDraftState({ revisionId: latest.id, body });

  // Guard against a double save in the short window between the action response and
  // the refreshed props carrying the newly created revision.
  const [savedGuard, setSavedGuard] = useState<{
    baselineId: string;
    revisionId: string;
    body: string;
  } | null>(null);
  const guardBody =
    savedGuard && (latest.id === savedGuard.baselineId || latest.id === savedGuard.revisionId)
      ? savedGuard.body
      : null;

  const result = useMemo(() => parseCriteriaDocument(draft), [draft]);
  const tooLong = draft.length > MAX_CRITERIA_BODY_LENGTH;
  const lengthError = tooLong
    ? `Le document dépasse la limite de 50 000 caractères (${draft.length} caractères).`
    : null;
  const errors = result.ok
    ? lengthError
      ? [lengthError]
      : []
    : lengthError
      ? [...result.errors, lengthError]
      : result.errors;
  const valid = result.ok && !tooLong;
  const parsed = valid && result.ok ? result.parsed : null;
  const unchanged = draft === latest.body || draft === guardBody;
  const canSave = valid && !unchanged && !pending;

  const inputId = `criteria-doc-${category.id}`;
  const errorId = `criteria-errors-${category.id}`;
  const summaryId = `criteria-summary-${category.id}`;
  const titleId = `criteria-title-${category.id}`;

  const save = () => {
    if (!canSave) return;
    const baselineId = latest.id;
    const bodyToSave = draft;
    startTransition(async () => {
      const res = await saveCriteriaRevision(category.id, bodyToSave);
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      setSavedGuard({ baselineId, revisionId: res.revisionId, body: bodyToSave });
      toast.success("Révision enregistrée. Les évaluations existantes sont marquées à revoir.");
      router.refresh();
    });
  };

  return (
    <article aria-labelledby={titleId} aria-busy={pending} className="rounded-3xl bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={titleId} className="text-lg font-semibold tracking-tight">
            {category.name}
          </h2>
          {category.description && (
            <p className="mt-0.5 text-pretty text-sm text-muted-foreground">{category.description}</p>
          )}
          <p className="mt-1 text-xs text-muted-foreground">
            Slug : <code className="font-mono text-foreground/80">{category.slug}</code> — le champ{" "}
            <code className="font-mono text-foreground/80">category</code> du YAML doit correspondre.
          </p>
        </div>

        {category.sensitivity === "public" ? (
          <span
            role="note"
            className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-950 dark:bg-amber-950/60 dark:text-amber-200"
          >
            <ShieldAlert className="size-3.5 shrink-0" aria-hidden />
            <span>public — peut être envoyé à Gemini</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-2.5 py-1 text-xs text-secondary-foreground">
            <Lock className="size-3.5 shrink-0" aria-hidden />
            <span>{category.sensitivity}</span>
          </span>
        )}
      </div>

      <div className="mt-4 space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <label htmlFor={inputId} className="text-sm font-medium">
            Document de critères{" "}
            <span className="font-normal text-muted-foreground">(YAML entre --- puis prose Markdown)</span>
          </label>
          <span
            className={
              tooLong
                ? "text-xs text-destructive tabular"
                : "text-xs text-muted-foreground tabular"
            }
          >
            {draft.length} / 50 000 caractères
          </span>
        </div>
        <textarea
          id={inputId}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          readOnly={pending}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          rows={18}
          aria-invalid={!valid}
          aria-describedby={errors.length > 0 ? errorId : undefined}
          className="flex min-h-[22rem] w-full resize-y rounded-2xl border border-input bg-background px-3.5 py-3 font-mono text-[13px] leading-relaxed text-foreground transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40"
        />
      </div>

      {errors.length > 0 ? (
        <div
          id={errorId}
          role="alert"
          className="mt-3 rounded-2xl border border-destructive/25 bg-destructive/10 p-4 text-sm text-destructive"
        >
          <div className="flex items-start gap-2">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div className="min-w-0">
              <p className="font-medium">
                Document invalide ({errors.length} erreur{errors.length > 1 ? "s" : ""})
              </p>
              <ul className="mt-1.5 list-disc space-y-1 pl-5">
                {errors.map((err, i) => (
                  <li key={`${i}-${err}`} className="break-words">
                    {err}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      ) : parsed ? (
        <div id={summaryId} className="mt-3 rounded-2xl bg-background p-4 text-sm">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="inline-flex items-center gap-1.5 font-medium text-accent-foreground">
              <Check className="size-4 text-brand" aria-hidden />
              Document valide
            </span>
            <span className="text-muted-foreground">
              Pénalité si valeur inconnue :{" "}
              <span className="font-medium text-foreground tabular">{formatNum(parsed.unknown_penalty)}</span>
            </span>
            {result.ok && result.prose.trim() === "" && (
              <span className="rounded-full bg-secondary px-2 py-0.5 text-xs text-muted-foreground">
                prose vide (autorisé)
              </span>
            )}
          </div>

          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <section aria-label="Dimensions et attributs attendus">
              <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                Dimensions &amp; attributs attendus
              </h3>
              <ul className="mt-2 space-y-2.5">
                {Object.entries(parsed.dimensions).map(([name, dim]) => (
                  <li key={name}>
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                      <span className="font-mono text-[13px] font-medium">{name}</span>
                      <span className="text-xs text-muted-foreground tabular">
                        poids {formatNum(dim.weight)}
                      </span>
                    </div>
                    <ul className="mt-1 flex flex-wrap gap-1">
                      {dim.attributes.map((attr) => (
                        <li
                          key={attr.name}
                          className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 font-mono text-[11px] text-secondary-foreground"
                        >
                          {attr.name}
                          <span className="font-sans text-muted-foreground">
                            {attr.direction === "lower" ? "↓ lower" : "↑ higher"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </section>

            <section aria-label="Profils et contraintes">
              <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Profils</h3>
              <ul className="mt-2 space-y-2">
                {Object.entries(parsed.profiles).map(([name, weights]) => (
                  <li key={name}>
                    <span className="font-mono text-[13px] font-medium">{name}</span>
                    <p className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                      {Object.entries(weights).map(([dim, weight]) => (
                        <span key={dim} className="tabular">
                          <span className="font-mono text-foreground/80">{dim}</span> {formatNum(weight)}
                        </span>
                      ))}
                    </p>
                  </li>
                ))}
              </ul>

              {parsed.hard_constraints.length > 0 && (
                <div className="mt-4">
                  <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    Contraintes dures
                  </h3>
                  <ul className="mt-1.5 space-y-1 text-xs">
                    {parsed.hard_constraints.map((hc, i) => (
                      <li key={`${hc.attribute}-${i}`} className="flex flex-wrap gap-x-1.5">
                        <span className="font-mono text-foreground/80">{hc.attribute}</span>
                        <span className="font-mono text-muted-foreground">{hc.rule}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          </div>
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-pretty text-sm text-muted-foreground" aria-live="polite">
          {pending
            ? "Enregistrement en cours…"
            : errors.length > 0
              ? "Corrige les erreurs pour pouvoir enregistrer."
              : unchanged
                ? "Identique à la révision actuelle : aucune modification à enregistrer."
                : "Modifications non enregistrées. L'enregistrement crée une révision immuable et marque les évaluations à revoir."}
        </p>
        <Button type="button" onClick={save} disabled={!canSave} className="min-w-44 px-4">
          {pending ? <LoaderCircle className="animate-spin" aria-hidden /> : <Save aria-hidden />}
          {pending ? "Enregistrement…" : "Enregistrer la révision"}
        </Button>
      </div>

      <details className="group mt-4 rounded-2xl bg-background p-3 sm:p-4">
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl text-sm font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
          <History className="size-4 shrink-0" aria-hidden />
          <span>Révisions ({category.revisions.length}) · immuables</span>
          <ChevronDown
            className="ml-auto size-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none"
            aria-hidden
          />
        </summary>
        <p className="mt-3 text-pretty text-xs text-muted-foreground">
          Chaque enregistrement crée une nouvelle révision ; les précédentes ne sont jamais modifiées.
          Charger une ancienne révision la recopie dans l&apos;éditeur : il faudra l&apos;enregistrer pour créer
          une nouvelle révision.
        </p>
        <ol className="mt-3 space-y-1.5">
          {category.revisions.map((rev, index) => (
            <li
              key={rev.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-card px-3 py-2"
            >
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-sm font-medium tabular">Révision {rev.number}</span>
                {index === 0 && (
                  <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs font-medium text-accent-foreground">
                    Actuelle
                  </span>
                )}
                <time dateTime={rev.createdAt} className="text-xs text-muted-foreground tabular">
                  {formatDate(rev.createdAt)}
                </time>
              </div>
              {index > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() => setDraft(rev.body)}
                  aria-label={`Charger cette révision (révision ${rev.number})`}
                >
                  <RotateCcw aria-hidden />
                  Charger cette révision
                </Button>
              )}
            </li>
          ))}
        </ol>
      </details>
    </article>
  );
}
