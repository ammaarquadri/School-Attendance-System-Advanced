// Read-only database integrity checker.   npm run db:check
// Looks for data that the application should never produce (and that the constraints/triggers should prevent). It changes nothing.
// Exit code 0 = clean, 1 = problems found, 2 = could not run.
import pg from 'pg';
import { fileURLToPath } from 'node:url';
import '../src/config/pgTypes.js';
import { env, assertDatabaseConfig } from '../src/config/env.js';

export const CHECKS = [
  ['attendance rows whose student is not in the row\'s class', `SELECT a.attendance_id FROM attendance a JOIN students s USING(student_id) WHERE s.class_id <> a.class_id`],
  ['attendance rows without a session, or whose session is a different class/date', `SELECT a.attendance_id FROM attendance a LEFT JOIN attendance_sessions s ON s.session_id=a.session_id WHERE s.session_id IS NULL OR s.class_id<>a.class_id OR s.attendance_date<>a.attendance_date`],
  ['attendance sessions with no attendance rows', `SELECT s.session_id FROM attendance_sessions s WHERE NOT EXISTS (SELECT 1 FROM attendance a WHERE a.session_id=s.session_id)`],
  ['attendance whose current status differs from the last audit entry', `SELECT a.attendance_id FROM attendance a JOIN LATERAL (SELECT new_status FROM attendance_audit_log l WHERE l.attendance_id=a.attendance_id ORDER BY l.audit_id DESC LIMIT 1) last ON TRUE WHERE last.new_status<>a.status`],
  ['corrected attendance (OVERRIDE in the trail) not flagged as a correction', `SELECT a.attendance_id FROM attendance a WHERE NOT a.correction_flag AND EXISTS (SELECT 1 FROM attendance_audit_log l WHERE l.attendance_id=a.attendance_id AND l.action='OVERRIDE')`],
  ['notifications attached to PRESENT students that could still be sent or retried (QUEUED or FAILED)', `SELECT n.notification_id FROM whatsapp_notifications n JOIN attendance a USING(attendance_id) WHERE a.status='PRESENT' AND n.status IN ('QUEUED','FAILED')`],
  ['ABSENT students with a number on file but no notification', `SELECT a.attendance_id FROM attendance a JOIN students s USING(student_id) WHERE a.status='ABSENT' AND s.parent_whatsapp_number IS NOT NULL AND btrim(s.parent_whatsapp_number)<>'' AND NOT EXISTS (SELECT 1 FROM whatsapp_notifications n WHERE n.attendance_id=a.attendance_id)`],
  ['notifications marked SENT without a sent_at time', `SELECT notification_id FROM whatsapp_notifications WHERE status='SENT' AND sent_at IS NULL`],
  ['teachers whose login account is not a TEACHER, or admins whose account is not an ADMIN', `SELECT t.teacher_id FROM teachers t JOIN users u USING(user_id) WHERE u.role<>'TEACHER' UNION ALL SELECT a.admin_id FROM admins a JOIN users u USING(user_id) WHERE u.role<>'ADMIN'`],
  ['users with a role but no matching teacher/admin profile', `SELECT u.user_id FROM users u WHERE (u.role='TEACHER' AND NOT EXISTS (SELECT 1 FROM teachers t WHERE t.user_id=u.user_id)) OR (u.role='ADMIN' AND NOT EXISTS (SELECT 1 FROM admins a WHERE a.user_id=u.user_id))`],
  ['users with a password hash that is not bcrypt (possible plain-text password)', `SELECT user_id FROM users WHERE password_hash !~ '^\\$2[aby]\\$[0-9]{2}\\$.{53}$'`],
  ['active sessions belonging to deactivated accounts', `SELECT s.session_id FROM user_sessions s JOIN users u USING(user_id) WHERE s.revoked_at IS NULL AND s.expires_at>NOW() AND u.status<>'ACTIVE'`],
  ['two active students sharing a roll number in one class', `SELECT class_id FROM students WHERE status='ACTIVE' GROUP BY class_id, roll_number HAVING COUNT(*)>1`],
  ['active students in an inactive class', `SELECT s.student_id FROM students s JOIN classes c USING(class_id) WHERE s.status='ACTIVE' AND c.status<>'ACTIVE'`],
];

/** Things worth knowing that are allowed by design (not failures). */
export const NOTICES = [
  ['attendance recorded on a day that was later made a holiday (allowed: an admin may add a holiday over existing records; the records are kept)', `SELECT a.attendance_id FROM attendance a JOIN holidays h ON h.holiday_date=a.attendance_date`],
];

export async function runIntegrityNotices(db) {
  const out = [];
  for (const [name, sql] of NOTICES) {
    const { rows } = await db.query(`${sql} LIMIT 20`);
    if (rows.length) out.push({ name, count: rows.length, sample: rows.slice(0, 5).map((r) => Object.values(r)[0]) });
  }
  return out;
}

/** Runs every check against `db` (a pg Pool/Client). Returns [{name, count, sample}] for the checks that found something. */
export async function runIntegrityChecks(db) {
  const problems = [];
  for (const [name, sql] of CHECKS) {
    const { rows } = await db.query(`${sql} LIMIT 20`);
    if (rows.length) problems.push({ name, count: rows.length, sample: rows.slice(0, 5).map((r) => Object.values(r)[0]) });
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    assertDatabaseConfig();
    const client = new pg.Client({ connectionString: env.databaseUrl });
    await client.connect();
    const problems = await runIntegrityChecks(client);
    const notices = await runIntegrityNotices(client);
    await client.end();
    for (const n of notices) console.log(`Notice (not a failure): ${n.name}: ${n.count}${n.count >= 20 ? '+' : ''} row(s), e.g. ids ${n.sample.join(', ')}`);
    if (!problems.length) { console.log(`Database integrity: OK (${CHECKS.length + NOTICES.length} checks, nothing found${notices.length ? `; ${notices.length} notice(s) above` : ''}).`); process.exit(0); }
    console.log(`Database integrity: ${problems.length} problem(s) found (nothing was changed):`);
    for (const p of problems) console.log(` - ${p.name}: ${p.count}${p.count >= 20 ? '+' : ''} row(s), e.g. ids ${p.sample.join(', ')}`);
    process.exit(1);
  } catch (e) { console.error(`Could not run the integrity check: ${e.message}`); process.exit(2); }
}
