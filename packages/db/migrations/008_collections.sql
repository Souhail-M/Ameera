-- Lists pasted by the user ("10 design repos"): named, split in sections, each item linked to a captured source.
CREATE TABLE collections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  raw_text text, -- what was pasted, so nothing the parser ignored is lost
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE collection_items (
  collection_id uuid NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  source_id uuid NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  section text NOT NULL DEFAULT '',
  title text NOT NULL,
  note text NOT NULL DEFAULT '',
  ord int NOT NULL,
  PRIMARY KEY (collection_id, source_id)
);
CREATE INDEX collection_items_source_idx ON collection_items (source_id);
