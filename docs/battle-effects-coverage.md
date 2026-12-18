# Cobertura de efectos de combate (M-D)

El motor autoritativo continúa siendo OpenVGC. La representación compartida
(Sparring, Replay Analyzer y partidas de Preparar un matchup) consume estados
públicos y eventos confirmados; **no vuelve a simular las mecánicas** ni deduce
un resultado por el nombre de un movimiento. Un efecto nuevo del protocolo
con actor conocido conserva un evento visible incluso si su estado no se
puede interpretar: no se inventa HP, duración ni fuente.

## Capas

| Capa | Cobertura de esta revisión | Límite |
| --- | --- | --- |
| Mecánicas | OpenVGC fijado: comprobación dirigida de Tailwind, Substitute (coste real y observación en ambos lados), Taunt que impide Trick Room y control positivo Trick Room | Ejecutar el smoke real; no se certifica que todas las mecánicas estén correctas |
| Observación nativa v6 | Estados volátiles públicos de ocupantes visibles, contadores públicos de Perish Song/Stockpile; mismo campo, log y archivo | Estados que la observación no proporciona no se deducen. No se exponen reservas, elección no ejecutada, Choice lock, duración de sueño ni HP interno rival |
| Trace v5 (v4 + bloqueos públicos) | Estado de Magic/Wonder Room, Fairy Lock, deportes, Mist, Lucky Chant, Pledge, hazards y guardias del motor; solo añade lectura a inspect, no cambia reglas | Requiere recompilar extensión aislada; las versiones previas conservan cobertura parcial |
| Replay Showdown | Inicio, fin, transitorios, cambio de ocupante, conteos explícitos, capas, cambios de bando y boosts, objetos/habilidades revelados y eventos adicionales | Una animación genérica no equivale a implementar una nueva mecánica. No todos los comandos históricos o exclusivos de otros formatos están proyectados |
| Renderer compartido | Indicadores por Pokémon/bando, capas, Substitute, efectos de área, estados persistentes y activación; mismo estado al avanzar/retroceder | Replays nativos antiguos no pueden recuperar información no registrada |

El corpus upstream dispone de pruebas diferenciales de Showdown y fixtures de
múltiples generaciones. La existencia de una fixture o un campo Rust no prueba
que pasó en el binario instalado. Si un escenario falla, distinguir un fallo en
mecánicas, una omisión de observación/traza o un fallo de render antes de editar.
Fuentes: [OpenVGC 0.3.2 fijado](https://github.com/HibikiDev/openVGCengine/tree/63b7cf5851888f550e06d5fb63c4f15185357b14),
[protocolo de simulación](https://github.com/smogon/pokemon-showdown/blob/master/sim/SIM-PROTOCOL.md).

## Segunda fase: escenarios aislados (11)

| Escenario | Aserción |
| --- | --- |
| Tailwind/Substitute, Taunt/Trick Room y control Trick Room | 3/3 acreditados en ROG con trace v4 |
| Stealth Rock + Spikes | Dos capas, bando correcto en ambas perspectivas, pérdida exacta de HP al entrar Venusaur |
| Reflect y Light Screen | Controles sin la pantalla relevante; daño de golpe real no crítico, reducción en dobles y duración ampliada por Light Clay |
| Wide Guard y Quick Guard | Controles sin guardia; bloqueo confirmado del golpe, HP intactos, estado transitorio y log; Wide Guard cubre ambos aliados |
| Yawn | Estado público, sueño diferido y fin del marcador |
| Perish Song | Cuenta pública en ambos bandos, no se transfiere al entrar otro Pokémon, KO confirmado al agotarse |
| Clima y terreno | Rain/Sun se reemplazan sin borrar Grassy Terrain, contadores separados |

Se identificó una brecha en la traza: el motor bloqueaba ataques por Wide Guard,
Quick Guard y otras protecciones, pero no todas esas ramas emitían un detalle
`blocked`. Trace v5 añade la misma señal pública en las ramas reales de Wide
Guard, Quick Guard, terreno psíquico, Max Guard y Crafty Shield/Mat Block.
No altera condiciones, daño, orden de acciones ni RNG. El flag nativo de guardia
puede seguir activo hasta el comienzo de la siguiente resolución: la proyección
lo muestra en frames de acción y, en v5, conserva el estado si una sustitución
pausa el turno. Lo limpia en decisiones posteriores al turno completo. Los
replays ya archivados con versiones anteriores mantienen su información original.

Los ocho casos nuevos están preparados pero necesitan ejecutarse en el binario
v5 de ROG. La comprobación de clima/terreno solo acredita estado y duración,
no todos sus modificadores de daño. El smoke usa equipos sintéticos aislados,
no es una validación de legalidad de sets ni un sustituto de pruebas de cada
efecto y sus interacciones. Continúan pendientes efectos restantes, visual
en los tres módulos y typecheck/build.

## Comprobaciones locales

Desde la raíz de pkmn, con Battle Lab detenido en ROG:

```powershell
git pull --ff-only origin desarrollo
node --test tests/replay-playback.test.mjs
py -3.11 -m unittest battle_lab.test_openvgc_sparring_log
py -3.11 scripts/build-openvgc-sparring-trace.py
py -3.11 scripts/check-openvgc-battle-effects.py
```

La última orden usa el Python del runtime activo e imprime el binario que
comprueba. La compilación v5 conserva la extensión oficial intacta y verifica
el smoke de sesión antes de instalar; no activa otro modelo ni modifica
historial. Confirmar aparte typecheck/build y los indicadores en Sparring,
Analyzer y matchup. El smoke dirigido no sustituye el corpus diferencial de
upstream ni un caso reproducible de cada efecto. Ante una divergencia real,
registrar versión, equipos/acciones, observación pública y diferencia esperada,
y corregir el motor autoritativo antes de marcarla resuelta.
