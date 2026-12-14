-- S3: extraction output lives on the source; per-stage state in metadata.enrich ('pending'|'done'|'skipped'|'error: …').
ALTER TABLE sources
  ADD COLUMN summary text,
  ADD COLUMN extracted_at timestamptz;
