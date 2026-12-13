"""Collect verbatim installed production dependency notices after npm ci on Windows."""
import json
from pathlib import Path
import re

root = Path(__file__).resolve().parents[1]
packages = json.loads((root / "package-lock.json").read_text(encoding="utf8"))["packages"]
output = []
for name, info in sorted(packages.items()):
    if not name or info.get("dev"):
        continue
    folder = root / name
    if not folder.is_dir() and info.get("optional"):
        continue
    if name.startswith("node_modules/@napi-rs/canvas-"):
        folder = root / "node_modules/@napi-rs/canvas"
    docs = [p for p in sorted(folder.iterdir()) if p.is_file() and
            re.match(r"^(licen[cs]e|copying|notice)([. -]|$)", p.name, re.I)]
    if not docs:
        raise RuntimeError("Missing license text for " + name)
    pkg = name.split("node_modules/")[-1]
    output.append(f"=== {pkg} {info['version']} ({info.get('license', 'see below')}) ===")
    for doc in docs:
        output.append(doc.read_text(encoding="utf-8-sig").strip())
(root / "licenses/npm-runtime.txt").write_text("\n\n".join(output) + "\n", encoding="utf8")
