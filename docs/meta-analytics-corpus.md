# Meta Analytics — fase 1: corpus histórico

## Contrato de datos
- El corpus público es independiente de `teams`, `team_versions`, Mis pastes y los equipos del usuario.
- `meta_regulations` registra el catálogo descubierto por formato. El catálogo de Scouting no activa una regulación de combate.
- `meta_publications` identifica la publicación por (regulation_id, source_id), no por contenido. Featured es una clasificación del mismo registro, nunca otra muestra. Se conserva una clasificación previa cuando Featured no está disponible.
- `meta_publication_roster` conserva las seis especies anunciadas aun cuando no exista URL o el paste no pueda procesarse. `meta_publication_pastes` conserva los vínculos de URL históricos.
- `meta_paste_urls` conserva descargas/reintentos por URL canónica; `meta_pastes` deduplica texto original por SHA-256. Una URL exitosa no se vuelve a descargar (contrato de enlaces inmutables de la fase 1). Un cambio de URL se conserva como nuevo vínculo.
- `meta_teams` representa una interpretación versionada por regulación y hash; `meta_sets` y `meta_set_moves` conservan observaciones estructuradas. Faltantes se mantienen como NULL, incluidos nivel y objeto no indicado. Los valores explícitos se preservan; el formato determina cómo interpretar EVs en Champions, SP no se interpreta como EV.
- Un parse fallido queda registrado con versión y error y conserva el raw. Al cambiar la versión del parser se reprocesa el texto guardado.
- No se eliminan publicaciones que desaparecen del listado. La fase 1 conserva el último metadato/roster y el historial de URL; no es un historial completo de cada corrección de metadatos.

## API de primera fase
Aplicar `0013_meta_corpus.sql` mediante el mecanismo de migración existente (npm run dev en ROG lo ejecuta).
- GET /api/meta-corpus: solo lectura local; estado de regulaciones, publicaciones, URLs únicas, descargas, errores y sets.
- POST /api/meta-corpus con JSON `{"format":"champions-m-d"}`: registra el catálogo si falta o caducó (12 h), procesa hasta 12 URLs pendientes, concurrencia 3, persiste progreso por URL y normaliza. Repetir para continuar. `latest` descubre la regulación publicada más reciente; también se puede seleccionar un formato histórico soportado.
- `refreshCatalog:true` fuerza una revisión del listado, no la redescarga de pastes exitosos.
- Descargas fallidas tienen backoff de 15 min a 12 h. Errores de parsing no se reintentan hasta una nueva versión del parser.
- No lanzar sincronizaciones masivas por cada navegación. Esta fase usa un endpoint explícito y un solo proceso de ingesta por instancia; la coordinación persistente multiinstancia, sincronización completa histórica/global y vistas agregadas son fases posteriores.

## Próximas fases
Integrar el repositorio de lectura de raw en todos los consumidores existentes (Speed Tiers, Scouting, War Room, importación y optimizador), migrar los cachés sin perder resultados, conectar Actualizar bases y añadir progreso de sincronización histórico. Después crear agregados con denominadores de cobertura y cohortes: publicaciones, equipos únicos, General/Featured, torneos y ventanas de fecha. No confundir frecuencia de publicación con uso en batallas ni estimar SP ausentes. Validar nombres y formas contra el catálogo histórico cuando se incorporen estadísticas.

## Verificación
`node --test tests/meta-corpus.test.mjs` comprueba parser y migración SQLite. Antes de carga real: comprobar compilación TypeScript, build, rutas HTTP y política de acceso de las fuentes. No se incorpora una descarga masiva automática en esta fase.

## Phase 2 — shared corpus and explicit Mega identity
Migration 0014 adds `base_species_id` and `mega_form_id` to both published rosters and normalized sets. The source species and raw remain unchanged. Only Mega suffixes collapse; regional forms and gendered/persistent forms keep distinct identities. `mega_form_id` is evidence of an explicitly published Mega label, not proof of Mega activation or a guessed ability. Item-derived forms can be analyzed separately later.
The Scouting catalogue reuses completed SQLite snapshots within its 12-hour TTL. Speed Tiers, import and War Room evidence use the same raw reader; only URLs already registered from public VGCPastes are archived. A private or unrelated URL is read on demand without adding it to the corpus.
Manual global refresh registers the discovered formats and processes 12 URLs per request, three concurrent, at most 40 batches per regulation per click. The header shows per-format progress and failures; subsequent refreshes resume. HTTP 429 pauses new archived downloads for one hour across restarts. Initial historical load remains user-triggered, not automatic at startup. Catalogue refresh remains lazy with its existing 12-hour TTL. Speed index v3 calculates base and explicit Mega projections separately. The historical corpus may contain duplicate URL aliases but raw is stored once per hash; publication count is separate.
The main remaining work is live HTTP/ROG validation, multi-instance coordination, normalization of item-derived Mega metadata and statistical aggregates. Source terms for bulk reuse remain to be verified before redistribution or unattended mass crawling.

## Parser v2 — incomplete observations
A raw paste with one to six recognizable sets can be archived as parsed even when its roster is incomplete. `observed_slots` records its coverage. Repeated moves are counted once by normalized move ID and flagged in `duplicate_moves`; no missing move is imputed. More than four distinct moves remains an unresolved ambiguity. Full-team and full-moveset statistics must exclude incomplete observations, while individual known fields may contribute using explicit coverage denominators. The original raw is immutable. This does not relax the owned-team validator.
Migration 0015 upgrades unchanged six-slot v1 successes without reparsing; prior errors remain eligible for local reprocessing. POST /api/meta-corpus with JSON `{"action":"reprocess-errors"}` processes up to 12 obsolete errors exclusively from SQLite, independent of source availability. GET /api/meta-corpus reports partial_teams, sets_with_duplicate_moves and all unresolved parse errors, including previous parser versions. GET with errors=1 still lists unresolved raw inputs.

M-A uses the historical `PC` publication ID prefix, confirmed from the source General and Featured tabs; other Champions regulations retain their `M<letter>` prefix. Validate according to the source regulation instead of deriving every prefix from its name.
