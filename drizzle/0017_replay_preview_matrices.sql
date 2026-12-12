-- Separate opening matrix, tied to a specific immutable analysis revision.
CREATE TABLE IF NOT EXISTS replay_preview_matrices (
  analysis_id TEXT PRIMARY KEY NOT NULL REFERENCES replay_analyses(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK(status IN ('pending','completed','error','cancelled')),
  payload TEXT,
  created_at TEXT NOT NULL
);
