import { asyncHandler, notFound, badRequest } from '../utils/errors.js';
import { parse, str, int, oneOf, isoDate, bool, idParam, pageQuery, parseAttendanceEntries, secret } from '../validators/rules.js';
import { classSchema, assertAcademicYear, studentSchema, teacherCreateSchema, teacherUpdateSchema, holidaySchema, dateRange } from '../validators/schemas.js';
import { paginationMeta } from '../utils/pagination.js';
import { schoolToday, adminClassView, adminSaveAttendance, classHistory } from '../services/attendanceService.js';
import { adminDashboard } from '../services/dashboardService.js';
import * as classes from '../services/classService.js';
import * as students from '../services/studentService.js';
import * as teachers from '../services/teacherService.js';
import * as holidays from '../services/holidayService.js';
import * as reports from '../services/reportService.js';
import { retryNotification, modeLabel } from '../services/notificationService.js';

const ctxOf = (req) => req.app.locals.ctx;
const dateOf = (req) => parse(req.query, { date: isoDate({ optional: true }) }).date ?? schoolToday(ctxOf(req));
const STATUS = ['ACTIVE', 'INACTIVE'];

// ---- dashboard ----
export const dashboard = asyncHandler(async (req, res) => res.json(await adminDashboard(ctxOf(req), dateOf(req))));

// ---- classes ----
function defaultAcademicYear(today) {
  const [y, m] = today.split('-').map(Number);
  const start = m >= 6 ? y : y - 1; // school year starts in June
  return `${start}-${start + 1}`;
}
function classInput(req) {
  const d = parse(req.body, classSchema);
  d.academicYear ??= defaultAcademicYear(schoolToday(ctxOf(req)));
  assertAcademicYear(d.academicYear);
  return d;
}
export const listClasses = asyncHandler(async (req, res) => {
  const q = parse(req.query, { search: str({ optional: true, max: 50 }), status: oneOf(STATUS, { optional: true, caseInsensitive: true }), teacherId: int({ optional: true, min: 1 }) });
  res.json({ classes: await classes.listClasses(ctxOf(req), q) });
});
export const getClass = asyncHandler(async (req, res) => res.json({ class: await classes.getClassDetails(ctxOf(req), idParam(req.params.id)) }));
export const createClass = asyncHandler(async (req, res) => res.status(201).json({ class: await classes.createClass(ctxOf(req), req.user, classInput(req)) }));
export const updateClass = asyncHandler(async (req, res) => res.json({ class: await classes.updateClass(ctxOf(req), req.user, idParam(req.params.id), classInput(req)) }));
export const deleteClass = asyncHandler(async (req, res) => {
  await classes.deleteClass(ctxOf(req), req.user, idParam(req.params.id));
  res.json({ message: 'Class deleted' });
});

// ---- attendance view / override / history ----
export const classAttendance = asyncHandler(async (req, res) => res.json(await adminClassView(ctxOf(req), idParam(req.params.id), dateOf(req))));

export const saveAttendance = asyncHandler(async (req, res) => {
  const { date, reason } = parse(req.body, { date: isoDate(), reason: str({ optional: true, max: 500 }) });
  const entries = parseAttendanceEntries(req.body.attendance);
  const result = await adminSaveAttendance(ctxOf(req), { user: req.user, classId: idParam(req.params.id), date, entries, reason });
  res.json({ message: 'Admin attendance saved/overridden', ...result });
});

export const classHistoryList = asyncHandler(async (req, res) => {
  const ctx = ctxOf(req);
  const classId = idParam(req.params.id);
  await classes.getClassDetails(ctx, classId); // 404 when missing
  const range = parse(req.query, dateRange);
  const { page, pageSize } = pageQuery(req.query, { defaultSize: 30 });
  const { total, rows } = await classHistory(ctx.pool, classId, { ...range, page, pageSize });
  res.json({ history: rows, pagination: paginationMeta(page, pageSize, total) });
});

// ---- students ----
export const listStudents = asyncHandler(async (req, res) => {
  const q = parse(req.query, { search: str({ optional: true, max: 100 }), classId: int({ optional: true, min: 1 }), status: oneOf(STATUS, { optional: true, caseInsensitive: true }) });
  res.json(await students.listStudents(ctxOf(req).pool, { ...q, ...pageQuery(req.query, { defaultSize: 25 }) }));
});
export const getStudent = asyncHandler(async (req, res) => res.json({ student: await students.getStudent(ctxOf(req).pool, idParam(req.params.id)) }));
export const createStudent = asyncHandler(async (req, res) => {
  const d = parse(req.body, studentSchema(ctxOf(req).config));
  res.status(201).json({ student: await students.createStudent(ctxOf(req), req.user, d) });
});
export const updateStudent = asyncHandler(async (req, res) => {
  const d = parse(req.body, studentSchema(ctxOf(req).config));
  res.json({ student: await students.updateStudent(ctxOf(req), req.user, idParam(req.params.id), d) });
});
export const deactivateStudent = asyncHandler(async (req, res) => res.json({ student: await students.setStudentActive(ctxOf(req), req.user, idParam(req.params.id), false), message: 'Student deactivated. Attendance history is kept.' }));
export const activateStudent = asyncHandler(async (req, res) => res.json({ student: await students.setStudentActive(ctxOf(req), req.user, idParam(req.params.id), true), message: 'Student reactivated' }));
export const studentAttendance = asyncHandler(async (req, res) => {
  const range = parse(req.query, dateRange);
  res.json(await students.studentAttendance(ctxOf(req).pool, idParam(req.params.id), { ...range, ...pageQuery(req.query, { defaultSize: 30 }) }));
});

// ---- teachers ----
export const listTeachers = asyncHandler(async (req, res) => {
  const q = parse(req.query, { search: str({ optional: true, max: 100 }), status: oneOf(STATUS, { optional: true, caseInsensitive: true }) });
  res.json({ teachers: await teachers.listTeachers(ctxOf(req).pool, q) });
});
export const getTeacher = asyncHandler(async (req, res) => res.json({ teacher: await teachers.getTeacher(ctxOf(req).pool, idParam(req.params.id)) }));
export const createTeacher = asyncHandler(async (req, res) => {
  const d = parse(req.body, teacherCreateSchema(ctxOf(req).config));
  res.status(201).json({ teacher: await teachers.createTeacher(ctxOf(req), req.user, d), message: 'Teacher created. They must change the temporary password at first login.' });
});
export const updateTeacher = asyncHandler(async (req, res) => {
  const d = parse(req.body, teacherUpdateSchema(ctxOf(req).config));
  res.json({ teacher: await teachers.updateTeacher(ctxOf(req), req.user, idParam(req.params.id), d) });
});
export const deactivateTeacher = asyncHandler(async (req, res) => res.json({ teacher: await teachers.setTeacherActive(ctxOf(req), req.user, idParam(req.params.id), false) }));
export const activateTeacher = asyncHandler(async (req, res) => res.json({ teacher: await teachers.setTeacherActive(ctxOf(req), req.user, idParam(req.params.id), true) }));
export const resetTeacherPassword = asyncHandler(async (req, res) => {
  const { newPassword } = parse(req.body, { newPassword: secret() });
  await teachers.resetTeacherPassword(ctxOf(req), req.user, idParam(req.params.id), newPassword);
  res.json({ message: 'Password reset. The teacher must change it at next login.' });
});

// ---- holidays ----
export const listHolidays = asyncHandler(async (req, res) => {
  const q = parse(req.query, { upcoming: bool({ optional: true }), ...dateRange });
  res.json({ holidays: await holidays.listHolidays(ctxOf(req), q) });
});
export const createHoliday = asyncHandler(async (req, res) => res.status(201).json(await holidays.createHoliday(ctxOf(req), req.user, parse(req.body, holidaySchema))));
export const updateHoliday = asyncHandler(async (req, res) => res.json(await holidays.updateHoliday(ctxOf(req), req.user, idParam(req.params.id), parse(req.body, holidaySchema))));
export const deleteHoliday = asyncHandler(async (req, res) => {
  await holidays.deleteHoliday(ctxOf(req), req.user, idParam(req.params.id));
  res.json({ message: 'Holiday deleted' });
});

// ---- notifications ----
const mode = (ctx) => ({ provider: ctx.provider.name, simulated: ctx.provider.simulated, label: modeLabel(ctx.provider) });
export const listNotifications = asyncHandler(async (req, res) => {
  const q = parse(req.query, {
    search: str({ optional: true, max: 100 }), status: oneOf(['QUEUED', 'SENT', 'FAILED', 'CANCELLED'], { optional: true, caseInsensitive: true }),
    ...dateRange, classId: int({ optional: true, min: 1 }), studentId: int({ optional: true, min: 1 }),
  });
  const ctx = ctxOf(req);
  res.json({ ...(await reports.listNotifications(ctx.pool, { ...q, ...pageQuery(req.query, { defaultSize: 100, maxSize: 200 }) })), mode: mode(ctx) });
});
export const getNotification = asyncHandler(async (req, res) => {
  const n = await reports.getNotification(ctxOf(req).pool, idParam(req.params.id));
  if (!n) throw notFound('Notification not found');
  res.json({ notification: n, mode: mode(ctxOf(req)) });
});
export const retry = asyncHandler(async (req, res) => {
  const ctx = ctxOf(req);
  const id = idParam(req.params.id);
  const outcome = await retryNotification(ctx, id);
  res.json({ outcome, notification: await reports.getNotification(ctx.pool, id), mode: mode(ctx) });
});

// ---- audit ----
export const attendanceAudit = asyncHandler(async (req, res) => {
  const q = parse(req.query, { ...dateRange, classId: int({ optional: true, min: 1 }), studentId: int({ optional: true, min: 1 }) });
  res.json(await reports.listAttendanceAudit(ctxOf(req).pool, { ...q, ...pageQuery(req.query, { defaultSize: 50 }) }));
});
export const auditLog = asyncHandler(async (req, res) => {
  const q = parse(req.query, { entityType: str({ optional: true, max: 40 }) });
  res.json(await reports.listAuditLog(ctxOf(req).pool, { ...q, ...pageQuery(req.query, { defaultSize: 50 }) }));
});
