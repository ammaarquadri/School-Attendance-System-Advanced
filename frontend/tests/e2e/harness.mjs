// Starts the REAL backend (Express app from ../../backend) on a throw-away PostgreSQL database, seeded with the demo data,
// plus a static server for the built frontend. Used by e2e.test.mjs. Nothing touches your real database.
//
// Needs: DATABASE_URL (a PostgreSQL user that may CREATE DATABASE), a built frontend (sandbox-build.mjs or `npm run build`)
// and Playwright (`npm i -D playwright && npx playwright install chromium`; set PLAYWRIGHT_PATH if it lives elsewhere).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from '../../../backend/node_modules/pg/lib/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const backend = path.resolve(here, '../../../backend');
const frontend = path.resolve(here, '../..');
const imp = (p) => import(pathToFileURL(path.join(backend, p)).href);

export const PASSWORD = 'School@123';
export const API_PORT = Number(process.env.E2E_API_PORT || 5190);
export const WEB_PORT = Number(process.env.E2E_WEB_PORT || 5191);
export const WEB = `http://localhost:${WEB_PORT}`;

export async function loadPlaywright() {
  for (const c of [process.env.PLAYWRIGHT_PATH, 'playwright', '/opt/npm-tools/node_modules/playwright/index.mjs']) {
    if (!c) continue;
    try { return await import(c.startsWith('/') ? pathToFileURL(c).href : c); } catch { /* next */ }
  }
  throw new Error('Playwright not found. Install it (npm i -D playwright && npx playwright install chromium) or set PLAYWRIGHT_PATH.');
}

/**
 * options.singleOrigin  true: the backend serves the built app and the app calls the relative /api (production layout, no CORS);
 *                       false (default): app on its own port calling the API by absolute URL (needs CORS).
 * options.buildWeb    false skips building the web app (API-only tests).
 * options.now           ISO instant for the server clock (default: real time). `stack.clock.set(iso)` changes it later.
 */
export async function startStack({ singleOrigin = false, now = null, buildWeb = true } = {}) {
  const { createTestDb } = await imp('tests/helpers/testdb.js');
  const { migrate } = await imp('database/migrate.js');
  const { seedDemo } = await imp('database/seed/seed.js');
  const { createApp } = await imp('src/app.js');
  const { env } = await imp('src/config/env.js');
  const { fakeProvider } = await imp('tests/helpers/apiHarness.js');
  const { todayInSchoolTz } = await imp('src/utils/dates.js');

  const db = await createTestDb('sat_e2e');
  await migrate({ connectionString: db.url, log: () => {} });
  const pool = new pg.Pool({ connectionString: db.url, max: 10 });
  const clock = { current: now ? new Date(now) : null, now() { return this.current ? new Date(this.current) : new Date(); }, set(iso) { this.current = iso ? new Date(iso) : null; } };
  const today = todayInSchoolTz(clock.now());
  const c = await db.client();
  await seedDemo(c, { today, log: () => {} });
  await c.end();

  const provider = fakeProvider(); // simulated-style provider we can make fail on demand
  const config = {
    ...env, jwtSecret: 'e2e-secret-'.padEnd(48, 'x'), jwtExpiresIn: '1h', bcryptRounds: 4, schoolName: 'Test School',
    clientOrigins: [WEB, `http://127.0.0.1:${WEB_PORT}`], loginRateLimit: { windowMs: 60_000, max: 8, ipMax: 500 },
    notifications: { ...env.notifications, provider: 'simulated' },
  };
  const dist = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'attendly-dist-'));
  const apiUrl = singleOrigin ? '/api' : `http://127.0.0.1:${API_PORT}/api`;
  if (buildWeb) execFileSync(process.execPath, [path.join(here, 'sandbox-build.mjs'), dist, apiUrl], { stdio: 'inherit' });
  if (singleOrigin) config.clientOrigins = []; // proves the app works with no CORS allow-list at all
  const app = createApp({ pool, config, provider, clock, staticDir: singleOrigin ? dist : null, log: { error() {}, warn() {}, log() {} } });
  let api = http.createServer(app);
  const listen = () => new Promise((r) => api.listen(API_PORT, '127.0.0.1', r));
  await listen();

  const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };
  const web = http.createServer((req, res) => {
    let f = path.join(dist, decodeURIComponent(req.url.split('?')[0]));
    if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dist, 'index.html'); // SPA fallback
    res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'text/plain' });
    fs.createReadStream(f).pipe(res);
  });
  if (!singleOrigin) await new Promise((r) => web.listen(WEB_PORT, r));

  return {
    pool, provider, today, config, clock, web: singleOrigin ? `http://localhost:${API_PORT}` : WEB, apiBase: `http://127.0.0.1:${API_PORT}/api`,
    stopApi: () => new Promise((r) => { if (!api.listening) return r(); api.close(r); api.closeAllConnections?.(); }), // simulate the backend being down
    startApi: async () => { if (api.listening) return; api = http.createServer(app); await listen(); }, // ... and coming back
    q: async (sql, params) => (await pool.query(sql, params)).rows,
    async close() {
      app.locals.ctx.loginLimiter.stop(); app.locals.ctx.apiLimiter.stop();
      if (!singleOrigin) await new Promise((r) => web.close(r));
      await new Promise((r) => api.close(r)).catch(() => {});
      await pool.end();
      await db.drop();
      fs.rmSync(dist, { recursive: true, force: true });
    },
  };
}
