-- Run once, after migrations 0001 and 0002.
ALTER TABLE orders ADD COLUMN published_quote_pence INTEGER CHECK(published_quote_pence >= 0);
ALTER TABLE orders ADD COLUMN quote_revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN quote_accepted_revision INTEGER;
ALTER TABLE orders ADD COLUMN additional_paid_pence INTEGER NOT NULL DEFAULT 0 CHECK(additional_paid_pence >= 0);
ALTER TABLE orders ADD COLUMN action_needed TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN follow_up_date TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN last_seen_event_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE attachments ADD COLUMN upload_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS attachments_upload_id ON attachments(order_id,upload_id);
CREATE INDEX IF NOT EXISTS orders_follow_up ON orders(follow_up_date);
