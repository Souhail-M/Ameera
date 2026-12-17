-- Session audits (tools/session-audit): coding-agent sessions reviewed by the local model, advice grounded in AMEERA.
-- Private by construction: never chunked, searched, sent to a cloud model or returned by the agent API.
CREATE TABLE audit_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label text NOT NULL,
  model text NOT NULL,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','done','error')),
  habits jsonb NOT NULL DEFAULT '{}', -- {project: [sentence, ...], "_global": [...]}
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE TABLE audit_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES audit_runs(id) ON DELETE CASCADE,
  project text NOT NULL,
  session_date date,
  title text NOT NULL,
  metrics jsonb NOT NULL,
  objective text,
  outcome text,
  difficulties jsonb NOT NULL DEFAULT '[]',
  advice jsonb NOT NULL DEFAULT '[]', -- [{type, advice, quote, source_id, source_title, source_url}]
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_sessions_run_idx ON audit_sessions (run_id, project, session_date DESC);
