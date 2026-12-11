-- Public competitive corpus; never shares tables with personal teams.
CREATE TABLE IF NOT EXISTS meta_regulations (
  id TEXT PRIMARY KEY NOT NULL,
  label TEXT NOT NULL,
  sheet_gid TEXT NOT NULL DEFAULT '',
  catalog_fetched_at TEXT,
  featured_available INTEGER NOT NULL DEFAULT 0 CHECK (featured_available IN (0,1))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS meta_pastes (
  hash TEXT PRIMARY KEY NOT NULL,
  raw TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS meta_paste_urls (
  url TEXT PRIMARY KEY NOT NULL,
  paste_hash TEXT REFERENCES meta_pastes(hash),
  attempts INTEGER NOT NULL DEFAULT 0,
  retry_after TEXT,
  last_error TEXT,
  fetched_at TEXT
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS meta_publications (
  regulation_id TEXT NOT NULL REFERENCES meta_regulations(id),
  source_id TEXT NOT NULL,
  paste_url TEXT REFERENCES meta_paste_urls(url),
  player_name TEXT NOT NULL,
  owner TEXT NOT NULL,
  tournament TEXT NOT NULL,
  rank TEXT NOT NULL,
  date_shared TEXT NOT NULL,
  featured INTEGER CHECK (featured IN (0,1)),
  featured_category TEXT,
  has_published_points INTEGER NOT NULL CHECK (has_published_points IN (0,1)),
  metadata_json TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (regulation_id, source_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS meta_publications_paste_idx ON meta_publications(paste_url);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS meta_publications_date_idx ON meta_publications(regulation_id, date_shared);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS meta_publication_pastes (
  regulation_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  paste_url TEXT NOT NULL REFERENCES meta_paste_urls(url),
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (regulation_id, source_id, paste_url),
  FOREIGN KEY (regulation_id, source_id) REFERENCES meta_publications(regulation_id, source_id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS meta_publication_roster (
  regulation_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  slot INTEGER NOT NULL CHECK (slot BETWEEN 1 AND 6),
  species TEXT NOT NULL,
  species_id TEXT NOT NULL,
  PRIMARY KEY (regulation_id, source_id, slot),
  FOREIGN KEY (regulation_id, source_id) REFERENCES meta_publications(regulation_id, source_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS meta_roster_species_idx ON meta_publication_roster(regulation_id, species_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS meta_teams (
  regulation_id TEXT NOT NULL REFERENCES meta_regulations(id),
  paste_hash TEXT NOT NULL REFERENCES meta_pastes(hash),
  parser_version INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('parsed','error')),
  error TEXT,
  parsed_at TEXT NOT NULL,
  PRIMARY KEY (regulation_id, paste_hash)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS meta_sets (
  regulation_id TEXT NOT NULL,
  paste_hash TEXT NOT NULL,
  slot INTEGER NOT NULL CHECK (slot BETWEEN 1 AND 6),
  species TEXT NOT NULL,
  species_id TEXT NOT NULL,
  item TEXT,
  ability TEXT,
  nature TEXT,
  level INTEGER,
  tera_type TEXT,
  points_kind TEXT CHECK (points_kind IN ('SP','EV')),
  points_raw TEXT,
  hp INTEGER, atk INTEGER, def INTEGER, spa INTEGER, spd INTEGER, spe INTEGER,
  points_valid INTEGER NOT NULL CHECK (points_valid IN (0,1)),
  moves_count INTEGER NOT NULL CHECK (moves_count BETWEEN 0 AND 4),
  PRIMARY KEY (regulation_id, paste_hash, slot),
  FOREIGN KEY (regulation_id, paste_hash) REFERENCES meta_teams(regulation_id, paste_hash) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS meta_sets_species_idx ON meta_sets(regulation_id, species_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS meta_set_moves (
  regulation_id TEXT NOT NULL,
  paste_hash TEXT NOT NULL,
  slot INTEGER NOT NULL,
  position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 4),
  move TEXT NOT NULL,
  move_id TEXT NOT NULL,
  PRIMARY KEY (regulation_id, paste_hash, slot, position),
  FOREIGN KEY (regulation_id, paste_hash, slot) REFERENCES meta_sets(regulation_id, paste_hash, slot) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS meta_moves_id_idx ON meta_set_moves(regulation_id, move_id);
