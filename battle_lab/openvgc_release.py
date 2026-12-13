"""Pinned OpenVGC releases. No automatic activation or upstream code execution on check."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import stat
import subprocess
import tempfile
import urllib.request
import zipfile

REPO = Path(__file__).resolve().parents[1]
MANIFEST = Path(__file__).with_name("openvgc_releases.json")
HOME = REPO / ".battle-lab-runtime" / "openvgc"
STATE = HOME / "active.json"
UPSTREAM = "https://github.com/HibikiDev/openVGCengine"
API = "https://api.github.com/repos/HibikiDev/openVGCengine/releases/latest"
LEGACY_ROOT = Path(r"D:\Descargas\openVGCengine-0.3.0-20261206-dcbae72-win64\openVGCengine")


def catalog():
    return json.loads(MANIFEST.read_text(encoding="utf-8"))


def read_state():
    if not STATE.exists():
        return {"active": catalog()["default"], "previous": None}
    return json.loads(STATE.read_text(encoding="utf-8"))


def release(version):
    return catalog()["releases"][version]


def root_for(version):
    return LEGACY_ROOT if version == catalog()["default"] else HOME / version / "openVGCengine"


def selected():
    # Explicit version is used by candidate validation and inherited workers.
    state = read_state()
    version = os.environ.get("OPENVGCENGINE_VERSION") or state["active"]
    spec = release(version)
    managed_root = state.get("root") if version == state["active"] else None
    root = Path(os.environ.get("OPENVGCENGINE_ROOT") or managed_root or root_for(version)).expanduser()
    return version, spec, root


def digest(path):
    h = hashlib.sha256()
    with Path(path).open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def atomic_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(dir=path.parent, prefix=".tmp-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(value, f, indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.replace(temp, path)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def check_latest(active=None):
    active = active or selected()[0]
    req = urllib.request.Request(API, headers={"Accept": "application/vnd.github+json", "User-Agent": "LikeNoOneEverWas"})
    with urllib.request.urlopen(req, timeout=10) as response:
        data = json.load(response)
    tag = data.get("tag_name", "")
    if not re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", tag) or data.get("draft") or data.get("prerelease"):
        raise ValueError("Release upstream no reconocida")
    version = tag[1:]
    return {"active": active, "checkpoint": release(active)["checkpoint"],
            "latest": version, "available": tuple(map(int, version.split("."))) > tuple(map(int, active.split("."))),
            "supported": version in catalog()["releases"], "url": UPSTREAM + "/releases/tag/" + tag}


def extract_safe(archive, target):
    # Never extract over an existing installation; reject traversal, symlinks,
    # Windows alternate data streams and ambiguous path aliases.
    with zipfile.ZipFile(archive) as z:
        seen = set()
        for info in z.infolist():
            name = info.filename.replace("\\", "/")
            parts = name.rstrip("/").split("/")
            if (not parts or any(p in ("", ".", "..") or ":" in p or p.endswith((" ", ".")) for p in parts)
                    or stat.S_ISLNK(info.external_attr >> 16)):
                raise ValueError("Ruta no permitida en ZIP: " + name)
            key = "/".join(parts).casefold()
            if key in seen:
                raise ValueError("Ruta duplicada en ZIP: " + name)
            seen.add(key)
        z.extractall(target)


def prepare(version):
    if os.name != "nt":
        raise ValueError("Este manifiesto prepara paquetes Windows x64")
    spec = release(version)
    if not spec.get("asset"):
        raise ValueError("No hay paquete de instalación fijado para esa versión")
    HOME.mkdir(parents=True, exist_ok=True)
    destination = HOME / version
    if destination.exists():
        raise ValueError("La versión ya existe; se conserva sin sobrescribir")
    with tempfile.TemporaryDirectory(dir=HOME, prefix="download-") as temp:
        temp = Path(temp)
        archive = temp / "release.zip"
        req = urllib.request.Request(UPSTREAM + "/releases/download/v" + version + "/" + spec["asset"],
                                     headers={"User-Agent": "LikeNoOneEverWas"})
        print("Descargando release " + version, flush=True)
        with urllib.request.urlopen(req, timeout=60) as response, archive.open("wb") as f:
            total = int(response.headers.get("Content-Length", "0"))
            done = 0
            for chunk in iter(lambda: response.read(1024 * 1024), b""):
                f.write(chunk)
                done += len(chunk)
                if done % (16 * 1024 * 1024) == 0:
                    print(f"Descarga: {done // (1024*1024)} MiB / {total // (1024*1024) if total else '?' } MiB", flush=True)
        if digest(archive) != spec["sha256"]:
            raise ValueError("SHA256 del ZIP no coincide")
        unpack = temp / "unpack"
        unpack.mkdir()
        extract_safe(archive, unpack)
        root = unpack / "openVGCengine"
        if not (root / "models" / spec["checkpoint"]).is_file() or not (root / "setup.cmd").is_file():
            raise ValueError("Estructura de release inesperada")
        # Record the actual weights and pins from the verified official archive.
        files = ["models/" + spec["checkpoint"], "models/reply_policy.pt", "models/preview_head.pt", "suite/pins.json"]
        atomic_json(unpack / "verified.json", {"version": version, "zipSha256": spec["sha256"],
                     "files": {name: digest(root / name) for name in files}})
        archive.rename(unpack / "release.zip")
        unpack.rename(destination)
    print("Preparada sin activar: " + str(root_for(version)), flush=True)
    print("Ejecuta setup.cmd dentro de esa carpeta antes de validar.", flush=True)


def candidate_env(version):
    env = dict(os.environ)
    env.update(OPENVGCENGINE_VERSION=version, OPENVGCENGINE_ROOT=str(root_for(version)))
    env.pop("OPENVGCENGINE_PYTHON", None)
    return env


def verified_files(version):
    directory = HOME / version
    root = root_for(version)
    record = json.loads((directory / "verified.json").read_text(encoding="utf-8"))
    spec = release(version)
    if record["version"] != version or record["zipSha256"] != spec["sha256"]:
        raise ValueError("Registro de descarga incompatible")
    expected_names = {"models/" + spec["checkpoint"], "models/reply_policy.pt", "models/preview_head.pt", "suite/pins.json"}
    if set(record["files"]) != expected_names or digest(directory / "release.zip") != spec["sha256"]:
        raise ValueError("Registro de integridad incompleto")
    for name, expected in record["files"].items():
        if digest(root / name) != expected:
            raise ValueError("Archivo modificado: " + name)
    return record


def candidate_python(version):
    root = root_for(version)
    python = next((p for p in (root / ".venv/Scripts/python.exe", root / "venv/Scripts/python.exe",
                              root / "python/python.exe", root / ".venv/bin/python", root / "venv/bin/python", root / "python/bin/python3") if p.is_file()), None)
    if python is None:
        raise ValueError("Ejecuta setup.cmd primero")
    return python


def candidate_identity(version):
    root = root_for(version)
    record = verified_files(version)
    trace = root / "sparring-trace" / ("vgc_engine.pyd" if os.name == "nt" else "vgc_engine.so")
    python = candidate_python(version)
    command = [str(python), "-c", "import vgc_engine as v; import hashlib; from pathlib import Path; assert v.OBS_VERSION=="+str(release(version)["obsVersion"])+"; print(hashlib.sha256(Path(v.__file__).read_bytes()).hexdigest())"]
    native = subprocess.check_output(command, env=candidate_env(version), cwd=root, text=True).strip().splitlines()[-1]
    if not re.fullmatch(r"[0-9a-f]{64}", native):
        raise ValueError("No se pudo identificar el binario nativo")
    sources = sorted((REPO / "battle_lab").glob("openvgc_*.py")) + sorted((REPO / "scripts").glob("*openvgc*.py")) + [MANIFEST]
    return {**record, "traceSha256": digest(trace), "nativeSha256": native,
            "integration": {str(p.relative_to(REPO)): digest(p) for p in sources}}


def validate(version):
    root = root_for(version)
    validated = HOME / version / "validated.json"
    validated.unlink(missing_ok=True)
    verified_files(version)
    python = candidate_python(version)
    env = candidate_env(version)
    commands = [
        [str(python), str(REPO / "scripts/build-openvgc-sparring-trace.py")],
        [str(python), str(REPO / "scripts/openvgc-rewind-smoke.py")],
        [str(python), str(REPO / "battle_lab/openvgc_sparring_policy.py"), "--smoke"],
        [str(python), str(REPO / "battle_lab/openvgc_sparring_search_smoke.py")],
    ]
    for i, command in enumerate(commands, 1):
        print(f"[{i}/{len(commands)}] {Path(command[1]).name}", flush=True)
        subprocess.run(command, env=env, cwd=root, check=True)
    identity = candidate_identity(version)
    atomic_json(HOME / version / "validated.json", identity)
    print("Smokes locales aprobados. Falta comprobar Fast/Search, BO3, replays y benchmark en la aplicación.", flush=True)


def require_validated(version):
    validated = json.loads((HOME / version / "validated.json").read_text(encoding="utf-8"))
    if validated != candidate_identity(version):
        raise ValueError("La validación no corresponde a los archivos actuales")


def benchmark(version, games, teams=None):
    require_stopped()
    require_validated(version)
    current, spec, root = selected()
    if current == version:
        raise ValueError("Ejecuta el benchmark antes de activar el candidato")
    baseline = (root / "models" / spec["checkpoint"]).resolve()
    if not baseline.is_file():
        raise ValueError("No se encontró el checkpoint estable: " + str(baseline))
    output = HOME / version / "benchmark.json"
    output.unlink(missing_ok=True)
    command = [str(candidate_python(version)), str(REPO / "battle_lab/openvgc_release_benchmark.py"),
               "--baseline", str(baseline), "--out", str(output), "--games", str(games),
               "--identity", digest(HOME / version / "validated.json")]
    if teams:
        command.extend(["--teams", str(Path(teams).resolve())])
    subprocess.run(command, cwd=root_for(version), env=candidate_env(version), check=True)


def run_candidate(version, command):
    if not command:
        raise ValueError("Indica el comando habitual de Battle Lab después de --")
    require_stopped()
    require_validated(version)
    subprocess.run(command, cwd=REPO, env=candidate_env(version), check=True)


def require_stopped():
    with socket.socket() as s:
        s.settimeout(0.5)
        if s.connect_ex(("127.0.0.1", 8765)) == 0:
            raise ValueError("Detén Battle Lab antes de cambiar la versión activa")


def activate(version):
    require_stopped()
    state = read_state()
    if version == state["active"]:
        return
    require_validated(version)
    if os.environ.get("OPENVGCENGINE_VERSION") or os.environ.get("OPENVGCENGINE_ROOT") or os.environ.get("OPENVGCENGINE_PYTHON"):
        raise ValueError("Quita las variables OPENVGCENGINE_* de esta terminal antes de activar")
    current_root = selected()[2].resolve()
    baseline = current_root / "models" / release(state["active"])["checkpoint"]
    if not baseline.is_file():
        raise ValueError("No se encontró el baseline para rollback")
    report = json.loads((HOME / version / "benchmark.json").read_text(encoding="utf-8"))
    if (report["validatedIdentitySha256"] != digest(HOME / version / "validated.json")
            or report["baselineSha256"] != digest(baseline) or report["candidateVersion"] != version
            or report["games"] < 4 or sum(report["counts"].values()) != report["games"]):
        raise ValueError("El benchmark no corresponde a las versiones actuales")
    atomic_json(STATE, {"active": version, "root": str(root_for(version).resolve()),
                        "previous": state["active"], "previousRoot": str(current_root)})


def rollback():
    require_stopped()
    state = read_state()
    if os.environ.get("OPENVGCENGINE_VERSION") or os.environ.get("OPENVGCENGINE_ROOT") or os.environ.get("OPENVGCENGINE_PYTHON"):
        raise ValueError("Quita las variables OPENVGCENGINE_* antes de rollback")
    previous = state.get("previous")
    if not previous:
        raise ValueError("No hay instalación previa disponible")
    prior_root = Path(state.get("previousRoot") or root_for(previous))
    if not prior_root.is_dir():
        raise ValueError("No hay instalación previa disponible")
    if previous != catalog()["default"]:
        require_validated(previous)
    atomic_json(STATE, {"active": previous, "root": str(prior_root), "previous": state["active"],
                        "previousRoot": str(selected()[2].resolve())})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("status")
    sub.add_parser("check")
    sub.add_parser("rollback")
    bench = sub.add_parser("benchmark")
    bench.add_argument("version", choices=list(catalog()["releases"]))
    bench.add_argument("--games", type=int, default=32)
    bench.add_argument("--teams", type=Path)
    run = sub.add_parser("run-candidate")
    run.add_argument("version", choices=list(catalog()["releases"]))
    run.add_argument("launcher", nargs=argparse.REMAINDER)
    for action in ("prepare", "validate", "activate"):
        p = sub.add_parser(action)
        p.add_argument("version", choices=list(catalog()["releases"]))
        if action == "activate":
            p.add_argument("--confirm-integration", action="store_true", required=True,
                           help="Confirma pruebas reales de aplicación y benchmark antes de promover")
    args = parser.parse_args()
    if args.command == "status":
        version, spec, root = selected()
        print(json.dumps({"active": version, "checkpoint": spec["checkpoint"], "root": str(root),
                          "previous": read_state().get("previous")}, indent=2))
    elif args.command == "check":
        print(json.dumps(check_latest(), indent=2))
    elif args.command == "rollback":
        rollback()
    elif args.command == "benchmark":
        benchmark(args.version, args.games, args.teams)
    elif args.command == "run-candidate":
        run_candidate(args.version, args.launcher[1:] if args.launcher[:1] == ["--"] else args.launcher)
    else:
        globals()[args.command](args.version)


if __name__ == "__main__":
    main()
