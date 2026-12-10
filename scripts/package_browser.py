"""Build the portable browser bundle and, optionally, the independent source archive."""
import argparse
import os
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parents[1]
DESTINATION = ROOT / "artifacts" / "reality-engine-browser.zip"
SOURCE_DESTINATION = ROOT / "artifacts" / "reality-engine-source.zip"
VENDOR = [
    "LICENSE",
    "build/three.module.js",
    "build/three.core.js",
    "examples/jsm/controls/OrbitControls.js",
    "examples/jsm/controls/TransformControls.js",
    "examples/jsm/objects/Sky.js",
]
FILES = ["README.md", "LICENSE", "requirements.txt", "requirements-physics.txt", "THIRD_PARTY_NOTICES.md",
         "scripts/run_backend.py", "MASTER_SPECIFICATION.md", "docs/REQUIREMENTS_MATRIX.md",
         "DEVELOPMENT_STATE.md", "ENGINEERING_REPORT.md", "docs/PERSONAL_WORLD.md",
         "docs/PROGRAMMABLE_WORLD_PLAN.md", "docs/INTEGRATION_EVIDENCE.md", "docs/SUBMISSION.md"]
SOURCE_ROOTS = ("backend","docs","preview","schemas","scripts","tests","verification",
                "unreal/RealityEngine/Source","unreal/RealityEngine/Config","unreal/RealityEngine/Content",
                "web_engine/src","web_engine/tests","web_engine/tools","web_engine/vendor","web_engine/models")
SOURCE_FILES = (".gitignore","README.md","LICENSE","requirements.txt","requirements-physics.txt","pyproject.toml","THIRD_PARTY_NOTICES.md",
                "MASTER_SPECIFICATION.md","DEVELOPMENT_STATE.md","ENGINEERING_REPORT.md",
                "unreal/RealityEngine/RealityEngine.uproject","web_engine/package.json","web_engine/README.md",
                "web_engine/DEVELOPMENT_STATE.md","web_engine/ENGINEERING_REPORT.md","web_engine/build-manifest.json")
EXCLUDED_DIRS = {"node_modules","__pycache__",".git",".venv","Saved","Intermediate"}
START = """Reality Engine browser distribution

Extract the archive, then install the Python dependencies in a virtual environment.
Its browser renderer is included in this archive.

Windows PowerShell:
  python -m venv .venv
  ./.venv/Scripts/python.exe -m pip install -r requirements.txt
  Optional, for solid-body contact and restitution:
  ./.venv/Scripts/python.exe -m pip install -r requirements-physics.txt
  ./.venv/Scripts/python.exe scripts/run_backend.py --port 8776

Open http://127.0.0.1:8776/world/
See docs/PERSONAL_WORLD.md for the review API and supported features.
"""


def browser_paths():
    paths = [ROOT / name for name in FILES]
    paths.extend((ROOT / "backend" / "reality_engine").rglob("*.py"))
    paths.extend((ROOT / "schemas").glob("*.json"))
    paths.extend(p for p in (ROOT / "preview").iterdir() if p.is_file() and p.suffix in {".html", ".css", ".js", ".json"})
    paths.extend(ROOT / "preview" / "node_modules" / "three" / name for name in VENDOR)
    return paths


def source_paths():
    paths=[ROOT/name for name in SOURCE_FILES]
    for subtree in SOURCE_ROOTS:
        for folder,dirs,files in os.walk(ROOT/subtree):
            dirs[:]=[name for name in dirs if name not in EXCLUDED_DIRS]
            for name in files:
                path=Path(folder)/name
                if not path.is_symlink() and path.suffix not in {".pyc",".log",".key",".pem"} and not name.startswith(".env"):
                    paths.append(path)
    return paths


def package(destination,paths,*,launch=False):
    destination.parent.mkdir(exist_ok=True)
    temporary = destination.with_suffix(".tmp")
    with ZipFile(temporary, "w", ZIP_DEFLATED, compresslevel=6) as archive:
        for path in sorted(paths):
            archive.write(path, path.relative_to(ROOT).as_posix())
        if launch:
            archive.writestr("RUN_BROWSER.txt", START)
    with ZipFile(temporary) as archive:
        if archive.testzip() is not None:
            raise RuntimeError(f"{destination.name} failed its integrity check")
    temporary.replace(destination)
    print(destination)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source",action="store_true",help="Also package project source and its test suites")
    args=parser.parse_args()
    package(DESTINATION,browser_paths(),launch=True)
    if args.source:
        package(SOURCE_DESTINATION,source_paths())


if __name__ == "__main__":
    main()
