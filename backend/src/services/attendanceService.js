// Attendance business rules. Every rule is enforced HERE (server side) and the database backs the
// critical ones up (unique keys, holiday trigger, append-only audit log).
import { ApiError, badRequest, forbidden, notFound, conflict } from '../utils/errors.js';
import { todayInSchoolTz } from '../utils/dates.js';
import { ensureAbsenceNotification, cancelForAttendance, dispatchMany, modeLabel } from './notificationService.js';

export const schoolToday = (ctx) => todayInSchoolTz(ctx.clock.now(), ctx.config.schoolTimezone);

export async function getHoliday(db, date) {
  const { rows } = await db.query('SELECT holiday_id, holiday_date, holiday_name FROM holidays WHERE holiday_date=$1', [date]);
  return rows[0] || null;
}

/** Teacher may only touch classes assigned to them. 403 for both "not yours" and "does not exist" (no information leak). */
export async function assertTeacherOwnsClass(db, teacherId, classId) {
  const { rows } = await db.query('SELECT class_id, standard, division, status FROM classes WHERE class_id=$1 AND assigned_teacher_id=$2', [classId, teacherId]);
  if (!rows.length) throw forbidden('This class is not assigned to you', 'CLASS_NOT_ASSIGNED');
  return rows[0];
}

async function getClass(db, classId) {
  const { rows } = await db.query('SELECT class_id, standard, division, status FROM classes WHERE class_id=$1', [classId]);
  if (!rows.length) throw notFound('Class not found', 'CLASS_NOT_FOUND');
  return rows[0];
}

export async function getSession(db, classId, date) {
  const { rows } = await db.query(
    `SELECT x.session_id, x.status, x.submitted_at, x.updated_at, x.marked_by_user_id, u.full_name AS submitted_by,
            x.last_modified_by_user_id, m.full_name AS last_modified_by
       FROM attendance_sessions x
       JOIN users u ON u.user_id = x.marked_by_user_id
       LEFT JOIN users m ON m.user_id = x.last_modified_by_user_id
      WHERE x.class_id=$1 AND x.attendance_date=$2`, [classId, date]);
  return rows[0] || null;
}

/** Students shown for a class/date: active students, plus anyone who has a record that day (e.g. deactivated later). */
export async function getRosterWithStatus(db, classId, date) {
  const { rows } = await db.query(
    `SELECT s.student_id, s.name, s.roll_number, s.status AS student_status, a.status AS recorded_status, a.correction_flag
       FROM students s
       LEFT JOIN attendance a ON a.student_id = s.student_id AND a.class_id = $1 AND a.attendance_date = $2
      WHERE (s.class_id = $1 AND s.status = 'ACTIVE') OR a.attendance_id IS NOT NULL
      ORDER BY s.roll_number, s.name`, [classId, date]);
  return rows;
}

export async function teacherClassView(ctx, user, classId, date) {
  const cls = await assertTeacherOwnsClass(ctx.pool, user.teacherId, classId);
  const [rows, holiday, session] = await Promise.all([getRosterWithStatus(ctx.pool, classId, date), getHoliday(ctx.pool, date), getSession(ctx.pool, classId, date)]);
  const today = schoolToday(ctx);
  let cannotSubmitReason = null;
  if (session) cannotSubmitReason = 'ALREADY_SUBMITTED';
  else if (holiday) cannotSubmitReason = 'HOLIDAY';
  else if (cls.status !== 'ACTIVE') cannotSubmitReason = 'CLASS_INACTIVE';
  else if (date > today) cannotSubmitReason = 'FUTURE_DATE';
  else if (date < today) cannotSubmitReason = 'PAST_DATE';
  else if (rows.length === 0) cannotSubmitReason = 'NO_STUDENTS';
  return {
    date, today,
    class: { class_id: cls.class_id, standard: cls.standard, division: cls.division },
    // legacy field: students default to PRESENT until the teacher marks someone absent
    students: rows.map((r) => ({ student_id: r.student_id, name: r.name, roll_number: r.roll_number, status: r.recorded_status ?? 'PRESENT' })),
    holiday: holiday ? { holiday_name: holiday.holiday_name } : null,
    submitted: !!session,
    session: session && { status: session.status, submitted_at: session.submitted_at, submitted_by: session.submitted_by },
    canSubmit: cannotSubmitReason === null,
    cannotSubmitReason,
  };
}

// ---------------------------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------------------------
async function withTransaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

function assertRosterIsComplete(entries, activeIds) {
  if (activeIds.length === 0) throw conflict('This class has no active students, so there is nothing to submit', 'EMPTY_CLASS');
  const given = new Set(entries.map((e) => e.studentId));
  const roster = new Set(activeIds);
  const unknown = entries.filter((e) => !roster.has(e.studentId)).map((e) => e.studentId);
  if (unknown.length) throw badRequest('Some students do not belong to this class', 'STUDENT_NOT_IN_CLASS', { studentIds: unknown });
  const missing = activeIds.filter((id) => !given.has(id));
  if (missing.length) throw badRequest(`Attendance must include every active student of the class (${missing.length} missing)`, 'INCOMPLETE_ROSTER', { missingStudentIds: missing });
}

async function lockActiveRoster(client, classId) {
  const { rows } = await client.query(`SELECT student_id FROM students WHERE class_id=$1 AND status='ACTIVE' ORDER BY student_id FOR SHARE`, [classId]);
  return rows.map((r) => r.student_id);
}

async function insertAttendanceRows(client, { classId, date, entries, userId, sessionId, correctionFlag }) {
  const { rows } = await client.query(
    `INSERT INTO attendance(student_id, class_id, attendance_date, status, marked_by_user_id, session_id, correction_flag)
     SELECT x.sid, $3::int, $4::date, x.st, $5::int, $6::int, $7::boolean
       FROM unnest($1::int[], $2::text[]) AS x(sid, st)
     RETURNING attendance_id, student_id, status`,
    [entries.map((e) => e.studentId), entries.map((e) => e.status), classId, date, userId, sessionId, correctionFlag]);
  return rows;
}

async function studentInfo(db, ids) {
  const { rows } = await db.query(
    `SELECT s.student_id, s.name, s.parent_whatsapp_number, s.status, s.class_id, c.standard, c.division
       FROM students s JOIN classes c ON c.class_id = s.class_id WHERE s.student_id = ANY($1::int[])`, [ids]);
  return new Map(rows.map((r) => [r.student_id, r]));
}

async function notifyAbsences(client, ctx, { absences, classRow, date }) {
  // absences: [{ attendance_id, student_id }]. Message uses the class the attendance belongs to.
  const info = await studentInfo(client, absences.map((a) => a.student_id));
  const out = { created: 0, revived: 0, existing: 0, toDispatch: [] };
  for (const a of absences) {
    const s = info.get(a.student_id);
    const r = await ensureAbsenceNotification(client, {
      attendanceId: a.attendance_id, studentName: s.name, parentNumber: s.parent_whatsapp_number,
      standard: classRow.standard, division: classRow.division, date,
    }, ctx.config);
    if (r.action === 'created') out.created += 1;
    else if (r.action === 'revived') out.revived += 1;
    else out.existing += 1;
    if (r.needsDispatch) out.toDispatch.push(r.notificationId);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Teacher submission
// ---------------------------------------------------------------------------------------------
export async function submitTeacherAttendance(ctx, { user, classId, date, entries }) {
  const { pool } = ctx;
  const cls = await assertTeacherOwnsClass(pool, user.teacherId, classId);

  const today = schoolToday(ctx);
  if (date > today) throw badRequest('Attendance cannot be submitted for a future date', 'FUTURE_DATE', { today });
  if (date < today) throw forbidden('Teachers can only submit attendance for today. Ask an administrator to correct past dates.', 'PAST_DATE_LOCKED', { today });
  if (cls.status !== 'ACTIVE') throw conflict('This class is not active', 'CLASS_INACTIVE');

  const result = await withTransaction(pool, async (client) => {
    const holiday = await getHoliday(client, date);
    if (holiday) throw conflict(`Attendance cannot be taken on a holiday (${holiday.holiday_name})`, 'HOLIDAY', { holiday: holiday.holiday_name });

    const activeIds = await lockActiveRoster(client, classId);
    assertRosterIsComplete(entries, activeIds);

    // The UNIQUE(class_id, attendance_date) key is the concurrency guard: simultaneous submissions queue
    // on it and exactly one wins; the others get DO NOTHING and are rejected below.
    const sess = await client.query(
      `INSERT INTO attendance_sessions(class_id, attendance_date, marked_by_user_id, status)
       VALUES($1,$2,$3,'COMPLETED') ON CONFLICT (class_id, attendance_date) DO NOTHING RETURNING session_id`,
      [classId, date, user.userId]);
    if (!sess.rowCount) throw conflict('Attendance has already been submitted for this class and date', 'ALREADY_SUBMITTED');

    const saved = await insertAttendanceRows(client, { classId, date, entries, userId: user.userId, sessionId: sess.rows[0].session_id, correctionFlag: false });
    const absences = saved.filter((r) => r.status === 'ABSENT');
    const notes = await notifyAbsences(client, ctx, { absences, classRow: cls, date });
    return { present: saved.length - absences.length, absent: absences.length, notes };
  });

  const delivery = await dispatchMany(ctx, result.notes.toDispatch);
  return {
    date, present: result.present, absent: result.absent,
    notifications: {
      queued: result.notes.created, // legacy name: number of notifications created
      created: result.notes.created, sent: delivery.sent, failed: delivery.failed + (result.notes.created - result.notes.toDispatch.length),
      mode: modeLabel(ctx.provider),
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Admin create / override
// ---------------------------------------------------------------------------------------------
export async function adminSaveAttendance(ctx, { user, classId, date, entries, reason }) {
  const { pool } = ctx;
  const today = schoolToday(ctx);
  if (date > today) throw badRequest('Attendance cannot be recorded for a future date', 'FUTURE_DATE', { today });
  const cls = await getClass(pool, classId);
  const why = (reason && reason.trim()) || 'No reason provided';

  const result = await withTransaction(pool, async (client) => {
    const holiday = await getHoliday(client, date);
    if (holiday) throw conflict(`Attendance cannot be recorded on a holiday (${holiday.holiday_name})`, 'HOLIDAY', { holiday: holiday.holiday_name });

    // Lock (or create) the session so concurrent corrections and submissions are serialised.
    let session = (await client.query('SELECT session_id, status FROM attendance_sessions WHERE class_id=$1 AND attendance_date=$2 FOR UPDATE', [classId, date])).rows[0];
    const sessionExisted = !!session;
    const changes = [];
    const counts = { created: 0, overridden: 0, unchanged: 0 };
    let absences = [];
    const cancelled = { cancelled: 0, alreadySent: 0 };

    if (!sessionExisted) {
      // Nobody has submitted this class/date yet: the admin submission must cover the whole active roster.
      const activeIds = await lockActiveRoster(client, classId);
      assertRosterIsComplete(entries, activeIds);
      const ins = await client.query(
        `INSERT INTO attendance_sessions(class_id, attendance_date, marked_by_user_id, status)
         VALUES($1,$2,$3,'COMPLETED') ON CONFLICT (class_id, attendance_date) DO NOTHING RETURNING session_id`, [classId, date, user.userId]);
      if (!ins.rowCount) throw conflict('Attendance for this class and date was just submitted by someone else. Reload and try again.', 'CONCURRENT_SUBMISSION');
      session = { session_id: ins.rows[0].session_id };
      const saved = await insertAttendanceRows(client, { classId, date, entries, userId: user.userId, sessionId: session.session_id, correctionFlag: false });
      for (const r of saved) changes.push({ attendanceId: r.attendance_id, studentId: r.student_id, action: 'CREATE', oldStatus: null, newStatus: r.status });
      counts.created = saved.length;
      absences = saved.filter((r) => r.status === 'ABSENT').map((r) => ({ attendance_id: r.attendance_id, student_id: r.student_id }));
    } else {
      const existing = new Map((await client.query(
        'SELECT attendance_id, student_id, status FROM attendance WHERE class_id=$1 AND attendance_date=$2 FOR UPDATE', [classId, date])).rows.map((r) => [r.student_id, r]));
      const info = await studentInfo(client, entries.map((e) => e.studentId));
      for (const e of entries) {
        const s = info.get(e.studentId);
        const rec = existing.get(e.studentId);
        if (!s || (s.class_id !== classId && !rec)) throw badRequest('Some students do not belong to this class', 'STUDENT_NOT_IN_CLASS', { studentIds: [e.studentId] });
        if (!rec && s.status !== 'ACTIVE') throw badRequest(`${s.name} is deactivated and has no attendance record for this date`, 'STUDENT_INACTIVE', { studentId: e.studentId });

        if (!rec) { // student added to the class after the teacher submitted
          const saved = await insertAttendanceRows(client, { classId, date, entries: [e], userId: user.userId, sessionId: session.session_id, correctionFlag: true });
          changes.push({ attendanceId: saved[0].attendance_id, studentId: e.studentId, action: 'CREATE', oldStatus: null, newStatus: e.status });
          counts.created += 1;
          if (e.status === 'ABSENT') absences.push({ attendance_id: saved[0].attendance_id, student_id: e.studentId });
        } else if (rec.status === e.status) {
          counts.unchanged += 1;
        } else {
          await client.query(
            `UPDATE attendance SET status=$2, correction_flag=TRUE, updated_by_user_id=$3 WHERE attendance_id=$1`, [rec.attendance_id, e.status, user.userId]);
          changes.push({ attendanceId: rec.attendance_id, studentId: e.studentId, action: 'OVERRIDE', oldStatus: rec.status, newStatus: e.status });
          counts.overridden += 1;
          if (e.status === 'ABSENT') absences.push({ attendance_id: rec.attendance_id, student_id: e.studentId });
          else {
            const r = await cancelForAttendance(client, rec.attendance_id);
            if (r === 'cancelled') cancelled.cancelled += 1;
            if (r === 'already_sent') cancelled.alreadySent += 1;
          }
        }
      }
      if (changes.length) {
        await client.query(`UPDATE attendance_sessions SET status='OVERRIDDEN', last_modified_by_user_id=$2 WHERE session_id=$1`, [session.session_id, user.userId]);
      }
    }

    for (const c of changes) {
      await client.query(
        `INSERT INTO attendance_audit_log(attendance_id, student_id, class_id, attendance_date, action, old_status, new_status, reason, changed_by_user_id)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [c.attendanceId, c.studentId, classId, date, c.action, c.oldStatus, c.newStatus, why, user.userId]);
    }
    const notes = await notifyAbsences(client, ctx, { absences, classRow: cls, date });
    const totals = (await client.query(
      `SELECT COUNT(*) FILTER (WHERE status='PRESENT')::int AS present, COUNT(*) FILTER (WHERE status='ABSENT')::int AS absent
         FROM attendance WHERE class_id=$1 AND attendance_date=$2`, [classId, date])).rows[0];
    return { sessionExisted, counts, totals, notes, cancelled, changed: changes.length };
  });

  const delivery = await dispatchMany(ctx, result.notes.toDispatch);
  return {
    date, present: result.totals.present, absent: result.totals.absent, changed: result.changed,
    created: result.counts.created, overridden: result.counts.overridden, unchanged: result.counts.unchanged,
    notifications: {
      created: result.notes.created, revived: result.notes.revived, cancelled: result.cancelled.cancelled,
      alreadySentCannotRecall: result.cancelled.alreadySent, sent: delivery.sent, failed: delivery.failed,
      mode: modeLabel(ctx.provider),
    },
    markedBy: 'ADMIN',
  };
}

// ---------------------------------------------------------------------------------------------
// Read helpers for history
// ---------------------------------------------------------------------------------------------
export async function adminClassView(ctx, classId, date) {
  const cls = await getClass(ctx.pool, classId);
  const [rows, holiday, session, audit] = await Promise.all([
    getRosterWithStatus(ctx.pool, classId, date), getHoliday(ctx.pool, date), getSession(ctx.pool, classId, date),
    ctx.pool.query(
      `SELECT l.audit_id, s.name AS student_name, l.action, l.old_status, l.new_status, l.reason, u.full_name AS changed_by, l.changed_at
         FROM attendance_audit_log l JOIN students s ON s.student_id=l.student_id JOIN users u ON u.user_id=l.changed_by_user_id
        WHERE l.class_id=$1 AND l.attendance_date=$2 ORDER BY l.changed_at DESC, l.audit_id DESC`, [classId, date]),
  ]);
  return {
    date, today: schoolToday(ctx),
    class: { class_id: cls.class_id, standard: cls.standard, division: cls.division, status: cls.status },
    students: rows.map((r) => ({ student_id: r.student_id, name: r.name, roll_number: r.roll_number, student_status: r.student_status, status: r.recorded_status ?? 'PENDING', corrected: r.correction_flag === true })),
    holiday: holiday ? { holiday_name: holiday.holiday_name } : null,
    submitted: !!session,
    session: session && { status: session.status, submitted_at: session.submitted_at, submitted_by: session.submitted_by, last_modified_by: session.last_modified_by },
    changes: audit.rows,
  };
}

/** Per-date summary of a class (used by both the teacher and admin history screens). */
export async function classHistory(db, classId, { from, to, page, pageSize }) {
  const params = [classId]; let where = 'x.class_id = $1';
  if (from) { params.push(from); where += ` AND x.attendance_date >= $${params.length}`; }
  if (to) { params.push(to); where += ` AND x.attendance_date <= $${params.length}`; }
  const total = (await db.query(`SELECT COUNT(*)::int n FROM attendance_sessions x WHERE ${where}`, params)).rows[0].n;
  params.push(pageSize, (page - 1) * pageSize);
  const { rows } = await db.query(
    `SELECT x.attendance_date, x.status, x.submitted_at, u.full_name AS submitted_by,
            COUNT(a.attendance_id) FILTER (WHERE a.status='PRESENT')::int AS present,
            COUNT(a.attendance_id) FILTER (WHERE a.status='ABSENT')::int AS absent
       FROM attendance_sessions x
       JOIN users u ON u.user_id = x.marked_by_user_id
       LEFT JOIN attendance a ON a.class_id = x.class_id AND a.attendance_date = x.attendance_date
      WHERE ${where}
      GROUP BY x.session_id, u.full_name
      ORDER BY x.attendance_date DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  return { total, rows };
}
