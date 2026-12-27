import { badRequest, notFound, conflict } from '../utils/errors.js';
import { hashPassword, passwordPolicyError } from '../utils/passwords.js';
import { likePattern } from '../utils/pagination.js';
import { logAudit } from './auditService.js';
import { revokeUserSessions } from './sessionService.js';

const BASE = `
  SELECT t.teacher_id, t.user_id, u.username, t.name, t.mobile_number, t.status, u.is_demo, u.must_change_password, u.last_login_at, t.created_at,
         COALESCE((SELECT json_agg(json_build_object('class_id', c.class_id, 'standard', c.standard, 'division', c.division, 'status', c.status)
                                   ORDER BY c.standard, c.division) FROM classes c WHERE c.assigned_teacher_id = t.teacher_id), '[]'::json) AS classes
    FROM teachers t JOIN users u ON u.user_id = t.user_id`;

export async function listTeachers(db, { search, status }) {
  const params = []; const where = [];
  if (search) { params.push(likePattern(search)); where.push(`(t.name ILIKE $${params.length} ESCAPE '\\' OR u.username ILIKE $${params.length} ESCAPE '\\')`); }
  if (status) { params.push(status); where.push(`t.status = $${params.length}`); }
  return (await db.query(`${BASE} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY t.name`, params)).rows;
}

export async function getTeacher(db, id) {
  const { rows } = await db.query(`${BASE} WHERE t.teacher_id = $1`, [id]);
  if (!rows.length) throw notFound('Teacher not found', 'TEACHER_NOT_FOUND');
  return rows[0];
}

/** Creates the login account and the teacher profile in one transaction. The admin sets a temporary password. */
export async function createTeacher(ctx, user, d) {
  const problem = passwordPolicyError(d.password, { username: d.username });
  if (problem) throw badRequest(problem, 'WEAK_PASSWORD');
  const hash = await hashPassword(d.password, ctx.config.bcryptRounds);
  const client = await ctx.pool.connect();
  let teacherId;
  try {
    await client.query('BEGIN');
    const u = await client.query(
      `INSERT INTO users(username, password_hash, role, full_name, must_change_password) VALUES($1,$2,'TEACHER',$3,TRUE) RETURNING user_id`,
      [d.username, hash, d.name]);
    teacherId = (await client.query('INSERT INTO teachers(user_id, name, mobile_number) VALUES($1,$2,$3) RETURNING teacher_id', [u.rows[0].user_id, d.name, d.mobileNumber ?? null])).rows[0].teacher_id;
    if (d.classIds?.length) {
      const r = await client.query(`UPDATE classes SET assigned_teacher_id=$1 WHERE class_id = ANY($2::int[]) AND status='ACTIVE'`, [teacherId, d.classIds]);
      if (r.rowCount !== new Set(d.classIds).size) throw badRequest('One or more selected classes do not exist or are inactive', 'CLASS_NOT_FOUND');
    }
    await logAudit(client, { actorUserId: user.userId, action: 'TEACHER_CREATED', entityType: 'teacher', entityId: teacherId, details: { username: d.username, classIds: d.classIds || [] } });
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    if (e.code === '23505') throw conflict('That username is already taken', 'USERNAME_TAKEN');
    throw e;
  } finally { client.release(); }
  return getTeacher(ctx.pool, teacherId);
}

export async function updateTeacher(ctx, user, id, d) {
  const cur = await getTeacher(ctx.pool, id);
  const client = await ctx.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('UPDATE teachers SET name=$2, mobile_number=$3 WHERE teacher_id=$1', [id, d.name, d.mobileNumber ?? null]);
    await client.query('UPDATE users SET full_name=$2 WHERE user_id=$1', [cur.user_id, d.name]);
    await logAudit(client, { actorUserId: user.userId, action: 'TEACHER_UPDATED', entityType: 'teacher', entityId: id, details: d });
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
  return getTeacher(ctx.pool, id);
}

export async function setTeacherActive(ctx, user, id, active) {
  const cur = await getTeacher(ctx.pool, id);
  const target = active ? 'ACTIVE' : 'INACTIVE';
  if (cur.status === target) throw conflict(`Teacher is already ${target}`, 'NO_CHANGE');
  const client = await ctx.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('UPDATE teachers SET status=$2 WHERE teacher_id=$1', [id, target]);
    await client.query('UPDATE users SET status=$2 WHERE user_id=$1', [cur.user_id, target]);
    if (!active) await revokeUserSessions(client, cur.user_id, 'ACCOUNT_DEACTIVATED');
    await logAudit(client, { actorUserId: user.userId, action: active ? 'TEACHER_ACTIVATED' : 'TEACHER_DEACTIVATED', entityType: 'teacher', entityId: id });
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
  const t = await getTeacher(ctx.pool, id);
  return { ...t, warning: !active && t.classes.some((c) => c.status === 'ACTIVE') ? 'This teacher still has classes assigned. Reassign them so attendance can be taken.' : undefined };
}

export async function resetTeacherPassword(ctx, user, id, newPassword) {
  const cur = await getTeacher(ctx.pool, id);
  const problem = passwordPolicyError(newPassword, { username: cur.username });
  if (problem) throw badRequest(problem, 'WEAK_PASSWORD');
  await ctx.pool.query('UPDATE users SET password_hash=$2, must_change_password=TRUE WHERE user_id=$1', [cur.user_id, await hashPassword(newPassword, ctx.config.bcryptRounds)]);
  const ended = await revokeUserSessions(ctx.pool, cur.user_id, 'PASSWORD_RESET'); // whoever knew the old password is signed out
  await logAudit(ctx.pool, { actorUserId: user.userId, action: 'TEACHER_PASSWORD_RESET', entityType: 'teacher', entityId: id, details: { sessionsEnded: ended } });
}
