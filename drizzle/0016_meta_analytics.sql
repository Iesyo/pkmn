-- Versioned materialized analytics responses. The corpus stays authoritative.
ALTER TABLE meta_regulations ADD COLUMN analytics_revision INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE meta_analytics_cache (
  regulation_id TEXT NOT NULL REFERENCES meta_regulations(id) ON DELETE CASCADE,
  cohort TEXT NOT NULL CHECK (cohort IN ('all','featured','events')),
  species_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  algorithm INTEGER NOT NULL,
  payload TEXT NOT NULL,
  built_at TEXT NOT NULL,
  PRIMARY KEY(regulation_id,cohort,species_id)
);
--> statement-breakpoint
CREATE TRIGGER meta_analytics_catalog_changed AFTER UPDATE OF catalog_fetched_at ON meta_regulations
BEGIN
  UPDATE meta_regulations SET analytics_revision=analytics_revision+1 WHERE id=NEW.id;
END;
--> statement-breakpoint
CREATE TRIGGER meta_analytics_publication_insert AFTER INSERT ON meta_publications
BEGIN
  UPDATE meta_regulations SET analytics_revision=analytics_revision+1 WHERE id=NEW.regulation_id;
END;
--> statement-breakpoint
CREATE TRIGGER meta_analytics_publication_update AFTER UPDATE OF paste_url,featured,tournament ON meta_publications
WHEN OLD.paste_url IS NOT NEW.paste_url OR OLD.featured IS NOT NEW.featured OR OLD.tournament IS NOT NEW.tournament
BEGIN
  UPDATE meta_regulations SET analytics_revision=analytics_revision+1 WHERE id=NEW.regulation_id;
END;
--> statement-breakpoint
CREATE TRIGGER meta_analytics_roster_insert AFTER INSERT ON meta_publication_roster
BEGIN
  UPDATE meta_regulations SET analytics_revision=analytics_revision+1 WHERE id=NEW.regulation_id;
END;
--> statement-breakpoint
CREATE TRIGGER meta_analytics_roster_update AFTER UPDATE OF species,species_id,base_species_id,mega_form_id ON meta_publication_roster
WHEN OLD.species IS NOT NEW.species OR OLD.species_id IS NOT NEW.species_id OR OLD.base_species_id IS NOT NEW.base_species_id OR OLD.mega_form_id IS NOT NEW.mega_form_id
BEGIN
  UPDATE meta_regulations SET analytics_revision=analytics_revision+1 WHERE id=NEW.regulation_id;
END;
--> statement-breakpoint
CREATE TRIGGER meta_analytics_team_insert AFTER INSERT ON meta_teams
BEGIN
  UPDATE meta_regulations SET analytics_revision=analytics_revision+1 WHERE id=NEW.regulation_id;
END;
--> statement-breakpoint
CREATE TRIGGER meta_analytics_team_update AFTER UPDATE ON meta_teams
BEGIN
  UPDATE meta_regulations SET analytics_revision=analytics_revision+1 WHERE id=NEW.regulation_id;
END;
--> statement-breakpoint
CREATE TRIGGER meta_analytics_url_changed AFTER UPDATE OF paste_hash ON meta_paste_urls
WHEN OLD.paste_hash IS NOT NEW.paste_hash
BEGIN
  UPDATE meta_regulations SET analytics_revision=analytics_revision+1
  WHERE id IN (SELECT regulation_id FROM meta_publications WHERE paste_url=NEW.url);
END;
--> statement-breakpoint
CREATE TRIGGER meta_analytics_publication_delete AFTER DELETE ON meta_publications
BEGIN
  UPDATE meta_regulations SET analytics_revision=analytics_revision+1 WHERE id=OLD.regulation_id;
END;
--> statement-breakpoint
CREATE TRIGGER meta_analytics_roster_delete AFTER DELETE ON meta_publication_roster
BEGIN
  UPDATE meta_regulations SET analytics_revision=analytics_revision+1 WHERE id=OLD.regulation_id;
END;
--> statement-breakpoint
CREATE TRIGGER meta_analytics_team_delete AFTER DELETE ON meta_teams
BEGIN
  UPDATE meta_regulations SET analytics_revision=analytics_revision+1 WHERE id=OLD.regulation_id;
END;
