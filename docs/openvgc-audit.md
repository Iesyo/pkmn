# Auditoría empírica OpenVGC (fase 1)
La auditoría usa el release oficial [v0.3.0](https://github.com/HibikiDev/openVGCengine/releases/tag/v0.3.0), M-D y ckpt_61000.pt. El diagnóstico estructural y la auditoría histórica LIGHT M-C siguen disponibles. No modifica los modelos de Nana ni la regulación global.

## Instalación local Windows
1. Descarga e instala el release oficial siguiendo su README en una carpeta independiente de pkmn. No abras simultáneamente su servidor web.
2. Actualiza el repositorio (sin sobrescribir cambios locales):
```powershell
git switch desarrollo
git pull --ff-only origin desarrollo
```
3. En la misma terminal PowerShell donde arrancas normalmente Nana/Battle Lab, indica la carpeta real de OpenVGC:
```powershell
$env:OPENVGCENGINE_ROOT = 'C:\ruta\openVGCengine'
```
Si el intérprete privado no se detecta, configura también OPENVGCENGINE_PYTHON con la ruta absoluta a su python.exe. Usa el entorno Python de OpenVGC, no el de Nana. Reinicia el launcher habitual de Battle Lab y el frontend.
```powershell
Invoke-RestMethod http://127.0.0.1:8765/openvgc-audit/health
```
ready=true indica que se localizaron los archivos; la carga real se verifica al iniciar la auditoría.

## Smoke
Abre Auditar mi Team, selecciona un equipo Champions con seis sets legales M-D y Stat Points y naturalezas explícitos. Ejecuta Fast / Rápido. Verifica que el modelo sea ckpt_61000.pt, el formato M-D, las partidas realmente completadas, los rivales aceptados/rechazados, el progreso y el informe. Prueba Search después de verificar Fast. No se permite correr simultáneamente Sparring/Auto Lab. Fast muestrea rivales uniformemente, no garantiza exactamente la misma cantidad de batallas por rival; Search usa un número par por rival con lados alternados. Los spreads/naturalezas faltantes de rivales se infieren y se contabilizan. Los resultados reflejan self-play, no predicción de resultados humanos. Se conservan hasta ocho trabajos recientes en memoria del servicio y archivos temporales; no constituyen historial persistente.

## Validación y alcance
Se comprobó sintaxis Python y el flujo API/subproceso con upstream simulado. Pendiente ejecución real del binario y modelo en ROG, build de frontend y validación de legalidad/rendimiento con equipos M-D. No promocionar a main antes de validar.