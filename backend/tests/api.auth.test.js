import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHarness, PASSWORD, JWT_SECRET } from './helpers/apiHarness.js';

describe('authentication, authorization, errors', () => {
  let h;
  before(async () => { h = await startHarness(); });
  after(async () => { await h.close(); });

  test('health endpoint works and states the notification mode', async () => {
    const r = await h.api('GET', '/api/health');
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.status, r.body.database, r.body.notifications], ['ok', 'connected', 'simulated']);
  });

  test('QA-01 admin login works; response has token and user, never a password hash', async () => {
    const r = await h.api('POST', '/api/auth/login', { body: { username: 'admin', password: PASSWORD } });
    assert.equal(r.status, 200);
    assert.ok(r.body.token.split('.').length === 3);
    assert.deepEqual([r.body.user.username, r.body.user.role, r.body.user.fullName], ['admin', 'ADMIN', 'School Administrator']);
    assert.doesNotMatch(r.text, /password_hash|\$2[aby]\$/);
  });

  test('QA-02 teacher login works (username is case-insensitive)', async () => {
    const r = await h.api('POST', '/api/auth/login', { body: { username: 'TEACHER1', password: PASSWORD } });
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.user.role, r.body.user.fullName], ['TEACHER', 'Ayesha Khan']);
  });

  test('QA-03 invalid logins are rejected with one identical message (no user enumeration)', async () => {
    const wrongPw = await h.api('POST', '/api/auth/login', { body: { username: 'admin', password: 'Wrong#123' } });
    const noUser = await h.api('POST', '/api/auth/login', { body: { username: 'nobody', password: 'Wrong#123' } });
    assert.equal(wrongPw.status, 401); assert.equal(noUser.status, 401);
    assert.deepEqual(wrongPw.body, noUser.body);
    assert.equal(wrongPw.body.code, 'INVALID_CREDENTIALS');
  });

  test('login input validation: missing fields -> 400, wrong types -> 400, never 500', async () => {
    assert.equal((await h.api('POST', '/api/auth/login', { body: {} })).status, 400);
    assert.equal((await h.api('POST', '/api/auth/login', { body: { username: 123, password: ['x'] } })).status, 400);
    assert.equal((await h.api('POST', '/api/auth/login', { body: { username: "admin' OR '1'='1", password: "x' OR '1'='1" } })).status, 401, 'SQL injection attempt is just a wrong password');
  });

  test('B8 login rate limiting: 5 failures -> 429 with Retry-After, even for the right password; other accounts unaffected', async () => {
    const url = await h.newApp();               // fresh limiter
    for (let i = 0; i < 5; i++) assert.equal((await h.api('POST', '/api/auth/login', { url, body: { username: 'teacher2', password: 'bad' } })).status, 401);
    const blocked = await h.api('POST', '/api/auth/login', { url, body: { username: 'teacher2', password: PASSWORD } });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.code, 'TOO_MANY_ATTEMPTS');
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    assert.equal((await h.api('POST', '/api/auth/login', { url, body: { username: 'teacher3', password: PASSWORD } })).status, 200);
  });

  test('QA-04 protected routes: no token / garbage / wrong secret / expired / alg=none are all 401', async () => {
    assert.equal((await h.api('GET', '/api/auth/me')).body.code, 'NO_TOKEN');
    assert.equal((await h.api('GET', '/api/admin/dashboard', { token: 'garbage' })).body.code, 'INVALID_TOKEN');
    const forged = h.signToken({ userId: 1, role: 'ADMIN', username: 'admin' }, {}, 'some-other-secret-'.padEnd(40, 'z'));
    assert.equal((await h.api('GET', '/api/admin/dashboard', { token: forged })).status, 401);
    const expired = h.signToken({ userId: 1, role: 'ADMIN', username: 'admin' }, { expiresIn: -10 });
    const e = await h.api('GET', '/api/admin/dashboard', { token: expired });
    assert.deepEqual([e.status, e.body.code], [401, 'TOKEN_EXPIRED']);
    const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from('{"userId":1,"role":"ADMIN"}').toString('base64url')}.`;
    assert.equal((await h.api('GET', '/api/admin/dashboard', { token: none })).status, 401);
  });

  test('role-based access: teacher cannot use admin routes; admin cannot use teacher routes', async () => {
    const t = await h.login('teacher1'); const a = await h.login('admin');
    for (const path of ['/api/admin/dashboard', '/api/admin/classes', '/api/admin/students', '/api/admin/teachers', '/api/admin/holidays', '/api/admin/notifications', '/api/admin/attendance-audit']) {
      const r = await h.api('GET', path, { token: t });
      assert.deepEqual([r.status, r.body.code], [403, 'WRONG_ROLE'], path);
    }
    assert.equal((await h.api('POST', '/api/admin/holidays', { token: t, body: { date: '2027-01-01', name: 'x' } })).status, 403);
    assert.equal((await h.api('DELETE', '/api/admin/classes/1', { token: t })).status, 403);
    assert.equal((await h.api('GET', '/api/teacher/classes', { token: a })).body.code, 'WRONG_ROLE');
  });

  test('B7 a deactivated account loses access immediately, even with a still-valid token', async () => {
    const c = await h.makeClass({ students: 1 });
    const token = await h.login(c.username);
    assert.equal((await h.api('GET', '/api/teacher/classes', { token })).status, 200);
    await h.q(`UPDATE users SET status='INACTIVE' WHERE user_id=$1`, [c.userId]);
    const r = await h.api('GET', '/api/teacher/classes', { token });
    assert.deepEqual([r.status, r.body.code], [401, 'ACCOUNT_DISABLED']);
    assert.equal((await h.api('POST', '/api/auth/login', { body: { username: c.username, password: PASSWORD } })).status, 401);
  });

  test('B5/B6 malformed JSON, unknown routes and bad ids give clean JSON errors, no stack traces or SQL', async () => {
    const a = await h.login('admin');
    const bad = await h.api('POST', '/api/auth/login', { raw: '{"username": ', headers: { 'Content-Type': 'application/json' } });
    assert.deepEqual([bad.status, bad.body.code], [400, 'INVALID_JSON']);
    assert.doesNotMatch(bad.text, /at .*\(|node_modules|SyntaxError/);
    const huge = await h.api('POST', '/api/auth/login', { raw: JSON.stringify({ username: 'a', password: 'x'.repeat(200_000) }), headers: { 'Content-Type': 'application/json' } });
    assert.equal(huge.status, 413);
    const nf = await h.api('GET', '/api/nope', { token: a });
    assert.deepEqual([nf.status, nf.body.code], [404, 'ROUTE_NOT_FOUND']);
    assert.equal((await h.api('GET', '/api/admin/classes/abc', { token: a })).status, 404);
    assert.equal((await h.api('GET', '/api/admin/students/99999999999', { token: a })).status, 404);
    const q = await h.api('GET', '/api/admin/dashboard?date=banana', { token: a });
    assert.deepEqual([q.status, q.body.code], [400, 'VALIDATION_ERROR']);
    assert.doesNotMatch(q.text, /invalid input syntax|SELECT|relation|constraint/i);
  });

  test('GET /auth/me and password change flow', async () => {
    const c = await h.makeClass({ students: 1 });
    const t = await h.login(c.username);
    assert.equal((await h.api('GET', '/api/auth/me', { token: t })).body.user.role, 'TEACHER');
    const bad = await h.api('POST', '/api/auth/change-password', { token: t, body: { currentPassword: 'nope1234', newPassword: 'Brand#New99' } });
    assert.deepEqual([bad.status, bad.body.code], [400, 'WRONG_PASSWORD']);
    assert.equal((await h.api('POST', '/api/auth/change-password', { token: t, body: { currentPassword: PASSWORD, newPassword: 'short' } })).body.code, 'WEAK_PASSWORD');
    assert.equal((await h.api('POST', '/api/auth/change-password', { token: t, body: { currentPassword: PASSWORD, newPassword: 'allletters' } })).body.code, 'WEAK_PASSWORD');
    assert.equal((await h.api('POST', '/api/auth/change-password', { token: t, body: { currentPassword: PASSWORD, newPassword: PASSWORD } })).body.code, 'SAME_PASSWORD');
    assert.equal((await h.api('POST', '/api/auth/change-password', { token: t, body: { currentPassword: PASSWORD, newPassword: 'Brand#New99' } })).status, 200);
    assert.equal((await h.api('POST', '/api/auth/login', { body: { username: c.username, password: PASSWORD } })).status, 401, 'old password no longer works');
    assert.equal((await h.api('POST', '/api/auth/login', { body: { username: c.username, password: 'Brand#New99' } })).status, 200);
    const hashRow = (await h.q('SELECT password_hash FROM users WHERE user_id=$1', [c.userId]))[0].password_hash;
    assert.match(hashRow, /^\$2[aby]\$/);
  });

  test('CORS: browser requests from an unknown origin are refused, the configured origin is allowed', async () => {
    const ok = await h.api('GET', '/api/health', { headers: { Origin: 'http://localhost:5173' } });
    assert.equal(ok.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    const evil = await h.api('GET', '/api/health', { headers: { Origin: 'http://evil.example' } });
    assert.equal(evil.status, 403);
  });

  test('security headers and no-store caching on API responses', async () => {
    const r = await h.api('GET', '/api/health');
    assert.equal(r.headers.get('x-powered-by'), null);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.ok(r.headers.get('x-request-id'));
  });
});
