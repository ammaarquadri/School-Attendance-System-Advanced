import { asyncHandler } from '../utils/errors.js';
import { parse, isoDate, idParam, pageQuery } from '../validators/rules.js';
import { parseAttendanceEntries } from '../validators/rules.js';
import { dateRange } from '../validators/schemas.js';
import { schoolToday, teacherClassView, submitTeacherAttendance, assertTeacherOwnsClass, classHistory } from '../services/attendanceService.js';
import { teacherDashboard } from '../services/dashboardService.js';
import { paginationMeta } from '../utils/pagination.js';

const ctxOf = (req) => req.app.locals.ctx;
const dateOf = (req) => parse(req.query, { date: isoDate({ optional: true }) }).date ?? schoolToday(ctxOf(req));

export const dashboard = asyncHandler(async (req, res) => {
  res.json(await teacherDashboard(ctxOf(req), req.user, dateOf(req)));
});

// Legacy shape: { classes: [{ class_id, standard, division, total_students, completed }] }
export const classes = asyncHandler(async (req, res) => {
  const d = await teacherDashboard(ctxOf(req), req.user, dateOf(req));
  res.json({ date: d.date, classes: d.classes.map((c) => ({ ...c, total_students: c.total })) });
});

export const classAttendance = asyncHandler(async (req, res) => {
  res.json(await teacherClassView(ctxOf(req), req.user, idParam(req.params.id), dateOf(req)));
});

export const submitAttendance = asyncHandler(async (req, res) => {
  const classId = idParam(req.params.id);
  const { date } = parse(req.body, { date: isoDate() });
  const entries = parseAttendanceEntries(req.body.attendance);
  const result = await submitTeacherAttendance(ctxOf(req), { user: req.user, classId, date, entries });
  res.status(201).json({ message: 'Attendance submitted successfully', ...result });
});

export const history = asyncHandler(async (req, res) => {
  const ctx = ctxOf(req);
  const classId = idParam(req.params.id);
  await assertTeacherOwnsClass(ctx.pool, req.user.teacherId, classId);
  const range = parse(req.query, dateRange);
  const { page, pageSize } = pageQuery(req.query, { defaultSize: 30 });
  const { total, rows } = await classHistory(ctx.pool, classId, { ...range, page, pageSize });
  res.json({ history: rows, pagination: paginationMeta(page, pageSize, total) });
});
