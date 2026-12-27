// Load / performance test against a THROW-AWAY database (never your real one).   npm run test:load
//   LOAD_CLASSES=30 LOAD_STUDENTS=35 LOAD_DAYS=60 LOAD_CONCURRENCY=50 npm run test:load
// Seeds a school-sized data set, then measures API latency under concurrent teacher submissions and admin reads.
import assert from 'node:assert/strict';
import { startHarness, TODAY } from '../tests/helpers/apiHarness.js';
import { runIntegrityChecks } from '../database/integrity.js';

const N = (k, d) => Number(process.env[k] || d);
const CLASSES = N('LOAD_CLASSES', 30); const PER = N('LOAD_STUDENTS', 35); const DAYS = N('LOAD_DAYS', 60); const CONC = N('LOAD_CONCURRENCY', 50); const ROUNDS = N('LOAD_ROUNDS', 6);

const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };
const h = await startHarness();
const url = await h.newApp({ apiRateLimitPerMinute: 0 });
const api = (m, p, o = {}) => h.api(m, p, { url, ...o });
const out = [];

try {
  const t0 = Date.now();
  const classes = [];
  for (let i = 0; i < CLASSES; i++) classes.push(await h.makeClass({ students: PER }));
  // History: DAYS past school days of attendance, ~7% absent, written straight into the tables (fast), triggers off for the bulk load only.
  await h.q('ALTER TABLE attendance DISABLE TRIGGER USER; ALTER TABLE attendance_sessions DISABLE TRIGGER USER');
  await h.q(`INSERT INTO attendance_sessions(class_id, attendance_date, marked_by_user_id, status, submitted_at)
             SELECT c.class_id, d::date, u.user_id, 'COMPLETED', d FROM classes c JOIN teachers t ON t.teacher_id=c.assigned_teacher_id JOIN users u ON u.user_id=t.user_id,
             generate_series($1::date - $2::int, $1::date - 1, '1 day') d WHERE c.standard LIKE 'T%' AND extract(isodow FROM d) < 6 AND NOT EXISTS (SELECT 1 FROM holidays h WHERE h.holiday_date=d::date)`, [TODAY, DAYS]);
  await h.q(`INSERT INTO attendance(student_id, class_id, attendance_date, status, marked_by_user_id, session_id, submitted_at)
             SELECT s.student_id, s.class_id, a.attendance_date, CASE WHEN random() < 0.07 THEN 'ABSENT' ELSE 'PRESENT' END, a.marked_by_user_id, a.session_id, a.submitted_at
             FROM attendance_sessions a JOIN students s ON s.class_id=a.class_id WHERE a.attendance_date < $1::date AND s.parent_name='Parent'`, [TODAY]);
  // historic absences were notified long ago
  await h.q(`INSERT INTO whatsapp_notifications(attendance_id, parent_number, message, status, sent_at, provider, provider_message_id)
             SELECT a.attendance_id, s.parent_whatsapp_number, 'historic', 'SENT', a.submitted_at, 'simulated', 'SIM-H' || a.attendance_id FROM attendance a JOIN students s USING(student_id) WHERE a.status='ABSENT' AND s.parent_name='Parent'`);
  await h.q('ALTER TABLE attendance ENABLE TRIGGER USER; ALTER TABLE attendance_sessions ENABLE TRIGGER USER');
  await h.q('ANALYZE');
  const rows = (await h.q('SELECT (SELECT COUNT(*) FROM students)::int s, (SELECT COUNT(*) FROM attendance)::int a')) [0];
  out.push(`Data set: ${CLASSES} extra classes, ${rows.s} students, ${rows.a} attendance rows (${DAYS} days of history). Seeded in ${((Date.now() - t0) / 1000).toFixed(1)} s.`);

  const admin = await h.login('admin');
  const tokens = []; for (const c of classes) tokens.push(await h.login(c.username));

  const timings = {};
  const errors = [];
  const timed = async (label, fn, expect = (s) => s < 400) => {
    const t = performance.now(); const r = await fn(); const ms = performance.now() - t;
    (timings[label] ||= []).push(ms);
    if (!expect(r.status)) errors.push(`${label} -> ${r.status} ${String(r.text).slice(0, 120)}`);
    return r;
  };
  /** Runs `jobs` with at most CONC in flight. */
  const pool = async (jobs) => { let i = 0; await Promise.all(Array.from({ length: CONC }, async () => { while (i < jobs.length) await jobs[i++](); })); };

  // 1. every teacher submits today's attendance at the same moment (the 8:30 a.m. rush), each with ~7% absent (-> notifications)
  const rush0 = performance.now();
  await pool(classes.map((c, i) => () => timed('teacher: submit attendance', () => api('POST', `/api/teacher/classes/${c.classId}/attendance`, { token: tokens[i], body: { date: TODAY, attendance: h.entries(c.studentIds, c.studentIds.filter((_, k) => k % 14 === 0)) } }), (s) => s === 201)));
  out.push(`Morning rush: ${CLASSES} classes (${CLASSES * PER} students) submitted concurrently in ${(performance.now() - rush0).toFixed(0)} ms.`);

  // 2. mixed read traffic
  const cls0 = classes[0];
  const jobs = [];
  for (let r = 0; r < ROUNDS; r++) {
    jobs.push(() => timed('admin: dashboard', () => api('GET', '/api/admin/dashboard', { token: admin })));
    jobs.push(() => timed('admin: students list (search)', () => api('GET', '/api/admin/students?search=Kid%201&limit=50', { token: admin })));
    jobs.push(() => timed('admin: class attendance (today)', () => api('GET', `/api/admin/classes/${cls0.classId}/attendance?date=${TODAY}`, { token: admin })));
    jobs.push(() => timed('admin: notifications list', () => api('GET', '/api/admin/notifications?limit=50', { token: admin })));
    jobs.push(() => timed('admin: audit trail', () => api('GET', '/api/admin/attendance-audit?limit=50', { token: admin })));
    jobs.push(() => timed('admin: student history', () => api('GET', `/api/admin/students/${cls0.studentIds[0]}/attendance`, { token: admin })));
    classes.forEach((c, i) => { jobs.push(() => timed('teacher: dashboard', () => api('GET', '/api/teacher/dashboard', { token: tokens[i] }))); jobs.push(() => timed('teacher: class history', () => api('GET', `/api/teacher/classes/${c.classId}/history`, { token: tokens[i] }))); });
  }
  const mix0 = performance.now();
  await pool(jobs.sort(() => Math.random() - 0.5));
  const mixMs = performance.now() - mix0;
  out.push(`Mixed traffic: ${jobs.length} requests, ${CONC} in flight, finished in ${mixMs.toFixed(0)} ms (${(jobs.length / (mixMs / 1000)).toFixed(0)} requests/s).`);

  // 3. login storm (bcrypt is deliberately slow)
  await pool(Array.from({ length: 40 }, (_, i) => () => timed('login', () => api('POST', '/api/auth/login', { body: { username: classes[i % CLASSES].username, password: 'School@123' } }))));

  out.push('', '| Operation | requests | p50 ms | p95 ms | max ms |', '|---|---:|---:|---:|---:|');
  for (const [k, v] of Object.entries(timings)) out.push(`| ${k} | ${v.length} | ${pct(v, 50).toFixed(0)} | ${pct(v, 95).toFixed(0)} | ${Math.max(...v).toFixed(0)} |`);
  out.push('');

  const sent = (await h.q(`SELECT status, COUNT(*)::int n FROM whatsapp_notifications GROUP BY status ORDER BY status`)).map((r) => `${r.status}=${r.n}`).join(', ');
  out.push(`Notifications after the rush (simulated provider): ${sent}.`);
  const problems = await runIntegrityChecks(h.pool);
  out.push(`Integrity check after the run: ${problems.length ? 'PROBLEMS: ' + JSON.stringify(problems) : 'clean'}.`);
  const explain = async (label, sql, params) => { const r = await h.q(`EXPLAIN (ANALYZE, FORMAT TEXT) ${sql}`, params); const t = r.map((x) => Object.values(x)[0]); out.push(`EXPLAIN ${label}: ${t.find((l) => /Execution Time/.test(l)).trim()}; ${t.some((l) => /Seq Scan on attendance\b/.test(l)) ? 'SEQ SCAN on attendance' : 'index access'}`); };
  await explain('student history', 'SELECT * FROM attendance WHERE student_id=$1 ORDER BY attendance_date DESC', [cls0.studentIds[0]]);
  await explain('class on a date', 'SELECT * FROM attendance WHERE class_id=$1 AND attendance_date=$2', [cls0.classId, TODAY]);
  await explain('absent on a date', `SELECT COUNT(*) FROM attendance WHERE attendance_date=$1 AND status='ABSENT'`, [TODAY]);

  console.log(out.join('\n'));
  assert.deepEqual(errors, [], `${errors.length} request(s) failed:\n${errors.slice(0, 10).join('\n')}`);
  assert.deepEqual(problems, [], 'integrity problems after load');
  const worst = Math.max(...Object.entries(timings).filter(([k]) => k !== 'login').map(([, v]) => pct(v, 95)));
  assert.ok(worst < 3000, `slowest p95 was ${worst.toFixed(0)} ms (limit 3000 ms)`);
  console.log(`\nLOAD TEST PASSED (0 failed requests, slowest p95 ${worst.toFixed(0)} ms).`);
} finally { await h.close(); }
