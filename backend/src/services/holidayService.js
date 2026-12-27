import { notFound, conflict } from '../utils/errors.js';
import { logAudit } from './auditService.js';
import { schoolToday } from './attendanceService.js';

const COLS = 'holiday_id, holiday_date, holiday_name, is_demo, created_at, updated_at';

async function attendanceOn(db, date) {
  return (await db.query('SELECT COUNT(*)::int n FROM attendance_sessions WHERE attendance_date=$1', [date])).rows[0].n;
}

const warningsFor = async (db, date) => {
  const n = await attendanceOn(db, date);
  return n ? [{ code: 'ATTENDANCE_EXISTS', message: `${n} class(es) already have attendance recorded on this date. It is kept, but no new attendance can be recorded.` }] : [];
};

export async function listHolidays(ctx, { upcoming, from, to }) {
  const today = schoolToday(ctx);
  const params = []; const where = [];
  if (upcoming) { params.push(today); where.push(`holiday_date >= $${params.length}`); }
  if (from) { params.push(from); where.push(`holiday_date >= $${params.length}`); }
  if (to) { params.push(to); where.push(`holiday_date <= $${params.length}`); }
  const { rows } = await ctx.pool.query(
    `SELECT ${COLS} FROM holidays ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY holiday_date ${upcoming ? 'ASC' : 'DESC'}`, params);
  return rows.map((h) => ({ ...h, days_away: Math.round((Date.parse(h.holiday_date) - Date.parse(today)) / 86_400_000) }));
}

async function guard(fn) {
  try { return await fn(); } catch (e) {
    if (e.code === '23505') throw conflict('A holiday already exists on that date', 'HOLIDAY_EXISTS');
    throw e;
  }
}

export async function createHoliday(ctx, user, d) {
  const holiday = await guard(async () => (await ctx.pool.query(
    `INSERT INTO holidays(holiday_date, holiday_name, created_by_user_id) VALUES($1,$2,$3) RETURNING ${COLS}`, [d.date, d.name, user.userId])).rows[0]);
  await logAudit(ctx.pool, { actorUserId: user.userId, action: 'HOLIDAY_CREATED', entityType: 'holiday', entityId: holiday.holiday_id, details: d });
  return { holiday, warnings: await warningsFor(ctx.pool, d.date) };
}

export async function updateHoliday(ctx, user, id, d) {
  const holiday = await guard(async () => (await ctx.pool.query(
    `UPDATE holidays SET holiday_date=$2, holiday_name=$3 WHERE holiday_id=$1 RETURNING ${COLS}`, [id, d.date, d.name])).rows[0]);
  if (!holiday) throw notFound('Holiday not found', 'HOLIDAY_NOT_FOUND');
  await logAudit(ctx.pool, { actorUserId: user.userId, action: 'HOLIDAY_UPDATED', entityType: 'holiday', entityId: id, details: d });
  return { holiday, warnings: await warningsFor(ctx.pool, d.date) };
}

export async function deleteHoliday(ctx, user, id) {
  const r = await ctx.pool.query('DELETE FROM holidays WHERE holiday_id=$1 RETURNING holiday_date, holiday_name', [id]);
  if (!r.rowCount) throw notFound('Holiday not found', 'HOLIDAY_NOT_FOUND');
  await logAudit(ctx.pool, { actorUserId: user.userId, action: 'HOLIDAY_DELETED', entityType: 'holiday', entityId: id, details: r.rows[0] });
}

export async function checkHoliday(db, date) {
  const { rows } = await db.query('SELECT holiday_id, holiday_date, holiday_name FROM holidays WHERE holiday_date=$1', [date]);
  return { date, isHoliday: rows.length > 0, holiday: rows[0] || null };
}
