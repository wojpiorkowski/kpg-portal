#!/usr/bin/env python3
"""Szyfruje materiały z folderu z treścią (jawne pliki) do data/ w repozytorium.

Użycie:
    python3 tools/build.py <folder_z_treścią>

Folder z treścią (NIE trafia do repozytorium):
    catalog.json                      lista przedmiotów i lekcji
    <przedmiot>/lekcja-01/lesson.json raport, fiszki, test
    <przedmiot>/lekcja-01/audio.m4a   (oraz slides.pdf, infographic.png)

Do szyfrowania potrzebny jest tylko klucz publiczny z data/keys.json,
więc dodawanie lekcji nie wymaga dostępu do klucza prywatnego.
"""
import base64
import hashlib
import json
import os
import re
import sys
from pathlib import Path

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
INFO = b"kpg-portal-v1"
MAGIC = b"KPG1"


def load_public_key():
    keys = json.loads((DATA / "keys.json").read_text())
    raw = base64.b64decode(keys["pub"])
    return ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), raw)


def encrypt(pub, plaintext: bytes) -> bytes:
    eph = ec.generate_private_key(ec.SECP256R1())
    shared = eph.exchange(ec.ECDH(), pub)
    key = HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=INFO).derive(shared)
    iv = os.urandom(12)
    eph_raw = eph.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )
    return MAGIC + eph_raw + iv + AESGCM(key).encrypt(iv, plaintext, None)


def opaque_name(rel: str) -> str:
    # Nazwy plików w repo nie zdradzają treści.
    return hashlib.sha256(("kpg:" + rel).encode()).hexdigest()[:24] + ".bin"


def stamp_assets():
    """Wersjonuje zasoby w index.html i importach app.js (?v=hash), żeby przeglądarki nie trzymały starego CSS/JS."""
    imp = re.compile(r"(from '\./[\w.-]+\.js)(?:\?v=\w+)?'")
    h = hashlib.sha256()
    for f in sorted((ROOT / "assets").glob("*")):
        if f.suffix in (".css", ".js"):
            h.update(imp.sub(r"\1'", f.read_text()).encode())
    v = h.hexdigest()[:8]
    idx = ROOT / "index.html"
    txt = re.sub(r'(assets/[\w.-]+\.(?:css|js))\?v=\w+', r'\1?v=' + v, idx.read_text())
    idx.write_text(txt)
    for f in (ROOT / "assets").glob("*.js"):
        t = f.read_text()
        t2 = imp.sub(lambda m: m.group(1) + "?v=" + v + "'", t)
        if t2 != t:
            f.write_text(t2)
    print("wersja zasobów:", v)


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    src = Path(sys.argv[1]).resolve()
    pub = load_public_key()
    out = DATA / "enc"
    out.mkdir(parents=True, exist_ok=True)

    catalog = json.loads((src / "catalog.json").read_text())
    manifest = {}  # ścieżka względna -> zaszyfrowany plik
    stamps_file = src / ".build-stamps.json"
    stamps = json.loads(stamps_file.read_text()) if stamps_file.exists() else {}
    wanted = set()
    # Pliki już opublikowane, których nie ma w folderze z treścią (np. nowy kontener): .keep-files.json = {ścieżka: nazwa}
    # (mapa „files” z odszyfrowanego katalogu). Zostają w repo i w manifeście, nic ich nie kasuje.
    keep_file = src / ".keep-files.json"
    if keep_file.exists():
        for rel, name in json.loads(keep_file.read_text()).items():
            manifest[rel] = name
            wanted.add(name)
    for path in sorted(src.rglob("*")):
        if path.is_dir() or path.name.startswith("."):
            continue
        rel = path.relative_to(src).as_posix()
        if rel == "catalog.json":
            continue
        name = opaque_name(rel)
        manifest[rel] = name
        wanted.add(name)
        target = out / name
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        # Nie szyfruj ponownie niezmienionych plików (mniejsze commity).
        # Odciski trzymamy w folderze z treścią, nie w repozytorium.
        if target.exists() and stamps.get(rel) == digest:
            continue
        target.write_bytes(encrypt(pub, path.read_bytes()))
        stamps[rel] = digest
        print("zaszyfrowano", rel, "->", name)

    catalog["files"] = manifest
    (out / "catalog.bin").write_bytes(encrypt(pub, json.dumps(catalog, ensure_ascii=False).encode()))
    wanted.add("catalog.bin")

    stamps_file.write_text(json.dumps(stamps, indent=1))
    stamp_assets()
    for f in out.iterdir():
        if f.name not in wanted:
            f.unlink()
            print("usunięto", f.name)
    print("gotowe:", len(manifest), "plików")


if __name__ == "__main__":
    main()
