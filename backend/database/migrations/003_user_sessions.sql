-- Server-side sessions. Every login creates a row; the signed token carries its id ("sid"). A token is only accepted while its row
-- is neither revoked nor expired, so logout, password change/reset and deactivation take effect immediately.
-- Additive only: nothing existing is altered. Safe to run on a database that already holds data.
CREATE TABLE IF NOT EXISTS user_sessions (
  session_id     UUID PRIMARY KEY,
  user_id        INT  NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at     TIMESTAMPTZ NOT NULL,
  revoked_at     TIMESTAMPTZ,
  revoked_reason VARCHAR(40),
  last_seen_at   TIMESTAMPTZ,
  ip_address     VARCHAR(64),
  user_agent     VARCHAR(255),
  CONSTRAINT user_sessions_revoked_pair CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user_active ON user_sessions(user_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires ON user_sessions(expires_at);
