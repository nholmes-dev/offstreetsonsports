import importlib.util
import sqlite3
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("verify_artwork_backup", Path(__file__).parents[1] / "scripts" / "verify_artwork_backup.py")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

class BackupTests(unittest.TestCase):
    def test_manifest_and_corruption(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            db = root / "restore.sqlite"
            objects = root / "objects"
            order = "OSS-0123456789ABCDEF"
            attachment = "a" * 32
            p = objects / order / attachment
            p.parent.mkdir(parents=True)
            p.write_bytes(b"fixture")
            with sqlite3.connect(db) as conn:
                conn.executescript("CREATE TABLE attachments(order_id,id,bytes); CREATE TABLE artwork_usage(id,bytes); INSERT INTO artwork_usage VALUES(1,7);")
                conn.execute("INSERT INTO attachments VALUES(?,?,?)", (order, attachment, 7))
            original = mod.inventory(db, objects)
            self.assertEqual(original["objects"][0]["bytes"], 7)
            p.write_bytes(b"changed")
            self.assertNotEqual(mod.inventory(db, objects), original)
            p.write_bytes(b"fixture")
            (objects / "orphan").write_bytes(b"extra")
            with self.assertRaises(ValueError):
                mod.inventory(db, objects)
            (objects / "orphan").unlink()
            p.unlink()
            with self.assertRaises(ValueError):
                mod.inventory(db, objects)

if __name__ == "__main__":
    unittest.main()
