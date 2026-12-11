-- Additional workflow fields, proof revisions and storage guard (apply once).
ALTER TABLE orders ADD COLUMN supplier_name TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN supplier_reference TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN supplier_cost_pence INTEGER CHECK(supplier_cost_pence>=0);
ALTER TABLE orders ADD COLUMN event_date TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS design_proofs (
 order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL,
 attachment_id TEXT NOT NULL REFERENCES attachments(id),
 approved_at TEXT,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 PRIMARY KEY(order_id,revision)
);
CREATE TABLE IF NOT EXISTS admin_recovery_used (
 token_hash TEXT PRIMARY KEY,
 used_at INTEGER NOT NULL
);
-- Cap this application's total reserved artwork at 1 GiB per database.
CREATE TABLE IF NOT EXISTS artwork_usage (id INTEGER PRIMARY KEY CHECK(id=1), bytes INTEGER NOT NULL CHECK(bytes>=0));
INSERT OR IGNORE INTO artwork_usage(id,bytes) SELECT 1,COALESCE(SUM(bytes),0) FROM attachments;
CREATE TRIGGER IF NOT EXISTS artwork_capacity BEFORE INSERT ON attachments
WHEN (SELECT bytes FROM artwork_usage WHERE id=1)+NEW.bytes>1073741824
BEGIN SELECT RAISE(ABORT,'ARTWORK_CAPACITY'); END;
CREATE TRIGGER IF NOT EXISTS artwork_added AFTER INSERT ON attachments
BEGIN UPDATE artwork_usage SET bytes=bytes+NEW.bytes WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS artwork_removed AFTER DELETE ON attachments
BEGIN UPDATE artwork_usage SET bytes=bytes-OLD.bytes WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS design_published AFTER INSERT ON design_proofs
BEGIN INSERT INTO events(order_id,actor,kind,body,visible) VALUES(NEW.order_id,'Off Streets On Sports','Design published','Design proof revision '||NEW.revision||' is ready to review',1); END;
CREATE TRIGGER IF NOT EXISTS design_approved AFTER UPDATE OF approved_at ON design_proofs
WHEN OLD.approved_at IS NULL AND NEW.approved_at IS NOT NULL
BEGIN
 INSERT INTO events(order_id,actor,kind,body,visible) VALUES(NEW.order_id,'Customer','Design approved','Approved design proof revision '||NEW.revision,1);
 UPDATE orders SET version=version+1,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=NEW.order_id;
END;
