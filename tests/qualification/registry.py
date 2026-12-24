"""Image files for the guest's stand-in ghcr.io (mirror.py serves them). Throwaway guest only.

  registry.py fetch <tag>   copy a published release, byte for byte. Ends with 3 if there is none
  registry.py add <tag>     take an image built here, as `docker save` on stdin
"""
import hashlib
import json
from pathlib import Path
import platform
import shutil
import sys
import tarfile
import tempfile
import urllib.error
import urllib.request

ROOT = Path("/var/lib/argus-qa/registry")
BLOBS = ROOT / "blobs"
REPO = "griffin31-public/argus"
INDEX = "application/vnd.oci.image.index.v1+json"
ARCH = {"x86_64": "amd64", "aarch64": "arm64"}[platform.machine()]


def save(data, digest=None):
    name = hashlib.sha256(data).hexdigest()
    assert digest in (None, "sha256:" + name)
    (BLOBS / name).write_bytes(data)
    return "sha256:" + name


def fetch(tag):
    base = "https://ghcr.io"
    with urllib.request.urlopen(f"{base}/token?scope=repository:{REPO}:pull", timeout=30) as answer:
        token = json.load(answer)["token"]

    def get(kind, ref):
        request = urllib.request.Request(f"{base}/v2/{REPO}/{kind}/{ref}", headers={
            "Accept": INDEX + ", application/vnd.oci.image.manifest.v1+json"})
        # Not sent on to the host that a blob download redirects to.
        request.add_unredirected_header("Authorization", "Bearer " + token)
        with urllib.request.urlopen(request, timeout=300) as answer:
            return answer.read()

    try:
        raw = get("manifests", tag)
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            sys.exit(3)
        raise
    index = json.loads(raw)
    assert index["mediaType"] == INDEX
    digest, = [m["digest"] for m in index["manifests"] if m.get("platform", {}).get("architecture") == ARCH]
    manifest = get("manifests", digest)
    save(manifest, digest)
    image = json.loads(manifest)
    for blob in [image["config"], *image["layers"]]:
        save(get("blobs", blob["digest"]), blob["digest"])
    (ROOT / "tags" / tag).write_text(save(raw))


def add(tag):
    with tempfile.TemporaryDirectory() as scratch:
        with tarfile.open(fileobj=sys.stdin.buffer, mode="r|") as archive:
            archive.extractall(scratch, filter="data")
        files = Path(scratch)
        entry, = json.loads((files / "index.json").read_text())["manifests"]
        if "manifest.list" in entry["mediaType"] or "index" in entry["mediaType"]:
            entry, = json.loads((files / "blobs/sha256" / entry["digest"][7:]).read_text())["manifests"]
        for blob in (files / "blobs/sha256").iterdir():
            shutil.copyfile(blob, BLOBS / blob.name)
    # The release is a list with one image per architecture. Here it has only this one.
    member = {k: entry[k] for k in ("mediaType", "digest", "size")}
    member["platform"] = {"architecture": ARCH, "os": "linux"}
    digest = save(json.dumps({"schemaVersion": 2, "mediaType": INDEX, "manifests": [member]}).encode())
    (ROOT / "tags" / tag).write_text(digest)
    # docker.sh answers for this image, and refuses it until signed/<digest> names a tag and commit.
    (ROOT / "local" / digest[7:]).touch()


if __name__ == "__main__":
    for folder in ("blobs", "tags", "local", "signed"):
        (ROOT / folder).mkdir(parents=True, exist_ok=True)
    {"fetch": fetch, "add": add}[sys.argv[1]](sys.argv[2])
