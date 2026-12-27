import { asyncHandler, unauthorized, badRequest } from '../utils/errors.js';
import { hashPassword, verifyPassword, passwordPolicyError } from '../utils/passwords.js';
import { createSession, revokeSession, revokeUserSessions } from '../services/sessionService.js';
import { logAudit } from '../services/auditService.js';
import { parse, str, secret } from '../validators/rules.js';

const DEMO_PASSWORD = 'School@123';
let dummyHash; // used so "unknown user" takes as long as "wrong password" (no account enumeration by timing)
const getDummyHash = async (rounds) => (dummyHash ??= await hashPassword('not-a-real-password', rounds));

const publicUser = (u) => ({
  id: u.user_id ?? u.userId, userId: u.user_id ?? u.userId, username: u.username, role: u.role,
  fullName: u.full_name ?? u.fullName, mustChangePassword: u.must_change_password ?? u.mustChangePassword,
});

export const login = asyncHandler(async (req, res) => {
  const { pool, config, loginLimiter, log } = req.app.locals.ctx;
  const { username, password } = parse(req.body, { username: str({ max: 100 }), password: secret() });

  loginLimiter.check(req.ip, username);
  const { rows } = await pool.query(
    `SELECT u.user_id, u.username, u.password_hash, u.role, u.status, u.full_name, u.must_change_password, u.is_demo, t.status AS teacher_status
       FROM users u LEFT JOIN teachers t ON t.user_id = u.user_id WHERE lower(u.username) = lower($1)`, [username]);
  const user = rows[0];
  const ok = await verifyPassword(password, user ? user.password_hash : await getDummyHash(config.bcryptRounds));
  const active = user && user.status === 'ACTIVE' && (user.role !== 'TEACHER' || user.teacher_status === 'ACTIVE');
  if (!user || !ok || !active) {
    loginLimiter.recordFailure(req.ip, username);
    log.warn(`[auth] failed login username=${JSON.stringify(String(username).slice(0, 40))} ip=${req.ip} request=${req.id}`);
    throw unauthorized('Invalid credentials', 'INVALID_CREDENTIALS'); // same message for every failure reason
  }
  loginLimiter.recordSuccess(req.ip, username);
  await pool.query('UPDATE users SET last_login_at = NOW() WHERE user_id = $1', [user.user_id]);
  res.set('Cache-Control', 'no-store');
  const { token, expiresAt } = await createSession(pool, user, config, { ip: req.ip, userAgent: req.get('user-agent') });
  // The documented demo password must be replaced before real use: tell the client so it can say so.
  const warnings = user.is_demo && password === DEMO_PASSWORD ? ['DEFAULT_DEMO_PASSWORD'] : [];
  res.json({ token, expiresAt: expiresAt.toISOString(), user: { ...publicUser(user), warnings } });
});

/** Ends this session on the server. Idempotent: a token that is already ended still answers 200. */
export const logout = asyncHandler(async (req, res) => {
  const { pool } = req.app.locals.ctx;
  await revokeSession(pool, req.user.sessionId, 'LOGOUT');
  res.set('Cache-Control', 'no-store');
  res.json({ message: 'Signed out' });
});

/** Ends every session of this user, including the current one (lost phone, shared computer). */
export const logoutEverywhere = asyncHandler(async (req, res) => {
  const { pool } = req.app.locals.ctx;
  const ended = await revokeUserSessions(pool, req.user.userId, 'LOGOUT_ALL');
  res.json({ message: 'Signed out everywhere', sessionsEnded: ended });
});

export const me = asyncHandler(async (req, res) => {
  const { pool } = req.app.locals.ctx;
  const profile = req.user.role === 'TEACHER'
    ? (await pool.query(`SELECT t.teacher_id, t.name, t.mobile_number FROM teachers t WHERE t.user_id=$1`, [req.user.userId])).rows[0]
    : (await pool.query(`SELECT a.admin_id, a.name FROM admins a WHERE a.user_id=$1`, [req.user.userId])).rows[0];
  res.set('Cache-Control', 'no-store');
  res.json({ user: { ...publicUser(req.user), profile: profile || null } });
});

export const changePassword = asyncHandler(async (req, res) => {
  const { pool, config, loginLimiter } = req.app.locals.ctx;
  const { currentPassword, newPassword } = parse(req.body, { currentPassword: secret(), newPassword: secret() });
  const key = `pw:${req.user.userId}`;
  loginLimiter.check(req.ip, key);
  const { rows } = await pool.query('SELECT password_hash FROM users WHERE user_id=$1', [req.user.userId]);
  if (!(await verifyPassword(currentPassword, rows[0].password_hash))) {
    loginLimiter.recordFailure(req.ip, key);
    throw badRequest('Your current password is incorrect', 'WRONG_PASSWORD');
  }
  const problem = passwordPolicyError(newPassword, { username: req.user.username });
  if (problem) throw badRequest(problem, 'WEAK_PASSWORD');
  if (currentPassword === newPassword) throw badRequest('The new password must be different from the current one', 'SAME_PASSWORD');
  await pool.query('UPDATE users SET password_hash=$2, must_change_password=FALSE WHERE user_id=$1', [req.user.userId, await hashPassword(newPassword, config.bcryptRounds)]);
  // a changed password ends every OTHER session (someone else may have been using the old one); this one stays signed in
  const ended = await revokeUserSessions(pool, req.user.userId, 'PASSWORD_CHANGED', req.user.sessionId);
  await logAudit(pool, { actorUserId: req.user.userId, action: 'PASSWORD_CHANGED', entityType: 'user', entityId: req.user.userId, details: { otherSessionsEnded: ended } });
  loginLimiter.recordSuccess(req.ip, key);
  res.json({ message: 'Password changed successfully' });
});
