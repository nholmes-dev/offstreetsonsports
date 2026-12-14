CREATE TABLE IF NOT EXISTS catalogue_config (
 id INTEGER PRIMARY KEY CHECK(id=1), draft_json TEXT, published_json TEXT,
 version INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO catalogue_config(id) VALUES(1);
CREATE TABLE IF NOT EXISTS catalogue_history (
 revision INTEGER PRIMARY KEY,snapshot_json TEXT NOT NULL,actor TEXT NOT NULL,
 published_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
