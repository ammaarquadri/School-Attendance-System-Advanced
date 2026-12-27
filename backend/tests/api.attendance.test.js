import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHarness, TODAY } from './helpers/apiHarness.js';

describe('teacher attendance workflow and business rules', () => {
  let h, admin;
  before(async () => { h = await startHarness(); admin = await h.login('admin'); });
  after(async () => { await h.close(); });
  beforeEachReset();
  function beforeEachReset() { /* clock is reset inside tests that change it */ }

  const submit = (token, classId, body) => h.api('POST', `/api/teacher/classes/${classId}/attendance`, { token, body });

  test('teacher dashboard: name, date, assigned classes with pending/completed and statistics', async () => {
    const t = await h.login('teacher1');
    const r = await h.api('GET', '/api/teacher/dashboard', { token: t });
    assert.equal(r.status, 200);
    assert.equal(r.body.teacher.name, 'Ayesha Khan');
    assert.equal(r.body.date, TODAY);
    assert.equal(r.body.classes.length, 1);
    assert.deepEqual([r.body.classes[0].standard, r.body.classes[0].division, r.body.classes[0].status, r.body.classes[0].total], ['1', 'A', 'PENDING', 5]);
    assert.deepEqual([r.body.stats.assigned_classes, r.body.stats.pending, r.body.stats.completed], [1, 1, 0]);
    assert.ok(r.body.upcomingHolidays.length >= 1);
  });

  test('legacy GET /teacher/classes keeps its shape (class_id, standard, division, total_students, completed)', async () => {
    const t = await h.login('teacher1');
    const c = (await h.api('GET', '/api/teacher/classes', { token: t })).body.classes[0];
    assert.deepEqual(['class_id', 'standard', 'division', 'total_students', 'completed'].map((k) => k in c), [true, true, true, true, true]);
    assert.deepEqual([c.total_students, c.completed], [5, false]);
  });

  test('roster: every active student is PRESENT by default; inactive students are not listed', async () => {
    const c = await h.makeClass({ students: 3 });
    await h.q(`UPDATE students SET status='INACTIVE' WHERE student_id=$1`, [c.studentIds[2]]);
    const r = await h.api('GET', `/api/teacher/classes/${c.classId}/attendance`, { token: await h.login(c.username) });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.students.map((s) => s.status), ['PRESENT', 'PRESENT']);
    assert.deepEqual([r.body.canSubmit, r.body.submitted, r.body.holiday], [true, false, null]);
  });

  test('QA-05 teachers cannot read or submit classes assigned to someone else, or classes that do not exist', async () => {
    const mine = await h.makeClass(); const other = await h.makeClass();
    const t = await h.login(mine.username);
    for (const id of [other.classId, 999999]) {
      const g = await h.api('GET', `/api/teacher/classes/${id}/attendance`, { token: t });
      assert.deepEqual([g.status, g.body.code], [403, 'CLASS_NOT_ASSIGNED']);
      const p = await submit(t, id, { date: TODAY, attendance: h.entries(other.studentIds) });
      assert.deepEqual([p.status, p.body.code], [403, 'CLASS_NOT_ASSIGNED']);
    }
    assert.equal((await h.q('SELECT COUNT(*)::int n FROM attendance WHERE class_id=$1', [other.classId]))[0].n, 0);
  });

  test('QA-06/07 submission saves records, creates simulated notifications, and the admin dashboard reflects it', async () => {
    const before = (await h.api('GET', '/api/admin/dashboard', { token: admin })).body;
    const c = await h.makeClass({ students: 5 });
    const r = await submit(await h.login(c.username), c.classId, { date: TODAY, attendance: h.entries(c.studentIds, [c.studentIds[1], c.studentIds[3]]) });
    assert.equal(r.status, 201);
    assert.deepEqual([r.body.present, r.body.absent, r.body.notifications.created, r.body.notifications.queued, r.body.notifications.mode], [3, 2, 2, 2, 'SIMULATED']);
    assert.equal(r.body.notifications.sent, 2);
    assert.equal(h.provider.calls.filter((x) => x.context.classLabel === `${c.standard}-${c.division}`).length, 2);

    const after = (await h.api('GET', '/api/admin/dashboard', { token: admin })).body;
    assert.equal(after.totals.present - before.totals.present, 3);
    assert.equal(after.totals.absent - before.totals.absent, 2);
    assert.equal(after.completedClasses - before.completedClasses, 1);
    assert.equal(after.pendingClasses - before.pendingClasses, 0);
    const row = after.classes.find((x) => x.class_id === c.classId);
    assert.deepEqual([row.status, row.present, row.absent, row.total], ['COMPLETED', 3, 2, 5]);
    assert.ok(after.recentActivity.some((a) => a.type === 'SUBMISSION' && a.standard === c.standard));
    // the teacher view now shows it as submitted and not re-submittable
    const view = (await h.api('GET', `/api/teacher/classes/${c.classId}/attendance`, { token: await h.login(c.username) })).body;
    assert.deepEqual([view.submitted, view.canSubmit, view.cannotSubmitReason], [true, false, 'ALREADY_SUBMITTED']);
    assert.deepEqual(view.students.map((s) => s.status), ['PRESENT', 'ABSENT', 'PRESENT', 'ABSENT', 'PRESENT']);
  });

  test('notification content: parent number, message template with school name, linked to the attendance row, simulated provider', async () => {
    const c = await h.makeClass({ students: 2 });
    await submit(await h.login(c.username), c.classId, { date: TODAY, attendance: h.entries(c.studentIds, [c.studentIds[0]]) });
    const n = (await h.q(`SELECT n.*, a.student_id, a.attendance_date, a.status att, s.name, s.parent_whatsapp_number FROM whatsapp_notifications n JOIN attendance a USING(attendance_id) JOIN students s USING(student_id) WHERE a.class_id=$1`, [c.classId]))[0];
    assert.equal(n.att, 'ABSENT');
    assert.equal(n.parent_number, n.parent_whatsapp_number);
    assert.equal(n.message, `Dear Parent, your child ${n.name}, Class ${c.standard}-${c.division}, has been marked absent on 21 Nov 2026. Please contact the school if required. Regards, Test School.`);
    assert.deepEqual([n.status, n.provider, n.attempts], ['SENT', 'simulated', 1]);
    assert.equal(n.dedup_key, `absence:${n.student_id}:${TODAY}`);
  });

  test('B1 partial roster is rejected and nothing is saved', async () => {
    const c = await h.makeClass({ students: 4 });
    const r = await submit(await h.login(c.username), c.classId, { date: TODAY, attendance: h.entries(c.studentIds.slice(0, 1), c.studentIds.slice(0, 1)) });
    assert.deepEqual([r.status, r.body.code], [400, 'INCOMPLETE_ROSTER']);
    assert.deepEqual(r.body.details.missingStudentIds.sort(), c.studentIds.slice(1).sort());
    assert.equal((await h.q('SELECT COUNT(*)::int n FROM attendance_sessions WHERE class_id=$1', [c.classId]))[0].n, 0, 'no session');
    assert.equal((await h.q('SELECT COUNT(*)::int n FROM attendance WHERE class_id=$1', [c.classId]))[0].n, 0, 'no attendance');
    assert.equal((await h.q('SELECT COUNT(*)::int n FROM whatsapp_notifications n JOIN attendance a USING(attendance_id) WHERE a.class_id=$1', [c.classId]))[0].n, 0, 'no notification');
  });

  test('B6 invalid payloads -> 400 with a specific code, never 500', async () => {
    const c = await h.makeClass({ students: 2 }); const other = await h.makeClass({ students: 1 });
    const t = await h.login(c.username);
    const cases = [
      [{ date: 'banana', attendance: h.entries(c.studentIds) }, 'VALIDATION_ERROR'],
      [{ attendance: h.entries(c.studentIds) }, 'VALIDATION_ERROR'],
      [{ date: TODAY }, 'VALIDATION_ERROR'],
      [{ date: TODAY, attendance: [] }, 'VALIDATION_ERROR'],
      [{ date: TODAY, attendance: 'x' }, 'VALIDATION_ERROR'],
      [{ date: TODAY, attendance: [{ studentId: c.studentIds[0], status: 'LATE' }, { studentId: c.studentIds[1], status: 'PRESENT' }] }, 'INVALID_STATUS'],
      [{ date: TODAY, attendance: [{ studentId: 'abc', status: 'PRESENT' }] }, 'VALIDATION_ERROR'],
      [{ date: TODAY, attendance: [{ studentId: c.studentIds[0], status: 'ABSENT' }, { studentId: c.studentIds[0], status: 'PRESENT' }] }, 'DUPLICATE_STUDENT'],
      [{ date: TODAY, attendance: [...h.entries(c.studentIds), { studentId: other.studentIds[0], status: 'ABSENT' }] }, 'STUDENT_NOT_IN_CLASS'],
      [{ date: TODAY, attendance: [{ studentId: 99999999, status: 'PRESENT' }, ...h.entries(c.studentIds)] }, 'STUDENT_NOT_IN_CLASS'],
    ];
    for (const [body, code] of cases) {
      const r = await submit(t, c.classId, body);
      assert.deepEqual([r.status, r.body.code], [400, code], JSON.stringify(body).slice(0, 80));
    }
    assert.equal((await h.api('POST', `/api/teacher/classes/abc/attendance`, { token: t, body: {} })).status, 404);
    assert.equal((await h.q('SELECT COUNT(*)::int n FROM attendance WHERE class_id=$1', [c.classId]))[0].n, 0);
  });

  test('B4 future dates are rejected; teachers cannot back-date (admins correct past dates)', async () => {
    const c = await h.makeClass({ students: 2 });
    const t = await h.login(c.username);
    const fut = await submit(t, c.classId, { date: '2030-01-15', attendance: h.entries(c.studentIds) });
    assert.deepEqual([fut.status, fut.body.code], [400, 'FUTURE_DATE']);
    const tomorrow = await submit(t, c.classId, { date: '2026-11-22', attendance: h.entries(c.studentIds) });
    assert.equal(tomorrow.body.code, 'FUTURE_DATE');
    const past = await submit(t, c.classId, { date: '2026-11-20', attendance: h.entries(c.studentIds) });
    assert.deepEqual([past.status, past.body.code], [403, 'PAST_DATE_LOCKED']);
  });

  test('B10 "today" follows the school timezone, not UTC', async () => {
    const c = await h.makeClass({ students: 2 });
    const t = await h.login(c.username);
    h.setNow('2026-11-20T19:00:00Z'); // 00:30 on 21 Nov in India, still 20 Nov in UTC
    try {
      const view = (await h.api('GET', `/api/teacher/classes/${c.classId}/attendance`, { token: t })).body;
      assert.equal(view.date, '2026-11-21');
      const r = await submit(t, c.classId, { date: '2026-11-21', attendance: h.entries(c.studentIds) });
      assert.equal(r.status, 201, 'would be rejected as a future date if UTC were used');
    } finally { h.resetClock(); }
  });

  test('QA-09 holiday blocks attendance: backend rejects it, teacher sees a clear message, nothing is saved', async () => {
    const c = await h.makeClass({ students: 2 });
    const t = await h.login(c.username);
    const add = await h.api('POST', '/api/admin/holidays', { token: admin, body: { date: '2026-11-23', name: 'Test Closure' } });
    assert.equal(add.status, 201);
    h.setNow('2026-11-23T05:00:00Z');
    try {
      const view = (await h.api('GET', `/api/teacher/classes/${c.classId}/attendance`, { token: t })).body;
      assert.deepEqual([view.holiday?.holiday_name, view.canSubmit, view.cannotSubmitReason], ['Test Closure', false, 'HOLIDAY']);
      const dash = (await h.api('GET', '/api/teacher/dashboard', { token: t })).body;
      assert.deepEqual([dash.isHoliday, dash.classes[0].status], [true, 'HOLIDAY']);
      const r = await submit(t, c.classId, { date: '2026-11-23', attendance: h.entries(c.studentIds) });
      assert.deepEqual([r.status, r.body.code], [409, 'HOLIDAY']);
      assert.match(r.body.error, /holiday.*Test Closure/i);
      const adm = await h.api('POST', `/api/admin/classes/${c.classId}/attendance`, { token: admin, body: { date: '2026-11-23', attendance: h.entries(c.studentIds) } });
      assert.deepEqual([adm.status, adm.body.code], [409, 'HOLIDAY'], 'admins are blocked too');
      assert.equal((await h.q('SELECT COUNT(*)::int n FROM attendance WHERE class_id=$1', [c.classId]))[0].n, 0);
      const adminDash = (await h.api('GET', '/api/admin/dashboard', { token: admin })).body;
      assert.deepEqual([adminDash.isHoliday, adminDash.pendingClasses], [true, 0]);
    } finally { h.resetClock(); }
  });

  test('QA-08 duplicate submission is rejected (409) and creates nothing extra', async () => {
    const c = await h.makeClass({ students: 3 });
    const t = await h.login(c.username);
    const body = { date: TODAY, attendance: h.entries(c.studentIds, [c.studentIds[0]]) };
    assert.equal((await submit(t, c.classId, body)).status, 201);
    const again = await submit(t, c.classId, body);
    assert.deepEqual([again.status, again.body.code], [409, 'ALREADY_SUBMITTED']);
    assert.equal((await h.q('SELECT COUNT(*)::int n FROM attendance WHERE class_id=$1', [c.classId]))[0].n, 3);
    assert.equal((await h.q('SELECT COUNT(*)::int n FROM whatsapp_notifications n JOIN attendance a USING(attendance_id) WHERE a.class_id=$1', [c.classId]))[0].n, 1);
  });

  test('concurrency: 10 simultaneous submissions for the same class and date -> exactly one succeeds, one set of records', async () => {
    const c = await h.makeClass({ students: 6 });
    const t = await h.login(c.username);
    const body = { date: TODAY, attendance: h.entries(c.studentIds, c.studentIds.slice(0, 2)) };
    const results = await Promise.all(Array.from({ length: 10 }, () => submit(t, c.classId, body)));
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.ok(results.filter((r) => r.status !== 201).every((r) => r.status === 409 && r.body.code === 'ALREADY_SUBMITTED'), JSON.stringify(results.map((r) => r.status)));
    assert.equal((await h.q('SELECT COUNT(*)::int n FROM attendance WHERE class_id=$1', [c.classId]))[0].n, 6);
    assert.equal((await h.q('SELECT COUNT(*)::int n FROM whatsapp_notifications n JOIN attendance a USING(attendance_id) WHERE a.class_id=$1', [c.classId]))[0].n, 2);
    assert.equal(h.provider.calls.filter((x) => x.context.classLabel === `${c.standard}-${c.division}`).length, 2, 'each parent messaged exactly once');
  });

  test('missing parent number: attendance is saved, notification is FAILED with a reason, no provider call', async () => {
    const c = await h.makeClass({ students: 2, phones: false });
    const before = h.provider.calls.length;
    const r = await submit(await h.login(c.username), c.classId, { date: TODAY, attendance: h.entries(c.studentIds, [c.studentIds[0]]) });
    assert.equal(r.status, 201);
    assert.deepEqual([r.body.absent, r.body.notifications.created, r.body.notifications.sent, r.body.notifications.failed], [1, 1, 0, 1]);
    const n = (await h.q('SELECT n.status, n.failure_reason, n.attempts FROM whatsapp_notifications n JOIN attendance a USING(attendance_id) WHERE a.class_id=$1', [c.classId]))[0];
    assert.deepEqual([n.status, n.failure_reason, n.attempts], ['FAILED', 'Parent WhatsApp number is missing', 0]);
    assert.equal(h.provider.calls.length, before);
  });

  test('provider outage never loses attendance: notification is FAILED, then an admin retry delivers it', async () => {
    const c = await h.makeClass({ students: 2 });
    h.provider.failNext = 1;
    const r = await submit(await h.login(c.username), c.classId, { date: TODAY, attendance: h.entries(c.studentIds, [c.studentIds[0]]) });
    assert.equal(r.status, 201);
    assert.deepEqual([r.body.notifications.sent, r.body.notifications.failed], [0, 1]);
    const n = (await h.q('SELECT n.notification_id, n.status, n.failure_reason, n.attempts FROM whatsapp_notifications n JOIN attendance a USING(attendance_id) WHERE a.class_id=$1', [c.classId]))[0];
    assert.deepEqual([n.status, n.attempts], ['FAILED', 1]);
    assert.match(n.failure_reason, /Simulated provider failure/);
    assert.equal((await h.q('SELECT COUNT(*)::int n FROM attendance WHERE class_id=$1', [c.classId]))[0].n, 2, 'attendance intact');
    const retry = await h.api('POST', `/api/admin/notifications/${n.notification_id}/retry`, { token: admin });
    assert.deepEqual([retry.status, retry.body.outcome, retry.body.notification.status, retry.body.notification.attempts], [200, 'sent', 'SENT', 2]);
    assert.equal(retry.body.notification.failure_reason, null);
  });

  test('inactive class cannot be submitted; empty class is refused with a clear code', async () => {
    const c = await h.makeClass({ students: 1 });
    const t = await h.login(c.username);
    await h.q(`UPDATE students SET status='INACTIVE' WHERE class_id=$1`, [c.classId]);
    assert.equal((await submit(t, c.classId, { date: TODAY, attendance: h.entries(c.studentIds) })).body.code, 'EMPTY_CLASS'); // no active students left
    await h.q(`UPDATE students SET status='ACTIVE' WHERE class_id=$1`, [c.classId]);
    await h.q(`UPDATE classes SET status='INACTIVE' WHERE class_id=$1`, [c.classId]);
    const r = await submit(t, c.classId, { date: TODAY, attendance: h.entries(c.studentIds) });
    assert.deepEqual([r.status, r.body.code], [409, 'CLASS_INACTIVE']);
    const empty = await h.makeClass({ students: 0 });
    const e = await submit(await h.login(empty.username), empty.classId, { date: TODAY, attendance: [{ studentId: 1, status: 'PRESENT' }] });
    assert.equal(e.body.code, 'EMPTY_CLASS');
  });

  test('teacher history lists submitted dates with present/absent counts; other classes are off limits', async () => {
    const c = await h.makeClass({ students: 3 }); const o = await h.makeClass();
    const t = await h.login(c.username);
    await submit(t, c.classId, { date: TODAY, attendance: h.entries(c.studentIds, [c.studentIds[2]]) });
    const r = await h.api('GET', `/api/teacher/classes/${c.classId}/history`, { token: t });
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.history.length, r.body.history[0].attendance_date, r.body.history[0].present, r.body.history[0].absent, r.body.pagination.total], [1, TODAY, 2, 1, 1]);
    assert.equal((await h.api('GET', `/api/teacher/classes/${o.classId}/history`, { token: t })).status, 403);
    assert.equal((await h.api('GET', `/api/teacher/classes/${c.classId}/history?from=zzz`, { token: t })).status, 400);
  });

  test('demo teacher1 can complete the seeded pending class end to end (demo credentials work)', async () => {
    const t = await h.login('teacher1');
    const view = (await h.api('GET', '/api/teacher/classes/' + (await h.q(`SELECT class_id FROM classes WHERE standard='1' AND division='A'`))[0].class_id + '/attendance', { token: t })).body;
    assert.equal(view.students.length, 5);
    const r = await submit(t, (await h.q(`SELECT class_id FROM classes WHERE standard='1' AND division='A'`))[0].class_id, { date: TODAY, attendance: view.students.map((s, i) => ({ studentId: s.student_id, status: i === 1 ? 'ABSENT' : 'PRESENT' })) });
    assert.equal(r.status, 201);
    assert.equal(r.body.notifications.created, 1);
  });
});
