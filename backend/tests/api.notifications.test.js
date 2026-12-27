import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHarness, TODAY } from './helpers/apiHarness.js';
import { createWhatsappCloudProvider } from '../src/services/notifications/providers/whatsappCloud.js';
import { createSimulatedProvider } from '../src/services/notifications/providers/simulated.js';
import { createProvider } from '../src/services/notifications/providers/index.js';
import { buildAbsenceMessage, formatSchoolDate } from '../src/utils/messages.js';

describe('notifications: list, filters, retry, providers', () => {
  let h, admin;
  before(async () => { h = await startHarness(); admin = await h.login('admin'); });
  after(async () => { await h.close(); });
  const A = (method, path, body) => h.api(method, path, { token: admin, body });

  async function submitAs(c, absentIds = []) {
    const t = await h.login(c.username);
    return h.api('POST', `/api/teacher/classes/${c.classId}/attendance`, { token: t, body: { date: TODAY, attendance: h.entries(c.studentIds, absentIds) } });
  }

  test('message template uses SCHOOL_NAME, student, class and a readable date', async () => {
    assert.equal(formatSchoolDate('2026-11-21'), '21 Nov 2026');
    assert.equal(buildAbsenceMessage({ studentName: 'Asha', standard: '4', division: 'B', date: '2026-01-05', schoolName: 'Sunrise School' }),
      'Dear Parent, your child Asha, Class 4-B, has been marked absent on 5 Jan 2026. Please contact the school if required. Regards, Sunrise School.');
  });

  test('absent students get exactly one notification each; present students get none; list shows mode, counts and pagination', async () => {
    const c = await h.makeClass({ students: 4 });
    const r = await submitAs(c, [c.studentIds[0], c.studentIds[1]]);
    assert.deepEqual([r.body.absent, r.body.notifications.queued, r.body.notifications.sent, r.body.notifications.failed], [2, 2, 2, 0]);
    const list = await A('GET', `/api/admin/notifications?classId=${c.classId}`);
    assert.equal(list.status, 200);
    assert.equal(list.body.notifications.length, 2);
    assert.equal(list.body.mode.simulated, true);
    assert.equal(list.body.mode.label, 'SIMULATED');
    assert.equal(list.body.pagination.total, 2);
    assert.ok(list.body.statusCounts.SENT >= 2);
    const one = await A('GET', `/api/admin/notifications/${list.body.notifications[0].notification_id}`);
    assert.equal(one.status, 200);
    assert.match(one.body.notification.message, /marked absent on 21 Nov 2026/);
    assert.equal((await A('GET', '/api/admin/notifications/99999999')).status, 404);
  });

  test('filters: status, search by student / number, date range, studentId; invalid filter -> 400', async () => {
    const c = await h.makeClass({ students: 3, teacherName: 'Filter Teacher' });
    h.provider.failNext = 1;
    await submitAs(c, [c.studentIds[0], c.studentIds[1]]);
    const failed = await A('GET', `/api/admin/notifications?classId=${c.classId}&status=failed`);
    assert.equal(failed.body.notifications.length, 1);
    assert.equal(failed.body.notifications[0].status, 'FAILED');
    const sent = await A('GET', `/api/admin/notifications?classId=${c.classId}&status=SENT`);
    assert.equal(sent.body.notifications.length, 1);
    const byName = await A('GET', `/api/admin/notifications?search=${encodeURIComponent(sent.body.notifications[0].student_name)}`);
    assert.equal(byName.body.notifications.length, 1);
    const byStudent = await A('GET', `/api/admin/notifications?studentId=${c.studentIds[0]}`);
    assert.equal(byStudent.body.notifications.length, 1);
    assert.equal((await A('GET', `/api/admin/notifications?classId=${c.classId}&from=2030-01-01`)).body.notifications.length, 0);
    assert.equal((await A('GET', `/api/admin/notifications?classId=${c.classId}&from=${TODAY}&to=${TODAY}`)).body.notifications.length, 2);
    assert.equal((await A('GET', '/api/admin/notifications?status=BOGUS')).status, 400);
    assert.equal((await A('GET', '/api/admin/notifications?page=0')).status, 400);
    assert.equal((await A('GET', `/api/admin/notifications?classId=${c.classId}&pageSize=1&page=2`)).body.notifications.length, 1);
  });

  test('retry: FAILED -> SENT on success, stays FAILED on another failure with attempts counted; SENT cannot be retried', async () => {
    const c = await h.makeClass({ students: 2 });
    h.provider.failNext = 1;
    await submitAs(c, [c.studentIds[0]]);
    const n = (await h.q(`SELECT n.notification_id FROM whatsapp_notifications n JOIN attendance a USING(attendance_id) WHERE a.class_id=$1`, [c.classId]))[0];
    h.provider.failNext = 1;
    const again = await A('POST', `/api/admin/notifications/${n.notification_id}/retry`);
    assert.deepEqual([again.status, again.body.outcome, again.body.notification.status, again.body.notification.attempts], [200, 'failed', 'FAILED', 2]);
    const ok = await A('POST', `/api/admin/notifications/${n.notification_id}/retry`);
    assert.deepEqual([ok.body.outcome, ok.body.notification.status, ok.body.notification.attempts], ['sent', 'SENT', 3]);
    const sentAgain = await A('POST', `/api/admin/notifications/${n.notification_id}/retry`);
    assert.deepEqual([sentAgain.status, sentAgain.body.code], [409, 'NOT_RETRYABLE']);
    assert.equal((await A('POST', '/api/admin/notifications/99999999/retry')).status, 404);
    assert.equal((await h.api('POST', `/api/admin/notifications/${n.notification_id}/retry`, { token: await h.login(c.username) })).status, 403);
  });

  test('B9 concurrent retries send the message once', async () => {
    const c = await h.makeClass({ students: 1 });
    h.provider.failNext = 1;
    await submitAs(c, [c.studentIds[0]]);
    const n = (await h.q(`SELECT n.notification_id FROM whatsapp_notifications n JOIN attendance a USING(attendance_id) WHERE a.class_id=$1`, [c.classId]))[0];
    const before = h.provider.calls.length;
    h.provider.delayMs = 150;
    const rs = await Promise.all(Array.from({ length: 6 }, () => A('POST', `/api/admin/notifications/${n.notification_id}/retry`)));
    h.provider.delayMs = 0;
    assert.equal(h.provider.calls.length - before, 1, 'provider called exactly once');
    assert.equal(rs.filter((r) => r.status === 200).length, 1);
    assert.ok(rs.filter((r) => r.status !== 200).every((r) => r.status === 409));
    assert.equal((await h.q('SELECT status FROM whatsapp_notifications WHERE notification_id=$1', [n.notification_id]))[0].status, 'SENT');
  });

  test('database allows one notification per attendance row (no duplicates even by direct insert)', async () => {
    const c = await h.makeClass({ students: 1 });
    await submitAs(c, [c.studentIds[0]]);
    const a = (await h.q('SELECT attendance_id FROM attendance WHERE class_id=$1', [c.classId]))[0];
    await assert.rejects(h.q(`INSERT INTO whatsapp_notifications(attendance_id, parent_number, message, status) VALUES($1,'+919000000000','dup','QUEUED')`, [a.attendance_id]), /duplicate key/);
  });

  test('invalid stored number: notification FAILED with reason and retry stays FAILED without calling the provider', async () => {
    const c = await h.makeClass({ students: 1, phones: false });
    await h.q(`UPDATE students SET parent_whatsapp_number='12345' WHERE student_id=$1`, [c.studentIds[0]]);
    const before = h.provider.calls.length;
    await submitAs(c, [c.studentIds[0]]);
    const n = (await h.q(`SELECT n.notification_id, n.status, n.failure_reason FROM whatsapp_notifications n JOIN attendance a USING(attendance_id) WHERE a.class_id=$1`, [c.classId]))[0];
    assert.deepEqual([n.status, n.failure_reason], ['FAILED', 'Parent WhatsApp number is invalid']);
    const r = await A('POST', `/api/admin/notifications/${n.notification_id}/retry`);
    assert.equal(r.body.outcome, 'failed');
    assert.equal(h.provider.calls.length, before);
    // after the admin fixes the number the retry works
    await h.q(`UPDATE whatsapp_notifications SET parent_number='+919876500001' WHERE notification_id=$1`, [n.notification_id]);
    assert.equal((await A('POST', `/api/admin/notifications/${n.notification_id}/retry`)).body.outcome, 'sent');
  });

  test('retry of an absence that was corrected meanwhile cancels instead of sending', async () => {
    const c = await h.makeClass({ students: 1 });
    h.provider.failNext = 1;
    await submitAs(c, [c.studentIds[0]]);
    const n = (await h.q(`SELECT n.notification_id FROM whatsapp_notifications n JOIN attendance a USING(attendance_id) WHERE a.class_id=$1`, [c.classId]))[0];
    await h.q(`ALTER TABLE attendance DISABLE TRIGGER USER`); // simulate a status change without the service's own cancel step
    await h.q(`UPDATE attendance SET status='PRESENT' WHERE class_id=$1`, [c.classId]);
    await h.q(`ALTER TABLE attendance ENABLE TRIGGER USER`);
    const before = h.provider.calls.length;
    const r = await A('POST', `/api/admin/notifications/${n.notification_id}/retry`);
    assert.equal(r.body.outcome, 'cancelled');
    assert.equal(h.provider.calls.length, before);
  });

  test('dashboard shows the provider mode and recent notifications', async () => {
    const d = await A('GET', '/api/admin/dashboard');
    assert.equal(d.body.notificationMode, 'SIMULATED');
    assert.ok(d.body.recentNotifications.length > 0);
  });

  // ---------------- provider adapters ----------------
  test('simulated provider never touches the network and honours failureRate', async () => {
    const real = globalThis.fetch;
    globalThis.fetch = () => { throw new Error('network must not be used'); };
    try {
      const ok = await createSimulatedProvider().send({ to: '+919999999999', message: 'x' });
      assert.match(ok.providerMessageId, /^SIM-[0-9A-F]{8}$/);
      await assert.rejects(createSimulatedProvider({ failureRate: 1 }).send({}), /Simulated provider failure/);
      assert.equal(createProvider({ notifications: { provider: 'simulated', simulateFailureRate: 0 } }).simulated, true);
    } finally { globalThis.fetch = real; }
  });

  const cfg = { whatsappToken: 'TEST_TOKEN', whatsappPhoneNumberId: '12345', whatsappApiVersion: 'v20.0', whatsappTemplateName: '', whatsappTemplateLanguage: 'en' };
  const ctx = { studentName: 'Asha', classLabel: '4-B', dateText: '21 Nov 2026' };

  test('whatsapp_cloud adapter (mocked HTTP): text mode request shape and success', async () => {
    const seen = [];
    const fetchImpl = async (url, init) => { seen.push({ url, init }); return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid.ABC' }] }) }; };
    const p = createWhatsappCloudProvider(cfg, { fetchImpl });
    assert.equal(p.simulated, false);
    const r = await p.send({ to: '+919876543210', message: 'hello', context: ctx });
    assert.equal(r.providerMessageId, 'wamid.ABC');
    assert.equal(seen[0].url, 'https://graph.facebook.com/v20.0/12345/messages');
    assert.equal(seen[0].init.headers.Authorization, 'Bearer TEST_TOKEN');
    assert.deepEqual(JSON.parse(seen[0].init.body), { messaging_product: 'whatsapp', to: '919876543210', type: 'text', text: { preview_url: false, body: 'hello' } });
  });

  test('whatsapp_cloud adapter (mocked HTTP): template mode sends 3 body variables in order', async () => {
    let body;
    const fetchImpl = async (_u, init) => { body = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid.T' }] }) }; };
    await createWhatsappCloudProvider({ ...cfg, whatsappTemplateName: 'absence_alert' }, { fetchImpl }).send({ to: '+919876543210', message: 'ignored', context: ctx });
    assert.equal(body.type, 'template');
    assert.equal(body.template.name, 'absence_alert');
    assert.deepEqual(body.template.components[0].parameters.map((x) => x.text), ['Asha', '4-B', '21 Nov 2026']);
  });

  test('whatsapp_cloud adapter (mocked HTTP): API errors, missing id, network failure and timeouts become readable errors', async () => {
    const mk = (fetchImpl) => createWhatsappCloudProvider(cfg, { fetchImpl });
    await assert.rejects(mk(async () => ({ ok: false, status: 401, json: async () => ({ error: { message: 'Invalid OAuth access token' } }) })).send({ to: '+91', message: 'x', context: ctx }), /WhatsApp API error 401: Invalid OAuth access token/);
    await assert.rejects(mk(async () => ({ ok: true, status: 200, json: async () => ({}) })).send({ to: '+91', message: 'x', context: ctx }), /no message id/);
    await assert.rejects(mk(async () => { throw new Error('ECONNRESET'); }).send({ to: '+91', message: 'x', context: ctx }), /WhatsApp request failed: ECONNRESET/);
    await assert.rejects(mk(async () => { const e = new Error('t'); e.name = 'TimeoutError'; throw e; }).send({ to: '+91', message: 'x', context: ctx }), /timed out/);
    assert.throws(() => createWhatsappCloudProvider({ ...cfg, whatsappToken: '' }), /needs WHATSAPP_ACCESS_TOKEN/);
  });

  test('whatsapp_cloud failures are stored as FAILED notifications and the token never appears in them', async () => {
    const failing = createWhatsappCloudProvider(cfg, { fetchImpl: async () => ({ ok: false, status: 400, json: async () => ({ error: { message: 'Recipient not in allowed list' } }) }) });
    const prev = h.provider.send; // reuse the harness app but swap its provider via a second app instance
    const url = await h.newApp({ notifications: { ...h.config.notifications, provider: 'whatsapp_cloud' } });
    // harness app injects the fake provider; mutate it to delegate to the real adapter for this test
    h.provider.simulated = false; h.provider.name = 'whatsapp_cloud';
    h.provider.send = (args) => failing.send(args);
    try {
      const c = await h.makeClass({ students: 1 });
      const t = await h.login(c.username);
      const r = await h.api('POST', `/api/teacher/classes/${c.classId}/attendance`, { token: t, body: { date: TODAY, attendance: h.entries(c.studentIds, c.studentIds) }, url });
      assert.equal(r.status, 201);
      assert.equal(r.body.notifications.mode, 'WHATSAPP_CLOUD');
      const n = (await h.q(`SELECT n.status, n.failure_reason, n.provider FROM whatsapp_notifications n JOIN attendance a USING(attendance_id) WHERE a.class_id=$1`, [c.classId]))[0];
      assert.deepEqual([n.status, n.provider], ['FAILED', 'whatsapp_cloud']);
      assert.match(n.failure_reason, /Recipient not in allowed list/);
      assert.equal(JSON.stringify(n).includes('TEST_TOKEN'), false);
    } finally { h.provider.send = prev; h.provider.simulated = true; h.provider.name = 'simulated'; }
  });
});
