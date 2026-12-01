CREATE TABLE IF NOT EXISTS nth_cms_account_state (
  site TEXT PRIMARY KEY NOT NULL,
  revision TEXT NOT NULL,
  accounts TEXT NOT NULL CHECK (json_valid(accounts) AND json_type(accounts) = 'array'),
  audit TEXT NOT NULL CHECK (json_valid(audit) AND json_type(audit) = 'array')
);

CREATE TABLE IF NOT EXISTS nth_cms_login_limit (
  site TEXT NOT NULL,
  bucket TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL,
  PRIMARY KEY (site, bucket)
);

CREATE INDEX IF NOT EXISTS nth_cms_login_expiry ON nth_cms_login_limit (site, expires_at);
