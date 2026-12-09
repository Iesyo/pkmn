# Auditoría empírica OpenVGC (fase 1)
La auditoría usa el release oficial [v0.3.0](https://github.com/HibikiDev/openVGCengine/releases/tag/v0.3.0), M-D y ckpt_61000.pt. El diagnóstico estructural y la auditoría histórica LIGHT M-C siguen disponibles. No modifica los modelos de Nana ni la regulación global.

## Instalación local Windows
1. Descarga e instala el release oficial siguiendo su README en una carpeta independiente de pkmn. No abras simultáneamente su servidor web.
2. Actualiza el repositorio (sin sobrescribir cambios locales):
```powershell
git switch desarrollo
git pull --ff-only origin desarrollo
```
3. La instalación predeterminada de Windows es `D:\Descargas\openVGCengine-0.3.0-20261206-dcbae72-win64\openVGCengine`. No necesitas configurar variables de entorno si usas esta carpeta. Ejecuta setup.cmd si todavía no instalaste las dependencias. Para otra ubicación, OPENVGCENGINE_ROOT es una sobrescritura opcional; OPENVGCENGINE_PYTHON permite elegir otro intérprete privado. Reinicia el launcher habitual de Battle Lab y el frontend.
```powershell
Invoke-RestMethod http://127.0.0.1:8765/openvgc-audit/health
```
ready=true indica que se localizaron los archivos; la carga real se verifica al iniciar la auditoría.

## Smoke
Abre Auditar mi Team, selecciona un equipo Champions con seis sets legales M-D y Stat Points y naturalezas explícitos. Ejecuta Fast / Rápido. Verifica que el modelo sea ckpt_61000.pt, el formato M-D, las partidas realmente completadas, los rivales aceptados/rechazados, el progreso y el informe. Prueba Search después de verificar Fast. No se permite correr simultáneamente Sparring/Auto Lab. Fast muestrea rivales uniformemente, no garantiza exactamente la misma cantidad de batallas por rival; Search usa un número par por rival con lados alternados. Los spreads/naturalezas faltantes de rivales se infieren y se contabilizan. Los resultados reflejan self-play, no predicción de resultados humanos. Se conservan hasta ocho trabajos recientes en memoria del servicio y archivos temporales; no constituyen historial persistente.

## Validación y alcance
Se comprobó sintaxis Python y el flujo API/subproceso con upstream simulado. Pendiente ejecución real del binario y modelo en ROG, build de frontend y validación de legalidad/rendimiento con equipos M-D. No promocionar a main antes de validar.

## Regulación oficial vigente
War Room resuelve la temporada por el calendario oficial de `lib/war-room-current.mjs`, no por la última pestaña de VGCPastes ni por la versión global instalada. M-D está vigente del 2 de diciembre de 2026 02:00 UTC al 3 de marzo de 2027 02:00 UTC (fin exclusivo). OpenVGC puede auditar M-D aun mientras el catálogo estructural siga en M-C. El catálogo, matchup, optimizador y Sparring requieren compatibilidad con la temporada vigente; el comparador LIGHT no se ejecuta con un modelo anterior. Al anunciarse una nueva regulación se incorpora al calendario con sus fechas oficiales, se actualizan y validan los motores y se verifica el corpus. Si vence el calendario sin una temporada nueva confirmada, no se permite iniciar una simulación con datos obsoletos. No hay actualización automática de binarios ni descubrimiento automático de anuncios oficiales.


## Informe visual restaurado (2026-12-09)
Se conserva el motor Fast/Search validado. El informe usa sprites, tarjetas y barras; recupera calidad de datos, arquetipos (clasificador original sobre pastes exactos), matchups favorables/difíciles y lista completa, cuatro frecuentes propios/rivales, detalle de cruces y selecciones, uso del roster, comparación aproximada con/sin pick, presión por picks reales del rival, leads rivales y uso de movimientos. Los porcentajes del motor redondeados no son registros exactos de partidas. Los cruces de leads y selecciones se limitan a los seis más frecuentes por rival; se muestra cobertura parcial. El score de las filas rivales de `MatchupStats` se mide desde el equipo propio, también en `points_brought` de rol rival. Se emplean intervalos Wilson aproximados en matchups y Fast, no se cambia el intervalo ponderado global Search. No se inventan récords W-L-T, ajustes rival+lado, score con/sin movimiento ni patrones de derrota por turnos: requieren telemetría por partida aún no disponible. Los arquetipos aparecen en nuevas ejecuciones tras reiniciar Battle Lab. Regresión focal de adaptadores: `node --test tests/openvgc-audit-metrics.test.mjs` (3/3). Pendiente compilación y revisión visual real en ROG.


## Analizar replays desde Teams (2026-12-09)
Junto a Ver en las partidas Showdown del historial de Teams aparece Analizar. Abre un diálogo amplio dentro de nuestra interfaz, sin cambiar de Team ni War Room. Solo enlaces HTTPS de replay.pokemonshowdown.com, sin redirecciones; descarga el log oficial. Primera versión limitada a M-D con preview completo y resultado final. Fast analiza la política y la curva; Search añade la revisión nativa por turno y las estimaciones de RNG cuando el motor puede calcularlas. Perspectiva p1/p2/ambos; pastes opcionales, asignados conscientemente al lado correcto y con SP explícitos. No se trata el valor del modelo como certeza. Comparte exclusión mutua y runtime con auditoría; los resultados recientes son temporales, no se persisten en SQLite. No usa Champions Ledger ni sus archivos.
Prueba: actualizar desarrollo, reiniciar Battle Lab y web, abrir Teams y analizar un replay Showdown M-D publicado, primero Fast, después Search. Revisar jugadores, sprites, turnos, decisiones, curva y supuestos. Pruebas aisladas de validación de URL y descarga simulada: 3/3 en copia local de esas funciones. Falta build integral y ejecución real del Analyzer en ROG.


## Rediseño Replay Analyzer inspirado en Stockkarp (2026-12-09)
Se conserva Teams → Analizar, ventana interna y motor v0.3.0. Campo de inicio del turno: activos reconstruidos por OpenVGC y PS del cierre del turno anterior, coincidencia de nombre inequívoca; desconocido se muestra como —. PS al cierre y eventos reales separados. Perspectiva seleccionable, navegación anterior/siguiente y gráfica con categorías de Search. Las categorías son locales (<=1 pp óptima entre evaluadas, <=band cercana, >band exige mayoría de búsquedas; <=15 pp mejorable, <=25 importante, >25 crítica; supuestos/hinges se marcan inciertos), no notas oficiales de Stockkarp ni evidencia de error humano. Fast no asigna pérdida de valor. Práctica: ocultar análisis y desenlace del turno y revelar bajo demanda; no es un simulador jugable completo.
Search incluye opcionalmente una matriz de hasta 3×3 en hasta dos turnos con mayor brecha por lado. Solo OTS y acciones conjuntas observadas, cuatro picks revelados por ambos en el replay. Filas/columnas contienen la jugada real y hasta dos alternativas únicas ordenadas por Search. Cada celda usa turn_rolls nativo, 32 muestras con reinicio común de RNG, remapeo de acciones rivales. Los sets/reservas pueden inferirse en reconstrucción y las muestras no garantizan trayectorias pareadas exactas; el valor es el del modelo posterior a un turno, no win rate de partidas completas. Celdas no evaluables quedan nulas; no se rellenan a partir de la política. Si falla el cálculo adicional, conservar el informe base y mostrar causa. Celda seleccionable y diferencia respecto a combinación real.
Pruebas focales: python -m unittest battle_lab.test_openvgc_replay_matrix (2/2, dependencias del motor simuladas, hashes de archivo comprobados con Git). Pendiente compilación integral y prueba real ROG Fast/Search y matriz; no se modificó Ledger, auditoría de equipos ni los pesos. No hay animación de escenarios alternativos ni ejercicios con validación automática de acciones en esta entrega.
