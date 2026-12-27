// Complete teacher and admin workflows in a real browser, in the PRODUCTION layout: the backend serves the built app and the
// app calls the relative /api (no CORS allow-list at all). Also: time-zone/clock integration and backend outage handling.
// Run: DATABASE_URL=... node --test --test-concurrency=1 tests/e2e/workflows.test.mjs
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startStack, loadPlaywright, PASSWORD } from './harness.mjs';

const text = (page, sel) => page.locator(sel).first().textContent();

describe('single-origin deployment: all workflows', () => {
  let stack; let browser; let WEB; const problems = []; const contexts = []; const foreign = [];

  before(async () => {
    stack = await startStack({ singleOrigin: true });
    WEB = stack.web;
    browser = await (await loadPlaywright()).chromium.launch();
  });
  after(async () => { for (const c of contexts) await c.close().catch(() => {}); await browser?.close(); await stack?.close(); });

  async function newPage(opts = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, ...opts });
    contexts.push(ctx);
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/status of (400|401|403|404|409|429)/.test(m.text())) problems.push(`console: ${m.text()}`); });
    page.on('request', (r) => { if (!r.url().startsWith(WEB)) foreign.push(r.url()); });
    return page;
  }
  async function login(page, u, p = PASSWORD) {
    await page.goto(`${WEB}/login`);
    await page.fill('input[name=username]', u); await page.fill('input[name=password]', p);
    await page.click('button[type=submit]');
    await page.waitForURL((x) => !x.pathname.startsWith('/login'));
  }
  /** Clicks a modal's save button and waits until the dialog has closed (so we never read the database mid-save). */
  const saveModal = async (page, testid) => { await page.click(`[data-testid=${testid}]`); await page.locator(`[data-testid=${testid}]`).waitFor({ state: 'detached' }); };
  const until = async (fn, msg) => { for (let i = 0; i < 40; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 150)); } assert.fail(msg); };
  const toast = (page, type = 'success') => page.locator(`[data-testid="toast-${type}"]`).last();
  const optionValue = (page, sel, label) => page.locator(`${sel} option`, { hasText: label }).first().getAttribute('value');
  const clsId = async (std, div) => (await stack.q('SELECT class_id FROM classes WHERE standard=$1 AND division=$2', [std, div]))[0].class_id;

  test('the app is served by the API server itself and only ever talks to that one origin', async () => {
    const page = await newPage();
    await login(page, 'admin');
    await page.locator('[data-testid=stat-card]').first().waitFor();
    await page.goto(`${WEB}/admin/students`);
    await page.getByText('Aarav Sharma').first().waitFor();
    assert.deepEqual(foreign, [], `unexpected requests to other origins: ${foreign.join(', ')}`);
    const csp = (await page.request.get(`${WEB}/`)).headers()['content-security-policy'];
    assert.ok(csp, 'CSP header present and the app still runs under it');
  });

  test('deep links and refresh work (SPA fallback), unknown /api is JSON', async () => {
    const page = await newPage();
    await login(page, 'admin');
    const id = await clsId('1', 'A');
    await page.goto(`${WEB}/admin/classes/${id}`);
    await page.getByText('Class 1-A').first().waitFor();
    await page.reload();
    await page.getByText('Class 1-A').first().waitFor();
    const r = await page.request.get(`${WEB}/api/nope`);
    assert.equal(r.status(), 404);
    assert.equal((await r.json()).code, 'ROUTE_NOT_FOUND');
  });

  test('admin: classes - create, edit, deactivate, activate, delete; delete of a class with students is refused', async () => {
    const page = await newPage();
    await login(page, 'admin');
    await page.goto(`${WEB}/admin/classes`);
    await page.click('[data-testid=add-class]');
    await page.fill('input[name=standard]', '8'); await page.fill('input[name=division]', 'b');
    await saveModal(page, 'save-class');
    const row = page.locator('tr', { hasText: '8-B' });
    await row.waitFor();
    await row.getByRole('button', { name: 'Edit 8-B' }).click();
    await page.fill('input[name=room]', 'Lab 3');
    await saveModal(page, 'save-class');
    assert.equal((await stack.q(`SELECT room FROM classes WHERE standard='8' AND division='B'`))[0].room, 'Lab 3');
    await row.getByRole('button', { name: 'Deactivate 8-B' }).click();
    await page.waitForFunction(() => document.body.innerText.includes('Class 8-B deactivated'));
    assert.equal((await stack.q(`SELECT status FROM classes WHERE standard='8' AND division='B'`))[0].status, 'INACTIVE');
    await row.getByRole('button', { name: 'Activate 8-B' }).click();
    await page.waitForFunction(() => document.body.innerText.includes('Class 8-B activated'));
    await row.getByRole('button', { name: 'Delete 8-B' }).click();
    await page.getByRole('button', { name: 'Delete class' }).click();
    await until(async () => (await stack.q(`SELECT COUNT(*)::int n FROM classes WHERE standard='8' AND division='B'`))[0].n === 0, 'class 8-B should be deleted');
    // class with students
    await page.locator('tr', { hasText: '1-A' }).getByRole('button', { name: 'Delete 1-A' }).click();
    await page.getByRole('button', { name: 'Delete class' }).click();
    await toast(page, 'error').waitFor();
    assert.match(await toast(page, 'error').textContent(), /cannot be deleted|Deactivate/i);
  });

  test('admin: students - search, class filter, edit, deactivate, activate, detail page with history', async () => {
    const page = await newPage();
    await login(page, 'admin');
    await page.goto(`${WEB}/admin/students`);
    await page.getByText('Aarav Sharma').first().waitFor();
    await page.fill('input[aria-label="Search students"]', 'Riya');
    await page.locator('tr', { hasText: 'Riya Khan' }).waitFor();
    await page.waitForFunction(() => !document.body.innerText.includes('Aarav Sharma'));
    await page.fill('input[aria-label="Search students"]', '');
    await page.selectOption('select[aria-label="Class filter"]', await optionValue(page, 'select[aria-label="Class filter"]', '1-B'));
    await page.getByText('Isha Reddy').first().waitFor();
    assert.equal(await page.getByText('Aarav Sharma').count(), 0);
    await page.selectOption('select[aria-label="Class filter"]', '');
    await page.fill('input[aria-label="Search students"]', 'Aarav');
    const row = page.locator('tr', { hasText: 'Aarav Sharma' });
    await row.getByRole('button', { name: 'Edit Aarav Sharma' }).click();
    await page.fill('input[name=parentName]', 'Mr Sharma Senior');
    await saveModal(page, 'save-student');
    assert.equal((await stack.q(`SELECT parent_name FROM students WHERE name='Aarav Sharma'`))[0].parent_name, 'Mr Sharma Senior');
    await row.getByRole('button', { name: 'Deactivate Aarav Sharma' }).click();
    await page.getByRole('button', { name: 'Deactivate', exact: true }).click();
    await until(async () => (await stack.q(`SELECT status FROM students WHERE name='Aarav Sharma'`))[0].status === 'INACTIVE', 'student should be INACTIVE');
    await page.getByText(/No students|Nothing found|No student/i).first().waitFor(); // the default "Active" filter hides them
    await page.selectOption('select[aria-label="Status filter"]', 'INACTIVE');
    await row.getByRole('button', { name: 'Activate Aarav Sharma' }).click();
    await page.getByRole('button', { name: 'Activate', exact: true }).click();
    await until(async () => (await stack.q(`SELECT status FROM students WHERE name='Aarav Sharma'`))[0].status === 'ACTIVE', 'student should be ACTIVE again');
    await page.selectOption('select[aria-label="Status filter"]', 'ACTIVE');
    await page.getByRole('link', { name: 'Aarav Sharma' }).click();
    await page.waitForURL(/\/admin\/students\/\d+/);
    await page.locator('[data-testid=stat-card]').first().waitFor();
    const cards = (await page.locator('[data-testid=stat-card]').allTextContents()).join(' ');
    assert.match(cards, /Days recorded/);
    assert.ok((await page.locator('table tbody tr').count()) >= 1, 'history rows are listed');
  });

  test('admin: teachers - edit, reset password (teacher must change it), deactivate blocks login, activate restores it', async () => {
    const page = await newPage();
    await login(page, 'admin');
    await page.goto(`${WEB}/admin/teachers`);
    const row = page.locator('tr', { hasText: 'Priya Nair' });
    await row.waitFor();
    await row.getByRole('button', { name: 'Edit Priya Nair' }).click();
    await page.fill('input[name=mobileNumber]', '9822233344');
    await saveModal(page, 'save-teacher');
    assert.equal((await stack.q(`SELECT mobile_number FROM teachers WHERE name='Priya Nair'`))[0].mobile_number, '+919822233344');
    await row.getByRole('button', { name: 'Reset password for Priya Nair' }).click();
    await page.fill('input[name=newPassword]', 'Reset#2026');
    await page.click('[data-testid=confirm-reset]');
    await toast(page).waitFor();
    const t = await newPage();
    await login(t, 'teacher3', 'Reset#2026');
    await t.waitForURL(/\/account\/password/);
    await t.locator('[data-testid=forced-change]').waitFor();
    await row.getByRole('button', { name: 'Deactivate Priya Nair' }).click();
    await page.getByRole('button', { name: 'Deactivate', exact: true }).click();
    await toast(page).waitFor();
    const blocked = await newPage();
    await blocked.goto(`${WEB}/login`);
    await blocked.fill('input[name=username]', 'teacher3'); await blocked.fill('input[name=password]', 'Reset#2026');
    await blocked.click('button[type=submit]');
    await blocked.locator('[data-testid=login-error]').waitFor();
    await row.getByRole('button', { name: 'Activate Priya Nair' }).click();
    await page.getByRole('button', { name: 'Activate', exact: true }).click();
    await toast(page).waitFor();
    await stack.q(`UPDATE users SET must_change_password=FALSE WHERE username='teacher3'`);
  });

  test('admin: holidays - add, edit, delete; teacher view of a future holiday', async () => {
    const page = await newPage();
    await login(page, 'admin');
    await page.goto(`${WEB}/admin/holidays`);
    await page.click('[data-testid=add-holiday]');
    await page.fill('input[name=date]', '2027-02-10'); await page.fill('input[name=name]', 'Founders Day');
    await saveModal(page, 'save-holiday');
    const row = page.locator('tr', { hasText: 'Founders Day' });
    await row.waitFor();
    await row.getByRole('button', { name: 'Edit Founders Day' }).click();
    await page.fill('input[name=name]', 'Founders Day (moved)');
    await saveModal(page, 'save-holiday');
    await page.locator('tr', { hasText: 'Founders Day (moved)' }).waitFor();
    // duplicate date is explained
    await page.click('[data-testid=add-holiday]');
    await page.fill('input[name=date]', '2027-02-10'); await page.fill('input[name=name]', 'Duplicate');
    await page.click('[data-testid=save-holiday]');
    await page.getByText(/already exists/i).first().waitFor();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Delete Founders Day (moved)' }).click();
    await page.getByRole('button', { name: 'Delete holiday' }).click();
    await until(async () => (await stack.q(`SELECT COUNT(*)::int n FROM holidays WHERE holiday_name LIKE 'Founders%'`))[0].n === 0, 'holiday should be deleted');
  });

  test('teacher: full day - dashboard, history, read-only past day; admin: past-date correction and audit trail', async () => {
    const t = await newPage();
    await login(t, 'teacher1');
    await t.locator('[data-testid=class-card]').first().waitFor();
    await t.goto(`${WEB}/teacher/classes`);
    await t.getByText('1-A').first().waitFor();
    const id = await clsId('1', 'A');
    // a past seeded day is read-only for teachers
    const yesterday = (await stack.q(`SELECT MAX(attendance_date)::text d FROM attendance_sessions WHERE class_id=$1`, [id]))[0].d;
    await t.goto(`${WEB}/teacher/classes/${id}?date=${yesterday}`);
    await t.locator('[data-testid=submitted-banner]').waitFor();
    assert.equal(await t.locator('[data-testid=submit-attendance]').count(), 0);
    await t.goto(`${WEB}/teacher/classes/${id}/history`);
    await t.locator('table tbody tr').first().waitFor();
    assert.ok((await t.locator('table tbody tr').count()) >= 3);

    const a = await newPage();
    await login(a, 'admin');
    await a.goto(`${WEB}/admin/classes/${id}`);
    await a.locator('[data-testid=start-edit]').waitFor();
    await a.fill('input[type=date]', yesterday);
    await a.locator('[data-testid=session-info]').waitFor();
    await a.click('[data-testid=start-edit]');
    const before = await stack.q(`SELECT student_id, status FROM attendance WHERE class_id=$1 AND attendance_date=$2 ORDER BY student_id LIMIT 1`, [id, yesterday]);
    await a.locator('li button[aria-pressed]').first().click();
    await a.fill('textarea', 'Register re-checked');
    await a.click('[data-testid=save-attendance]');
    await a.getByRole('button', { name: 'Save changes' }).click();
    await toast(a).waitFor();
    const after = await stack.q(`SELECT status, correction_flag FROM attendance WHERE student_id=$1 AND attendance_date=$2`, [before[0].student_id, yesterday]);
    assert.notEqual(after[0].status, before[0].status);
    assert.equal(after[0].correction_flag, true);
    await a.getByRole('tab', { name: 'History' }).click();
    await a.locator('table tbody tr').first().waitFor();
    await a.goto(`${WEB}/admin/audit`);
    await a.getByText('Register re-checked').first().waitFor();
    await a.getByRole('tab', { name: 'System log' }).click();
    await a.locator('table tbody tr').first().waitFor();
    // the teacher now sees the correction note on that day
    await t.goto(`${WEB}/teacher/classes/${id}?date=${yesterday}`);
    await t.getByText(/administrator has corrected/i).waitFor();
  });

  test('admin: dashboard for a past date, notifications search / date filter / details, change own password, sign out', async () => {
    const page = await newPage();
    await login(page, 'admin');
    const past = (await stack.q(`SELECT MAX(attendance_date)::text d FROM attendance`))[0].d;
    await page.fill('input[aria-label="Dashboard date"]', past);
    await page.waitForFunction((d) => document.body.innerText.includes('Classes on'), past);
    await page.goto(`${WEB}/admin/notifications`);
    await page.locator('table tbody tr').first().waitFor();
    const name = (await stack.q(`SELECT s.name FROM whatsapp_notifications n JOIN attendance a USING(attendance_id) JOIN students s USING(student_id) LIMIT 1`))[0].name;
    await page.fill('input[aria-label^="Search"]', name);
    await page.waitForFunction((n) => [...document.querySelectorAll('tbody tr')].every((r) => r.innerText.includes(n)), name);
    await page.locator('button[aria-label=Details]').first().click();
    await page.locator('[data-testid=notification-details]').waitFor();
    assert.match(await text(page, '[data-testid=notification-details]'), /Dear Parent/);
    await page.fill('input[aria-label="From date"]', '2030-01-01');
    await page.getByText(/No notifications found/i).waitFor();

    await page.goto(`${WEB}/account/password`);
    await page.fill('input[name=currentPassword]', PASSWORD);
    await page.fill('input[name=newPassword]', 'Changed#2026');
    await page.fill('input[name=confirm]', 'Changed#2026');
    await page.click('button[type=submit]');
    await toast(page).waitFor();
    await page.click('[data-testid=logout]');
    await page.waitForURL(/\/login/);
    assert.equal(await page.evaluate(() => localStorage.getItem('attendance_token')), null);
    await page.fill('input[name=username]', 'admin'); await page.fill('input[name=password]', PASSWORD);
    await page.click('button[type=submit]');
    await page.locator('[data-testid=login-error]').waitFor();
    await page.fill('input[name=password]', 'Changed#2026');
    await page.click('button[type=submit]');
    await page.waitForURL(/\/admin$/);
    await stack.q(`UPDATE users SET password_hash=(SELECT password_hash FROM users WHERE username='teacher1') WHERE username='admin'`);
  });

  test('login rate limiting is explained to the user', async () => {
    const page = await newPage();
    await page.goto(`${WEB}/login`);
    for (let i = 0; i < 9; i++) {
      await page.fill('input[name=username]', 'ratelimit.me'); await page.fill('input[name=password]', `wrong-${i}`);
      await page.click('button[type=submit]');
      await page.locator('[data-testid=login-error]').waitFor();
    }
    assert.match(await text(page, '[data-testid=login-error]'), /Too many failed attempts/i);
  });

  test('no console errors or uncaught exceptions in any workflow above', () => {
    assert.deepEqual(problems, []);
  });
});

describe('clock and time-zone integration', () => {
  let stack; let browser; const contexts = [];
  const NOW_UTC = '2026-11-22T19:00:00Z'; // 23 Nov 00:30 in India, but still the afternoon of 22 Nov in Los Angeles
  before(async () => {
    stack = await startStack({ singleOrigin: true, now: NOW_UTC });
    browser = await (await loadPlaywright()).chromium.launch();
  });
  after(async () => { for (const c of contexts) await c.close().catch(() => {}); await browser?.close(); await stack?.close(); });

  async function teacherDay(ctxOptions, browserInstant) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, ...ctxOptions });
    contexts.push(ctx);
    await ctx.clock.setFixedTime(new Date(browserInstant));
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(`${stack.web}/login`);
    await page.fill('input[name=username]', 'teacher1'); await page.fill('input[name=password]', PASSWORD);
    await page.click('button[type=submit]');
    await page.waitForURL(/\/teacher$/);
    return page;
  }

  test('browser in Los Angeles at 11:00 on 22 Nov: the school date is still 23 Nov (India) and attendance is recorded for it', async () => {
    assert.equal(stack.today, '2026-11-23');
    const page = await teacherDay({ timezoneId: 'America/Los_Angeles', locale: 'en-US' }, NOW_UTC);
    await page.getByText(/Monday, 23 November 2026/).first().waitFor();
    assert.match(await page.locator('[data-testid=school-date]').textContent(), /23 November 2026/);
    await page.locator('[data-testid=class-card]').first().getByRole('link').first().click();
    await page.locator('[data-testid=student-row]').first().waitFor();
    await page.locator('[data-testid=student-row]').nth(0).locator('button').click();
    await page.click('[data-testid=submit-attendance]');
    await page.getByRole('button', { name: 'Yes, submit' }).click();
    await page.locator('[data-testid=submit-result]').waitFor();
    const rows = await stack.q(`SELECT DISTINCT attendance_date::text d FROM attendance a JOIN students s USING(student_id) JOIN classes c ON c.class_id=a.class_id WHERE c.standard='1' AND c.division='A' AND a.attendance_date >= '2026-11-22'`);
    assert.deepEqual(rows.map((r) => r.d), ['2026-11-23']);
    assert.match(await page.locator('[data-testid=submitted-banner]').textContent(), /12:30 am|Nov 2026/);
  });

  test('a PC clock that is three days wrong does not break "today": the web app follows the server clock', async () => {
    await stack.q(`DELETE FROM whatsapp_notifications WHERE attendance_id IN (SELECT attendance_id FROM attendance WHERE attendance_date='2026-11-23')`);
    await stack.q(`ALTER TABLE attendance DISABLE TRIGGER USER`); // append-only audit triggers: this is test clean-up on a throw-away database
    await stack.q(`DELETE FROM attendance WHERE attendance_date='2026-11-23'`);
    await stack.q(`DELETE FROM attendance_sessions WHERE attendance_date='2026-11-23'`);
    await stack.q(`ALTER TABLE attendance ENABLE TRIGGER USER`);
    const page = await teacherDay({ timezoneId: 'Asia/Tokyo' }, '2026-11-19T10:00:00Z');
    await page.waitForFunction(() => /23 November 2026/.test(document.querySelector('[data-testid=school-date]')?.textContent || '')); // the top bar uses the server date
    await page.locator('[data-testid=class-card]').first().getByRole('link').first().click();
    await page.locator('[data-testid=student-row]').first().waitFor();
    await page.click('[data-testid=submit-attendance]');
    await page.getByRole('button', { name: 'Yes, submit' }).click();
    await page.locator('[data-testid=submit-result]').waitFor(); // would be FUTURE_DATE / PAST_DATE_LOCKED if the PC date were used
  });

  test('the server flips to the next school day at India midnight while the page stays open (no stale "today")', async () => {
    const page = await teacherDay({ timezoneId: 'Europe/London' }, NOW_UTC);
    await page.getByText(/23 November 2026/).first().waitFor();
    stack.clock.set('2026-11-23T19:00:00Z'); // 00:30 on 24 Nov in India
    await page.reload();
    await page.getByText(/Tuesday, 24 November 2026/).first().waitFor();
  });
});
