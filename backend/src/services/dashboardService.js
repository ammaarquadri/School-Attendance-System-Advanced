import { schoolToday, getHoliday } from './attendanceService.js';
import { addDays } from '../utils/dates.js';

const pct = (present, marked) => (marked > 0 ? Math.round((present * 1000) / marked) / 10 : null);

/** Per-class status for a date. HOLIDAY wins; OVERRIDDEN sessions count as completed. */
async function classRows(db, date, holiday, whereExtra = '', params = []) {
  const { rows } = await db.query(
    `SELECT c.class_id, c.standard, c.division, c.room, t.name AS teacher_name,
            (SELECT COUNT(*)::int FROM students s WHERE s.class_id = c.class_id AND s.status = 'ACTIVE') AS total,
            COUNT(a.attendance_id) FILTER (WHERE a.status = 'PRESENT')::int AS present,
            COUNT(a.attendance_id) FILTER (WHERE a.status = 'ABSENT')::int AS absent,
            x.status AS session_status, x.submitted_at
       FROM classes c
       LEFT JOIN teachers t ON t.teacher_id = c.assigned_teacher_id
       LEFT JOIN attendance_sessions x ON x.class_id = c.class_id AND x.attendance_date = $1
       LEFT JOIN attendance a ON a.class_id = c.class_id AND a.attendance_date = $1
      WHERE c.status = 'ACTIVE' ${whereExtra}
      GROUP BY c.class_id, t.name, x.status, x.submitted_at
      ORDER BY c.standard, c.division`, [date, ...params]);
  return rows.map((r) => ({
    ...r,
    status: holiday ? 'HOLIDAY' : (r.session_status ? 'COMPLETED' : 'PENDING'),
    overridden: r.session_status === 'OVERRIDDEN',
  }));
}

export async function adminDashboard(ctx, date) {
  const db = ctx.pool;
  const holiday = await getHoliday(db, date);
  const [counts, att, classes, activity, notifications, trend] = await Promise.all([
    db.query(`SELECT (SELECT COUNT(*)::int FROM students WHERE status='ACTIVE') AS total_students,
                     (SELECT COUNT(*)::int FROM teachers WHERE status='ACTIVE') AS total_teachers,
                     (SELECT COUNT(*)::int FROM classes WHERE status='ACTIVE') AS total_classes`),
    db.query(`SELECT COUNT(*) FILTER (WHERE a.status='PRESENT')::int AS present, COUNT(*) FILTER (WHERE a.status='ABSENT')::int AS absent
                FROM attendance a JOIN classes c ON c.class_id=a.class_id
               WHERE a.attendance_date=$1 AND c.status='ACTIVE'`, [date]),
    classRows(db, date, holiday),
    db.query(
      `(SELECT 'SUBMISSION' AS type, x.submitted_at AS at, u.full_name AS actor, c.standard, c.division, x.attendance_date AS date, NULL::text AS detail
          FROM attendance_sessions x JOIN users u ON u.user_id=x.marked_by_user_id JOIN classes c ON c.class_id=x.class_id
         ORDER BY x.submitted_at DESC LIMIT 10)
       UNION ALL
       (SELECT 'OVERRIDE', l.changed_at, u.full_name, c.standard, c.division, l.attendance_date,
               s.name || ': ' || COALESCE(l.old_status,'-') || ' -> ' || l.new_status
          FROM attendance_audit_log l JOIN users u ON u.user_id=l.changed_by_user_id JOIN classes c ON c.class_id=l.class_id JOIN students s ON s.student_id=l.student_id
         ORDER BY l.changed_at DESC LIMIT 10)
       ORDER BY at DESC LIMIT 10`),
    db.query(
      `SELECT n.notification_id, n.status, n.provider, n.created_at, s.name AS student_name, c.standard, c.division
         FROM whatsapp_notifications n JOIN attendance a ON a.attendance_id=n.attendance_id
         JOIN students s ON s.student_id=a.student_id JOIN classes c ON c.class_id=a.class_id
        ORDER BY n.created_at DESC, n.notification_id DESC LIMIT 8`),
    db.query(
      `SELECT a.attendance_date AS date, COUNT(*) FILTER (WHERE a.status='PRESENT')::int AS present, COUNT(*) FILTER (WHERE a.status='ABSENT')::int AS absent
         FROM attendance a WHERE a.attendance_date BETWEEN $1::date - 13 AND $1::date
        GROUP BY a.attendance_date ORDER BY a.attendance_date DESC LIMIT 7`, [date]),
  ]);

  const { present, absent } = att.rows[0];
  const completedClasses = classes.filter((c) => c.status === 'COMPLETED').length;
  const pendingClasses = classes.filter((c) => c.status === 'PENDING').length;
  return {
    date, today: schoolToday(ctx), isToday: date === schoolToday(ctx),
    isHoliday: !!holiday, holiday: holiday ? { holiday_name: holiday.holiday_name } : null,
    totals: { ...counts.rows[0], present, absent, marked_students: present + absent, attendance_percentage: pct(present, present + absent) },
    classes, pendingClasses, completedClasses,
    recentActivity: activity.rows,
    recentNotifications: notifications.rows,
    trend: trend.rows.reverse().map((r) => ({ ...r, attendance_percentage: pct(r.present, r.present + r.absent) })),
    notificationMode: ctx.provider.simulated ? 'SIMULATED' : ctx.provider.name.toUpperCase(),
  };
}

export async function teacherDashboard(ctx, user, date) {
  const db = ctx.pool;
  const holiday = await getHoliday(db, date);
  const classes = await classRows(db, date, holiday, 'AND c.assigned_teacher_id = $2', [user.teacherId]);
  const present = classes.reduce((n, c) => n + c.present, 0);
  const absent = classes.reduce((n, c) => n + c.absent, 0);
  const upcoming = await db.query(
    'SELECT holiday_date, holiday_name FROM holidays WHERE holiday_date > $1 ORDER BY holiday_date LIMIT 3', [date]);
  return {
    date, today: schoolToday(ctx), teacher: { name: user.fullName },
    isHoliday: !!holiday, holiday: holiday ? { holiday_name: holiday.holiday_name } : null,
    classes: classes.map((c) => ({ ...c, completed: c.status === 'COMPLETED' })),
    stats: {
      assigned_classes: classes.length,
      completed: classes.filter((c) => c.status === 'COMPLETED').length,
      pending: classes.filter((c) => c.status === 'PENDING').length,
      total_students: classes.reduce((n, c) => n + c.total, 0), present, absent, attendance_percentage: pct(present, present + absent),
    },
    upcomingHolidays: upcoming.rows,
  };
}

export const defaultRange = (today) => ({ from: addDays(today, -30), to: today });
