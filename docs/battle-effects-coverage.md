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
| Mecánicas | OpenVGC fijado: 49/49 casos aprobados en ROG con v7; 66 escenarios preparados para v8 | Ejecutar el smoke real; no se certifica que todas las mecánicas estén correctas |
| Observación nativa v6 | Estados volátiles públicos de ocupantes visibles, contadores públicos de Perish Song/Stockpile; mismo campo, log y archivo | Estados que la observación no proporciona no se deducen. No se exponen reservas, elección no ejecutada, Choice lock, duración de sueño ni HP interno rival |
| Trace v8 (v7 + efectos diferidos por posición y supresión) | Estado de campo/bando, guardias y volátiles visibles adicionales; lectura de inspect y eventos confirmados, con causa de inmunidad/absorción, no cambia reglas | Requiere recompilar extensión aislada; las versiones previas conservan cobertura parcial |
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

Los once casos de la segunda fase pasaron en ROG con trace v5. La comprobación de clima/terreno solo acredita estado y duración,
no todos sus modificadores de daño. El smoke usa equipos sintéticos aislados,
no es una validación de legalidad de sets ni un sustituto de pruebas de cada
efecto y sus interacciones. Continúan pendientes efectos restantes, visual
en los tres módulos y typecheck/build.

## Tercera fase: 30 escenarios (19 adicionales)

| Familia | Nuevos casos |
| --- | --- |
| Estados | Flame Orb + daño residual; comparación de daño físico con Burn; Toxic Orb + escalada; Toxic Spikes + Poison; Nuzzle + Paralysis; Ice Beam + Freeze (con semillas fijas acotadas) |
| Volátiles | Leech Seed + daño/cambio; Encore/Disable + máscara real; Confusion + fin por cambio |
| Items | Focus Sash + control letal; Sitrus Berry + Belly Drum; Life Orb + recoil; Leftovers + curación; Choice Scarf + orden y máscara; Covert Cloak + prevención de flinch |
| Habilidades | Armor Tail + control de prioridad; Intimidate + Clear Amulet; Lightning Rod + redirección y boost |

Trace v6 registra también el bloqueo de prioridad por Armor Tail/Dazzling/Queenly Majesty en la rama real por objetivo. Añade presencia pública de Leech Seed, Curse, Aqua Ring,
Ingrain, Torment, Magnet Rise y Attract en ocupantes activos, sin revelar
identidades de fuente ni duración privada. No modifica la observación del modelo
ni OBS_VERSION. Para hojas abiertas, la proyección usa IDs de objeto/habilidad
de la observación para el ocupante aparente, nunca la identidad o inventario
de una reserva. El cero de objeto significa ausencia solo en hojas abiertas;
las observaciones antiguas sin campo siguen siendo desconocidas. El log compara
valores confirmados y no atribuye consumo o causa específica si no se registró.
El renderer y el roster conservan último estado público al salir del campo;
el paste rival conserva sus valores originales. La representación de Illusion
sigue la identidad aparente de la observación y no revela la identidad real.

Los 19 escenarios adicionales de v6 pasaron en ROG (30/30),
según la ejecución compartida el 17 de diciembre de 2026. Las pruebas de estados aleatorios usan un
conjunto acotado de semillas reproducibles, no alteran el RNG del motor.
No certifican todas las interacciones, ni todos los efectos adicionales de
volátiles, habilidades u objetos. Sigue pendiente typecheck/build y
comprobación visual de los tres visores.

## Cuarta fase: interacciones complejas (49 escenarios preparados)

| Familia | Casos adicionales |
| --- | --- |
| Redirección | Follow Me, Rage Powder, excepción Grass, Storm Drain; Lightning Rod ahora comprueba también causa y objetivo reales |
| Inmunidades | Flash Fire (incluido marcador mientras está activo), Water Absorb (curación), Sap Sipper (boost), Levitate frente a Mold Breaker |
| Cambios de estado | Haze, Clear Smog, Brick Break |
| Objetos / habilidades | Knock Off, Trick, Switcheroo, Unburden + White Herb |
| Golpes / contacto | Skill Link, Loaded Dice, Rough Skin + Rocky Helmet |
| Clima | Comparación de daño Fire bajo lluvia y sol |

Trace v7 instrumenta las ramas confirmadas de inmunidad por habilidad de
OpenVGC: Flash Fire, Soundproof, Telepathy, Volt Absorb, Water Absorb, Dry Skin,
Sap Sipper, Well-Baked Body, Wind Rider, Motor Drive, Earth Eater, Bulletproof,
Lightning Rod y Storm Drain. El destinatario se obtiene del motor tras la
redirección. La proyección conserva `kind: immune` y añade una causa pública
opcional, con lista permitida; no revela HP absoluto de rivales ni interpreta
causas desconocidas. El campo muestra Flash Fire únicamente si el native
volatile está activo. No modifica reglas, OBS_VERSION ni pesos del bot.
No todas las ramas instrumentadas tienen un caso independiente aún.

**Estado**: 49/49 confirmados en ROG con v7 (salida compartida por Ies el
17/12/2026). Follow Me comprueba daño redirigido y la inmunidad Fairy ante
Dragon Pulse por separado; el caso inicial exigía incorrectamente daño en
ambos. No acredita typecheck/build ni validación visual integral.

## Quinta fase: efectos especiales (66 escenarios preparados)

| Familia | Casos nuevos |
| --- | --- |
| Habilidades | Gastro Acid, Ability Shield, Worry Seed, Skill Swap, Neutralizing Gas y recuperación de habilidades |
| Campo e interacción | Gravity frente a Levitate; Magic Room frente a Leftovers; Psychic Terrain y prioridad; Misty/Electric Terrain y estados; Safeguard |
| Hazards | Sticky Web frente a ocupante terrestre/volador, Rapid Spin y Court Change |
| Resolución diferida / cambios | Wish cura al ocupante sustituto de la posición; Future Sight impacta después de cambiar ambos ocupantes; Eject Button consume el objeto y obliga a reemplazar sin KO |

Trace v8 exporta Wish, Healing Wish, Future Sight y Doom Desire por posición A/B
del bando, sin fuente privada ni cantidad de curación no observada. Wish y los
ataques diferidos usan los turnos restantes confirmados; Healing Wish solo
indica presencia. El sentinel interno de futuro indefinido (255) no se muestra
como 255 turnos. El impacto real de Future Sight/Doom Desire con lanzador en
reserva conserva objetivo visible, porcentaje, crítico y resultado, sin
asociarlo a otro ocupante activo ni revelar identidad/HP de la reserva.
Los indicadores se proyectan en el renderer tanto en la vista viva como el
archivo nativo. En logs externos se conservan efectos por posición solo cuando
hay una señal de inicio explícita y terminan por fin/impacto confirmado: no se
deducen estados de un movimiento seleccionado. Gastro Acid y Neutralizing Gas
se muestran por presencia nativa; la supresión individual por Neutralizing Gas
solo se proyecta al rival con hojas abiertas. No se altera OBS_VERSION, cálculo
mecánico ni modelo. No todos los efectos añadidos tienen escenarios aislados
(por ejemplo, Healing Wish y Doom Desire).

**Estado**: 49/49 confirmados con v7; 17 casos nuevos preparados, pendientes de
reconstrucción aislada y 66/66 en ROG. Local: 14 pruebas Python del log, 30 de
playback, proyección/acciones/roster, sintaxis y anclajes fuentes Rust fijadas
PASS; no compilación Rust ni ejecución nativa v8 ni verificación visual
integral.

## Cierre de la ampliación dirigida

1. Validar fase 5: trace v8, smoke de sesión y 66 casos en la ROG.
2. Fase 6: cotejar catálogo de efectos de la regulación con las entradas del
   motor fijado (incluidas sus pruebas y fixtures diferenciales); separar
   soportados con evidencia, pendientes, fuera de formato y discrepancias;
   ejecutar suite, smoke de archivo/rewind/ramas, typecheck/build y revisar
   visualmente Sparring, Analyzer y partidas de matchup.

La meta es cerrar la cobertura dirigida del formato y documentar brechas
reales; no declarar el 100% de combinaciones posibles. Las nuevas familias
descubiertas en la auditoría se convierten en casos reproducibles, no en
mecánicas inferidas por la UI.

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
comprueba. La compilación v8 conserva la extensión oficial intacta y verifica
el smoke de sesión antes de instalar; no activa otro modelo ni modifica
historial. Confirmar aparte typecheck/build y los indicadores en Sparring,
Analyzer y matchup. El smoke dirigido no sustituye el corpus diferencial de
upstream ni un caso reproducible de cada efecto. Ante una divergencia real,
registrar versión, equipos/acciones, observación pública y diferencia esperada,
y corregir el motor autoritativo antes de marcarla resuelta.
