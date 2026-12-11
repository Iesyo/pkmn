CREATE TABLE IF NOT EXISTS replay_analyses (
  id TEXT PRIMARY KEY NOT NULL,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending','completed','error','cancelled')),
  config_json TEXT NOT NULL,
  state_json TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS replay_analyses_match_idx ON replay_analyses(match_id, created_at DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS replay_analyses_pending_idx ON replay_analyses(match_id) WHERE status = 'pending';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS replay_analysis_chunks (
  analysis_id TEXT NOT NULL REFERENCES replay_analyses(id) ON DELETE CASCADE,
  part INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (analysis_id, part)
);
