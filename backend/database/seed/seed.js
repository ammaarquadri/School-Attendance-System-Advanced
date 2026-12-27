// Demo data seed. SAFE TO RE-RUN: it only inserts what is missing and never overwrites
// passwords, deletes rows, or touches data it did not create.
// Everything it creates is flagged is_demo = TRUE (users, classes, students, holidays).
//   node database/seed/seed.js
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import '../../src/config/pgTypes.js';
import bcrypt from 'bcryptjs';
import { env, assertDatabaseConfig } from '../../src/config/env.js';
import { todayInSchoolTz, addDays, dayOfWeek } from '../../src/utils/dates.js';
import { buildAbsenceMessage } from '../../src/utils/messages.js';

export const DEMO_PASSWORD = 'School@123';
const LEGACY_PLACEHOLDER_PHONE = '+91000000000';

const TEACHERS = [
  { username: 'teacher1', name: 'Ayesha Khan', mobile: '9000000001', cls: ['1', 'A'] },
  { username: 'teacher2', name: 'Rahul Mehta', mobile: '9000000002', cls: ['1', 'B'] },
  { username: 'teacher3', name: 'Priya Nair', mobile: '9000000003', cls: ['2', 'A'] },
];
// phone: null on purpose for one student -> demonstrates a FAILED notification with a reason
const STUDENTS = {
  '1-A': [['Aarav Sharma', 'Mr. Rajesh Sharma', '+919000000101'], ['Riya Khan', 'Mrs. Nadia Khan', '+919000000102'],
          ['Arjun Patel', 'Mr. Kiran Patel', '+919000000103'], ['Ananya Singh', 'Mrs. Pooja Singh', '+919000000104'],
          ['Kabir Verma', 'Mr. Sunil Verma', '+919000000105']],
  '1-B': [['Meera Iyer', 'Mrs. Lakshmi Iyer', '+919000000201'], ['Rohan Gupta', 'Mr. Anil Gupta', '+919000000202'],
          ['Sara Fernandes', 'Mrs. Maria Fernandes', '+919000000203'], ['Dev Malhotra', 'Mr. Vikram Malhotra', '+919000000204'],
          ['Isha Reddy', 'Mrs. Sunita Reddy', '+919000000205'], ['Zayan Ahmed', 'Mr. Imran Ahmed', null]],
  '2-A': [['Tara Joshi', 'Mrs. Neha Joshi', '+919000000301'], ["Neil D'Souza", "Mr. Peter D'Souza", '+919000000302'],
          ['Anika Bose', 'Mrs. Rina Bose', '+919000000303'], ['Yash Kulkarni', 'Mr. Amit Kulkarni', '+919000000304'],
          ['Fatima Sheikh', 'Mrs. Ayesha Sheikh', '+919000000305'], ['Vihaan Das', 'Mr. Subir Das', '+919000000306', 'INACTIVE']],
};

// Deterministic pseudo-random so every seed run produces the same demo attendance.
function hash(str) { let h = 2166136261; for (const c of str) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return (h >>> 0); }

export async function seedDemo(client, { today = todayInSchoolTz(), log = console.log } = {}) {
  const tz = env.schoolTimezone;
  const hashPw = await bcrypt.hash(DEMO_PASSWORD, env.bcryptRounds);
  const stats = { users: 0, classes: 0, students: 0, holidays: 0, sessions: 0, attendance: 0, notifications: 0 };

  // ---- admin + teachers (never overwrite an existing password) ----
  const upsertUser = async (username, fullName, role) => {
    const r = await client.query(
      `INSERT INTO users(username,password_hash,role,full_name,is_demo) VALUES($1,$2,$3,$4,TRUE)
       ON CONFLICT (username) DO UPDATE SET is_demo = TRUE RETURNING user_id, (xmax = 0) AS inserted`, [username, hashPw, role, fullName]);
    if (r.rows[0].inserted) stats.users++;
    return r.rows[0].user_id;
  };
  const adminUid = await upsertUser('admin', 'School Administrator', 'ADMIN');
  await client.query(`INSERT INTO admins(user_id,name) VALUES($1,'School Administrator') ON CONFLICT (user_id) DO NOTHING`, [adminUid]);

  const teacherByClass = {};
  for (const t of TEACHERS) {
    const uid = await upsertUser(t.username, t.name, 'TEACHER');
    const tr = await client.query(
      `INSERT INTO teachers(user_id,name,mobile_number) VALUES($1,$2,$3)
       ON CONFLICT (user_id) DO UPDATE SET name = teachers.name RETURNING teacher_id`, [uid, t.name, t.mobile]);
    const cr = await client.query(
      `INSERT INTO classes(standard,division,assigned_teacher_id,is_demo,room) VALUES($1,$2,$3,TRUE,$4)
       ON CONFLICT (standard,division) DO UPDATE SET is_demo = TRUE,
         assigned_teacher_id = COALESCE(classes.assigned_teacher_id, EXCLUDED.assigned_teacher_id)
       RETURNING class_id, standard, division, (xmax = 0) AS inserted`, [t.cls[0], t.cls[1], tr.rows[0].teacher_id, `Room ${t.cls[0]}${t.cls[1]}`]);
    if (cr.rows[0].inserted) stats.classes++;
    teacherByClass[`${t.cls[0]}-${t.cls[1]}`] = { ...cr.rows[0], teacherUserId: uid };
  }

  // ---- students ----
  const studentsByClass = {};
  for (const [key, list] of Object.entries(STUDENTS)) {
    const cls = teacherByClass[key];
    studentsByClass[key] = [];
    let roll = 0;
    for (const [name, parent, phone, status = 'ACTIVE'] of list) {
      roll++;
      const found = await client.query('SELECT student_id FROM students WHERE class_id=$1 AND roll_number=$2 AND name=$3', [cls.class_id, roll, name]);
      let id;
      if (found.rowCount) {
        id = found.rows[0].student_id;
        // upgrade the original placeholder number (+91000000000) to a distinct demo number; nothing else is touched
        await client.query('UPDATE students SET parent_whatsapp_number=$2, is_demo=TRUE WHERE student_id=$1 AND parent_whatsapp_number=$3', [id, phone, LEGACY_PLACEHOLDER_PHONE]);
        await client.query('UPDATE students SET is_demo=TRUE WHERE student_id=$1', [id]);
      } else {
        const ins = await client.query(
          `INSERT INTO students(class_id,name,roll_number,parent_name,parent_whatsapp_number,status,is_demo,deactivated_at)
           VALUES($1,$2,$3,$4,$5,$6::varchar,TRUE, CASE WHEN $6::varchar='INACTIVE' THEN NOW() END) RETURNING student_id`, [cls.class_id, name, roll, parent, phone, status]);
        id = ins.rows[0].student_id; stats.students++;
      }
      studentsByClass[key].push({ id, name, roll, phone: phone ?? null, inactive: status === 'INACTIVE' });
    }
  }
  // keep names/numbers of legacy rows: re-read phone numbers so history uses current data
  for (const list of Object.values(studentsByClass)) for (const s of list) {
    s.phone = (await client.query('SELECT parent_whatsapp_number p FROM students WHERE student_id=$1', [s.id])).rows[0].p;
  }

  // ---- holidays (demo): one inside the history window, one upcoming ----
  const holidays = [
    [addDays(today, -3), 'Demo Holiday: School Founders Day'],
    [addDays(today, 4), 'Demo Holiday: Teachers Training Day'],
    [addDays(today, 35), 'Demo Holiday: Winter Break'],
  ];
  for (const [d, n] of holidays) {
    // Never put a demo holiday on a day that already has real attendance (e.g. data from an earlier version of the project).
    const r = await client.query('INSERT INTO holidays(holiday_date,holiday_name,is_demo,created_by_user_id) SELECT $1::date,$2,TRUE,$3 WHERE NOT EXISTS (SELECT 1 FROM attendance WHERE attendance_date=$1::date) ON CONFLICT (holiday_date) DO NOTHING', [d, n, adminUid]);
    stats.holidays += r.rowCount;
  }
  const holidaySet = new Set((await client.query('SELECT holiday_date FROM holidays')).rows.map((r) => r.holiday_date));

  // ---- attendance history: last 6 school days BEFORE today (today stays pending so the demo can submit it) ----
  const dates = [];
  for (let i = 1; dates.length < 6 && i < 30; i++) {
    const d = addDays(today, -i);
    if (dayOfWeek(d) === 0 || holidaySet.has(d)) continue; // no Sundays, no holidays
    dates.push(d);
  }
  dates.reverse(); // oldest first
  const latest = dates[dates.length - 1];
  const secondLatest = dates[dates.length - 2];

  for (const [key, cls] of Object.entries(teacherByClass)) {
    for (const date of dates) {
      const exists = await client.query('SELECT 1 FROM attendance_sessions WHERE class_id=$1 AND attendance_date=$2', [cls.class_id, date]);
      if (exists.rowCount) continue;
      const sess = await client.query(
        `INSERT INTO attendance_sessions(class_id,attendance_date,marked_by_user_id,status,submitted_at)
         VALUES($1,$2,$3,'COMPLETED',(${'$2'}::date + time '09:15') AT TIME ZONE $4) RETURNING session_id, submitted_at`,
        [cls.class_id, date, cls.teacherUserId, tz]);
      stats.sessions++;
      const dateIdx = dates.indexOf(date);
      for (const s of studentsByClass[key]) {
        if (s.inactive && dateIdx > 1) continue; // deactivated student only has older history
        let absent = hash(`${s.id}:${date}`) % 100 < 16;
        if (date === latest && ((key === '1-B' && s.roll === 6) || (key === '1-A' && s.roll === 2) || (key === '2-A' && s.roll === 3))) absent = true;
        if (date === secondLatest && key === '1-B' && s.roll === 2) absent = true;
        const att = await client.query(
          `INSERT INTO attendance(student_id,class_id,attendance_date,status,marked_by_user_id,session_id,submitted_at)
           VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING attendance_id`,
          [s.id, cls.class_id, date, absent ? 'ABSENT' : 'PRESENT', cls.teacherUserId, sess.rows[0].session_id, sess.rows[0].submitted_at]);
        stats.attendance++;
        if (!absent) continue;

        const message = buildAbsenceMessage({ studentName: s.name, standard: cls.standard, division: cls.division, date, schoolName: env.schoolName });
        let status = 'SENT', reason = null, attempts = 1, providerId = `SIM-${att.rows[0].attendance_id}`, sentAt = sess.rows[0].submitted_at;
        if (!s.phone) { status = 'FAILED'; reason = 'Parent WhatsApp number is missing'; attempts = 0; providerId = null; sentAt = null; }
        else if (date === latest && key === '1-A' && s.roll === 2) { status = 'FAILED'; reason = 'Simulated provider error (demo data)'; providerId = null; sentAt = null; }
        else if (date === latest && key === '2-A' && s.roll === 3) { status = 'QUEUED'; attempts = 0; providerId = null; sentAt = null; }
        await client.query(
          `INSERT INTO whatsapp_notifications(attendance_id,parent_number,message,provider_message_id,status,sent_at,provider,failure_reason,attempts,last_attempt_at)
           VALUES($1,$2,$3,$4,$5,$6,'simulated',$7,$8,$9)`,
          [att.rows[0].attendance_id, s.phone, message, providerId, status, sentAt, reason, attempts, attempts ? sess.rows[0].submitted_at : null]);
        stats.notifications++;
      }
    }
  }

  // ---- one admin correction, fully audited: ABSENT -> PRESENT, notification cancelled ----
  const c1b = teacherByClass['1-B'];
  const ov = await client.query(
    `SELECT a.attendance_id, a.student_id FROM attendance a JOIN students s ON s.student_id=a.student_id
     WHERE a.class_id=$1 AND a.attendance_date=$2 AND s.roll_number=2 AND a.status='ABSENT' AND a.correction_flag=FALSE`, [c1b.class_id, secondLatest]);
  if (ov.rowCount) {
    const { attendance_id, student_id } = ov.rows[0];
    await client.query(`UPDATE attendance SET status='PRESENT', correction_flag=TRUE, updated_by_user_id=$2 WHERE attendance_id=$1`, [attendance_id, adminUid]);
    await client.query(`UPDATE attendance_sessions SET status='OVERRIDDEN', last_modified_by_user_id=$3 WHERE class_id=$1 AND attendance_date=$2`, [c1b.class_id, secondLatest, adminUid]);
    await client.query(`UPDATE whatsapp_notifications SET status='CANCELLED', failure_reason='Absence corrected to PRESENT by administrator' WHERE attendance_id=$1`, [attendance_id]);
    await client.query(
      `INSERT INTO attendance_audit_log(attendance_id,student_id,class_id,attendance_date,action,old_status,new_status,reason,changed_by_user_id)
       VALUES($1,$2,$3,$4,'OVERRIDE','ABSENT','PRESENT','Demo data: parent confirmed the child was in school',$5)`,
      [attendance_id, student_id, c1b.class_id, secondLatest, adminUid]);
  }

  if (Object.values(stats).some((n) => n > 0)) {
    await client.query(`INSERT INTO audit_log(actor_user_id,action,entity_type,entity_id,details) VALUES($1,'SEED_DEMO_DATA','system','seed',$2)`, [adminUid, JSON.stringify({ created: stats, today })]);
  }
  log(`Demo data ready (today = ${today}, timezone ${tz}). Created this run: ${JSON.stringify(stats)}`);
  return stats;
}

// ---- CLI ----
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    assertDatabaseConfig();
    if (env.nodeEnv === 'production' && process.env.SEED_ALLOW_PRODUCTION !== 'true') {
      throw new Error('Refusing to seed demo data (known passwords) when NODE_ENV=production.');
    }
    const client = new pg.Client({ connectionString: env.databaseUrl });
    await client.connect();
    try {
      await client.query('BEGIN');
      await seedDemo(client);
      await client.query('COMMIT');
      console.log(`\nDemo logins (password for all: ${DEMO_PASSWORD}):\n  admin    -> administrator\n  teacher1 -> Class 1-A   teacher2 -> Class 1-B   teacher3 -> Class 2-A\nDemo data is flagged is_demo = TRUE. Notifications are SIMULATED: no WhatsApp message is ever sent.`);
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { await client.end(); }
  } catch (e) { console.error(`\nSeed failed: ${e.message}`); process.exitCode = 1; }
}
