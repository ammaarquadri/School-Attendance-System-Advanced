// Phase 6 security regression tests: sessions, token handling, authorization matrix, mass assignment, rate limits,
// configuration validation, data exposure and log hygiene.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHarness, PASSWORD, TODAY } from './helpers/apiHarness.js';
import { configProblems, env } from '../src/config/env.js';

/** Lists every route of an Express 4 app as { method, path } (nested routers included). */
function listRoutes(app) {
  const out = [];
  const mountOf = (layer) => {
    const src = layer.regexp.source;
    if (src === '^\\/?(?=\\/|$)') return '';
    return src.replace(/^\^/, '').replace(/\\\/\?\(\?=\\\/\|\$\)$/, '').replace(/\\\//g, '/');
  };
  const walk = (stack, prefix) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const m of Object.keys(layer.route.methods)) out.push({ method: m.toUpperCase(), path: prefix + layer.route.path });
      } else if (layer.name === 'router' && layer.handle.stack) {
        walk(layer.handle.stack, prefix + mountOf(layer));
      }
    }
  };
  walk(app._router.stack, '');
  return out;
}
const concrete = (p) => p.replace(/:[A-Za-z]+/g, '1');

describe('sessions and tokens', () => {
  let h;
  before(async () => { h = await startHarness(); });
  after(async () => { await h.close(); });

  const login = async (username, password = PASSWORD) => (await h.api('POST', '/api/auth/login', { body: { username, password } }));
  const me = (token) => h.api('GET', '/api/auth/me', { token });

  test('login creates a server-side session (with expiry, ip and agent) and returns its expiry', async () => {
    const r = await login('teacher1');
    assert.equal(r.status, 200);
    assert.ok(Date.parse(r.body.expiresAt) > Date.now());
    const rows = await h.q(`SELECT s.* FROM user_sessions s JOIN users u USING(user_id) WHERE u.username='teacher1' ORDER BY created_at DESC LIMIT 1`);
    assert.equal(rows[0].revoked_at, null);
    assert.ok(rows[0].expires_at > new Date());
    assert.equal((await me(r.body.token)).status, 200);
  });

  test('logout ends only that session, immediately and for good; the other device stays signed in', async () => {
    const a = (await login('teacher2')).body.token; const b = (await login('teacher2')).body.token;
    const out = await h.api('POST', '/api/auth/logout', { token: a });
    assert.equal(out.status, 200);
    const after = await me(a);
    assert.deepEqual([after.status, after.body.code], [401, 'SESSION_ENDED']);
    assert.equal((await me(b)).status, 200, 'second session untouched');
    assert.equal((await h.api('POST', '/api/auth/logout', { token: a })).status, 401, 'a dead token cannot do anything, not even log out again');
    const row = (await h.q(`SELECT revoked_reason FROM user_sessions WHERE revoked_at IS NOT NULL ORDER BY revoked_at DESC LIMIT 1`))[0];
    assert.equal(row.revoked_reason, 'LOGOUT');
  });

  test('logout-all ends every session of the user, including the current one', async () => {
    const a = (await login('teacher3')).body.token; const b = (await login('teacher3')).body.token;
    const r = await h.api('POST', '/api/auth/logout-all', { token: a });
    assert.equal(r.status, 200);
    assert.ok(r.body.sessionsEnded >= 2);
    assert.equal((await me(a)).status, 401);
    assert.equal((await me(b)).status, 401);
  });

  test('changing the password ends all OTHER sessions but keeps the current one', async () => {
    const c = await h.makeClass({ students: 1 });
    const cur = (await login(c.username)).body.token; const other = (await login(c.username)).body.token;
    const r = await h.api('POST', '/api/auth/change-password', { token: cur, body: { currentPassword: PASSWORD, newPassword: 'Another#2026' } });
    assert.equal(r.status, 200);
    assert.equal((await me(cur)).status, 200);
    assert.equal((await me(other)).body.code, 'SESSION_ENDED');
    const audit = (await h.q(`SELECT details FROM audit_log WHERE action='PASSWORD_CHANGED' ORDER BY audit_id DESC LIMIT 1`))[0];
    assert.equal(audit.details.otherSessionsEnded, 1);
  });

  test('admin password reset and deactivation end the teacher\'s sessions; reactivating does not bring them back', async () => {
    const admin = await h.login('admin');
    const c = await h.makeClass({ students: 1 });
    const t1 = (await login(c.username)).body.token;
    assert.equal((await h.api('POST', `/api/admin/teachers/${c.teacherId}/reset-password`, { token: admin, body: { newPassword: 'Reset#2026' } })).status, 200);
    assert.equal((await me(t1)).body.code, 'SESSION_ENDED');
    const t2 = (await login(c.username, 'Reset#2026')).body.token;
    await h.api('PATCH', `/api/admin/teachers/${c.teacherId}/deactivate`, { token: admin });
    assert.equal((await me(t2)).status, 401);
    await h.api('PATCH', `/api/admin/teachers/${c.teacherId}/activate`, { token: admin });
    assert.equal((await me(t2)).body.code, 'SESSION_ENDED', 'an old token stays dead after reactivation');
    assert.equal((await login(c.username, 'Reset#2026')).status, 200, 'a fresh login works');
  });

  test('forged or malformed session claims are rejected', async () => {
    const real = (await login('admin')).body;
    const sid = (await h.q(`SELECT session_id FROM user_sessions s JOIN users u USING(user_id) WHERE u.username='admin' ORDER BY s.created_at DESC LIMIT 1`))[0].session_id;
    const adminId = real.user.id;
    const teacherSid = (await h.q(`SELECT session_id FROM user_sessions s JOIN users u USING(user_id) WHERE u.username='teacher1' ORDER BY s.created_at DESC LIMIT 1`))[0].session_id;
    const cases = {
      'no sid (an old-style token with the right secret)': { userId: adminId, role: 'ADMIN', username: 'admin' },
      'unknown sid': { userId: adminId, role: 'ADMIN', username: 'admin', sid: '11111111-1111-4111-8111-111111111111' },
      'someone else\'s sid': { userId: adminId, role: 'ADMIN', username: 'admin', sid: teacherSid },
      'sid that is not a uuid': { userId: adminId, role: 'ADMIN', username: 'admin', sid: "x'; DROP TABLE users;--" },
      'numeric sid': { userId: adminId, role: 'ADMIN', username: 'admin', sid: 12345 },
      'right sid but a role upgrade claim': { userId: (await h.q(`SELECT user_id FROM users WHERE username='teacher1'`))[0].user_id, role: 'ADMIN', username: 'teacher1', sid: teacherSid },
    };
    for (const [name, payload] of Object.entries(cases)) {
      const r = await me(h.signToken(payload, { expiresIn: '1h' }));
      assert.equal(r.status, 401, name);
      assert.doesNotMatch(r.text, /invalid input syntax|SELECT|uuid/i, name);
    }
    assert.equal((await me(h.signToken({ userId: adminId, role: 'ADMIN', username: 'admin', sid }, { expiresIn: '1h' }))).status, 200, 'control: a correctly signed token for a live session works');
  });

  test('an expired session row stops working even though the token itself is still valid', async () => {
    const { token } = (await login('teacher1')).body;
    await h.q(`UPDATE user_sessions SET expires_at = NOW() - INTERVAL '1 minute' WHERE session_id = (SELECT session_id FROM user_sessions ORDER BY created_at DESC LIMIT 1)`);
    assert.equal((await me(token)).body.code, 'SESSION_ENDED');
  });

  test('a user who must change the password can still log out (and nothing else)', async () => {
    const admin = await h.login('admin');
    const c = await h.makeClass({ students: 1 });
    await h.q(`UPDATE users SET must_change_password = TRUE WHERE user_id = $1`, [c.userId]);
    const t = (await login(c.username)).body.token;
    assert.equal((await h.api('GET', '/api/teacher/dashboard', { token: t })).body.code, 'PASSWORD_CHANGE_REQUIRED');
    assert.equal((await h.api('POST', '/api/auth/logout', { token: t })).status, 200);
    assert.equal((await me(t)).status, 401);
    void admin;
  });

  test('the published demo password raises a warning for demo accounts only, and never for others', async () => {
    const r = await login('admin');
    assert.deepEqual(r.body.user.warnings, ['DEFAULT_DEMO_PASSWORD']);
    const c = await h.makeClass({ students: 1 }); // not a demo user
    assert.deepEqual((await login(c.username)).body.user.warnings, []);
    const t = (await login('teacher2')).body.token; // change the demo password: the warning goes away
    await h.api('POST', '/api/auth/change-password', { token: t, body: { currentPassword: PASSWORD, newPassword: 'Mine#Secret1' } });
    assert.deepEqual((await login('teacher2', 'Mine#Secret1')).body.user.warnings, []);
  });
});

describe('authorization matrix (generated from the real route table)', () => {
  let h; let routes; let teacher; let admin; let mustChange;
  before(async () => {
    h = await startHarness();
    routes = listRoutes(h.app);
    admin = await h.login('admin'); teacher = await h.login('teacher1');
    const c = await h.makeClass({ students: 1 });
    await h.q('UPDATE users SET must_change_password = TRUE WHERE user_id = $1', [c.userId]);
    mustChange = (await h.api('POST', '/api/auth/login', { body: { username: c.username, password: PASSWORD } })).body.token;
  });
  after(async () => { await h.close(); });

  const PUBLIC = new Set(['GET /api/health', 'POST /api/auth/login']);
  const call = (r, token) => h.api(r.method, concrete(r.path), { token, body: ['POST', 'PUT', 'PATCH'].includes(r.method) ? {} : undefined });

  test('the route table is discovered (guards against this test silently checking nothing)', () => {
    assert.ok(routes.length >= 40, `found only ${routes.length} routes`);
    for (const must of ['GET /api/admin/dashboard', 'POST /api/teacher/classes/:id/attendance', 'POST /api/auth/logout', 'DELETE /api/admin/holidays/:id']) {
      assert.ok(routes.some((r) => `${r.method} ${r.path}` === must), `missing ${must}`);
    }
  });

  test('every non-public route rejects anonymous callers, garbage tokens and tokens without a live session with 401', async () => {
    const forged = h.signToken({ userId: 1, role: 'ADMIN', username: 'admin' }, { expiresIn: '1h' });
    for (const r of routes.filter((x) => !PUBLIC.has(`${x.method} ${x.path}`))) {
      for (const [label, token] of [['no token', undefined], ['garbage', 'abc.def.ghi'], ['sessionless token', forged]]) {
        const res = await call(r, token);
        assert.equal(res.status, 401, `${r.method} ${r.path} with ${label} -> ${res.status}`);
      }
    }
  });

  test('admin routes refuse teachers (403) and teacher routes refuse admins (403), for every route', async () => {
    for (const r of routes) {
      if (r.path.startsWith('/api/admin/')) assert.equal((await call(r, teacher)).status, 403, `teacher on ${r.method} ${r.path}`);
      if (r.path.startsWith('/api/teacher/')) assert.equal((await call(r, admin)).status, 403, `admin on ${r.method} ${r.path}`);
    }
  });

  test('while a temporary password is in use every route except the auth routes is blocked with PASSWORD_CHANGE_REQUIRED', async () => {
    for (const r of routes.filter((x) => !PUBLIC.has(`${x.method} ${x.path}`) && !x.path.startsWith('/api/auth/'))) {
      const res = await call(r, mustChange);
      assert.ok([403].includes(res.status), `${r.method} ${r.path} -> ${res.status}`);
      assert.ok(['PASSWORD_CHANGE_REQUIRED', 'WRONG_ROLE'].includes(res.body.code), `${r.method} ${r.path} -> ${res.body.code}`);
    }
  });

  test('a teacher can only touch their own classes (read, submit, history) - other classes and unknown ids are refused alike', async () => {
    const mine = await h.makeClass({ students: 2 }); const theirs = await h.makeClass({ students: 2 });
    const t = await h.login(mine.username);
    for (const id of [theirs.classId, 99999999]) {
      assert.equal((await h.api('GET', `/api/teacher/classes/${id}/attendance`, { token: t })).status, 403, `read ${id}`);
      assert.equal((await h.api('GET', `/api/teacher/classes/${id}/history`, { token: t })).status, 403, `history ${id}`);
      assert.equal((await h.api('POST', `/api/teacher/classes/${id}/attendance`, { token: t, body: { date: TODAY, attendance: h.entries(theirs.studentIds) } })).status, 403, `submit ${id}`);
    }
    assert.equal((await h.q('SELECT COUNT(*)::int n FROM attendance WHERE class_id=$1', [theirs.classId]))[0].n, 0, 'nothing was written');
    // students of another class cannot be smuggled into my submission
    const smuggle = await h.api('POST', `/api/teacher/classes/${mine.classId}/attendance`, { token: t, body: { date: TODAY, attendance: [...h.entries(mine.studentIds), ...h.entries(theirs.studentIds, theirs.studentIds)] } });
    assert.equal(smuggle.status, 400);
    assert.equal((await h.q('SELECT COUNT(*)::int n FROM attendance WHERE class_id=$1', [theirs.classId]))[0].n, 0);
  });

  test('mass assignment: unknown or privileged fields in bodies are ignored, a teacher account can never become an admin', async () => {
    const mk = await h.api('POST', '/api/admin/teachers', { token: admin, body: { username: 'sneaky', password: 'Temp#2026x', name: 'Sneaky Teacher', role: 'ADMIN', status: 'ACTIVE', must_change_password: false, is_demo: true, user_id: 1 } });
    assert.equal(mk.status, 201, mk.text);
    const u = (await h.q(`SELECT role, must_change_password, is_demo FROM users WHERE username='sneaky'`))[0];
    assert.deepEqual([u.role, u.must_change_password, u.is_demo], ['TEACHER', true, false]);
    const c = await h.makeClass({ students: 0 });
    const st = await h.api('POST', '/api/admin/students', { token: admin, body: { name: 'Mass Assign', classId: c.classId, status: 'INACTIVE', student_id: 1, is_demo: true, deactivated_at: '2020-01-01' } });
    assert.equal(st.status, 201);
    assert.deepEqual([st.body.student.status, st.body.student.is_demo], ['ACTIVE', false]);
    assert.equal((await h.api('POST', '/api/admin/teachers', { token: admin, body: { username: 'sneaky2', password: 'Temp#2026x', name: 'S Two', role: 'ADMIN' } })).body.teacher.username, 'sneaky2');
    assert.equal((await h.q(`SELECT COUNT(*)::int n FROM users WHERE role='ADMIN'`))[0].n, 1, 'still exactly one admin');
  });
});

describe('flood guard, configuration and exposure', () => {
  let h;
  before(async () => { h = await startHarness(); });
  after(async () => { await h.close(); });

  test('API limiter: over-limit callers get 429 with Retry-After; a limit of 0 switches it off', async () => {
    const url = await h.newApp({ apiRateLimitPerMinute: 5 });
    const codes = [];
    for (let i = 0; i < 7; i++) codes.push((await h.api('GET', '/api/health', { url })).status);
    assert.deepEqual(codes, [200, 200, 200, 200, 200, 429, 429]);
    const blocked = await h.api('GET', '/api/health', { url });
    assert.equal(blocked.body.code, 'RATE_LIMITED');
    assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
    const off = await h.newApp({ apiRateLimitPerMinute: 0 });
    for (let i = 0; i < 30; i++) assert.equal((await h.api('GET', '/api/health', { url: off })).status, 200);
  });

  test('configuration validation rejects unsafe or nonsensical settings with readable messages', () => {
    const good = { ...env, nodeEnv: 'development', port: 5000, bcryptRounds: 10, jwtExpiresIn: '8h', apiRateLimitPerMinute: 1200 };
    assert.deepEqual(configProblems(good), []);
    const bad = (patch) => configProblems({ ...good, ...patch });
    assert.match(bad({ bcryptRounds: 2 })[0], /BCRYPT_ROUNDS/);
    assert.match(bad({ nodeEnv: 'production', bcryptRounds: 8 })[0], /BCRYPT_ROUNDS/);
    assert.match(bad({ jwtExpiresIn: 'forever' })[0], /JWT_EXPIRES_IN/);
    assert.match(bad({ jwtExpiresIn: '30d' })[0], /7d/);
    assert.match(bad({ port: 70000 })[0], /PORT/);
    assert.match(bad({ schoolTimezone: 'Mars/Phobos' })[0], /SCHOOL_TIMEZONE/);
    assert.match(bad({ defaultCountryCode: '91' })[0], /DEFAULT_COUNTRY_CODE/);
    assert.match(bad({ apiRateLimitPerMinute: -1 })[0], /API_RATE_LIMIT/);
    assert.match(bad({ notifications: { ...env.notifications, simulateFailureRate: 3 } })[0], /SIMULATED_FAILURE_RATE/);
  });

  test('WhatsApp stays simulated by default and the default configuration never reaches for credentials', () => {
    assert.equal(env.notifications.provider, 'simulated');
    assert.equal(env.notifications.whatsappToken, '');
  });

  test('no response from any admin or teacher list endpoint contains password hashes, secrets or token internals', async () => {
    const admin = await h.login('admin'); const t = await h.login('teacher1');
    const cls = (await h.q(`SELECT class_id FROM classes LIMIT 1`))[0].class_id;
    const urls = ['/api/admin/dashboard', '/api/admin/classes', `/api/admin/classes/${cls}`, '/api/admin/students', '/api/admin/teachers', '/api/admin/holidays', '/api/admin/notifications', '/api/admin/attendance-audit', '/api/admin/audit-log', '/api/auth/me'];
    for (const u of urls) {
      const r = await h.api('GET', u, { token: admin });
      assert.equal(r.status, 200, u);
      assert.doesNotMatch(r.text, /password_hash|\$2[aby]\$|jwt|secret|session_id|user_sessions/i, u);
    }
    const mine = await h.api('GET', '/api/teacher/dashboard', { token: t });
    assert.doesNotMatch(mine.text, /password|\$2[aby]\$|parent_whatsapp|parent_number/i, 'teachers never receive parent phone numbers');
    const login = await h.api('POST', '/api/auth/login', { body: { username: 'admin', password: PASSWORD } });
    assert.deepEqual(Object.keys(login.body.user).filter((k) => /hash|password/i.test(k) && k !== 'mustChangePassword'), []);
  });

  test('security headers: CSP without inline scripts, no sniffing, no framing, no referrer leaks, no server banner', async () => {
    const r = await h.api('GET', '/api/health');
    const csp = r.headers.get('content-security-policy');
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /script-src 'self'/);
    assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'|unsafe-eval/);
    assert.match(csp, /frame-ancestors 'self'/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-powered-by'), null);
    assert.match(r.headers.get('referrer-policy'), /no-referrer/);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.ok(r.headers.get('x-request-id'));
  });

  test('logs contain no passwords or tokens, even for failed logins and server errors', async () => {
    const lines = [];
    const capture = (...a) => lines.push(a.map((x) => (x instanceof Error ? `${x.message}\n${x.stack}` : String(x))).join(' '));
    const url = await h.newApp({}, { log: { error: capture, warn: capture, log: capture } });
    await h.api('POST', '/api/auth/login', { url, body: { username: 'admin', password: 'Wrong-Password-123' } });
    const good = await h.api('POST', '/api/auth/login', { url, body: { username: 'admin', password: PASSWORD } });
    await h.api('GET', '/api/admin/students/1', { url, token: good.body.token });
    const out = lines.join('\n');
    assert.match(out, /failed login username="admin"/);
    for (const secret of ['Wrong-Password-123', PASSWORD, good.body.token]) assert.ok(!out.includes(secret), 'secret leaked into logs');
  });
});
