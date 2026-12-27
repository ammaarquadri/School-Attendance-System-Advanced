import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { fileURLToPath } from 'node:url';
import { createTestDb } from './helpers/testdb.js';
import { migrate, status, listMigrationFiles } from '../database/migrate.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const quiet = () => {};

// Rejects with a Postgres error whose code / message we can assert on.
async function pgError(promise) {
  try { await promise; } catch (e) { return e; }
  assert.fail('expected the statement to be rejected by the database');
}

async function basics(c) {
  const hash = await bcrypt.hash('x', 4);
  const u = (await c.query(`INSERT INTO users(username,password_hash,role,full_name) VALUES('t1',$1,'TEACHER','T One') RETURNING user_id`, [hash])).rows[0].user_id;
  const t = (await c.query(`INSERT INTO teachers(user_id,name) VALUES($1,'T One') RETURNING teacher_id`, [u])).rows[0].teacher_id;
  const cl = (await c.query(`INSERT INTO classes(standard,division,assigned_teacher_id) VALUES('1','A',$1) RETURNING class_id`, [t])).rows[0].class_id;
  const s = (await c.query(`INSERT INTO students(class_id,name,roll_number,parent_whatsapp_number) VALUES($1,'S One',1,'+919000000001') RETURNING student_id`, [cl])).rows[0].student_id;
  return { u, t, cl, s };
}

describe('fresh database: constraints and triggers', () => {
  let db, c, ids;
  before(async () => { db = await createTestDb(); await migrate({ connectionString: db.url, log: quiet }); c = await db.client(); ids = await basics(c); });
  after(async () => { await c.end(); await db.drop(); });

  test('all migrations applied and recorded', async () => {
    const st = await status({ connectionString: db.url });
    assert.ok(st.length >= 2 && st.every((s) => s.applied));
  });

  test('re-running migrate is a no-op', async () => {
    assert.deepEqual(await migrate({ connectionString: db.url, log: quiet }), []);
  });

  test('student cannot have two attendance rows for same class and date', async () => {
    const q = `INSERT INTO attendance(student_id,class_id,attendance_date,status,marked_by_user_id) VALUES($1,$2,'2026-03-02','PRESENT',$3)`;
    await c.query(q, [ids.s, ids.cl, ids.u]);
    const e = await pgError(c.query(q, [ids.s, ids.cl, ids.u]));
    assert.equal(e.code, '23505');
  });

  test('invalid attendance / user / student / session / notification statuses are rejected', async () => {
    assert.equal((await pgError(c.query(`INSERT INTO attendance(student_id,class_id,attendance_date,status,marked_by_user_id) VALUES($1,$2,'2026-03-03','LATE',$3)`, [ids.s, ids.cl, ids.u]))).code, '23514');
    assert.equal((await pgError(c.query(`UPDATE users SET status='BANNED' WHERE user_id=$1`, [ids.u]))).code, '23514');
    assert.equal((await pgError(c.query(`UPDATE students SET status='GONE' WHERE student_id=$1`, [ids.s]))).code, '23514');
  });

  test('foreign keys: attendance for unknown student/class rejected', async () => {
    assert.equal((await pgError(c.query(`INSERT INTO attendance(student_id,class_id,attendance_date,status,marked_by_user_id) VALUES(99999,$1,'2026-03-04','PRESENT',$2)`, [ids.cl, ids.u]))).code, '23503');
  });

  test('usernames are unique case-insensitively', async () => {
    const e = await pgError(c.query(`INSERT INTO users(username,password_hash,role,full_name) VALUES('T1','h','TEACHER','dup')`));
    assert.equal(e.code, '23505');
  });

  test('holiday: attendance and sessions cannot be inserted on a holiday (DB-level guard)', async () => {
    await c.query(`INSERT INTO holidays(holiday_date,holiday_name) VALUES('2026-04-10','Test Holiday')`);
    const e1 = await pgError(c.query(`INSERT INTO attendance_sessions(class_id,attendance_date,marked_by_user_id,status) VALUES($1,'2026-04-10',$2,'COMPLETED')`, [ids.cl, ids.u]));
    assert.match(e1.message, /holiday/i);
    const e2 = await pgError(c.query(`INSERT INTO attendance(student_id,class_id,attendance_date,status,marked_by_user_id) VALUES($1,$2,'2026-04-10','PRESENT',$3)`, [ids.s, ids.cl, ids.u]));
    assert.match(e2.message, /holiday/i);
    // also blocked when the insert would have been an upsert
    const e3 = await pgError(c.query(`INSERT INTO attendance(student_id,class_id,attendance_date,status,marked_by_user_id) VALUES($1,$2,'2026-04-10','ABSENT',$3) ON CONFLICT (student_id,class_id,attendance_date) DO UPDATE SET status='ABSENT'`, [ids.s, ids.cl, ids.u]));
    assert.match(e3.message, /holiday/i);
  });

  test('notification: dedup_key is derived by the database and duplicates are impossible', async () => {
    const att = (await c.query(`INSERT INTO attendance(student_id,class_id,attendance_date,status,marked_by_user_id) VALUES($1,$2,'2026-05-04','ABSENT',$3) RETURNING attendance_id`, [ids.s, ids.cl, ids.u])).rows[0].attendance_id;
    // caller tries to supply its own dedup_key: ignored
    const n = (await c.query(`INSERT INTO whatsapp_notifications(attendance_id,parent_number,message,dedup_key) VALUES($1,'+919000000001','msg','attacker-chosen') RETURNING dedup_key,status,provider,attempts`, [att])).rows[0];
    assert.equal(n.dedup_key, `absence:${ids.s}:2026-05-04`);
    assert.deepEqual([n.status, n.provider, n.attempts], ['QUEUED', 'simulated', 0]);
    const dup = await pgError(c.query(`INSERT INTO whatsapp_notifications(attendance_id,parent_number,message) VALUES($1,'+919000000001','again')`, [att]));
    assert.equal(dup.code, '23505');
    // the legacy idempotent form keeps working
    const r = await c.query(`INSERT INTO whatsapp_notifications(attendance_id,parent_number,message) VALUES($1,'x','y') ON CONFLICT (attendance_id) DO NOTHING`, [att]);
    assert.equal(r.rowCount, 0);
    assert.equal((await c.query('SELECT COUNT(*)::int n FROM whatsapp_notifications WHERE attendance_id=$1', [att])).rows[0].n, 1);
  });

  test('notification statuses: QUEUED/SENT/FAILED/CANCELLED allowed, others rejected', async () => {
    const att = (await c.query(`SELECT attendance_id FROM attendance WHERE attendance_date='2026-05-04'`)).rows[0].attendance_id;
    for (const st of ['SENT', 'FAILED', 'CANCELLED', 'QUEUED']) await c.query(`UPDATE whatsapp_notifications SET status=$2 WHERE attendance_id=$1`, [att, st]);
    assert.equal((await pgError(c.query(`UPDATE whatsapp_notifications SET status='DELIVERED' WHERE attendance_id=$1`, [att]))).code, '23514');
  });

  test('attendance_audit_log: stores old/new value and reason, is append-only', async () => {
    const att = (await c.query(`SELECT attendance_id FROM attendance WHERE attendance_date='2026-05-04'`)).rows[0].attendance_id;
    const ins = `INSERT INTO attendance_audit_log(attendance_id,student_id,class_id,attendance_date,action,old_status,new_status,reason,changed_by_user_id) VALUES($1,$2,$3,'2026-05-04',$4,$5,'PRESENT',$6,$7)`;
    await c.query(ins, [att, ids.s, ids.cl, 'OVERRIDE', 'ABSENT', 'Parent confirmed attendance', ids.u]);
    assert.equal((await pgError(c.query(ins, [att, ids.s, ids.cl, 'OVERRIDE', 'ABSENT', '   ', ids.u]))).code, '23514', 'blank reason rejected');
    assert.equal((await pgError(c.query(ins, [att, ids.s, ids.cl, 'OVERRIDE', null, 'no old value', ids.u]))).code, '23514', 'override requires old value');
    assert.match((await pgError(c.query(`UPDATE attendance_audit_log SET reason='tampered'`))).message, /append-only/);
    assert.match((await pgError(c.query(`DELETE FROM attendance_audit_log`))).message, /append-only/);
    await c.query(`INSERT INTO audit_log(actor_user_id,action,entity_type,entity_id) VALUES($1,'TEST','system','1')`, [ids.u]);
    assert.match((await pgError(c.query(`UPDATE audit_log SET action='X'`))).message, /append-only/);
    assert.match((await pgError(c.query(`DELETE FROM audit_log`))).message, /append-only/);
  });

  test('history is protected: a student with attendance cannot be hard-deleted', async () => {
    assert.equal((await pgError(c.query(`DELETE FROM students WHERE student_id=$1`, [ids.s]))).code, '23503');
  });

  test('deactivated student keeps history and frees the roll number for reuse; two ACTIVE students cannot share one', async () => {
    await c.query(`UPDATE students SET status='INACTIVE', deactivated_at=NOW() WHERE student_id=$1`, [ids.s]);
    await c.query(`INSERT INTO students(class_id,name,roll_number) VALUES($1,'New Kid',1)`, [ids.cl]); // reuse roll 1
    const e = await pgError(c.query(`INSERT INTO students(class_id,name,roll_number) VALUES($1,'Clash',1)`, [ids.cl]));
    assert.equal(e.code, '23505');
    assert.ok((await c.query('SELECT 1 FROM attendance WHERE student_id=$1', [ids.s])).rowCount > 0);
  });

  test('updated_at trigger advances on update', async () => {
    const before = (await c.query('SELECT updated_at FROM classes WHERE class_id=$1', [ids.cl])).rows[0].updated_at;
    await new Promise((r) => setTimeout(r, 15));
    await c.query(`UPDATE classes SET room='R9' WHERE class_id=$1`, [ids.cl]);
    const after = (await c.query('SELECT updated_at FROM classes WHERE class_id=$1', [ids.cl])).rows[0].updated_at;
    assert.ok(after > before);
  });

  test('concurrency: 12 simultaneous submissions for one class+date -> exactly one wins', async () => {
    const date = '2026-06-01';
    const attempt = async () => {
      const cx = await db.client();
      try {
        await cx.query('BEGIN');
        await cx.query(`INSERT INTO attendance_sessions(class_id,attendance_date,marked_by_user_id,status) VALUES($1,$2,$3,'COMPLETED')`, [ids.cl, date, ids.u]);
        await cx.query(`INSERT INTO attendance(student_id,class_id,attendance_date,status,marked_by_user_id) SELECT student_id,class_id,$2::date,'PRESENT',$3 FROM students WHERE class_id=$1 AND status='ACTIVE'`, [ids.cl, date, ids.u]);
        await cx.query('COMMIT');
        return 'ok';
      } catch (e) { await cx.query('ROLLBACK'); return e.code; } finally { await cx.end(); }
    };
    const results = await Promise.all(Array.from({ length: 12 }, attempt));
    assert.equal(results.filter((r) => r === 'ok').length, 1);
    assert.ok(results.filter((r) => r !== 'ok').every((r) => r === '23505'));
    assert.equal((await c.query(`SELECT COUNT(*)::int n FROM attendance WHERE attendance_date=$1`, [date])).rows[0].n, 1);
  });
});

describe('migration runner', () => {
  test('a failing migration rolls back completely and is not recorded', async () => {
    const db = await createTestDb('sat_runner');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
    try {
      fs.writeFileSync(path.join(dir, '001_ok.sql'), 'CREATE TABLE a(id int);');
      fs.writeFileSync(path.join(dir, '002_bad.sql'), 'CREATE TABLE b(id int); SELECT 1/0;');
      await assert.rejects(migrate({ connectionString: db.url, dir, log: quiet }), /002_bad\.sql failed and was rolled back/);
      const c = await db.client();
      const tables = (await c.query(`SELECT table_name FROM information_schema.tables WHERE table_schema='public'`)).rows.map((r) => r.table_name);
      assert.ok(tables.includes('a') && !tables.includes('b'), 'table b must not exist');
      assert.deepEqual((await c.query('SELECT version FROM schema_migrations')).rows.map((r) => r.version), ['001']);
      await c.end();
    } finally { await db.drop(); fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test('editing an already-applied migration is detected', async () => {
    const db = await createTestDb('sat_runner');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
    try {
      fs.writeFileSync(path.join(dir, '001_x.sql'), 'CREATE TABLE a(id int);');
      await migrate({ connectionString: db.url, dir, log: quiet });
      fs.writeFileSync(path.join(dir, '001_x.sql'), 'CREATE TABLE a(id int, extra int);');
      await assert.rejects(migrate({ connectionString: db.url, dir, log: quiet }), /modified after it was applied/);
    } finally { await db.drop(); fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test('concurrent runners cannot corrupt the schema (advisory lock)', async () => {
    const db = await createTestDb('sat_runner');
    try {
      const results = await Promise.all([1, 2, 3].map(() => migrate({ connectionString: db.url, log: quiet })));
      const total = results.reduce((n, r) => n + r.length, 0);
      assert.equal(total, listMigrationFiles().length, 'each migration applied exactly once across all runners');
    } finally { await db.drop(); }
  });
});

describe('upgrade from the ORIGINAL (pre-Phase-2) database', () => {
  let db, c;
  before(async () => {
    db = await createTestDb('sat_legacy');
    c = await db.client();
    // 1. the exact original schema.sql
    await c.query(fs.readFileSync(path.join(here, 'fixtures/legacy_schema.sql'), 'utf8'));
    // 2. the data the original seed + a day of real use would have created
    const hash = await bcrypt.hash('School@123', 4);
    const a = (await c.query(`INSERT INTO users(username,password_hash,role) VALUES('admin',$1,'ADMIN') RETURNING user_id`, [hash])).rows[0].user_id;
    await c.query(`INSERT INTO admins(user_id,name) VALUES($1,'School Administrator')`, [a]);
    const tu = (await c.query(`INSERT INTO users(username,password_hash,role) VALUES('teacher1',$1,'TEACHER') RETURNING user_id`, [hash])).rows[0].user_id;
    const t = (await c.query(`INSERT INTO teachers(user_id,name,mobile_number) VALUES($1,'Ayesha Khan','9000000001') RETURNING teacher_id`, [tu])).rows[0].teacher_id;
    const cl = (await c.query(`INSERT INTO classes(standard,division,assigned_teacher_id) VALUES('1','A',$1) RETURNING class_id`, [t])).rows[0].class_id;
    const names = ['Aarav Sharma', 'Riya Khan', 'Arjun Patel', 'Ananya Singh', 'Kabir Verma'];
    for (const [i, n] of names.entries()) await c.query(`INSERT INTO students(class_id,name,roll_number,standard,division,parent_name,parent_whatsapp_number) VALUES($1,$2,$3,'1','A','Parent','+91000000000')`, [cl, n, i + 1]);
    await c.query(`INSERT INTO holidays(holiday_date,holiday_name) VALUES('2026-01-26','Republic Day')`);
    const s = (await c.query(`INSERT INTO attendance_sessions(class_id,attendance_date,marked_by_user_id,status) VALUES($1,'2026-02-02',$2,'COMPLETED') RETURNING session_id`, [cl, tu])).rows[0].session_id;
    const ids = (await c.query('SELECT student_id FROM students ORDER BY roll_number')).rows.map((r) => r.student_id);
    for (const [i, sid] of ids.entries()) {
      const att = (await c.query(`INSERT INTO attendance(student_id,class_id,attendance_date,status,marked_by_user_id,session_id) VALUES($1,$2,'2026-02-02',$3,$4,$5) RETURNING attendance_id`, [sid, cl, i === 1 ? 'ABSENT' : 'PRESENT', tu, s])).rows[0].attendance_id;
      if (i === 1) await c.query(`INSERT INTO whatsapp_notifications(attendance_id,parent_number,message,status) VALUES($1,'+91000000000','Dear Parent ...','QUEUED')`, [att]);
    }
    await migrate({ connectionString: db.url, log: quiet });
  });
  after(async () => { await c.end(); await db.drop(); });

  test('every existing row survives with identical content', async () => {
    const n = async (t) => (await c.query(`SELECT COUNT(*)::int n FROM ${t}`)).rows[0].n;
    assert.deepEqual([await n('users'), await n('teachers'), await n('admins'), await n('classes'), await n('students'), await n('holidays'), await n('attendance_sessions'), await n('attendance'), await n('whatsapp_notifications')], [2, 1, 1, 1, 5, 1, 1, 5, 1]);
    const riya = (await c.query(`SELECT a.status, n.status ns, n.message FROM attendance a JOIN whatsapp_notifications n USING(attendance_id) WHERE a.attendance_date='2026-02-02'`)).rows[0];
    assert.deepEqual([riya.status, riya.ns, riya.message], ['ABSENT', 'QUEUED', 'Dear Parent ...']);
  });

  test('password hashes untouched: demo credentials still work', async () => {
    for (const u of ['admin', 'teacher1']) {
      const h = (await c.query('SELECT password_hash FROM users WHERE username=$1', [u])).rows[0].password_hash;
      assert.ok(await bcrypt.compare('School@123', h));
    }
  });

  test('new columns are back-filled', async () => {
    assert.deepEqual((await c.query('SELECT username, full_name FROM users ORDER BY username')).rows.map((r) => r.full_name), ['School Administrator', 'Ayesha Khan']);
    const n = (await c.query('SELECT dedup_key, provider FROM whatsapp_notifications')).rows[0];
    assert.match(n.dedup_key, /^absence:\d+:2026-02-02$/);
    assert.equal(n.provider, 'simulated');
  });

  test('redundant students.standard/division are gone; class values remain', async () => {
    const cols = (await c.query(`SELECT column_name FROM information_schema.columns WHERE table_name='students'`)).rows.map((r) => r.column_name);
    assert.ok(!cols.includes('standard') && !cols.includes('division'));
    assert.deepEqual((await c.query(`SELECT standard, division FROM classes`)).rows[0], { standard: '1', division: 'A' });
  });

  test('the ORIGINAL application SQL still works on the upgraded schema (backwards compatibility)', async () => {
    // exactly what the original notificationService / teacher / admin routes execute
    const u = (await c.query(`SELECT user_id FROM users WHERE username='teacher1'`)).rows[0].user_id;
    const cl = (await c.query('SELECT class_id FROM classes')).rows[0].class_id;
    const sess = await c.query(`INSERT INTO attendance_sessions(class_id,attendance_date,marked_by_user_id,status) VALUES($1,'2026-02-03',$2,'COMPLETED') RETURNING session_id`, [cl, u]);
    const sid = (await c.query('SELECT student_id FROM students WHERE roll_number=3')).rows[0].student_id;
    const att = await c.query(`INSERT INTO attendance(student_id,class_id,attendance_date,status,marked_by_user_id,session_id) SELECT s.student_id,$2,$3,$4,$5,$6 FROM students s WHERE s.student_id=$1 AND s.class_id=$2 AND s.status='ACTIVE' RETURNING attendance_id`, [sid, cl, '2026-02-03', 'ABSENT', u, sess.rows[0].session_id]);
    await c.query(`INSERT INTO whatsapp_notifications (attendance_id,parent_number,message,status) VALUES ($1,$2,$3,'QUEUED') ON CONFLICT (attendance_id) DO NOTHING`, [att.rows[0].attendance_id, '+91000000000', 'm']);
    assert.equal((await c.query(`SELECT COUNT(*)::int n FROM whatsapp_notifications`)).rows[0].n, 2);
    // the admin dashboard query
    const r = await c.query(`SELECT COUNT(*)::int total_students FROM students s LEFT JOIN attendance a ON a.student_id=s.student_id AND a.attendance_date=$1 WHERE s.status='ACTIVE'`, ['2026-02-03']);
    assert.equal(r.rows[0].total_students, 5);
  });
});

describe('migration 002 safety checks abort without changing anything', () => {
  test('students whose standard/division differ from their class block the migration', async () => {
    const db = await createTestDb('sat_abort');
    const c = await db.client();
    try {
      await c.query(fs.readFileSync(path.join(here, 'fixtures/legacy_schema.sql'), 'utf8'));
      const cl = (await c.query(`INSERT INTO classes(standard,division) VALUES('1','A') RETURNING class_id`)).rows[0].class_id;
      await c.query(`INSERT INTO students(class_id,name,roll_number,standard,division) VALUES($1,'Odd',1,'9','Z')`, [cl]);
      await assert.rejects(migrate({ connectionString: db.url, log: quiet }), /differ from their class/);
      const cols = (await c.query(`SELECT column_name FROM information_schema.columns WHERE table_name='students'`)).rows.map((r) => r.column_name);
      assert.ok(cols.includes('standard'), 'no column was dropped');
      assert.equal((await c.query('SELECT COUNT(*)::int n FROM students')).rows[0].n, 1);
    } finally { await c.end(); await db.drop(); }
  });
});
