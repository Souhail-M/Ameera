/** Session audits (tools/session-audit): pure aggregation for the Audits panel. No app imports. */

export type AdviceType = "agent" | "skill" | "outil" | "pratique";
export type Advice = {
  type: AdviceType;
  advice: string;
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
  appels_identiques_repetes: number;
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
  outcome: string | null;
  difficulties: string[];
  advice: Advice[];
};

export const ADVICE_TYPES: { key: AdviceType; label: string; hint: string }[] = [
  { key: "agent", label: "Agents et sous-agents", hint: "À déléguer ou à lancer en parallèle" },
  { key: "skill", label: "Skills", hint: "À installer dans ton agent" },
  { key: "outil", label: "Outils", hint: "Bibliothèques, CLI, services" },
  { key: "pratique", label: "Bonnes pratiques", hint: "Ce que tu aurais pu mettre en place" },
];

export const pct = (part: number, whole: number) => (whole ? Math.round((100 * part) / whole) : 0);

export function totals(sessions: AuditSession[]) {
  const t = { sessions: sessions.length, messages: 0, corrections: 0, tools: 0, toolErrors: 0, repeated: 0, subagents: 0, advice: 0 };
  const failing: Record<string, number> = {};
  const outcomes: Record<string, number> = {};
  for (const s of sessions) {
    const m = s.metrics ?? {};
    t.messages += m.messages_utilisateur ?? 0;
    t.corrections += m.messages_de_correction ?? 0;
    t.tools += m.appels_outils ?? 0;
    t.toolErrors += m.erreurs_outils ?? 0;
    t.repeated += m.appels_identiques_repetes ?? 0;
    t.subagents += m.sous_agents ?? 0;
    t.advice += s.advice.length;
    for (const [name, n] of Object.entries(m.outils_en_echec ?? {})) failing[name] = (failing[name] ?? 0) + n;
    const o = s.outcome ?? "incertain";
    outcomes[o] = (outcomes[o] ?? 0) + 1;
  }
  const topFailing = Object.entries(failing).sort((a, b) => b[1] - a[1]).slice(0, 5);
  return { ...t, topFailing, outcomes };
}

export type AdviceGroup = {
  source_id: string;
  source_title: string;
  source_url: string | null;
  items: { advice: string; quote: string; session_id: string; session_title: string }[];
};

/** Advice of one type, grouped by the AMEERA source that justifies it, most cited first. */
export function adviceBySource(sessions: AuditSession[], type: AdviceType): AdviceGroup[] {
  const groups = new Map<string, AdviceGroup>();
  for (const s of sessions) {
    for (const a of s.advice) {
      if (a.type !== type) continue;
      const g = groups.get(a.source_id) ?? { source_id: a.source_id, source_title: a.source_title, source_url: a.source_url, items: [] };
      if (!g.items.some((i) => i.advice === a.advice)) g.items.push({ advice: a.advice, quote: a.quote, session_id: s.id, session_title: s.title });
      groups.set(a.source_id, g);
    }
  }
  return [...groups.values()].sort((a, b) => b.items.length - a.items.length);
}
