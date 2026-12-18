-- Audits: what the developer did and the problems the code proved, each advice item now tied to one of them.
ALTER TABLE audit_sessions
  ADD COLUMN IF NOT EXISTS approach text,
  ADD COLUMN IF NOT EXISTS problems jsonb NOT NULL DEFAULT '[]';
