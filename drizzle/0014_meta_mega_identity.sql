ALTER TABLE meta_publication_roster ADD COLUMN base_species_id TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE meta_publication_roster ADD COLUMN mega_form_id TEXT;
--> statement-breakpoint
UPDATE meta_publication_roster SET base_species_id=CASE
 WHEN lower(species) LIKE '%-mega' THEN substr(species_id,1,length(species_id)-4)
 WHEN instr(lower(species),'-mega-')>0
 AND length(substr(lower(species),instr(lower(species),'-mega-')+6))>0
 AND substr(lower(species),instr(lower(species),'-mega-')+6) NOT GLOB '*[^a-z0-9]*'
 THEN substr(species_id,1,length(species_id)-4-length(substr(species,instr(lower(species),'-mega-')+6)))
 ELSE species_id END;
--> statement-breakpoint
UPDATE meta_publication_roster SET mega_form_id=species_id WHERE base_species_id<>species_id;
--> statement-breakpoint
CREATE INDEX meta_publication_roster_base_idx ON meta_publication_roster(regulation_id,base_species_id);
--> statement-breakpoint
ALTER TABLE meta_sets ADD COLUMN base_species_id TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE meta_sets ADD COLUMN mega_form_id TEXT;
--> statement-breakpoint
UPDATE meta_sets SET base_species_id=CASE
 WHEN lower(species) LIKE '%-mega' THEN substr(species_id,1,length(species_id)-4)
 WHEN instr(lower(species),'-mega-')>0
 AND length(substr(lower(species),instr(lower(species),'-mega-')+6))>0
 AND substr(lower(species),instr(lower(species),'-mega-')+6) NOT GLOB '*[^a-z0-9]*'
 THEN substr(species_id,1,length(species_id)-4-length(substr(species,instr(lower(species),'-mega-')+6)))
 ELSE species_id END;
--> statement-breakpoint
UPDATE meta_sets SET mega_form_id=species_id WHERE base_species_id<>species_id;
--> statement-breakpoint
CREATE INDEX meta_sets_base_idx ON meta_sets(regulation_id,base_species_id);