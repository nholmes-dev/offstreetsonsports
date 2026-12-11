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
CREATE TRIGGER IF NOT EXISTS order_quote_published AFTER UPDATE OF quote_revision ON orders
WHEN NEW.quote_revision > OLD.quote_revision
BEGIN
 INSERT INTO events(order_id,actor,kind,body,visible) VALUES(NEW.id,'Off Streets On Sports','Quote published','Quote revision '||NEW.quote_revision||': £'||printf('%.2f',NEW.published_quote_pence/100.0),1);
END;
CREATE TRIGGER IF NOT EXISTS order_quote_accepted AFTER UPDATE OF quote_accepted_revision ON orders
WHEN NEW.quote_accepted_revision IS NOT NULL AND OLD.quote_accepted_revision IS NOT NEW.quote_accepted_revision
BEGIN
 INSERT INTO events(order_id,actor,kind,body,visible) VALUES(NEW.id,'Customer','Quote accepted','Accepted quote revision '||NEW.quote_revision||': £'||printf('%.2f',NEW.published_quote_pence/100.0),1);
END;
CREATE TRIGGER IF NOT EXISTS order_balance_history AFTER UPDATE OF additional_paid_pence ON orders
WHEN NEW.additional_paid_pence != OLD.additional_paid_pence
BEGIN
 INSERT INTO events(order_id,actor,kind,body,visible) VALUES(NEW.id,'Off Streets On Sports','Payment','Additional payments recorded: £'||printf('%.2f',NEW.additional_paid_pence/100.0),1);
END;
