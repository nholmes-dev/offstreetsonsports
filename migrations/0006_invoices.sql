-- Immutable, one-per-order non-VAT invoice snapshots.
CREATE TABLE IF NOT EXISTS invoices (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 order_id TEXT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE RESTRICT,
 quote_revision INTEGER NOT NULL,
 seller_name TEXT NOT NULL,
 seller_address TEXT NOT NULL,
 seller_contact TEXT NOT NULL,
 buyer_name TEXT NOT NULL,
 buyer_address TEXT NOT NULL,
 description TEXT NOT NULL,
 supply_date TEXT NOT NULL,
 issue_date TEXT NOT NULL,
 total_pence INTEGER NOT NULL CHECK(total_pence>=0),
 paid_pence INTEGER NOT NULL CHECK(paid_pence>=0)
);
