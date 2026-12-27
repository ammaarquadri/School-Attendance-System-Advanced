import { badRequest, notFound, conflict } from '../utils/errors.js';
import { logAudit } from './auditService.js';
import { likePattern, offsetFor, paginationMeta } from '../utils/pagination.js';

const BASE = `
  SELECT s.student_id, s.name, s.roll_number, s.class_id, s.parent_name, s.parent_whatsapp_number, s.guardian_phone,
         s.status, s.deactivated_at, s.is_demo, s.created_at, s.updated_at, c.standard, c.division, c.status AS class_status
    FROM students s JOIN classes c ON c.class_id = s.class_id`;

async function assertClassUsable(db, classId) {
  const { rows } = await db.query('SELECT status FROM classes WHERE class_id=$1', [classId]);
  if (!rows.length) throw badRequest('The selected class does not exist', 'CLASS_NOT_FOUND');
  if (rows[0].status !== 'ACTIVE') throw badRequest('The selected class is not active', 'CLASS_INACTIVE');
}

async function rollGuard(fn) {
  try { return await fn(); } catch (e) {
    if (e.code === '23505') throw conflict('Another active student in this class already has that roll number', 'ROLL_NUMBER_TAKEN');
    throw e;
  }
}

export async function listStudents(db, { search, classId, status, page, pageSize }) {
  const params = []; const where = [];
  if (search) {
    params.push(likePattern(search));
    const p = `$${params.length}`;
    where.push(`(s.name ILIKE ${p} ESCAPE '\\' OR s.parent_name ILIKE ${p} ESCAPE '\\' OR s.parent_whatsapp_number ILIKE ${p} ESCAPE '\\' OR s.roll_number::text = ${`$${params.length + 1}`})`);
    params.push(String(search).trim());
  }
  if (classId) { params.push(classId); where.push(`s.class_id = $${params.length}`); }
  if (status) { params.push(status); where.push(`s.status = $${params.length}`); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (await db.query(`SELECT COUNT(*)::int n FROM students s ${w}`, params)).rows[0].n;
  const rows = (await db.query(`${BASE} ${w} ORDER BY c.standard, c.division, s.roll_number, s.name LIMIT ${pageSize} OFFSET ${offsetFor(page, pageSize)}`, params)).rows;
  return { students: rows, pagination: paginationMeta(page, pageSize, total) };
}

export async function getStudent(db, id) {
  const { rows } = await db.query(`${BASE} WHERE s.student_id = $1`, [id]);
  if (!rows.length) throw notFound('Student not found', 'STUDENT_NOT_FOUND');
  const sum = (await db.query(
    `SELECT COUNT(*)::int AS days_recorded, COUNT(*) FILTER (WHERE status='PRESENT')::int AS present, COUNT(*) FILTER (WHERE status='ABSENT')::int AS absent
       FROM attendance WHERE student_id=$1`, [id])).rows[0];
  return { ...rows[0], attendance_summary: { ...sum, attendance_percentage: sum.days_recorded ? Math.round((sum.present * 1000) / sum.days_recorded) / 10 : null } };
}

export async function studentAttendance(db, id, { from, to, page, pageSize }) {
  await getStudent(db, id);
  const params = [id]; let where = 'a.student_id = $1';
  if (from) { params.push(from); where += ` AND a.attendance_date >= $${params.length}`; }
  if (to) { params.push(to); where += ` AND a.attendance_date <= $${params.length}`; }
  const total = (await db.query(`SELECT COUNT(*)::int n FROM attendance a WHERE ${where}`, params)).rows[0].n;
  const rows = (await db.query(
    `SELECT a.attendance_id, a.attendance_date, a.status, a.correction_flag, c.standard, c.division, u.full_name AS marked_by,
            n.status AS notification_status
       FROM attendance a JOIN classes c ON c.class_id=a.class_id JOIN users u ON u.user_id=a.marked_by_user_id
       LEFT JOIN whatsapp_notifications n ON n.attendance_id=a.attendance_id
      WHERE ${where} ORDER BY a.attendance_date DESC LIMIT ${pageSize} OFFSET ${offsetFor(page, pageSize)}`, params)).rows;
  return { attendance: rows, pagination: paginationMeta(page, pageSize, total) };
}

export async function createStudent(ctx, user, d) {
  const db = ctx.pool;
  await assertClassUsable(db, d.classId);
  const id = await rollGuard(async () => (await db.query(
    `INSERT INTO students(class_id, name, roll_number, parent_name, parent_whatsapp_number, guardian_phone)
     VALUES($1,$2, COALESCE($3, (SELECT COALESCE(MAX(roll_number),0)+1 FROM students WHERE class_id=$1)), $4,$5,$6) RETURNING student_id`,
    [d.classId, d.name, d.rollNumber ?? null, d.parentName ?? null, d.parentWhatsappNumber ?? null, d.guardianPhone ?? null])).rows[0].student_id);
  await logAudit(db, { actorUserId: user.userId, action: 'STUDENT_CREATED', entityType: 'student', entityId: id, details: { name: d.name, classId: d.classId } });
  return getStudent(db, id);
}

export async function updateStudent(ctx, user, id, d) {
  const db = ctx.pool;
  const cur = await db.query('SELECT class_id, status, roll_number FROM students WHERE student_id=$1', [id]);
  if (!cur.rowCount) throw notFound('Student not found', 'STUDENT_NOT_FOUND');
  if (d.classId !== cur.rows[0].class_id) await assertClassUsable(db, d.classId);
  await rollGuard(() => db.query(
    `UPDATE students SET class_id=$2, name=$3, roll_number=$4, parent_name=$5, parent_whatsapp_number=$6, guardian_phone=$7 WHERE student_id=$1`,
    [id, d.classId, d.name, d.rollNumber ?? cur.rows[0].roll_number, d.parentName ?? null, d.parentWhatsappNumber ?? null, d.guardianPhone ?? null]));
  await logAudit(db, { actorUserId: user.userId, action: 'STUDENT_UPDATED', entityType: 'student', entityId: id, details: { ...d, previousClassId: cur.rows[0].class_id } });
  return getStudent(db, id);
}

/** Deactivation keeps every historical attendance record and notification. Students are never hard-deleted. */
export async function setStudentActive(ctx, user, id, active) {
  const db = ctx.pool;
  const cur = await db.query('SELECT status FROM students WHERE student_id=$1', [id]);
  if (!cur.rowCount) throw notFound('Student not found', 'STUDENT_NOT_FOUND');
  const target = active ? 'ACTIVE' : 'INACTIVE';
  if (cur.rows[0].status === target) throw conflict(`Student is already ${target}`, 'NO_CHANGE');
  await rollGuard(() => db.query(`UPDATE students SET status=$2::varchar, deactivated_at = CASE WHEN $2::varchar='INACTIVE' THEN NOW() ELSE NULL END WHERE student_id=$1`, [id, target]));
  await logAudit(db, { actorUserId: user.userId, action: active ? 'STUDENT_ACTIVATED' : 'STUDENT_DEACTIVATED', entityType: 'student', entityId: id });
  return getStudent(db, id);
}
