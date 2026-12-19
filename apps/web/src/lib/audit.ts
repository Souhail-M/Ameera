/** Session audits (tools/session-audit): pure aggregation for the Audits panel. No app imports. */

export type AdviceType = "agent" | "skill" | "outil" | "pratique";
/** A problem the code measured (origine "mesure") or the local model noticed in the user's messages ("modele"). */
export type Problem = { code: string; titre: string; preuve: string; pourquoi: string; action?: string; origine: "mesure" | "modele" };
/** What the user should have set up for one problem, justified by a sentence of an AMEERA source. */
export type Advice = {
  problem: string;
  type: AdviceType;
  what: string;
  why: string;
  gain: string;
  quote: string;
  source_id: string;
  source_title: string;
  source_url: string | null;
};
export type Metrics = Partial<{
  minutes: number;
  messages_utilisateur: number;
  messages_de_correction: number;
  appels_outils: number;
  erreurs_outils: number;
  outils_en_echec: Record<string, number>;
  erreurs_par_type: Record<string, number>;
  appels_identiques_repetes: number;
  compactions: number;
  contexte_fixe: number;
  fichiers_modifies: number;
  fichier_le_plus_retouche: string;
  sous_agents: number;
}>;
export type AuditSession = {
  id: string;
  project: string;
  session_date: string | null;
  title: string;
  metrics: Metrics;
  objective: string | null;
  approach: string | null;
  outcome: string | null;
  problems: Problem[];
  advice: Advice[];
};

export const ADVICE_TYPES: { key: AdviceType; label: string }[] = [
  { key: "agent", label: "Agent" },
  { key: "skill", label: "Skill" },
  { key: "outil", label: "Outil" },
  { key: "pratique", label: "Pratique" },
];

export const pct = (part: number, whole: number) => (whole ? Math.round((100 * part) / whole) : 0);

export function totals(sessions: AuditSession[]) {
  const t = { sessions: sessions.length, messages: 0, corrections: 0, tools: 0, toolErrors: 0, repeated: 0, compactions: 0, subagents: 0, advice: 0 };
  const failing: Record<string, number> = {};
  const outcomes: Record<string, number> = {};
  for (const s of sessions) {
    const m = s.metrics ?? {};
    t.messages += m.messages_utilisateur ?? 0;
    t.corrections += m.messages_de_correction ?? 0;
    t.tools += m.appels_outils ?? 0;
    t.toolErrors += m.erreurs_outils ?? 0;
    t.repeated += m.appels_identiques_repetes ?? 0;
    t.compactions += m.compactions ?? 0;
    t.subagents += m.sous_agents ?? 0;
    t.advice += s.advice.length;
    for (const [name, n] of Object.entries(m.outils_en_echec ?? {})) failing[name] = (failing[name] ?? 0) + n;
    const o = s.outcome ?? "incertain";
    outcomes[o] = (outcomes[o] ?? 0) + 1;
  }
  const topFailing = Object.entries(failing).sort((a, b) => b[1] - a[1]).slice(0, 5);
  return { ...t, topFailing, outcomes };
}

export type RecurringProblem = {
  code: string;
  titre: string;
  pourquoi: string;
  action: string;
  sessions: { id: string; title: string; preuve: string }[];
  advice: (Advice & { session_id: string; session_title: string })[];
};

/** Measured problems across sessions, most frequent first, each with the distinct advice (one per source) given for it. */
export function recurringProblems(sessions: AuditSession[]): RecurringProblem[] {
  const out = new Map<string, RecurringProblem>();
  for (const s of sessions) {
    for (const p of s.problems ?? []) {
      if (p.origine !== "mesure") continue;
      const r = out.get(p.code) ?? { code: p.code, titre: p.titre, pourquoi: p.pourquoi, action: p.action ?? "", sessions: [], advice: [] };
      r.sessions.push({ id: s.id, title: s.title, preuve: p.preuve });
      for (const a of s.advice) {
        if (a.problem === p.code && !r.advice.some((x) => x.source_id === a.source_id)) r.advice.push({ ...a, session_id: s.id, session_title: s.title });
      }
      out.set(p.code, r);
    }
  }
  return [...out.values()].sort((a, b) => b.sessions.length - a.sessions.length);
}
