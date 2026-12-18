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
| Mecánicas | OpenVGC fijado: 82/82 aprobados en ROG con v9 según Ies (66/66 en v8) | Ejecutar el smoke real; no se certifica que todas las mecánicas estén correctas |
| Observación nativa v6 | Estados volátiles públicos de ocupantes visibles, contadores públicos de Perish Song/Stockpile; mismo campo, log y archivo | Estados que la observación no proporciona no se deducen. No se exponen reservas, elección no ejecutada, Choice lock, duración de sueño ni HP interno rival |
| Trace v9 (v8 + causas de acciones impedidas) | Estado de campo/bando, guardias y volátiles visibles adicionales; lectura de inspect y eventos confirmados, con causa de inmunidad/absorción, no cambia reglas | Requiere recompilar extensión aislada; las versiones previas conservan cobertura parcial |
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

**Estado**: 66/66 confirmados en ROG el 17/12/2026 con v8. Ies compartió
también compilación/instalación aislada aprobadas y smoke de sesión completo:
proyección, timeline/KO, roster/Mega/rewind, Fake Out, contrato hoja abierta,
snapshots, detalles de golpe, archivo JSON y aislamiento, sesión interactiva,
rechazos/cambios forzados/ramas (486.8 ms). No acredita typecheck/build o
validación visual integral.

## Sexta fase: auditoría final dirigida (82 escenarios preparados)

El origen de evidencia se mantiene separado: ejecución nativa confirmada,
escenario preparado, identidad reconocida, y representación en el campo.
El manifiesto [battle-effects-catalog-md.json](battle-effects-catalog-md.json)
se extrae del bucket M-D del upstream fijado: 30 filas del ladder agrupadas en 20 equipos/120 sets, con 110
movimientos distintos, 33 habilidades, 29 objetos y 39 especies. **No es
un listado de todos los sets o entidades legales de la regulación.** Para
cada categoría registra frecuencia en la muestra y referencias de escenarios
que aíslan conscientemente el efecto, no usos incidentales. Una referencia
a un escenario todavía no aprobado no acredita su funcionamiento.

La auditoría `scripts/check-openvgc-effect-catalog.py` resuelve los nombres
en el runtime activo, comprueba PP positivos en el formato para movimientos
y registra cuántos identificadores tienen casos dirigidos. Genera diagnósticos
de desconocidos separados de la cobertura mecánica; no confunde una búsqueda
exitosa con una implementación correcta. Se fija commit/huella del bucket
en el manifiesto, sin reproducir pastes de terceros.

El código upstream fijo resuelve las cadenas M-C y M-D (BO1/BO3) a
`Format::ChampionsMC`; eso explica qué reglas ejecuta, no acredita una
validación de legalidad M-D por sí sola. Su tabla de soporte no enumera
habilidades sin portar y enumera 13 objetos históricos; esa declaración
es información de upstream, no una auditoría independiente. El árbol
contiene 972 fixtures JSON bajo tools/diff/fixtures, 945 en corpus, con
múltiples generaciones; se inventariaron archivos, no se ejecutó su runner
diferencial ni se atribuyeron a M-D. Las mecánicas históricas o de formatos
diferentes no forman parte del gate M-D sin evidencia de vigencia.

| Riesgo identificado | 16 casos adicionales |
| --- | --- |
| Causa de acción impedida | Sueño, parálisis completa, autogolpe de confusión, congelación, recarga |
| Inmunidad real por habilidad | Good as Gold vs Mold Breaker, Prankster contra Dark |
| Meta de daño/orden | Grassy Glide, Helping Hand, Aurora Veil (Snow + Light Clay), Assault Vest |
| Respuesta de habilidad | Defiant, Competitive y Toxic Debris |
| Reemplazos por movimiento | U-turn y Parting Shot |

Trace v9 conserva el flinch anterior y añade `cant` con una causa pública
permitida, exclusivamente cuando la rama real impide ejecutar la acción.
No revela el movimiento seleccionado ni la tirada RNG. También instrumenta
inmunidades reales de Good as Gold, Prankster contra Dark, Wonder Guard y
Oblivious; estas dos últimas no tienen una prueba aislada en esta ronda.
La UI utiliza el detalle en vivo y archivos nativos sin mostrar flecha de
un ataque no ejecutado; el daño neto de autogolpe se conserva aparte.
No se modifican reglas, pesos, OBS_VERSION ni instalación oficial.

**Estado**: 66/66 real v8; 80/82 en la primera ejecución v9; Ies confirma 82/82 tras la corrección del fixture el 18/12/2026. Pruebas locales:
15 Python de log y 30 Node de playback, proyección/acciones/roster,
sintaxis y anclas Rust fijadas, referencias de 82 casos y auditoría de
identificadores con control negativo sintético. Auditor nativo aprobado en ROG: 110/110 movimientos, 29/29 objetos, 33/33 habilidades, 39/39 especies (211/211). Binario SHA256 `9594eea6d6f16cf80e39b9c40a7bb35ebf852e170dcd426b6644c66a439d2fdb`. Sólo se ha confirmado la resolución de los identificadores de la muestra, no la legalidad exhaustiva. Queda pendiente el gate visual/compilación de la aplicación.

## Criterio de cierre y brechas residuales

- 18/12/2026: Ies reportó 80/82 en ROG con v9. Las pruebas 68 (Paralysis)
  y 70 (Freeze) no alcanzaban un bloqueo porque el receptor tenía Covert
  Cloak, que impide efectos secundarios de Nuzzle/Ice Beam. El fixture
  conserva ahora el objeto base del receptor para ambos casos; distingue
  fallo de aplicación, ausencia de evento/ejecución y ausencia de bloqueo
  confirmado, sin inferir la causa. El motor v9 queda intacto. 10 controles
  sintéticos del fixture aprobados; Ies confirma la reejecución completa nativa 82/82.
- Auditoría de la muestra v9: 211/211 identificadores reconocidos. La salida
  distingue referencias a casos dirigidos de la mera resolución de IDs; el
  conteo de origen es 30 filas, 20 equipos y 120 sets.
- Validar compilación/typecheck y smoke HTTP local, así como la representación
  en Sparring, Replay Analyzer (nativo y protocolo explícito) y Matchup. No
  declarar aprobado un plano sin evidencia.
- Definir siguientes casos por ocurrencias del meta o hallazgos de uso real:
  p. ej. habilidades Liquid Voice/Pixilate, Adaptability, Dragon's Maw,
  Choice Band/Specs, Dire Claw, Magma Storm, Throat Chop, curaciones y
  combinaciones no aisladas. Muchas pasan por rutas generales de estado,
  daño, cambios de stats, item/ability y máscara; deben seguir siendo
  clasificadas como no comprobadas de forma independiente hasta tener
  evidencia. Healing Wish y Doom Desire tienen proyección sin caso propio.
- La cobertura de las familias probadas no equivale a probar todos los
  movimientos, habilidades, objetos ni combinaciones. Tras validar el gate
  se puede pasar esta ronda a observación y registrar futuras divergencias
  como casos reproducibles, sin introducir simulación paralela en la UI.

## Comprobaciones locales

Desde la raíz de pkmn, con Battle Lab detenido en ROG:

```powershell
git pull --ff-only origin desarrollo
node --test tests/replay-playback.test.mjs
py -3.11 -m unittest battle_lab.test_openvgc_sparring_log
py -3.11 scripts/build-openvgc-sparring-trace.py
py -3.11 scripts/check-openvgc-battle-effects.py
py -3.11 scripts/check-openvgc-effect-catalog.py
node --test tests/replay-playback.test.mjs tests/openvgc-matchup.test.mjs
npx tsc --noEmit
npm run build
```

Las órdenes de comprobación nativa usan el Python del runtime activo e imprimen el binario que
comprueban. La compilación v9 conserva la extensión oficial intacta y verifica
el smoke de sesión antes de instalar; no activa otro modelo ni modifica
historial. Confirmar aparte typecheck/build y los indicadores en Sparring,
Analyzer y matchup. El smoke dirigido no sustituye el corpus diferencial de
upstream ni un caso reproducible de cada efecto. Ante una divergencia real,
registrar versión, equipos/acciones, observación pública y diferencia esperada,
y corregir el motor autoritativo antes de marcarla resuelta.


### Verificación visual manual (con Battle Lab reiniciado)

1. Sparring: provocar acción impedida (sueño o parálisis), comprobar que no
   muestra movimiento pendiente ni flecha de ataque; comprobar además daño,
   estados, sustitución, bloqueo, clima y terreno. Retroceder/reproducir.
2. Guardar la partida y abrirla en Replay Analyzer. Verificar los mismos
   eventos y porcentajes, posición de Wish/Future Sight tras un cambio,
   información de hoja abierta, historial y aislamiento del rival.
3. Preparar un matchup y abrir una partida generada; avanzar/retroceder
   y verificar indicadores compartidos, sin recalcular reglas en el visor.
4. Con servicio iniciado en localhost:8765, ejecutar
   `py -3.11 scripts/openvgc-sparring-http-smoke.py`. Reportar build/typecheck
   por separado si el entorno de Windows no admite el wrapper Bash.

Los archivos históricos no adquieren retrospectivamente detalles que el
runtime anterior no registró. No se promueve main durante este gate.
