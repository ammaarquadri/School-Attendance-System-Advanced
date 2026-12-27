import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { createTestDb } from './helpers/testdb.js';
import { migrate } from '../database/migrate.js';
import { seedDemo, DEMO_PASSWORD } from '../database/seed/seed.js';
import { todayInSchoolTz, addDays } from '../src/utils/dates.js';

const quiet = () => {};
const count = async (c, sql, p = []) => (await c.query(sql, p)).rows[0].n;

describe('demo seed on a fresh database', () => {
  let db, c; const today = '2026-11-21';
  before(async () => {
    db = await createTestDb('sat_seed'); await migrate({ connectionString: db.url, log: quiet }); c = await db.client();
    await seedDemo(c, { today, log: quiet });
  });
  after(async () => { await c.end(); await db.drop(); });

  test('creates the documented demo accounts; passwords are bcrypt hashes that verify', async () => {
    const rows = (await c.query('SELECT username, role, password_hash FROM users ORDER BY username')).rows;
    assert.deepEqual(rows.map((r) => r.username), ['admin', 'teacher1', 'teacher2', 'teacher3']);
    for (const r of rows) {
      assert.match(r.password_hash, /^\$2[aby]\$/);
      assert.notEqual(r.password_hash, DEMO_PASSWORD);
      assert.ok(await bcrypt.compare('School@123', r.password_hash), `${r.username} logs in with School@123`);
    }
    assert.equal(rows.find((r) => r.username === 'admin').role, 'ADMIN');
  });

  test('realistic volume: 3 classes, one teacher each, 17 students incl. 1 inactive, holidays', async () => {
    assert.equal(await count(c, 'SELECT COUNT(*)::int n FROM classes'), 3);
    assert.equal(await count(c, 'SELECT COUNT(DISTINCT assigned_teacher_id)::int n FROM classes'), 3);
    assert.equal(await count(c, `SELECT COUNT(*)::int n FROM students`), 17);
    assert.equal(await count(c, `SELECT COUNT(*)::int n FROM students WHERE status='INACTIVE'`), 1);
    assert.equal(await count(c, 'SELECT COUNT(*)::int n FROM holidays'), 3);
  });

  test('all seeded rows are flagged demo', async () => {
    assert.equal(await count(c, 'SELECT COUNT(*)::int n FROM users WHERE NOT is_demo'), 0);
    assert.equal(await count(c, 'SELECT COUNT(*)::int n FROM classes WHERE NOT is_demo'), 0);
    assert.equal(await count(c, 'SELECT COUNT(*)::int n FROM students WHERE NOT is_demo'), 0);
    assert.equal(await count(c, 'SELECT COUNT(*)::int n FROM holidays WHERE NOT is_demo'), 0);
  });

  test("today is left PENDING so the demo teacher can submit it; no history on Sundays or holidays; no future dates", async () => {
    assert.equal(await count(c, 'SELECT COUNT(*)::int n FROM attendance_sessions WHERE attendance_date=$1', [today]), 0);
    assert.equal(await count(c, 'SELECT COUNT(*)::int n FROM attendance WHERE attendance_date >= $1', [today]), 0);
    assert.equal(await count(c, 'SELECT COUNT(*)::int n FROM attendance WHERE extract(dow from attendance_date)=0'), 0);
    assert.equal(await count(c, 'SELECT COUNT(*)::int n FROM attendance a JOIN holidays h ON h.holiday_date=a.attendance_date'), 0);
    assert.equal(await count(c, 'SELECT COUNT(DISTINCT attendance_date)::int n FROM attendance'), 6);
  });

  test('every completed session covers every active student of its class (no partial rosters)', async () => {
    const bad = await count(c, `SELECT COUNT(*)::int n FROM attendance_sessions x
      WHERE (SELECT COUNT(*) FROM attendance a WHERE a.class_id=x.class_id AND a.attendance_date=x.attendance_date)
          < (SELECT COUNT(*) FROM students s WHERE s.class_id=x.class_id AND s.status='ACTIVE')`);
    assert.equal(bad, 0);
  });

  test('every ABSENT row has exactly one notification; PRESENT rows have none unless cancelled', async () => {
    assert.equal(await count(c, `SELECT COUNT(*)::int n FROM attendance a LEFT JOIN whatsapp_notifications n USING(attendance_id) WHERE a.status='ABSENT' AND n.notification_id IS NULL`), 0);
    assert.equal(await count(c, `SELECT COUNT(*)::int n FROM attendance a JOIN whatsapp_notifications n USING(attendance_id) WHERE a.status='PRESENT' AND n.status<>'CANCELLED'`), 0);
  });

  test('notification statuses are all represented, all via the simulated provider, never claim a real send', async () => {
    const st = (await c.query('SELECT DISTINCT status FROM whatsapp_notifications ORDER BY 1')).rows.map((r) => r.status);
    assert.deepEqual(st, ['CANCELLED', 'FAILED', 'QUEUED', 'SENT']);
    assert.equal(await count(c, `SELECT COUNT(*)::int n FROM whatsapp_notifications WHERE provider<>'simulated'`), 0);
    assert.equal(await count(c, `SELECT COUNT(*)::int n FROM whatsapp_notifications WHERE status='SENT' AND provider_message_id NOT LIKE 'SIM-%'`), 0);
    // missing parent number -> FAILED with a reason, attendance still saved
    const miss = (await c.query(`SELECT n.status, n.failure_reason, a.status att FROM whatsapp_notifications n JOIN attendance a USING(attendance_id) WHERE n.parent_number IS NULL`)).rows;
    assert.ok(miss.length >= 1 && miss.every((r) => r.status === 'FAILED' && /missing/i.test(r.failure_reason) && r.att === 'ABSENT'));
  });

  test('the demo admin correction is fully audited with old value, new value, reason and admin', async () => {
    const r = (await c.query(`SELECT l.action,l.old_status,l.new_status,l.reason,u.username,a.status cur,a.correction_flag,n.status ns,x.status sess
      FROM attendance_audit_log l JOIN users u ON u.user_id=l.changed_by_user_id JOIN attendance a USING(attendance_id)
      JOIN whatsapp_notifications n USING(attendance_id) JOIN attendance_sessions x ON x.class_id=a.class_id AND x.attendance_date=a.attendance_date`)).rows;
    assert.equal(r.length, 1);
    assert.deepEqual([r[0].action, r[0].old_status, r[0].new_status, r[0].username, r[0].cur, r[0].correction_flag, r[0].ns, r[0].sess],
      ['OVERRIDE', 'ABSENT', 'PRESENT', 'admin', 'PRESENT', true, 'CANCELLED', 'OVERRIDDEN']);
    assert.ok(r[0].reason.length > 5);
  });

  test('messages follow the template and name the configured school', async () => {
    const m = (await c.query(`SELECT message FROM whatsapp_notifications LIMIT 1`)).rows[0].message;
    assert.match(m, /^Dear Parent, your child .+, Class \d-[A-Z], has been marked absent on \d{1,2} [A-Z][a-z]{2} 2026\. Please contact the school if required\. Regards, .+\.$/);
  });

  test('seeding again is idempotent: creates nothing, changes nothing', async () => {
    const snap = async () => (await c.query(`SELECT (SELECT COUNT(*) FROM users)||'/'||(SELECT COUNT(*) FROM students)||'/'||(SELECT COUNT(*) FROM attendance)||'/'||(SELECT COUNT(*) FROM whatsapp_notifications)||'/'||(SELECT COUNT(*) FROM attendance_audit_log)||'/'||(SELECT COUNT(*) FROM holidays) s`)).rows[0].s;
    const before = await snap();
    const stats = await seedDemo(c, { today, log: quiet });
    assert.ok(Object.values(stats).every((n) => n === 0), JSON.stringify(stats));
    assert.equal(await snap(), before);
  });

  test('re-seeding never resets a password an admin has changed', async () => {
    const newHash = await bcrypt.hash('Changed#2026pw', 4);
    await c.query(`UPDATE users SET password_hash=$1 WHERE username='admin'`, [newHash]);
    await seedDemo(c, { today, log: quiet });
    const h = (await c.query(`SELECT password_hash FROM users WHERE username='admin'`)).rows[0].password_hash;
    assert.equal(h, newHash);
  });
});

describe('seed on top of an already-upgraded original install', () => {
  test('keeps legacy rows, replaces only the placeholder parent number, adds the rest', async () => {
    const db = await createTestDb('sat_seed2'); const c = await db.client();
    try {
      await migrate({ connectionString: db.url, log: quiet });
      const hash = await bcrypt.hash(DEMO_PASSWORD, 4);
      const tu = (await c.query(`INSERT INTO users(username,password_hash,role,full_name) VALUES('teacher1',$1,'TEACHER','Ayesha Khan') RETURNING user_id`, [hash])).rows[0].user_id;
      const t = (await c.query(`INSERT INTO teachers(user_id,name) VALUES($1,'Ayesha Khan') RETURNING teacher_id`, [tu])).rows[0].teacher_id;
      const cl = (await c.query(`INSERT INTO classes(standard,division,assigned_teacher_id) VALUES('1','A',$1) RETURNING class_id`, [t])).rows[0].class_id;
      await c.query(`INSERT INTO students(class_id,name,roll_number,parent_whatsapp_number) VALUES($1,'Aarav Sharma',1,'+91000000000'),($1,'Riya Khan',2,'+919811111111')`, [cl]);
      await seedDemo(c, { today: '2026-11-21', log: quiet });
      assert.equal(await count(c, `SELECT COUNT(*)::int n FROM students WHERE class_id=$1`, [cl]), 5, 'no duplicate students for 1-A');
      assert.equal((await c.query(`SELECT parent_whatsapp_number p FROM students WHERE name='Aarav Sharma'`)).rows[0].p, '+919000000101', 'placeholder replaced');
      assert.equal((await c.query(`SELECT parent_whatsapp_number p FROM students WHERE name='Riya Khan'`)).rows[0].p, '+919811111111', 'a real number is never overwritten');
      assert.equal(await count(c, `SELECT COUNT(*)::int n FROM users WHERE username='teacher1'`), 1);
    } finally { await c.end(); await db.drop(); }
  });
});

describe('demo seed on a database that already has real attendance (upgrade from an earlier version)', () => {
  let db, c; const today = '2026-11-21';
  before(async () => { db = await createTestDb('sat_seed_legacy'); await migrate({ connectionString: db.url, log: quiet }); c = await db.client(); });
  after(async () => { await c.end(); await db.drop(); });

  test('never places a demo holiday on a day that already has attendance', async () => {
    await seedDemo(c, { today, log: quiet });
    const day = addDays(today, -3);
    // simulate earlier real records on that day: remove the demo holiday there, then put attendance on it
    await c.query('DELETE FROM holidays WHERE holiday_date=$1', [day]);
    await c.query('ALTER TABLE attendance DISABLE TRIGGER USER; ALTER TABLE attendance_sessions DISABLE TRIGGER USER');
    await c.query(`INSERT INTO attendance_sessions(class_id, attendance_date, marked_by_user_id, status, submitted_at)
                   SELECT class_id, $1::date, marked_by_user_id, status, submitted_at FROM attendance_sessions WHERE attendance_date < $1::date AND class_id = (SELECT MIN(class_id) FROM attendance_sessions) ORDER BY attendance_date DESC LIMIT 1 ON CONFLICT DO NOTHING`, [day]);
    await c.query(`INSERT INTO attendance(student_id, class_id, attendance_date, status, marked_by_user_id, session_id, submitted_at)
                   SELECT st.student_id, s.class_id, s.attendance_date, 'PRESENT', s.marked_by_user_id, s.session_id, s.submitted_at FROM attendance_sessions s JOIN students st ON st.class_id=s.class_id AND st.status='ACTIVE' WHERE s.attendance_date=$1::date ON CONFLICT DO NOTHING`, [day]);
    await c.query('ALTER TABLE attendance ENABLE TRIGGER USER; ALTER TABLE attendance_sessions ENABLE TRIGGER USER');
    assert.ok(await count(c, 'SELECT COUNT(*)::int n FROM attendance WHERE attendance_date=$1', [day]) > 0, 'precondition: attendance exists on that day');
    await seedDemo(c, { today, log: quiet });
    assert.equal(await count(c, 'SELECT COUNT(*)::int n FROM holidays WHERE holiday_date=$1', [day]), 0, 'no holiday over real attendance');
    assert.equal(await count(c, 'SELECT COUNT(*)::int n FROM holidays'), 2, 'the other demo holidays are still created');
  });
});

