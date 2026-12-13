"""Fetch source archives matching the specified portable dependencies, without executing them."""
from pathlib import Path
import hashlib
import json
import urllib.request

root = Path(__file__).resolve().parents[1]
dest = root / "release" / "sources"
dest.mkdir(parents=True, exist_ok=True)
for entry in json.loads((root / "licenses/python-sources.json").read_text(encoding="utf8")):
    name = entry["name"]
    if Path(name).name != name or not entry["url"].startswith("https://files.pythonhosted.org/"):
        raise ValueError(name)
    file = dest / name
    if file.is_file() and hashlib.sha256(file.read_bytes()).hexdigest() == entry["sha256"]:
        continue
    with urllib.request.urlopen(entry["url"], timeout=120) as stream:
        archive = stream.read(96 * 1024 * 1024)
    if hashlib.sha256(archive).hexdigest() != entry["sha256"]:
        raise ValueError("Source checksum failed for " + name)
    file.write_bytes(archive)
    print("Verified", name)
