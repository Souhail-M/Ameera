-- S6: chat turns are generated asynchronously by the worker, so a message has a lifecycle.
-- metadata carries what the UI renders without re-joining: {model, elapsed_s, retrieved,
-- citations:[{n,chunk_id,source_id,title,url,sensitivity,snippet}], secret_links:[{source_id,title,url}]}.
ALTER TABLE chat_messages
  ADD COLUMN status text NOT NULL DEFAULT 'done' CHECK (status IN ('pending','done','error')),
  ADD COLUMN error text,
  ADD COLUMN metadata jsonb NOT NULL DEFAULT '{}';
CREATE INDEX chat_messages_session_idx ON chat_messages (session_id, created_at);
ALTER TABLE chat_sessions ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX chat_sessions_recent_idx ON chat_sessions (updated_at DESC);
