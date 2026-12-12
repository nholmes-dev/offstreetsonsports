#!/usr/bin/env python3
"""Offline D1/R2 backup manifest checker. Never contacts Cloudflare or mutates a DB.

Use a restored SQLite DB and a private directory containing R2 objects with
their original order-id/attachment-id keys. Keep all paths on encrypted storage.
"""
import argparse
import hashlib
import json
import re
import sqlite3
from pathlib import Path

def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()

def inventory(db, objects):
    root = objects.resolve(strict=True)
    if not root.is_dir():
        raise ValueError("Object directory must exist")
    rows = []
    with sqlite3.connect(db.resolve(strict=True).as_uri() + "?mode=ro", uri=True) as conn:
        if conn.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise ValueError("SQLite integrity check failed")
        if conn.execute("PRAGMA foreign_key_check").fetchone() is not None:
            raise ValueError("Foreign key check failed")
        attachments = conn.execute(
            "SELECT order_id,id,bytes FROM attachments ORDER BY order_id,id"
        ).fetchall()
        tracked = conn.execute("SELECT bytes FROM artwork_usage WHERE id=1").fetchone()
        if tracked is None or tracked[0] != sum(x[2] for x in attachments):
            raise ValueError("D1 artwork counter differs from attachment metadata")
    expected = set()
    for order_id, file_id, size in attachments:
        if not re.fullmatch(r"OSS-[A-F0-9]{16}", order_id) or not re.fullmatch(r"[a-f0-9]{32}", file_id):
            raise ValueError("Unexpected object key in database")
        key = order_id + "/" + file_id
        p = root / key
        if p.is_symlink() or p.parent.is_symlink() or not p.is_file():
            raise ValueError("Missing or unsafe artwork file")
        if p.stat().st_size != size:
            raise ValueError("Object size does not match D1")
        expected.add(key)
        rows.append({"key": key, "bytes": size, "sha256": digest(p)})
    actual = set()
    for path in root.rglob("*"):
        if path.is_symlink():
            raise ValueError("Symlinks are not allowed in object backup")
        if path.is_file():
            actual.add(path.relative_to(root).as_posix())
    if actual != expected:
        raise ValueError("Object inventory mismatch: missing=%d extra=%d" %
                         (len(expected - actual), len(actual - expected)))
    return {"format": 1, "objects": rows}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("create", "verify"))
    parser.add_argument("--database", type=Path, required=True)
    parser.add_argument("--objects", type=Path, required=True)
    parser.add_argument("--manifest", type=Path, required=True)
    args = parser.parse_args()
    try:
        if args.manifest.resolve().is_relative_to(args.objects.resolve()):
            raise ValueError("Store manifest outside the object directory")
        result = inventory(args.database, args.objects)
        if args.mode == "create":
            with args.manifest.open("x", encoding="utf-8") as f:
                json.dump(result, f, indent=2)
                f.write("\n")
        else:
            if json.loads(args.manifest.read_text(encoding="utf-8")) != result:
                raise ValueError("Restored object hashes differ from the original manifest")
        print("PASS: %d objects, %d bytes; SQLite integrity and references verified" %
              (len(result["objects"]), sum(x["bytes"] for x in result["objects"])))
    except (OSError, ValueError, sqlite3.Error) as exc:
        # Avoid dumping records, file names or credentials into shared logs.
        print("FAIL: backup verification failed (" + type(exc).__name__ + ")")
        raise SystemExit(1) from None

if __name__ == "__main__":
    main()
