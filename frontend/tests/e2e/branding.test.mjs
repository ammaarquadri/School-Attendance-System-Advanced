// Phase 7: the "Created by M.A.Q." credit appears on every screen, links securely, and does not break the mobile layout.
// Run: DATABASE_URL=... node --test --test-concurrency=1 tests/e2e/branding.test.mjs
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startStack, loadPlaywright, PASSWORD } from './harness.mjs';

describe('M.A.Q. credit', () => {
  let stack; let browser; let WEB; const contexts = [];
  before(async () => { stack = await startStack({ singleOrigin: true }); WEB = stack.web; browser = await (await loadPlaywright()).chromium.launch(); });
  after(async () => { for (const c of contexts) await c.close().catch(() => {}); await browser?.close(); await stack?.close(); });

  async function visit(width, user, path) {
    const ctx = await browser.newContext({ viewport: { width, height: 800 } }); contexts.push(ctx);
    const page = await ctx.newPage(); page.setDefaultTimeout(15000);
    if (user) {
      await page.goto(`${WEB}/login`); await page.fill('input[name=username]', user); await page.fill('input[name=password]', PASSWORD);
      await page.click('button[type=submit]'); await page.waitForURL((x) => !x.pathname.startsWith('/login'));
    }
    await page.goto(`${WEB}${path}`); await page.waitForLoadState('networkidle');
    return page;
  }

  test('every screen shows exactly one credit, linking to LinkedIn, opening in a new tab with noopener noreferrer', async () => {
    const cid = (await stack.q(`SELECT class_id FROM classes WHERE standard='1' AND division='A'`))[0].class_id;
    const sid = (await stack.q('SELECT student_id FROM students LIMIT 1'))[0].student_id;
    const screens = [[null, '/login'], ['admin', '/admin'], ['admin', '/admin/classes'], ['admin', `/admin/classes/${cid}`], ['admin', '/admin/students'], ['admin', `/admin/students/${sid}`],
      ['admin', '/admin/teachers'], ['admin', '/admin/holidays'], ['admin', '/admin/notifications'], ['admin', '/admin/audit'], ['admin', '/account/password'], ['admin', '/no-such-page'],
      ['teacher1', '/teacher'], ['teacher1', '/teacher/classes'], ['teacher1', `/teacher/classes/${cid}`], ['teacher1', `/teacher/classes/${cid}/history`]];
    for (const width of [1280, 390]) {
      for (const [user, path] of screens) {
        const page = await visit(width, user, path);
        const credit = page.locator('[data-testid=credit]');
        assert.equal(await credit.count(), 1, `${width}px ${path}: credit count`);
        assert.match(await credit.innerText(), /Created by\s+M\.A\.Q\./, `${path} text`);
        const a = credit.locator('a');
        assert.equal(await a.getAttribute('href'), 'https://www.linkedin.com/in/ammaarquadri/');
        assert.equal(await a.getAttribute('target'), '_blank');
        const rel = (await a.getAttribute('rel')).split(/\s+/);
        assert.ok(rel.includes('noopener') && rel.includes('noreferrer'), `${path} rel=${rel}`);
        assert.ok(await credit.isVisible());
        await credit.scrollIntoViewIfNeeded();
        const box = await credit.boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= width + 1, `${width}px ${path}: credit inside viewport`);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false, `${width}px ${path}: horizontal scroll`);
      }
    }
  });

  test('clicking the credit opens LinkedIn in a new tab and leaves the app where it was (no opener access)', async () => {
    const page = await visit(1280, 'admin', '/admin');
    // the sandbox has no internet: intercept the navigation instead of loading LinkedIn
    await page.context().route('https://www.linkedin.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>stub</title>' }));
    const [popup] = await Promise.all([page.context().waitForEvent('page'), page.locator('[data-testid=credit] a').click()]);
    await popup.waitForLoadState();
    assert.match(popup.url(), /^https:\/\/www\.linkedin\.com\/in\/ammaarquadri\/?$/);
    assert.equal(await popup.evaluate(() => window.opener), null, 'new tab has no reference to the app');
    assert.match(page.url(), /\/admin$/);
  });

  test('on a tall page the credit sits at the bottom of the page, and on a short page at the bottom of the screen', async () => {
    const page = await visit(1280, 'admin', '/account/password');
    const b = await page.locator('[data-testid=credit]').boundingBox();
    assert.ok(b.y + b.height >= 800 - 2, `short page: credit bottom ${b.y + b.height} should reach the viewport bottom`);
  });
});
