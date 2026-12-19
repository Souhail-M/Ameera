import { ArrowLeft, ChevronDown, ExternalLink, Quote } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ADVICE_TYPES, pct, recurringProblems, totals, type Advice, type AdviceType, type AuditSession } from "@/lib/audit";
import { UUID } from "@/lib/chat";
import { db } from "@/lib/db";
import { cn } from "@/lib/utils";
import { DeleteAudit } from "../delete-audit";

export const dynamic = "force-dynamic";

type Run = { id: string; label: string; model: string; status: string; created_at: Date; habits: Record<string, string[]> };

const OUTCOME: Record<string, string> = {
  atteint: "bg-brand-soft text-accent-foreground",
  partiel: "bg-amber-100 text-amber-950",
  "non atteint": "bg-red-100 text-red-950",
  incertain: "bg-secondary text-secondary-foreground",
};
const TYPE_LABEL = Object.fromEntries(ADVICE_TYPES.map((t) => [t.key, t.label])) as Record<AdviceType, string>;

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-2xl bg-card px-4 py-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="tabular mt-0.5 text-xl font-semibold">{value}</dd>
      {hint && <dd className="text-xs text-muted-foreground">{hint}</dd>}
    </div>
  );
}

function SourceLink({ id, title }: { id: string; title: string }) {
  return (
    <Link href={`/inbox/${id}`} className="font-medium underline decoration-border underline-offset-4 hover:decoration-foreground">
      {title}
    </Link>
  );
}

function AdviceItem({ a, from }: { a: Advice; from?: { id: string; title: string } }) {
  return (
    <li className="space-y-1">
      <p>
        <span className="mr-1.5 inline-flex h-5 items-center rounded-full bg-secondary px-2 text-[11px] text-secondary-foreground">
          {TYPE_LABEL[a.type] ?? a.type}
        </span>
        <span className="font-medium">{a.what}</span>
      </p>
      <p><span className="text-muted-foreground">Pourquoi : </span>{a.why}</p>
      {a.gain && <p><span className="text-muted-foreground">Ce que ça aurait amélioré : </span>{a.gain}</p>}
      {a.source_url && (
        <p>
          <a href={a.source_url} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1.5 font-medium text-brand underline-offset-4 hover:underline">
            <ExternalLink className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{a.source_url.replace(/^https?:\/\/(www\.)?/, "")}</span>
          </a>
        </p>
      )}
      <p className="flex gap-1.5 text-xs text-muted-foreground">
        <Quote className="mt-0.5 size-3 shrink-0" aria-hidden />
        <span>
          « {a.quote} », <SourceLink id={a.source_id} title={a.source_title} />
          {from && (
            <>
              {" "}· <a href={`#s-${from.id}`} className="hover:underline">{from.title}</a>
            </>
          )}
        </span>
      </p>
    </li>
  );
}

const NOTHING = "Rien dans ta base ne va plus loin sur ce problème.";

function Action({ text }: { text?: string }) {
  if (!text) return null;
  return (
    <p className="rounded-2xl bg-brand-soft px-3 py-2 text-accent-foreground">
      <span className="font-medium">À faire : </span>{text}
    </p>
  );
}

export default async function AuditPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ project?: string }>;
}) {
  const [{ id }, { project }] = await Promise.all([params, searchParams]);
  if (!UUID.test(id)) notFound();
  const [runRes, sessRes] = await Promise.all([
    db.query<Run>("SELECT id, label, model, status, created_at, habits FROM audit_runs WHERE id = $1", [id]),
    db.query<AuditSession>(
      `SELECT id, project, session_date::text AS session_date, title, metrics, objective, approach, outcome, problems, advice
         FROM audit_sessions WHERE run_id = $1 ORDER BY project, session_date DESC NULLS LAST`,
      [id],
    ),
  ]);
  const run = runRes.rows[0];
  if (!run) notFound();

  const all = sessRes.rows;
  const projects = [...new Set(all.map((s) => s.project))];
  const scope = project && projects.includes(project) ? project : null;
  const sessions = scope ? all.filter((s) => s.project === scope) : all;
  const t = totals(sessions);
  const habits = run.habits?.[scope ?? (projects.length > 1 ? "_global" : projects[0])] ?? [];
  const recurring = recurringProblems(sessions);

  return (
    <div className="space-y-8">
      <header className="space-y-3">
        <Link href="/audits" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden /> Audits
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight">{run.label}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {run.created_at.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })} · modèle local{" "}
              <code className="text-xs">{run.model}</code>
              {run.status !== "done" && ` · ${run.status === "running" ? "en cours" : "interrompu"}`}
            </p>
          </div>
          <DeleteAudit id={run.id} />
        </div>
        <nav aria-label="Projets" className="flex flex-wrap gap-2 text-sm">
          {[null, ...projects].map((p) => (
            <Link
              key={p ?? "_all"}
              href={p ? `/audits/${run.id}?project=${encodeURIComponent(p)}` : `/audits/${run.id}`}
              aria-current={p === scope ? "page" : undefined}
              className={cn(
                "inline-flex h-8 items-center rounded-full px-3 transition-colors",
                p === scope ? "bg-foreground text-background" : "bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {p ?? "Tous les projets"}
            </Link>
          ))}
        </nav>
      </header>

      <section aria-labelledby="overview" className="space-y-3">
        <h2 id="overview" className="text-lg font-semibold tracking-tight">Vue d&apos;ensemble</h2>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          <Stat label="Sessions" value={t.sessions} hint={`${t.subagents} sous-agents`} />
          <Stat label="Tes messages" value={t.messages} hint={`${pct(t.corrections, t.messages)} % de corrections`} />
          <Stat label="Appels d'outils" value={t.tools} hint={`${pct(t.toolErrors, t.tools)} % en erreur`} />
          <Stat label="Appels répétés" value={t.repeated} hint={t.compactions ? `${t.compactions} compactions` : "relancés à l'identique"} />
          <Stat label="Conseils" value={t.advice} hint="tirés de ta base" />
        </dl>
        <p className="text-sm text-muted-foreground">
          Outils les plus en échec :{" "}
          {t.topFailing.length ? t.topFailing.map(([name, n]) => `${name} (${n})`).join(", ") : "aucun"} · Résultat (avis du modèle) :{" "}
          {Object.entries(t.outcomes).map(([o, n]) => `${n} ${o}`).join(", ")}
        </p>
        {!scope && projects.length > 1 && (
          <div className="overflow-x-auto rounded-2xl bg-card">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  {["Projet", "Sessions", "Corrections", "Erreurs d'outils", "Appels répétés", "Conseils"].map((h) => (
                    <th key={h} scope="col" className="px-4 py-2 font-normal">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="tabular">
                {projects.map((p) => {
                  const pt = totals(all.filter((s) => s.project === p));
                  return (
                    <tr key={p} className="border-t border-border/60">
                      <th scope="row" className="px-4 py-2 text-left font-medium">
                        <Link href={`/audits/${run.id}?project=${encodeURIComponent(p)}`} className="hover:underline">{p}</Link>
                      </th>
                      <td className="px-4 py-2">{pt.sessions}</td>
                      <td className="px-4 py-2">{pct(pt.corrections, pt.messages)} %</td>
                      <td className="px-4 py-2">{pct(pt.toolErrors, pt.tools)} %</td>
                      <td className="px-4 py-2">{pt.repeated}</td>
                      <td className="px-4 py-2">{pt.advice}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {habits.length > 0 && (
        <section aria-labelledby="habits" className="space-y-3">
          <h2 id="habits" className="text-lg font-semibold tracking-tight">Ce qui revient</h2>
          <ul className="list-disc space-y-1 rounded-2xl bg-card py-4 pr-4 pl-9 text-sm">
            {habits.map((h) => <li key={h}>{h}</li>)}
          </ul>
          <p className="text-xs text-muted-foreground">Synthèse du modèle local à partir des problèmes relevés : à vérifier.</p>
        </section>
      )}

      <section aria-labelledby="problems" className="space-y-3">
        <h2 id="problems" className="text-lg font-semibold tracking-tight">Ce qui n&apos;a pas marché</h2>
        <p className="text-sm text-muted-foreground">
          Problèmes mesurés dans tes sessions, avec quoi faire. Les conseils tirés de ta base viennent d&apos;un petit modèle local : à vérifier.
        </p>
        {recurring.length === 0 ? (
          <p className="text-sm text-muted-foreground italic">Aucun problème mesuré.</p>
        ) : (
          <ul className="space-y-3">
            {recurring.map((p) => (
              <li key={p.code} className="space-y-3 rounded-3xl bg-card p-5 text-sm">
                <div>
                  <h3 className="font-semibold tracking-tight">
                    {p.titre}{" "}
                    <span className="tabular text-xs font-normal text-muted-foreground">
                      · {p.sessions.length} session{p.sessions.length > 1 ? "s" : ""}
                    </span>
                  </h3>
                  <p className="text-muted-foreground">{p.pourquoi}</p>
                </div>
                <Action text={p.action} />
                <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
                  {p.sessions.slice(0, 4).map((x) => (
                    <li key={x.id}>
                      <a href={`#s-${x.id}`} className="hover:underline">{x.title}</a> : {x.preuve}
                    </li>
                  ))}
                  {p.sessions.length > 4 && <li>et {p.sessions.length - 4} autres</li>}
                </ul>
                {p.advice.length === 0 ? (
                  <p className="text-muted-foreground italic">{NOTHING}</p>
                ) : (
                  <div className="space-y-2">
                    <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Pistes de ta base</p>
                    <ul className="space-y-3">
                      {p.advice.map((a) => <AdviceItem key={a.source_id} a={a} from={{ id: a.session_id, title: a.session_title }} />)}
                    </ul>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="sessions" className="space-y-3">
        <h2 id="sessions" className="text-lg font-semibold tracking-tight">Sessions</h2>
        <ul className="space-y-2">
          {sessions.map((s) => {
            const m = s.metrics ?? {};
            return (
              <li key={s.id} id={`s-${s.id}`} className="scroll-mt-20">
                <details className="group rounded-2xl bg-card">
                  <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{s.title}</p>
                      <p className="tabular text-xs text-muted-foreground">
                        {s.project} · {s.session_date ?? "?"} · {m.messages_utilisateur ?? 0} messages · {m.erreurs_outils ?? 0}/
                        {m.appels_outils ?? 0} erreurs d&apos;outils · {s.advice.length} conseil{s.advice.length > 1 ? "s" : ""}
                      </p>
                    </div>
                    <span className={cn("inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-xs", OUTCOME[s.outcome ?? "incertain"] ?? OUTCOME.incertain)}>
                      {s.outcome ?? "incertain"}
                    </span>
                    <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
                  </summary>
                  <div className="space-y-5 border-t border-border/60 px-4 py-4 text-sm">
                    <div className="space-y-1">
                      <h3 className="font-semibold">Ce que tu as fait</h3>
                      {s.objective && <p><span className="text-muted-foreground">Objectif : </span>{s.objective}</p>}
                      {s.approach && <p><span className="text-muted-foreground">Démarche : </span>{s.approach}</p>}
                      <p className="tabular text-xs text-muted-foreground">
                        {m.minutes ?? 0} min · {m.messages_de_correction ?? 0} corrections · {m.appels_identiques_repetes ?? 0} appels répétés ·{" "}
                        {m.compactions ? `${m.compactions} compactions · ` : ""}
                        {m.sous_agents ?? 0} sous-agents · {m.fichiers_modifies ?? 0} fichiers modifiés
                        {m.fichier_le_plus_retouche ? `, le plus retouché : ${m.fichier_le_plus_retouche}` : ""}
                      </p>
                    </div>
                    <div className="space-y-3">
                      <h3 className="font-semibold">Ce qui n&apos;a pas marché</h3>
                      {(s.problems ?? []).length === 0 && <p className="text-muted-foreground italic">Rien de mesurable.</p>}
                      {(s.problems ?? []).map((p) => {
                        const advice = s.advice.filter((a) => a.problem === p.code);
                        return (
                          <div key={p.code} className="space-y-2 rounded-2xl bg-background/60 p-3">
                            <p className="font-medium">
                              {p.titre}
                              {p.origine === "modele" && <span className="ml-1.5 text-xs font-normal text-muted-foreground">(relevé par le modèle, à vérifier)</span>}
                            </p>
                            <p className="text-xs text-muted-foreground">Preuve : {p.preuve}</p>
                            {p.pourquoi && <p className="text-muted-foreground">{p.pourquoi}</p>}
                            <Action text={p.action} />
                            {advice.length === 0 ? (
                              <p className="text-muted-foreground italic">{NOTHING}</p>
                            ) : (
                              <div className="space-y-2 pt-1">
                                <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Pistes de ta base</p>
                                <ul className="space-y-3">{advice.map((a) => <AdviceItem key={a.source_id} a={a} />)}</ul>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
