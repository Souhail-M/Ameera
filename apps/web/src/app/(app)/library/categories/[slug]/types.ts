/** Serializable evaluation row handed to the client component (dates are ISO strings, jsonb is plain JSON). */
export type EvaluationDTO = {
  id: string;
  profile: string;
  criteria_revision_id: string;
  status: string; // draft | published | stale
  run_state: string; // queued | running | done | error
  error: string | null;
  verdict: string; // keep | switch | test | insufficient_data
  confidence: string | null;
  rationale: string | null;
  scores: unknown;
  contradictions: unknown;
  explanation_provider: string | null;
  model: string | null;
  candidate_entity_ids: string[];
  verified_by_eval: boolean;
  created_at: string;
  updated_at: string | null;
  stale: boolean;
};

export type AcceptedCandidate = {
  id: string;
  name: string;
  slug: string;
  kind: string;
};
