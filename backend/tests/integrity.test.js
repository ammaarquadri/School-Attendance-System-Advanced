// Phase 6: the integrity checker is clean after normal use (including corrections and notifications) and catches deliberate damage.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHarness, TODAY } from './helpers/apiHarness.js';
import { runIntegrityChecks, runIntegrityNotices, CHECKS } from '../database/integrity.js';

describe('database integrity checker', () => {
  let h;
  before(async () => { h = await startHarness(); });
  after(async () => { await h.close(); });

  test('every check is valid SQL and a freshly seeded database is clean', async () => {
    assert.ok(CHECKS.length >= 14);
    assert.deepEqual(await runIntegrityChecks(h.pool), []);
  });

  test('stays clean after submissions, an admin correction (ABSENT->PRESENT) and notification delivery', async () => {
    const c = await h.makeClass({ students: 4 });
    const t = await h.login(c.username); const admin = await h.login('admin');
    const r = await h.api('POST', `/api/teacher/classes/${c.classId}/attendance`, { token: t, body: { date: TODAY, attendance: h.entries(c.studentIds, [c.studentIds[0], c.studentIds[1]]) } });
    assert.equal(r.status, 201, r.text);
    const fix = await h.api('POST', `/api/admin/classes/${c.classId}/attendance`, { token: admin, body: { date: TODAY, reason: 'Parent confirmed presence', attendance: h.entries(c.studentIds, [c.studentIds[1]]) } });
    assert.ok(fix.status < 300, fix.text);
    assert.deepEqual(await runIntegrityChecks(h.pool), []);
  });

  test('detects deliberately damaged data (and only reads, never changes it)', async () => {
    const c = await h.makeClass({ students: 2 });
    const admin = await h.login('admin');
    const w = await h.api('POST', `/api/admin/classes/${c.classId}/attendance`, { token: admin, body: { date: TODAY, reason: 'Late entry', attendance: h.entries(c.studentIds) } });
    assert.ok(w.status < 300, w.text);
    const other = await h.makeClass({ students: 1 });
    await h.q('ALTER TABLE attendance DISABLE TRIGGER USER');
    try {
      await h.q('UPDATE attendance SET status=$2 WHERE student_id=$1', [c.studentIds[0], 'ABSENT']);        // status silently changed behind the audit trail
      await h.q('UPDATE students SET class_id=$1 WHERE student_id=$2', [other.classId, c.studentIds[1]]);   // student moved away from the class of their attendance
      await h.q(`UPDATE users SET password_hash='plain-text' WHERE user_id=$1`, [other.userId]);            // not bcrypt
    } finally { await h.q('ALTER TABLE attendance ENABLE TRIGGER USER'); }
    const names = (await runIntegrityChecks(h.pool)).map((p) => p.name);
    for (const expected of [/current status differs/, /student is not in the row's class/, /not bcrypt/]) {
      assert.ok(names.some((n) => expected.test(n)), `not detected: ${expected}\nfound: ${names.join('\n')}`);
    }
    const before = (await h.q('SELECT COUNT(*)::int n FROM attendance'))[0].n;
    await runIntegrityChecks(h.pool);
    assert.equal((await h.q('SELECT COUNT(*)::int n FROM attendance'))[0].n, before);
  });

  test('a holiday added over existing attendance is a notice, not a failure', async () => {
    const c = await h.makeClass({ students: 2 });
    const t = await h.login(c.username);
    const r = await h.api('POST', `/api/teacher/classes/${c.classId}/attendance`, { token: t, body: { date: TODAY, attendance: h.entries(c.studentIds) } });
    assert.equal(r.status, 201, r.text);
    await h.q(`ALTER TABLE holidays DISABLE TRIGGER USER`);
    await h.q(`INSERT INTO holidays(holiday_date, holiday_name) VALUES($1, 'Added later') ON CONFLICT DO NOTHING`, [TODAY]);
    await h.q(`ALTER TABLE holidays ENABLE TRIGGER USER`);
    assert.ok(!(await runIntegrityChecks(h.pool)).some((p) => /holiday/.test(p.name)), 'a later holiday must not be reported as a failure');
    const notes = await runIntegrityNotices(h.pool);
    assert.equal(notes.length, 1);
    assert.match(notes[0].name, /later made a holiday/);
    await h.q('DELETE FROM holidays WHERE holiday_date=$1', [TODAY]);
  });
});
