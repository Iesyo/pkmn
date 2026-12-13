# Mantenimiento de OpenVGCengine (Windows/ROG)

La integración usa un manifiesto único en `battle_lab/openvgc_releases.json`. La versión inicial sigue siendo 0.3.0/ckpt_61000.pt. La candidata 0.3.2/ckpt_75000.pt usa el ZIP oficial Windows x64 con SHA256 fijado y el commit del tag público para la extensión de trace. El ZIP y el código público tienen identificadores de build distintos; no se infiere igualdad binaria del nombre.

Actualizar bases consulta GitHub desde Battle Lab local, muestra versión configurada y release disponible, y nunca instala ni activa. Las releases nuevas no incorporadas al manifiesto se muestran como pendientes de revisión. Las operaciones que escriben en disco se hacen desde PowerShell, no desde el proxy web.

## Preparar la candidata (no cambia la versión estable)

Desde la raíz de pkmn:

```powershell
git switch desarrollo
git pull --ff-only origin desarrollo
py -3.11 -m battle_lab.openvgc_release status
py -3.11 -m battle_lab.openvgc_release check
py -3.11 -m battle_lab.openvgc_release prepare 0.3.2
Push-Location .\.battle-lab-runtime\openvgc\0.3.2\openVGCengine
cmd /c setup.cmd
Pop-Location
```

Si setup.cmd falla, no continuar. El entorno oficial de Python se instala en la candidata; no abrir su servidor de aplicación. No usar el actualizador de la aplicación oficial sobre nuestra instalación estable. El gestor rechaza sobrescribir una carpeta candidata existente; conserva el ZIP descargado y sus hashes. La preparación solo admite paquetes fijados en el manifiesto.

## Validar y comparar

Detener Battle Lab antes de empezar, conservar el frontend y las bases locales. Git, Rust/cargo y MSVC son necesarios para recompilar la extensión de trace.

```powershell
py -3.11 -m unittest battle_lab.test_openvgc_release -v
py -3.11 -m battle_lab.openvgc_release validate 0.3.2
py -3.11 -m battle_lab.openvgc_release benchmark 0.3.2 --games 32
```

Validate verifica pesos y pins del paquete, recompila trace contra el commit fijado, comprueba OBS_VERSION, ejecuta smokes de rewind, política (incluye reglas BO3) y Search público. Guarda identidad de binario, trace, pesos y fuentes de integración. Un fallo invalida el recibo anterior; no activa.

Benchmark enfrenta ambos checkpoints con el motor candidato, Fast/head, CPU, semillas fijas, lados y equipos espejados en bloques de cuatro. Sin --teams usa una sola fixture sintética: smoke comparativo, no prueba de superioridad general. Opcionalmente usar --teams archivo.json (pares de equipos nativos M-D, cada lado con seis sets completos). Guarda score, W/L/T, tiempos, hashes y resultados en `.battle-lab-runtime/openvgc/0.3.2/benchmark.json`. No toca historial de usuario. No hay umbral de superioridad automático; revisar evidencia y decidir. Un fallo no genera un informe válido.

### Comparación diversificada del metajuego M-D

Después de aprobar validate, conservar el smoke de 32 partidas y usar el bucket de ladder incluido en el ZIP verificado:

```powershell
py -3.11 scripts/benchmark-release-meta.py 0.3.2
```

El script verifica que el bucket instalado coincide con el ZIP, usa el parser nativo en el Python candidato, valida los 20 equipos distintos, crea 190 pares y ejecuta el benchmark Fast/head existente con cuatro asignaciones de equipo y lado por par (760 partidas; 38 por arquetipo para el candidato). Guarda el benchmark anterior por hash, los inputs, los resultados y el resumen por matchup y arquetipo en `.battle-lab-runtime/openvgc/0.3.2/benchmark-meta.json`. La versión activa no cambia. No es un holdout independiente garantizado, los spreads se estiman por regla y las partidas de cada par son correlacionadas. No confundir un score Fast/head con fuerza BO3/Search.

## Probar en nuestra interfaz sin promover

Desde la misma raíz, usar run-candidate con el launcher habitual de Battle Lab y sus argumentos habituales, por ejemplo:

```powershell
py -3.11 -m battle_lab.openvgc_release run-candidate 0.3.2 -- .\.venv-battle-lab\Scripts\python.exe -m battle_lab.local_runtime
```

Este proceso hereda la versión candidata. El estado estable en disco sigue siendo 0.3.0. En otra terminal:

```powershell
Invoke-RestMethod http://127.0.0.1:8765/openvgc-audit/health
py -3.11 scripts/openvgc-sparring-http-smoke.py
```

Comprobar version 0.3.2, checkpoint ckpt_75000.pt y format M-D. Ejecutar el smoke HTTP con el Python habitual de Battle Lab si se requieren sus dependencias. Probar una serie BO3 completa, rewind, guardado manual, reapertura de replay anterior y nuevo, Auditoría Fast/Search, Replay Analyzer y matriz de selección. La caché existente separa por hash de checkpoint/binario/pins y versión; no borrar caché ni replays anteriores. Comparar tiempos y revisar benchmark. Detener candidato (Ctrl+C). El launcher normal recupera la versión estable hasta activar.

## Promover o regresar

Solo tras verificar las pruebas anteriores, con Battle Lab detenido y sin overrides OPENVGCENGINE_VERSION/ROOT/PYTHON en la terminal:

```powershell
py -3.11 -m battle_lab.openvgc_release activate 0.3.2 --confirm-integration
py -3.11 -m battle_lab.openvgc_release status
```

El comando exige recibo de validación vigente, benchmark correspondiente al candidato y baseline y confirmación explícita del operador. Reiniciar launcher habitual y verificar health. El estado activo se escribe atómicamente; ningún peso, base o historial se elimina. Para volver, detener Battle Lab y ejecutar:

```powershell
py -3.11 -m battle_lab.openvgc_release rollback
```

Reiniciar launcher habitual y verificar health. Si la instalación anterior no existe, el rollback se rechaza. El puerto estándar comprobado es 8765; si se usa uno personalizado, detenerlo también manualmente.

## Próximas releases

1. Detectar en Actualizar bases o con check.
2. Revisar delta upstream, cambios en OBS/ABI, modelos, pins, formato y trace; añadir entrada exacta del asset/sha/commit/checkpoint al manifiesto en desarrollo.
3. Reutilizar los smokes existentes y añadir solo los correspondientes al delta. Prepare, validate, benchmark y run-candidate; activar únicamente tras revisión.
4. Conservar baseline, resultados e identidad. No promover main automáticamente ni usar GitHub Actions.
