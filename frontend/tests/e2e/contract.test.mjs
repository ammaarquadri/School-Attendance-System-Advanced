// API contract test: runs the REAL frontend API layer (src/services/endpoints.js, bundled for Node) against the REAL backend and
// checks that every call succeeds and that the response contains the fields the screens read. Catches front/back mismatches
// without a browser. Run: DATABASE_URL=... node --test --test-concurrency=1 tests/e2e/contract.test.mjs
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startStack, PASSWORD } from './harness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function bundleApiLayer(apiBase) {
  const candidates = [process.env.ESBUILD_PATH, path.join(root, 'node_modules/esbuild/lib/main.js'), '/opt/npm-tools/node_modules/esbuild/lib/main.js'].filter((c) => c && fs.existsSync(c));
  const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'contract-')), 'api-layer.mjs');
  let lastError;
  for (const c of candidates) {
    try {
      await (await import(pathToFileURL(c).href)).build({
        stdin: { contents: "export * from './src/services/endpoints.js'; export { default as api } from './src/services/api.js'; export * from './src/lib/errors.js';", resolveDir: root, loader: 'js' },
        bundle: true, platform: 'node', format: 'esm', outfile, nodePaths: [path.join(root, 'node_modules')], logLevel: 'silent', banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
        define: { 'import.meta.env.VITE_API_URL': JSON.stringify(apiBase), 'import.meta.env.VITE_SCHOOL_TIMEZONE': 'undefined' },
      });
      return outfile;
    } catch (e) { lastError = e; }
  }
  throw lastError || new Error('esbuild not found');
}

/** has(obj, 'a.b.c', 'list[].x') - every listed path must exist (arrays are checked on their first element). */
function has(obj, ...paths) {
  for (const p of paths) {
    let cur = obj;
    for (const part of p.split('.')) {
      const arr = part.endsWith('[]');
      const key = arr ? part.slice(0, -2) : part;
      assert.ok(cur != null && key in cur, `missing "${p}" (stopped at "${key}") in ${JSON.stringify(obj).slice(0, 300)}`);
      cur = cur[key];
      if (arr) { assert.ok(Array.isArray(cur), `"${key}" should be an array`); cur = cur[0]; if (cur === undefined) break; }
    }
  }
}

describe('frontend API layer vs backend contract', () => {
  let stack; let L; let ls = {}; let id;
  before(async () => {
    stack = await startStack({ buildWeb: false });
    globalThis.localStorage = { getItem: (k) => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: (k) => { delete ls[k]; } };
    globalThis.window = { dispatchEvent() {} };
    L = await import(pathToFileURL(await bundleApiLayer(stack.apiBase)).href);
    id = {
      class1A: (await stack.q(`SELECT class_id FROM classes WHERE standard='1' AND division='A'`))[0].class_id,
      class1B: (await stack.q(`SELECT class_id FROM classes WHERE standard='1' AND division='B'`))[0].class_id,
      student: (await stack.q(`SELECT student_id FROM students WHERE name='Aarav Sharma'`))[0].student_id,
    };
  });
  after(async () => { await stack.close(); delete globalThis.window; delete globalThis.localStorage; });

  const loginAs = async (u, p = PASSWORD) => { const r = await L.authApi.login(u, p); ls.attendance_token = r.token; return r; };

  test('auth + system', async () => {
    const r = await loginAs('admin');
    has(r, 'token', 'user.id', 'user.role', 'user.fullName', 'user.mustChangePassword');
    has(await L.authApi.me(), 'user.role', 'user.profile');
    has(await L.systemApi.health(), 'status', 'notifications', 'serverTime', 'schoolDate', 'timezone');
    has(await L.systemApi.holidayCheck(stack.today), 'isHoliday', 'holiday');
    await assert.rejects(L.authApi.login('admin', 'wrong'), (e) => L.getErrorCode(e) === 'INVALID_CREDENTIALS' && /Invalid/.test(L.getErrorMessage(e)));
  });

  test('admin reads: every list the screens use', async () => {
    await loginAs('admin');
    has(await L.adminApi.dashboard(), 'date', 'today', 'isHoliday', 'totals.total_students', 'totals.total_teachers', 'totals.total_classes', 'totals.present', 'totals.absent',
      'totals.attendance_percentage', 'totals.marked_students', 'classes[].class_id', 'classes[].status', 'classes[].teacher_name', 'classes[].total', 'completedClasses', 'pendingClasses',
      'recentActivity', 'recentNotifications', 'trend', 'notificationMode');
    has(await L.adminApi.dashboard(stack.today), 'date');
    has(await L.adminApi.classes(), 'classes[].class_id', 'classes[].standard', 'classes[].division', 'classes[].status', 'classes[].teacher_name', 'classes[].active_students');
    has(await L.adminApi.classes({ search: '1', status: 'ACTIVE' }), 'classes');
    has(await L.adminApi.classDetail(id.class1A), 'class.class_id', 'class.students[].student_id', 'class.students[].status', 'class.assigned_teacher_id', 'class.academic_year');
    has(await L.adminApi.classAttendance(id.class1A, stack.today), 'students[].student_id', 'students[].status', 'students[].corrected', 'submitted', 'session', 'holiday', 'changes', 'class.class_id');
    has(await L.adminApi.classHistory(id.class1A, {}), 'history[].attendance_date', 'history[].present', 'history[].absent', 'history[].status', 'pagination.total', 'pagination.totalPages');
    has(await L.adminApi.students({ page: 1, pageSize: 5 }), 'students[].student_id', 'students[].name', 'students[].standard', 'students[].parent_whatsapp_number', 'students[].status', 'pagination.page', 'pagination.total');
    has(await L.adminApi.student(id.student), 'student.name', 'student.attendance_summary.days_recorded', 'student.attendance_summary.attendance_percentage', 'student.standard');
    has(await L.adminApi.studentAttendance(id.student, {}), 'attendance[].attendance_date', 'attendance[].status', 'attendance[].notification_status', 'attendance[].marked_by', 'pagination.total');
    has(await L.adminApi.teachers({}), 'teachers[].teacher_id', 'teachers[].username', 'teachers[].classes', 'teachers[].status', 'teachers[].must_change_password');
    has(await L.adminApi.holidays({}), 'holidays[].holiday_id', 'holidays[].holiday_date', 'holidays[].holiday_name', 'holidays[].days_away');
    has(await L.adminApi.holidays({ upcoming: true }), 'holidays');
    has(await L.adminApi.notifications({ pageSize: 10 }), 'notifications[].notification_id', 'notifications[].student_name', 'notifications[].status', 'notifications[].attempts', 'notifications[].parent_number',
      'notifications[].attendance_date', 'notifications[].provider', 'pagination.total', 'statusCounts', 'mode.simulated', 'mode.label');
    has(await L.adminApi.attendanceAudit({}), 'audit', 'pagination.total');
    has(await L.adminApi.auditLog({}), 'audit', 'pagination.total');
    has(await L.adminApi.auditLog({ entityType: 'holiday' }), 'audit');
  });

  test('admin writes: class, student, teacher, holiday round trips', async () => {
    await loginAs('admin');
    const c = (await L.adminApi.createClass({ standard: '9', division: 'X', room: 'R9' })).class;
    has(c, 'class_id', 'academic_year');
    assert.equal((await L.adminApi.updateClass(c.class_id, { standard: '9', division: 'X', room: 'R10', status: 'ACTIVE', assignedTeacherId: null })).class.room, 'R10');
    const s = (await L.adminApi.createStudent({ name: 'Contract Kid', classId: c.class_id, parentName: 'P', parentWhatsappNumber: '9876500000' })).student;
    assert.equal(s.parent_whatsapp_number, '+919876500000');
    assert.equal((await L.adminApi.updateStudent(s.student_id, { name: 'Contract Kid 2', classId: c.class_id })).student.name, 'Contract Kid 2');
    assert.equal((await L.adminApi.setStudentActive(s.student_id, false)).student.status, 'INACTIVE');
    assert.equal((await L.adminApi.setStudentActive(s.student_id, true)).student.status, 'ACTIVE');
    await assert.rejects(L.adminApi.deleteClass(c.class_id), (e) => L.getErrorCode(e) === 'CLASS_IN_USE');
    await L.adminApi.setStudentActive(s.student_id, false);

    const t = (await L.adminApi.createTeacher({ username: 'contract.t', password: 'Temp#2026', name: 'Contract Teacher', mobileNumber: '9811111111', classIds: [c.class_id] })).teacher;
    has(t, 'teacher_id', 'username', 'classes');
    assert.equal((await L.adminApi.updateTeacher(t.teacher_id, { name: 'Contract Teacher 2', mobileNumber: null })).teacher.name, 'Contract Teacher 2');
    await L.adminApi.resetTeacherPassword(t.teacher_id, 'Reset#2026');
    assert.equal((await L.adminApi.setTeacherActive(t.teacher_id, false)).teacher.status, 'INACTIVE');
    assert.equal((await L.adminApi.setTeacherActive(t.teacher_id, true)).teacher.status, 'ACTIVE');

    const h = await L.adminApi.createHoliday({ date: '2027-03-01', name: 'Contract Holiday' });
    has(h, 'holiday.holiday_id', 'warnings');
    assert.equal((await L.adminApi.updateHoliday(h.holiday.holiday_id, { date: '2027-03-02', name: 'Contract Holiday 2' })).holiday.holiday_name, 'Contract Holiday 2');
    await L.adminApi.deleteHoliday(h.holiday.holiday_id);

    const empty = (await L.adminApi.createClass({ standard: '9', division: 'Y' })).class;
    await L.adminApi.deleteClass(empty.class_id);
    await assert.rejects(L.adminApi.classDetail(empty.class_id), (e) => L.getStatus(e) === 404);
    // field-level validation errors reach the form layer
    await assert.rejects(L.adminApi.createStudent({ name: 'A', classId: c.class_id }), (e) => L.getStatus(e) === 400 && Object.keys(L.getFieldErrors(e)).length > 0);
  });

  test('teacher round trip and admin correction, notification retry', async () => {
    const tr = await loginAs('teacher1');
    has(tr, 'user.role');
    has(await L.teacherApi.dashboard(), 'date', 'today', 'teacher.name', 'isHoliday', 'classes[].class_id', 'classes[].status', 'classes[].completed', 'classes[].total', 'stats.assigned_classes', 'stats.pending', 'stats.completed', 'upcomingHolidays');
    const view = await L.teacherApi.classView(id.class1A);
    has(view, 'date', 'today', 'class.standard', 'students[].student_id', 'students[].roll_number', 'students[].status', 'canSubmit', 'cannotSubmitReason', 'submitted', 'session', 'holiday');
    assert.equal(view.canSubmit, true);
    const attendance = view.students.map((s, i) => ({ studentId: s.student_id, status: i === 0 ? 'ABSENT' : 'PRESENT' }));
    const r = await L.teacherApi.submit(id.class1A, view.date, attendance);
    has(r, 'present', 'absent', 'notifications.queued', 'notifications.sent', 'notifications.failed', 'notifications.mode');
    assert.equal(r.notifications.mode, 'SIMULATED');
    await assert.rejects(L.teacherApi.submit(id.class1A, view.date, attendance), (e) => L.getErrorCode(e) === 'ALREADY_SUBMITTED');
    has(await L.teacherApi.history(id.class1A, {}), 'history[].attendance_date', 'history[].present', 'pagination.total');
    await assert.rejects(L.teacherApi.classView(id.class1B), (e) => L.getStatus(e) === 403);

    await loginAs('admin');
    const first = view.students[0].student_id;
    const fix = await L.adminApi.saveAttendance(id.class1A, { date: view.date, reason: 'Contract test', attendance: attendance.map((a) => ({ ...a, status: 'PRESENT' })) });
    has(fix, 'overridden', 'unchanged', 'present', 'absent', 'notifications.cancelled', 'notifications.alreadySentCannotRecall', 'notifications.mode');
    assert.equal(fix.overridden, 1);
    const audit = await L.adminApi.attendanceAudit({ studentId: first });
    has(audit, 'audit[].reason', 'audit[].old_status', 'audit[].new_status', 'audit[].changed_by', 'audit[].student_name', 'audit[].standard');
    // a FAILED notification can be retried through the same layer
    stack.provider.failNext = 1;
    const second = view.students[1].student_id; // first student's alert was already SENT (cannot be recalled), so use a fresh one
    await L.adminApi.saveAttendance(id.class1A, { date: view.date, reason: 'Absent again', attendance: attendance.map((a) => ({ ...a, status: a.studentId === second ? 'ABSENT' : 'PRESENT' })) });
    const failed = (await L.adminApi.notifications({ status: 'FAILED', studentId: second })).notifications;
    assert.ok(failed.length >= 1);
    const retry = await L.adminApi.retryNotification(failed[0].notification_id);
    has(retry, 'outcome', 'notification.status', 'mode');
    assert.equal(retry.outcome, 'sent');
  });

  test('password flows', async () => {
    await loginAs('admin');
    await L.adminApi.createTeacher({ username: 'pw.teacher', password: 'Temp#2026', name: 'Pw Teacher' });
    const r = await loginAs('pw.teacher', 'Temp#2026');
    assert.equal(r.user.mustChangePassword, true);
    await assert.rejects(L.teacherApi.dashboard(), (e) => L.getErrorCode(e) === 'PASSWORD_CHANGE_REQUIRED');
    await assert.rejects(L.authApi.changePassword('Temp#2026', 'short'), (e) => L.getErrorCode(e) === 'WEAK_PASSWORD');
    await L.authApi.changePassword('Temp#2026', 'Better#2026');
    const again = await loginAs('pw.teacher', 'Better#2026');
    assert.equal(again.user.mustChangePassword, false);
    has(await L.teacherApi.dashboard(), 'classes');
  });

  test('error messages are human readable and the 401/429 contract holds', async () => {
    ls = {};
    await assert.rejects(L.adminApi.dashboard(), (e) => L.getStatus(e) === 401);
    let blocked;
    for (let i = 0; i < 12 && !blocked; i++) {
      try { await L.authApi.login('rate.limit.user', `wrong-${i}`); } catch (e) { if (L.getStatus(e) === 429) blocked = e; }
    }
    assert.ok(blocked, 'login limiter answers 429');
    assert.equal(typeof L.retryAfterSeconds(blocked), 'number');
    assert.match(L.getErrorMessage(blocked), /Too many/i);
  });
});
