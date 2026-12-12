CREATE TABLE IF NOT EXISTS match_series_evidence (
  match_id TEXT PRIMARY KEY NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  series_id TEXT,
  game INTEGER CHECK(game BETWEEN 1 AND 3),
  checked_at TEXT NOT NULL,
  CHECK((series_id IS NULL AND game IS NULL) OR (series_id IS NOT NULL AND game IS NOT NULL))
);
