import hashlib
import json
import os
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
STATIC_ENTRIES = ("index.html", "manifest.json", "sw.js")
STATIC_DIRS = ("css", "js", "data", "assets")


def read_app_version():
    manifest = (ROOT / "android" / "AndroidManifest.xml").read_text(encoding="utf-8")
    match = re.search(r'android:versionName="([^"]+)"', manifest)
    return match.group(1) if match else "0.0.0"


def collect_files():
    files = list(STATIC_ENTRIES)
    for directory in STATIC_DIRS:
        base = ROOT / directory
        if not base.is_dir():
            continue
        for current, dirs, names in os.walk(base):
            dirs[:] = sorted(d for d in dirs if d != "__pycache__")
            for name in sorted(names):
                if name.startswith("."):
                    continue
                rel = Path(current, name).relative_to(ROOT).as_posix()
                files.append(rel)
    return sorted(set(files))


def main():
    app_version = read_app_version()
    files = collect_files()
    digest = hashlib.sha256()
    digest.update(app_version.encode("utf-8"))
    for rel in files:
        digest.update(rel.encode("utf-8"))
        digest.update(b"\0")
        digest.update((ROOT / rel).read_bytes())
        digest.update(b"\0")

    payload = {
        "version": f"{app_version}-{digest.hexdigest()[:12]}",
        "appVersion": app_version,
        "files": files,
    }
    output = ROOT / "hot-update.json"
    output.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
        newline="\n",
    )
    print(f"hot-update.json: {payload['version']} ({len(files)} files)")


if __name__ == "__main__":
    main()
