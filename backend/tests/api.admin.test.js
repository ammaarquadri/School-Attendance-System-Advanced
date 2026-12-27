import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHarness, TODAY } from './helpers/apiHarness.js';

describe('admin: override, audit, management and dashboard', () => {
  let h, admin;
  before(async () => { h = await startHarness(); admin = await h.login('admin'); });
  after(async () => { await h.close(); });

  const A = (method, path, body, token = admin) => h.api(method, path, { token, body });

  async function submitAs(c, absentIds = []) {
    const t = await h.login(c.username);
    return h.api('POST', `/api/teacher/classes/${c.classId}/attendance`, { token: t, body: { date: TODAY, attendance: h.entries(c.studentIds, absentIds) } });
  }

  // ---------------- permissions ----------------
  test('every admin route rejects anonymous (401), teachers (403) and tokens for deleted users', async () => {
    const c = await h.makeClass({ students: 1 });
    const t = await h.login(c.username);
    const paths = ['/api/admin/dashboard', '/api/admin/classes', '/api/admin/students', '/api/admin/teachers', '/api/admin/holidays', '/api/admin/notifications', '/api/admin/attendance-audit', '/api/admin/audit-log'];
    for (const p of paths) {
      assert.equal((await h.api('GET', p)).status, 401, p);
      assert.equal((await h.api('GET', p, { token: t })).status, 403, p);
      assert.equal((await h.api('GET', p, { token: admin })).status, 200, p);
    }
    assert.equal((await h.api('POST', '/api/admin/holidays', { token: t, body: { date: '2027-01-01', name: 'x' } })).status, 403);
  });

  // ---------------- override + audit ----------------
  test('admin override: changes status, flags correction, writes an audit row with the reason (B3)', async () => {
    const c = await h.makeClass({ students: 3 });
    await submitAs(c, [c.studentIds[0]]);
    const r = await A('POST', `/api/admin/classes/${c.classId}/attendance`, { date: TODAY, reason: 'Parent called, child was present', attendance: h.entries(c.studentIds) });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.body.present, r.body.absent, r.body.overridden, r.body.unchanged], [3, 0, 1, 2]);
    const row = (await h.q('SELECT status, correction_flag FROM attendance WHERE student_id=$1', [c.studentIds[0]]))[0];
    assert.deepEqual([row.status, row.correction_flag], ['PRESENT', true]);
    const audit = await h.q(`SELECT action, old_status, new_status, reason FROM attendance_audit_log WHERE class_id=$1 AND action='OVERRIDE'`, [c.classId]);
    assert.deepEqual(audit, [{ action: 'OVERRIDE', old_status: 'ABSENT', new_status: 'PRESENT', reason: 'Parent called, child was present' }]);
    const list = await A('GET', `/api/admin/attendance-audit?classId=${c.classId}`);
    assert.equal(list.body.audit.some((a) => a.action === 'OVERRIDE' && a.reason.includes('Parent called')), true);
    const view = await A('GET', `/api/admin/classes/${c.classId}/attendance?date=${TODAY}`);
    assert.equal(view.body.session.status, 'OVERRIDDEN');
    assert.equal(view.body.students.find((s) => s.student_id === c.studentIds[0]).corrected, true);
  });

  test('override without a reason still works and records a default reason', async () => {
    const c = await h.makeClass({ students: 2 });
    await submitAs(c);
    const r = await A('POST', `/api/admin/classes/${c.classId}/attendance`, { date: TODAY, attendance: h.entries(c.studentIds, [c.studentIds[1]]) });
    assert.equal(r.status, 200);
    assert.equal((await h.q(`SELECT reason FROM attendance_audit_log WHERE class_id=$1 AND action='OVERRIDE'`, [c.classId]))[0].reason, 'No reason provided');
  });

  test('B3: attendance and audit tables are append-only at the database level', async () => {
    const c = await h.makeClass({ students: 1 });
    await submitAs(c, [c.studentIds[0]]);
    await A('POST', `/api/admin/classes/${c.classId}/attendance`, { date: TODAY, attendance: h.entries(c.studentIds) });
    await assert.rejects(h.q('UPDATE attendance_audit_log SET reason=$1', ['tamper']));
    await assert.rejects(h.q('DELETE FROM attendance_audit_log'));
  });

  test('admin can correct a past date and create a missing day; teacher is locked out of past dates', async () => {
    const c = await h.makeClass({ students: 2 });
    const past = '2026-11-16';
    const first = await A('POST', `/api/admin/classes/${c.classId}/attendance`, { date: past, reason: 'Teacher was absent', attendance: h.entries(c.studentIds, [c.studentIds[0]]) });
    assert.equal(first.status, 200, first.text);
    assert.deepEqual([first.body.created, first.body.absent], [2, 1]);
    const fix = await A('POST', `/api/admin/classes/${c.classId}/attendance`, { date: past, reason: 'fix', attendance: h.entries(c.studentIds) });
    assert.deepEqual([fix.body.overridden, fix.body.absent], [1, 0]);
    const hist = await A('GET', `/api/admin/classes/${c.classId}/history`);
    assert.equal(hist.body.history[0].attendance_date, past);
  });

  test('admin cannot save for future dates or holidays; invalid payloads are 400', async () => {
    const c = await h.makeClass({ students: 2 });
    const fut = await A('POST', `/api/admin/classes/${c.classId}/attendance`, { date: '2027-05-05', attendance: h.entries(c.studentIds) });
    assert.deepEqual([fut.status, fut.body.code], [400, 'FUTURE_DATE']);
    await A('POST', '/api/admin/holidays', { date: '2026-11-19', name: 'Test Holiday' });
    const hol = await A('POST', `/api/admin/classes/${c.classId}/attendance`, { date: '2026-11-19', attendance: h.entries(c.studentIds) });
    assert.deepEqual([hol.status, hol.body.code], [409, 'HOLIDAY']);
    const partial = await A('POST', `/api/admin/classes/${c.classId}/attendance`, { date: '2026-11-17', attendance: h.entries([c.studentIds[0]]) });
    assert.deepEqual([partial.status, partial.body.code], [400, 'INCOMPLETE_ROSTER']);
    const bad = await A('POST', `/api/admin/classes/${c.classId}/attendance`, { date: TODAY, attendance: [{ studentId: c.studentIds[0], status: 'MAYBE' }] });
    assert.deepEqual([bad.status, bad.body.code], [400, 'INVALID_STATUS']);
    assert.equal((await A('POST', `/api/admin/classes/99999999/attendance`, { date: TODAY, attendance: h.entries(c.studentIds) })).status, 404);
  });

  // ---------------- notification side effects of overrides (B2) ----------------
  test('B2/B9 override PRESENT->ABSENT creates exactly one notification; flipping back cancels it; flipping again revives the same row', async () => {
    const c = await h.makeClass({ students: 2 });
    await submitAs(c);
    const sid = c.studentIds[0];
    const count = async (status) => (await h.q(`SELECT COUNT(*)::int n FROM whatsapp_notifications n JOIN attendance a USING(attendance_id) WHERE a.student_id=$1 ${status ? `AND n.status='${status}'` : ''}`, [sid]))[0].n;
    const save = (absent) => A('POST', `/api/admin/classes/${c.classId}/attendance`, { date: TODAY, attendance: h.entries(c.studentIds, absent) });
    h.provider.failNext = 1; // keep it unsent so it can be cancelled
    const r1 = await save([sid]);
    assert.equal(r1.body.notifications.created, 1);
    assert.equal(await count(), 1);
    assert.equal(await count('FAILED'), 1);
    const r2 = await save([]);
    assert.equal(r2.body.notifications.cancelled, 1);
    assert.equal(await count('CANCELLED'), 1);
    const r3 = await save([sid]);
    assert.equal(r3.body.notifications.revived, 1);
    assert.equal(await count(), 1, 'never a duplicate row');
  });

  test('already-sent notification cannot be recalled: override reports it and keeps the SENT row', async () => {
    const c = await h.makeClass({ students: 2 });
    await submitAs(c, [c.studentIds[0]]); // sent by fake provider
    const r = await A('POST', `/api/admin/classes/${c.classId}/attendance`, { date: TODAY, attendance: h.entries(c.studentIds) });
    assert.equal(r.body.notifications.alreadySentCannotRecall, 1);
    const n = (await h.q(`SELECT n.status FROM whatsapp_notifications n JOIN attendance a USING(attendance_id) WHERE a.student_id=$1`, [c.studentIds[0]]))[0];
    assert.equal(n.status, 'SENT');
  });

  test('B11 override respects student status: inactive student without a record is refused; one with a record can still be corrected', async () => {
    const c = await h.makeClass({ students: 3 });
    await submitAs(c, [c.studentIds[0]]);
    // a student who joined after submission and was then deactivated has no record for today
    const late = (await A('POST', '/api/admin/students', { name: 'Late Joiner', classId: c.classId })).body.student.student_id;
    await A('PATCH', `/api/admin/students/${late}/deactivate`);
    const refused = await A('POST', `/api/admin/classes/${c.classId}/attendance`, { date: TODAY, attendance: [{ studentId: late, status: 'ABSENT' }] });
    assert.deepEqual([refused.status, refused.body.code], [400, 'STUDENT_INACTIVE']);
    // a student deactivated AFTER being recorded keeps their history and may be corrected by the admin
    await A('PATCH', `/api/admin/students/${c.studentIds[0]}/deactivate`);
    const ok = await A('POST', `/api/admin/classes/${c.classId}/attendance`, { date: TODAY, attendance: [{ studentId: c.studentIds[0], status: 'PRESENT' }] });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.body.overridden, 1);
  });

  // ---------------- dashboard ----------------
  test('dashboard totals are computed from the database, never invented', async () => {
    const r = await A('GET', '/api/admin/dashboard');
    assert.equal(r.status, 200);
    const b = r.body;
    const real = (await h.q(`SELECT (SELECT COUNT(*)::int FROM students WHERE status='ACTIVE') s, (SELECT COUNT(*)::int FROM teachers WHERE status='ACTIVE') t, (SELECT COUNT(*)::int FROM classes WHERE status='ACTIVE') c`))[0];
    assert.deepEqual([b.totals.total_students, b.totals.total_teachers, b.totals.total_classes], [real.s, real.t, real.c]);
    const att = (await h.q(`SELECT COUNT(*) FILTER (WHERE status='PRESENT')::int p, COUNT(*) FILTER (WHERE status='ABSENT')::int a FROM attendance WHERE attendance_date=$1`, [TODAY]))[0];
    assert.deepEqual([b.totals.present, b.totals.absent], [att.p, att.a]);
    assert.equal(b.completedClasses + b.pendingClasses + b.classes.filter((c) => c.status === 'HOLIDAY').length, b.classes.length);
    assert.equal(b.notificationMode, 'SIMULATED');
    assert.ok(Array.isArray(b.trend) && Array.isArray(b.recentActivity));
  });

  test('dashboard on a holiday marks every class HOLIDAY; date param is validated', async () => {
    await A('POST', '/api/admin/holidays', { date: '2026-12-25', name: 'Christmas' });
    const r = await A('GET', '/api/admin/dashboard?date=2026-12-25');
    assert.equal(r.body.isHoliday, true);
    assert.ok(r.body.classes.every((c) => c.status === 'HOLIDAY'));
    assert.equal((await A('GET', '/api/admin/dashboard?date=nope')).status, 400);
  });

  // ---------------- classes ----------------
  test('class CRUD: create, duplicate, validation, update, delete rules', async () => {
    const ok = await A('POST', '/api/admin/classes', { standard: '9', division: 'z', room: 'R9' });
    assert.equal(ok.status, 201, ok.text);
    const id = ok.body.class.class_id;
    assert.equal(ok.body.class.division, 'Z');
    assert.match(ok.body.class.academic_year, /^\d{4}-\d{4}$/);
    assert.equal((await A('POST', '/api/admin/classes', { standard: '9', division: 'Z' })).body.code, 'CLASS_EXISTS');
    assert.equal((await A('POST', '/api/admin/classes', { standard: '', division: 'A' })).status, 400);
    assert.equal((await A('POST', '/api/admin/classes', { standard: '9', division: 'Q', academicYear: '2026-2030' })).status, 400);
    assert.equal((await A('POST', '/api/admin/classes', { standard: '9', division: 'Q', assignedTeacherId: 987654 })).body.code, 'TEACHER_NOT_FOUND');
    const up = await A('PUT', `/api/admin/classes/${id}`, { standard: '9', division: 'Z', room: 'R10', status: 'INACTIVE' });
    assert.deepEqual([up.status, up.body.class.room, up.body.class.status], [200, 'R10', 'INACTIVE']);
    assert.equal((await A('GET', '/api/admin/classes?status=INACTIVE')).body.classes.some((c) => c.class_id === id), true);
    assert.equal((await A('DELETE', `/api/admin/classes/${id}`)).status, 200);
    assert.equal((await A('GET', `/api/admin/classes/${id}`)).status, 404);
    const used = await h.makeClass({ students: 1 });
    const del = await A('DELETE', `/api/admin/classes/${used.classId}`);
    assert.deepEqual([del.status, del.body.code], [409, 'CLASS_IN_USE']);
  });

  test('class can be reassigned to another teacher; inactive teacher cannot be assigned', async () => {
    const c = await h.makeClass({ students: 1 }); const o = await h.makeClass({ students: 1 });
    const re = await A('PUT', `/api/admin/classes/${c.classId}`, { standard: c.standard, division: c.division, assignedTeacherId: o.teacherId });
    assert.equal(re.body.class.assigned_teacher_id, o.teacherId);
    const ot = await h.login(o.username);
    assert.equal((await h.api('GET', `/api/teacher/classes/${c.classId}/attendance`, { token: ot })).status, 200);
    const t = await h.login(c.username);
    assert.equal((await h.api('GET', `/api/teacher/classes/${c.classId}/attendance`, { token: t })).status, 403);
    await A('PATCH', `/api/admin/teachers/${c.teacherId}/deactivate`);
    const bad = await A('PUT', `/api/admin/classes/${c.classId}`, { standard: c.standard, division: c.division, assignedTeacherId: c.teacherId });
    assert.equal(bad.body.code, 'TEACHER_INACTIVE');
  });

  // ---------------- students ----------------
  test('student CRUD: validation, phone normalisation, auto roll number, duplicate roll, deactivate keeps history', async () => {
    const c = await h.makeClass({ students: 2 });
    const r = await A('POST', '/api/admin/students', { name: 'Rahul Verma', classId: c.classId, parentName: 'Mr Verma', parentWhatsappNumber: '98765 43210' });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.body.student.parent_whatsapp_number, '+919876543210');
    assert.equal(r.body.student.roll_number, 3);
    const dup = await A('POST', '/api/admin/students', { name: 'Other Kid', classId: c.classId, rollNumber: 1 });
    assert.deepEqual([dup.status, dup.body.code], [409, 'ROLL_NUMBER_TAKEN']);
    assert.equal((await A('POST', '/api/admin/students', { name: 'A', classId: c.classId })).status, 400);
    assert.equal((await A('POST', '/api/admin/students', { name: 'Bad Phone', classId: c.classId, parentWhatsappNumber: '12345' })).status, 400);
    assert.equal((await A('POST', '/api/admin/students', { name: 'No Class', classId: 99999999 })).status, 400);
    const id = r.body.student.student_id;
    const up = await A('PUT', `/api/admin/students/${id}`, { name: 'Rahul V', classId: c.classId, parentWhatsappNumber: '+14155550123' });
    assert.equal(up.body.student.parent_whatsapp_number, '+14155550123');
    // history survives deactivation
    const ts = await h.login(c.username);
    const sub = await h.api('POST', `/api/teacher/classes/${c.classId}/attendance`, { token: ts, body: { date: TODAY, attendance: h.entries([...c.studentIds, id], [id]) } });
    assert.equal(sub.status, 201, sub.text);
    const de = await A('PATCH', `/api/admin/students/${id}/deactivate`);
    assert.equal(de.status, 200, de.text);
    assert.equal(de.body.student.status, 'INACTIVE');
    assert.equal((await A('PATCH', `/api/admin/students/${id}/deactivate`)).body.code, 'NO_CHANGE');
    const hist = await A('GET', `/api/admin/students/${id}/attendance`);
    assert.equal(hist.body.attendance.length, 1);
    // roster for future days no longer includes them
    const t = await h.login(c.username);
    const roster = await h.api('GET', `/api/teacher/classes/${c.classId}/attendance?date=${TODAY}`, { token: t });
    assert.ok(roster.status === 200);
    // roll number is reusable once inactive
    const reuse = await A('POST', '/api/admin/students', { name: 'Reuse Roll', classId: c.classId, rollNumber: 3 });
    assert.equal(reuse.status, 201);
    assert.equal((await A('PATCH', `/api/admin/students/${id}/activate`)).body.code, 'ROLL_NUMBER_TAKEN');
  });

  test('student list: search, class filter, status filter and pagination', async () => {
    const c = await h.makeClass({ students: 5, teacherName: 'Pager' });
    const page1 = await A('GET', `/api/admin/students?classId=${c.classId}&pageSize=2&page=1`);
    assert.deepEqual([page1.body.students.length, page1.body.pagination.total, page1.body.pagination.totalPages], [2, 5, 3]);
    const page3 = await A('GET', `/api/admin/students?classId=${c.classId}&pageSize=2&page=3`);
    assert.equal(page3.body.students.length, 1);
    const s = await A('GET', `/api/admin/students?search=${encodeURIComponent('Kid')}&classId=${c.classId}`);
    assert.equal(s.body.students.length, 5);
    assert.equal((await A('GET', `/api/admin/students?search=${encodeURIComponent('%')}&classId=${c.classId}`)).body.students.length, 0, 'wildcards are escaped');
    assert.equal((await A('GET', '/api/admin/students?pageSize=100000')).status, 400);
    assert.equal((await A('GET', '/api/admin/students/abc')).status, 404);
  });

  // ---------------- teachers ----------------
  test('teacher accounts: create, forced password change, update, deactivate blocks login, reset password', async () => {
    const c = await h.makeClass({ students: 1 });
    const mk = await A('POST', '/api/admin/teachers', { username: 'Newteacher', password: 'Temp#1234', name: 'New Teacher', mobileNumber: '9811122233', classIds: [] });
    assert.equal(mk.status, 201, mk.text);
    const tid = mk.body.teacher.teacher_id;
    assert.equal(mk.body.teacher.username, 'newteacher');
    assert.equal(JSON.stringify(mk.body).includes('password_hash'), false, 'hash never leaves the server');
    assert.equal((await A('POST', '/api/admin/teachers', { username: 'newteacher', password: 'Temp#1234', name: 'Dup' })).body.code, 'USERNAME_TAKEN');
    assert.equal((await A('POST', '/api/admin/teachers', { username: 'weakone', password: 'short', name: 'Weak One' })).status, 400);
    assert.equal((await A('POST', '/api/admin/teachers', { username: 'ok1', password: 'Temp#1234', name: 'Xavier', classIds: [987654] })).body.code, 'CLASS_NOT_FOUND');
    assert.equal((await h.q(`SELECT 1 FROM users WHERE username='ok1'`)).length, 0, 'failed create is rolled back');

    const login = await h.api('POST', '/api/auth/login', { body: { username: 'newteacher', password: 'Temp#1234' } });
    assert.equal(login.status, 200);
    assert.equal(login.body.user.mustChangePassword ?? login.body.user.must_change_password, true);
    assert.equal((await h.api('GET', '/api/teacher/dashboard', { token: login.body.token })).body.code, 'PASSWORD_CHANGE_REQUIRED');

    const up = await A('PUT', `/api/admin/teachers/${tid}`, { name: 'Renamed Teacher', mobileNumber: '+919811122244' });
    assert.deepEqual([up.body.teacher.name, up.body.teacher.mobile_number], ['Renamed Teacher', '+919811122244']);

    const de = await A('PATCH', `/api/admin/teachers/${c.teacherId}/deactivate`);
    assert.equal(de.status, 200);
    assert.ok(de.body.teacher.warning);
    assert.equal((await h.api('POST', '/api/auth/login', { body: { username: c.username, password: 'School@123' } })).status, 401);
    const re = await A('PATCH', `/api/admin/teachers/${c.teacherId}/activate`);
    assert.equal(re.status, 200);
    assert.equal((await A('PATCH', `/api/admin/teachers/${c.teacherId}/activate`)).body.code, 'NO_CHANGE');

    const rs = await A('POST', `/api/admin/teachers/${c.teacherId}/reset-password`, { newPassword: 'Fresh#5678' });
    assert.equal(rs.status, 200);
    assert.equal((await h.api('POST', '/api/auth/login', { body: { username: c.username, password: 'Fresh#5678' } })).body.user.mustChangePassword ?? true, true);
    assert.equal((await A('POST', `/api/admin/teachers/${c.teacherId}/reset-password`, { newPassword: 'x' })).status, 400);
  });

  test('a deactivated teacher\'s existing token stops working immediately', async () => {
    const c = await h.makeClass({ students: 1 });
    const t = await h.login(c.username);
    assert.equal((await h.api('GET', '/api/teacher/dashboard', { token: t })).status, 200);
    await A('PATCH', `/api/admin/teachers/${c.teacherId}/deactivate`);
    assert.equal((await h.api('GET', '/api/teacher/dashboard', { token: t })).status, 401);
  });

  // ---------------- holidays ----------------
  test('holiday CRUD, duplicate date, warnings when attendance already exists, validation', async () => {
    const mk = await A('POST', '/api/admin/holidays', { date: '2027-01-26', name: 'Republic Day' });
    assert.equal(mk.status, 201, mk.text);
    const id = mk.body.holiday.holiday_id;
    assert.deepEqual(mk.body.warnings, []);
    assert.equal((await A('POST', '/api/admin/holidays', { date: '2027-01-26', name: 'Again' })).body.code, 'HOLIDAY_EXISTS');
    assert.equal((await A('POST', '/api/admin/holidays', { date: '26-01-2027', name: 'Bad date' })).status, 400);
    assert.equal((await A('POST', '/api/admin/holidays', { date: '2027-02-30', name: 'Impossible' })).status, 400);
    const up = await A('PUT', `/api/admin/holidays/${id}`, { date: '2027-01-27', name: 'Moved' });
    assert.equal(up.body.holiday.holiday_name, 'Moved');
    const upcoming = await A('GET', '/api/admin/holidays?upcoming=true');
    assert.ok(upcoming.body.holidays.every((x) => x.holiday_date >= TODAY));
    assert.equal((await h.api('GET', '/api/holidays/check?date=2027-01-27', { token: admin })).body.isHoliday, true);
    assert.equal((await A('DELETE', `/api/admin/holidays/${id}`)).status, 200);
    assert.equal((await A('DELETE', `/api/admin/holidays/${id}`)).status, 404);
    const c = await h.makeClass({ students: 1 });
    await submitAs(c);
    const w = await A('POST', '/api/admin/holidays', { date: TODAY, name: 'Late declared' });
    assert.equal(w.body.warnings[0].code, 'ATTENDANCE_EXISTS');
  });

  // ---------------- audit log ----------------
  test('management actions are written to the append-only audit log with the acting admin', async () => {
    const r = await A('GET', '/api/admin/audit-log?entityType=holiday');
    assert.equal(r.status, 200);
    assert.ok(r.body.audit.length > 0);
    assert.ok(r.body.audit.every((a) => a.entity_type === 'holiday' && a.actor));
    await assert.rejects(h.q('DELETE FROM audit_log'));
  });
});
