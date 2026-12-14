-- Production-readiness changes. Apply once after migration 0006.
CREATE TABLE IF NOT EXISTS business_settings (
 id INTEGER PRIMARY KEY CHECK(id=1),
 seller_name TEXT NOT NULL DEFAULT '',
 seller_address TEXT NOT NULL DEFAULT '',
 seller_contact TEXT NOT NULL DEFAULT 'offstreetsonsports@gmail.com',
 vat_status TEXT NOT NULL DEFAULT 'unknown' CHECK(vat_status IN ('unknown','non-vat','vat')),
 payment_details TEXT NOT NULL DEFAULT '',
 payment_terms TEXT NOT NULL DEFAULT '',
 default_deposit_pence INTEGER CHECK(default_deposit_pence IS NULL OR default_deposit_pence BETWEEN 0 AND 100000000),
 version INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO business_settings(id) VALUES(1);
ALTER TABLE admin_users ADD COLUMN mfa_secret TEXT;
ALTER TABLE admin_users ADD COLUMN mfa_last_step INTEGER NOT NULL DEFAULT -1;
CREATE TABLE IF NOT EXISTS admin_mfa_pending (
 username TEXT PRIMARY KEY REFERENCES admin_users(username) ON DELETE CASCADE,
 encrypted_secret TEXT NOT NULL,
 credential_version INTEGER NOT NULL,
 expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_mfa_codes (
 username TEXT NOT NULL REFERENCES admin_users(username) ON DELETE CASCADE,
 code_hash TEXT NOT NULL,
 PRIMARY KEY(username,code_hash)
);
-- Existing files are unreviewed until the owner records a scan.
ALTER TABLE attachments ADD COLUMN review_state TEXT NOT NULL DEFAULT 'pending' CHECK(review_state IN ('pending','released','rejected'));
ALTER TABLE attachments ADD COLUMN reviewed_at TEXT;
