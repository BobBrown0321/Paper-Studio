"""Install unmodified, pinned upstream tools. No npm postinstall hooks or arbitrary archive extraction."""
from pathlib import Path
import hashlib
import io
import tarfile
import urllib.request

VERSION = "0.17.119"
DEST = Path(__file__).resolve().parents[1] / "resources" / "analog-canvas" / VERSION
URL = f"https://github.com/cascode-ai/analog-canvas/releases/download/mcp-v{VERSION}/"
TOOLS = {
    "analog-canvas-mcp.mjs": (
        f"analog-canvas-mcp-server-{VERSION}.tgz",
        "a055fda458df59e11297036be8a69bf0635663ec62ef8181a9953e197464e061",
        "04247fd37b89bc26e8dfa66ad010ff3b982a3d9f7d71886c2471e4c598bba774"),
    "analog-canvas-headless.mjs": (
        f"analog-canvas-headless-{VERSION}.mjs",
        "fb10cefa872a998dd9daa086e24d6b34c62fc007cde7bf93e9eeb38971cbcf3c",
        "fb10cefa872a998dd9daa086e24d6b34c62fc007cde7bf93e9eeb38971cbcf3c")
}


def install():
    DEST.mkdir(parents=True, exist_ok=True)
    for name, (asset, digest, final_digest) in TOOLS.items():
        target = DEST / name
        if target.is_file() and hashlib.sha256(target.read_bytes()).hexdigest() == final_digest:
            print("Verified", name)
            continue
        with urllib.request.urlopen(URL + asset, timeout=120) as response:
            data = response.read(24 * 1024 * 1024)
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError("Unexpected upstream artifact " + asset)
        if asset.endswith(".tgz"):
            with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
                data = archive.extractfile("package/bin/" + name).read()
        if hashlib.sha256(data).hexdigest() != final_digest:
            raise ValueError("Unexpected executable " + name)
        target.write_bytes(data)
        print("Installed", name)


if __name__ == "__main__":
    install()
