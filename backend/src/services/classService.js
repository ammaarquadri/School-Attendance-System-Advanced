import { ApiError, badRequest, notFound, conflict } from '../utils/errors.js';
import { logAudit } from './auditService.js';
import { schoolToday } from './attendanceService.js';
import { likePattern } from '../utils/pagination.js';

const SELECT_CLASS = `
  SELECT c.class_id, c.standard, c.division, c.academic_year, c.room, c.status, c.assigned_teacher_id, c.is_demo, c.created_at, c.updated_at,
         t.name AS teacher_name,
         (SELECT COUNT(*)::int FROM students s WHERE s.class_id = c.class_id AND s.status = 'ACTIVE') AS active_students,
         (SELECT COUNT(*)::int FROM students s WHERE s.class_id = c.class_id AND s.status = 'INACTIVE') AS inactive_students
    FROM classes c LEFT JOIN teachers t ON t.teacher_id = c.assigned_teacher_id`;

async function assertTeacherAssignable(db, teacherId) {
  if (teacherId == null) return;
  const { rows } = await db.query('SELECT status FROM teachers WHERE teacher_id=$1', [teacherId]);
  if (!rows.length) throw badRequest('The selected teacher does not exist', 'TEACHER_NOT_FOUND');
  if (rows[0].status !== 'ACTIVE') throw badRequest('The selected teacher is deactivated', 'TEACHER_INACTIVE');
}

export async function listClasses(ctx, { search, status, teacherId }) {
  const params = []; const where = [];
  if (search) { params.push(likePattern(search)); where.push(`(c.standard || '-' || c.division ILIKE $${params.length} ESCAPE '\\' OR t.name ILIKE $${params.length} ESCAPE '\\')`); }
  if (status) { params.push(status); where.push(`c.status = $${params.length}`); }
  if (teacherId) { params.push(teacherId); where.push(`c.assigned_teacher_id = $${params.length}`); }
  const today = schoolToday(ctx);
  params.push(today);
  const { rows } = await ctx.pool.query(
    `SELECT q.*, EXISTS(SELECT 1 FROM attendance_sessions x WHERE x.class_id = q.class_id AND x.attendance_date = $${params.length}) AS submitted_today
       FROM (${SELECT_CLASS} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}) q
      ORDER BY q.standard, q.division`, params);
  return rows;
}

export async function getClassDetails(ctx, id) {
  const { rows } = await ctx.pool.query(`${SELECT_CLASS} WHERE c.class_id = $1`, [id]);
  if (!rows.length) throw notFound('Class not found', 'CLASS_NOT_FOUND');
  const students = await ctx.pool.query(
    `SELECT student_id, name, roll_number, parent_name, parent_whatsapp_number, status
       FROM students WHERE class_id = $1 ORDER BY (status = 'ACTIVE') DESC, roll_number, name`, [id]);
  const today = schoolToday(ctx);
  const session = await ctx.pool.query('SELECT status, submitted_at FROM attendance_sessions WHERE class_id=$1 AND attendance_date=$2', [id, today]);
  return { ...rows[0], students: students.rows, today, today_session: session.rows[0] || null };
}

async function guardUnique(fn) {
  try { return await fn(); } catch (e) {
    if (e.code === '23505') throw conflict('A class with this standard and division already exists', 'CLASS_EXISTS');
    throw e;
  }
}

export async function createClass(ctx, user, d) {
  await assertTeacherAssignable(ctx.pool, d.assignedTeacherId);
  const row = await guardUnique(async () => (await ctx.pool.query(
    `INSERT INTO classes(standard, division, academic_year, room, assigned_teacher_id) VALUES($1,$2,$3,$4,$5) RETURNING class_id`,
    [d.standard, d.division, d.academicYear, d.room ?? null, d.assignedTeacherId ?? null])).rows[0]);
  await logAudit(ctx.pool, { actorUserId: user.userId, action: 'CLASS_CREATED', entityType: 'class', entityId: row.class_id, details: d });
  return getClassDetails(ctx, row.class_id);
}

export async function updateClass(ctx, user, id, d) {
  const cur = await ctx.pool.query('SELECT status, assigned_teacher_id FROM classes WHERE class_id=$1', [id]);
  if (!cur.rowCount) throw notFound('Class not found', 'CLASS_NOT_FOUND');
  // only validate the teacher when it actually changes, so renaming a class whose teacher was later deactivated still works
  if (d.assignedTeacherId !== (cur.rows[0].assigned_teacher_id ?? undefined) && d.assignedTeacherId != null) await assertTeacherAssignable(ctx.pool, d.assignedTeacherId);
  await guardUnique(() => ctx.pool.query(
    `UPDATE classes SET standard=$2, division=$3, academic_year=$4, room=$5, assigned_teacher_id=$6, status=$7 WHERE class_id=$1`,
    [id, d.standard, d.division, d.academicYear, d.room ?? null, d.assignedTeacherId ?? null, d.status ?? cur.rows[0].status]));
  await logAudit(ctx.pool, { actorUserId: user.userId, action: 'CLASS_UPDATED', entityType: 'class', entityId: id, details: d });
  return getClassDetails(ctx, id);
}

/** Deleting is only allowed when nothing depends on the class; otherwise the class should be deactivated. */
export async function deleteClass(ctx, user, id) {
  const cls = await ctx.pool.query('SELECT standard, division FROM classes WHERE class_id=$1', [id]);
  if (!cls.rowCount) throw notFound('Class not found', 'CLASS_NOT_FOUND');
  const dep = (await ctx.pool.query(
    `SELECT (SELECT COUNT(*)::int FROM students WHERE class_id=$1) AS students,
            (SELECT COUNT(*)::int FROM attendance_sessions WHERE class_id=$1) AS sessions,
            (SELECT COUNT(*)::int FROM attendance WHERE class_id=$1) AS attendance`, [id])).rows[0];
  if (dep.students || dep.sessions || dep.attendance) {
    throw new ApiError(409, 'CLASS_IN_USE', 'This class has students or attendance history and cannot be deleted. Deactivate it instead (set status to INACTIVE).', dep);
  }
  await ctx.pool.query('DELETE FROM classes WHERE class_id=$1', [id]);
  await logAudit(ctx.pool, { actorUserId: user.userId, action: 'CLASS_DELETED', entityType: 'class', entityId: id, details: cls.rows[0] });
}
