import { likePattern, offsetFor, paginationMeta } from '../utils/pagination.js';

const NOTIFICATION_SELECT = `
  SELECT n.notification_id, n.attendance_id, n.parent_number, n.message, n.status, n.provider, n.provider_message_id, n.failure_reason,
         n.attempts, n.last_attempt_at, n.sent_at, n.created_at, n.updated_at,
         s.student_id, s.name AS student_name, c.class_id, c.standard, c.division, a.attendance_date, a.status AS attendance_status
    FROM whatsapp_notifications n
    JOIN attendance a ON a.attendance_id = n.attendance_id
    JOIN students s ON s.student_id = a.student_id
    JOIN classes c ON c.class_id = a.class_id`;

export async function listNotifications(db, f) {
  const params = []; const where = [];
  if (f.search) {
    params.push(likePattern(f.search));
    const p = `$${params.length}`;
    where.push(`(s.name ILIKE ${p} ESCAPE '\\' OR n.parent_number ILIKE ${p} ESCAPE '\\' OR n.message ILIKE ${p} ESCAPE '\\')`);
  }
  if (f.status) { params.push(f.status); where.push(`n.status = $${params.length}`); }
  if (f.from) { params.push(f.from); where.push(`a.attendance_date >= $${params.length}`); }
  if (f.to) { params.push(f.to); where.push(`a.attendance_date <= $${params.length}`); }
  if (f.classId) { params.push(f.classId); where.push(`a.class_id = $${params.length}`); }
  if (f.studentId) { params.push(f.studentId); where.push(`a.student_id = $${params.length}`); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (await db.query(`SELECT COUNT(*)::int n FROM whatsapp_notifications n JOIN attendance a ON a.attendance_id=n.attendance_id JOIN students s ON s.student_id=a.student_id ${w}`, params)).rows[0].n;
  const rows = (await db.query(`${NOTIFICATION_SELECT} ${w} ORDER BY n.created_at DESC, n.notification_id DESC LIMIT ${f.pageSize} OFFSET ${offsetFor(f.page, f.pageSize)}`, params)).rows;
  const counts = (await db.query('SELECT status, COUNT(*)::int n FROM whatsapp_notifications GROUP BY status')).rows;
  return { notifications: rows, pagination: paginationMeta(f.page, f.pageSize, total), statusCounts: Object.fromEntries(counts.map((c) => [c.status, c.n])) };
}

export async function getNotification(db, id) {
  const { rows } = await db.query(`${NOTIFICATION_SELECT} WHERE n.notification_id = $1`, [id]);
  return rows[0] || null;
}

export async function listAttendanceAudit(db, f) {
  const params = []; const where = [];
  if (f.classId) { params.push(f.classId); where.push(`l.class_id = $${params.length}`); }
  if (f.studentId) { params.push(f.studentId); where.push(`l.student_id = $${params.length}`); }
  if (f.from) { params.push(f.from); where.push(`l.attendance_date >= $${params.length}`); }
  if (f.to) { params.push(f.to); where.push(`l.attendance_date <= $${params.length}`); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (await db.query(`SELECT COUNT(*)::int n FROM attendance_audit_log l ${w}`, params)).rows[0].n;
  const rows = (await db.query(
    `SELECT l.audit_id, l.attendance_id, l.attendance_date, l.action, l.old_status, l.new_status, l.reason, l.changed_at,
            s.student_id, s.name AS student_name, c.class_id, c.standard, c.division, u.user_id AS changed_by_user_id, u.full_name AS changed_by
       FROM attendance_audit_log l JOIN students s ON s.student_id=l.student_id JOIN classes c ON c.class_id=l.class_id JOIN users u ON u.user_id=l.changed_by_user_id
       ${w} ORDER BY l.changed_at DESC, l.audit_id DESC LIMIT ${f.pageSize} OFFSET ${offsetFor(f.page, f.pageSize)}`, params)).rows;
  return { audit: rows, pagination: paginationMeta(f.page, f.pageSize, total) };
}

export async function listAuditLog(db, f) {
  const params = []; const where = [];
  if (f.entityType) { params.push(f.entityType); where.push(`l.entity_type = $${params.length}`); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (await db.query(`SELECT COUNT(*)::int n FROM audit_log l ${w}`, params)).rows[0].n;
  const rows = (await db.query(
    `SELECT l.audit_id, l.action, l.entity_type, l.entity_id, l.details, l.created_at, u.full_name AS actor
       FROM audit_log l LEFT JOIN users u ON u.user_id = l.actor_user_id ${w}
      ORDER BY l.created_at DESC, l.audit_id DESC LIMIT ${f.pageSize} OFFSET ${offsetFor(f.page, f.pageSize)}`, params)).rows;
  return { audit: rows, pagination: paginationMeta(f.page, f.pageSize, total) };
}
