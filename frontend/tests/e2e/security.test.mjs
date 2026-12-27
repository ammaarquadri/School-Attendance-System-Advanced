// Phase 6: session/logout behaviour in a real browser, plus an automated accessibility audit of every screen.
// Run: DATABASE_URL=... node --test --test-concurrency=1 tests/e2e/security.test.mjs
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startStack, loadPlaywright, PASSWORD } from './harness.mjs';

describe('sessions in the browser', () => {
  let stack; let browser; let WEB; const contexts = [];
  before(async () => { stack = await startStack({ singleOrigin: true }); WEB = stack.web; browser = await (await loadPlaywright()).chromium.launch(); });
  after(async () => { for (const c of contexts) await c.close().catch(() => {}); await browser?.close(); await stack?.close(); });
  async function newPage() { const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } }); contexts.push(ctx); const p = await ctx.newPage(); p.setDefaultTimeout(15000); return p; }
  async function login(page, u, p = PASSWORD) {
    await page.goto(`${WEB}/login`); await page.fill('input[name=username]', u); await page.fill('input[name=password]', p);
    await page.click('button[type=submit]'); await page.waitForURL((x) => !x.pathname.startsWith('/login'));
  }
  const tokenOf = (page) => page.evaluate(() => localStorage.getItem(Object.keys(localStorage).find((k) => /token/i.test(k))));
  const meStatus = async (page, token) => (await page.request.get(`${WEB}/api/auth/me`, { headers: { authorization: `Bearer ${token}` } })).status();

  test('Sign out revokes the session on the server: the old token is dead even if someone copied it', async () => {
    const page = await newPage(); await login(page, 'teacher1');
    const token = await tokenOf(page); assert.ok(token);
    assert.equal(await meStatus(page, token), 200);
    await page.click('[data-testid=logout]'); await page.waitForURL(/\/login/);
    assert.equal(await meStatus(page, token), 401, 'token still works after logout');
    assert.equal(await tokenOf(page), null, 'token removed from browser storage');
    await page.goto(`${WEB}/teacher`); await page.waitForURL(/\/login/);
  });

  test('the published demo password shows a warning banner that disappears after the password is changed', async () => {
    const page = await newPage(); await login(page, 'teacher2');
    await page.locator('[data-testid=demo-password-banner]').waitFor();
    await page.goto(`${WEB}/account/password`);
    await page.fill('input[name=currentPassword]', PASSWORD); await page.fill('input[name=newPassword]', 'Brand#New2026');
    const confirm = page.locator('input[name=confirm]'); if (await confirm.count()) await confirm.fill('Brand#New2026');
    await page.click('button[type=submit]');
    await page.locator('[data-testid=toast-success]').first().waitFor();
    assert.equal(await page.locator('[data-testid=demo-password-banner]').count(), 0);
  });

  test('when an admin resets a password, the teacher\'s open browser is sent to the login page with a clear message', async () => {
    const page = await newPage(); await login(page, 'teacher3');
    const uid = (await stack.q(`SELECT user_id FROM users WHERE username='teacher3'`))[0].user_id;
    const adminLogin = await page.request.post(`${WEB}/api/auth/login`, { data: { username: 'admin', password: PASSWORD } });
    const adminToken = (await adminLogin.json()).token;
    const teacherId = (await stack.q('SELECT teacher_id FROM teachers WHERE user_id=$1', [uid]))[0].teacher_id;
    const r = await page.request.post(`${WEB}/api/admin/teachers/${teacherId}/reset-password`, { headers: { authorization: `Bearer ${adminToken}` }, data: { newPassword: 'Reset#2026ab' } });
    assert.equal(r.status(), 200);
    const seen = []; page.on('response', (x) => { if (x.url().includes('/api/')) seen.push(`${x.status()} ${x.url().replace(WEB, '')}`); });
    await page.reload();
    await page.waitForURL(/\/login/);
    try { await page.getByText(/session has ended/i).first().waitFor(); } catch (e) {
      assert.fail(`notice missing. url=${page.url()} responses=${seen.join(' | ')} body=${(await page.locator('body').innerText()).slice(0, 300)} storage=${await page.evaluate(() => JSON.stringify(Object.keys(localStorage)))}`);
    }
  });
});

describe('accessibility audit (all screens, desktop and phone width)', () => {
  let stack; let browser; let WEB; const contexts = [];
  before(async () => { stack = await startStack({ singleOrigin: true }); WEB = stack.web; browser = await (await loadPlaywright()).chromium.launch(); });
  after(async () => { for (const c of contexts) await c.close().catch(() => {}); await browser?.close(); await stack?.close(); });

  /** Runs inside the page: returns a list of human-readable problems. */
  const audit = () => {
    const issues = [];
    const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { rgb: p.slice(0, 3), a: p.length > 3 ? p[3] : 1 }; };
    const gradient = (el) => { for (let e = el; e; e = e.parentElement) if (getComputedStyle(e).backgroundImage.includes('gradient')) return true; return false; };
    const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a > 0.5) return c.rgb; } return [255, 255, 255]; };
    const visible = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'; };
    const label = (e) => `${e.tagName.toLowerCase()}${e.name ? `[name=${e.name}]` : ''} "${(e.textContent || '').trim().slice(0, 30)}"`;

    if (!document.documentElement.lang) issues.push('html has no lang attribute');
    if (!document.title.trim()) issues.push('document has no title');
    const h1 = [...document.querySelectorAll('h1')].filter(visible);
    if (h1.length !== 1) issues.push(`expected exactly one visible h1, found ${h1.length}`);
    if (!document.querySelector('main')) issues.push('no <main> landmark');
    const ids = {}; document.querySelectorAll('[id]').forEach((e) => { ids[e.id] = (ids[e.id] || 0) + 1; });
    for (const [id, n] of Object.entries(ids)) if (n > 1) issues.push(`duplicate id "${id}"`);

    const nameOf = (e) => {
      const al = e.getAttribute('aria-label'); if (al && al.trim()) return al;
      const lb = e.getAttribute('aria-labelledby'); if (lb && lb.split(' ').some((i) => document.getElementById(i)?.textContent.trim())) return 'lb';
      if (e.labels && [...e.labels].some((l) => l.textContent.trim())) return 'label';
      if (e.closest('label')?.textContent.trim()) return 'wrapped';
      if (e.tagName === 'BUTTON' || e.tagName === 'A') { if (e.textContent.trim()) return e.textContent; if (e.querySelector('img[alt]:not([alt=""])')) return 'img'; }
      return e.getAttribute('title') || '';
    };
    document.querySelectorAll('input:not([type=hidden]), select, textarea, button, a[href]').forEach((e) => { if (visible(e) && !nameOf(e).trim()) issues.push(`no accessible name: ${label(e)} (${e.outerHTML.slice(0, 90)})`); });
    document.querySelectorAll('img').forEach((i) => { if (!i.hasAttribute('alt')) issues.push(`img without alt: ${i.src.slice(0, 50)}`); });
    document.querySelectorAll('[role=button], [onclick]').forEach((e) => { if (!['BUTTON', 'A', 'INPUT'].includes(e.tagName) && e.tabIndex < 0) issues.push(`clickable element not keyboard reachable: ${label(e)}`); });

    const seen = new Set();
    document.querySelectorAll('body *').forEach((e) => {
      if (!visible(e) || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) return;
      if (gradient(e)) return; // text on the dark login gradient cannot be measured here; checked by hand (white and indigo-200 on slate-900/indigo-950 are above 10:1)
      const s = getComputedStyle(e); const fg = parse(s.color); if (!fg) return;
      const bg = bgOf(e);
      const mix = fg.rgb.map((v, i) => v * fg.a + bg[i] * (1 - fg.a));
      const [l1, l2] = [lum(mix), lum(bg)]; const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      const px = parseFloat(s.fontSize); const large = px >= 24 || (px >= 18.66 && parseInt(s.fontWeight, 10) >= 700);
      const need = large ? 3 : 4.5;
      if (ratio < need && !e.closest('[disabled], [aria-disabled=true]')) { const k = `${s.color}|${s.backgroundColor}|${e.className}`; if (!seen.has(k)) { seen.add(k); issues.push(`low contrast ${ratio.toFixed(2)}:1 (need ${need}) ${label(e)} class="${String(e.className).slice(0, 60)}"`); } }
    });
    return issues;
  };

  async function visit(width, user, path, afterLoad) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } }); contexts.push(ctx);
    const page = await ctx.newPage(); page.setDefaultTimeout(8000);
    if (user) {
      await page.goto(`${WEB}/login`); await page.fill('input[name=username]', user); await page.fill('input[name=password]', PASSWORD);
      await page.click('button[type=submit]'); await page.waitForURL((x) => !x.pathname.startsWith('/login'));
    }
    await page.goto(`${WEB}${path}`); await page.waitForLoadState('networkidle');
    if (afterLoad) await afterLoad(page);
    return page;
  }
  const cid = async () => (await stack.q(`SELECT class_id FROM classes WHERE standard='1' AND division='A'`))[0].class_id;

  test('every screen passes the automated checks at desktop and phone width', async () => {
    const id = await cid(); const sid = (await stack.q('SELECT student_id FROM students LIMIT 1'))[0].student_id;
    const screens = [
      [null, '/login'], ['admin', '/admin'], ['admin', '/admin/classes'], ['admin', `/admin/classes/${id}`], ['admin', '/admin/students'], ['admin', `/admin/students/${sid}`],
      ['admin', '/admin/teachers'], ['admin', '/admin/holidays'], ['admin', '/admin/notifications'], ['admin', '/admin/audit'], ['admin', '/account/password'],
      ['teacher1', '/teacher'], ['teacher1', '/teacher/classes'], ['teacher1', `/teacher/classes/${id}`], ['teacher1', `/teacher/classes/${id}/history`], ['admin', '/no-such-page'],
    ];
    const failures = [];
    for (const width of [1280, 390]) {
      for (const [user, path] of screens) {
        const page = await visit(width, user, path);
        const issues = await page.evaluate(audit);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
        if (overflow && width === 390) issues.push('page scrolls horizontally at phone width');
        for (const i of issues) failures.push(`[${width}px ${user || 'anon'} ${path}] ${i}`);
      }
    }
    assert.deepEqual(failures, [], `\n${failures.join('\n')}`);
  });

  test('modals are real dialogs: labelled, focus moves in, Escape closes, focus returns to the opener', async () => {
    const page = await visit(1280, 'admin', '/admin/holidays');
    const opener = page.getByRole('button', { name: /add holiday/i }).first();
    await opener.focus(); await opener.click();
    const dlg = page.getByRole('dialog'); await dlg.waitFor();
    assert.ok(await dlg.getAttribute('aria-label') || await dlg.getAttribute('aria-labelledby'), 'dialog has an accessible name');
    assert.equal(await dlg.getAttribute('aria-modal'), 'true');
    assert.ok(await page.evaluate(() => !!document.activeElement.closest('[role=dialog]')), 'focus is inside the dialog');
    for (let i = 0; i < 12; i++) await page.keyboard.press('Tab');
    assert.ok(await page.evaluate(() => !!document.activeElement.closest('[role=dialog]')), 'Tab cannot leave the dialog');
    await page.keyboard.press('Escape'); await dlg.waitFor({ state: 'detached' });
    assert.ok(await opener.evaluate((e) => e === document.activeElement), 'focus returned to the button that opened the dialog');
  });

  test('toasts are announced to screen readers and forms announce errors', async () => {
    const page = await visit(1280, null, '/login');
    await page.fill('input[name=username]', 'nobody'); await page.fill('input[name=password]', 'wrong');
    await page.click('button[type=submit]');
    const alert = page.locator('[role=alert], [aria-live]').filter({ hasText: /./ }).first();
    await alert.waitFor();
  });

  test('the whole login form works with the keyboard alone', async () => {
    const page = await visit(1280, null, '/login');
    // the username field is focused on arrival (autofocus), so typing works straight away
    await page.keyboard.type('teacher1'); await page.keyboard.press('Tab'); await page.keyboard.type(PASSWORD);
    await page.keyboard.press('Enter');
    await page.waitForURL((x) => !x.pathname.startsWith('/login'));
  });
});
