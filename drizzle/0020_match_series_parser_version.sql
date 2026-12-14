ALTER TABLE match_series_evidence ADD COLUMN parser_version INTEGER NOT NULL DEFAULT 1;
UPDATE match_series_evidence SET parser_version=2 WHERE series_id IS NOT NULL;
