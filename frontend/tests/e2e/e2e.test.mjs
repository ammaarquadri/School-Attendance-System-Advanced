// Browser end-to-end tests: real Chromium -> built frontend -> real Express backend -> real PostgreSQL.
// Run with:  DATABASE_URL=... node --test --test-concurrency=1 tests/e2e/e2e.test.mjs   (see harness.mjs for prerequisites)
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startStack, loadPlaywright, PASSWORD } from './harness.mjs';

describe('Attendly in a real browser', () => {
  let stack; let browser; let WEB; let consoleProblems = [];
  const contexts = [];

  before(async () => {
    stack = await startStack({ singleOrigin: process.env.E2E_SINGLE_ORIGIN === '1' });
    WEB = stack.web;
    WEB = stack.web;
    const { chromium } = await loadPlaywright();
    browser = await chromium.launch();
  });
  after(async () => {
    for (const c of contexts) await c.close().catch(() => {});
    await browser?.close();
    await stack?.close();
  });

  /** Fresh browser context (own localStorage) with console/page errors collected. */
  async function newPage(viewport = { width: 1280, height: 860 }) {
    const ctx = await browser.newContext({ viewport });
    contexts.push(ctx);
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (e) => consoleProblems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/401|403|409|400|404|429|ERR_CONNECTION_REFUSED|ERR_FAILED/.test(m.text())) consoleProblems.push(`console: ${m.text()}`); });
    return page;
  }
  async function login(page, username, password = PASSWORD) {
    await page.goto(`${WEB}/login`);
    await page.fill('input[name=username]', username);
    await page.fill('input[name=password]', password);
    await page.click('button[type=submit]');
    await page.waitForURL((u) => !u.pathname.startsWith('/login')); // the session is stored once we have left the login page
  }
  const toast = (page, type = 'success') => page.locator(`[data-testid="toast-${type}"]`).last();

  test('login page: empty fields (no prefilled credentials), validation, wrong password message', async () => {
    const page = await newPage();
    await page.goto(`${WEB}/login`);
    assert.equal(await page.inputValue('input[name=username]'), '');
    assert.equal(await page.inputValue('input[name=password]'), '');
    await page.click('button[type=submit]');
    assert.ok(await page.getByText(/Username is required/i).isVisible());
    await page.fill('input[name=username]', 'admin');
    await page.fill('input[name=password]', 'wrong-password');
    await page.click('button[type=submit]');
    const err = await page.locator('[data-testid=login-error]').textContent();
    assert.match(err, /Invalid credentials/i);
    assert.doesNotMatch(await page.content(), /School@123/, 'demo password is never printed on the page');
  });

  test('unauthenticated users are redirected to login; wrong-role URLs bounce to the right home', async () => {
    const page = await newPage();
    await page.goto(`${WEB}/admin/classes`);
    await page.waitForURL(/\/login/);
    await login(page, 'teacher1');
    await page.waitForURL(/\/teacher$/);
    await page.goto(`${WEB}/admin`);
    await page.waitForURL(/\/teacher$/);
  });

  test('teacher: personalised dashboard, SIMULATED badge, mark absent, confirm, submit, then locked (B12)', async () => {
    const page = await newPage();
    await login(page, 'teacher1');
    await page.waitForURL(/\/teacher$/);
    await page.getByText(/Ayesha/).first().waitFor();
    assert.match(await page.textContent('[data-testid=user-name]'), /Ayesha Khan/);
    assert.match(await page.textContent('[data-testid=mode-badge]'), /SIMULATED/);
    const card = page.locator('[data-testid=class-card]').first();
    await card.waitFor();
    assert.match(await card.textContent(), /1-A/);
    await card.getByRole('link').first().click();
    await page.waitForURL(/\/teacher\/classes\/\d+/);
    const rows = page.locator('[data-testid=student-row]');
    await rows.first().waitFor();
    const total = await rows.count();
    assert.equal(total, 5);
    assert.equal(await page.locator('[data-testid=student-row][data-status=PRESENT]').count(), total, 'everyone starts present');
    await rows.nth(1).locator('button').click();
    await rows.nth(3).locator('button').click();
    assert.match(await page.textContent('[data-testid=absent-count]'), /2 absent/);
    await page.click('[data-testid=submit-attendance]');
    assert.equal(await page.locator('[data-testid=absent-list] li').count(), 2);
    await page.getByRole('button', { name: 'Yes, submit' }).click();
    await page.locator('[data-testid=submit-result]').waitFor();
    const summary = await page.textContent('[data-testid=submit-result]');
    assert.match(summary, /3 present · 2 absent/);
    assert.match(summary, /SIMULATED/);
    await page.locator('[data-testid=submitted-banner]').waitFor();
    assert.equal(await page.locator('[data-testid=submit-attendance]').count(), 0, 'no submit button once locked');
    await page.reload();
    await page.locator('[data-testid=submitted-banner]').waitFor();
    assert.equal(await page.locator('[data-testid=student-row][data-status=ABSENT]').count(), 2, 'saved statuses are shown after reload (B12 s.saved)');
    const db = await stack.q(`SELECT COUNT(*)::int n FROM whatsapp_notifications`);
    assert.ok(db[0].n >= 2);
  });

  test('admin dashboard shows real numbers; greeting uses the account, not a hard-coded name', async () => {
    const page = await newPage();
    await login(page, 'admin');
    await page.waitForURL(/\/admin$/);
    await page.locator('[data-testid=stat-card]').first().waitFor();
    const real = (await stack.q(`SELECT COUNT(*)::int n FROM students WHERE status='ACTIVE'`))[0].n;
    const cards = await page.locator('[data-testid=stat-card]').allTextContents();
    assert.ok(cards.some((t) => t.includes('Active students') && t.includes(String(real))), `cards: ${cards.join(' | ')}`);
    assert.match(await page.textContent('[data-testid=mode-badge]'), /SIMULATED/);
    assert.match(await page.textContent('[data-testid=school-date]'), /20\d\d/);
  });

  test('admin override: reason is mandatory, change is saved, audit trail shows it', async () => {
    const page = await newPage();
    await login(page, 'admin');
    await page.waitForURL(/\/admin$/);
    const classId = (await stack.q(`SELECT class_id FROM classes WHERE standard='1' AND division='A'`))[0].class_id;
    await page.goto(`${WEB}/admin/classes/${classId}`);
    await page.locator('[data-testid=start-edit]').waitFor();
    await page.click('[data-testid=start-edit]');
    const row = page.locator('li', { has: page.locator('button[aria-pressed]') }).nth(1);
    await row.locator('button[aria-pressed]').click(); // flip one absent student to present
    await page.click('[data-testid=save-attendance]');
    assert.ok(await page.getByText(/reason/i).filter({ hasText: /required|enter|provide/i }).first().isVisible(), 'empty reason is refused in the UI');
    await page.fill('[data-testid=override-reason] textarea, textarea', 'Parent phoned the office; child was present');
    await page.click('[data-testid=save-attendance]');
    const confirmBtn = page.getByRole('button', { name: /confirm|yes|save/i }).last();
    await confirmBtn.click();
    await toast(page).waitFor();
    const audit = await stack.q(`SELECT reason, action FROM attendance_audit_log ORDER BY audit_id DESC LIMIT 1`);
    assert.equal(audit[0].reason, 'Parent phoned the office; child was present');
    await page.goto(`${WEB}/admin/audit`);
    await page.getByText('Parent phoned the office; child was present').first().waitFor();
  });

  test('admin creates teacher, class and students; the new teacher is forced to change the password, then takes attendance', async () => {
    const page = await newPage();
    await login(page, 'admin');
    await page.waitForURL(/\/admin$/);

    await page.goto(`${WEB}/admin/teachers`);
    await page.click('[data-testid=add-teacher]');
    await page.fill('input[name=name]', 'Meera Joshi');
    await page.fill('input[name=username]', 'meera.joshi');
    await page.fill('input[name=password]', 'weak');
    await page.click('[data-testid=save-teacher]');
    assert.ok(await page.getByText(/at least 8/i).first().isVisible(), 'weak password rejected by form validation');
    await page.fill('input[name=password]', 'Temp#2026');
    await page.click('[data-testid=save-teacher]');
    await toast(page).waitFor();
    await page.getByText('Meera Joshi').first().waitFor();

    await page.goto(`${WEB}/admin/classes`);
    await page.click('[data-testid=add-class]');
    await page.fill('input[name=standard]', '7');
    await page.fill('input[name=division]', 'c');
    await page.selectOption('select[name=assignedTeacherId]', { label: 'Meera Joshi' });
    await page.click('[data-testid=save-class]');
    await toast(page).waitFor();
    await page.getByText('7-C').first().waitFor();

    await page.goto(`${WEB}/admin/students`);
    for (const [name, phone] of [['Zoya Ali', '98765 43210'], ['Kabir Rao', '']]) {
      await page.click('[data-testid=add-student]');
      await page.fill('input[name=name]', name);
      const opt = await page.locator('select[name=classId] option', { hasText: '7-C' }).first().getAttribute('value');
      await page.selectOption('select[name=classId]', opt);
      if (phone) await page.fill('input[name=parentWhatsappNumber]', phone);
      await page.click('[data-testid=save-student]');
      await toast(page).waitFor();
      await page.getByText(name).first().waitFor();
    }
    const z = await stack.q(`SELECT parent_whatsapp_number FROM students WHERE name='Zoya Ali'`);
    assert.equal(z[0].parent_whatsapp_number, '+919876543210', 'phone is normalised by the backend');

    // second browser: the new teacher
    const t = await newPage();
    await login(t, 'meera.joshi', 'Temp#2026');
    await t.waitForURL(/\/account\/password/);
    await t.locator('[data-testid=forced-change]').waitFor();
    await t.fill('input[name=currentPassword]', 'Temp#2026');
    await t.fill('input[name=newPassword]', 'Better#2026');
    await t.fill('input[name=confirm]', 'Different#2026');
    await t.click('button[type=submit]');
    assert.ok(await t.getByText(/do not match|must match|same/i).first().isVisible());
    await t.fill('input[name=confirm]', 'Better#2026');
    await t.click('button[type=submit]');
    await t.waitForURL(/\/teacher$/);
    await t.locator('[data-testid=class-card]').first().waitFor();
    await t.locator('[data-testid=class-card]').first().getByRole('link').first().click();
    await t.locator('[data-testid=student-row]').first().waitFor();
    await t.locator('[data-testid=student-row]').nth(1).locator('button').click(); // Kabir (no phone) absent
    await t.click('[data-testid=submit-attendance]');
    await t.getByRole('button', { name: 'Yes, submit' }).click();
    await t.locator('[data-testid=submit-result]').waitFor();
    const n = await stack.q(`SELECT n.status, n.failure_reason FROM whatsapp_notifications n JOIN attendance a USING(attendance_id) JOIN students s USING(student_id) WHERE s.name='Kabir Rao'`);
    assert.deepEqual([n[0].status, n[0].failure_reason], ['FAILED', 'Parent WhatsApp number is missing']);
  });

  test('notifications page: simulation notice, status filter, retry of a failed message', async () => {
    const page = await newPage();
    await login(page, 'admin');
    await page.goto(`${WEB}/admin/notifications`);
    await page.locator('[data-testid=simulation-notice]').waitFor();
    await page.locator('[data-testid=status-counts]').waitFor();
    // a notification that failed because the parent number is missing (created by the previous test)
    const failed = await stack.q(`SELECT notification_id FROM whatsapp_notifications WHERE status='FAILED' AND failure_reason = 'Parent WhatsApp number is missing' LIMIT 1`);
    assert.equal(failed.length, 1, 'expected one FAILED notification from the earlier test');
    const id = failed[0].notification_id;
    await page.selectOption('select[aria-label=Status]', 'FAILED');
    await page.locator(`[data-testid=retry-${id}]`).waitFor();
    assert.equal(await page.locator('[data-testid=retry-' + id + ']').count(), 1);
    // retrying without a number must stay FAILED and tell the user why
    await page.locator(`[data-testid=retry-${id}]`).click();
    await page.locator(`[data-testid=toast-error], [data-testid=toast-warning], [data-testid=toast-info]`).last().waitFor();
    assert.equal((await stack.q(`SELECT status FROM whatsapp_notifications WHERE notification_id=$1`, [id]))[0].status, 'FAILED');
    // the admin fixes the number; the retry now succeeds
    await stack.q(`UPDATE whatsapp_notifications SET parent_number='+919811100000' WHERE notification_id=$1`, [id]);
    await page.locator(`[data-testid=retry-${id}]`).click();
    await toast(page).waitFor();
    const after = await stack.q(`SELECT status FROM whatsapp_notifications WHERE notification_id=$1`, [id]);
    assert.equal(after[0].status, 'SENT');
  });

  test('holidays: admin adds today as a holiday; teacher sees the banner and cannot submit', async () => {
    const page = await newPage();
    await login(page, 'admin');
    await page.goto(`${WEB}/admin/holidays`);
    await page.click('[data-testid=add-holiday]');
    await page.fill('input[name=date]', stack.today);
    await page.fill('input[name=name]', 'Surprise closure');
    await page.click('[data-testid=save-holiday]');
    await toast(page).waitFor();
    await page.getByText('Surprise closure').first().waitFor();
    const t = await newPage();
    await login(t, 'teacher2');
    await t.waitForURL(/\/teacher$/);
    await t.locator('[data-testid=holiday-banner]').first().waitFor();
    await t.goto(`${WEB}/teacher/classes/${(await stack.q(`SELECT class_id FROM classes WHERE standard='1' AND division='B'`))[0].class_id}`);
    await t.locator('[data-testid=holiday-banner]').waitFor();
    assert.equal(await t.locator('[data-testid=submit-attendance]').count(), 0);
    await stack.q(`DELETE FROM holidays WHERE holiday_name='Surprise closure'`);
  });

  test('expired or revoked session: any 401 sends the user to login with a notice (B12 401 handling)', async () => {
    const page = await newPage();
    await login(page, 'admin');
    await page.waitForURL(/\/admin$/);
    await page.evaluate(() => localStorage.setItem('attendance_token', 'garbage.token.value'));
    await page.goto(`${WEB}/admin/students`);
    await page.waitForURL(/\/login/);
    await page.locator('[data-testid=session-notice]').waitFor();
  });

  test('deactivated teacher is signed out on the next request', async () => {
    const page = await newPage();
    await login(page, 'teacher3');
    await page.waitForURL(/\/teacher$/);
    await stack.q(`UPDATE users SET status='INACTIVE' WHERE username='teacher3'`);
    await page.goto(`${WEB}/teacher/classes`);
    await page.waitForURL(/\/login/);
    await stack.q(`UPDATE users SET status='ACTIVE' WHERE username='teacher3'`);
  });

  test('every admin screen renders without errors and without horizontal overflow on a phone', async () => {
    const page = await newPage({ width: 390, height: 800 });
    await login(page, 'admin');
    await page.waitForURL(/\/admin$/);
    for (const p of ['/admin', '/admin/classes', '/admin/students', '/admin/teachers', '/admin/holidays', '/admin/notifications', '/admin/audit']) {
      await page.goto(`${WEB}${p}`);
      await page.locator('h1').first().waitFor();
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 1, `${p} overflows horizontally by ${overflow}px`);
    }
    await page.goto(`${WEB}/admin`);
    await page.getByRole('button', { name: 'Open menu' }).click();
    await page.getByRole('link', { name: 'Students' }).click();
    await page.waitForURL(/\/admin\/students/);
  });

  test('backend outage: friendly message with Retry, recovery without reloading the page', async () => {
    const page = await newPage();
    await login(page, 'admin');
    await page.locator('[data-testid=stat-card]').first().waitFor();
    await stack.stopApi();
    try {
      await page.getByRole('link', { name: 'Students' }).click();
      await page.getByText(/Cannot reach the server/i).first().waitFor();
      assert.doesNotMatch(await page.content(), /ECONNREFUSED|at .*\(.*:\d+:\d+\)|Network Error/);
      await stack.startApi();
      await page.getByRole('button', { name: /retry|try again/i }).first().click();
      await page.getByText('Aarav Sharma').first().waitFor();
    } finally { await stack.startApi().catch(() => {}); }
  });

  test('unknown URL shows a not-found page; no uncaught browser errors during the whole run', async () => {
    const page = await newPage();
    await login(page, 'admin');
    await page.waitForURL(/\/admin$/);
    await page.goto(`${WEB}/admin/does-not-exist`);
    await page.getByText(/not found/i).first().waitFor();
    assert.deepEqual(consoleProblems, []);
  });
});
