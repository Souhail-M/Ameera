-- S7: asynchronous evaluations: run lifecycle/error, explanation audit fields and contradictions.
-- Existing statuses stay draft|published|stale; verified_by_eval must remain false (human review decides).
ALTER TABLE evaluations
  ADD COLUMN run_state text NOT NULL DEFAULT 'done' CHECK (run_state IN ('queued','running','done','error')),
  ADD COLUMN error text,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN explanation_provider text,
  ADD COLUMN model text,
  ADD COLUMN contradictions jsonb NOT NULL DEFAULT '[]';
CREATE INDEX evaluations_cat_profile_idx ON evaluations (category_id, profile, created_at DESC);
