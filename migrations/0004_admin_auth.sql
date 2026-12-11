-- Administrator authentication (apply once to the existing preview database).
CREATE TABLE IF NOT EXISTS admin_users (
 username TEXT PRIMARY KEY,
 salt TEXT NOT NULL,
 password_hash TEXT NOT NULL,
 credential_version INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_sessions (
 token_hash TEXT PRIMARY KEY,
 username TEXT NOT NULL REFERENCES admin_users(username) ON DELETE CASCADE,
 credential_version INTEGER NOT NULL,
 expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_sessions_expiry ON admin_sessions(expires_at);
CREATE TABLE IF NOT EXISTS admin_login_limits (
 bucket TEXT PRIMARY KEY,
 window_start INTEGER NOT NULL,
 attempts INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_auth_events (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 username TEXT NOT NULL,
 kind TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_auth_events_date ON admin_auth_events(created_at);
