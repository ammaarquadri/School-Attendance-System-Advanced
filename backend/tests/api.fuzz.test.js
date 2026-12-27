// Phase 6: hostile-input regression tests. Whatever is sent, the API must answer 2xx/4xx (never 500), leak nothing, and keep the data intact.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHarness, PASSWORD, TODAY } from './helpers/apiHarness.js';

const NASTY = ['\u0000', 'a\u0000b', "' OR '1'='1", "'; DROP TABLE students;--", '%', '_', '\\', '"', '𝒳'.repeat(50), 'x'.repeat(5000), '../../etc/passwd', '<script>alert(1)</script>', '${7*7}', '‮', '9'.repeat(40), '-1', '1e999', 'NaN', '[object Object]'];

describe('hostile input', () => {
  let h; let admin; let teacher; let cls; let url;
  const api = (m, p, o = {}) => h.api(m, p, { url, ...o });
  before(async () => {
    h = await startHarness();
    url = await h.newApp({ apiRateLimitPerMinute: 0 }); // these tests send thousands of requests; the flood guard has its own test
    admin = await h.login('admin'); cls = await h.makeClass({ students: 2 }); teacher = await h.login(cls.username);
  });
  after(async () => { await h.close(); });

  const noLeak = (r, label) => {
    assert.ok(r.status < 500, `${label} -> ${r.status} ${r.text.slice(0, 200)}`);
    assert.doesNotMatch(r.text, /syntax error|invalid input|pg_|node_modules|at .*\.js:\d+|relation ".*" does not exist|SELECT .* FROM/i, `${label}: internal detail leaked`);
  };
  const tableCounts = async () => (await h.q(`SELECT (SELECT COUNT(*) FROM students) s,(SELECT COUNT(*) FROM users) u,(SELECT COUNT(*) FROM classes) c,(SELECT COUNT(*) FROM attendance) a`))[0];

  test('query strings: nasty values, arrays and nested objects on every admin list endpoint', async () => {
    const before = await tableCounts();
    const lists = ['/api/admin/students', '/api/admin/teachers', '/api/admin/classes', '/api/admin/holidays', '/api/admin/notifications', '/api/admin/attendance-audit', '/api/admin/audit-log'];
    for (const base of lists) {
      for (const v of NASTY) for (const k of ['search', 'q', 'classId', 'status', 'date', 'from', 'to', 'page', 'limit', 'sort', 'order']) {
        noLeak(await api('GET', `${base}?${k}=${encodeURIComponent(v)}`, { token: admin }), `${base}?${k}=${v.slice(0, 20)}`);
      }
      noLeak(await api('GET', `${base}?search[]=a&search[]=b&status[x]=1&__proto__[admin]=1`, { token: admin }), `${base} arrays`);
    }
    assert.deepEqual(await tableCounts(), before);
  });

  test('path ids: nasty, negative, huge and non-numeric ids are 4xx, never 500', async () => {
    for (const id of ['abc', '-1', '0', '99999999999999999999', '1.5', '%00', "1;DROP TABLE users", '1e3']) {
      for (const [m, u] of [['GET', `/api/admin/students/${id}`], ['PUT', `/api/admin/students/${id}`], ['DELETE', `/api/admin/holidays/${id}`], ['GET', `/api/admin/classes/${id}`], ['GET', `/api/teacher/classes/${id}/attendance`], ['POST', `/api/admin/teachers/${id}/reset-password`]]) {
        const r = await api(m, u, { token: u.startsWith('/api/teacher') ? teacher : admin, body: m === 'GET' || m === 'DELETE' ? undefined : {} });
        noLeak(r, `${m} ${u}`);
        assert.ok(r.status >= 400 && r.status < 500, `${m} ${u} -> ${r.status}`);
      }
    }
  });

  test('bodies: nasty strings in every writable text field produce a clean 4xx or a safely stored value', async () => {
    const before = await tableCounts();
    for (const v of NASTY) {
      noLeak(await api('POST', '/api/admin/students', { token: admin, body: { name: v, classId: cls.classId, parentWhatsapp: v, rollNo: v } }), `student ${v.slice(0, 15)}`);
      noLeak(await api('POST', '/api/admin/teachers', { token: admin, body: { username: v, password: v, name: v } }), `teacher ${v.slice(0, 15)}`);
      noLeak(await api('POST', '/api/admin/holidays', { token: admin, body: { date: v, name: v } }), `holiday ${v.slice(0, 15)}`);
      noLeak(await api('POST', '/api/auth/login', { body: { username: v, password: v } }), `login ${v.slice(0, 15)}`);
      noLeak(await api('POST', `/api/teacher/classes/${cls.classId}/attendance`, { token: teacher, body: { date: v, attendance: [{ studentId: v, status: v, reason: v }] } }), `attendance ${v.slice(0, 15)}`);
    }
    const after = await tableCounts();
    assert.equal(after.u, before.u, 'no teacher accounts were created by hostile input');
    assert.equal(after.a, before.a, 'no attendance was written by hostile input');
    assert.equal((await h.q(`SELECT to_regclass('students') t`))[0].t, 'students');
  });

  test('prototype pollution and wrongly typed bodies', async () => {
    const bodies = ['{"__proto__":{"role":"ADMIN"},"username":"p1","password":"Temp#2026x","name":"P One"}', '{"constructor":{"prototype":{"isAdmin":true}}}', '[]', 'null', '"str"', '123', '{"name":["a"],"classId":{"$gt":0}}', '{'.repeat(5000), `{"a":${'['.repeat(3000)}${']'.repeat(3000)}}`];
    for (const raw of bodies) {
      const r = await fetch(`${url}/api/admin/teachers`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${admin}` }, body: raw });
      assert.ok(r.status >= 200 && r.status < 500, `${raw.slice(0, 30)} -> ${r.status}`);
    }
    assert.equal(({}).role, undefined, 'Object.prototype was not polluted');
    assert.equal((await h.q(`SELECT COUNT(*)::int n FROM users WHERE role='ADMIN'`))[0].n, 1);
  });

  test('oversized bodies and wrong content types are refused cleanly', async () => {
    const big = await fetch(`${url}/api/admin/students`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${admin}` }, body: JSON.stringify({ name: 'x'.repeat(2_000_000) }) });
    assert.equal(big.status, 413);
    for (const ct of ['text/plain', 'application/xml', 'multipart/form-data; boundary=x']) {
      const r = await fetch(`${url}/api/auth/login`, { method: 'POST', headers: { 'content-type': ct }, body: '<a/>' });
      assert.ok(r.status >= 400 && r.status < 500, `${ct} -> ${r.status}`);
    }
    const r = await fetch(`${url}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad json' });
    assert.equal(r.status, 400);
    assert.doesNotMatch(await r.text(), /SyntaxError|at /);
  });

  test('authorization header oddities never crash the server', async () => {
    for (const hv of ['Bearer', 'Bearer ', 'Basic abc', 'bearer x', `Bearer ${'a'.repeat(20000)}`, 'Bearer \u0000x', 'Bearer a b c']) {
      let r = null;
      try { r = await fetch(`${url}/api/auth/me`, { headers: { authorization: hv } }); } catch { /* client refuses to send an illegal header: fine */ }
      if (r) assert.ok([401, 431].includes(r.status), `${hv.slice(0, 20)} -> ${r.status}`); // 431 = header too large, refused by Node itself
    }
    assert.equal((await api('GET', '/api/health')).status, 200, 'server still alive');
  });

  test('SQL injection in login and search does not bypass authentication or return foreign rows', async () => {
    const url = await h.newApp({ apiRateLimitPerMinute: 0 }); // fresh login limiter (earlier tests legitimately exhausted the shared one)
    for (const u of ["admin' --", "' OR 1=1 --", "admin'/*", '" OR ""="']) {
      assert.equal((await api('POST', '/api/auth/login', { url, body: { username: u, password: "' OR '1'='1" } })).status, 401, u);
    }
    const r = await api('GET', `/api/admin/students?search=${encodeURIComponent("%' OR 1=1 --")}`, { token: admin });
    assert.equal(r.status, 200);
    assert.equal((r.body.students || r.body.items || r.body.data || []).length, 0);
  });
});
