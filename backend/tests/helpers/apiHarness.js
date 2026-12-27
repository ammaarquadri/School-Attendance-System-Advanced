// Spins up the real Express app against a throw-away PostgreSQL database with a fixed clock and a
// controllable fake WhatsApp provider. Nothing here touches your real data.
import http from 'node:http';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import '../../src/config/pgTypes.js';
import { env } from '../../src/config/env.js';
import { createTestDb } from './testdb.js';
import { migrate } from '../../database/migrate.js';
import { seedDemo } from '../../database/seed/seed.js';
import { hashPassword } from '../../src/utils/passwords.js';
import { createApp } from '../../src/app.js';

export const TODAY = '2026-11-21';              // Saturday; 10:30 in India
export const NOW = '2026-11-21T05:00:00Z';
export const PASSWORD = 'School@123';
export const JWT_SECRET = 'test-secret-'.padEnd(48, 'x');

/** Fake provider: records every send, can be told to fail the next N sends. */
export function fakeProvider() {
  const p = {
    name: 'simulated', simulated: true, calls: [], failNext: 0, delayMs: 0,
    async send(args) {
      p.calls.push(args);
      if (p.delayMs) await new Promise((r) => setTimeout(r, p.delayMs));
      if (p.failNext > 0) { p.failNext -= 1; throw new Error('Simulated provider failure'); }
      return { providerMessageId: `SIM-T${p.calls.length}` };
    },
  };
  return p;
}

export async function startHarness({ seed = true, config: overrides = {} } = {}) {
  const db = await createTestDb('sat_api');
  await migrate({ connectionString: db.url, log: () => {} });
  const pool = new pg.Pool({ connectionString: db.url, max: 20 });
  if (seed) {
    const c = await db.client();
    await seedDemo(c, { today: TODAY, log: () => {} });
    await c.end();
  }
  const clock = { current: new Date(NOW), now() { return this.current; } };
  const provider = fakeProvider();
  const config = {
    ...env, jwtSecret: JWT_SECRET, jwtExpiresIn: '1h', bcryptRounds: 4, schoolName: 'Test School', schoolTimezone: 'Asia/Kolkata',
    clientOrigins: ['http://localhost:5173'], loginRateLimit: { windowMs: 60_000, max: 5, ipMax: 100 },
    notifications: { ...env.notifications, provider: 'simulated' }, ...overrides,
  };
  const servers = [];
  const quietLog = { error() {}, warn() {}, log() {} };

  async function newApp(extra = {}, appOptions = {}) {
    const app = createApp({ pool, config: { ...config, ...extra }, clock, provider, log: quietLog, ...appOptions });
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    servers.push({ server, app });
    return `http://127.0.0.1:${server.address().port}`;
  }
  let base = await newApp();

  async function api(method, path, { token, body, raw, headers = {}, url = base } = {}) {
    const res = await fetch(url + path, {
      method,
      headers: { ...(body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
    });
    const text = await res.text();
    let json; try { json = text ? JSON.parse(text) : null; } catch { json = { _raw: text }; }
    return { status: res.status, body: json, headers: res.headers, text };
  }

  const tokens = {};
  async function login(username, password = PASSWORD) {
    if (!tokens[username + password]) {
      const r = await api('POST', '/api/auth/login', { body: { username, password } });
      if (r.status !== 200) throw new Error(`login ${username} failed: ${r.status} ${r.text}`);
      tokens[username + password] = r.body.token;
    }
    return tokens[username + password];
  }

  let seq = 0;
  const hash = await hashPassword(PASSWORD, 4);
  /** Creates an isolated teacher + class + N students (+ parent numbers) so a test never depends on shared state. */
  async function makeClass({ students = 4, standard, division, phones = true, teacherName } = {}) {
    seq += 1;
    const std = standard ?? `T${seq}`; const div = division ?? 'A';
    const username = `tt${seq}_${Math.random().toString(36).slice(2, 6)}`;
    const u = (await pool.query(`INSERT INTO users(username,password_hash,role,full_name) VALUES($1,$2,'TEACHER',$3) RETURNING user_id`, [username, hash, teacherName ?? `Teacher ${seq}`])).rows[0].user_id;
    const teacherId = (await pool.query(`INSERT INTO teachers(user_id,name) VALUES($1,$2) RETURNING teacher_id`, [u, teacherName ?? `Teacher ${seq}`])).rows[0].teacher_id;
    const classId = (await pool.query(`INSERT INTO classes(standard,division,assigned_teacher_id) VALUES($1,$2,$3) RETURNING class_id`, [std, div, teacherId])).rows[0].class_id;
    const studentIds = [];
    for (let i = 1; i <= students; i++) {
      const phone = phones ? `+9190${String(seq).padStart(2, '0')}0000${String(i).padStart(2, '0')}`.slice(0, 13) : null;
      studentIds.push((await pool.query(`INSERT INTO students(class_id,name,roll_number,parent_name,parent_whatsapp_number) VALUES($1,$2,$3,'Parent',$4) RETURNING student_id`, [classId, `Kid ${seq}-${i}`, i, phone])).rows[0].student_id);
    }
    return { classId, teacherId, userId: u, username, studentIds, standard: std, division: div };
  }

  const entries = (ids, absentIds = []) => ids.map((id) => ({ studentId: id, status: absentIds.includes(id) ? 'ABSENT' : 'PRESENT' }));
  const q = async (sql, params) => (await pool.query(sql, params)).rows;
  const signToken = (payload, opts = {}, secret = JWT_SECRET) => jwt.sign(payload, secret, { algorithm: 'HS256', ...opts });

  return {
    app: servers[0].app, api, login, makeClass, entries, q, pool, provider, clock, newApp, signToken, config, get base() { return base; },
    setNow(iso) { clock.current = new Date(iso); },
    resetClock() { clock.current = new Date(NOW); },
    async close() {
      for (const { server, app } of servers) { app.locals.ctx.loginLimiter.stop(); app.locals.ctx.apiLimiter.stop(); await new Promise((r) => server.close(r)); }
      await pool.end();
      await db.drop();
    },
  };
}
