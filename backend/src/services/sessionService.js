// Server-side sessions (see migration 003). A JWT is only valid while its session row is active.
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Creates a session row and returns the signed token for it. */
export async function createSession(db, user, config, { ip, userAgent } = {}) {
  const sid = crypto.randomUUID();
  const token = jwt.sign({ userId: user.user_id, role: user.role, username: user.username, sid }, config.jwtSecret, { algorithm: 'HS256', expiresIn: config.jwtExpiresIn });
  const { exp } = jwt.decode(token);
  await db.query(
    'INSERT INTO user_sessions(session_id, user_id, expires_at, ip_address, user_agent) VALUES($1,$2,to_timestamp($3),$4,$5)',
    [sid, user.user_id, exp, String(ip || '').slice(0, 64) || null, String(userAgent || '').slice(0, 255) || null],
  );
  // housekeeping: forget sessions that ended more than a week ago (cheap, bounded, runs on login only)
  await db.query(`DELETE FROM user_sessions WHERE expires_at < NOW() - INTERVAL '7 days' OR revoked_at < NOW() - INTERVAL '7 days'`);
  return { token, sid, expiresAt: new Date(exp * 1000) };
}

/** Ends one session. Returns true when something was revoked. */
export async function revokeSession(db, sid, reason = 'LOGOUT') {
  const r = await db.query('UPDATE user_sessions SET revoked_at = NOW(), revoked_reason = $2 WHERE session_id = $1 AND revoked_at IS NULL', [sid, reason]);
  return r.rowCount > 0;
}

/** Ends every active session of a user, optionally keeping one (the one making the request). Returns how many were ended. */
export async function revokeUserSessions(db, userId, reason, exceptSid = null) {
  const r = await db.query(
    'UPDATE user_sessions SET revoked_at = NOW(), revoked_reason = $3 WHERE user_id = $1 AND revoked_at IS NULL AND ($2::uuid IS NULL OR session_id <> $2::uuid)',
    [userId, exceptSid, reason],
  );
  return r.rowCount;
}
