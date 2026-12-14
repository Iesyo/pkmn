import { sql } from "drizzle-orm";
import {
  foreignKey,
  index,
  integer,
  sqliteTable,
  primaryKey,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const teamFolders = sqliteTable(
  "team_folders",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [uniqueIndex("team_folders_name_idx").on(table.name)],
);

export const teams = sqliteTable(
  "teams",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    scope: text("scope", { enum: ["owned", "scouting"] }).notNull().default("owned"),
    archivedAt: text("archived_at"),
    creator: text("creator").notNull().default(""),
    sourceUrl: text("source_url").notNull().default(""),
    sourceLabel: text("source_label").notNull().default(""),
    scoutingFormat: text("scouting_format").notNull().default(""),
    scoutingNotes: text("scouting_notes").notNull().default(""),
    folderId: text("folder_id").references(() => teamFolders.id, { onDelete: "set null" }),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("teams_scope_updated_idx").on(table.scope, table.updatedAt)],
);

export const appSettings = sqliteTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const teamVersions = sqliteTable(
  "team_versions",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    versionNumber: integer("version_number").notNull(),
    minorVersion: integer("minor_version").notNull().default(0),
    format: text("format").notNull().default("gen9"),
    mechanicsJson: text("mechanics_json").notNull().default('["tera"]'),
    paste: text("paste").notNull(),
    pasteHash: text("paste_hash").notNull(),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("team_versions_team_version_idx").on(
      table.teamId,
      table.versionNumber,
      table.minorVersion,
    ),
    uniqueIndex("team_versions_team_hash_idx").on(
      table.teamId,
      table.pasteHash,
    ),
  ],
);

export const pokemonSets = sqliteTable(
  "pokemon_sets",
  {
    id: text("id").primaryKey(),
    teamVersionId: text("team_version_id")
      .notNull()
      .references(() => teamVersions.id, { onDelete: "cascade" }),
    slot: integer("slot").notNull(),
    nickname: text("nickname").notNull(),
    species: text("species").notNull(),
    item: text("item").notNull().default(""),
    ability: text("ability").notNull().default(""),
    level: integer("level").notNull().default(50),
    teraType: text("tera_type"),
    mechanicsJson: text("mechanics_json").notNull().default("{}"),
    evs: text("evs").notNull().default(""),
    nature: text("nature").notNull().default(""),
    movesJson: text("moves_json").notNull(),
    typesJson: text("types_json").notNull(),
  },
  (table) => [
    uniqueIndex("pokemon_sets_version_slot_idx").on(
      table.teamVersionId,
      table.slot,
    ),
    index("pokemon_sets_version_idx").on(table.teamVersionId),
  ],
);

export const pokemonLibraryEntries = sqliteTable(
  "pokemon_library_entries",
  {
    id: text("id").primaryKey(),
    species: text("species").notNull(),
    speciesKey: text("species_key").notNull(),
    format: text("format").notNull(),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("pokemon_library_entries_species_format_idx").on(
      table.speciesKey,
      table.format,
    ),
    index("pokemon_library_entries_species_idx").on(table.speciesKey),
  ],
);

export const pokemonLibraryVersions = sqliteTable(
  "pokemon_library_versions",
  {
    id: text("id").primaryKey(),
    entryId: text("entry_id")
      .notNull()
      .references(() => pokemonLibraryEntries.id, { onDelete: "cascade" }),
    versionNumber: integer("version_number").notNull(),
    setHash: text("set_hash").notNull(),
    paste: text("paste").notNull(),
    setJson: text("set_json").notNull(),
    sourceTeamVersionId: text("source_team_version_id").references(
      () => teamVersions.id,
      { onDelete: "set null" },
    ),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("pokemon_library_versions_entry_version_idx").on(
      table.entryId,
      table.versionNumber,
    ),
    uniqueIndex("pokemon_library_versions_entry_hash_idx").on(
      table.entryId,
      table.setHash,
    ),
    index("pokemon_library_versions_entry_idx").on(table.entryId),
  ],
);

export const pokemonLibraryUsages = sqliteTable(
  "pokemon_library_usages",
  {
    id: text("id").primaryKey(),
    libraryVersionId: text("library_version_id")
      .notNull()
      .references(() => pokemonLibraryVersions.id, { onDelete: "cascade" }),
    teamVersionId: text("team_version_id")
      .notNull()
      .references(() => teamVersions.id, { onDelete: "cascade" }),
    slot: integer("slot").notNull(),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("pokemon_library_usages_team_slot_idx").on(
      table.teamVersionId,
      table.slot,
    ),
    index("pokemon_library_usages_version_idx").on(table.libraryVersionId),
  ],
);

export const matches = sqliteTable(
  "matches",
  {
    id: text("id").primaryKey(),
    teamVersionId: text("team_version_id")
      .notNull()
      .references(() => teamVersions.id, { onDelete: "restrict" }),
    result: text("result", { enum: ["win", "loss"] }).notNull(),
    opponentName: text("opponent_name").notNull().default("Rival"),
    opponentPaste: text("opponent_paste").notNull().default(""),
    replayUrl: text("replay_url").notNull().default(""),
    origin: text("origin", { enum: ["champions", "showdown"] }).notNull().default("champions"),
    replayArtifactJson: text("replay_artifact_json"),
    selectedJson: text("selected_json").notNull().default("[]"),
    opponentSelectedJson: text("opponent_selected_json")
      .notNull()
      .default("[]"),
    opponentPicksJson: text("opponent_picks_json")
      .notNull()
      .default("[]"),
    leadJson: text("lead_json").notNull().default("[]"),
    movesUsedJson: text("moves_used_json"),
    rating: integer("rating"),
    notes: text("notes").notNull().default(""),
    playedAt: text("played_at").notNull(),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("matches_version_played_idx").on(table.teamVersionId, table.playedAt)],
);

export const scoutingAnalyses = sqliteTable(
  "scouting_analyses",
  {
    id: text("id").primaryKey(),
    matchId: text("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["queued", "running", "complete", "error"] }).notNull().default("queued"),
    progress: integer("progress").notNull().default(0),
    stage: text("stage").notNull().default("En cola"),
    checkpointJson: text("checkpoint_json").notNull().default("{}"),
    resultJson: text("result_json"),
    calculatorRevision: text("calculator_revision").notNull().default("champions-v1"),
    error: text("error"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("scouting_analyses_match_idx").on(table.matchId),
    index("scouting_analyses_status_idx").on(table.status, table.updatedAt),
  ],
);

// Keep report versions by match, using bounded chunks for large D1 values.
export const replayAnalyses = sqliteTable("replay_analyses", {
  id: text("id").primaryKey().notNull(),
  matchId: text("match_id").notNull().references(() => matches.id, { onDelete: "cascade" }),
  status: text("status", { enum: ["pending", "completed", "error", "cancelled"] }).notNull(),
  configJson: text("config_json").notNull(),
  stateJson: text("state_json"),
  createdAt: text("created_at").notNull(),
  completedAt: text("completed_at"),
}, table => [
  index("replay_analyses_match_idx").on(table.matchId, table.createdAt),
  uniqueIndex("replay_analyses_pending_idx").on(table.matchId).where(sql`status = 'pending'`),
]);
export const replayAnalysisChunks = sqliteTable("replay_analysis_chunks", {
  analysisId: text("analysis_id").notNull().references(() => replayAnalyses.id, {onDelete:"cascade"}),
  part: integer("part").notNull(),
  payload: text("payload").notNull(),
}, table => [primaryKey({columns:[table.analysisId, table.part]})]);

// Public competitive corpus; deliberately separate from owned/scouting teams.
export const metaRegulations = sqliteTable("meta_regulations", {
  id:text("id").primaryKey().notNull(), label:text("label").notNull(), sheetGid:text("sheet_gid").notNull().default(""),
  catalogFetchedAt:text("catalog_fetched_at"), featuredAvailable:integer("featured_available").notNull().default(0),
  analyticsRevision:integer("analytics_revision").notNull().default(0),
});
export const metaPastes = sqliteTable("meta_pastes", {
  hash:text("hash").primaryKey().notNull(), raw:text("raw").notNull(), fetchedAt:text("fetched_at").notNull(),
});
export const metaPasteUrls = sqliteTable("meta_paste_urls", {
  url:text("url").primaryKey().notNull(), pasteHash:text("paste_hash").references(()=>metaPastes.hash),
  attempts:integer("attempts").notNull().default(0), retryAfter:text("retry_after"), lastError:text("last_error"), fetchedAt:text("fetched_at"),
});
export const metaPublications = sqliteTable("meta_publications", {
  regulationId:text("regulation_id").notNull().references(()=>metaRegulations.id), sourceId:text("source_id").notNull(),
  pasteUrl:text("paste_url").references(()=>metaPasteUrls.url), playerName:text("player_name").notNull(), owner:text("owner").notNull(),
  tournament:text("tournament").notNull(), rank:text("rank").notNull(), dateShared:text("date_shared").notNull(),
  featured:integer("featured"), featuredCategory:text("featured_category"), hasPublishedPoints:integer("has_published_points").notNull(),
  metadataJson:text("metadata_json").notNull(), firstSeenAt:text("first_seen_at").notNull(), lastSeenAt:text("last_seen_at").notNull(),
},table=>[
  primaryKey({columns:[table.regulationId,table.sourceId]}),
  index("meta_publications_paste_idx").on(table.pasteUrl),index("meta_publications_date_idx").on(table.regulationId,table.dateShared),
]);
export const metaPublicationPastes = sqliteTable("meta_publication_pastes",{
  regulationId:text("regulation_id").notNull(),sourceId:text("source_id").notNull(),
  pasteUrl:text("paste_url").notNull().references(()=>metaPasteUrls.url),firstSeenAt:text("first_seen_at").notNull(),lastSeenAt:text("last_seen_at").notNull(),
},table=>[
  primaryKey({columns:[table.regulationId,table.sourceId,table.pasteUrl]}),
  foreignKey({columns:[table.regulationId,table.sourceId],foreignColumns:[metaPublications.regulationId,metaPublications.sourceId]}),
]);
export const metaPublicationRoster = sqliteTable("meta_publication_roster",{
  regulationId:text("regulation_id").notNull(),sourceId:text("source_id").notNull(),slot:integer("slot").notNull(),
  species:text("species").notNull(),speciesId:text("species_id").notNull(),baseSpeciesId:text("base_species_id").notNull().default(""),megaFormId:text("mega_form_id"),
},table=>[
  primaryKey({columns:[table.regulationId,table.sourceId,table.slot]}),
  foreignKey({columns:[table.regulationId,table.sourceId],foreignColumns:[metaPublications.regulationId,metaPublications.sourceId]}),
  index("meta_roster_species_idx").on(table.regulationId,table.speciesId),index("meta_publication_roster_base_idx").on(table.regulationId,table.baseSpeciesId),
]);
export const metaTeams = sqliteTable("meta_teams",{
  regulationId:text("regulation_id").notNull().references(()=>metaRegulations.id),
  pasteHash:text("paste_hash").notNull().references(()=>metaPastes.hash),parserVersion:integer("parser_version").notNull(),
  status:text("status",{enum:["parsed","error"]}).notNull(),error:text("error"),parsedAt:text("parsed_at").notNull(),observedSlots:integer("observed_slots").notNull().default(0),
},table=>[primaryKey({columns:[table.regulationId,table.pasteHash]})]);
export const metaSets = sqliteTable("meta_sets",{
  regulationId:text("regulation_id").notNull(),pasteHash:text("paste_hash").notNull(),slot:integer("slot").notNull(),
  species:text("species").notNull(),speciesId:text("species_id").notNull(),baseSpeciesId:text("base_species_id").notNull().default(""),megaFormId:text("mega_form_id"),item:text("item"),ability:text("ability"),nature:text("nature"),
  level:integer("level"),teraType:text("tera_type"),pointsKind:text("points_kind",{enum:["SP","EV"]}),pointsRaw:text("points_raw"),
  hp:integer("hp"),atk:integer("atk"),def:integer("def"),spa:integer("spa"),spd:integer("spd"),spe:integer("spe"),
  pointsValid:integer("points_valid").notNull(),movesCount:integer("moves_count").notNull(),duplicateMoves:integer("duplicate_moves").notNull().default(0),
},table=>[
  primaryKey({columns:[table.regulationId,table.pasteHash,table.slot]}),
  foreignKey({columns:[table.regulationId,table.pasteHash],foreignColumns:[metaTeams.regulationId,metaTeams.pasteHash]}).onDelete("cascade"),
  index("meta_sets_species_idx").on(table.regulationId,table.speciesId),index("meta_sets_base_idx").on(table.regulationId,table.baseSpeciesId),
]);
export const metaSetMoves = sqliteTable("meta_set_moves",{
  regulationId:text("regulation_id").notNull(),pasteHash:text("paste_hash").notNull(),slot:integer("slot").notNull(),
  position:integer("position").notNull(),move:text("move").notNull(),moveId:text("move_id").notNull(),
},table=>[
  primaryKey({columns:[table.regulationId,table.pasteHash,table.slot,table.position]}),
  foreignKey({columns:[table.regulationId,table.pasteHash,table.slot],foreignColumns:[metaSets.regulationId,metaSets.pasteHash,metaSets.slot]}).onDelete("cascade"),
  index("meta_moves_id_idx").on(table.regulationId,table.moveId),
]);

// Materialized analytics responses are disposable; source data is unchanged.
export const metaAnalyticsCache=sqliteTable("meta_analytics_cache",{
  regulationId:text("regulation_id").notNull().references(()=>metaRegulations.id,{onDelete:"cascade"}),cohort:text("cohort",{enum:["all","featured","events"]}).notNull(),speciesId:text("species_id").notNull(),
  revision:integer("revision").notNull(),algorithm:integer("algorithm").notNull(),payload:text("payload").notNull(),builtAt:text("built_at").notNull(),
},table=>[primaryKey({columns:[table.regulationId,table.cohort,table.speciesId]})]);

export const replayPreviewMatrices=sqliteTable("replay_preview_matrices",{
  analysisId:text("analysis_id").primaryKey().notNull().references(()=>replayAnalyses.id,{onDelete:"cascade"}),
  jobId:text("job_id").notNull().unique(),status:text("status",{enum:["pending","completed","error","cancelled"]}).notNull(),
  payload:text("payload"),createdAt:text("created_at").notNull(),
});

export const matchSeriesEvidence=sqliteTable("match_series_evidence",{
  matchId:text("match_id").primaryKey().notNull().references(()=>matches.id,{onDelete:"cascade"}),
  seriesId:text("series_id"),game:integer("game"),checkedAt:text("checked_at").notNull(),
  parserVersion:integer("parser_version").notNull().default(1),
});
