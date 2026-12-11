// SQLite query contract. Every statistic is based on a distinct publication,
// not on battle usage; a shared raw hash can belong to different publications.
export const ANALYTICS_ALGORITHM=1;
const cohort=`
WITH eligible AS (
  SELECT p.source_id,p.paste_url FROM meta_publications p
  WHERE p.regulation_id=?1 AND (
    ?2='all' OR (?2='featured' AND p.featured=1)
    OR (?2='events' AND lower(trim(p.tournament)) NOT IN ('','-','none','n/a','unknown'))
  ) AND (SELECT COUNT(*) FROM meta_publication_roster r
    WHERE r.regulation_id=p.regulation_id AND r.source_id=p.source_id)=6
), roster AS (
  SELECT r.source_id,r.species,r.species_id,r.base_species_id,r.mega_form_id
  FROM meta_publication_roster r JOIN eligible e USING(source_id)
  WHERE r.regulation_id=?1 AND r.base_species_id<>''
)
`;
const baseName=`CASE WHEN mega_form_id IS NOT NULL AND instr(lower(species),'-mega')>0
  THEN substr(species,1,instr(lower(species),'-mega')-1) ELSE species END`;
export const overviewQueries=[
  cohort+`SELECT COUNT(*) AS publications,
    SUM(CASE WHEN u.paste_hash IS NOT NULL THEN 1 ELSE 0 END) AS downloaded,
    SUM(CASE WHEN t.status='parsed' AND t.parser_version=?3 THEN 1 ELSE 0 END) AS parsed,
    SUM(CASE WHEN t.status='parsed' AND t.parser_version=?3 AND t.observed_slots<6 THEN 1 ELSE 0 END) AS partial
    FROM eligible e LEFT JOIN meta_paste_urls u ON u.url=e.paste_url
    LEFT JOIN meta_teams t ON t.regulation_id=?1 AND t.paste_hash=u.paste_hash`,
  cohort+`SELECT base_species_id AS id,MIN(${baseName}) AS name,COUNT(DISTINCT source_id) AS count
    FROM roster GROUP BY base_species_id ORDER BY count DESC,id`,
];
// Match the published roster by base identity, not slot order. Partial pastes
// contribute only known sets, and a species is never imputed from a roster.
const detail=cohort+`, selected AS (
  SELECT DISTINCT source_id FROM roster WHERE base_species_id=?3
), obs AS (
  SELECT e.source_id,s.* FROM eligible e JOIN selected q USING(source_id)
  JOIN meta_paste_urls u ON u.url=e.paste_url
  JOIN meta_teams t ON t.regulation_id=?1 AND t.paste_hash=u.paste_hash AND t.status='parsed' AND t.parser_version=?4
  JOIN meta_sets s ON s.regulation_id=t.regulation_id AND s.paste_hash=t.paste_hash
  WHERE s.base_species_id=?3
)
`;
export const detailQueries=[
  detail+`SELECT (SELECT COUNT(*) FROM selected) AS publications,COUNT(*) AS sets,
    COUNT(DISTINCT source_id) AS publications_with_sets,
    COUNT(item) AS items,COUNT(ability) AS abilities,COUNT(nature) AS natures,COUNT(tera_type) AS tera,
    COALESCE(SUM(points_valid),0) AS points,
    COALESCE(SUM(CASE WHEN moves_count=4 AND duplicate_moves=0 THEN 1 ELSE 0 END),0) AS moves,
    COALESCE(SUM(CASE WHEN moves_count=4 AND duplicate_moves=0 AND item IS NOT NULL AND ability IS NOT NULL AND nature IS NOT NULL AND points_valid=1 THEN 1 ELSE 0 END),0) AS complete_sets
    FROM obs`,
  detail+`SELECT species_id AS id,MIN(species) AS name,COUNT(DISTINCT source_id) AS count
    FROM roster WHERE base_species_id=?3 GROUP BY species_id ORDER BY count DESC,id`,
  detail+`SELECT base_species_id AS id,MIN(${baseName}) AS name,COUNT(DISTINCT source_id) AS count
    FROM roster JOIN selected USING(source_id) WHERE base_species_id<>?3 GROUP BY base_species_id ORDER BY count DESC,id LIMIT 18`,
  detail+`, fields AS (
    SELECT 'items' AS kind,item AS name FROM obs WHERE item IS NOT NULL
    UNION ALL SELECT 'abilities',ability FROM obs WHERE ability IS NOT NULL
    UNION ALL SELECT 'natures',nature FROM obs WHERE nature IS NOT NULL
    UNION ALL SELECT 'tera',tera_type FROM obs WHERE tera_type IS NOT NULL
    UNION ALL SELECT 'moves',m.move FROM obs o JOIN meta_set_moves m ON m.regulation_id=o.regulation_id AND m.paste_hash=o.paste_hash AND m.slot=o.slot
      WHERE o.moves_count=4 AND o.duplicate_moves=0
  ), grouped AS (
    SELECT kind,MIN(name) AS name,COUNT(*) AS count FROM fields GROUP BY kind,lower(trim(name))
  ), ranked AS (
    SELECT *,ROW_NUMBER() OVER(PARTITION BY kind ORDER BY count DESC,name) AS position FROM grouped
  ) SELECT kind,name,count FROM ranked WHERE position<=18 ORDER BY kind,position`,
  detail+`SELECT points_kind AS kind,hp,atk,def,spa,spd,spe,COUNT(*) AS count
    FROM obs WHERE points_valid=1
    GROUP BY points_kind,hp,atk,def,spa,spd,spe ORDER BY count DESC,kind,hp,atk,def,spa,spd,spe LIMIT 15`,
  detail+`, signatures AS (
    SELECT o.species_id,o.species,o.item,o.ability,o.nature,o.points_kind,o.hp,o.atk,o.def,o.spa,o.spd,o.spe,
      (SELECT group_concat(move,' / ') FROM (SELECT move FROM meta_set_moves m WHERE m.regulation_id=o.regulation_id AND m.paste_hash=o.paste_hash AND m.slot=o.slot ORDER BY move_id)) AS moves
    FROM obs o WHERE moves_count=4 AND duplicate_moves=0 AND item IS NOT NULL AND ability IS NOT NULL AND nature IS NOT NULL AND points_valid=1
  ) SELECT MIN(species) AS species,item,ability,nature,points_kind AS kind,hp,atk,def,spa,spd,spe,moves,COUNT(*) AS count
    FROM signatures GROUP BY species_id,item,ability,nature,points_kind,hp,atk,def,spa,spd,spe,moves
    ORDER BY count DESC,species,item,ability,nature,moves,hp,atk,def,spa,spd,spe LIMIT 12`,
];

// Same population as presence and partners. Page publications, not hashes.
const matchingPublications=cohort+`, matching AS (
  SELECT DISTINCT source_id FROM roster WHERE base_species_id=?3
)`;
export const publicationCountQuery=matchingPublications+`SELECT COUNT(*) AS total FROM matching`;
export const publicationPageQuery=matchingPublications+`SELECT p.source_id,p.paste_url,p.featured,p.featured_category,p.metadata_json
  FROM matching m JOIN meta_publications p ON p.regulation_id=?1 AND p.source_id=m.source_id
  ORDER BY p.source_id COLLATE NOCASE,p.source_id LIMIT ?4 OFFSET ?5`;

// Filtered detail and team pages share exactly one selection pipeline.
// Form/partner filters may use roster-only observations. Set filters require
// every predicate to hold on the same observed slot, not different teammates.
const filteredDetail=cohort+`, filters AS (
  SELECT json_extract(value,'$.kind') AS kind,json_extract(value,'$.value') AS value FROM json_each(?5)
), candidates AS (
  SELECT DISTINCT r.source_id FROM roster r WHERE r.base_species_id=?3
    AND NOT EXISTS (SELECT 1 FROM filters f WHERE f.kind='form' AND f.value<>r.species_id)
    AND NOT EXISTS (SELECT 1 FROM filters f WHERE f.kind='partner' AND NOT EXISTS (
      SELECT 1 FROM roster p WHERE p.source_id=r.source_id AND p.base_species_id=f.value AND p.base_species_id<>?3
    ))
), matched_sets AS (
  SELECT e.source_id,s.* FROM eligible e JOIN candidates c USING(source_id)
  JOIN meta_paste_urls u ON u.url=e.paste_url
  JOIN meta_teams t ON t.regulation_id=?1 AND t.paste_hash=u.paste_hash AND t.status='parsed' AND t.parser_version=?4
  JOIN meta_sets s ON s.regulation_id=t.regulation_id AND s.paste_hash=t.paste_hash
  WHERE s.base_species_id=?3
    AND NOT EXISTS (SELECT 1 FROM filters f WHERE f.kind NOT IN ('partner') AND NOT (
      CASE f.kind
        WHEN 'form' THEN s.species_id=f.value
        WHEN 'items' THEN lower(trim(s.item))=f.value
        WHEN 'abilities' THEN lower(trim(s.ability))=f.value
        WHEN 'natures' THEN lower(trim(s.nature))=f.value
        WHEN 'tera' THEN lower(trim(s.tera_type))=f.value
        WHEN 'spread' THEN s.points_valid=1 AND (s.points_kind||':'||s.hp||':'||s.atk||':'||s.def||':'||s.spa||':'||s.spd||':'||s.spe)=f.value
        WHEN 'moves' THEN s.moves_count=4 AND s.duplicate_moves=0 AND EXISTS (
          SELECT 1 FROM meta_set_moves m WHERE m.regulation_id=s.regulation_id AND m.paste_hash=s.paste_hash AND m.slot=s.slot AND lower(trim(m.move))=f.value
        )
        ELSE 0 END IS TRUE
    ))
), selected AS (
  SELECT c.source_id FROM candidates c
  WHERE NOT EXISTS (SELECT 1 FROM filters WHERE kind NOT IN ('form','partner'))
    OR EXISTS (SELECT 1 FROM matched_sets s WHERE s.source_id=c.source_id)
), obs AS (
  SELECT s.* FROM matched_sets s JOIN selected q USING(source_id)
)
`;
export const filteredDetailQueries=detailQueries.map((sql,i)=>{
  const suffix=sql.slice(detail.length);
  return filteredDetail+(i===1?suffix.replace("FROM roster WHERE base_species_id=?3","FROM roster JOIN selected USING(source_id) WHERE base_species_id=?3 AND NOT EXISTS (SELECT 1 FROM filters f WHERE f.kind='form' AND f.value<>species_id)"):suffix);
});
export const filteredPublicationCountQuery=filteredDetail+"SELECT COUNT(*) AS total FROM selected";
export const filteredPublicationPageQuery=filteredDetail+`SELECT p.source_id,p.paste_url,p.featured,p.featured_category,p.metadata_json
  FROM selected m JOIN meta_publications p ON p.regulation_id=?1 AND p.source_id=m.source_id
  ORDER BY p.source_id COLLATE NOCASE,p.source_id LIMIT ?6 OFFSET ?7`;
