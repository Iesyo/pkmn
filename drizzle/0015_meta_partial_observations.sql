-- v2 accepts partial rosters and deduplicates repeated moves. Every v1
-- successful result is unchanged by those two extensions.
ALTER TABLE meta_teams ADD COLUMN observed_slots INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE meta_sets ADD COLUMN duplicate_moves INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
UPDATE meta_teams SET observed_slots=(SELECT COUNT(*) FROM meta_sets s WHERE s.regulation_id=meta_teams.regulation_id AND s.paste_hash=meta_teams.paste_hash) WHERE status='parsed';
--> statement-breakpoint
UPDATE meta_teams SET parser_version=2 WHERE parser_version=1 AND status='parsed' AND observed_slots=6;
