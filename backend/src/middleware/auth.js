import jwt from 'jsonwebtoken';
import { ApiError, unauthorized, forbidden, asyncHandler } from '../utils/errors.js';
import { UUID } from '../services/sessionService.js';

/**
 * Verifies the bearer token AND re-reads the account from the database, so a deactivated user
 * (or a changed role) loses access immediately instead of when the token expires.
 * Sets req.user = { userId, username, role, fullName, teacherId, mustChangePassword }.
 */
export const authenticate = asyncHandler(async (req, res, next) => {
  const { pool, config } = req.app.locals.ctx;
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) throw unauthorized('Authentication required', 'NO_TOKEN');

  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
  } catch (e) {
    if (e.name === 'TokenExpiredError') throw unauthorized('Your session has expired. Please log in again.', 'TOKEN_EXPIRED');
    throw unauthorized('Invalid authentication token', 'INVALID_TOKEN');
  }

  // tokens issued before sessions existed (or hand-made with a valid secret) carry no session id and are refused
  if (typeof payload.sid !== 'string' || !UUID.test(payload.sid)) throw unauthorized('Invalid authentication token', 'INVALID_TOKEN');

  const { rows } = await pool.query(
    `SELECT u.user_id, u.username, u.role, u.status, u.full_name, u.must_change_password,
            t.teacher_id, t.status AS teacher_status,
            s.session_id, s.revoked_at, s.expires_at, s.last_seen_at
       FROM users u LEFT JOIN teachers t ON t.user_id = u.user_id
       LEFT JOIN user_sessions s ON s.session_id = $2::uuid AND s.user_id = u.user_id
      WHERE u.user_id = $1`,
    [payload.userId, payload.sid],
  );
  const u = rows[0];
  if (!u || u.status !== 'ACTIVE' || (u.role === 'TEACHER' && u.teacher_status !== 'ACTIVE')) {
    throw unauthorized('This account is no longer active', 'ACCOUNT_DISABLED');
  }
  if (u.role !== payload.role) throw unauthorized('Invalid authentication token', 'INVALID_TOKEN');
  if (!u.session_id || u.revoked_at || new Date(u.expires_at) <= new Date()) throw unauthorized('Your session has ended. Please log in again.', 'SESSION_ENDED');
  // record activity at most every 5 minutes (one cheap UPDATE, not on every request)
  if (!u.last_seen_at || Date.now() - new Date(u.last_seen_at).getTime() > 5 * 60_000) {
    pool.query('UPDATE user_sessions SET last_seen_at = NOW() WHERE session_id = $1', [u.session_id]).catch(() => {});
  }

  req.user = {
    userId: u.user_id,
    username: u.username,
    role: u.role,
    fullName: u.full_name,
    teacherId: u.teacher_id ?? null,
    mustChangePassword: u.must_change_password,
    sessionId: u.session_id,
  };
  next();
});

/** Role gate. Must run after authenticate. */
export const allow = (...roles) => (req, res, next) => {
  if (!req.user) return next(unauthorized());
  if (!roles.includes(req.user.role)) return next(forbidden('You do not have access to this resource', 'WRONG_ROLE'));
  next();
};

/** Blocks everything except changing the password while an admin-issued temporary password is in use. */
export const requirePasswordChanged = (req, res, next) => {
  if (req.user?.mustChangePassword) {
    return next(new ApiError(403, 'PASSWORD_CHANGE_REQUIRED', 'You must change your temporary password before continuing'));
  }
  next();
};
