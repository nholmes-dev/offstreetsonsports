PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS orders (
 id TEXT PRIMARY KEY, submission_id TEXT UNIQUE, token_hash TEXT NOT NULL,
 source TEXT NOT NULL, customer_name TEXT NOT NULL, email TEXT NOT NULL DEFAULT '',
 phone TEXT NOT NULL DEFAULT '', title TEXT NOT NULL, details_json TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'New enquiry', deposit_paid INTEGER NOT NULL DEFAULT 0 CHECK(deposit_paid IN(0,1)),
 quote_pence INTEGER CHECK(quote_pence>=0), deposit_pence INTEGER NOT NULL DEFAULT 5000 CHECK(deposit_pence>=0),
 due_date TEXT NOT NULL DEFAULT '', tracking TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
 notification TEXT NOT NULL DEFAULT 'not_sent', version INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS orders_updated ON orders(updated_at DESC);
CREATE INDEX IF NOT EXISTS orders_status ON orders(status);
CREATE TABLE IF NOT EXISTS events (
 id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
 actor TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, visible INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS events_order ON events(order_id,id);
CREATE TABLE IF NOT EXISTS attachments (
 id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
 name TEXT NOT NULL, mime TEXT NOT NULL, bytes INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS attachments_order ON attachments(order_id);
