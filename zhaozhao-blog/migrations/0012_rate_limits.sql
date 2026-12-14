CREATE TABLE rate_limit_buckets (
  scope TEXT NOT NULL,
  key_hash TEXT NOT NULL,
  count INTEGER NOT NULL CHECK (count >= 0),
  reset_at TEXT NOT NULL,
  PRIMARY KEY (scope, key_hash)
);

CREATE INDEX idx_rate_limit_reset_at ON rate_limit_buckets(reset_at);
