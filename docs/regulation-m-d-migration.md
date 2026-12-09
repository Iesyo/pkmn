# Pokémon Champions — preparación para Regulación M-D

**Fecha de corte:** 2026-12-02. **Rama autorizada:** `desarrollo`. **Entorno operativo:** ROG Ally (`C:\\workspace\\pkmn`). **Estado:** auditoría y plan preparados; **M-C sigue activa en runtime** hasta completar una migración atómica verificada.

## Fuentes y vigencia

- [Pokémon HOME, Regulación M-D (fuente oficial)](https://champions-news.pokemon-home.com/en/page/878.html): 2026-12-02 02:00 UTC a 2027-03-03 01:59 UTC.
- [Showdown: mod Champions](https://github.com/smogon/pokemon-showdown/tree/master/data/mods/champions) para catálogo técnico y balance.
- [Guía complementaria de cambios M-D](https://caneko.app/en/guides/regulation-m-d) para cotejar el delta antes de aceptar un snapshot.
- La documentación de M-C y su prueba de regresión Indeedee → Sneasler son baseline, no deben borrarse.

## Cambios de M-D que deben cubrirse

1. Nuevas especies/formas (incluidas Latias, Latios, Heatran, Regis, Dondozo, Tatsugiri en sus tres formas, Tatsugiri Mega en sus tres variantes y Greninja con Battle Bond). El conjunto crítico de IDs Showdown reside en `scripts/audit-champions-md.mjs`.
2. Nuevas Mega Evoluciones: Latias, Latios, Heatran y Tatsugiri (con tres formas). Verificar piedras, nombres internos, habilidades, estadísticas, sprites, Stat Points y Mega única por combate.
3. Nuevos objetos: Choice Band, Choice Specs, Assault Vest, Toxic Orb, Flame Orb, Weakness Policy, Mirror Herb, Adrenaline Orb, Latiasite, Latiosite, Heatranite, Tatsugirinite. Verificar el catálogo oficial completo, no solo el conjunto crítico.
4. Cambios de combate desde el mod Champions: Rock Slide, Flash Fire, Stalwart y demás ajustes de movimientos/habilidades de la versión vigente. No transplantar las mecánicas de la generación principal sin contrastar Champions.
5. Datos: cambiar identidad de regulación, invalidación por versión en API, D1 y navegador. Los resultados de Scouting/War Room/Battle Lab etiquetados M-C deben seguir históricos.
6. Battle Lab/Nana: validar legalidad y motor M-D; **no renombrar ni reutilizar** como M-D los checkpoints entrenados con M-C. Preparar corpus M-D y entrenamiento posterior en Colab con resultados persistentes.

## Gate reproducible, solo catálogo

```powershell
git switch desarrollo
git pull --ff-only origin desarrollo
node --test tests/champions-md-audit.test.mjs
node scripts/audit-champions-md.mjs
```

El comando termina con código **1** mientras falten especies/objetos o el snapshot declare M-C. Código **0** significa *solo que el catálogo está completo y etiquetado M-D*; no demuestra que el motor de daño ni los efectos estén preparados.

## Orden de implementación sin romper M-C

- [x] Confirmar regulación oficial, rama, host y baseline M-C.
- [x] Preparar auditoría de delta M-D y pruebas aisladas sin modificar comportamiento productivo.
- [ ] Fijar revisión upstream verificada de Showdown y regenerar snapshot M-D. Revisar delta legal completo y snapshots persistentes; no dejar que una fuente pública antigua reemplace una nueva.
- [ ] Actualizar `vendor/smogon-calc` con todas las especies, movimientos, habilidades, ítems y cambios M-D. Añadir regresiones de daño con especies/objetos nuevos; conservar la regresión Indeedee → Sneasler.
- [ ] Actualizar de forma coordinada `lib/champions-regulation.mjs`, `.d.mts`, `lib/showdown-data.ts`, scripts de snapshot, `lib/war-room-regulations.ts`, cachés e identificación de datos.
- [ ] Revisar Scouting, presets rivales, Team Builder, Damage Calculator, War Room, historial y Mega Evolution, incluyendo datos M-C almacenados.
- [ ] Ejecutar tests focales de cada delta, lint, build, pruebas de regresión; no habilitar M-D si falla un gate de legalidad o daño.
- [ ] Publicar cambios probados en `desarrollo`, instalar con `git pull --ff-only origin desarrollo` en ROG, validar local/LAN y solo después considerar promoción a `main`.

**Criterio de cierre:** el selector y los cálculos de daño aceptan todas las entradas M-D, la simulación reproduce los cambios de mecánicas, ninguna caché M-C contamina M-D, y las partidas/equipos históricos permanecen legibles. Los modelos M-C continúan etiquetados M-C hasta que exista y se valide un checkpoint M-D.

**Advertencia:** este archivo prepara la migración pero no cambia la regulación vigente en la aplicación; hacerlo antes de actualizar el motor sería repetir el error M-C de daño 0–0.

## Ejecución de la implementación publicada

Con la app detenida, checkout limpio en desarrollo, Node >=22.18 y red disponible:

```powershell
cd C:\workspace\pkmn
git switch desarrollo
git pull --ff-only origin desarrollo
node scripts/migrate-champions-md.mjs
```

El migrador prepara el snapshot desde Showdown 239efba02ba1247817ea972a52ba2d47d1e318b2 y damage-calc eb9c8c198f731a7ba12f1a2d0453d23e03b0869f, ejecuta gates de catálogo, daño CJS/ESM, Megas, objetos y mecánicas, respalda M-C, activa M-D y valida TypeScript; ante fallo durante activación restaura los archivos respaldados. Solo iniciar la app si termina correctamente. Los artefactos generados todavía no están publicados: deben verificarse en ROG. El GID M-D de VGCPastes sigue sin verificar, y los modelos M-C conservan su identidad. Pendientes: ejecución real, regresión completa, smoke test y revisión de sprites de Ledger.

## Arranque automático en desarrollo (2026-12-09)

`npm run dev` ahora comprueba la temporada oficial antes de iniciar Vite. Si corresponde M-D y el release instalado es M-C, ejecuta el migrador de arriba automáticamente; al completar todos sus gates, inicia la web con M-D. Si falla, muestra el error real en consola y conserva el catálogo anterior; War Room impide análisis incompatibles. No se activa M-D cambiando únicamente una etiqueta. La migración requiere Node >=22.18, red y dependencias del proyecto instaladas, y genera tres archivos versionados localmente (snapshot, índice de tipos y release); deben publicarse de forma coordinada tras verificar el resultado. No altera checkpoints de Nana. La activación completa aún necesita ejecución en la ROG.
