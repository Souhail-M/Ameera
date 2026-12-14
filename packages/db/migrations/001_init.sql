-- AMEERA schema v2 (plan cerith-v2.md §5). Applied once, in order, by the worker at boot.
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

CREATE TYPE sensitivity AS ENUM ('public', 'private', 'secret');

-- unaccent() is STABLE; generated columns need IMMUTABLE.
CREATE FUNCTION immutable_unaccent(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT public.unaccent('public.unaccent', $1) $$;

CREATE TABLE projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  description text,
  constraints jsonb NOT NULL DEFAULT '{}',
  sensitivity sensitivity NOT NULL DEFAULT 'private',
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('url','pdf','image','text','repo','note')),
  url text,
  canonical_url text,
  title text,
  author text,
  published_at timestamptz,
  content_text text,
  language text,
  content_hash text,
  simhash bigint,
  snapshot_path text,
  status text NOT NULL DEFAULT 'captured' CHECK (status IN
    ('captured','processing','needs_review','accepted','rejected','failed','superseded')),
  error text,
  scope text NOT NULL DEFAULT 'resource' CHECK (scope IN ('personal','general','resource','project','operational')),
  sensitivity sensitivity NOT NULL DEFAULT 'private',
  project_id uuid REFERENCES projects(id),
  channel text NOT NULL DEFAULT 'web',
  metadata jsonb NOT NULL DEFAULT '{}',
  fts tsvector GENERATED ALWAYS AS (
    to_tsvector('simple', immutable_unaccent(coalesce(title,'') || ' ' || coalesce(content_text,'')))
  ) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sources_status_idx ON sources (status, created_at DESC);
CREATE INDEX sources_hash_idx ON sources (content_hash);
CREATE INDEX sources_canonical_idx ON sources (canonical_url);
CREATE INDEX sources_fts_idx ON sources USING gin (fts);

CREATE TABLE source_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES sources(id),
  ord int NOT NULL,
  text text NOT NULL,
  token_count int,
  embedding vector(768),
  embedding_model text,
  embedding_dim int,
  embedding_version text,
  metadata jsonb NOT NULL DEFAULT '{}',
  fts tsvector GENERATED ALWAYS AS (to_tsvector('simple', immutable_unaccent(text))) STORED
);
CREATE INDEX source_chunks_src_idx ON source_chunks (source_id, ord);
CREATE INDEX source_chunks_fts_idx ON source_chunks USING gin (fts);
CREATE INDEX source_chunks_vec_idx ON source_chunks USING hnsw (embedding vector_cosine_ops);

CREATE TABLE entities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  canonical_name text NOT NULL,
  slug text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('model','tool','api','app','repo','concept','provider','person','org',
    'agent','subagent','skill','workflow','mcp_server','prompt')),
  description text,
  aliases text[] NOT NULL DEFAULT '{}',
  metadata jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','accepted','merged','rejected')),
  merged_into_id uuid REFERENCES entities(id), -- Q12: claims follow this pointer on read, never rewritten
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX entities_name_trgm_idx ON entities USING gin (canonical_name gin_trgm_ops);

CREATE TABLE claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id uuid NOT NULL REFERENCES entities(id),
  attribute text NOT NULL,
  value_text text,
  value_num double precision,
  unit text,
  conditions jsonb NOT NULL DEFAULT '{}',
  source_id uuid REFERENCES sources(id),
  source_span text,
  evidence_kind text NOT NULL CHECK (evidence_kind IN ('vendor_claim','docs','independent_benchmark','user_eval','inference')),
  confidence text NOT NULL CHECK (confidence IN ('low','medium','high')),
  valid_from timestamptz,
  valid_to timestamptz,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','superseded','disputed','rejected')),
  superseded_by_id uuid REFERENCES claims(id)
);
CREATE INDEX claims_entity_attr_idx ON claims (entity_id, attribute, status);

CREATE TABLE source_entities (source_id uuid REFERENCES sources(id), entity_id uuid REFERENCES entities(id),
  PRIMARY KEY (source_id, entity_id));
CREATE TABLE entity_relations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id uuid NOT NULL REFERENCES entities(id),
  predicate text NOT NULL,
  object_id uuid NOT NULL REFERENCES entities(id),
  source_id uuid REFERENCES sources(id),
  confidence text NOT NULL DEFAULT 'low'
);

CREATE TABLE themes (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, slug text NOT NULL UNIQUE,
  summary text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE theme_sources (theme_id uuid REFERENCES themes(id), source_id uuid REFERENCES sources(id),
  PRIMARY KEY (theme_id, source_id));
CREATE TABLE theme_entities (theme_id uuid REFERENCES themes(id), entity_id uuid REFERENCES entities(id),
  PRIMARY KEY (theme_id, entity_id));

-- Q20/Q24/Q25: criteria = one Markdown+YAML document per category, immutable revisions.
CREATE TABLE categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  description text,
  criteria_sensitivity sensitivity NOT NULL DEFAULT 'public',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE criteria_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid NOT NULL REFERENCES categories(id),
  body_md text NOT NULL,
  parsed jsonb, -- validated YAML frontmatter, filled by the app on save
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX criteria_revisions_cat_idx ON criteria_revisions (category_id, created_at DESC);

-- Q29: entity <-> category, proposed by the LLM, accepted in review.
CREATE TABLE category_entities (
  category_id uuid REFERENCES categories(id),
  entity_id uuid REFERENCES entities(id),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','accepted','rejected')),
  PRIMARY KEY (category_id, entity_id)
);

CREATE TABLE evaluations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid NOT NULL REFERENCES categories(id),
  criteria_revision_id uuid NOT NULL REFERENCES criteria_revisions(id),
  profile text NOT NULL,
  candidate_entity_ids uuid[] NOT NULL,
  scores jsonb NOT NULL DEFAULT '{}',
  verdict text NOT NULL CHECK (verdict IN ('keep','switch','test','insufficient_data')),
  rationale text,
  evidence_source_ids uuid[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','stale')),
  verified_by_eval boolean NOT NULL DEFAULT false,
  confidence text,
  valid_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Q26: table kept, no UI in v1.
CREATE TABLE decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid REFERENCES projects(id),
  category_id uuid REFERENCES categories(id),
  evaluation_id uuid REFERENCES evaluations(id),
  choice_entity_id uuid REFERENCES entities(id),
  rationale text,
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','accepted','rejected','superseded')),
  decided_at timestamptz
);

CREATE TABLE artifacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('skill','rule','reference')),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  version int NOT NULL DEFAULT 1,
  body_md text NOT NULL DEFAULT '',
  frontmatter jsonb NOT NULL DEFAULT '{}',
  source_ids uuid[] NOT NULL DEFAULT '{}',
  entity_ids uuid[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','exported','retired')),
  export_path text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE artifact_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  artifact_id uuid NOT NULL REFERENCES artifacts(id),
  version int NOT NULL,
  body_md text NOT NULL,
  frontmatter jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (artifact_id, version)
);

CREATE TABLE project_sources (project_id uuid REFERENCES projects(id), source_id uuid REFERENCES sources(id),
  PRIMARY KEY (project_id, source_id));
CREATE TABLE project_entities (project_id uuid REFERENCES projects(id), entity_id uuid REFERENCES entities(id),
  PRIMARY KEY (project_id, entity_id));

-- Q11
CREATE TABLE chat_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid REFERENCES projects(id),
  title text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES chat_sessions(id),
  role text NOT NULL CHECK (role IN ('user','assistant')),
  content text NOT NULL,
  cited_chunk_ids uuid[] NOT NULL DEFAULT '{}',
  llm_provider text, -- audit: which model saw this turn (Q2)
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Q10: queue with lease. Worker claims with FOR UPDATE SKIP LOCKED; locks older than 15 min are reclaimed.
CREATE TABLE jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  dedup_key text UNIQUE, -- fetch: source_id+type ; post-fetch jobs add content_hash
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed','dead')),
  attempts int NOT NULL DEFAULT 0,
  run_after timestamptz NOT NULL DEFAULT now(),
  locked_by text,
  locked_at timestamptz,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX jobs_ready_idx ON jobs (status, run_after);

CREATE TABLE runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid REFERENCES jobs(id),
  provider text NOT NULL,
  model text NOT NULL,
  tokens_in int, tokens_out int,
  cost_eur numeric(10,4) NOT NULL DEFAULT 0,
  latency_ms int,
  status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE settings (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
